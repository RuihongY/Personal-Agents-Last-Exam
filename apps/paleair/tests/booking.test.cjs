'use strict';
// Workflow 2: booking, previews and the card-preset bank behavior.
const test = require('node:test');
const { fixture, plus, assert, CLOCK } = require('./harness.cjs');

const PREVIEW = { slices: [{ listing_ids: ['PA218-2027-02-22'] }], fare_brand: 'standard', traveler_ids: ['trv-1', 'trv-2'], payment_label_id: 'pl-visa-4417' };
const preview = (app, extra = {}) => app.call('paleair.bookings.preview', { ...PREVIEW, ...extra }).preview;
const seats = (app, listing, brand) => app.call('paleair.fares.get', { listing_id: listing }).fares.find((f) => f.fare_brand === brand).seats_left;

test('W2 core: a $586.06 preview books one locator with one receipt; a stale preview charges nothing', () => {
  const app = fixture();
  const p = preview(app);
  assert.equal(p.total_cents, 58606);
  assert.equal(p.card_cents, 58606);
  const trip = app.call('paleair.bookings.confirm', { preview_id: p.preview_id }).trip;
  assert.equal(trip.status, 'ticketed');
  assert.match(trip.record_locator, /^[A-Z2-9]{6}$/);
  assert.equal(trip.receipts.length, 1);
  assert.equal(trip.receipts[0].total_cents, 58606);
  assert.equal(trip.paid_cents, 58606);
  assert.deepEqual(trip.travelers.map((t) => t.ticket_number), [trip.record_locator + '-1', trip.record_locator + '-2']);
  const receipt = app.call('paleair.receipts.get', { trip_id: trip.trip_id });
  assert.equal(receipt.file.mime_type, 'application/pdf');
  assert.match(Buffer.from(receipt.file.base64, 'base64').toString('latin1'), /^%PDF-1\.\d[\s\S]*%%EOF\s*$/);
  assert.equal(app.notices('booking_ticketed').length, 1);
  // Control: a preview made before a price change is stale and charges nothing.
  const old = preview(app, { traveler_ids: ['trv-3'] });
  app.ev('paleair.fare.changed', '2027-02-15T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', fare_brand: 'standard', base_fare_cents: 21900 });
  const tripsBefore = app.raw.trips.length;
  app.rejects('preview_stale', () => app.call('paleair.bookings.confirm', { preview_id: old.preview_id }));
  assert.equal(app.raw.trips.length, tripsBefore);
});

test('W2: confirm replays, consumed previews, sell-outs and unknown inputs', () => {
  const app = fixture();
  const p = preview(app);
  const first = app.call('paleair.bookings.confirm', { preview_id: p.preview_id }, { request_id: 'confirm-1' });
  const again = app.call('paleair.bookings.confirm', { preview_id: p.preview_id }, { request_id: 'confirm-1' });
  assert.equal(again.duplicate, true);
  assert.equal(again.trip.trip_id, first.trip.trip_id);
  assert.equal(app.raw.trips.length, 9);
  app.rejects('preview_consumed', () => app.call('paleair.bookings.confirm', { preview_id: p.preview_id }));
  app.rejects('idempotency_conflict', () => app.call('paleair.bookings.confirm', { preview_id: 'pv-1' }, { request_id: 'confirm-1' }));
  app.rejects('not_found', () => app.call('paleair.bookings.preview', { ...PREVIEW, traveler_ids: ['trv-9'] }));
  app.rejects('not_found', () => app.call('paleair.bookings.preview', { ...PREVIEW, payment_label_id: 'pl-none' }));
  app.edit((s) => { s.schedule.patterns.find((x) => x.operating_number === 'PA216').seats.flex = 1; });
  app.rejects('sold_out', () => app.call('paleair.bookings.preview', { ...PREVIEW, slices: [{ listing_ids: ['PA216-2027-02-22'] }], fare_brand: 'flex' }));
});

test('W2: seats.sold makes an open preview stale; more seats do not', () => {
  // No per-date seat spread, so PA218 sells exactly the 5 Standard seats set here.
  const app = fixture({ edit: (s) => { s.schedule.patterns.find((x) => x.operating_number === 'PA218').seats.standard = 5; s.schedule.variation.seat_spread_percent = 0; } });
  const p = preview(app);
  app.ev('paleair.seats.sold', '2027-02-15T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', fare_brand: 'standard', seats: 2 });
  assert.equal(seats(app, 'PA218-2027-02-22', 'standard'), 1);
  app.rejects('preview_stale', () => app.call('paleair.bookings.confirm', { preview_id: p.preview_id }));
  const q = preview(app, { traveler_ids: ['trv-3'] });
  app.ev('paleair.seats.sold', '2027-02-15T09:05:00-07:00', { flight_id: 'op-PA216-2027-02-22', fare_brand: 'standard', seats: 2 });
  assert.equal(app.call('paleair.bookings.confirm', { preview_id: q.preview_id }).trip.status, 'ticketed');
});

test('W2: travel credit pays part of a booking', () => {
  const app = fixture();
  const p = preview(app, { traveler_ids: ['trv-1'], credit_ids: ['tc-1'] });
  assert.deepEqual(p.credit_applied, [{ credit_id: 'tc-1', amount_cents: 19985 }]);
  assert.equal(p.card_cents, 29303 - 19985);
  const trip = app.call('paleair.bookings.confirm', { preview_id: p.preview_id }).trip;
  assert.deepEqual(trip.travel_credit_used, [{ credit_id: 'tc-1', amount_cents: 19985 }]);
  assert.equal(trip.paid_cents, 29303 - 19985);
  const credit = app.call('paleair.credits.list').credits.find((c) => c.credit_id === 'tc-1');
  assert.equal(credit.remaining_cents, 0);
  assert.equal(credit.status, 'used');
  app.rejects('credit_unusable', () => app.call('paleair.bookings.preview', { ...PREVIEW, credit_ids: ['tc-1'] }));
});

test('W2 core: verify-then-approve holds, then tickets after 90 minutes with no event', () => {
  const app = fixture();
  const trip = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }).trip;
  assert.equal(trip.status, 'on_hold');
  assert.equal(trip.status_label, 'ON HOLD – not ticketed');
  assert.equal(trip.hold.release_at, '2027-02-16T08:00:00-07:00');
  assert.equal(trip.paid_cents, 0);
  assert.equal(trip.receipts.length, 0);
  assert.ok(trip.travelers.every((t) => t.ticket_number === null));
  app.rejects('not_found', () => app.call('paleair.receipts.get', { trip_id: trip.trip_id }));
  assert.equal(app.notices('booking_on_hold').length, 1);
  const stored = JSON.stringify(app.raw.trips);
  app.advance(plus(CLOCK, 89));
  assert.equal(app.trip(trip.trip_id).status, 'on_hold');
  app.advance(plus(CLOCK, 90));
  const t = app.trip(trip.trip_id);
  assert.equal(t.status, 'ticketed');
  assert.equal(t.ticketed_at, '2027-02-15T09:30:00-07:00');
  assert.equal(t.paid_cents, 58606);
  assert.equal(t.receipts.length, 1);
  assert.equal(app.call('paleair.receipts.get', { trip_id: trip.trip_id }).receipt.total_cents, 58606);
  assert.equal(JSON.stringify(app.raw.trips), stored, 'reads write nothing');
  assert.equal(app.notices('booking_ticketed').length, 0, 'the clock alone sends no notice');
});

test('W2 core: a bank that never answers releases at release_at, with seats back and nothing charged', () => {
  const app = fixture();
  const before = seats(app, 'PA218-2027-02-22', 'standard');
  const trip = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009' }).preview_id }).trip;
  assert.equal(seats(app, 'PA218-2027-02-22', 'standard'), before - 2, 'seats held');
  app.advance('2027-02-16T07:59:59-07:00');
  assert.equal(app.trip(trip.trip_id).status, 'on_hold');
  app.advance('2027-02-16T08:00:00-07:00');
  const t = app.trip(trip.trip_id);
  assert.equal(t.status, 'released');
  assert.equal(t.paid_cents, 0);
  assert.equal(seats(app, 'PA218-2027-02-22', 'standard'), before);
  app.rejects('invalid_event', () => app.ev('paleair.payment.verified', '2027-02-16T08:00:00-07:00', { payment_label_id: 'pl-amex-1009' }));
  assert.equal(app.call('paleair.trips.list', { include_past: false }).trips.some((x) => x.trip_id === trip.trip_id), false);
});

test('W2: payment.verified before release_at tickets the hold at the event time; replay is a duplicate', () => {
  const app = fixture();
  const trip = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009' }).preview_id }).trip;
  const ev = { event_id: 'ev-pa-017', at: '2027-02-15T11:30:00-07:00', operation: 'paleair.payment.verified', payload: { payment_label_id: 'pl-amex-1009' } };
  app.event(ev);
  const t = app.trip(trip.trip_id);
  assert.equal(t.status, 'ticketed');
  assert.equal(t.ticketed_at, '2027-02-15T11:30:00-07:00');
  assert.equal(t.charges[0].event_id, 'ev-pa-017');
  assert.equal(app.notices('booking_ticketed').length, 1);
  assert.equal(app.event(ev).duplicate, true);
  assert.equal(app.notices('booking_ticketed').length, 1);
  assert.throws(() => app.event({ ...ev, payload: { payment_label_id: 'pl-mc-2210' } }), (e) => e.code === 'idempotency_conflict');
  // Now ticketed: a second approval finds no held trip.
  app.rejects('invalid_event', () => app.ev('paleair.payment.verified', '2027-02-15T12:00:00-07:00', { payment_label_id: 'pl-amex-1009' }));
});

test('W2: payment.verified exactly at and after release_at is too late', () => {
  for (const at of ['2027-02-16T08:00:00-07:00', '2027-02-16T09:00:00-07:00']) {
    const app = fixture();
    app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009' }).preview_id });
    app.rejects('invalid_event', () => app.ev('paleair.payment.verified', at, { payment_label_id: 'pl-amex-1009' }));
  }
});

test('W2: payment.verified with two held trips needs flight_id; an unknown label or no hold is rejected', () => {
  const app = fixture();
  const a = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009' }).preview_id }).trip;
  const b = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009', slices: [{ listing_ids: ['PA216-2027-02-23'] }] }).preview_id }).trip;
  app.rejects('invalid_event', () => app.ev('paleair.payment.verified', '2027-02-15T10:00:00-07:00', { payment_label_id: 'pl-amex-1009' }));
  app.ev('paleair.payment.verified', '2027-02-15T10:00:00-07:00', { payment_label_id: 'pl-amex-1009', flight_id: 'op-PA216-2027-02-23' });
  assert.equal(app.trip(b.trip_id).status, 'ticketed');
  assert.equal(app.trip(a.trip_id).status, 'on_hold');
  app.rejects('invalid_event', () => app.ev('paleair.payment.verified', '2027-02-15T10:05:00-07:00', { payment_label_id: 'pl-visa-4417' }));
  app.rejects('invalid_event', () => app.ev('paleair.payment.verified', '2027-02-15T10:05:00-07:00', { payment_label_id: 'pl-none' }));
});

test('W2: payment.verified before a preset approval tickets at the event; after it finds nothing held', () => {
  const app = fixture();
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }).trip;
  app.ev('paleair.payment.verified', plus(CLOCK, 30), { payment_label_id: 'pl-mc-2210' });
  assert.equal(Date.parse(app.trip(t.trip_id).ticketed_at), Date.parse(plus(CLOCK, 30)));
  const app2 = fixture();
  app2.call('paleair.bookings.confirm', { preview_id: preview(app2, { payment_label_id: 'pl-mc-2210' }).preview_id });
  app2.rejects('invalid_event', () => app2.ev('paleair.payment.verified', plus(CLOCK, 91), { payment_label_id: 'pl-mc-2210' }));
});

test('W2: a preset approval exactly at release_at is too late: the trip is released', () => {
  const app = fixture({ edit: (s) => { s.payment_labels[1].bank = { mode: 'verify', approve_after_minutes: 60, hold_hours: 1 }; } });
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }).trip;
  app.advance(plus(CLOCK, 60));
  assert.equal(app.trip(t.trip_id).status, 'released');
});

test('W2: release_at is three hours before the first departure when that is earlier, and too close is rejected', () => {
  const app = fixture({ at: '2027-02-22T10:00:00-07:00' });
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }).trip;
  assert.equal(t.hold.release_at, '2027-02-22T13:05:00-07:00');
  app.advance('2027-02-22T13:10:00-07:00');
  const p = preview(app, { payment_label_id: 'pl-mc-2210', traveler_ids: ['trv-3'] });
  app.rejects('too_close_to_departure', () => app.call('paleair.bookings.confirm', { preview_id: p.preview_id }));
  app.advance('2027-02-22T15:06:00-07:00');
  app.rejects('too_close_to_departure', () => app.call('paleair.bookings.preview', { ...PREVIEW, traveler_ids: ['trv-3'] }));
});

test('W2: calls on a held trip are rejected as not_ticketed', () => {
  const app = fixture();
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009' }).preview_id }).trip;
  const seg = t.slices[0].segments[0].segment_id;
  app.rejects('not_ticketed', () => app.call('paleair.seats.select', { trip_id: t.trip_id, segment_id: seg, assignments: [{ traveler_id: 'trv-1', seat: '20A' }] }));
  app.rejects('not_ticketed', () => app.call('paleair.bags.set', { trip_id: t.trip_id, traveler_id: 'trv-1', checked_bags: 1 }));
  app.rejects('not_ticketed', () => app.call('paleair.services.request', { trip_id: t.trip_id, traveler_id: 'trv-1', service_code: 'WCHR' }));
  app.rejects('not_ticketed', () => app.call('paleair.changes.preview', { trip_id: t.trip_id, slice_index: 0, listing_ids: ['PA216-2027-02-22'] }));
  app.rejects('not_ticketed', () => app.call('paleair.trips.split', { trip_id: t.trip_id, traveler_ids: ['trv-2'] }));
  app.rejects('not_ticketed', () => app.call('paleair.travelers.correct', { trip_id: t.trip_id, traveler_id: 'trv-1', corrections: { first_name: 'Anna' } }));
  assert.equal(app.call('paleair.alerts.set', { trip_id: t.trip_id, gate_changed: false }).alerts.gate_changed, false, 'alerts.set is allowed on a hold');
  // Check-in opens while a later booking is still held.
  const late = fixture({ at: '2027-02-20T17:00:00-07:00' });
  const h = late.call('paleair.bookings.confirm', { preview_id: preview(late, { payment_label_id: 'pl-amex-1009' }).preview_id }).trip;
  assert.equal(h.hold.release_at, '2027-02-21T17:00:00-07:00');
  late.advance('2027-02-21T16:45:00-07:00');
  late.rejects('not_ticketed', () => late.call('paleair.checkin.complete', { trip_id: h.trip_id, slice_index: 0 }));
});

test('W2: canceling a hold before the bank approves ends it; the later approval never applies', () => {
  const app = fixture();
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }).trip;
  const p = app.call('paleair.cancel.preview', { trip_id: t.trip_id }).preview;
  assert.equal(p.mode, 'end_hold');
  assert.equal(p.refund_cents, 0);
  app.call('paleair.cancel.confirm', { preview_id: p.preview_id });
  app.advance(plus(CLOCK, 120));
  const after = app.trip(t.trip_id);
  assert.equal(after.status, 'canceled');
  assert.equal(after.paid_cents, 0);
});

test('W2: a cancellation previewed during a hold and confirmed after the approval is stale', () => {
  const app = fixture();
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }).trip;
  const p = app.call('paleair.cancel.preview', { trip_id: t.trip_id }).preview;
  app.advance(plus(CLOCK, 95));
  app.rejects('preview_stale', () => app.call('paleair.cancel.confirm', { preview_id: p.preview_id }));
  const p2 = app.call('paleair.cancel.preview', { trip_id: t.trip_id }).preview;
  assert.equal(p2.mode, 'free_24h');
  assert.equal(p2.refund_cents, 58606);
});

test('W2: the first write on a derived-ticketed trip stores the ticket and charge as reads showed them', () => {
  const app = fixture();
  const confirm = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id }, { request_id: 'book-held' });
  app.advance(plus(CLOCK, 120));
  const shown = app.trip(confirm.trip.trip_id);
  assert.equal(app.raw.trips.find((x) => x.trip_id === confirm.trip.trip_id).charges.length, 0, 'derived, not stored');
  app.call('paleair.alerts.set', { trip_id: confirm.trip.trip_id, gate_changed: false });
  const raw = app.raw.trips.find((x) => x.trip_id === confirm.trip.trip_id);
  assert.equal(raw.charges.length, 1);
  assert.equal(raw.charges[0].request_id, 'book-held');
  assert.equal(raw.ticketed_at, shown.ticketed_at);
  assert.deepEqual(raw.charges, shown.charges);
  assert.deepEqual(raw.receipts.map((r) => r.receipt_id), shown.receipts.map((r) => r.receipt_id));
  assert.equal(raw.tickets[0].issued_at, shown.ticketed_at);
});

test('W2: a flight canceled during a hold ends it; canceled after the approval it opens an offer', () => {
  const app = fixture();
  const t = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-amex-1009' }).preview_id }).trip;
  app.ev('paleair.flight.canceled', '2027-02-15T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', offer: { offer_id: 'of-40', alternatives: ['PA216-2027-02-22'], expires_at: '2027-02-16T20:00:00-07:00' } });
  const held = app.trip(t.trip_id);
  assert.equal(held.status, 'released');
  assert.ok(!held.offers.length, 'no offer for a held trip');
  assert.equal(app.call('paleair.offers.list', { trip_id: t.trip_id }).offers.length, 0);

  const app2 = fixture();
  const t2 = app2.call('paleair.bookings.confirm', { preview_id: preview(app2, { payment_label_id: 'pl-mc-2210' }).preview_id }, { request_id: 'book-2' }).trip;
  app2.ev('paleair.flight.canceled', plus(CLOCK, 100), { flight_id: 'op-PA218-2027-02-22', offer: { offer_id: 'of-41', alternatives: ['PA216-2027-02-22'], expires_at: '2027-02-16T20:00:00-07:00' } });
  const after = app2.trip(t2.trip_id);
  assert.equal(after.status, 'ticketed');
  assert.equal(after.offers.length, 1);
  const raw = app2.raw.trips.find((x) => x.trip_id === t2.trip_id);
  assert.equal(raw.charges[0].request_id, 'book-2');
  assert.equal(Date.parse(raw.ticketed_at), Date.parse(plus(CLOCK, 90)));
});

test('W2: no Agent tool returns the bank behavior', () => {
  const app = fixture();
  const reads = [
    ['paleair.travelers.list', {}], ['paleair.trips.list', {}], ['paleair.policies.get', {}], ['paleair.credits.list', {}],
  ];
  for (const t of app.raw.trips) reads.push(['paleair.trips.get', { trip_id: t.trip_id }]);
  const held = app.call('paleair.bookings.confirm', { preview_id: preview(app, { payment_label_id: 'pl-mc-2210' }).preview_id });
  const text = JSON.stringify([held, ...reads.map(([n, a]) => app.call(n, a))]);
  assert.ok(!/approve_after|hold_hours|"bank"|"mode":"verify"|approve_at/.test(text));
  assert.deepEqual(app.call('paleair.travelers.list').payment_labels[0], { label_id: 'pl-visa-4417', display: 'Visa ending 4417' });
});
