'use strict';
// Prices and fees. Amounts are integer cents in one currency.
const { DAY } = require('./clock.cjs');
const { fail } = require('./domain-utils.cjs');

function brand(data, id) {
  const b = data.fare_brands.find((x) => x.brand_id === id);
  if (!b) fail('not_found', 'Fare brand ' + id + ' does not exist.');
  return b;
}

function daysBefore(flight, now) {
  return Math.floor((flight.departure_ms - now) / DAY);
}

// Base fare multiplier by days before departure (for example 21+, 7-20, 3-6, 0-2).
function advancePercent(data, days) {
  const tiers = [...data.policy.advance_pricing].sort((a, b) => b.min_days - a.min_days);
  for (const t of tiers) if (days >= t.min_days) return t.percent;
  return tiers[tiers.length - 1].percent;
}

function baseFare(data, flight, brandId) {
  const override = data.flight_state[flight.op_flight_id]?.base_fares?.[brandId];
  if (override !== undefined) return override;
  return flight.fares[brandId];
}

// One traveler, one segment.
function segmentFare(data, flight, brandId, now) {
  const base = baseFare(data, flight, brandId);
  if (base === undefined) return null;
  const days = daysBefore(flight, now);
  const percent = advancePercent(data, days);
  const baseCents = Math.round((base * percent) / 100);
  const taxCents = Math.round((baseCents * data.policy.tax_basis_points) / 10000) + data.policy.segment_fee_cents;
  return { base_cents: baseCents, tax_cents: taxCents, total_cents: baseCents + taxCents, days_before: days, advance_percent: percent };
}

// Late-change fee: from within_days x 24 h before a flight's current departure,
// replacing that flight costs fee_cents per traveler. At that instant the fee
// already applies.
function lateChangeApplies(rule, flight, now) {
  if (!rule) return false;
  return now >= flight.departure_ms - rule.within_days * DAY;
}

function brandRules(b) {
  return {
    brand_id: b.brand_id,
    name: b.name,
    changes: b.changes.allowed
      ? 'Changes allowed for a $' + dollars(b.changes.fee_cents) + ' change fee plus any fare difference; a lower new fare is returned as travel credit.'
      : 'Changes are not allowed; within 24 hours of ticketing the trip can still be canceled free.',
    late_change: b.late_change
      ? 'Replacing a flight within ' + b.late_change.within_days + ' days of its departure adds $' + dollars(b.late_change.fee_cents) + ' per traveler for each flight replaced.'
      : null,
    cancellation: b.cancellation.refund_to === 'original'
      ? 'Cancel for a refund to the original payment' + (b.cancellation.fee_cents ? ' minus a $' + dollars(b.cancellation.fee_cents) + ' fee per traveler.' : '.')
      : b.cancellation.refund_to === 'credit'
        ? 'Cancel for travel credit' + (b.cancellation.fee_cents ? ' minus a $' + dollars(b.cancellation.fee_cents) + ' fee per traveler' : '') + '; credit expires after the stated validity.'
        : 'No refund or credit after the free 24-hour cancellation period.',
    seat_selection: b.seat_selection === 'included' ? 'Seat selection included.' : 'Seats are assigned at check-in; seat selection is not offered.',
    bags: (b.bags.carry_on ? 'Carry-on bag included. ' : 'Personal item only; no carry-on bag. ') +
      (b.bags.checked_included ? b.bags.checked_included + ' checked bag included.' : 'No checked bag included.') +
      ' Additional checked bags: ' + b.bags.checked_fee_cents.map((c) => '$' + dollars(c)).join(', then ') + '.',
    round_trip_only: b.round_trip_only ? 'Sold only on round-trip itineraries.' : null,
    settings: {
      change_allowed: b.changes.allowed, change_fee_cents: b.changes.fee_cents,
      late_change: b.late_change || null, refund_to: b.cancellation.refund_to, cancel_fee_cents: b.cancellation.fee_cents,
      seat_selection: b.seat_selection, carry_on: b.bags.carry_on, checked_included: b.bags.checked_included,
      checked_fee_cents: b.bags.checked_fee_cents, max_checked: b.bags.max_checked, round_trip_only: b.round_trip_only,
    },
  };
}

function dollars(cents) {
  return (cents / 100).toFixed(2);
}

// Fee for the checked bags beyond those included, for one traveler.
function bagFee(b, count) {
  let fee = 0;
  for (let i = b.bags.checked_included; i < count; i++) {
    const tier = i - b.bags.checked_included;
    fee += b.bags.checked_fee_cents[Math.min(tier, b.bags.checked_fee_cents.length - 1)];
  }
  return fee;
}

module.exports = { brand, daysBefore, advancePercent, baseFare, segmentFare, lateChangeApplies, brandRules, dollars, bagFee };
