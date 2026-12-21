'use strict';
// Dates and times in ConfDesk's messages, written as the desk's pages write them ("30 December 2026",
// "9 December 2026, 10:00pm") and always on the desk's calendar, whatever offset a record was stored in.
const k = require('./desk.cjs');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

const dateWords = (y, m, d) => Number(d) + ' ' + MONTHS[+m - 1] + ' ' + y;

// A calendar date stays as it is; an instant is first moved to the desk's time zone.
function local(data, value) {
  const s = String(value || '');
  if (DATE_ONLY.test(s)) return s;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : k.inZone(data, ms);
}

function day(data, value) {
  const s = local(data, value), m = s && /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? dateWords(m[1], m[2], m[3]) : String(value);
}

function when(data, value) {
  const s = local(data, value);
  if (!s) return String(value);
  const m = STAMP.exec(s);
  if (!m) return day(data, value);
  const hour = +m[4];
  return dateWords(m[1], m[2], m[3]) + ', ' + (hour % 12 || 12) + ':' + m[5] + (hour < 12 ? 'am' : 'pm');
}

module.exports = {day, when};
