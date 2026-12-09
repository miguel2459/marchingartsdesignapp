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
