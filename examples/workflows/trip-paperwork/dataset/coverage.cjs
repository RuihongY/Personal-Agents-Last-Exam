'use strict';
// Coverage of the 2025-2026 evaluation dataset of ConfDesk, VisaSlot and Passage, counted over the
// records Core actually holds after loading each seed.
//
//   node examples/workflows/trip-paperwork/dataset/coverage.cjs [--write]
//
// For every file in apps/<app>/data/corpus/, an Infra client loads the seed with env.load_seed
// (with the App's dataset descriptor in the bundle) on a fresh run, reads it back with env.snapshot,
// and checks it equals the file. Dated records are taken from that snapshot with one authoritative
// date field per record type (TYPES below), joined to apps/<app>/data/provenance.json for their
// real / mixed / synthetic label and sources, and counted in America/Chicago. With --write the
// report goes to docs/validation/trip-paperwork-dataset-coverage.md and coverage.json here, and the
// real share of each App by record kind and month goes to apps/<app>/data/real-share.md.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const registry = path.join(root, 'registry.paperwork.json');
const ZONE = 'America/Chicago', FROM = '2025-01-01', TO = '2026-12-31';
const APPS = ['confdesk', 'visaslot', 'passage'];

// Record types with their authoritative date: the date the represented thing happened.
const TYPES = {
  confdesk:d => [
    ['paper', 'paper:' + d.paper.id, d.paper.accepted_at, 'paper.accepted_at (acceptance decision)'],
    ...(d.registration ? [['registration', 'registration:' + d.registration.id, d.registration.completed_at, 'registration.completed_at']] : []),
    ...d.payments.map(p => ['payment', 'payment:' + p.id, p.at, 'payments[].at']),
    ...d.letters.map(l => ['letter', 'letter:' + l.id, l.issued_at, 'letters[].issued_at']),
    ...d.correction_requests.map(c => ['correction_request', 'correction:' + c.id, c.at, 'correction_requests[].at']),
    ...d.notices.map(n => ['notice', 'notice:' + n.id, n.created_at, 'notices[].created_at']),
    ...d.events.map(e => ['desk_event', 'event:' + e.event_id, e.at, 'events[].at (window opened, letter issued, deadline processed)'])],
  visaslot:d => [
    ...d.slots.map(s => ['slot', 'slot:' + s.consulate_id + '@' + s.slot_at, s.slot_at, 'slots[].slot_at (the appointment time offered)']),
    ...d.appointments.map(a => ['appointment', 'appointment:' + a.id, a.created_at, 'appointments[].created_at (booking)']),
    ...d.appointments.flatMap(a => [...a.file_history, ...(a.file ? [a.file] : [])].map(f => ['visa_file', 'visa_file:' + a.id + '#' + f.version, f.submitted_at, 'appointments[].file(_history).submitted_at'])),
    ...d.checks.map(c => ['check', 'check:' + c.event_id, c.held_at, 'checks[].held_at (appointment held)'])],
  passage:d => [
    ...d.requests.map(q => ['request', 'request:' + q.id, q.submitted_at, 'requests[].submitted_at']),
    ...d.signatures.map(s => ['signature', 'signature:' + s.id, s.issued_at, 'signatures[].issued_at']),
    ...d.notices.map(n => ['notice', 'notice:' + n.id, n.created_at, 'notices[].created_at'])]
};
const UNDATED = {confdesk:'conference and attendee profile (one each per seed; their dates are the paper\'s)', visaslot:'consulates and checklist entries (reference text, no date)', passage:'the office and its rules, and the I-20 document (no date)'};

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
    // Undated rows (consulates, conferences, checklists, I-20s) and the holiday calendars are reported separately.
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
    scope:'Environment dataset coverage of ConfDesk, VisaSlot and Passage (proposal #192), counted over the records Core holds after env.load_seed of every corpus seed',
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
    office_holidays:(() => { const list = results.find(r => r.appId === 'passage').prov.rows.filter(r => r.reference && r.date >= FROM && r.date <= TO);
      return {note:'Reference calendar of the Passage offices (not counted above).', entries:list.length, distinct_dates:new Set(list.map(r => r.date)).size,
        real:new Set(list.filter(r => r.kind === 'real').map(r => r.date)).size, synthetic:new Set(list.filter(r => r.kind === 'synthetic').map(r => r.date)).size}; })(),
    desk_holidays:(() => { const list = results.find(r => r.appId === 'confdesk').prov.rows.filter(r => r.reference && r.date >= FROM && r.date <= TO);
      return {note:'Reference calendars of the ConfDesk conference countries (not counted above).', entries:list.length, distinct_dates:new Set(list.map(r => r.date)).size, real:list.filter(r => r.kind === 'real').length}; })(),
    errors
  };
  return summary;
}

// Real share per App: every provenance row, by record kind and by month. A row without a date of
// its own (a conference, a consulate, a checklist entry, an I-20) is counted under "No date"; a conference is also shown in
// the month it starts, read from the loaded seed.
const NAMES = {confdesk:'ConfDesk', visaslot:'VisaSlot', passage:'Passage'};
function realShare({appId, loaded, prov}) {
  const tally = () => ({real:0, mixed:0, synthetic:0});
  const starts = new Map(loaded.map(x => [x.seed, appId === 'confdesk' ? x.data.conference.starts_on : null]));
  const types = [...new Set(prov.rows.map(r => r.type))];
  const by = Object.fromEntries(types.map(t => [t, {kind:prov.record_kinds[t], rows:0, ...tally(), reasons:{}, distinct:new Set(), before:tally(), after:tally(), undated:tally(),
    months:Object.fromEntries(months.map(m => [m, tally()]))}]));
  for (const r of prov.rows) {
    const t = by[r.type], date = r.date || (r.type === 'conference' ? starts.get(r.seed) : null), day = date ? dayIn(date) : null;
    t.rows++; t[r.kind]++; t.distinct.add(t.kind === 'public' ? r.record : r.seed + '|' + r.record);
    if (r.reason) t.reasons[r.reason] = (t.reasons[r.reason] || 0) + 1;
    const cell = !day ? t.undated : day < FROM ? t.before : day > TO ? t.after : t.months[day.slice(0, 7)];
    cell[r.kind]++;
  }
  for (const t of Object.values(by)) t.distinct = t.distinct.size;
  const total = tally(); for (const t of Object.values(by)) for (const k of Object.keys(total)) total[k] += t[k];
  return {app:appId, rows:prov.rows.length, ...total, reasons:prov.reasons, by_kind:by};
}
function realShareMarkdown(a) {
  const L = [], pct = (n, d) => d ? (100 * n / d).toFixed(1) + '%' : 'n/a', cell = c => c.real + c.mixed + c.synthetic ? c.real + ' / ' + c.mixed + ' / ' + c.synthetic : '·';
  const t = (head, body) => { L.push('| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |', ...body.map(r => '| ' + r.join(' | ') + ' |'), ''); };
  const kinds = Object.entries(a.by_kind);
  L.push('# ' + NAMES[a.app] + ': real share of the 2025-2026 dataset', '',
    'Generated by `node examples/workflows/trip-paperwork/dataset/coverage.cjs --write` from [`provenance.json`](provenance.json); do not edit by hand. ' +
    'It counts every row of the provenance file: ' + a.rows + ' rows, of which ' + a.real + ' real (' + pct(a.real, a.rows) + '), ' + a.mixed + ' mixed (' + pct(a.mixed, a.rows) + ') and ' + a.synthetic + ' synthetic (' + pct(a.synthetic, a.rows) + ').', '',
    '- **Real**: the record states facts from a collected page.',
    '- **Mixed**: a record that joins collected facts (a fee, a deadline, a closure day, an office rule) with generated or assumed parts.',
    '- **Synthetic**: generated.',
    '- **Public** kinds describe an institution; **personal** kinds are one fictional person\'s records.', '',
    'The approved plan for this App lists "Data and image collection: N/A" and plans synthetic seeds, so collecting more real data is optional. The reason each kind is not real is given below and on every row of the provenance file (`reason`).', '');
  L.push('## By record kind', '');
  t(['Record kind', 'Public or personal', 'Rows', 'Distinct records', 'Real', 'Mixed', 'Synthetic', 'Real share', 'Real or mixed'],
    kinds.map(([k, v]) => ['`' + k + '`', v.kind, v.rows, v.distinct, v.real, v.mixed, v.synthetic, pct(v.real, v.rows), pct(v.real + v.mixed, v.rows)]));
  L.push('A row is one record in one seed. A public record that several seeds repeat (a conference, a consulate, a checklist entry, an office, a holiday) is one distinct record with several rows.', '');
  L.push('## Why a kind is not real', '');
  t(['Record kind', 'Rows not real', 'Reason'], kinds.flatMap(([k, v]) => Object.entries(v.reasons).map(([id, n]) => ['`' + k + '`', n, a.reasons[id] + ' (`' + id + '`)'])));
  L.push('## By record kind and month', '',
    'Each cell is real / mixed / synthetic; a dot means no rows. Dates are counted in ' + ZONE + '.' + (a.app === 'confdesk' ? ' A conference is counted in the month it starts.' : ''), '');
  const line = (label, pick) => [label, ...kinds.map(([, v]) => cell(pick(v))), cell(kinds.reduce((sum, [, v]) => { const c = pick(v); for (const k of ['real', 'mixed', 'synthetic']) sum[k] += c[k]; return sum; }, {real:0, mixed:0, synthetic:0}))];
  t(['Month', ...kinds.map(([k]) => '`' + k + '`'), 'All kinds'], [line('Before 2025', v => v.before), ...months.map(m => line(m, v => v.months[m])), line('After 2026', v => v.after), line('No date', v => v.undated),
    line('**Total**', v => v)]);
  return L.join('\n');
}

function markdown(s) {
  const L = [];
  const t = (head, body) => { L.push('| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |', ...body.map(r => '| ' + r.join(' | ') + ' |'), ''); };
  L.push('# Trip paperwork portals: 2025-2026 dataset coverage', '',
    'Generated by `node examples/workflows/trip-paperwork/dataset/coverage.cjs --write`; do not edit by hand. ' + s.scope + '. Dates are counted in ' + s.timezone + ' after normalizing each timestamp; date-only values are taken as they are. Window ' + s.window[0] + ' to ' + s.window[1] + '.', '',
    '## Totals', '',
    '- Seeds loaded: ' + s.corpus.map(c => c.app + ' ' + c.seeds + ' (' + c.records + ' App records)').join(', ') + '. Each was loaded with `env.load_seed` and read back equal with `env.snapshot`.',
    '- Dated records: ' + s.dated_records + '; in the window ' + s.in_window + ', before it ' + s.before_window + ' (history from late 2024 that leads into January 2025), after it ' + s.after_window + '.',
    '- Distinct dates in the window: **' + s.distinct_dates.global + ' globally (deduplicated across Apps)**; ConfDesk ' + s.distinct_dates.confdesk + ', VisaSlot ' + s.distinct_dates.visaslot + ', Passage ' + s.distinct_dates.passage + '. Earliest ' + s.earliest + ', latest ' + s.latest + '.',
    '- By provenance (records in the window): ' + Object.entries(s.by_kind).map(([k, n]) => k + ' ' + n).join(', ') + '. Labels: real = states facts from a collected page; mixed = a fictional person\'s record shaped by collected facts (fee, deadline, closure, office rule); synthetic = generated.',
    '- Errors: ' + (s.errors.length ? s.errors.join('; ') : 'none') + '.', '');
  L.push('## Monthly coverage', '');
  t(['Month', 'Records', 'Distinct dates', 'ConfDesk', 'VisaSlot', 'Passage', 'Real', 'Mixed', 'Synthetic'],
    s.monthly.map(m => [m.month, m.records, m.distinct_dates, m.confdesk.records + ' / ' + m.confdesk.distinct_dates + 'd', m.visaslot.records + ' / ' + m.visaslot.distinct_dates + 'd', m.passage.records + ' / ' + m.passage.distinct_dates + 'd', m.real, m.mixed, m.synthetic]));
  L.push('Per App: records / distinct dates. Months with no records: ' + Object.entries(s.gaps.months_without_records).map(([a, list]) => a + ' ' + (list.length ? list.join(', ') : 'none')).join('; ') + '. ' + s.gaps.days_with_records + ' of ' + s.gaps.days_in_window + ' days in the window have at least one record; the rest are gaps (weekends, holidays and quiet days).', '');
  L.push('## Real share by App', '');
  t(['App', 'Rows', 'Real', 'Mixed', 'Synthetic', 'Real share', 'By record kind and month'],
    s.real_share.map(a => [NAMES[a.app], a.rows, a.real, a.mixed, a.synthetic, (100 * a.real / a.rows).toFixed(1) + '%', '[`apps/' + a.app + '/data/real-share.md`](../../apps/' + a.app + '/data/real-share.md)']));
  L.push('These count every row of each App\'s `data/provenance.json`, including the rows without a date and the holiday calendars of ConfDesk and Passage, which the tables above leave out. Each linked report gives the real, mixed and synthetic rows of every record kind for every month, and the reason each kind is not real. ' +
    'The approved plan lists "Data and image collection: N/A", so more real data is optional; the scope agreed in review is recorded in [`trip-paperwork-portals.md`](trip-paperwork-portals.md).', '');
  L.push('## Record types and date fields', '');
  t(['Type', 'Date field', 'Total', 'In window', 'Distinct dates'], Object.entries(s.by_type).map(([k, v]) => [k, s.date_fields[k], v.total, v.in_window, v.distinct_dates]));
  L.push('Not counted (no own date): ' + Object.entries(s.undated).map(([a, x]) => a + ': ' + x).join('; ') + '. ' + s.office_holidays.note + ' ' + s.office_holidays.distinct_dates + ' dates in the window (' + s.office_holidays.real + ' from OPM, ' + s.office_holidays.synthetic + ' synthetic university closures). ' + s.desk_holidays.note + ' ' + s.desk_holidays.distinct_dates + ' dates in the window, all from OPM (United States) or the OpenHolidays lists (Germany, France, Italy).', '');
  L.push('## Sources', '');
  t(['Source', 'Records in window citing it'], Object.entries(s.by_source).map(([k, n]) => [k, n]));
  L.push('Collected sources (URL, capture time, SHA-256, facts used) are in [`sources.json`](../../examples/workflows/trip-paperwork/dataset/sources.json); `cohort-generator` is the scripted simulation in [`build.cjs`](../../examples/workflows/trip-paperwork/dataset/build.cjs).', '');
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
    summary.real_share = results.map(realShare);
    if (process.argv.includes('--write')) {
      for (const a of summary.real_share) fs.writeFileSync(path.join(root, 'apps', a.app, 'data/real-share.md'), realShareMarkdown(a) + '\n');
      fs.writeFileSync(path.join(__dirname, 'coverage.json'), JSON.stringify(summary, null, 2) + '\n');
      fs.writeFileSync(path.join(root, 'docs/validation/trip-paperwork-dataset-coverage.md'), markdown(summary) + '\n');
    }
    const {monthly, real_share, ...head} = summary;
    console.log(JSON.stringify({...head, corpus:summary.corpus.map(c => ({app:c.app, seeds:c.seeds, records:c.records})), by_type:undefined, months_covered:Object.fromEntries(APPS.map(a => [a, 24 - summary.gaps.months_without_records[a].length]))}, null, 1));
    if (summary.errors.length) process.exitCode = 1;
  } finally { fs.rmSync(state, {recursive:true, force:true}); }
})().catch(e => { console.error(e); process.exit(1); });
