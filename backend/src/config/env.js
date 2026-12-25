import 'dotenv/config';

export const env = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'dev-railway-booking-secret',
  holdTtlSeconds: Number(process.env.HOLD_TTL_SECONDS || 300),
  sweeperIntervalMs: Number(process.env.SWEEPER_INTERVAL_MS || 10000),
  concurrencyStrategy: process.env.CONCURRENCY_STRATEGY || 'pessimistic',
  benchmarkMode: process.env.BENCHMARK_MODE === 'true',
};