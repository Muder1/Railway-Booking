import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../middleware/errorHandler.js';

const router = Router();

const searchSchema = z.object({
  from: z.string().min(2).max(10),
  to: z.string().min(2).max(10),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

function formatOffsetTime(offsetMin) {
  if (offsetMin == null) return null;
  const minsInDay = offsetMin % 1440;
  const hh = String(Math.floor(minsInDay / 60)).padStart(2, '0');
  const mm = String(minsInDay % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

router.get('/stations', async (_req, res, next) => {
  try {
    const stations = await prisma.station.findMany({ orderBy: { code: 'asc' } });
    res.json({ stations });
  } catch (err) {
    next(err);
  }
});

router.get('/trains/search', async (req, res, next) => {
  try {
    const { from, to, date } = searchSchema.parse(req.query);
    const fromCode = from.toUpperCase();
    const toCode = to.toUpperCase();

    if (fromCode === toCode) {
      throw new AppError(400, 'Source and destination stations must be different', 'INVALID_ROUTE');
    }

    const [fromStation, toStation] = await Promise.all([
      prisma.station.findUnique({ where: { code: fromCode } }),
      prisma.station.findUnique({ where: { code: toCode } }),
    ]);

    if (!fromStation || !toStation) {
      throw new AppError(404, 'One or both station codes were not found', 'STATION_NOT_FOUND');
    }

    // Find trains that visit both stations in the right order
    const candidateTrains = await prisma.train.findMany({
      where: {
        AND: [
          { routeStops: { some: { stationId: fromStation.id } } },
          { routeStops: { some: { stationId: toStation.id } } },
        ],
      },
      include: {
        routeStops: { include: { station: true }, orderBy: { stopOrder: 'asc' } },
        fares: true,
      },
    });

    const results = [];

    for (const train of candidateTrains) {
      const fromStop = train.routeStops.find((s) => s.stationId === fromStation.id);
      const toStop = train.routeStops.find((s) => s.stationId === toStation.id);
      if (!fromStop || !toStop || fromStop.stopOrder >= toStop.stopOrder) continue;

      // Adjust for overnight trains where boarding happens on dayOffset > 0
      const runDate = new Date(`${date}T00:00:00.000Z`);
      runDate.setUTCDate(runDate.getUTCDate() - fromStop.dayOffset);

      const trainRun = await prisma.trainRun.findUnique({
        where: { trainId_departureDate: { trainId: train.id, departureDate: runDate } },
      });
      if (!trainRun || trainRun.status !== 'SCHEDULED') continue;

      // Exact continuous seat count per class (ignoring expired holds)
      const classCounts = await prisma.$queryRaw`
        SELECT
          ct.coach_class AS "coachClass",
          COUNT(s.id)::int AS "totalSeats",
          COUNT(s.id) FILTER (
            WHERE NOT EXISTS (
              SELECT 1
              FROM seat_allocations sa
              WHERE sa.train_run_id = ${trainRun.id}
                AND sa.seat_id = s.id
                AND sa.segment_idx >= ${fromStop.stopOrder}
                AND sa.segment_idx < ${toStop.stopOrder}
                AND (
                  sa.status = 'CONFIRMED'
                  OR (sa.status = 'HELD' AND sa.expires_at > NOW())
                )
            )
          )::int AS "availableSeats"
        FROM train_coaches tc
        JOIN coach_types ct ON ct.id = tc.coach_type_id
        JOIN seats s ON s.train_coach_id = tc.id
        WHERE tc.train_id = ${train.id}
        GROUP BY ct.coach_class
        ORDER BY ct.coach_class ASC
      `;

      // Active waitlist counts per class
      const waitlistCounts = await prisma.booking.groupBy({
        by: ['coachClass'],
        where: { trainRunId: trainRun.id, status: 'WAITLISTED' },
        _count: { id: true },
      });
      const wlMap = new Map(waitlistCounts.map((w) => [w.coachClass, w._count.id]));
      const fareMap = new Map(train.fares.map((f) => [f.coachClass, f]));
      const distanceKm = toStop.distanceKm - fromStop.distanceKm;

      const classes = classCounts.map((c) => {
        const fareRule = fareMap.get(c.coachClass);
        const fare = fareRule ? Math.round(fareRule.baseFare + distanceKm * fareRule.perKmRate) : 0;
        const waitlisted = wlMap.get(c.coachClass) || 0;
        return {
          coachClass: c.coachClass,
          totalSeats: c.totalSeats,
          availableSeats: c.availableSeats,
          waitlistCount: waitlisted,
          statusLabel: c.availableSeats > 0 ? `AVAILABLE ${c.availableSeats}` : `WL ${waitlisted + 1}`,
          fare,
        };
      });

      results.push({
        trainRunId: trainRun.id,
        trainId: train.id,
        trainNumber: train.trainNumber,
        trainName: train.name,
        runDepartureDate: trainRun.departureDate.toISOString().slice(0, 10),
        boardingDate: date,
        from: {
          code: fromStation.code,
          name: fromStation.name,
          stopOrder: fromStop.stopOrder,
          departureTime: formatOffsetTime(fromStop.departureOffsetMin),
          dayOffset: fromStop.dayOffset,
        },
        to: {
          code: toStation.code,
          name: toStation.name,
          stopOrder: toStop.stopOrder,
          arrivalTime: formatOffsetTime(toStop.arrivalOffsetMin),
          dayOffset: toStop.dayOffset,
        },
        distanceKm,
        durationMin:
          toStop.arrivalOffsetMin != null && fromStop.departureOffsetMin != null
            ? toStop.arrivalOffsetMin - fromStop.departureOffsetMin
            : null,
        classes,
      });
    }

    res.json({ query: { from: fromCode, to: toCode, date }, results });
  } catch (err) {
    next(err);
  }
});

export default router;