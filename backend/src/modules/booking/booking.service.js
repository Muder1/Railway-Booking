import crypto from 'crypto';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  acquireIdempotencyLock,
  checkIdempotency,
  hashPayload,
  saveIdempotency,
} from './idempotency.js';
import { resolveStrategy, runAllocationWithStrategy } from './strategies/index.js';
import { promoteWaitlistedBookings } from './waitlist.js';

function generatePnr() {
  return `PNR${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function buildSegmentIndices(fromOrder, toOrder) {
  const segs = [];
  for (let idx = fromOrder; idx < toOrder; idx++) segs.push(idx);
  return segs;
}

function formatBooking(booking) {
  return {
    id: booking.id,
    pnr: booking.pnr,
    status: booking.status,
    isWaitlistHold: booking.isWaitlistHold,
    wlPosition: booking.wlPosition,
    coachClass: booking.coachClass,
    fromOrder: booking.fromOrder,
    toOrder: booking.toOrder,
    totalFare: booking.totalFare,
    expiresAt: booking.expiresAt,
    createdAt: booking.createdAt,
    trainRun: booking.trainRun
      ? {
          id: booking.trainRun.id,
          departureDate: booking.trainRun.departureDate.toISOString().slice(0, 10),
          trainNumber: booking.trainRun.train?.trainNumber,
          trainName: booking.trainRun.train?.name,
        }
      : undefined,
    passengers: booking.passengers?.map((p) => ({
      id: p.id,
      name: p.name,
      age: p.age,
      berthPref: p.berthPref,
      status: p.status,
      seat: p.seat
        ? {
            id: p.seat.id,
            coachCode: p.seat.trainCoach?.coachCode,
            seatNumber: p.seat.seatNumber,
            berthType: p.seat.berthType,
          }
        : null,
    })),
    payments: booking.payments?.map((pay) => ({
      id: pay.id,
      amount: pay.amount,
      mode: pay.mode,
      status: pay.status,
      createdAt: pay.createdAt,
    })),
  };
}

const bookingInclude = {
  trainRun: { include: { train: { select: { trainNumber: true, name: true } } } },
  passengers: { include: { seat: { include: { trainCoach: true } } }, orderBy: { id: 'asc' } },
  payments: { orderBy: { createdAt: 'asc' } },
};

export async function createHold({
  userId,
  idempotencyKey,
  trainRunId,
  fromOrder,
  toOrder,
  coachClass,
  passengers,
  allowWaitlist = true,
  requestedStrategy,
}) {
  if (fromOrder >= toOrder) {
    throw new AppError(400, 'fromOrder must be less than toOrder', 'INVALID_SEGMENT');
  }

  const strategy = resolveStrategy(requestedStrategy);
  const requestHash = hashPayload({ trainRunId, fromOrder, toOrder, coachClass, passengers, allowWaitlist });
  const holdTtlSeconds = Number(process.env.HOLD_TTL_SECONDS || env.holdTtlSeconds);

  return runAllocationWithStrategy(prisma, strategy, async (tx, allocatorFn, retries) => {
    await acquireIdempotencyLock(tx, userId, idempotencyKey);
    const cached = await checkIdempotency(tx, userId, idempotencyKey, requestHash);
    if (cached) return cached;

    const trainRun = await tx.trainRun.findUnique({
      where: { id: trainRunId },
      include: { train: { include: { routeStops: true, fares: true } } },
    });
    if (!trainRun || trainRun.status !== 'SCHEDULED') {
      throw new AppError(404, 'Scheduled train run not found', 'TRAIN_RUN_NOT_FOUND');
    }

    const fromStop = trainRun.train.routeStops.find((s) => s.stopOrder === fromOrder);
    const toStop = trainRun.train.routeStops.find((s) => s.stopOrder === toOrder);
    if (!fromStop || !toStop) {
      throw new AppError(400, 'Invalid stop orders for this train route', 'INVALID_STOPS');
    }

    const fareRule = trainRun.train.fares.find((f) => f.coachClass === coachClass);
    if (!fareRule) {
      throw new AppError(400, `Class ${coachClass} is not available on this train`, 'INVALID_CLASS');
    }

    const distanceKm = toStop.distanceKm - fromStop.distanceKm;
    const farePerPax = Math.round(fareRule.baseFare + distanceKm * fareRule.perKmRate);
    const totalFare = farePerPax * passengers.length;

    const { seats } = await allocatorFn(tx, {
      trainRunId,
      coachClass,
      fromOrder,
      toOrder,
      passengers,
    });

    const isWaitlistHold = !seats;
    if (isWaitlistHold && !allowWaitlist) {
      const body = { error: 'No continuous seats available for requested segment', code: 'NO_SEATS_AVAILABLE' };
      await saveIdempotency(tx, userId, idempotencyKey, requestHash, 409, body);
      return { statusCode: 409, body };
    }

    const expiresAt = new Date(Date.now() + holdTtlSeconds * 1000);
    const segments = buildSegmentIndices(fromOrder, toOrder);

    const booking = await tx.booking.create({
      data: {
        pnr: generatePnr(),
        userId,
        trainRunId,
        coachClass,
        fromOrder,
        toOrder,
        status: 'HELD',
        isWaitlistHold,
        totalFare,
        expiresAt,
        passengers: {
          create: passengers.map((p, idx) => ({
            name: p.name,
            age: p.age,
            berthPref: p.berthPref ?? null,
            seatId: isWaitlistHold ? null : seats[idx].seatId,
            status: 'HELD',
          })),
        },
      },
      include: bookingInclude,
    });

    if (!isWaitlistHold) {
      const allocationRows = [];
      for (const chosen of seats) {
        for (const segmentIdx of segments) {
          allocationRows.push({
            trainRunId,
            seatId: chosen.seatId,
            segmentIdx,
            bookingId: booking.id,
            status: 'HELD',
            expiresAt,
          });
        }
      }
      await tx.seatAllocation.createMany({ data: allocationRows });
    }

    const body = { booking: formatBooking(booking), meta: { strategy, retries } };
    await saveIdempotency(tx, userId, idempotencyKey, requestHash, 201, body);
    return { statusCode: 201, body };
  });
}

export async function confirmBooking({ userId, bookingId, idempotencyKey, paymentMode, simulateDelayMs = 0 }) {
  const requestHash = hashPayload({ bookingId, paymentMode });

  // Fast-path idempotency check before any simulated payment delay
  const fastCached = await prisma.idempotencyKey.findUnique({
    where: { userId_key: { userId, key: idempotencyKey } },
  });
  if (fastCached) {
    if (fastCached.requestHash !== requestHash) {
      throw new AppError(422, 'Idempotency-Key reused with different payload', 'IDEMPOTENCY_PAYLOAD_MISMATCH');
    }
    return { statusCode: fastCached.statusCode, body: fastCached.responseBody, replayed: true };
  }

  // Ownership check before simulating external payment latency
  const preCheck = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!preCheck) throw new AppError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
  if (preCheck.userId !== userId) throw new AppError(403, 'You do not own this booking', 'FORBIDDEN');

  // Simulate payment gateway delay OUTSIDE the DB transaction so no row locks are held
  if (paymentMode === 'TIMEOUT' || simulateDelayMs > 0) {
    const delay = simulateDelayMs > 0 ? simulateDelayMs : (Number(process.env.HOLD_TTL_SECONDS || env.holdTtlSeconds) + 1) * 1000;
    await new Promise((resolve) => setTimeout(resolve, Math.min(delay, 10000)));
  }

  return prisma.$transaction(
    async (tx) => {
      await acquireIdempotencyLock(tx, userId, idempotencyKey);
      const cached = await checkIdempotency(tx, userId, idempotencyKey, requestHash);
      if (cached) return cached;

      // Lock the booking row to prevent concurrent confirm/cancel races
      await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
      const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });

      if (!booking) throw new AppError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
      if (booking.userId !== userId) throw new AppError(403, 'You do not own this booking', 'FORBIDDEN');

      if (booking.status === 'CONFIRMED' || booking.status === 'WAITLISTED') {
        const body = { booking: formatBooking(booking) };
        await saveIdempotency(tx, userId, idempotencyKey, requestHash, 200, body);
        return { statusCode: 200, body };
      }

      if (booking.status !== 'HELD') {
        const body = { error: `Booking cannot be confirmed from status ${booking.status}`, code: 'INVALID_BOOKING_STATE' };
        await saveIdempotency(tx, userId, idempotencyKey, requestHash, 409, body);
        return { statusCode: 409, body };
      }

      const now = new Date();
      // Lazy expiry enforcement: reject if hold expired OR payment timed out
      if (paymentMode === 'TIMEOUT' || (booking.expiresAt && booking.expiresAt <= now)) {
        await tx.booking.update({ where: { id: booking.id }, data: { status: 'EXPIRED' } });
        await tx.bookingPassenger.updateMany({ where: { bookingId: booking.id }, data: { status: 'EXPIRED' } });
        await tx.seatAllocation.updateMany({
          where: { bookingId: booking.id, status: 'HELD' },
          data: { status: 'EXPIRED' },
        });
        await tx.payment.create({
          data: {
            bookingId: booking.id,
            amount: booking.totalFare,
            mode: paymentMode,
            status: paymentMode === 'TIMEOUT' ? 'TIMEOUT' : 'REFUNDED',
          },
        });

        const body = {
          error: 'Reservation hold has expired. Any late payment has been refunded.',
          code: 'HOLD_EXPIRED',
        };
        await saveIdempotency(tx, userId, idempotencyKey, requestHash, 410, body);
        return { statusCode: 410, body };
      }

      // Simulated payment failure -> release seats immediately
      if (paymentMode === 'FAIL') {
        await tx.booking.update({ where: { id: booking.id }, data: { status: 'FAILED' } });
        await tx.bookingPassenger.updateMany({ where: { bookingId: booking.id }, data: { status: 'FAILED' } });
        await tx.seatAllocation.updateMany({
          where: { bookingId: booking.id, status: 'HELD' },
          data: { status: 'CANCELLED' },
        });
        await tx.payment.create({
          data: { bookingId: booking.id, amount: booking.totalFare, mode: 'FAIL', status: 'FAILED' },
        });

        const body = { error: 'Payment failed. Held seats have been released.', code: 'PAYMENT_FAILED' };
        await saveIdempotency(tx, userId, idempotencyKey, requestHash, 402, body);
        return { statusCode: 402, body };
      }

      // Payment SUCCESS -> confirm seats OR assign monotonic Waitlist position
      let nextStatus = 'CONFIRMED';
      let wlPosition = null;

      if (booking.isWaitlistHold) {
        // Lock train_run row so WL numbering is strictly monotonic
        await tx.$executeRaw`SELECT id FROM train_runs WHERE id = ${booking.trainRunId} FOR UPDATE`;
        const maxWl = await tx.booking.aggregate({
          where: { trainRunId: booking.trainRunId, coachClass: booking.coachClass, wlPosition: { not: null } },
          _max: { wlPosition: true },
        });
        wlPosition = (maxWl._max.wlPosition || 0) + 1;
        nextStatus = 'WAITLISTED';
      } else {
        await tx.seatAllocation.updateMany({
          where: { bookingId: booking.id, status: 'HELD' },
          data: { status: 'CONFIRMED', expiresAt: null },
        });
      }

      await tx.booking.update({
        where: { id: booking.id },
        data: { status: nextStatus, wlPosition, expiresAt: null },
      });
      await tx.bookingPassenger.updateMany({
        where: { bookingId: booking.id },
        data: { status: nextStatus },
      });
      await tx.payment.create({
        data: { bookingId: booking.id, amount: booking.totalFare, mode: 'SUCCESS', status: 'SUCCESS' },
      });

      const updated = await tx.booking.findUnique({ where: { id: booking.id }, include: bookingInclude });
      const body = { booking: formatBooking(updated) };
      await saveIdempotency(tx, userId, idempotencyKey, requestHash, 200, body);
      return { statusCode: 200, body };
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

export async function cancelBooking({ userId, userRole, bookingId, idempotencyKey }) {
  const requestHash = hashPayload({ bookingId, action: 'cancel' });

  return prisma.$transaction(
    async (tx) => {
      await acquireIdempotencyLock(tx, userId, idempotencyKey);
      const cached = await checkIdempotency(tx, userId, idempotencyKey, requestHash);
      if (cached) return cached;

      await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${bookingId} FOR UPDATE`;
      const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });

      if (!booking) throw new AppError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
      if (booking.userId !== userId && userRole !== 'ADMIN') {
        throw new AppError(403, 'You do not have permission to cancel this booking', 'FORBIDDEN');
      }

      if (booking.status === 'CANCELLED') {
        const body = { booking: formatBooking(booking) };
        await saveIdempotency(tx, userId, idempotencyKey, requestHash, 200, body);
        return { statusCode: 200, body };
      }

      if (!['HELD', 'CONFIRMED', 'WAITLISTED'].includes(booking.status)) {
        throw new AppError(409, `Cannot cancel a booking in status ${booking.status}`, 'INVALID_BOOKING_STATE');
      }

      const wasPaid = booking.status === 'CONFIRMED' || booking.status === 'WAITLISTED';

      await tx.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', expiresAt: null } });
      await tx.bookingPassenger.updateMany({ where: { bookingId: booking.id }, data: { status: 'CANCELLED' } });
      await tx.seatAllocation.updateMany({
        where: { bookingId: booking.id, status: { in: ['HELD', 'CONFIRMED'] } },
        data: { status: 'CANCELLED' },
      });

      if (wasPaid) {
        await tx.payment.create({
          data: { bookingId: booking.id, amount: booking.totalFare, mode: 'SUCCESS', status: 'REFUNDED' },
        });
      }

      // Phase 4 hook: Waitlist Promotion Engine will plug in right here

      const promotedBookings =
        booking.status === 'CONFIRMED' || (booking.status === 'HELD' && !booking.isWaitlistHold)
          ? await promoteWaitlistedBookings(tx, {
              trainRunId: booking.trainRunId,
              coachClass: booking.coachClass,
            })
          : [];

      const updated = await tx.booking.findUnique({ where: { id: booking.id }, include: bookingInclude });
      const body = { booking: formatBooking(updated), promotedBookings};
      await saveIdempotency(tx, userId, idempotencyKey, requestHash, 200, body);
      return { statusCode: 200, body };
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

export async function getUserBookings(userId) {
  const bookings = await prisma.booking.findMany({
    where: { userId },
    include: bookingInclude,
    orderBy: { createdAt: 'desc' },
  });
  return bookings.map(formatBooking);
}

export async function getBookingByPnr(pnr, userId, userRole) {
  const booking = await prisma.booking.findUnique({
    where: { pnr },
    include: bookingInclude,
  });
  if (!booking) throw new AppError(404, 'PNR not found', 'BOOKING_NOT_FOUND');
  if (booking.userId !== userId && userRole !== 'ADMIN') {
    throw new AppError(403, 'You do not have permission to view this booking', 'FORBIDDEN');
  }
  return formatBooking(booking);
}