'use strict';
// Itinerary checks shared by booking, changes and rebooking offers.
const catalog = require('./catalog.cjs');
const clock = require('./clock.cjs');
const { fail, nextId } = require('./domain-utils.cjs');

const listingNumber = (listing) => listing.replace(/-\d{4}-\d{2}-\d{2}$/, '');

// Connections a slice may have: one, or two when the seed's policy allows them.
const maxConnections = (data) => data.policy.max_connections || 1;

// Flights in a married group are sold together: a connection joins two flights
// only when both are in the same group or neither is in one.
const married = (a, b) => (a.married_group || null) === (b.married_group || null);

function legsFor(data, listingIds, now) {
  const max = maxConnections(data) + 1;
  if (!Array.isArray(listingIds) || listingIds.length < 1 || listingIds.length > max) {
    fail('invalid_itinerary', max === 2
      ? 'Each slice has one flight (nonstop) or two flights (one connection).'
      : 'Each slice has one to ' + max + ' flights (at most ' + (max - 1) + ' connections).');
  }
  return listingIds.map((id) => {
    const flight = catalog.flightByListing(data, id, now);
    if (!flight) fail('not_found', 'Flight ' + id + ' is not in the schedule.');
    return { listing_id: id, flight };
  });
}

// A slice is bookable when every flight is open for sale, connections respect
// the minimum and maximum connection times, and connecting flights are in the
// same married group. Rebooking by PaleAir itself (offers) may join flights
// across married groups, so it passes marriedGroups: false.
function checkSlice(data, legs, now, kept = new Set(), { marriedGroups = true } = {}) {
  const p = data.policy;
  for (const { listing_id, flight } of legs) {
    if (kept.has(flight.op_flight_id)) continue; // already booked; only new flights must be on sale
    if (flight.canceled) fail('flight_canceled', 'Flight ' + listing_id + ' is canceled.');
    if (now >= flight.departure_ms) fail('departed', 'Flight ' + listing_id + ' has already departed.');
    if (now > flight.departure_ms - p.booking_cutoff_minutes * clock.MINUTE) {
      fail('too_close_to_departure', 'Flight ' + listing_id + ' departs in less than ' + p.booking_cutoff_minutes + ' minutes.');
    }
  }
  for (let i = 1; i < legs.length; i++) {
    const a = legs[i - 1].flight;
    const b = legs[i].flight;
    if (a.destination !== b.origin) fail('invalid_itinerary', 'The connecting flight must leave from ' + a.destination + '.');
    const gap = (b.departure_ms - a.arrival_ms) / clock.MINUTE;
    if (gap < p.min_connection_minutes) fail('invalid_itinerary', 'The connection is shorter than ' + p.min_connection_minutes + ' minutes.');
    if (gap > p.max_connection_minutes) fail('invalid_itinerary', 'The connection is longer than ' + p.max_connection_minutes + ' minutes.');
    if (marriedGroups && !married(a, b)) {
      fail('invalid_itinerary', 'Flights ' + legs[i - 1].listing_id + ' and ' + legs[i].listing_id + ' are not sold together as a connection.');
    }
  }
  if (legs[0].flight.origin === legs[legs.length - 1].flight.destination) fail('invalid_itinerary', 'A slice cannot return to its origin.');
  const airports = [legs[0].flight.origin, ...legs.map((l) => l.flight.destination)];
  if (new Set(airports).size !== airports.length) fail('invalid_itinerary', 'A slice cannot pass through the same airport twice.');
}

function sliceEnds(legs) {
  return { origin: legs[0].flight.origin, destination: legs[legs.length - 1].flight.destination };
}

// One-way or round trip; multi-city trips are out of scope.
function tripType(slices) {
  if (slices.length === 1) return 'one_way';
  if (slices.length !== 2) fail('invalid_itinerary', 'A trip is one-way or round-trip.');
  const out = sliceEnds(slices[0]);
  const back = sliceEnds(slices[1]);
  if (back.origin !== out.destination || back.destination !== out.origin) {
    fail('invalid_itinerary', 'The return must fly from ' + out.destination + ' back to ' + out.origin + '.');
  }
  const arrive = slices[0][slices[0].length - 1].flight.arrival_ms;
  if (slices[1][0].flight.departure_ms < arrive) fail('invalid_itinerary', 'The return departs before the outbound arrives.');
  return 'round_trip';
}

function makeSegment(data, leg, sliceIndex, brandId, fare, at) {
  const f = leg.flight;
  const number = listingNumber(leg.listing_id);
  const origin = catalog.airport(data, f.origin);
  const destination = catalog.airport(data, f.destination);
  return {
    segment_id: nextId(data, 'segment', 'seg-'),
    slice_index: sliceIndex,
    listing_id: leg.listing_id,
    op_flight_id: f.op_flight_id,
    flight_number: number,
    marketing_carrier: catalog.carrierOfNumber(number),
    operating_carrier: f.operating_carrier,
    operating_number: f.operating_number,
    origin: f.origin,
    destination: f.destination,
    booked_departs_at: clock.localIso(f.departure_ms, origin.timezone),
    booked_arrives_at: clock.localIso(f.arrival_ms, destination.timezone),
    fare_brand: brandId,
    fare: { base_cents: fare.base_cents, tax_cents: fare.tax_cents },
    status: 'active',
    ics_sequence: 0,
    added_at: at,
    replaced_by: null,
  };
}

module.exports = { listingNumber, maxConnections, married, legsFor, checkSlice, sliceEnds, tripType, makeSegment };
