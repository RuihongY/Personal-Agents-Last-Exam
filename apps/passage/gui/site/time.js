// Words for the dates and times on Passage's pages. Every one is the office's: a calendar date the office
// recorded (signed on, valid until, due on) is shown as that date, and a moment (submitted at, signed at) is
// shown on the office's clock, whatever offset the timestamp is written with and wherever the browser is.
let zone = 'UTC';
export function setZone(timezone) { zone = timezone; }

// A calendar date, "2027-02-15": no clock and no zone are involved.
const dated = (key, options) => new Intl.DateTimeFormat('en-US', {timeZone:'UTC', ...options}).format(new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10))));
export const day = key => dated(key, {weekday:'long', month:'long', day:'numeric', year:'numeric'});
export const shortDay = key => dated(key, {month:'short', day:'numeric', year:'numeric'});

// A moment, "2027-02-16T01:00:00Z" or "2027-02-15T19:00:00-06:00": the same instant reads the same.
const timed = (iso, options) => new Intl.DateTimeFormat('en-US', {timeZone:zone, ...options}).format(new Date(iso)).replace(/ /g, ' ');
export const dayOf = iso => timed(iso, {month:'short', day:'numeric', year:'numeric'});
export const when = iso => dayOf(iso) + ', ' + timed(iso, {hour:'numeric', minute:'2-digit'});

export function zoneName(timezone = zone) {
  try { return new Intl.DateTimeFormat('en-US', {timeZone:timezone, timeZoneName:'longGeneric'}).formatToParts(new Date()).find(p => p.type === 'timeZoneName').value; }
  catch { return timezone; }
}
