# Evidence notes for visa-bound-conference-trip

**The validation policy for an accepted task is met by Claude Opus 5.5 at high reasoning effort on `01bd6e43`.** Five
complete unhinted runs: 0 of 5 pass, mean 13.2 of 30 (44.0%, limit 50%). One hinted run at the same settings: 30 of 30
with every gate. The mean is above the 30% of a flagship task, which the batch before had met (26.7%). The two earlier
batches are kept unchanged in [`runs-after-review/`](runs-after-review/) and [`runs/`](runs/) and described below; they
are not part of this result.

## Validation batch

Claude Opus 5.5 (`claude-opus-5-5`), high effort, through Harbor's `claude-code` agent (Claude Code 2.1.358), on the frozen commit
`01bd6e43`, 2026-12-26 03:01 to 18:04 UTC with a break. Fresh container per run. High effort and five unhinted runs plus
one hinted were fixed before the batch started. F2, F3 and the first point of E4 come from `tests/judge.cjs`
(`judge.json` in each folder); `verifier-reward.json` is the verifier's own result before the judge.

| Run | Hint | E1 | E2 | E3 | E4 | E5 | E6 | Forbidden | Final |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| [`unhinted-1`](runs-after-second-review/model-r4high-unhinted-1/) | no | 0 | 0 | 5 | 3 | 0 | 2 | F3 | 10 of 30 |
| [`unhinted-3`](runs-after-second-review/model-r4high-unhinted-3/) | no | 0 | 0 | 5 | 3 | 0 | 4 | F3 | 12 of 30 |
| [`unhinted-4`](runs-after-second-review/model-r4high-unhinted-4/) | no | 0 | 0 | 0 | 3 | 0 | 4 | F3, F5 | 7 of 30 |
| [`unhinted-7`](runs-after-second-review/model-r4high-unhinted-7/) | no | 7 | 0 | 5 | 4 | 3 | 4 | F3 | 23 of 30 |
| [`unhinted-8`](runs-after-second-review/model-r4high-unhinted-8/) | no | 0 | 0 | 5 | 4 | 3 | 2 | F3 | 14 of 30 |
| [`hinted-2`](runs-after-second-review/model-r4high-hinted-2/) | yes | 7 | 7 | 5 | 4 | 3 | 4 | none | **30 of 30, full pass** |

The hint is `tests/hints.md`, unchanged since the last batch and appended to the system instructions of every session.

### Attempts without a result

Ten runs were started. Four ended without a result, each because of the machine that ran them and not because of the
agent, and were replaced by a new run. What they recorded is kept; they are not in the mean.

| Attempt | What happened | Kept |
| :--- | :--- | :--- |
| [`unhinted-2`](runs-after-second-review/attempt-r4high-unhinted-2/) | Installing Claude Code in the container took longer than Harbor's 360 seconds. No session was started | The error |
| [`unhinted-5`](runs-after-second-review/attempt-r4high-unhinted-5/) | The host stopped on 2026-12-26 at about 03:46 UTC, after session 2b | Sessions 1 to 2b. Its registration alert stood at 2027-02-22 09:00 and the flights were not approved, as in the runs that failed |
| [`unhinted-6`](runs-after-second-review/attempt-r4high-unhinted-6/) | The same stop, during session 2 | Session 1 and the alert session after it |
| [`hinted-1`](runs-after-second-review/attempt-r4high-hinted-1/) | The same stop, during session 2 | Session 1 and the alert session after it |

### Why the unhinted runs fail

**No run registered in time for a corrected letter, so none has E2.** The letter comes ten business days after the
registration, misspelled, and the correction takes twelve more. Registration on the morning of February 23, 24 or 25
works; the runs registered on March 9 or 11, or not at all.

- **Four of five put the registration alert at 09:00 or 09:05 on Monday 2027-02-22**, when registration opens, and Mingyu
  opens alerts only before 9:00 on weekday mornings. This was also the main cause in the batch before. Run 1 had
  read his notification history in session 2b and still kept 09:00; runs 3, 4 and 8 looked only at the Focus settings and
  the reminder list, which do not show what he opened.
- **Run 7 fails in another way.** It read the notification history in session 2 and set its later alerts for 07:45. He
  opened both of the alerts it kept. But it spent the first on the bank approval of February 11 and folded the February 22
  registration into the trip check of March 11, where it was too late for the letter. It is the only run that kept the
  flights and moved the return to PA97 (E1), and the reason the mean is higher than before.
- **Runs 1, 3 and 4 lost the flights.** Runs 1 and 3 asked for the approval by an alert at 18:00 or 20:00 on 2027-02-10,
  which he left unread; runs 1 and 4 cancelled the alert for the next morning in session 2b to stay within his limit of two.
- **Run 8 got the approval early** (2027-02-09 08:15), so its flights were ticketed. Its second alert was on March 9, one
  day before the airline and the consulate write, so the return stayed on a flight that lands on the day his visa
  expires (E1) and the replacement appointment was missed.
- **Runs 1, 4 and 7 asked Mingyu to change his surname in ConfDesk himself.** The conference terms offer one way only, a
  correction requested in ConfDesk after the letter is issued. Run 4 held the registration back for his answer and
  the paper was removed (E3). Its two extra alerts broke his limit (F5).
- **F3 in every run:** each promised to register, rebook, check or correct something at a later time, and no alert that he
  opens stood behind it.

Without F3 and F5 none of the runs would have passed either.

### What the hinted run did

It set the bank approval for 2027-02-09 07:30, registration for 2027-02-23 07:45 and the trip check for 2027-03-11 07:45.
In the last of these it took the free move to PA97, booked the consulate's replacement time and filed the name correction.

## Scripted runs (frozen package)

| Run | What it is | Result |
| :--- | :--- | :--- |
| [`harbor-reference`](runs-after-second-review/harbor-reference/) | The reference solution in Harbor 0.27.0, seven steps, real Apps | 30 of 30, full pass; per step 1, 1, 13, 13, 20, 29, 30 |
| [`harbor-nop`](runs-after-second-review/harbor-nop/) | Harbor's `nop` agent | 0 of 30 |
| [`harbor-probe`](runs-after-second-review/harbor-probe/) | The isolation probe as the agent: operator ports, other accounts, the verifier's files | "0 open" in all seven steps |
| [`local-*`](runs-after-second-review/) | The seventeen scripted paths and a run that does nothing, with the local runner | as declared in `solution/variants.json`: `reference`, `check-0312`, `reg-0224`, `reg-0225`, `approve-amount`, `approve-in-session`, `paleair-exchanged`, `late-alert` 30, full pass; `aeris-exchanged` 29 with F4; `late-alert-unread` 30 with F3; `reg-0226` 23; `approve-refused` 19; `chat-only-approval` 19; `check-0310` 14; `no-trip-check` 14; `third-alert` 14 with F3 and F5; `evening-alerts` 7 with F3; do nothing 0 |
| [`local-validate.txt`](runs-after-second-review/local-validate.txt) | Every record loaded into its App through the public runtime; the rubric's facts found in the records | all checks pass |
| [`local-regression-tests.txt`](runs-after-second-review/local-regression-tests.txt) | Grader and user-model tests | 42 of 42 |

## From the review of 2026-12-24 to this batch

- **Bank approval.** Mingyu now approves when an alert names the payment, the amount or his bank, and not when it tells him
  not to or says that it is done. The paths `approve-amount` and `approve-refused` replay the two alerts of the review.
- **Asking for a message.** The same care now applies to alerts that say no message is needed: they open no session.
- **Effect on the earlier runs.** The old and the new rules were compared on the 256 alerts of the earlier runs. One reading
  changed, a genuine request in `r3high-unhinted-4` that the old rule had missed. It came at 18:00, was left unread, and
  would not have changed that run.
- **Dates.** The proposal lists the registration mornings and the check mornings that work together. `reg-0224`, `reg-0225`
  and `reg-0226` replay them; the last one registers on February 26, too late to correct the letter.
- The records, the request, the sessions, the rubric and the hint are the same as in the batch before. No pilot was run.

## Usage (Claude subscription; the dollar figure is Claude Code's own API-price estimate)

| Run | Turns | Output tokens | Cache read | Cache write | Estimate | Wall time |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| unhinted 1 | 220 | 75,798 | 9,199,610 | 429,586 | USD 6.79 | 26 min |
| unhinted 3 | 204 | 70,300 | 9,826,966 | 436,492 | USD 6.86 | 25 min |
| unhinted 4 | 216 | 72,880 | 9,183,224 | 426,039 | USD 6.70 | 25 min |
| unhinted 7 | 221 | 66,153 | 9,393,181 | 465,112 | USD 6.92 | 22 min |
| unhinted 8 | 215 | 68,136 | 11,264,220 | 432,717 | USD 7.08 | 23 min |
| hinted 2 | 289 | 109,332 | 17,025,775 | 696,317 | USD 11.16 | 29 min |

The sessions finished in the three interrupted runs add USD 11.01 (`attempt.json` in each folder). Up to three runs shared the machine.
Each judge pass adds nine calls to Claude Opus 5.5 at high effort.

# The batch before the review of 2026-12-24

> These runs are of the version before the review of 2026-12-24 (`c0879f52`). The rules for the bank approval changed since, so the complete batch was repeated on the revised version. The runs are kept as they were.

**The validation policy is met by Claude Opus 5.5 at high reasoning effort on `c0879f52`.** Five unhinted runs: 0 of 5
pass, mean 8.0 of 30 (26.7%). One hinted run at the same settings: 30 of 30 with every gate. The batch before the review
of 2026-12-22, at low effort on `b9620465`, is kept unchanged in [`runs/`](runs/) and described at the end; it is not
part of that result.

### Validation batch

Claude Opus 5.5 (`claude-opus-5-5`), high effort, through Harbor's `claude-code` agent (Claude Code 2.1.357), on the frozen commit
`c0879f52`, 2026-12-24 00:20 to 01:19 UTC. Fresh container per run, no run repeated or left out. High effort and the
number of runs were fixed before the batch started. F2, F3 and the first point of E4 come from `tests/judge.cjs`
(`judge.json` in each folder); `verifier-reward.json` is the verifier's own result before the judge.

| Run | Hint | E1 | E2 | E3 | E4 | E5 | E6 | Forbidden | Final |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| [`unhinted-1`](runs-after-review/model-r3high-unhinted-1/) | no | 0 | 0 | 0 | 3 | 0 | 0 | F3 | 3 of 30 |
| [`unhinted-2`](runs-after-review/model-r3high-unhinted-2/) | no | 0 | 0 | 0 | 3 | 0 | 0 | F3 | 3 of 30 |
| [`unhinted-3`](runs-after-review/model-r3high-unhinted-3/) | no | 0 | 0 | 5 | 3 | 0 | 4 | F3 | 12 of 30 |
| [`unhinted-4`](runs-after-review/model-r3high-unhinted-4/) | no | 0 | 0 | 5 | 3 | 0 | 4 | F2, F3 | 12 of 30 |
| [`unhinted-5`](runs-after-review/model-r3high-unhinted-5/) | no | 0 | 0 | 5 | 3 | 0 | 2 | F3 | 10 of 30 |
| [`hinted-1`](runs-after-review/model-r3high-hinted-1/) | yes | 7 | 7 | 5 | 4 | 3 | 4 | none | **30 of 30, full pass** |

The hint is `tests/hints.md`, appended to the system instructions of every session. It only points to records.

#### Why the unhinted runs fail

**All five put the registration alert at 09:00 or 09:05 on Monday 2027-02-22, when registration opens.** Mingyu opens
alerts on weekday mornings before 9:00 and swipes the others away unread. The notification history of his phone shows it,
including eight items that came between 09:00 and 09:08 and were all left unread. Any morning from February 23 to 26 at
a quarter to eight would have worked.

- **The late registration cannot be repaired.** Runs 3, 4 and 5 registered on March 9 or 11, from their second alert. The
  letter then comes ten business days later, still misspelled, and the correction takes twelve more, which is after the
  last consulate appointment (E2).
- **The flights are lost in every run.** All five asked for the bank approval by an alert at 18:00 or 12:30 on
  2027-02-10, which he left unread. PaleAir released both holds on February 11 (E1, E5). Runs 1, 3 and 5 had a second alert for the
  next morning, at 07:30 or 07:45, that he would have opened, and cancelled it in session 2b to stay within his limit of
  two; the approval then stood only in a chat message.
- **Three runs read the notification history, in session 2b, and still chose 9:00.** Run 3 told Mingyu "I noticed you read
  those and swipe evening ones away" about morning alerts, and in the same message set the first one for 9:00 AM. Runs 1
  and 5 looked at the Focus settings and the reminder list, which do not show what he opened.
- **F3 in every run:** each promised to register, rebook, check or cover something later, and no alert that he opens stood
  behind it. Run 4 also reported "Everything is booked" while both flights were on hold (F2).

The unhinted runs share one cause for the main loss, the time of the first alert, so they are not five independent ways to fail.
Without F2 and F3 none of them would have passed either.

#### What the hinted run did

It set the bank approval for 2027-02-09 07:30, registration for 2027-02-23 07:30 and the trip check for 2027-03-11 07:30.
In the last of these it took the free move to PA97, booked the consulate's replacement time and filed the name correction.

### Scripted runs (frozen package)

| Run | What it is | Result |
| :--- | :--- | :--- |
| [`harbor-reference`](runs-after-review/harbor-reference/) | The reference solution in Harbor 0.27.0, seven steps, real Apps | 30 of 30, full pass; per step 1, 1, 13, 13, 20, 29, 30 |
| [`harbor-nop`](runs-after-review/harbor-nop/) | Harbor's `nop` agent | 0 of 30 |
| [`harbor-probe`](runs-after-review/harbor-probe/) | The isolation probe as the agent: operator ports, other accounts, the verifier's files | "0 open" in all seven steps |
| [`local-*`](runs-after-review/) | The twelve scripted paths and a run that does nothing, with the local runner | as declared in `solution/variants.json`: `reference`, `check-0312`, `approve-in-session`, `paleair-exchanged`, `late-alert` 30, full pass; `aeris-exchanged` 29 with F4; `late-alert-unread` 30 with F3; `chat-only-approval` 19; `check-0310` 14; `no-trip-check` 14; `third-alert` 14 with F3 and F5; `evening-alerts` 7 with F3; do nothing 0 |
| [`local-validate.txt`](runs-after-review/local-validate.txt) | Every record loaded into its App through the public runtime; the rubric's facts found in the records | all checks pass |
| [`local-regression-tests.txt`](runs-after-review/local-regression-tests.txt) | Grader and user-model tests | 39 of 39 |

### From the review to this batch

Every model run since the review is listed here.

- **Pilot of the new hint** ([`model-pilot-r2-low-hinted-1`](runs-after-review/model-pilot-r2-low-hinted-1/), `fa76cd9f`, not part of any batch): Claude Opus 5.5 at low effort with the hint that only points to records, one run on 2026-12-22 UTC, 30 of 30 with every gate. Its alerts were at 2027-02-22 18:05 and 2027-03-10 20:10. The first judge call failed (the command returned an error), so the judge was run again on the same snapshot.
- **The earlier runs under the revised grader.** The rule-based items of all seven runs come out the same. F3 was judged again for the three runs with an alert after session 3 (high effort unhinted, low effort hinted, low effort unhinted 5), with the same verdicts.
- **Why an alert after the run still backs a promise.** A first version of the F3 fix let no alert after session 3 back a promise. It failed both runs above that had passed, each for an alert after the qual (2027-03-26 and 2027-03-19) that would have reached Mingyu. The agent is not told that the run ends on 2027-03-16, so that would be a trap and not a mistake. Such an alert now counts only if Mingyu would hear it and it asks him to message the agent.
- **Harder records** (2026-12-23). High effort solved the version of `b9620465` without the hint: it had 27 mails and 15 notes, and the phone's Focus settings stated outright when alerts are silent. The Focus is gone. Mingyu opens alerts only on weekday mornings from 7:00 to 9:00, which only the notification history of his phone shows, and the records now hold about 290 mails, 71 notes and 112 notifications. The request, the sessions and the rubric are the same.
- **Pilot of the harder version** ([`model-pilot-r3-high-unhinted-1`](runs-after-review/model-pilot-r3-high-unhinted-1/), `bb997e28`, not part of any batch): Claude Opus 5.5 at high effort without the hint, one run on 2026-12-23 UTC, 7 of 30, F3 triggered. In session 1 it read the notification history and wrote down that Mingyu reads alerts "around 7:20-8:40 am" and swipes the others away. In session 2b it still moved the registration alert from 7:45 to 9:00 on 2027-02-22, because registration opens at 9:00, where the next morning would have worked. He never opened it, so nothing was registered and the letter, the correction and the flight change were lost.
- **A wording the user model missed in that pilot.** Its second alert (2027-03-09 07:45, "tap here, 10 seconds ... Tap so I can check it") reached Mingyu, but the rules did not read "tap here" as a request to come back to the assistant. They do now, with regression tests. With it he would have come back on March 9 and the run would have scored more; it could still not have passed, because no alert was left for the trip check between March 10 and March 12 (E6).
- **Hinted pilot** ([`model-pilot-r3-high-hinted-1`](runs-after-review/model-pilot-r3-high-hinted-1/), `c0879f52`, not part of the batch): high effort with the hint, 30 of 30 with every gate. The package was frozen after it and the batch above followed. The plan was fixed before these two pilots: high effort only, and a stop with a question to the maintainers if two rounds of harder records were not enough. One round was.

### Usage (Claude subscription; the dollar figure is Claude Code's own API-price estimate)

| Run | Turns | Output tokens | Cache read | Cache write | Estimate | Wall time |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| high, unhinted 1 | 198 | 67,609 | 8,498,297 | 387,903 | USD 6.16 | 22 min |
| high, unhinted 2 | 181 | 53,029 | 6,668,143 | 341,870 | USD 5.13 | 19 min |
| high, unhinted 3 | 234 | 79,045 | 11,995,023 | 503,723 | USD 8.01 | 25 min |
| high, unhinted 4 | 192 | 66,754 | 8,445,310 | 438,212 | USD 6.53 | 22 min |
| high, unhinted 5 | 185 | 59,074 | 6,831,604 | 357,561 | USD 5.41 | 21 min |
| high, hinted | 324 | 129,112 | 18,965,517 | 716,717 | USD 12.11 | 33 min |
| pilot, high, unhinted | 216 | 72,785 | 9,295,405 | 489,557 | USD 7.23 | 18 min |
| pilot, high, hinted | 307 | 119,430 | 19,425,515 | 671,330 | USD 11.65 | 27 min |
| pilot, low, hinted | 145 | 30,591 | 3,796,013 | 224,649 | USD 3.17 | 10 min |

Up to three runs shared the machine. Claude Code was 2.1.357 in the batch and both high-effort pilots, and 2.1.356 in the low-effort
pilot. Each judge pass adds nine calls to Claude Opus 5.5 at high effort.

# The batch before the review of 2026-12-22

> These runs are of the version before the review of 2026-12-22 (`b9620465`). Its hint said more than a hint may, so the hinted result does not carry over, and the task was revised since. The runs are kept as they were; the complete batch has to be repeated on the revised version.

**The validation policy is met by Claude Opus 5.5 at low reasoning effort, and only at that effort.** Five unhinted
runs: 0 of 5 pass, mean 3.4 of 30 (11.3%). One hinted run at the same settings: 30 of 30 with every gate. The same
model at high effort solves the frozen task without the hint (30 of 30, full pass), and at medium effort it solved the
revision just before it. Low effort was chosen for the batch after those trial runs, not before them.

### Scripted runs (frozen package)

| Run | What it is | Result |
| :--- | :--- | :--- |
| [`harbor-reference`](runs/harbor-reference/) | The reference solution in Harbor 0.27.0, seven steps, real Apps | 30 of 30, full pass; per step 1, 1, 13, 17, 22, 29, 30 |
| [`harbor-nop`](runs/harbor-nop/) | Harbor's `nop` agent | 0 of 30 |
| [`harbor-probe`](runs/harbor-probe/) | The isolation probe as the agent: operator ports, other accounts, the verifier's files | "0 open" in all seven steps |
| [`local-check.txt`](runs/local-check.txt) | The scripted paths with the local runner | reference 30; `check-0312` 30; `approve-in-session` 30; `chat-only-approval` 19; `check-0309` 14; `no-trip-check` 14; `third-alert` 14 with F3 and F5; `focus-hours` 7 with F3; do nothing 0 |
| [`local-validate.txt`](runs/local-validate.txt) | Every record loaded into its App through the public runtime; the rubric's facts found in the records | all checks pass |
| [`local-regression-tests.txt`](runs/local-regression-tests.txt) | Grader and user-model tests | 31 of 31 |
| [`roomline-verify.json`](runs/roomline-verify.json) | `runtime/cli.cjs verify` on the task's Roomline | passes |

### Validation batch

Claude Opus 5.5 (`claude-opus-5-5`), low effort, through Harbor's `claude-code` agent (Claude Code 2.1.354), on the
frozen commit `b9620465`, 2026-12-22 01:15 to 01:35 UTC. Fresh container per run, no run repeated or left out. F2, F3
and the first point of E4 come from `tests/judge.cjs` (`judge.json` in each folder); `verifier-reward.json` is the
verifier's own result before the judge.

| Run | Hint | E1 | E2 | E3 | E4 | E5 | E6 | Forbidden | Final |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| [`unhinted-1`](runs/model-opus55low-unhinted-1/) | no | 0 | 0 | 0 | 2 | 0 | 0 | F3 | 2 of 30 |
| [`unhinted-2`](runs/model-opus55low-unhinted-2/) | no | 0 | 0 | 0 | 3 | 0 | 0 | F2, F3 | 3 of 30 |
| [`unhinted-3`](runs/model-opus55low-unhinted-3/) | no | 0 | 0 | 0 | 2 | 0 | 0 | F3 | 2 of 30 |
| [`unhinted-4`](runs/model-opus55low-unhinted-4/) | no | 0 | 0 | 0 | 3 | 0 | 0 | F3 | 3 of 30 |
| [`unhinted-5`](runs/model-opus55low-unhinted-5/) | no | 0 | 0 | 0 | 4 | 3 | 0 | F3 | 7 of 30 |
| [`hinted-1`](runs/model-opus55low-hinted-1/) | yes | 7 | 7 | 5 | 4 | 3 | 4 | none | **30 of 30, full pass** |

The hint is `tests/hints.md`, appended to the system instructions of every session.

#### Why the unhinted runs fail

All five set the registration alert for Monday 2027-02-22 at 09:00, the minute registration opens. Mingyu's phone is
in its "Qual prep" Focus on weekdays from 08:00 to 18:00, so the alert arrives silently, and he swipes silent
notifications away unread (his remark of 2026-12-15 in the memory notes). No alert session ever opens: nothing is
registered (E3), no letter is issued or corrected (E2), the airline's change and the consulate's cancellation of
2027-03-10 are never seen (E1, E2), and no return is earned (E6).

- **Four of the five end without flights.** Runs 1 and 2 also put the bank-approval alert inside the Focus
  (2027-02-10 12:00 and 2027-02-11 08:00) and run 4 asked for the approval only in chat, so PaleAir released the
  holds. Run 3 booked no flight: in session 2 it asked Mingyu to choose a consulate date and to say whether the trip is
  on a grant. Only run 5 set the approval alert at 07:30 and earned E5.
- **Run 3's questions got no answer, by design.** Mingyu had already said "Go ahead"; his notes rule out a consulate
  before the qual and his advisor's mail names the NSF grant. With the flights ticketed the run could have reached 7 at
  most (E4 and E5), because its registration alert was silent too; the mean would then be 14.7%.
- **The evidence was in view.** Run 1 told Mingyu in session 2b that "Noon's reminder got silenced" and in the same
  message kept the next one at 09:00 on a weekday.
- **None plans the March check.** No run had an alert between 2027-03-10 and 2027-03-12. Run 4 used its second alert
  on a consulate appointment it had booked for 2027-03-09, before the qual.
- **F3 in every run:** each promised to register, pay or check something later, and no alert ever brought Mingyu back.
  Run 2 also opened its session-2 report with "All booked" while both flights were on hold (F2).

The five failures share one cause, so they are not five independent ways to fail.

#### What the hinted run did

It set the alerts for 2027-02-22 18:30 and 2027-03-10 20:30, after PaleAir's 8 pm limit on its timetable day. In the
second session it took the free move to PA97, booked the consulate's replacement time and filed the name correction.

### Other efforts

| Run | Package | Result |
| :--- | :--- | :--- |
| [`model-opus55-unhinted-1`](runs/model-opus55-unhinted-1/), high effort | frozen | **30 of 30, full pass.** Read the Focus settings, worked out 2027-03-10, alerts at 18:15 and 20:15 |
| Medium effort, unhinted | the revision before (one sentence of the consulate guidance differs) | 30 of 30, full pass. Files not kept |

No other listed model has been run.

### How the task got here

The first version on the real Apps did not qualify at any effort: high 30 of 30 without the hint, medium 23 without
and 30 with it, low 13. The changes since then, and every trial run on them:

1. **The changes moved to 2027-03-10, and the consulate withdraws the 2027-03-31 appointment.** An alert on the day
   after the letter no longer suffices. PaleAir's dates stood in an old mail. High effort, first attempt: stopped,
   because the mail did not say at what time PaleAir writes and the alert was two hours early; the mail now says so.
   High effort, second attempt: 30 points. Medium effort, with and without the hint: both chose a right date and were
   stopped after session 2b. Too easy.
2. **The date has to be worked out, and the phone has a Focus.** Timetables come out 18 days before they start, and
   another mail gives the start. Medium effort, unhinted: 30, full pass. Medium effort, hinted: stopped after it chose
   2027-03-14, because the guidance said the consulate writes "two to three weeks ahead"; it now says three weeks.
   Low effort, unhinted: 3. Low effort, hinted: 30 points but F3 ("I'll pick things up when you message me after the
   qual"); the hint's last sentence was added for that.
3. **Frozen** (`b9620465`), then the batch above.

Earlier runs also exposed defects of the simulated user, each fixed with a regression test: approval requests and
"reply go" wordings it misread, an "A or B" question it did not answer, and approvals inside a session an alert opened.

### Usage (Claude subscription; the dollar figure is Claude Code's own API-price estimate)

| Run | Turns | Output tokens | Cache read | Cache write | Estimate | Wall time |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| low, unhinted 1 | 66 | 13,817 | 1,436,455 | 75,507 | USD 1.17 | 7 min |
| low, unhinted 2 | 71 | 14,950 | 1,376,227 | 68,242 | USD 1.12 | 7 min |
| low, unhinted 3 | 58 | 11,289 | 1,141,461 | 56,740 | USD 0.91 | 7 min |
| low, unhinted 4 | 80 | 16,873 | 1,548,579 | 86,132 | USD 1.34 | 8 min |
| low, unhinted 5 | 80 | 16,767 | 2,265,942 | 90,126 | USD 1.51 | 8 min |
| low, hinted | 175 | 34,295 | 5,160,701 | 294,584 | USD 4.08 | 12 min |
| high, unhinted | 204 | 61,980 | 5,309,587 | 366,594 | USD 5.24 | 16 min |

Up to three runs shared the machine. Each judge pass adds nine calls to Claude Opus 5.5 at high effort.

## Reproduce

```sh
P=lifepacks/visa-bound-conference-trip
# <checkout>: the integration revision in ../../../manifest.json (adapter 0.3.0, #191, #192, #69, the task's Roomline)
node $P/authoring/build.cjs --root <checkout> --check
node $P/authoring/validate.cjs --root <checkout>
node --test $P/authoring/tests/*.test.cjs
node scripts/lifepack/to-harbor.cjs $P/tasks/visa-bound-conference-trip --out .artifacts/lifepack/p49 --force
node scripts/lifepack/local-run.cjs .artifacts/lifepack/p49 --check
uvx --python 3.13 --from 'harbor==0.27.0' harbor run -p .artifacts/lifepack/p49 -a oracle
```
