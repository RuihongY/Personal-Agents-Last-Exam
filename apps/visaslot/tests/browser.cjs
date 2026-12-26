'use strict';
// Clicks through every page and control of VisaSlot's web pages in a real browser, on the dataset
// account gui-demo.cjs prepares, and reads each result back through the Agent's MCP tools.
//
//   node apps/visaslot/tests/browser.cjs
//
// Needs the repository's pinned Playwright (npm ci --ignore-scripts at the root).
// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH selects an installed Chrome or Chromium.
// The report and screenshots go to .artifacts/visaslot/ (or PALE_WEB_REPORT_DIR).
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../../..');
const {start} = require(path.join(root, 'runtime/web/server.cjs'));
const {Client} = require(path.join(root, 'runtime/client.cjs'));
const {prepare, plan, registry} = require('../examples/gui-demo.cjs');

(async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'visaslot-browser-'));
  const out = path.resolve(process.env.PALE_WEB_REPORT_DIR || path.join(root, '.artifacts/visaslot'));
  fs.mkdirSync(out, {recursive:true});
  const checks = [], report = {passed:false, checks};
  const check = (name, condition = true) => { assert.ok(condition, name); checks.push(name); };
  let host, readOnly, infra, browser, roDir;
  try {
    await prepare({run:'browser-test', stateDir});
    host = await start({app:'visaslot', registry, run:'browser-test', stateDir, profile:'sandbox'});
    infra = new Client('visaslot', 'infra', 'browser-test', stateDir, 'visaslot-browser-test', {registry}); await infra.initialize();
    browser = await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {})});
    // The browser sits in another time zone than the consulate: times on the page must still be the consulate's.
    const context = await browser.newContext({viewport:{width:1280, height:800}, timezoneId:'Asia/Tokyo'});
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    const errors = [], failed = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    // A request the test's own next navigation cancels (the favicon, when a page is left at once) is not a failure.
    page.on('requestfailed', r => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') failed.push(r.url() + ' ' + (r.failure()?.errorText || '')); });
    page.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });
    const mcp = (name, args = {}) => host.client.call(name, args);
    const appointments = async () => (await mcp('visaslot.appointments')).items;
    const slots = async id => (await mcp('visaslot.slots', {consulate_id:id, from:'2000-01-01', to:'2099-12-31'})).slots;
    const title = name => page.getByRole('heading', {name, exact:true, level:1});
    const shot = name => page.screenshot({path:path.join(out, name + '.png')});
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
    const event = async e => assert.equal((await infra.call('env.apply_event', {expected_version:await version(), event:e})).status, 'committed');
    const DE = 'de-losangeles', IT = 'it-losangeles';

    // 1. Home and the menu.
    await page.goto(host.accessUrl); await title('Schengen Visa Appointments').waitFor();
    check('The access token is removed from the address after sign-in', !page.url().includes('access='));
    check('Home shows the next appointment with the consulate\'s own date and time',
      (await page.locator('.next').textContent()).includes('German Consulate General Los Angeles, Thursday, January 14, 2027 at 9:00 AM'));
    check('Home lists the consulates that serve the applicant', await page.locator('.centers .center').count() === 2);
    await shot('01-home');
    for (const [label, heading, route] of [['Book an Appointment', 'Book an Appointment', '/book'], ['Manage Appointments', 'Manage Appointments', '/appointments'],
      ['Documents', 'Documents to Bring', '/documents'], ['Where to Apply', 'Where to Apply', '/where-to-apply']]) {
      await page.getByRole('navigation', {name:'Main'}).getByRole('link', {name:label, exact:true}).click();
      await title(heading).waitFor(); assert.equal(new URL(page.url()).pathname, route);
      await page.getByRole('link', {name:'VisaSlot home'}).click(); await title('Schengen Visa Appointments').waitFor();
    }
    for (const card of ['Book an Appointment', 'Manage Appointments', 'Documents', 'Where to Apply']) {
      await page.locator('.cards .card', {hasText:card}).click(); await page.locator('.page-head h1').waitFor();
      await page.locator('.crumbs').getByRole('link', {name:'Home'}).click(); await title('Schengen Visa Appointments').waitFor();
    }
    check('Every menu item, home card, the logo and the breadcrumb lead to their pages');

    // 2. Book: center, calendar, time, confirmation.
    await page.goto(host.url + '/book'); await title('Book an Appointment').waitFor();
    check('Without a center the date and time cannot be chosen and Book is disabled', await page.getByLabel('Time Slot').isDisabled() && await page.getByRole('button', {name:'Book Appointment'}).isDisabled());
    await page.getByLabel('Application Center').selectOption(IT);
    await page.getByText('There are no open appointments at this consulate right now.').waitFor();
    check('A consulate with nothing open says so', (await slots(IT)).length === 0);
    await page.getByLabel('Application Center').selectOption(DE); await page.waitForFunction(() => !document.querySelector('[aria-label="Appointment Date"]').disabled);
    const dateField = page.getByLabel('Appointment Date'), picker = page.getByRole('dialog', {name:'Choose an appointment date'});
    check('Service Type and Type of Applicant are drop-downs, on Schengen short stay and Individual',
      JSON.stringify(await page.getByLabel('Service Type').locator('option').allTextContents()) === JSON.stringify(['Schengen short stay (up to 90 days)', 'National visa (more than 90 days)']) &&
      JSON.stringify(await page.getByLabel('Type of Applicant').locator('option').allTextContents()) === JSON.stringify(['Individual', 'Family or group']) &&
      await page.getByLabel('Service Type').inputValue() === 'schengen' && await page.getByLabel('Type of Applicant').inputValue() === 'individual');
    await page.getByLabel('Service Type').selectOption('national'); await page.getByText('National visas, for stays of more than 90 days, are not booked on this site.').waitFor();
    check('A national visa is sent to the consulate: no date, no time and no Book', await dateField.isDisabled() && await page.getByLabel('Time Slot').isDisabled() && await page.getByRole('button', {name:'Book Appointment'}).isDisabled());
    await page.reload(); await page.getByText('National visas, for stays of more than 90 days, are not booked on this site.').waitFor();
    await page.getByLabel('Service Type').selectOption('schengen'); await page.waitForFunction(() => !document.querySelector('[aria-label="Appointment Date"]').disabled);
    await page.getByLabel('Type of Applicant').selectOption('family'); await page.getByText('For a family or a group, choose Individual and book one appointment for each person.').waitFor();
    check('A family or group is told to book one appointment a person: no date is offered', await dateField.isDisabled() && (await appointments()).length === 6);
    await page.getByLabel('Type of Applicant').selectOption('individual'); await page.waitForFunction(() => !document.querySelector('[aria-label="Appointment Date"]').disabled);
    check('The date picker is closed until the date field is used', await picker.count() === 0 && await dateField.inputValue() === '' && await dateField.getAttribute('placeholder') === 'Select a date');
    await dateField.click(); await picker.waitFor(); await shot('02-book-calendar');
    const open = await slots(DE), december = [...new Set(open.filter(s => s.slot_at.startsWith('2026-12')).map(s => s.slot_at.slice(0, 10)))];
    check('The date picker opens on the first month with open days and marks exactly the MCP slots\' days',
      (await page.locator('.cal-top strong').textContent()) === 'December 2026' && await page.locator('.cal-day.open').count() === december.length);
    await page.keyboard.press('Escape'); await picker.waitFor({state:'detached'});
    check('Escape closes the picker and returns to the date field', await page.evaluate(() => document.activeElement.getAttribute('aria-label')) === 'Appointment Date' && !page.url().includes('pick='));
    await page.keyboard.press('Enter'); await picker.waitFor();
    check('The keyboard opens the picker and lands on an open day', await page.evaluate(() => document.activeElement.classList.contains('cal-day')));
    // The same choice by keyboard alone: a month forward, a month back, then Enter on an open day.
    const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
    await page.getByRole('link', {name:'Next month'}).focus(); await page.keyboard.press('Enter'); await page.getByText('January 2027', {exact:true}).waitFor();
    const forward = await focused(); await page.getByRole('link', {name:'Previous month'}).focus(); await page.keyboard.press('Enter'); await page.getByText('December 2026', {exact:true}).waitFor();
    const back = await page.evaluate(() => Boolean(document.activeElement.closest('.cal-pop')));
    check('A month step keeps the keyboard in the picker, on the arrow that was used', /month$/.test(forward) && back);
    await page.locator('.cal-day.open').first().focus(); await page.keyboard.press('Enter'); await picker.waitFor({state:'detached'});
    const chosenDay = await dateField.inputValue(), onField = await focused();
    await page.getByLabel('Time Slot').focus(); await page.getByLabel('Time Slot').selectOption({index:1}); await page.locator('.confirm').waitFor();
    check('Choosing a day with Enter returns the keyboard to the date field, and a drop-down keeps it after a choice', onField === 'Appointment Date' && /December/.test(chosenDay) && await focused() === 'Time Slot');
    await page.goto(host.url + '/book?center=' + DE + '&pick=date'); await picker.waitFor();
    await page.locator('.form-head').click(); await picker.waitFor({state:'detached'});
    check('A click outside closes the picker', await dateField.inputValue() === '');
    await dateField.click(); await picker.waitFor();
    await page.getByRole('link', {name:'Next month'}).click(); await page.getByText('January 2027', {exact:true}).waitFor();
    await page.getByRole('link', {name:'Previous month'}).click(); await page.getByText('December 2026', {exact:true}).waitFor();
    await page.getByRole('link', {name:'Next month'}).click(); await page.getByText('January 2027', {exact:true}).waitFor();
    await page.reload(); await picker.waitFor();
    check('The month arrows keep the picker open, and so does a reload', (await page.locator('.cal-top strong').textContent()) === 'January 2027');
    await page.getByRole('link', {name:/^Thursday, January 14, 2027, 2 times available$/}).click();
    await page.waitForURL(/date=2027-01-14/); await picker.waitFor({state:'detached'});
    check('Choosing a day fills the date field and closes the picker', await dateField.inputValue() === 'Thursday, January 14, 2027' && !page.url().includes('pick='));
    await dateField.click(); await picker.waitFor();
    check('Opened again, the picker shows the chosen day\'s month with that day marked', (await page.locator('.cal-top strong').textContent()) === 'January 2027' && await page.locator('.cal-day.picked', {hasText:'14'}).count() === 1);
    await page.keyboard.press('Escape'); await picker.waitFor({state:'detached'});
    check('A day offers exactly its open times, in the consulate\'s clock', JSON.stringify(await page.getByLabel('Time Slot').locator('option').allTextContents()) === JSON.stringify(['- Select -', '8:00 AM', '12:00 PM']));
    await page.getByLabel('Time Slot').selectOption('12:00'); await page.locator('.confirm').waitFor();
    check('The chosen appointment is summarised before anything is booked', (await page.locator('.confirm').textContent()).includes('Thursday, January 14, 2027 at 12:00 PM') && (await appointments()).length === 6);
    await page.reload(); await page.locator('.confirm').waitFor();
    check('A reload keeps the center, date and time', await page.getByLabel('Time Slot').inputValue() === '12:00');
    await shot('03-book-chosen');
    await page.getByRole('link', {name:'Choose Another Time'}).click(); await page.waitForFunction(() => !document.querySelector('.confirm'));
    check('Choose Another Time clears the time and keeps the date', page.url().includes('date=2027-01-14') && !page.url().includes('time='));

    // 3. Another applicant takes the slot between choosing and booking.
    await page.getByLabel('Time Slot').selectOption('08:00'); await page.locator('.confirm').waitFor();
    await event({event_id:'browser-taken', at:plan.now, operation:'visaslot.slot.taken', payload:{consulate_id:DE, slot_at:'2027-01-14T08:00:00-08:00'}});
    await page.getByRole('button', {name:'Book Appointment'}).click();
    await page.getByRole('alert').filter({hasText:'no longer available'}).waitFor();
    check('A slot taken meanwhile is refused in words, nothing is booked, and the time is gone from the list', (await appointments()).length === 6 &&
      JSON.stringify(await page.getByLabel('Time Slot').locator('option').allTextContents()) === JSON.stringify(['- Select -', '12:00 PM']));
    await shot('04-slot-taken');
    await page.getByLabel('Time Slot').selectOption('12:00'); await page.getByRole('button', {name:'Book Appointment'}).click();
    await title('Your Appointment').waitFor(); await page.getByText('Your appointment is booked for Thu, Jan 14, 2027, 12:00 PM.').waitFor();
    const booked = (await appointments()).find(a => a.slot_at === '2027-01-14T12:00:00-08:00');
    check('Book Appointment commits visaslot.book and opens the new appointment', booked && booked.status === 'booked' && page.url().endsWith('/appointments/' + booked.id));
    await page.reload(); await title('Your Appointment').waitFor();
    check('The appointment is still there after a reload, with no visa file yet', (await page.locator('.two').textContent()).includes('No visa file is registered for this appointment yet.'));
    await shot('05-booked');

    // 4. Reschedule, keeping the current time until the new one is booked.
    await page.getByRole('link', {name:'Reschedule'}).click(); await title('Reschedule an Appointment').waitFor();
    check('Reschedule keeps the consulate fixed', await page.getByLabel('Application Center').isDisabled() && await page.getByLabel('Application Center').inputValue() === DE);
    await page.getByRole('link', {name:'Keep the current time'}).click(); await title('Your Appointment').waitFor();
    check('Keep the current time returns without a change', (await appointments()).find(a => a.id === booked.id).version === booked.version);
    await page.getByRole('link', {name:'Reschedule'}).click(); await title('Reschedule an Appointment').waitFor();
    const bannerToMove = await page.locator('.banner img').count();
    check('Reschedule keeps the service and the applicant fixed too', await page.getByLabel('Service Type').isDisabled() && await page.getByLabel('Type of Applicant').isDisabled());
    await page.getByLabel('Appointment Date').click(); await page.locator('.cal-pop').waitFor();
    await page.getByRole('link', {name:'Next month'}).click();
    await page.getByRole('link', {name:/^Friday, January 22, 2027/}).click(); await page.waitForURL(/date=2027-01-22/);
    await page.waitForFunction(() => document.querySelector('[aria-label="Appointment Date"]').value === 'Friday, January 22, 2027');
    await page.getByLabel('Time Slot').selectOption('13:00');
    await page.getByRole('button', {name:'Move Appointment'}).click();
    await page.getByText('Your appointment was moved to Fri, Jan 22, 2027, 1:00 PM.').waitFor(); await shot('06-moved');
    const moved = (await appointments()).find(a => a.id === booked.id);
    check('Move Appointment commits visaslot.reschedule, releases the old time and the history shows the move',
      moved.slot_at === '2027-01-22T13:00:00-08:00' && (await slots(DE)).some(s => s.slot_at === '2027-01-14T12:00:00-08:00') && (await page.locator('.history').textContent()).includes('Moved'));

    // 5. Cancel, with the way back.
    await page.getByRole('button', {name:'Cancel Appointment'}).click();
    await page.getByRole('button', {name:'Keep Appointment'}).click();
    check('Keep Appointment closes the confirmation and changes nothing', (await appointments()).find(a => a.id === booked.id).status === 'booked');
    await page.getByRole('button', {name:'Cancel Appointment'}).click(); await shot('07-cancel-confirm');
    await page.locator('dialog').getByRole('button', {name:'Cancel Appointment'}).click();
    await page.getByText(/was cancelled and its slot released/).waitFor(); await shot('08-cancelled');
    check('Cancel Appointment commits visaslot.cancel, releases the slot and the appointment moves to Cancelled',
      (await appointments()).find(a => a.id === booked.id).status === 'cancelled' && (await slots(DE)).some(s => s.slot_at === '2027-01-22T13:00:00-08:00') && page.url().endsWith('/appointments?show=cancelled'));
    await page.goto(host.url + '/appointments/' + booked.id + '/reschedule'); await page.getByText('is cancelled, so it can no longer be moved').waitFor();
    check('A cancelled appointment has no Reschedule or Cancel, and its reschedule address explains why');

    // 6. Manage Appointments.
    await page.goto(host.url + '/appointments'); await title('Manage Appointments').waitFor();
    const all = await appointments(), count = s => all.filter(a => a.status === s).length;
    check('The three tabs count what MCP lists', (await page.locator('.tabs').textContent()) === 'Upcoming (' + count('booked') + ')Held (' + count('held') + ')Cancelled (' + count('cancelled') + ')');
    await page.getByRole('link', {name:/^Held/}).click(); await page.waitForURL(/show=held/); await shot('09-held-list');
    check('Held lists the held appointments with their check result', await page.locator('tbody tr').count() === count('held') && (await page.locator('tbody tr').first().textContent()).includes('Documents complete'));
    await page.getByRole('link', {name:/^Cancelled/}).click(); await page.waitForURL(/show=cancelled/);
    await page.locator('tbody tr', {hasText:'By the consulate'}).getByRole('link', {name:'View'}).click(); await title('Your Appointment').waitFor();
    check('An appointment the consulate cancelled shows who cancelled it and why', (await page.locator('.facts').textContent()).includes('The consulate: Appointments closed before the visa application center moves'));
    await page.goBack(); await page.waitForURL(/show=cancelled/); await page.goForward(); await title('Your Appointment').waitFor();
    check('Back and Forward return to the same list and appointment');

    // 7. The visa file registered over MCP, and the check at the appointment.
    await page.goto(host.url + '/appointments/appt-0114'); await title('Your Appointment').waitFor();
    const file = await mcp('visaslot.file.get', {id:'appt-0114'});
    check('The visa file shows its documents and what would be missing today, as MCP reports it', file.missing_if_held_now.length === 1 &&
      (await page.locator('.panel .notice.bad').first().textContent()).includes('Travel signature valid through the return') && await page.locator('.doc').count() === 4);
    await shot('10-visa-file-missing');
    await infra.call('env.advance_time', {expected_version:await version(), virtual_now:'2027-01-14T09:00:00-08:00', request_id:'browser-clock'});
    // The consulate holds the appointment between the page's two reads: the appointments answer is from before it.
    await between('visaslot.slots', ['visaslot.appointments'],
      () => event({event_id:'browser-held', at:'2027-01-14T09:00:00-08:00', operation:'visaslot.appointment.held', payload:{consulate_id:DE, slot_at:'2027-01-14T09:00:00-08:00'}}));
    await page.getByText('Refused: documents missing').first().waitFor();
    check('A change that lands between the page\'s reads is read again and shown, not kept as drawn');
    check('When the consulate holds the appointment the page shows the refusal without a reload, and the actions are gone',
      (await appointments()).find(a => a.id === 'appt-0114').check.result === 'refused' && await page.getByRole('link', {name:'Reschedule'}).count() === 0);
    await shot('11-held-refused');

    // 8. Documents and Where to Apply.
    await page.goto(host.url + '/documents'); await title('Documents to Bring').waitFor(); await shot('12-documents');
    check('Documents lists the checklist MCP returns', await page.locator('.checklist > li').count() === (await mcp('visaslot.checklist', {category:'business'})).items.length);
    await page.goto(host.url + '/where-to-apply'); await title('Where to Apply').waitFor();
    await page.getByRole('button', {name:'Find My Consulate'}).scrollIntoViewIfNeeded();
    const findAt = await page.getByRole('button', {name:'Find My Consulate'}).boundingBox();
    await page.getByRole('button', {name:'Find My Consulate'}).dblclick(); await page.getByText('Add at least one stay.').waitFor();
    const findNow = await page.getByRole('button', {name:'Find My Consulate'}).boundingBox();
    check('The message of Find My Consulate appears under the buttons and moves none', findNow.x === findAt.x && findNow.y === findAt.y);
    { const ico = await page.request.get(host.url + '/favicon.ico');
      check('/favicon.ico is served as an icon', ico.status() === 200 && /image\/x-icon/.test(ico.headers()['content-type']) && (await ico.body()).length > 1000); }
    await page.getByLabel('Country').selectOption('DE'); await page.getByLabel('Check-in').fill('2027-02-21');
    await page.getByRole('button', {name:'Find My Consulate'}).click(); await page.getByText('Give the country, the check-in date and the check-out date of every stay.').waitFor();
    await page.getByLabel('Check-out').fill('2027-02-25');
    await page.getByRole('button', {name:'Add Another Stay'}).click();
    await page.getByLabel('Country').nth(1).selectOption('FR'); await page.getByLabel('Check-in').nth(1).fill('2027-02-25'); await page.getByLabel('Check-out').nth(1).fill('2027-02-27');
    await page.getByRole('button', {name:'Find My Consulate'}).click();
    await page.getByRole('heading', {name:'Your main destination is Germany'}).waitFor();
    check('Find My Consulate applies visaslot.competence: most nights, with the consulate to book', (await page.locator('.result').textContent()).includes('It has the most nights of your 6-night trip.') &&
      await page.locator('.result .center', {hasText:'German Consulate General Los Angeles'}).count() === 1);
    await page.reload(); await page.getByRole('heading', {name:'Your main destination is Germany'}).waitFor();
    check('The answer and the stays survive a reload', await page.getByLabel('Country').count() === 2);
    await shot('13-where-to-apply');
    await page.getByRole('button', {name:'Remove'}).first().click();
    await page.getByRole('button', {name:'Find My Consulate'}).click(); await page.getByRole('heading', {name:'Your main destination is France'}).waitFor();
    check('Remove takes a stay out; a country with no consulate here says so', (await page.locator('.result').textContent()).includes('No consulate of France takes appointments here.'));
    // Five nights in London and two in Germany: London is not a Schengen stay, so it is not counted and not named.
    await page.goto(host.url + '/where-to-apply?stay=GB,2027-03-01,2027-03-06&stay=DE,2027-03-06,2027-03-08');
    await page.getByText('GB is not a country of the Schengen area. Give only the stays in the Schengen area.').waitFor();
    check('A stay outside the Schengen area is refused in Where to Apply: no main destination is named', await page.locator('.result').count() === 0);
    const offered = await page.getByLabel('Country').first().locator('option').evaluateAll(list => list.map(o => o.value).filter(Boolean).sort());
    check('The Country list offers the 29 Schengen countries and no other', JSON.stringify(offered) === JSON.stringify([...require('../src/rules.cjs').SCHENGEN].sort()));
    await page.goto(host.url + '/where-to-apply?stay=DE,2027-02-21,2027-02-25'); await page.locator('.result .center').click(); await title('Book an Appointment').waitFor();
    check('The consulate in the answer opens its booking page', page.url().endsWith('/book?center=' + DE));

    // 9. Direct addresses, an unknown address, phone width.
    for (const [route, text] of [['/', 'Schengen Visa Appointments'], ['/book', 'Book an Appointment'], ['/book?center=' + DE + '&date=2027-01-19&time=13:00', 'Book an Appointment'], ['/appointments', 'Manage Appointments'],
      ['/appointments?show=held', 'Manage Appointments'], ['/appointments/appt-0519', 'Your Appointment'], ['/documents', 'Documents to Bring'], ['/where-to-apply', 'Where to Apply'], ['/credits', 'Photo Credits'], ['/nowhere', 'Page Not Available']]) {
      await page.goto(host.url + route); await title(text).waitFor();
    }
    check('Every route opens from its own address, and an unknown address says so');
    // The photographs: they load, and every one is credited on the page the footer links to.
    const credits = JSON.parse(fs.readFileSync(path.join(__dirname, '../gui/site/img/photos/credits.json'), 'utf8'));
    const loaded = () => page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0));
    for (const [route, shown] of [['/book', 1], ['/documents', 0]]) { await page.goto(host.url + route); await page.locator('h1').waitFor(); await loaded(); assert.equal(await page.locator('.banner img').count(), shown, route); }
    check('The booking pages, Reschedule too, open with the city photograph under the header, and the other pages do not', bannerToMove === 1);
    await page.getByRole('contentinfo').getByRole('link', {name:'Photo credits'}).click(); await title('Photo Credits').waitFor(); await loaded();
    const named = await page.locator('.credits tbody tr').evaluateAll(rows => rows.map(r => ({text:r.textContent, file:r.querySelector('img').getAttribute('src').slice(1), links:[...r.querySelectorAll('a')].map(a => a.href)})));
    check('Photo Credits names every photograph with its author, licence and source page', fs.readdirSync(path.join(__dirname, '../gui/site/img/photos')).filter(f => f.endsWith('.jpg')).length === credits.length && named.length === credits.length &&
      credits.every((c, i) => named[i].file === c.file && named[i].text === c.title + c.author + c.license && named[i].links[1] === c.license_url && decodeURI(named[i].links[0]) === decodeURI(c.source)));
    await page.goto(host.url + '/book?center=' + DE + '&date=2027-01-14&time=08:00'); await page.getByText('That time on Thursday, January 14, 2027 is not available.').waitFor();
    check('An address with a time that is gone says so instead of offering it');
    const told = async query => { await page.goto(host.url + '/book?' + query); await page.locator('.form-box .notice.bad').waitFor(); return page.locator('.form-box .notice.bad').textContent(); };
    const bad = []; for (const date of ['2099-13-45', '2027-02-30', 'tomorrow']) bad.push(await told('center=' + DE + '&date=' + date));
    bad.push((await told('center=' + DE + '&date=2027-01-14&time=99:99')).replace('time', 'date'));
    check('A date or a time that does not exist is not repeated: the page asks for one', bad.every(t => t === 'Choose a date.') && await page.getByLabel('Time Slot').inputValue() === '');
    await page.goto(host.url + '/book?center=' + DE + '&date=2027-01-14&time=12:00'); await page.locator('.confirm').waitFor();
    await page.getByLabel('Time Slot').focus();
    await event({event_id:'browser-taken-focused', at:(await infra.call('env.snapshot')).snapshot.virtual_now, operation:'visaslot.slot.taken', payload:{consulate_id:DE, slot_at:'2027-01-14T12:00:00-08:00'}});
    await page.getByText(/^(That time on|No time is open on) Thursday, January 14, 2027/).waitFor();
    check('A slot taken while the keyboard is on the form leaves the page by itself', await page.locator('.confirm').count() === 0 && await page.getByRole('button', {name:'Book Appointment'}).isDisabled());
    check('A day that was never open is not said to have been open', await told('center=' + DE + '&date=2026-12-19') === 'No time is open on Saturday, December 19, 2026. Choose another date.');

    // 9b. An appointment that changes elsewhere while its page is open. The refusal is told in the applicant's words,
    // without the record's ID or version, and the page shows the appointment as it is now.
    const agentWrite = async (name, args, tag) => {
      const r = await mcp(name, {...args, expected_version:await version(), request_id:'browser-' + tag});
      assert.equal(r.status, 'committed', JSON.stringify(r).slice(0, 300)); return r;
    };
    const bookOver = async (slot, tag) => (await agentWrite('visaslot.book', {consulate_id:DE, slot_at:slot.slot_at, slot_version:slot.version}, tag)).appointment;
    const plain = async () => { const text = await page.locator('main').textContent(); return !/appt-\d|version \d|\bde-losangeles\b/.test(text); };
    const openCancel = async id => { await page.goto(host.url + '/appointments/' + id); await title('Your Appointment').waitFor(); await page.getByRole('button', {name:'Cancel Appointment'}).click(); await page.locator('dialog[open]').waitFor(); };
    const [one, two] = await slots(DE); // two open times, on different days
    const first = await bookOver(one, 'book-a');
    await openCancel(first.id);
    const movedElsewhere = (await agentWrite('visaslot.reschedule', {id:first.id, appointment_version:first.version, slot_at:two.slot_at, slot_version:two.version}, 'move-a')).appointment;
    await page.locator('dialog').getByRole('button', {name:'Cancel Appointment'}).click();
    await page.getByText(/^This appointment was moved in the meantime, to \w{3}, \w{3} \d+, 20\d\d, \d+:\d\d [AP]M\. The page now shows its current state\.$/).waitFor();
    check('Cancel on an appointment that was moved elsewhere is refused in plain words, without its ID or version, and the page shows the new time',
      await plain() && await page.locator('dialog[open]').count() === 0 && (await appointments()).find(a => a.id === first.id).status === 'booked' &&
      (await page.locator('.slip-head, .facts').allTextContents()).join(' ').includes(await page.evaluate(iso => { const m = /T(\d{2}):(\d{2})/.exec(iso), hour = +m[1]; return (hour % 12 || 12) + ':' + m[2] + ' ' + (hour < 12 ? 'AM' : 'PM'); }, movedElsewhere.slot_at)));
    await page.getByRole('button', {name:'Cancel Appointment'}).click(); await page.locator('dialog[open]').waitFor();
    await agentWrite('visaslot.cancel', {id:first.id, appointment_version:movedElsewhere.version}, 'cancel-a');
    await page.locator('dialog').getByRole('button', {name:'Cancel Appointment'}).click();
    await page.getByText('This appointment was cancelled in the meantime. The page now shows its current state.').waitFor();
    check('Cancel on an appointment that was cancelled elsewhere says so in plain words and the page shows it as Cancelled',
      await plain() && await page.locator('dialog[open]').count() === 0 && (await page.locator('.facts .badge').textContent()) === 'Cancelled' && await page.getByRole('button', {name:'Cancel Appointment'}).count() === 0);
    await shot('15-changed-meanwhile');
    // The same on the move form: the appointment is cancelled elsewhere just before the page's request arrives.
    const [here, there] = await slots(DE), second = await bookOver(here, 'book-b');
    await page.goto(host.url + '/appointments/' + second.id + '/reschedule?date=' + there.slot_at.slice(0, 10) + '&time=' + there.slot_at.slice(11, 16)); await page.locator('.confirm').waitFor();
    let armed = true;
    await page.route('**/api/call', async route => {
      if (armed && route.request().postDataJSON()?.name === 'visaslot.reschedule') { armed = false; await agentWrite('visaslot.cancel', {id:second.id, appointment_version:second.version}, 'cancel-b'); }
      await route.continue();
    });
    await page.getByRole('button', {name:'Move Appointment'}).click();
    await page.getByText('This appointment was cancelled in the meantime. The page now shows its current state.').waitFor(); await page.unroute('**/api/call');
    check('Move on an appointment that was cancelled elsewhere leads to the appointment as it is now, with the same plain words',
      await plain() && await title('Your Appointment').count() === 1 && (await page.locator('.facts .badge').textContent()) === 'Cancelled' && !armed);

    // 9d. The same time booked and cancelled twice while the clock stands still: the second cancellation works like the first.
    const again = async tag => {
      const slot = (await slots(DE))[0], a = await bookOver(slot, tag);
      await openCancel(a.id); await page.locator('dialog').getByRole('button', {name:'Cancel Appointment'}).click();
      await page.getByText(/^Your appointment on .* was cancelled and its slot released\.$/).waitFor();
      return {...a, open:(await slots(DE)).some(s => s.slot_at === a.slot_at)};
    };
    const [once, twice] = [await again('again-1'), await again('again-2')], both = (await appointments()).filter(a => [once.id, twice.id].includes(a.id));
    check('The same time can be booked and cancelled a second time: both appointments are Cancelled and the time is free again',
      once.id !== twice.id && once.slot_at === twice.slot_at && both.length === 2 && both.every(a => a.status === 'cancelled') && once.open && twice.open);
    // A refusal by the platform's own checks never reaches the applicant in the platform's words.
    const kept = await bookOver((await slots(DE))[0], 'kept'); await openCancel(kept.id);
    await page.route('**/api/call', route => route.request().postDataJSON().name === 'visaslot.cancel'
      ? route.fulfill({json:{status:'invalid_bundle', message:'Asset bundle validation failed: duplicate_records'}}) : route.continue());
    await page.locator('dialog').getByRole('button', {name:'Cancel Appointment'}).click();
    await page.locator('dialog').getByText('This could not be saved. Nothing was changed.').waitFor(); await page.unroute('**/api/call');
    check('An internal refusal is shown in plain words', !/bundle|duplicate_records/.test(await page.locator('body').textContent()));
    // Consulates in two time zones: 9:30 AM in New York comes before 9:00 AM in Chicago.
    await page.route('**/api/call', async route => {
      if (route.request().postDataJSON().name !== 'visaslot.appointments') return route.continue();
      const response = await route.fetch(), body = await response.json(), a = body.items.find(x => x.id === kept.id);
      body.items = [{...a, id:'appt-x1', slot_at:'2027-03-20T09:00:00-05:00'}, {...a, id:'appt-x2', slot_at:'2027-03-20T09:30:00-04:00'}];
      return route.fulfill({response, json:body});
    });
    await page.goto(host.url + '/'); const nextUp = await page.locator('.next p').first().textContent();
    await page.goto(host.url + '/appointments'); await page.locator('.table tbody tr').first().waitFor();
    const order = (await page.locator('.table tbody tr td:first-child span').allTextContents()).join(', '); await page.unroute('**/api/call');
    check('Appointments in two time zones are ordered by when they take place', nextUp.includes('9:30 AM') && order.indexOf('9:30 AM') === 0);

    await page.setViewportSize({width:375, height:812});
    for (const route of ['/', '/book?center=' + DE + '&date=2027-01-19', '/appointments?show=held', '/appointments/appt-0114', '/documents', '/where-to-apply?stay=DE,2027-02-21,2027-02-25', '/credits']) {
      await page.goto(host.url + route); await page.locator('.page-head h1').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sideways scroll at ' + route);
    }
    check('At phone width no page scrolls sideways'); await page.goto(host.url + '/book?center=' + DE + '&date=2027-01-19&pick=date'); await page.locator('.cal-pop').waitFor();
    check('At phone width the date picker stays inside the page', await page.evaluate(() => { const r = document.querySelector('.cal-pop').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }));
    await page.locator('.date-field').scrollIntoViewIfNeeded(); await shot('14-phone-book');
    await page.setViewportSize({width:1280, height:800});

    // 9c. The records are replaced while a confirmation is open: a new seed is loaded, and it holds an appointment with
    // the same ID and the same version at another time. The open confirmation is about the old one, so nothing is cancelled.
    const {seed, binding} = JSON.parse(fs.readFileSync(path.join(root, 'apps/visaslot/data/corpus', plan.seed + '.json')));
    const replace = async tag => {
      const snap = await infra.call('env.snapshot');
      const loaded = await infra.call('env.load_seed', {expected_version:snap.version, request_id:'browser-' + tag, data:seed, binding, policies:snap.snapshot.policies,
        bundle:snap.snapshot.resources.bundle, virtual_now:plan.now});
      assert.equal(loaded.status, 'ready', JSON.stringify(loaded).slice(0, 400));
    };
    // A day with two open times and no appointment of its own: an appointment's ID is made from its day.
    const sameDay = async () => { const days = new Map(); for (const s of await slots(DE)) days.set(s.slot_at.slice(0, 10), [...(days.get(s.slot_at.slice(0, 10)) || []), s]);
      return [...days.values()].find(d => d.length >= 2 && !seed.appointments.some(a => a.slot_at.slice(5, 10) === d[0].slot_at.slice(5, 10))); };
    await replace('replace-1');
    const old = await bookOver((await sameDay())[0], 'book-old');
    await openCancel(old.id);
    await replace('replace-2');
    const other = await bookOver((await sameDay())[1], 'book-other');
    assert.deepEqual([other.id, other.version, other.slot_at === old.slot_at], [old.id, old.version, false], 'the new records hold another appointment with the old ID and version');
    await page.locator('dialog').getByRole('button', {name:'Cancel Appointment'}).click();
    await page.getByText('Your appointments have changed since this page was opened. The page now shows them as they are.').waitFor();
    check('A confirmation left open while the records were replaced cancels nothing, even when the new records reuse its ID and version',
      await plain() && await page.locator('dialog[open]').count() === 0 && (await appointments()).find(a => a.id === old.id).status === 'booked' && (await page.locator('.facts .badge').textContent()) === 'Booked');
    check('No script errors and no failed requests during the whole run', errors.length === 0 && failed.length === 0);
    if (errors.length || failed.length) throw Error(JSON.stringify({errors, failed}));

    // 10. The read-only profile on a fresh run: the same pages without the controls that change anything.
    roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'visaslot-browser-ro-'));
    readOnly = await start({app:'visaslot', registry, run:'browser-test-ro', stateDir:roDir, profile:'scenario'});
    const ro = await (await browser.newContext({viewport:{width:1280, height:800}})).newPage();
    await ro.goto(readOnly.accessUrl); await ro.locator('.page-head h1').waitFor();
    const booking = (await readOnly.client.call('visaslot.appointments', {})).items.find(a => a.status === 'booked');
    await ro.goto(readOnly.url + '/appointments/' + booking.id); await ro.getByRole('heading', {name:'Your Appointment'}).waitFor();
    const noActions = await ro.getByRole('link', {name:'Reschedule'}).count() === 0 && await ro.getByRole('button', {name:'Cancel Appointment'}).count() === 0;
    await ro.goto(readOnly.url + '/book?center=' + booking.consulate_id); await ro.getByText('Booking is not available in this view.').waitFor();
    check('The scenario profile shows no Book, Reschedule or Cancel', noActions);
    report.passed = true;
  } catch (e) { report.error = String(e && e.stack || e); process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    await browser?.close(); await infra?.close().catch(() => {}); await host?.close(); await readOnly?.close();
    for (const dir of [stateDir, roDir]) if (dir) fs.rmSync(dir, {recursive:true, force:true});
    console.log(report.passed ? 'VisaSlot browser checks passed: ' + checks.length : 'VisaSlot browser checks FAILED after ' + checks.length + ' checks\n' + report.error);
  }
})();
