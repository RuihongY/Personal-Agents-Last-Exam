#!/usr/bin/env python3
"""Reach each layout pair's state in a real browser and measure it with the repository's gui-layout-compare skill.

    python3 scripts/layout-states.py SIDE OUT.json SHOTS_DIR --width W --height H [--access URL] [--only a,b]

SIDE is ref | cand | ref-phone | cand-phone. `ref` opens the public Mealie demo (the one product Platewright mirrors),
`cand` opens Platewright on the shared Web Host (--access is the access URL the Host prints). For every state the
script evaluates the skill's FACTS and saves the facts and a picture with the skill's shoot(), in the JSON shape
layout_facts.py writes, so layout_compare.py scores the two files. Python standard library and playwright only; the
skill's scripts are found in the checkout (skills/env/skills/gui-layout-compare/scripts) or in LAYOUT_SKILL_SCRIPTS.

Every page is measured as a whole page: before the facts are taken the page is scrolled through its first 2400 px
(so lazy pictures load) and back, and while a Mealie dialog is open its scroll lock (the class
v-overlay-scroll-blocked on the root element, which shrinks the document to one screen) is lifted, so the dialog is
measured with the whole page behind it, as Platewright's dialogs are.

Nothing is created, saved or deleted on the demo: Mealie is signed in with the demo account its login page prints
(read from the page); dialogs are opened, measured and closed with Escape; no form is submitted. On the App side no
form is submitted either.
"""
import argparse, asyncio, json, os, re, sys, time

sys.path.insert(0, os.environ.get('LAYOUT_SKILL_SCRIPTS') or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'skills', 'env', 'skills', 'gui-layout-compare', 'scripts'))
import layout_facts as LF  # noqa: E402

M = 'https://demo.mealie.io'
# The Mealie demo is reset and edited by its visitors, so a recipe or list can disappear. These are the ones the
# committed measurement used; MEALIE_RECIPE and MEALIE_LIST (environment) point the script at others.
MEALIE_RECIPE = M + '/g/home/r/' + os.environ.get('MEALIE_RECIPE', 'aalsterse-vlaaien')
MEALIE_LIST = M + '/shopping-lists/' + os.environ.get('MEALIE_LIST', 'b94fc0ca-f3b4-4c03-8121-4760115fd651')
SETTLE = 2500
UNLOCK = "() => document.documentElement.classList.remove('v-overlay-scroll-blocked')"


async def settle(p, ms=SETTLE):
    try:
        await p.wait_for_load_state('networkidle', timeout=20000)
    except Exception:
        pass
    try:
        await p.evaluate('document.fonts.ready')
    except Exception:
        pass
    await p.wait_for_timeout(ms)


async def go(p, url, ms=SETTLE):
    await p.goto(url, wait_until='domcontentloaded', timeout=90000)
    await settle(p, ms)


async def whole_page(p):
    """scroll through the first 2400 px so lazy pictures and cards load, then back to the top"""
    for y in (600, 1200, 1800, 2400):
        await p.evaluate(f'window.scrollTo(0, {y})')
        await p.wait_for_timeout(350)
    await p.evaluate("() => { window.scrollTo(0, 0); for (const d of document.querySelectorAll('dialog[open]')) d.scrollTop = 0; }")
    await p.wait_for_timeout(500)


# ---------------------------------------------------------------- reference states (Mealie)
async def mealie_login(ctx):
    p = await ctx.new_page()
    await go(p, M + '/login', 3500)
    body = await p.inner_text('body')
    # The demo prints its account on the login page; use exactly what it prints.
    user = re.search(r'Username:\s*(\S+)', body)
    word = re.search(r'Password:\s*(\S+)', body)
    if not (user and word):
        raise RuntimeError('the Mealie demo no longer prints its demo account on the login page')
    print('mealie demo banner:', body.split('\n')[0][:80], flush=True)
    await p.locator('input').first.fill(user.group(1))
    await p.locator('input[type=password]').fill(word.group(1))
    await p.get_by_role('button', name='Login').first.click()
    await settle(p, 4000)
    print('after mealie login:', p.url, flush=True)
    await p.close()


def url_state(u, ms=SETTLE):
    async def f(p):
        await go(p, u, ms)
        await whole_page(p)
    return f


async def opened(p):
    await p.wait_for_timeout(1500)
    await p.evaluate(UNLOCK)
    await p.wait_for_timeout(400)
    print('  dialog:', (await p.evaluate("() => (document.querySelector('.v-overlay--active .v-card') || {}).innerText || ''"))[:80].replace('\n', ' | '), flush=True)


async def ref_plan_dialog(p):
    # The planner's edit view: the first "+" under a day opens "Create a New Meal Plan".
    await go(p, M + '/household/mealplan/planner/edit')
    await whole_page(p)
    info = await p.evaluate("""() => [...document.querySelectorAll('main button')].map((b, i) => { const r = b.getBoundingClientRect();
      return [i, Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), (b.innerText || '').trim()]; })""")
    rows = {}
    for i, x, y, w, t in info:
        if not t and w <= 48:
            rows.setdefault(y, []).append((x, i))
    first = next((sorted(v)[0][1] for y, v in sorted(rows.items()) if len(v) >= 4), None)
    if first is None:
        raise RuntimeError('no "+" under a day on the planner')
    await p.locator('main button').nth(first).click()
    await opened(p)


async def ref_last_made(p):
    await go(p, MEALIE_RECIPE)
    await whole_page(p)
    await p.locator('button:has-text("Last Made")').first.click(timeout=8000)
    await opened(p)


async def ref_delete(p):
    await go(p, MEALIE_RECIPE + '?edit=true')
    await whole_page(p)
    await p.locator('button:has-text("Delete")').first.click(timeout=8000)
    await opened(p)


async def ref_add_item(p):
    await go(p, MEALIE_LIST)
    await whole_page(p)
    i = p.get_by_placeholder('Add item', exact=False).first
    if await i.count():
        await i.click(timeout=5000)
    else:
        await p.locator('.v-field:has(label:has-text("Add item"))').first.click(timeout=8000)
    await p.wait_for_timeout(1500)


async def ref_list_confirm(p):
    # A list-level confirmation over the list: the checked section's delete button asks first (cancelled).
    await go(p, MEALIE_LIST)
    await whole_page(p)
    row = p.locator('text=/item(s)? checked/i').first
    await row.scroll_into_view_if_needed()
    box = await row.bounding_box()
    btns = await p.evaluate("""y => [...document.querySelectorAll('main button')].map((b, i) => { const r = b.getBoundingClientRect();
      return [i, Math.round(r.left), Math.round(r.top), (b.innerText || '').trim()]; }).filter(x => Math.abs(x[2] - y) < 30 && !x[3])""", box['y'])
    if len(btns) < 2:
        raise RuntimeError('no delete button on the checked section')
    await p.locator('main button').nth(sorted(btns, key=lambda x: x[1])[-2][0]).click()
    await opened(p)


MEALIE_WEEK = M + '/household/mealplan/planner/view'
REF = {
    'p01-planner': url_state(MEALIE_WEEK),
    'p02-this-week': url_state(MEALIE_WEEK),
    'p03-plan-form': ref_plan_dialog,
    'p05-cook-form': ref_last_made,
    'p06-recipe-box': url_state(M + '/g/home'),
    'p07-recipe': url_state(MEALIE_RECIPE),
    'p08-edit-form': url_state(MEALIE_RECIPE + '?edit=true'),
    'p09-archive-confirm': ref_delete,
    'p11-household': url_state(M + '/household/members'),
    'p12-shopping': url_state(MEALIE_LIST),
    'p12b-lists': url_state(M + '/shopping-lists'),
    'p13-add-item': ref_add_item,
    'p14-update-confirm': ref_list_confirm,
    'p15-pantry': url_state(M + '/group/data/foods'),
    'p16-activity': url_state(M + '/g/home/recipes/timeline'),
}
REF_PHONE = {
    'p17-phone-week': url_state(MEALIE_WEEK),
    'p18-phone-recipe': url_state(MEALIE_RECIPE),
    'p19-phone-shopping': url_state(MEALIE_LIST),
}


# ---------------------------------------------------------------- candidate states (Platewright)
IDLE = """() => document.querySelector('#app')?.getAttribute('aria-busy') === 'false'
  && !document.querySelector('#records .empty h3')?.textContent.startsWith('Loading')
  && !document.querySelector('.pw-panel[aria-busy="true"]')"""


async def idle(p):
    await p.wait_for_function(IDLE, timeout=20000)
    await p.wait_for_timeout(400)


def cand(route, *steps):
    """open the view's own address, then the steps that reach the state"""
    async def f(p, base):
        await p.goto(base + route, wait_until='domcontentloaded', timeout=60000)
        await p.wait_for_function("() => document.querySelector('#records')?.children.length", timeout=20000)
        await idle(p)
        for s in steps:
            await s(p)
        await whole_page(p)
        await settle(p, 1200)
    return f


async def plan_form(p):
    await p.click('button[aria-label^="Plan a meal on Tuesday"]')
    d = p.locator('dialog[data-operation="platewright.plan.slot.set"]'); await d.wait_for(timeout=20000)
    await d.locator('select').nth(0).select_option('breakfast')
    await d.locator('input[aria-label="Find a recipe"]').first.fill('pancakes')
    await d.locator('[role=option][data-recipe-id="rec-banana-pancakes"]').click()
    await d.locator('button:has-text("+ Add a guest")').click()
    await d.locator('input[aria-label="Guest name"]').fill('Priya')
    await d.locator('select[aria-label="Guest need"]').select_option('allergy')
    await d.locator('select[aria-label="Guest need"] + span select').select_option('egg')
    await d.locator('button:has-text("Add need")').click()
    await p.wait_for_function("() => /Priya: Unsafe/.test(document.querySelector('dialog[open] .pw-chosen')?.textContent || '')", timeout=20000)


async def cook_form(p):
    await p.wait_for_selector('dialog.pw-sheet[open]', timeout=20000)
    await p.click('dialog.pw-sheet .pw-actions button:has-text("Mark cooked")')
    d = p.locator('[data-operation="platewright.plan.slot.mark"]'); await d.wait_for(timeout=20000)
    await d.locator('label.pw-checks input[type=checkbox]').check()


async def edit_title(p):
    d = p.locator('[data-operation="platewright.recipes.update"]'); await d.wait_for(timeout=20000)
    await d.locator('label.field:has-text("Title") input').fill('Sweet potato green curry for Saturdays')


async def archive_confirm(p):
    # the same confirmation over a recipe that exists in the reference household; it is closed, not confirmed
    await p.click('.pw-actions button:has-text("Archive")')
    await p.locator('dialog[data-operation="platewright.recipes.update"]').wait_for(timeout=20000)


async def add_form(p):
    await p.fill('.pw-quickadd input', 'Paper napkins'); await p.click('.pw-quickadd button')
    await p.locator('dialog[data-operation="platewright.shopping.item.set"]').wait_for(timeout=20000)


async def regen_confirm(p):
    await p.click('#records .pw-banner button:has-text("Update the list")')
    await p.locator('dialog[data-operation="platewright.shopping.generate"]').wait_for(timeout=20000)


CAND = {
    'p01-planner': cand('#/mealplan?week=2026-11-09'),
    'p02-this-week': cand('#/mealplan'),
    'p03-plan-form': cand('#/mealplan?week=2026-11-09', plan_form),
    'p05-cook-form': cand('#/mealplan?meal=2026-11-08%3Adinner', cook_form),
    'p06-recipe-box': cand('#/recipes'),
    'p07-recipe': cand('#/recipes/rec-green-curry'),
    'p08-edit-form': cand('#/recipes/rec-green-curry?edit=true', edit_title),
    'p09-archive-confirm': cand('#/recipes/rec-green-curry', archive_confirm),
    'p11-household': cand('#/household'),
    'p12-shopping': cand('#/shopping-lists/current'),
    'p12b-lists': cand('#/shopping-lists'),
    'p13-add-item': cand('#/shopping-lists/current', add_form),
    'p14-update-confirm': cand('#/shopping-lists/current', regen_confirm),
    'p15-pantry': cand('#/pantry'),
    'p16-activity': cand('#/timeline'),
}
CAND_PHONE = {
    'p17-phone-week': cand('#/mealplan'),
    'p18-phone-recipe': cand('#/recipes/rec-green-curry'),
    'p19-phone-shopping': cand('#/shopping-lists/current'),
}


async def cancel_dialogs(p):
    try:
        await p.keyboard.press('Escape')
        await p.wait_for_timeout(300)
    except Exception:
        pass


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('side'); ap.add_argument('out'); ap.add_argument('shots')
    ap.add_argument('--width', type=int, required=True); ap.add_argument('--height', type=int, required=True)
    ap.add_argument('--access'); ap.add_argument('--only', default='')
    a = ap.parse_args()
    jobs = {'ref': REF, 'ref-phone': REF_PHONE, 'cand': CAND, 'cand-phone': CAND_PHONE}[a.side]
    if a.only:
        jobs = {k: v for k, v in jobs.items() if k in a.only.split(',')}
    os.makedirs(a.shots, exist_ok=True)
    rel = os.path.relpath(a.shots, os.path.dirname(os.path.abspath(a.out)))
    got = json.load(open(a.out)) if a.only and os.path.exists(a.out) else {}
    from playwright.async_api import async_playwright
    view = {'viewport': {'width': a.width, 'height': a.height}, 'device_scale_factor': 1,
            'locale': 'en-US', 'timezone_id': 'America/New_York'}
    async with async_playwright() as pw:
        b = await pw.chromium.launch(headless=True)
        ctxs = {}
        if a.side.startswith('ref'):
            ctxs['mealie'] = await b.new_context(**view)
            await mealie_login(ctxs['mealie'])
        else:
            ctxs['app'] = await b.new_context(**view)
            p = await ctxs['app'].new_page()
            await p.goto(a.access, wait_until='domcontentloaded'); await settle(p, 1500); await p.close()
            base = a.access.split('#')[0].rstrip('/') + '/'
        for name, job in jobs.items():
            failed = {'facts_version': 9, 'url': ''}
            if a.side.startswith('ref'):
                p = await ctxs['mealie'].new_page()
                run = job(p)
            else:
                p = await ctxs['app'].new_page()
                run = job(p, base)
            try:
                await run
                seen = await p.evaluate("() => (document.title + ' ' + (document.body ? document.body.innerText : '')).slice(0, 2000)")
                if LF.CHALLENGE.search(seen):
                    raise RuntimeError('the page is a bot check or queue, not the page itself')
                f = await p.evaluate(LF.FACTS)
                await LF.shoot(p, os.path.join(a.shots, LF.shot_name(name)), f)
                f['shot'] = os.path.join(rel, LF.shot_name(name))
                got[name] = f
                f['captured_at'] = time.strftime('%Y-%m-%d %H:%M:%S %Z')
                print(f'{LF.summary(name, f)}  title "{(await p.title()).strip()[:60]}"  url {p.url[:120]}  scroll_h {f.get("scroll_h")}  at {f["captured_at"]}', flush=True)
            except Exception as e:
                got[name] = {**failed, 'url': p.url, 'measurement_error': f'{type(e).__name__} {e}'[:200]}
                print(f'{name}: not measured: {got[name]["measurement_error"]}', flush=True)
            await cancel_dialogs(p)
            await p.close()
        await b.close()
    with open(a.out, 'w') as fh:
        json.dump(got, fh, indent=1)
    print(f"{sum('measurement_error' not in v for v in got.values())} of {len(got)} measured -> {a.out}")


asyncio.run(main())
