'use strict';
// The one source of every time-based outcome. Reads, writes, event handlers and
// evaluators all derive a trip's status from stored times and "now"; no stored
// flag decides a hold, a check-in window, an expiry or a flown segment.
const catalog = require('./catalog.cjs');
const { fail } = require('./domain-utils.cjs');

const ms = (v) => (v === null || v === undefined ? null : Date.parse(v));

// The flight of a segment as it stands at `now`: from the schedule when the
// operating flight is in it, otherwise from the segment's own stored flight
// (historical trips fall outside the generated schedule).
function segmentFlight(data, segment, now) {
  const f = catalog.currentFlight(data, segment.op_flight_id, now);
  if (f) return f;
  const dep = Date.parse(segment.booked_departs_at);
  const arr = Date.parse(segment.booked_arrives_at);
  let status = 'scheduled';
  if (now >= arr) status = 'arrived';
  else if (now >= dep) status = 'departed';
  return {
    op_flight_id: segment.op_flight_id, operating_carrier: segment.operating_carrier,
    operating_number: segment.operating_number, origin: segment.origin, destination: segment.destination,
    departure_ms: dep, arrival_ms: arr, scheduled_departure_ms: dep, scheduled_arrival_ms: arr,
    status, canceled: false, gate: catalog.defaultGate(segment.op_flight_id), sequence: 0, aircraft: null,
    historical: true,
  };
}

// Booking status of the payment side: approve, or verify with a hold.
function bookingStatus(trip, now) {
  if (!trip.hold) return { status: 'ticketed', ticketed_at: ms(trip.ticketed_at), derived: false };
  if (trip.ticketed_at) return { status: 'ticketed', ticketed_at: ms(trip.ticketed_at), derived: false };
  const h = trip.hold;
  const release = ms(h.release_at);
  const approvals = [ms(h.approve_at), ms(h.verified_at)].filter((x) => x !== null);
  const approval = approvals.length ? Math.min(...approvals) : null;
  // A stored end is written only while the hold was still open, so it precedes
  // any approval time.
  if (h.ended_at) return { status: h.ended_reason === 'canceled' ? 'canceled' : 'released', ended_at: ms(h.ended_at), derived: false };
  if (approval !== null && approval < release && now >= approval) return { status: 'ticketed', ticketed_at: approval, derived: true };
  if (now >= release) return { status: 'released', ended_at: release, derived: false };
  return { status: 'on_hold', derived: false };
}

const activeSegments = (trip) => trip.segments.filter((s) => s.status === 'active');

function couponStatus(ticket, segment, flight, now) {
  const canceledBefore = ticket.status === 'canceled' && (!ticket.canceled_at || Date.parse(ticket.canceled_at) < flight.departure_ms);
  if (canceledBefore || flight.canceled) return 'canceled';
  if (now >= flight.departure_ms) return ticket.checkins[segment.segment_id] ? 'flown' : 'no_show';
  return ticket.status;
}

function deriveTrip(data, trip, now) {
  const booking = bookingStatus(trip, now);
  const segments = activeSegments(trip).map((s) => ({ segment: s, flight: segmentFlight(data, s, now) }));
  const tickets = trip.tickets.map((t) => ({
    ticket: t,
    coupons: segments.map(({ segment, flight }) => ({
      segment_id: segment.segment_id,
      status: booking.status === 'ticketed' ? couponStatus(t, segment, flight, now) : 'not_ticketed',
      checked_in: Boolean(t.checkins[segment.segment_id]),
    })),
  }));
  let status = booking.status;
  if (status === 'ticketed') {
    const live = tickets.filter((t) => t.ticket.status !== 'canceled');
    if (!live.length) status = 'canceled';
    else if (live.every((t) => t.coupons.every((c) => ['flown', 'no_show'].includes(c.status)))) status = 'completed';
  }
  return { trip, booking, status, segments, tickets };
}

// Seats held or sold per operating flight and fare brand, at `now`.
function occupancy(data, now) {
  const counts = new Map();
  for (const trip of data.trips) {
    const b = bookingStatus(trip, now).status;
    if (b !== 'on_hold' && b !== 'ticketed') continue;
    const live = trip.tickets.filter((t) => t.status !== 'canceled').length;
    for (const s of activeSegments(trip)) {
      const key = s.op_flight_id + '|' + s.fare_brand;
      counts.set(key, (counts.get(key) || 0) + live);
    }
  }
  for (const [id, st] of Object.entries(data.flight_state)) {
    for (const [brand, n] of Object.entries(st.seats_sold || {})) {
      const key = id + '|' + brand;
      counts.set(key, (counts.get(key) || 0) + n);
    }
  }
  return counts;
}

function seatsLeft(flight, brand, counts) {
  const capacity = flight.seats[brand] || 0;
  return Math.max(0, capacity - (counts.get(flight.op_flight_id + '|' + brand) || 0));
}

// A credit's remaining value counts uses on trips that still hold or own them.
function creditState(data, credit, now) {
  let used = 0;
  for (const trip of data.trips) {
    const b = bookingStatus(trip, now).status;
    for (const u of trip.credit_uses) {
      if (u.credit_id !== credit.credit_id || u.voided_at) continue;
      if (trip.hold && !trip.ticketed_at && (b === 'released' || (b === 'canceled' && trip.hold.ended_at))) continue;
      used += u.amount_cents;
    }
  }
  const remaining = Math.max(0, credit.amount_cents - used);
  const expired = now >= Date.parse(credit.expires_at);
  return { remaining_cents: remaining, status: expired ? 'expired' : remaining === 0 ? 'used' : 'usable' };
}

// Check-in window: opens `open_hours` before and closes `close_minutes` before
// the current departure of the slice's first segment, delays included.
function checkinWindow(data, flight) {
  const p = data.policy;
  return {
    opens_ms: flight.departure_ms - p.checkin_open_hours * 3600000,
    closes_ms: flight.departure_ms - p.checkin_close_minutes * 60000,
  };
}

function offerState(offer, now) {
  if (offer.status !== 'open') return offer.status;
  return now >= Date.parse(offer.expires_at) ? 'expired' : 'open';
}

// Store a derived ticket the first time a write or event changes the trip, with
// the same values reads showed: ticketed_at is the bank's approval time, and the
// charge carries the request_id of the original bookings.confirm.
function materialize(data, trip, now) {
  const b = bookingStatus(trip, now);
  if (!b.derived) return false;
  const at = catalog.tripTime(data, trip, b.ticketed_at);
  const issued = require('./money.cjs').issueBookingPayment(data, trip, at, { request_id: trip.created_request_id });
  trip.hold.approval_applied_at = at;
  return issued;
}

function requireTrip(data, id) {
  const trip = data.trips.find((t) => t.trip_id === id);
  if (!trip) fail('not_found', 'Trip ' + id + ' was not found.');
  return trip;
}

module.exports = {
  segmentFlight, bookingStatus, deriveTrip, occupancy, seatsLeft, creditState, checkinWindow, offerState,
  materialize, activeSegments, requireTrip,
};
