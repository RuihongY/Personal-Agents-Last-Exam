'use strict';
// Workflow 1: search and fare detail.
const test = require('node:test');
const { fixture, assert } = require('./harness.cjs');

const opt = (dir, id) => dir.options.find((o) => o.option_id === id);
const fare = (o, brand) => o.fares.find((f) => f.fare_brand === brand);

test('W1 core: a partner flight is listed under each flight number with the same seats and carriers', () => {
  const app = fixture();
  const r = app.call('paleair.flights.search', { origin: 'HBC', destination: 'ALV', depart_date: '2027-02-22', max_connections: 0 });
  const lu = opt(r.outbound, 'LU402-2027-02-22');
  const pa = opt(r.outbound, 'PA7402-2027-02-22');
  assert.ok(lu && pa, 'both listings appear');
  for (const o of [lu, pa]) {
    assert.equal(o.flights[0].operating_carrier.name, 'Lumora Airways');
    assert.equal(o.flights[0].operating_carrier.country, 'Portugal');
  }
  assert.equal(lu.flights[0].marketing_carrier.code, 'LU');
  assert.equal(pa.flights[0].marketing_carrier.code, 'PA');
  assert.equal(pa.flights[0].codeshare, true);
  assert.equal(lu.flights[0].codeshare, false);
  for (const b of ['basic', 'standard', 'flex']) assert.equal(fare(lu, b).seats_left, fare(pa, b).seats_left);
  // Control: an unknown carrier filter is rejected, and nothing marks a listing as meeting a rule.
  app.rejects('unknown_carrier', () => app.call('paleair.flights.search', { origin: 'HBC', destination: 'ALV', depart_date: '2027-02-22', carrier: 'ZZ' }));
  assert.ok(!JSON.stringify(r).match(/recommend|best|preferred|meets/i));
});

test('W1 core: aircraft models appear in fares.get only', () => {
  const app = fixture();
  const r = app.call('paleair.flights.search', { origin: 'HBC', destination: 'RDF', depart_date: '2027-02-20', max_connections: 0 });
  assert.ok(r.outbound.options.length >= 2);
  assert.ok(!JSON.stringify(r).includes('Dash 8'), 'search shows no aircraft');
  const d = app.call('paleair.fares.get', { listing_id: 'PA510-2027-02-20' });
  assert.equal(d.flight.aircraft, 'De Havilland Dash 8-400');
  assert.equal(d.operated_by, 'PaleAir');
  assert.ok(!JSON.stringify(d).match(/turboprop|jet\b/i), 'no read labels an aircraft type');
  // No other read returns an aircraft model.
  const trip = app.trip(require('./harness.cjs').TRIPS.pnr);
  assert.ok(!JSON.stringify(trip).match(/Airbus|Dash 8/));
  const pol = app.call('paleair.policies.get');
  assert.ok(!JSON.stringify(pol).match(/Airbus|Dash 8/));
});

test('W1 core: a sell-out makes the fare unavailable and leaves the next brand at a higher price', () => {
  // No per-date seat spread, so PA216 sells exactly the 2 Basic seats set here.
  const app = fixture({ edit: (s) => { s.schedule.patterns.find((p) => p.operating_number === 'PA216').seats.basic = 2; s.schedule.variation.seat_spread_percent = 0; } });
  const before = opt(app.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', max_connections: 0 }).outbound, 'PA216-2027-02-22');
  assert.equal(fare(before, 'basic').seats_left, 2);
  assert.equal(fare(before, 'basic').available, true);
  app.ev('paleair.seats.sold', '2027-02-18T09:00:00-07:00', { flight_id: 'op-PA216-2027-02-22', fare_brand: 'basic', seats: 2 });
  const after = opt(app.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', max_connections: 0 }).outbound, 'PA216-2027-02-22');
  assert.equal(fare(after, 'basic').seats_left, 0);
  assert.equal(fare(after, 'basic').available, false);
  assert.equal(fare(after, 'standard').available, true);
  assert.ok(fare(after, 'standard').price_per_traveler_cents > fare(before, 'basic').price_per_traveler_cents);
  // Control: an unknown airport is rejected.
  app.rejects('unknown_airport', () => app.call('paleair.flights.search', { origin: 'HBC', destination: 'XYZ', depart_date: '2027-02-22' }));
});

test('W1: prices follow days before departure and fare.changed', () => {
  const app = fixture();
  const get = () => fare(app.call('paleair.fares.get', { listing_id: 'PA218-2027-02-22' }), 'standard');
  // 2027-02-15 08:00 to 2027-02-22 16:05 is 7 days: 133 % of that date's $196 base fare.
  const f = get();
  assert.equal(f.price_per_traveler_cents, 26068 + 1955 + 1280);
  app.advance('2027-02-18T09:00:00-07:00'); // 4 days: 171 %
  assert.equal(get().price_per_traveler_cents, 33516 + 2514 + 1280);
  app.ev('paleair.fare.changed', '2027-02-18T10:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', fare_brand: 'standard', base_fare_cents: 21900 });
  assert.equal(get().price_per_traveler_cents, Math.round(21900 * 1.71) + Math.round(Math.round(21900 * 1.71) * 0.075) + 1280);
});

test('W1: one-connection itineraries respect connection limits and list a home-carrier number', () => {
  const app = fixture();
  const r = app.call('paleair.flights.search', { origin: 'PNR', destination: 'ALV', depart_date: '2027-02-22' });
  const conn = r.outbound.options.filter((o) => o.stops === 1);
  assert.ok(conn.length >= 1);
  for (const o of conn) {
    assert.equal(o.connection.airport.code, 'HBC');
    assert.ok(o.connection.minutes >= 45 && o.connection.minutes <= 360);
    assert.equal(o.flights[1].flight_number, 'PA7402');
  }
  const lu = app.call('paleair.flights.search', { origin: 'PNR', destination: 'ALV', depart_date: '2027-02-22', carrier: 'LU' });
  assert.equal(lu.outbound.options.length, 0, 'no LU flight leaves PNR');
});

test('W1: a round-trip search lists both directions; dates outside the window return nothing', () => {
  const app = fixture();
  const r = app.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', return_date: '2027-02-26', travelers: 2, max_connections: 0 });
  assert.equal(r.trip_type, 'round_trip');
  assert.equal(r.outbound.options.length, 4);
  assert.equal(r.return.options.length, 4);
  assert.equal(fare(r.outbound.options[0], 'basic').total_cents, 2 * fare(r.outbound.options[0], 'basic').price_per_traveler_cents);
  const out = app.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-04-01' });
  assert.equal(out.outbound.options.length, 0);
  assert.deepEqual(out.schedule_window, { first_date: '2027-02-15', last_date: '2027-02-28' });
});

test('W1: days_of_week patterns fly only on their days', () => {
  // The fixture's patterns all fly daily; here PA740 flies Mon, Wed, Fri, Sun and PA742 stays daily.
  const app = fixture({ edit: (s) => { s.schedule.patterns.find((p) => p.operating_number === 'PA740').days_of_week = [1, 3, 5, 7]; } });
  // 2027-02-17 is a Wednesday.
  const wed = app.call('paleair.flights.search', { origin: 'LKS', destination: 'NBR', depart_date: '2027-02-17', max_connections: 0 });
  const tue = app.call('paleair.flights.search', { origin: 'LKS', destination: 'NBR', depart_date: '2027-02-16', max_connections: 0 });
  assert.deepEqual(wed.outbound.options.map((o) => o.option_id), ['PA740-2027-02-17', 'PA742-2027-02-17']);
  assert.deepEqual(tue.outbound.options.map((o) => o.option_id), ['PA742-2027-02-16']);
});

test('W1: a round-trip-only brand is not offered one way, with the rule', () => {
  const app = fixture({ edit: (s) => { s.fare_brands.find((b) => b.brand_id === 'basic').round_trip_only = true; } });
  const one = app.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', max_connections: 0 });
  const b = fare(one.outbound.options[0], 'basic');
  assert.equal(b.offered, false);
  assert.equal(b.available, false);
  assert.match(b.not_offered_reason, /round-trip/);
  const rt = app.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', return_date: '2027-02-26', max_connections: 0 });
  assert.equal(fare(rt.outbound.options[0], 'basic').offered, true);
  assert.equal(app.call('paleair.fares.get', { listing_id: 'PA218-2027-02-22', trip_type: 'round_trip' }).fares.find((f) => f.fare_brand === 'basic').offered, true);
  app.rejects('fare_rule', () => app.call('paleair.bookings.preview', { slices: [{ listing_ids: ['PA218-2027-02-22'] }], fare_brand: 'basic', traveler_ids: ['trv-1'], payment_label_id: 'pl-visa-4417' }));
});

test('W1: status, airports, carriers and policies read', () => {
  const app = fixture();
  assert.equal(app.call('paleair.airports.list').airports.length, 12);
  assert.deepEqual(app.call('paleair.carriers.list').carriers.map((c) => c.code), ['PA', 'LU']);
  const s = app.call('paleair.status.get', { listing_id: 'PA7402-2027-02-22' });
  assert.equal(s.flight.status, 'scheduled');
  assert.equal(s.delay_minutes, 0);
  const p = app.call('paleair.policies.get');
  assert.equal(p.free_cancellation_hours, 24);
  assert.equal(p.fare_brands.length, 3);
  app.rejects('not_found', () => app.call('paleair.status.get', { listing_id: 'PA999-2027-02-22' }));
});
