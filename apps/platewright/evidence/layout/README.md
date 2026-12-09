# Layout comparison: Platewright and Mealie

Platewright's web page mirrors one product, [Mealie](https://demo.mealie.io), and every pair below compares a Platewright page with the Mealie page for the same workflow state. Measured with the repository skill `gui-layout-compare` (`skills/env/skills/gui-layout-compare`, facts version 9, run unchanged).

| Run | Pairs | Average | Result |
| --- | --- | --- | --- |
| Desktop, 1280 × 900 ([layout-compare.txt](layout-compare.txt), [report/index.html](report/index.html)) | 15 of 15 scored | **0.71** (0.7146) | pass (mark 0.50), complete |
| Phone, 390 × 844 ([phone/layout-compare.txt](phone/layout-compare.txt), [phone/report/index.html](phone/report/index.html)) | 3 of 3 scored | **0.77** (0.7693) | pass (mark 0.50), complete |

The report pages load nothing from elsewhere; open them from a checkout (GitHub shows HTML as source). No capture failed. Earlier measurements of this package compared the page against four products (Mealie, Tandoor, Grocy and a Paprika image) and gave desktop 0.71 over 15 pairs and phone 0.83 over 3; they are replaced by this run and no longer used.

**N/A, in neither list** (Mealie has no page in the same workflow state; the views are gaps, see [../reference-pairs.md](../reference-pairs.md#gaps)): the meal's dialog with the check per person (Mealie's planner opens the recipe, it has no meal detail), the substitution preview and variant (Mealie has no such screen), and a member's dated needs (Mealie keeps no needs per member; its household settings page holds household preferences, a different state).

## What was measured

| Item | Value |
| --- | --- |
| App | `platewright` 1.0.0 at App code commit `ac1cd0a` (the page commit; later commits change only scripts, evidence and documents) |
| Host | the shared Web Host `runtime/web/server.cjs` on Node 22.23.1, `--registry apps/platewright/web.registry.json --run layout --profile sandbox`, a fresh state directory (the reference household, loaded time Sun 8 Nov 2026 08:00 America/New_York; account `platewright-nora`, synthetic) |
| Browser | Chromium 147.0.7727.15 headless shell (Python Playwright 1.59.0, Python 3.12); Google Chrome is not installed, so `pw.chromium.launch()` is used, which is what `--browser chromium` does |
| Viewport | 1280 × 900 for the desktop pairs, 390 × 844 for the phone pairs, device scale 1, the same on both sides |
| Settle time | reference: network idle, fonts ready, then 2.5 s; Platewright: the page idle (no read in flight, This week filled), then 1.2 s. Both sides are then scrolled through their first 2,400 px and back, so lazy pictures load before the facts are taken |
| Whole pages | every page is measured as a whole page, never one screen: the facts cover the document's first 2,400 px and each picture is the page's first 2,400 px (the skill's `shoot()`). While a Mealie dialog is open, Mealie's scroll lock (the class `v-overlay-scroll-blocked` on the root element, which shrinks the document to the window) is lifted, so the dialog is measured with the whole page behind it, as Platewright's dialogs are. The measured page heights are in the table below; the two of 900 px (Mealie's members page, Platewright's lists overview) are pages no taller than the window |
| Reference capture | the live Mealie demo (version "nightly", as its login page states) on 2026-12-03 between 16:22:33 and 16:24:52 PST (2026-12-04 00:22–00:24 UTC); each page's time is below and in `captured_at` in the facts files |
| Candidate capture | 2026-12-03 16:25:04–16:27:05 PST, at commit `ac1cd0a` |

## Commands

From the repository root, with Python 3.9+ and `pip install playwright` (`python3 -m playwright install --only-shell chromium`):

```sh
node runtime/web/server.cjs --app platewright --registry apps/platewright/web.registry.json --run layout --profile sandbox --state-dir /tmp/pw-layout
#   prints the access URL A
D=apps/platewright/scripts/layout-states.py
python3 -I $D ref        reference.json        shots-ref --width 1280 --height 900
python3 -I $D ref-phone  phone/reference.json  phone/shots-ref --width 390 --height 844
python3 -I $D cand       candidate.json        shots-app --width 1280 --height 900 --access "$A"
python3 -I $D cand-phone phone/candidate.json  phone/shots-app --width 390 --height 844 --access "$A"
S=skills/env/skills/gui-layout-compare/scripts
python3 -I $S/layout_compare.py reference.json candidate.json --title "Platewright and Mealie (desktop 1280x900)" > layout-compare.txt
(cd phone && python3 -I ../$S/layout_compare.py reference.json candidate.json --title "Platewright and Mealie (phone 390x844)" > layout-compare.txt)
```

`scripts/layout-states.py` (Python standard library and playwright only) reaches each state and evaluates the skill's `FACTS` and `shoot()` from `layout_facts.py`, writing the same JSON shape. A driver is needed because Mealie's sign-in form has to be filled (with the demo account its login page prints, read from the page) and because the dialogs are states reached by clicks. On the demo it opens pages and dialogs and closes them with Escape: nothing is created, saved, changed or deleted, and no form is submitted on either side. Platewright's states are reached through their own addresses (`#/mealplan?week=…`, `#/recipes/<id>?edit=true`, …). The Mealie recipe and shopping list it opens are set by `MEALIE_RECIPE` and `MEALIE_LIST`, because visitors of the demo add and delete records.

No MHTML was saved; the facts files are enough to rerun the scoring (the report needs the pictures, which are in `report/shots/` and `phone/report/shots/`). No face of a real person appears in the Mealie pictures (the avatars are Mealie's drawn illustrations); nothing needed blurring.

## Pages

"Structures" is how many of the skill's 13 structures (top bar, side rail, columns, widest column, content start and width, cards across, card width and height, list row width and height, cells per row, picture share) were present on at least one side and so compared.

| Pair | Mealie page as measured (time, height) | Platewright page (height) | Score | Structures |
| --- | --- | --- | --- | --- |
| p01-planner | https://demo.mealie.io/household/mealplan/planner/view?start=2026-11-29&end=2026-12-05, the week view (16:22:33, 1,787 px) | `#/mealplan?week=2026-11-09`, next week, all seven days (2,479 px) | 0.78 | 10 |
| p02-this-week | the same planner (16:22:40, 1,787 px) | `#/mealplan`, the current week as it opens: This week, the earlier days folded, today (2,257 px) | 0.72 | 10 |
| p03-plan-form | https://demo.mealie.io/household/mealplan/planner/edit?start=2026-11-29&end=2026-12-05, "+" under the first day: "Create a New Meal Plan" dialog, closed (16:22:50, 1,665 px) | next week, "+" on Tuesday: the plan dialog, pancakes chosen, guest Priya with an egg allergy (not saved) (2,479 px) | 0.63 | 11 |
| p05-cook-form | https://demo.mealie.io/g/home/r/aalsterse-vlaaien, "Last Made": the "I Made This" dialog, closed (16:22:58, 1,629 px) | `#/mealplan?meal=2026-11-08%3Adinner`, "Mark cooked": the dialog over the meal, pantry option ticked (not saved) (2,257 px) | 0.31 | 13 |
| p06-recipe-box | https://demo.mealie.io/g/home (16:23:06, 11,528 px) | `#/recipes` (4,216 px, every page loaded) | 1.00 | 8 |
| p07-recipe | https://demo.mealie.io/g/home/r/aalsterse-vlaaien (16:23:13, 1,629 px) | `#/recipes/rec-green-curry` (1,907 px) | 0.64 | 10 |
| p08-edit-form | the same recipe with `?edit=true` (16:23:21, 3,349 px) | `#/recipes/rec-green-curry?edit=true`, title changed (not saved) (1,854 px) | 0.71 | 10 |
| p09-archive-confirm | the edit page, "Delete": the "Delete Recipe" dialog, closed (16:23:31, 3,349 px) | the curry, "Archive": the confirmation (not confirmed) (1,907 px) | 0.87 | 10 |
| p11-household | https://demo.mealie.io/household/members (16:23:37, 900 px) | `#/household` (900 px) | 0.54 | 7 |
| p12-shopping | https://demo.mealie.io/shopping-lists/b94fc0ca-f3b4-4c03-8121-4760115fd651, "Bring Integration Test List" (16:23:44, 1,599 px) | `#/shopping-lists/current` (3,474 px) | 0.85 | 7 |
| p12b-lists | https://demo.mealie.io/shopping-lists (16:23:50, 1,408 px) | `#/shopping-lists` (900 px) | 0.29 | 7 |
| p13-add-item | the list of p12, "Add item" field focused (16:23:58, 1,599 px) | the list, "Paper napkins" typed in the Add item field, add dialog open (not saved) (3,474 px) | 0.85 | 7 |
| p14-update-confirm | the list of p12, its checked section's list-level confirmation ("Are you sure you want to uncheck all items?"), closed (16:24:07, 1,664 px) | the list, "Update the list" confirmation (not confirmed) (3,474 px) | 0.87 | 7 |
| p15-pantry | https://demo.mealie.io/group/data/foods, Data Management, Foods (16:24:14, 2,218 px) | `#/pantry` (2,783 px) | 0.79 | 8 |
| p16-activity | https://demo.mealie.io/g/home/recipes/timeline (16:24:21, 10,089 px) | `#/timeline` (4,337 px) | 0.88 | 8 |
| p17-phone-week | the planner of p01 at 390 px (16:24:38, 2,845 px) | `#/mealplan` at 390 px (3,293 px) | 0.92 | 7 |
| p18-phone-recipe | the recipe of p07 at 390 px (16:24:45, 2,269 px) | `#/recipes/rec-green-curry` at 390 px (2,700 px) | 0.55 | 7 |
| p19-phone-shopping | the list of p12 at 390 px (16:24:52, 1,751 px) | `#/shopping-lists/current` at 390 px (3,862 px) | 0.84 | 3 |

Ten of the fifteen desktop pairs compare eight or more structures. The Platewright side is `http://127.0.0.1:<port>/` plus the address given; its title is "Platewright · PALE" on every page, so the pictures and the address show the state.

## Differences kept, with the rows that show them

- **p05 cook form 0.31.** Mealie records a meal as made from the recipe page ("Last Made" opens "I Made This" over the recipe, whose two columns count); Platewright marks a planned meal cooked from the meal, so its dialog stands over the planner, whose day cards count as a grid (2 × 451 px) and whose dialog rows (42 px) have no counterpart, while the recipe page's columns (2 vs –) are missing. The state is the same (recording that a dish was cooked); the page behind it differs because a Platewright meal belongs to the plan.
- **p12b lists overview 0.29.** The demo has fourteen lists, so its overview is a list of rows (768 × 64); the household has one current list, so the overview shows one row card and forms no list, and its few lines of text set no content box (content start and width "–"). The layout is Mealie's; the household's data has one list.
- **p11 household 0.54.** The demo household has one member, so Mealie's table forms no list, while Platewright's four members form rows (968 × 60, 4 cells): the same table, more members.
- **p18 phone recipe 0.55 and p07 recipe 0.64.** The curry has four steps, so its instruction cards form a card group on the phone (1 × 346 px) and a list on the desktop (612 × 122 px); the measured Mealie recipe has two steps, below the skill's three-block minimum, so it forms neither. Top bar, columns, content and pictures agree at 73–100%.
- **p03 plan form 0.63.** Mealie's dialog is a date picker and a recipe search (one column); Platewright's dialog adds who is eating and the guests with their needs, which form rows (326 px, 5 cells) that Mealie's dialog has not.
- Colours and type sizes are listed by the tool and not scored: Platewright keeps its own green app bar and type.
