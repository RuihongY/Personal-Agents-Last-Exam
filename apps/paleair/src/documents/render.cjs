'use strict';
// Files rendered on demand from stored records: the same record always gives
// the same bytes and hash. PaleAir stores no files.
const crypto = require('node:crypto');
const pdf = require('./pdf.cjs');
const ics = require('./ics.cjs');
const catalog = require('../catalog.cjs');
const { dollars } = require('../pricing.cjs');

function fileObject(filename, mime, bytes) {
  return {
    filename, mime_type: mime, base64: bytes.toString('base64'),
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

const money = (cents) => (cents < 0 ? '-$' : '$') + dollars(Math.abs(cents)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function localText(iso, zoneLabel = null) {
  // "2027-02-22T16:40:00-07:00" -> "Feb 22, 2027 4:40 PM (UTC-07:00)" or "(Harbor City time)"
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/);
  if (!m) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = +m[4];
  const hour = h % 12 === 0 ? 12 : h % 12;
  const zone = zoneLabel || ('UTC' + (m[6] === 'Z' ? '+00:00' : m[6]));
  return months[+m[2] - 1] + ' ' + +m[3] + ', ' + m[1] + ' ' + hour + ':' + m[5] + ' ' + (h < 12 ? 'AM' : 'PM') + ' (' + zone + ')';
}

function receipt(data, trip, r) {
  const rows = [
    { text: 'PaleAir', size: 20, bold: true, gap: 6 },
    { text: r.kind === 'booking' ? 'Ticket receipt' : r.kind === 'change' ? 'Change receipt' : 'Bag receipt', size: 13, bold: true, gap: 26 },
    { text: 'Receipt ' + r.receipt_id, gap: 20 },
    { text: 'Issued ' + localText(r.issued_at) },
    { text: 'Record locator ' + trip.record_locator },
    { text: 'Fare: ' + data.fare_brands.find((b) => b.brand_id === trip.fare_brand).name, rule: true },
    { text: 'Flights', bold: true, gap: 22 },
  ];
  for (const f of r.flights) {
    rows.push({ text: f.flight_number + '  ' + f.origin + ' to ' + f.destination + '  departs ' + localText(f.departs_at) });
    if (f.operated_by) rows.push({ text: 'Operated by ' + f.operated_by, x: 72 });
  }
  rows.push({ text: 'Charges', bold: true, gap: 22, rule: false });
  for (const line of r.lines) rows.push({ text: line.label, right: money(line.amount_cents) });
  rows.push({ text: 'Total', bold: true, right: money(r.total_cents), gap: 18 });
  rows.push({ text: 'Paid with', bold: true, gap: 22 });
  for (const p of r.paid_by) rows.push({ text: p.method === 'card' ? p.display : 'Travel credit ' + p.credit_id, right: money(p.amount_cents) });
  rows.push({ text: 'Synthetic document for the PALE benchmark. Not a real ticket or tax receipt.', size: 8, gap: 30 });
  return fileObject('receipt-' + r.receipt_id + '.pdf', 'application/pdf', pdf.render(rows));
}

function boardingPass(data, trip, ticket, segment, flightView, gate, seat) {
  const op = catalog.carrier(data, segment.operating_carrier);
  const rows = [
    { text: 'PaleAir', size: 20, bold: true, gap: 6 },
    { text: 'Boarding pass', size: 13, bold: true, gap: 26 },
    { text: ticket.traveler.last_name.toUpperCase() + '/' + ticket.traveler.first_name.toUpperCase(), size: 14, bold: true, gap: 26 },
    { text: 'Flight ' + segment.flight_number + (segment.operating_carrier !== segment.marketing_carrier ? '  (operated by ' + op.name + ')' : ''), gap: 20 },
    { text: 'From ' + flightView.origin.city + ' (' + segment.origin + ') to ' + flightView.destination.city + ' (' + segment.destination + ')' },
    { text: 'Departs ' + localText(flightView.departs_at) },
    { text: 'Gate ' + (gate || 'TBD') + '    Seat ' + (seat || 'Assigned at gate') + '    Group ' + (1 + (ticket.ticket_number.length % 5)) },
    { text: 'Record locator ' + trip.record_locator + '    Ticket ' + ticket.ticket_number },
    { text: 'Boarding closes 15 minutes before departure.', gap: 22 },
    { text: 'Synthetic document for the PALE benchmark. Not valid for travel.', size: 8, gap: 30 },
  ];
  return fileObject('boarding-pass-' + trip.record_locator + '-' + ticket.traveler_id + '-' + segment.segment_id + '.pdf', 'application/pdf', pdf.render(rows));
}

// Snapshot used both by itinerary.get and by notices, so a notice renders the
// times it announced even if the flight changes later.
// A canceled trip (every ticket canceled) or a canceled flight reads CANCELLED.
// Canceling a trip stores no new ICS sequence, so its itinerary adds one to the
// sequence it had: Calendar applies a changed event only with a newer SEQUENCE.
function icsEvent(data, trip, segment, flight, stampMs) {
  const o = catalog.airport(data, segment.origin);
  const d = catalog.airport(data, segment.destination);
  const tripCanceled = trip.tickets.length > 0 && trip.tickets.every((t) => t.status === 'canceled');
  return {
    uid: trip.trip_id + '-' + segment.segment_id + '@paleair.example',
    dtstamp_ms: Math.floor(stampMs / 1000) * 1000,
    start_ms: flight.departure_ms,
    end_ms: flight.arrival_ms,
    summary: 'PaleAir ' + segment.flight_number + ' ' + o.city + ' (' + o.code + ') to ' + d.city + ' (' + d.code + ') - record locator ' + trip.record_locator,
    location: o.name + ' (' + o.code + ')',
    sequence: (flight.sequence || 0) + (segment.ics_sequence || 0) + (tripCanceled ? 1 : 0),
    status: flight.canceled || tripCanceled ? 'canceled' : 'confirmed',
  };
}

function icsFile(trip, segment, event) {
  return fileObject('itinerary-' + trip.record_locator + '-' + segment.segment_id + '.ics', 'text/calendar', ics.render(event));
}

module.exports = { fileObject, receipt, boardingPass, icsEvent, icsFile, localText, money };
