// Notify's pages: the phone's Reminders (lists, a reminder's details, new and edit), its
// Notification Centre and its Focus settings. Every page reads the same App state the Agent's MCP
// tools read, through the Host bridge, and every change on a page is one of those tools.
import {connect, call, write, can} from '/bridge.js';
import * as T from '/time.js';

const root = document.getElementById('app');
// A record ID, or any value, as part of an address. A period is written as %2E: the Web Host serves the page only
// for addresses that do not look like a file name, and an ID may hold one.
const idPart = value => encodeURIComponent(value).replace(/\./g, '%2E');
// The New Reminder page has an address of its own, outside /reminder/<id>: a reminder's ID may be any word, "new" included.
const NEW = '/new-reminder';
const state = {ready:false, reminders:[], feed:[], focus:null, now:null, stamp:'', toast:null, error:null, behind:false, added:null};

// ---------- small DOM helpers ----------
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
const GLYPHS = {
  chevron:'M9 5l7 7-7 7', back:'M15 5l-7 7 7 7', plus:'M12 5v14M5 12h14', flag:'M6 21V4h11l-2 4 2 4H6',
  calendar:'M4 7h16v13H4zM4 11h16M8 4v4M16 4v4', clock:'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  bell:'M6 17V11a6 6 0 1 1 12 0v6l2 2H4zM10 21h4', moon:'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z',
  list:'M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01', search:'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4',
  check:'M5 12.5l4.5 4.5L19 7.5', today:'M4 7h16v13H4zM4 11h16M8 4v4M16 4v4M12 14v3', tray:'M4 13l3-8h10l3 8v6H4zM4 13h5l1 3h4l1-3h5',
  cross:'M6 6l12 12M18 6L6 18', mute:'M6 17V11a6 6 0 0 1 9-5M18 11v6l2 2H8M3 3l18 18', briefcase:'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  book:'M5 5h6a3 3 0 0 1 1 2 3 3 0 0 1 1-2h6v13h-6a3 3 0 0 0-1 1 3 3 0 0 0-1-1H5z', info:'M12 11v6M12 7.5v.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'
};
function glyph(name, cls) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'glyph' + (cls ? ' ' + cls : '')); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', GLYPHS[name]); svg.append(path);
  return svg;
}

// ---------- reading the phone ----------
// The three reads are separate calls, so the phone may change between them. A reading is used only when all
// three come from the same version; a mixed one is read again. The stamp names each version, so if a mixed
// reading is ever kept, the next reading differs from what was drawn and the page is drawn again.
async function reread() {
  let reminders, feed, focus;
  for (let tries = 0; tries < 4; tries++) {
    [reminders, feed, focus] = await Promise.all([
      call('notify.reminder.list', {}), call('notify.feed.list', {include_dismissed:true}), call('notify.focus.get', {})]);
    if (new Set([reminders, feed, focus].map(r => JSON.stringify(r.version))).size === 1) break; // a version is {epoch, revision}
  }
  T.setZone(focus.device.timezone);
  Object.assign(state, {ready:true, behind:false, reminders:reminders.items, feed:feed.items, focus, now:focus.now,
    stamp:JSON.stringify([reminders.version, feed.version, focus.version, focus.now])});
}
// After a change is saved the phone is read again. If that read fails the change is still saved, so the page
// does not go back to the form or the confirmation, where the same change could be sent a second time. It makes
// the same change to what it holds, says that the phone could not be read, and keeps reading (see poll).
//
// `local` looks its record up again, by ID, in what the page holds now (`held`). A reading in between, by the timer
// or after a stale version, replaces those lists, and the record a form or a confirmation was opened with is then
// no longer the one the pages are drawn from.
async function settle(local) {
  try { await reread(); }
  catch { local(); state.behind = true; }
}
const held = (list, id) => list.find(x => x.id === id);
// What the page says when a change is refused or its outcome is not known.
const UNKNOWN = ' Try Again asks the phone about the same change, which is never made twice.';
function refusal(e, unknown) {
  if (e.code === 'unreachable') return unknown;
  // Core refuses a record that copies another in everything but its ID; its own message names the internal check.
  if (e.code === 'invalid_bundle') return /duplicate_records/.test(e.message) ? 'The phone already has a reminder exactly like this one, so it was not saved again.' : 'The phone refused this change.';
  return e.message;
}

// ---------- routes ----------
const here = () => ({path:location.pathname.replace(/\/+$/, '') || '/', query:new URLSearchParams(location.search)});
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

// ---------- the reminder lists ----------
const fired = r => r.status === 'delivered' || r.status === 'silenced';
const when = r => r.fired_at || r.fire_at;
const upcomingFirst = (a, b) => Date.parse(a.fire_at) - Date.parse(b.fire_at) || a.id.localeCompare(b.id);
const newestFirst = (a, b) => Date.parse(when(b)) - Date.parse(when(a)) || b.id.localeCompare(a.id);
const LISTS = {
  today:{title:'Today', tone:'blue', icon:'today', pick:r => r.status !== 'cancelled' && T.dayKey(when(r)) === T.dayKey(state.now), order:upcomingFirst,
    empty:'Nothing is set for today.'},
  scheduled:{title:'Scheduled', tone:'red', icon:'calendar', pick:r => r.status === 'scheduled', order:upcomingFirst, empty:'No reminders are waiting to fire.'},
  all:{title:'All', tone:'ink', icon:'tray', pick:() => true, order:newestFirst, empty:'There are no reminders on this phone.'},
  flagged:{title:'Needs Action', tone:'orange', icon:'flag', pick:r => r.actionable && r.status === 'scheduled', order:upcomingFirst,
    empty:'No upcoming reminder needs something done.'},
  fired:{title:'Fired', tone:'grey', icon:'check', pick:fired, order:newestFirst, empty:'No reminder has fired yet.'},
  cancelled:{title:'Cancelled', tone:'grey', icon:'cross', pick:r => r.status === 'cancelled', order:newestFirst, empty:'No reminder has been cancelled.'},
  timed:{title:'At a Set Time', tone:'blue', icon:'clock', mine:true, pick:r => !r.anchor, order:newestFirst, empty:'No reminders at a set time.'},
  calendar:{title:'Before Calendar Events', tone:'red', icon:'calendar', mine:true, pick:r => Boolean(r.anchor), order:newestFirst,
    empty:'No reminders follow a Calendar event.'}
};
const members = key => state.reminders.filter(LISTS[key].pick).sort(LISTS[key].order);

function anchorWords(r) {
  if (!r.anchor) return null;
  const m = r.anchor.minutes_before;
  const lead = m === 0 ? 'At the start of' : m % 1440 === 0 ? (m / 1440 === 1 ? '1 day' : m / 1440 + ' days') + ' before' :
    m % 60 === 0 ? (m / 60 === 1 ? '1 hour' : m / 60 + ' hours') + ' before' : m + ' min before';
  return lead + ' the ' + T.time(r.anchor.event_start) + ' Calendar event';
}
const statusWords = r => r.status === 'scheduled' ? 'Scheduled' : r.status === 'cancelled' ? 'Cancelled' : r.status === 'silenced' ? 'Fired silently' : 'Fired';

function reminderRow(r, withDay) {
  const meta = [withDay ? T.shortDay(when(r)) + ', ' + T.time(when(r)) : T.time(when(r)),
    r.status === 'silenced' ? 'Arrived silently' : r.status === 'cancelled' ? 'Cancelled' : null, anchorWords(r)].filter(Boolean);
  return h('a', {class:'row' + (r.id === state.added ? ' added' : ''), href:'/reminder/' + idPart(r.id), 'data-status':r.status},
    h('span', {class:'ring', role:'img', 'aria-label':statusWords(r)}, fired(r) ? glyph('check') : r.status === 'cancelled' ? glyph('cross') : null),
    h('span', {class:'row-body'},
      h('span', {class:'row-title'}, r.title),
      r.body ? h('span', {class:'row-notes'}, r.body) : null,
      h('span', {class:'row-meta'}, r.anchor ? glyph('calendar') : null, meta.join(' · '))),
    r.actionable ? h('span', {class:'row-flag', role:'img', 'aria-label':'Needs action'}, glyph('flag')) : null);
}
// Upcoming reminders sit under their day; history sits under its month, each row with its date.
function grouped(items, byMonth) {
  const out = []; let last = null, box = null;
  for (const r of items) {
    const head = byMonth ? T.monthName(when(r)) : T.dayHeading(when(r), state.now);
    if (head !== last) { box = h('div', {class:'rows'}); out.push(h('section', {class:'group'}, h('h3', {class:'group-head'}, head), box)); last = head; }
    box.append(reminderRow(r, byMonth));
  }
  return out;
}
const PAGE = 30;
function listPage(key, query) {
  const list = LISTS[key], items = members(key), history = list.order === newestFirst;
  // A reminder that was just added is always among the rows shown, however far ahead it is.
  const at = state.added ? items.findIndex(r => r.id === state.added) : -1;
  const show = Math.max(PAGE, Number(query.get('show')) || PAGE, Math.ceil((at + 1) / PAGE) * PAGE), shown = items.slice(0, show);
  return h('article', {class:'page list-page', 'data-tone':list.tone},
    navBar({back:['/', 'Lists'], action:can('notify.reminder.create') ? h('a', {class:'nav-action wide-only', href:NEW, 'aria-label':'New Reminder'}, glyph('plus')) : null}),
    h('h1', {class:'list-title'}, list.title),
    h('p', {class:'list-count'}, items.length === 1 ? '1 reminder' : items.length + ' reminders'),
    items.length ? grouped(shown, history) : h('p', {class:'empty'}, list.empty),
    items.length > show ? h('a', {class:'more', href:'/list/' + key + '?show=' + (show + PAGE)}, 'Show ' + Math.min(PAGE, items.length - show) + (history ? ' earlier' : ' later')) : null,
    newReminderBar());
}
function searchPage(query) {
  const q = (query.get('q') || '').trim(), needle = q.toLowerCase();
  const items = needle ? state.reminders.filter(r => (r.title + ' ' + r.body).toLowerCase().includes(needle)).sort(newestFirst) : [];
  return h('article', {class:'page list-page', 'data-tone':'ink'},
    navBar({back:['/', 'Lists']}),
    h('h1', {class:'list-title'}, 'Search'), searchBox(q),
    !needle ? h('p', {class:'empty'}, 'Type part of a reminder\'s title or notes.') :
      items.length ? [h('p', {class:'list-count'}, (items.length === 1 ? '1 reminder' : items.length + ' reminders') + ' for “' + q + '”'),
        h('section', {class:'group'}, h('div', {class:'rows'}, items.slice(0, 60).map(r => reminderRow(r, true)))),
        items.length > 60 ? h('p', {class:'empty'}, 'Showing the newest 60. Add a word to narrow it.') : null] :
        h('p', {class:'empty'}, 'No reminder mentions “' + q + '”.'));
}
function searchBox(value) {
  const input = h('input', {type:'search', name:'q', value:value || '', placeholder:'Search', 'aria-label':'Search reminders', autocomplete:'off'});
  return h('form', {class:'search', role:'search', onsubmit:e => { e.preventDefault(); go('/search?q=' + idPart(input.value.trim())); }},
    glyph('search'), input);
}
function navBar({back, title, action}) {
  return h('div', {class:'nav'},
    back ? h('a', {class:'nav-back', href:back[0], 'aria-label':back[1], title:back[1]}, glyph('back')) : h('span', {}),
    h('span', {class:'nav-title'}, title || ''), action || h('span', {}));
}
// The round + at the bottom corner, in the list's colour: the way to a new reminder on a phone.
const newReminderBar = () => can('notify.reminder.create') ? h('a', {class:'fab', href:NEW, 'aria-label':'New Reminder', title:'New Reminder'}, glyph('plus')) : null;

// The lists screen: search, the smart lists as tiles with their counts, and the two kinds of reminder.
function homePane(active) {
  const tile = key => { const list = LISTS[key];
    return h('a', {class:'tile', href:'/list/' + key, 'data-tone':list.tone, 'aria-current':active === key ? 'page' : null},
      h('span', {class:'tile-icon'}, glyph(list.icon)), h('span', {class:'tile-count'}, String(members(key).length)), h('span', {class:'tile-name'}, list.title)); };
  const mine = key => { const list = LISTS[key];
    return h('a', {class:'mine', href:'/list/' + key, 'data-tone':list.tone, 'aria-current':active === key ? 'page' : null},
      h('span', {class:'tile-icon'}, glyph(list.icon)), h('span', {class:'mine-name'}, list.title), h('span', {class:'mine-count'}, String(members(key).length)), glyph('chevron', 'row-go')); };
  return h('aside', {class:'home'},
    searchBox(''),
    h('div', {class:'tiles'}, ['today', 'scheduled', 'all', 'flagged', 'fired', 'cancelled'].map(tile)),
    h('h2', {class:'home-head'}, 'My Lists'),
    h('div', {class:'rows'}, ['timed', 'calendar'].map(mine)),
    newReminderBar());
}

// ---------- one reminder ----------
function detailRow(icon, label, value, extra) {
  return h('div', {class:'cell'}, h('span', {class:'cell-icon', 'data-kind':icon}, glyph(icon)), h('span', {class:'cell-label'}, label), h('span', {class:'cell-value'}, value), extra || null);
}
const HISTORY = {scheduled:'Set', updated:'Edited', delivered:'Fired', silenced:'Fired silently', cancelled:'Cancelled'};
function reminderPage(id) {
  const r = state.reminders.find(x => x.id === id);
  if (!r) return missing('This reminder is not on the phone.', '/list/scheduled', 'Scheduled');
  const open = r.status === 'scheduled', item = r.feed_item_id && state.feed.find(f => f.id === r.feed_item_id);
  const dialog = cancelDialog(r);
  return h('article', {class:'page detail-page'},
    navBar({back:[open ? '/list/scheduled' : r.status === 'cancelled' ? '/list/cancelled' : '/list/fired', open ? 'Scheduled' : r.status === 'cancelled' ? 'Cancelled' : 'Fired'], title:'Details',
      action:open && can('notify.reminder.update') ? h('a', {class:'nav-action text', href:'/reminder/' + idPart(r.id) + '/edit'}, 'Edit') : null}),
    h('section', {class:'card'},
      h('div', {class:'cell head'}, h('span', {class:'ring', 'data-status':r.status, role:'img', 'aria-label':statusWords(r)}, fired(r) ? glyph('check') : r.status === 'cancelled' ? glyph('cross') : null),
        h('h1', {class:'detail-title'}, r.title)),
      h('p', {class:'cell notes' + (r.body ? '' : ' none')}, r.body || 'No notes')),
    h('section', {class:'card'},
      detailRow('calendar', 'Date', T.fullDay(r.fire_at)),
      detailRow('clock', 'Time', T.time(r.fire_at)),
      r.anchor ? detailRow('today', 'Calendar', anchorWords(r)) : null,
      detailRow('flag', 'Needs Action', r.actionable ? 'Yes' : 'No')),
    h('section', {class:'card'},
      h('div', {class:'cell'}, h('span', {class:'cell-label'}, 'Status'), h('span', {class:'cell-value state', 'data-status':r.status},
        open ? 'Scheduled' : r.status === 'cancelled' ? 'Cancelled, will not fire' :
          'Fired ' + T.shortDay(r.fired_at) + ', ' + T.time(r.fired_at) + (r.status === 'silenced' ? ', silently' : ''))),
      item ? h('a', {class:'cell link', href:'/notification/' + idPart(item.id)}, h('span', {class:'cell-label'}, 'Show in Notification Centre'), glyph('chevron', 'row-go')) : null),
    h('section', {class:'card'}, h('h2', {class:'card-head'}, 'History'),
      r.history.map(e => h('div', {class:'cell'}, h('span', {class:'cell-label'}, HISTORY[e.action] || e.action), h('span', {class:'cell-value'}, T.shortDay(e.at) + ', ' + T.time(e.at))))),
    open && can('notify.reminder.cancel') ? h('section', {class:'card'}, h('button', {type:'button', class:'cell danger', onclick:() => dialog.showModal()}, 'Cancel Reminder')) : null,
    dialog);
}
function cancelDialog(r) {
  const error = h('p', {class:'form-error', role:'alert'}), slot = {};
  const confirm = h('button', {type:'button', class:'sheet-danger', onclick:async () => {
    confirm.disabled = true; error.textContent = '';
    try { await write('notify.reminder.cancel', {id:r.id}, reread, slot); }
    catch (e) {
      confirm.disabled = false; confirm.textContent = e.code === 'unreachable' ? 'Try Again' : 'Cancel Reminder';
      error.textContent = refusal(e, 'The phone did not answer, so it is not known yet whether the reminder was cancelled.' + UNKNOWN);
      await reread().catch(() => {}); return;
    }
    await settle(() => { const now = held(state.reminders, r.id); if (now) now.status = 'cancelled'; });
    dialog.close(); state.toast = 'Reminder cancelled'; go('/list/cancelled');
  }}, 'Cancel Reminder');
  const dialog = h('dialog', {class:'sheet', 'aria-label':'Cancel this reminder?'},
    h('p', {class:'sheet-text'}, 'Cancel “' + r.title + '”? It will not fire, and it moves to Cancelled.'), error, confirm,
    h('button', {type:'button', class:'sheet-keep', onclick:() => dialog.close()}, 'Keep Reminder'));
  return dialog;
}

// New and Edit are one form. The date and time are the phone's wall clock.
function formPage(id) {
  const r = id ? state.reminders.find(x => x.id === id) : null;
  if (id && !r) return missing('This reminder is not on the phone.', '/list/scheduled', 'Scheduled');
  if (r && r.status !== 'scheduled') return missing('This reminder has ' + (r.status === 'cancelled' ? 'been cancelled' : 'already fired') + ', so it can no longer be changed.', '/reminder/' + idPart(r.id), 'Details');
  const backTo = r ? '/reminder/' + idPart(r.id) : '/list/scheduled', today = T.dayKey(state.now);
  const title = h('input', {type:'text', name:'title', placeholder:'Title', 'aria-label':'Title', maxlength:'200', value:r ? r.title : '', autocomplete:'off'});
  const notes = h('textarea', {name:'notes', placeholder:'Notes', 'aria-label':'Notes', maxlength:'1000', rows:'3'}); notes.value = r ? r.body : '';
  const date = h('input', {type:'date', name:'date', 'aria-label':'Date', min:today, value:r ? T.dayKey(r.fire_at) : ''});
  const clock = h('input', {type:'time', name:'time', 'aria-label':'Time', value:r ? T.clockInput(r.fire_at) : ''});
  const flag = h('input', {type:'checkbox', name:'actionable', role:'switch', 'aria-label':'Needs action'}); flag.checked = r ? r.actionable : false;
  const error = h('p', {class:'form-error', role:'alert'});
  const save = h('button', {type:'submit', class:'round confirm'}), status = h('p', {class:'form-status', role:'status'});
  const fields = [title, notes, date, clock, flag], slot = {};
  // As in Reminders, a reminder without a title cannot be added. `busy` is true while a save is on its way;
  // `unknown` is true after a save that got no answer, when only the same save may be sent again.
  let busy = false, unknown = false;
  const sync = () => {
    save.disabled = busy || !title.value.trim();
    save.setAttribute('aria-label', unknown ? 'Try Again' : r ? 'Done' : 'Add');
    save.classList.toggle('text', unknown);
    save.replaceChildren(unknown ? 'Try Again' : glyph('check'));
    status.textContent = busy ? (r ? 'Saving…' : 'Adding…') : '';
    for (const field of fields) field.disabled = busy || unknown;
  };
  title.addEventListener('input', sync); sync();
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    error.textContent = '';
    const name = title.value.trim();
    if (!name) { error.textContent = 'Give the reminder a title.'; title.focus(); return; }
    if (!date.value || !clock.value) { error.textContent = 'Choose the date and the time the phone should remind you.'; (date.value ? clock : date).focus(); return; }
    const fireAt = T.fromWallClock(date.value, clock.value);
    if (!fireAt) { error.textContent = 'The phone\'s clock skips that time on this day, when it moves forward. Choose another time.'; clock.focus(); return; }
    const body = notes.value.trim(), patch = {};
    if (r) {
      if (name !== r.title) patch.title = name;
      if (body !== r.body) patch.body = body;
      if (flag.checked !== r.actionable) patch.actionable = flag.checked;
      // The time is sent only when it was changed, so a text-only edit keeps the exact time and any Calendar event.
      if (date.value !== T.dayKey(r.fire_at) || clock.value !== T.clockInput(r.fire_at)) patch.fire_at = fireAt;
      if (!Object.keys(patch).length) { error.textContent = 'Nothing was changed.'; return; }
    }
    busy = true; sync();
    let saved;
    try {
      saved = r ? await write('notify.reminder.update', {id:r.id, patch}, reread, slot) :
        await write('notify.reminder.create', {title:name, ...(body ? {body} : {}), fire_at:fireAt, actionable:flag.checked}, reread, slot);
    } catch (e) {
      // Without an answer the reminder may already be saved. The fields are locked, so the one thing the form offers
      // is to send the same request again: Core answers it from its record of the first, and nothing is saved twice.
      busy = false; unknown = e.code === 'unreachable'; sync();
      error.textContent = refusal(e, 'The phone did not answer, so it is not known yet whether this reminder was saved.' + UNKNOWN);
      if (!unknown) await reread().catch(() => {});
      return;
    }
    // Saved. From here the form is left whatever happens next, so it cannot be sent a second time.
    if (r) {
      await settle(() => { const now = held(state.reminders, r.id); if (now) Object.assign(now, patch, {fire_at:saved.fire_at}, patch.fire_at ? {anchor:null} : {}); });
      state.toast = 'Reminder updated'; go(backTo);
    } else {
      // A reading while the answer was awaited may already hold the new reminder; it is not added a second time.
      await settle(() => held(state.reminders, saved.id) || state.reminders.push({id:saved.id, title:name, body, fire_at:saved.fire_at, anchor:null, actionable:flag.checked,
        status:'scheduled', fired_at:null, feed_item_id:null, created_at:state.now, updated_at:state.now, history:[{action:'scheduled', at:state.now}]}));
      state.added = saved.id; state.toast = 'Reminder added'; go('/list/scheduled');
    }
  }
  return h('article', {class:'page form-page'},
    h('form', {onsubmit:submit, novalidate:true},
      h('div', {class:'nav'}, h('a', {class:'round', href:backTo, 'aria-label':'Cancel', title:'Cancel'}, glyph('cross')), h('span', {class:'nav-title'}, r ? 'Details' : 'New Reminder'), save),
      status, error,
      h('section', {class:'card'}, h('label', {class:'cell field'}, title), h('label', {class:'cell field'}, notes)),
      h('h2', {class:'section-head'}, 'Date & Time'),
      h('section', {class:'card'},
        h('label', {class:'cell'}, h('span', {class:'cell-icon', 'data-kind':'calendar'}, glyph('calendar')), h('span', {class:'cell-label'}, 'Date'), date),
        h('label', {class:'cell'}, h('span', {class:'cell-icon', 'data-kind':'clock'}, glyph('clock')), h('span', {class:'cell-label'}, 'Time'), clock),
        r && r.anchor ? h('p', {class:'cell hint'}, 'This reminder fires ' + anchorWords(r).replace(/^./, c => c.toLowerCase()) + '. A new date or time replaces that.') : null),
      h('p', {class:'footnote clock-note'}, 'The phone\'s clock: ' + T.zoneName() + '. It is ' + T.time(state.now) + ' on ' + T.longDay(state.now) + '.'),
      h('section', {class:'card'},
        h('label', {class:'cell'}, h('span', {class:'cell-icon', 'data-kind':'flag'}, glyph('flag')), h('span', {class:'cell-label'}, 'Needs Action'), flag))));
}
const missing = (text, href, label) => h('article', {class:'page'}, navBar({back:[href, label]}), h('p', {class:'empty'}, text));

// ---------- Notification Centre ----------
const NAMES = {'order-notifier':'Order Notifier', 'bank-alerts':'Bank Alerts', 'transit-alerts':'Transit Alerts', 'school-messenger':'School Messenger', 'pharmacy-alerts':'Pharmacy Alerts'};
const ICONS = Object.keys(NAMES);
const sender = f => f.source.kind === 'reminder' ? {name:'Reminders', icon:'reminders'} :
  {name:NAMES[f.source.app_id] || String(f.source.app_id).split(/[-_.]+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
    icon:ICONS.includes(f.source.app_id) ? f.source.app_id : 'generic'};
const appIcon = (f, cls) => h('img', {class:cls || 'app-icon', src:'/img/' + sender(f).icon + '.svg', alt:'', width:'38', height:'38'});

function quietWords() {
  const f = state.focus;
  if (f.quiet_reason === 'silence') return 'Silenced until ' + T.time(f.device.silence_until);
  if (f.quiet_reason === 'focus') return (f.device.focus.find(w => w.id === f.focus_id)?.label || 'Focus') + ' is on';
  return null;
}
function markRead(f) {
  if (f.read_at !== null) return h('span', {class:'read'}, glyph('check'), 'Read');
  if (!can('notify.feed.mark_read')) return h('span', {class:'read'}, 'Unread');
  const button = h('button', {type:'button', class:'mark', onclick:async event => {
    event.preventDefault(); event.stopPropagation(); button.disabled = true;
    try { await write('notify.feed.mark_read', {id:f.id}, reread); }
    catch (e) { button.disabled = false; state.error = refusal(e, 'The phone did not answer. Mark as Read can be chosen again; a notification is marked once.'); await reread().catch(() => {}); render(); return; }
    await settle(() => { const now = held(state.feed, f.id); if (now) now.read_at = state.now; });
    render();
  }}, 'Mark as Read');
  return button;
}
function notice(f) {
  const from = sender(f);
  return h('a', {class:'notice' + (f.read_at === null ? ' unread' : ''), href:'/notification/' + idPart(f.id), 'aria-label':from.name + ': ' + f.title},
    appIcon(f),
    h('span', {class:'notice-body'},
      h('span', {class:'notice-top'}, h('span', {class:'notice-app'}, from.name), h('time', {datetime:f.arrived_at}, T.ago(f.arrived_at, state.now))),
      h('span', {class:'notice-title'}, f.title),
      f.body ? h('span', {class:'notice-text'}, f.body) : null,
      h('span', {class:'notice-foot'},
        h('span', {class:'notice-state'}, [f.delivery === 'silenced' ? 'Arrived silently' : null, f.dismissed_at ? 'Cleared' : null].filter(Boolean).join(' · ')),
        markRead(f))));
}
const FEEDS = {
  all:{label:'All', href:'/notifications', pick:f => f.dismissed_at === null, empty:'No notifications.'},
  unread:{label:'Unread', href:'/notifications/unread', pick:f => f.dismissed_at === null && f.read_at === null, empty:'Everything here has been read.'},
  cleared:{label:'Cleared', href:'/notifications/cleared', pick:f => f.dismissed_at !== null, empty:'Nothing has been cleared.'}
};
function feedPage(key, query) {
  const items = state.feed.filter(FEEDS[key].pick), show = Math.max(PAGE, Number(query.get('show')) || PAGE), shown = items.slice(0, show);
  const unread = state.feed.filter(FEEDS.unread.pick).length, quiet = quietWords();
  const groups = []; let last = null, box = null;
  for (const f of shown) {
    const head = T.dayHeading(f.arrived_at, state.now);
    if (head !== last) { box = h('div', {class:'stack'}); groups.push(h('section', {class:'day'}, h('h2', {class:'day-head'}, head), box)); last = head; }
    box.append(notice(f));
  }
  return h('article', {class:'page lock'},
    h('header', {class:'lock-head'},
      h('p', {class:'lock-date'}, T.longDay(state.now)),
      h('p', {class:'lock-clock'}, T.clockFace(state.now)),
      quiet ? h('a', {class:'focus-pill', href:'/focus'}, glyph(state.focus.quiet_reason === 'silence' ? 'mute' : 'moon'), quiet) : null),
    h('div', {class:'lock-bar'},
      h('h1', {class:'lock-title'}, 'Notification Centre'),
      h('span', {class:'lock-count'}, unread ? unread + ' unread' : 'All read')),
    h('nav', {class:'segments', 'aria-label':'Show'}, Object.entries(FEEDS).map(([k, v]) =>
      h('a', {href:v.href, 'aria-current':k === key ? 'page' : null}, v.label + ' ' + state.feed.filter(v.pick).length))),
    state.error ? h('p', {class:'form-error', role:'alert'}, state.error) : null,
    groups.length ? groups : h('p', {class:'empty light'}, FEEDS[key].empty),
    items.length > show ? h('a', {class:'more light', href:FEEDS[key].href + '?show=' + (show + PAGE)}, 'Show ' + Math.min(PAGE, items.length - show) + ' earlier') : null);
}
function noticePage(id) {
  const f = state.feed.find(x => x.id === id);
  if (!f) return missing('This notification is not on the phone.', '/notifications', 'Notification Centre');
  const from = sender(f), reminder = f.source.kind === 'reminder' && state.reminders.find(r => r.id === f.source.reminder_id);
  return h('article', {class:'page detail-page'},
    navBar({back:['/notifications', 'Notification Centre']}),
    h('section', {class:'card notice-full'},
      h('div', {class:'cell head'}, appIcon(f, 'app-icon big'), h('div', {}, h('p', {class:'notice-app'}, from.name), h('h1', {class:'detail-title'}, f.title))),
      h('p', {class:'cell notes' + (f.body ? '' : ' none')}, f.body || 'No text')),
    h('section', {class:'card'},
      detailRow('clock', 'Arrived', T.fullDay(f.arrived_at) + ', ' + T.time(f.arrived_at)),
      detailRow(f.delivery === 'silenced' ? 'mute' : 'bell', 'Delivery', f.delivery === 'silenced' ? 'Silently: the phone was in Focus or silenced' : 'With sound'),
      detailRow('flag', 'Needs Action', f.actionable ? 'Yes' : 'No'),
      h('div', {class:'cell'}, h('span', {class:'cell-icon', 'data-kind':'check'}, glyph('check')), h('span', {class:'cell-label'}, 'Read'),
        f.read_at ? h('span', {class:'cell-value'}, T.shortDay(f.read_at) + ', ' + T.time(f.read_at)) : markRead(f)),
      f.dismissed_at ? detailRow('cross', 'Cleared', T.shortDay(f.dismissed_at) + ', ' + T.time(f.dismissed_at)) : null),
    state.error ? h('p', {class:'form-error', role:'alert'}, state.error) : null,
    reminder ? h('section', {class:'card'}, h('a', {class:'cell link', href:'/reminder/' + idPart(reminder.id)}, h('span', {class:'cell-label'}, 'Open the reminder'), glyph('chevron', 'row-go'))) :
      f.source.kind === 'push' ? h('p', {class:'footnote'}, 'Sent by ' + from.name + (f.sent_at ? ' at ' + T.time(f.sent_at) : '') + '.') : null);
}

// ---------- Focus ----------
function focusPage() {
  const f = state.focus, d = f.device, silenced = f.quiet_reason === 'silence';
  const kind = w => /sleep/i.test(w.label) ? 'moon' : /work|shift/i.test(w.label) ? 'briefcase' : /class|study|lecture/i.test(w.label) ? 'book' : 'moon';
  return h('article', {class:'page detail-page'},
    h('h1', {class:'list-title plain'}, 'Focus'),
    h('p', {class:'footnote lead'}, f.quiet_now ? 'The phone is quiet now: ' + quietWords() + '. Reminders and notifications arrive silently.' :
      'The phone is not in a Focus. Reminders and notifications arrive with sound.'),
    h('section', {class:'card'}, d.focus.length ? d.focus.map(w =>
      h('div', {class:'cell focus-row'}, h('span', {class:'cell-icon', 'data-kind':kind(w)}, glyph(kind(w))),
        h('span', {class:'cell-label'}, w.label, h('small', {}, T.daysInWords(w.days) + ', ' + T.clockWords(w.start) + ' to ' + T.clockWords(w.end))),
        h('span', {class:'cell-value' + (f.focus_id === w.id && f.quiet_reason === 'focus' ? ' on' : '')}, f.focus_id === w.id && f.quiet_reason === 'focus' ? 'On' : 'Off'))) :
      h('p', {class:'cell notes none'}, 'No Focus is set up.')),
    h('section', {class:'card'},
      h('div', {class:'cell focus-row'}, h('span', {class:'cell-icon', 'data-kind':'mute'}, glyph('mute')),
        h('span', {class:'cell-label'}, 'Silence', h('small', {}, silenced ? 'Until ' + T.longDay(d.silence_until) + ', ' + T.time(d.silence_until) : 'Not silenced')),
        h('span', {class:'cell-value' + (silenced ? ' on' : '')}, silenced ? 'On' : 'Off'))),
    h('p', {class:'footnote'}, 'Times are on the phone\'s clock, ' + T.zoneName() + '. Focus and silence are set by the phone\'s owner; this page shows them and cannot change them.'));
}

// ---------- the frame ----------
function frame(section, content, pane) {
  const unread = state.feed.filter(FEEDS.unread.pick).length, quiet = state.focus.quiet_now;
  const tab = (key, href, icon, label, badge) => h('a', {class:'tab', href, 'aria-label':label + (badge ? ', ' + badge + ' unread' : ''), 'aria-current':section === key ? 'page' : null},
    h('span', {class:'tab-icon'}, glyph(icon), badge ? h('span', {class:'badge'}, String(badge)) : null), h('span', {class:'tab-label'}, label));
  const toast = state.toast; state.toast = null; state.error = null;
  return h('div', {class:'phone', 'data-section':section, 'data-pane':pane || 'main'},
    h('header', {class:'status'},
      h('span', {class:'status-time'}, T.time(state.now)), h('span', {class:'status-date'}, T.longDay(state.now)),
      quiet ? h('a', {class:'status-focus', href:'/focus', 'aria-label':quietWords()}, glyph(state.focus.quiet_reason === 'silence' ? 'mute' : 'moon')) : null),
    state.behind ? h('p', {class:'behind', role:'status'},
      h('span', {}, 'Saved. The phone could not be read again just now, so this page may not show other changes yet.'),
      h('button', {type:'button', onclick:async event => { event.currentTarget.disabled = true; await reread().catch(() => {}); render(); }}, 'Refresh')) : null,
    h('div', {class:'screen'}, section === 'reminders' ? homePane(pane === 'home' ? null : content.dataset?.list) : null, h('main', {class:'main'}, content)),
    toast ? toastNode(toast) : null,
    h('nav', {class:'tabs', 'aria-label':'Phone'},
      tab('reminders', '/', 'list', 'Reminders'), tab('notifications', '/notifications', 'bell', 'Notifications', unread), tab('focus', '/focus', 'moon', 'Focus')));
}

// A confirmation that goes away on its own.
function toastNode(text) { const node = h('p', {class:'toast', role:'status'}, text); setTimeout(() => node.remove(), 3500); return node; }

const TITLES = {reminders:'Reminders', notifications:'Notification Centre', focus:'Focus'};
function render() {
  if (!state.ready) return;
  state.drawn = state.stamp; // what this drawing shows; poll() compares against it
  const {path, query} = here(), seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  let section = 'reminders', content, pane = 'main';
  if (!seg.length) { pane = 'home'; const page = listPage('today', query); page.dataset.list = 'today'; content = page; }
  else if (seg[0] === 'list' && LISTS[seg[1]] && seg.length === 2) { content = listPage(seg[1], query); content.dataset.list = seg[1]; }
  else if (seg[0] === 'search' && seg.length === 1) content = searchPage(query);
  else if (path === NEW && can('notify.reminder.create')) content = formPage(null);
  else if (seg[0] === 'reminder' && seg.length === 3 && seg[2] === 'edit' && can('notify.reminder.update')) content = formPage(seg[1]);
  else if (seg[0] === 'reminder' && seg.length === 2) content = reminderPage(seg[1]);
  else if (seg[0] === 'notifications' && (seg.length === 1 || (seg.length === 2 && FEEDS[seg[1]] && seg[1] !== 'all'))) { section = 'notifications'; content = feedPage(seg[1] || 'all', query); }
  else if (seg[0] === 'notification' && seg.length === 2) { section = 'notifications'; content = noticePage(seg[1]); }
  else if (seg[0] === 'focus' && seg.length === 1) { section = 'focus'; content = focusPage(); }
  else content = missing('There is no page at this address.', '/', 'Lists');
  const title = pane === 'home' ? null : (content.querySelector('h1') || content.querySelector('.nav-title'))?.textContent;
  document.title = (title && title !== TITLES[section] ? title + ' · ' : '') + TITLES[section];
  root.replaceChildren(frame(section, content, pane));
  if (pane === 'home') root.firstChild.dataset.list = 'today';
  // The reminder that was just added is brought into view, marked for a moment.
  const added = root.querySelector('.row.added'); state.added = null;
  if (added) added.scrollIntoView({block:'center'});
}

// The phone changes on its own (a reminder fires, a push arrives, the clock moves). The page reads it
// again when it comes back into view and every few seconds, and redraws only when something changed;
// a form being filled in is left alone.
async function poll() {
  if (document.hidden || !state.ready) return;
  const behind = state.behind;
  try { await reread(); } catch { return; }
  const editing = document.querySelector('.form-page') || document.querySelector('dialog[open]');
  // Compared with what is on the page, not with the last reading: a change that arrived while a form or a
  // confirmation was open is drawn once that is over. A page that said it could not read the phone is drawn again too.
  if ((state.stamp !== state.drawn || behind) && !editing) render();
}
document.addEventListener('visibilitychange', poll);
window.addEventListener('focus', poll);
setInterval(poll, 5000);

(async () => {
  try { await connect(); await reread(); render(); }
  catch (e) {
    root.replaceChildren(h('div', {class:'phone'}, h('p', {class:'empty'}, e.code === 'no_session' ?
      'Open this page with the access link the Host printed when it started.' : 'The phone could not be read: ' + e.message)));
  }
})();
