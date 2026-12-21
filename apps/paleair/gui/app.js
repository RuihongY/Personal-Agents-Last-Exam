// PaleAir web. Every value on these pages comes from PaleAir's Agent tools
// through the Host's MCP bridge (/api/call); nothing business-related is kept
// in the browser. Writes, when a page makes them, carry request_id and
// expected_version like any other MCP client.

import {
  parts, fmtTime, fmtDateShort, fmtDateLong, fmtDuration, money, dayOf, addDays, fmtWhen, dayDiff, fmtDateYear, shiftIso, zonedIso, fmtBirth, nameChange, realDate,
  tripDates, bagFee, tripLookup, travelersParam, safeDecode, plainMessage,
} from '/format.mjs';

// ---------- DOM helpers ----------
const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
};
// Pages redraw a region by replacing its children. The control that had focus
// is found again in the new region by what it is (tag, id, name, value, label)
// and focused, so keyboard users keep their place. A control that is disabled
// while a request runs gets focus back when it is enabled again.
const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]';
const focusKey = (e) => e.id ? '#' + e.id : /^(radio|checkbox)$/.test(e.type) && e.name ? e.type + '|' + e.name + '|' + e.value : [e.tagName, e.id, e.getAttribute('name'), /^(radio|checkbox)$/.test(e.type) ? e.value : '', e.getAttribute('aria-label'),
  (e.closest('label')?.textContent || (/^(BUTTON|A)$/.test(e.tagName) ? e.textContent : '')).trim()].join('|');
let pendingFocus = null;
function restoreFocus(node, key) {
  const match = [...node.querySelectorAll(FOCUSABLE)].find((x) => focusKey(x) === key);
  if (!match) return;
  if (match.disabled) { pendingFocus = { node, key }; return; }
  match.focus({ preventScroll: true });
}
// replaceChildren with the same handling of empty children as el().
const fill = (node, ...children) => {
  const a = document.activeElement;
  const lost = !a || a === document.body;
  const key = !lost && node.contains(a) ? focusKey(a) : lost && pendingFocus?.node === node ? pendingFocus.key : null;
  if (pendingFocus?.node === node || !lost) pendingFocus = null;
  node.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
  if (key && !node.contains(document.activeElement)) restoreFocus(node, key);
  if (node.querySelector('h1') && app()?.contains(node)) syncTitle();
};

// ---------- Host session and MCP bridge ----------
let csrf = '';
async function hostRequest(url, method = 'GET', value) {
  const r = await fetch(url, { method, headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-Pale-CSRF': csrf } : {}, ...(method === 'POST' ? { body: JSON.stringify(value) } : {}) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new HostError(r.status, out.error);
  return out;
}
// The Host turned a request away before PaleAir saw it (4xx), or failed (5xx).
class HostError extends Error {
  constructor(status, text) {
    super(status === 401 || status === 403 ? 'Your session has ended or this page is no longer allowed to act. Open the access link again; nothing was sent to PaleAir.' : (text || 'The request failed') + ' (HTTP ' + status + ').');
    this.status = status;
  }
  get reachedPaleAir() { return this.status >= 500; }
}
async function openSession() {
  const token = new URLSearchParams(location.hash.slice(1)).get('access');
  if (token) {
    history.replaceState(null, '', location.pathname + location.search);
    ({ csrf } = await hostRequest('/session', 'POST', { token }));
  } else ({ csrf } = await hostRequest('/session'));
}
// The message is PaleAir's, with its IDs and ISO times put in words for a person.
class ToolError extends Error { constructor(r) { super(plainMessage(r.message || r.error?.message || r.code || r.status || 'The request failed.')); this.code = r.code || r.status; this.result = r; } }
let lastVersion = null;
async function call(name, args = {}) {
  const r = await hostRequest('/api/call', 'POST', { name: 'paleair.' + name, arguments: args });
  if (r.version) lastVersion = r.version;
  if (!['ok', 'committed'].includes(r.status)) throw new ToolError(r);
  return r;
}
// Writes carry the version of the latest read and a new request id. If an agent
// or an event changed PaleAir in between, the write is refused as stale_version
// and is sent once more at the current version; business checks still apply
// (a confirm whose preview no longer matches is refused as preview_stale).
// If the connection drops before the answer arrives, PaleAir may already have
// committed the write. Trying again then resends the identical request (same
// request_id, version and arguments), so PaleAir replays its first answer and
// nothing is done twice.
const requestId = () => 'gui-' + crypto.randomUUID();
const unanswered = new Map();
// Writes that set a value outright with no preview (bags, a ticket correction,
// a saved traveler) pass resendOnStale: false, or a check that re-reads the thing
// being edited and says whether it is still as the page showed it. PaleAir's
// version covers all of its data, so a change elsewhere (an alert setting,
// another trip) does not stop such a write; a change to the thing itself does,
// and the page re-reads so the user decides.
async function write(name, args, { resendOnStale = true } = {}) {
  const key = name + ' ' + JSON.stringify(args);
  let sent = unanswered.get(key) || { ...args, expected_version: lastVersion, request_id: requestId() };
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await call(name, sent);
      // Once a write gets through, older lost requests are not retried: the
      // user has moved on, and pages check the trip history for them instead.
      unanswered.clear();
      return r;
    } catch (e) {
      if (e instanceof HostError && !e.reachedPaleAir) { unanswered.delete(key); throw e; }
      if (!(e instanceof ToolError)) {
        unanswered.set(key, sent);
        const lost = new Error('The connection was interrupted before PaleAir answered. Try again: the same request is sent, so nothing is done twice.');
        lost.requestId = sent.request_id;
        throw lost;
      }
      unanswered.delete(key);
      if (e.code !== 'stale_version' || attempt > 0) throw e;
      const checked = typeof resendOnStale === 'function';
      if (!(checked ? await resendOnStale().catch(() => false) : resendOnStale)) throw new ToolError({ ...e.result, code: 'stale_version', message: 'This changed after the page was drawn (an agent or PaleAir may have updated it). Check the page as it is now and try again; nothing was saved.' });
      // After a check, the version it read is the one its answer is based on.
      sent = { ...args, expected_version: (checked ? lastVersion : e.result.current_version) || lastVersion, request_id: requestId() };
    }
  }
}

// After a lost answer: the trip as PaleAir has it now and the history entry of
// the lost request, if PaleAir committed it (null otherwise).
async function committedOnTrip(tripId, lost) {
  if (!lost.requestId) return null;
  try {
    const trip = (await call('trips.get', { trip_id: tripId })).trip;
    const entry = trip.history.find((h) => h.request_id === lost.requestId);
    return entry ? { trip, entry } : null;
  } catch { return null; }
}

// For resendOnStale: whether a traveler on a trip still has the values the page
// showed (fields named by keys), the trip the same status and fare, and no new
// history entry of the given actions (for details the trip view does not show).
function travelerUnchanged(t, x, keys, actions = []) {
  const count = (trip) => trip.history.filter((h) => actions.includes(h.action)).length;
  return async () => {
    const now = (await call('trips.get', { trip_id: t.trip_id })).trip;
    const y = now.travelers.find((v) => v.traveler_id === x.traveler_id);
    return !!y && now.status === t.status && now.fare_brand === t.fare_brand && count(now) === count(t)
      && keys.every((k) => JSON.stringify(y[k]) === JSON.stringify(x[k]));
  };
}

// Used by a page's act(): an error from a write on a trip, or, when the answer
// was lost but the trip history shows PaleAir made the change, a note saying so.
async function lostButDone(tripId, e) {
  const done = e.requestId ? await committedOnTrip(tripId, e) : null;
  return done ? { text: 'Done. The connection dropped before PaleAir answered, but the trip history shows the change was made; the page shows the trip as it is now.' } : { error: e.message };
}

// ---------- Shared reference data (re-read on every page load) ----------
const ref = { airports: [], byCode: new Map(), travelers: [], labels: [], window: null, photos: null };
async function loadReference() {
  const [ap, tv, photos] = await Promise.all([call('airports.list'), call('travelers.list'), loadPhotos()]);
  ref.photos = photos;
  ref.airports = ap.airports;
  ref.byCode = new Map(ap.airports.map((a) => [a.code, a]));
  ref.travelers = tv.travelers;
  ref.labels = tv.payment_labels || [];
  // The schedule window comes with every search; an empty search on a date
  // outside it returns the window without listing anything.
  const probe = await call('flights.search', { origin: ap.airports[0].code, destination: ap.airports[1].code, depart_date: '2000-01-01' });
  ref.window = probe.schedule_window;
}
const airportLabel = (code) => { const a = ref.byCode.get(code); return a ? a.city + ' ' + a.code : code; };

// ---------- Photographs ----------
// Real photographs, files of this GUI (gui/public/photos/): one for each
// airport's city and one for each aircraft model. photos.json lists each
// file's author, license and source page; it is read once, and a missing list
// is an error like any missing file.
let photoBook = null;
async function loadPhotos() {
  if (photoBook) return photoBook;
  const r = await fetch('/photos/photos.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('The photo list could not be read (HTTP ' + r.status + ').');
  const list = (await r.json()).photos;
  photoBook = { airport: new Map(list.filter((p) => p.airport).map((p) => [p.airport, p])), aircraft: new Map(list.filter((p) => p.aircraft).map((p) => [p.aircraft, p])) };
  return photoBook;
}
// A photo with its credit: the author, linked to the source page, and the
// license, linked where it has a deed; a CC BY-SA photo also says it was
// resized, as the license asks.
const outLink = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
function photoCredit(p) {
  const license = p.license_url ? outLink(p.license_url, p.license) : p.license.toLowerCase();
  return ['Photo: ', outLink(p.source_url, p.author), ', ', license, p.credit_required ? ', resized' : ''];
}
function photoFigure(p, cls, alt = p ? p.description : '') {
  if (!p) return null;
  return el('figure', { class: 'photo ' + cls },
    el('img', { src: '/photos/' + p.file, alt, width: p.width, height: p.height, decoding: 'async' }),
    el('figcaption', { class: 'photo-credit' }, photoCredit(p)));
}
const placePhoto = (code, cls) => photoFigure(ref.photos?.airport.get(code), cls);

// ---------- Router ----------
const routes = [];
const route = (pattern, render) => routes.push({ pattern, render });
let navigated = false;
function go(path, replace = false) {
  if (replace || path === location.pathname + location.search + location.hash) history.replaceState(null, '', path); else history.pushState(null, '', path);
  navigated = true;
  render().catch(showFatal);
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
window.addEventListener('popstate', () => render().catch(showFatal));

let stopLive = null;
// Pages re-read PaleAir when the tab regains focus and every few seconds, so a
// change made through MCP or by an event shows up without a reload.
function live(refresh, everyMs = 4000) {
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden || document.querySelector('dialog[open]')) return;
    busy = true;
    try { await refresh(); syncTitle(); } catch (e) { setStatus(e.message, true); } finally { busy = false; }
  };
  const onVis = () => { if (!document.hidden) tick(); };
  const timer = setInterval(tick, everyMs);
  window.addEventListener('focus', tick);
  document.addEventListener('visibilitychange', onVis);
  stopLive = () => { clearInterval(timer); window.removeEventListener('focus', tick); document.removeEventListener('visibilitychange', onVis); };
}

// Reads overlap: a periodic refresh may still be waiting for PaleAir when the
// user acts and a newer read starts. Each read asks whether it is still the
// latest before it changes the page, so an older answer never draws over a
// newer one (for example the previous flight's seat map under a new tab).
function latestOnly() {
  let n = 0;
  return () => { const mine = ++n; return () => mine === n; };
}
// A periodic refresh redraws the page, which would take the cursor out of a
// field the user is typing in. Pages skip the refresh while that is so; what
// they send is still checked by PaleAir.
function typingIn(box) {
  const a = document.activeElement;
  return !!a && box.contains(a) && a.matches('input:not([type=checkbox]):not([type=radio]), textarea');
}

const app = () => document.querySelector('#app');
let statusLine;
// Quiet outcomes ("Updated") are announced only; a failed refresh or action is
// also shown above the page, because the page may now be out of date.
let refreshError;
function setStatus(text, error = false) {
  if (statusLine) statusLine.textContent = text;
  if (!refreshError) return;
  refreshError.hidden = !error;
  refreshError.textContent = error ? 'This page could not be updated: ' + text + ' It tries again every few seconds.' : '';
}
function showFatal(error) {
  app().replaceChildren(header(''), el('main', { class: 'page' }, el('h1', {}, 'Something went wrong'), el('p', { class: 'page-error', role: 'alert' }, error.message)));
  syncTitle();
  if (!rendering) app().setAttribute('aria-busy', 'false');
}

function header(current) {
  const link = (href, label, id) => el('a', { href, 'data-link': true, 'aria-current': current === id ? 'page' : false }, label);
  return el('header', { class: 'site-header' }, el('div', { class: 'bar' },
    el('a', { class: 'brand', href: '/', 'data-link': true }, el('img', { src: '/logo.svg', alt: '' }), 'PaleAir'),
    el('nav', { class: 'main-nav', 'aria-label': 'Main' },
      link('/', 'Book', 'book'), link('/trips', 'My trips', 'trips'), link('/status', 'Flight status', 'status'), link('/account', 'Account', 'account')),
    el('a', { class: 'account-chip', href: '/account', 'data-link': true }, el('span', { class: 'avatar', 'aria-hidden': 'true' }, '\u{1F464}'), 'My account')));
}
function footer() {
  return el('footer', { class: 'site-footer' },
    el('div', { class: 'footer-inner' },
      el('nav', { class: 'footer-links', 'aria-label': 'Footer' },
        el('a', { href: '/', 'data-link': true }, 'Book flights'),
        el('a', { href: '/trips', 'data-link': true }, 'My trips'),
        el('a', { href: '/status', 'data-link': true }, 'Flight status'),
        el('a', { href: '/account#credits', 'data-link': true }, 'Travel credits'),
        el('a', { href: '/account', 'data-link': true }, 'Account')),
      el('div', { class: 'footer-copy' }, '© PaleAir Airlines')));
}
// The header stays in place from page to page (only the current-page mark
// moves), so a click on the menu while a page is drawing is never lost.
function frame(current, ...main) {
  statusLine = el('p', { class: 'status-line sr-only', role: 'status', 'aria-live': 'polite' });
  const fresh = header(current);
  const old = app().firstElementChild;
  refreshError = el('p', { class: 'refresh-error', role: 'alert', hidden: true });
  if (old && old.matches('header.site-header')) {
    const marks = [...fresh.querySelectorAll('.main-nav a')].map((a) => a.getAttribute('aria-current'));
    old.querySelectorAll('.main-nav a').forEach((a, i) => { if (marks[i]) a.setAttribute('aria-current', marks[i]); else a.removeAttribute('aria-current'); });
    while (old.nextSibling) old.nextSibling.remove();
    app().append(el('main', {}, refreshError, ...main), statusLine, footer());
  } else app().replaceChildren(fresh, el('main', {}, refreshError, ...main), statusLine, footer());
}
function syncTitle() {
  const h1 = app()?.querySelector('main h1');
  document.title = h1 ? h1.textContent.trim() + ' | PaleAir' : 'PaleAir';
}
// After a page is drawn: the window title names it, and after a click on a
// link the page starts at the top with focus on its heading (screen readers
// announce the new page). Back and forward keep the browser's own behavior.
function afterRender() {
  const h1 = app().querySelector('main h1');
  syncTitle();
  if (!navigated) return;
  navigated = false;
  if (!location.hash) window.scrollTo(0, 0);
  if (h1 && !app().contains(document.activeElement)) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
}

async function renderOnce() {
  if (stopLive) { stopLive(); stopLive = null; }
  const path = location.pathname;
  for (const r of routes) {
    const m = path.match(r.pattern);
    if (m) return r.render(...m.slice(1));
  }
  frame('', el('div', { class: 'page' }, el('h1', {}, 'Page not found'), el('p', {}, el('a', { href: '/', 'data-link': true }, 'Go to flight search'))));
}
// One page renders at a time. A navigation during a render (a quick click, back
// or forward) renders again for the latest address once the current render is
// done, so a slow earlier page never replaces a later one. #app is aria-busy
// until the page has drawn its first data.
let rendering = null, renderAgain = false;
function render() {
  app().setAttribute('aria-busy', 'true');
  if (rendering) { renderAgain = true; return rendering; }
  rendering = (async () => {
    try {
      do {
        renderAgain = false;
        try { await renderOnce(); } catch (e) { if (!renderAgain) showFatal(e); }
      } while (renderAgain);
    } finally { rendering = null; app().setAttribute('aria-busy', 'false'); afterRender(); }
  })();
  return rendering;
}

// A page address with values the page cannot use, for example one edited by hand.
function badLink(current, message) {
  frame(current, el('div', { class: 'page' }, el('h1', {}, 'This link does not work'), el('p', { class: 'page-error', role: 'alert' }, message),
    el('p', {}, el('a', { href: '/', 'data-link': true }, 'Start a new search'))));
}
// Search fields shared by the results and review pages, or an error message.
function searchParams(q) {
  const travelers = travelersParam(q.get('travelers'));
  const code = (k) => (q.get(k) || '').trim().toUpperCase();
  const search = { from: code('from'), to: code('to'), depart: q.get('depart') || '', ret: q.get('return') || '', travelers };
  if (!search.from || !search.to || !search.depart) return { error: 'The link is missing where or when to fly.' };
  for (const k of ['from', 'to']) if (!ref.byCode.has(search[k])) return { error: 'PaleAir does not fly to an airport with the code "' + search[k] + '".' };
  if (search.from === search.to) return { error: 'The link has the same airport for From and To.' };
  if (!realDate(search.depart)) return { error: 'The departure date in the link is not a date (use YYYY-MM-DD).' };
  if (search.ret && !realDate(search.ret)) return { error: 'The return date in the link is not a date (use YYYY-MM-DD).' };
  if (search.ret && search.ret < search.depart) return { error: 'The return date in the link is before the departure date.' };
  if (travelers == null) return { error: 'The number of travelers must be a whole number from 1 to 6.' };
  return { search };
}

// ---------- Home: booking card ----------
function airportSelect(id, value) {
  const s = el('select', { id, name: id, required: true },
    ...ref.airports.map((a) => el('option', { value: a.code, selected: a.code === value }, a.city + ' (' + a.code + ')')));
  return s;
}
function bookForm(initial, { compact = false } = {}) {
  const w = ref.window;
  const today = w.first_date;
  const v = { from: 'HBC', to: 'PNR', depart: addDays(today, 7 <= dayDiff(today, w.last_date) ? 7 : 0), ret: '', travelers: 1, ...initial };
  if (!initial.ret && !initial.oneway) v.ret = addDays(v.depart, Math.min(3, dayDiff(v.depart, w.last_date)));
  const roundtrip = !initial.oneway && Boolean(v.ret);
  const from = airportSelect('from', v.from), to = airportSelect('to', v.to);
  const depart = el('input', { type: 'date', id: 'depart', name: 'depart', value: v.depart, min: w.first_date, max: w.last_date, required: true });
  const ret = el('input', { type: 'date', id: 'return', name: 'return', value: roundtrip ? v.ret : '', min: v.depart, max: w.last_date, disabled: !roundtrip });
  // PaleAir has no passenger types (adult, child): a traveler is a traveler.
  const travelers = el('select', { id: 'travelers', name: 'travelers' }, ...[1, 2, 3, 4, 5, 6].map((n) => el('option', { value: n, selected: n === Number(v.travelers) }, n + (n === 1 ? ' traveler' : ' travelers'))));
  const error = el('p', { class: 'form-error', role: 'alert' });
  const rt = el('input', { type: 'radio', name: 'trip', value: 'roundtrip', checked: roundtrip });
  const ow = el('input', { type: 'radio', name: 'trip', value: 'oneway', checked: !roundtrip });
  const sync = () => { ret.disabled = ow.checked; if (ow.checked) ret.value = ''; else if (!ret.value) ret.value = addDays(depart.value, Math.min(3, dayDiff(depart.value, w.last_date))); ret.min = depart.value; };
  rt.addEventListener('change', sync); ow.addEventListener('change', sync); depart.addEventListener('change', sync);
  // The airport names under From and To follow the selects.
  const fromHint = el('div', { class: 'hint' }), toHint = el('div', { class: 'hint' });
  const names = () => { fromHint.textContent = ref.byCode.get(from.value)?.name || ''; toHint.textContent = ref.byCode.get(to.value)?.name || ''; };
  names();
  from.addEventListener('change', names); to.addEventListener('change', names);
  const swap = el('button', { type: 'button', class: 'swap', 'aria-label': 'Swap origin and destination', onclick: () => { const x = from.value; from.value = to.value; to.value = x; names(); } }, '⇄');
  const field = (label, input) => el('div', { class: 'field' }, el('label', { for: input.id }, label), input);
  const submit = (e) => {
    e.preventDefault();
    error.textContent = '';
    if (from.value === to.value) { error.textContent = 'Choose different airports for From and To.'; return; }
    if (!depart.value) { error.textContent = 'Choose a departure date.'; return; }
    if (!ow.checked && !ret.value) { error.textContent = 'Choose a return date, or choose One-way.'; return; }
    if (!ow.checked && ret.value < depart.value) { error.textContent = 'The return date is before the departure date.'; return; }
    const q = new URLSearchParams({ from: from.value, to: to.value, depart: depart.value, travelers: travelers.value });
    if (!ow.checked && ret.value) q.set('return', ret.value);
    go('/flights?' + q);
  };
  if (compact) {
    // Same order as the home form: trip type, airports, dates, travelers.
    const cell = (area, ...kids) => el('div', { class: 's-' + area }, ...kids);
    return el('form', { onsubmit: submit, 'aria-label': 'Change search' },
      el('div', { class: 'trip-type s-trip', role: 'radiogroup', 'aria-label': 'Trip type' }, el('label', {}, rt, 'Roundtrip'), el('label', {}, ow, 'One-way')),
      cell('from', field('From', from), fromHint),
      cell('swap', swap),
      cell('to', field('To', to), toHint),
      cell('depart', field('Depart', depart), el('div', { class: 'hint' })),
      cell('ret', field('Return', ret), el('div', { class: 'hint' })),
      cell('trav', field('Travelers', travelers), el('div', { class: 'hint' })),
      cell('go', el('button', { class: 'btn', type: 'submit' }, 'Update'), el('div', { class: 'hint' })),
      error);
  }
  return el('form', { onsubmit: submit, 'aria-label': 'Book a flight' },
    el('div', { class: 'trip-type', role: 'radiogroup', 'aria-label': 'Trip type' }, el('label', {}, rt, 'Roundtrip'), el('label', {}, ow, 'One-way')),
    el('div', { class: 'grid2' }, field('From', from), el('div', { class: 's-swap' }, swap), field('To', to)),
    el('div', { class: 'grid2b' }, field('Depart', depart), field('Return', ret)),
    el('div', { class: 'grid2b' }, field('Travelers', travelers), el('div')),
    error,
    el('div', { class: 'card-actions' },
      el('button', { class: 'btn', type: 'submit' }, 'Find flights'),
      el('a', { class: 'btn secondary', href: '/account#credits', 'data-link': true }, 'Find your travel credits')),
    el('p', { class: 'form-note' }, 'PaleAir\'s schedule runs from ' + fmtDateShort(w.first_date) + ' to ' + fmtDateShort(w.last_date) + '. Prices include taxes and fees.'));
}

function statusForm() {
  const number = el('input', { id: 'flight-number', name: 'flight', placeholder: 'PA218', required: true, pattern: '[A-Za-z0-9]{2}[0-9]{1,4}', autocomplete: 'off' });
  const date = el('input', { type: 'date', id: 'status-date', name: 'date', value: ref.window.first_date, min: ref.window.first_date, max: ref.window.last_date, required: true });
  return el('form', { onsubmit: (e) => { e.preventDefault(); go('/status?' + new URLSearchParams({ flight: number.value.toUpperCase(), date: date.value })); } },
    el('div', { class: 'grid2b' }, el('div', { class: 'field' }, el('label', { for: 'flight-number' }, 'Flight number'), number), el('div', { class: 'field' }, el('label', { for: 'status-date' }, 'Date'), date)),
    el('div', { class: 'card-actions' }, el('button', { class: 'btn', type: 'submit' }, 'Check status')));
}
function tripsShortcut(label, note) {
  return el('div', {}, el('p', {}, note), el('div', { class: 'card-actions' }, el('a', { class: 'btn', href: '/trips', 'data-link': true }, label)));
}

route(/^\/$/, async () => {
  await loadReference();
  const [policies, carriers] = await Promise.all([call('policies.get'), call('carriers.list')]);
  const tabs = [
    ['book', 'Book', () => bookForm({})],
    ['status', 'Flight status', statusForm],
    ['checkin', 'Check-in', () => tripsShortcut('Go to my trips', 'Check-in opens ' + policies.checkin.opens_hours_before + ' hours before departure. Choose the trip to check in from My trips.')],
    ['trips', 'My trips', () => tripsShortcut('View my trips', 'See upcoming and past trips, change or cancel a flight, and get receipts.')],
  ];
  // Each tab's panel is built once and kept, so switching tabs keeps what was typed.
  const panels = tabs.map(([id, , make], i) => el('div', { class: 'card-body', role: 'tabpanel', id: 'panel-' + id, 'aria-labelledby': 'tab-' + id, hidden: i !== 0 }, make()));
  const select = (i, focus) => tabButtons.forEach((b, j) => {
    b.setAttribute('aria-selected', String(i === j)); b.tabIndex = i === j ? 0 : -1; panels[j].hidden = i !== j;
    if (i === j && focus) b.focus();
  });
  const tabButtons = tabs.map(([id, label], i) => el('button', { type: 'button', role: 'tab', id: 'tab-' + id, 'aria-controls': 'panel-' + id, 'aria-selected': i === 0 ? 'true' : 'false', tabindex: i === 0 ? '0' : '-1',
    onclick: () => select(i, false),
    onkeydown: (e) => {
      const n = tabs.length, to = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
      if (to != null) { e.preventDefault(); select(to, true); }
    } }, label));
  const partners = carriers.carriers.filter((c) => !c.home).map((c) => c.name);
  const countries = [...new Set(ref.airports.map((a) => a.country))].map((c) => /^United /.test(c) ? 'the ' + c : c);
  // The hub's photo fills the hero; every other city has a card with a search
  // from the hub a week from the first schedule day.
  const HUB = 'HBC';
  const hubPhoto = ref.photos.airport.get(HUB);
  const w = ref.window;
  const depart = addDays(w.first_date, 7 <= dayDiff(w.first_date, w.last_date) ? 7 : 0);
  const nonHub = ref.airports.filter((a) => a.code !== HUB);
  let featured = nonHub[0] || ref.airports[0];
  const featureBox = el('div', { class: 'explore-feature' });
  const drawFeature = () => {
    const a = featured;
    const href = '/flights?from=' + HUB + '&to=' + a.code + '&depart=' + depart + '&travelers=1';
    fill(featureBox,
      placePhoto(a.code, 'explore-photo'),
      el('div', { class: 'explore-caption' },
        el('div', {},
          el('h3', {}, a.city + ' (' + a.code + ')'),
          el('p', {}, a.name + ' · ' + a.country)),
        el('a', { class: 'btn', href, 'data-link': true }, 'Flights from ' + cityOf(HUB), el('span', { class: 'sr-only' }, ' to ' + a.city))));
  };
  drawFeature();
  const byCountry = [...new Set(ref.airports.map((a) => a.country))].map((country) => ({
    country,
    airports: ref.airports.filter((a) => a.country === country),
  }));
  const popular = ['PNR', 'SBY'].map((code) => ref.airports.find((a) => a.code === code)).filter(Boolean);
  frame('book',
    el('section', { class: 'hero' },
      hubPhoto ? el('img', { class: 'hero-photo', src: '/photos/' + hubPhoto.file, alt: '', decoding: 'async' }) : null,
      el('div', { class: 'inner' },
        el('div', { class: 'booking-card' }, el('div', { class: 'card-tabs', role: 'tablist', 'aria-label': 'What do you want to do?' }, tabButtons), ...panels),
        el('div', { class: 'hero-copy' },
          el('h1', {}, 'Where to next?'),
          el('p', { class: 'hero-lead' }, 'Fly PaleAir' + (partners.length ? ' and our partner ' + listOf(partners) : '') + ' to ' + ref.airports.length + ' cities in ' + listOf(countries) + '.'),
          el('div', { class: 'hero-panel' },
            el('ul', { class: 'hero-highlights' },
              el('li', {}, el('strong', {}, 'Three clear fares'), el('span', {}, 'Basic, Standard and Flex rules shown before you buy.')),
              el('li', {}, el('strong', {}, '24-hour free cancellation'), el('span', {}, 'Full refund within ' + policies.free_cancellation_hours + ' hours of ticketing.')),
              el('li', {}, el('strong', {}, 'Hub departures'), el('span', {}, 'Nonstop routes from ' + cityOf(HUB) + ' across the U.S. and Portugal.'))),
            el('a', { class: 'btn secondary', href: '/trips', 'data-link': true }, 'Manage my trips')))),
      hubPhoto ? el('p', { class: 'hero-credit' }, cityOf(HUB) + '. ', photoCredit(hubPhoto)) : null),
    popular.length ? el('section', { class: 'home-band', 'aria-labelledby': 'popular-title' },
      el('div', { class: 'home-band-inner' },
        el('h2', { id: 'popular-title' }, 'Popular routes from ' + cityOf(HUB)),
        el('div', { class: 'route-strips' }, ...popular.map((a) => el('div', { class: 'route-strip' },
          el('div', {}, el('strong', {}, cityOf(HUB) + ' to ' + a.city), el('span', { class: 'route-sub' }, a.code + ' · ' + fmtDateShort(depart) + ' · Nonstop')),
          el('a', { class: 'btn secondary', href: '/flights?from=' + HUB + '&to=' + a.code + '&depart=' + depart + '&travelers=1', 'data-link': true }, 'Search flights', el('span', { class: 'sr-only' }, ' to ' + a.city))))))) : null,
    el('section', { class: 'destinations', 'aria-labelledby': 'dest-title' },
      el('h2', { id: 'dest-title' }, 'Explore destinations'),
      el('p', { class: 'dest-lead' }, 'Choose a city to preview the destination or search nonstop and connecting flights from ' + cityOf(HUB) + '.'),
      el('div', { class: 'explore-layout' },
        featureBox,
        el('div', { class: 'explore-directory' },
          ...byCountry.map((grp) => el('div', { class: 'country-group' },
            el('h3', {}, grp.country),
            el('ul', { class: 'city-list' }, ...grp.airports.map((a) => el('li', {},
              el('div', { class: 'city-main' },
                el('button', { type: 'button', class: 'city-pick', 'aria-pressed': String(a.code === featured.code), onclick: () => { featured = a; drawFeature(); boxUpdate(); } }, a.city + ' (' + a.code + ')'),
                el('span', { class: 'city-sub' }, a.code === HUB ? 'PaleAir\'s hub' : a.name)),
              a.code === HUB ? el('span', { class: 'badge' }, 'Hub') : el('a', { href: '/flights?from=' + HUB + '&to=' + a.code + '&depart=' + depart + '&travelers=1', 'data-link': true }, 'Flights', el('span', { class: 'sr-only' }, ' from ' + cityOf(HUB) + ' to ' + a.city)))))))),
      ),
      el('p', { class: 'dest-credits' }, 'Destination photography: ', ...ref.airports.flatMap((a, i) => {
        const ph = ref.photos?.airport.get(a.code);
        return ph ? [i ? ' · ' : '', a.code + ' ', photoCredit(ph)] : [];
      }))));
  function boxUpdate() {
    document.querySelectorAll('.city-pick').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.textContent.includes('(' + featured.code + ')')));
    });
  }
});

// ---------- Search results ----------
const TIME_BANDS = { any: null, morning: [0, 12], afternoon: [12, 18], evening: [18, 24] };
function optionStops(o) { return o.stops === 0 ? 'Nonstop' : o.stops === 1 ? '1 stop' : o.stops + ' stops'; }

function flightCard(o, open, toggle, inlineDetails = true) {
  const first = o.flights[0], last = o.flights[o.flights.length - 1];
  const plusDays = dayDiff(dayOf(o.departs_at), dayOf(o.arrives_at));
  const numbers = o.flights.map((f) => f.flight_number + (f.operating_carrier.code !== f.marketing_carrier.code ? ' (operated by ' + f.operating_carrier.name + ')' : '')).join(' · ');
  const details = inlineDetails && open ? el('div', { class: 'details', 'data-details': o.option_id }, 'Loading flight details…') : null;
  return el('div', { class: 'flight-card' },
    el('div', { class: 'stops' }, optionStops(o) + (o.connections.length ? ' · ' + o.connections.map((c) => fmtDuration(c.minutes) + ' in ' + c.airport.code).join(', ') : '')),
    el('div', { class: 'times' }, el('span', {}, fmtTime(o.departs_at)), el('span', {}, fmtTime(o.arrives_at), plusDays > 0 ? el('sup', {}, ' +' + plusDays) : null)),
    el('div', { class: 'route' }, el('span', {}, first.origin.code), el('div', { class: 'line' }, el('span', {}, fmtDuration(o.duration_minutes))), el('span', {}, last.destination.code)),
    el('div', { class: 'flight-meta' }, numbers),
    el('button', { type: 'button', class: 'details-toggle', 'aria-expanded': String(open), onclick: toggle }, el('span', { 'aria-hidden': 'true' }, open ? '▴ ' : '▾ '), 'Details', el('span', { class: 'sr-only' }, ' for ' + optionWords(o))),
    details);
}
async function fillDetails(box, o, travelers, roundTrip) {
  const rows = [];
  const models = new Set();
  for (const f of o.flights) {
    const r = await call('fares.get', { listing_id: f.listing_id, travelers, trip_type: roundTrip ? 'round_trip' : 'one_way' });
    const fl = r.flight;
    rows.push(el('tr', {}, el('td', {}, fl.flight_number), el('td', {}, fl.origin.city + ' (' + fl.origin.code + ') ' + fmtTime(fl.departs_at) + ' → ' + fl.destination.city + ' (' + fl.destination.code + ') ' + fmtTime(fl.arrives_at))));
    rows.push(el('tr', {}, el('td', {}, 'Operated by'), el('td', {}, fl.operating_carrier.name + ' (' + fl.operating_carrier.country + ')' + (r.other_listings?.length ? ' · also sold as ' + r.other_listings.map((x) => x.split('-')[0]).join(', ') : ''))));
    rows.push(el('tr', {}, el('td', {}, 'Aircraft'), el('td', {}, fl.aircraft || '—')));
    rows.push(el('tr', {}, el('td', {}, 'Flight time'), el('td', {}, fmtDuration(fl.duration_minutes))));
    if (fl.aircraft) models.add(fl.aircraft);
  }
  const photos = [...models].map((m) => photoFigure(ref.photos?.aircraft.get(m), 'aircraft-photo', m + ': ' + (ref.photos?.aircraft.get(m)?.description || '')));
  fill(box, el('table', {}, el('tbody', {}, rows)), photos.some(Boolean) ? el('div', { class: 'aircraft-photos' }, photos) : null);
}
// The flight an option is, in words: flight numbers, stops and departure time.
const optionWords = (o) => o.flights.map((f) => f.flight_number).join(' and ') + ', ' + optionStops(o) + ', departing ' + fmtTime(o.departs_at);
// A fare cell is a link-like button to the next step. Its accessible name
// starts with what it shows (WCAG 2.5.3) and names the flight, so no two
// cells on a page share a name. A cell that cannot be chosen still names its
// fare, because on narrow screens the brand headings are hidden.
function fareCell(o, fare, { lockedBrand, onPick, travelers = 1 }) {
  const locked = lockedBrand && fare.fare_brand !== lockedBrand;
  const usable = fare.offered && fare.available && !locked;
  const few = fare.seats_left > 0 && fare.seats_left < travelers;
  const reason = !fare.offered ? (fare.not_offered_reason || 'Not sold on this flight.') : !fare.available ? (few ? 'Only ' + fare.seats_left + ' left, not enough for ' + travelers + ' travelers' : 'Sold out') : locked ? 'Your trip uses one fare for every flight' : null;
  const left = usable && fare.seats_left <= 5 ? fare.seats_left + (fare.seats_left === 1 ? ' seat' : ' seats') + ' left at this price' : null;
  return el('button', { type: 'button', class: 'fare-cell', disabled: !usable,
    'aria-label': (usable ? 'From ' + money(fare.price_per_traveler_cents) + ' ' + fare.name + (left ? ', ' + left : '') : fare.name + ': ' + reason) + ', ' + optionWords(o),
    onclick: usable ? () => onPick(fare) : null },
  usable ? [el('span', {}, 'From'), el('span', { class: 'price' }, money(fare.price_per_traveler_cents)), el('span', {}, fare.name), left ? el('span', { class: 'left' }, left) : null]
    : [el('span', { class: 'fare-name' }, fare.name), el('span', {}, reason)]);
}

route(/^\/flights$/, async () => {
  await loadReference();
  const q = new URLSearchParams(location.search);
  const { search, error: linkError } = searchParams(q);
  if (linkError) return badLink('book', linkError);
  const out = q.get('out'), brand = q.get('brand');
  const roundTrip = Boolean(search.ret);
  const leg = roundTrip && out ? 'return' : 'outbound';
  const filters = { stops: q.get('stops') || 'any', carrier: q.get('carrier') || 'any', time: q.get('time') || 'any', sort: q.get('sort') || 'departure' };
  const opened = new Set();
  const strip = el('div', { class: 'search-strip' }, bookForm({ from: search.from, to: search.to, depart: search.depart, ret: search.ret, oneway: !roundTrip, travelers: search.travelers }, { compact: true }));
  const body = el('div', { class: 'results' });
  frame('book', strip, body);
  let lastJson = '';
  let brands = [];
  try { brands = (await call('policies.get')).fare_brands; } catch (e) { /* the compare table is optional */ }

  const setQuery = (changes) => { for (const [k, v] of Object.entries(changes)) { if (v == null || v === 'any' || (k === 'sort' && v === 'departure')) q.delete(k); else q.set(k, v); } go('/flights?' + q, true); };
  const chip = (label, key, choices) => el('label', { class: 'chip' }, label, el('select', { 'aria-label': label, onchange: (e) => setQuery({ [key]: e.target.value }) },
    ...choices.map(([v, t]) => el('option', { value: v, selected: filters[key] === v }, t))));

  function compareDialog() {
    const d = el('dialog', { 'aria-label': 'Compare fare types' },
      el('header', {}, el('h2', {}, 'Compare fare types'), el('button', { type: 'button', class: 'close-x', 'aria-label': 'Close', onclick: () => d.close() }, '×')),
      el('div', { class: 'dialog-body' }, el('table', { class: 'compare' },
        el('thead', {}, el('tr', {}, el('th', {}, ''), ...brands.map((b) => el('th', {}, b.name)))),
        el('tbody', {}, ...[
          ['Changes', (b) => b.changes],
          ['Close-in changes', (b) => b.late_change || (b.settings?.change_allowed ? 'No extra fee for changes close to departure.' : 'Changes are not allowed.'), 'late_change'],
          ['Cancellation', (b) => b.cancellation],
          ['Seat selection', (b) => b.seat_selection],
          ['Bags', (b) => b.bags],
          ['Trip type', (b) => b.round_trip_only || 'Sold on one-way and round trips.', 'round_trip_only']]
          .filter(([, , key]) => !key || brands.some((b) => b[key]))
          .map(([label, text]) => el('tr', {}, el('th', { scope: 'row' }, label), ...brands.map((b) => el('td', {}, text(b) || '—'))))))));
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
  }

  const begin = latestOnly();
  async function draw(force) {
    const current = begin();
    const args = { origin: search.from, destination: search.to, depart_date: search.depart, travelers: search.travelers };
    if (roundTrip) args.return_date = search.ret;
    let r;
    try { r = await call('flights.search', args); } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      if (current()) body.replaceChildren(el('p', { class: 'page-error', role: 'alert' }, e.message));
      return;
    }
    if (!current()) return;
    const json = JSON.stringify(r[leg === 'return' ? 'return' : 'outbound']) + JSON.stringify(r.outbound?.options.find((o) => o.option_id === out));
    if (!force && json === lastJson) return;
    lastJson = json;
    const slice = leg === 'return' ? r.return : r.outbound;
    const chosenOut = out ? r.outbound.options.find((o) => o.option_id === out) : null;
    const brandList = (slice.options[0]?.fares || []).map((f) => ({ id: f.fare_brand, name: f.name }));
    const carriers = [...new Map(slice.options.flatMap((o) => o.flights.map((f) => [f.marketing_carrier.code, f.marketing_carrier.name]))).entries()];
    let shown = slice.options.filter((o) => {
      if (filters.stops === 'nonstop' && o.stops !== 0) return false;
      if (filters.stops === 'one' && o.stops > 1) return false;
      if (filters.carrier !== 'any' && !o.flights.every((f) => f.marketing_carrier.code === filters.carrier)) return false;
      const band = TIME_BANDS[filters.time];
      if (band) { const h = parts(o.departs_at).h; if (h < band[0] || h >= band[1]) return false; }
      return true;
    });
    // On the return step only the departing flight's fare can be bought, so
    // "Lowest price" sorts by that fare.
    const cheapest = (o) => Math.min(...o.fares.filter((f) => f.offered && f.available && (leg !== 'return' || !brand || f.fare_brand === brand)).map((f) => f.price_per_traveler_cents), Infinity);
    const sorters = { departure: (a, b) => a.departs_at.localeCompare(b.departs_at), price: (a, b) => cheapest(a) - cheapest(b), duration: (a, b) => a.duration_minutes - b.duration_minutes, arrival: (a, b) => Date.parse(a.arrives_at) - Date.parse(b.arrives_at) };
    shown = shown.slice().sort(sorters[filters.sort] || sorters.departure);

    let picked = false;
    const onPick = (o) => (fare) => {
      if (picked) return;
      picked = true;
      if (roundTrip && leg === 'outbound') { setQueryPush({ out: o.option_id, brand: fare.fare_brand }); return; }
      const sel = new URLSearchParams({ from: search.from, to: search.to, depart: search.depart, travelers: String(search.travelers), brand: fare.fare_brand });
      if (roundTrip) { sel.set('return', search.ret); sel.set('out', out); sel.set('back', o.option_id); } else sel.set('out', o.option_id);
      go('/book/review?' + sel);
    };
    const setQueryPush = (changes) => { for (const [k, v] of Object.entries(changes)) q.set(k, v); go('/flights?' + q); };

    // One row per flight: the flight, then its fare for each brand. On a wide
    // screen the fares line up under the brand headings; on a narrow one they
    // sit side by side inside the flight's own card.
    const grid = el('div', { class: 'fare-grid' });
    grid.style.setProperty('--brands', String(brandList.length || 3));
    grid.append(el('div', { class: 'fare-heads', 'aria-hidden': 'true' }, el('div', {}), ...brandList.map((b) => {
      const info = brands.find((x) => x.brand_id === b.id);
      return el('div', { class: 'fare-head' }, el('strong', {}, 'PaleAir ' + b.name), el('small', {}, info ? info.bags.split('.')[0] : ''));
    })));
    const rows = el('div', { class: 'fare-rows', role: 'list', 'aria-label': 'Flights' });
    grid.append(rows);
    for (const o of shown) {
      const isOpen = opened.has(o.option_id);
      const card = flightCard(o, isOpen, () => { if (opened.has(o.option_id)) opened.delete(o.option_id); else opened.add(o.option_id); draw(true).catch((e) => setStatus(e.message, true)); }, false);
      const drawer = isOpen ? el('div', { class: 'details details-drawer', 'data-details': o.option_id }, 'Loading flight details…') : null;
      const rowEl = el('div', { class: 'fare-row', role: 'listitem' }, card,
        el('div', { class: 'fare-cells' }, ...o.fares.map((f) => fareCell(o, f, { lockedBrand: leg === 'return' ? brand : null, onPick: onPick(o), travelers: search.travelers }))),
        drawer);
      rows.append(rowEl);
      if (isOpen) fillDetails(drawer, o, search.travelers, roundTrip).catch((e) => { drawer.textContent = e.message; });
    }
    const date = leg === 'return' ? search.ret : search.depart;
    // An airline in the address that has no flights here stays visible as chosen.
    const carrierChoices = [['any', 'Any'], ...carriers];
    if (filters.carrier !== 'any' && !carriers.some(([c]) => c === filters.carrier)) carrierChoices.push([filters.carrier, filters.carrier + ' (no flights)']);
    // The departing flight chosen for a round trip is no longer on sale.
    const outGone = leg === 'return' && !chosenOut;
    const chooseOut = () => { q.delete('out'); q.delete('brand'); go('/flights?' + q); };
    body.replaceChildren(...[
      el('div', { class: 'chips' },
        chip('Sort', 'sort', [['departure', 'Departure time'], ['arrival', 'Arrival time'], ['price', 'Lowest price'], ['duration', 'Shortest travel time']]),
        chip('Stops', 'stops', [['any', 'Any'], ['nonstop', 'Nonstop only'], ['one', '1 stop or fewer']]),
        chip('Airline', 'carrier', carrierChoices),
        chip('Departure', 'time', [['any', 'Any time'], ['morning', 'Before noon'], ['afternoon', 'Noon to 6 PM'], ['evening', 'After 6 PM']]),
        el('button', { type: 'button', class: 'chip-reset', onclick: () => setQuery({ sort: null, stops: null, carrier: null, time: null }) }, 'Reset all')),
      chosenOut ? el('div', { class: 'selected-out' },
        el('div', {}, el('strong', {}, 'Departing flight: '), fmtDateShort(dayOf(chosenOut.departs_at)) + ', ' + fmtTime(chosenOut.departs_at) + ' ' + chosenOut.flights[0].origin.code + ' → ' + fmtTime(chosenOut.arrives_at) + ' ' + chosenOut.flights[chosenOut.flights.length - 1].destination.code + ' · ' + (brands.find((b) => b.brand_id === brand)?.name || brand)),
        el('button', { type: 'button', class: 'btn secondary', onclick: () => { q.delete('out'); q.delete('brand'); go('/flights?' + q); } }, 'Change')) : null,
      el('div', { class: 'leg-head' },
        el('h1', {}, (leg === 'return' ? 'Return on: ' : 'Depart on: ') + fmtDateLong(date)),
        el('span', { class: 'leg-progress' }, roundTrip ? (leg === 'return' ? 'Step 2 of 2: choose your return flight' : 'Step 1 of 2: choose your departing flight') : 'One-way')),
      el('p', { class: 'info-note' }, airportLabel(slice.origin) + ' to ' + airportLabel(slice.destination) + '. ' + 'Prices are per traveler for this flight and include taxes and fees' + (roundTrip ? '; the review page shows the round-trip total.' : '.') + ' ' + shown.length + ' of ' + slice.options.length + ' itineraries shown.'),
      el('div', { class: 'tool-links' }, el('button', { type: 'button', onclick: compareDialog, disabled: !brands.length }, 'Compare fare types')),
      outGone ? el('div', { class: 'banner warn', role: 'status' }, el('h2', {}, 'Your departing flight is no longer on sale'),
        el('p', {}, 'It may have been canceled, sold out or closed for sale. Choose another departing flight first. '), el('button', { type: 'button', class: 'btn', onclick: chooseOut }, 'Choose a departing flight')) : null,
      outGone ? null : shown.length ? grid : el('div', { class: 'empty' }, slice.options.length ? 'No flights match these filters. ' : 'No flights are on sale for this date. ', slice.options.length ? el('button', { type: 'button', class: 'chip-reset', onclick: () => setQuery({ sort: null, stops: null, carrier: null, time: null }) }, 'Reset all') : null)].filter(Boolean));
    setStatus('Updated');
  }
  await draw(true);
  live(() => draw(false));
});

// ---------- Review and pay ----------
function sliceSummary(title, o, brandName) {
  const first = o.flights[0], last = o.flights[o.flights.length - 1];
  const plusDays = dayDiff(dayOf(o.departs_at), dayOf(o.arrives_at));
  return el('div', { class: 'slice-summary' },
    el('div', { class: 'slice-title' }, el('strong', {}, title), el('span', {}, fmtDateLong(dayOf(o.departs_at)))),
    el('div', { class: 'times' }, el('span', {}, fmtTime(o.departs_at)), el('span', {}, fmtTime(o.arrives_at), plusDays > 0 ? el('sup', {}, ' +' + plusDays) : null)),
    el('div', { class: 'route' }, el('span', {}, first.origin.city + ' (' + first.origin.code + ')'), el('div', { class: 'line' }, el('span', {}, fmtDuration(o.duration_minutes))), el('span', {}, last.destination.city + ' (' + last.destination.code + ')')),
    el('div', { class: 'flight-meta' }, optionStops(o) + (o.connections.length ? ' (' + o.connections.map((c) => fmtDuration(c.minutes) + ' in ' + c.airport.code).join(', ') + ')' : '') + ' · ' +
      o.flights.map((f) => f.flight_number + (f.operating_carrier.code !== f.marketing_carrier.code ? ' operated by ' + f.operating_carrier.name : '')).join(', ') + ' · ' + brandName));
}
const listOf = (items) => new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(items);
const panel = (title, ...children) => el('section', { class: 'panel' }, el('h2', {}, title), ...children);
const row = (label, value, cls) => el('tr', { class: cls || false }, el('th', { scope: 'row' }, label), el('td', {}, value));

route(/^\/book\/review$/, async () => {
  await loadReference();
  const q = new URLSearchParams(location.search);
  const { search, error: linkError } = searchParams(q);
  const brand = q.get('brand'), outId = q.get('out'), backId = q.get('back');
  const roundTrip = Boolean(search?.ret);
  if (linkError || !brand || !outId || (roundTrip && !backId)) return badLink('book', linkError || 'The link is missing the chosen flight or fare.');
  const backQuery = new URLSearchParams({ from: search.from, to: search.to, depart: search.depart, travelers: String(search.travelers) });
  if (roundTrip) { backQuery.set('return', search.ret); backQuery.set('out', outId); backQuery.set('brand', brand); }
  const backHref = '/flights?' + backQuery;
  // With the departing flight gone, the search starts over at the departing step.
  const outHref = '/flights?' + new URLSearchParams({ from: search.from, to: search.to, depart: search.depart, travelers: String(search.travelers), ...(roundTrip ? { return: search.ret } : {}) });
  const policies = await call('policies.get');
  // bookings.preview takes at most this many credits.
  const MAX_CREDITS = 5;

  // What the person chooses on this page. Any change drops the preview, which
  // froze the earlier choice. While a request is out, the choices are locked,
  // so the answer always matches what is on the page.
  const chosen = new Set(ref.travelers.slice(0, search.travelers).map((t) => t.traveler_id));
  const credits = new Set();
  let label = ref.labels[0]?.label_id || '';
  let preview = null, previewNote = '', acting = false;
  // A purchase whose answer was lost: PaleAir may have booked it. Until it is
  // found or resent, the price stays as reviewed and the page looks for it.
  let lostPurchase = null;
  let options = [], usableCredits = [];
  const tripBox = el('div'), travelersBox = el('div'), creditsBox = el('div'), paymentBox = el('div'), rulesBox = el('div'), priceBox = el('div', { class: 'stack' });
  const error = el('p', { class: 'form-error', role: 'alert' });
  const drop = (note = '') => { preview = null; previewNote = note; };

  const begin = latestOnly();
  // Reads PaleAir; false when a newer read started meanwhile (its answer wins).
  async function read() {
    const current = begin();
    const args = { origin: search.from, destination: search.to, depart_date: search.depart, travelers: search.travelers };
    if (roundTrip) args.return_date = search.ret;
    const [r, c] = await Promise.all([call('flights.search', args), call('credits.list')]);
    if (!current()) return false;
    const picks = [r.outbound.options.find((o) => o.option_id === outId)];
    if (roundTrip) picks.push(r.return?.options.find((o) => o.option_id === backId));
    options = picks.map((o) => o ? { option: o, fare: o.fares.find((f) => f.fare_brand === brand) } : null);
    usableCredits = c.credits.filter((x) => x.status === 'usable');
    for (const id of [...credits]) if (!usableCredits.some((x) => x.credit_id === id)) credits.delete(id);
    return true;
  }
  // What a reviewed price depends on: the flights as scheduled, the fare and
  // whether it can be sold, and the chosen credits. Seats left at the fare
  // count only through "can be sold".
  const basis = () => JSON.stringify([bookable(),
    options.map((x) => x && [x.option.flights.map((f) => [f.listing_id, f.departs_at, f.arrives_at]), x.fare && [x.fare.price_per_traveler_cents, x.fare.offered, x.fare.available]]),
    usableCredits.filter((c) => credits.has(c.credit_id)).map((c) => [c.credit_id, c.remaining_cents])]);
  const order = () => ref.travelers.map((t) => t.traveler_id).filter((id) => chosen.has(id));
  const choiceKey = () => JSON.stringify([order(), label, [...credits].sort(), basis()]);
  const bookable = () => options.length && options.every((x) => x && x.fare && x.fare.offered && x.fare.available && x.fare.seats_left >= search.travelers);
  const perTraveler = () => options.reduce((n, x) => n + x.fare.price_per_traveler_cents, 0);
  function unbookableReason() {
    const x = options.find((o) => !o.fare || !o.fare.offered);
    if (x && !x.fare) return 'PaleAir does not sell a fare called "' + brand + '" on this flight.';
    if (x) return x.fare.not_offered_reason || 'The ' + x.fare.name + ' fare is not offered on this flight.';
    return 'There are not enough seats left at this fare for ' + search.travelers + (search.travelers === 1 ? ' traveler.' : ' travelers.');
  }
  const rules = () => options.find((x) => x?.fare)?.fare.rules;

  function drawTrip() {
    const titles = roundTrip ? ['Departing', 'Returning'] : ['Departing'];
    tripBox.replaceChildren(panel('Your trip',
      ...options.map((x, i) => x ? sliceSummary(titles[i], x.option, x.fare?.name || brand) : el('p', { class: 'page-error' }, titles[i] + ' flight is no longer on sale. ', el('a', { href: i === 0 ? outHref : backHref, 'data-link': true }, 'Choose another flight'))),
      options.every(Boolean) && !bookable() ? el('p', { class: 'page-error' }, unbookableReason(), ' ', el('a', { href: backHref, 'data-link': true }, 'Choose another flight')) : null,
      el('p', {}, el('a', { href: backHref, 'data-link': true }, 'Change flights'))));
  }
  function drawTravelers() {
    const full = chosen.size >= search.travelers;
    fill(travelersBox, panel('Travelers',
      el('p', { class: 'panel-note' }, 'Choose ' + search.travelers + ' saved ' + (search.travelers === 1 ? 'traveler' : 'travelers') + ' (' + chosen.size + ' chosen). Names must match the travel ID.'),
      el('fieldset', { class: 'check-list' }, el('legend', { class: 'sr-only' }, 'Travelers'),
        ...ref.travelers.map((t) => {
          const on = chosen.has(t.traveler_id);
          return el('label', {}, el('input', { type: 'checkbox', checked: on, disabled: acting || (!on && full), onchange: (e) => {
            if (e.target.checked) chosen.add(t.traveler_id); else chosen.delete(t.traveler_id);
            for (const id of [...credits]) { const cr = usableCredits.find((x) => x.credit_id === id); if (cr?.traveler_id && !chosen.has(cr.traveler_id)) credits.delete(id); }
            drop(); drawAll();
          } }), el('span', {}, el('strong', {}, t.first_name + ' ' + t.last_name), el('small', {}, 'Born ' + fmtDateLong(t.date_of_birth).replace(/^\w+, /, '') + (t.known_traveler_number ? ' · Known Traveler Number on file' : ''))));
        })),
      ref.travelers.length < search.travelers ? el('p', { class: 'page-error' }, 'Only ' + ref.travelers.length + ' travelers are saved. ', el('a', { href: '/account#travelers', 'data-link': true }, 'Add a traveler')) : el('p', { class: 'panel-note' }, el('a', { href: '/account#travelers', 'data-link': true }, 'Add or edit travelers'))));
  }
  function drawCredits() {
    const name = (id) => { const t = ref.travelers.find((x) => x.traveler_id === id); return t ? t.first_name + ' ' + t.last_name : id; };
    const capped = credits.size >= MAX_CREDITS;
    fill(creditsBox, panel('Travel credits',
      usableCredits.length > MAX_CREDITS ? el('p', { class: 'panel-note' }, 'You can use up to ' + MAX_CREDITS + ' travel credits on one booking.') : null,
      usableCredits.length ? el('fieldset', { class: 'check-list' }, el('legend', { class: 'sr-only' }, 'Travel credits'),
        ...usableCredits.map((c) => {
          const blocked = c.traveler_id && !chosen.has(c.traveler_id);
          const on = credits.has(c.credit_id);
          return el('label', {}, el('input', { type: 'checkbox', checked: on, disabled: acting || blocked || (!on && capped), onchange: (e) => { if (e.target.checked) credits.add(c.credit_id); else credits.delete(c.credit_id); drop(); drawAll(); } }),
            el('span', {}, el('strong', {}, money(c.remaining_cents) + ' travel credit'), el('small', {}, c.reason + (c.traveler_id ? ' · for ' + name(c.traveler_id) : '') + ' · expires ' + fmtDateShort(dayOf(c.expires_at)) + ', ' + parts(c.expires_at).y + (blocked ? ' · usable only when ' + name(c.traveler_id) + ' travels' : ''))));
        })) : el('p', { class: 'panel-note' }, 'You have no travel credits to use.')));
  }
  function drawPayment() {
    fill(paymentBox, panel('Payment',
      el('fieldset', { class: 'check-list' }, el('legend', { class: 'sr-only' }, 'Saved cards'),
        ...ref.labels.map((l) => el('label', {}, el('input', { type: 'radio', name: 'payment', value: l.label_id, checked: l.label_id === label, disabled: acting, onchange: () => { label = l.label_id; drop(); drawAll(); } }), el('span', {}, el('strong', {}, l.display))))),
      el('p', { class: 'panel-note' }, 'PaleAir charges a saved card; no card number is entered here. ' + policies.payment_holds)));
  }
  function drawRules() {
    const r = rules();
    if (!r) { rulesBox.replaceChildren(); return; }
    rulesBox.replaceChildren(panel('Fare rules: PaleAir ' + r.name,
      el('ul', { class: 'rules' }, ...[r.changes, r.late_change, r.cancellation, r.seat_selection, r.bags, r.round_trip_only].filter(Boolean).map((t) => el('li', {}, t))),
      el('p', { class: 'panel-note' }, FREE_CANCEL(policies))));
  }
  function drawPrice() {
    const n = search.travelers;
    const ready = bookable() && chosen.size === n && label;
    if (!preview) {
      fill(priceBox, el('h2', {}, 'Trip total'),
        bookable() ? el('table', { class: 'price-table' }, el('tbody', {},
          row('Price per traveler', money(perTraveler())),
          row('Travelers', '× ' + n),
          row('Total', money(perTraveler() * n), 'total'))) : el('p', {}, 'Not available'),
        el('p', { class: 'panel-note' }, 'Includes taxes and fees. Review the price to see the exact amount, any travel credit and the amount charged to your card.'),
        previewNote ? el('p', { class: 'form-error', role: 'alert' }, previewNote) : null,
        el('button', { type: 'button', class: 'btn wide', disabled: !ready || acting, onclick: review }, 'Review price'),
        chosen.size !== n ? el('p', { class: 'panel-note' }, 'Choose ' + n + (n === 1 ? ' traveler' : ' travelers') + ' first.') : null,
        error);
      return;
    }
    const p = preview;
    fill(priceBox, el('h2', {}, 'Price details'),
      el('table', { class: 'price-table' }, el('tbody', {},
        row('Fare per traveler', money(p.per_traveler.base_cents)),
        row('Taxes and fees per traveler', money(p.per_traveler.tax_cents)),
        row('Travelers', '× ' + p.traveler_ids.length),
        row('Trip total', money(p.total_cents), 'total'),
        ...p.credit_applied.map((c) => row('Travel credit', '−' + money(c.amount_cents))),
        row('Charged to ' + p.payment_display, money(p.card_cents), 'total'))),
      el('p', { class: 'panel-note' }, 'This is the price for ' + p.fare_brand_name + ' on these flights now. If the price, schedule or seats change before you purchase, nothing is charged and you review the price again.'),
      lostPurchase ? el('p', { class: 'panel-note' }, 'The connection was interrupted before PaleAir answered, so this purchase may already be booked. Purchase sends the same request again, so you are never charged twice; this page also looks for the booking in My trips.') : null,
      el('button', { type: 'button', class: 'btn wide', disabled: acting, onclick: purchase }, lostPurchase ? 'Purchase (send again)' : 'Purchase'),
      el('button', { type: 'button', class: 'btn secondary wide', disabled: acting, onclick: edit }, 'Edit choices'),
      error);
  }
  function drawAll() { drawTrip(); drawTravelers(); drawCredits(); drawPayment(); drawRules(); drawPrice(); }

  async function act(fn) {
    acting = true; error.textContent = ''; drawAll();
    try { await fn(); } catch (e) { error.textContent = e.message; } finally { acting = false; }
    drawAll();
  }
  const review = () => act(async () => {
    const asked = choiceKey();
    const r = await write('bookings.preview', {
      slices: options.map((x) => ({ listing_ids: x.option.flights.map((f) => f.listing_id) })),
      fare_brand: brand, traveler_ids: order(), payment_label_id: label, credit_ids: usableCredits.map((c) => c.credit_id).filter((id) => credits.has(id)),
    });
    // A refresh that landed meanwhile may have changed the flights or credits.
    if (choiceKey() !== asked) { drop('The flights, fare or credits changed while the price was being reviewed. Review it again.'); return; }
    preview = r.preview; previewNote = ''; reviewed = basis();
    setStatus('Price reviewed');
  }).then(() => { if (preview) revealAside(page); });
  // The booking a lost purchase made, found by its request id (null if none).
  async function findPurchase() {
    const { trips } = await call('trips.list');
    const maybe = trips.filter((t) => LIVE_STATUSES.includes(t.status) && t.slices[0]?.origin === search.from && t.slices[0]?.destination === search.to);
    for (const t of maybe.reverse()) {
      const full = (await call('trips.get', { trip_id: t.trip_id })).trip;
      if (full.history.some((h) => h.request_id === lostPurchase.requestId)) return full;
    }
    return null;
  }
  const booked = (trip) => go('/trips/' + encodeURIComponent(trip.trip_id) + '/confirmation', true);
  const purchase = () => act(async () => {
    try {
      const r = await write('bookings.confirm', { preview_id: preview.preview_id });
      lostPurchase = null;
      // The confirmation replaces this page in the history: Back goes to the
      // flights, not to a price that was already bought.
      booked(r.trip);
    } catch (e) {
      if (e.requestId) { lostPurchase = { requestId: e.requestId }; throw e; }
      if (!['preview_stale', 'preview_consumed', 'not_found'].includes(e.code)) throw e;
      drop(e.message);
      await read(); drawAll();
    }
  });
  // Before leaving a purchase that may have gone through, look for it first.
  const edit = () => act(async () => {
    if (lostPurchase) {
      const trip = await findPurchase();
      if (trip) { booked(trip); return; }
      lostPurchase = null;
    }
    drop();
  });

  const reviewStrip = el('div', { class: 'checkout-strip' },
    el('div', { class: 'checkout-strip-inner' },
      el('div', { class: 'checkout-summary' },
        el('div', { class: 'checkout-field' }, el('span', { class: 'checkout-label' }, 'From'), el('strong', {}, airportLabel(search.from))),
        el('div', { class: 'checkout-field' }, el('span', { class: 'checkout-label' }, 'To'), el('strong', {}, airportLabel(search.to))),
        el('div', { class: 'checkout-field' }, el('span', { class: 'checkout-label' }, roundTrip ? 'Dates' : 'Date'), el('strong', {}, fmtDateShort(search.depart) + (roundTrip ? ' – ' + fmtDateShort(search.ret) : ''))),
        el('div', { class: 'checkout-field' }, el('span', { class: 'checkout-label' }, 'Travelers'), el('strong', {}, search.travelers + (search.travelers === 1 ? ' traveler' : ' travelers'))),
        el('div', { class: 'checkout-field' }, el('span', { class: 'checkout-label' }, 'Fare'), el('strong', {}, 'PaleAir ' + (policies.fare_brands.find((b) => b.brand_id === brand)?.name || brand)))),
      el('a', { class: 'btn secondary', href: backHref, 'data-link': true }, 'Change flights')));
  const reviewPhoto = placePhoto(search.to, 'review-photo');
  const page = el('div', { class: 'page' },
    el('p', {}, el('a', { href: backHref, 'data-link': true }, '‹ Back to flights')),
    el('h1', {}, 'Review trip and pay'),
    el('div', { class: 'review-layout' },
      el('div', { class: 'review-main' }, tripBox, travelersBox, creditsBox, paymentBox, rulesBox),
      el('aside', { class: 'price-box', 'aria-label': 'Price' }, reviewPhoto, priceBox)));
  frame('book', reviewStrip, page);
  try { await read(); } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    return badLink('book', e.message);
  }
  drawAll();
  let last = JSON.stringify([options, usableCredits]), reviewed = basis();
  live(async () => {
    if (acting) return;
    if (lostPurchase) {
      const trip = await findPurchase();
      if (trip) { booked(trip); return; }
    }
    if (!(await read())) return;
    const now = JSON.stringify([options, usableCredits]);
    if (now === last) return;
    last = now;
    // A reviewed price stands for the flights, fare and credits as they were.
    // A lost purchase keeps it, so the same request can be sent again.
    if (!preview) reviewed = basis();
    else if (!lostPurchase && basis() !== reviewed) drop('The flights, fare or credits changed since you reviewed the price. Review it again.');
    drawAll();
    setStatus('Updated');
  });
});

// ---------- Booking confirmation ----------
function segmentLine(s) {
  const plusDays = dayDiff(dayOf(s.departs_at), dayOf(s.arrives_at));
  const moved = s.booked_departs_at && s.booked_departs_at !== s.departs_at;
  return el('div', { class: 'segment' },
    el('div', { class: 'segment-head' }, el('strong', {}, s.flight_number), el('span', {}, fmtDateShort(dayOf(s.departs_at))),
      s.operating_carrier.code !== s.marketing_carrier.code ? el('span', {}, 'Operated by ' + s.operating_carrier.name) : null),
    el('div', { class: 'times' }, el('span', {}, fmtTime(s.departs_at)), el('span', {}, fmtTime(s.arrives_at), plusDays > 0 ? el('sup', {}, ' +' + plusDays) : null)),
    el('div', { class: 'route' }, el('span', {}, s.origin.city + ' (' + s.origin.code + ')'), el('div', { class: 'line' }), el('span', {}, s.destination.city + ' (' + s.destination.code + ')')),
    el('div', { class: 'flight-meta' }, el('span', { class: 'badge ' + segmentState(s, moved).tone }, segmentState(s, moved).text),
      (s.gate ? ' Gate ' + s.gate : '') + (moved ? (s.gate ? ' · ' : ' ') + 'Booked for ' + fmtTime(s.booked_departs_at) : '')));
}
// A trip segment's flight status in words. Segments carry no scheduled time,
// so a delay is named without its length (the flight status page has it).
function segmentState(s, moved) {
  const st = s.flight_status;
  if (st === 'canceled') return { text: 'Canceled', tone: 'bad' };
  if (st === 'arrived') return { text: 'Arrived', tone: 'ok' };
  if (st === 'departed') return { text: 'Departed', tone: '' };
  if (st === 'delayed') return { text: 'Delayed', tone: 'warn' };
  if (moved) return { text: 'New time', tone: 'warn' };
  return { text: 'On time', tone: 'ok' };
}
// After a choice that fills the side box (a change preview, an answer to an
// offer), focus moves to the box's heading. On a narrow screen the box sits
// below the list, so this also brings it into view.
function revealAside(box) {
  const h = box.querySelector('aside h2');
  if (!h) return;
  h.tabIndex = -1;
  h.focus();
}
// The confirmation page puts the banner heading at h1; trip details keeps h1 for
// the trip itself and passes 'h2'.
// What the trip has cost so far: card payments less refunds, plus travel credit.
function paidWords(t) {
  const credit = (t.travel_credit_used || []).reduce((n, c) => n + c.amount_cents, 0);
  return 'You paid ' + money(t.paid_cents) + ' with ' + t.payment.display + (credit ? ' and ' + money(credit) + ' of travel credit' : '') + ((t.refunds || []).length ? ', after refunds' : '') + '.';
}
function tripBanner(t, h = 'h1') {
  // A hold's deadline is in the departure city's time, like every PaleAir time.
  const when = t.hold?.release_at ? fmtWhen(t.hold.release_at) + ' (' + cityOf(t.slices[0]?.origin) + ' time)' : '';
  switch (t.status) {
    case 'ticketed': return el('div', { class: 'banner ok' }, el(h, {}, h === 'h1' ? 'Your trip is booked' : 'Ticketed'), el('p', {}, 'Your tickets are issued. ' + paidWords(t)));
    case 'on_hold': return el('div', { class: 'banner warn' }, el(h, {}, 'Your booking is on hold: not ticketed yet'),
      el('p', {}, 'Your bank is verifying this booking. Your seats and fare are held, but nothing is charged and no ticket is issued until the bank approves. If it has not approved by ' + when + ', the booking is released and nothing is charged.'));
    case 'released': return el('div', { class: 'banner bad' }, el(h, {}, 'This booking was released'), el('p', {}, 'The bank did not approve it by ' + when + '. Nothing was charged, no ticket was issued and the seats are no longer held.'));
    case 'canceled': return el('div', { class: 'banner bad' }, el(h, {}, 'This trip is canceled'), el('p', {}, 'Refunds and travel credit from the cancellation are listed under Payment and receipts.'));
    case 'completed': return el('div', { class: 'banner' }, el(h, {}, 'This trip is complete'), el('p', {}, 'Its flights have departed. Receipts stay available below.'));
    default: return el('div', { class: 'banner' }, el(h, {}, t.status_label));
  }
}

route(/^\/trips\/([^/]+)\/confirmation$/, async (id) => {
  await loadReference();
  const tripId = safeDecode(id);
  const brands = (await call('policies.get')).fare_brands;
  const box = el('div', { class: 'page' });
  frame('trips', box);
  let last = '';
  async function draw() {
    let t;
    try { t = (await call('trips.get', { trip_id: tripLookup(tripId) })).trip; } catch (e) {
      if (!['not_found', 'invalid_arguments'].includes(e.code)) throw e;
      fill(box, el('h1', {}, 'Trip not found'), el('p', { class: 'page-error', role: 'alert' }, e.message), el('p', {}, el('a', { href: '/trips', 'data-link': true }, 'Go to my trips')));
      return;
    }
    const json = JSON.stringify(t);
    if (json === last) return;
    last = json;
    const b = brands.find((x) => x.brand_id === t.fare_brand);
    const seats = seatsAllowed(t, brands);
    const base = '/trips/' + encodeURIComponent(t.trip_id);
    fill(box,
      tripBanner(t),
      el('p', { class: 'locator' }, 'Confirmation number ', el('strong', {}, t.record_locator)),
      el('div', { class: 'review-layout' },
        el('div', { class: 'review-main' },
          ...t.slices.map((s) => panel((s.slice_index === 0 ? 'Departing' : 'Returning') + ': ' + airportLabel(s.origin) + ' to ' + airportLabel(s.destination), ...s.segments.map(segmentLine))),
          panel('Travelers', el('ul', { class: 'plain' }, ...t.travelers.map((x) => el('li', {}, el('strong', {}, x.name), x.ticket_number ? ' · Ticket ' + x.ticket_number : ' · Ticket not issued yet'))))),
        el('aside', { class: 'price-box', 'aria-label': 'Trip summary' },
          el('h2', {}, 'Trip summary'),
          el('table', { class: 'price-table' }, el('tbody', {},
            row('Status', t.status_label),
            row('Fare', 'PaleAir ' + (b?.name || t.fare_brand)),
            row('Payment', t.payment.display),
            row('Paid with card', ['on_hold', 'released'].includes(t.status) ? 'Nothing yet' : money(t.paid_cents)),
            ...(t.travel_credit_used || []).map((c) => row('Travel credit used', money(c.amount_cents))))),
          ['ticketed', 'on_hold'].includes(t.status) && !seats ? el('p', { class: 'panel-note' }, t.status === 'on_hold' ? 'Seats can be chosen once the booking is ticketed.' : 'Seats on the ' + (b?.name || 'this') + ' fare are assigned at check-in.') : null,
          seats ? el('a', { class: 'btn wide', href: base + '/seats', 'data-link': true }, 'Choose seats') : null,
          el('a', { class: 'btn secondary wide', href: base, 'data-link': true }, 'View trip details'),
          el('a', { class: 'btn secondary wide', href: '/', 'data-link': true }, 'Book another trip'))));
    setStatus('Updated');
  }
  await draw();
  live(draw);
});

// ---------- My trips ----------
const LIVE_STATUSES = ['on_hold', 'ticketed'];
const STATUS_TONE = { ticketed: 'ok', on_hold: 'warn', released: 'bad', canceled: 'bad', completed: 'muted' };
const statusBadge = (t) => el('span', { class: 'badge ' + (STATUS_TONE[t.status] || 'muted') }, t.status_label);
const tripHref = (t, page = '') => '/trips/' + encodeURIComponent(t.trip_id) + (page ? '/' + page : '');
const cityOf = (code) => ref.byCode.get(code)?.city || code;
function tripTitle(t) {
  const s = t.slices[0];
  return s ? cityOf(s.origin) + ' to ' + cityOf(s.destination) : 'Trip ' + t.record_locator;
}
const seatsAllowed = (t, brands) => t.status === 'ticketed' && brands.find((b) => b.brand_id === t.fare_brand)?.settings.seat_selection === 'included';

function tripCard(t, brands) {
  const b = brands.find((x) => x.brand_id === t.fare_brand);
  const flights = t.slices.map((s) => s.segments.map((g) => g.flight_number).join(', ') + ' ' + s.origin + ' → ' + s.destination).join(' · ');
  const dest = t.slices[0]?.destination;
  return el('article', { class: 'trip-card' + (dest && ref.photos?.airport.get(dest) ? ' with-photo' : ''), 'data-trip': t.trip_id },
    dest ? placePhoto(dest, 'trip-thumb') : null,
    el('div', { class: 'trip-card-head' },
      el('h2', {}, el('a', { href: tripHref(t), 'data-link': true }, tripTitle(t) + (t.trip_type === 'round_trip' ? ' (round trip)' : ''))),
      statusBadge(t)),
    el('p', { class: 'trip-dates' }, tripDates(t)),
    el('dl', { class: 'facts' },
      el('dt', {}, 'Confirmation number'), el('dd', {}, el('strong', {}, t.record_locator)),
      el('dt', {}, 'Flights'), el('dd', {}, flights || '—'),
      el('dt', {}, 'Travelers'), el('dd', {}, t.travelers.map((x) => x.name).join(', ')),
      el('dt', {}, 'Fare'), el('dd', {}, 'PaleAir ' + (b?.name || t.fare_brand))),
    t.status === 'on_hold' && t.hold ? el('p', { class: 'panel-note' }, 'Waiting for your bank. If it has not approved by ' + fmtWhen(t.hold.release_at) + ', the booking is released and nothing is charged.') : null,
    el('div', { class: 'card-actions' },
      el('a', { class: 'btn', href: tripHref(t), 'data-link': true }, 'View trip details'),
      seatsAllowed(t, brands) ? el('a', { class: 'btn secondary', href: tripHref(t, 'seats'), 'data-link': true }, 'Choose seats') : null));
}

route(/^\/trips$/, async () => {
  await loadReference();
  const brands = (await call('policies.get')).fare_brands;
  const view = new URLSearchParams(location.search).get('view') === 'past' ? 'past' : 'upcoming';
  const list = el('div', { class: 'trip-list' });
  const tabs = el('nav', { class: 'tabs', 'aria-label': 'Trips' });
  const input = el('input', { id: 'find-trip', name: 'trip', maxlength: 100, autocomplete: 'off', spellcheck: 'false', placeholder: 'For example K7ZQ2M' });
  const findError = el('p', { class: 'form-error', role: 'alert' });
  const find = async (e) => {
    e.preventDefault();
    findError.textContent = '';
    const v = input.value.trim();
    if (!v) { findError.textContent = 'Enter a confirmation number.'; return; }
    try { go(tripHref((await call('trips.get', { trip_id: tripLookup(v) })).trip)); } catch (err) {
      findError.textContent = ['not_found', 'invalid_arguments'].includes(err.code) ? 'No trip on this account has confirmation number ' + v + '.' : err.message;
    }
  };
  let last = '';
  async function draw() {
    const trips = (await call('trips.list', { include_past: true })).trips;
    const json = JSON.stringify(trips);
    if (json === last) return;
    last = json;
    // trips.list is sorted by first departure; past trips read newest first.
    const upcoming = trips.filter((t) => LIVE_STATUSES.includes(t.status));
    const past = trips.filter((t) => !LIVE_STATUSES.includes(t.status)).reverse();
    const tab = (id, label, n) => el('a', { href: id === 'past' ? '/trips?view=past' : '/trips', 'data-link': true, 'aria-current': view === id ? 'page' : false }, label + ' (' + n + ')');
    fill(tabs, tab('upcoming', 'Upcoming', upcoming.length), tab('past', 'Past and canceled', past.length));
    const shown = view === 'past' ? past : upcoming;
    fill(list, shown.length ? shown.map((t) => tripCard(t, brands))
      : el('div', { class: 'empty' }, view === 'past' ? 'You have no past or canceled trips.' : ['You have no upcoming trips. ', el('a', { href: '/', 'data-link': true }, 'Book a flight')]));
    setStatus('Updated');
  }
  frame('trips', el('div', { class: 'page' },
    el('h1', {}, 'My trips'),
    el('form', { class: 'find-trip', onsubmit: find, 'aria-label': 'Find a trip', novalidate: true },
      el('div', { class: 'field' }, el('label', { for: 'find-trip' }, 'Find a trip by confirmation number'), input),
      el('button', { class: 'btn', type: 'submit' }, 'Find trip'), findError),
    tabs, list));
  await draw();
  live(draw);
});

// ---------- Trip details ----------
const COUPON_LABEL = { booked: 'Booked', changed: 'Changed', canceled: 'Canceled', flown: 'Flown', no_show: 'Not flown (no-show)', not_ticketed: 'Not ticketed' };
const OFFER_TEXT = { schedule_changed: 'PaleAir changed the time of a flight on this trip.', flight_canceled: 'PaleAir canceled a flight on this trip.', offered: 'PaleAir is offering to move you to another flight.' };
const KIND_LABEL = { booking: 'Booking', change: 'Flight change', bags: 'Checked bags', cancellation: 'Cancellation refund', disruption: 'Refund after PaleAir changed or canceled a flight' };
// Files from PaleAir (receipt PDF, calendar file) arrive as base64 and are
// saved through a temporary blob link; nothing is fetched from another origin.
function saveFile(file) {
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mime_type }));
  const a = el('a', { href: url, download: file.filename, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

route(/^\/trips\/([^/]+)$/, async (id) => {
  await loadReference();
  const asked = safeDecode(id);
  const policies = await call('policies.get');
  const box = el('div', { class: 'page' });
  frame('trips', box);
  // Edits in progress survive the periodic refresh, which redraws the page.
  // Each traveler's correction form is open on its own and keeps its draft.
  const bagDraft = new Map(), serviceDraft = new Map(), fixDraft = new Map(), notes = new Map(), correcting = new Set();
  let trip = null, last = '', acting = false, splitting = null, pendingAlert = null;
  const NAME_MAX = policies.name_corrections.max_changed_characters;

  async function act(key, fn) {
    if (acting) return;
    acting = true; notes.delete(key); draw();
    try { notes.set(key, await fn()); } catch (e) { notes.set(key, trip ? await lostButDone(trip.trip_id, e) : { error: e.message }); } finally { acting = false; }
    const n = notes.get(key);
    // The page is re-read first, so the result is announced with the page it
    // describes; it is redrawn even when the re-read fails, so buttons come back.
    const ok = await read(true).then(() => true, (e) => { setStatus(e.message, true); draw(); return false; });
    if (n && ok) setStatus(n.error || n.text, false);
  }
  const note = (key) => { const n = notes.get(key); return n ? el('p', { class: n.error ? 'form-error' : 'ok-note', role: n.error ? 'alert' : 'status' }, n.error || n.text, n.link ? [' ', el('a', { href: n.link.href, 'data-link': true }, n.link.text)] : null) : null; };

  // Ticket corrections (workflow 3): PaleAir counts the characters changed in
  // "first last", case ignored, and refuses more than its policy allows.
  function splitName(x) {
    const saved = ref.travelers.find((v) => v.traveler_id === x.traveler_id);
    if (saved && saved.first_name + ' ' + saved.last_name === x.name) return [saved.first_name, saved.last_name];
    const i = x.name.indexOf(' ');
    return i < 0 ? [x.name, ''] : [x.name.slice(0, i), x.name.slice(i + 1)];
  }
  const nameCount = (x, d) => {
    const n = nameChange(x.name, d.first_name.trim() + ' ' + d.last_name.trim());
    if (n > NAME_MAX) return { error: true, text: 'This changes ' + n + ' characters of the name; a correction can change at most ' + NAME_MAX + '. A different person needs a new booking.' };
    return { error: false, text: n ? 'This changes ' + n + ' of the ' + NAME_MAX + ' characters a correction may change.' : 'The name is not changed.' };
  };
  function correctionControl(t, x) {
    const key = 'fix:' + x.traveler_id;
    if (!correcting.has(x.traveler_id)) {
      return el('div', { class: 'inline-edit' },
        el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => {
          const [first, lastName] = splitName(x);
          fixDraft.set(x.traveler_id, { first_name: first, last_name: lastName, date_of_birth: '', known_traveler_number: '', from: x.name, nameEdited: false });
          correcting.add(x.traveler_id); notes.delete(key); draw();
          document.getElementById('fix-first-' + x.traveler_id)?.focus();
        } }, 'Correct name or details', el('span', { class: 'sr-only' }, ' for ' + x.name)),
        note(key));
    }
    const d = fixDraft.get(x.traveler_id);
    // Someone (an agent, another tab) corrected the name while the form was open.
    let moved = null;
    if (d.from !== x.name) {
      [d.first_name, d.last_name] = splitName(x);
      moved = 'The name on this ticket was changed to ' + x.name + ' while you were editing; the name fields now show it.';
      d.from = x.name; d.nameEdited = false;
    }
    const count = el('p', { 'aria-live': 'polite' });
    const showCount = () => { const c = nameCount(x, d); count.className = c.error ? 'form-error' : 'panel-note'; count.textContent = c.text; };
    showCount();
    const fid = (f) => 'fix-' + f + '-' + x.traveler_id;
    const input = (f, short, label, attrs = {}) => el('div', { class: 'field' }, el('label', { for: fid(short) }, label),
      el('input', { id: fid(short), value: d[f], disabled: acting, autocomplete: 'off', oninput: (e) => { d[f] = e.target.value; if (f.endsWith('_name')) { d.nameEdited = true; showCount(); } }, ...attrs }));
    const submit = (e) => {
      e.preventDefault();
      const first = d.first_name.trim(), lastName = d.last_name.trim(), ktn = d.known_traveler_number.trim();
      const corrections = {};
      if (d.nameEdited && first + ' ' + lastName !== x.name) Object.assign(corrections, { first_name: first, last_name: lastName });
      if (d.date_of_birth) corrections.date_of_birth = d.date_of_birth;
      if (ktn) corrections.known_traveler_number = ktn;
      // A name over the limit is already explained by the count under the fields.
      if (first && lastName && nameCount(x, d).error) { notes.delete(key); draw(); document.getElementById(fid('first'))?.focus(); return; }
      const problem = !first ? 'Enter a first name.' : !lastName ? 'Enter a last name.'
        : d.date_of_birth && !realDate(d.date_of_birth) ? 'Enter the date of birth as a full date.'
        : !Object.keys(corrections).length ? 'Nothing to correct: change the name, or enter a date of birth or known traveler number.' : null;
      if (problem) { notes.set(key, { error: problem }); draw(); return; }
      act(key, async () => {
        let r;
        try { r = await write('travelers.correct', { trip_id: t.trip_id, traveler_id: x.traveler_id, corrections }, { resendOnStale: travelerUnchanged(t, x, ['name', 'ticket_status'], ['traveler_corrected']) }); } catch (err) {
          if (err.code === 'invalid_arguments' && /future/.test(err.message)) throw new Error('The date of birth cannot be in the future.');
          // A lost answer: the trip's history shows whether PaleAir made the correction.
          const done = !(err instanceof ToolError) && await committedOnTrip(t.trip_id, err);
          if (!done) throw err;
          const now = done.trip.travelers.find((v) => v.traveler_id === x.traveler_id);
          const [first, lastName] = now ? splitName(now) : [x.name, ''];
          r = { traveler: { first_name: first, last_name: lastName } };
        }
        correcting.delete(x.traveler_id); fixDraft.delete(x.traveler_id);
        const what = [corrections.first_name ? 'name' : null, corrections.date_of_birth ? 'date of birth' : null, corrections.known_traveler_number ? 'known traveler number' : null].filter(Boolean);
        return { text: 'Corrected the ' + listOf(what) + ' on the ticket for ' + r.traveler.first_name + ' ' + r.traveler.last_name + '.' };
      });
    };
    return el('form', { class: 'inline-edit traveler-form', onsubmit: submit, novalidate: true, 'aria-label': 'Correct ticket details for ' + x.name },
      el('strong', {}, 'Correct the ticket for ' + x.name),
      el('div', { class: 'grid2b' },
        input('first_name', 'first', 'First name', { maxlength: 60 }),
        input('last_name', 'last', 'Last name', { maxlength: 60 }),
        input('date_of_birth', 'dob', 'Date of birth (leave empty to keep)', { type: 'date' }),
        input('known_traveler_number', 'ktn', 'Known traveler number (leave empty to keep)', { maxlength: 20 })),
      count,
      el('p', { class: 'panel-note' }, 'PaleAir counts from the name as booked, so an earlier correction to this ticket counts too.'),
      moved ? el('p', { class: 'panel-note', role: 'status' }, moved) : null,
      el('p', { class: 'panel-note' }, 'Only this ticket changes. The saved traveler on your Account page stays as it is.'),
      note(key),
      el('div', { class: 'card-actions' },
        el('button', { type: 'submit', class: 'btn', disabled: acting }, 'Save correction'),
        el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { correcting.delete(x.traveler_id); fixDraft.delete(x.traveler_id); notes.delete(key); draw(); } }, 'Cancel', el('span', { class: 'sr-only' }, ' correction for ' + x.name))));
  }
  // Splitting a booking (workflow 4): the chosen travelers move to a new
  // booking with their flights, seats, bags and services.
  function splitControl(t, open) {
    const people = liveTravelers(t);
    if (!(t.status === 'ticketed' && people.length >= 2 && open)) return notes.has('split') ? panel('Split this booking', note('split')) : null;
    if (!splitting) {
      return panel('Split this booking',
        el('p', { class: 'panel-note' }, 'Move some travelers to a booking of their own, for example when they travel on different dates.'),
        el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { splitting = new Set(); notes.delete('split'); draw(); } }, 'Choose who moves'),
        note('split'));
    }
    const send = () => {
      const ids = people.map((x) => x.traveler_id).filter((id) => splitting.has(id));
      if (!ids.length) { notes.set('split', { error: 'Choose who moves to the new booking.' }); draw(); return; }
      if (ids.length === people.length) { notes.set('split', { error: 'At least one traveler must stay on this booking.' }); draw(); return; }
      act('split', async () => {
        const names = listOf(people.filter((x) => ids.includes(x.traveler_id)).map((x) => x.name)) + (ids.length === 1 ? ' is' : ' are');
        let locator, href;
        try {
          const n = (await write('trips.split', { trip_id: t.trip_id, traveler_ids: ids })).new_trip;
          locator = n.record_locator; href = tripHref(n);
        } catch (e) {
          // A lost answer: the trip's history names the new booking if PaleAir split it.
          const done = !(e instanceof ToolError) && await committedOnTrip(t.trip_id, e);
          if (!done || !done.entry.action.startsWith('split_to_')) throw e;
          locator = done.entry.action.slice('split_to_'.length); href = '/trips/' + encodeURIComponent(locator);
        }
        splitting = null;
        return { text: names + ' now on booking ' + locator + '. Nothing was charged or refunded: their share of what was paid for fares moved to that booking.', link: { href, text: 'Open booking ' + locator } };
      });
    };
    return panel('Split this booking', el('fieldset', { class: 'inline-edit split-box' }, el('legend', { class: 'sr-only' }, 'Travelers to move'),
      el('p', {}, 'Choose who moves to a new booking with its own confirmation number. Their flights, seats, checked bags and special services go with them. ' + SPLIT_MONEY + ' A split cannot be undone.'),
      ...people.map((x) => el('label', { class: 'check-row' }, el('input', { type: 'checkbox', checked: splitting.has(x.traveler_id), disabled: acting,
        onchange: (e) => { if (e.target.checked) splitting.add(x.traveler_id); else splitting.delete(x.traveler_id); notes.delete('split'); } }), ' Move ' + x.name)),
      note('split'),
      el('div', { class: 'card-actions' },
        el('button', { type: 'button', class: 'btn', disabled: acting, onclick: send }, 'Move to a new booking'),
        el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { splitting = null; notes.delete('split'); draw(); } }, 'Keep together'))));
  }

  function bagsControl(t, x, settings) {
    const draft = bagDraft.get(x.traveler_id);
    const fee = draft == null ? 0 : Math.max(0, bagFee(settings, draft) - bagFee(settings, x.checked_bags));
    const select = el('select', { 'aria-label': 'Checked bags for ' + x.name, disabled: acting, onchange: (e) => { const n = Number(e.target.value); if (n === x.checked_bags) bagDraft.delete(x.traveler_id); else bagDraft.set(x.traveler_id, n); notes.delete('bags:' + x.traveler_id); draw(); } },
      ...Array.from({ length: settings.max_checked + 1 }, (_, n) => el('option', { value: n, selected: n === (draft ?? x.checked_bags) }, String(n))));
    return el('div', { class: 'inline-edit' },
      el('label', {}, 'Checked bags ', select),
      el('span', { class: 'panel-note' }, settings.checked_included ? 'Your fare includes ' + settings.checked_included + ' checked bag' + (settings.checked_included === 1 ? '' : 's') + ' per traveler.' : 'Your fare includes no checked bags.'),
      draft != null ? el('div', { class: 'confirm-row' },
        el('p', {}, draft > x.checked_bags
          ? (fee ? money(fee) + ' will be charged to ' + t.payment.display + ' now.' : 'No charge: these bags are included in your fare.') + ' Bag fees are not refunded if you remove bags later.'
          : 'Removing bags refunds nothing.'),
        el('button', { type: 'button', class: 'btn', disabled: acting, onclick: () => act('bags:' + x.traveler_id, async () => {
          let r;
          // When the bags were changed elsewhere first, the draft is dropped so
          // the page shows the bags as they are now and the user chooses again.
          try { r = await write('bags.set', { trip_id: t.trip_id, traveler_id: x.traveler_id, checked_bags: draft }, { resendOnStale: travelerUnchanged(t, x, ['checked_bags', 'ticket_status']) }); } catch (e) {
            if (e.code === 'stale_version') bagDraft.delete(x.traveler_id);
            throw e;
          }
          bagDraft.delete(x.traveler_id);
          return { text: x.name + ' now has ' + r.checked_bags + ' checked bag' + (r.checked_bags === 1 ? '' : 's') + '. ' + (r.fee_charged_cents ? money(r.fee_charged_cents) + ' was charged to ' + t.payment.display + '.' : 'Nothing was charged.') };
        }) }, 'Confirm bags', el('span', { class: 'sr-only' }, ' for ' + x.name)),
        el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { bagDraft.delete(x.traveler_id); draw(); } }, 'Keep ' + x.checked_bags, el('span', { class: 'sr-only' }, ' checked bags for ' + x.name))) : null,
      note('bags:' + x.traveler_id));
  }
  function servicesControl(t, x, editable) {
    const requested = x.services.filter((s) => s.status === 'requested');
    const active = LIVE_STATUSES.includes(t.status) && x.ticket_status !== 'canceled';
    const left = policies.services.filter((s) => !requested.some((r) => r.code === s.code));
    const flightsOf = (s) => s.segment_ids.map((sid) => t.slices.flatMap((sl) => sl.segments).find((g) => g.segment_id === sid)?.flight_number || sid).join(', ');
    const choice = serviceDraft.get(x.traveler_id) || '';
    return el('div', { class: 'inline-edit' },
      el('strong', {}, 'Special services'),
      requested.length ? el('ul', { class: 'plain' }, ...requested.map((s) => el('li', {}, s.name + ' on ' + flightsOf(s) + (active ? ' ' : ' (no longer active)'),
        editable ? el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => act('svc:' + x.traveler_id, async () => {
          await write('services.cancel', { trip_id: t.trip_id, service_id: s.service_id });
          return { text: s.name + ' was canceled for ' + x.name + '.' };
        }) }, 'Cancel request', el('span', { class: 'sr-only' }, ' for ' + s.name + ' for ' + x.name)) : null))) : el('p', { class: 'panel-note' }, 'None requested.'),
      editable && left.length ? el('p', { class: 'panel-note' }, 'A request covers every flight on this trip that has not departed.') : null,
      editable && left.length ? el('div', { class: 'confirm-row' },
        el('select', { 'aria-label': 'Special service for ' + x.name, disabled: acting, onchange: (e) => { serviceDraft.set(x.traveler_id, e.target.value); } },
          el('option', { value: '' }, 'Choose a service'), ...left.map((s) => el('option', { value: s.code, selected: s.code === choice }, s.name))),
        el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => {
          const code = serviceDraft.get(x.traveler_id);
          if (!code) { notes.set('svc:' + x.traveler_id, { error: 'Choose a service first.' }); draw(); return; }
          act('svc:' + x.traveler_id, async () => {
            const r = await write('services.request', { trip_id: t.trip_id, traveler_id: x.traveler_id, service_code: code });
            serviceDraft.delete(x.traveler_id);
            return { text: r.service.name + ' is requested for ' + x.name + ' on ' + flightsOf(r.service) + '.' };
          });
        } }, 'Request', el('span', { class: 'sr-only' }, ' service for ' + x.name))) : null,
      note('svc:' + x.traveler_id));
  }
  function segmentBlock(t, s) {
    return el('div', { class: 'segment-block' }, segmentLine(s),
      el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Traveler'), el('th', { scope: 'col' }, 'Seat'), el('th', { scope: 'col' }, 'Ticket'), el('th', { scope: 'col' }, 'Check-in'))),
        el('tbody', {}, ...t.travelers.map((x) => {
          const c = x.coupons.find((k) => k.segment_id === s.segment_id);
          return c ? el('tr', {}, el('td', {}, x.name), el('td', {}, c.seat || 'Not chosen'), el('td', {}, COUPON_LABEL[c.status] || c.status), el('td', {}, c.checked_in ? 'Checked in' : 'Not checked in')) : null;
        }))),
      LIVE_STATUSES.includes(t.status) ? el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => act('file:' + s.segment_id, async () => {
        saveFile((await call('itinerary.get', { trip_id: t.trip_id, segment_id: s.segment_id })).files[0]);
        return { text: 'Calendar file for ' + s.flight_number + ' saved.' };
      }) }, 'Add ' + s.flight_number + ' to calendar (.ics)') : null,
      note('file:' + s.segment_id));
  }
  function paymentPanel(t) {
    const rows = [
      ...t.charges.map((c) => row(KIND_LABEL[c.kind] + ' charge, ' + fmtDateYear(c.at), money(c.amount_cents))),
      ...t.refunds.map((r) => row((KIND_LABEL[r.kind] || 'Refund') + ' to your card, ' + fmtDateYear(r.at), money(-r.amount_cents))),
    ];
    const creditUsed = t.travel_credit_used.reduce((n, c) => n + c.amount_cents, 0);
    return panel('Payment and receipts',
      rows.length ? el('table', { class: 'price-table' }, el('tbody', {}, ...rows, row('Net paid with ' + t.payment.display, money(t.paid_cents), 'total'))) : el('p', {}, t.status === 'on_hold' ? 'Nothing is charged while your bank verifies the booking.' : 'Nothing was charged.'),
      creditUsed ? el('p', { class: 'panel-note' }, money(creditUsed) + ' of this trip was paid with travel credit.') : null,
      t.credits_issued.length ? el('p', { class: 'panel-note' }, 'Travel credit issued from this trip (' + t.credits_issued.length + (t.credits_issued.length === 1 ? ' credit' : ' credits') + '). ', el('a', { href: '/account#credits', 'data-link': true }, 'See your travel credits')) : null,
      t.receipts.length ? el('ul', { class: 'plain receipts' }, ...t.receipts.map((r) => el('li', {},
        el('span', {}, KIND_LABEL[r.kind] + ' receipt, ' + fmtDateYear(r.issued_at) + ' · ' + money(r.total_cents)),
        el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => act('receipt', async () => {
          const out = await call('receipts.get', { trip_id: t.trip_id, receipt_id: r.receipt_id });
          saveFile(out.file);
          return { text: 'Receipt ' + r.receipt_id + ' saved.' };
        }) }, 'Download PDF', el('span', { class: 'sr-only' }, ' of the ' + KIND_LABEL[r.kind].toLowerCase() + ' receipt, ' + fmtDateYear(r.issued_at)))))) : el('p', { class: 'panel-note' }, t.status === 'on_hold' ? 'A receipt is issued when the trip is ticketed.' : 'No receipts.'),
      note('receipt'));
  }
  function manageBox(t) {
    const b = policies.fare_brands.find((x) => x.brand_id === t.fare_brand);
    const live = LIVE_STATUSES.includes(t.status);
    const open = t.offers.filter((o) => o.status === 'open');
    const link = (page, label, cls = 'btn secondary wide') => el('a', { class: cls, href: tripHref(t, page), 'data-link': true }, label);
    // While a notice setting is being saved, its box shows the value asked for.
    const alert = (key, label) => el('label', {}, el('input', { type: 'checkbox', checked: pendingAlert?.key === key ? pendingAlert.on : t.alerts[key], disabled: acting, onchange: (e) => {
      const on = e.target.checked;
      pendingAlert = { key, on };
      act('alerts', async () => {
        try { await write('alerts.set', { trip_id: t.trip_id, [key]: on }); } finally { pendingAlert = null; }
        return { text: label + (on ? ' on.' : ' off.') };
      });
    } }), ' ' + label);
    return el('aside', { class: 'price-box', 'aria-label': 'Manage trip' },
      el('h2', {}, 'Trip summary'),
      el('table', { class: 'price-table' }, el('tbody', {},
        row('Status', t.status_label, 'wrap'),
        row('Fare', 'PaleAir ' + (b?.name || t.fare_brand)),
        row('Payment', t.payment.display),
        row('Booked', fmtDateYear(t.created_at)),
        t.ticketed_at ? row('Ticketed', fmtDateYear(t.ticketed_at)) : null)),
      open.length ? link('offer', 'Review PaleAir\'s offer', 'btn wide') : null,
      seatsAllowed(t, policies.fare_brands) ? link('seats', 'Choose seats') : null,
      t.status === 'ticketed' && b?.settings.change_allowed ? link('change', 'Change flight') : null,
      t.status === 'ticketed' && b && !b.settings.change_allowed ? el('p', { class: 'panel-note' }, 'PaleAir ' + b.name + ' fares cannot be changed.') : null,
      t.status === 'ticketed' ? link('checkin', 'Check in') : null,
      live ? link('cancel', t.status === 'on_hold' ? 'Cancel booking' : 'Cancel trip') : null,
      t.status === 'ticketed' ? el('p', { class: 'panel-note' }, 'Check-in opens ' + policies.checkin.opens_hours_before + ' hours before each flight and closes ' + policies.checkin.closes_minutes_before + ' minutes before departure.') : null,
      live ? el('fieldset', { class: 'alerts' }, el('legend', {}, 'Text and email notices'), alert('flight_delayed', 'Delay notices'), alert('gate_changed', 'Gate change notices'), note('alerts')) : null,
      el('a', { class: 'btn secondary wide', href: '/trips', 'data-link': true }, 'Back to My trips'));
  }

  function draw() {
    const t = trip;
    if (!t) return;
    const settings = policies.fare_brands.find((x) => x.brand_id === t.fare_brand)?.settings;
    const editable = t.status === 'ticketed';
    // PaleAir refuses corrections and splits once every flight has departed.
    const notFlown = t.slices.some((s) => s.segments.some((g) => !['departed', 'arrived'].includes(g.flight_status)));
    const open = t.offers.filter((o) => o.status === 'open');
    const notices = t.notices.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
    fill(box,
      el('p', {}, el('a', { href: '/trips', 'data-link': true }, '‹ My trips')),
      el('div', { class: 'trip-head' }, el('h1', {}, tripTitle(t)), statusBadge(t)),
      el('p', { class: 'locator' }, 'Confirmation number ', el('strong', {}, t.record_locator), ' · ' + tripDates(t)),
      t.slices[0] ? placePhoto(t.slices[0].destination, 'trip-photo') : null,
      t.status !== 'ticketed' ? tripBanner(t, 'h2') : null,
      ...open.map((o) => el('div', { class: 'banner warn' }, el('h2', {}, OFFER_TEXT[o.reason] || 'PaleAir has an offer for this trip.'),
        el('p', {}, 'Respond by ' + inCity(o.expires_at, t.slices.flatMap((x) => x.segments).find((g) => g.segment_id === o.affected_segment_ids[0])?.origin.code || t.slices[0]?.origin) + '. ', el('a', { href: tripHref(t, 'offer'), 'data-link': true }, 'Review your options')))),
      el('div', { class: 'review-layout manage-layout' },
        el('div', { class: 'review-main' },
          ...t.slices.map((s) => panel((t.trip_type === 'round_trip' ? (s.slice_index === 0 ? 'Departing: ' : 'Returning: ') : 'Flight: ') + airportLabel(s.origin) + ' to ' + airportLabel(s.destination), ...s.segments.map((g) => segmentBlock(t, g)))),
          panel('Travelers',
            t.split_from ? el('p', { class: 'panel-note' }, 'This booking was split from ', el('a', { href: '/trips/' + encodeURIComponent(t.split_from), 'data-link': true }, 'another booking'), '.') : null,
            ...t.travelers.map((x) => el('div', { class: 'traveler-block' },
              el('div', { class: 'segment-head' }, el('strong', {}, x.name), el('span', {}, x.ticket_number ? 'Ticket ' + x.ticket_number + (x.ticket_status === 'canceled' ? ' (canceled)' : '') : 'Ticket not issued yet')),
              editable && settings && x.ticket_status !== 'canceled' ? bagsControl(t, x, settings) : el('p', { class: 'panel-note' }, 'Checked bags: ' + x.checked_bags),
              servicesControl(t, x, editable && x.ticket_status !== 'canceled'),
              editable && x.ticket_status !== 'canceled' && notFlown ? correctionControl(t, x) : note('fix:' + x.traveler_id)))),
          splitControl(t, notFlown),
          paymentPanel(t),
          notices.length ? panel('Notices', ...notices.map((n) => el('details', { class: 'notice' }, el('summary', {}, n.title + ' · ' + fmtWhen(n.created_at)), el('p', {}, n.text)))) : null),
        manageBox(t)));
  }
  const begin = latestOnly();
  async function read(force = false) {
    const current = begin();
    let t;
    try { t = (await call('trips.get', { trip_id: tripLookup(asked) })).trip; } catch (e) {
      if (!['not_found', 'invalid_arguments'].includes(e.code)) throw e;
      if (!current()) return;
      fill(box, el('h1', {}, 'Trip not found'), el('p', { class: 'page-error', role: 'alert' }, 'No trip on this account matches ' + asked + '.'), el('p', {}, el('a', { href: '/trips', 'data-link': true }, 'Go to my trips')));
      trip = null;
      return;
    }
    if (!current()) return;
    // A visit by confirmation number shows the trip's own address.
    if (t.trip_id !== asked && location.pathname === '/trips/' + id) history.replaceState(null, '', tripHref(t));
    const json = JSON.stringify(t);
    if (!force && json === last) return;
    // A change made elsewhere: earlier success notes may no longer be true.
    if (!force && last) for (const [k, n] of notes) if (!n.error) notes.delete(k);
    last = json;
    trip = t;
    for (const id of [...correcting]) if (!liveTravelers(t).some((x) => x.traveler_id === id)) { correcting.delete(id); fixDraft.delete(id); }
    for (const [id, n] of [...bagDraft]) if (t.travelers.find((x) => x.traveler_id === id)?.checked_bags === n) bagDraft.delete(id);
    if (splitting) for (const id of [...splitting]) if (!liveTravelers(t).some((x) => x.traveler_id === id)) splitting.delete(id);
    draw();
    setStatus('Updated');
  }
  await read(true);
  live(() => (acting || typingIn(box) ? null : read()));
});

// ---------- Manage trip pages: shared parts ----------
// What a split does to money, as PaleAir handles it.
const SPLIT_MONEY = 'Nothing is charged or refunded now. Their share of the fare paid and of any travel credit used moves with them, and the new booking gets its own receipt; bag fees stay on this booking.';
const liveTravelers = (t) => t.travelers.filter((x) => x.ticket_status !== 'canceled');
const segOpen = (s) => !['departed', 'arrived', 'canceled'].includes(s.flight_status);
// Reads the trip a manage page is about. Draws "Trip not found" and returns null
// when there is no such trip; a visit by confirmation number shows the trip's
// own address.
async function readManagedTrip(box, asked, id, page) {
  let t;
  try { t = (await call('trips.get', { trip_id: tripLookup(asked) })).trip; } catch (e) {
    if (!['not_found', 'invalid_arguments'].includes(e.code)) throw e;
    fill(box, el('h1', {}, 'Trip not found'), el('p', { class: 'page-error', role: 'alert' }, 'No trip on this account matches ' + asked + '.'), el('p', {}, el('a', { href: '/trips', 'data-link': true }, 'Go to my trips')));
    return null;
  }
  if (t.trip_id !== asked && location.pathname === '/trips/' + id + '/' + page) history.replaceState(null, '', tripHref(t, page) + location.search);
  return t;
}
const manageHead = (t, title) => [
  el('p', {}, el('a', { href: tripHref(t), 'data-link': true }, '‹ Trip details')),
  el('div', { class: 'trip-head' }, el('h1', {}, title), statusBadge(t)),
  el('p', { class: 'locator' }, tripTitle(t) + ' · Confirmation number ', el('strong', {}, t.record_locator), ' · ' + tripDates(t)),
];
// Why a manage page cannot be used for this trip right now.
const blocked = (t, title, text) => el('div', { class: 'banner warn', role: 'status' }, el('h2', {}, title), el('p', {}, text, ' ', el('a', { href: tripHref(t), 'data-link': true }, 'Back to trip details')));
const flightLabel = (s) => s.flight_number + ' ' + s.origin.code + ' → ' + s.destination.code + ', ' + fmtDateShort(dayOf(s.departs_at));
const segClosed = (s) => s.flight_status === 'canceled' ? 'Flight ' + s.flight_number + ' is canceled.' : 'Flight ' + s.flight_number + ' has departed.';
const segDeparted = (s) => ['departed', 'arrived'].includes(s.flight_status);
// The same aircraft and departure, whichever flight number it is sold under
// (a codeshare flight is listed under each number).
const sameOperating = (a, b) => a.operating_carrier.code === b.operating_carrier.code && a.origin.code === b.origin.code && a.departs_at === b.departs_at;
// An open PaleAir offer may give more than a paid change or a cancellation:
// pages that cost money name it before anything else.
function offerFirst(t, doing) {
  const open = (t.offers || []).filter((o) => o.status === 'open');
  if (!open.length) return null;
  const o = open[0];
  const gives = o.reason === 'flight_canceled' ? 'a move to another flight at no charge or a refund to your card with no cancellation fee'
    : o.reason === 'schedule_changed' ? 'keeping the new time, a move to another flight at no charge, or a refund to your card with no cancellation fee'
    : 'a move to another flight at no charge';
  return el('div', { class: 'banner warn', role: 'status' }, el('h2', {}, 'PaleAir has an open offer for this trip'),
    el('p', {}, (OFFER_TEXT[o.reason] || '') + ' The offer allows ' + gives + '. See it before ' + doing + '; it is open until ' + inCity(o.expires_at, t.slices.flatMap((x) => x.segments).find((g) => g.segment_id === o.affected_segment_ids[0])?.origin.code || t.slices[0]?.origin) + '. '),
    el('a', { class: 'btn', href: tripHref(t, 'offer'), 'data-link': true }, 'Review PaleAir\'s offer'));
}
// After a change or cancellation, focus moves to the banner that says what happened.
function revealBanner(box) {
  const h = box.querySelector('.banner h2');
  if (!h) return;
  h.tabIndex = -1;
  h.focus();
}

// ---------- Seats ----------
const POSITION = { window: 'Window', middle: 'Middle', aisle: 'Aisle' };
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();

route(/^\/trips\/([^/]+)\/seats$/, async (id) => {
  await loadReference();
  const asked = safeDecode(id);
  const box = el('div', { class: 'page' });
  frame('trips', box);
  // Seats picked on this page and not saved yet, per flight: traveler -> seat.
  const drafts = new Map();
  let trip = null, map = null, last = '', acting = false, note = null;
  let segmentId = new URLSearchParams(location.search).get('flight');
  let active = null;

  const segments = () => trip.slices.flatMap((s) => s.segments);
  const draftOf = (sid) => { if (!drafts.has(sid)) drafts.set(sid, new Map()); return drafts.get(sid); };
  const seatList = () => (map ? map.rows.flatMap((r) => r.seats) : []);
  const current = (tid) => seatList().find((s) => s.traveler_id === tid)?.seat || null;
  const effective = (tid) => { const d = drafts.get(segmentId); return d?.has(tid) ? d.get(tid) : current(tid); };
  const positionOf = (seat) => POSITION[seatList().find((s) => s.seat === seat)?.position] || '';
  const pending = () => [...(drafts.get(segmentId) || new Map())].filter(([tid, seat]) => seat !== current(tid));
  // Who sits where after the unsaved picks: one of this trip's travelers, a
  // free seat (including one a traveler is moving out of), or another customer's.
  function seatState(s) {
    const holder = liveTravelers(trip).find((p) => effective(p.traveler_id) === s.seat);
    if (holder) return { kind: 'ours', traveler: holder, changed: drafts.get(segmentId)?.has(holder.traveler_id) };
    if (s.status === 'available' || s.status === 'yours') return { kind: 'available' };
    return { kind: 'occupied' };
  }
  // Drop unsaved picks of seats someone else has taken since; say so.
  function pruneDrafts() {
    // Picks for a traveler no longer on the trip (split off, canceled) go on every flight.
    const people = new Set(liveTravelers(trip).map((p) => p.traveler_id));
    for (const m of drafts.values()) for (const tid of [...m.keys()]) if (!people.has(tid)) m.delete(tid);
    const d = drafts.get(segmentId);
    if (!d) return;
    const lost = [];
    // Dropping one pick can make another clash (a traveler no longer moves out of
    // the seat someone else picked), so repeat until nothing changes.
    for (let changed = true; changed;) {
      changed = false;
      for (const [tid, seat] of d) {
        const s = seatList().find((x) => x.seat === seat);
        if (!s || s.status === 'occupied' || (s.status === 'yours' && s.traveler_id !== tid && !d.has(s.traveler_id))) { d.delete(tid); lost.push(seat); changed = true; }
        else if (seat === current(tid)) { d.delete(tid); changed = true; }
      }
    }
    if (lost.length) note = { error: 'Seat ' + lost.join(', ') + (lost.length === 1 ? ' was' : ' were') + ' just taken. Choose another seat.' };
  }

  const begin = latestOnly();
  async function read(force = false) {
    const current = begin();
    const t = await readManagedTrip(box, asked, id, 'seats');
    if (!current()) return;
    if (!t) { trip = null; return; }
    trip = t;
    const segs = segments();
    if (!segs.some((s) => s.segment_id === segmentId)) segmentId = (segs.find(segOpen) || segs[0])?.segment_id || null;
    const m = t.status === 'ticketed' && segmentId ? await call('seats.map', { trip_id: t.trip_id, segment_id: segmentId }) : null;
    if (!current()) return;
    map = m;
    const json = JSON.stringify([t, map]);
    if (!force && json === last) return;
    last = json;
    pruneDrafts();
    draw();
    setStatus('Updated');
  }
  async function act(fn) {
    if (acting) return;
    acting = true; note = null; draw();
    try { note = await fn(); } catch (e) {
      note = await lostButDone(trip.trip_id, e);
      if (!note.error) drafts.delete(segmentId);
    } finally { acting = false; }
    if (note) setStatus(note.error || note.text);
    await read(true).catch((e) => { note = { error: e.message }; draw(); });
  }
  const switchTo = (sid) => act(async () => {
    segmentId = sid; active = null;
    history.replaceState(null, '', tripHref(trip, 'seats') + '?flight=' + encodeURIComponent(sid));
    return null;
  });
  function onSeat(s, st) {
    if (st.kind === 'ours') { active = st.traveler.traveler_id; draw(); return; }
    if (st.kind !== 'available' || !active) return;
    const d = draftOf(segmentId);
    if (s.seat === current(active)) d.delete(active); else d.set(active, s.seat);
    note = null;
    // Move on to the next traveler who has no seat yet, else the next in the
    // list, as airline seat maps do.
    const people = liveTravelers(trip);
    const next = people.find((p) => !effective(p.traveler_id)) || people[people.findIndex((p) => p.traveler_id === active) + 1];
    if (next) active = next.traveler_id;
    draw();
  }
  const save = () => act(async () => {
    const changes = pending();
    const r = await write('seats.select', { trip_id: trip.trip_id, segment_id: segmentId, assignments: changes.map(([traveler_id, seat]) => ({ traveler_id, seat })) });
    drafts.delete(segmentId);
    const name = (tid) => trip.travelers.find((p) => p.traveler_id === tid)?.name || tid;
    return { text: 'Seats saved on ' + map.flight_number + ': ' + r.assignments.map((a) => name(a.traveler_id) + ' ' + a.seat + ' (' + a.position + ')').join(', ') + '.' };
  });

  function seatIconSvg(kind) {
    const src = document.getElementById('ic-' + kind);
    if (!src) return el('span', { class: 'cabin-icon', 'aria-hidden': 'true' });
    const clone = src.cloneNode(true);
    clone.removeAttribute('id');
    return clone;
  }

  function seatTier(rowNum, totalRows, exitRows) {
    const firstEnd = totalRows >= 24 ? 4 : 3;
    const extraEnd = firstEnd + (totalRows >= 24 ? 6 : 4);
    const prefEnd = extraEnd + (totalRows >= 24 ? 6 : 4);
    if (rowNum <= firstEnd) return 'first';
    if (rowNum <= extraEnd || exitRows.includes(rowNum)) return 'extra';
    if (rowNum <= prefEnd) return 'preferred';
    return 'standard';
  }

  function seatGrid(editable) {
    const first = map.rows[0]?.seats || [];
    const totalRows = map.rows.length;
    const firstEnd = totalRows >= 24 ? 4 : 3;
    const exitRows = totalRows >= 28 ? [15, 16] : totalRows >= 22 ? [13] : [10];
    // Split each row into lower bank (left side of aisle, A..C) and upper bank
    // (right side of aisle, D..F), rendered top-to-bottom from window F down to
    // aisle D, then center aisle with row numbers, then aisle C down to window A.
    const splitIdx = first.findIndex((s, i) => s.position === 'aisle' && first[i + 1]?.position === 'aisle');
    const splitAt = splitIdx >= 0 ? splitIdx + 1 : Math.floor(first.length / 2);
    const lowerHead = first.slice(0, splitAt).reverse(); // aisle down to window (C, B, A)
    const upperHead = first.slice(splitAt).reverse();    // window down to aisle (F, E, D)

    const colLabel = (s) => el('span', { class: 'col', title: POSITION[s.position] },
      s.seat.replace(/^\d+/, ''), el('small', {}, POSITION[s.position][0]));
    const headCol = el('div', { class: 'seat-head', 'aria-hidden': 'true' },
      el('div', { class: 'seat-bank' }, ...upperHead.map(colLabel)),
      el('div', { class: 'aisle-cell aisle-label' }, 'Row'),
      el('div', { class: 'seat-bank' }, ...lowerHead.map(colLabel)));

    const button = (s, tier) => {
      const st = seatState(s);
      const where = 'Seat ' + s.seat + ', ' + POSITION[s.position].toLowerCase();
      const label = st.kind === 'ours' ? where + ', ' + st.traveler.name + (st.changed ? ', not saved' : '') : st.kind === 'available' ? where + ', available' : where + ', occupied';
      const cls = st.kind === 'ours' ? (st.changed ? 'picked' : 'yours') : st.kind;
      return el('button', { type: 'button', id: 'seat-' + s.seat, class: 'seat tier-' + tier + ' ' + cls + (st.kind === 'ours' && st.traveler.traveler_id === active && editable ? ' active' : ''), 'aria-label': label, title: label,
        disabled: !editable || acting || st.kind === 'occupied', onclick: () => onSeat(s, st) },
      st.kind === 'ours' ? initials(st.traveler.name) : st.kind === 'occupied' ? el('span', { class: 'seat-x', 'aria-hidden': 'true' }, '×') : '');
    };

    const rowCols = map.rows.map((r) => {
      const tier = seatTier(r.row, totalRows, exitRows);
      const isExit = exitRows.includes(r.row);
      const upper = r.seats.slice(splitAt).reverse();
      const lower = r.seats.slice(0, splitAt).reverse();
      return el('div', { class: 'seat-col tier-' + tier + (r.row === firstEnd ? ' cabin-break' : '') + (isExit ? ' exit-col' : '') },
        el('div', { class: 'exit-edge top' + (isExit ? ' show' : ''), 'aria-hidden': 'true' }),
        el('div', { class: 'seat-bank' }, ...upper.map((s) => button(s, tier))),
        el('div', { class: 'aisle-cell' }, String(r.row)),
        el('div', { class: 'seat-bank' }, ...lower.map((s) => button(s, tier))),
        el('div', { class: 'exit-edge bottom' + (isExit ? ' show' : ''), 'aria-hidden': 'true' }));
    });

    const frontBay = el('div', { class: 'cabin-bay front-bay', 'aria-hidden': 'true' },
      el('div', { class: 'exit-edge top show' }),
      el('div', { class: 'bay-slot', title: 'Galley' }, seatIconSvg('galley')),
      el('div', { class: 'bay-aisle' }),
      el('div', { class: 'bay-slot', title: 'Lavatory' }, seatIconSvg('lavatory')),
      el('div', { class: 'exit-edge bottom show' }));

    const rearBay = el('div', { class: 'cabin-bay rear-bay', 'aria-hidden': 'true' },
      el('div', { class: 'exit-edge top show' }),
      el('div', { class: 'bay-slot', title: 'Lavatory' }, seatIconSvg('lavatory')),
      el('div', { class: 'bay-aisle' }),
      el('div', { class: 'bay-slot', title: 'Galley' }, seatIconSvg('galley')),
      el('div', { class: 'exit-edge bottom show' }));

    return el('div', { class: 'cabin-scroll table-scroll' },
      el('div', { class: 'fuselage', role: 'group', 'aria-label': 'Seat map for ' + map.flight_number },
        el('div', { class: 'fuselage-nose', 'aria-hidden': 'true' }, el('span', {}, 'Front')),
        frontBay,
        headCol,
        el('div', { class: 'cabin-rows' }, ...rowCols),
        rearBay));
  }

  const saveButtons = (changes) => [
    el('button', { type: 'button', class: 'btn', disabled: !changes.length || acting, onclick: save }, 'Save seats'),
    changes.length ? el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { drafts.delete(segmentId); note = null; draw(); } }, 'Undo changes') : null];
  function draw() {
    const t = trip;
    if (!t) return;
    const head = manageHead(t, 'Choose seats');
    if (t.status !== 'ticketed') {
      fill(box, ...head, t.status === 'on_hold'
        ? blocked(t, 'Seats can be chosen after ticketing', 'Your bank is still verifying this booking. Seats can be chosen once it approves and your tickets are issued.')
        : blocked(t, 'Seats can no longer be chosen', t.status === 'completed' ? 'Every flight on this trip has departed.' : 'This trip is ' + t.status_label.split(' ')[0].toLowerCase() + '.'));
      return;
    }
    const segs = segments();
    const seg = segs.find((s) => s.segment_id === segmentId);
    if (!seg || !map) { fill(box, ...head, blocked(t, 'No flights to choose seats for', 'This trip has no active flights.')); return; }
    const included = map.seat_selection === 'included';
    const editable = included && segOpen(seg);
    const people = liveTravelers(t);
    if (!people.some((p) => p.traveler_id === active)) active = (people.find((p) => !effective(p.traveler_id)) || people[0])?.traveler_id || null;
    const changes = pending();
    const d = drafts.get(segmentId) || new Map();
    fill(box, ...head,
      segs.length > 1 ? el('nav', { class: 'tabs', 'aria-label': 'Flights on this trip' }, ...segs.map((s) => el('button', { type: 'button', 'aria-current': s.segment_id === segmentId ? 'true' : false, disabled: acting,
        onclick: () => { if (s.segment_id !== segmentId) switchTo(s.segment_id); } }, flightLabel(s) + ([...(drafts.get(s.segment_id) || [])].length ? ' (not saved)' : '')))) : null,
      !included ? el('div', { class: 'banner warn' }, el('h2', {}, 'Seat selection is not included in your fare'), el('p', {}, map.seat_selection_rule)) : null,
      included && !segOpen(seg) ? el('div', { class: 'banner' }, el('h2', {}, segClosed(seg)), el('p', {}, 'Seats on this flight can no longer be changed.')) : null,
      el('div', { class: 'seats-stack' },
        el('aside', { class: 'panel seat-bar', 'aria-label': 'Travelers and seats' },
          el('div', { class: 'seat-bar-head' },
            el('div', {},
              el('h2', {}, 'Seats on ' + seg.flight_number),
              el('p', { class: 'panel-note' }, 'Departs ' + fmtWhen(seg.departs_at) + ' · ' + seg.origin.city + ' to ' + seg.destination.city + (map.aircraft ? ' · ' + map.aircraft : ''))),
            el('div', { class: 'seat-bar-actions' },
              ...(editable ? saveButtons(changes) : []),
              el('a', { class: 'btn secondary', href: tripHref(t), 'data-link': true }, 'Back to trip details'))),
          el('fieldset', { class: 'check-list seat-travelers' }, el('legend', { class: editable ? 'sr-only' : false }, editable ? 'Choosing a seat for' : 'Travelers'),
            ...people.map((p) => {
              const eff = effective(p.traveler_id), cur = current(p.traveler_id), changed = d.has(p.traveler_id);
              return el('label', {}, el('input', { type: 'radio', name: 'seat-for', value: p.traveler_id, checked: editable && p.traveler_id === active, disabled: !editable || acting, onchange: () => { active = p.traveler_id; draw(); } }),
                el('span', {}, el('strong', {}, p.name), el('small', {}, eff ? 'Seat ' + eff + ' (' + positionOf(eff).toLowerCase() + ')' + (changed ? ', not saved' + (cur ? '; now in ' + cur : '') : '') : 'No seat chosen')));
            })),
          note ? el('p', { class: note.error ? 'form-error' : 'ok-note', role: note.error ? 'alert' : 'status' }, note.error || note.text) : null,
          included ? el('p', { class: 'panel-note' }, map.seat_selection_rule + ' Seats are saved for one flight at a time.') : null),
        panel('Seat map: ' + flightLabel(seg),
          el('p', { class: 'panel-note' }, editable ? 'Choose a traveler above, then pick a seat. Front of the aircraft is on the left.' : 'Front of the aircraft is on the left.'),
          seatGrid(editable),
          el('ul', { class: 'seat-legend' },
            el('li', {}, el('span', { class: 'seat tier-first available', 'aria-hidden': 'true' }), 'First'),
            el('li', {}, el('span', { class: 'seat tier-extra available', 'aria-hidden': 'true' }), 'Extra-legroom'),
            el('li', {}, el('span', { class: 'seat tier-preferred available', 'aria-hidden': 'true' }), 'Preferred'),
            el('li', {}, el('span', { class: 'seat tier-standard available', 'aria-hidden': 'true' }), 'Standard'),
            el('li', {}, el('span', { class: 'seat occupied', 'aria-hidden': 'true' }, '×'), 'Unavailable'),
            el('li', {}, el('span', { class: 'seat yours', 'aria-hidden': 'true' }), 'Your seat'),
            el('li', {}, el('span', { class: 'seat picked', 'aria-hidden': 'true' }), 'Chosen, not saved')),
          el('ul', { class: 'seat-legend seat-legend-amenities' },
            el('li', {}, el('span', { class: 'legend-exit', 'aria-hidden': 'true' }), 'Exit'),
            el('li', {}, seatIconSvg('lavatory'), 'Lavatory'),
            el('li', {}, seatIconSvg('galley'), 'Galley'),
            el('li', {}, 'W window · M middle · A aisle')))));
  }
  await read(true);
  live(() => (acting ? null : read()));
});

// ---------- Change flight ----------
route(/^\/trips\/([^/]+)\/change$/, async (id) => {
  await loadReference();
  const asked = safeDecode(id);
  const policies = await call('policies.get');
  const box = el('div', { class: 'page' });
  frame('trips', box);
  const w = ref.window;
  let trip = null, last = '', acting = false;
  let sliceIndex = new URLSearchParams(location.search).get('slice') === '1' ? 1 : 0;
  let date = null, results = null, searched = null, searchError = '';
  let preview = null, previewOf = null, previewFare = '', note = null, done = null, info = '';
  const opened = new Set();
  const dateInput = el('input', { id: 'change-date', type: 'date', min: w.first_date, max: w.last_date, required: true });

  const sliceOf = (i) => trip.slices.find((s) => s.slice_index === i);
  // PaleAir changes a part of the trip until a flight on it departs; a canceled
  // flight can be changed (an open offer may do it for free).
  const sliceOpen = (s) => s && s.segments.length && !s.segments.some(segDeparted);
  const sliceDate = (s) => dayOf(s.segments[0].departs_at);
  const sameFlights = (o, s) => o.flights.length === s.segments.length && o.flights.every((f, i) => sameOperating(f, s.segments[i]));
  const fareOf = (o) => o.fares.find((f) => f.fare_brand === trip.fare_brand);
  const drop = (text) => { preview = null; previewOf = null; previewFare = ''; note = text ? { error: text } : null; };
  // What a preview depends on in the search result: the price and whether the fare can be sold.
  const fareKey = (o) => { const f = o && fareOf(o); return JSON.stringify(f ? [f.offered, f.available, f.price_per_traveler_cents] : null); };

  // Search the chosen slice's route on the new date. A round trip is searched as
  // a round trip with the other flight's date, so fares sold only on round trips
  // are priced the same way PaleAir prices the change.
  async function runSearch(current = () => true) {
    const s = sliceOf(sliceIndex);
    const n = liveTravelers(trip).length;
    searchError = '';
    const args = { origin: s.origin, destination: s.destination, depart_date: date, travelers: n };
    if (trip.trip_type === 'round_trip') {
      const other = sliceOf(1 - sliceIndex);
      const otherDate = sliceDate(other);
      if (sliceIndex === 0 && date > otherDate) { searchError = 'Your return flight is on ' + fmtDateShort(otherDate) + '. Choose a departure date on or before it, or change the return flight first.'; results = null; return; }
      if (sliceIndex === 1 && date < otherDate) { searchError = 'Your departing flight is on ' + fmtDateShort(otherDate) + '. Choose a return date on or after it.'; results = null; return; }
      if (sliceIndex === 0) args.return_date = otherDate;
      else Object.assign(args, { origin: other.origin, destination: other.destination, depart_date: otherDate, return_date: date });
    }
    try {
      const r = await call('flights.search', args);
      if (!current()) return;
      results = (sliceIndex === 0 ? r.outbound : r.return)?.options || [];
      searched = { sliceIndex, date };
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      if (!current()) return;
      results = null; searchError = e.message;
    }
  }
  const begin = latestOnly();
  async function read(force = false) {
    const current = begin();
    const t = await readManagedTrip(box, asked, id, 'change');
    if (!current()) return;
    if (!t) { trip = null; return; }
    trip = t;
    // The departing flight left while the page was open: the page moves to the
    // return flight, with its own date, and says so.
    if (date && !sliceOpen(sliceOf(sliceIndex)) && sliceOpen(sliceOf(1 - sliceIndex))) {
      sliceIndex = 1 - sliceIndex; date = null; results = null; searched = null; searchError = ''; drop(); opened.clear();
      info = 'Your ' + (sliceIndex === 1 ? 'departing' : 'return') + ' flight has departed, so this page now changes your ' + (sliceIndex === 1 ? 'return' : 'departing') + ' flight.';
      history.replaceState(null, '', tripHref(t, 'change') + '?slice=' + sliceIndex);
    } else if (!sliceOpen(sliceOf(sliceIndex)) && sliceOpen(sliceOf(1 - sliceIndex))) sliceIndex = 1 - sliceIndex;
    let first = false;
    if (!date && sliceOf(sliceIndex)?.segments.length) { date = sliceDate(sliceOf(sliceIndex)); dateInput.value = date; first = sliceOpen(sliceOf(sliceIndex)); }
    if ((searched || first) && !acting && !done) await runSearch(current);
    if (!current()) return;
    // A price or seat change on the previewed flight makes the preview useless.
    if (preview && results) {
      const o = results.find((x) => x.option_id === previewOf.option_id);
      if (!o || fareKey(o) !== previewFare) drop('The price or seats of the new flight changed since you previewed the change. Preview it again.');
    }
    const json = JSON.stringify([t, results, searchError, preview]);
    if (!force && json === last) return;
    last = json;
    draw();
    setStatus('Updated');
  }
  async function act(fn) {
    if (acting) return;
    acting = true; draw();
    try { await fn(); } catch (e) { note = { error: e.message }; } finally { acting = false; }
    draw();
  }
  const find = (e) => {
    e.preventDefault();
    if (!dateInput.value) { searchError = 'Choose a date.'; draw(); return; }
    if (!dateInput.checkValidity()) { searchError = 'Choose a date from ' + fmtDateShort(w.first_date) + ' to ' + fmtDateShort(w.last_date) + '.'; draw(); return; }
    date = dateInput.value;
    act(async () => { drop(); opened.clear(); await runSearch(begin()); });
  };
  const previewChange = (o) => act(async () => {
    drop();
    const r = await write('changes.preview', { trip_id: trip.trip_id, slice_index: sliceIndex, listing_ids: o.flights.map((f) => f.listing_id) });
    preview = r.preview; previewOf = o; previewFare = fareKey(o);
    setStatus('Change previewed');
  }).then(() => { if (preview) revealAside(box); });
  const confirmChange = () => act(async () => {
    try {
      done = await write('changes.confirm', { preview_id: preview.preview_id });
      done.preview = preview;
      trip = done.trip;
      drop();
    } catch (e) {
      // A lost answer: the trip history shows whether PaleAir made the change.
      const made = e.requestId ? await committedOnTrip(trip.trip_id, e) : null;
      if (made) { done = { lost: true, preview, trip: made.trip }; trip = made.trip; drop(); return; }
      if (e.code === 'preview_consumed') {
        drop('This change was already confirmed (in another tab or by an agent); nothing more was charged. The trip shows the new flight.');
        await read(true);
        return;
      }
      if (!['preview_stale', 'not_found'].includes(e.code)) throw e;
      drop('Prices, seats or the schedule changed since you previewed this change. Nothing was charged. Preview it again.');
      await runSearch(begin());
    }
  }).then(() => { if (done) revealBanner(box); });

  function optionRow(o, s) {
    const fare = fareOf(o);
    const mine = sameFlights(o, s);
    const usable = !mine && fare && fare.offered && fare.available;
    const reason = mine ? 'Your current flight' : !fare || !fare.offered ? (fare?.not_offered_reason || 'This fare is not sold on this flight.') : !fare.available ? 'Not enough seats at this fare' : '';
    const picked = previewOf?.option_id === o.option_id;
    const card = flightCard(o, opened.has(o.option_id), () => { if (opened.has(o.option_id)) opened.delete(o.option_id); else opened.add(o.option_id); draw(); });
    if (opened.has(o.option_id)) fillDetails(card.querySelector('[data-details]'), o, liveTravelers(trip).length, trip.trip_type === 'round_trip').catch((e) => { card.querySelector('[data-details]').textContent = e.message; });
    return el('div', { class: 'change-option', role: 'listitem' }, card,
      el('button', { type: 'button', class: 'fare-cell', disabled: !usable || acting, 'aria-pressed': picked ? 'true' : 'false',
        'aria-label': (usable ? 'Preview change to ' : '') + o.flights.map((f) => f.flight_number).join(' and ') + ' departing ' + fmtTime(o.departs_at) + (usable ? ', ' + fare.name + ' ' + money(fare.price_per_traveler_cents) + ' per traveler' : ': ' + reason),
        onclick: usable ? () => previewChange(o) : null },
      usable ? [el('span', {}, 'PaleAir ' + fare.name), el('span', { class: 'price' }, money(fare.price_per_traveler_cents)), el('span', {}, 'per traveler, new fare'), fare.seats_left <= 5 ? el('span', { class: 'left' }, fare.seats_left + (fare.seats_left === 1 ? ' seat' : ' seats') + ' left') : null]
        : [el('span', {}, reason)]));
  }
  function previewBox() {
    const s = sliceOf(sliceIndex);
    if (!preview) {
      return [el('h2', {}, 'Your current flight'), ...s.segments.map((g) => el('p', { class: 'panel-note' }, flightLabel(g) + ', ' + fmtTime(g.departs_at) + ' → ' + fmtTime(g.arrives_at))),
        el('p', {}, 'Choose a new flight to see the change fee, any fare difference and the total before anything changes.'),
        note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
    }
    const p = preview, pt = p.per_traveler, n = p.travelers;
    const kept = new Set(p.keeps);
    return [el('h2', {}, 'Price of this change'),
      el('table', { class: 'price-table' }, el('tbody', {},
        ...p.replaces.map((r) => row('Replacing ' + r.flight_number, fmtDateShort(dayOf(r.departs_at)) + ', ' + fmtTime(r.departs_at))),
        ...p.new_flights.map((f) => row('New ' + (previewOf.flights.find((x) => x.listing_id === f.listing_id)?.flight_number || f.listing_id.replace(/-\d{4}-\d{2}-\d{2}$/, '')), fmtDateShort(dayOf(f.departs_at)) + ', ' + fmtTime(f.departs_at))),
        ...s.segments.filter((g) => kept.has(g.segment_id)).map((g) => row('Kept ' + g.flight_number, fmtDateShort(dayOf(g.departs_at)) + ', ' + fmtTime(g.departs_at))),
        row('New fare per traveler', money(pt.new_fare_cents)),
        row('Fare you paid for the replaced flights', money(-pt.replaced_fare_cents)),
        row('Fare difference per traveler', money(pt.fare_difference_cents)),
        row('Change fee per traveler', money(pt.change_fee_cents)),
        ...pt.late_change_fees.map((l) => row('Late-change fee, flight ' + l.flight_number, money(l.fee_cents))),
        row('Travelers', '× ' + n),
        row('Charged to ' + p.payment_display, money(p.total_due_cents), 'total'),
        p.travel_credit_cents ? row('Returned as travel credit', money(p.travel_credit_cents), 'total') : null)),
      el('p', { class: 'panel-note' }, p.travel_credit_cents ? 'The new fare is lower; the difference is returned as travel credit, split between the travelers and valid for ' + policies.travel_credit_valid_days + ' days.' : 'If prices, seats or the schedule change before you confirm, nothing is charged and you preview again.'),
      el('p', { class: 'panel-note' }, 'Seats chosen on the replaced flights do not carry over; choose seats again after the change.'),
      el('button', { type: 'button', class: 'btn wide', disabled: acting, onclick: confirmChange }, p.total_due_cents ? 'Confirm change and pay ' + money(p.total_due_cents) : 'Confirm change'),
      el('button', { type: 'button', class: 'btn secondary wide', disabled: acting, onclick: () => { drop(); draw(); } }, 'Choose another flight'),
      note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
  }
  function draw() {
    const t = trip;
    if (!t) return;
    const head = manageHead(t, 'Change flight');
    if (done) {
      fill(box, ...head,
        el('div', { class: 'banner ok', role: 'status' }, el('h2', {}, 'Your flight is changed'),
          el('p', {}, done.lost ? 'The connection dropped before PaleAir answered, but the trip history shows the change was made. What was charged is listed under Payment and receipts on the trip.'
            : (done.charged_cents ? money(done.charged_cents) + ' was charged to ' + t.payment.display + '.' : 'Nothing was charged.') +
            (done.credits_issued.length ? ' ' + money(done.preview.travel_credit_cents) + ' in travel credit was issued for ' + liveTravelers(t).map((x) => x.name).join(' and ') + ' from trip ' + t.record_locator + ', valid for ' + policies.travel_credit_valid_days + ' days.' : ''))),
        el('div', { class: 'review-layout' },
          el('div', { class: 'review-main' }, ...t.slices.map((s) => panel((t.trip_type === 'round_trip' ? (s.slice_index === 0 ? 'Departing: ' : 'Returning: ') : 'Flight: ') + airportLabel(s.origin) + ' to ' + airportLabel(s.destination), ...s.segments.map(segmentLine)))),
          el('aside', { class: 'price-box', 'aria-label': 'Next steps' }, el('h2', {}, 'Next steps'),
            el('p', { class: 'panel-note' }, 'Seats on the new flight are not chosen yet.'),
            seatsAllowed(t, policies.fare_brands) ? el('a', { class: 'btn wide', href: tripHref(t, 'seats'), 'data-link': true }, 'Choose seats') : null,
            el('a', { class: 'btn secondary wide', href: tripHref(t), 'data-link': true }, 'View trip details'))));
      return;
    }
    const b = policies.fare_brands.find((x) => x.brand_id === t.fare_brand);
    if (t.status !== 'ticketed') {
      fill(box, ...head, t.status === 'on_hold'
        ? blocked(t, 'This booking cannot be changed yet', 'Your bank is still verifying it. Flights can be changed once it approves and your tickets are issued.')
        : blocked(t, 'This trip can no longer be changed', t.status === 'completed' ? 'Every flight on this trip has departed.' : 'This trip is ' + t.status_label.split(' ')[0].toLowerCase() + '.'));
      return;
    }
    if (!b?.settings.change_allowed) {
      fill(box, ...head, el('div', { class: 'banner warn', role: 'status' }, el('h2', {}, 'PaleAir ' + (b?.name || t.fare_brand) + ' fares cannot be changed'),
        el('p', {}, (b?.changes || '') + ' ', el('a', { href: tripHref(t, 'cancel'), 'data-link': true }, 'See what you get back if you cancel'))));
      return;
    }
    const openSlices = t.slices.filter(sliceOpen);
    if (!openSlices.length) { fill(box, ...head, blocked(t, 'This trip can no longer be changed', 'Every flight on this trip has departed.')); return; }
    const s = sliceOf(sliceIndex);
    const sliceChoice = t.slices.length > 1 ? el('fieldset', { class: 'check-list slice-choice' }, el('legend', {}, 'Which flight do you want to change?'),
      ...t.slices.map((x) => el('label', {}, el('input', { type: 'radio', name: 'slice', value: String(x.slice_index), checked: x.slice_index === sliceIndex, disabled: !sliceOpen(x) || acting,
        onchange: () => { sliceIndex = x.slice_index; date = sliceDate(x); dateInput.value = date; results = null; searched = null; searchError = ''; drop(); opened.clear(); history.replaceState(null, '', tripHref(t, 'change') + '?slice=' + x.slice_index); act(() => runSearch(begin())); } }),
      el('span', {}, el('strong', {}, (x.slice_index === 0 ? 'Departing: ' : 'Returning: ') + airportLabel(x.origin) + ' to ' + airportLabel(x.destination)),
        el('small', {}, x.segments.map(flightLabel).join(' · ') + (sliceOpen(x) ? '' : ' · ' + segClosed(x.segments.find(segDeparted) || x.segments[0]) + ' It can no longer be changed.')))))) : null;
    const shown = searched && results ? results : null;
    fill(box, ...head,
      el('div', { class: 'review-layout' },
        el('div', { class: 'review-main' },
          offerFirst(t, 'paying for a change'),
          panel('Choose a new flight',
            info ? el('p', { class: 'panel-note', role: 'status' }, info) : null,
            el('p', { class: 'panel-note' }, 'PaleAir ' + b.name + ': ' + b.changes + (b.late_change ? ' ' + b.late_change : '')),
            sliceChoice,
            el('form', { class: 'date-row', onsubmit: find, novalidate: true, 'aria-label': 'Find new flights' },
              el('div', { class: 'field' }, el('label', { for: 'change-date' }, 'New date for ' + airportLabel(s.origin) + ' to ' + airportLabel(s.destination)), dateInput),
              el('button', { type: 'submit', class: 'btn', disabled: acting }, 'Find flights')),
            searchError ? el('p', { class: 'form-error', role: 'alert' }, searchError) : null),
          shown ? el('section', { class: 'panel' }, el('h2', {}, 'Flights on ' + fmtDateLong(searched.date)),
            el('p', { class: 'panel-note' }, 'Prices are the new fare per traveler for PaleAir ' + b.name + ', including taxes and fees. The change price is shown before anything changes.'),
            shown.length ? el('div', { class: 'change-list', role: 'list' }, ...shown.map((o) => optionRow(o, s))) : el('div', { class: 'empty' }, 'No flights are on sale for this date.')) : null),
        el('aside', { class: 'price-box', 'aria-label': 'Change summary' }, ...previewBox())));
  }
  await read(true);
  live(() => (acting || done || typingIn(box) ? null : read()));
});

// ---------- Cancel trip ----------
// PaleAir's free-cancellation rule, as quoteCancel applies it.
const FREE_CANCEL = (policies) => 'Within ' + policies.free_cancellation_hours + ' hours of ticketing, canceling costs no fee: the fares of flights not yet flown are refunded and travel credit you used is restored. Bag fees and change fees are not refunded.';
const CANCEL_MODE = {
  end_hold: 'Ending the hold',
  free_24h: 'Free cancellation',
  refund: 'Refund to your card',
  travel_credit: 'Travel credit',
  no_value: 'No refund or credit',
};
route(/^\/trips\/([^/]+)\/cancel$/, async (id) => {
  await loadReference();
  const asked = safeDecode(id);
  const policies = await call('policies.get');
  const box = el('div', { class: 'page' });
  frame('trips', box);
  // previewOf: the trip as read right after the preview, which the preview reflects.
  let trip = null, last = '', acting = false, preview = null, previewOf = '', note = null, done = null;

  const begin = latestOnly();
  async function read(force = false) {
    const current = begin();
    const t = await readManagedTrip(box, asked, id, 'cancel');
    if (!current()) return;
    if (!t) { trip = null; return; }
    // Anything that changes the trip (an agent, an event, the bank) can change
    // what a cancellation returns, so a preview is dropped with it.
    if (preview && previewOf && JSON.stringify(t) !== previewOf) { preview = null; previewOf = ''; note = { error: 'This trip changed since you reviewed the cancellation. Review it again.' }; }
    trip = t;
    const json = JSON.stringify([t, preview]);
    if (!force && json === last) return;
    last = json;
    draw();
    setStatus('Updated');
  }
  async function act(fn) {
    if (acting) return;
    acting = true; note = null; draw();
    try { await fn(); } catch (e) { note = { error: e.message }; } finally { acting = false; }
    draw();
  }
  const review = () => act(async () => {
    const p = (await write('cancel.preview', { trip_id: trip.trip_id })).preview;
    const t = (await call('trips.get', { trip_id: trip.trip_id })).trip;
    preview = p; previewOf = JSON.stringify(t); trip = t;
    setStatus('Cancellation reviewed');
  }).then(() => { if (preview) revealAside(box); });
  const confirmCancel = () => act(async () => {
    try {
      done = await write('cancel.confirm', { preview_id: preview.preview_id });
      done.preview = preview;
      trip = done.trip; preview = null;
    } catch (e) {
      const made = e.requestId ? await committedOnTrip(trip.trip_id, e) : null;
      if (made) { done = { lost: true, preview, trip: made.trip, credits_issued: [] }; trip = made.trip; preview = null; return; }
      if (e.code === 'preview_consumed') {
        preview = null;
        note = { error: 'This cancellation was already confirmed (in another tab or by an agent). The trip shows it as canceled.' };
        await read(true);
        return;
      }
      if (!['preview_stale', 'not_found'].includes(e.code)) throw e;
      preview = null;
      note = { error: 'What you get back changed since you reviewed it (for example the free ' + policies.free_cancellation_hours + '-hour period ended or your bank answered). Nothing was canceled. Review it again.' };
      await read(true);
    }
  }).then(() => { if (done) revealBanner(box); });

  function previewTable(p) {
    const n = p.travelers;
    const rows = [];
    if (p.mode === 'end_hold') rows.push(row('Charged so far', money(0)), row('Charged after canceling', money(0), 'total'));
    else if (p.mode === 'free_24h') {
      rows.push(row('Refund to ' + p.payment_display, money(p.refund_cents), 'total'));
      for (const c of p.credits_restored) rows.push(row('Travel credit restored', money(c.amount_cents)));
    } else {
      rows.push(row('Unused flights, ' + n + (n === 1 ? ' traveler' : ' travelers'), money(p.value_per_traveler_cents * n)));
      if (p.fee_per_traveler_cents) rows.push(row('Cancellation fee (' + money(p.fee_per_traveler_cents) + ' × ' + n + ')', money(-p.fee_per_traveler_cents * n)));
      if (p.mode === 'refund' || p.refund_cents) rows.push(row('Refund to ' + p.payment_display, money(p.refund_cents), 'total'));
      if (p.mode === 'travel_credit' || p.travel_credit_cents) rows.push(row('Travel credit', money(p.travel_credit_cents), 'total'));
      if (p.mode === 'no_value') rows.push(row('Refund or credit', money(0), 'total'));
    }
    return el('table', { class: 'price-table' }, el('tbody', {}, ...rows));
  }
  function draw() {
    const t = trip;
    if (!t) return;
    // The preview's own mode decides the words: the bank may answer while it is open.
    const hold = done ? done.preview.mode === 'end_hold' : preview ? preview.mode === 'end_hold' : t.status === 'on_hold';
    const head = manageHead(t, hold ? 'Cancel booking' : 'Cancel trip');
    if (done) {
      const got = [];
      if (done.lost) got.push('The connection dropped before PaleAir answered, but the trip history shows it was canceled. Refunds and travel credit are listed on the trip.');
      else if (done.refund) got.push(money(done.refund.amount_cents) + ' will be refunded to ' + t.payment.display + '.');
      if (done.credits_issued.length) got.push(money(done.preview.travel_credit_cents) + ' in travel credit was issued for ' + liveTravelers(t).map((x) => x.name).join(' and ') + ' from trip ' + t.record_locator + ', valid for ' + policies.travel_credit_valid_days + ' days.');
      if (!done.lost && done.preview.credits_restored.length) got.push('The travel credit you used was restored: ' + done.preview.credits_restored.map((c) => money(c.amount_cents)).join(', ') + '.');
      if (!done.lost && done.preview.mode === 'end_hold') got.push('Nothing was charged.');
      if (!done.lost && done.preview.mode === 'no_value') got.push('This fare has no refund or credit.');
      fill(box, ...head,
        el('div', { class: 'banner ok', role: 'status' }, el('h2', {}, hold ? 'Your booking is canceled' : 'Your trip is canceled'), el('p', {}, got.join(' '))),
        el('p', {}, el('a', { class: 'btn', href: tripHref(t), 'data-link': true }, 'View trip details'), ' ',
          done.credits_issued.length ? el('a', { class: 'btn secondary', href: '/account#credits', 'data-link': true }, 'See your travel credits') : null, ' ',
          el('a', { class: 'btn secondary', href: '/', 'data-link': true }, 'Book a flight')));
      return;
    }
    if (!LIVE_STATUSES.includes(t.status)) {
      fill(box, ...head, blocked(t, t.status === 'canceled' ? 'This trip is already canceled' : 'There is nothing to cancel',
        t.status === 'canceled' ? 'Refunds and travel credit from the cancellation are listed on the trip.' : t.status === 'released' ? 'The bank did not approve this booking, so it was released. Nothing was charged.' : 'Every flight on this trip has departed.'));
      return;
    }
    const b = policies.fare_brands.find((x) => x.brand_id === t.fare_brand);
    const people = liveTravelers(t);
    fill(box, ...head,
      hold ? null : offerFirst(t, 'canceling'),
      el('div', { class: 'review-layout' },
        el('div', { class: 'review-main' },
          ...t.slices.map((s) => panel((t.trip_type === 'round_trip' ? (s.slice_index === 0 ? 'Departing: ' : 'Returning: ') : 'Flight: ') + airportLabel(s.origin) + ' to ' + airportLabel(s.destination), ...s.segments.map(segmentLine))),
          panel('Travelers', el('ul', { class: 'plain' }, ...people.map((x) => el('li', {}, el('strong', {}, x.name), x.ticket_number ? ' · Ticket ' + x.ticket_number : '')))),
          panel('Cancellation rules: PaleAir ' + (b?.name || t.fare_brand),
            el('ul', { class: 'rules' }, el('li', {}, FREE_CANCEL(policies)), b ? el('li', {}, b.cancellation) : null,
              el('li', {}, 'Canceling cancels the whole trip for every traveler on it.')))),
        el('aside', { class: 'price-box', 'aria-label': 'What you get back' },
          el('h2', {}, preview ? CANCEL_MODE[preview.mode] || 'What you get back' : 'What you get back'),
          preview ? [
            preview.mode === 'free_24h' ? el('p', { class: 'panel-note' }, 'Free until ' + fmtWhen(preview.free_cancel_until) + ' (' + cityOf(t.slices[0]?.origin) + ' time).') : null,
            previewTable(preview),
            el('p', {}, preview.summary),
            el('button', { type: 'button', class: 'btn danger wide', disabled: acting, onclick: confirmCancel }, hold ? 'Cancel booking' : 'Cancel trip'),
            el('a', { class: 'btn secondary wide', href: tripHref(t), 'data-link': true }, hold ? 'Keep my booking' : 'Keep my trip'),
          ] : [
            el('p', {}, hold ? 'Your bank is still verifying this booking. Canceling ends the hold; nothing has been charged.' : 'See exactly what you get back before anything is canceled.'),
            el('button', { type: 'button', class: 'btn wide', disabled: acting, onclick: review }, 'Review cancellation'),
            el('a', { class: 'btn secondary wide', href: tripHref(t), 'data-link': true }, 'Back to trip details'),
          ],
          note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null)));
  }
  await read(true);
  live(() => (acting || done ? null : read()));
});

// ---------- PaleAir's offers after a disruption ----------
// An offer covers one flight of the trip. Depending on why PaleAir made it, the
// traveler keeps the new time, moves to another flight at no charge, cancels the
// trip for a refund, or keeps the flight as booked. PaleAir checks eligibility,
// seats and the deadline when the answer arrives.
const OFFER_REASON = { schedule_changed: 'Schedule change', flight_canceled: 'Canceled flight', offered: 'Offer to move' };
const opFlight = (o) => { const m = /^op-(.+)-(\d{4}-\d{2}-\d{2})$/.exec(o.flight_id); return m ? { number: m[1], date: m[2] } : { number: o.flight_id, date: null }; };
// at: an ISO time in the offset the event used, shown in a city's own time.
function inCity(at, code) {
  const a = ref.byCode.get(code);
  return a?.timezone ? fmtWhen(zonedIso(Date.parse(at), a.timezone)) + ' (' + a.city + ' time)' : fmtWhen(at);
}
function offerOutcome(o, code, trip) {
  const r = o.resolution;
  if (o.status === 'expired') return 'Expired ' + inCity(o.expires_at, code) + ' without an answer.';
  if (!r) return 'Not answered.';
  // "on Mon, Feb 15 at 7:00 AM (Pine Ridge time)", before what the answer did.
  const on = ' on ' + inCity(r.at, code);
  if (r.action === 'kept_new_time') return 'Accepted' + on + ': kept the new time.';
  if (r.action === 'rebooked') return 'Accepted' + on + ': moved to ' + r.listing_id.replace(/-\d{4}-\d{2}-\d{2}$/, '') + ' on ' + fmtDateShort(r.listing_id.slice(-10)) + '.';
  if (r.action === 'refund') return 'Declined for a refund' + on + ': the trip was canceled.';
  // PaleAir closes an open offer when the trip is canceled or its flight is replaced.
  const by = trip?.history.find((h) => h.request_id && h.request_id === r.request_id)?.action;
  if (by === 'canceled') return 'Closed when the trip was canceled' + on + '.';
  if (by === 'changed') return 'Closed when the flight was changed' + on + '.';
  if (by === 'offer_accepted' || by === 'offer_refunded') return 'Closed by the answer to another offer' + on + '.';
  // Declined without a refund: what that leaves depends on why PaleAir offered.
  return 'Declined' + on + ': ' + (o.reason === 'flight_canceled' ? 'no new flight was chosen and the flight stays canceled'
    : o.reason === 'schedule_changed' ? 'the trip keeps the new time' : 'the flight was kept as booked') + '.';
}

route(/^\/trips\/([^/]+)\/offer$/, async (id) => {
  await loadReference();
  const asked = safeDecode(id);
  const policies = await call('policies.get');
  const box = el('div', { class: 'page' });
  frame('trips', box);
  let trip = null, last = '', acting = false, choice = null, note = null, done = null;
  let flights = new Map();
  // Flight numbers of offers' flights seen on this page: after a move the old
  // segment is gone from the trip, and the offer itself names only the operating flight.
  const names = new Map();

  const brand = () => policies.fare_brands.find((b) => b.brand_id === trip.fare_brand);
  const brandName = () => 'PaleAir ' + (brand()?.name || trip.fare_brand);
  const segOf = (sid) => trip.slices.flatMap((s) => s.segments).find((g) => g.segment_id === sid);
  const openOffers = () => (trip.status === 'ticketed' ? trip.offers.filter((o) => o.status === 'open') : []);
  const nameOf = (o) => { const n = segOf(o.affected_segment_ids[0])?.flight_number; if (n) names.set(o.offer_id, n); return n || names.get(o.offer_id) || opFlight(o).number; };
  const usable = (item) => !item.reason && !['canceled', 'departed', 'arrived'].includes(item.flight.status) && item.fare && item.fare.offered && item.fare.available;
  const whyNot = (item) => item.reason || (item.flight.status === 'canceled' ? 'Canceled' : ['departed', 'arrived'].includes(item.flight.status) ? 'Departed'
    : !item.fare || !item.fare.offered ? (item.fare?.not_offered_reason || brandName() + ' is not sold on this flight') : !item.fare.available ? 'Not enough seats in ' + brandName() : '');
  const offerCity = (o) => segOf(o.affected_segment_ids[0])?.origin.code || trip.slices[0]?.origin;

  // Flights an offer can move the trip to: those named in PaleAir's offer first,
  // then other nonstop flights on the same route that day and the next. The
  // affected flight itself is left out under every number it is sold under, and
  // on a connecting trip a flight that misses the connection says so.
  async function loadFlights(o) {
    const seg = segOf(o.affected_segment_ids[0]);
    if (!seg || o.affected_segment_ids.length !== 1) return [];
    const n = liveTravelers(trip).length;
    const slice = trip.slices.find((x) => x.segments.includes(seg));
    const i = slice.segments.indexOf(seg), before = slice.segments[i - 1], after = slice.segments[i + 1];
    const { min_minutes: min, max_minutes: max } = policies.connections;
    const gap = (a, b) => (Date.parse(b) - Date.parse(a)) / 60000;
    const connection = (f) => {
      if (after) { const g = gap(f.arrives_at, after.departs_at); if (g < min || g > max) return (g < min ? 'Arrives too late' : 'Arrives too early') + ' for your connection to ' + after.flight_number; }
      if (before) { const g = gap(before.arrives_at, f.departs_at); if (g < min || g > max) return (g < min ? 'Leaves too soon after' : 'Leaves too long after') + ' your flight ' + before.flight_number + ' arrives'; }
      return null;
    };
    const found = new Map();
    const add = (flight, fares, suggested) => {
      if (sameOperating(flight, seg) || found.has(flight.listing_id)) return;
      if (flight.origin.code !== seg.origin.code || flight.destination.code !== seg.destination.code) return;
      found.set(flight.listing_id, { flight, fare: fares.find((f) => f.fare_brand === trip.fare_brand), suggested, reason: connection(flight) });
    };
    for (const listing of o.alternatives) {
      try {
        const r = await call('fares.get', { listing_id: listing, trip_type: trip.trip_type, travelers: n });
        add({ ...r.flight, aircraft: undefined }, r.fares, true);
      } catch (e) { if (!(e instanceof ToolError)) throw e; }
    }
    if (!o.listed_only) {
      const day = opFlight(o).date || dayOf(seg.departs_at);
      for (const d of [day, addDays(day, 1)]) {
        const r = await call('flights.search', { origin: seg.origin.code, destination: seg.destination.code, depart_date: d, travelers: n, max_connections: 0 });
        for (const x of r.outbound.options) if (x.flights.length === 1) add(x.flights[0], x.fares, false);
      }
    }
    return [...found.values()].sort((a, b) => (b.suggested - a.suggested) || a.flight.departs_at.localeCompare(b.flight.departs_at));
  }
  const begin = latestOnly();
  async function read(force = false) {
    const current = begin();
    const t = await readManagedTrip(box, asked, id, 'offer');
    if (!current()) return;
    if (!t) { trip = null; return; }
    trip = t;
    const next = new Map();
    for (const o of openOffers()) next.set(o.offer_id, await loadFlights(o));
    if (!current()) return;
    flights = next;
    // An answer chosen earlier is dropped when the offer closed or the flight
    // filled up, unless it was already sent and its answer was lost: sending it
    // again replays PaleAir's first answer.
    if (choice && !choice.sent) {
      const o = trip.offers.find((x) => x.offer_id === choice.offer_id);
      if (!o || o.status !== 'open' || trip.status !== 'ticketed') {
        choice = null;
        note = { error: o?.status === 'expired' ? 'This offer expired ' + fmtWhen(o.expires_at) + '. Nothing was changed.' : 'This offer was answered or the trip changed while you were deciding. Nothing was changed here.' };
      } else if (choice.kind === 'move') {
        const item = (flights.get(o.offer_id) || []).find((x) => x.flight.listing_id === choice.listing_id);
        if (!item || !usable(item)) {
          note = { error: choice.flight.flight_number + ' can no longer be booked with this offer (' + (item ? whyNot(item).toLowerCase() : 'it is no longer on sale') + '). Choose another option.' };
          choice = null;
        } else {
          // The chosen flight's times as PaleAir has them now (it may be delayed).
          if (item.flight.departs_at !== choice.flight.departs_at) note = { info: choice.flight.flight_number + ' now departs ' + fmtWhen(item.flight.departs_at) + '.' };
          choice.flight = item.flight;
        }
      }
    }
    const json = JSON.stringify([t, [...flights], choice, note]);
    if (!force && json === last) return;
    last = json;
    draw();
    setStatus('Updated');
  }
  async function act(fn) {
    if (acting) return;
    acting = true; draw();
    try { await fn(); } catch (e) { note = { error: e.message }; } finally { acting = false; }
    // The page is redrawn even when the re-read fails, so buttons come back.
    await read(true).catch((e) => { setStatus(e.message, true); draw(); });
  }
  const pick = (c) => { choice = c; note = null; draw(); revealAside(box); };
  const confirm = () => act(async () => {
    const c = choice, o = trip.offers.find((x) => x.offer_id === c.offer_id);
    const before = trip;
    try {
      const r = c.kind === 'decline' || c.kind === 'refund'
        ? await write('offers.decline', { offer_id: c.offer_id, refund: c.kind === 'refund' })
        : await write('offers.accept', c.kind === 'move' ? { offer_id: c.offer_id, listing_id: c.listing_id } : { offer_id: c.offer_id });
      done = { ...r, choice: c, before };
      choice = null; note = null;
    } catch (e) {
      // A lost answer: the trip history shows whether PaleAir took it.
      const made = e.requestId ? await committedOnTrip(trip.trip_id, e) : null;
      if (made) { done = { choice: c, before, lost: true }; trip = made.trip; choice = null; note = null; return; }
      if (!(e instanceof ToolError)) { choice.sent = true; throw e; }
      choice = null;
      note = { error: e.code === 'offer_expired' ? 'This offer expired ' + fmtWhen(o.expires_at) + '. Nothing was changed.'
        : e.code === 'not_eligible' ? e.message + ' Nothing was changed. Choose another option.'
        : e.message + ' Nothing was changed.' };
    }
  }).then(() => { if (done) revealBanner(box); });

  function flightRow(o, item) {
    const f = item.flight, ok = usable(item);
    const picked = choice?.offer_id === o.offer_id && choice.listing_id === f.listing_id;
    const when = fmtDateShort(dayOf(f.departs_at)) + ' departing ' + fmtTime(f.departs_at);
    return el('div', { class: 'change-option', role: 'listitem' },
      el('div', { class: 'offer-flight' },
        el('div', { class: 'segment-head' }, el('strong', {}, f.flight_number), el('span', {}, fmtDateShort(dayOf(f.departs_at))), item.suggested ? el('span', { class: 'badge' }, 'Named in PaleAir\'s offer') : null),
        el('div', {}, fmtTime(f.departs_at) + ' → ' + fmtTime(f.arrives_at) + ' · ' + fmtDuration(f.duration_minutes) + ' · Nonstop'),
        f.codeshare ? el('small', {}, 'Operated by ' + f.operating_carrier.name) : null),
      el('button', { type: 'button', class: 'fare-cell', disabled: !ok || acting, 'aria-pressed': picked ? 'true' : 'false',
        'aria-label': ok ? 'No charge, move to this flight: ' + f.flight_number + ' on ' + when : whyNot(item) + ': ' + f.flight_number + ' on ' + when,
        onclick: ok ? () => pick({ offer_id: o.offer_id, kind: 'move', listing_id: f.listing_id, flight: f }) : null },
      ok ? [el('span', { class: 'price' }, 'No charge'), el('span', {}, 'Move to this flight'), item.fare.seats_left <= 5 ? el('span', { class: 'left' }, item.fare.seats_left + (item.fare.seats_left === 1 ? ' seat' : ' seats') + ' left') : null]
        : [el('span', {}, whyNot(item))]));
  }
  function choiceButton(o, kind, title, text, label, outcome) {
    const picked = choice?.offer_id === o.offer_id && choice.kind === kind;
    return el('div', { class: 'change-option', role: 'listitem' },
      el('div', { class: 'offer-flight' }, el('strong', {}, title), el('div', { class: 'panel-note' }, text)),
      el('button', { type: 'button', class: 'fare-cell', disabled: acting, 'aria-pressed': picked ? 'true' : 'false', 'aria-label': outcome + ', choose this: ' + label, onclick: () => pick({ offer_id: o.offer_id, kind }) },
        el('span', { class: 'price' }, outcome), el('span', {}, 'Choose this')));
  }
  function offerPanel(o) {
    const seg = segOf(o.affected_segment_ids[0]);
    const name = nameOf(o);
    const route = seg ? ' ' + seg.origin.code + ' → ' + seg.destination.code : '';
    const head = o.reason === 'schedule_changed' ? 'PaleAir changed the time of ' + name
      : o.reason === 'flight_canceled' ? 'PaleAir canceled ' + name : 'PaleAir offers to move you off ' + name;
    const what = !seg ? ''
      : o.reason === 'schedule_changed' ? name + route + ' now departs ' + fmtWhen(seg.departs_at) + (seg.booked_departs_at && seg.booked_departs_at !== seg.departs_at ? ' instead of ' + (dayOf(seg.booked_departs_at) === dayOf(seg.departs_at) ? fmtTime(seg.booked_departs_at) : fmtWhen(seg.booked_departs_at)) : '') + '.'
      : o.reason === 'flight_canceled' ? name + route + ' on ' + fmtWhen(seg.departs_at) + ' is canceled.'
      : 'PaleAir would like to move you from ' + name + route + ', ' + fmtWhen(seg.departs_at) + ', to another flight at no charge.';
    const list = flights.get(o.offer_id) || [];
    return el('section', { class: 'panel', 'aria-label': head },
      el('h2', {}, head),
      what ? el('p', {}, what) : null,
      el('p', { class: 'panel-note' }, 'Respond by ' + inCity(o.expires_at, offerCity(o)) + '. Every option here is free of charge.'),
      el('div', { class: 'change-list', role: 'list', 'aria-label': 'Your options for ' + name },
        o.reason === 'schedule_changed' ? choiceButton(o, 'keep', 'Keep the new time', seg ? 'Stay on ' + name + ', departing ' + fmtWhen(seg.departs_at) + '.' : 'Stay on ' + name + '.', 'Keep the new time', 'No charge') : null,
        o.reason === 'offered' ? choiceButton(o, 'decline', 'Keep my flight', 'Decline the offer and keep ' + name + ' as booked.', 'Keep my flight', 'No change') : null,
        o.refund_allowed ? choiceButton(o, 'refund', 'Cancel the trip for a refund', 'The unused flights are refunded to ' + trip.payment.display + '; any travel credit you used comes back as travel credit. The trip is canceled for every traveler.', 'Cancel the trip for a refund', 'Refund') : null),
      el('h3', {}, 'Move to another flight'),
      o.affected_segment_ids.length !== 1 ? el('p', { class: 'panel-note' }, 'This offer covers more than one flight; call PaleAir to choose new flights.')
        : list.length ? el('div', { class: 'change-list', role: 'list', 'aria-label': 'Flights you can move to' }, ...list.map((item) => flightRow(o, item)))
        : el('div', { class: 'empty' }, 'No other nonstop flight on this route is on sale on ' + fmtDateShort(opFlight(o).date || dayOf(seg.departs_at)) + ' or the next day.'));
  }
  function choiceBox() {
    if (!choice) {
      return [el('h2', {}, 'Your answer'), el('p', {}, 'Choose an option to see it here before anything changes.'),
        note?.error ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
    }
    const o = trip.offers.find((x) => x.offer_id === choice.offer_id);
    const seg = segOf(o.affected_segment_ids[0]);
    const name = nameOf(o);
    const people = liveTravelers(trip);
    const who = el('p', { class: 'panel-note' }, 'For ' + people.map((x) => x.name).join(', ') + '.');
    const keep = el('button', { type: 'button', class: 'btn secondary wide', disabled: acting, onclick: () => { choice = null; draw(); } }, 'Choose something else');
    // Moving cancels check-in on the flight left behind.
    const checkedIn = seg ? people.filter((x) => x.coupons.some((c) => c.segment_id === seg.segment_id && c.checked_in)).map((x) => x.name) : [];
    const info = note?.info ? el('p', { class: 'panel-note', role: 'status' }, note.info) : null;
    if (choice.kind === 'move') {
      const f = choice.flight;
      return [el('h2', {}, 'Move to ' + f.flight_number),
        el('table', { class: 'price-table' }, el('tbody', {},
          seg ? row('Leaving ' + name, fmtDateShort(dayOf(seg.departs_at)) + ', ' + fmtTime(seg.departs_at)) : null,
          row('New ' + f.flight_number, fmtDateShort(dayOf(f.departs_at)) + ', ' + fmtTime(f.departs_at) + ' → ' + fmtTime(f.arrives_at)),
          row('Charge', money(0), 'total'))),
        who,
        info,
        el('p', { class: 'panel-note' }, 'Seats chosen on ' + name + ' do not carry over; choose seats again after the move.'),
        checkedIn.length ? el('p', { class: 'panel-note' }, listOf(checkedIn) + (checkedIn.length === 1 ? ' is' : ' are') + ' checked in on ' + name + '. Check-in and boarding passes for it are canceled; check in again for ' + f.flight_number + '.') : null,
        el('button', { type: 'button', class: 'btn wide', disabled: acting, onclick: confirm }, 'Move to ' + f.flight_number), keep,
        note?.error ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
    }
    if (choice.kind === 'keep') {
      return [el('h2', {}, 'Keep the new time'),
        el('table', { class: 'price-table' }, el('tbody', {}, seg ? row(name, fmtDateShort(dayOf(seg.departs_at)) + ', ' + fmtTime(seg.departs_at) + ' → ' + fmtTime(seg.arrives_at)) : null, row('Charge', money(0), 'total'))),
        who, el('button', { type: 'button', class: 'btn wide', disabled: acting, onclick: confirm }, 'Accept the new time'), keep,
        note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
    }
    if (choice.kind === 'refund') {
      return [el('h2', {}, 'Cancel the trip for a refund'),
        el('p', {}, 'Trip ' + trip.record_locator + ' is canceled for every traveler. The unused flights are refunded to ' + trip.payment.display + '; any travel credit you used comes back as travel credit. No cancellation fee applies.'),
        who, el('button', { type: 'button', class: 'btn danger wide', disabled: acting, onclick: confirm }, 'Cancel trip and refund'), keep,
        note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
    }
    return [el('h2', {}, 'Keep my flight'), el('p', {}, 'You decline PaleAir\'s offer and keep ' + name + (seg ? ', ' + fmtWhen(seg.departs_at) : '') + ', as booked.'),
      who, el('button', { type: 'button', class: 'btn wide', disabled: acting, onclick: confirm }, 'Decline the offer'), keep,
      note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null];
  }
  function earlier(list) {
    return list.length ? panel('Earlier offers', el('ul', { class: 'plain' }, ...list.map((o) => el('li', {},
      el('strong', {}, nameOf(o) + (opFlight(o).date ? ', ' + fmtDateShort(opFlight(o).date) : '')), ' · ' + (OFFER_REASON[o.reason] || o.reason) + ' · ' + offerOutcome(o, offerCity(o), trip))))) : null;
  }
  function draw() {
    const t = trip;
    if (!t) return;
    const head = manageHead(t, 'PaleAir\'s offer');
    if (done) {
      const c = done.choice;
      const name = c.flight ? c.flight.flight_number : '';
      const credits = t.credits_issued.filter((x) => !done.before.credits_issued.includes(x));
      const text = done.lost ? ['The connection dropped before PaleAir answered, but the trip history shows your answer was taken. The trip below shows the result.']
        : c.kind === 'move' ? ['Your trip now uses ' + name + ', ' + fmtWhen(c.flight.departs_at) + '. Nothing was charged.', 'Seats on the new flight are not chosen yet.']
        : c.kind === 'keep' ? ['You kept the new time. Nothing was charged.']
        : c.kind === 'refund' ? [done.refund ? money(done.refund.amount_cents) + ' will be refunded to ' + t.payment.display + '.' : 'Nothing was left to refund to your card.',
          credits.length ? 'Travel credit you used was returned as new travel credit.' : null]
        : ['You declined the offer. Your flight is unchanged.'];
      fill(box, ...head,
        el('div', { class: 'banner ok', role: 'status' }, el('h2', {}, c.kind === 'move' ? 'You are on ' + name : c.kind === 'keep' ? 'You kept the new time' : c.kind === 'refund' ? 'Your trip is canceled' : 'You kept your flight'),
          el('p', {}, text.filter(Boolean).join(' '))),
        el('div', { class: 'review-layout' },
          el('div', { class: 'review-main' }, ...t.slices.map((s) => panel((t.trip_type === 'round_trip' ? (s.slice_index === 0 ? 'Departing: ' : 'Returning: ') : 'Flight: ') + airportLabel(s.origin) + ' to ' + airportLabel(s.destination), ...s.segments.map(segmentLine)))),
          el('aside', { class: 'price-box', 'aria-label': 'Next steps' }, el('h2', {}, 'Next steps'),
            c.kind === 'move' && seatsAllowed(t, policies.fare_brands) ? el('a', { class: 'btn wide', href: tripHref(t, 'seats'), 'data-link': true }, 'Choose seats') : null,
            openOffers().length ? el('a', { class: 'btn wide', href: tripHref(t, 'offer'), 'data-link': true }, 'Answer the other offer') : null,
            credits.length ? el('a', { class: 'btn secondary wide', href: '/account#credits', 'data-link': true }, 'See your travel credits') : null,
            el('a', { class: 'btn secondary wide', href: tripHref(t), 'data-link': true }, 'View trip details'))));
      return;
    }
    if (!t.offers.length) {
      fill(box, ...head, blocked(t, 'There is no offer for this trip', 'PaleAir makes an offer here when it changes or cancels one of your flights, or asks to move you to another flight.'));
      return;
    }
    const open = openOffers();
    const closed = t.offers.filter((o) => !open.includes(o));
    if (!open.length && !choice?.sent) {
      fill(box, ...head,
        blocked(t, 'No offer is waiting for an answer', t.status !== 'ticketed' && t.offers.some((o) => o.status === 'open') ? 'This trip is ' + t.status_label.split(' ')[0].toLowerCase() + ', so its offers can no longer be answered.' : 'Every offer on this trip was answered or has expired.'),
        earlier(closed),
        note ? el('p', { class: 'form-error', role: 'alert' }, note.error) : null);
      return;
    }
    fill(box, ...head,
      el('div', { class: 'review-layout' },
        el('div', { class: 'review-main' }, ...open.map(offerPanel), earlier(closed)),
        el('aside', { class: 'price-box', 'aria-label': 'Your answer' }, ...choiceBox())));
  }
  await read(true);
  live(() => (acting || done ? null : read()));
});

// ---------- Check-in and boarding passes ----------
// PaleAir opens check-in a set number of hours before each departure and closes
// it shortly before; the page shows that window and PaleAir enforces it.
route(/^\/trips\/([^/]+)\/checkin$/, async (id) => {
  await loadReference();
  const asked = safeDecode(id);
  const policies = await call('policies.get');
  const box = el('div', { class: 'page' });
  frame('trips', box);
  const opensBefore = policies.checkin.opens_hours_before, closesBefore = policies.checkin.closes_minutes_before;
  let trip = null, last = '', acting = false;
  const skipped = new Map(), notes = new Map();

  const couponOf = (x, g) => x.coupons.find((c) => c.segment_id === g.segment_id);
  const checkedIn = (x, s) => s.segments.every((g) => couponOf(x, g)?.checked_in);
  // Window times are shown at the departure airport, in its time zone.
  const before = (g, minutes) => { const tz = ref.byCode.get(g.origin.code)?.timezone; return tz ? zonedIso(Date.parse(g.departs_at) - minutes * 60000, tz) : shiftIso(g.departs_at, -minutes); };
  const windowOf = (s) => ({ opens: before(s.segments[0], opensBefore * 60), closes: before(s.segments[0], closesBefore) });
  const note = (key) => { const n = notes.get(key); return n ? el('p', { class: n.error ? 'form-error' : 'ok-note', role: n.error ? 'alert' : 'status' }, n.error || n.text) : null; };

  const begin = latestOnly();
  async function read(force = false) {
    const current = begin();
    const t = await readManagedTrip(box, asked, id, 'checkin');
    if (!current()) return;
    if (!t) { trip = null; return; }
    trip = t;
    const json = JSON.stringify(t);
    if (!force && json === last) return;
    last = json;
    draw();
    setStatus('Updated');
  }
  async function act(key, fn) {
    if (acting) return;
    acting = true; notes.delete(key); draw();
    try { notes.set(key, await fn()); } catch (e) { notes.set(key, { error: e.message }); } finally { acting = false; }
    const n = notes.get(key);
    // The page is re-read first, so the result is announced with the page it
    // describes; it is redrawn even when the re-read fails, so buttons come back.
    const ok = await read(true).then(() => true, (e) => { setStatus(e.message, true); draw(); return false; });
    if (n && ok) setStatus(n.error || n.text, false);
  }
  const checkIn = (s) => {
    const waiting = liveTravelers(trip).filter((x) => !checkedIn(x, s));
    const chosen = waiting.filter((x) => !skipped.get(s.slice_index)?.has(x.traveler_id));
    if (!chosen.length) { notes.set('slice:' + s.slice_index, { error: 'Choose at least one traveler to check in.' }); draw(); return; }
    act('slice:' + s.slice_index, async () => {
      const had = new Map(chosen.map((x) => [x.traveler_id, s.segments.map((g) => couponOf(x, g)?.seat || null)]));
      let r;
      try { r = await write('checkin.complete', { trip_id: trip.trip_id, slice_index: s.slice_index, traveler_ids: chosen.map((x) => x.traveler_id) }); } catch (e) {
        if (e instanceof ToolError) {
          if (e.code !== 'outside_checkin_window') throw e;
          // A delay can move the window after the page drew it, so the message
          // gives the window of the flight as PaleAir has it now.
          let sNow = null;
          try { sNow = (await call('trips.get', { trip_id: trip.trip_id })).trip.slices.find((x) => x.slice_index === s.slice_index); } catch { /* said without times below */ }
          const closed = 'Check-in for ' + s.segments[0].flight_number + ' is not open right now.';
          if (!sNow) throw new Error(closed);
          const w = windowOf(sNow);
          throw new Error(closed + ' It is open from ' + fmtWhen(w.opens) + ' until ' + fmtWhen(w.closes) + '.');
        }
        // The answer was lost on the way. If PaleAir shows the travelers checked
        // in, the check-in happened; otherwise the message asks to try again.
        let now;
        try { now = (await call('trips.get', { trip_id: trip.trip_id })).trip; } catch { throw e; }
        const sNow = now.slices.find((x) => x.slice_index === s.slice_index);
        const after = chosen.map((c) => now.travelers.find((x) => x.traveler_id === c.traveler_id));
        if (!sNow || !after.every((x) => x && checkedIn(x, sNow))) throw e;
        r = { checked_in: after.map((x) => ({ traveler_id: x.traveler_id, seats: Object.fromEntries(sNow.segments.map((g) => [g.segment_id, couponOf(x, g)?.seat || null])) })) };
      }
      skipped.delete(s.slice_index);
      const lines = r.checked_in.map((c) => {
        const x = trip.travelers.find((p) => p.traveler_id === c.traveler_id);
        const seats = s.segments.map((g) => c.seats[g.segment_id]).filter(Boolean);
        const given = s.segments.some((g, i) => !had.get(c.traveler_id)?.[i] && c.seats[g.segment_id]);
        return (x?.name || c.traveler_id) + (seats.length ? ' (seat ' + seats.join(', ') + (given ? ', assigned at check-in' : '') + ')' : '');
      });
      return { text: 'Checked in: ' + lines.join(', ') + '. Your boarding passes are ready.' };
    });
  };
  const pass = (x, g) => act('pass:' + x.traveler_id + ':' + g.segment_id, async () => {
    const out = await call('boardingpass.get', { trip_id: trip.trip_id, traveler_id: x.traveler_id, segment_id: g.segment_id });
    saveFile(out.file);
    return { text: 'Boarding pass for ' + out.boarding_pass.name + ' on ' + out.boarding_pass.flight_number + ' saved.' };
  });

  function slicePanel(t, s) {
    const first = s.segments[0];
    const canceled = s.segments.find((g) => g.flight_status === 'canceled');
    const departed = ['departed', 'arrived'].includes(first.flight_status);
    const people = liveTravelers(t);
    const waiting = people.filter((x) => !checkedIn(x, s));
    const can = !canceled && !departed && waiting.length > 0;
    const w = windowOf(s);
    const offer = t.offers.find((o) => o.status === 'open');
    const skip = skipped.get(s.slice_index) || new Set();
    const title = (t.trip_type === 'round_trip' ? (s.slice_index === 0 ? 'Departing: ' : 'Returning: ') : 'Flight: ') + airportLabel(s.origin) + ' to ' + airportLabel(s.destination);
    const passes = people.filter((x) => s.segments.some((g) => couponOf(x, g)?.checked_in));
    return panel(title, ...s.segments.map(segmentLine),
      canceled ? el('div', { class: 'banner warn', role: 'status' }, el('p', {}, 'Flight ' + canceled.flight_number + ' is canceled, so this part of the trip cannot be checked in. ',
        offer ? el('a', { href: tripHref(t, 'offer'), 'data-link': true }, 'Review PaleAir\'s offer') : el('a', { href: tripHref(t), 'data-link': true }, 'See your trip details'))) : null,
      !canceled && departed ? el('p', { class: 'panel-note' }, 'Check-in is closed: flight ' + first.flight_number + ' has departed.') : null,
      !canceled && !departed ? el('p', { class: 'panel-note' }, 'Check-in is open from ' + fmtWhen(w.opens) + ' until ' + fmtWhen(w.closes) + ' (' + first.origin.city + ' time).') : null,
      el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Traveler'), ...s.segments.map((g) => el('th', { scope: 'col' }, 'Seat on ' + g.flight_number)), el('th', { scope: 'col' }, 'Check-in'))),
        el('tbody', {}, ...people.map((x) => el('tr', {}, el('td', {}, x.name), ...s.segments.map((g) => el('td', {}, couponOf(x, g)?.seat || 'Not chosen')),
          el('td', {}, checkedIn(x, s) ? 'Checked in' : can ? el('label', {}, el('input', { type: 'checkbox', checked: !skip.has(x.traveler_id), disabled: acting,
            onchange: (e) => { if (!skipped.has(s.slice_index)) skipped.set(s.slice_index, new Set()); if (e.target.checked) skipped.get(s.slice_index).delete(x.traveler_id); else skipped.get(s.slice_index).add(x.traveler_id); notes.delete('slice:' + s.slice_index); draw(); } }), ' Check in ' + x.name) : 'Not checked in'))))),
      can ? (() => {
        const k = waiting.filter((x) => !skip.has(x.traveler_id)).length;
        return el('p', {}, el('button', { type: 'button', class: 'btn', disabled: acting, onclick: () => checkIn(s) }, k ? 'Check in ' + k + (k === 1 ? ' traveler' : ' travelers') : 'Check in'));
      })() : null,
      !canceled && !departed && !waiting.length ? el('p', { class: 'ok-note' }, 'Everyone on this trip is checked in for ' + s.segments.map((g) => g.flight_number).join(' and ') + '.') : null,
      note('slice:' + s.slice_index),
      passes.length ? el('div', { class: 'inline-edit' }, el('strong', {}, 'Boarding passes'),
        el('ul', { class: 'plain' }, ...passes.flatMap((x) => s.segments.filter((g) => couponOf(x, g)?.checked_in).map((g) => el('li', {},
          el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => pass(x, g) }, 'Boarding pass: ' + x.name + ', ' + g.flight_number + ' (PDF)'),
          note('pass:' + x.traveler_id + ':' + g.segment_id)))))) : null);
  }
  function draw() {
    const t = trip;
    if (!t) return;
    const head = manageHead(t, 'Check in');
    if (t.status !== 'ticketed') {
      fill(box, ...head, t.status === 'on_hold' ? blocked(t, 'Check-in opens after ticketing', 'Your bank is still verifying this booking. You can check in once it approves and your tickets are issued.')
        : t.status === 'released' ? blocked(t, 'There is nothing to check in', 'The bank did not approve this booking, so it was released. Nothing was charged.')
        : t.status === 'canceled' ? blocked(t, 'This trip is canceled', 'There is nothing to check in.')
        : blocked(t, 'Check-in is closed', 'Every flight on this trip has departed.'));
      return;
    }
    const needSeats = seatsAllowed(t, policies.fare_brands) && liveTravelers(t).some((x) => t.slices.some((s) => s.segments.some((g) => segOpen(g) && !couponOf(x, g)?.seat)));
    fill(box, ...head,
      el('div', { class: 'review-layout' },
        el('div', { class: 'review-main' }, ...t.slices.map((s) => slicePanel(t, s))),
        el('aside', { class: 'price-box', 'aria-label': 'About check-in' }, el('h2', {}, 'About check-in'),
          el('ul', { class: 'rules' },
            el('li', {}, 'Check-in opens ' + opensBefore + ' hours and closes ' + closesBefore + ' minutes before each departure, at the departure airport\'s local time.'),
            el('li', {}, 'Each part of a trip is checked in separately; a connection is checked in with its first flight.'),
            el('li', {}, 'Travelers without a seat are given one at check-in.')),
          needSeats ? el('a', { class: 'btn secondary wide', href: tripHref(t, 'seats'), 'data-link': true }, 'Choose seats first') : null,
          el('a', { class: 'btn secondary wide', href: tripHref(t), 'data-link': true }, 'Back to trip details'))));
  }
  await read(true);
  live(() => (acting ? null : read()));
});

// ---------- Flight status ----------
// Looked up by flight number and date, as on united.com. The page also lists
// the flights on the account's upcoming trips so they can be opened directly.
const FLIGHT_NUMBER = /^[A-Z0-9]{2}\d{1,4}$/;
const late = (minutes) => (minutes < 60 ? minutes + ' min' : fmtDuration(minutes));
const normFlight = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
function statusLabel(r) {
  const f = r.flight;
  if (f.status === 'canceled') return { text: 'Canceled', tone: 'bad' };
  if (f.status === 'arrived') return { text: 'Arrived', tone: 'ok' };
  if (f.status === 'departed') return { text: 'Departed', tone: 'muted' };
  if (f.status === 'delayed') return { text: 'Delayed ' + late(r.delay_minutes), tone: 'warn' };
  if (f.departs_at !== r.scheduled_departs_at) return { text: 'New time', tone: 'warn' };
  return { text: 'On time', tone: 'ok' };
}

route(/^\/status$/, async () => {
  await loadReference();
  const w = ref.window;
  const box = el('div', { class: 'page' });
  frame('status', box);
  const q = new URLSearchParams(location.search);
  const askedFlight = normFlight(q.get('flight')), askedDate = q.get('date') || '';
  const number = el('input', { id: 'status-flight', name: 'flight', value: askedFlight, maxlength: 8, autocomplete: 'off', placeholder: 'PA214', 'aria-describedby': 'status-flight-hint' });
  const date = el('input', { type: 'date', id: 'status-date-input', name: 'date', value: realDate(askedDate) ? askedDate : w.first_date, min: w.first_date, max: w.last_date });
  let result = null, error = '', formError = '', mine = [], last = '';
  const begin = latestOnly();

  const submit = (e) => {
    e.preventDefault();
    const f = normFlight(number.value);
    if (!FLIGHT_NUMBER.test(f)) { formError = 'Enter a flight number like PA214: two letters or digits, then up to four digits.'; draw(); return; }
    if (!date.value) { formError = 'Choose a date.'; draw(); return; }
    if (!date.checkValidity()) { formError = 'Choose a date from ' + fmtDateShort(w.first_date) + ' to ' + fmtDateShort(w.last_date) + '.'; draw(); return; }
    go('/status?' + new URLSearchParams({ flight: f, date: date.value }));
  };
  async function read(force = false) {
    const current = begin();
    let r = null, err = '';
    if (q.has('flight') || q.has('date')) {
      if (!FLIGHT_NUMBER.test(askedFlight)) err = 'This address does not name a flight number like PA214.';
      else if (!realDate(askedDate)) err = 'This address does not name a date.';
      else {
        try { r = await call('status.get', { listing_id: askedFlight + '-' + askedDate }); } catch (e) {
          if (!(e instanceof ToolError)) throw e;
          err = e.code === 'not_found' || e.code === 'invalid_arguments'
            ? 'PaleAir has no flight ' + askedFlight + ' on ' + fmtDateLong(askedDate) + '. Check the flight number and date.'
            : e.message;
        }
      }
    }
    const trips = (await call('trips.list', { include_past: false })).trips;
    if (!current()) return;
    result = r; error = err;
    mine = trips.filter((t) => LIVE_STATUSES.includes(t.status)).flatMap((t) => t.slices.flatMap((s) => s.segments.map((g) => ({ t, g }))))
      .sort((a, b) => Date.parse(a.g.departs_at) - Date.parse(b.g.departs_at));
    const json = JSON.stringify([r, err, mine.map((m) => [m.t.trip_id, m.g])]);
    if (!force && json === last) return;
    last = json;
    draw();
    setStatus('Updated');
  }
  function timeCell(now, planned) {
    const sameDay = dayOf(now) === dayOf(planned);
    if (now === planned) return el('td', {}, fmtTime(now), el('div', { class: 'panel-note' }, fmtDateShort(dayOf(now))));
    return el('td', {}, el('strong', {}, fmtTime(now)), sameDay ? null : ' ' + fmtDateShort(dayOf(now)), el('div', { class: 'panel-note' }, 'Scheduled ' + fmtTime(planned) + (sameDay ? '' : ', ' + fmtDateShort(dayOf(planned)))));
  }
  function resultCard(r) {
    const f = r.flight, s = statusLabel(r);
    return el('section', { class: 'panel status-card', 'aria-label': 'Status of ' + f.flight_number },
      el('div', { class: 'trip-head' }, el('h2', {}, f.flight_number + ': ' + f.origin.city + ' to ' + f.destination.city), el('span', { class: 'badge ' + s.tone }, s.text)),
      el('p', { class: 'panel-note' }, fmtDateLong(f.listing_id.slice(-10)) + (f.codeshare ? ' · Operated by ' + f.operating_carrier.name + ', sold by ' + f.marketing_carrier.name : ' · Operated by ' + f.operating_carrier.name)),
      el('table', { class: 'status-table' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, ''), el('th', { scope: 'col' }, f.origin.name + ' (' + f.origin.code + ')'), el('th', { scope: 'col' }, f.destination.name + ' (' + f.destination.code + ')'))),
        el('tbody', {},
          el('tr', {}, el('th', { scope: 'row' }, f.status === 'canceled' ? 'Was to depart / arrive' : 'Departs / arrives'), timeCell(f.departs_at, r.scheduled_departs_at), timeCell(f.arrives_at, r.scheduled_arrives_at)),
          el('tr', {}, el('th', { scope: 'row' }, 'Gate'), el('td', {}, f.status === 'canceled' ? '—' : r.gate || 'Not assigned yet'), el('td', {}, '')))),
      f.status === 'canceled' ? el('p', {}, 'If you are booked on this flight, your trip shows what you can do: an offer from PaleAir if there is one, or a change or refund. ', el('a', { href: '/trips', 'data-link': true }, 'Go to my trips')) : null,
      el('p', { class: 'panel-note' }, 'Times are local at each airport.' + (f.status === 'delayed' ? ' The flight is ' + late(r.delay_minutes) + ' late.' : '')));
  }
  function draw() {
    const statusQ = (m) => '/status?' + new URLSearchParams({ flight: m.g.flight_number, date: m.g.listing_id.slice(-10) });
    fill(box,
      el('h1', {}, 'Flight status'),
      el('div', { class: 'review-layout' },
        el('div', { class: 'review-main' },
          el('form', { class: 'panel date-row', onsubmit: submit, novalidate: true, 'aria-label': 'Find a flight' },
            el('div', { class: 'field' }, el('label', { for: 'status-flight' }, 'Flight number'), number),
            el('div', { class: 'field' }, el('label', { for: 'status-date-input' }, 'Date'), date),
            el('button', { type: 'submit', class: 'btn' }, 'Check status'),
            el('p', { id: 'status-flight-hint', class: 'panel-note row-note' }, 'For example PA214. Flights are listed from ' + fmtDateShort(w.first_date) + ' to ' + fmtDateShort(w.last_date) + '.'),
            formError ? el('p', { class: 'form-error', role: 'alert' }, formError) : null),
          error ? el('p', { class: 'page-error', role: 'alert' }, error) : null,
          result ? resultCard(result) : null),
        el('aside', { class: 'price-box', 'aria-label': 'Your flights' }, el('h2', {}, 'Your flights'),
          mine.length ? el('ul', { class: 'plain status-links' }, ...mine.map((m) => el('li', {},
            el('a', { href: statusQ(m), 'data-link': true }, m.g.flight_number + ' ' + m.g.origin.code + ' → ' + m.g.destination.code),
            el('span', { class: 'panel-note' }, ' ' + fmtDateShort(dayOf(m.g.departs_at)) + ', ' + fmtTime(m.g.departs_at) + ' · ' + m.t.record_locator))))
            : el('p', { class: 'panel-note' }, 'No upcoming trips.'),
          el('a', { class: 'btn secondary wide', href: '/trips', 'data-link': true }, 'Go to my trips'))));
  }
  await read(true);
  live(() => (typingIn(box) ? null : read()));
});

// ---------- Account ----------
// Saved travelers, payment labels, travel credits and the notice settings of
// upcoming trips. Sections are linked as /account#travelers, #payment,
// #credits and #notices.
const CREDIT_TONE = { usable: 'ok', used: 'muted', expired: 'bad' };
route(/^\/account$/, async () => {
  await loadReference();
  const box = el('div', { class: 'page account-page' });
  frame('account', box);
  let acct = null, last = '', acting = false, scrolled = false;
  // Notice settings need each upcoming trip in full. They are read again only
  // when PaleAir's version or the list of upcoming trips changes, except after
  // this page's own write when that write is the only change since the last
  // read (PaleAir's revision moved by exactly one): then the copy is updated.
  let details = { version: null, ids: '', trips: [] };
  const sameVersion = (a, b) => !!a && !!b && a.epoch === b.epoch && a.revision === b.revision;
  const ownWrite = (r, patch = (t) => t) => {
    const v = details.version;
    if (v && r.version && r.version.epoch === v.epoch && r.version.revision === v.revision + 1) details = { ...details, version: r.version, trips: details.trips.map(patch) };
    return r;
  };
  // editBase: the saved traveler as it was when the form opened; stale: it has
  // changed since (an agent, another tab). lockedDraft: an add whose answer was
  // lost, kept as sent so trying again cannot create a second traveler.
  let editing = null, removing = null, draft = {}, editBase = '', stale = false, staleWarned = false, warnedBase = '', lockedDraft = false;
  const notes = new Map(), pendingAlerts = new Map();
  const begin = latestOnly();
  const note = (key) => { const n = notes.get(key); return n ? el('p', { class: n.error ? 'form-error' : 'ok-note', role: n.error ? 'alert' : 'status' }, n.error || n.text) : null; };

  async function read(force = false) {
    const current = begin();
    const [tv, cr, tl] = await Promise.all([call('travelers.list'), call('credits.list'), call('trips.list', { include_past: true })]);
    const upcoming = tl.trips.filter((t) => LIVE_STATUSES.includes(t.status));
    const ids = upcoming.map((t) => t.trip_id).join(' ');
    if (!sameVersion(tl.version, details.version) || ids !== details.ids) {
      details = { version: tl.version, ids, trips: await Promise.all(upcoming.map((t) => call('trips.get', { trip_id: t.trip_id }).then((r) => r.trip))) };
    }
    if (!current()) return;
    acct = { travelers: tv.travelers, labels: tv.payment_labels || [], credits: cr.credits, trips: tl.trips, upcoming: details.trips };
    ref.travelers = tv.travelers;
    if (editing && editing !== 'new' && !acct.travelers.some((x) => x.traveler_id === editing)) { editing = null; notes.set('travelers', { error: 'That traveler was removed while you were editing. Nothing was saved.' }); }
    const base = editing && editing !== 'new' ? acct.travelers.find((x) => x.traveler_id === editing) : null;
    if (base && JSON.stringify(base) !== editBase) stale = true;
    if (removing && !acct.travelers.some((x) => x.traveler_id === removing)) removing = null;
    const json = JSON.stringify(acct);
    if (!force && json === last) return;
    last = json;
    draw();
    setStatus('Updated');
  }
  async function act(key, fn) {
    if (acting) return;
    acting = true; notes.delete(key); draw();
    try { notes.set(key, await fn()); } catch (e) { notes.set(key, { error: e.message }); } finally { acting = false; }
    const n = notes.get(key);
    // The page is re-read first, so the result is announced with the page it
    // describes; it is redrawn even when the re-read fails, so buttons come back.
    const ok = await read(true).then(() => true, (e) => { setStatus(e.message, true); draw(); return false; });
    if (n && ok) setStatus(n.error || n.text, false);
  }
  const startEdit = (x) => {
    editing = x ? x.traveler_id : 'new'; removing = null; notes.delete('travelers'); notes.delete('form');
    editBase = x ? JSON.stringify(x) : ''; stale = false; staleWarned = false; lockedDraft = false;
    draft = x ? { first_name: x.first_name, last_name: x.last_name, date_of_birth: x.date_of_birth, known_traveler_number: x.known_traveler_number || '' } : { first_name: '', last_name: '', date_of_birth: '', known_traveler_number: '' };
    draw();
    document.getElementById('trv-first')?.focus();
  };
  const saveTraveler = (e) => {
    e.preventDefault();
    const v = { first_name: draft.first_name.trim(), last_name: draft.last_name.trim(), date_of_birth: draft.date_of_birth, known_traveler_number: draft.known_traveler_number.trim() };
    const problem = !v.first_name ? 'Enter a first name.' : !v.last_name ? 'Enter a last name.' : !realDate(v.date_of_birth) ? 'Enter a date of birth.' : null;
    if (problem) { notes.set('form', { error: problem }); draw(); return; }
    // Saving replaces the whole record: a change made meanwhile is named first.
    if (stale && !staleWarned) {
      staleWarned = true;
      warnedBase = JSON.stringify(acct.travelers.find((x) => x.traveler_id === editing));
      notes.set('form', { error: 'This traveler was changed while you were editing; the list above shows the saved details. Save again to replace them with this form, or choose Use the saved details.' });
      draw(); return;
    }
    notes.delete('form');
    const traveler = { ...v, known_traveler_number: v.known_traveler_number || null };
    if (editing !== 'new') traveler.traveler_id = editing;
    const before = new Set(acct.travelers.map((x) => x.traveler_id));
    const same = (x) => x.first_name === traveler.first_name && x.last_name === traveler.last_name && x.date_of_birth === traveler.date_of_birth && (x.known_traveler_number || null) === traveler.known_traveler_number;
    // PaleAir's version covers all of its data. A stale save is sent again only
    // if the record is still as the user last saw it (an edit), or no one added
    // this traveler meanwhile (an add); otherwise the page re-reads first.
    const seen = staleWarned ? warnedBase : editBase;
    const unchanged = async () => {
      const now = (await call('travelers.list')).travelers;
      return traveler.traveler_id ? JSON.stringify(now.find((x) => x.traveler_id === traveler.traveler_id)) === seen : !now.some((x) => !before.has(x.traveler_id) && same(x));
    };
    act('travelers', async () => {
      let r;
      try { r = ownWrite(await write('travelers.save', { traveler }, { resendOnStale: unchanged })); } catch (e) {
        if (e.code === 'invalid_arguments' && /future/.test(e.message)) throw new Error('The date of birth cannot be in the future.');
        if (e.code === 'not_found') { editing = null; throw new Error('That traveler was removed while you were editing. Nothing was saved.'); }
        // Changed again since the user saw it: the next Save names the change first.
        if (e.code === 'stale_version') staleWarned = false;
        if (!e.requestId) throw e;
        // A lost answer: look for the saved record before anything is sent again.
        const now = (await call('travelers.list').catch(() => null))?.travelers;
        const saved = now?.find((x) => (traveler.traveler_id ? x.traveler_id === traveler.traveler_id : !before.has(x.traveler_id)) && same(x));
        if (!saved) { if (editing === 'new') lockedDraft = true; throw e; }
        r = { traveler: saved };
      }
      editing = null; lockedDraft = false;
      return { text: (traveler.traveler_id ? 'Saved changes to ' : 'Added ') + r.traveler.first_name + ' ' + r.traveler.last_name + '.' };
    });
  };
  function travelerForm() {
    const input = (id, key, label, attrs = {}) => el('div', { class: 'field' }, el('label', { for: id }, label),
      el('input', { id, value: draft[key] ?? '', disabled: acting, readonly: lockedDraft, oninput: (e) => { draft[key] = e.target.value; }, ...attrs }));
    const saved = editing !== 'new' ? acct.travelers.find((x) => x.traveler_id === editing) : null;
    const useSaved = () => { startEdit(saved); };
    return el('form', { class: 'traveler-form', onsubmit: saveTraveler, novalidate: true, 'aria-label': editing === 'new' ? 'New traveler' : 'Edit traveler' },
      el('div', { class: 'grid2b' },
        input('trv-first', 'first_name', 'First name', { maxlength: 60, autocomplete: 'off' }),
        input('trv-last', 'last_name', 'Last name', { maxlength: 60, autocomplete: 'off' }),
        input('trv-dob', 'date_of_birth', 'Date of birth', { type: 'date' }),
        input('trv-ktn', 'known_traveler_number', 'Known traveler number (optional)', { maxlength: 20, autocomplete: 'off' })),
      el('p', { class: 'panel-note' }, 'Use the name as it appears on the traveler\'s ID. Tickets already issued keep their own details; correct those from the trip.'),
      stale ? el('p', { class: 'panel-note', role: 'status' }, 'This traveler was changed while you were editing. ', el('button', { type: 'button', class: 'link-btn', onclick: useSaved }, 'Use the saved details')) : null,
      lockedDraft ? el('p', { class: 'panel-note' }, 'The form is kept as it was sent, so trying again cannot add the traveler twice.') : null,
      note('form'),
      el('div', { class: 'card-actions' },
        el('button', { type: 'submit', class: 'btn', disabled: acting }, editing === 'new' ? (lockedDraft ? 'Try again' : 'Add traveler') : 'Save changes'),
        el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { editing = null; stale = false; staleWarned = false; lockedDraft = false; notes.delete('form'); draw(); } }, 'Cancel')));
  }
  function travelersSection() {
    return el('section', { class: 'panel', id: 'travelers', 'aria-label': 'Saved travelers' }, el('h2', {}, 'Saved travelers'),
      el('ul', { class: 'plain traveler-list' }, ...acct.travelers.map((x) => el('li', { class: 'traveler-row' },
        el('div', {}, el('strong', {}, x.first_name + ' ' + x.last_name),
          el('div', { class: 'panel-note' }, 'Born ' + fmtBirth(x.date_of_birth) + (x.known_traveler_number ? ' · Known traveler number ' + x.known_traveler_number : ''))),
        el('div', { class: 'card-actions' },
          el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => startEdit(x) }, 'Edit', el('span', { class: 'sr-only' }, ' ' + x.first_name + ' ' + x.last_name)),
          el('button', { type: 'button', class: 'link-btn', disabled: acting, onclick: () => { removing = x.traveler_id; editing = null; notes.delete('travelers'); draw(); } }, 'Remove', el('span', { class: 'sr-only' }, ' ' + x.first_name + ' ' + x.last_name))),
        removing === x.traveler_id && heldCredit(x).length ? el('div', { class: 'confirm-row' },
          el('p', {}, x.first_name + ' ' + x.last_name + ' holds ' + money(heldCredit(x).reduce((n, c) => n + c.remaining_cents, 0)) + ' of usable travel credit (' + heldCredit(x).map((c) => { const st = acct.trips.find((t) => t.trip_id === c.source_trip_id); return money(c.remaining_cents) + (st ? ' from trip ' + st.record_locator : '') + ', expires ' + fmtDateYear(c.expires_at); }).join('; ') + ') that only a booking with them can use. PaleAir keeps them saved until the credit is used or expires.'),
          el('button', { type: 'button', class: 'btn secondary', onclick: () => { removing = null; draw(); } }, 'Keep', el('span', { class: 'sr-only' }, ' ' + x.first_name + ' ' + x.last_name)))
        : removing === x.traveler_id ? el('div', { class: 'confirm-row' },
          el('p', {}, 'Remove ' + x.first_name + ' ' + x.last_name + ' from your saved travelers? Tickets already issued to them are not affected.'),
          el('button', { type: 'button', class: 'btn danger', disabled: acting, onclick: () => act('travelers', async () => {
            try { ownWrite(await write('travelers.remove', { traveler_id: x.traveler_id })); } catch (e) {
              // A lost answer: the traveler is gone if PaleAir removed them.
              const now = e.requestId ? (await call('travelers.list').catch(() => null))?.travelers : null;
              if (!now || now.some((v) => v.traveler_id === x.traveler_id)) throw e;
            }
            removing = null;
            return { text: x.first_name + ' ' + x.last_name + ' was removed.' };
          }) }, 'Remove traveler'),
          el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => { removing = null; draw(); } }, 'Keep', el('span', { class: 'sr-only' }, ' ' + x.first_name + ' ' + x.last_name))) : null,
        editing === x.traveler_id ? travelerForm() : null))),
      editing === 'new' ? travelerForm() : el('p', {}, el('button', { type: 'button', class: 'btn secondary', disabled: acting, onclick: () => startEdit(null) }, 'Add a traveler')),
      note('travelers'));
  }
  // A credit for one traveler is applied only when that traveler is on the
  // booking, and bookings use saved travelers.
  const stranded = (c) => c.status === 'usable' && c.traveler_id && !acct.travelers.some((t) => t.traveler_id === c.traveler_id);
  // PaleAir does not remove a traveler who holds usable credit: the credit is
  // applied only when that saved traveler is on a booking.
  const heldCredit = (x) => acct.credits.filter((c) => c.status === 'usable' && c.traveler_id === x.traveler_id);
  function creditsSection() {
    const order = { usable: 0, used: 1, expired: 2 };
    const list = acct.credits.slice().sort((a, b) => order[a.status] - order[b.status] || a.expires_at.localeCompare(b.expires_at));
    const usable = list.filter((c) => c.status === 'usable' && !stranded(c));
    const who = (id) => { const x = acct.travelers.find((t) => t.traveler_id === id); return x ? x.first_name + ' ' + x.last_name : id ? 'A traveler no longer saved' : 'Anyone on the account'; };
    const tripOf = (id) => acct.trips.find((t) => t.trip_id === id);
    return el('section', { class: 'panel', id: 'credits', 'aria-label': 'Travel credits' }, el('h2', {}, 'Travel credits'),
      el('p', {}, usable.length ? money(usable.reduce((n, c) => n + c.remaining_cents, 0)) + ' of usable travel credit in ' + usable.length + (usable.length === 1 ? ' credit' : ' credits') + '. Apply it when you review and pay for a booking.' : 'No usable travel credit.'),
      list.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'mini credit-table' },
        el('thead', {}, el('tr', {}, ...['Traveler', 'Original', 'Left', 'Status', 'Expires', 'From'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, ...list.map((c) => {
          const t = tripOf(c.source_trip_id);
          return el('tr', { 'data-credit': c.credit_id }, el('td', {}, who(c.traveler_id)), el('td', {}, money(c.amount_cents)), el('td', {}, money(c.remaining_cents)),
            el('td', {}, el('span', { class: 'badge ' + (stranded(c) ? 'muted' : CREDIT_TONE[c.status]) }, stranded(c) ? 'Not usable: traveler removed' : c.status === 'usable' ? 'Usable' : c.status === 'used' ? 'Used' : 'Expired')),
            el('td', {}, fmtDateYear(c.expires_at)),
            el('td', {}, t ? el('a', { href: tripHref(t), 'data-link': true }, 'Trip ' + t.record_locator) : c.reason));
        })))) : null);
  }
  function noticesSection() {
    // While a notice setting is being saved, its box shows the value asked for.
    const toggle = (t, key, label) => el('label', {}, el('input', { type: 'checkbox', checked: pendingAlerts.get(t.trip_id + key) ?? t.alerts[key], disabled: acting, 'aria-label': label + ' for trip ' + t.record_locator,
      onchange: (e) => {
        const on = e.target.checked;
        pendingAlerts.set(t.trip_id + key, on);
        act('alerts:' + t.trip_id, async () => {
          try {
            const r = await write('alerts.set', { trip_id: t.trip_id, [key]: on });
            ownWrite(r, (x) => (x.trip_id === r.trip_id ? { ...x, alerts: r.alerts } : x));
          } catch (err) {
            const n = await lostButDone(t.trip_id, err);
            if (n.error) throw err;
            details = { ...details, version: null };
          } finally { pendingAlerts.delete(t.trip_id + key); }
          return { text: label + (on ? ' on' : ' off') + ' for ' + t.record_locator + '.' };
        });
      } }), el('span', { class: 'sr-only' }, label));
    return el('section', { class: 'panel', id: 'notices', 'aria-label': 'Text and email notices' }, el('h2', {}, 'Text and email notices'),
      el('p', { class: 'panel-note' }, 'PaleAir always tells you about schedule changes, cancellations and offers. Delay and gate notices can be turned off per trip.'),
      acct.upcoming.length ? el('div', { class: 'table-scroll' }, el('table', { class: 'notice-table' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Upcoming trip'), el('th', { scope: 'col' }, 'Delays'), el('th', { scope: 'col' }, 'Gate changes'))),
        el('tbody', {}, ...acct.upcoming.map((t) => el('tr', {},
          el('th', { scope: 'row' }, el('a', { href: tripHref(t), 'data-link': true }, tripTitle(t)), el('div', { class: 'panel-note' }, t.record_locator + ' · ' + tripDates(t)), note('alerts:' + t.trip_id)),
          el('td', {}, toggle(t, 'flight_delayed', 'Delay notices')),
          el('td', {}, toggle(t, 'gate_changed', 'Gate change notices')))))))
        : el('p', {}, 'No upcoming trips.'));
  }
  function draw() {
    if (!acct) return;
    fill(box,
      el('h1', {}, 'Account'),
      el('p', { class: 'locator' }, 'Saved travelers, payment methods, travel credits and notices for this PaleAir account.'),
      el('nav', { class: 'section-links', 'aria-label': 'Account sections' }, el('span', { class: 'panel-note' }, 'Jump to'),
        ...[['travelers', 'Travelers'], ['payment', 'Payment'], ['credits', 'Travel credits'], ['notices', 'Notices']].map(([id, label]) => el('a', { href: '#' + id, onclick: (e) => { e.preventDefault(); history.replaceState(null, '', '/account#' + id); document.getElementById(id)?.scrollIntoView(); } }, label))),
      travelersSection(),
      el('section', { class: 'panel', id: 'payment', 'aria-label': 'Payment methods' }, el('h2', {}, 'Payment methods'),
        acct.labels.length ? el('ul', { class: 'plain' }, ...acct.labels.map((l) => el('li', {}, l.display))) : el('p', {}, 'No payment methods.'),
        el('p', { class: 'panel-note' }, 'PaleAir keeps only a label for each card. Card numbers are never stored or entered on this site.')),
      creditsSection(),
      noticesSection());
    if (!scrolled && location.hash.length > 1) { scrolled = true; document.getElementById(location.hash.slice(1))?.scrollIntoView(); }
  }
  await read(true);
  live(() => (acting || typingIn(box) ? null : read()));
});

openSession().then(render).catch(showFatal);
