'use strict';
// Record consistency for seed data and every committed state. Core runs the
// JSON schema first, then validateSeed, on every load, write and event.
const catalog = require('./catalog.cjs');
const clock = require('./clock.cjs');
const { fail } = require('./domain-utils.cjs');

const duplicates = (values) => values.length !== new Set(values).size;

function checkAccount(ctx, data) {
  const person = ctx.binding.people.some((p) => p.person_id === data.owner_person_id);
  const account = ctx.binding.accounts.some((a) => a.app_id === ctx.app_id && a.account_id === data.account_id && a.owner_person_id === data.owner_person_id);
  if (!person || !account) fail('invalid_seed', 'The PaleAir account and its owner must exist in the run binding.');
}

function checkNetwork(data) {
  const n = data.network;
  if (duplicates(n.carriers.map((c) => c.code))) fail('invalid_seed', 'Duplicate carrier code.');
  if (n.carriers.filter((c) => c.home).length !== 1) fail('invalid_seed', 'Exactly one carrier is the home carrier.');
  if (duplicates(n.airports.map((a) => a.code))) fail('invalid_seed', 'Duplicate airport code.');
  for (const a of n.airports) if (!clock.validTimeZone(a.timezone)) fail('invalid_seed', 'Unknown time zone ' + a.timezone + '.');
  if (duplicates(n.aircraft.map((a) => a.model))) fail('invalid_seed', 'Duplicate aircraft model.');
  for (const a of n.aircraft) {
    const letters = a.layout.replace(/-/g, '');
    if (duplicates([...letters])) fail('invalid_seed', 'Aircraft ' + a.model + ' repeats a seat letter.');
  }
  if (duplicates(data.fare_brands.map((b) => b.brand_id))) fail('invalid_seed', 'Duplicate fare brand.');
}

function checkFlightDef(data, f, label) {
  const brands = new Set(data.fare_brands.map((b) => b.brand_id));
  const carriers = new Set(data.network.carriers.map((c) => c.code));
  if (!carriers.has(f.operating_carrier) || catalog.carrierOfNumber(f.operating_number) !== f.operating_carrier) fail('invalid_seed', label + ': the operating number must belong to the operating carrier.');
  for (const l of f.listings) if (!carriers.has(catalog.carrierOfNumber(l))) fail('invalid_seed', label + ': listing ' + l + ' uses an unknown carrier.');
  if (duplicates(f.listings)) fail('invalid_seed', label + ': duplicate listing.');
  if (!catalog.airport(data, f.origin) || !catalog.airport(data, f.destination) || f.origin === f.destination) fail('invalid_seed', label + ': invalid airports.');
  if (!data.network.aircraft.some((a) => a.model === f.aircraft)) fail('invalid_seed', label + ': unknown aircraft model ' + f.aircraft + '.');
  for (const k of [...Object.keys(f.fares), ...Object.keys(f.seats)]) if (!brands.has(k)) fail('invalid_seed', label + ': unknown fare brand ' + k + '.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.departs)) fail('invalid_seed', label + ': departs uses HH:MM.');
}

function checkSchedule(data) {
  const s = data.schedule;
  if (!clock.isDate(s.start_date)) fail('invalid_seed', 'schedule.start_date uses YYYY-MM-DD.');
  s.patterns.forEach((p, i) => checkFlightDef(data, p, 'Pattern ' + (p.operating_number || i)));
  s.flights.forEach((f, i) => {
    checkFlightDef(data, f, 'Flight ' + (f.operating_number || i));
    if (!clock.isDate(f.date)) fail('invalid_seed', 'Flight ' + f.operating_number + ': date uses YYYY-MM-DD.');
  });
  catalog.schedule(data); // expands and rejects a listing sold on two operating flights
}

function checkTrips(data) {
  const travelerIds = new Set(data.travelers.map((t) => t.traveler_id));
  if (travelerIds.size !== data.travelers.length) fail('invalid_seed', 'Duplicate traveler ID.');
  if (duplicates(data.payment_labels.map((l) => l.label_id))) fail('invalid_seed', 'Duplicate payment label.');
  for (const l of data.payment_labels) {
    const b = l.bank;
    if (b.mode === 'approve' && (b.approve_after_minutes !== undefined || b.hold_hours !== undefined)) fail('invalid_seed', 'Label ' + l.label_id + ': approve_after_minutes and hold_hours apply only to verify.');
  }
  if (duplicates(data.trips.map((t) => t.trip_id)) || duplicates(data.trips.map((t) => t.record_locator))) fail('invalid_seed', 'Duplicate trip ID or record locator.');
  const segIds = data.trips.flatMap((t) => t.segments.map((s) => s.segment_id));
  if (duplicates(segIds)) fail('invalid_seed', 'Duplicate segment ID.');
  const brands = new Set(data.fare_brands.map((b) => b.brand_id));
  for (const t of data.trips) {
    if (t.trip_id !== 'trip-' + t.record_locator) fail('invalid_seed', 'Trip ' + t.trip_id + ' does not match its record locator.');
    if (!data.payment_labels.some((l) => l.label_id === t.payment_label_id)) fail('invalid_seed', 'Trip ' + t.trip_id + ' uses an unknown payment label.');
    if (!brands.has(t.fare_brand)) fail('invalid_seed', 'Trip ' + t.trip_id + ' uses an unknown fare brand.');
    if (duplicates(t.tickets.map((x) => x.traveler_id)) || duplicates(t.tickets.map((x) => x.ticket_number))) fail('invalid_seed', 'Trip ' + t.trip_id + ' repeats a traveler or ticket.');
    if (!t.hold && !t.ticketed_at) fail('invalid_seed', 'Trip ' + t.trip_id + ' is neither held nor ticketed.');
    if (t.hold && t.ticketed_at && !t.hold.approval_applied_at) fail('invalid_seed', 'Trip ' + t.trip_id + ': a ticketed hold records when the approval was applied.');
    const own = new Set(t.segments.map((s) => s.segment_id));
    for (const x of t.tickets) {
      for (const k of [...Object.keys(x.seats), ...Object.keys(x.checkins)]) if (!own.has(k)) fail('invalid_seed', 'Trip ' + t.trip_id + ' refers to segment ' + k + ' of another trip.');
    }
    for (const s of t.segments) if (Date.parse(s.booked_arrives_at) <= Date.parse(s.booked_departs_at)) fail('invalid_seed', 'Segment ' + s.segment_id + ' arrives before it departs.');
  }
  if (duplicates(data.credits.map((c) => c.credit_id))) fail('invalid_seed', 'Duplicate travel credit.');
  if (duplicates(data.offers.map((o) => o.offer_id))) fail('invalid_seed', 'Duplicate offer.');
  for (const o of data.offers) if (!data.trips.some((t) => t.trip_id === o.trip_id)) fail('invalid_seed', 'Offer ' + o.offer_id + ' refers to an unknown trip.');
  if (duplicates(data.previews.map((p) => p.preview_id))) fail('invalid_seed', 'Duplicate preview.');
  if (duplicates(data.notifications.map((n) => n.notification_id))) fail('invalid_seed', 'Duplicate notification.');
}

// Generated IDs continue from the counters; a seed must not hold an ID the next
// counter value would repeat.
function checkCounters(data) {
  const kinds = [
    ['segment', 'seg-', data.trips.flatMap((t) => t.segments.map((s) => s.segment_id))],
    ['preview', 'pv-', data.previews.map((p) => p.preview_id)],
    ['notification', 'ntf-', data.notifications.map((n) => n.notification_id)],
    ['credit', 'tc-', data.credits.map((c) => c.credit_id)],
    ['traveler', 'trv-', data.travelers.map((t) => t.traveler_id)],
    ['service', 'svc-', data.trips.flatMap((t) => t.tickets.flatMap((x) => x.services.map((s) => s.service_id)))],
  ];
  for (const [kind, prefix, ids] of kinds) {
    for (const id of ids) {
      const m = id.startsWith(prefix) && id.slice(prefix.length).match(/^\d+$/);
      if (m && Number(m[0]) > (data.counters[kind] || 0)) fail('invalid_seed', 'counters.' + kind + ' must be at least ' + m[0] + '.');
    }
  }
}

function validateSeed(ctx, data) {
  checkAccount(ctx, data);
  checkNetwork(data);
  checkSchedule(data);
  checkTrips(data);
  checkCounters(data);
}

module.exports = {
  validateSeed,
  records: (data) => data.trips,
  objects: (data) => [...data.trips.map((t) => t.trip_id), ...data.travelers.map((t) => t.traveler_id), ...data.credits.map((c) => c.credit_id)],
  references: () => [],
  assetReferences: () => [],
};
