# Notify evaluation dataset, 2025-2026

Six fictional people's phones from December 2024 to December 2026: 939 reminders (routines, bills, classes and appointments anchored to Calendar events, and reminders for the real IRS estimated-tax dates, daylight-saving changes and federal holidays), 1,800 notifications (reminders firing, and pushes from bank, order, pharmacy, school and transit Apps), delivered or silenced by Focus schedules and silence, read and dismissed by their owners.

- `corpus/<account>.json`: `{seed, binding}` for one phone; load it with `env.load_seed`, using `dataset.json` as `bundle.dataset` with `expected_counts.records` set to that seed's record count. 6 seeds, 2,739 App records.
- `dataset.json`: the `pale.dataset.v1` descriptor (the collected public pages and the generator).
- `provenance.json`: each seed's file hash and record count, and each record's type, date, label (mixed or synthetic) and sources.

The files are generated, not edited: [`examples/workflows/calendar-reminder/dataset/`](../../../examples/workflows/calendar-reminder/dataset/README.md) has the generator (which plays each history through Notify's own tools and events), the source register and the scripts that load every seed through Core and count its dates. Coverage: [`docs/validation/notify-dataset-coverage.md`](../../../docs/validation/notify-dataset-coverage.md). `fixtures/minimal.json` is still the smoke fixture and is not part of this dataset.
