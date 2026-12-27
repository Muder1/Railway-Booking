import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/config/prisma.js';
import { createApp } from '../src/app.js';
import { expireStaleHolds } from '../src/modules/jobs/holdSweeper.js';

let server;
let baseUrl;

async function api(path, { method = 'GET', token, headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function resetDb() {
  await prisma.$executeRawUnsafe(`
    DO $$
    DECLARE
      stmt text;
    BEGIN
      SELECT 'TRUNCATE TABLE ' || string_agg(format('%I.%I', schemaname, tablename), ', ') || ' RESTART IDENTITY CASCADE'
      INTO stmt
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations';

      IF stmt IS NOT NULL THEN
        EXECUTE stmt;
      END IF;
    END $$;
  `);
}

async function seedFixture(seatCount = 4) {
  const passwordHash = await bcrypt.hash('password123', 10);
  const user = await prisma.user.create({
    data: { name: 'Test User', email: 'test@rail.dev', passwordHash, role: 'PASSENGER' },
  });

  const codes = ['S1', 'S2', 'S3', 'S4', 'S5'];
  const stations = [];
  for (const code of codes) {
    stations.push(await prisma.station.create({ data: { code, name: `Station ${code}`, city: code } }));
  }

  const templateSeats = Array.from({ length: seatCount }, (_, i) => ({
    seatNumber: i + 1,
    berthType: i % 2 === 0 ? 'LOWER' : 'UPPER',
    bayNumber: Math.floor(i / 4) + 1,
  }));

  const coachType = await prisma.coachType.create({
    data: {
      code: `TEST_3A_${seatCount}`,
      coachClass: 'AC_3A',
      totalSeats: seatCount,
      templateSeats: { create: templateSeats },
    },
    include: { templateSeats: true },
  });

  const train = await prisma.train.create({
    data: {
      trainNumber: '99999',
      name: 'Test Express',
      routeStops: {
        create: stations.map((st, idx) => ({
          stationId: st.id,
          stopOrder: idx + 1,
          arrivalOffsetMin: idx === 0 ? null : idx * 120,
          departureOffsetMin: idx === stations.length - 1 ? null : idx * 120 + 10,
          dayOffset: 0,
          distanceKm: idx * 100,
        })),
      },
      fares: { create: [{ coachClass: 'AC_3A', baseFare: 200, perKmRate: 1.5 }] },
    },
  });

  const coach = await prisma.trainCoach.create({
    data: {
      trainId: train.id,
      coachCode: 'B1',
      coachTypeId: coachType.id,
      position: 1,
      seats: {
        create: coachType.templateSeats.map((s) => ({
          seatNumber: s.seatNumber,
          berthType: s.berthType,
          bayNumber: s.bayNumber,
        })),
      },
    },
    include: { seats: true },
  });

  const trainRun = await prisma.trainRun.create({
    data: {
      trainId: train.id,
      departureDate: new Date('2027-01-15T00:00:00.000Z'),
      trainRunSeats: { create: coach.seats.map((s) => ({ seatId: s.id })) },
    },
  });

  const login = await api('/auth/login', {
    method: 'POST',
    body: { email: user.email, password: 'password123' },
  });

  return { token: login.data.token, trainId: train.id, trainRunId: trainRun.id, seatCount };
}

before(async () => {
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}/api`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDb();
});

describe('Railway-Booking Automated Evidence Suite', () => {
  for (const strategy of ['pessimistic', 'optimistic', 'serializable']) {
    it(`Proof 1 [${strategy}]: Zero double-booking under 25 concurrent holds for 4 seats`, async () => {
      const { token, trainRunId } = await seedFixture(4);

      const requests = Array.from({ length: 25 }, (_, i) =>
        api('/bookings/hold', {
          method: 'POST',
          token,
          headers: {
            'Idempotency-Key': `herd-${strategy}-${i}`,
            'X-Concurrency-Strategy': strategy,
          },
          body: {
            trainRunId,
            fromOrder: 1,
            toOrder: 5,
            coachClass: 'AC_3A',
            allowWaitlist: false,
            passengers: [{ name: `Pax ${i}`, age: 25 }],
          },
        })
      );

      const results = await Promise.all(requests);
      const created = results.filter((r) => r.status === 201);
      const rejected = results.filter((r) => r.status === 409);
      const errors = results.filter((r) => r.status >= 500);

      assert.equal(errors.length, 0, 'Expected zero 5xx errors under contention');
      assert.equal(created.length, 4, `Expected exactly 4 holds, got ${created.length}`);
      assert.equal(rejected.length, 21, `Expected 21 clean 409 rejections, got ${rejected.length}`);

      const seatIds = new Set(created.map((r) => r.data.booking.passengers[0].seat.id));
      assert.equal(seatIds.size, 4, 'All 4 bookings must hold distinct physical seats');

      const duplicates = await prisma.$queryRaw`
        SELECT train_run_id, seat_id, segment_idx, COUNT(*)::int AS cnt
        FROM seat_allocations
        WHERE status IN ('HELD', 'CONFIRMED')
        GROUP BY train_run_id, seat_id, segment_idx
        HAVING COUNT(*) > 1
      `;
      assert.equal(duplicates.length, 0, 'Zero overlapping active seat allocations allowed');
    });
  }

  it('Proof 2: Non-overlapping segments share the same physical seat (anti-fragmentation)', async () => {
    const { token, trainRunId } = await seedFixture(2);

    // Book S1 -> S3 (segments 1, 2)
    const h1 = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'seg-h1' },
      body: { trainRunId, fromOrder: 1, toOrder: 3, coachClass: 'AC_3A', passengers: [{ name: 'Pax A', age: 25 }] },
    });
    assert.equal(h1.status, 201);
    await api(`/bookings/${h1.data.booking.id}/confirm`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'seg-c1' },
      body: { paymentMode: 'SUCCESS' },
    });

    // Book S3 -> S5 (segments 3, 4) — anti-fragmentation should reuse the exact same seat
    const h2 = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'seg-h2' },
      body: { trainRunId, fromOrder: 3, toOrder: 5, coachClass: 'AC_3A', passengers: [{ name: 'Pax B', age: 26 }] },
    });
    assert.equal(h2.status, 201);
    assert.equal(
      h2.data.booking.passengers[0].seat.id,
      h1.data.booking.passengers[0].seat.id,
      'Non-overlapping segment should pack onto the partially used seat'
    );

    // Book overlapping S2 -> S4 — must get the second physical seat
    const h3 = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'seg-h3' },
      body: { trainRunId, fromOrder: 2, toOrder: 4, coachClass: 'AC_3A', passengers: [{ name: 'Pax C', age: 27 }] },
    });
    assert.equal(h3.status, 201);
    assert.notEqual(
      h3.data.booking.passengers[0].seat.id,
      h1.data.booking.passengers[0].seat.id,
      'Overlapping segment must not collide with occupied seat'
    );
  });

  it('Proof 3: Hold expiry rejects late confirmation (410) and frees the seat', async () => {
    const { token, trainRunId } = await seedFixture(1);
    const prevTtl = process.env.HOLD_TTL_SECONDS;
    process.env.HOLD_TTL_SECONDS = '1';

    try {
      const hold = await api('/bookings/hold', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': 'exp-h1' },
        body: {
          trainRunId,
          fromOrder: 1,
          toOrder: 5,
          coachClass: 'AC_3A',
          allowWaitlist: false,
          passengers: [{ name: 'Slow Payer', age: 30 }],
        },
      });
      assert.equal(hold.status, 201);

      await new Promise((r) => setTimeout(r, 1200));

      const lateConfirm = await api(`/bookings/${hold.data.booking.id}/confirm`, {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': 'exp-c1' },
        body: { paymentMode: 'SUCCESS' },
      });
      assert.equal(lateConfirm.status, 410);
      assert.equal(lateConfirm.data.code, 'HOLD_EXPIRED');

      // Sweeper runs cleanly and seat is immediately bookable again
      await expireStaleHolds();
      process.env.HOLD_TTL_SECONDS = '300';

      const nextHold = await api('/bookings/hold', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': 'exp-h2' },
        body: {
          trainRunId,
          fromOrder: 1,
          toOrder: 5,
          coachClass: 'AC_3A',
          allowWaitlist: false,
          passengers: [{ name: 'Next Buyer', age: 22 }],
        },
      });
      assert.equal(nextHold.status, 201);
      assert.equal(nextHold.data.booking.passengers[0].seat.id, hold.data.booking.passengers[0].seat.id);
    } finally {
      if (prevTtl === undefined) delete process.env.HOLD_TTL_SECONDS;
      else process.env.HOLD_TTL_SECONDS = prevTtl;
    }
  });

  it('Proof 4: Idempotency prevents duplicate charges under 10 concurrent retries and rejects payload mismatch', async () => {
    const { token, trainRunId } = await seedFixture(2);

    const hold = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'idem-hold-1' },
      body: { trainRunId, fromOrder: 1, toOrder: 3, coachClass: 'AC_3A', passengers: [{ name: 'Retry User', age: 24 }] },
    });
    assert.equal(hold.status, 201);

    const confirms = await Promise.all(
      Array.from({ length: 10 }, () =>
        api(`/bookings/${hold.data.booking.id}/confirm`, {
          method: 'POST',
          token,
          headers: { 'Idempotency-Key': 'idem-confirm-same' },
          body: { paymentMode: 'SUCCESS' },
        })
      )
    );

    for (const r of confirms) {
      assert.equal(r.status, 200);
      assert.equal(r.data.booking.pnr, hold.data.booking.pnr);
    }

    const paymentCount = await prisma.payment.count({ where: { bookingId: hold.data.booking.id } });
    assert.equal(paymentCount, 1, 'Exactly one Payment row must exist despite 10 concurrent retries');

    // Reusing the same Idempotency-Key with a different payload must return 422
    const mismatch = await api(`/bookings/${hold.data.booking.id}/confirm`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'idem-confirm-same' },
      body: { paymentMode: 'FAIL' },
    });
    assert.equal(mismatch.status, 422);
    assert.equal(mismatch.data.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');
  });

  it('Proof 5: Segment-aware waitlist promotes WL/2 (1->3) while skipping blocked WL/1 (1->4)', async () => {
    const { token, trainRunId } = await seedFixture(1);

    // Fill the single seat on 1->3 and 3->4
    const b13 = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl-b13-h' },
      body: { trainRunId, fromOrder: 1, toOrder: 3, coachClass: 'AC_3A', passengers: [{ name: 'Leg1', age: 25 }] },
    });
    await api(`/bookings/${b13.data.booking.id}/confirm`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl-b13-c' },
      body: { paymentMode: 'SUCCESS' },
    });

    const b34 = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl-b34-h' },
      body: { trainRunId, fromOrder: 3, toOrder: 4, coachClass: 'AC_3A', passengers: [{ name: 'Leg2', age: 25 }] },
    });
    await api(`/bookings/${b34.data.booking.id}/confirm`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl-b34-c' },
      body: { paymentMode: 'SUCCESS' },
    });

    // WL/1 wants 1->4, WL/2 wants 1->3
    const wl1Hold = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl1-h' },
      body: { trainRunId, fromOrder: 1, toOrder: 4, coachClass: 'AC_3A', passengers: [{ name: 'WL1', age: 28 }] },
    });
    const wl1Conf = await api(`/bookings/${wl1Hold.data.booking.id}/confirm`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl1-c' },
      body: { paymentMode: 'SUCCESS' },
    });
    assert.equal(wl1Conf.data.booking.status, 'WAITLISTED');
    assert.equal(wl1Conf.data.booking.wlPosition, 1);

    const wl2Hold = await api('/bookings/hold', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl2-h' },
      body: { trainRunId, fromOrder: 1, toOrder: 3, coachClass: 'AC_3A', passengers: [{ name: 'WL2', age: 29 }] },
    });
    const wl2Conf = await api(`/bookings/${wl2Hold.data.booking.id}/confirm`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl2-c' },
      body: { paymentMode: 'SUCCESS' },
    });
    assert.equal(wl2Conf.data.booking.status, 'WAITLISTED');
    assert.equal(wl2Conf.data.booking.wlPosition, 2);

    // Cancel b13 (frees 1->3 only; 3->4 remains occupied)
    const cancel = await api(`/bookings/${b13.data.booking.id}/cancel`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'wl-cancel-b13' },
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.data.promotedBookings.length, 1);
    assert.equal(cancel.data.promotedBookings[0].pnr, wl2Conf.data.booking.pnr);

    const wl1After = await api(`/bookings/${wl1Conf.data.booking.pnr}`, { token });
    const wl2After = await api(`/bookings/${wl2Conf.data.booking.pnr}`, { token });
    assert.equal(wl1After.data.booking.status, 'WAITLISTED');
    assert.equal(wl2After.data.booking.status, 'CONFIRMED');
    assert.ok(wl2After.data.booking.passengers[0].seat, 'Promoted WL/2 must have a concrete seat assigned');
  });

  it('Proof 6: Authorization checks enforce 401 unauthenticated, 403 cross-user isolation, and admin RBAC', async () => {
    const { token: user1Token, trainId, trainRunId } = await seedFixture(2);

    const passwordHash = await bcrypt.hash('password123', 10);
    await prisma.user.createMany({
      data: [
        { name: 'Second Passenger', email: 'other@rail.dev', passwordHash, role: 'PASSENGER' },
        { name: 'Admin User', email: 'admin@rail.dev', passwordHash, role: 'ADMIN' },
      ],
    });

    const user2Login = await api('/auth/login', {
      method: 'POST',
      body: { email: 'other@rail.dev', password: 'password123' },
    });
    const adminLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: 'admin@rail.dev', password: 'password123' },
    });
    const user2Token = user2Login.data.token;
    const adminToken = adminLogin.data.token;

    // 1. Unauthenticated requests -> 401
    const unauthBookings = await api('/bookings');
    assert.equal(unauthBookings.status, 401, 'GET /bookings without token must return 401');

    const unauthAdmin = await api('/admin/bookings');
    assert.equal(unauthAdmin.status, 401, 'GET /admin/bookings without token must return 401');

    // 2. Passenger attempting Admin routes -> 403
    const paxAdminList = await api('/admin/bookings', { token: user1Token });
    assert.equal(paxAdminList.status, 403, 'Passenger must be blocked from GET /admin/bookings');

    const paxSchedule = await api('/admin/train-runs', {
      method: 'POST',
      token: user1Token,
      body: { trainId, departureDate: '2027-02-01' },
    });
    assert.equal(paxSchedule.status, 403, 'Passenger must be blocked from POST /admin/train-runs');

    // 3. Cross-user isolation: User 2 cannot view, confirm, or cancel User 1's booking -> 403
    const hold = await api('/bookings/hold', {
      method: 'POST',
      token: user1Token,
      headers: { 'Idempotency-Key': 'auth-hold-1' },
      body: {
        trainRunId,
        fromOrder: 1,
        toOrder: 3,
        coachClass: 'AC_3A',
        passengers: [{ name: 'Owner Pax', age: 25 }],
      },
    });
    assert.equal(hold.status, 201);
    const { id: bookingId, pnr } = hold.data.booking;

    const otherView = await api(`/bookings/${pnr}`, { token: user2Token });
    assert.equal(otherView.status, 403, 'User 2 must not be able to view User 1 PNR');

    const otherConfirm = await api(`/bookings/${bookingId}/confirm`, {
      method: 'POST',
      token: user2Token,
      headers: { 'Idempotency-Key': 'auth-other-confirm' },
      body: { paymentMode: 'SUCCESS' },
    });
    assert.equal(otherConfirm.status, 403, 'User 2 must not be able to confirm User 1 booking');

    const otherCancel = await api(`/bookings/${bookingId}/cancel`, {
      method: 'POST',
      token: user2Token,
      headers: { 'Idempotency-Key': 'auth-other-cancel' },
    });
    assert.equal(otherCancel.status, 403, 'User 2 must not be able to cancel User 1 booking');

    // 4. Admin access -> 200
    const adminBookings = await api('/admin/bookings', { token: adminToken });
    assert.equal(adminBookings.status, 200, 'Admin must be allowed to inspect all bookings');
    assert.ok(
      adminBookings.data.bookings.some((b) => b.pnr === pnr),
      'Admin audit list must include User 1 booking'
    );

    const adminViewPnr = await api(`/bookings/${pnr}`, { token: adminToken });
    assert.equal(adminViewPnr.status, 200, 'Admin must be allowed to inspect any PNR');
  });
});