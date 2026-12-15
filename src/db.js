'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Schema notes
 * ------------
 * - Double booking is prevented at the DATABASE level by partial unique indexes
 *   (ux_appt_active_slot etc.), independent of application code.
 * - All booking/cancellation writes run inside BEGIN IMMEDIATE transactions, which
 *   take SQLite's write lock up front, so two connections can never interleave
 *   a "check availability" and "insert booking" pair.
 * - Students authenticate with a password to obtain a random device token; only the
 *   password hash and SHA-256 token hash are stored.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name           TEXT NOT NULL CHECK (length(full_name) BETWEEN 2 AND 100),
  registration_number TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone_number        TEXT NOT NULL,
  token_hash          TEXT NOT NULL UNIQUE,
  password_hash       TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS clinic_services (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  service_name     TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(service_name) BETWEEN 2 AND 60),
  description      TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 240),
  icon             TEXT NOT NULL DEFAULT 'stethoscope',
  is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS clinic_settings (
  id                        INTEGER PRIMARY KEY CHECK (id = 1),
  clinic_name               TEXT NOT NULL,
  location                  TEXT NOT NULL DEFAULT '',
  contact_phone             TEXT NOT NULL DEFAULT '',
  contact_email             TEXT NOT NULL DEFAULT '',
  opening_time              TEXT NOT NULL,
  closing_time              TEXT NOT NULL,
  lunch_start               TEXT NOT NULL DEFAULT '',
  lunch_end                 TEXT NOT NULL DEFAULT '',
  operating_days            TEXT NOT NULL,
  cancellation_policy       TEXT NOT NULL,
  cancellation_cutoff_hours INTEGER NOT NULL DEFAULT 2 CHECK (cancellation_cutoff_hours BETWEEN 0 AND 168),
  booking_window_days       INTEGER NOT NULL DEFAULT 30 CHECK (booking_window_days BETWEEN 1 AND 180),
  min_lead_minutes          INTEGER NOT NULL DEFAULT 60 CHECK (min_lead_minutes BETWEEN 0 AND 1440),
  max_active_per_student    INTEGER NOT NULL DEFAULT 3 CHECK (max_active_per_student BETWEEN 1 AND 20),
  email_domain              TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS blocked_dates (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  blocked_date TEXT NOT NULL,
  service_id   INTEGER REFERENCES clinic_services(id) ON DELETE CASCADE,
  reason       TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_blocked_dates ON blocked_dates (blocked_date, ifnull(service_id, 0));

CREATE TABLE IF NOT EXISTS appointment_slots (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id          INTEGER NOT NULL REFERENCES clinic_services(id),
  appointment_date    TEXT NOT NULL,
  start_time          TEXT NOT NULL,
  end_time            TEXT NOT NULL,
  availability_status TEXT NOT NULL DEFAULT 'available' CHECK (availability_status IN ('available','booked','blocked')),
  CHECK (start_time < end_time),
  UNIQUE (service_id, appointment_date, start_time)
);
CREATE INDEX IF NOT EXISTS ix_slots_lookup ON appointment_slots (service_id, appointment_date, availability_status);

CREATE TABLE IF NOT EXISTS appointments (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_reference TEXT NOT NULL UNIQUE,
  student_id          INTEGER NOT NULL REFERENCES students(id),
  service_id          INTEGER NOT NULL REFERENCES clinic_services(id),
  slot_id             INTEGER NOT NULL REFERENCES appointment_slots(id),
  appointment_date    TEXT NOT NULL,
  start_time          TEXT NOT NULL,
  end_time            TEXT NOT NULL,
  reason              TEXT NOT NULL,
  additional_notes    TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','confirmed','completed','cancelled')),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  cancelled_at        TEXT,
  cancelled_by        TEXT CHECK (cancelled_by IN ('student','admin')),
  cancellation_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_appt_student ON appointments (student_id, appointment_date, start_time);
CREATE INDEX IF NOT EXISTS ix_appt_status_date ON appointments (status, appointment_date);
CREATE INDEX IF NOT EXISTS ix_appt_service_date ON appointments (service_id, appointment_date);

-- One ACTIVE (non-cancelled) appointment per slot: the hard guarantee against double booking.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appt_active_slot
  ON appointments (slot_id) WHERE status IN ('upcoming','confirmed','completed');
-- A student cannot hold two live appointments at the same date and time.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appt_student_time
  ON appointments (student_id, appointment_date, start_time) WHERE status IN ('upcoming','confirmed');
-- A student cannot hold two live bookings for the same service on the same day.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appt_student_service_day
  ON appointments (student_id, service_id, appointment_date) WHERE status IN ('upcoming','confirmed');
`;

const DEFAULT_SERVICES = [
  ['General Consultation', 'See a clinician for common illnesses, minor injuries and general health concerns. Prescriptions and referrals are issued where required.', 30, 'stethoscope'],
  ['Medical Check-up', 'A routine health assessment covering vitals, BMI and a physical examination. Useful for new-student intake, sports clearance or an annual wellness review.', 45, 'clipboard-check'],
  ['Dental Consultation', 'Dental examination, toothache assessment and guidance on oral hygiene. Treatment options and referrals are discussed during the visit.', 30, 'tooth'],
  ['Eye Examination', 'Vision screening and a basic eye-health assessment, with referral for glasses or specialist care when needed.', 30, 'eye'],
  ['Laboratory Services', 'Sample collection and basic diagnostic tests such as malaria, blood sugar, haemoglobin and urinalysis. Bring any lab request from your clinician.', 20, 'flask'],
  ['Mental Health Consultation', 'A confidential, supportive session with a counsellor or mental health professional for stress, anxiety, low mood, academic pressure or personal concerns.', 60, 'brain'],
  ['Vaccination Services', 'Routine and recommended immunisations such as tetanus and hepatitis B, subject to vaccine availability at the clinic.', 15, 'syringe'],
  ['Nutrition Consultation', 'Personalised dietary guidance for healthy eating, weight management and common nutrition-related conditions.', 30, 'apple'],
];

// Fixed-date Kenyan public holidays. Movable ones (Good Friday, Easter Monday, Eid)
// change every year, so clinic staff add them from Admin → Blocked dates.
const FIXED_HOLIDAYS = [
  ['01-01', "New Year's Day"], ['05-01', 'Labour Day'], ['06-01', 'Madaraka Day'],
  ['10-20', 'Mashujaa Day'], ['12-12', 'Jamhuri Day'], ['12-25', 'Christmas Day'], ['12-26', 'Boxing Day'],
];

function seed(db) {
  const hasSettings = db.prepare('SELECT 1 FROM clinic_settings WHERE id = 1').get();
  if (!hasSettings) {
    db.prepare(`INSERT INTO clinic_settings
      (id, clinic_name, location, contact_phone, contact_email, opening_time, closing_time, lunch_start, lunch_end,
       operating_days, cancellation_policy, cancellation_cutoff_hours, booking_window_days, min_lead_minutes,
       max_active_per_student, email_domain)
      VALUES (1, ?, ?, '', '', '08:00', '17:00', '13:00', '14:00', '1,2,3,4,5', ?, 2, 30, 60, 3, 'jooust.ac.ke')`).run(
      'JOOUST University Clinic',
      'Jaramogi Oginga Odinga University of Science and Technology, Bondo, Siaya County',
      'You may cancel an appointment up to 2 hours before its scheduled time. Cancelling early lets another student use the slot. Completed appointments cannot be cancelled. For urgent medical needs, do not book online — go to the clinic reception immediately.'
    );
    const ins = db.prepare('INSERT OR IGNORE INTO blocked_dates (blocked_date, service_id, reason) VALUES (?, NULL, ?)');
    for (const year of [2026, 2027, 2028]) for (const [md, name] of FIXED_HOLIDAYS) ins.run(`${year}-${md}`, name);
  }
  const n = db.prepare('SELECT COUNT(*) AS c FROM clinic_services').get().c;
  if (n === 0) {
    const ins = db.prepare('INSERT INTO clinic_services (service_name, description, duration_minutes, icon) VALUES (?, ?, ?, ?)');
    for (const s of DEFAULT_SERVICES) ins.run(...s);
  }
}

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 8000;');
  db.exec(SCHEMA);
  if (!db.prepare('PRAGMA table_info(students)').all().some((column) => column.name === 'password_hash')) {
    db.exec('ALTER TABLE students ADD COLUMN password_hash TEXT');
  }
  seed(db);
  return db;
}

const depth = new WeakMap();
/**
 * Run fn inside a BEGIN IMMEDIATE transaction (re-entrant). fn must be synchronous.
 * IMMEDIATE grabs the write lock before reading, so check-then-write sequences are atomic
 * across every connection to the same database file.
 */
function withTx(db, fn) {
  if ((depth.get(db) || 0) > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  } finally {
    depth.set(db, 0);
  }
}

module.exports = { openDb, withTx };
