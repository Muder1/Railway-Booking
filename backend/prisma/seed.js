import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function buildBaySeats(bays, pattern) {
  const seats = [];
  let seatNumber = 1;
  for (let bay = 1; bay <= bays; bay++) {
    for (const berthType of pattern) {
      seats.push({ seatNumber: seatNumber++, berthType, bayNumber: bay });
    }
  }
  return seats;
}

async function createCoachType(code, coachClass, seats) {
  return prisma.coachType.upsert({
    where: { code },
    update: {},
    create: {
      code,
      coachClass,
      totalSeats: seats.length,
      templateSeats: { create: seats },
    },
    include: { templateSeats: true },
  });
}

async function attachCoachToTrain(trainId, coachCode, coachType, position) {
  return prisma.trainCoach.create({
    data: {
      trainId,
      coachCode,
      coachTypeId: coachType.id,
      position,
      seats: {
        create: coachType.templateSeats.map((s) => ({
          seatNumber: s.seatNumber,
          berthType: s.berthType,
          bayNumber: s.bayNumber,
        })),
      },
    },
    include: { seats: true },
  });
}

async function createTrainRunWithSeats(trainId, departureDate) {
  const coaches = await prisma.trainCoach.findMany({
    where: { trainId },
    include: { seats: true },
  });
  const allSeatIds = coaches.flatMap((c) => c.seats.map((s) => s.id));

  return prisma.trainRun.create({
    data: {
      trainId,
      departureDate,
      trainRunSeats: {
        create: allSeatIds.map((seatId) => ({ seatId })),
      },
    },
  });
}

async function main() {
  console.log('Seeding Railway-Booking database...');

  // 1. Users (password for all: password123)
  const passwordHash = await bcrypt.hash('password123', 10);
  await prisma.user.createMany({
    data: [
      { name: 'System Admin', email: 'admin@rail.dev', passwordHash, role: 'ADMIN' },
      { name: 'Aarav Patel', email: 'passenger1@rail.dev', passwordHash, role: 'PASSENGER' },
      { name: 'Meera Shah', email: 'passenger2@rail.dev', passwordHash, role: 'PASSENGER' },
    ],
    skipDuplicates: true,
  });

  // 2. Stations
  const stationDefs = [
    { code: 'MMCT', name: 'Mumbai Central', city: 'Mumbai' },
    { code: 'ST', name: 'Surat', city: 'Surat' },
    { code: 'BRC', name: 'Vadodara Junction', city: 'Vadodara' },
    { code: 'ADI', name: 'Ahmedabad Junction', city: 'Ahmedabad' },
    { code: 'JP', name: 'Jaipur Junction', city: 'Jaipur' },
    { code: 'NDLS', name: 'New Delhi', city: 'New Delhi' },
  ];
  const stations = {};
  for (const s of stationDefs) {
    stations[s.code] = await prisma.station.upsert({
      where: { code: s.code },
      update: {},
      create: s,
    });
  }

  // 3. Coach Blueprints
  const ct3A = await createCoachType(
    'LHB_3A_16',
    'AC_3A',
    buildBaySeats(2, ['LOWER', 'MIDDLE', 'UPPER', 'LOWER', 'MIDDLE', 'UPPER', 'SIDE_LOWER', 'SIDE_UPPER'])
  );
  const ct2A = await createCoachType(
    'LHB_2A_12',
    'AC_2A',
    buildBaySeats(2, ['LOWER', 'UPPER', 'LOWER', 'UPPER', 'SIDE_LOWER', 'SIDE_UPPER'])
  );
  const ctCC = await createCoachType(
    'LHB_CC_16',
    'CC',
    buildBaySeats(4, ['CHAIR', 'CHAIR', 'CHAIR', 'CHAIR'])
  );

  // 4. Train 1: Overnight Rajdhani (MMCT -> ST -> BRC -> ADI -> JP -> NDLS)
  const existingRajdhani = await prisma.train.findUnique({ where: { trainNumber: '12951' } });
  if (!existingRajdhani) {
    const rajdhani = await prisma.train.create({
      data: {
        trainNumber: '12951',
        name: 'Western Rajdhani Express',
        routeStops: {
          create: [
            { stationId: stations.MMCT.id, stopOrder: 1, arrivalOffsetMin: null, departureOffsetMin: 1020, dayOffset: 0, distanceKm: 0 },
            { stationId: stations.ST.id, stopOrder: 2, arrivalOffsetMin: 1185, departureOffsetMin: 1190, dayOffset: 0, distanceKm: 263 },
            { stationId: stations.BRC.id, stopOrder: 3, arrivalOffsetMin: 1275, departureOffsetMin: 1285, dayOffset: 0, distanceKm: 392 },
            { stationId: stations.ADI.id, stopOrder: 4, arrivalOffsetMin: 1380, departureOffsetMin: 1390, dayOffset: 0, distanceKm: 491 },
            { stationId: stations.JP.id, stopOrder: 5, arrivalOffsetMin: 1860, departureOffsetMin: 1870, dayOffset: 1, distanceKm: 1105 },
            { stationId: stations.NDLS.id, stopOrder: 6, arrivalOffsetMin: 2130, departureOffsetMin: null, dayOffset: 1, distanceKm: 1384 },
          ],
        },
        fares: {
          create: [
            { coachClass: 'AC_2A', baseFare: 500, perKmRate: 2.2 },
            { coachClass: 'AC_3A', baseFare: 300, perKmRate: 1.5 },
          ],
        },
      },
    });

    await attachCoachToTrain(rajdhani.id, 'A1', ct2A, 1);
    await attachCoachToTrain(rajdhani.id, 'B1', ct3A, 2);
    await attachCoachToTrain(rajdhani.id, 'B2', ct3A, 3);

    for (let offset = 1; offset <= 3; offset++) {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      d.setUTCDate(d.getUTCDate() + offset);
      await createTrainRunWithSeats(rajdhani.id, d);
    }
  }

  // 5. Train 2: Day Shatabdi (ADI -> BRC -> ST -> MMCT)
  const existingShatabdi = await prisma.train.findUnique({ where: { trainNumber: '12010' } });
  if (!existingShatabdi) {
    const shatabdi = await prisma.train.create({
      data: {
        trainNumber: '12010',
        name: 'Ahmedabad–Mumbai Shatabdi',
        routeStops: {
          create: [
            { stationId: stations.ADI.id, stopOrder: 1, arrivalOffsetMin: null, departureOffsetMin: 390, dayOffset: 0, distanceKm: 0 },
            { stationId: stations.BRC.id, stopOrder: 2, arrivalOffsetMin: 460, departureOffsetMin: 465, dayOffset: 0, distanceKm: 99 },
            { stationId: stations.ST.id, stopOrder: 3, arrivalOffsetMin: 555, departureOffsetMin: 560, dayOffset: 0, distanceKm: 228 },
            { stationId: stations.MMCT.id, stopOrder: 4, arrivalOffsetMin: 750, departureOffsetMin: null, dayOffset: 0, distanceKm: 491 },
          ],
        },
        fares: {
          create: [{ coachClass: 'CC', baseFare: 250, perKmRate: 1.4 }],
        },
      },
    });

    await attachCoachToTrain(shatabdi.id, 'C1', ctCC, 1);
    await attachCoachToTrain(shatabdi.id, 'C2', ctCC, 2);

    for (let offset = 1; offset <= 3; offset++) {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      d.setUTCDate(d.getUTCDate() + offset);
      await createTrainRunWithSeats(shatabdi.id, d);
    }
  }

  console.log('Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());