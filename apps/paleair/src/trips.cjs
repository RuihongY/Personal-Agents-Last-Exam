'use strict';
// Workflow 3: manage a trip (seats, bags, special services, traveler details,
// splitting a booking, alerts) plus the trip reads and on-demand documents.
const catalog = require('./catalog.cjs');
const derive = require('./derive.cjs');
const money = require('./money.cjs');
const pricing = require('./pricing.cjs');
const render = require('./documents/render.cjs');
const views = require('./views.cjs');
const { fail, hash32, nextId } = require('./domain-utils.cjs');

// Every write on a trip first stores a derived ticket, then checks that the
// trip is ticketed and still open.
function writable(data, ctx, tripId, { allowHold = false } = {}) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, tripId);
  derive.materialize(data, trip, now);
  const d = derive.deriveTrip(data, trip, now);
  if (d.booking.status === 'on_hold' && !allowHold) fail('not_ticketed', 'Trip ' + trip.record_locator + ' is on hold and not ticketed yet.');
  if (d.booking.status === 'released') fail('invalid_state', 'Trip ' + trip.record_locator + ' was released and is no longer booked.');
  if (d.status === 'canceled') fail('invalid_state', 'Trip ' + trip.record_locator + ' is canceled.');
  return { trip, d, now };
}

function liveTicket(trip, travelerId) {
  const t = trip.tickets.find((x) => x.traveler_id === travelerId);
  if (!t) fail('not_found', 'Traveler ' + travelerId + ' is not on trip ' + trip.record_locator + '.');
  if (t.status === 'canceled') fail('invalid_state', 'The ticket of ' + travelerId + ' is canceled.');
  return t;
}

function openSegment(d, segmentId, now) {
  const s = d.segments.find((x) => x.segment.segment_id === segmentId);
  if (!s) fail('not_found', 'Segment ' + segmentId + ' is not an active flight of this trip.');
  if (now >= s.flight.departure_ms) fail('departed', 'Flight ' + s.segment.flight_number + ' has departed.');
  if (s.flight.canceled) fail('flight_canceled', 'Flight ' + s.segment.flight_number + ' is canceled.');
  return s;
}

function history(trip, ctx, action, args) {
  trip.history.push({ at: ctx.virtual_now, action, request_id: args.request_id });
}

// ---- seats -------------------------------------------------------------

function layout(data, flight) {
  const a = data.network.aircraft.find((x) => x.model === flight.aircraft);
  if (!a) fail('not_found', 'No seat map is available for this flight.');
  const blocks = a.layout.split('-');
  const positions = {};
  blocks.forEach((block, bi) => {
    [...block].forEach((letter, i) => {
      const edgeWindow = (bi === 0 && i === 0) || (bi === blocks.length - 1 && i === block.length - 1);
      const aisle = (bi > 0 && i === 0) || (bi < blocks.length - 1 && i === block.length - 1);
      positions[letter] = edgeWindow ? 'window' : aisle ? 'aisle' : 'middle';
    });
  });
  return { rows: a.rows, letters: blocks.join(''), positions };
}

// Seats taken by other customers are fixed per flight (deterministic), so the
// map does not change with time; this account's own assignments come on top.
function seatTaken(data, flight, seat) {
  return hash32(flight.op_flight_id + ':' + seat) % 100 < data.policy.seat_map_occupancy_percent;
}

function assignedSeats(data, opFlightId, now) {
  const out = new Map();
  for (const trip of data.trips) {
    const b = derive.bookingStatus(trip, now).status;
    if (b !== 'ticketed' && b !== 'on_hold') continue;
    for (const s of trip.segments) {
      if (s.status !== 'active' || s.op_flight_id !== opFlightId) continue;
      for (const t of trip.tickets) if (t.status !== 'canceled' && t.seats[s.segment_id]) out.set(t.seats[s.segment_id], { trip_id: trip.trip_id, traveler_id: t.traveler_id });
    }
  }
  return out;
}

function seatMap(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, args.trip_id);
  const d = derive.deriveTrip(data, trip, now);
  const s = d.segments.find((x) => x.segment.segment_id === args.segment_id);
  if (!s) fail('not_found', 'Segment ' + args.segment_id + ' is not an active flight of this trip.');
  const map = layout(data, s.flight);
  const assigned = assignedSeats(data, s.flight.op_flight_id, now);
  const rows = [];
  for (let r = 1; r <= map.rows; r++) {
    rows.push({
      row: r,
      seats: [...map.letters].map((letter) => {
        const seat = r + letter;
        const mine = assigned.get(seat);
        return {
          seat, position: map.positions[letter],
          status: mine ? (mine.trip_id === trip.trip_id ? 'yours' : 'occupied') : seatTaken(data, s.flight, seat) ? 'occupied' : 'available',
          traveler_id: mine && mine.trip_id === trip.trip_id ? mine.traveler_id : null,
        };
      }),
    });
  }
  const b = pricing.brand(data, s.segment.fare_brand);
  return {
    trip_id: trip.trip_id, segment_id: s.segment.segment_id, flight_number: s.segment.flight_number,
    seat_selection: b.seat_selection, seat_selection_rule: pricing.brandRules(b).seat_selection, rows,
  };
}

function freeSeat(data, map, flight, assigned, taken, preferred) {
  for (let r = 1; r <= map.rows; r++) {
    for (const letter of map.letters) {
      const seat = r + letter;
      if (!assigned.has(seat) && !taken.has(seat) && !seatTaken(data, flight, seat) && (!preferred || map.positions[letter] === preferred)) return seat;
    }
  }
  return null;
}

function selectSeats(data, ctx, args) {
  const { trip, d, now } = writable(data, ctx, args.trip_id);
  const s = openSegment(d, args.segment_id, now);
  const b = pricing.brand(data, s.segment.fare_brand);
  if (b.seat_selection !== 'included') fail('fare_rule', b.name + ': seats are assigned at check-in; seat selection is not offered.');
  const map = layout(data, s.flight);
  const assigned = assignedSeats(data, s.flight.op_flight_id, now);
  const chosen = new Set();
  for (const a of args.assignments) {
    const t = liveTicket(trip, a.traveler_id);
    const m = a.seat.match(/^(\d{1,2})([A-Z])$/);
    if (!m || +m[1] < 1 || +m[1] > map.rows || !map.letters.includes(m[2])) fail('invalid_arguments', 'Seat ' + a.seat + ' does not exist on this aircraft.');
    const holder = assigned.get(a.seat);
    const ownSeat = holder && holder.trip_id === trip.trip_id && holder.traveler_id === t.traveler_id;
    const releasing = holder && holder.trip_id === trip.trip_id && args.assignments.some((x) => x.traveler_id === holder.traveler_id);
    if ((holder && !ownSeat && !releasing) || (!holder && seatTaken(data, s.flight, a.seat)) || chosen.has(a.seat)) fail('seat_unavailable', 'Seat ' + a.seat + ' is not available.');
    chosen.add(a.seat);
  }
  for (const a of args.assignments) liveTicket(trip, a.traveler_id).seats[s.segment.segment_id] = a.seat;
  history(trip, ctx, 'seats_selected', args);
  return {
    trip_id: trip.trip_id, segment_id: s.segment.segment_id,
    assignments: args.assignments.map((a) => ({ traveler_id: a.traveler_id, seat: a.seat, position: map.positions[a.seat.slice(-1)] })),
  };
}

// ---- bags, services, traveler details -----------------------------------

function setBags(data, ctx, args) {
  const { trip, d, now } = writable(data, ctx, args.trip_id);
  if (!d.segments.some((s) => now < s.flight.departure_ms)) fail('departed', 'Every flight on this trip has departed.');
  const t = liveTicket(trip, args.traveler_id);
  const b = pricing.brand(data, trip.fare_brand);
  if (args.checked_bags > b.bags.max_checked) fail('fare_rule', 'At most ' + b.bags.max_checked + ' checked bags per traveler.');
  const fee = Math.max(0, pricing.bagFee(b, args.checked_bags) - pricing.bagFee(b, t.checked_bags));
  t.checked_bags = args.checked_bags;
  let receipt = null;
  if (fee > 0) {
    receipt = money.addReceipt(data, trip, {
      kind: 'bags', at: ctx.virtual_now, src: args,
      lines: [{ label: 'Checked bags (' + args.checked_bags + ' total) - ' + money.travelerName(t), amount_cents: fee }],
      paidBy: [{ method: 'card', payment_label_id: trip.payment_label_id, display: money.label(data, trip.payment_label_id).display, amount_cents: fee }],
    });
    money.addCharge(data, trip, { kind: 'bags', amount: fee, at: ctx.virtual_now, receiptId: receipt.receipt_id, src: args });
  }
  history(trip, ctx, 'bags_set', args);
  return {
    trip_id: trip.trip_id, traveler_id: t.traveler_id, checked_bags: t.checked_bags, included_checked_bags: b.bags.checked_included,
    fee_charged_cents: fee, receipt_id: receipt ? receipt.receipt_id : null,
    note: 'Bag fees are not refundable when bags are removed.',
  };
}

function requestService(data, ctx, args) {
  const { trip, d, now } = writable(data, ctx, args.trip_id);
  const t = liveTicket(trip, args.traveler_id);
  const def = data.policy.services.find((s) => s.code === args.service_code);
  if (!def) fail('invalid_arguments', 'Unknown special service ' + args.service_code + '.');
  const open = d.segments.filter((s) => now < s.flight.departure_ms && !s.flight.canceled).map((s) => s.segment.segment_id);
  const segs = args.segment_ids || open;
  if (new Set(segs).size !== segs.length) fail('invalid_arguments', 'Each segment may be listed only once.');
  if (!segs.length) fail('departed', 'No open flight is left on this trip.');
  for (const id of segs) if (!open.includes(id)) fail('invalid_arguments', 'Segment ' + id + ' is not an open flight of this trip.');
  if (t.services.some((x) => x.status === 'requested' && x.code === def.code && x.segment_ids.some((id) => segs.includes(id)))) {
    fail('invalid_state', def.name + ' is already requested for this traveler on these flights.');
  }
  const service = {
    service_id: nextId(data, 'service', 'svc-'), code: def.code, name: def.name, segment_ids: segs.slice(),
    status: 'requested', requested_at: ctx.virtual_now, canceled_at: null, request_id: args.request_id,
  };
  t.services.push(service);
  history(trip, ctx, 'service_requested', args);
  return { trip_id: trip.trip_id, traveler_id: t.traveler_id, service: { ...service } };
}

// A service can be canceled only on flights that have not departed (a canceled
// flight counts as not departed). When some of its flights have departed, the
// cancellation covers the rest: the service keeps its ID for the canceled
// flights, and the departed flights keep a requested record of their own, so
// nothing is written on a departed flight.
function cancelService(data, ctx, args) {
  const { trip, d, now } = writable(data, ctx, args.trip_id);
  for (const t of trip.tickets) {
    const s = t.services.find((x) => x.service_id === args.service_id);
    if (!s) continue;
    if (s.status !== 'requested') fail('invalid_state', 'Service ' + args.service_id + ' is already canceled.');
    const departed = s.segment_ids.filter((id) => {
      const x = d.segments.find((y) => y.segment.segment_id === id);
      return x && !x.flight.canceled && now >= x.flight.departure_ms;
    });
    if (departed.length === s.segment_ids.length) fail('departed', 'Every flight of service ' + args.service_id + ' has departed; it can no longer be canceled.');
    if (departed.length) {
      t.services.push({ ...s, service_id: nextId(data, 'service', 'svc-'), segment_ids: departed });
      s.segment_ids = s.segment_ids.filter((id) => !departed.includes(id));
    }
    s.status = 'canceled';
    s.canceled_at = ctx.virtual_now;
    history(trip, ctx, 'service_canceled', args);
    return { trip_id: trip.trip_id, traveler_id: t.traveler_id, service: { ...s } };
  }
  fail('not_found', 'Service ' + args.service_id + ' is not on this trip.');
}

function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function correctTraveler(data, ctx, args) {
  const { trip, d, now } = writable(data, ctx, args.trip_id);
  if (!d.segments.some((s) => now < s.flight.departure_ms)) fail('departed', 'Every flight on this trip has departed.');
  const t = liveTicket(trip, args.traveler_id);
  const c = args.corrections;
  if (!Object.keys(c).length) fail('invalid_arguments', 'No corrections were supplied.');
  // The limit applies to the name as booked, not to each call, so a series of
  // small corrections cannot turn the ticket into another person's. The first
  // correction stores the booked name on the ticket.
  const booked = t.booked_name || { first_name: t.traveler.first_name, last_name: t.traveler.last_name };
  const next = { ...t.traveler, ...c };
  const changed = distance((booked.first_name + ' ' + booked.last_name).toUpperCase(), (next.first_name + ' ' + next.last_name).toUpperCase());
  if (changed > data.policy.name_correction_max_chars) {
    fail('correction_limit', 'A name correction may change at most ' + data.policy.name_correction_max_chars + ' characters of the name as booked (' + booked.first_name + ' ' + booked.last_name + '); this one changes ' + changed + '. A different person needs a new ticket.');
  }
  if (c.date_of_birth !== undefined) require('./travelers.cjs').checkDate(c.date_of_birth, now);
  if (!t.booked_name) t.booked_name = booked;
  t.traveler = next;
  t.corrections.push({ at: ctx.virtual_now, fields: Object.keys(c).sort(), request_id: args.request_id });
  history(trip, ctx, 'traveler_corrected', args);
  return { trip_id: trip.trip_id, traveler_id: t.traveler_id, traveler: { ...t.traveler }, changed_characters: changed };
}

function setAlerts(data, ctx, args) {
  const { trip } = writable(data, ctx, args.trip_id, { allowHold: true });
  if (args.flight_delayed === undefined && args.gate_changed === undefined) fail('invalid_arguments', 'Set flight_delayed, gate_changed or both.');
  if (args.flight_delayed !== undefined) trip.alerts.flight_delayed = args.flight_delayed;
  if (args.gate_changed !== undefined) trip.alerts.gate_changed = args.gate_changed;
  history(trip, ctx, 'alerts_set', args);
  return { trip_id: trip.trip_id, alerts: { ...trip.alerts } };
}

// ---- split ---------------------------------------------------------------

// The moving travelers keep their rights under PaleAir's open offers: each open
// offer that covers a flight of the trip is copied to the new trip, with the
// same terms and deadline, as <offer_id>/<new record locator>.
function copyOffers(data, trip, child, idMap, now) {
  for (const o of data.offers.filter((x) => x.trip_id === trip.trip_id && derive.offerState(x, now) === 'open')) {
    const segmentIds = o.segment_ids.filter((id) => idMap[id]).map((id) => idMap[id]);
    if (!segmentIds.length) continue;
    const offerId = o.base_offer_id + '/' + child.record_locator;
    data.offers.push({ ...structuredClone(o), offer_id: offerId, trip_id: child.trip_id, segment_ids: segmentIds, status: 'open', resolution: null });
    const index = data.offer_index.find((x) => x.offer_id === o.base_offer_id);
    if (index) index.reached.push(offerId);
  }
}

function split(data, ctx, args) {
  const { trip, d, now } = writable(data, ctx, args.trip_id);
  if (!d.segments.some((s) => now < s.flight.departure_ms)) fail('departed', 'Every flight on this trip has departed.');
  if (new Set(args.traveler_ids).size !== args.traveler_ids.length) fail('invalid_arguments', 'Each traveler may be listed only once.');
  const moving = args.traveler_ids.map((id) => liveTicket(trip, id));
  const live = trip.tickets.filter((t) => t.status !== 'canceled');
  const staying = live.filter((t) => !args.traveler_ids.includes(t.traveler_id));
  if (!staying.length) fail('invalid_arguments', 'At least one traveler must stay on the original booking.');
  const locator = require('./bookings.cjs').newLocator(data);
  const idMap = {};
  const segments = trip.segments.filter((s) => s.status === 'active').map((s) => {
    const id = nextId(data, 'segment', 'seg-');
    idMap[s.segment_id] = id;
    return { ...structuredClone(s), segment_id: id, added_at: s.added_at };
  });
  const remap = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => idMap[k]).map(([k, v]) => [idMap[k], v]));
  const tickets = moving.map((t) => ({
    ...structuredClone(t), seats: remap(t.seats), checkins: remap(t.checkins),
    services: t.services.map((s) => ({ ...s, segment_ids: s.segment_ids.filter((x) => idMap[x]).map((x) => idMap[x]) })),
  }));
  const child = {
    trip_id: 'trip-' + locator, record_locator: locator, created_at: ctx.virtual_now, created_request_id: args.request_id,
    trip_type: trip.trip_type, fare_brand: trip.fare_brand, payment_label_id: trip.payment_label_id,
    segments, tickets, hold: null, ticketed_at: trip.ticketed_at, booking: null,
    charges: [], refunds: [], receipts: [], credit_uses: [], alerts: { ...trip.alerts },
    external_ref: trip.external_ref ? { ...trip.external_ref } : null, split_from: trip.trip_id,
    history: [{ at: ctx.virtual_now, action: 'split_from_' + trip.record_locator, request_id: args.request_id }],
  };
  money.moveFareShare(data, trip, child, tickets, live.length, ctx.virtual_now, { request_id: args.request_id });
  copyOffers(data, trip, child, idMap, now);
  trip.tickets = trip.tickets.filter((t) => !args.traveler_ids.includes(t.traveler_id));
  history(trip, ctx, 'split_to_' + locator, args);
  data.trips.push(child);
  return {
    original: views.tripView(data, ctx, derive.deriveTrip(data, trip, now), { detail: false }),
    new_trip: views.tripView(data, ctx, derive.deriveTrip(data, child, now), { detail: false }),
  };
}

// ---- reads -----------------------------------------------------------------

function listTrips(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  let trips = data.trips.map((t) => views.tripView(data, ctx, derive.deriveTrip(data, t, now), { detail: false }));
  if (args.status) trips = trips.filter((t) => t.status === args.status);
  if (args.include_past === false) trips = trips.filter((t) => !['completed', 'canceled', 'released'].includes(t.status));
  trips.sort((a, b) => {
    const x = a.slices[0] ? Date.parse(a.slices[0].segments[0].departs_at) : 0;
    const y = b.slices[0] ? Date.parse(b.slices[0].segments[0].departs_at) : 0;
    return x - y || (a.trip_id < b.trip_id ? -1 : 1);
  });
  return { trips };
}

function getTrip(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = data.trips.find((t) => t.trip_id === args.trip_id || t.record_locator === args.trip_id);
  if (!trip) fail('not_found', 'Trip ' + args.trip_id + ' was not found.');
  return { trip: views.tripView(data, ctx, derive.deriveTrip(data, trip, now)) };
}

function receipts(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, args.trip_id);
  const d = derive.deriveTrip(data, trip, now);
  const shadow = structuredClone(trip);
  if (d.booking.derived) money.issueBookingPayment(data, shadow, catalog.tripTime(data, trip, d.booking.ticketed_at), { request_id: trip.created_request_id });
  if (!shadow.receipts.length) fail('not_found', d.booking.status === 'on_hold' ? 'Trip ' + trip.record_locator + ' is on hold: no receipt until it is ticketed.' : 'This trip has no receipt.');
  const r = args.receipt_id ? shadow.receipts.find((x) => x.receipt_id === args.receipt_id) : shadow.receipts[shadow.receipts.length - 1];
  if (!r) fail('not_found', 'Receipt ' + args.receipt_id + ' is not on this trip.');
  return { trip_id: trip.trip_id, receipt: structuredClone(r), file: render.receipt(data, shadow, r) };
}

function itineraryFiles(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, args.trip_id);
  const d = derive.deriveTrip(data, trip, now);
  if (['released', 'canceled'].includes(d.status) && d.booking.status !== 'ticketed') fail('invalid_state', 'Trip ' + trip.record_locator + ' is ' + d.status + '.');
  const segs = d.segments.filter((s) => !args.segment_id || s.segment.segment_id === args.segment_id);
  if (!segs.length) fail('not_found', 'Segment ' + args.segment_id + ' is not an active flight of this trip.');
  // A canceled trip's files read CANCELLED, stamped when it was canceled.
  const canceledAt = Math.max(0, ...trip.tickets.filter((t) => t.canceled_at).map((t) => Date.parse(t.canceled_at)));
  return {
    trip_id: trip.trip_id,
    files: segs.map(({ segment, flight }) => {
      const st = data.flight_state[segment.op_flight_id];
      const stamp = Math.max(Date.parse(segment.added_at), st && st.updated_at ? Date.parse(st.updated_at) : 0, d.status === 'canceled' ? canceledAt : 0);
      return render.icsFile(trip, segment, render.icsEvent(data, trip, segment, flight, stamp));
    }),
  };
}

function boardingPass(data, ctx, args) {
  const now = Date.parse(ctx.virtual_now);
  const trip = derive.requireTrip(data, args.trip_id);
  const d = derive.deriveTrip(data, trip, now);
  if (d.booking.status !== 'ticketed') fail('not_ticketed', 'Trip ' + trip.record_locator + ' is not ticketed.');
  const s = d.segments.find((x) => x.segment.segment_id === args.segment_id);
  if (!s) fail('not_found', 'Segment ' + args.segment_id + ' is not an active flight of this trip.');
  const t = trip.tickets.find((x) => x.traveler_id === args.traveler_id);
  if (!t || t.status === 'canceled') fail('not_found', 'Traveler ' + args.traveler_id + ' has no ticket on this trip.');
  if (!t.checkins[s.segment.segment_id]) fail('not_checked_in', 'Check in before retrieving the boarding pass.');
  const v = views.segmentView(data, s.segment, s.flight);
  return {
    boarding_pass: {
      trip_id: trip.trip_id, record_locator: trip.record_locator, traveler_id: t.traveler_id, name: t.traveler.first_name + ' ' + t.traveler.last_name,
      ticket_number: t.ticket_number, segment_id: s.segment.segment_id, flight_number: s.segment.flight_number,
      origin: v.origin, destination: v.destination, departs_at: v.departs_at, gate: v.gate, seat: t.seats[s.segment.segment_id] || null,
      checked_in_at: t.checkins[s.segment.segment_id],
    },
    file: render.boardingPass(data, trip, t, s.segment, v, v.gate, t.seats[s.segment.segment_id] || null),
  };
}

module.exports = {
  tools: {
    'paleair.trips.list': listTrips,
    'paleair.trips.get': getTrip,
    'paleair.seats.map': seatMap,
    'paleair.receipts.get': receipts,
    'paleair.itinerary.get': itineraryFiles,
    'paleair.boardingpass.get': boardingPass,
    'paleair.seats.select': selectSeats,
    'paleair.bags.set': setBags,
    'paleair.services.request': requestService,
    'paleair.services.cancel': cancelService,
    'paleair.travelers.correct': correctTraveler,
    'paleair.trips.split': split,
    'paleair.alerts.set': setAlerts,
  },
  writable, liveTicket, openSegment, history, layout, assignedSeats, freeSeat, seatTaken,
};
