# JOOUST University Clinic — Student Appointment Booking System

A complete, working appointment-booking application for the clinic at **Jaramogi Oginga Odinga University of Science and Technology (JOOUST), Bondo**.

Students browse clinic services, pick a date and time, book, view and cancel appointments. Clinic staff manage services, schedules, holidays and every booking from a staff console. Slot availability is enforced by the database, so two students can never hold the same slot.

> **Two things you should know up front**
> 1. **Authentication (passwords / login / password reset) was deliberately left out**, as requested. Students use a device-linked profile instead, and staff use a single shared passcode. This is explained in [Authentication](#authentication-what-was-skipped-and-what-replaces-it). It is fine for a pilot or demo; read that section before a university-wide rollout.
> 2. **Stack differs from the brief's preferred one** (Next.js / Postgres / Prisma). This was built in an environment without package installs, so it uses Node's built-in SQLite and zero dependencies. Why and how to migrate: [Stack](#stack-and-why).

---

## Run it

Requires **Node.js 22.5 or newer** (it uses the built-in `node:sqlite`). No `npm install` is needed — there are no dependencies.

```bash
cd jooust-clinic
npm start
```

Then open <http://localhost:3000>.

| What | Where |
|---|---|
| Student portal | `http://localhost:3000/` |
| Staff console | `http://localhost:3000/#/admin` |
| Staff passcode | Printed in the terminal on first start and saved to `data/admin-passcode.txt`. Or set your own with `ADMIN_PASSCODE=...` |

On first start the database is created and seeded with the clinic settings, the 8 sample services, and Kenyan fixed-date public holidays for 2026–2028.

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `ADMIN_PASSCODE` | generated | Staff console passcode |
| `DB_PATH` | `./data/clinic.db` | SQLite file location (use a persistent disk in production) |
| `TRUST_PROXY` | `0` | Set `1` only behind a reverse proxy, so rate limiting uses the real client IP |

Clinic behaviour (hours, days, lunch break, cancellation cut-off, booking window, limits) is edited in the staff console under **Clinic settings**, not in config files.

---

## What's in it

**Students**
- Profile set-up (name, registration number, institutional email, phone), editable later
- Dashboard: welcome, totals (total / upcoming / completed / cancelled), next appointment, recent bookings, clinic info, empty state
- Services page with icon, description, duration, next available time, search, details dialog
- 5-step booking: service → calendar → time slot → details (pre-filled) → review & confirm
- Calendar greys out past dates, closed days, holidays/blocked dates and fully booked days; shows open-slot counts
- Slot grid shows booked slots as unavailable and refreshes every 8 seconds, so a slot someone else just took disappears from view
- Unique reference (`JOU-20261214-AB3XK9`), success screen, copy button
- My Appointments with status filters, detail page, and cancellation with a confirmation dialog

**Staff**
- Overview: totals, today, next 7 days, cancellation rate, 14-day utilisation, 14-day workload chart, bookings per service
- Appointments: search, filter by status / service / date range, view student contact details, confirm / complete / cancel
- Services: add, edit, activate / deactivate
- Schedule & slots: per-service, per-date slot view; block / unblock / delete a slot; add custom slots; generate slots for a date range; block a date for the whole clinic or one service
- Students directory
- Clinic settings: opening and closing times, lunch break, operating days, cancellation cut-off, booking window, minimum notice, per-student active limit, required email domain, policy text

**Appointment statuses:** Upcoming → Confirmed → Completed, or Cancelled. Completed and cancelled appointments cannot be changed further.

---

## How double booking is prevented

Three independent layers, so no single mistake can cause a clash:

1. **Database constraint.** A partial unique index (`ux_appt_active_slot`) allows only **one** non-cancelled appointment per slot. If application code were ever wrong, SQLite itself rejects the second insert.
2. **Transaction.** Every booking and cancellation runs inside `BEGIN IMMEDIATE`, which takes the write lock *before* the availability check. The check and the insert are therefore atomic, even across separate processes.
3. **Server-side re-check.** Immediately before inserting, the server re-verifies everything — service active, slot exists and is free, date not past / not blocked / inside the booking window / clinic open, minimum notice, per-student limits. The browser is never trusted.

Cancelling sets the appointment to `cancelled` and flips the slot back to `available` in the same transaction. Whether a released slot is *bookable* is re-evaluated on every read, so a slot whose start time has passed, or whose date has since been blocked, is not offered again.

Further indexes stop one student holding two live bookings at the same time, or two for the same service on the same day.

### Cancellation rules (configurable by staff)
- Completed appointments can never be cancelled.
- Students cannot cancel within *N* hours of the start (default 2); staff can cancel at any time.
- Students cannot cancel something already cancelled, started, or past.

---

## Authentication: what was skipped and what replaces it

You asked to skip authentication, so there are **no passwords, no login page and no password reset**. To keep the "students only see their own appointments" requirement real, there is a lightweight substitute:

- **Students:** creating a profile issues a random 256-bit token stored in the browser. Only its SHA-256 hash is stored in the database. Every student API call is authorised by that token, and all queries are scoped to the token's owner. Another student's reference returns **404** (not 403), so references can't be probed. To use a second device, "I already have a profile" asks for registration number **and** email **and** phone number, then signs the old device out.
- **Staff:** one shared passcode, compared in constant time, rate-limited to 6 attempts per 10 minutes, exchanged for an 8-hour session token.

**Honest limits of this approach**
- Anyone who knows a student's registration number, email and phone number could reconnect as them. They do not need a password, because there isn't one.
- Clearing browser data signs a student out until they reconnect.
- Staff share one passcode, so actions are not attributed to individuals.
- Staff sessions are held in memory and end if the server restarts.

**Before a full university rollout, add real authentication.** The clean seam is `studentByToken()` in `src/students.js` and the `auth: 'student'` / `auth: 'admin'` checks in `server.js`. Suggested path: university SSO (Microsoft 365 / Google Workspace, if JOOUST uses one) or email-verified accounts with hashed passwords (argon2 / scrypt), plus individual staff accounts.

---

## Stack and why

| Layer | Used | Brief preferred |
|---|---|---|
| Runtime | Node 22 | Node |
| Server | Plain `node:http`, one dependency-free file set | Next.js / API |
| Database | SQLite (`node:sqlite`), WAL mode | PostgreSQL + Prisma |
| Frontend | Vanilla ES modules, hand-written CSS, Lucide-style SVG icons | React + Tailwind + Lucide |
| Language | JavaScript | TypeScript |

Package installs were disabled in the build environment, so nothing outside Node itself could be added. The upside is that the app has no `node_modules`, nothing to patch, and starts in milliseconds. SQLite is a good fit for one clinic on one server (thousands of bookings a day is far beyond what it needs).

**Moving to PostgreSQL later:** the schema in `src/db.js` is standard SQL. The pieces to port are the partial unique indexes (Postgres supports them identically), `BEGIN IMMEDIATE` → `BEGIN` + `SELECT … FOR UPDATE` on the slot row, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, and `AUTOINCREMENT` → `GENERATED … AS IDENTITY`. All database access lives in `src/*.js`; the HTTP layer and frontend would not change. You would also need to make those functions async.

---

## Database

`src/db.js` holds the full schema. Tables:

| Table | Notes |
|---|---|
| `students` | name, registration number (unique), email (unique), phone, `token_hash` |
| `clinic_services` | name (unique), description, duration, icon, `is_active` |
| `appointment_slots` | service, date, start, end, `availability_status` (available / booked / blocked); unique on (service, date, start) |
| `appointments` | reference (unique), student, service, slot, date/time snapshot, reason, notes, status, `created_at`, `updated_at`, `cancelled_at`, `cancelled_by`, `cancellation_reason` |
| `clinic_settings` | single row: name, location, contacts, hours, lunch, operating days, policy, cut-off, window, limits, email domain |
| `blocked_dates` | holidays / closures, clinic-wide or per service |

Slots are created lazily the first time a date is viewed (following operating days, hours, lunch and the service's duration), or in bulk from **Schedule & slots → Generate slots**. Changing clinic hours or a service's duration regenerates future **unbooked** slots only; existing bookings are never moved.

All times are stored as wall-clock values in **East Africa Time (UTC+3)**, which is the clinic's local time. This keeps behaviour identical wherever the server is hosted.

---



**Do before going live:** serve over **HTTPS** (put it behind Caddy, nginx or your host's TLS) and set `TRUST_PROXY=1`. Back up `data/clinic.db`.

---

## Testing

```bash
npm test          # 60 API / security / concurrency tests (no browser needed)
npm run test:ui   # real-browser run (needs: npm i -D playwright && npx playwright install chromium)
SHOTS=./shots npm run test:ui   # also saves screenshots
```

Both suites use a throw-away database. They were run against this build and **all passed: 60/60 API tests, and the full browser run with zero console errors or CSP violations.**

The API tests cover your 15 scenarios: registration, reconnect, services, selection, calendar rules (past / weekend / holiday), booking, slot becoming unavailable, second student refused, viewing, cancelling, slot release and re-booking, completed appointments not cancellable, students unable to read or cancel each other's appointments, the admin operations, and concurrency. The concurrency tests include **14 separate OS processes, each with its own database connection, racing for one slot** — exactly one wins, the other 13 get a clean "slot taken" — plus 20 simultaneous HTTP requests, a cancel/rebook race, and a direct raw-SQL insert proving SQLite itself refuses a second active booking.

The browser test drives the real UI on a desktop and a 390 px phone: profile creation, services, calendar, slot selection, booking, seeing the slot blocked, viewing, cancelling, the slot reappearing, profile editing, accessibility basics (skip link, accessible names), then the whole staff console, including checking a student session cannot open it.

---

## Deploying

**Any VPS / university server (simplest):** install Node 22, copy the folder, run with a process manager (`pm2 start server.js --node-args="--disable-warning=ExperimentalWarning"` or a `systemd` unit), and front it with Caddy or nginx for HTTPS. Set `ADMIN_PASSCODE`, `TRUST_PROXY=1`, and point `DB_PATH` somewhere that is backed up.

**Docker:** a `Dockerfile` is included (not tested in the build environment). Mount a volume at `/app/data` so the database survives restarts:
```bash
docker build -t jooust-clinic .
docker run -d -p 3000:3000 -v clinicdata:/app/data -e ADMIN_PASSCODE='choose-a-strong-one' jooust-clinic
```


---



## Project layout

```
server.js            HTTP server, routing, rate limiting, security headers, static files
src/db.js            schema, constraints, seed data, transaction helper
src/slots.js         slot grid generation, availability rules, calendar data
src/booking.js       transactional booking and cancellation, student queries
src/admin.js         staff operations and statistics
src/students.js      profiles and device tokens
src/validate.js      server-side validation and sanitising
src/clock.js         clinic time (EAT) helpers
public/              the single-page app (index.html, css/, js/, js/pages/)
test/                API tests, concurrency worker, browser test
```
