const BASE_URL = 'http://localhost:4000/api';
const RUN_TAG = Date.now();

async function api(path, { method = 'GET', token, headers = {}, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function holdAndConfirm(token, payload, keyPrefix, strategy) {
  const hold = await api('/bookings/hold', {
    method: 'POST',
    token,
    headers: {
      'Idempotency-Key': `${keyPrefix}-hold-${RUN_TAG}`,
      ...(strategy ? { 'X-Concurrency-Strategy': strategy } : {}),
    },
    body: payload,
  });

  const confirmed = await api(`/bookings/${hold.booking.id}/confirm`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': `${keyPrefix}-confirm-${RUN_TAG}` },
    body: { paymentMode: 'SUCCESS' },
  });

  return { hold, booking: confirmed.booking };
}

async function main() {
  // Login as passenger1
  const { token } = await api('/auth/login', {
    method: 'POST',
    body: { email: 'passenger1@rail.dev', password: 'password123' },
  });

  // Use Rajdhani TrainRun #2, AC_2A (12 seats total across coach A1)
  const trainRunId = 2;
  const coachClass = 'AC_2A';

  console.log('\n--- 1. Testing All 3 Concurrency Strategies ---');
  const firstSegmentBookings = [];
  for (const strategy of ['pessimistic', 'optimistic', 'serializable']) {
    const { hold, booking } = await holdAndConfirm(
      token,
      {
        trainRunId,
        fromOrder: 1,
        toOrder: 3,
        coachClass,
        passengers: [{ name: `Strat ${strategy}`, age: 25 }],
      },
      `strat-${strategy}`,
      strategy
    );
    firstSegmentBookings.push(booking);
    const seat = booking.passengers[0].seat;
    console.log(
      `[OK] ${strategy.padEnd(12)} -> PNR=${booking.pnr} | Status=${booking.status} | Seat=${seat.coachCode}-${seat.seatNumber} | Retries=${hold.meta.retries}`
    );
  }

  console.log('\n--- 2. Testing Segment-Aware Waitlist Promotion ---');
  // Fill remaining 9 seats on segment 1->3 (total 12/12 occupied on 1->3)
  for (let i = 0; i < 9; i++) {
    const { booking } = await holdAndConfirm(
      token,
      {
        trainRunId,
        fromOrder: 1,
        toOrder: 3,
        coachClass,
        passengers: [{ name: `Fill13-${i}`, age: 24 }],
      },
      `fill13-${i}`
    );
    firstSegmentBookings.push(booking);
  }

  // Fill all 12 seats on non-overlapping segment 3->4 (proves segment sharing works too)
  for (let i = 0; i < 12; i++) {
    await holdAndConfirm(
      token,
      {
        trainRunId,
        fromOrder: 3,
        toOrder: 4,
        coachClass,
        passengers: [{ name: `Fill34-${i}`, age: 26 }],
      },
      `fill34-${i}`
    );
  }
  console.log('[OK] Filled all 12 AC_2A seats on 1->3 AND 3->4');

  // WL/1 wants 1->4 (needs both 1->3 and 3->4)
  const { booking: wl1 } = await holdAndConfirm(
    token,
    {
      trainRunId,
      fromOrder: 1,
      toOrder: 4,
      coachClass,
      passengers: [{ name: 'WL One FullRoute', age: 28 }],
    },
    'wl1'
  );

  // WL/2 wants 1->3 (only needs 1->3)
  const { booking: wl2 } = await holdAndConfirm(
    token,
    {
      trainRunId,
      fromOrder: 1,
      toOrder: 3,
      coachClass,
      passengers: [{ name: 'WL Two ShortSeg', age: 29 }],
    },
    'wl2'
  );

  console.log(`[OK] Created WL/1 (1->4): PNR=${wl1.pnr} status=${wl1.status} wlPos=${wl1.wlPosition}`);
  console.log(`[OK] Created WL/2 (1->3): PNR=${wl2.pnr} status=${wl2.status} wlPos=${wl2.wlPosition}`);

  // Cancel one 1->3 booking -> frees 1->3 only (3->4 stays full)
  const toCancel = firstSegmentBookings[0];
  const cancelRes = await api(`/bookings/${toCancel.id}/cancel`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': `cancel-trigger-${RUN_TAG}` },
  });

  const wl1After = (await api(`/bookings/${wl1.pnr}`, { token })).booking;
  const wl2After = (await api(`/bookings/${wl2.pnr}`, { token })).booking;

  console.log(`[OK] Cancelled ${toCancel.pnr} -> promotedBookings:`, cancelRes.promotedBookings);
  console.log(`     WL/1 (1->4) after cancel: status=${wl1After.status} (expected WAITLISTED)`);
  console.log(
    `     WL/2 (1->3) after cancel: status=${wl2After.status}, seat=${wl2After.passengers[0].seat?.coachCode}-${wl2After.passengers[0].seat?.seatNumber} (expected CONFIRMED)`
  );

  if (wl1After.status !== 'WAITLISTED' || wl2After.status !== 'CONFIRMED') {
    throw new Error('Waitlist promotion assertion failed!');
  }

  console.log('\nPhase 4 verification PASSED.');
}

main().catch((err) => {
  console.error('\nPhase 4 verification FAILED:', err.message);
  process.exit(1);
});