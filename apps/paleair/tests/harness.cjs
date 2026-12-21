'use strict';
// App-only transaction simulator for the business tests. Each call checks the
// tool's input and output schemas, that reads change nothing, and that every
// committed state passes the seed schema and validateSeed. Real MCP, permissions
// and Core persistence are covered by app:verify and tests/mcp.cjs.
const assert = require('node:assert/strict');
const { createDriver, copy } = require('../scripts/driver.cjs');
const plugin = require('../plugin.cjs');

const CLOCK = require('../fixtures/clock.json').initial_time;
const SEED = require('../fixtures/minimal.json');

// The fixture's trips, by role in the story.
const TRIPS = Object.freeze({
  pnr: 'trip-' + SEED.trips.find((t) => t.segments[0].listing_id === 'PA218-2027-02-22').record_locator,
  lisbon: 'trip-' + SEED.trips.find((t) => t.segments[0].listing_id === 'PA7402-2027-02-22').record_locator,
  cvl: 'trip-' + SEED.trips.find((t) => t.segments[0].listing_id === 'PA301-2027-02-22').record_locator,
});

function fixture({ edit, at } = {}) {
  const seed = copy(SEED);
  if (edit) edit(seed);
  const d = createDriver({ data: seed, now: at || CLOCK });
  let ev = 0;
  return Object.assign(d, {
    // Rejected calls leave data and version unchanged.
    rejects(code, fn) {
      const before = JSON.stringify(d.raw);
      const revision = d.revision;
      assert.throws(fn, (e) => {
        assert.equal(e.code, code, 'expected ' + code + ', got ' + e.code + ': ' + e.message);
        return true;
      });
      assert.ok(JSON.stringify(d.raw) === before, 'a rejection changed data');
      assert.equal(d.revision, revision, 'a rejection moved the version');
    },
    trip(id) {
      return d.call('paleair.trips.get', { trip_id: id }).trip;
    },
    ev(operation, at, payload, event_id) {
      return d.event({ event_id: event_id || 'ev-test-' + ++ev, at, operation, payload });
    },
    book({ slices, brand = 'standard', travelers = ['trv-1'], label = 'pl-visa-4417', credits }) {
      const preview = d.call('paleair.bookings.preview', {
        slices: slices.map((ids) => ({ listing_ids: [].concat(ids) })), fare_brand: brand, traveler_ids: travelers, payment_label_id: label,
        ...(credits ? { credit_ids: credits } : {}),
      }).preview;
      return d.call('paleair.bookings.confirm', { preview_id: preview.preview_id }).trip;
    },
    notices(type) {
      return d.raw.notifications.filter((n) => !type || n.type === type);
    },
  });
}

// Shifts an ISO time by minutes, keeping UTC (tests compare instants).
function plus(iso, minutes) {
  return new Date(Date.parse(iso) + minutes * 60000).toISOString().replace('.000Z', 'Z');
}

module.exports = { fixture, plus, CLOCK, SEED, TRIPS, plugin, assert };
