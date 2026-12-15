'use strict';
/**
 * Browser smoke test (optional; needs Playwright:  npm i -D playwright && npx playwright install chromium).
 * Drives the real UI through registration → booking → viewing → cancelling, then the staff console,
 * at desktop and phone sizes, failing on any console error / CSP violation.
 *   SHOTS=./shots npm run test:ui
 */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

let chromium;
try { ({ chromium } = require('playwright')); }
catch { console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium'); process.exit(2); }

const { createApp } = require('../server');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jooust-ui-'));
  const shots = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const app = createApp({ dbPath: path.join(dir, 'ui.db'), adminPasscode: 'ui-passcode', disableRateLimit: true });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const browser = await chromium.launch();
  const problems = [];
  const watch = (page, label) => {
    page.on('console', (m) => {
      if (!['error', 'warning'].includes(m.type())) return;
      if (/status of 4\d\d/.test(m.text())) return; // expected API rejections (validation, 401, 404, 409) are logged by the browser itself
      problems.push(`[${label}] console.${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`[${label}] pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`[${label}] request failed: ${r.url()}`));
  };
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); };
  let step = 0;
  const ok = (msg) => console.log(`  ✓ ${msg}`);
  // Pick a bookable day a couple of days ahead (never today) so time-of-day and the cancellation cut-off can't affect the run.
  const pickDay = async (pg) => {
    const days = pg.locator('.cal-day.available');
    await days.first().waitFor();
    const n = await days.count();
    await days.nth(Math.min(2, n - 1)).click();
  };

  try {
    // ============================================================ desktop student journey
    console.log('\nDesktop: student journey');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage(); watch(page, 'desktop');
    await page.goto(base + '/');
    await page.getByRole('heading', { name: 'Student sign in' }).waitFor();
    await shot(page, '01-student-sign-in'); ok('student sign-in page renders');

    // validation messages
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByRole('heading', { name: 'Create your student account' }).waitFor();
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByText('Enter your full name').waitFor(); ok('client shows server validation errors');

    await page.fill('#ob-name', 'Amina Achieng Otieno');
    await page.fill('#ob-reg', 'E022-01-1234/2023');
    await page.fill('#ob-email', 'amina.otieno@students.jooust.ac.ke');
    await page.fill('#ob-phone', '0712 345 678');
    await page.fill('#ob-password', 'Amina-login-passphrase-2026');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('heading', { name: 'Welcome back, Amina' }).waitFor();
    await page.getByText('No appointments yet').waitFor();
    await shot(page, '02-dashboard-empty'); ok('profile created → dashboard with empty state');

    await page.evaluate(() => localStorage.removeItem('jooust.clinic.student'));
    await page.reload();
    await page.getByRole('heading', { name: 'Student sign in' }).waitFor();
    await page.fill('#ob-reg', 'E022-01-1234/2023');
    await page.fill('#ob-password', 'Amina-login-passphrase-2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: 'Welcome back, Amina' }).waitFor();
    ok('registration number and password sign in');

    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Services' }).click();
    await page.getByRole('heading', { name: 'Clinic services' }).waitFor();
    assert.equal(await page.locator('.service-card').count(), 8);
    await shot(page, '03-services'); ok('8 services listed');
    await page.locator('.service-card').nth(2).getByRole('button', { name: 'Details' }).click();
    await page.getByRole('dialog').getByRole('heading', { name: 'Dental Consultation' }).waitFor();
    await shot(page, '04-service-details');
    await page.keyboard.press('Escape'); ok('service details dialog opens and closes with Esc');

    await page.locator('.service-card').nth(0).getByRole('link', { name: 'Book appointment' }).click();
    await page.getByRole('heading', { name: 'Choose a date' }).waitFor();
    await page.locator('.cal-day.available').first().waitFor();
    await shot(page, '05-calendar');
    assert.ok(await page.locator('.cal-day.off, .cal-day.blocked').count() > 0, 'closed/blocked days are shown differently');
    ok('calendar shows availability, closed and holiday days');
    await pickDay(page);

    await page.getByRole('heading', { name: 'Pick a time' }).waitFor();
    await page.locator('.slot:not([disabled])').first().waitFor();
    const total = await page.locator('.slot').count();
    await page.locator('.slot:not([disabled])').nth(1).click();
    await shot(page, '06-slots');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'Your details' }).waitFor();
    assert.equal(await page.inputValue('#f-name'), 'Amina Achieng Otieno');
    assert.equal(await page.inputValue('#f-email'), 'amina.otieno@students.jooust.ac.ke');
    await page.getByRole('button', { name: 'Review booking' }).click();
    await page.getByText('Briefly state the reason').waitFor();
    await page.getByRole('button', { name: 'Routine check-up' }).click();
    await shot(page, '07-details'); ok(`slot picker (${total} slots) → details pre-filled from profile, reason validated`);
    await page.getByRole('button', { name: 'Review booking' }).click();
    await page.getByRole('heading', { name: 'Review & confirm' }).waitFor();
    await shot(page, '08-confirm');
    await page.getByRole('button', { name: 'Confirm booking' }).click();
    await page.getByRole('heading', { name: 'Appointment booked!' }).waitFor();
    const ref = (await page.locator('.ref-box .mono').innerText()).trim();
    assert.match(ref, /^JOU-\d{8}-[A-Z2-9]{6}$/);
    await shot(page, '09-success'); ok(`booking confirmed with reference ${ref}`);

    // booked slot unavailable
    await page.getByRole('button', { name: 'Book another' }).click();
    await page.getByRole('heading', { name: 'Which service do you need?' }).waitFor();
    await page.locator('.pick-card').first().click();
    await pickDay(page);
    await page.getByRole('heading', { name: 'Pick a time' }).waitFor();
    await page.locator('.slot').first().waitFor();
    assert.equal(await page.locator('.slot.is-booked').count(), 1, 'exactly one slot is shown as booked');
    assert.equal(await page.locator('.slot.is-booked[disabled]').count(), 1, 'the booked slot must be disabled');
    assert.ok((await page.locator('.slot.is-booked').innerText()).includes('Booked'));
    await shot(page, '10-slot-booked'); ok('the booked slot is shown as unavailable');

    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'My appointments' }).click();
    await page.getByRole('heading', { name: 'My appointments' }).waitFor();
    await page.getByRole('link', { name: ref }).first().waitFor();
    await shot(page, '11-my-appointments');
    await page.getByRole('link', { name: 'View' }).first().click();
    await page.getByRole('heading', { name: 'General Consultation' }).waitFor();
    await shot(page, '12-appointment-detail'); ok('appointment details page');

    await page.getByRole('button', { name: 'Cancel appointment' }).click();
    await page.getByRole('dialog').getByRole('heading', { name: 'Cancel this appointment?' }).waitFor();
    await shot(page, '13-cancel-dialog');
    await page.getByRole('button', { name: 'Yes, cancel appointment' }).click();
    await page.locator('.badge-cancelled').first().waitFor();
    await page.getByText('has been cancelled and the slot released').waitFor();
    await shot(page, '14-cancelled'); ok('cancel dialog → status Cancelled → confirmation toast');

    // slot released
    await page.goto(base + '/#/book?service=1');
    await pickDay(page);
    await page.locator('.slot').first().waitFor();
    assert.equal(await page.locator('.slot.is-booked').count(), 0, 'slot must be released again');
    ok('cancelled slot is available again');

    await page.goto(base + '/#/profile');
    await page.getByRole('heading', { name: 'My profile' }).waitFor();
    await shot(page, '15-profile');
    await page.fill('#p-phone', '0722 000 111');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Profile updated.').waitFor(); ok('profile editing works');

    await page.goto(base + '/#/appointments/JOU-00000000-AAAAAA');
    await page.getByText('Appointment not found').waitFor(); ok('unknown / foreign reference shows a not-found state');

    // ============================================================ keyboard / a11y basics
    console.log('\nAccessibility basics');
    await page.goto(base + '/#/');
    await page.reload();
    await page.getByRole('heading', { name: /Welcome back/ }).waitFor();
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement && document.activeElement.className);
    assert.ok(String(focused).includes('skip-link'), 'first Tab stop is the skip link');
    ok('skip link is the first tab stop');
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, textarea')].filter((el) => {
      if (el.type === 'hidden') return false;
      const name = (el.getAttribute('aria-label') || el.textContent || '').trim() || (el.labels && el.labels.length) || el.getAttribute('aria-labelledby') || el.placeholder;
      return !name;
    }).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepEqual(unnamed, [], 'controls without an accessible name');
    ok('every control has an accessible name');

    // ============================================================ mobile
    console.log('\nMobile (390×844)');
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const m = await mctx.newPage(); watch(m, 'mobile');
    await m.goto(base + '/');
    await m.getByRole('heading', { name: 'Student sign in' }).waitFor();
    await m.getByRole('button', { name: 'Create an account' }).click();
    await m.getByRole('heading', { name: 'Create your student account' }).waitFor();
    await shot(m, 'm01-create-account');
    await m.fill('#ob-name', 'Brian Odhiambo'); await m.fill('#ob-reg', 'E022-01-7777/2022');
    await m.fill('#ob-email', 'brian@students.jooust.ac.ke'); await m.fill('#ob-phone', '0733111222');
    await m.fill('#ob-password', 'Brian-login-passphrase-2026');
    await m.getByRole('button', { name: 'Create account' }).click();
    await m.getByRole('heading', { name: 'Welcome back, Brian' }).waitFor();
    assert.ok(await m.locator('.tabbar').isVisible(), 'bottom tab bar visible on phones');
    assert.ok(!(await m.locator('.nav').isVisible()), 'desktop nav hidden on phones');
    await shot(m, 'm02-dashboard');
    await m.locator('.tabbar .tab-book').click();
    await m.locator('.pick-card').first().click();
    await m.locator('.cal-day.available').first().click();
    await m.locator('.slot:not([disabled])').first().click();
    await shot(m, 'm03-booking-slots');
    await m.getByRole('button', { name: 'Continue' }).click();
    await m.fill('#f-reason', 'Sore throat for three days');
    await m.getByRole('button', { name: 'Review booking' }).click();
    await m.getByRole('button', { name: 'Confirm booking' }).click();
    await m.getByRole('heading', { name: 'Appointment booked!' }).waitFor();
    await shot(m, 'm04-success');
    await m.goto(base + '/#/appointments');
    await m.locator('.table tbody tr').first().waitFor();
    await shot(m, 'm05-appointments-cards');
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `horizontal overflow of ${overflow}px on mobile`);
    ok('booking flow works on a phone, no horizontal scroll, tab bar navigation');

    // ============================================================ staff console
    console.log('\nStaff console');
    const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const s = await sctx.newPage(); watch(s, 'staff');
    await s.goto(base + '/#/admin');
    await s.getByRole('heading', { name: 'Admin sign in' }).waitFor();
    await s.fill('#gate-pass', 'wrong-pass');
    await s.getByRole('button', { name: 'Sign in' }).click();
    await s.getByText('Incorrect staff passcode').waitFor();
    await shot(s, 's01-gate'); ok('wrong passcode is refused');
    await s.fill('#gate-pass', 'ui-passcode');
    await s.getByRole('button', { name: 'Sign in' }).click();
    await s.getByRole('heading', { name: 'Overview' }).waitFor();
    await s.getByText('Total appointments').waitFor();
    await shot(s, 's02-overview'); ok('staff sign-in → overview statistics');

    await s.getByRole('link', { name: 'Appointments' }).first().click();
    await s.getByRole('heading', { name: 'Appointments', exact: true }).waitFor();
    await s.locator('.table tbody tr').first().waitFor();
    await shot(s, 's03-appointments');
    const rows = await s.locator('.table tbody tr').count();
    assert.ok(rows >= 1);
    await s.getByRole('button', { name: 'View' }).first().click();
    await s.getByRole('dialog').getByText('Email').waitFor();
    await shot(s, 's04-appointment-modal'); await s.keyboard.press('Escape');
    await s.getByRole('button', { name: 'Confirm' }).first().click();
    await s.getByText(/marked confirmed/).waitFor(); ok('staff can view an appointment and confirm it');
    await s.getByRole('tab', { name: 'Confirmed' }).click();
    await s.locator('.badge-confirmed').first().waitFor();

    await s.getByRole('link', { name: 'Services' }).first().click();
    await s.getByRole('heading', { name: 'Clinic services' }).waitFor();
    await s.getByRole('button', { name: 'Add service' }).click();
    await s.fill('#sv-name', 'Sexual Health Clinic');
    await s.fill('#sv-desc', 'Confidential counselling, testing and family planning services.');
    await s.fill('#sv-dur', '25');
    await s.getByRole('button', { name: 'Add service' }).last().click();
    await s.getByText('Service added.').waitFor();
    await s.getByText('Sexual Health Clinic').first().waitFor();
    await shot(s, 's05-services'); ok('staff can add a service');
    await s.locator('tr', { hasText: 'Sexual Health Clinic' }).getByRole('button', { name: 'Deactivate' }).click();
    await s.locator('tr', { hasText: 'Sexual Health Clinic' }).getByText('Inactive').waitFor(); ok('staff can deactivate a service');

    await s.getByRole('link', { name: 'Schedule & slots' }).click();
    await s.getByRole('heading', { name: 'Schedule & slots' }).waitFor();
    await s.locator('.table tbody tr').first().waitFor();
    await shot(s, 's06-schedule');
    await s.locator('.table tbody tr').first().getByRole('button', { name: 'Block' }).click();
    await s.locator('.badge-cancelled', { hasText: 'Blocked' }).first().waitFor(); ok('staff can block a slot');
    await s.fill('#b-reason', 'Staff meeting');
    const future = await s.evaluate(() => { const d = new Date(Date.now() + 10 * 864e5); return d.toISOString().slice(0, 10); });
    await s.fill('#b-date', future);
    await s.getByRole('button', { name: 'Block date' }).click();
    await s.getByText('Staff meeting').first().waitFor(); ok('staff can block a date');

    await s.getByRole('link', { name: 'Students' }).click();
    await s.getByRole('heading', { name: 'Students' }).waitFor();
    await s.getByText('Amina Achieng Otieno').waitFor();
    await shot(s, 's07-students');
    await s.getByRole('link', { name: 'Clinic settings' }).click();
    await s.getByRole('heading', { name: 'Clinic settings' }).waitFor();
    await shot(s, 's08-settings');
    await s.fill('#st-cut', '4');
    await s.getByRole('button', { name: 'Save settings' }).click();
    await s.getByText('Clinic settings saved').waitFor(); ok('staff can change operating rules');
    await s.fill('#st-close', '07:00');
    await s.getByRole('button', { name: 'Save settings' }).click();
    await s.getByText('Closing time must be after opening time.').waitFor(); ok('settings validation shown inline');
    await s.getByRole('button', { name: 'Sign out' }).click();
    await s.getByRole('heading', { name: 'Admin sign in' }).waitFor(); ok('staff sign-out');

    // a student session cannot reach the staff console
    const p2 = await ctx.newPage(); watch(p2, 'student-vs-staff');
    await p2.goto(base + '/#/admin/appointments');
    await p2.getByRole('heading', { name: 'Admin sign in' }).waitFor(); ok('student session does not unlock the staff console');

    // staff on a phone
    const sm = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(); watch(sm, 'staff-mobile');
    await sm.goto(base + '/#/admin'); await sm.fill('#gate-pass', 'ui-passcode'); await sm.getByRole('button', { name: 'Sign in' }).click();
    await sm.getByRole('heading', { name: 'Overview' }).waitFor(); await shot(sm, 'sm01-overview');
    const o2 = await sm.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(o2 <= 1, `staff console overflows by ${o2}px on mobile`); ok('staff console usable on a phone');
  } catch (err) {
    console.error('\n✗ UI test failed:', err.message.split('\n').slice(0, 12).join('\n'));
    problems.push('test failure');
    if (shots) console.error(`  screenshots: ${shots}`);
    process.exitCode = 1;
  }

  await browser.close(); await app.close(); fs.rmSync(dir, { recursive: true, force: true });
  const unique = [...new Set(problems)];
  if (unique.length) { console.error('\nBrowser problems:\n' + unique.map((p) => ' - ' + p).join('\n')); process.exitCode = 1; }
  else console.log('\nNo console errors, CSP violations or failed requests.');
  console.log(process.exitCode ? '\nUI test FAILED' : '\nUI test passed');
})();
