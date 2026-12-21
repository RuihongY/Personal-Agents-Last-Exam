// Reads one united.com flight results page (choose-flights) into the compact
// lines of united-fsr-2026-12-08.txt. It was pasted into the open page's
// console, one page at a time, while a person browsed: it loads every row,
// opens the fare panel on at most five nonstop flights spread over the day,
// closes it again, and prints
//   #ROUTE date read_at sha256-of-page-HTML
//   H cabin columns | A aircraft codes
//   dep-arr[+1] block flight aircraft-code Basic/Standard/Flexible E.. P.. J.. [op:carrier]
//   C connecting-count min lowest-connecting-price
// It reads the page only: it enters nothing and selects no fare. Cabin column
// names were mapped to generic names when the lines were copied into the repo.
await (async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const txt = (e) => (e ? e.innerText.replace(/\s+/g, ' ').trim() : '');
  const usd = (s) => { const m = /\$([\d,]+)(?:\.(\d\d))?/.exec(s || ''); return m ? m[1].replace(/,/g, '') + (m[2] && m[2] !== '00' ? '.' + m[2] : '') : '-'; };
  const panelIn = (row) => { const a = [...row.querySelectorAll('div, section')].filter((d) => /^Select a fare to continue/.test(d.innerText.trim())); return a.filter((p) => !a.some((q) => q !== p && p.contains(q)))[0] || null; };
  const hm = (s) => { const m = /(\d{1,2}):(\d\d) ([AP])M/.exec(s || ''); if (!m) return '----'; let h = Number(m[1]) % 12 + (m[3] === 'P' ? 12 : 0); return String(h).padStart(2, '0') + m[2]; };
  for (let i = 0; i < 60 && !/unable to complete your request/i.test(document.body.innerText) && !document.querySelector('div[role=row][class*=flightContainer]') && !/no (?:flights|results)|unable to find/i.test(txt(document.querySelector('main')).slice(0, 4000)); i++) await sleep(500);
  await sleep(1000);
  for (let k = 0, last = -1, same = 0; k < 20; k++) { const n = document.querySelectorAll('div[role=row][class*=flightContainer]').length; same = n === last ? same + 1 : 0; if (same >= 2) break; last = n; const all = [...document.querySelectorAll('button')].find((x) => /^Show all flights$/i.test(x.innerText.trim())); if (all) all.click(); window.scrollTo(0, document.body.scrollHeight); await sleep(1200); }
  window.scrollTo(0, 0);
  const rows = [...document.querySelectorAll('div[role=row][class*=flightContainer]')];
  const ns = rows.filter((r) => /NONSTOP/i.test(r.innerText)); const pick = new Set(ns.length <= 5 ? ns : [0, 1, 2, 3, 4].map((i) => ns[Math.round(i * (ns.length - 1) / 4)]));
  const ac = []; const acode = (n) => { let i = ac.indexOf(n); if (i < 0) { ac.push(n); i = ac.length - 1; } return String.fromCharCode(97 + i); };
  const lines = []; const conn = [];
  for (const row of rows) {
    const cells = [...row.querySelectorAll('[role=gridcell]')].filter((c) => c.closest('div[role=row]') === row);
    const info = txt(cells[0] || row);
    const nonstop = /NONSTOP/i.test(info);
    const dur = /Duration (\d+) hours?(?:,? (?:and )?(\d+) minutes?)?/i.exec(info) || /(\d+)H(?:, (\d+)M)?/.exec(info);
    const mins = dur ? Number(dur[1]) * 60 + Number(dur[2] || 0) : '-';
    const pc = cells.slice(1);
    const from = pc.map((c) => (/not available|sold out/i.test(txt(c)) ? 'x' : usd(txt(c))));
    const left = pc.map((c) => { const m = /(\d+) (?:seats? )?left/i.exec(txt(c)); return m ? m[1] : ''; });
    if (!nonstop) { conn.push(from[0]); continue; }
    const f = /Flight Number ([A-Z0-9]{2}) ?(\d+)\. Aircraft (.+?)(?= Details| Flight Number| Operated| Seats| \d+ kg|$)/.exec(info);
    const op = /Operated by (.+?)(?= Details| Flight Number| Seats| \d+ kg| [A-Z]{3} |$)/.exec(info);
    const nd = /\+1 day|next day/i.test(info) ? '+1' : '';
    let fares = '-/-/-'; let fl = '';
    const b = pc[0] && pc[0].querySelector('button');
    if (b && from[0] !== 'x' && pick.has(row)) {
      b.scrollIntoView({ block: 'center' }); b.click();
      let p = null; for (let i = 0; i < 30 && !p; i++) { await sleep(150); p = panelIn(row); }
      if (p) {
        const t = p.innerText; const v = {};
        for (const m of t.matchAll(/Fare option \d+ of \d+\n[^\n]+\n([^\n]+)\n(?:[^\n$]+\n)?(\$[\d,]+(?:\.\d\d)?)/g)) { const k = /basic/i.test(m[1]) ? 'B' : /flex|refundable/i.test(m[1]) ? 'F' : /standard/i.test(m[1]) ? 'S' : m[1]; v[k] = usd(m[2]); }
        fares = [v.B || '-', v.S || '-', v.F || '-'].join('/') + (Object.keys(v).filter((k) => !'BSF'.includes(k)).length ? '?' + Object.keys(v).join(',') : '');
        fl = [...t.matchAll(/(\d+) seats? left/gi)].map((m) => m[1]).join(',');
        b.click(); for (let i = 0; i < 20 && panelIn(row); i++) await sleep(100);
      } else fares = 'nopanel';
    }
    lines.push([hm((/Departing at (\d{1,2}:\d\d [AP]M)/.exec(info) || [])[1]) + '-' + hm((/Arriving at (\d{1,2}:\d\d [AP]M)/.exec(info) || [])[1]) + nd, mins, f ? f[1] + f[2] : '?', f ? acode(f[3].trim()) : '?', fares, 'E' + from[0], 'P' + from[1], 'J' + from[2], (op ? 'op:' + op[1].replace(/ dba United Express/, '') : '') + (left.join('') || fl ? ' L' + left.join(',') + '/' + fl : '')].join(' ').trim());
  }
  const html = document.documentElement.outerHTML;
  const dg = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
  const hash = [...new Uint8Array(dg)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const qs = new URLSearchParams(location.search);
  const heads = [...document.querySelectorAll('[role=columnheader]')].map(txt).filter(Boolean).slice(1).map((h) => h.replace(/[®]/g, '').replace(/ \(.*\)/, '')).join('|');
  const c = conn.filter((x) => x !== 'x').map(Number).sort((a, b) => a - b);
  const out = '#' + qs.get('f') + '-' + qs.get('t') + ' ' + qs.get('d') + ' ' + new Date().toISOString().slice(0, 19) + 'Z ' + hash + '\nH ' + heads + '\nA ' + ac.map((n, i) => String.fromCharCode(97 + i) + ':' + n).join(' | ') + '\n' + lines.join('\n') + '\nC ' + conn.length + ' min ' + (c[0] ?? '-') + '\n';
  window.__paleUA = out;
  return out.length > 990 ? out.slice(0, 990) + '\n…MORE ' + out.length : out;
})()
