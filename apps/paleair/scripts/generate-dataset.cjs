#!/usr/bin/env node
'use strict';
// Generates PaleAir's evaluation dataset (data/seed.json): real historical
// U.S. DOT BTS operated flights (2025-01 through 2026-08, with actual delays
// and cancellations), real observed united.com nonstop flights (2026-12 and
// 2027-01), and one synthetic account's travel history from January 2025
// through December 2026 plus three upcoming trips in the generated schedule.
// Every account record is written by running PaleAir's own tools and events
// along a simulated timeline, from a fixed pseudo-random seed, so the output
// is reproducible byte for byte.
//
//   node scripts/generate-dataset.cjs                write data/seed.json, clock.json, dataset.json, catalog.json
//   node scripts/generate-dataset.cjs --check        fail if the files differ
//   node scripts/generate-dataset.cjs --until 2026-06-30T23:59:59-06:00 --out /tmp/x.json
//                                                    stop the history at a Task's cutoff
const fs = require('node:fs');
const path = require('node:path');
const { createBuilder } = require('./build-fixture.cjs');
const { baseSeed, patterns, VARIATION, seasonPercent, calibration } = require('./fixture-data.cjs');
const { btsSource, anchorSource, calibratedSource, photoSources } = require('./sources.cjs');
const catalog = require('../src/catalog.cjs');
const clock = require('../src/clock.cjs');

const ROOT = path.resolve(__dirname, '..');
const SEED = 20250101;
const HISTORY_FROM = '2025-01-06';
const HISTORY_TO = '2026-12-31';
const WINDOW = { start_date: '2027-01-11', days: 14 };
const CLOCK = '2027-01-11T08:00:00-07:00';
const HOME_TZ = 'America/Denver';
const PATTERNS = patterns();

// Real carriers, airports and aircraft layouts loaded into data/seed.json
// alongside PaleAir's own network so the real BTS and united.com flights are
// part of the loaded dataset itself.
const REAL_CARRIERS = [
  { code: 'UA', name: 'United Airlines', country: 'United States', home: false },
  { code: 'OO', name: 'SkyWest Airlines', country: 'United States', home: false },
  { code: 'LH', name: 'Lufthansa', country: 'Germany', home: false },
  { code: 'B6', name: 'JetBlue Airways', country: 'United States', home: false },
];

const REAL_AIRPORTS = [
  { code: 'DEN', name: 'Denver International Airport', city: 'Denver', country: 'United States', timezone: 'America/Denver' },
  { code: 'PDX', name: 'Portland International Airport', city: 'Portland', country: 'United States', timezone: 'America/Los_Angeles' },
  { code: 'SFO', name: 'San Francisco International Airport', city: 'San Francisco', country: 'United States', timezone: 'America/Los_Angeles' },
  { code: 'ORD', name: "Chicago O'Hare International Airport", city: 'Chicago', country: 'United States', timezone: 'America/Chicago' },
  { code: 'EWR', name: 'Newark Liberty International Airport', city: 'Newark', country: 'United States', timezone: 'America/New_York' },
  { code: 'BOS', name: 'Boston Logan International Airport', city: 'Boston', country: 'United States', timezone: 'America/New_York' },
  { code: 'STL', name: 'St. Louis Lambert International Airport', city: 'St. Louis', country: 'United States', timezone: 'America/Chicago' },
  { code: 'ICT', name: 'Wichita Dwight D. Eisenhower National Airport', city: 'Wichita', country: 'United States', timezone: 'America/Chicago' },
  { code: 'GJT', name: 'Grand Junction Regional Airport', city: 'Grand Junction', country: 'United States', timezone: 'America/Denver' },
  { code: 'LAX', name: 'Los Angeles International Airport', city: 'Los Angeles', country: 'United States', timezone: 'America/Los_Angeles' },
  { code: 'FRA', name: 'Frankfurt Airport', city: 'Frankfurt', country: 'Germany', timezone: 'Europe/Berlin' },
];

const BTS_MAINLINE_AIRCRAFT = 'Unspecified mainline aircraft';
const BTS_REGIONAL_AIRCRAFT = 'Unspecified regional aircraft';

function aircraftSpec(model) {
  if (/777|787/.test(model)) return { model, layout: 'ABC-DEF-GHJ', rows: 38 };
  if (/CRJ|E175|Regional/i.test(model)) return { model, layout: 'AC-DF', rows: 18 };
  return { model, layout: 'ABC-DEF', rows: 30 };
}

// Deterministic PRNG (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    weighted(pairs) {
      const total = pairs.reduce((a, [, w]) => a + w, 0);
      let x = next() * total;
      for (const [v, w] of pairs) if ((x -= w) < 0) return v;
      return pairs[pairs.length - 1][0];
    },
  };
}

const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;
const iso = (ms, tz = HOME_TZ) => clock.localIso(ms, tz);
const ALL_AIRPORTS = [...require('./fixture-data.cjs').network.airports, ...REAL_AIRPORTS];
const tzOf = (code) => ALL_AIRPORTS.find((a) => a.code === code).timezone;

function flightsOn(origin, destination, date) {
  const dow = clock.weekday(date);
  return PATTERNS.filter((p) => p.origin === origin && p.destination === destination && (!p.days_of_week || p.days_of_week.includes(dow)));
}
function departure(p, date) {
  return clock.zonedToUtc(date, p.departs, tzOf(p.origin));
}
// People act between 07:00 and 23:00 local time. A time at night moves to the
// next 07:00 (same minutes) or, if that is later than `latest`, back to 22:00.
const hourOf = (ms, tz) => Number(clock.localIso(ms, tz).slice(11, 13));
function awake(ms, tz = HOME_TZ, latest = Infinity) {
  const h = hourOf(ms, tz);
  if (h >= 7 && h < 23) return ms;
  const local = clock.localIso(ms, tz);
  const mm = local.slice(14, 16);
  const day = h < 7 ? local.slice(0, 10) : clock.addDays(local.slice(0, 10), 1);
  const morning = clock.zonedToUtc(day, '07:' + mm, tz);
  return morning <= latest ? morning : clock.zonedToUtc(h < 7 ? clock.addDays(day, -1) : local.slice(0, 10), '22:' + mm, tz);
}
const BOOKING_HOURS = [[7, 2], [8, 3], [9, 3], [10, 3], [11, 3], [12, 4], [13, 3], [14, 2], [15, 2], [16, 2], [17, 3], [18, 4], [19, 5], [20, 6], [21, 5], [22, 3]];

// ---- trip plans -----------------------------------------------------------------
const DESTINATIONS = [['PNR', 10], ['SBY', 8], ['CVL', 6], ['LKS', 5], ['MRK', 4], ['NBR', 4], ['CPM', 4], ['RDF', 3], ['GLN', 2], ['ALV', 3]];
const PARTIES = [['ana', 55], ['ana+leo', 22], ['family', 10], ['teresa', 8], ['ana+grace', 5]];

function planTrips(r) {
  const plans = [];
  let cursor = Date.parse(HISTORY_FROM + 'T00:00:00Z') + r.int(10, 25) * DAY;
  const end = Date.parse('2027-01-02T00:00:00Z');
  while (cursor < end) {
    const party = r.weighted(PARTIES);
    const travelers = { ana: ['trv-1'], 'ana+leo': ['trv-1', 'trv-2'], family: ['trv-1', 'trv-2', 'trv-5'], teresa: ['trv-3'], 'ana+grace': ['trv-1', 'trv-4'] }[party];
    let origin = 'HBC';
    let destination = r.weighted(DESTINATIONS);
    if (party === 'teresa') { origin = 'ALV'; destination = 'HBC'; }
    if (party === 'ana+grace' && destination === 'ALV') destination = 'SBY';
    const roundTrip = party === 'teresa' || r.chance(0.78);
    const outDate = new Date(cursor).toISOString().slice(0, 10);
    const stay = party === 'teresa' ? r.int(10, 24) : r.int(1, 8);
    const backDate = clock.addDays(outDate, stay);
    const out = r.pick(flightsOn(origin, destination, outDate));
    const back = roundTrip ? r.pick(flightsOn(destination, origin, backDate)) : null;
    const listing = (p, date) => {
      const numbers = p.listings;
      return (numbers.length > 1 && r.chance(0.5) ? numbers[1] : numbers[0]) + '-' + date;
    };
    const dep = departure(out, outDate);
    const lead = Math.round(Math.exp(Math.log(4) + r.next() * (Math.log(75) - Math.log(4))));
    // The history starts on 2025-01-02; earlier bookings move into its first week.
    let bookDay = clock.localIso(dep - lead * DAY, HOME_TZ).slice(0, 10);
    if (bookDay < '2025-01-03') bookDay = clock.addDays('2025-01-02', r.int(1, 6));
    const bookAt = clock.zonedToUtc(bookDay, String(r.weighted(BOOKING_HOURS)).padStart(2, '0') + ':' + String(r.int(0, 59)).padStart(2, '0'), HOME_TZ);
    const brand = r.weighted([['basic', 30], ['standard', 50], ['flex', 20]]);
    const label = r.weighted([['pl-visa-4417', 74], ['pl-mc-2210', 19], ['pl-amex-1009', 7]]);
    const plan = {
      n: plans.length + 1, party, travelers, origin, destination, brand, label, bookAt,
      slices: [[listing(out, outDate)]].concat(back ? [[listing(back, backDate)]] : []),
      dates: [[origin, destination, outDate], ...(back ? [[destination, origin, backDate]] : [])],
      dep, seats: brand !== 'basic' && r.chance(0.6), bags: r.chance(party === 'teresa' ? 0.9 : 0.3),
      service: party === 'teresa' ? 'WCHR' : null, noShow: r.chance(0.03),
    };
    const roll = r.next();
    if (brand !== 'basic' && roll < 0.12) plan.change = { at: awake(dep - r.int(2, Math.max(2, Math.min(lead - 1, 12))) * DAY + r.int(60, 8 * 60) * MIN) };
    else if (roll < 0.36) {
      const kind = r.weighted([['delay', 50], ['schedule', 30], ['cancel', 20]]);
      const before = kind === 'delay' ? r.int(45, 5 * 60) * MIN : kind === 'schedule' ? r.int(2 * 24 * 60, 9 * 24 * 60) * MIN : r.int(5 * 60, 40 * 60) * MIN;
      plan.disruption = { kind, minutes: r.int(35, 160), shift: r.int(6, 30) * 5, before, answer: r.int(15, 6 * 60) * MIN };
    }
    else if (roll < 0.45) plan.cancel = { at: r.chance(0.3) ? awake(bookAt + r.int(30, 20 * 60) * MIN, HOME_TZ, bookAt + 23 * HOUR) : awake(bookAt + Math.max(r.int(1, Math.max(1, lead - 3)) * DAY + r.int(0, 600) * MIN, 25 * HOUR)) };
    plans.push(plan);
    cursor = (back ? departure(back, backDate) : dep) + r.int(3, 16) * DAY;
  }
  return plans;
}

// ---- real BTS and united.com flights loaded into data/seed.json ---------------------
const ROUTE_BASE_FARES = (() => {
  const map = new Map();
  for (const r of calibration.routes) {
    if (r.scaled) continue;
    const [a, b] = r.anchor.split('-');
    map.set(a + '-' + b, r.base_fares_cents);
    map.set(b + '-' + a, r.base_fares_cents);
  }
  return map;
})();

function netBase(totalCents) {
  return Math.max(100, Math.round((totalCents - 1280) / 1.075));
}

function orderedFares(basic, standard, flex) {
  const b = Math.max(100, Math.round(basic / 100) * 100);
  const s = Math.max(b + 100, Math.round(standard / 100) * 100);
  const f = Math.max(s + 100, Math.round(flex / 100) * 100);
  return { basic: b, standard: s, flex: f };
}

function anchorCarrierAndNumber(f) {
  const op = f.operated_by || '';
  if (op.startsWith('SkyWest')) return { operating_carrier: 'OO', operating_number: 'OO' + f.flight.slice(2), listings: [f.flight] };
  if (op.startsWith('Lufthansa')) return { operating_carrier: 'LH', operating_number: 'LH' + f.flight.slice(2), listings: [f.flight] };
  if (op.startsWith('JetBlue')) return { operating_carrier: 'B6', operating_number: f.flight, listings: [f.flight] };
  const c = f.flight.slice(0, 2);
  return { operating_carrier: c, operating_number: f.flight, listings: [f.flight] };
}

function buildRealFlights({ untilDate = null } = {}) {
  const bts = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/anchor/bts-2025-2026.json'), 'utf8'));
  const anchor = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/anchor/united-2026-12.json'), 'utf8'));
  const flights = [];
  const states = {};
  const aircraftModels = new Set([BTS_MAINLINE_AIRCRAFT, BTS_REGIONAL_AIRCRAFT]);
  const seenListings = new Set();

  // 1. Real U.S. DOT BTS operated flights (2025-01 through 2026-08).
  for (const bf of bts.flights) {
    if (untilDate && bf.date > untilDate) continue;
    const key = bf.flight + '-' + bf.date;
    if (seenListings.has(key)) continue;
    seenListings.add(key);
    const routeFares = ROUTE_BASE_FARES.get(bf.origin + '-' + bf.destination) || { basic: 14000, standard: 19000, flex: 23000 };
    const aircraft = bf.carrier === 'OO' ? BTS_REGIONAL_AIRCRAFT : BTS_MAINLINE_AIRCRAFT;
    const baseSeats = bf.carrier === 'OO' ? { basic: 6, standard: 14, flex: 4 } : { basic: 10, standard: 24, flex: 7 };
    const offer = catalog.variedOffer(VARIATION, { operating_number: bf.flight, fares: routeFares, seats: baseSeats }, bf.date);
    const season = seasonPercent(bf.date);
    const fares = orderedFares(
      Math.round((offer.fares.basic * season) / 100),
      Math.round((offer.fares.standard * season) / 100),
      Math.round((offer.fares.flex * season) / 100),
    );
    flights.push({
      operating_carrier: bf.carrier,
      operating_number: bf.flight,
      listings: [bf.flight],
      origin: bf.origin,
      destination: bf.destination,
      departs: bf.departs,
      duration_minutes: bf.duration_minutes,
      aircraft,
      fares,
      seats: offer.seats,
      date: bf.date,
    });
    if (bf.status === 'delayed' || bf.status === 'canceled') {
      const origTz = tzOf(bf.origin);
      const destTz = tzOf(bf.destination);
      const schedDep = clock.zonedToUtc(bf.date, bf.departs, origTz);
      const schedArr = schedDep + bf.duration_minutes * MIN;
      const opId = catalog.opId(bf.flight, bf.date);
      if (bf.status === 'canceled') {
        states[opId] = { status: 'canceled', updated_at: clock.localIso(schedDep, origTz) };
      } else {
        const actDep = schedDep + bf.dep_delay_minutes * MIN;
        const actArr = Math.max(actDep + 20 * MIN, schedArr + bf.arr_delay_minutes * MIN);
        states[opId] = {
          status: 'delayed',
          departs_at: clock.localIso(actDep, origTz),
          arrives_at: clock.localIso(actArr, destTz),
          updated_at: clock.localIso(schedDep, origTz),
        };
      }
    }
  }

  // 2. Real observed united.com nonstop flights (2026-12 and 2027-01).
  for (const p of anchor.pages) {
    if (p.status !== 'ok' || p.superseded) continue;
    if (untilDate && p.date > untilDate) continue;
    const routeFares = ROUTE_BASE_FARES.get(p.route) || { basic: 14000, standard: 19000, flex: 23000 };
    for (const f of p.nonstops) {
      const { operating_carrier, operating_number, listings } = anchorCarrierAndNumber(f);
      const key = listings[0] + '-' + p.date;
      if (seenListings.has(key)) continue;
      seenListings.add(key);
      const aircraft = f.aircraft || BTS_MAINLINE_AIRCRAFT;
      aircraftModels.add(aircraft);
      const baseSeats = /CRJ|E175/.test(aircraft) ? { basic: 6, standard: 14, flex: 4 } : { basic: 12, standard: 28, flex: 8 };
      const varied = catalog.variedOffer(VARIATION, { operating_number, fares: routeFares, seats: baseSeats }, p.date);
      let fares;
      const fc = f.fares_cents;
      const econ = typeof f.lowest_cents?.first_column === 'number' ? f.lowest_cents.first_column : null;
      if (fc && (fc.basic || fc.standard || fc.flexible)) {
        const std = fc.standard ? netBase(fc.standard) : fc.basic ? Math.round(netBase(fc.basic) * 1.25) : Math.round(netBase(fc.flexible) * 0.85);
        const bas = fc.basic ? netBase(fc.basic) : Math.round(std * 0.78);
        const flx = fc.flexible ? netBase(fc.flexible) : Math.round(std * 1.2);
        fares = orderedFares(bas, std, flx);
      } else if (econ) {
        const bas = netBase(econ);
        fares = orderedFares(bas, Math.round(bas * 1.25), Math.round(bas * 1.48));
      } else {
        fares = varied.fares;
      }
      flights.push({
        operating_carrier,
        operating_number,
        listings,
        origin: p.origin,
        destination: p.destination,
        departs: f.departs,
        duration_minutes: f.block_minutes,
        aircraft,
        fares,
        seats: varied.seats,
        date: p.date,
      });
    }
  }

  return { flights, states, aircraftModels: [...aircraftModels].sort() };
}

// ---- running the timeline -----------------------------------------------------------
function generate({ until = null } = {}) {
  const r = rng(SEED);
  const seed = baseSeed(WINDOW);
  const b = createBuilder({ seed, start: '2025-01-02T09:00:00-07:00' });
  const { d } = b;
  const log = [];
  const stop = until ? Date.parse(until) : Infinity;
  let ev = 0;

  const actions = [];
  const at = (t, what, fn) => actions.push({ t, what, fn });
  at(Date.parse('2025-02-03T19:40:00-07:00'), 'save Sofia', () => d.call('paleair.travelers.save', { traveler: { first_name: 'Sofia', last_name: 'Morales', date_of_birth: '2016-05-09' } }));
  at(Date.parse('2025-09-14T10:05:00-06:00'), 'update Ana KTN', () => d.call('paleair.travelers.save', { traveler: { traveler_id: 'trv-1', first_name: 'Ana', last_name: 'Morales', date_of_birth: '1988-04-12', known_traveler_number: 'KT8841207', person_id: 'person-ana' } }));

  const plans = planTrips(r);
  const tripOf = (p) => p.trip && d.raw.trips.find((t) => t.trip_id === p.trip);
  const live = (p) => p.trip && !p.canceled && d.call('paleair.trips.get', { trip_id: p.trip }).trip.status === 'ticketed';
  const segment = (p, slice) => tripOf(p).segments.find((s) => s.status === 'active' && s.slice_index === slice);
  const otherFlight = (p, slice, days = 0) => {
    const s = segment(p, slice);
    const date = clock.addDays(s.op_flight_id.slice(-10), days);
    const own = Date.parse(s.booked_departs_at);
    const alt = flightsOn(s.origin, s.destination, date).filter((f) => days || f.operating_number !== s.operating_number)
      .sort((x, y) => (departure(x, date) > own ? 0 : 1) - (departure(y, date) > own ? 0 : 1) || departure(x, date) - departure(y, date));
    return alt.length ? { listing: alt[0].listings[0] + '-' + date, dep: departure(alt[0], date) } : null;
  };

  for (const p of plans) {
    if (p.travelers.includes('trv-5') && p.bookAt < Date.parse('2025-02-04T00:00:00Z')) p.travelers = ['trv-1', 'trv-2'];
    at(p.bookAt, 'book ' + p.n, () => {
      for (const [o, dst, date] of p.dates) for (const day of [date, clock.addDays(date, 1)]) b.flights(flightsOn(o, dst, day).map((f) => f.listings[0] + '-' + day));
      const usable = d.call('paleair.credits.list').credits.filter((c) => c.status === 'usable' && c.traveler_id && p.travelers.includes(c.traveler_id));
      const credits = usable.length && r.chance(0.6) ? usable.map((c) => c.credit_id) : undefined;
      const trip = b.book({ slices: p.slices, brand: p.brand, travelers: p.travelers, label: p.label, credits });
      p.trip = trip.trip_id;
      if (p.label === 'pl-amex-1009') {
        p.released = trip.trip_id;
        at(awake(Date.parse(trip.hold.release_at) + 2 * HOUR), 'rebook ' + p.n, () => {
          p.trip = b.book({ slices: p.slices, brand: p.brand, travelers: p.travelers, label: 'pl-visa-4417' }).trip_id;
        });
      }
    });
    const later = () => (p.label === 'pl-amex-1009' ? 28 * HOUR : 50 * MIN) + r.int(0, 46 * 60) * MIN;
    if (p.seats) {
      at(awake(p.bookAt + later()), 'seats ' + p.n, () => {
        if (!live(p)) return;
        for (const slice of p.slices.keys()) {
          const s = segment(p, slice);
          const map = d.call('paleair.seats.map', { trip_id: p.trip, segment_id: s.segment_id });
          const free = map.rows.flatMap((row) => row.seats).filter((x) => x.status === 'available');
          const row = map.rows.find((x) => x.row > 6 && p.travelers.every((_, i) => x.seats[i] && x.seats[i].status === 'available'));
          const seats = row ? p.travelers.map((_, i) => row.seats[i].seat) : free.slice(0, p.travelers.length).map((x) => x.seat);
          d.call('paleair.seats.select', { trip_id: p.trip, segment_id: s.segment_id, assignments: p.travelers.map((t, i) => ({ traveler_id: t, seat: seats[i] })) });
        }
      });
    }
    if (p.bags) at(awake(p.bookAt + later()), 'bags ' + p.n, () => live(p) && d.call('paleair.bags.set', { trip_id: p.trip, traveler_id: p.travelers[0], checked_bags: p.party === 'family' ? 2 : 1 }));
    if (p.service) at(awake(p.bookAt + later()), 'service ' + p.n, () => live(p) && d.call('paleair.services.request', { trip_id: p.trip, traveler_id: 'trv-3', service_code: p.service }));
    if (p.change) {
      at(p.change.at, 'change ' + p.n, () => {
        if (!live(p)) return;
        const alt = otherFlight(p, 0) || otherFlight(p, 0, 1);
        const q = d.call('paleair.changes.preview', { trip_id: p.trip, slice_index: 0, listing_ids: [alt.listing] }).preview;
        d.call('paleair.changes.confirm', { preview_id: q.preview_id });
      });
    }
    if (p.cancel) {
      at(p.cancel.at, 'cancel ' + p.n, () => {
        if (!live(p)) return;
        const q = d.call('paleair.cancel.preview', { trip_id: p.trip }).preview;
        d.call('paleair.cancel.confirm', { preview_id: q.preview_id });
        p.canceled = true;
      });
    }
    if (p.disruption) {
      const x = p.disruption;
      const when = p.dep - x.before;
      at(when, x.kind + ' ' + p.n, () => {
        if (!live(p)) return;
        const s = segment(p, 0);
        const flight = s.op_flight_id;
        const id = 'hist-ev-' + String(++ev).padStart(3, '0');
        const now = Date.parse(d.now);
        const shift = (iso1, m) => clock.localIso(Date.parse(iso1) + m * MIN, tzOf(s.origin));
        const shiftTo = (iso1, m) => clock.localIso(Date.parse(iso1) + m * MIN, tzOf(s.destination));
        if (x.kind === 'delay') {
          d.event({ event_id: id, at: iso(now), operation: 'paleair.flight.delayed', payload: { flight_id: flight, new_departure: shift(s.booked_departs_at, x.minutes), new_arrival: shiftTo(s.booked_arrives_at, x.minutes) } });
          return;
        }
        const alt = otherFlight(p, 0);
        const offer = { offer_id: 'hof-' + String(ev).padStart(3, '0'), alternatives: alt ? [alt.listing] : [], expires_at: iso(Math.min(now + 2 * DAY, p.dep - 2 * HOUR)) };
        if (x.kind === 'schedule') {
          d.event({ event_id: id, at: iso(now), operation: 'paleair.schedule.changed', payload: { flight_id: flight, new_departure: shift(s.booked_departs_at, x.shift), new_arrival: shiftTo(s.booked_arrives_at, x.shift), offer } });
        } else {
          d.event({ event_id: id, at: iso(now), operation: 'paleair.flight.canceled', payload: { flight_id: flight, offer } });
        }
        at(awake(now + Math.min(x.answer, Date.parse(offer.expires_at) - HOUR - now), HOME_TZ, Date.parse(offer.expires_at) - HOUR), 'answer offer ' + p.n, () => {
          const o = d.call('paleair.offers.list', { trip_id: p.trip }).offers.find((y) => y.status === 'open');
          if (!o) return log.push('no open offer for ' + p.n);
          if (x.kind === 'cancel' && (!alt || r.chance(0.35))) return d.call('paleair.offers.decline', { offer_id: o.offer_id, refund: true });
          if (x.kind === 'schedule' && r.chance(0.5)) return d.call('paleair.offers.accept', { offer_id: o.offer_id });
          if (!alt) return d.call('paleair.offers.accept', { offer_id: o.offer_id });
          d.call('paleair.offers.accept', { offer_id: o.offer_id, listing_id: alt.listing });
        });
      });
    }
    p.slices.forEach((_, slice) => {
      const pattern = PATTERNS.find((x) => x.listings.includes(p.slices[slice][0].slice(0, -11)));
      const depMs = departure(pattern, p.slices[slice][0].slice(-10));
      let when = depMs - 2 * HOUR;
      for (let i = 0; i < 8; i++) {
        const t = depMs - r.int(2 * 60, 23 * 60) * MIN;
        if (awake(t, tzOf(pattern.origin)) === t) { when = t; break; }
      }
      at(when, 'check in ' + p.n + '/' + slice, () => {
        if (!live(p)) return;
        const trip = d.call('paleair.trips.get', { trip_id: p.trip }).trip;
        const seg = trip.slices.find((s) => s.slice_index === slice).segments[0];
        const opens = Date.parse(seg.departs_at) - 24 * HOUR;
        const closes = Date.parse(seg.departs_at) - 45 * MIN;
        const t = Date.parse(d.now);
        if (t >= closes) return;
        if (t < opens) b.at(iso(opens + 30 * MIN));
        const who = p.noShow && slice === 0 && p.travelers.length > 1 ? p.travelers.slice(0, -1) : p.noShow && p.travelers.length === 1 && slice === 1 ? [] : p.travelers;
        if (who.length) d.call('paleair.checkin.complete', { trip_id: p.trip, slice_index: slice, traveler_ids: who });
      });
    });
  }

  at(Date.parse('2026-12-09T20:10:00-07:00'), 'upcoming Lisbon', () => {
    const t = b.book({ slices: [['PA7402-2027-01-15']], brand: 'flex', travelers: ['trv-3'], label: 'pl-visa-4417' });
    d.call('paleair.services.request', { trip_id: t.trip_id, traveler_id: 'trv-3', service_code: 'WCHR' });
  });
  at(Date.parse('2026-12-28T19:30:00-07:00'), 'upcoming PNR', () => {
    const t = b.book({ slices: [['PA218-2027-01-18'], ['PA219-2027-01-21']], brand: 'standard', travelers: ['trv-1', 'trv-2'], label: 'pl-visa-4417' });
    d.call('paleair.bags.set', { trip_id: t.trip_id, traveler_id: 'trv-1', checked_bags: 1 });
  });
  at(Date.parse('2027-01-10T12:00:00-07:00'), 'upcoming CVL', () => b.book({ slices: [['PA301-2027-01-18']], brand: 'standard', travelers: ['trv-4'], label: 'pl-visa-4417' }));

  let done = 0;
  for (;;) {
    actions.sort((x, y) => x.t - y.t);
    const next = actions.shift();
    if (!next || next.t > stop) break;
    b.at(iso(next.t));
    try {
      next.fn();
    } catch (e) {
      if (!e.code) throw e;
      log.push(next.what + ': ' + e.code + ' ' + e.message);
    }
    done++;
  }
  const untilDate = until ? clock.localDate(stop, HOME_TZ) : null;
  const data = finish(b, { untilDate });
  return { data, log, actions: done, plans: plans.length };
}

// Keep business records, referenced synthetic PaleAir past flights, and the
// real BTS + united.com flights loaded directly into data/seed.json.
function finish(b, { untilDate = null } = {}) {
  const real = buildRealFlights({ untilDate });
  b.d.edit((data) => {
    data.previews = [];
    data.notifications = [];
    data.event_log = [];
    for (const t of data.trips) if (t.booking) t.booking.preview_id = null;

    // Keep only PaleAir past flights referenced by trips, offers or flight_state.
    const usedOps = new Set(Object.keys(data.flight_state));
    const usedListings = new Set();
    for (const t of data.trips) for (const s of t.segments) { usedOps.add(s.op_flight_id); usedListings.add(s.listing_id); }
    for (const o of data.offers) { usedOps.add(o.op_flight_id); for (const l of o.alternatives) usedListings.add(l); }
    const keptPaleAir = data.schedule.flights.filter((f) => {
      const opId = catalog.opId(f.operating_number, f.date);
      return usedOps.has(opId) || f.listings.some((n) => usedListings.has(n + '-' + f.date));
    });

    // Add real carriers, airports and observed aircraft models to the dataset network.
    const carrierCodes = new Set(data.network.carriers.map((c) => c.code));
    for (const c of REAL_CARRIERS) if (!carrierCodes.has(c.code)) data.network.carriers.push(c);
    const airportCodes = new Set(data.network.airports.map((a) => a.code));
    for (const a of REAL_AIRPORTS) if (!airportCodes.has(a.code)) data.network.airports.push(a);
    const aircraftNames = new Set(data.network.aircraft.map((a) => a.model));
    for (const model of real.aircraftModels) if (!aircraftNames.has(model)) data.network.aircraft.push(aircraftSpec(model));

    // Load real BTS operated flights + real united.com anchor flights into schedule.flights and flight_state.
    data.schedule.flights = [...keptPaleAir, ...real.flights];
    Object.assign(data.flight_state, real.states);
    data.schedule.flights.sort((x, y) => (x.date + x.departs + x.operating_number < y.date + y.departs + y.operating_number ? -1 : 1));
  });
  return b.d.data;
}

// Provenance for the data package (data/dataset.json, pale.dataset.v1).
function descriptor(data) {
  return {
    schema_version: 'pale.dataset.v1',
    dataset_id: 'paleair-2025-2026',
    version: '2.1.0',
    description: 'PaleAir evaluation dataset: U.S. DOT BTS operated flights (1,400 UA/OO flights across 2025-01 through 2026-08 with 313 real delays and cancellations) and united.com nonstop flight observations (589 flights across 2026-12 and 2027-01) loaded directly into data/seed.json, alongside one synthetic account (Ana Morales, five saved travelers) with two years of travel history and three upcoming trips in PaleAir\'s calibrated 14-day schedule from 2027-01-11. ' +
      'Labels counted strictly from data/seed.json: BTS delay/cancellation status updates (313) are real; BTS operated flights (1,400, with filled-in fares, seats, aircraft placeholder and runtime default gate) and united.com anchor flights (589, with filled-in seats, runtime default gate, and unobserved fares on 290 flights) are mixed; generated PaleAir network flights (101) and every person, trip, ticket, check-in, charge, refund, receipt, travel credit, disruption and offer (507) are synthetic. ' +
      'See data/coverage.md for the real and mixed share by record kind and month, the exact filled-in fields, and the checks for generator patterns.',
    record_source_ids: ['bts-ontime', 'united-anchor', 'calibrated-network', 'generated'],
    sources: [btsSource(), anchorSource(), calibratedSource(), {
      source_id: 'generated',
      kind: 'synthetic',
      description: 'Invented people and their activity, labeled synthetic. Trip plans are drawn from a fixed pseudo-random seed (party, destination, lead time, booking time, fare brand, card, seats, bags, changes, cancellations, delays, schedule changes and flight cancellations, and when each happens) and carried out through PaleAir\'s tools. No real booking, payment or personal data.',
      uri: null,
      license: 'MIT',
      usage: 'permitted',
      collection: null,
      generation: {
        method: 'scripted simulation through the App\'s own tools',
        tool: 'scripts/generate-dataset.cjs',
        tool_version: '2.1.0',
        seed: SEED,
        parameters: { history_from: HISTORY_FROM, history_to: HISTORY_TO, schedule_start: WINDOW.start_date, schedule_days: WINDOW.days, clock: CLOCK, time_zone: HOME_TZ },
      },
    }, ...photoSources()],
    transformations: [
      'data/anchor/bts-2025-2026.json selects 70 real UA/OO nonstop flights per month (2025-01 through 2026-08) on the 11 domestic anchor routes from the CC0 BTS On-Time Performance parquet, and loads them (labeled mixed: fares, seats, aircraft placeholder and runtime gate are filled in because BTS does not publish them) plus their 313 real delays (>= 15 min) and cancellations (labeled real) into data/seed.json.',
      'data/anchor/united-2026-12.json is built from the values written while the united.com pages were open (scripts/import-anchor.cjs), and loads all 589 non-superseded nonstop observations directly into data/seed.json (labeled mixed: seat counts and runtime gate are filled in on all 589 flights, and missing brand fares are derived/filled in on the 290 flights without an observed basic fare).',
      'data/anchor/calibration.json fits PaleAir\'s schedule and fares to the anchor (scripts/calibrate.cjs); scripts/fixture-data.cjs turns it into the schedule patterns.',
      'Unreferenced synthetic PaleAir past flights are pruned after booking; referenced PaleAir flights stay in data/seed.json so past trips show their operated times, delays and gates.',
      'Previews, notification records and the event log are cleared from the seed; ID counters are kept.',
      'Photos were resized to at most 200,000 bytes; their files are part of the GUI (gui/public/photos/), not seed assets.',
    ],
    expected_counts: { records: data.trips.length, assets: 0 },
    quality_policy: { duplicate_records: 'reject', duplicate_assets: 'reject', missing_assets: 'allow_declared' },
    review: { status: 'pending', reviewer: null, notes: 'Automated checks do not replace human review of realism and variation, or of the reuse terms of the BTS data, the united.com values and the photographs.' },
  };
}

const CATALOG = { schema_version: 'pale.asset-catalog.v1', catalog_id: 'paleair-2025-2026-assets', app_id: 'paleair', dataset_ref: 'dataset.json', assets: [], extensions: [] };

module.exports = { generate, descriptor, planTrips, rng, SEED, CLOCK, WINDOW, HISTORY_FROM, HISTORY_TO, HOME_TZ };

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const check = args.includes('--check');
  const until = opt('--until');
  const out = opt('--out') || path.join(ROOT, 'data/seed.json');
  const result = generate({ until });
  const compact = (v) => JSON.stringify(v) + '\n';
  const pretty = (v) => JSON.stringify(v, null, 2) + '\n';
  const files = [[out, compact(result.data)]];
  if (!opt('--out')) {
    files.push([path.join(ROOT, 'data/clock.json'), pretty({ initial_time: CLOCK })]);
    files.push([path.join(ROOT, 'data/dataset.json'), pretty(descriptor(result.data))]);
    files.push([path.join(ROOT, 'data/catalog.json'), pretty(CATALOG)]);
  }
  const text = files[0][1];
  if (check) {
    const stale = files.filter(([f, t]) => !fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== t).map(([f]) => path.relative(ROOT, f));
    if (stale.length) {
      console.error('Dataset drift: ' + stale.join(', ') + '. Run node scripts/generate-dataset.cjs');
      process.exit(1);
    }
    console.log('data/ matches its generator.');
  } else {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    for (const [f, t] of files) fs.writeFileSync(f, t);
    console.log('Wrote ' + out + ': ' + result.data.trips.length + ' trips, ' + result.data.schedule.flights.length + ' flights, ' + Object.keys(result.data.flight_state).length + ' flight_state entries, ' + Buffer.byteLength(text) + ' bytes.');
    if (result.log.length) console.log('Skipped:\n  ' + result.log.join('\n  '));
  }
}
