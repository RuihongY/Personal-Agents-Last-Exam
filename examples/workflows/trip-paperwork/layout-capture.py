#!/usr/bin/env python3
"""Layout facts for the trip-paperwork portals and their original pages, for gui-layout-compare.

    python3 examples/workflows/trip-paperwork/layout-capture.py --visaslot URL --confdesk URL --passage URL

Each URL is the access link an App's examples/gui-demo.cjs prints (omit an App to skip it). For
every App it writes apps/<app>/evidence/layout/reference.json and candidate.json with the pictures
of what was measured, using FACTS and shoot from the skill's own scripts/layout_facts.py, at the
viewport of the GUI evidence (1280 x 800). Then score each App with scripts/layout_compare.py.

Reference pages are the live originals, opened without an account. Nothing is typed into them and
nothing is submitted; a cookie banner is answered with its "Reject All" button; the booking page's
payment notice is closed with its own x, not accepted. Two booking states have no address of their
own and are reached by the page's own choices (application center, service, applicant type, date).
Needs Python 3.9+, `pip install playwright` and Google Chrome.
"""
import argparse
import asyncio
import importlib.util
import json
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
spec = importlib.util.spec_from_file_location("layout_facts", os.path.join(ROOT, "skills/env/skills/gui-layout-compare/scripts/layout_facts.py"))
lf = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lf)

WIDTH, HEIGHT, SETTLE = 1280, 800, 2500
BLS = "https://software.blsgermanyvisa.com/bls_appmnt/bls-appointment-usa/"


async def bls(page, state):
    """The BLS booking page for Los Angeles, Schengen, Individual; `state` is calendar (the date picker
    open) or date (the first available day chosen, the next choice not made)."""
    await lf.load(page, BLS, SETTLE)
    for select, text in (("#valCenterLocationId", "Los Angeles"), ("#valCenterLocationTypeId", "Schengen"), ("#valAppointmentForMembers", "Individual")):
        url = await page.evaluate("([s, t]) => { const o = [...document.querySelector(s).options].find(o => o.text.trim() === t); return o ? o.value : null; }", [select, text])
        if not url:
            raise RuntimeError(f'the booking page has no "{text}" choice')
        await lf.load(page, url, SETTLE)  # each choice is a link of its own
    await page.evaluate("() => { const x = document.querySelector('#myModal .close'); if (x) x.click(); }")  # close the payment notice, do not accept it
    await page.wait_for_timeout(800)
    # The page scrolls inside an inner container. It is measured unscrolled, so its header and banner
    # are where the browser laid them out; the date picker is opened without scrolling to it.
    await page.evaluate("() => document.querySelector('#valAppointmentDate').focus({preventScroll:true})")
    await page.wait_for_timeout(1200)
    if state == "date":
        await page.evaluate("() => document.querySelector('.datepicker-days td.label-available').click()")
        try:
            await page.wait_for_load_state("networkidle", timeout=20000)
        except Exception:
            pass
        await page.wait_for_timeout(SETTLE)
        await page.evaluate("() => { const x = document.querySelector('#myModal .close'); if (x && x.offsetParent) x.click(); }")
        await page.wait_for_timeout(800)
    # For the picture only, after measuring: bring the form into the window (and, in the calendar
    # state, let the date picker place itself again where the field now is).
    again = "f.blur(); f.focus({preventScroll:true});" if state == "calendar" else ""
    return "() => { const f = document.querySelector('#valAppointmentDate'); f.scrollIntoView({block:'center'}); " + again + " }"


async def plain(page, url, reject=None):
    await lf.load(page, url, SETTLE)
    if reject:  # decline non-essential cookies with the banner's own button
        button = page.get_by_role("button", name=reject)
        if await button.count():
            await button.first.click()
            await page.wait_for_timeout(1200)


# name -> (how to reach the original, the App's route)
PAIRS = {
    # Documents, Manage Appointments, an appointment and Reschedule have no BLS page in the same state:
    # its checklist is a PDF, and its cancel, reprint and reschedule pages ask for a reference number
    # first. They are N/A, with the reasons in apps/visaslot/evidence/README.md.
    "visaslot": {
        "book-calendar": (lambda p: bls(p, "calendar"), "/book?center=de-losangeles&pick=date"),
        "book-date": (lambda p: bls(p, "date"), "/book?center=de-losangeles&date=2027-01-12"),
    },
    # ConfDesk's original is ConfTool. Only one of its pages that ConfDesk has is public: the personal-data form
    # (the 23rd EATS Annual Conference's installation, "Register New" as it first opens, nothing entered), where
    # ConfTool takes the details a visa invitation letter is made from. Every other ConfTool page needs an account.
    "confdesk": {
        "letter-correction": (lambda p: plain(p, "https://www.conftool.net/eats2026/register.php"), "/letters/correction"),
    },
    # My Requests and My I-20 are a student's own records behind the university's sign-in: N/A, with the
    # reasons in apps/passage/evidence/README.md.
    "passage": {
        "home": (lambda p: plain(p, "https://www.cpp.edu/international/students/index.shtml", "Reject All"), "/"),
        "travel-signature": (lambda p: plain(p, "https://cpp.edu/international/students/isso-forms/travel-signature-request.shtml", "Reject All"), "/eforms/travel-signature"),
    },
}


async def record(page, name, out_dir, shots, into, source, frame_picture=None):
    seen = await page.evaluate("() => (document.title + ' ' + (document.body ? document.body.innerText : '')).slice(0, 2000)")
    if lf.CHALLENGE.search(seen):
        raise RuntimeError("the page is a bot check or queue, not the page itself")
    facts = await page.evaluate(lf.FACTS)
    os.makedirs(os.path.join(out_dir, shots), exist_ok=True)
    if frame_picture:
        await page.evaluate(frame_picture)
        await page.wait_for_timeout(500)
    await lf.shoot(page, os.path.join(out_dir, shots, lf.shot_name(name)), facts)
    facts["shot"] = os.path.join(shots, lf.shot_name(name))
    if source:
        facts["url"] = source
    into[name] = facts
    print(lf.summary(name, facts) + f'  title "{(await page.title()).strip()[:60]}"', flush=True)


async def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    for app in PAIRS:
        ap.add_argument("--" + app, metavar="URL", help="access link printed by apps/" + app + "/examples/gui-demo.cjs")
    ap.add_argument("--side", choices=["both", "reference", "candidate"], default="both")
    a = ap.parse_args()
    from playwright.async_api import async_playwright
    view = {"viewport": {"width": WIDTH, "height": HEIGHT}, "device_scale_factor": 1}
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="chrome", headless=True)
        for app, pairs in PAIRS.items():
            access = getattr(a, app)
            if not access:
                continue
            out_dir = os.path.join(ROOT, "apps", app, "evidence", "layout")
            os.makedirs(out_dir, exist_ok=True)
            origin = access.split("#")[0].rstrip("/")
            sides = []
            if a.side != "candidate":
                sides.append(("reference", "shots-ref"))
            if a.side != "reference":
                sides.append(("candidate", "shots-app"))
            for side, shots in sides:
                got = {}
                context = await browser.new_context(**view)
                if side == "candidate":
                    first = await context.new_page()
                    await lf.load(first, access, SETTLE)  # the Host signs this browser in
                    await first.close()
                for name, (reach, route) in pairs.items():
                    page = await context.new_page()
                    try:
                        if side == "reference":
                            frame_picture = await reach(page)
                            await record(page, name, out_dir, shots, got, None, frame_picture)
                        else:
                            await lf.load(page, origin + route, SETTLE)
                            await record(page, name, out_dir, shots, got, "http://127.0.0.1" + route)
                    except Exception as e:  # a failed page stays in the file, so the comparison reports it
                        got[name] = {"facts_version": 9, "url": route if side == "candidate" else "", "measurement_error": f"{type(e).__name__} {e}"[:200]}
                        print(f"{name}: not measured: {got[name]['measurement_error']}", flush=True)
                    await page.close()
                await context.close()
                with open(os.path.join(out_dir, side + ".json"), "w") as fh:
                    json.dump(got, fh, indent=1)
                print(f"{app}: {side}.json, {sum('measurement_error' not in f for f in got.values())} of {len(got)} pages measured", flush=True)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
