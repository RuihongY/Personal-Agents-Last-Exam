'use strict';
// Builds Notify's 2025-2026 evaluation dataset: six fictional people's phones.
//
//   node examples/workflows/calendar-reminder/dataset/build.cjs          write apps/notify/data/
//   node examples/workflows/calendar-reminder/dataset/build.cjs --check  fail if the files differ
//
// Every record is made by Notify itself: each phone is loaded into Notify's test harness (the
// plugin with its seed and tool schemas, validateSeed after every step) and its history is played
// in time order through the Agent tools (create, update, cancel reminders, mark read) and Infra
// events (reminder fire, pushes from other Apps, Focus changes, silence, dismissals). The state at
// the end is the seed. Reminders for tax deadlines, clock changes and public holidays use the real
// dates in sources.json; everything about the people is fictional. Randomness comes from a fixed
// seed, so the output is reproducible.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const SOURCES = require('./sources.json').sources;
const root = path.resolve(__dirname, '../../../..');
const harness = require(path.join(root, 'apps/notify/tests/harness.cjs'));
const plugin = require(path.join(root, 'apps/notify/plugin.cjs'));
const VERSION = '1.0.0', SEED = 'pale-notify-2025-2026', START = '2024-12-16', END = Date.parse('2026-12-31T23:59:59-06:00');

// ---------- helpers ----------
function rng(label) {
  let h = crypto.createHash('sha256').update(SEED + '|' + label).digest().readUInt32LE(0);
  return () => { h |= 0; h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const pick = (r, list) => list[Math.floor(r() * list.length)];
const offsetMin = (zone, ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone:zone, hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit'}).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms) / 60000;
};
const pad = n => String(n).padStart(2, '0');
function local(zone, date, time) { // "YYYY-MM-DD", "HH:MM" in zone -> ISO with that zone's offset
  const [Y, M, D] = date.split('-').map(Number), [h, m] = time.split(':').map(Number), guess = Date.UTC(Y, M - 1, D, h, m);
  const off = offsetMin(zone, guess - offsetMin(zone, guess) * 60000), a = Math.abs(off);
  return date + 'T' + pad(h) + ':' + pad(m) + ':00' + (off < 0 ? '-' : '+') + pad(Math.floor(a / 60)) + ':' + pad(a % 60);
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
const ms = iso => Date.parse(iso);
const later = (zone, iso, minutes) => { const t = ms(iso) + minutes * 60000, off = offsetMin(zone, t), a = Math.abs(off);
  return new Date(t + off * 60000).toISOString().slice(0, 19) + (off < 0 ? '-' : '+') + pad(Math.floor(a / 60)) + ':' + pad(a % 60); };
function days(from, to, fn) { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) if (fn(d)) out.push(d); return out; }
const DAY = {sun:0, mon:1, tue:2, wed:3, thu:4, fri:5, sat:6};

// ---------- real dates ----------
const fact = id => SOURCES.find(s => s.source_id === id).facts;
const HOLIDAYS = [...Object.entries(fact('opm-federal-holidays')['2025']), ...Object.entries(fact('opm-federal-holidays')['2026'])].map(([name, date]) => ({name, date}));
const DST = fact('nist-daylight-saving-time').dates_by_rule;
const IRS = fact('irs-estimated-tax-due-dates').dates_by_rule;

// ---------- people ----------
const ALL = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], WEEK = ['mon', 'tue', 'wed', 'thu', 'fri'];
const PEOPLE = [
  {id:'priya', name:'Priya Shah', tz:'America/Los_Angeles', focus:[['focus-sleep', 'Sleep', ALL, '23:30', '07:30'], ['focus-work', 'Work focus', WEEK, '13:00', '17:00']],
    senders:[['bank-alerts', 'bank-priya'], ['order-notifier', 'order-priya']]},
  {id:'daniel', name:'Daniel Brooks', tz:'America/Chicago', focus:[['focus-sleep', 'Sleep', ALL, '22:30', '06:30'], ['focus-work', 'Deep work', WEEK, '09:00', '12:00']],
    senders:[['bank-alerts', 'bank-daniel'], ['order-notifier', 'order-daniel'], ['school-messenger', 'school-daniel']]},
  {id:'sofia', name:'Sofia Alvarez', tz:'America/New_York', focus:[['focus-sleep', 'Day sleep', WEEK, '08:30', '15:30']],
    senders:[['bank-alerts', 'bank-sofia'], ['pharmacy-alerts', 'pharmacy-sofia']]},
  {id:'kenji', name:'Kenji Watanabe', tz:'America/Denver', focus:[['focus-sleep', 'Sleep', ALL, '22:00', '06:00'], ['focus-work', 'Work focus', ['mon', 'tue', 'wed', 'thu'], '09:00', '12:00']],
    senders:[['bank-alerts', 'bank-kenji'], ['order-notifier', 'order-kenji']]},
  {id:'amara', name:'Amara Okafor', tz:'America/Chicago', focus:[['focus-sleep', 'Sleep', ALL, '01:00', '09:00']],
    senders:[['bank-alerts', 'bank-amara'], ['transit-alerts', 'transit-amara']]},
  {id:'leo', name:'Leo Martin', tz:'America/New_York', focus:[['focus-sleep', 'Sleep', ALL, '21:30', '06:00']],
    senders:[['bank-alerts', 'bank-leo'], ['pharmacy-alerts', 'pharmacy-leo'], ['order-notifier', 'order-leo']]}
];
const focusOf = list => list.map(([id, label, d, start, end]) => ({id, label, days:[...d], start, end}));

// What each person sets reminders for. Each returns [{date, time, title, body, actionable, source, anchor?, lead}]
// source: 'synthetic' or a source_id for reminders tied to a real date. lead: days before it is created.
const span = days(START, '2026-12-31', () => true);
const semesters = [['2025-01-13', '2025-05-02'], ['2025-08-25', '2025-12-12'], ['2026-01-12', '2026-05-01'], ['2026-08-24', '2026-12-11']];
const inTerm = d => semesters.some(([a, b]) => d >= a && d <= b);
const schoolYear = d => (d >= '2025-01-06' && d <= '2025-06-06') || (d >= '2025-08-20' && d <= '2026-06-05') || d >= '2026-08-19';
const dstReminders = () => DST.map(d => ({date:addDays(d, -1), time:'20:00', title:d.slice(5, 7) === '03' ? 'Clocks go forward tonight' : 'Clocks go back tonight',
  body:d.slice(5, 7) === '03' ? 'Daylight saving time starts at 2 AM; you lose an hour of sleep.' : 'Daylight saving time ends at 2 AM.', actionable:false, source:'nist-daylight-saving-time', lead:6}));
const PLANS = {
  priya:r => [
    ...span.filter(d => weekday(d) === 1 && inTerm(d)).map(d => ({date:d, time:'09:45', title:'Lab meeting', body:'Bring the weekly results slide.', anchor:{time:'10:00', minutes:15}, lead:1})),
    ...span.filter(d => d.endsWith('-01')).map(d => ({date:d, time:'09:00', title:'Pay rent', body:'Transfer before noon.', actionable:true, lead:3})),
    ...span.filter(d => weekday(d) === 0 && Math.floor((Date.parse(d) - Date.parse(START)) / 86400000 / 7) % 2 === 0).map(d => ({date:d, time:'18:00', title:'Laundry', body:'', lead:1})),
    ...['2025-04-15', '2026-04-15'].map(d => ({date:addDays(d, -3), time:'19:00', title:'File the tax return', body:'Due ' + d.slice(5) + '; the 1098-T is in Files.', actionable:true, source:'irs-estimated-tax-due-dates', lead:10}))],
  daniel:r => [
    ...span.filter(d => weekday(d) === 2).map(d => ({date:d, time:'19:00', title:'Put the trash and recycling out', body:'', lead:6})),
    ...span.filter(d => weekday(d) === 5 && schoolYear(d)).map(d => ({date:d, time:'14:45', title:'School pickup', body:'Early release on Fridays.', actionable:true, lead:4})),
    ...IRS.map(d => ({date:addDays(d, -2), time:'09:00', title:'Estimated tax payment due ' + d.slice(5).replace('-', '/'), body:'Pay through the IRS Direct Pay page.', actionable:true, source:'irs-estimated-tax-due-dates', lead:12})),
    ...span.filter(d => d.endsWith('-03')).map(d => ({date:d, time:'08:30', title:'Mortgage payment', body:'Autopay check: the account must cover it.', actionable:true, lead:5})),
    ...dstReminders()],
  sofia:r => [
    ...span.filter(d => d.endsWith('-20')).map(d => ({date:d, time:'16:00', title:'Refill the prescription', body:'Five days of tablets left.', actionable:true, lead:7})),
    ...span.filter(d => weekday(d) === 4).map(d => ({date:d, time:'17:00', title:'Shift notes for the handoff', body:'', lead:6})),
    ...HOLIDAYS.map(h => ({date:addDays(h.date, -2), time:'16:30', title:'Check the shift swap for ' + h.name, body:'Holiday pay applies on ' + h.date.slice(5) + '.', actionable:true, source:'opm-federal-holidays', lead:9}))],
  kenji:r => [
    ...span.filter(d => weekday(d) === 3).map(d => ({date:d, time:'07:30', title:'Water the plants', body:'', lead:6})),
    ...span.filter(d => /-(01|04|07|10)-1[0-6]$/.test(d) && weekday(d) === 6).map(d => ({date:d, time:'10:00', title:'Bike service', body:'Chain and brake pads.', lead:14})),
    ...['2025-04-15', '2026-04-15'].map(d => ({date:addDays(d, -1), time:'18:00', title:'File the tax return', body:'Due tomorrow.', actionable:true, source:'irs-estimated-tax-due-dates', lead:7})),
    ...dstReminders()],
  amara:r => [
    ...span.filter(d => (weekday(d) === 2 || weekday(d) === 4) && inTerm(d)).map(d => ({date:d, time:'10:50', title:'Statistics lecture', body:'Room 204.', anchor:{time:'11:00', minutes:10}, lead:1})),
    ...span.filter(d => weekday(d) === 5 && inTerm(d) && int(r, 0, 1)).map(d => ({date:d, time:'21:00', title:'Problem set due at midnight', body:'Upload the PDF to the course page.', actionable:true, lead:3})),
    ...HOLIDAYS.filter(h => /Thanksgiving|Christmas/.test(h.name)).map(h => ({date:addDays(h.date, -5), time:'12:00', title:'Book the bus home for ' + h.name, body:'', actionable:true, source:'opm-federal-holidays', lead:10}))],
  leo:r => [
    ...span.filter(d => weekday(d) === 0).map(d => ({date:d, time:'20:00', title:'Fill the pill organizer', body:'', lead:6})),
    ...span.filter(d => Math.floor((Date.parse(d) - Date.parse(START)) / 86400000) % 42 === 9).map(d => ({date:addDays(d, -1), time:int(r, 9, 14) + ':00', title:'Doctor appointment tomorrow', body:'Bring the blood pressure log.', anchor:{time:null, minutes:1440}, lead:5})),
    ...HOLIDAYS.filter(h => /Thanksgiving|Christmas|Independence/.test(h.name)).map(h => ({date:addDays(h.date, -1), time:'11:00', title:'Call the family about ' + h.name, body:'', source:'opm-federal-holidays', lead:4})),
    ...dstReminders()]
};
// Pushes from other Apps.
function pushes(p, r) {
  const out = [], acct = app => p.senders.find(s => s[0] === app)?.[1];
  for (const d of span) {
    if (acct('bank-alerts') && d.endsWith('-05')) out.push({date:d, time:'08:' + pad(int(r, 0, 59)), app:'bank-alerts', type:'statement', title:'Your statement is ready', body:'Statement for the month ending ' + addDays(d, -5).slice(0, 7) + '.', actionable:false});
    if (acct('bank-alerts') && d.endsWith('-22')) out.push({date:d, time:'09:' + pad(int(r, 0, 59)), app:'bank-alerts', type:'card_payment', title:'Card payment due in 5 days', body:'Minimum payment due on the 27th.', actionable:true});
    if (acct('order-notifier') && r() < 0.05) {
      const o = 'order-' + d.replace(/-/g, ''), items = pick(r, ['Running shoes', 'Desk lamp', 'Phone case', 'Coffee beans', 'Printer ink', 'Backpack', 'Air filter']);
      out.push({date:d, time:pad(int(r, 10, 21)) + ':' + pad(int(r, 0, 59)), app:'order-notifier', type:'order', object:o, title:'Order confirmed', body:items + '. We will let you know when it ships.', actionable:false});
      out.push({date:addDays(d, int(r, 1, 2)), time:pad(int(r, 8, 18)) + ':' + pad(int(r, 0, 59)), app:'order-notifier', type:'order', object:o, title:'Your order shipped', body:items + ' is on its way.', actionable:false});
      out.push({date:addDays(d, int(r, 3, 5)), time:pad(int(r, 11, 19)) + ':' + pad(int(r, 0, 59)), app:'order-notifier', type:'order', object:o, title:'Delivered', body:items + ' was left at the front door.', actionable:false});
    }
    if (acct('pharmacy-alerts') && d.endsWith('-21')) out.push({date:d, time:'11:' + pad(int(r, 0, 59)), app:'pharmacy-alerts', type:'prescription', title:'Prescription ready for pickup', body:'Ready at the pharmacy counter until 9 PM.', actionable:true});
    if (acct('school-messenger') && schoolYear(d) && r() < 0.06) out.push({date:d, time:'15:' + pad(int(r, 0, 59)), app:'school-messenger', type:'announcement', title:pick(r, ['Picture day on Thursday', 'Field trip form due Friday', 'Early dismissal tomorrow', 'Book fair this week']), body:'From the school office.', actionable:false});
    if (acct('transit-alerts') && inTerm(d) && weekday(d) > 0 && weekday(d) < 6 && r() < 0.12) out.push({date:d, time:'0' + int(r, 7, 9) + ':' + pad(int(r, 0, 59)), app:'transit-alerts', type:'service_alert', title:pick(r, ['Red Line delays', 'Bus 22 detour', 'Brown Line single tracking']), body:'Allow extra travel time this morning.', actionable:false});
  }
  return out.filter(x => x.date >= START);
}

function phone(p) {
  const r = rng(p.id), account = 'notify-' + p.id, person = 'person-' + p.id, tz = p.tz;
  const binding = {people:[{person_id:person, name:p.name}],
    accounts:[{app_id:'notify', account_id:account, owner_person_id:person}, ...p.senders.map(([app_id, account_id]) => ({app_id, account_id, owner_person_id:person}))], objects:{}};
  const t0 = local(tz, START, '08:00');
  const seed = {account_id:account, owner_person_id:person, device:{timezone:tz, focus:focusOf(p.focus), silence_until:null, updated_at:t0, history:[{at:t0, action:'seeded'}]}, reminders:[], feed:[]};
  const f = harness.fixture({logging:false});
  f.ctx.binding = binding; f.ctx.virtual_now = t0; f.load(seed);
  const steps = [], labels = new Map();
  const step = (at, label, run, order = 0) => steps.push({at, label, run, order});
  for (const plan of PLANS[p.id](r)) {
    if (plan.date < START) continue;
    const fireAt = local(tz, plan.date, plan.time), created = later(tz, local(tz, addDays(plan.date, -(plan.lead ?? 1)), pad(int(r, 7, 21)) + ':' + pad(int(r, 0, 59))), 0);
    if (ms(created) >= ms(fireAt) || created.slice(0, 10) < START) continue;
    let id = null;
    const args = {title:plan.title, body:plan.body || '', actionable:!!plan.actionable};
    if (plan.anchor) {
      const start = plan.anchor.time ? local(tz, plan.date, plan.anchor.time) : later(tz, fireAt, plan.anchor.minutes);
      Object.assign(args, {calendar_account_id:'cal-' + p.id, calendar_event_id:'evt-' + p.id + '-' + start.slice(0, 16).replace(/[^0-9]/g, ''), event_start:start, minutes_before:plan.anchor.minutes});
    } else args.fire_at = fireAt;
    step(created, 'create ' + plan.title, f => { id = f.call('notify.reminder.create', args).id; labels.set(id, plan.source || 'synthetic'); });
    const roll = r();
    if (roll < 0.04) { step(later(tz, created, int(r, 30, 600)), 'cancel', f => { if (ms(f.ctx.virtual_now) < ms(fireAt)) f.call('notify.reminder.cancel', {id}); }, 1); }
    else if (roll < 0.10 && !plan.anchor) {
      const moved = later(tz, fireAt, pick(r, [30, 60, 120]));
      step(later(tz, created, int(r, 20, 300)), 'edit', f => { if (ms(f.ctx.virtual_now) < ms(fireAt)) f.call('notify.reminder.update', {id, patch:{fire_at:moved}}); }, 1);
    }
    // Fire when due (the runner checks the current time), then the person may read or dismiss it.
    const due = () => f.data.reminders.find(x => x.id === id);
    step(later(tz, fireAt, 0), 'fire', f => { const x = due(); if (x && x.status === 'scheduled' && ms(x.fire_at) <= ms(f.ctx.virtual_now)) f.event({event_id:'fire-' + id, at:f.ctx.virtual_now, operation:'notify.reminder.fire', payload:{reminder_id:id}}); }, 2);
    step(later(tz, fireAt, 125), 'fire moved', f => { const x = due(); if (x && x.status === 'scheduled' && ms(x.fire_at) <= ms(f.ctx.virtual_now)) f.event({event_id:'fire-' + id, at:f.ctx.virtual_now, operation:'notify.reminder.fire', payload:{reminder_id:id}}); }, 2);
    const after = int(r, 2, 400), act = r();
    step(later(tz, fireAt, 130 + after), 'react', f => { const x = due(); if (!x || !x.feed_item_id) return; const item = f.data.feed.find(y => y.id === x.feed_item_id);
      if (act < 0.55 && item.read_at === null) f.call('notify.feed.mark_read', {id:item.id});
      else if (act < 0.80 && item.dismissed_at === null) f.event({event_id:'dismiss-' + item.id, at:f.ctx.virtual_now, operation:'notify.feed.dismiss', payload:{feed_item_id:item.id}}); }, 3);
  }
  let n = 0;
  for (const x of pushes(p, r)) {
    const at = local(tz, x.date, x.time), acct = p.senders.find(s => s[0] === x.app)[1], id = x.app + '-' + (++n), obj = x.object || x.type + '-' + x.date.replace(/-/g, '');
    const message = {specversion:'1.0', id:'msg-' + p.id + '-' + n, source:'urn:pale:app:' + x.app + ':account:' + acct, type:'org.pale.notify.push.v1', time:at,
      datacontenttype:'application/json', dataschema:'urn:pale:push-payload:1',
      data:{channel:'channel.push', recipient:{kind:'app_account_ref', app_id:'notify', id:account}, source_object:{app_id:x.app, account_id:acct, object_type:x.type, object_id:obj},
        content:{title:x.title, body:x.body, actionable:x.actionable, deep_link:'pale://' + x.app + '/' + x.type + '/' + obj}, extensions:[]}};
    step(later(tz, at, int(r, 0, 2)), 'push', f => f.event({event_id:id, at:f.ctx.virtual_now, operation:'notify.receive', payload:{recipient_account_id:account, message}}), 1);
    labels.set(id, 'synthetic');
    const act = r(), after = int(r, 3, 900);
    step(later(tz, at, 5 + after), 'react push', f => { const item = f.data.feed.find(y => y.id === id); if (!item) return;
      if (act < 0.5 && item.read_at === null) f.call('notify.feed.mark_read', {id});
      else if (act < 0.75 && item.dismissed_at === null) f.event({event_id:'dismiss-' + id, at:f.ctx.virtual_now, operation:'notify.feed.dismiss', payload:{feed_item_id:id}}); }, 3);
  }
  // Device changes the owner makes: Amara's sleep schedule follows the semester; Sofia silences
  // the phone before night shifts; Priya silences it for flights home.
  if (p.id === 'amara') for (const [a, b] of semesters) {
    step(local(tz, addDays(a, -1), '20:00'), 'focus term', f => f.event({event_id:'focus-' + a, at:f.ctx.virtual_now, operation:'notify.focus.set', payload:{focus:focusOf([['focus-sleep', 'Sleep', ALL, '00:30', '08:00'], ['focus-class', 'Class', ['tue', 'thu'], '11:00', '12:15']])}}));
    step(local(tz, addDays(b, 1), '12:00'), 'focus break', f => f.event({event_id:'focus-' + b, at:f.ctx.virtual_now, operation:'notify.focus.set', payload:{focus:focusOf([['focus-sleep', 'Sleep', ALL, '01:00', '09:00']])}}));
  }
  if (p.id === 'sofia') for (const d of span.filter(d => weekday(d) === 5 && r() < 0.5)) {
    const at = local(tz, d, '18:30');
    step(at, 'silence', f => f.event({event_id:'silence-' + d, at:f.ctx.virtual_now, operation:'notify.device.silence', payload:{until:later(tz, at, 12 * 60 + 30)}}));
  }
  if (p.id === 'priya') for (const d of ['2025-06-14', '2025-12-19', '2026-06-13', '2026-12-18']) {
    const at = local(tz, d, '22:10');
    step(at, 'flight', f => f.event({event_id:'silence-' + d, at:f.ctx.virtual_now, operation:'notify.device.silence', payload:{until:later(tz, at, 16 * 60)}}));
  }
  steps.sort((a, b) => ms(a.at) - ms(b.at) || a.order - b.order);
  for (const s of steps) {
    if (ms(s.at) > END) continue;
    if (ms(s.at) < ms(f.ctx.virtual_now)) continue; // a reaction that would fall before the clock is skipped
    f.ctx.virtual_now = s.at;
    try { s.run(f); } catch (e) { throw new Error(p.id + ' ' + s.label + ' at ' + s.at + ': ' + (e.code ? e.code + ' ' : '') + e.message); }
  }
  const data = f.data;
  binding.objects = {notify:plugin.objects(data)};
  return {id:account, seed:data, binding, labels, person:p};
}

function provenance(item) {
  const d = item.seed, rows = [];
  for (const x of d.reminders) {
    const src = item.labels.get(x.id);
    rows.push({record:'reminder:' + x.id, type:'reminder', date:x.created_at, kind:src === 'synthetic' ? 'synthetic' : 'mixed',
      sources:src === 'synthetic' ? ['phone-generator'] : [src, 'phone-generator'], note:src === 'synthetic' ? null : 'a fictional person\'s reminder for a real date'});
  }
  for (const x of d.feed) {
    const src = x.source.kind === 'reminder' ? item.labels.get(x.source.reminder_id) : 'synthetic';
    rows.push({record:'feed:' + x.id, type:x.source.kind === 'reminder' ? 'notification_reminder' : 'notification_push', date:x.arrived_at,
      kind:src === 'synthetic' ? 'synthetic' : 'mixed', sources:src === 'synthetic' ? ['phone-generator'] : [src, 'phone-generator']});
  }
  rows.push({record:'device:' + d.account_id, type:'device', date:null, kind:'mixed', sources:['apple-iphone-focus', 'phone-generator'], note:'Focus windows on a schedule, as Apple documents Focus schedules'});
  return rows;
}

function build() {
  const items = PEOPLE.map(phone), files = new Map(), json = v => JSON.stringify(v, null, 2) + '\n', rows = [];
  for (const item of items) {
    files.set('apps/notify/data/corpus/' + item.id + '.json', json({seed:item.seed, binding:item.binding}));
    for (const row of provenance(item)) rows.push({seed:item.id, ...row});
  }
  const records = items.reduce((n, i) => n + plugin.records(i.seed).length, 0);
  const sources = SOURCES.map(s => ({source_id:s.source_id, kind:'collected', description:'Public page read with curl; only the facts in examples/workflows/calendar-reminder/dataset/sources.json are used (sha256 ' + s.sha256 + ').',
    uri:s.uri, license:'Facts only; no text, images or code copied', usage:'review_required', collection:{method:'curl -L, one GET, 2026-11-30', collected_at:s.collected_at}, generation:null}));
  sources.push({source_id:'phone-generator', kind:'synthetic', description:'Fictional people, reminders, notifications and device changes, played through Notify\'s own tools and events.', uri:null, license:'MIT', usage:'permitted', collection:null,
    generation:{method:'scripted simulation through the Notify test harness (tools, events, validateSeed after every step)', tool:'examples/workflows/calendar-reminder/dataset/build.cjs', tool_version:VERSION, seed:SEED, parameters:{window:'2025-01-01..2026-12-31', people:PEOPLE.length}}});
  files.set('apps/notify/data/dataset.json', json({schema_version:'pale.dataset.v1', dataset_id:'notify-2025-2026', version:VERSION,
    description:'Six fictional people\'s phones from December 2024 to December 2026: reminders they or an assistant set (weekly routines, bills, classes, appointments anchored to Calendar events, and reminders for the real IRS estimated-tax dates, daylight-saving changes and federal holidays), edits and cancellations, reminders firing into the feed delivered or silenced by Focus schedules and silence, pushes from bank, order, pharmacy, school and transit Apps, and the owners reading and dismissing them.',
    record_source_ids:sources.map(s => s.source_id), sources, transformations:['Each phone is a separate seed loaded with env.load_seed; records are Notify\'s own state after the played history.', 'Times carry the phone\'s local offset.'],
    expected_counts:{records, assets:0}, quality_policy:{duplicate_records:'reject', duplicate_assets:'reject', missing_assets:'allow_declared'},
    review:{status:'pending', reviewer:null, notes:'2025-2026 evaluation dataset for proposal #191; see data/README.md. Automated checks do not replace human review of realism and reuse permissions.'}}));
  files.set('apps/notify/data/provenance.json', json({schema:'pale.notify.provenance/1', generated_by:'examples/workflows/calendar-reminder/dataset/build.cjs', version:VERSION, seed:SEED,
    kinds:{real:'states facts from a collected page', mixed:'a fictional person\'s record for a real date or under a documented rule', synthetic:'generated'},
    seeds:items.map(i => ({seed:i.id, file:'data/corpus/' + i.id + '.json', sha256:crypto.createHash('sha256').update(files.get('apps/notify/data/corpus/' + i.id + '.json')).digest('hex'), records:plugin.records(i.seed).length})),
    rows}));
  return files;
}

if (require.main === module) {
  const check = process.argv.includes('--check'), files = build(), drift = [];
  for (const [file, content] of files) {
    const full = path.join(root, file);
    if (check) { if (!fs.existsSync(full) || fs.readFileSync(full, 'utf8') !== content) drift.push(file); continue; }
    fs.mkdirSync(path.dirname(full), {recursive:true}); fs.writeFileSync(full, content);
  }
  if (check) {
    const dir = path.join(root, 'apps/notify/data/corpus');
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!files.has('apps/notify/data/corpus/' + f)) drift.push('apps/notify/data/corpus/' + f + ' (not generated)');
    if (drift.length) { console.error('Dataset differs from the generator:\n  ' + drift.join('\n  ')); process.exit(1); }
    console.log('Dataset is current (' + files.size + ' files).');
  } else console.log('Wrote ' + files.size + ' files.');
}
module.exports = {build};
