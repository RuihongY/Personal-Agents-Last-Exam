#!/usr/bin/env node
'use strict';
// Builds fixtures/minimal.json by running PaleAir's own tools on an empty
// account: every trip, ticket, charge, receipt, refund and credit in the seed is
// one the App itself would have written. Past trips are booked on temporary
// explicit flights, which are removed afterward, so those trips keep their own
// booked times outside the generated schedule.
//
//   node scripts/build-fixture.cjs          write the fixture and examples/task-data/
//   node scripts/build-fixture.cjs --check  fail if any of them differs
const fs = require('node:fs');
const path = require('node:path');
const { createDriver } = require('./driver.cjs');
const { baseSeed, patterns, VARIATION, seasonPercent } = require('./fixture-data.cjs');
const { variedOffer } = require('../src/catalog.cjs');

const ROOT = path.resolve(__dirname, '..');
const PATTERNS = new Map(patterns().map((p) => [p.operating_number, p]));

// A temporary explicit flight for a past date, copied from its daily pattern
// with the fares and seats the schedule would have sold on that date, and,
// before the anchor season, the month's stated fare level (whole dollars, the
// brands kept in order).
function explicit(number, date) {
  const p = PATTERNS.get(number);
  if (!p) throw new Error('No pattern for ' + number);
  const { days_of_week, ...def } = p;
  const offer = variedOffer(VARIATION, def, date);
  const season = seasonPercent(date);
  let floor = 0;
  const fares = {};
  for (const [brand, cents] of Object.entries(offer.fares).sort((a, b) => a[1] - b[1])) {
    fares[brand] = Math.max(Math.round(cents * season / 10000) * 100, floor + 100);
    floor = fares[brand];
  }
  return { ...def, fares: Object.fromEntries(Object.keys(offer.fares).map((k) => [k, fares[k]])), seats: offer.seats, date };
}

function opOf(listing) {
  const m = listing.match(/^([A-Z0-9]{2}\d{1,4})-(\d{4}-\d{2}-\d{2})$/);
  for (const p of PATTERNS.values()) if (p.listings.includes(m[1])) return [p.operating_number, m[2]];
  throw new Error('Unknown listing ' + listing);
}

function createBuilder({ seed, start }) {
  const d = createDriver({ data: seed, now: start });
  const b = {
    d,
    at(t) { if (Date.parse(t) > Date.parse(d.now)) d.advance(t); return b; },
    // Adds explicit flights for listings outside the generated schedule.
    flights(listings) {
      const window = d.raw.schedule;
      const first = Date.parse(window.start_date + 'T00:00:00Z');
      const last = first + window.days * 86400000;
      const add = [];
      for (const l of listings) {
        const [number, date] = opOf(l);
        const t = Date.parse(date + 'T00:00:00Z');
        if (t >= first && t < last) continue;
        if (!d.raw.schedule.flights.some((f) => f.operating_number === number && f.date === date)) add.push(explicit(number, date));
      }
      if (add.length) d.edit((data) => data.schedule.flights.push(...add));
      return b;
    },
    book({ slices, brand, travelers, label, credits }) {
      b.flights(slices.flat());
      const preview = d.call('paleair.bookings.preview', {
        slices: slices.map((ids) => ({ listing_ids: ids })), fare_brand: brand, traveler_ids: travelers, payment_label_id: label,
        ...(credits ? { credit_ids: credits } : {}),
      }).preview;
      return d.call('paleair.bookings.confirm', { preview_id: preview.preview_id }).trip;
    },
    checkin(trip, slice) {
      const t = d.call('paleair.trips.get', { trip_id: trip.trip_id }).trip;
      const seg = t.slices.find((s) => s.slice_index === slice).segments[0];
      b.at(new Date(Date.parse(seg.departs_at) - 3 * 3600000).toISOString());
      return d.call('paleair.checkin.complete', { trip_id: trip.trip_id, slice_index: slice });
    },
    cancel(trip) {
      const p = d.call('paleair.cancel.preview', { trip_id: trip.trip_id }).preview;
      return d.call('paleair.cancel.confirm', { preview_id: p.preview_id });
    },
    get(trip) { return d.call('paleair.trips.get', { trip_id: trip.trip_id }).trip; },
    // The seed keeps business records only: no previews, delivered notices or
    // temporary flights. Counters stay, so new IDs never repeat old ones.
    finish() {
      d.edit((data) => {
        data.schedule.flights = [];
        data.previews = [];
        data.notifications = [];
        data.event_log = [];
        for (const t of data.trips) if (t.booking) t.booking.preview_id = null;
      });
      return d.data;
    },
  };
  return b;
}

function minimal() {
  const b = createBuilder({ seed: baseSeed(), start: '2026-01-10T09:00:00-07:00' });
  const { d } = b;

  // Past trips, 2026.
  const p1 = b.book({ slices: [['PA410-2026-02-06'], ['PA415-2026-02-09']], brand: 'standard', travelers: ['trv-1'], label: 'pl-visa-4417' });
  b.checkin(p1, 0);
  b.checkin(p1, 1);

  b.at('2026-02-20T10:00:00-07:00');
  const p2 = b.book({ slices: [['PA230-2026-03-20']], brand: 'standard', travelers: ['trv-1'], label: 'pl-visa-4417' });
  b.at('2026-03-10T12:00:00-07:00');
  b.cancel(p2); // travel credit tc-1, valid 365 days

  b.at('2026-06-01T20:15:00-07:00');
  const p3 = b.book({ slices: [['PA216-2026-07-03'], ['PA221-2026-07-08']], brand: 'flex', travelers: ['trv-1', 'trv-2'], label: 'pl-mc-2210' });
  b.checkin(p3, 0);
  b.checkin(p3, 1);

  b.at('2026-08-15T11:00:00-07:00');
  const p4 = b.book({ slices: [['PA350-2026-09-20']], brand: 'standard', travelers: ['trv-2'], label: 'pl-visa-4417' });
  b.at('2026-09-01T09:30:00-07:00');
  b.cancel(p4); // travel credit tc-2

  b.at('2026-10-20T08:45:00-07:00');
  const p5 = b.book({ slices: [['PA7403-2026-11-12']], brand: 'flex', travelers: ['trv-3'], label: 'pl-visa-4417' });
  d.call('paleair.services.request', { trip_id: p5.trip_id, traveler_id: 'trv-3', service_code: 'WCHR' });
  b.checkin(p5, 0);

  // Upcoming trips, inside the generated schedule (2027-02-15 for 14 days).
  b.at('2027-01-20T10:00:00-07:00');
  const tb = b.book({ slices: [['PA7402-2027-02-22']], brand: 'flex', travelers: ['trv-3'], label: 'pl-visa-4417' });
  d.call('paleair.services.request', { trip_id: tb.trip_id, traveler_id: 'trv-3', service_code: 'WCHR' });

  b.at('2027-02-08T19:30:00-07:00');
  const ta = b.book({ slices: [['PA218-2027-02-22'], ['PA219-2027-02-26']], brand: 'standard', travelers: ['trv-1', 'trv-2'], label: 'pl-visa-4417' });
  const seg0 = b.get(ta).slices[0].segments[0].segment_id;
  const map = d.call('paleair.seats.map', { trip_id: ta.trip_id, segment_id: seg0 });
  const row = map.rows.find((r) => r.row >= 10 && ['A', 'B'].every((l) => r.seats.find((s) => s.seat === r.row + l).status === 'available'));
  d.call('paleair.seats.select', { trip_id: ta.trip_id, segment_id: seg0, assignments: [{ traveler_id: 'trv-1', seat: row.row + 'A' }, { traveler_id: 'trv-2', seat: row.row + 'B' }] });
  d.call('paleair.bags.set', { trip_id: ta.trip_id, traveler_id: 'trv-1', checked_bags: 1 });

  b.at('2027-02-14T12:00:00-07:00');
  b.book({ slices: [['PA301-2027-02-22']], brand: 'standard', travelers: ['trv-4'], label: 'pl-visa-4417' });

  return b.finish();
}

function write(rel, value, check) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const file = path.join(ROOT, rel);
  if (check) return fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text ? null : rel;
  fs.writeFileSync(file, text);
  return null;
}

// Provenance for the fixture (contribution/dataset.json): its people and trips
// are generated; its network is the one calibrated to the united.com anchor,
// and the GUI's photographs are listed as reused sources.
function contributionDataset(seed) {
  const { anchorSource, calibratedSource, photoSources } = require('./sources.cjs');
  return {
    schema_version: 'pale.dataset.v1',
    dataset_id: 'paleair-minimal',
    version: '2.0.0',
    description: 'PaleAir fixture: an invented airline network whose schedule and fares are calibrated to values read from united.com in December 2026, a 14-day generated schedule and one account\'s trips, travel credits and saved travelers, written by running the App\'s own tools. Not a benchmark task.',
    record_source_ids: ['generated', 'calibrated-network'],
    sources: [{
      source_id: 'generated',
      kind: 'synthetic',
      description: 'Invented people; past and upcoming trips booked, checked in and canceled through PaleAir\'s tools on a simulated clock. No real booking, payment or personal data.',
      uri: null,
      license: 'MIT',
      usage: 'permitted',
      collection: null,
      generation: {
        method: 'scripted',
        tool: 'scripts/build-fixture.cjs',
        tool_version: '2.0.0',
        seed: null,
        parameters: { schedule_start: seed.schedule.start_date, schedule_days: seed.schedule.days, history_from: '2026-01-10' },
      },
    }, calibratedSource(), anchorSource(), ...photoSources()],
    transformations: [
      'The schedule patterns and fares come from data/anchor/calibration.json, fitted to the united.com anchor by scripts/calibrate.cjs.',
      'Temporary explicit flights for past dates are removed after booking; past trips keep their booked times.',
      'Previews, notification records and the event log are cleared from the seed; ID counters are kept.',
    ],
    expected_counts: { records: require('../plugin.cjs').records(seed).length, assets: 0 },
    quality_policy: { duplicate_records: 'reject', duplicate_assets: 'reject', missing_assets: 'allow_declared' },
    review: { status: 'pending', reviewer: null, notes: 'Automated checks do not replace human review of realism and variation, or of the reuse terms of the united.com values and the photographs.' },
  };
}

// examples/task-data/ holds byte copies of the fixture files, as the starting
// point a Task replaces.
const TASK_DATA = [
  ['fixtures/minimal.json', 'examples/task-data/seed.json'],
  ['fixtures/binding.json', 'examples/task-data/binding.json'],
  ['fixtures/policies.json', 'examples/task-data/policies.json'],
];

function copyTaskData(check) {
  const drift = [];
  for (const [from, to] of TASK_DATA) {
    const bytes = fs.readFileSync(path.join(ROOT, from));
    const file = path.join(ROOT, to);
    if (check) {
      if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) drift.push(to);
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
    }
  }
  return drift;
}

module.exports = { createBuilder, explicit, minimal, copyTaskData, contributionDataset, TASK_DATA };
if (require.main === module) {
  const check = process.argv.includes('--check');
  const seed = minimal();
  const drift = [write('fixtures/minimal.json', seed, check), ...copyTaskData(check), write('contribution/dataset.json', contributionDataset(seed), check)].filter(Boolean);
  if (drift.length) {
    console.error('Fixture drift: ' + drift.join(', ') + '. Run node scripts/build-fixture.cjs');
    process.exit(1);
  }
  console.log(check ? 'fixtures/minimal.json, examples/task-data/ and contribution/dataset.json match their sources.' : 'Wrote fixtures/minimal.json, examples/task-data/ and contribution/dataset.json');
}
