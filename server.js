'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { openDb } = require('./src/db');
const clock = require('./src/clock');
const V = require('./src/validate');
const { ApiError } = V;
const slots = require('./src/slots');
const booking = require('./src/booking');
const students = require('./src/students');
const admin = require('./src/admin');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// ------------------------------------------------------------------ rate limiting (in-memory sliding window)
function makeLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - 3600 * 1000;
    for (const [k, arr] of hits) { if (!arr.length || arr[arr.length - 1] < cutoff) hits.delete(k); }
  }, 60000);
  timer.unref();
  return {
    /** returns seconds to wait if limited, otherwise 0 */
    check(key, max, windowMs) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter((t) => t > now - windowMs);
      if (arr.length >= max) { hits.set(key, arr); return Math.max(1, Math.ceil((arr[0] + windowMs - now) / 1000)); }
      arr.push(now);
      hits.set(key, arr);
      return 0;
    },
    stop() { clearInterval(timer); },
  };
}

function resolveAdminPasscode(opts) {
  if (opts.adminPasscode) return { value: opts.adminPasscode, source: 'option' };
  if (process.env.ADMIN_PASSCODE) return { value: process.env.ADMIN_PASSCODE, source: 'env' };
  const file = path.join(opts.dataDir || path.join(__dirname, 'data'), 'admin-passcode.txt');
  try { const v = fs.readFileSync(file, 'utf8').trim(); if (v) return { value: v, source: file }; } catch { /* generate below */ }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let v = '';
  for (let i = 0; i < 14; i += 1) v += alphabet[crypto.randomInt(alphabet.length)];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, v + '\n', { mode: 0o600 });
  return { value: v, source: file, generated: true };
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createApp(opts = {}) {
  const dbPath = opts.dbPath || process.env.DB_PATH || path.join(__dirname, 'data', 'clinic.db');
  const db = openDb(dbPath);
  const limiter = makeLimiter();
  if (opts.disableRateLimit) limiter.check = () => 0; // tests only; rate limiting is verified separately with it enabled
  const pass = resolveAdminPasscode({ ...opts, dataDir: dbPath === ':memory:' ? undefined : path.dirname(dbPath) });
  const adminSessions = new Map(); // token -> expiry ms
  const trustProxy = opts.trustProxy ?? process.env.TRUST_PROXY === '1';
  const webOrigins = new Set(String(opts.webOrigin ?? process.env.WEB_ORIGIN ?? '').split(',').map((origin) => origin.trim()).filter(Boolean));
  const routes = [];

  function route(method, pattern, cfg, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ method, re, keys, cfg, handler });
  }

  const ipOf = (req) => {
    if (trustProxy) { const xf = req.headers['x-forwarded-for']; if (xf) return String(xf).split(',')[0].trim(); }
    return req.socket.remoteAddress || 'unknown';
  };

  function send(res, status, body, extra = {}) {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(data);
  }

  function applyCors(req, res) {
    const origin = req.headers.origin;
    if (!origin) return;
    res.setHeader('Vary', 'Origin');
    if (!webOrigins.has(origin)) return;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type, X-Admin-Token, X-Student-Token');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const ct = String(req.headers['content-type'] || '');
      if (!ct.includes('application/json')) return reject(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send JSON (Content-Type: application/json).'));
      let size = 0; const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 20 * 1024) { reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large.')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); }
        catch { reject(new ApiError(400, 'BAD_JSON', 'Malformed JSON body.')); }
      });
      req.on('error', () => reject(new ApiError(400, 'BAD_REQUEST', 'Could not read the request.')));
    });
  }

  async function handleApi(req, res, url) {
    const ip = ipOf(req);
    const wait = limiter.check('g:' + ip, 600, 60000);
    if (wait) throw Object.assign(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.'), { retryAfter: wait });

    let matched = null; let pathMatched = false;
    for (const r of routes) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      let params;
      try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])); }
      catch { throw new ApiError(404, 'NOT_FOUND', 'Not found.'); } // malformed %-escapes
      matched = { r, params };
      break;
    }
    if (!matched) throw pathMatched ? new ApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.') : new ApiError(404, 'NOT_FOUND', 'Unknown endpoint.');
    const { r, params } = matched;
    const ctx = { req, res, params, ip, query: Object.fromEntries(url.searchParams), body: {}, student: null };

    if (r.cfg.limit) {
      const [max, windowMs] = r.cfg.limit;
      const w = limiter.check(`${r.cfg.name || r.re.source}:${ip}`, max, windowMs);
      if (w) throw Object.assign(new ApiError(429, 'RATE_LIMITED', `Too many attempts. Try again in ${w < 90 ? w + ' seconds' : Math.ceil(w / 60) + ' minutes'}.`), { retryAfter: w });
    }
    if (r.cfg.auth === 'student') {
      ctx.student = students.studentByToken(db, req.headers['x-student-token']);
      if (!ctx.student) throw new ApiError(401, 'UNAUTHENTICATED', 'Create or reconnect your student profile to continue.');
      const w = limiter.check(`s:${ctx.student.id}`, 240, 60000);
      if (w) throw Object.assign(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.'), { retryAfter: w });
    } else if (r.cfg.auth === 'admin') {
      const tok = String(req.headers['x-admin-token'] || '');
      const exp = adminSessions.get(tok);
      if (!exp || exp < Date.now()) { adminSessions.delete(tok); throw new ApiError(401, 'ADMIN_REQUIRED', 'Staff sign-in required.'); }
      ctx.adminToken = tok;
    }
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) ctx.body = await readBody(req);
    const out = await r.handler(ctx);
    if (out && out.__status) send(res, out.__status, out.body);
    else send(res, 200, out === undefined ? { ok: true } : out);
  }

  const S = { auth: 'student' };
  const A = { auth: 'admin' };
  const intParam = (v) => { const n = V.intIn(v, 1, 1e12); if (!n) throw new ApiError(404, 'NOT_FOUND', 'Not found.'); return n; };

  // ---------------------------------------------------------------- public
  route('GET', '/api/health', {}, () => ({ ok: true, time: clock.isoNow() }));
  route('GET', '/api/settings', {}, () => {
    const s = slots.getSettings(db);
    return {
      clinic_name: s.clinic_name, location: s.location, contact_phone: s.contact_phone, contact_email: s.contact_email,
      opening_time: s.opening_time, closing_time: s.closing_time, lunch_start: s.lunch_start, lunch_end: s.lunch_end,
      operating_days: s.operating_days.split(',').filter(Boolean).map(Number), cancellation_policy: s.cancellation_policy,
      cancellation_cutoff_hours: s.cancellation_cutoff_hours, booking_window_days: s.booking_window_days,
      min_lead_minutes: s.min_lead_minutes, max_active_per_student: s.max_active_per_student, email_domain: s.email_domain,
      today: clock.today(),
    };
  });
  route('GET', '/api/services', {}, () => {
    const s = slots.getSettings(db);
    return db.prepare('SELECT * FROM clinic_services WHERE is_active = 1 ORDER BY id').all().map((r) => slots.serviceDTO(db, r, s));
  });
  route('GET', '/api/services/:id', {}, ({ params }) => {
    const row = slots.getService(db, intParam(params.id));
    return slots.serviceDTO(db, row, slots.getSettings(db));
  });
  route('GET', '/api/availability', {}, ({ query }) => slots.monthAvailability(db, intParam(query.service_id), query.month));
  route('GET', '/api/slots', {}, ({ query }) => slots.listSlots(db, intParam(query.service_id), query.date));

  // ---------------------------------------------------------------- student sign-in and profiles
  route('POST', '/api/student/session', { limit: [10, 900000], name: 'student-login' }, ({ body }) => students.loginStudent(db, body));
  route('POST', '/api/profile', { limit: [10, 3600000], name: 'profile-create' }, ({ body }) => ({ __status: 201, body: students.createStudent(db, body) }));
  route('POST', '/api/profile/password', { limit: [8, 900000], name: 'profile-password-setup' }, ({ body }) => students.setupStudentPassword(db, body));
  route('GET', '/api/me', S, ({ student }) => students.dto(student));
  route('PUT', '/api/me', S, ({ student, body }) => students.updateStudent(db, student.id, body));

  // ---------------------------------------------------------------- student appointments
  route('GET', '/api/dashboard', S, ({ student }) => ({ student: students.dto(student), ...booking.dashboard(db, student.id) }));
  route('GET', '/api/appointments', S, ({ student, query }) => booking.listForStudent(db, student.id, { status: query.status }));
  route('GET', '/api/appointments/:ref', S, ({ student, params }) => booking.getForStudent(db, student.id, params.ref));
  route('POST', '/api/appointments', { auth: 'student', limit: [20, 600000], name: 'book' }, ({ student, body }) => {
    const input = V.validateBooking(body);
    // The booking form may carry updated contact details; validate and save them first (same transaction scope not required).
    if (body.email !== undefined || body.phone_number !== undefined) {
      students.updateStudent(db, student.id, { email: body.email ?? student.email, phone_number: body.phone_number ?? student.phone_number });
    }
    try { return { __status: 201, body: booking.createAppointment(db, student.id, input) }; }
    catch (err) { throw booking.mapConstraintError(err); }
  });
  route('POST', '/api/appointments/:ref/cancel', { auth: 'student', limit: [20, 600000], name: 'cancel' }, ({ student, params, body }) =>
    booking.cancelAppointment(db, params.ref, { studentId: student.id, by: 'student', reason: V.line(body.reason || '', 200) }));

  // ---------------------------------------------------------------- admin
  route('POST', '/api/admin/session', { limit: [6, 600000], name: 'admin-login' }, ({ body }) => {
    if (typeof body.passcode !== 'string' || !safeEqual(body.passcode, pass.value)) throw new ApiError(401, 'BAD_PASSCODE', 'Incorrect staff passcode.');
    const token = crypto.randomBytes(32).toString('hex');
    adminSessions.set(token, Date.now() + 8 * 3600 * 1000);
    return { token, expires_in: 8 * 3600 };
  });
  route('DELETE', '/api/admin/session', A, ({ adminToken }) => { adminSessions.delete(adminToken); });
  route('GET', '/api/admin/stats', A, () => admin.stats(db));
  route('GET', '/api/admin/appointments', A, ({ query }) => admin.listAppointments(db, query));
  route('PATCH', '/api/admin/appointments/:ref', A, ({ params, body }) => admin.updateStatus(db, params.ref, body.status));
  route('GET', '/api/admin/students', A, ({ query }) => admin.listStudents(db, query));
  route('GET', '/api/admin/services', A, () => admin.listServices(db));
  route('POST', '/api/admin/services', A, ({ body }) => ({ __status: 201, body: admin.createService(db, body) }));
  route('PUT', '/api/admin/services/:id', A, ({ params, body }) => admin.updateService(db, intParam(params.id), body));
  route('PATCH', '/api/admin/services/:id/active', A, ({ params, body }) => admin.setServiceActive(db, intParam(params.id), body.is_active === true));
  route('GET', '/api/admin/settings', A, () => admin.getAdminSettings(db));
  route('PUT', '/api/admin/settings', A, ({ body }) => admin.updateSettings(db, body));
  route('GET', '/api/admin/slots', A, ({ query }) => admin.adminSlots(db, intParam(query.service_id), query.date));
  route('POST', '/api/admin/slots/generate', A, ({ body }) => admin.generateSlots(db, body));
  route('POST', '/api/admin/slots', A, ({ body }) => ({ __status: 201, body: admin.createCustomSlot(db, body) }));
  route('PATCH', '/api/admin/slots/:id', A, ({ params, body }) => admin.setSlotBlocked(db, intParam(params.id), body.blocked === true));
  route('DELETE', '/api/admin/slots/:id', A, ({ params }) => admin.deleteSlot(db, intParam(params.id)));
  route('GET', '/api/admin/blocks', A, () => admin.listBlocks(db));
  route('POST', '/api/admin/blocks', A, ({ body }) => ({ __status: 201, body: admin.addBlock(db, body) }));
  route('DELETE', '/api/admin/blocks/:id', A, ({ params }) => admin.removeBlock(db, intParam(params.id)));

  // ---------------------------------------------------------------- static files
  function serveStatic(req, res, url) {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
    if (rel.includes('\0')) { res.writeHead(400); return res.end(); }
    let file = path.join(PUBLIC_DIR, path.normalize(rel));
    if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
    if (rel.endsWith('/') || !path.extname(rel)) file = path.join(PUBLIC_DIR, 'index.html'); // SPA entry
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': buf.length,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); return res.end(); }
    if (url.pathname.startsWith('/api/')) {
      applyCors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    }
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    try {
      await handleApi(req, res, url);
    } catch (raw) {
      const err = raw instanceof ApiError ? raw : booking.mapConstraintError(raw);
      if (err instanceof ApiError) {
        const headers = err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {};
        if (!res.headersSent) send(res, err.status, { error: { code: err.code, message: err.message, fields: err.fields } }, headers);
      } else {
        console.error('[error]', req.method, url.pathname, raw && raw.stack || raw);
        if (!res.headersSent) send(res, 500, { error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } });
      }
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;

  return {
    server, db, adminPasscode: pass, adminSessions,
    close() { limiter.stop(); return new Promise((resolve) => server.close(() => { try { db.close(); } catch { /* closed */ } resolve(); })); },
  };
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const app = createApp();
  app.server.listen(port, host, () => {
    console.log(`\n  JOOUST University Clinic – appointment booking`);
    console.log(`  Student portal : http://localhost:${port}/`);
    console.log(`  Staff console  : http://localhost:${port}/#/admin`);
    if (app.adminPasscode.generated) console.log(`  Staff passcode : ${app.adminPasscode.value}   (generated; saved to ${app.adminPasscode.source})`);
    else console.log(`  Staff passcode : from ${app.adminPasscode.source === 'env' ? 'ADMIN_PASSCODE env var' : app.adminPasscode.source}`);
    console.log(`  Clinic time    : ${clock.today()} ${clock.nowTime()} EAT\n`);
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
