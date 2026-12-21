# ConfDesk layout comparison

Measured with the [`gui-layout-compare`](../../../../skills/env/skills/gui-layout-compare/SKILL.md) skill: both sides are opened in a real browser and the structure the browser laid out is compared. This is layout evidence for the [GUI evidence index](../README.md), not App acceptance.

**Result: average 0.68 over 1 page, pass mark 0.50, pass.** Open [`report/index.html`](report/index.html) from a checkout for the two pictures side by side and the structure table; the same table is in [`layout-compare.txt`](layout-compare.txt).

ConfDesk's original is ConfTool, the only platform its pages are compared with. ConfTool's pages for an author (the overview, the submissions, the four registration steps, the registration, the letters and the account) are served only after signing in to a conference's ConfTool installation, so they are N/A here; the [evidence index](../README.md#original-pages-and-confdesk-side-by-side) gives each one's reason and the ConfTool documentation picture for review by eye. One ConfTool page of a kind ConfDesk has is public: the personal-data form, which ConfTool opens as "Register New" and which holds the details a visa invitation letter is made from (the EATS 2026 installation asks on it whether a visa invitation letter is required). It is paired with ConfDesk's form for those details.

| Pair | ConfTool page | ConfDesk page | Score |
| --- | --- | --- | --- |
| `letter-correction` | https://www.conftool.net/eats2026/register.php (the 23rd EATS Annual Conference, ConfTool Pro 2.8.116; the form as it first opens, nothing entered) | `http://127.0.0.1:<port>/letters/correction` (the form as it first opens, the details on file filled in, nothing sent) | 0.68 |

No pair carries the warning that a page is more alike another reference page (there is one pair).

## How it was run

```sh
# 1. The App, on the dataset account `confdesk-wss27-p09` (LI Haoran), as delivered
node apps/confdesk/examples/gui-demo.cjs --port 4561

# 2. Both sides, with the access link step 1 prints
python3 examples/workflows/trip-paperwork/layout-capture.py --confdesk "http://127.0.0.1:<port>/#access=<token>"

# 3. Score, and write report/
cd apps/confdesk/evidence/layout
python3 ../../../../skills/env/skills/gui-layout-compare/scripts/layout_compare.py reference.json candidate.json --title "ConfDesk and ConfTool" > layout-compare.txt
```

[`layout-capture.py`](../../../../examples/workflows/trip-paperwork/layout-capture.py) evaluates the skill's own `FACTS` and saves each picture with its `shoot`, in the JSON shape of `scripts/layout_facts.py`.

- App: ConfDesk 1.0.0 at the commit that adds these files, on the unmodified public Web Host (`runtime/web/server.cjs`).
- State: the dataset account `confdesk-wss27-p09` (LI Haoran, WSS 2027, synthetic) as delivered, at 2026-12-18 09:00 Pacific: registered, with the letter of 16 December, no correction requested.
- Browser: Google Chrome 158.0.8127.108, headless, through Playwright 1.56.0 for Python; viewport 1280×800, device scale 1; settle time 2500 ms after load. Facts version 9.
- Original: the live page, opened without an account on 2026-12-05 (Pacific). Nothing was typed into it, nothing was submitted and no terms were accepted; it showed no cookie banner. No MHTML capture was made or kept. The App side was measured again on 2026-12-12, after the review of 2026-12-09 removed the drawn pictures (0.79), and on 2026-12-16, after the review of that day asked for a licensed photograph in the banner (0.68), both times against the reference facts of 2026-12-05 (the original was not opened again). Python Playwright was not available for those runs, so the same `FACTS` and `shoot` were driven from Node Playwright (1.56) in Google Chrome at the same viewport and settle time.

## Reading the worst rows

- **Top bar height** (193 against none): ConfTool draws the conference banner as the page's own background picture behind a transparent 200 px header block, and its bar is a 900 px navigation strip under that block, so the facts find no bar across the top. ConfDesk's banner is a header element. Both pages show the same thing there: a conference banner, then a bar with the desk's links. 
- **Picture share** (17% against none): the same cause. ConfTool's banner photograph is the page's background, which the facts do not count; ConfDesk's photograph is an image in its header. By eye both pages open with a photograph across the top.
- **List row height** (37 against 26 px): the same rows of a label column beside a field; ConfDesk's fields are 28 px tall, ConfTool's 20 px.
- Content start (190 against 197), content width (834 against 876), row width (898 against 891) and two cells per row agree: one centred 900 px column of headed blocks, each row a label column and a field.

## Files

- `reference.json`, `candidate.json`: the measured facts of each page, with its address.
- `shots-ref/`, `shots-app/`: the picture of what was measured (the first 2400 px at the window's width).
- `layout-compare.txt`: the pair's score and structure table.
- `report/`: the report page with its pictures. It loads nothing from elsewhere.

The pictures and addresses were checked for personal data: the original is a public, empty form opened without an account, and the App page shows only the synthetic dataset account.
