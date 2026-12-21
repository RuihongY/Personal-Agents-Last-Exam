#!/usr/bin/env node
'use strict';
// Starts ConfDesk's web pages on an account from the evaluation dataset.
//
//   node apps/confdesk/examples/gui-demo.cjs [--when before|after] [--port 4319] [--state-dir DIR] [--run NAME] [--profile sandbox|scenario]
//
// It loads one dataset seed (gui-demo.json names it) through Core and serves the pages on the
// public Web Host. `--when after` (the default) is the delivered seed. `--when before` is the same
// account a few minutes before the author registered: the registration, payment, letter, notices
// and events recorded later are left out, so the registration steps can be walked on the page.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
// The runtime is loaded when a run is prepared or served, so tests can use the helpers here on their own.
const runtime = () => ({Client:require(path.join(root, 'runtime/client.cjs')).Client, start:require(path.join(root, 'runtime/web/server.cjs')).start});
const plan = require('./gui-demo.json');
const APP = 'confdesk', registry = path.join(root, 'registry.paperwork.json');
const ms = Date.parse;

function option(name, fallback) { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; }

// The seed as it was just before `now`: every dated record from `now` on is removed.
function before(seed, now) {
  const s = structuredClone(seed), earlier = at => ms(at) < ms(now);
  if (s.registration && !earlier(s.registration.completed_at)) {
    s.registration = null;
    s.paper.registration_id = null; s.paper.status = 'awaiting_registration'; s.paper.removed_at = null;
  }
  s.paper.history = s.paper.history.filter(e => earlier(e.at)); s.paper.updated_at = s.paper.history.at(-1).at;
  s.payments = s.payments.filter(x => earlier(x.at));
  s.letters = s.letters.filter(x => earlier(x.issued_at));
  s.correction_requests = s.correction_requests.filter(x => earlier(x.at));
  s.notices = s.notices.filter(x => earlier(x.created_at));
  s.events = s.events.filter(x => earlier(x.at));
  const w = s.conference.window;
  if (w.opened_at && !earlier(w.opened_at)) w.opened_at = null;
  if (w.closed_at && !earlier(w.closed_at)) w.closed_at = null;
  return s;
}

async function prepare({run, stateDir, when = 'after', profile = 'sandbox'}) {
  const file = JSON.parse(fs.readFileSync(path.join(root, 'apps', APP, 'data/corpus', plan.seed + '.json')));
  const now = plan[when].now, seed = when === 'before' ? before(file.seed, now) : file.seed;
  const binding = structuredClone(file.binding);
  // The binding lists the account's records; the ones left out are not bound either.
  if (when === 'before' && binding.objects && binding.objects[APP]) {
    const text = JSON.stringify(seed);
    binding.objects[APP] = binding.objects[APP].filter(id => text.includes('"' + id + '"'));
  }
  const plugin = require(path.join(root, 'apps', APP, 'plugin.cjs')), descriptor = require(path.join(root, 'apps', APP, 'data/dataset.json'));
  const {Client} = runtime();
  const infra = new Client(APP, 'infra', run, stateDir, APP + '-gui-demo', {registry, initialProfile:profile});
  await infra.initialize();
  try {
    const snap = await infra.call('env.snapshot'), bundle = structuredClone(snap.snapshot.resources.bundle);
    bundle.dataset = {...structuredClone(descriptor), expected_counts:{records:plugin.records(seed).length, assets:0}};
    bundle.catalog.assets = []; bundle.blobs = {};
    const loaded = await infra.call('env.load_seed', {expected_version:snap.version, request_id:'gui-demo-load', data:seed, binding,
      policies:snap.snapshot.policies, bundle, virtual_now:now});
    assert.equal(loaded.status, 'ready', JSON.stringify(loaded).slice(0, 600));
  } finally { await infra.close(); }
  return {now, seed};
}

async function main() {
  const stateDir = path.resolve(option('state-dir', fs.mkdtempSync(path.join(os.tmpdir(), APP + '-gui-demo-'))));
  const run = option('run', APP + '-gui-demo'), profile = option('profile', 'sandbox'), when = option('when', 'after');
  const {now} = await prepare({run, stateDir, when, profile});
  const host = await runtime().start({app:APP, registry, run, stateDir, profile, port:Number(option('port', 0))});
  console.log('ConfDesk, ' + plan.seed + ' (' + when + '), ' + now + '\n' + host.accessUrl);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => host.close().finally(() => process.exit(0)));
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = {prepare, plan, registry, before};
