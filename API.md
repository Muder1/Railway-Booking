# RailReserve — API Documentation

**Base URL:** `http://localhost:4000/api`  
**Content-Type:** `application/json`

---

## Authentication & Headers

| Header | Required On | Description |
|---|---|---|
| `Authorization: Bearer <jwt>` | All `/bookings/*`, `/admin/*`, `/auth/me` | JWT returned by `/auth/login` or `/auth/register`. |
| `Idempotency-Key: <unique-string>` | `POST /bookings/hold`, `/confirm`, `/cancel` | Prevents duplicate writes on retries. Reusing a key with a different body returns `422`. |
| `X-Concurrency-Strategy` | `POST /bookings/hold` (optional) | `pessimistic` (default), `optimistic`, or `serializable`. |

---

## 1. Auth Endpoints

### `POST /auth/register`
Creates a new `PASSENGER` account.
- **Request Body:**
  ```json
  { "name": "Aarav Shah", "email": "aarav@rail.dev", "password": "password123" }
  ```
- **Response (`201 Created`):**
  ```json
  { "token": "<jwt>", "user": { "id": 4, "name": "Aarav Shah", "email": "aarav@rail.dev", "role": "PASSENGER" } }
  ```

### `POST /auth/login`
Authenticates an existing user.
- **Request Body:**
  ```json
  { "email": "passenger1@rail.dev", "password": "password123" }
  ```
- **Response (`200 OK`):** `{ "token": "<jwt>", "user": { ... } }`
- **Errors:** `401 INVALID_CREDENTIALS`

### `GET /auth/me`
Returns the currently authenticated user. *(Requires `Authorization`)*
- **Response (`200 OK`):** `{ "user": { "id": 1, "name": "...", "email": "...", "role": "PASSENGER" } }`

---

## 2. Stations, Search & Train Schedules

### `GET /stations`
Lists all stations ordered by code.
- **Response (`200 OK`):**
  ```json
  { "stations": [{ "id": 1, "code": "ADI", "name": "Ahmedabad Junction", "city": "Ahmedabad" }] }
  ```

### `GET /trains/search?from=ADI&to=MMCT&date=YYYY-MM-DD`
Searches scheduled train runs serving `from → to` on `date` with segment-aware seat availability and fare calculation.
- **Query Params:** `from` (station code), `to` (station code), `date` (`YYYY-MM-DD`)
- **Response (`200 OK`):**
  ```json
  {
    "results": [
      {
        "trainRunId": 1,
        "trainNumber": "12010",
        "trainName": "Ahmedabad–Mumbai Shatabdi",
        "runDepartureDate": "2026-12-29",
        "distanceKm": 491,
        "durationMin": 360,
        "from": { "code": "ADI", "stopOrder": 1, "departureTime": "06:30" },
        "to": { "code": "MMCT", "stopOrder": 4, "arrivalTime": "12:30" },
        "classes": [
          { "coachClass": "CC", "fare": 937, "availableSeats": 32, "statusLabel": "AVAILABLE 32" }
        ]
      }
    ]
  }
  ```

### `GET /trains/:trainNumber/schedule`
Returns the full stop-by-stop route timetable for a train.
- **Response (`200 OK`):**
  ```json
  {
    "trainNumber": "12010",
    "trainName": "Ahmedabad–Mumbai Shatabdi",
    "stops": [
      { "stopOrder": 1, "code": "ADI", "name": "Ahmedabad Junction", "city": "Ahmedabad", "arrivalTime": null, "departureTime": "06:30", "day": 1, "distanceKm": 0 }
    ]
  }
  ```
- **Errors:** `404 TRAIN_NOT_FOUND`

---

## 3. Booking Endpoints *(Auth Required)*

### `POST /bookings/hold`
Atomically reserves seats across segments `[fromOrder, toOrder)` for `HOLD_TTL_SECONDS` (default 300s), or creates a waitlist hold if full and `allowWaitlist: true`.
- **Headers:** `Authorization`, `Idempotency-Key`, optional `X-Concurrency-Strategy`
- **Request Body:**
  ```json
  {
    "trainRunId": 1,
    "fromOrder": 1,
    "toOrder": 4,
    "coachClass": "CC",
    "allowWaitlist": true,
    "passengers": [
      { "name": "Riya Patel", "age": 24, "berthPref": "CHAIR" }
    ]
  }
  ```
- **Response (`201 Created`):**
  ```json
  {
    "booking": {
      "id": 12,
      "pnr": "PNR8F3K2A1B",
      "status": "HELD",
      "isWaitlistHold": false,
      "expiresAt": "2026-12-28T06:35:00.000Z",
      "totalFare": 937,
      "passengers": [{ "id": 15, "name": "Riya Patel", "age": 24, "status": "HELD", "seat": { "coachCode": "C1", "seatNumber": 1, "berthType": "CHAIR" } }]
    },
    "meta": { "strategy": "pessimistic", "retries": 0 }
  }
  ```
- **Errors:** `409 NO_SEATS_AVAILABLE`, `422 IDEMPOTENCY_PAYLOAD_MISMATCH`

### `POST /bookings/:id/confirm`
Runs simulated payment confirmation for an active `HELD` booking. Transitions to `CONFIRMED` (physical seats) or `WAITLISTED` (waitlist hold). Replaying with the same `Idempotency-Key` returns the original result without double-charging.
- **Headers:** `Authorization`, `Idempotency-Key`
- **Request Body:**
  ```json
  { "paymentMode": "SUCCESS", "simulateDelayMs": 0 }
  ```
  *(Supported `paymentMode` values: `SUCCESS`, `FAIL`, `TIMEOUT`)*
- **Response (`200 OK`):** `{ "booking": { "status": "CONFIRMED", "payments": [{ "status": "SUCCESS", "amount": 937 }] } }`
- **Errors:** `403 FORBIDDEN`, `410 HOLD_EXPIRED`, `402 PAYMENT_FAILED`, `408 PAYMENT_TIMEOUT`, `422 IDEMPOTENCY_PAYLOAD_MISMATCH`

### `POST /bookings/:id/cancel`
Cancels a `HELD`, `CONFIRMED`, or `WAITLISTED` booking, releases its segment allocations, and atomically promotes eligible FIFO `WAITLISTED` bookings whose full leg fits the freed segments.
- **Headers:** `Authorization`, `Idempotency-Key`
- **Response (`200 OK`):**
  ```json
  {
    "booking": { "id": 12, "pnr": "PNR8F3K2A1B", "status": "CANCELLED" },
    "promotedBookings": [{ "pnr": "PNR9C1D4E2F", "seats": ["C1-1"] }]
  }
  ```
- **Errors:** `403 FORBIDDEN`, `404 BOOKING_NOT_FOUND`

### `GET /bookings`
Lists all bookings belonging to the authenticated user.
- **Response (`200 OK`):** `{ "bookings": [...] }`

### `GET /bookings/:pnr`
Looks up a booking by PNR. *(Restricted to the booking owner or an `ADMIN`.)*
- **Response (`200 OK`):** `{ "booking": { ... } }`
- **Errors:** `403 FORBIDDEN`, `404 BOOKING_NOT_FOUND`

---

## 4. Admin Endpoints *(Requires `role: ADMIN`)*

| Method & Path | Description |
|---|---|
| `GET /admin/trains` | Lists all trains, routes, coaches, and scheduled runs. |
| `POST /admin/train-runs` | Schedules a new run (`{ "trainId": 1, "departureDate": "2026-12-30" }`) and initializes all `TrainRunSeat` rows. |
| `GET /admin/bookings` | System-wide audit table of all bookings across all users. |

- **Auth Errors:** `401 UNAUTHORIZED` (no/invalid token), `403 FORBIDDEN` (authenticated as `PASSENGER`).

---

## Standard Error Format

All errors return consistent JSON:
```json
{
  "error": {
    "code": "HOLD_EXPIRED",
    "message": "Booking hold has expired and seats were released"
  }
}
```