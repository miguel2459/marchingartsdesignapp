# tools/tests

Tests for the results hub (`backend/results-hub/Code.gs`) and the coach dashboard (`docs/coach/dashboard/index.html`).
Nothing here talks to Google: the real `Code.gs` runs in Node against stubbed Sheets, Cache, Lock and Utilities
(`gas-harness.js`). All keys, class data and student names are made up.

Run from the repo root.

## Hub tests (no browser)

```
node tools/tests/hub.test.js
```

Covers:
- the `syncRosters` regression test (before and after the split into `syncClassRoster_`, same seeded data)
- the student-name rules, and that the dashboard's copy of them matches the server's
- dashboard adds (`type:'roster', op:'add'`): shortening to first name + last initial, collisions, the `different` flag
- sync shortening of names typed on a Roster tab, and the `names_shortened` Log line
- deletes (`type:'roster', op:'delete'`)
- dashboard data keyed by student ID (same short names, renamed students)
- formula safety
- `doPost` routing, and that no request body reaches `log_`
- the class field (`hs` | `college`): the one-time column migration (Requests 18, Classes 10), pilot sign-up, approval,
  MPR > Add class…, emails and admin alerts, `field` on join/progress/coachcheck/dashboard, `type:'class', op:'setField'`
  (key check, own rate limit, lock, `field_change` Log line), and that Requests columns 1–17 are written exactly as on `Unity6_Dev`
- pilot emails (EmailKit.gs is loaded with Code.gs): the Report schedule / Pilot migration, the Pilot flag, schedule date
  math (real dates, ranges across the new year, Feb 29, next Monday before and after 7am), `op:'setReports'` and the signed
  stop link (`op:'reports'`: off keeps seasons, back on restores them, bad signatures, rate limits, lock), which classes get
  a report, the report email (stop link, no join links, size cap), welcome / sign-up received / plain emails,
  `sendEmailTemplateTests`, and the launch announcement (confirm dialog, warnings, quota, running flag, failures, test send)
- report seasons required: no every-week choice, the older-class every-week default (`pickSeason`), one-day seasons refused,
  Add class… seasons, failed stop-link signatures counted only in the all-classes bucket, Requests column 19 (migration,
  sign-up `schedule`, approval copy, columns 1–18 unchanged), the welcome Reports row, each class's first report in the
  launch email, and that the dashboard and pilot page carry the same `season-picker` block

The regression baseline is `Code.gs` from commit `868d975` (read with `git show`). Use `--old <file.gs>` to compare against another version.
Exit code 1 if anything fails.

## Mock hub + dashboard in a browser

```
node tools/tests/mock-hub.js            # serves the dashboard against the real Code.gs on http://localhost:8765
node --experimental-websocket tools/tests/dashboard.browser.js [outDir]
```

`mock-hub.js` prints a dashboard link with a fake coach key. Open it to click around by hand.
`GET /mode?m=busy|offline|limited|slow|ok` makes the next requests fail in that way.

`dashboard.browser.js` drives headless Chrome over the DevTools protocol. It runs behaviour checks
(activity matched by student ID, live name preview, same/different questions, deletes,
focus kept across refreshes, 375px layout, 44px buttons; and that no full last names are sent) and saves screenshots
at desktop and 375px in light and dark (default folder: `<tmp>/mada-dashboard-shots`).
- Restart the mock hub before each run: added students stay in its memory.
- Set `CHROME` to use another Chrome or Edge.
- On Node 22+ the `--experimental-websocket` flag isn't needed.

## Weekly reports in a browser

```
node tools/tests/mock-hub.js
node --experimental-websocket tools/tests/reports.browser.js [outDir]
```

The dashboard's Weekly reports section (Month + Day dropdowns, the day list following the month, "Runs into the next
year.", the "Pick your season" prompt for older every-week classes, validation, edits kept across the auto-refresh,
saving, busy, 375px) and the stop page (asks before acting, off / back on, bad links, no key sent), with screenshots
(default `<tmp>/mada-reports-shots`). It resets the schedule cells it uses, so it can run before or after
`dashboard.browser.js`. The mock hub's `GET /sig?class=CODE` gives a valid stop link and `GET /cell?class=CODE&col=11[&v=…]`
reads or writes a Classes cell.

## Demo calculator

```
node tools/tests/calc.test.js
node --experimental-websocket tools/tests/demo-calc.browser.js [outDir] [--base <git ref>]
```

`calc.test.js` runs the shared calculator's parser (`calcEval`, `calcFmt`, `calcMsg`, read from the lesson between the
`calc:parser` markers) with no browser: order of operations, brackets, x², √, Ans, implied ×, divide by 0, √ of a negative
number, bad input, 4-decimal formatting, and that the demo's copy matches the lesson's.

`demo-calc.browser.js` serves `docs/` itself (no other server needed) and drives headless Chrome:
- no-scroll fits of the demo at 1280 × 800, 1366 × 657 and 375 × 700, Levels 2–4, before and after answering, against
  the `--base` version (default `Unity6_Dev`, served from git under `/__before/`)
- the lesson's calculator (on since Phase 4) and layout are checked in `lesson-layout.browser.js` (below)
- the calculator: keys and keyboard, history, errors, dragging and clamping, resize, Escape and ×, outside clicks that
  close without answering (and the 400 ms swallow expiring), the phone bottom sheet (touch: full, mini, scrolling)
- screenshots (default folder: `<tmp>/mada-calc-shots`)

`Math.random` is seeded so both versions draw the same questions; `fetch` is stubbed, so nothing is sent.
Chrome runs with software rendering so the same page gives the same pixels.

## Lesson layout

```
node --experimental-websocket tools/tests/lesson-layout.browser.js [--base <git ref>] [--quick] [--size WxH] [--seeds N]
```

The full lesson uses the demo's screens (shared CSS and layout code between the `demo-sync` markers). This serves `docs/`
itself and drives headless Chrome:
- lesson fit, on high school (28) and college (32) hashes, at 1280 × 800, 1366 × 657, 1440 × 900, 1920 × 1080,
  375 × 700, 390 × 844 and 768 × 1024: home, each level's Learn tab, start screen, every practice question (unanswered,
  then answered, right and wrong in turn), end screen, and Results. No sideways scrolling anywhere; at the four desktop
  sizes every question, its feedback and Next fit in the window with the page at the top (the footer may sit below the
  fold, as in the demo); answer letters on the field never overlap. Two seeds per field type, so each question type is
  seen 4 times per size (`--seeds N` for a wider sample, `--size` for one size, `--quick` for one seed on high school)
- the lesson is anchored to the top (no centring, unlike the demo): every screen starts the same gap under the header,
  the panel never moves (answering, the next question, other levels, Learn vs Practice), and the tabs sit in one place
- coach preview: Levels 3 and 4 still fit and the tabs don't move (the coach strip steps aside on desktop level screens)
- home and locked: the main button under the intro (above the level list) and in view at 1280 × 800 and 1366 × 657
- phones: givens, question, the calculator button, "How to solve it", field, answers; the card stays open for the level
  and starts closed on the next level
- field labels (Front hash, Back hash, Back sideline) are never crossed by a yard line, on any lesson screen
- the calculator, as in the demo: the button only on unanswered Level 2–4 questions (checked on every screen above, both
  field types, all 7 sizes; never on Level 1, Learn, start, end, Results or home). At 1366 × 657 (mouse) and 390 × 844
  (touch): it sits right under the question; it starts empty on every new question (Next, Try again, a new level, Learn
  and back, another level and back); answering closes it (Enter on a focused answer still answers); with it open, a
  click or tap on an answer closes it without answering and the next one answers. The fit lines also give the room left
  on an unanswered question with the button showing
- the home field's marcher: walks once and stops on the end dot; still on the end dot with reduced motion
- the demo before (`--base`, default `Unity6_Dev`) and after: every screen (start, each question unanswered and
  answered, the calculator open, the score) identical, pixels, DOM and page height, at all 7 sizes and in dark at
  1366 × 657 and 390 × 844. The one change allowed: a turf pad behind a field label a yard line would cross (on phones,
  "Front hash" next to a yard line); those screens are listed (`DEMO_ONLY=1` runs only this; `DIAG=1` prints where a DOM differs)
- screenshots for review in `tools/tests/out/phase5a/` (gitignored), replaced each run: the halfway diagram answered
  (1366 × 657) and a formation (390 × 844)

## Level 1 on the whole field

```
node tools/tests/l1.test.js [runs per field type, default 5000]
```

No browser. Runs the lesson's shared code (between the `demo-sync:js` markers) with a seeded `Math.random`, on high school
(28 / 57 / 85) and college (32 / 53 / 85) fields:
- every answer is right: an independent parser turns each name back into coordinates and checks the closest-line rule
- 4 distinct options; no dot or option on a midpoint (high school 14, 42.5, 71; college 16, 42.5, 69)
- "Find your dot": the dot is in a formation (whole steps, on the field, no end zone), letters A-D 2+ steps apart, a near
  miss lettered (mirror twin or neighbour), letters clear of each other, the other dots and the hash labels
- formation letters sit outside the formation (files, diagonals and company fronts all on one side), each at least twice as far
  from any other dot as from its own X, with 2+ steps of field from every dot and letter to the figure edge;
  `lesson-layout.browser.js` measures the same on screen at all 7 sizes (screenshots in `tools/tests/out/l1-dots/`)
- every run covers the back hash, the 50, a goal line, a sideline and the front hash, and asks one back-of-field concept
- the halfway, "inside" and "4 behind" questions have their diagrams
- Levels 2–4: depth named from the front sideline or front hash exactly as before (only "off the front sideline" became
  "behind the front sideline")

`lesson-layout.browser.js` (above) checks Level 1's fit on both field types; its screenshots are in
`tools/tests/out/phase5a/`.

## Learn click-through (Deck)

```
node --experimental-websocket tools/tests/learn.browser.js [outDir]      # SHOTS=1 also writes the review screenshots
```

Headless Chrome; the hub is stubbed in the page, nothing is sent. Covers Level 1's deck (19 steps: 16 panels, 3 quick checks):
- Back / Next, the progress line and dots, arrow keys (not while typing), swipe on a phone (50px, mostly horizontal)
- a quick check: Next stays off until the answer is right, a wrong option greys out with its reason, retry works; not
  scored (no best score) and nothing queued or sent
- the saved place (`S.learn[n]` = `{at, far}`) comes back after a reload; coach preview moves but saves nothing
- the Practice lock (`DECK_LOCK`, on): locked for a new student with the reason shown; open after the last panel,
  for a student who already passed, in coach preview, and for a level with no deck yet
- images (`img/l1-NN-name.webp`): missing, the panel is text only and centred; there, 16:10 beside the text, with alt text
- fit: every step (quick checks also answered), both field types, with and without images, at 1366 × 657, 1280 × 800,
  1440 × 900, 1920 × 1080 (no page scroll, nothing cut off in the panel), 768 × 1024, 390 × 844 and 375 × 700 (no sideways
  scroll, figure in its panel, under 62% of the window); no field label or number with a yard line through it
- desktop: every step (text only, figure, quick check) has the same panel size and Back / Next in the same place
- phones: progress line, title, figure, text, Back / Next, in that order
- panel 5: the sliver is 1/3 of one grid step just past the 85 line, labelled, no large dark band; panel 4: "Front sideline" at 0, padded numbers

SHOTS=1 replaces the review screenshots in `tools/tests/out/learn-deck/` (gitignored): 1366 × 657 panels 1, 5, 9, 11, 15 and
quick check 2; 390 × 844 panels 4 and 11.

Level 2's deck (14 panels, 3 quick checks) is checked too: order, Back / Next, resume, the lock, checks not scored, the step-length
bars to scale; the fit checks run on both decks, and the progress line is one height on every step. SHOTS=1 also writes six
Level 2 screenshots to `tools/tests/out/l2-learn/`.

## Level 2 practice

```
node tools/tests/l2.test.js [runs per field type, default 3000]
```

No browser. The type mix (10 questions), 4 distinct options, step counts, gut checks and step sizes re-worked from the givens,
no dot past the midpoint between the hashes, the retired types' skill names still listed, and nothing
asked or explained in inches.

## Class field

```
node --experimental-websocket tools/tests/field.browser.js [outDir]
```

Serves `docs/` itself and stubs the hub inside the page (nothing is sent). Checks:
- pilot sign-up: the field question (high school by default, hint, layout at 375 and desktop, 44px choices) and the
  `field` sent with the sign-up
- pilot sign-up: the report seasons question (Winter checked with Jan 11 – Apr 5, the Winter-unchecked note, at least
  one season, one-day seasons refused, February's 29 days, "Runs into the next year.", `schedule` in the payload, 375px)
- Reset progress: hidden for students; in coach preview it shows, and using it leaves storage untouched
- the lesson: no footer selector; the field comes from the join (saved in `mpr-class-v1`), from progress (also when the
  tab comes back, at most every 5 minutes) and from coachcheck in a coach preview; missing or unknown -> `hs`; a
  question on screen keeps its field and the next one uses the new field; a check reports the field most of its
  questions used (tie: the last question's)
- the demo stays on high school hashes; the hub homepage sample is on high school hashes (hash at 28, dots, note)
- screenshots (default folder: `<tmp>/mada-field-shots`)

The dashboard's Field control is covered in `dashboard.browser.js` (with the mock hub).

### Live check (after deploying)

```
MPR_TEST_KEY=<MPR-TEST coach key> [MPR_TEST_STUDENT=<student ID>] node tools/tests/live-field.js
```

Talks to the deployed hub (URL read from the dashboard page) on the MPR-TEST class: reads the field, rejects a bad value
and a wrong key, sets college, then back to hs, and prints the `field_change` Log lines to look for. The key comes
from the environment only; never put it in a file. It uses up to 6 of the class's 10 field changes per 10 minutes.
