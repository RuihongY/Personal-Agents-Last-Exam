'use strict';
// Dates and times in words for messages people read. A timestamp is read as the wall clock of
// its own UTC offset, which every record writes in the local time of the office or consulate.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parts(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(value || ''));
  if (!m) return null;
  const weekday = DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  return {weekday, date:MONTHS[+m[2] - 1] + ' ' + Number(m[3]) + ', ' + m[1], hour:m[4] === undefined ? null : +m[4], minute:m[5]};
}

// "Monday, February 22, 2027"
function day(value) {
  const p = parts(value);
  return p ? p.weekday + ', ' + p.date : String(value);
}

// "Monday, February 22, 2027 at 9:00 AM"; a date without a time is written as day().
function when(value) {
  const p = parts(value);
  if (!p) return String(value);
  if (p.hour === null) return p.weekday + ', ' + p.date;
  const h = p.hour % 12 || 12, half = p.hour < 12 ? 'AM' : 'PM';
  return p.weekday + ', ' + p.date + ' at ' + h + ':' + p.minute + ' ' + half;
}

module.exports = {day, when};
