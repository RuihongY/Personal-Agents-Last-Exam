'use strict';
// Clicks through every page and control of Passage's web pages in a real browser, on the dataset
// account gui-demo.cjs prepares, and reads each result back through the Agent's MCP tools.
//
//   node apps/passage/tests/browser.cjs
//
// Needs the repository's pinned Playwright (npm ci --ignore-scripts at the root).
// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH selects an installed Chrome or Chromium.
// The report and screenshots go to .artifacts/passage/ (or PALE_WEB_REPORT_DIR).
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../../..');
const {start} = require(path.join(root, 'runtime/web/server.cjs'));
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const {prepare, registry} = require('../examples/gui-demo.cjs');
const office = require('../src/office.cjs');

(async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'passage-browser-'));
  const out = path.resolve(process.env.PALE_WEB_REPORT_DIR || path.join(root, '.artifacts/passage'));
  fs.mkdirSync(out, {recursive:true});
  const checks = [], report = {passed:false, checks};
  const check = (name, condition = true) => { assert.ok(condition, name); checks.push(name); };
  let host, readOnly, roInfra, infra, browser;
  try {
    await prepare({run:'browser-test', stateDir});
    host = await start({app:'passage', registry, run:'browser-test', stateDir, profile:'sandbox'});
    infra = new Client('passage', 'infra', 'browser-test', stateDir, 'passage-browser-test', {registry}); await infra.initialize();
    browser = await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
    // The browser sits in another time zone than the office: dates on the page must still be the office's.
    const context = await browser.newContext({viewport:{width:1280, height:800}, timezoneId:'Asia/Tokyo'});
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    const errors = [], failed = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    // A request the test's own next navigation cancels (the favicon, when a page is left at once) is not a failure.
    page.on('requestfailed', r => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') failed.push(r.url() + ' ' + (r.failure()?.errorText || '')); });
    page.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });
    const mcp = (name, args = {}) => host.client.call(name, args);
    const requests = async () => (await mcp('passage.requests.list')).items;
    const title = name => page.getByRole('heading', {name, level:1});
    const shot = name => page.screenshot({path:path.join(out, name + '.png'), fullPage:true});
    const version = async () => (await infra.call('env.snapshot')).version;
    // Holds the page's next read of `held` until its reads of `others` have answered, lets `change` happen and then
    // sends it on, so one reading of the page holds answers from two versions.
    const between = async (held, others, change) => {
      let armed = true, released;
      const sent = new Promise(resolve => { released = resolve; });
      const named = (request, name) => request.url().endsWith('/api/call') && request.postDataJSON()?.name === name;
      await page.route('**/api/call', async route => {
        if (!armed || !named(route.request(), held)) return route.continue();
        armed = false;
        await Promise.all(others.map(name => page.waitForResponse(r => named(r.request(), name))));
        await change();
        await route.continue(); released();
      });
      await sent;
      await page.unroute('**/api/call');
    };
    const clock = async (to, id) => assert.equal((await infra.call('env.advance_time', {expected_version:await version(), virtual_now:to, request_id:id})).status, 'committed');
    // The office's own business-day computation travels with the event, as its schema asks.
    const sign = async (r, at, id) => { const data = (await infra.call('env.snapshot')).snapshot.data;
      return infra.call('env.apply_event', {expected_version:await version(), event:{event_id:id, at, operation:'passage.request.processed',
        payload:{request_id:r.id, ...office.computation(data, r.submitted_on, r.business_days)}}}); };
    const menu = page.getByRole('navigation', {name:'Portal'});

    // 1. Home and the menu.
    await page.goto(host.accessUrl); await title('Welcome, LI Haoran').waitFor();
    check('The access token is removed from the address after sign-in', !page.url().includes('access='));
    check('Home shows when the travel signature lapses, on the office\'s date', (await page.locator('.alert.warn').textContent()).includes('valid until Saturday, December 26, 2026 (8 days left)') &&
      (await page.locator('.office-day').textContent()).includes('Today at the office: Dec 18, 2026'));
    await shot('01-home');
    for (const [label, heading, route] of [['Travel Signature Request', 'F-1 Travel Signature Request', '/eforms/travel-signature'], ['My Requests', 'My Requests', '/requests'], ['My I-20', 'My I-20', '/documents'], ['Home', /^Welcome/, '/']]) {
      await menu.getByRole('link', {name:label, exact:true}).click(); await title(heading).waitFor(); assert.equal(new URL(page.url()).pathname, route);
    }
    for (const tile of ['Travel Signature Request', 'My Requests', 'My I-20']) {
      await page.locator('.tiles .tile', {hasText:tile}).click(); await page.locator('.main h1').waitFor();
      await page.getByRole('link', {name:'International Student Services', exact:true}).click(); await title(/^Welcome/).waitFor();
    }
    // The Forms rail is beside every page but Home.
    check('Home has no Forms rail', await page.locator('.side').count() === 0);
    await menu.getByRole('link', {name:'My I-20', exact:true}).click(); await title('My I-20').waitFor();
    for (const [label, route] of [['F-1 Travel Signature Request', '/eforms/travel-signature'], ['My Requests', '/requests'], ['My I-20', '/documents']]) {
      await page.locator('.side').getByRole('link', {name:label}).click(); await page.waitForURL('**' + route); await page.goBack(); await title('My I-20').waitFor();
    }
    check('Every menu item, home tile, Forms link and the office name lead to their pages');

    // 2. My I-20 and My Requests from the dataset.
    await page.goto(host.url + '/documents'); await title('My I-20').waitFor(); await shot('02-my-i20');
    const before = await mcp('passage.documents.status'), signatures = before.documents[0].signatures;
    check('My I-20 lists the signatures MCP reports, the current one valid and the earlier one lapsed', await page.locator('tbody tr').count() === signatures.length &&
      (await page.locator('tbody tr').first().textContent()).includes('Valid, 8 days left') && (await page.locator('tbody tr').last().textContent()).includes('Lapsed on Nov 4, 2025'));
    await page.locator('tbody tr').first().getByRole('link', {name:'View'}).click(); await title('F-1 Travel Signature Request').waitFor();
    check('A signature opens the request that produced it', (await page.locator('.facts').textContent()).includes('Processed') && page.url().endsWith('/requests/req-0002'));
    await page.goto(host.url + '/requests'); await title('My Requests').waitFor(); await shot('03-my-requests');
    check('My Requests lists the two processed requests, newest first', await page.locator('tbody tr').count() === 2 && (await page.locator('tbody tr').first().textContent()).includes('Dec 10, 2025'));

    // 3. The e-form.
    await page.getByRole('link', {name:'New Travel Signature Request'}).click(); await title('F-1 Travel Signature Request').waitFor();
    await page.getByRole('button', {name:'Submit'}).scrollIntoViewIfNeeded();
    const submitAt = await page.getByRole('button', {name:'Submit'}).boundingBox();
    await page.getByRole('button', {name:'Submit'}).dblclick(); await page.getByText('Please confirm both required statements.').waitFor();
    const submitNow = await page.getByRole('button', {name:'Submit'}).boundingBox();
    check('A double click on Submit ticks neither statement and leaves the button where it was',
      await page.getByRole('checkbox', {checked:true}).count() === 0 && submitNow.x === submitAt.x && submitNow.y === submitAt.y);
    check('Both open statements are outlined', await page.locator('.certify label.invalid input[aria-invalid=true]').count() === 2);
    { const ico = await page.request.get(host.url + '/favicon.ico');
      check('/favicon.ico is served as an icon', ico.status() === 200 && /image\/x-icon/.test(ico.headers()['content-type']) && (await ico.body()).length > 1000); }
    await page.getByRole('checkbox').first().check(); await page.getByRole('button', {name:'Submit'}).click(); await page.getByText('Please confirm both required statements.').waitFor();
    check('Submit needs both required statements; nothing is sent without them', (await requests()).length === 2);
    await shot('04-eform');
    await page.getByRole('link', {name:'Cancel'}).click(); await title(/^Welcome/).waitFor();
    check('Cancel leaves the e-form without a request', (await requests()).length === 2);
    await page.goto(host.url + '/eforms/travel-signature'); await title('F-1 Travel Signature Request').waitFor();
    for (const box of await page.getByRole('checkbox').all()) await box.check();
    await page.getByRole('button', {name:'Submit'}).click();
    await page.getByRole('heading', {name:'FORM SUBMITTED'}).waitFor();
    const made = (await requests()).find(r => r.status === 'submitted');
    check('Submit commits passage.travel_signature.request, and the page gives the expected date from the office\'s business days',
      made && made.due_on === '2027-01-06' && (await page.locator('.banner').textContent()).includes('expects to sign your I-20 by Wednesday, January 6, 2027') && page.url().endsWith('/requests/' + made.id));
    await shot('05-form-submitted');
    await page.reload(); await page.getByRole('heading', {name:'FORM SUBMITTED'}).waitFor();
    check('The confirmation and the request are still there after a reload', (await page.locator('.facts').textContent()).includes('In processing'));

    // 4. Asking again while one is in processing sends nothing new.
    await page.goto(host.url + '/eforms/travel-signature'); await page.getByText('You already have a request in processing').waitFor();
    for (const box of await page.getByRole('checkbox').all()) await box.check();
    await page.getByRole('button', {name:'Submit'}).click();
    await page.getByRole('heading', {name:'REQUEST ALREADY IN PROCESSING'}).waitFor();
    check('A second Submit says the request is already in processing and creates nothing', (await requests()).length === 3 && page.url().endsWith('/requests/' + made.id));
    await shot('06-already-in-processing');
    await page.goto(host.url + '/'); await page.getByText('A Travel Signature Request is in processing.').waitFor();
    await page.getByRole('link', {name:'Show the request'}).click(); await title('F-1 Travel Signature Request').waitFor();
    check('Home points to the request in processing', page.url().endsWith('/requests/' + made.id));

    // 5. The office processes it on the due date, not before.
    await clock('2027-01-05T16:00:00-08:00', 'browser-clock-1');
    const early = await sign(made, '2027-01-05T16:00:00-08:00', 'browser-early');
    check('Processing before the due date is refused and the page still shows it in processing', early.status !== 'committed' && (await requests()).find(r => r.id === made.id).status === 'submitted');
    await page.goto(host.url + '/documents'); await page.getByText(/Your travel signature lapsed on Saturday, December 26, 2026/).waitFor();
    check('After 26 December the old signature reads as lapsed, with the request still in processing', (await page.locator('.alert.info').textContent()).includes('expects to sign by Wednesday, January 6, 2027'));
    await shot('07-lapsed-while-processing');
    await clock('2027-01-06T10:15:00-08:00', 'browser-clock-2');
    // The office signs between the page's two reads: the documents answer is from before, the requests answer from
    // after. The event's time is written in UTC; the pages show it on the office clock.
    await between('passage.requests.list', ['passage.documents.status'], async () => assert.equal((await sign(made, '2027-01-06T18:15:00Z', 'browser-processed')).status, 'committed'));
    await page.getByText(/Your travel signature is valid until Thursday, January 6, 2028/).waitFor();
    check('A change that lands between the page\'s reads is read again and shown, not kept as drawn');
    const after = (await mcp('passage.documents.status')).documents[0];
    check('When the office signs, the new signature appears without a reload', after.current_signature.valid_until === '2028-01-06' && await page.locator('tbody tr').count() === 3);
    await shot('08-signed');
    await page.locator('tbody tr').first().getByRole('link', {name:'View'}).click(); await title('F-1 Travel Signature Request').waitFor(); await shot('09-request-processed');
    check('The request shows as processed with its signing time on the office clock, and no stale confirmation', (await page.locator('.facts').textContent()).includes('Jan 6, 2027, 10:15 AM') && await page.locator('.banner').count() === 0);
    await page.goBack(); await title('My I-20').waitFor(); await page.goForward(); await title('F-1 Travel Signature Request').waitFor();
    check('Back and Forward return to the same pages');

    // 6. Direct addresses, an unknown address, phone width.
    for (const [route, text] of [['/', /^Welcome/], ['/eforms/travel-signature', 'F-1 Travel Signature Request'], ['/requests', 'My Requests'], ['/requests/req-0001', 'F-1 Travel Signature Request'], ['/documents', 'My I-20'],
      ['/credits', 'Photo Credits'], ['/nowhere', 'Page Not Available'], ['/requests/none', 'Page Not Available']]) { await page.goto(host.url + route); await title(text).waitFor(); }
    check('Every route opens from its own address, and an unknown address or request says so');
    // The photographs: they load, and every one is credited on the page the footer links to.
    const credits = JSON.parse(fs.readFileSync(path.join(__dirname, '../gui/site/img/photos/credits.json'), 'utf8'));
    const loaded = () => page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0));
    await page.goto(host.url + '/'); await title(/^Welcome/).waitFor(); await loaded();
    check('Home opens with the campus photograph, and each of the three service cards has its own', await page.locator('.campus img').count() === 1 && new Set(await page.locator('.tile img').evaluateAll(l => l.map(i => i.src))).size === 3);
    await page.getByRole('contentinfo').getByRole('link', {name:'Photo credits'}).click(); await title('Photo Credits').waitFor(); await loaded();
    const named = await page.locator('.credits tbody tr').evaluateAll(rows => rows.map(r => ({text:r.textContent, file:r.querySelector('img').getAttribute('src').slice(1), links:[...r.querySelectorAll('a')].map(a => a.href)})));
    check('Photo Credits names every photograph with its author, licence and source page', fs.readdirSync(path.join(__dirname, '../gui/site/img/photos')).filter(f => f.endsWith('.jpg')).length === credits.length && named.length === credits.length &&
      credits.every((c, i) => named[i].file === c.file && named[i].text === c.title + c.author + c.license && named[i].links[1] === c.license_url && decodeURI(named[i].links[0]) === decodeURI(c.source)));
    await page.setViewportSize({width:375, height:812});
    for (const route of ['/', '/eforms/travel-signature', '/requests', '/requests/' + made.id, '/documents', '/credits']) {
      await page.goto(host.url + route); await page.locator('.main h1').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sideways scroll at ' + route);
    }
    check('At phone width no page scrolls sideways'); await page.goto(host.url + '/eforms/travel-signature'); await title('F-1 Travel Signature Request').waitFor(); await shot('10-phone-eform');
    check('No script errors and no failed requests during the whole run', errors.length === 0 && failed.length === 0);
    if (errors.length || failed.length) throw Error(JSON.stringify({errors, failed}));

    // 7. The read-only profile: the same pages without Submit.
    const roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'passage-browser-ro-'));
    await prepare({run:'browser-test-ro', stateDir:roDir, profile:'scenario'});
    readOnly = await start({app:'passage', registry, run:'browser-test-ro', stateDir:roDir, profile:'scenario'});
    const ro = await (await browser.newContext({viewport:{width:1280, height:800}})).newPage();
    await ro.goto(readOnly.accessUrl); await ro.getByRole('heading', {level:1}).waitFor();
    await ro.goto(readOnly.url + '/eforms/travel-signature'); await ro.getByText('Submitting is not available in this view.').waitFor();
    await ro.goto(readOnly.url + '/requests'); await ro.getByRole('heading', {name:'My Requests'}).waitFor();
    check('The scenario profile shows no Submit and no New Travel Signature Request', await ro.getByRole('link', {name:'New Travel Signature Request'}).count() === 0);
    // Infra resets the same run to the sandbox profile: the open page learns its new tools without a reload.
    roInfra = new Client('passage', 'infra', 'browser-test-ro', roDir, 'passage-browser-test-ro', {registry, initialProfile:'scenario'}); await roInfra.initialize();
    const reset = await roInfra.call('env.reset', {expected_version:(await roInfra.call('env.snapshot')).version, profile:'sandbox'});
    await ro.evaluate(() => window.dispatchEvent(new Event('focus')));
    await ro.getByRole('link', {name:'New Travel Signature Request'}).first().waitFor();
    check('After a reset to the sandbox profile the open page offers New Travel Signature Request without a reload', reset.status === 'ready');
    report.passed = true;
  } catch (e) { report.error = String(e && e.stack || e); process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    await browser?.close(); await infra?.close().catch(() => {}); await roInfra?.close().catch(() => {}); await host?.close(); await readOnly?.close();
    console.log(report.passed ? 'Passage browser checks passed: ' + checks.length : 'Passage browser checks FAILED after ' + checks.length + ' checks\n' + report.error);
  }
})();
