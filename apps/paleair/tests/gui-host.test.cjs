'use strict';
// The PaleAir web pages behind the public Host (runtime/web/server.cjs), without
// a browser: which files and page addresses are served, what the session and
// MCP bridge refuse, that the pages only call PaleAir business tools, and that
// the bridge answers every edge input the pages can send with a rejection the
// page can show. Browser behavior is in tests/gui-browser.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const APP = path.resolve(__dirname, '..');
const { start } = require(path.join(ROOT, 'runtime/web/server.cjs'));
const REGISTRY = path.join(ROOT, 'apps/paleair.registry.json');
const GUI_JSON = JSON.parse(fs.readFileSync(path.join(APP, 'contribution/gui.json'), 'utf8'));
const APP_JS = fs.readFileSync(path.join(APP, 'gui/app.js'), 'utf8');
const TOOLS = JSON.parse(fs.readFileSync(path.join(APP, 'tools.json'), 'utf8')).map((t) => t.name);

let host, stateDir, headers;
const post = (route, body, extra = {}) => fetch(host.url + route, {
  method: 'POST', headers: { Origin: host.url, 'Content-Type': 'application/json', ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const bridge = async (name, args = {}) => {
  const r = await post('/api/call', { name, arguments: args }, headers);
  assert.equal(r.status, 200, name + ' over the bridge');
  return r.json();
};

test.before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paleair-gui-host-'));
  host = await start({ app: 'paleair', registry: REGISTRY, stateDir, run: 'gui-host-test' });
  const login = await post('/session', { token: new URLSearchParams(host.accessUrl.split('#')[1]).get('access') });
  assert.equal(login.status, 200);
  headers = { Cookie: login.headers.get('set-cookie').split(';')[0], 'X-Pale-CSRF': (await login.json()).csrf };
});
test.after(async () => { await host?.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

test('page, controller, helper module, style and pictures are served same-origin under the Host CSP', async () => {
  const want = { '/': 'text/html', '/app.js': 'text/javascript', '/format.mjs': 'text/javascript', '/style.css': 'text/css', '/favicon.svg': 'image/svg+xml', '/logo.svg': 'image/svg+xml' };
  for (const [route, type] of Object.entries(want)) {
    const r = await fetch(host.url + route);
    assert.equal(r.status, 200, route);
    assert.ok(r.headers.get('content-type').startsWith(type), route + ' is ' + type);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  const html = await (await fetch(host.url + '/')).text();
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'no inline script');
  assert.doesNotMatch(html, /\sstyle=|<style/i, 'no inline style');
  assert.doesNotMatch(html + APP_JS, /https?:\/\/(?!127\.0\.0\.1)/, 'no other origin is named');
  assert.doesNotMatch(APP_JS, /localStorage|sessionStorage|indexedDB|document\.cookie|innerHTML|insertAdjacentHTML|eval\(|new Function/, 'nothing kept in the browser, no HTML injection');
  assert.doesNotMatch(APP_JS, /\.replaceChildren\([^;\n]*\?\s*[^:\n]+:\s*null\b/, 'never pass null directly to replaceChildren (use fill())');
});

// The route table of app.js, in registration order: [regex, placeholder?].
const ROUTES = [...APP_JS.matchAll(/^route\((\/\^.*?\$\/), (comingPage)?/gm)].map((m) => [eval(m[1]), Boolean(m[2])]);
const pageFor = (p) => ROUTES.find(([re]) => re.test(p));

test('every route in gui.json loads the page and is handled by a built page, not a placeholder', async () => {
  assert.ok(ROUTES.length >= 8, 'route table found in app.js');
  for (const r of GUI_JSON.routes) {
    const sample = r.path.replace('{trip_id}', 'trip-T8VV42');
    const res = await fetch(host.url + sample);
    assert.equal(res.status, 200, sample);
    assert.match(await res.text(), /<div id="app"/);
    const match = pageFor(sample);
    assert.ok(match, sample + ' has a route in app.js');
    assert.equal(match[1], false, sample + ' is a built page');
  }
  // Every built page is declared in gui.json.
  const declared = GUI_JSON.routes.map((r) => r.path.replace('{trip_id}', 'trip-T8VV42'));
  for (const [re, placeholder] of ROUTES) if (!placeholder) assert.ok(declared.some((p) => re.test(p)), re + ' is declared in gui.json');
});

test('page addresses with queries, odd paths and unknown pages still load the page', async () => {
  for (const p of ['/trips?view=past', '/trips?view=%3Cscript%3E', '/flights?from=HBC&to=PNR&depart=2027-02-22&travelers=2', '/flights?travelers=abc',
    '/book/review?out=x', '/trips/%3Cscript%3Ealert(1)%3C%2Fscript%3E', '/trips/' + 'X'.repeat(3000), '/no/such/page', '/status', '/account',
    '/trips/trip-T8VV42/seats?flight=%3Cb%3E', '/trips/trip-T8VV42/change?slice=9', '/trips/%20/cancel', '/trips/trip-T8VV42/seats/extra',
    '/trips/trip-T8VV42/offer?offer=%3Cscript%3E', '/trips/%E2%9C%88%20PA214/checkin', '/trips/trip-T8VV42/checkin/extra',
    '/status?flight=%3Cscript%3E&date=2027-02-30', '/status?flight=PA214&date=' + '9'.repeat(500), '/status/extra', '/account#%3Cb%3E', '/account?x=1']) {
    const r = await fetch(host.url + p);
    assert.equal(r.status, 200, p);
    assert.ok(r.headers.get('content-type').startsWith('text/html'), p);
  }
});

test('hostile addresses reach no source file and do not stop the Host', async () => {
  for (const p of ['/src/trips.cjs', '/fixtures/minimal.json', '/tests/gui-host.test.cjs', '/tools.json', '/..%2f..%2fpackage.json', '/%2e%2e/src/trips.cjs',
    '/public/../../src/trips.cjs', '/app.js%00.html', '/.state/x.json']) {
    const r = await fetch(host.url + p, { headers: { Cookie: headers.Cookie } });
    const body = await r.text();
    assert.ok(!body.includes('module.exports') && !body.includes('"trips"'), p + ' served source or data');
  }
  // A malformed escape is answered with an error, and the Host keeps serving.
  const bad = await fetch(host.url + '/trips/%E0%A4%A');
  assert.equal(bad.status, 400);
  assert.equal((await fetch(host.url + '/app.js?cache=1')).status, 403, 'files take no query');
  assert.equal((await fetch(host.url + '/')).status, 200);
});

test('the session and bridge refuse calls the pages never make', async () => {
  assert.equal((await fetch(host.url + '/session')).status, 401);
  assert.equal((await post('/session', { token: 'wrong' })).status, 403);
  assert.equal((await post('/session', { token: '' })).status, 403);
  const ok = { name: 'paleair.trips.list', arguments: {} };
  assert.equal((await post('/api/call', ok)).status, 401, 'no session cookie');
  assert.equal((await post('/api/call', ok, { Cookie: headers.Cookie })).status, 403, 'no CSRF token');
  assert.equal((await post('/api/call', ok, { ...headers, 'X-Pale-CSRF': 'x' })).status, 403, 'wrong CSRF token');
  assert.equal((await post('/api/call', ok, { ...headers, Origin: 'https://evil.invalid' })).status, 403, 'other origin');
  assert.equal((await post('/api/call', ok, { ...headers, 'Content-Type': 'text/plain' })).status, 403, 'not JSON');
  for (const name of ['env.snapshot', 'env.reset', 'env.apply_event', 'env.advance_time', 'env.load_seed', 'paleair.nope', '', 'PALEAIR.TRIPS.LIST']) {
    assert.equal((await post('/api/call', { name, arguments: {} }, headers)).status, 403, name || '(empty name)');
  }
  for (const body of [{ name: 'paleair.trips.list' }, { name: 'paleair.trips.list', arguments: [] }, { name: 'paleair.trips.list', arguments: null },
    { name: 'paleair.trips.list', arguments: 'x' }, { name: 'paleair.trips.list', arguments: {}, role: 'infra' }, { name: 7, arguments: {} }, '{not json', '[]', 'null']) {
    assert.equal((await post('/api/call', body, headers)).status, 400, JSON.stringify(body));
  }
  // The oversized body goes on its own connection: the Host answers before reading
  // it all, which leaves that socket unusable for the next request.
  const big = await new Promise((resolve, reject) => {
    const body = JSON.stringify({ name: 'paleair.trips.list', arguments: { pad: 'x'.repeat(2.1 * 1024 * 1024) } });
    const req = http.request(host.url + '/api/call', { method: 'POST', agent: false, headers: { Origin: host.url, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? resolve('reset') : reject(e)));
    req.end(body);
  });
  assert.ok([400, 'reset'].includes(big), 'body over 2 MB is refused');
  assert.equal((await bridge('paleair.trips.list')).status, 'ok', 'the bridge still works');
});

test('the pages call only PaleAir business tools the Agent connection lists', async () => {
  const used = [...new Set([...APP_JS.matchAll(/\b(?:call|write)\('([a-z_.]+)'/g)].map((m) => 'paleair.' + m[1]))];
  assert.ok(used.length >= 15, 'tool calls found in app.js');
  const listed = (await (await fetch(host.url + '/api/tools', { headers })).json()).tools.map((t) => t.name);
  for (const name of used) {
    assert.ok(TOOLS.includes(name), name + ' is declared in tools.json');
    assert.ok(listed.includes(name), name + ' is on the Agent connection');
  }
  assert.ok(listed.every((n) => !n.startsWith('env.')), 'no management tool on the business bridge');
});

test('writes over the bridge: replay after a lost answer, reused request id, stale version', async () => {
  const before = await bridge('paleair.trips.list');
  const trip = before.trips.find((t) => t.status === 'ticketed');
  const args = { trip_id: trip.trip_id, flight_delayed: false, expected_version: before.version, request_id: 'gui-host-alerts-1' };
  const first = await bridge('paleair.alerts.set', args);
  assert.equal(first.status, 'committed');
  // The pages resend the identical request after a lost answer: same result, no second write.
  const again = await bridge('paleair.alerts.set', args);
  assert.equal(again.duplicate, true);
  assert.deepEqual(again.alerts, first.alerts);
  assert.deepEqual((await bridge('paleair.trips.list')).version, first.version, 'the replay changed nothing');
  const conflict = await bridge('paleair.alerts.set', { ...args, flight_delayed: true });
  assert.equal(conflict.status, 'idempotency_conflict');
  const stale = await bridge('paleair.alerts.set', { ...args, flight_delayed: true, request_id: 'gui-host-alerts-2' });
  assert.equal(stale.status, 'stale_version');
  assert.deepEqual(stale.current_version, first.version, 'a stale write names the current version');
  const retried = await bridge('paleair.alerts.set', { ...args, flight_delayed: true, request_id: 'gui-host-alerts-3', expected_version: stale.current_version });
  assert.equal(retried.status, 'committed');
});

test('edge inputs the pages can send come back as rejections with a message, and change nothing', async () => {
  const { version } = await bridge('paleair.trips.list');
  const trips = (await bridge('paleair.trips.list')).trips;
  const live = trips.find((t) => t.status === 'ticketed');
  const done = trips.find((t) => t.status === 'completed');
  const gone = trips.find((t) => t.status === 'canceled');
  const oneWay = trips.find((t) => t.status === 'ticketed' && t.slices.length === 1);
  const pair = trips.find((t) => t.status === 'ticketed' && t.travelers.filter((x) => x.ticket_status !== 'canceled').length >= 2);
  const pairIds = pair.travelers.filter((x) => x.ticket_status !== 'canceled').map((x) => x.traveler_id);
  const seg = live.slices[0].segments[0];
  const seat = (s) => W({ trip_id: live.trip_id, segment_id: seg.segment_id, assignments: [{ traveler_id: live.travelers[0].traveler_id, seat: s }] });
  const { travelers, payment_labels } = await bridge('paleair.travelers.list');
  const W = (args) => ({ ...args, expected_version: version, request_id: 'gui-edge-' + Math.random().toString(36).slice(2) });
  const cases = [
    ['paleair.flights.search', { origin: 'HBC', destination: 'HBC', depart_date: '2027-02-22' }],
    ['paleair.flights.search', { origin: 'ZZZ', destination: 'PNR', depart_date: '2027-02-22' }],
    ['paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: 'not-a-date' }],
    ['paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-30' }],
    ['paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-24', return_date: '2027-02-22' }],
    ['paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', travelers: 0 }],
    ['paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', travelers: 7 }],
    ['paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2027-02-22', travelers: null }],
    ['paleair.flights.search', { origin: null, destination: 'PNR', depart_date: '2027-02-22' }],
    ['paleair.trips.get', { trip_id: '' }],
    ['paleair.trips.get', { trip_id: 'X'.repeat(101) }],
    ['paleair.trips.get', { trip_id: '<script>alert(1)</script>' }],
    ['paleair.trips.get', { trip_id: 't8vv42' }],
    ['paleair.bookings.preview', W({ slices: [{ listing_ids: ['PA214-2027-02-22'] }], fare_brand: 'nope', traveler_ids: [travelers[0].traveler_id], payment_label_id: payment_labels[0].label_id })],
    ['paleair.bookings.preview', W({ slices: [{ listing_ids: ['PA214-2027-02-22'] }], fare_brand: 'standard', traveler_ids: [travelers[0].traveler_id, travelers[0].traveler_id], payment_label_id: payment_labels[0].label_id })],
    ['paleair.bookings.preview', W({ slices: [{ listing_ids: ['PA214-2027-02-22'] }], fare_brand: 'standard', traveler_ids: [travelers[0].traveler_id], payment_label_id: 'pl-none' })],
    ['paleair.bookings.preview', W({ slices: [{ listing_ids: ['PA214-2000-01-01'] }], fare_brand: 'standard', traveler_ids: [travelers[0].traveler_id], payment_label_id: payment_labels[0].label_id })],
    ['paleair.bookings.confirm', W({ preview_id: 'pv-missing' })],
    ['paleair.bags.set', W({ trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, checked_bags: 4 })],
    ['paleair.bags.set', W({ trip_id: live.trip_id, traveler_id: 'tr-nobody', checked_bags: 1 })],
    ['paleair.bags.set', W({ trip_id: done.trip_id, traveler_id: done.travelers[0].traveler_id, checked_bags: 1 })],
    ['paleair.services.request', W({ trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, service_code: 'NOPE' })],
    ['paleair.services.cancel', W({ trip_id: live.trip_id, service_id: 'svc-missing' })],
    ['paleair.alerts.set', W({ trip_id: live.trip_id })],
    // Seats, changes and cancellation.
    ['paleair.seats.map', { trip_id: live.trip_id, segment_id: 'seg-missing' }],
    ['paleair.seats.map', { trip_id: 'trip-missing', segment_id: seg.segment_id }],
    ['paleair.seats.select', seat('99A')],
    ['paleair.seats.select', seat('1Z')],
    ['paleair.seats.select', seat('1a')],
    ['paleair.seats.select', seat('')],
    ['paleair.seats.select', W({ trip_id: live.trip_id, segment_id: seg.segment_id, assignments: [] })],
    ['paleair.seats.select', W({ trip_id: live.trip_id, segment_id: seg.segment_id, assignments: [{ traveler_id: 'tr-nobody', seat: '20A' }] })],
    ['paleair.seats.select', W({ trip_id: done.trip_id, segment_id: done.slices[0].segments[0].segment_id, assignments: [{ traveler_id: done.travelers[0].traveler_id, seat: '20A' }] })],
    ['paleair.changes.preview', W({ trip_id: live.trip_id, slice_index: 0, listing_ids: [seg.listing_id] })],
    ['paleair.changes.preview', W({ trip_id: live.trip_id, slice_index: 0, listing_ids: ['PA214-2027-02-22'] })],
    ['paleair.changes.preview', W({ trip_id: live.trip_id, slice_index: 1, listing_ids: [seg.listing_id] })],
    ['paleair.changes.preview', W({ trip_id: live.trip_id, slice_index: 2, listing_ids: [seg.listing_id] })],
    ['paleair.changes.preview', W({ trip_id: live.trip_id, slice_index: 0, listing_ids: [] })],
    ['paleair.changes.preview', W({ trip_id: live.trip_id, slice_index: 0, listing_ids: ['PA301-2000-01-01'] })],
    ['paleair.changes.confirm', W({ preview_id: 'pv-missing' })],
    ['paleair.cancel.preview', W({ trip_id: gone.trip_id })],
    ['paleair.cancel.preview', W({ trip_id: done.trip_id })],
    ['paleair.cancel.preview', W({ trip_id: 'trip-missing' })],
    ['paleair.cancel.confirm', W({ preview_id: 'pv-missing' })],
    ['paleair.offers.accept', W({ offer_id: 'of-missing' })],
    ['paleair.offers.accept', W({ offer_id: 'of-missing', listing_id: seg.listing_id })],
    ['paleair.offers.accept', W({ offer_id: 'of-missing', listing_id: 'not a listing' })],
    ['paleair.offers.decline', W({ offer_id: 'of-missing', refund: true })],
    ['paleair.offers.decline', W({ offer_id: '', refund: false })],
    ['paleair.checkin.complete', W({ trip_id: live.trip_id, slice_index: 0 })],
    ['paleair.checkin.complete', W({ trip_id: oneWay.trip_id, slice_index: 1 })],
    ['paleair.checkin.complete', W({ trip_id: live.trip_id, slice_index: 2 })],
    ['paleair.checkin.complete', W({ trip_id: live.trip_id, slice_index: 0, traveler_ids: [] })],
    ['paleair.checkin.complete', W({ trip_id: gone.trip_id, slice_index: 0 })],
    ['paleair.checkin.complete', W({ trip_id: done.trip_id, slice_index: 0 })],
    ['paleair.checkin.complete', W({ trip_id: 'trip-missing', slice_index: 0 })],
    ['paleair.boardingpass.get', { trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, segment_id: seg.segment_id }],
    ['paleair.boardingpass.get', { trip_id: live.trip_id, traveler_id: 'tr-nobody', segment_id: seg.segment_id }],
    ['paleair.boardingpass.get', { trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, segment_id: 'seg-missing' }],
    ['paleair.boardingpass.get', { trip_id: gone.trip_id, traveler_id: gone.travelers[0].traveler_id, segment_id: gone.slices[0].segments[0].segment_id }],
    // Flight status: the page sends flight number and date as one listing id.
    ['paleair.status.get', { listing_id: 'PA999-2027-02-22' }],
    ['paleair.status.get', { listing_id: 'PA214-2000-01-01' }],
    ['paleair.status.get', { listing_id: 'PA214-2027-02-30' }],
    ['paleair.status.get', { listing_id: 'pa214-2027-02-22' }],
    ['paleair.status.get', { listing_id: 'PA214' }],
    ['paleair.status.get', { listing_id: '' }],
    ['paleair.status.get', { listing_id: '<script>-2027-02-22' }],
    // Saved travelers.
    ['paleair.travelers.save', W({ traveler: { first_name: '', last_name: 'Morales', date_of_birth: '1990-01-01' } })],
    ['paleair.travelers.save', W({ traveler: { first_name: 'Ana', last_name: '', date_of_birth: '1990-01-01' } })],
    ['paleair.travelers.save', W({ traveler: { first_name: 'Ana', last_name: 'Morales', date_of_birth: '2099-01-01' } })],
    ['paleair.travelers.save', W({ traveler: { first_name: 'Ana', last_name: 'Morales', date_of_birth: '1990-02-30' } })],
    ['paleair.travelers.save', W({ traveler: { first_name: 'Ana', last_name: 'Morales', date_of_birth: '' } })],
    ['paleair.travelers.save', W({ traveler: { first_name: 'A'.repeat(61), last_name: 'Morales', date_of_birth: '1990-01-01' } })],
    ['paleair.travelers.save', W({ traveler: { first_name: 'Ana', last_name: 'Morales', date_of_birth: '1990-01-01', known_traveler_number: '' } })],
    ['paleair.travelers.save', W({ traveler: { traveler_id: 'trv-missing', first_name: 'Ana', last_name: 'Morales', date_of_birth: '1990-01-01' } })],
    ['paleair.travelers.remove', W({ traveler_id: 'trv-missing' })],
    ['paleair.travelers.remove', W({ traveler_id: '' })],
    // Ticket corrections and splitting a booking.
    ['paleair.travelers.correct', W({ trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, corrections: { first_name: 'Bob', last_name: 'Smith' } })],
    ['paleair.travelers.correct', W({ trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, corrections: {} })],
    ['paleair.travelers.correct', W({ trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, corrections: { first_name: '' } })],
    ['paleair.travelers.correct', W({ trip_id: live.trip_id, traveler_id: live.travelers[0].traveler_id, corrections: { date_of_birth: '2099-01-01' } })],
    ['paleair.travelers.correct', W({ trip_id: live.trip_id, traveler_id: 'tr-nobody', corrections: { known_traveler_number: 'KT1' } })],
    ['paleair.travelers.correct', W({ trip_id: done.trip_id, traveler_id: done.travelers[0].traveler_id, corrections: { known_traveler_number: 'KT1' } })],
    ['paleair.travelers.correct', W({ trip_id: gone.trip_id, traveler_id: gone.travelers[0].traveler_id, corrections: { known_traveler_number: 'KT1' } })],
    ['paleair.travelers.correct', W({ trip_id: 'trip-missing', traveler_id: live.travelers[0].traveler_id, corrections: { known_traveler_number: 'KT1' } })],
    ['paleair.trips.split', W({ trip_id: pair.trip_id, traveler_ids: pairIds })],
    ['paleair.trips.split', W({ trip_id: pair.trip_id, traveler_ids: [] })],
    ['paleair.trips.split', W({ trip_id: pair.trip_id, traveler_ids: ['tr-nobody'] })],
    ['paleair.trips.split', W({ trip_id: pair.trip_id, traveler_ids: Array(6).fill(pairIds[0]) })],
    ['paleair.trips.split', W({ trip_id: done.trip_id, traveler_ids: [done.travelers[0].traveler_id] })],
    ['paleair.trips.split', W({ trip_id: 'trip-missing', traveler_ids: [pairIds[0]] })],
  ];
  for (const [name, args] of cases) {
    const r = await bridge(name, args);
    const label = name + ' ' + JSON.stringify(args).slice(0, 140);
    if (name === 'paleair.trips.get' && args.trip_id === 't8vv42') { assert.equal(r.status, 'not_found', label + ' (the pages upper-case six-character numbers first)'); continue; }
    assert.ok(!['ok', 'committed'].includes(r.status), label + ' was accepted');
    assert.equal(typeof r.message, 'string', label + ' has a message');
    assert.ok(r.message.length > 3, label + ' has a message');
  }
  // A date outside the schedule is not an error: the page shows "no flights" and the window.
  const empty = await bridge('paleair.flights.search', { origin: 'HBC', destination: 'PNR', depart_date: '2000-01-01' });
  assert.equal(empty.status, 'ok');
  assert.equal(empty.outbound.options.length, 0);
  assert.ok(empty.schedule_window.first_date);
  assert.deepEqual((await bridge('paleair.trips.list')).version, version, 'no rejected input changed PaleAir');
});
