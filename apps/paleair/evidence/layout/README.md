# Layout comparison with united.com

`gui-layout-compare` (`skills/env/skills/gui-layout-compare/`) measures the six
pages the proposal scores, on PaleAir and on united.com, and compares the
structure the browser laid out: the top bar, columns, the content box, card
grids, list rows and the share of pictures.

**Result: average 0.70 over 6 pairs, pass mark 0.50 → pass** (all six pairs
scored). Open [`report/index.html`](report/index.html) for the two pictures of
each pair side by side with its table; [`layout-compare.txt`](layout-compare.txt)
has the same tables as text. This is a layout result, not App acceptance.

The report marks three pairs to check (`details`, `seats`, `status`), because
each is as alike, or more alike, another reference page than its own (`home`
0.97, `results` 0.84 and `review` 0.76 each match their own reference best).
Each flagged pair was checked, and every pair shows the intended page and state:

- **details:** two of the united.com references are the results page with one
  panel open (details and seats), so the details pair (0.90) measures as alike
  the results reference (0.90) as its own;
- **seats:** united.com shows its seat map without traveler data only inside its
  results page (with all of the results rows and fare cards around it), whereas
  PaleAir chooses seats after booking on a dedicated page with a horizontal
  fuselage cabin, so the results page's rows and fare cards have no counterpart;
- **status:** PaleAir shows a 64 px bar and two columns without standby or
  upgrade lists, which resembles united.com's home page (72 px bar, two columns).

The pictures in the report show each state.

| Pair | Score | PaleAir page and state | united.com page and state | Main differences |
| --- | ---: | --- | --- | --- |
| home | 0.97 | `/`: booking card beside the highlights panel over the Harbor City photo, popular routes strip, and "Explore destinations" feature with city directory | [Home page](https://www.united.com/en/us), signed out, as first loaded | Same two-column hero, dark-navy quick-route band and destination showcase below; minor differences in header height (64 vs 72 px) and picture share (38% vs 42%). |
| results | 0.84 | `/flights?from=HBC&to=PNR&depart=2027-02-20&travelers=1` | [Flight results](https://www.united.com/en/us/fsr/choose-flights?f=DEN&t=PDX&d=2027-01-22&tt=1&sc=7&px=1&taxng=1&newHP=True&clm=7&st=bestmatches), Denver to Portland on 2027-01-22, one adult, one way | PaleAir's fare cells are narrower (205 against 255 px): three fare brands under one cabin instead of three cabins. |
| details | 0.90 | The same results with the first flight's details drawer open across the full row (operating carrier, aircraft and its photo) | The same results with the first flight's economy fare comparison open (Basic, Standard, Flexible) | Both sides are the results page with a full-width drawer open below the first flight row, so the fare cards stay compact (149 vs 180 px). |
| seats | 0.21 | `/trips/trip-T8VV42/seats`: horizontal fuselage seat map (nose on the left, cabin tiers, exits, lavatories, galleys and legend) for a booked flight | The seat map of the first flight, opened from its Seats link on the same results ("for viewing only") | united.com asks for traveler data before its own seat step, and none was entered, so its seat map is read where united.com shows it without that data: inside the results page. PaleAir chooses seats after booking, on its own page, so the results page's rows and fare cards have no counterpart. |
| review | 0.76 | `/book/review?…&brand=standard&out=PA214-2027-02-22`: checkout trip summary bar across the top, Standard fare chosen, destination photo and price summary on the right | After choosing the Standard fare: Traveler Info, the first checkout step, with the search/trip bar, trip and price summary beside an empty traveler form | Both have a top summary strip (177 vs 212 px), two columns (709 vs 739 px) and a right-hand summary box with imagery. |
| status | 0.51 | `/status?flight=PA214&date=2027-02-20`: a flight delayed 50 minutes, with a new gate | [Flight status of UA 1247](https://www.united.com/en/us/flightstatus/details/1247/2026-12-08/DEN/PDX/UA) on 2026-12-08 | united.com lists standby and upgrade passengers as rows; PaleAir has no such lists. |

united.com's pages are not copied: PaleAir keeps its own name, colors, photos and
wording (see [`gui/DESIGN.md`](../../gui/DESIGN.md)), and the comparison is of
structure only.

## Pages with no scored pair

Eight pages cannot be reached on united.com without a real purchase, a real
booking or a signed-in account. As the proposal plans, each is recorded as N/A
with its reason, and is compared by hand with united.com's public help pages for
that step (the GUI standard allows this for manual review, not for scoring).
They are left out of both measurement files.

| PaleAir page | united.com page it follows | Why N/A | Public pages compared by hand (read 2026-12-08) | What the help pages describe, and PaleAir |
| --- | --- | --- | --- | --- |
| Confirmation, `/trips/<id>/confirmation` | Purchase confirmation | Shown only after a real purchase | [Search receipt](https://www.united.com/en/us/receipts) | Receipts are looked up by confirmation number. PaleAir's confirmation shows the confirmation number, whether the trip is ticketed or on hold, and the receipt. |
| My trips, `/trips` | My Trips | Needs a real booking | [My trips (find a trip)](https://www.united.com/en/us/manageres/mytrips) | A trip is found by confirmation number and last name or by signing in. PaleAir lists the account's trips, upcoming and past. |
| Trip details, `/trips/<id>` | Trip details in My Trips | Needs a real booking | [My trips (find a trip)](https://www.united.com/en/us/manageres/mytrips), [Flight changes](https://www.united.com/en/us/fly/travel/trip-planning/flight-change.html) | The trip page is where a trip is changed or canceled. PaleAir's trip details link to change, cancel, seats and check-in, and show bags, services and files. |
| Change flight, `/trips/<id>/change` | Change flight | Needs a real booking | [Flight changes](https://www.united.com/en/us/fly/travel/trip-planning/flight-change.html), [Flexible booking options](https://www.united.com/en/us/fly/travel/trip-planning/flexible-booking-options.html) | No change fee in economy; the fare difference is paid; Basic Economy cannot be changed. PaleAir itemizes the fare difference per flight; Basic has no change. |
| Cancel trip, `/trips/<id>/cancel` | Cancel trip | Needs a real booking | [Refund policy](https://www.united.com/en/us/fly/travel/refund-policy.html), [24-hour booking policy](https://www.united.com/ual/en/us/fly/reservations/refunds/24-hour-booking-policy.html) | Free cancellation for 24 hours after booking; later, a travel credit, or a refund where the fare allows. PaleAir shows the refund or travel credit before the trip is canceled. |
| Airline offer, `/trips/<id>/offer` | Rebooking after a schedule change or cancellation | Appears only on a disrupted real booking | [Schedule change policies](https://www.united.com/en/us/fly/company/schedule-change-policies.html), [Refund policy](https://www.united.com/en/us/fly/travel/refund-policy.html) | Free rebooking after a change of 30 minutes or more; a refund after a significant change. PaleAir's offer lists the new time or cancellation, the alternatives and the deadline. |
| Check-in and boarding pass, `/trips/<id>/checkin` | Check-in and boarding pass | Needs a real booking within 24 hours of departure | [Airport process (check-in times)](https://www.united.com/en/us/fly/travel/airport/airport-process.html) | Check-in opens 24 hours before departure and closes 30 to 60 minutes before. PaleAir opens 24 hours before and closes 45 minutes before every flight. |
| Account, `/account` | Account and travel credits | Needs sign-in | [United travel credits](https://www.united.com/en/us/fly/travel/credit.html) | Future flight credits are found by confirmation number or in the account. PaleAir's account lists saved travelers, payment labels, travel credits and notice settings. |

## How the pages were measured

**The same structure facts on both sides.** Facts version 9: the `FACTS` code of
`layout_facts.py`, unchanged, evaluated in the open page at a 1512 × 772 window
after fonts were ready and the page had settled.

**united.com** (`reference.json`, pictures in `shots-ref/`)

- Read on 2026-12-08 between 19:40 and 19:46 UTC, in the same signed-out
  Google Chrome window and session used for the [anchor](../../data/anchor/README.md),
  operated page by page through a browser extension.
- united.com answers a headless browser with a bot check, so `layout_facts.py`
  could not load it. `FACTS` was evaluated in the open page instead, after a
  1.5-second settle, as the skill describes for states it cannot reach itself.
- Each page's `captured_at`, title and URL are in `reference.json`.
- No account, traveler, payment or contact data was entered.
- The cookie notice was hidden in the page, not accepted.
- The "Sign in for the best experience" suggestion on the status page was closed.
- The pictures were taken at half scale, one window at a time while scrolling
  down. Bars fixed to the window were hidden after the first window so they
  appear once. The windows were stitched into the page's first 2400 px, the part
  the facts cover, so they are 756 px wide. The report scales both sides to the
  same width.
- **Blacked out:**
  - on the home page, the departure airport filled in from the browser's
    location (twice);
  - on the review page, the cart ID;
  - on the status page, the abbreviated passenger names in the standby and
    upgrade lists.
- The home page's "Pick up where you left off" shows two Denver to San Francisco
  searches from the anchor session.

**PaleAir** (`candidate.json`, pictures in `shots-app/`, run details in `candidate-run.json`)

- App commit `5ca050670d60` (PaleAir 1.0.0), the public Host `runtime/web/server.cjs`
  (runtime 1.6.0), Google Chrome 158.0.8127.108 headless, a 1512 × 772 window,
  1200 ms settle, Node 26.3.1.
- **Run:** a fresh synthetic run `layout-compare` on the fixture at Mon, Feb 15,
  2027, 8:00 AM Harbor City time, set up by the tour in
  `scripts/gui-screenshots.cjs`:
  - three trips booked by the Agent over MCP;
  - a delay of 50 minutes with gate B7 on the round trip's outbound flight;
  - a schedule change with PaleAir's offer.
- The seats and status pages need that booked trip and those events, which
  `layout_facts.py --click` cannot set up. So `scripts/layout-candidate.cjs`
  reaches each state the same way, scrolls through the page once so that lazily
  loaded photos load, evaluates `FACTS`, and saves a picture of the first
  2400 px as `layout_facts.py` does.

**Commands**, from the repository root after `npm ci` and
`pip install playwright` (Python 3.9 or newer):

```bash
PALE_BROWSER_CHANNEL=chrome node apps/paleair/scripts/layout-candidate.cjs
```

```bash
cd apps/paleair/evidence/layout && python3 ../../../../skills/env/skills/gui-layout-compare/scripts/layout_compare.py reference.json candidate.json --title "PaleAir and united.com" > layout-compare.txt
```

The second command also writes `report/`. `reference.json` is not rebuilt by a
command: it comes from the reading described above. united.com's pages change
from day to day, so a new reading gives somewhat different facts.
