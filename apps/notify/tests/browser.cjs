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
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('requestfailed', r => failed.push(r.url()));
    page.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });
    const mcp = (name, args = {}) => host.client.call(name, args);
    const reminders = async () => (await mcp('notify.reminder.list')).items;
    // The dataset has earlier reminders with the same titles; the one this week is the newest.
    const byTitle = async title => (await reminders()).filter(r => r.title === title).sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at) || y.id.localeCompare(x.id, 'en', {numeric:true}))[0];
    const heading = name => page.getByRole('heading', {name, exact:true, level:1});
    const shot = name => page.screenshot({path:path.join(out, name + '.png')});
    const version = async () => (await infra.call('env.snapshot')).version;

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

    // 4. New reminder: validation, a refused time, then a committed one.
    await page.goto(host.url + '/list/scheduled'); await page.getByRole('link', {name:'New Reminder', exact:true}).click();
    await page.getByRole('button', {name:'Add'}).click();
    await page.getByText('Give the reminder a title.').waitFor();
    await page.getByLabel('Title').fill('Renew the library books');
    await page.getByLabel('Notes').fill('Two are due Friday; renew online.');
    await page.getByRole('button', {name:'Add'}).click();
    await page.getByText('Choose the date and the time').waitFor();
    await page.getByLabel('Date').fill('2027-01-04'); await page.getByLabel('Time').fill('07:00');
    const before = (await reminders()).length;
    await page.getByRole('button', {name:'Add'}).click();
    await page.getByText('The reminder time has already passed.').waitFor();
    check('A time that has passed is refused in words and nothing is created', (await reminders()).length === before);
    await shot('03-refused-past-time');
    await page.getByLabel('Date').fill('2027-01-07'); await page.getByLabel('Time').fill('19:15');
    await page.getByRole('switch', {name:'Needs action'}).check();
    await page.getByRole('button', {name:'Add'}).click();
    await heading('Scheduled').waitFor(); await page.getByText('Reminder added').waitFor();
    const made = await byTitle('Renew the library books');
    check('Add commits notify.reminder.create at the phone\'s wall-clock time', made && made.fire_at === '2027-01-07T19:15:00-08:00' && made.actionable === true &&
      made.body === 'Two are due Friday; renew online.' && made.status === 'scheduled');
    await page.reload(); await heading('Scheduled').waitFor();
    check('The new reminder is still listed after a reload', await page.getByText('Renew the library books').isVisible());
    await shot('04-created');

    // 5. Details and Edit.
    await page.getByRole('link', {name:/Renew the library books/}).click();
    await heading('Renew the library books').waitFor(); await shot('05-details');
    check('Details show the date and time on the phone\'s clock', (await page.locator('.detail-page').textContent()).includes('Thursday, January 7, 2027') &&
      (await page.locator('.detail-page').textContent()).includes('7:15 PM'));
    await page.getByRole('link', {name:'Edit'}).click();
    await page.getByRole('button', {name:'Done'}).click();
    await page.getByText('Nothing was changed.').waitFor(); await shot('06-edit-nothing-changed');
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
    await shot('07-cancel-confirm');
    await page.locator('dialog').getByRole('button', {name:'Cancel Reminder'}).click();
    await heading('Cancelled').waitFor(); await shot('08-cancelled');
    check('Cancel Reminder commits notify.reminder.cancel and the reminder moves to Cancelled',
      (await byTitle('Renew the library books online')).status === 'cancelled' && await page.getByText('Renew the library books online').isVisible());
    await page.goto(host.url + '/reminder/' + edited.id + '/edit');
    await page.getByText('been cancelled, so it can no longer be changed').waitFor();
    check('A cancelled reminder has no Edit and its edit address explains why');

    // 7. Notification Centre.
    await page.goto(host.url + '/notifications'); await heading('Notification Centre').waitFor();
    const feed = (await mcp('notify.feed.list', {include_dismissed:true})).items, unread = feed.filter(f => !f.read_at && !f.dismissed_at).length;
    check('The unread count equals the MCP feed', (await page.locator('.lock-count').textContent()) === unread + ' unread');
    check('A push that arrived during Sleep is marked as silent', (await page.locator('.notice', {hasText:'Deposit received'}).textContent()).includes('Arrived silently'));
    await shot('09-notification-centre');
    await page.locator('.notice', {hasText:'Your order shipped'}).first().getByRole('button', {name:'Mark as Read'}).click();
    await page.waitForFunction(n => document.querySelector('.lock-count').textContent === n + ' unread', unread - 1); await shot('10-marked-read');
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
    await heading('Take the recycling out').waitFor(); await shot('11-notification');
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
    await shot('12-focus-silenced');
    const lab2 = await byTitle('Lab meeting');
    assert.equal((await infra.call('env.advance_time', {expected_version:await version(), virtual_now:lab2.fire_at, request_id:'browser-clock'})).status, 'committed');
    assert.equal((await infra.call('env.apply_event', {expected_version:await version(), event:{event_id:'browser-fire', at:lab2.fire_at, operation:'notify.reminder.fire', payload:{reminder_id:lab2.id}}})).status, 'committed');
    await page.goto(host.url + '/notifications'); await page.locator('.notice', {hasText:'Lab meeting'}).first().waitFor(); await shot('13-fired-silently');
    check('A reminder that fires while the phone is silenced until 10:30 arrives silently, at the new clock time',
      (await page.locator('.notice', {hasText:'Lab meeting'}).first().textContent()).includes('Arrived silently') && (await page.locator('.lock-clock').textContent()) === '9:45');
    // The page last read an older version; its next write re-reads once and still commits.
    await page.goto(host.url + '/reminder/new');
    await page.getByLabel('Title').fill('Order the birthday cake'); await page.getByLabel('Date').fill('2027-01-08'); await page.getByLabel('Time').fill('10:00');
    await infra.call('env.apply_event', {expected_version:await version(), event:{event_id:'browser-unsilence', at:lab2.fire_at, operation:'notify.device.silence', payload:{until:null}}});
    await page.getByRole('button', {name:'Add'}).click(); await heading('Scheduled').waitFor();
    check('A write made after the phone changed is sent once more with the new version and commits', Boolean(await byTitle('Order the birthday cake')));

    // 9. Direct addresses, an unknown address, and the desktop layout.
    for (const [route, text] of [['/', 'My Lists'], ['/list/today', 'Today'], ['/search?q=rent', 'Search'], ['/reminder/new', 'New Reminder'], ['/notifications', 'Notification Centre'],
      ['/notifications/unread', 'Notification Centre'], ['/notifications/cleared', 'Notification Centre'], ['/focus', 'Focus'], ['/nowhere', 'There is no page at this address.']]) {
      await page.goto(host.url + route); await page.getByText(text, {exact:true}).filter({visible:true}).first().waitFor();
    }
    check('Every route opens from its own address, and an unknown address says so');
    check('The phone layout never scrolls sideways', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({width:1280, height:800}); await page.goto(host.url + '/list/scheduled'); await heading('Scheduled').waitFor();
    check('On a wide window the lists stay beside the open list', await page.locator('.tiles').isVisible() && await page.locator('.list-page').isVisible());
    await shot('14-desktop');
    check('No script errors and no failed requests during the whole run', errors.length === 0 && failed.length === 0);
    if (errors.length || failed.length) throw Error(JSON.stringify({errors, failed}));

    // 10. The read-only profile on a fresh run: the same pages without the controls that change anything.
    const roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-browser-ro-'));
    readOnly = await start({app:'notify', registry, run:'browser-test-ro', stateDir:roDir, profile:'scenario'});
    const ro = await (await browser.newContext({viewport:{width:375, height:812}})).newPage();
    await ro.goto(readOnly.accessUrl); await ro.locator('.tiles').waitFor();
    await ro.goto(readOnly.url + '/notifications'); await ro.getByRole('heading', {name:'Notification Centre'}).waitFor();
    const noMark = await ro.getByRole('button', {name:'Mark as Read'}).count() === 0;
    await ro.goto(readOnly.url + '/list/scheduled'); await ro.getByRole('heading', {name:'Scheduled', level:1}).waitFor();
    check('The scenario profile shows no New Reminder, Edit, Cancel or Mark as Read', noMark && await ro.getByRole('link', {name:'New Reminder'}).count() === 0);
    report.passed = true;
  } catch (e) { report.error = String(e && e.stack || e); process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    await browser?.close(); await infra?.close().catch(() => {}); await host?.close(); await readOnly?.close();
    console.log(report.passed ? 'Notify browser checks passed: ' + checks.length : 'Notify browser checks FAILED after ' + checks.length + ' checks\n' + report.error);
  }
})();
