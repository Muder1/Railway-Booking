# RailReserve — High-Concurrency Railway Booking System

A full-stack railway reservation system built with **Node.js, Express, Prisma ORM, PostgreSQL, React, Vite, and Tailwind CSS**. Engineered around segment-based seat inventory, zero double-booking under thundering-herd contention, idempotent payment confirmation, and FIFO segment-aware waitlist promotion.

---

## Key Features

- **Segment-Based Seat Inventory & Anti-Fragmentation:** Multiple bookings share the same physical berth when their journey legs do not overlap (e.g., `S1→S3` and `S3→S5` pack onto the same seat), maximizing train utilization while preventing overlapping allocations.
- **Pluggable Concurrency Control:** Compare three database concurrency strategies on live requests or benchmarks via `X-Concurrency-Strategy`:
  - `pessimistic` — PostgreSQL `FOR UPDATE SKIP LOCKED` fast path with deterministic ordered fallback and fresh-snapshot verification.
  - `optimistic` — Optimistic Concurrency Control (OCC) with version CAS and retry backoff.
  - `serializable` — PostgreSQL Serializable Snapshot Isolation (SSI) with full-jitter exponential backoff.
- **Hold → Confirm / Expire State Machine:** Temporary seat holds with a live countdown timer, automatic background sweeper, lazy expiration during allocation, and `410 HOLD_EXPIRED` rejection for late payments.
- **Idempotent Mutations:** `Idempotency-Key` enforcement across hold, confirm, and cancel endpoints—safe under concurrent retries, with `422 IDEMPOTENCY_PAYLOAD_MISMATCH` protection on payload tampering.
- **Segment-Aware Waitlist Promotion:** Cancellations atomically scan queued `WAITLISTED` PNRs in FIFO order and promote only bookings whose full requested leg fits the newly freed segments.
- **Modern React UI:** Hero search with station swap and quick date pills, expandable full train schedules, class-aware berth/Chair Car preferences, 3-step checkout with boarding-pass E-ticket, resumable holds, and an Admin fleet/audit panel.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Backend** | Node.js (ESM), Express, Prisma ORM, Zod, bcryptjs, JWT |
| **Database** | PostgreSQL 16 (Docker, isolated `rail_dev` & `rail_test` databases) |
| **Frontend** | React 19, Vite, Tailwind CSS v4, Lucide Icons |
| **Testing** | Node.js built-in test runner (`node:test`), custom concurrency benchmark harness |

---

## Project Structure

```text
Railway-Booking/
├── docker-compose.yml        # PostgreSQL container (port 5433)
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma     # Relational schema & partial unique index
│   │   ├── migrations/
│   │   └── seed.js           # Stations, trains, coaches, runs & demo users
│   ├── scripts/
│   │   ├── run-tests.js      # Isolated rail_test migration + test runner
│   │   └── benchmark.js      # 3-strategy contention benchmark
│   ├── tests/
│   │   └── evidence.test.js  # 8-test automated correctness proof suite
│   └── src/
│       ├── app.js
│       ├── server.js
│       └── modules/          # auth, train, search, booking (strategies), admin, jobs
└── frontend/
    ├── vite.config.js        # Proxies /api -> http://localhost:4000
    └── src/
        ├── api/client.js
        ├── context/          # AuthContext, ToastContext
        └── components/       # SearchTrains, BookingModal, MyBookings, AdminPanel
```

---

## Quick Start

### 1. Start PostgreSQL
From the repository root:
```powershell
docker compose up -d
docker compose exec postgres psql -U rail_user -d rail_dev -c "CREATE DATABASE rail_test;"
```
Ensure both `rail_dev` and `rail_test` databases exist on `localhost:5433`.

### 2. Configure & Seed the Backend
```powershell
cd backend
npm install
```

Create `backend/.env`:
```env
PORT=4000
DATABASE_URL="postgresql://postgres:postgres@localhost:5433/rail_dev?schema=public"
TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5433/rail_test?schema=public"
JWT_SECRET="replace-with-a-strong-secret"
HOLD_TTL_SECONDS=300
BENCHMARK_MODE=true
```

Apply migrations, seed sample data, and start the API server:
```powershell
npm run db:migrate
npm run db:seed
npm run dev
```
The API runs on `http://localhost:4000`.

### 3. Start the Frontend
In a second terminal:
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

### Seeded Demo Accounts (Password: `password123`)
- **Passenger 1:** `passenger1@rail.dev`
- **Passenger 2:** `passenger2@rail.dev`
- **Admin:** `admin@rail.dev`

---

## Verification & Benchmarking

Both scripts automatically migrate and target the isolated `rail_test` database without modifying `rail_dev`.

### Run Automated Evidence Suite (8 Invariant Proofs)
```powershell
cd backend
npm run test:evidence
```
Verifies:
1. Zero double-booking under 25 concurrent holds for 4 seats (`pessimistic`, `optimistic`, and `serializable`).
2. Non-overlapping segment sharing & anti-fragmentation packing (`1→3` + `3→5` reuse one seat; `2→4` takes another).
3. Hold expiry rejecting late confirmation (`410 HOLD_EXPIRED`) and releasing the seat.
4. Concurrent idempotency (10 simultaneous confirm retries → 1 payment row; payload mismatch → `422`).
5. Segment-aware FIFO waitlist promotion (`WL/2` on `1→3` promoted while blocked `WL/1` on `1→4` remains queued).

### Run Concurrency Strategy Benchmark
```powershell
cd backend
npm run benchmark
```
Benchmarks `pessimistic`, `optimistic`, and `serializable` across 40 concurrent requests for 10 physical seats under both **High Contention (Full-Route)** and **Mixed Segment** workloads. See [API.md](./API.md) for full endpoint documentation and [WRITEUP.md](./WRITEUP.md) for architecture & benchmark analysis.