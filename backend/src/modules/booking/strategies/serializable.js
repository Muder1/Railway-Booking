import { selectBestSeats } from '../allocator.js';

export async function allocateSerializable(tx, { trainRunId, coachClass, fromOrder, toOrder, passengers }) {
  const candidates = await tx.$queryRaw`
    SELECT
      trs.id AS "trainRunSeatId",
      s.id AS "seatId",
      s.train_coach_id AS "trainCoachId",
      tc.coach_code AS "coachCode",
      tc.position AS "coachPosition",
      s.seat_number AS "seatNumber",
      s.berth_type AS "berthType",
      s.bay_number AS "bayNumber",
      (
        SELECT COUNT(*)::int
        FROM seat_allocations sa2
        WHERE sa2.train_run_id = ${trainRunId}
          AND sa2.seat_id = s.id
          AND (sa2.status = 'CONFIRMED' OR (sa2.status = 'HELD' AND sa2.expires_at > NOW()))
      ) AS "otherSegCount"
    FROM train_run_seats trs
    JOIN seats s ON s.id = trs.seat_id
    JOIN train_coaches tc ON tc.id = s.train_coach_id
    JOIN coach_types ct ON ct.id = tc.coach_type_id
    WHERE trs.train_run_id = ${trainRunId}
      AND ct.coach_class = ${coachClass}::"CoachClass"
      AND NOT EXISTS (
        SELECT 1
        FROM seat_allocations sa
        WHERE sa.train_run_id = ${trainRunId}
          AND sa.seat_id = s.id
          AND sa.segment_idx >= ${fromOrder}
          AND sa.segment_idx < ${toOrder}
          AND (sa.status = 'CONFIRMED' OR (sa.status = 'HELD' AND sa.expires_at > NOW()))
      )
    ORDER BY trs.seat_id ASC
  `;

  const chosen = selectBestSeats(candidates, passengers);
  if (!chosen) return { seats: null };

  const chosenSeatIds = chosen.map((c) => c.seatId);
  await tx.$executeRaw`
    UPDATE seat_allocations
    SET status = 'EXPIRED'
    WHERE train_run_id = ${trainRunId}
      AND seat_id = ANY(${chosenSeatIds}::int[])
      AND segment_idx >= ${fromOrder}
      AND segment_idx < ${toOrder}
      AND status = 'HELD'
      AND expires_at <= NOW()
  `;

  return { seats: chosen };
}