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

### Deploying with GitHub Pages and Render

GitHub Pages hosts only the static frontend; it cannot run the API or save profiles. Deploy the API separately:

1. In Render, create a Blueprint from this repository using `render.yaml`. It creates a paid Node service with a persistent disk for the SQLite database. Keep the disk attached so profiles and appointments survive restarts.
2. In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add `API_BASE_URL` with the HTTPS origin of the Render service, for example `https://jooust-clinic-api.onrender.com` (do not use the GitHub Pages URL or add `/api`).
3. Re-run the **Deploy to GitHub Pages** workflow. It injects that API origin into the static build. The Render blueprint restricts API browser access to `https://koeech.github.io`.
4. In Render, set a private `ADMIN_PASSCODE` if you want to choose the staff console passcode; the generated value is available in the service environment settings.

The Pages workflow intentionally fails if `API_BASE_URL` is missing or is not HTTPS, rather than deploying a frontend that cannot connect. Profiles created before password sign-in was added must use **Set a password for an existing profile** once before signing in normally.

Student passwords are stored as scrypt hashes. Password sign-in creates a new device token and invalidates the previous one. Password recovery is not automated; users who have already set a password and forgotten it should contact clinic staff.

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `ADMIN_PASSCODE` | generated | Staff console passcode |
| `DB_PATH` | `./data/clinic.db` | SQLite file location (use a persistent disk in production) |
| `TRUST_PROXY` | `0` | Set `1` only behind a reverse proxy, so rate limiting uses the real client IP |
| `WEB_ORIGIN` | empty | Comma-separated allowed frontend origins for cross-origin API requests |

Clinic behaviour (hours, days, lunch break, cancellation cut-off, booking window, limits) is edited in the staff console under **Clinic settings**, not in config files.

---

## What's in it

**Students**
- Sign in with registration number and password; create an account with name, registration number, institutional email and phone
- Existing profiles can set a password once by verifying registration number, institutional email and phone
- Profile details are editable later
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



**Docker:** a `Dockerfile` is included (not tested in the build environment). Mount a volume at `/app/data` so the database survives restarts:
```bash
docker build -t jooust-clinic .
docker run -d -p 3000:3000 -v clinicdata:/app/data -e ADMIN_PASSCODE='choose-a-strong-one' jooust-clinic
```

