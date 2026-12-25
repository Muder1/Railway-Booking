import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';

const router = Router();
router.use(requireAuth, requireRole('ADMIN'));

const createTrainSchema = z.object({
  trainNumber: z.string().min(3).max(10),
  name: z.string().min(3).max(120),
  routeStops: z
    .array(
      z.object({
        stationCode: z.string().min(2).max(10),
        stopOrder: z.number().int().positive(),
        arrivalOffsetMin: z.number().int().nonnegative().nullable(),
        departureOffsetMin: z.number().int().nonnegative().nullable(),
        dayOffset: z.number().int().nonnegative().default(0),
        distanceKm: z.number().int().nonnegative(),
      })
    )
    .min(2),
  fares: z
    .array(
      z.object({
        coachClass: z.enum(['AC_1A', 'AC_2A', 'AC_3A', 'SL', 'CC']),
        baseFare: z.number().int().positive(),
        perKmRate: z.number().positive(),
      })
    )
    .min(1),
});

const attachCoachSchema = z.object({
  coachCode: z.string().min(1).max(10),
  coachTypeCode: z.string().min(2),
  position: z.number().int().positive(),
});

const createRunSchema = z.object({
  trainId: z.number().int().positive(),
  departureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

router.get('/coach-types', async (_req, res, next) => {
  try {
    const coachTypes = await prisma.coachType.findMany({ orderBy: { code: 'asc' } });
    res.json({ coachTypes });
  } catch (err) {
    next(err);
  }
});

router.get('/trains', async (_req, res, next) => {
  try {
    const trains = await prisma.train.findMany({
      include: {
        routeStops: { include: { station: true }, orderBy: { stopOrder: 'asc' } },
        trainCoaches: { include: { coachType: true }, orderBy: { position: 'asc' } },
        fares: true,
        trainRuns: { orderBy: { departureDate: 'asc' } },
      },
      orderBy: { trainNumber: 'asc' },
    });
    res.json({ trains });
  } catch (err) {
    next(err);
  }
});

router.post('/trains', async (req, res, next) => {
  try {
    const data = createTrainSchema.parse(req.body);

    const codes = data.routeStops.map((s) => s.stationCode.toUpperCase());
    const stations = await prisma.station.findMany({ where: { code: { in: codes } } });
    const stationMap = new Map(stations.map((s) => [s.code, s.id]));

    for (const code of codes) {
      if (!stationMap.has(code)) {
        throw new AppError(400, `Unknown station code: ${code}`, 'INVALID_STATION');
      }
    }

    const train = await prisma.train.create({
      data: {
        trainNumber: data.trainNumber,
        name: data.name,
        routeStops: {
          create: data.routeStops.map((s) => ({
            stationId: stationMap.get(s.stationCode.toUpperCase()),
            stopOrder: s.stopOrder,
            arrivalOffsetMin: s.arrivalOffsetMin,
            departureOffsetMin: s.departureOffsetMin,
            dayOffset: s.dayOffset,
            distanceKm: s.distanceKm,
          })),
        },
        fares: { create: data.fares },
      },
      include: {
        routeStops: { include: { station: true }, orderBy: { stopOrder: 'asc' } },
        fares: true,
      },
    });

    res.status(201).json({ train });
  } catch (err) {
    next(err);
  }
});

router.post('/trains/:id/coaches', async (req, res, next) => {
  try {
    const trainId = Number(req.params.id);
    const data = attachCoachSchema.parse(req.body);

    const coachType = await prisma.coachType.findUnique({
      where: { code: data.coachTypeCode },
      include: { templateSeats: true },
    });
    if (!coachType) {
      throw new AppError(404, `CoachType ${data.coachTypeCode} not found`, 'NOT_FOUND');
    }

    const trainCoach = await prisma.trainCoach.create({
      data: {
        trainId,
        coachCode: data.coachCode,
        coachTypeId: coachType.id,
        position: data.position,
        seats: {
          create: coachType.templateSeats.map((ts) => ({
            seatNumber: ts.seatNumber,
            berthType: ts.berthType,
            bayNumber: ts.bayNumber,
          })),
        },
      },
      include: { coachType: true, _count: { select: { seats: true } } },
    });

    res.status(201).json({ trainCoach });
  } catch (err) {
    next(err);
  }
});

router.post('/train-runs', async (req, res, next) => {
  try {
    const data = createRunSchema.parse(req.body);
    const coaches = await prisma.trainCoach.findMany({
      where: { trainId: data.trainId },
      include: { seats: { select: { id: true } } },
    });

    const seatIds = coaches.flatMap((c) => c.seats.map((s) => s.id));
    if (seatIds.length === 0) {
      throw new AppError(400, 'Attach at least one coach before scheduling a train run', 'NO_COACHES');
    }

    const departureDate = new Date(`${data.departureDate}T00:00:00.000Z`);
    const trainRun = await prisma.trainRun.create({
      data: {
        trainId: data.trainId,
        departureDate,
        trainRunSeats: {
          create: seatIds.map((seatId) => ({ seatId })),
        },
      },
      include: { _count: { select: { trainRunSeats: true } } },
    });

    res.status(201).json({ trainRun });
  } catch (err) {
    next(err);
  }
});

router.get('/bookings', async (_req, res, next) => {
  try {
    const bookings = await prisma.booking.findMany({
      include: {
        user: { select: { id: true, name: true, email: true } },
        trainRun: { include: { train: { select: { trainNumber: true, name: true } } } },
        passengers: { include: { seat: { include: { trainCoach: true } } } },
        payments: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ bookings });
  } catch (err) {
    next(err);
  }
});

export default router;