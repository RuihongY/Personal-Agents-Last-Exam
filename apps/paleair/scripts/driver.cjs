'use strict';
// In-process driver for PaleAir's hooks, shared by the fixture generator and the
// business tests. It mirrors what Core does around a call: copy in, run the hook,
// check the seed schema and validateSeed on the result, keep the old data on any
// failure. Optional checks (input/output schemas, read-only purity) are on for tests.
const fs = require('node:fs');
const path = require('node:path');
const { compile } = require('../tests/schema-validator.cjs');
const plugin = require('../plugin.cjs');

const ROOT = path.resolve(__dirname, '..');
const APP = require('../app.json');
const TOOLS = new Map(require('../tools.json').map((t) => [t.name, t]));
const seedValid = compile(require('../schemas/seed.schema.json'), path.join(ROOT, 'schemas'));
const eventValid = compile(require('../schemas/events.schema.json'), path.join(ROOT, 'schemas'));
const inputs = new Map();
const outputs = new Map();
for (const t of TOOLS.values()) {
  inputs.set(t.name, compile(t.inputSchema, ROOT));
  outputs.set(t.name, compile(t.outputSchema, ROOT));
}

const copy = (v) => JSON.parse(JSON.stringify(v));
const DEFAULT_BINDING = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/binding.json'), 'utf8'));

class CallError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function errorsOf(validator) {
  return JSON.stringify(validator.errors || []).slice(0, 600);
}

// Finds the first path where a value breaks a schema (the vendored validator
// reports only pass or fail). Handles the subset the generated schemas use.
function explain(schema, value, at = '$') {
  if (compile(schema, ROOT)(value)) return null;
  if (schema.anyOf) return at + ': matches no anyOf branch (' + schema.anyOf.map((b) => explain(b, value, at)).join(' | ') + ')';
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) if (!(k in value)) return at + '.' + k + ': missing';
    for (const [k, v] of Object.entries(value)) {
      const sub = (schema.properties || {})[k] || (typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null);
      if (!sub) {
        if (schema.additionalProperties === false) return at + '.' + k + ': not allowed';
        continue;
      }
      const e = explain(sub, v, at + '.' + k);
      if (e) return e;
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i++) {
      const e = explain(schema.items, value[i], at + '[' + i + ']');
      if (e) return e;
    }
  }
  return at + ': ' + JSON.stringify(value).slice(0, 200) + ' does not match ' + JSON.stringify(schema).slice(0, 300);
}

function createDriver({ data, now, binding = DEFAULT_BINDING, check = true }) {
  let state = copy(data);
  let virtualNow = now;
  let revision = 0;
  const receipts = new Map();
  const events = new Map();
  const ctxFor = (role) => ({ app_id: APP.app_id, run_id: 'local', role, binding: copy(binding), virtual_now: virtualNow, log: () => {} });

  function validate(value) {
    if (!seedValid(value)) throw new Error('Seed schema: ' + explain(require('../schemas/seed.schema.json'), value));
    plugin.validateSeed(ctxFor('infra'), value);
  }
  validate(state);

  function run(fn) {
    try {
      return fn();
    } catch (e) {
      if (e && e.code) throw new CallError(e.code, e.message);
      throw e;
    }
  }

  return {
    get data() { return copy(state); },
    get raw() { return state; },
    get now() { return virtualNow; },
    get revision() { return revision; },
    advance(at) {
      if (Date.parse(at) < Date.parse(virtualNow)) throw new Error('The clock cannot move back: ' + at);
      virtualNow = at;
      revision++; // env.advance_time moves the version, as in Core
    },
    // Calls a tool. Write tools get request_id and expected_version unless given.
    call(name, args = {}, { request_id } = {}) {
      const tool = TOOLS.get(name);
      if (!tool) throw new Error('Unknown tool ' + name);
      const full = tool.read_only ? copy(args) : { request_id: request_id || 'req-' + (revision + 1) + '-' + name.split('.').slice(1).join('-'), expected_version: { epoch: 1, revision }, ...copy(args) };
      if (check && !inputs.get(name)(full)) throw new CallError('invalid_arguments', 'Input schema for ' + name + ': ' + explain(tool.inputSchema, full));
      if (!tool.read_only && receipts.has(full.request_id)) {
        const r = receipts.get(full.request_id);
        if (r.fingerprint !== JSON.stringify({ name, args: { ...full, expected_version: undefined } })) throw new CallError('idempotency_conflict', 'request_id reused with other arguments');
        return { ...copy(r.result), duplicate: true };
      }
      const before = JSON.stringify(state);
      const out = run(() => plugin.handleTool(ctxFor('agent'), copy(state), name, copy(full)));
      if (tool.read_only) {
        if (JSON.stringify(out.data) !== before) throw new Error('Read tool ' + name + ' changed data');
        if (JSON.stringify(state) !== before) throw new Error('Read tool ' + name + ' mutated its input');
      } else {
        validate(out.data);
      }
      const result = { ...out.result, status: tool.read_only ? 'ok' : 'committed', app_id: APP.app_id, version: { epoch: 1, revision: tool.read_only ? revision : revision + 1 } };
      if (check && !outputs.get(name)(result)) throw new Error('Output schema for ' + name + ': ' + explain(TOOLS.get(name).outputSchema, result));
      if (!tool.read_only) {
        state = out.data;
        revision++;
        receipts.set(full.request_id, { fingerprint: JSON.stringify({ name, args: { ...full, expected_version: undefined } }), result });
      }
      return copy(result);
    },
    // Applies an Infra event: the clock moves to `at` first, as Core does.
    event(event) {
      if (check && !eventValid(event)) throw new CallError('invalid_event', 'Event schema: ' + errorsOf(eventValid));
      // Core's event receipts: a replay returns the first result, a changed one conflicts.
      const fingerprint = JSON.stringify(event);
      if (events.has(event.event_id)) {
        if (events.get(event.event_id) !== fingerprint) throw new CallError('idempotency_conflict', 'event_id reused with other content');
        return { ...copy(state), duplicate: true };
      }
      if (Date.parse(event.at) < Date.parse(virtualNow)) throw new CallError('invalid_event', 'Event dated before the App clock');
      const saved = virtualNow;
      virtualNow = event.at;
      try {
        const next = run(() => plugin.applyEvent(ctxFor('infra'), copy(state), copy(event)));
        validate(next);
        state = next;
        revision++;
        events.set(event.event_id, fingerprint);
      } catch (e) {
        virtualNow = saved;
        throw e;
      }
      return copy(state);
    },
    // Direct data edit for setting up a case (counts as a seed reload).
    edit(fn) {
      const next = copy(state);
      fn(next);
      validate(next);
      state = next;
    },
  };
}

module.exports = { createDriver, CallError, copy, explain };
