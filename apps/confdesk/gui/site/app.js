// ConfDesk's pages: a conference's participant desk (overview, your submission, the four-step
// registration, your registration, invitation letters and their corrections, account details and
// conference information). Every page reads the same App state the Agent's MCP tools read, through
// the Host bridge, and every change is one of those tools. Opening the registration window, the
// deadline and issuing letters are Infra events: the pages show their results and cannot cause them.
import {connect, call, write, can} from '/bridge.js';

const root = document.getElementById('app');
// A record ID, or any value, as part of an address. A period is written as %2E: the Web Host serves the page only
// for addresses that do not look like a file name, and an ID may hold one.
const idPart = value => encodeURIComponent(value).replace(/\./g, '%2E');
const state = {ready:false, conference:null, paper:null, reg:null, letters:null, stamp:'', toast:null, error:null};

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
// Every time is shown on the desk's calendar (the zone the footer names), whatever offset a record was stored in.
// A calendar date with no time is shown as it is.
const deskZone = () => state.conference?.business_calendar?.timezone || 'UTC';
const stamp = (iso, clock) => {
  const s = iso || '', dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) return new Intl.DateTimeFormat('en-GB', {timeZone:'UTC', day:'numeric', month:'long', year:'numeric'})
    .format(new Date(Date.UTC(+dateOnly[1], dateOnly[2] - 1, +dateOnly[3])));
  const at = new Date(s); if (Number.isNaN(at.getTime())) return s;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone:deskZone(), day:'numeric', month:'long', year:'numeric',
    hour:'numeric', minute:'2-digit', hourCycle:'h23'}).formatToParts(at).map(x => [x.type, x.value]));
  const date = p.day + ' ' + p.month + ' ' + p.year;
  if (!clock) return date;
  const hour = +p.hour; return date + ', ' + (hour % 12 || 12) + ':' + p.minute + (hour < 12 ? 'am' : 'pm');
};
const day = iso => stamp(iso, false), when = iso => stamp(iso, true);
const deskDate = iso => new Intl.DateTimeFormat('en-CA', {timeZone:deskZone(), year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(iso)); // the desk's calendar date, YYYY-MM-DD
const money = (cents, currency) => currency + ' ' + (cents / 100).toFixed(2);
const WINDOW = {not_open:'not open yet', open:'open', closed:'closed'};
const PAPER = {awaiting_registration:'Accepted, awaiting an author registration', in_program:'In the program', removed:'Removed from the program'};
const FIELD = {salutation:'Salutation', surname:'Surname', given_names:'Given names', date_of_birth:'Date of birth', nationality:'Nationality'};
const KIND = {original:'Invitation letter', corrected:'Corrected invitation letter'};
const fullName = d => d.given_names + ' ' + d.surname.charAt(0) + d.surname.slice(1).toLowerCase();
const zoneName = zone => { try { return new Intl.DateTimeFormat('en-GB', {timeZone:zone, timeZoneName:'longGeneric'}).formatToParts(new Date()).find(p => p.type === 'timeZoneName').value; } catch { return zone; } };

// ---------- reading the desk ----------
// The reads are separate calls, so the desk's records may change between them. A reading is used only when every answer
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
  const answers = await together(() => Promise.all([call('confdesk.conference.get', {}), call('confdesk.paper.status', {}),
    call('confdesk.registration.get', {}), call('confdesk.letter.get', {})]));
  const [conference, paper, reg, letters] = answers;
  Object.assign(state, {ready:true, conference:conference.conference, paper, reg, letters, stamp:JSON.stringify(answers.map(a => a.version))});
}

// ---------- routes ----------
function go(url, replace) {
  if (replace) history.replaceState(null, '', url); else history.pushState(null, '', url);
  window.scrollTo(0, 0);
  render();
}
document.addEventListener('click', event => {
  const a = event.target.closest && event.target.closest('a[href]');
  if (!a || a.target || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || a.origin !== location.origin) return;
  event.preventDefault();
  go(a.pathname + a.search);
});
window.addEventListener('popstate', () => render());

// ---------- frame ----------
function frame(title, icon, crumbs, content) {
  const c = state.conference, a = state.reg.attendee, toast = state.toast; state.toast = null;
  return h('div', {class:'desk'},
    h('header', {class:'head'},
      h('div', {class:'masthead'}, h('img', {src:'/img/photos/masthead.jpg', alt:'An audience in a conference auditorium', width:'1920', height:'480'}),
        h('div', {class:'wrap masthead-text'}, h('strong', {}, c.short_name), h('span', {}, c.name), h('span', {}, c.city + ', ' + day(c.starts_on) + ' to ' + day(c.ends_on)))),
      h('nav', {class:'bar', 'aria-label':'Desk'}, h('div', {class:'wrap bar-in'},
        h('a', {class:'bar-home', href:'/'}, crumbs.length ? '← Overview' : 'Overview'),
        h('span', {class:'bar-space'}),
        h('a', {class:'bar-item', href:'/conference'}, c.short_name),
        h('a', {class:'bar-item', href:'/account'}, h('img', {src:'/img/opt-account.svg', alt:'', width:'16', height:'16'}), fullName(a.details)))),
      h('p', {class:'crumbs'}, h('span', {class:'wrap'}, crumbs.length ? [h('a', {href:'/'}, 'Overview'), crumbs.map(([href, label]) => [' > ', href ? h('a', {href}, label) : h('strong', {}, label)])] : h('strong', {}, 'Overview')))),
    h('main', {class:'wrap page'},
      h('h1', {class:'title'}, icon ? h('img', {src:'/img/' + icon + '.svg', alt:'', width:'26', height:'26'}) : null, title),
      toast ? toastNode(toast) : null, content),
    h('footer', {class:'foot'}, h('div', {class:'wrap foot-in'}, h('span', {}, c.short_name + ' registration desk'), h('span', {}, 'Desk calendar: ' + zoneName(c.business_calendar.timezone)), h('a', {href:'/credits'}, 'Photo credits'))));
}
function toastNode(text) { const node = h('p', {class:'note ok', role:'status'}, text); setTimeout(() => node.remove(), 8000); return node; }
const errorNode = text => text ? h('p', {class:'note bad', role:'alert'}, text) : null;
const section = (title, ...body) => h('section', {class:'block'}, h('h2', {class:'block-head'}, title), body);
const line = (label, value) => h('tr', {}, h('th', {scope:'row'}, label), h('td', {}, value));
const facts = (...rows) => h('table', {class:'facts'}, h('tbody', {}, rows));

// ---------- overview ----------
function overviewPage() {
  const c = state.conference, reg = state.reg.registration, l = state.letters, p = state.paper.paper;
  const option = (href, icon, title, text) => h('li', {}, h('img', {src:'/img/' + icon + '.svg', alt:'', width:'22', height:'22'}),
    h('div', {}, href ? h('a', {href}, title) : h('strong', {class:'off'}, title), h('p', {}, text)));
  return frame('Welcome, ' + fullName(state.reg.attendee.details), null, [], [
    h('p', {class:'lead'}, 'You are logged in to the ' + c.short_name + ' participant desk.'),
    h('section', {class:'options'}, h('h2', {}, 'You can select from the following options:'), h('ul', {},
      option('/submission', 'opt-submission', 'Your Submission', 'Paper #' + p.number + ': ' + PAPER[p.status].toLowerCase() + '.'),
      reg ? option('/registration', 'opt-registration', 'Your Registration', 'Registration ' + reg.id + ', completed ' + day(reg.completed_at) + '.') :
        c.registration.status === 'closed' ? option(null, 'opt-register', 'Register as Participant', 'Author registration closed on ' + when(c.registration.closes_at) + '.') :
          option('/register', 'opt-register', 'Register as Participant', c.registration.status === 'open' ? 'Author registration is open until ' + when(c.registration.closes_at) + '.' :
            'Author registration opens on ' + when(c.registration.opens_at) + '.'),
      option('/letters', 'opt-letter', 'Invitation Letter', l.current ? 'Your visa invitation letter was issued on ' + day(l.current.issued_at) + '.' :
        l.letter_expected_on ? 'Your visa invitation letter is due on ' + day(l.letter_expected_on) + '.' : 'A visa invitation letter is issued after you register.'),
      option('/account', 'opt-account', 'Show User Account Details', 'The name and details the desk has on file for you.'),
      option('/conference', 'opt-conference', 'Conference Information', 'Dates, venue, the author rate and the desk\'s calendar.')))]);
}

// ---------- your submission ----------
function submissionPage() {
  const p = state.paper.paper, c = state.conference;
  return frame('Your Submission', 'opt-submission', [[null, 'Your Submission']], [
    section('Contribution details', facts(
      line('ID', String(p.number)), line('Title', h('strong', {}, p.title)), line('Authors', p.authors.join(', ')),
      line('Status', h('span', {class:'tag', 'data-status':p.status}, PAPER[p.status])),
      p.session ? line('Session', p.session) : null,
      line('Submitted', when(p.submitted_at)), line('Accepted', when(p.accepted_at)),
      p.removed_at ? line('Removed', when(p.removed_at)) : null)),
    section('Author registration', facts(
      line('Deadline', when(state.paper.registration_deadline)),
      line('Registered', state.paper.registered ? h('a', {href:'/registration'}, 'Yes, ' + state.reg.registration.id) : 'No')),
      h('p', {class:'hint'}, 'Each accepted paper needs one author registration by the deadline. A paper without one is removed from the program.')),
    !state.paper.registered && c.registration.status !== 'closed' ? h('div', {class:'buttons'}, h('a', {class:'btn', href:'/register'}, 'Register as Participant')) : null]);
}

// ---------- registration, four steps ----------
const STEPS = ['Participant Status', 'Event and Item Selection', 'Payment Details', 'Confirm Registration'];
function stepBar(now) {
  return h('ol', {class:'steps'}, STEPS.map((label, i) => h('li', {class:i + 1 === now ? 'now' : i + 1 < now ? 'done' : '', 'aria-current':i + 1 === now ? 'step' : null}, (i + 1) + '. ' + label + (i + 1 < now ? ' ✓' : ''))));
}
function feeTable(rate, covers, c) {
  const amount = money(rate.amount_cents, rate.currency);
  return h('table', {class:'fees'},
    h('thead', {}, h('tr', {}, h('th', {scope:'col'}, 'Qty'), h('th', {scope:'col'}, 'Description'), h('th', {scope:'col', class:'num'}, 'Unit price'), h('th', {scope:'col', class:'num'}, 'Fee'))),
    h('tbody', {}, h('tr', {}, h('td', {}, '1'), h('td', {}, h('strong', {}, 'Conference Participation, author'), h('span', {}, day(c.starts_on) + ' to ' + day(c.ends_on)), h('span', {}, c.venue + ', ' + c.city),
      h('ul', {}, covers.map(x => h('li', {}, x)))), h('td', {class:'num'}, amount), h('td', {class:'num'}, amount))),
    h('tfoot', {}, h('tr', {}, h('td', {colspan:'3'}, 'Total'), h('td', {class:'num'}, amount))));
}
async function registerPage(query) {
  const c = state.conference, p = state.paper.paper, r = state.reg, reg = r.registration;
  if (reg) return frame('Registration for Participation', 'opt-register', [[null, 'Register as Participant']], [
    h('p', {class:'note ok'}, 'You are registered: ' + reg.id + ', completed ' + when(reg.completed_at) + '.'), h('div', {class:'buttons'}, h('a', {class:'btn', href:'/registration'}, 'Show Your Registration'))]);
  let step = Math.min(4, Math.max(1, Number(query.get('step')) || 1));
  const labels = r.payment_labels, pay = labels.includes(query.get('pay')) ? query.get('pay') : null;
  const error = state.error; state.error = null;
  let preview = null, refused = null;
  if (step > 1) { try { preview = await call('confdesk.register.preview', {paper_id:p.id}); } catch (e) { refused = e.message; step = 1; } }
  if (step === 4 && !pay) step = 3;
  const url = (n, method) => '/register?step=' + n + (method || pay ? '&pay=' + idPart(method || pay) : '');
  const back = n => h('a', {class:'btn', href:url(n)}, 'Return to Step ' + n + ': ' + STEPS[n - 1]);
  const statusBox = () => section('Participant Status Information', facts(line('Registration date', when(preview.previewed_at)), line('Participant status', 'Author, paper #' + p.number)));
  let body;
  if (step === 1) body = [
    h('p', {class:'lead'}, 'Please select your participant status.'),
    section('Participant Status', h('label', {class:'choice'}, h('input', {type:'radio', name:'status', checked:true}),
      h('span', {}, h('strong', {}, 'Author'), h('small', {}, 'Presenting author of an accepted paper. Each accepted paper needs one author registration.')))),
    section('Contribution', facts(line('Paper', '#' + p.number + ' ' + p.title), line('Status', PAPER[p.status]))),
    section('Name and Organization', facts(line('Name', r.attendee.name_on_file), line('Organization', r.attendee.affiliation))),
    h('div', {class:'buttons end'}, h('a', {class:'btn', href:url(2)}, 'Proceed to Step 2: ' + STEPS[1]))];
  else if (step === 2) body = [
    h('p', {class:'lead'}, 'Please check the event and the items of your registration.'), statusBox(),
    section('Main Participation', feeTable(preview.rate, preview.covers, c),
      h('p', {class:'hint'}, 'This price is held until ' + when(preview.expires_at) + '. Author registration closes on ' + when(c.registration.closes_at) + '.')),
    h('div', {class:'buttons'}, back(1), h('a', {class:'btn', href:url(3)}, 'Proceed to Step 3: ' + STEPS[2]))];
  else if (step === 3) body = [
    h('p', {class:'lead'}, 'Please choose how you pay. Nothing is charged until you confirm on the next step.'),
    section('Payment Details', labels.map(label => { const input = h('input', {type:'radio', name:'pay', value:label}); input.checked = pay === label;
      return h('label', {class:'choice'}, input, h('span', {}, h('strong', {}, label), h('small', {}, 'A payment method saved in your account.'))); })),
    // A message that a click brings up goes under the buttons: nothing under the pointer moves, so the second click of a
    // double click cannot land on a choice or a consent box.
    h('div', {class:'buttons'}, back(2), h('button', {type:'button', class:'btn', onclick:() => { const picked = document.querySelector('input[name=pay]:checked');
      if (!picked) { document.getElementById('pay-error').hidden = false; document.querySelectorAll('input[name=pay]').forEach(mark); return; } go(url(4, picked.value)); }}, 'Proceed to Step 4: ' + STEPS[3])),
    h('p', {class:'note bad after', role:'alert', hidden:true, id:'pay-error'}, 'Choose a payment method.')];
  else {
    const agree = h('input', {type:'checkbox', name:'terms'}), termsError = h('p', {class:'note bad after', role:'alert', hidden:true}, 'Please confirm the registration terms.');
    const buy = h('button', {type:'button', class:'btn strong', onclick:async () => {
      if (!agree.checked) { termsError.hidden = false; mark(agree); return; }
      buy.disabled = true;
      try {
        const done = await write('confdesk.register.confirm', {preview_id:preview.preview_id, payment_label:pay}, reread);
        await reread(); state.toast = 'Thank you. Your registration ' + done.registration.id + ' is complete' + (done.letter_expected_on ? '; your invitation letter is due on ' + day(done.letter_expected_on) + '.' : '.');
        go('/registration');
      } catch (e) { await reread().catch(() => {}); state.error = e.message; go(['preview_expired', 'preview_mismatch', 'preview_used', 'not_found'].includes(e.code) ? url(2) : url(4), true); }
    }}, 'Confirm Purchase');
    body = [
      h('p', {class:'lead'}, 'Please check your entries and confirm them with “Confirm Purchase”. Only then are you registered.'),
      section('Name and Organization', facts(line('Name', r.attendee.name_on_file), line('Organization', r.attendee.affiliation))), statusBox(),
      section('Main Participation', feeTable(preview.rate, preview.covers, c)),
      section('Payment Details', facts(line('Payment method', pay))),
      section('Confirmation of Registration Terms', h('label', {class:'choice'}, agree,
        h('span', {}, 'I confirm the details above and agree to pay the fee shown with this payment method. The registration covers one presenting author; a paper without an author registration by the deadline is removed from the program.'))),
      h('div', {class:'buttons'}, back(3), can('confdesk.register.confirm') ? buy : h('span', {class:'hint'}, 'Registering is not available in this view.')), termsError];
  }
  return frame('Registration for Participation - Step ' + step + ' of 4: ' + STEPS[step - 1], 'opt-register', [[null, 'Register as Participant']], [stepBar(step), errorNode(error || refused), body]);
}

// A choice that is still missing gets an outline where it is, which moves nothing; it goes when he chooses.
function mark(input) {
  const all = () => input.name ? document.querySelectorAll('input[name="' + input.name + '"]') : [input];
  input.setAttribute('aria-invalid', 'true'); input.parentElement.classList.add('invalid');
  input.addEventListener('change', () => all().forEach(i => { i.removeAttribute('aria-invalid'); i.parentElement.classList.remove('invalid'); }), {once:true});
}

function registrationPage() {
  const reg = state.reg.registration, c = state.conference, l = state.letters;
  if (!reg) return frame('Your Registration', 'opt-registration', [[null, 'Your Registration']], [
    h('p', {class:'note'}, 'You have not registered yet.'), c.registration.status !== 'closed' ? h('div', {class:'buttons'}, h('a', {class:'btn', href:'/register'}, 'Register as Participant')) : null]);
  const payment = state.reg.payments.find(x => x.id === reg.payment_id);
  return frame('Your Registration', 'opt-registration', [[null, 'Your Registration']], [
    section('Registration', facts(line('Registration number', h('strong', {}, reg.id)), line('Status', h('span', {class:'tag', 'data-status':'in_program'}, 'Completed')),
      line('Completed', when(reg.completed_at)), line('Participant status', 'Author, paper #' + state.paper.paper.number))),
    section('Name and Organization', facts(line('Name', state.reg.attendee.name_on_file), line('Organization', state.reg.attendee.affiliation))),
    section('Main Participation', feeTable(reg.rate, reg.covers, c)),
    section('Payment', facts(line('Paid', money(reg.rate.amount_cents, reg.rate.currency) + (payment ? ' on ' + day(payment.at) : '')), line('Payment method', reg.payment_label))),
    section('Invitation Letter', h('p', {}, l.current ? 'Issued on ' + day(l.current.issued_at) + ' in the name ' + l.current.name_on_letter + '.' :
      l.letter_expected_on ? 'Due on ' + day(l.letter_expected_on) + ', ' + c.letter_business_days + ' business days after registration.' : 'No letter is issued for this registration.')),
    h('div', {class:'buttons'}, h('a', {class:'btn', href:'/letters'}, 'Invitation Letter'))]);
}

// ---------- invitation letters ----------
function lettersPage() {
  const l = state.letters, c = state.conference, reg = state.reg.registration, p = state.paper.paper;
  const pending = l.correction_requests.filter(x => x.status === 'pending');
  return frame('Invitation Letter', 'opt-letter', [[null, 'Invitation Letter']], [
    h('p', {class:'lead'}, 'Authors who need a visa receive an invitation letter from the registration desk. It is issued after the author registration is paid, with the details on file.'),
    section('Your Letters', !l.letters.length ? h('p', {}, l.letter_expected_on ? 'Your invitation letter is due on ' + day(l.letter_expected_on) + '. It is issued ' + c.letter_business_days + ' business days after registration, with the details on file.' :
      'No letter yet. A visa invitation letter is issued after you register.') : h('table', {class:'list'},
      h('thead', {}, h('tr', {}, ['Issued', 'Name on the letter', 'Letter', 'Status', ''].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, l.letters.map(x => h('tr', {}, h('td', {'data-label':'Issued'}, when(x.issued_at)), h('td', {'data-label':'Name'}, x.name_on_letter), h('td', {'data-label':'Letter'}, KIND[x.kind] || x.kind),
        h('td', {'data-label':'Status'}, h('span', {class:'tag', 'data-status':x.status === 'current' ? 'in_program' : 'removed'}, x.status === 'current' ? 'Current' : 'Superseded')),
        h('td', {}, h('a', {href:'/letters/' + idPart(x.id)}, 'Show Letter'))))))),
    section('What the Letter States', facts(
      line('Name as in the passport', state.reg.attendee.name_on_file), line('Date of birth and nationality', day(state.reg.attendee.details.date_of_birth) + ', ' + state.reg.attendee.details.nationality),
      line('Registration number', reg ? reg.id : 'Given when you register'), line('Paper', '#' + p.number + ' ' + p.title), line('Conference', c.name + ', ' + c.venue + ', ' + day(c.starts_on) + ' to ' + day(c.ends_on)))),
    section('Corrections', l.correction_requests.length ? h('table', {class:'list'},
      h('thead', {}, h('tr', {}, ['Requested', 'Correction', 'Expected', 'Status'].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, [...l.correction_requests].reverse().map(x => h('tr', {}, h('td', {'data-label':'Requested'}, when(x.at)),
        h('td', {'data-label':'Correction'}, Object.entries(x.fields).map(([k, v]) => (FIELD[k] || k) + ': ' + (k === 'date_of_birth' ? day(v) : v)).join('; ')),
        h('td', {'data-label':'Expected'}, day(x.expected_on)), h('td', {'data-label':'Status'}, h('span', {class:'tag', 'data-status':x.status === 'issued' ? 'in_program' : 'awaiting_registration'}, x.status === 'issued' ? 'Issued ' + day(x.issued_at) : 'In progress')))))) : null,
      h('p', {}, !l.current ? 'A correction can be requested once the letter has been issued.' : pending.length ? 'A correction is in progress. You can request another one after the corrected letter is issued.' :
        'If a detail on the letter is wrong, request a correction. A corrected letter is issued ' + c.correction_business_days + ' business days later and replaces this one.')),
    l.current && !pending.length && can('confdesk.letter.request_correction') ? h('div', {class:'buttons end'}, h('a', {class:'btn', href:'/letters/correction'}, 'Request Letter Correction')) : null]);
}
function letterPage(id) {
  const x = state.letters.letters.find(y => y.id === id);
  if (!x) return notFound('This letter is not in your account.', '/letters', 'Invitation Letter');
  return frame(KIND[x.kind] || 'Invitation letter', 'opt-letter', [['/letters', 'Invitation Letter'], [null, day(x.issued_at)]], [
    x.status === 'current' ? null : h('p', {class:'note bad'}, 'This letter was superseded by a corrected letter. ', x.superseded_by ? h('a', {href:'/letters/' + idPart(x.superseded_by)}, 'Show the current letter') : null),
    h('article', {class:'sheet'}, h('img', {class:'sheet-seal', src:'/img/seal.svg', alt:'', width:'76', height:'76'}), h('pre', {}, x.text)),
    h('p', {class:'hint'}, 'Issued ' + when(x.issued_at) + ' in the name ' + x.name_on_letter + '.'),
    h('div', {class:'buttons'}, h('a', {class:'btn', href:'/letters'}, 'Return to Invitation Letter'))]);
}
function correctionPage() {
  const l = state.letters, d = state.reg.attendee.details, today = deskDate(state.conference.as_of);
  if (!l.current) return notFound('A correction can be requested once a letter has been issued.', '/letters', 'Invitation Letter');
  const inputs = Object.fromEntries(Object.keys(FIELD).map(k => [k, h('input', {type:k === 'date_of_birth' ? 'date' : 'text', name:k, id:'f-' + k, value:d[k] ?? '', maxlength:k === 'salutation' ? '20' : '80', max:k === 'date_of_birth' ? today : null, autocomplete:'off'})]));
  const error = h('p', {class:'note bad after', role:'alert', hidden:true});
  const send = h('button', {type:'submit', class:'btn strong'}, 'Request Correction');
  const submit = async event => {
    event.preventDefault(); error.hidden = true;
    const fields = {};
    // A detail the desk holds no value for (a salutation may be absent) can stay blank; one that has a value cannot be cleared.
    for (const [k, input] of Object.entries(inputs)) {
      const v = input.value.trim(), was = d[k] ?? '';
      if (k === 'date_of_birth' && v > today) { error.textContent = 'Date of birth cannot be after today, ' + day(today) + '.'; error.hidden = false; input.focus(); return; }
      if (!v && was) { error.textContent = FIELD[k] + ' cannot be empty.'; error.hidden = false; input.focus(); return; }
      if (v !== was) fields[k] = v;
    }
    if (!Object.keys(fields).length) { error.textContent = 'Nothing was changed. Correct the detail that is wrong on the letter.'; error.hidden = false; return; }
    send.disabled = true;
    try { const out = await write('confdesk.letter.request_correction', {fields}, reread); await reread();
      state.toast = 'Correction requested. The corrected letter is expected on ' + day(out.correction.expected_on) + '.'; go('/letters'); }
    catch (e) { send.disabled = false; error.textContent = e.message; error.hidden = false; await reread().catch(() => {}); }
  };
  const c = state.conference, HELP = {salutation:'As it should open the letter, for example Mr., Ms. or Dr.', nationality:'The country that issued your passport.'};
  // Laid out as a participant desk's personal-data form: an intro line, then headed blocks of rows, each a label
  // column beside the field and its hint, and the buttons in a row of their own under the last block.
  return frame('Request Letter Correction', 'opt-letter', [['/letters', 'Invitation Letter'], [null, 'Request Correction']], [
    h('p', {class:'lead'}, 'On this page you can ask the registration desk for a corrected visa invitation letter when a detail on your letter does not match your passport. ' +
      'The fields show the details on file, as printed on your letter of ' + day(l.current.issued_at) + '. Write each detail as printed in your passport, and change only what is wrong.'),
    section('Letter on File', facts(line('Letter', (KIND[l.current.kind] || 'Invitation letter') + ', issued ' + day(l.current.issued_at)), line('Name on the letter', l.current.name_on_letter),
      line('Corrected letter', 'Issued ' + c.correction_business_days + ' business days after your request; it replaces the letter you have now. One correction can be in progress at a time.'))),
    h('form', {class:'block', onsubmit:submit, novalidate:true}, h('h2', {class:'block-head'}, 'Details on the Letter'),
      h('table', {class:'facts form'}, h('tbody', {}, Object.keys(FIELD).map(k => h('tr', {}, h('th', {scope:'row'}, h('label', {for:'f-' + k}, FIELD[k])), h('td', {}, inputs[k], HELP[k] ? h('small', {}, HELP[k]) : null))))),
      h('div', {class:'form-foot'}, h('a', {class:'btn', href:'/letters'}, 'Return to Invitation Letter'), send), error)]);
}

// ---------- account and conference ----------
function accountPage() {
  const a = state.reg.attendee, d = a.details;
  return frame('User Account Details', 'opt-account', [[null, 'User Account Details']], [
    section('Personal Data', facts(line('Salutation', d.salutation), line('Given names', d.given_names), line('Surname', d.surname), line('Date of birth', day(d.date_of_birth)), line('Nationality', d.nationality))),
    section('Organization', facts(line('Organization', a.affiliation), line('Account created', when(a.created_at)))),
    section('Saved Payment Methods', h('ul', {class:'plain'}, state.reg.payment_labels.map(x => h('li', {}, x)))),
    h('p', {class:'hint'}, 'The name on file is printed on your invitation letter as ' + a.name_on_file + '. To change it after a letter is issued, request a letter correction.')]);
}
function conferencePage() {
  const c = state.conference, cal = c.business_calendar, year = c.starts_on.slice(0, 4);
  const current = c.author_rate && c.author_rate.from;
  return frame(c.short_name + ', ' + c.name, 'opt-conference', [[null, 'Conference Information']], [
    section('Conference', facts(line('Dates', day(c.starts_on) + ' to ' + day(c.ends_on)), line('Venue', c.venue), line('City', c.city))),
    section('Author Registration', facts(line('Status', 'Registration is ' + WINDOW[c.registration.status]), line('Opens', when(c.registration.opens_at)), line('Deadline', when(c.registration.closes_at)))),
    section('Author Rate', h('table', {class:'list'}, h('thead', {}, h('tr', {}, ['From', 'Author rate', ''].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, c.author_rates.map(r => h('tr', {}, h('td', {'data-label':'From'}, when(r.from)), h('td', {'data-label':'Author rate'}, money(r.amount_cents, c.currency)), h('td', {}, r.from === current ? h('span', {class:'tag', 'data-status':'in_program'}, 'Current rate') : ''))))),
      h('p', {class:'hint'}, 'The rate covers: ' + c.rate_covers.join('; ') + '.')),
    section('Invitation Letters', h('p', {}, 'An invitation letter is issued ' + c.letter_business_days + ' business days after registration, and a corrected letter ' + c.correction_business_days +
      ' business days after the request. Business days follow the desk\'s calendar (' + zoneName(cal.timezone) + '): ' + cal.weekend.join(' and ') + ' and public holidays are not counted.'),
      h('ul', {class:'plain cols'}, cal.holidays.filter(x => x.date.slice(0, 4) >= String(year - 1) && x.date.slice(0, 4) <= year).map(x => h('li', {}, day(x.date) + ': ' + x.name))))]);
}
const notFound = (text, href, label) => frame('Page Not Available', null, [[null, 'Not available']], [h('p', {class:'note'}, text), h('div', {class:'buttons'}, h('a', {class:'btn', href}, label))]);

// ---------- photo credits ----------
async function creditsPage() {
  const list = await (await fetch('/img/photos/credits.json')).json();
  const out = (href, text) => h('a', {href, target:'_blank', rel:'noopener'}, text);
  return frame('Photo Credits', null, [[null, 'Photo credits']], [
    h('p', {class:'lead'}, 'The photographs on these pages come from Wikimedia Commons and are used under the licences named here. Each was cropped and resized.'),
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
    if (!seg.length) page = overviewPage();
    else if (seg.length === 1 && seg[0] === 'submission') page = submissionPage();
    else if (seg.length === 1 && seg[0] === 'register') page = await registerPage(query);
    else if (seg.length === 1 && seg[0] === 'registration') page = registrationPage();
    else if (seg.length === 1 && seg[0] === 'letters') page = lettersPage();
    else if (seg.length === 2 && seg[0] === 'letters' && seg[1] === 'correction' && can('confdesk.letter.request_correction')) page = correctionPage();
    else if (seg.length === 2 && seg[0] === 'letters') page = letterPage(seg[1]);
    else if (seg.length === 1 && seg[0] === 'account') page = accountPage();
    else if (seg.length === 1 && seg[0] === 'conference') page = conferencePage();
    else if (seg.length === 1 && seg[0] === 'credits') page = await creditsPage();
    else page = notFound('There is no page at this address.', '/', 'Overview');
  } catch (e) { page = frame('Something Went Wrong', null, [[null, 'Error']], errorNode(e.message)); }
  if (mine !== turn) return;
  document.title = page.querySelector('h1').textContent + ' · ConfDesk';
  root.replaceChildren(page);
}

// The desk changes on its own (the window opens, the deadline passes, a letter is issued). The page
// reads it again when it comes back into view and every few seconds, and redraws only when
// something changed and nothing is being typed or chosen.
async function poll() {
  if (document.hidden || !state.ready) return;
  try { await reread(); } catch { return; }
  const busy = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement && document.activeElement.tagName) || document.querySelector('input[name=terms]:checked, .form-page');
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
    root.replaceChildren(h('p', {class:'boot'}, e.code === 'no_session' ? 'Open this page with the access link the Host printed when it started.' : 'The registration desk could not be read: ' + e.message));
  }
})();
