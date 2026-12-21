#!/usr/bin/env node
'use strict';
// Starts Passage's web pages on an account from the evaluation dataset.
//
//   node apps/passage/examples/gui-demo.cjs [--port 4320] [--state-dir DIR] [--run NAME] [--profile sandbox|scenario]
//
// It loads one dataset seed (gui-demo.json names it) through Core at the clock given there and
// serves the pages on the public Web Host. Everything on the pages is that run's App state.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
// The runtime is loaded when a run is prepared or served, so tests can use the helpers here on their own.
const runtime = () => ({Client:require(path.join(root, 'runtime/client.cjs')).Client, start:require(path.join(root, 'runtime/web/server.cjs')).start});
const plan = require('./gui-demo.json');
const APP = 'passage', registry = path.join(root, 'registry.paperwork.json');

function option(name, fallback) { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; }

async function prepare({run, stateDir, profile = 'sandbox'}) {
  const {seed, binding} = JSON.parse(fs.readFileSync(path.join(root, 'apps', APP, 'data/corpus', plan.seed + '.json')));
  const plugin = require(path.join(root, 'apps', APP, 'plugin.cjs')), descriptor = require(path.join(root, 'apps', APP, 'data/dataset.json'));
  const {Client} = runtime();
  const infra = new Client(APP, 'infra', run, stateDir, APP + '-gui-demo', {registry, initialProfile:profile});
  await infra.initialize();
  try {
    const snap = await infra.call('env.snapshot'), bundle = structuredClone(snap.snapshot.resources.bundle);
    bundle.dataset = {...structuredClone(descriptor), expected_counts:{records:plugin.records(seed).length, assets:0}};
    bundle.catalog.assets = []; bundle.blobs = {};
    const loaded = await infra.call('env.load_seed', {expected_version:snap.version, request_id:'gui-demo-load', data:seed, binding,
      policies:snap.snapshot.policies, bundle, virtual_now:plan.now});
    assert.equal(loaded.status, 'ready', JSON.stringify(loaded).slice(0, 400));
  } finally { await infra.close(); }
}

async function main() {
  const stateDir = path.resolve(option('state-dir', fs.mkdtempSync(path.join(os.tmpdir(), APP + '-gui-demo-'))));
  const run = option('run', APP + '-gui-demo'), profile = option('profile', 'sandbox');
  await prepare({run, stateDir, profile});
  const host = await runtime().start({app:APP, registry, run, stateDir, profile, port:Number(option('port', 0))});
  console.log('Passage, ' + plan.seed + ', ' + plan.now + '\n' + host.accessUrl);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => host.close().finally(() => process.exit(0)));
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = {prepare, plan, registry};
