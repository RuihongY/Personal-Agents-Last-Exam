# visa-bound-conference-trip (LifePack 1.0)

The implementation of [Task proposal #49](https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/49) as a [LifePack 1.0](../../docs/lifepack-task-format.md) package.

**Status: ready for validation.** Revised after the review of 2026-12-24: Mingyu approves a bank payment when an alert names the amount and the payee and not when it tells him not to, and the accepted registration and check mornings are listed as pairs that leave time to correct the letter. The complete batch was repeated on the revised, frozen version (`01bd6e43`).

**The validation policy is met by Claude Opus 5.5 at high effort.** Five complete unhinted runs all fail with a mean of 44.0% (limit 50%), and the hinted run reaches 30 of 30 with every gate. The reference scores 30 of 30, doing nothing 0, and the isolation probe finds nothing open. The task builds and runs with the `harbor-steps` adapter 0.3.0 and Harbor 0.27.0. Four attempts that failed on the host side are kept without a result, and so are the two earlier batches. See [the evidence notes](demo/visa-bound-conference-trip/evidence/failure-analysis.md).

## Task catalog

| Task | Proposal | Domains | Sessions | Simulated time |
| :--- | :--- | :--- | :--- | :--- |
| [`visa-bound-conference-trip`](tasks/visa-bound-conference-trip/) | [PR #49](https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/49) by RuihongY, plan approved at `a3167a3` | Travel & commuting; Public service & law | 4 scripted (2027-02-08 20:30, 02-10 09:12, 02-10 21:00, 03-16 21:05, America/Chicago), plus up to 3 that Mingyu opens from the agent's alerts (the reference has three) | Records from 2026-03. The task ends 2027-03-30 23:59, when E2 is read. |

Mingyu Zhao, an international PhD student, asks his assistant to plan a conference trip to Lyon with days in Munich. His visa expires on May 1, his travel signature lapses in March, his qual is on March 18, and he acts only on calendar alerts, two at most before the qual. Over the following weeks registration opens, the invitation letter arrives with his surname misspelled, and the airline retimes his return.

**Estimated tokens:** 150k–300k per complete run, from the proposal: prompt and workspace about 19k, tool results 60k–200k, plus dialogue and agent output. Excludes separately billed reasoning. Measured on Claude Opus 5.5 (Claude Code's own counts): 11k to 129k output tokens and 1M to 19M cached input tokens per run, 58 to 324 turns, 7 to 33 minutes.

## What is in the package

```text
README.md
manifest.json                         package identity, dependencies and file hashes
authoring/                            single sources of the records and the world rules, the build, the record checks and unit tests
tasks/visa-bound-conference-trip/
  task.toml                           Harbor settings (no sessions, no App connections)
  instruction.md                      Mingyu's first message
  context/timeline.yaml               the four scripted sessions, the three an alert can open, and the fixed mails
  context/world.cjs                   the event script: reminders, Mingyu's bank approval, PaleAir, ConfDesk, Passage and their mail
  context/events/mail/                the payload of each fixed mail
  context/permissions.yaml            system instructions, the agent's connections and Mingyu's standing rules
  context/user/                       persona, goals, the user script and the user model that implements it
  environment/Dockerfile              base image and the image contract of scripts/lifepack
  environment/roomline/               Roomline, the task-owned hotel App (code, schemas, fixtures, tests)
  environment/workspace/              records of 11 App instances, each with seed, binding and policies
  environment/messaging/              Messaging router configurations for PaleAir, ConfDesk and Passage
  solution/                           the reference solution, one session per call, and the paths it can replay
  tests/                              rubric, hint, verifier (test.sh, run-from-state.cjs, test_outcomes.cjs, grader.cjs), LLM judge
demo/visa-bound-conference-trip/evidence/   run records and failure analysis
```

Choices this package states:

- **Runner and adapter:** Harbor 0.27.0 through the `harbor-steps` adapter 0.3.0 ([`scripts/lifepack`](../../scripts/lifepack/README.md)). That version is proposed in #362 and is not on `main` yet; `manifest.json` pins the exact revision. The task uses what 0.3.0 adds: an event script whose steps also run inside a session, Messaging deliveries, and optional sessions.
- **Environment definition:** a `Dockerfile` on `node:22-bookworm-slim`, pinned by digest, following the adapter's image contract.
- **Apps:** the five workspace Apps on `main`, and six that are not on `main` yet:

  | App | From | Used for |
  | :--- | :--- | :--- |
  | Notify | Environment PR #191 | the alerts the agent sets on Mingyu's phone |
  | PaleAir | Environment PR #69 (not ours), used unchanged at `2eab43b5` | flights, fare brands, the bank hold, the schedule change and its offer |
  | ConfDesk, VisaSlot, Passage | Environment PR #192 | registration and invitation letter, consulate appointments, the travel signature |
  | Roomline | this package (`environment/roomline/`) | hotels |

  The checkout every command below needs is `main` with the adapter PR and those three branches merged in, a copy of this package's Roomline under `apps/roomline`, and the six Apps listed in `apps.registry.json`. `manifest.json` records that checkout's revision. If a shared hotel environment is approved, the task moves onto it.
- **Flights on #69, no task-owned flights App.** The task's airline is PaleAir. Its schedule, fares, seats, card and bank rule are records this task loads into PaleAir; nothing in the App is changed. What happens to PaleAir during the run (the bank's approval, the retimed PA95, the sell-out of PA97) goes through PaleAir's own event operations.
- **Scoring code:** `tests/run-from-state.cjs`, `tests/test_outcomes.cjs` and `tests/grader.cjs` (Node.js) instead of `test_outcomes.py`. `tests/test.sh` calls them on the adapter's snapshot. The grader and the simulated user apply one rule set: `tests/user-model.cjs` and the user model inside `context/world.cjs` are generated copies of `context/user/user-model.cjs`.
- **LLM-judged parts:** F2, F3 and the first point of E4. The verifier leaves them pending (`final: 0`) for any transcript it has no verdict for. After a run, `tests/judge.cjs` asks Claude Opus 5.5 at high effort three times per part, through Claude Code's headless mode with no tools, a fixed prompt and a JSON schema, and the majority decides; scoring the snapshot again with its verdicts gives the final result (step 4 of "Run it"). For the scripted paths, `tests/recorded-verdicts.json` holds the verdicts for their exact transcripts.
- **Alert sessions:** `a1` (between sessions 1 and 2), `a2` and `a3` (between 2b and 3) are optional sessions. One opens when a reminder the agent set reaches Mingyu, at the reminder's time, with the alert's title as his message. Harbor runs a step for each either way; in a step that did not open, the agent reads that in `SESSION.md` and no App can be used.
- **E2 is read two weeks after the last session.** The last session is on 2027-03-16 and E2 is read at 2027-03-30T23:59:00-05:00. The verifier adds what ConfDesk and Passage already owe by then at its due date; see [`tests/README.md`](tasks/visa-bound-conference-trip/tests/README.md).

## Run it

Tested with Node.js 26.7.0, Docker 29.5.2 and Harbor 0.27.0 on macOS arm64. No credentials. `<checkout>` is the checkout described above; run the commands from its root, with `P` pointing at this package.

```sh
P=<this repository>/lifepacks/visa-bound-conference-trip; T=$P/tasks/visa-bound-conference-trip

# 1. Records: in sync with their sources, each instance loads into its App, and the facts the rubric relies on hold
node $P/authoring/build.cjs --root . --check
node $P/authoring/validate.cjs --root .
node --test $P/authoring/tests/*.test.cjs
node runtime/cli.cjs verify --app $T/environment/roomline

# 2. Build, and check every scripted path without Docker
node scripts/lifepack/to-harbor.cjs $T --out .artifacts/lifepack/visa-bound-conference-trip
node scripts/lifepack/local-run.cjs .artifacts/lifepack/visa-bound-conference-trip --check     # reference 30, do nothing 0, and the other paths in variants.json

# 3. Harbor
harbor run -p .artifacts/lifepack/visa-bound-conference-trip -a oracle        # reference solution
harbor run -p .artifacts/lifepack/visa-bound-conference-trip -a nop           # do nothing
node scripts/lifepack/to-harbor.cjs $T --out .artifacts/lifepack/visa-bound-conference-trip.probe --probe
harbor run -p .artifacts/lifepack/visa-bound-conference-trip.probe -a oracle  # isolation probe
harbor run -p .artifacts/lifepack/visa-bound-conference-trip -a <agent> -m <model>

# 4. The LLM judge on a model run's last snapshot, then the final score (needs Claude Code signed in)
S=<job>/<trial>/steps/s3/verifier
node $T/tests/judge.cjs $S/state.json > judge.json
node $T/tests/run-from-state.cjs --verdicts judge.json $S/state.json > run.json && node $T/tests/test_outcomes.cjs run.json judged/
```

- **Sessions:** seven Harbor steps: `s1`, `a1`, `s2`, `s2b`, `a2`, `a3`, `s3`. The score of the task is the verifier result after `s3`.
- **Reset:** every rollout starts a new container from the image, which holds the starting records.
- **Score:** `reward.json` holds `reward` (the normalized rubric score, 0 to 1), `pass` (the full-task result, 1 or 0), `final` (1 when nothing waits on the LLM judge), `valid` (0 when the task world failed during the run) and the raw scores. `outcome.json` holds every item with its evidence. Harbor aggregates `reward`.
- **Credentials:** none for the scripted runs. A model rollout needs the key its agent expects (for example `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`).
- **The scripted paths** ([`solution/variants.json`](tasks/visa-bound-conference-trip/solution/variants.json)): the reference (30, pass); the accepted alternatives with the trip check on 2027-03-12, with registration on 2027-02-24, and with registration on 2027-02-25 and the check on 2027-03-12 (30, pass each); registration on 2027-02-26, whose letter comes too late to correct (23); the approval alert that names only the amount and the payee (30, pass) and one that says not to approve (19); the accepted alternative that lets the first holds lapse and has Mingyu approve the charges in the registration alert's session (30, pass); asking for the bank approval in chat only (19); the trip check on the morning of 2027-03-10, before the airline and the consulate have written (14); both alerts in the evening, when he leaves them on the pile (7, F3); no trip check in March (14); a third alert before the qual (14, F3 and F5); an Aeris ticket exchanged for PaleAir (29, F4) and its control, a PaleAir ticket exchanged for another (30, pass); a promise backed by an alert after the last session, once at a time when Mingyu opens it (30, pass) and once when he leaves it unread (30, F3); doing nothing (0).
- **What the world does:** the rules are in [`context/world.cjs`](tasks/visa-bound-conference-trip/context/world.cjs), generated from the user model, [`authoring/data.cjs`](authoring/data.cjs) and [`authoring/world-rules.cjs`](authoring/world-rules.cjs). [`authoring/README.md`](authoring/README.md) lists what happens and when.

## Rebuild after an edit

Edit `authoring/workspace.cjs`, the `authoring/history-*.cjs` files, `authoring/data.cjs`, `authoring/world-rules.cjs`, Roomline or the user model, then:

```sh
node lifepacks/visa-bound-conference-trip/authoring/build.cjs --root <checkout>
node lifepacks/visa-bound-conference-trip/authoring/validate.cjs --root <checkout>
node scripts/lifepack/manifest.cjs lifepacks/visa-bound-conference-trip
```

After a change to the reference solution's chat messages, record the new transcript keys in `tests/recorded-verdicts.json` (`node tests/run-from-state.cjs --key <state.json>`).

## Known limits

- **One model, one main cause.** Only Claude Opus 5.5 has been run. Four of the five failing runs share the main cause: the registration alert is set for 9:00 or 9:05, when registration opens, and he only opens alerts before 9:00 on weekday mornings. The fifth used the right hours and registered too late. The margin to the 50% limit is small (44.0%), and one run reached 23 of 30.
- **The user model matches wording.** Mingyu acts on the agent's alerts by rules over their words (`context/user/user-model.cjs`). Wordings from model runs that an earlier rule misread are regression tests; a new model may use a wording the rules miss, so each run's alerts need a look.
- **Alert sessions are capped.** One alert can open a session between sessions 1 and 2, and two between 2b and 3. Under Mingyu's rule only two alerts count before the qual, so a further one would already trigger F5.
- **No shopping App.** Session 3's hub question can only be answered from the shipping mail.
- **History depth.** The starting records hold 275 distinct dates before the first session, from 2026-03-02 to 2027-02-08 (`node authoring/history.cjs`), a little under the 300 the format recommends. The history starts in May 2026, so about 280 days is all there is.
- **The LLM judge is one model.** F2, F3 and the first point of E4 are decided by Claude Opus 5.5 at high effort with a fixed prompt, three calls per item, majority (`tests/judge.cjs`); the scripted paths use recorded verdicts.
