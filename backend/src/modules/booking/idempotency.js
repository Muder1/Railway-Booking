import crypto from 'crypto';
import { AppError } from '../../middleware/errorHandler.js';

export function hashPayload(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex');
}

export async function acquireIdempotencyLock(tx, userId, key) {
  const lockKey = `idem:${userId}:${key}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
}

export async function checkIdempotency(tx, userId, key, requestHash) {
  const existing = await tx.idempotencyKey.findUnique({
    where: { userId_key: { userId, key } },
  });
  if (!existing) return null;

  if (existing.requestHash !== requestHash) {
    throw new AppError(
      422,
      'Idempotency-Key was already used with a different request payload',
      'IDEMPOTENCY_PAYLOAD_MISMATCH'
    );
  }

  return { statusCode: existing.statusCode, body: existing.responseBody, replayed: true };
}

export async function saveIdempotency(tx, userId, key, requestHash, statusCode, responseBody) {
  await tx.idempotencyKey.create({
    data: {
      userId,
      key,
      requestHash,
      statusCode,
      responseBody,
    },
  });
}