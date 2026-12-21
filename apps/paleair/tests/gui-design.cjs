'use strict';
// Design rules of gui/DESIGN.md, checked on every page state of the screenshot
// tour (scripts/gui-screenshots.cjs) at a phone, a narrow and a desktop width:
// no sideways scrolling; one h1 and no skipped heading levels; every control
// has an accessible name; errors are alerts; a fare always sits inside its
// flight's row; buttons are large enough to tap; status words, not raw enum
// names; city names are not cut off in the airport selects; pictures have alt
// text; the lines of a list item sit closer together than to the next item; a
// table starts clearly below the text before it; and no page logs a script or
// console error.
//
// Run from the repository root after `npm ci`:
//   node --test apps/paleair/tests/gui-design.cjs
// Set PALE_BROWSER_CHANNEL=chrome to use an installed Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let tour = null, openTour = null, VIEWPORTS = null;
try { ({ openTour, VIEWPORTS } = require(path.join(__dirname, '../scripts/gui-screenshots.cjs'))); } catch { /* reported in before() */ }

// Runs in the page: every rule that can be read from the DOM.
function audit() {
  const out = [];
  const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const where = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '') + ' "' + (e.innerText || e.value || '').trim().slice(0, 40) + '"';
  const scope = document.querySelector('dialog[open]') || document;
  // 1. No sideways scrolling.
  if (document.documentElement.scrollWidth > window.innerWidth + 1) {
    const wide = [...document.querySelectorAll('main *')].filter((e) => visible(e) && e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('.table-scroll'));
    out.push('page is wider than the screen (' + document.documentElement.scrollWidth + ' > ' + window.innerWidth + '): ' + wide.slice(0, 3).map(where).join('; '));
  }
  // 2. One h1; heading levels do not skip.
  const heads = [...document.querySelectorAll('main h1, main h2, main h3, main h4, dialog[open] h2')].filter(visible);
  const h1s = heads.filter((h) => h.tagName === 'H1');
  if (h1s.length !== 1) out.push('expected one h1, found ' + h1s.length);
  let prev = 1;
  for (const h of heads.filter((x) => !x.closest('dialog'))) {
    const lvl = Number(h.tagName[1]);
    if (lvl > prev + 1) out.push('heading skips a level: h' + prev + ' then ' + where(h));
    prev = lvl;
  }
  // 3. Every control has an accessible name.
  const nameOf = (e) => {
    if (e.getAttribute('aria-label')) return e.getAttribute('aria-label');
    const by = e.getAttribute('aria-labelledby');
    if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
    if (e.id) { const l = document.querySelector('label[for="' + CSS.escape(e.id) + '"]'); if (l && l.innerText.trim()) return l.innerText; }
    const wrap = e.closest('label'); if (wrap && wrap.innerText.trim()) return wrap.innerText;
    if (['BUTTON', 'A'].includes(e.tagName)) return e.innerText || e.querySelector('img[alt]')?.alt || e.title;
    return e.title || '';
  };
  for (const e of scope.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab]')) {
    if (!visible(e)) continue;
    if (!String(nameOf(e) || '').trim()) out.push('control without a name: ' + where(e));
  }
  // 4. Error messages are announced.
  for (const e of document.querySelectorAll('.form-error, .page-error')) {
    if (e.classList.contains('status-line') || !e.textContent.trim()) continue;
    if (!e.closest('[role=alert]')) out.push('error not in role=alert: ' + where(e));
  }
  // 5. A fare sits inside its flight's row, on every width.
  for (const c of document.querySelectorAll('.fare-grid .fare-cell')) {
    const row = c.closest('.fare-row');
    if (!row) { out.push('fare outside a flight row: ' + where(c)); continue; }
    const a = c.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (a.top < b.top - 1 || a.bottom > b.bottom + 1 || a.left < b.left - 1 || a.right > b.right + 1) out.push('fare drawn outside its flight row: ' + where(c));
  }
  // 6. Buttons are large enough to tap: 44 px for buttons, 24 px for every other target.
  for (const e of scope.querySelectorAll('.btn')) if (visible(e) && e.getBoundingClientRect().height < 43.5) out.push('button lower than 44 px: ' + where(e));
  for (const e of scope.querySelectorAll('button, select, .fare-cell')) {
    if (!visible(e) || e.closest('.sr-only')) continue;
    const r = e.getBoundingClientRect();
    if (r.height < 24 || r.width < 24) out.push('target smaller than 24 px: ' + where(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
  }
  // 7. Words, not raw status names or ids with underscores.
  const text = document.querySelector('main')?.innerText || '';
  const raw = text.match(/\b[a-z]+_[a-z_]+\b/g);
  if (raw) out.push('raw names shown: ' + [...new Set(raw)].join(', '));
  if (/\bStatus: (scheduled|delayed|departed|arrived|canceled)\b/.test(text)) out.push('flight status shown as a raw word');
  // 8. City names fit in the airport selects.
  for (const s of document.querySelectorAll('select#from, select#to')) {
    if (!visible(s)) continue;
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:' + getComputedStyle(s).font;
    probe.textContent = s.selectedOptions[0]?.textContent || '';
    document.body.append(probe);
    const need = probe.getBoundingClientRect().width + 40;
    probe.remove();
    if (s.getBoundingClientRect().width < need) out.push('airport name cut off in ' + where(s) + ' (' + Math.round(s.getBoundingClientRect().width) + ' px for ' + Math.round(need) + ')');
  }
  // 9. Pictures have alt text (empty for decoration).
  for (const i of document.querySelectorAll('img')) if (!i.hasAttribute('alt')) out.push('image without alt: ' + i.src);
  // 10. The lines of one list item sit closer together than to the next item,
  // so each line reads as part of its own item.
  for (const ul of document.querySelectorAll('main ul, main ol')) {
    const items = [...ul.children].filter((li) => li.tagName === 'LI' && visible(li));
    const parts = items.map((li) => [...li.children].filter(visible).map((c) => c.getBoundingClientRect()));
    for (let i = 0; i + 1 < items.length; i++) {
      const a = parts[i], b = parts[i + 1];
      if (a.length < 2 || !b.length) continue;
      let inner = 0;
      for (let k = 0; k + 1 < a.length; k++) if (a[k + 1].top >= a[k].bottom - 1) inner = Math.max(inner, a[k + 1].top - a[k].bottom);
      const outer = b[0].top - a[a.length - 1].bottom;
      if (outer >= 0 && outer < inner + 4) out.push('list item lines are as far apart as the next item (' + Math.round(inner) + ' px inside, ' + Math.round(outer) + ' px to the next): ' + where(items[i]));
    }
  }
  // 11. A table's first line starts at least 12 px below the text before it.
  for (const t of document.querySelectorAll('main table')) {
    if (!visible(t)) continue;
    const prev = (t.closest('.table-scroll') || t).previousElementSibling;
    const first = t.querySelector('tr > *');
    if (!prev || !visible(prev) || !first) continue;
    const gap = first.getBoundingClientRect().top + parseFloat(getComputedStyle(first).paddingTop) - prev.getBoundingClientRect().bottom;
    if (gap < 12) out.push('table starts ' + Math.round(gap) + ' px below the text before it: ' + where(t));
  }
  return out;
}

test.before(async () => {
  assert.ok(openTour, 'Playwright is not installed: run `npm ci` at the repository root');
  tour = await openTour({ run: 'gui-design' });
});
test.after(async () => { await tour?.close(); });

test('design rules hold on every page at phone, narrow and desktop widths', { timeout: 300000 }, async () => {
  const { page, pages, problems } = tour;
  const failures = [];
  let states = 0;
  for (const [name, , go] of pages) {
    await page.setViewportSize(VIEWPORTS.desktop);
    await go();
    for (const [w, size] of Object.entries(VIEWPORTS)) {
      await page.setViewportSize(size);
      await page.waitForTimeout(100);
      for (const f of await page.evaluate(audit)) failures.push(name + ' @ ' + w + ': ' + f);
      states++;
    }
    await page.setViewportSize(VIEWPORTS.desktop);
  }
  assert.equal(states, pages.length * 3);
  assert.deepEqual(failures, [], failures.length + ' design rule failures');
  assert.deepEqual(problems, [], 'script or console errors');
});
