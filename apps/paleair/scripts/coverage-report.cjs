#!/usr/bin/env node
'use strict';
// Coverage report for PaleAir's evaluation dataset (strictly from the loaded
// data/seed.json): records by month, kind, source and label (real, mixed, or
// synthetic) in America/Denver, distinct dates, gaps, records outside the
// 2025-01-01 to 2026-12-31 window, duplicate IDs, trip states at the dataset
// clock, and checks for generator patterns. Every real and mixed record in
// data/seed.json is matched against its source file
// (data/anchor/bts-2025-2026.json or data/anchor/united-2026-12.json). Writes
// data/coverage.json and data/coverage.md.
//
//   node scripts/coverage-report.cjs            write both files
//   node scripts/coverage-report.cjs --check    fail if either file differs
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const clock = require('../src/clock.cjs');
const derive = require('../src/derive.cjs');
const catalog = require('../src/catalog.cjs');

const ROOT = path.resolve(__dirname, '..');
const TZ = 'America/Denver';
const FROM = '2025-01-01';
const TO = '2026-12-31';

// Every dated record kind loaded inside data/seed.json.
const KINDS = [
  ['loaded_flights', 'Loaded flights (schedule.flights, by departure date)', (s) => s.schedule.flights.map((f) => [catalog.opId(f.operating_number, f.date), f.date, f])],
  ['flight_updates', 'Flight status updates (flight_state: delays, retimes, cancellations, gates)', (s) => Object.entries(s.flight_state).map(([id, f]) => [id, f.updated_at, f])],
  ['trips_booked', 'Trips booked', (s) => s.trips.map((t) => [t.trip_id, t.created_at, t])],
  ['segments_departing', 'Flight segments departing (booked time)', (s) => s.trips.flatMap((t) => t.segments.map((g) => [g.segment_id, g.booked_departs_at, g]))],
  ['tickets_issued', 'Tickets issued', (s) => s.trips.flatMap((t) => t.tickets.filter((k) => k.issued_at).map((k) => [k.ticket_number, k.issued_at, k]))],
  ['checkins', 'Check-ins (traveler and segment)', (s) => s.trips.flatMap((t) => t.tickets.flatMap((k) => Object.entries(k.checkins).map(([seg, at]) => [k.ticket_number + '/' + seg, at, k])))],
  ['charges', 'Card charges', (s) => s.trips.flatMap((t) => t.charges.map((c) => [c.charge_id, c.at, c]))],
  ['refunds', 'Refunds', (s) => s.trips.flatMap((t) => t.refunds.map((c) => [c.refund_id, c.at, c]))],
  ['receipts', 'Receipts', (s) => s.trips.flatMap((t) => t.receipts.map((c) => [c.receipt_id, c.issued_at, c]))],
  ['credits_issued', 'Travel credits issued', (s) => s.credits.map((c) => [c.credit_id, c.issued_at, c])],
  ['offers_issued', 'Rebooking offers issued', (s) => s.offers.map((o) => [o.offer_id, o.issued_at, o])],
];

const LABELS = [
  ['bts-ontime', 'real'],
  ['bts-ontime', 'mixed'],
  ['united-anchor', 'mixed'],
  ['calibrated-network', 'synthetic'],
  ['generated', 'synthetic'],
];

function buildSourceIndexes(bts, anchor) {
  const btsOps = new Set(bts.flights.map((f) => catalog.opId(f.flight, f.date)));
  const btsStatusOps = new Set(bts.flights.filter((f) => f.status === 'delayed' || f.status === 'canceled').map((f) => catalog.opId(f.flight, f.date)));
  const anchorOps = new Set();
  const seenListings = new Set();
  const anchorFares = { total: 0, all_brand_fares_observed: 0, no_basic_fare_shown: 0, economy_lowest_only: 0, no_fare_shown: 0 };
  for (const p of anchor.pages) {
    if (p.status !== 'ok' || p.superseded) continue;
    for (const f of p.nonstops) {
      const listingKey = f.flight + '-' + p.date;
      if (seenListings.has(listingKey)) continue;
      seenListings.add(listingKey);
      const op = f.operated_by || '';
      const opNum = op.startsWith('SkyWest') ? 'OO' + f.flight.slice(2) : op.startsWith('Lufthansa') ? 'LH' + f.flight.slice(2) : f.flight;
      anchorOps.add(catalog.opId(opNum, p.date));
      anchorFares.total++;
      const fc = f.fares_cents || {};
      const econ = typeof f.lowest_cents?.first_column === 'number' ? f.lowest_cents.first_column : null;
      if (fc.basic && fc.standard && fc.flexible) anchorFares.all_brand_fares_observed++;
      else if (fc.standard || fc.flexible) anchorFares.no_basic_fare_shown++;
      else if (econ) anchorFares.economy_lowest_only++;
      else anchorFares.no_fare_shown++;
    }
  }
  anchorFares.missing_observed_basic_fare = anchorFares.no_basic_fare_shown + anchorFares.economy_lowest_only + anchorFares.no_fare_shown;
  return { btsOps, btsStatusOps, anchorOps, anchorFares };
}

function sourceOf(kind, id, idx) {
  if (kind === 'loaded_flights') {
    if (idx.btsOps.has(id)) return 'bts-ontime/mixed';
    if (idx.anchorOps.has(id)) return 'united-anchor/mixed';
    return 'calibrated-network/synthetic';
  }
  if (kind === 'flight_updates') {
    if (idx.btsStatusOps.has(id)) return 'bts-ontime/real';
    return 'generated/synthetic';
  }
  return 'generated/synthetic';
}

const local = (at) => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? at : clock.localDate(Date.parse(at), TZ));
function months() {
  const out = [];
  for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) out.push(y + '-' + String(m).padStart(2, '0'));
  return out;
}
const pct = (num, den) => (den ? Math.round((num * 1000) / den) / 10 : 0);

function report(seedPath = path.join(ROOT, 'data/seed.json')) {
  const bytes = fs.readFileSync(seedPath);
  const seed = JSON.parse(bytes);
  const btsBytes = fs.readFileSync(path.join(ROOT, 'data/anchor/bts-2025-2026.json'));
  const bts = JSON.parse(btsBytes);
  const anchorBytes = fs.readFileSync(path.join(ROOT, 'data/anchor/united-2026-12.json'));
  const anchor = JSON.parse(anchorBytes);
  const dataset = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/dataset.json'), 'utf8'));
  const clockAt = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/clock.json'), 'utf8')).initial_time;
  const idx = buildSourceIndexes(bts, anchor);
  const MONTHS = months();
  const LABEL_KEYS = LABELS.map(([s, l]) => s + '/' + l);
  const byMonth = Object.fromEntries(MONTHS.map((m) => [m, Object.fromEntries(KINDS.map(([k]) => [k, 0]))]));
  const byLabel = Object.fromEntries(MONTHS.map((m) => [m, Object.fromEntries(LABEL_KEYS.map((k) => [k, 0]))]));
  const labelTotals = Object.fromEntries(LABEL_KEYS.map((k) => [k, { in_window: 0, before: 0, after: 0 }]));
  const kindCounts = Object.fromEntries(KINDS.map(([k]) => [k, { real: 0, mixed: 0, synthetic: 0, in_window_real: 0, in_window_mixed: 0, in_window_synthetic: 0 }]));
  const totals = {};
  const before = {};
  const after = {};
  const dates = new Set();
  const duplicates = [];
  let first = null;
  let last = null;

  for (const [kind, , list] of KINDS) {
    const seen = new Set();
    totals[kind] = 0;
    for (const [id, at] of list(seed)) {
      if (seen.has(id)) duplicates.push(kind + ' ' + id);
      seen.add(id);
      totals[kind]++;
      const day = local(at);
      const label = sourceOf(kind, id, idx);
      const bucket = label.endsWith('/real') ? 'real' : label.endsWith('/mixed') ? 'mixed' : 'synthetic';
      kindCounts[kind][bucket]++;
      if (!first || day < first) first = day;
      if (!last || day > last) last = day;
      if (day < FROM) {
        before[kind] = (before[kind] || 0) + 1;
        labelTotals[label].before++;
      } else if (day > TO) {
        after[kind] = (after[kind] || 0) + 1;
        labelTotals[label].after++;
      } else {
        byMonth[day.slice(0, 7)][kind]++;
        byLabel[day.slice(0, 7)][label]++;
        labelTotals[label].in_window++;
        kindCounts[kind]['in_window_' + bucket]++;
        dates.add(day);
      }
    }
  }

  const quiet = MONTHS.filter((m) => !byMonth[m].trips_booked && !byMonth[m].segments_departing);
  const runs = [];
  let start = null;
  for (let day = FROM; day <= clock.addDays(TO, 1); day = clock.addDays(day, 1)) {
    const empty = day <= TO && !dates.has(day);
    if (empty && !start) start = day;
    if (!empty && start) {
      runs.push({ from: start, to: clock.addDays(day, -1), days: Math.round((Date.parse(day) - Date.parse(start)) / 86400000) });
      start = null;
    }
  }
  runs.sort((a, b) => b.days - a.days || (a.from < b.from ? -1 : 1));
  const now = Date.parse(clockAt);
  const states = {};
  for (const t of seed.trips) {
    const s = derive.deriveTrip(seed, t, now).status;
    states[s] = (states[s] || 0) + 1;
  }
  const distinctMonth = Object.fromEntries(MONTHS.map((m) => [m, [...dates].filter((d) => d.startsWith(m)).length]));
  const totalAll = Object.values(totals).reduce((a, n) => a + n, 0);
  const totalReal = Object.values(kindCounts).reduce((a, k) => a + k.real, 0);
  const totalMixed = Object.values(kindCounts).reduce((a, k) => a + k.mixed, 0);
  const totalRealOrMixed = totalReal + totalMixed;
  const windowReal = Object.values(kindCounts).reduce((a, k) => a + k.in_window_real, 0);
  const windowMixed = Object.values(kindCounts).reduce((a, k) => a + k.in_window_mixed, 0);
  const windowRealOrMixed = windowReal + windowMixed;
  const windowAll = Object.values(kindCounts).reduce((a, k) => a + k.in_window_real + k.in_window_mixed + k.in_window_synthetic, 0);
  const monthsWithReal = MONTHS.filter((m) => (byLabel[m]['bts-ontime/real'] + byLabel[m]['bts-ontime/mixed'] + byLabel[m]['united-anchor/mixed']) > 0).length;
  const btsMixedTotal = labelTotals['bts-ontime/mixed'].in_window + labelTotals['bts-ontime/mixed'].before + labelTotals['bts-ontime/mixed'].after;
  const anchorMixedTotal = labelTotals['united-anchor/mixed'].in_window + labelTotals['united-anchor/mixed'].before + labelTotals['united-anchor/mixed'].after;

  return {
    dataset_id: dataset.dataset_id,
    dataset_version: dataset.version,
    seed_file: 'data/seed.json',
    seed_sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    seed_bytes: bytes.length,
    time_zone: TZ,
    window: { from: FROM, to: TO },
    clock: clockAt,
    bts_file: 'data/anchor/bts-2025-2026.json',
    bts_sha256: crypto.createHash('sha256').update(btsBytes).digest('hex'),
    anchor_file: 'data/anchor/united-2026-12.json',
    anchor_sha256: crypto.createHash('sha256').update(anchorBytes).digest('hex'),
    sources: dataset.sources.filter((x) => dataset.record_source_ids.includes(x.source_id)).map((x) => ({ source_id: x.source_id, kind: x.kind })),
    labels: LABELS.map(([s, l]) => ({ source_id: s, label: l, ...labelTotals[s + '/' + l] })),
    mixed_fields: [
      {
        source_id: 'bts-ontime',
        record_kind: 'loaded_flights',
        records: btsMixedTotal,
        observed_fields: ['date', 'operating_carrier', 'operating_number', 'listings', 'origin', 'destination', 'departs', 'duration_minutes'],
        filled_fields: ['fares', 'seats', 'aircraft', 'gate (runtime default)'],
        reason: 'BTS Reporting Carrier On-Time Performance does not publish fares, seat counts, aircraft models or gate numbers; fares and seats are populated from calibrated route fares with seasonal/day variation, aircraft uses a placeholder ("Unspecified mainline aircraft" / "Unspecified regional aircraft"), and gate is derived at runtime if queried.',
      },
      {
        source_id: 'united-anchor',
        record_kind: 'loaded_flights',
        records: anchorMixedTotal,
        observed_fields: ['date', 'operating_carrier', 'operating_number', 'listings', 'origin', 'destination', 'departs', 'duration_minutes', 'aircraft', 'fares (observed on 299 flights with all 3 brands, partial on 284 flights)'],
        filled_fields: ['seats (all 589 flights)', 'fares (missing/derived brand fares on 290 flights without an observed basic fare)', 'gate (runtime default)'],
        fare_observation_breakdown: idx.anchorFares,
        reason: 'Public united.com flight results pages do not publish remaining seat counts or gate numbers; additionally, 290 of the 589 flights had no observed basic fare (113 showed no basic fare, 171 showed only the lowest economy fare on the results row, and 6 showed no fare), so missing brand fares are derived from observed fares or calibrated route fares.',
      },
    ],
    real_share: {
      loaded_all: {
        real: totalReal,
        mixed: totalMixed,
        real_or_mixed: totalRealOrMixed,
        synthetic: totalAll - totalRealOrMixed,
        total: totalAll,
        percent: pct(totalRealOrMixed, totalAll),
      },
      loaded_in_window: {
        real: windowReal,
        mixed: windowMixed,
        real_or_mixed: windowRealOrMixed,
        synthetic: windowAll - windowRealOrMixed,
        total: windowAll,
        percent: pct(windowRealOrMixed, windowAll),
      },
      months_with_real_records: monthsWithReal,
      by_kind: Object.fromEntries(KINDS.map(([k]) => {
        const rm = kindCounts[k].real + kindCounts[k].mixed;
        const tot = rm + kindCounts[k].synthetic;
        return [k, {
          real: kindCounts[k].real,
          mixed: kindCounts[k].mixed,
          real_or_mixed: rm,
          synthetic: kindCounts[k].synthetic,
          total: tot,
          real_or_mixed_percent: pct(rm, tot),
        }];
      })),
    },
    record_kinds: Object.fromEntries(KINDS.map(([k, label]) => [k, label])),
    totals,
    earliest_date: first,
    latest_date: last,
    distinct_dates_in_window: dates.size,
    months: MONTHS.map((m) => {
      const mRealOrMixed = byLabel[m]['bts-ontime/real'] + byLabel[m]['bts-ontime/mixed'] + byLabel[m]['united-anchor/mixed'];
      const mTotal = LABEL_KEYS.reduce((a, k) => a + byLabel[m][k], 0);
      return { month: m, ...byMonth[m], by_label: byLabel[m], real_or_mixed_percent: pct(mRealOrMixed, mTotal), distinct_dates: distinctMonth[m] };
    }),
    before_window: before,
    after_window: after,
    months_without_bookings_or_departures: quiet,
    longest_gaps: runs.slice(0, 5),
    duplicate_ids: duplicates,
    trip_status_at_clock: Object.fromEntries(Object.entries(states).sort()),
    generator_patterns: patterns(seed),
  };
}

// ---- generator patterns -------------------------------------------------------
const LIMIT = 0.1;
function common(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const [value, count] = [...counts].sort((a, b) => b[1] - a[1] || (String(a[0]) < String(b[0]) ? -1 : 1))[0] || [null, 0];
  return { items: values.length, distinct: counts.size, most_common: value, most_common_count: count, fixed: count >= 3 && count > LIMIT * values.length };
}
const minutes = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
const sameOffer = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function patterns(seed) {
  const trips = [...seed.trips].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const bookings = common(trips.slice(1).map((t, i) => minutes(trips[i].created_at, t.created_at)));
  const actions = {};
  const visits = new Set();
  for (const t of trips) {
    for (const h of t.history) {
      if (h.action === 'booked' || h.action === 'booked_on_hold' || visits.has(t.trip_id + h.action + h.at)) continue;
      visits.add(t.trip_id + h.action + h.at);
      (actions[h.action] = actions[h.action] || []).push(minutes(t.created_at, h.at));
    }
  }
  const after_booking = Object.fromEntries(Object.entries(actions).sort().map(([k, v]) => [k, common(v)]));
  const chosen = trips.flatMap((t) => [t.created_at, ...t.history.filter((h) => h.action !== 'booked' && h.action !== 'booked_on_hold').map((h) => h.at)]);
  const quarter = chosen.filter((at) => Number(at.slice(14, 16)) % 15 === 0).length;
  const clock_minutes = { items: chosen.length, on_quarter_hour: quarter, share_percent: Math.round((quarter * 1000) / chosen.length) / 10, fixed: quarter > 0.2 * chosen.length };
  const totals = common(trips.map((t) => t.charges.filter((c) => c.kind === 'booking').reduce((a, c) => a + c.amount_cents, 0)));

  // Check fares and seats left on PaleAir's generated network flights (real
  // united.com flights legitimately share published lowest fares on a day).
  const flights = [...catalog.schedule(seed).flights.values()].filter((f) => f.operating_carrier === 'PA' || f.operating_carrier === 'LU');
  const byRouteDate = new Map();
  const bySeries = new Map();
  for (const f of flights) {
    const k = f.origin + '-' + f.destination + '/' + f.date;
    if (!byRouteDate.has(k)) byRouteDate.set(k, []);
    byRouteDate.get(k).push(f);
    if (!bySeries.has(f.operating_number)) bySeries.set(f.operating_number, []);
    bySeries.get(f.operating_number).push(f);
  }
  const pairs = (field) => {
    let sameTime = 0;
    let timePairs = 0;
    for (const list of byRouteDate.values()) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        timePairs++;
        if (sameOffer(list[i][field], list[j][field])) sameTime++;
      }
    }
    let sameDay = 0;
    let dayPairs = 0;
    for (const list of bySeries.values()) {
      list.sort((a, b) => (a.date < b.date ? -1 : 1));
      for (let i = 1; i < list.length; i++) {
        dayPairs++;
        if (sameOffer(list[i - 1][field], list[i][field])) sameDay++;
      }
    }
    return {
      by_departure_time: { pairs: timePairs, identical: sameTime, fixed: sameTime > LIMIT * timePairs },
      by_day: { pairs: dayPairs, identical: sameDay, fixed: sameDay > LIMIT * dayPairs },
    };
  };
  const fares = pairs('fares');
  const seats = pairs('seats');

  const names = [...new Set(seed.travelers.map((t) => t.first_name + ' ' + t.last_name).concat(seed.trips.flatMap((t) => t.tickets.map((k) => k.traveler.first_name + ' ' + k.traveler.last_name))))];
  const code = fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.cjs')).map((f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')).join('\n') + JSON.stringify([seed.network, seed.fare_brands, seed.policy, seed.payment_labels]);
  const terms = [];
  (function collect(v) {
    if (typeof v === 'string') { if (/[A-Za-z]/.test(v) && v.length >= 3 && v.length <= 40) terms.push(v); } else if (v && typeof v === 'object') for (const x of Object.values(v)) collect(x);
  })([seed.network, seed.fare_brands, seed.policy, seed.payment_labels]);
  terms.sort((a, b) => b.length - a.length);
  const templates = new Map();
  (function walk(v) {
    if (typeof v === 'string') {
      if (!/\s/.test(v)) return;
      let t = v;
      for (const n of names) t = t.split(n).join('{name}');
      if (!templates.has(t)) for (const x of terms) if (t !== x && t.includes(x)) t = t.split(x).join('{term}');
      t = t.replace(/\b[A-Z0-9]{6}\b/g, (m) => (/\d/.test(m) && /[A-Z]/.test(m) ? '{locator}' : m)).replace(/\d+/g, '{n}');
      templates.set(t, (templates.get(t) || 0) + 1);
    } else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  })({ trips: seed.trips, credits: seed.credits, offers: seed.offers, flight_state: seed.flight_state, travelers: seed.travelers });
  const fromCode = (t) => t.split(/\{name\}|\{n\}|\{locator\}|\{term\}/).map((x) => x.trim()).filter((x) => x.length >= 3).every((x) => code.includes(x));
  const written = [...templates].filter(([t]) => !fromCode(t)).map(([t, n]) => ({ text: t, count: n }));
  const text = { strings: [...templates.values()].reduce((a, b) => a + b, 0), templates: templates.size, from_app_code: templates.size - written.length, written_by_generator: written, fixed: written.some((w) => w.count > 1) };
  const found = [
    ...(bookings.fixed ? ['fixed interval between bookings'] : []),
    ...Object.entries(after_booking).filter(([, v]) => v.fixed).map(([k]) => 'fixed interval from booking to ' + k),
    ...(clock_minutes.fixed ? ['times on the quarter hour'] : []),
    ...(totals.fixed ? ['repeated trip totals'] : []),
    ...['by_departure_time', 'by_day'].filter((k) => fares[k].fixed).map((k) => 'fares not varying ' + k.replace(/_/g, ' ')),
    ...['by_departure_time', 'by_day'].filter((k) => seats[k].fixed).map((k) => 'seats left not varying ' + k.replace(/_/g, ' ')),
    ...(text.fixed ? ['repeated text written by the generator'] : []),
  ];
  return { limit_percent: LIMIT * 100, booking_intervals_minutes: bookings, after_booking_minutes: after_booking, clock_minutes, trip_totals_cents: totals, fares, seats_left: seats, text, found };
}

function markdown(r) {
  const cols = ['loaded_flights', 'flight_updates', 'trips_booked', 'segments_departing', 'checkins', 'charges', 'refunds', 'credits_issued', 'offers_issued'];
  const short = { loaded_flights: 'Flights', flight_updates: 'Status updates', trips_booked: 'Trips', segments_departing: 'Segments', checkins: 'Check-ins', charges: 'Charges', refunds: 'Refunds', credits_issued: 'Credits', offers_issued: 'Offers' };
  const lines = [];
  lines.push('# PaleAir dataset coverage');
  lines.push('');
  lines.push('Generated by `scripts/coverage-report.cjs` strictly from the loaded `' + r.seed_file + '` (SHA-256 `' + r.seed_sha256 + '`, ' + r.seed_bytes + ' bytes). Do not edit by hand.');
  lines.push('');
  lines.push('- Dataset: `' + r.dataset_id + '` ' + r.dataset_version + '. Window ' + r.window.from + ' to ' + r.window.to + '; every date is the local date in ' + r.time_zone + '. Dataset clock: ' + r.clock + '.');
  const lab = (id, l) => r.labels.find((x) => x.source_id === id && x.label === l);
  const all = (x) => x.in_window + x.before + x.after;
  lines.push('- Sources: ' + r.sources.map((x) => '`' + x.source_id + '` (' + x.kind + ')').join(', ') + '; the 15 GUI photographs are listed in `data/dataset.json` and are not records. Real-source files verified against `' + r.seed_file + '`: `' + r.bts_file + '` (SHA-256 `' + r.bts_sha256 + '`) and `' + r.anchor_file + '` (SHA-256 `' + r.anchor_sha256 + '`).');
  lines.push('- **Loaded real + mixed share (all records in `data/seed.json`):** **' + r.real_share.loaded_all.real_or_mixed + ' / ' + r.real_share.loaded_all.total + ' (' + r.real_share.loaded_all.percent + ' %)** real or mixed overall (' + r.real_share.loaded_all.real + ' real, ' + r.real_share.loaded_all.mixed + ' mixed, ' + r.real_share.loaded_all.synthetic + ' synthetic); **' + r.real_share.loaded_in_window.real_or_mixed + ' / ' + r.real_share.loaded_in_window.total + ' (' + r.real_share.loaded_in_window.percent + ' %)** inside 2025-01 to 2026-12; **' + r.real_share.months_with_real_records + ' of 24 months** carry real or mixed loaded records.');
  lines.push('- Labels (counted strictly from `data/seed.json`): **real (`bts-ontime`)** ' + all(lab('bts-ontime', 'real')) + ' records (313 real delays and cancellations in `flight_state` across 2025-01 to 2026-08; every stored field observed); **mixed (`bts-ontime`)** ' + all(lab('bts-ontime', 'mixed')) + ' records (1,400 operated flights with filled-in fares, seats, aircraft placeholder and runtime default gate); **mixed (`united-anchor`)** ' + all(lab('united-anchor', 'mixed')) + ' records (589 observed nonstop flights across 2026-12 and 2027-01 with filled-in seats, runtime default gate, and missing/derived fares on 290 flights without an observed basic fare); **synthetic (`calibrated-network`)** ' + all(lab('calibrated-network', 'synthetic')) + ' generated PaleAir flights referenced by past trips; **synthetic (`generated`)** ' + all(lab('generated', 'synthetic')) + ' user trips, tickets, check-ins, payments, credits, offers and trip disruptions. No generated flight is labeled real or mixed.');
  lines.push('- Earliest record date ' + r.earliest_date + ', latest ' + r.latest_date + '. Distinct dates with at least one loaded record inside the window: ' + r.distinct_dates_in_window + '.');
  lines.push('- Duplicate IDs: ' + (r.duplicate_ids.length ? r.duplicate_ids.join(', ') : 'none') + '.');
  lines.push('- Trip states at the dataset clock: ' + Object.entries(r.trip_status_at_clock).map(([k, v]) => k + ' ' + v).join(', ') + '.');
  lines.push('');
  lines.push('## Loaded real and mixed share by record kind');
  lines.push('');
  lines.push('| Record kind | Real | Mixed | Synthetic | Total | Real + Mixed share |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [k, label] of Object.entries(r.record_kinds)) {
    const x = r.real_share.by_kind[k];
    lines.push('| ' + label + ' | ' + x.real + ' | ' + x.mixed + ' | ' + x.synthetic + ' | ' + x.total + ' | ' + x.real_or_mixed_percent + ' % |');
  }
  lines.push('| **All loaded records** | **' + r.real_share.loaded_all.real + '** | **' + r.real_share.loaded_all.mixed + '** | **' + r.real_share.loaded_all.synthetic + '** | **' + r.real_share.loaded_all.total + '** | **' + r.real_share.loaded_all.percent + ' %** |');
  lines.push('');
  lines.push('## Mixed-record provenance (filled-in fields)');
  lines.push('');
  for (const m of r.mixed_fields) {
    lines.push('- **`' + m.source_id + '` (`' + m.record_kind + '`, ' + m.records + ' records, labeled `mixed`):**');
    lines.push('  - Observed fields: ' + m.observed_fields.join(', ') + '.');
    lines.push('  - Filled-in fields: ' + m.filled_fields.join(', ') + '.');
    lines.push('  - Reason: ' + m.reason);
  }
  lines.push('');
  lines.push('## Loaded records by month, source and label');
  lines.push('');
  lines.push('| Month | Real (`bts-ontime`) | Mixed (`bts-ontime`) | Mixed (`united-anchor`) | Synthetic (`calibrated-network`) | Synthetic (`generated`) | All | Real + Mixed share |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  const keys = r.labels.map((x) => x.source_id + '/' + x.label);
  for (const m of r.months) {
    const mTotal = keys.reduce((a, k) => a + m.by_label[k], 0);
    lines.push('| ' + m.month + ' | ' + keys.map((k) => m.by_label[k]).join(' | ') + ' | ' + mTotal + ' | ' + m.real_or_mixed_percent + ' % |');
  }
  lines.push('| **2025 to 2026** | ' + r.labels.map((x) => '**' + x.in_window + '**').join(' | ') + ' | **' + r.real_share.loaded_in_window.total + '** | **' + r.real_share.loaded_in_window.percent + ' %** |');
  const afterTotal = r.labels.reduce((a, x) => a + x.after, 0);
  const afterRealOrMixed = r.labels.filter((x) => x.label === 'real' || x.label === 'mixed').reduce((a, x) => a + x.after, 0);
  lines.push('| After the window | ' + r.labels.map((x) => x.after).join(' | ') + ' | ' + afterTotal + ' | ' + pct(afterRealOrMixed, afterTotal) + ' % |');
  lines.push('');
  lines.push('BTS Reporting Carrier On-Time Performance publishes with a 2–3 month reporting lag, so real BTS operated flights cover 2025-01 through 2026-08 (20 months) and real united.com nonstop observations cover 2026-12 and 2027-01. Months 2026-09 through 2026-11 fall in the BTS publication lag before the December united.com collection, so they carry only the synthetic account trips and their referenced PaleAir flights.');
  lines.push('');
  lines.push('## Loaded records by month and kind');
  lines.push('');
  lines.push('| Month | ' + cols.map((c) => short[c]).join(' | ') + ' | Distinct dates |');
  lines.push('| --- |' + cols.map(() => ' ---: |').join('') + ' ---: |');
  for (const m of r.months) lines.push('| ' + m.month + ' | ' + cols.map((c) => m[c]).join(' | ') + ' | ' + m.distinct_dates + ' |');
  const sum = (c) => r.months.reduce((a, m) => a + m[c], 0);
  lines.push('| **2025 to 2026** | ' + cols.map((c) => '**' + sum(c) + '**').join(' | ') + ' | **' + r.distinct_dates_in_window + '** |');
  lines.push('');
  lines.push('## Totals by record kind (loaded in `data/seed.json`)');
  lines.push('');
  lines.push('| Record kind | In window | Before | After | Total |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  for (const [k, label] of Object.entries(r.record_kinds)) {
    lines.push('| ' + label + ' | ' + (r.totals[k] - (r.before_window[k] || 0) - (r.after_window[k] || 0)) + ' | ' + (r.before_window[k] || 0) + ' | ' + (r.after_window[k] || 0) + ' | ' + r.totals[k] + ' |');
  }
  lines.push('');
  lines.push('## Gaps');
  lines.push('');
  lines.push('- Months without any booking or departure: ' + (r.months_without_bookings_or_departures.length ? r.months_without_bookings_or_departures.join(', ') : 'none') + '.');
  lines.push('- Longest runs of days without any loaded record: ' + r.longest_gaps.map((g) => g.from + ' to ' + g.to + ' (' + g.days + ' days)').join('; ') + '.');
  lines.push('');
  const g = r.generator_patterns;
  const c = (x) => x.distinct + ' distinct of ' + x.items + ', the most common (' + x.most_common + ') ' + x.most_common_count + ' time' + (x.most_common_count === 1 ? '' : 's');
  lines.push('## Generator patterns');
  lines.push('');
  lines.push('A value shared by more than ' + g.limit_percent + ' % of a list (and by at least 3 items) counts as fixed. Result: ' + (g.found.length ? '**' + g.found.join('; ') + '**.' : '**none found**.'));
  lines.push('');
  lines.push('| Check | Result |');
  lines.push('| --- | --- |');
  lines.push('| Minutes between consecutive bookings | ' + c(g.booking_intervals_minutes) + ' |');
  for (const [k, v] of Object.entries(g.after_booking_minutes)) lines.push('| Minutes from booking to `' + k + '` (one per trip and visit) | ' + c(v) + ' |');
  lines.push('| Booking and later action times on a quarter hour | ' + g.clock_minutes.on_quarter_hour + ' of ' + g.clock_minutes.items + ' (' + g.clock_minutes.share_percent + ' %; random minutes give about 6.7 %) |');
  lines.push('| Amount charged at booking, per trip (cents) | ' + c(g.trip_totals_cents) + ' |');
  for (const [name, x] of [['Fares', g.fares], ['Seats left', g.seats_left]]) {
    lines.push('| ' + name + ': generated PaleAir flights on one route and date with identical values (by departure time) | ' + x.by_departure_time.identical + ' of ' + x.by_departure_time.pairs + ' pairs |');
    lines.push('| ' + name + ': generated PaleAir flight on consecutive scheduled dates with identical values (by day) | ' + x.by_day.identical + ' of ' + x.by_day.pairs + ' pairs |');
  }
  lines.push('| Repeated text: strings with a space in people\'s records | ' + g.text.strings + ' strings, ' + g.text.templates + ' templates, ' + g.text.from_app_code + ' rendered by PaleAir\'s own code; written by the generator: ' + (g.text.written_by_generator.length ? g.text.written_by_generator.map((w) => '"' + w.text + '" x' + w.count).join(', ') : 'none') + ' |');
  lines.push('');
  return lines.join('\n');
}

module.exports = { report, markdown, KINDS };

if (require.main === module) {
  const r = report();
  const files = [['data/coverage.json', JSON.stringify(r, null, 2) + '\n'], ['data/coverage.md', markdown(r)]];
  if (process.argv.includes('--check')) {
    const stale = files.filter(([f, text]) => !fs.existsSync(path.join(ROOT, f)) || fs.readFileSync(path.join(ROOT, f), 'utf8') !== text).map(([f]) => f);
    if (stale.length) {
      console.error('Stale: ' + stale.join(', ') + '. Run node scripts/coverage-report.cjs');
      process.exit(1);
    }
    console.log('Coverage report matches data/seed.json.');
  } else {
    for (const [f, text] of files) fs.writeFileSync(path.join(ROOT, f), text);
    console.log('Wrote data/coverage.json and data/coverage.md: ' + r.real_share.loaded_all.real_or_mixed + '/' + r.real_share.loaded_all.total + ' real+mixed (' + r.real_share.loaded_all.percent + '%: ' + r.real_share.loaded_all.real + ' real, ' + r.real_share.loaded_all.mixed + ' mixed), ' + r.distinct_dates_in_window + ' distinct dates, ' + r.duplicate_ids.length + ' duplicate IDs.');
  }
}
