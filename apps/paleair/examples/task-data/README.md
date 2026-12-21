# Task data

A replaceable starting point for a Task's PaleAir account. The three files are byte copies of the package fixture: `node scripts/build-fixture.cjs` writes them, and `node scripts/build-fixture.cjs --check` (also run by the business tests) fails when they drift.

| File | Holds | Copy of |
| --- | --- | --- |
| `seed.json` | Ana Morales's PaleAir account: the network and schedule rule, four saved travelers, three payment labels, eight trips and two travel credits | `fixtures/minimal.json` |
| `binding.json` | People `person-ana` and `person-leo`, and the PaleAir account `paleair-ana` owned by `person-ana` | `fixtures/binding.json` |
| `policies.json` | The Agent's tool allow-lists: `scenario` (15 read-only tools) and `sandbox` (all 33 tools) | `fixtures/policies.json` |

## Load

Edit seed, binding and policies together, then check them with `env.validate_bundle` and load them with `env.load_seed`. Both are Infra operations; the Agent connection can call neither. `tests/mcp.cjs` runs these two calls on these files before its other checks.

```js
const bundle = {
  dataset: require('../../contribution/dataset.json'),
  catalog: require('../../contribution/assets.catalog.json'),
  blobs: {},
};
const files = { data: seed, bundle, binding, policies };
await infra.call('env.validate_bundle', files); // status "ok"
const { version } = await infra.call('env.snapshot');
await infra.call('env.load_seed', {
  ...files,
  virtual_now: '2027-02-15T08:00:00-07:00', // fixtures/clock.json
  expected_version: version,
  request_id: 'task-seed',
}); // status "ready"
```

## When you edit

- The seed's `account_id` and `owner_person_id` must name an account in `binding.json`.
- `contribution/dataset.json` declares `expected_counts.records`, the number of trips (8 here). Change it when you add or remove trips, or `env.validate_bundle` returns `invalid_bundle`. PaleAir has no media, so the catalog stays empty and `blobs` is `{}`.
- `plugin.validateSeed` rejects inconsistent records, among them an unbound account, a second home carrier, an unknown time zone, two operating flights for one listing, hold or approval timings on a payment label whose bank approves at once, a trip ID that does not match its record locator, ID counters below the IDs in use and an unknown aircraft model (`tests/contracts.test.cjs`).
- Write trips with PaleAir's own tools, as `scripts/build-fixture.cjs` does, rather than by hand, so that tickets, charges, receipts, refunds and credits stay consistent with each other.
- `virtual_now` sets the App clock. Trips read as on hold, ticketed, flown or no-show from that time; see "State and time" in the package README.
- `examples/scenario.json` is a valid gate change for this seed at the fixture clock. The scenario supplies event content and time; a task runner chooses when to apply it with `env.apply_event`.

## History from 2025 through 2026

For a longer history, load the delivered evaluation dataset the same way: `data/seed.json` as `data`, `data/dataset.json` and `data/catalog.json` in the bundle, the same binding and policies, and `virtual_now` from `data/clock.json` (2027-01-11T08:00:00-07:00). It holds 54 trips for the same account; `tests/mcp.cjs` loads it too. If a Task keeps only part of it, keep the record IDs and update `expected_counts`. Its coverage is in `data/coverage.md`.
