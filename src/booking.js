'use strict';
const crypto = require('node:crypto');
const clock = require('./clock');
const { withTx } = require('./db');
const { ApiError } = require('./validate');
const { getSettings, operatingDays, dateState } = require('./slots');

const ACTIVE = ['upcoming', 'confirmed'];
const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newReference(date) {
  let tail = '';
  for (let i = 0; i < 6; i += 1) tail += REF_ALPHABET[crypto.randomInt(REF_ALPHABET.length)];
  return `JOU-${date.replace(/-/g, '')}-${tail}`;
}

const SELECT_APPT = `
  SELECT a.*, sv.service_name, sv.icon,
         st.full_name, st.registration_number, st.email, st.phone_number
  FROM appointments a
  JOIN clinic_services sv ON sv.id = a.service_id
  JOIN students st ON st.id = a.student_id`;

/** Whether an appointment may be cancelled right now, and if not, why. */
function cancelRule(row, s, { admin = false } = {}) {
  if (row.status === 'completed') return { ok: false, reason: 'Completed appointments cannot be cancelled.' };
  if (row.status === 'cancelled') return { ok: false, reason: 'This appointment is already cancelled.' };
  if (admin) return { ok: true };
  const hrs = clock.hoursUntil(row.appointment_date, row.start_time);
  if (hrs <= 0) return { ok: false, reason: 'This appointment has already started or passed.' };
  if (hrs < s.cancellation_cutoff_hours) {
    return { ok: false, reason: `Appointments can only be cancelled at least ${s.cancellation_cutoff_hours} hour${s.cancellation_cutoff_hours === 1 ? '' : 's'} before the start time.` };
  }
  return { ok: true };
}

function appointmentDTO(row, s, { admin = false } = {}) {
  const rule = cancelRule(row, s);
  const dto = {
    reference: row.appointment_reference,
    service: { id: row.service_id, name: row.service_name, icon: row.icon },
    appointment_date: row.appointment_date,
    start_time: row.start_time,
    end_time: row.end_time,
    status: row.status,
    reason: row.reason,
    additional_notes: row.additional_notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
    cancelled_at: row.cancelled_at,
    cancelled_by: row.cancelled_by,
    cancellation_reason: row.cancellation_reason,
    can_cancel: rule.ok,
    cancel_blocked_reason: rule.ok ? null : rule.reason,
  };
  if (admin) {
    dto.student = {
      id: row.student_id, full_name: row.full_name, registration_number: row.registration_number,
      email: row.email, phone_number: row.phone_number,
    };
  }
  return dto;
}

function isoNow() { return clock.isoNow().replace(/\.\d+Z$/, 'Z'); }

/** Create a booking. Everything from the availability re-check to the insert happens in one IMMEDIATE transaction. */
function createAppointment(db, studentId, input) {
  const s = getSettings(db);
  const row = withTx(db, () => {
    const student = db.prepare('SELECT id FROM students WHERE id = ?').get(studentId);
    if (!student) throw new ApiError(401, 'UNAUTHENTICATED', 'Your student profile could not be found.');

    const service = db.prepare('SELECT * FROM clinic_services WHERE id = ?').get(input.service_id);
    if (!service || !service.is_active) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'That clinic service is not available.');

    const slot = db.prepare('SELECT * FROM appointment_slots WHERE id = ? AND service_id = ?').get(input.slot_id, service.id);
    if (!slot) throw new ApiError(404, 'SLOT_NOT_FOUND', 'That time slot does not exist for this service.');

    // ---- availability re-check (authoritative; never trust the browser) ----
    const state = dateState(db, service.id, slot.appointment_date, s);
    if (state.status === 'past') throw new ApiError(409, 'DATE_PAST', 'You cannot book an appointment in the past.');
    if (state.status === 'out_of_window') throw new ApiError(409, 'DATE_TOO_FAR', `Appointments can only be booked up to ${s.booking_window_days} days ahead.`);
    if (state.status === 'closed') throw new ApiError(409, 'CLINIC_CLOSED', 'The clinic does not operate on that day.');
    if (state.status === 'blocked') throw new ApiError(409, 'DATE_BLOCKED', `That date is unavailable${state.reason ? ` (${state.reason})` : ''}.`);
    if (slot.availability_status === 'blocked') throw new ApiError(409, 'SLOT_BLOCKED', 'That time slot has been closed by the clinic.');
    if (slot.availability_status !== 'available') throw new ApiError(409, 'SLOT_TAKEN', 'Sorry, that time slot was just booked by someone else. Please choose another.');
    if (clock.minutesFromNow(slot.appointment_date, slot.start_time) < s.min_lead_minutes) {
      throw new ApiError(409, 'SLOT_CLOSED', s.min_lead_minutes > 0
        ? `Bookings close ${s.min_lead_minutes} minutes before the start time. Please choose a later slot.` : 'That time has already passed.');
    }

    // ---- student-side rules (clear messages; unique indexes remain the final backstop) ----
    const active = db.prepare(
      `SELECT COUNT(*) AS c FROM appointments WHERE student_id = ? AND status IN ('upcoming','confirmed')`
    ).get(studentId).c;
    if (active >= s.max_active_per_student) {
      throw new ApiError(409, 'LIMIT_REACHED', `You already have ${active} active appointments (limit ${s.max_active_per_student}). Cancel one or wait until it is completed.`);
    }
    const sameTime = db.prepare(
      `SELECT 1 FROM appointments WHERE student_id = ? AND appointment_date = ? AND start_time = ? AND status IN ('upcoming','confirmed')`
    ).get(studentId, slot.appointment_date, slot.start_time);
    if (sameTime) throw new ApiError(409, 'DUPLICATE_TIME', 'You already have an appointment at that date and time.');
    const sameDay = db.prepare(
      `SELECT 1 FROM appointments WHERE student_id = ? AND service_id = ? AND appointment_date = ? AND status IN ('upcoming','confirmed')`
    ).get(studentId, service.id, slot.appointment_date);
    if (sameDay) throw new ApiError(409, 'DUPLICATE_SERVICE_DAY', 'You already have an appointment for this service on that day.');

    // ---- write ----
    const now = isoNow();
    let id = null;
    for (let attempt = 0; attempt < 5 && id === null; attempt += 1) {
      try {
        const r = db.prepare(
          `INSERT INTO appointments (appointment_reference, student_id, service_id, slot_id, appointment_date, start_time, end_time,
                                     reason, additional_notes, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?)`
        ).run(newReference(slot.appointment_date), studentId, service.id, slot.id, slot.appointment_date, slot.start_time, slot.end_time,
          input.reason, input.additional_notes || '', now, now);
        id = Number(r.lastInsertRowid);
      } catch (err) {
        if (/appointment_reference/.test(err.message)) continue; // reference collision: retry with a new one
        throw err;
      }
    }
    if (id === null) throw new ApiError(500, 'REFERENCE_FAILED', 'Could not generate a reference number. Please try again.');

    const upd = db.prepare(`UPDATE appointment_slots SET availability_status = 'booked' WHERE id = ? AND availability_status = 'available'`).run(slot.id);
    if (upd.changes !== 1) throw new ApiError(409, 'SLOT_TAKEN', 'Sorry, that time slot was just booked by someone else. Please choose another.');

    return db.prepare(`${SELECT_APPT} WHERE a.id = ?`).get(id);
  });
  return appointmentDTO(row, s);
}

/** Translate low-level constraint failures into friendly API errors. */
function mapConstraintError(err) {
  if (err instanceof ApiError) return err;
  const msg = String(err && err.message || '');
  if (/UNIQUE constraint failed: appointments\.slot_id/.test(msg)) return new ApiError(409, 'SLOT_TAKEN', 'Sorry, that time slot was just booked by someone else. Please choose another.');
  if (/UNIQUE constraint failed: appointments\.student_id/.test(msg)) return new ApiError(409, 'DUPLICATE_BOOKING', 'You already have a matching appointment.');
  return err;
}

function listForStudent(db, studentId, { status } = {}) {
  const s = getSettings(db);
  const params = [studentId];
  let where = 'WHERE a.student_id = ?';
  if (status === 'upcoming') where += ` AND a.status IN ('upcoming','confirmed')`;
  else if (['completed', 'cancelled'].includes(status)) { where += ' AND a.status = ?'; params.push(status); }
  const rows = db.prepare(`${SELECT_APPT} ${where} ORDER BY a.appointment_date DESC, a.start_time DESC`).all(...params);
  return rows.map((r) => appointmentDTO(r, s));
}

function getForStudent(db, studentId, reference) {
  const s = getSettings(db);
  const row = db.prepare(`${SELECT_APPT} WHERE a.appointment_reference = ? AND a.student_id = ?`).get(String(reference).toUpperCase(), studentId);
  // Deliberately 404 (not 403) so students cannot probe which references exist.
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Appointment not found.');
  return appointmentDTO(row, s);
}

/** Cancel an appointment and release its slot (student or admin). */
function cancelAppointment(db, reference, { studentId = null, by = 'student', reason = '' } = {}) {
  const s = getSettings(db);
  const row = withTx(db, () => {
    const cur = studentId !== null
      ? db.prepare('SELECT * FROM appointments WHERE appointment_reference = ? AND student_id = ?').get(String(reference).toUpperCase(), studentId)
      : db.prepare('SELECT * FROM appointments WHERE appointment_reference = ?').get(String(reference).toUpperCase());
    if (!cur) throw new ApiError(404, 'NOT_FOUND', 'Appointment not found.');
    const rule = cancelRule(cur, s, { admin: by === 'admin' });
    if (!rule.ok) {
      const code = cur.status === 'completed' ? 'CANCEL_COMPLETED' : cur.status === 'cancelled' ? 'ALREADY_CANCELLED' : 'CANCEL_WINDOW_CLOSED';
      throw new ApiError(409, code, rule.reason);
    }
    const now = isoNow();
    db.prepare(
      `UPDATE appointments SET status = 'cancelled', cancelled_at = ?, updated_at = ?, cancelled_by = ?, cancellation_reason = ? WHERE id = ?`
    ).run(now, now, by, reason, cur.id);
    // Release the slot. It is bookable again only while still in the future and not date-blocked
    // (that eligibility is re-evaluated on every read and on every booking attempt).
    db.prepare(`UPDATE appointment_slots SET availability_status = 'available' WHERE id = ? AND availability_status = 'booked'`).run(cur.slot_id);
    return db.prepare(`${SELECT_APPT} WHERE a.id = ?`).get(cur.id);
  });
  return appointmentDTO(row, s, { admin: by === 'admin' });
}

function dashboard(db, studentId) {
  const s = getSettings(db);
  const counts = { total: 0, upcoming: 0, confirmed: 0, completed: 0, cancelled: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) AS c FROM appointments WHERE student_id = ? GROUP BY status').all(studentId)) {
    counts[r.status] = r.c;
    counts.total += r.c;
  }
  const today = clock.today();
  const nowT = clock.nowTime();
  const next = db.prepare(
    `${SELECT_APPT} WHERE a.student_id = ? AND a.status IN ('upcoming','confirmed')
       AND (a.appointment_date > ? OR (a.appointment_date = ? AND a.start_time >= ?))
     ORDER BY a.appointment_date, a.start_time LIMIT 1`
  ).get(studentId, today, today, nowT);
  const recent = db.prepare(`${SELECT_APPT} WHERE a.student_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 5`).all(studentId);
  return {
    counts: { ...counts, upcoming_total: counts.upcoming + counts.confirmed },
    next_appointment: next ? appointmentDTO(next, s) : null,
    recent: recent.map((r) => appointmentDTO(r, s)),
  };
}

module.exports = {
  ACTIVE, createAppointment, mapConstraintError, listForStudent, getForStudent, cancelAppointment, dashboard,
  appointmentDTO, cancelRule, SELECT_APPT, isoNow,
};
