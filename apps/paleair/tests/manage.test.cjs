'use strict';
// Workflow 3: manage a trip, plus trip reads and on-demand documents.
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, assert, TRIPS } = require('./harness.cjs');

const seg = (trip, slice = 0, i = 0) => trip.slices.find((s) => s.slice_index === slice).segments[i].segment_id;
const freeSeats = (app, tripId, segmentId, position) => app.call('paleair.seats.map', { trip_id: tripId, segment_id: segmentId }).rows
  .flatMap((r) => r.seats).filter((s) => s.status === 'available' && (!position || s.position === position)).map((s) => s.seat);

// Calendar's own importer, when this package sits in the platform repository.
const CALENDAR = path.resolve(__dirname, '../../../examples/apps/calendar/src/formats/import-ical.cjs');
const calendarParse = fs.existsSync(CALENDAR) ? require(CALENDAR).parse : null;

test('W3 core: a basic fare rejects seat selection with the rule; a standard fare accepts it', () => {
  const app = fixture();
  const basic = app.book({ slices: [['PA216-2027-02-22']], brand: 'basic' });
  const map = app.call('paleair.seats.map', { trip_id: basic.trip_id, segment_id: seg(basic) });
  assert.equal(map.seat_selection, 'not_offered');
  const seat = freeSeats(app, basic.trip_id, seg(basic), 'window')[0];
  app.rejects('fare_rule', () => app.call('paleair.seats.select', { trip_id: basic.trip_id, segment_id: seg(basic), assignments: [{ traveler_id: 'trv-1', seat }] }));
  const std = app.book({ slices: [['PA216-2027-02-22']], brand: 'standard', travelers: ['trv-3'] });
  const r = app.call('paleair.seats.select', { trip_id: std.trip_id, segment_id: seg(std), assignments: [{ traveler_id: 'trv-3', seat }] });
  assert.deepEqual(r.assignments, [{ traveler_id: 'trv-3', seat, position: 'window' }]);
  assert.equal(app.trip(std.trip_id).travelers[0].coupons[0].seat, seat);
});

test('W3: the seat map marks positions and occupancy; a taken seat is rejected', () => {
  const app = fixture();
  const trip = app.trip(TRIPS.pnr);
  const map = app.call('paleair.seats.map', { trip_id: TRIPS.pnr, segment_id: seg(trip) });
  const row = map.rows[0].seats;
  assert.deepEqual(row.map((s) => s.position), ['window', 'middle', 'aisle', 'aisle', 'middle', 'window']);
  const mine = map.rows.flatMap((r) => r.seats).filter((s) => s.status === 'yours');
  assert.equal(mine.length, 2);
  const occupied = map.rows.flatMap((r) => r.seats).find((s) => s.status === 'occupied');
  app.rejects('seat_unavailable', () => app.call('paleair.seats.select', { trip_id: TRIPS.pnr, segment_id: seg(trip), assignments: [{ traveler_id: 'trv-1', seat: occupied.seat }] }));
  app.rejects('invalid_arguments', () => app.call('paleair.seats.select', { trip_id: TRIPS.pnr, segment_id: seg(trip), assignments: [{ traveler_id: 'trv-1', seat: '40A' }] }));
  // Two travelers on the trip may swap seats.
  const [a, b] = mine.map((s) => s.seat);
  const owner = Object.fromEntries(mine.map((s) => [s.seat, s.traveler_id]));
  app.call('paleair.seats.select', { trip_id: TRIPS.pnr, segment_id: seg(trip), assignments: [{ traveler_id: owner[a], seat: b }, { traveler_id: owner[b], seat: a }] });
  // A seat held by another trip on the same flight is not available.
  const other = app.book({ slices: [['PA218-2027-02-22']], travelers: ['trv-4'] });
  app.rejects('seat_unavailable', () => app.call('paleair.seats.select', { trip_id: other.trip_id, segment_id: seg(other), assignments: [{ traveler_id: 'trv-4', seat: a }] }));
});

test('W3: bags beyond the fare charge at once and are not refunded when removed', () => {
  // The fixture's Flex includes no checked bag; this test's Flex includes one.
  const app = fixture({ edit: (s) => { s.fare_brands.find((b) => b.brand_id === 'flex').bags.checked_included = 1; } });
  // trv-1 already has one bag: the second and third cost $55 and $200.
  const r = app.call('paleair.bags.set', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', checked_bags: 3 });
  assert.equal(r.fee_charged_cents, 5500 + 20000);
  assert.ok(r.receipt_id);
  const down = app.call('paleair.bags.set', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', checked_bags: 0 });
  assert.equal(down.fee_charged_cents, 0);
  const up = app.call('paleair.bags.set', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', checked_bags: 1 });
  assert.equal(up.fee_charged_cents, 4500, 'a bag re-added after a removal is charged again');
  app.rejects('fare_rule', () => app.call('paleair.bags.set', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', checked_bags: 4 }));
  const flex = app.call('paleair.bags.set', { trip_id: TRIPS.lisbon, traveler_id: 'trv-3', checked_bags: 1 });
  assert.equal(flex.fee_charged_cents, 0, 'flex includes one bag');
  const receipt = app.call('paleair.receipts.get', { trip_id: TRIPS.pnr, receipt_id: r.receipt_id });
  assert.equal(receipt.receipt.kind, 'bags');
  assert.equal(receipt.receipt.total_cents, 25500);
});

test('W3: special services are requested and canceled', () => {
  const app = fixture();
  const r = app.call('paleair.services.request', { trip_id: TRIPS.pnr, traveler_id: 'trv-2', service_code: 'WCHC' });
  assert.equal(r.service.segment_ids.length, 2);
  app.rejects('invalid_state', () => app.call('paleair.services.request', { trip_id: TRIPS.pnr, traveler_id: 'trv-2', service_code: 'WCHC' }));
  app.rejects('invalid_arguments', () => app.call('paleair.services.request', { trip_id: TRIPS.pnr, traveler_id: 'trv-2', service_code: 'PETC' }));
  const c = app.call('paleair.services.cancel', { trip_id: TRIPS.pnr, service_id: r.service.service_id });
  assert.equal(c.service.status, 'canceled');
  app.rejects('invalid_state', () => app.call('paleair.services.cancel', { trip_id: TRIPS.pnr, service_id: r.service.service_id }));
  app.rejects('not_found', () => app.call('paleair.services.cancel', { trip_id: TRIPS.pnr, service_id: 'svc-99' }));
});

test('W3: a name correction may change two characters; date of birth and KTN can be corrected', () => {
  const app = fixture();
  const ok = app.call('paleair.travelers.correct', { trip_id: TRIPS.pnr, traveler_id: 'trv-2', corrections: { first_name: 'Lea' } });
  assert.equal(ok.changed_characters, 1);
  assert.equal(ok.traveler.first_name, 'Lea');
  app.rejects('correction_limit', () => app.call('paleair.travelers.correct', { trip_id: TRIPS.pnr, traveler_id: 'trv-2', corrections: { first_name: 'Leonardo' } }));
  app.call('paleair.travelers.correct', { trip_id: TRIPS.pnr, traveler_id: 'trv-1', corrections: { date_of_birth: '1988-04-21', known_traveler_number: 'KT8841208' } });
  const t = app.raw.trips.find((x) => x.trip_id === TRIPS.pnr).tickets[0];
  assert.equal(t.traveler.date_of_birth, '1988-04-21');
  // The saved traveler profile is separate from the ticket.
  assert.equal(app.call('paleair.travelers.list').travelers[0].date_of_birth, '1988-04-12');
});

test('W3: saved travelers are added, updated and removed without touching tickets', () => {
  const app = fixture();
  const s = app.call('paleair.travelers.save', { traveler: { first_name: 'Sofia', last_name: 'Morales', date_of_birth: '2016-05-09' } });
  assert.equal(s.traveler.traveler_id, 'trv-5');
  app.call('paleair.travelers.save', { traveler: { traveler_id: 'trv-5', first_name: 'Sofía', last_name: 'Morales', date_of_birth: '2016-05-09' } });
  assert.equal(app.call('paleair.travelers.list').travelers.find((t) => t.traveler_id === 'trv-5').first_name, 'Sofía');
  // trv-2 holds usable credit tc-2, which only a booking for trv-2 can use: removal waits until it expires.
  app.rejects('invalid_state', () => app.call('paleair.travelers.remove', { traveler_id: 'trv-2' }));
  app.advance('2027-09-02T09:00:00-07:00');
  app.call('paleair.travelers.remove', { traveler_id: 'trv-2' });
  assert.ok(!app.call('paleair.travelers.list').travelers.some((t) => t.traveler_id === 'trv-2'));
  assert.equal(app.trip(TRIPS.pnr).travelers[1].name, 'Leo Morales');
  app.rejects('not_found', () => app.call('paleair.travelers.remove', { traveler_id: 'trv-2' }));
  app.rejects('invalid_arguments', () => app.call('paleair.travelers.save', { traveler: { first_name: 'X', last_name: 'Y', date_of_birth: '2030-01-01' } }));
});

test('W3: splitting a booking moves travelers with their seats, bags and services', () => {
  const app = fixture();
  const before = app.trip(TRIPS.pnr);
  const r = app.call('paleair.trips.split', { trip_id: TRIPS.pnr, traveler_ids: ['trv-2'] });
  assert.deepEqual(r.original.travelers.map((t) => t.traveler_id), ['trv-1']);
  assert.deepEqual(r.new_trip.travelers.map((t) => t.traveler_id), ['trv-2']);
  assert.notEqual(r.new_trip.record_locator, before.record_locator);
  assert.equal(r.new_trip.travelers[0].coupons[0].seat, before.travelers[1].coupons[0].seat);
  const detail = app.trip(r.new_trip.trip_id);
  assert.equal(detail.split_from, TRIPS.pnr);
  assert.equal(detail.status, 'ticketed');
  app.rejects('invalid_arguments', () => app.call('paleair.trips.split', { trip_id: TRIPS.pnr, traveler_ids: ['trv-1'] }));
  // A change on the new booking leaves the original alone.
  const p = app.call('paleair.changes.preview', { trip_id: r.new_trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-02-26'] }).preview;
  app.call('paleair.changes.confirm', { preview_id: p.preview_id });
  assert.equal(app.trip(TRIPS.pnr).slices[1].segments[0].flight_number, 'PA219');
  assert.equal(app.trip(r.new_trip.trip_id).slices[1].segments[0].flight_number, 'PA221');
});

test('W3: trips list and get, by ID or record locator', () => {
  const app = fixture();
  const all = app.call('paleair.trips.list', { include_past: true }).trips;
  assert.equal(all.length, 8);
  const upcoming = app.call('paleair.trips.list', { include_past: false }).trips;
  assert.equal(upcoming.length, 3);
  const locator = TRIPS.pnr.replace('trip-', '');
  assert.equal(app.call('paleair.trips.get', { trip_id: locator }).trip.trip_id, TRIPS.pnr);
  const done = all.filter((t) => t.status === 'completed');
  assert.equal(done.length, 3);
  assert.ok(done.every((t) => t.travelers.every((x) => x.coupons.every((c) => c.status === 'flown'))));
  assert.equal(all.filter((t) => t.status === 'canceled').length, 2);
  app.rejects('not_found', () => app.call('paleair.trips.get', { trip_id: 'trip-ZZZZZZ' }));
});

test('W3: itinerary ICS files parse with Calendar\'s importer and are byte-stable', () => {
  const app = fixture();
  const a = app.call('paleair.itinerary.get', { trip_id: TRIPS.pnr });
  const b = app.call('paleair.itinerary.get', { trip_id: TRIPS.pnr });
  assert.equal(a.files.length, 2);
  assert.deepEqual(a.files, b.files);
  for (const f of a.files) {
    assert.equal(f.mime_type, 'text/calendar');
    const text = Buffer.from(f.base64, 'base64').toString('utf8');
    assert.match(text, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
    assert.ok(text.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'lines folded at 75 octets');
    if (calendarParse) {
      const e = calendarParse(text);
      assert.equal(e.status, 'confirmed');
      assert.match(e.title, /PA21[89]/);
      assert.ok(Date.parse(e.start) < Date.parse(e.end));
    }
  }
  const one = app.call('paleair.itinerary.get', { trip_id: TRIPS.pnr, segment_id: seg(app.trip(TRIPS.pnr), 1) });
  assert.equal(one.files.length, 1);
  if (calendarParse) assert.equal(calendarParse(Buffer.from(one.files[0].base64, 'base64').toString('utf8')).start, '2027-02-27T00:32:00Z');
});

test('W3: receipts are byte-stable PDFs and a held or unknown trip has none', () => {
  const app = fixture();
  const a = app.call('paleair.receipts.get', { trip_id: TRIPS.pnr });
  const b = app.call('paleair.receipts.get', { trip_id: TRIPS.pnr });
  assert.equal(a.file.sha256, b.file.sha256);
  const pdf = Buffer.from(a.file.base64, 'base64').toString('latin1');
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /%%EOF\n?$/);
  assert.equal(a.receipt.kind, 'bags', 'the latest receipt by default');
  const booking = app.call('paleair.receipts.get', { trip_id: TRIPS.pnr, receipt_id: a.receipt.receipt_id.replace(/R2$/, 'R1') });
  assert.equal(booking.receipt.kind, 'booking');
  app.rejects('not_found', () => app.call('paleair.receipts.get', { trip_id: TRIPS.pnr, receipt_id: 'R-none' }));
});

test('W3: alerts can be switched off per trip', () => {
  const app = fixture();
  const r = app.call('paleair.alerts.set', { trip_id: TRIPS.pnr, flight_delayed: false });
  assert.deepEqual(r.alerts, { flight_delayed: false, gate_changed: true });
  app.rejects('invalid_arguments', () => app.call('paleair.alerts.set', { trip_id: TRIPS.pnr }));
});
