// Pure helpers of the PaleAir web pages: dates, times, money and small input
// rules. They touch no DOM and no network, so tests/gui-format.test.cjs checks
// them directly in Node.

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Times are shown as the airport's local time carried in the ISO string, never
// converted to the browser's time zone.
export function parts(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(iso));
  if (!m) throw new RangeError('Not a date: ' + iso);
  return { y: +m[1], mo: +m[2], d: +m[3], h: m[4] === undefined ? null : +m[4], mi: m[5] === undefined ? null : +m[5] };
}
export const weekday = (date) => { const p = parts(date); return new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay(); };
export const fmtTime = (iso) => { const p = parts(iso); if (p.h === null) throw new RangeError('Not a time: ' + iso); const h = p.h % 12 || 12; return h + ':' + String(p.mi).padStart(2, '0') + (p.h < 12 ? ' AM' : ' PM'); };
export const fmtDateShort = (date) => { const p = parts(date); return DAYS[weekday(date)].slice(0, 3) + ', ' + MONTHS[p.mo - 1] + ' ' + p.d; };
export const fmtDateLong = (date) => { const p = parts(date); return DAYS[weekday(date)] + ', ' + MONTHS_LONG[p.mo - 1] + ' ' + p.d + ', ' + p.y; };
export const fmtDuration = (min) => Math.floor(min / 60) + 'h ' + String(min % 60).padStart(2, '0') + 'm';
// Amounts are integer cents; a negative amount (a credit) reads "−$12.00".
export const money = (cents) => (cents < 0 ? '−' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dayOf = (iso) => String(iso).slice(0, 10);
export const addDays = (date, n) => { const p = parts(date); return new Date(Date.UTC(p.y, p.mo - 1, p.d + n)).toISOString().slice(0, 10); };
// A calendar date that exists (2027-02-30 and 2027-13-01 do not).
export const realDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && addDays(s, 0) === s;
export const fmtWhen = (iso) => fmtDateShort(dayOf(iso)) + ' at ' + fmtTime(iso);
export const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
export const fmtDateYear = (iso) => fmtDateShort(dayOf(iso)) + ', ' + parts(iso).y;
// PaleAir's error messages are written for the Agent: they name records by ID
// and give dates and times in ISO form. Pages show them to a person with those
// in words: a flight listing as its number and day, a date or time as on the
// rest of the page, and the ID of an offer, travel credit, price preview,
// flight segment, service, traveler, receipt or trip as "this offer" and so on.
const RECORD = { offer: 'offer', 'travel credit': 'travel credit', preview: 'price preview', segment: 'flight', service: 'service', traveler: 'traveler', receipt: 'receipt', trip: 'trip' };
const RECORD_ID = '[A-Za-z0-9](?:[A-Za-z0-9_:/-]|\\.(?=[A-Za-z0-9]))*';
const RECORD_RE = new RegExp('\\b(Offer|offer|Travel credit|travel credit|Preview|preview|Segment|segment|Service|service|Traveler|traveler|Receipt|receipt|Trip) (?=\\S*[0-9_/-])' + RECORD_ID, 'g');
export function plainMessage(text) {
  return String(text)
    .replace(/ \(tc-\d+(?:, tc-\d+)*\)/g, '')
    .replace(new RegExp('\\bSegment ' + RECORD_ID + ' is not an active flight of this trip', 'g'), 'This flight is no longer on this trip')
    .replace(/\bThe ticket of trv-\d+/g, 'This traveler\'s ticket')
    .replace(RECORD_RE, (_, w) => (w[0] === w[0].toUpperCase() ? 'This ' : 'this ') + RECORD[w.toLowerCase()])
    .replace(/\b([A-Z0-9]{2}\d{1,4})-(\d{4}-\d{2}-\d{2})\b/g, (_, n, d) => n + ' on ' + fmtDateShort(d))
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?/g, (iso) => fmtWhen(iso))
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => fmtDateShort(d));
}
// A birth date or other calendar date without a weekday: "Mar 3, 1990".
export const fmtBirth = (date) => { const p = parts(date); return MONTHS[p.mo - 1] + ' ' + p.d + ', ' + p.y; };
// How many characters a name correction changes, counted as PaleAir counts
// them (edit distance on the upper-cased "first last").
export function nameChange(before, after) {
  const a = before.toUpperCase(), b = after.toUpperCase();
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
// A moment as local time in an IANA time zone, with that moment's own offset,
// so a check-in window that crosses a daylight-saving change still reads right.
export function zonedIso(ms, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const off = Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000);
  const a = Math.abs(off);
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + (off < 0 ? '-' : '+') + String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0');
}
// A local time moved by some minutes, keeping its UTC offset (used when the
// place's time zone is not known).
export function shiftIso(iso, minutes) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2})?([+-])(\d{2}):(\d{2})$/.exec(String(iso));
  if (!m) throw new RangeError('Not a local time with an offset: ' + iso);
  const offset = (m[2] === '-' ? -1 : 1) * (+m[3] * 60 + +m[4]);
  const local = new Date(Date.parse(m[1] + ':00Z') + minutes * 60000).toISOString().slice(0, 19);
  return local + m[2] + m[3] + ':' + m[4];
}

// "Mon, Feb 22 – Fri, Feb 26, 2027" from a trip's first departure of each
// slice; both years are named when the trip crosses New Year.
export function tripDates(t) {
  const days = t.slices.map((s) => s.segments[0]?.departs_at).filter(Boolean).map(dayOf);
  if (!days.length) return '';
  const a = days[0], b = days[days.length - 1], ya = parts(a).y, yb = parts(b).y;
  if (a === b) return fmtDateShort(a) + ', ' + ya;
  return fmtDateShort(a) + (ya !== yb ? ', ' + ya : '') + ' – ' + fmtDateShort(b) + ', ' + yb;
}

// Same arithmetic as PaleAir's bag fee (src/pricing.cjs bagFee): each bag beyond
// those the fare includes costs the next step of the fee list; the last step repeats.
export function bagFee(settings, count) {
  let fee = 0;
  for (let i = settings.checked_included; i < count; i++) fee += settings.checked_fee_cents[Math.min(i - settings.checked_included, settings.checked_fee_cents.length - 1)];
  return fee;
}

// Confirmation numbers are six letters and digits, and people often type them in
// lower case; anything else (a trip_id such as "trip-T8VV42") is used as given.
export function tripLookup(value) {
  const v = String(value ?? '').trim();
  return /^[a-z0-9]{6}$/i.test(v) ? v.toUpperCase() : v;
}

// The travelers count in a page address: a whole number from 1 to 6, or null.
// A missing value means 1.
export function travelersParam(value) {
  if (value == null || value === '') return 1;
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 && n <= 6 ? n : null;
}

// Decode a route segment; a malformed escape is kept as typed.
export const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
