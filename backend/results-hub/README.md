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
    Body: `{ class, key, names: [] }` (the coach key goes in the body, never the URL).
    Same class + key check as the dashboard; 20 adds per class per 10 minutes; up to 50 names per add, 300 students per class.
    Any invalid name rejects the whole add. Duplicates (case and extra spaces ignored) and names already on the roster are skipped.
    Appends to the class's Roster tab and syncs that class at once, so join links work immediately.
    Returns `{ ok, classCode, added: [{ name, code, link }], skipped: [{ name, reason }], rosterSize }`,
    or `{ ok:false, error }` with `invalid` (+ `problems`), `too_many`, `roster_full` (+ `max`, `current`, `room`), `empty`,
    `not_found`, `try_later` or `busy`.

The name rules live in two places, `cleanName_` / `nameProblem_` / `nameKey_` here and the "roster-names" block in
`docs/coach/dashboard/index.html`. Change both together.
