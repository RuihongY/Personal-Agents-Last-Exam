'use strict';
// Package contracts: generated files match their generators, every declared
// tool and event has a handler, the Mail wire schemas are unmodified copies,
// and the evaluator's pure status function gives what reads give.
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, assert, plugin, TRIPS, SEED } = require('./harness.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

test('generated contracts and the fixture match their generators', () => {
  assert.deepEqual(require('../scripts/build-contracts.cjs').build({ check: true }), []);
  const text = JSON.stringify(require('../scripts/build-fixture.cjs').minimal(), null, 2) + '\n';
  assert.ok(text === fs.readFileSync(path.join(ROOT, 'fixtures/minimal.json'), 'utf8'), 'fixtures/minimal.json is stale: run node scripts/build-fixture.cjs');
});

test('examples/task-data holds byte copies of the fixture seed, binding and policies', () => {
  assert.deepEqual(require('../scripts/build-fixture.cjs').copyTaskData(true), [], 'run node scripts/build-fixture.cjs');
  const dataset = read('contribution/dataset.json');
  assert.equal(dataset.expected_counts.records, plugin.records(read('examples/task-data/seed.json')).length);
});

test('every tool and event has one handler, and the contribution lists them', () => {
  const tools = read('tools.json').map((t) => t.name);
  assert.equal(tools.length, 33);
  assert.deepEqual(Object.keys(plugin.TOOLS).sort(), [...tools].sort());
  const app = read('app.json');
  assert.deepEqual([...app.event_types].sort(), [...plugin.OPERATIONS].sort());
  const c = read('contribution/contribution.json');
  assert.deepEqual(c.interfaces[0].operations.map((o) => o.name), tools);
  assert.deepEqual(c.events.accepts.map((e) => e.type), app.event_types);
  for (const t of read('tools.json')) {
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
    if (!t.read_only) assert.ok(['request_id', 'expected_version'].every((k) => t.inputSchema.required.includes(k)), t.name);
  }
  const policies = read('fixtures/policies.json');
  assert.ok(policies.scenario.allow.every((n) => tools.includes(n) && read('tools.json').find((t) => t.name === n).read_only));
  assert.deepEqual([...policies.sandbox.allow].sort(), [...tools].sort());
});

test('the Mail wire schemas are unmodified copies when Mail is present', (t) => {
  const mail = path.resolve(ROOT, '../../examples/apps/mail/schemas');
  if (!fs.existsSync(mail)) return t.skip('Mail package not present');
  for (const f of ['router-message.schema.json', 'router-attachments.schema.json']) {
    assert.ok(fs.readFileSync(path.join(mail, f)).equals(fs.readFileSync(path.join(ROOT, 'schemas', f))), f);
  }
});

test('the verifier cases in tests/cases.json run against the fixture', () => {
  const cases = read('tests/cases.json');
  const app = fixture();
  assert.equal(app.call(cases.read.name, cases.read.args).status, 'ok');
  const r = app.call(cases.write.name, cases.write.args);
  assert.equal(r.status, 'committed');
  assert.equal(app.revision, 1);
});

test('the exported status function gives evaluators what reads give', () => {
  const app = fixture();
  const held = app.book({ slices: [['PA216-2027-02-23']], travelers: ['trv-4'], label: 'pl-mc-2210' });
  for (const at of ['2027-02-15T09:29:00-07:00', '2027-02-15T09:30:00-07:00', '2027-02-23T20:00:00-07:00']) {
    app.advance(at);
    const snapshot = app.data;
    for (const id of [held.trip_id, TRIPS.pnr]) {
      const trip = snapshot.trips.find((x) => x.trip_id === id);
      const d = plugin.derive.deriveTrip(snapshot, trip, Date.parse(at));
      assert.equal(d.status, app.trip(id).status, id + ' at ' + at);
    }
  }
});

test('seed validation rejects inconsistent records', () => {
  const app = fixture();
  const bad = (fn, pattern) => {
    const s = structuredClone(SEED);
    fn(s);
    assert.throws(() => plugin.validateSeed({ app_id: 'paleair', binding: require('../fixtures/binding.json') }, s), pattern);
  };
  bad((s) => { s.account_id = 'unbound-account'; }, /binding/);
  bad((s) => { s.network.carriers[1].home = true; }, /home carrier/);
  bad((s) => { s.network.airports[0].timezone = 'Mars/Base'; }, /time zone/);
  bad((s) => { s.schedule.patterns[1].listings = ['PA214']; }, /two operating flights/);
  bad((s) => { s.payment_labels[0].bank.hold_hours = 4; }, /verify/);
  bad((s) => { s.trips[0].trip_id = 'trip-OTHER1'; }, /record locator/);
  bad((s) => { s.counters.segment = 1; }, /counters/);
  bad((s) => { s.schedule.patterns[0].aircraft = 'Boeing 999'; }, /aircraft/);
  assert.ok(app);
});

test('diagnostics cannot change business results', () => {
  const run = (log) => {
    const ctx = { app_id: 'paleair', role: 'agent', virtual_now: require('../fixtures/clock.json').initial_time, binding: require('../fixtures/binding.json') };
    if (log) ctx.log = () => { throw new Error('logging failed'); };
    return plugin.handleTool(ctx, structuredClone(SEED), 'paleair.trips.list', {}).result;
  };
  assert.deepEqual(run(true), run(false));
});
