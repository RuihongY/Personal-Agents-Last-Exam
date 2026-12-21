'use strict';
// One VEVENT per flight segment, within the subset Calendar's importer accepts:
// UID, DTSTAMP, UTC DTSTART/DTEND, SUMMARY, LOCATION, SEQUENCE and STATUS.

const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const text = (v) => String(v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// RFC 5545 folding at 75 octets.
function fold(line) {
  const out = [];
  let rest = line;
  let first = true;
  while (Buffer.byteLength(rest, 'utf8') > (first ? 75 : 74)) {
    let n = first ? 75 : 74;
    while (Buffer.byteLength(rest.slice(0, n), 'utf8') > (first ? 75 : 74)) n--;
    out.push((first ? '' : ' ') + rest.slice(0, n));
    rest = rest.slice(n);
    first = false;
  }
  out.push((first ? '' : ' ') + rest);
  return out.join('\r\n');
}

// event: { uid, dtstamp_ms, start_ms, end_ms, summary, location, sequence, status }
function render(event) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PaleAir//Itinerary//EN',
    'BEGIN:VEVENT',
    'UID:' + text(event.uid),
    'DTSTAMP:' + stamp(event.dtstamp_ms),
    'DTSTART:' + stamp(event.start_ms),
    'DTEND:' + stamp(event.end_ms),
    'SUMMARY:' + text(event.summary),
    'LOCATION:' + text(event.location),
    'SEQUENCE:' + event.sequence,
    'STATUS:' + (event.status === 'canceled' ? 'CANCELLED' : 'CONFIRMED'),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return Buffer.from(lines.map(fold).join('\r\n') + '\r\n', 'utf8');
}

module.exports = { render, stamp };
