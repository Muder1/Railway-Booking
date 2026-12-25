export function selectBestSeats(candidateSeats, passengers) {
  const needed = passengers.length;
  if (candidateSeats.length < needed) return null;

  // Group candidates by coach to encourage keeping a PNR together
  const byCoach = new Map();
  for (const seat of candidateSeats) {
    if (!byCoach.has(seat.trainCoachId)) byCoach.set(seat.trainCoachId, []);
    byCoach.get(seat.trainCoachId).push(seat);
  }

  // Score coaches: prefer coaches that can fit the entire group and have partially-used seats (anti-fragmentation)
  const coachGroups = [...byCoach.values()].sort((a, b) => {
    const aFits = a.length >= needed ? 1 : 0;
    const bFits = b.length >= needed ? 1 : 0;
    if (aFits !== bFits) return bFits - aFits;

    const aPartial = a.filter((s) => s.otherSegCount > 0).length;
    const bPartial = b.filter((s) => s.otherSegCount > 0).length;
    if (aPartial !== bPartial) return bPartial - aPartial;

    return a[0].coachPosition - b[0].coachPosition;
  });

  // Build ordered pool starting with the highest-scoring coach
  const pool = coachGroups.flat();
  const usedSeatIds = new Set();
  const assignments = [];

  for (const pax of passengers) {
    let bestSeat = null;
    let bestScore = -Infinity;

    for (const seat of pool) {
      if (usedSeatIds.has(seat.seatId)) continue;

      let score = 0;
      // 1. Keep in same coach as first assigned passenger
      if (assignments.length > 0 && seat.trainCoachId === assignments[0].trainCoachId) {
        score += 50;
        // Bonus for same bay
        if (seat.bayNumber === assignments[0].bayNumber) score += 20;
      }
      // 2. Anti-fragmentation: prefer seats already occupied on non-overlapping segments
      if (seat.otherSegCount > 0) score += 30 + Math.min(seat.otherSegCount * 5, 20);
      // 3. Berth preference match
      if (pax.berthPref && seat.berthType === pax.berthPref) score += 40;
      // 4. Deterministic tie-breaker: lower seat number first
      score -= seat.seatNumber * 0.01;

      if (score > bestScore) {
        bestScore = score;
        bestSeat = seat;
      }
    }

    if (!bestSeat) return null;
    usedSeatIds.add(bestSeat.seatId);
    assignments.push(bestSeat);
  }

  return assignments;
}