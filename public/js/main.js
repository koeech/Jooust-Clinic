import { h, icon, toast, skeleton, errorState, emptyState } from './dom.js';
import { api, auth, getSettings, ApiError } from './api.js';
import { state, go, rerender } from './state.js';
import * as S from './pages/student.js';
import * as A from './pages/admin.js';

const app = document.getElementById('app');

const ROUTES = [
  { re: /^\/login$/, key: 'login', title: 'Student sign in', page: S.onboardingPage },
  { re: /^\/$/, key: 'home', title: 'Dashboard', page: S.dashboardPage, needsProfile: true },
  { re: /^\/services$/, key: 'services', title: 'Clinic services', page: S.servicesPage },
  { re: /^\/book$/, key: 'book', title: 'Book an appointment', page: S.bookPage, needsProfile: true },
  { re: /^\/appointments$/, key: 'appointments', title: 'My appointments', page: S.appointmentsPage, needsProfile: true },
  { re: /^\/appointments\/([A-Za-z0-9-]+)$/, key: 'appointments', title: 'Appointment details', page: S.appointmentDetailPage, needsProfile: true },
  { re: /^\/profile$/, key: 'profile', title: 'My profile', page: S.profilePage, needsProfile: true },
];

// ------------------------------------------------------------------ shells
let shell = { kind: null };
let navSeq = 0;
let hasRendered = false;
let leaveFns = [];

function studentShell() {
  const clinic = (state.settings && state.settings.clinic_name) || 'JOOUST University Clinic';
  const signInLink = h('a', { class: 'btn btn-secondary btn-sm', href: '#/login', hidden: !!state.me }, 'Student sign in');
  const links = [
    ['home', '#/', 'Dashboard', 'dashboard'],
    ['services', '#/services', 'Services', 'stethoscope'],
    ['appointments', '#/appointments', 'My appointments', 'list'],
    ['profile', '#/profile', 'Profile', 'user'],
  ];
  const navLinks = {};
  const nav = h('nav', { class: 'nav', 'aria-label': 'Primary' },
    links.map(([key, href, label, ic]) => (navLinks[key] = h('a', { href }, icon(ic, 18), label))),
    (navLinks.book = h('a', { href: '#/book', class: 'nav-cta' }, icon('calendar-plus', 18), 'Book appointment')));
  const tabs = {};
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Primary (mobile)' },
    (tabs.home = h('a', { href: '#/' }, icon('home', 22), 'Home')),
    (tabs.services = h('a', { href: '#/services' }, icon('stethoscope', 22), 'Services')),
    (tabs.book = h('a', { href: '#/book', class: 'tab-book' }, h('span', { class: 'tab-icon' }, icon('plus', 22)), 'Book')),
    (tabs.appointments = h('a', { href: '#/appointments' }, icon('list', 22), 'Visits')),
    (tabs.profile = h('a', { href: '#/profile' }, icon('user', 22), 'Profile')));
  const main = h('main', { id: 'main', class: 'main', tabindex: '-1' });
  const root = h('div', null,
    h('header', { class: 'topbar' }, h('div', { class: 'topbar-inner' },
      h('a', { class: 'brand', href: '#/', 'aria-label': `${clinic} – home` },
        h('img', { src: './logo.svg', alt: '', width: 40, height: 40 }),
        h('span', { class: 'brand-text' }, h('span', { class: 'brand-name' }, 'JOOUST Clinic'), h('span', { class: 'brand-sub' }, 'Student appointment booking'))),
      nav,
      h('div', { class: 'topbar-actions' },
        signInLink,
        h('a', { class: 'staff-link', href: '#/admin' }, icon('lock', 15), 'Admin sign in')))),
    main,
    h('footer', { class: 'footer' },
      h('p', null, `© ${new Date().getFullYear()} ${clinic}. Appointment details are private and visible only to you and clinic staff.`),
      h('p', null, 'For emergencies, do not book online — go to the clinic reception immediately.')),
    tabbar);
  app.replaceChildren(root);
  shell = { kind: 'student', main, navLinks, tabs, signInLink };
}

function adminShell() {
  const clinic = (state.settings && state.settings.clinic_name) || 'JOOUST University Clinic';
  const links = {};
  const nav = h('nav', { class: 'admin-nav', 'aria-label': 'Staff sections' },
    A.ADMIN_SECTIONS.map((s) => (links[s.key] = h('a', { href: `#/admin/${s.key}` }, icon(s.icon, 18), s.label))));
  const main = h('main', { id: 'main', class: 'admin-main', tabindex: '-1' }, h('div', { class: 'admin-inner', id: 'admin-inner' }));
  const root = h('div', { class: 'admin-shell' },
    h('aside', { class: 'admin-side' },
      h('a', { class: 'brand', href: '#/admin', 'aria-label': 'Staff console home' },
        h('img', { src: './logo.svg', alt: '', width: 38, height: 38 }),
        h('span', { class: 'brand-text' }, h('span', { class: 'brand-name' }, 'Staff console'), h('span', { class: 'brand-sub' }, clinic))),
      nav,
      h('div', { class: 'side-foot' },
        h('a', { class: 'btn btn-ghost', href: '#/' }, icon('arrow-left', 16), 'Student portal'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: A.signOut }, icon('log-out', 16), 'Sign out'))),
    main);
  app.replaceChildren(root);
  shell = { kind: 'admin', main, inner: main.firstChild, links };
}

function bareShell() {
  const main = h('main', { id: 'main', class: 'main', tabindex: '-1' });
  app.replaceChildren(main);
  shell = { kind: 'bare', main };
}

function setActive(key) {
  if (shell.kind === 'student') {
    for (const [k, el] of Object.entries(shell.navLinks)) { if (k === key) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
    for (const [k, el] of Object.entries(shell.tabs)) { if (k === key) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
  } else if (shell.kind === 'admin') {
    for (const [k, el] of Object.entries(shell.links)) { if (k === key) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
  }
}

// ------------------------------------------------------------------ router
function parseHash() {
  const raw = location.hash.slice(1) || '/';
  const [pathname, qs] = raw.split('?');
  return { pathname: pathname || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

async function render() {
  const seq = ++navSeq;
  leaveFns.forEach((f) => { try { f(); } catch { /* ignore */ } });
  leaveFns = [];
  const { pathname, query } = parseHash();
  const ctx = { query, params: [], onLeave: (fn) => leaveFns.push(fn), setTitle: (t) => { document.title = `${t} · JOOUST University Clinic`; }, isCurrent: () => seq === navSeq };

  const adminMatch = /^\/admin(?:\/([a-z-]+))?\/?$/.exec(pathname);
  let kind; let container; let work;
  if (adminMatch) {
    const hasToken = !!auth.adminToken();
    kind = hasToken ? 'admin' : 'bare';
    if (shell.kind !== kind) (hasToken ? adminShell : bareShell)();
    const section = adminMatch[1] || 'overview';
    const def = A.ADMIN_SECTIONS.find((s) => s.key === section);
    if (hasToken && !def) { location.replace('#/admin/overview'); return; }
    setActive(section);
    ctx.setTitle(hasToken ? `Staff · ${def.label}` : 'Admin sign in');
    container = hasToken ? shell.inner : shell.main;
    work = () => (hasToken ? A.sectionPage(ctx, section) : A.gatePage(ctx));
  } else {
    const route = ROUTES.map((r) => ({ r, m: r.re.exec(pathname) })).find((x) => x.m);
    if (shell.kind !== 'student') studentShell();
    shell.signInLink.hidden = !!state.me;
    container = shell.main;
    if (!route) {
      setActive(null); ctx.setTitle('Page not found');
      container.replaceChildren(h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'Page not found', text: 'That page does not exist.', action: h('a', { class: 'btn btn-primary', href: '#/' }, 'Go to dashboard') })));
      return;
    }
    if (route.r.key === 'login' && state.me) { location.replace('#/'); return; }
    ctx.params = route.m.slice(1);
    setActive(route.r.key);
    ctx.setTitle(route.r.title);
    work = () => (route.r.needsProfile && !state.me ? S.onboardingPage(ctx) : route.r.page(ctx));
  }

  container.replaceChildren(skeleton());
  container.setAttribute('aria-busy', 'true');
  let node;
  try { node = await work(); }
  catch (err) {
    if (seq !== navSeq) return;
    if (err instanceof ApiError && err.status === 401) return; // handled by the *:lost listeners
    container.removeAttribute('aria-busy');
    container.replaceChildren(errorState(err.message || 'Please try again.', () => render()));
    return;
  }
  if (seq !== navSeq) return;
  container.removeAttribute('aria-busy');
  container.replaceChildren(node);
  if (!ctx.keepScroll) {
    window.scrollTo(0, 0);
    // Move focus to the new page only on in-app navigation; on first load leave it at the top so the skip link works.
    if (hasRendered) shell.main.focus({ preventScroll: true });
  }
  hasRendered = true;
}

window.addEventListener('hashchange', render);
window.addEventListener('student:lost', () => {
  if (!state.me && !auth.studentToken()) return;
  state.me = null; auth.clearStudent();
  toast('Your profile on this device was disconnected. Please set it up again.', 'error');
  rerender();
});
window.addEventListener('admin:lost', () => {
  auth.clearAdmin();
  toast('Staff session expired. Please sign in again.', 'error');
  shell = { kind: null };
  rerender();
});

// ------------------------------------------------------------------ boot
(async function boot() {
  app.replaceChildren(h('div', { class: 'main' }, skeleton()));
  try { state.settings = await getSettings(); } catch { /* shown by page errors */ }
  if (auth.studentToken()) {
    try { state.me = await api('GET', '/api/me'); }
    catch (e) { if (e.status === 401) auth.clearStudent(); }
  }
  render();
})();
