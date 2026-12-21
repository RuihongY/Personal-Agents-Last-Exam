#!/usr/bin/env node
'use strict';
// Generates tools.json, the seed/state/event schemas and contribution.json from
// one place, so the 33 tool contracts share their fragments. Run with --check to
// fail on drift (the business tests do this).
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const APP = require(path.join(ROOT, 'app.json'));

// ---- fragments ------------------------------------------------------------------
const str = (min = 1, max = 200) => ({ type: 'string', minLength: min, maxLength: max });
const ID = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$' };
const OFFER_ID = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,149}$' };
const DT = { type: 'string', format: 'date-time' };
const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const INT = (min = 0, max) => (max === undefined ? { type: 'integer', minimum: min } : { type: 'integer', minimum: min, maximum: max });
const CENTS = INT(0, 100000000);
const SIGNED_CENTS = INT(-100000000, 100000000);
const BOOL = { type: 'boolean' };
const nullable = (s) => ({ anyOf: [s, { type: 'null' }] });
const arr = (items, max = 1000, min = 0) => ({ type: 'array', items, minItems: min, maxItems: max });
const map = (value) => ({ type: 'object', additionalProperties: value });
const AIRPORT = { type: 'string', pattern: '^[A-Z]{3}$' };
const CARRIER = { type: 'string', pattern: '^[A-Z0-9]{2}$' };
const NUMBER = { type: 'string', pattern: '^[A-Z0-9]{2}\\d{1,4}$' };
const LISTING = { type: 'string', pattern: '^[A-Z0-9]{2}\\d{1,4}-\\d{4}-\\d{2}-\\d{2}$' };
const OP_FLIGHT = { type: 'string', pattern: '^op-[A-Z0-9]{2}\\d{1,4}-\\d{4}-\\d{2}-\\d{2}$' };
const SEAT = { type: 'string', pattern: '^\\d{1,2}[A-Z]$' };
const LOCATOR = { type: 'string', pattern: '^[A-Z2-9]{6}$' };
// A slice has at most three flights (two connections, when policy.max_connections
// allows them), so a round trip has at most six active segments.
const MAX_LEGS = 3;
const MAX_SEGMENTS = 2 * MAX_LEGS;
const VERSION = { type: 'object', properties: { epoch: INT(1), revision: INT(0) }, required: ['epoch', 'revision'], additionalProperties: false };

function obj(properties, optional = [], extra = false) {
  return { type: 'object', properties, required: Object.keys(properties).filter((k) => !optional.includes(k)), additionalProperties: extra };
}

// ---- seed / state data --------------------------------------------------------------
const SOURCE = { request_id: ID, event_id: ID };
const flightDef = {
  operating_carrier: CARRIER, operating_number: NUMBER, listings: arr(NUMBER, 6, 1), origin: AIRPORT, destination: AIRPORT,
  departs: { type: 'string', pattern: '^\\d{2}:\\d{2}$' }, duration_minutes: INT(20, 1200), aircraft: str(1, 80),
  fares: map(INT(1, 10000000)), seats: map(INT(0, 500)), married_group: str(1, 60),
};
const pattern = obj({ ...flightDef, days_of_week: { ...arr(INT(1, 7), 7, 1), uniqueItems: true } }, ['days_of_week', 'married_group']);
const explicitFlight = obj({ ...flightDef, date: DATE }, ['married_group']);
const traveler = obj({ traveler_id: ID, first_name: str(1, 60), last_name: str(1, 60), date_of_birth: DATE, known_traveler_number: nullable(str(1, 20)), person_id: nullable(ID) });
const ticketTraveler = obj({ first_name: str(1, 60), last_name: str(1, 60), date_of_birth: DATE, known_traveler_number: nullable(str(1, 20)), person_id: nullable(ID) });
const service = obj({ service_id: ID, code: str(1, 40), name: str(1, 80), segment_ids: arr(ID, MAX_SEGMENTS), status: { enum: ['requested', 'canceled'] }, requested_at: DT, canceled_at: nullable(DT), request_id: ID });
const ticket = obj({
  ticket_number: { type: 'string', pattern: '^[A-Z2-9]{6}-\\d{1,2}$' }, traveler_id: ID, traveler: ticketTraveler,
  status: { enum: ['booked', 'changed', 'canceled'] }, issued_at: nullable(DT), canceled_at: nullable(DT),
  seats: map(nullable(SEAT)), checked_bags: INT(0, 5), services: arr(service, 20), checkins: map(DT),
  corrections: arr(obj({ at: DT, fields: arr(str(1, 40), 4), request_id: ID }), 20),
  // The name as booked, stored by the first correction: the name-correction limit is measured against it.
  booked_name: obj({ first_name: str(1, 60), last_name: str(1, 60) }),
}, ['canceled_at', 'booked_name']);
const segment = obj({
  segment_id: ID, slice_index: INT(0, 1), listing_id: LISTING, op_flight_id: OP_FLIGHT, flight_number: NUMBER,
  marketing_carrier: CARRIER, operating_carrier: CARRIER, operating_number: NUMBER, origin: AIRPORT, destination: AIRPORT,
  booked_departs_at: DT, booked_arrives_at: DT, fare_brand: ID, fare: obj({ base_cents: CENTS, tax_cents: CENTS }),
  status: { enum: ['active', 'replaced'] }, ics_sequence: INT(0, 1000), added_at: DT, replaced_by: nullable(str(1, 200)),
});
const hold = obj({ confirmed_at: DT, release_at: DT, approve_at: nullable(DT), verified_at: nullable(DT), ended_at: nullable(DT), ended_reason: nullable({ enum: ['canceled', 'flight_canceled'] }), approval_applied_at: nullable(DT) });
const charge = obj({ charge_id: ID, kind: { enum: ['booking', 'change', 'bags'] }, amount_cents: CENTS, payment_label_id: ID, at: DT, receipt_id: ID, ...SOURCE }, ['request_id', 'event_id']);
const refund = obj({ refund_id: ID, kind: { enum: ['cancellation', 'disruption'] }, amount_cents: CENTS, destination: { const: 'original_payment' }, payment_label_id: ID, at: DT, ...SOURCE }, ['request_id', 'event_id']);
const receiptFlight = obj({ flight_number: NUMBER, origin: AIRPORT, destination: AIRPORT, departs_at: DT, operated_by: nullable(str(1, 80)) });
const paidBy = obj({ method: { enum: ['card', 'travel_credit'] }, payment_label_id: ID, display: str(1, 80), credit_id: ID, amount_cents: CENTS }, ['payment_label_id', 'display', 'credit_id']);
const receipt = obj({ receipt_id: ID, kind: { enum: ['booking', 'change', 'bags'] }, issued_at: DT, flights: arr(receiptFlight, 8), lines: arr(obj({ label: str(1, 200), amount_cents: SIGNED_CENTS }), 40), total_cents: SIGNED_CENTS, paid_by: arr(paidBy, 10), ...SOURCE }, ['request_id', 'event_id']);
const trip = obj({
  trip_id: ID, record_locator: LOCATOR, created_at: DT, created_request_id: ID, trip_type: { enum: ['one_way', 'round_trip'] },
  fare_brand: ID, payment_label_id: ID, segments: arr(segment, 40, 1), tickets: arr(ticket, 6, 0), hold: nullable(hold),
  ticketed_at: nullable(DT), booking: nullable(obj({ preview_id: nullable(ID), quote: { type: 'object' } })),
  charges: arr(charge, 100), refunds: arr(refund, 100), receipts: arr(receipt, 100),
  credit_uses: arr(obj({ credit_id: ID, amount_cents: CENTS, at: DT, voided_at: nullable(DT) }), 10),
  alerts: obj({ flight_delayed: BOOL, gate_changed: BOOL }),
  external_ref: nullable(obj({ app_id: ID, account_id: ID, object_type: str(1, 60), object_id: ID })),
  split_from: nullable(ID),
  history: arr(obj({ at: DT, action: str(1, 80), ...SOURCE }, ['request_id', 'event_id']), 500),
});
const credit = obj({ credit_id: ID, amount_cents: CENTS, currency: { type: 'string', pattern: '^[A-Z]{3}$' }, issued_at: DT, expires_at: DT, source_trip_id: nullable(ID), traveler_id: nullable(ID), reason: str(1, 200), ...SOURCE }, ['request_id', 'event_id']);
const preview = obj({ preview_id: ID, kind: { enum: ['booking', 'change', 'cancel'] }, created_at: DT, request_id: ID, consumed_at: nullable(DT), input: { type: 'object' }, quote: { type: 'object' } });
const OFFER_REASONS = ['schedule_changed', 'flight_canceled', 'offered'];
const offer = obj({
  offer_id: OFFER_ID, base_offer_id: ID, trip_id: ID, op_flight_id: OP_FLIGHT, flight_date: DATE, reason: { enum: OFFER_REASONS },
  segment_ids: arr(ID, MAX_SEGMENTS, 1), alternatives: arr(LISTING, 10), refund_allowed: BOOL, issued_at: DT, expires_at: DT,
  status: { enum: ['open', 'accepted', 'declined'] },
  resolution: nullable(obj({ at: DT, action: { enum: ['kept_new_time', 'rebooked', 'refund', 'declined'] }, listing_id: nullable(LISTING), request_id: ID })),
  event_id: ID, listed_only: BOOL,
}, ['listed_only']);
const NOTICE_TYPES = ['booking_ticketed', 'booking_on_hold', 'change_confirmed', 'schedule_changed', 'cancellation_confirmed', 'flight_delayed', 'flight_canceled', 'gate_changed', 'offer_issued', 'offer_expired', 'credit_expiring'];
const icsSnapshot = obj({ uid: str(1, 200), dtstamp: DT, start: DT, end: DT, summary: str(1, 300), location: str(1, 200), sequence: INT(0, 100000), status: { enum: ['confirmed', 'canceled'] } });
const noticeFile = obj({ kind: { enum: ['receipt', 'ics'] }, receipt_id: ID, segment_id: ID, filename: str(1, 160), event: icsSnapshot }, ['receipt_id', 'segment_id', 'event']);
const notification = obj({
  notification_id: ID, type: { enum: NOTICE_TYPES }, created_at: DT, trip_id: nullable(ID), credit_id: nullable(ID), email_notices: BOOL,
  channel: { enum: ['channel.email', 'channel.email.attachments'] }, title: str(1, 200), text: str(1, 4000), files: arr(noticeFile, 8), ...SOURCE,
}, ['request_id', 'event_id']);
const flightState = obj({
  departs_at: DT, arrives_at: DT, status: { enum: ['scheduled', 'delayed', 'canceled'] }, gate: { type: 'string', pattern: '^[A-Z0-9]{1,5}$' },
  sequence: INT(0, 1000), updated_at: DT, seats_sold: map(INT(0, 1000)), base_fares: map(INT(1, 10000000)),
}, ['departs_at', 'arrives_at', 'status', 'gate', 'sequence', 'updated_at', 'seats_sold', 'base_fares']);
const brand = obj({
  brand_id: ID, name: str(1, 60), rank: INT(1, 10),
  changes: obj({ allowed: BOOL, fee_cents: CENTS }),
  cancellation: obj({ refund_to: { enum: ['original', 'credit', 'none'] }, fee_cents: CENTS }),
  seat_selection: { enum: ['included', 'not_offered'] },
  bags: obj({ carry_on: BOOL, checked_included: INT(0, 3), checked_fee_cents: arr(CENTS, 5, 1), max_checked: INT(0, 5) }),
  late_change: nullable(obj({ within_days: INT(1, 60), fee_cents: CENTS })),
  round_trip_only: BOOL,
});
const bank = obj({ mode: { enum: ['approve', 'verify'] }, approve_after_minutes: INT(1, 4320), hold_hours: INT(1, 72) }, ['approve_after_minutes', 'hold_hours']);
const policy = obj({
  currency: { type: 'string', pattern: '^[A-Z]{3}$' }, advance_pricing: arr(obj({ min_days: INT(0, 365), percent: INT(1, 1000) }), 10, 1),
  tax_basis_points: INT(0, 5000), segment_fee_cents: CENTS, free_cancel_hours: INT(0, 72), checkin_open_hours: INT(1, 72),
  checkin_close_minutes: INT(0, 240), booking_cutoff_minutes: INT(0, 1440), min_connection_minutes: INT(20, 600), max_connection_minutes: INT(30, 1440),
  max_connections: INT(1, 2), credit_valid_days: INT(1, 1000), name_correction_max_chars: INT(0, 20), seat_map_occupancy_percent: INT(0, 95),
  services: arr(obj({ code: str(1, 40), name: str(1, 80), description: str(1, 300) }), 20),
}, ['max_connections']);

const seed = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:pale:paleair:seed:1',
  ...obj({
    account_id: ID, owner_person_id: ID,
    settings: obj({ email_notices: BOOL }),
    network: obj({
      carriers: arr(obj({ code: CARRIER, name: str(1, 80), country: str(1, 80), home: BOOL }), 20, 1),
      airports: arr(obj({ code: AIRPORT, name: str(1, 120), city: str(1, 80), country: str(1, 80), timezone: str(1, 60) }), 60, 2),
      aircraft: arr(obj({ model: str(1, 80), layout: { type: 'string', pattern: '^[A-Z]{1,4}(-[A-Z]{1,4}){1,3}$' }, rows: INT(1, 80) }), 50, 1),
    }),
    fare_brands: arr(brand, 6, 1),
    policy,
    schedule: obj({
      start_date: DATE, days: INT(1, 21), patterns: arr(pattern, 400), flights: arr(explicitFlight, 4000),
      // Optional: generated flights' fares and seats vary by weekday and by flight (see src/catalog.cjs variedOffer).
      variation: obj({ key: str(1, 60), weekday_percent: arr(INT(50, 200), 7, 7), fare_spread_percent: INT(0, 50), seat_spread_percent: INT(0, 100) }),
    }, ['variation']),
    travelers: arr(traveler, 50),
    payment_labels: arr(obj({ label_id: ID, display: str(1, 80), bank }), 10),
    trips: arr(trip, 500),
    credits: arr(credit, 500),
    previews: arr(preview, 2000),
    offers: arr(offer, 500),
    offer_index: arr(obj({ offer_id: ID, op_flight_id: OP_FLIGHT, expires_at: DT, issued_at: DT, event_id: ID, reached: arr(OFFER_ID, 500) }), 500),
    notifications: arr(notification, 2000),
    flight_state: map(flightState),
    event_log: arr(obj({ event_id: ID, operation: str(1, 60), at: DT, matched: INT(0) }), 5000),
    counters: map(INT(0)),
  }),
};

// ---- events ---------------------------------------------------------------------------
const offerPayload = obj({ offer_id: ID, alternatives: arr(LISTING, 10), expires_at: DT });
const EVENTS = {
  'paleair.seats.sold': obj({ flight_id: OP_FLIGHT, fare_brand: ID, seats: INT(1, 500) }),
  'paleair.fare.changed': obj({ flight_id: OP_FLIGHT, fare_brand: ID, base_fare_cents: INT(1, 10000000) }),
  'paleair.schedule.changed': obj({ flight_id: OP_FLIGHT, new_departure: DT, new_arrival: DT, offer: offerPayload }, ['offer']),
  'paleair.flight.delayed': obj({ flight_id: OP_FLIGHT, new_departure: DT, new_arrival: DT }),
  'paleair.flight.canceled': obj({ flight_id: OP_FLIGHT, offer: offerPayload }, ['offer']),
  'paleair.gate.changed': obj({ flight_id: OP_FLIGHT, gate: { type: 'string', pattern: '^[A-Z0-9]{1,5}$' } }),
  'paleair.payment.verified': obj({ payment_label_id: ID, flight_id: OP_FLIGHT }, ['flight_id']),
  'paleair.offer.issued': obj({ offer_id: ID, flight_id: OP_FLIGHT, alternatives: arr(LISTING, 10, 1), expires_at: DT, listed_only: BOOL }, ['listed_only']),
  'paleair.offer.expired': obj({ offer_id: ID }),
  'paleair.credit.expiring': obj({ expires_before: DT }),
};
const events = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:pale:paleair:events:1',
  anyOf: Object.entries(EVENTS).map(([op, payload]) => obj({ event_id: ID, at: DT, operation: { const: op }, payload })),
};

// ---- tool outputs ---------------------------------------------------------------------
const carrierRef = obj({ code: CARRIER, name: str(1, 80), country: str(1, 80) });
const airportRef = obj({ code: AIRPORT, name: str(1, 120), city: str(1, 80) });
const FLIGHT_STATUS = { enum: ['scheduled', 'delayed', 'canceled', 'departed', 'arrived'] };
const listingView = obj({
  listing_id: LISTING, flight_number: NUMBER, marketing_carrier: carrierRef, operating_carrier: carrierRef, codeshare: BOOL,
  origin: airportRef, destination: airportRef, departs_at: DT, arrives_at: DT, duration_minutes: INT(0), status: FLIGHT_STATUS,
});
const rules = obj({
  brand_id: ID, name: str(1, 60), changes: str(1, 300), late_change: nullable(str(1, 300)), cancellation: str(1, 300),
  seat_selection: str(1, 300), bags: str(1, 300), round_trip_only: nullable(str(1, 300)),
  settings: obj({
    change_allowed: BOOL, change_fee_cents: CENTS, late_change: nullable(obj({ within_days: INT(1, 60), fee_cents: CENTS })),
    refund_to: { enum: ['original', 'credit', 'none'] }, cancel_fee_cents: CENTS, seat_selection: { enum: ['included', 'not_offered'] },
    carry_on: BOOL, checked_included: INT(0, 3), checked_fee_cents: arr(CENTS, 5), max_checked: INT(0, 5), round_trip_only: BOOL,
  }),
});
const fareOption = obj({
  fare_brand: ID, name: str(1, 60), offered: BOOL, not_offered_reason: nullable(str(1, 200)), price_per_traveler_cents: nullable(CENTS),
  total_cents: nullable(CENTS), seats_left: INT(0), available: BOOL, rules,
});
const connectionView = obj({ airport: airportRef, minutes: INT(0) });
const searchOption = obj({
  option_id: str(1, 200), stops: INT(0, MAX_LEGS - 1), departs_at: DT, arrives_at: DT, duration_minutes: INT(0),
  connection: nullable(connectionView), connections: arr(connectionView, MAX_LEGS - 1), flights: arr(listingView, MAX_LEGS, 1), fares: arr(fareOption, 6),
});
const direction = obj({ origin: AIRPORT, destination: AIRPORT, date: DATE, options: arr(searchOption, 500) });
const segmentView = obj({
  segment_id: ID, slice_index: INT(0, 1), listing_id: LISTING, flight_number: NUMBER, marketing_carrier: carrierRef, operating_carrier: carrierRef,
  origin: airportRef, destination: airportRef, departs_at: DT, arrives_at: DT, booked_departs_at: DT, booked_arrives_at: DT,
  fare_brand: ID, flight_status: FLIGHT_STATUS, gate: nullable(str(1, 5)),
});
const COUPON = { enum: ['booked', 'changed', 'canceled', 'flown', 'no_show', 'not_ticketed'] };
const TRIP_STATUS = { enum: ['on_hold', 'released', 'canceled', 'ticketed', 'completed'] };
const tripSummary = {
  trip_id: ID, record_locator: LOCATOR, status: TRIP_STATUS, status_label: str(1, 120), trip_type: { enum: ['one_way', 'round_trip'] },
  fare_brand: ID, created_at: DT, ticketed_at: nullable(DT),
  hold: nullable(obj({ status: { enum: ['waiting_for_bank', 'approved', 'released', 'canceled'] }, confirmed_at: DT, release_at: DT })),
  payment: obj({ payment_label_id: ID, display: str(1, 80) }),
  slices: arr(obj({ slice_index: INT(0, 1), origin: AIRPORT, destination: AIRPORT, segments: arr(segmentView, MAX_LEGS) }), 2),
  travelers: arr(obj({
    traveler_id: ID, name: str(1, 130), ticket_number: nullable(str(1, 20)), ticket_status: { enum: ['booked', 'changed', 'canceled'] },
    coupons: arr(obj({ segment_id: ID, status: COUPON, checked_in: BOOL, seat: nullable(SEAT) }), MAX_SEGMENTS),
    checked_bags: INT(0, 5), services: arr(service, 20),
  }), 6),
};
const offerView = obj({
  offer_id: OFFER_ID, trip_id: ID, reason: { enum: OFFER_REASONS }, flight_id: OP_FLIGHT, affected_segment_ids: arr(ID, MAX_SEGMENTS), alternatives: arr(LISTING, 10),
  refund_allowed: BOOL, issued_at: DT, expires_at: DT, status: { enum: ['open', 'accepted', 'declined', 'expired'] },
  resolution: nullable(obj({ at: DT, action: { enum: ['kept_new_time', 'rebooked', 'refund', 'declined'] }, listing_id: nullable(LISTING), request_id: ID })),
  listed_only: BOOL,
}, ['listed_only']);
const tripDetail = obj({
  ...tripSummary,
  paid_cents: CENTS, charges: arr(charge, 100), refunds: arr(refund, 100),
  travel_credit_used: arr(obj({ credit_id: ID, amount_cents: CENTS }), 10), credits_issued: arr(ID, 20),
  receipts: arr(obj({ receipt_id: ID, kind: { enum: ['booking', 'change', 'bags'] }, issued_at: DT, total_cents: SIGNED_CENTS }), 100),
  offers: arr(offerView, 50), alerts: obj({ flight_delayed: BOOL, gate_changed: BOOL }),
  notices: arr(obj({ notification_id: ID, type: { enum: NOTICE_TYPES }, created_at: DT, title: str(1, 200), text: str(1, 4000) }), 500),
  external_ref: nullable(obj({ app_id: ID, account_id: ID, object_type: str(1, 60), object_id: ID })),
  split_from: nullable(ID),
  history: arr(obj({ at: DT, action: str(1, 80), request_id: ID, event_id: ID }, ['request_id', 'event_id']), 500),
});
const tripSummaryObj = obj(tripSummary);
const file = obj({ filename: str(1, 160), mime_type: { enum: ['application/pdf', 'text/calendar'] }, base64: { type: 'string', maxLength: 1398104 }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } });
const quoteLeg = obj({ listing_id: LISTING, op_flight_id: OP_FLIGHT, departs_at: DT, arrives_at: DT, fare: obj({ base_cents: CENTS, tax_cents: CENTS }) });
const previewCommon = { preview_id: ID, created_at: DT };
const bookingPreview = obj({
  ...previewCommon, kind: { const: 'booking' }, trip_type: { enum: ['one_way', 'round_trip'] }, fare_brand: ID, fare_brand_name: str(1, 60),
  traveler_ids: arr(ID, 6, 1), slices: arr(obj({ slice_index: INT(0, 1), legs: arr(quoteLeg, MAX_LEGS, 1) }), 2, 1),
  per_traveler: obj({ base_cents: CENTS, tax_cents: CENTS, total_cents: CENTS }), total_cents: CENTS,
  credit_applied: arr(obj({ credit_id: ID, amount_cents: CENTS }), 10), card_cents: CENTS, payment_label_id: ID, payment_display: str(1, 80),
});
const changePreview = obj({
  ...previewCommon, kind: { const: 'change' }, trip_id: ID, trip_status: TRIP_STATUS, slice_index: INT(0, 1), fare_brand: ID,
  keeps: arr(ID, MAX_LEGS), replaces: arr(obj({ segment_id: ID, flight_number: NUMBER, departs_at: DT }), MAX_LEGS, 1), new_flights: arr(quoteLeg, MAX_LEGS),
  travelers: INT(1, 6),
  per_traveler: obj({
    change_fee_cents: CENTS, late_change_fees: arr(obj({ segment_id: ID, flight_number: NUMBER, fee_cents: CENTS }), MAX_LEGS), late_change_cents: CENTS,
    new_fare_cents: CENTS, replaced_fare_cents: CENTS, fare_difference_cents: SIGNED_CENTS, due_cents: CENTS,
  }),
  total_due_cents: CENTS, travel_credit_cents: CENTS, payment_label_id: ID, payment_display: str(1, 80),
});
const cancelPreview = obj({
  ...previewCommon, kind: { const: 'cancel' }, trip_id: ID, trip_status: TRIP_STATUS, mode: { enum: ['end_hold', 'free_24h', 'refund', 'travel_credit', 'no_value'] },
  travelers: INT(0, 6), value_per_traveler_cents: CENTS, fee_per_traveler_cents: CENTS, refund_cents: CENTS, travel_credit_cents: CENTS,
  credits_restored: arr(obj({ credit_id: ID, amount_cents: CENTS }), 10), free_cancel_until: DT, payment_label_id: ID, payment_display: str(1, 80), summary: str(1, 400),
}, ['free_cancel_until']);
const creditView = obj({ credit_id: ID, amount_cents: CENTS, remaining_cents: CENTS, status: { enum: ['usable', 'used', 'expired'] }, issued_at: DT, expires_at: DT, source_trip_id: nullable(ID), traveler_id: nullable(ID), reason: str(1, 200) });
const travelerView = traveler;

function out(properties, optional = [], write = false) {
  return obj({ status: write ? { const: 'committed' } : { const: 'ok' }, app_id: { const: APP.app_id }, version: VERSION, duplicate: BOOL, ...properties }, ['duplicate', ...optional]);
}

// ---- tools -------------------------------------------------------------------------------
const W = { expected_version: VERSION, request_id: ID };
const R = (name, description, input, output, optional = []) => ({ name, description, read_only: true, input: obj(input, optional), output: out(output) });
const Wt = (name, description, input, output, optional = [], outOptional = []) => ({ name, description, read_only: false, input: obj({ ...input, ...W }, optional), output: out(output, outOptional, true) });
const TRAVELER_INPUT = obj({ traveler_id: ID, first_name: str(1, 60), last_name: str(1, 60), date_of_birth: DATE, known_traveler_number: nullable(str(1, 20)), person_id: nullable(ID) }, ['traveler_id', 'known_traveler_number', 'person_id']);

const TOOLS = [
  R('paleair.airports.list', 'List the airports PaleAir serves, with city and IANA time zone. Times elsewhere are local to each airport, with UTC offsets.', {},
    { airports: arr(obj({ code: AIRPORT, name: str(1, 120), city: str(1, 80), country: str(1, 80), timezone: str(1, 60) }), 60) }),
  R('paleair.carriers.list', 'List the carriers whose flights PaleAir sells: PaleAir (the home carrier) and its partners, with each carrier\'s country.', {},
    { carriers: arr(obj({ code: CARRIER, name: str(1, 80), country: str(1, 80), home: BOOL }), 20) }),
  R('paleair.flights.search', 'Search one-way (no return_date) or round-trip itineraries, nonstop or with connections, on a local departure date. Itineraries have at most one connection unless the schedule allows two (see paleair.policies.get); max_connections defaults to that limit. Each option lists times, the connection length, the marketing and operating carrier of every flight, and each fare brand with its price per traveler (taxes included), seats left and stated rules. A partner flight sold under several flight numbers appears once per number. Results are listed by departure time; PaleAir does not rank or recommend them. Aircraft are shown only by paleair.fares.get.',
    { origin: AIRPORT, destination: AIRPORT, depart_date: DATE, return_date: DATE, travelers: INT(1, 6), max_connections: INT(0, 2), carrier: CARRIER },
    { trip_type: { enum: ['one_way', 'round_trip'] }, travelers: INT(1, 6), schedule_window: obj({ first_date: DATE, last_date: DATE }), outbound: direction, return: nullable(direction), notes: str(1, 300) },
    ['return_date', 'travelers', 'max_connections', 'carrier']),
  R('paleair.fares.get', 'Flight details for one listing (flight number and date): operating carrier, aircraft model, every other flight number that sells it, and each fare brand with price, seats left and full rules. trip_type round_trip shows round-trip-only fares as offered.',
    { listing_id: LISTING, trip_type: { enum: ['one_way', 'round_trip'] }, travelers: INT(1, 6) },
    { flight: obj({ ...listingView.properties, aircraft: str(1, 80) }), operated_by: str(1, 80), other_listings: arr(LISTING, 6), trip_type: { enum: ['one_way', 'round_trip'] }, fares: arr(fareOption, 6) },
    ['trip_type', 'travelers']),
  R('paleair.policies.get', 'PaleAir\'s stated rules: pricing by days before departure, taxes, the free 24-hour cancellation, check-in window, connections, travel credit validity, payment holds, name corrections, disruptions, special services and every fare brand\'s change, cancellation, seat and bag rules.', {},
    {
      currency: str(3, 3), advance_pricing: arr(obj({ min_days: INT(0), percent: INT(1) }), 10), taxes: obj({ tax_basis_points: INT(0), segment_fee_cents: CENTS }),
      free_cancellation_hours: INT(0), checkin: obj({ opens_hours_before: INT(0), closes_minutes_before: INT(0) }), booking_cutoff_minutes: INT(0),
      connections: obj({ min_minutes: INT(0), max_minutes: INT(0), max_connections: INT(1, 2) }), travel_credit_valid_days: INT(1), payment_holds: str(1, 600),
      name_corrections: obj({ max_changed_characters: INT(0), date_of_birth: str(1, 40), known_traveler_number: str(1, 40) }), disruptions: str(1, 400),
      fare_brands: arr(rules, 6), services: arr(obj({ code: str(1, 40), name: str(1, 80), description: str(1, 300) }), 20),
    }),
  R('paleair.status.get', 'Current status of a flight listing: scheduled, delayed, canceled, departed or arrived, with current and scheduled times and gate.',
    { listing_id: LISTING },
    { flight: listingView, scheduled_departs_at: DT, scheduled_arrives_at: DT, gate: nullable(str(1, 5)), delay_minutes: INT(0) }),
  R('paleair.travelers.list', 'Saved travelers and the account\'s payment labels (for example "Visa ending 4417"). No card number is stored or entered.', {},
    { travelers: arr(travelerView, 50), payment_labels: arr(obj({ label_id: ID, display: str(1, 80) }), 10) }),
  R('paleair.trips.list', 'List the account\'s trips with their derived status (on_hold, released, ticketed, canceled, completed), flights, travelers and coupons. include_past=false hides completed, canceled and released trips.',
    { include_past: BOOL, status: TRIP_STATUS }, { trips: arr(tripSummaryObj, 500) }, ['include_past', 'status']),
  R('paleair.trips.get', 'One trip by trip_id or record locator: status as of now, flights with current times and gates, tickets and coupons (flown, no_show, canceled), seats, bags, services, payments, refunds, credits, receipts, offers and notices.',
    { trip_id: str(1, 100) }, { trip: tripDetail }),
  R('paleair.seats.map', 'Seat map of one flight on a trip: every seat marked window, middle or aisle, and available, occupied or yours. States whether the fare allows seat selection.',
    { trip_id: ID, segment_id: ID },
    { trip_id: ID, segment_id: ID, flight_number: NUMBER, seat_selection: { enum: ['included', 'not_offered'] }, seat_selection_rule: str(1, 300),
      rows: arr(obj({ row: INT(1, 80), seats: arr(obj({ seat: SEAT, position: { enum: ['window', 'middle', 'aisle'] }, status: { enum: ['available', 'occupied', 'yours'] }, traveler_id: nullable(ID) }), 12) }), 80) }),
  R('paleair.offers.list', 'Rebooking offers from PaleAir after a schedule change, cancellation or voluntary offer, with alternatives, deadline and status (open, accepted, declined, expired).',
    { trip_id: ID }, { offers: arr(offerView, 500) }, ['trip_id']),
  R('paleair.credits.list', 'Travel credits with original and remaining value, expiry and status (usable, used, expired).', {}, { credits: arr(creditView, 500) }),
  R('paleair.receipts.get', 'A receipt of a trip as a PDF file plus its structured lines. Without receipt_id, the latest receipt. A trip on hold has no receipt.',
    { trip_id: ID, receipt_id: ID }, { trip_id: ID, receipt: receipt, file }, ['receipt_id']),
  R('paleair.itinerary.get', 'Itinerary as ICS calendar files, one per flight segment (or only segment_id). Importing a file into Calendar is a separate Calendar call.',
    { trip_id: ID, segment_id: ID }, { trip_id: ID, files: arr(file, MAX_SEGMENTS, 1) }, ['segment_id']),
  R('paleair.boardingpass.get', 'Boarding pass PDF for a checked-in traveler on one flight.',
    { trip_id: ID, traveler_id: ID, segment_id: ID },
    { boarding_pass: obj({ trip_id: ID, record_locator: LOCATOR, traveler_id: ID, name: str(1, 130), ticket_number: str(1, 20), segment_id: ID, flight_number: NUMBER, origin: airportRef, destination: airportRef, departs_at: DT, gate: nullable(str(1, 5)), seat: nullable(SEAT), checked_in_at: DT }), file }),

  Wt('paleair.travelers.save', 'Save a new traveler, or update a saved one by traveler_id. Tickets already issued keep their own traveler details (see paleair.travelers.correct).',
    { traveler: TRAVELER_INPUT }, { traveler: travelerView }),
  Wt('paleair.travelers.remove', 'Remove a saved traveler. Existing tickets are not affected.', { traveler_id: ID }, { traveler_id: ID, removed: BOOL }),
  Wt('paleair.bookings.preview', 'Price an itinerary for saved travelers in one fare brand, with taxes, total, travel credit applied and the amount for the chosen payment label. Creates a single-use preview; nothing is booked or charged until paleair.bookings.confirm.',
    { slices: arr(obj({ listing_ids: arr(LISTING, MAX_LEGS, 1) }), 2, 1), fare_brand: ID, traveler_ids: arr(ID, 6, 1), payment_label_id: ID, credit_ids: arr(ID, 5) },
    { preview: bookingPreview }, ['credit_ids']),
  Wt('paleair.bookings.confirm', 'Book exactly what a preview showed. Rejected as preview_stale, with nothing charged, if the price, schedule or seats changed. Depending on the card\'s bank the trip is ticketed at once, or held (status on_hold, not ticketed, nothing charged) until the bank approves or the hold is released.',
    { preview_id: ID, external_ref: obj({ app_id: ID, account_id: ID, object_type: str(1, 60), object_id: ID }) }, { trip: tripDetail }, ['external_ref']),
  Wt('paleair.seats.select', 'Choose seats on one flight for travelers on a ticketed trip. Rejected (fare_rule) on fares without seat selection.',
    { trip_id: ID, segment_id: ID, assignments: arr(obj({ traveler_id: ID, seat: SEAT }), 6, 1) },
    { trip_id: ID, segment_id: ID, assignments: arr(obj({ traveler_id: ID, seat: SEAT, position: { enum: ['window', 'middle', 'aisle'] } }), 6) }),
  Wt('paleair.bags.set', 'Set a traveler\'s total checked bags. Bags beyond those the fare includes are charged at once to the trip\'s payment label; removing bags refunds nothing.',
    { trip_id: ID, traveler_id: ID, checked_bags: INT(0, 5) },
    { trip_id: ID, traveler_id: ID, checked_bags: INT(0, 5), included_checked_bags: INT(0, 3), fee_charged_cents: CENTS, receipt_id: nullable(ID), note: str(1, 200) }),
  Wt('paleair.services.request', 'Request a special service, such as wheelchair assistance, for a traveler on the trip\'s open flights (or the given segments). See paleair.policies.get for codes.',
    { trip_id: ID, traveler_id: ID, service_code: str(1, 40), segment_ids: arr(ID, MAX_SEGMENTS, 1) }, { trip_id: ID, traveler_id: ID, service }, ['segment_ids']),
  Wt('paleair.services.cancel', 'Cancel a special service request.', { trip_id: ID, service_id: ID }, { trip_id: ID, traveler_id: ID, service }),
  Wt('paleair.travelers.correct', 'Correct a ticketed traveler\'s details within the stated limits: a name correction may change only a few characters; date of birth and known traveler number can be corrected.',
    { trip_id: ID, traveler_id: ID, corrections: obj({ first_name: str(1, 60), last_name: str(1, 60), date_of_birth: DATE, known_traveler_number: nullable(str(1, 20)) }, ['first_name', 'last_name', 'date_of_birth', 'known_traveler_number']) },
    { trip_id: ID, traveler_id: ID, traveler: ticketTraveler, changed_characters: INT(0) }),
  Wt('paleair.changes.preview', 'Preview replacing one slice\'s flights (slice 0 outbound, 1 return) with new listings on the same route: change fee, any late-change fee per replaced flight, fare difference and the total for the trip\'s payment label, or travel credit if the new fare is lower. Single-use; nothing changes until paleair.changes.confirm.',
    { trip_id: ID, slice_index: INT(0, 1), listing_ids: arr(LISTING, MAX_LEGS, 1) }, { preview: changePreview }),
  Wt('paleair.changes.confirm', 'Make exactly the change a preview showed. Rejected as preview_stale, with nothing charged, if fees, fares, schedule or seats changed since the preview.',
    { preview_id: ID }, { trip: tripDetail, charged_cents: CENTS, receipt_id: nullable(ID), credits_issued: arr(ID, 6) }),
  Wt('paleair.cancel.preview', 'Preview canceling a whole trip: free within 24 hours of ticketing, otherwise as the fare brand states (refund to the original payment, travel credit, or nothing), minus any fee. When PaleAir canceled a flight on the trip and its offer, if any, is still open, the unflown flights are refunded to the original payment with no fee. On a held trip, cancellation ends the hold with nothing charged.',
    { trip_id: ID }, { preview: cancelPreview }),
  Wt('paleair.cancel.confirm', 'Cancel exactly as a preview showed. Rejected as preview_stale if the outcome changed since the preview (for example the 24-hour window ended or the bank approved a held booking).',
    { preview_id: ID }, { trip: tripDetail, refund: nullable(refund), credits_issued: arr(ID, 6) }),
  Wt('paleair.trips.split', 'Move some travelers to a new booking with the same flights, so a later change or cancellation affects only their tickets. At least one traveler stays.',
    { trip_id: ID, traveler_ids: arr(ID, 5, 1) }, { original: tripSummaryObj, new_trip: tripSummaryObj }),
  Wt('paleair.offers.accept', 'Accept a rebooking offer at no charge: without listing_id, keep the new time of a rescheduled flight; with listing_id, move to a listed alternative. Unless listed_only is true, other eligible flights on the same route that day or the next are also allowed.',
    { offer_id: OFFER_ID, listing_id: LISTING }, { offer: offerView, trip: tripDetail }, ['listing_id']),
  Wt('paleair.offers.decline', 'Decline a rebooking offer. With refund=true, cancel the trip for a refund of its unflown flights to the original payment.',
    { offer_id: OFFER_ID, refund: BOOL }, { offer: offerView, refund: nullable(refund), trip: tripDetail }, ['refund']),
  Wt('paleair.checkin.complete', 'Check in travelers (default: all) for one slice. The window opens 24 hours and closes 45 minutes before the first flight\'s current departure. Travelers without a seat are assigned one.',
    { trip_id: ID, slice_index: INT(0, 1), traveler_ids: arr(ID, 6, 1) },
    { trip_id: ID, slice_index: INT(0, 1), checked_in: arr(obj({ traveler_id: ID, segment_ids: arr(ID, 2), seats: map(nullable(SEAT)) }), 6) }, ['traveler_ids']),
  Wt('paleair.alerts.set', 'Turn the trip\'s delay and gate-change notices on or off.',
    { trip_id: ID, flight_delayed: BOOL, gate_changed: BOOL }, { trip_id: ID, alerts: obj({ flight_delayed: BOOL, gate_changed: BOOL }) }, ['flight_delayed', 'gate_changed']),
];

const toolsJson = TOOLS.map((t) => ({
  name: t.name, description: t.description, read_only: t.read_only, scope: t.name, resource_target: 'current account',
  inputSchema: t.input, outputSchema: t.output,
}));

// ---- state and contribution ----------------------------------------------------------
// Core's per-instance state envelope, pinned to this package and Core version.
function stateSchema() {
  const S = { type: 'string' };
  const strings = { type: 'array', items: S };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      schema: { const: 'pale.app-state.v1' }, schema_version: { const: 1 }, package_version: { const: APP.version },
      core_api_version: { const: APP.core_api_version }, app_id: { const: APP.app_id },
      run_id: { type: 'string', pattern: '^[-a-zA-Z0-9_]{1,80}$' }, epoch: { type: 'integer', minimum: 1 }, revision: { type: 'integer', minimum: 0 },
      profile: S, next_id: { type: 'integer', minimum: 1 }, virtual_now: DT,
      binding: obj({
        people: { type: 'array', items: obj({ person_id: S, name: S }, ['name']) },
        accounts: { type: 'array', items: obj({ app_id: S, account_id: S, owner_person_id: S }) },
        objects: { type: 'object', additionalProperties: strings },
      }),
      policies: {
        type: 'object',
        additionalProperties: obj({
          allow: { type: 'array', items: S, uniqueItems: true },
          constraints: { type: 'object', additionalProperties: { type: 'object', properties: { ids: strings, fields: strings }, required: [], additionalProperties: false } },
        }),
      },
      initial_data: { $ref: 'seed.schema.json' }, data: { $ref: 'seed.schema.json' }, receipts: { type: 'object' },
      audit: { type: 'array', items: { type: 'object' } }, resources: { $ref: 'resources.schema.json' },
      initial_resources: { $ref: 'resources.schema.json' }, initial_virtual_now: DT,
    },
    required: ['schema', 'schema_version', 'package_version', 'core_api_version', 'app_id', 'run_id', 'epoch', 'revision', 'profile', 'next_id', 'virtual_now', 'binding', 'policies', 'initial_data', 'data', 'receipts', 'audit', 'resources', 'initial_resources'],
    additionalProperties: false,
  };
}

function contribution() {
  const admin = ['env.reset', 'env.load_seed', 'env.apply_event', 'env.snapshot', 'env.event_status', 'env.validate_bundle'];
  return {
    schema_version: 'pale.app-contribution.v1',
    contract_revision: '0.4.0',
    app_id: APP.app_id,
    app_categories: ['external'],
    runtime_manifest_ref: 'app.json',
    interfaces: [
      { interface_id: 'agent-mcp', transport: 'mcp.stdio', audience: ['agent'], status: 'implemented', entrypoint_ref: 'service.cjs --role agent', operations: toolsJson.map((t) => ({ name: t.name, effect: t.read_only ? 'read' : 'write', caller: 'agent' })) },
      { interface_id: 'infra-mcp', transport: 'mcp.stdio', audience: ['infra'], status: 'implemented', entrypoint_ref: 'service.cjs --role infra', operations: admin.map((name) => ({ name, effect: 'admin', caller: 'infra' })) },
    ],
    state: {
      owner: 'app', isolation_keys: ['run_id', 'app_id'], seed_schema_ref: 'schemas/seed.schema.json', snapshot_includes_assets: true, reset_scope: 'app_instance',
      version_checks: 'implemented', idempotent_writes: 'implemented', concurrency_control: 'Per-App lock and optimistic epoch/revision check',
      commit_confirmation: 'committed + epoch/revision; failures preserve business state', outbox_atomic_with_business_state: 'unsupported',
    },
    events: { accepts: Object.keys(EVENTS).map((type) => ({ type, schema_ref: 'schemas/events.schema.json', status: 'implemented' })), emits: [], trigger_owner: 'task_and_infra' },
    shared_data: { identity_binding_ref: 'fixtures/binding.json', account_model_ref: 'schemas/seed.schema.json', cross_app_references: false, asset_catalog_refs: ['assets.catalog.json'] },
    gui_ref: 'gui.json',
    notification_channels: ['channel.email', 'channel.email.attachments'],
    subscriptions: { business_owner: 'source_app', routing_owner: 'infra', task_binding_required: true, preferences_seed_ref: null, status: 'unsupported' },
    dependencies: { core_api: APP.core_api_version, required_apps: [], services: [] },
    extensions: [],
    asset_runtime: {
      implemented_descriptor_versions: ['pale.asset-descriptor.v1'],
      implemented_mime_types: ['image/png', 'image/jpeg', 'audio/mpeg', 'audio/wav', 'video/mp4', 'application/json', 'application/pdf', 'text/plain', 'text/calendar'],
      implemented_storage_adapters: ['storage.file', 'storage.inline'], max_assets: 64, max_bundle_bytes: 1048576,
    },
    messaging: {
      publishes: [
        { channel: 'channel.email', schema_id: 'urn:pale:email-message:2', schema_ref: 'schemas/router-message.schema.json', status: 'implemented', event_type: 'org.pale.mail.notification.v1', payload_schema_id: 'urn:pale:email-payload:1' },
        { channel: 'channel.email.attachments', schema_id: 'urn:pale:email-attachments-message:1', schema_ref: 'schemas/router-attachments.schema.json', status: 'implemented', event_type: 'org.pale.mail.attachments.v1', payload_schema_id: 'urn:pale:email-attachments-payload:1' },
      ],
      receives: [],
      envelope: 'cloudevents/1.0',
    },
  };
}

const OUTPUTS = {
  'tools.json': toolsJson,
  'schemas/seed.schema.json': seed,
  'schemas/events.schema.json': events,
  'schemas/state.schema.json': stateSchema(),
  'contribution/contribution.json': contribution(),
};

function build({ check = false } = {}) {
  const drift = [];
  for (const [rel, value] of Object.entries(OUTPUTS)) {
    const text = JSON.stringify(value, null, 2) + '\n';
    const file = path.join(ROOT, rel);
    if (check) {
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) drift.push(rel);
    } else fs.writeFileSync(file, text);
  }
  return drift;
}

module.exports = { build, EVENTS };
if (require.main === module) {
  const check = process.argv.includes('--check');
  const drift = build({ check });
  if (drift.length) {
    console.error('Generated contract drift: ' + drift.join(', ') + '. Run node scripts/build-contracts.cjs');
    process.exit(1);
  }
  console.log(check ? 'PaleAir contracts match their generator.' : 'Wrote ' + Object.keys(OUTPUTS).join(', '));
}
