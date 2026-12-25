import { Router } from 'express';
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../middleware/errorHandler.js';

const router = Router();

function formatOffsetTime(offsetMin) {
  if (offsetMin == null) return null;
  const minsInDay = ((offsetMin % 1440) + 1440) % 1440;
  const hh = String(Math.floor(minsInDay / 60)).padStart(2, '0');
  const mm = String(minsInDay % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

router.get('/:trainNumber/schedule', async (req, res, next) => {
  try {
    const train = await prisma.train.findUnique({
      where: { trainNumber: req.params.trainNumber },
      include: {
        routeStops: {
          include: { station: true },
          orderBy: { stopOrder: 'asc' },
        },
      },
    });
    if (!train) {
      throw new AppError(404, 'Train not found', 'TRAIN_NOT_FOUND');
    }

    res.json({
      trainNumber: train.trainNumber,
      trainName: train.name,
      stops: train.routeStops.map((s) => ({
        stopOrder: s.stopOrder,
        code: s.station.code,
        name: s.station.name,
        city: s.station.city,
        arrivalTime: formatOffsetTime(s.arrivalOffsetMin),
        departureTime: formatOffsetTime(s.departureOffsetMin),
        day: (s.dayOffset ?? 0) + 1,
        distanceKm: s.distanceKm,
      })),
    });
  } catch (err) {
    next(err);
  }
});

export default router;