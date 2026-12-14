'use strict';
const clock = require('./clock');
const { withTx } = require('./db');
const { ApiError } = require('./validate');

function getSettings(db) {
  return db.prepare('SELECT * FROM clinic_settings WHERE id = 1').get();
}

function operatingDays(s) {
  return new Set(String(s.operating_days).split(',').filter(Boolean).map(Number));
}

/** The slot grid for a service on an operating day: back-to-back slots of the service's duration, skipping lunch. */
function gridFor(s, durationMinutes) {
  const open = clock.toMinutes(s.opening_time);
  const close = clock.toMinutes(s.closing_time);
  const lunchOn = s.lunch_start && s.lunch_end;
  const ls = lunchOn ? clock.toMinutes(s.lunch_start) : 0;
  const le = lunchOn ? clock.toMinutes(s.lunch_end) : 0;
  const out = [];
  let t = open;
  while (t + durationMinutes <= close) {
    if (lunchOn && t < le && t + durationMinutes > ls) { t = le; continue; }
    out.push([clock.fromMinutes(t), clock.fromMinutes(t + durationMinutes)]);
    t += durationMinutes;
  }
  return out;
}

function blockFor(db, serviceId, date) {
  return db.prepare(
    `SELECT reason, service_id FROM blocked_dates
     WHERE blocked_date = ? AND (service_id IS NULL OR service_id = ?)
     ORDER BY service_id IS NULL DESC LIMIT 1`
  ).get(date, serviceId);
}

/** Structural state of a date for a service (before counting slots). */
function dateState(db, serviceId, date, s) {
  const today = clock.today();
  if (date < today) return { status: 'past' };
  if (date > clock.addDays(today, s.booking_window_days)) return { status: 'out_of_window' };
  if (!operatingDays(s).has(clock.weekday(date))) return { status: 'closed' };
  const b = blockFor(db, serviceId, date);
  if (b) return { status: 'blocked', reason: b.reason || (b.service_id === null ? 'Clinic closed' : 'Unavailable'), clinic_wide: b.service_id === null };
  return { status: 'open' };
}

/** Lazily materialise the slot rows for a service/date (idempotent). */
function ensureSlots(db, service, date, s) {
  if (dateState(db, service.id, date, s).status !== 'open') return;
  const grid = gridFor(s, service.duration_minutes);
  const existing = db.prepare('SELECT COUNT(*) AS c FROM appointment_slots WHERE service_id = ? AND appointment_date = ?').get(service.id, date).c;
  if (existing >= grid.length) return;
  withTx(db, () => {
    const ins = db.prepare('INSERT OR IGNORE INTO appointment_slots (service_id, appointment_date, start_time, end_time) VALUES (?, ?, ?, ?)');
    for (const [a, b] of grid) ins.run(service.id, date, a, b);
  });
}

/** Public status of a single slot row, as students see it. */
function slotStatus(row, s) {
  if (row.availability_status === 'booked') return 'booked';
  if (row.availability_status === 'blocked') return 'blocked';
  if (clock.minutesFromNow(row.appointment_date, row.start_time) < s.min_lead_minutes) return 'closed';
  return 'available';
}

function getService(db, id, { activeOnly = true } = {}) {
  const row = db.prepare('SELECT * FROM clinic_services WHERE id = ?').get(id);
  if (!row || (activeOnly && !row.is_active)) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'That clinic service is not available.');
  return row;
}

function listSlots(db, serviceId, date) {
  if (!clock.isValidDate(date)) throw new ApiError(422, 'VALIDATION', 'Invalid date.', { date: 'Use YYYY-MM-DD.' });
  const service = getService(db, serviceId);
  const s = getSettings(db);
  const state = dateState(db, service.id, date, s);
  if (state.status !== 'open') return { date, service_id: service.id, state, slots: [], available_count: 0 };
  ensureSlots(db, service, date, s);
  const rows = db.prepare(
    `SELECT id, start_time, end_time, availability_status, appointment_date FROM appointment_slots
     WHERE service_id = ? AND appointment_date = ? ORDER BY start_time`
  ).all(service.id, date);
  const slots = rows.map((r) => ({ id: r.id, start_time: r.start_time, end_time: r.end_time, status: slotStatus(r, s) }));
  return { date, service_id: service.id, state, slots, available_count: slots.filter((x) => x.status === 'available').length };
}

/** Per-day availability for a month calendar. */
function monthAvailability(db, serviceId, ym) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym || '')) throw new ApiError(422, 'VALIDATION', 'Invalid month.', { month: 'Use YYYY-MM.' });
  const service = getService(db, serviceId);
  const s = getSettings(db);
  const { first, last } = clock.monthRange(ym);
  const days = [];
  for (let d = first; d <= last; d = clock.addDays(d, 1)) {
    const state = dateState(db, service.id, d, s);
    if (state.status === 'open') ensureSlots(db, service, d, s);
    days.push({ date: d, ...state });
  }
  const rows = db.prepare(
    `SELECT appointment_date, start_time, availability_status FROM appointment_slots
     WHERE service_id = ? AND appointment_date BETWEEN ? AND ?`
  ).all(service.id, first, last);
  const agg = new Map();
  for (const r of rows) {
    const a = agg.get(r.appointment_date) || { total: 0, available: 0 };
    a.total += 1;
    if (slotStatus({ ...r }, s) === 'available' && r.availability_status === 'available') a.available += 1;
    agg.set(r.appointment_date, a);
  }
  for (const day of days) {
    if (day.status !== 'open') continue;
    const a = agg.get(day.date) || { total: 0, available: 0 };
    day.total = a.total;
    day.available = a.available;
    day.status = a.available > 0 ? 'available' : 'full';
  }
  return { service_id: service.id, month: ym, today: clock.today(), days };
}

/** First date (within `scanDays`) that still has a bookable slot. */
function nextAvailable(db, service, s, scanDays = 21) {
  const today = clock.today();
  for (let i = 0; i <= scanDays; i += 1) {
    const d = clock.addDays(today, i);
    if (dateState(db, service.id, d, s).status !== 'open') continue;
    ensureSlots(db, service, d, s);
    const rows = db.prepare(
      `SELECT id, start_time, end_time, availability_status, appointment_date FROM appointment_slots
       WHERE service_id = ? AND appointment_date = ? AND availability_status = 'available' ORDER BY start_time`
    ).all(service.id, d);
    const hit = rows.find((r) => slotStatus(r, s) === 'available');
    if (hit) return { date: d, start_time: hit.start_time };
  }
  return null;
}

function serviceDTO(db, row, s, { withNext = true } = {}) {
  const dto = {
    id: row.id, service_name: row.service_name, description: row.description,
    duration_minutes: row.duration_minutes, icon: row.icon, is_active: !!row.is_active,
  };
  if (withNext) dto.next_available = nextAvailable(db, row, s);
  return dto;
}

module.exports = { getSettings, operatingDays, gridFor, dateState, ensureSlots, slotStatus, getService, listSlots, monthAvailability, nextAvailable, serviceDTO };
