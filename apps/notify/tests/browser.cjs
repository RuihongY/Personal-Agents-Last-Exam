'use strict';
// Clicks through every page and control of Notify's web pages in a real browser, on the dataset
// phone gui-demo.cjs prepares, and reads each result back through the Agent's MCP tools.
//
//   node apps/notify/tests/browser.cjs
//
// Needs the repository's pinned Playwright (npm ci --ignore-scripts at the root).
// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH selects an installed Chrome or Chromium.
// The report and screenshots go to .artifacts/notify/ (or PALE_WEB_REPORT_DIR).
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../../..');
const {start} = require(path.join(root, 'runtime/web/server.cjs'));
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const {prepare, plan} = require('../examples/gui-demo.cjs');

(async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-browser-'));
  const out = path.resolve(process.env.PALE_WEB_REPORT_DIR || path.join(root, '.artifacts/notify'));
  fs.mkdirSync(out, {recursive:true});
  const registry = path.join(root, 'registry.notify.json'), checks = [], report = {passed:false, checks};
  const check = (name, condition = true) => { assert.ok(condition, name); checks.push(name); };
  let host, readOnly, infra, browser;
  try {
    await prepare({run:'browser-test', stateDir, registry});
    host = await start({app:'notify', registry, run:'browser-test', stateDir, profile:'sandbox'});
    infra = new Client('notify', 'infra', 'browser-test', stateDir, 'notify-browser-test', {registry}); await infra.initialize();
    browser = await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
    // The browser sits in another time zone than the phone: every time on the page must still be the phone's.
    const context = await browser.newContext({viewport:{width:375, height:812}, deviceScaleFactor:2, timezoneId:'Asia/Tokyo'});
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    const errors = [], failed = [];
    // While the test itself cuts the connection (section 6b), the failed requests and the browser's own console
    // line about each are the point of the test, not failures of the run. Script errors always count.
    // `losing` is the same for the 400 the test answers in the Host's place when the Host loses the phone's reply.
    let cutting = false, losing = false;
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !(cutting && /ERR_CONNECTION_FAILED/.test(m.text())) && !(losing && /status of 400/.test(m.text()))) errors.push(m.text()); });
    // A request the test's own next navigation cancels (the favicon, when a page is left at once) is not a failure.
    page.on('requestfailed', r => { const why = r.failure()?.errorText || ''; if (why !== 'net::ERR_ABORTED' && !(cutting && why === 'net::ERR_CONNECTION_FAILED')) failed.push(r.url() + ' ' + why); });
    page.on('response', r => { if (r.status() >= 400 && !(losing && r.status() === 400 && r.url().endsWith('/api/call'))) failed.push(r.status() + ' ' + r.url()); });
    const mcp = (name, args = {}) => host.client.call(name, args);
    const reminders = async () => (await mcp('notify.reminder.list')).items;
    // The dataset has earlier reminders with the same titles; the one this week is the newest.
    const byTitle = async title => (await reminders()).filter(r => r.title === title).sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at) || y.id.localeCompare(x.id, 'en', {numeric:true}))[0];
    const heading = name => page.getByRole('heading', {name, exact:true, level:1});
    const shot = name => page.screenshot({path:path.join(out, name + '.png')});
    const version = async () => (await infra.call('env.snapshot')).version;
    const named = (request, name) => request.url().endsWith('/api/call') && request.postDataJSON()?.name === name;

    // 1. The lists screen and every list.
    await page.goto(host.accessUrl);
    await page.getByRole('link', {name:/Today/}).first().waitFor();
    check('The access token is removed from the address after sign-in', !page.url().includes('access='));
    const tile = async name => (await page.locator('.tile', {hasText:name}).locator('.tile-count').textContent());
    const all = await reminders();
    check('Tile counts equal the MCP reminder list', await tile('Scheduled') === String(all.filter(r => r.status === 'scheduled').length) &&
      await tile('All') === String(all.length) && await tile('Cancelled') === String(all.filter(r => r.status === 'cancelled').length));
    check('The phone clock is shown in the phone\'s time zone, not the browser\'s', (await page.locator('.status-time').textContent()) === '8:10 AM');
    await shot('01-lists');
    for (const [name, route] of [['Today', 'today'], ['Scheduled', 'scheduled'], ['All', 'all'], ['Needs Action', 'flagged'], ['Fired', 'fired'], ['Cancelled', 'cancelled'],
      ['At a Set Time', 'timed'], ['Before Calendar Events', 'calendar']]) {
      await page.locator('.home a', {hasText:name}).first().click();
      await heading(name).waitFor();
      assert.equal(new URL(page.url()).pathname, '/list/' + route);
      await page.getByRole('link', {name:'Lists'}).click();
      await page.locator('.tiles').waitFor();
    }
    check('Each of the six tiles and two lists opens its own page and Lists returns');
    await page.goto(host.url + '/list/scheduled'); await heading('Scheduled').waitFor();
    check('Scheduled shows the anchored reminder under Today with its Calendar event',
      (await page.locator('.group', {hasText:'Today'}).first().textContent()).includes('15 min before the 10:00 AM Calendar event'));
    await shot('02-scheduled');
    await page.goto(host.url + '/list/flagged'); await heading('Needs Action').waitFor();
    check('Needs Action lists the upcoming reminders that are flagged, each with its flag', await page.locator('.row').count() === all.filter(r => r.actionable && r.status === 'scheduled').length &&
      await page.locator('.row .row-flag').count() === await page.locator('.row').count());
    await shot('state-needs-action');

    // 2. History pages in steps of 30.
    await page.goto(host.url + '/list/fired'); await heading('Fired').waitFor();
    assert.equal(await page.locator('.row').count(), 30);
    await page.getByRole('link', {name:/Show 30 earlier/}).click();
    await page.waitForFunction(() => document.querySelectorAll('.row').length === 60);
    await page.reload(); await heading('Fired').waitFor();
    check('Show earlier adds 30 rows and a reload keeps them', await page.locator('.row').count() === 60);

    // 3. Search.
    await page.goto(host.url + '/'); await page.locator('.tiles').waitFor();
    await page.getByRole('searchbox', {name:'Search reminders'}).first().fill('rent');
    await page.getByRole('searchbox', {name:'Search reminders'}).first().press('Enter');
    await heading('Search').waitFor();
    const rent = all.filter(r => (r.title + ' ' + r.body).toLowerCase().includes('rent')).length;
    check('Search lists the reminders that mention the word', (await page.locator('.list-count').textContent()).startsWith(rent + ' reminder'));
    await page.goto(host.url + '/search?q=zeppelin'); await page.getByText('No reminder mentions “zeppelin”.').waitFor();
    check('A search with no match says so');

    // 4. New Reminder: what it refuses, then add -> saved -> reload, with one reminder by its ID on the page and over MCP.
    await page.goto(host.url + '/list/scheduled'); await page.getByRole('link', {name:'New Reminder', exact:true}).click();
    await page.getByLabel('Title').waitFor(); await shot('03-new-reminder');
    const add = page.getByRole('button', {name:'Add'});
    const offEmpty = await add.isDisabled(); await page.getByLabel('Title').fill('   ');
    check('Add stays off until the reminder has a title, as in Reminders', offEmpty && await add.isDisabled());
    await page.getByLabel('Title').fill('Renew the library books');
    await page.getByLabel('Notes').fill('Two are due Friday; renew online.');
    await add.click();
    await page.getByText('Choose the date and the time').waitFor();
    await page.getByLabel('Date').fill('2027-01-04'); await page.getByLabel('Time').fill('07:00');
    const before = (await reminders()).length;
    await add.click();
    await page.getByText('The reminder time has already passed.').waitFor();
    check('A time that has passed is refused in words and nothing is created', (await reminders()).length === before);
    await shot('04-refused-past-time');
    await page.getByLabel('Date').fill('2027-01-07'); await page.getByLabel('Time').fill('19:15');
    await page.getByRole('switch', {name:'Needs action'}).check();
    await add.click();
    await heading('Scheduled').waitFor(); await page.getByText('Reminder added').waitFor();
    // Saved: the page is the list, the new reminder is marked and in view, and its row carries its ID.
    const marked = page.locator('.row.added');
    check('After Add the page is the list, with the new reminder marked and in view', new URL(page.url()).pathname === '/list/scheduled' && await marked.count() === 1 &&
      (await marked.locator('.row-title').textContent()) === 'Renew the library books' &&
      await marked.evaluate(node => { const box = node.getBoundingClientRect(); return box.top >= 56 && box.bottom <= innerHeight - 64; }));
    await shot('05-added');
    const address = await marked.getAttribute('href'), madeId = decodeURIComponent(address.split('/').pop());
    const made = (await mcp('notify.reminder.get', {id:madeId})).item;
    check('Add commits notify.reminder.create at the phone\'s wall-clock time', made.title === 'Renew the library books' && made.fire_at === '2027-01-07T19:15:00-08:00' && made.actionable === true &&
      made.body === 'Two are due Friday; renew online.' && made.status === 'scheduled');
    const rowsFor = () => page.locator('.row[href="' + address + '"]').count();
    const copies = async () => (await reminders()).filter(r => r.title === 'Renew the library books' && r.fire_at === made.fire_at);
    check('One reminder was added: one row with its ID on the page, and one more reminder in the MCP list, with that ID',
      await rowsFor() === 1 && (await reminders()).length === before + 1 && (await copies()).length === 1 && (await copies())[0].id === madeId);
    const counted = await page.locator('.list-count').textContent();
    await page.reload(); await heading('Scheduled').waitFor();
    check('After a reload the reminder is listed once under the same ID, and nothing else was added',
      await rowsFor() === 1 && (await page.locator('.list-count').textContent()) === counted && (await reminders()).length === before + 1 && await page.locator('.row.added').count() === 0);
    await page.locator('.row[href="' + address + '"]').scrollIntoViewIfNeeded();
    await shot('06-after-reload');

    // 5. Details and Edit.
    await page.getByRole('link', {name:/Renew the library books/}).click();
    await heading('Renew the library books').waitFor(); await shot('07-details');
    check('Details show the date and time on the phone\'s clock', (await page.locator('.detail-page').textContent()).includes('Thursday, January 7, 2027') &&
      (await page.locator('.detail-page').textContent()).includes('7:15 PM'));
    await page.getByRole('link', {name:'Edit'}).click();
    await page.getByRole('button', {name:'Done'}).click();
    await page.getByText('Nothing was changed.').waitFor(); await shot('08-edit-nothing-changed');
    check('Done without a change says so and sends nothing', (await byTitle('Renew the library books')).history.length === 1);
    await page.getByLabel('Title').fill('Renew the library books online');
    await page.getByRole('button', {name:'Done'}).click();
    await heading('Renew the library books online').waitFor();
    const edited = await byTitle('Renew the library books online');
    check('A title-only edit keeps the exact time', edited.fire_at === made.fire_at && edited.history.at(-1).action === 'updated');
    const lab = await byTitle('Lab meeting');
    await page.goto(host.url + '/reminder/' + lab.id + '/edit'); await page.getByLabel('Notes').fill('Bring the weekly results slide and the lab notebook.');
    await page.getByRole('button', {name:'Done'}).click(); await heading('Lab meeting').waitFor();
    check('A notes-only edit keeps the Calendar event of an anchored reminder', (await byTitle('Lab meeting')).anchor?.minutes_before === 15);
    const dentist = await byTitle('Leave for the dentist');
    await page.goto(host.url + '/reminder/' + dentist.id + '/edit'); await page.getByLabel('Time').fill('14:00');
    await page.getByRole('button', {name:'Done'}).click(); await heading('Leave for the dentist').waitFor();
    const moved = await byTitle('Leave for the dentist');
    check('A new time replaces the Calendar anchor, as the form says', moved.anchor === null && moved.fire_at === '2027-01-07T14:00:00-08:00');

    // 6. Cancel, with the way back.
    await page.goto(host.url + '/reminder/' + edited.id); await heading('Renew the library books online').waitFor();
    await page.getByRole('button', {name:'Cancel Reminder'}).first().click();
    await page.getByRole('button', {name:'Keep Reminder'}).click();
    check('Keep Reminder closes the confirmation and changes nothing', (await byTitle('Renew the library books online')).status === 'scheduled');
    await page.getByRole('button', {name:'Cancel Reminder'}).first().click();
    await shot('09-cancel-confirm');
    await page.locator('dialog').getByRole('button', {name:'Cancel Reminder'}).click();
    await heading('Cancelled').waitFor(); await shot('10-cancelled');
    check('Cancel Reminder commits notify.reminder.cancel and the reminder moves to Cancelled',
      (await byTitle('Renew the library books online')).status === 'cancelled' && await page.getByText('Renew the library books online').isVisible());
    await page.goto(host.url + '/reminder/' + edited.id + '/edit');
    await page.getByText('been cancelled, so it can no longer be changed').waitFor();
    check('A cancelled reminder has no Edit and its edit address explains why');

    // 6b. Add, when the answer or the reading after it is lost. However it goes, one reminder is saved, and the page
    // never returns to a form that offers Add for a reminder that is already saved.
    cutting = true;
    const titled = async title => (await reminders()).filter(r => r.title === title);
    const fillNew = async title => { await page.goto(host.url + '/new-reminder'); await page.getByLabel('Title').fill(title); await page.getByLabel('Date').fill('2027-01-08'); await page.getByLabel('Time').fill('18:30'); };
    // (a) The reminder is saved, and then the phone cannot be read.
    await fillNew('Collect the parcel');
    let savedA = false, cutA = true;
    await page.route('**/api/call', async route => {
      if (named(route.request(), 'notify.reminder.create')) { await route.continue(); savedA = true; return; }
      return savedA && cutA ? route.abort('connectionfailed') : route.continue();
    });
    await add.click();
    await page.getByText('Saved. The phone could not be read again').waitFor();
    const rowA = page.locator('.row', {hasText:'Collect the parcel'});
    check('When the list cannot be read after a save, the page still leaves the form, says the reminder is saved and shows it',
      new URL(page.url()).pathname === '/list/scheduled' && await rowA.count() === 1 && await add.count() === 0 && (await titled('Collect the parcel')).length === 1);
    await shot('16-saved-list-not-read');
    cutA = false;
    await page.getByRole('button', {name:'Refresh'}).click();
    await page.getByText('Saved. The phone could not be read again').waitFor({state:'detached'});
    const [savedOnceA] = await titled('Collect the parcel');
    check('Refresh reads the phone again: the same single reminder, under the ID the MCP list gives it',
      await rowA.count() === 1 && (await rowA.getAttribute('href')) === '/reminder/' + savedOnceA.id && (await titled('Collect the parcel')).length === 1);
    await page.unroute('**/api/call');
    // (b) The reminder is saved, but the answer to Add is lost once.
    await fillNew('Book the car service');
    const sentB = [];
    await page.route('**/api/call', async route => {
      if (!named(route.request(), 'notify.reminder.create')) return route.continue();
      sentB.push(route.request().postDataJSON().arguments.request_id);
      if (sentB.length > 1) return route.continue();
      await route.fetch(); return route.abort('connectionfailed'); // Core has saved it; the page hears nothing
    });
    await add.click();
    await heading('Scheduled').waitFor(); await page.getByText('Reminder added').waitFor();
    check('When the answer to Add is lost, the page sends the same request again by itself and one reminder is saved',
      sentB.length === 2 && sentB[0] === sentB[1] && (await titled('Book the car service')).length === 1 && await page.locator('.row.added').count() === 1);
    await page.unroute('**/api/call');
    // (c) The reminder is saved, and no answer comes for as long as the page tries by itself.
    await fillNew('Return the library card');
    const sentC = []; let cutC = true;
    await page.route('**/api/call', async route => {
      const create = named(route.request(), 'notify.reminder.create');
      if (create) sentC.push(route.request().postDataJSON().arguments.request_id);
      if (!cutC) return route.continue();
      if (create && sentC.length === 1) await route.fetch();
      return route.abort('connectionfailed');
    });
    await add.click();
    await page.getByRole('button', {name:'Try Again'}).waitFor();
    check('With no answer the form does not offer Add again: it says the outcome is not known, locks its fields and offers Try Again',
      await add.count() === 0 && await page.getByLabel('Title').isDisabled() && await page.getByLabel('Date').isDisabled() && await page.getByLabel('Time').isDisabled() &&
      (await page.locator('.form-error').textContent()).includes('it is not known yet whether this reminder was saved') && (await titled('Return the library card')).length === 1);
    await shot('17-no-answer-try-again');
    cutC = false;
    await page.getByRole('button', {name:'Try Again'}).click();
    await heading('Scheduled').waitFor(); await page.getByText('Reminder added').waitFor();
    const [savedOnceC] = await titled('Return the library card');
    check('Try Again is the same request, so there is still one reminder, and the list shows it under its ID',
      new Set(sentC).size === 1 && sentC.length === 4 && (await titled('Return the library card')).length === 1 &&
      (await page.locator('.row.added').getAttribute('href')) === '/reminder/' + savedOnceC.id);
    await shot('18-saved-once');
    await page.unroute('**/api/call');
    await page.reload(); await heading('Scheduled').waitFor();
    check('After a reload each of the three is listed once',
      await rowA.count() === 1 && await page.locator('.row', {hasText:'Book the car service'}).count() === 1 && await page.locator('.row', {hasText:'Return the library card'}).count() === 1);
    // The same reminder typed again, with the clock where it was: Core refuses a record that copies another, and the page says so in words.
    await fillNew('Return the library card');
    await add.click();
    await page.getByText('The phone already has a reminder exactly like this one').waitFor();
    check('A reminder typed a second time, the same in every field, is refused in words and not saved again', (await titled('Return the library card')).length === 1);
    // (d) The Host passes Add on to the phone and then loses the phone's reply. It answers 400, as it does for a
    // refusal, but the reminder may be saved: the form must keep the same request, not offer a fresh Add.
    losing = true;
    await fillNew('Pay the water bill');
    const sentD = []; let cutD = true;
    await page.route('**/api/call', async route => {
      if (!named(route.request(), 'notify.reminder.create')) return route.continue();
      sentD.push(route.request().postDataJSON().arguments.request_id);
      if (!cutD) return route.continue();
      if (sentD.length === 1) await route.fetch(); // the phone has saved it; the Host's answer below is what runtime/web/server.cjs sends when the MCP reply times out
      return route.fulfill({status:400, contentType:'application/json', body:JSON.stringify({error:'MCP request timed out: tools/call'})});
    });
    await add.click();
    await page.getByRole('button', {name:'Try Again'}).waitFor();
    check('When the Host loses the phone\'s reply to Add, the form does not offer Add again: the outcome is not known and it offers Try Again',
      await add.count() === 0 && await page.getByLabel('Title').isDisabled() &&
      (await page.locator('.form-error').textContent()).includes('it is not known yet whether this reminder was saved') && (await titled('Pay the water bill')).length === 1);
    cutD = false;
    await page.getByRole('button', {name:'Try Again'}).click();
    await heading('Scheduled').waitFor(); await page.getByText('Reminder added').waitFor();
    const [savedOnceD] = await titled('Pay the water bill');
    check('Try Again after a lost reply is the same request: one reminder, listed under its ID',
      new Set(sentD).size === 1 && sentD.length === 4 && (await titled('Pay the water bill')).length === 1 &&
      (await page.locator('.row.added').getAttribute('href')) === '/reminder/' + savedOnceD.id);
    await page.unroute('**/api/call');
    // A 400 the Host answers before it passes the call on is still a refusal: nothing reached the phone, and Add is offered again.
    await fillNew('Pay the gas bill');
    await page.route('**/api/call', route => named(route.request(), 'notify.reminder.create') ?
      route.fulfill({status:400, contentType:'application/json', body:JSON.stringify({error:'Invalid business request'})}) : route.continue());
    await add.click();
    await page.getByText('Invalid business request').waitFor();
    check('A request the Host refuses before the phone sees it stays a refusal: Add is offered again and nothing is saved',
      await add.count() === 1 && await page.getByLabel('Title').isEnabled() && await page.getByRole('button', {name:'Try Again'}).count() === 0 && (await titled('Pay the gas bill')).length === 0);
    await page.unroute('**/api/call');
    losing = false;
    // (e) Cancel, after the timer has read the phone again, so the lists the page holds are no longer the ones the
    // confirmation was opened with; then the phone cannot be read. The change must land on what the page draws from.
    await page.goto(host.url + '/reminder/' + savedOnceD.id); await heading('Pay the water bill').waitFor();
    const again = Promise.all(['notify.reminder.list', 'notify.feed.list', 'notify.focus.get'].map(name => page.waitForResponse(r => named(r.request(), name)).then(r => r.finished())));
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); }); await again; await page.waitForTimeout(300);
    let cancelledE = false;
    await page.route('**/api/call', async route => {
      if (named(route.request(), 'notify.reminder.cancel')) { await route.continue(); cancelledE = true; return; }
      return cancelledE ? route.abort('connectionfailed') : route.continue();
    });
    await page.getByRole('button', {name:'Cancel Reminder'}).first().click();
    await page.locator('dialog').getByRole('button', {name:'Cancel Reminder'}).click();
    await heading('Cancelled').waitFor(); await page.getByText('Saved. The phone could not be read again').waitFor();
    check('A cancel saved after the page had read the phone again is shown under Cancelled even when the list cannot be read',
      await page.locator('.row', {hasText:'Pay the water bill'}).count() === 1 && (await titled('Pay the water bill'))[0].status === 'cancelled');
    await page.unroute('**/api/call');
    await page.getByRole('button', {name:'Refresh'}).click();
    await page.getByText('Saved. The phone could not be read again').waitFor({state:'detached'});
    cutting = false;

    // 7. Notification Centre.
    await page.goto(host.url + '/notifications'); await heading('Notification Centre').waitFor();
    const feed = (await mcp('notify.feed.list', {include_dismissed:true})).items, unread = feed.filter(f => !f.read_at && !f.dismissed_at).length;
    check('The unread count equals the MCP feed', (await page.locator('.lock-count').textContent()) === unread + ' unread');
    check('A push that arrived during Sleep is marked as silent', (await page.locator('.notice', {hasText:'Deposit received'}).textContent()).includes('Arrived silently'));
    await shot('11-notification-centre');
    await page.locator('.notice', {hasText:'Your order shipped'}).first().getByRole('button', {name:'Mark as Read'}).click();
    await page.waitForFunction(n => document.querySelector('.lock-count').textContent === n + ' unread', unread - 1); await shot('12-marked-read');
    const shipped = (await mcp('notify.feed.list', {})).items.find(f => f.title === 'Your order shipped');
    check('Mark as Read commits notify.feed.mark_read', shipped.read_at === plan.now);
    await page.reload(); await heading('Notification Centre').waitFor();
    check('It still reads Read after a reload', (await page.locator('.notice', {hasText:'Your order shipped'}).first().textContent()).includes('Read') &&
      await page.locator('.notice', {hasText:'Your order shipped'}).first().getByRole('button').count() === 0);
    await page.getByRole('link', {name:/^Unread/}).click(); await page.waitForURL('**/notifications/unread');
    check('Unread lists only unread notifications', await page.locator('.notice:not(.unread)').count() === 0 && await page.locator('.notice').count() === Math.min(30, unread - 1));
    await page.getByRole('link', {name:/^Cleared/}).click(); await page.waitForURL('**/notifications/cleared');
    check('Cleared lists what the owner cleared', (await page.locator('.notice').first().textContent()).includes('Cleared'));
    await page.getByRole('link', {name:/^All/}).click(); await page.waitForURL('**/notifications');
    await page.locator('.notice', {hasText:'Take the recycling out'}).first().click();
    await heading('Take the recycling out').waitFor(); await shot('13-notification');
    await page.getByRole('link', {name:'Open the reminder'}).click();
    await page.getByText('Show in Notification Centre').waitFor();
    await page.goBack(); await page.getByRole('link', {name:'Open the reminder'}).waitFor();
    await page.goBack(); await heading('Notification Centre').waitFor();
    await page.goForward(); await page.getByRole('link', {name:'Open the reminder'}).waitFor();
    check('A notification opens its details and its reminder; Back and Forward return to each page');
    await page.getByRole('button', {name:'Mark as Read'}).click();
    await page.getByText(/^Jan 4, 8:10 AM$/).waitFor();
    check('Mark as Read also works on the notification\'s own page');

    // 8. The phone changes on its own: Focus, silence, the clock and a reminder that fires.
    await page.goto(host.url + '/focus'); await heading('Focus').waitFor();
    check('Focus lists the windows on the phone\'s clock', (await page.locator('.detail-page').textContent()).includes('Every day, 11:30 PM to 7:30 AM'));
    await infra.call('env.apply_event', {expected_version:await version(), event:{event_id:'browser-silence', at:plan.now, operation:'notify.device.silence', payload:{until:'2027-01-04T10:30:00-08:00'}}});
    await page.getByText('Until Monday, January 4, 10:30 AM').waitFor();
    check('Silence applied by the owner appears without a reload', await page.locator('.status-focus').count() === 1);
    await shot('14-focus-silenced');
    const lab2 = await byTitle('Lab meeting');
    // The reminder fires while its Cancel confirmation is open. The page must not redraw under the confirmation,
    // and must show the fired reminder once the confirmation is closed.
    await page.goto(host.url + '/reminder/' + lab2.id); await heading('Lab meeting').waitFor();
    await page.getByRole('button', {name:'Cancel Reminder'}).first().click();
    assert.equal((await infra.call('env.advance_time', {expected_version:await version(), virtual_now:lab2.fire_at, request_id:'browser-clock'})).status, 'committed');
    assert.equal((await infra.call('env.apply_event', {expected_version:await version(), event:{event_id:'browser-fire', at:lab2.fire_at, operation:'notify.reminder.fire', payload:{reminder_id:lab2.id}}})).status, 'committed');
    await page.waitForTimeout(6000); // one poll passes with the confirmation open
    const open = await page.getByRole('button', {name:'Keep Reminder'}).isVisible();
    await page.getByRole('button', {name:'Keep Reminder'}).click();
    await page.getByRole('button', {name:'Cancel Reminder'}).first().waitFor({state:'detached', timeout:8000});
    check('A change that arrives while a confirmation is open is drawn after it closes', open && (await page.locator('.detail-page').textContent()).includes('Fired silently'));
    await page.goto(host.url + '/notifications'); await page.locator('.notice', {hasText:'Lab meeting'}).first().waitFor(); await shot('15-fired-silently');
    check('A reminder that fires while the phone is silenced until 10:30 arrives silently, at the new clock time',
      (await page.locator('.notice', {hasText:'Lab meeting'}).first().textContent()).includes('Arrived silently') && (await page.locator('.lock-clock').textContent()) === '9:45');
    // The page last read an older version; its next write re-reads once and still commits.
    await page.goto(host.url + '/new-reminder');
    await page.getByLabel('Title').fill('Order the birthday cake'); await page.getByLabel('Date').fill('2027-01-08'); await page.getByLabel('Time').fill('10:00');
    await infra.call('env.apply_event', {expected_version:await version(), event:{event_id:'browser-unsilence', at:lab2.fire_at, operation:'notify.device.silence', payload:{until:null}}});
    await page.getByRole('button', {name:'Add'}).click(); await heading('Scheduled').waitFor();
    check('A write made after the phone changed is sent once more with the new version and commits', Boolean(await byTitle('Order the birthday cake')));

    // A push arrives between the page's three reads: the list of notifications is from before it, the Focus reading
    // from after it. The page must not keep that mixed reading as drawn; it reads again and shows the push.
    await page.goto(host.url + '/notifications'); await heading('Notification Centre').waitFor();
    let armed = true;
    const pushed = {event_id:'browser-mixed-read', at:lab2.fire_at, operation:'notify.receive', payload:{recipient_account_id:plan.account, message:{
      specversion:'1.0', id:'msg-browser-mixed-read', source:'urn:pale:app:order-notifier:account:order-priya', type:'org.pale.notify.push.v1', time:lab2.fire_at,
      datacontenttype:'application/json', dataschema:'urn:pale:push-payload:1',
      data:{channel:'channel.push', recipient:{kind:'app_account_ref', app_id:'notify', id:plan.account},
        source_object:{app_id:'order-notifier', account_id:'order-priya', object_type:'order', object_id:'order-mixed-read'},
        content:{title:'Parcel at the front desk', body:'Pick it up before 6 PM.', actionable:false, deep_link:null}, extensions:[]}}}};
    await page.route('**/api/call', async route => {
      if (!armed || !named(route.request(), 'notify.focus.get')) return route.continue();
      armed = false;
      // Hold this read until the other two have answered, then let the push arrive before it is sent on.
      await Promise.all(['notify.reminder.list', 'notify.feed.list'].map(name => page.waitForResponse(r => named(r.request(), name))));
      assert.equal((await infra.call('env.apply_event', {expected_version:await version(), event:pushed})).status, 'committed');
      return route.continue();
    });
    await page.locator('.notice', {hasText:'Parcel at the front desk'}).first().waitFor({timeout:20000});
    await page.unroute('**/api/call');
    check('A change that lands between the page\'s reads is read again and shown, not kept as drawn', !armed);
    // A reminder's ID may be the word "new": /reminder/new is that reminder's page, and New Reminder has its own address.
    await page.goto(host.url + '/reminder/new'); await page.getByText('This reminder is not on the phone.').first().waitFor();
    await page.goto(host.url + '/new-reminder'); await page.getByText('New Reminder', {exact:true}).filter({visible:true}).first().waitFor();
    check('New Reminder has an address no reminder ID can take', await page.getByLabel('Title').count() === 1);

    // 9. Direct addresses, an unknown address, and the desktop layout.
    for (const [route, text] of [['/', 'My Lists'], ['/list/today', 'Today'], ['/search?q=rent', 'Search'], ['/new-reminder', 'New Reminder'], ['/notifications', 'Notification Centre'],
      ['/notifications/unread', 'Notification Centre'], ['/notifications/cleared', 'Notification Centre'], ['/focus', 'Focus'], ['/nowhere', 'There is no page at this address.']]) {
      await page.goto(host.url + route); await page.getByText(text, {exact:true}).filter({visible:true}).first().waitFor();
    }
    check('Every route opens from its own address, and an unknown address says so');
    // An ID may hold a period. Its address writes it as %2E, which the Web Host serves as a page, not as a file.
    await page.goto(host.url + '/reminder/no%2Esuch'); await page.getByText('This reminder is not on the phone.').first().waitFor();
    const dotted = (await page.request.get(host.url + '/reminder/no.such')).status(); // asked outside the page: a refusal here is expected
    check('An address whose ID holds a period opens the page', page.url().endsWith('/reminder/no%2Esuch') && dotted === 404);
    check('The phone layout never scrolls sideways', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({width:1280, height:800}); await page.goto(host.url + '/list/scheduled'); await heading('Scheduled').waitFor();
    check('On a wide window the lists stay beside the open list', await page.locator('.tiles').isVisible() && await page.locator('.list-page').isVisible());
    await shot('19-desktop');
    await page.getByRole('link', {name:'New Reminder', exact:true}).click(); await page.getByLabel('Title').waitFor();
    check('On a wide window New Reminder is the + in the list\'s bar, and the form opens beside the lists', await page.locator('.tiles').isVisible() && await page.locator('.fab').isHidden());
    await shot('20-desktop-new-reminder');
    check('No script errors and no failed requests during the whole run', errors.length === 0 && failed.length === 0);
    if (errors.length || failed.length) throw Error(JSON.stringify({errors, failed}));

    // 10. The read-only profile: gui-demo.cjs --profile scenario serves the same prepared phone without the controls
    // that change anything.
    const roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-browser-ro-'));
    await prepare({run:'browser-test-ro', stateDir:roDir, registry, profile:'scenario'});
    // The same command on the same run again: the phone is prepared afresh, in either profile, and a change made in
    // between is gone.
    await prepare({run:'browser-test-ro', stateDir:roDir, registry});
    const agentRo = new Client('notify', 'agent', 'browser-test-ro', roDir, 'notify-browser-test-again', {registry}); await agentRo.initialize();
    try {
      const fresh = (await agentRo.call('notify.reminder.list')).items, version = (await agentRo.call('notify.focus.get')).version;
      const extra = await agentRo.call('notify.reminder.create', {title:'Set between two starts', fire_at:'2027-02-01T10:00:00-08:00', expected_version:version, request_id:'between-starts'});
      await prepare({run:'browser-test-ro', stateDir:roDir, registry, profile:'scenario'});
      const last = (await agentRo.call('notify.reminder.list')).items;
      check('gui-demo.cjs can be started again on the same run and prepares the phone afresh', fresh.length === all.length && extra.status === 'committed'
        && last.length === all.length && !last.some(r => r.id === extra.id));
    } finally { await agentRo.close().catch(() => {}); }
    readOnly = await start({app:'notify', registry, run:'browser-test-ro', stateDir:roDir, profile:'scenario'});
    const roList = (await readOnly.client.call('notify.reminder.list')).items, roFocus = await readOnly.client.call('notify.focus.get');
    let refused; try { refused = (await readOnly.client.call('notify.reminder.create', {title:'x', fire_at:'2027-02-01T10:00:00-08:00', expected_version:roFocus.version, request_id:'ro-create'})).status; } catch (e) { refused = e.code || e.message; }
    check('gui-demo.cjs --profile scenario keeps the prepared phone and takes the write tools away',
      roList.length === all.length && roFocus.now === plan.now && /permission_denied|not permitted|unknown tool/i.test(String(refused)));
    const ro = await (await browser.newContext({viewport:{width:375, height:812}})).newPage();
    await ro.goto(readOnly.accessUrl); await ro.locator('.tiles').waitFor();
    await ro.goto(readOnly.url + '/notifications'); await ro.getByRole('heading', {name:'Notification Centre'}).waitFor();
    const noMark = await ro.getByRole('button', {name:'Mark as Read'}).count() === 0;
    await ro.goto(readOnly.url + '/list/scheduled'); await ro.getByRole('heading', {name:'Scheduled', level:1}).waitFor();
    check('The scenario profile shows no New Reminder, Edit, Cancel or Mark as Read', noMark && await ro.getByRole('link', {name:'New Reminder'}).count() === 0
      && await ro.locator('.row').count() > 0);
    report.passed = true;
  } catch (e) { report.error = String(e && e.stack || e); process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    await browser?.close(); await infra?.close().catch(() => {}); await host?.close(); await readOnly?.close();
    console.log(report.passed ? 'Notify browser checks passed: ' + checks.length : 'Notify browser checks FAILED after ' + checks.length + ' checks\n' + report.error);
  }
})();
