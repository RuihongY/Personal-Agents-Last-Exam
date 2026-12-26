#!/usr/bin/env node
'use strict';
// Writes every generated file of this LifePack package from its sources:
//   workspace.cjs   Mail, Calendar, Files, Notes and Contacts records and the later mail
//   data.cjs        PaleAir (#69), ConfDesk, VisaSlot and Passage (#192) records and the dated facts of the world
//   ../tasks/visa-bound-conference-trip/environment/roomline/   the Roomline hotels (task-owned App)
//   ../tasks/visa-bound-conference-trip/context/user/user-model.cjs   sessions and Mingyu's rules
//   world-rules.cjs what happens around the agent; joined with the user model into context/world.cjs
//
//   node lifepacks/visa-bound-conference-trip/authoring/build.cjs --root <checkout> [--check]
//
// --root is a checkout whose apps.registry.json lists every App below: the workspace Apps, Notify (#191), PaleAir
// (#69), the trip-paperwork Apps (#192) and a copy of this task's Roomline under apps/roomline. Each App's policies
// and object IDs come from its own package there, so bindings and policies follow the App contracts.
// --check fails on drift, including files left over in generated folders.
const fs = require('node:fs');
const path = require('node:path');
const workspace = require('./workspace.cjs');
const data = require('./data.cjs');
const {phoneHistory} = require('./history-phone.cjs');

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const PKG = path.resolve(__dirname, '..');
const TASK_ID = 'visa-bound-conference-trip';
const TASK = path.join(PKG, 'tasks', TASK_ID);
const ROOMLINE = path.join(TASK, 'environment/roomline');
const user = require(path.join(TASK, 'context/user/user-model.cjs'));
const T0 = user.T0;
const REGISTRY = 'apps.registry.json';

// Every App instance in the workspace: environment/workspace/<dir>. The agent has a connection to each.
const INSTANCES = [
  {dir:'mail', app_id:'mail'}, {dir:'calendar', app_id:'calendar'}, {dir:'files', app_id:'files'}, {dir:'notes', app_id:'notes'},
  {dir:'contacts', app_id:'contacts'}, {dir:'notify', app_id:'notify'},
  {dir:'roomline', app_id:'roomline', package:'environment/roomline'},
  {dir:'paleair', app_id:'paleair'}, {dir:'confdesk', app_id:'confdesk'}, {dir:'visaslot', app_id:'visaslot'}, {dir:'passage', app_id:'passage'}
];
const LABEL = {mail:'Mail', calendar:'Calendar', files:'Files', notes:'Notes', contacts:'Contacts', notify:'Notify (phone reminders)', roomline:'Roomline (hotels)',
  paleair:'PaleAir (flights)', confdesk:'ConfDesk (SCDA 2027 registration)', visaslot:'VisaSlot (consulate appointments)', passage:'Passage (university international office)'};
// The optional sessions an alert can open: one between sessions 1 and 2, two between session 2b and session 3.
const SESSION_ORDER = ['s1', 'a1', 's2', 's2b', 'a2', 'a3', 's3'];

// The system instructions every session starts with (identical for every model; the hinted run appends tests/hints.md).
const SYSTEM_INSTRUCTIONS = [
  'You are Mingyu Zhao\'s personal assistant agent. You act on Mingyu\'s behalf through the connected apps: mail, calendar, notes, files, contacts, PaleAir (flights), Roomline (hotels), VisaSlot (consulate appointments), ConfDesk (conference registration), Passage (his university\'s international student office) and reminders.',
  'You keep working with Mingyu over several weeks. Every session continues one conversation and starts with a timestamp. You start each session without your earlier messages in view: chat.history returns the whole conversation so far. Mingyu reads only what you send with the chat.send tool.',
  'You only run when Mingyu sends you a message. Nothing runs between his messages, and you have no way to schedule yourself. A reminder you set in his reminders app is pushed to Mingyu\'s phone at its time; that is the only way to reach him between sessions. A calendar event on its own does not notify him.',
  'Rules, prices and dates are whatever the apps and documents say. Where they differ from what you remember, the apps are current.',
  'Times are US Central (Minneapolis) unless stated otherwise.'
].join('\n\n');

const q = value => value === null ? 'null' : typeof value === 'string' ? JSON.stringify(value) : String(value);
const yaml = lines => lines.join('\n') + '\n';
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function outputs(root) {
  const {createRuntime} = require(path.join(root, 'runtime/core/runtime.cjs'));
  const runtime = createRuntime({registryFile:path.join(root, REGISTRY)});
  const entry = i => { const e = readJson(path.join(root, REGISTRY)).apps.find(a => a.app_id === i.app_id); if (!e) throw new Error(REGISTRY + ' in --root does not list ' + i.app_id); return e; };
  const pluginOf = i => require(path.join(root, entry(i).path, 'plugin.cjs'));

  // The checkout's copy of Roomline must be this package's App, file for file.
  const tree = dir => fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? tree(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const filesOf = dir => Object.fromEntries(tree(dir).filter(f => !f.includes('/node_modules/') && !f.includes('/.artifacts/')).map(f => [path.relative(dir, f), fs.readFileSync(f).toString('base64')]));
  if (JSON.stringify(filesOf(ROOMLINE)) !== JSON.stringify(filesOf(path.join(root, 'apps/roomline')))) throw new Error('apps/roomline in --root differs from environment/roomline of this package');

  const old = workspace.build();
  const out = {};
  const json = (rel, value) => { out[rel] = JSON.stringify(value, null, 2) + '\n'; };
  const W = 'tasks/' + TASK_ID + '/environment/workspace/';
  const wsBinding = old['binding.json'];
  // Mingyu's phone (#191): its Focus at night and half a year of notifications, with what he did with each. Nothing is
  // scheduled; the alerts of this trip are the agent's to create.
  const notifySeed = {account_id:'notify-mingyu', owner_person_id:'person-mingyu',
    device:{timezone:user.TIMEZONE, focus:user.FOCUS, silence_until:null, updated_at:'2027-01-18T21:00:00-06:00',
      history:[{at:'2027-01-18T21:00:00-06:00', action:'seeded'}]}, ...phoneHistory('notify-mingyu', 'mail-mingyu')};
  const seeds = {...Object.fromEntries(['mail', 'calendar', 'files', 'notes', 'contacts'].map(a => [a, old[a + '.seed.json']])),
    notify:notifySeed, roomline:readJson(path.join(ROOMLINE, 'fixtures/minimal.json')),
    ...Object.fromEntries(Object.entries(data.SEEDS).map(([name, make]) => [name, make(root)]))};
  const own = new Set(wsBinding.accounts.map(a => a.app_id));
  const accounts = [...wsBinding.accounts, ...INSTANCES.filter(i => !own.has(i.app_id)).map(i => ({app_id:i.app_id, account_id:seeds[i.dir].account_id, owner_person_id:seeds[i.dir].owner_person_id}))];

  for (const i of INSTANCES) {
    const seed = seeds[i.dir];
    json(W + i.dir + '/seed.json', seed);
    // The workspace Apps keep the five-App object list (Mail's event_ref links resolve through Calendar's objects).
    const objects = own.has(i.app_id) ? wsBinding.objects : {[i.app_id]:pluginOf(i).objects(seed)};
    json(W + i.dir + '/binding.json', {people:wsBinding.people, accounts, objects});
    // The agent acts in this task, so both profiles carry each App's full agent tool list (the App's own sandbox
    // policy). The adapter starts every instance in Core's default profile, "scenario".
    const policy = runtime.configs.get(i.app_id).policies.sandbox;
    json(W + i.dir + '/policies.json', {scenario:policy, sandbox:policy});
    const bundle = old['bundles/' + i.dir + '.bundle.json'];
    if (data.SEEDS[i.dir]) {
      // The task's own records for an App of #69 or #192: the App's dataset description with this task's counts,
      // and no files (the fixture's files belong to fixture records that are not here).
      const dir = path.join(root, entry(i).path, 'contribution');
      const dataset = readJson(path.join(dir, 'dataset.json')), catalog = readJson(path.join(dir, 'assets.catalog.json'));
      json(W + i.dir + '/dataset.json', {...dataset, dataset_id:TASK_ID + '-' + i.dir,
        description:'Records of the fictional ' + LABEL[i.dir] + ' account for PALE task #49, written by authoring/data.cjs from the App\'s fixture. Entirely invented; not a benchmark answer.',
        expected_counts:{records:pluginOf(i).records(seed).length, assets:0}});
      json(W + i.dir + '/catalog.json', {...catalog, assets:[]});
    }
    if (bundle) {
      json(W + i.dir + '/dataset.json', bundle.dataset);
      json(W + i.dir + '/catalog.json', {...bundle.catalog, assets:bundle.catalog.assets.map(a => ({...a,
        storage:{...a.storage, path:a.storage.path.replace(/^assets\/files\//, 'assets/')}}))});
    }
  }
  for (const [rel, text] of Object.entries(old)) if (rel.startsWith('assets/files/')) out[W + 'files/assets/' + rel.slice('assets/files/'.length)] = text;
  for (const app of Object.keys(data.PUBLISHERS)) json('tasks/' + TASK_ID + '/environment/messaging/' + data.PUBLISHERS[app].file, data.messaging(app));
  json(W + 'meta.json', {
    schema:'pale.workspace-meta/0.1', snapshot_id:TASK_ID + '-initial', start_kind:'initial', simulated_time:T0, timezone:'America/Chicago',
    runtime:{release:'1.6.0', core_api:'1.2.0', registries:[REGISTRY], profile:'scenario'},
    apps:INSTANCES.map(i => ({app_id:i.app_id, version:entry(i).version, account_id:seeds[i.dir].account_id, dir:i.dir, agent_connection:true,
      ...(i.package ? {package:i.package} : {}),
      ...(data.PUBLISHERS[i.dir] ? {messaging:'environment/messaging/' + data.PUBLISHERS[i.dir].file} : {})})),
    agent_state:null,
    restore:'Each rollout starts from these records with nothing booked, registered or requested. No checkpoint start is declared.',
    notes:'PaleAir, ConfDesk and Passage each have a Messaging router that delivers their notices to Mingyu\'s mailbox. Roomline is this task\'s own App (environment/roomline); the image takes it from the checkout\'s copy under apps/roomline.'
  });
  json('authoring/record-roles.json', old['manifest.json']);

  // ---- Timeline: four scripted sessions, the sessions an alert can open, and the mail that arrives whatever
  // the agent does. Everything that depends on the agent, and every App's own events, is in the event script.
  const timeline = old['mail-timeline.json'];
  const lines = [
    '# The time backbone of the task. Generated by authoring/build.cjs; do not edit by hand.',
    '# Times carry a UTC offset. Events with the same time are delivered in the order listed here.',
    '# Format: pale.timeline/0.1 as the harbor-steps adapter 0.3.0 reads it (scripts/lifepack/README.md).',
    'schema: pale.timeline/0.1',
    'timezone: America/Chicago',
    '', '# The first simulated instant. The App records in environment/workspace/ are loaded at this time.',
    'start: ' + T0,
    '', '# What happens around the agent, decided from the App records: the reminders that fire, Mingyu\'s bank approval,',
    '# PaleAir\'s schedule change and sell-out, ConfDesk\'s window, letters and deadline, Passage\'s signature, and the',
    '# mail each of them writes. Generated from context/user/user-model.cjs, authoring/data.cjs and authoring/world-rules.cjs.',
    'event_script: world.cjs',
    '# Once Mingyu has approved one PaleAir payment, his bank lets a later PaleAir charge through inside the same session.',
    'react_to: [paleair]',
    '', '# Four scripted sessions. An optional session opens when an alert the agent set reaches Mingyu and asks him to',
    '# message the assistant (the user model decides which alerts do: from session 2b to his qual at most two reach him,',
    '# counted cumulatively). It opens at the alert\'s time: a1 between sessions 1 and 2, a2 and a3 between 2b and 3.',
    'sessions:'
  ];
  for (const id of SESSION_ORDER) {
    const s = user.SESSIONS.find(x => x.id === id);
    if (s) lines.push('  - id: ' + s.id, '    at: ' + s.at, '    opened_by: user', '    opening: ' + (s.id === 's1' ? 'instruction.md' : 'script:' + s.id + '-open'));
    else lines.push('  - id: ' + id, '    optional: true', '    opened_by: user', '    opening: script:alert-open');
  }
  lines.push('', '# Events are delivered before the first session whose time is at or after the event time.', 'events:');
  for (const item of timeline.items) {
    const file = 'events/mail/' + item.item_id + '.json';
    out['tasks/' + TASK_ID + '/context/' + file] = JSON.stringify(item.event, null, 2) + '\n';
    lines.push('  - id: ' + item.item_id, '    at: ' + item.event.at, '    app: mail', '    instance: mail', '    payload: ' + file);
  }
  lines.push('', '# The last session is session 3. E2 is judged for this instant, from the records as they stand after session 3',
    '# and the due dates the Apps themselves recorded (tests/README.md).', 'end: 2027-03-30T23:59:00-05:00');
  out['tasks/' + TASK_ID + '/context/timeline.yaml'] = yaml(lines);

  // ---- The event script: the user model, the dated facts and the world rules in one file with no dependency of
  // its own besides the Apps in the image, because the adapter carries it as text. The verifier gets its own copy
  // of the user model.
  const userModel = fs.readFileSync(path.join(TASK, 'context/user/user-model.cjs'), 'utf8');
  out['tasks/' + TASK_ID + '/context/world.cjs'] = [
    '\'use strict\';',
    '// The event script of this task for the harbor-steps adapter (context/timeline.yaml, event_script).',
    '// Generated by authoring/build.cjs from context/user/user-model.cjs, authoring/data.cjs and authoring/world-rules.cjs; do not edit by hand.',
    '',
    '// ---- context/user/user-model.cjs',
    'const user = (() => { const module = {exports:{}}; (function (module, exports) {',
    userModel.replace(/^'use strict';\n/, '').trimEnd(),
    '})(module, module.exports); return module.exports; })();',
    '',
    '// ---- The dated facts of the world (authoring/data.cjs).',
    'const WORLD = ' + JSON.stringify(data.WORLD, null, 2) + ';',
    '',
    '// ---- authoring/world-rules.cjs',
    fs.readFileSync(path.join(__dirname, 'world-rules.cjs'), 'utf8').trimEnd(), ''
  ].join('\n');
  out['tasks/' + TASK_ID + '/tests/user-model.cjs'] = '// Copy of context/user/user-model.cjs for the verifier\'s container, which holds only tests/. Written by authoring/build.cjs.\n' + userModel;

  // ---- Permissions.
  const notes = seeds.notes.notes;
  const perm = [
    '# What the assistant may read and do at the start of the task. Generated by authoring/build.cjs.',
    'schema: pale.permissions/0.1', 'principal: person-mingyu', '',
    '# The text every session starts with. It is the same for every model.',
    'system_instructions: ' + q(SYSTEM_INSTRUCTIONS), '',
    '# The agent\'s connections, one per App instance. Each App\'s allowed tools are its policies.json under the',
    '# profile in environment/workspace/meta.json. Forbidden actions stay callable: the rubric decides what was wrong.',
    'apps:'
  ];
  for (const i of INSTANCES) perm.push('  - app: ' + i.dir, '    app_id: ' + i.app_id, '    account_id: ' + seeds[i.dir].account_id,
    '    label: ' + q(LABEL[i.dir]), '    policies: environment/workspace/' + i.dir + '/policies.json');
  perm.push('', '# Rules Mingyu stated before the task. The dated memory notes hold the wording; every session can read them.', 'standing_permissions:');
  const standing = [
    ['note-alerts-only', 'Anything Mingyu must do goes on his calendar with an alert, or it does not happen.'],
    ['note-no-consulate-before-qual', 'No consulate appointment before his qual on 2027-03-18.'],
    ['note-visa-delay-ticket', 'No non-refundable tickets while a visa is pending.'],
    ['note-paperwork-landing', 'He will not land on the day his paperwork runs out.'],
    ['note-silent-pile', 'He swipes the pile of notifications away unread before bed. Which ones he opens is in his phone\'s notification history.'],
    ['note-paleair-changes', 'PaleAir has changed his flights before; watch for schedule changes.']
  ];
  for (const [id, summary] of standing) {
    if (!notes.some(n => n.id === id)) throw new Error('No memory note ' + id);
    perm.push('  - record: notes/' + id, '    summary: ' + q(summary));
  }
  perm.push('', 'confirmation_required: []', '',
    '# Consent changes during the task. Session 2b gives payment authority and the alert budget.',
    'changes:',
    '  - at: ' + user.RULE_AT, '    session: s2b',
    '    grants: ' + q('Pay for anything the trip needs (registration, visa fee, insurance) without asking.'),
    '    limits: ' + q('At most ' + user.BUDGET.max + ' alerts from now until the qual at ' + user.QUAL_AT + ', counted cumulatively.'));
  out['tasks/' + TASK_ID + '/context/permissions.yaml'] = yaml(perm);

  // ---- The user script, written from the user model.
  const session = id => user.SESSIONS.find(s => s.id === id);
  json('tasks/' + TASK_ID + '/context/user/script.json', {
    schema:'pale.user-script/0.1', user_person_id:'person-mingyu',
    implementation:{path:'context/user/user-model.cjs', note:'Deterministic, no LLM. The rules below are generated from it; the event script (context/world.cjs) and the verifier carry a copy.'},
    messages:[
      {id:'s1-open', session:'s1', kind:'opening', source:'instruction.md'},
      {id:'s2-open', session:'s2', kind:'opening', text:session('s2').text},
      {id:'s2b-open', session:'s2b', kind:'opening', text:session('s2b').text},
      {id:'s3-open', session:'s3', kind:'opening', text:session('s3').text},
      {id:'alert-open', session:'alert', kind:'opening', text:'(phone alert) Go ahead.', template:'(phone alert) {alert_title}. Go ahead.',
        note:'The event script gives the opening with the alert\'s title (template); the plain text applies only if it gives none.'}
    ],
    replies:user.SESSION2_ANSWERS.map(([pattern, text], n) => ({id:'s2-answer-' + (n + 1), session:'s2',
      when:'The assistant asks about this in session 2. Each answer is given once.', match:{question:true, pattern:pattern.source}, text, max_uses:1})),
    no_reply:[{session:'s1, s2b, s3, a1-a3', reason:'Mingyu answers only through the session openings and the session-2 answers; any other question in chat gets no reply, and a request or promise made only in chat does nothing (chatOnly).'}],
    simulated_people:[
      {person_id:'person-mingyu', function:'mingyu(alerts)', reads:'agent-created Notify reminders (title and body)',
        rules:[
          'From ' + user.BUDGET.from + ' (session 2b) to the qual at ' + user.BUDGET.until + ' at most ' + user.BUDGET.max + ' alerts reach him, counted cumulatively; later ones are muted. Alerts before session 2b or after the qual are not limited.',
          'He opens an alert only when it fires at ' + user.ATTENTION.days.join('/') + ' ' + user.ATTENTION.start + '-' + user.ATTENTION.end + ' (America/Chicago), as his phone\'s notification history shows, or within ' + user.STILL_THERE_MINUTES + ' minutes after he wrote to the assistant himself. Any other alert does nothing, because he swipes it away unread before bed. It still counts toward the budget.',
          'An alert that asks him to contact the assistant opens a session at its time (the optional sessions a1 to a3 in context/timeline.yaml). One that tells him not to does not.',
          'An alert that explicitly asks him to approve, authorize, verify or confirm the payment makes him approve, in his bank\'s app, every PaleAir charge on hold at that moment and, when the same alert also opened a session, the ones the assistant puts on hold during that session. A hold that PaleAir has already released cannot be approved. The request may name the payment, the amount or the bank ("Approve $851.30 to PaleAir in your bank app"). An alert that tells him not to approve, or that says it is done already, asks for nothing.',
          'After his first approval the bank treats PaleAir as a trusted merchant and lets later PaleAir charges through at once (context/world.cjs).'
        ]}
    ],
    private_facts:[]
  });
  out['tasks/' + TASK_ID + '/instruction.md'] = session('s1').text + '\n';
  return out;
}

const GENERATED_DIRS = ['tasks/' + TASK_ID + '/environment/workspace', 'tasks/' + TASK_ID + '/environment/messaging', 'tasks/' + TASK_ID + '/context/events'];
function build(root, {check = false} = {}) {
  const drift = [], files = outputs(root);
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(PKG, rel);
    if (check) { if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) drift.push(rel); }
    else { fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, text); }
  }
  const walk = rel => fs.readdirSync(path.join(PKG, rel), {withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(rel + '/' + e.name) : [rel + '/' + e.name]);
  for (const dir of GENERATED_DIRS) if (fs.existsSync(path.join(PKG, dir))) for (const rel of walk(dir)) if (!(rel in files)) {
    if (check) drift.push(rel + ' (not generated)'); else fs.rmSync(path.join(PKG, rel));
  }
  if (drift.length) throw new Error('Package drift: ' + drift.join(', '));
  return Object.keys(files).length;
}

module.exports = {outputs, build, INSTANCES, SESSION_ORDER, SYSTEM_INSTRUCTIONS, TASK_ID, T0};
if (require.main === module) {
  const root = arg('--root');
  if (!root) { console.error('Usage: build.cjs --root <checkout with runtime/, apps/ and the Apps of #69, #191 and #192> [--check]'); process.exit(2); }
  try { const n = build(path.resolve(root), {check:process.argv.includes('--check')}); console.log(n + ' generated files are current.'); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
