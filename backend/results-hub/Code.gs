/**
 * MPR Lessons Results Hub (v2)
 * Container-bound Apps Script for the "MPR Lessons Results Hub" Google Sheet.
 *
 *  - Pilot sign-up page (mada.mprstudios.com/pilot/) POSTs a request -> Requests tab. You check "Approve".
 *    (Old coach sign-up payloads without pilot:true still work.)
 *  - Approval (or MPR > Add class…) creates the coach's class sheet, shares it, and emails the coach.
 *  - Coaches without a Google account get weekly emailed progress reports instead of a shared sheet.
 *  - Coaches add students on their dashboard (POST type:'roster', op:'add'; links come back at once)
 *    or type names on their Roster tab; the hub assigns join codes + links (every 5 min).
 *  - The lesson joins with class code + join code (GET ?action=join) and POSTs finished practice checks.
 *  - Each class has a field (FIELDS: high school or college hashes), chosen at sign-up and changed on the dashboard
 *    (POST type:'class', op:'setField'); join, progress and coachcheck tell the lesson which field to draw.
 *  - Emails to coaches use EmailKit.gs (paste it into the project as a second file named EmailKit): sign-up received,
 *    welcome, weekly report, pilot launch. Admin alerts stay plain.
 *  - Weekly reports follow each class's report schedule (Classes column 11: off, or up to 3 yearly seasons), set on the
 *    dashboard (POST type:'class', op:'setReports') or with the stop link in each report (op:'reports', signed per class).
 *
 * Hub tabs:   Requests, Classes, Students, Results, Log     (never share this file)
 * Coach file: Summary, Roster, Results                      (one file per class)
 */

const CONFIG = {
  ADMIN_EMAIL: 'contact@mprstudios.com',
  SENDER_NAME: 'MPR Studios',
  LESSON_ID: 'field-reading',
  LESSON_URL: 'https://mada.mprstudios.com/lessons/field-reading/',
  DEMO_URL: 'https://mada.mprstudios.com/try/', // public demo; the full lesson opens only with a class join link
  SIGNUP_URL: 'https://mada.mprstudios.com/pilot/',
  DASHBOARD_URL: 'https://mada.mprstudios.com/coach/dashboard/',
  DASHBOARD_LIMIT_PER_CLASS_PER_10_MIN: 120,
  ROSTER_ADD_LIMIT_PER_CLASS_PER_10_MIN: 20, // dashboard "Add students" calls
  ROSTER_ADD_MAX: 50,                         // names per add
  ROSTER_MAX: 300,                            // students per class (active + inactive)
  ROSTER_DELETE_LIMIT_PER_CLASS_PER_10_MIN: 30, // dashboard "Delete" calls
  FIELD_CHANGE_LIMIT_PER_CLASS_PER_10_MIN: 10,  // dashboard "Field: Change" saves
  REPORT_SCHEDULE_LIMIT_PER_CLASS_PER_10_MIN: 10, // dashboard "Weekly reports" saves
  REPORT_LINK_LIMIT_PER_CLASS_PER_10_MIN: 10,     // stop page clicks, per class
  REPORT_LINK_LIMIT_PER_10_MIN: 60,               // stop page clicks, all classes
  REPORT_HOUR: 7,                                 // Monday trigger hour (script time zone)
  REPORT_MAX_HTML_BYTES: 90 * 1024,               // Gmail clips messages over ~102 KB: the student table is cut before that
  STOP_URL: 'https://mada.mprstudios.com/reports/stop/',
  TIME_ZONE: 'America/Los_Angeles',               // what the project should be set to (season dates and the 7am send)
  PILOT_LAUNCH_DATE: '2027-01-04',
  PILOT_END_DATE: '2027-03-31', // the launch email names a class's first report only if it falls on or before this day
  TEST_INBOX: 'contact.mprstudios@gmail.com',
  GOOGLE_SIGNUP_URL: 'https://accounts.google.com/signup',
  SCHEMA_VERSION: 1,
  ACTIVE_LEVELS: 4,
  COACH_FOLDER_PATH: ['MADA Lessons', 'Coach Sheets'], // Drive > MADA Lessons > Coach Sheets
  OLD_COACH_FOLDER: 'MPR Lessons - Coach Sheets',     // moved into the path above automatically
  CODE_ALPHABET: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', // no 0/O, 1/I/L
  CODE_LENGTH: 5,
  JOIN_LIMIT_PER_CLASS_PER_10_MIN: 60,
  SIGNUP_LIMIT_PER_10_MIN: 20,
  RECENT_ATTEMPTS_FOR_WEAK_SKILLS: 5,
};

/** Section choices on the sign-up page -> class code suffix. Keep in sync with docs/pilot/index.html.
 *  The pilot page sends Visual / Brass / Percussion / Guard / Full band; the rest are kept for old requests. */
const SECTIONS = {
  'Full band': 'BAND', 'Visual': 'VIS', 'Brass': 'BRASS', 'Percussion': 'PERC', 'Guard': 'CG',
  'Visual / marching': 'VIS', 'Winds': 'WIND', 'Front ensemble': 'FE', 'Color guard': 'CG', 'Leadership': 'LEAD', 'Other': 'GRP',
};

const TABS = { DELETED: 'Deleted classes', REQUESTS: 'Requests', CLASSES: 'Classes', STUDENTS: 'Students', RESULTS: 'Results', LOG: 'Log' };
const HUB_HEADERS = {
  Requests: ['Received', 'Coach name', 'Coach email', 'Group name', 'Section', 'Location', 'Est. students',
             'Access', 'Student names', 'Notes', 'Class code', 'Approve', 'Status', 'Coach sheet link',
             'Title / role', 'Pilot', 'Agreed to terms', 'Field', 'Report schedule'], // 15-17 pilot, 18 field, 19 report seasons; never reorder 1-18
  Classes: ['Class code', 'Coach name', 'Coach email', 'Coach sheet ID', 'Coach sheet link', 'Active', 'Created', 'Access', 'Coach key',
            'Field', 'Report schedule', 'Pilot'], // 10 by migrateFieldColumns(), 11-12 by migrateReportColumns(); never reorder 1-10
  Students: ['Student ID', 'Class code', 'Name', 'Join code', 'Active', 'Updated'],
  Results: ['Received', 'Result ID', 'Schema', 'Lesson', 'Class code', 'Student ID', 'Name', 'Level',
            'Score', 'Out of', 'Passed', 'Attempt', 'Missed skills', 'Field', 'Client time', 'App version'],
  Log: ['Time', 'Type', 'Detail'],
  'Deleted classes': ['Deleted', 'Class code', 'Coach name', 'Coach email', 'Access', 'Created', 'Students',
                      'Results removed', 'Requests removed', 'Coach sheet (in Drive Trash)', 'Note'],
};
const REQ = { CODE: 11, APPROVE: 12, STATUS: 13, LINK: 14 }; // 1-based columns on Requests
const REQ_PILOT = { TITLE: 15, PILOT: 16, AGREED: 17 };        // appended by migrateRequestsPilotColumns()
const REQ_FIELD = 18, CLS_FIELD = 10;                          // "Field" on Requests / Classes, appended by migrateFieldColumns()
const REQ_SCHEDULE = 19;                                       // "Report schedule" on Requests, appended by migrateRequestScheduleColumn()
const CLS_REPORTS = 11, CLS_PILOT = 12;                        // "Report schedule", "Pilot" on Classes, appended by migrateReportColumns()
const PILOT_TERMS = 'pilot terms Jan 4 – Mar 31, 2027';
const ACCESS = { GOOGLE: 'Google sheet', EMAIL: 'Email reports' };

/**
 * The field a class practices on. The code (hs, college) is what the sheets store and the lesson reads; a new field
 * (winter floor, later) is a new entry here plus its drawing in the lesson. Missing or unknown values mean DEFAULT_FIELD.
 */
const FIELDS = {
  hs: { label: 'High school hashes', short: 'High school', steps: 28 },
  college: { label: 'College hashes', short: 'College', steps: 32 },
};
const DEFAULT_FIELD = 'hs';
const isField_ = f => typeof f === 'string' && Object.prototype.hasOwnProperty.call(FIELDS, f);
/** Lenient read of a sheet cell: a code ("hs", "college") or the start of a label ("College hashes", "high school"). */
function normField_(x) {
  const s = String(x == null ? '' : x).trim().toLowerCase();
  if (isField_(s)) return s;
  const hit = s && Object.keys(FIELDS).find(k => FIELDS[k].label.toLowerCase().indexOf(s) === 0 || s.indexOf(FIELDS[k].short.toLowerCase()) === 0);
  return hit || DEFAULT_FIELD;
}
/** "College hashes (front hash 32 steps)" for emails and alerts. */
function fieldText_(f) { const F = FIELDS[normField_(f)]; return F.label + ' (front hash ' + F.steps + ' steps)'; }

/* ============================== Weekly report schedule ============================== */
/**
 * Classes column 11 ("Report schedule"). Reports go out on Mondays (CONFIG.REPORT_HOUR, script time zone) only on days
 * inside a season. A season is a month-day range that repeats every year; a start after its end crosses the new year.
 *   off                                                   no weekly reports (a bare "off" typed by hand works too)
 *   {"winter":["01-11","04-05"]}                          new pilot classes (PILOT_SCHEDULE: Mondays Jan 11 – Apr 5)
 *   {"fall":["08-01","11-30"],"winter":["01-05","04-15"]} two seasons
 *   {"winter":["11-15","02-28"]}                          Nov 15 -> Feb 28, across the new year
 *   {"off":true,"fall":["08-01","11-30"]}                 off, seasons kept so "Turn them back on" restores them
 *   blank                                                 pilot class -> PILOT_SCHEDULE; other classes -> every week (only
 *                                                         older classes: the dashboard asks them to pick a season)
 * Anything else (bad JSON, an unknown key, Feb 30, a missing end) reads as blank: the class default, never an error.
 */
const SEASONS = {
  fall: { label: 'Fall', from: '08-01', to: '11-30' },
  winter: { label: 'Winter', from: '01-05', to: '04-15' },
  summer: { label: 'Summer', from: '06-01', to: '08-15' },
};
// Pilot report weeks: the first Monday after the Jan 4 launch through the Monday after the pilot ends (Mar 31).
const PILOT_SCHEDULE = { winter: ['01-11', '04-05'] };
const MONTH_DAYS_ = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTHS_ = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2_ = n => (n < 10 ? '0' : '') + n;

/** "08-01" -> "08-01"; lenient also takes "8-1". null unless a real month-day (Feb 29 counts; it matches in leap years). */
function monthDay_(x, strict) {
  const m = (strict ? /^(\d{2})-(\d{2})$/ : /^\s*(\d{1,2})-(\d{1,2})\s*$/).exec(typeof x === 'string' ? x : '');
  if (!m) return null;
  const mo = Number(m[1]), d = Number(m[2]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= MONTH_DAYS_[mo - 1] ? pad2_(mo) + '-' + pad2_(d) : null;
}

/** { off?, fall?, winter?, summer? } -> { off, seasons } in SEASONS order, or null if anything is wrong.
 *  strict (anything a page sends): "MM-DD" only, and a season can't start and end on the same day. */
function seasonsOf_(o, strict) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  let off = false;
  for (const k of Object.keys(o)) {
    if (k === 'off') { if (typeof o.off !== 'boolean') return null; off = o.off; continue; }
    if (!Object.prototype.hasOwnProperty.call(SEASONS, k)) return null;
    const r = o[k];
    if (!Array.isArray(r) || r.length !== 2 || !monthDay_(r[0], strict) || !monthDay_(r[1], strict)) return null;
    if (strict && r[0] === r[1]) return null;
  }
  const seasons = {};
  Object.keys(SEASONS).forEach(k => { if (o[k]) seasons[k] = [monthDay_(o[k][0], strict), monthDay_(o[k][1], strict)]; });
  if (!Object.keys(seasons).length && !off) return null;
  return { off: off, seasons: seasons };
}

/** The class's schedule: { mode: 'off' | 'seasons' | 'always', seasons (kept while off), bad (cell unreadable: default used) }. */
function readSchedule_(cls) {
  const raw = String(cls.reports == null ? '' : cls.reports).trim();
  const dflt = () => (cls.pilot ? { mode: 'seasons', seasons: JSON.parse(JSON.stringify(PILOT_SCHEDULE)) } : { mode: 'always', seasons: {} });
  if (!raw) return dflt();
  if (/^off$/i.test(raw)) return { mode: 'off', seasons: {} };
  let v = null;
  try { v = seasonsOf_(JSON.parse(raw), false); } catch (e) { v = null; }
  if (!v) return Object.assign(dflt(), { bad: true });
  return { mode: v.off ? 'off' : 'seasons', seasons: v.seasons };
}

/** What column 11 stores: "off", or compact JSON with seasons in SEASONS order ({"off":true,...} keeps them while off). */
function scheduleCell_(off, seasons) {
  const keys = Object.keys(SEASONS).filter(k => seasons && seasons[k]);
  if (!keys.length) return off ? 'off' : '';
  const o = off ? { off: true } : {};
  keys.forEach(k => { o[k] = seasons[k]; });
  return JSON.stringify(o);
}

/** For the Log: "fall 08-01–11-30, winter 01-11–04-05", "off", "off (keeps fall 08-01–11-30)", "every week". */
function scheduleText_(sched) {
  const list = Object.keys(sched.seasons || {}).map(k => k + ' ' + sched.seasons[k][0] + '–' + sched.seasons[k][1]).join(', ');
  if (sched.mode === 'always') return 'every week';
  if (sched.mode === 'off') return list ? 'off (keeps ' + list + ')' : 'off';
  return list;
}

/** "01-11" -> "Jan 11". */
const mdLabel_ = md => MONTHS_[Number(md.slice(0, 2)) - 1] + ' ' + Number(md.slice(3));
/** "Winter Jan 11 – Apr 5, Fall Aug 1 – Nov 30" (SEASONS order), or '' for none. */
function seasonsLabel_(seasons) {
  return Object.keys(SEASONS).filter(k => seasons && seasons[k]).map(k => SEASONS[k].label + ' ' + mdLabel_(seasons[k][0]) + ' – ' + mdLabel_(seasons[k][1])).join(', ');
}
/** For the welcome email: "Mondays, Jan 11 – Apr 5" / "Mondays, Aug 1 – Nov 30 and Jan 11 – Apr 5" / "Every Monday" / "Off". */
function reportsWhen_(sched) {
  if (sched.mode === 'off') return 'Off';
  if (sched.mode === 'always') return 'Every Monday';
  const r = Object.keys(SEASONS).filter(k => sched.seasons[k]).map(k => mdLabel_(sched.seasons[k][0]) + ' – ' + mdLabel_(sched.seasons[k][1]));
  return 'Mondays, ' + (r.length > 1 ? r.slice(0, -1).join(', ') + ' and ' + r[r.length - 1] : r[0]);
}
/** "2027-01-11" -> "Monday, Jan 11". */
const mondayLabel_ = ymd => 'Monday, ' + mdLabel_(ymd.slice(5));

/** Is month-day md ("MM-DD") inside any season? A season whose start is after its end runs across the new year. */
function inSeason_(md, seasons) {
  return Object.keys(seasons || {}).some(k => {
    const a = seasons[k][0], b = seasons[k][1];
    return a <= b ? md >= a && md <= b : md >= a || md <= b;
  });
}

/** Calendar date and time of d in the script time zone. dow: 0 = Sunday … 1 = Monday. */
function localParts_(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(Utilities.formatDate(d || new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm"));
  const y = Number(m[1]), mo = Number(m[2]), day = Number(m[3]);
  return { y: y, m: mo, d: day, h: Number(m[4]), min: Number(m[5]), md: m[2] + '-' + m[3], ymd: m[1] + '-' + m[2] + '-' + m[3],
    dow: new Date(Date.UTC(y, mo - 1, day)).getUTCDay() };
}
const dayLabel_ = d => { const p = localParts_(d); return MONTHS_[p.m - 1] + ' ' + p.d; };
const whenLabel_ = d => { const p = localParts_(d); return dayLabel_(d) + ' at ' + (((p.h + 11) % 12) + 1) + ':' + pad2_(p.min) + (p.h < 12 ? ' AM' : ' PM'); };

/** Does the class get a report on the Monday of `now`? */
function reportDue_(sched, now) {
  return sched.mode === 'always' || (sched.mode === 'seasons' && inSeason_(localParts_(now).md, sched.seasons));
}

/** The next Monday report ("YYYY-MM-DD"): today if it's Monday before REPORT_HOUR, else a later Monday in a season. null if none. */
function nextReport_(sched, now) {
  if (sched.mode === 'off') return null;
  const p = localParts_(now);
  let add = (8 - p.dow) % 7;
  if (add === 0 && p.h >= CONFIG.REPORT_HOUR) add = 7;
  let t = Date.UTC(p.y, p.m - 1, p.d) + add * 864e5;
  for (let i = 0; i < 54; i++, t += 7 * 864e5) {
    const d = new Date(t), md = pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
    if (sched.mode === 'always' || inSeason_(md, sched.seasons)) return d.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * What the dashboard shows: state, seasons (also while off), next report, pilot flag and the season presets.
 * pickSeason: the class is on the old every-week default (a blank cell, not a pilot class); the dashboard asks the
 * coach to pick a season. It keeps getting reports every Monday until they do.
 */
function reportsInfo_(cls, now) {
  const sched = readSchedule_(cls);
  const presets = {};
  Object.keys(SEASONS).forEach(k => { presets[k] = { label: SEASONS[k].label, from: SEASONS[k].from, to: SEASONS[k].to }; });
  return { state: sched.mode, seasons: sched.seasons, next: nextReport_(sched, now || new Date()), pilot: !!cls.pilot, presets: presets,
    pickSeason: sched.mode === 'always' };
}

/** "Yes" in the Pilot column, read leniently. */
const isYes_ = x => x === true || /^(yes|y|true|x)$/i.test(String(x == null ? '' : x).trim());

/** If the project isn't on CONFIG.TIME_ZONE, a note for menu alerts saying how to fix it. */
function tzNote_() {
  const tz = Session.getScriptTimeZone();
  return tz === CONFIG.TIME_ZONE ? '' : '\n\nNote: this project\'s time zone is ' + tz + ', not ' + CONFIG.TIME_ZONE + '. Weekly reports go out at ' +
    CONFIG.REPORT_HOUR + 'am and season dates are read in ' + tz + '. To fix: Apps Script editor > Project Settings > Time zone.';
}

const COACH = {
  SUMMARY: 'Summary', ROSTER: 'Roster', RESULTS: 'Results',
  ROSTER_HEADERS: ['Student name', 'Join code', 'Join link', 'Active', 'Student ID'],
  RESULTS_HEADERS: ['Date', 'Student', 'Level', 'Score', 'Out of', 'Passed', 'Attempt', 'Missed skills', 'Field', 'Student ID'],
};
function summaryHeaders_() {
  const h = ['Student', 'Levels passed'];
  for (let L = 1; L <= CONFIG.ACTIVE_LEVELS; L++) h.push('Level ' + L + ' best');
  return h.concat(['Attempts', 'Weakest skills (recent)', 'Last active']);
}

/* ============================== Menu & setup ============================== */

/** Run once from the Apps Script editor (Run button) to approve every permission up front. */
function authorizeAll() {
  SpreadsheetApp.getActiveSpreadsheet();
  DriveApp.getRootFolder();
  Session.getEffectiveUser().getEmail();
  ScriptApp.getProjectTriggers();
  CacheService.getScriptCache();
  PropertiesService.getScriptProperties();
  MailApp.getRemainingDailyQuota();
  Logger.log('All permissions approved.');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('MPR')
    .addItem('1. Set up hub (safe to re-run)', 'setupHub')
    .addItem('2. Turn on automations (safe to re-run)', 'installAutomations')
    .addSeparator()
    .addItem('Add class…', 'addClass')
    .addItem('Delete class…', 'deleteClass')
    .addItem('Coach links: set up for all classes', 'setupCoachLinks')
    .addItem('Coach links: reset one class…', 'resetCoachLink')
    .addItem('Sync rosters now', 'syncRostersNow')
    .addItem('Shorten full last names on all rosters', 'shortenAllRosters')
    .addItem('Rebuild all summaries', 'rebuildAllSummaries')
    .addItem('Send email reports now', 'sendEmailReportsNow')
    .addItem('Preview a report PDF…', 'previewReport')
    .addItem('Organize coach sheets folder', 'organizeCoachFolder')
    .addItem('Add pilot columns to Requests (one-time)', 'migrateRequestsPilotColumns')
    .addItem('Add Field columns to Requests and Classes (one-time)', 'migrateFieldColumns')
    .addItem('Add Report schedule and Pilot columns to Classes (one-time)', 'migrateReportColumns')
    .addItem('Add Report schedule column to Requests (one-time)', 'migrateRequestScheduleColumn')
    .addSeparator()
    .addItem('Send pilot launch announcement…', 'sendPilotLaunch')
    .addItem('Send launch announcement test', 'sendPilotLaunchTest')
    .addSeparator()
    .addItem('Send a test result (MPR-TEST)', 'sendTestResult')
    .addToUi();
}

function setupHub() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('HUB_ID', ss.getId());
  Object.keys(HUB_HEADERS).forEach(name => ensureSheet_(ss, name, HUB_HEADERS[name]));
  const blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);
  SpreadsheetApp.getUi().alert('Hub is set up. Next: MPR > 2. Turn on automations.' + tzNote_());
}

/**
 * One-time, safe to re-run: appends Title / role, Pilot, Agreed to terms (columns 15-17) to an existing
 * Requests tab. Columns 1-14 are never moved, so REQ stays correct. Stops if row 1 doesn't look like Requests.
 */
function migrateRequestsPilotColumns() {
  const ui = SpreadsheetApp.getUi();
  const sh = hub_().getSheetByName(TABS.REQUESTS);
  if (!sh) { ui.alert('No Requests tab yet. Run MPR > 1. Set up hub instead.'); return; }
  const H = HUB_HEADERS.Requests, OLD = REQ.LINK, ALL = H.length;
  if (sh.getMaxColumns() < ALL) sh.insertColumnsAfter(sh.getMaxColumns(), ALL - sh.getMaxColumns());
  const row = sh.getRange(1, 1, 1, ALL).getValues()[0].map(x => String(x).trim());
  for (let i = 0; i < OLD; i++) {
    if (row[i] !== H[i]) { ui.alert('Stopped: column ' + (i + 1) + ' of Requests is "' + row[i] + '", expected "' + H[i] + '". Nothing changed.'); return; }
  }
  const added = [];
  for (let i = OLD; i < ALL; i++) {
    if (row[i] === H[i]) continue;
    if (row[i]) { ui.alert('Stopped: column ' + (i + 1) + ' of Requests already holds "' + row[i] + '". Nothing changed.'); return; }
  }
  for (let i = OLD; i < ALL; i++) {
    if (row[i] === H[i]) continue;
    sh.getRange(1, i + 1).setValue(H[i]).setFontWeight('bold');
    added.push(H[i]);
  }
  log_('migrate', added.length ? 'Requests: added ' + added.join(', ') : 'Requests: pilot columns already present');
  ui.alert(added.length ? 'Added to Requests: ' + added.join(', ') + '.' : 'Requests already has the pilot columns. Nothing changed.');
}

/**
 * One-time, safe to re-run: appends "Field" to Requests (column 18) and Classes (column 10), then sets every existing
 * class with no field to hs. Columns 1-17 and 1-9 never move. Stops, changing nothing, if a header doesn't look right
 * (Requests needs its pilot columns 15-17 first: MPR > Add pilot columns to Requests).
 */
function migrateFieldColumns() {
  const ui = SpreadsheetApp.getUi();
  const rq = hub_().getSheetByName(TABS.REQUESTS), cs = hub_().getSheetByName(TABS.CLASSES);
  if (!rq || !cs) { ui.alert('No Requests or Classes tab yet. Run MPR > 1. Set up hub instead.'); return; }
  const plan = [[rq, HUB_HEADERS.Requests, REQ_FIELD], [cs, HUB_HEADERS.Classes, CLS_FIELD]];
  for (let p = 0; p < plan.length; p++) {
    const sh = plan[p][0], H = plan[p][1], col = plan[p][2], w = Math.min(col, sh.getMaxColumns());
    const row = sh.getRange(1, 1, 1, w).getValues()[0].map(x => String(x).trim());
    for (let i = 0; i < col - 1; i++) {
      if ((row[i] || '') === H[i]) continue;
      ui.alert('Stopped: column ' + (i + 1) + ' of ' + sh.getName() + ' is "' + (row[i] || '') + '", expected "' + H[i] + '".' +
        (sh === rq && i >= REQ.LINK ? ' Run MPR > Add pilot columns to Requests (one-time) first.' : '') + ' Nothing changed.');
      return;
    }
    if (row[col - 1] && row[col - 1] !== H[col - 1]) {
      ui.alert('Stopped: column ' + col + ' of ' + sh.getName() + ' already holds "' + row[col - 1] + '". Nothing changed.');
      return;
    }
  }
  const added = [];
  plan.forEach(([sh, H, col]) => {
    if (sh.getMaxColumns() < col) sh.insertColumnsAfter(sh.getMaxColumns(), col - sh.getMaxColumns());
    if (String(sh.getRange(1, col).getValue()).trim() === H[col - 1]) return;
    sh.getRange(1, col).setValue(H[col - 1]).setFontWeight('bold');
    added.push(sh.getName() + ' column ' + col);
  });
  let set = 0;
  const n = cs.getLastRow() - 1;
  if (n > 0) cs.getRange(2, 1, n, CLS_FIELD).getValues().forEach((v, i) => {
    if (!String(v[0]).trim() || String(v[CLS_FIELD - 1]).trim()) return;
    cs.getRange(i + 2, CLS_FIELD).setValue(DEFAULT_FIELD);
    set++;
  });
  const classes = set + ' class' + (set === 1 ? '' : 'es');
  log_('migrate', 'Field: ' + (added.length ? 'added ' + added.join(', ') : 'columns already present') + '; ' + classes + ' set to ' + DEFAULT_FIELD);
  ui.alert((added.length ? 'Added "Field" to ' + added.join(' and ') + '.' : 'The Field columns were already there.') +
    '\n' + classes + ' with no field set to ' + DEFAULT_FIELD + ' (' + FIELDS[DEFAULT_FIELD].label.toLowerCase() + ').');
}

/**
 * One-time, safe to re-run: appends "Report schedule" (11) and "Pilot" (12) to Classes. Columns 1-10 never move; stops,
 * changing nothing, if a header doesn't look right (Classes needs its Field column first). Pilot = Yes is filled in for
 * classes whose approved request was a pilot sign-up; Report schedule stays blank (pilot classes: the pilot window).
 */
function migrateReportColumns() {
  const ui = SpreadsheetApp.getUi();
  const cs = hub_().getSheetByName(TABS.CLASSES);
  if (!cs) { ui.alert('No Classes tab yet. Run MPR > 1. Set up hub instead.'); return; }
  const H = HUB_HEADERS.Classes;
  const row = cs.getRange(1, 1, 1, Math.min(CLS_PILOT, cs.getMaxColumns())).getValues()[0].map(x => String(x).trim());
  for (let i = 0; i < CLS_FIELD; i++) {
    if ((row[i] || '') === H[i]) continue;
    ui.alert('Stopped: column ' + (i + 1) + ' of Classes is "' + (row[i] || '') + '", expected "' + H[i] + '".' +
      (i === CLS_FIELD - 1 ? ' Run MPR > Add Field columns to Requests and Classes (one-time) first.' : '') + ' Nothing changed.');
    return;
  }
  for (const col of [CLS_REPORTS, CLS_PILOT]) {
    if (row[col - 1] && row[col - 1] !== H[col - 1]) {
      ui.alert('Stopped: column ' + col + ' of Classes already holds "' + row[col - 1] + '". Nothing changed.');
      return;
    }
  }
  if (cs.getMaxColumns() < CLS_PILOT) cs.insertColumnsAfter(cs.getMaxColumns(), CLS_PILOT - cs.getMaxColumns());
  const added = [];
  [CLS_REPORTS, CLS_PILOT].forEach(col => {
    if (row[col - 1] === H[col - 1]) return;
    cs.getRange(1, col).setValue(H[col - 1]).setFontWeight('bold');
    added.push(H[col - 1] + ' (' + col + ')');
  });
  // Pilot = Yes for classes approved from a pilot sign-up (Requests: Pilot = Yes, Status "Approved…")
  const pilots = new Set();
  const rq = hub_().getSheetByName(TABS.REQUESTS);
  if (rq && rq.getMaxColumns() >= REQ_PILOT.PILOT && String(rq.getRange(1, REQ_PILOT.PILOT).getValue()).trim() === 'Pilot' && rq.getLastRow() > 1) {
    rq.getRange(2, 1, rq.getLastRow() - 1, REQ_PILOT.PILOT).getValues().forEach(v => {
      if (isYes_(v[REQ_PILOT.PILOT - 1]) && String(v[REQ.STATUS - 1]).indexOf('Approved') === 0) pilots.add(normCode_(v[REQ.CODE - 1]));
    });
  }
  let marked = 0;
  const n = cs.getLastRow() - 1;
  if (n > 0) cs.getRange(2, 1, n, CLS_PILOT).getValues().forEach((v, i) => {
    if (!pilots.has(normCode_(v[0])) || String(v[CLS_PILOT - 1]).trim()) return;
    cs.getRange(i + 2, CLS_PILOT).setValue('Yes');
    marked++;
  });
  const classes = marked + ' class' + (marked === 1 ? '' : 'es');
  log_('migrate', 'Classes: ' + (added.length ? 'added ' + added.join(', ') : 'Report schedule and Pilot already present') + '; ' + classes + ' set to Pilot = Yes');
  ui.alert((added.length ? 'Added to Classes: ' + added.join(', ') + '.' : 'Classes already has Report schedule and Pilot. Nothing to add.') +
    '\n' + classes + ' from pilot sign-ups set to Pilot = Yes.\nA blank Report schedule means: pilot classes get reports ' +
    'on Mondays ' + mdLabel_(PILOT_SCHEDULE.winter[0]) + ' – ' + mdLabel_(PILOT_SCHEDULE.winter[1]) + '; other classes every week until the coach picks a season on their dashboard.' + tzNote_());
}

/**
 * One-time, safe to re-run: appends "Report schedule" (column 19) to Requests: the seasons a coach picked on the pilot
 * sign-up, copied to the class on approval. Columns 1-18 never move; stops, changing nothing, if a header doesn't look
 * right (Requests needs its Field column first) or column 19 already holds something else.
 */
function migrateRequestScheduleColumn() {
  const ui = SpreadsheetApp.getUi();
  const rq = hub_().getSheetByName(TABS.REQUESTS);
  if (!rq) { ui.alert('No Requests tab yet. Run MPR > 1. Set up hub instead.'); return; }
  const H = HUB_HEADERS.Requests;
  const row = rq.getRange(1, 1, 1, Math.min(REQ_SCHEDULE, rq.getMaxColumns())).getValues()[0].map(x => String(x).trim());
  for (let i = 0; i < REQ_SCHEDULE - 1; i++) {
    if ((row[i] || '') === H[i]) continue;
    ui.alert('Stopped: column ' + (i + 1) + ' of Requests is "' + (row[i] || '') + '", expected "' + H[i] + '".' +
      (i === REQ_FIELD - 1 ? ' Run MPR > Add Field columns to Requests and Classes (one-time) first.' : '') + ' Nothing changed.');
    return;
  }
  const have = row[REQ_SCHEDULE - 1] || '';
  if (have && have !== H[REQ_SCHEDULE - 1]) { ui.alert('Stopped: column ' + REQ_SCHEDULE + ' of Requests already holds "' + have + '". Nothing changed.'); return; }
  if (have) {
    log_('migrate', 'Requests: Report schedule (19) already present');
    ui.alert('Requests already has Report schedule (column ' + REQ_SCHEDULE + '). Nothing to add.');
    return;
  }
  if (rq.getMaxColumns() < REQ_SCHEDULE) rq.insertColumnsAfter(rq.getMaxColumns(), REQ_SCHEDULE - rq.getMaxColumns());
  rq.getRange(1, REQ_SCHEDULE).setValue(H[REQ_SCHEDULE - 1]).setFontWeight('bold');
  log_('migrate', 'Requests: added Report schedule (19)');
  ui.alert('Added "Report schedule" to Requests (column ' + REQ_SCHEDULE + '). Pilot sign-ups now save the seasons the coach picked, ' +
    'and approving a request copies them to the class.');
}

/** Requests column 19, when that column is there (MPR > Add Report schedule column to Requests). */
const hasReqSchedule_ = sh => sh.getMaxColumns() >= REQ_SCHEDULE && String(sh.getRange(1, REQ_SCHEDULE).getValue()).trim() === HUB_HEADERS.Requests[REQ_SCHEDULE - 1];

/** 5-minute roster sync, approval checkbox on Requests, weekly email reports (Mondays 7am, in each class's report weeks). */
function installAutomations() {
  const names = ['syncRosters', 'onHubEdit', 'sendEmailReports'];
  ScriptApp.getProjectTriggers().filter(t => names.indexOf(t.getHandlerFunction()) >= 0)
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncRosters').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('onHubEdit').forSpreadsheet(hub_()).onEdit().create();
  ScriptApp.newTrigger('sendEmailReports').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(CONFIG.REPORT_HOUR).create();
  SpreadsheetApp.getUi().alert('Automations are on:\n• Roster sync every 5 minutes\n• Approve checkbox on Requests\n• Weekly email reports (Mondays, 7am, in each class\'s report weeks)' + tzNote_());
}

/* ============================== Classes ============================== */

function addClass() {
  const ui = SpreadsheetApp.getUi();
  const raw = ask_(ui, 'Add class', 'Class code (3–20 letters, numbers, or dashes), e.g. GVHS-VIS:');
  if (raw === null) return;
  const classCode = normCode_(raw);
  if (!/^[A-Z0-9-]{3,20}$/.test(classCode)) return ui.alert('Class codes must be 3–20 letters, numbers, or dashes.');
  if (findClass_(classCode)) return ui.alert('Class ' + classCode + ' already exists.');
  const coachName = ask_(ui, 'Add class', 'Coach name:');
  if (coachName === null) return;
  const coachEmail = ask_(ui, 'Add class', 'Coach email:');
  if (coachEmail === null) return;
  const g = ui.alert('Add class', 'Can this coach open Google Sheets with that email?\n\nYes = share their class sheet.\nNo = send weekly email reports instead.', ui.ButtonSet.YES_NO);
  const access = g === ui.Button.YES ? ACCESS.GOOGLE : ACCESS.EMAIL;
  const f = ask_(ui, 'Add class', 'Field: hs (high school hashes, 28 steps) or college (college hashes, 32 steps). Blank = hs.');
  if (f === null) return;
  const field = normField_(f);
  const pa = ask_(ui, 'Add class', 'Pilot class? (yes/no). Blank = no.');
  if (pa === null) return;
  const pilot = /^y(es)?$/i.test(pa);
  const sa = ask_(ui, 'Add class', 'Seasons: fall, winter, summer (comma separated, preset dates). Blank = winter.');
  if (sa === null) return;
  const seasons = seasonsFromWords_(sa, pilot);
  if (typeof seasons === 'string') return ui.alert('Stopped: "' + seasons + '" isn\'t a season (fall, winter or summer). Nothing was added.');

  const cls = createClass_(classCode, coachName, coachEmail, access, [], field, { pilot: pilot, schedule: scheduleCell_(false, seasons) });
  ui.alert('Class ' + classCode + ' is ready (' + FIELDS[field].label.toLowerCase() + '), and a welcome email went to ' + coachEmail + '.' +
    '\nPilot class: ' + (pilot ? 'yes' : 'no') + '.\nWeekly reports: ' + reportsWhen_({ mode: 'seasons', seasons: seasons }) +
    ' (' + Object.keys(seasons).join(', ') + ').\n\nCoach sheet:\n' + cls.url +
    (access === ACCESS.GOOGLE ? '\n\nThe coach types student names on the Roster tab.' :
      '\n\nThis coach gets email reports. Type their students on the Roster tab yourself.'));
}

/**
 * "fall, Winter" -> { fall: [...], winter: [...] } from the presets (winter for a pilot class: PILOT_SCHEDULE).
 * Blank -> winter. Returns the first unknown word (a string) instead if there is one.
 */
function seasonsFromWords_(text, pilot) {
  const words = String(text || '').toLowerCase().split(/[\s,;]+/).filter(Boolean);
  const out = {};
  for (const w of (words.length ? words : ['winter'])) {
    if (!Object.prototype.hasOwnProperty.call(SEASONS, w)) return w;
    out[w] = w === 'winter' && pilot ? PILOT_SCHEDULE.winter.slice() : [SEASONS[w].from, SEASONS[w].to];
  }
  const ordered = {};
  Object.keys(SEASONS).forEach(k => { if (out[k]) ordered[k] = out[k]; });
  return ordered;
}

/**
 * Creates the coach sheet, registers the class, adds any roster names, and emails the coach.
 * extra: { pilot, schedule, program, section } — pilot classes get Pilot = Yes; schedule is the Report schedule cell
 * (blank: the class default, the pilot report weeks for pilot classes); program and section (from the request) name the
 * class in the welcome email.
 */
function createClass_(classCode, coachName, coachEmail, access, studentNames, field, extra) {
  field = normField_(field);
  extra = extra || {};
  const sheet = createCoachSheet_(classCode, coachEmail, access === ACCESS.GOOGLE);
  const cs = hub_().getSheetByName(TABS.CLASSES);
  const row = nextEmptyRow_(cs);
  if (cs.getMaxColumns() < CLS_PILOT) cs.insertColumnsAfter(cs.getMaxColumns(), CLS_PILOT - cs.getMaxColumns());
  cs.getRange(row, 1, 1, CLS_PILOT).setValues([[classCode, coachName, coachEmail, sheet.id, sheet.url, true, new Date(), access, newCoachKey_(), field,
    extra.schedule || (extra.pilot ? scheduleCell_(false, PILOT_SCHEDULE) : ''), extra.pilot ? 'Yes' : '']]);
  cs.getRange(row, 6).insertCheckboxes();
  log_('class_added', classCode + ' -> ' + coachEmail + ' (' + access + ', ' + field + (extra.pilot ? ', pilot' : '') + ')' + (sheet.shareNote ? ' ' + sheet.shareNote : ''));

  if (studentNames && studentNames.length) {
    const roster = SpreadsheetApp.openById(sheet.id).getSheetByName(COACH.ROSTER);
    roster.getRange(2, 1, studentNames.length, 1).setValues(studentNames.map(n => [sheetText_(n)]));
    syncRosters();
  }
  const cls = findClass_(classCode);
  writeStartHere_(cls);
  sendWelcome_(cls, sheet.shareNote, { program: extra.program, section: extra.section });
  return cls;
}

function createCoachSheet_(classCode, coachEmail, shareWithCoach) {
  const ss = SpreadsheetApp.create(classCode + ' - Field Reading Results');
  const file = DriveApp.getFileById(ss.getId());
  file.moveTo(coachFolder_());

  const roster = ss.getSheets()[0].setName(COACH.ROSTER);
  writeHeaders_(roster, COACH.ROSTER_HEADERS);
  roster.getRange('A1').setNote('Add students on your dashboard (their links appear right away), or type one student per row ' +
    'in this column (first name + last initial is enough; links appear within about 5 minutes). Uncheck Active to turn a student off.');
  roster.setColumnWidth(1, 200).setColumnWidth(3, 380);
  roster.hideColumns(5);

  const results = ss.insertSheet(COACH.RESULTS);
  writeHeaders_(results, COACH.RESULTS_HEADERS);
  results.getRange('A2:A').setNumberFormat('mmm d, h:mm am/pm');
  results.hideColumns(COACH.RESULTS_HEADERS.length);

  const summary = ss.insertSheet(COACH.SUMMARY, 0);
  writeHeaders_(summary, summaryHeaders_());
  summary.getRange(2, summaryHeaders_().length, 999, 1).setNumberFormat('mmm d, h:mm am/pm');

  // Lock everything the coach shouldn't edit BEFORE sharing, so the coach is never an editor of these ranges.
  lockProtection_(results.protect().setDescription('Written by MPR Studios'));
  lockProtection_(summary.protect().setDescription('Written by MPR Studios'));
  lockProtection_(roster.getRange('B:C').protect().setDescription('Join codes are assigned automatically'));
  lockProtection_(roster.getRange('E:E').protect().setDescription('Student IDs are assigned automatically'));
  lockProtection_(roster.getRange('1:1').protect().setDescription('Header row'));

  let shareNote = '';
  const me = Session.getEffectiveUser().getEmail().toLowerCase();
  if (shareWithCoach && coachEmail && coachEmail.toLowerCase() !== me) {
    try { ss.addEditor(coachEmail); } catch (e) { shareNote = '(could not share: ' + e.message + ')'; }
  }
  file.setShareableByEditors(false);
  return { id: ss.getId(), url: ss.getUrl(), shareNote: shareNote };
}

/* ============================== Pilot / coach sign-up & approval ============================== */

function signup_(b) {
  if (b.website) return { ok: true }; // honeypot: bots fill hidden fields; pretend success
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('signups') || 0) + 1;
  cache.put('signups', String(n), 600);
  if (n > CONFIG.SIGNUP_LIMIT_PER_10_MIN) return { ok: false, error: 'try_later' };

  const s = (x, max) => String(x || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
  const r = {
    coachName: s(b.coachName, 80), email: s(b.email, 120).toLowerCase(), groupName: s(b.groupName, 100),
    section: SECTIONS[b.section] ? b.section : 'Other', location: s(b.location, 100),
    estStudents: Math.max(0, Math.min(1000, parseInt(b.estStudents, 10) || 0)),
    // pilot sign-ups send no access choice -> email reports (dashboard + Monday email, no Google account needed)
    access: b.access === 'email' || (b.pilot === true && !b.access) ? ACCESS.EMAIL : ACCESS.GOOGLE,
    students: String(b.students || '').split(/\r?\n/).map(x => s(x, 60)).filter(Boolean).slice(0, 300),
    notes: s(b.notes, 1000),
    title: s(b.title, 80), pilot: b.pilot === true, agreed: b.agreed === true,
    field: isField_(b.field) ? b.field : DEFAULT_FIELD,
  };
  if (!r.coachName || !r.groupName || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(r.email)) return { ok: false, error: 'invalid' };
  if (r.pilot && (!r.title || !r.agreed)) return { ok: false, error: 'invalid' };
  // report seasons (pilot page): optional, so an older cached page still works; if sent, it must be valid
  if (b.schedule !== undefined && b.schedule !== null) {
    const v = seasonsOf_(b.schedule, true);
    if (!v || v.off) return { ok: false, error: 'invalid' };
    r.seasons = v.seasons;
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let code;
  try {
    code = suggestCode_(r.groupName, r.section);
    const sh = hub_().getSheetByName(TABS.REQUESTS);
    const row = nextEmptyRow_(sh);
    sh.getRange(row, 1, 1, 13).setValues([[new Date(), r.coachName, r.email, r.groupName, r.section, r.location,
      r.estStudents, r.access, r.students.join('\n'), r.notes, code, false, 'Pending']]);
    sh.getRange(row, REQ.APPROVE).insertCheckboxes();
    if (r.pilot || r.title) {
      if (sh.getMaxColumns() < REQ_PILOT.AGREED) sh.insertColumnsAfter(sh.getMaxColumns(), REQ_PILOT.AGREED - sh.getMaxColumns());
      const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
      sh.getRange(row, REQ_PILOT.TITLE, 1, 3).setValues([[r.title, r.pilot ? 'Yes' : '',
        r.pilot ? 'Yes, ' + PILOT_TERMS + ' (' + stamp + ')' : '']]);
    }
    if (sh.getMaxColumns() < REQ_FIELD) sh.insertColumnsAfter(sh.getMaxColumns(), REQ_FIELD - sh.getMaxColumns());
    sh.getRange(row, REQ_FIELD).setValue(r.field);
    if (r.seasons && hasReqSchedule_(sh)) sh.getRange(row, REQ_SCHEDULE).setValue(sheetText_(scheduleCell_(false, r.seasons)));
  } finally { lock.releaseLock(); }

  if (r.pilot) { pilotSignupEmails_(r, code); return { ok: true }; }

  mail_(CONFIG.ADMIN_EMAIL, 'New coach request: ' + r.groupName + ' (' + r.section + ')',
    '<p><b>' + esc_(r.coachName) + '</b> (' + esc_(r.email) + ') requested access.</p><ul>' +
    '<li>Group: ' + esc_(r.groupName) + ' — ' + esc_(r.section) + '</li><li>Location: ' + esc_(r.location) + '</li>' +
    '<li>Students: about ' + r.estStudents + (r.students.length ? ' (' + r.students.length + ' names listed)' : '') + '</li>' +
    '<li>Access: ' + esc_(r.access) + '</li><li>Field: ' + esc_(fieldText_(r.field)) + '</li><li>Suggested class code: <b>' + code + '</b></li></ul>' +
    (r.notes ? '<p>Notes: ' + esc_(r.notes) + '</p>' : '') +
    '<p>To approve, open the hub\'s Requests tab, adjust the class code if you like, and check <b>Approve</b>.</p>');
  mail_(r.email, 'We got your request — MPR Studios Lessons',
    '<p>Hi ' + esc_(r.coachName.split(' ')[0]) + ',</p>' +
    '<p>Thanks for signing up <b>' + esc_(r.groupName) + '</b> for MPR Studios Lessons. We\'ll review your request and ' +
    'email you your class link, usually within a day or two.</p>' +
    (r.access === ACCESS.GOOGLE ? '<p>Your class sheet will be shared with this email address, so it needs to be a Google account ' +
      '(Gmail, or a school Google account). Not sure? You can make a free Google account with this same email, no Gmail needed: ' +
      '<a href="' + CONFIG.GOOGLE_SIGNUP_URL + '">accounts.google.com/signup</a> → "Use your existing email."</p>' :
      '<p>You chose email reports, so you\'ll get a progress summary for your students every Monday morning.</p>') +
    fieldNoteHtml_(r.field) +
    '<p>— MPR Studios</p>');
  return { ok: true };
}

/** "Your students will practice on college hashes …" for the older (non-pilot) sign-up confirmation. */
function fieldNoteHtml_(f) {
  const F = FIELDS[normField_(f)];
  return '<p>Your students will practice on <b>' + F.label.toLowerCase() + '</b> (the front hash is ' + F.steps +
    ' steps from the front sideline). You can change this any time on your dashboard.</p>';
}

/** Pilot sign-ups: admin alert (plain) + EK.signupReceived (a request; the welcome email on approval says you're in). */
function pilotSignupEmails_(r, code) {
  mail_(CONFIG.ADMIN_EMAIL, 'New pilot sign-up: ' + r.groupName + ' (' + r.section + ')',
    '<p><b>' + esc_(r.coachName) + '</b>, ' + esc_(r.title) + ' (' + esc_(r.email) + ') signed up for the free pilot.</p><ul>' +
    '<li>Group: ' + esc_(r.groupName) + ' — ' + esc_(r.section) + '</li><li>Location: ' + esc_(r.location) + '</li>' +
    '<li>Students: about ' + r.estStudents + (r.students.length ? ' (' + r.students.length + ' names listed)' : '') + '</li>' +
    '<li>Access: ' + esc_(r.access) + '</li><li>Field: ' + esc_(fieldText_(r.field)) + '</li>' +
    '<li>Report seasons: ' + esc_(r.seasons ? seasonsLabel_(r.seasons) : 'none given (the pilot window)') + '</li><li>Suggested class code: <b>' + code + '</b></li></ul>' +
    (r.notes ? '<p>Notes: ' + esc_(r.notes) + '</p>' : '') +
    '<p><b>Agreed to the pilot terms</b> (' + PILOT_TERMS + '): free, no card or contract · use with at least one group · ' +
    'two ~15-min feedback calls (late Jan, March) · quotes only with approval · nothing renews; founding price if they continue.</p>' +
    '<p>To approve, open the hub\'s Requests tab, adjust the class code if you like, and check <b>Approve</b>. ' +
    'The welcome email that goes out on approval is their "you\'re in" email.</p>');

  const F = FIELDS[normField_(r.field)];
  sendKit_(r.email, EK.signupReceived({ coachName: r.coachName, groupName: r.groupName, fieldLabel: F.label.toLowerCase(), fieldSteps: F.steps }));
}

/** Installable onEdit trigger: checking "Approve" on the Requests tab creates the class. */
function onHubEdit(e) {
  const r = e && e.range;
  if (!r || r.getNumRows() !== 1 || r.getNumColumns() !== 1) return;
  const sh = r.getSheet();
  if (sh.getName() !== TABS.REQUESTS || r.getColumn() !== REQ.APPROVE || r.getRow() < 2 || r.getValue() !== true) return;
  approveRequest_(sh, r.getRow());
}

function approveRequest_(sh, row) {
  const v = sh.getRange(row, 1, 1, REQ.LINK).getValues()[0]; // columns 1-14 only
  if (String(v[REQ.STATUS - 1]).indexOf('Approved') === 0) return;
  const status = msg => sh.getRange(row, REQ.STATUS).setValue(msg);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { status('Busy — uncheck and check Approve again'); sh.getRange(row, REQ.APPROVE).setValue(false); return; }
  try {
    const code = normCode_(v[REQ.CODE - 1]);
    if (!/^[A-Z0-9-]{3,20}$/.test(code)) { status('Fix the class code (3–20 letters, numbers, dashes), then check Approve'); sh.getRange(row, REQ.APPROVE).setValue(false); return; }
    if (findClass_(code)) { status('Class code ' + code + ' is taken — change it, then check Approve'); sh.getRange(row, REQ.APPROVE).setValue(false); return; }
    status('Creating…');
    SpreadsheetApp.flush();
    const names = String(v[8]).split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const field = normField_(sh.getMaxColumns() >= REQ_FIELD ? sh.getRange(row, REQ_FIELD).getValue() : ''); // blank (older requests) -> hs
    const pilot = sh.getMaxColumns() >= REQ_PILOT.PILOT && isYes_(sh.getRange(row, REQ_PILOT.PILOT).getValue());
    const schedule = hasReqSchedule_(sh) ? requestSchedule_(sh.getRange(row, REQ_SCHEDULE).getValue()) : ''; // blank or bad -> class default
    lock.releaseLock();
    const cls = createClass_(code, String(v[1]), String(v[2]), String(v[7]) || ACCESS.GOOGLE, names, field,
      { pilot: pilot, schedule: schedule, program: String(v[3]).trim(), section: String(v[4]).trim() });
    sh.getRange(row, REQ.CODE).setValue(code);
    sh.getRange(row, REQ.LINK).setValue(cls.url);
    status('Approved ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MMM d, h:mm a') + ' — welcome email sent');
  } catch (err) {
    status('Error: ' + err.message);
    sh.getRange(row, REQ.APPROVE).setValue(false);
    log_('approve_error', 'row ' + row + ': ' + err);
  } finally {
    try { lock.releaseLock(); } catch (e) { /* already released */ }
  }
}

/** Requests column 19 -> a Classes Report schedule cell, or '' (the class default) if it's blank or not valid seasons. */
function requestSchedule_(x) {
  let v = null;
  try { v = seasonsOf_(JSON.parse(String(x == null ? '' : x).trim()), true); } catch (e) { v = null; }
  return v && !v.off ? scheduleCell_(false, v.seasons) : '';
}

/** e.g. "Golden Valley High School" + "Visual / marching" -> GVHS-VIS (adds -2, -3… if taken). */
function suggestCode_(groupName, section) {
  const stop = { OF: 1, THE: 1, AND: 1, AT: 1, FOR: 1, A: 1 };
  const words = String(groupName).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !stop[w]);
  let base = words.length > 1 ? words.map(w => (/^\d+$/.test(w) ? w : w[0])).join('') : (words[0] || 'GRP').slice(0, 6);
  base = base.slice(0, 10);
  const suffix = SECTIONS[section] || 'GRP';
  const taken = new Set(getClasses_().map(c => c.code));
  const rq = hub_().getSheetByName(TABS.REQUESTS);
  if (rq.getLastRow() > 1) rq.getRange(2, REQ.CODE, rq.getLastRow() - 1, 1).getValues().forEach(x => taken.add(normCode_(x[0])));
  let code = base + '-' + suffix, n = 2;
  while (taken.has(code)) code = base + '-' + suffix + (n++);
  return code;
}

/* ============================== Emails ============================== */

/**
 * EK.welcome. Email-reports classes (every pilot class): add students on the dashboard, a box with the field (and the
 * pilot window for pilot classes), join links for students already on the roster. Google-sheet classes: the sheet version.
 * info: { program, section } from the request, when there is one.
 */
function sendWelcome_(cls, shareNote, info) {
  info = info || {};
  const l = coachLinks_(cls), email = cls.access !== ACCESS.GOOGLE;
  const students = email && cls.sheetId ? readRoster_(SpreadsheetApp.openById(cls.sheetId).getSheetByName(COACH.ROSTER))
    .filter(r => r.name && r.code && r.link && r.active).map(r => ({ name: r.name, code: r.code, link: r.link })) : [];
  sendKit_(cls.coachEmail, EK.welcome({
    coachName: cls.coachName, code: cls.code, program: info.program || '', section: info.section || '', access: email ? 'email' : 'google',
    sheetUrl: cls.url, coachEmail: cls.coachEmail, googleSignupUrl: CONFIG.GOOGLE_SIGNUP_URL, students: students,
    dashboardUrl: l.dashboard, previewUrl: l.preview, fieldLabel: FIELDS[normField_(cls.field)].label.toLowerCase(), pilot: !!cls.pilot,
    reportsWhen: email ? reportsWhen_(readSchedule_(cls)) : '',
  }));
  if (shareNote) mail_(CONFIG.ADMIN_EMAIL, 'Sharing problem for ' + cls.code, '<p>' + esc_(shareNote) + '</p><p>Sheet: ' + cls.url + '</p>');
}

function sendEmailReportsNow() {
  const st = runReports_();
  SpreadsheetApp.getUi().alert(reportsText_(st).replace(/^sent/, 'Sent') + '.' + tzNote_());
}

/** Weekly trigger (Mondays): runs the reports. Returns how many were sent. */
function sendEmailReports() {
  return runReports_().sent;
}

/**
 * EK.report + PDF + CSV to every active "Email reports" class whose schedule includes today. Logs counts only:
 * "sent 5, skipped 3 (2 off, 1 out of season)", plus unreadable schedules (the class default was used) and failures.
 */
function runReports_() {
  const now = new Date();
  const st = { sent: 0, off: 0, season: 0, bad: 0, failed: 0 };
  getClasses_().filter(c => c.active && c.access === ACCESS.EMAIL && c.sheetId).forEach(cls => {
    const sched = readSchedule_(cls);
    if (sched.bad) st.bad++;
    if (sched.mode === 'off') { st.off++; return; }
    if (!reportDue_(sched, now)) { st.season++; return; }
    try {
      const ss = SpreadsheetApp.openById(cls.sheetId);
      const m = buildReport_(cls, ss, now);
      const files = m.rows ? [buildReportPdf_(cls, ss), buildReportCsv_(cls, ss)] : [];
      sendKit_(cls.coachEmail, m, files);
      st.sent++;
    } catch (e) { st.failed++; log_('report_error', cls.code + ': ' + e); }
  });
  log_('reports', reportsText_(st));
  return st;
}

function reportsText_(st) {
  return 'sent ' + st.sent + ', skipped ' + (st.off + st.season) + ' (' + st.off + ' off, ' + st.season + ' out of season)' +
    (st.bad ? '; ' + st.bad + ' unreadable schedule' + (st.bad === 1 ? '' : 's') + ' (used the class default)' : '') +
    (st.failed ? '; ' + st.failed + ' failed (see report_error)' : '');
}

/**
 * The weekly report email for one class (EK.report), from its Summary and Results tabs. Returns { subject, html, text, rows }.
 * The student table is cut (with "+N more in the attached PDF") if the HTML would pass CONFIG.REPORT_MAX_HTML_BYTES.
 */
function buildReport_(cls, ss, now) {
  const ids = rebuildSummary_(cls, ss);
  const sum = ss.getSheetByName(COACH.SUMMARY).getDataRange().getValues();
  const head = summaryHeaders_(), rows = sum.slice(1, ids.length + 1); // rebuildSummary_ writes in this order
  const col = n => head.indexOf(n);
  const iName = col('Student'), iPassed = col('Levels passed'), iLast = col('Last active');
  const levels = CONFIG.ACTIVE_LEVELS;
  const students = rows.map(r => {
    const last = r[iLast];
    return {
      name: String(r[iName]),
      notStarted: !last || last === 'Not started',
      last: isDate_(last) ? dayLabel_(last) : String(last || ''),
      scores: Array.from({ length: levels }, (_, i) => {
        const m = /^(\d+) of (\d+)$/.exec(String(r[col('Level ' + (i + 1) + ' best')]).trim());
        return m ? { text: m[1] + '/' + m[2], pass: Number(m[1]) >= passFor_(i + 1, Number(m[2])) } : {};
      }),
    };
  });
  const passedAll = rows.filter(r => String(r[iPassed]) !== 'None yet' && String(r[iPassed]).split(',').filter(x => x.trim()).length >= levels).length;

  const rs = ss.getSheetByName(COACH.RESULTS), n = rs.getLastRow() - 1;
  const since = now.getTime() - 7 * 864e5;
  const week = n > 0 ? rs.getRange(2, 1, n, COACH.RESULTS_HEADERS.length).getValues().filter(r => isDate_(r[0]) && r[0].getTime() >= since) : [];
  const counts = {};
  week.forEach(r => String(r[7]).split(',').map(x => x.trim()).filter(Boolean).forEach(x => { counts[x] = (counts[x] || 0) + 1; }));
  const weak = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1)).slice(0, 3).map(x => ({ label: x, count: counts[x] }));

  const base = {
    code: cls.code, coachName: cls.coachName, dateLabel: dayLabel_(now), levels: levels, attachments: rows.length > 0,
    stats: { students: rows.length, active: new Set(week.map(r => String(r[9]))).size, checks: week.length, passedAll: passedAll },
    weakSkills: weak, tip: weak.length ? 'Worth five minutes at rehearsal: ' + weak[0].label + '.' : '',
    dashboardUrl: coachLinks_(cls).dashboard, stopUrl: stopUrl_(cls),
  };
  const make = k => EK.report(Object.assign({}, base, { students: students.slice(0, k), more: students.length - k }));
  let m = make(students.length);
  if (utf8Len_(m.html) > CONFIG.REPORT_MAX_HTML_BYTES) {
    let lo = 0, hi = students.length - 1; // largest k that fits
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (utf8Len_(make(mid).html) <= CONFIG.REPORT_MAX_HTML_BYTES) lo = mid; else hi = mid - 1; }
    m = make(lo);
  }
  return Object.assign(m, { rows: rows.length });
}

/** A Date from a sheet cell (also across script contexts, where instanceof fails). */
const isDate_ = x => Object.prototype.toString.call(x) === '[object Date]' && !isNaN(x.getTime());

/** UTF-8 size of a string (what Gmail counts toward clipping). */
function utf8Len_(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2; else if (c >= 0xD800 && c < 0xDC00) { n += 4; i++; } else n += 3;
  }
  return n;
}

/* ============================== Branded report files ============================== */

const BRAND = { INK: '#14141F', BLUE: '#6EC8FF', PURPLE: '#C77DFF', GREEN: '#2E9E5B', RED: '#D93636', MUTED: '#6B6B7B', LINE: '#E3E3EA' };

/** One-page-per-class printable PDF: header, class stats, student table, weak-skill notes. */
function buildReportPdf_(cls, ss) {
  const tz = Session.getScriptTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'MMMM d, yyyy');
  const sum = ss.getSheetByName(COACH.SUMMARY).getDataRange().getDisplayValues();
  const head = sum[0], rows = sum.slice(1);
  const week = recentChecks_(ss, 7);
  const started = rows.filter(r => r[head.length - 1] !== 'Not started').length;
  const allPassed = rows.filter(r => r[1] !== 'None yet' && r[1].split(',').length >= CONFIG.ACTIVE_LEVELS).length;

  const stat = (n, label) => '<td style="padding:10px 14px;border:1px solid ' + BRAND.LINE + ';text-align:center">' +
    '<div style="font-size:22px;font-weight:bold;color:' + BRAND.INK + '">' + n + '</div>' +
    '<div style="font-size:10px;color:' + BRAND.MUTED + ';text-transform:uppercase;letter-spacing:1px">' + label + '</div></td>';

  const cell = (c, j) => {
    let color = BRAND.INK;
    if (c === 'Not started' || c === '–' || c === 'None yet') color = BRAND.MUTED;
    if (j >= 2 && j < 2 + CONFIG.ACTIVE_LEVELS && /^(\d+) of (\d+)$/.test(c)) {
      const m = c.match(/^(\d+) of (\d+)$/);
      color = Number(m[1]) >= passFor_(j - 1, Number(m[2])) ? BRAND.GREEN : BRAND.RED;
    }
    return '<td style="padding:6px 8px;border-bottom:1px solid ' + BRAND.LINE + ';color:' + color + ';font-size:11px">' + esc_(c) + '</td>';
  };

  const html =
    '<html><body style="font-family:Arial,Helvetica,sans-serif;color:' + BRAND.INK + ';margin:0">' +
    '<table width="100%" cellspacing="0" cellpadding="0"><tr>' +
    '<td style="background:' + BRAND.INK + ';padding:18px 22px">' +
    '<div style="color:#fff;font-size:20px;font-weight:bold;letter-spacing:3px">MPR STUDIOS</div>' +
    '<div style="color:' + BRAND.BLUE + ';font-size:12px;letter-spacing:1px">LESSONS · PROGRESS REPORT</div></td>' +
    '<td style="background:' + BRAND.INK + ';padding:18px 22px;text-align:right;color:#fff;font-size:12px">' +
    esc_(cls.code) + '<br><span style="color:#bbb">' + today + '</span></td></tr>' +
    '<tr><td style="height:5px;background:' + BRAND.BLUE + '"></td><td style="height:5px;background:' + BRAND.PURPLE + '"></td></tr></table>' +
    '<div style="padding:18px 22px">' +
    '<div style="font-size:16px;font-weight:bold">Field Reading &amp; Step Size</div>' +
    '<div style="font-size:12px;color:' + BRAND.MUTED + ';margin-bottom:14px">Coach: ' + esc_(cls.coachName) + '</div>' +
    '<table cellspacing="0" style="border-collapse:collapse;margin-bottom:18px"><tr>' +
    stat(rows.length, 'Students') + stat(started, 'Started') + stat(week.length, 'Checks this week') +
    stat(allPassed, 'Passed all ' + CONFIG.ACTIVE_LEVELS + ' levels') + '</tr></table>' +
    '<table width="100%" cellspacing="0" style="border-collapse:collapse">' +
    '<tr>' + head.map(h => '<th style="text-align:left;padding:6px 8px;border-bottom:2px solid ' + BRAND.INK +
      ';font-size:10px;text-transform:uppercase;letter-spacing:.5px">' + esc_(h) + '</th>').join('') + '</tr>' +
    rows.map(r => '<tr>' + r.map(cell).join('') + '</tr>').join('') + '</table>' +
    '<p style="font-size:10px;color:' + BRAND.MUTED + ';margin-top:14px">' +
    '<span style="color:' + BRAND.GREEN + '">Green</span> = passing score, <span style="color:' + BRAND.RED + '">red</span> = ' +
    'not yet passing. "Weakest skills" counts misses over each student\'s last ' + CONFIG.RECENT_ATTEMPTS_FOR_WEAK_SKILLS +
    ' checks, so it shows what to rehearse next.</p>' +
    '<p style="font-size:10px;color:' + BRAND.MUTED + '">Lesson: ' + CONFIG.LESSON_URL + ' · Questions: reply to the weekly email.</p>' +
    '</div></body></html>';

  return Utilities.newBlob(html, 'text/html', 'report.html').getAs('application/pdf')
    .setName(cls.code + ' Progress Report ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd') + '.pdf');
}

/** Every practice check for the class, for coaches who want to sort/filter in Excel. */
function buildReportCsv_(cls, ss) {
  const vals = ss.getSheetByName(COACH.RESULTS).getDataRange().getDisplayValues()
    .map(r => r.slice(0, COACH.RESULTS_HEADERS.length - 1)); // drop hidden Student ID
  const csv = vals.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
  return Utilities.newBlob('﻿' + csv, 'text/csv',
    cls.code + ' Practice Checks ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd') + '.csv');
}

function recentChecks_(ss, days) {
  const sh = ss.getSheetByName(COACH.RESULTS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const since = Date.now() - days * 86400000;
  return sh.getRange(2, 1, n, 1).getValues().filter(v => v[0] instanceof Date && v[0].getTime() >= since);
}

/** Pass mark per level, matching the lesson (Levels 2–3: 8 of 10; others: 6 of 8). Scales if totals differ. */
function passFor_(level, total) {
  const base = (level === 2 || level === 3) ? 0.8 : 0.75;
  return Math.ceil(total * base);
}

/** Menu: save a sample PDF for one class into the coach folder so you can check the design. */
function previewReport() {
  const ui = SpreadsheetApp.getUi();
  const code = ask_(ui, 'Preview report', 'Class code:');
  if (code === null) return;
  const cls = findClass_(normCode_(code));
  if (!cls) return ui.alert('No class ' + normCode_(code) + '.');
  const ss = SpreadsheetApp.openById(cls.sheetId);
  rebuildSummary_(cls, ss);
  const file = coachFolder_().createFile(buildReportPdf_(cls, ss));
  ui.alert('Preview saved:\n' + file.getUrl());
}

/** Sends an EmailKit message ({ subject, html, text }): HTML plus its plain-text version. */
function sendKit_(to, m, attachments) {
  const opts = { to: to, subject: m.subject, body: m.text, htmlBody: m.html, name: CONFIG.SENDER_NAME, replyTo: CONFIG.ADMIN_EMAIL };
  if (attachments && attachments.length) opts.attachments = attachments;
  MailApp.sendEmail(opts);
}

/** Plain HTML email (admin alerts, the older sign-up confirmation, coach-link emails). */
function mail_(to, subject, html, attachments) {
  const opts = { to: to, subject: subject, htmlBody: html, name: CONFIG.SENDER_NAME, replyTo: CONFIG.ADMIN_EMAIL };
  if (attachments && attachments.length) opts.attachments = attachments;
  MailApp.sendEmail(opts);
}

/* ============================== Delete class ============================== */

/**
 * Menu: removes a class everywhere in one step, and records it on the "Deleted classes" tab.
 *  - Coach sheet + its report PDFs -> Drive Trash (restorable for 30 days)
 *  - Rows removed from Classes, Requests, Results; Students tab refreshed
 */
function deleteClass() {
  const ui = SpreadsheetApp.getUi();
  const raw = ask_(ui, 'Delete class', 'Class code to delete:');
  if (raw === null) return;
  const code = normCode_(raw);
  const cls = findClass_(code);
  const reqCount = countRows_(hub_().getSheetByName(TABS.REQUESTS), REQ.CODE, code);
  if (!cls && !reqCount) return ui.alert('Nothing found for ' + code + '.');

  const results = countRows_(hub_().getSheetByName(TABS.RESULTS), 5, code);
  const students = getStudents_().filter(s => s.classCode === code).length;
  const check = ask_(ui, 'Delete ' + code + '?',
    (cls ? 'Coach: ' + cls.coachName + ' (' + cls.coachEmail + ')\n' : 'Not approved yet (request only).\n') +
    'This removes ' + students + ' student(s), ' + results + ' result(s), ' + reqCount + ' request row(s)' +
    (cls ? ', and moves the coach sheet to Drive Trash (restorable for 30 days)' : '') + '.\n\n' +
    'Type ' + code + ' to confirm:');
  if (check === null || normCode_(check) !== code) return ui.alert('Not deleted.');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let trashed = '', note = '';
  try {
    if (cls && cls.sheetId) {
      try {
        const file = DriveApp.getFileById(cls.sheetId);
        trashed = file.getUrl();
        file.setTrashed(true);
      } catch (e) { note = 'Coach sheet not found: ' + e.message; }
      const pdfs = coachFolder_().getFiles();
      let n = 0;
      while (pdfs.hasNext()) {
        const f = pdfs.next();
        if (f.getName().indexOf(code + ' Progress Report') === 0) { f.setTrashed(true); n++; }
      }
      if (n) note += (note ? ' ' : '') + n + ' report PDF(s) trashed.';
    }
    deleteRowsWhere_(hub_().getSheetByName(TABS.RESULTS), 5, code);
    deleteRowsWhere_(hub_().getSheetByName(TABS.REQUESTS), REQ.CODE, code);
    deleteRowsWhere_(hub_().getSheetByName(TABS.CLASSES), 1, code);

    const del = ensureSheet_(hub_(), TABS.DELETED, HUB_HEADERS[TABS.DELETED]);
    del.appendRow([new Date(), code, cls ? cls.coachName : '', cls ? cls.coachEmail : '', cls ? cls.access : 'Request only',
      cls ? cls.created : '', students, results, reqCount, trashed, note]);
    log_('class_deleted', code + ' (' + students + ' students, ' + results + ' results)');
  } finally { lock.releaseLock(); }

  syncRosters(); // rebuilds the Students tab without this class
  ui.alert(code + ' deleted. A record is on the "Deleted classes" tab.' +
    (trashed ? '\n\nTo undo within 30 days: restore the sheet from Drive Trash and re-add the Classes row.' : ''));
}

function countRows_(sh, col, code) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  return sh.getRange(2, col, n, 1).getValues().filter(v => normCode_(v[0]) === code).length;
}

/** Deletes every data row whose column `col` matches `code`, bottom-up, in contiguous blocks. */
function deleteRowsWhere_(sh, col, code) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  const vals = sh.getRange(2, col, n, 1).getValues();
  const rows = [];
  vals.forEach((v, i) => { if (normCode_(v[0]) === code) rows.push(i + 2); });
  if (!rows.length) return 0;
  if (sh.getMaxRows() - rows.length <= sh.getFrozenRows()) sh.insertRowsAfter(sh.getMaxRows(), 1); // can't delete every row
  let end = rows.length - 1;
  while (end >= 0) {
    let start = end;
    while (start > 0 && rows[start - 1] === rows[start] - 1) start--;
    sh.deleteRows(rows[start], end - start + 1);
    end = start - 1;
  }
  return rows.length;
}

/* ============================== Coach links & dashboard ============================== */

/** Each class has a secret coach key. It unlocks the private dashboard and a full-access lesson preview. */
function newCoachKey_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40);
}

function coachLinks_(cls) {
  const c = encodeURIComponent(cls.code), k = encodeURIComponent(cls.key || '');
  return {
    dashboard: CONFIG.DASHBOARD_URL + '#class=' + c + '&key=' + k,
    preview: CONFIG.LESSON_URL + '#coachclass=' + c + '&coachkey=' + k,
  };
}

function coachLinksHtml_(cls) {
  const l = coachLinks_(cls);
  return '<p><b>Your coach links</b> (private — don\'t share with students):</p><ul>' +
    '<li><a href="' + l.dashboard + '">Your class dashboard</a>: see every student\'s progress from any device, no Google account needed.</li>' +
    '<li><a href="' + l.preview + '">Coach preview of the lesson</a>: all levels unlocked so you can try it yourself. Nothing you do there is recorded.</li>' +
    '</ul><p>Demo (no class needed): <a href="' + CONFIG.DEMO_URL + '">' + CONFIG.DEMO_URL + '</a></p>';
}

/** "Start here" tab at the front of the coach sheet with the coach's links. */
function writeStartHere_(cls) {
  if (!cls || !cls.sheetId) return;
  const ss = SpreadsheetApp.openById(cls.sheetId);
  let sh = ss.getSheetByName('Start here');
  if (!sh) { sh = ss.insertSheet('Start here', 0); lockProtection_(sh.protect().setDescription('Written by MPR Studios')); }
  const l = coachLinks_(cls);
  sh.clear();
  const rows = [
    ['MPR Studios Lessons — ' + cls.code, ''],
    ['', ''],
    ['Your dashboard', l.dashboard],
    ['Coach preview of the lesson', l.preview],
    ['Demo (no class needed)', CONFIG.DEMO_URL],
    ['', ''],
    ['How it works', '1. Add students on your dashboard (or type names on the Roster tab).  ' +
      '2. Join links appear right away on the dashboard (within ~5 minutes for names typed here).  ' +
      '3. Send each student their own join link.  4. Results fill the Summary and Results tabs automatically.'],
    ['Keep private', 'The dashboard and preview links are for coaches only. Students should only get their own join link.'],
  ];
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange('A1').setFontSize(14).setFontWeight('bold');
  sh.getRange('A3:A8').setFontWeight('bold');
  sh.setColumnWidth(1, 220).setColumnWidth(2, 640);
  sh.getRange('B7:B8').setWrap(true);
}

/** Menu: gives every class a coach key and a "Start here" tab (safe to re-run; keeps existing keys). */
function setupCoachLinks() {
  const ui = SpreadsheetApp.getUi();
  const cs = hub_().getSheetByName(TABS.CLASSES);
  writeHeaders_(cs, HUB_HEADERS.Classes);
  const n = cs.getLastRow() - 1;
  let made = 0;
  if (n > 0) {
    const vals = cs.getRange(2, 1, n, 9).getValues();
    vals.forEach((v, i) => { if (String(v[0]).trim() && !String(v[8]).trim()) { cs.getRange(i + 2, 9).setValue(newCoachKey_()); made++; } });
  }
  getClasses_().filter(c => c.sheetId).forEach(c => { try { writeStartHere_(c); } catch (e) { log_('start_here_error', c.code + ': ' + e); } });
  const send = ui.alert('Coach links', made + ' new coach key(s) created and "Start here" tabs updated.\n\n' +
    'Email every active coach their dashboard + preview links now?', ui.ButtonSet.YES_NO);
  if (send === ui.Button.YES) {
    let sent = 0;
    getClasses_().filter(c => c.active && c.key).forEach(c => { sendCoachLinks_(c, false); sent++; });
    ui.alert(sent + ' email(s) sent.');
  }
}

/** Menu: new coach key for one class (old links stop working) and email the coach the new links. */
function resetCoachLink() {
  const ui = SpreadsheetApp.getUi();
  const raw = ask_(ui, 'Reset coach link', 'Class code:');
  if (raw === null) return;
  const code = normCode_(raw);
  const cs = hub_().getSheetByName(TABS.CLASSES);
  const n = cs.getLastRow() - 1;
  const vals = n > 0 ? cs.getRange(2, 1, n, 1).getValues() : [];
  const idx = vals.findIndex(v => normCode_(v[0]) === code);
  if (idx < 0) return ui.alert('No class ' + code + '.');
  cs.getRange(idx + 2, 9).setValue(newCoachKey_());
  const cls = findClass_(code);
  writeStartHere_(cls);
  sendCoachLinks_(cls, true);
  log_('coach_key_reset', code);
  ui.alert('New coach links for ' + code + ' were emailed to ' + cls.coachEmail + '. The old links no longer work.');
}

function sendCoachLinks_(cls, isReset) {
  mail_(cls.coachEmail, (isReset ? 'Your new coach links' : 'Your coach dashboard') + ' (' + cls.code + ')',
    '<p>Hi ' + esc_(String(cls.coachName).split(' ')[0] || 'Coach') + ',</p>' +
    (isReset ? '<p>Your coach links were reset, so your old ones no longer work. Here are the new ones.</p>' :
      '<p>You now have a private dashboard for <b>' + esc_(cls.code) + '</b> that works on any device.</p>') +
    coachLinksHtml_(cls) + '<p>— MPR Studios</p>');
}

/** Class + coach key check shared by coachcheck, dashboard and roster adds. bucket/limit pick the rate-limit counter. */
function coachAuth_(p, bucket, limit) {
  const code = normCode_(p.class);
  const key = String(p.key || '').trim();
  if (!/^[A-Z0-9-]{3,20}$/.test(code) || !/^[a-f0-9]{40}$/.test(key)) return null;
  const cache = CacheService.getScriptCache(), ck = (bucket || 'd:') + code;
  const tries = Number(cache.get(ck) || 0) + 1;
  cache.put(ck, String(tries), 600);
  if (tries > (limit || CONFIG.DASHBOARD_LIMIT_PER_CLASS_PER_10_MIN)) return 'limited';
  const cls = findClass_(code);
  if (!cls || !cls.active || !cls.key || cls.key !== key) { log_('coach_auth_failed', code); return null; }
  return cls;
}

function coachCheck_(p) {
  const cls = coachAuth_(p);
  if (cls === 'limited') return { ok: false, error: 'try_later' };
  return cls ? { ok: true, classCode: cls.code, field: cls.field } : { ok: false, error: 'not_found' };
}

/** Everything the coach dashboard shows, read from the coach sheet. */
function dashboard_(p) {
  const cls = coachAuth_(p);
  if (cls === 'limited') return { ok: false, error: 'try_later' };
  if (!cls) return { ok: false, error: 'not_found' };
  const ss = SpreadsheetApp.openById(cls.sheetId);
  const tz = Session.getScriptTimeZone();
  const ids = rebuildSummary_(cls, ss); // so students with no results yet still appear; ids line up with Summary rows
  const sum = ss.getSheetByName(COACH.SUMMARY).getDataRange().getDisplayValues();
  const roster = readRoster_(ss.getSheetByName(COACH.ROSTER)).filter(r => r.name)
    .map(r => ({ id: r.id, name: r.name, code: r.code, link: r.link, active: r.active }));
  const rs = ss.getSheetByName(COACH.RESULTS);
  const n = rs.getLastRow() - 1;
  const recent = n > 0 ? rs.getRange(Math.max(2, rs.getLastRow() - 99), 1, Math.min(n, 100), COACH.RESULTS_HEADERS.length).getValues()
    .reverse().map(r => ({
      when: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), student: r[1], level: r[2], score: r[3], total: r[4],
      passed: r[5] === 'Yes', attempt: r[6], missed: String(r[7] || ''), field: r[8], studentId: String(r[9] || ''),
    })) : [];
  const levels = [];
  for (let L = 1; L <= CONFIG.ACTIVE_LEVELS; L++) levels.push({ n: L, passMark: passFor_(L, (L === 2 || L === 3) ? 10 : 8) });
  return {
    ok: true, classCode: cls.code, coachName: cls.coachName, access: cls.access, field: cls.field, lessonUrl: CONFIG.LESSON_URL,
    sheetUrl: cls.access === ACCESS.GOOGLE ? cls.url : '', levels: levels,
    reports: cls.access === ACCESS.EMAIL ? reportsInfo_(cls, new Date()) : null,
    summary: { header: sum[0] || [], rows: sum.slice(1, ids.length + 1), ids: ids }, roster: roster, recent: recent,
    generated: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ssXXX"),
  };
}

/* ============================== Rosters ============================== */

function syncRostersNow() {
  const st = syncAll_();
  SpreadsheetApp.getUi().alert(st.busy ? 'The hub is busy. Try again in a minute.' :
    'Rosters synced. ' + st.added + ' new join code(s) assigned.' + (st.renamedTotal ? ' ' + shortenedText_(st) : ''));
}

/** Menu, one-time: shortens full last names on every roster now (the 5-minute sync does the same from then on). */
function shortenAllRosters() {
  const st = syncAll_();
  SpreadsheetApp.getUi().alert(st.busy ? 'The hub is busy. Try again in a minute.' :
    st.renamedTotal ? shortenedText_(st) + '\nDetails are on the Log tab.' : 'No full last names found. Every roster already uses first name + last initial.');
}

/** "5 name(s) in 2 class(es): MPR-TEST 3, GVHS-VIS 2" (counts and class codes only, never names). */
function shortenedText_(st) {
  const codes = Object.keys(st.renamed);
  return st.renamedTotal + ' name(s) shortened in ' + codes.length + ' class(es): ' + codes.map(c => c + ' ' + st.renamed[c]).join(', ') + '.';
}

/** Logs names_shortened when any were (byClass: { classCode: count }). */
function logShortened_(byClass) {
  const codes = Object.keys(byClass).filter(c => byClass[c] > 0);
  if (!codes.length) return;
  const total = codes.reduce((n, c) => n + byClass[c], 0);
  log_('names_shortened', total + ' name(s) in ' + codes.length + ' class(es): ' + codes.map(c => c + ' ' + byClass[c]).join(', '));
}

/** Runs every 5 minutes. Assigns IDs/codes to new roster names, shortens full last names, refreshes the hub Students tab. */
function syncRosters() {
  return syncAll_().added;
}

/** syncRosters with details: { added, renamed: { classCode: count }, renamedTotal, busy }. */
function syncAll_() {
  const stats = { added: 0, renamed: {}, renamedTotal: 0, busy: false };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { stats.busy = true; return stats; }
  try {
    const all = [];
    getClasses_().filter(c => c.active && c.sheetId).forEach(cls => {
      let ss;
      try { ss = SpreadsheetApp.openById(cls.sheetId); } catch (e) { log_('sync_error', cls.code + ': ' + e); return; }
      const res = syncClassRoster_(cls, ss);
      stats.added += res.added;
      if (res.renamed) { stats.renamed[cls.code] = res.renamed; stats.renamedTotal += res.renamed; }
      res.students.forEach(s => all.push(s));
    });
    const st = hub_().getSheetByName(TABS.STUDENTS);
    if (st.getLastRow() > 1) st.getRange(2, 1, st.getLastRow() - 1, HUB_HEADERS.Students.length).clearContent();
    if (all.length) st.getRange(2, 1, all.length, HUB_HEADERS.Students.length).setValues(all);
    CacheService.getScriptCache().remove('students');
    logShortened_(stats.renamed);
  } finally { lock.releaseLock(); }
  return stats;
}

/**
 * One class: shortens full last names (first name + last initial; collisions get a prefix or a number), gives new
 * roster names an ID + join code, refreshes links, rewrites renamed students' names on both Results tabs, and
 * rebuilds the Summary if anything changed. Caller holds the script lock.
 * Returns { added, renamed, rows (named roster rows), students (rows for the hub Students tab) }.
 */
function syncClassRoster_(cls, ss) {
  const sh = ss.getSheetByName(COACH.ROSTER);
  const rows = readRoster_(sh);
  const named = rows.filter(r => r.name);
  const fix = named.filter(r => shortenName_(r.name) !== r.name);
  const renamedIds = {};
  if (fix.length) {
    const keep = named.filter(r => fix.indexOf(r) < 0).map(r => r.name);
    const out = resolveNames_(fix.map(r => r.name), keep, true);
    fix.forEach((r, i) => {
      r.name = out[i].name;
      sh.getRange(r.row, 1).setValue(sheetText_(r.name));
      if (r.id) renamedIds[r.id] = r.name;
    });
  }
  const taken = new Set(rows.map(r => r.code).filter(Boolean));
  const students = [];
  let changed = fix.length > 0, added = 0;
  rows.forEach(r => {
    if (!r.name) return;
    if (!r.id) {
      r.id = 'S' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
      r.code = newCode_(taken); taken.add(r.code);
      r.active = true; r.dirty = true; added++;
    }
    const link = CONFIG.LESSON_URL + '?class=' + encodeURIComponent(cls.code) + '&code=' + r.code;
    if (r.link !== link) { r.link = link; r.dirty = true; }
    if (r.dirty) {
      changed = true;
      sh.getRange(r.row, 2, 1, 4).setValues([[r.code, r.link, r.active, r.id]]);
      sh.getRange(r.row, 4).insertCheckboxes();
    }
    students.push([r.id, cls.code, sheetText_(r.name), r.code, r.active, new Date()]);
  });
  if (Object.keys(renamedIds).length) {
    try { renameInResults_(ss, renamedIds); } catch (e) { log_('rename_error', cls.code + ': ' + e); }
  }
  if (changed) { try { rebuildSummary_(cls, ss); } catch (e) { log_('summary_error', cls.code + ': ' + e); } }
  return { added: added, renamed: fix.length, rows: rows.filter(r => r.name), students: students };
}

/** Rewrites the Student / Name column on the coach and hub Results tabs for renamed students (names: { studentId: name }). */
function renameInResults_(ss, names) {
  const fix = (sh, idCol, nameCol) => {
    const n = sh ? sh.getLastRow() - 1 : 0;
    if (n < 1) return;
    const ids = sh.getRange(2, idCol, n, 1).getValues();
    const col = sh.getRange(2, nameCol, n, 1);
    const vals = col.getValues();
    let hit = false;
    ids.forEach((v, i) => { const nn = names[String(v[0]).trim()]; if (nn !== undefined && vals[i][0] !== nn) { vals[i][0] = nn; hit = true; } });
    if (hit) col.setValues(vals.map(v => [sheetText_(v[0])]));
  };
  fix(ss.getSheetByName(COACH.RESULTS), COACH.RESULTS_HEADERS.length, 2);
  fix(hub_().getSheetByName(TABS.RESULTS), 6, 7);
}

/** Swaps one class's rows on the hub Students tab (other classes' rows are kept as they are). Caller holds the lock. */
function replaceClassStudents_(classCode, rows) {
  const st = hub_().getSheetByName(TABS.STUDENTS);
  const w = HUB_HEADERS.Students.length;
  const n = st.getLastRow() - 1;
  const keep = n > 0 ? st.getRange(2, 1, n, w).getValues()
    .filter(v => String(v[0]).trim() && normCode_(v[1]) !== classCode)
    .map(v => { v[2] = sheetText_(v[2]); return v; }) : [];
  const out = keep.concat(rows);
  if (n > 0) st.getRange(2, 1, n, w).clearContent();
  if (out.length) st.getRange(2, 1, out.length, w).setValues(out);
  CacheService.getScriptCache().remove('students');
}

/* ---- Student names: keep these rules in sync with docs/coach/dashboard/index.html (search "roster-names") ---- */

const NAME_SUFFIX_RE_ = /^(jr|sr|ii|iii|iv)\.?$/i;
const NAME_PARTICLES_ = ['de', 'del', 'la', 'le', 'da', 'di', 'do', 'dos', 'das', 'du', 'van', 'von', 'der', 'den', 'ter', 'ten', 'bin', 'binti', 'al', 'el'];

/** Trim, NFC-normalize, turn control/invisible characters into spaces, collapse runs of spaces. */
function cleanName_(s) {
  return String(s == null ? '' : s).normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** '' if the (cleaned) name is fine, otherwise a reason: formula | email | url | number | start | chars | hyphen | length. */
function nameProblem_(n) {
  if (/^[=+\-@]/.test(n)) return 'formula';
  if (n.indexOf('@') >= 0) return 'email';
  if (/:\/\/|www\.|\.(com|net|org|edu|gov|io|co|us|me|app|ly|info|biz|xyz)\b/i.test(n)) return 'url';
  if (/\d{4,}/.test(n)) return 'number';
  if (!/^\p{L}/u.test(n)) return 'start';
  if (!/^[\p{L}\p{M}0-9 .'\u2019-]+$/u.test(n)) return 'chars';
  if (/(^|[^\p{L}\p{M}])-|-([^\p{L}\p{M}]|$)/u.test(n)) return 'hyphen';
  if (n.length < 1 || n.length > 60) return 'length';
  return '';
}

/** Like nameProblem_, but a long full name is fine if its shortened form fits in 60 characters. */
function checkName_(n) {
  const p = nameProblem_(n);
  return p === 'length' && n.length > 60 && shortenName_(n).length <= 60 ? '' : p;
}

/** Duplicate key: case-insensitive, extra spaces collapsed. */
function nameKey_(n) { return cleanName_(n).toLowerCase(); }

/** { first: [words], last: 'word' or '', num: '2' or '' }: trailing number set aside, suffixes and particles dropped. */
function splitName_(n) {
  const w = cleanName_(n).split(' ').filter(Boolean);
  let num = '';
  if (w.length > 1 && /^\d{1,2}$/.test(w[w.length - 1])) num = w.pop();
  while (w.length > 2 && NAME_SUFFIX_RE_.test(w[w.length - 1])) w.pop();
  if (w.length < 2) return { first: w, last: '', num: num };
  const last = w.pop();
  while (w.length > 1 && NAME_PARTICLES_.indexOf(w[w.length - 1]) >= 0) w.pop();
  return { first: w, last: last, num: num };
}

/** The letters of a word, lowercase ("O'Neil" -> "oneil"). */
function lastLetters_(word) { return (String(word).match(/\p{L}\p{M}*/gu) || []).join('').toLowerCase(); }

/** Already an initial or a short prefix: one letter ("S", "S.") or up to 3 letters ending in a period ("Sm.", "O'N."). */
function isShortLast_(word) {
  const letters = (String(word).match(/\p{L}/gu) || []).length;
  return letters === 1 || (/\.$/.test(word) && letters >= 1 && letters <= 3);
}

/** The word up to its k-th letter, first letter uppercased, plus "." ("smith", 2 -> "Sm."). */
function abbrevLast_(word, k) {
  let out = '', seen = 0;
  for (const ch of String(word)) {
    if (/\p{L}/u.test(ch)) { if (seen === k) break; seen++; }
    out += ch;
  }
  out = out.replace(/[^\p{L}\p{M}]+$/u, '').replace(/\p{L}/u, c => c.toUpperCase());
  return out + '.';
}

/** First name + last initial (or k-letter prefix): "Mary Kate Smith Jr." -> "Mary Kate S.", "Ana de la Cruz" -> "Ana C.". */
function shortenName_(n, k) {
  const p = splitName_(n);
  if (!p.last) return p.first.concat(p.num ? [p.num] : []).join(' ');
  const last = k ? abbrevLast_(p.last, k) : isShortLast_(p.last) ? abbrevLast_(p.last, 3) : abbrevLast_(p.last, 1);
  return p.first.concat([last], p.num ? [p.num] : []).join(' ');
}

/** Next free "Name 2", "Name 3"… (taken: Set of nameKey_ values). */
function numberedName_(name, taken) {
  const base = String(name).replace(/ \d{1,2}$/, '');
  for (let i = 2; i < 100; i++) { const c = base + ' ' + i; if (!taken.has(nameKey_(c))) return c; }
  return base;
}

/**
 * texts: cleaned, valid lines as typed (full or short names). rosterNames: names already on the roster.
 * One result per text: { name, ask, match, numbered, dup }.
 *  - Lines in the list are different students. Two full last names that shorten alike get the shortest
 *    distinguishing prefix, up to 3 letters ("Jordan Sm." / "Jordan St."); past that, a number ("Jordan S. 2").
 *  - A name that may be a student already on the roster (same short name, or a roster prefix that fits the
 *    typed last name) gets ask: true and match: that roster name. name is then the roster name to number if
 *    the coach says "different".
 *  - auto (roster sync, nobody to ask): those become numbered instead, and exact repeats are separate students.
 *  - Otherwise an exact repeat of an earlier line gets dup: true.
 */
function resolveNames_(texts, rosterNames, auto) {
  const info = s => {
    const p = splitName_(s);
    if (!p.last) return null;
    const stem = lastLetters_(p.last);
    return { group: p.first.join(' ').toLowerCase() + '|' + stem.charAt(0), stem: stem, full: !isShortLast_(p.last) };
  };
  const roster = rosterNames.map(n => ({ name: n, key: nameKey_(n), i: info(n) }));
  const seen = new Set();
  const out = texts.map(t => {
    const key = nameKey_(t);
    if (!auto && seen.has(key)) return { name: shortenName_(t), dup: true };
    seen.add(key);
    return { text: t, i: info(t), name: shortenName_(t) };
  });
  const live = out.filter(o => !o.dup);
  live.forEach(o => {
    const exact = roster.find(r => r.key === nameKey_(o.name));
    if (!o.i || !o.i.full) { if (exact) { o.ask = true; o.match = exact.name; } return; }
    const near = roster.filter(r => r.i && r.i.group === o.i.group);
    const hit = near.find(r => o.i.stem.indexOf(r.i.stem) === 0);
    if (hit) { o.ask = true; o.match = hit.name; o.name = hit.name; return; }
    const others = near.map(r => r.i.stem)
      .concat(live.filter(x => x !== o && x.i && x.i.group === o.i.group).map(x => x.i.stem));
    for (let k = 1; k <= 3; k++) {
      const pre = o.i.stem.slice(0, k);
      if (others.every(s => s.slice(0, k) !== pre)) { o.name = shortenName_(o.text, k); return; }
    }
  });
  const taken = new Set(roster.map(r => r.key));
  live.forEach(o => {
    if (o.ask && !auto) return;
    if (o.ask || taken.has(nameKey_(o.name))) { o.name = numberedName_(o.name, taken); o.numbered = true; o.ask = false; }
    taken.add(nameKey_(o.name));
  });
  return out.map(o => ({ name: o.name, ask: !!o.ask, match: o.match || '', numbered: !!o.numbered, dup: !!o.dup }));
}

/** Anything written to a sheet cell that could start a formula gets a leading apostrophe (stored as plain text). */
function sheetText_(s) {
  const t = String(s == null ? '' : s);
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}

/** POST type:'roster': op 'add' or 'delete'. */
function roster_(b) {
  if (b.op === 'add') return rosterAdd_(b);
  if (b.op === 'delete') return rosterDelete_(b);
  return { ok: false, error: 'unknown_op' };
}

/**
 * Dashboard "Add students": {class, key, names[]}. Each name is a string or { name, different: true }.
 * Every name is shortened again here (first name + last initial). An exact match with the roster is added only with
 * different: true, and then gets the next free number here ("Jordan S. 2"); without it, it comes back in conflicts.
 * An exact repeat within the list is skipped unless it says different (then it is numbered too).
 * Returns { ok, classCode, added:[{id, name, code, link}], skipped:[{name, reason:'duplicate'}], conflicts:[{name}], rosterSize }.
 * Any invalid name rejects the whole add (nothing is written), so the coach can fix the list and resend.
 */
function rosterAdd_(b) {
  const cls = coachAuth_(b, 'ra:', CONFIG.ROSTER_ADD_LIMIT_PER_CLASS_PER_10_MIN);
  if (cls === 'limited') return { ok: false, error: 'try_later' };
  if (!cls) return { ok: false, error: 'not_found' };
  if (!Array.isArray(b.names)) return { ok: false, error: 'invalid', problems: [] };
  if (b.names.length > 500) return { ok: false, error: 'too_many', max: CONFIG.ROSTER_ADD_MAX };

  const items = [], problems = [];
  b.names.forEach(x => {
    const obj = x && typeof x === 'object';
    const n = cleanName_(obj ? x.name : x);
    if (!n) return;
    const why = checkName_(n);
    if (why) { problems.push({ line: n.slice(0, 80), reason: why }); return; }
    items.push({ name: shortenName_(n), different: obj && x.different === true });
  });
  if (problems.length) return { ok: false, error: 'invalid', problems: problems.slice(0, 50) };
  if (items.length > CONFIG.ROSTER_ADD_MAX) return { ok: false, error: 'too_many', max: CONFIG.ROSTER_ADD_MAX, count: items.length };
  if (!items.length) return { ok: false, error: 'empty' };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    const ss = SpreadsheetApp.openById(cls.sheetId);
    const sh = ss.getSheetByName(COACH.ROSTER);
    const rows = readRoster_(sh);
    const existing = rows.filter(r => r.name);
    const onRoster = new Set(existing.map(r => nameKey_(r.name)));
    const taken = new Set(onRoster), batch = new Set();
    const fresh = [], skipped = [], conflicts = [];
    items.forEach(it => {
      const k = nameKey_(it.name);
      if (!batch.has(k) && !onRoster.has(k)) { fresh.push(it.name); batch.add(k); taken.add(k); return; }
      if (it.different) {
        const nn = numberedName_(it.name, taken);
        fresh.push(nn); batch.add(nameKey_(nn)); taken.add(nameKey_(nn));
        return;
      }
      if (batch.has(k)) skipped.push({ name: it.name, reason: 'duplicate' });
      else conflicts.push({ name: it.name });
    });
    if (existing.length + fresh.length > CONFIG.ROSTER_MAX) {
      return { ok: false, error: 'roster_full', max: CONFIG.ROSTER_MAX, current: existing.length,
               room: Math.max(0, CONFIG.ROSTER_MAX - existing.length) };
    }
    let added = [];
    if (fresh.length) {
      const start = nextRosterRow_(rows);
      const range = sh.getRange(start, 1, fresh.length, 1);
      range.setNumberFormat('@');
      range.setValues(fresh.map(n => [sheetText_(n)]));
      const res = syncClassRoster_(cls, ss);
      replaceClassStudents_(cls.code, res.students);
      if (res.renamed) logShortened_({ [cls.code]: res.renamed });
      added = res.rows.filter(r => r.row >= start && r.row < start + fresh.length)
        .map(r => ({ id: r.id, name: r.name, code: r.code, link: r.link }));
    }
    log_('roster_add', cls.code + ': ' + added.length + ' added, ' + skipped.length + ' skipped' +
      (conflicts.length ? ', ' + conflicts.length + ' to check' : ''));
    return { ok: true, classCode: cls.code, added: added, skipped: skipped, conflicts: conflicts, rosterSize: existing.length + added.length };
  } finally { lock.releaseLock(); }
}

/**
 * Dashboard "Delete": {class, key, studentId}. Removes the student's Roster row, hub Students row, and their rows on
 * the coach and hub Results tabs, then rebuilds the Summary. The student must be on THIS class's roster.
 * Returns { ok, classCode, removed: { students, results } }. Logs counts only.
 */
function rosterDelete_(b) {
  const cls = coachAuth_(b, 'rx:', CONFIG.ROSTER_DELETE_LIMIT_PER_CLASS_PER_10_MIN);
  if (cls === 'limited') return { ok: false, error: 'try_later' };
  if (!cls) return { ok: false, error: 'not_found' };
  const sid = String(b.studentId || '').trim();
  if (!/^S[a-f0-9]{12}$/.test(sid)) return { ok: false, error: 'invalid' };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    const ss = SpreadsheetApp.openById(cls.sheetId);
    const roster = ss.getSheetByName(COACH.ROSTER);
    if (!readRoster_(roster).some(r => r.id === sid)) return { ok: false, error: 'unknown_student' };
    const id = normCode_(sid); // deleteRowsWhere_ compares normCode_ on both sides; IDs are unique either way
    const students = deleteRowsWhere_(roster, 5, id);
    const coachResults = deleteRowsWhere_(ss.getSheetByName(COACH.RESULTS), COACH.RESULTS_HEADERS.length, id);
    const hubResults = deleteRowsWhere_(hub_().getSheetByName(TABS.RESULTS), 6, id);
    const res = syncClassRoster_(cls, ss);
    replaceClassStudents_(cls.code, res.students);
    rebuildSummary_(cls, ss);
    const results = Math.max(coachResults, hubResults);
    log_('roster_delete', cls.code + ': ' + students + ' student, ' + results + ' result' + (results === 1 ? '' : 's') +
      (coachResults !== hubResults ? ' (coach sheet ' + coachResults + ', hub ' + hubResults + ')' : ''));
    return { ok: true, classCode: cls.code, removed: { students: students, results: results } };
  } finally { lock.releaseLock(); }
}

function readRoster_(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 5).getValues().map((v, i) => ({
    row: i + 2, name: String(v[0]).trim(), code: String(v[1]).trim(), link: String(v[2]).trim(),
    active: v[3] === true, id: String(v[4]).trim(),
  }));
}

/**
 * Where new names go on a Roster tab: below the last row with a name, join code, link or student ID, so a new name never
 * lands beside an old student's code, link or ID. Active (column D) is ignored: an unchecked checkbox is not a student.
 * rows: readRoster_(sh).
 */
function nextRosterRow_(rows) {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].name || rows[i].code || rows[i].link || rows[i].id) return rows[i].row + 1;
  return 2;
}

function newCode_(taken) {
  const a = CONFIG.CODE_ALPHABET;
  for (;;) {
    let c = '';
    for (let i = 0; i < CONFIG.CODE_LENGTH; i++) c += a[Math.floor(Math.random() * a.length)];
    if (!taken.has(c)) return c;
  }
}

/* ============================== Web app ============================== */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'join') return json_(join_(p));
    if (p.action === 'progress') return json_(progress_(p));
    if (p.action === 'dashboard') return json_(dashboard_(p));
    if (p.action === 'coachcheck') return json_(coachCheck_(p));
    if (p.action === 'ping') return json_({ ok: true });
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    log_('error', 'doGet: ' + err);
    return json_({ ok: false, error: 'server_error' });
  }
}

/** Student joins once: class code + personal join code -> student ID + coach-entered name. */
function join_(p) {
  const classCode = normCode_(p.class);
  const code = String(p.code || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9-]{3,20}$/.test(classCode) || code.length !== CONFIG.CODE_LENGTH) return { ok: false, error: 'not_found' };

  const cache = CacheService.getScriptCache(), key = 'j:' + classCode;
  const tries = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(tries), 600);
  if (tries > CONFIG.JOIN_LIMIT_PER_CLASS_PER_10_MIN) { log_('join_limited', classCode); return { ok: false, error: 'try_later' }; }

  const cls = findClass_(classCode);
  if (!cls || !cls.active) return { ok: false, error: 'not_found' };
  const st = getStudents_().find(s => s.classCode === classCode && s.code === code && s.active);
  if (!st) { log_('join_failed', classCode + ' / ' + code); return { ok: false, error: 'not_found' }; }
  return { ok: true, studentId: st.id, name: st.name, classCode: classCode, field: cls.field };
}

/**
 * The student's saved progress, so any device shows the same unlocked levels.
 * GET ?action=progress&class=CODE&student=S… -> {ok, best:{level:score}, attempts:{level:n}, lastSent, field}
 * field: the class's field now, so a coach's change reaches students the next time the lesson asks.
 */
function progress_(p) {
  const classCode = normCode_(p.class);
  const sid = String(p.student || '').trim();
  if (!/^[A-Z0-9-]{3,20}$/.test(classCode) || !/^S[a-f0-9]{12}$/.test(sid)) return { ok: false, error: 'not_found' };
  const cls = findClass_(classCode);
  if (!cls || !cls.active) return { ok: false, error: 'not_found' };
  const st = getStudents_().find(s => s.id === sid && s.classCode === classCode);
  if (!st || !st.active) return { ok: false, error: 'unknown_student' };

  const rs = SpreadsheetApp.openById(cls.sheetId).getSheetByName(COACH.RESULTS);
  const n = rs.getLastRow() - 1;
  const best = {}, attempts = {};
  let last = null;
  if (n > 0) rs.getRange(2, 1, n, COACH.RESULTS_HEADERS.length).getValues().forEach(r => {
    if (String(r[9]).trim() !== sid) return;
    const L = Number(r[2]), score = Number(r[3]), att = Number(r[6]) || 0;
    if (!(L >= 1)) return;
    best[L] = Math.max(best[L] || 0, score);
    attempts[L] = Math.max(attempts[L] || 0, att);
    if (r[0] instanceof Date && (!last || r[0] > last)) last = r[0];
  });
  return { ok: true, best: best, attempts: attempts, lastSent: last ? last.toISOString() : null, field: cls.field };
}

/**
 * JSON body sent as Content-Type: text/plain. type = 'result' (lesson), 'signup' (pilot page), 'roster' or 'class' (dashboard).
 * A missing type is treated as a result (older lesson builds); any other type is refused and nothing from the body is logged.
 */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad_json' }); }
  try {
    const type = body && typeof body === 'object' ? body.type : undefined;
    if (type === 'signup') return json_(signup_(body));
    if (type === 'roster') return json_(roster_(body));
    if (type === 'class') return json_(class_(body));
    if (type === 'result' || type === undefined) return json_(recordResult_(body));
    return json_({ ok: false, error: 'unknown_type' });
  } catch (err) {
    log_('error', 'doPost: ' + err);
    return json_({ ok: false, error: 'server_error', retry: true });
  }
}

/** POST type:'class': op 'setField', 'setReports' (dashboard, coach key) or 'reports' (stop page, signed link). */
function class_(b) {
  if (b.op === 'setField') return setField_(b);
  if (b.op === 'setReports') return setReports_(b);
  if (b.op === 'reports') return reportsLink_(b);
  return { ok: false, error: 'unknown_op' };
}

/** Sheet row of a class on Classes, or -1. */
function classRow_(cs, code) {
  const n = cs.getLastRow() - 1;
  const i = (n > 0 ? cs.getRange(2, 1, n, 1).getValues() : []).findIndex(v => normCode_(v[0]) === code);
  return i < 0 ? -1 : i + 2;
}

/** Writes Classes column 11 for a class (needs MPR > Add Report schedule and Pilot columns). Caller holds the lock. */
function writeSchedule_(code, cell) {
  const cs = hub_().getSheetByName(TABS.CLASSES);
  if (String(cs.getRange(1, CLS_REPORTS).getValue()).trim() !== HUB_HEADERS.Classes[CLS_REPORTS - 1]) {
    log_('reports_schedule_error', code + ': no Report schedule column (run MPR > Add Report schedule and Pilot columns)');
    return 'not_ready';
  }
  const row = classRow_(cs, code);
  if (row < 0) return 'not_found';
  cs.getRange(row, CLS_REPORTS).setValue(cell);
  return '';
}

/**
 * Dashboard "Weekly reports": {class, key, schedule}. schedule: "off", or { off?: true, fall?, winter?, summer?: ["MM-DD", "MM-DD"] }
 * (real dates, both ends, not the same day, at least one season unless off). Every week can't be chosen any more; a blank
 * cell on an older class still means every week until the coach saves seasons.
 * Logs "reports_schedule CODE: fall 08-01–11-30". Returns { ok, classCode, reports } (see reportsInfo_).
 */
function setReports_(b) {
  const cls = coachAuth_(b, 'rs:', CONFIG.REPORT_SCHEDULE_LIMIT_PER_CLASS_PER_10_MIN);
  if (cls === 'limited') return { ok: false, error: 'try_later' };
  if (!cls) return { ok: false, error: 'not_found' };
  if (cls.access !== ACCESS.EMAIL) return { ok: false, error: 'invalid' };
  let cell;
  if (b.schedule === 'off') cell = 'off';
  else {
    const v = seasonsOf_(b.schedule, true);
    if (!v) return { ok: false, error: 'invalid' };
    cell = scheduleCell_(v.off, v.seasons);
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    const err = writeSchedule_(cls.code, cell);
    if (err) return { ok: false, error: err };
    const now = Object.assign({}, cls, { reports: cell });
    log_('reports_schedule', cls.code + ': ' + scheduleText_(readSchedule_(now)));
    return { ok: true, classCode: cls.code, reports: reportsInfo_(now, new Date()) };
  } finally { lock.releaseLock(); }
}

/* ---- the stop link in each weekly report: signed per class, never the coach key ---- */

/** The link secret (Script Properties). Made the first time a report needs a link; until then no link can be valid. */
function reportSecret_(create) {
  const pr = PropertiesService.getScriptProperties();
  let s = pr.getProperty('REPORTS_LINK_SECRET');
  if (!s && create) { s = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); pr.setProperty('REPORTS_LINK_SECRET', s); }
  return s || '';
}
function reportSig_(code, secret) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('reports:' + code, secret)).replace(/=+$/, '').slice(0, 32);
}
function stopUrl_(cls) {
  return CONFIG.STOP_URL + '#class=' + encodeURIComponent(cls.code) + '&sig=' + reportSig_(cls.code, reportSecret_(true));
}
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

/**
 * Stop page: {class, sig, on}. on:false turns weekly reports off (seasons are kept: {"off":true,…}); on:true turns them back
 * on (the kept seasons, or the class default after a bare "off"). Logs reports_off / reports_on CODE.
 * Returns { ok, classCode, on, next }.
 */
function reportsLink_(b) {
  const code = normCode_(b.class), sig = String(b.sig || '');
  if (!/^[A-Z0-9-]{3,20}$/.test(code) || !/^[A-Za-z0-9_-]{32}$/.test(sig)) return { ok: false, error: 'not_found' };
  if (typeof b.on !== 'boolean') return { ok: false, error: 'invalid' };
  // rl:* counts failed signatures only (so fake links can't block real coaches); rl:CODE counts valid ones
  const cache = CacheService.getScriptCache();
  const count = k => Number(cache.get(k) || 0);
  const bump = k => { const n = count(k) + 1; cache.put(k, String(n), 600); return n; };
  if (count('rl:*') >= CONFIG.REPORT_LINK_LIMIT_PER_10_MIN) return { ok: false, error: 'try_later' };
  const secret = reportSecret_(false);
  if (!secret || !sameText_(sig, reportSig_(code, secret))) { bump('rl:*'); log_('reports_link_failed', code); return { ok: false, error: 'not_found' }; }
  if (bump('rl:' + code) > CONFIG.REPORT_LINK_LIMIT_PER_CLASS_PER_10_MIN) return { ok: false, error: 'try_later' };
  const cls = findClass_(code);
  if (!cls || !cls.active || cls.access !== ACCESS.EMAIL) return { ok: false, error: 'not_found' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    const sched = readSchedule_(cls), raw = String(cls.reports || '').trim();
    const has = Object.keys(sched.seasons).length > 0;
    let cell = raw;
    if (!b.on && sched.mode !== 'off') cell = sched.mode === 'seasons' ? scheduleCell_(true, sched.seasons) : 'off';
    if (b.on && sched.mode === 'off') cell = has ? scheduleCell_(false, sched.seasons) : '';
    if (cell !== raw) {
      const err = writeSchedule_(code, cell);
      if (err) return { ok: false, error: err === 'not_found' ? 'not_found' : 'busy' };
      log_(b.on ? 'reports_on' : 'reports_off', code);
    }
    return { ok: true, classCode: code, on: b.on, next: nextReport_(readSchedule_(Object.assign({}, cls, { reports: cell })), new Date()) };
  } finally { lock.releaseLock(); }
}

/**
 * Dashboard "Field: Change": {class, key, field}. field must be a FIELDS code (hs, college). Students get it on their
 * next question once the lesson refreshes (load, join, or coming back to the tab). Logs "field_change CODE: hs -> college".
 * Returns { ok, classCode, field, changed }; saving the field the class already has changes and logs nothing.
 */
function setField_(b) {
  const cls = coachAuth_(b, 'cf:', CONFIG.FIELD_CHANGE_LIMIT_PER_CLASS_PER_10_MIN);
  if (cls === 'limited') return { ok: false, error: 'try_later' };
  if (!cls) return { ok: false, error: 'not_found' };
  if (!isField_(b.field)) return { ok: false, error: 'invalid' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    const cs = hub_().getSheetByName(TABS.CLASSES);
    const n = cs.getLastRow() - 1;
    const i = (n > 0 ? cs.getRange(2, 1, n, 1).getValues() : []).findIndex(v => normCode_(v[0]) === cls.code);
    if (i < 0) return { ok: false, error: 'not_found' };
    const was = normField_(cs.getRange(i + 2, CLS_FIELD).getValue());
    if (was === b.field) return { ok: true, classCode: cls.code, field: b.field, changed: false };
    cs.getRange(i + 2, CLS_FIELD).setValue(b.field);
    log_('field_change', cls.code + ': ' + was + ' -> ' + b.field);
    return { ok: true, classCode: cls.code, field: b.field, changed: true };
  } finally { lock.releaseLock(); }
}

function recordResult_(b) {
  const v = validate_(b);
  if (!v.ok) {
    // never log the body: it can hold names or, from a misrouted request, a coach key
    const code = normCode_(b && typeof b === 'object' ? b.classCode : '');
    log_('rejected', v.error + (/^[A-Z0-9-]{3,20}$/.test(code) ? ' ' + code : ''));
    return v;
  }
  const r = v.result;

  const cls = findClass_(r.classCode);
  if (!cls || !cls.active) return { ok: false, error: 'unknown_class' };
  const st = getStudents_().find(s => s.id === r.studentId && s.classCode === r.classCode);
  if (!st || !st.active) return { ok: false, error: 'unknown_student' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (isDuplicate_(r.resultId)) return { ok: true, duplicate: true };
    const now = new Date();
    const missed = r.missed.join(', ');
    hub_().getSheetByName(TABS.RESULTS).appendRow([now, r.resultId, CONFIG.SCHEMA_VERSION, r.lesson, r.classCode, st.id, sheetText_(st.name),
      r.level, r.score, r.total, r.passed ? 'Yes' : 'No', r.attempt, missed, r.field, r.clientTime, r.appVersion]);
    CacheService.getScriptCache().put('r:' + r.resultId, '1', 21600);

    const coach = SpreadsheetApp.openById(cls.sheetId);
    coach.getSheetByName(COACH.RESULTS).appendRow([now, sheetText_(st.name), r.level, r.score, r.total, r.passed ? 'Yes' : 'No',
      r.attempt, missed, FIELDS[r.field].short, st.id]);
    rebuildSummary_(cls, coach);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

function validate_(b) {
  const bad = e => ({ ok: false, error: e });
  if (!b || b.type !== 'result') return bad('invalid');
  const int = x => Number.isInteger(Number(x)) ? Number(x) : NaN;
  const r = {
    resultId: String(b.resultId || ''),
    lesson: String(b.lesson || CONFIG.LESSON_ID).slice(0, 40),
    classCode: normCode_(b.classCode),
    studentId: String(b.studentId || '').trim(),
    level: int(b.level), score: int(b.score), total: int(b.total), attempt: int(b.attempt || 1),
    passed: b.passed === true,
    missed: (Array.isArray(b.missed) ? b.missed : String(b.missed || '').split(','))
      .map(s => String(s).trim().replace(/[^\w &'()-]/g, '').slice(0, 40)).filter(Boolean).slice(0, 20),
    field: isField_(b.field) ? b.field : DEFAULT_FIELD, // the field this check was practiced on
    clientTime: String(b.clientTime || '').slice(0, 40),
    appVersion: String(b.appVersion || '').slice(0, 20),
  };
  if (!/^[A-Za-z0-9-]{8,64}$/.test(r.resultId)) return bad('invalid');
  if (!/^[A-Z0-9-]{3,20}$/.test(r.classCode) || !/^S[a-f0-9]{12}$/.test(r.studentId)) return bad('invalid');
  if (!(r.level >= 1 && r.level <= 6)) return bad('invalid');
  if (!(r.total >= 1 && r.total <= 20) || !(r.score >= 0 && r.score <= r.total)) return bad('invalid');
  if (!(r.attempt >= 1 && r.attempt <= 9999)) return bad('invalid');
  return { ok: true, result: r };
}

function isDuplicate_(resultId) {
  if (CacheService.getScriptCache().get('r:' + resultId)) return true;
  const sh = hub_().getSheetByName(TABS.RESULTS);
  const last = sh.getLastRow();
  if (last < 2) return false;
  const start = Math.max(2, last - 1999);
  return sh.getRange(start, 2, last - start + 1, 1).getValues().some(v => v[0] === resultId);
}

/* ============================== Summaries ============================== */

function rebuildAllSummaries() {
  getClasses_().filter(c => c.active && c.sheetId).forEach(c => rebuildSummary_(c, SpreadsheetApp.openById(c.sheetId)));
  SpreadsheetApp.getUi().alert('All summaries rebuilt.');
}

function rebuildSummary_(cls, coach) {
  const roster = readRoster_(coach.getSheetByName(COACH.ROSTER)).filter(r => r.id && r.name);
  const rs = coach.getSheetByName(COACH.RESULTS);
  const n = rs.getLastRow() - 1;
  const rows = n > 0 ? rs.getRange(2, 1, n, COACH.RESULTS_HEADERS.length).getValues() : [];
  const byStudent = {};
  rows.forEach(r => { (byStudent[r[9]] = byStudent[r[9]] || []).push(r); });

  const out = roster.map(st => {
    const list = (byStudent[st.id] || []).sort((a, b) => new Date(a[0]) - new Date(b[0]));
    const passed = [...new Set(list.filter(r => r[5] === 'Yes').map(r => Number(r[2])))].sort((a, b) => a - b);
    const best = [];
    for (let L = 1; L <= CONFIG.ACTIVE_LEVELS; L++) {
      const lv = list.filter(r => Number(r[2]) === L);
      if (!lv.length) { best.push('–'); continue; }
      const top = lv.reduce((m, r) => (r[3] / r[4] > m[3] / m[4] ? r : m));
      best.push(top[3] + ' of ' + top[4]);
    }
    const counts = {};
    list.slice(-CONFIG.RECENT_ATTEMPTS_FOR_WEAK_SKILLS).forEach(r =>
      String(r[7]).split(',').map(s => s.trim()).filter(Boolean).forEach(s => { counts[s] = (counts[s] || 0) + 1; }));
    const weak = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 2)
      .map(s => s + ' (' + counts[s] + ')').join(', ');
    return [sheetText_(st.name), passed.length ? passed.join(', ') : 'None yet', ...best, list.length,
      weak || (list.length ? 'No misses' : ''), list.length ? list[list.length - 1][0] : 'Not started'];
  });

  const sh = coach.getSheetByName(COACH.SUMMARY);
  const width = summaryHeaders_().length;
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, width).clearContent();
  if (out.length) sh.getRange(2, 1, out.length, width).setValues(out);
  return roster.map(st => st.id); // student ID for each Summary row, in order
}

/* ============================== Pilot launch announcement ============================== */

/** Active pilot classes with a coach email and key; MPR-TEST never gets it. */
function launchRecipients_() {
  return getClasses_().filter(c => c.active && c.pilot && String(c.coachEmail || '').trim() && c.key && c.code !== 'MPR-TEST');
}
/** The launch email for one class, with its first report date (if one falls in the pilot) from its own schedule. */
function launchEmail_(cls) {
  const next = nextReport_(readSchedule_(cls), new Date());
  return EK.pilotLaunch({ coachName: cls.coachName, dashboardUrl: coachLinks_(cls).dashboard,
    firstReport: next && next <= CONFIG.PILOT_END_DATE ? mondayLabel_(next) : '' });
}

/**
 * Menu: EK.pilotLaunch to every active pilot class's coach (one email per class, each with its own dashboard link), after
 * a confirm dialog with the count and class codes. Stops if there are none, if the daily mail quota is too low, or if a
 * send is already running. Warns if it was already sent, or if today isn't the launch date. Logs counts only.
 */
function sendPilotLaunch() {
  const ui = SpreadsheetApp.getUi(), pr = PropertiesService.getScriptProperties();
  const list = launchRecipients_();
  if (!list.length) return ui.alert('No active pilot classes (Pilot = Yes, with a coach email and coach key). Nothing sent.');
  const running = Number(pr.getProperty('PILOT_LAUNCH_RUNNING') || 0);
  if (running && Date.now() - running < 15 * 60 * 1000) return ui.alert('A launch send is already running (started ' + whenLabel_(new Date(running)) + '). Nothing sent.');
  const quota = MailApp.getRemainingDailyQuota();
  if (quota < list.length) return ui.alert('Only ' + quota + ' emails left in today\'s quota; this needs ' + list.length + '. Nothing sent. Try again tomorrow.');

  const notes = [];
  let before = null;
  try { before = JSON.parse(pr.getProperty('PILOT_LAUNCH_SENT') || 'null'); } catch (e) { before = null; }
  if (before && before.at) notes.push('Already sent ' + whenLabel_(new Date(before.at)) + ' to ' + before.sent + ' coach' + (before.sent === 1 ? '' : 'es') + '.');
  if (localParts_(new Date()).ymd !== CONFIG.PILOT_LAUNCH_DATE) notes.push('Today isn\'t January 4, 2027. The email says the pilot starts today.');
  const n = list.length, who = n + ' coach' + (n === 1 ? '' : 'es');
  const ok = ui.alert('Send pilot launch announcement', 'Send the pilot launch announcement to ' + who + '?\n\nClasses: ' +
    list.map(c => c.code).join(', ') + '\n\nEach coach gets their own dashboard link.' + (notes.length ? '\n\nNote: ' + notes.join('\nNote: ') : ''), ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;

  // claim the send (the script lock only while checking, so the hub keeps answering students)
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return ui.alert('The hub is busy. Nothing sent. Try again in a minute.');
  try {
    const again = Number(pr.getProperty('PILOT_LAUNCH_RUNNING') || 0);
    if (again && Date.now() - again < 15 * 60 * 1000) return ui.alert('A launch send is already running. Nothing sent.');
    pr.setProperty('PILOT_LAUNCH_RUNNING', String(Date.now()));
  } finally { lock.releaseLock(); }

  let sent = 0;
  const failed = [];
  try {
    list.forEach(c => { try { sendKit_(c.coachEmail, launchEmail_(c)); sent++; } catch (e) { failed.push(c.code); } });
  } finally { pr.deleteProperty('PILOT_LAUNCH_RUNNING'); }
  pr.setProperty('PILOT_LAUNCH_SENT', JSON.stringify({ at: new Date().toISOString(), sent: sent }));
  log_('pilot_launch', 'sent ' + sent + ' of ' + n + ', failed ' + failed.length);
  ui.alert('Sent ' + sent + ' of ' + n + '.' + (failed.length ? ' Failed: ' + failed.join(', ') + '. Try those again later.' : ' None failed.'));
}

/** Menu: one [TEST] launch email to the testing inbox, with the first recipient's real name and dashboard link. */
function sendPilotLaunchTest() {
  const ui = SpreadsheetApp.getUi();
  const list = launchRecipients_();
  if (!list.length) return ui.alert('No active pilot classes yet (Pilot = Yes, with a coach email and coach key). The test uses the first one\'s data. Nothing sent.');
  const m = launchEmail_(list[0]);
  sendKit_(CONFIG.TEST_INBOX, Object.assign({}, m, { subject: '[TEST] ' + m.subject }));
  log_('pilot_launch_test', 'sent 1');
  ui.alert('Sent a test to ' + CONFIG.TEST_INBOX + ' with ' + list[0].code + '\'s data (its dashboard link works).');
}

/* ============================== Test ============================== */

/** Sends a fake result for the first student on the MPR-TEST roster, through the real pipeline. */
function sendTestResult() {
  const ui = SpreadsheetApp.getUi();
  const st = getStudents_().find(s => s.classCode === 'MPR-TEST' && s.active);
  if (!st) return ui.alert('Add a name to the MPR-TEST Roster tab and run MPR > Sync rosters now first.');
  const res = recordResult_({
    type: 'result', resultId: 'test-' + Utilities.getUuid(), lesson: CONFIG.LESSON_ID,
    classCode: 'MPR-TEST', studentId: st.id, level: 2, score: 8, total: 10, passed: true, attempt: 1,
    missed: ['Crossing the 50', 'Counts needed'], field: 'college', clientTime: new Date().toISOString(), appVersion: 'test',
  });
  ui.alert('Result: ' + JSON.stringify(res) + '\n\nCheck the hub Results tab and the MPR-TEST coach sheet.');
}

/* ============================== Helpers ============================== */

function hub_() {
  const id = PropertiesService.getScriptProperties().getProperty('HUB_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function getClasses_() {
  const sh = hub_().getSheetByName(TABS.CLASSES);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const w = Math.min(HUB_HEADERS.Classes.length, sh.getMaxColumns()); // before the one-time migrations the tab may be narrower
  return sh.getRange(2, 1, n, w).getValues()
    .filter(v => String(v[0]).trim())
    .map(v => ({
      code: String(v[0]).trim().toUpperCase(), coachName: v[1], coachEmail: v[2], sheetId: String(v[3]).trim(),
      url: v[4], active: v[5] === true, created: v[6], access: String(v[7]).trim() || ACCESS.GOOGLE, key: String(v[8] || '').trim(),
      field: normField_(v[CLS_FIELD - 1]), reports: String(v[CLS_REPORTS - 1] == null ? '' : v[CLS_REPORTS - 1]).trim(), pilot: isYes_(v[CLS_PILOT - 1]),
    }));
}
function findClass_(code) { return getClasses_().find(c => c.code === code) || null; }

function getStudents_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('students');
  if (hit) return JSON.parse(hit);
  const sh = hub_().getSheetByName(TABS.STUDENTS);
  const n = sh.getLastRow() - 1;
  const list = n < 1 ? [] : sh.getRange(2, 1, n, 5).getValues().map(v => ({
    id: String(v[0]).trim(), classCode: String(v[1]).trim().toUpperCase(), name: String(v[2]).trim(),
    code: String(v[3]).trim().toUpperCase(), active: v[4] === true,
  }));
  try { cache.put('students', JSON.stringify(list), 300); } catch (e) { /* too large to cache; fine */ }
  return list;
}

/** First row after the last non-empty cell in column A (ignores checkboxes further down). */
function nextEmptyRow_(sh) {
  const n = Math.max(sh.getLastRow(), 1);
  const col = sh.getRange(1, 1, n, 1).getValues();
  for (let i = col.length - 1; i >= 0; i--) if (String(col[i][0]).trim()) return i + 2;
  return 2;
}

function normCode_(x) { return String(x || '').trim().toUpperCase().replace(/[_\s]+/g, '-'); }

/** Drive > MADA Lessons > Coach Sheets (created if missing). Moves sheets from the old folder the first time. */
function coachFolder_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('COACH_FOLDER_ID');
  if (saved) {
    try { const f = DriveApp.getFolderById(saved); if (!f.isTrashed()) return f; } catch (e) { /* recreate below */ }
  }
  let folder = DriveApp.getRootFolder();
  CONFIG.COACH_FOLDER_PATH.forEach(name => {
    const it = folder.getFoldersByName(name);
    folder = it.hasNext() ? it.next() : folder.createFolder(name);
  });
  const old = DriveApp.getFoldersByName(CONFIG.OLD_COACH_FOLDER);
  while (old.hasNext()) {
    const o = old.next();
    if (o.getId() === folder.getId()) continue;
    const files = o.getFiles();
    while (files.hasNext()) files.next().moveTo(folder);
    if (!o.getFiles().hasNext() && !o.getFolders().hasNext()) o.setTrashed(true);
    log_('folder_moved', CONFIG.OLD_COACH_FOLDER + ' -> ' + CONFIG.COACH_FOLDER_PATH.join(' / '));
  }
  props.setProperty('COACH_FOLDER_ID', folder.getId());
  return folder;
}

/** Menu: run once to create Drive > MADA Lessons > Coach Sheets and move existing sheets there. */
function organizeCoachFolder() {
  PropertiesService.getScriptProperties().deleteProperty('COACH_FOLDER_ID');
  const f = coachFolder_();
  SpreadsheetApp.getUi().alert('Coach sheets are in Drive > ' + CONFIG.COACH_FOLDER_PATH.join(' > ') + '\n' + f.getUrl());
}

function ensureSheet_(ss, name, headers) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  writeHeaders_(sh, headers);
  return sh;
}
function writeHeaders_(sh, headers) {
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sh.setFrozenRows(1);
}

function lockProtection_(p) {
  const me = Session.getEffectiveUser();
  p.addEditor(me);
  p.removeEditors(p.getEditors().filter(u => u.getEmail() !== me.getEmail()));
  if (p.canDomainEdit()) p.setDomainEdit(false);
}

function ask_(ui, title, msg) {
  const r = ui.prompt(title, msg, ui.ButtonSet.OK_CANCEL);
  return r.getSelectedButton() === ui.Button.OK ? r.getResponseText().trim() : null;
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function log_(type, detail) {
  try { hub_().getSheetByName(TABS.LOG).appendRow([new Date(), type, String(detail).slice(0, 500)]); } catch (e) { /* ignore */ }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}