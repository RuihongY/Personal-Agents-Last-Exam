#!/usr/bin/env node
'use strict';
// Fits PaleAir's invented network to the united.com anchor
// (data/anchor/united-2026-12.json) and writes data/anchor/calibration.json,
// which scripts/fixture-data.cjs builds the schedule, fares and fare-brand
// rules from. Everything here is deterministic: the same anchor gives the same
// calibration.
//
//   node scripts/calibrate.cjs          write the calibration
//   node scripts/calibrate.cjs --check  fail if it differs
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.resolve(__dirname, '..', 'data', 'anchor');
const ANCHOR_FILE = path.join(DIR, 'united-2026-12.json');
const OUT = path.join(DIR, 'calibration.json');

// PaleAir's tax rule (pricing.cjs), used in reverse on United's prices, which
// include taxes: base = (total - segment fee) / (1 + tax).
const TAX_BASIS_POINTS = 750;
const SEGMENT_FEE_CENTS = 1280;

// Each PaleAir city pair, the sampled United route closest to it in distance
// and kind, and the most departures PaleAir flies each way (hub routes from
// Harbor City up to four, routes between two spokes up to two, partner routes
// one). Return flights take their times from `back`, a sampled return of the
// same route, or else from `back_like`, a sampled return of a similar route,
// or else from the anchor route's other departures; `keep_back` keeps PaleAir's
// own return time where no return was sampled. `scaled` pairs keep PaleAir's own
// block times, which differ from the anchor's, and their fares scale by
// distance. Two PaleAir routes that share an anchor take different departures.
const PAIRS = [
  { route: 'HBC-PNR', anchor: 'DEN-PDX', back: 'PDX-DEN', cap: 4, kind: 'hub to large city' },
  { route: 'HBC-CPM', anchor: 'DEN-SFO', back: 'SFO-DEN', cap: 4, kind: 'hub to large city' },
  { route: 'HBC-LKS', anchor: 'DEN-ORD', back: 'ORD-DEN', cap: 4, kind: 'hub to hub' },
  { route: 'HBC-SBY', anchor: 'DEN-EWR', back: 'EWR-DEN', cap: 4, kind: 'hub to hub, coast to coast' },
  { route: 'HBC-MRK', anchor: 'DEN-BOS', back_like: 'EWR-DEN', cap: 4, kind: 'hub to east-coast city' },
  { route: 'HBC-NBR', anchor: 'DEN-BOS', back_like: 'EWR-DEN', cap: 4, kind: 'hub to east-coast city', scaled: true },
  { route: 'HBC-CVL', anchor: 'DEN-STL', back_like: 'ORD-DEN', cap: 4, kind: 'hub to mid-size city' },
  { route: 'HBC-GLN', anchor: 'DEN-ICT', back_like: 'ORD-DEN', cap: 4, kind: 'hub to regional airport' },
  { route: 'HBC-RDF', anchor: 'DEN-GJT', back_like: 'SFO-DEN', cap: 4, kind: 'hub to turboprop regional airport' },
  { route: 'PNR-CPM', anchor: 'SFO-LAX', cap: 2, kind: 'short coastal route between two spokes' },
  { route: 'PNR-RDF', anchor: 'SFO-LAX', cap: 2, kind: 'short route between two spokes', scaled: true },
  { route: 'PNR-SBY', anchor: 'SFO-EWR', cap: 2, kind: 'transcontinental route between two spokes' },
  { route: 'SBY-MRK', anchor: 'EWR-BOS', cap: 2, kind: 'short coastal route between two spokes' },
  { route: 'CVL-LKS', anchor: 'EWR-BOS', cap: 2, kind: 'short route between two spokes', scaled: true },
  { route: 'CVL-GLN', anchor: 'EWR-BOS', cap: 2, kind: 'short route between two spokes', scaled: true },
  { route: 'LKS-NBR', anchor: 'DEN-STL', cap: 2, kind: 'medium route between two spokes', scaled: true },
  { route: 'HBC-ALV', anchor: 'DEN-FRA', keep_back: true, cap: 1, kind: 'long-haul international, partner-operated', partner: true },
  // united.com sells no Lisbon-Azores flights (LIS-PDL showed none), so the
  // partner's island route follows the closest short route sampled.
  { route: 'ALV-ICL', anchor: 'SFO-LAX', cap: 1, kind: 'partner island route; no Portuguese sample, closest short route', partner: true, scaled: true },
];

// PaleAir's flights before calibration: [number, origin, destination, local
// departure, block minutes, extra listings]. Calibration keeps each number on
// the new departure closest to its old time, so flights keep their names; the
// old block time is PaleAir's own distance for scaled pairs.
const BEFORE = [
  ['PA214', 'HBC', 'PNR', '07:10', 165], ['PA216', 'HBC', 'PNR', '11:25', 165], ['PA218', 'HBC', 'PNR', '16:40', 165], ['PA220', 'HBC', 'PNR', '20:05', 165],
  ['PA215', 'PNR', 'HBC', '06:30', 150], ['PA217', 'PNR', 'HBC', '10:45', 150], ['PA219', 'PNR', 'HBC', '15:10', 150], ['PA221', 'PNR', 'HBC', '19:20', 150],
  ['PA301', 'HBC', 'CVL', '14:10', 130], ['PA305', 'HBC', 'CVL', '17:20', 130], ['PA302', 'CVL', 'HBC', '07:00', 150], ['PA306', 'CVL', 'HBC', '13:40', 150],
  ['PA410', 'HBC', 'SBY', '08:05', 220], ['PA414', 'HBC', 'SBY', '14:30', 220], ['PA411', 'SBY', 'HBC', '07:15', 260], ['PA415', 'SBY', 'HBC', '16:50', 260],
  ['PA420', 'HBC', 'MRK', '09:20', 230], ['PA421', 'MRK', 'HBC', '15:45', 270],
  ['PA430', 'HBC', 'NBR', '12:10', 235], ['PA431', 'NBR', 'HBC', '18:05', 275],
  ['PA350', 'HBC', 'LKS', '08:40', 140], ['PA354', 'HBC', 'LKS', '18:15', 140], ['PA351', 'LKS', 'HBC', '07:30', 150], ['PA355', 'LKS', 'HBC', '12:50', 150],
  ['PA360', 'HBC', 'GLN', '13:05', 95], ['PA361', 'GLN', 'HBC', '15:50', 100],
  ['PA510', 'HBC', 'RDF', '07:45', 85], ['PA514', 'HBC', 'RDF', '16:20', 85], ['PA511', 'RDF', 'HBC', '10:05', 90], ['PA515', 'RDF', 'HBC', '19:00', 90],
  ['PA230', 'HBC', 'CPM', '09:55', 150], ['PA234', 'HBC', 'CPM', '18:40', 150], ['PA231', 'CPM', 'HBC', '07:20', 140], ['PA235', 'CPM', 'HBC', '13:25', 140],
  ['PA610', 'PNR', 'CPM', '12:30', 70], ['PA611', 'CPM', 'PNR', '15:10', 70],
  ['PA620', 'PNR', 'RDF', '09:40', 90], ['PA621', 'RDF', 'PNR', '13:15', 95],
  ['PA630', 'PNR', 'SBY', '08:00', 310], ['PA631', 'SBY', 'PNR', '17:30', 370],
  ['PA710', 'SBY', 'MRK', '11:00', 55], ['PA711', 'MRK', 'SBY', '13:20', 55],
  ['PA720', 'CVL', 'LKS', '10:30', 65], ['PA721', 'LKS', 'CVL', '14:45', 65],
  ['PA730', 'CVL', 'GLN', '16:10', 50], ['PA731', 'GLN', 'CVL', '18:20', 50],
  ['PA740', 'LKS', 'NBR', '09:10', 130], ['PA741', 'NBR', 'LKS', '13:30', 150],
  ['LU402', 'HBC', 'ALV', '16:30', 595, ['PA7402']], ['LU403', 'ALV', 'HBC', '11:20', 640, ['PA7403']],
  ['LU210', 'ALV', 'ICL', '08:15', 130], ['LU211', 'ICL', 'ALV', '11:40', 120],
];

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const n = v.length; return n ? (n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2) : null; };
const geomean = (xs) => Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length);
const round = (x, places) => Math.round(x * 10 ** places) / 10 ** places;
const toBase = (totalCents) => (totalCents - SEGMENT_FEE_CENTS) / (1 + TAX_BASIS_POINTS / 10000);
const TZ = { HBC: -7, PNR: -8, CPM: -8, RDF: -7, CVL: -6, GLN: -6, LKS: -6, SBY: -5, MRK: -5, NBR: -5, ALV: 0, ICL: -1, DEN: -7, PDX: -8, SFO: -8, ORD: -6, EWR: -5 };

const anchor = JSON.parse(fs.readFileSync(ANCHOR_FILE, 'utf8'));
// A route and date read twice counts once, from its later reading.
const read = anchor.pages.filter((p) => p.status === 'ok' && !p.superseded);
const pagesOf = (route) => read.filter((p) => p.route === route);
// Flights United sells under its own number (its regional partners included);
// another airline's own flight listed on the page is left out.
const own = (f) => !f.operated_by || !/^(JetBlue|Alaska|Delta|American|Southwest)/.test(f.operated_by);
const panel = (p, brand) => p.nonstops.filter(own).map((f) => f.fares_cents && f.fares_cents[brand]).filter((x) => x != null);
const pageStandard = (p) => median(panel(p, 'standard'));

// How each flight's price sits against its page: the lowest economy price over
// the page's median of it; on the first pages read, which did not record that
// price, the Standard fare over the page's median Standard fare.
function relativePrices(p) {
  const fs_ = p.nonstops.filter(own);
  const low = fs_.filter((f) => typeof f.lowest_cents.first_column === 'number');
  if (low.length >= 2) {
    const m = median(low.map((f) => f.lowest_cents.first_column));
    return low.map((f) => [f.flight, f.lowest_cents.first_column / m]);
  }
  const m = pageStandard(p);
  return m ? fs_.filter((f) => f.fares_cents && f.fares_cents.standard != null).map((f) => [f.flight, f.fares_cents.standard / m]) : [];
}

// 1. Advance purchase. For each route, the page's median Standard fare at each
// lead time over the 45-day one; the geometric mean over routes gives one ratio
// per lead time. The 14- and 21-day pages fall on 2026-12-22 and 12-29, in the
// holiday peak, so those two ratios carry the season as well.
const LEADS = [1, 3, 7, 14, 21, 45];
function advance() {
  const perRoute = [];
  for (const route of anchor.routes) {
    const byLead = {};
    for (const p of pagesOf(route)) {
      if (!LEADS.includes(p.days_before)) continue;
      const s = pageStandard(p);
      // A complete page replaces a partial one for the same lead time.
      if (s != null && (!(p.days_before in byLead) || p.complete)) byLead[p.days_before] = s;
    }
    if (!byLead[45]) continue;
    perRoute.push({ route, ratios: Object.fromEntries(LEADS.filter((l) => byLead[l]).map((l) => [l, byLead[l] / byLead[45]])) });
  }
  const observed = LEADS.map((l) => {
    const rs = perRoute.filter((r) => r.ratios[l]).map((r) => r.ratios[l]);
    return { days_before: l, ratio: round(geomean(rs), 3), routes: rs.length };
  });
  // PaleAir's four tiers: 21+ days, 7-20, 3-6 and 0-2. Each tier's level is
  // the geometric mean of the lead times it covers, over the 21+ tier. Then
  // adjacent tiers that would make a later purchase cheaper are pooled.
  const at = (l) => observed.find((o) => o.days_before === l).ratio;
  const t21 = geomean([at(21), at(45)]);
  const raw = [
    { min_days: 21, level: 1 },
    { min_days: 7, level: geomean([at(7), at(14)]) / t21 },
    { min_days: 3, level: at(3) / t21 },
    { min_days: 0, level: at(1) / t21 },
  ];
  const blocks = raw.map((r) => ({ members: [r.min_days], level: r.level, weight: 1 }));
  for (let i = 0; i < blocks.length - 1;) {
    if (blocks[i].level > blocks[i + 1].level) {
      const a = blocks[i];
      const b = blocks[i + 1];
      blocks.splice(i, 2, { members: [...a.members, ...b.members], level: (a.level * a.weight + b.level * b.weight) / (a.weight + b.weight), weight: a.weight + b.weight });
      if (i > 0) i--;
    } else i++;
  }
  const tiers = [];
  for (const b of blocks) for (const m of b.members) tiers.push({ min_days: m, percent: Math.round(b.level * 100) });
  return {
    per_route: perRoute.map((r) => ({ route: r.route, ratios: Object.fromEntries(Object.entries(r.ratios).map(([k, v]) => [k, round(v, 3)])) })),
    observed,
    tiers_before_pooling: raw.map((r) => ({ min_days: r.min_days, percent: Math.round(r.level * 100) })),
    tiers,
  };
}

function tierPercent(tiers, days) {
  for (const t of tiers) if (days >= t.min_days) return t.percent;
  return tiers[tiers.length - 1].percent;
}

// 2. Base fares. Each brand's median over the route's pages 21 or more days
// out (PaleAir's 100 % tier), from a tax-included total to a base fare.
function routeFares(route, tiers) {
  const out = {};
  for (const brand of ['basic', 'standard', 'flexible']) {
    const vals = [];
    for (const p of pagesOf(route)) {
      if (p.days_before < 21) continue;
      const v = median(panel(p, brand));
      if (v != null) vals.push(toBase(v) * 100 / tierPercent(tiers, p.days_before));
    }
    out[brand] = vals.length ? median(vals) : null;
  }
  return out;
}

// 3. Distance. The slope of log Standard base fare on log block time over the
// domestic anchor routes: how fares scale with distance.
function elasticity(tiers) {
  const pts = [];
  for (const route of anchor.routes) {
    const ps = pagesOf(route);
    if (!ps.length || /FRA|PDL/.test(route)) continue;
    const f = routeFares(route, tiers).standard;
    const block = median(ps.flatMap((p) => p.nonstops.filter(own).map((n) => n.block_minutes)));
    if (f && block) pts.push({ route, block_minutes: block, standard_base_cents: Math.round(f), x: Math.log(block), y: Math.log(f) });
  }
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const slope = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return { fitted: round(slope, 3), used: round(Math.min(1, Math.max(0.2, slope)), 3), points: pts.map(({ x, y, ...rest }) => rest) };
}

// 4. Time of day and day to day: each anchor flight's price over its page's,
// averaged over the pages; the weekday factors from a week of pages on one
// route; the spread, twice the mean distance of a flight's price from its
// page's median.
function flightFactors(route) {
  const byNumber = {};
  for (const p of pagesOf(route)) for (const [n, r] of relativePrices(p)) (byNumber[n] = byNumber[n] || []).push(r);
  return Object.fromEntries(Object.entries(byNumber).map(([k, v]) => [k, geomean(v)]));
}

function weekdays() {
  const WEEK = 'DEN-SFO';
  const days = pagesOf(WEEK).filter((p) => p.date >= '2027-01-11' && p.date <= '2027-01-17');
  const byDow = {};
  for (const p of days) byDow[new Date(p.date + 'T12:00:00Z').getUTCDay()] = pageStandard(p);
  const iso = [1, 2, 3, 4, 5, 6, 0];
  if (iso.some((d) => byDow[d] == null)) throw new Error('The weekday series on ' + WEEK + ' is incomplete.');
  const mean = iso.reduce((s, d) => s + byDow[d], 0) / 7;
  return {
    route: WEEK, dates: days.map((p) => p.date).sort(),
    standard_cents_monday_to_sunday: iso.map((d) => byDow[d]),
    percent: iso.map((d) => Math.round(byDow[d] / mean * 100)),
  };
}

function spread() {
  const ds = [];
  for (const p of read) {
    const rs = relativePrices(p).map((x) => x[1]);
    if (rs.length >= 3) ds.push(rs.reduce((t, r) => t + Math.abs(r - 1), 0) / rs.length);
  }
  return { pages: ds.length, percent: Math.round(Math.min(50, (ds.reduce((t, d) => t + d, 0) / ds.length) * 100 * 2)) };
}

// 5. Schedule. A route flies as many departures a day as the anchor's 45-day
// page lists (a January day off the holiday peak), up to the cap, spread over
// the day: the middle one of each of that many equal parts of the list. A
// departure within ten minutes of one another PaleAir route on the same anchor
// already took is skipped, and the gap is filled from the anchor's other
// complete pages; only when those run out may two routes share a time, as
// flights do in a hub's banks. One route's own departures stay at least 30
// minutes apart.
const taken = new Map();
function choose(route, cap, { use = 'out', operatedBy = false, count = null } = {}) {
  const ps = pagesOf(route).filter((p) => p.complete !== false);
  if (!ps.length) return null;
  const order = [...ps].sort((a, b) => (b.days_before === 45) - (a.days_before === 45) || b.days_before - a.days_before);
  const key = route + '|' + use;
  const used = taken.get(key) || [];
  const listed = (p) => {
    const fs_ = p.nonstops.filter(operatedBy ? () => true : own);
    return operatedBy && fs_.some((f) => f.operated_by) ? fs_.filter((f) => f.operated_by) : fs_;
  };
  const target = count != null ? count : Math.min(cap, listed(order[0]).length);
  const all = order.flatMap((p) => listed(p).map((f) => ({ ...f, date: p.date, primary: p === order[0] })));
  const byTime = (a, b) => minutes(a.departs) - minutes(b.departs);
  const apart = (list, f, gap) => list.every((g) => Math.abs(minutes(g.departs) - minutes(f.departs)) >= gap);
  const free = (f) => used.every((u) => Math.abs(u - minutes(f.departs)) >= 10);
  // The 45-day page's free departures, spread over the day.
  const primary = [];
  for (const f of all.filter((x) => x.primary && free(x)).sort(byTime)) if (apart(primary, f, 30)) primary.push(f);
  let pick = primary.length >= target
    ? Array.from({ length: target }, (_, i) => primary[Math.floor((i + 0.5) * primary.length / target)])
    : [...primary];
  // Then free departures from other days, then any.
  for (const pass of [free, () => true]) {
    for (const f of all) {
      if (pick.length >= target) break;
      if (pass(f) && apart(pick, f, 30)) pick.push(f);
    }
  }
  pick.sort(byTime);
  taken.set(key, [...used, ...pick.map((f) => minutes(f.departs))]);
  return pick;
}

// Keeps each old flight number on the closest new departure; the others take
// the next free numbers of the route's series.
function number(dir, departures, usedNumbers) {
  const old = BEFORE.filter((b) => b[1] === dir[0] && b[2] === dir[1]);
  const left = departures.map((d, i) => ({ i, t: minutes(d.departs) }));
  const out = new Array(departures.length);
  for (const o of [...old].sort((a, b) => minutes(a[3]) - minutes(b[3]))) {
    if (!left.length) break;
    const t = minutes(o[3]);
    left.sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t) || a.t - b.t);
    out[left.shift().i] = { number: o[0], listings: [o[0], ...(o[5] || [])] };
  }
  const carrier = old[0][0].slice(0, 2);
  let next = Math.max(...old.map((o) => Number(o[0].slice(2))));
  for (let i = 0; i < out.length; i++) {
    if (out[i]) continue;
    do next += 2; while (usedNumbers.has(carrier + next));
    usedNumbers.add(carrier + next);
    out[i] = { number: carrier + next, listings: [carrier + next] };
  }
  return out;
}

function build() {
  const adv = advance();
  const tiers = adv.tiers;
  const el = elasticity(tiers);
  const usedNumbers = new Set(BEFORE.map((b) => b[0]));
  // Block time heading east over heading west, from the sampled returns.
  const samples = [];
  for (const pr of PAIRS.filter((x) => x.back)) {
    const out = median(pagesOf(pr.anchor).flatMap((p) => p.nonstops.filter(own).map((f) => f.block_minutes)));
    const ret = median(pagesOf(pr.back).flatMap((p) => p.nonstops.filter(own).map((f) => f.block_minutes)));
    const [o, d] = pr.anchor.split('-');
    const outEast = TZ[d] > TZ[o];
    samples.push({ outbound: pr.anchor, outbound_minutes: out, back: pr.back, back_minutes: ret, east_over_west: round(outEast ? out / ret : ret / out, 3) });
  }
  const eastOverWest = round(median(samples.map((x) => x.east_over_west)), 3);

  const routes = [];
  for (const pr of PAIRS) {
    const [a, b] = pr.route.split('-');
    const outPick = choose(pr.anchor, pr.cap, { operatedBy: pr.route === 'HBC-ALV' });
    const before = BEFORE.filter((x) => x[1] === a && x[2] === b);
    const beforeBack = BEFORE.filter((x) => x[1] === b && x[2] === a);
    const ownBlock = median(before.map((x) => x[4]));
    const ownBack = median(beforeBack.map((x) => x[4]));
    const anchorBlock = median(outPick.map((f) => f.block_minutes));
    const distance = pr.scaled ? (ownBlock / anchorBlock) ** el.used : 1;
    const fares = routeFares(pr.anchor, tiers);
    const factors = flightFactors(pr.anchor);
    const outbound = outPick.map((f) => ({
      departs: f.departs, minutes: pr.scaled ? ownBlock : f.block_minutes,
      fare_factor: round(factors[f.flight] || 1, 3), anchor_flight: f.flight, anchor_date: f.date,
    }));
    // Return block times: sampled, or PaleAir's own for scaled pairs, or the
    // outbound's made longer or shorter by direction.
    const backRatio = TZ[a] > TZ[b] ? eastOverWest : TZ[b] > TZ[a] ? 1 / eastOverWest : 1;
    const derivedBack = pr.scaled ? ownBack : Math.round(median(outbound.map((d) => d.minutes)) * backRatio / 5) * 5;
    let inbound;
    let backSource;
    if (pr.back || pr.back_like || !pr.keep_back) {
      const src = pr.back || pr.back_like || pr.anchor;
      // Prices follow the flight only where it flies this route's own return or
      // its anchor; a similar route lends its times, not its prices.
      const backFactors = pr.back_like ? {} : flightFactors(src);
      inbound = choose(src, pr.cap, { use: pr.back ? 'back' : pr.back_like ? 'like' : 'out', count: outbound.length }).map((f) => ({
        departs: f.departs, minutes: pr.back ? f.block_minutes : derivedBack,
        fare_factor: round(backFactors[f.flight] || 1, 3), anchor_flight: f.flight, anchor_date: f.date,
      }));
      backSource = pr.back ? 'sampled return route ' + src : pr.back_like ? 'departure times of ' + src + ', a sampled return of a similar route' : 'other departure times of ' + src;
    } else {
      inbound = beforeBack.map((x) => ({ departs: x[3], minutes: derivedBack, fare_factor: 1, anchor_flight: null, anchor_date: null }));
      backSource = 'PaleAir\'s own return time (no return sampled)';
    }
    const brand = (cents) => (cents == null ? null : Math.round(cents * distance / 100) * 100);
    const nOut = number([a, b], outbound, usedNumbers);
    const nBack = number([b, a], inbound, usedNumbers);
    routes.push({
      route: pr.route, anchor: pr.anchor, kind: pr.kind, scaled: Boolean(pr.scaled), partner: Boolean(pr.partner),
      return_times: backSource,
      own_block_minutes: pr.scaled ? ownBlock : null,
      distance_factor: round(distance, 3),
      base_fares_cents: { basic: brand(fares.basic), standard: brand(fares.standard), flex: brand(fares.flexible) },
      outbound: outbound.map((d, i) => ({ ...nOut[i], ...d })),
      inbound: inbound.map((d, i) => ({ ...nBack[i], ...d })),
    });
  }
  return {
    format: 'paleair.calibration.v1',
    anchor: 'data/anchor/united-2026-12.json',
    tax: { basis_points: TAX_BASIS_POINTS, segment_fee_cents: SEGMENT_FEE_CENTS, note: 'United prices include taxes; base fares are recovered with PaleAir\'s own tax rule: base = (total - segment fee) / 1.075.' },
    advance: adv,
    distance_elasticity: el,
    block_east_over_west: { ratio: eastOverWest, samples },
    weekday: weekdays(),
    fare_spread: spread(),
    routes,
  };
}

const out = JSON.stringify(build(), null, 2) + '\n';
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== out) { console.error(path.relative(process.cwd(), OUT) + ' is out of date; run node scripts/calibrate.cjs'); process.exit(1); }
  console.log('calibration up to date');
} else {
  fs.writeFileSync(OUT, out);
  console.log('wrote ' + path.relative(process.cwd(), OUT));
}
