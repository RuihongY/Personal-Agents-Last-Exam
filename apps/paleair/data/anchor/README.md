# The united.com anchor

PaleAir and its airports are invented. Its schedule and fares are fitted to real
values read from public united.com pages on 2026-12-08, as the proposal's M4
asks. This folder holds those values and the fit made from them.

| File | What it is | Made by |
| --- | --- | --- |
| `united-fsr-2026-12-08.txt` | The values written down while each flight results page was open, one block per page. | `extractor.js`, run in the open page |
| `united-terms-2026-12-08.json` | Fees, time limits and rules from 10 published pages, with each page's URL, read time and SHA-256. | written down while each page was open |
| `united-2026-12.json` | Both of the above as one table: every page with its URL, read time and page SHA-256, every nonstop flight observed, and the terms. | `node scripts/import-anchor.cjs` |
| `calibration.json` | PaleAir's schedule, fares, advance-purchase tiers and day-to-day variation, fitted to the table. | `node scripts/calibrate.cjs` |
| `bts-2025-2026.json` | 1,400 real U.S. DOT BTS operated flights (70 per month, 2025-01 through 2026-08, including 293 delays >= 15 min and 20 cancellations) on the 11 domestic anchor routes, loaded directly into `data/seed.json`. | U.S. DOT BTS On-Time Performance (CC0-1.0) |
| `extractor.js` | The script that read each flight results page. | |

`scripts/fixture-data.cjs` turns `calibration.json` into the schedule patterns,
fares and fare-brand fees of the fixture and the dataset. To rebuild everything
after a change here:

```bash
node scripts/import-anchor.cjs && node scripts/calibrate.cjs && node scripts/build-fixture.cjs && npm run dataset
```

Each script also takes `--check`, which fails if its output is out of date.

## What was read and how

- **How and how fast.** One interactive session in a signed-out desktop Chrome
  window, operated page by page through a browser extension (no headless
  browser), from 17:58 to 19:14 UTC. Consecutive flight results page reads were
  spaced by a median of 40 seconds and ranged from 5 seconds to 11.5 minutes
  (691 s): 30 of the 89 gaps were under 30 seconds (for example DEN-PDX at
  18:02:03 and 18:02:10), 38 were 30 to 45 seconds, and 21 were over 45 seconds
  (including pauses after errors). No account, traveler, payment or contact data
  was entered anywhere. When united.com answered "unable to complete your
  request", reading paused and that page was read again; the error page is kept
  as a record.
- **Flight results.** One adult, one way, economy, prices with taxes and fees,
  on 18 routes chosen to match PaleAir's kinds of route: Denver to Portland, San
  Francisco, Chicago O'Hare, Newark, Boston, St. Louis, Wichita, Grand Junction,
  Frankfurt and Flagstaff; San Francisco to Los Angeles and Newark; Newark to
  Boston; Lisbon to Ponta Delgada; and four returns to Denver. Outbound routes
  were read 1, 3, 7, 14, 21 and 45 days ahead (2026-12-09, 12-11, 12-15, 12-22,
  12-29 and 2027-01-22), the returns on 2027-01-22, and Denver to San Francisco
  on each day of the week of 2027-01-11. Denver to Flagstaff and Lisbon to Ponta
  Delgada showed no flights.
- **What a page gives.** For each nonstop flight: departure and arrival times,
  block minutes, flight number, aircraft and operating carrier, and the lowest
  price in each cabin column. On up to five nonstop flights per page, spread over
  the day, the fare panel was opened for its Basic, Standard and Flexible
  economy fares. Connecting itineraries are kept only as a count and the lowest
  price. Cabin columns are stored under generic names (economy, economy extra
  legroom, premium economy, business, first), not United's product names.
- **What is not kept.** No page text, HTML, screenshot, image or branding. Each
  page is identified by its URL, the time it was read and the SHA-256 of its
  HTML at that moment, so the reading can be tied to the page without storing
  it. The raw captures stay on the collecting machine, as the GUI standard
  allows.
- **Read twice.** Denver to Chicago on 2026-12-09 was first read with only its
  first 10 rows loaded, then again in full. The first reading is kept and marked
  `superseded`; only the second is used.
- **Seat counts.** The extractor looks for "seats left" in each fare panel; none
  appeared on the pages read, so the anchor has no seat counts. PaleAir's seats
  per brand stay its own, with the day-to-day spread described below.

## How the network is fitted

Each PaleAir route is paired with the sampled United route closest in distance
and kind (`calibration.json`, `routes`). Where the pair's block time differs, the
fares are scaled by distance (marked *scaled*).

| PaleAir route | United route | Kind | Flights each way per day |
| --- | --- | --- | ---: |
| HBC-PNR | DEN-PDX | hub to large city | 4 |
| HBC-CPM | DEN-SFO | hub to large city | 4 |
| HBC-LKS | DEN-ORD | hub to hub | 4 |
| HBC-SBY | DEN-EWR | hub to hub, coast to coast | 4 |
| HBC-MRK | DEN-BOS | hub to east-coast city | 4 |
| HBC-NBR | DEN-BOS, scaled | hub to east-coast city | 4 |
| HBC-CVL | DEN-STL | hub to mid-size city | 3 |
| HBC-GLN | DEN-ICT | hub to regional airport | 4 |
| HBC-RDF | DEN-GJT | hub to turboprop regional airport | 4 |
| PNR-CPM | SFO-LAX | short coastal route between two spokes | 2 |
| PNR-RDF | SFO-LAX, scaled | short route between two spokes | 2 |
| PNR-SBY | SFO-EWR | transcontinental route between two spokes | 2 |
| SBY-MRK | EWR-BOS | short coastal route between two spokes | 2 |
| CVL-LKS | EWR-BOS, scaled | short route between two spokes | 2 |
| CVL-GLN | EWR-BOS, scaled | short route between two spokes | 2 |
| LKS-NBR | DEN-STL, scaled | medium route between two spokes | 2 |
| HBC-ALV | DEN-FRA | long-haul international, partner-operated | 1 |
| ALV-ICL | SFO-LAX, scaled | partner island route | 1 |

- **Frequency and times.** A route flies as many departures a day as its United
  pair showed 45 days out, up to 4 from the hub and 2 between spokes. Departure
  times are taken at evenly spread points of the pair's own departures, at
  least 30 minutes apart, and no two PaleAir routes on one United pair share a
  time. Each departure takes the block time of the United flight it follows;
  scaled routes keep PaleAir's own block time. Returns follow the sampled return
  route's flights where one was read; otherwise they take their times from a
  similar return and their block time from the outbound median, made longer or
  shorter by the median east-over-west ratio of the four sampled pairs (0.888).
  Existing PaleAir flight numbers stay on the nearest new time.
- **Base fares.** For each brand, the median panel fare on pages 21 or more days
  out, net of PaleAir's own 7.5 % tax and $12.80 segment fee
  (base = (total − 1280) / 1.075), then divided by that lead time's tier.
  Scaled routes multiply by (block ratio)^0.386, the elasticity fitted by
  least squares of log fare on log block time over the domestic pairs.
- **Advance purchase.** Per route, the page's median Standard fare at each lead
  time over the 45-day one; the geometric mean over routes; then PaleAir's four
  tiers (21+, 7 to 20, 3 to 6 and 0 to 2 days), pooling tiers that would make a
  later purchase cheaper: 100 %, 133 %, 171 % and 171 %.
- **Day to day.** Fares move by weekday, from Denver to San Francisco over the
  week of 2027-01-11 (Monday to Sunday 105, 89, 89, 98, 106, 98 and 115 %), and
  by a per-flight, per-date amount within ±9 %, the mean spread observed among
  one page's flights. Each flight keeps its own level against the page median
  (`fare_factor`). Seats per brand move within ±40 % by flight and date.
- **Before November 2026.** united.com publishes no past schedules or fares.
  Earlier flights keep the fitted schedule, and their fares are the fitted fares
  times a stated monthly level: January to December 90, 88, 98, 96, 102, 112,
  116, 106, 94, 97, 100 and 104 % (`SEASON` in `scripts/fixture-data.cjs`,
  recorded in `data/dataset.json`). These flights are labeled synthetic.

## Fare brands and terms

From `united-terms-2026-12-08.json`:

- **Bags.** $45 and $55 for the first two checked bags (United's prepaid online
  prices; $50 and $60 at the airport) and $200 for a third, on every brand.
  PaleAir has no separate airport price.
- **Basic.** No changes; no refund after the free 24 hours; a personal item
  only (no carry-on); no seat choice before check-in.
- **Standard.** Changes and cancellation for a travel credit with no fee; the
  fare difference is paid on a change.
- **Flex.** Refund to the card.
- **24 hours.** Free cancellation for 24 hours after booking.
- **Check-in.** Opens 24 hours before departure.

## Known differences from United

- **24-hour rule.** United waives the fee only for bookings made at least 7 days
  before departure, and only for the whole reservation. PaleAir keeps its
  24-hour rule without the 7-day condition.
- **Basic after 24 hours.** United gives a partial travel credit whose amount the
  page does not state. PaleAir's Basic refunds nothing after 24 hours.
- **Schedule changes.** United rebooks for free after a change of 30 minutes or
  more and refunds after a change of 3 hours (domestic) or 6 hours
  (international). In PaleAir, rebooking and refunds come from the offer each
  event carries, so these thresholds are recorded but not applied.
- **Check-in closing.** United closes 30, 45 or 60 minutes before departure
  (domestic without bags, with bags, international). PaleAir closes 45 minutes
  before every flight.
- **Aircraft.** United's aircraft are not followed: PaleAir keeps its own three
  models, so its seat maps stay the same.
- **ALV-ICL.** No Portuguese island route showed flights (Lisbon to Ponta
  Delgada had none on the date read), so it is fitted to San Francisco to Los
  Angeles, scaled by distance.
- **The holiday peak.** The 14- and 21-day pages fall on 2026-12-22 and 12-29,
  so the 7-to-20-day tier also carries the season.
