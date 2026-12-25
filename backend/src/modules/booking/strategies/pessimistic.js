import { selectBestSeats } from '../allocator.js';

async function lockCandidateSeats(tx, { trainRunId, coachClass, fromOrder, toOrder, skipLocked, limit }) {
  if (skipLocked) {
    const rows = await tx.$queryRaw`
      SELECT trs.seat_id AS "seatId"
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
      LIMIT ${limit}
      FOR UPDATE OF trs SKIP LOCKED
    `;
    return rows.map((r) => r.seatId);
  }

  const rows = await tx.$queryRaw`
    SELECT trs.seat_id AS "seatId"
    FROM train_run_seats trs
    JOIN seats s ON s.id = trs.seat_id
    JOIN train_coaches tc ON tc.id = s.train_coach_id
    JOIN coach_types ct ON ct.id = tc.coach_type_id
    WHERE trs.train_run_id = ${trainRunId}
      AND ct.coach_class = ${coachClass}::"CoachClass"
    ORDER BY trs.seat_id ASC
    FOR UPDATE OF trs
  `;
  return rows.map((r) => r.seatId);
}

async function fetchVerifiedCandidates(tx, { trainRunId, seatIds, fromOrder, toOrder }) {
  if (seatIds.length === 0) return [];

  // Fresh READ COMMITTED snapshot taken AFTER row locks are held — guaranteed to see all prior commits
  return tx.$queryRaw`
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
    WHERE trs.train_run_id = ${trainRunId}
      AND s.id = ANY(${seatIds}::int[])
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
}

export async function allocatePessimistic(tx, params) {
  const { trainRunId, coachClass, fromOrder, toOrder, passengers } = params;

  // 1. Fast path: lock a small batch with SKIP LOCKED for parallel throughput, then verify on a fresh snapshot
  const fastSeatIds = await lockCandidateSeats(tx, {
    trainRunId,
    coachClass,
    fromOrder,
    toOrder,
    skipLocked: true,
    limit: Math.max(passengers.length * 2, 2),
  });

  let candidates = await fetchVerifiedCandidates(tx, {
    trainRunId,
    seatIds: fastSeatIds,
    fromOrder,
    toOrder,
  });

  // 2. Fallback: deterministic ordered blocking lock + fresh-snapshot verification
  if (candidates.length < passengers.length) {
    const allSeatIds = await lockCandidateSeats(tx, {
      trainRunId,
      coachClass,
      fromOrder,
      toOrder,
      skipLocked: false,
    });
    candidates = await fetchVerifiedCandidates(tx, {
      trainRunId,
      seatIds: allSeatIds,
      fromOrder,
      toOrder,
    });
  }

  const chosen = selectBestSeats(candidates, passengers);
  if (!chosen) return { seats: null, retries: 0 };

  const chosenSeatIds = chosen.map((c) => c.seatId);

  // Lazily expire any stale HELD allocations on these seats before inserting new ones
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

  return { seats: chosen, retries: 0 };
}