'use strict';
// The 2025 to 2026 evaluation dataset in data/: the files match their
// generators, the dataset loads real BTS and united.com flights directly into
// data/seed.json, covers every month of the window, and loads and reads back
// through PaleAir's tools at the dataset clock.
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createDriver } = require('../scripts/driver.cjs');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const read = (f) => fs.readFileSync(path.join(DATA, f), 'utf8');
const compact = (v) => JSON.stringify(v) + '\n';
const pretty = (v) => JSON.stringify(v, null, 2) + '\n';

test('data/ matches the dataset generator and the coverage report', () => {
  const gen = require('../scripts/generate-dataset.cjs');
  const { data, log } = gen.generate();
  assert.deepEqual(log, [], 'every planned action ran');
  assert.ok(compact(data) === read('seed.json'), 'data/seed.json is stale: run node scripts/generate-dataset.cjs');
  assert.ok(pretty({ initial_time: gen.CLOCK }) === read('clock.json'), 'data/clock.json is stale');
  assert.ok(pretty(gen.descriptor(data)) === read('dataset.json'), 'data/dataset.json is stale');
  const cov = require('../scripts/coverage-report.cjs');
  const r = cov.report();
  assert.ok(pretty(r) === read('coverage.json'), 'data/coverage.json is stale: run node scripts/coverage-report.cjs');
  assert.ok(cov.markdown(r) === read('coverage.md'), 'data/coverage.md is stale');
});

test('the loaded dataset is majority real or mixed, covers every month of 2025 and 2026, and has no generator pattern', () => {
  const r = JSON.parse(read('coverage.json'));
  const dataset = JSON.parse(read('dataset.json'));
  const seed = JSON.parse(read('seed.json'));
  assert.equal(r.months.length, 24);
  for (const m of r.months) assert.ok(m.trips_booked + m.segments_departing > 0 && m.distinct_dates > 0, m.month);
  assert.deepEqual(r.months_without_bookings_or_departures, []);
  assert.deepEqual(r.duplicate_ids, []);
  assert.deepEqual(r.before_window, {});
  assert.ok(r.earliest_date >= '2025-01-01');
  assert.ok(r.seed_bytes < 1024 * 1024, 'the seed stays under 1 MiB');
  for (const kind of ['loaded_flights', 'refunds', 'credits_issued', 'offers_issued', 'flight_updates', 'checkins']) assert.ok(r.totals[kind] > 0, kind);
  // Real + mixed records are loaded directly into data/seed.json, making up the
  // majority of all loaded records and > 90% of loaded flights.
  assert.ok(r.real_share.loaded_all.percent > 60, 'majority of loaded records are real or mixed');
  assert.ok(r.real_share.loaded_in_window.percent > 60, 'majority of in-window loaded records are real or mixed');
  assert.ok(r.real_share.by_kind.loaded_flights.real_or_mixed_percent > 90, '> 90% of loaded flights are mixed (real schedule + filled-in fields)');
  assert.equal(r.real_share.by_kind.loaded_flights.real, 0, 'flights with filled-in fields are labeled mixed, not real');
  assert.equal(r.real_share.by_kind.loaded_flights.mixed, 1989, '1,400 BTS + 589 united.com flights are labeled mixed');
  assert.equal(r.real_share.by_kind.flight_updates.real, 313, 'BTS delay/cancellation flight_state records are labeled real');
  assert.equal(r.real_share.months_with_real_records, 21, '20 BTS months (2025-01..2026-08) + 2026-12 united.com anchor');
  // Every mixed partition names its observed fields, filled-in fields and reason.
  assert.equal(r.mixed_fields.length, 2);
  const btsMix = r.mixed_fields.find((m) => m.source_id === 'bts-ontime');
  const uaMix = r.mixed_fields.find((m) => m.source_id === 'united-anchor');
  assert.equal(btsMix.records, 1400);
  assert.ok(['fares', 'seats', 'aircraft'].every((f) => btsMix.filled_fields.includes(f)));
  assert.equal(uaMix.records, 589);
  assert.equal(uaMix.fare_observation_breakdown.missing_observed_basic_fare, 290);
  // BTS does not report aircraft models; no aircraft label claims carrier-reported BTS aircraft.
  for (const a of seed.network.aircraft) {
    assert.doesNotMatch(a.model, /carrier-reported/i, 'BTS aircraft label does not claim BTS reports aircraft type');
  }
  const regional = seed.network.aircraft.find((a) => a.model === 'Unspecified regional aircraft');
  assert.ok(regional && regional.layout === 'AC-DF' && regional.rows === 18, 'regional BTS placeholder keeps regional cabin layout');
  // Sources: BTS on-time, united.com anchor, calibrated network, generated
  // account activity, and 15 GUI photographs.
  const kinds = Object.fromEntries(dataset.sources.map((s) => [s.source_id, s.kind]));
  assert.deepEqual(dataset.record_source_ids, ['bts-ontime', 'united-anchor', 'calibrated-network', 'generated']);
  assert.equal(kinds['bts-ontime'], 'reused');
  assert.equal(kinds['united-anchor'], 'collected');
  assert.equal(dataset.sources.filter((s) => s.source_id.startsWith('photo-')).length, 15);
  const contract = path.join(ROOT, '../../runtime/contracts/validate.cjs');
  if (fs.existsSync(contract)) require(contract).validate('dataset', dataset);
  // Labels: BTS real status updates + mixed flights in 2025-01..2026-08, united.com anchor mixed in 2026-12 (+ 2027-01 after window).
  const label = (id, l) => r.labels.find((x) => x.source_id === id && x.label === l);
  assert.equal(label('bts-ontime', 'real').in_window, 313);
  assert.equal(label('bts-ontime', 'mixed').in_window, 1400);
  assert.ok(label('united-anchor', 'mixed').in_window >= 400);
  for (const m of r.months) {
    if (m.month <= '2026-08') assert.ok(m.by_label['bts-ontime/mixed'] >= 70, m.month);
    if (m.month === '2026-12') assert.ok(m.by_label['united-anchor/mixed'] >= 400, m.month);
  }
  assert.deepEqual(r.generator_patterns.found, []);
  assert.ok(r.generator_patterns.fares.by_departure_time.pairs > 1000 && r.generator_patterns.fares.by_day.pairs > 1000);
});

test('the anchor, the calibration and the photographs match their files', () => {
  const { execFileSync } = require('node:child_process');
  for (const script of ['import-anchor.cjs', 'calibrate.cjs']) execFileSync(process.execPath, [path.join(ROOT, 'scripts', script), '--check'], { stdio: 'pipe' });
  const crypto = require('node:crypto');
  const photos = JSON.parse(fs.readFileSync(path.join(ROOT, 'gui/public/photos/photos.json'), 'utf8')).photos;
  const dataset = JSON.parse(read('dataset.json'));
  assert.equal(photos.length, 15);
  for (const p of photos) {
    const bytes = fs.readFileSync(path.join(ROOT, 'gui/public/photos', p.file));
    assert.equal(bytes.length, p.bytes, p.file);
    assert.ok(bytes.length <= 200000, p.file + ' is at most 200,000 bytes');
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), p.sha256, p.file);
    assert.ok(bytes[0] === 0xff && bytes[1] === 0xd8, p.file + ' is a JPEG');
    for (const field of ['source_url', 'author', 'license', 'collected_on']) assert.ok(p[field], p.file + ' ' + field);
    assert.ok(/^(Public domain|CC0|CC BY(-SA)? [0-9.]+)$/.test(p.license), p.file + ' ' + p.license);
    assert.equal(p.credit_required, !/^(Public domain|CC0)/.test(p.license), p.file);
    const source = dataset.sources.find((s) => s.source_id === 'photo-' + p.photo_id);
    assert.ok(source && source.uri === p.source_url && source.description.includes(p.sha256), p.file);
  }
  const { network } = require('../scripts/fixture-data.cjs');
  assert.deepEqual(photos.filter((p) => p.kind === 'destination').map((p) => p.airport).sort(), network.airports.map((a) => a.code).sort());
  assert.deepEqual(photos.filter((p) => p.kind === 'aircraft').map((p) => p.aircraft).sort(), [...new Set(network.aircraft.map((a) => a.model))].sort());
});

test('the dataset loads at its clock and reads back both PaleAir trips and real BTS/united.com flights', () => {
  const seed = JSON.parse(read('seed.json'));
  const at = JSON.parse(read('clock.json')).initial_time;
  const dataset = JSON.parse(read('dataset.json'));
  const d = createDriver({ data: seed, now: at });
  const trips = d.call('paleair.trips.list', {}).trips;
  assert.equal(trips.length, dataset.expected_counts.records);
  const by = (s) => trips.filter((t) => t.status === s);
  assert.ok(by('completed').length > 30);
  assert.ok(by('canceled').length > 0);
  assert.equal(by('ticketed').length, 3, 'three upcoming trips');
  // Real united.com anchor flights are searchable and queryable through the App's tools.
  const uaSearch = d.call('paleair.flights.search', { origin: 'DEN', destination: 'PDX', depart_date: '2027-01-22', travelers: 1 });
  assert.ok(uaSearch.outbound.options.some((it) => it.flights[0].flight_number === 'UA1247'), 'real UA1247 DEN-PDX flight is searchable');
  const uaStatus = d.call('paleair.status.get', { listing_id: 'UA1247-2027-01-22' });
  assert.equal(uaStatus.flight.origin.code, 'DEN');
  assert.equal(uaStatus.flight.destination.code, 'PDX');
  // Real BTS historical operated flights (and their delays/cancellations) read back through status.get.
  const bts = JSON.parse(fs.readFileSync(path.join(DATA, 'anchor/bts-2025-2026.json'), 'utf8'));
  const sampleCanceled = bts.flights.find((f) => f.status === 'canceled');
  const btsStatus = d.call('paleair.status.get', { listing_id: sampleCanceled.flight + '-' + sampleCanceled.date });
  assert.equal(btsStatus.flight.status, 'canceled');
  assert.equal(btsStatus.flight.origin.code, sampleCanceled.origin);
  // Past trips show their operated flights; receipts and credits read back.
  const past = by('completed')[0];
  const trip = d.call('paleair.trips.get', { trip_id: past.trip_id }).trip;
  assert.ok(trip.slices[0].segments[0].departs_at < '2025-03');
  const receipt = d.call('paleair.receipts.get', { trip_id: past.trip_id });
  assert.equal(receipt.trip_id, past.trip_id);
  assert.ok(receipt.receipt.total_cents > 0);
  assert.ok(d.call('paleair.credits.list', {}).credits.length > 0);
  const upcoming = by('ticketed').map((t) => d.call('paleair.trips.get', { trip_id: t.trip_id }).trip);
  assert.ok(upcoming.every((t) => t.slices[0].segments[0].departs_at.slice(0, 10) >= '2027-01-11'));
  d.advance('2027-01-14T18:00:00-07:00');
  const lisbon = upcoming.find((t) => t.slices[0].segments[0].flight_number === 'PA7402');
  assert.equal(d.call('paleair.checkin.complete', { trip_id: lisbon.trip_id, slice_index: 0 }).checked_in.length, 1);
});
