import { prisma } from '../../config/prisma.js';

export async function expireStaleHolds() {
  const now = new Date();
  const expired = await prisma.booking.findMany({
    where: { status: 'HELD', expiresAt: { lte: now } },
    select: { id: true },
  });

  if (expired.length === 0) return 0;
  const ids = expired.map((b) => b.id);

  await prisma.$transaction([
    prisma.booking.updateMany({
      where: { id: { in: ids }, status: 'HELD' },
      data: { status: 'EXPIRED' },
    }),
    prisma.bookingPassenger.updateMany({
      where: { bookingId: { in: ids }, status: 'HELD' },
      data: { status: 'EXPIRED' },
    }),
    prisma.seatAllocation.updateMany({
      where: { bookingId: { in: ids }, status: 'HELD' },
      data: { status: 'EXPIRED' },
    }),
  ]);

  return ids.length;
}

export function startHoldSweeper(intervalMs) {
  const timer = setInterval(() => {
    expireStaleHolds().catch((err) => console.error('[HoldSweeper Error]', err));
  }, intervalMs);
  timer.unref();
  return timer;
}