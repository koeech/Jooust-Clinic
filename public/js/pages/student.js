import {
  h, icon, toast, openModal, confirmDialog, emptyState, skeleton, field, applyFieldErrors, setFieldError, copyText, setBusy,
  fmtDate, fmtTime, fmtRange, fmtStamp, fmtStampDate, statusBadge, monthName, dateParts, plural, WEEKDAYS_SHORT, STATUS_LABEL,
} from '../dom.js';
import { api, auth, getSettings, ApiError } from '../api.js';
import { state, go, rerender } from '../state.js';

const hoursText = (s) => `${fmtTime(s.opening_time)} – ${fmtTime(s.closing_time)}`;
const dayNames = (s) => [1, 2, 3, 4, 5, 6, 0].filter((d) => s.operating_days.includes(d)).map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ');

// ================================================================== student sign-in and account setup
export function onboardingPage() {
  const settings = state.settings || { email_domain: '' };
  let mode = 'login';
  const formHost = h('div');
  const links = h('div', { class: 'row wrap' });
  const title = h('h2');
  const setupHint = h('p', { class: 'muted small', hidden: true }, 'Verify your profile details once to choose a password.');

  function renderForm() {
    title.textContent = mode === 'new' ? 'Create your student account' : mode === 'setup' ? 'Set up your existing account' : 'Student sign in';
    setupHint.hidden = mode !== 'setup';
    const wraps = {};
    const inputs = {
      full_name: h('input', { class: 'input', type: 'text', autocomplete: 'name', maxlength: 100, required: true }),
      registration_number: h('input', { class: 'input', type: 'text', autocomplete: 'username', maxlength: 30, required: true, placeholder: 'e.g. E022-01-1234/2023' }),
      email: h('input', { class: 'input', type: 'email', autocomplete: 'email', maxlength: 120, required: true, placeholder: settings.email_domain ? `you@${settings.email_domain}` : 'you@example.com' }),
      phone_number: h('input', { class: 'input', type: 'tel', autocomplete: 'tel', maxlength: 25, required: true, placeholder: '0712 345 678' }),
      password: h('input', { class: 'input', type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: 12, maxlength: 128, required: true }),
    };
    if (mode === 'new') wraps.full_name = field({ label: 'Full name', id: 'ob-name', control: inputs.full_name, required: true });
    wraps.registration_number = field({ label: 'Registration number', id: 'ob-reg', control: inputs.registration_number, required: true });
    if (mode !== 'login') {
      wraps.email = field({ label: 'Institutional email', id: 'ob-email', control: inputs.email, required: true, hint: settings.email_domain ? `Must end in @${settings.email_domain}` : undefined });
      wraps.phone_number = field({ label: 'Phone number', id: 'ob-phone', control: inputs.phone_number, required: true });
    }
    wraps.password = field({
      label: 'Password', id: 'ob-password', control: inputs.password, required: true,
      hint: mode === 'login' ? undefined : 'Use at least 12 characters.',
    });
    const alertBox = h('div', { hidden: true });
    const submitLabel = mode === 'new' ? 'Create account' : mode === 'setup' ? 'Set password & continue' : 'Sign in';
    const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, submitLabel);
    const form = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      alertBox.hidden = true;
      const body = {};
      for (const k of Object.keys(wraps)) body[k] = inputs[k].value;
      setBusy(submit, true, 'Please wait…');
      try {
        const path = mode === 'new' ? '/api/profile' : mode === 'setup' ? '/api/profile/password' : '/api/student/session';
        const res = await api('POST', path, { body });
        auth.setStudentToken(res.token);
        state.me = res.student;
        toast(mode === 'new' ? `Welcome, ${res.student.full_name.split(' ')[0]}! Your account is ready.` : 'You are signed in.', 'success');
        go('/');
      } catch (err) {
        submit.disabled = false; submit.textContent = submitLabel;
        const had = applyFieldErrors(wraps, err.fields);
        if (!had || err.status !== 422) {
          alertBox.hidden = false;
          alertBox.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), h('div', null, err.message)));
        }
      }
    } },
      Object.values(wraps), alertBox, submit,
      h('p', { class: 'hint' }, 'Your password is stored securely. Medical details are never requested.'));
    formHost.replaceChildren(form);
    const options = mode === 'login'
      ? [['new', 'Create an account'], ['setup', 'Set a password for an existing profile']]
      : [['login', 'Back to sign in'], ...(mode === 'new' ? [['setup', 'Set a password for an existing profile']] : [['new', 'Create a new account']])];
    links.replaceChildren(...options.map(([nextMode, label]) => h('button', {
      class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { mode = nextMode; renderForm(); },
    }, label)));
  }
  renderForm();

  return h('div', { class: 'onboard' },
    h('section', { class: 'card panel-navy' },
      h('p', { class: 'eyebrow' }, settings.clinic_name || 'JOOUST University Clinic'),
      h('h1', null, 'Your campus clinic, one tap away'),
      h('p', { class: 'muted' }, ''),
      h('ul', { class: 'feature-list' },
        h('li', null, icon('stethoscope', 20), h('span', null, 'Browse clinic services and see real-time availability.')),
        h('li', null, icon('calendar-check', 20), h('span', null, 'Pick a date and time that suits your timetable — no queues.')),
        h('li', null, icon('shield', 20), h('span', null, 'Your appointments are private: only you and clinic staff can see them.')),
        h('li', null, icon('clock', 20), h('span', null, `Open ${dayNames(settings.operating_days ? settings : { operating_days: [1, 2, 3, 4, 5] })}, ${settings.opening_time ? hoursText(settings) : ''}.`)))),
    h('section', { class: 'card stack' },
      title,
      setupHint,
      formHost,
      links));
}

// ================================================================== dashboard
export async function dashboardPage() {
  const [dash, settings] = await Promise.all([api('GET', '/api/dashboard'), getSettings()]);
  state.me = dash.student;
  const first = dash.student.full_name.split(' ')[0];
  const c = dash.counts;

  const stat = (iconName, tone, value, label) => h('div', { class: 'card stat' },
    h('div', { class: `stat-icon ${tone}` }, icon(iconName, 20)),
    h('div', { class: 'stat-value' }, String(value)),
    h('div', { class: 'stat-label' }, label));

  const left = [];
  left.push(h('div', { class: 'grid grid-stats', role: 'list', 'aria-label': 'Appointment summary' },
    stat('calendar', '', c.total, 'Total appointments'),
    stat('clock', 'teal', c.upcoming_total, 'Upcoming'),
    stat('check-circle', 'slate', c.completed, 'Completed'),
    stat('calendar-x', 'rose', c.cancelled, 'Cancelled')));

  if (c.total === 0) {
    left.push(h('div', { class: 'card' }, emptyState({
      iconName: 'calendar-plus', title: 'No appointments yet',
      text: 'Book your first clinic appointment in under a minute. Choose a service, pick a time, and you are done.',
      action: h('a', { class: 'btn btn-primary', href: '#/book' }, icon('calendar-plus', 18), 'Book your first appointment'),
    })));
  } else {
    if (dash.next_appointment) {
      const a = dash.next_appointment;
      left.push(h('section', { class: 'card', 'aria-labelledby': 'next-h' },
        h('div', { class: 'card-head' }, h('h2', { id: 'next-h' }, 'Your next appointment'), statusBadge(a.status)),
        h('div', { class: 'row wrap' },
          h('div', { class: 'service-icon' }, icon(a.service.icon, 24)),
          h('div', { class: 'grow' },
            h('p', { class: 'strong' }, a.service.name),
            h('p', { class: 'muted' }, `${fmtDate(a.appointment_date, { long: true })} · ${fmtRange(a.start_time, a.end_time)}`),
            h('p', { class: 'xs muted mono' }, a.reference)),
          h('a', { class: 'btn btn-secondary', href: `#/appointments/${a.reference}` }, 'View details', icon('arrow-right', 16)))));
    }
    left.push(h('section', { class: 'card card-flush', 'aria-labelledby': 'recent-h' },
      h('div', { class: 'card-head' }, h('h2', { id: 'recent-h' }, 'Recently booked'), h('a', { href: '#/appointments', class: 'small strong' }, 'View all')),
      h('div', { class: 'table-wrap' }, appointmentsTable(dash.recent, { compact: true }))));
  }

  const side = h('aside', { class: 'stack' },
    h('section', { class: 'card stack', 'aria-labelledby': 'info-h' },
      h('h2', { id: 'info-h' }, 'Clinic information'),
      h('div', { class: 'row' }, icon('clock', 18), h('div', null, h('p', { class: 'strong small' }, hoursText(settings)), h('p', { class: 'xs muted' }, `${dayNames(settings)}${settings.lunch_start ? ` · closed ${fmtTime(settings.lunch_start)}–${fmtTime(settings.lunch_end)}` : ''}`))),
      settings.location ? h('div', { class: 'row' }, icon('map-pin', 18), h('p', { class: 'small' }, settings.location)) : null,
      settings.contact_phone ? h('div', { class: 'row' }, icon('phone', 18), h('p', { class: 'small' }, settings.contact_phone)) : null,
      settings.contact_email ? h('div', { class: 'row' }, icon('mail', 18), h('p', { class: 'small' }, settings.contact_email)) : null),
    h('section', { class: 'card stack', 'aria-labelledby': 'pol-h' },
      h('h2', { id: 'pol-h' }, 'Cancellation policy'),
      h('p', { class: 'small muted' }, settings.cancellation_policy)));

  return h('div', { class: 'stack-lg' },
    h('section', { class: 'card hero' },
      h('div', null,
        h('p', { class: 'eyebrow' }, 'Student dashboard'),
        h('h1', null, `Welcome back, ${first}`),
        h('p', null, 'Book, manage and track your clinic visits in one place.')),
      h('a', { class: 'btn btn-primary', href: '#/book' }, icon('calendar-plus', 18), 'Book an appointment')),
    h('div', { class: 'layout-2' }, h('div', { class: 'stack-lg' }, left), side));
}

// ================================================================== services
function availabilityLine(svc) {
  if (!svc.next_available) return h('div', { class: 'availability none' }, icon('calendar-x', 16), 'No openings in the next 3 weeks');
  const n = svc.next_available;
  return h('div', { class: 'availability ok' }, icon('calendar-check', 16), `Next available: ${fmtDate(n.date)}, ${fmtTime(n.start_time)}`);
}

function openServiceDetails(svc) {
  const bookBtn = h('a', { class: 'btn btn-primary', href: `#/book?service=${svc.id}` }, icon('calendar-plus', 18), 'Book appointment');
  const dlg = openModal({
    title: svc.service_name,
    content: h('div', { class: 'stack' },
      h('div', { class: 'row' }, h('div', { class: 'service-icon lg' }, icon(svc.icon, 30)),
        h('div', null, h('span', { class: 'chip' }, icon('clock', 14), `${svc.duration_minutes} min per visit`))),
      h('p', null, svc.description),
      availabilityLine(svc),
      h('div', { class: 'alert alert-info' }, icon('info', 18), h('div', { class: 'small' }, 'Please arrive 10 minutes early and bring your student ID. Do not include detailed medical history when booking — share it with the clinician during your visit.'))),
    footer: [h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => dlg.close() }, 'Close'), bookBtn],
  });
  bookBtn.addEventListener('click', () => dlg.close());
}

export async function servicesPage() {
  const services = await api('GET', '/api/services');
  const grid = h('div', { class: 'grid grid-3' });
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search services…', 'aria-label': 'Search clinic services' });
  function renderGrid() {
    const q = search.value.trim().toLowerCase();
    const list = services.filter((s) => !q || s.service_name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
    if (!list.length) { grid.replaceChildren(h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'No matching services', text: 'Try a different search term.' }))); return; }
    grid.replaceChildren(...list.map((s) => h('article', { class: 'card service-card' },
      h('div', { class: 'row' },
        h('div', { class: 'service-icon' }, icon(s.icon, 24)),
        h('div', { class: 'grow' }, h('h3', null, s.service_name), h('span', { class: 'chip' }, icon('clock', 13), `${s.duration_minutes} min`))),
      h('p', { class: 'service-desc' }, s.description),
      availabilityLine(s),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openServiceDetails(s) }, 'Details'),
        h('a', { class: 'btn btn-primary btn-sm', href: `#/book?service=${s.id}` }, 'Book appointment')))));
  }
  search.addEventListener('input', renderGrid);
  renderGrid();
  return h('div', null,
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'Clinic services'), h('p', null, 'Choose a service to see its details and available appointment times.')),
      h('div', { class: 'search-box' }, search)),
    services.length ? grid : h('div', { class: 'card' }, emptyState({ iconName: 'stethoscope', title: 'No services available', text: 'The clinic has not published any services yet. Please check back soon.' })));
}

// ================================================================== booking wizard
const STEPS = ['Service', 'Date', 'Time', 'Details', 'Confirm'];
const QUICK_REASONS = ['Routine check-up', 'Follow-up visit', 'New symptoms', 'Medical form / certificate', 'Advice or counselling'];

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function bookPage(ctx) {
  const settings = await getSettings(true);
  const services = await api('GET', '/api/services');
  const st = {
    step: 1, service: null, month: settings.today.slice(0, 7), date: null, slot: null, slots: null, calendar: null,
    form: { reason: '', notes: '', email: state.me.email, phone_number: state.me.phone_number }, done: null, error: null,
  };
  const view = h('div');
  let poll = null;
  const stopPoll = () => { if (poll) { clearInterval(poll); poll = null; } };
  ctx.onLeave(stopPoll);

  const pick = services.find((s) => String(s.id) === ctx.query.service);
  if (pick) { st.service = pick; st.step = 2; }

  const stepper = () => h('ol', { class: 'stepper', 'aria-label': 'Booking progress' },
    STEPS.map((label, i) => h('li', { class: i + 1 < st.step ? 'done' : i + 1 === st.step ? 'current' : '', 'aria-current': i + 1 === st.step ? 'step' : undefined },
      h('span', { class: 'bar' }), h('span', { class: 'lbl' }, `${i + 1}. ${label}`))));

  function show(node, { focus = true } = {}) {
    stopPoll();
    view.replaceChildren(st.done ? node : h('div', { class: 'stack-lg' }, stepper(), node));
    if (focus) { const hd = view.querySelector('h2'); if (hd) { hd.setAttribute('tabindex', '-1'); hd.focus({ preventScroll: true }); } }
  }
  const nav = (back, next) => h('div', { class: 'row between wrap' }, back || h('span'), next || h('span'));
  const backBtn = (to) => h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { st.error = null; st.step = to; render(); } }, icon('arrow-left', 16), 'Back');

  // ---------------- step 1: service
  function stepService() {
    return h('section', { class: 'card stack', 'aria-labelledby': 's1' },
      h('div', null, h('h2', { id: 's1' }, 'Which service do you need?'), h('p', { class: 'muted small' }, 'Select one to continue.')),
      h('div', { class: 'grid grid-2' }, services.map((s) => h('button', { class: 'pick-card', type: 'button', 'aria-pressed': String(st.service && st.service.id === s.id), onclick: () => { st.service = s; st.date = null; st.slot = null; st.step = 2; render(); } },
        h('span', { class: 'service-icon' }, icon(s.icon, 24)),
        h('span', { class: 'grow' }, h('span', { class: 'strong' }, s.service_name), h('br'), h('span', { class: 'xs muted' }, `${s.duration_minutes} min · ${s.next_available ? `next ${fmtDate(s.next_available.date, { weekday: false })}` : 'no openings soon'}`)),
        icon('chevron-right', 18)))));
  }

  // ---------------- step 2: date
  async function stepDate() {
    const host = h('div', null, h('div', { class: 'skeleton sk-block' }));
    const node = h('section', { class: 'card stack', 'aria-labelledby': 's2' },
      h('div', null, h('h2', { id: 's2' }, 'Choose a date'), h('p', { class: 'muted small' }, `${st.service.service_name} · ${st.service.duration_minutes} min`)),
      host,
      nav(backBtn(1), null));
    show(node);
    async function load() {
      try {
        st.calendar = await api('GET', '/api/availability', { query: { service_id: st.service.id, month: st.month } });
        host.replaceChildren(calendarView());
      } catch (err) { host.replaceChildren(h('div', { class: 'alert alert-error' }, icon('alert', 18), err.message)); }
    }
    function calendarView() {
      const { y, m } = dateParts(`${st.month}-01`);
      const days = st.calendar.days;
      const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
      const offset = (first + 6) % 7; // Monday-first
      const minMonth = settings.today.slice(0, 7);
      const [ty, tm, td] = settings.today.split('-').map(Number);
      const maxMonth = new Date(Date.UTC(ty, tm - 1, td + settings.booking_window_days)).toISOString().slice(0, 7);
      const cells = [];
      for (let i = 0; i < offset; i += 1) cells.push(h('div', { class: 'cal-blank' }));
      for (const d of days) {
        const dayNum = Number(d.date.slice(8));
        let cls = 'off'; let sub = ''; let disabled = true;
        let desc = fmtDate(d.date, { long: true });
        if (d.status === 'available') { cls = 'available'; sub = `${d.available} open`; disabled = false; desc += `, ${plural(d.available, 'slot')} available`; }
        else if (d.status === 'full') { cls = 'full'; sub = 'Full'; desc += ', fully booked'; }
        else if (d.status === 'blocked') { cls = 'blocked'; sub = d.clinic_wide ? 'Closed' : 'N/A'; desc += `, unavailable: ${d.reason || 'closed'}`; }
        else if (d.status === 'closed') desc += ', clinic closed';
        else if (d.status === 'past') desc += ', date has passed';
        else desc += ', too far ahead to book';
        if (d.date === settings.today) cls += ' today';
        if (d.date === st.date) cls += ' selected';
        cells.push(h('button', { class: `cal-day ${cls}`, type: 'button', disabled, 'aria-label': desc, title: d.reason ? `${d.reason}` : undefined, 'aria-pressed': d.date === st.date ? 'true' : 'false',
          onclick: () => { st.date = d.date; st.slot = null; st.step = 3; render(); } },
        h('span', null, String(dayNum)), sub ? h('span', { class: 'sub' }, sub) : null));
      }
      return h('div', { class: 'cal' },
        h('div', { class: 'cal-head' },
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', disabled: st.month <= minMonth, onclick: () => { st.month = shiftMonth(st.month, -1); host.replaceChildren(h('div', { class: 'skeleton sk-block' })); load(); } }, icon('chevron-left', 20)),
          h('div', { class: 'cal-title', 'aria-live': 'polite' }, `${monthName(m)} ${y}`),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next month', disabled: st.month >= maxMonth, onclick: () => { st.month = shiftMonth(st.month, 1); host.replaceChildren(h('div', { class: 'skeleton sk-block' })); load(); } }, icon('chevron-right', 20))),
        h('div', { class: 'cal-grid' }, WEEKDAYS_SHORT.slice(1).concat(WEEKDAYS_SHORT[0]).map((w) => h('div', { class: 'cal-dow', 'aria-hidden': 'true' }, w)), cells),
        h('div', { class: 'legend' },
          h('span', null, h('i', { class: 'l-av' }), 'Available'), h('span', null, h('i', { class: 'l-full' }), 'Fully booked'),
          h('span', null, h('i', { class: 'l-bl' }), 'Holiday / unavailable')),
        h('p', { class: 'hint' }, `Open ${dayNames(settings)}. Bookings can be made up to ${settings.booking_window_days} days ahead.`));
    }
    load();
  }

  // ---------------- step 3: time
  async function stepTime() {
    const host = h('div', null, h('div', { class: 'skeleton sk-block' }));
    const live = h('p', { class: 'xs muted', 'aria-live': 'polite' });
    const continueBtn = h('button', { class: 'btn btn-primary', type: 'button', disabled: true, onclick: () => { st.step = 4; render(); } }, 'Continue', icon('arrow-right', 16));
    const node = h('section', { class: 'card stack', 'aria-labelledby': 's3' },
      h('div', { class: 'row between wrap' },
        h('div', null, h('h2', { id: 's3' }, 'Pick a time'), h('p', { class: 'muted small' }, `${st.service.service_name} · ${fmtDate(st.date, { long: true })}`)),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => refresh(false) }, icon('refresh', 16), 'Refresh')),
      host, live,
      nav(backBtn(2), continueBtn));
    show(node);

    function paint() {
      const d = st.slots;
      if (d.state.status !== 'open' || !d.slots.length) {
        host.replaceChildren(h('div', { class: 'alert alert-warn' }, icon('alert', 18), h('div', null, d.state.status === 'blocked' ? `This date is unavailable${d.state.reason ? ` (${d.state.reason})` : ''}.` : 'No appointment times are available on this date. Please choose another date.')));
        continueBtn.disabled = true; return;
      }
      // Times that have already passed / are inside the notice window are summarised, not listed (keeps phones tidy).
      const shown = d.slots.filter((s) => s.status !== 'closed');
      const hidden = d.slots.length - shown.length;
      host.replaceChildren(h('div', { class: 'stack' },
        h('p', { class: 'small strong' }, `${d.available_count} of ${d.slots.length} times available`),
        hidden ? h('p', { class: 'xs muted' }, `${hidden} earlier ${hidden === 1 ? 'time is' : 'times are'} no longer bookable${d.available_count ? '' : ' today'}.`) : null,
        !shown.length ? h('div', { class: 'alert alert-warn' }, icon('alert', 18), 'No bookable times remain on this date. Please choose another date.') : null,
        h('div', { class: 'slots', role: 'group', 'aria-label': 'Available appointment times' },
          shown.map((s) => {
            const available = s.status === 'available';
            const label = s.status === 'booked' ? 'Booked' : s.status === 'blocked' ? 'Unavailable' : s.status === 'closed' ? 'Booking closed' : 'Available';
            return h('button', { class: `slot${s.status === 'booked' ? ' is-booked' : ''}`, type: 'button', disabled: !available, 'aria-pressed': String(st.slot && st.slot.id === s.id),
              'aria-label': `${fmtRange(s.start_time, s.end_time)}, ${label}`,
              onclick: () => { st.slot = s; paint(); } },
            h('span', { class: 't' }, fmtRange(s.start_time, s.end_time)), h('small', null, label));
          }))));
      continueBtn.disabled = !st.slot;
    }
    async function refresh(silent) {
      try {
        const data = await api('GET', '/api/slots', { query: { service_id: st.service.id, date: st.date } });
        st.slots = data;
        if (st.slot) {
          const now = data.slots.find((s) => s.id === st.slot.id);
          if (!now || now.status !== 'available') { st.slot = null; toast('The time you selected is no longer available. Please choose another.', 'error'); }
        }
        paint();
        live.textContent = `Availability updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
      } catch (err) {
        if (!silent) host.replaceChildren(h('div', { class: 'alert alert-error' }, icon('alert', 18), err.message));
      }
    }
    await refresh(false);
    if (!ctx.isCurrent() || st.step !== 3 || st.done) return;
    poll = setInterval(() => { if (!document.hidden) refresh(true); }, 8000);
  }

  // ---------------- step 4: details
  function stepDetails() {
    const wraps = {};
    const f = st.form;
    const mk = (tag, attrs) => h(tag, { class: tag === 'textarea' ? 'textarea' : 'input', ...attrs });
    const reasonIn = mk('textarea', { rows: 2, maxlength: 200, placeholder: 'e.g. Routine check-up before sports season' });
    reasonIn.value = f.reason;
    const notesIn = mk('textarea', { rows: 3, maxlength: 500, placeholder: 'Anything the clinic should know (optional)' });
    notesIn.value = f.notes;
    const emailIn = mk('input', { type: 'email', autocomplete: 'email', maxlength: 120 }); emailIn.value = f.email;
    const phoneIn = mk('input', { type: 'tel', autocomplete: 'tel', maxlength: 25 }); phoneIn.value = f.phone_number;
    reasonIn.addEventListener('input', () => { f.reason = reasonIn.value; });
    notesIn.addEventListener('input', () => { f.notes = notesIn.value; });
    emailIn.addEventListener('input', () => { f.email = emailIn.value; });
    phoneIn.addEventListener('input', () => { f.phone_number = phoneIn.value; });
    const ro = (v) => h('input', { class: 'input', value: v, readOnly: true, 'aria-readonly': 'true' });

    wraps.full_name = field({ label: 'Student name', id: 'f-name', control: ro(state.me.full_name) });
    wraps.registration_number = field({ label: 'Registration number', id: 'f-reg', control: ro(state.me.registration_number) });
    wraps.email = field({ label: 'Email address', id: 'f-email', control: emailIn, required: true });
    wraps.phone_number = field({ label: 'Phone number', id: 'f-phone', control: phoneIn, required: true });
    wraps.service = field({ label: 'Clinic service', id: 'f-svc', control: ro(st.service.service_name) });
    wraps.when = field({ label: 'Appointment date & time', id: 'f-when', control: ro(`${fmtDate(st.date)} · ${fmtRange(st.slot.start_time, st.slot.end_time)}`) });
    wraps.reason = field({ label: 'Reason for appointment', id: 'f-reason', control: reasonIn, required: true, hint: 'A short purpose only — please do not include detailed medical history.' });
    wraps.additional_notes = field({ label: 'Additional notes (optional)', id: 'f-notes', control: notesIn });
    wraps.reason.classList.add('span-2'); wraps.additional_notes.classList.add('span-2');

    const quick = h('div', { class: 'chips-row' }, QUICK_REASONS.map((r) => h('button', { class: 'quick', type: 'button', onclick: () => { reasonIn.value = r; f.reason = r; setFieldError(wraps.reason, ''); reasonIn.focus(); } }, r)));
    const form = h('form', { class: 'stack', novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      const errs = {};
      if (f.reason.trim().length < 3) errs.reason = 'Briefly state the reason for your visit (at least 3 characters).';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) errs.email = 'Enter a valid email address.';
      if (!/^\+?\d{9,15}$/.test(f.phone_number.replace(/[\s\-().]/g, ''))) errs.phone_number = 'Enter a valid phone number.';
      if (applyFieldErrors(wraps, errs)) return;
      st.step = 5; render();
    } },
      st.error ? h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), st.error) : null,
      h('div', { class: 'form-grid cols-2' }, Object.values(wraps)),
      quick,
      nav(backBtn(3), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Review booking', icon('arrow-right', 16))));
    show(h('section', { class: 'card stack', 'aria-labelledby': 's4' },
      h('div', null, h('h2', { id: 's4' }, 'Your details'), h('p', { class: 'muted small' }, 'We pre-filled what we know. Update your contact details if they have changed.')),
      form));
    st.detailsWraps = wraps;
  }

  // ---------------- step 5: confirm
  function stepConfirm() {
    const f = st.form;
    const errBox = h('div', { hidden: !st.error }, st.error ? h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), st.error) : null);
    const confirm = h('button', { class: 'btn btn-teal', type: 'button' }, icon('check', 18), 'Confirm booking');
    confirm.addEventListener('click', async () => {
      setBusy(confirm, true, 'Booking…');
      try {
        const appt = await api('POST', '/api/appointments', { body: {
          service_id: st.service.id, slot_id: st.slot.id, reason: f.reason, additional_notes: f.notes, email: f.email, phone_number: f.phone_number,
        } });
        try { state.me = await api('GET', '/api/me'); } catch { /* non-critical */ }
        st.done = appt; st.error = null;
        toast('Appointment booked successfully.', 'success');
        render();
      } catch (err) {
        st.error = err.message;
        if (['SLOT_TAKEN', 'SLOT_CLOSED', 'SLOT_BLOCKED', 'DATE_BLOCKED', 'DATE_PAST', 'DATE_TOO_FAR', 'CLINIC_CLOSED'].includes(err.code)) {
          toast(err.message, 'error'); st.slot = null; st.step = 3; render();
        } else if (err.code === 'VALIDATION') {
          st.step = 4; render();
          if (err.fields && st.detailsWraps) applyFieldErrors(st.detailsWraps, err.fields);
        } else {
          confirm.disabled = false; confirm.replaceChildren(icon('check', 18), 'Confirm booking');
          errBox.hidden = false; errBox.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert', 18), err.message));
        }
      }
    });
    show(h('section', { class: 'card stack', 'aria-labelledby': 's5' },
      h('div', null, h('h2', { id: 's5' }, 'Review & confirm'), h('p', { class: 'muted small' }, 'Check your booking summary before confirming.')),
      summaryList({ service: st.service.service_name, date: st.date, start: st.slot.start_time, end: st.slot.end_time, student: state.me, email: f.email, phone: f.phone_number, reason: f.reason, notes: f.notes }),
      h('div', { class: 'alert alert-info' }, icon('info', 18), h('div', { class: 'small' }, settings.cancellation_policy)),
      errBox,
      nav(backBtn(4), confirm)));
  }

  // ---------------- success
  function stepDone() {
    const a = st.done;
    show(h('section', { class: 'card stack', 'aria-labelledby': 's6' },
      h('div', { class: 'stack' },
        h('div', { class: 'success-mark' }, icon('check', 34)),
        h('div', null, h('h2', { id: 's6' }, 'Appointment booked!'), h('p', { class: 'muted' }, 'A clinician will see you at the time below. Keep your reference number handy.')),
        h('div', { class: 'ref-box' }, h('span', { class: 'mono', 'aria-label': 'Reference number' }, a.reference),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => copyText(a.reference) }, icon('copy', 14), 'Copy'))),
      summaryList({ service: a.service.name, date: a.appointment_date, start: a.start_time, end: a.end_time, student: state.me, email: st.form.email, phone: st.form.phone_number, reason: a.reason, notes: a.additional_notes, status: a.status }),
      h('div', { class: 'row wrap' },
        h('a', { class: 'btn btn-primary', href: `#/appointments/${a.reference}` }, 'View appointment'),
        h('a', { class: 'btn btn-secondary', href: '#/' }, 'Back to dashboard'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => go('/book') }, 'Book another'))));
  }

  function render() {
    if (st.done) return stepDone();
    if (st.step === 1) show(stepService());
    else if (st.step === 2) stepDate();
    else if (st.step === 3) stepTime();
    else if (st.step === 4) { if (!st.slot) { st.step = 3; return render(); } stepDetails(); }
    else stepConfirm();
  }
  render();
  return h('div', null,
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Book an appointment'), h('p', null, 'Five quick steps. Your slot is held the moment you confirm.'))),
    view);
}

function summaryList({ service, date, start, end, student, email, phone, reason, notes, status }) {
  const row = (k, v) => h('div', null, h('dt', null, k), h('dd', null, v));
  return h('dl', { class: 'dl' },
    row('Service', service),
    row('Date', fmtDate(date, { long: true })),
    row('Time', fmtRange(start, end)),
    status ? row('Status', statusBadge(status)) : null,
    row('Student', `${student.full_name} (${student.registration_number})`),
    row('Contact', `${email} · ${phone}`),
    row('Reason', reason),
    notes ? row('Notes', notes) : null);
}

// ================================================================== my appointments
function appointmentsTable(list, { compact = false, onCancel } = {}) {
  const rows = list.map((a) => {
    const actions = h('div', { class: 'actions' },
      h('a', { class: 'btn btn-secondary btn-sm', href: `#/appointments/${a.reference}` }, 'View'),
      onCancel && (a.status === 'upcoming' || a.status === 'confirmed')
        ? h('button', { class: 'btn btn-danger-outline btn-sm', type: 'button', disabled: !a.can_cancel, title: a.can_cancel ? 'Cancel this appointment' : a.cancel_blocked_reason || '', onclick: () => onCancel(a) }, 'Cancel')
        : null);
    return h('tr', null,
      h('td', { 'data-label': 'Reference' }, h('a', { class: 'mono strong small', href: `#/appointments/${a.reference}` }, a.reference)),
      h('td', { 'data-label': 'Service' }, h('span', { class: 'strong' }, a.service.name)),
      h('td', { 'data-label': 'Date' }, fmtDate(a.appointment_date)),
      h('td', { 'data-label': 'Time', class: 'nowrap' }, fmtRange(a.start_time, a.end_time)),
      compact ? null : h('td', { 'data-label': 'Booked on' }, fmtStampDate(a.created_at)),
      h('td', { 'data-label': 'Status' }, statusBadge(a.status)),
      compact ? null : h('td', { 'data-label': 'Actions', class: 'cell-actions' }, actions));
  });
  return h('table', { class: 'table' },
    h('caption', { class: 'sr-only' }, 'Appointments'),
    h('thead', null, h('tr', null,
      ['Reference', 'Service', 'Date', 'Time', compact ? null : 'Booked on', 'Status', compact ? null : 'Actions'].filter(Boolean).map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows));
}

export async function cancelFlow(appt, onDone) {
  const settings = await getSettings();
  const reason = h('textarea', { class: 'textarea', rows: 2, maxlength: 200, 'aria-label': 'Reason for cancelling (optional)', placeholder: 'Reason (optional)' });
  const res = await confirmDialog({
    title: 'Cancel this appointment?',
    message: 'The time slot will be released for other students. This cannot be undone.',
    body: h('div', { class: 'stack' },
      h('dl', { class: 'dl' },
        h('div', null, h('dt', null, 'Reference'), h('dd', { class: 'mono' }, appt.reference)),
        h('div', null, h('dt', null, 'Service'), h('dd', null, appt.service.name)),
        h('div', null, h('dt', null, 'When'), h('dd', null, `${fmtDate(appt.appointment_date)} · ${fmtRange(appt.start_time, appt.end_time)}`))),
      reason,
      h('p', { class: 'xs muted' }, settings.cancellation_policy)),
    confirmText: 'Yes, cancel appointment', cancelText: 'Keep appointment', danger: true, getValue: () => reason.value,
  });
  if (!res.ok) return;
  try {
    await api('POST', `/api/appointments/${appt.reference}/cancel`, { body: { reason: res.value } });
    toast(`Appointment ${appt.reference} has been cancelled and the slot released.`, 'success');
    if (onDone) await onDone();
  } catch (err) {
    toast(err.message, 'error');
    if (onDone) await onDone();
  }
}

export async function appointmentsPage(ctx) {
  let all = await api('GET', '/api/appointments');
  let tab = 'all';
  const host = h('div');
  const tabsHost = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Filter appointments' });
  const matches = (a, t) => t === 'all' || (t === 'upcoming' ? ['upcoming', 'confirmed'].includes(a.status) : a.status === t);

  async function reload() { all = await api('GET', '/api/appointments'); paint(); }
  function paint() {
    const tabs = [['all', 'All'], ['upcoming', 'Upcoming'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
    tabsHost.replaceChildren(...tabs.map(([k, label]) => h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(tab === k), onclick: () => { tab = k; paint(); } },
      label, h('span', { class: 'count' }, String(all.filter((a) => matches(a, k)).length)))));
    const list = all.filter((a) => matches(a, tab));
    if (!all.length) {
      host.replaceChildren(h('div', { class: 'card' }, emptyState({ iconName: 'calendar-plus', title: 'You have no appointments yet', text: 'When you book a clinic visit it will appear here.', action: h('a', { class: 'btn btn-primary', href: '#/book' }, icon('calendar-plus', 18), 'Book an appointment') })));
    } else if (!list.length) {
      host.replaceChildren(h('div', { class: 'card' }, emptyState({ iconName: 'list', title: `No ${tab} appointments`, text: 'Try a different filter.' })));
    } else {
      host.replaceChildren(h('div', { class: 'card card-flush' }, h('div', { class: 'table-wrap' }, appointmentsTable(list, { onCancel: (a) => cancelFlow(a, reload) }))));
    }
  }
  paint();
  return h('div', null,
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'My appointments'), h('p', null, 'View details, track status or cancel a booking.')),
      h('a', { class: 'btn btn-primary', href: '#/book' }, icon('calendar-plus', 18), 'Book appointment')),
    tabsHost, host);
}

export async function appointmentDetailPage(ctx) {
  const ref = ctx.params[0];
  let appt;
  try { appt = await api('GET', `/api/appointments/${encodeURIComponent(ref)}`); }
  catch (err) {
    if (err.status === 404) return h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'Appointment not found', text: 'This appointment does not exist or does not belong to your profile.', action: h('a', { class: 'btn btn-primary', href: '#/appointments' }, 'Back to my appointments') }));
    throw err;
  }
  const settings = await getSettings();
  const row = (k, v) => h('div', null, h('dt', null, k), h('dd', null, v));
  const timeline = [
    ['Booked', fmtStamp(appt.created_at), true],
    ['Confirmed by clinic', appt.status === 'confirmed' || appt.status === 'completed' ? 'Confirmed' : 'Awaiting confirmation', appt.status === 'confirmed' || appt.status === 'completed'],
  ];
  if (appt.status === 'completed') timeline.push(['Completed', fmtDate(appt.appointment_date), true]);
  if (appt.status === 'cancelled') timeline.push([`Cancelled${appt.cancelled_by === 'admin' ? ' by clinic' : ''}`, fmtStamp(appt.cancelled_at), true]);

  const content = h('div', { class: 'stack-lg' },
    h('a', { href: '#/appointments', class: 'btn btn-ghost btn-sm' }, icon('arrow-left', 16), 'My appointments'),
    h('div', { class: 'layout-2' },
      h('section', { class: 'card stack', 'aria-labelledby': 'ad-h' },
        h('div', { class: 'row between wrap' },
          h('div', { class: 'row' }, h('div', { class: 'service-icon lg' }, icon(appt.service.icon, 30)),
            h('div', null, h('h1', { id: 'ad-h' }, appt.service.name), h('p', { class: 'mono muted' }, appt.reference))),
          statusBadge(appt.status)),
        h('dl', { class: 'dl' },
          row('Date', fmtDate(appt.appointment_date, { long: true })),
          row('Time', fmtRange(appt.start_time, appt.end_time)),
          row('Reason', appt.reason),
          appt.additional_notes ? row('Notes', appt.additional_notes) : null,
          row('Booked on', fmtStamp(appt.created_at)),
          appt.status === 'cancelled' ? row('Cancelled on', fmtStamp(appt.cancelled_at)) : null,
          appt.status === 'cancelled' && appt.cancellation_reason ? row('Cancellation reason', appt.cancellation_reason) : null),
        appt.status === 'upcoming' || appt.status === 'confirmed'
          ? h('div', { class: 'stack' },
            appt.can_cancel ? null : h('div', { class: 'alert alert-warn' }, icon('info', 18), appt.cancel_blocked_reason),
            h('div', { class: 'row wrap' },
              h('button', { class: 'btn btn-danger-outline', type: 'button', disabled: !appt.can_cancel, onclick: () => cancelFlow(appt, () => rerender()) }, icon('calendar-x', 18), 'Cancel appointment'),
              h('a', { class: 'btn btn-secondary', href: '#/book' }, 'Book another')))
          : appt.status === 'completed'
            ? h('div', { class: 'alert alert-info' }, icon('info', 18), 'This appointment is completed and can no longer be cancelled.')
            : h('div', { class: 'row' }, h('a', { class: 'btn btn-primary', href: `#/book?service=${appt.service.id}` }, 'Book again'))),
      h('aside', { class: 'stack' },
        h('section', { class: 'card stack' }, h('h2', null, 'Progress'),
          h('ol', { class: 'stack' }, timeline.map(([t, sub, done]) => h('li', { class: 'row' },
            h('span', { class: `stat-icon ${done ? 'teal' : ''}` }, icon(done ? 'check' : 'clock', 16)),
            h('span', null, h('span', { class: 'strong small' }, t), h('br'), h('span', { class: 'xs muted' }, sub)))))),
        h('section', { class: 'card stack' }, h('h2', null, 'Cancellation policy'), h('p', { class: 'small muted' }, settings.cancellation_policy)))));
  return content;
}

// ================================================================== profile
export async function profilePage() {
  const me = await api('GET', '/api/me');
  state.me = me;
  const wraps = {};
  const inputs = {
    full_name: h('input', { class: 'input', type: 'text', autocomplete: 'name', maxlength: 100, value: me.full_name }),
    registration_number: h('input', { class: 'input', value: me.registration_number, readOnly: true, 'aria-readonly': 'true' }),
    email: h('input', { class: 'input', type: 'email', autocomplete: 'email', maxlength: 120, value: me.email }),
    phone_number: h('input', { class: 'input', type: 'tel', autocomplete: 'tel', maxlength: 25, value: me.phone_number }),
  };
  wraps.full_name = field({ label: 'Full name', id: 'p-name', control: inputs.full_name, required: true });
  wraps.registration_number = field({ label: 'Registration number', id: 'p-reg', control: inputs.registration_number, hint: 'Registration numbers cannot be changed.' });
  wraps.email = field({ label: 'Institutional email', id: 'p-email', control: inputs.email, required: true });
  wraps.phone_number = field({ label: 'Phone number', id: 'p-phone', control: inputs.phone_number, required: true });
  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save changes');
  const form = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    setBusy(save, true, 'Saving…');
    try {
      state.me = await api('PUT', '/api/me', { body: { full_name: inputs.full_name.value, email: inputs.email.value, phone_number: inputs.phone_number.value } });
      toast('Profile updated.', 'success');
      applyFieldErrors(wraps, {});
    } catch (err) {
      applyFieldErrors(wraps, err.fields);
      if (!err.fields) toast(err.message, 'error');
    }
    save.disabled = false; save.textContent = 'Save changes';
  } }, h('div', { class: 'form-grid cols-2' }, Object.values(wraps)), h('div', null, save));

  const signOut = async () => {
    const res = await confirmDialog({
      title: 'Sign out on this device?',
      message: 'Your appointments will be kept. Sign in again with your registration number and password when you return.',
      confirmText: 'Sign out', danger: true,
    });
    if (!res.ok) return;
    auth.clearStudent(); state.me = null; toast('Signed out on this device.', 'success'); go('/');
  };

  return h('div', { class: 'stack-lg' },
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'My profile'), h('p', null, 'Keep your contact details up to date so the clinic can reach you.'))),
    h('div', { class: 'layout-2' },
      h('section', { class: 'card stack', 'aria-labelledby': 'pf-h' }, h('h2', { id: 'pf-h' }, 'Personal details'), form),
      h('aside', { class: 'stack' },
        h('section', { class: 'card stack' }, h('h2', null, 'Privacy'),
          h('p', { class: 'small muted' }, 'Your appointments are visible only to you and authorised clinic staff. We never ask for medical history when booking.')),
        h('section', { class: 'card stack' }, h('h2', null, 'This device'),
          h('p', { class: 'small muted' }, 'Sign out when you finish using a shared computer.'),
          h('button', { class: 'btn btn-danger-outline', type: 'button', onclick: signOut }, icon('log-out', 18), 'Sign out')))));
}
