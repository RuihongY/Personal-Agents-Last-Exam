'use strict';
// Workflow 6: check-in, boarding passes, and flown / no-show per segment.
const test = require('node:test');
const { fixture, assert, TRIPS } = require('./harness.cjs');

const seg = (trip, slice = 0) => trip.slices.find((s) => s.slice_index === slice).segments[0].segment_id;

test('W6 core: check-in opens 24 hours before departure and yields a boarding pass; earlier is rejected', () => {
  const app = fixture({ at: '2027-02-21T16:04:59-07:00' });
  app.rejects('outside_checkin_window', () => app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0 }));
  app.advance('2027-02-21T16:05:00-07:00');
  const r = app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0 });
  assert.equal(r.checked_in.length, 2);
  const trip = app.trip(TRIPS.pnr);
  const pass = app.call('paleair.boardingpass.get', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', segment_id: seg(trip) });
  assert.equal(pass.boarding_pass.flight_number, 'PA218');
  assert.equal(pass.boarding_pass.seat, trip.travelers[0].coupons[0].seat);
  assert.equal(pass.file.mime_type, 'application/pdf');
  assert.equal(app.call('paleair.boardingpass.get', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', segment_id: seg(trip) }).file.sha256, pass.file.sha256);
  app.rejects('not_checked_in', () => app.call('paleair.boardingpass.get', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', segment_id: seg(trip, 1) }));
});

test('W6: the window closes 45 minutes before departure; a seat is assigned to travelers without one', () => {
  const app = fixture({ at: '2027-02-22T09:24:59-07:00' });
  const r = app.call('paleair.checkin.complete', { trip_id: TRIPS.cvl, slice_index: 0 });
  assert.match(r.checked_in[0].seats[Object.keys(r.checked_in[0].seats)[0]], /^\d{1,2}[A-F]$/);
  const late = fixture({ at: '2027-02-22T12:55:00-07:00' });
  late.rejects('outside_checkin_window', () => late.call('paleair.checkin.complete', { trip_id: TRIPS.cvl, slice_index: 0 }));
  late.advance('2027-02-22T13:40:00-07:00');
  late.rejects('departed', () => late.call('paleair.checkin.complete', { trip_id: TRIPS.cvl, slice_index: 0 }));
});

test('W6: a delay moves the check-in window', () => {
  const app = fixture({ at: '2027-02-21T15:00:00-07:00' });
  app.ev('paleair.flight.delayed', '2027-02-21T15:30:00-07:00', { flight_id: 'op-LU402-2027-02-22', new_departure: '2027-02-22T18:10:00-07:00', new_arrival: '2027-02-23T10:35:00+00:00' });
  app.advance('2027-02-21T17:00:00-07:00');
  app.rejects('outside_checkin_window', () => app.call('paleair.checkin.complete', { trip_id: TRIPS.lisbon, slice_index: 0 }));
  app.advance('2027-02-22T17:00:00-07:00'); // after the old closing time (15:10), before the new one (17:25)
  assert.equal(app.call('paleair.checkin.complete', { trip_id: TRIPS.lisbon, slice_index: 0 }).checked_in.length, 1);
});

test('W6: each segment reads flown or no_show after its departure; the return stays open', () => {
  const app = fixture({ at: '2027-02-21T17:00:00-07:00' });
  app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0, traveler_ids: ['trv-1'] });
  const stored = JSON.stringify(app.raw.trips);
  app.advance('2027-02-22T16:04:59-07:00');
  assert.deepEqual(app.trip(TRIPS.pnr).travelers.map((t) => t.coupons[0].status), ['booked', 'booked']);
  app.advance('2027-02-22T16:05:00-07:00');
  const trip = app.trip(TRIPS.pnr);
  assert.deepEqual(trip.travelers.map((t) => t.coupons[0].status), ['flown', 'no_show']);
  assert.deepEqual(trip.travelers.map((t) => t.coupons[1].status), ['booked', 'booked']);
  assert.equal(trip.status, 'ticketed');
  assert.equal(JSON.stringify(app.raw.trips), stored, 'nothing is written when a departure passes');
  app.rejects('departed', () => app.call('paleair.seats.select', { trip_id: TRIPS.pnr, segment_id: seg(trip), assignments: [{ traveler_id: 'trv-2', seat: '30F' }] }));
  // The return is still open to seats and check-in.
  app.advance('2027-02-25T16:32:00-08:00');
  app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 1 });
  app.advance('2027-02-26T18:00:00-08:00');
  const done = app.trip(TRIPS.pnr);
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.travelers.map((t) => t.coupons.map((c) => c.status)), [['flown', 'flown'], ['no_show', 'flown']]);
});

test('W6: check-in on a canceled flight is rejected', () => {
  const app = fixture({ at: '2027-02-21T15:00:00-07:00' });
  app.ev('paleair.flight.canceled', '2027-02-21T15:10:00-07:00', { flight_id: 'op-PA301-2027-02-22' });
  app.advance('2027-02-22T09:00:00-07:00');
  app.rejects('flight_canceled', () => app.call('paleair.checkin.complete', { trip_id: TRIPS.cvl, slice_index: 0 }));
});

test('W6: checking in travelers who are already checked in changes nothing and adds no history', () => {
  const app = fixture({ at: '2027-02-21T17:00:00-07:00' });
  const first = app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0 });
  const before = app.raw.trips.find((t) => t.trip_id === TRIPS.pnr);
  const stored = JSON.stringify(before.tickets);
  const entries = before.history.filter((h) => h.action === 'checked_in').length;
  assert.equal(entries, 1);
  app.advance('2027-02-21T17:05:00-07:00');
  const again = app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0 });
  assert.deepEqual(again.checked_in, first.checked_in);
  const after = app.raw.trips.find((t) => t.trip_id === TRIPS.pnr);
  assert.equal(JSON.stringify(after.tickets), stored);
  assert.equal(after.history.filter((h) => h.action === 'checked_in').length, 1);
  // One traveler still waiting: that check-in is recorded once more.
  const other = fixture({ at: '2027-02-21T17:00:00-07:00' });
  other.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0, traveler_ids: ['trv-1'] });
  other.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0 });
  assert.equal(other.raw.trips.find((t) => t.trip_id === TRIPS.pnr).history.filter((h) => h.action === 'checked_in').length, 2);
});
