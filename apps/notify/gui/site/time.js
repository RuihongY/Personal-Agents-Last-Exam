// Dates and times on the phone's clock. Every time on a page is shown in the device time zone
// (notify.focus.get), never the browser's, and "today" is the phone's current date.
let zone = 'UTC';
export const setZone = z => { zone = z || 'UTC'; };
export const zoneName = () => {
  try { return new Intl.DateTimeFormat('en-US', {timeZone:zone, timeZoneName:'longGeneric'}).formatToParts(new Date()).find(p => p.type === 'timeZoneName').value; }
  catch { return zone; }
};
const fmt = options => new Intl.DateTimeFormat('en-US', {timeZone:zone, ...options});
const fields = iso => Object.fromEntries(fmt({year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'})
  .formatToParts(new Date(iso)).map(p => [p.type, p.value]));

export const dayKey = iso => { const p = fields(iso); return p.year + '-' + p.month + '-' + p.day; };
export const clockInput = iso => { const p = fields(iso); return p.hour + ':' + p.minute; };
export const time = iso => fmt({hour:'numeric', minute:'2-digit'}).format(new Date(iso));
export const clockFace = iso => fmt({hour:'numeric', minute:'2-digit'}).format(new Date(iso)).replace(/\s?[AP]M$/, '');
export const longDay = iso => fmt({weekday:'long', month:'long', day:'numeric'}).format(new Date(iso));
export const fullDay = iso => fmt({weekday:'long', month:'long', day:'numeric', year:'numeric'}).format(new Date(iso));
export const shortDay = iso => fmt({month:'short', day:'numeric'}).format(new Date(iso));
export const monthName = iso => fmt({month:'long', year:'numeric'}).format(new Date(iso));

const noon = key => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10), 12);
export const daysBetween = (fromKey, toKey) => Math.round((noon(toKey) - noon(fromKey)) / 86400000);
export const addDays = (key, n) => new Date(noon(key) + n * 86400000).toISOString().slice(0, 10);

// "Today", "Tomorrow", "Yesterday", or the weekday and date; the year only when it is not this year.
export function dayHeading(iso, nowIso) {
  const d = daysBetween(dayKey(nowIso), dayKey(iso));
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  return dayKey(iso).slice(0, 4) === dayKey(nowIso).slice(0, 4) ? longDay(iso) : fullDay(iso);
}

// When a notification arrived, the way a phone writes it: "now", "12m ago", "3h ago", "Yesterday", "Dec 22".
export function ago(iso, nowIso) {
  const minutes = Math.floor((Date.parse(nowIso) - Date.parse(iso)) / 60000), d = daysBetween(dayKey(iso), dayKey(nowIso));
  if (minutes < 1) return 'now';
  if (minutes < 60) return minutes + 'm ago';
  if (d === 0) return Math.floor(minutes / 60) + 'h ago';
  if (d === 1) return 'Yesterday, ' + time(iso);
  if (d < 7) return fmt({weekday:'short'}).format(new Date(iso)) + ' ' + time(iso);
  return dayKey(iso).slice(0, 4) === dayKey(nowIso).slice(0, 4) ? shortDay(iso) : fmt({month:'short', day:'numeric', year:'numeric'}).format(new Date(iso));
}

// A date and a time typed on the page are the phone's wall clock; this writes them as an instant
// with the device zone's offset at that moment ("2027-01-05T09:00:00-08:00").
// A time the phone's clock skips when it moves forward (02:30 on that morning) does not exist: the
// result is null, so the page can say so instead of scheduling another time.
export function fromWallClock(dateKey, hhmm) {
  const wall = Date.UTC(+dateKey.slice(0, 4), +dateKey.slice(5, 7) - 1, +dateKey.slice(8, 10), +hhmm.slice(0, 2), +hhmm.slice(3, 5));
  const offsetAt = t => { const p = fields(new Date(t).toISOString());
    return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(t / 60000) * 60000) / 60000; };
  let offset = offsetAt(wall); offset = offsetAt(wall - offset * 60000);
  const sign = offset < 0 ? '-' : '+', abs = Math.abs(offset);
  const iso = dateKey + 'T' + hhmm + ':00' + sign + String(Math.floor(abs / 60)).padStart(2, '0') + ':' + String(abs % 60).padStart(2, '0');
  return dayKey(iso) === dateKey && clockInput(iso) === hhmm ? iso : null;
}

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], NAMES = {mon:'Mon', tue:'Tue', wed:'Wed', thu:'Thu', fri:'Fri', sat:'Sat', sun:'Sun'};
export function daysInWords(days) {
  const set = WEEK.filter(d => days.includes(d));
  if (set.length === 7) return 'Every day';
  if (set.join() === 'mon,tue,wed,thu,fri') return 'Weekdays';
  if (set.join() === 'sat,sun') return 'Weekends';
  return set.map(d => NAMES[d]).join(', ');
}
export function clockWords(hhmm) {
  const h = +hhmm.slice(0, 2), m = hhmm.slice(3, 5);
  return (h % 12 || 12) + ':' + m + ' ' + (h < 12 ? 'AM' : 'PM');
}
