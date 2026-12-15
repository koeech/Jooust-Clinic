'use strict';
const clock = require('./clock');

class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields || undefined;
  }
}

/** Single-line text: strips control chars and angle brackets, collapses whitespace. */
function line(v, max = 200) {
  if (typeof v !== 'string') return '';
  return v
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Multi-line text: keeps newlines, strips other control chars and angle brackets. */
function multiline(v, max = 500) {
  if (typeof v !== 'string') return '';
  return v
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function fail(fields, message = 'Please correct the highlighted fields.') {
  throw new ApiError(422, 'VALIDATION', message, fields);
}

function intIn(v, min, max) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function validatePassword(v) {
  if (typeof v !== 'string' || v.length < 12 || v.length > 128 || /[\u0000-\u001f\u007f]/.test(v)) {
    fail({ password: 'Use a password of 12–128 characters.' });
  }
  return v;
}

function validateStudentLogin(input) {
  const body = input || {};
  const errors = {};
  const registration_number = line(body.registration_number, 30).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9/\-._ ]{3,29}$/.test(registration_number)) {
    errors.registration_number = 'Enter a valid registration number (4–30 letters, digits, / or -).';
  }
  if (typeof body.password !== 'string' || body.password.length < 1 || body.password.length > 128 || /[\u0000-\u001f\u007f]/.test(body.password)) {
    errors.password = 'Enter your password.';
  }
  if (Object.keys(errors).length) fail(errors);
  return { registration_number, password: body.password };
}

function validateProfile(input, settings, { partial = false } = {}) {
  const errors = {};
  const out = {};
  const body = input || {};

  if (!partial || body.full_name !== undefined) {
    const name = line(body.full_name, 100);
    if (name.length < 2) errors.full_name = 'Enter your full name (at least 2 characters).';
    else if (!/^[\p{L}\p{M}][\p{L}\p{M}'’.\- ]*$/u.test(name)) errors.full_name = 'Name may only contain letters, spaces, hyphens and apostrophes.';
    else out.full_name = name;
  }

  if (!partial || body.registration_number !== undefined) {
    const reg = line(body.registration_number, 30).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/\-._ ]{3,29}$/.test(reg)) errors.registration_number = 'Enter a valid registration number (4–30 letters, digits, / or -).';
    else out.registration_number = reg;
  }

  if (!partial || body.email !== undefined) {
    const email = line(body.email, 120).toLowerCase();
    if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(email)) errors.email = 'Enter a valid email address.';
    else {
      const domain = (settings && settings.email_domain || '').toLowerCase();
      const host = email.split('@')[1];
      if (domain && host !== domain && !host.endsWith('.' + domain)) {
        errors.email = `Please use your institutional email (…@${domain}).`;
      } else out.email = email;
    }
  }

  if (!partial || body.phone_number !== undefined) {
    const raw = line(body.phone_number, 25).replace(/[\s\-().]/g, '');
    if (!/^\+?\d{9,15}$/.test(raw)) errors.phone_number = 'Enter a valid phone number (e.g. 0712 345 678 or +254712345678).';
    else out.phone_number = raw;
  }

  if (Object.keys(errors).length) fail(errors);
  return out;
}

function validateBooking(input) {
  const errors = {};
  const body = input || {};
  const service_id = intIn(body.service_id, 1, 1e9);
  const slot_id = intIn(body.slot_id, 1, 1e12);
  if (!service_id) errors.service_id = 'Select a clinic service.';
  if (!slot_id) errors.slot_id = 'Select a time slot.';
  const reason = line(body.reason, 200);
  if (reason.length < 3) errors.reason = 'Briefly state the reason for your visit (at least 3 characters).';
  const notes = multiline(body.additional_notes || '', 500);
  if (Object.keys(errors).length) fail(errors);
  return { service_id, slot_id, reason, additional_notes: notes };
}

const ICONS = ['stethoscope', 'clipboard-check', 'tooth', 'eye', 'flask', 'brain', 'syringe', 'apple', 'heart-pulse'];

function validateService(input) {
  const errors = {};
  const body = input || {};
  const service_name = line(body.service_name, 60);
  const description = multiline(body.description, 400);
  const duration = intIn(body.duration_minutes, 5, 240);
  const icon = ICONS.includes(body.icon) ? body.icon : 'stethoscope';
  if (service_name.length < 2) errors.service_name = 'Service name must be at least 2 characters.';
  if (description.length < 10) errors.description = 'Add a short description (at least 10 characters).';
  if (!duration || duration % 5 !== 0) errors.duration_minutes = 'Duration must be 5–240 minutes, in steps of 5.';
  if (Object.keys(errors).length) fail(errors);
  return { service_name, description, duration_minutes: duration, icon };
}

function validateSettings(input) {
  const errors = {};
  const b = input || {};
  const out = {};
  out.clinic_name = line(b.clinic_name, 80);
  if (out.clinic_name.length < 3) errors.clinic_name = 'Enter the clinic name.';
  out.location = line(b.location, 120);
  out.contact_phone = line(b.contact_phone || '', 30);
  out.contact_email = line(b.contact_email || '', 120).toLowerCase();
  if (out.contact_email && !/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(out.contact_email)) errors.contact_email = 'Enter a valid email or leave blank.';

  for (const k of ['opening_time', 'closing_time']) {
    if (!clock.isValidTime(b[k])) errors[k] = 'Use HH:MM (24-hour).';
    else out[k] = b[k];
  }
  if (!errors.opening_time && !errors.closing_time && clock.toMinutes(out.opening_time) >= clock.toMinutes(out.closing_time)) {
    errors.closing_time = 'Closing time must be after opening time.';
  }
  const ls = b.lunch_start || '';
  const le = b.lunch_end || '';
  if (ls || le) {
    if (!clock.isValidTime(ls) || !clock.isValidTime(le) || clock.toMinutes(ls) >= clock.toMinutes(le)) {
      errors.lunch_start = 'Provide a valid lunch break (start before end) or clear both.';
    }
  }
  out.lunch_start = ls && le ? ls : '';
  out.lunch_end = ls && le ? le : '';

  const days = Array.isArray(b.operating_days) ? b.operating_days : String(b.operating_days || '').split(',');
  const dayNums = [...new Set(days.map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (!dayNums.length) errors.operating_days = 'Select at least one operating day.';
  out.operating_days = dayNums.join(',');

  const cutoff = intIn(b.cancellation_cutoff_hours, 0, 168);
  if (cutoff === null) errors.cancellation_cutoff_hours = 'Enter 0–168 hours.';
  out.cancellation_cutoff_hours = cutoff;
  const windowDays = intIn(b.booking_window_days, 1, 180);
  if (windowDays === null) errors.booking_window_days = 'Enter 1–180 days.';
  out.booking_window_days = windowDays;
  const lead = intIn(b.min_lead_minutes, 0, 1440);
  if (lead === null) errors.min_lead_minutes = 'Enter 0–1440 minutes.';
  out.min_lead_minutes = lead;
  const maxActive = intIn(b.max_active_per_student, 1, 20);
  if (maxActive === null) errors.max_active_per_student = 'Enter 1–20.';
  out.max_active_per_student = maxActive;

  out.email_domain = line(b.email_domain || '', 80).toLowerCase().replace(/^@/, '');
  if (out.email_domain && !/^[a-z0-9.\-]+\.[a-z]{2,}$/.test(out.email_domain)) errors.email_domain = 'Enter a domain like jooust.ac.ke, or leave blank to allow any email.';
  out.cancellation_policy = multiline(b.cancellation_policy || '', 600);
  if (out.cancellation_policy.length < 10) errors.cancellation_policy = 'Describe the cancellation policy (at least 10 characters).';

  if (Object.keys(errors).length) fail(errors);
  return out;
}

module.exports = {
  ApiError, line, multiline, intIn, fail, validatePassword, validateStudentLogin,
  validateProfile, validateBooking, validateService, validateSettings, ICONS,
};
