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

