# JOOUST University Clinic — Student Appointment Booking System

A complete, working appointment-booking application for the clinic at **Jaramogi Oginga Odinga University of Science and Technology (JOOUST), Bondo**.

Students browse clinic services, pick a date and time, book, view and cancel appointments. Clinic staff manage services, schedules, holidays and every booking from a staff console. Slot availability is enforced by the database, so two students can never hold the same slot.

## Screenshots

You can view Screenshots of the Project in ./shots


```bash
cd jooust-clinic
npm start
```

## Testing

```bash
npm test          
npm run test:ui   
SHOTS=./shots npm run test:ui   
```

## GitHub Pages deployment

Push to `main` to deploy the static site to GitHub Pages. No `API_BASE_URL` Actions variable is required.

GitHub Pages hosts only static files. The app's live services, bookings, and staff console require the Node.js API, so those features will not work from the Pages site without a separately hosted API.



**Docker:** 
```bash
docker build -t jooust-clinic .
docker run -d -p 3000:3000 -v clinicdata:/app/data -e 
```

