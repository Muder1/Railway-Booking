import { Prisma } from '@prisma/client';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/errorHandler.js';
import { allocatePessimistic } from './pessimistic.js';
import { allocateOptimistic } from './optimistic.js';
import { allocateSerializable } from './serializable.js';

const VALID_STRATEGIES = new Set(['pessimistic', 'optimistic', 'serializable']);

export function resolveStrategy(requestedStrategy) {
  const candidate =
    env.benchmarkMode && requestedStrategy ? requestedStrategy.toLowerCase() : env.concurrencyStrategy.toLowerCase();

  if (!VALID_STRATEGIES.has(candidate)) {
    throw new AppError(
      400,
      `Invalid concurrency strategy "${candidate}". Must be pessimistic, optimistic, or serializable.`,
      'INVALID_STRATEGY'
    );
  }
  return candidate;
}

export function isRetryableDbError(err) {
  if (err?.isRetryableConflict) return true;
  if (err?.code === 'P2034') return true; // Postgres 40001 serialization failure / deadlock
  if (err?.code === 'P2002') return true; // Partial unique index race on seat_allocations
  const msg = String(err?.message || '');
  return msg.includes('40001') || msg.includes('deadlock') || msg.includes('seat_allocations_active_unique_idx');
}

export async function runAllocationWithStrategy(prisma, strategy, txBody) {
  const maxAttempts = strategy === 'pessimistic' ? 1 : strategy === 'serializable' ? 60 : 30;
  const txOptions =
    strategy === 'serializable'
      ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 15000 }
      : { maxWait: 10000, timeout: 15000 };

  const allocatorFn =
    strategy === 'optimistic'
      ? allocateOptimistic
      : strategy === 'serializable'
        ? allocateSerializable
        : allocatePessimistic;

  let retries = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await prisma.$transaction((tx) => txBody(tx, allocatorFn, retries), txOptions);
    } catch (err) {
      if (attempt < maxAttempts && isRetryableDbError(err)) {
        retries++;
        // Full-jitter exponential backoff breaks SSI thundering-herd lockstep
        const capMs = Math.min(200, 10 * 2 ** Math.min(attempt, 5));
        const backoffMs = 5 + Math.floor(Math.random() * capMs);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    }
  }
}