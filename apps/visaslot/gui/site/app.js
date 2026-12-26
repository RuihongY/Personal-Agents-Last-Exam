// VisaSlot's pages: the visa appointment site of the consulates (book an appointment, manage
// appointments, documents to bring, where to apply). Every page reads the same App state the
// Agent's MCP tools read, through the Host bridge, and every change is one of those tools.
// Slot changes by other applicants, consulate cancellations and the check at the appointment are
// Infra events: the pages show their results and cannot cause them.
import {connect, call, write, can} from '/bridge.js';

const root = document.getElementById('app');
// A record ID, or any value, as part of an address. A period is written as %2E: the Web Host serves the page only
// for addresses that do not look like a file name, and an ID may hold one.
const idPart = value => encodeURIComponent(value).replace(/\./g, '%2E');
const state = {ready:false, appointments:[], consulates:[], now:null, stamp:'', epoch:null, toast:null, error:null};

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

// ---------- words ----------
// Times are each consulate's wall clock, read from the timestamp's own offset.
const COUNTRY = {AT:'Austria', BE:'Belgium', BG:'Bulgaria', HR:'Croatia', CZ:'Czechia', DK:'Denmark', EE:'Estonia', FI:'Finland', FR:'France', DE:'Germany', GR:'Greece',
  HU:'Hungary', IS:'Iceland', IT:'Italy', LV:'Latvia', LI:'Liechtenstein', LT:'Lithuania', LU:'Luxembourg', MT:'Malta', NL:'Netherlands', NO:'Norway', PL:'Poland',
  PT:'Portugal', RO:'Romania', SK:'Slovakia', SI:'Slovenia', ES:'Spain', SE:'Sweden', CH:'Switzerland'};
const FLAGS = ['DE', 'FR', 'IT'];
const flag = (country, cls) => h('img', {class:cls || 'flag', src:'/img/flag-' + (FLAGS.includes(country) ? country : 'EU') + '.svg', alt:COUNTRY[country] || country, width:'30', height:'20'});
const utc = (key, options) => new Intl.DateTimeFormat('en-US', {timeZone:'UTC', ...options}).format(new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10))));
const day = iso => utc(iso, {weekday:'long', month:'long', day:'numeric', year:'numeric'});
const shortDay = iso => utc(iso, {weekday:'short', month:'short', day:'numeric', year:'numeric'});
const realDate = text => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text + 'T00:00:00Z')) && new Date(text + 'T00:00:00Z').toISOString().startsWith(text);
const clock = iso => { const m = /T(\d{2}):(\d{2})/.exec(iso || ''); if (!m) return ''; const hour = +m[1]; return (hour % 12 || 12) + ':' + m[2] + ' ' + (hour < 12 ? 'AM' : 'PM'); };
const when = iso => shortDay(iso) + ', ' + clock(iso);
const monthTitle = ym => utc(ym + '-01', {month:'long', year:'numeric'});
const STATUS = {booked:'Booked', held:'Held', cancelled:'Cancelled'};
const RESULT = {complete:'Documents complete', refused:'Refused: documents missing', no_appointment:'No appointment'};
const RULE = {file_submitted:'Visa file registered', consulate_competent:'Competent consulate', name_matches_passport:'Name on the letter matches the passport',
  letter_issued_by_appointment:'Letter issued by the appointment', signature_valid_through_return:'Travel signature valid through the return', covers_every_night:'A stay for every night'};
const SOURCE = {confdesk:'ConfDesk', passage:'Passage', files:'your files', hotel:'your hotel bookings', stays:'your hotel bookings'};
const shown = v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? shortDay(v) : COUNTRY[v] || v;
const missingText = m => (RULE[m.rule] || m.rule) + ': ' + (m.nights ? 'no stay for the night of ' + m.nights.map(n => shortDay(n)).join(', ') :
  'expected ' + shown(m.expected) + ', found ' + (m.found === null || m.found === undefined ? 'nothing' : shown(m.found)));
const consulate = id => state.consulates.find(c => c.id === id) || {id, name:id, country:'', city:''};

// ---------- reading the appointment system ----------
// The Agent's tools name a consulate by ID; which consulates serve the applicant comes from the
// competence rule itself, asked once for a one-night stay in each Schengen country.
async function findConsulates() {
  const found = new Map();
  await Promise.all(Object.keys(COUNTRY).map(async country => {
    const r = await call('visaslot.competence', {trip:{stays:[{country, check_in:'2030-01-01', check_out:'2030-01-02'}]}}).catch(() => null);
    for (const c of r ? r.consulates : []) found.set(c.id, c);
  }));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
// The reads are separate calls, so the consulates' records may change between them. A reading is used only when every answer
// comes from the same version (a version is {epoch, revision}); a mixed one is read again. The stamp names each
// version, so a mixed reading that is kept anyway differs from the next one and the page is drawn again.
async function together(read) {
  let answers;
  for (let tries = 0; tries < 4; tries++) {
    answers = await read();
    if (new Set(answers.map(a => JSON.stringify(a.version))).size === 1) break;
  }
  return answers;
}
async function reread() {
  if (!state.consulates.length) state.consulates = await findConsulates();
  // The second read is only for the consulate's clock (`as_of`); it asks for a range with no slots in it.
  const [list, clock] = await together(() => Promise.all([call('visaslot.appointments', {}),
    ...(state.consulates.length ? [call('visaslot.slots', {consulate_id:state.consulates[0].id, from:'2000-01-01', to:'2000-01-02'})] : [])]));
  if (clock) state.now = clock.as_of;
  Object.assign(state, {ready:true, appointments:list.items, epoch:list.version.epoch, stamp:JSON.stringify([list.version, clock && clock.version, state.now])});
}
// Why a change to an appointment was refused, in the applicant's words: the tools' own messages name the record's ID
// and its version, which the pages never show, so what happened is read from the appointment as it is now. Null
// when the appointment is as the page showed it and the refusal is about something else (the slot, the clock).
function changedSince(a, e) {
  if (e.code === 'replaced') return e.message;
  if (!['stale_version', 'invalid_state', 'not_found'].includes(e.code)) return null;
  const now = state.appointments.find(x => x.id === a.id), shows = ' The page now shows its current state.';
  if (!now) return 'This appointment is no longer in your account.';
  if (now.status === 'cancelled') return 'This appointment was cancelled in the meantime.' + shows;
  if (now.status === 'held') return 'This appointment has been held in the meantime, so it can no longer be changed.' + shows;
  if (now.slot_at !== a.slot_at) return 'This appointment was moved in the meantime, to ' + when(now.slot_at) + '.' + shows;
  if (now.version !== a.version || e.message.includes(a.id)) return 'This appointment was changed in the meantime.' + shows;
  return null;
}
// Where an appointment is shown as it is now: its own page, or the list when it is gone.
const whereNow = a => state.appointments.some(x => x.id === a.id) ? '/appointments/' + idPart(a.id) : '/appointments';
const openSlots = id => call('visaslot.slots', {consulate_id:id, from:'2000-01-01', to:'2099-12-31'});

// ---------- routes ----------
function go(url, replace) {
  if (replace) history.replaceState(null, '', url); else history.pushState(null, '', url);
  if (!replace) window.scrollTo(0, 0);
  render();
}
document.addEventListener('click', event => {
  const a = event.target.closest && event.target.closest('a[href]');
  if (!a || a.target || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || a.origin !== location.origin) return;
  event.preventDefault();
  if (a.dataset.then) focusOn = a.dataset.then;
  go(a.pathname + a.search, a.dataset.keep === 'scroll');
});
window.addEventListener('popstate', () => render());

// ---------- frame ----------
const NAV = [['/book', 'Book an Appointment'], ['/appointments', 'Manage Appointments'], ['/documents', 'Documents'], ['/where-to-apply', 'Where to Apply']];
// The booking pages open with a photograph of a city that carries the breadcrumb and the title, as BLS's do.
function frame(active, title, crumbs, content, {photo = false} = {}) {
  const toast = state.toast; state.toast = null;
  const head = h('div', {class:'page-head'},
    crumbs.length ? h('nav', {class:'crumbs', 'aria-label':'Breadcrumb'}, h('a', {href:'/'}, 'Home'), crumbs.map(([href, label]) => [h('span', {'aria-hidden':'true'}, '›'), href ? h('a', {href}, label) : h('span', {}, label)])) : null,
    h('h1', {}, title));
  return h('div', {class:'site'},
    h('header', {class:'top'}, h('div', {class:'wrap top-in'},
      h('a', {class:'logo', href:'/', 'aria-label':'VisaSlot home'}, h('img', {src:'/img/logo.svg', alt:'VisaSlot', width:'176', height:'51'})),
      h('nav', {class:'menu', 'aria-label':'Main'}, NAV.map(([href, label]) => h('a', {href, 'aria-current':active === href ? 'page' : null}, label))))),
    photo ? h('div', {class:'banner'}, h('img', {src:'/img/photos/banner-city.jpg', alt:'The skyline of Frankfurt am Main', width:'1920', height:'560'}), h('div', {class:'wrap'}, head)) : null,
    h('main', {class:'wrap body'}, photo ? null : head,
      toast ? toastNode(toast) : null, content),
    h('footer', {class:'foot'}, h('div', {class:'wrap foot-in'},
      h('div', {}, h('h2', {}, 'VisaSlot'), h('p', {}, 'Appointments for Schengen short-stay visas at the consulates that serve you. Times are each consulate\'s local time.')),
      h('div', {}, h('h2', {}, 'Appointments'), h('ul', {}, NAV.slice(0, 2).map(([href, label]) => h('li', {}, h('a', {href}, label))))),
      h('div', {}, h('h2', {}, 'Before you apply'), h('ul', {}, [...NAV.slice(2), ['/credits', 'Photo credits']].map(([href, label]) => h('li', {}, h('a', {href}, label))))))));
}
function toastNode(text) { const node = h('p', {class:'notice ok', role:'status'}, text); setTimeout(() => node.remove(), 6000); return node; }
const errorNode = text => text ? h('p', {class:'notice bad', role:'alert'}, text) : null;

// Appointments in the order they take place: consulates can be in different time zones, so the instants are compared.
const bySlot = (a, b) => Date.parse(a.slot_at) - Date.parse(b.slot_at);

// ---------- home ----------
function homePage() {
  const next = state.appointments.filter(a => a.status === 'booked').sort(bySlot)[0];
  const card = (href, img, title, text) => h('a', {class:'card', href}, h('img', {src:'/img/' + img + '.svg', alt:'', width:'72', height:'72'}), h('h3', {}, title), h('p', {}, text));
  return frame('/', 'Schengen Visa Appointments', [], [
    next ? h('section', {class:'next'}, flag(next.country, 'flag big'), h('div', {}, h('h2', {}, 'Your next appointment'),
      h('p', {}, consulate(next.consulate_id).name + ', ' + day(next.slot_at) + ' at ' + clock(next.slot_at)),
      h('p', {class:'muted'}, next.file_version ? 'A visa file is registered for it.' : 'No visa file is registered for it yet.')),
      h('a', {class:'button', href:'/appointments/' + idPart(next.id)}, 'View Appointment')) : null,
    h('section', {class:'cards'},
      card('/book', 'card-book', 'Book an Appointment', 'Choose the application center, a date and a time slot.'),
      card('/appointments', 'card-manage', 'Manage Appointments', 'Move or cancel an appointment and check its visa file.'),
      card('/documents', 'card-documents', 'Documents', 'What to bring, and what is checked at the appointment.'),
      card('/where-to-apply', 'card-where', 'Where to Apply', 'Find the consulate of your main destination.')),
    h('h2', {class:'section-title'}, 'Application Centers'),
    h('section', {class:'centers'}, state.consulates.map(c => h('a', {class:'center', href:'/book?center=' + idPart(c.id)},
      flag(c.country, 'flag big'), h('div', {}, h('h3', {}, c.name), h('p', {}, c.city + ' · ' + (COUNTRY[c.country] || c.country))), h('span', {class:'center-go'}, 'Book ›'))))]);
}

// ---------- book and reschedule ----------
function calendar(slots, ym, picked, link, today) {
  const byDay = new Map(); for (const s of slots) { const d = s.slot_at.slice(0, 10); byDay.set(d, (byDay.get(d) || 0) + 1); }
  const months = [...new Set([today.slice(0, 7), ...[...byDay.keys()].map(d => d.slice(0, 7))])].sort();
  const i = months.indexOf(ym), y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate(), cells = [];
  for (let n = 0; n < first; n++) cells.push(h('span', {class:'cal-pad'}));
  for (let d = 1; d <= days; d++) {
    const key = ym + '-' + String(d).padStart(2, '0'), open = byDay.get(key), wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    cells.push(open ? h('a', {class:'cal-day open' + (picked === key ? ' picked' : ''), href:link({month:null, date:key}), 'data-keep':'scroll', 'data-then':'date', 'aria-current':picked === key ? 'date' : null,
      'aria-label':day(key) + ', ' + open + (open === 1 ? ' time' : ' times') + ' available'}, String(d)) :
      h('span', {class:'cal-day ' + (key <= today ? 'past' : wd === 0 || wd === 6 ? 'off' : 'full'), title:key <= today ? 'Past' : wd === 0 || wd === 6 ? 'Weekend' : 'All appointments booked'}, String(d)));
  }
  const step = (to, label, text) => to ? h('a', {class:'cal-step', href:link({month:to, pick:'date'}), 'data-keep':'scroll', 'data-then':label, 'aria-label':label}, text) : h('span', {class:'cal-step off', 'aria-hidden':'true'}, text);
  return h('div', {class:'cal'},
    h('div', {class:'cal-top'}, step(months[i - 1], 'Previous month', '«'), h('strong', {}, monthTitle(ym)), step(months[i + 1], 'Next month', '»')),
    h('div', {class:'cal-grid'}, ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(w => h('span', {class:'cal-head'}, w)), cells),
    h('div', {class:'legend'}, [['open', 'Available'], ['full', 'All appointments booked'], ['picked', 'Selected day'], ['off', 'Weekly off']].map(([k, t]) => h('span', {}, h('i', {class:'key ' + k}), t))));
}
const row = (label, control, help) => h('div', {class:'form-row'}, h('span', {class:'form-label'}, label), h('div', {class:'form-control'}, control, help ? h('small', {}, help) : null));
// What the site books, and what it sends elsewhere. An appointment here is one Schengen short-stay
// application for one person; the other choices say where to go instead and offer no date.
const SERVICE = [['schengen', 'Schengen short stay (up to 90 days)'], ['national', 'National visa (more than 90 days)']];
const APPLICANT = [['individual', 'Individual'], ['family', 'Family or group']];
const ELSEWHERE = {national:'National visas, for stays of more than 90 days, are not booked on this site. Ask the consulate for a national visa appointment.',
  family:'An appointment is for one applicant. For a family or a group, choose Individual and book one appointment for each person.'};
const choice = (list, value) => list.some(([k]) => k === value) ? value : list[0][0];
// The date picker is part of the address (`pick=date`), like every other choice on the form, so a
// reload or a change in the appointment system redraws it as it was. `focusOn` moves the keyboard
// with it: into the picker when it opens, to the same arrow after a month step, and back to the date
// field when it closes or a day is chosen. A link names where the keyboard goes next in `data-then`.
let focusOn = null;
const pickerOpen = () => new URLSearchParams(location.search).get('pick') === 'date';
function closePicker() {
  const q = new URLSearchParams(location.search); q.delete('pick'); q.delete('month');
  const s = q.toString(); focusOn = 'date'; go(location.pathname + (s ? '?' + s : ''), true);
}
document.addEventListener('keydown', event => { if (event.key === 'Escape' && pickerOpen()) { event.preventDefault(); closePicker(); } });
document.addEventListener('click', event => {
  if (!pickerOpen() || !event.target.closest || event.target.closest('.date-field') || event.target.closest('a[href]')) return;
  closePicker(); focusOn = null;
});

async function bookPage(query, movingId) {
  const moving = movingId ? state.appointments.find(a => a.id === movingId) : null, epoch = state.epoch;
  if (movingId && !moving) return notFound('This appointment is not in your account.', '/appointments', 'Manage Appointments');
  if (moving && moving.status !== 'booked') return notFound('This appointment is ' + STATUS[moving.status].toLowerCase() + ', so it can no longer be moved.', '/appointments/' + idPart(moving.id), 'View Appointment');
  const base = moving ? '/appointments/' + idPart(moving.id) + '/reschedule' : '/book';
  const centerId = moving ? moving.consulate_id : query.get('center') || '';
  const center = centerId ? state.consulates.find(c => c.id === centerId) : null;
  const service = moving ? 'schengen' : choice(SERVICE, query.get('service')), applicant = moving ? 'individual' : choice(APPLICANT, query.get('applicant'));
  const elsewhere = service !== 'schengen' ? ELSEWHERE[service] : applicant !== 'individual' ? ELSEWHERE[applicant] : null;
  // Any choice closes the picker unless it says otherwise; a month shown in the picker is kept only while it is open.
  const link = change => { const q = new URLSearchParams(); const next = {center:moving ? null : centerId, service:service === 'schengen' ? null : service, applicant:applicant === 'individual' ? null : applicant,
    month:query.get('month'), date:query.get('date'), time:query.get('time'), pick:null, ...change};
    if ('date' in change && !('time' in change)) next.time = null; if (!next.pick) next.month = null;
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v); const s = q.toString(); return base + (s ? '?' + s : ''); };
  let slots = [], today = (state.now || '').slice(0, 10), failed = null;
  if (center && !elsewhere) { try { const r = await openSlots(center.id); slots = r.slots; today = r.as_of.slice(0, 10); } catch (e) { failed = e.message; } }
  const firstMonth = slots.length ? slots[0].slot_at.slice(0, 7) : today.slice(0, 7);
  const date = query.get('date'), dayOpen = date && slots.some(s => s.slot_at.startsWith(date));
  const asked = query.get('month') || '', ym = asked === today.slice(0, 7) || slots.some(s => s.slot_at.slice(0, 7) === asked) ? asked : dayOpen ? date.slice(0, 7) : firstMonth;
  const times = dayOpen ? slots.filter(s => s.slot_at.startsWith(date)) : [];
  const slot = times.find(s => s.slot_at.slice(11, 16) === query.get('time')) || null;
  // An address can name any date or time. Only open times are listed, so the page cannot tell a day that filled up from
  // one that was never open, and says what is true of both; a date or a time that does not exist is not repeated.
  const time = query.get('time'), stale = !center || elsewhere || failed || !slots.length ? null :
    date && !realDate(date) ? 'Choose a date.' : date && !dayOpen ? 'No time is open on ' + day(date) + '. Choose another date.' :
      time && dayOpen && !slot ? (/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? 'That time on ' + day(date) + ' is not available. Choose another time.' : 'Choose a time.') : null;

  const centerSelect = h('select', {name:'center', 'aria-label':'Application Center', disabled:Boolean(moving), onchange:e => go('/book' + (e.target.value ? '?center=' + idPart(e.target.value) : ''), true)},
    h('option', {value:''}, '- Select -'), state.consulates.map(c => h('option', {value:c.id}, c.name)));
  centerSelect.value = center ? center.id : '';
  const pickOne = (name, label, list, value) => {
    const node = h('select', {name, 'aria-label':label, disabled:Boolean(moving), onchange:e => go(link({[name]:e.target.value === list[0][0] ? null : e.target.value, date:null, time:null}), true)},
      list.map(([k, text]) => h('option', {value:k}, text)));
    node.value = value; return node;
  };
  const open = Boolean(center) && slots.length > 0 && query.get('pick') === 'date', focus = focusOn; focusOn = null;
  const dateInput = h('input', {type:'text', class:'date-input', name:'date', readonly:true, 'aria-label':'Appointment Date', 'aria-haspopup':'dialog', 'aria-expanded':String(open),
    disabled:!center || !slots.length, value:dayOpen ? day(date) : '', 'data-focus':focus === 'date',
    placeholder:!center ? 'Choose an application center first' : elsewhere ? 'Not booked on this site' : slots.length ? 'Select a date' : 'No open appointments',
    onclick:() => { if (open) closePicker(); else { focusOn = 'picker'; go(link({pick:'date', month:dayOpen ? date.slice(0, 7) : null}), true); } },
    onkeydown:e => { if (!open && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) { e.preventDefault(); e.target.click(); } }});
  const picker = open ? h('div', {class:'cal-pop', role:'dialog', 'aria-label':'Choose an appointment date'}, calendar(slots, ym, dayOpen ? date : null, link, today)) : null;
  // After a month step the keyboard stays on the arrow it used, or on the other one at the first or the last month.
  const inPicker = picker && focus && focus !== 'date' ? (focus === 'picker' ? null : picker.querySelector('a[aria-label="' + focus + '"]') || picker.querySelector('a.cal-step')) ||
    picker.querySelector('.cal-day.picked') || picker.querySelector('.cal-day.open') || picker.querySelector('a') : null;
  if (inPicker) inPicker.setAttribute('data-focus', '');
  const timeSelect = h('select', {name:'time', 'aria-label':'Time Slot', disabled:!times.length, onchange:e => go(link({time:e.target.value || null}), true)},
    h('option', {value:''}, times.length ? '- Select -' : 'Choose a date first'), times.map(s => h('option', {value:s.slot_at.slice(11, 16)}, clock(s.slot_at))));
  timeSelect.value = slot ? slot.slot_at.slice(11, 16) : '';
  const submit = h('button', {type:'button', class:'button primary', disabled:!slot, onclick:async () => {
    submit.disabled = true;
    try {
      const r = moving ? await write('visaslot.reschedule', {id:moving.id, appointment_version:moving.version, slot_at:slot.slot_at, slot_version:slot.version}, reread, epoch) :
        await write('visaslot.book', {consulate_id:center.id, slot_at:slot.slot_at, slot_version:slot.version}, reread, epoch);
      await reread(); state.toast = moving ? 'Your appointment was moved to ' + when(r.appointment.slot_at) + '.' : 'Your appointment is booked for ' + when(r.appointment.slot_at) + '.';
      go('/appointments/' + idPart(r.appointment.id));
    } catch (e) {
      await reread().catch(() => {});
      // The appointment being moved is no longer as this page showed it: say what happened and show it as it is now.
      const changed = moving ? changedSince(moving, e) : null;
      if (changed) { state.error = changed; go(whereNow(moving), true); return; }
      // The slot was taken or changed meanwhile: say so and show what is open now, keeping the date.
      state.error = e.code === 'not_found' ? 'That time is no longer offered. Choose another one.' : e.message; go(link({time:null}), true);
    }
  }}, moving ? 'Move Appointment' : 'Book Appointment');
  const error = state.error; state.error = null;
  return frame(moving ? '/appointments' : '/book', moving ? 'Reschedule an Appointment' : 'Book an Appointment',
    moving ? [['/appointments', 'Manage Appointments'], [null, 'Reschedule']] : [[null, 'Book an Appointment']], [
    h('section', {class:'intro'},
      moving ? h('p', {}, 'Choose a new date and time for your appointment at ' + center.name + ' on ' + when(moving.slot_at) + '. Your current time is kept until the new one is booked. ',
        h('a', {href:'/appointments/' + idPart(moving.id)}, 'Keep the current time')) :
        [h('p', {}, 'Please read the information below before you book. Appointments are for one applicant and are free of charge.'),
          h('p', {class:'warn'}, 'Your application is accepted only at the consulate of your main destination: the country where you spend the most nights. ',
            h('a', {href:'/where-to-apply'}, 'Check where to apply.'))]),
    h('h2', {class:'form-title'}, 'Appointment booking confirmation'),
    h('section', {class:'form-box booking'}, h('h3', {class:'form-head'}, 'Appointment schedule'),
      errorNode(error || failed || stale),
      row('Application Center', centerSelect, center ? 'In ' + center.city + '. Times are this consulate\'s local time.' : null),
      row('Service Type', pickOne('service', 'Service Type', SERVICE, service), service !== 'schengen' ? ELSEWHERE[service] : null),
      row('Type of Applicant', pickOne('applicant', 'Type of Applicant', APPLICANT, applicant), applicant !== 'individual' ? ELSEWHERE[applicant] : null),
      row('Appointment Date', [h('div', {class:'date-field'}, dateInput, picker),
        center && !elsewhere && !failed && !slots.length ? h('p', {class:'muted'}, 'There are no open appointments at this consulate right now. Cancellations release slots; check again later.') : null]),
      row('Time Slot', timeSelect),
      slot ? h('div', {class:'confirm'}, flag(center.country, 'flag big'),
        h('div', {}, h('strong', {}, center.name), h('span', {}, day(slot.slot_at) + ' at ' + clock(slot.slot_at) + ' (consulate time)'),
          moving ? h('span', {class:'muted'}, 'Replaces ' + when(moving.slot_at) + ', which is released when the new time is booked.') :
            h('span', {class:'muted'}, 'Bring the documents on the checklist. You can move or cancel the appointment later.'))) : null,
      h('div', {class:'form-actions'}, can(moving ? 'visaslot.reschedule' : 'visaslot.book') ? submit : h('p', {class:'muted'}, 'Booking is not available in this view.'),
        slot ? h('a', {class:'button', href:link({time:null}), 'data-keep':'scroll'}, 'Choose Another Time') : null))], {photo:true});
}

// ---------- manage appointments ----------
const SHOW = {upcoming:['Upcoming', a => a.status === 'booked'], held:['Held', a => a.status === 'held'], cancelled:['Cancelled', a => a.status === 'cancelled']};
function appointmentsPage(query) {
  const key = SHOW[query.get('show')] ? query.get('show') : 'upcoming';
  const items = state.appointments.filter(SHOW[key][1]).sort((a, b) => key === 'upcoming' ? bySlot(a, b) : bySlot(b, a));
  const error = state.error; state.error = null;
  return frame('/appointments', 'Manage Appointments', [[null, 'Manage Appointments']], [
    errorNode(error),
    h('nav', {class:'tabs', 'aria-label':'Appointments'}, Object.entries(SHOW).map(([k, [label, pick]]) =>
      h('a', {href:'/appointments' + (k === 'upcoming' ? '' : '?show=' + k), 'aria-current':k === key ? 'page' : null}, label + ' (' + state.appointments.filter(pick).length + ')'))),
    items.length ? h('div', {class:'table-wrap'}, h('table', {class:'table'},
      h('thead', {}, h('tr', {}, ['Date and time', 'Application center', 'Status', 'Visa file', ''].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, items.map(a => h('tr', {},
        h('td', {'data-label':'Date and time'}, h('strong', {}, shortDay(a.slot_at)), h('span', {}, clock(a.slot_at))),
        h('td', {'data-label':'Application center'}, h('span', {class:'with-flag'}, flag(a.country), consulate(a.consulate_id).name)),
        h('td', {'data-label':'Status'}, h('span', {class:'badge', 'data-status':a.status}, STATUS[a.status]),
          a.check ? h('span', {class:'muted'}, RESULT[a.check.result] || a.check.result) : a.cancellation ? h('span', {class:'muted'}, a.cancellation.by === 'consulate' ? 'By the consulate' : 'By you') : null),
        h('td', {'data-label':'Visa file'}, a.file_version ? 'Registered' : a.status === 'cancelled' ? '—' : 'Not registered'),
        h('td', {}, h('a', {class:'button small', href:'/appointments/' + idPart(a.id)}, 'View'))))))) :
      h('div', {class:'empty'}, h('p', {}, {upcoming:'You have no upcoming appointment.', held:'No appointment has been held yet.', cancelled:'No appointment has been cancelled.'}[key]),
        key === 'upcoming' ? h('a', {class:'button primary', href:'/book'}, 'Book an Appointment') : null)]);
}

const HISTORY = {booked:'Booked', rescheduled:'Moved', cancelled:'Cancelled', cancelled_by_consulate:'Cancelled by the consulate', held:'Held at the consulate', file_submitted:'Visa file registered'};
function documentCard(img, title, lines, source) {
  return h('div', {class:'doc'}, h('img', {src:'/img/' + img + '.svg', alt:'', width:'44', height:'44'}),
    h('div', {}, h('strong', {}, title), lines.filter(Boolean).map(l => h('span', {}, l)), source ? h('small', {}, 'From ' + (SOURCE[source.app_id] || 'your records')) : null));
}
function visaFile(a, r) {
  if (!r) return h('p', {class:'muted'}, 'The visa file could not be read.');
  const f = r.file;
  if (!f) return [h('p', {}, 'No visa file is registered for this appointment yet.'),
    h('p', {class:'muted'}, 'The invitation letter, the travel signature and the stays for this appointment appear here once they are registered, with anything that would be missing. See the ',
      h('a', {href:'/documents'}, 'documents to bring'), '.')];
  const d = f.documents, missing = r.missing_if_held_now, t = d.travel;
  return [
    h('p', {class:'muted'}, 'Registered ' + when(f.submitted_at) + (f.locked_at ? '. Locked at the appointment.' : '.') +
      (r.history && r.history.length ? ' It replaces ' + r.history.length + ' earlier file' + (r.history.length === 1 ? '' : 's') + '.' : '')),
    missing === null || missing === undefined ? (r.check ? h('p', {class:'notice ' + (r.check.result === 'complete' ? 'ok' : 'bad')}, 'Checked at the appointment: ' + (RESULT[r.check.result] || r.check.result) + '.') : null) :
      missing.length ? h('div', {class:'notice bad'}, h('strong', {}, 'Missing if the appointment were today'), h('ul', {}, missing.map(m => h('li', {}, missingText(m))))) :
        h('p', {class:'notice ok'}, 'Nothing would be missing if the appointment were today.'),
    r.check && r.check.missing && r.check.missing.length ? h('div', {class:'notice bad'}, h('strong', {}, 'Missing at the appointment'), h('ul', {}, r.check.missing.map(m => h('li', {}, missingText(m))))) : null,
    h('div', {class:'docs'},
      documentCard('doc-letter', 'Invitation letter', [d.invitation_letter.name_on_letter, 'Issued ' + shortDay(d.invitation_letter.issued_on)], d.invitation_letter.source),
      documentCard('doc-signature', 'Travel signature (I-20)', ['Signed ' + shortDay(d.travel_signature.signed_on), 'Valid until ' + shortDay(d.travel_signature.valid_until)], d.travel_signature.source),
      (d.accommodation || []).map(s => documentCard('doc-stay', 'Stay in ' + (COUNTRY[s.country] || s.country), [shortDay(s.check_in) + ' to ' + shortDay(s.check_out)], s.source)),
      t ? documentCard('doc-travel', 'Travel itinerary', ['Enter ' + shortDay(t.enter_on), 'Leave ' + shortDay(t.leave_on)], t.source) : null)];
}
async function appointmentPage(id) {
  const a = state.appointments.find(x => x.id === id), epoch = state.epoch;
  if (!a) return notFound('This appointment is not in your account.', '/appointments', 'Manage Appointments');
  const c = consulate(a.consulate_id), file = a.status === 'cancelled' && !a.file_version ? null : await call('visaslot.file.get', {id:a.id}).catch(() => null);
  const dialog = cancelDialog(a, c, epoch), error = state.error; state.error = null;
  return frame('/appointments', 'Your Appointment', [['/appointments', 'Manage Appointments'], [null, shortDay(a.slot_at)]], [
    errorNode(error),
    h('div', {class:'two'},
      h('section', {class:'panel slip'}, h('h2', {}, 'Appointment confirmation'),
        h('div', {class:'slip-head'}, flag(a.country, 'flag big'), h('div', {}, h('strong', {}, c.name), h('span', {}, c.city + ' · ' + (COUNTRY[a.country] || a.country)))),
        h('dl', {class:'facts'},
          h('dt', {}, 'Date'), h('dd', {}, day(a.slot_at)),
          h('dt', {}, 'Time'), h('dd', {}, clock(a.slot_at) + ' (consulate time)'),
          h('dt', {}, 'Service'), h('dd', {}, 'Schengen short stay'),
          h('dt', {}, 'Status'), h('dd', {}, h('span', {class:'badge', 'data-status':a.status}, STATUS[a.status])),
          a.cancellation ? [h('dt', {}, 'Cancelled by'), h('dd', {}, a.cancellation.by === 'consulate' ? 'The consulate' + (a.cancellation.reason ? ': ' + a.cancellation.reason : '') : 'You')] : null,
          a.check ? [h('dt', {}, 'Check'), h('dd', {}, (RESULT[a.check.result] || a.check.result) + ', ' + when(a.check.held_at))] : null),
        a.status === 'booked' ? h('div', {class:'form-actions'},
          can('visaslot.reschedule') ? h('a', {class:'button primary', href:'/appointments/' + idPart(a.id) + '/reschedule'}, 'Reschedule') : null,
          can('visaslot.cancel') ? h('button', {type:'button', class:'button danger', onclick:() => dialog.showModal()}, 'Cancel Appointment') : null) : null,
        h('h3', {}, 'History'),
        h('ol', {class:'history'}, a.history.map(e => h('li', {}, h('strong', {}, HISTORY[e.action] || e.action.replace(/_/g, ' ')), h('span', {}, when(e.at) + (e.slot_at && e.action !== 'held' ? ' · for ' + when(e.slot_at) : ''))))) ),
      h('section', {class:'panel'}, h('h2', {}, 'Visa file'), a.status === 'cancelled' && !file ? h('p', {class:'muted'}, 'A cancelled appointment has no visa file.') : visaFile(a, file))),
    dialog]);
}
function cancelDialog(a, c, epoch) {
  const error = h('p', {class:'notice bad', role:'alert', hidden:true});
  const yes = h('button', {type:'button', class:'button danger', onclick:async () => {
    yes.disabled = true; error.hidden = true;
    try { await write('visaslot.cancel', {id:a.id, appointment_version:a.version}, reread, epoch); await reread(); dialog.close(); state.toast = 'Your appointment on ' + when(a.slot_at) + ' was cancelled and its slot released.'; go('/appointments?show=cancelled'); }
    catch (e) {
      await reread().catch(() => {});
      // The appointment is no longer what this dialog describes: close it, say what happened and show the appointment as it is now.
      const changed = changedSince(a, e);
      if (changed) { dialog.close(); state.error = changed; go(whereNow(a), true); return; }
      yes.disabled = false; error.textContent = e.message; error.hidden = false;
    }
  }}, 'Cancel Appointment');
  const dialog = h('dialog', {class:'dialog', 'aria-label':'Cancel this appointment?'}, h('h2', {}, 'Cancel this appointment?'),
    h('p', {}, 'Your appointment at ' + c.name + ' on ' + when(a.slot_at) + ' will be cancelled. The slot is released for other applicants, and the appointment moves to Cancelled with its history.'),
    error, h('div', {class:'form-actions'}, yes, h('button', {type:'button', class:'button', onclick:() => dialog.close()}, 'Keep Appointment')));
  return dialog;
}

// ---------- documents ----------
async function documentsPage() {
  const r = await call('visaslot.checklist', {category:'business'}).catch(e => ({error:e.message}));
  return frame('/documents', 'Documents to Bring', [[null, 'Documents']], r.error ? errorNode(r.error) : [
    h('section', {class:'intro'}, h('h2', {}, r.title),
      h('p', {}, 'Bring the originals and one copy of each document to your appointment, in this order. The consulate compares the marked items with your registered visa file when the appointment is held.')),
    h('ol', {class:'checklist'}, r.items.map(i => h('li', {}, h('div', {}, h('h3', {}, i.label), h('p', {}, i.description),
      i.checked_by.length ? h('p', {class:'checked'}, 'Checked at the appointment: ' + i.checked_by.map(x => RULE[x] || x).join('; ') + '.') : h('p', {class:'muted'}, 'Checked in person only.')))))]);
}

// ---------- where to apply ----------
function parseStays(query) {
  return query.getAll('stay').map(s => s.split(',')).filter(p => p.length === 3).map(([country, check_in, check_out]) => ({country, check_in, check_out}));
}
async function wherePage(query) {
  const stays = parseStays(query), asked = stays.length > 0;
  let result = null, failed = null;
  if (asked) { try { result = await call('visaslot.competence', {trip:{stays}}); } catch (e) { failed = e.message; } }
  const rows = h('div', {class:'stays'});
  const addRow = s => {
    const country = h('select', {'aria-label':'Country'}, h('option', {value:''}, '- Country -'), Object.entries(COUNTRY).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => h('option', {value:k}, v)));
    country.value = s ? s.country : '';
    const line = h('div', {class:'stay'}, country, h('label', {}, h('span', {}, 'Check-in'), h('input', {type:'date', 'aria-label':'Check-in', value:s ? s.check_in : ''})),
      h('label', {}, h('span', {}, 'Check-out'), h('input', {type:'date', 'aria-label':'Check-out', value:s ? s.check_out : ''})),
      h('button', {type:'button', class:'button small', onclick:() => { if (rows.children.length > 1) line.remove(); else { country.value = ''; line.querySelectorAll('input').forEach(i => { i.value = ''; }); } }}, 'Remove'));
    rows.append(line);
  };
  (asked ? stays : [null]).forEach(addRow);
  // Under the buttons, so that nothing under the pointer moves when it appears.
  const formError = h('p', {class:'notice bad after', role:'alert', hidden:true});
  const submit = event => {
    event.preventDefault();
    const q = new URLSearchParams();
    for (const line of rows.children) { const [c, a, b] = [line.querySelector('select').value, ...[...line.querySelectorAll('input')].map(i => i.value)];
      if (!c && !a && !b) continue;
      if (!c || !a || !b) { formError.textContent = 'Give the country, the check-in date and the check-out date of every stay.'; formError.hidden = false; return; }
      if (b <= a) { formError.textContent = 'A stay\'s check-out date must be after its check-in date.'; formError.hidden = false; return; }
      q.append('stay', [c, a, b].join(',')); }
    if (![...q].length) { formError.textContent = 'Add at least one stay.'; formError.hidden = false; return; }
    go('/where-to-apply?' + q.toString());
  };
  return frame('/where-to-apply', 'Where to Apply', [[null, 'Where to Apply']], [
    h('section', {class:'intro'}, h('p', {}, 'Apply at the consulate of your main destination: the Schengen country where you spend the most nights. If two countries have the same number of nights, it is the one you enter first.')),
    h('h2', {class:'form-title'}, 'Find your consulate'),
    h('form', {class:'form-box', onsubmit:submit, novalidate:true}, h('h3', {class:'form-head'}, 'Your stays in the Schengen area'), errorNode(failed), rows,
      h('div', {class:'form-actions'}, h('button', {type:'button', class:'button', onclick:() => addRow(null)}, 'Add Another Stay'), h('button', {type:'submit', class:'button primary'}, 'Find My Consulate')), formError),
    result ? h('section', {class:'panel result'}, h('h2', {}, 'Your main destination is ' + (COUNTRY[result.main_country] || result.main_country)),
      h('p', {}, result.rule === 'most_nights' ? 'It has the most nights of your ' + result.total_nights + '-night trip.' : 'Two countries have the same number of nights; this is the one you enter first.'),
      h('div', {class:'table-wrap'}, h('table', {class:'table'}, h('thead', {}, h('tr', {}, ['Country', 'Nights', 'First night'].map(t => h('th', {scope:'col'}, t)))),
        h('tbody', {}, result.nights_by_country.map(n => h('tr', {}, h('td', {'data-label':'Country'}, h('span', {class:'with-flag'}, flag(n.country), COUNTRY[n.country] || n.country)), h('td', {'data-label':'Nights'}, String(n.nights)), h('td', {'data-label':'First night'}, shortDay(n.first_night))))))),
      result.consulates.length ? h('div', {class:'centers'}, result.consulates.map(c => h('a', {class:'center', href:'/book?center=' + idPart(c.id)}, flag(c.country, 'flag big'),
        h('div', {}, h('h3', {}, c.name), h('p', {}, c.city + ' · ' + (COUNTRY[c.country] || c.country))), h('span', {class:'center-go'}, 'Book ›')))) :
        h('p', {class:'notice bad'}, 'No consulate of ' + (COUNTRY[result.main_country] || result.main_country) + ' takes appointments here.')) : null]);
}

const notFound = (text, href, label) => frame(null, 'Page Not Available', [[null, 'Not available']], h('div', {class:'empty'}, h('p', {}, text), h('a', {class:'button primary', href}, label)));

// ---------- photo credits ----------
async function creditsPage() {
  const list = await (await fetch('/img/photos/credits.json')).json();
  const out = (href, text) => h('a', {href, target:'_blank', rel:'noopener'}, text);
  return frame(null, 'Photo Credits', [[null, 'Photo Credits']], [
    h('p', {class:'intro'}, 'The photographs on these pages come from Wikimedia Commons and are used under the licences named here. Each was cropped and resized.'),
    h('div', {class:'table-wrap'}, h('table', {class:'table credits'},
      h('thead', {}, h('tr', {}, ['Picture', 'Photograph', 'By', 'Licence'].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, list.map(c => h('tr', {},
        h('td', {'data-label':'Picture'}, h('img', {src:'/' + c.file, alt:c.shows, width:'120', height:'68'})),
        h('td', {'data-label':'Photograph'}, out(c.source, c.title)), h('td', {'data-label':'By'}, c.author), h('td', {'data-label':'Licence'}, out(c.license_url, c.license)))))))]);
}

// ---------- render ----------
let turn = 0;
async function render() {
  if (!state.ready) return;
  state.drawn = state.stamp; // what this drawing shows; poll() compares against it
  const mine = ++turn, path = location.pathname.replace(/\/+$/, '') || '/', query = new URLSearchParams(location.search);
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  let page;
  try {
    if (!seg.length) page = homePage();
    else if (seg[0] === 'book' && seg.length === 1) page = await bookPage(query, null);
    else if (seg[0] === 'appointments' && seg.length === 1) page = appointmentsPage(query);
    else if (seg[0] === 'appointments' && seg.length === 2) page = await appointmentPage(seg[1]);
    else if (seg[0] === 'appointments' && seg.length === 3 && seg[2] === 'reschedule') page = await bookPage(query, seg[1]);
    else if (seg[0] === 'documents' && seg.length === 1) page = await documentsPage();
    else if (seg[0] === 'where-to-apply' && seg.length === 1) page = await wherePage(query);
    else if (seg[0] === 'credits' && seg.length === 1) page = await creditsPage();
    else page = notFound('There is no page at this address.', '/', 'Home');
  } catch (e) { page = frame(null, 'Something Went Wrong', [[null, 'Error']], errorNode(e.message)); }
  if (mine !== turn) return; // a newer navigation already drew its page
  document.title = page.querySelector('h1').textContent + ' · VisaSlot';
  // A control of the booking form, or a day in its open picker, that had the keyboard keeps it when the form is drawn again.
  const was = root.contains(document.activeElement) ? document.activeElement : null, held = was && was.name, day = was && was.closest('.cal-pop') && was.getAttribute('href');
  root.replaceChildren(page);
  const pop = root.querySelector('.cal-pop'), target = root.querySelector('[data-focus]') || (held && root.querySelector('.booking [name="' + held + '"]')) ||
    (day && pop && ([...pop.querySelectorAll('a')].find(a => a.getAttribute('href') === day) || pop.querySelector('a')));
  if (target) target.focus({preventScroll:true});
  if (pop) pop.scrollIntoView({block:'nearest'}); // an open date picker is never left below the window
}

// The appointment system changes on its own (another applicant takes a slot, the consulate cancels,
// an appointment is held). The page reads it again when it comes back into view and every few
// seconds, and redraws only when something changed and nothing is being typed or confirmed.
const listOpen = select => { try { return select.matches(':open'); } catch { return true; } }; // a browser that cannot tell waits
async function poll() {
  if (document.hidden || !state.ready) return;
  try { await reread(); } catch { return; }
  const at = document.activeElement, tag = at && at.tagName;
  // The booking form lives in the address, so it can be drawn again under the keyboard, except while a list is open.
  const busy = document.querySelector('dialog[open]') || (at && at.name && at.closest('.booking') ? tag === 'SELECT' && listOpen(at) : ['INPUT', 'SELECT', 'TEXTAREA'].includes(tag));
  // Compared with what is on the page, not with the last reading: a change that arrived while a form or a
  // confirmation was open is drawn once that is over.
  if (state.stamp !== state.drawn && !busy) render();
}
document.addEventListener('visibilitychange', poll);
window.addEventListener('focus', poll);
setInterval(poll, 5000);

(async () => {
  try { await connect(); await reread(); await render(); }
  catch (e) {
    root.replaceChildren(h('p', {class:'boot'}, e.code === 'no_session' ? 'Open this page with the access link the Host printed when it started.' : 'The appointment system could not be read: ' + e.message));
  }
})();
