# Passage layout comparison

Measured with the [`gui-layout-compare`](../../../../skills/env/skills/gui-layout-compare/SKILL.md) skill: both sides are opened in a real browser and the structure the browser laid out is compared. This is layout evidence for the [GUI evidence index](../README.md), not App acceptance.

**Result: average 0.86 over 2 page(s), pass mark 0.50, pass.** Open [`report/index.html`](report/index.html) from a checkout for the two pictures of each pair side by side and its structure table; the same tables are in [`layout-compare.txt`](layout-compare.txt). The originals were measured on 2026-12-05, the App side on 2026-12-16.

| Pair | Original page | Passage page | Score |
| --- | --- | --- | --- |
| `home` | https://www.cpp.edu/international/students/index.shtml, the office's home page (cookie banner answered with its Reject All button) | `http://127.0.0.1:<port>/` | 0.78 |
| `travel-signature` | https://cpp.edu/international/students/isso-forms/travel-signature-request.shtml (cookie banner answered with its Reject All button) | `http://127.0.0.1:<port>/eforms/travel-signature` | 0.95 |

No pair carries the tool's note that a page is more alike another reference page.

Not measured (N/A, with the reasons in the [evidence index](../README.md)): the request e-form and the page after Submit (behind each university's sign-in; compared by eye with a public help article's screenshots), My Requests, a request's page and My I-20 (a student's own records behind Cal Poly Pomona's sign-in; its [ISSS portal](https://cpp-isss.terradotta.com/_portal/) shows only a welcome page and Login without it).

## How it was run

```sh
# 1. The App, on the dataset account `passage-p09` (LI Haoran)
node apps/passage/examples/gui-demo.cjs --port 4544

# 2. Both sides, with the access link step 1 prints
python3 examples/workflows/trip-paperwork/layout-capture.py --passage "http://127.0.0.1:<port>/#access=<token>"

# 3. Score, and write report/
cd apps/passage/evidence/layout
python3 ../../../../skills/env/skills/gui-layout-compare/scripts/layout_compare.py reference.json candidate.json --title "Passage and the original pages" > layout-compare.txt
```

[`layout-capture.py`](../../../../examples/workflows/trip-paperwork/layout-capture.py) evaluates the skill's own `FACTS` and saves each picture with its `shoot`, in the JSON shape of `scripts/layout_facts.py`.

- App: Passage 1.0.0 at the commit that adds these files, on the unmodified public Web Host (`runtime/web/server.cjs`).
- State: the dataset account `passage-p09` (LI Haoran, synthetic) as delivered, at 2026-12-18 09:30 Pacific.
- Browser: Google Chrome 158.0.8127.108, headless, through Playwright 1.56.0 for Python; viewport 1280×800, device scale 1; settle time 2500 ms after load. Facts version 9.
- Originals: the live pages, opened without an account on 2026-12-05 (the first run was on 2026-12-02). No MHTML capture was made or kept. The App side was measured again on 2026-12-12, after the review of 2026-12-09 removed the drawn pictures (Home 0.61), and on 2026-12-16, after the review of that day asked for licensed photographs on Home (0.78), both times against the reference facts of 2026-12-05 (the original was not opened again). Python Playwright was not available for those runs, so the same `FACTS` and `shoot` were driven from Node Playwright (1.56) in Google Chrome at the same viewport and settle time.
- The request e-form and the student's records sit behind the university's sign-in, so only the office's public home and travel-signature pages are measured (see the N/A rows in the [evidence index](../README.md)).

## Files

- `reference.json`, `candidate.json`: the measured facts of each page, with its address.
- `shots-ref/`, `shots-app/`: the picture of what was measured (the first 2400 px at the window's width).
- `layout-compare.txt`: each pair's score and structure table.
- `report/`: the report page with its pictures. It loads nothing from elsewhere.

The pictures and addresses were checked for personal data: the originals are public pages opened without an account, and the App pages show only the synthetic dataset account.
