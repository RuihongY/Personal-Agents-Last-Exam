#!/usr/bin/env node
'use strict';
// Turns the united.com capture into data/anchor/united-2026-12.json, the real
// anchor PaleAir's schedule and fares are calibrated against. The inputs are
// values only, written while the pages were open:
//   data/anchor/united-fsr-2026-12-08.txt    one block per flight results page,
//                                            in the format extractor.js prints
//   data/anchor/united-terms-2026-12-08.json published fees, limits and rules
// No page text is stored: each page is kept as its URL, the time it was read
// and a SHA-256 of the page HTML at that moment.
//
//   node scripts/import-anchor.cjs          write the anchor JSON
//   node scripts/import-anchor.cjs --check  fail if it differs
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.resolve(__dirname, '..', 'data', 'anchor');
const FSR = path.join(DIR, 'united-fsr-2026-12-08.txt');
const TERMS = path.join(DIR, 'united-terms-2026-12-08.json');
const OUT = path.join(DIR, 'united-2026-12.json');
const COLLECTED_ON = '2026-12-08';

function fsrUrl(from, to, date) {
  return 'https://www.united.com/en/us/fsr/choose-flights?f=' + from + '&t=' + to + '&d=' + date +
    '&tt=1&sc=7&px=1&taxng=1&newHP=True&clm=7&st=bestmatches';
}
function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
function hhmm(s) {
  if (!/^\d{4}$/.test(s)) throw new Error('Bad time ' + s);
  return s.slice(0, 2) + ':' + s.slice(2);
}
function dollars(s) {
  if (s === '-') return null;
  if (!/^\d+(\.\d\d)?$/.test(s)) throw new Error('Bad price ' + s);
  return Math.round(Number(s) * 100);
}
// A column's lowest price: cents, 'not_available', or null when not recorded.
function fromPrice(token, letter) {
  if (token === undefined) return null;
  if (token[0] !== letter) throw new Error('Expected ' + letter + ' price, got ' + token);
  const v = token.slice(1);
  return v === 'x' ? 'not_available' : dollars(v);
}

function parseFlight(line, aircraft) {
  const m = /^(\d{4})-(\d{4})(\+1)? (\d+) ([A-Z0-9]{2}\d+) ([a-z?]) (\S+)((?: [EPJ]\S+)*)(?: op:(.+))?$/.exec(line);
  if (!m) throw new Error('Cannot read flight line: ' + line);
  const [, dep, arr, plus, block, number, code, fares, prices, op] = m;
  const tokens = prices.trim().split(' ').filter(Boolean);
  const byLetter = Object.fromEntries(tokens.map((t) => [t[0], t]));
  let fareCents = null;
  if (fares !== '-/-/-') {
    const parts = fares.split('/');
    if (parts.length !== 3) throw new Error('Bad fares ' + fares);
    fareCents = { basic: dollars(parts[0]), standard: dollars(parts[1]), flexible: dollars(parts[2]) };
  }
  const depMin = Number(dep.slice(0, 2)) * 60 + Number(dep.slice(2));
  const arrMin = Number(arr.slice(0, 2)) * 60 + Number(arr.slice(2));
  return {
    departs: hhmm(dep),
    arrives: hhmm(arr),
    arrives_next_day: Boolean(plus) || arrMin < depMin,
    block_minutes: Number(block),
    flight: number,
    aircraft: aircraft[code] || null,
    operated_by: op ? op.trim() : null,
    fares_cents: fareCents,
    lowest_cents: { first_column: fromPrice(byLetter.E, 'E'), second_column: fromPrice(byLetter.P, 'P'), third_column: fromPrice(byLetter.J, 'J') },
  };
}

function parsePages(text) {
  const pages = [];
  let page = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    if (line[0] === '#') {
      const m = /^#([A-Z]{3})-([A-Z]{3}) (\d{4}-\d\d-\d\d) (\S+Z) ([0-9a-f]{64})$/.exec(line);
      if (!m) throw new Error('Bad page header: ' + line);
      page = {
        route: m[1] + '-' + m[2], origin: m[1], destination: m[2], date: m[3],
        days_before: daysBetween(COLLECTED_ON, m[3]),
        url: fsrUrl(m[1], m[2], m[3]), collected_at: m[4], page_sha256: m[5],
        status: 'ok', complete: true, columns: [], nonstops: [], connecting: null, notes: [],
        _aircraft: {},
      };
      pages.push(page);
      continue;
    }
    if (!page) throw new Error('Line before any page: ' + line);
    const tag = line[0];
    const rest = line.slice(2);
    if (tag === 'H' && line[1] === ' ') page.columns = rest.split('|').map((s) => s.trim()).filter(Boolean);
    else if (tag === 'A' && line[1] === ' ') {
      for (const part of rest.split(' | ')) {
        const m = /^([a-z]):(.+)$/.exec(part.trim());
        if (m) page._aircraft[m[1]] = m[2].trim();
      }
    } else if (tag === 'C' && line[1] === ' ') {
      const m = /^(\d+) min (\S+)$/.exec(rest);
      if (!m) throw new Error('Bad connecting line: ' + line);
      page.connecting = { count: Number(m[1]), lowest_cents: m[2] === '-' ? null : dollars(m[2]) };
    } else if (tag === 'N' && line[1] === ' ') {
      page.status = /no flights/i.test(rest) ? 'no_flights' : 'error';
      page.notes.push(rest);
    } else if (tag === 'X' && line[1] === ' ') {
      page.complete = false;
      page.notes.push(rest);
    } else if (tag === 'Z' && line[1] === ' ') page.notes.push(rest);
    else if (/^\d{4}-\d{4}/.test(line)) {
      const f = parseFlight(line, page._aircraft);
      // A flight number seen again on the same page is the next night's
      // departure listed at the end; it does not leave on this date.
      if (page.nonstops.some((g) => g.flight === f.flight)) page.notes.push('dropped a second listing of ' + f.flight + ' (next day)');
      else page.nonstops.push(f);
    } else throw new Error('Cannot read line: ' + line);
  }
  for (const p of pages) {
    delete p._aircraft;
    if (p.status !== 'ok') { p.complete = false; p.nonstops = []; p.connecting = null; }
  }
  // A route and date read again later (a partial reading, then a complete one)
  // counts once, from the later reading; the earlier one is kept, marked.
  for (const p of pages) {
    p.superseded = p.status === 'ok' && pages.some((q) => q !== p && q.status === 'ok' && q.route === p.route && q.date === p.date && q.collected_at > p.collected_at && (q.complete || !p.complete));
  }
  return pages;
}

function build() {
  const pages = parsePages(fs.readFileSync(FSR, 'utf8'));
  const terms = JSON.parse(fs.readFileSync(TERMS, 'utf8'));
  const routes = [...new Set(pages.map((p) => p.route))];
  return {
    format: 'paleair.anchor.v1',
    source: {
      site: 'united.com',
      collected_on: COLLECTED_ON,
      method: 'Public pages read in one interactive session in a signed-out desktop Chrome window, operated page by page through a browser extension (no headless browser); consecutive page reads were spaced by a median of 40 seconds (range 5 seconds to 11.5 minutes; 30 of 89 gaps were under 30 seconds, 38 were 30 to 45 seconds, and 21 were over 45 seconds including pauses after errors); the flight results pages were read with data/anchor/extractor.js. No account, traveler or payment data was entered.',
      currency: 'USD',
      prices: 'One adult, one way, taxes and fees included, as shown on the page.',
      kept: 'Values only: times, block minutes, flight numbers, aircraft, operating carrier, prices and the stated fees and limits. Each page is identified by its URL, the time it was read and a SHA-256 of its HTML at that time; no page text is stored.',
      superseded: 'A page marked superseded was read again later for the same route and date; only the later reading is used.',
      fares: 'fares_cents holds the three United Economy fares (Basic, Standard, Flexible) from the fare panel, opened on at most five nonstop flights per page; null means the panel was not opened; a null fare means the page did not offer it. lowest_cents holds the lowest price shown in each cabin column, named in columns.',
    },
    routes,
    pages,
    terms,
  };
}

const out = JSON.stringify(build(), null, 2) + '\n';
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== out) { console.error(path.relative(process.cwd(), OUT) + ' is out of date; run node scripts/import-anchor.cjs'); process.exit(1); }
  console.log('anchor up to date');
} else {
  fs.writeFileSync(OUT, out);
  const data = JSON.parse(out);
  const ok = data.pages.filter((p) => p.status === 'ok' && !p.superseded);
  console.log('wrote ' + path.relative(process.cwd(), OUT) + ': ' + data.routes.length + ' routes, ' + data.pages.length + ' pages (' + ok.length + ' read and used), ' +
    ok.reduce((n, p) => n + p.nonstops.length, 0) + ' nonstop flights, ' + data.terms.length + ' term pages');
}
