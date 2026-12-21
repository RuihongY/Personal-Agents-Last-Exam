# PaleAir App

PaleAir is an invented airline's booking site for the Environment track: search, booking with a card's preset bank behavior, trip management, changes and cancellations, disruptions with rebooking offers, and check-in. It sells its own flights and flights of a partner airline, Lumora Airways, some of them as PaleAir codeshares. The airline, its airports and its people are invented. Its schedule, fares and fare-brand fees are fitted to values read from public united.com pages on 2026-12-08 ([`data/anchor/`](data/anchor/README.md)), and its web pages follow united.com's page structure; no United name, logo, text or picture is used.

Package version 1.0.0, Core API 1.2.0, runtime 1.6.0. Every person, booking and payment is synthetic; the flights and fares are labeled real, mixed or synthetic in the dataset (see [Evaluation dataset](#evaluation-dataset-2025-to-2026)). See `tools.json` for the 33 Agent tools and their exact inputs and outputs, `schemas/seed.schema.json` for the records, and `schemas/events.schema.json` for the 10 incoming events. The App states every rule on fares, previews and trips, then does what it is told; it never chooses a flight, ranks options or judges whether a trip meets anyone's rules.

## Run locally

Requires Node.js 18 or newer. No package install, account or remote service is needed. From the repository root:

```sh
node --test apps/paleair/tests/business.test.cjs
node apps/paleair/examples/run.cjs
node runtime/cli.cjs verify --app apps/paleair --output .artifacts/paleair.json
```

With only this App folder, run `npm test` and `npm run example` from inside it. To start the App's MCP server for an Agent or for Infra, the public runtime launches `service.cjs --role agent` or `service.cjs --role infra` (see `contribution/contribution.json`).

Two scripts need the whole repository (the public runtime and, for the second, Mail 1.3.0), so `app:verify` does not run them:

```sh
node apps/paleair/tests/mcp.cjs             # loading, time boundaries and access rules over real MCP
node apps/paleair/tests/mail-delivery.cjs   # notices to real Mail through Messaging
```

Their results, with the verifier report, are indexed in [`evidence/README.md`](evidence/README.md), which also holds the delivery evidence index.

Generated files are checked by the tests. After editing a generator, run:

```sh
node apps/paleair/scripts/build-contracts.cjs   # tools.json, seed/event/state schemas, contribution.json
node apps/paleair/scripts/import-anchor.cjs     # data/anchor/united-2026-12.json from the values read on united.com
node apps/paleair/scripts/calibrate.cjs         # data/anchor/calibration.json, the network fitted to the anchor
node apps/paleair/scripts/build-fixture.cjs     # fixtures/minimal.json, its copies in examples/task-data/, contribution/dataset.json
node apps/paleair/scripts/generate-dataset.cjs  # data/seed.json, clock.json, dataset.json, catalog.json
node apps/paleair/scripts/coverage-report.cjs   # data/coverage.json and data/coverage.md
```

Each of these takes `--check`, which fails if its output is out of date.

## Web pages

PaleAir also has web pages for a person. The public Host (`runtime/web/server.cjs`) serves them from `gui/`, and they call only the 33 Agent tools, through the Host's MCP bridge, so the pages and an Agent see and change the same trips. The pages follow the usual flow of an airline site: search, fares, review and pay, trips, seats, changes, cancellation, offers, check-in, flight status and account. They use PaleAir's own name, logo and wording; no United Airlines name, logo, picture or text is used. The photographs of the destinations and aircraft are openly licensed and credited on the page that shows them ([`gui/public/photos/`](gui/public/photos/README.md)).

### Open the pages

From the repository root (Node.js 18 or newer; the Host needs no package install):

```sh
node runtime/web/server.cjs --app paleair --registry apps/paleair.registry.json --run paleair-demo --port 8791
```

The Host prints `Open http://127.0.0.1:8791/#access=...`. Open that link: its access token signs the browser in to this run, and the page then removes it from the address bar. Without the link, the page explains how to open it. The run loads the evaluation dataset; its clock starts on Mon, Feb 15, 2027, 8:00 AM Harbor City time and moves only through Infra (`env.advance_time`). State is kept under `.state/` by run name, so a new `--run` name gives a fresh copy. Changes made over MCP in the same run (by an Agent or an Infra event) appear on an open page within 8 seconds.

### Pages

| Page | Address | What a person does there |
| --- | --- | --- |
| Home | `/` | Search flights (one-way or round trip, 1 to 9 travelers), look up flight status, start check-in, find a trip |
| Flight results | `/flights?from=HBC&to=PNR&depart=2027-02-20&travelers=1` | Compare flights and their Basic, Standard and Flex fares; sort and filter; open flight details and the fare comparison |
| Review and pay | `/book/review` | Choose travelers, travel credits and a card, review the price, purchase |
| Confirmation | `/trips/{id}/confirmation` | See the ticketed (or on-hold) booking and what to do next |
| My trips | `/trips` | Upcoming and past trips; find a trip by confirmation number |
| Trip details | `/trips/{id}` | Flights, seats, tickets, checked bags, special services, ticket corrections, split a booking, receipts, notices |
| Seats | `/trips/{id}/seats` | Choose or swap seats on each flight |
| Change flight | `/trips/{id}/change` | Find another date, preview the itemized price, confirm |
| Cancel | `/trips/{id}/cancel` | Review the refund or credit, then cancel |
| PaleAir's offer | `/trips/{id}/offer` | After a schedule change or a canceled flight: keep the new time, move to a listed flight, or cancel for a refund |
| Check-in | `/trips/{id}/checkin` | Check travelers in when the window is open; boarding passes |
| Flight status | `/status?flight=PA216&date=2027-02-20` | Departure, arrival, gate and delays |
| Account | `/account` | Saved travelers, payment methods, travel credits, notice settings |

The layout, components, wording and interaction rules (two steps for anything that charges or refunds, lost answers, races with an Agent, live updates, focus and accessibility) are specified in [`gui/DESIGN.md`](gui/DESIGN.md).

### Screenshots, workflow sequences and the layout comparison

- **Page states:** captured by `scripts/gui-screenshots.cjs` on a synthetic run at desktop, tablet and phone widths; all files and the manifest (commit, browser, viewport, run and clock) are in [`evidence/gui/`](evidence/gui/).
- **Ordered workflow sequences:** `scripts/gui-demos.cjs` walks each of the six workflows step by step, with its cancel, refused and stale cases, and records the page's MCP calls and the stored trip after each outcome: [`evidence/demos/`](evidence/demos/README.md).
- **Layout comparison:** `gui-layout-compare` scores six pages against the matching united.com pages (average 0.70, pass mark 0.50), and records the eight pages united.com shows only after a purchase or sign-in as N/A, compared by hand with its help pages: [`evidence/layout/`](evidence/layout/README.md).

| Flight results | Review and pay |
| --- | --- |
| ![Flight results from Harbor City to Pine Ridge](evidence/gui/results-desktop.png) | ![Review trip and pay with the price reviewed](evidence/gui/review-desktop.png) |
| **Trip details** | **PaleAir's offer** |
| ![Trip details of a round trip with a delayed flight](evidence/gui/trip-details-desktop.png) | ![PaleAir's offer after a schedule change](evidence/gui/offer-desktop.png) |
| **Change flight** | **Home on a phone** |
| ![Price of a flight change previewed](evidence/gui/change-preview-desktop.png) | ![Home page at phone width](evidence/gui/home-phone.png) |

### Test the pages

From `apps/paleair` (needs the repository's `npm ci` for Playwright; set `PALE_BROWSER_CHANNEL=chrome` to use an installed Chrome):

```sh
npm run test:gui
```

It runs the formatting and Host tests (20), the browser workflows (30: booking, the bank hold, races and lost answers, live updates from MCP and events, time passing, every manage page, phone size) and the design rules on every page at three widths. To refresh the screenshots, from the repository root:

```sh
node apps/paleair/scripts/gui-screenshots.cjs --out apps/paleair/evidence/gui
```

## What the fixture holds

`fixtures/minimal.json` is built by `scripts/build-fixture.cjs`, which runs PaleAir's own tools on an empty account, so every trip, ticket, charge, receipt, refund and credit in it is one the App itself would have written. The same script copies the fixture's seed, binding and policies into `examples/task-data/`, the starting point a Task replaces; [its README](examples/task-data/README.md) shows how to load them with `env.validate_bundle` and `env.load_seed`.

- Network: 12 invented airports in seven IANA time zones (hub HBC, Harbor City, America/Denver), PaleAir (United States, home carrier) and Lumora Airways (Portugal), three aircraft models (Airbus A220-300, Airbus A321neo, De Havilland Dash 8-400) and 36 routes.
- Schedule: 2027-02-15 for 14 days, generated from 102 daily patterns fitted to the united.com anchor (18 city pairs, up to 4 flights a day each way from the hub and 2 between other cities): 1,372 PaleAir flights and 56 Lumora flights, half of them also sold as PaleAir codeshares (`LU402` as `PA7402`). Fares follow the fitted advance-purchase tiers (100, 133, 171 and 171 %), the weekday and a per-flight, per-date spread; seats left per fare vary by flight and date. A Task sets the start date and length (1 to 21 days) and may add explicit flights.
- Connections: at most one, of 45 to 360 minutes. A Task may set `policy.max_connections` to 2 and its own connection window, and may put flights in a `married_group`, so that a connection joins flights only of the same group (or of none); search, booking and changes follow both settings, while PaleAir's own rebooking offers may cross groups. Both are off in the fixture; `tests/connections.test.cjs` turns them on.
- Fare brands, with united.com's published fees: Basic (no changes, no carry-on bag, no seat selection, no value after 24 hours), Standard (no change fee; cancellation gives travel credit with no fee) and Flex (refund to the original payment). Checked bags cost $45 and $55 for the first two and $200 for a third, on every brand (Basic takes at most two). `late_change` and `round_trip_only` are off in the fixture; tests turn them on.
- Account `paleair-ana` (Ana Morales): four saved travelers; three payment labels, one per bank behavior (`pl-visa-4417` approves; `pl-mc-2210` verifies and approves after 90 minutes; `pl-amex-1009` verifies and never answers); three upcoming trips (HBC to PNR round trip on PA218, HBC to ALV on codeshare PA7402, HBC to CVL on PA301 booked 20 hours before the fixture clock); five past trips from 2026 (three flown, two canceled for credit) and two travel credits.
- Clock: `fixtures/clock.json` sets 2027-02-15T08:00:00-07:00.

## Evaluation dataset, 2025 to 2026

`data/` is the delivered evaluation dataset, a data package in the layout Core's loader reads (`seed.json`, `dataset.json`, `catalog.json`, `assets/`, plus `clock.json`). Every loaded record in `data/seed.json` is labeled **real**, **mixed** (real record with filled-in fields named per `env-real-data`) or **synthetic**, stated per source in `data/dataset.json` and counted strictly from `data/seed.json` in `data/coverage.md`:

- **Real (`bts-ontime`, loaded in `data/seed.json`):** 313 real U.S. DOT BTS delays (>= 15 min) and cancellations in `flight_state` across 2025-01 through 2026-08 (CC0-1.0, [`data/anchor/bts-2025-2026.json`](data/anchor/bts-2025-2026.json); every stored field observed).
- **Mixed (`bts-ontime`, loaded in `data/seed.json`):** 1,400 real U.S. DOT BTS operated flights (70/month across 2025-01 through 2026-08 on the 11 domestic anchor routes) with filled-in `fares`, `seats`, aircraft placeholder (`"Unspecified mainline aircraft"` / `"Unspecified regional aircraft"`) and runtime default `gate` (fields not published by BTS On-Time Performance).
- **Mixed (`united-anchor`, loaded in `data/seed.json`):** 589 real nonstop flight observations read from public united.com pages on 2026-12-08 (2026-12 and 2027-01 departures, [`data/anchor/`](data/anchor/README.md)), each with its page URL, read time and page SHA-256; labeled `mixed` because `seats` (all 589 flights), runtime default `gate`, and missing/derived brand `fares` (290 flights without an observed basic fare: 113 with no basic fare shown, 171 with only the lowest economy fare shown, and 6 with no fare shown) are filled in.
- **Synthetic (`calibrated-network` and `generated`):** 101 generated PaleAir flights referenced by past trips and 507 synthetic user trips, tickets, check-ins, payments, credits, offers and disruptions. No generated flight is labeled real or mixed.

Overall, **2,302 of 2,910 loaded records (79.1 %)** are real or mixed (313 real, 1,989 mixed) and **95.2 % of loaded flights** in `data/seed.json` are mixed from real sources, covering 21 of 24 months (2026-09 through 2026-11 fall in BTS's 2–3 month reporting lag) and 600 distinct dates inside 2025–2026.

- **Content:**
  - Account `paleair-ana` with five saved travelers (Sofia is added in February 2025) and 54 trips.
  - 51 trips were booked and flown, changed, disrupted or canceled between January 2025 and December 2026. Three upcoming trips sit in a generated 14-day schedule from 2027-01-11.
  - At the dataset clock (`data/clock.json`, 2027-01-11T08:00:00-07:00), reads show 47 completed, 3 canceled, 1 released hold and 3 ticketed trips.
- **How it was made:** `scripts/generate-dataset.cjs` draws trip plans from a fixed seed (20250101): party, destination, lead time, fare brand, card and its bank behavior, seats, bags, wheelchair requests, voluntary changes, cancellations, delays, schedule changes and flight cancellations with rebooking offers. Times are drawn to the minute, so no interval or clock time recurs as a pattern. It then carries the plans out through PaleAir's own tools and events on a simulated clock, at waking hours, so every record is one the App itself would have written. The output is the same byte for byte on every run; a test checks it.
- **Coverage:** `data/coverage.md` (and `coverage.json`) counts records by month, source and label in America/Denver.
  - Every month of 2025 and 2026 has bookings or departures, and 21 of 24 months carry real loaded flights (2025-01 through 2026-08 from BTS, 2026-12 from united.com). 600 distinct dates carry a loaded record, and no ID repeats.
  - The longest quiet stretch is 15 days (during the BTS publication-lag months).
  - It also reports the generator checks:
    - no repeated value, fixed interval or repeated text above 10 %;
    - generated PaleAir fares and seats left vary by departure time and day.
  - Records dated after 2026-12-31 belong to the three upcoming trips and to anchor observations of January 2027 departures.
- **Size:** 0.93 MiB (979,653 bytes), under the 1 MiB local bundle limit; no asset files. The 15 photographs the GUI shows are listed as sources in `data/dataset.json`, with their license, author and SHA-256, and live in `gui/public/photos/`, not in the dataset.
- **Loading:** through Infra, `env.load_seed` with `data` from `data/seed.json` and `virtual_now` from `data/clock.json`. With PaleAir listed in the runtime registry, `node runtime/core/data-cli.cjs pack paleair apps/paleair/data <out.json>` loads it through Core and runs the data-quality checks. `tests/dataset.test.cjs` loads it, lists and opens trips, reads a receipt and credits, and checks in an upcoming traveler; it also checks the labels, the generator checks, the anchor and calibration files and every photograph's bytes and license.
- **Shorter histories:** a Task that needs the history to stop earlier can run `node scripts/generate-dataset.cjs --until <time> --out <file>`.

## State and time

Every time-based outcome is derived from stored times and the run's virtual clock when a read or write happens: a hold's status, the 24-hour free cancellation, the late-change fee, check-in windows, offer and credit expiry, and whether a segment is `flown` or `no_show`. `env.advance_time` writes no business record. Intervals are half-open: at `expires_at` or `release_at` exactly, the item is already expired or released. Writes use `expected_version` and `request_id`; Core owns receipts, deduplication and audit. Business rejections leave data, version and notifications unchanged.

Two notes for Task authors and graders:

1. **Derived tickets are not in the raw snapshot until a write stores them.** When a card's bank approves a held booking by its preset time, reads show the trip `ticketed` with its charge and receipt, but `env.snapshot` still holds the trip with its `hold` and no charge until the first later write or event on that trip stores them (with `ticketed_at` set to the approval time and the original `bookings.confirm` `request_id`). Grade with PaleAir's read tools, or apply the exported pure function to a snapshot: `require('apps/paleair/plugin.cjs').derive.deriveTrip(data, trip, Date.parse(at))`. Do not read the raw `hold` and `charges` fields as the outcome.
2. **Send `paleair.payment.verified` at or after its `at`.** Core moves the App clock to an event's `at` and rejects an event dated before the App clock (`invalid_event`). A harness that delivers the bank's approval in reaction to the Agent must date the event no earlier than the current App time; an event at or after the hold's `release_at` is too late and is rejected.

## Events and notices

Ten events arrive through Infra's `env.apply_event`: `paleair.seats.sold`, `paleair.fare.changed`, `paleair.schedule.changed`, `paleair.flight.delayed`, `paleair.flight.canceled`, `paleair.gate.changed`, `paleair.payment.verified`, `paleair.offer.issued`, `paleair.offer.expired` and `paleair.credit.expiring`. Events name operating flights (`op-LU402-2027-02-22`), so a delay changes every listing of the flight. `examples/scenario.json` applies a gate change at the fixture clock.

Bookings, changes, cancellations and events write notification records (`ntf-<n>`) with the `email_notices` setting at that moment; the clock alone writes none, so a hold the bank approves or releases is shown in PaleAir but not mailed.

Delivery to Mail is Infra's job after the commit; a booking or change commits whether or not its notice is delivered. Two pieces ship in the package:

- `src/notify-builder.cjs` (also `plugin.notices`), a pure builder from a notification record to Mail's wire message: CloudEvents ID `<account>-e<epoch>-<notification_id>` (for example `paleair-ana-e1-ntf-12`), recipient `person_ref` to the account's owner, `source_object` the trip, and for notices with files the receipt PDF and itinerary ICS rendered with the same functions as `receipts.get` and `itinerary.get`, from the times the notice announced. A record written with `email_notices` off yields no message.
- `scripts/notice-sender.cjs`, the Infra-run sender: it reads records from Infra's own `env.snapshot`, moves Mail's clock to each notice's time, publishes in order through the router's publisher connection, and keeps a per-epoch cursor that advances only on a committed receipt. It never writes into PaleAir.

The package ships unmodified copies of Mail's two wire schemas. `tests/notices.test.cjs` checks the messages against them; `tests/mail-delivery.cjs` delivers to a real Mail instance, including retries, a missing grant and a Mail reset that halts the run.

## Workflow to test map

Business and MCP tests run on the package alone; the web-page tests in `tests/gui-browser.cjs` run each workflow in a real browser over the Host's MCP bridge and check the result over MCP (test names abbreviated); the ordered sequence of each workflow is in [`evidence/demos/`](evidence/demos/README.md).

| Workflow | Tools | Business tests | Web pages: `tests/gui-browser.cjs` |
| --- | --- | --- | --- |
| 1 Search and fare detail | `airports.list`, `carriers.list`, `flights.search`, `fares.get`, `policies.get`, `status.get` | `tests/search.test.cjs`; two connections and married groups in `tests/connections.test.cjs` | "search form and page addresses", "interaction rules, booking", "reload, back, forward and quick navigation", "phone-sized screen" |
| 2 Booking and the bank | `travelers.list`, `bookings.preview`, `bookings.confirm`, `receipts.get` | `tests/booking.test.cjs` | "booking: a one-way Visa booking", "booking: a round trip for two with travel credit", "bank hold", "price and seats change while reviewing", "two browsers race for the last seat", "lost answers and double clicks" |
| 3 Manage a trip | `trips.list`, `trips.get`, `seats.map`, `seats.select`, `bags.set`, `services.request`, `services.cancel`, `travelers.save`, `travelers.remove`, `travelers.correct`, `trips.split`, `alerts.set`, `itinerary.get` | `tests/manage.test.cjs` | "trip details: bags, services and notices", "files", "seats: the map marks window, middle and aisle", "seats: a round trip keeps unsaved seats", "trip details: ticket names corrected", "account", "interaction rules, account" |
| 4 Changes, cancellation, credit | `changes.preview`, `changes.confirm`, `cancel.preview`, `cancel.confirm`, `credits.list` | `tests/changes.test.cjs` | "change flight: search a new date", "change flight: a round trip changes one flight", "cancel", "time passes: the 24-hour window ends during a cancellation", "interaction rules, manage" |
| 5 Disruptions and offers | `offers.list`, `offers.accept`, `offers.decline`; the 10 events | `tests/disruptions.test.cjs` | "disruptions", "offers: a schedule change is kept or moved", "offers: a canceled flight is refunded in full", "time passes: banks approve or holds are released" |
| 6 Check-in | `checkin.complete`, `boardingpass.get` | `tests/travelday.test.cjs` | "check-in", "flight status" |
| Contracts | generated files and the task-data copies, handlers, Mail schema copies, the exported status function, seed validation | `tests/contracts.test.cjs` | |
| Mail notices | wire messages for all 11 notice types against Mail's schemas, file bytes, stable IDs, `email_notices` off | `tests/notices.test.cjs`; real delivery of ticketing, hold, schedule-change, change and cancellation notices in `tests/mail-delivery.cjs` | |
| Dataset | generator and coverage report match `data/`, monthly coverage, real, mixed and synthetic labels, generator checks, the anchor, calibration and photographs, loading and reads | `tests/dataset.test.cjs` | |
| Review fixes | money on split bookings and free cancellations, refunds after PaleAir cancels a flight, offer rules, event checks, name corrections, fare reads, documents, saved travelers, time zones, duplicates, special services | `tests/review-fixes.test.cjs` | |
| Web pages | every tool the pages call, through the Host's MCP bridge | `tests/gui-format.test.cjs`, `tests/gui-host.test.cjs` | the 30 tests, including "access" and "untrusted text"; design rules on every page in `tests/gui-design.cjs` (see [Web pages](#web-pages)) | |
| Real MCP | loading `data/` and `examples/task-data/`, search to booking, clock boundaries, Infra-only operations, stale versions, atomic rejections | `tests/mcp.cjs` | |

Each core example of the approved proposal is a test whose name starts with `W<n> core:`.

## Package map

```text
app.json, package.json       Package identity, entrypoints and scripts
tools.json                   33 Agent tools (generated by scripts/build-contracts.cjs)
service.cjs                  Public MCP launcher (platform-provided entry)
plugin.cjs                   Standard hooks; also exports derive and views for evaluators
src/                         Business logic, one module per workflow, plus derive.cjs (all time-based states)
src/documents/               Deterministic PDF and ICS writers
schemas/                     Seed, state and event schemas, copied public contracts, Mail wire schemas
contribution/                Capabilities, dataset provenance and the (empty) asset catalog
fixtures/                    Small test seed, binding, policies and clock
data/                        Evaluation dataset 2025 to 2026, its provenance and coverage report; anchor/ the united.com values and the calibration
scripts/                     Contract, anchor, calibration, fixture, dataset and coverage generators; the in-process driver; the Infra notice sender; GUI screenshots, workflow sequences and the layout capture
gui/                         Web pages served by the public Host: index.html, app.js, format.mjs, style.css, public/ pictures and photos/ (openly licensed), DESIGN.md
examples/                    run.cjs, the scenario event and task-data/ (replaceable seed, binding and policies)
tests/                       Business tests by workflow, harness, schema validator, verifier cases; real-MCP and Mail scripts; GUI tests (gui-*)
evidence/                    Review index, the reports of the last runs, page screenshots, workflow sequences and the layout comparison
```

## Remaining work

- Human review of the dataset's realism and variation (`data/dataset.json` review status is `pending`).
- The proposal's figures that M4 changed (about 1,372 PaleAir flights per 14 days instead of about 600, the example price, the effort total) are updated in the proposal and wait for the plan to be approved again.

M4 (the united.com anchor, the calibration, the relabeled dataset and the photographs) and M5 (the layout comparison, the N/A records and the ordered workflow sequences) are delivered; see [`evidence/README.md`](evidence/README.md).

The implementation is original PALE code. License: MIT (`LICENSE`), except the photographs in `gui/public/photos/`, which keep their own licenses.
