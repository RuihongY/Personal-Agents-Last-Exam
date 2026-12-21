// Passage's pages: an international student office's portal (home, the F-1 Travel Signature
// Request e-form, my requests, and the I-20 with its travel signatures). Every page reads the same
// App state the Agent's MCP tools read, through the Host bridge, and the one change, submitting the
// e-form, is one of those tools. Processing a request is an Infra event on its due date: the pages
// show its result and cannot cause it.
import {connect, call, write, can} from '/bridge.js';
import {setZone, day, shortDay, dayOf, when, zoneName} from '/time.js';

const root = document.getElementById('app');
// A record ID, or any value, as part of an address. A period is written as %2E: the Web Host serves the page only
// for addresses that do not look like a file name, and an ID may hold one.
const idPart = value => encodeURIComponent(value).replace(/\./g, '%2E');
const state = {ready:false, status:null, requests:[], stamp:''};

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
const STATUS = {submitted:'In processing', processed:'Processed'};
const SIGNATURE = {valid:'Valid', lapsed:'Lapsed', none:'No signature'};
const doc = () => state.status.documents[0];
const pending = () => state.requests.find(r => r.status === 'submitted') || null;
const processingDays = () => (state.requests[0] && state.requests[0].business_days) || null;

// ---------- reading the office ----------
// The reads are separate calls, so the office's records may change between them. A reading is used only when
// every answer comes from the same version (a version is {epoch, revision}); a mixed one is read again. The stamp
// names each version, so a mixed reading that is kept anyway differs from the next one and the page is drawn again.
async function together(read) {
  let answers;
  for (let tries = 0; tries < 4; tries++) {
    answers = await read();
    if (new Set(answers.map(a => JSON.stringify(a.version))).size === 1) break;
  }
  return answers;
}
async function reread() {
  const [status, requests] = await together(() => Promise.all([call('passage.documents.status', {}), call('passage.requests.list', {})]));
  const items = [...requests.items].sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));
  setZone(status.timezone);
  Object.assign(state, {ready:true, status, requests:items, stamp:JSON.stringify([status.version, requests.version, status.today])});
}

// ---------- routes ----------
// `note` travels with the history entry, so the confirmation of a submission stays with its page on reload and Back.
function go(url, replace, note) {
  if (replace) history.replaceState(note || null, '', url); else history.pushState(note || null, '', url);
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
const MENU = [['/', 'Home'], ['/eforms/travel-signature', 'Travel Signature Request'], ['/requests', 'My Requests'], ['/documents', 'My I-20']];
// Home has no Forms rail, as the office's own home page has none; the other pages keep it beside the page.
// Home opens with a photograph of a campus, as the office's home opens with its photo carousel.
function frame(active, title, content, {rail = true, photo = false} = {}) {
  const d = doc(), p = pending();
  return h('div', {class:'portal'},
    h('header', {class:'head'},
      h('div', {class:'school'}, h('div', {class:'wrap school-in'}, h('img', {src:'/img/crest.svg', alt:'', width:'44', height:'50'}), h('span', {}, d ? d.school : 'International Center'),
        d ? h('span', {class:'school-user'}, d.holder_name) : null)),
      h('div', {class:'office-strip'}, h('div', {class:'wrap office'}, h('a', {class:'office-name', href:'/'}, 'International Student Services'), h('span', {class:'office-sub'}, 'Passage student portal'))),
      h('nav', {class:'nav', 'aria-label':'Portal'}, h('div', {class:'wrap nav-in'}, MENU.map(([href, label]) => h('a', {href, 'aria-current':active === href ? 'page' : null}, label))))),
    photo ? h('div', {class:'campus'}, h('img', {src:'/img/photos/banner-campus.jpg', alt:'A student walking across a university campus in autumn', width:'1920', height:'760'})) : null,
    h('div', {class:'cols' + (rail ? '' : ' wide')},
      h('main', {class:'main'}, h('h1', {}, title), content,
        h('div', {class:'contact'},
      h('section', {class:'contact-card'}, h('img', {src:'/img/tile-office.svg', alt:'', width:'44', height:'44'}), h('h2', {}, 'Processing'),
        h('p', {}, processingDays() ? 'Requests are signed within ' + processingDays() + ' business days. Weekends and office holidays do not count.' : 'Requests are signed within the office\'s stated processing time.')),
      h('section', {class:'contact-card'}, h('img', {src:'/img/tile-documents.svg', alt:'', width:'44', height:'44'}), h('h2', {}, 'Your I-20'),
        h('p', {}, d && d.current_signature ? 'Travel signature ' + SIGNATURE[d.current_signature.status].toLowerCase() + ' until ' + shortDay(d.current_signature.valid_until) + '.' : 'No travel signature on file.')),
      h('section', {class:'contact-card'}, h('img', {src:'/img/tile-requests.svg', alt:'', width:'44', height:'44'}), h('h2', {}, 'Email'),
        h('p', {}, 'You get an email when a request is received and when your I-20 is signed.')))),
      rail ? h('aside', {class:'side'}, h('div', {class:'side-box'}, h('h2', {}, 'Forms'),
        h('ul', {}, h('li', {}, h('a', {href:'/eforms/travel-signature'}, 'F-1 Travel Signature Request')), h('li', {}, h('a', {href:'/requests'}, 'My Requests' + (p ? ' (1 in processing)' : ''))), h('li', {}, h('a', {href:'/documents'}, 'My I-20'))),
        h('p', {class:'side-note'}, officeDay()))) : null),
    h('footer', {class:'foot'}, h('div', {class:'wrap'}, (d ? d.school + ' · ' : '') + 'International Student Services. Dates and times are the office\'s. ', h('a', {href:'/credits'}, 'Photo credits'))));
}
const officeDay = inline => ['Today at the office: ' + shortDay(state.status.today), inline ? ' · ' : h('br'), zoneName(state.status.timezone)];
const facts = (...rows) => h('dl', {class:'facts'}, rows.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const badge = (status, text) => h('span', {class:'badge', 'data-status':status}, text);
function signatureLine(d) {
  const s = d.current_signature;
  if (!s) return h('p', {class:'alert bad'}, 'Your I-20 has no travel signature. Request one before you travel outside the United States.');
  if (s.status === 'valid') return h('p', {class:'alert ' + (s.days_until_lapse <= 30 ? 'warn' : 'ok')}, 'Your travel signature is valid until ' + day(s.valid_until) + ' (' +
    (s.days_until_lapse === 1 ? '1 day left' : s.days_until_lapse + ' days left') + ').' + (s.days_until_lapse <= 30 ? ' Request a new one if you will return to the United States on or after that date.' : ''));
  return h('p', {class:'alert bad'}, 'Your travel signature lapsed on ' + day(s.valid_until) + '. Request a new one before you travel.');
}

// ---------- home ----------
function homePage() {
  const d = doc(), p = pending();
  const tile = (href, photo, title, text) => h('a', {class:'tile', href}, h('img', {src:'/img/photos/' + photo + '.jpg', alt:'', width:'720', height:'480'}), h('div', {}, h('h3', {}, title), h('p', {}, text)));
  return frame('/', 'Welcome, ' + d.holder_name, [
    h('p', {class:'lead'}, 'Use this portal to ask the international office for a travel signature on your Form I-20 and to follow your requests.'),
    signatureLine(d),
    p ? h('p', {class:'alert info'}, 'A Travel Signature Request is in processing. The office expects to sign your I-20 by ' + day(p.due_on) + '. ', h('a', {href:'/requests/' + idPart(p.id)}, 'Show the request')) : null,
    h('h2', {}, 'F-1 Student Services'),
    h('div', {class:'tiles'},
      tile('/eforms/travel-signature', 'card-travel', 'Travel Signature Request', 'Ask the office to sign your I-20 for travel.'),
      tile('/requests', 'card-requests', 'My Requests', state.requests.length + (state.requests.length === 1 ? ' request' : ' requests') + (p ? ', 1 in processing.' : ', none in processing.')),
      tile('/documents', 'card-i20', 'My I-20', 'The travel signatures on your Form I-20.')),
    h('p', {class:'office-day muted'}, officeDay(true))], {rail:false, photo:true});
}

// ---------- the e-form ----------
function eformPage() {
  const d = doc(), p = pending(), days = processingDays();
  const boxes = [h('input', {type:'checkbox', name:'address', id:'c-address'}), h('input', {type:'checkbox', name:'processing', id:'c-processing'})];
  // The message goes under the buttons, and the focus it moves does not scroll the page: nothing under the pointer moves,
  // so the second click of a double click cannot tick a statement.
  const error = h('p', {class:'alert bad after', role:'alert', hidden:true});
  const submit = h('button', {type:'submit', class:'button'}, 'Submit');
  const send = async event => {
    event.preventDefault(); error.hidden = true;
    if (!boxes.every(b => b.checked)) { error.textContent = 'Please confirm both required statements.'; error.hidden = false;
      // A statement that is still open gets an outline where it is, which moves nothing; it goes when he ticks it.
      for (const b of boxes.filter(b => !b.checked)) { b.setAttribute('aria-invalid', 'true'); b.parentElement.classList.add('invalid');
        b.addEventListener('change', () => { b.removeAttribute('aria-invalid'); b.parentElement.classList.remove('invalid'); }, {once:true}); }
      (boxes.find(b => !b.checked)).focus({preventScroll:true}); return; }
    submit.disabled = true;
    try {
      const out = await write('passage.travel_signature.request', {}, reread);
      await reread();
      go('/requests/' + idPart(out.request.id), false, {flash:out.created ? 'submitted' : 'already'});
    } catch (e) { submit.disabled = false; error.textContent = e.message; error.hidden = false; await reread().catch(() => {}); }
  };
  return frame('/eforms/travel-signature', 'F-1 Travel Signature Request', [
    h('p', {class:'lead'}, 'A travel signature on page 2 of your Form I-20 shows that you are maintaining your F-1 status. You need a valid one to re-enter the United States.'),
    h('h2', {}, 'How to Request a Travel Signature'),
    h('ol', {class:'howto'}, h('li', {}, 'Complete the request below.'),
      h('li', {}, 'Allow ', h('strong', {}, (days || 'the stated number of') + ' business days (weekends and office holidays are excluded)'), ' for processing.'),
      h('li', {}, 'Check your email: you get a receipt now, and a message when your I-20 has been signed.')),
    p ? h('p', {class:'alert info'}, 'You already have a request in processing, submitted ' + when(p.submitted_at) + '. Submitting again does not send a second one. ', h('a', {href:'/requests/' + idPart(p.id)}, 'Show the request')) : null,
    h('form', {class:'eform', onsubmit:send, novalidate:true},
      h('p', {class:'required-note'}, h('span', {class:'star'}, '(*)'), ' Information Required'),
      facts(['Client name', d.holder_name], ['Document', 'Form I-20, ' + d.school],
        ['Current travel signature', d.current_signature ? 'Signed ' + shortDay(d.current_signature.signed_on) + ', valid until ' + shortDay(d.current_signature.valid_until) + ' (' + SIGNATURE[d.current_signature.status].toLowerCase() + ')' : 'None']),
      h('fieldset', {class:'certify'}, h('legend', {}, 'Please confirm the following'),
        h('label', {for:'c-address'}, boxes[0], h('span', {}, 'I have checked that my U.S. address and phone number on file are current. ', h('span', {class:'star'}, '*'))),
        h('label', {for:'c-processing'}, boxes[1], h('span', {}, 'I understand that the office signs ' + (days ? 'within ' + days + ' business days' : 'within its stated processing time') +
          ' (weekends and office holidays do not count) and emails me when my I-20 is ready. ', h('span', {class:'star'}, '*')))),
      can('passage.travel_signature.request') ? h('div', {class:'buttons'}, submit, h('a', {class:'button plain', href:'/'}, 'Cancel')) : h('p', {class:'muted'}, 'Submitting is not available in this view.'), error)]);
}

// ---------- my requests ----------
function requestsPage() {
  return frame('/requests', 'My Requests', [
    state.requests.length ? h('div', {class:'table-wrap'}, h('table', {class:'table'},
      h('thead', {}, h('tr', {}, ['Submitted', 'E-form', 'Expected by', 'Status', ''].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, state.requests.map(r => h('tr', {},
        h('td', {'data-label':'Submitted'}, when(r.submitted_at)), h('td', {'data-label':'E-form'}, 'F-1 Travel Signature Request'),
        h('td', {'data-label':'Expected by'}, shortDay(r.due_on)),
        h('td', {'data-label':'Status'}, badge(r.status, STATUS[r.status] || r.status), r.processed_at ? h('small', {}, 'Signed ' + dayOf(r.processed_at)) : null),
        h('td', {}, h('a', {href:'/requests/' + idPart(r.id)}, 'View'))))))) :
      h('p', {class:'alert info'}, 'You have not submitted a request yet.'),
    !pending() && can('passage.travel_signature.request') ? h('div', {class:'buttons'}, h('a', {class:'button', href:'/eforms/travel-signature'}, 'New Travel Signature Request')) : null]);
}
function requestPage(id) {
  const r = state.requests.find(x => x.id === id);
  if (!r) return notFound('This request is not in your record.', '/requests', 'My Requests');
  const flash = r.status === 'submitted' && history.state ? history.state.flash : null;
  const signature = r.signature_id && doc().signatures.find(s => s.id === r.signature_id);
  return frame('/requests', 'F-1 Travel Signature Request', [
    flash === 'submitted' ? h('section', {class:'banner ok', role:'status'}, h('h2', {}, 'FORM SUBMITTED'),
      h('p', {}, 'Thank you. The office received your request on ' + day(r.submitted_on) + ' and expects to sign your I-20 by ' + day(r.due_on) + '. A receipt was emailed to you.')) : null,
    flash === 'already' ? h('section', {class:'banner info', role:'status'}, h('h2', {}, 'REQUEST ALREADY IN PROCESSING'),
      h('p', {}, 'This request, submitted ' + when(r.submitted_at) + ', is still in processing. No new request was sent.')) : null,
    facts(['Status', badge(r.status, STATUS[r.status] || r.status)], ['Submitted', when(r.submitted_at)],
      ['Processing time', r.business_days + ' business days from ' + shortDay(r.submitted_on) + '; weekends and office holidays do not count.'],
      ['Expected by', day(r.due_on)],
      r.processed_at ? ['Signed', when(r.processed_at)] : null,
      signature ? ['Travel signature', h('a', {href:'/documents'}, 'Valid until ' + shortDay(signature.valid_until))] : null),
    h('ol', {class:'timeline'}, h('li', {class:'done'}, h('strong', {}, 'Submitted'), h('span', {}, when(r.submitted_at))),
      h('li', {class:r.status === 'processed' ? 'done' : 'now'}, h('strong', {}, 'In processing at the office'), h('span', {}, 'Expected by ' + shortDay(r.due_on))),
      h('li', {class:r.status === 'processed' ? 'done' : ''}, h('strong', {}, 'I-20 signed'), h('span', {}, r.processed_at ? when(r.processed_at) : 'You get an email when it is ready.'))),
    h('div', {class:'buttons'}, h('a', {class:'button plain', href:'/requests'}, 'My Requests'))]);
}

// ---------- my I-20 ----------
function documentsPage() {
  const d = doc(), p = pending();
  return frame('/documents', 'My I-20', [
    h('section', {class:'doc'},
      facts(['Document', 'Form I-20, Certificate of Eligibility'], ['Student', d.holder_name], ['School', d.school], ['Travel signature', badge(d.travel_signature_status, SIGNATURE[d.travel_signature_status] || d.travel_signature_status)])),
    signatureLine(d),
    p ? h('p', {class:'alert info'}, 'A request is in processing; the office expects to sign by ' + day(p.due_on) + '. ', h('a', {href:'/requests/' + idPart(p.id)}, 'Show the request')) : null,
    h('h2', {}, 'Travel signatures'),
    d.signatures.length ? h('div', {class:'table-wrap'}, h('table', {class:'table'},
      h('thead', {}, h('tr', {}, ['Signed', 'Valid until', 'Status', 'Request'].map(t => h('th', {scope:'col'}, t)))),
      h('tbody', {}, d.signatures.map(s => h('tr', {}, h('td', {'data-label':'Signed'}, shortDay(s.signed_on)), h('td', {'data-label':'Valid until'}, shortDay(s.valid_until)),
        h('td', {'data-label':'Status'}, badge(s.status, s.status === 'valid' ? 'Valid, ' + (s.days_until_lapse === 1 ? '1 day left' : s.days_until_lapse + ' days left') : 'Lapsed on ' + shortDay(s.valid_until))),
        h('td', {'data-label':'Request'}, h('a', {href:'/requests/' + idPart(s.request_id)}, 'View'))))))) : h('p', {class:'muted'}, 'No travel signature yet.'),
    !p && can('passage.travel_signature.request') ? h('div', {class:'buttons'}, h('a', {class:'button', href:'/eforms/travel-signature'}, 'Request a Travel Signature')) : null]);
}
const notFound = (text, href, label) => frame(null, 'Page Not Available', [h('p', {class:'alert info'}, text), h('div', {class:'buttons'}, h('a', {class:'button', href}, label))]);

// ---------- photo credits ----------
async function creditsPage() {
  const list = await (await fetch('/img/photos/credits.json')).json();
  const out = (href, text) => h('a', {href, target:'_blank', rel:'noopener'}, text);
  return frame(null, 'Photo Credits', [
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
  const mine = ++turn, path = location.pathname.replace(/\/+$/, '') || '/', seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  let page;
  if (!doc()) page = h('p', {class:'boot'}, 'No Form I-20 is on file for this account.');
  else if (!seg.length) page = homePage();
  else if (seg.length === 2 && seg[0] === 'eforms' && seg[1] === 'travel-signature') page = eformPage();
  else if (seg.length === 1 && seg[0] === 'requests') page = requestsPage();
  else if (seg.length === 2 && seg[0] === 'requests') page = requestPage(seg[1]);
  else if (seg.length === 1 && seg[0] === 'documents') page = documentsPage();
  else if (seg.length === 1 && seg[0] === 'credits') page = await creditsPage().catch(() => notFound('The photo credits could not be read.', '/', 'Home'));
  else page = notFound('There is no page at this address.', '/', 'Home');
  if (mine !== turn) return; // a newer navigation already drew its page
  const title = page.querySelector('h1');
  document.title = (title ? title.textContent + ' · ' : '') + 'Passage';
  root.replaceChildren(page);
}

// The office's records change on their own (a request is processed, a day passes). The page reads
// them again when it comes back into view and every few seconds, and redraws only when something
// changed and the e-form is not being filled in.
async function poll() {
  if (document.hidden || !state.ready) return;
  try { await reread(); } catch { return; }
  const busy = document.querySelector('.eform input:checked') || (document.activeElement && document.activeElement.tagName === 'INPUT');
  // Compared with what is on the page, not with the last reading: a change that arrived while a form or a
  // confirmation was open is drawn once that is over.
  if (state.stamp !== state.drawn && !busy) render();
}
document.addEventListener('visibilitychange', poll);
window.addEventListener('focus', poll);
setInterval(poll, 5000);

(async () => {
  try { await connect(); await reread(); render(); }
  catch (e) {
    root.replaceChildren(h('p', {class:'boot'}, e.code === 'no_session' ? 'Open this page with the access link the Host printed when it started.' : 'The office\'s records could not be read: ' + e.message));
  }
})();
