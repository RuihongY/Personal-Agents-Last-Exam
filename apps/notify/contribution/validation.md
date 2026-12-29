# Notify v1 validation

First runnable version for the approved plan in [#191](https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/191) (plan approval recorded at commit `466d0f2`; the proposal file is unchanged since review at `97b957f`).

## Versions and commands

Notify 1.0.0, public runtime 1.6.0, Core API 1.2.0, Calendar 1.3.0 (reference App, read-only). Run locally on macOS with Node v26.7.0 after merging `main` on 2026-11-27. These local results are separate from the official `public-runtime (18)`, `public-runtime (22)` and `base-runtime-compatibility` checks, which run only after a maintainer approves the App runtime validation run for the commit. From the repository root:

| Command | Result |
| --- | --- |
| `node --test apps/notify/tests/business.test.cjs` | 24/24 tests pass |
| `node apps/notify/examples/run.cjs` | Two due reminders fired in order: 17:30 delivered, 23:00 silenced by Sleep focus |
| `node runtime/cli.cjs verify --app apps/notify --output .artifacts/notify.json` | `passed: true`, 38 checks, business and event-example stages passed |
| `npm run example:calendar-reminder` | `passed: true`, 26 checks over real MCP and Messaging |
| `node apps/notify/build/schemas.cjs --check`, `node runtime/sdk/sync.cjs --check`, `node runtime/build-contracts.cjs --check` | No drift |
| `npm test` | 22/22 stages pass (Notify does not change any existing App or the runtime) |
| `npm run test:web` | 5/5 pass |
| `node apps/notify/tests/browser.cjs` (Chrome 158 through the pinned Playwright 1.56.1) | 58/58 checks pass (rerun 2026-12-15): every page and control, read back over MCP; add, saved and reload with one reminder by its ID; a save whose answer or following read is lost, including the Host's HTTP 400 when it loses the phone's reply; a cancel shown after the page had read the phone again; no script error or failed request |

The pages are exercised by `apps/notify/tests/browser.cjs` on a dataset phone (see the [GUI evidence](../evidence/README.md)); the table's results were rerun on 2026-12-02 after merging `main`.

## Approved deliverables → evidence

| Planned deliverable | Evidence |
| --- | --- |
| `apps/notify/` package: 8 Agent tools, reminder state machine, focus and silence at `ctx.virtual_now`, feed store, fire and push handlers, GUI | `tools.json`, `src/`, `gui/`; verifier report |
| Business tests for every transition and error: create, update, cancel; fire when due, early, twice, after cancel; silenced inside focus or silence; push received, read, dismissed | `tests/business.test.cjs` (23 tests, including overnight focus windows, a daylight-saving change, Calendar-anchor arithmetic with fractional seconds, Calendar IDs kept exactly as Calendar returns them, fire-event IDs for the longest reminder IDs and for a literal ID shaped like a shortened one, an Edit form that leaves the fire time out, the page showing times in the device time zone, seed invariants, the seed's planned counts, diagnostics and renderer escaping) |
| Example seed: one owner, a weekday focus schedule, reminders tied to Calendar events, past feed items | `fixtures/minimal.json`: Sleep and Work focus; 5 reminders (one Calendar-anchored and delivered, one silenced inside Work focus, one cancelled, two scheduled); 6 past feed items from 3 sources (the two fired reminders, `order-notifier` and `bank-alerts`, both bound to the owner). A business test checks these counts; reset restores the seed exactly (verifier). |
| Push receive contract `urn:pale:push-payload:1` in `messaging.receives`, plus a publish-only test sender | `schemas/push-payload.schema.json`, `schemas/router-message.schema.json`, `contribution/contribution.json`; sender in `examples/workflows/calendar-reminder/publisher/` |
| Calendar workflow example: create an event, a reminder 15 minutes before, advance time, fire, read the feed; repeat inside focus to see `silenced` | `examples/workflows/calendar-reminder/run.cjs` |
| Real MCP connections to Calendar and Messaging; receiver-side evidence for push; a rejected push for an unbound recipient; no Calendar state changed | Same workflow: router receipt and the stored feed item; `recipient_unavailable` for an unknown account; `receiver_rejected` / `permission_denied` for an unbound sender with the feed unchanged; Calendar snapshot equality |
| Permissions: the Agent cannot fire reminders or change focus | Workflow checks 1–3; verifier checks that every `env.*` operation is denied to the Agent |

## Interfaces adjusted to runtime 1.6.0

Scope and workflows are as approved. Two interface details in the plan could not run on the pinned runtime; both were raised in the automated review on #191 before approval, and v1 uses the supported paths:

1. **User-side operations are Infra events, not tools.** Core 1.2 gives package tools only to the Agent role, and the Web Host connects as the Agent. So `focus.set`, `silence_until` and `feed.dismiss` are the events `notify.focus.set`, `notify.device.silence` and `notify.feed.dismiss`, and `notify.feed.read` records that the owner opened a notification (the Agent's own `notify.feed.mark_read` stays a tool), applied by a user harness through `env.apply_event`. The Agent can read them with `notify.focus.get` but cannot change them.
2. **No `notify.reminder.due` management query.** The Infra connection exposes only Core's fixed lifecycle operations. A runner reads `data.reminders` from `env.snapshot` and uses the package helper `src/due.cjs` to select due reminders and build stable `notify.reminder.fire` events.
## Implementation notes

- **Calendar anchor.** As planned, the Agent resolves the event with `calendar.get`; `notify.reminder.create` takes its reference (`calendar_account_id`, `calendar_event_id`), its start (`event_start`) and `minutes_before` as flat optional fields, and the stored record keeps them as one `anchor`. A Calendar-anchored reminder keeps its original time when the event moves (open question 1 in the proposal).
- **Registry.** `registry.notify.json` assembles Notify with Calendar for the workflow and the Web Host. `apps.registry.json` is unchanged because `runtime/tests/clock.test.cjs` expects exactly seven Apps there; adding Notify to it is a maintainer decision.

## Delivery evidence (docs/submission-evidence.md)

`docs/submission-evidence.md` was added to `main` after this plan was approved. Where #191 stands on each section:

1. **GUI.** Rebuilt on 2026-12-02 to the [GUI standard](../../../docs/gui-standard.md) (#348), as the review asked. Notify now has its own routed site (`gui/site/`) instead of the shared list-and-detail shell: a phone's Reminders, Notification Centre and Focus, with a page per workflow, drawn app icons and a dataset phone's two years of history. [`evidence/README.md`](../evidence/README.md) has Apple's own pictures of the same screens beside Notify at phone size (375×812), the implementation run, and an ordered demonstration with a screenshot, what persists after a reload and an MCP readback per step. The demonstration is `tests/browser.cjs` (38 checks in Chrome: every page and control, refusals, an edit that keeps the time and the Calendar event, cancel with its way back, mark read, Focus and a fired reminder appearing without a reload, a write after the phone changed, direct addresses, Back and Forward, phone and desktop width, the read-only profile; it fails on a script error or failed request). **Layout (`gui-layout-compare`, #319): N/A for every page**, with the reasons in the evidence index: Reminders and the Lock Screen are native, the web version of Reminders shows only a sign-in page, and ntfy's web feed is empty for a guest. `notify.focus.get` gained `now`, the phone's current time, which the pages need. **Follow-up of 2026-12-13** (review comment on `aa20471`): the lists screen, an open list and New Reminder were restyled against Apple's pictures of the same states (each pair in the evidence page is labelled native mobile or desktop, and qualitative); and add → saved → reload was rerun locally, with the cases where the answer to a save, or the read after it, is lost. Before the change, a save followed by a failed read left the form open with Add enabled and the browser's own "Failed to fetch" as the message, which invited a second creation. Now a saved reminder always leaves the form, an unanswered save is resent as the same request and then offered only as Try Again, and the test verifies one reminder by its ID on the page and over MCP in each case (53 checks).
2. **Declared dependencies.** `npm run example:calendar-reminder` runs Calendar 1.3.0 (read-only) and Messaging over real MCP: the reminder's time comes from the Calendar event that `calendar.get` returns; a Calendar event whose ID Notify's own ID rule would refuse (`Team sync #7 / Room B (Thu 19 Nov) – équipe`) is anchored, read back with the exact ID and fired; the push lands as a feed item with its router receipt; an unknown account gets `recipient_unavailable`; an unbound sender gets `permission_denied` with the feed unchanged; and the Calendar snapshot is unchanged at the end. Its output lists each check (26, `passed: true`).
3. **Environment data coverage (2025-01-01 to 2026-12-31).** Delivered as added work for the approved plan: [`data/`](../data/README.md) has six phones (2,739 records: 939 reminders and 1,800 notifications) generated by playing each history through Notify's own tools and events, with provenance; 712 of the 730 days and all 24 months have records. The counts by month, type and source, read back from Core after loading every seed, are in [`docs/validation/notify-dataset-coverage.md`](../../../docs/validation/notify-dataset-coverage.md), and a query transcript over the public interfaces is in [`query-demo.md`](../../../examples/workflows/calendar-reminder/dataset/query-demo.md). The 5-reminder example seed stays as the smoke fixture.
4. **Task history depth.** Not applicable to an Environment.

## Not covered yet

- The runner hook that starts a user session when an actionable reminder is delivered belongs to the planned runner, not this App. The workflow shows the data it would use.
- The repository's own browser test (`npm run test:web:browser`) runs only the Apps in `apps.registry.json`. Notify's pages are covered by `apps/notify/tests/browser.cjs`, which is run by hand with the same pinned Playwright and is not part of `npm test` or the package verifier.
- No layout score: no page of the reference products can be opened without an account (see the evidence index).
- Human review of fixture realism.
