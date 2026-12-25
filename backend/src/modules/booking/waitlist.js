import { allocatePessimistic } from './strategies/pessimistic.js';

function buildSegmentIndices(fromOrder, toOrder) {
  const segs = [];
  for (let idx = fromOrder; idx < toOrder; idx++) segs.push(idx);
  return segs;
}

export async function promoteWaitlistedBookings(tx, { trainRunId, coachClass }) {
  // Serialize waitlist promotions for this train run so two simultaneous cancellations never race
  await tx.$executeRaw`SELECT id FROM train_runs WHERE id = ${trainRunId} FOR UPDATE`;

  const waitlisted = await tx.booking.findMany({
    where: { trainRunId, coachClass, status: 'WAITLISTED' },
    include: { passengers: { orderBy: { id: 'asc' } } },
    orderBy: [{ wlPosition: 'asc' }, { createdAt: 'asc' }],
  });

  const promoted = [];

  for (const wlBooking of waitlisted) {
    const { seats } = await allocatePessimistic(tx, {
      trainRunId,
      coachClass,
      fromOrder: wlBooking.fromOrder,
      toOrder: wlBooking.toOrder,
      passengers: wlBooking.passengers,
    });

    // Still blocked on at least one segment (or not enough seats for full group) -> skip and check next WL
    if (!seats) continue;

    const claimed = await tx.booking.updateMany({
    where: { id: wlBooking.id, status: 'WAITLISTED' },
    data: { status: 'CONFIRMED', isWaitlistHold: false },
    });
    if (claimed.count === 0) continue; // Cancelled concurrently — skip cleanly

    for (let i = 0; i < wlBooking.passengers.length; i++) {
      await tx.bookingPassenger.update({
        where: { id: wlBooking.passengers[i].id },
        data: { seatId: seats[i].seatId, status: 'CONFIRMED' },
      });
    }

    const segments = buildSegmentIndices(wlBooking.fromOrder, wlBooking.toOrder);
    const allocationRows = [];
    for (const chosen of seats) {
      for (const segmentIdx of segments) {
        allocationRows.push({
          trainRunId,
          seatId: chosen.seatId,
          segmentIdx,
          bookingId: wlBooking.id,
          status: 'CONFIRMED',
          expiresAt: null,
        });
      }
    }
    await tx.seatAllocation.createMany({ data: allocationRows });

    promoted.push({
      id: wlBooking.id,
      pnr: wlBooking.pnr,
      previousWlPosition: wlBooking.wlPosition,
      seats: seats.map((s) => `${s.coachCode}-${s.seatNumber}`),
    });
  }

  return promoted;
}