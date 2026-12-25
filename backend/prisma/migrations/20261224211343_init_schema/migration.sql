-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('PASSENGER', 'ADMIN');

-- CreateEnum
CREATE TYPE "CoachClass" AS ENUM ('AC_1A', 'AC_2A', 'AC_3A', 'SL', 'CC');

-- CreateEnum
CREATE TYPE "BerthType" AS ENUM ('LOWER', 'MIDDLE', 'UPPER', 'SIDE_LOWER', 'SIDE_UPPER', 'CHAIR');

-- CreateEnum
CREATE TYPE "TrainRunStatus" AS ENUM ('SCHEDULED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('HELD', 'CONFIRMED', 'WAITLISTED', 'EXPIRED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "AllocationStatus" AS ENUM ('HELD', 'CONFIRMED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('SUCCESS', 'FAIL', 'TIMEOUT');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('INITIATED', 'SUCCESS', 'FAILED', 'TIMEOUT', 'REFUNDED');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'PASSENGER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stations" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,

    CONSTRAINT "stations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trains" (
    "id" SERIAL NOT NULL,
    "train_number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_stops" (
    "id" SERIAL NOT NULL,
    "train_id" INTEGER NOT NULL,
    "station_id" INTEGER NOT NULL,
    "stop_order" INTEGER NOT NULL,
    "arrival_offset_min" INTEGER,
    "departure_offset_min" INTEGER,
    "day_offset" INTEGER NOT NULL DEFAULT 0,
    "distance_km" INTEGER NOT NULL,

    CONSTRAINT "route_stops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coach_types" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "coach_class" "CoachClass" NOT NULL,
    "total_seats" INTEGER NOT NULL,

    CONSTRAINT "coach_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coach_template_seats" (
    "id" SERIAL NOT NULL,
    "coach_type_id" INTEGER NOT NULL,
    "seat_number" INTEGER NOT NULL,
    "berth_type" "BerthType" NOT NULL,
    "bay_number" INTEGER NOT NULL,

    CONSTRAINT "coach_template_seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "train_coaches" (
    "id" SERIAL NOT NULL,
    "train_id" INTEGER NOT NULL,
    "coach_code" TEXT NOT NULL,
    "coach_type_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "train_coaches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seats" (
    "id" SERIAL NOT NULL,
    "train_coach_id" INTEGER NOT NULL,
    "seat_number" INTEGER NOT NULL,
    "berth_type" "BerthType" NOT NULL,
    "bay_number" INTEGER NOT NULL,

    CONSTRAINT "seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "train_fares" (
    "id" SERIAL NOT NULL,
    "train_id" INTEGER NOT NULL,
    "coach_class" "CoachClass" NOT NULL,
    "base_fare" INTEGER NOT NULL,
    "per_km_rate" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "train_fares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "train_runs" (
    "id" SERIAL NOT NULL,
    "train_id" INTEGER NOT NULL,
    "departure_date" DATE NOT NULL,
    "status" "TrainRunStatus" NOT NULL DEFAULT 'SCHEDULED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "train_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "train_run_seats" (
    "id" SERIAL NOT NULL,
    "train_run_id" INTEGER NOT NULL,
    "seat_id" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "train_run_seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" SERIAL NOT NULL,
    "pnr" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "train_run_id" INTEGER NOT NULL,
    "coach_class" "CoachClass" NOT NULL,
    "from_order" INTEGER NOT NULL,
    "to_order" INTEGER NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'HELD',
    "is_waitlist_hold" BOOLEAN NOT NULL DEFAULT false,
    "wl_position" INTEGER,
    "total_fare" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_passengers" (
    "id" SERIAL NOT NULL,
    "booking_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "age" INTEGER NOT NULL,
    "berth_pref" "BerthType",
    "seat_id" INTEGER,
    "status" "BookingStatus" NOT NULL DEFAULT 'HELD',

    CONSTRAINT "booking_passengers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seat_allocations" (
    "id" SERIAL NOT NULL,
    "train_run_id" INTEGER NOT NULL,
    "seat_id" INTEGER NOT NULL,
    "segment_idx" INTEGER NOT NULL,
    "booking_id" INTEGER NOT NULL,
    "status" "AllocationStatus" NOT NULL DEFAULT 'HELD',
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seat_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" SERIAL NOT NULL,
    "booking_id" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status_code" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "stations_code_key" ON "stations"("code");

-- CreateIndex
CREATE UNIQUE INDEX "trains_train_number_key" ON "trains"("train_number");

-- CreateIndex
CREATE UNIQUE INDEX "route_stops_train_id_stop_order_key" ON "route_stops"("train_id", "stop_order");

-- CreateIndex
CREATE UNIQUE INDEX "route_stops_train_id_station_id_key" ON "route_stops"("train_id", "station_id");

-- CreateIndex
CREATE UNIQUE INDEX "coach_types_code_key" ON "coach_types"("code");

-- CreateIndex
CREATE UNIQUE INDEX "coach_template_seats_coach_type_id_seat_number_key" ON "coach_template_seats"("coach_type_id", "seat_number");

-- CreateIndex
CREATE UNIQUE INDEX "train_coaches_train_id_coach_code_key" ON "train_coaches"("train_id", "coach_code");

-- CreateIndex
CREATE UNIQUE INDEX "train_coaches_train_id_position_key" ON "train_coaches"("train_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "seats_train_coach_id_seat_number_key" ON "seats"("train_coach_id", "seat_number");

-- CreateIndex
CREATE UNIQUE INDEX "train_fares_train_id_coach_class_key" ON "train_fares"("train_id", "coach_class");

-- CreateIndex
CREATE UNIQUE INDEX "train_runs_train_id_departure_date_key" ON "train_runs"("train_id", "departure_date");

-- CreateIndex
CREATE INDEX "train_run_seats_train_run_id_idx" ON "train_run_seats"("train_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "train_run_seats_train_run_id_seat_id_key" ON "train_run_seats"("train_run_id", "seat_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_pnr_key" ON "bookings"("pnr");

-- CreateIndex
CREATE INDEX "bookings_train_run_id_coach_class_status_wl_position_idx" ON "bookings"("train_run_id", "coach_class", "status", "wl_position");

-- CreateIndex
CREATE INDEX "bookings_status_expires_at_idx" ON "bookings"("status", "expires_at");

-- CreateIndex
CREATE INDEX "bookings_user_id_idx" ON "bookings"("user_id");

-- CreateIndex
CREATE INDEX "booking_passengers_booking_id_idx" ON "booking_passengers"("booking_id");

-- CreateIndex
CREATE INDEX "seat_allocations_train_run_id_segment_idx_status_idx" ON "seat_allocations"("train_run_id", "segment_idx", "status");

-- CreateIndex
CREATE INDEX "seat_allocations_booking_id_idx" ON "seat_allocations"("booking_id");

-- CreateIndex
CREATE INDEX "payments_booking_id_idx" ON "payments"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_user_id_key_key" ON "idempotency_keys"("user_id", "key");

-- AddForeignKey
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_train_id_fkey" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "stations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_template_seats" ADD CONSTRAINT "coach_template_seats_coach_type_id_fkey" FOREIGN KEY ("coach_type_id") REFERENCES "coach_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "train_coaches" ADD CONSTRAINT "train_coaches_train_id_fkey" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "train_coaches" ADD CONSTRAINT "train_coaches_coach_type_id_fkey" FOREIGN KEY ("coach_type_id") REFERENCES "coach_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seats" ADD CONSTRAINT "seats_train_coach_id_fkey" FOREIGN KEY ("train_coach_id") REFERENCES "train_coaches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "train_fares" ADD CONSTRAINT "train_fares_train_id_fkey" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "train_runs" ADD CONSTRAINT "train_runs_train_id_fkey" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "train_run_seats" ADD CONSTRAINT "train_run_seats_train_run_id_fkey" FOREIGN KEY ("train_run_id") REFERENCES "train_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "train_run_seats" ADD CONSTRAINT "train_run_seats_seat_id_fkey" FOREIGN KEY ("seat_id") REFERENCES "seats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_train_run_id_fkey" FOREIGN KEY ("train_run_id") REFERENCES "train_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_passengers" ADD CONSTRAINT "booking_passengers_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_passengers" ADD CONSTRAINT "booking_passengers_seat_id_fkey" FOREIGN KEY ("seat_id") REFERENCES "seats"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_allocations" ADD CONSTRAINT "seat_allocations_train_run_id_fkey" FOREIGN KEY ("train_run_id") REFERENCES "train_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_allocations" ADD CONSTRAINT "seat_allocations_seat_id_fkey" FOREIGN KEY ("seat_id") REFERENCES "seats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_allocations" ADD CONSTRAINT "seat_allocations_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "seat_allocations_active_unique_idx"
ON "seat_allocations" ("train_run_id", "seat_id", "segment_idx")
WHERE "status" IN ('HELD', 'CONFIRMED');