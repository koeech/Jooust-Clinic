# JOOUST University Clinic — Student Appointment Booking System

A complete, working appointment-booking application for the clinic at **Jaramogi Oginga Odinga University of Science and Technology (JOOUST), Bondo**.

Students browse clinic services, pick a date and time, book, view and cancel appointments. Clinic staff manage services, schedules, holidays and every booking from a staff console. Slot availability is enforced by the database, so two students can never hold the same slot.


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



---

## Testing

```bash
npm test          # 60 API / security / concurrency tests (no browser needed)
npm run test:ui   # real-browser run (needs: npm i -D playwright && npx playwright install chromium)
SHOTS=./shots npm run test:ui   # also saves screenshots
```


## Deploying


**Docker:** a `Dockerfile` is included (not tested in the build environment). Mount a volume at `/app/data` so the database survives restarts:
```bash
docker build -t jooust-clinic .
docker run -d -p 3000:3000 -v clinicdata:/app/data -e ADMIN_PASSCODE='choose-a-strong-one' jooust-clinic
```

