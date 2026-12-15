import {
  h, icon, toast, openModal, confirmDialog, emptyState, field, applyFieldErrors, setBusy,
  fmtDate, fmtTime, fmtRange, fmtStamp, fmtStampDate, statusBadge, WEEKDAYS_LONG, WEEKDAYS_SHORT, plural,
} from '../dom.js';
import { api, auth, getSettings } from '../api.js';
import { state, go } from '../state.js';

const call = (method, path, opts = {}) => api(method, path, { admin: true, ...opts });

export const ADMIN_SECTIONS = [
  { key: 'overview', label: 'Overview', icon: 'dashboard' },
  { key: 'appointments', label: 'Appointments', icon: 'list' },
  { key: 'services', label: 'Services', icon: 'stethoscope' },
  { key: 'schedule', label: 'Schedule & slots', icon: 'calendar' },
  { key: 'students', label: 'Students', icon: 'users' },
  { key: 'settings', label: 'Clinic settings', icon: 'sliders' },
];

export async function signOut() {
  try { await call('DELETE', '/api/admin/session'); } catch { /* token may already be expired */ }
  auth.clearAdmin();
  toast('Signed out of the staff console.', 'success');
  go('/admin');
}

export async function sectionPage(ctx, section) {
  const fn = { overview, appointments, services, schedule, students, settings: settingsSection }[section];
  return fn(ctx);
}

const head = (title, text, action) => h('div', { class: 'page-head' }, h('div', null, h('h1', null, title), text ? h('p', null, text) : null), action || null);

// ================================================================== sign-in gate
export function gatePage() {
  const wraps = {};
  const input = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Enter the staff passcode' });
  wraps.passcode = field({ label: 'Admin passcode', id: 'gate-pass', control: input, required: true, hint: 'Ask the clinic administrator for the staff passcode.' });
  const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Sign in');
  const box = h('div', { hidden: true });
  const form = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    box.hidden = true;
    setBusy(btn, true, 'Checking…');
    try {
      const r = await api('POST', '/api/admin/session', { body: { passcode: input.value } });
      auth.setAdminToken(r.token);
      toast('Signed in to the staff console.', 'success');
      go('/admin/overview');
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Sign in';
      box.hidden = false;
      box.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), err.message));
      input.select();
    }
  } }, wraps.passcode, box, btn);
  return h('div', { class: 'gate' },
    h('div', { class: 'card stack' },
      h('div', { class: 'row' }, h('img', { src: './logo.svg', alt: '', width: 44, height: 44 }), h('div', null, h('h1', null, 'Admin sign in'), h('p', { class: 'muted small' }, 'JOOUST University Clinic'))),
      form,
      h('a', { href: '#/', class: 'small strong' }, '← Back to student portal')));
}

// ================================================================== overview
async function overview() {
  const [s, upcoming] = await Promise.all([
    call('GET', '/api/admin/stats'),
    call('GET', '/api/admin/appointments', { query: { status: 'active', when: 'upcoming' } }),
  ]);
  const stat = (ic, tone, v, label) => h('div', { class: 'card stat' }, h('div', { class: `stat-icon ${tone}` }, icon(ic, 20)), h('div', { class: 'stat-value' }, String(v)), h('div', { class: 'stat-label' }, label));
  const maxW = Math.max(1, ...s.workload.map((d) => d.count));
  const bars = h('div', { class: 'bars', role: 'img', 'aria-label': `Appointments per day for the next 14 days: ${s.workload.map((d) => `${d.date}: ${d.count}`).join(', ')}` },
    s.workload.map((d) => {
      const col = h('div', { class: 'col' + (d.count ? '' : ' zero') });
      col.style.height = `${Math.max(3, Math.round((d.count / maxW) * 108))}px`;
      return h('div', { class: 'bar-col' }, h('span', { class: 'v' }, d.count ? String(d.count) : ''), col, h('span', { class: 'd' }, d.date.slice(8)));
    }));
  const maxS = Math.max(1, ...s.per_service.map((x) => x.count));
  const svcBars = s.per_service.map((x) => {
    const fill = h('div', { class: 'fill' });
    fill.style.width = `${Math.round((x.count / maxS) * 100)}%`;
    return h('div', { class: 'hbar' }, h('span', null, x.name), h('div', { class: 'track' }, fill), h('span', { class: 'n' }, String(x.count)));
  });

  return h('div', { class: 'stack-lg' },
    head('Overview', 'A snapshot of clinic activity.', h('a', { class: 'btn btn-secondary', href: '#/admin/appointments' }, 'All appointments', icon('arrow-right', 16))),
    h('div', { class: 'grid grid-stats' },
      stat('calendar', '', s.total, 'Total appointments'),
      stat('clock', 'teal', s.today, 'Today'),
      stat('calendar-check', 'teal', s.next_7_days, 'Next 7 days (active)'),
      stat('users', 'slate', s.students, 'Registered students')),
    h('div', { class: 'grid grid-stats' },
      stat('check-circle', 'slate', s.by_status.completed, 'Completed'),
      stat('calendar-x', 'rose', s.by_status.cancelled, `Cancelled (${s.cancellation_rate}%)`),
      stat('list', '', s.by_status.upcoming + s.by_status.confirmed, 'Active bookings'),
      stat('chart', 'teal', `${s.utilisation}%`, 'Slot utilisation (14 days)')),
    h('div', { class: 'grid grid-2' },
      h('section', { class: 'card stack' }, h('h2', null, 'Next 14 days'), bars, h('p', { class: 'xs muted' }, 'Active and completed appointments per day (day of month shown).')),
      h('section', { class: 'card stack' }, h('h2', null, 'Appointments by service'), h('p', { class: 'xs muted' }, 'Excludes cancelled.'), h('div', { class: 'stack' }, svcBars))),
    h('section', { class: 'card card-flush' },
      h('div', { class: 'card-head' }, h('h2', null, 'Upcoming appointments'), h('a', { href: '#/admin/appointments?tab=upcoming', class: 'small strong' }, 'View all')),
      upcoming.items.length
        ? h('div', { class: 'table-wrap' }, appointmentsTable(upcoming.items.slice(0, 8), { onChange: null }))
        : emptyState({ iconName: 'calendar', title: 'No upcoming appointments', text: 'New bookings will appear here.' })));
}

// ================================================================== appointments
function appointmentsTable(items, { onView, onStatus } = {}) {
  const act = (a) => {
    const btns = [];
    if (onView) btns.push(h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => onView(a) }, 'View'));
    if (onStatus && a.status === 'upcoming') btns.push(h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => onStatus(a, 'confirmed') }, 'Confirm'));
    if (onStatus && (a.status === 'upcoming' || a.status === 'confirmed')) {
      btns.push(h('button', { class: 'btn btn-teal btn-sm', type: 'button', onclick: () => onStatus(a, 'completed') }, 'Complete'));
      btns.push(h('button', { class: 'btn btn-danger-outline btn-sm', type: 'button', onclick: () => onStatus(a, 'cancelled') }, 'Cancel'));
    }
    return btns;
  };
  const hasActions = !!(onView || onStatus);
  return h('table', { class: 'table' },
    h('caption', { class: 'sr-only' }, 'Appointments'),
    h('thead', null, h('tr', null, ['Reference', 'Student', 'Service', 'When', 'Status', hasActions ? 'Actions' : null].filter(Boolean).map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, items.map((a) => h('tr', null,
      h('td', { 'data-label': 'Reference' }, h('span', { class: 'mono strong small' }, a.reference)),
      h('td', { 'data-label': 'Student' }, h('span', { class: 'cell-main' }, h('span', { class: 'strong' }, a.student.full_name), h('span', { class: 'xs muted' }, a.student.registration_number))),
      h('td', { 'data-label': 'Service' }, a.service.name),
      h('td', { 'data-label': 'When' }, h('span', { class: 'cell-main' }, h('span', null, fmtDate(a.appointment_date)), h('span', { class: 'xs muted' }, fmtRange(a.start_time, a.end_time)))),
      h('td', { 'data-label': 'Status' }, statusBadge(a.status)),
      hasActions ? h('td', { class: 'cell-actions' }, h('div', { class: 'actions' }, act(a))) : null))));
}

function showAppointment(a) {
  const row = (k, v) => h('div', null, h('dt', null, k), h('dd', null, v));
  openModal({
    title: `Appointment ${a.reference}`, wide: true,
    content: h('dl', { class: 'dl' },
      row('Status', statusBadge(a.status)),
      row('Service', a.service.name),
      row('Date', fmtDate(a.appointment_date, { long: true })),
      row('Time', fmtRange(a.start_time, a.end_time)),
      row('Student', `${a.student.full_name} (${a.student.registration_number})`),
      row('Email', a.student.email),
      row('Phone', a.student.phone_number),
      row('Reason', a.reason),
      a.additional_notes ? row('Notes', a.additional_notes) : null,
      row('Booked on', fmtStamp(a.created_at)),
      a.cancelled_at ? row('Cancelled', `${fmtStamp(a.cancelled_at)}${a.cancelled_by ? ` by ${a.cancelled_by}` : ''}${a.cancellation_reason ? ` — ${a.cancellation_reason}` : ''}`) : null),
  });
}

async function changeStatus(a, status, reload) {
  if (status === 'cancelled') {
    const res = await confirmDialog({
      title: 'Cancel this appointment?', danger: true, confirmText: 'Cancel appointment', cancelText: 'Keep it',
      message: `${a.student.full_name} · ${a.service.name} · ${fmtDate(a.appointment_date)} ${fmtTime(a.start_time)}. The slot will be released.`,
    });
    if (!res.ok) return;
  }
  try {
    await call('PATCH', `/api/admin/appointments/${a.reference}`, { body: { status } });
    toast(`Appointment ${a.reference} marked ${status}.`, 'success');
  } catch (err) { toast(err.message, 'error'); }
  await reload();
}

async function appointments(ctx) {
  const services = await call('GET', '/api/admin/services');
  const tabsDef = [['all', 'All'], ['upcoming', 'Upcoming'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
  const f = { tab: tabsDef.some(([k]) => k === ctx.query.tab) ? ctx.query.tab : 'all', q: '', service_id: '', date_from: '', date_to: '', page: 1 };
  const tabsHost = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Filter by status' });
  const listHost = h('div');
  let seq = 0;

  const query = () => {
    const q = { q: f.q, service_id: f.service_id, date_from: f.date_from, date_to: f.date_to, page: f.page };
    if (f.tab === 'upcoming') { q.status = 'active'; q.when = 'upcoming'; }
    else if (f.tab !== 'all') q.status = f.tab;
    return q;
  };
  async function load() {
    const my = ++seq;
    tabsHost.replaceChildren(...tabsDef.map(([k, l]) => h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(f.tab === k), onclick: () => { f.tab = k; f.page = 1; load(); } }, l)));
    listHost.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'skeleton sk-block' })));
    let data;
    try { data = await call('GET', '/api/admin/appointments', { query: query() }); }
    catch (err) { if (my === seq) listHost.replaceChildren(h('div', { class: 'alert alert-error' }, icon('alert', 18), err.message)); return; }
    if (my !== seq) return;
    if (!data.items.length) { listHost.replaceChildren(h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'No appointments found', text: 'Try changing the filters.' }))); return; }
    const pages = Math.max(1, Math.ceil(data.total / data.page_size));
    listHost.replaceChildren(h('div', { class: 'card card-flush' },
      h('div', { class: 'table-wrap' }, appointmentsTable(data.items, { onView: showAppointment, onStatus: (a, s) => changeStatus(a, s, load) })),
      h('div', { class: 'pager' },
        h('span', { class: 'small muted' }, `${plural(data.total, 'appointment')} · page ${data.page} of ${pages}`),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: data.page <= 1, onclick: () => { f.page -= 1; load(); } }, icon('chevron-left', 16), 'Prev'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: data.page >= pages, onclick: () => { f.page += 1; load(); } }, 'Next', icon('chevron-right', 16))))));
  }

  const q = h('input', { class: 'input', type: 'search', placeholder: 'Reference, name or reg. no.', 'aria-label': 'Search appointments' });
  let timer; q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { f.q = q.value; f.page = 1; load(); }, 250); });
  const svc = h('select', { class: 'select', 'aria-label': 'Filter by service', onchange: () => { f.service_id = svc.value; f.page = 1; load(); } },
    h('option', { value: '' }, 'All services'), services.map((s) => h('option', { value: s.id }, s.service_name)));
  const from = h('input', { class: 'input', type: 'date', 'aria-label': 'From date', onchange: () => { f.date_from = from.value; f.page = 1; load(); } });
  const to = h('input', { class: 'input', type: 'date', 'aria-label': 'To date', onchange: () => { f.date_to = to.value; f.page = 1; load(); } });
  load();
  return h('div', { class: 'stack-lg' },
    head('Appointments', 'View every booking, update statuses and cancel on behalf of students.'),
    h('div', null, tabsHost,
      h('div', { class: 'card card-flush' }, h('div', { class: 'filters' },
        h('div', { class: 'field' }, h('label', null, 'Search'), q),
        h('div', { class: 'field' }, h('label', null, 'Service'), svc),
        h('div', { class: 'field' }, h('label', null, 'From'), from),
        h('div', { class: 'field' }, h('label', null, 'To'), to)))),
    listHost);
}

// ================================================================== services
const ICON_CHOICES = [['stethoscope', 'Stethoscope'], ['clipboard-check', 'Clipboard'], ['tooth', 'Dental'], ['eye', 'Eye'], ['flask', 'Laboratory'], ['brain', 'Mind'], ['syringe', 'Syringe'], ['apple', 'Nutrition'], ['heart-pulse', 'Heart']];

function serviceForm(svc, done) {
  const wraps = {};
  const name = h('input', { class: 'input', type: 'text', maxlength: 60, value: svc ? svc.service_name : '' });
  const desc = h('textarea', { class: 'textarea', maxlength: 400, rows: 3 }); desc.value = svc ? svc.description : '';
  const dur = h('input', { class: 'input', type: 'number', min: 5, max: 240, step: 5, value: svc ? svc.duration_minutes : 30 });
  const ic = h('select', { class: 'select', value: svc ? svc.icon : 'stethoscope' }, ICON_CHOICES.map(([v, l]) => h('option', { value: v }, l)));
  wraps.service_name = field({ label: 'Service name', id: 'sv-name', control: name, required: true });
  wraps.description = field({ label: 'Description', id: 'sv-desc', control: desc, required: true, hint: 'Shown to students on the services page.' });
  wraps.duration_minutes = field({ label: 'Appointment duration (minutes)', id: 'sv-dur', control: dur, required: true, hint: 'Slot length. Changing it regenerates future unbooked slots.' });
  wraps.icon = field({ label: 'Icon', id: 'sv-icon', control: ic });
  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, svc ? 'Save changes' : 'Add service');
  const box = h('div', { hidden: true });
  const form = h('form', { class: 'stack', id: 'service-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); box.hidden = true;
    setBusy(save, true, 'Saving…');
    try {
      const body = { service_name: name.value, description: desc.value, duration_minutes: dur.value, icon: ic.value };
      if (svc) await call('PUT', `/api/admin/services/${svc.id}`, { body }); else await call('POST', '/api/admin/services', { body });
      toast(svc ? 'Service updated.' : 'Service added.', 'success');
      done(true);
    } catch (err) {
      save.disabled = false; save.textContent = svc ? 'Save changes' : 'Add service';
      if (!applyFieldErrors(wraps, err.fields)) { box.hidden = false; box.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), err.message)); }
    }
  } }, h('div', { class: 'form-grid cols-2' }, wraps.service_name, wraps.duration_minutes, h('div', { class: 'span-2' }, wraps.description), wraps.icon), box);
  return { form, save };
}

function openServiceModal(svc, reload) {
  const { form, save } = serviceForm(svc, (ok) => { dlg.close(); if (ok) reload(); });
  const cancel = h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => dlg.close() }, 'Cancel');
  save.setAttribute('form', 'service-form');
  const dlg = openModal({ title: svc ? `Edit ${svc.service_name}` : 'Add clinic service', content: form, footer: [cancel, save] });
}

async function services() {
  const host = h('div');
  async function load() {
    const list = await call('GET', '/api/admin/services');
    if (!list.length) { host.replaceChildren(h('div', { class: 'card' }, emptyState({ iconName: 'stethoscope', title: 'No services yet', text: 'Add your first clinic service.' }))); return; }
    host.replaceChildren(h('div', { class: 'card card-flush' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('caption', { class: 'sr-only' }, 'Clinic services'),
      h('thead', null, h('tr', null, ['Service', 'Duration', 'Upcoming bookings', 'Status', 'Actions'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, list.map((s) => h('tr', null,
        h('td', { 'data-label': 'Service' }, h('div', { class: 'row' }, h('span', { class: 'service-icon' }, icon(s.icon, 20)), h('span', { class: 'cell-main' }, h('span', { class: 'strong' }, s.service_name), h('span', { class: 'xs muted' }, s.description.length > 70 ? `${s.description.slice(0, 70)}…` : s.description)))),
        h('td', { 'data-label': 'Duration' }, `${s.duration_minutes} min`),
        h('td', { 'data-label': 'Upcoming bookings' }, String(s.upcoming_count)),
        h('td', { 'data-label': 'Status' }, h('span', { class: `badge badge-${s.is_active ? 'active' : 'inactive'}` }, s.is_active ? 'Active' : 'Inactive')),
        h('td', { class: 'cell-actions' }, h('div', { class: 'actions' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openServiceModal(s, load) }, icon('pencil', 14), 'Edit'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => {
            try { await call('PATCH', `/api/admin/services/${s.id}/active`, { body: { is_active: !s.is_active } }); toast(`${s.service_name} ${s.is_active ? 'deactivated — hidden from students' : 'activated'}.`, 'success'); }
            catch (err) { toast(err.message, 'error'); }
            load();
          } }, s.is_active ? 'Deactivate' : 'Activate'))))))))));
  }
  await load();
  return h('div', { class: 'stack-lg' },
    head('Clinic services', 'Add, edit, activate or deactivate the services students can book.', h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openServiceModal(null, load) }, icon('plus', 18), 'Add service')),
    h('div', { class: 'alert alert-info' }, icon('info', 18), 'Deactivating a service hides it from students and stops new bookings. Existing appointments are kept.'),
    host);
}

// ================================================================== schedule & slots
async function schedule() {
  const settings = await getSettings(true);
  const svcs = await call('GET', '/api/admin/services');
  if (!svcs.length) return h('div', { class: 'stack-lg' }, head('Schedule & slots'), h('div', { class: 'card' }, emptyState({ iconName: 'stethoscope', title: 'Add a service first', text: 'Slots belong to a service.', action: h('a', { class: 'btn btn-primary', href: '#/admin/services' }, 'Go to services') })));
  const st = { service: svcs[0].id, date: settings.today };
  const slotHost = h('div'); const blocksHost = h('div');

  const svcSel = h('select', { class: 'select', 'aria-label': 'Service', onchange: () => { st.service = Number(svcSel.value); loadSlots(); } }, svcs.map((s) => h('option', { value: s.id }, s.service_name + (s.is_active ? '' : ' (inactive)'))));
  const dateIn = h('input', { class: 'input', type: 'date', min: settings.today, value: st.date, 'aria-label': 'Date', onchange: () => { if (dateIn.value) { st.date = dateIn.value; loadSlots(); } } });

  async function loadSlots() {
    slotHost.replaceChildren(h('div', { class: 'skeleton sk-block' }));
    let d; let blocks;
    try { [d, blocks] = await Promise.all([call('GET', '/api/admin/slots', { query: { service_id: st.service, date: st.date } }), call('GET', '/api/admin/blocks')]); }
    catch (err) { slotHost.replaceChildren(h('div', { class: 'alert alert-error' }, icon('alert', 18), err.message)); return; }
    const dayBlock = blocks.find((b) => b.date === st.date && (b.service_id === null || b.service_id === st.service));
    const label = (s) => {
      if (s.availability_status === 'booked') return h('span', { class: 'badge badge-upcoming' }, 'Booked');
      if (s.availability_status === 'blocked') return h('span', { class: 'badge badge-cancelled' }, 'Blocked');
      if (s.public_status === 'closed') return h('span', { class: 'badge badge-inactive' }, 'Closed (past/lead time)');
      return h('span', { class: 'badge badge-confirmed' }, 'Open');
    };
    const rows = d.slots.map((s) => h('tr', null,
      h('td', { 'data-label': 'Time', class: 'nowrap strong' }, fmtRange(s.start_time, s.end_time)),
      h('td', { 'data-label': 'Status' }, label(s)),
      h('td', { 'data-label': 'Booking' }, s.appointment ? h('span', { class: 'cell-main' }, h('span', { class: 'strong small' }, s.appointment.student), h('span', { class: 'xs muted mono' }, s.appointment.reference)) : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'cell-actions' }, h('div', { class: 'actions' },
        s.availability_status === 'booked' ? null : h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => {
          try { await call('PATCH', `/api/admin/slots/${s.id}`, { body: { blocked: s.availability_status !== 'blocked' } }); } catch (err) { toast(err.message, 'error'); }
          loadSlots();
        } }, s.availability_status === 'blocked' ? 'Unblock' : 'Block'),
        s.availability_status === 'booked' ? null : h('button', { class: 'btn btn-danger-outline btn-sm', type: 'button', 'aria-label': `Delete slot ${fmtTime(s.start_time)}`, onclick: async () => {
          try { await call('DELETE', `/api/admin/slots/${s.id}`); toast('Slot deleted.', 'success'); } catch (err) { toast(err.message, 'error'); }
          loadSlots();
        } }, icon('trash', 14))))));
    slotHost.replaceChildren(h('div', { class: 'stack' },
      dayBlock ? h('div', { class: 'alert alert-warn' }, icon('alert', 18), h('div', { class: 'grow' }, `${fmtDate(st.date, { long: true })} is blocked${dayBlock.service_id === null ? ' for the whole clinic' : ' for this service'}: ${dayBlock.reason}.`),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { try { await call('DELETE', `/api/admin/blocks/${dayBlock.id}`); toast('Date unblocked.', 'success'); } catch (err) { toast(err.message, 'error'); } refreshAll(); } }, 'Unblock date')) : null,
      d.slots.length
        ? h('div', { class: 'card card-flush' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
          h('caption', { class: 'sr-only' }, 'Slots'),
          h('thead', null, h('tr', null, ['Time', 'Status', 'Booking', 'Actions'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', null, rows))))
        : h('div', { class: 'card' }, emptyState({ iconName: 'calendar-x', title: 'No slots for this day', text: dayBlock ? 'This date is blocked.' : 'The clinic may be closed, or slots have not been generated. Use “Add custom slot” or adjust operating days in Clinic settings.' }))));
  }

  async function loadBlocks() {
    const blocks = await call('GET', '/api/admin/blocks');
    blocksHost.replaceChildren(blocks.length
      ? h('div', { class: 'stack' }, blocks.map((b) => h('div', { class: 'row between wrap' },
        h('div', null, h('p', { class: 'strong small' }, fmtDate(b.date)), h('p', { class: 'xs muted' }, `${b.reason} · ${b.service_name || 'Whole clinic'}`)),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Remove block on ${b.date}`, onclick: async () => { try { await call('DELETE', `/api/admin/blocks/${b.id}`); toast('Block removed.', 'success'); } catch (err) { toast(err.message, 'error'); } refreshAll(); } }, icon('trash', 14), 'Remove'))))
      : h('p', { class: 'small muted' }, 'No blocked dates.'));
  }
  const refreshAll = () => { loadSlots(); loadBlocks(); };

  function addSlotModal() {
    const wraps = {};
    const date = h('input', { class: 'input', type: 'date', min: settings.today, value: st.date });
    const a = h('input', { class: 'input', type: 'time', value: settings.opening_time });
    const b = h('input', { class: 'input', type: 'time', value: settings.opening_time });
    wraps.date = field({ label: 'Date', id: 'cs-date', control: date, required: true });
    wraps.start_time = field({ label: 'Start time', id: 'cs-a', control: a, required: true });
    wraps.end_time = field({ label: 'End time', id: 'cs-b', control: b, required: true });
    const save = h('button', { class: 'btn btn-primary', type: 'submit', form: 'cs-form' }, 'Add slot');
    const form = h('form', { id: 'cs-form', class: 'stack', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); setBusy(save, true, 'Adding…');
      try { await call('POST', '/api/admin/slots', { body: { service_id: st.service, date: date.value, start_time: a.value, end_time: b.value } }); toast('Slot added.', 'success'); dlg.close(); st.date = date.value; dateIn.value = st.date; loadSlots(); }
      catch (err) { save.disabled = false; save.textContent = 'Add slot'; if (!applyFieldErrors(wraps, err.fields)) toast(err.message, 'error'); }
    } }, h('p', { class: 'muted small' }, `For ${svcs.find((s) => s.id === st.service).service_name}. Custom slots can have any length but must not overlap existing slots.`), h('div', { class: 'form-grid cols-2' }, h('div', { class: 'span-2' }, wraps.date), wraps.start_time, wraps.end_time));
    const dlg = openModal({ title: 'Add custom slot', content: form, footer: [h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => dlg.close() }, 'Cancel'), save] });
  }

  // generate + block forms
  const gWraps = {};
  const gFrom = h('input', { class: 'input', type: 'date', min: settings.today, value: settings.today });
  const gTo = h('input', { class: 'input', type: 'date', min: settings.today });
  gTo.value = (() => { const [y, m, d] = settings.today.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 30)).toISOString().slice(0, 10); })();
  const gSvc = h('select', { class: 'select' }, h('option', { value: '' }, 'All active services'), svcs.filter((s) => s.is_active).map((s) => h('option', { value: s.id }, s.service_name)));
  gWraps.from = field({ label: 'From', id: 'g-from', control: gFrom });
  gWraps.to = field({ label: 'To', id: 'g-to', control: gTo });
  gWraps.service_id = field({ label: 'Service', id: 'g-svc', control: gSvc });
  const gBtn = h('button', { class: 'btn btn-secondary', type: 'submit' }, icon('calendar-plus', 16), 'Generate slots');
  const genForm = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); setBusy(gBtn, true, 'Generating…');
    try { const r = await call('POST', '/api/admin/slots/generate', { body: { from: gFrom.value, to: gTo.value, service_id: gSvc.value || undefined } }); toast(`${plural(r.created, 'slot')} created for ${plural(r.services, 'service')}.`, 'success'); loadSlots(); }
    catch (err) { if (!applyFieldErrors(gWraps, err.fields)) toast(err.message, 'error'); }
    gBtn.disabled = false; gBtn.replaceChildren(icon('calendar-plus', 16), 'Generate slots');
  } }, wraps2(gWraps), gBtn, h('p', { class: 'hint' }, 'Slots are also created automatically when students browse a date. Generating ahead is optional and follows your operating days, hours and lunch break.'));

  const bWraps = {};
  const bDate = h('input', { class: 'input', type: 'date', min: settings.today });
  const bSvc = h('select', { class: 'select' }, h('option', { value: '' }, 'Whole clinic (holiday / closure)'), svcs.map((s) => h('option', { value: s.id }, `Only ${s.service_name}`)));
  const bReason = h('input', { class: 'input', type: 'text', maxlength: 100, placeholder: 'e.g. Good Friday, Staff training' });
  bWraps.date = field({ label: 'Date', id: 'b-date', control: bDate, required: true });
  bWraps.service_id = field({ label: 'Applies to', id: 'b-svc', control: bSvc });
  bWraps.reason = field({ label: 'Reason (shown to students)', id: 'b-reason', control: bReason, required: true });
  const bBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Block date');
  const blockForm = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); setBusy(bBtn, true, 'Saving…');
    try {
      const r = await call('POST', '/api/admin/blocks', { body: { date: bDate.value, service_id: bSvc.value || undefined, reason: bReason.value } });
      toast(r.affected_appointments ? `Date blocked. ${plural(r.affected_appointments, 'existing appointment')} on that day remain — review them under Appointments.` : 'Date blocked.', r.affected_appointments ? 'info' : 'success');
      bDate.value = ''; bReason.value = ''; refreshAll();
    } catch (err) { if (!applyFieldErrors(bWraps, err.fields)) toast(err.message, 'error'); }
    bBtn.disabled = false; bBtn.textContent = 'Block date';
  } }, Object.values(bWraps), bBtn);

  refreshAll();
  return h('div', { class: 'stack-lg' },
    head('Schedule & slots', 'Manage availability for a service and date, generate slots, and block holidays or closures.', h('button', { class: 'btn btn-primary', type: 'button', onclick: addSlotModal }, icon('plus', 18), 'Add custom slot')),
    h('div', { class: 'layout-2' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('div', { class: 'form-grid cols-2' }, h('div', { class: 'field' }, h('label', null, 'Service'), svcSel), h('div', { class: 'field' }, h('label', null, 'Date'), dateIn))),
        slotHost),
      h('aside', { class: 'stack' },
        h('section', { class: 'card stack' }, h('h2', null, 'Block a date'), blockForm),
        h('section', { class: 'card stack' }, h('h2', null, 'Blocked dates'), blocksHost),
        h('section', { class: 'card stack' }, h('h2', null, 'Generate slots'), genForm))));
}
const wraps2 = (w) => Object.values(w);

// ================================================================== students
async function students() {
  const host = h('div');
  let timer;
  async function load(q = '') {
    const list = await call('GET', '/api/admin/students', { query: { q } });
    host.replaceChildren(list.length
      ? h('div', { class: 'card card-flush' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('caption', { class: 'sr-only' }, 'Students'),
        h('thead', null, h('tr', null, ['Student', 'Contact', 'Appointments', 'Active', 'Joined'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, list.map((s) => h('tr', null,
          h('td', { 'data-label': 'Student' }, h('span', { class: 'cell-main' }, h('span', { class: 'strong' }, s.full_name), h('span', { class: 'xs muted' }, s.registration_number))),
          h('td', { 'data-label': 'Contact' }, h('span', { class: 'cell-main' }, h('span', { class: 'small' }, s.email), h('span', { class: 'xs muted' }, s.phone_number))),
          h('td', { 'data-label': 'Appointments' }, `${s.total}${s.cancelled ? ` (${s.cancelled} cancelled)` : ''}`),
          h('td', { 'data-label': 'Active' }, String(s.active)),
          h('td', { 'data-label': 'Joined' }, fmtStampDate(s.created_at))))))))
      : h('div', { class: 'card' }, emptyState({ iconName: 'users', title: q ? 'No matching students' : 'No students yet', text: q ? 'Try a different search.' : 'Students appear here after they set up a profile.' })));
  }
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search name, reg. no. or email', 'aria-label': 'Search students' });
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(search.value.trim()), 250); });
  await load();
  return h('div', { class: 'stack-lg' }, head('Students', 'Student contact information is visible to clinic staff only.', h('div', { class: 'search-box' }, search)), host);
}

// ================================================================== clinic settings
async function settingsSection() {
  const s = await call('GET', '/api/admin/settings');
  const wraps = {};
  const txt = (v, attrs = {}) => h('input', { class: 'input', type: 'text', value: v || '', ...attrs });
  const num = (v, min, max) => h('input', { class: 'input', type: 'number', min, max, value: v });
  const ctl = {
    clinic_name: txt(s.clinic_name, { maxlength: 80 }), location: txt(s.location, { maxlength: 120 }),
    contact_phone: txt(s.contact_phone, { maxlength: 30, type: 'tel' }), contact_email: txt(s.contact_email, { maxlength: 120, type: 'email' }),
    opening_time: h('input', { class: 'input', type: 'time', value: s.opening_time }), closing_time: h('input', { class: 'input', type: 'time', value: s.closing_time }),
    lunch_start: h('input', { class: 'input', type: 'time', value: s.lunch_start }), lunch_end: h('input', { class: 'input', type: 'time', value: s.lunch_end }),
    cancellation_cutoff_hours: num(s.cancellation_cutoff_hours, 0, 168), booking_window_days: num(s.booking_window_days, 1, 180),
    min_lead_minutes: num(s.min_lead_minutes, 0, 1440), max_active_per_student: num(s.max_active_per_student, 1, 20),
    email_domain: txt(s.email_domain, { maxlength: 80, placeholder: 'jooust.ac.ke' }),
    cancellation_policy: h('textarea', { class: 'textarea', rows: 4, maxlength: 600 }),
  };
  ctl.cancellation_policy.value = s.cancellation_policy;
  const F = (key, label, id, opts = {}) => (wraps[key] = field({ label, id, control: ctl[key], ...opts }));
  F('clinic_name', 'Clinic name', 'st-name', { required: true }); F('location', 'Location', 'st-loc');
  F('contact_phone', 'Contact phone', 'st-phone'); F('contact_email', 'Contact email', 'st-email');
  F('opening_time', 'Opening time', 'st-open', { required: true }); F('closing_time', 'Closing time', 'st-close', { required: true });
  F('lunch_start', 'Lunch break starts', 'st-ls', { hint: 'Leave both blank for no break.' }); F('lunch_end', 'Lunch break ends', 'st-le');
  F('cancellation_cutoff_hours', 'Cancellation cut-off (hours before visit)', 'st-cut', { required: true, hint: 'Students cannot cancel closer to the start time than this. 0 = any time before it starts.' });
  F('booking_window_days', 'Booking window (days ahead)', 'st-win', { required: true });
  F('min_lead_minutes', 'Minimum notice to book (minutes)', 'st-lead', { required: true, hint: 'Slots starting sooner than this are closed.' });
  F('max_active_per_student', 'Active appointments per student', 'st-max', { required: true });
  F('email_domain', 'Required student email domain', 'st-dom', { hint: 'Registration accepts only this domain (and subdomains). Leave blank to allow any email.' });
  F('cancellation_policy', 'Cancellation policy text', 'st-pol', { required: true, hint: 'Shown to students when booking and cancelling.' });

  const daySet = new Set(s.operating_days);
  const dayInputs = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ d, el: h('input', { type: 'checkbox', value: d, checked: daySet.has(d) }) }));
  const daysWrap = h('div', { class: 'field' },
    h('span', { class: 'label', id: 'days-l' }, 'Operating days'),
    h('div', { class: 'checks', role: 'group', 'aria-labelledby': 'days-l' }, dayInputs.map(({ d, el }) => h('label', { class: 'check-pill' }, el, h('span', null, WEEKDAYS_LONG[d])))),
    h('span', { class: 'error-text', role: 'alert', hidden: true }));

  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save settings');
  const box = h('div', { hidden: true });
  const form = h('form', { class: 'stack-lg', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); box.hidden = true; setBusy(save, true, 'Saving…');
    const body = { operating_days: dayInputs.filter((x) => x.el.checked).map((x) => x.d) };
    for (const k of Object.keys(ctl)) body[k] = ctl[k].value;
    const dErr = daysWrap.querySelector('.error-text'); dErr.hidden = true;
    try {
      await call('PUT', '/api/admin/settings', { body });
      state.settings = await getSettings(true);
      toast('Clinic settings saved. Unbooked future slots will regenerate on the new schedule.', 'success');
    } catch (err) {
      const f = err.fields || {};
      if (f.operating_days) { dErr.textContent = f.operating_days; dErr.hidden = false; }
      if (!applyFieldErrors(wraps, f) && !f.operating_days) { box.hidden = false; box.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), err.message)); }
    }
    save.disabled = false; save.textContent = 'Save settings';
  } },
  h('section', { class: 'card stack' }, h('h2', null, 'Clinic details'), h('div', { class: 'form-grid cols-2' }, wraps.clinic_name, wraps.location, wraps.contact_phone, wraps.contact_email)),
  h('section', { class: 'card stack' }, h('h2', null, 'Operating hours'), h('div', { class: 'form-grid cols-2' }, wraps.opening_time, wraps.closing_time, wraps.lunch_start, wraps.lunch_end), daysWrap,
    h('div', { class: 'alert alert-warn' }, icon('alert', 18), 'Existing bookings are never moved. Only unbooked future slots are regenerated when hours change.')),
  h('section', { class: 'card stack' }, h('h2', null, 'Booking rules'), h('div', { class: 'form-grid cols-2' }, wraps.cancellation_cutoff_hours, wraps.booking_window_days, wraps.min_lead_minutes, wraps.max_active_per_student, wraps.email_domain), wraps.cancellation_policy),
  box, h('div', null, save));
  return h('div', { class: 'stack-lg' }, head('Clinic settings', 'Operating hours, booking rules and the cancellation policy.'), form);
}
