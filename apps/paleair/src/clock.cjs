'use strict';
// Simulated-time helpers. Every business "now" comes from ctx.virtual_now or
// an event's `at`; Date.now() is never used for business time.
const { fail } = require('./domain-utils.cjs');

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const formatters = new Map();
function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    try {
      formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
      }));
    } catch {
      fail('invalid_seed', 'Unknown time zone ' + timeZone + '.');
    }
  }
  return formatters.get(timeZone);
}

function validTimeZone(timeZone) {
  try { formatter(timeZone); return true; } catch { return false; }
}

// Wall-clock fields of an instant in a zone.
function parts(ms, timeZone) {
  const out = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) out[p.type] = p.value;
  return {
    year: +out.year, month: +out.month, day: +out.day,
    hour: +out.hour, minute: +out.minute, second: +out.second, weekday: out.weekday,
  };
}

// Offset of a zone at an instant, in minutes east of UTC.
function offsetMinutes(ms, timeZone) {
  const p = parts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / MINUTE);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

function offsetText(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60);
}

// ISO 8601 with the zone's offset at that instant, for example
// 2027-02-22T16:40:00-07:00.
function localIso(ms, timeZone) {
  const p = parts(ms, timeZone);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day) + 'T' + pad(p.hour) + ':' + pad(p.minute) + ':' +
    pad(p.second) + offsetText(offsetMinutes(ms, timeZone));
}

function localDate(ms, timeZone) {
  const p = parts(ms, timeZone);
  return p.year + '-' + pad(p.month) + '-' + pad(p.day);
}

// Instant of a local wall-clock time in a zone. A time that occurs twice (the
// hour repeated when clocks fall back) resolves to its first occurrence. A time
// that does not occur (skipped when clocks spring forward) moves forward by the
// gap: 02:30 on a night that jumps from 02:00 to 03:00 becomes 03:30.
function zonedToUtc(date, time, timeZone) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Offsets in force a day either side; a zone changes offset at most once in that span.
  const before = offsetMinutes(wall - DAY, timeZone);
  const after = offsetMinutes(wall + DAY, timeZone);
  const candidates = [...new Set([before, after])]
    .map((o) => wall - o * MINUTE)
    .filter((ms) => wall - ms === offsetMinutes(ms, timeZone) * MINUTE);
  if (candidates.length) return Math.min(...candidates);
  return wall - before * MINUTE;
}

function parse(value, label = 'time') {
  const ms = Date.parse(value);
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(ms)) {
    fail('invalid_arguments', 'Invalid ' + label + ': an ISO time with a UTC offset is required.');
  }
  return ms;
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  const ms = Date.parse(date + 'T00:00:00Z') + days * DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

function weekday(date) {
  // 1 = Monday ... 7 = Sunday
  const d = new Date(Date.parse(date + 'T00:00:00Z')).getUTCDay();
  return d === 0 ? 7 : d;
}

const utcIso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

// Half-open interval check: [start, end).
const within = (now, start, end) => now >= start && now < end;

module.exports = {
  MINUTE, HOUR, DAY, validTimeZone, parts, offsetMinutes, localIso, localDate, zonedToUtc,
  parse, isDate, addDays, weekday, utcIso, within,
};
