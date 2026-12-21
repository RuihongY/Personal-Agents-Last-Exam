'use strict';
// Coverage of Notify's 2025-2026 evaluation dataset, counted over the records Core actually holds
// after loading each seed.
//
//   node examples/workflows/calendar-reminder/dataset/coverage.cjs [--write]
//
// For every file in apps/<app>/data/corpus/, an Infra client loads the seed with env.load_seed
// (with the App's dataset descriptor in the bundle) on a fresh run, reads it back with env.snapshot,
// and checks it equals the file. Dated records are taken from that snapshot with one authoritative
// date field per record type (TYPES below), joined to apps/<app>/data/provenance.json for their
// real / mixed / synthetic label and sources, and counted in America/Chicago. With --write the
// report goes to docs/validation/notify-dataset-coverage.md and coverage.json here.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const registry = path.join(root, 'registry.notify.json');
const ZONE = 'America/Chicago', FROM = '2025-01-01', TO = '2026-12-31';
const APPS = ['notify'];

// Record types with their authoritative date: the date the represented thing happened.
const TYPES = {
  notify:d => [
    ...d.reminders.map(r => ['reminder', 'reminder:' + r.id, r.created_at, 'reminders[].created_at (when it was set)']),
    ...d.feed.map(f => [f.source.kind === 'reminder' ? 'notification_reminder' : 'notification_push', 'feed:' + f.id, f.arrived_at, 'feed[].arrived_at'])]
};
const UNDATED = {notify:'the device record (time zone, Focus windows, silence; one per phone)'};

const dayIn = value => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone:ZONE, year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(new Date(value)).map(x => [x.type, x.value]));
  return p.year + '-' + p.month + '-' + p.day;
};
const months = (() => { const out = []; for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) out.push(y + '-' + String(m).padStart(2, '0')); return out; })();

async function loadApp(appId, stateDir) {
  const plugin = require(path.join(root, 'apps', appId, 'plugin.cjs'));
  const descriptor = require(path.join(root, 'apps', appId, 'data/dataset.json'));
  const prov = require(path.join(root, 'apps', appId, 'data/provenance.json'));
  const dir = path.join(root, 'apps', appId, 'data/corpus');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const infra = new Client(appId, 'infra', 'coverage-' + appId, stateDir, 'coverage', {registry, initialProfile:'sandbox'});
  await infra.initialize();
  const loaded = [];
  try {
    for (const file of files) {
      const bytes = fs.readFileSync(path.join(dir, file)), {seed, binding} = JSON.parse(bytes);
      const listed = prov.seeds.find(s => s.file === 'data/corpus/' + file);
      assert.ok(listed, file + ' is not listed in provenance.json');
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), listed.sha256, file + ' hash differs from provenance.json');
      const snap = await infra.call('env.snapshot'), bundle = structuredClone(snap.snapshot.resources.bundle);
      bundle.dataset = {...structuredClone(descriptor), expected_counts:{records:plugin.records(seed).length, assets:0}};
      bundle.catalog.assets = []; bundle.blobs = {};
      const out = await infra.call('env.load_seed', {expected_version:snap.version, request_id:'coverage-' + file, data:seed, binding, policies:snap.snapshot.policies, bundle});
      assert.equal(out.status, 'ready', file + ': ' + JSON.stringify(out).slice(0, 300));
      const back = (await infra.call('env.snapshot')).snapshot.data;
      assert.deepEqual(back, seed, file + ': the loaded state differs from the file');
      loaded.push({file, seed:path.basename(file, '.json'), data:back, sha256:listed.sha256, records:plugin.records(back).length});
    }
  } finally { await infra.close(); }
  return {appId, loaded, prov};
}

function count(results) {
  const rows = [], errors = [];
  const fields = {};
  for (const {appId, loaded, prov} of results) {
    // The device record has no own date and is reported separately.
    const labels = new Map(prov.rows.filter(r => !r.reference && r.date).map(r => [r.seed + '|' + r.record, r]));
    const seen = new Set();
    for (const s of loaded) for (const [type, record, date, field] of TYPES[appId](s.data)) {
      fields[appId + '.' + type] = field;
      const key = s.seed + '|' + record, label = labels.get(key);
      if (!label) { errors.push(appId + ': no provenance for ' + key); continue; }
      seen.add(key);
      const day = date ? dayIn(date) : null;
      if (!day) { errors.push(appId + ': no date for ' + key); continue; }
      rows.push({app:appId, seed:s.seed, type, record, day, kind:label.kind, sources:label.sources});
    }
    for (const key of labels.keys()) if (!seen.has(key)) errors.push(appId + ': provenance row without a loaded record ' + key);
  }
  return {rows, errors, fields};
}

function report(results, {rows, errors, fields}) {
  const inside = rows.filter(r => r.day >= FROM && r.day <= TO), before = rows.filter(r => r.day < FROM), after = rows.filter(r => r.day > TO);
  const distinct = list => new Set(list.map(r => r.day)).size;
  const by = (list, f) => list.reduce((m, r) => { const k = f(r); (m[k] = m[k] || []).push(r); return m; }, {});
  const summary = {
    scope:'Environment dataset coverage of Notify (proposal #191), counted over the records Core holds after env.load_seed of every corpus seed',
    timezone:ZONE, window:[FROM, TO], date_fields:fields, undated:UNDATED,
    corpus:results.map(r => ({app:r.appId, seeds:r.loaded.length, records:r.loaded.reduce((n, s) => n + s.records, 0), files:r.loaded.map(s => ({file:'apps/' + r.appId + '/data/corpus/' + s.file, sha256:s.sha256, records:s.records}))})),
    dated_records:rows.length, in_window:inside.length, before_window:before.length, after_window:after.length,
    distinct_dates:{global:distinct(inside), ...Object.fromEntries(APPS.map(a => [a, distinct(inside.filter(r => r.app === a))]))},
    earliest:inside.map(r => r.day).sort()[0], latest:inside.map(r => r.day).sort().at(-1),
    by_type:Object.fromEntries(Object.entries(by(rows, r => r.app + '.' + r.type)).map(([k, list]) => [k, {total:list.length, in_window:list.filter(r => r.day >= FROM && r.day <= TO).length, distinct_dates:distinct(list.filter(r => r.day >= FROM && r.day <= TO))}])),
    by_kind:Object.fromEntries(Object.entries(by(inside, r => r.kind)).map(([k, list]) => [k, list.length])),
    by_source:Object.fromEntries(Object.entries(inside.flatMap(r => r.sources.map(s => s)).reduce((m, s) => (m[s] = (m[s] || 0) + 1, m), {})).sort()),
    monthly:months.map(m => {
      const list = inside.filter(r => r.day.startsWith(m)), row = {month:m, records:list.length, distinct_dates:distinct(list)};
      for (const a of APPS) { const l = list.filter(r => r.app === a); row[a] = {records:l.length, distinct_dates:distinct(l)}; }
      for (const k of ['real', 'mixed', 'synthetic']) row[k] = list.filter(r => r.kind === k).length;
      return row;
    }),
    gaps:{months_without_records:Object.fromEntries(APPS.map(a => [a, months.filter(m => !inside.some(r => r.app === a && r.day.startsWith(m)))])),
      days_in_window:730, days_with_records:distinct(inside)},
    errors
  };
  return summary;
}

function markdown(s) {
  const L = [];
  const t = (head, body) => { L.push('| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |', ...body.map(r => '| ' + r.join(' | ') + ' |'), ''); };
  L.push('# Notify: 2025-2026 dataset coverage', '',
    'Generated by `node examples/workflows/calendar-reminder/dataset/coverage.cjs --write`; do not edit by hand. ' + s.scope + '. Dates are counted in ' + s.timezone + ' after normalizing each timestamp; date-only values are taken as they are. Window ' + s.window[0] + ' to ' + s.window[1] + '.', '',
    '## Totals', '',
    '- Seeds loaded: ' + s.corpus.map(c => c.app + ' ' + c.seeds + ' (' + c.records + ' App records)').join(', ') + '. Each was loaded with `env.load_seed` and read back equal with `env.snapshot`.',
    '- Dated records: ' + s.dated_records + '; in the window ' + s.in_window + ', before it ' + s.before_window + ' (the last two weeks of December 2024), after it ' + s.after_window + '.',
    '- Distinct dates in the window: **' + s.distinct_dates.global + '**. Earliest ' + s.earliest + ', latest ' + s.latest + '.',
    '- By provenance (records in the window): ' + Object.entries(s.by_kind).map(([k, n]) => k + ' ' + n).join(', ') + '. Labels: mixed = a fictional person\'s reminder for a real date (IRS due date, daylight-saving change, federal holiday) and its notification; synthetic = generated.',
    '- Errors: ' + (s.errors.length ? s.errors.join('; ') : 'none') + '.', '');
  L.push('## Monthly coverage', '');
  t(['Month', 'Records', 'Distinct dates', 'Mixed', 'Synthetic'], s.monthly.map(m => [m.month, m.records, m.distinct_dates, m.mixed, m.synthetic]));
  L.push('Months with no records: ' + Object.entries(s.gaps.months_without_records).map(([a, list]) => a + ' ' + (list.length ? list.join(', ') : 'none')).join('; ') + '. ' + s.gaps.days_with_records + ' of ' + s.gaps.days_in_window + ' days in the window have at least one record; the rest are gaps (weekends, holidays and quiet days).', '');
  L.push('## Record types and date fields', '');
  t(['Type', 'Date field', 'Total', 'In window', 'Distinct dates'], Object.entries(s.by_type).map(([k, v]) => [k, s.date_fields[k], v.total, v.in_window, v.distinct_dates]));
  L.push('Not counted (no own date): ' + Object.entries(s.undated).map(([a, x]) => a + ': ' + x).join('; ') + '.', '');
  L.push('## Sources', '');
  t(['Source', 'Records in window citing it'], Object.entries(s.by_source).map(([k, n]) => [k, n]));
  L.push('Collected sources (URL, capture time, SHA-256, facts used) are in [`sources.json`](../../examples/workflows/calendar-reminder/dataset/sources.json); `phone-generator` is the scripted simulation in [`build.cjs`](../../examples/workflows/calendar-reminder/dataset/build.cjs).', '');
  L.push('## Corpus files', '');
  t(['File', 'Records', 'SHA-256'], s.corpus.flatMap(c => c.files.map(f => ['`' + f.file + '`', f.records, '`' + f.sha256.slice(0, 16) + '…`'])));
  return L.join('\n');
}

(async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'pale-coverage-'));
  try {
    const results = [];
    for (const a of APPS) results.push(await loadApp(a, path.join(state, a)));
    const summary = report(results, count(results));
    if (process.argv.includes('--write')) {
      fs.writeFileSync(path.join(__dirname, 'coverage.json'), JSON.stringify(summary, null, 2) + '\n');
      fs.writeFileSync(path.join(root, 'docs/validation/notify-dataset-coverage.md'), markdown(summary) + '\n');
    }
    const {monthly, ...head} = summary;
    console.log(JSON.stringify({...head, corpus:summary.corpus.map(c => ({app:c.app, seeds:c.seeds, records:c.records})), by_type:undefined, months_covered:Object.fromEntries(APPS.map(a => [a, 24 - summary.gaps.months_without_records[a].length]))}, null, 1));
    if (summary.errors.length) process.exitCode = 1;
  } finally { fs.rmSync(state, {recursive:true, force:true}); }
})().catch(e => { console.error(e); process.exit(1); });
