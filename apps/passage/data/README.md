# Passage evaluation dataset, 2025-2026

27 students (fictional) at six international offices whose processing times (3, 5, 7, 10 business days) and signature validity (12 months, 6 on OPT) follow real university and DHS pages, with OPM holiday calendars: 77 travel signature requests, their signatures and Mail notices, from 2024 to December 2026. The requests are sent on every day of the week (8 on a weekend); the office signs 47 on the due date and 26 one to three business days after it, and 4 requests sent in the second half of December 2026 are still in processing when the dataset ends.

- `corpus/<account>.json`: `{seed, binding}` for one account; load it with `env.load_seed`, using `dataset.json` as `bundle.dataset` with `expected_counts.records` set to that seed's record count. 27 seeds, 327 App records.
- `dataset.json`: the `pale.dataset.v1` descriptor (the collected public pages and the generator).
- `provenance.json`: each seed's file hash and record count, and each record's type, date, label (real, mixed or synthetic) and sources. Every row that is not real names its `reason`; the reasons are spelled out at the top of the file.
- [`real-share.md`](real-share.md): the real, mixed and synthetic rows of every record kind for every month, and why each kind is not real.

The files are generated, not edited: [`examples/workflows/trip-paperwork/dataset/`](../../../examples/workflows/trip-paperwork/dataset/README.md) has the cohort, the generator (which plays each history through this App's own tools and events), the source register and the scripts that load every seed through Core and count its dates. Coverage by month, type and source: [`docs/validation/trip-paperwork-dataset-coverage.md`](../../../docs/validation/trip-paperwork-dataset-coverage.md). `fixtures/minimal.json` is still the smoke fixture (task #49's account) and is not part of this dataset.
