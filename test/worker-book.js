'use strict';
// Separate OS process with its OWN SQLite connection: used to prove double booking is impossible
// even when independent connections race for the same slot.
const { openDb } = require('../src/db');
const booking = require('../src/booking');

const [dbPath, studentId, slotId, serviceId, startAt] = process.argv.slice(2);
const db = openDb(dbPath);
const wait = Number(startAt) - Date.now();

function run() {
  try {
    const a = booking.createAppointment(db, Number(studentId), { service_id: Number(serviceId), slot_id: Number(slotId), reason: 'Concurrency test', additional_notes: '' });
    process.stdout.write(JSON.stringify({ ok: true, reference: a.reference }) + '\n');
  } catch (err) {
    const e = booking.mapConstraintError(err);
    process.stdout.write(JSON.stringify({ ok: false, code: e.code || 'UNEXPECTED', message: String(e.message) }) + '\n');
  }
  db.close();
}
// Synchronised start so all workers hit the database at (nearly) the same instant.
setTimeout(run, Math.max(0, wait));
