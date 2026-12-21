'use strict';
// Infra side of the GUI evidence runs (apps/<app>/evidence/README.md). The Web Host connects as the
// Agent, so between page actions a reviewer applies the scheduled events and clock moves here, on the
// same run and state directory as the page, then presses Refresh in the page.
//
//   node examples/workflows/trip-paperwork/gui-evidence.cjs <app> <run> <state-dir> '<json steps>'
//
// Steps, applied in order:
//   {"advance": "<ISO time>"}                 env.advance_time
//   {"event": {event_id, at, operation, payload}}  env.apply_event
//   {"fresh_passage": true}                   Passage only: load the fixture without req-0142 and its notice
//   {"agent": "<tool>", "args": {...}}        one Agent tool call (used for visaslot.file.submit, registered over MCP)
//   {"snapshot": true}                        print the App's state
// It prints every receipt. The registry is registry.paperwork.json.
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const registry = path.join(root, 'registry.paperwork.json');
const [app, run, stateDir, stepsJson] = process.argv.slice(2);
if (!app || !run || !stateDir || !stepsJson) {
  console.error("Usage: gui-evidence.cjs <app> <run> <state-dir> '<json steps>'");
  process.exit(2);
}
let n = Date.now();
(async () => {
  const infra = new Client(app, 'infra', run, path.resolve(stateDir), 'gui-evidence-infra', {registry, initialProfile: 'sandbox'});
  await infra.initialize();
  const version = async () => (await infra.call('env.snapshot')).version;
  const out = [];
  try {
    for (const s of JSON.parse(stepsJson)) {
      if (s.advance) out.push(await infra.call('env.advance_time', {expected_version: await version(), virtual_now: s.advance, request_id: 'gui-clock-' + (++n)}));
      else if (s.event) out.push(await infra.call('env.apply_event', {expected_version: await version(), event: s.event}));
      else if (s.fresh_passage) {
        const snap = await infra.call('env.snapshot'), data = structuredClone(snap.snapshot.data), bundle = structuredClone(snap.snapshot.resources.bundle);
        data.requests = data.requests.filter(r => r.id !== 'req-0142');
        data.notices = data.notices.filter(x => x.id !== 'notice-3');
        bundle.dataset.expected_counts.records = require(path.join(root, 'apps/passage/plugin.cjs')).records(data).length;
        out.push(await infra.call('env.load_seed', {expected_version: snap.version, request_id: 'gui-load-' + (++n), data,
          binding: snap.snapshot.binding, policies: snap.snapshot.policies, bundle}));
      } else if (s.agent) {
        const agent = new Client(app, 'agent', run, path.resolve(stateDir), 'gui-evidence-agent', {registry});
        await agent.initialize();
        try { out.push(await agent.call(s.agent, {...s.args, expected_version: await version(), request_id: 'gui-agent-' + (++n)})); }
        finally { await agent.close(); }
      } else if (s.snapshot) out.push((await infra.call('env.snapshot')).snapshot.data);
      else throw new Error('Unknown step ' + JSON.stringify(s));
    }
  } finally { await infra.close(); }
  console.log(JSON.stringify(out, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
