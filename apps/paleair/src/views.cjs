'use strict';
// Read models returned by tools. Times are local to the airport, with offsets.
const catalog = require('./catalog.cjs');
const clock = require('./clock.cjs');
const derive = require('./derive.cjs');
const money = require('./money.cjs');

const iso = (ms, code, data) => clock.localIso(ms, catalog.airport(data, code).timezone);
const nowIso = (ctx) => ctx.virtual_now;

function flightStatus(flight) {
  return flight.canceled ? 'canceled' : flight.status;
}

// One marketed flight. Aircraft is not part of this view: only fares.get names it.
function listingView(data, listingId, flight) {
  const number = listingId.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  return {
    listing_id: listingId,
    flight_number: number,
    marketing_carrier: catalog.carrierView(data, catalog.carrierOfNumber(number)),
    operating_carrier: catalog.carrierView(data, flight.operating_carrier),
    codeshare: catalog.carrierOfNumber(number) !== flight.operating_carrier,
    origin: catalog.airportView(data, flight.origin),
    destination: catalog.airportView(data, flight.destination),
    departs_at: iso(flight.departure_ms, flight.origin, data),
    arrives_at: iso(flight.arrival_ms, flight.destination, data),
    duration_minutes: Math.round((flight.arrival_ms - flight.departure_ms) / 60000),
    status: flightStatus(flight),
  };
}

function segmentView(data, segment, flight) {
  const v = {
    segment_id: segment.segment_id,
    slice_index: segment.slice_index,
    listing_id: segment.listing_id,
    flight_number: segment.flight_number,
    marketing_carrier: catalog.carrierView(data, segment.marketing_carrier),
    operating_carrier: catalog.carrierView(data, segment.operating_carrier),
    origin: catalog.airportView(data, segment.origin),
    destination: catalog.airportView(data, segment.destination),
    departs_at: iso(flight.departure_ms, segment.origin, data),
    arrives_at: iso(flight.arrival_ms, segment.destination, data),
    booked_departs_at: segment.booked_departs_at,
    booked_arrives_at: segment.booked_arrives_at,
    fare_brand: segment.fare_brand,
    flight_status: flightStatus(flight),
    gate: flight.historical ? null : flight.gate,
  };
  return v;
}

function holdView(trip, booking) {
  if (!trip.hold) return null;
  return {
    status: booking.status === 'ticketed' ? 'approved' : booking.status === 'on_hold' ? 'waiting_for_bank' : booking.status,
    confirmed_at: trip.hold.confirmed_at,
    release_at: trip.hold.release_at,
  };
}

const LABELS = {
  on_hold: 'ON HOLD – not ticketed', released: 'RELEASED – not ticketed; seats returned, nothing charged',
  canceled: 'CANCELED', ticketed: 'TICKETED', completed: 'COMPLETED',
};

// The derived receipt and charge of a trip whose bank approval time has passed
// but which no write has stored yet. Reads show it exactly as it will be stored.
function derivedPayment(data, d) {
  if (!d.booking.derived) return { charges: [], receipts: [], ticketed_at: null };
  const at = catalog.tripTime(data, d.trip, d.booking.ticketed_at);
  const shadow = structuredClone(d.trip);
  money.issueBookingPayment(data, shadow, at, { request_id: d.trip.created_request_id });
  return { charges: shadow.charges.slice(d.trip.charges.length), receipts: shadow.receipts.slice(d.trip.receipts.length), ticketed_at: at };
}

function tripView(data, ctx, d, { detail = true } = {}) {
  const now = Date.parse(ctx.virtual_now);
  const t = d.trip;
  const extra = derivedPayment(data, d);
  const segments = d.segments.map(({ segment, flight }) => segmentView(data, segment, flight));
  const slices = [...new Set(segments.map((s) => s.slice_index))].sort().map((i) => {
    const segs = segments.filter((s) => s.slice_index === i);
    return { slice_index: i, origin: segs[0].origin.code, destination: segs[segs.length - 1].destination.code, segments: segs };
  });
  const label = money.label(data, t.payment_label_id);
  const view = {
    trip_id: t.trip_id,
    record_locator: t.record_locator,
    status: d.status,
    status_label: LABELS[d.status],
    trip_type: t.trip_type,
    fare_brand: t.fare_brand,
    created_at: t.created_at,
    ticketed_at: d.booking.status === 'ticketed' ? t.ticketed_at || extra.ticketed_at : null,
    hold: holdView(t, d.booking),
    payment: { payment_label_id: t.payment_label_id, display: label.display },
    slices,
    travelers: d.tickets.map(({ ticket, coupons }) => ({
      traveler_id: ticket.traveler_id,
      name: ticket.traveler.first_name + ' ' + ticket.traveler.last_name,
      ticket_number: d.booking.status === 'ticketed' ? ticket.ticket_number : null,
      ticket_status: ticket.status,
      coupons: coupons.map((c) => ({ ...c, seat: ticket.seats[c.segment_id] || null })),
      checked_bags: ticket.checked_bags,
      services: ticket.services.map((s) => ({ ...s })),
    })),
  };
  if (!detail) return view;
  const charges = [...t.charges, ...extra.charges];
  const receipts = [...t.receipts, ...extra.receipts];
  return {
    ...view,
    paid_cents: charges.reduce((a, c) => a + c.amount_cents, 0) - t.refunds.reduce((a, r) => a + r.amount_cents, 0),
    charges,
    refunds: t.refunds.map((r) => ({ ...r })),
    travel_credit_used: t.credit_uses.filter((u) => !u.voided_at).map((u) => ({ credit_id: u.credit_id, amount_cents: u.amount_cents })),
    credits_issued: data.credits.filter((c) => c.source_trip_id === t.trip_id).map((c) => c.credit_id),
    receipts: receipts.map((r) => ({ receipt_id: r.receipt_id, kind: r.kind, issued_at: r.issued_at, total_cents: r.total_cents })),
    offers: data.offers.filter((o) => o.trip_id === t.trip_id).map((o) => offerView(data, o, now)),
    alerts: { ...t.alerts },
    notices: data.notifications.filter((n) => n.trip_id === t.trip_id).map((n) => ({ notification_id: n.notification_id, type: n.type, created_at: n.created_at, title: n.title, text: n.text })),
    external_ref: t.external_ref,
    split_from: t.split_from,
    history: t.history.map((h) => ({ ...h })),
  };
}

function offerView(data, o, now) {
  return {
    offer_id: o.offer_id,
    trip_id: o.trip_id,
    reason: o.reason,
    flight_id: o.op_flight_id,
    affected_segment_ids: o.segment_ids.slice(),
    alternatives: o.alternatives.slice(),
    ...(o.listed_only ? { listed_only: true } : {}),
    refund_allowed: o.refund_allowed,
    issued_at: o.issued_at,
    expires_at: o.expires_at,
    status: derive.offerState(o, now),
    resolution: o.resolution ? { ...o.resolution } : null,
  };
}

module.exports = { listingView, segmentView, tripView, offerView, flightStatus, iso, nowIso, LABELS };
