'use strict';
// End-to-end tests of the PaleAir web pages in a real browser. Chromium, driven
// by Playwright (pinned in the repository's package.json), uses the pages served
// by the public Host while an Agent MCP client, Infra events and the Infra clock
// act on the same PaleAir run.
//
// Covered: access and session loss; every built page with edge inputs in forms
// and addresses; bookings (ticketed, round trip with two travelers and travel
// credit, bank hold); live updates from agents and events; a write that meets a
// newer version; answers lost after PaleAir committed; double clicks; two
// browsers racing for the last seat; price changes before and during purchase;
// receipt and calendar files; schedule changes and delays; holds released by
// the clock; canceled and completed trips; seats (choose, swap, taken by another
// customer, Basic and held trips, departed flights); flight changes (charged,
// returned as credit, stale, lost answer, round-trip date order); cancellation
// by each fare's rule, at the end of the free 24 hours, of a hold and after an
// agent canceled first; PaleAir's offers (keep a new time, move at no charge,
// refund after a cancellation, decline a voluntary offer, a full flight, an
// agent answering first, an offer expiring, a lost answer); check-in (one
// traveler at a time, seats given at check-in, boarding passes, a window not
// yet open or closed by departure, held bookings and canceled flights, an agent
// first, a lost answer); flight status (on time, delayed, a new time,
// canceled, departed, arrived, partner-operated, gate changes and delays on
// the open page, unknown flights and odd addresses); the account (travelers
// added, edited and removed with edge inputs, a future birth date, an agent
// removing the traveler being edited, credits and notice settings checked
// against PaleAir); ticket corrections within and over PaleAir's limit and
// splitting a booking, each with a lost answer; untrusted text; reload, back,
// forward and quick navigation; a phone-sized screen. Every page is checked for
// script errors, console errors and unexpected failed requests.
//
// Run from the repository root after `npm ci`:
//   node --test apps/paleair/tests/gui-browser.cjs
// Playwright's own Chromium needs `npx playwright install chromium`; to use an
// installed Chrome instead, set PALE_BROWSER_CHANNEL=chrome. A JSON report and
// screenshots of each page go to .artifacts/paleair-gui/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../../..');
const APP = path.resolve(__dirname, '..');
const { start } = require(path.join(ROOT, 'runtime/web/server.cjs'));
const { Client } = require(path.join(ROOT, 'runtime/client.cjs'));
const REGISTRY = path.join(ROOT, 'apps/paleair.registry.json');
const OUT = path.resolve(process.env.PALE_GUI_REPORT_DIR || path.join(ROOT, '.artifacts/paleair-gui'));
let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* reported in before() */ }

const T = { timeout: 180000 };
const report = { schema: 'paleair.gui-browser.v1', started_at: new Date().toISOString(), node: process.version, browser: null, tests: [] };
let browser, stateDir, fmt, A;

// ---------- PaleAir runs: Host, Agent client, Infra client ----------
async function openRun(name) {
  const host = await start({ app: 'paleair', registry: REGISTRY, stateDir, run: name });
  const agent = new Client('paleair', 'agent', name, stateDir, 'gui-browser-agent', { registry: REGISTRY });
  const infra = new Client('paleair', 'infra', name, stateDir, 'gui-browser-infra', { registry: REGISTRY });
  await agent.initialize();
  await infra.initialize();
  let n = 0;
  const run = {
    name, host, agent, infra,
    token: new URLSearchParams(host.accessUrl.split('#')[1]).get('access'),
    async read(tool, args = {}) {
      const r = await agent.call('paleair.' + tool, args);
      assert.equal(r.status, 'ok', tool + ': ' + r.message);
      return r;
    },
    async write(tool, args) {
      const { version } = await agent.call('paleair.trips.list', {});
      const r = await agent.call('paleair.' + tool, { ...args, expected_version: version, request_id: 'agent-' + name + '-' + (++n) });
      assert.equal(r.status, 'committed', tool + ': ' + r.message);
      return r;
    },
    async event(operation, payload) {
      const snap = await infra.call('env.snapshot', {});
      const r = await infra.call('env.apply_event', { event: { event_id: 'ev-' + name + '-' + (++n), at: snap.snapshot.virtual_now, operation, payload }, expected_version: snap.version });
      assert.equal(r.status, 'committed', operation + ': ' + r.message);
    },
    async advance(to) {
      const snap = await infra.call('env.snapshot', {});
      const r = await infra.call('env.advance_time', { virtual_now: to, expected_version: snap.version, request_id: 'clock-' + name + '-' + (++n) });
      assert.equal(r.status, 'committed', 'advance_time: ' + r.message);
    },
    // Loads a new run's data again with a test's edit, for a premise the fixture
    // no longer has, keeping the clock and the run's own asset bundle. Use it
    // before anything is booked: the bundle counts the fixture's records.
    async edit(fn) {
      const snap = await infra.call('env.snapshot', {});
      const data = structuredClone(snap.snapshot.data);
      fn(data);
      const r = await infra.call('env.load_seed', { expected_version: snap.version, data, bundle: snap.snapshot.resources.bundle, request_id: 'seed-' + name + '-' + (++n) });
      assert.equal(r.status, 'ready', 'load_seed: ' + r.message);
    },
    async trips() { return (await run.read('trips.list', { include_past: true })).trips; },
    async trip(id) { return (await run.read('trips.get', { trip_id: id })).trip; },
    // A PaleAir-operated nonstop on a date, as search lists it (the nth of the day).
    async nonstop({ from = 'HBC', to = 'PNR', date, travelers = 1, leg = 'outbound', ret, nth = 0 }) {
      const args = { origin: from, destination: to, depart_date: date, travelers };
      if (ret) args.return_date = ret;
      const r = await run.read('flights.search', args);
      const o = r[leg].options.filter((x) => x.stops === 0 && x.flights[0].operating_carrier.code === 'PA' && !x.flights[0].codeshare)[nth];
      assert.ok(o, 'a PaleAir nonstop ' + from + '-' + to + ' on ' + date);
      return { o, listing: o.flights[0].listing_id, op: 'op-' + o.flights[0].listing_id, fare: (b) => o.fares.find((f) => f.fare_brand === b) };
    },
    async agentBook({ from, to, date, ret, brand = 'standard', travelers = ['trv-1'], label = 'pl-visa-4417', credits = [], nth = 0 }) {
      const out = await run.nonstop({ from, to, date, ret, travelers: travelers.length, nth });
      const slices = [{ listing_ids: [out.listing] }];
      if (ret) slices.push({ listing_ids: [(await run.nonstop({ from, to, date, ret, travelers: travelers.length, leg: 'return' })).listing] });
      const p = await run.write('bookings.preview', { slices, fare_brand: brand, traveler_ids: travelers, payment_label_id: label, credit_ids: credits });
      return (await run.write('bookings.confirm', { preview_id: p.preview.preview_id })).trip;
    },
    async close() { await agent.close(); await infra.close(); await host.close(); },
  };
  return run;
}

// ---------- Pages ----------
// Each page records script errors, console errors and failed requests; a test
// allows only the failures it causes on purpose (patterns in page.allowed).
async function newPage(context, allowed = []) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.problems = [];
  page.allowed = allowed;
  page.calls = [];
  const flag = (text) => { if (!page.allowed.some((re) => re.test(text))) page.problems.push(text); };
  page.on('pageerror', (e) => page.problems.push('script error: ' + e.message));
  // No page ever opens a dialog; one would mean injected script ran.
  page.on('dialog', (d) => { page.problems.push('dialog: ' + d.message()); d.dismiss().catch(() => {}); });
  page.on('console', (m) => { if (m.type() === 'error') flag('console: ' + m.text()); });
  page.on('requestfailed', (r) => {
    const err = r.failure()?.errorText || '';
    let body = null;
    try { body = r.postDataJSON(); } catch { /* not a call */ }
    // Leaving or reloading a page cancels the reads it had in flight (the
    // pages re-read PaleAir every few seconds); nothing is lost. A cancelled
    // write, which carries a request_id, is still a problem.
    if (err === 'net::ERR_ABORTED' && body?.name && !body.arguments?.request_id) return;
    flag('request failed: ' + r.url() + (body?.name ? ' (' + body.name + ')' : '') + ' ' + err);
  });
  page.on('response', async (r) => {
    if (r.status() >= 400) flag('HTTP ' + r.status() + ' ' + r.url());
    if (r.url().endsWith('/api/call') && r.request().method() === 'POST') {
      try { page.calls.push({ name: r.request().postDataJSON().name, status: (await r.json()).status }); } catch { /* aborted on purpose */ }
    }
  });
  return page;
}
// The access token travels in the fragment; an address that has its own
// fragment (/account#credits) is opened after the session cookie is set.
const visit = async (page, run, p) => {
  if (p.includes('#')) { await page.goto(run.host.url + '/#access=' + run.token); await idle(page); await page.goto(run.host.url + p); } else await page.goto(run.host.url + p + '#access=' + run.token);
  await idle(page);
};
// #app is aria-busy until the page has drawn its first data.
const idle = async (page) => {
  try { await page.locator('#app[aria-busy="false"]').waitFor({ state: 'attached' }); } catch (e) {
    throw new Error('page did not finish loading at ' + page.url() + ': ' + (await page.locator('main').innerText().catch(() => '(no main)')).slice(0, 200));
  }
};
// The pages re-read PaleAir on focus (and every few seconds).
const refresh = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const h1 = (page) => page.locator('main h1').first().innerText();
const see = (page, text, timeout) => page.getByText(text).first().waitFor({ timeout });
const seeAfterRefresh = async (page, text) => { await refresh(page); await see(page, text, 15000); };
const noProblems = (page) => assert.deepEqual(page.problems, [], 'page problems');
// A fare cell's name: "From $389.00 Main, 3 seats left at this price, PA214, Nonstop, departing 7:40 AM".
const fareButton = (page, brand, o) => page.getByRole('button', { name: new RegExp('^From \\$[\\d,.]+ ' + brand + '(, \\d+ seats? left at this price)?, ' + o.flights.map((f) => f.flight_number).join(' and ') + ', Nonstop, departing ' + fmt.fmtTime(o.departs_at) + '$') });
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
const checks = [];
const check = (name, ok = true) => { assert.ok(ok, name); checks.push(name); };
const sum = (xs) => xs.reduce((n, x) => n + x, 0);
const cents = (text) => Math.round(Number(text.replace(/[^\d.]/g, '')) * 100);
// Shift a local ISO time by minutes, keeping its UTC offset.
function shiftIso(iso, minutes) {
  const m = /^(.*)([+-]\d{2}:\d{2})$/.exec(iso);
  const sign = m[2][0] === '-' ? -1 : 1, off = sign * (Number(m[2].slice(1, 3)) * 60 + Number(m[2].slice(4)));
  const local = new Date(Date.parse(iso) + (off + minutes) * 60000).toISOString().slice(0, 19);
  return local + m[2];
}
// Seat map buttons, and where a traveler sits on a trip's flight per MCP.
const seat = (page, s) => page.locator('button.seat[aria-label^="Seat ' + s + ',"]');
const seatsOf = async (run, tripId, segmentId) => (await run.read('seats.map', { trip_id: tripId, segment_id: segmentId })).rows.flatMap((r) => r.seats);
async function seatOn(run, tripId, travelerId, sliceIndex = 0) {
  const t = await run.trip(tripId);
  const seg = t.slices.find((s) => s.slice_index === sliceIndex).segments[0];
  return t.travelers.find((x) => x.traveler_id === travelerId).coupons.find((c) => c.segment_id === seg.segment_id).seat;
}
const changeButton = (page, o) => page.getByRole('button', { name: new RegExp('^Preview change to ' + o.flights[0].flight_number + ' departing ' + fmt.fmtTime(o.departs_at) + ',') });
const asideText = (page) => page.locator('aside').innerText();
// Book through the pages from the results page to the confirmation.
async function bookInBrowser(page, run, { date, ret, travelers = 1, brand = 'Standard', card = /^Visa/, credits = [] }) {
  const out = await run.nonstop({ date, travelers, ret });
  const q = new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, travelers: String(travelers) });
  if (ret) q.set('return', ret);
  await visit(page, run, '/flights?' + q);
  await fareButton(page, brand, out.o).click();
  let back = null;
  if (ret) {
    back = await run.nonstop({ from: 'HBC', to: 'PNR', date, ret, travelers, leg: 'return' });
    await idle(page);
    await page.getByRole('heading', { name: /^Return on:/ }).waitFor();
    await fareButton(page, brand, back.o).click();
  }
  await idle(page);
  await page.getByRole('heading', { name: 'Review trip and pay' }).waitFor();
  await page.getByRole('radio', { name: card }).check();
  for (const c of credits) await page.getByRole('checkbox', { name: c }).check();
  await page.getByRole('button', { name: 'Review price' }).click();
  await page.getByRole('button', { name: 'Purchase' }).waitFor();
  const charged = cents(await page.locator('.price-table tr.total').last().locator('td').innerText());
  await page.getByRole('button', { name: 'Purchase' }).click();
  await idle(page);
  const locator = await page.locator('.locator strong').innerText();
  return { locator, charged, out, back };
}

test.before(async () => {
  assert.ok(chromium, 'Playwright is not installed: run `npm ci` at the repository root');
  fs.mkdirSync(OUT, { recursive: true });
  fmt = await import(pathToFileURL(path.join(__dirname, '../gui/format.mjs')).href);
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paleair-gui-browser-'));
  browser = await chromium.launch({ headless: true, ...(process.env.PALE_BROWSER_CHANNEL ? { channel: process.env.PALE_BROWSER_CHANNEL } : {}) });
  report.browser = browser.version();
  A = await openRun('gui-browser-a');
});
test.after(async () => {
  await A?.close();
  await browser?.close();
  report.finished_at = new Date().toISOString();
  report.checks = checks;
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  if (stateDir) fs.rmSync(stateDir, { recursive: true, force: true });
});
test.afterEach((t) => { report.tests.push({ name: t.name, passed: !t.error }); });

const desktop = () => browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });

// ---------- Access ----------
test('access: without the access link the page explains how to open it; a lost session is reported', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx, [/401/, /403/, /Access link required/]);
  await page.goto(A.host.url + '/trips');
  await idle(page);
  check('no session: the page asks for the access link', (await page.getByRole('alert').innerText()).includes('Open the access link'));
  await page.goto(A.host.url + '/#access=' + 'f'.repeat(64));
  await idle(page);
  check('wrong access token is refused', (await page.getByRole('alert').innerText()).includes('Open the access link'));
  await visit(page, A, '/trips');
  check('the access link opens My trips', (await h1(page)) === 'My trips');
  check('the token is removed from the address bar', !page.url().includes('access='));
  await page.reload();
  await idle(page);
  check('reload keeps the session (cookie)', (await h1(page)) === 'My trips');
  await ctx.clearCookies();
  await refresh(page);
  await page.locator('.refresh-error', { hasText: 'Open the access link again' }).waitFor();
  check('a lost session is reported on the open page, visibly, which stays usable to read');
  noProblems(page);
  await ctx.close();
});

// ---------- Edge inputs ----------
test('search form and page addresses: edge inputs give clear messages, never a broken page', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  await visit(page, A, '/');
  await shot(page, 'home');
  await page.locator('#from').selectOption('PNR');
  await page.locator('#to').selectOption('PNR');
  await page.getByRole('button', { name: 'Find flights' }).click();
  check('same From and To is refused in the form', (await page.locator('form .form-error').innerText()).includes('different airports'));
  await page.locator('#to').selectOption('HBC');
  await page.locator('#depart').fill('2027-02-25');
  await page.locator('#return').fill('2027-02-20');
  await page.getByRole('button', { name: 'Find flights' }).click();
  // The return field's minimum is the departure date, so the browser itself stops the form.
  check('return before departure is refused in the form', await page.locator('#return').evaluate((e) => e.validity.rangeUnderflow) && new URL(page.url()).pathname === '/');
  await page.locator('#depart').fill('2000-01-01');
  await page.locator('#return').fill('');
  await page.getByText('One-way', { exact: true }).click();
  await page.getByRole('button', { name: 'Find flights' }).click();
  check('a departure before the sale window is refused in the form', await page.locator('#depart').evaluate((e) => e.validity.rangeUnderflow) && new URL(page.url()).pathname === '/');
  await page.getByRole('button', { name: 'Swap origin and destination' }).click();
  check('swap exchanges the airports', (await page.locator('#from').inputValue()) === 'HBC' && (await page.locator('#to').inputValue()) === 'PNR');

  const base = { from: 'HBC', to: 'PNR', depart: '2027-02-22' };
  const flights = (extra) => '/flights?' + new URLSearchParams({ ...base, ...extra });
  for (const t of ['0', '7', 'abc', '2.5', '-1', '1e1']) {
    await visit(page, A, flights({ travelers: t }));
    check('travelers=' + t + ' in the address is explained', (await page.getByRole('alert').innerText()).includes('whole number from 1 to 6'));
  }
  await visit(page, A, '/flights?to=PNR&depart=2027-02-22');
  check('a results address without From is explained', (await page.getByRole('alert').innerText()).includes('missing where or when'));
  for (const [extra, label, says] of [[{ to: 'HBC' }, 'same airports', 'same airport for From and To'], [{ from: 'ZZZ' }, 'unknown airport', 'does not fly to an airport with the code "ZZZ"'],
    [{ from: 'hbc' }, 'lower-case code', null], [{ depart: 'not-a-date' }, 'bad date', 'departure date in the link is not a date'], [{ depart: '2027-02-30' }, 'impossible date', 'departure date in the link is not a date'],
    [{ return: '2027-02-20' }, 'return before departure', 'return date in the link is before the departure date'], [{ return: '2027-13-01' }, 'bad return date', 'return date in the link is not a date']]) {
    await visit(page, A, flights(extra));
    if (says) check('results address with ' + label + ' is explained', (await page.getByRole('alert').innerText()).includes(says) && (await h1(page)) === 'This link does not work');
    else check('results address with a ' + label + ' is read as the airport', (await page.getByRole('heading', { name: /^Depart on:/ }).count()) === 1);
  }
  await visit(page, A, flights({ depart: '2000-01-01' }));
  await see(page, 'No flights are on sale for this date.');
  check('a date outside the schedule shows no flights');
  await visit(page, A, flights({ stops: 'bogus', sort: 'bogus', carrier: 'XX', time: 'bogus' }));
  await page.getByRole('heading', { name: /^Depart on:/ }).waitFor();
  check('unknown filter values in the address are ignored or show an empty list, not an error', (await page.locator('.empty, .fare-grid').count()) > 0);
  check('an airline in the address with no flights stays shown as the chosen filter', (await page.locator('option:checked', { hasText: 'XX (no flights)' }).count()) === 1);

  const review = (extra) => '/book/review?' + new URLSearchParams({ ...base, travelers: '1', brand: 'standard', out: 'x', ...extra });
  await visit(page, A, '/book/review?' + new URLSearchParams(base));
  check('a review address without the chosen flight is explained', (await page.getByRole('alert').innerText()).includes('missing the chosen flight'));
  await visit(page, A, review({}));
  await see(page, 'Departing flight is no longer on sale.');
  check('a review address with an unknown flight says it is not on sale');
  const pick = await A.nonstop({ date: '2027-02-22' });
  await visit(page, A, review({ out: pick.o.option_id, brand: 'nope' }));
  await see(page, 'does not sell a fare called "nope"');
  check('a review address with an unknown fare brand is explained');
  check('nothing can be reviewed for an unknown fare', await page.getByRole('button', { name: 'Review price' }).isDisabled());
  await visit(page, A, review({ out: pick.o.option_id, travelers: '6' }));
  await see(page, /Only \d travelers are saved/);
  check('more travelers than are saved: price review stays disabled', await page.getByRole('button', { name: 'Review price' }).isDisabled());
  await visit(page, A, review({ out: pick.o.option_id, depart: 'nope' }));
  check('a review address PaleAir rejects is explained', (await h1(page)) === 'This link does not work');

  await visit(page, A, '/trips/NOPE42');
  check('unknown trip', (await h1(page)) === 'Trip not found');
  // (No dot in the address: the Host serves a last segment with a dot as a file name.)
  await visit(page, A, '/trips/' + encodeURIComponent('<img src=x onerror=alert(1)>'));
  check('a trip address with markup is shown as text', (await page.getByRole('alert').innerText()).includes('<img src=x onerror=alert(1)>') && (await page.locator('main img').count()) === 0);
  await visit(page, A, '/trips/' + 'X'.repeat(300));
  check('an over-long trip address is a missing trip', (await h1(page)) === 'Trip not found');
  await visit(page, A, '/trips/a/b/c');
  check('unknown page', (await h1(page)) === 'Page not found');
  await visit(page, A, '/trips/NOPE42/confirmation');
  check('confirmation of an unknown trip', (await h1(page)) === 'Trip not found');
  await visit(page, A, '/trips?view=bogus');
  check('unknown My trips view falls back to Upcoming', (await page.locator('.tabs a[aria-current="page"]').innerText()).startsWith('Upcoming'));

  const find = async (value) => {
    await page.getByLabel('Find a trip by confirmation number').fill(value);
    await page.getByRole('button', { name: 'Find trip' }).click();
  };
  await find('');
  check('find: empty', (await page.locator('.find-trip .form-error').innerText()) === 'Enter a confirmation number.');
  await find('   ');
  check('find: blanks', (await page.locator('.find-trip .form-error').innerText()) === 'Enter a confirmation number.');
  await find('zzzzzz');
  await see(page, 'No trip on this account has confirmation number zzzzzz.');
  check('find: unknown number');
  await find('<b>x</b>');
  await see(page, 'No trip on this account has confirmation number <b>x</b>.');
  check('find: markup is shown as text');
  const seedTrip = (await A.trips()).find((t) => t.status === 'ticketed');
  await find(' ' + seedTrip.record_locator.toLowerCase() + ' ');
  await idle(page);
  await page.getByRole('heading', { name: 'Trip summary' }).waitFor();
  check('find: a lower-case number with blanks opens the trip at its own address', page.url().endsWith('/trips/' + seedTrip.trip_id));
  await page.getByRole('link', { name: '‹ My trips' }).click();
  await idle(page);
  check('the find field accepts at most 100 characters', (await page.getByLabel('Find a trip by confirmation number').getAttribute('maxlength')) === '100');
  noProblems(page);
  await ctx.close();
});

// ---------- Booking ----------
test('booking: a one-way Visa booking is ticketed, listed in My trips and identical over MCP', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const before = (await A.trips()).length;
  const { locator, charged } = await bookInBrowser(page, A, { date: '2027-02-23' });
  await see(page, 'Your trip is booked');
  await shot(page, 'confirmation-ticketed');
  const t = await A.trip(locator);
  check('the booking is ticketed for the Agent too', t.status === 'ticketed' && t.travelers.every((x) => x.ticket_number));
  check('the amount shown before purchase is the amount charged', t.paid_cents === charged);
  check('exactly one trip was added', (await A.trips()).length === before + 1);
  await page.getByRole('link', { name: 'View trip details' }).click();
  await idle(page);
  await see(page, t.travelers[0].ticket_number);
  check('trip details show the ticket', (await page.locator('.locator strong').innerText()) === locator);
  await shot(page, 'trip-details');
  await page.getByRole('link', { name: '‹ My trips' }).click();
  await idle(page);
  check('My trips lists the new trip as upcoming', await page.locator('article[data-trip="' + t.trip_id + '"]').getByText('TICKETED').isVisible());
  await shot(page, 'my-trips');
  await page.goBack();
  await idle(page);
  check('back returns to the trip', page.url().endsWith('/trips/' + t.trip_id) && (await page.locator('.locator strong').innerText()) === locator);
  await page.goForward();
  await idle(page);
  check('forward returns to My trips', (await h1(page)) === 'My trips');
  noProblems(page);
  await ctx.close();
});

test('booking: a round trip for two with travel credit charges the card only the rest', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const credit = (await A.read('credits.list')).credits.find((c) => c.status === 'usable' && c.traveler_id === 'trv-1');
  const { locator, charged } = await bookInBrowser(page, A, { date: '2027-02-24', ret: '2027-02-26', travelers: 2, credits: [/for Ana Morales/] });
  const t = await A.trip(locator);
  check('round trip with both travelers', t.trip_type === 'round_trip' && t.travelers.length === 2 && t.slices.length === 2);
  check('the credit was used for its traveler', t.travel_credit_used.length === 1 && t.travel_credit_used[0].credit_id === credit.credit_id);
  check('the card paid the total minus the credit', charged === t.paid_cents && t.paid_cents === sum(t.charges.map((c) => c.amount_cents)));
  const after = (await A.read('credits.list')).credits.find((c) => c.credit_id === credit.credit_id);
  check('the credit no longer offers the used amount', after.remaining_cents < credit.remaining_cents);
  await page.getByRole('link', { name: 'View trip details' }).click();
  await idle(page);
  await see(page, 'was paid with travel credit');
  check('trip details name the travel credit part');
  noProblems(page);
  await ctx.close();
});

test('bank hold: on hold, not ticketed and nothing charged, until a bank approval event tickets it on the open page', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const { locator } = await bookInBrowser(page, A, { date: '2027-02-25', brand: 'Flex', card: /^Mastercard/ });
  await see(page, 'Your booking is on hold: not ticketed yet');
  await shot(page, 'confirmation-on-hold');
  const held = await A.trip(locator);
  check('held trip has no ticket and no charge', held.status === 'on_hold' && held.paid_cents === 0 && held.travelers.every((x) => !x.ticket_number));
  await page.getByRole('link', { name: 'View trip details' }).click();
  await idle(page);
  await see(page, 'Nothing is charged while your bank verifies the booking.');
  check('a held trip offers no bag or service changes', (await page.getByRole('button', { name: 'Confirm bags' }).count()) === 0 && (await page.getByRole('button', { name: /^Request service for / }).count()) === 0);
  check('a held trip can be canceled', await page.getByRole('link', { name: 'Cancel booking' }).isVisible());
  await A.event('paleair.payment.verified', { payment_label_id: 'pl-mc-2210' });
  await seeAfterRefresh(page, 'Payment and receipts');
  await page.locator('.trip-head .badge', { hasText: 'TICKETED' }).waitFor({ timeout: 15000 });
  check('the open page shows the ticket after the bank event', (await A.trip(locator)).status === 'ticketed');
  noProblems(page);
  await ctx.close();
});

// ---------- Changes while the person is deciding ----------
test('price and seats change while reviewing: the preview is dropped, a stale purchase charges nothing', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const date = '2027-02-27';
  const pick = await A.nonstop({ date });
  const reviewUrl = '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, travelers: '1', brand: 'standard', out: pick.o.option_id });
  await visit(page, A, reviewUrl);
  await shot(page, 'review');
  await page.getByRole('button', { name: 'Review price' }).click();
  await page.getByRole('button', { name: 'Purchase' }).waitFor();
  await A.event('paleair.fare.changed', { flight_id: pick.op, fare_brand: 'standard', base_fare_cents: 25000 });
  await seeAfterRefresh(page, 'The flights, fare or credits changed since you reviewed the price. Review it again.');
  check('a fare change drops the open preview');
  const before = (await A.trips()).length;
  await page.getByRole('button', { name: 'Review price' }).click();
  await page.getByRole('button', { name: 'Purchase' }).waitFor();
  // The fare changes between "Purchase" and PaleAir receiving it.
  let armed = true;
  await page.route('**/api/call', async (route) => {
    if (armed && route.request().postDataJSON().name === 'paleair.bookings.confirm') {
      armed = false;
      await A.event('paleair.fare.changed', { flight_id: pick.op, fare_brand: 'standard', base_fare_cents: 26000 });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Purchase' }).click();
  await page.getByRole('button', { name: 'Review price' }).waitFor();
  await page.unroute('**/api/call');
  check('PaleAir refused the purchase as stale', page.calls.some((c) => c.name === 'paleair.bookings.confirm' && c.status === 'preview_stale'));
  check('the refusal is shown', (await page.locator('.price-box .form-error').first().innerText()).length > 5);
  check('nothing was booked', (await A.trips()).length === before);
  const left = (await A.nonstop({ date })).fare('standard').seats_left;
  await A.event('paleair.seats.sold', { flight_id: pick.op, fare_brand: 'standard', seats: left });
  await seeAfterRefresh(page, 'There are not enough seats left at this fare for 1 traveler.');
  check('sold out while reviewing: price review is disabled', await page.getByRole('button', { name: 'Review price' }).isDisabled());
  noProblems(page);
  await ctx.close();
});

test('two browsers race for the last seat: one booking, the other is refused with nothing charged', T, async () => {
  const date = '2027-02-26';
  const pick = await A.nonstop({ date });
  const left = pick.fare('flex').seats_left;
  if (left > 1) await A.event('paleair.seats.sold', { flight_id: pick.op, fare_brand: 'flex', seats: left - 1 });
  const url = '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, travelers: '1', brand: 'flex', out: pick.o.option_id });
  const [c1, c2] = [await desktop(), await desktop()];
  const [p1, p2] = [await newPage(c1), await newPage(c2)];
  for (const p of [p1, p2]) {
    await visit(p, A, url);
    await p.getByRole('button', { name: 'Review price' }).click();
    await p.getByRole('button', { name: 'Purchase' }).waitFor();
  }
  const before = (await A.trips()).length;
  await p1.getByRole('button', { name: 'Purchase' }).click();
  await idle(p1);
  await see(p1, 'Your trip is booked');
  // The second page either notices on its own refresh that the seat is gone, or
  // its purchase is refused; both must leave nothing booked or charged.
  const purchase = p2.getByRole('button', { name: 'Purchase' });
  if (await purchase.isVisible()) {
    await purchase.click();
    await p2.getByRole('button', { name: 'Review price' }).waitFor();
    check('the second purchase was refused', p2.calls.some((c) => c.name === 'paleair.bookings.confirm' && c.status === 'preview_stale'));
  } else check('the second page dropped its preview when the seat was sold', await p2.getByText('changed since you reviewed the price').isVisible());
  await refresh(p2);
  await see(p2, 'There are not enough seats left at this fare for 1 traveler.', 15000);
  check('exactly one booking for the last seat', (await A.trips()).length === before + 1);
  noProblems(p1);
  noProblems(p2);
  await c1.close();
  await c2.close();
});

test('lost answers and double clicks: a purchase and a bag fee happen once', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx, [/ERR_FAILED/, /api\/call/]);
  const date = '2027-02-28';
  const pick = await A.nonstop({ date });
  await visit(page, A, '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, travelers: '1', brand: 'standard', out: pick.o.option_id }));
  await page.getByRole('button', { name: 'Review price' }).click();
  await page.getByRole('button', { name: 'Purchase' }).waitFor();
  const before = (await A.trips()).length;
  // PaleAir commits the purchase, then the connection drops before the answer.
  let dropped = false;
  await page.route('**/api/call', async (route) => {
    if (!dropped && route.request().postDataJSON().name === 'paleair.bookings.confirm') { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
  });
  await page.getByRole('button', { name: 'Purchase' }).click();
  await see(page, 'The connection was interrupted before PaleAir answered.');
  check('a lost answer is reported, and the trip already exists', (await A.trips()).length === before + 1);
  check('the reviewed price stays and the button says the same request is sent', await page.getByRole('button', { name: 'Purchase (send again)' }).isVisible());
  await page.unroute('**/api/call');
  // The page looks for the booking by its request id on its next refresh.
  await refresh(page);
  await see(page, 'Your trip is booked', 15000);
  check('the page found the booking PaleAir made: one trip', (await A.trips()).length === before + 1);
  check('nothing was sent again', page.calls.filter((c) => c.name === 'paleair.bookings.confirm').length === 0);
  const locator = await page.locator('.locator strong').innerText();
  // The confirmation replaced the review page in the history, so Back leaves it.
  await page.goBack();
  await page.waitForLoadState();
  check('Back after a purchase does not reopen the price that was bought', !page.url().includes('/book/review'));
  const trip = await A.trip(locator);
  check('one booking charge', trip.charges.filter((c) => c.kind === 'booking').length === 1);

  // Double click on Purchase books once.
  await visit(page, A, '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, travelers: '1', brand: 'flex', out: pick.o.option_id }));
  await page.getByRole('button', { name: 'Review price' }).click();
  await page.getByRole('button', { name: 'Purchase' }).waitFor();
  const n2 = (await A.trips()).length;
  await page.getByRole('button', { name: 'Purchase' }).dblclick();
  await idle(page);
  await see(page, 'Your trip is booked');
  check('a double click books once', (await A.trips()).length === n2 + 1);

  // A bag fee whose answer is lost is charged once.
  await visit(page, A, '/trips/' + trip.trip_id);
  await page.getByLabel('Checked bags for ' + trip.travelers[0].name).selectOption('1');
  dropped = false;
  await page.route('**/api/call', async (route) => {
    if (!dropped && route.request().postDataJSON().name === 'paleair.bags.set') { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
  });
  await page.getByRole('button', { name: 'Confirm bags' }).click();
  await see(page, 'the trip history shows the change was made');
  await page.unroute('**/api/call');
  check('a lost answer PaleAir committed is reported as done, and the bag choice is closed', (await page.getByRole('button', { name: 'Confirm bags' }).count()) === 0);
  const after = await A.trip(trip.trip_id);
  check('one bag charge after a lost answer', after.charges.filter((c) => c.kind === 'bags').length === 1 && after.travelers[0].checked_bags === 1);
  noProblems(page);
  await ctx.close();
});

test('trip details: bags, services and notices; an agent writing at the same moment loses nothing', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const trip = await A.agentBook({ date: '2027-02-23', travelers: ['trv-1', 'trv-4'] });
  const ana = trip.travelers.find((x) => x.traveler_id === 'trv-1');
  await visit(page, A, '/trips');
  await see(page, trip.record_locator);
  check('a trip booked by the Agent appears in My trips');
  await visit(page, A, '/trips/' + trip.trip_id);
  await page.getByLabel('Checked bags for ' + ana.name).selectOption('2');
  await see(page, '$100.00 will be charged to Visa ending 4417 now.');
  check('the bag fee is shown before confirming (Standard: $45 + $55)');
  // The Agent changes the trip between the page's read and its write.
  let armed = true;
  await page.route('**/api/call', async (route) => {
    if (armed && route.request().postDataJSON().name === 'paleair.bags.set') {
      armed = false;
      await A.write('alerts.set', { trip_id: trip.trip_id, gate_changed: false });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Confirm bags' }).click();
  await see(page, 'now has 2 checked bags. $100.00 was charged to Visa ending 4417.');
  await page.unroute('**/api/call');
  check('the page met a newer version and wrote again', page.calls.some((c) => c.name === 'paleair.bags.set' && c.status === 'stale_version') && page.calls.some((c) => c.name === 'paleair.bags.set' && c.status === 'committed'));
  let t = await A.trip(trip.trip_id);
  check('both the bags and the Agent\'s change are kept', t.travelers.find((x) => x.traveler_id === 'trv-1').checked_bags === 2 && t.alerts.gate_changed === false);
  await page.getByLabel('Checked bags for ' + ana.name).selectOption('0');
  await see(page, 'Removing bags refunds nothing.');
  await page.getByRole('button', { name: 'Confirm bags' }).click();
  await see(page, 'now has 0 checked bags. Nothing was charged.');
  check('removing bags charges and refunds nothing', (await A.trip(trip.trip_id)).paid_cents === t.paid_cents);
  await page.getByLabel('Checked bags for ' + ana.name).selectOption('1');
  await page.getByRole('button', { name: 'Keep 0' }).click();
  check('a bag change can be abandoned', (await page.getByRole('button', { name: 'Confirm bags' }).count()) === 0);
  // An agent sets the same traveler's bags after the page was drawn: the page does not overwrite them.
  const bagCharges = (x) => x.charges.filter((c) => c.kind === 'bags').length;
  const before0 = bagCharges(await A.trip(trip.trip_id));
  await page.getByLabel('Checked bags for ' + ana.name).selectOption('2');
  const doneBags = await before(page, 'bags.set', () => A.write('bags.set', { trip_id: trip.trip_id, traveler_id: 'trv-1', checked_bags: 1 }));
  await page.getByRole('button', { name: 'Confirm bags' }).click();
  await see(page, 'This changed after the page was drawn');
  await doneBags();
  t = await A.trip(trip.trip_id);
  check('the agent\'s bags stand and the page charged nothing', t.travelers.find((x) => x.traveler_id === 'trv-1').checked_bags === 1 && bagCharges(t) === before0 + 1);
  await page.getByRole('button', { name: 'Confirm bags' }).waitFor({ state: 'detached' });
  check('the page drops the draft and shows the bags as they are now', (await page.getByLabel('Checked bags for ' + ana.name).inputValue()) === '1');

  const services = page.locator('.traveler-block', { hasText: ana.name });
  await services.getByRole('button', { name: /^Request service for / }).click();
  await see(page, 'Choose a service first.');
  check('a service request needs a service');
  await page.getByLabel('Special service for ' + ana.name).selectOption('WCHR');
  await services.getByRole('button', { name: /^Request service for / }).click();
  await see(page, 'Wheelchair to the gate is requested for ' + ana.name);
  // The status line announces the result first; the page then redraws from PaleAir.
  check('a service already requested is not offered again', await page.getByLabel('Special service for ' + ana.name).locator('option[value="WCHR"]').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));
  // An agent requests the same service after the page was drawn: PaleAir's refusal is shown.
  await page.getByLabel('Special service for ' + ana.name).selectOption('BLND');
  const done = await before(page, 'services.request', () => A.write('services.request', { trip_id: trip.trip_id, traveler_id: 'trv-1', service_code: 'BLND' }));
  await services.getByRole('button', { name: /^Request service for / }).click();
  await services.locator('.form-error', { hasText: 'already requested' }).waitFor();
  await done();
  check('a duplicate request made elsewhere first shows PaleAir\'s refusal', await services.locator('.form-error', { hasText: 'already requested' }).isVisible());
  check('the agent\'s request is listed after the refusal', await services.getByRole('button', { name: /^Cancel request for Assistance for a blind/ }).isVisible());
  await services.getByRole('button', { name: /^Cancel request for Wheelchair to the gate/ }).click();
  await see(page, 'Wheelchair to the gate was canceled for ' + ana.name);
  t = await A.trip(trip.trip_id);
  const svc = t.travelers.find((x) => x.traveler_id === 'trv-1').services;
  check('one service was canceled and the other is still requested', svc.find((s) => s.code === 'WCHR').status === 'canceled' && svc.find((s) => s.code === 'BLND').status === 'requested' && svc.length === 2);
  await page.getByRole('checkbox', { name: 'Delay notices' }).uncheck();
  await see(page, 'Delay notices off.');
  check('delay notices turned off', (await A.trip(trip.trip_id)).alerts.flight_delayed === false);
  await page.locator('details.notice summary').first().click();
  check('notices open', await page.locator('details.notice[open] p').first().isVisible());
  noProblems(page);
  await ctx.close();
});

test('files: the receipt PDF and the calendar file download from trip details', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const trip = (await A.trips()).find((t) => t.status === 'ticketed');
  await visit(page, A, '/trips/' + trip.trip_id);
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF' }).first().click()]);
  check('receipt file name', pdf.suggestedFilename().endsWith('.pdf'));
  check('receipt is a PDF', fs.readFileSync(await pdf.path()).subarray(0, 5).toString() === '%PDF-');
  const seg = trip.slices[0].segments[0];
  const [ics] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Add ' + seg.flight_number + ' to calendar (.ics)' }).click()]);
  check('calendar file', ics.suggestedFilename().endsWith('.ics') && fs.readFileSync(await ics.path(), 'utf8').includes('BEGIN:VCALENDAR'));
  noProblems(page);
  await ctx.close();
});

test('disruptions: a schedule change with an offer and a delay show on the open trip page', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const trips = await A.trips();
  const pnr = trips.find((t) => t.slices[0]?.segments[0]?.listing_id === 'PA218-2027-02-22');
  await visit(page, A, '/trips/' + pnr.trip_id);
  check('chosen seats are shown', await page.getByRole('cell', { name: '10A' }).first().isVisible());
  await A.event('paleair.schedule.changed', { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T19:40:00-07:00', new_arrival: '2027-02-22T21:25:00-08:00', offer: { offer_id: 'of-gui-1', alternatives: ['PA214-2027-02-22', 'PA220-2027-02-23'], expires_at: '2027-02-20T18:00:00-07:00' } });
  await seeAfterRefresh(page, 'PaleAir changed the time of a flight on this trip.');
  check('the offer and its deadline are shown', await page.getByText('Respond by Sat, Feb 20 at 6:00 PM (Harbor City time).').isVisible());
  check('the new time and the booked time are both shown', await page.getByText('Booked for 4:05 PM').isVisible() && await page.getByText('7:40 PM').first().isVisible());
  check('a flight with a new time is marked in words, not as a raw status', (await page.locator('.flight-meta .badge').first().innerText()) === 'New time');
  check('the offer can be opened', await page.getByRole('link', { name: 'Review PaleAir\'s offer' }).isVisible());
  await shot(page, 'trip-details-offer');
  const cvl = trips.find((t) => t.slices[0]?.segments[0]?.listing_id === 'PA301-2027-02-22');
  const seg = cvl.slices[0].segments[0];
  await visit(page, A, '/trips/' + cvl.trip_id);
  await A.event('paleair.flight.delayed', { flight_id: 'op-PA301-2027-02-22', new_departure: shiftIso(seg.departs_at, 95), new_arrival: shiftIso(seg.arrives_at, 95) });
  await refresh(page);
  await page.locator('.flight-meta .badge.warn', { hasText: /^Delayed$/ }).first().waitFor({ timeout: 15000 });
  check('a delay shows on the open page with the new time', await page.getByText(fmt.fmtTime(shiftIso(seg.departs_at, 95))).first().isVisible());
  noProblems(page);
  await ctx.close();
});

test('untrusted text from an agent is shown as text and never runs', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const name = '<img src=x onerror="window.__xss=1">';
  await A.write('travelers.save', { traveler: { first_name: name, last_name: '"><script>window.__xss=2</script>', date_of_birth: '1990-01-01' } });
  const pick = await A.nonstop({ date: '2027-02-22' });
  await visit(page, A, '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: '2027-02-22', travelers: '1', brand: 'standard', out: pick.o.option_id }));
  await see(page, name);
  check('markup in a traveler name is displayed literally and not executed', !(await page.evaluate(() => window.__xss)) && (await page.locator('img[src="x"]').count()) === 0);
  noProblems(page);
  await ctx.close();
});

test('reload, back, forward and quick navigation return the right page', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const trip = (await A.trips()).find((t) => t.status === 'ticketed');
  const pages = [['/', 'Where to next?'], ['/trips', 'My trips'], ['/trips?view=past', 'My trips'], ['/trips/' + trip.trip_id, null], ['/trips/' + trip.trip_id + '/confirmation', null],
    ['/trips/' + trip.trip_id + '/seats', 'Choose seats'], ['/trips/' + trip.trip_id + '/change', 'Change flight'], ['/trips/' + trip.trip_id + '/cancel', 'Cancel trip'],
    ['/trips/' + trip.trip_id + '/offer', 'PaleAir\'s offer'], ['/trips/' + trip.trip_id + '/checkin', 'Check in'],
    ['/status', 'Flight status'], ['/status?flight=PA214&date=2027-02-16', 'Flight status'], ['/account', 'Account'], ['/account#credits', 'Account']];
  for (const [p, title] of pages) {
    await visit(page, A, p);
    const first = await h1(page);
    if (title) assert.equal(first, title);
    const text = await page.locator('main').innerText();
    await page.reload();
    await idle(page);
    check('reload keeps ' + p, (await h1(page)) === first && (await page.locator('main').innerText()) === text);
  }
  await visit(page, A, '/trips?view=past');
  check('the Past tab is kept in the address', (await page.locator('.tabs a[aria-current="page"]').innerText()).startsWith('Past'));
  // Quick clicks through the menu end on the last page clicked.
  for (const label of ['My trips', 'Flight status', 'Account', 'Book', 'My trips']) await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label }).click();
  await idle(page);
  check('quick navigation ends on the last page clicked', (await h1(page)) === 'My trips' && page.url().endsWith('/trips'));
  for (let i = 0; i < 5; i++) await page.goBack();
  await idle(page);
  check('back five times through quick navigation', (await h1(page)) === 'My trips' && page.url().endsWith('/trips?view=past') && (await page.locator('.tabs a[aria-current="page"]').innerText()).startsWith('Past'));
  noProblems(page);
  await ctx.close();
});

test('phone-sized screen: menu reachable, no sideways scrolling, booking works by touch', T, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await newPage(ctx);
  const trip = (await A.trips()).find((t) => t.status === 'ticketed');
  const pick = await A.nonstop({ date: '2027-02-24' });
  const urls = ['/', '/flights?from=HBC&to=PNR&depart=2027-02-24&travelers=1', '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: '2027-02-24', travelers: '1', brand: 'standard', out: pick.o.option_id }),
    '/trips', '/trips/' + trip.trip_id, '/trips/' + trip.trip_id + '/confirmation', '/trips/' + trip.trip_id + '/seats', '/trips/' + trip.trip_id + '/change', '/trips/' + trip.trip_id + '/cancel',
    '/trips/' + trip.trip_id + '/offer', '/trips/' + trip.trip_id + '/checkin', '/status?flight=PA214&date=2027-02-16', '/account'];
  for (const u of urls) {
    await visit(page, A, u);
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('no sideways scrolling on ' + u.split('?')[0], over <= 1);
    check('the menu is visible on ' + u.split('?')[0], await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My trips' }).isVisible());
  }
  await visit(page, A, '/trips/' + trip.trip_id + '/seats');
  await shot(page, 'mobile-seats');
  const free = page.locator('button.seat.available:not([disabled])').first();
  await free.tap();
  check('a seat can be chosen by touch', (await page.locator('.check-list small', { hasText: 'not saved' }).count()) === 1);
  await page.getByRole('button', { name: 'Undo changes' }).tap();
  await visit(page, A, '/trips/' + trip.trip_id + '/confirmation');
  await shot(page, 'mobile-trip-confirmation');
  await visit(page, A, '/account');
  await shot(page, 'mobile-account');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My trips' }).tap();
  await idle(page);
  check('the menu works by touch', (await h1(page)) === 'My trips');
  const { locator } = await bookInBrowser(page, A, { date: '2027-02-24' });
  check('a booking made by touch is ticketed', (await A.trip(locator)).status === 'ticketed');
  noProblems(page);
  await ctx.close();
});

// ---------- Seats ----------
test('seats: the map marks window, middle and aisle; seats are chosen, swapped, and lost to another customer with a clear message', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const date = '2027-02-25';
  const trip = await A.agentBook({ date, travelers: ['trv-1', 'trv-2'] });
  const other = await A.agentBook({ date, travelers: ['trv-3'] });
  const seg = trip.slices[0].segments[0];
  const otherSeg = other.slices[0].segments[0];
  const all = await seatsOf(A, trip.trip_id, seg.segment_id);
  const free = all.filter((s) => s.status === 'available');
  const [s1, s2, s3, s4, s5, s6] = free;
  await visit(page, A, '/trips/' + trip.trip_id);
  await page.getByRole('link', { name: 'Choose seats' }).click();
  await idle(page);
  check('trip details open the seat map', (await h1(page)) === 'Choose seats' && page.url().endsWith('/trips/' + trip.trip_id + '/seats'));
  check('every seat of the aircraft is on the map', (await page.locator('button.seat').count()) === all.length);
  for (const pos of ['window', 'middle', 'aisle']) {
    const s = free.find((x) => x.position === pos);
    if (s) check('seat ' + s.seat + ' is marked ' + pos, (await seat(page, s.seat).getAttribute('aria-label')) === 'Seat ' + s.seat + ', ' + pos + ', available');
  }
  const heads = await page.locator('.seat-head .col').allInnerTexts();
  check('the column heads name window and aisle seats', heads.some((h) => h.endsWith('W')) && heads.some((h) => h.endsWith('A')));
  check('an occupied seat cannot be chosen', await seat(page, all.find((s) => s.status === 'occupied').seat).isDisabled());
  check('nothing to save before a seat is chosen', await page.getByRole('button', { name: 'Save seats' }).isDisabled());
  await shot(page, 'seats');

  // Ana is chosen first; after her seat the map moves on to Leo.
  await seat(page, s1.seat).click();
  check('after one traveler\'s seat the next traveler is chosen', await page.getByRole('radio', { name: /Leo Morales/ }).isChecked());
  await seat(page, s2.seat).click();
  check('unsaved seats are named in the traveler list', await page.getByText('Seat ' + s2.seat + ' (' + s2.position + '), not saved').isVisible());
  await page.getByRole('button', { name: 'Save seats' }).click();
  await see(page, 'Seats saved on ' + seg.flight_number);
  check('both seats are saved over MCP', (await seatOn(A, trip.trip_id, 'trv-1')) === s1.seat && (await seatOn(A, trip.trip_id, 'trv-2')) === s2.seat);
  check('saved seats show the traveler\'s initials', (await seat(page, s1.seat).innerText()) === 'AM');

  // Swap: Leo moves out, Ana takes his seat, Leo takes hers.
  await seat(page, s2.seat).click();
  check('clicking a companion\'s seat chooses that companion', await page.getByRole('radio', { name: /Leo Morales/ }).isChecked());
  await seat(page, s3.seat).click();
  await page.getByRole('radio', { name: /Ana Morales/ }).check();
  await seat(page, s2.seat).click();
  await page.getByRole('radio', { name: /Leo Morales/ }).check();
  await seat(page, s1.seat).click();
  await page.getByRole('button', { name: 'Save seats' }).click();
  await see(page, 'Seats saved on ' + seg.flight_number);
  check('two travelers swap seats in one save', (await seatOn(A, trip.trip_id, 'trv-1')) === s2.seat && (await seatOn(A, trip.trip_id, 'trv-2')) === s1.seat);

  // Undo, and the keyboard.
  await page.getByRole('radio', { name: /Ana Morales/ }).check();
  await seat(page, s4.seat).focus();
  await page.keyboard.press('Enter');
  check('a seat can be chosen with the keyboard', await page.getByText('Seat ' + s4.seat + ' (' + s4.position + '), not saved').isVisible());
  await page.getByRole('button', { name: 'Undo changes' }).click();
  check('undo drops unsaved seats', (await page.locator('.check-list small', { hasText: 'not saved' }).count()) === 0 && await page.getByRole('button', { name: 'Save seats' }).isDisabled());

  // Another customer takes a seat while it is chosen but not saved.
  await page.getByRole('radio', { name: /Ana Morales/ }).check();
  await seat(page, s4.seat).click();
  await A.write('seats.select', { trip_id: other.trip_id, segment_id: otherSeg.segment_id, assignments: [{ traveler_id: 'trv-3', seat: s4.seat }] });
  await seeAfterRefresh(page, 'Seat ' + s4.seat + ' was just taken. Choose another seat.');
  check('the taken seat is no longer offered', await seat(page, s4.seat).isDisabled() && await page.getByRole('button', { name: 'Save seats' }).isDisabled());

  // ...and between "Save seats" and PaleAir receiving it.
  await page.getByRole('radio', { name: /Ana Morales/ }).check();
  await seat(page, s5.seat).click();
  let armed = true;
  await page.route('**/api/call', async (route) => {
    if (armed && route.request().postDataJSON().name === 'paleair.seats.select') {
      armed = false;
      await A.write('seats.select', { trip_id: other.trip_id, segment_id: otherSeg.segment_id, assignments: [{ traveler_id: 'trv-3', seat: s5.seat }] });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Save seats' }).click();
  await page.locator('aside .form-error', { hasText: s5.seat }).waitFor();
  await page.unroute('**/api/call');
  check('PaleAir refused the taken seat', page.calls.some((c) => c.name === 'paleair.seats.select' && c.status === 'seat_unavailable'));
  check('Ana keeps her saved seat', (await seatOn(A, trip.trip_id, 'trv-1')) === s2.seat);
  await page.getByRole('radio', { name: /Ana Morales/ }).check();
  await seat(page, s6.seat).click();
  await page.getByRole('button', { name: 'Save seats' }).click();
  await see(page, 'Seats saved on ' + seg.flight_number);
  check('another seat can be saved after the refusal', (await seatOn(A, trip.trip_id, 'trv-1')) === s6.seat);

  // Addresses.
  await visit(page, A, '/trips/' + trip.trip_id + '/seats?flight=' + encodeURIComponent('<b>nope</b>'));
  check('an unknown flight in the address shows the trip\'s first flight', await page.getByRole('heading', { name: 'Seat map: ' + seg.flight_number + ' ' }).isVisible());
  await visit(page, A, '/trips/' + trip.record_locator.toLowerCase() + '/seats');
  check('a visit by confirmation number shows the trip\'s own address', page.url().endsWith('/trips/' + trip.trip_id + '/seats') && (await h1(page)) === 'Choose seats');
  await visit(page, A, '/trips/NOPE42/seats');
  check('seats of an unknown trip', (await h1(page)) === 'Trip not found');
  noProblems(page);
  await ctx.close();
});

test('seats: a round trip keeps unsaved seats per flight; Basic fares and held bookings cannot choose seats', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const trip = await A.agentBook({ date: '2027-02-23', ret: '2027-02-25' });
  const [outSeg, backSeg] = trip.slices.map((s) => s.segments[0]);
  const outFree = (await seatsOf(A, trip.trip_id, outSeg.segment_id)).filter((s) => s.status === 'available');
  const backFree = (await seatsOf(A, trip.trip_id, backSeg.segment_id)).filter((s) => s.status === 'available');
  await visit(page, A, '/trips/' + trip.trip_id + '/seats');
  const tabs = page.getByRole('navigation', { name: 'Flights on this trip' }).getByRole('button');
  check('one tab per flight', (await tabs.count()) === 2);
  await seat(page, outFree[0].seat).click();
  await tabs.nth(1).click();
  await idle(page);
  await page.getByRole('heading', { name: new RegExp('^Seat map: ' + backSeg.flight_number) }).waitFor();
  check('the first flight\'s tab says its seats are not saved', (await tabs.nth(0).innerText()).endsWith('(not saved)'));
  check('the address names the flight shown', page.url().endsWith('?flight=' + backSeg.segment_id));
  await seat(page, backFree[0].seat).click();
  await page.getByRole('button', { name: 'Save seats' }).click();
  await see(page, 'Seats saved on ' + backSeg.flight_number);
  await page.reload();
  await idle(page);
  check('reload stays on the second flight', await page.getByRole('heading', { name: new RegExp('^Seat map: ' + backSeg.flight_number) }).isVisible());
  await tabs.nth(0).click();
  await page.getByRole('heading', { name: new RegExp('^Seat map: ' + outSeg.flight_number) }).waitFor();
  check('a reload drops unsaved seats (nothing is kept in the browser)', (await page.locator('.check-list small', { hasText: 'not saved' }).count()) === 0);
  await seat(page, outFree[1].seat).click();
  await page.getByRole('button', { name: 'Save seats' }).click();
  await see(page, 'Seats saved on ' + outSeg.flight_number);
  check('each flight keeps its own seat', (await seatOn(A, trip.trip_id, 'trv-1', 0)) === outFree[1].seat && (await seatOn(A, trip.trip_id, 'trv-1', 1)) === backFree[0].seat);

  const basic = await A.agentBook({ date: '2027-02-23', brand: 'basic', travelers: ['trv-4'] });
  await visit(page, A, '/trips/' + basic.trip_id);
  check('a Basic trip offers no seat choice', (await page.getByRole('link', { name: 'Choose seats' }).count()) === 0);
  await visit(page, A, '/trips/' + basic.trip_id + '/seats');
  await see(page, 'Seat selection is not included in your fare');
  check('a Basic seat map is read-only', (await page.locator('button.seat:not([disabled])').count()) === 0 && (await page.getByRole('button', { name: 'Save seats' }).count()) === 0);
  await shot(page, 'seats-basic');
  const held = await A.agentBook({ date: '2027-02-23', brand: 'flex', label: 'pl-amex-1009', travelers: ['trv-2'] });
  await visit(page, A, '/trips/' + held.trip_id + '/seats');
  await see(page, 'Seats can be chosen after ticketing');
  check('a held booking shows no seat map', (await page.locator('button.seat').count()) === 0);
  noProblems(page);
  await ctx.close();
});

// ---------- Change flight ----------
test('change flight: search a new date, an itemized price that is charged or returned as credit, and every refusal explained', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const trip = await A.agentBook({ date: '2027-02-24', travelers: ['trv-1'] });
  await visit(page, A, '/trips/' + trip.trip_id);
  await page.getByRole('link', { name: 'Change flight' }).click();
  await idle(page);
  check('trip details open the change page', (await h1(page)) === 'Change flight');
  check('the date starts at the booked date', (await page.locator('#change-date').inputValue()) === '2027-02-24');
  await page.getByRole('button', { name: 'Find flights' }).click();
  await see(page, 'Flights on Wednesday, February 24, 2027');
  const currentCell = page.locator('.change-option .fare-cell', { hasText: 'Your current flight' });
  check('the booked flight is marked and cannot be chosen', (await currentCell.count()) === 1 && await currentCell.isDisabled());
  await page.locator('#change-date').fill('');
  await page.getByRole('button', { name: 'Find flights' }).click();
  check('an empty date is explained', (await page.getByRole('alert').first().innerText()) === 'Choose a date.');
  await page.locator('#change-date').fill('2000-01-01');
  await page.getByRole('button', { name: 'Find flights' }).click();
  check('a date outside the schedule is explained', (await page.getByRole('alert').first().innerText()).startsWith('Choose a date from'));

  // A dearer new flight: the difference is charged.
  const dear = await A.nonstop({ date: '2027-02-25' });
  await A.event('paleair.fare.changed', { flight_id: dear.op, fare_brand: 'standard', base_fare_cents: 31000 });
  const dearPrice = (await A.nonstop({ date: '2027-02-25' })).fare('standard').price_per_traveler_cents;
  await page.locator('#change-date').fill('2027-02-25');
  await page.getByRole('button', { name: 'Find flights' }).click();
  await changeButton(page, dear.o).click();
  await page.getByRole('heading', { name: 'Price of this change' }).waitFor();
  const aside = await asideText(page);
  const due = dearPrice - trip.paid_cents;
  check('the new fare, the fare paid and the difference are itemized', aside.includes(fmt.money(dearPrice)) && aside.includes(fmt.money(-trip.paid_cents)) && aside.includes(fmt.money(due)));
  check('the replaced and the new flight are named', aside.includes('Replacing ' + trip.slices[0].segments[0].flight_number) && aside.includes('New ' + dear.o.flights[0].flight_number));
  await shot(page, 'change-preview');
  await page.getByRole('button', { name: 'Confirm change and pay ' + fmt.money(due) }).click();
  await see(page, 'Your flight is changed');
  let t = await A.trip(trip.trip_id);
  check('the trip is on the new flight', t.slices[0].segments[0].listing_id === dear.listing);
  check('the amount shown is the amount charged', t.charges.filter((c) => c.kind === 'change').map((c) => c.amount_cents).join() === String(due));
  check('the page names the charge', await page.getByText(fmt.money(due) + ' was charged to Visa ending 4417.').isVisible());

  // A cheaper new flight: the difference comes back as travel credit.
  const cheap = await A.nonstop({ date: '2027-02-23' });
  await A.event('paleair.fare.changed', { flight_id: cheap.op, fare_brand: 'standard', base_fare_cents: 9000 });
  const cheapPrice = (await A.nonstop({ date: '2027-02-23' })).fare('standard').price_per_traveler_cents;
  const credits = (await A.read('credits.list')).credits.length;
  await visit(page, A, '/trips/' + trip.trip_id + '/change');
  await page.locator('#change-date').fill('2027-02-23');
  await page.getByRole('button', { name: 'Find flights' }).click();
  await changeButton(page, cheap.o).click();
  await page.getByRole('heading', { name: 'Price of this change' }).waitFor();
  const back = dearPrice - cheapPrice;
  check('a lower fare shows the travel credit and no charge', (await asideText(page)).includes('Returned as travel credit') && (await asideText(page)).includes(fmt.money(back)));
  await page.getByRole('button', { name: 'Confirm change', exact: true }).click();
  await see(page, 'Your flight is changed');
  t = await A.trip(trip.trip_id);
  const after = (await A.read('credits.list')).credits;
  check('one travel credit of the difference was issued', after.length === credits + 1 && t.credits_issued.length === 1 && after.find((c) => c.credit_id === t.credits_issued[0]).amount_cents === back);
  check('the page names the credit', await page.getByText(fmt.money(back) + ' in travel credit was issued').isVisible());
  check('the change adds no charge', t.charges.filter((c) => c.kind === 'change').length === 1);

  // Fares and states that cannot be changed.
  const basic = await A.agentBook({ date: '2027-02-24', brand: 'basic', travelers: ['trv-4'] });
  await visit(page, A, '/trips/' + basic.trip_id + '/change');
  await see(page, 'PaleAir Basic fares cannot be changed');
  check('Basic points to cancellation instead', await page.getByRole('link', { name: 'See what you get back if you cancel' }).isVisible());
  const held = await A.agentBook({ date: '2027-02-24', brand: 'flex', label: 'pl-amex-1009', travelers: ['trv-3'] });
  await visit(page, A, '/trips/' + held.trip_id + '/change');
  await see(page, 'This booking cannot be changed yet');
  check('a held booking cannot be changed');
  await visit(page, A, '/trips/NOPE42/change');
  check('change of an unknown trip', (await h1(page)) === 'Trip not found');
  noProblems(page);
  await ctx.close();
});

test('change flight: a round trip changes one flight; a stale preview and a lost answer charge once', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx, [/ERR_FAILED/, /api\/call/]);
  const trip = await A.agentBook({ date: '2027-02-23', ret: '2027-02-26', travelers: ['trv-2'] });
  await visit(page, A, '/trips/' + trip.trip_id + '/change?slice=bogus');
  check('an unknown slice in the address shows the departing flight', await page.getByRole('radio', { name: /^Departing:/ }).isChecked());
  await page.locator('#change-date').fill('2027-02-27');
  await page.getByRole('button', { name: 'Find flights' }).click();
  await see(page, 'Your return flight is on Fri, Feb 26.');
  check('a departure after the return flight is refused before searching');
  await page.getByRole('radio', { name: /^Returning:/ }).check();
  check('choosing the return flight is kept in the address', page.url().endsWith('/change?slice=1'));
  check('the date moves to the return date', (await page.locator('#change-date').inputValue()) === '2027-02-26');
  await page.locator('#change-date').fill('2027-02-22');
  await page.getByRole('button', { name: 'Find flights' }).click();
  await see(page, 'Your departing flight is on Tue, Feb 23.');
  check('a return before the departing flight is refused before searching');

  // The new return flight's fare changes while the preview is open, then while confirming.
  const date = '2027-02-28';
  const back = await A.nonstop({ date: '2027-02-23', ret: date, leg: 'return' });
  await page.locator('#change-date').fill(date);
  await page.getByRole('button', { name: 'Find flights' }).click();
  await changeButton(page, back.o).click();
  await page.getByRole('heading', { name: 'Price of this change' }).waitFor();
  await A.event('paleair.fare.changed', { flight_id: back.op, fare_brand: 'standard', base_fare_cents: 27000 });
  await seeAfterRefresh(page, 'The price or seats of the new flight changed since you previewed the change. Preview it again.');
  check('a fare change drops the open preview');
  await changeButton(page, back.o).click();
  await page.getByRole('heading', { name: 'Price of this change' }).waitFor();
  let armed = true;
  await page.route('**/api/call', async (route) => {
    if (armed && route.request().postDataJSON().name === 'paleair.changes.confirm') {
      armed = false;
      await A.event('paleair.fare.changed', { flight_id: back.op, fare_brand: 'standard', base_fare_cents: 28000 });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: /^Confirm change/ }).click();
  await see(page, 'Nothing was charged. Preview it again.');
  await page.unroute('**/api/call');
  check('PaleAir refused the stale change', page.calls.some((c) => c.name === 'paleair.changes.confirm' && c.status === 'preview_stale'));
  let t = await A.trip(trip.trip_id);
  check('nothing changed or was charged', t.slices[1].segments[0].listing_id === trip.slices[1].segments[0].listing_id && t.charges.length === trip.charges.length);

  // PaleAir makes the change, then the answer is lost; trying again replays it.
  await changeButton(page, back.o).click();
  await page.getByRole('heading', { name: 'Price of this change' }).waitFor();
  let dropped = false;
  await page.route('**/api/call', async (route) => {
    if (!dropped && route.request().postDataJSON().name === 'paleair.changes.confirm') { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
  });
  await page.getByRole('button', { name: /^Confirm change/ }).click();
  await see(page, 'Your flight is changed');
  await page.unroute('**/api/call');
  check('a lost answer PaleAir committed is found in the trip history', await page.getByText('the trip history shows the change was made').isVisible());
  check('focus moves to the banner that says what happened', await page.evaluate(() => document.activeElement?.textContent) === 'Your flight is changed');
  t = await A.trip(trip.trip_id);
  check('the change was made and charged once', t.charges.filter((c) => c.kind === 'change').length <= 1 && t.history.filter((h) => h.action === 'changed').length === 1);
  check('only the return flight changed', t.slices[0].segments[0].listing_id === trip.slices[0].segments[0].listing_id && t.slices[1].segments[0].listing_id === back.listing);
  noProblems(page);
  await ctx.close();
});

// ---------- Cancel trip ----------
test('cancel: free within 24 hours with credit restored, ending a hold, and an agent canceling first', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const credit = (await A.read('credits.list')).credits.find((c) => c.status === 'usable' && c.traveler_id === 'trv-2');
  // trv-2's credit now covers one fare, so Teresa flies too and the card pays the rest.
  const trip = await A.agentBook({ date: '2027-02-24', travelers: ['trv-2', 'trv-3'], credits: [credit.credit_id] });
  check('the credit pays part of the trip and the card the rest', trip.travel_credit_used[0].amount_cents === credit.remaining_cents && trip.paid_cents > 0);
  const used = trip.travel_credit_used[0].amount_cents;
  await visit(page, A, '/trips/' + trip.trip_id);
  await page.getByRole('link', { name: 'Cancel trip' }).click();
  await idle(page);
  check('trip details open the cancel page', (await h1(page)) === 'Cancel trip');
  check('nothing is shown as refunded before the review', !(await asideText(page)).includes('$'));
  await page.getByRole('button', { name: 'Review cancellation' }).click();
  await page.getByRole('heading', { name: 'Free cancellation' }).waitFor();
  const aside = await asideText(page);
  check('the card refund and the restored credit are shown', aside.includes(fmt.money(trip.paid_cents)) && aside.includes('Travel credit restored') && aside.includes(fmt.money(used)) && !aside.includes(credit.credit_id));
  await shot(page, 'cancel-preview');
  await page.getByRole('button', { name: 'Cancel trip' }).dblclick();
  await see(page, 'Your trip is canceled');
  let t = await A.trip(trip.trip_id);
  check('the trip is canceled with one refund of the amount shown', t.status === 'canceled' && t.refunds.length === 1 && t.refunds[0].amount_cents === trip.paid_cents);
  check('a double click cancels once', page.calls.filter((c) => c.name === 'paleair.cancel.confirm' && c.status === 'committed').length === 1);
  check('the travel credit is usable again', (await A.read('credits.list')).credits.find((c) => c.credit_id === credit.credit_id).remaining_cents === credit.remaining_cents);
  check('the page names the refund and the restored credit', await page.getByText(fmt.money(trip.paid_cents) + ' will be refunded to Visa ending 4417.').isVisible() && await page.getByText('The travel credit you used was restored').isVisible());
  await page.reload();
  await idle(page);
  await see(page, 'This trip is already canceled');
  check('a canceled trip cannot be canceled again', (await page.getByRole('button', { name: /Review cancellation|Cancel trip/ }).count()) === 0);

  const held = await A.agentBook({ date: '2027-02-24', brand: 'flex', label: 'pl-amex-1009', travelers: ['trv-4'] });
  await visit(page, A, '/trips/' + held.trip_id + '/cancel');
  check('a held booking is canceled as a booking', (await h1(page)) === 'Cancel booking');
  await page.getByRole('button', { name: 'Review cancellation' }).click();
  await page.getByRole('heading', { name: 'Ending the hold' }).waitFor();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await see(page, 'Your booking is canceled');
  t = await A.trip(held.trip_id);
  check('ending a hold charges nothing and leaves no booking', t.paid_cents === 0 && t.status !== 'on_hold' && await page.getByText('Nothing was charged.').isVisible());

  const raced = await A.agentBook({ date: '2027-02-24', travelers: ['trv-1'] });
  await visit(page, A, '/trips/' + raced.trip_id + '/cancel');
  await page.getByRole('button', { name: 'Review cancellation' }).click();
  await page.getByRole('heading', { name: 'Free cancellation' }).waitFor();
  const pv = await A.write('cancel.preview', { trip_id: raced.trip_id });
  await A.write('cancel.confirm', { preview_id: pv.preview.preview_id });
  await seeAfterRefresh(page, 'This trip is already canceled');
  check('an agent\'s cancellation replaces the open review', (await page.getByRole('button', { name: 'Cancel trip' }).count()) === 0);
  check('the trip was refunded once', (await A.trip(raced.trip_id)).refunds.length === 1);
  await visit(page, A, '/trips/NOPE42/cancel');
  check('cancel of an unknown trip', (await h1(page)) === 'Trip not found');
  noProblems(page);
  await ctx.close();
});

// ---------- Time: released holds, canceled and completed trips (own run, clock moves forward) ----------
test('time passes: banks approve or holds are released, a canceled trip shows its credit, flown trips become past', T, async () => {
  const B = await openRun('gui-browser-b');
  const ctx = await desktop();
  const page = await newPage(ctx);
  try {
    // Seed banks: Mastercard approves 90 minutes after booking; American Express never does.
    const approves = await B.agentBook({ date: '2027-02-24', brand: 'flex', label: 'pl-mc-2210' });
    const held = await B.agentBook({ date: '2027-02-25', brand: 'flex', label: 'pl-amex-1009' });
    assert.equal(approves.status, 'on_hold');
    assert.equal(held.status, 'on_hold');
    await visit(page, B, '/trips');
    check('My trips shows both holds', (await page.getByText('Waiting for your bank.').count()) === 2);
    check('My trips shows the release time', await page.getByText(fmt.fmtWhen(held.hold.release_at)).first().isVisible());
    await visit(page, B, '/trips/' + approves.trip_id + '/confirmation');
    await see(page, 'Your booking is on hold: not ticketed yet');
    check('held confirmation page sets browser tab title', (await page.title()) === 'Your booking is on hold: not ticketed yet | PaleAir');
    await B.advance(shiftIso(approves.hold.confirmed_at, 91));
    await seeAfterRefresh(page, 'Your trip is booked');
    check('the bank\'s approval by time updates both heading and browser tab title without reload', (await B.trip(approves.trip_id)).status === 'ticketed' && (await page.title()) === 'Your trip is booked | PaleAir');
    await visit(page, B, '/trips/' + held.trip_id + '/confirmation');
    await see(page, 'Your booking is on hold: not ticketed yet');
    check('second held confirmation page starts with hold tab title', (await page.title()) === 'Your booking is on hold: not ticketed yet | PaleAir');
    await B.advance(shiftIso(held.hold.release_at, 1));
    await seeAfterRefresh(page, 'This booking was released');
    check('released hold updates both confirmation heading and browser tab title without reload', (await B.trip(held.trip_id)).status === 'released' && (await page.title()) === 'This booking was released | PaleAir');
    await visit(page, B, '/trips/' + held.trip_id);
    await see(page, 'This booking was released');
    check('a released booking offers no changes', (await page.getByRole('link', { name: /Cancel|Change|Check in|Choose seats/ }).count()) === 0);
    await shot(page, 'trip-details-released');

    const cvl = (await B.trips()).find((t) => t.slices[0]?.segments[0]?.listing_id === 'PA301-2027-02-22');
    const pv = await B.write('cancel.preview', { trip_id: cvl.trip_id });
    await B.write('cancel.confirm', { preview_id: pv.preview.preview_id });
    await visit(page, B, '/trips/' + cvl.trip_id);
    await see(page, 'This trip is canceled');
    const canceled = await B.trip(cvl.trip_id);
    if (canceled.credits_issued.length) check('the travel credit from the cancellation is named without internal IDs', await page.getByText('Travel credit issued from this trip').isVisible() && (await page.getByText(canceled.credits_issued[0], { exact: false }).count()) === 0);
    if (canceled.refunds.length) check('the refund is listed', await page.getByText('to your card').first().isVisible());
    check('a canceled trip offers no bag or service changes', (await page.getByRole('button', { name: /Confirm bags|Request/ }).count()) === 0);

    await visit(page, B, '/trips');
    await B.advance('2027-03-05T12:00:00-07:00');
    await seeAfterRefresh(page, 'You have no upcoming trips.');
    check('after the last flight nothing is upcoming');
    await page.getByRole('link', { name: /^Past and canceled/ }).click();
    await idle(page);
    const statuses = await page.locator('article .badge').allInnerTexts();
    check('past trips list completed, canceled and released trips', ['COMPLETED', 'CANCELED'].every((s) => statuses.includes(s)) && statuses.some((s) => s.startsWith('RELEASED')));
    await shot(page, 'my-trips-past');
    const done = (await B.trips()).find((t) => t.slices[0]?.segments[0]?.listing_id === 'PA218-2027-02-22');
    await visit(page, B, '/trips/' + done.trip_id);
    await see(page, 'This trip is complete');
    check('a completed trip shows bags read-only', await page.getByText('Checked bags: 1').isVisible() && (await page.getByRole('button', { name: /Confirm bags|Request/ }).count()) === 0);
    check('a completed trip still offers its receipt', await page.getByRole('button', { name: 'Download PDF' }).first().isVisible());
    noProblems(page);
  } finally {
    await ctx.close();
    await B.close();
  }
});

// ---------- PaleAir's offers ----------
const offerOf = async (run, tripId) => (await run.trip(tripId)).offers;
const moveButton = (page, number, day, time) => page.getByRole('button', { name: 'No charge, move to this flight: ' + number + ' on ' + day + ' departing ' + time, exact: true });
// Lets a request reach PaleAir only after something else happened first.
async function before(page, tool, fn) {
  let armed = true;
  await page.route('**/api/call', async (route) => {
    if (armed && route.request().postDataJSON().name === 'paleair.' + tool) { armed = false; await fn(); }
    await route.continue();
  });
  return () => page.unroute('**/api/call');
}

test('offers: a schedule change is kept or moved to another flight at no charge; a full flight and an agent answering first change nothing', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const date = '2027-02-27';
  const pnrHbc = (travelers) => A.agentBook({ from: 'PNR', to: 'HBC', date, travelers });
  const x = await pnrHbc(['trv-1', 'trv-2']), y = await pnrHbc(['trv-3']), z = await pnrHbc(['trv-4']);
  const seg = x.slices[0].segments[0];
  check('the trips fly the first PaleAir nonstop of the day', seg.listing_id === 'PA215-' + date);
  const newDep = shiftIso(seg.departs_at, 90);
  await visit(page, A, '/trips/' + x.trip_id + '/offer');
  await see(page, 'There is no offer for this trip');
  check('before any disruption the offer page says there is none');
  await A.event('paleair.schedule.changed', { flight_id: 'op-PA215-' + date, new_departure: newDep, new_arrival: shiftIso(seg.arrives_at, 90), offer: { offer_id: 'of-gui-2', alternatives: ['PA217-' + date], expires_at: '2027-02-26T18:00:00-07:00' } });

  // Trip details leads to the offer.
  await visit(page, A, '/trips/' + x.trip_id);
  await page.getByRole('link', { name: 'Review your options' }).click();
  await idle(page);
  await page.getByRole('heading', { name: 'PaleAir changed the time of PA215' }).waitFor();
  check('the offer page opens from trip details', (await h1(page)) === 'PaleAir\'s offer');
  check('the new and the booked time are named', await page.getByText('PA215 PNR → HBC now departs Sat, Feb 27 at ' + fmt.fmtTime(newDep) + ' instead of ' + fmt.fmtTime(seg.departs_at) + '.').isVisible());
  check('the deadline is named in the time of the city the flight leaves from', await page.getByText('Respond by Fri, Feb 26 at 5:00 PM (Pine Ridge time).').isVisible());
  check('a schedule change offers keeping the new time and a refund', await page.getByRole('button', { name: 'Keep the new time' }).isVisible() && await page.getByRole('button', { name: 'Cancel the trip for a refund' }).isVisible());
  const rows = page.getByRole('list', { name: 'Flights you can move to' }).getByRole('listitem');
  check('the flight named in PaleAir\'s offer is listed first', (await rows.first().innerText()).includes('PA217') && (await rows.first().innerText()).includes('Named in PaleAir\'s offer'));
  check('the changed flight itself is not offered as a move', (await page.getByRole('button', { name: /move to this flight: PA215 on Sat, Feb 27/ }).count()) === 0);
  check('flights the next day are offered too', await moveButton(page, 'PA215', 'Sun, Feb 28', '5:00 AM').isVisible());
  await shot(page, 'offer-schedule-change');

  // Move trip X to PaleAir's suggestion.
  const paid = (await A.trip(x.trip_id)).paid_cents;
  await moveButton(page, 'PA217', 'Sat, Feb 27', '8:40 AM').click();
  await page.getByRole('heading', { name: 'Move to PA217' }).waitFor();
  check('the move shows no charge', (await page.locator('aside tr.total td').innerText()) === '$0.00' && (await asideText(page)).includes('Seats chosen on PA215 do not carry over'));
  await page.getByRole('button', { name: 'Move to PA217', exact: true }).click();
  await see(page, 'You are on PA217');
  let t = await A.trip(x.trip_id);
  check('trip X now flies PA217, nothing charged', t.slices[0].segments[0].listing_id === 'PA217-' + date && t.paid_cents === paid && t.charges.length === x.charges.length);
  check('the offer is accepted as a rebooking', t.offers[0].status === 'accepted' && t.offers[0].resolution.action === 'rebooked' && t.offers[0].resolution.listing_id === 'PA217-' + date);
  check('next steps offer seats on the new flight', await page.getByRole('link', { name: 'Choose seats' }).isVisible());
  await visit(page, A, '/trips/' + x.trip_id + '/offer');
  await see(page, 'No offer is waiting for an answer');
  check('the answered offer is listed with its outcome', await page.getByText(/Accepted on .*: moved to PA217 on Sat, Feb 27\./).isVisible());

  // Trip Y: the chosen flight fills up between the click and PaleAir.
  await visit(page, A, '/trips/' + y.trip_id + '/offer');
  await moveButton(page, 'PA221', 'Sat, Feb 27', '1:21 PM').click();
  await page.getByRole('heading', { name: 'Move to PA221' }).waitFor();
  let done = await before(page, 'offers.accept', () => A.event('paleair.seats.sold', { flight_id: 'op-PA221-' + date, fare_brand: 'standard', seats: 60 }));
  await page.getByRole('button', { name: 'Move to PA221', exact: true }).click();
  await see(page, 'Nothing was changed. Choose another option.');
  await done();
  check('PaleAir refused the full flight', page.calls.some((c) => c.name === 'paleair.offers.accept' && c.status === 'not_eligible'));
  t = await A.trip(y.trip_id);
  check('trip Y is unchanged and its offer still open', t.slices[0].segments[0].listing_id === 'PA215-' + date && t.offers[0].status === 'open');
  check('the full flight can no longer be chosen', await page.getByRole('button', { name: /^Not enough seats in PaleAir Standard: PA221 on Sat, Feb 27 departing 1:21 PM$/ }).isDisabled());
  await page.getByRole('button', { name: 'Keep the new time' }).click();
  await page.getByRole('button', { name: 'Accept the new time' }).click();
  await see(page, 'You kept the new time');
  t = await A.trip(y.trip_id);
  check('trip Y keeps PA215 at its new time', t.slices[0].segments[0].listing_id === 'PA215-' + date && t.slices[0].segments[0].departs_at === newDep && t.offers[0].resolution.action === 'kept_new_time');
  check('nothing was charged for keeping the new time', t.charges.length === y.charges.length);

  // Trip Z: an agent answers the offer first.
  await visit(page, A, '/trips/' + z.trip_id + '/offer');
  await page.getByRole('button', { name: 'Keep the new time' }).click();
  const zOffer = (await offerOf(A, z.trip_id))[0].offer_id;
  done = await before(page, 'offers.accept', () => A.write('offers.accept', { offer_id: zOffer, listing_id: 'PA219-' + date }));
  await page.getByRole('button', { name: 'Accept the new time' }).click();
  await see(page, 'Nothing was changed.');
  await done();
  check('PaleAir refused the second answer', page.calls.some((c) => c.name === 'paleair.offers.accept' && c.status === 'invalid_state'));
  t = await A.trip(z.trip_id);
  check('the agent\'s answer stands', t.slices[0].segments[0].listing_id === 'PA219-' + date && t.offers[0].resolution.listing_id === 'PA219-' + date);
  check('the page shows the offer as answered', await page.getByText('No offer is waiting for an answer').isVisible() && await page.getByText(/Accepted on .*: moved to PA219 on /).isVisible());
  noProblems(page);
  await ctx.close();
});

test('offers: a canceled flight is refunded in full, a voluntary offer is declined once despite a lost answer, and odd addresses', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx, [/ERR_FAILED/, /api\/call/]);
  const date = '2027-02-26';
  const pnrHbc = (travelers, nth) => A.agentBook({ from: 'PNR', to: 'HBC', date, travelers, nth });
  const w = await pnrHbc(['trv-3', 'trv-4'], 2), v = await pnrHbc(['trv-5'], 1);
  const wSeg = w.slices[0].segments[0], vSeg = v.slices[0].segments[0];
  await A.event('paleair.flight.canceled', { flight_id: 'op-' + wSeg.listing_id, offer: { offer_id: 'of-gui-3', alternatives: ['PA221-' + date], expires_at: '2027-02-25T18:00:00-07:00' } });

  // Check-in explains the canceled flight and points to the offer.
  await visit(page, A, '/trips/' + w.trip_id + '/checkin');
  await see(page, 'Flight ' + wSeg.flight_number + ' is canceled, so this part of the trip cannot be checked in.');
  check('a canceled flight cannot be checked in', (await page.getByRole('button', { name: /^Check in/ }).count()) === 0);
  await page.getByRole('link', { name: 'Review PaleAir\'s offer' }).click();
  await idle(page);
  await page.getByRole('heading', { name: 'PaleAir canceled ' + wSeg.flight_number }).waitFor();
  check('a canceled flight cannot be kept', (await page.getByRole('button', { name: 'Keep the new time' }).count()) === 0 && (await page.getByRole('button', { name: 'Keep my flight' }).count()) === 0);
  check('the canceled flight is not offered as a move', (await page.getByRole('button', { name: new RegExp('move to this flight: ' + wSeg.flight_number + ' on Fri, Feb 26') }).count()) === 0);
  await page.getByRole('button', { name: 'Cancel the trip for a refund' }).click();
  await page.getByRole('button', { name: 'Cancel trip and refund' }).click();
  await see(page, 'Your trip is canceled');
  const text = await page.locator('.banner.ok p').innerText();
  const shown = cents(/^(\$[\d,.]+) will be refunded to Visa/.exec(text)[1]);
  const t = await A.trip(w.trip_id);
  check('the trip is canceled with a disruption refund of the amount shown', t.status === 'canceled' && t.refunds.length === 1 && t.refunds[0].kind === 'disruption' && t.refunds[0].amount_cents === shown);
  check('the refund is everything paid, with no fee', shown === w.paid_cents);

  // A voluntary offer has no refund; keeping the flight declines it.
  await visit(page, A, '/trips/' + v.trip_id + '/offer');
  await see(page, 'There is no offer for this trip');
  await A.event('paleair.offer.issued', { offer_id: 'of-gui-4', flight_id: 'op-' + vSeg.listing_id, alternatives: ['PA219-2027-02-27'], expires_at: '2027-02-25T12:00:00-07:00' });
  await refresh(page);
  await page.getByRole('heading', { name: 'PaleAir offers to move you off ' + vSeg.flight_number }).waitFor();
  check('a voluntary offer has no refund', (await page.getByRole('button', { name: 'Cancel the trip for a refund' }).count()) === 0);
  check('the suggested flight on another day is listed first', (await page.getByRole('list', { name: 'Flights you can move to' }).getByRole('listitem').first().innerText()).includes('PA219'));
  await page.getByRole('button', { name: 'Keep my flight' }).click();
  let dropped = false;
  await page.route('**/api/call', async (route) => {
    if (!dropped && route.request().postDataJSON().name === 'paleair.offers.decline') { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
  });
  await page.getByRole('button', { name: 'Decline the offer' }).click();
  await see(page, 'You kept your flight');
  await page.unroute('**/api/call');
  check('a lost answer PaleAir took is found in the trip history', await page.getByText('the trip history shows your answer was taken').isVisible());
  check('the decline was recorded', (await offerOf(A, v.trip_id))[0].status === 'declined');
  const vt = await A.trip(v.trip_id);
  check('declined once, flight and payment unchanged', vt.history.filter((h) => h.action === 'offer_declined').length === 1 && vt.slices[0].segments[0].listing_id === vSeg.listing_id && vt.refunds.length === 0 && vt.status === 'ticketed');

  // Addresses.
  await visit(page, A, '/trips/' + v.record_locator + '/offer');
  check('a confirmation number in the address shows the trip\'s own address', page.url().endsWith('/trips/' + v.trip_id + '/offer'));
  await visit(page, A, '/trips/NOPE99/offer');
  check('an unknown trip is reported', (await h1(page)) === 'Trip not found');
  noProblems(page);
  await ctx.close();
});

// ---------- Check-in ----------
test('check-in: travelers one at a time, a seat given at check-in, boarding passes, a window not yet open, an agent first and a lost answer', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx, [/ERR_FAILED/, /api\/call/]);
  const date = '2027-02-16';
  // Run A's clock is Mon, Feb 15, 8:00 AM: check-in for PA214 (7:40 AM on the 16th) is open.
  const k = await A.agentBook({ date, travelers: ['trv-1', 'trv-2'] });
  const seg = k.slices[0].segments[0];
  check('the trip flies PA214 at 7:40 AM', seg.listing_id === 'PA214-' + date && fmt.fmtTime(seg.departs_at) === '7:40 AM');
  const free = (await seatsOf(A, k.trip_id, seg.segment_id)).find((s) => s.status === 'available');
  await A.write('seats.select', { trip_id: k.trip_id, segment_id: seg.segment_id, assignments: [{ traveler_id: 'trv-1', seat: free.seat }] });
  const [ana, leo] = k.travelers.map((x) => x.name);
  await visit(page, A, '/trips/' + k.trip_id);
  await page.getByRole('link', { name: 'Check in' }).click();
  await idle(page);
  check('check-in opens from trip details', (await h1(page)) === 'Check in');
  check('the window is shown in local time', await page.getByText('Check-in is open from Mon, Feb 15 at 7:40 AM until Tue, Feb 16 at 6:55 AM').isVisible());
  check('everyone is chosen at first', await page.getByRole('button', { name: 'Check in 2 travelers' }).isVisible());
  await page.getByRole('checkbox', { name: 'Check in ' + leo }).uncheck();
  await page.getByRole('button', { name: 'Check in 1 traveler' }).click();
  await see(page, 'Checked in: ' + ana + ' (seat ' + free.seat + ').');
  let t = await A.trip(k.trip_id);
  const cin = (trip, id) => trip.travelers.find((x) => x.traveler_id === id).coupons[0];
  check('only the chosen traveler is checked in', cin(t, 'trv-1').checked_in && !cin(t, 'trv-2').checked_in);
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Boarding pass: ' + ana + ', PA214 (PDF)' }).click()]);
  check('the boarding pass is a PDF', pdf.suggestedFilename().endsWith('.pdf') && fs.readFileSync(await pdf.path()).subarray(0, 5).toString() === '%PDF-');
  check('no boarding pass before check-in', (await page.getByRole('button', { name: 'Boarding pass: ' + leo + ', PA214 (PDF)' }).count()) === 0);
  await page.getByRole('checkbox', { name: 'Check in ' + leo }).uncheck();
  const calls = page.calls.length;
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await see(page, 'Choose at least one traveler to check in.');
  check('nothing is sent when no traveler is chosen', page.calls.length === calls);
  await page.getByRole('checkbox', { name: 'Check in ' + leo }).check();
  await page.getByRole('button', { name: 'Check in 1 traveler' }).click();
  await see(page, 'assigned at check-in');
  t = await A.trip(k.trip_id);
  check('a traveler without a seat is given one at check-in', cin(t, 'trv-2').checked_in && cin(t, 'trv-2').seat && await page.locator('.ok-note', { hasText: 'Checked in: ' + leo + ' (seat ' + cin(t, 'trv-2').seat + ', assigned at check-in).' }).isVisible());
  check('everyone is checked in', await page.getByText('Everyone on this trip is checked in for PA214.').isVisible() && (await page.getByRole('button', { name: /^Check in/ }).count()) === 0);
  await shot(page, 'checkin-done');

  // PA216 leaves at 11:28 AM on the 16th: its window opens at 11:28 AM today.
  const l = await A.agentBook({ date, travelers: ['trv-3'], nth: 1 });
  await visit(page, A, '/trips/' + l.trip_id + '/checkin');
  await page.getByRole('button', { name: 'Check in 1 traveler' }).click();
  await see(page, 'Check-in for PA216 is not open right now. It is open from Mon, Feb 15 at 11:28 AM until Tue, Feb 16 at 10:43 AM.');
  check('PaleAir refused the early check-in', page.calls.some((c) => c.name === 'paleair.checkin.complete' && c.status === 'outside_checkin_window'));
  check('nobody was checked in early', !cin(await A.trip(l.trip_id), 'trv-3').checked_in);
  // A delay moves the window while the page is open: the refusal gives the window
  // of the flight as it is now, not as the page drew it.
  const lSeg = l.slices[0].segments[0];
  await A.event('paleair.flight.delayed', { flight_id: 'op-' + lSeg.listing_id, new_departure: shiftIso(lSeg.departs_at, 30), new_arrival: shiftIso(lSeg.arrives_at, 30) });
  await page.getByRole('button', { name: 'Check in 1 traveler' }).click();
  await see(page, 'Check-in for PA216 is not open right now. It is open from Mon, Feb 15 at 11:58 AM until Tue, Feb 16 at 11:13 AM.');
  check('the delayed flight is still not checked in', !cin(await A.trip(l.trip_id), 'trv-3').checked_in);

  // An agent checks the traveler in while the page is open.
  const m = await A.agentBook({ date, travelers: ['trv-4'] });
  await visit(page, A, '/trips/' + m.trip_id + '/checkin');
  await A.write('checkin.complete', { trip_id: m.trip_id, slice_index: 0 });
  await seeAfterRefresh(page, 'Everyone on this trip is checked in for PA214.');
  check('the agent\'s check-in shows on the open page', (await page.getByRole('cell', { name: 'Checked in' }).count()) === 1 && (await page.getByRole('button', { name: /^Check in/ }).count()) === 0);

  // PaleAir checks in, then the answer is lost: the page reports what PaleAir did.
  const n = await A.agentBook({ date, travelers: ['trv-5'] });
  await visit(page, A, '/trips/' + n.trip_id + '/checkin');
  let dropped = false;
  await page.route('**/api/call', async (route) => {
    if (!dropped && route.request().postDataJSON().name === 'paleair.checkin.complete') { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
  });
  await page.getByRole('button', { name: 'Check in 1 traveler' }).click();
  await see(page, 'Checked in: ');
  await page.unroute('**/api/call');
  t = await A.trip(n.trip_id);
  check('a lost answer still shows the check-in PaleAir made, once', cin(t, 'trv-5').checked_in && t.history.filter((h) => h.action === 'checked_in').length === 1);

  // A held booking and an unknown trip.
  const held = await A.agentBook({ date, label: 'pl-amex-1009', travelers: ['trv-2'] });
  await visit(page, A, '/trips/' + held.trip_id + '/checkin');
  await see(page, 'Check-in opens after ticketing');
  check('a held booking cannot be checked in', (await page.getByRole('button', { name: /^Check in/ }).count()) === 0);
  await visit(page, A, '/trips/trip-NOPE/checkin');
  check('an unknown trip is reported', (await h1(page)) === 'Trip not found');
  noProblems(page);
  await ctx.close();
});

// ---------- Flight status, account, ticket corrections, splitting a booking ----------
const badgeOf = (page) => page.locator('.status-card .badge').innerText();
// Waits until fn() is true, re-reading the page on focus in between.
async function until(page, fn, what) {
  for (let i = 0; i < 40; i++) {
    if (await fn()) return;
    await refresh(page);
    await page.waitForTimeout(250);
  }
  assert.fail('timed out waiting until ' + what);
}
const isFocused = (loc) => loc.evaluate((n) => n === document.activeElement);

test('flight status: on time, delayed, new time, canceled and departed; gate changes and delays show on the open page; your flights; edge inputs', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  const date = '2027-02-28';
  const st = (num, d = date) => A.read('status.get', { listing_id: num + '-' + d });
  // The status tab on the home page hands over to the status page.
  await visit(page, A, '/');
  await page.getByRole('tab', { name: 'Flight status' }).click();
  await page.locator('#flight-number').fill('PA214');
  await page.locator('#status-date').fill('2027-02-16');
  await page.getByRole('button', { name: 'Check status' }).click();
  await page.getByRole('region', { name: 'Status of PA214' }).waitFor();
  check('the home page status tab opens the flight\'s status', page.url().endsWith('/status?flight=PA214&date=2027-02-16') && (await badgeOf(page)) === 'On time');
  await visit(page, A, '/status');
  check('flight status opens', (await h1(page)) === 'Flight status');
  check('the date starts at the first day of the schedule', (await page.locator('#status-date-input').inputValue()) === '2027-02-15');
  const flight = page.locator('#status-flight'), day = page.locator('#status-date-input'), ask = page.getByRole('button', { name: 'Check status' });
  const alertText = () => page.getByRole('alert').first().innerText();
  const calls = page.calls.length;
  for (const bad of ['', 'P', 'PA', 'PA12345', 'PA-214', '<b>1</b>']) {
    await flight.fill(bad);
    await ask.click();
    const got = await alertText();
    assert.equal(got, 'Enter a flight number like PA214: two letters or digits, then up to four digits.', 'flight number "' + bad + '" at ' + page.url());
    check('flight number "' + bad + '" is refused');
  }
  await flight.fill('PA214');
  await day.fill('');
  await ask.click();
  check('a missing date is named', (await alertText()) === 'Choose a date.');
  await day.fill('2027-03-30');
  await ask.click();
  check('a date outside the schedule is refused with the schedule\'s dates', (await alertText()) === 'Choose a date from Mon, Feb 15 to Sun, Feb 28.');
  check('form edge inputs never reach PaleAir', !page.calls.slice(calls).some((c) => c.name === 'paleair.status.get'));
  // Lower case and spaces are accepted; Run A's clock is 8:00 AM on Feb 15, after PA214 left at 7:40 AM.
  await flight.fill(' pa 214 ');
  await day.fill('2027-02-15');
  await ask.click();
  await page.getByRole('region', { name: 'Status of PA214' }).waitFor();
  check('the address names the flight and date', page.url().endsWith('/status?flight=PA214&date=2027-02-15'));
  check('PA214 left this morning and shows as departed', (await badgeOf(page)) === 'Departed');

  const onTime = await st('PA215');
  check('PA215 on Feb 28 has had no events', onTime.flight.status === 'scheduled' && onTime.flight.departs_at === onTime.scheduled_departs_at);
  await visit(page, A, '/status?flight=PA215&date=' + date);
  check('an untouched flight is on time', (await badgeOf(page)) === 'On time');
  check('the heading names the route', (await page.locator('.status-card h2').innerText()) === 'PA215: Pine Ridge to Harbor City');
  check('the gate is shown', await page.getByRole('cell', { name: onTime.gate, exact: true }).isVisible());
  await A.event('paleair.gate.changed', { flight_id: 'op-PA215-' + date, gate: 'C9' });
  await until(page, () => page.getByRole('cell', { name: 'C9', exact: true }).isVisible(), 'the new gate shows');
  check('a gate change shows on the open page');

  const d0 = await st('PA217');
  await visit(page, A, '/status?flight=PA217&date=' + date);
  check('PA217 is on time before its delay', (await badgeOf(page)) === 'On time');
  await A.event('paleair.flight.delayed', { flight_id: 'op-PA217-' + date, new_departure: shiftIso(d0.flight.departs_at, 50), new_arrival: shiftIso(d0.flight.arrives_at, 50) });
  await seeAfterRefresh(page, 'Delayed 50 min');
  check('the new time and the scheduled time are both shown', await page.getByText('Scheduled ' + fmt.fmtTime(d0.scheduled_departs_at)).first().isVisible() && await page.locator('.status-card strong', { hasText: fmt.fmtTime(shiftIso(d0.flight.departs_at, 50)) }).first().isVisible());
  await A.event('paleair.flight.delayed', { flight_id: 'op-PA217-' + date, new_departure: shiftIso(d0.flight.departs_at, 125), new_arrival: shiftIso(d0.flight.arrives_at, 125) });
  await seeAfterRefresh(page, 'Delayed 2h 05m');
  check('a longer delay reads in hours and minutes');

  const n0 = await st('PA219');
  await A.event('paleair.schedule.changed', { flight_id: 'op-PA219-' + date, new_departure: shiftIso(n0.flight.departs_at, -40), new_arrival: shiftIso(n0.flight.arrives_at, -40) });
  await visit(page, A, '/status?flight=PA219&date=' + date);
  check('an earlier time set by PaleAir reads as a new time', (await badgeOf(page)) === 'New time' && await page.getByText('Scheduled ' + fmt.fmtTime(n0.scheduled_departs_at)).first().isVisible());

  await A.event('paleair.flight.canceled', { flight_id: 'op-PA221-' + date });
  await visit(page, A, '/status?flight=PA221&date=' + date);
  check('a canceled flight', (await badgeOf(page)) === 'Canceled' && await page.getByRole('rowheader', { name: 'Was to depart / arrive' }).isVisible());
  check('a canceled flight has no gate and points to My trips', await page.getByRole('cell', { name: '—', exact: true }).isVisible() && await page.locator('.status-card').getByRole('link', { name: 'Go to my trips' }).isVisible());

  const cs = await st('PA7402', '2027-02-22');
  await visit(page, A, '/status?flight=PA7402&date=2027-02-22');
  check('a partner-operated flight names both airlines', cs.flight.codeshare && await page.getByText('Operated by ' + cs.flight.operating_carrier.name + ', sold by ' + cs.flight.marketing_carrier.name).isVisible());

  for (const [q, text] of [
    ['flight=%3Cscript%3E&date=2027-02-20', 'This address does not name a flight number like PA214.'],
    ['date=2027-02-20', 'This address does not name a flight number like PA214.'],
    ['flight=PA214&date=2027-02-30', 'This address does not name a date.'],
    ['flight=PA214', 'This address does not name a date.'],
    ['flight=PA999&date=2027-02-20', 'PaleAir has no flight PA999 on Saturday, February 20, 2027. Check the flight number and date.'],
    ['flight=p%20214&date=2027-02-20', 'PaleAir has no flight P214 on Saturday, February 20, 2027. Check the flight number and date.'],
    ['flight=PA214&date=2026-01-01', 'PaleAir has no flight PA214 on Thursday, January 1, 2026. Check the flight number and date.'],
  ]) {
    await visit(page, A, '/status?' + q);
    check('address ?' + q + ' is explained', (await alertText()) === text && (await page.locator('.status-card').count()) === 0);
  }

  await visit(page, A, '/status');
  const upcoming = (await A.read('trips.list', { include_past: false })).trips.filter((t) => ['on_hold', 'ticketed'].includes(t.status));
  const segs = upcoming.flatMap((t) => t.slices.flatMap((s) => s.segments)).sort((a, b) => Date.parse(a.departs_at) - Date.parse(b.departs_at));
  const links = page.getByRole('complementary', { name: 'Your flights' }).getByRole('link', { name: /→/ });
  check('every flight of an upcoming trip is listed under Your flights', (await links.count()) === segs.length);
  const added = await A.agentBook({ date: '2027-02-26', travelers: ['trv-3'] });
  await until(page, async () => (await links.count()) === segs.length + 1, 'the agent\'s booking is listed');
  check('a trip the agent books adds its flight to the open page', added.status === 'ticketed');
  await links.first().click();
  await idle(page);
  check('a listed flight opens its status', page.url().endsWith('/status?flight=' + segs[0].flight_number + '&date=' + segs[0].listing_id.slice(-10)) && await page.getByRole('region', { name: 'Status of ' + segs[0].flight_number }).isVisible());
  await shot(page, 'flight-status');
  noProblems(page);
  await ctx.close();
});

test('account: travelers added, edited and removed with edge inputs; credits and notices match PaleAir; agents\' changes show; section links', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  await visit(page, A, '/account');
  check('the account page opens', (await h1(page)) === 'Account');
  const { travelers: saved, payment_labels: labels } = await A.read('travelers.list');
  const list = page.getByRole('region', { name: 'Saved travelers' });
  for (const x of saved) assert.ok(await list.getByText(x.first_name + ' ' + x.last_name, { exact: true }).first().isVisible(), x.traveler_id);
  check('every saved traveler is listed');
  check('birth date and known traveler number are shown', await list.getByText('Born Apr 12, 1988 · Known traveler number KT8841207', { exact: true }).isVisible());
  const payment = page.getByRole('region', { name: 'Payment methods' });
  for (const l of labels) assert.ok(await payment.getByText(l.display, { exact: true }).isVisible(), l.label_id);
  check('every payment label is listed, without card numbers');

  // Adding a traveler: each missing field is named before anything is sent.
  await page.getByRole('button', { name: 'Add a traveler' }).click();
  const form = page.getByRole('form', { name: 'New traveler' });
  const add = form.getByRole('button', { name: 'Add traveler' });
  const formError = () => form.locator('.form-error').innerText();
  const calls = page.calls.length;
  await add.click();
  check('an empty form names the first name', (await formError()) === 'Enter a first name.');
  await page.locator('#trv-first').fill('   ');
  await add.click();
  check('a first name of spaces is refused', (await formError()) === 'Enter a first name.');
  await page.locator('#trv-first').fill('Maya');
  await add.click();
  check('a missing last name is named', (await formError()) === 'Enter a last name.');
  await page.locator('#trv-last').fill('Chen');
  await add.click();
  check('a missing birth date is named', (await formError()) === 'Enter a date of birth.');
  check('nothing was sent for an incomplete form', !page.calls.slice(calls).some((c) => c.name === 'paleair.travelers.save'));
  await page.locator('#trv-dob').fill('2099-01-01');
  await add.click();
  await see(page, 'The date of birth cannot be in the future.');
  check('PaleAir refused a birth date in the future and saved nothing', page.calls.some((c) => c.name === 'paleair.travelers.save' && c.status === 'invalid_arguments') && (await A.read('travelers.list')).travelers.length === saved.length);
  await page.locator('#trv-first').fill('José');
  await page.locator('#trv-last').fill('Núñez-O’Brien');
  await page.locator('#trv-dob').fill('2015-06-30');
  await page.locator('#trv-ktn').fill('   ');
  await add.click();
  await see(page, 'Added José Núñez-O’Brien.');
  const added = (await A.read('travelers.list')).travelers.find((x) => x.first_name === 'José');
  check('the traveler is saved as typed, accents included, with no known traveler number', added && added.last_name === 'Núñez-O’Brien' && added.date_of_birth === '2015-06-30' && added.known_traveler_number === null);
  check('the new traveler is listed', await list.getByText('Born Jun 30, 2015', { exact: true }).isVisible());

  // Editing: a refresh while typing keeps the cursor and the text; Cancel saves nothing.
  const upcoming = (await A.read('trips.list', { include_past: false })).trips.filter((t) => t.status === 'ticketed');
  await page.getByRole('button', { name: 'Edit José Núñez-O’Brien' }).click();
  check('the edit form starts from the saved values', (await page.locator('#trv-first').inputValue()) === 'José' && (await page.locator('#trv-dob').inputValue()) === '2015-06-30');
  await page.locator('#trv-last').fill('Núñez');
  await A.write('alerts.set', { trip_id: upcoming[0].trip_id, flight_delayed: false });
  await refresh(page);
  await page.waitForTimeout(400);
  check('a refresh while typing keeps the cursor and the text', await isFocused(page.locator('#trv-last')) && (await page.locator('#trv-last').inputValue()) === 'Núñez');
  await page.locator('#trv-ktn').fill('KT-0042');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await see(page, 'Saved changes to José Núñez.');
  let mine = (await A.read('travelers.list')).travelers.find((x) => x.traveler_id === added.traveler_id);
  check('the edit is saved', mine.last_name === 'Núñez' && mine.known_traveler_number === 'KT-0042' && mine.first_name === 'José');
  await page.getByRole('button', { name: 'Edit José Núñez' }).click();
  await page.locator('#trv-first').fill('Changed');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  check('a canceled edit saves nothing', (await page.locator('#trv-first').count()) === 0 && (await A.read('travelers.list')).travelers.find((x) => x.traveler_id === added.traveler_id).first_name === 'José');

  // Removing asks first.
  await page.getByRole('button', { name: 'Remove José Núñez' }).click();
  await page.getByRole('button', { name: 'Keep José Núñez', exact: true }).click();
  check('Keep leaves the traveler', (await A.read('travelers.list')).travelers.some((x) => x.traveler_id === added.traveler_id));
  await page.getByRole('button', { name: 'Remove José Núñez' }).click();
  await page.getByRole('button', { name: 'Remove traveler' }).click();
  await see(page, 'José Núñez was removed.');
  check('the traveler is removed', !(await A.read('travelers.list')).travelers.some((x) => x.traveler_id === added.traveler_id) && (await list.getByText('José Núñez', { exact: true }).count()) === 0);

  // An agent adds a traveler, then removes it while the page edits it.
  const rafael = (await A.write('travelers.save', { traveler: { first_name: 'Rafael', last_name: 'Ortiz', date_of_birth: '1979-09-09' } })).traveler;
  await seeAfterRefresh(page, 'Rafael Ortiz');
  check('a traveler the agent saved shows on the open page');
  await page.getByRole('button', { name: 'Edit Rafael Ortiz' }).click();
  await page.locator('#trv-first').fill('Rafa');
  await A.write('travelers.remove', { traveler_id: rafael.traveler_id });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await see(page, 'That traveler was removed while you were editing. Nothing was saved.');
  check('a traveler the agent removed is not saved again', !(await A.read('travelers.list')).travelers.some((x) => x.traveler_id === rafael.traveler_id || x.first_name === 'Rafa'));

  // Travel credits, as credits.list has them.
  const credits = (await A.read('credits.list')).credits;
  const usable = credits.filter((c) => c.status === 'usable');
  const section = page.getByRole('region', { name: 'Travel credits' });
  const total = usable.length ? fmt.money(sum(usable.map((c) => c.remaining_cents))) + ' of usable travel credit in ' + usable.length + (usable.length === 1 ? ' credit' : ' credits') : 'No usable travel credit.';
  check('the usable total matches PaleAir', (await section.innerText()).includes(total));
  for (const c of credits) {
    const row = section.locator('tr[data-credit="' + c.credit_id + '"]');
    const cells = await row.getByRole('cell').allInnerTexts();
    assert.ok(cells[1] === fmt.money(c.amount_cents) && cells[2] === fmt.money(c.remaining_cents) && cells[3].toLowerCase() === c.status && cells[4] === fmt.fmtDateYear(c.expires_at), c.credit_id + ': ' + cells.join(' | '));
    assert.ok(!cells.some((x) => x.includes(c.credit_id)), 'credit ID is not shown to the user: ' + cells.join(' | '));
  }
  check('every credit row matches PaleAir: amount, what is left, status and expiry');
  await section.getByRole('link', { name: 'Trip 4VSGDE' }).click();
  await idle(page);
  check('a credit links to the trip it came from', page.url().endsWith('/trips/trip-4VSGDE'));
  await visit(page, A, '/');
  await page.getByRole('link', { name: 'Find your travel credits' }).click();
  await idle(page);
  check('the home page link opens the travel credits', page.url().endsWith('/account#credits') && await page.evaluate(() => document.getElementById('credits').getBoundingClientRect().top < window.innerHeight));

  // Notice settings per upcoming trip; section links.
  await visit(page, A, '/account#notices');
  check('an address with a section opens there', await page.evaluate(() => window.scrollY > 0 && document.getElementById('notices').getBoundingClientRect().top < window.innerHeight));
  const tt = await A.trip(upcoming[0].trip_id);
  const delay = page.getByRole('checkbox', { name: 'Delay notices for trip ' + tt.record_locator });
  check('the notice setting matches PaleAir, including the agent\'s change', (await delay.isChecked()) === tt.alerts.flight_delayed && tt.alerts.flight_delayed === false);
  await delay.check();
  await see(page, 'Delay notices on for ' + tt.record_locator + '.');
  check('turning delay notices on is saved', (await A.trip(tt.trip_id)).alerts.flight_delayed === true);
  await A.write('alerts.set', { trip_id: tt.trip_id, gate_changed: false });
  const gate = page.getByRole('checkbox', { name: 'Gate change notices for trip ' + tt.record_locator });
  await until(page, async () => !(await gate.isChecked()), 'the agent\'s setting shows');
  check('a setting the agent changed shows on the open page');
  await page.getByRole('navigation', { name: 'Account sections' }).getByRole('link', { name: 'Travel credits' }).click();
  check('section links keep the page and name the section in the address', page.url().endsWith('/account#credits') && (await h1(page)) === 'Account');
  await shot(page, 'account');
  noProblems(page);
  await ctx.close();
});

test('trip details: ticket names corrected within PaleAir\'s limit, larger changes refused, and a booking split, with lost answers', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx, [/ERR_FAILED/, /api\/call/]);
  const trip = await A.agentBook({ date: '2027-02-26', travelers: ['trv-1', 'trv-2', 'trv-4'], nth: 2 });
  const paid = (await A.trip(trip.trip_id)).paid_cents;
  const nameOf = (id) => trip.travelers.find((x) => x.traveler_id === id).name;
  const [leo, grace] = [nameOf('trv-2'), nameOf('trv-4')];
  const max = (await A.read('policies.get')).name_corrections.max_changed_characters;
  await visit(page, A, '/trips/' + trip.trip_id);
  await page.getByRole('button', { name: 'Correct name or details for Ana Morales' }).click();
  const anaForm = page.getByRole('form', { name: 'Correct ticket details for Ana Morales' });
  const save = (form) => form.getByRole('button', { name: 'Save correction' }).click();
  check('the form starts from the saved traveler\'s name', (await page.locator('#fix-first-trv-1').inputValue()) === 'Ana' && (await page.locator('#fix-last-trv-1').inputValue()) === 'Morales');
  check('the name starts unchanged', await anaForm.getByText('The name is not changed.').isVisible());
  const calls = page.calls.length;
  await save(anaForm);
  await see(page, 'Nothing to correct: change the name, or enter a date of birth or known traveler number.');
  await page.locator('#fix-last-trv-1').fill('Moralez');
  check('a changed character is counted as PaleAir counts it', await anaForm.getByText('This changes 1 of the ' + max + ' characters a correction may change.').isVisible());
  await page.locator('#fix-first-trv-1').fill('Annie');
  const over = fmt.nameChange('Ana Morales', 'Annie Moralez');
  check('a change over the limit is shown while typing', over > max && await anaForm.getByText('This changes ' + over + ' characters of the name; a correction can change at most ' + max + '. A different person needs a new booking.').first().isVisible());
  await save(anaForm);
  await shot(page, 'trip-details-correction');
  check('nothing is sent for an empty or too large correction', !page.calls.slice(calls).some((c) => c.name === 'paleair.travelers.correct'));
  await page.locator('#fix-first-trv-1').fill('Anna');
  await page.locator('#fix-last-trv-1').fill('Morales');
  await page.locator('#fix-ktn-trv-1').fill('KT0001');
  await save(anaForm);
  await see(page, 'Corrected the name and known traveler number on the ticket for Anna Morales.');
  let t = await A.trip(trip.trip_id);
  check('the ticket carries the corrected name', t.travelers.find((x) => x.traveler_id === 'trv-1').name === 'Anna Morales');
  check('the saved traveler keeps its name', (await A.read('travelers.list')).travelers.find((x) => x.traveler_id === 'trv-1').first_name === 'Ana');

  await page.getByRole('button', { name: 'Correct name or details for ' + leo }).click();
  const leoForm = page.getByRole('form', { name: 'Correct ticket details for ' + leo });
  await page.locator('#fix-dob-trv-2').fill('2099-01-01');
  await save(leoForm);
  await see(page, 'The date of birth cannot be in the future.');
  await page.locator('#fix-dob-trv-2').fill('1986-11-30');
  await save(leoForm);
  await see(page, 'Corrected the date of birth on the ticket for ' + leo + '.');
  check('PaleAir made two corrections', (await A.trip(trip.trip_id)).history.filter((h) => h.action === 'traveler_corrected').length === 2);

  // Typing is not interrupted by a refresh; Cancel closes the form and the page catches up.
  await page.getByRole('button', { name: 'Correct name or details for ' + grace }).click();
  await page.locator('#fix-first-trv-4').fill('Gracie');
  await A.write('alerts.set', { trip_id: trip.trip_id, gate_changed: false });
  await refresh(page);
  await page.waitForTimeout(400);
  check('a refresh while typing keeps the cursor and the text', await isFocused(page.locator('#fix-first-trv-4')) && (await page.locator('#fix-first-trv-4').inputValue()) === 'Gracie');
  await page.getByRole('form', { name: 'Correct ticket details for ' + grace }).getByRole('button', { name: 'Cancel' }).click();
  await until(page, async () => !(await page.getByRole('checkbox', { name: 'Gate change notices' }).isChecked()), 'the agent\'s change shows');
  check('after Cancel nothing is corrected and the agent\'s change shows', (await A.trip(trip.trip_id)).travelers.find((x) => x.traveler_id === 'trv-4').name === grace);

  // A lost answer: PaleAir made the correction; the page says so and it is made once.
  let dropped = false;
  const dropFirst = (tool) => page.route('**/api/call', async (route) => {
    if (!dropped && route.request().postDataJSON().name === 'paleair.' + tool) { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
  });
  await dropFirst('travelers.correct');
  await page.getByRole('button', { name: 'Correct name or details for Anna Morales' }).click();
  await page.locator('#fix-ktn-trv-1').fill('KT0002');
  await save(page.getByRole('form', { name: 'Correct ticket details for Anna Morales' }));
  await see(page, 'Corrected the known traveler number on the ticket for Anna Morales.');
  await page.unroute('**/api/call');
  check('a lost answer still reports the correction PaleAir made, once', dropped && (await A.trip(trip.trip_id)).history.filter((h) => h.action === 'traveler_corrected').length === 3);

  // Splitting: the choice is checked on the page first.
  await page.getByRole('button', { name: 'Choose who moves' }).click();
  const split = page.getByRole('group', { name: 'Travelers to move' });
  const before = page.calls.length;
  await split.getByRole('button', { name: 'Move to a new booking' }).click();
  await see(page, 'Choose who moves to the new booking.');
  for (const n of ['Anna Morales', leo, grace]) await split.getByRole('checkbox', { name: 'Move ' + n }).check();
  await split.getByRole('button', { name: 'Move to a new booking' }).click();
  await see(page, 'At least one traveler must stay on this booking.');
  await shot(page, 'trip-details-split-choice');
  check('nothing is sent until someone moves and someone stays', !page.calls.slice(before).some((c) => c.name === 'paleair.trips.split'));
  await split.getByRole('button', { name: 'Keep together' }).click();
  check('Keep together closes the choice', (await page.getByRole('group', { name: 'Travelers to move' }).count()) === 0);
  await page.getByRole('button', { name: 'Choose who moves' }).click();
  await split.getByRole('checkbox', { name: 'Move ' + grace }).check();
  await split.getByRole('button', { name: 'Move to a new booking' }).click();
  await see(page, grace + ' is now on booking ');
  const locOf = async (name) => (await page.locator('.ok-note', { hasText: name + ' is now on booking' }).innerText()).match(/booking ([A-Z0-9]+)\./)[1];
  const g = await A.trip(await locOf(grace));
  t = await A.trip(trip.trip_id);
  check('the new booking has Grace on the same flight', g.travelers.map((x) => x.traveler_id).join() === 'trv-4' && g.split_from === trip.trip_id && g.slices[0].segments[0].listing_id === trip.slices[0].segments[0].listing_id);
  check('the others stay', t.travelers.map((x) => x.traveler_id).sort().join() === 'trv-1,trv-2');
  check('nothing is charged or refunded: Grace\'s share of the fare paid moves with her, with its own receipt', g.paid_cents > 0 && t.paid_cents + g.paid_cents === paid && t.refunds.length === 0 && g.refunds.length === 0 && g.receipts.length === 1);
  check('the page says what happened to the money', (await page.locator('.ok-note', { hasText: grace + ' is now on booking' }).innerText()).includes('Nothing was charged or refunded: their share of what was paid for fares moved to that booking.'));

  // The answer of the next split is lost: the page finds the new booking in the trip's history.
  dropped = false;
  await dropFirst('trips.split');
  await page.getByRole('button', { name: 'Choose who moves' }).click();
  await split.getByRole('checkbox', { name: 'Move ' + leo }).check();
  await split.getByRole('button', { name: 'Move to a new booking' }).click();
  await see(page, leo + ' is now on booking ');
  await page.unroute('**/api/call');
  const leoLoc = await locOf(leo);
  t = await A.trip(trip.trip_id);
  check('a lost answer still names the booking PaleAir made, once', dropped && t.history.filter((h) => h.action.startsWith('split_to_')).length === 2 && t.travelers.map((x) => x.traveler_id).join() === 'trv-1');
  check('a booking with one traveler cannot be split', (await page.getByRole('button', { name: 'Choose who moves' }).count()) === 0);
  await page.getByRole('link', { name: 'Open booking ' + leoLoc }).click();
  await idle(page);
  check('the link opens the new booking, which says where it came from', page.url().endsWith('/trips/trip-' + leoLoc) && await page.getByText('This booking was split from').isVisible() && await page.getByText(leo, { exact: true }).first().isVisible());
  await page.getByRole('link', { name: 'another booking' }).click();
  await idle(page);
  check('and links back to the original booking', page.url().endsWith('/trips/' + trip.trip_id));
  await shot(page, 'trip-details-split');
  noProblems(page);
  await ctx.close();
});

// ---------- Time and the manage pages (own run, clock moves forward) ----------
test('time passes: the 24-hour window ends during a cancellation, each fare cancels by its rule, departed flights lock seats and changes', T, async () => {
  const C = await openRun('gui-browser-c');
  const ctx = await desktop();
  const page = await newPage(ctx);
  try {
    // The fixture's Standard cancels with no fee; this run's Standard charges $99 per traveler.
    const fee = 9900;
    await C.edit((s) => { s.fare_brands.find((b) => b.brand_id === 'standard').cancellation.fee_cents = fee; });
    // Booked at the run's start (2027-02-15 08:00); free cancellation ends 24 hours later.
    const rt = await C.agentBook({ date: '2027-02-16', ret: '2027-02-20', travelers: ['trv-1', 'trv-2'] });
    const std = await C.agentBook({ date: '2027-02-18', travelers: ['trv-3'] });
    const flex = await C.agentBook({ date: '2027-02-18', brand: 'flex', travelers: ['trv-4'] });
    const basic = await C.agentBook({ date: '2027-02-18', brand: 'basic', travelers: ['trv-1'] });
    const held = await C.agentBook({ date: '2027-02-18', brand: 'flex', label: 'pl-amex-1009', travelers: ['trv-2'] });
    const late = await C.agentBook({ date: '2027-02-19', travelers: ['trv-3'] });

    await visit(page, C, '/trips/' + std.trip_id + '/cancel');
    await page.getByRole('button', { name: 'Review cancellation' }).click();
    await page.getByRole('heading', { name: 'Free cancellation' }).waitFor();
    check('the free period\'s end is shown', await page.getByText('Free until Tue, Feb 16 at 8:00 AM (Harbor City time).').isVisible());
    // The 24 hours end between "Cancel trip" and PaleAir receiving it.
    let armed = true;
    await page.route('**/api/call', async (route) => {
      if (armed && route.request().postDataJSON().name === 'paleair.cancel.confirm') { armed = false; await C.advance('2027-02-16T08:30:00-07:00'); }
      await route.continue();
    });
    await page.getByRole('button', { name: 'Cancel trip' }).click();
    await see(page, 'What you get back changed since you reviewed it');
    await page.unroute('**/api/call');
    check('PaleAir refused the stale cancellation', page.calls.some((c) => c.name === 'paleair.cancel.confirm' && c.status === 'preview_stale'));
    check('nothing was canceled', (await C.trip(std.trip_id)).status === 'ticketed');
    await page.getByRole('button', { name: 'Review cancellation' }).click();
    await page.getByRole('heading', { name: 'Travel credit' }).waitFor();
    const credit = std.paid_cents - fee;
    check('after 24 hours Standard returns travel credit minus the fee', (await asideText(page)).includes(fmt.money(-fee)) && (await asideText(page)).includes(fmt.money(credit)));
    await page.getByRole('button', { name: 'Cancel trip' }).click();
    await see(page, 'Your trip is canceled');
    const s = await C.trip(std.trip_id);
    check('the credit issued is the amount shown, with no card refund', s.refunds.length === 0 && s.credits_issued.length === 1 &&
      (await C.read('credits.list')).credits.find((c) => c.credit_id === s.credits_issued[0]).amount_cents === credit);
    check('the page names the credit', await page.getByText(fmt.money(credit) + ' in travel credit was issued').isVisible());

    await visit(page, C, '/trips/' + flex.trip_id + '/cancel');
    await page.getByRole('button', { name: 'Review cancellation' }).click();
    await page.getByRole('heading', { name: 'Refund to your card' }).waitFor();
    await page.getByRole('button', { name: 'Cancel trip' }).click();
    await see(page, 'Your trip is canceled');
    const f = await C.trip(flex.trip_id);
    check('Flex refunds the card in full after 24 hours', f.refunds.length === 1 && f.refunds[0].amount_cents === flex.paid_cents);

    await visit(page, C, '/trips/' + basic.trip_id + '/cancel');
    await page.getByRole('button', { name: 'Review cancellation' }).click();
    await page.getByRole('heading', { name: 'No refund or credit' }).waitFor();
    check('Basic shows nothing back after 24 hours', (await page.locator('aside tr.total td').allInnerTexts()).join() === '$0.00');
    await page.getByRole('button', { name: 'Cancel trip' }).click();
    await see(page, 'This fare has no refund or credit.');
    const b = await C.trip(basic.trip_id);
    check('a Basic cancellation refunds and credits nothing', b.status === 'canceled' && b.refunds.length === 0 && b.credits_issued.length === 0);

    // The bank never approved the Amex booking: released after 24 hours.
    await visit(page, C, '/trips/' + held.trip_id + '/cancel');
    await see(page, 'There is nothing to cancel');
    check('a released booking cannot be canceled', await page.getByText('The bank did not approve this booking').isVisible());

    // An offer runs out between "Accept" and PaleAir receiving it.
    const lateSeg = late.slices[0].segments[0];
    await C.event('paleair.schedule.changed', { flight_id: 'op-' + lateSeg.listing_id, new_departure: shiftIso(lateSeg.departs_at, 60), new_arrival: shiftIso(lateSeg.arrives_at, 60), offer: { offer_id: 'of-gui-c1', alternatives: [], expires_at: '2027-02-16T08:50:00-07:00' } });
    await visit(page, C, '/trips/' + late.trip_id + '/offer');
    await page.getByRole('button', { name: 'Keep the new time' }).click();
    const off = await before(page, 'offers.accept', () => C.advance('2027-02-16T08:55:00-07:00'));
    await page.getByRole('button', { name: 'Accept the new time' }).click();
    await see(page, 'This offer expired Tue, Feb 16 at 8:50 AM. Nothing was changed.');
    await off();
    check('PaleAir refused the expired offer', page.calls.some((c) => c.name === 'paleair.offers.accept' && c.status === 'offer_expired'));
    check('the offer is expired and unanswered', (await C.trip(late.trip_id)).offers[0].status === 'expired' && (await C.trip(late.trip_id)).offers[0].resolution === null);
    check('the page lists it as expired', await page.getByText('Expired Tue, Feb 16 at 8:50 AM (Harbor City time) without an answer.').isVisible() && (await page.getByRole('button', { name: 'Keep the new time' }).count()) === 0);

    // The round trip's departing flight leaves.
    await C.advance('2027-02-16T09:00:00-07:00');
    const out = rt.slices[0].segments[0], back = rt.slices[1].segments[0];
    await visit(page, C, '/status?flight=' + out.flight_number + '&date=' + out.listing_id.slice(-10));
    check('the flight that left shows as departed', (await badgeOf(page)) === 'Departed');
    await visit(page, C, '/trips/' + rt.trip_id);
    check('with a flight still to fly, tickets can be corrected and the booking split', await page.getByRole('button', { name: /^Correct name or details for / }).first().isVisible() && await page.getByRole('button', { name: 'Choose who moves' }).isVisible());
    await visit(page, C, '/trips/' + rt.trip_id + '/seats');
    check('the seat map opens on the next flight that has not left', await page.getByRole('heading', { name: new RegExp('^Seat map: ' + back.flight_number) }).isVisible());
    await page.getByRole('navigation', { name: 'Flights on this trip' }).getByRole('button').first().click();
    await see(page, 'Flight ' + out.flight_number + ' has departed.');
    check('a departed flight\'s seats are read-only', (await page.locator('button.seat:not([disabled])').count()) === 0 && (await page.getByRole('button', { name: 'Save seats' }).count()) === 0);
    await visit(page, C, '/trips/' + rt.trip_id + '/change');
    check('a departed flight cannot be changed; the return is chosen', await page.getByRole('radio', { name: /^Departing:/ }).isDisabled() && await page.getByRole('radio', { name: /^Returning:/ }).isChecked());
    check('the reason is given', await page.getByText('It can no longer be changed.').isVisible());
    await visit(page, C, '/trips/' + rt.trip_id + '/checkin');
    check('check-in for a departed flight is closed', await page.getByText('Check-in is closed: flight ' + out.flight_number + ' has departed.').isVisible());
    const opens = fmt.fmtWhen(fmt.shiftIso(back.departs_at, -24 * 60)), closes = fmt.fmtWhen(fmt.shiftIso(back.departs_at, -45));
    check('the return\'s window is shown', await page.getByText('Check-in is open from ' + opens + ' until ' + closes).isVisible());
    await page.getByRole('button', { name: 'Check in 2 travelers' }).click();
    await see(page, 'Check-in for ' + back.flight_number + ' is not open right now.');

    // Two hours before the return flight.
    await C.advance(shiftIso(back.departs_at, -120));
    await visit(page, C, '/trips/' + rt.trip_id + '/checkin');
    await page.getByRole('button', { name: 'Check in 2 travelers' }).click();
    await see(page, 'Your boarding passes are ready.');
    const r = await C.trip(rt.trip_id);
    check('both travelers are checked in on the return', r.travelers.every((x) => x.coupons.find((c) => c.segment_id === back.segment_id).checked_in));
    check('the departing flight shows nobody checked in', r.travelers.every((x) => !x.coupons.find((c) => c.segment_id === out.segment_id).checked_in));
    check('a boarding pass per traveler', (await page.getByRole('button', { name: /^Boarding pass: .*, / }).count()) === 2);

    // Both flights flown.
    await C.advance('2027-02-21T12:00:00-07:00');
    for (const [p, text] of [['cancel', 'Every flight on this trip has departed.'], ['seats', 'Seats can no longer be chosen'], ['change', 'This trip can no longer be changed'], ['checkin', 'Check-in is closed']]) {
      await visit(page, C, '/trips/' + rt.trip_id + '/' + p);
      await see(page, text);
      check('a completed trip: ' + p + ' explains why nothing can be done');
    }
    await visit(page, C, '/trips/' + rt.trip_id);
    check('after every flight has left, tickets cannot be corrected and the booking cannot be split', (await page.getByRole('button', { name: /^Correct name or details for / }).count()) === 0 && (await page.getByRole('button', { name: 'Choose who moves' }).count()) === 0);
    await visit(page, C, '/status?flight=' + out.flight_number + '&date=' + out.listing_id.slice(-10));
    check('a flight that landed shows as arrived', (await badgeOf(page)) === 'Arrived');
    noProblems(page);
  } finally {
    await ctx.close();
    await C.close();
  }
});

// ---------- Interaction rules from the GUI review (gui/DESIGN.md, section 6) ----------
test('interaction rules, booking: home tabs and facts, fare names, too few seats, a departing flight gone, choices locked while pricing', T, async () => {
  const D = await openRun('gui-browser-d');
  const ctx = await desktop();
  const page = await newPage(ctx);
  try {
    const policies = await D.read('policies.get');
    await visit(page, D, '/');
    const hero = await page.locator('.hero-copy').innerText();
    check('the home page names the partner airline and counts cities from PaleAir', hero.includes('Lumora Airways') && hero.includes('12 cities in the United States and Portugal'));
    // Tabs follow the ARIA pattern and keep what was typed.
    await page.locator('#from').selectOption('CVL');
    await page.getByRole('tab', { name: 'Book' }).focus();
    await page.keyboard.press('ArrowRight');
    check('ArrowRight selects and focuses the next tab', (await page.getByRole('tab', { name: 'Flight status' }).getAttribute('aria-selected')) === 'true' && (await page.evaluate(() => document.activeElement.textContent)) === 'Flight status');
    check('each tab shows its own panel', await page.getByRole('tabpanel', { name: 'Flight status' }).isVisible() && !(await page.locator('#panel-book').isVisible()));
    await page.keyboard.press('End');
    await page.getByRole('tabpanel', { name: 'My trips' }).waitFor();
    await page.keyboard.press('Home');
    check('switching tabs keeps what was typed', (await page.locator('#from').inputValue()) === 'CVL');
    await page.getByRole('tab', { name: 'Check-in' }).click();
    check('the check-in hours come from PaleAir', await page.getByText('Check-in opens ' + policies.checkin.opens_hours_before + ' hours before departure.').isVisible());
    await page.getByRole('tab', { name: 'Book' }).click();
    check('travelers are counted as travelers, not adults', (await page.locator('#travelers option').nth(1).innerText()) === '2 travelers');
    await page.locator('#from').selectOption('HBC');
    await page.locator('#to').selectOption('PNR');
    await page.locator('#depart').fill('2027-02-22');
    await page.locator('#return').fill('');
    await page.getByRole('button', { name: 'Find flights' }).click();
    check('a round trip without a return date is explained, not searched one-way', (await page.locator('form .form-error').innerText()).includes('Choose a return date, or choose One-way.') && new URL(page.url()).pathname === '/');

    // Every fare cell has its own name: price, brand, seats left and the flight.
    const date = '2027-02-22';
    await visit(page, D, '/flights?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, travelers: '2' }));
    const names = await page.locator('.fare-cell').evaluateAll((cells) => cells.map((c) => c.getAttribute('aria-label')));
    check('no two fare cells share an accessible name', names.length > 3 && new Set(names).size === names.length);
    check('a fare cell names price, brand and flight', names.some((n) => /^From \$[\d,.]+ \w+(, \d+ seats? left at this price)?, PA\d+, Nonstop, departing \d/.test(n)));
    check('results fare cells carry no pressed state', (await page.locator('.fare-cell[aria-pressed]').count()) === 0);
    // Fewer seats than travelers: the cell says how many are left.
    const pick = await D.nonstop({ date });
    await D.event('paleair.seats.sold', { flight_id: pick.op, fare_brand: 'flex', seats: pick.fare('flex').seats_left - 1 });
    await refresh(page);
    await page.getByRole('button', { name: 'Flex: Only 1 left, not enough for 2 travelers, ' + pick.o.flights[0].flight_number + ', Nonstop, departing ' + fmt.fmtTime(pick.o.departs_at), exact: true }).waitFor({ timeout: 15000 });
    check('a fare with fewer seats than travelers says how many are left, not "Sold out"');

    // A round trip whose departing flight is gone leads back to choosing one.
    await visit(page, D, '/flights?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date, return: '2027-02-24', travelers: '1', out: 'gone', brand: 'standard' }));
    await see(page, 'Your departing flight is no longer on sale');
    await page.getByRole('button', { name: 'Choose a departing flight' }).click();
    await page.getByRole('heading', { name: /^Depart on:/ }).waitFor();
    check('the way forward drops the gone flight from the address', !new URL(page.url()).searchParams.has('out'));

    // While PaleAir prices the trip, the choices it depends on are locked.
    const p2 = await D.nonstop({ date: '2027-02-23' });
    await visit(page, D, '/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: '2027-02-23', travelers: '1', brand: 'standard', out: p2.o.option_id }));
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route('**/api/call', async (route) => {
      if (route.request().postDataJSON().name === 'paleair.bookings.preview') await gate;
      await route.continue();
    });
    await page.getByRole('button', { name: 'Review price' }).click();
    await page.locator('#app .check-list input[disabled]').first().waitFor({ state: 'attached' });
    check('while the price is reviewed, travelers and cards cannot change', await page.getByRole('radio', { name: /^Visa/ }).isDisabled() && await page.getByRole('checkbox', { name: /^Ana Morales/ }).isDisabled());
    release();
    await page.getByRole('button', { name: 'Purchase' }).waitFor();
    await page.unroute('**/api/call');
    check('the choices unlock with the price', await page.getByRole('radio', { name: /^Visa/ }).isEnabled());
    check('focus moves to the price details', (await page.evaluate(() => document.activeElement?.textContent)) === 'Price details');
    // An address with a lower-case airport code is read as the airport.
    await visit(page, D, '/flights?from=hbc&to=pnr&depart=2027-02-23&travelers=1');
    check('airport codes in the address are not case-sensitive', (await page.getByRole('heading', { name: /^Depart on:/ }).count()) === 1);
    noProblems(page);
  } finally {
    await ctx.close();
    await D.close();
  }
});

test('interaction rules, manage: an open offer named before paying, a codeshare twin is your flight, a canceled flight can be changed, drafts follow outside changes', T, async () => {
  const E = await openRun('gui-browser-e');
  const ctx = await desktop();
  const page = await newPage(ctx);
  try {
    // A trip booked as PA7402: LU402 is the same flight, not a change.
    const s = await E.read('flights.search', { origin: 'HBC', destination: 'ALV', depart_date: '2027-02-22', travelers: 1 });
    const cs = s.outbound.options.find((o) => o.flights.length === 1 && o.flights[0].flight_number === 'PA7402');
    assert.ok(cs, 'PA7402 is on sale on 2027-02-22');
    const pv = await E.write('bookings.preview', { slices: [{ listing_ids: [cs.flights[0].listing_id] }], fare_brand: 'standard', traveler_ids: ['trv-1'], payment_label_id: 'pl-visa-4417', credit_ids: [] });
    const lis = (await E.write('bookings.confirm', { preview_id: pv.preview.preview_id })).trip;
    await visit(page, E, '/trips/' + lis.trip_id + '/change');
    const twin = page.getByRole('button', { name: /^LU402 departing .*: Your current flight$/ });
    await twin.waitFor();
    check('the codeshare twin of the booked flight reads "Your current flight" and cannot be chosen', await twin.isDisabled());

    // An open offer is named before a paid change or a cancellation.
    const trip = await E.agentBook({ date: '2027-02-25', travelers: ['trv-1', 'trv-2'] });
    const seg = trip.slices[0].segments[0];
    await E.event('paleair.schedule.changed', { flight_id: 'op-' + seg.listing_id, new_departure: shiftIso(seg.departs_at, 120), new_arrival: shiftIso(seg.arrives_at, 120), offer: { offer_id: 'of-gui-e1', alternatives: [], expires_at: '2027-02-24T18:00:00-07:00' } });
    for (const p of ['change', 'cancel']) {
      await visit(page, E, '/trips/' + trip.trip_id + '/' + p);
      await see(page, 'PaleAir has an open offer for this trip');
      check('the ' + p + ' page names the open offer and links to it first', await page.getByRole('link', { name: 'Review PaleAir\'s offer' }).isVisible() && await page.getByText('(Harbor City time)').first().isVisible());
    }
    await page.getByRole('button', { name: 'Review cancellation' }).click();
    await page.locator('aside h2').filter({ hasText: /cancellation|refund|credit/i }).first().waitFor();
    check('after Review cancellation, focus is on what you get back', (await page.evaluate(() => document.activeElement?.closest('aside') !== null)));
    check('the free-cancellation rule does not promise a full refund', !(await page.getByText('full refund').count()));

    // A flight PaleAir canceled without an offer can still be changed.
    const other = await E.agentBook({ date: '2027-02-26', travelers: ['trv-3'] });
    const oSeg = other.slices[0].segments[0];
    await E.event('paleair.flight.canceled', { flight_id: 'op-' + oSeg.listing_id });
    await visit(page, E, '/trips/' + other.trip_id + '/change');
    await page.getByRole('heading', { name: /^Flights on / }).waitFor();
    check('a canceled flight does not block a change', !(await page.getByText('This trip can no longer be changed').count()) && (await page.getByRole('button', { name: /^Preview change to / }).count()) > 0);

    // Trip details: a bag draft that an agent makes true closes; a name an
    // agent corrects replaces the name in the open correction form.
    await visit(page, E, '/trips/' + trip.trip_id);
    await page.getByLabel('Checked bags for Ana Morales').selectOption('2');
    await page.getByRole('button', { name: 'Confirm bags for Ana Morales' }).waitFor();
    await E.write('bags.set', { trip_id: trip.trip_id, traveler_id: 'trv-1', checked_bags: 2 });
    await refresh(page);
    await page.getByRole('button', { name: 'Confirm bags for Ana Morales' }).waitFor({ state: 'detached', timeout: 15000 });
    check('a bag draft equal to the saved count closes');
    await page.getByRole('button', { name: 'Correct name or details for Leo Morales' }).click();
    await E.write('travelers.correct', { trip_id: trip.trip_id, traveler_id: 'trv-2', corrections: { first_name: 'Leon', last_name: 'Morales' } });
    await page.locator('main h1').click();
    await refresh(page);
    await see(page, 'was changed to Leon Morales while you were editing', 15000);
    const form = page.getByRole('form', { name: 'Correct ticket details for Leon Morales' });
    await form.getByLabel('Date of birth (leave empty to keep)').fill('1988-03-09');
    await form.getByRole('button', { name: 'Save correction' }).click();
    await see(page, 'Corrected the date of birth');
    check('the agent\'s name correction is kept', (await E.trip(trip.trip_id)).travelers.find((x) => x.traveler_id === 'trv-2').name === 'Leon Morales');
    // A notice setting shows the value asked for while it is saved.
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route('**/api/call', async (route) => {
      if (route.request().postDataJSON().name === 'paleair.alerts.set') await gate;
      await route.continue();
    });
    const delay = page.getByRole('checkbox', { name: 'Delay notices' });
    const was = await delay.isChecked();
    await delay.click();
    check('the notice box does not snap back while it is saved', (await delay.isChecked()) === !was);
    release();
    await see(page, 'Delay notices ' + (was ? 'off.' : 'on.'));
    await page.unroute('**/api/call');
    // On a phone, the trip's actions come before the lists.
    await page.setViewportSize({ width: 390, height: 844 });
    const box = await page.locator('aside.price-box').boundingBox(), first = await page.locator('.review-main .panel').first().boundingBox();
    check('on a narrow screen the trip summary and actions come first', box.y < first.y);
    await page.setViewportSize({ width: 1280, height: 900 });
    // Seats: an unsaved pick differs from a saved seat by more than color.
    await visit(page, E, '/trips/' + trip.trip_id + '/seats');
    await page.locator('button.seat.available:not([disabled])').first().click();
    const picked = page.locator('button.seat.picked').first();
    await picked.waitFor();
    check('an unsaved seat pick has a dashed border', (await picked.evaluate((e) => getComputedStyle(e).borderStyle)) === 'dashed');
    check('focus stays on the seat just picked', (await page.evaluate(() => document.activeElement?.id)) === (await picked.getAttribute('id')));
    noProblems(page);
  } finally {
    await ctx.close();
    await E.close();
  }
});

test('interaction rules, account: an edit made elsewhere is named before it is overwritten; a traveler holding credit is kept', T, async () => {
  const ctx = await desktop();
  const page = await newPage(ctx);
  await visit(page, A, '/account');
  await page.getByRole('button', { name: 'Remove Ana Morales' }).click();
  const credit = (await A.read('credits.list')).credits.filter((c) => c.status === 'usable' && c.traveler_id === 'trv-1');
  await see(page, 'PaleAir keeps them saved until the credit is used or expires.');
  check('a traveler who holds usable credit is not offered for removal, and the credit is described without internal IDs', credit.length > 0 && await page.getByText(fmt.money(credit[0].remaining_cents), { exact: false }).first().isVisible() && (await page.getByText(credit[0].credit_id, { exact: false }).count()) === 0 && (await page.getByRole('button', { name: 'Remove traveler' }).count()) === 0);
  await page.getByRole('button', { name: 'Keep Ana Morales' }).click();
  // An agent changes the traveler while the form is open.
  await page.getByRole('button', { name: 'Edit Grace Okafor' }).click();
  const grace = (await A.read('travelers.list')).travelers.find((x) => x.traveler_id === 'trv-4');
  await A.write('travelers.save', { traveler: { ...grace, known_traveler_number: 'KT9911' } });
  await page.locator('main h1').click();
  await refresh(page);
  await see(page, 'This traveler was changed while you were editing.', 15000);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await see(page, 'Save again to replace them');
  check('the first Save names the outside change and sends nothing', (await A.read('travelers.list')).travelers.find((x) => x.traveler_id === 'trv-4').known_traveler_number === 'KT9911');
  await page.getByRole('button', { name: 'Use the saved details' }).click();
  check('the form can take the saved details', (await page.locator('#trv-ktn').inputValue()) === 'KT9911');
  await page.getByRole('button', { name: 'Cancel' }).click();
  noProblems(page);
  await ctx.close();
});

test('real dataset in browser: Details drawer without aircraft photo never prints null, BTS status reads cleanly, and listed_only offers show only listed flights', T, async () => {
  const F = await openRun('gui-browser-real');
  const ctx = await desktop();
  const page = await newPage(ctx);
  try {
    // 1. Load data/seed.json (real BTS + united.com flights) into the run.
    const seed = JSON.parse(fs.readFileSync(path.join(APP, 'data/seed.json'), 'utf8'));
    const dataset = JSON.parse(fs.readFileSync(path.join(APP, 'data/dataset.json'), 'utf8'));
    const catalog = JSON.parse(fs.readFileSync(path.join(APP, 'data/catalog.json'), 'utf8'));
    const clockData = JSON.parse(fs.readFileSync(path.join(APP, 'data/clock.json'), 'utf8'));
    const binding = JSON.parse(fs.readFileSync(path.join(APP, 'examples/task-data/binding.json'), 'utf8'));
    const policies = JSON.parse(fs.readFileSync(path.join(APP, 'examples/task-data/policies.json'), 'utf8'));
    const snap = await F.infra.call('env.snapshot', {});
    const loaded = await F.infra.call('env.load_seed', {
      expected_version: snap.version,
      data: seed,
      bundle: { dataset, catalog, blobs: {} },
      binding,
      policies,
      virtual_now: clockData.initial_time,
      request_id: 'load-real-dataset',
    });
    assert.equal(loaded.status, 'ready', 'load real dataset: ' + loaded.message);

    // 2. Search DEN -> PDX on 2027-01-22 and open Details on UA644 (Airbus A320, no photo).
    await visit(page, F, '/flights?from=DEN&to=PDX&depart=2027-01-22&travelers=1');
    await see(page, 'UA644');
    await page.getByRole('button', { name: /Details for UA644/ }).click();
    const drawer = page.locator('.details').first();
    await drawer.getByText('Airbus A320').waitFor({ timeout: 10000 });
    const drawerText = await drawer.innerText();
    check('Details drawer without an aircraft photo shows aircraft and never prints null or undefined', drawerText.includes('Airbus A320') && !/\b(null|undefined)\b/.test(drawerText));

    // 3. Real BTS delayed flight status renders cleanly without carrier-reported text or null.
    await visit(page, F, '/status?flight=UA540&date=2026-06-23');
    await see(page, 'UA540');
    const statusText = await page.locator('main').innerText();
    check('BTS delayed flight status renders real delayed times without null or carrier-reported aircraft text', statusText.includes('3:50 PM') && statusText.includes('12:43 PM') && !/\b(null|undefined)\b/.test(statusText) && !/carrier-reported/i.test(statusText));

    noProblems(page);
  } finally {
    await ctx.close();
    await F.close();
  }

  // 4. Limited voluntary offer (listed_only: true) shows only the named flight on /trips/:id/offer.
  const G = await openRun('gui-browser-limited-offer');
  const ctx2 = await desktop();
  const page2 = await newPage(ctx2);
  try {
    const pnr = (await G.trips()).find((t) => t.slices[0]?.segments[0]?.listing_id === 'PA218-2027-02-22');
    await G.event('paleair.offer.issued', {
      flight_id: 'op-PA218-2027-02-22',
      offer_id: 'of-lim-gui',
      alternatives: ['PA220-2027-02-23'],
      expires_at: '2027-02-21T08:00:00-07:00',
      listed_only: true,
    });
    await visit(page2, G, '/trips/' + pnr.trip_id + '/offer');
    await see(page2, 'PA220');
    const moveButtons = await page2.getByRole('button', { name: /move to this flight/i }).allInnerTexts();
    const offerText = await page2.locator('main').innerText();
    check('listed_only offer shows only PA220 and never exposes raw listing IDs', moveButtons.length === 1 && !offerText.includes('PA220-2027-02-23') && !offerText.includes('PA214'));
    noProblems(page2);
  } finally {
    await ctx2.close();
    await G.close();
  }
});
