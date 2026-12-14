'use strict';
/**
 * Clinic clock. All appointment dates/times are stored as plain wall-clock strings
 * ("YYYY-MM-DD", "HH:MM") in East Africa Time (UTC+3, no DST), which is the
 * clinic's local time at JOOUST (Bondo, Kenya). Using one fixed zone keeps the
 * server's behaviour identical wherever it is hosted.
 */
const EAT_MS = 3 * 3600 * 1000;
let frozen = null; // test hook: a "naive" EAT timestamp (ms)

const pad = (n) => String(n).padStart(2, '0');

/** Milliseconds as if the UTC fields were the EAT wall-clock. */
function nowNaive() {
  return frozen !== null ? frozen : Date.now() + EAT_MS;
}
function toNaive(date, time = '00:00') {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi);
}
function today() {
  return new Date(nowNaive()).toISOString().slice(0, 10);
}
function nowTime() {
  const d = new Date(nowNaive());
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
function addDays(date, n) {
  return new Date(toNaive(date) + n * 86400000).toISOString().slice(0, 10);
}
/** 0 = Sunday ... 6 = Saturday */
function weekday(date) {
  return new Date(toNaive(date)).getUTCDay();
}
function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return new Date(toNaive(s)).toISOString().slice(0, 10) === s;
}
function isValidTime(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
function toMinutes(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function fromMinutes(min) {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}
function minutesFromNow(date, time) {
  return (toNaive(date, time) - nowNaive()) / 60000;
}
function hoursUntil(date, time) {
  return minutesFromNow(date, time) / 60;
}
function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const first = `${y}-${pad(m)}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { first, last };
}
function isoNow() {
  return new Date(frozen !== null ? frozen - EAT_MS : Date.now()).toISOString();
}

// ---- test hooks (never used by the server itself) ----
function freeze(date, time = '08:00') {
  frozen = toNaive(date, time);
}
function unfreeze() {
  frozen = null;
}

module.exports = {
  today, nowTime, addDays, weekday, isValidDate, isValidTime, toMinutes, fromMinutes,
  minutesFromNow, hoursUntil, monthRange, isoNow, toNaive, freeze, unfreeze,
};
