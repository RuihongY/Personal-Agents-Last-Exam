'use strict';
// Carriers, airports, aircraft and the flight schedule. The schedule is not
// stored flight by flight: the seed holds daily patterns plus explicit flights,
// and this module expands them deterministically. Run-time changes (delays,
// cancellations, gates, sold seats, fare changes) live in data.flight_state.
const clock = require('./clock.cjs');
const { fail, hash32 } = require('./domain-utils.cjs');

const cache = new Map();

function carrier(data, code) {
  return data.network.carriers.find((c) => c.code === code) || null;
}
function airport(data, code) {
  return data.network.airports.find((a) => a.code === code) || null;
}
function carrierOfNumber(number) {
  return number.slice(0, 2);
}

function opId(number, date) {
  return 'op-' + number + '-' + date;
}
function listingId(number, date) {
  return number + '-' + date;
}

// A position in [-1, 1] drawn from a text, the same every time.
function spread(text) {
  return (hash32(text) % 20001) / 10000 - 1;
}

// The fares and seats a pattern sells on one date. Without schedule.variation
// they are the pattern's own. With it, every fare of the flight moves by the
// weekday's percent and by one per-flight amount within ±fare_spread_percent,
// rounded to whole dollars (the brands keep their order), and each brand's
// seats move by their own amount within ±seat_spread_percent.
function variedOffer(variation, def, date) {
  if (!variation) return { fares: def.fares, seats: def.seats };
  const id = variation.key + '|' + def.operating_number + '|' + date;
  const percent = variation.weekday_percent[clock.weekday(date) - 1] * (100 + variation.fare_spread_percent * spread(id + '|fare')) / 100;
  const fares = {};
  let floor = 0;
  for (const [brandId, cents] of Object.entries(def.fares).sort((a, b) => a[1] - b[1])) {
    const value = Math.max(100, Math.round((cents * percent) / 100 / 100) * 100, floor + 100);
    fares[brandId] = value;
    floor = value;
  }
  const seats = {};
  for (const [brandId, count] of Object.entries(def.seats)) {
    seats[brandId] = Math.max(0, Math.round(count * (100 + variation.seat_spread_percent * spread(id + '|seats|' + brandId)) / 100));
  }
  return { fares: Object.fromEntries(Object.keys(def.fares).map((k) => [k, fares[k]])), seats };
}

function buildFlight(data, def, date, generated = false) {
  const origin = airport(data, def.origin);
  const destination = airport(data, def.destination);
  if (!origin || !destination) fail('invalid_seed', 'Flight ' + def.operating_number + ' uses an unknown airport.');
  const dep = clock.zonedToUtc(date, def.departs, origin.timezone);
  const arr = dep + def.duration_minutes * clock.MINUTE;
  const offer = generated ? variedOffer(data.schedule.variation, def, date) : { fares: def.fares, seats: def.seats };
  return {
    op_flight_id: opId(def.operating_number, date),
    operating_carrier: def.operating_carrier,
    operating_number: def.operating_number,
    listings: def.listings.map((n) => listingId(n, date)),
    date,
    origin: def.origin,
    destination: def.destination,
    departure_ms: dep,
    arrival_ms: arr,
    aircraft: def.aircraft,
    married_group: def.married_group || null,
    fares: offer.fares,
    seats: offer.seats,
  };
}

// Expand patterns and explicit flights into operating flights and listings.
function schedule(data) {
  const key = JSON.stringify([data.schedule, data.network.airports]);
  if (cache.has(key)) return cache.get(key);
  const flights = new Map();
  const { start_date: start, days } = data.schedule;
  for (let i = 0; i < days; i++) {
    const date = clock.addDays(start, i);
    const dow = clock.weekday(date);
    for (const p of data.schedule.patterns) {
      if (p.days_of_week && !p.days_of_week.includes(dow)) continue;
      const f = buildFlight(data, p, date, true);
      flights.set(f.op_flight_id, f);
    }
  }
  // Explicit flights add to, or replace, generated flights with the same ID.
  for (const def of data.schedule.flights) {
    const f = buildFlight(data, def, def.date);
    flights.set(f.op_flight_id, f);
  }
  const listings = new Map();
  const byOrigin = new Map();
  for (const f of flights.values()) {
    for (const l of f.listings) {
      if (listings.has(l)) fail('invalid_seed', 'Listing ' + l + ' is sold on two operating flights.');
      listings.set(l, f.op_flight_id);
    }
    if (!byOrigin.has(f.origin)) byOrigin.set(f.origin, []);
    byOrigin.get(f.origin).push(f);
  }
  for (const list of byOrigin.values()) list.sort((a, b) => a.departure_ms - b.departure_ms || (a.op_flight_id < b.op_flight_id ? -1 : 1));
  const result = { flights, listings, byOrigin };
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}

function defaultGate(id) {
  const h = hash32(id);
  return 'ABC'[h % 3] + (1 + (Math.floor(h / 3) % 38));
}

// The flight as it stands now, with run-time changes applied.
function currentFlight(data, id, nowMs) {
  const base = schedule(data).flights.get(id);
  if (!base) return null;
  const st = data.flight_state[id] || {};
  const departure = st.departs_at ? Date.parse(st.departs_at) : base.departure_ms;
  const arrival = st.arrives_at ? Date.parse(st.arrives_at) : base.arrival_ms;
  let status = st.status || 'scheduled';
  if (status !== 'canceled' && nowMs !== undefined) {
    if (nowMs >= arrival) status = 'arrived';
    else if (nowMs >= departure) status = 'departed';
  }
  return {
    ...base,
    departure_ms: departure,
    arrival_ms: arrival,
    scheduled_departure_ms: base.departure_ms,
    scheduled_arrival_ms: base.arrival_ms,
    status,
    canceled: st.status === 'canceled',
    gate: st.gate || defaultGate(id),
    sequence: st.sequence || 0,
  };
}

function flightByListing(data, listing, nowMs) {
  const id = schedule(data).listings.get(listing);
  if (!id) return null;
  return currentFlight(data, id, nowMs);
}

function carrierView(data, code) {
  const c = carrier(data, code);
  return { code: c.code, name: c.name, country: c.country };
}

function airportView(data, code) {
  const a = airport(data, code);
  return { code: a.code, name: a.name, city: a.city };
}

// Times the App creates for a trip (approval, free-cancel deadline, credit
// expiry) read in the time zone of the trip's first departure airport.
function tripTime(data, trip, ms) {
  const origin = trip && trip.segments.length ? airport(data, trip.segments[0].origin) : null;
  return origin ? clock.localIso(ms, origin.timezone) : clock.localIso(ms, 'UTC');
}

module.exports = {
  tripTime, carrier, airport, carrierOfNumber, opId, listingId, schedule, currentFlight, flightByListing,
  carrierView, airportView, defaultGate, variedOffer,
};
