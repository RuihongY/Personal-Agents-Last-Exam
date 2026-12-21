# PaleAir web pages: design specification

This document covers the PaleAir web pages in `apps/paleair/gui/`: their layout, components, interactions and wording. It adds App-specific rules to the repository's [GUI standard](../../../docs/gui-standard.md). The tests named in section 9 enforce these rules. A change to the pages should follow this document, or change it in the same commit.

The pages are plain JavaScript (`app.js`), one stylesheet (`style.css`) and pure formatting helpers (`format.mjs`). The public Host (`runtime/web/server.cjs`) serves them. Every read and write goes through the same Agent MCP tools an agent uses, so the pages and MCP share one PaleAir state.

## 1. Principles

1. **One state.** A page shows only what PaleAir's tools return and changes only what they change. It never keeps a second copy of a trip, price or seat that could drift from PaleAir.
2. **No invented rules.** The pages state PaleAir's rules in PaleAir's words (`policies.get`, a tool's refusal message) and enforce only format checks that PaleAir also makes. A refusal message is written for the Agent, so the pages put its record IDs and ISO times in words (`plainMessage` in `format.mjs`): "Flight PA221-2027-02-27" reads "Flight PA221 on Sat, Feb 27", and "Offer hof-004/3JC52C" reads "This offer". If no tool exposes a fact, the pages do not show it. For example, there is no "account holder" badge, because no Agent tool returns `owner_person_id`.
3. **Nothing is charged, refunded or canceled on the first click.** Every money-moving or trip-ending action shows its exact effect first, then asks for a second, labeled confirmation (section 6.1).
4. **The address is the page.** Each page has its own route. Search inputs, filters and the chosen section live in the address, so reload, back, forward and a pasted link show the same page.
5. **Reference layout, own identity.** The information sits where a major US airline puts it: dark header, booking card over a hero, fare columns beside each flight, and a summary box beside the details. Names, colors and marks are PaleAir's own.

## 2. Pages

| Route | Page (h1) | Main column | Side box | Reached from |
| --- | --- | --- | --- | --- |
| `/` | Where to next? | Booking card with tabs: Book, Flight status, Check-in, My trips | — | Header "Book" |
| `/flights?from&to&depart[&return]&travelers[&sort&stops&airline&time]` | Depart on: *date* (Return on: *date*) | Search strip, filter chips, one row per flight: the flight card, then one fare cell per brand | — | Home search, strip "Update" |
| `/book/review` | Review trip and pay | Your trip, Travelers, Travel credits, Payment, Fare rules | Trip total, then Price details after "Review price" | A fare cell |
| `/trips/{id}/confirmation` | Your trip is booked (or on hold) | Flights, travelers | Trip summary, next steps | Purchase |
| `/trips` | My trips | Find by confirmation number; Upcoming and Past tabs of trip cards | — | Header "My trips" |
| `/trips/{id}` | *Origin* to *destination* | Flights with each traveler's seat, ticket and check-in, Travelers (bags, services, corrections, split), Payment and receipts, Notices | Trip summary and every action on the trip | A trip card |
| `/trips/{id}/seats[?slice&segment]` | Choose seats | One tab per flight, seat map, legend | Travelers on this flight, Save seats | Trip details |
| `/trips/{id}/change[?slice=0\|1]` | Change flight | Which flight, new date, flights on that date with the trip's fare | Your current flight, then Price of this change | Trip details |
| `/trips/{id}/cancel` | Cancel trip (Cancel booking for a hold) | Flights, travelers, cancellation rules | What you get back, then Review cancellation, Cancel trip | Trip details |
| `/trips/{id}/offer` | PaleAir's offer | Each open offer: keep, decline, refund or move to a listed flight | Your answer, then Confirm | Trip details banner |
| `/trips/{id}/checkin` | Check in | Each flight with its check-in window and travelers | About check-in | Trip details |
| `/status?flight&date` | Flight status | Lookup form, status card | Your flights (one link per upcoming flight) | Header, home tab |
| `/account[#travelers\|#payment\|#credits\|#notices]` | Account | Saved travelers, Payment methods, Travel credits, Text and email notices | — | Header avatar and "Account" |

An address with a confirmation number instead of a trip id (`/trips/K7ZQ2M`) is replaced by the trip's own address. An unknown trip shows "Trip not found" with a link to My trips. A malformed query shows a plain explanation, never a script error.

## 3. Layout

- **Width.** Content is centered at a maximum of 1120 px with 16 px side padding.
- **Header.** A black bar: logo, main menu (Book, My trips, Flight status, Account), and the account chip on the right. The current section is underlined and carries `aria-current="page"`.
- **Back link.** Pages under a trip start with a back link ("‹ Trip details", "‹ My trips") above the h1.
- **Manage-page head.** Trip pages repeat the same head: h1 with the trip status badge, then the route, the confirmation number and the dates.
- **Main column and side box.** On wide screens the main column sits on the left and the side box (`.price-box`, 355 px) on the right. The side box sticks while the page scrolls. It holds the page's summary and its decisive buttons.
- **Grouping by distance.** The lines of one item sit closer together than to the next item, so each line reads as part of its own item. A list whose items have more than one line, such as "Your flights" on the status page, separates its items with a rule. A table's first line starts at least 12 px below the text above it.

### Breakpoints

| Width | Name | Changes |
| --- | --- | --- |
| > 860 px | Desktop | As above. Brand headings sit over the fare columns. |
| ≤ 860 px | Narrow (tablet) | The side box moves below the main column and stops sticking, except on trip details, where it moves above the lists so the trip's actions come first. The menu wraps to its own row. The brand headings are hidden. Each flight becomes one bordered card with its fare cells side by side inside it; a fare cell that cannot be chosen still names its brand. The search strip uses three rows: From ⇄ To, Depart and Return, Travelers and Update. On the seat map, unsaved picks get a bar with Save seats that stays at the bottom of the screen. |
| ≤ 520 px | Phone | From and To each take the full width, with the swap button between them, so city names are not cut off. |

On narrow screens a choice that fills the side box (a change preview, an answer to an offer) moves focus to the box's heading, which also scrolls it into view (section 6.5).

Screenshots of every page at 390, 768 and 1280 px come from `scripts/gui-screenshots.cjs` (section 9).

## 4. Visual tokens

| Token | Value | Use |
| --- | --- | --- |
| `--ink` | #111820 | Body text |
| `--muted` | #5b6573 | Notes, secondary text, disabled labels |
| `--line` | #d4d9e1 | Borders and rules |
| `--navy` / `--navy-deep` | #0b2a5b / #071c3d | Hero, brand headings, side box top rule, compare table header |
| `--blue` / `--blue-dark` | #1b4fd8 / #123aa6 | Links, primary buttons, focus outline, chosen items |
| `--sky` | #e8f0ff | Chosen item background, hover on secondary buttons |
| `--ok` | #157347 | Good states: ticketed, on time, usable credit |
| `--warn` | #a3470d | Needs attention: delayed, new time, few seats left, on hold |
| `--bad` | #b3261e | Errors, canceled, destructive buttons |
| `--radius` | 4 px | Panels, fields, cells (buttons are fully rounded, 22 px) |

Type sizes: h1 is 32 px on most pages, 22 px capitals over flight results and 40 px in the hero. h2 is 18 px in panels. Body text is 15–16 px. Notes are 13 px. Flight times are 24 px, and fare prices are 22 px on desktop and 18 px in a phone fare row. Status and brand words in badges are 12 px bold capitals.

## 5. Components

| Component | Class | Rules |
| --- | --- | --- |
| Primary button | `.btn` | The one action that moves the task forward in its region ("Find flights", "Review price", "Purchase", "Confirm change and pay $X"). At most one per panel or side box. |
| Secondary button | `.btn.secondary` | Other actions on the same level ("Edit choices", "Keep my trip", "Choose seats"). |
| Danger button | `.btn.danger` | Only for the second step of an irreversible action ("Cancel trip" after the refund is shown). |
| Link button | `.link-btn` | Opens an inline form in place ("Correct name or details", "Edit", "Remove"). |
| Photograph | `figure.photo` | A real, openly licensed photograph from `public/photos/`, listed in `photos.json` with its source, author and license. Its credit sits underneath: "Photo: *author*, *license*", each linked to its page, plus ", resized" where the license asks for changes to be marked. Photos appear for each destination on Home ("Where PaleAir flies"), on trip cards and in trip details (the destination), and in flight details (one per aircraft model). The alt text describes the scene without naming a real place. The Harbor City photo behind the Home booking card is decorative (empty alt), and its credit is set under the hero. No drawn or generated picture stands in for a photo. |
| Panel | `.panel` | A titled group in the main column. Its title is an h2. |
| Side box | `.price-box` | The summary and decisive buttons of the page. Its children are stacked with a 10 px gap (`.stack` when wrapped). |
| Flight card | `.flight-card` | Stops and layover, times, airports, flight numbers, and a Details toggle (`aria-expanded`). |
| Fare cell | `.fare-cell` | A button with the price, the brand and the seats left. Its accessible name starts with what it shows and names the flight, so no two cells share a name ("From $254.68 Standard, 3 seats left at this price, PA214, Nonstop, departing 7:40 AM"). If the fare cannot be chosen, the cell is disabled and shows the brand and the reason ("Standard: Only 1 left, not enough for 2 travelers"). |
| Fare row | `.fare-row` | One flight and its fare cells. It is a list item, so a flight's prices always stay with it. |
| Badge | `.badge` + `ok`/`warn`/`bad` | A status in words: trip status, flight status, credit status. A flight named in PaleAir's offer gets a neutral badge ("Named in PaleAir's offer"): the pages never recommend an option. |
| Banner | `.banner` + `ok`/`warn` | The outcome of a finished action, or why an action is not available, with a way forward. |
| Note | `.panel-note` | Rules and explanations in PaleAir's words. |
| Error | `.form-error`, `.page-error` | Carries `role="alert"`. It says what went wrong and what to do next. |
| Dialog | `<dialog>` | Used only for reading (Compare fare types). It is modal, labeled, and closes with × or Escape. Live refreshes pause while it is open. |
| Tabs | `.tabs` | Switch what the page shows (My trips Upcoming or Past, a seat map per flight). The current tab carries `aria-current`. |
| Booking-card tabs | `.card-tabs` | The home card follows the ARIA tabs pattern: `role="tablist"`, `tab` and `tabpanel`, arrow keys, Home and End. Each panel is built once, so switching tabs keeps what was typed. |
| Section links | `.section-links` | Jump within one page that shows every section (Account). They are styled as links, not tabs, because nothing is hidden. |

Flight status words, used wherever a flight is shown:

| PaleAir status | Words | Tone |
| --- | --- | --- |
| `scheduled`, time unchanged | On time | ok |
| `scheduled`, time moved by PaleAir | New time, plus "Booked for *time*" | warn |
| `delayed` | Delayed (the status page adds the length, such as "Delayed 50 min") | warn |
| `departed` | Departed | neutral |
| `arrived` | Arrived | ok |
| `canceled` | Canceled | bad |

## 6. Interaction rules

### 6.1 Two steps for anything that charges, refunds or ends a trip

| Task | First step (nothing changes) | Second step (PaleAir commits) |
| --- | --- | --- |
| Book | "Review price" → `bookings.preview` | "Purchase" → `bookings.confirm` |
| Change flight | A fare cell → `changes.preview` | "Confirm change and pay $X" or "Confirm change" → `changes.confirm` |
| Cancel | "Review cancellation" → `cancel.preview` | "Cancel trip" (danger) → `cancel.confirm` |
| Answer an offer | Choose an option (shown in the side box) | "Confirm" → `offers.accept` or `offers.decline` |
| Checked bags | Choose a number (the fee is shown) | "Confirm bags" → `bags.set` |
| Remove a traveler, split a booking | Choose (named in a confirmation; a split says that each mover's share of what was paid for fares moves with them and nothing is charged or refunded) | "Remove" or "Move to a new booking"; a traveler who still holds usable travel credit cannot be removed |

The amount on the confirming button is the previewed amount. A preview is dropped, with a message asking to review again, when anything it depends on changes: the chosen flights' schedule, the fare's price or whether it can be sold, the chosen credits, the trip (by an agent, an event or the bank), or the user's choices. A cancellation preview is compared with the trip as read right after it, so a change that the preview already reflects does not drop it. Actions that move no money, such as notice settings, seats on fares that include them, special services and check-in, are saved with one button and report the result.

When a trip has an open PaleAir offer, the change and cancel pages name it first, with what it allows and its deadline, because it may move the trip or refund it at no charge. A canceled flight does not block a paid change; only a departed flight does.

After a purchase, the confirmation replaces the review page in the browser history, so Back goes to the flights, not to a price that was already bought.

### 6.2 Requests

- Every write sends `expected_version` and a fresh `request_id`. A `stale_version` refusal of a preview or a confirm is retried once at PaleAir's current version, and PaleAir's business checks still apply. PaleAir's version covers all of its data, so a change anywhere (an alert setting, another trip) makes a write stale. Writes that set a value outright with no preview are therefore checked before they are sent again: checked bags and a ticket correction re-read the trip and are retried only if that traveler's bags, name, ticket and earlier corrections, and the trip's status and fare, are as the page showed them. Otherwise the page refuses with "This changed after the page was drawn", drops the draft (bags) and shows the trip as it is now, so the user decides again with the current value. A saved traveler is sent again only if its record is still as the user last saw it (for an edit) or no one added the same traveler meanwhile (for an add); an edit made elsewhere is named on the Account page before it can be replaced.
- While a request is in flight, the controls that could send another one are disabled, including the choices a preview depends on. A double click therefore sends one request, and an answer always matches what the page shows.
- If the connection drops before PaleAir answers, the page says so and offers to try again. Trying again resends the identical request (same `request_id`), so PaleAir replays its first answer and nothing happens twice. Once any later write gets through, older lost requests are forgotten.
- Every page that knows the trip checks its history for the lost `request_id` and reports what PaleAir did. A lost purchase keeps its price, and the review page looks for the booking in My trips before anything else is sent. A lost "Add traveler" keeps the form as it was sent until it is found or sent again.
- PaleAir's refusals are shown in PaleAir's words, next to the control that caused them.

### 6.3 Live updates

- Pages re-read PaleAir every 8 seconds and when the window regains focus, so changes made through MCP, by events or by the clock appear without a reload.
- A refresh is skipped while the user is typing in a field, while a dialog is open and while a request is in flight. An older read never draws over a newer one (`latestOnly`).
- A refresh redraws only when what PaleAir returned has changed. Drafts (chosen travelers, a typed name, a chosen seat) survive a redraw, and are reconciled with what changed underneath: a bag count that now equals the draft closes the draft, a seat pick for a traveler who left the trip is dropped, a ticket name corrected elsewhere replaces the name in an open correction form (with a note), and an account traveler changed elsewhere is named before the form overwrites it.
- A success note that a later outside change may have made untrue is removed when that change arrives.
- A refresh that fails is shown above the page ("This page could not be updated…") and tried again; after an action, the page is redrawn even if the re-read fails, so its buttons come back.

### 6.4 Forms and validation

- Fields have visible labels. Format checks (a flight number like PA214, a date inside the schedule window, a name present) run before sending and name the field to fix. Business rules are left to PaleAir.
- A field that does not apply is disabled and looks disabled, for example Return on a one-way search.
- A control that cannot be used says why, nearby or in its accessible name ("Not enough seats at this fare", "PaleAir Basic fares cannot be changed").
- After an inline form opens, focus moves to its first field. A ticket correction over PaleAir's limit is not sent; the count explains why and focus returns to the first-name field.

### 6.5 Focus and announcements

- `#app` is `aria-busy` until a page has drawn its first data.
- After a link is followed, the window title names the page, the page starts at the top and focus moves to the h1. Back and forward keep the browser's own behavior.
- A polite status line (`role="status"`) announces quiet outcomes such as "Updated" and "Change previewed", and the result of every action. Errors use `role="alert"`.
- A redraw keeps focus on the same control (found by its id, or by its group and value for radio buttons and checkboxes). A control that is disabled while a request is out gets focus back when it is enabled again.
- When a choice fills the side box (a reviewed price, a change preview, a cancellation, an answer to an offer), focus moves to the box's heading. After a change, cancellation or offer answer is confirmed, focus moves to the banner that says what happened.

### 6.6 Navigation

- Internal links use the router (`data-link`), so the page changes without a reload. Modified clicks open new tabs as usual.
- Addresses are checked before anything is read: airport codes are upper-cased and must be PaleAir airports, dates must be real dates, the return must not be before the departure. A failing address shows "This link does not work" with the reason. An airline filter with no flights stays shown as chosen ("XX (no flights)").
- Every list a user can act on (flights, trips, options) is a list with list items, and every action names its object ("Preview change to PA216 departing 11:28 AM, Standard $254.68 per traveler").

## 7. Wording

- American English, plain words, sentence case on buttons ("Review price", "Keep my trip").
- Dates as "Sat, Feb 20" in lists and "Saturday, February 20, 2027" in headings. Times as "8:00 AM", local to the airport, with "+1" when the arrival is the next day. Deadlines that are not a flight's own time (an offer's deadline, a hold's release time, free cancellation) are shown in the departure city's time and say so: "(Harbor City time)".
- Facts come from PaleAir's tools, not from the page: check-in hours, the partner airline, the number of cities and countries, how long travel credit is valid. PaleAir has no passenger types, so the pages say "travelers", not "adults".
- Rules are stated as PaleAir applies them. For example, free cancellation within 24 hours refunds the fares of flights not yet flown and restores travel credit; bag and change fees are not refunded.
- Money as "$1,234.56". Credits and refunds name where the money goes ("Refund to Visa ending 4417").
- No raw enum names, internal ids or timestamps. Confirmation numbers, ticket numbers and flight numbers are shown because travelers use them.
- Explanations name the cause and the way forward: "Your return flight is on Fri, Feb 26. Choose a departure date on or before it, or change the return flight first."

## 8. Accessibility

- One h1 per page, h2 for panels and the side box, and no skipped levels.
- Every control has an accessible name, and a name that repeats across rows includes its object ("Delay notices for trip T8VV42", "Download PDF of the booking receipt, Feb 15, 2027"). The name starts with the visible text (WCAG 2.5.3); the object is added as visually hidden text.
- Toggles expose state (`aria-pressed` on offer choices and change cells, `aria-expanded` on Details). Results fare cells are buttons that go to the next step, so they carry no pressed state.
- State is never shown by color alone: an unsaved seat pick is white with a dashed border, a saved seat is filled.
- Primary controls are at least 44 px tall. Focus is always visible (a 2 px blue outline).
- Pictures and icons that carry no information are hidden from assistive technology.

## 9. Tests and evidence

| What | Where | Run |
| --- | --- | --- |
| Formatting and date helpers | `tests/gui-format.test.cjs` | `node --test tests/*.test.cjs` |
| Host, routes and edge inputs to every tool the pages call | `tests/gui-host.test.cjs` | same |
| Workflows in a real browser (30 tests): booking, live updates, lost answers, races with an Agent, time passing, every page at phone size, and the interaction rules of section 6 (an open offer named before paying, a codeshare twin counted as the booked flight, drafts that follow outside changes, an edit made elsewhere named before it is replaced, a stale write sent again only when what it edits is unchanged) | `tests/gui-browser.cjs` | `npm run test:gui` |
| Design rules on every page at 390, 768 and 1280 px: no horizontal overflow, one h1 and no skipped heading levels, named controls, alerts for errors, fares inside their flight's row, 44 px primary controls, the lines of a list item closer together than to the next item, and a table at least 12 px below the text above it | `tests/gui-design.cjs` | `npm run test:gui` |
| Screenshots of every page at three widths, with a manifest (commit, browser, viewport, run, clock) | `scripts/gui-screenshots.cjs` | `node apps/paleair/scripts/gui-screenshots.cjs --out apps/paleair/evidence/gui` |

Set `PALE_BROWSER_CHANNEL=chrome` to use an installed Chrome instead of Playwright's Chromium.
