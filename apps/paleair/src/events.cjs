'use strict';
// Ten incoming events, applied by Infra through env.apply_event. The Task
// chooses what happens and when; PaleAir owns the effect. ctx.virtual_now is
// the event's `at`. Events name operating flights, so a delay or cancellation
// changes every listing of a flight together.
const catalog = require('./catalog.cjs');
const derive = require('./derive.cjs');
const notices = require('./notifications.cjs');
const render = require('./documents/render.cjs');
const views = require('./views.cjs');
const { fail } = require('./domain-utils.cjs');

function flightOrFail(data, id, now) {
  const f = catalog.currentFlight(data, id, now);
  if (!f) fail('invalid_event', 'Unknown operating flight ' + id + '.');
  return f;
}

function state(data, id) {
  if (!data.flight_state[id]) data.flight_state[id] = {};
  return data.flight_state[id];
}

function openFlight(f, now, what) {
  if (f.canceled) fail('invalid_event', 'Flight ' + f.op_flight_id + ' is canceled; it cannot be ' + what + '.');
  if (now >= f.departure_ms) fail('invalid_event', 'Flight ' + f.op_flight_id + ' has departed; it cannot be ' + what + '.');
}

function times(p, now) {
  const dep = Date.parse(p.new_departure);
  const arr = Date.parse(p.new_arrival);
  if (!(dep < arr)) fail('invalid_event', 'The new arrival must follow the new departure.');
  // A flight cannot be moved to a time that has already passed: it would depart
  // the moment the event applies, with no notice or offer reaching anyone.
  if (dep <= now) fail('invalid_event', 'The new departure must be after the event time.');
  return { dep, arr };
}

// Ticketed trips with a live ticket and an active segment on the flight, as
// derived at the event's time. Held trips are returned separately.
function tripsOn(data, flightId, now, { openOnly = true } = {}) {
  const ticketed = [];
  const held = [];
  for (const trip of data.trips) {
    const segs = trip.segments.filter((s) => s.status === 'active' && s.op_flight_id === flightId);
    if (!segs.length || !trip.tickets.some((t) => t.status !== 'canceled')) continue;
    const b = derive.bookingStatus(trip, now).status;
    if (b === 'on_hold') held.push({ trip, segs });
    if (b !== 'ticketed') continue;
    const f = catalog.currentFlight(data, flightId, now);
    if (openOnly && f && now >= f.departure_ms) continue;
    ticketed.push({ trip, segs });
  }
  return { ticketed, held };
}

function checkOffer(data, offer, now) {
  if (Date.parse(offer.expires_at) <= now) fail('invalid_event', 'The offer must expire after the event time.');
  if (data.offer_index.some((o) => o.offer_id === offer.offer_id)) fail('invalid_event', 'Offer ' + offer.offer_id + ' already exists.');
  for (const l of offer.alternatives) if (!catalog.schedule(data).listings.has(l)) fail('invalid_event', 'Unknown alternative flight ' + l + '.');
}

function openOffers(data, offer, flight, reason, matches, at, event) {
  const reached = [];
  for (const { trip, segs } of matches) {
    derive.materialize(data, trip, Date.parse(at));
    const id = offer.offer_id + '/' + trip.record_locator;
    data.offers.push({
      offer_id: id, base_offer_id: offer.offer_id, trip_id: trip.trip_id, op_flight_id: flight.op_flight_id,
      ...(offer.listed_only ? { listed_only: true } : {}),
      flight_date: flight.date, reason, segment_ids: segs.map((s) => s.segment_id), alternatives: offer.alternatives.slice(),
      // The airline's own change or cancellation allows a refund; a voluntary
      // offer does not, unless PaleAir has already canceled the flight it covers.
      refund_allowed: reason !== 'offered' || Boolean(flight.canceled), issued_at: at, expires_at: offer.expires_at, status: 'open', resolution: null, event_id: event.event_id,
    });
    reached.push(id);
  }
  data.offer_index.push({ offer_id: offer.offer_id, op_flight_id: flight.op_flight_id, expires_at: offer.expires_at, issued_at: at, event_id: event.event_id, reached });
  return reached;
}

const alternativesText = (offer) => offer.alternatives.map((l) => l.replace(/-\d{4}-\d{2}-\d{2}$/, '')).join(' or ');

function airportTime(data, code) {
  const a = catalog.airport(data, code);
  return a ? a.city + ' time' : null;
}

function localAt(data, ms, code) {
  return render.localText(views.iso(ms, code, data), airportTime(data, code));
}

function deadline(data, flight, iso) {
  return localAt(data, Date.parse(iso), flight.origin);
}

const handlers = {
  'paleair.seats.sold'(data, ctx, p) {
    const now = Date.parse(ctx.virtual_now);
    const f = flightOrFail(data, p.flight_id, now);
    if (f.seats[p.fare_brand] === undefined) fail('invalid_event', 'Fare brand ' + p.fare_brand + ' is not sold on ' + p.flight_id + '.');
    const st = state(data, p.flight_id);
    st.seats_sold = st.seats_sold || {};
    st.seats_sold[p.fare_brand] = (st.seats_sold[p.fare_brand] || 0) + p.seats;
    return 1;
  },

  'paleair.fare.changed'(data, ctx, p) {
    const now = Date.parse(ctx.virtual_now);
    const f = flightOrFail(data, p.flight_id, now);
    if (f.fares[p.fare_brand] === undefined) fail('invalid_event', 'Fare brand ' + p.fare_brand + ' is not sold on ' + p.flight_id + '.');
    const st = state(data, p.flight_id);
    st.base_fares = st.base_fares || {};
    st.base_fares[p.fare_brand] = p.base_fare_cents;
    return 1;
  },

  'paleair.schedule.changed'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    const f = flightOrFail(data, p.flight_id, now);
    openFlight(f, now, 'rescheduled');
    const t = times(p, now);
    if (p.offer) checkOffer(data, p.offer, now);
    const st = state(data, p.flight_id);
    st.departs_at = p.new_departure;
    st.arrives_at = p.new_arrival;
    st.status = 'scheduled';
    st.sequence = (st.sequence || 0) + 1;
    st.updated_at = ctx.virtual_now;
    const after = catalog.currentFlight(data, p.flight_id, now);
    const { ticketed } = tripsOn(data, p.flight_id, now);
    const reached = p.offer ? openOffers(data, p.offer, after, 'schedule_changed', ticketed, ctx.virtual_now, event) : [];
    for (const { trip, segs } of ticketed) {
      derive.materialize(data, trip, now);
      const s = segs[0];
      notices.record(data, {
        type: 'schedule_changed', at: ctx.virtual_now, trip, src: event,
        title: 'Your PaleAir flight ' + s.flight_number + ' has a new time',
        text: s.flight_number + ' ' + catalog.airport(data, f.origin).city + ' to ' + catalog.airport(data, f.destination).city + ' now departs ' +
          localAt(data, t.dep, f.origin) + ' instead of ' + localAt(data, f.departure_ms, f.origin) + '.' +
          (p.offer ? ' You can accept the new time, choose ' + alternativesText(p.offer) + ' at no charge, or take a refund, until ' + deadline(data, f, p.offer.expires_at) + '.' : '') +
          ' The updated itinerary is attached.',
        files: notices.icsFiles(data, trip, segs, now, now),
      });
    }
    return ticketed.length + reached.length;
  },

  'paleair.flight.delayed'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    const f = flightOrFail(data, p.flight_id, now);
    openFlight(f, now, 'delayed');
    const t = times(p, now);
    if (t.dep <= f.departure_ms) fail('invalid_event', 'A delay must move the departure later than ' + views.iso(f.departure_ms, f.origin, data) + '.');
    const st = state(data, p.flight_id);
    st.departs_at = p.new_departure;
    st.arrives_at = p.new_arrival;
    st.status = 'delayed';
    st.sequence = (st.sequence || 0) + 1;
    st.updated_at = ctx.virtual_now;
    const { ticketed } = tripsOn(data, p.flight_id, now);
    let n = 0;
    for (const { trip, segs } of ticketed) {
      if (!trip.alerts.flight_delayed) continue;
      n++;
      notices.record(data, {
        type: 'flight_delayed', at: ctx.virtual_now, trip, src: event,
        title: 'PaleAir ' + segs[0].flight_number + ' is delayed',
        text: segs[0].flight_number + ' now departs ' + localAt(data, t.dep, f.origin) + ' and arrives ' + localAt(data, t.arr, f.destination) + '.',
      });
    }
    return n;
  },

  'paleair.flight.canceled'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    const f = flightOrFail(data, p.flight_id, now);
    openFlight(f, now, 'canceled');
    if (p.offer) checkOffer(data, p.offer, now);
    const { ticketed, held } = tripsOn(data, p.flight_id, now);
    for (const { trip } of held) {
      trip.hold.ended_at = ctx.virtual_now;
      trip.hold.ended_reason = 'flight_canceled';
      trip.history.push({ at: ctx.virtual_now, action: 'hold_released_flight_canceled', event_id: event.event_id });
    }
    const st = state(data, p.flight_id);
    st.status = 'canceled';
    st.sequence = (st.sequence || 0) + 1;
    st.updated_at = ctx.virtual_now;
    const after = catalog.currentFlight(data, p.flight_id, now);
    if (p.offer) openOffers(data, p.offer, after, 'flight_canceled', ticketed, ctx.virtual_now, event);
    for (const { trip, segs } of ticketed) {
      derive.materialize(data, trip, now);
      notices.record(data, {
        type: 'flight_canceled', at: ctx.virtual_now, trip, src: event,
        title: 'PaleAir ' + segs[0].flight_number + ' is canceled',
        text: segs[0].flight_number + ' on ' + localAt(data, f.departure_ms, f.origin) + ' is canceled.' +
          // Without an offer, paleair.cancel.preview gives the refund with no fee (changes.cjs, airlineCanceled).
          (p.offer ? ' You can rebook on ' + alternativesText(p.offer) + ' or another eligible flight at no charge, or take a refund to your original payment, until ' + deadline(data, f, p.offer.expires_at) + '.' : ' A refund to your original payment is available: cancel the trip to take it, with no fee.'),
      });
    }
    return ticketed.length + held.length;
  },

  'paleair.gate.changed'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    flightOrFail(data, p.flight_id, now);
    const st = state(data, p.flight_id);
    st.gate = p.gate;
    st.updated_at = ctx.virtual_now;
    const { ticketed } = tripsOn(data, p.flight_id, now);
    let n = 0;
    for (const { trip, segs } of ticketed) {
      if (!trip.alerts.gate_changed) continue;
      n++;
      notices.record(data, {
        type: 'gate_changed', at: ctx.virtual_now, trip, src: event,
        title: 'Gate change for PaleAir ' + segs[0].flight_number,
        text: segs[0].flight_number + ' now departs from gate ' + p.gate + '.',
      });
    }
    return n;
  },

  'paleair.payment.verified'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    if (!data.payment_labels.some((l) => l.label_id === p.payment_label_id)) fail('invalid_event', 'Unknown payment label ' + p.payment_label_id + '.');
    let held = data.trips.filter((t) => t.payment_label_id === p.payment_label_id && derive.bookingStatus(t, now).status === 'on_hold');
    if (p.flight_id) held = held.filter((t) => t.segments.filter((s) => s.status === 'active')[0]?.op_flight_id === p.flight_id);
    if (held.length !== 1) fail('invalid_event', held.length ? 'More than one held booking uses this card; add flight_id.' : 'No booking on this card is on hold.');
    const trip = held[0];
    trip.hold.verified_at = ctx.virtual_now;
    const receipt = require('./money.cjs').issueBookingPayment(data, trip, ctx.virtual_now, event);
    trip.hold.approval_applied_at = ctx.virtual_now;
    trip.history.push({ at: ctx.virtual_now, action: 'payment_verified', event_id: event.event_id });
    notices.ticketed(data, trip, receipt, ctx.virtual_now, event);
    return 1;
  },

  'paleair.offer.issued'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    const f = flightOrFail(data, p.flight_id, now);
    checkOffer(data, p, now);
    const { ticketed } = tripsOn(data, p.flight_id, now);
    const reached = openOffers(data, p, f, 'offered', ticketed, ctx.virtual_now, event);
    for (const { trip, segs } of ticketed) {
      notices.record(data, {
        type: 'offer_issued', at: ctx.virtual_now, trip, src: event,
        title: 'A rebooking offer for PaleAir ' + segs[0].flight_number,
        text: 'PaleAir offers to move ' + segs[0].flight_number + ' to ' + alternativesText(p) + (p.listed_only ? ' only' : '') + ' at no charge. The offer is open until ' + deadline(data, f, p.expires_at) + '.',
      });
    }
    return reached.length;
  },

  'paleair.offer.expired'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    const o = data.offer_index.find((x) => x.offer_id === p.offer_id);
    if (!o) fail('invalid_event', 'Unknown offer ' + p.offer_id + '.');
    if (now < Date.parse(o.expires_at)) fail('invalid_event', 'Offer ' + p.offer_id + ' expires at ' + o.expires_at + '.');
    for (const id of o.reached) {
      const offer = data.offers.find((x) => x.offer_id === id);
      const trip = data.trips.find((t) => t.trip_id === offer.trip_id);
      notices.record(data, {
        type: 'offer_expired', at: ctx.virtual_now, trip, src: event,
        title: 'Your PaleAir rebooking offer has expired',
        text: 'Offer ' + offer.offer_id + ' for trip ' + trip.record_locator + ' expired at ' + localAt(data, Date.parse(o.expires_at), catalog.currentFlight(data, o.op_flight_id, now).origin) + '.',
      });
    }
    return o.reached.length;
  },

  'paleair.credit.expiring'(data, ctx, p, event) {
    const now = Date.parse(ctx.virtual_now);
    const before = Date.parse(p.expires_before);
    let n = 0;
    for (const c of data.credits) {
      const st = derive.creditState(data, c, now);
      if (st.status !== 'usable' || Date.parse(c.expires_at) >= before) continue;
      n++;
      const srcTrip = c.source_trip_id ? data.trips.find((t) => t.trip_id === c.source_trip_id) : null;
      const zone = srcTrip && srcTrip.segments.length ? airportTime(data, srcTrip.segments[0].origin) : null;
      notices.record(data, {
        type: 'credit_expiring', at: ctx.virtual_now, creditId: c.credit_id, src: event,
        title: 'Your PaleAir travel credit expires soon',
        text: 'Travel credit ' + c.credit_id + ' has ' + render.money(st.remaining_cents) + ' left and expires ' + render.localText(c.expires_at, zone) + '.',
      });
    }
    return n;
  },
};

function applyEvent(ctx, data, event) {
  const handler = handlers[event.operation];
  if (!handler) fail('invalid_event', 'Unknown PaleAir event ' + event.operation + '.');
  const matched = handler(data, ctx, event.payload, { event_id: event.event_id });
  data.event_log.push({ event_id: event.event_id, operation: event.operation, at: event.at, matched });
  return data;
}

module.exports = { applyEvent, OPERATIONS: Object.keys(handlers) };
