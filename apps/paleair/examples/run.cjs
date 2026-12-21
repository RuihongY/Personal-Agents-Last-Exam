'use strict';
// Standalone example: apply the scenario event to the fixture and show what
// changed. Run with `npm run example` from this package.
const assert = require('node:assert/strict');
const { fixture, TRIPS } = require('../tests/harness.cjs');

const app = fixture();
const before = app.data;
const status = () => app.call('paleair.status.get', { listing_id: 'PA218-2027-02-22' });
const gateBefore = status().gate;
app.event(require('./scenario.json'));
const after = app.data;
assert.notDeepEqual(after, before);
assert.equal(status().gate, 'B27');
console.log(JSON.stringify({
  app: 'paleair',
  event: require('./scenario.json'),
  gate: { before: gateBefore, after: status().gate },
  flight_state: after.flight_state,
  notices: after.notifications.map((n) => ({ notification_id: n.notification_id, type: n.type, trip_id: n.trip_id, title: n.title })),
  trip: app.trip(TRIPS.pnr).slices[0].segments[0],
}, null, 2));
