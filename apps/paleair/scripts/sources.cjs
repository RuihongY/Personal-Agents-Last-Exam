'use strict';
// Provenance entries (pale.dataset.v1 sources) shared by data/dataset.json and
// contribution/dataset.json: the U.S. DOT BTS historical operated flights, the
// united.com anchor, the network calibrated to it, and the photographs the GUI
// shows.
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const anchor = require('../data/anchor/united-2026-12.json');
const bts = require('../data/anchor/bts-2025-2026.json');
const calibration = require('../data/anchor/calibration.json');
const photos = require('../gui/public/photos/photos.json');
const { SEASON, VARIATION } = require('./fixture-data.cjs');

const times = [...anchor.pages.map((p) => p.collected_at), ...anchor.terms.map((t) => t.collected_at)].sort();
const read = anchor.pages.filter((p) => p.status === 'ok' && !p.superseded);
const dates = read.map((p) => p.date).sort();

function btsSource() {
  const delayed = bts.flights.filter((f) => f.status === 'delayed').length;
  const canceled = bts.flights.filter((f) => f.status === 'canceled').length;
  const btsDates = bts.flights.map((f) => f.date).sort();
  return {
    source_id: 'bts-ontime',
    kind: 'reused',
    description: 'Historical operated flights loaded directly into data/seed.json (schedule.flights and flight_state): ' +
      bts.flights.length + ' United Airlines (UA) and SkyWest Airlines (OO) nonstop flights across 2025-01 through 2026-08 (' +
      btsDates[0] + ' to ' + btsDates[btsDates.length - 1] + ', 70 per month) on the 11 U.S. domestic routes matched by the anchor, including ' +
      delayed + ' real delays (>= 15 min) and ' + canceled + ' real cancellations from ' + bts.source.agency + ' ' + bts.source.dataset + '. ' +
      'Retrieved from ' + bts.source.mirror_url + ' (' + bts.source.file + ', SHA-256 ' + bts.source.file_sha256 + ', originally ' + bts.source.upstream_url + '). ' +
      'Stored in data/anchor/bts-2025-2026.json. The ' + (delayed + canceled) + ' delay/cancellation flight_state records are labeled real (all stored fields come from BTS). The ' + bts.flights.length + ' schedule.flights records are labeled mixed: dates, carriers, flight numbers, routes, scheduled departure times and durations are observed BTS records, while fares, seat counts, aircraft placeholders ("Unspecified mainline aircraft" / "Unspecified regional aircraft") and runtime default gates (none published by BTS On-Time Performance) are filled in for schema and booking/status compatibility. BTS publishes with a 2-3 month lag, so 2026-09 through 2026-11 were not yet in the release.',
    uri: bts.source.mirror_url,
    license: bts.source.license,
    usage: 'permitted',
    collection: {
      method: bts.source.selection,
      collected_at: bts.source.retrieved_at,
    },
    generation: null,
  };
}

function anchorSource() {
  return {
    source_id: 'united-anchor',
    kind: 'collected',
    description: 'Observed flights loaded directly into data/seed.json (schedule.flights, labeled mixed) and used to calibrate the PaleAir network: public united.com pages read on ' + anchor.source.collected_on + '. ' +
      read.length + ' flight results pages on ' + anchor.routes.length + ' routes for departures from ' + dates[0] + ' to ' + dates[dates.length - 1] +
      ' (one adult, one way, prices with taxes and fees), giving ' + read.reduce((n, p) => n + p.nonstops.length, 0) +
      ' nonstop flight observations, and ' + anchor.terms.length + ' pages of published fees, time limits and rules. ' +
      'Values only (departure and arrival times, block minutes, flight numbers, aircraft, operating carrier, fares, fees and limits), each with its page URL, read time and the SHA-256 of the page HTML, in data/anchor/united-2026-12.json; the values as written while each page was open are in data/anchor/united-fsr-2026-12-08.txt and united-terms-2026-12-08.json. ' +
      'No page text, image, branding or account data is stored. Loaded flight records are labeled mixed because united.com flight results pages do not publish remaining seat counts (generated on all 589 flights) or gates (runtime default), and 290 of the 589 flights had no observed basic fare (113 showed no basic fare, 171 showed only the lowest economy fare on the results row, and 6 showed no fare, so missing brand fares are derived or populated from calibrated route fares); united.com publishes no past schedules or fares.',
    uri: 'https://www.united.com',
    license: 'Factual values only (times, prices, fees and limits); no united.com text, images or branding is stored or redistributed.',
    usage: 'permitted',
    collection: {
      method: anchor.source.method + ' Pages were read from ' + times[0] + ' to ' + times[times.length - 1] + '.',
      collected_at: times[0],
    },
    generation: null,
  };
}

function calibratedSource() {
  return {
    source_id: 'calibrated-network',
    kind: 'synthetic',
    description: 'The invented PaleAir network fitted to the united.com anchor; all generated PaleAir flights are labeled synthetic. ' +
      'Each PaleAir route is paired with the sampled United route closest in distance and kind: its daily frequency, departure times and block time follow that route, and its Basic, Standard and Flex base fares are the median fares observed 21 or more days out, net of the 7.5 % tax and the $12.80 segment fee, scaled by distance where the pair differs. ' +
      'Advance-purchase multipliers are the geometric mean over routes of the fare at each lead time against 21 days out; fares vary by weekday as observed on one route over seven days, and by flight and date within the spread observed among a page\'s flights. ' +
      'The fare brands take United\'s published bag fees, change fee and 24-hour rule. Before November 2026 fares are the calibrated fares times a stated monthly level, since no past fares are published. The aircraft stay PaleAir\'s own.',
    uri: null,
    license: 'MIT',
    usage: 'permitted',
    collection: null,
    generation: {
      method: 'fitted to the anchor by a script, then expanded into the schedule by the fixture generator',
      tool: 'scripts/calibrate.cjs',
      tool_version: '1.0.0',
      seed: VARIATION.key,
      parameters: {
        anchor: 'data/anchor/united-2026-12.json',
        output: 'data/anchor/calibration.json',
        route_pairs: calibration.routes.map((r) => r.route + ' ~ ' + r.anchor + (r.scaled ? ' (scaled by distance)' : '')),
        flights_per_day: calibration.routes.reduce((n, r) => n + r.outbound.length + r.inbound.length, 0),
        advance_percent_by_days_before: Object.fromEntries(calibration.advance.tiers.map((t) => [t.min_days + '+', t.percent])),
        distance_elasticity: calibration.distance_elasticity.used,
        weekday_percent_mon_to_sun: VARIATION.weekday_percent,
        fare_spread_percent: VARIATION.fare_spread_percent,
        seat_spread_percent: VARIATION.seat_spread_percent,
        seasonal_fare_percent_by_month_before: { before: SEASON.from, jan_to_dec: SEASON.percent_by_month },
        labels: {
          real: 'bts-ontime flight_state delay and cancellation updates loaded into data/seed.json (all fields observed)',
          mixed: 'bts-ontime flights (filled-in fares, seats, aircraft placeholder, runtime gate) and united-anchor flights (filled-in seats, runtime gate, and unobserved fares on 290 flights)',
          synthetic: 'generated PaleAir network flights and every person, booking and payment',
        },
      },
    },
  };
}

function photoSources() {
  return photos.photos.map((p) => ({
    source_id: 'photo-' + p.photo_id,
    kind: 'reused',
    description: (p.kind === 'aircraft' ? 'Photo of the ' + p.aircraft + ' shown by the GUI' : 'Destination photo for ' + p.airport + ' shown by the GUI') +
      ': "' + p.title + '" by ' + p.author + ', resized to ' + p.width + ' x ' + p.height + ' (' + p.bytes + ' bytes, SHA-256 ' + p.sha256 + '), gui/public/photos/' + p.file + '. ' +
      p.description + (p.credit_required ? ' Credited in the GUI.' : ''),
    uri: p.source_url,
    license: p.license + (p.license_url ? ' (' + p.license_url + ')' : ''),
    usage: 'permitted',
    collection: { method: 'Downloaded one at a time from Wikimedia Commons, checked at full size for landmarks, text and airline markings, and resized.', collected_at: p.collected_on + 'T12:00:00Z' },
    generation: null,
  }));
}

module.exports = { btsSource, anchorSource, calibratedSource, photoSources, ROOT };
