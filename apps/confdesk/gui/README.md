# ConfDesk Web App

`site/` is ConfDesk's own conference participant desk: `index.html`, `app.js` (the routes and pages), `bridge.js` (the connection to the Host), `confdesk.css` `img/` (the letter seal and the option icons, all drawn for this App) and `img/photos/` (the photograph in the conference banner, from Wikimedia Commons under CC0, CC BY or CC BY-SA; [`credits.json`](site/img/photos/credits.json) gives each one's title, author, licence, source page, the original file's SHA-1 and what was changed, and the site shows them on `/credits`, linked from every page's footer). The public Web Host (`runtime/web/server.cjs`) serves these files as they are, signs the browser in with the access link and forwards only the Agent's permitted MCP tools; nothing under `runtime/` is changed. `src/view.js` is the escaped reviewer renderer.

From the repository root:

```sh
node apps/confdesk/examples/gui-demo.cjs --port 4543            # as delivered
node apps/confdesk/examples/gui-demo.cjs --when before --port 4543   # before the registration
```

Open the access link it prints. It loads an account from the evaluation dataset through Core (see [`../examples/gui-demo.json`](../examples/gui-demo.json)), so the pages show that account's real history. `node runtime/web/server.cjs --app confdesk --registry registry.paperwork.json --run web-demo --profile sandbox` serves the same pages on the small shipped fixture; `--profile scenario` on a fresh run is the read-only view, where the controls that change anything are not offered.

## How the pages work

- **One state.** Each page reads through the Agent's MCP tools: `confdesk.conference.get`, `confdesk.paper.status`, `confdesk.registration.get`, `confdesk.letter.get`, and `confdesk.register.preview` on steps 2 and 4. The two writes are `confdesk.register.confirm` and `confdesk.letter.request_correction`. A write carries the version the page last read and a request ID; if something else changed the App first, the page reads again and sends the same request once more, so the answer shown is the business one.
- **Addresses.** Every page has its own address (see the table in the [App README](../README.md#gui)) and the Host returns the site for any of them, so a reload, Back, Forward and a direct link open the same page in the same state. Choices that a page needs to redraw itself are in the address; nothing is kept in browser storage.
- **Changes from outside.** The pages read the App again every few seconds and when the window comes back into view, and redraw only when its version changed and nothing is being typed or confirmed. Results of Infra events therefore appear without a reload.
- **Refusals.** A business refusal is shown in the App's own words beside the control that caused it, and the page then shows the current state.
- **Checks.** [`../tests/browser.cjs`](../tests/browser.cjs) clicks through every page and control in a real browser on the dataset account, reads each result back over MCP, and fails on any script error or failed request.
