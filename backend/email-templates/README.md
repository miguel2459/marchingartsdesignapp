# MADA Lessons email templates

Branded, email-safe HTML for every MADA Lessons email. The look matches the lesson's light theme: light paper, a white card, the field path's blue→purple gradient as the only accent, and yellow checkpoint marks. The design source is the "MADA Lessons Email Templates" canvas on Claude.

## Files

| Path | What it is |
| --- | --- |
| `backend/results-hub/EmailKit.gs` | The kit: shell, blocks and the templates. Paste into the Apps Script project as a second file named **EmailKit**. |
| `docs/assets/email/*.png` | Hosted images (2x): field hero, path-mark signature, checkpoint bullet. Served at `mada.mprstudios.com/assets/email/`. |
| `tools/email/make-email-images.js` | Regenerates those PNGs. |
| `backend/email-templates/render-previews.js` | Renders every template with sample data into `previews/`. |
| `backend/email-templates/previews/` | Preview `.html` (open in a browser) and `.txt` (the plain-text version). |

## The templates

| Template | Function | Use for |
| --- | --- | --- |
| 1 · Personal letter | `EK.letter()`, preset `EK.pilotInvite({ firstName, variant: 'known' \| 'cold' })` | Pilot invites, follow-ups, check-ins. Reads like a note from Miguel. |
| 2 · Announcement | `EK.announcement()`, preset `EK.pilotLaunch({ coachName, dashboardUrl, firstReport })` (`firstReport`: "Monday, Jan 11", or blank for "Weekly reports start in your season") | Pilot launch, new levels, event invites. |
| 3 · Welcome / setup | `EK.welcome({ coachName, code, program, section, access, students, sheetUrl, coachEmail, dashboardUrl, previewUrl, fieldLabel, pilot, reportsWhen })` | Class approved (`sendWelcome_`). `access: 'email'`: a box with the field, the pilot window when `pilot`, and a Reports row from the class's own schedule (`reportsWhen`: "Mondays, Jan 11 – Apr 5", "Every Monday" or "Off"), three steps, join links for students already on the roster. `'google'` points to the class sheet. |
| 4 · Weekly report | `EK.report({ code, coachName, dateLabel, stats, levels, students, weakSkills, tip, dashboardUrl, attachments, stopUrl, more })` | Monday coach report (`runReports_`). `stopUrl` is the signed stop link; `more` adds "+N more in the attached PDF" when the hub cuts a long roster. |
| 5 · Sign-up received | `EK.signupReceived({ coachName, groupName, fieldLabel, fieldSteps })` | Pilot sign-up confirmation: a personal letter with the terms summary. |

Every function returns `{ subject, html, text }`. Send both versions:

```js
const m = EK.welcome({ ... });
MailApp.sendEmail({ to, subject: m.subject, body: m.text, htmlBody: m.html, name: CONFIG.SENDER_NAME, replyTo: CONFIG.ADMIN_EMAIL });
```

The function signatures above list each template's data. `EK.samples()` has a filled-in example of every one.

## Before the first real send

1. **Mailing address.** Done: `S.ADDRESS` / `S.CITY` at the top of `EmailKit.gs`. Weekly reports carry a signed "Stop weekly reports" link (`/reports/stop/`).
2. **Push the images.** Merge and push so `docs/assets/email/` is live, then check `https://mada.mprstudios.com/assets/email/field-hero-v1.png` loads.
3. **Test in real inboxes.** In the Apps Script editor, run `sendEmailTemplateTests`. It sends all 8 samples to contact.mprstudios@gmail.com. Check them in Gmail (web and phone), iPhone Mail and Outlook if you can.

## Rules the kit follows (keep them when editing)

- Table layout, inline styles, a 600px card, `role="presentation"` on layout tables. No flexbox or grid in emails.
- Every gradient sits on a solid fallback (`bgcolor` plus `background`). Outlook shows the solid blue.
- Fonts: Barlow Condensed and Atkinson Hyperlegible load in Apple Mail and iOS. Gmail and Outlook show Arial Narrow and Arial.
- Only the field and path pictures are images. Text, buttons, tables and bars are live HTML, so they still read with images off.
- Every value from a sheet or form goes through `EK.esc()`.
- One gradient button per email; any others are outline buttons.
- Each email stays well under Gmail's 102 KB clipping limit (the largest is about 22 KB).

## Changing things

- **Copy:** edit the preset (`pilotInvite`, `pilotLaunch`) or the template text in `EmailKit.gs`, then run `node backend/email-templates/render-previews.js` and open the previews.
- **An image:** edit `tools/email/make-email-images.js`, bump the file name (`-v2.png`) so inbox caches refresh, update `S.IMG` in the kit, then run `node tools/email/make-email-images.js`.
- **Phase 3 (done):** `sendWelcome_`, the weekly reports, the pilot sign-up confirmation and the pilot launch announcement use the kit. Admin alerts, the older sign-up confirmation and coach-link emails stay plain.
- **Next:** an Outreach tab to send pilot invites from the hub.
