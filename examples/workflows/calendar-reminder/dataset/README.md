# Notify: 2025-2026 evaluation dataset

The delivered evaluation data of Notify for the coverage window 2025-01-01 to 2026-12-31 (`docs/submission-evidence.md` §3): six fictional people's phones. `apps/notify/fixtures/minimal.json` stays as the smoke fixture; this dataset is separate.

| | |
| --- | --- |
| Phones (seeds) | 6, in Los Angeles, Denver, Chicago (2) and New York (2) time |
| Records | 2,739: 939 reminders (210 anchored to Calendar events, 29 cancelled, some moved), 1,800 notifications (910 from reminders firing, 890 pushes from bank, order, pharmacy, school and transit Apps; 173 arrived silently under Focus or silence; 926 read, 492 dismissed) |
| Coverage | every month of 2025 and 2026; 712 of 730 days have at least one record ([report](../../../../docs/validation/notify-dataset-coverage.md)) |
| Where | `apps/notify/data/` |

## Files

```text
sources.json     public pages read on 2026-11-30: URL, capture time, SHA-256 of the fetched bytes, the facts used
build.cjs        the people and their habits, and the generator that plays each phone's history through Notify
coverage.cjs     loads every seed through Core and counts dates (writes the coverage report with --write)
coverage.json    the last report as data
query.cjs        loads three phones and reads them through the Agent's MCP tools (query-demo.md with --write)
query-demo.md    that transcript

apps/notify/data/
  corpus/<account>.json   {seed, binding}: one phone, loadable with env.load_seed
  dataset.json            pale.dataset.v1 descriptor: collected sources and the generator
  provenance.json         per seed: file hash and record count; per record: type, date, real/mixed/synthetic, sources
```

## How the records are made

`build.cjs` loads each phone into Notify's test harness (the plugin with its seed and tool schemas, `validateSeed` after every step) and plays its history in time order: reminders created ahead of time with `notify.reminder.create` (some with a Calendar anchor), some moved with `notify.reminder.update` or cancelled, each firing with `notify.reminder.fire` when due and arriving delivered or silenced by the phone's Focus windows or silence; pushes from other Apps with `notify.receive` (a CloudEvent in the receiver's push contract, from accounts bound to the owner); the owner marking notifications read (`notify.feed.mark_read`) or dismissing them (`notify.feed.dismiss`); Focus changes (`notify.focus.set`, a student's sleep schedule each semester) and silence (`notify.device.silence`, night shifts and flights). Randomness comes from a fixed seed; `build.cjs --check` fails if the files differ from what it would write.

## What is real

Nobody's real phone is in here. What is real are the dates and rules some reminders follow, from public pages read on 2026-11-30 (`sources.json`, with hashes):

| Source | Used for |
| --- | --- |
| IRS, estimated tax due dates | April 15, June 15, September 15 and January 15, moved past weekends and holidays (2025-06-16): a self-employed parent's payment reminders and two people's filing reminders |
| NIST, daylight saving time | Second Sunday of March, first Sunday of November (2025-03-09, 2025-11-02, 2026-03-08, 2026-11-01): the "Clocks go forward / back tonight" reminders the evening before each change |
| OPM federal holidays 2025-2026 | A nurse's shift-swap reminders before each holiday, a student's bus home before Thanksgiving and Christmas, a retiree's family calls |
| Apple, Set up a Focus on iPhone | Focus windows on a schedule (sleep, work) that silence notifications |

Those reminders and their notifications are labelled mixed (108 records in the window); everything else is synthetic: the people, their routines, the pushes and their reactions.

## Run it

```sh
node examples/workflows/calendar-reminder/dataset/build.cjs --check
node examples/workflows/calendar-reminder/dataset/coverage.cjs --write
node examples/workflows/calendar-reminder/dataset/query.cjs --write
node --test apps/notify/tests/business.test.cjs     # includes: every corpus seed loads and matches its hash
```

To load one phone yourself, pass its `seed` and `binding` to `env.load_seed` with `apps/notify/data/dataset.json` as `bundle.dataset` (its `expected_counts.records` set to that seed's record count), as `coverage.cjs` does.
