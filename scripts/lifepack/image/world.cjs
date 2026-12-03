'use strict';
// What the task's world does between the agent's actions: the timeline's fixed events, and the steps its event
// script returns (events, the calls of people other than the agent's user, Messaging deliveries).
// One list is fixed and stored before its first step runs, and every finished step is recorded at once, so a retry
// after a failure repeats nothing and does not ask the script about a half-updated state.
const { CONVERSATION_FILE, readJson, instance, publish, updateConversation, withChatLock, withWorldLock, withConns, taskConfig } = require('./lib.cjs');
const { generatedEvents } = require('./event-script.cjs');

// A script whose steps keep producing new steps is stopped here.
const MAX_ROUNDS = 20;
const ok = (r, statuses, what) => {
  if (!r || !statuses.includes(r.status)) throw new Error(`${what}: ${r && r.status} ${(r && r.message) || ''}`);
  return r;
};
const timeOf = (step) => (step.event ? step.event.at : step.at);
const version = async (conn) => (await conn.call('env.snapshot')).version;
const names = (task) => task.instances.map((i) => i.name);

async function snapshots(task, open) {
  const state = {};
  for (const name of names(task)) state[name] = (await (await open(name)).call('env.snapshot')).snapshot;
  return state;
}

// Moves every instance that is behind `at` up to it. An instance already there, or ahead, is left alone.
async function advance(task, open, at, requestId) {
  for (const name of names(task)) {
    const conn = await open(name);
    const snap = await conn.call('env.snapshot');
    if (Date.parse(snap.snapshot.virtual_now) >= Date.parse(at)) continue;
    ok(await conn.call('env.advance_time', { expected_version: snap.version, request_id: requestId, virtual_now: at }), ['committed'], `advance ${name}`);
  }
}

// The instance a published message is for: the one whose App and account its recipient names.
function receiverOf(task, publisher, message) {
  const to = message && message.data && message.data.recipient;
  const found = to && to.kind === 'app_account_ref' && task.instances.find((i) => i.app_id === to.app_id && i.account_id === to.id);
  return found || publisher;
}

async function execute(task, open, step) {
  if (step.event) {
    const conn = await open(step.app);
    const r = ok(await conn.call('env.apply_event', { expected_version: await version(conn), event: step.event }), ['committed', ...(step.allow_status || [])], `event ${step.id}`);
    if (r.duplicate) console.error(`event ${step.id} was already applied`);
    return r.status === 'committed' ? null : { status: r.status };
  }
  // A call or a publish happens at its own time: the clocks reach it first, as they would for a person acting then.
  await advance(task, open, step.at, `clock-${step.id}`);
  if (step.call) {
    const owner = await open.owner(step.app);
    const r = await owner.call(step.call.name, { ...step.call.arguments, expected_version: await version(await open(step.app)), request_id: step.id });
    if (!r || typeof r.status !== 'string') throw new Error(`call ${step.id}: ${step.call.name} returned no status`);
    return { status: r.status, ...(r.code ? { code: r.code } : {}), ...(r.id ? { id: r.id } : {}) };
  }
  let message = step.publish.message;
  if (!message) {
    const read = await (await open.owner(step.app)).call(step.publish.name, step.publish.arguments);
    if (!read || !read.message || typeof read.message !== 'object') throw new Error(`publish ${step.id}: ${step.publish.name} returned no message`);
    message = read.message;
  }
  const publisher = instance(task, step.app);
  const receipt = await publish(publisher, receiverOf(task, publisher, message), step.id, message);
  if (!receipt || !['committed', 'rejected'].includes(receipt.status)) {
    throw new Error(`publish ${step.id}: the delivery outcome is ${receipt && receipt.status}; the run stops for reconciliation`);
  }
  const { status, code, reason, event_id, target } = receipt;
  return { status, ...(code ? { code } : {}), ...(typeof reason === 'string' ? { reason } : {}), ...(event_id ? { event_id } : {}), ...(target ? { target } : {}) };
}

// Runs the steps that are due at one moment and returns their IDs.
//   moment: { phase: 'between' | 'during', session: { id, at }, previous, trigger }
//   fixed:  the timeline events due now (first round only)
//   script: the event script's source, or null
async function deliver(task, open, moment, fixed, script) {
  const { phase, session } = moment;
  const done = [];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    let pending = await withChatLock(() => readJson(CONVERSATION_FILE).pending);
    if (pending && (pending.session !== session.id || (pending.phase || 'between') !== phase)) pending = null;
    if (!pending) {
      const conversation = await withChatLock(() => readJson(CONVERSATION_FILE));
      const delivered = conversation.delivered || [];
      const has = new Set(delivered.map((d) => `${d.app}\n${d.id}`));
      // A fixed event that an earlier, optional session already delivered is not due again.
      const base = round === 0 ? fixed.filter((e) => !has.has(`${e.app}\n${e.id}`)) : [];
      const extra = script ? generatedEvents(script, {
        phase, session, previous: moment.previous || null, trigger: moment.trigger || null, start: task.start,
        apps: await snapshots(task, open), chat: conversation.chat, delivered,
        fixed: base.map((e) => ({ id: e.id, app: e.app, at: timeOf(e) })),
      }, names(task), task.instances) : [];
      // Stable sort: at the same time, fixed events come first.
      const events = [...base, ...extra].sort((a, b) => Date.parse(timeOf(a)) - Date.parse(timeOf(b)));
      if (!events.length) return done;
      pending = { session: session.id, phase, events, done: [] };
      await updateConversation((c) => { c.pending = pending; });
    }
    // Two instances may each have an event of the same ID, so a finished step is known by instance and ID.
    const key = (step) => `${step.app}\n${step.id}`;
    for (const step of pending.events) {
      if ((pending.done || []).includes(key(step))) continue;
      const result = await execute(task, open, step);
      await updateConversation((c) => {
        c.pending.done = [...(c.pending.done || []), key(step)];
        c.delivered = [...(c.delivered || []), {
          id: step.id, app: step.app, at: timeOf(step), session: session.id,
          ...(phase === 'during' ? { during: true } : {}), ...(step.call ? { kind: 'call' } : step.publish ? { kind: 'publish' } : {}), ...(result ? { result } : {}),
        }];
      });
      done.push(step.id);
    }
    await updateConversation((c) => { delete c.pending; });
    // Only a call or a publish has an outcome the script has not seen. Events alone end the moment.
    if (!script || !pending.events.some((s) => s.call || s.publish)) return done;
  }
  throw new Error(`event script: still returning steps after ${MAX_ROUNDS} rounds`);
}

// After a committed agent action on an instance the task named in react_to: the script runs again inside the
// session. Called from the agent's connection (connect.cjs) before the agent sees the action's result.
async function react(name, tool) {
  const task = taskConfig();
  return withWorldLock(async () => {
    const { session, sessions } = await withChatLock(() => readJson(CONVERSATION_FILE));
    const world = session && session.world;
    if (!session || !session.id || !world || !world.react_to.includes(name)) return [];
    const opened = (sessions || []).filter((s) => s.at && s.id !== session.id);
    return withConns('infra', 'pale-task-react', (open) => deliver(task, open, {
      phase: 'during', session: { id: session.id, at: session.at }, previous: opened.length ? opened[opened.length - 1] : null, trigger: { app: name, tool },
    }, [], world.script));
  });
}

module.exports = { deliver, react, advance, snapshots, ok };
