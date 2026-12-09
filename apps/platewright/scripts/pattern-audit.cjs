'use strict';
// Measures generator regularities in the reference household: kinds of pattern that give synthetic
// history away (every meal cooked at the same minute, timestamps without seconds, events that repeat
// at a fixed interval, related rows a whole number of days apart at the same time of day, notes that
// are never written or always the same). It reads fixtures/reference.json as the App loads it and
// reports the generated period (before the hand-written weeks start on 2026-10-12) and the
// hand-written weeks separately; only the generated period is held to the limits below.
//   node scripts/pattern-audit.cjs [--check] [--json]
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const WEEKS_START = '2026-10-12';
// Limits for the generated period (a family is held to its time-of-day limit once it has 20 rows).
const LIMITS = {zero_seconds_share: 0.1, top_time_share: 0.2, min_distinct_times_per_100: 10, same_time_day_gap_share: 0.05, longest_equal_gap_run: 4,
  note_share_min: 0.05, note_share_max: 0.35, note_most_repeated_share: 0.15};

const clock = at => at.slice(11, 19); // the wall clock as recorded, with the household's offset
const day = at => at.slice(0, 10);
const round = x => Math.round(x * 1000) / 1000;

function audit(data) {
  // Each row belongs to the period of its record: a meal by its date, a generated notification by its
  // ID series, a constraint by its ID, a recipe by its creation, other rows by their own time.
  const rows = []; // {family, at, part}
  const partOf = date => date < WEEKS_START ? 'generated' : 'hand_written';
  const add = (family, at, part = partOf(day(at))) => { if (at) rows.push({family, at, part}); };
  for (const s of data.plan) for (const h of s.history) add('slot.' + h.action + (h.actor === 'event' ? ' (event)' : ''), h.at, partOf(s.date));
  for (const p of data.pantry) for (const h of p.history) add('pantry.' + h.action + (h.actor === 'event' ? ' (event)' : ''), h.at);
  for (const n of data.notifications) add('notification.' + n.kind, n.at, n.id.startsWith('ntf-h') ? 'generated' : 'hand_written');
  for (const r of data.recipes) add('recipe.created', r.origin.at);
  for (const m of data.members) for (const c of m.constraints) for (const h of c.history) add('constraint.' + h.action, h.at, /-h\d+$/.test(c.id) ? 'generated' : 'hand_written');
  for (const l of data.shopping.lines) for (const h of l.history) add('shopping.' + h.action, h.at, 'hand_written');

  const report = {};
  for (const part of ['generated', 'hand_written']) {
    const rs = rows.filter(r => r.part === part);
    const families = {};
    for (const fam of [...new Set(rs.map(r => r.family))].sort()) {
      const f = rs.filter(r => r.family === fam), times = new Map();
      for (const r of f) times.set(clock(r.at).slice(0, 5), (times.get(clock(r.at).slice(0, 5)) || 0) + 1);
      const [topTime, topCount] = [...times].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      // Runs of consecutive rows (in time order) whose gaps are exactly equal: an arithmetic sequence.
      const t = f.map(r => Date.parse(r.at)).sort((a, b) => a - b);
      let longest = t.length ? 1 : 0, run = 1;
      for (let i = 2; i < t.length; i++) { if (t[i] - t[i - 1] === t[i - 1] - t[i - 2] && t[i] !== t[i - 1]) { run++; longest = Math.max(longest, run + 1); } else run = 1; }
      families[fam] = {rows: f.length, distinct_times: times.size, top_time: topTime, top_time_share: round(topCount / f.length),
        zero_seconds_share: round(f.filter(r => clock(r.at).endsWith(':00')).length / f.length), longest_equal_gap_run: Math.min(longest, f.length)};
    }
    // Related rows of one meal on different days at the same time of day (to the second).
    let pairs = 0, same = 0;
    for (const s of data.plan) {
      if (partOf(s.date) !== part) continue;
      const hs = s.history;
      for (let i = 1; i < hs.length; i++) if (day(hs[i].at) !== day(hs[i - 1].at)) { pairs++; if (clock(hs[i].at) === clock(hs[i - 1].at)) same++; }
    }
    const slots = data.plan.filter(s => partOf(s.date) === part);
    const notes = slots.map(s => s.note).filter(n => n != null), counts = new Map();
    for (const n of notes) counts.set(n, (counts.get(n) || 0) + 1);
    const most = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    report[part] = {
      timestamps: rs.length,
      zero_seconds_share: round(rs.filter(r => clock(r.at).endsWith(':00')).length / (rs.length || 1)),
      on_five_minutes_share: round(rs.filter(r => Number(clock(r.at).slice(3, 5)) % 5 === 0).length / (rs.length || 1)),
      same_time_day_gap: {pairs, same, share: round(same / (pairs || 1))},
      notes: {slots: slots.length, with_note: notes.length, share: round(notes.length / (slots.length || 1)), distinct: counts.size,
        most_repeated: most ? {note: most[0], count: most[1], share: round(most[1] / notes.length)} : null},
      families
    };
  }
  return report;
}

function problems(report) {
  const g = report.generated, out = [];
  if (g.zero_seconds_share > LIMITS.zero_seconds_share) out.push(`${g.zero_seconds_share} of generated timestamps have zero seconds (limit ${LIMITS.zero_seconds_share})`);
  for (const [fam, f] of Object.entries(g.families)) {
    if (f.rows < 20) continue;
    if (f.top_time_share > LIMITS.top_time_share) out.push(`${fam}: ${f.top_time_share} of ${f.rows} rows at ${f.top_time} (limit ${LIMITS.top_time_share})`);
    if (f.distinct_times * 100 < LIMITS.min_distinct_times_per_100 * Math.min(f.rows, 100)) out.push(`${fam}: only ${f.distinct_times} distinct times for ${f.rows} rows`);
    if (f.longest_equal_gap_run > LIMITS.longest_equal_gap_run) out.push(`${fam}: ${f.longest_equal_gap_run} rows in a row at an equal interval (limit ${LIMITS.longest_equal_gap_run})`);
  }
  if (g.same_time_day_gap.share > LIMITS.same_time_day_gap_share) out.push(`${g.same_time_day_gap.share} of a meal's rows on different days share the time of day (limit ${LIMITS.same_time_day_gap_share})`);
  if (g.notes.share < LIMITS.note_share_min || g.notes.share > LIMITS.note_share_max) out.push(`${g.notes.share} of generated meals have a note (expected ${LIMITS.note_share_min} to ${LIMITS.note_share_max})`);
  if (g.notes.most_repeated && g.notes.most_repeated.share > LIMITS.note_most_repeated_share) out.push(`the note "${g.notes.most_repeated.note}" is ${g.notes.most_repeated.share} of all notes (limit ${LIMITS.note_most_repeated_share})`);
  return out;
}

function run(file = path.join(root, 'fixtures/reference.json')) {
  const report = audit(JSON.parse(fs.readFileSync(file, 'utf8')));
  return {schema: 'platewright.pattern-audit.v1', fixture: 'fixtures/reference.json', limits: LIMITS, report, problems: problems(report)};
}
module.exports = {audit, problems, run, LIMITS};

if (require.main === module) {
  const out = run();
  if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  else {
    for (const [part, r] of Object.entries(out.report)) {
      console.log(`${part}: ${r.timestamps} timestamps, ${r.zero_seconds_share} with zero seconds, ${r.on_five_minutes_share} on a five-minute mark; ` +
        `same time on different days ${r.same_time_day_gap.same}/${r.same_time_day_gap.pairs}; notes ${r.notes.with_note}/${r.notes.slots} (${r.notes.distinct} distinct)`);
      for (const [fam, f] of Object.entries(r.families)) if (f.rows >= 20) console.log(`  ${fam}: ${f.rows} rows, ${f.distinct_times} distinct times, top ${f.top_time} ${f.top_time_share}, equal-interval run ${f.longest_equal_gap_run}`);
    }
    console.log(out.problems.length ? 'Generated regularities over the limits:\n- ' + out.problems.join('\n- ') : 'No generated regularity over the limits.');
  }
  if (process.argv.includes('--check') && out.problems.length) process.exitCode = 1;
}
