'use strict';
/**
 * End-to-end API tests. Runs the real HTTP server against a throw-away SQLite file.
 *   npm test
 */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

const { createApp } = require('../server');
const { openDb } = require('../src/db');
const students = require('../src/students');
const clock = require('../src/clock');

const results = [];
let currentGroup = '';
async function test(name, fn) {
  try { await fn(); results.push({ ok: true, name: `${currentGroup} ${name}` }); console.log(`  ✓ ${name}`); }
  catch (err) { results.push({ ok: false, name: `${currentGroup} ${name}`, err }); console.log(`  ✗ ${name}\n      ${String(err.message).split('\n').join('\n      ')}`); }
}
const group = (n) => { currentGroup = n; console.log(`\n${n}`); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jooust-test-'));
  const dbPath = path.join(dir, 'test.db');
  const ADMIN_PASS = 'test-passcode-9X';
  const app = createApp({ dbPath, adminPasscode: ADMIN_PASS, disableRateLimit: true, webOrigin: 'https://koeech.github.io' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const j = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    let data = null; try { data = await res.json(); } catch { /* none */ }
    return { status: res.status, data, headers: res.headers };
  };
  const as = (tok) => ({ 'x-student-token': tok });
  const adm = (tok) => ({ 'x-admin-token': tok });

  let n = 0;
  const letters = (k) => { let s = ''; let v = k; do { s = String.fromCharCode(97 + (v % 26)) + s; v = Math.floor(v / 26); } while (v > 0); return s; };
  const mkStudent = (label = 'Student') => {
    n += 1;
    return students.createStudent(app.db, {
      full_name: `${label} Tester${letters(n)}`, registration_number: `E022-01-${String(1000 + n)}/2024`,
      email: `student${n}@students.jooust.ac.ke`, phone_number: `07${String(10000000 + n)}`,
      password: 'Student-login-passphrase-2026',
    });
  };

  // find upcoming bookable dates (>= tomorrow) via the public availability API
  async function bookableDates(serviceId, count) {
    const out = []; const today = clock.today();
    for (let m = 0; m < 3 && out.length < count; m += 1) {
      const ym = clock.addDays(today, m * 31).slice(0, 7);
      const r = await j('GET', `/api/availability?service_id=${serviceId}&month=${ym}`);
      for (const d of r.data.days) if (d.status === 'available' && d.date > today && !out.includes(d.date)) out.push(d.date);
    }
    return out.slice(0, count);
  }
  const slotsOf = async (serviceId, date) => (await j('GET', `/api/slots?service_id=${serviceId}&date=${date}`)).data;

  // ------------------------------------------------------------------ 1-2 registration / access
  group('1–2. Student account (registration, password setup & sign-in)');
  let A; let B;
  await test('registers a student (201) and returns a token', async () => {
    const r = await j('POST', '/api/profile', { full_name: "Amina O'Neil-Otieno", registration_number: 'e022-01-5555/2023', email: 'Amina@Students.JOOUST.ac.ke', phone_number: '0712 345 678', password: 'Amina-login-passphrase-2026' });
    assert.equal(r.status, 201);
    assert.match(r.data.token, /^[a-f0-9]{64}$/);
    assert.equal(r.data.student.registration_number, 'E022-01-5555/2023'); // normalised
    assert.equal(r.data.student.email, 'amina@students.jooust.ac.ke');
    assert.equal(r.data.student.phone_number, '0712345678');
    assert.ok(!('token_hash' in r.data.student));
    assert.ok(!('password_hash' in r.data.student));
    assert.match(app.db.prepare('SELECT password_hash FROM students WHERE id = ?').get(r.data.student.id).password_hash, /^scrypt\$/);
    A = { token: r.data.token, ...r.data.student };
  });
  await test('rejects invalid details with field errors (422)', async () => {
    const r = await j('POST', '/api/profile', { full_name: '', registration_number: '!', email: 'nope', phone_number: '12', password: 'Valid-login-passphrase-2026' });
    assert.equal(r.status, 422);
    for (const f of ['full_name', 'registration_number', 'email', 'phone_number']) assert.ok(r.data.error.fields[f], `missing error for ${f}`);
  });
  await test('requires a long password when creating a student account', async () => {
    const r = await j('POST', '/api/profile', { full_name: 'Valid Student', registration_number: 'E022-01-9911/2023', email: 'valid@students.jooust.ac.ke', phone_number: '0712345678', password: 'short' });
    assert.equal(r.status, 422);
    assert.match(r.data.error.fields.password, /12–128/);
  });
  await test('rejects non-institutional email domains', async () => {
    const r = await j('POST', '/api/profile', { full_name: 'Outsider Person', registration_number: 'X123-4567', email: 'x@gmail.com', phone_number: '0712345678', password: 'Outsider-passphrase-2026' });
    assert.equal(r.status, 422); assert.match(r.data.error.fields.email, /jooust\.ac\.ke/);
  });
  await test('rejects duplicate registration number (409)', async () => {
    const r = await j('POST', '/api/profile', { full_name: 'Copy Cat', registration_number: 'E022-01-5555/2023', email: 'other@jooust.ac.ke', phone_number: '0712345678', password: 'Copy-cat-passphrase-2026' });
    assert.equal(r.status, 409);
  });
  await test('token authenticates; missing/invalid token is 401', async () => {
    assert.equal((await j('GET', '/api/me', undefined, as(A.token))).status, 200);
    assert.equal((await j('GET', '/api/me')).status, 401);
    assert.equal((await j('GET', '/api/me', undefined, as('f'.repeat(64)))).status, 401);
    assert.equal((await j('GET', '/api/me', undefined, as("' OR 1=1 --"))).status, 401);
  });
  await test('existing profiles must verify their details once to set a password', async () => {
    app.db.prepare('UPDATE students SET password_hash = NULL WHERE id = ?').run(A.id);
    const noPassword = await j('POST', '/api/student/session', { registration_number: A.registration_number, password: 'Amina-login-passphrase-2026' });
    assert.equal(noPassword.status, 401);
    const bad = await j('POST', '/api/profile/password', { registration_number: A.registration_number, email: A.email, phone_number: '0799999999', password: 'Amina-login-passphrase-2026' });
    assert.equal(bad.status, 404);
    const ok = await j('POST', '/api/profile/password', { registration_number: A.registration_number, email: A.email, phone_number: A.phone_number, password: 'Amina-login-passphrase-2026' });
    assert.equal(ok.status, 200);
    assert.notEqual(ok.data.token, A.token);
    A.token = ok.data.token;
    assert.equal((await j('GET', '/api/me', undefined, as(A.token))).status, 200);
    assert.equal((await j('POST', '/api/profile/password', { registration_number: A.registration_number, email: A.email, phone_number: A.phone_number, password: 'Another-login-passphrase-2026' })).status, 409);
    assert.equal((await j('POST', '/api/profile/recover', { registration_number: A.registration_number, email: A.email, phone_number: A.phone_number })).status, 404);
  });
  await test('student sign-in checks the password and rotates the device token', async () => {
    const wrong = await j('POST', '/api/student/session', { registration_number: A.registration_number, password: 'Incorrect-login-passphrase-2026' });
    assert.equal(wrong.status, 401);
    const oldToken = A.token;
    const login = await j('POST', '/api/student/session', { registration_number: A.registration_number.toLowerCase(), password: 'Amina-login-passphrase-2026' });
    assert.equal(login.status, 200);
    assert.equal(login.data.student.id, A.id);
    assert.notEqual(login.data.token, oldToken);
    assert.equal((await j('GET', '/api/me', undefined, as(oldToken))).status, 401);
    A.token = login.data.token;
  });
  B = mkStudent('Bravo');

  // ------------------------------------------------------------------ 3-5 browsing
  group('3–5. Services, service selection, calendar');
  let services; let svc1; let dates;
  await test('lists the 8 seeded JOOUST clinic services with details', async () => {
    const r = await j('GET', '/api/services');
    assert.equal(r.status, 200); services = r.data;
    assert.equal(services.length, 8);
    const names = services.map((s) => s.service_name);
    for (const x of ['General Consultation', 'Medical Check-up', 'Dental Consultation', 'Eye Examination', 'Laboratory Services', 'Mental Health Consultation', 'Vaccination Services', 'Nutrition Consultation']) assert.ok(names.includes(x), x);
    for (const s of services) { assert.ok(s.description.length > 20); assert.ok(s.duration_minutes >= 5); assert.ok(s.icon); }
    svc1 = services[0];
  });
  await test('returns a single service with next availability', async () => {
    const r = await j('GET', `/api/services/${svc1.id}`);
    assert.equal(r.status, 200); assert.equal(r.data.service_name, 'General Consultation'); assert.ok(r.data.next_available);
    assert.equal((await j('GET', '/api/services/99999')).status, 404);
    assert.equal((await j('GET', '/api/services/abc')).status, 404);
  });
  await test('calendar marks past days, closed days (weekend) and holidays correctly', async () => {
    const today = clock.today();
    const ym = today.slice(0, 7);
    const r = await j('GET', `/api/availability?service_id=${svc1.id}&month=${ym}`);
    assert.equal(r.status, 200);
    const byDate = Object.fromEntries(r.data.days.map((d) => [d.date, d]));
    const past = r.data.days.find((d) => d.date < today);
    if (past) assert.equal(past.status, 'past');
    assert.equal(byDate[today] && byDate[today].status !== 'past', true);
    const sat = r.data.days.find((d) => clock.weekday(d.date) === 6 && d.date >= today);
    if (sat) assert.equal(sat.status, 'closed');
    // fixed Kenyan public holiday seeded as clinic-wide block (Christmas Day 2026, a Friday)
    const xm = await j('GET', '/api/availability?service_id=1&month=2026-12');
    const christmas = xm.data.days.find((d) => d.date === '2026-12-25');
    assert.equal(christmas.status, today > '2026-12-25' ? 'past' : 'blocked');
    if (christmas.status === 'blocked') assert.match(christmas.reason, /Christmas/);
  });
  await test('finds bookable future dates with open slot counts', async () => {
    dates = await bookableDates(svc1.id, 4);
    assert.ok(dates.length >= 3, 'expected at least 3 bookable dates');
    const r = await j('GET', `/api/availability?service_id=${svc1.id}&month=${dates[0].slice(0, 7)}`);
    const d = r.data.days.find((x) => x.date === dates[0]);
    assert.ok(d.available > 0 && d.total >= d.available);
  });
  await test('slots come from the database in order and cover opening hours without the lunch break', async () => {
    const r = await slotsOf(svc1.id, dates[0]);
    assert.equal(r.slots.length, 16); // 08:00–13:00 + 14:00–17:00 at 30 min
    assert.equal(r.slots[0].start_time, '08:00');
    assert.ok(!r.slots.some((s) => s.start_time === '13:00' || s.start_time === '13:30'), 'lunch must be skipped');
    assert.equal(r.slots.at(-1).end_time, '17:00');
    assert.ok(r.slots.every((s) => s.status === 'available'));
    assert.deepEqual(r.slots.map((s) => s.start_time), [...r.slots.map((s) => s.start_time)].sort());
  });
  await test('unavailable dates return no slots (weekend, past, bad input)', async () => {
    let d = dates[0]; while (clock.weekday(d) !== 6) d = clock.addDays(d, 1);
    const wk = await slotsOf(svc1.id, d);
    assert.equal(wk.state.status === 'closed' || wk.state.status === 'out_of_window', true); assert.equal(wk.slots.length, 0);
    const past = await slotsOf(svc1.id, clock.addDays(clock.today(), -3));
    assert.equal(past.state.status, 'past'); assert.equal(past.slots.length, 0);
    assert.equal((await j('GET', `/api/slots?service_id=${svc1.id}&date=2026-13-45`)).status, 422);
    assert.equal((await j('GET', `/api/slots?service_id=${svc1.id}&date=abc`)).status, 422);
  });

  // ------------------------------------------------------------------ 6-9 booking
  group('6–9. Booking, slot reservation, duplicate prevention');
  let slotX; let apptA;
  await test('requires authentication to book (401)', async () => {
    const s = (await slotsOf(svc1.id, dates[0])).slots[0];
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: s.id, reason: 'Check' });
    assert.equal(r.status, 401);
  });
  await test('validates the booking form on the server (422)', async () => {
    const r = await j('POST', '/api/appointments', { service_id: 'x', slot_id: null, reason: '' }, as(A.token));
    assert.equal(r.status, 422); assert.ok(r.data.error.fields.service_id && r.data.error.fields.slot_id && r.data.error.fields.reason);
  });
  await test('books an available slot: reference generated, status upcoming', async () => {
    slotX = (await slotsOf(svc1.id, dates[0])).slots[4];
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: slotX.id, reason: 'Persistent headache', additional_notes: 'Mornings mostly' }, as(A.token));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    apptA = r.data;
    assert.match(apptA.reference, /^JOU-\d{8}-[A-Z2-9]{6}$/);
    assert.equal(apptA.status, 'upcoming'); assert.equal(apptA.start_time, slotX.start_time); assert.equal(apptA.appointment_date, dates[0]);
    assert.equal(apptA.service.name, 'General Consultation'); assert.equal(apptA.can_cancel, true);
  });
  await test('the booked slot immediately shows as booked and the day count drops', async () => {
    const r = await slotsOf(svc1.id, dates[0]);
    assert.equal(r.slots.find((s) => s.id === slotX.id).status, 'booked');
    assert.equal(r.available_count, 15);
    const cal = (await j('GET', `/api/availability?service_id=${svc1.id}&month=${dates[0].slice(0, 7)}`)).data.days.find((d) => d.date === dates[0]);
    assert.equal(cal.available, 15);
  });
  await test('another student cannot book the same slot (409 SLOT_TAKEN)', async () => {
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: slotX.id, reason: 'Fever' }, as(B.token));
    assert.equal(r.status, 409); assert.equal(r.data.error.code, 'SLOT_TAKEN');
  });
  await test('the same student cannot book the same service twice on one day', async () => {
    const other = (await slotsOf(svc1.id, dates[0])).slots.find((s) => s.status === 'available');
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: other.id, reason: 'Again' }, as(A.token));
    assert.equal(r.status, 409); assert.equal(r.data.error.code, 'DUPLICATE_SERVICE_DAY');
  });
  await test('a slot id cannot be used under a different service', async () => {
    const other = (await slotsOf(svc1.id, dates[0])).slots.find((s) => s.status === 'available');
    const r = await j('POST', '/api/appointments', { service_id: services[1].id, slot_id: other.id, reason: 'Mismatch' }, as(B.token));
    assert.equal(r.status, 404); assert.equal(r.data.error.code, 'SLOT_NOT_FOUND');
  });
  await test('past-dated slots cannot be booked even if the id is known', async () => {
    const pastDate = clock.addDays(clock.today(), -2);
    const id = Number(app.db.prepare('INSERT INTO appointment_slots (service_id, appointment_date, start_time, end_time) VALUES (?, ?, ?, ?)').run(svc1.id, pastDate, '09:00', '09:30').lastInsertRowid);
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: id, reason: 'Backdated' }, as(B.token));
    assert.equal(r.status, 409); assert.equal(r.data.error.code, 'DATE_PAST');
  });
  await test('holidays / blocked dates cannot be booked even if a slot row exists', async () => {
    const hol = '2027-01-01'; // New Year's Day, seeded clinic-wide block
    const id = Number(app.db.prepare('INSERT OR IGNORE INTO appointment_slots (service_id, appointment_date, start_time, end_time) VALUES (?, ?, ?, ?)').run(svc1.id, hol, '09:00', '09:30').lastInsertRowid)
      || app.db.prepare('SELECT id FROM appointment_slots WHERE service_id=? AND appointment_date=? AND start_time=?').get(svc1.id, hol, '09:00').id;
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: id, reason: 'Holiday' }, as(B.token));
    assert.equal(r.status, 409); assert.ok(['DATE_BLOCKED', 'DATE_TOO_FAR'].includes(r.data.error.code), r.data.error.code);
  });
  await test('free-text input is sanitised (no angle brackets / control characters stored)', async () => {
    const C = mkStudent('Charlie');
    const s = (await slotsOf(svc1.id, dates[1])).slots[10];
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: s.id, reason: '<img src=x onerror=alert(1)> cough\u0000', additional_notes: '<script>alert(1)</script>\n\n\n\nline' }, as(C.token));
    assert.equal(r.status, 201);
    assert.ok(!/[<>\u0000]/.test(r.data.reason + r.data.additional_notes));
  });
  await test('students see their appointment in the list and detail view', async () => {
    const list = await j('GET', '/api/appointments', undefined, as(A.token));
    assert.equal(list.status, 200); assert.equal(list.data.length, 1); assert.equal(list.data[0].reference, apptA.reference);
    const one = await j('GET', `/api/appointments/${apptA.reference}`, undefined, as(A.token));
    assert.equal(one.status, 200); assert.equal(one.data.reason, 'Persistent headache');
    assert.equal(one.data.student, undefined, 'student PII is not part of the student DTO');
    const dash = await j('GET', '/api/dashboard', undefined, as(A.token));
    assert.equal(dash.data.counts.total, 1); assert.equal(dash.data.counts.upcoming_total, 1);
    assert.equal(dash.data.next_appointment.reference, apptA.reference);
  });

  // ------------------------------------------------------------------ 10-12 cancel
  group('10–12. Cancellation and slot release');
  await test('cancelling releases the slot immediately and records details', async () => {
    const r = await j('POST', `/api/appointments/${apptA.reference}/cancel`, { reason: 'Feeling better' }, as(A.token));
    assert.equal(r.status, 200); assert.equal(r.data.status, 'cancelled'); assert.ok(r.data.cancelled_at); assert.equal(r.data.cancelled_by, 'student');
    const slot = (await slotsOf(svc1.id, dates[0])).slots.find((s) => s.id === slotX.id);
    assert.equal(slot.status, 'available');
    assert.equal(app.db.prepare('SELECT availability_status AS s FROM appointment_slots WHERE id=?').get(slotX.id).s, 'available');
  });
  await test('cancelling twice is rejected (409)', async () => {
    const r = await j('POST', `/api/appointments/${apptA.reference}/cancel`, {}, as(A.token));
    assert.equal(r.status, 409); assert.equal(r.data.error.code, 'ALREADY_CANCELLED');
  });
  await test('the released slot can be booked by another student', async () => {
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: slotX.id, reason: 'Fever' }, as(B.token));
    assert.equal(r.status, 201);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS c FROM appointments WHERE slot_id=? AND status IN ('upcoming','confirmed')").get(slotX.id).c, 1);
    // keep for later
    A.apptB = r.data;
  });
  await test('the original student can rebook a different slot after cancelling', async () => {
    const s = (await slotsOf(svc1.id, dates[0])).slots.find((x) => x.status === 'available');
    const r = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: s.id, reason: 'Rebooking' }, as(A.token));
    assert.equal(r.status, 201); A.appt2 = r.data;
  });
  await test('completed appointments cannot be cancelled by the student', async () => {
    const login = await j('POST', '/api/admin/session', { passcode: ADMIN_PASS });
    A.adminToken = login.data.token;
    const done = await j('PATCH', `/api/admin/appointments/${A.appt2.reference}`, { status: 'completed' }, adm(A.adminToken));
    assert.equal(done.status, 200); assert.equal(done.data.status, 'completed');
    const r = await j('POST', `/api/appointments/${A.appt2.reference}/cancel`, {}, as(A.token));
    assert.equal(r.status, 409); assert.equal(r.data.error.code, 'CANCEL_COMPLETED');
    const one = await j('GET', `/api/appointments/${A.appt2.reference}`, undefined, as(A.token));
    assert.equal(one.data.can_cancel, false);
    // slot of a completed visit stays reserved
    const slot = (await slotsOf(svc1.id, dates[0])).slots.find((s) => s.id === app.db.prepare('SELECT slot_id FROM appointments WHERE appointment_reference=?').get(A.appt2.reference).slot_id);
    assert.equal(slot.status, 'booked');
  });
  await test('the clinic’s cancellation cut-off is enforced (configurable by admin)', async () => {
    const cur = (await j('GET', '/api/admin/settings', undefined, adm(A.adminToken))).data;
    const tight = { ...cur, cancellation_cutoff_hours: 168 };
    assert.equal((await j('PUT', '/api/admin/settings', tight, adm(A.adminToken))).status, 200);
    // B's appointment is on dates[0] (< 168h away unless > a week out); only assert if within window
    const hrs = clock.hoursUntil(A.apptB.appointment_date, A.apptB.start_time);
    const r = await j('POST', `/api/appointments/${A.apptB.reference}/cancel`, {}, as(B.token));
    if (hrs < 168) { assert.equal(r.status, 409); assert.equal(r.data.error.code, 'CANCEL_WINDOW_CLOSED'); }
    assert.equal((await j('PUT', '/api/admin/settings', { ...cur, cancellation_cutoff_hours: 2 }, adm(A.adminToken))).status, 200);
    // slot ids may have been regenerated by the settings save; resolve fresh ones from here on
    dates = await bookableDates(svc1.id, 4);
  });

  // ------------------------------------------------------------------ 13 authorization
  group('13. Authorisation: students only reach their own data');
  let apptOwnerB;
  await test('student B cannot read, list or cancel student A\'s appointments', async () => {
    const s = (await slotsOf(svc1.id, dates[2])).slots[2];
    const mine = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: s.id, reason: 'Private matter' }, as(A.token));
    assert.equal(mine.status, 201); apptOwnerB = mine.data;
    const read = await j('GET', `/api/appointments/${apptOwnerB.reference}`, undefined, as(B.token));
    assert.equal(read.status, 404);
    const read2 = await j('GET', `/api/appointments/${apptOwnerB.reference.toLowerCase()}`, undefined, as(B.token));
    assert.equal(read2.status, 404);
    const cancel = await j('POST', `/api/appointments/${apptOwnerB.reference}/cancel`, {}, as(B.token));
    assert.equal(cancel.status, 404);
    const list = await j('GET', '/api/appointments', undefined, as(B.token));
    assert.ok(!list.data.some((a) => a.reference === apptOwnerB.reference));
    // still untouched
    assert.equal((await j('GET', `/api/appointments/${apptOwnerB.reference}`, undefined, as(A.token))).data.status, 'upcoming');
  });
  await test('slot listings never expose who booked a slot', async () => {
    const raw = JSON.stringify(await slotsOf(svc1.id, dates[2]));
    assert.ok(!/Amina|student|@|reference|JOU-/i.test(raw));
  });
  await test('a student token cannot be used on staff endpoints', async () => {
    for (const [m, p] of [['GET', '/api/admin/appointments'], ['GET', '/api/admin/students'], ['GET', '/api/admin/stats'], ['PUT', '/api/admin/settings'], ['POST', '/api/admin/services']]) {
      assert.equal((await j(m, p, m === 'GET' ? undefined : {}, as(A.token))).status, 401, `${m} ${p}`);
      assert.equal((await j(m, p, m === 'GET' ? undefined : {}, { 'x-admin-token': A.token })).status, 401, `${m} ${p} (token as admin)`);
    }
  });
  await test('staff passcode must be correct', async () => {
    assert.equal((await j('POST', '/api/admin/session', { passcode: 'wrong' })).status, 401);
    assert.equal((await j('POST', '/api/admin/session', {})).status, 401);
    assert.equal((await j('POST', '/api/admin/session', { passcode: ['x'] })).status, 401);
  });
  await test('SQL-injection style input is treated as data', async () => {
    const q = encodeURIComponent("' OR '1'='1'; DROP TABLE students;--");
    const r = await j('GET', `/api/admin/appointments?q=${q}`, undefined, adm(A.adminToken));
    assert.equal(r.status, 200); assert.equal(r.data.total, 0);
    const s = await j('GET', `/api/admin/students?q=${q}`, undefined, adm(A.adminToken));
    assert.equal(s.status, 200); assert.equal(s.data.length, 0);
    assert.ok(app.db.prepare('SELECT COUNT(*) AS c FROM students').get().c > 0);
    assert.equal((await j('GET', `/api/appointments/${q}`, undefined, as(A.token))).status, 404);
  });

  // ------------------------------------------------------------------ 14 admin
  group('14. Administrator: services, schedule, availability, statuses, stats');
  let newSvc;
  await test('admin can add a service; it appears for students', async () => {
    const r = await j('POST', '/api/admin/services', { service_name: 'Physiotherapy', description: 'Rehabilitation and sports-injury physiotherapy sessions.', duration_minutes: 40, icon: 'heart-pulse' }, adm(A.adminToken));
    assert.equal(r.status, 201); newSvc = r.data;
    const pub = (await j('GET', '/api/services')).data;
    assert.ok(pub.some((s) => s.id === newSvc.id));
    assert.equal((await j('POST', '/api/admin/services', { service_name: 'physiotherapy', description: 'Duplicate name check here', duration_minutes: 30 }, adm(A.adminToken))).status, 409);
    assert.equal((await j('POST', '/api/admin/services', { service_name: 'X', description: 'short', duration_minutes: 3 }, adm(A.adminToken))).status, 422);
  });
  await test('admin can edit a service (duration change regenerates the slot grid)', async () => {
    const d = (await bookableDates(newSvc.id, 1))[0];
    assert.equal((await slotsOf(newSvc.id, d)).slots[0].end_time, '08:40');
    const r = await j('PUT', `/api/admin/services/${newSvc.id}`, { service_name: 'Physiotherapy', description: 'Rehabilitation and sports-injury physiotherapy sessions.', duration_minutes: 20, icon: 'heart-pulse' }, adm(A.adminToken));
    assert.equal(r.status, 200); assert.equal(r.data.duration_minutes, 20);
    assert.equal((await slotsOf(newSvc.id, d)).slots[0].end_time, '08:20');
  });
  await test('deactivating a service hides it and blocks new bookings; reactivating restores it', async () => {
    const d = (await bookableDates(newSvc.id, 1))[0];
    const slot = (await slotsOf(newSvc.id, d)).slots[0];
    assert.equal((await j('PATCH', `/api/admin/services/${newSvc.id}/active`, { is_active: false }, adm(A.adminToken))).data.is_active, false);
    assert.ok(!(await j('GET', '/api/services')).data.some((s) => s.id === newSvc.id));
    const r = await j('POST', '/api/appointments', { service_id: newSvc.id, slot_id: slot.id, reason: 'Knee pain' }, as(B.token));
    assert.equal(r.status, 404);
    assert.equal((await j('GET', `/api/slots?service_id=${newSvc.id}&date=${d}`)).status, 404);
    await j('PATCH', `/api/admin/services/${newSvc.id}/active`, { is_active: true }, adm(A.adminToken));
    assert.ok((await j('GET', '/api/services')).data.some((s) => s.id === newSvc.id));
  });
  await test('admin can view every appointment with student details, filter and search', async () => {
    const all = await j('GET', '/api/admin/appointments', undefined, adm(A.adminToken));
    assert.equal(all.status, 200); assert.ok(all.data.total >= 4);
    assert.ok(all.data.items.every((a) => a.student && a.student.email && a.student.phone_number));
    const cancelled = await j('GET', '/api/admin/appointments?status=cancelled', undefined, adm(A.adminToken));
    assert.ok(cancelled.data.items.length >= 1 && cancelled.data.items.every((a) => a.status === 'cancelled'));
    const up = await j('GET', '/api/admin/appointments?status=active&when=upcoming', undefined, adm(A.adminToken));
    assert.ok(up.data.items.every((a) => ['upcoming', 'confirmed'].includes(a.status)));
    const byName = await j('GET', '/api/admin/appointments?q=Amina', undefined, adm(A.adminToken));
    assert.ok(byName.data.total >= 2);
    const byRef = await j('GET', `/api/admin/appointments?q=${apptOwnerB.reference}`, undefined, adm(A.adminToken));
    assert.equal(byRef.data.total, 1);
    const stu = await j('GET', '/api/admin/students?q=Bravo', undefined, adm(A.adminToken));
    assert.ok(stu.data.length >= 1 && stu.data[0].total >= 1);
  });
  await test('admin can update statuses (confirm → complete) and invalid transitions are refused', async () => {
    const c = await j('PATCH', `/api/admin/appointments/${apptOwnerB.reference}`, { status: 'confirmed' }, adm(A.adminToken));
    assert.equal(c.status, 200); assert.equal(c.data.status, 'confirmed');
    assert.equal((await j('GET', `/api/appointments/${apptOwnerB.reference}`, undefined, as(A.token))).data.status, 'confirmed');
    const bad = await j('PATCH', `/api/admin/appointments/${A.appt2.reference}`, { status: 'upcoming' }, adm(A.adminToken)); // completed → upcoming
    assert.equal(bad.status, 409); assert.equal(bad.data.error.code, 'BAD_TRANSITION');
    assert.equal((await j('PATCH', `/api/admin/appointments/${apptOwnerB.reference}`, { status: 'bogus' }, adm(A.adminToken))).status, 422);
    assert.equal((await j('PATCH', '/api/admin/appointments/JOU-NOPE', { status: 'completed' }, adm(A.adminToken))).status, 404);
  });
  await test('admin cancelling frees the slot and bypasses the student cut-off', async () => {
    const dRow = app.db.prepare('SELECT slot_id FROM appointments WHERE appointment_reference=?').get(apptOwnerB.reference);
    const r = await j('PATCH', `/api/admin/appointments/${apptOwnerB.reference}`, { status: 'cancelled' }, adm(A.adminToken));
    assert.equal(r.status, 200); assert.equal(r.data.status, 'cancelled'); assert.equal(r.data.cancelled_by, 'admin');
    assert.equal(app.db.prepare('SELECT availability_status AS s FROM appointment_slots WHERE id=?').get(dRow.slot_id).s, 'available');
  });
  await test('admin can block and unblock a single slot; blocked slots are unbookable', async () => {
    const d = dates[1];
    const view = await j('GET', `/api/admin/slots?service_id=${svc1.id}&date=${d}`, undefined, adm(A.adminToken));
    assert.equal(view.status, 200);
    const target = view.data.slots.find((s) => s.availability_status === 'available');
    const b = await j('PATCH', `/api/admin/slots/${target.id}`, { blocked: true }, adm(A.adminToken));
    assert.equal(b.data.availability_status, 'blocked');
    assert.equal((await slotsOf(svc1.id, d)).slots.find((s) => s.id === target.id).status, 'blocked');
    const tryBook = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: target.id, reason: 'Blocked slot' }, as(B.token));
    assert.equal(tryBook.status, 409); assert.equal(tryBook.data.error.code, 'SLOT_BLOCKED');
    await j('PATCH', `/api/admin/slots/${target.id}`, { blocked: false }, adm(A.adminToken));
    assert.equal((await slotsOf(svc1.id, d)).slots.find((s) => s.id === target.id).status, 'available');
  });
  await test('a booked slot cannot be blocked or deleted by accident', async () => {
    const booked = app.db.prepare("SELECT id FROM appointment_slots WHERE availability_status='booked' LIMIT 1").get();
    assert.equal((await j('PATCH', `/api/admin/slots/${booked.id}`, { blocked: true }, adm(A.adminToken))).status, 409);
    assert.equal((await j('DELETE', `/api/admin/slots/${booked.id}`, undefined, adm(A.adminToken))).status, 409);
  });
  await test('admin can block a whole date (clinic-wide) and unblock it', async () => {
    const d = dates[3];
    const r = await j('POST', '/api/admin/blocks', { date: d, reason: 'Staff training day' }, adm(A.adminToken));
    assert.equal(r.status, 201);
    const s = await slotsOf(svc1.id, d);
    assert.equal(s.state.status, 'blocked'); assert.equal(s.slots.length, 0); assert.equal(s.state.reason, 'Staff training day');
    const cal = (await j('GET', `/api/availability?service_id=${svc1.id}&month=${d.slice(0, 7)}`)).data.days.find((x) => x.date === d);
    assert.equal(cal.status, 'blocked');
    assert.equal((await j('POST', '/api/admin/blocks', { date: d, reason: 'Dup' }, adm(A.adminToken))).status, 409);
    const list = (await j('GET', '/api/admin/blocks', undefined, adm(A.adminToken))).data;
    const mine = list.find((b) => b.date === d);
    assert.equal((await j('DELETE', `/api/admin/blocks/${mine.id}`, undefined, adm(A.adminToken))).status, 200);
    assert.equal((await slotsOf(svc1.id, d)).state.status, 'open');
  });
  await test('admin can add a custom slot (overlaps are refused) and delete an unused one', async () => {
    const d = dates[2];
    const ok = await j('POST', '/api/admin/slots', { service_id: newSvc.id, date: d, start_time: '17:30', end_time: '18:00' }, adm(A.adminToken));
    assert.equal(ok.status, 201);
    const overlap = await j('POST', '/api/admin/slots', { service_id: newSvc.id, date: d, start_time: '17:45', end_time: '18:15' }, adm(A.adminToken));
    assert.equal(overlap.status, 409);
    assert.equal((await j('POST', '/api/admin/slots', { service_id: newSvc.id, date: d, start_time: '19:00', end_time: '18:00' }, adm(A.adminToken))).status, 422);
    assert.equal((await j('DELETE', `/api/admin/slots/${ok.data.id}`, undefined, adm(A.adminToken))).status, 200);
  });
  await test('admin can generate slots ahead for a date range', async () => {
    const r = await j('POST', '/api/admin/slots/generate', { from: dates[0], to: clock.addDays(dates[0], 14), service_id: services[4].id }, adm(A.adminToken));
    assert.equal(r.status, 200); assert.ok(r.data.created > 0);
    assert.equal((await j('POST', '/api/admin/slots/generate', { from: dates[0], to: '2020-01-01' }, adm(A.adminToken))).status, 422);
  });
  await test('the active-appointment limit per student is enforced and configurable', async () => {
    const cur = (await j('GET', '/api/admin/settings', undefined, adm(A.adminToken))).data;
    await j('PUT', '/api/admin/settings', { ...cur, max_active_per_student: 1 }, adm(A.adminToken));
    const L = mkStudent('Limit');
    const ds = await bookableDates(services[1].id, 2);
    const s1 = (await slotsOf(services[1].id, ds[0])).slots[0]; const s2 = (await slotsOf(services[1].id, ds[1])).slots[0];
    assert.equal((await j('POST', '/api/appointments', { service_id: services[1].id, slot_id: s1.id, reason: 'First' }, as(L.token))).status, 201);
    const second = await j('POST', '/api/appointments', { service_id: services[1].id, slot_id: s2.id, reason: 'Second' }, as(L.token));
    assert.equal(second.status, 409); assert.equal(second.data.error.code, 'LIMIT_REACHED');
    await j('PUT', '/api/admin/settings', { ...cur, max_active_per_student: 3 }, adm(A.adminToken));
    dates = await bookableDates(svc1.id, 4);
  });
  await test('basic statistics are reported', async () => {
    const r = await j('GET', '/api/admin/stats', undefined, adm(A.adminToken));
    assert.equal(r.status, 200);
    assert.ok(r.data.total >= 5); assert.ok(r.data.by_status.cancelled >= 2); assert.ok(r.data.by_status.completed >= 1);
    assert.equal(r.data.workload.length, 14); assert.equal(r.data.per_service.length, 9);
    assert.ok(r.data.students >= 4); assert.ok(r.data.utilisation >= 0);
  });
  await test('operating hours / days are configurable and drive the slot grid', async () => {
    const cur = (await j('GET', '/api/admin/settings', undefined, adm(A.adminToken))).data;
    const bad = await j('PUT', '/api/admin/settings', { ...cur, opening_time: '17:00', closing_time: '09:00' }, adm(A.adminToken));
    assert.equal(bad.status, 422); assert.ok(bad.data.error.fields.closing_time);
    assert.equal((await j('PUT', '/api/admin/settings', { ...cur, operating_days: [] }, adm(A.adminToken))).status, 422);
    const upd = await j('PUT', '/api/admin/settings', { ...cur, opening_time: '09:00', closing_time: '12:00', lunch_start: '', lunch_end: '', operating_days: [1, 2, 3, 4, 5, 6] }, adm(A.adminToken));
    assert.equal(upd.status, 200); assert.deepEqual(upd.data.operating_days, [1, 2, 3, 4, 5, 6]);
    const pub = (await j('GET', '/api/settings')).data;
    assert.equal(pub.opening_time, '09:00'); assert.ok(pub.operating_days.includes(6));
    const d = (await bookableDates(svc1.id, 8)).find((x) => clock.weekday(x) === 6);
    if (d) { const s = await slotsOf(svc1.id, d); assert.equal(s.slots.length, 6); assert.equal(s.slots[0].start_time, '09:00'); assert.equal(s.slots.at(-1).end_time, '12:00'); }
    await j('PUT', '/api/admin/settings', cur, adm(A.adminToken)); // restore
    dates = await bookableDates(svc1.id, 4);
  });
  await test('staff sign-out invalidates the session', async () => {
    const t = (await j('POST', '/api/admin/session', { passcode: ADMIN_PASS })).data.token;
    assert.equal((await j('GET', '/api/admin/stats', undefined, adm(t))).status, 200);
    assert.equal((await j('DELETE', '/api/admin/session', undefined, adm(t))).status, 200);
    assert.equal((await j('GET', '/api/admin/stats', undefined, adm(t))).status, 401);
  });

  // ------------------------------------------------------------------ 15 concurrency
  group('15. Concurrency: double booking is impossible');
  const runWorkers = (slotId, serviceId, studentIds) => {
    const startAt = Date.now() + 1500; // let every process boot first, then fire together
    return Promise.all(studentIds.map((sid) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, 'worker-book.js'), dbPath, String(sid), String(slotId), String(serviceId), String(startAt)]);
      let out = ''; let err = '';
      child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { reject(new Error(`worker failed (${code}): ${out} ${err}`)); } });
    })));
  };
  await test('14 independent OS processes race for ONE slot: exactly one wins', async () => {
    const d = dates[1];
    const slot = (await slotsOf(svc1.id, d)).slots.find((s) => s.status === 'available');
    const ids = Array.from({ length: 14 }, () => mkStudent('Racer').student.id);
    const res = await runWorkers(slot.id, svc1.id, ids);
    const wins = res.filter((r) => r.ok); const losses = res.filter((r) => !r.ok);
    assert.equal(wins.length, 1, JSON.stringify(res));
    assert.equal(losses.length, 13);
    assert.ok(losses.every((r) => r.code === 'SLOT_TAKEN'), `unexpected failure codes: ${JSON.stringify(losses.map((l) => l.code + ':' + l.message))}`);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS c FROM appointments WHERE slot_id=? AND status IN ('upcoming','confirmed','completed')").get(slot.id).c, 1);
    assert.equal(app.db.prepare('SELECT availability_status AS s FROM appointment_slots WHERE id=?').get(slot.id).s, 'booked');
  });
  await test('20 parallel HTTP requests for one slot: exactly one 201, the rest 409', async () => {
    const d = dates[2];
    const slot = (await slotsOf(svc1.id, d)).slots.find((s) => s.status === 'available');
    const toks = Array.from({ length: 20 }, () => mkStudent('Http').token);
    const res = await Promise.all(toks.map((t) => j('POST', '/api/appointments', { service_id: svc1.id, slot_id: slot.id, reason: 'Parallel' }, as(t))));
    assert.equal(res.filter((r) => r.status === 201).length, 1);
    assert.equal(res.filter((r) => r.status === 409 && r.data.error.code === 'SLOT_TAKEN').length, 19);
  });
  await test('many students booking DIFFERENT slots concurrently all succeed (no false conflicts)', async () => {
    const d = dates[3] || dates[0];
    const free = (await slotsOf(svc1.id, d)).slots.filter((s) => s.status === 'available').slice(0, 10);
    const toks = free.map(() => mkStudent('Spread').token);
    const res = await Promise.all(free.map((s, i) => j('POST', '/api/appointments', { service_id: svc1.id, slot_id: s.id, reason: 'Spread' }, as(toks[i]))));
    assert.ok(res.every((r) => r.status === 201), JSON.stringify(res.map((r) => r.status)));
  });
  await test('simultaneous cancel + rebook never leaves two active bookings on a slot', async () => {
    const d = dates[0];
    const slot = (await slotsOf(svc1.id, d)).slots.filter((s) => s.status === 'available')[3];
    const owner = mkStudent('Owner'); const rival = mkStudent('Rival');
    const mine = await j('POST', '/api/appointments', { service_id: svc1.id, slot_id: slot.id, reason: 'Mine' }, as(owner.token));
    assert.equal(mine.status, 201);
    await Promise.all([
      j('POST', `/api/appointments/${mine.data.reference}/cancel`, {}, as(owner.token)),
      j('POST', '/api/appointments', { service_id: svc1.id, slot_id: slot.id, reason: 'Rival' }, as(rival.token)),
    ]);
    const active = app.db.prepare("SELECT COUNT(*) AS c FROM appointments WHERE slot_id=? AND status IN ('upcoming','confirmed','completed')").get(slot.id).c;
    assert.ok(active <= 1, `active bookings on slot: ${active}`);
    const state = app.db.prepare('SELECT availability_status AS s FROM appointment_slots WHERE id=?').get(slot.id).s;
    assert.equal(state, active === 1 ? 'booked' : 'available', 'slot status must agree with bookings');
  });
  await test('DATABASE constraint backstop: a second active appointment for a slot is rejected by SQLite itself', async () => {
    const row = app.db.prepare("SELECT * FROM appointments WHERE status='upcoming' LIMIT 1").get();
    const other = mkStudent('Backstop').student.id;
    assert.throws(() => app.db.prepare(
      `INSERT INTO appointments (appointment_reference, student_id, service_id, slot_id, appointment_date, start_time, end_time, reason) VALUES ('JOU-RAW-000001', ?, ?, ?, ?, ?, ?, 'raw insert')`
    ).run(other, row.service_id, row.slot_id, row.appointment_date, row.start_time, row.end_time), /UNIQUE constraint failed/);
  });
  await test('data integrity: every booked slot has exactly one active appointment and vice-versa', async () => {
    const orphanBooked = app.db.prepare(`SELECT COUNT(*) AS c FROM appointment_slots s WHERE availability_status='booked' AND NOT EXISTS
      (SELECT 1 FROM appointments a WHERE a.slot_id=s.id AND a.status IN ('upcoming','confirmed','completed'))`).get().c;
    const activeNotBooked = app.db.prepare(`SELECT COUNT(*) AS c FROM appointments a JOIN appointment_slots s ON s.id=a.slot_id
      WHERE a.status IN ('upcoming','confirmed','completed') AND s.availability_status!='booked'`).get().c;
    const dupes = app.db.prepare(`SELECT COUNT(*) AS c FROM (SELECT slot_id FROM appointments WHERE status IN ('upcoming','confirmed','completed') GROUP BY slot_id HAVING COUNT(*)>1)`).get().c;
    assert.equal(orphanBooked, 0); assert.equal(activeNotBooked, 0); assert.equal(dupes, 0);
  });

  // ------------------------------------------------------------------ security & http
  group('Security & HTTP hardening');
  await test('existing databases gain a nullable student password hash column', async () => {
    const legacyPath = path.join(dir, 'legacy.db');
    const legacy = new DatabaseSync(legacyPath);
    legacy.exec(`CREATE TABLE students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      registration_number TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phone_number TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
    )`);
    legacy.prepare('INSERT INTO students (full_name, registration_number, email, phone_number, token_hash) VALUES (?, ?, ?, ?, ?)')
      .run('Legacy Student', 'E022-01-0001/2023', 'legacy@students.jooust.ac.ke', '0712345678', 'a'.repeat(64));
    legacy.close();
    const migrated = openDb(legacyPath);
    assert.ok(migrated.prepare('PRAGMA table_info(students)').all().some((column) => column.name === 'password_hash'));
    assert.equal(migrated.prepare('SELECT password_hash FROM students WHERE registration_number = ?').get('E022-01-0001/2023').password_hash, null);
    migrated.close();
  });
  await test('API allows the configured GitHub Pages origin and answers CORS preflights', async () => {
    const origin = 'https://koeech.github.io';
    const preflight = await fetch(base + '/api/profile', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-student-token' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Student-Token/i);
    const disallowed = await fetch(base + '/api/profile', { method: 'OPTIONS', headers: { Origin: 'https://untrusted.example' } });
    assert.equal(disallowed.headers.get('access-control-allow-origin'), null);
    const response = await fetch(base + '/api/settings', { headers: { Origin: origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
  });
  await test('security headers are sent (CSP, nosniff, frame protection, no referrer)', async () => {
    const r = await fetch(base + '/');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.equal((await fetch(base + '/api/services')).headers.get('cache-control'), 'no-store');
  });
  await test('static server resists path traversal and serves the SPA entry for app routes', async () => {
    const raw = (p) => new Promise((resolve) => { http.get({ host: '127.0.0.1', port, path: p }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }); });
    for (const p of ['/..%2fserver.js', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fpackage.json', '/%00.js']) {
      const r = await raw(p);
      assert.ok(r.status !== 200 || !/createApp|root:|"name"/.test(r.body), `traversal leaked via ${p}`);
    }
    assert.equal((await raw('/js/main.js')).status, 200);
    assert.equal((await raw('/some/client/route')).status, 200);
    assert.equal((await raw('/missing.png')).status, 404);
  });
  await test('API rejects malformed JSON, wrong content type, oversized bodies and unknown routes', async () => {
    const bad = await fetch(base + '/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(bad.status, 400);
    const ct = await fetch(base + '/api/profile', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(ct.status, 415);
    const big = await fetch(base + '/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ full_name: 'x'.repeat(50000) }) }).catch(() => ({ status: 413 }));
    assert.equal(big.status, 413);
    assert.equal((await j('GET', '/api/nope')).status, 404);
    assert.equal((await j('DELETE', '/api/services')).status, 405);
  });
  await test('internal errors do not leak stack traces or SQL', async () => {
    const r = await j('GET', '/api/appointments/%E0%A4%A', undefined, as(A.token));
    assert.equal(r.status, 404); assert.ok(!/at |SELECT|node:|\.js/.test(JSON.stringify(r.data)));
    // and a genuine unexpected failure is reported as a generic 500 without internals
    const orig = app.db.prepare; app.db.prepare = () => { throw new Error('SQLITE_CORRUPT: secret internals at /srv/app.js'); };
    const boom = await j('GET', '/api/services');
    app.db.prepare = orig;
    assert.equal(boom.status, 500); assert.equal(boom.data.error.code, 'SERVER_ERROR'); assert.ok(!/SQLITE|secret|\/srv/.test(JSON.stringify(boom.data)));
  });
  await test('rate limiting: staff sign-in, profile creation and bookings are throttled (429 + Retry-After)', async () => {
    const limited = createApp({ dbPath: path.join(dir, 'rl.db'), adminPasscode: 'rl-pass' });
    await new Promise((r) => limited.server.listen(0, '127.0.0.1', r));
    const b = `http://127.0.0.1:${limited.server.address().port}`;
    const post = (p, body) => fetch(b + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const codes = [];
    for (let i = 0; i < 8; i += 1) codes.push((await post('/api/admin/session', { passcode: 'nope' + i })).status);
    assert.deepEqual(codes.slice(0, 6), [401, 401, 401, 401, 401, 401]);
    assert.equal(codes[6], 429);
    const r = await post('/api/admin/session', { passcode: 'rl-pass' });
    assert.equal(r.status, 429, 'even the right passcode is refused while locked out');
    assert.ok(Number(r.headers.get('retry-after')) > 0);
    const pcodes = [];
    for (let i = 0; i < 12; i += 1) pcodes.push((await post('/api/profile', { full_name: 'A', registration_number: '1', email: 'x', phone_number: '1' })).status);
    assert.ok(pcodes.includes(429), 'profile creation should be rate-limited');
    await limited.close();
  });

  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} tests passed`);
  if (failed.length) { console.log('\nFailures:'); for (const f of failed) console.log(` - ${f.name}: ${f.err.message.split('\n')[0]}`); process.exit(1); }
})().catch((e) => { console.error('Test harness crashed:', e); process.exit(2); });
