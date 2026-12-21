'use strict';
// Builds the 2025-2026 evaluation dataset of ConfDesk, VisaSlot and Passage from cohort.cjs.
//
//   node examples/workflows/trip-paperwork/dataset/build.cjs          write apps/<app>/data/
//   node examples/workflows/trip-paperwork/dataset/build.cjs --check  fail if the files differ
//
// Every record is made by the App itself: each account is loaded into the App's own test harness
// (the plugin with its seed and tool schemas and validateSeed after every step), and the history is
// played in time order through the App's Agent tools (preview, confirm, correction, book,
// reschedule, cancel, visa file, travel signature request) and Infra events (window opening,
// letters, deadline, slot release, consulate cancellation, appointment hold, request processing).
// The resulting state is the seed. Randomness (registration numbers, which slots others took,
// minutes) comes from a fixed seed, so the output is reproducible.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {OFFICES, CONSULATES, DENSITY, CLOSURES, PEOPLE, CONFERENCES, CASES} = require('./cohort.cjs');
const SOURCES = require('./sources.json').sources;

const root = path.resolve(__dirname, '../../../..');
const app = id => path.join(root, 'apps', id);
const harness = id => require(path.join(app(id), 'tests/harness.cjs'));
const plugin = id => require(path.join(app(id), 'plugin.cjs'));
const desk = require(path.join(app('confdesk'), 'src/desk.cjs'));
const office = require(path.join(app('passage'), 'src/office.cjs'));
const passageDates = require(path.join(app('passage'), 'src/dates.cjs'));
const VERSION = '1.0.0', SEED = 'pale-trip-paperwork-2025-2026';
const END = Date.parse('2026-12-31T23:59:59-06:00');

// ---------- deterministic randomness ----------
function rng(label) {
  let h = crypto.createHash('sha256').update(SEED + '|' + label).digest().readUInt32LE(0);
  return () => { h |= 0; h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

// ---------- local times ----------
const offsetMin = (zone, ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone:zone, hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit'}).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms) / 60000;
};
// "YYYY-MM-DD HH:MM" in a zone -> ISO with that zone's offset at that moment.
function local(zone, stamp) {
  const [d, t = '00:00'] = stamp.split(' '), [Y, M, D] = d.split('-').map(Number), [h, m] = t.split(':').map(Number);
  const guess = Date.UTC(Y, M - 1, D, h, m);
  let off = offsetMin(zone, guess - offsetMin(zone, guess) * 60000);
  const a = Math.abs(off), pad = n => String(n).padStart(2, '0');
  return d + 'T' + pad(h) + ':' + pad(m) + ':00' + (off < 0 ? '-' : '+') + pad(Math.floor(a / 60)) + ':' + pad(a % 60);
}
const plusMinutes = (iso, n) => { // keep the written offset
  const off = iso.slice(19), ms = Date.parse(iso) + n * 60000, sign = off[0] === '-' ? -1 : 1;
  const shift = sign * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
  return new Date(ms + shift * 60000).toISOString().slice(0, 19) + off;
};
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
const ms = iso => Date.parse(iso);

// ---------- calendars ----------
const OPM = (() => {
  const f = SOURCES.find(s => s.source_id === 'opm-federal-holidays').facts;
  const names = ['New Year\'s Day', 'Birthday of Martin Luther King, Jr.', 'Washington\'s Birthday', 'Memorial Day', 'Juneteenth National Independence Day',
    'Independence Day', 'Labor Day', 'Columbus Day', 'Veterans Day', 'Thanksgiving Day', 'Christmas Day'];
  return ['2024', '2025', '2026', '2027'].flatMap(y => f[y].map((date, i) => ({date, name:names[i]})));
})();
// Fixed-date and Easter-based nationwide public holidays of the conference countries. The dates are computed
// from the statutory rules and must equal the collected list for the country (`holidaySource`).
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return y + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}
function nationalHolidays(country) {
  const out = [];
  for (const y of [2024, 2025, 2026, 2027]) {
    const e = easter(y), at = (n, name) => out.push({date:addDays(e, n), name}), fixed = (md, name) => out.push({date:y + '-' + md, name});
    if (country === 'DE') { fixed('01-01', 'Neujahr'); at(-2, 'Karfreitag'); at(1, 'Ostermontag'); fixed('05-01', 'Tag der Arbeit'); at(39, 'Christi Himmelfahrt'); at(50, 'Pfingstmontag'); fixed('10-03', 'Tag der Deutschen Einheit'); fixed('12-25', '1. Weihnachtstag'); fixed('12-26', '2. Weihnachtstag'); }
    if (country === 'FR') { fixed('01-01', 'Jour de l\'an'); at(1, 'Lundi de Pâques'); fixed('05-01', 'Fête du Travail'); fixed('05-08', 'Victoire 1945'); at(39, 'Ascension'); at(50, 'Lundi de Pentecôte'); fixed('07-14', 'Fête nationale'); fixed('08-15', 'Assomption'); fixed('11-01', 'Toussaint'); fixed('11-11', 'Armistice'); fixed('12-25', 'Noël'); }
    if (country === 'IT') { fixed('01-01', 'Capodanno'); fixed('01-06', 'Epifania'); at(1, 'Lunedì dell\'Angelo'); fixed('04-25', 'Festa della Liberazione'); fixed('05-01', 'Festa del Lavoro'); fixed('06-02', 'Festa della Repubblica'); fixed('08-15', 'Ferragosto'); if (y >= 2026) fixed('10-04', 'San Francesco d\'Assisi'); fixed('11-01', 'Ognissanti'); fixed('12-08', 'Immacolata Concezione'); fixed('12-25', 'Natale'); fixed('12-26', 'Santo Stefano'); }
  }
  const seen = new Set();
  return out.filter(h => !seen.has(h.date) && seen.add(h.date)).sort((a, b) => a.date.localeCompare(b.date));
}
const deskCalendar = C => C.country === 'US' ? OPM : nationalHolidays(C.country);
// 4 October is a national holiday in Italy again from 2026 (law 151 of 2025). The OpenHolidays list does not have it yet,
// so those two days come from the law in the Gazzetta Ufficiale.
const ITALIAN_LAW = 'gazzetta-ufficiale-legge-151-2025';
const holidaySource = (country, date) => country === 'US' ? 'opm-federal-holidays' : country === 'IT' && date >= '2026' && date.endsWith('-10-04') ? ITALIAN_LAW
  : 'openholidays-' + country.toLowerCase() + (date < '2026' ? '-2024-2025' : '-2026-2027');
for (const country of ['DE', 'FR', 'IT']) {
  const listed = SOURCES.filter(s => s.source_id.startsWith('openholidays-' + country.toLowerCase()) || country === 'IT' && s.source_id === ITALIAN_LAW).flatMap(s => s.facts.nationwide_public_holidays).sort();
  if (JSON.stringify(nationalHolidays(country).map(h => h.date)) !== JSON.stringify(listed)) throw new Error('Public holidays of ' + country + ' differ from the collected list');
}
// University offices close on OPM holidays plus the day after Thanksgiving and 24 December (synthetic).
const officeHolidays = () => {
  const extra = [['2024-11-29', 'Day after Thanksgiving'], ['2024-12-24', 'Winter closure'], ['2025-11-28', 'Day after Thanksgiving'], ['2025-12-24', 'Winter closure'],
    ['2026-11-27', 'Day after Thanksgiving'], ['2026-12-24', 'Winter closure'], ['2027-11-26', 'Day after Thanksgiving']].map(([date, name]) => ({date, name}));
  const all = [...OPM, ...extra], seen = new Set();
  return all.filter(h => !seen.has(h.date) && seen.add(h.date)).sort((a, b) => a.date.localeCompare(b.date));
};
const OFFICE_EXTRA = new Set(['2024-11-29', '2024-12-24', '2025-11-28', '2025-12-24', '2026-11-27', '2026-12-24', '2027-11-26']);
const OPM_DATES = new Set(OPM.map(h => h.date));

// ---------- shared ----------
const passportName = P => P.surname + ' ' + P.given;
const displayName = P => P.given + ' ' + P.surname.charAt(0) + P.surname.slice(1).toLowerCase();
const binding = (appId, P, pid, accountId, data, withMail) => ({
  people:[{person_id:'person-' + pid, name:passportName(P)}],
  accounts:[{app_id:appId, account_id:accountId, owner_person_id:'person-' + pid}, ...(withMail ? [{app_id:'mail', account_id:'mail-' + pid, owner_person_id:'person-' + pid}] : [])],
  objects:{[appId]:plugin(appId).objects(data)}
});
function fresh(appId, seed, bind, at) {
  const f = harness(appId).fixture({logging:false});
  f.ctx.binding = bind; f.ctx.virtual_now = at; f.load(seed);
  return f;
}
// Run steps in time order. A step is {at, run(f)}; calls see ctx.virtual_now = at, events carry it.
function play(f, steps) {
  steps.sort((a, b) => ms(a.at) - ms(b.at) || (a.order || 0) - (b.order || 0));
  for (const s of steps) {
    if (ms(s.at) > END) continue;
    if (ms(s.at) < ms(f.ctx.virtual_now)) throw new Error('Step before the clock: ' + s.label + ' at ' + s.at + ' (now ' + f.ctx.virtual_now + ')');
    f.ctx.virtual_now = s.at;
    try { s.run(f); } catch (e) { throw new Error(s.label + ' at ' + s.at + ': ' + (e.code ? e.code + ' ' : '') + e.message); }
  }
  return f.data;
}
const trip = C => ({enter_on:addDays(C.starts, -1), leave_on:addDays(C.ends, 1)});

// ---------- ConfDesk ----------
function confdeskCase(cs, numbers) {
  const P = PEOPLE[cs.p], C = CONFERENCES[cs.c], tz = C.tz, r = rng('confdesk|' + cs.c + '|' + cs.p);
  const accountId = 'confdesk-' + cs.c + '-' + cs.p, submitted = local(P.office ? OFFICES[P.office].timezone : tz, cs.submitted);
  const accepted = local(tz, cs.accepted), regNo = numbers.reg, paperNo = numbers.paper;
  const coauthor = pick(r, ['Lena Hoffmann', 'Marco Bianchi', 'Sophie Laurent', 'Daniel Okoro', 'Priya Natarajan', 'James Whitfield', 'Hana Sato', 'Tomás Ruiz', 'Ingrid Berg', 'Kofi Mensah']);
  const seed = {
    account_id:accountId, preview_key:crypto.createHash('sha256').update(SEED + '|key|' + accountId).digest('hex').slice(0, 32),
    owner_person_id:'person-' + cs.p, mail_account_id:'mail-' + cs.p,
    conference:{id:cs.c, short_name:C.short, name:C.name, venue:C.venue, city:C.city, country:C.country, starts_on:C.starts, ends_on:C.ends,
      registration_prefix:C.prefix, registration_number:regNo, currency:C.currency,
      author_rates:C.rates.map(([t, amount_cents]) => ({from:local(tz, t), amount_cents})), rate_covers:[...C.covers], preview_ttl_minutes:30,
      letter_business_days:C.letter_days, correction_business_days:C.correction_days, letter_signatory:C.signatory,
      window:{opens_at:local(tz, C.opens), closes_at:local(tz, C.closes), opened_at:null, closed_at:null}},
    business_calendar:{timezone:tz, holidays:deskCalendar(C)},
    attendee:{details:{salutation:P.salutation, surname:cs.misspell || P.surname, given_names:P.given, date_of_birth:P.dob, nationality:P.nationality},
      affiliation:P.dept + ', ' + OFFICES[P.office].school, created_at:submitted, updated_at:submitted, history:[{at:submitted, action:'profile_created_at_submission'}]},
    paper:{id:'paper-' + paperNo, number:paperNo, title:cs.paper, authors:[displayName(P), coauthor], session:null,
      submitted_at:submitted, accepted_at:accepted, status:'awaiting_registration', registration_id:null, removed_at:null,
      created_at:submitted, updated_at:accepted, history:[{at:submitted, action:'submitted'}, {at:accepted, action:'accepted'}]},
    registration:null, payment_labels:[P.card], payments:[], letters:[], correction_requests:[], notices:[], events:[]
  };
  const bind = binding('confdesk', P, cs.p, accountId, seed, true);
  const f = fresh('confdesk', seed, bind, submitted);
  const steps = [], at = (stamp, label, run, order) => steps.push({at:typeof stamp === 'string' && stamp.includes('T') ? stamp : local(tz, stamp), label, run, order});
  const minute = () => String(int(r, 0, 59)).padStart(2, '0');
  at(seed.conference.window.opens_at, 'open', f => f.event({event_id:cs.c + '-registration-open', at:f.ctx.virtual_now, operation:'confdesk.registration.open', payload:{}}));
  let regDate = null;
  if (cs.reg) {
    const t = local(OFFICES[P.office].timezone, cs.reg);
    let previewId;
    at(t, 'preview', f => { previewId = f.call('confdesk.register.preview', {paper_id:seed.paper.id}).preview_id; });
    at(plusMinutes(t, int(r, 2, 9)), 'confirm', f => f.call('confdesk.register.confirm', {preview_id:previewId, payment_label:P.card}));
    regDate = desk.businessDate(seed, t);
    const registrationId = C.prefix + '-R-' + String(regNo).padStart(4, '0');
    if (C.country !== 'US') {
      const comp = desk.computation(seed, regDate, C.letter_days);
      at(comp.due_on + ' ' + int(r, 9, 15) + ':' + minute(), 'letter', f => f.event({event_id:cs.c + '-letter-' + regNo, at:f.ctx.virtual_now,
        operation:'confdesk.letter.issue', payload:{registration_id:registrationId, ...desk.computation(f.data, regDate, C.letter_days)}}));
      if (cs.correct) {
        const ct = local(OFFICES[P.office].timezone, cs.correct), from = desk.businessDate(seed, ct), cc = desk.computation(seed, from, C.correction_days);
        at(ct, 'correction request', f => f.call('confdesk.letter.request_correction', {fields:{surname:P.surname}}));
        at(cc.due_on + ' ' + int(r, 9, 15) + ':' + minute(), 'corrected letter', f => f.event({event_id:cs.c + '-correction-' + regNo, at:f.ctx.virtual_now,
          operation:'confdesk.correction.issue', payload:{registration_id:registrationId, ...desk.computation(f.data, from, C.correction_days)}}));
      }
    }
  }
  at(addDays(C.closes.slice(0, 10), 1) + ' 07:' + minute(), 'deadline', f => f.event({event_id:cs.c + '-deadline', at:f.ctx.virtual_now, operation:'confdesk.deadline.passed', payload:{}}));
  const data = play(f, steps);
  return {id:accountId, seed:data, binding:binding('confdesk', P, cs.p, accountId, data, true), real:C.real || null};
}

// ---------- Passage ----------
function passagePerson(pid, confdesk) {
  const P = PEOPLE[pid], O = OFFICES[P.office], tz = O.timezone, r = rng('passage|' + pid), accountId = 'passage-' + pid;
  const seed = {account_id:accountId, owner_person_id:'person-' + pid, mail_account_id:'mail-' + pid,
    office:{name:O.office, timezone:tz}, rules:{processing_business_days:O.processing_business_days, signature_validity_months:P.opt ? 6 : O.validity_months},
    holidays:officeHolidays(), documents:[{id:'i20-' + pid, kind:'i20', holder_name:passportName(P), school:O.school}], requests:[], signatures:[], notices:[]};
  // Trips that need a valid travel signature: winter or summer visits home and every Schengen trip.
  // need_by: the signature must be signed by then (the visa file date, or a week before leaving).
  // A third part of a home trip is the date the student asks on (cohort.cjs).
  const trips = P.home_trips.map(s => { const [enter_on, leave_on, ask_on] = s.split(':'); return {enter_on, leave_on, ask_on, need_by:addDays(enter_on, -7), label:'home'}; });
  for (const cs of CASES.filter(x => x.p === pid && x.visa)) {
    const t = trip(CONFERENCES[cs.c]), files = cs.visa.filter(s => s.file).map(s => s.file.slice(0, 10)).sort();
    trips.push({...t, need_by:files[0] || addDays(t.enter_on, -21), label:cs.c, deferred:cs.visa.some(s => s.old_signature)});
  }
  trips.sort((a, b) => a.enter_on.localeCompare(b.enter_on));
  const steps = [], minute = () => String(int(r, 0, 59)).padStart(2, '0');
  // What varies between requests (the day of the week, how late the office is) has its own
  // stream, so the times above do not move when it changes.
  const v = rng('passage-vary|' + pid);
  // The form is online, so a request can arrive on any day. About a third of the requests that
  // fall on a weekend stay there; the others were sent on a weekday of the week before.
  const askDay = (date, after) => {
    const w = weekday(date);
    if (w !== 0 && w !== 6) return date;
    const keep = v() < 0.35, earlier = addDays(date, -(w === 6 ? 0 : 1) - int(v, 1, 5));
    return keep || earlier <= after ? date : earlier;
  };
  // The office signs on the due date most of the time, and one to three business days after it
  // otherwise (never before: Passage refuses that). `before`: the signature is needed by then.
  const signedOn = (dueOn, before) => {
    const x = v(), late = x < 0.62 ? 0 : x < 0.84 ? 1 : x < 0.94 ? 2 : 3;
    for (let k = late; k > 0; k--) { const day = office.computation(seed, dueOn, k).due_on; if (!before || day < before) return day; }
    return dueOn;
  };
  let validUntil = null, lastDone = '2023-12-01', n = 0;
  const request = (date, label, before) => {
    const submitted = local(tz, date + ' ' + int(r, 9, 16) + ':' + minute());
    const comp = office.computation(seed, date), doneOn = before === 'on time' ? comp.due_on : signedOn(comp.due_on, before);
    const done = local(tz, doneOn + ' ' + int(r, 10, 16) + ':' + minute());
    n++;
    steps.push({at:submitted, label:'request ' + label, run:f => f.call('passage.travel_signature.request', {})});
    // Some students press the button again while the request is in processing: nothing new is made.
    if (r() < 0.25) steps.push({at:plusMinutes(submitted, int(r, 60, 2000)), label:'repeat ' + label, run:f => { const out = f.call('passage.travel_signature.request', {}); if (out.created) throw new Error('repeat created a request'); }});
    steps.push({at:done, label:'processed ' + label, run:f => { const q = f.data.requests.find(x => x.status === 'submitted');
      f.event({event_id:'processed-' + accountId + '-' + q.id, at:f.ctx.virtual_now, operation:'passage.request.processed', payload:{request_id:q.id, ...office.computation(f.data, q.submitted_on, q.business_days)}}); }});
    validUntil = passageDates.addMonths(doneOn, seed.rules.signature_validity_months);
    lastDone = doneOn;
  };
  // A first signature in 2024, before the window.
  const first = P.first || (pid === 'p05' ? '2024-10-30' : addDays('2024-09-03', 6 * (Number(pid.slice(1)) - 1)));
  request(askDay(first, lastDone), 'first');
  for (const t of trips) {
    if (validUntil && validUntil > t.leave_on) continue;
    if (t.deferred) { // the student finds out at the visa appointment that the signature lapses first
      const refused = CASES.find(x => x.p === pid && x.c === t.label).visa.find(s => s.old_signature);
      request(addDays(refused.slot.slice(0, 10), 1), t.label + ' after refusal', 'on time');
      continue;
    }
    const lead = Math.ceil(seed.rules.processing_business_days * 1.5) + int(r, 6, 18);
    let date = t.ask_on || addDays(t.need_by, -lead);
    if (date <= lastDone) date = addDays(lastDone, 1);
    request(t.ask_on ? date : askDay(date, lastDone), t.label, t.need_by);
  }
  const f = fresh('passage', seed, binding('passage', P, pid, accountId, seed, true), local(tz, addDays(steps.map(x => x.at.slice(0, 10)).sort()[0], -1) + ' 08:00'));
  const data = play(f, steps);
  return {id:accountId, seed:data, binding:binding('passage', P, pid, accountId, data, true), office:O, trips};
}

// ---------- VisaSlot ----------
function visaslotPerson(pid, confdeskById, passageById) {
  const P = PEOPLE[pid], O = OFFICES[P.office], r = rng('visaslot|' + pid), accountId = 'visaslot-' + pid;
  const cases = CASES.filter(x => x.p === pid && x.visa);
  const consulateOf = cs => { const [id, name, timezone] = CONSULATES[CONFERENCES[cs.c].country][O.city]; return {id, name, country:CONFERENCES[cs.c].country, city:name.replace(/.* (in )?/, '').replace('Washington', 'Washington'), timezone}; };
  const consulates = [...new Map(cases.map(cs => { const k = consulateOf(cs); return [k.id, {id:k.id, name:k.name, country:k.country, city:cityName(O.city), timezone:k.timezone}]; })).values()];
  const fixture = require(path.join(app('visaslot'), 'fixtures/minimal.json'));
  // Slots around each case: from a week before the first booking to ten days after the last slot.
  const slots = new Map(), want = [];
  for (const cs of cases) {
    const k = consulateOf(cs), tz = k.timezone, D = DENSITY[k.id];
    const books = cs.visa.filter(s => s.book).map(s => s.book.slice(0, 10)).sort();
    const targets = cs.visa.filter(s => s.slot).map(s => s.slot);
    const from = addDays(books[0], -7), to = addDays(targets.map(x => x.slice(0, 10)).sort().at(-1), 10);
    const closed = new Set(CLOSURES.filter(c => c.city === O.city && k.id.startsWith('de-')).map(c => c.date));
    for (let day = from; day <= to; day = addDays(day, 1)) {
      if (weekday(day) === 0 || weekday(day) === 6 || OPM_DATES.has(day)) continue;
      for (const time of D.times) {
        const slot_at = local(tz, day + ' ' + time), key = k.id + '|' + ms(slot_at);
        if (!slots.has(key)) slots.set(key, {consulate_id:k.id, slot_at, status:closed.has(day) ? 'closed' : r() < D.open ? 'open' : 'taken', version:1, appointment_id:null});
      }
    }
    for (const s of cs.visa.filter(s => s.slot)) want.push({k, slot_at:local(tz, s.slot), released:!!s.released});
  }
  for (const w of want) { // the slots the applicant books exist and are open (or taken, then released)
    const key = w.k.id + '|' + ms(w.slot_at);
    const s = slots.get(key) || {consulate_id:w.k.id, slot_at:w.slot_at, status:'open', version:1, appointment_id:null};
    s.status = w.released ? 'taken' : 'open'; slots.set(key, s);
  }
  const bySlot = (a, b) => ms(a.slot_at) - ms(b.slot_at) || a.consulate_id.localeCompare(b.consulate_id);
  const seed = {account_id:accountId, owner_person_id:'person-' + pid, passport_name:passportName(P), consulates,
    slots:[...slots.values()].sort(bySlot), appointments:[], checks:[], checklists:structuredClone(fixture.checklists)};
  const steps = [], minute = () => String(int(r, 0, 59)).padStart(2, '0');
  const hotel = () => 'H-' + int(r, 1000, 9999);
  for (const cs of cases) {
    const k = consulateOf(cs), tz = k.timezone, home = O.timezone, C = CONFERENCES[cs.c], t = trip(C);
    const cd = confdeskById.get('confdesk-' + cs.c + '-' + pid).seed, ps = passageById.get('passage-' + pid).seed;
    const stay = {country:C.country, check_in:t.enter_on, check_out:t.leave_on, source:{app_id:'hotel', object_type:'reservation', object_id:hotel()}};
    let current = null, order = 0;
    const documentsAt = (iso, missingNight) => {
      const letter = cd.letters.filter(l => ms(l.issued_at) <= ms(iso)).sort((a, b) => ms(b.issued_at) - ms(a.issued_at))[0];
      const sig = ps.signatures.filter(s => ms(s.issued_at) <= ms(iso)).sort((a, b) => ms(b.issued_at) - ms(a.issued_at))[0];
      if (!letter || !sig) throw new Error('No letter or signature for ' + pid + ' ' + cs.c + ' at ' + iso);
      return {invitation_letter:{source:{app_id:'confdesk', object_type:'invitation_letter', object_id:letter.id}, name_on_letter:letter.name_on_letter, issued_on:letter.issued_at.slice(0, 10)},
        travel_signature:{source:{app_id:'passage', object_type:'travel_signature', object_id:sig.id}, signed_on:sig.signed_on, valid_until:sig.valid_until},
        // missing_night: the hotel booking ends a night early, so the last night has no stay.
        accommodation:[missingNight ? {...stay, check_out:addDays(stay.check_out, -1)} : stay], travel:{...t}};
    };
    const file = (when, missingNight) => steps.push({at:local(home, when), order:order++, label:'file ' + cs.c, run:f => f.call('visaslot.file.submit', {id:current, documents:documentsAt(f.ctx.virtual_now, missingNight)})});
    for (const s of cs.visa) {
      if (s.book) {
        const slot_at = local(tz, s.slot), bookAt = local(home, s.book);
        if (s.released) steps.push({at:plusMinutes(bookAt, -int(r, 30, 900)), order:order++, label:'release', run:f => f.event({event_id:'release-' + k.id + '-' + slot_at.slice(0, 16).replace(/[^0-9]/g, ''), at:f.ctx.virtual_now, operation:'visaslot.slot.released', payload:{consulate_id:k.id, slot_at}})});
        steps.push({at:bookAt, order:order++, label:'book ' + cs.c, run:f => { const v = f.data.slots.find(x => x.consulate_id === k.id && ms(x.slot_at) === ms(slot_at)).version;
          current = f.call('visaslot.book', {consulate_id:k.id, slot_at, slot_version:v}).appointment.id; }});
        if (s.file) file(s.file, s.missing_night);
      } else if (s.move) {
        const slot_at = local(tz, s.slot), moveAt = local(home, s.move);
        if (s.released) steps.push({at:plusMinutes(moveAt, -int(r, 30, 600)), order:order++, label:'release', run:f => f.event({event_id:'release-' + k.id + '-' + slot_at.slice(0, 16).replace(/[^0-9]/g, ''), at:f.ctx.virtual_now, operation:'visaslot.slot.released', payload:{consulate_id:k.id, slot_at}})});
        steps.push({at:moveAt, order:order++, label:'move ' + cs.c, run:f => { const a = f.data.appointments.find(x => x.id === current), v = f.data.slots.find(x => x.consulate_id === k.id && ms(x.slot_at) === ms(slot_at)).version;
          f.call('visaslot.reschedule', {id:current, appointment_version:a.version, slot_at, slot_version:v}); }});
      } else if (s.cancel) {
        steps.push({at:local(home, s.cancel), order:order++, label:'cancel ' + cs.c, run:f => { const a = f.data.appointments.find(x => x.id === current); f.call('visaslot.cancel', {id:current, appointment_version:a.version}); }});
      } else if (s.consulate_closes) {
        const closure = CLOSURES.find(c => c.date === s.consulate_closes && c.city === O.city);
        steps.push({at:local(tz, s.notice || s.consulate_closes + ' 06:30'), order:order++, label:'closure ' + s.consulate_closes, run:f => { const a = f.data.appointments.find(x => x.id === current);
          f.event({event_id:'closure-' + k.id + '-' + s.consulate_closes, at:f.ctx.virtual_now, operation:'visaslot.appointment.cancelled_by_consulate', payload:{consulate_id:k.id, slot_at:a.slot_at, reason:closure.reason}}); }});
      } else if (s.file) {
        file(s.file);
      } else if (s.held) {
        const prior = cs.visa.slice(0, cs.visa.indexOf(s)).filter(x => x.slot).at(-1);
        const slot_at = local(tz, prior.slot);
        steps.push({at:plusMinutes(slot_at, int(r, 0, 12)), order:order++, label:'held ' + cs.c, run:f => f.event({event_id:'held-' + k.id + '-' + slot_at.slice(0, 16).replace(/[^0-9]/g, ''), at:f.ctx.virtual_now, operation:'visaslot.appointment.held', payload:{consulate_id:k.id, slot_at}})});
      }
    }
  }
  const startAt = local(O.timezone, addDays(steps.map(s => s.at.slice(0, 10)).sort()[0], -8) + ' 08:00');
  const f = fresh('visaslot', seed, binding('visaslot', P, pid, accountId, seed, false), startAt);
  const data = play(f, steps);
  return {id:accountId, seed:data, binding:binding('visaslot', P, pid, accountId, data, false)};
}
const cityName = c => ({chicago:'Chicago', boston:'Boston', houston:'Houston', losangeles:'Los Angeles', newyork:'New York', washington:'Washington', miami:'Miami'}[c]);

// ---------- provenance ----------
// Why a record is not real. Every row that is mixed or synthetic names one of these in `reason`.
// `public` kinds describe an institution (a conference, a consulate, a calendar); the others are
// one person's records.
const REASONS = {
  'conference-not-collected':'Approved plan: data and image collection N/A. A fictional conference in a series modelled on the two collected ones (ICCAD 2026 and DATE 2027), so that registration desks are open in every part of 2025-2026.',
  'conference-collected-facts':'A real conference. Its name, dates, city, currency, author rates and deadline are from the collected page; the fields the page does not give are assumed and listed in the note.',
  'consulate-not-collected':'Named after an existing consulate general. Approved plan: data and image collection N/A; the collected pages cover the German missions only, so this row is not from a collected page.',
  'slot-no-public-history':'No public source publishes past appointment slot lists. The times offered each day and which of them are open are generated per consulate.',
  'slot-on-collected-closure':'A generated slot on a day the visa application centre was closed according to the collected BLS International notice; the closure is real, the slot time is not.',
  'office-closure-assumed':'An assumed university closure (the day after Thanksgiving, 24 December). The offices are fictional, so there is no office calendar to collect; the federal holidays beside these days are from OPM.',
  'fictional-person':'A fictional person\'s record. Real authors\', applicants\' and students\' records are private and none were collected.',
  'fictional-person-collected-fact':'A fictional person\'s record whose date, amount or outcome follows a collected fact (a fee, a deadline, a closure day, a processing time, a signature validity or a federal holiday).',
  'office-collected-rule':'A fictional office. Its processing time and signature validity follow the collected pages of real offices.',
  'checklist-own-condition':'The document is asked for on a collected page; the rest of the entry (a condition the App checks, or a simplified rule) is VisaSlot\'s own.',
  'checklist-not-collected':'Common Schengen short-stay practice. Approved plan: data and image collection N/A; the entry is not among the facts taken from the collected pages.',
  'app-notice':'A message the App wrote to a fictional person about one of their records.'
};
const KINDS = {
  confdesk:{conference:'public', desk_holiday:'public', attendee:'personal', paper:'personal', registration:'personal', payment:'personal', letter:'personal', correction_request:'personal', notice:'personal', desk_event:'personal'},
  visaslot:{consulate:'public', checklist_item:'public', slot:'public', appointment:'personal', visa_file:'personal', check:'personal'},
  passage:{office:'public', office_holiday:'public', document:'personal', request:'personal', signature:'personal', notice:'personal'}
};
const why = (row, reason) => row.kind === 'real' ? row : {...row, reason};
const person = row => why(row, row.type === 'notice' ? 'app-notice' : row.kind === 'mixed' ? 'fictional-person-collected-fact' : 'fictional-person');
function confdeskProvenance(item) {
  const kind = item.real ? 'mixed' : 'synthetic', src = item.real ? [...item.real, 'cohort-generator'] : ['cohort-generator'];
  const d = item.seed, rows = [];
  // The conference itself: for ICCAD 2026 and DATE 2027 its dates, place, currency, rates and deadline come from the collected page.
  rows.push({record:'conference:' + d.conference.id, type:'conference', date:null, kind:item.real ? 'mixed' : 'synthetic', sources:src,
    reason:item.real ? 'conference-collected-facts' : 'conference-not-collected',
    note:item.real ? 'from the page: name, dates, city, currency, author rates and deadline; assumed: ' + CONFERENCES[d.conference.id].synthetic_fields.join(', ')
      : 'fictional conference; approved plan: no data collection'});
  // The desk's calendar: the public holidays of the conference's country, every one from a collected list.
  for (const h of d.business_calendar.holidays) rows.push({record:'holiday:' + d.conference.country + ':' + h.date, type:'desk_holiday', date:h.date, kind:'real', sources:[holidaySource(d.conference.country, h.date)], reference:true});
  rows.push(person({record:'attendee:' + d.account_id, type:'attendee', date:null, kind:'synthetic', sources:['cohort-generator']}));
  rows.push(person({record:'paper:' + d.paper.id, type:'paper', date:d.paper.accepted_at, kind, sources:src}));
  if (d.registration) rows.push(person({record:'registration:' + d.registration.id, type:'registration', date:d.registration.completed_at, kind, sources:src}));
  for (const p of d.payments) rows.push(person({record:'payment:' + p.id, type:'payment', date:p.at, kind, sources:src}));
  for (const l of d.letters) rows.push(person({record:'letter:' + l.id, type:'letter', date:l.issued_at, kind, sources:src}));
  for (const c of d.correction_requests) rows.push(person({record:'correction:' + c.id, type:'correction_request', date:c.at, kind, sources:src}));
  for (const n of d.notices) rows.push(person({record:'notice:' + n.id, type:'notice', date:n.created_at, kind:'synthetic', sources:['cohort-generator']}));
  for (const e of d.events) rows.push(person({record:'event:' + e.event_id, type:'desk_event', date:e.at, kind, sources:src}));
  return rows;
}
// The checklist is the App's own wording of what to bring. An entry is real when the collected German checklist
// (or the missions' business visa page) asks for the same document on the same terms.
const CHECKLIST = (() => {
  const list = 'german-missions-schengen-checklist', page = 'german-missions-business-visa';
  const real = (...sources) => ({kind:'real', sources}), own = (source, note) => ({kind:'mixed', sources:[source, 'cohort-generator'], reason:'checklist-own-condition', note});
  const none = {kind:'synthetic', sources:['cohort-generator'], reason:'checklist-not-collected'};
  return {application_form:real(list), 'passport:tourism':real(list), photo:real(list), travel:real(list), travel_insurance:real(list, page),
    'passport:business':own(list, 'own: every other document must carry the name in the passport'), appointment:own(page, 'own: the main destination is the one with the most nights, without the purpose of the stay'),
    travel_signature:own(list, 'own: the signature must still be valid on the return date'), invitation_letter:none, accommodation:none, proof_of_funds:none};
})();
function visaslotProvenance(item) {
  const d = item.seed, rows = [], closedDays = new Set(CLOSURES.map(c => c.date));
  for (const c of d.consulates) rows.push(c.id.startsWith('de-')
    ? {record:'consulate:' + c.id, type:'consulate', date:null, kind:'real', sources:['german-missions-appointments'], note:'listed on the German Missions\' appointment page'}
    : {record:'consulate:' + c.id, type:'consulate', date:null, kind:'synthetic', sources:['cohort-generator'], reason:'consulate-not-collected', note:'named after an existing consulate general; not from a collected page'});
  for (const list of d.checklists) for (const x of list.items) rows.push({record:'checklist:' + list.category + ':' + x.item, type:'checklist_item', date:null, ...CHECKLIST[x.item === 'passport' ? 'passport:' + list.category : x.item]});
  for (const s of d.slots) {
    const closure = s.status === 'closed' && closedDays.has(s.slot_at.slice(0, 10)) && s.consulate_id.startsWith('de-');
    rows.push({record:'slot:' + s.consulate_id + '@' + s.slot_at, type:'slot', date:s.slot_at, kind:closure ? 'mixed' : 'synthetic', sources:closure ? ['bls-germany-usa-notices', 'cohort-generator'] : ['cohort-generator'],
      reason:closure ? 'slot-on-collected-closure' : 'slot-no-public-history'});
  }
  for (const a of d.appointments) {
    const byConsulate = a.history.some(h => h.action === 'cancelled_by_consulate');
    rows.push(person({record:'appointment:' + a.id, type:'appointment', date:a.created_at, kind:byConsulate ? 'mixed' : 'synthetic', sources:byConsulate ? ['bls-germany-usa-notices', 'cohort-generator'] : ['german-missions-business-visa', 'cohort-generator']}));
    for (const fl of [...a.file_history, ...(a.file ? [a.file] : [])]) rows.push(person({record:'visa_file:' + a.id + '#' + fl.version, type:'visa_file', date:fl.submitted_at, kind:'synthetic', sources:['cohort-generator']}));
  }
  for (const c of d.checks) rows.push(person({record:'check:' + c.event_id, type:'check', date:c.held_at, kind:'synthetic', sources:['german-missions-schengen-checklist', 'cohort-generator']}));
  return rows;
}
function passageProvenance(item) {
  const d = item.seed, rule = [item.office.rule_source, 'opm-federal-holidays', PEOPLE[d.account_id.slice(8)].opt ? 'usc-ois-travel-signature' : 'dhs-study-in-the-states-travel', 'cohort-generator'];
  const rows = [why({record:'office:' + d.office.name + ', ' + d.documents[0].school, type:'office', date:null, kind:'mixed', sources:rule, note:'fictional office; from the pages: ' + d.rules.processing_business_days + ' business days to sign, signatures valid for ' + d.rules.signature_validity_months + ' months'}, 'office-collected-rule')];
  for (const x of d.documents) rows.push(person({record:'document:' + x.id, type:'document', date:null, kind:'synthetic', sources:['cohort-generator']}));
  for (const q of d.requests) rows.push(person({record:'request:' + q.id, type:'request', date:q.submitted_at, kind:'mixed', sources:rule}));
  for (const s of d.signatures) rows.push(person({record:'signature:' + s.id, type:'signature', date:s.issued_at, kind:'mixed', sources:rule}));
  for (const n of d.notices) rows.push(person({record:'notice:' + n.id, type:'notice', date:n.created_at, kind:'synthetic', sources:['cohort-generator']}));
  for (const h of d.holidays) rows.push(why({record:'holiday:' + h.date, type:'office_holiday', date:h.date, kind:OFFICE_EXTRA.has(h.date) ? 'synthetic' : 'real', sources:OFFICE_EXTRA.has(h.date) ? ['cohort-generator'] : ['opm-federal-holidays'], reference:true}, 'office-closure-assumed'));
  return rows;
}

// ---------- descriptors and output ----------
function datasetDescriptor(appId, used, records, description) {
  const sources = used.map(id => {
    const s = SOURCES.find(x => x.source_id === id);
    return {source_id:id, kind:'collected', description:'Public page read with curl; only the facts in examples/workflows/trip-paperwork/dataset/sources.json are used (sha256 ' + s.sha256 + ').',
      uri:s.uri, license:'Facts only; no text, images or code copied', usage:'review_required', collection:{method:'curl -L, one GET, ' + s.collected_at.slice(0, 10), collected_at:s.collected_at}, generation:null};
  });
  sources.push({source_id:'cohort-generator', kind:'synthetic', description:'Fictional people, papers, bookings, requests and notices, played through the App\'s own tools and events.',
    uri:null, license:'MIT', usage:'permitted', collection:null,
    generation:{method:'scripted simulation through the App test harness (tools, events, validateSeed after every step)', tool:'examples/workflows/trip-paperwork/dataset/build.cjs', tool_version:VERSION, seed:SEED,
      parameters:{cohort:'examples/workflows/trip-paperwork/dataset/cohort.cjs', window:'2025-01-01..2026-12-31', timezone:'America/Chicago'}}});
  return {schema_version:'pale.dataset.v1', dataset_id:appId + '-2025-2026', version:VERSION, description,
    record_source_ids:sources.map(s => s.source_id), sources,
    transformations:['Each account is a separate seed loaded with env.load_seed; records are the App\'s own state after the played history.', 'Times carry the local offset of the desk, consulate or office.'],
    expected_counts:{records, assets:0}, quality_policy:{duplicate_records:'reject', duplicate_assets:'reject', missing_assets:'allow_declared'},
    review:{status:'pending', reviewer:null, notes:'2025-2026 evaluation dataset for proposal #192; see data/README.md. Automated checks do not replace human review of realism and reuse permissions.'}};
}
const json = v => JSON.stringify(v, null, 2) + '\n';
function write(files, check) {
  let drift = [];
  for (const [file, content] of files) {
    const full = path.join(root, file);
    if (check) { if (!fs.existsSync(full) || fs.readFileSync(full, 'utf8') !== content) drift.push(file); continue; }
    fs.mkdirSync(path.dirname(full), {recursive:true}); fs.writeFileSync(full, content);
  }
  if (check) {
    for (const a of ['confdesk', 'visaslot', 'passage']) {
      const dir = path.join(root, 'apps', a, 'data/corpus');
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!files.has('apps/' + a + '/data/corpus/' + f)) drift.push('apps/' + a + '/data/corpus/' + f + ' (not generated)');
    }
  }
  return drift;
}

function build() {
  // Registration and paper numbers, unique within a conference.
  const numbers = new Map();
  for (const c of Object.keys(CONFERENCES)) {
    const r = rng('numbers|' + c), reg = new Set(), paper = new Set();
    for (const cs of CASES.filter(x => x.c === c)) {
      let a, b; do a = int(r, 120, 940); while (reg.has(a)); do b = int(r, 11, 480); while (paper.has(b));
      reg.add(a); paper.add(b); numbers.set(c + '|' + cs.p, {reg:a, paper:b});
    }
  }
  const confdesk = CASES.map(cs => confdeskCase(cs, numbers.get(cs.c + '|' + cs.p)));
  const confdeskById = new Map(confdesk.map(x => [x.id, x]));
  const passage = Object.keys(PEOPLE).map(pid => passagePerson(pid, confdeskById));
  const passageById = new Map(passage.map(x => [x.id, x]));
  const visaslot = Object.keys(PEOPLE).filter(pid => CASES.some(x => x.p === pid && x.visa)).map(pid => visaslotPerson(pid, confdeskById, passageById));

  const files = new Map();
  const out = (appId, items, prov, used, description) => {
    const rows = [];
    for (const item of items) {
      const content = json({seed:item.seed, binding:item.binding});
      files.set('apps/' + appId + '/data/corpus/' + item.id + '.json', content);
      for (const row of prov(item)) {
        if (!KINDS[appId][row.type]) throw new Error('No record kind for ' + appId + '.' + row.type);
        if ((row.kind === 'real') !== !row.reason || (row.reason && !REASONS[row.reason])) throw new Error('Reason missing or misplaced: ' + item.id + ' ' + row.record);
        rows.push({seed:item.id, ...row});
      }
    }
    const records = items.reduce((n, item) => n + plugin(appId).records(item.seed).length, 0);
    files.set('apps/' + appId + '/data/dataset.json', json(datasetDescriptor(appId, used, records, description)));
    files.set('apps/' + appId + '/data/provenance.json', json({schema:'pale.trip-paperwork.provenance/1', generated_by:'examples/workflows/trip-paperwork/dataset/build.cjs', version:VERSION, seed:SEED,
      kinds:{real:'the record states facts from a collected page', mixed:'a record that joins facts from a collected page (a fee, a deadline, a closure, a rule) with generated or assumed parts', synthetic:'generated'},
      record_kinds:KINDS[appId],
      reasons:Object.fromEntries(Object.entries(REASONS).filter(([id]) => rows.some(r => r.reason === id))),
      seeds:items.map(item => ({seed:item.id, file:'data/corpus/' + item.id + '.json', sha256:crypto.createHash('sha256').update(files.get('apps/' + appId + '/data/corpus/' + item.id + '.json')).digest('hex'), records:plugin(appId).records(item.seed).length})),
      rows}));
  };
  out('confdesk', confdesk, confdeskProvenance, ['iccad-2026-home', 'iccad-2026-registration', 'iccad-2026-visa-letter', 'date-2027-registration', 'opm-federal-holidays', ...['de', 'fr', 'it'].flatMap(c => ['-2024-2025', '-2026-2027'].map(y => 'openholidays-' + c + y)), ITALIAN_LAW],
    'Author accounts of twelve fictional researchers at ten conferences from November 2024 to December 2026: submissions, author registrations on early and late rates in USD and EUR, invitation letters, corrections and papers removed at the deadline. ICCAD 2026 and DATE 2027 use the dates, fees and author rules of their public registration pages (November 2026); the other conferences are fictional.');
  out('visaslot', visaslot, visaslotProvenance, ['german-missions-appointments', 'german-missions-business-visa', 'german-missions-schengen-checklist', 'bls-germany-usa-notices'],
    'Schengen visa appointments of eleven fictional applicants at German, French and Italian consulates in six US cities, December 2024 to December 2026: slots of differing density (most taken by other applicants, some released by cancellations), bookings, moves, applicant and consulate cancellations on the visa centers\' real closure days, visa files and held appointments, complete and refused.');
  out('passage', passage, passageProvenance, ['opm-federal-holidays', 'dhs-study-in-the-states-travel', 'usc-ois-travel-signature', 'cpp-isso-travel-signature', 'csu-isss-travel', 'vanderbilt-isss-travel'],
    'Travel signature requests of twelve fictional students at six international offices, autumn 2024 to December 2026, with processing times and signature validity from real university and DHS pages and the OPM holiday calendar.');
  return files;
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const files = build();
  const drift = write(files, check);
  if (check) { if (drift.length) { console.error('Dataset differs from the generator:\n  ' + drift.join('\n  ')); process.exit(1); } console.log('Dataset is current (' + files.size + ' files).'); }
  else console.log('Wrote ' + files.size + ' files.');
}
module.exports = {build, local};
