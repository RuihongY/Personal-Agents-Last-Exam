# Notify Web App

`site/` is Notify's own site: `index.html`, `app.js` (the routes and pages), `bridge.js` (the connection to the Host), `time.js` (dates and times on the phone's clock), `notify.css` and `img/` (the sending Apps' icons, drawn for this App). The public Web Host (`runtime/web/server.cjs`) serves these files as they are, signs the browser in with the access link and forwards only the Agent's permitted MCP tools; nothing under `runtime/` is changed. `src/view.js` is the escaped reviewer renderer.

From the repository root:

```sh
node apps/notify/examples/gui-demo.cjs --port 4541
```

Open the access link it prints. It loads a phone from the evaluation dataset through Core, sets the coming weeks' reminders with the Agent's own tools and plays one night of pushes and a fired reminder as Infra events (see [`../examples/gui-demo.json`](../examples/gui-demo.json)), so the pages show two years of history and a live Monday morning. `node runtime/web/server.cjs --app notify --registry registry.notify.json --run web-demo --profile sandbox` serves the same pages on the small shipped fixture; `--profile scenario` on a fresh run is the read-only view, where New Reminder, Edit, Cancel and Mark as Read are not offered.

## How the pages work

- **One state.** Each page reads through the Agent's MCP tools: `notify.reminder.list`, `notify.feed.list` and `notify.focus.get`. The four writes are `notify.reminder.create`, `notify.reminder.update`, `notify.reminder.cancel` and `notify.feed.mark_read`. A write carries the version the page last read and a request ID; if the phone changed first (a reminder fired, a push arrived), the page reads again and sends the same request once more, so the answer shown is the business one.
- **The phone's clock.** `notify.focus.get` gives the device time zone and the phone's current time. Every date and time on a page is formatted in that zone, "Today" is the phone's date, and a date and time typed into New Reminder are read as the phone's wall clock (with the zone's offset at that moment, across daylight saving). The browser's own zone is never used.
- **Addresses.** Every page has its own address (see the table in the [App README](../README.md#gui)) and the Host returns the site for any of them, so a reload, Back, Forward and a direct link open the same page. How many earlier rows a list shows and what was searched are in the address; nothing is kept in browser storage.
- **Changes from outside.** The pages read the phone again every few seconds and when the window comes back into view, and redraw only when something changed and no form or confirmation is open. A reminder that fires, a push that arrives and a Focus that starts therefore appear without a reload.
- **Refusals.** A business refusal (for example a time that has passed) is shown in the App's own words on the form, which stays open.
- **Checks.** [`../tests/browser.cjs`](../tests/browser.cjs) clicks through every page and control in a real browser on the dataset phone, reads each result back over MCP, and fails on any script error or failed request.
