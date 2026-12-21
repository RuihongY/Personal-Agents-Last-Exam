'use strict';
// Workflow 5: rebooking offers after a disruption. Accepting keeps the new time
// or moves to another eligible flight at no charge; declining can take the
// refund the rules allow. An offer is usable only before its expires_at.
const catalog = require('./catalog.cjs');
const changes = require('./changes.cjs');
const clock = require('./clock.cjs');
const derive = require('./derive.cjs');
const itinerary = require('./itinerary.cjs');
const notices = require('./notifications.cjs');
const trips = require('./trips.cjs');
const views = require('./views.cjs');
const { fail } = require('./domain-utils.cjs');

function list(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  if (args.trip_id) derive.requireTrip(data, args.trip_id);
  return { offers: data.offers.filter((o) => !args.trip_id || o.trip_id === args.trip_id).map((o) => views.offerView(data, o, now)) };
}

function openOffer(data, ctx, offerId) {
  const now = Date.parse(ctx.virtual_now);
  const offer = data.offers.find((o) => o.offer_id === offerId);
  if (!offer) fail('not_found', 'Offer ' + offerId + ' was not found.');
  const state = derive.offerState(offer, now);
  if (state === 'expired') fail('offer_expired', 'Offer ' + offerId + ' expired at ' + offer.expires_at + '.');
  if (state !== 'open') fail('invalid_state', 'Offer ' + offerId + ' was already ' + state + '.');
  const { trip, d } = trips.writable(data, ctx, offer.trip_id);
  const affected = offer.segment_ids.map((id) => d.segments.find((s) => s.segment.segment_id === id)).filter(Boolean);
  if (!affected.length) fail('invalid_state', 'The flights this offer covers are no longer on the trip.');
  return { offer, trip, d, affected, now };
}

// Writes on a segment end when its flight departs. A segment on a canceled
// flight is the exception: it stays open to its offer until the offer expires.
function notDeparted(offer, affected, now, what) {
  for (const s of affected) {
    if (!s.flight.canceled && now >= s.flight.departure_ms) {
      fail('departed', 'Flight ' + s.segment.flight_number + ' has departed; offer ' + offer.offer_id + ' can no longer be ' + what + '.');
    }
  }
}

// Another flight is eligible when it flies the same route on the affected
// flight's scheduled date or the day after, is on sale and has seats.
function eligible(data, offer, segment, flight, now, live) {
  if (flight.origin !== segment.origin || flight.destination !== segment.destination) return 'it does not fly ' + segment.origin + ' to ' + segment.destination;
  if (offer.listed_only && !offer.alternatives.includes(flight.listing_id)) return 'this offer is limited to the listed flights';
  const date = offer.flight_date;
  const day = clock.localDate(flight.departure_ms, catalog.airport(data, flight.origin).timezone);
  if (!offer.alternatives.includes(flight.listing_id) && day !== date && day !== clock.addDays(date, 1)) return 'it is not on ' + date + ' or the next day';
  const counts = derive.occupancy(data, now);
  if (derive.seatsLeft(flight, segment.fare_brand, counts) < live) return 'it has no seats left in this fare';
  return null;
}

function accept(data, ctx, args) {
  const { offer, trip, d, affected, now } = openOffer(data, ctx, args.offer_id);
  const at = ctx.virtual_now;
  const src = { request_id: args.request_id };
  const live = changes.liveTickets(trip).length;
  notDeparted(offer, affected, now, 'accepted');
  let added;
  if (!args.listing_id) {
    if (offer.reason === 'flight_canceled') fail('invalid_arguments', 'The flight is canceled: choose an alternative listing_id, or decline the offer for a refund.');
    if (offer.reason === 'offered') fail('invalid_arguments', 'This offer moves you to another flight: choose a listing_id, or decline the offer.');
    for (const s of affected) {
      s.segment.ics_sequence += 1;
    }
    for (const t of changes.liveTickets(trip)) t.status = 'changed';
    added = affected.map((s) => s.segment);
    offer.resolution = { at, action: 'kept_new_time', listing_id: null, request_id: args.request_id };
  } else {
    if (affected.length !== 1) fail('invalid_state', 'This offer covers more than one flight.');
    const s = affected[0].segment;
    const flight = catalog.flightByListing(data, args.listing_id, now);
    if (!flight) fail('not_found', 'Flight ' + args.listing_id + ' is not in the schedule.');
    const why = eligible(data, offer, s, { ...flight, listing_id: args.listing_id }, now, live);
    if (why) fail('not_eligible', 'Flight ' + args.listing_id + ' is not eligible for this offer: ' + why + '.');
    // The rest of the slice must still connect.
    const slice = d.segments.filter((x) => x.segment.slice_index === s.slice_index).map((x) => (x.segment.segment_id === s.segment_id ? { listing_id: args.listing_id, flight } : { listing_id: x.segment.listing_id, flight: x.flight }));
    itinerary.checkSlice(data, slice, now, new Set(slice.filter((l) => l.listing_id !== args.listing_id).map((l) => l.flight.op_flight_id)), { marriedGroups: false });
    // A round trip keeps its order, as a change must: the return leaves after the outbound arrives.
    const other = d.segments.filter((x) => x.segment.slice_index !== s.slice_index).map((x) => ({ listing_id: x.segment.listing_id, flight: x.flight }));
    if (other.length) itinerary.tripType(s.slice_index === 0 ? [slice, other] : [other, slice]);
    added = changes.replaceSegments(data, trip, [s.segment_id], [{ listing_id: args.listing_id, flight }], [s.fare], s.slice_index, at, src, offer.offer_id);
    offer.resolution = { at, action: 'rebooked', listing_id: args.listing_id, request_id: args.request_id };
  }
  offer.status = 'accepted';
  trips.history(trip, ctx, 'offer_accepted', args);
  notices.changeConfirmed(data, trip, null, added, at, src, 'You accepted PaleAir\'s offer ' + offer.offer_id + ' for trip ' + trip.record_locator + ' at no charge.');
  return { offer: views.offerView(data, offer, now), trip: views.tripView(data, ctx, derive.deriveTrip(data, trip, now)) };
}

function decline(data, ctx, args) {
  const { offer, trip, d, affected, now } = openOffer(data, ctx, args.offer_id);
  const at = ctx.virtual_now;
  const src = { request_id: args.request_id };
  let refund = null;
  if (args.refund) {
    if (!offer.refund_allowed) fail('fare_rule', 'This offer does not include a refund.');
    // The refund cancels the trip, so it follows the accept rule: not after the
    // changed flight has departed (a plain decline changes nothing and stays allowed).
    notDeparted(offer, affected, now, 'declined for a refund');
    const open = d.segments.filter((s) => now < s.flight.departure_ms || s.flight.canceled);
    const amount = open.reduce((a, s) => a + changes.segFare(s.segment), 0) * changes.liveTickets(trip).length;
    const split = require('./money.cjs').refundSplit(trip, amount);
    const money = require('./documents/render.cjs').money;
    refund = changes.cancelTickets(data, trip, at, src, { refund: split.card, refundKind: 'disruption', credit: split.credit, reason: 'Travel credit part of the refund for trip ' + trip.record_locator, exceptOffer: offer.offer_id }).refund;
    offer.resolution = { at, action: 'refund', listing_id: null, request_id: args.request_id };
    notices.canceled(data, trip, at, src, 'Trip ' + trip.record_locator + ' is canceled at your request after PaleAir changed your flight. ' + money(split.card) + ' will be refunded to your original payment' + (split.credit ? ' and ' + money(split.credit) + ' returns as travel credit.' : '.'));
  } else {
    offer.resolution = { at, action: 'declined', listing_id: null, request_id: args.request_id };
  }
  offer.status = 'declined';
  trips.history(trip, ctx, args.refund ? 'offer_refunded' : 'offer_declined', args);
  return { offer: views.offerView(data, offer, now), refund: refund ? { ...refund } : null, trip: views.tripView(data, ctx, derive.deriveTrip(data, trip, now)) };
}

module.exports = {
  tools: {
    'paleair.offers.list': list,
    'paleair.offers.accept': accept,
    'paleair.offers.decline': decline,
  },
};
