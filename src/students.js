'use strict';
const crypto = require('node:crypto');
const V = require('./validate');
const { ApiError } = V;
const { getSettings } = require('./slots');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');

function dto(r) {
  return { id: r.id, full_name: r.full_name, registration_number: r.registration_number, email: r.email, phone_number: r.phone_number, created_at: r.created_at };
}

function createStudent(db, input) {
  const v = V.validateProfile(input, getSettings(db));
  const token = newToken();
  try {
    const r = db.prepare('INSERT INTO students (full_name, registration_number, email, phone_number, token_hash) VALUES (?, ?, ?, ?, ?)')
      .run(v.full_name, v.registration_number, v.email, v.phone_number, sha256(token));
    return { token, student: dto(db.prepare('SELECT * FROM students WHERE id = ?').get(Number(r.lastInsertRowid))) };
  } catch (err) {
    if (/UNIQUE constraint failed: students\.registration_number/.test(err.message)) {
      throw new ApiError(409, 'PROFILE_EXISTS', 'A profile already exists for this registration number. Use “I already have a profile” to reconnect this device.', { registration_number: 'Already registered.' });
    }
    if (/UNIQUE constraint failed: students\.email/.test(err.message)) {
      throw new ApiError(409, 'PROFILE_EXISTS', 'A profile already exists for this email. Use “I already have a profile” to reconnect this device.', { email: 'Already registered.' });
    }
    throw err;
  }
}

/**
 * Reconnect a new device to an existing profile. Without passwords this is a weak check
 * (registration number + email + phone must all match); see README "Authentication".
 */
function recoverStudent(db, input) {
  const v = V.validateProfile({ full_name: 'Recovery Check', ...input }, getSettings(db));
  const row = db.prepare('SELECT * FROM students WHERE registration_number = ? AND email = ? AND phone_number = ?').get(v.registration_number, v.email, v.phone_number);
  if (!row) throw new ApiError(404, 'PROFILE_NOT_FOUND', 'We could not match those details to an existing profile.');
  const token = newToken();
  db.prepare('UPDATE students SET token_hash = ? WHERE id = ?').run(sha256(token), row.id); // rotates: the old device is signed out
  return { token, student: dto(row) };
}

function studentByToken(db, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  return db.prepare('SELECT * FROM students WHERE token_hash = ?').get(sha256(token)) || null;
}

function updateStudent(db, id, input) {
  const v = V.validateProfile(input, getSettings(db), { partial: true });
  delete v.registration_number; // immutable
  const cur = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  const next = { ...cur, ...v };
  try {
    db.prepare('UPDATE students SET full_name = ?, email = ?, phone_number = ? WHERE id = ?').run(next.full_name, next.email, next.phone_number, id);
  } catch (err) {
    if (/UNIQUE constraint failed: students\.email/.test(err.message)) throw new ApiError(409, 'EMAIL_IN_USE', 'That email is already used by another profile.', { email: 'Already in use.' });
    throw err;
  }
  return dto(db.prepare('SELECT * FROM students WHERE id = ?').get(id));
}

module.exports = { createStudent, recoverStudent, studentByToken, updateStudent, dto, sha256 };
