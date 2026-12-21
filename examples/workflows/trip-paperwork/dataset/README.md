# Trip paperwork portals: 2025-2026 evaluation dataset

The delivered evaluation data of ConfDesk, VisaSlot and Passage for the coverage window 2025-01-01 to 2026-12-31 (`docs/submission-evidence.md` §3). The small `fixtures/minimal.json` of each App stays as the smoke fixture (task #49's account); this dataset is separate.

| App | Seeds (accounts) | App records | Where |
| --- | --- | --- | --- |
| ConfDesk | 44 author accounts at 14 conferences | 203 | `apps/confdesk/data/` |
| VisaSlot | 10 visa applicants | 60 (consulates and appointments), plus 5,275 slots, 37 visa files and 32 held checks | `apps/visaslot/data/` |
| Passage | 27 students at 6 international offices | 327 | `apps/passage/data/` |

Coverage, counted over the records Core holds after loading: every month of 2025 and 2026 has records in all three Apps, and 493 of the 730 days in the window have at least one record (ConfDesk 105 distinct dates, VisaSlot 459, Passage 89). The full report, by month, App, record type, provenance and source, is [`docs/validation/trip-paperwork-dataset-coverage.md`](../../../../docs/validation/trip-paperwork-dataset-coverage.md).

## Files

```text
sources.json     public pages read on 2026-11-30 (the OpenHolidays lists on 2026-12-16, the Italian law on 4 October on 2026-12-19): URL, capture time, SHA-256 of the fetched bytes, the facts used
cohort.cjs       the fictional people, offices, conferences, trips and visa plans
build.cjs        generator: plays each account's history through the App and writes apps/<app>/data/
coverage.cjs     loads every seed through Core and counts dates (with --write: the coverage report and each App's real-share.md)
coverage.json    the last report as data
query.cjs        loads five seeds and reads them through the Agent's MCP tools (query-demo.md with --write)
query-demo.md    that transcript

apps/<app>/data/
  corpus/<account>.json   {seed, binding}: one account, loadable with env.load_seed
  dataset.json            pale.dataset.v1 descriptor: collected sources and the generator
  provenance.json         per seed: file hash and record count; per record: type, date, real/mixed/synthetic, sources, and the reason it is not real
  real-share.md           real, mixed and synthetic rows by record kind and by month, with the reason for each kind
```

## How the records are made

`build.cjs` loads each account into the App's own test harness (the plugin with its seed and tool schemas, `validateSeed` after every step) and plays its history in time order through the App's Agent tools and Infra events: ConfDesk window opening, preview and confirm, letters, correction requests and corrected letters, the deadline; Passage requests (some pressed twice while in processing) and their processing; VisaSlot slot releases, bookings, moves, applicant cancellations, consulate cancellations, visa files and held appointments. The resulting state is the seed. ConfDesk runs first, then Passage, then VisaSlot, so each visa file holds the actual letter and signature the other two Apps issued (their IDs, names and dates), and the people and dates agree across the three Apps. Randomness (registration numbers, which slots other applicants took, minutes) comes from a fixed seed; `build.cjs --check` fails if the files differ from what it would write.

## What is real

Nothing here is a real person's record; personal histories of this kind are not public. What is real are the rules, prices and dates the records follow, taken from public pages read on 2026-11-30 (around the November 2026 anchor the policy asks for) and listed with their hashes in `sources.json`:

| Source | Used for |
| --- | --- |
| ICCAD 2026 home, registration and visa-letter pages | The ICCAD 2026 conference record: 8-12 November 2026, San Jose Marriott, USD 950 speaker registration per accepted paper, registration from 1 June, author deadline 4 September 2026, papers without a registration removed. Registrations, the removed paper and the desk events of its four authors are labelled mixed. |
| DATE 2027 registration page | The DATE 2027 record: 22-24 March 2027 in Dresden, EUR 769 paper-author rate until 4 February 2027 and EUR 869 after, author payment deadline 16 December 2026 AoE, letters only for fully paid delegates. The opening date is not on the page and is assumed (2 November 2026). |
| German Missions in the U.S.: appointments, business visa, Schengen checklist (April 2025) | The six German missions' names; the competence rule (main destination), appointment requirement and minimum processing time behind the appointment timing; the checklist behind the held checks. |
| BLS International (German visa application centers in the U.S.) notices | Seven dated closures in the window: Washington DC 2025-01-06, Los Angeles 2025-01-09 and 2025-02-28, Houston 2025-01-22, New York, Washington DC and Boston 2026-01-26, New York and Boston 2026-02-23, Miami 2026-11-13 (Miami is not used: no applicant lives there). The eight appointments the consulate cancelled on those days, and the slots closed then, are labelled mixed; the cancellation reasons paraphrase the notices. Notices without a year, or outside the window, are not used. |
| OPM federal holidays 2024-2027 | Passage office calendars, the US registration desks' business calendars and the days with no consulate slots. |
| OpenHolidays public holidays of Germany, France and Italy, 2024-2027 (read on 2026-12-16) | The business calendars of the registration desks in those countries: `build.cjs` computes the nationwide holidays from the statutory rules and stops if they differ from the collected lists. |
| Gazzetta Ufficiale, law 151 of 8 October 2025 (read on 2026-12-19) | 4 October as a national holiday in Italy from 2026, which the OpenHolidays list does not have yet: 2026-10-04 and 2027-10-04 in the Italian desks' calendars. |
| DHS Study in the States; USC, CPP, Colorado State and Vanderbilt travel-signature pages | Signature validity (12 months, 6 on OPT) and the offices' processing times (3, 5, 7 and 10 business days). Every Passage request and signature is labelled mixed with its office's source. |

Everything else is synthetic and labelled so: the people (fictional names, universities and payment cards), their papers and coauthors, the twelve fictional conferences (the WSS, SCDA, WLL, GLDA, ICTR and EADF series in 2025-2027, modeled on the two real ones' structure: early and late author rates, one registration per paper, letters after payment), slot densities (how many appointment times a consulate offers and how many are still open), the French and Italian consulates (named after existing consulates general, not from a collected page), and the public holidays of the European registration desks (computed from each country's statutory rules). Records dated after 2026-11-30, the collection date, are generated and never presented as observed.

## Variety

- ConfDesk: 14 conferences, 34 accounts at EUR desks (Berlin, Munich, Stuttgart, Hamburg, Dresden, Grenoble, Lyon, Turin, Milan) and 10 at USD desks (Chicago, San Jose), each on its local time and holidays; early and late author rates; four papers removed at the deadline; three letters printed with a misspelled surname and corrected.
- VisaSlot: 13 consulates (German, French and Italian) with different slot density and availability; 5,275 slots, of which 4,483 taken by other applicants, 708 open, 35 booked by the applicant and 49 closed; five slots were taken, then released by a cancellation and booked by the applicant; moves; an applicant cancellation; eight appointments cancelled by the consulate on real closure days; 29 appointments held complete and 3 refused (a misspelled letter, a signature that lapses before the return, a hotel booking a night short), each refusal followed by a complete appointment.
- Passage: offices with 3, 5, 7 and 10 business days and 6- and 12-month signatures; 77 requests (50 in the window), students with one to four trips a year, including first-year and OPT students. Requests are sent on every day of the week, 8 of them on a weekend. The office signs 47 on the due date, 15 one business day late, 7 two and 4 three; it never signs early, because Passage refuses that. Four requests sent between 17 and 30 December 2026, for trips in January 2027, are still in processing when the dataset ends.

## Run it

```sh
node examples/workflows/trip-paperwork/dataset/build.cjs --check        # the files are what the generator writes
node examples/workflows/trip-paperwork/dataset/coverage.cjs --write     # load every seed through Core, write the report
node examples/workflows/trip-paperwork/dataset/query.cjs --write        # read five seeds back through the Agent tools
node --test apps/{confdesk,visaslot,passage}/tests/business.test.cjs    # includes: every corpus seed loads and matches its hash
```

To load one account yourself, pass its `seed` and `binding` to `env.load_seed` with the App's `data/dataset.json` as `bundle.dataset` (its `expected_counts.records` set to that seed's record count), as `coverage.cjs` does.
