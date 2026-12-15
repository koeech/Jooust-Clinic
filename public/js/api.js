// API client. Student identity = device token (localStorage); staff session = token in sessionStorage.
const STUDENT_KEY = 'jooust.clinic.student';
const ADMIN_KEY = 'jooust.clinic.admin';
const configuredApiBase = window.JOOUST_CONFIG && window.JOOUST_CONFIG.apiBaseUrl;
const API_BASE_URL = typeof configuredApiBase === 'string' ? configuredApiBase.trim().replace(/\/+$/, '') : '';

const safe = {
  get(store, k) { try { return store.getItem(k); } catch { return null; } },
  set(store, k, v) { try { store.setItem(k, v); } catch { /* storage unavailable (private mode) */ } },
  del(store, k) { try { store.removeItem(k); } catch { /* ignore */ } },
};

export const auth = {
  studentToken: () => safe.get(localStorage, STUDENT_KEY),
  setStudentToken: (t) => safe.set(localStorage, STUDENT_KEY, t),
  clearStudent: () => safe.del(localStorage, STUDENT_KEY),
  adminToken: () => safe.get(sessionStorage, ADMIN_KEY),
  setAdminToken: (t) => safe.set(sessionStorage, ADMIN_KEY, t),
  clearAdmin: () => safe.del(sessionStorage, ADMIN_KEY),
};

export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status; this.code = code; this.fields = fields;
  }
}

export async function api(method, path, { body, admin = false, query } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (admin) { const t = auth.adminToken(); if (t) headers['X-Admin-Token'] = t; }
  else { const t = auth.studentToken(); if (t) headers['X-Student-Token'] = t; }
  let url = API_BASE_URL + path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    const s = qs.toString();
    if (s) url += (path.includes('?') ? '&' : '?') + s;
  }
  let res;
  try {
    res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const e = (data && data.error) || {};
    const err = new ApiError(res.status, e.code || 'ERROR', e.message || 'Something went wrong. Please try again.', e.fields);
    if (res.status === 401) window.dispatchEvent(new CustomEvent(admin ? 'admin:lost' : 'student:lost', { detail: err }));
    throw err;
  }
  return data;
}

let settingsCache = null;
export async function getSettings(force = false) {
  if (!settingsCache || force) settingsCache = await api('GET', '/api/settings');
  return settingsCache;
}
export const resetSettingsCache = () => { settingsCache = null; };
