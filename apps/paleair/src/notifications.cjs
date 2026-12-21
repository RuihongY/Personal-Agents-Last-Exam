'use strict';
// Notification records, written inside the commit of the write or event that
// causes them. Delivery to Mail is Infra's job after the commit (see
// notify-builder.cjs); the clock alone never writes a notice.
const catalog = require('./catalog.cjs');
const derive = require('./derive.cjs');
const render = require('./documents/render.cjs');
const { nextId } = require('./domain-utils.cjs');

const WITH_FILES = new Set(['booking_ticketed', 'change_confirmed', 'schedule_changed']);

function record(data, { type, at, trip = null, creditId = null, title, text, files = [], src }) {
  const n = {
    notification_id: nextId(data, 'notification', 'ntf-'),
    type,
    created_at: at,
    trip_id: trip ? trip.trip_id : null,
    credit_id: creditId,
    email_notices: data.settings.email_notices,
    channel: WITH_FILES.has(type) ? 'channel.email.attachments' : 'channel.email',
    title,
    text,
    files,
    ...(src.event_id ? { event_id: src.event_id } : { request_id: src.request_id }),
  };
  data.notifications.push(n);
  return n;
}

function icsFiles(data, trip, segments, now, stampMs) {
  return segments.map((s) => {
    const flight = derive.segmentFlight(data, s, now);
    const e = render.icsEvent(data, trip, s, flight, stampMs);
    return {
      kind: 'ics', segment_id: s.segment_id, filename: 'itinerary-' + trip.record_locator + '-' + s.segment_id + '.ics',
      event: { uid: e.uid, dtstamp: new Date(e.dtstamp_ms).toISOString(), start: new Date(e.start_ms).toISOString(), end: new Date(e.end_ms).toISOString(), summary: e.summary, location: e.location, sequence: e.sequence, status: e.status },
    };
  });
}

const receiptFile = (receipt) => ({ kind: 'receipt', receipt_id: receipt.receipt_id, filename: 'receipt-' + receipt.receipt_id + '.pdf' });

function describeSegment(data, s, flight) {
  const o = catalog.airport(data, s.origin);
  const d = catalog.airport(data, s.destination);
  return s.flight_number + ' ' + o.city + ' to ' + d.city + ' on ' + render.localText(require('./views.cjs').iso(flight.departure_ms, s.origin, data), o.city + ' time');
}

function ticketed(data, trip, receipt, at, src) {
  const now = Date.parse(at);
  const active = trip.segments.filter((s) => s.status === 'active');
  return record(data, {
    type: 'booking_ticketed', at, trip, src,
    title: 'Your PaleAir trip ' + trip.record_locator + ' is ticketed',
    text: 'Your booking ' + trip.record_locator + ' is ticketed and ' + render.money(receipt.total_cents) + ' was paid. Flights: ' +
      active.map((s) => describeSegment(data, s, derive.segmentFlight(data, s, now))).join('; ') + '. Your receipt and itinerary are attached.',
    files: [receiptFile(receipt), ...icsFiles(data, trip, active, now, now)],
  });
}

function onHold(data, trip, at, src) {
  const origin = trip.segments.length ? catalog.airport(data, trip.segments[0].origin) : null;
  return record(data, {
    type: 'booking_on_hold', at, trip, src,
    title: 'Your PaleAir booking ' + trip.record_locator + ' is on hold',
    text: 'Your bank is verifying the payment for booking ' + trip.record_locator + '. Your seats and fare are held but the booking is not ticketed, and nothing has been charged. If the bank has not approved it by ' +
      render.localText(trip.hold.release_at, origin ? origin.city + ' time' : null) + ', the booking will be released.',
  });
}

function changeConfirmed(data, trip, receipt, segments, at, src, reason) {
  const now = Date.parse(at);
  return record(data, {
    type: 'change_confirmed', at, trip, src,
    title: 'Your PaleAir trip ' + trip.record_locator + ' has changed',
    text: (reason || 'Your change to trip ' + trip.record_locator + ' is confirmed.') + ' New flights: ' +
      segments.map((s) => describeSegment(data, s, derive.segmentFlight(data, s, now))).join('; ') + '. ' +
      (receipt ? 'Your receipt and updated itinerary are attached.' : 'Your updated itinerary is attached.'),
    files: [...(receipt ? [receiptFile(receipt)] : []), ...icsFiles(data, trip, segments, now, now)],
  });
}

function canceled(data, trip, at, src, summary) {
  return record(data, { type: 'cancellation_confirmed', at, trip, src, title: 'Your PaleAir trip ' + trip.record_locator + ' is canceled', text: summary });
}

module.exports = { record, icsFiles, ticketed, onHold, changeConfirmed, canceled, describeSegment, WITH_FILES };
