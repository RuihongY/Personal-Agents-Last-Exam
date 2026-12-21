'use strict';
// Screenshots of every PaleAir web page, for the GUI evidence and the README.
//
// Starts the public Host on a fresh synthetic run (Run A's clock: Mon, Feb 15,
// 2027, 8:00 AM in Harbor City), books a few trips through the Agent MCP tools,
// applies Infra events (a delay, a schedule change with an offer), and walks the
// pages in Chromium. Each page is captured at a phone, a narrow (tablet) and a
// desktop width as a full-page PNG; manifest.json records the App commit,
// Host, browser, viewport, run and the state of each shot.
//
// Run from the repository root after `npm ci`:
//   node apps/paleair/scripts/gui-screenshots.cjs [--out DIR] [--widths phone,narrow,desktop] [--only name,name]
// Default output: .artifacts/paleair-gui-shots/. Set PALE_BROWSER_CHANNEL=chrome
// to use an installed Chrome instead of Playwright's Chromium.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const APP = path.resolve(__dirname, '..');
const { start } = require(path.join(ROOT, 'runtime/web/server.cjs'));
const { Client } = require(path.join(ROOT, 'runtime/client.cjs'));
const REGISTRY = path.join(ROOT, 'apps/paleair.registry.json');
const { chromium } = require('playwright');

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : dflt; };
const OUT = path.resolve(arg('out', path.join(ROOT, '.artifacts/paleair-gui-shots')));
const VIEWPORTS = { phone: { width: 390, height: 844 }, narrow: { width: 768, height: 1024 }, desktop: { width: 1280, height: 900 } };
const WIDTHS = arg('widths', 'phone,narrow,desktop').split(',');
const ONLY = arg('only', '') ? new Set(arg('only').split(',')) : null;
const RUN = 'gui-screenshots';

// A fresh run with synthetic trips, a browser page signed in to it, and the list
// of page states to visit. Used by this script, by scripts/gui-demos.cjs and
// by tests/gui-design.cjs.
async function openTour({ run = RUN } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paleair-gui-shots-'));
  const host = await start({ app: 'paleair', registry: REGISTRY, stateDir, run });
  const agent = new Client('paleair', 'agent', run, stateDir, 'gui-shots-agent', { registry: REGISTRY });
  const infra = new Client('paleair', 'infra', run, stateDir, 'gui-shots-infra', { registry: REGISTRY });
  await agent.initialize();
  await infra.initialize();
  const browser = await chromium.launch({ headless: true, ...(process.env.PALE_BROWSER_CHANNEL ? { channel: process.env.PALE_BROWSER_CHANNEL } : {}) });
  const token = new URLSearchParams(host.accessUrl.split('#')[1]).get('access');
  let n = 0;
  const ok = (r, what) => { if (!['ok', 'committed'].includes(r.status)) throw new Error(what + ': ' + r.status + ' ' + r.message); return r; };
  const read = async (tool, args = {}) => ok(await agent.call('paleair.' + tool, args), tool);
  const write = async (tool, args) => {
    const { version } = await agent.call('paleair.trips.list', {});
    return ok(await agent.call('paleair.' + tool, { ...args, expected_version: version, request_id: 'shots-' + (++n) }), tool);
  };
  const event = async (operation, payload) => {
    const snap = await infra.call('env.snapshot', {});
    ok(await infra.call('env.apply_event', { event: { event_id: 'ev-shots-' + (++n), at: snap.snapshot.virtual_now, operation, payload }, expected_version: snap.version }), operation);
  };
  const nonstop = async (from, to, date, travelers, ret, leg = 'outbound') => {
    const r = await read('flights.search', { origin: from, destination: to, depart_date: date, travelers, ...(ret ? { return_date: ret } : {}) });
    return r[leg].options.find((x) => x.stops === 0 && x.flights[0].operating_carrier.code === 'PA' && !x.flights[0].codeshare);
  };
  const book = async (from, to, date, travelers, ret) => {
    const slices = [{ listing_ids: [(await nonstop(from, to, date, travelers.length, ret)).flights[0].listing_id] }];
    if (ret) slices.push({ listing_ids: [(await nonstop(from, to, date, travelers.length, ret, 'return')).flights[0].listing_id] });
    const p = await write('bookings.preview', { slices, fare_brand: 'standard', traveler_ids: travelers, payment_label_id: 'pl-visa-4417', credit_ids: [] });
    return (await write('bookings.confirm', { preview_id: p.preview.preview_id })).trip;
  };
  const shift = (iso, minutes) => {
    const m = /^(.*)([+-]\d{2}:\d{2})$/.exec(iso);
    const off = (m[2][0] === '-' ? -1 : 1) * (Number(m[2].slice(1, 3)) * 60 + Number(m[2].slice(4)));
    return new Date(Date.parse(iso) + (off + minutes) * 60000).toISOString().slice(0, 19) + m[2];
  };

  // ---------- Synthetic state ----------
  // Round trip with two travelers (trip details, seats, change, cancel, corrections, split).
  const round = await book('HBC', 'PNR', '2027-02-20', ['trv-1', 'trv-2'], '2027-02-24');
  const out = round.slices[0].segments[0];
  await event('paleair.flight.delayed', { flight_id: 'op-' + out.listing_id, new_departure: shift(out.departs_at, 50), new_arrival: shift(out.arrives_at, 50) });
  await event('paleair.gate.changed', { flight_id: 'op-' + out.listing_id, gate: 'B7' });
  // Tomorrow morning's flight: check-in is open.
  const soon = await book('HBC', 'PNR', '2027-02-16', ['trv-3']);
  // A schedule change with PaleAir's offer.
  const moved = await book('PNR', 'HBC', '2027-02-27', ['trv-4']);
  const mSeg = moved.slices[0].segments[0];
  await event('paleair.schedule.changed', { flight_id: 'op-' + mSeg.listing_id, new_departure: shift(mSeg.departs_at, 90), new_arrival: shift(mSeg.arrives_at, 90), offer: { offer_id: 'of-shots-1', alternatives: ['PA217-2027-02-27'], expires_at: '2027-02-26T18:00:00-07:00' } });
  const virtualNow = (await infra.call('env.snapshot', {})).snapshot.virtual_now;

  // ---------- Pages ----------
  const ctx = await browser.newContext({ viewport: VIEWPORTS.desktop, acceptDownloads: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const problems = [];
  page.on('pageerror', (e) => problems.push('script error: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
  const idle = () => page.locator('#app[aria-busy="false"]').waitFor({ state: 'attached' });
  const visit = async (p) => { await page.goto(host.url + p); await idle(); };
  await page.goto(host.url + '/#access=' + token);
  await idle();

  // Each entry: a name, a description of the state, and how to reach it. A
  // step that writes (purchase, check-in) runs once; widths only resize.
  const pages = [
    ['home', 'Home: book, my trips, flight status', () => visit('/')],
    ['results', 'Flight results, Harbor City to Pine Ridge, one traveler', () => visit('/flights?from=HBC&to=PNR&depart=2027-02-20&travelers=1')],
    ['results-details', 'Flight results with the first flight\'s details open', async () => {
      await visit('/flights?from=HBC&to=PNR&depart=2027-02-20&travelers=1');
      await page.locator('.details-toggle').first().click();
      await idle();
    }],
    ['results-compare', 'Compare fare types dialog', async () => {
      await visit('/flights?from=HBC&to=PNR&depart=2027-02-20&travelers=1');
      await page.getByRole('button', { name: 'Compare fare types' }).click();
      await page.getByRole('dialog').waitFor();
    }, { viewportOnly: true }],
    ['review', 'Review trip and pay, fare chosen, Visa selected, price reviewed', async () => {
      await visit('/flights?from=HBC&to=PNR&depart=2027-02-22&travelers=1');
      await page.getByRole('button', { name: /^From \$[0-9,.]+ Standard/ }).first().click();
      await idle();
      await page.getByRole('heading', { name: 'Review trip and pay' }).waitFor();
      await page.getByRole('radio', { name: /^Visa/ }).check();
      await page.getByRole('button', { name: 'Review price' }).click();
      await page.getByRole('button', { name: 'Purchase' }).waitFor();
    }],
    ['confirmation', 'Confirmation after a ticketed purchase', async () => {
      await page.getByRole('button', { name: 'Purchase' }).click();
      await idle();
      await page.locator('.locator strong').waitFor();
    }, { after: 'review' }],
    ['trips', 'My trips: upcoming trips', () => visit('/trips')],
    ['trip-details', 'Trip details: round trip, two travelers, outbound delayed 50 minutes, gate B7', () => visit('/trips/' + round.trip_id)],
    ['trip-correction', 'Trip details with the ticket correction form open', async () => {
      await visit('/trips/' + round.trip_id);
      await page.getByRole('button', { name: /^Correct name or details for / }).first().click();
    }],
    ['trip-split', 'Trip details with the split booking form open', async () => {
      await visit('/trips/' + round.trip_id);
      await page.getByRole('button', { name: 'Choose who moves' }).click();
    }],
    ['seats', 'Seats for the outbound flight', () => visit('/trips/' + round.trip_id + '/seats')],
    ['change', 'Change flight: flights on the booked date for the outbound flight', async () => {
      await visit('/trips/' + round.trip_id + '/change');
      await page.getByRole('button', { name: 'Find flights' }).click();
      await page.getByRole('button', { name: /^Preview change to / }).first().waitFor();
    }],
    ['change-preview', 'Change flight: price of the change previewed', async () => {
      await visit('/trips/' + round.trip_id + '/change');
      await page.getByRole('button', { name: 'Find flights' }).click();
      await page.getByRole('button', { name: /^Preview change to / }).first().click();
      await page.getByRole('button', { name: /^Confirm change|^Change flight/ }).first().waitFor();
    }],
    ['cancel', 'Cancel trip: refund reviewed before canceling', async () => {
      await visit('/trips/' + round.trip_id + '/cancel');
      await page.getByRole('button', { name: 'Review cancellation' }).click();
      await page.getByRole('button', { name: 'Cancel trip' }).last().waitFor();
    }],
    ['offer', 'PaleAir\'s offer after a schedule change', () => visit('/trips/' + moved.trip_id + '/offer')],
    ['checkin', 'Check-in open for tomorrow morning\'s flight', () => visit('/trips/' + soon.trip_id + '/checkin')],
    ['checkin-done', 'Check-in done, boarding pass ready', async () => {
      await page.getByRole('button', { name: /^Check in 1 traveler/ }).click();
      await page.getByText(/^Checked in: /).first().waitFor();
    }, { after: 'checkin' }],
    ['status', 'Flight status of a delayed flight with a new gate', () => visit('/status?flight=' + out.flight_number + '&date=2027-02-20')],
    ['account', 'Account: saved travelers, payment, credits, notices', () => visit('/account')],
  ];
  const close = async () => {
    await ctx.close();
    await browser.close();
    await agent.close();
    await infra.close();
    await host.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  };
  // gui-demos.cjs drives the same run further: it needs the Host, both
  // clients and the trips booked above.
  return { browser, page, pages, problems, virtualNow, close, host, agent, infra, token, shift, trips: { round, soon, moved } };
}

async function main() {
  for (const w of WIDTHS) if (!VIEWPORTS[w]) throw new Error('unknown width ' + w + ' (phone, narrow, desktop)');
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page, pages, problems, virtualNow, close } = await openTour();
  const shots = [];
  let commit = 'unknown', dirty = null;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: APP, encoding: 'utf8' }).trim();
    // The App's own files. Evidence (these screenshots and the other captures)
    // is output, not App code, so it is not counted.
    dirty = execFileSync('git', ['status', '--porcelain', '--', '.', ':(exclude)evidence', ':(exclude)' + path.relative(APP, OUT)], { cwd: APP, encoding: 'utf8' }).trim() !== '';
  } catch { /* not a git checkout */ }
  for (const [name, state, go, opts = {}] of pages) {
    if (ONLY && !ONLY.has(name) && !(opts.after && ONLY.has(opts.after))) continue;
    await page.setViewportSize(VIEWPORTS.desktop);
    await go();
    for (const w of WIDTHS) {
      await page.setViewportSize(VIEWPORTS[w]);
      await page.waitForTimeout(150);
      const file = name + '-' + w + '.png';
      if (!ONLY || ONLY.has(name)) {
        // Sticky boxes and modal backdrops follow the scroll position: capture
        // from the top, and a dialog as the screen shows it.
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: path.join(OUT, file), fullPage: !opts.viewportOnly });
        shots.push({ file, page: name, state, route: new URL(page.url()).pathname + new URL(page.url()).search, viewport: { name: w, ...VIEWPORTS[w] } });
      }
    }
    // Leave the page at desktop width for the next step.
    await page.setViewportSize(VIEWPORTS.desktop);
    process.stdout.write('.');
  }
  const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
  const manifest = {
    schema: 'paleair.gui-screenshots.v1',
    captured_at: new Date().toISOString(),
    app: { id: 'paleair', version: app.version, commit, uncommitted_changes: dirty },
    host: 'runtime/web/server.cjs', runtime: JSON.parse(fs.readFileSync(path.join(ROOT, 'runtime/package.json'), 'utf8')).version,
    browser: (process.env.PALE_BROWSER_CHANNEL || 'chromium') + ' ' + browser.version(), node: process.version,
    run: { name: RUN, registry: 'apps/paleair.registry.json', virtual_now: virtualNow, account: 'seed account (synthetic travelers trv-1 to trv-4, payment labels pl-*)' },
    script: 'apps/paleair/scripts/gui-screenshots.cjs',
    problems,
    shots,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await close();
  console.log('\n' + shots.length + ' screenshots in ' + path.relative(ROOT, OUT) + (problems.length ? '; problems: ' + problems.join(' | ') : ''));
  if (problems.length) process.exitCode = 1;
}

module.exports = { openTour, VIEWPORTS };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
