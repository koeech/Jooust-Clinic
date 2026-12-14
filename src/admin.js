'use strict';
const clock = require('./clock');
const { withTx } = require('./db');
const V = require('./validate');
const { ApiError } = V;
const { getSettings, ensureSlots, gridFor, slotStatus } = require('./slots');
const { SELECT_APPT, appointmentDTO, cancelAppointment, isoNow } = require('./booking');

const likeEscape = (s) => s.replace(/[\\%_]/g, (m) => '\\' + m);

// ------------------------------------------------------------------ appointments
function listAppointments(db, q) {
  const s = getSettings(db);
  const where = [];
  const params = [];
  if (['upcoming', 'confirmed', 'completed', 'cancelled'].includes(q.status)) { where.push('a.status = ?'); params.push(q.status); }
  if (q.status === 'active') where.push(`a.status IN ('upcoming','confirmed')`);
  const sid = V.intIn(q.service_id, 1, 1e9);
  if (sid) { where.push('a.service_id = ?'); params.push(sid); }
  if (clock.isValidDate(q.date_from)) { where.push('a.appointment_date >= ?'); params.push(q.date_from); }
  if (clock.isValidDate(q.date_to)) { where.push('a.appointment_date <= ?'); params.push(q.date_to); }
  if (q.when === 'upcoming') { where.push('a.appointment_date >= ?'); params.push(clock.today()); }
  if (q.q) {
    const like = `%${likeEscape(V.line(q.q, 60))}%`;
    where.push(`(a.appointment_reference LIKE ? ESCAPE '\\' OR st.full_name LIKE ? ESCAPE '\\' OR st.registration_number LIKE ? ESCAPE '\\')`);
    params.push(like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, V.intIn(q.page, 1, 1e6) || 1);
  const size = 20;
  const total = db.prepare(`SELECT COUNT(*) AS c FROM appointments a JOIN students st ON st.id = a.student_id ${clause}`).get(...params).c;
  const order = q.when === 'upcoming' ? 'a.appointment_date ASC, a.start_time ASC' : 'a.appointment_date DESC, a.start_time DESC';
  const rows = db.prepare(`${SELECT_APPT} ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  return { page, page_size: size, total, items: rows.map((r) => appointmentDTO(r, s, { admin: true })) };
}

const TRANSITIONS = {
  upcoming: ['confirmed', 'completed', 'cancelled'],
  confirmed: ['upcoming', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

function updateStatus(db, reference, status) {
  if (!['upcoming', 'confirmed', 'completed', 'cancelled'].includes(status)) throw new ApiError(422, 'VALIDATION', 'Unknown status.', { status: 'Invalid status.' });
  const cur = db.prepare('SELECT status FROM appointments WHERE appointment_reference = ?').get(String(reference).toUpperCase());
  if (!cur) throw new ApiError(404, 'NOT_FOUND', 'Appointment not found.');
  if (cur.status === status) return fetchOne(db, reference);
  if (!TRANSITIONS[cur.status].includes(status)) {
    throw new ApiError(409, 'BAD_TRANSITION', `A ${cur.status} appointment cannot be changed to ${status}.`);
  }
  if (status === 'cancelled') return cancelAppointment(db, reference, { by: 'admin', reason: 'Cancelled by clinic staff' });
  withTx(db, () => {
    db.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE appointment_reference = ?').run(status, isoNow(), String(reference).toUpperCase());
  });
  return fetchOne(db, reference);
}

function fetchOne(db, reference) {
  const row = db.prepare(`${SELECT_APPT} WHERE a.appointment_reference = ?`).get(String(reference).toUpperCase());
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Appointment not found.');
  return appointmentDTO(row, getSettings(db), { admin: true });
}

// ------------------------------------------------------------------ services
function listServices(db) {
  const today = clock.today();
  return db.prepare(
    `SELECT sv.*, (SELECT COUNT(*) FROM appointments a WHERE a.service_id = sv.id AND a.status IN ('upcoming','confirmed') AND a.appointment_date >= ?) AS upcoming_count
     FROM clinic_services sv ORDER BY sv.id`
  ).all(today).map((r) => ({
    id: r.id, service_name: r.service_name, description: r.description, duration_minutes: r.duration_minutes,
    icon: r.icon, is_active: !!r.is_active, upcoming_count: r.upcoming_count,
  }));
}

function mapUnique(err, field, message) {
  if (/UNIQUE/.test(String(err.message))) return new ApiError(409, 'DUPLICATE', message, { [field]: message });
  return err;
}

function createService(db, input) {
  const v = V.validateService(input);
  try {
    const r = db.prepare('INSERT INTO clinic_services (service_name, description, duration_minutes, icon) VALUES (?, ?, ?, ?)')
      .run(v.service_name, v.description, v.duration_minutes, v.icon);
    return listServices(db).find((x) => x.id === Number(r.lastInsertRowid));
  } catch (err) { throw mapUnique(err, 'service_name', 'A service with that name already exists.'); }
}

function updateService(db, id, input) {
  const cur = db.prepare('SELECT * FROM clinic_services WHERE id = ?').get(id);
  if (!cur) throw new ApiError(404, 'NOT_FOUND', 'Service not found.');
  const v = V.validateService(input);
  try {
    withTx(db, () => {
      db.prepare('UPDATE clinic_services SET service_name = ?, description = ?, duration_minutes = ?, icon = ? WHERE id = ?')
        .run(v.service_name, v.description, v.duration_minutes, v.icon, id);
      if (v.duration_minutes !== cur.duration_minutes) {
        // New duration => the old, never-used future slots no longer match. Keep any slot that has booking history.
        db.prepare(
          `DELETE FROM appointment_slots WHERE service_id = ? AND appointment_date >= ? AND availability_status = 'available'
           AND id NOT IN (SELECT slot_id FROM appointments)`
        ).run(id, clock.today());
      }
    });
  } catch (err) { throw mapUnique(err, 'service_name', 'A service with that name already exists.'); }
  return listServices(db).find((x) => x.id === id);
}

function setServiceActive(db, id, active) {
  const r = db.prepare('UPDATE clinic_services SET is_active = ? WHERE id = ?').run(active ? 1 : 0, id);
  if (!r.changes) throw new ApiError(404, 'NOT_FOUND', 'Service not found.');
  return listServices(db).find((x) => x.id === id);
}

// ------------------------------------------------------------------ settings
function getAdminSettings(db) {
  const s = getSettings(db);
  return { ...s, operating_days: s.operating_days.split(',').filter(Boolean).map(Number) };
}

function updateSettings(db, input) {
  const v = V.validateSettings(input);
  withTx(db, () => {
    db.prepare(
      `UPDATE clinic_settings SET clinic_name=?, location=?, contact_phone=?, contact_email=?, opening_time=?, closing_time=?,
        lunch_start=?, lunch_end=?, operating_days=?, cancellation_policy=?, cancellation_cutoff_hours=?, booking_window_days=?,
        min_lead_minutes=?, max_active_per_student=?, email_domain=? WHERE id = 1`
    ).run(v.clinic_name, v.location, v.contact_phone, v.contact_email, v.opening_time, v.closing_time, v.lunch_start, v.lunch_end,
      v.operating_days, v.cancellation_policy, v.cancellation_cutoff_hours, v.booking_window_days, v.min_lead_minutes,
      v.max_active_per_student, v.email_domain);
    // Hours may have changed: drop future slots that were never booked so they regenerate on the new grid.
    db.prepare(
      `DELETE FROM appointment_slots WHERE appointment_date >= ? AND availability_status = 'available'
       AND id NOT IN (SELECT slot_id FROM appointments)`
    ).run(clock.today());
  });
  return getAdminSettings(db);
}

// ------------------------------------------------------------------ slots
function adminSlots(db, serviceId, date) {
  if (!clock.isValidDate(date)) throw new ApiError(422, 'VALIDATION', 'Invalid date.', { date: 'Use YYYY-MM-DD.' });
  const service = db.prepare('SELECT * FROM clinic_services WHERE id = ?').get(serviceId);
  if (!service) throw new ApiError(404, 'NOT_FOUND', 'Service not found.');
  const s = getSettings(db);
  if (date >= clock.today()) ensureSlots(db, service, date, s);
  const rows = db.prepare(
    `SELECT sl.*, a.appointment_reference, a.status AS appt_status, st.full_name, st.registration_number
     FROM appointment_slots sl
     LEFT JOIN appointments a ON a.slot_id = sl.id AND a.status IN ('upcoming','confirmed','completed')
     LEFT JOIN students st ON st.id = a.student_id
     WHERE sl.service_id = ? AND sl.appointment_date = ? ORDER BY sl.start_time`
  ).all(service.id, date);
  const block = db.prepare('SELECT reason, service_id FROM blocked_dates WHERE blocked_date = ? AND (service_id IS NULL OR service_id = ?)').get(date, service.id);
  return {
    date, service: { id: service.id, name: service.service_name }, date_blocked: block ? { reason: block.reason, clinic_wide: block.service_id === null } : null,
    slots: rows.map((r) => ({
      id: r.id, start_time: r.start_time, end_time: r.end_time, availability_status: r.availability_status,
      public_status: slotStatus(r, s),
      appointment: r.appointment_reference ? { reference: r.appointment_reference, status: r.appt_status, student: r.full_name, registration_number: r.registration_number } : null,
    })),
  };
}

function generateSlots(db, input) {
  const from = input.from; const to = input.to;
  if (!clock.isValidDate(from) || !clock.isValidDate(to)) throw new ApiError(422, 'VALIDATION', 'Choose a valid date range.', { from: 'Use valid dates.' });
  if (to < from) throw new ApiError(422, 'VALIDATION', 'The end date must be on or after the start date.', { to: 'End must not be before start.' });
  if (clock.toNaive(to) - clock.toNaive(from) > 92 * 86400000) throw new ApiError(422, 'VALIDATION', 'Please generate at most 92 days at a time.', { to: 'Range too long (max 92 days).' });
  const s = getSettings(db);
  const services = input.service_id
    ? [db.prepare('SELECT * FROM clinic_services WHERE id = ?').get(V.intIn(input.service_id, 1, 1e9))].filter(Boolean)
    : db.prepare('SELECT * FROM clinic_services WHERE is_active = 1').all();
  if (!services.length) throw new ApiError(404, 'NOT_FOUND', 'Service not found.');
  let created = 0;
  for (const sv of services) {
    for (let d = from; d <= to; d = clock.addDays(d, 1)) {
      if (d < clock.today()) continue;
      const before = db.prepare('SELECT COUNT(*) AS c FROM appointment_slots WHERE service_id = ? AND appointment_date = ?').get(sv.id, d).c;
      ensureSlotsForce(db, sv, d, s);
      const after = db.prepare('SELECT COUNT(*) AS c FROM appointment_slots WHERE service_id = ? AND appointment_date = ?').get(sv.id, d).c;
      created += after - before;
    }
  }
  return { created, services: services.length };
}

/** Like ensureSlots, but ignores the booking window (admins may prepare slots further ahead). */
function ensureSlotsForce(db, service, date, s) {
  const { operatingDays } = require('./slots');
  if (!operatingDays(s).has(clock.weekday(date))) return;
  const blocked = db.prepare('SELECT 1 FROM blocked_dates WHERE blocked_date = ? AND (service_id IS NULL OR service_id = ?)').get(date, service.id);
  if (blocked) return;
  withTx(db, () => {
    const ins = db.prepare('INSERT OR IGNORE INTO appointment_slots (service_id, appointment_date, start_time, end_time) VALUES (?, ?, ?, ?)');
    for (const [a, b] of gridFor(s, service.duration_minutes)) ins.run(service.id, date, a, b);
  });
}

function createCustomSlot(db, input) {
  const sid = V.intIn(input.service_id, 1, 1e9);
  const service = sid && db.prepare('SELECT * FROM clinic_services WHERE id = ?').get(sid);
  if (!service) throw new ApiError(404, 'NOT_FOUND', 'Service not found.');
  const errors = {};
  if (!clock.isValidDate(input.date) || input.date < clock.today()) errors.date = 'Choose today or a future date.';
  if (!clock.isValidTime(input.start_time)) errors.start_time = 'Use HH:MM.';
  if (!clock.isValidTime(input.end_time)) errors.end_time = 'Use HH:MM.';
  if (!errors.start_time && !errors.end_time && input.start_time >= input.end_time) errors.end_time = 'End must be after start.';
  if (Object.keys(errors).length) V.fail(errors);
  return withTx(db, () => {
    const overlap = db.prepare(
      `SELECT 1 FROM appointment_slots WHERE service_id = ? AND appointment_date = ? AND start_time < ? AND end_time > ?`
    ).get(service.id, input.date, input.end_time, input.start_time);
    if (overlap) throw new ApiError(409, 'SLOT_OVERLAP', 'That time overlaps an existing slot for this service.', { start_time: 'Overlaps an existing slot.' });
    const r = db.prepare('INSERT INTO appointment_slots (service_id, appointment_date, start_time, end_time) VALUES (?, ?, ?, ?)')
      .run(service.id, input.date, input.start_time, input.end_time);
    return { id: Number(r.lastInsertRowid) };
  });
}

function setSlotBlocked(db, slotId, blocked) {
  return withTx(db, () => {
    const slot = db.prepare('SELECT * FROM appointment_slots WHERE id = ?').get(slotId);
    if (!slot) throw new ApiError(404, 'NOT_FOUND', 'Slot not found.');
    if (blocked) {
      if (slot.availability_status === 'booked') throw new ApiError(409, 'SLOT_BOOKED', 'This slot has a booking. Cancel the appointment first.');
      db.prepare(`UPDATE appointment_slots SET availability_status = 'blocked' WHERE id = ?`).run(slotId);
    } else if (slot.availability_status === 'blocked') {
      db.prepare(`UPDATE appointment_slots SET availability_status = 'available' WHERE id = ?`).run(slotId);
    }
    return { id: slotId, availability_status: blocked ? 'blocked' : 'available' };
  });
}

function deleteSlot(db, slotId) {
  return withTx(db, () => {
    const slot = db.prepare('SELECT * FROM appointment_slots WHERE id = ?').get(slotId);
    if (!slot) throw new ApiError(404, 'NOT_FOUND', 'Slot not found.');
    const used = db.prepare('SELECT 1 FROM appointments WHERE slot_id = ?').get(slotId);
    if (used || slot.availability_status === 'booked') throw new ApiError(409, 'SLOT_IN_USE', 'This slot has booking history and cannot be deleted. Block it instead.');
    db.prepare('DELETE FROM appointment_slots WHERE id = ?').run(slotId);
    return { deleted: true };
  });
}

// ------------------------------------------------------------------ blocked dates
function listBlocks(db) {
  return db.prepare(
    `SELECT b.id, b.blocked_date, b.service_id, b.reason, sv.service_name FROM blocked_dates b
     LEFT JOIN clinic_services sv ON sv.id = b.service_id
     WHERE b.blocked_date >= ? ORDER BY b.blocked_date, b.service_id`
  ).all(clock.addDays(clock.today(), -1)).map((r) => ({ id: r.id, date: r.blocked_date, service_id: r.service_id, service_name: r.service_name, reason: r.reason }));
}

function addBlock(db, input) {
  const errors = {};
  if (!clock.isValidDate(input.date)) errors.date = 'Choose a valid date.';
  const reason = V.line(input.reason || '', 100);
  if (reason.length < 2) errors.reason = 'Give a short reason (shown to students).';
  let sid = null;
  if (input.service_id) {
    sid = V.intIn(input.service_id, 1, 1e9);
    if (!sid || !db.prepare('SELECT 1 FROM clinic_services WHERE id = ?').get(sid)) errors.service_id = 'Unknown service.';
  }
  if (Object.keys(errors).length) V.fail(errors);
  try {
    const r = db.prepare('INSERT INTO blocked_dates (blocked_date, service_id, reason) VALUES (?, ?, ?)').run(input.date, sid, reason);
    const affected = db.prepare(
      `SELECT COUNT(*) AS c FROM appointments WHERE appointment_date = ? AND status IN ('upcoming','confirmed') ${sid ? 'AND service_id = ?' : ''}`
    ).get(...(sid ? [input.date, sid] : [input.date])).c;
    return { id: Number(r.lastInsertRowid), affected_appointments: affected };
  } catch (err) {
    throw mapUnique(err, 'date', 'That date is already blocked for the chosen scope.');
  }
}

function removeBlock(db, id) {
  const r = db.prepare('DELETE FROM blocked_dates WHERE id = ?').run(id);
  if (!r.changes) throw new ApiError(404, 'NOT_FOUND', 'Blocked date not found.');
  return { deleted: true };
}

// ------------------------------------------------------------------ students & stats
function listStudents(db, q) {
  const params = [];
  let where = '';
  if (q.q) {
    const like = `%${likeEscape(V.line(q.q, 60))}%`;
    where = `WHERE st.full_name LIKE ? ESCAPE '\\' OR st.registration_number LIKE ? ESCAPE '\\' OR st.email LIKE ? ESCAPE '\\'`;
    params.push(like, like, like);
  }
  return db.prepare(
    `SELECT st.id, st.full_name, st.registration_number, st.email, st.phone_number, st.created_at,
            COUNT(a.id) AS total, SUM(a.status IN ('upcoming','confirmed')) AS active, SUM(a.status = 'cancelled') AS cancelled
     FROM students st LEFT JOIN appointments a ON a.student_id = st.id ${where}
     GROUP BY st.id ORDER BY st.created_at DESC LIMIT 200`
  ).all(...params).map((r) => ({ ...r, active: r.active || 0, cancelled: r.cancelled || 0 }));
}

function stats(db) {
  const today = clock.today();
  const by = { upcoming: 0, confirmed: 0, completed: 0, cancelled: 0 };
  let total = 0;
  for (const r of db.prepare('SELECT status, COUNT(*) AS c FROM appointments GROUP BY status').all()) { by[r.status] = r.c; total += r.c; }
  const todayCount = db.prepare(`SELECT COUNT(*) AS c FROM appointments WHERE appointment_date = ? AND status IN ('upcoming','confirmed','completed')`).get(today).c;
  const next7 = db.prepare(`SELECT COUNT(*) AS c FROM appointments WHERE appointment_date BETWEEN ? AND ? AND status IN ('upcoming','confirmed')`).get(today, clock.addDays(today, 7)).c;
  const perService = db.prepare(
    `SELECT sv.service_name AS name, COUNT(a.id) AS count FROM clinic_services sv
     LEFT JOIN appointments a ON a.service_id = sv.id AND a.status != 'cancelled' GROUP BY sv.id ORDER BY count DESC, sv.service_name`
  ).all();
  const end = clock.addDays(today, 13);
  const daily = new Map(db.prepare(
    `SELECT appointment_date AS d, COUNT(*) AS c FROM appointments WHERE appointment_date BETWEEN ? AND ? AND status IN ('upcoming','confirmed','completed') GROUP BY appointment_date`
  ).all(today, end).map((r) => [r.d, r.c]));
  const workload = [];
  for (let i = 0; i < 14; i += 1) { const d = clock.addDays(today, i); workload.push({ date: d, count: daily.get(d) || 0 }); }
  const cap = db.prepare(`SELECT COUNT(*) AS total, SUM(availability_status = 'booked') AS booked FROM appointment_slots WHERE appointment_date BETWEEN ? AND ? AND availability_status != 'blocked'`).get(today, end);
  return {
    total, by_status: by, today: todayCount, next_7_days: next7,
    students: db.prepare('SELECT COUNT(*) AS c FROM students').get().c,
    cancellation_rate: total ? Math.round((by.cancelled / total) * 100) : 0,
    utilisation: cap.total ? Math.round(((cap.booked || 0) / cap.total) * 100) : 0,
    per_service: perService, workload,
  };
}

module.exports = {
  listAppointments, updateStatus, fetchOne, listServices, createService, updateService, setServiceActive,
  getAdminSettings, updateSettings, adminSlots, generateSlots, createCustomSlot, setSlotBlocked, deleteSlot,
  listBlocks, addBlock, removeBlock, listStudents, stats,
};
