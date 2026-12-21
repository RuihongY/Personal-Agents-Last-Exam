'use strict';
// Workflow 6: check-in. The window opens 24 hours and closes 45 minutes before
// the current departure of the slice's first flight, delays included.
const derive = require('./derive.cjs');
const trips = require('./trips.cjs');
const views = require('./views.cjs');
const { fail } = require('./domain-utils.cjs');

function checkin(data, ctx, args) {
  const { trip, d, now } = trips.writable(data, ctx, args.trip_id);
  const segs = d.segments.filter((s) => s.segment.slice_index === args.slice_index);
  if (!segs.length) fail('not_found', 'Slice ' + args.slice_index + ' has no active flights on this trip.');
  const first = segs[0].flight;
  if (segs.some((s) => s.flight.canceled)) fail('flight_canceled', 'A flight in this part of the trip is canceled; see the rebooking offer.');
  if (now >= first.departure_ms) fail('departed', 'Flight ' + segs[0].segment.flight_number + ' has departed.');
  const w = derive.checkinWindow(data, first);
  if (now < w.opens_ms || now >= w.closes_ms) {
    fail('outside_checkin_window', 'Check-in for ' + segs[0].segment.flight_number + ' is open from ' + views.iso(w.opens_ms, first.origin, data) + ' until ' + views.iso(w.closes_ms, first.origin, data) + '.');
  }
  const tickets = (args.traveler_ids || trip.tickets.filter((t) => t.status !== 'canceled').map((t) => t.traveler_id)).map((id) => trips.liveTicket(trip, id));
  const out = [];
  let changed = false;
  for (const t of tickets) {
    const seats = {};
    for (const s of segs) {
      if (!t.checkins[s.segment.segment_id]) { t.checkins[s.segment.segment_id] = ctx.virtual_now; changed = true; }
      // Travelers without a seat get one now, as at a real check-in.
      if (!t.seats[s.segment.segment_id]) {
        changed = true;
        const map = trips.layout(data, s.flight);
        const taken = new Set(Object.values(trip.tickets.map((x) => x.seats[s.segment.segment_id]).filter(Boolean)));
        t.seats[s.segment.segment_id] = trips.freeSeat(data, map, s.flight, trips.assignedSeats(data, s.flight.op_flight_id, now), taken, null);
      }
      seats[s.segment.segment_id] = t.seats[s.segment.segment_id];
    }
    out.push({ traveler_id: t.traveler_id, segment_ids: segs.map((s) => s.segment.segment_id), seats });
  }
  // Travelers who were already checked in (by another client, say) stay as
  // they are, and the trip history gets no second entry for them.
  if (changed) trips.history(trip, ctx, 'checked_in', args);
  return { trip_id: trip.trip_id, slice_index: args.slice_index, checked_in: out };
}

module.exports = { tools: { 'paleair.checkin.complete': checkin } };
