'use strict';
const crypto = require('node:crypto');
const V = require('./validate');
const { ApiError } = V;
const { getSettings } = require('./slots');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');
const passwordHash = (password) => {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`;
};
const DUMMY_PASSWORD_HASH = passwordHash('not-a-real-student-password');

function passwordMatches(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== '16384' || parts[2] !== '8' || parts[3] !== '1') return false;
  const salt = Buffer.from(parts[4], 'base64url');
  const expected = Buffer.from(parts[5], 'base64url');
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return crypto.timingSafeEqual(actual, expected);
}

function dto(r) {
  return { id: r.id, full_name: r.full_name, registration_number: r.registration_number, email: r.email, phone_number: r.phone_number, created_at: r.created_at };
}

function createStudent(db, input) {
  const v = V.validateProfile(input, getSettings(db));
  const hash = passwordHash(V.validatePassword(input && input.password));
  const token = newToken();
  try {
    const r = db.prepare('INSERT INTO students (full_name, registration_number, email, phone_number, token_hash, password_hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(v.full_name, v.registration_number, v.email, v.phone_number, sha256(token), hash);
    return { token, student: dto(db.prepare('SELECT * FROM students WHERE id = ?').get(Number(r.lastInsertRowid))) };
  } catch (err) {
    if (/UNIQUE constraint failed: students\.registration_number/.test(err.message)) {
      throw new ApiError(409, 'PROFILE_EXISTS', 'A profile already exists for this registration number. Sign in or set a password for your existing profile.', { registration_number: 'Already registered.' });
    }
    if (/UNIQUE constraint failed: students\.email/.test(err.message)) {
      throw new ApiError(409, 'PROFILE_EXISTS', 'A profile already exists for this email. Sign in or set a password for your existing profile.', { email: 'Already registered.' });
    }
    throw err;
  }
}

function setupStudentPassword(db, input) {
  const v = V.validateProfile({ full_name: 'Password Setup', ...input }, getSettings(db));
  const password = V.validatePassword(input && input.password);
  const row = db.prepare('SELECT * FROM students WHERE registration_number = ? AND email = ? AND phone_number = ?')
    .get(v.registration_number, v.email, v.phone_number);
  if (!row) throw new ApiError(404, 'PROFILE_NOT_FOUND', 'We could not match those details to an existing profile.');
  if (row.password_hash) throw new ApiError(409, 'PASSWORD_ALREADY_SET', 'A password is already set for this profile. Sign in or contact clinic staff for help.');
  const token = newToken();
  const result = db.prepare('UPDATE students SET password_hash = ?, token_hash = ? WHERE id = ? AND password_hash IS NULL')
    .run(passwordHash(password), sha256(token), row.id);
  if (!result.changes) throw new ApiError(409, 'PASSWORD_ALREADY_SET', 'A password is already set for this profile. Sign in or contact clinic staff for help.');
  return { token, student: dto(db.prepare('SELECT * FROM students WHERE id = ?').get(row.id)) };
}

function loginStudent(db, input) {
  const credentials = V.validateStudentLogin(input);
  const row = db.prepare('SELECT * FROM students WHERE registration_number = ?').get(credentials.registration_number);
  const valid = passwordMatches(credentials.password, row && row.password_hash || DUMMY_PASSWORD_HASH);
  if (!row || !row.password_hash || !valid) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Sign-in failed. Check your registration number and password, or set a password for an existing profile.');
  }
  const token = newToken();
  db.prepare('UPDATE students SET token_hash = ? WHERE id = ?').run(sha256(token), row.id);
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

module.exports = { createStudent, setupStudentPassword, loginStudent, studentByToken, updateStudent, dto, sha256 };
