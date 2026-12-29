# Notify GUI evidence

Review evidence for [#191](https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/191), following [submission evidence](../../../docs/submission-evidence.md) section 1 and the [GUI standard](../../../docs/gui-standard.md). These files are not runtime assets and are not part of the App's media bundle.

## Original product and Notify side by side

The approved proposal names Apple Reminders and the iPhone's notifications as the reference, with ntfy and Gotify for the push feed. Each pair below puts one Reminders screen beside the Notify page in the same state, at the matching size.

**Every comparison here is qualitative.** Reminders is a native app, so there is no live page of it to measure: each reference is Apple's own picture of the app from a public help page, showing Apple's sample content, captured without signing in. The pairs are compared by eye and carry no layout score. Each picture says which kind of reference it is:

- **Native mobile app**: Reminders on iPhone (iOS 26), beside Notify at phone size, 375×812.
- **Desktop app**: Reminders on Mac, beside Notify in a wide window, 1280×800.

Only layout and information are compared. Notify uses none of Apple's artwork, icons or branding, and its app icons are drawn for it.

![Reminders' Flagged Smart List on iPhone, and Notify's Needs Action list](compare-1-reminder-list.jpg)
![New Reminder on iPhone, and Notify's New Reminder, both empty](compare-2-new-reminder.jpg)
![The lists screen of Reminders on iPhone, and Notify's lists screen](compare-4-lists.jpg)
![Reminders on Mac with a list open, and Notify's Scheduled list in a wide window](compare-5-desktop-list.jpg)
![iPhone Lock Screen notifications and Notify's Notification Centre](compare-3-lock-screen.jpg)

| Workflow | Reference, and its kind | Notify page in the same state | Layout | What was compared by eye, and what differs |
| --- | --- | --- | --- | --- |
| A list of reminders | **Native mobile app.** The Flagged Smart List, from [Use Smart Lists in Reminders on iPhone](https://support.apple.com/guide/iphone/use-smart-lists-iphe882772ed/ios) | `/list/flagged` at 375×812 ([compare-1](compare-1-reminder-list.jpg)) | N/A, qualitative | Alike: a round back button; the list's name large in the list's colour; an open circle, the title and a grey line under it for each reminder; a filled flag at the right; no lines, cards or arrows; a round + in the list's colour at the bottom corner. Different: Notify groups upcoming reminders under their day, shows the notes and the time, and counts the reminders under the title. |
| A new reminder, before anything is typed | **Native mobile app.** New Reminder, from [Use Reminders on your iPhone](https://support.apple.com/en-us/102484) | `/new-reminder` at 375×812 ([compare-2](compare-2-new-reminder.jpg), [step 3](03-new-reminder.jpg)) | N/A, qualitative | Alike: a round ✕ on the left, the sheet's title, a round ✓ on the right that is off until a title is typed; Title and Notes in one card; "Date & Time" above a card with a Date row and a Time row, each with a line icon. Different: Notify has no URL field and no quick toolbar; Date and Time are fields, not switches, because a reminder here always has a time; one line under the card names the phone's clock; Needs Action is a switch on the sheet. |
| The lists | **Native mobile app.** The lists screen, from [Get started with Reminders on iPhone](https://support.apple.com/guide/iphone/get-started-with-reminders-iphc7880ecd6/ios) | `/` at 375×812 ([compare-4](compare-4-lists.jpg), [step 1](01-lists.jpg)) | N/A, qualitative | Alike: tiles filled with each list's colour, with an icon, the name and the count in white; "My Lists" as rows with a round icon, a count and an arrow; a round blue + at the bottom corner. Different: Notify has a search field above the tiles and three tabs at the bottom (Reminders, Notifications, Focus), because one site holds all three parts of the phone; its tiles are Notify's own six lists. |
| A list beside the lists | **Desktop app.** A Reminders window with a list open, from the [Reminders User Guide for Mac](https://support.apple.com/guide/reminders/welcome/mac) | `/list/scheduled` at 1280×800 ([compare-5](compare-5-desktop-list.jpg), [step 19](19-desktop.jpg)) | N/A, qualitative | Alike: the tiles and My Lists in a grey column on the left with the open list's tile outlined; the open list on a white pane with its name large in its colour; the + for a new reminder at the top of that pane; search above the tiles. Different: on a Mac a new reminder is typed into the list itself, while Notify opens the New Reminder form in the pane ([step 20](20-desktop-new-reminder.jpg)); the Mac shows the count at the top right, Notify under the name; Notify's bar across the top holds the phone's clock and the three sections. |
| Read the notifications | **Native mobile system.** The Lock Screen, from [Use notifications on your iPhone or iPad](https://support.apple.com/en-us/108781) (captured 2026-11-29) | `/notifications` at 375×812 ([compare-3](compare-3-lock-screen.jpg), [step 11](11-notification-centre.jpg)) | N/A, qualitative | The Lock Screen is part of iOS and has no web page. Alike: the date and clock, then one card per notification with the app's icon and name, when it arrived, a title and text. This pair is unchanged from commit `cc463cf`. |
| A push feed | [ntfy](https://ntfy.sh/app)'s web app | `/notifications` | N/A | ntfy's web app shows a feed only for a topic that has messages. For a guest every topic opens empty (checked 2026-12-02), and filling one means publishing to ntfy's public service, which was not done. |
| A reminder's details; edit; cancel; a notification's page; Focus | The same native apps and iOS Settings | `/reminder/<id>`, `/reminder/<id>/edit`, `/notification/<id>`, `/focus` (steps 7-10, 13-14) | N/A | No public picture of the same state was found; reviewed by the ordered demonstration below. |

No pair could be measured with `gui-layout-compare`, so there is no layout run for Notify: the skill needs the original's live page (or an MHTML saved from a live session of it), and scores neither screenshots nor help pages. The web version of Reminders, [icloud.com/reminders](https://www.icloud.com/reminders/), shows only a sign-in page without an Apple Account (checked 2026-12-02). The qualitative comparison above is the alternative offered for review.

## Implementation run

- App: Notify 1.0.0 at the commit that adds this file, served by `node apps/notify/examples/gui-demo.cjs` on the unmodified public Web Host (`runtime/web/server.cjs`).
- State: the dataset phone `notify-priya` (Priya Shah, synthetic, America/Los_Angeles; two years of reminders and notifications) loaded through Core on the Sunday after the dataset ends. The demo then sets ten reminders for the coming weeks with the Agent's own `notify.reminder.create` (two of them anchored to Calendar events), plays Sunday night as Infra events (two order pushes, a bank push that arrives during Sleep, a reminder that fires) and stops the clock at Monday 2027-01-04 08:10 Pacific. The plan is [`examples/gui-demo.json`](../examples/gui-demo.json).
- Browser: Google Chrome 158.0.8127.109 (headless) driven by Playwright 1.56.1, viewport 375×812 at device scale 2 (steps 1-18) and 1280×800 (steps 19-20), browser time zone Asia/Tokyo, so every time on the pages is the phone's (Pacific) and not the browser's.
- The whole sequence is [`tests/browser.cjs`](../tests/browser.cjs): `node apps/notify/tests/browser.cjs` repeats it and writes its 58 checks to `.artifacts/notify/report.json`. Each step below reads its result back through the Agent's MCP tools; Infra steps are applied by the test through Core on the same run.

## Ordered demonstration

| Step | Action on the page | Visible result | Persists after reload | MCP readback |
| --- | --- | --- | --- | --- |
| 1 | Open the access link ([01](01-lists.jpg)) | The lists with their counts; the phone's clock reads 8:10 AM, Monday, January 4 | — | The Scheduled, All and Cancelled counts equal `notify.reminder.list` |
| — | Each of the six tiles and two lists, then Lists | Each opens its own page and returns | — | — |
| 2 | Scheduled ([02](02-scheduled.jpg)) | Under Today: "Lab meeting, 9:45 AM · 15 min before the 10:00 AM Calendar event", then the days after | — | `notify.reminder.list {status: "scheduled"}` |
| — | Needs Action | The upcoming flagged reminders, each with its flag (the Notify side of [compare-1](compare-1-reminder-list.jpg)) | — | The same number as flagged, scheduled reminders in `notify.reminder.list` |
| — | Fired, Show 30 earlier | 60 rows | Yes: the address carries the count | — |
| — | Search "rent"; search "zeppelin" | The reminders that mention it; "No reminder mentions …" | Yes: the address carries the word | The same count as a search over `notify.reminder.list` |
| 3 | Scheduled, the round +: New Reminder, empty ([03](03-new-reminder.jpg)) | The empty sheet. The confirm button (✓, named Add) is off, and stays off for a title of spaces | — | — |
| 4 | A title and notes, Add without a time; then 7:00 AM today, Add ([04](04-refused-past-time.jpg)) | "Choose the date and the time …"; "The reminder time has already passed." The form stays open | — | The number of reminders is unchanged |
| 5 | **Add.** Date 7 January, time 7:15 PM, Needs Action on, Add ([05](05-added.jpg)) | **Saved.** The page is the Scheduled list; "Reminder added"; the new reminder is marked and brought into view under Thursday, January 7. Its row's address is `/reminder/<id>` | See step 6 | `notify.reminder.get` for that ID: `fire_at` 2027-01-07T19:15:00-08:00, `actionable` true, `scheduled`. `notify.reminder.list` holds one more reminder than before, and one with this title and time, under the same ID |
| 6 | **Refresh.** Reload the page ([06](06-after-reload.jpg)) | The reminder is listed once, at the same address; the count of reminders is the same as before the reload | Yes | `notify.reminder.list` is unchanged: still one more than before the Add |
| 7 | Open the reminder ([07](07-details.jpg)) | Details: Thursday, January 7, 2027, 7:15 PM, Needs Action, its history | Yes | `notify.reminder.get` |
| 8 | Edit, Done with nothing changed; then change only the title, Done ([08](08-edit-nothing-changed.jpg)) | "Nothing was changed."; then the new title, same time | Yes | Nothing sent the first time; then `notify.reminder.update` with only `title`: `fire_at` unchanged |
| — | Edit "Lab meeting": notes only. Edit "Leave for the dentist": a new time | The Calendar event stays on the first; the second no longer follows one, as the form says | Yes | `anchor.minutes_before` still 15; `anchor` null and the new `fire_at` |
| 9 | Cancel Reminder, Keep Reminder; Cancel Reminder again ([09](09-cancel-confirm.jpg)) | A confirmation naming the reminder; Keep closes it and changes nothing | — | Status still `scheduled` |
| 10 | Cancel Reminder in the confirmation ([10](10-cancelled.jpg)) | "Reminder cancelled"; it is in Cancelled; its edit address says it can no longer be changed | Yes | `notify.reminder.cancel` committed: `cancelled` |
| 16 | **Saved, but the list cannot be read.** New Reminder "Collect the parcel", Add; the test cuts the connection right after the save ([16](16-saved-list-not-read.jpg)) | The page still leaves the form: the Scheduled list with the new reminder marked, "Reminder added", and a notice "Saved. The phone could not be read again just now …" with Refresh. There is no Add to press again | — | One reminder with this title |
| — | The connection returns; Refresh | The notice goes; the reminder is listed once, at the address of the ID the MCP list gives | Yes | Still one |
| — | **The answer to Add is lost once.** "Book the car service", Add; Core saves it and the test drops the answer | The page sends the same request again by itself and shows the list with the reminder marked | Yes | Two sends with one request ID; one reminder |
| 17 | **No answer at all.** "Return the library card", Add; Core saves it, and the test drops every answer while the page tries three times ([17](17-no-answer-try-again.jpg)) | The form says it is not known yet whether the reminder was saved. Its fields are locked and its one button is Try Again; Add is not offered | — | One reminder already (the page cannot know) |
| 18 | The connection returns; Try Again ([18](18-saved-once.jpg)) | The Scheduled list with the reminder marked, at the address of its ID | Yes: after a reload each of the three is listed once | Four sends with one request ID; one reminder |
| — | The same reminder typed again, every field the same, Add | "The phone already has a reminder exactly like this one, so it was not saved again." | — | Still one |
| 11 | Notifications ([11](11-notification-centre.jpg)) | The phone's date and clock; today's three notifications; the bank push that arrived during Sleep reads "Arrived silently"; the unread count | — | The unread count equals `notify.feed.list` |
| 12 | Mark as Read on "Your order shipped" ([12](12-marked-read.jpg)) | The count drops by one; the card reads "Read" | Yes | `notify.feed.mark_read` committed: `read_at` is the phone's time |
| — | Unread, Cleared, All | Only unread; what the owner cleared; everything | Yes: each has its address | — |
| 13 | Open "Take the recycling out" ([13](13-notification.jpg)); Open the reminder; Back, Back, Forward; Mark as Read | The notification's page, its reminder, and the same pages again; Read with its time | Yes | `read_at` set |
| 14 | Focus; Infra: the owner silences the phone until 10:30 (`notify.device.silence`) ([14](14-focus-silenced.jpg)) | The Focus windows on the phone's clock; without a reload, "Silence: Until Monday, January 4, 10:30 AM, On" and the quiet mark in the status bar | Yes | `notify.focus.get`: `quiet_reason` `silence` |
| 15 | Infra: clock to 9:45, `notify.reminder.fire` for Lab meeting; Notifications ([15](15-fired-silently.jpg)) | The clock reads 9:45; "Lab meeting … Arrived silently" | Yes | The reminder is `silenced` |
| — | New Reminder filled in; Infra changes the phone; Add | The reminder is added: the page reads the new version and sends the same request once more | Yes | `notify.reminder.create` committed once |
| — | Infra fires a reminder while its Cancel confirmation is open; Keep Reminder | The confirmation is not redrawn; after it closes the page shows Fired silently, with no Edit or Cancel | Yes | The reminder is `silenced` |
| 19 | A 1280×800 window ([19](19-desktop.jpg)) | The lists stay beside the open list | — | — |
| 20 | The + in the list's bar ([20](20-desktop-new-reminder.jpg)) | New Reminder opens beside the lists; the round + of the phone layout is not shown | — | — |
| — | Direct addresses of every route; an unknown address; an address whose ID holds a period; phone width | Each opens its page; "There is no page at this address."; the period is written as %2E so the page opens; nothing scrolls sideways | — | — |
| — | Infra delivers a push between the page's three reads of the phone | The page reads again and shows the push; a mixed reading is not kept as drawn | — | The push is in `notify.feed.list` |
| — | `/reminder/new`; `/new-reminder` | The first is the page of a reminder with that ID ("This reminder is not on the phone."); New Reminder has its own address | — | — |
| — | The read-only profile: `gui-demo.cjs --profile scenario` | The same prepared phone, with no New Reminder, Edit, Cancel or Mark as Read | — | The reminders are all there; `notify.reminder.create` is refused |

The steps are listed by workflow; the test runs steps 16-18 before step 11. No script errors and no failed requests occurred during the run (the test fails on either); the requests the test itself cuts in steps 16-18 are the only ones not counted. The same transitions are covered without a browser by `tests/business.test.cjs` (create, update, cancel, mark read, rejected past time, silence inside focus, the wall-clock conversion across daylight saving) and by the verifier's real-MCP stages.

## Delivery evidence index

| Workflow / requirement | Scope | Reference screenshots | Implemented sequence | Business and MCP tests | Verdict and remaining gap |
| --- | --- | --- | --- | --- | --- |
| Reminder lists | Required | [compare-1](compare-1-reminder-list.jpg), [compare-4](compare-4-lists.jpg) (native mobile), [compare-5](compare-5-desktop-list.jpg) (desktop); qualitative, layout N/A (native app; its web version needs an Apple Account) | Steps 1-2, 19 | `tests/browser.cjs`, `tests/business.test.cjs`, `node runtime/cli.cjs verify --app apps/notify` | Passed. Layout not measured |
| Set, edit and cancel a reminder | Required | [compare-2](compare-2-new-reminder.jpg) (native mobile); qualitative, layout N/A, as above | Steps 3-10, 16-18, 20 | Same | Passed. Layout not measured |
| Notification feed and mark read | Required | [compare-3](compare-3-lock-screen.jpg) (native mobile); qualitative, layout N/A (part of iOS; ntfy's feed is empty for a guest) | Steps 11-13, 15 | Same | Passed. Layout not measured |
| Focus and silence (read-only) | Required | N/A (iOS Settings) | Step 14 | Same | Passed |

## Differences from the reference

- Focus, silence, opening and clearing a notification are the owner's actions, applied as Infra events (`notify.focus.set`, `notify.device.silence`, `notify.feed.read`, `notify.feed.dismiss`), because the Web Host connects as the Agent. The pages show their results ("Arrived silently", "Cleared", Focus "On") and have no control for them. See "Interfaces adjusted to runtime 1.6.0" in [validation.md](../contribution/validation.md).
- A reminder's circle shows its state (open, fired, cancelled) and is not a button: marking a reminder done is not one of Notify's operations.
- Reminders are not kept in lists the owner names. "My Lists" are the two kinds Notify has: at a set time, and before a Calendar event.
- A reminder that follows a Calendar event is set by the assistant over MCP, because the event is chosen by an ID a person does not see. The pages show such a reminder with its event's time, and Edit says that a new time replaces it.
- A reminder's row opens its details, as a tap on a reminder does in Reminders; the row has no arrow and no info button.
- Notifications are grouped by day, not by app, and Mark as Read is a button on each card: marking read is the Agent's one feed operation.
- The lock screen has no wallpaper picture; the stack sits on a drawn gradient.
