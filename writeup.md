# RailReserve — Technical Architecture & Concurrency Writeup

## 1. Problem Statement & Core Invariants

Railway seat reservation is a classic high-contention inventory problem complicated by **multi-stop routes**: a single physical seat is not one atomic item, but a sequence of bookable leg segments between consecutive stations. A production-grade reservation engine must uphold five invariants simultaneously:

1. **Zero Double-Booking:** No two active (`HELD` or `CONFIRMED`) bookings may occupy the same `(train_run_id, seat_id, segment_idx)` tuple—even under thundering-herd contention.
2. **Segment Sharing & Anti-Fragmentation:** Non-overlapping legs (e.g., `S1→S3` and `S3→S5`) must be able to share one physical seat, preferentially packing onto partially occupied seats so full-route seats remain intact.
3. **Bounded Temporary Holds:** Unpaid holds must expire reliably; late payment confirmations must be rejected (`410 HOLD_EXPIRED`) without corrupting inventory.
4. **Strict Idempotency:** Network retries during hold, payment confirmation, or cancellation must never create duplicate bookings or double-charge a passenger.
5. **Segment-Aware Waitlist Fairness:** Cancellations must atomically promote queued waitlisted bookings in FIFO order *only* when every segment of the waitlisted leg is free.

---

## 2. Data Model & Segment Inventory Design

Rather than storing interval ranges and running complex overlap queries on every write, each journey from `fromOrder` to `toOrder` is decomposed into discrete atomic edge rows in `seat_allocations`:

- A route with stops `1, 2, 3, 4, 5` has 4 segments: `segment_idx ∈ {1, 2, 3, 4}` where index `k` represents the leg `Stop k → Stop (k+1)`.
- A booking for `fromOrder = 1, toOrder = 3` inserts allocation rows for `segment_idx ∈ {1, 2}`.
- A **partial unique index** at the PostgreSQL layer enforces the hard safety floor:
  ```sql
  CREATE UNIQUE INDEX seat_allocations_active_unique_idx
    ON seat_allocations (train_run_id, seat_id, segment_idx)
    WHERE status IN ('HELD', 'CONFIRMED');
  ```
  Even if an application bug or race condition ever attempted an overlapping insert, PostgreSQL rejects it atomically.

### Anti-Fragmentation Scoring
When choosing among available candidate seats for a requested leg, the allocator scores each seat by `otherSegCount` (the count of active allocations on that same seat outside the requested leg), berth preference match, and coach/bay proximity. Preferring seats with `otherSegCount > 0` packs short-leg passengers onto partially used seats, preserving untouched seats for end-to-end travelers.

---

## 3. Booking State Machine & Idempotency

```text
                ┌──────────────┐
   POST /hold ──▶     HELD     │
                └──────┬───────┘
         ┌─────────────┼─────────────┬──────────────┐
         ▼             ▼             ▼              ▼
  (Pay SUCCESS)  (Pay SUCCESS   (TTL elapsed   (Pay FAIL /
  physical seat)  WL hold)       or sweeper)    Cancel)
         │             │             │              │
         ▼             ▼             ▼              ▼
   ┌───────────┐ ┌────────────┐ ┌─────────┐  ┌───────────┐
   │ CONFIRMED │ │ WAITLISTED │ │ EXPIRED │  │ CANCELLED │
   └─────┬─────┘ └─────┬──────┘ └─────────┘  │ / FAILED  │
         │             │                     └───────────┘
         │  (Cancel)   │ (Auto-promoted on
         ▼             │  matching cancel)
   ┌───────────┐       │
   │ CANCELLED │───────┘──▶ CONFIRMED (concrete seat assigned)
   └───────────┘
```

- **Hold Expiry Safety:** A background sweeper (`expireStaleHolds`) periodically transitions expired `HELD` bookings and allocations to `EXPIRED`. Additionally, confirmation checks `expiresAt <= NOW()` inside the transaction (returning `410 HOLD_EXPIRED`), and seat allocation lazily expires stale `HELD` rows so seats are immediately reclaimable without waiting for the sweeper tick.
- **Idempotency Layer:** Every mutating request requires an `Idempotency-Key` header paired with a SHA-256 request payload hash stored in `idempotency_keys`. Concurrent retries with the same key and hash return the cached response without re-executing payment or allocation logic; reusing a key with a modified payload returns `422 IDEMPOTENCY_PAYLOAD_MISMATCH`.

---

## 4. Concurrency Strategies & Subtle PostgreSQL Mechanics

To evaluate trade-offs empirically, the booking service supports three interchangeable transaction strategies:

### A. Pessimistic (`FOR UPDATE SKIP LOCKED` + Fresh Snapshot Verification)
1. **Fast Path:** Locks a bounded batch of candidate `train_run_seats` rows using `FOR UPDATE OF trs SKIP LOCKED`, allowing concurrent transactions to fan out across distinct seats in parallel without blocking.
2. **Fallback Path:** If the fast path yields fewer seats than requested, locks the coach's `train_run_seats` in deterministic `ORDER BY trs.seat_id ASC` (eliminating deadlocks).
3. **Why a Two-Query Split Was Required:** Under PostgreSQL's `READ COMMITTED` isolation, a single `SELECT ... WHERE NOT EXISTS (SELECT 1 FROM seat_allocations ...) FOR UPDATE OF trs` evaluates its `NOT EXISTS` subquery against the snapshot taken *before* blocking on the row lock. If an earlier transaction commits a new `seat_allocations` row while the second transaction is waiting on `trs`, PostgreSQL does not re-check the subquery upon waking. Splitting lock acquisition and availability verification into a second query after locks are held forces a fresh `READ COMMITTED` snapshot, guaranteeing 100% seat utilization with zero spurious `409` conflicts.

### B. Optimistic (OCC Version CAS)
Reads available seats lock-free, selects the best candidates, and executes an atomic Compare-And-Swap (`UPDATE train_run_seats SET version = version + 1 WHERE id = ... AND version = expectedVersion`). On a version mismatch or unique-index conflict (`23505`), the transaction rolls back and retries with jittered backoff (up to 30 attempts).

### C. Serializable (PostgreSQL SSI)
Executes the allocation transaction at `ISOLATION LEVEL SERIALIZABLE`. PostgreSQL tracks SIREAD predicate locks across `seat_allocations` and `idempotency_keys`, aborting conflicting transactions with SQLSTATE `40001` (Prisma `P2034`). Under high contention, flat backoff caused lockstep retry exhaustion; switching to **full-jitter exponential backoff** (capped at 200 ms, up to 60 attempts) eliminated all 5xx failures.

---

## 5. Automated Evidence Suite

`npm run test:evidence` runs 8 end-to-end HTTP + PostgreSQL tests against an isolated `rail_test` database (`TRUNCATE ... RESTART IDENTITY CASCADE` between tests):

| # | Invariant Proven | Test Setup & Assertion | Result |
|---|---|---|---|
| 1a | Zero double-booking (`pessimistic`) | 25 concurrent holds for 4 seats → exactly 4 `201`, 21 `409`, 0 `5xx`, 0 duplicate allocations | **PASS** |
| 1b | Zero double-booking (`optimistic`) | 25 concurrent holds for 4 seats → exactly 4 `201`, 21 `409`, 0 `5xx`, 0 duplicate allocations | **PASS** |
| 1c | Zero double-booking (`serializable`) | 25 concurrent holds for 4 seats → exactly 4 `201`, 21 `409`, 0 `5xx`, 0 duplicate allocations | **PASS** |
| 2 | Segment sharing & anti-fragmentation | `1→3` and `3→5` pack onto the exact same physical seat; overlapping `2→4` gets seat #2 | **PASS** |
| 3 | Hold expiry & reclamation | 1s TTL expires → late confirm returns `410 HOLD_EXPIRED`; next buyer immediately gets the same seat | **PASS** |
| 4 | Concurrent idempotency | 10 simultaneous confirm retries → 1 `Payment` row; altered payload with same key → `422` | **PASS** |
| 5 | Segment-aware waitlist promotion | Seat full on `1→3` & `3→4`; cancel `1→3` → skips blocked `WL/1 (1→4)` and promotes `WL/2 (1→3)` | **PASS** |

---

## 6. Concurrency Benchmark Results

Executed via `npm run benchmark` against PostgreSQL on `rail_test` (40 concurrent HTTP hold requests competing for 10 physical seats across 5 stations):

### Workload A: High Contention (Same Full-Route Segment `1→5`)

| Strategy | Wall (ms) | Req/s | p50 (ms) | p95 (ms) | Max (ms) | Held | 409 Full | Errors | Retries | Double-Books |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **pessimistic** | **663** | **60.4** | **546** | **646** | **657** | 10 | 30 | 0 | **0** | 0 |
| **optimistic** | 790 | 50.7 | 622 | 774 | 790 | 10 | 30 | 0 | 18 | 0 |
| **serializable** | 1435 | 27.9 | 871 | 1294 | 1434 | 10 | 30 | 0 | 20 | 0 |

### Workload B: Mixed Overlapping & Non-Overlapping Segments (`1→3`, `3→5`, `1→5`, `2→4`)

| Strategy | Wall (ms) | Req/s | p50 (ms) | p95 (ms) | Max (ms) | Held | 409 Full | Errors | Retries | Double-Books |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **pessimistic** | **497** | **80.4** | **390** | **484** | **494** | **15** | 25 | 0 | **0** | 0 |
| **optimistic** | 672 | 59.5 | 521 | 667 | 671 | 13 | 27 | 0 | 20 | 0 |
| **serializable** | 1327 | 30.1 | 875 | 1283 | 1325 | **15** | 25 | 0 | 55 | 0 |

### Analysis & Production Recommendation
- **Pessimistic (`FOR UPDATE SKIP LOCKED`) is the clear default for production:** It achieves **2.16×–2.67× higher throughput** than `serializable` and **19%–35% higher throughput** than `optimistic` with **zero retries** and lower tail latency (`p95`).
- **Segment Packing Under Load:** In Workload B, `pessimistic` and `serializable` successfully packed **15 confirmed holds onto 10 physical seats** (`150%` physical seat utilization) by pairing `1→3` and `3→5` legs on shared berths. `optimistic` packed 13 because retry jitter shifted arrival order so more full-route `1→5` requests claimed untouched seats first.
- **Why SSI Retries Spike in Mixed Workloads:** PostgreSQL's SSI uses coarse-grained SIREAD predicate locks on `seat_allocations`, producing false-positive serialization aborts (`55 retries` in Workload B) even between transactions targeting disjoint segments.