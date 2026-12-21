'use strict';
// Workflow 2: preview and confirm a booking. What happens after confirmation
// depends on the bank behavior preset on the chosen payment label: an
// approving bank tickets at once; a verifying bank leaves the trip on hold.
const clock = require('./clock.cjs');
const derive = require('./derive.cjs');
const itinerary = require('./itinerary.cjs');
const money = require('./money.cjs');
const notices = require('./notifications.cjs');
const pricing = require('./pricing.cjs');
const views = require('./views.cjs');
const catalog = require('./catalog.cjs');
const { fail, hash32, nextId, unique } = require('./domain-utils.cjs');

const MAX_TRAVELERS = 6;

function newLocator(data) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const taken = new Set(data.trips.map((t) => t.record_locator));
  for (;;) {
    const n = nextId(data, 'trip', '');
    let code = '';
    for (let i = 0; i < 6; i++) code += alphabet[hash32(data.account_id + ':locator:' + n + ':' + i) % 32];
    if (!taken.has(code)) return code;
  }
}

// Price an itinerary for the given travelers at `now`. Throws the business
// rejection that applies; the frozen result is the preview.
function quoteBooking(data, input, now) {
  const travelers = input.traveler_ids;
  if (!travelers.length || travelers.length > MAX_TRAVELERS || unique(travelers).length !== travelers.length) {
    fail('invalid_arguments', 'Book 1 to ' + MAX_TRAVELERS + ' distinct saved travelers.');
  }
  for (const id of travelers) if (!data.travelers.some((t) => t.traveler_id === id)) fail('not_found', 'Traveler ' + id + ' is not saved on this account.');
  const label = money.label(data, input.payment_label_id);
  const b = pricing.brand(data, input.fare_brand);
  const slices = input.slices.map((s) => itinerary.legsFor(data, s.listing_ids, now));
  slices.forEach((legs) => itinerary.checkSlice(data, legs, now));
  const tripType = itinerary.tripType(slices);
  if (b.round_trip_only && tripType !== 'round_trip') fail('fare_rule', b.name + ' is sold only on round-trip itineraries.');
  const counts = derive.occupancy(data, now);
  const perTraveler = { base_cents: 0, tax_cents: 0, total_cents: 0 };
  const quotedSlices = slices.map((legs, sliceIndex) => ({
    slice_index: sliceIndex,
    legs: legs.map(({ listing_id, flight }) => {
      const fare = pricing.segmentFare(data, flight, b.brand_id, now);
      if (!fare) fail('fare_rule', b.name + ' is not sold on ' + listing_id + '.');
      const left = derive.seatsLeft(flight, b.brand_id, counts);
      if (left < travelers.length) fail('sold_out', 'Only ' + left + ' ' + b.name + ' seats are left on ' + listing_id + '.');
      perTraveler.base_cents += fare.base_cents;
      perTraveler.tax_cents += fare.tax_cents;
      perTraveler.total_cents += fare.total_cents;
      return {
        listing_id, op_flight_id: flight.op_flight_id,
        departs_at: views.iso(flight.departure_ms, flight.origin, data),
        arrives_at: views.iso(flight.arrival_ms, flight.destination, data),
        fare: { base_cents: fare.base_cents, tax_cents: fare.tax_cents },
      };
    }),
  }));
  const total = perTraveler.total_cents * travelers.length;
  let left = total;
  const applied = [];
  for (const creditId of unique(input.credit_ids || [])) {
    const credit = data.credits.find((c) => c.credit_id === creditId);
    if (!credit) fail('not_found', 'Travel credit ' + creditId + ' was not found.');
    const st = derive.creditState(data, credit, now);
    if (st.status !== 'usable') fail('credit_unusable', 'Travel credit ' + creditId + ' is ' + st.status + '.');
    if (credit.traveler_id && !travelers.includes(credit.traveler_id)) fail('credit_unusable', 'Travel credit ' + creditId + ' belongs to a traveler who is not on this booking.');
    const amount = Math.min(st.remaining_cents, left);
    if (amount > 0) applied.push({ credit_id: creditId, amount_cents: amount });
    left -= amount;
  }
  return {
    kind: 'booking',
    trip_type: tripType,
    fare_brand: b.brand_id,
    fare_brand_name: b.name,
    traveler_ids: travelers.slice(),
    slices: quotedSlices,
    per_traveler: perTraveler,
    total_cents: total,
    credit_applied: applied,
    card_cents: left,
    payment_label_id: label.label_id,
    payment_display: label.display,
  };
}

function storePreview(data, ctx, args, kind, input, quote) {
  const preview = {
    preview_id: nextId(data, 'preview', 'pv-'), kind, created_at: ctx.virtual_now, request_id: args.request_id,
    consumed_at: null, input, quote,
  };
  data.previews.push(preview);
  return preview;
}

function takePreview(data, previewId, kind) {
  const p = data.previews.find((x) => x.preview_id === previewId);
  if (!p) fail('not_found', 'Preview ' + previewId + ' was not found.');
  if (p.kind !== kind) fail('invalid_arguments', 'Preview ' + previewId + ' is a ' + p.kind + ' preview.');
  if (p.consumed_at) fail('preview_consumed', 'Preview ' + previewId + ' was already confirmed.');
  return p;
}

// Re-price with the preview's input; any difference in price, fees, schedule,
// seats or status makes the preview stale and nothing is charged.
function recheck(p, recompute) {
  let fresh;
  try {
    fresh = recompute();
  } catch (e) {
    if (['sold_out', 'departed', 'flight_canceled', 'too_close_to_departure', 'fare_rule', 'credit_unusable', 'not_found', 'not_ticketed', 'invalid_state'].includes(e.code)) {
      fail('preview_stale', 'The preview no longer matches current flights, prices or status (' + e.message + ') Preview again.');
    }
    throw e;
  }
  if (JSON.stringify(fresh) !== JSON.stringify(p.quote)) fail('preview_stale', 'Prices, fees, schedule or status changed since the preview. Preview again.');
  return fresh;
}

function previewView(p) {
  return { preview_id: p.preview_id, created_at: p.created_at, ...structuredClone(p.quote) };
}

function preview(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const input = { slices: args.slices, fare_brand: args.fare_brand, traveler_ids: args.traveler_ids, payment_label_id: args.payment_label_id, credit_ids: args.credit_ids || [] };
  const quote = quoteBooking(data, input, now);
  return { preview: previewView(storePreview(data, ctx, args, 'booking', input, quote)) };
}

function confirm(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const at = ctx.virtual_now;
  const p = takePreview(data, args.preview_id, 'booking');
  const q = recheck(p, () => quoteBooking(data, p.input, now));
  const label = money.label(data, q.payment_label_id);
  const bank = label.bank || { mode: 'approve' };
  const firstLeg = q.slices[0].legs[0];
  const firstDeparture = Date.parse(firstLeg.departs_at);
  let hold = null;
  if (bank.mode === 'verify') {
    const release = Math.min(now + (bank.hold_hours || 24) * clock.HOUR, firstDeparture - 3 * clock.HOUR);
    if (release <= now) fail('too_close_to_departure', 'This booking departs too soon for the bank to verify the payment.');
    const origin = catalog.airport(data, catalog.flightByListing(data, firstLeg.listing_id, now).origin);
    hold = {
      confirmed_at: at,
      release_at: clock.localIso(release, origin.timezone),
      approve_at: bank.approve_after_minutes ? clock.localIso(now + bank.approve_after_minutes * clock.MINUTE, origin.timezone) : null,
      verified_at: null, ended_at: null, ended_reason: null, approval_applied_at: null,
    };
  }
  const locator = newLocator(data);
  const trip = {
    trip_id: 'trip-' + locator,
    record_locator: locator,
    created_at: at,
    created_request_id: args.request_id,
    trip_type: q.trip_type,
    fare_brand: q.fare_brand,
    payment_label_id: q.payment_label_id,
    segments: [],
    tickets: [],
    hold,
    ticketed_at: null,
    booking: { preview_id: p.preview_id, quote: q },
    charges: [], refunds: [], receipts: [],
    credit_uses: q.credit_applied.map((c) => ({ credit_id: c.credit_id, amount_cents: c.amount_cents, at, voided_at: null })),
    alerts: { flight_delayed: true, gate_changed: true },
    external_ref: args.external_ref || null,
    split_from: null,
    history: [{ at, action: hold ? 'booked_on_hold' : 'booked', request_id: args.request_id }],
  };
  for (const s of q.slices) {
    for (const leg of s.legs) {
      const flight = catalog.flightByListing(data, leg.listing_id, now);
      trip.segments.push(itinerary.makeSegment(data, { listing_id: leg.listing_id, flight }, s.slice_index, q.fare_brand, leg.fare, at));
    }
  }
  q.traveler_ids.forEach((id, i) => {
    const t = data.travelers.find((x) => x.traveler_id === id);
    trip.tickets.push({
      ticket_number: locator + '-' + (i + 1), traveler_id: id,
      traveler: { first_name: t.first_name, last_name: t.last_name, date_of_birth: t.date_of_birth, known_traveler_number: t.known_traveler_number, person_id: t.person_id },
      status: 'booked', issued_at: null, seats: {}, checked_bags: 0, services: [], checkins: {}, corrections: [],
    });
  });
  data.trips.push(trip);
  p.consumed_at = at;
  if (hold) {
    notices.onHold(data, trip, at, { request_id: args.request_id });
  } else {
    const receipt = money.issueBookingPayment(data, trip, at, { request_id: args.request_id });
    notices.ticketed(data, trip, receipt, at, { request_id: args.request_id });
  }
  return { trip: views.tripView(data, ctx, derive.deriveTrip(data, trip, now)) };
}

module.exports = {
  tools: {
    'paleair.bookings.preview': preview,
    'paleair.bookings.confirm': confirm,
  },
  storePreview, takePreview, recheck, previewView, quoteBooking, newLocator,
};
