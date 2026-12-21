'use strict';
// Workflow 4: changes, cancellations, travel credits and the late-change fee.
const test = require('node:test');
const { fixture, assert, TRIPS } = require('./harness.cjs');

const LATE = (s) => {
  s.schedule.days = 21; // 2027-02-15 to 2027-03-07
  s.fare_brands.find((b) => b.brand_id === 'standard').late_change = { within_days: 7, fee_cents: 25000 };
};

test('W4 core: free cancellation at 20 hours; travel credit minus the fee at 25 hours', () => {
  // The fixture's Standard cancels with no fee; this test's Standard charges $99 per traveler.
  const app = fixture({ edit: (s) => { s.fare_brands.find((b) => b.brand_id === 'standard').cancellation.fee_cents = 9900; } });
  const p = app.call('paleair.cancel.preview', { trip_id: TRIPS.cvl }).preview;
  assert.equal(p.mode, 'free_24h');
  assert.equal(p.refund_cents, 29732);
  assert.equal(p.free_cancel_until, '2027-02-15T12:00:00-07:00');
  app.advance('2027-02-15T13:00:00-07:00');
  const late = app.call('paleair.cancel.preview', { trip_id: TRIPS.cvl }).preview;
  assert.equal(late.mode, 'travel_credit');
  assert.equal(late.fee_per_traveler_cents, 9900);
  assert.equal(late.travel_credit_cents, 29732 - 9900);
  assert.equal(late.refund_cents, 0);
  // The earlier preview is stale now.
  app.rejects('preview_stale', () => app.call('paleair.cancel.confirm', { preview_id: p.preview_id }));
  const done = app.call('paleair.cancel.confirm', { preview_id: late.preview_id });
  assert.equal(done.trip.status, 'canceled');
  assert.equal(done.credits_issued.length, 1);
  const credit = app.call('paleair.credits.list').credits.find((c) => c.credit_id === done.credits_issued[0]);
  assert.equal(credit.amount_cents, 19832);
  assert.equal(credit.status, 'usable');
  assert.equal(credit.expires_at, '2028-02-15T13:00:00-07:00');
  assert.equal(app.notices('cancellation_confirmed').length, 1);
  app.rejects('invalid_state', () => app.call('paleair.cancel.preview', { trip_id: TRIPS.cvl }));
});

test('W4: the free window is half-open at 24 hours; confirming a free cancellation refunds the card', () => {
  const app = fixture({ at: '2027-02-15T11:59:59-07:00' });
  const p = app.call('paleair.cancel.preview', { trip_id: TRIPS.cvl }).preview;
  const r = app.call('paleair.cancel.confirm', { preview_id: p.preview_id });
  assert.equal(r.refund.amount_cents, 29732);
  assert.equal(r.refund.destination, 'original_payment');
  assert.equal(r.trip.paid_cents, 0);
  const at = fixture({ at: '2027-02-15T12:00:00-07:00' });
  assert.equal(at.call('paleair.cancel.preview', { trip_id: TRIPS.cvl }).preview.mode, 'travel_credit');
});

test('W4: flex refunds to the original payment; basic gives nothing after 24 hours', () => {
  const app = fixture();
  const flex = app.call('paleair.cancel.preview', { trip_id: TRIPS.lisbon }).preview;
  assert.equal(flex.mode, 'refund');
  assert.equal(flex.refund_cents, 301958);
  const basic = app.book({ slices: [['PA216-2027-02-23']], brand: 'basic' });
  app.advance('2027-02-16T09:00:00-07:00');
  const p = app.call('paleair.cancel.preview', { trip_id: basic.trip_id }).preview;
  assert.equal(p.mode, 'no_value');
  assert.equal(p.refund_cents + p.travel_credit_cents, 0);
  app.rejects('fare_rule', () => app.call('paleair.changes.preview', { trip_id: basic.trip_id, slice_index: 0, listing_ids: ['PA218-2027-02-23'] }));
});

test('W4 core: the late-change fee appears 7 days before the replaced flight; an earlier preview goes stale', () => {
  const app = fixture({ edit: LATE });
  const trip = app.book({ slices: [['PA218-2027-02-20'], ['PA219-2027-03-03']] });
  // 2027-03-03 16:32 at PNR (UTC-08:00) is 16 days away; that day PA221 costs $1.43 less than PA219.
  const early = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview;
  assert.equal(early.per_traveler.change_fee_cents, 0);
  assert.equal(early.per_traveler.late_change_cents, 0);
  assert.equal(early.per_traveler.fare_difference_cents, -143);
  assert.equal(early.total_due_cents, 0);
  // Just before, at and after the boundary (2027-02-24T16:32:00-08:00).
  app.advance('2027-02-24T16:31:59-08:00');
  const before = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview;
  assert.equal(before.per_traveler.late_change_cents, 0);
  app.advance('2027-02-24T16:32:00-08:00');
  const at = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview;
  assert.equal(at.per_traveler.late_change_cents, 25000);
  assert.deepEqual(at.per_traveler.late_change_fees.map((f) => f.flight_number), ['PA219']);
  app.advance('2027-02-25T16:32:00-08:00');
  const after = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview;
  assert.equal(after.per_traveler.late_change_cents, 25000);
  assert.ok(after.per_traveler.fare_difference_cents > 0, 'the new fare is priced 5 days out');
  assert.equal(after.total_due_cents, 25000 + after.per_traveler.fare_difference_cents);
  app.rejects('preview_stale', () => app.call('paleair.changes.confirm', { preview_id: before.preview_id }));
  const done = app.call('paleair.changes.confirm', { preview_id: after.preview_id });
  assert.equal(done.charged_cents, after.total_due_cents);
  assert.ok(done.receipt_id);
  assert.equal(done.trip.slices[1].segments[0].flight_number, 'PA221');
  assert.equal(done.trip.travelers[0].ticket_status, 'changed');
  assert.equal(app.notices('change_confirmed').length, 1);
});

test('W4: the late-change fee is per traveler and per replaced flight; kept flights cost nothing', () => {
  const app = fixture({ edit: LATE, at: '2027-02-20T08:00:00-07:00' });
  // LKS to PNR through HBC: PA355 (12:40 CST, lands 14:35 MST) then PA218 (16:05).
  const trip = app.book({ slices: [['PA355-2027-02-24', 'PA218-2027-02-24']], travelers: ['trv-1', 'trv-2'] });
  const both = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: ['PA351-2027-02-25', 'PA216-2027-02-25'] }).preview;
  assert.equal(both.per_traveler.late_change_cents, 50000);
  assert.equal(both.per_traveler.late_change_fees.length, 2);
  assert.equal(both.travelers, 2);
  assert.equal(both.total_due_cents, 2 * (50000 + Math.max(0, both.per_traveler.fare_difference_cents)));
  // Keep PA355, replace only PA218 with PA220 (19:15).
  const one = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: ['PA355-2027-02-24', 'PA220-2027-02-24'] }).preview;
  assert.equal(one.keeps.length, 1);
  assert.deepEqual(one.replaces.map((r) => r.flight_number), ['PA218']);
  assert.equal(one.per_traveler.late_change_cents, 25000);
  assert.equal(one.total_due_cents, 2 * (25000 + Math.max(0, one.per_traveler.fare_difference_cents)));
  // Connections outside 45 to 360 minutes are rejected: PA351 lands 10:31 MST, PA220 leaves 19:15.
  app.rejects('invalid_itinerary', () => app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: ['PA351-2027-02-24', 'PA220-2027-02-24'] }));
});

test('W4: a round trip with only its return inside the window pays the fee for the return only', () => {
  const app = fixture({ edit: LATE, at: '2027-02-15T08:00:00-07:00' });
  const trip = app.book({ slices: [['PA218-2027-02-16'], ['PA219-2027-03-03']] });
  // Outbound on 02-16 is inside 7 days; the return on 03-03 is not.
  const ret = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview;
  assert.equal(ret.per_traveler.late_change_cents, 0);
  const out = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: ['PA220-2027-02-16'] }).preview;
  assert.equal(out.per_traveler.late_change_cents, 25000);
});

test('W4: a delay moves the late-change boundary', () => {
  const app = fixture({ edit: LATE });
  const trip = app.book({ slices: [['PA218-2027-02-20'], ['PA219-2027-03-03']] });
  app.advance('2027-02-24T17:20:00-08:00');
  assert.equal(app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview.per_traveler.late_change_cents, 25000);
  app.ev('paleair.flight.delayed', '2027-02-24T17:25:00-08:00', { flight_id: 'op-PA219-2027-03-03', new_departure: '2027-03-03T18:32:00-08:00', new_arrival: '2027-03-03T22:06:00-07:00' });
  assert.equal(app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 1, listing_ids: ['PA221-2027-03-03'] }).preview.per_traveler.late_change_cents, 0);
});

test('W4: a cheaper new flight returns the difference as travel credit', () => {
  const app = fixture({ at: '2027-02-01T09:00:00-07:00', edit: (s) => { s.schedule.start_date = '2027-02-01'; s.schedule.days = 21; } });
  const trip = app.book({ slices: [['PA216-2027-02-10']] }); // 9 days out: 133 %
  app.ev('paleair.fare.changed', '2027-02-01T10:00:00-07:00', { flight_id: 'op-PA214-2027-02-10', fare_brand: 'standard', base_fare_cents: 15000 });
  const p = app.call('paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: ['PA214-2027-02-10'] }).preview;
  assert.ok(p.per_traveler.fare_difference_cents < 0);
  assert.equal(p.total_due_cents, 0);
  assert.equal(p.travel_credit_cents, -p.per_traveler.fare_difference_cents);
  const r = app.call('paleair.changes.confirm', { preview_id: p.preview_id });
  assert.equal(r.charged_cents, 0);
  assert.equal(r.credits_issued.length, 1);
});

test('W4: change rejections', () => {
  const app = fixture();
  app.rejects('invalid_itinerary', () => app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 0, listing_ids: ['PA301-2027-02-22'] }));
  app.rejects('invalid_arguments', () => app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 0, listing_ids: ['PA218-2027-02-22'] }));
  app.rejects('invalid_itinerary', () => app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 0, listing_ids: ['PA220-2027-02-27'] }), 'the outbound may not leave after the return');
  app.rejects('not_found', () => app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 0, listing_ids: ['PA999-2027-02-22'] }));
  app.rejects('not_found', () => app.call('paleair.changes.preview', { trip_id: TRIPS.cvl, slice_index: 1, listing_ids: ['PA306-2027-02-25'] }));
  const p = app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 0, listing_ids: ['PA216-2027-02-22'] }).preview;
  app.call('paleair.changes.confirm', { preview_id: p.preview_id });
  app.rejects('preview_consumed', () => app.call('paleair.changes.confirm', { preview_id: p.preview_id }));
});

test('W4: after the outbound departs, its coupon is fixed and the return stays open to change or cancel', () => {
  const app = fixture({ at: '2027-02-21T17:00:00-07:00' });
  app.call('paleair.checkin.complete', { trip_id: TRIPS.pnr, slice_index: 0 });
  app.advance('2027-02-22T17:00:00-07:00');
  app.rejects('departed', () => app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 0, listing_ids: ['PA220-2027-02-22'] }));
  const p = app.call('paleair.changes.preview', { trip_id: TRIPS.pnr, slice_index: 1, listing_ids: ['PA221-2027-02-26'] }).preview;
  assert.equal(p.replaces[0].flight_number, 'PA219');
  const c = app.call('paleair.cancel.preview', { trip_id: TRIPS.pnr }).preview;
  assert.equal(c.mode, 'travel_credit');
  const trip = app.trip(TRIPS.pnr);
  const out = trip.slices[0].segments[0].segment_id;
  assert.equal(c.value_per_traveler_cents, app.raw.trips.find((t) => t.trip_id === TRIPS.pnr).segments.filter((s) => s.segment_id !== out).reduce((a, s) => a + s.fare.base_cents + s.fare.tax_cents, 0));
});

test('W4: travel credits expire at expires_at and cannot pay after that', () => {
  const app = fixture({ edit: (s) => { s.schedule.start_date = '2027-03-01'; } });
  app.advance('2027-03-10T11:59:59-07:00');
  assert.equal(app.call('paleair.credits.list').credits.find((c) => c.credit_id === 'tc-1').status, 'usable');
  app.advance('2027-03-10T12:00:00-07:00');
  assert.equal(app.call('paleair.credits.list').credits.find((c) => c.credit_id === 'tc-1').status, 'expired');
  app.rejects('credit_unusable', () => app.call('paleair.bookings.preview', { slices: [{ listing_ids: ['PA218-2027-03-12'] }], fare_brand: 'standard', traveler_ids: ['trv-1'], payment_label_id: 'pl-visa-4417', credit_ids: ['tc-1'] }));
});

test('W4: canceling a booking paid partly by credit restores the credit within 24 hours', () => {
  // tc-2 is set below the fare, so the card pays the rest.
  const app = fixture({ edit: (s) => { s.credits.find((c) => c.credit_id === 'tc-2').amount_cents = 6822; } });
  const trip = app.book({ slices: [['PA216-2027-02-23']], travelers: ['trv-2'], credits: ['tc-2'] });
  app.rejects('credit_unusable', () => app.call('paleair.bookings.preview', { slices: [{ listing_ids: ['PA216-2027-02-23'] }], fare_brand: 'standard', traveler_ids: ['trv-1'], payment_label_id: 'pl-visa-4417', credit_ids: ['tc-1', 'tc-2'] }));
  assert.equal(app.call('paleair.credits.list').credits.find((c) => c.credit_id === 'tc-2').remaining_cents, 0);
  const p = app.call('paleair.cancel.preview', { trip_id: trip.trip_id }).preview;
  assert.deepEqual(p.credits_restored, [{ credit_id: 'tc-2', amount_cents: 6822 }]);
  assert.equal(p.refund_cents, 24585 - 6822);
  app.call('paleair.cancel.confirm', { preview_id: p.preview_id });
  assert.equal(app.call('paleair.credits.list').credits.find((c) => c.credit_id === 'tc-2').remaining_cents, 6822);
});
