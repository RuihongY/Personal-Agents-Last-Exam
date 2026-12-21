# ConfDesk evaluation dataset, 2025-2026

44 author accounts of twelve fictional researchers at 14 conferences (November 2024 to December 2026): submissions and acceptances, author registrations on early and late rates in EUR and USD, payments, invitation letters, three misspelled letters with their correction requests and corrected letters, four papers removed at the deadline, and the Mail notices. ICCAD 2026 and DATE 2027 take their dates, fees, deadline and author rules from their public registration pages; the other twelve conferences are fictional.

- `corpus/<account>.json`: `{seed, binding}` for one account; load it with `env.load_seed`, using `dataset.json` as `bundle.dataset` with `expected_counts.records` set to that seed's record count. 44 seeds, 203 App records.
- `dataset.json`: the `pale.dataset.v1` descriptor (the collected public pages and the generator).
- `provenance.json`: each seed's file hash and record count, and each record's type, date, label (real, mixed or synthetic) and sources. Every row that is not real names its `reason`; the reasons are spelled out at the top of the file.
- [`real-share.md`](real-share.md): the real, mixed and synthetic rows of every record kind for every month, and why each kind is not real.

The files are generated, not edited: [`examples/workflows/trip-paperwork/dataset/`](../../../examples/workflows/trip-paperwork/dataset/README.md) has the cohort, the generator (which plays each history through this App's own tools and events), the source register and the scripts that load every seed through Core and count its dates. Coverage by month, type and source: [`docs/validation/trip-paperwork-dataset-coverage.md`](../../../docs/validation/trip-paperwork-dataset-coverage.md). `fixtures/minimal.json` is still the smoke fixture (task #49's account) and is not part of this dataset.
