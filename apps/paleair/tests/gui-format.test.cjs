'use strict';
// The web pages' pure helpers (gui/format.mjs): local times, dates across
// month, year and leap-day boundaries, money signs and sizes, bag fees against
// PaleAir's own pricing, and the rules for hand-typed confirmation numbers and
// travelers counts.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pricing = require('../src/pricing.cjs');
const SEED = require('../fixtures/minimal.json');

let f;
test.before(async () => { f = await import(pathToFileURL(path.join(__dirname, '../gui/format.mjs')).href); });

test('times stay in the airport local time of the ISO string', () => {
  assert.equal(f.fmtTime('2027-02-22T00:05:00-07:00'), '12:05 AM');
  assert.equal(f.fmtTime('2027-02-22T11:59:00+00:00'), '11:59 AM');
  assert.equal(f.fmtTime('2027-02-22T12:00:00-08:00'), '12:00 PM');
  assert.equal(f.fmtTime('2027-02-22T23:59:00+05:45'), '11:59 PM');
  // A date alone has no time to show; the helper refuses it instead of printing "12:null AM".
  assert.throws(() => f.fmtTime('2027-02-22'), RangeError);
  // The offset never shifts the shown time or day (no browser time-zone conversion).
  assert.equal(f.fmtWhen('2027-02-22T23:30:00+14:00'), 'Mon, Feb 22 at 11:30 PM');
  assert.equal(f.fmtWhen('2027-02-22T00:30:00-12:00'), 'Mon, Feb 22 at 12:30 AM');
});

test('dates across month, year and leap-day boundaries', () => {
  assert.equal(f.fmtDateShort('2027-02-28'), 'Sun, Feb 28');
  assert.equal(f.addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(f.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(f.fmtDateLong('2028-02-29'), 'Tuesday, February 29, 2028');
  assert.equal(f.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(f.addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(f.dayDiff('2026-12-31', '2027-01-02'), 2);
  assert.equal(f.dayDiff('2027-03-01', '2027-02-28'), -1);
  assert.equal(f.fmtDateYear('2027-02-15T08:00:00-07:00'), 'Mon, Feb 15, 2027');
  assert.throws(() => f.parts('not a date'), RangeError);
  assert.throws(() => f.parts(undefined), RangeError);
});

test('check-in window times move a local time and keep its offset, across days and years', () => {
  assert.equal(f.shiftIso('2027-02-16T07:10:00-07:00', -24 * 60), '2027-02-15T07:10:00-07:00');
  assert.equal(f.shiftIso('2027-02-16T07:10:00-07:00', -45), '2027-02-16T06:25:00-07:00');
  assert.equal(f.shiftIso('2027-02-16T00:20:00+05:45', -45), '2027-02-15T23:35:00+05:45');
  assert.equal(f.shiftIso('2027-01-01T00:30-08:00', -24 * 60), '2026-12-31T00:30:00-08:00');
  assert.equal(f.shiftIso('2028-03-01T06:00:00+00:00', -24 * 60), '2028-02-29T06:00:00+00:00');
  assert.equal(f.fmtWhen(f.shiftIso('2027-02-16T07:10:00-07:00', -45)), 'Tue, Feb 16 at 6:25 AM');
  // shiftIso keeps the offset it was given (it is only for places whose time
  // zone is unknown); across a daylight-saving change zonedIso is the right tool.
  assert.equal(f.shiftIso('2027-03-14T03:30:00-06:00', -1440), '2027-03-13T03:30:00-06:00');
  assert.equal(f.zonedIso(Date.parse('2027-03-14T03:30:00-06:00') - 1440 * 60000, 'America/Denver'), '2027-03-13T02:30:00-07:00');
  assert.throws(() => f.shiftIso('2027-02-16', 5), RangeError);
  assert.throws(() => f.shiftIso('2027-02-16T07:10:00Z', 5), RangeError);
});

test('check-in window times in an airport time zone stay right across a daylight-saving change', () => {
  // Departure Sun, Nov 1, 2026, 7:10 AM PST; 24 hours earlier it was still PDT.
  const dep = Date.parse('2026-11-01T07:10:00-08:00');
  assert.equal(f.zonedIso(dep, 'America/Los_Angeles'), '2026-11-01T07:10:00-08:00');
  assert.equal(f.zonedIso(dep - 24 * 3600000, 'America/Los_Angeles'), '2026-10-31T08:10:00-07:00');
  assert.notEqual(f.zonedIso(dep - 24 * 3600000, 'America/Los_Angeles'), f.shiftIso('2026-11-01T07:10:00-08:00', -24 * 60));
  // Spring forward, half-hour and quarter-hour zones, and midnight.
  assert.equal(f.zonedIso(Date.parse('2027-03-14T07:10:00-06:00') - 24 * 3600000, 'America/Denver'), '2027-03-13T06:10:00-07:00');
  assert.equal(f.zonedIso(Date.parse('2027-02-16T00:00:00Z'), 'Asia/Kolkata'), '2027-02-16T05:30:00+05:30');
  assert.equal(f.zonedIso(Date.parse('2027-02-16T00:00:00Z'), 'Asia/Kathmandu'), '2027-02-16T05:45:00+05:45');
  assert.equal(f.zonedIso(Date.parse('2027-02-16T08:00:00Z'), 'America/Los_Angeles'), '2027-02-16T00:00:00-08:00');
  assert.equal(f.zonedIso(Date.parse('2027-02-16T12:00:00Z'), 'UTC'), '2027-02-16T12:00:00+00:00');
});

test('name corrections are counted as PaleAir counts them; birth dates read without a weekday; real dates', () => {
  assert.equal(f.nameChange('Ana Morales', 'Anna Morales'), 1);
  assert.equal(f.nameChange('Ana Morales', 'ana morales'), 0);
  assert.equal(f.nameChange('Leo Morales', 'Lee Moralez'), 2);
  assert.equal(f.nameChange('Ana Morales', 'Ana Morales-Ruiz'), 5);
  assert.equal(f.nameChange('Ana Morales', 'Bob Smith'), 10);
  assert.equal(f.nameChange('', 'Ana'), 3);
  assert.equal(f.nameChange('José Núñez', 'Jose Nunez'), 3);
  assert.equal(f.fmtBirth('1990-03-03'), 'Mar 3, 1990');
  assert.equal(f.fmtBirth('2000-02-29'), 'Feb 29, 2000');
  for (const ok of ['2027-02-28', '2028-02-29', '1900-01-01']) assert.equal(f.realDate(ok), true, ok);
  for (const bad of ['2027-02-29', '2027-02-30', '2027-13-01', '2027-00-10', '2027-1-01', '2027-01-01T00:00', '', null, undefined, '<b>']) assert.equal(f.realDate(bad), false, String(bad));
});

test('durations', () => {
  assert.equal(f.fmtDuration(0), '0h 00m');
  assert.equal(f.fmtDuration(59), '0h 59m');
  assert.equal(f.fmtDuration(60), '1h 00m');
  assert.equal(f.fmtDuration(1441), '24h 01m');
});

test('money: zero, cents, large amounts and credits', () => {
  assert.equal(f.money(0), '$0.00');
  assert.equal(f.money(1), '$0.01');
  assert.equal(f.money(9999), '$99.99');
  assert.equal(f.money(123456789), '$1,234,567.89');
  assert.equal(f.money(-1200), '−$12.00');
});

test('trip dates: one day, a range, and a trip across New Year', () => {
  const trip = (...days) => ({ slices: days.map((d) => ({ segments: [{ departs_at: d + 'T10:00:00-07:00' }] })) });
  assert.equal(f.tripDates(trip('2027-02-22')), 'Mon, Feb 22, 2027');
  assert.equal(f.tripDates(trip('2027-02-22', '2027-02-22')), 'Mon, Feb 22, 2027');
  assert.equal(f.tripDates(trip('2027-02-22', '2027-02-26')), 'Mon, Feb 22 – Fri, Feb 26, 2027');
  assert.equal(f.tripDates(trip('2026-12-30', '2027-01-02')), 'Wed, Dec 30, 2026 – Sat, Jan 2, 2027');
  assert.equal(f.tripDates({ slices: [] }), '');
  assert.equal(f.tripDates({ slices: [{ segments: [] }] }), '');
});

test('bag fees match PaleAir pricing for every fare brand and bag count', () => {
  for (const b of SEED.fare_brands) {
    const settings = { checked_included: b.bags.checked_included, checked_fee_cents: b.bags.checked_fee_cents };
    for (let n = 0; n <= 5; n++) assert.equal(f.bagFee(settings, n), pricing.bagFee(b, n), b.brand_id + ' with ' + n + ' bags');
  }
  // The last fee step repeats when there are more bags than steps.
  assert.equal(f.bagFee({ checked_included: 1, checked_fee_cents: [4500] }, 4), 13500);
  assert.equal(f.bagFee({ checked_included: 2, checked_fee_cents: [3500] }, 1), 0);
});

test('hand-typed confirmation numbers', () => {
  assert.equal(f.tripLookup('t8vv42'), 'T8VV42');
  assert.equal(f.tripLookup('  T8vV42 '), 'T8VV42');
  assert.equal(f.tripLookup('trip-T8VV42'), 'trip-T8VV42');
  assert.equal(f.tripLookup('T8VV4'), 'T8VV4');
  assert.equal(f.tripLookup('T8VV42X'), 'T8VV42X');
  assert.equal(f.tripLookup('<b>x</b>'), '<b>x</b>');
  assert.equal(f.tripLookup(''), '');
  assert.equal(f.tripLookup(null), '');
});

test('travelers count in a page address', () => {
  assert.equal(f.travelersParam(null), 1);
  assert.equal(f.travelersParam(''), 1);
  for (let n = 1; n <= 6; n++) assert.equal(f.travelersParam(String(n)), n);
  for (const bad of ['0', '7', '-1', '2.5', '1e1', 'abc', ' 2', '02x', '999999999999999999999']) assert.equal(f.travelersParam(bad), null, bad);
});

test('route segments that are not valid escapes are kept as typed', () => {
  assert.equal(f.safeDecode('trip-T8VV42'), 'trip-T8VV42');
  assert.equal(f.safeDecode('%3Cb%3E'), '<b>');
  assert.equal(f.safeDecode('%E0%A4%A'), '%E0%A4%A');
});

test('PaleAir error messages are shown to a person without IDs or ISO times', () => {
  const cases = [
    ['Offer of-demo-2/K8H6QM was already accepted.', 'This offer was already accepted.'],
    ['Flight PA221-2027-02-27 is not eligible for this offer: it has no seats left in this fare.', 'Flight PA221 on Sat, Feb 27 is not eligible for this offer: it has no seats left in this fare.'],
    ['Flight PA221-2027-02-27 is not eligible for this offer: it is not on 2027-02-26 or the next day.', 'Flight PA221 on Sat, Feb 27 is not eligible for this offer: it is not on Fri, Feb 26 or the next day.'],
    ['Flight PA221 has departed; offer hof-004/3JC52C can no longer be accepted.', 'Flight PA221 has departed; this offer can no longer be accepted.'],
    ['Travel credit tc-3 is expired.', 'This travel credit is expired.'],
    ['Traveler trv-2 still holds usable travel credit (tc-1, tc-2) that only a booking for this traveler can use.', 'This traveler still holds usable travel credit that only a booking for this traveler can use.'],
    ['The ticket of trv-4 is canceled.', 'This traveler\'s ticket is canceled.'],
    ['Segment seg-12 is not an active flight of this trip.', 'This flight is no longer on this trip.'],
    ['Every flight of service svc-3 has departed; it can no longer be canceled.', 'Every flight of this service has departed; it can no longer be canceled.'],
    ['Preview pv-7 was already confirmed.', 'This price preview was already confirmed.'],
    ['Trip trip-K8H6QM was not found.', 'This trip was not found.'],
    ['Traveler trv-1 is not on trip K8H6QM.', 'This traveler is not on trip K8H6QM.'],
    ['Check-in for PA214 is open from 2027-02-21T07:40:00-07:00 until 2027-02-22T06:55:00-07:00.', 'Check-in for PA214 is open from Sun, Feb 21 at 7:40 AM until Mon, Feb 22 at 6:55 AM.'],
    ['Flights PA1-2027-02-22 and UA44-2027-02-22 are not sold together as a connection.', 'Flights PA1 on Mon, Feb 22 and UA44 on Mon, Feb 22 are not sold together as a connection.'],
    ['Only 2 Flex seats are left on PA218-2027-02-23.', 'Only 2 Flex seats are left on PA218 on Tue, Feb 23.'],
  ];
  for (const [raw, shown] of cases) assert.equal(f.plainMessage(raw), shown);
  // Ordinary words after a record name are left alone.
  for (const kept of ['The preview no longer matches the trip.', 'Service fees apply.', 'Choose a traveler first.']) assert.equal(f.plainMessage(kept), kept);
});
