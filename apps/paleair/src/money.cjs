'use strict';
// Charges, refunds, travel credits and receipts. Charges and refunds stay inside
// PaleAir: there is no payments App, so a payment label stands for the card.
const catalog = require('./catalog.cjs');
const clock = require('./clock.cjs');
const { fail, nextId } = require('./domain-utils.cjs');

function label(data, id) {
  const l = data.payment_labels.find((x) => x.label_id === id);
  if (!l) fail('not_found', 'Payment label ' + id + ' does not exist.');
  return l;
}

const source = (src) => (src.event_id ? { event_id: src.event_id } : { request_id: src.request_id });

// Flights a receipt covers, frozen when it is issued so it always renders the same.
function receiptFlights(data, trip) {
  return trip.segments.filter((s) => s.status === 'active').map((s) => ({
    flight_number: s.flight_number, origin: s.origin, destination: s.destination, departs_at: s.booked_departs_at,
    operated_by: s.operating_carrier !== s.marketing_carrier ? data.network.carriers.find((c) => c.code === s.operating_carrier).name : null,
  }));
}

function addReceipt(data, trip, { kind, at, lines, paidBy, src }) {
  const receipt = {
    receipt_id: trip.record_locator + '-R' + (trip.receipts.length + 1),
    kind, issued_at: at, flights: receiptFlights(data, trip), lines,
    total_cents: lines.reduce((a, l) => a + l.amount_cents, 0), paid_by: paidBy, ...source(src),
  };
  trip.receipts.push(receipt);
  return receipt;
}

function addCharge(data, trip, { kind, amount, at, receiptId, src }) {
  const charge = {
    charge_id: trip.record_locator + '-C' + (trip.charges.length + 1), kind, amount_cents: amount,
    payment_label_id: trip.payment_label_id, at, receipt_id: receiptId, ...source(src),
  };
  trip.charges.push(charge);
  return charge;
}

function addRefund(data, trip, { kind, amount, at, src }) {
  const refund = {
    refund_id: trip.record_locator + '-F' + (trip.refunds.length + 1), kind, amount_cents: amount, destination: 'original_payment',
    payment_label_id: trip.payment_label_id, at, ...source(src),
  };
  trip.refunds.push(refund);
  return refund;
}

function issueCredit(data, { amount, at, trip, travelerId, reason, src }) {
  const expires = Date.parse(at) + data.policy.credit_valid_days * clock.DAY;
  const credit = {
    credit_id: nextId(data, 'credit', 'tc-'), amount_cents: amount, currency: data.policy.currency,
    issued_at: at, expires_at: catalog.tripTime(data, trip, expires), source_trip_id: trip ? trip.trip_id : null,
    traveler_id: travelerId || null, reason, ...source(src),
  };
  data.credits.push(credit);
  return credit;
}

function travelerName(t) {
  return t.traveler.first_name + ' ' + t.traveler.last_name;
}

// The booking's charge and receipt, written when the trip is ticketed: at
// confirmation for an approving bank, or when the bank's approval is applied.
function issueBookingPayment(data, trip, at, src) {
  const q = trip.booking.quote;
  const lines = [];
  for (const t of trip.tickets) {
    lines.push({ label: 'Fare (' + q.fare_brand_name + ') - ' + travelerName(t), amount_cents: q.per_traveler.base_cents });
    lines.push({ label: 'Taxes and fees - ' + travelerName(t), amount_cents: q.per_traveler.tax_cents });
  }
  const paidBy = q.credit_applied.map((c) => ({ method: 'travel_credit', credit_id: c.credit_id, amount_cents: c.amount_cents }));
  if (q.card_cents > 0) paidBy.push({ method: 'card', payment_label_id: trip.payment_label_id, display: label(data, trip.payment_label_id).display, amount_cents: q.card_cents });
  const receipt = addReceipt(data, trip, { kind: 'booking', at, lines, paidBy, src });
  if (q.card_cents > 0) addCharge(data, trip, { kind: 'booking', amount: q.card_cents, at, receiptId: receipt.receipt_id, src });
  trip.ticketed_at = at;
  for (const t of trip.tickets) t.issued_at = at;
  return receipt;
}

const sumCents = (list) => list.reduce((a, x) => a + x.amount_cents, 0);

// Charges that pay for fares. Bag fees are not refundable, so no refund or
// credit is ever based on them.
const FARE_CHARGES = new Set(['booking', 'change']);
const fareCharges = (trip) => trip.charges.filter((c) => FARE_CHARGES.has(c.kind));
const activeCreditUses = (trip) => trip.credit_uses.filter((u) => !u.voided_at);

function cardPaid(trip) {
  return sumCents(trip.charges) - sumCents(trip.refunds);
}

// What the card paid for the trip's fares, less refunds already made.
function fareCardPaid(trip) {
  return sumCents(fareCharges(trip)) - sumCents(trip.refunds);
}

// A refund "to the original payment" returns to the card at most what the card
// paid for fares; the part paid with travel credit comes back as travel credit.
// `derived` adds a bank-approved booking charge that no write has stored yet.
function refundSplit(trip, amount, derived = false) {
  const paid = fareCardPaid(trip) + (derived ? trip.booking.quote.card_cents : 0);
  const card = Math.max(0, Math.min(amount, paid));
  return { card, credit: amount - card };
}

// How much of each travel credit used on the trip comes back, for a return of
// `amount`: the credits in the order they were applied, each at most what it
// paid. Returns [{credit_id, amount_cents}].
function restorePlan(trip, amount) {
  const out = [];
  let left = amount;
  for (const u of activeCreditUses(trip)) {
    const take = Math.min(u.amount_cents, left);
    if (take <= 0) break;
    const same = out.find((x) => x.credit_id === u.credit_id);
    if (same) same.amount_cents += take;
    else out.push({ credit_id: u.credit_id, amount_cents: take });
    left -= take;
  }
  return out;
}

// Gives back the planned part of each credit use. A use that comes back in part
// is voided and the part that stays spent is recorded again, with the time it
// was first applied, so the credit's original record is kept.
function restoreCredits(trip, plan, at) {
  for (const r of plan) {
    const uses = activeCreditUses(trip).filter((u) => u.credit_id === r.credit_id);
    if (!uses.length) continue;
    const kept = sumCents(uses) - r.amount_cents;
    for (const u of uses) u.voided_at = at;
    if (kept > 0) trip.credit_uses.push({ credit_id: r.credit_id, amount_cents: kept, at: uses[0].at, voided_at: null });
  }
}

const sourceOf = (record) => (record.event_id ? { event_id: record.event_id } : { request_id: record.request_id });

// Splitting a booking moves the moving travelers' share of what was paid for
// fares (card and travel credit) to the new trip, so each trip's later refund or
// credit is based only on its own tickets and the two add up to what was paid.
// Each fare charge and credit use is divided by ticket count; the new trip's
// records keep the time and source of the payment they came from. Bag fees stay
// on the original booking: they are not refundable. The new trip gets a receipt
// for the moved share.
function moveFareShare(data, trip, child, moving, liveCount, at, src) {
  const records = [...fareCharges(trip).map((r) => ({ r, charge: true })), ...activeCreditUses(trip).map((r) => ({ r, charge: false }))];
  const target = Math.round(sumCents(records.map((x) => x.r)) * moving.length / liveCount);
  for (const x of records) x.share = Math.floor(x.r.amount_cents * moving.length / liveCount);
  let left = target - records.reduce((a, x) => a + x.share, 0);
  for (const x of records) {
    if (left <= 0) break;
    if (x.share < x.r.amount_cents) {
      x.share += 1;
      left -= 1;
    }
  }
  const moved = records.filter((x) => x.share > 0);
  const total = moved.reduce((a, x) => a + x.share, 0);
  if (!total) return null;
  const card = moved.filter((x) => x.charge).reduce((a, x) => a + x.share, 0);
  const each = Math.floor(total / moving.length);
  const lines = moving.map((t, i) => ({
    label: 'Fare paid on booking ' + trip.record_locator + ' - ' + travelerName(t),
    amount_cents: i === moving.length - 1 ? total - each * (moving.length - 1) : each,
  }));
  const paidBy = moved.filter((x) => !x.charge).map((x) => ({ method: 'travel_credit', credit_id: x.r.credit_id, amount_cents: x.share }));
  if (card > 0) paidBy.push({ method: 'card', payment_label_id: trip.payment_label_id, display: label(data, trip.payment_label_id).display, amount_cents: card });
  const receipt = addReceipt(data, child, { kind: 'booking', at, lines, paidBy, src });
  for (const x of moved) {
    x.r.amount_cents -= x.share;
    if (x.charge) {
      child.charges.push({
        charge_id: child.record_locator + '-C' + (child.charges.length + 1), kind: x.r.kind, amount_cents: x.share,
        payment_label_id: x.r.payment_label_id, at: x.r.at, receipt_id: receipt.receipt_id, ...sourceOf(x.r),
      });
    } else {
      child.credit_uses.push({ credit_id: x.r.credit_id, amount_cents: x.share, at: x.r.at, voided_at: null });
    }
  }
  return receipt;
}

module.exports = {
  label, addReceipt, addCharge, addRefund, issueCredit, issueBookingPayment, cardPaid, fareCardPaid, refundSplit, travelerName,
  activeCreditUses, restorePlan, restoreCredits, moveFareShare,
};
