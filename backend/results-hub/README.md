# MPR Lessons Results Hub (Apps Script)

`Code.gs` is the Apps Script bound to the "MPR Lessons Results Hub" Google Sheet, owned by the contact@mprstudios.com Google Workspace account.
It is NOT deployed by GitHub Pages; this folder is only a source copy. Edit in the Apps Script editor and keep this file in sync.

Update rule: Deploy > Manage deployments > pencil > Version: New version > Deploy.
Never 'New deployment' (that changes the /exec URL).

## Web app endpoints (same /exec URL)

- `GET ?action=join|progress|dashboard|coachcheck|ping`
- `POST` (JSON body, `Content-Type: text/plain`):
  - `type:'result'`: the lesson's finished practice checks
  - `type:'signup'`: the pilot sign-up page
  - `type:'roster', op:'add'`: the coach dashboard's "Add students" panel.
    Body: `{ class, key, names: [] }` (the coach key goes in the body, never the URL). Each name is a string or
    `{ name, different: true }`. The page sends short names only (full names never leave the coach's device);
    the hub shortens every name again (first name + last initial).
    Same class + key check as the dashboard; 20 adds per class per 10 minutes; up to 50 names per add, 300 students per class.
    Any invalid name rejects the whole add. An exact repeat in the list is skipped. An exact match with the roster is
    added only with `different: true`, numbered by the hub ("Jordan S. 2"); otherwise it comes back in `conflicts`.
    Returns `{ ok, classCode, added: [{ id, name, code, link }], skipped: [{ name, reason }], conflicts: [{ name }], rosterSize }`,
    or `{ ok:false, error }` with `invalid` (+ `problems`), `too_many`, `roster_full` (+ `max`, `current`, `room`), `empty`,
    `not_found`, `try_later` or `busy`.
  - `type:'roster', op:'delete'`: `{ class, key, studentId }`. Same key check; 30 per class per 10 minutes. The student must
    be on that class's roster. Removes their Roster row, hub Students row and their rows on both Results tabs, then rebuilds
    the Summary. Returns `{ ok, classCode, removed: { students, results } }` or `unknown_student` / `invalid` / `not_found` /
    `try_later` / `busy`. Logs counts only.

The roster sync (every 5 minutes, and MPR > Shorten full last names on all rosters) shortens full last names typed on a
Roster tab, numbers collisions, and rewrites those students' names on both Results tabs. It logs
`names_shortened N name(s) in K class(es): CODE n, …` (class codes and counts, never names).

The name rules (the "Student names" block: `cleanName_` … `resolveNames_`) live here and, as a copy without the trailing
`_`, in the "roster-names" block of `docs/coach/dashboard/index.html`. Change both together; `tools/tests/hub.test.js` checks they match.
