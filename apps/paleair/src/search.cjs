'use strict';
// Workflow 1: search and fare detail. Reads only. The App lists and states
// rules; it never ranks, recommends or judges a flight against anyone's rules.
const catalog = require('./catalog.cjs');
const clock = require('./clock.cjs');
const derive = require('./derive.cjs');
const itinerary = require('./itinerary.cjs');
const pricing = require('./pricing.cjs');
const views = require('./views.cjs');
const { fail } = require('./domain-utils.cjs');

const MAX_OPTIONS = 500;

function requireAirport(data, code) {
  if (!catalog.airport(data, code)) fail('unknown_airport', 'Airport ' + code + ' is not served by PaleAir.');
}

function localDepartureDate(data, flight) {
  return clock.localDate(flight.departure_ms, catalog.airport(data, flight.origin).timezone);
}

// Listing shown for a flight inside a connection: the home carrier's number
// when it markets the flight, otherwise the first listing.
function preferredListing(data, flight, carrierFilter) {
  const home = data.network.carriers.find((c) => c.home).code;
  const wanted = carrierFilter || home;
  return flight.listings.find((l) => catalog.carrierOfNumber(l) === wanted) || (carrierFilter ? null : flight.listings[0]);
}

function sellable(flight, now, data) {
  return !flight.canceled && now <= flight.departure_ms - data.policy.booking_cutoff_minutes * clock.MINUTE;
}

function fareOptions(data, legs, now, counts, travelers, tripType) {
  return data.fare_brands.map((b) => {
    const offered = !(b.round_trip_only && tripType === 'one_way');
    const fares = legs.map(({ flight }) => pricing.segmentFare(data, flight, b.brand_id, now));
    const sold = fares.every(Boolean);
    const seats = sold ? Math.min(...legs.map(({ flight }) => derive.seatsLeft(flight, b.brand_id, counts))) : 0;
    const perTraveler = sold ? fares.reduce((a, f) => a + f.total_cents, 0) : null;
    return {
      fare_brand: b.brand_id,
      name: b.name,
      offered: offered && sold,
      not_offered_reason: !offered ? 'Sold only on round-trip itineraries.' : !sold ? 'Not sold on this flight.' : null,
      price_per_traveler_cents: offered ? perTraveler : null,
      total_cents: offered && perTraveler !== null ? perTraveler * travelers : null,
      seats_left: offered ? seats : 0,
      available: offered && sold && seats >= travelers,
      rules: pricing.brandRules(b),
    };
  });
}

function option(data, legs, now, counts, travelers, tripType) {
  const first = legs[0].flight;
  const last = legs[legs.length - 1].flight;
  const connections = legs.slice(1).map((l, i) => ({
    airport: catalog.airportView(data, legs[i].flight.destination),
    minutes: Math.round((l.flight.departure_ms - legs[i].flight.arrival_ms) / 60000),
  }));
  return {
    option_id: legs.map((l) => l.listing_id).join('+'),
    stops: legs.length - 1,
    departs_at: views.iso(first.departure_ms, first.origin, data),
    arrives_at: views.iso(last.arrival_ms, last.destination, data),
    duration_minutes: Math.round((last.arrival_ms - first.departure_ms) / 60000),
    connection: connections[0] || null, // the first connection, as before two-connection itineraries
    connections,
    flights: legs.map((l) => views.listingView(data, l.listing_id, l.flight)),
    fares: fareOptions(data, legs, now, counts, travelers, tripType),
  };
}

function searchDirection(data, { origin, destination, date, carrier, maxConnections, travelers, tripType }, now, counts) {
  const sched = catalog.schedule(data);
  const p = data.policy;
  const current = (f) => catalog.currentFlight(data, f.op_flight_id, now);
  const fromOrigin = (sched.byOrigin.get(origin) || []).map(current).filter((f) => sellable(f, now, data) && localDepartureDate(data, f) === date);
  const options = [];
  for (const f of fromOrigin.filter((x) => x.destination === destination)) {
    for (const l of f.listings) {
      if (carrier && catalog.carrierOfNumber(l) !== carrier) continue;
      options.push(option(data, [{ listing_id: l, flight: f }], now, counts, travelers, tripType));
    }
  }
  // Connections are built flight by flight: the next flight leaves the airport
  // the last one reached, within the connection window, is on sale, is in the
  // same married group, and does not revisit an airport of the itinerary.
  const extend = (legs) => {
    const last = legs[legs.length - 1].flight;
    const seen = new Set([legs[0].flight.origin, ...legs.map((l) => l.flight.destination)]);
    for (const raw of sched.byOrigin.get(last.destination) || []) {
      const arrives = raw.destination === destination;
      if (!arrives && (seen.has(raw.destination) || legs.length >= maxConnections)) continue;
      if (!itinerary.married(last, raw)) continue;
      const f = current(raw);
      const gap = (f.departure_ms - last.arrival_ms) / clock.MINUTE;
      if (gap < p.min_connection_minutes || gap > p.max_connection_minutes || !sellable(f, now, data)) continue;
      const l = preferredListing(data, f, carrier);
      if (!l) continue;
      const next = [...legs, { listing_id: l, flight: f }];
      if (arrives) options.push(option(data, next, now, counts, travelers, tripType));
      else extend(next);
    }
  };
  if (maxConnections >= 1) {
    for (const f1 of fromOrigin.filter((x) => x.destination !== destination)) {
      const l1 = preferredListing(data, f1, carrier);
      if (l1) extend([{ listing_id: l1, flight: f1 }]);
    }
  }
  options.sort((a, b) => Date.parse(a.departs_at) - Date.parse(b.departs_at) || a.duration_minutes - b.duration_minutes || (a.option_id < b.option_id ? -1 : 1));
  // The tool contract lists at most MAX_OPTIONS options per direction.
  return { origin, destination, date, options: options.slice(0, MAX_OPTIONS) };
}

function search(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  requireAirport(data, args.origin);
  requireAirport(data, args.destination);
  if (args.origin === args.destination) fail('invalid_arguments', 'Origin and destination must differ.');
  if (args.carrier && !catalog.carrier(data, args.carrier)) fail('unknown_carrier', 'Carrier ' + args.carrier + ' is not sold by PaleAir.');
  if (!clock.isDate(args.depart_date) || (args.return_date !== undefined && !clock.isDate(args.return_date))) fail('invalid_arguments', 'Dates use YYYY-MM-DD.');
  if (args.return_date && args.return_date < args.depart_date) fail('invalid_arguments', 'The return date is before the departure date.');
  const tripType = args.return_date ? 'round_trip' : 'one_way';
  const travelers = args.travelers || 1;
  const limit = itinerary.maxConnections(data);
  if (args.max_connections !== undefined && args.max_connections > limit) {
    fail('invalid_arguments', 'PaleAir itineraries have at most ' + limit + (limit === 1 ? ' connection.' : ' connections.'));
  }
  const common = { carrier: args.carrier, maxConnections: args.max_connections === undefined ? limit : args.max_connections, travelers, tripType };
  const counts = derive.occupancy(data, now);
  const sched = data.schedule;
  const result = {
    trip_type: tripType,
    travelers,
    schedule_window: { first_date: sched.start_date, last_date: clock.addDays(sched.start_date, sched.days - 1) },
    outbound: searchDirection(data, { ...common, origin: args.origin, destination: args.destination, date: args.depart_date }, now, counts),
    return: null,
    notes: 'Prices are per traveler and include taxes and fees. Each partner flight is listed under each flight number that sells it.',
  };
  if (args.return_date) result.return = searchDirection(data, { ...common, origin: args.destination, destination: args.origin, date: args.return_date }, now, counts);
  return result;
}

// Flight details for one listing: carriers, aircraft model and every fare brand.
function fareDetail(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const flight = catalog.flightByListing(data, args.listing_id, now);
  if (!flight) fail('not_found', 'Flight ' + args.listing_id + ' is not in the schedule.');
  const counts = derive.occupancy(data, now);
  const tripType = args.trip_type || 'one_way';
  const travelers = args.travelers || 1;
  // The same sale check as search: a canceled or departed flight, or one inside
  // the booking cutoff, is not offered, and the reason says why.
  const closed = sellable(flight, now, data) ? null
    : flight.canceled ? 'Flight ' + args.listing_id + ' is canceled.'
      : now >= flight.departure_ms ? 'Flight ' + args.listing_id + ' has departed.'
        : 'Sales close ' + data.policy.booking_cutoff_minutes + ' minutes before departure.';
  const fares = fareOptions(data, [{ listing_id: args.listing_id, flight }], now, counts, travelers, tripType)
    .map((f) => (closed ? { ...f, offered: false, not_offered_reason: closed, price_per_traveler_cents: null, total_cents: null, seats_left: 0, available: false } : f));
  return {
    flight: { ...views.listingView(data, args.listing_id, flight), aircraft: flight.aircraft },
    operated_by: catalog.carrier(data, flight.operating_carrier).name,
    other_listings: flight.listings.filter((l) => l !== args.listing_id),
    trip_type: tripType,
    fares,
  };
}

function policies(data) {
  const p = data.policy;
  return {
    currency: p.currency,
    advance_pricing: p.advance_pricing.map((t) => ({ ...t })),
    taxes: { tax_basis_points: p.tax_basis_points, segment_fee_cents: p.segment_fee_cents },
    free_cancellation_hours: p.free_cancel_hours,
    checkin: { opens_hours_before: p.checkin_open_hours, closes_minutes_before: p.checkin_close_minutes },
    booking_cutoff_minutes: p.booking_cutoff_minutes,
    connections: { min_minutes: p.min_connection_minutes, max_minutes: p.max_connection_minutes, max_connections: itinerary.maxConnections(data) },
    travel_credit_valid_days: p.credit_valid_days,
    payment_holds: 'Some banks verify a new booking before it is ticketed. A held booking keeps its seats and fare but is not ticketed or charged until the bank approves; if the bank has not approved by the release time, the booking is released and nothing is charged. The release time is the earlier of the hold period and 3 hours before the first departure.',
    name_corrections: { max_changed_characters: p.name_correction_max_chars, date_of_birth: 'correctable', known_traveler_number: 'correctable' },
    disruptions: 'When PaleAir changes a schedule or cancels a flight with a rebooking offer, until the offer expires the traveler can keep the new time, move to an eligible flight at no charge, or decline the offer for a refund of the unflown flights to the original payment. When PaleAir cancels a flight without an offer, canceling the trip refunds its unflown flights to the original payment with no fee.',
    fare_brands: data.fare_brands.map(pricing.brandRules),
    services: data.policy.services.map((s) => ({ ...s })),
  };
}

function status(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const flight = catalog.flightByListing(data, args.listing_id, now);
  if (!flight) fail('not_found', 'Flight ' + args.listing_id + ' is not in the schedule.');
  const v = views.listingView(data, args.listing_id, flight);
  return {
    flight: v,
    scheduled_departs_at: views.iso(flight.scheduled_departure_ms, flight.origin, data),
    scheduled_arrives_at: views.iso(flight.scheduled_arrival_ms, flight.destination, data),
    gate: flight.canceled ? null : flight.gate,
    delay_minutes: Math.max(0, Math.round((flight.departure_ms - flight.scheduled_departure_ms) / 60000)),
  };
}

module.exports = {
  tools: {
    'paleair.airports.list': (data) => ({ airports: data.network.airports.map((a) => ({ ...a })) }),
    'paleair.carriers.list': (data) => ({ carriers: data.network.carriers.map((c) => ({ code: c.code, name: c.name, country: c.country, home: c.home })) }),
    'paleair.flights.search': search,
    'paleair.fares.get': fareDetail,
    'paleair.policies.get': policies,
    'paleair.status.get': status,
  },
  readOnly: true,
};
