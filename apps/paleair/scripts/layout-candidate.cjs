'use strict';
// The PaleAir side of the layout comparison (evidence/layout/): measures the six
// scored pages with the FACTS code of skills/env/skills/gui-layout-compare/
// scripts/layout_facts.py and saves a picture of each, in that script's JSON
// shape, so layout_compare.py can score them against reference.json.
//
// The pages are reached the way scripts/gui-screenshots.cjs reaches them: a
// fresh synthetic run, trips booked through the Agent MCP tools, Infra events
// for a delay and a gate change, then the pages in Chrome. layout_facts.py's
// --click cannot book a trip or apply an event, which the seats and status
// pages need, so this script does what the skill describes for such states:
// reach the state, evaluate FACTS, save the result and a picture.
//
// Run from the repository root after `npm ci`:
//   PALE_BROWSER_CHANNEL=chrome node apps/paleair/scripts/layout-candidate.cjs [--out apps/paleair/evidence/layout]
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { openTour } = require('./gui-screenshots.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : dflt; };
const OUT = path.resolve(arg('out', path.join(ROOT, 'apps/paleair/evidence/layout')));
// The window the united.com references were read in.
const VIEWPORT = { width: 1512, height: 772 };
const SETTLE_MS = 1200; // layout_facts.py's default
const SKILL = path.join(ROOT, 'skills/env/skills/gui-layout-compare/scripts/layout_facts.py');
const FACTS = /^FACTS = r"""([\s\S]*?)"""$/m.exec(fs.readFileSync(SKILL, 'utf8'))[1];

// layout_facts.py's shot_name: NAME-sha256(NAME).jpg
const shotName = (name) => name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) + '-' + crypto.createHash('sha256').update(name).digest('hex') + '.jpg';

async function main() {
  const { browser, page, pages, problems, virtualNow, close } = await openTour({ run: 'layout-compare' });
  const browserVersion = browser.version();
  const tour = Object.fromEntries(pages.map(([name, state, go]) => [name, { state, go }]));
  const idle = () => page.locator('#app[aria-busy="false"]').waitFor({ state: 'attached' });
  // Each scored pair: its name in reference.json, the state shown, and how to
  // reach it. "review" stops once the fare is chosen, before any payment or
  // price review, as on united.com, where nothing was typed in.
  const pairs = [
    ['home', tour.home.state, tour.home.go],
    ['results', tour.results.state, tour.results.go],
    ['details', tour['results-details'].state, tour['results-details'].go],
    ['seats', tour.seats.state, tour.seats.go],
    ['review', 'Review trip and pay, Standard fare chosen, nothing else chosen yet', async () => {
      await page.goto(page.url().split('/').slice(0, 3).join('/') + '/flights?from=HBC&to=PNR&depart=2027-02-22&travelers=1');
      await idle();
      await page.getByRole('button', { name: /^From \$[0-9,.]+ Standard/ }).first().click();
      await idle();
      await page.getByRole('heading', { name: 'Review trip and pay' }).waitFor();
    }],
    ['status', tour.status.state, tour.status.go],
  ];
  const shotsDir = path.join(OUT, 'shots-app');
  fs.mkdirSync(shotsDir, { recursive: true });
  const got = {}, states = {};
  try {
    for (const [name, state, go] of pairs) {
      await page.setViewportSize(VIEWPORT);
      await go();
      try { await page.waitForLoadState('networkidle', { timeout: 20000 }); } catch { /* measure as it is */ }
      await page.evaluate(() => document.fonts.ready);
      // Scroll through the page once, as the united.com pages were scrolled for
      // their pictures, so lazily loaded photos load; then wait for them.
      await page.evaluate(async () => {
        for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
        window.scrollTo(0, 0);
        await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
      });
      await page.waitForTimeout(SETTLE_MS);
      const facts = await page.evaluate('(' + FACTS + ')()');
      const file = shotName(name);
      await page.screenshot({ path: path.join(shotsDir, file), fullPage: true, type: 'jpeg', quality: 70, clip: { x: 0, y: 0, width: facts.viewport, height: Math.min(2400, facts.scroll_h) } });
      // The access token is in the hash of the first URL only; record the route.
      facts.url = 'http://127.0.0.1' + new URL(facts.url).pathname + new URL(facts.url).search;
      facts.shot = path.relative(OUT, path.join(shotsDir, file));
      got[name] = facts;
      states[name] = state;
      console.log(name.padEnd(8), 'top', facts.top.h, 'columns', facts.columns.n, 'content', facts.content?.x, facts.content?.w, 'cards', facts.cards ? facts.cards.cols + 'x' + facts.cards.w : '-', 'rows', facts.rows ? facts.rows.w + 'x' + facts.rows.h : '-', '|', state);
    }
  } finally {
    await close();
  }
  fs.writeFileSync(path.join(OUT, 'candidate.json'), JSON.stringify(got, null, 2) + '\n');
  const APP = path.join(ROOT, 'apps/paleair');
  let commit = 'unknown', dirty = null;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: APP, encoding: 'utf8' }).trim();
    // The App's own files; the evidence being written is not counted.
    dirty = execFileSync('git', ['status', '--porcelain', '--', '.', ':(exclude)evidence'], { cwd: APP, encoding: 'utf8' }).trim() !== '';
  } catch { /* not a git checkout */ }
  const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
  fs.writeFileSync(path.join(OUT, 'candidate-run.json'), JSON.stringify({
    captured_at: new Date().toISOString(),
    app: { id: 'paleair', version: app.version, commit, uncommitted_changes: dirty },
    host: 'runtime/web/server.cjs', runtime: JSON.parse(fs.readFileSync(path.join(ROOT, 'runtime/package.json'), 'utf8')).version,
    script: 'apps/paleair/scripts/layout-candidate.cjs', viewport: VIEWPORT, settle_ms: SETTLE_MS,
    browser: (process.env.PALE_BROWSER_CHANNEL || 'chromium') + ' ' + browserVersion, node: process.version,
    run: { name: 'layout-compare', registry: 'apps/paleair.registry.json', virtual_now: virtualNow, account: 'seed account (synthetic travelers trv-1 to trv-4, payment labels pl-*)' },
    states, problems,
  }, null, 2) + '\n');
  if (problems.length) { console.error('page problems: ' + problems.join(' | ')); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exit(1); });
