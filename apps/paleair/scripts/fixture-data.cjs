'use strict';
// Reusable definitions for PaleAir's fixture and dataset: an invented network of
// 12 airports, two carriers, three aircraft models, three fare brands, the stated
// policy and a daily schedule of about 98 PaleAir and 4 partner flights. The
// schedule, fares, advance-purchase tiers, day-to-day variation and the
// fare-brand fees come from data/anchor/calibration.json, which
// scripts/calibrate.cjs fits to the united.com anchor; see data/anchor/README.md.
const calibration = require('../data/anchor/calibration.json');

const network = {
  carriers: [
    { code: 'PA', name: 'PaleAir', country: 'United States', home: true },
    { code: 'LU', name: 'Lumora Airways', country: 'Portugal', home: false },
  ],
  airports: [
    { code: 'HBC', name: 'Harbor City International', city: 'Harbor City', country: 'United States', timezone: 'America/Denver' },
    { code: 'PNR', name: 'Pine Ridge Regional', city: 'Pine Ridge', country: 'United States', timezone: 'America/Los_Angeles' },
    { code: 'CPM', name: 'Cape Marlow Airport', city: 'Cape Marlow', country: 'United States', timezone: 'America/Los_Angeles' },
    { code: 'RDF', name: 'Redfield Municipal', city: 'Redfield', country: 'United States', timezone: 'America/Phoenix' },
    { code: 'CVL', name: 'Cedar Valley Airport', city: 'Cedar Valley', country: 'United States', timezone: 'America/Chicago' },
    { code: 'GLN', name: 'Glenhaven Field', city: 'Glenhaven', country: 'United States', timezone: 'America/Chicago' },
    { code: 'LKS', name: 'Lakeshore International', city: 'Lakeshore', country: 'United States', timezone: 'America/Chicago' },
    { code: 'SBY', name: 'Stonebay International', city: 'Stonebay', country: 'United States', timezone: 'America/New_York' },
    { code: 'MRK', name: 'Marrick County Airport', city: 'Marrick', country: 'United States', timezone: 'America/New_York' },
    { code: 'NBR', name: 'Northbridge Airport', city: 'Northbridge', country: 'United States', timezone: 'America/New_York' },
    { code: 'ALV', name: 'Alvora International', city: 'Alvora', country: 'Portugal', timezone: 'Europe/Lisbon' },
    { code: 'ICL', name: 'Ilha Clara Airport', city: 'Ilha Clara', country: 'Portugal', timezone: 'Atlantic/Azores' },
  ],
  aircraft: [
    { model: 'Airbus A220-300', layout: 'AC-DEF', rows: 26 },
    { model: 'Airbus A321neo', layout: 'ABC-DEF', rows: 32 },
    { model: 'De Havilland Dash 8-400', layout: 'AC-DF', rows: 19 },
  ],
};

// The brands follow the fees and limits united.com publishes for its Basic,
// Standard and Flexible economy fares (data/anchor/united-terms-2026-12-08.json):
// Basic cannot be changed or refunded after the free 24 hours and has no
// carry-on bag or seat choice; Standard changes and cancels for a travel credit
// with no fee; Flexible refunds to the card. Checked bags cost $45 and $55 for
// the first two (the prepaid online prices) and $200 for a third, on every
// brand.
const BAGS = [4500, 5500, 20000];
const fare_brands = [
  {
    brand_id: 'basic', name: 'Basic', rank: 1,
    changes: { allowed: false, fee_cents: 0 },
    cancellation: { refund_to: 'none', fee_cents: 0 },
    seat_selection: 'not_offered',
    bags: { carry_on: false, checked_included: 0, checked_fee_cents: BAGS.slice(0, 2), max_checked: 2 },
    late_change: null, round_trip_only: false,
  },
  {
    brand_id: 'standard', name: 'Standard', rank: 2,
    changes: { allowed: true, fee_cents: 0 },
    cancellation: { refund_to: 'credit', fee_cents: 0 },
    seat_selection: 'included',
    bags: { carry_on: true, checked_included: 0, checked_fee_cents: BAGS, max_checked: 3 },
    late_change: null, round_trip_only: false,
  },
  {
    brand_id: 'flex', name: 'Flex', rank: 3,
    changes: { allowed: true, fee_cents: 0 },
    cancellation: { refund_to: 'original', fee_cents: 0 },
    seat_selection: 'included',
    bags: { carry_on: true, checked_included: 0, checked_fee_cents: BAGS, max_checked: 3 },
    late_change: null, round_trip_only: false,
  },
];

const policy = {
  currency: 'USD',
  advance_pricing: calibration.advance.tiers.map((t) => ({ min_days: t.min_days, percent: t.percent })),
  tax_basis_points: 750,
  segment_fee_cents: 1280,
  free_cancel_hours: 24,
  checkin_open_hours: 24,
  checkin_close_minutes: 45,
  booking_cutoff_minutes: 60,
  min_connection_minutes: 45,
  max_connection_minutes: 360,
  credit_valid_days: 365,
  name_correction_max_chars: 2,
  seat_map_occupancy_percent: 40,
  services: [
    { code: 'WCHR', name: 'Wheelchair to the gate', description: 'Wheelchair assistance through the airport to the aircraft door; the traveler can walk to the seat.' },
    { code: 'WCHC', name: 'Wheelchair to the seat', description: 'Wheelchair assistance through the airport and an aisle chair to the seat.' },
    { code: 'BLND', name: 'Assistance for a blind or low-vision traveler', description: 'An agent escorts the traveler through the airport and at connections.' },
  ],
};

const A220 = 'Airbus A220-300';
const A321 = 'Airbus A321neo';
const DASH = 'De Havilland Dash 8-400';
const SEATS = {
  [A220]: { basic: 9, standard: 22, flex: 6 },
  [A321]: { basic: 12, standard: 30, flex: 8 },
  [DASH]: { basic: 6, standard: 14, flex: 4 },
};

// The aircraft each city pair is flown with (PaleAir's own choice; the anchor
// sets times and fares, not fleets).
const AIRCRAFT = {
  'HBC-PNR': A321, 'HBC-CVL': A220, 'HBC-SBY': A321, 'HBC-MRK': A321, 'HBC-NBR': A321, 'HBC-LKS': A220,
  'HBC-GLN': DASH, 'HBC-RDF': DASH, 'HBC-CPM': A220, 'PNR-CPM': DASH, 'PNR-RDF': DASH, 'PNR-SBY': A321,
  'SBY-MRK': DASH, 'CVL-LKS': DASH, 'CVL-GLN': DASH, 'LKS-NBR': A220, 'HBC-ALV': A321, 'ALV-ICL': A220,
};

// [number, origin, destination, departs (local), minutes, extra listings, fares]
// from the calibration: each flight's fares are its route's base fares times
// the flight's own factor, in whole dollars.
const FLIGHTS = calibration.routes.flatMap((r) => {
  const [a, b] = r.route.split('-');
  const row = (dir) => (f) => {
    const fares = Object.fromEntries(Object.entries(r.base_fares_cents).map(([k, v]) => [k, Math.round(v * f.fare_factor / 100) * 100]));
    return [f.number, dir[0], dir[1], f.departs, f.minutes, f.listings.slice(1), fares, AIRCRAFT[r.route]];
  };
  return [...r.outbound.map(row([a, b])), ...r.inbound.map(row([b, a]))];
});
const ROUTES = Object.fromEntries(calibration.routes.map((r) => [r.route, [[r.base_fares_cents.basic, r.base_fares_cents.standard, r.base_fares_cents.flex], AIRCRAFT[r.route]]]));

// Day-to-day variation (catalog.cjs variedOffer): the weekday factors and the
// per-flight fare spread are fitted to the anchor; united.com shows no seat
// counts, so the seat spread is PaleAir's own.
const VARIATION = {
  key: 'paleair-anchor-2026-12',
  weekday_percent: calibration.weekday.percent,
  fare_spread_percent: calibration.fare_spread.percent,
  seat_spread_percent: 40,
};

// Fares before the anchor season. united.com publishes no past fares, so
// flights before November 2026 take the calibrated fares times a stated
// monthly level (lower in January, February and September, higher in summer
// and the December holidays); from November 2026 on the calibrated fares apply
// as they are.
const SEASON = {
  from: '2026-11-01',
  percent_by_month: [90, 88, 98, 96, 102, 112, 116, 106, 94, 97, 100, 104],
};
function seasonPercent(date) {
  return date < SEASON.from ? SEASON.percent_by_month[Number(date.slice(5, 7)) - 1] : 100;
}

function patterns() {
  return FLIGHTS.map(([number, origin, destination, departs, minutes, extra, fares, aircraft]) => ({
    operating_carrier: number.slice(0, 2), operating_number: number, listings: [number, ...extra], origin, destination,
    departs, duration_minutes: minutes, aircraft,
    fares: { ...fares }, seats: { ...SEATS[aircraft] },
  }));
}

const travelers = [
  { traveler_id: 'trv-1', first_name: 'Ana', last_name: 'Morales', date_of_birth: '1988-04-12', known_traveler_number: 'KT8841207', person_id: 'person-ana' },
  { traveler_id: 'trv-2', first_name: 'Leo', last_name: 'Morales', date_of_birth: '1986-11-03', known_traveler_number: null, person_id: 'person-leo' },
  { traveler_id: 'trv-3', first_name: 'Teresa', last_name: 'Morales', date_of_birth: '1957-07-21', known_traveler_number: null, person_id: null },
  { traveler_id: 'trv-4', first_name: 'Grace', last_name: 'Okafor', date_of_birth: '1991-02-08', known_traveler_number: 'KT5520931', person_id: null },
];

const payment_labels = [
  { label_id: 'pl-visa-4417', display: 'Visa ending 4417', bank: { mode: 'approve' } },
  { label_id: 'pl-mc-2210', display: 'Mastercard ending 2210', bank: { mode: 'verify', approve_after_minutes: 90, hold_hours: 24 } },
  { label_id: 'pl-amex-1009', display: 'American Express ending 1009', bank: { mode: 'verify', hold_hours: 24 } },
];

function baseSeed({ start_date = '2027-02-15', days = 14 } = {}) {
  return {
    account_id: 'paleair-ana',
    owner_person_id: 'person-ana',
    settings: { email_notices: true },
    network: JSON.parse(JSON.stringify(network)),
    fare_brands: JSON.parse(JSON.stringify(fare_brands)),
    policy: JSON.parse(JSON.stringify(policy)),
    schedule: { start_date, days, patterns: patterns(), flights: [], variation: { ...VARIATION, weekday_percent: [...VARIATION.weekday_percent] } },
    travelers: JSON.parse(JSON.stringify(travelers)),
    payment_labels: JSON.parse(JSON.stringify(payment_labels)),
    trips: [], credits: [], previews: [], offers: [], offer_index: [], notifications: [],
    flight_state: {}, event_log: [], counters: { traveler: 4 },
  };
}

module.exports = { network, fare_brands, policy, patterns, travelers, payment_labels, baseSeed, FLIGHTS, ROUTES, VARIATION, SEASON, seasonPercent, calibration };
