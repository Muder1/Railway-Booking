import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import bcrypt from 'bcryptjs';

if (!process.env.TEST_DATABASE_URL) {
  console.error('TEST_DATABASE_URL is not set in backend/.env');
  process.exit(1);
}

// Force Prisma & env.js to use rail_test + BENCHMARK_MODE before dynamic imports
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BENCHMARK_MODE = 'true';

const migrate = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  env: process.env,
  stdio: 'ignore',
  shell: true,
});
if (migrate.status !== 0) {
  console.error('Failed to migrate rail_test');
  process.exit(1);
}

const { prisma } = await import('../src/config/prisma.js');
const { createApp } = await import('../src/app.js');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function resetAndSeed(seatCount) {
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

  const passwordHash = await bcrypt.hash('password123', 10);
  const user = await prisma.user.create({
    data: { name: 'Bench User', email: 'bench@rail.dev', passwordHash, role: 'PASSENGER' },
  });

  const stations = [];
  for (const code of ['S1', 'S2', 'S3', 'S4', 'S5']) {
    stations.push(await prisma.station.create({ data: { code, name: code, city: code } }));
  }

  const templateSeats = Array.from({ length: seatCount }, (_, i) => ({
    seatNumber: i + 1,
    berthType: 'LOWER',
    bayNumber: Math.floor(i / 4) + 1,
  }));

  const ct = await prisma.coachType.create({
    data: { code: `BENCH_${seatCount}`, coachClass: 'AC_3A', totalSeats: seatCount, templateSeats: { create: templateSeats } },
    include: { templateSeats: true },
  });

  const train = await prisma.train.create({
    data: {
      trainNumber: '88888',
      name: 'Benchmark Express',
      routeStops: {
        create: stations.map((st, idx) => ({
          stationId: st.id,
          stopOrder: idx + 1,
          arrivalOffsetMin: idx === 0 ? null : idx * 60,
          departureOffsetMin: idx === stations.length - 1 ? null : idx * 60 + 5,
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
      coachTypeId: ct.id,
      position: 1,
      seats: {
        create: ct.templateSeats.map((s) => ({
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
      departureDate: new Date('2027-02-01T00:00:00.000Z'),
      trainRunSeats: { create: coach.seats.map((s) => ({ seatId: s.id })) },
    },
  });

  return { user, trainRunId: trainRun.id };
}

async function runScenario(baseUrl, { name, seatCount, totalRequests, segmentFn }) {
  console.log(`\n=== ${name} (${totalRequests} concurrent reqs / ${seatCount} seats) ===`);
  const rows = [];

  for (const strategy of ['pessimistic', 'optimistic', 'serializable']) {
    const { user, trainRunId } = await resetAndSeed(seatCount);

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'password123' }),
    });
    const { token } = await loginRes.json();

    const startWall = performance.now();
    const outcomes = await Promise.all(
      Array.from({ length: totalRequests }, async (_, i) => {
        const [fromOrder, toOrder] = segmentFn(i);
        const t0 = performance.now();
        const res = await fetch(`${baseUrl}/bookings/hold`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'Idempotency-Key': `bench-${strategy}-${i}`,
            'X-Concurrency-Strategy': strategy,
          },
          body: JSON.stringify({
            trainRunId,
            fromOrder,
            toOrder,
            coachClass: 'AC_3A',
            allowWaitlist: false,
            passengers: [{ name: `B-${i}`, age: 25 }],
          }),
        });
        const data = await res.json();
        const latencyMs = performance.now() - t0;
        return { status: res.status, latencyMs, retries: data.meta?.retries || 0 };
      })
    );
    const wallMs = performance.now() - startWall;

    const latencies = outcomes.map((o) => o.latencyMs).sort((a, b) => a - b);
    const created = outcomes.filter((o) => o.status === 201).length;
    const clean409 = outcomes.filter((o) => o.status === 409).length;
    const errors = outcomes.filter((o) => o.status >= 500).length;
    const totalRetries = outcomes.reduce((sum, o) => sum + o.retries, 0);

    const duplicates = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt FROM (
        SELECT train_run_id, seat_id, segment_idx
        FROM seat_allocations
        WHERE status IN ('HELD', 'CONFIRMED')
        GROUP BY train_run_id, seat_id, segment_idx
        HAVING COUNT(*) > 1
      ) t
    `;

    rows.push({
      Strategy: strategy,
      'Wall (ms)': Math.round(wallMs),
      'Req/s': Number(((totalRequests / wallMs) * 1000).toFixed(1)),
      'p50 (ms)': Math.round(percentile(latencies, 50)),
      'p95 (ms)': Math.round(percentile(latencies, 95)),
      'Max (ms)': Math.round(latencies[latencies.length - 1]),
      Held: created,
      '409 Full': clean409,
      Errors: errors,
      Retries: totalRetries,
      'Double-Books': duplicates[0].cnt,
    });
  }

  console.table(rows);
}

const app = createApp();
const server = await new Promise((resolve) => {
  const s = app.listen(0, () => resolve(s));
});
const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

try {
  await runScenario(baseUrl, {
    name: 'Workload A: High Contention (Same Full-Route Segment)',
    seatCount: 10,
    totalRequests: 40,
    segmentFn: () => [1, 5],
  });

  const mixedSegments = [
    [1, 3],
    [3, 5],
    [1, 5],
    [2, 4],
  ];
  await runScenario(baseUrl, {
    name: 'Workload B: Mixed Overlapping & Non-Overlapping Segments',
    seatCount: 10,
    totalRequests: 40,
    segmentFn: (i) => mixedSegments[i % mixedSegments.length],
  });
} finally {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
}