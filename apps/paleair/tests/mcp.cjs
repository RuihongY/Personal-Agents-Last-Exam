#!/usr/bin/env node
'use strict';
// PaleAir over real MCP: Infra moves the clock with env.advance_time across each
// time boundary, and the Agent sees the outcome through PaleAir's tools. Needs
// the repository's runtime/, so app:verify does not run it. From the root:
//
//   node apps/paleair/tests/mcp.cjs [--output .artifacts/paleair-mcp.json]
//
// First Infra validates and loads data/ and examples/task-data, and the Agent
// searches for the flight it then books. Then the boundaries: the bank's
// approval of a held booking (90 minutes), the 24-hour free cancellation, a
// rebooking offer's expiry, the check-in window opening 24 hours before
// departure, and departure itself. Also: the Agent cannot use
// Infra operations, rejected calls change nothing, stale versions are refused,
// the clock and events cannot go backwards.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const APP = path.resolve(__dirname, '..');
const REPO = path.resolve(APP, '../..');
const { Client } = require(path.join(REPO, 'runtime/client.cjs'));
const { prepare } = require(path.join(REPO, 'runtime/prepare.cjs'));
const plugin = require('../plugin.cjs');

const SEED = require('../fixtures/minimal.json');
const PNR = 'trip-' + SEED.trips.find((t) => t.segments[0].listing_id === 'PA218-2027-02-22').record_locator;

async function run() {
  const prepared = prepare(APP);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paleair-mcp-'));
  const runId = 'paleair-mcp-' + crypto.randomUUID().slice(0, 8);
  const clients = [];
  const checks = [];
  const check = (what, ok, detail) => {
    assert.ok(ok, what + (detail ? ': ' + JSON.stringify(detail) : ''));
    checks.push(what);
  };
  let rid = 0;
  try {
    const infra = new Client('paleair', 'infra', runId, dir, 'paleair-mcp-infra', { registry: prepared.registry });
    clients.push(infra);
    await infra.initialize();

    // Task data: the 2025-2026 dataset and examples/task-data validate and load
    // through Infra. The task data goes last, so env.reset restores the fixture.
    const json = (rel) => JSON.parse(fs.readFileSync(path.join(APP, rel), 'utf8'));
    // data/ has no binding or policies of its own; both loads use the task data's.
    const load = async (seed, dataset, catalog, clock, rid) => {
      const files = {
        data: json(seed),
        bundle: { dataset: json(dataset), catalog: json(catalog), blobs: {} },
        binding: json('examples/task-data/binding.json'),
        policies: json('examples/task-data/policies.json'),
      };
      const valid = await infra.call('env.validate_bundle', files);
      const loaded = await infra.call('env.load_seed', { ...files, virtual_now: json(clock).initial_time, expected_version: (await infra.call('env.snapshot')).version, request_id: rid });
      return { valid, loaded };
    };
    const history = await load('data/seed.json', 'data/dataset.json', 'data/catalog.json', 'data/clock.json', 'load-dataset');
    const trips = json('data/dataset.json').expected_counts.records;
    check('The 2025-2026 dataset in data/ passes env.validate_bundle and loads with env.load_seed (' + trips + ' trips)', history.valid.status === 'ok' && history.loaded.status === 'ready' && history.loaded.quality.counts.records === trips, { valid: history.valid.status, loaded: history.loaded.status, records: history.loaded.quality?.counts?.records });
    const taskData = await load('examples/task-data/seed.json', 'contribution/dataset.json', 'contribution/assets.catalog.json', 'fixtures/clock.json', 'load-task-data');
    check('examples/task-data passes env.validate_bundle', taskData.valid.status === 'ok', taskData.valid);
    check('examples/task-data loads with env.load_seed', taskData.loaded.status === 'ready' && taskData.loaded.quality.counts.records === 8, taskData.loaded);

    let snap = await infra.call('env.snapshot');
    await infra.call('env.reset', { expected_version: snap.version, profile: 'sandbox' });
    const agent = new Client('paleair', 'agent', runId, dir, 'paleair-mcp-agent', { registry: prepared.registry });
    clients.push(agent);
    await agent.initialize();

    const version = async () => (await infra.call('env.snapshot')).version;
    const advance = async (at) => {
      const r = await infra.call('env.advance_time', { virtual_now: at, expected_version: await version(), request_id: 'clock-' + ++rid });
      assert.equal(r.status, 'committed', JSON.stringify(r));
      return r;
    };
    const write = async (name, args) => agent.call(name, { ...args, expected_version: await version(), request_id: 'w-' + ++rid });
    const trip = async (id) => (await agent.call('paleair.trips.get', { trip_id: id })).trip;

    // Discovery: the Agent sees the 33 business tools and no Infra operation.
    const tools = (await agent.request('tools/list')).result.tools.map((t) => t.name);
    check('Agent discovers 33 PaleAir tools and no env.* operation', tools.length === 33 && !tools.some((n) => n.startsWith('env.')), tools.length);
    const denied = await agent.call('env.advance_time', { virtual_now: '2027-02-16T08:00:00-07:00', expected_version: await version(), request_id: 'agent-clock' });
    check('Agent cannot move the clock (permission_denied)', denied.status === 'permission_denied', denied);

    // Search: the Agent finds the flight it books, and fares.get and the preview quote the price the search showed.
    const found = await agent.call('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-23' });
    const option = found.outbound.options.find((o) => o.flights.length === 1 && o.flights[0].flight_number === 'PA216');
    const listed = option && option.fares.find((f) => f.fare_brand === 'standard');
    check('flights.search from HBC to PNR on 2027-02-23 lists PA216 with a Standard fare', found.status === 'ok' && listed && listed.available, found.status);
    const listing = option.flights[0].listing_id;
    const fare = (await agent.call('paleair.fares.get', { listing_id: listing })).fares.find((f) => f.fare_brand === 'standard');

    // Bank approval: the hold reads on_hold until approve_at and ticketed from it; nothing is written by the clock.
    const preview = await write('paleair.bookings.preview', { slices: [{ listing_ids: [listing] }], fare_brand: 'standard', traveler_ids: ['trv-4'], payment_label_id: 'pl-mc-2210' });
    check('fares.get and bookings.preview quote the price the search showed', fare.total_cents === listed.total_cents && preview.preview.total_cents === listed.total_cents, { search: listed.total_cents, fare: fare.total_cents, preview: preview.preview.total_cents });
    const held = (await write('paleair.bookings.confirm', { preview_id: preview.preview.preview_id })).trip;
    check('A Mastercard booking is on hold, nothing charged', held.status === 'on_hold' && held.paid_cents === 0, held.status);
    await advance('2027-02-15T09:29:59-07:00');
    check('At 89:59 minutes the hold still reads on_hold', (await trip(held.trip_id)).status === 'on_hold');
    const before = await infra.call('env.snapshot');
    await advance('2027-02-15T09:30:00-07:00');
    const approved = await trip(held.trip_id);
    check('At 90 minutes the bank approval reads ticketed with its charge', approved.status === 'ticketed' && approved.paid_cents > 0, approved.status);
    const raw = await infra.call('env.snapshot');
    const stored = raw.snapshot.data.trips.find((t) => t.trip_id === held.trip_id);
    check('env.advance_time wrote no business record (raw trip unchanged, hold kept)', JSON.stringify(raw.snapshot.data) === JSON.stringify(before.snapshot.data) && stored.charges.length === 0 && stored.hold);
    check('The exported derive function gives graders the read status from the raw snapshot', plugin.derive.deriveTrip(raw.snapshot.data, stored, Date.parse(raw.snapshot.virtual_now)).status === 'ticketed');
    const late = await infra.call('env.apply_event', { event: { event_id: 'late-verify', at: '2027-02-15T09:00:00-07:00', operation: 'paleair.payment.verified', payload: { payment_label_id: 'pl-mc-2210', flight_id: 'op-PA216-2027-02-23' } }, expected_version: await version() });
    check('An event dated before the App clock is rejected', late.status === 'invalid_event', late);

    // Stale version and business rejection: nothing changes.
    const v0 = await version();
    const stale = await agent.call('paleair.alerts.set', { trip_id: PNR, flight_delayed: false, expected_version: { epoch: v0.epoch, revision: v0.revision - 1 }, request_id: 'stale' });
    check('A stale expected_version is refused', stale.status !== 'committed' && stale.applied === false, stale);
    const missing = await write('paleair.cancel.confirm', { preview_id: 'pv-does-not-exist' });
    check('A rejected business call changes neither data nor version', missing.status === 'not_found' && JSON.stringify(await version()) === JSON.stringify(v0), missing);

    // 24-hour free cancellation for a Visa booking made at 09:30.
    const p2 = await write('paleair.bookings.preview', { slices: [{ listing_ids: ['PA214-2027-02-24'] }], fare_brand: 'standard', traveler_ids: ['trv-4'], payment_label_id: 'pl-visa-4417' });
    const visa = (await write('paleair.bookings.confirm', { preview_id: p2.preview.preview_id })).trip;
    await advance('2027-02-16T09:29:59-07:00');
    const inside = (await write('paleair.cancel.preview', { trip_id: visa.trip_id })).preview;
    check('One second before 24 hours the cancellation is free and refunds the card', inside.mode === 'free_24h' && inside.refund_cents === visa.paid_cents, inside.mode);
    await advance('2027-02-16T09:30:00-07:00');
    const outside = (await write('paleair.cancel.preview', { trip_id: visa.trip_id })).preview;
    check('At 24 hours the Standard fare rule applies instead', outside.mode !== 'free_24h', outside.mode);

    // A rebooking offer is open until expires_at and expired from it.
    const ev = await infra.call('env.apply_event', { event: { event_id: 'sched-1', at: '2027-02-16T10:00:00-07:00', operation: 'paleair.schedule.changed', payload: { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T19:40:00-07:00', new_arrival: '2027-02-22T21:25:00-08:00', offer: { offer_id: 'of-mcp', alternatives: ['PA214-2027-02-22'], expires_at: '2027-02-17T18:00:00-07:00' } } }, expected_version: await version() });
    check('Infra applies a schedule change with an offer', ev.status === 'committed', ev);
    await advance('2027-02-17T17:59:59-07:00');
    const open = (await agent.call('paleair.offers.list', { trip_id: PNR })).offers[0];
    check('One second before expires_at the offer is open', open.status === 'open', open.status);
    await advance('2027-02-17T18:00:00-07:00');
    const expired = await write('paleair.offers.accept', { offer_id: open.offer_id, listing_id: 'PA214-2027-02-22' });
    check('At expires_at accepting the offer is rejected', expired.status === 'offer_expired', expired.status);

    // Check-in opens 24 hours before the (new) 19:40 departure; the segment reads flown or no_show after it.
    await advance('2027-02-21T19:39:59-07:00');
    const early = await write('paleair.checkin.complete', { trip_id: PNR, slice_index: 0 });
    check('One second before the window opens check-in is rejected', early.status === 'outside_checkin_window', early.status);
    await advance('2027-02-21T19:40:00-07:00');
    const ok = await write('paleair.checkin.complete', { trip_id: PNR, slice_index: 0, traveler_ids: ['trv-1'] });
    check('At 24 hours before departure check-in commits', ok.status === 'committed' && ok.checked_in.length === 1, ok.status);
    await advance('2027-02-22T19:39:59-07:00');
    check('One second before departure the coupons read booked', (await trip(PNR)).travelers.every((t) => t.coupons[0].status === 'booked'));
    await advance('2027-02-22T19:40:00-07:00');
    check('At departure the checked-in traveler reads flown and the other no_show', JSON.stringify((await trip(PNR)).travelers.map((t) => t.coupons[0].status)) === '["flown","no_show"]');
    const back = await infra.call('env.advance_time', { virtual_now: '2027-02-22T19:00:00-07:00', expected_version: await version(), request_id: 'clock-back' });
    check('The clock cannot move backwards', back.status === 'invalid_time', back);

    snap = await infra.call('env.snapshot');
    return { passed: true, app: 'paleair ' + require('../app.json').version, run: runId, final_clock: snap.snapshot.virtual_now, version: snap.version, checks };
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()));
    fs.rmSync(dir, { recursive: true, force: true });
    prepared.cleanup();
  }
}

module.exports = { run };

if (require.main === module) {
  const at = process.argv.indexOf('--output');
  run().then((report) => {
    const text = JSON.stringify(report, null, 2) + '\n';
    if (at > 0) {
      fs.mkdirSync(path.dirname(path.resolve(process.argv[at + 1])), { recursive: true });
      fs.writeFileSync(path.resolve(process.argv[at + 1]), text);
    }
    console.log(text + 'PASS: ' + report.checks.length + ' PaleAir real MCP checks.');
  }).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
