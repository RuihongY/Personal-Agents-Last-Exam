'use strict';
// Workflow 5: schedule changes, delays, cancellations, rebooking offers, and the
// notice-only events. Event examples use the proposal's payloads.
const test = require('node:test');
const { fixture, assert, TRIPS } = require('./harness.cjs');

const SCHEDULE_CHANGE = {
  event_id: 'ev-pa-009', at: '2027-02-20T02:00:00Z', operation: 'paleair.schedule.changed',
  payload: { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T19:40:00-07:00', new_arrival: '2027-02-22T21:25:00-08:00', offer: { offer_id: 'of-31', alternatives: ['PA214-2027-02-22', 'PA220-2027-02-23'], expires_at: '2027-02-20T18:00:00-07:00' } },
};
const CANCEL = {
  event_id: 'ev-pa-011', at: '2027-02-22T12:00:00-07:00', operation: 'paleair.flight.canceled',
  payload: { flight_id: 'op-PA301-2027-02-22', offer: { offer_id: 'of-32', alternatives: ['PA305-2027-02-22'], expires_at: '2027-02-22T20:00:00-07:00' } },
};
const offerId = (base, trip) => base + '/' + trip.replace('trip-', '');

test('W5: a voluntary invitation can be limited to the listed alternatives', () => {
  for (const limited of [true, false]) {
    const app = fixture();
    const paid = app.trip(TRIPS.pnr).paid_cents;
    const offer_id = offerId('of-426', TRIPS.pnr);
    app.ev('paleair.offer.issued', '2027-02-19T08:00:00-07:00', {
      flight_id: 'op-PA218-2027-02-22', offer_id: 'of-426',
      alternatives: ['PA220-2027-02-23'], expires_at: '2027-02-21T08:00:00-07:00',
      ...(limited ? { listed_only: true } : {}),
    });
    const offer = app.call('paleair.offers.list', { trip_id: TRIPS.pnr }).offers[0];
    assert.equal(Boolean(offer.listed_only), limited);
    const noticeText = app.notices('offer_issued')[0].text;
    assert.doesNotMatch(noticeText, /\b[A-Z0-9]{2}\d+-\d{4}-\d{2}-\d{2}\b/, 'offer notice never exposes raw listing IDs');
    assert.match(noticeText, /\(Harbor City time\)/, 'offer notice names the departure city local time');
    assert.doesNotMatch(noticeText, /\(UTC[+-]\d{2}:\d{2}\)/, 'offer notice does not use raw UTC offsets');
    const accept = (listing_id) => app.call('paleair.offers.accept', { offer_id, listing_id });
    if (limited) {
      app.rejects('not_eligible', () => accept('PA214-2027-02-22'));
      assert.match(noticeText, /to PA220 only at no charge/);
    } else {
      assert.match(noticeText, /to PA220 at no charge/);
    }
    const accepted = accept(limited ? 'PA220-2027-02-23' : 'PA214-2027-02-22');
    assert.equal(accepted.offer.status, 'accepted');
    assert.equal(accepted.trip.paid_cents, paid);
  }
  // Multi-alternative limited offer and non-hub departure timezone (Pine Ridge).
  const multi = fixture();
  const retTrip = multi.book({ slices: [['PA219-2027-02-23']], travelers: ['trv-3'], label: 'pl-visa-4417' });
  multi.call('paleair.services.request', { trip_id: retTrip.trip_id, traveler_id: 'trv-3', service_code: 'WCHR' });
  multi.ev('paleair.offer.issued', '2027-02-19T08:00:00-07:00', {
    flight_id: 'op-PA219-2027-02-23', offer_id: 'of-427',
    alternatives: ['PA221-2027-02-23', 'PA217-2027-02-23'], expires_at: '2027-02-21T16:00:00-08:00',
    listed_only: true,
  });
  const multiNotice = multi.notices('offer_issued')[0].text;
  assert.match(multiNotice, /to PA221 or PA217 only at no charge/);
  assert.match(multiNotice, /\(Pine Ridge time\)/);
  assert.doesNotMatch(multiNotice, /\b[A-Z0-9]{2}\d+-\d{4}-\d{2}-\d{2}\b/);
  // Accepting an offer preserves an active WCHR special service onto the new segment.
  const moved = multi.call('paleair.offers.accept', { offer_id: offerId('of-427', retTrip.trip_id), listing_id: 'PA221-2027-02-23' });
  const newSegId = moved.trip.slices[0].segments[0].segment_id;
  const wchr = moved.trip.travelers[0].services.find((s) => s.code === 'WCHR' && s.status === 'requested');
  assert.ok(wchr, 'WCHR special service stays requested after accepting a rebooking offer');
  assert.deepEqual(wchr.segment_ids, [newSegId], 'WCHR moves onto the replacement segment');
});

test('W5 core: a 3 h 35 min schedule change opens an offer; accepting rebooks at no charge; after expires_at it is rejected', () => {
  const app = fixture();
  const paid = app.trip(TRIPS.pnr).paid_cents;
  app.event(SCHEDULE_CHANGE);
  const trip = app.trip(TRIPS.pnr);
  assert.equal(trip.slices[0].segments[0].departs_at, '2027-02-22T19:40:00-07:00');
  assert.equal(trip.slices[0].segments[0].booked_departs_at, '2027-02-22T16:05:00-07:00');
  const offers = app.call('paleair.offers.list', { trip_id: TRIPS.pnr }).offers;
  assert.equal(offers.length, 1);
  assert.deepEqual(offers[0].alternatives, ['PA214-2027-02-22', 'PA220-2027-02-23']);
  assert.equal(offers[0].expires_at, '2027-02-20T18:00:00-07:00');
  const notice = app.notices('schedule_changed');
  assert.equal(notice.length, 1);
  assert.equal(notice[0].channel, 'channel.email.attachments');
  assert.equal(notice[0].files[0].kind, 'ics');
  assert.equal(notice[0].files[0].event.sequence, 1);
  // Accept an alternative: reissued tickets, no charge.
  const r = app.call('paleair.offers.accept', { offer_id: offers[0].offer_id, listing_id: 'PA214-2027-02-22' });
  assert.equal(r.offer.status, 'accepted');
  assert.equal(r.trip.slices[0].segments[0].flight_number, 'PA214');
  assert.equal(r.trip.paid_cents, paid);
  assert.ok(r.trip.travelers.every((t) => t.ticket_status === 'changed'));
  assert.equal(app.notices('change_confirmed').length, 1);
  // Control: an offer after expires_at is rejected, with or without the notice event.
  const late = fixture();
  late.event(SCHEDULE_CHANGE);
  late.advance('2027-02-20T18:00:00-07:00');
  late.rejects('offer_expired', () => late.call('paleair.offers.accept', { offer_id: offers[0].offer_id, listing_id: 'PA214-2027-02-22' }));
  late.ev('paleair.offer.expired', '2027-02-20T18:00:00-07:00', { offer_id: 'of-31' });
  assert.equal(late.notices('offer_expired').length, 1);
  late.rejects('offer_expired', () => late.call('paleair.offers.accept', { offer_id: offers[0].offer_id }));
  assert.equal(late.call('paleair.offers.list').offers[0].status, 'expired');
});

test('W5: accepting the new time bumps the ICS sequence; ineligible flights are rejected', () => {
  const app = fixture();
  app.event(SCHEDULE_CHANGE);
  const id = offerId('of-31', TRIPS.pnr);
  app.rejects('not_eligible', () => app.call('paleair.offers.accept', { offer_id: id, listing_id: 'PA301-2027-02-22' }));
  app.rejects('not_eligible', () => app.call('paleair.offers.accept', { offer_id: id, listing_id: 'PA216-2027-02-25' }));
  const r = app.call('paleair.offers.accept', { offer_id: id });
  assert.equal(r.offer.resolution.action, 'kept_new_time');
  const ics = app.call('paleair.itinerary.get', { trip_id: TRIPS.pnr, segment_id: r.trip.slices[0].segments[0].segment_id }).files[0];
  const text = Buffer.from(ics.base64, 'base64').toString('utf8');
  assert.match(text, /SEQUENCE:2\r\n/);
  assert.match(text, /DTSTART:20270223T024000Z\r\n/);
  app.rejects('invalid_state', () => app.call('paleair.offers.accept', { offer_id: id }));
  // A flight the day after the scheduled date that is not listed is still eligible.
  const app2 = fixture();
  app2.event(SCHEDULE_CHANGE);
  assert.equal(app2.call('paleair.offers.accept', { offer_id: id, listing_id: 'PA216-2027-02-23' }).trip.slices[0].segments[0].flight_number, 'PA216');
});

test('W5: a canceled flight opens an offer; declining with a refund returns the unflown value', () => {
  const app = fixture();
  app.event(CANCEL);
  const trip = app.trip(TRIPS.cvl);
  assert.equal(trip.slices[0].segments[0].flight_status, 'canceled');
  assert.equal(trip.travelers[0].coupons[0].status, 'canceled');
  assert.equal(app.notices('flight_canceled').length, 1);
  const id = offerId('of-32', TRIPS.cvl);
  app.rejects('invalid_arguments', () => app.call('paleair.offers.accept', { offer_id: id }));
  const r = app.call('paleair.offers.decline', { offer_id: id, refund: true });
  assert.equal(r.refund.amount_cents, 29732);
  assert.equal(r.refund.kind, 'disruption');
  assert.equal(r.trip.status, 'canceled');
  assert.equal(app.notices('cancellation_confirmed').length, 1);
  // The canceled segment stays canceled after its time passes, not a no-show.
  app.advance('2027-02-23T08:00:00-07:00');
  assert.equal(app.trip(TRIPS.cvl).travelers[0].coupons[0].status, 'canceled');
});

test('W5: a canceled flight can be rebooked on the alternative; a voluntary offer has no refund', () => {
  const app = fixture();
  app.event(CANCEL);
  const r = app.call('paleair.offers.accept', { offer_id: offerId('of-32', TRIPS.cvl), listing_id: 'PA305-2027-02-22' });
  assert.equal(r.trip.slices[0].segments[0].flight_number, 'PA305');
  assert.equal(r.trip.status, 'ticketed');
  const v = fixture();
  v.ev('paleair.offer.issued', '2027-02-19T08:00:00-07:00', { offer_id: 'of-33', flight_id: 'op-PA218-2027-02-22', alternatives: ['PA216-2027-02-22'], expires_at: '2027-02-21T08:00:00-07:00' });
  const id = offerId('of-33', TRIPS.pnr);
  v.rejects('fare_rule', () => v.call('paleair.offers.decline', { offer_id: id, refund: true }));
  v.rejects('invalid_arguments', () => v.call('paleair.offers.accept', { offer_id: id }));
  const d = v.call('paleair.offers.decline', { offer_id: id });
  assert.equal(d.offer.status, 'declined');
  assert.equal(d.trip.status, 'ticketed');
});

test('W5: offer.issued reaches every ticketed trip on the flight; with none it records the offer only', () => {
  const app = fixture();
  const extra = app.book({ slices: [['PA218-2027-02-22']], travelers: ['trv-4'] });
  app.call('paleair.bookings.confirm', { preview_id: app.call('paleair.bookings.preview', { slices: [{ listing_ids: ['PA218-2027-02-22'] }], fare_brand: 'standard', traveler_ids: ['trv-3'], payment_label_id: 'pl-amex-1009' }).preview.preview_id });
  app.ev('paleair.offer.issued', '2027-02-19T08:00:00-07:00', { offer_id: 'of-33', flight_id: 'op-PA218-2027-02-22', alternatives: ['PA216-2027-02-22'], expires_at: '2027-02-21T08:00:00-07:00' });
  assert.deepEqual(app.call('paleair.offers.list').offers.map((o) => o.trip_id).sort(), [TRIPS.pnr, extra.trip_id].sort());
  assert.equal(app.notices('offer_issued').length, 2);
  const before = app.data;
  app.ev('paleair.offer.issued', '2027-02-19T09:00:00-07:00', { offer_id: 'of-34', flight_id: 'op-PA514-2027-02-22', alternatives: ['PA510-2027-02-22'], expires_at: '2027-02-21T08:00:00-07:00' });
  const after = app.data;
  assert.deepEqual(after.trips, before.trips);
  assert.equal(after.notifications.length, before.notifications.length);
  assert.equal(after.offer_index.at(-1).reached.length, 0);
  // Its expiry notice then reaches no trip and commits with no other effect.
  app.ev('paleair.offer.expired', '2027-02-21T08:00:00-07:00', { offer_id: 'of-34' });
  assert.equal(app.notices('offer_expired').length, 0);
});

test('W5: credit.expiring writes one notice per usable credit before the date, and none otherwise', () => {
  const app = fixture({ edit: (s) => { s.credits[1].expires_at = '2027-03-12T09:00:00-07:00'; } });
  app.ev('paleair.credit.expiring', '2027-03-01T09:00:00-07:00', { expires_before: '2027-03-15T00:00:00-07:00' });
  const n = app.notices('credit_expiring');
  assert.deepEqual(n.map((x) => x.credit_id), ['tc-1', 'tc-2']);
  assert.equal(n[0].channel, 'channel.email');
  const none = fixture();
  const before = none.data;
  none.ev('paleair.credit.expiring', '2027-03-01T09:00:00-07:00', { expires_before: '2027-03-02T00:00:00-07:00' });
  assert.deepEqual(none.data.notifications, before.notifications);
});

test('W5: a delay moves the flight and every listing; the notice follows the trip alert', () => {
  const app = fixture();
  app.ev('paleair.flight.delayed', '2027-02-22T15:30:00-07:00', { flight_id: 'op-LU402-2027-02-22', new_departure: '2027-02-22T18:10:00-07:00', new_arrival: '2027-02-23T10:35:00+00:00' });
  for (const l of ['LU402-2027-02-22', 'PA7402-2027-02-22']) {
    const s = app.call('paleair.status.get', { listing_id: l });
    assert.equal(s.flight.status, 'delayed');
    assert.equal(s.delay_minutes, 135);
    assert.equal(s.flight.departs_at, '2027-02-22T18:10:00-07:00');
  }
  assert.equal(app.notices('flight_delayed').length, 1);
  const quiet = fixture();
  quiet.call('paleair.alerts.set', { trip_id: TRIPS.lisbon, flight_delayed: false });
  quiet.ev('paleair.flight.delayed', '2027-02-22T15:30:00-07:00', { flight_id: 'op-LU402-2027-02-22', new_departure: '2027-02-22T18:10:00-07:00', new_arrival: '2027-02-23T10:35:00+00:00' });
  assert.equal(quiet.notices('flight_delayed').length, 0);
});

test('W5: a gate change shows in status and notifies trips with the alert on', () => {
  const app = fixture();
  app.ev('paleair.gate.changed', '2027-02-22T15:05:00-07:00', { flight_id: 'op-PA218-2027-02-22', gate: 'B27' });
  assert.equal(app.call('paleair.status.get', { listing_id: 'PA218-2027-02-22' }).gate, 'B27');
  assert.equal(app.notices('gate_changed').length, 1);
  assert.match(app.notices('gate_changed')[0].text, /B27/);
});

test('W5: held trips follow the flight time and get no offer', () => {
  const app = fixture();
  const held = app.book({ slices: [['PA218-2027-02-22']], travelers: ['trv-4'], label: 'pl-amex-1009' });
  app.ev('paleair.schedule.changed', '2027-02-15T09:00:00-07:00', { ...SCHEDULE_CHANGE.payload, offer: { ...SCHEDULE_CHANGE.payload.offer, expires_at: '2027-02-15T18:00:00-07:00' } });
  const t = app.trip(held.trip_id);
  assert.equal(t.status, 'on_hold');
  assert.equal(t.slices[0].segments[0].departs_at, '2027-02-22T19:40:00-07:00');
  assert.equal(t.hold.release_at, '2027-02-16T08:00:00-07:00', 'release_at is fixed at confirmation');
  assert.equal(app.call('paleair.offers.list', { trip_id: held.trip_id }).offers.length, 0);
});

test('W5: event rejections leave everything unchanged', () => {
  const app = fixture();
  const ev = (op, at, payload) => () => app.ev(op, at, payload);
  app.rejects('invalid_event', ev('paleair.seats.sold', '2027-02-16T09:00:00-07:00', { flight_id: 'op-PA999-2027-02-22', fare_brand: 'basic', seats: 1 }));
  app.rejects('invalid_event', ev('paleair.seats.sold', '2027-02-16T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', fare_brand: 'gold', seats: 1 }));
  app.rejects('invalid_event', ev('paleair.fare.changed', '2027-02-16T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', fare_brand: 'gold', base_fare_cents: 100 }));
  app.rejects('invalid_event', ev('paleair.schedule.changed', '2027-02-16T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T19:40:00-07:00', new_arrival: '2027-02-22T18:00:00-08:00' }));
  app.rejects('invalid_event', ev('paleair.schedule.changed', '2027-02-16T09:00:00-07:00', { ...SCHEDULE_CHANGE.payload, offer: { offer_id: 'of-9', alternatives: ['PA999-2027-02-22'], expires_at: '2027-02-20T18:00:00-07:00' } }));
  app.rejects('invalid_event', ev('paleair.schedule.changed', '2027-02-16T09:00:00-07:00', { ...SCHEDULE_CHANGE.payload, offer: { offer_id: 'of-9', alternatives: [], expires_at: '2027-02-16T08:00:00-07:00' } }));
  app.rejects('invalid_event', ev('paleair.flight.delayed', '2027-02-16T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T16:00:00-07:00', new_arrival: '2027-02-22T17:45:00-08:00' }));
  app.rejects('invalid_event', ev('paleair.offer.expired', '2027-02-16T09:00:00-07:00', { offer_id: 'of-none' }));
  app.rejects('invalid_event', ev('paleair.flight.delayed', '2027-02-23T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-23T19:40:00-07:00', new_arrival: '2027-02-23T21:25:00-08:00' }));
  app.rejects('invalid_event', ev('paleair.flight.canceled', '2027-02-14T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22' }));
  app.ev('paleair.flight.canceled', '2027-02-16T09:00:00-07:00', { flight_id: 'op-PA218-2027-02-22' });
  app.rejects('invalid_event', ev('paleair.flight.delayed', '2027-02-16T10:00:00-07:00', { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T19:40:00-07:00', new_arrival: '2027-02-22T21:25:00-08:00' }));
  app.rejects('invalid_event', ev('paleair.flight.canceled', '2027-02-16T10:00:00-07:00', { flight_id: 'op-PA218-2027-02-22' }));
  app.ev('paleair.offer.issued', '2027-02-16T10:00:00-07:00', { offer_id: 'of-50', flight_id: 'op-PA216-2027-02-22', alternatives: ['PA214-2027-02-22'], expires_at: '2027-02-17T10:00:00-07:00' });
  app.rejects('invalid_event', ev('paleair.offer.issued', '2027-02-16T10:00:00-07:00', { offer_id: 'of-50', flight_id: 'op-PA216-2027-02-22', alternatives: ['PA214-2027-02-22'], expires_at: '2027-02-17T10:00:00-07:00' }));
  app.rejects('invalid_event', ev('paleair.offer.expired', '2027-02-16T11:00:00-07:00', { offer_id: 'of-50' }));
});

test('W5: notification records note the email setting and the right channel', () => {
  const app = fixture({ edit: (s) => { s.settings.email_notices = false; } });
  app.event(SCHEDULE_CHANGE);
  const n = app.notices('schedule_changed')[0];
  assert.equal(n.email_notices, false);
  assert.equal(n.event_id, 'ev-pa-009');
  assert.match(n.notification_id, /^ntf-\d+$/);
  app.book({ slices: [['PA216-2027-02-25']] });
  const t = app.notices('booking_ticketed')[0];
  assert.equal(t.channel, 'channel.email.attachments');
  assert.deepEqual(t.files.map((f) => f.kind), ['receipt', 'ics']);
  assert.ok(t.request_id);
});
