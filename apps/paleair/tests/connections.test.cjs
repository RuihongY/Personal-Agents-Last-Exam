'use strict';
// Workflow 1 and 2 with two connections (Task #210): a seed may set
// policy.max_connections to 2, and flights in a married group connect only with
// flights of the same group. The fixture itself keeps one connection.
const test = require('node:test');
const { fixture, assert } = require('./harness.cjs');

const DAY = '2027-02-24';
const FARES = { basic: 40000, standard: 52000, flex: 90000 };
const SEATS = { basic: 9, standard: 20, flex: 6 };
const flight = (number, origin, destination, departs, duration, group) => ({
  operating_carrier: 'PA', operating_number: number, listings: [number], origin, destination, departs, duration_minutes: duration,
  aircraft: 'Airbus A321neo', fares: FARES, seats: SEATS, date: DAY, ...(group ? { married_group: group } : {}),
});

// Two married three-flight itineraries from ICL to RDF, through ALV and then
// HBC (group M1) or NBR (group M2). By time alone each first flight could also
// connect with the other group's second flight; the groups forbid that.
function twoConnections(seed) {
  seed.policy.max_connections = 2;
  seed.policy.max_connection_minutes = 900;
  seed.schedule.flights.push(
    flight('PA901', 'ICL', 'ALV', '06:00', 150, 'M1'), // arrives ALV 09:30
    flight('PA902', 'ICL', 'ALV', '07:00', 150, 'M2'), // arrives ALV 10:30
    flight('PA911', 'ALV', 'HBC', '12:00', 600, 'M1'), // arrives HBC 15:00 local
    flight('PA912', 'ALV', 'NBR', '12:30', 480, 'M2'), // arrives NBR 15:30 local
    flight('PA921', 'HBC', 'RDF', '18:00', 120, 'M1'),
    flight('PA922', 'NBR', 'RDF', '18:00', 300, 'M2'),
  );
}

const M1 = ['PA901-' + DAY, 'PA911-' + DAY, 'PA921-' + DAY];
const M2 = ['PA902-' + DAY, 'PA912-' + DAY, 'PA922-' + DAY];
const GROUP = { PA901: 'M1', PA911: 'M1', PA921: 'M1', PA902: 'M2', PA912: 'M2', PA922: 'M2' };
const search = (app, args = {}) => app.call('paleair.flights.search', { origin: 'ICL', destination: 'RDF', depart_date: DAY, ...args }).outbound;

test('W1: the fixture keeps one connection, and connections mirrors connection', () => {
  const app = fixture();
  assert.equal(app.call('paleair.policies.get').connections.max_connections, 1);
  const r = app.call('paleair.flights.search', { origin: 'PNR', destination: 'NBR', depart_date: '2027-02-22' });
  assert.ok(r.outbound.options.some((o) => o.stops === 1), 'one-stop options are listed by default');
  for (const o of r.outbound.options) {
    assert.ok(o.stops <= 1);
    assert.equal(o.connections.length, o.stops);
    assert.deepEqual(o.connection, o.connections[0] || null);
  }
  // Controls: two connections are refused when the seed does not allow them.
  app.rejects('invalid_arguments', () => app.call('paleair.flights.search', { origin: 'PNR', destination: 'NBR', depart_date: '2027-02-22', max_connections: 2 }));
  app.rejects('invalid_itinerary', () => app.call('paleair.bookings.preview', {
    slices: [{ listing_ids: ['PA218-2027-02-22', 'PA7402-2027-02-22', 'LU402-2027-02-22'] }], fare_brand: 'standard', traveler_ids: ['trv-1'], payment_label_id: 'pl-visa-4417',
  }));
});

test('W1 #210: search lists married two-connection itineraries and nothing that crosses groups', () => {
  const app = fixture({ edit: twoConnections });
  assert.equal(app.call('paleair.policies.get').connections.max_connections, 2);
  const out = search(app);
  const m1 = out.options.find((o) => o.option_id === M1.join('+'));
  const m2 = out.options.find((o) => o.option_id === M2.join('+'));
  assert.ok(m1 && m2, 'both married itineraries are listed by default');
  assert.equal(m1.stops, 2);
  assert.deepEqual(m1.connections.map((c) => [c.airport.code, c.minutes]), [['ALV', 150], ['HBC', 180]]);
  assert.deepEqual(m1.connection, m1.connections[0]);
  assert.deepEqual(m2.connections.map((c) => c.airport.code), ['ALV', 'NBR']);
  assert.equal(m1.flights.length, 3);
  assert.ok(m1.fares.find((f) => f.fare_brand === 'standard').price_per_traveler_cents > 0);
  // Every itinerary with a grouped flight keeps to that group, and none revisits an airport.
  for (const o of out.options) {
    const numbers = o.flights.map((f) => f.flight_number);
    const groups = new Set(numbers.map((n) => GROUP[n] || null));
    assert.equal(groups.size, 1, 'mixed married groups in ' + o.option_id);
    const airports = [o.flights[0].origin.code, ...o.flights.map((f) => f.destination.code)];
    assert.equal(new Set(airports).size, airports.length);
  }
  assert.ok(!out.options.some((o) => o.option_id.startsWith('PA902-' + DAY + '+PA911')), 'M2 first flight never meets M1');
  // max_connections narrows the search.
  assert.ok(search(app, { max_connections: 1 }).options.every((o) => o.stops <= 1));
  assert.ok(search(app, { max_connections: 0 }).options.every((o) => o.stops === 0));
});

test('W2 #210: a married three-flight slice books, and a crossed one is rejected', () => {
  const app = fixture({ edit: twoConnections });
  app.rejects('invalid_itinerary', () => app.call('paleair.bookings.preview', {
    slices: [{ listing_ids: [M2[0], M1[1], M1[2]] }], fare_brand: 'standard', traveler_ids: ['trv-1'], payment_label_id: 'pl-visa-4417',
  }));
  const trip = app.book({ slices: [M1] });
  assert.equal(trip.status, 'ticketed');
  assert.deepEqual(trip.slices[0].segments.map((s) => s.listing_id), M1);
  assert.equal(trip.travelers[0].coupons.length, 3);
  const ics = app.call('paleair.itinerary.get', { trip_id: trip.trip_id });
  assert.equal(ics.files.length, 3);
  const notice = app.notices('booking_ticketed').find((n) => n.trip_id === trip.trip_id);
  assert.equal(notice.files.length, 4, 'receipt plus one ICS per flight');
});

test('W3 #210: a change replaces all three flights with the other married itinerary', () => {
  const app = fixture({ edit: twoConnections });
  const trip = app.book({ slices: [M1] });
  // Keeping the first M1 flight while moving to M2 crosses groups.
  app.rejects('invalid_itinerary', () => app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: [M1[0], M2[1], M2[2]] }));
  const preview = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: M2 }).preview;
  assert.equal(preview.replaces.length, 3);
  assert.equal(preview.new_flights.length, 3);
  assert.deepEqual(preview.keeps, []);
  const done = app.call('paleair.changes.confirm', { preview_id: preview.preview_id });
  assert.deepEqual(done.trip.slices[0].segments.map((s) => s.listing_id), M2);
});
