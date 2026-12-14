// Tiny DOM toolkit: safe element builder (never uses innerHTML), icons, dialogs, toasts, formatters.
const SVG_NS = 'http://www.w3.org/2000/svg';

const p = (d) => ['path', { d }];
const c = (cx, cy, r) => ['circle', { cx, cy, r }];
const rc = (x, y, width, height, rx = 0) => ['rect', { x, y, width, height, rx }];
const ln = (x1, y1, x2, y2) => ['line', { x1, y1, x2, y2 }];
const pl = (points) => ['polyline', { points }];

// Lucide-style 24×24 stroke icons.
const ICONS = {
  stethoscope: [p('M11 2v2'), p('M5 2v2'), p('M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1'), p('M8 15a6 6 0 0 0 12 0v-3'), c(20, 10, 2)],
  'clipboard-check': [rc(8, 2, 8, 4, 1), p('M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2'), p('m9 14 2 2 4-4')],
  tooth: [p('M7 3c-2.5 0-4 2-4 4.5 0 2 1 3.5 1.5 5.5.6 2.6.7 7 2.5 7 1.7 0 1.5-4 3-4h2c1.5 0 1.3 4 3 4 1.8 0 1.9-4.4 2.5-7 .5-2 1.5-3.5 1.5-5.5C21 5 19.5 3 17 3c-1.7 0-2.6.9-5 .9S8.7 3 7 3z')],
  eye: [p('M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z'), c(12, 12, 3)],
  flask: [p('M10 2v7.5a2 2 0 0 1-.2.9L4.7 20.5a1 1 0 0 0 .9 1.5h12.8a1 1 0 0 0 .9-1.5l-5.1-10.1a2 2 0 0 1-.2-.9V2'), p('M8.5 2h7'), p('M7 16h10')],
  brain: [p('M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18z'), p('M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18z'), p('M12 5v13')],
  syringe: [p('m18 2 4 4'), p('m17 7 3-3'), p('M19 9 8.7 19.3c-1 1-2.5 1-3.4 0l-.6-.6c-1-1-1-2.5 0-3.4L15 5'), p('m9 11 4 4'), p('m5 19-3 3'), p('m14 4 6 6')],
  apple: [p('M12 20.9c1.5 0 2.8 1.1 4 1.1 3 0 6-8 6-12.2A4.9 4.9 0 0 0 17 5c-2.2 0-4 1.4-5 2-1-.6-2.8-2-5-2a4.9 4.9 0 0 0-5 4.8C2 14 5 22 8 22c1.3 0 2.5-1.1 4-1.1z'), p('M10 2c1 .5 2 2 2 5')],
  'heart-pulse': [p('M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z'), p('M3.2 12h6.3l.5-1 2 4.5 2-7 1.5 3.5h5.3')],
  calendar: [rc(3, 4, 18, 18, 2), p('M16 2v4'), p('M8 2v4'), p('M3 10h18')],
  'calendar-check': [rc(3, 4, 18, 18, 2), p('M16 2v4'), p('M8 2v4'), p('M3 10h18'), p('m9 16 2 2 4-4')],
  'calendar-plus': [rc(3, 4, 18, 18, 2), p('M16 2v4'), p('M8 2v4'), p('M3 10h18'), p('M12 14v6'), p('M9 17h6')],
  'calendar-x': [rc(3, 4, 18, 18, 2), p('M16 2v4'), p('M8 2v4'), p('M3 10h18'), p('m14 14-4 4'), p('m10 14 4 4')],
  clock: [c(12, 12, 10), pl('12 6 12 12 16 14')],
  home: [p('m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'), p('M9 22V12h6v10')],
  dashboard: [rc(3, 3, 7, 9, 1), rc(14, 3, 7, 5, 1), rc(14, 12, 7, 9, 1), rc(3, 16, 7, 5, 1)],
  list: [p('M8 6h13'), p('M8 12h13'), p('M8 18h13'), p('M3 6h.01'), p('M3 12h.01'), p('M3 18h.01')],
  user: [p('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'), c(12, 7, 4)],
  users: [p('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'), c(9, 7, 4), p('M22 21v-2a4 4 0 0 0-3-3.9'), p('M16 3.1a4 4 0 0 1 0 7.8')],
  plus: [p('M5 12h14'), p('M12 5v14')],
  x: [p('M18 6 6 18'), p('m6 6 12 12')],
  check: [pl('20 6 9 17 4 12')],
  'check-circle': [p('M22 11.1V12a10 10 0 1 1-5.9-9.1'), pl('22 4 12 14 9 11')],
  'chevron-left': [p('m15 18-6-6 6-6')],
  'chevron-right': [p('m9 18 6-6-6-6')],
  'arrow-right': [p('M5 12h14'), p('m12 5 7 7-7 7')],
  'arrow-left': [p('M19 12H5'), p('m12 19-7-7 7-7')],
  info: [c(12, 12, 10), p('M12 16v-4'), p('M12 8h.01')],
  alert: [p('m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z'), p('M12 9v4'), p('M12 17h.01')],
  shield: [p('M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.500 20.500 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.500-1.200 6.200-2.700a1.200 1.200 0 0 1 1.500 0C14.500 3.800 17 5 19 5a1 1 0 0 1 1 1z'), p('m9 12 2 2 4-4')],
  lock: [rc(3, 11, 18, 11, 2), p('M7 11V7a5 5 0 0 1 10 0v4')],
  'log-out': [p('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'), pl('16 17 21 12 16 7'), ln(21, 12, 9, 12)],
  sliders: [p('M21 4h-7'), p('M10 4H3'), p('M21 12h-9'), p('M8 12H3'), p('M21 20h-5'), p('M12 20H3'), p('M14 2v4'), p('M8 10v4'), p('M16 18v4')],
  chart: [p('M3 3v18h18'), p('M18 17V9'), p('M13 17V5'), p('M8 17v-3')],
  ban: [c(12, 12, 10), p('m4.9 4.9 14.2 14.2')],
  trash: [p('M3 6h18'), p('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2')],
  pencil: [p('M17 3a2.8 2.8 0 1 1 4 4L7.500 20.500 2 22l1.500-5.500z')],
  phone: [p('M22 16.9v3a2 2 0 0 1-2.2 2 19.800 19.800 0 0 1-8.600-3.100 19.500 19.500 0 0 1-6-6A19.800 19.800 0 0 1 2.100 4.200 2 2 0 0 1 4.100 2h3a2 2 0 0 1 2 1.700c.1 1 .4 1.900.7 2.800a2 2 0 0 1-.5 2.100L8.100 9.900a16 16 0 0 0 6 6l1.300-1.300a2 2 0 0 1 2.100-.4c.9.3 1.800.6 2.800.7a2 2 0 0 1 1.700 2z')],
  mail: [rc(2, 4, 20, 16, 2), p('m22 7-8.970 5.700a1.940 1.940 0 0 1-2.060 0L2 7')],
  'map-pin': [p('M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z'), c(12, 10, 3)],
  search: [c(11, 11, 8), p('m21 21-4.300-4.300')],
  refresh: [p('M3 12a9 9 0 0 1 9-9 9.750 9.750 0 0 1 6.700 2.700L21 8'), p('M21 3v5h-5'), p('M21 12a9 9 0 0 1-9 9 9.750 9.750 0 0 1-6.700-2.700L3 16'), p('M3 16h5v5')],
  copy: [rc(8, 8, 14, 14, 2), p('M4 16c-1.100 0-2-.9-2-2V4c0-1.100.9-2 2-2h10c1.100 0 2 .9 2 2')],
  'graduation-cap': [p('M22 10 12 5 2 10l10 5z'), p('M6 12v5c3 3 9 3 12 0v-5'), p('M22 10v6')],
  cross: [p('M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z')],
};

export function icon(name, size = 20, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'icon' + (cls ? ' ' + cls : ''));
  for (const [tag, attrs] of ICONS[name] || ICONS.info) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

/** Hyperscript: h('div', {class:'x', onclick: fn}, 'text', childNode, [..]) — text is always inserted as text nodes. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  let deferred;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' && tag === 'select') deferred = v; // options must exist before value can be set
      else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled' || k === 'readOnly' || k === 'hidden') el[k] = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  if (deferred !== undefined) el.value = deferred;
  return el;
}
function append(el, children) {
  for (const ch of children) {
    if (ch === null || ch === undefined || ch === false) continue;
    if (Array.isArray(ch)) append(el, ch);
    else if (ch instanceof Node) el.appendChild(ch);
    else el.appendChild(document.createTextNode(String(ch)));
  }
}
export const clear = (el) => { el.replaceChildren(); return el; };

// ------------------------------------------------------------------ formatting (all clinic times are EAT wall-clock strings)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const monthName = (m) => MONTHS[m - 1];
export function dateParts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
export function fmtDate(iso, { long = false, weekday = true } = {}) {
  if (!iso) return '';
  const { y, m, d, dow } = dateParts(iso);
  const mn = long ? MONTHS[m - 1] : MONTHS[m - 1].slice(0, 3);
  const wd = long ? DAYS[dow] : DAYS[dow].slice(0, 3);
  return `${weekday ? wd + ', ' : ''}${d} ${mn} ${y}`;
}
export function fmtTime(t) {
  if (!t) return '';
  const [H, M] = t.split(':').map(Number);
  const ap = H >= 12 ? 'PM' : 'AM';
  return `${H % 12 || 12}:${String(M).padStart(2, '0')} ${ap}`;
}
export const fmtRange = (a, b) => `${fmtTime(a)} – ${fmtTime(b)}`;
export function fmtStamp(isoUtc) {
  if (!isoUtc) return '';
  const d = new Date(isoUtc);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}
export function fmtStampDate(isoUtc) {
  if (!isoUtc) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(isoUtc));
}
export const STATUS_LABEL = { upcoming: 'Upcoming', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
export const statusBadge = (s) => h('span', { class: `badge badge-${s}` }, STATUS_LABEL[s] || s);
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_LONG = DAYS;
export function plural(n, one, many) { return `${n} ${n === 1 ? one : many || one + 's'}`; }

// ------------------------------------------------------------------ toasts
export function toast(message, type = 'info') {
  const host = document.getElementById('toasts');
  const el = h('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' },
    icon(type === 'success' ? 'check-circle' : type === 'error' ? 'alert' : 'info', 20),
    h('div', { class: 'grow' }, message),
    h('button', { type: 'button', 'aria-label': 'Dismiss', onclick: () => el.remove() }, icon('x', 16)));
  host.appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 8000 : 5000);
}

// ------------------------------------------------------------------ dialogs (native <dialog>: focus trap + Esc for free)
let dlgId = 0;
export function openModal({ title, content, footer, wide = false, onClose }) {
  const tid = `dlg-title-${++dlgId}`;
  const dlg = h('dialog', { class: 'modal' + (wide ? ' wide' : ''), 'aria-labelledby': tid },
    h('div', { class: 'modal-head' },
      h('h2', { id: tid }, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close dialog', onclick: () => dlg.close() }, icon('x', 20))),
    h('div', { class: 'modal-body' }, content),
    footer ? h('div', { class: 'modal-foot' }, footer) : null);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => { dlg.remove(); if (onClose) onClose(); });
  document.body.appendChild(dlg);
  dlg.showModal();
  return dlg;
}

/** Resolves to the value passed by the chosen action ('confirm' → true, else false). `getValue` can read extra inputs. */
export function confirmDialog({ title, message, body, confirmText = 'Confirm', cancelText = 'Cancel', danger = false, getValue }) {
  return new Promise((resolve) => {
    let result = { ok: false };
    const confirmBtn = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button' }, confirmText);
    const cancelBtn = h('button', { class: 'btn btn-secondary', type: 'button' }, cancelText);
    const dlg = openModal({
      title,
      content: h('div', { class: 'stack' }, message ? h('p', { class: 'muted' }, message) : null, body),
      footer: [cancelBtn, confirmBtn],
      onClose: () => resolve(result),
    });
    cancelBtn.addEventListener('click', () => dlg.close());
    confirmBtn.addEventListener('click', () => { result = { ok: true, value: getValue ? getValue() : undefined }; dlg.close(); });
    cancelBtn.focus();
  });
}

// ------------------------------------------------------------------ small shared UI pieces
export function spinnerLabel(text) { return h('span', { class: 'row' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), text); }

export function emptyState({ iconName = 'calendar', title, text, action }) {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-icon' }, icon(iconName, 34)),
    h('h3', null, title),
    text ? h('p', null, text) : null,
    action || null);
}

export function skeleton(blocks = 3) {
  return h('div', { class: 'stack', 'aria-busy': 'true', 'aria-label': 'Loading' },
    h('div', { class: 'skeleton sk-block' }),
    ...Array.from({ length: blocks }, () => h('div', { class: 'skeleton sk-line' })));
}

export function errorState(message, onRetry) {
  return h('div', { class: 'card' }, emptyState({
    iconName: 'alert', title: 'Something went wrong', text: message,
    action: onRetry ? h('button', { class: 'btn btn-primary', type: 'button', onclick: onRetry }, icon('refresh', 16), 'Try again') : null,
  }));
}

/** Labelled form control with an error slot. `control` is an input/select/textarea element. */
export function field({ label, id, control, hint, required = false, error }) {
  const errId = `${id}-err`;
  const wrap = h('div', { class: 'field' + (error ? ' has-error' : '') },
    h('label', { for: id }, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null),
    control,
    hint ? h('span', { class: 'hint', id: `${id}-hint` }, hint) : null,
    h('span', { class: 'error-text', id: errId, role: 'alert', hidden: !error }, error || ''));
  control.id = id;
  const describedBy = [hint ? `${id}-hint` : '', errId].filter(Boolean).join(' ');
  control.setAttribute('aria-describedby', describedBy);
  if (required) control.setAttribute('aria-required', 'true');
  return wrap;
}
export function setFieldError(wrap, message) {
  if (!wrap) return;
  wrap.classList.toggle('has-error', !!message);
  const e = wrap.querySelector('.error-text');
  e.textContent = message || '';
  e.hidden = !message;
  const ctl = wrap.querySelector('input,select,textarea');
  if (ctl) ctl.setAttribute('aria-invalid', message ? 'true' : 'false');
}
export function applyFieldErrors(wraps, fields) {
  let first = null;
  for (const [name, wrap] of Object.entries(wraps)) {
    const msg = fields && fields[name];
    setFieldError(wrap, msg || '');
    if (msg && !first) first = wrap;
  }
  if (first) first.querySelector('input,select,textarea')?.focus();
  return !!first;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Reference copied to clipboard.', 'success'); }
  catch { toast('Copy is not available — please select and copy the reference manually.', 'error'); }
}

export function setBusy(btn, busy, labelWhenBusy) {
  if (busy) {
    btn.dataset.label = btn.textContent;
    btn.disabled = true;
    btn.replaceChildren(h('span', { class: 'spinner', 'aria-hidden': 'true' }), labelWhenBusy || 'Please wait…');
  } else {
    btn.disabled = false;
  }
}
