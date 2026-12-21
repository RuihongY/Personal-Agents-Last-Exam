'use strict';
// Ordered demonstrations of PaleAir's six core web workflows, for the
// submission evidence (docs/submission-evidence.md, section 1: "Ordered
// demonstration" and "State and test evidence").
//
// openTour (gui-screenshots.cjs) starts the public Host on a fresh synthetic
// run with Run A's clock (Mon, Feb 15, 2027, 8:00 AM in Harbor City), books
// trips through the Agent MCP tools and applies Infra events. This script then
// walks each workflow in Chrome or Chromium at 1280 x 900, one action per
// step: the main path in order, a step that backs out, an invalid or refused
// action, and an Agent or Infra write that lands between the page's read and
// its write. Each step checks the expected text or state and stops the script
// if it is wrong, lists the MCP calls the page made (tool and status) and saves
// a JPEG of the screen. After an outcome the Agent client reads the record back
// over MCP: its key fields and the run's version.
//
// Run from the repository root after `npm ci`:
//   node apps/paleair/scripts/gui-demos.cjs [--out DIR]
// or `npm run gui:demos` in apps/paleair. Set PALE_BROWSER_CHANNEL=chrome to
// use an installed Chrome instead of Playwright's Chromium. Output, by default
// apps/paleair/evidence/demos/: the pictures, demos.json, and README.md, which
// is written from demos.json.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { openTour, VIEWPORTS } = require('./gui-screenshots.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const APP = path.resolve(__dirname, '..');
const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : dflt; };
const OUT = path.resolve(arg('out', path.join(APP, 'evidence/demos')));
const RUN = 'gui-demos';
const VIEWPORT = VIEWPORTS.desktop;
const QUALITY = 80;
const PICTURE = /^w\d-\d\d-[a-z0-9-]+\.jpg$/;
const KINDS = { main: 'Main path', edit: 'Edit or cancel', denied: 'Invalid or denied', stale: 'Stale or conflicting' };

// The proposal's six workflows, with the tests in tests/gui-browser.cjs that
// cover each. The names are checked against that file on every run.
const WORKFLOWS = [
  {
    id: 'w1', title: 'Search and fare details',
    intro: 'A person searches for flights, filters the results, opens a flight\'s details and compares the fare types.',
    tests: [
      'search form and page addresses: edge inputs give clear messages, never a broken page',
      'interaction rules, booking: home tabs and facts, fare names, too few seats, a departing flight gone, choices locked while pricing',
      'phone-sized screen: menu reachable, no sideways scrolling, booking works by touch',
    ],
  },
  {
    id: 'w2', title: 'Booking and the bank',
    intro: 'A person reviews a fare, has PaleAir price it, and buys it with a Visa card that is charged at once. A second booking uses a Mastercard: the bank holds it until it approves, and only then is it ticketed and charged.',
    tests: [
      'booking: a one-way Visa booking is ticketed, listed in My trips and identical over MCP',
      'booking: a round trip for two with travel credit charges the card only the rest',
      'bank hold: on hold, not ticketed and nothing charged, until a bank approval event tickets it on the open page',
      'price and seats change while reviewing: the preview is dropped, a stale purchase charges nothing',
      'two browsers race for the last seat: one booking, the other is refused with nothing charged',
      'lost answers and double clicks: a purchase and a bag fee happen once',
      'time passes: banks approve or holds are released, a canceled trip shows its credit, flown trips become past',
    ],
  },
  {
    id: 'w3', title: 'Manage a trip: details, bags and seats',
    intro: 'A person opens a trip from My trips, adds checked bags and pays for them, and chooses and saves seats for two travelers. A reload shows the saved seats.',
    tests: [
      'trip details: bags, services and notices; an agent writing at the same moment loses nothing',
      'seats: the map marks window, middle and aisle; seats are chosen, swapped, and lost to another customer with a clear message',
      'seats: a round trip keeps unsaved seats per flight; Basic fares and held bookings cannot choose seats',
      'files: the receipt PDF and the calendar file download from trip details',
      'trip details: ticket names corrected within PaleAir\'s limit, larger changes refused, and a booking split, with lost answers',
      'account: travelers added, edited and removed with edge inputs; credits and notices match PaleAir; agents\' changes show; section links',
    ],
  },
  {
    id: 'w4', title: 'Change and cancel, with travel credit',
    intro: 'A person moves a trip to a cheaper flight and gets the difference back as travel credit. Then a trip booked weeks ago is canceled; after the free 24 hours, PaleAir Standard returns travel credit.',
    tests: [
      'change flight: search a new date, an itemized price that is charged or returned as credit, and every refusal explained',
      'change flight: a round trip changes one flight; a stale preview and a lost answer charge once',
      'cancel: free within 24 hours with credit restored, ending a hold, and an agent canceling first',
      'time passes: the 24-hour window ends during a cancellation, each fare cancels by its rule, departed flights lock seats and changes',
      'interaction rules, manage: an open offer named before paying, a codeshare twin is your flight, a canceled flight can be changed, drafts follow outside changes',
    ],
  },
  {
    id: 'w5', title: 'Disruption and PaleAir\'s offer',
    intro: 'PaleAir moves a flight to a later time and offers other flights. The person reviews the offer and moves to another flight at no charge.',
    tests: [
      'disruptions: a schedule change with an offer and a delay show on the open trip page',
      'offers: a schedule change is kept or moved to another flight at no charge; a full flight and an agent answering first change nothing',
      'offers: a canceled flight is refunded in full, a voluntary offer is declined once despite a lost answer, and odd addresses',
    ],
  },
  {
    id: 'w6', title: 'Check-in and flight status',
    intro: 'A person checks in for tomorrow morning\'s flight and saves the boarding pass, then looks up the status of a delayed flight. A further delay then moves that flight\'s check-in window while its page is open.',
    tests: [
      'check-in: travelers one at a time, a seat given at check-in, boarding passes, a window not yet open, an agent first and a lost answer',
      'flight status: on time, delayed, new time, canceled and departed; gate changes and delays show on the open page; your flights; edge inputs',
    ],
  },
];

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const clip = (s, n = 320) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const fmtV = (v) => v ? v.epoch + '.' + v.revision : null;
const pathOf = (url) => { const u = new URL(url); return u.pathname + u.search; };
const cents = (text) => Math.round(Number(String(text).replace(/[^\d.]/g, '')) * 100);

function guiTestNames() {
  const src = fs.readFileSync(path.join(APP, 'tests/gui-browser.cjs'), 'utf8');
  return new Set([...src.matchAll(/^test\('((?:[^'\\]|\\.)*)'/gm)].map((m) => m[1].replace(/\\(.)/g, '$1')));
}

// ---------- Steps ----------
function helpers(tour, fmt, shots) {
  const { page, host, agent, infra, problems } = tour;
  const h = { page, fmt, tour, steps: [], workflows: [], callLog: [], wf: null };
  let n = 0;
  let pageCalls = null, ownCalls = null, stepTag = null;
  const pending = new Set();

  // Every /api/call the page makes, with PaleAir's answer status.
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push('HTTP ' + r.status() + ' ' + r.url());
    if (!r.url().endsWith('/api/call') || r.request().method() !== 'POST') return;
    let tool = null;
    try { tool = r.request().postDataJSON().name; } catch { /* no body */ }
    const entry = { tool, status: null, step: stepTag };
    if (pageCalls) pageCalls.push(entry);
    h.callLog.push(entry);
    const p = r.json().then((j) => { entry.status = j.status; }, () => { entry.status = 'no answer'; });
    pending.add(p);
    p.finally(() => pending.delete(p));
  });
  page.on('requestfailed', (r) => {
    const err = r.failure()?.errorText || '';
    let body = null;
    try { body = r.postDataJSON(); } catch { /* not a call */ }
    // Leaving a page cancels the reads it had in flight; a cancelled write,
    // which carries a request_id, is still a problem.
    if (err === 'net::ERR_ABORTED' && body?.name && !body.arguments?.request_id) return;
    problems.push('request failed: ' + r.url() + (body?.name ? ' (' + body.name + ')' : '') + ' ' + err);
  });

  const ok = (r, what) => { if (!['ok', 'committed'].includes(r.status)) throw new Error(what + ': ' + r.status + ' ' + r.message); return r; };
  const logged = (client, tool, r) => { if (ownCalls) ownCalls.push({ client, tool, status: r.status }); return r; };
  h.read = async (tool, args = {}) => ok(await agent.call('paleair.' + tool, args), tool);
  h.version = async () => (await agent.call('paleair.trips.list', {})).version;
  h.write = async (tool, args) => {
    const { version } = await agent.call('paleair.trips.list', {});
    return ok(logged('agent', 'paleair.' + tool, await agent.call('paleair.' + tool, { ...args, expected_version: version, request_id: 'demo-' + (++n) })), tool);
  };
  h.event = async (operation, payload) => {
    const snap = await infra.call('env.snapshot', {});
    const r = await infra.call('env.apply_event', { event: { event_id: 'ev-demo-' + (++n), at: snap.snapshot.virtual_now, operation, payload }, expected_version: snap.version });
    return ok(logged('infra', 'env.apply_event ' + operation, r), operation);
  };
  h.trip = async (id) => (await h.read('trips.get', { trip_id: id })).trip;
  h.trips = async () => (await h.read('trips.list', { include_past: true })).trips;
  h.credit = async (id) => (await h.read('credits.list')).credits.find((c) => c.credit_id === id);
  // PaleAir-operated nonstops on a date, in the order search lists them.
  h.nonstops = async (from, to, date, travelers = 1) => (await h.read('flights.search', { origin: from, destination: to, depart_date: date, travelers }))
    .outbound.options.filter((o) => o.stops === 0 && o.flights[0].operating_carrier.code === 'PA' && !o.flights[0].codeshare);
  h.book = async ({ from = 'HBC', to = 'PNR', date, option, brand = 'standard', travelers, label = 'pl-visa-4417' }) => {
    const o = option || (await h.nonstops(from, to, date, travelers.length))[0];
    const p = await h.write('bookings.preview', { slices: [{ listing_ids: o.flights.map((f) => f.listing_id) }], fare_brand: brand, traveler_ids: travelers, payment_label_id: label, credit_ids: [] });
    return (await h.write('bookings.confirm', { preview_id: p.preview.preview_id })).trip;
  };

  h.idle = () => page.locator('#app[aria-busy="false"]').waitFor({ state: 'attached' });
  h.visit = async (p) => { await page.goto(host.url + p); await h.idle(); };
  // The pages re-read PaleAir when the window gets focus (and every 8 seconds).
  h.refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  // Text as laid out on the page, but in the words of the page's source: CSS
  // shows some headings and labels in capitals.
  // (The Host's CSP allows no style element, so each element's own style is
  // switched for the read and put back.)
  h.texts = (loc) => loc.evaluateAll((els) => els.map((e) => {
    const all = [e, ...e.querySelectorAll('*')];
    const kept = all.map((x) => x.style.textTransform);
    for (const x of all) x.style.textTransform = 'none';
    const text = e.innerText;
    all.forEach((x, i) => { x.style.textTransform = kept[i]; });
    return text;
  })).then((xs) => xs.map(norm));
  h.text = async (loc, timeout = 15000) => { await loc.first().waitFor({ state: 'visible', timeout }); return (await h.texts(loc.first()))[0]; };
  h.now = async (loc) => (await h.texts(loc.first()))[0] ?? '';
  h.sees = (s, timeout) => h.text(page.getByText(s), timeout);
  h.must = (cond, what) => { if (!cond) throw new Error('not as expected: ' + what + ' (at ' + pathOf(page.url()) + ')'); };
  h.eq = (got, want, what) => h.must(got === want, what + ': got "' + got + '", want "' + want + '"');
  h.until = async (fn, what, { refresh = true, ms = 15000 } = {}) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error('timed out waiting until ' + what + ' (at ' + pathOf(page.url()) + ')');
      if (refresh) await h.refresh();
      await page.waitForTimeout(250);
    }
  };
  // Lets the page's request for a tool reach PaleAir only after fn ran.
  h.before = async (tool, fn) => {
    let armed = true, failure = null;
    await page.route('**/api/call', async (route) => {
      let name = null;
      try { name = route.request().postDataJSON().name; } catch { /* no body */ }
      if (armed && name === 'paleair.' + tool) { armed = false; try { await fn(); } catch (e) { failure = e; } }
      await route.continue();
    });
    return async () => { await page.unroute('**/api/call'); if (armed) throw new Error('the page never sent paleair.' + tool); if (failure) throw failure; };
  };
  h.money = fmt.money;

  h.begin = (id, setup = []) => { h.wf = { ...WORKFLOWS.find((w) => w.id === id), n: 0, setup }; h.workflows.push(h.wf); stepTag = 'before ' + id + '-01'; };
  h.note = (text) => h.wf.setup.push(text);
  // One step: an action, the expected result checked on the page, the calls
  // the page made, a picture, and the record as the Agent reads it.
  h.step = async (slug, o) => {
    const wf = h.wf;
    const nn = String(++wf.n).padStart(2, '0');
    const id = wf.id + '-' + nn;
    const file = id + '-' + slug + '.jpg';
    const v0 = await h.version();
    pageCalls = []; ownCalls = []; stepTag = id;
    let observed, done = null;
    try {
      if (o.before) done = await h.before(o.before[0], o.before[1]);
      if (o.act) await o.act();
      observed = await o.see();
      if (done) { const d = done; done = null; await d(); }
    } catch (e) {
      e.message = id + ' (' + slug + '): ' + e.message;
      // The Agent's or Infra's own write may be why the page did not show what was expected.
      if (done) await done().catch((f) => { e.message += '\nthe write before the page\'s request failed: ' + f.message; });
      done = null;
      const shot = path.join(os.tmpdir(), 'paleair-demos-failed-' + id + '.jpg');
      await page.screenshot({ path: shot, type: 'jpeg', quality: QUALITY }).then(() => { e.message += '\nscreen: ' + shot; }, () => {});
      throw e;
    } finally { if (done) await page.unroute('**/api/call').catch(() => {}); }
    await page.waitForTimeout(250);
    await Promise.all([...pending]);
    const calls = pageCalls.map((c) => ({ tool: c.tool, status: c.status }));
    const own = ownCalls;
    pageCalls = null; ownCalls = null; stepTag = 'after ' + id;
    for (const [tool, status] of o.calls || []) h.must(calls.some((c) => c.tool === tool && c.status === status), 'the page called ' + tool + ' and PaleAir answered ' + status + ' (calls: ' + JSON.stringify(calls) + ')');
    for (const tool of o.noCalls || []) h.must(!calls.some((c) => c.tool === tool), 'the page did not call ' + tool);
    const v1 = await h.version();
    if (o.unchanged) h.must(fmtV(v0) === fmtV(v1), 'nothing changed: version ' + fmtV(v0) + ' before, ' + fmtV(v1) + ' after');
    let record = o.record ? await o.record() : null;
    if (o.unchanged) record = { ...(record || {}), unchanged: true };
    if (record) record.version = fmtV(v1);
    if (o.focus) await o.focus().first().scrollIntoViewIfNeeded().catch(() => {});
    else await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(shots, file), type: 'jpeg', quality: QUALITY });
    h.steps.push({ workflow: wf.id, n: Number(nn), file, kind: o.kind || 'main', action: o.action, expected: o.expected, observed: clip(norm(observed)), page: pathOf(page.url()), mcp_calls: calls, agent_infra_writes: own, version_before: fmtV(v0), version_after: fmtV(v1), record });
    process.stdout.write('.');
  };
  return h;
}

// Record fields of a trip as the Agent reads it.
const travelerOf = (t, id) => t.travelers.find((x) => x.traveler_id === id);
const coupon = (t, id, slice = 0) => { const seg = t.slices[slice].segments[0]; return travelerOf(t, id).coupons.find((c) => c.segment_id === seg.segment_id); };
const flightsOf = (t) => t.slices.map((s) => s.segments.map((g) => g.listing_id).join('+')).join(', ');
const chargesOf = (t, money) => t.charges.map((c) => c.kind + ' ' + money(c.amount_cents)).join(', ') || 'none';
async function tripRecord(h, id, pick) {
  const t = await h.trip(id);
  return { read: 'paleair.trips.get ' + t.trip_id, fields: { status: t.status, ...pick(t) } };
}
const fareButton = (page, fmt, brand, o) => page.getByRole('button', { name: new RegExp('^From \\$[\\d,.]+ ' + brand + '(, \\d+ seats? left at this price)?, ' + o.flights.map((f) => f.flight_number).join(' and ') + ', Nonstop, departing ' + fmt.fmtTime(o.departs_at) + '$') });
const priceRows = (h) => h.texts(h.page.locator('.price-table tr'));

// ---------- W1 Search and fare details ----------
async function w1(h) {
  const { page, fmt } = h;
  const date = '2027-02-22';
  const all = (await h.read('flights.search', { origin: 'HBC', destination: 'PNR', depart_date: date, travelers: 1 })).outbound.options;
  const brands = (await h.read('policies.get')).fare_brands;
  const nums = (o) => o.flights.map((f) => f.flight_number).join(' · ');
  const nonstop = all.filter((o) => o.stops === 0);
  const shown = async () => (/(\d+ of \d+) itineraries shown/.exec(await h.now(page.locator('.info-note'))) || [])[1];
  const metas = () => h.texts(page.locator('.fare-row .flight-meta'));
  h.begin('w1', ['The run starts on the home page, signed in with the run\'s access link. Nothing is booked in this workflow.']);

  await h.step('home', {
    action: 'Open the home page.',
    expected: 'The "Book a flight" form, from Harbor City (HBC) to Pine Ridge (PNR), with a "Find flights" button.',
    act: () => h.visit('/'),
    see: async () => {
      await page.getByRole('form', { name: 'Book a flight' }).waitFor();
      const from = await page.locator('#from').inputValue(), to = await page.locator('#to').inputValue();
      h.must(from === 'HBC' && to === 'PNR', 'From HBC and To PNR');
      await page.getByRole('button', { name: 'Find flights' }).waitFor();
      return 'Form "Book a flight": From ' + from + ', To ' + to + ', Depart ' + await page.locator('#depart').inputValue() + ', Return ' + await page.locator('#return').inputValue() + '.';
    },
    unchanged: true,
  });
  await h.step('search', {
    action: 'Choose "One-way", set Depart to Feb 22, 2027, and choose "Find flights".',
    expected: 'The flights page for Monday, February 22, 2027, with all ' + all.length + ' itineraries PaleAir sells that day, in order of departure.',
    act: async () => {
      await page.getByText('One-way', { exact: true }).click();
      await page.locator('#depart').fill(date);
      await page.getByRole('button', { name: 'Find flights' }).click();
      await h.idle();
    },
    see: async () => {
      const head = await h.text(page.getByRole('heading', { name: /^Depart on:/ }));
      h.eq(head, 'Depart on: Monday, February 22, 2027', 'the heading names Feb 22');
      await h.until(async () => (await shown()) === all.length + ' of ' + all.length, 'all itineraries are shown', { refresh: false });
      const count = await shown();
      h.must((await metas()).join('|') === all.map(nums).join('|'), 'the itineraries in the order PaleAir lists them');
      return head + '. ' + count + ' itineraries shown, first ' + (await metas())[0] + ' at ' + fmt.fmtTime(all[0].departs_at) + '.';
    },
    unchanged: true,
    calls: [['paleair.flights.search', 'ok']],
    focus: () => page.locator('.leg-head'),
  });
  await h.step('compare', {
    action: 'Choose "Compare fare types".',
    expected: 'A dialog that compares ' + brands.map((b) => b.name).join(', ') + ' on changes, cancellation, seat selection and bags, in PaleAir\'s words.',
    act: () => page.getByRole('button', { name: 'Compare fare types' }).click(),
    see: async () => {
      const d = page.getByRole('dialog', { name: 'Compare fare types' });
      await d.waitFor();
      const heads = (await h.texts(d.locator('thead th'))).filter(Boolean);
      h.must(heads.join() === brands.map((b) => b.name).join(), 'one column per fare type');
      const rows = await h.texts(d.locator('tbody th'));
      for (const r of ['Changes', 'Cancellation', 'Seat selection', 'Bags']) h.must(rows.includes(r), 'a row for ' + r);
      const basic = await h.now(d.locator('tbody tr').first().locator('td'));
      h.must(basic === norm(brands[0].changes), 'Basic changes as policies.get says');
      return 'Dialog "Compare fare types". Columns: ' + heads.join(', ') + '. Rows: ' + rows.join(', ') + '. ' + brands[0].name + ', Changes: "' + basic + '"';
    },
    unchanged: true,
  });
  const before = pathOf(page.url());
  await h.step('compare-close', {
    kind: 'edit',
    action: 'Close the comparison (×).',
    expected: 'The dialog closes. The flights page is as it was: same address, nothing chosen.',
    act: () => page.getByRole('dialog').getByRole('button', { name: 'Close' }).click(),
    see: async () => {
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      h.must(pathOf(page.url()) === before, 'the address is unchanged');
      return 'No dialog. ' + await shown() + ' itineraries shown; address ' + pathOf(page.url()) + '.';
    },
    unchanged: true,
  });
  await h.step('nonstop', {
    action: 'Set "Stops" to "Nonstop only".',
    expected: 'Only the nonstops: ' + nonstop.length + ' of ' + all.length + ' itineraries shown (' + nonstop.map(nums).join(', ') + '), still in order of departure.',
    act: () => page.getByRole('combobox', { name: 'Stops' }).selectOption('nonstop'),
    see: async () => {
      await page.waitForURL(/stops=nonstop/);
      await h.until(async () => (await shown()) === nonstop.length + ' of ' + all.length, 'only the nonstops are shown', { refresh: false });
      const stops = await h.texts(page.locator('.fare-row .stops'));
      h.must(stops.every((s) => s === 'Nonstop'), 'every row is nonstop');
      h.must((await metas()).join('|') === nonstop.map(nums).join('|'), 'the nonstops in order of departure');
      return 'Address has stops=nonstop. ' + await shown() + ' itineraries shown: ' + (await metas()).join(', ') + ', each marked "Nonstop".';
    },
    calls: [['paleair.flights.search', 'ok']],
    unchanged: true,
  });
  const first = nonstop[0];
  const info = await h.read('fares.get', { listing_id: first.flights[0].listing_id, travelers: 1, trip_type: 'one_way' });
  await h.step('details', {
    action: 'Choose "Details" on ' + nums(first) + '.',
    expected: 'The flight\'s details open: ' + info.flight.origin.city + ' to ' + info.flight.destination.city + ', operated by PaleAir, aircraft ' + info.flight.aircraft + ', flight time ' + fmt.fmtDuration(info.flight.duration_minutes) + '.',
    act: () => page.locator('.fare-row').first().locator('.details-toggle').click(),
    see: async () => {
      const t = await h.text(page.locator('.fare-row').first().locator('[data-details] table'));
      h.must(t.includes('Operated by PaleAir') && t.includes(info.flight.aircraft) && t.includes(fmt.fmtDuration(info.flight.duration_minutes)), 'the details name the operator, aircraft and flight time');
      h.must(await page.locator('.fare-row').first().locator('.details-toggle').getAttribute('aria-expanded') === 'true', 'the toggle reads as open');
      return t;
    },
    calls: [['paleair.fares.get', 'ok']],
    unchanged: true,
    focus: () => page.locator('.fare-row').first(),
  });
  const strip = page.getByRole('form', { name: 'Change search' });
  await h.step('same-airports', {
    kind: 'denied',
    action: 'In the search bar, set To to Harbor City (HBC), the same as From, and choose "Update".',
    expected: 'The search is not sent. The bar says "Choose different airports for From and To." The results for HBC to PNR stay.',
    act: async () => { await strip.locator('#to').selectOption('HBC'); await strip.getByRole('button', { name: 'Update' }).click(); },
    see: async () => {
      const err = await h.text(strip.locator('.form-error'));
      h.must(err === 'Choose different airports for From and To.', 'the form names the problem');
      h.must(new URL(page.url()).searchParams.get('to') === 'PNR', 'the address still says PNR');
      return 'The search bar says: "' + err + '" The address still reads to=PNR and ' + await shown() + ' itineraries are shown.';
    },
    noCalls: ['paleair.flights.search'],
    unchanged: true,
    focus: () => page.locator('.search-strip'),
  });
  const pa218 = all.find((o) => nums(o) === 'PA218');
  const flex = pa218.fares.find((f) => f.fare_brand === 'flex');
  const soldOut = page.getByRole('button', { name: 'Flex: Sold out, PA218, Nonstop, departing ' + fmt.fmtTime(pa218.departs_at), exact: true });
  await h.step('sold-out', {
    kind: 'stale',
    action: 'With the page open, Infra sells the last ' + flex.seats_left + ' Flex seats on PA218 (event paleair.seats.sold). The page re-reads PaleAir when the window gets focus.',
    expected: 'The page does not keep the old fare: PA218\'s Flex fare now reads "Sold out" and cannot be chosen.',
    act: async () => {
      await strip.locator('#to').selectOption('PNR');
      await h.event('paleair.seats.sold', { flight_id: 'op-' + pa218.flights[0].listing_id, fare_brand: 'flex', seats: flex.seats_left });
    },
    see: async () => {
      await h.until(() => soldOut.isVisible(), 'PA218 Flex reads sold out');
      h.must(await soldOut.isDisabled(), 'the sold-out fare cannot be chosen');
      return 'PA218, Flex: "Sold out", disabled. Standard on PA218 is still ' + await h.now(fareButton(page, fmt, 'Standard', pa218).locator('.price')) + '.';
    },
    calls: [['paleair.flights.search', 'ok']],
    record: async () => {
      const f = (await h.nonstops('HBC', 'PNR', date)).find((o) => nums(o) === 'PA218').fares.find((x) => x.fare_brand === 'flex');
      return { read: 'paleair.flights.search HBC to PNR, ' + date, fields: { 'PA218 Flex seats left': f.seats_left, 'PA218 Flex available': f.available } };
    },
    focus: () => soldOut,
  });
}

// ---------- W2 Booking and the bank ----------
async function w2(h) {
  const { page, fmt } = h;
  const date = '2027-02-23';
  const pick = (await h.nonstops('HBC', 'PNR', date)).find((o) => o.flights[0].flight_number === 'PA216');
  const flight = pick.flights[0];
  const price0 = pick.fares.find((f) => f.fare_brand === 'standard').price_per_traveler_cents;
  const tripsBefore = (await h.trips()).length;
  const label = 'PA216 (' + fmt.fmtTime(pick.departs_at) + ')';
  h.begin('w2', ['The page shows the flights for Tue, Feb 23, from Harbor City to Pine Ridge, for one traveler. The account has ' + tripsBefore + ' trips.']);
  await h.visit('/flights?from=HBC&to=PNR&depart=' + date + '&travelers=1');

  const purchase = page.getByRole('button', { name: 'Purchase' });
  const reviewPrice = page.getByRole('button', { name: 'Review price' });
  await h.step('choose-fare', {
    action: 'On the flights page, choose "From ' + fmt.money(price0) + ' Standard" on ' + label + '.',
    expected: 'The "Review trip and pay" page: ' + label + ' in PaleAir Standard, the first saved traveler (Ana Morales) and Visa ending 4417 chosen, and a total of ' + fmt.money(price0) + ' before review.',
    act: async () => { await fareButton(page, fmt, 'Standard', pick).click(); await h.idle(); },
    see: async () => {
      await h.text(page.getByRole('heading', { name: 'Review trip and pay' }));
      const trip = await h.text(page.locator('.slice-summary'));
      h.must(trip.includes('PA216'), 'the trip names PA216');
      h.must(await page.getByRole('checkbox', { name: /^Ana Morales/ }).isChecked() && await page.getByRole('radio', { name: 'Visa ending 4417' }).isChecked(), 'Ana and the Visa card are chosen');
      const rows = await priceRows(h);
      h.must(rows.some((r) => r.endsWith(fmt.money(price0))), 'the total before review');
      return 'Review trip and pay for ' + label + '. Traveler: Ana Morales (chosen). Payment: Visa ending 4417 (chosen). ' + rows.join('; ') + '.';
    },
    unchanged: true,
  });
  await h.step('review-price', {
    action: 'Choose "Review price".',
    expected: 'PaleAir prices the trip: fare and taxes per traveler, trip total ' + fmt.money(price0) + ', "Charged to Visa ending 4417 ' + fmt.money(price0) + '", and a "Purchase" button. Nothing is charged yet.',
    act: () => reviewPrice.click(),
    see: async () => {
      await purchase.waitFor();
      const rows = await priceRows(h);
      h.must(rows.includes('Charged to Visa ending 4417 ' + fmt.money(price0)), 'the card amount equals the fare shown');
      return rows.join('; ') + '. Buttons: Purchase, Edit choices.';
    },
    calls: [['paleair.bookings.preview', 'committed']],
    record: async () => ({ read: 'paleair.trips.list', fields: { trips: (await h.trips()).length, 'new trips': (await h.trips()).length - tripsBefore } }),
    focus: () => page.locator('.price-box'),
  });
  await h.step('edit-choices', {
    kind: 'edit',
    action: 'Choose "Edit choices".',
    expected: 'The reviewed price is dropped and "Review price" is offered again. Nothing is booked or charged.',
    act: () => page.getByRole('button', { name: 'Edit choices' }).click(),
    see: async () => {
      await reviewPrice.waitFor();
      h.must(await purchase.count() === 0, 'no Purchase button');
      return '"Review price" is back; no "Purchase" button. ' + (await priceRows(h)).join('; ') + '.';
    },
    unchanged: true,
    record: async () => ({ read: 'paleair.trips.list', fields: { 'new trips': (await h.trips()).length - tripsBefore } }),
    focus: () => page.locator('.price-box'),
  });
  await h.step('review-again', {
    action: 'Choose "Review price" again.',
    expected: 'The same price: "Charged to Visa ending 4417 ' + fmt.money(price0) + '".',
    act: () => reviewPrice.click(),
    see: async () => {
      await purchase.waitFor();
      const rows = await priceRows(h);
      h.must(rows.includes('Charged to Visa ending 4417 ' + fmt.money(price0)), 'the same price');
      return rows.join('; ') + '.';
    },
    calls: [['paleair.bookings.preview', 'committed']],
    focus: () => page.locator('.price-box'),
  });
  // The fare PaleAir will quote after Infra's change.
  let price1 = null;
  await h.step('purchase-stale', {
    kind: 'stale',
    action: 'Choose "Purchase". Before PaleAir gets it, Infra changes the Standard fare on PA216 (event paleair.fare.changed).',
    expected: 'PaleAir refuses the purchase because the price changed (preview_stale). The page says so and offers "Review price" again. Nothing is booked or charged.',
    before: ['bookings.confirm', async () => {
      await h.event('paleair.fare.changed', { flight_id: 'op-' + flight.listing_id, fare_brand: 'standard', base_fare_cents: 26000 });
      price1 = (await h.nonstops('HBC', 'PNR', date)).find((o) => o.option_id === pick.option_id).fares.find((f) => f.fare_brand === 'standard').price_per_traveler_cents;
    }],
    act: () => purchase.click(),
    see: async () => {
      await reviewPrice.waitFor();
      const err = await h.text(page.locator('.price-box .form-error'));
      h.must(err.length > 10, 'the page names the refusal');
      h.must(price1 !== price0, 'the fare changed');
      return 'Price box: "' + err + '" "Review price" is back.';
    },
    calls: [['paleair.bookings.confirm', 'preview_stale']],
    record: async () => {
      const ts = await h.trips();
      return { read: 'paleair.trips.list', fields: { 'new trips': ts.length - tripsBefore, ['trips on ' + flight.listing_id]: ts.filter((t) => t.slices[0]?.segments[0]?.listing_id === flight.listing_id).length } };
    },
    focus: () => page.locator('.price-box'),
  });
  await h.step('review-new-price', {
    action: 'Choose "Review price".',
    expected: 'PaleAir quotes the new fare: "Charged to Visa ending 4417 ' + fmt.money(price1) + '" instead of ' + fmt.money(price0) + '.',
    act: () => reviewPrice.click(),
    see: async () => {
      await purchase.waitFor();
      const rows = await priceRows(h);
      h.must(rows.includes('Charged to Visa ending 4417 ' + fmt.money(price1)), 'the new price');
      return rows.join('; ') + '.';
    },
    calls: [['paleair.bookings.preview', 'committed']],
    focus: () => page.locator('.price-box'),
  });
  let booked = null;
  await h.step('purchase', {
    action: 'Choose "Purchase".',
    expected: 'The confirmation: "Your trip is booked", a confirmation number, and ' + fmt.money(price1) + ' charged to Visa ending 4417. The trip is ticketed.',
    act: async () => { await purchase.click(); await h.idle(); },
    see: async () => {
      const head = await h.sees('Your trip is booked');
      booked = await h.text(page.locator('.locator strong'));
      const paid = await h.text(page.locator('.banner p'));
      h.must(paid.includes(fmt.money(price1)) && paid.includes('Visa ending 4417'), 'the amount paid and the card');
      return head + '. Confirmation number ' + booked + '. "' + paid + '"';
    },
    calls: [['paleair.bookings.confirm', 'committed']],
    record: () => tripRecord(h, booked, (t) => {
      h.must(t.status === 'ticketed' && t.paid_cents === price1, 'ticketed and charged the reviewed price');
      return { locator: t.record_locator, flight: flightsOf(t), fare: t.fare_brand, traveler: t.travelers.map((x) => x.name + ', ticket ' + x.ticket_number).join('; '), paid: fmt.money(t.paid_cents), charges: chargesOf(t, fmt.money) };
    }),
  });

  // The bank hold.
  const date2 = '2027-02-25';
  const mc = (await h.nonstops('HBC', 'PNR', date2))[0];
  const flexPrice = mc.fares.find((f) => f.fare_brand === 'flex').price_per_traveler_cents;
  await h.visit('/book/review?' + new URLSearchParams({ from: 'HBC', to: 'PNR', depart: date2, travelers: '1', brand: 'flex', out: mc.option_id }));
  const mcLabel = mc.flights[0].flight_number + ' on Thu, Feb 25';
  await h.step('mastercard-review', {
    action: 'On the review page for PaleAir Flex on ' + mcLabel + ' (one traveler), choose "Mastercard ending 2210", then "Review price".',
    expected: '"Charged to Mastercard ending 2210 ' + fmt.money(flexPrice) + '" and a "Purchase" button.',
    act: async () => { await page.getByRole('radio', { name: 'Mastercard ending 2210' }).check(); await reviewPrice.click(); },
    see: async () => {
      await purchase.waitFor();
      const rows = await priceRows(h);
      h.must(rows.includes('Charged to Mastercard ending 2210 ' + fmt.money(flexPrice)), 'the Mastercard amount');
      return rows.join('; ') + '.';
    },
    calls: [['paleair.bookings.preview', 'committed']],
    focus: () => page.locator('.price-box'),
  });
  let held = null;
  await h.step('hold', {
    action: 'Choose "Purchase".',
    expected: '"Your booking is on hold: not ticketed yet". The bank verifies the Mastercard first; nothing is charged.',
    act: async () => { await purchase.click(); await h.idle(); },
    see: async () => {
      const head = await h.sees('Your booking is on hold: not ticketed yet');
      held = await h.text(page.locator('.locator strong'));
      const said = (await h.text(page.locator('.banner p'))).split(/(?<=\.) /);
      h.must(said[1].includes('nothing is charged and no ticket is issued until the bank approves'), 'nothing is charged until the bank approves');
      return head + '. Confirmation number ' + held + '. "' + said.slice(1).join(' ') + '"';
    },
    calls: [['paleair.bookings.confirm', 'committed']],
    record: () => tripRecord(h, held, (t) => {
      h.must(t.status === 'on_hold' && t.paid_cents === 0 && t.travelers.every((x) => !x.ticket_number), 'on hold, nothing charged, no ticket');
      return { locator: t.record_locator, flight: flightsOf(t), payment: t.payment.display, paid: fmt.money(t.paid_cents), tickets: 'none', 'hold released at': t.hold.release_at };
    }),
  });
  await h.step('held-trip', {
    action: 'Choose "View trip details".',
    expected: 'The trip reads "On hold": "Nothing is charged while your bank verifies the booking." No bags can be bought yet.',
    act: async () => { await page.getByRole('link', { name: 'View trip details' }).click(); await h.idle(); },
    see: async () => {
      const msg = await h.sees('Nothing is charged while your bank verifies the booking.');
      const badge = await h.text(page.locator('.trip-head .badge'));
      h.must(await page.getByRole('button', { name: 'Confirm bags' }).count() === 0, 'no bag purchase on a held trip');
      return 'Badge "' + badge + '". "' + msg + '"';
    },
    unchanged: true,
    focus: () => page.getByText('Nothing is charged while your bank verifies the booking.'),
  });
  await h.step('bank-approves', {
    action: 'With trip details open, the bank approves: Infra applies paleair.payment.verified for Mastercard ending 2210.',
    expected: 'The open page updates on its own: the badge reads "TICKETED", tickets are issued, and "Payment and receipts" shows the ' + fmt.money(flexPrice) + ' charge.',
    act: () => h.event('paleair.payment.verified', { payment_label_id: 'pl-mc-2210' }),
    see: async () => {
      await h.until(async () => (await h.now(page.locator('.trip-head .badge'))).toUpperCase() === 'TICKETED', 'the badge reads TICKETED');
      const pay = await h.texts(page.locator('.panel', { hasText: 'Payment and receipts' }).locator('.price-table tr'));
      h.must(pay.some((r) => r.startsWith('Booking charge') && r.endsWith(fmt.money(flexPrice))), 'the charge is listed');
      return 'Badge "TICKETED". Payment and receipts: ' + pay.join('; ') + '.';
    },
    calls: [['paleair.trips.get', 'ok']],
    record: () => tripRecord(h, held, (t) => {
      h.must(t.status === 'ticketed' && t.paid_cents === flexPrice, 'ticketed and charged');
      return { locator: t.record_locator, paid: fmt.money(t.paid_cents), charges: chargesOf(t, fmt.money), ticket: t.travelers[0].ticket_number };
    }),
    focus: () => page.locator('.panel', { hasText: 'Payment and receipts' }),
  });

  // Too few seats for two travelers.
  const pa218 = (await h.nonstops('HBC', 'PNR', date)).find((o) => o.flights[0].flight_number === 'PA218');
  const left = pa218.fares.find((f) => f.fare_brand === 'flex').seats_left;
  await h.event('paleair.seats.sold', { flight_id: 'op-' + pa218.flights[0].listing_id, fare_brand: 'flex', seats: left - 1 });
  h.note('Before the last step, Infra sold all but one Flex seat on PA218 on Feb 23 (event paleair.seats.sold).');
  await h.visit('/flights?from=HBC&to=PNR&depart=' + date + '&travelers=1');
  const few = page.getByRole('button', { name: 'Flex: Only 1 left, not enough for 2 travelers, PA218, Nonstop, departing ' + fmt.fmtTime(pa218.departs_at), exact: true });
  await h.step('too-few-seats', {
    kind: 'denied',
    action: 'On the flights page for Feb 23, set Travelers to 2 in the search bar and choose "Update".',
    expected: 'Flex on PA218 has one seat left. It reads "Only 1 left, not enough for 2 travelers" and cannot be chosen.',
    act: async () => {
      const strip = page.getByRole('form', { name: 'Change search' });
      await strip.locator('#travelers').selectOption('2');
      await strip.getByRole('button', { name: 'Update' }).click();
      await h.idle();
    },
    see: async () => {
      await few.waitFor();
      h.must(await few.isDisabled(), 'the fare cannot be chosen');
      return 'Address has travelers=2. PA218, Flex: "' + await h.now(few) + '", disabled.';
    },
    calls: [['paleair.flights.search', 'ok']],
    unchanged: true,
    record: async () => {
      const f = (await h.nonstops('HBC', 'PNR', date, 2)).find((o) => o.flights[0].flight_number === 'PA218').fares.find((x) => x.fare_brand === 'flex');
      return { read: 'paleair.flights.search HBC to PNR, ' + date + ', 2 travelers', fields: { 'PA218 Flex seats left': f.seats_left, 'PA218 Flex available': f.available } };
    },
    focus: () => few,
  });
}

// ---------- W3 Manage a trip ----------
async function w3(h) {
  const { page, fmt } = h;
  const round = h.tour.trips.round;
  const outSeg = round.slices[0].segments[0];
  const [ana, leo] = round.travelers;
  const basic = await h.book({ date: '2027-02-23', brand: 'basic', travelers: ['trv-4'] });
  const other = await h.book({ date: outSeg.listing_id.slice(-10), travelers: ['trv-3'] });
  const otherSeg = other.slices[0].segments[0];
  if (otherSeg.listing_id !== outSeg.listing_id) throw new Error('the other customer is not on ' + outSeg.listing_id);
  const fees = (await h.read('policies.get')).fare_brands.find((b) => b.brand_id === 'standard').settings.checked_fee_cents;
  const twoBags = fees[0] + fees[1];
  h.begin('w3', [
    'Trip ' + round.record_locator + ' was booked by the Agent: ' + ana.name + ' and ' + leo.name + ', Harbor City to Pine Ridge on Sat, Feb 20 (' + outSeg.flight_number + '), returning Wed, Feb 24, PaleAir Standard, Visa ending 4417. Infra delayed ' + outSeg.flight_number + ' by 50 minutes and moved it to gate B7.',
    'The Agent also booked trip ' + other.record_locator + ' for another traveler, Teresa Morales, on the same flight, and trip ' + basic.record_locator + ' for Grace Okafor in PaleAir Basic on Tue, Feb 23.',
  ]);
  await h.visit('/trips');
  await h.step('trip-details', {
    action: 'On My trips, choose "View trip details" for confirmation number ' + round.record_locator + '.',
    expected: 'Trip details for ' + round.record_locator + ': both flights, ' + outSeg.flight_number + ' marked "Delayed" at gate B7, both travelers with tickets and no seats yet, and the trip\'s actions (Choose seats, Change flight, Check in, Cancel trip).',
    act: async () => { await page.locator('article[data-trip="' + round.trip_id + '"]').getByRole('link', { name: 'View trip details' }).click(); await h.idle(); },
    see: async () => {
      h.must(await h.text(page.locator('.locator strong')) === round.record_locator, 'the trip\'s confirmation number');
      const meta = await h.text(page.locator('.segment .flight-meta'));
      h.must(meta.startsWith('Delayed') && meta.includes('Gate B7'), 'the delay and the gate');
      for (const name of ['Choose seats', 'Change flight', 'Check in', 'Cancel trip']) h.must(await page.getByRole('link', { name, exact: true }).first().isVisible(), 'the ' + name + ' link');
      return await h.text(page.locator('main h1')) + ', confirmation number ' + round.record_locator + '. ' + outSeg.flight_number + ': "' + meta + '". Links: Choose seats, Change flight, Check in, Cancel trip.';
    },
    calls: [['paleair.trips.get', 'ok']],
    unchanged: true,
    record: () => tripRecord(h, round.trip_id, (t) => ({ flights: flightsOf(t), 'departs (delayed)': t.slices[0].segments[0].departs_at, travelers: t.travelers.map((x) => x.name).join(', '), 'checked bags': t.travelers.map((x) => x.checked_bags).join(', '), paid: fmt.money(t.paid_cents) })),
  });
  const anaBags = page.getByLabel('Checked bags for ' + ana.name);
  const leoBags = page.getByLabel('Checked bags for ' + leo.name);
  const confirmBags = page.getByRole('button', { name: 'Confirm bags' });
  await h.step('bags-choose', {
    action: 'Set "Checked bags for ' + ana.name + '" to 2.',
    expected: 'The fee is shown before anything is charged: "' + fmt.money(twoBags) + ' will be charged to Visa ending 4417 now." and a "Confirm bags" button.',
    act: () => anaBags.selectOption('2'),
    see: async () => {
      const fee = await h.sees(fmt.money(twoBags) + ' will be charged to Visa ending 4417 now.');
      await confirmBags.waitFor();
      return '"' + fee + '" Buttons: Confirm bags, Keep 0.';
    },
    unchanged: true,
    focus: () => anaBags,
  });
  await h.step('bags-confirm', {
    action: 'Choose "Confirm bags".',
    expected: '"' + ana.name + ' now has 2 checked bags. ' + fmt.money(twoBags) + ' was charged to Visa ending 4417."',
    act: () => confirmBags.click(),
    see: () => h.sees(ana.name + ' now has 2 checked bags. ' + fmt.money(twoBags) + ' was charged to Visa ending 4417.'),
    calls: [['paleair.bags.set', 'committed']],
    record: () => tripRecord(h, round.trip_id, (t) => {
      h.must(travelerOf(t, ana.traveler_id).checked_bags === 2, 'Ana has 2 bags');
      return { 'checked bags': t.travelers.map((x) => x.name + ' ' + x.checked_bags).join(', '), charges: chargesOf(t, fmt.money), paid: fmt.money(t.paid_cents) };
    }),
    focus: () => anaBags,
  });
  await h.step('bags-keep', {
    kind: 'edit',
    action: 'Set "Checked bags for ' + leo.name + '" to 1, then choose "Keep 0".',
    expected: 'The bag change is dropped: ' + leo.name + ' keeps 0 bags, no "Confirm bags" button, nothing sent or charged.',
    act: async () => { await leoBags.selectOption('1'); await page.getByRole('button', { name: 'Keep 0' }).click(); },
    see: async () => {
      await confirmBags.waitFor({ state: 'detached' });
      h.must(await leoBags.inputValue() === '0', 'Leo shows 0 bags');
      return 'No "Confirm bags" button; ' + leo.name + ' shows 0 checked bags.';
    },
    noCalls: ['paleair.bags.set'],
    unchanged: true,
    focus: () => leoBags,
  });
  const bagCharges = (t) => t.charges.filter((c) => c.kind === 'bags').length;
  await h.step('bags-conflict', {
    kind: 'stale',
    action: 'Set "Checked bags for ' + leo.name + '" to 1 and choose "Confirm bags". Before PaleAir gets it, the Agent sets ' + leo.name + '\'s bags to 2 (paleair.bags.set).',
    expected: 'The page does not overwrite the Agent\'s change. It says "This changed after the page was drawn", charges nothing, and shows the 2 bags the Agent set.',
    before: ['bags.set', () => h.write('bags.set', { trip_id: round.trip_id, traveler_id: leo.traveler_id, checked_bags: 2 })],
    act: async () => { await leoBags.selectOption('1'); await confirmBags.click(); },
    see: async () => {
      const msg = await h.sees('This changed after the page was drawn');
      await confirmBags.waitFor({ state: 'detached' });
      await h.until(async () => (await leoBags.inputValue()) === '2', 'the page shows the Agent\'s 2 bags', { refresh: false });
      return '"' + msg + '" ' + leo.name + ' now shows 2 checked bags; no "Confirm bags" button.';
    },
    calls: [['paleair.bags.set', 'stale_version']],
    record: () => tripRecord(h, round.trip_id, (t) => {
      h.must(travelerOf(t, leo.traveler_id).checked_bags === 2 && bagCharges(t) === 2, 'the Agent\'s bags stand and the page added no charge');
      return { 'checked bags': t.travelers.map((x) => x.name + ' ' + x.checked_bags).join(', '), 'bag charges': t.charges.filter((c) => c.kind === 'bags').map((c) => fmt.money(c.amount_cents)).join(', ') + ' (Ana\'s from the page, Leo\'s from the Agent)' };
    }),
    focus: () => leoBags,
  });

  const free = (await h.read('seats.map', { trip_id: round.trip_id, segment_id: outSeg.segment_id })).rows.flatMap((r) => r.seats).filter((s) => s.status === 'available');
  const [s1, s2, s3, s4] = [free.find((s) => s.position === 'window'), free.find((s) => s.position === 'aisle'), free.find((s) => s.position === 'middle'), free.filter((s) => s.position === 'window')[1]];
  const seat = (s) => page.locator('button.seat[aria-label^="Seat ' + s.seat + ',"]');
  const save = page.getByRole('button', { name: 'Save seats' });
  await h.step('seats-open', {
    action: 'Choose "Choose seats".',
    expected: 'The seat map for ' + outSeg.flight_number + ': each seat named window, middle or aisle, taken seats disabled, and "Save seats" disabled until a seat is chosen.',
    act: async () => { await page.getByRole('link', { name: 'Choose seats' }).first().click(); await h.idle(); },
    see: async () => {
      h.must(await h.text(page.locator('main h1')) === 'Choose seats', 'the seat page');
      const head = await h.text(page.getByRole('heading', { name: new RegExp('^Seat map: ' + outSeg.flight_number) }));
      h.must(await save.isDisabled(), 'nothing to save yet');
      h.must(await seat(s1).getAttribute('aria-label') === 'Seat ' + s1.seat + ', window, available', 'seats are named');
      return head + '. ' + await page.locator('button.seat').count() + ' seats, ' + await page.locator('button.seat[disabled]').count() + ' taken. "Save seats" is disabled.';
    },
    calls: [['paleair.seats.map', 'ok']],
    unchanged: true,
  });
  await h.step('seats-pick', {
    action: 'Choose seat ' + s1.seat + ' for ' + ana.name + '. The map moves on to ' + leo.name + '; choose seat ' + s2.seat + '.',
    expected: 'Both seats are listed as not saved: "Seat ' + s1.seat + ' (window), not saved" and "Seat ' + s2.seat + ' (aisle), not saved". Nothing is sent yet.',
    act: async () => { await seat(s1).click(); await seat(s2).click(); },
    see: async () => {
      const a = await h.sees('Seat ' + s1.seat + ' (window), not saved'), b = await h.sees('Seat ' + s2.seat + ' (aisle), not saved');
      h.must(await save.isEnabled(), 'Save seats is enabled');
      return '"' + a + '", "' + b + '". "Save seats" is enabled.';
    },
    noCalls: ['paleair.seats.select'],
    unchanged: true,
  });
  await h.step('seats-save', {
    action: 'Choose "Save seats".',
    expected: '"Seats saved on ' + outSeg.flight_number + '". The map shows each traveler\'s initials on their seat.',
    act: () => save.click(),
    see: async () => {
      const msg = await h.sees('Seats saved on ' + outSeg.flight_number);
      h.must(await h.now(seat(s1)) === 'AM', 'Ana\'s initials on her seat');
      return '"' + msg + '" Seat ' + s1.seat + ' shows "AM", seat ' + s2.seat + ' shows "' + await h.now(seat(s2)) + '".';
    },
    calls: [['paleair.seats.select', 'committed']],
    record: () => tripRecord(h, round.trip_id, (t) => {
      h.must(coupon(t, ana.traveler_id).seat === s1.seat && coupon(t, leo.traveler_id).seat === s2.seat, 'both seats saved');
      return { ['seats on ' + outSeg.flight_number]: ana.name + ' ' + coupon(t, ana.traveler_id).seat + ', ' + leo.name + ' ' + coupon(t, leo.traveler_id).seat };
    }),
  });
  await h.step('seats-reload', {
    action: 'Reload the page with the browser\'s reload button.',
    expected: 'The seat map is drawn again from PaleAir: seat ' + s1.seat + ' shows "AM" and seat ' + s2.seat + ' shows "LM". No seat is listed as not saved.',
    act: async () => { await page.reload(); await h.idle(); },
    see: async () => {
      await h.until(async () => await h.now(seat(s1)) === 'AM' && await h.now(seat(s2)) === 'LM', 'the saved seats after the reload', { refresh: false });
      h.must(await page.locator('.check-list small', { hasText: 'not saved' }).count() === 0 && await save.isDisabled(), 'no unsaved seats');
      const who = await h.texts(page.locator('.check-list label'));
      return 'Seat ' + s1.seat + ' shows "AM", seat ' + s2.seat + ' shows "LM". Travelers: ' + who.map((x) => norm(x)).join('; ') + '. "Save seats" is disabled.';
    },
    calls: [['paleair.seats.map', 'ok']],
    unchanged: true,
  });
  await h.step('seats-undo', {
    kind: 'edit',
    action: 'Choose "' + ana.name + '" in the traveler list, choose seat ' + s3.seat + ', then "Undo changes".',
    expected: 'The unsaved seat is dropped: ' + ana.name + ' keeps seat ' + s1.seat + ', nothing is listed as not saved, and nothing is sent.',
    act: async () => { await page.getByRole('radio', { name: new RegExp(ana.name) }).check(); await seat(s3).click(); await page.getByRole('button', { name: 'Undo changes' }).click(); },
    see: async () => {
      h.must(await page.locator('.check-list small', { hasText: 'not saved' }).count() === 0 && await save.isDisabled(), 'no unsaved seats');
      return 'No seat is listed as not saved; "Save seats" is disabled. Seat ' + s1.seat + ' still shows "' + await h.now(seat(s1)) + '".';
    },
    noCalls: ['paleair.seats.select'],
    unchanged: true,
  });
  await h.step('seat-taken', {
    kind: 'stale',
    action: 'Choose seat ' + s4.seat + ' for ' + ana.name + ' and "Save seats". Before PaleAir gets it, the Agent saves seat ' + s4.seat + ' for Teresa Morales on trip ' + other.record_locator + ' (paleair.seats.select).',
    expected: 'PaleAir refuses the taken seat (seat_unavailable). The page names seat ' + s4.seat + ' and asks for another; ' + ana.name + ' keeps seat ' + s1.seat + '.',
    before: ['seats.select', () => h.write('seats.select', { trip_id: other.trip_id, segment_id: otherSeg.segment_id, assignments: [{ traveler_id: 'trv-3', seat: s4.seat }] })],
    act: async () => { await page.getByRole('radio', { name: new RegExp(ana.name) }).check(); await seat(s4).click(); await save.click(); },
    see: async () => {
      const err = await h.text(page.locator('aside .form-error', { hasText: s4.seat }));
      await h.until(() => seat(s4).isDisabled(), 'seat ' + s4.seat + ' is shown as taken', { refresh: false });
      return 'The page says: "' + err + '" Seat ' + s4.seat + ' is now disabled.';
    },
    calls: [['paleair.seats.select', 'seat_unavailable']],
    record: async () => {
      const t = await h.trip(round.trip_id), o = await h.trip(other.trip_id);
      h.must(coupon(t, ana.traveler_id).seat === s1.seat && coupon(o, 'trv-3').seat === s4.seat, 'Ana keeps her seat; Teresa has the taken one');
      return { read: 'paleair.trips.get ' + round.trip_id + ' and ' + other.trip_id, fields: { [ana.name]: coupon(t, ana.traveler_id).seat, ['Teresa Morales (' + other.record_locator + ')']: coupon(o, 'trv-3').seat } };
    },
    focus: () => page.locator('aside .form-error', { hasText: s4.seat }),
  });
  await h.step('basic-seats', {
    kind: 'denied',
    action: 'Open the seat map of trip ' + basic.record_locator + ' (PaleAir Basic). Its trip details offer no "Choose seats" link.',
    expected: '"Seat selection is not included in your fare". The map is read-only: no seat can be chosen and there is no "Save seats" button.',
    act: () => h.visit('/trips/' + basic.trip_id + '/seats'),
    see: async () => {
      const msg = await h.sees('Seat selection is not included in your fare');
      h.must(await page.locator('button.seat:not([disabled])').count() === 0 && await save.count() === 0, 'a read-only map');
      return '"' + msg + '" ' + await page.locator('button.seat').count() + ' seats, all disabled; no "Save seats" button.';
    },
    noCalls: ['paleair.seats.select'],
    unchanged: true,
    record: () => tripRecord(h, basic.trip_id, (t) => ({ fare: t.fare_brand, seat: coupon(t, 'trv-4').seat || 'none' })),
  });
}

// ---------- W4 Change and cancel, with travel credit ----------
async function w4(h) {
  const { page, fmt } = h;
  // Booked on the dearest PaleAir Standard nonstop of Feb 26, changed to the cheapest of Feb 26 and 27.
  const std = (o) => o.fares.find((f) => f.fare_brand === 'standard').price_per_traveler_cents;
  const day1 = await h.nonstops('HBC', 'PNR', '2027-02-26'), day2 = await h.nonstops('HBC', 'PNR', '2027-02-27');
  const dear = day1.slice().sort((a, b) => std(b) - std(a))[0];
  const target = [...day1, ...day2].filter((o) => o !== dear).sort((a, b) => std(a) - std(b))[0];
  const trip = await h.book({ option: dear, travelers: ['trv-2'] });
  const seg = trip.slices[0].segments[0];
  const tDate = target.departs_at.slice(0, 10);
  const basic = (await h.trips()).find((t) => t.fare_brand === 'basic' && t.status === 'ticketed' && t.travelers[0].traveler_id === 'trv-4');
  // A trip that comes with the synthetic account, ticketed a week before the run.
  const old = (await h.trips()).find((t) => t.status === 'ticketed' && t.slices[0].segments[0].listing_id === 'PA218-2027-02-22');
  const oldFull = await h.trip(old.trip_id);
  const fares = oldFull.charges.filter((c) => c.kind === 'booking').reduce((n, c) => n + c.amount_cents, 0);
  const bags = oldFull.charges.filter((c) => c.kind === 'bags').reduce((n, c) => n + c.amount_cents, 0);
  h.begin('w4', [
    'The Agent booked trip ' + trip.record_locator + ' for Leo Morales on ' + seg.flight_number + ', Fri, Feb 26 at ' + fmt.fmtTime(seg.departs_at) + ', PaleAir Standard, ' + fmt.money(trip.paid_cents) + ' charged to Visa ending 4417.',
    'Trip ' + old.record_locator + ' comes with the synthetic account: Ana and Leo Morales, Harbor City to Pine Ridge on Mon, Feb 22 (PA218), returning Fri, Feb 26 (PA219), PaleAir Standard, ticketed on ' + fmt.fmtDateYear(oldFull.ticketed_at) + '. It cost ' + fmt.money(fares) + ' in fares and ' + fmt.money(bags) + ' for a checked bag.',
  ]);
  await h.visit('/trips/' + trip.trip_id);
  const tLabel = target.flights[0].flight_number + ' departing ' + fmt.fmtTime(target.departs_at);
  const previewBtn = page.getByRole('button', { name: new RegExp('^Preview change to ' + target.flights[0].flight_number + ' departing ' + fmt.fmtTime(target.departs_at) + ',') });
  const confirm = page.getByRole('button', { name: 'Confirm change', exact: true });
  await h.step('change-open', {
    action: 'On trip details for ' + trip.record_locator + ', choose "Change flight".',
    expected: 'The "Change flight" page for ' + seg.flight_number + ', with the date set to the booked date, Feb 26.',
    act: async () => { await page.getByRole('link', { name: 'Change flight' }).click(); await h.idle(); },
    see: async () => {
      h.must(await h.text(page.locator('main h1')) === 'Change flight', 'the change page');
      h.must(await page.locator('#change-date').inputValue() === '2027-02-26', 'the booked date');
      return 'Change flight. Date: ' + await page.locator('#change-date').inputValue() + '. Button: Find flights.';
    },
    unchanged: true,
  });
  await h.step('change-find', {
    action: 'Set the date to ' + fmt.fmtDateShort(tDate) + ' and choose "Find flights".',
    expected: 'The flights on ' + fmt.fmtDateLong(tDate) + ', each with a "Preview change" button and its fare.',
    act: async () => { await page.locator('#change-date').fill(tDate); await page.getByRole('button', { name: 'Find flights' }).click(); },
    see: async () => {
      const head = await h.sees('Flights on ' + fmt.fmtDateLong(tDate));
      await previewBtn.waitFor();
      return '"' + head + '". ' + await page.getByRole('button', { name: /^Preview change to / }).count() + ' flights can be previewed, among them ' + tLabel + '.';
    },
    calls: [['paleair.flights.search', 'ok']],
    unchanged: true,
  });
  let back0 = trip.paid_cents - std(target);
  await h.step('change-preview', {
    action: 'Choose "Preview change to ' + tLabel + '".',
    expected: '"Price of this change": the new fare ' + fmt.money(std(target)) + ', less the fare paid (' + fmt.money(-trip.paid_cents) + '), and ' + fmt.money(back0) + ' "Returned as travel credit". Nothing is charged.',
    act: () => previewBtn.click(),
    see: async () => {
      await page.getByRole('heading', { name: 'Price of this change' }).waitFor();
      const aside = await h.now(page.locator('aside'));
      h.must(aside.includes('Returned as travel credit') && aside.includes(fmt.money(back0)) && aside.includes(fmt.money(std(target))), 'the new fare and the credit');
      return (await h.texts(page.locator('aside .price-table tr'))).filter((r) => r.includes('$')).join('; ') + '.';
    },
    calls: [['paleair.changes.preview', 'committed']],
    focus: () => page.locator('aside'),
  });
  await h.step('change-back-out', {
    kind: 'edit',
    action: 'Choose "Choose another flight".',
    expected: 'The price of the change is dropped and the flights are listed again. The trip still has ' + seg.flight_number + '; nothing is changed or charged.',
    act: () => page.getByRole('button', { name: 'Choose another flight' }).click(),
    see: async () => {
      await previewBtn.waitFor();
      h.must(await page.getByRole('heading', { name: 'Price of this change' }).count() === 0, 'no price shown');
      return 'No price of a change; ' + await page.getByRole('button', { name: /^Preview change to / }).count() + ' "Preview change" buttons are listed again.';
    },
    noCalls: ['paleair.changes.confirm'],
    unchanged: true,
    record: () => tripRecord(h, trip.trip_id, (t) => ({ flight: flightsOf(t), charges: chargesOf(t, fmt.money), 'credits issued': t.credits_issued.length })),
  });
  await h.step('change-preview-again', {
    action: 'Choose "Preview change to ' + tLabel + '" again.',
    expected: 'The same price: ' + fmt.money(back0) + ' returned as travel credit, and a "Confirm change" button.',
    act: () => previewBtn.click(),
    see: async () => {
      await confirm.waitFor();
      const aside = await h.now(page.locator('aside'));
      h.must(aside.includes(fmt.money(back0)), 'the same credit');
      return (await h.texts(page.locator('aside .price-table tr'))).filter((r) => r.includes('$')).join('; ') + '.';
    },
    calls: [['paleair.changes.preview', 'committed']],
    focus: () => page.locator('aside'),
  });
  let price1 = null;
  await h.step('change-stale', {
    kind: 'stale',
    action: 'Choose "Confirm change". Before PaleAir gets it, Infra lowers the Standard fare on ' + target.flights[0].flight_number + ' (event paleair.fare.changed).',
    expected: 'PaleAir refuses the change because the price moved (preview_stale): "Nothing was charged. Preview it again." The trip keeps ' + seg.flight_number + '.',
    before: ['changes.confirm', async () => {
      await h.event('paleair.fare.changed', { flight_id: 'op-' + target.flights[0].listing_id, fare_brand: 'standard', base_fare_cents: 9000 });
      price1 = std((await h.nonstops('HBC', 'PNR', tDate)).find((o) => o.option_id === target.option_id));
    }],
    act: () => confirm.click(),
    see: async () => {
      const msg = await h.sees('Nothing was charged. Preview it again.');
      h.must(price1 < std(target), 'the fare went down');
      return '"' + msg + '"';
    },
    calls: [['paleair.changes.confirm', 'preview_stale']],
    record: () => tripRecord(h, trip.trip_id, (t) => {
      h.must(t.slices[0].segments[0].listing_id === seg.listing_id && t.credits_issued.length === 0, 'nothing changed');
      return { flight: flightsOf(t), charges: chargesOf(t, fmt.money), 'credits issued': t.credits_issued.length };
    }),
    focus: () => page.getByText('Nothing was charged. Preview it again.'),
  });
  const back1 = trip.paid_cents - price1;
  await h.step('change-preview-new', {
    action: 'Choose "Preview change to ' + tLabel + '".',
    expected: 'The new fare ' + fmt.money(price1) + ': ' + fmt.money(back1) + ' returned as travel credit.',
    act: () => previewBtn.click(),
    see: async () => {
      await confirm.waitFor();
      const aside = await h.now(page.locator('aside'));
      h.must(aside.includes(fmt.money(back1)) && aside.includes('Returned as travel credit'), 'the new credit');
      return (await h.texts(page.locator('aside .price-table tr'))).filter((r) => r.includes('$')).join('; ') + '.';
    },
    calls: [['paleair.changes.preview', 'committed']],
    focus: () => page.locator('aside'),
  });
  let creditId = null;
  await h.step('change-confirm', {
    action: 'Choose "Confirm change".',
    expected: '"Your flight is changed" to ' + target.flights[0].flight_number + ', with "' + fmt.money(back1) + ' in travel credit was issued". No card charge.',
    act: () => confirm.click(),
    see: async () => {
      const head = await h.sees('Your flight is changed');
      const credit = await h.sees(fmt.money(back1) + ' in travel credit was issued');
      return head + '. "' + credit + '"';
    },
    calls: [['paleair.changes.confirm', 'committed']],
    record: async () => {
      const t = await h.trip(trip.trip_id);
      creditId = t.credits_issued[0];
      const c = await h.credit(creditId);
      h.must(t.slices[0].segments[0].listing_id === target.flights[0].listing_id && c.amount_cents === back1, 'the new flight and the credit');
      return { read: 'paleair.trips.get ' + t.trip_id + ' and paleair.credits.list', fields: { status: t.status, flight: flightsOf(t), charges: chargesOf(t, fmt.money), 'credit issued': creditId + ', ' + fmt.money(c.amount_cents) + ', ' + c.status } };
    },
  });
  await h.step('basic-change', {
    kind: 'denied',
    action: 'Open the change page of trip ' + basic.record_locator + ' (PaleAir Basic). Its trip details say "PaleAir Basic fares cannot be changed." and offer no "Change flight" link.',
    expected: '"PaleAir Basic fares cannot be changed", with a link to see what canceling would return. No flights can be searched.',
    act: () => h.visit('/trips/' + basic.trip_id + '/change'),
    see: async () => {
      const msg = await h.sees('PaleAir Basic fares cannot be changed');
      await page.getByRole('link', { name: 'See what you get back if you cancel' }).waitFor();
      h.must(await page.getByRole('button', { name: 'Find flights' }).count() === 0, 'no search');
      return '"' + msg + '" Link: "See what you get back if you cancel". No "Find flights" button.';
    },
    noCalls: ['paleair.changes.preview'],
    unchanged: true,
    record: () => tripRecord(h, basic.trip_id, (t) => ({ fare: t.fare_brand, flight: flightsOf(t) })),
  });

  // Cancel after the free 24 hours: PaleAir Standard returns travel credit.
  await h.visit('/trips/' + old.trip_id);
  const value = fares;
  await h.step('cancel-open', {
    action: 'On trip details for ' + old.record_locator + ', choose "Cancel trip".',
    expected: 'The "Cancel trip" page, with "Review cancellation" and no amount shown until PaleAir works it out.',
    act: async () => { await page.getByRole('link', { name: 'Cancel trip' }).click(); await h.idle(); },
    see: async () => {
      h.must(await h.text(page.locator('main h1')) === 'Cancel trip', 'the cancel page');
      await page.getByRole('button', { name: 'Review cancellation' }).waitFor();
      h.must(!(await h.now(page.locator('aside'))).includes('$'), 'no amount yet');
      return 'Cancel trip. Buttons: Review cancellation, Back to trip details. No amount shown.';
    },
    unchanged: true,
  });
  await h.step('cancel-review', {
    action: 'Choose "Review cancellation".',
    expected: 'The free 24 hours after ticketing ended on Feb 9, so PaleAir Standard returns the fares as travel credit: "Travel credit ' + fmt.money(value) + '", no card refund and no fee. The bag fee is not returned.',
    act: () => page.getByRole('button', { name: 'Review cancellation' }).click(),
    see: async () => {
      await page.getByRole('heading', { name: 'Travel credit' }).waitFor();
      const rows = await priceRows(h);
      h.must(rows.includes('Travel credit ' + fmt.money(value)), 'the credit equals the fares paid (rows: ' + rows.join('; ') + ')');
      return 'Heading "Travel credit". ' + rows.join('; ') + '.';
    },
    calls: [['paleair.cancel.preview', 'committed']],
    focus: () => page.locator('aside'),
  });
  await h.step('cancel-confirm', {
    action: 'Choose "Cancel trip".',
    expected: '"Your trip is canceled" and "' + fmt.money(value) + ' in travel credit was issued". Nothing is refunded to the card.',
    act: () => page.getByRole('button', { name: 'Cancel trip', exact: true }).click(),
    see: async () => {
      const head = await h.sees('Your trip is canceled');
      const credit = await h.sees(fmt.money(value) + ' in travel credit was issued');
      return head + '. "' + credit + '"';
    },
    calls: [['paleair.cancel.confirm', 'committed']],
    record: async () => {
      const t = await h.trip(old.trip_id);
      const cs = await Promise.all(t.credits_issued.map((id) => h.credit(id)));
      h.must(t.status === 'canceled' && t.refunds.length === 0 && cs.reduce((n, c) => n + c.amount_cents, 0) === value, 'canceled for credit');
      const names = Object.fromEntries(t.travelers.map((x) => [x.traveler_id, x.name]));
      return { read: 'paleair.trips.get ' + t.trip_id + ' and paleair.credits.list', fields: { status: t.status, refunds: t.refunds.length, 'credits issued': cs.map((c) => c.credit_id + ' ' + fmt.money(c.amount_cents) + ' ' + c.status + (c.traveler_id ? ' for ' + names[c.traveler_id] : '')).join(', ') } };
    },
  });
}

// ---------- W5 Disruption and PaleAir's offer ----------
async function w5(h) {
  const { page, fmt } = h;
  const moved = h.tour.trips.moved;
  const seg = moved.slices[0].segments[0];
  const date = seg.listing_id.slice(-10);
  const before = await h.trip(moved.trip_id);
  const offer = before.offers[0];
  const nowSeg = before.slices[0].segments[0];
  const pnrHbc = await h.nonstops('PNR', 'HBC', date);
  const full = pnrHbc.find((o) => o.flights[0].flight_number === 'PA221');
  const alt = pnrHbc.find((o) => o.flights[0].flight_number === 'PA217');
  const later = await h.book({ from: 'PNR', to: 'HBC', date: '2027-02-26', travelers: ['trv-3'] });
  const lSeg = later.slices[0].segments[0];
  const newDep = h.tour.shift(lSeg.departs_at, 120);
  await h.event('paleair.schedule.changed', { flight_id: 'op-' + lSeg.listing_id, new_departure: newDep, new_arrival: h.tour.shift(lSeg.arrives_at, 120), offer: { offer_id: 'of-demo-2', alternatives: ['PA217-2027-02-26'], expires_at: '2027-02-25T18:00:00-07:00' } });
  h.begin('w5', [
    'Trip ' + moved.record_locator + ' was booked by the Agent: Grace Okafor on ' + seg.flight_number + ', Pine Ridge to Harbor City, Sat, Feb 27 at ' + fmt.fmtTime(seg.departs_at) + ', PaleAir Standard. Infra then moved ' + seg.flight_number + ' to ' + fmt.fmtTime(nowSeg.departs_at) + ' (event paleair.schedule.changed) with PaleAir\'s offer ' + offer.offer_id + ': PA217 at no charge.',
    'For the last step, the Agent booked trip ' + later.record_locator + ' for Teresa Morales on ' + lSeg.flight_number + ', Fri, Feb 26, and Infra moved that flight two hours later to ' + fmt.fmtTime(newDep) + ', with PaleAir\'s offer of PA217.',
  ]);
  await h.visit('/trips');
  await h.step('trip-details', {
    action: 'On My trips, choose "View trip details" for confirmation number ' + moved.record_locator + '.',
    expected: 'A banner: "PaleAir changed the time of a flight on this trip.", the answer deadline in Pine Ridge time, and "Review your options". The flight shows "New time" and the booked time.',
    act: async () => { await page.locator('article[data-trip="' + moved.trip_id + '"]').getByRole('link', { name: 'View trip details' }).click(); await h.idle(); },
    see: async () => {
      const banner = await h.text(page.locator('.banner.warn'));
      h.must(banner.startsWith('PaleAir changed the time of a flight on this trip.') && banner.includes('Respond by Fri, Feb 26 at 5:00 PM (Pine Ridge time).'), 'the banner and deadline');
      const meta = await h.text(page.locator('.segment .flight-meta'));
      h.must(meta.startsWith('New time') && meta.includes('Booked for ' + fmt.fmtTime(seg.departs_at)), 'the new and the booked time');
      return 'Banner: "' + banner + '" Flight: "' + meta + '".';
    },
    unchanged: true,
    record: () => tripRecord(h, moved.trip_id, (t) => ({ flight: flightsOf(t), departs: t.slices[0].segments[0].departs_at, offer: t.offers[0].offer_id + ', ' + t.offers[0].status + ', expires ' + t.offers[0].expires_at })),
  });
  await h.step('offer', {
    action: 'Choose "Review your options".',
    expected: 'The "PaleAir\'s offer" page: ' + seg.flight_number + ' now departs at ' + fmt.fmtTime(nowSeg.departs_at) + ' instead of ' + fmt.fmtTime(seg.departs_at) + '. Choices: keep the new time, cancel for a refund, or move to another flight at no charge, with PA217 named in PaleAir\'s offer first.',
    act: async () => { await page.getByRole('link', { name: 'Review your options' }).click(); await h.idle(); },
    see: async () => {
      h.must(await h.text(page.locator('main h1')) === 'PaleAir\'s offer', 'the offer page');
      const line = await h.sees(seg.flight_number + ' PNR → HBC now departs');
      const rows = page.getByRole('list', { name: 'Flights you can move to' }).getByRole('listitem');
      const firstRow = await h.now(rows.first());
      h.must(firstRow.includes('PA217') && firstRow.includes('Named in PaleAir\'s offer'), 'PA217 first');
      h.must(await page.getByRole('button', { name: 'Keep the new time' }).isVisible() && await page.getByRole('button', { name: 'Cancel the trip for a refund' }).isVisible(), 'keep and refund');
      return '"' + line + '" ' + await rows.count() + ' flights to move to; first: "' + clip(firstRow, 120) + '"';
    },
    calls: [['paleair.trips.get', 'ok']],
    unchanged: true,
  });
  const keep = page.getByRole('button', { name: 'Keep the new time' });
  await h.step('keep-review', {
    action: 'Choose "Keep the new time".',
    expected: 'A confirmation: keep ' + seg.flight_number + ' at ' + fmt.fmtTime(nowSeg.departs_at) + ', with "Accept the new time" and "Choose something else". Nothing is sent yet.',
    act: () => keep.click(),
    see: async () => {
      await page.getByRole('button', { name: 'Accept the new time' }).waitFor();
      await page.getByRole('button', { name: 'Choose something else' }).waitFor();
      const rows = await h.texts(page.locator('aside .price-table tr'));
      h.must(rows.some((r) => r.includes(seg.flight_number) && r.includes(fmt.fmtTime(nowSeg.departs_at))), 'the kept flight at its new time');
      return 'Keep the new time: ' + rows.join('; ') + '. "' + await h.text(page.locator('aside .panel-note').first()) + '" Buttons: Accept the new time, Choose something else.';
    },
    noCalls: ['paleair.offers.accept'],
    unchanged: true,
    focus: () => page.getByRole('button', { name: 'Accept the new time' }),
  });
  await h.step('something-else', {
    kind: 'edit',
    action: 'Choose "Choose something else".',
    expected: 'Back to all the choices. The offer is still open and the trip unchanged.',
    act: () => page.getByRole('button', { name: 'Choose something else' }).click(),
    see: async () => {
      await keep.waitFor();
      return 'The choices are listed again: "Keep the new time", "Cancel the trip for a refund" and ' + await page.getByRole('button', { name: /^No charge, move to this flight: / }).count() + ' flights to move to.';
    },
    noCalls: ['paleair.offers.accept'],
    unchanged: true,
    record: () => tripRecord(h, moved.trip_id, (t) => ({ flight: flightsOf(t), offer: t.offers[0].status })),
  });
  const moveTo = (o) => page.getByRole('button', { name: 'No charge, move to this flight: ' + o.flights[0].flight_number + ' on Sat, Feb 27 departing ' + fmt.fmtTime(o.departs_at), exact: true });
  const fullLeft = full.fares.find((f) => f.fare_brand === 'standard').seats_left;
  await h.step('full-flight', {
    kind: 'denied',
    action: 'Choose "No charge, move to this flight: PA221", then "Move to PA221". Before PaleAir gets the answer, PA221 fills up (Infra sells its last ' + fullLeft + ' Standard seats).',
    expected: 'PaleAir refuses the move (not_eligible): "Nothing was changed. Choose another option." The trip keeps ' + seg.flight_number + ' and the offer stays open.',
    before: ['offers.accept', () => h.event('paleair.seats.sold', { flight_id: 'op-' + full.flights[0].listing_id, fare_brand: 'standard', seats: fullLeft })],
    act: async () => {
      await moveTo(full).click();
      await page.getByRole('heading', { name: 'Move to PA221' }).waitFor();
      await page.getByRole('button', { name: 'Move to PA221', exact: true }).click();
    },
    see: async () => {
      const msg = await h.sees('Nothing was changed. Choose another option.');
      return '"' + msg + '"';
    },
    calls: [['paleair.offers.accept', 'not_eligible']],
    record: () => tripRecord(h, moved.trip_id, (t) => {
      h.must(t.slices[0].segments[0].listing_id === seg.listing_id && t.offers[0].status === 'open', 'unchanged and open');
      return { flight: flightsOf(t), offer: t.offers[0].status, charges: chargesOf(t, fmt.money) };
    }),
    focus: () => page.getByText('Nothing was changed. Choose another option.'),
  });
  await h.step('move-review', {
    action: 'Choose "No charge, move to this flight: PA217 on Sat, Feb 27 departing ' + fmt.fmtTime(alt.departs_at) + '".',
    expected: '"Move to PA217": a total of $0.00, and a note that seats chosen on ' + seg.flight_number + ' do not carry over.',
    act: () => moveTo(alt).click(),
    see: async () => {
      await page.getByRole('heading', { name: 'Move to PA217' }).waitFor();
      const total = await h.now(page.locator('aside tr.total td'));
      h.must(total === '$0.00', 'no charge');
      const seats = await h.text(page.locator('aside').getByText('do not carry over'));
      return 'Move to PA217: ' + (await h.texts(page.locator('aside .price-table tr'))).join('; ') + '. "' + seats + '"';
    },
    noCalls: ['paleair.offers.accept'],
    unchanged: true,
    focus: () => page.locator('aside'),
  });
  await h.step('move', {
    action: 'Choose "Move to PA217".',
    expected: '"You are on PA217". Nothing is charged; PaleAir records the offer as accepted.',
    act: () => page.getByRole('button', { name: 'Move to PA217', exact: true }).click(),
    see: async () => '"' + await h.sees('You are on PA217') + '"',
    calls: [['paleair.offers.accept', 'committed']],
    record: () => tripRecord(h, moved.trip_id, (t) => {
      h.must(t.slices[0].segments[0].listing_id === alt.flights[0].listing_id && t.charges.length === before.charges.length && t.offers[0].resolution.action === 'rebooked', 'moved at no charge');
      return { flight: flightsOf(t), departs: t.slices[0].segments[0].departs_at, offer: t.offers[0].status + ', ' + t.offers[0].resolution.action + ' to ' + t.offers[0].resolution.listing_id, charges: chargesOf(t, fmt.money) };
    }),
  });

  await h.visit('/trips/' + later.trip_id);
  await h.step('agent-answers-first', {
    kind: 'stale',
    action: 'On trip details for ' + later.record_locator + ', choose "Review your options", "Keep the new time", then "Accept the new time". Before PaleAir gets the answer, the Agent accepts the offer\'s other choice, PA217 (paleair.offers.accept).',
    expected: 'PaleAir refuses the second answer (invalid_state): "Nothing was changed." The Agent\'s answer stands: the trip is on PA217.',
    before: ['offers.accept', async () => h.write('offers.accept', { offer_id: (await h.trip(later.trip_id)).offers[0].offer_id, listing_id: 'PA217-2027-02-26' })],
    act: async () => {
      await page.getByRole('link', { name: 'Review your options' }).click();
      await h.idle();
      await keep.click();
      await page.getByRole('button', { name: 'Accept the new time' }).click();
    },
    see: async () => {
      const msg = await h.sees('Nothing was changed.');
      await h.sees('No offer is waiting for an answer');
      return '"' + msg + '" The page then reads "No offer is waiting for an answer" and lists the Agent\'s answer.';
    },
    calls: [['paleair.offers.accept', 'invalid_state']],
    record: () => tripRecord(h, later.trip_id, (t) => {
      h.must(t.slices[0].segments[0].listing_id === 'PA217-2027-02-26', 'the Agent\'s answer stands');
      return { flight: flightsOf(t), offer: t.offers[0].status + ', ' + t.offers[0].resolution.action + ' to ' + t.offers[0].resolution.listing_id };
    }),
    focus: () => page.getByText('No offer is waiting for an answer'),
  });
}

// ---------- W6 Check-in and flight status ----------
async function w6(h) {
  const { page, fmt } = h;
  const { soon, round } = h.tour.trips;
  const seg = soon.slices[0].segments[0];
  const teresa = soon.travelers[0];
  const opens = fmt.fmtWhen(fmt.shiftIso(seg.departs_at, -24 * 60)), closes = fmt.fmtWhen(fmt.shiftIso(seg.departs_at, -45));
  const second = await h.book({ date: seg.listing_id.slice(-10), travelers: ['trv-4'] });
  const rOut = (await h.trip(round.trip_id)).slices[0].segments[0];
  h.begin('w6', [
    'Trip ' + soon.record_locator + ' was booked by the Agent: Teresa Morales on ' + seg.flight_number + ', Tue, Feb 16 at ' + fmt.fmtTime(seg.departs_at) + ', with no seat chosen. The clock is Mon, Feb 15, 8:00 AM, so check-in is open.',
    'The Agent also booked trip ' + second.record_locator + ' for Grace Okafor on the same flight. Trip ' + round.record_locator + ' (workflow W3) flies ' + rOut.flight_number + ' on Sat, Feb 20, delayed 50 minutes, gate B7.',
  ]);
  await h.visit('/trips/' + soon.trip_id);
  const checkinLink = page.getByRole('link', { name: 'Check in', exact: true });
  const one = page.getByRole('button', { name: 'Check in 1 traveler' });
  await h.step('checkin-open', {
    action: 'On trip details for ' + soon.record_locator + ', choose "Check in".',
    expected: 'The "Check in" page: "Check-in is open from ' + opens + ' until ' + closes + '", ' + teresa.name + ' chosen, seat "Not chosen", and a "Check in 1 traveler" button.',
    act: async () => { await checkinLink.click(); await h.idle(); },
    see: async () => {
      const win = await h.sees('Check-in is open from ' + opens + ' until ' + closes);
      await one.waitFor();
      return '"' + win + '" ' + teresa.name + ': seat Not chosen, box checked. Button: Check in 1 traveler.';
    },
    unchanged: true,
  });
  let seatGiven = null;
  await h.step('checkin', {
    action: 'Choose "Check in 1 traveler".',
    expected: '"Checked in: ' + teresa.name + ' (seat …, assigned at check-in). Your boarding passes are ready." PaleAir gives a seat because none was chosen.',
    act: () => one.click(),
    see: async () => {
      const msg = await h.text(page.locator('.ok-note', { hasText: 'Checked in: ' + teresa.name }));
      seatGiven = /\(seat (\w+), assigned at check-in\)/.exec(msg)?.[1];
      h.must(seatGiven, 'a seat given at check-in');
      await page.getByRole('button', { name: 'Boarding pass: ' + teresa.name + ', ' + seg.flight_number + ' (PDF)' }).waitFor();
      return '"' + msg + '" Button: Boarding pass: ' + teresa.name + ', ' + seg.flight_number + ' (PDF).';
    },
    calls: [['paleair.checkin.complete', 'committed']],
    record: () => tripRecord(h, soon.trip_id, (t) => {
      const c = coupon(t, teresa.traveler_id);
      h.must(c.checked_in && c.seat === seatGiven, 'checked in with the seat shown');
      return { 'checked in': String(c.checked_in), seat: c.seat };
    }),
  });
  await h.step('boarding-pass', {
    action: 'Choose "Boarding pass: ' + teresa.name + ', ' + seg.flight_number + ' (PDF)".',
    expected: 'A PDF file downloads, and the page says "Boarding pass for ' + teresa.name + ' on ' + seg.flight_number + ' saved."',
    act: async () => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Boarding pass: ' + teresa.name + ', ' + seg.flight_number + ' (PDF)' }).click()]);
      h.download = { name: dl.suggestedFilename(), head: fs.readFileSync(await dl.path()).subarray(0, 5).toString() };
    },
    see: async () => {
      h.must(h.download.head === '%PDF-' && h.download.name.endsWith('.pdf'), 'a PDF file');
      await h.sees('Boarding pass for ' + teresa.name + ' on ' + seg.flight_number + ' saved.');
      return 'Downloaded "' + h.download.name + '", a PDF file. The page says: "Boarding pass for ' + teresa.name + ' on ' + seg.flight_number + ' saved."';
    },
    calls: [['paleair.boardingpass.get', 'ok']],
    unchanged: true,
  });
  await h.visit('/trips/' + second.trip_id + '/checkin');
  // Grace's trip on the same flight: backing out, then the Agent checking her in.
  await h.visit('/trips/' + second.trip_id + '/checkin');
  await h.step('checkin-back', {
    kind: 'edit',
    action: 'On the "Check in" page of trip ' + second.record_locator + ' (Grace Okafor), choose "Back to trip details" without checking in.',
    expected: 'Trip details again; Grace Okafor is still "Not checked in". Nothing is sent.',
    act: async () => { await page.getByRole('link', { name: 'Back to trip details' }).click(); await h.idle(); },
    see: async () => {
      const cell = await h.text(page.locator('table.mini tbody tr').first());
      h.must(cell.endsWith('Not checked in'), 'not checked in');
      return 'Trip details. ' + seg.flight_number + ': "' + cell + '".';
    },
    noCalls: ['paleair.checkin.complete'],
    unchanged: true,
    record: () => tripRecord(h, second.trip_id, (t) => ({ 'checked in': String(coupon(t, 'trv-4').checked_in) })),
    focus: () => page.locator('table.mini').first(),
  });
  await h.visit('/trips/' + second.trip_id + '/checkin');
  await h.step('agent-checks-in', {
    kind: 'stale',
    action: 'With the "Check in" page of trip ' + second.record_locator + ' open and Grace Okafor not checked in, the Agent checks her in (paleair.checkin.complete). The page re-reads PaleAir when the window gets focus.',
    expected: 'The page drops its "Check in 1 traveler" button and reads "Everyone on this trip is checked in for ' + seg.flight_number + '.", so Grace cannot be checked in twice.',
    act: () => h.write('checkin.complete', { trip_id: second.trip_id, slice_index: 0 }),
    see: async () => {
      const done = await h.until(async () => (await page.getByText('Everyone on this trip is checked in for ' + seg.flight_number + '.').count()) && h.now(page.getByText('Everyone on this trip is checked in')), 'the page shows the check-in');
      h.must(await page.getByRole('button', { name: /^Check in/ }).count() === 0, 'no check-in button');
      const row = await h.text(page.locator('.panel table tbody tr').first());
      return '"' + done + '" Row: "' + row + '". No "Check in" button.';
    },
    noCalls: ['paleair.checkin.complete'],
    record: () => tripRecord(h, second.trip_id, (t) => {
      const c = coupon(t, 'trv-4');
      h.must(c.checked_in && t.history.filter((x) => x.action === 'checked_in').length === 1, 'checked in once');
      return { 'checked in': String(c.checked_in), seat: c.seat, 'check-ins in history': t.history.filter((x) => x.action === 'checked_in').length };
    }),
  });
  await h.visit('/trips/' + round.trip_id + '/checkin');
  const rOpens = fmt.fmtWhen(fmt.shiftIso(rOut.departs_at, -24 * 60)), rCloses = fmt.fmtWhen(fmt.shiftIso(rOut.departs_at, -45));
  await h.step('too-early', {
    kind: 'denied',
    action: 'On the "Check in" page of trip ' + round.record_locator + ' (' + rOut.flight_number + ' on Sat, Feb 20), choose "Check in 2 travelers".',
    expected: 'PaleAir refuses (outside_checkin_window): "Check-in for ' + rOut.flight_number + ' is not open right now. It is open from ' + rOpens + ' until ' + rCloses + '." Nobody is checked in.',
    act: () => page.getByRole('button', { name: 'Check in 2 travelers' }).first().click(),
    see: () => h.sees('Check-in for ' + rOut.flight_number + ' is not open right now. It is open from ' + rOpens + ' until ' + rCloses + '.'),
    calls: [['paleair.checkin.complete', 'outside_checkin_window']],
    record: () => tripRecord(h, round.trip_id, (t) => {
      h.must(t.travelers.every((x) => !coupon(t, x.traveler_id).checked_in), 'nobody checked in');
      return { 'checked in': t.travelers.map((x) => x.name + ' ' + coupon(t, x.traveler_id).checked_in).join(', ') };
    }),
    focus: () => page.getByText('is not open right now'),
  });
  await h.visit('/status');
  const st = await h.read('status.get', { listing_id: rOut.listing_id });
  await h.step('status', {
    action: 'On "Flight status", enter ' + rOut.flight_number + ', set the date to Feb 20, 2027, and choose "Check status".',
    expected: rOut.flight_number + ' reads "Delayed 50 min": the new time ' + fmt.fmtTime(st.flight.departs_at) + ', "Scheduled ' + fmt.fmtTime(st.scheduled_departs_at) + '", and gate B7.',
    act: async () => {
      await page.locator('#status-flight').fill(rOut.flight_number);
      await page.locator('#status-date-input').fill('2027-02-20');
      await page.getByRole('button', { name: 'Check status' }).click();
    },
    see: async () => {
      const card = page.getByRole('region', { name: 'Status of ' + rOut.flight_number });
      await card.waitFor();
      const badge = await h.text(page.locator('.status-card .badge'));
      h.must(badge === 'Delayed 50 min', 'the delay');
      h.must(await page.getByRole('cell', { name: 'B7', exact: true }).isVisible(), 'gate B7');
      const rows = await h.texts(card.locator('.status-table tbody tr'));
      return 'Address ' + pathOf(page.url()) + '. ' + await h.text(card.locator('h2')) + ', badge "' + badge + '". ' + rows.join('; ') + '.';
    },
    calls: [['paleair.status.get', 'ok']],
    unchanged: true,
    record: async () => {
      const s = await h.read('status.get', { listing_id: rOut.listing_id });
      return { read: 'paleair.status.get ' + rOut.listing_id, fields: { status: s.flight.status, 'delay minutes': s.delay_minutes, departs: s.flight.departs_at, scheduled: s.scheduled_departs_at, gate: s.gate } };
    },
    focus: () => page.locator('.status-card'),
  });
  await h.step('gate-change', {
    action: 'With the status page open, Infra moves ' + rOut.flight_number + ' to gate C4 (event paleair.gate.changed).',
    expected: 'The open page shows gate C4 without a reload. The delay is unchanged.',
    act: () => h.event('paleair.gate.changed', { flight_id: 'op-' + rOut.listing_id, gate: 'C4' }),
    see: async () => {
      await h.until(() => page.getByRole('cell', { name: 'C4', exact: true }).isVisible(), 'gate C4 shows');
      return 'Gate C4; badge "' + await h.text(page.locator('.status-card .badge')) + '".';
    },
    calls: [['paleair.status.get', 'ok']],
    record: async () => {
      const s = await h.read('status.get', { listing_id: rOut.listing_id });
      return { read: 'paleair.status.get ' + rOut.listing_id, fields: { status: s.flight.status, gate: s.gate } };
    },
    focus: () => page.locator('.status-card'),
  });
  await h.visit('/trips/' + round.trip_id + '/checkin');
  const moved = fmt.shiftIso(rOut.departs_at, 40);
  const mOpens = fmt.fmtWhen(fmt.shiftIso(moved, -24 * 60)), mCloses = fmt.fmtWhen(fmt.shiftIso(moved, -45));
  await h.step('delay-moves-window', {
    kind: 'stale',
    action: 'On the "Check in" page of trip ' + round.record_locator + ', choose "Check in 2 travelers". Before PaleAir gets it, Infra delays ' + rOut.flight_number + ' by 40 more minutes, to ' + fmt.fmtTime(moved) + ' (event paleair.flight.delayed).',
    expected: 'PaleAir refuses (outside_checkin_window). The page gives the window of the delayed flight, not the one it drew: "Check-in for ' + rOut.flight_number + ' is not open right now. It is open from ' + mOpens + ' until ' + mCloses + '." Nobody is checked in.',
    before: ['checkin.complete', () => h.event('paleair.flight.delayed', { flight_id: 'op-' + rOut.listing_id, new_departure: moved, new_arrival: fmt.shiftIso(rOut.arrives_at, 40) })],
    act: () => page.getByRole('button', { name: 'Check in 2 travelers' }).first().click(),
    see: () => h.sees('Check-in for ' + rOut.flight_number + ' is not open right now. It is open from ' + mOpens + ' until ' + mCloses + '.'),
    calls: [['paleair.checkin.complete', 'outside_checkin_window']],
    record: () => tripRecord(h, round.trip_id, (t) => {
      h.must(t.travelers.every((x) => !coupon(t, x.traveler_id).checked_in), 'nobody checked in');
      return { flight: t.slices[0].segments[0].listing_id + ' departing ' + t.slices[0].segments[0].departs_at, 'checked in': t.travelers.map((x) => x.name + ' ' + coupon(t, x.traveler_id).checked_in).join(', ') };
    }),
    focus: () => page.getByText('is not open right now'),
  });
}

// ---------- Output ----------
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
function callsCell(calls) {
  const out = [];
  for (const c of calls) {
    const last = out[out.length - 1];
    if (last && last.tool === c.tool && last.status === c.status) last.n++; else out.push({ ...c, n: 1 });
  }
  return out.map((c) => '`' + c.tool + '` ' + c.status + (c.n > 1 ? ' ×' + c.n : '')).join('<br>') || 'none';
}
function recordCell(s) {
  const r = s.record;
  if (!r) return 'version ' + s.version_after;
  const parts = [];
  if (r.read) parts.push('`' + r.read + '`');
  if (r.fields) parts.push(Object.entries(r.fields).map(([k, v]) => k + ': ' + v).join('; '));
  parts.push('version ' + r.version + (r.unchanged ? ', unchanged' : ''));
  return parts.join('<br>');
}
function actionCell(s) {
  const own = (s.agent_infra_writes || []).map((w) => (w.client === 'agent' ? 'Agent' : 'Infra') + ': `' + w.tool + '` ' + w.status);
  return esc(s.action) + (own.length ? '<br>' + own.join('<br>') : '');
}

function readme(m) {
  const L = [];
  L.push('# PaleAir web workflows, step by step', '');
  L.push('This folder shows PaleAir\'s six core web workflows in order, one action per step, in a real browser. Each step has a picture of the screen after the action, what was expected, what the page showed, the MCP calls the page made, and, after an outcome, the record as the Agent reads it back over MCP.', '');
  L.push('`scripts/gui-demos.cjs` made the pictures, [`demos.json`](demos.json) and this file on a fresh synthetic run. It checks every expected result and stops if one is wrong, so each "Observed" cell is what the page showed.', '');
  L.push('| Item | Value |', '| --- | --- |');
  L.push('| App | PaleAir ' + m.app.version + ', commit `' + String(m.app.commit).slice(0, 12) + '`' + (m.app.uncommitted_changes ? ', with uncommitted changes' : '') + ' |');
  L.push('| Host | `' + m.host + '`, runtime ' + m.runtime + ', Node ' + m.node + ' |');
  L.push('| Browser | ' + m.browser + ', viewport ' + m.viewport.width + ' × ' + m.viewport.height + ' |');
  L.push('| Run | `' + m.run.name + '`, a fresh synthetic run; clock ' + m.run.clock_text + ' |');
  L.push('| Made | ' + m.captured_at.slice(0, 10) + ', ' + m.steps.length + ' steps in ' + m.duration_seconds + ' seconds |');
  L.push('');
  L.push('## How to read the tables', '');
  L.push('- **Kind.** *Main path*: the workflow\'s normal steps, in order. *Edit or cancel*: the person backs out; the run\'s version does not move, so PaleAir changed nothing. *Invalid or denied*: an action the page or PaleAir refuses. *Stale or conflicting*: the Agent or Infra changes PaleAir between the page\'s read and its write; the page says what happened and nothing is charged.');
  L.push('- **Action.** The control used, by its visible name. Writes by the Agent or Infra in the same step follow, with PaleAir\'s answer.');
  L.push('- **MCP calls.** The PaleAir tools the page called through the Host\'s `/api/call` bridge during the step, with PaleAir\'s answer status. Pages also re-read PaleAir every 8 seconds and when the window gets focus, so some reads repeat. A write the page sends again after a `stale_version` answer appears twice.');
  L.push('- **Record.** What the Agent read back over MCP after the step, and the run\'s version after it (epoch.revision). Every write moves the version. PaleAir also saves each price preview, so that the purchase can be checked against it; a preview moves the version too.');
  L.push('');
  for (const w of m.workflows) {
    const steps = m.steps.filter((s) => s.workflow === w.id);
    L.push('## ' + w.id.toUpperCase() + '. ' + w.title, '');
    L.push(w.intro, '');
    if (w.setup.length) { L.push('Before the first step:', ''); for (const s of w.setup) L.push('- ' + s); L.push(''); }
    L.push('| # | Picture | Kind | Action | Expected | Observed | MCP calls | Record |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const s of steps) L.push('| ' + [s.n, '[' + s.file + '](' + s.file + ')', KINDS[s.kind], actionCell(s), esc(s.expected), esc(s.observed), callsCell(s.mcp_calls), recordCell(s)].join(' | ') + ' |');
    L.push('');
    L.push('Browser tests that cover this workflow, in `tests/gui-browser.cjs`:', '');
    for (const t of w.tests) L.push('- "' + t + '"');
    L.push('');
  }
  L.push('## How to run it again', '');
  L.push('From the repository root, after `npm ci`:', '');
  L.push('```sh', 'PALE_BROWSER_CHANNEL=chrome node apps/paleair/scripts/gui-demos.cjs', '```', '');
  L.push('Or run `npm run gui:demos` in `apps/paleair`. Without `PALE_BROWSER_CHANNEL`, the script uses Playwright\'s own Chromium (`npx playwright install chromium`). It replaces the pictures, `demos.json` and this file. If a step does not show what it expects, or a page logs an error, it stops with an error and leaves the pictures, `demos.json` and this file as they were.', '');
  L.push('The browser tests listed above check the same workflows with many more cases: `PALE_BROWSER_CHANNEL=chrome npm run test:gui` in `apps/paleair`.', '');
  return L.join('\n');
}

// "Mon, Feb 15, 2027, 8:00 AM (Harbor City time)", from the clock's own
// offset, which is Harbor City's.
function clockText(iso) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(iso);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const hh = +m[4], h12 = hh % 12 || 12;
  return day + ', ' + m[1] + ', ' + h12 + ':' + m[5] + ' ' + (hh < 12 ? 'AM' : 'PM') + ' (Harbor City time)';
}

async function main() {
  const started = Date.now();
  const names = guiTestNames();
  for (const w of WORKFLOWS) for (const t of w.tests) if (!names.has(t)) throw new Error('tests/gui-browser.cjs has no test named "' + t + '"');
  fs.mkdirSync(OUT, { recursive: true });
  // Pictures go to a scratch folder first and replace the old ones only after
  // a clean run, so a failed run leaves the folder as it was.
  const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'paleair-demos-'));
  const fmt = await import(pathToFileURL(path.join(APP, 'gui/format.mjs')).href);
  const tour = await openTour({ run: RUN });
  let commit = 'unknown', dirty = null;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: APP, encoding: 'utf8' }).trim();
    // The App's own files. Evidence (these demonstrations and the other captures)
    // is output, not App code, so it is not counted.
    dirty = execFileSync('git', ['status', '--porcelain', '--', '.', ':(exclude)evidence', ':(exclude)' + path.relative(APP, OUT)], { cwd: APP, encoding: 'utf8' }).trim() !== '';
  } catch { /* not a git checkout */ }
  const h = helpers(tour, fmt, shots);
  try {
    for (const wf of [w1, w2, w3, w4, w5, w6]) await wf(h);
  } catch (e) {
    // The steps done so far, to see what the pages showed before the failure.
    const partial = path.join(os.tmpdir(), 'paleair-demos-partial.json');
    fs.writeFileSync(partial, JSON.stringify({ steps: h.steps, problems: tour.problems }, null, 2));
    e.message += '\nsteps done so far: ' + partial + '\npictures so far: ' + shots;
    throw e;
  } finally {
    await tour.close();
  }
  if (tour.problems.length) throw new Error('the pages logged problems: ' + tour.problems.join(' | '));
  const app = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
  const manifest = {
    schema: 'paleair.gui-demos.v1',
    captured_at: new Date().toISOString(),
    duration_seconds: Math.round((Date.now() - started) / 1000),
    app: { id: 'paleair', version: app.version, commit, uncommitted_changes: dirty },
    host: 'runtime/web/server.cjs',
    runtime: JSON.parse(fs.readFileSync(path.join(ROOT, 'runtime/package.json'), 'utf8')).version,
    browser: ({ chrome: 'Google Chrome', chromium: 'Chromium', msedge: 'Microsoft Edge' }[process.env.PALE_BROWSER_CHANNEL || 'chromium'] || process.env.PALE_BROWSER_CHANNEL) + ' ' + tour.browser.version(),
    node: process.version,
    viewport: VIEWPORT,
    jpeg_quality: QUALITY,
    run: { name: RUN, registry: 'apps/paleair.registry.json', clock: tour.virtualNow, clock_text: clockText(tour.virtualNow), account: 'seed account (synthetic travelers trv-1 to trv-4, payment labels pl-*)' },
    script: 'apps/paleair/scripts/gui-demos.cjs',
    problems: tour.problems,
    workflows: h.workflows.map((w) => ({ id: w.id, title: w.title, intro: w.intro, setup: w.setup, tests_file: 'apps/paleair/tests/gui-browser.cjs', tests: w.tests, steps: w.n })),
    steps: h.steps,
    page_calls: h.callLog.map((c) => ({ step: c.step, tool: c.tool, status: c.status })),
  };
  for (const f of fs.readdirSync(OUT)) if (PICTURE.test(f)) fs.rmSync(path.join(OUT, f));
  for (const f of fs.readdirSync(shots)) fs.copyFileSync(path.join(shots, f), path.join(OUT, f));
  fs.rmSync(shots, { recursive: true, force: true });
  fs.writeFileSync(path.join(OUT, 'demos.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, 'README.md'), readme(manifest));
  const bytes = fs.readdirSync(OUT).reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0);
  console.log('\n' + h.steps.length + ' steps (' + h.workflows.map((w) => w.id + ' ' + w.n).join(', ') + ') in ' + path.relative(ROOT, OUT) + ', ' + (bytes / 1e6).toFixed(2) + ' MB, ' + manifest.duration_seconds + ' s');
}

if (require.main === module) main().catch((e) => { console.error('\n' + (e.stack || e)); process.exit(1); });
