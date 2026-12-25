import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  cancelBooking,
  confirmBooking,
  createHold,
  getBookingByPnr,
  getUserBookings,
} from './booking.service.js';

const router = Router();
router.use(requireAuth);

const holdSchema = z.object({
  trainRunId: z.number().int().positive(),
  fromOrder: z.number().int().positive(),
  toOrder: z.number().int().positive(),
  coachClass: z.enum(['AC_1A', 'AC_2A', 'AC_3A', 'SL', 'CC']),
  allowWaitlist: z.boolean().optional().default(true),
  passengers: z
    .array(
      z.object({
        name: z.string().min(2).max(100),
        age: z.number().int().min(1).max(120),
        berthPref: z.enum(['LOWER', 'MIDDLE', 'UPPER', 'SIDE_LOWER', 'SIDE_UPPER', 'CHAIR']).nullable().optional(),
      })
    )
    .min(1)
    .max(6),
});

const confirmSchema = z.object({
  paymentMode: z.enum(['SUCCESS', 'FAIL', 'TIMEOUT']).default('SUCCESS'),
  simulateDelayMs: z.number().int().min(0).max(10000).optional().default(0),
});

function requireIdempotencyKey(req) {
  const key = req.headers['idempotency-key'];
  if (!key || typeof key !== 'string' || key.trim().length < 4) {
    throw new AppError(400, 'Idempotency-Key header is required (min 4 chars)', 'MISSING_IDEMPOTENCY_KEY');
  }
  return key.trim();
}

router.post('/hold', async (req, res, next) => {
  try {
    const idempotencyKey = requireIdempotencyKey(req);
    const data = holdSchema.parse(req.body);
    const requestedStrategy = req.headers['x-concurrency-strategy'];
    const result = await createHold({
      userId: req.user.id,
      idempotencyKey,
      requestedStrategy: typeof requestedStrategy === 'string' ? requestedStrategy : undefined,
      ...data,
    });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/confirm', async (req, res, next) => {
  try {
    const idempotencyKey = requireIdempotencyKey(req);
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw new AppError(400, 'Invalid booking ID', 'INVALID_ID');
    }
    const data = confirmSchema.parse(req.body);
    const result = await confirmBooking({
      userId: req.user.id,
      bookingId,
      idempotencyKey,
      ...data,
    });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const idempotencyKey = requireIdempotencyKey(req);
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw new AppError(400, 'Invalid booking ID', 'INVALID_ID');
    }
    const result = await cancelBooking({
      userId: req.user.id,
      userRole: req.user.role,
      bookingId,
      idempotencyKey,
    });
    res.status(result.statusCode).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const bookings = await getUserBookings(req.user.id);
    res.json({ bookings });
  } catch (err) {
    next(err);
  }
});

router.get('/:pnr', async (req, res, next) => {
  try {
    const booking = await getBookingByPnr(req.params.pnr, req.user.id, req.user.role);
    res.json({ booking });
  } catch (err) {
    next(err);
  }
});

export default router;