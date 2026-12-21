'use strict';
// handleTool: each workflow module exports its own tool table; this file only
// merges them. Business handlers receive a working copy; Core commits.
const { fail } = require('./domain-utils.cjs');
const { log } = require('./diagnostics.cjs');

const modules = [
  require('./search.cjs'), require('./travelers.cjs'), require('./bookings.cjs'), require('./trips.cjs'),
  require('./changes.cjs'), require('./offers.cjs'), require('./travelday.cjs'),
];
const TOOLS = {};
for (const m of modules) {
  for (const [name, fn] of Object.entries(m.tools)) {
    if (TOOLS[name]) throw new Error('Tool registered twice: ' + name);
    TOOLS[name] = fn;
  }
}

function handleTool(ctx, data, name, args) {
  const fn = TOOLS[name];
  if (!fn) fail('unknown_tool', 'PaleAir has no tool ' + name + '.');
  log(ctx, name + '.started', args.trip_id ? { object_id: args.trip_id } : {});
  const result = fn(data, ctx, args);
  log(ctx, name + '.prepared', {});
  return { data, result };
}

module.exports = { handleTool, TOOLS };
