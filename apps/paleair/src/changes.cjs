'use strict';
// Workflow 4: preview and confirm a change or a cancellation, and travel
// credits. Fees follow the fare brand's stated rules and the clock.
const bookings = require('./bookings.cjs');
const catalog = require('./catalog.cjs');
const clock = require('./clock.cjs');
const derive = require('./derive.cjs');
const itinerary = require('./itinerary.cjs');
const money = require('./money.cjs');
const notices = require('./notifications.cjs');
const pricing = require('./pricing.cjs');
const trips = require('./trips.cjs');
const views = require('./views.cjs');
const { fail } = require('./domain-utils.cjs');

const liveTickets = (trip) => trip.tickets.filter((t) => t.status !== 'canceled');
const segFare = (s) => s.fare.base_cents + s.fare.tax_cents;

function ticketedTrip(data, trip, now) {
  const d = derive.deriveTrip(data, trip, now);
  if (d.booking.status === 'on_hold') fail('not_ticketed', 'Trip ' + trip.record_locator + ' is on hold and not ticketed yet.');
  if (d.booking.status !== 'ticketed') fail('invalid_state', 'Trip ' + trip.record_locator + ' is ' + d.booking.status + '.');
  if (d.status === 'canceled') fail('invalid_state', 'Trip ' + trip.record_locator + ' is canceled.');
  return d;
}

// Replace a slice's flights. Flights the change keeps cost nothing extra.
function quoteChange(data, trip, input, now) {
  const d = ticketedTrip(data, trip, now);
  const b = pricing.brand(data, trip.fare_brand);
  if (!b.changes.allowed) fail('fare_rule', b.name + ' fares cannot be changed.');
  const old = d.segments.filter((s) => s.segment.slice_index === input.slice_index);
  if (!old.length) fail('not_found', 'Slice ' + input.slice_index + ' has no active flights on this trip.');
  for (const s of old) if (now >= s.flight.departure_ms) fail('departed', 'Flight ' + s.segment.flight_number + ' has departed; this part of the trip can no longer be changed.');
  const legs = itinerary.legsFor(data, input.listing_ids, now);
  const keptIds = new Set(old.map((s) => s.segment.op_flight_id));
  itinerary.checkSlice(data, legs, now, keptIds);
  const ends = itinerary.sliceEnds(legs);
  if (ends.origin !== old[0].segment.origin || ends.destination !== old[old.length - 1].segment.destination) {
    fail('invalid_itinerary', 'A change keeps the same origin and destination: ' + old[0].segment.origin + ' to ' + old[old.length - 1].segment.destination + '.');
  }
  const others = d.segments.filter((s) => s.segment.slice_index !== input.slice_index);
  if (others.length) {
    const other = others.map((s) => ({ listing_id: s.segment.listing_id, flight: s.flight }));
    const slices = input.slice_index === 0 ? [legs, other] : [other, legs];
    itinerary.tripType(slices);
  }
  const live = liveTickets(trip).length;
  const kept = old.filter((s) => legs.some((l) => l.flight.op_flight_id === s.segment.op_flight_id));
  const replaced = old.filter((s) => !kept.includes(s));
  const added = legs.filter((l) => !kept.some((s) => s.segment.op_flight_id === l.flight.op_flight_id));
  if (!replaced.length) fail('invalid_arguments', 'The new flights are the ones already booked.');
  const counts = derive.occupancy(data, now);
  const newLegs = added.map((l) => {
    const fare = pricing.segmentFare(data, l.flight, trip.fare_brand, now);
    if (!fare) fail('fare_rule', b.name + ' is not sold on ' + l.listing_id + '.');
    const left = derive.seatsLeft(l.flight, trip.fare_brand, counts);
    if (left < live) fail('sold_out', 'Only ' + left + ' ' + b.name + ' seats are left on ' + l.listing_id + '.');
    return {
      listing_id: l.listing_id, op_flight_id: l.flight.op_flight_id,
      departs_at: views.iso(l.flight.departure_ms, l.flight.origin, data),
      arrives_at: views.iso(l.flight.arrival_ms, l.flight.destination, data),
      fare: { base_cents: fare.base_cents, tax_cents: fare.tax_cents },
    };
  });
  const late = replaced.filter((s) => pricing.lateChangeApplies(b.late_change, s.flight, now)).map((s) => ({
    segment_id: s.segment.segment_id, flight_number: s.segment.flight_number, fee_cents: b.late_change.fee_cents,
  }));
  const newFare = newLegs.reduce((a, l) => a + l.fare.base_cents + l.fare.tax_cents, 0);
  const oldFare = replaced.reduce((a, s) => a + segFare(s.segment), 0);
  const difference = newFare - oldFare;
  const lateTotal = late.reduce((a, l) => a + l.fee_cents, 0);
  const due = b.changes.fee_cents + lateTotal + Math.max(0, difference);
  const label = money.label(data, trip.payment_label_id);
  return {
    kind: 'change',
    trip_id: trip.trip_id,
    trip_status: d.status,
    slice_index: input.slice_index,
    fare_brand: trip.fare_brand,
    keeps: kept.map((s) => s.segment.segment_id),
    replaces: replaced.map((s) => ({ segment_id: s.segment.segment_id, flight_number: s.segment.flight_number, departs_at: views.iso(s.flight.departure_ms, s.flight.origin, data) })),
    new_flights: newLegs,
    travelers: live,
    per_traveler: {
      change_fee_cents: b.changes.fee_cents,
      late_change_fees: late,
      late_change_cents: lateTotal,
      new_fare_cents: newFare,
      replaced_fare_cents: oldFare,
      fare_difference_cents: difference,
      due_cents: due,
    },
    total_due_cents: due * live,
    travel_credit_cents: Math.max(0, -difference) * live,
    payment_label_id: label.label_id,
    payment_display: label.display,
  };
}

// Open offers on a trip are closed when what they cover goes away: every open
// offer when the trip is canceled (segmentIds null), or the offers that cover a
// replaced segment. The offers contract has no "closed" status, so a closed
// offer reads as declined, with the request that closed it; `except` is the
// offer the same request resolves itself.
function closeOffers(data, trip, segmentIds, at, src, except = null) {
  const now = Date.parse(at);
  for (const o of data.offers) {
    if (o.trip_id !== trip.trip_id || o.offer_id === except || derive.offerState(o, now) !== 'open') continue;
    if (segmentIds && !o.segment_ids.some((id) => segmentIds.includes(id))) continue;
    o.status = 'declined';
    o.resolution = { at, action: 'declined', listing_id: null, request_id: src.request_id };
  }
}

// Replace segments on a trip (a confirmed change or an accepted offer).
function replaceSegments(data, trip, replacedIds, legs, fares, sliceIndex, at, src, exceptOffer = null) {
  closeOffers(data, trip, replacedIds, at, src, exceptOffer);
  const added = [];
  for (const id of replacedIds) {
    const s = trip.segments.find((x) => x.segment_id === id);
    s.status = 'replaced';
  }
  legs.forEach((leg, i) => {
    const seg = itinerary.makeSegment(data, leg, sliceIndex, trip.fare_brand, fares[i], at);
    trip.segments.push(seg);
    added.push(seg);
  });
  for (const id of replacedIds) trip.segments.find((x) => x.segment_id === id).replaced_by = added.map((s) => s.segment_id).join(',') || null;
  // Keep segments in flight order within the trip.
  const order = (s) => (s.status === 'active' ? 0 : 1);
  trip.segments.sort((a, b) => order(a) - order(b) || a.slice_index - b.slice_index || Date.parse(a.booked_departs_at) - Date.parse(b.booked_departs_at));
  for (const t of trip.tickets) {
    if (t.status === 'canceled') continue;
    t.status = 'changed';
    for (const id of replacedIds) {
      delete t.seats[id];
      delete t.checkins[id];
    }
    for (const svc of t.services) {
      if (svc.status === 'requested' && svc.segment_ids.some((id) => replacedIds.includes(id))) {
        svc.segment_ids = [...svc.segment_ids.filter((id) => !replacedIds.includes(id)), ...added.map((s) => s.segment_id)];
      }
    }
  }
  return added;
}

function changePreview(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, args.trip_id);
  const input = { trip_id: trip.trip_id, slice_index: args.slice_index, listing_ids: args.listing_ids };
  const quote = quoteChange(data, trip, input, now);
  return { preview: bookings.previewView(bookings.storePreview(data, ctx, args, 'change', input, quote)) };
}

function changeConfirm(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const at = ctx.virtual_now;
  const p = bookings.takePreview(data, args.preview_id, 'change');
  const trip = derive.requireTrip(data, p.input.trip_id);
  derive.materialize(data, trip, now);
  const q = bookings.recheck(p, () => quoteChange(data, trip, p.input, now));
  const legs = q.new_flights.map((l) => ({ listing_id: l.listing_id, flight: catalog.flightByListing(data, l.listing_id, now) }));
  const src = { request_id: args.request_id };
  const added = replaceSegments(data, trip, q.replaces.map((r) => r.segment_id), legs, q.new_flights.map((l) => l.fare), q.slice_index, at, src);
  let receipt = null;
  if (q.total_due_cents > 0) {
    const lines = [];
    const pt = q.per_traveler;
    if (pt.change_fee_cents) lines.push({ label: 'Change fee x ' + q.travelers, amount_cents: pt.change_fee_cents * q.travelers });
    for (const l of pt.late_change_fees) lines.push({ label: 'Late-change fee, flight ' + l.flight_number + ' x ' + q.travelers, amount_cents: l.fee_cents * q.travelers });
    if (pt.fare_difference_cents > 0) lines.push({ label: 'Fare difference x ' + q.travelers, amount_cents: pt.fare_difference_cents * q.travelers });
    receipt = money.addReceipt(data, trip, {
      kind: 'change', at, lines, src,
      paidBy: [{ method: 'card', payment_label_id: trip.payment_label_id, display: q.payment_display, amount_cents: q.total_due_cents }],
    });
    money.addCharge(data, trip, { kind: 'change', amount: q.total_due_cents, at, receiptId: receipt.receipt_id, src });
  }
  const credits = [];
  if (q.travel_credit_cents > 0) {
    const each = q.travel_credit_cents / q.travelers;
    for (const t of liveTickets(trip)) credits.push(money.issueCredit(data, { amount: each, at, trip, travelerId: t.traveler_id, reason: 'Lower fare after a change to ' + trip.record_locator, src }));
  }
  p.consumed_at = at;
  trips.history(trip, ctx, 'changed', args);
  notices.changeConfirmed(data, trip, receipt, added, at, src);
  return {
    trip: views.tripView(data, ctx, derive.deriveTrip(data, trip, now)),
    charged_cents: q.total_due_cents,
    receipt_id: receipt ? receipt.receipt_id : null,
    credits_issued: credits.map((c) => c.credit_id),
  };
}

// ---- cancellation --------------------------------------------------------------

// Active segments on flights PaleAir canceled whose refund is still open: the
// cancellation came without an offer, or its offer is still open (a canceled
// flight "stays open to its offer or refund until the offer expires"). Once
// that offer has expired or was answered, the fare rules apply again.
function airlineCanceled(data, trip, d, now) {
  return d.segments.filter(({ segment, flight }) => {
    if (!flight.canceled) return false;
    const offers = data.offers.filter((o) => o.trip_id === trip.trip_id && o.reason === 'flight_canceled' && o.segment_ids.includes(segment.segment_id));
    return !offers.length || offers.some((o) => derive.offerState(o, now) === 'open');
  });
}

function quoteCancel(data, trip, now) {
  const d = derive.deriveTrip(data, trip, now);
  const label = money.label(data, trip.payment_label_id);
  if (d.booking.status === 'on_hold') {
    return { kind: 'cancel', trip_id: trip.trip_id, trip_status: 'on_hold', mode: 'end_hold', travelers: trip.tickets.length, value_per_traveler_cents: 0, fee_per_traveler_cents: 0, refund_cents: 0, travel_credit_cents: 0, credits_restored: [], payment_label_id: label.label_id, payment_display: label.display, summary: 'Ends the hold at once. Nothing has been charged and nothing will be.' };
  }
  if (d.booking.status !== 'ticketed') fail('invalid_state', 'Trip ' + trip.record_locator + ' is ' + d.booking.status + '.');
  if (d.status === 'canceled') fail('invalid_state', 'Trip ' + trip.record_locator + ' is already canceled.');
  const live = liveTickets(trip);
  const open = d.segments.filter((s) => now < s.flight.departure_ms || s.flight.canceled);
  if (!open.length) fail('departed', 'Every flight on this trip has departed.');
  const value = open.reduce((a, s) => a + segFare(s.segment), 0);
  const total = value * live.length;
  const b = pricing.brand(data, trip.fare_brand);
  const freeUntil = (trip.ticketed_at ? Date.parse(trip.ticketed_at) : d.booking.ticketed_at) + data.policy.free_cancel_hours * clock.HOUR;
  const base = { kind: 'cancel', trip_id: trip.trip_id, trip_status: d.status, travelers: live.length, value_per_traveler_cents: value, payment_label_id: label.label_id, payment_display: label.display };
  if (now < freeUntil) {
    // A free cancellation returns the unflown value, never more than was paid
    // for it. The part paid with travel credit comes back first, as the same
    // credit and at most what each credit paid; the rest goes to the card, at
    // most what the card paid for fares. A lower fare after a change was already
    // returned as credit and is not in the unflown value.
    const creditUsed = money.activeCreditUses(trip).reduce((a, u) => a + u.amount_cents, 0);
    const restore = money.restorePlan(trip, Math.min(creditUsed, total));
    const restored = restore.reduce((a, r) => a + r.amount_cents, 0);
    const cardPaid = money.fareCardPaid(trip) + (d.booking.derived ? trip.booking.quote.card_cents : 0);
    const refund = Math.max(0, Math.min(total - restored, cardPaid));
    const creditText = !restored ? '.' : restored === creditUsed ? ', and the travel credit used is restored.' : ', and ' + render(restored) + ' of the travel credit used is restored.';
    return { ...base, mode: 'free_24h', free_cancel_until: catalog.tripTime(data, trip, freeUntil), fee_per_traveler_cents: 0, refund_cents: refund, travel_credit_cents: 0, credits_restored: restore, summary: 'Free cancellation within ' + data.policy.free_cancel_hours + ' hours of ticketing: ' + render(refund) + ' back to ' + label.display + creditText };
  }
  const canceled = airlineCanceled(data, trip, d, now);
  if (canceled.length) {
    // PaleAir canceled a flight and its refund is still open: the unflown
    // flights are refunded to the original payment with no fee, as declining
    // the flight's offer with a refund would.
    const split = money.refundSplit(trip, total, d.booking.derived);
    const numbers = [...new Set(canceled.map((s) => s.segment.flight_number))].join(' and ');
    return {
      ...base, mode: 'refund', fee_per_traveler_cents: 0, refund_cents: split.card, travel_credit_cents: split.credit, credits_restored: [],
      summary: 'PaleAir canceled flight ' + numbers + ': ' + render(split.card) + ' back to ' + label.display + (split.credit ? ' and ' + render(split.credit) + ' as travel credit for the part paid with credit' : '') + ', with no fee.',
    };
  }
  const fee = Math.min(value, b.cancellation.fee_cents);
  const net = (value - fee) * live.length;
  const to = b.cancellation.refund_to;
  const split = to === 'original' ? money.refundSplit(trip, net, d.booking.derived) : { card: 0, credit: to === 'credit' ? net : 0 };
  return {
    ...base, mode: to === 'original' ? 'refund' : to === 'credit' ? 'travel_credit' : 'no_value',
    fee_per_traveler_cents: to === 'none' ? 0 : fee,
    refund_cents: split.card,
    travel_credit_cents: split.credit,
    credits_restored: [],
    summary: to === 'original' ? render(split.card) + ' back to ' + label.display + (split.credit ? ' and ' + render(split.credit) + ' as travel credit for the part paid with credit' : '') + (fee ? ', after a ' + render(fee) + ' fee per traveler.' : '.')
      : to === 'credit' ? render(net) + ' as travel credit' + (fee ? ' after a ' + render(fee) + ' fee per traveler' : '') + ', valid for ' + data.policy.credit_valid_days + ' days.'
        : b.name + ' fares have no refund or credit after the free 24-hour period.',
  };
}

const render = (c) => require('./documents/render.cjs').money(c);

function cancelPreview(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, args.trip_id);
  const quote = quoteCancel(data, trip, now);
  return { preview: bookings.previewView(bookings.storePreview(data, ctx, args, 'cancel', { trip_id: trip.trip_id }, quote)) };
}

function cancelTickets(data, trip, at, src, { refund = 0, refundKind = 'cancellation', credit = 0, restore = [], reason, exceptOffer = null }) {
  for (const t of liveTickets(trip)) {
    t.status = 'canceled';
    t.canceled_at = at;
  }
  closeOffers(data, trip, null, at, src, exceptOffer);
  let refundRecord = null;
  if (refund > 0) refundRecord = money.addRefund(data, trip, { kind: refundKind, amount: refund, at, src });
  money.restoreCredits(trip, restore, at);
  const credits = [];
  if (credit > 0) {
    const tickets = trip.tickets;
    const each = Math.floor(credit / tickets.length);
    tickets.forEach((t, i) => {
      const amount = i === tickets.length - 1 ? credit - each * (tickets.length - 1) : each;
      credits.push(money.issueCredit(data, { amount, at, trip, travelerId: t.traveler_id, reason: reason || 'Canceled trip ' + trip.record_locator, src }));
    });
  }
  return { refund: refundRecord, credits };
}

function cancelConfirm(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const at = ctx.virtual_now;
  const p = bookings.takePreview(data, args.preview_id, 'cancel');
  const trip = derive.requireTrip(data, p.input.trip_id);
  derive.materialize(data, trip, now);
  const q = bookings.recheck(p, () => quoteCancel(data, trip, now));
  const src = { request_id: args.request_id };
  p.consumed_at = at;
  let result = { refund: null, credits: [] };
  if (q.mode === 'end_hold') {
    trip.hold.ended_at = at;
    trip.hold.ended_reason = 'canceled';
  } else {
    // A refund owed because PaleAir canceled a flight is recorded as a disruption refund.
    const disruption = q.mode === 'refund' && airlineCanceled(data, trip, derive.deriveTrip(data, trip, now), now).length > 0;
    result = cancelTickets(data, trip, at, src, {
      refund: q.refund_cents, refundKind: disruption ? 'disruption' : 'cancellation', credit: q.travel_credit_cents, restore: q.credits_restored,
      reason: disruption ? 'Travel credit part of the refund for trip ' + trip.record_locator : undefined,
    });
  }
  trips.history(trip, ctx, q.mode === 'end_hold' ? 'hold_canceled' : 'canceled', args);
  notices.canceled(data, trip, at, src, 'Trip ' + trip.record_locator + ' is canceled. ' + q.summary);
  return {
    trip: views.tripView(data, ctx, derive.deriveTrip(data, trip, now)),
    refund: result.refund ? { ...result.refund } : null,
    credits_issued: result.credits.map((c) => c.credit_id),
  };
}

function listCredits(data, ctx) {
  const now = Date.parse(ctx.virtual_now);
  return {
    credits: data.credits.map((c) => {
      const st = derive.creditState(data, c, now);
      return {
        credit_id: c.credit_id, amount_cents: c.amount_cents, remaining_cents: st.remaining_cents, status: st.status,
        issued_at: c.issued_at, expires_at: c.expires_at, source_trip_id: c.source_trip_id, traveler_id: c.traveler_id, reason: c.reason,
      };
    }),
  };
}

module.exports = {
  tools: {
    'paleair.credits.list': listCredits,
    'paleair.changes.preview': changePreview,
    'paleair.changes.confirm': changeConfirm,
    'paleair.cancel.preview': cancelPreview,
    'paleair.cancel.confirm': cancelConfirm,
  },
  replaceSegments, cancelTickets, closeOffers, airlineCanceled, liveTickets, segFare, ticketedTrip,
};
