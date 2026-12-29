#!/usr/bin/env node
'use strict';
// Starts Notify's web pages on a phone from the evaluation dataset.
//
//   node apps/notify/examples/gui-demo.cjs [--port 4317] [--state-dir DIR] [--run NAME] [--profile sandbox|scenario]
//
// It loads one dataset seed (gui-demo.json names the account) through Core, sets the coming
// week's reminders with the Agent's own MCP tools, plays one night as Infra events (two pushes
// that arrive, one during Sleep, and a reminder that fires), stops the clock on Monday morning
// and serves the pages on the public Web Host. Everything on the pages is that run's App state.
// Started again on the same run, it prepares the phone afresh: what was changed on the pages is gone.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const {start} = require(path.join(root, 'runtime/web/server.cjs'));
const plan = require('./gui-demo.json');

function option(name, fallback) { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; }

async function prepare({run, stateDir, registry, profile = 'sandbox'}) {
  const {seed, binding} = JSON.parse(fs.readFileSync(path.join(root, 'apps/notify/data/corpus', plan.account + '.json')));
  const plugin = require(path.join(root, 'apps/notify/plugin.cjs')), descriptor = require(path.join(root, 'apps/notify/data/dataset.json'));
  const infra = new Client('notify', 'infra', run, stateDir, 'notify-gui-demo', {registry, initialProfile:'sandbox'});
  const agent = new Client('notify', 'agent', run, stateDir, 'notify-gui-demo-agent', {registry});
  await infra.initialize();
  try {
    // A run that was prepared before still holds its receipts, its changes and perhaps another profile, so the
    // preparation always starts from a reset and the same command can be repeated with the same --state-dir and --run.
    const found = await infra.call('env.snapshot'), cleared = await infra.call('env.reset', {expected_version:found.version, profile:'sandbox'});
    assert.equal(cleared.status, 'ready', JSON.stringify(cleared).slice(0, 400));
    const snap = await infra.call('env.snapshot'), bundle = structuredClone(snap.snapshot.resources.bundle);
    bundle.dataset = {...structuredClone(descriptor), expected_counts:{records:plugin.records(seed).length, assets:0}};
    bundle.catalog.assets = []; bundle.blobs = {};
    const loaded = await infra.call('env.load_seed', {expected_version:snap.version, request_id:'gui-demo-load', data:seed, binding,
      policies:snap.snapshot.policies, bundle, virtual_now:plan.load_at});
    assert.equal(loaded.status, 'ready', JSON.stringify(loaded).slice(0, 400));
    await agent.initialize();
    const ids = {};
    for (const [i, r] of plan.reminders.entries()) {
      const version = (await agent.call('notify.focus.get', {})).version;
      const args = {title:r.title, ...(r.body ? {body:r.body} : {}), actionable:Boolean(r.actionable),
        ...(r.fire_at ? {fire_at:r.fire_at} : {calendar_account_id:plan.calendar_account_id, calendar_event_id:r.calendar_event_id, event_start:r.event_start, minutes_before:r.minutes_before})};
      const out = await agent.call('notify.reminder.create', {...args, expected_version:version, request_id:'gui-demo-reminder-' + i});
      assert.equal(out.status, 'committed', r.title + ': ' + JSON.stringify(out));
      ids[r.title] = out.id;
    }
    const version = async () => (await infra.call('env.snapshot')).version;
    const clock = async (to, id) => assert.equal((await infra.call('env.advance_time', {expected_version:await version(), virtual_now:to, request_id:id})).status, 'committed');
    for (const [i, step] of plan.night.entries()) {
      await clock(step.at, 'gui-demo-clock-' + i);
      const p = step.push;
      const event = p ? {event_id:'gui-demo-push-' + i, at:step.at, operation:'notify.receive', payload:{recipient_account_id:plan.account, message:{
        specversion:'1.0', id:'msg-gui-demo-' + i, source:'urn:pale:app:' + p.app + ':account:' + p.account, type:'org.pale.notify.push.v1', time:step.at,
        datacontenttype:'application/json', dataschema:'urn:pale:push-payload:1',
        data:{channel:'channel.push', recipient:{kind:'app_account_ref', app_id:'notify', id:plan.account},
          source_object:{app_id:p.app, account_id:p.account, object_type:p.type, object_id:p.object},
          content:{title:p.title, body:p.body, actionable:p.actionable, deep_link:'pale://' + p.app + '/' + p.type + '/' + p.object}, extensions:[]}}}} :
        {event_id:'gui-demo-fire-' + i, at:step.at, operation:'notify.reminder.fire', payload:{reminder_id:ids[step.fire]}};
      const receipt = await infra.call('env.apply_event', {expected_version:await version(), event});
      assert.equal(receipt.status, 'committed', JSON.stringify(receipt).slice(0, 400));
    }
    await clock(plan.now, 'gui-demo-clock-now');
    // The phone is prepared under sandbox, because the reminders above are set with the Agent's write tools. For
    // another profile the prepared phone becomes the run's starting state under that profile: Core changes a
    // profile only with a reset, so the reset is followed by loading the phone as it stands now.
    if (profile !== 'sandbox') {
      const made = await infra.call('env.snapshot'), data = made.snapshot.data, bundle = structuredClone(made.snapshot.resources.bundle);
      bundle.dataset.expected_counts = {records:plugin.records(data).length, assets:0};
      const reset = await infra.call('env.reset', {expected_version:made.version, profile});
      assert.equal(reset.status, 'ready', JSON.stringify(reset).slice(0, 400));
      const again = await infra.call('env.load_seed', {expected_version:await version(), request_id:'gui-demo-profile', data, binding,
        policies:made.snapshot.policies, bundle, virtual_now:plan.now});
      assert.equal(again.status, 'ready', JSON.stringify(again).slice(0, 400));
    }
  } finally { await agent.close().catch(() => {}); await infra.close(); }
}

async function main() {
  const registry = path.join(root, 'registry.notify.json');
  const stateDir = path.resolve(option('state-dir', fs.mkdtempSync(path.join(os.tmpdir(), 'notify-gui-demo-'))));
  const run = option('run', 'notify-gui-demo'), profile = option('profile', 'sandbox');
  if (!['sandbox', 'scenario'].includes(profile)) throw Error('--profile is sandbox or scenario');
  await prepare({run, stateDir, registry, profile});
  const host = await start({app:'notify', registry, run, stateDir, profile, port:Number(option('port', 0))});
  console.log('Notify, ' + plan.account + ', ' + plan.now + '\n' + host.accessUrl);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => host.close().finally(() => process.exit(0)));
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = {prepare, plan};
