# Notify GUI evidence

Review evidence for [#191](https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/191), following [submission evidence](../../../docs/submission-evidence.md) section 1 and the [GUI standard](../../../docs/gui-standard.md). These files are not runtime assets and are not part of the App's media bundle.

## Original product and Notify side by side

The approved proposal names Apple Reminders and the iPhone's notifications as the reference, with ntfy and Gotify for the push feed. Notify's pages are laid out as a phone's Reminders, Notification Centre and Focus settings, and every pair below is at phone size: Notify at 375×812, beside Apple's own pictures of the same screens from its public support pages (captured 2026-11-29 without signing in; they show only Apple's sample content). Only layout and information are compared; Notify uses none of Apple's artwork, icons or branding, and its app icons are drawn for it.

![Apple Reminders list and Notify's Scheduled list](compare-1-reminder-list.jpg)
![Apple New Reminder and Notify's New Reminder](compare-2-new-reminder.jpg)
![iPhone Lock Screen notifications and Notify's Notification Centre](compare-3-lock-screen.jpg)

| Workflow | Original screen | Notify page, 375×812 | Layout | Reason, and how it was compared |
| --- | --- | --- | --- | --- |
| See the reminders that are set | [Reminders User Guide](https://support.apple.com/guide/reminders/welcome/mac): the lists with their counts; a list with an open circle before each reminder | `/` and `/list/scheduled` (steps [1](01-lists.jpg), [2](02-scheduled.jpg)) | N/A | Reminders is a native app. Its web version, [icloud.com/reminders](https://www.icloud.com/reminders/), shows only a sign-in page without an Apple Account (checked 2026-12-02), and a support article is not the product's page, so nothing is measured. Compared by eye: the list tiles with counts, the list title and count, an open circle per reminder, the time under the title. |
| Set a reminder | [Use Reminders on your iPhone](https://support.apple.com/en-us/102484): New Reminder with Cancel and Add, title and notes, date and time | `/new-reminder` ([step 3](03-refused-past-time.jpg)) | N/A | As above. Compared by eye: Cancel, the sheet's title, Add; Title and Notes in one card; Date and Time rows with their icons. |
| Read the notifications | [Use notifications on your iPhone or iPad](https://support.apple.com/en-us/108781): the Lock Screen's date and clock above a stack of notifications | `/notifications` ([step 9](09-notification-centre.jpg)) | N/A | The Lock Screen is part of iOS and has no web page. Compared by eye: the date and clock, then one card per notification with the app's icon and name, when it arrived, a title and text. |
| A push feed | [ntfy](https://ntfy.sh/app)'s web app | `/notifications` | N/A | ntfy's web app shows a feed only for a topic that has messages. For a guest every topic opens empty (checked 2026-12-02), and filling one means publishing to ntfy's public service, which was not done. |
| A reminder's details; edit; cancel; a notification's page; Focus | The same native apps and iOS Settings | `/reminder/<id>`, `/reminder/<id>/edit`, `/notification/<id>`, `/focus` (steps 5-8, 11-12) | N/A | As above; reviewed by the ordered demonstration below. |

No pair could be measured with `gui-layout-compare`, so there is no layout run for Notify: the skill needs the original's live page (or an MHTML saved from a live session of it), and scores neither screenshots nor help pages. The comparison above is the alternative offered for review.

## Implementation run

- App: Notify 1.0.0 at the commit that adds this file, served by `node apps/notify/examples/gui-demo.cjs` on the unmodified public Web Host (`runtime/web/server.cjs`).
- State: the dataset phone `notify-priya` (Priya Shah, synthetic, America/Los_Angeles; two years of reminders and notifications) loaded through Core on the Sunday after the dataset ends. The demo then sets ten reminders for the coming weeks with the Agent's own `notify.reminder.create` (two of them anchored to Calendar events), plays Sunday night as Infra events (two order pushes, a bank push that arrives during Sleep, a reminder that fires) and stops the clock at Monday 2027-01-04 08:10 Pacific. The plan is [`examples/gui-demo.json`](../examples/gui-demo.json).
- Browser: Google Chrome 158.0.8127.89 (headless) driven by Playwright 1.56.1, viewport 375×812 at device scale 2 (steps 1-13) and 1280×800 (step 14), browser time zone Asia/Tokyo, so every time on the pages is the phone's (Pacific) and not the browser's.
- The whole sequence is [`tests/browser.cjs`](../tests/browser.cjs): `node apps/notify/tests/browser.cjs` repeats it and writes its 41 checks to `.artifacts/notify/report.json`. Each step below reads its result back through the Agent's MCP tools; Infra steps are applied by the test through Core on the same run.

## Ordered demonstration

| Step | Action on the page | Visible result | Persists after reload | MCP readback |
| --- | --- | --- | --- | --- |
| 1 | Open the access link ([01](01-lists.jpg)) | The lists with their counts; the phone's clock reads 8:10 AM, Monday, January 4 | — | The Scheduled, All and Cancelled counts equal `notify.reminder.list` |
| — | Each of the six tiles and two lists, then Lists | Each opens its own page and returns | — | — |
| 2 | Scheduled ([02](02-scheduled.jpg)) | Under Today: "Lab meeting, 9:45 AM · 15 min before the 10:00 AM Calendar event", then the days after | — | `notify.reminder.list {status: "scheduled"}` |
| — | Fired, Show 30 earlier | 60 rows | Yes: the address carries the count | — |
| — | Search "rent"; search "zeppelin" | The reminders that mention it; "No reminder mentions …" | Yes: the address carries the word | The same count as a search over `notify.reminder.list` |
| 3 | New Reminder: Add with nothing, then without a time, then at 7:00 AM today ([03](03-refused-past-time.jpg)) | "Give the reminder a title."; "Choose the date and the time …"; "The reminder time has already passed." The form stays open | — | The number of reminders is unchanged |
| 4 | Date 7 January, time 7:15 PM, Needs Action on, Add ([04](04-created.jpg)) | "Reminder added"; the reminder under Thursday, January 7 | Yes | `notify.reminder.create` committed: `fire_at` 2027-01-07T19:15:00-08:00, `actionable` true |
| 5 | Open the reminder ([05](05-details.jpg)) | Details: Thursday, January 7, 2027, 7:15 PM, Needs Action, its history | Yes | `notify.reminder.get` |
| 6 | Edit, Done with nothing changed; then change only the title, Done ([06](06-edit-nothing-changed.jpg)) | "Nothing was changed."; then the new title, same time | Yes | Nothing sent the first time; then `notify.reminder.update` with only `title`: `fire_at` unchanged |
| — | Edit "Lab meeting": notes only. Edit "Leave for the dentist": a new time | The Calendar event stays on the first; the second no longer follows one, as the form says | Yes | `anchor.minutes_before` still 15; `anchor` null and the new `fire_at` |
| 7 | Cancel Reminder, Keep Reminder; Cancel Reminder again ([07](07-cancel-confirm.jpg)) | A confirmation naming the reminder; Keep closes it and changes nothing | — | Status still `scheduled` |
| 8 | Cancel Reminder in the confirmation ([08](08-cancelled.jpg)) | "Reminder cancelled"; it is in Cancelled; its edit address says it can no longer be changed | Yes | `notify.reminder.cancel` committed: `cancelled` |
| 9 | Notifications ([09](09-notification-centre.jpg)) | The phone's date and clock; today's three notifications; the bank push that arrived during Sleep reads "Arrived silently"; the unread count | — | The unread count equals `notify.feed.list` |
| 10 | Mark as Read on "Your order shipped" ([10](10-marked-read.jpg)) | The count drops by one; the card reads "Read" | Yes | `notify.feed.mark_read` committed: `read_at` is the phone's time |
| — | Unread, Cleared, All | Only unread; what the owner cleared; everything | Yes: each has its address | — |
| 11 | Open "Take the recycling out" ([11](11-notification.jpg)); Open the reminder; Back, Back, Forward; Mark as Read | The notification's page, its reminder, and the same pages again; Read with its time | Yes | `read_at` set |
| 12 | Focus; Infra: the owner silences the phone until 10:30 (`notify.device.silence`) ([12](12-focus-silenced.jpg)) | The Focus windows on the phone's clock; without a reload, "Silence: Until Monday, January 4, 10:30 AM, On" and the quiet mark in the status bar | Yes | `notify.focus.get`: `quiet_reason` `silence` |
| 13 | Infra: clock to 9:45, `notify.reminder.fire` for Lab meeting; Notifications ([13](13-fired-silently.jpg)) | The clock reads 9:45; "Lab meeting … Arrived silently" | Yes | The reminder is `silenced` |
| — | New Reminder filled in; Infra changes the phone; Add | The reminder is added: the page reads the new version and sends the same request once more | Yes | `notify.reminder.create` committed once |
| — | Infra fires a reminder while its Cancel confirmation is open; Keep Reminder | The confirmation is not redrawn; after it closes the page shows Fired silently, with no Edit or Cancel | Yes | The reminder is `silenced` |
| 14 | A 1280×800 window ([14](14-desktop.jpg)) | The lists stay beside the open list | — | — |
| — | Direct addresses of every route; an unknown address; an address whose ID holds a period; phone width | Each opens its page; "There is no page at this address."; the period is written as %2E so the page opens; nothing scrolls sideways | — | — |
| — | Infra delivers a push between the page's three reads of the phone | The page reads again and shows the push; a mixed reading is not kept as drawn | — | The push is in `notify.feed.list` |
| — | `/reminder/new`; `/new-reminder` | The first is the page of a reminder with that ID ("This reminder is not on the phone."); New Reminder has its own address | — | — |
| — | The read-only profile: `gui-demo.cjs --profile scenario` | The same prepared phone, with no New Reminder, Edit, Cancel or Mark as Read | — | The reminders are all there; `notify.reminder.create` is refused |

No script errors and no failed requests occurred during the run (the test fails on either). The same transitions are covered without a browser by `tests/business.test.cjs` (create, update, cancel, mark read, rejected past time, silence inside focus, the wall-clock conversion across daylight saving) and by the verifier's real-MCP stages.

## Delivery evidence index

| Workflow / requirement | Scope | Reference screenshots | Implemented sequence | Business and MCP tests | Verdict and remaining gap |
| --- | --- | --- | --- | --- | --- |
| Reminder lists | Required | [compare-1](compare-1-reminder-list.jpg); layout N/A (native app; its web version needs an Apple Account) | Steps 1-2 | `tests/browser.cjs`, `tests/business.test.cjs`, `node runtime/cli.cjs verify --app apps/notify` | Passed. Layout not measured |
| Set, edit and cancel a reminder | Required | [compare-2](compare-2-new-reminder.jpg); layout N/A, as above | Steps 3-8 | Same | Passed. Layout not measured |
| Notification feed and mark read | Required | [compare-3](compare-3-lock-screen.jpg); layout N/A (part of iOS; ntfy's feed is empty for a guest) | Steps 9-11, 13 | Same | Passed. Layout not measured |
| Focus and silence (read-only) | Required | N/A (iOS Settings) | Step 12 | Same | Passed |

## Differences from the reference

- Focus, silence and clearing a notification are the owner's actions, applied as Infra events (`notify.focus.set`, `notify.device.silence`, `notify.feed.dismiss`), because the Web Host connects as the Agent. The pages show their results ("Arrived silently", "Cleared", Focus "On") and have no control for them. See "Interfaces adjusted to runtime 1.6.0" in [validation.md](../contribution/validation.md).
- A reminder's circle shows its state (open, fired, cancelled) and is not a button: marking a reminder done is not one of Notify's operations.
- Reminders are not kept in lists the owner names. "My Lists" are the two kinds Notify has: at a set time, and before a Calendar event.
- A reminder that follows a Calendar event is set by the assistant over MCP, because the event is chosen by an ID a person does not see. The pages show such a reminder with its event's time, and Edit says that a new time replaces it.
- Notifications are grouped by day, not by app, and Mark as Read is a button on each card: marking read is the Agent's one feed operation.
- The lock screen has no wallpaper picture; the stack sits on a drawn gradient.
