# Passage GUI evidence

Review evidence for [#192](https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/192), following [submission evidence](../../../docs/submission-evidence.md) section 1 and the [GUI standard](../../../docs/gui-standard.md). These files are not runtime assets and are not part of the App's media bundle. ConfDesk and VisaSlot have their own: [ConfDesk](../../confdesk/evidence/README.md), [VisaSlot](../../visaslot/evidence/README.md).

## Original pages and Passage side by side

The approved proposal names public university international-office pages on I-20 travel signatures as the original. One university is used throughout: Cal Poly Pomona's International Students and Scholars Office (ISSO). Its home page and its Travel Signature Request page were measured live on 2026-12-05 with headless Chrome, without an account; the cookie banner was answered with Reject All. The request form such a page links to, and a student's own requests and I-20, sit behind the university's sign-in, so they are not measured: a university portal's e-form, as shown in Louisiana State University's public help article (captured 2026-11-30), is set beside Passage's e-form for review by eye. Only layout and information are compared; no text, logos, photographs or code of theirs are in Passage.

![Cal Poly Pomona's ISSO home page and Passage's Home](compare-1-home.jpg)
![Cal Poly Pomona's Travel Signature Request page and Passage's](compare-2-travel-signature.jpg)
![A university portal's e-form and Passage's e-form](compare-3-eform.jpg)
![The portal's FORM SUBMITTED page and Passage after Submit](compare-4-submitted.jpg)

| Workflow | Original page | Passage page, same viewport (1280×800) | Layout | Worst rows, and why |
| --- | --- | --- | --- | --- |
| Home: the office's services and where the student stands | [Cal Poly Pomona ISSO, home](https://www.cpp.edu/international/students/index.shtml), live | `/` ([step 1](01-home.jpg)) | **0.78** | Picture share 39% against 47%: both open with a photograph across the page and have one on each service card; the ISSO's is a carousel 730 px tall, Passage's a single photograph of 420 px. Card height 321 against 237 px: Passage has three wider cards, each with a line of text. Content starts at 110 against 394 px: the ISSO home's text is centred under its pictures, Passage's welcome and status are left-aligned. Cards 3 against 4: Passage has three services. The header (272 against 271 px) and no side rail on either agree. |
| Read how to request a travel signature, and request it | [Cal Poly Pomona ISSO, Travel Signature Request](https://cpp.edu/international/students/isso-forms/travel-signature-request.shtml), live | `/eforms/travel-signature` ([step 4](04-eform.jpg)) | **0.95** | Cells per row 1 against 2 (50%): a step in Cal Poly Pomona's list carries a link, Passage's steps are plain lines. Content width 696 against 857. The header (272 against 271 px), the Forms rail on the right (320 px), the steps list and the three notes under the page agree. |
| Fill in and submit the e-form | [LSU iTiger, Student Request Confirmations](https://itservice.lsu.edu/TDClient/62/intlservices/KB/PrintArticle?ID=1536), e-form screenshot (documentation) | The e-form on the same page ([step 4](04-eform.jpg)) | N/A | Every university's e-form needs its own sign-in. Compared by eye ([compare-3](compare-3-eform.jpg)): "(*) Information Required", the client record, the required statements, Submit. The reference e-form is a reduced course load request, so the comparison is of the form's structure. |
| See that the form was submitted | The same article, the page after Submit | `/requests/<id>` after Submit ([step 5](05-form-submitted.jpg)) | N/A | As above. Compared by eye ([compare-4](compare-4-submitted.jpg)): "FORM SUBMITTED" and a thank-you line. |
| My Requests; a request's page | Cal Poly Pomona's [ISSS portal](https://cpp-isss.terradotta.com/_portal/) (checked 2026-12-05) | `/requests`, `/requests/<id>` (steps 3, 9) | N/A | The portal's public page is only a welcome with the office's numbers, links and Login. A student's requests are private records behind the university's sign-in; no public page or documentation screenshot shows them. Reviewed by the ordered demonstration below. |
| My I-20 | The same portal | `/documents` (steps 2, 7, 8) | N/A | As above: the I-20 and its travel signatures are the student's own record behind the sign-in. |

Layout run: [`layout/report/index.html`](layout/report/index.html) (open it from a checkout), **average 0.86 over the 2 measured pairs, pass mark 0.50, pass**. Commands, versions and the pages' addresses are in [`layout/README.md`](layout/README.md); the structure tables are in [`layout/layout-compare.txt`](layout/layout-compare.txt).

Before the review of 2026-12-05 the run had only the travel-signature pair (0.95). Home is now paired with the office's own home page. Measured first as it was, Home scored 0.52 and was more alike the travel-signature reference than its own, because it kept the Forms rail that the office's home does not have; Home now has no rail and its service cards are laid out like the office's (a picture above a centred title), and it scored 0.69 with no such note. The drawn card pictures were removed after the review of 2026-12-09 (0.61). The review of 2026-12-16 asked for licensed photographs in their place and for a banner like the office's carousel: Home now has both, four photographs in all, and scores 0.78, again with no such note.

Also read for the rules, as text: [USC OIS](https://ois.usc.edu/students/travel/requirements-for-re-entry-to-the-us/travelsignature/) (12 months, 6 on OPT), [Colorado State](https://international.colostate.edu/isss/resources/travel/) (2-3 business days), [Vanderbilt](https://www.vanderbilt.edu/isss/immigration/travel/) (5-7 business days) and [Case Western's request form](https://case.edu/international/sites/case.edu.international/files/2019-05/Travel%20Signature%20Request%20Form.pdf) (current address and phone on file).

## Implementation run

- App: Passage 1.0.0 at the commit that adds this file, served by `node apps/passage/examples/gui-demo.cjs` on the unmodified public Web Host (`runtime/web/server.cjs`).
- State: the dataset account `passage-p09` (LI Haoran, synthetic) as delivered, loaded through Core at 2026-12-18 09:30 Pacific: his travel signature lapses on 26 December 2026, before his trip to WSS 2027 in February.
- Browser: Google Chrome 158.0.8127.108 (headless) driven by Playwright 1.56.1, viewport 1280×800 (steps 1-9) and 375×812 (step 10), browser time zone Asia/Tokyo, so every date on the pages is the office's and not the browser's. Screenshots are full pages saved at 960 px wide.
- The whole sequence is [`tests/browser.cjs`](../tests/browser.cjs): `node apps/passage/tests/browser.cjs` repeats it and writes its 29 checks to `.artifacts/passage/report.json`. Each step below reads its result back through the Agent's MCP tools; Infra steps (the clock, and the office processing the request) are applied by the test through Core on the same run, with the office's own business-day computation in the event.

## Ordered demonstration

| Step | Action on the page | Visible result | MCP readback |
| --- | --- | --- | --- |
| 1 | Open the access link ([01](01-home.jpg)) | "Welcome, LI Haoran"; "Your travel signature is valid until Saturday, December 26, 2026 (8 days left)."; the three service cards; "Today at the office: Dec 18, 2026"; no Forms rail | `passage.documents.status` |
| — | Each menu item, home card and the office name; the Forms rail's links from My I-20 | Each opens its own page and address | — |
| 2 | My I-20 ([02](02-my-i20.jpg)) | The two signatures: the current one "Valid, 8 days left", the earlier one "Lapsed on Nov 4, 2025"; a signature opens the request that produced it | The same signatures in `passage.documents.status` |
| 3 | My Requests ([03](03-my-requests.jpg)) | The two processed requests, newest first | `passage.requests.list` |
| 4 | New Travel Signature Request; double click Submit with no statement, then Submit with one ([04](04-eform.jpg)) | "Please confirm both required statements." under the buttons and an outline on each open statement; the double click ticks none and the button stays where it was; Cancel leaves without a request | Still 2 requests |
| 5 | Tick both, Submit ([05](05-form-submitted.jpg)) | "FORM SUBMITTED … expects to sign your I-20 by Wednesday, January 6, 2027. A receipt was emailed to you." on the request's page; still there after a reload | `passage.travel_signature.request` committed: a `submitted` request due 2027-01-06 (10 business days, the office's holidays skipped) |
| 6 | Travel Signature Request again, tick both, Submit ([06](06-already-in-processing.jpg)) | "REQUEST ALREADY IN PROCESSING … No new request was sent."; Home points to the request | Still 3 requests |
| 7 | Infra: clock to 5 January, `passage.request.processed` a day early; My I-20 ([07](07-lapsed-while-processing.jpg)) | The event is refused; the page still shows the request in processing, and the old signature as lapsed on 26 December | The request is still `submitted` |
| 8 | Infra: clock to 6 January 10:15, then `passage.request.processed` with its time written in UTC (18:15Z), applied between the page's two reads ([08](08-signed.jpg)) | The page reads again rather than keep the mixed reading. Without a reload: "Your travel signature is valid until Thursday, January 6, 2028"; three signatures | `current_signature.valid_until` is 2028-01-06 |
| 9 | Open the new signature's request ([09](09-request-processed.jpg)) | Processed, signed Jan 6, 2027, 10:15 AM (the office's clock, not the timestamp's UTC spelling); the submission banner is no longer shown; Back and Forward return to the same pages | `passage.requests.list`: `processed` |
| 10 | Phone width, every page ([10](10-phone-eform.jpg)) | No page scrolls sideways | — |
| — | Direct addresses of every route; an unknown address or request | Each opens its page; "Page Not Available" | — |
| — | Photo credits, from the footer | Every photograph of the site with its title, author and licence, each linked to its source and licence | — |
| — | The read-only profile on a fresh run | No Submit and no New Travel Signature Request | — |

No script errors and no failed requests occurred during the run (the test fails on either). The same transitions are covered without a browser by `tests/business.test.cjs` and by the trip-paperwork workflow, which checks the receipt and the signed notice in Mail.

## Delivery evidence index

| Workflow / requirement | Scope | Reference screenshots | Implemented sequence | Business and MCP tests | Verdict and remaining gap |
| --- | --- | --- | --- | --- | --- |
| Home: the student's status and the services | Required | [compare-1](compare-1-home.jpg), [layout 0.78 -> pass](layout/report/index.html) | Step 1 | `tests/browser.cjs`, `tests/business.test.cjs`, `node runtime/cli.cjs verify --app apps/passage` | Passed |
| Request a travel signature | Required | [compare-2](compare-2-travel-signature.jpg), [layout 0.95 -> pass](layout/report/index.html); [compare-3](compare-3-eform.jpg) and [compare-4](compare-4-submitted.jpg) from documentation, layout N/A (sign-in) | Steps 4-6 | Same | Passed |
| Follow requests and the I-20's signatures | Required | N/A: private records behind the university's sign-in ([ISSS portal](https://cpp-isss.terradotta.com/_portal/)) | Steps 2-3, 7-9 | Same | Passed. Layout not measured for these pages |

## Differences from the originals

- The office's home opens with a photo carousel and has a photograph on each service card. Passage's Home opens with one photograph instead of a carousel (there is nothing to page through), and each card has its photograph. The four are licensed pictures from Wikimedia Commons, credited on `/credits` from [`credits.json`](../gui/site/img/photos/credits.json): a student crossing a campus (Rick Obst, CC BY 2.0), an airport departure hall (Christopher Hilton, CC BY-SA 2.0), a study area (D00264450, CC BY-SA 4.0) and a fountain pen (Antonio Litterio and InverseHypercube, CC BY-SA 3.0). They do not show the fictional office, and none is the ISSO's. My I-20 likewise no longer shows a drawn picture of the form. Like the office's home, it has no Forms rail; the other pages keep the rail.
- The e-form has no travel dates or attachments: Passage's request takes no fields (the approved scope), so the two statements are the page's own and are not stored.
- Cal Poly Pomona's page links to a separate request form; Passage puts the request on the same page, under the steps.
- Processing is an Infra event on the due date, because the Web Host connects as the Agent. The pages show its result and have no control for it.
- The Mail notices are checked in Mail by the workflow, not shown here.
