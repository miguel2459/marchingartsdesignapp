// Tests for backend/results-hub/Code.gs, run against the real file in a stubbed Apps Script (see gas-harness.js).
//   node tools/tests/hub.test.js                      (from the repo root)
//   node tools/tests/hub.test.js --old <file.gs>      compare against another baseline for the sync regression test
// The regression baseline defaults to Code.gs as it was before syncRosters was split (commit 868d975).
// All keys, codes and names here are made up.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { load } = require('./gas-harness');

const ROOT = path.resolve(__dirname, '..', '..');
const NEW = path.join(ROOT, 'backend', 'results-hub', 'Code.gs');
const DASH = path.join(ROOT, 'docs', 'coach', 'dashboard', 'index.html');
const BASELINE_COMMIT = '868d975';
let OLD = null;
const oi = process.argv.indexOf('--old');
if (oi > 0) OLD = path.resolve(process.argv[oi + 1]);
else {
  try {
    OLD = path.join(os.tmpdir(), 'mada-hub-baseline-' + BASELINE_COMMIT + '.gs');
    fs.writeFileSync(OLD, execFileSync('git', ['show', BASELINE_COMMIT + ':backend/results-hub/Code.gs'], { cwd: ROOT }));
  } catch (e) { OLD = null; console.log('(no baseline: git show ' + BASELINE_COMMIT + ' failed; regression tests skipped)'); }
}

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n').join('\n       ')); }
}

const KEY_A = 'a'.repeat(40), KEY_B = 'b'.repeat(40);
const ROSTER_H = ['Student name', 'Join code', 'Join link', 'Active', 'Student ID'];
const RESULTS_H = ['Date', 'Student', 'Level', 'Score', 'Out of', 'Passed', 'Attempt', 'Missed skills', 'Field', 'Student ID'];
const L = (c, code) => 'https://mada.mprstudios.com/lessons/field-reading/?class=' + c + '&code=' + code;

/** Three classes: one mixed (existing + new + inactive + blank row + stale link), one all new, one inactive class. */
function world() {
  return {
    hub: {
      Classes: [['Class code', 'Coach name', 'Coach email', 'Coach sheet ID', 'Coach sheet link', 'Active', 'Created', 'Access', 'Coach key'],
        ['MPR-TEST', 'Test Coach', 't@example.com', 'SA', 'u', true, '', 'Email reports', KEY_A],
        ['GVHS-VIS', 'Other Coach', 'o@example.com', 'SB', 'u', true, '', 'Google sheet', KEY_B],
        ['OLD-BAND', 'Gone', 'g@example.com', 'SC', 'u', false, '', 'Email reports', 'c'.repeat(40)]],
      Students: [['Student ID', 'Class code', 'Name', 'Join code', 'Active', 'Updated'],
        ['Sffffffffffff', 'STALE-CLASS', 'Ghost G.', 'ZZZZZ', true, 'x']],
      Results: [['Received']], Log: [['Time', 'Type', 'Detail']],
    },
    coach: {
      SA: {
        Roster: [ROSTER_H,
          ['Ava R.', 'K7QPM', L('MPR-TEST', 'K7QPM'), true, 'S111111111111'],
          ['Ben T.', 'M2XRT', 'https://old.example/link', false, 'S222222222222'], // stale link, inactive
          ['', '', '', '', ''],                                                    // blank row
          ['Carmen L.', '', '', '', ''],                                           // new
          ['José M.', '', '', '', '']],                                            // new
        Results: [RESULTS_H], Summary: [['Student']],
      },
      SB: { Roster: [ROSTER_H, ['Dana W.', '', '', '', ''], ['Eli K.', '', '', '', '']], Results: [RESULTS_H], Summary: [['Student']] },
      SC: { Roster: [ROSTER_H, ['Fay P.', '', '', '', '']], Results: [RESULTS_H], Summary: [['Student']] },
    },
  };
}
const dump = (sh, nc) => JSON.stringify(sh.table(nc), (k, v) => v);

/* ============ 1. Regression: old syncRosters vs refactored syncClassRoster_ loop ============ */
if (OLD) {
console.log('\n1. Regression: syncRosters before vs after the refactor (same stubbed multi-class data, same seed)');
const before = load(OLD, world(), { seed: 7 });
const after = load(NEW, world(), { seed: 7 });
const nOld = before.ctx.syncRosters(), nNew = after.ctx.syncRosters();
t('same count of new join codes (' + nOld + ')', () => assert.strictEqual(nNew, nOld));
['SA', 'SB', 'SC'].forEach(id => t('Roster columns A–E identical for ' + id, () =>
  assert.strictEqual(dump(after.files[id].sheets.Roster, 5), dump(before.files[id].sheets.Roster, 5))));
t('hub Students tab identical', () => assert.strictEqual(dump(after.hub.sheets.Students, 6), dump(before.hub.sheets.Students, 6)));
t('Summary rebuilt for the same classes (' + before.summaryCalls.join(', ') + ')', () => assert.deepStrictEqual(after.summaryCalls, before.summaryCalls));
['SA', 'SB'].forEach(id => t('Summary tab identical for ' + id, () =>
  assert.strictEqual(dump(after.files[id].sheets.Summary, 8), dump(before.files[id].sheets.Summary, 8))));
t('existing rows kept their codes and IDs', () => {
  const r = after.files.SA.sheets.Roster.table(5);
  assert.deepStrictEqual([r[1][1], r[1][4], r[2][1], r[2][4]], ['K7QPM', 'S111111111111', 'M2XRT', 'S222222222222']);
  assert.strictEqual(r[2][3], false, 'inactive stays inactive');
  assert.strictEqual(r[2][2], L('MPR-TEST', 'M2XRT'), 'stale link refreshed');
});
console.log('\n   Students tab after the refactored sync:');
after.hub.sheets.Students.table(6).forEach(r => console.log('     ' + r.map(v => (v instanceof Date ? 'Date' : v)).join(' | ')));
console.log('   MPR-TEST Roster after the refactored sync:');
after.files.SA.sheets.Roster.table(5).forEach(r => console.log('     ' + r.join(' | ')));
}

/* ============ 2. Validator ============ */
console.log('\n2. Name validator (server copy, then page copy must agree)');
const S = load(NEW, world(), { seed: 7 }).ctx;
const goodNames = ['José M.', "O'Neil K.", 'Nguyễn T.', 'Mary-Kate R.', 'Ava R', 'Zoë Ö.', 'Seán Ó.', 'D’Andre J.', 'Ava R2', 'Li', 'Ana María de la C.', 'Nguyễn T.'.normalize('NFD')];
const badNames = {
  '=HYPERLINK("x")': 'formula', '+1 Ava': 'formula', '-Ava': 'formula', '@ava': 'formula',
  'ava@example.com': 'email', 'Ava R. ava@x.co': 'email', 'https://evil.example': 'url', 'www.ava.net': 'url', 'Ava R. site.com': 'url',
  'Ava 5551234': 'number', 'Ben 2026': 'number', ['A'.repeat(61)]: 'length', "'Ava": 'start', '.Ava': 'start', '7Ava': 'start',
  'Ava <b>': 'chars', 'Ava R.;': 'chars', 'Ava_R': 'chars', 'Ava (R)': 'chars', 'Mary- Kate': 'hyphen', 'Ava R-': 'hyphen', 'Mary--Kate': 'hyphen',
};
goodNames.forEach(n => t('accepts ' + JSON.stringify(n), () => assert.strictEqual(S.nameProblem_(S.cleanName_(n)), '')));
Object.entries(badNames).forEach(([n, why]) => t('rejects ' + JSON.stringify(n.length > 20 ? n.slice(0, 18) + '…' : n) + ' as ' + why,
  () => assert.strictEqual(S.nameProblem_(S.cleanName_(n)), why)));
t('cleanName_ collapses spaces, strips control/zero-width chars', () => assert.strictEqual(S.cleanName_('  Ava\t​  R.  '), 'Ava R.'));
t('nameKey_: case and extra spaces ignored', () => assert.strictEqual(S.nameKey_('AVA   r.'), S.nameKey_('ava r.')));
t('nameKey_: NFD and NFC spellings match', () => assert.strictEqual(S.nameKey_('José M.'.normalize('NFD')), S.nameKey_('José M.')));

// page copy: pull the roster-names block out of the dashboard and run it
const html = fs.readFileSync(DASH, 'utf8');
const block = /\/\* roster-names:[\s\S]*?\*\/([\s\S]*?)\/\* end roster-names \*\//.exec(html)[1];
const page = new Function(block + '; return {cleanName, nameProblem, nameKey};')();
const corpus = goodNames.concat(Object.keys(badNames), ['', '   ', 'Ava R.', 'ava  r.', 'x'.repeat(60), 'Ava R. 123', 'Ana-', '日本 T.', 'Ava\u0000R']);
t('page and server give the same verdict and key on all ' + corpus.length + ' inputs', () => corpus.forEach(n => {
  assert.strictEqual(page.cleanName(n), S.cleanName_(n), 'clean ' + n);
  assert.strictEqual(page.nameProblem(page.cleanName(n)), S.nameProblem_(S.cleanName_(n)), 'problem ' + n);
  assert.strictEqual(page.nameKey(n), S.nameKey_(n), 'key ' + n);
}));
t('page and server rule source is identical (ignoring trailing underscores)', () => {
  const src = fs.readFileSync(NEW, 'utf8');
  const grab = (s, fn) => /\{[\s\S]*?\n\}/.exec(s.slice(s.indexOf('function ' + fn)))[0];
  assert.strictEqual(grab(html, 'nameProblem('), grab(src, 'nameProblem_('));
});

/* ============ 3. rosterAdd_ ============ */
console.log('\n3. rosterAdd_ (dashboard "Add students")');
function fresh() { const w = load(NEW, world(), { seed: 7 }); w.ctx.syncRosters(); return w; }
const req = (names, extra) => Object.assign({ type: 'roster', op: 'add', class: 'MPR-TEST', key: KEY_A, names }, extra || {});

t('adds names, returns join links, syncs at once', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Test T.', "O'Neil K.", 'Mary-Kate R.']));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Test T.', "O'Neil K.", 'Mary-Kate R.']);
  r.added.forEach(x => { assert.match(x.code, /^[A-HJKMNP-Z2-9]{5}$/); assert.strictEqual(x.link, L('MPR-TEST', x.code)); });
  const st = w.hub.sheets.Students.table(6);
  assert.ok(r.added.every(x => st.some(s => s[1] === 'MPR-TEST' && s[2] === x.name && s[3] === x.code && s[4] === true)), 'on Students tab');
  assert.strictEqual(w.cache.has('students'), false, 'students cache cleared');
  assert.strictEqual(r.rosterSize, 7);
  const ro = w.files.SA.sheets.Roster;
  assert.ok(r.added.every(x => ro.table(5).some(row => row[0] === x.name && row[1] === x.code && /^S[a-f0-9]{12}$/.test(row[4]))));
  assert.strictEqual(ro.formats.get(ro.getLastRow() + ',1'), '@', 'name cells set to plain text');
  assert.deepStrictEqual(w.logs.filter(l => l[0] === 'roster_add'), [['roster_add', 'MPR-TEST: 3 added, 0 skipped']]);
});
t('only this class changes; other classes and their codes kept', () => {
  const w = fresh();
  const otherBefore = JSON.stringify(w.hub.sheets.Students.table(6).filter(s => s[1] !== 'MPR-TEST'));
  const sbBefore = dump(w.files.SB.sheets.Roster, 5);
  w.ctx.roster_(req(['Test T.']));
  assert.strictEqual(JSON.stringify(w.hub.sheets.Students.table(6).filter(s => s[1] !== 'MPR-TEST')), otherBefore);
  assert.strictEqual(dump(w.files.SB.sheets.Roster, 5), sbBefore);
});
t('Students tab after an add = what a full syncRosters would produce (as a set)', () => {
  const w = fresh();
  w.ctx.roster_(req(['Test T.', 'Nguyễn T.']));
  const norm = rows => rows.slice(1).map(r => r.slice(0, 5).join('|')).sort();
  const viaAdd = norm(w.hub.sheets.Students.table(6));
  w.ctx.syncRosters();
  assert.deepStrictEqual(norm(w.hub.sheets.Students.table(6)), viaAdd);
});
t('existing students keep codes after an add', () => {
  const w = fresh();
  const before = w.files.SA.sheets.Roster.table(5).slice(1).filter(r => r[0]).map(r => r[0] + r[1] + r[4]);
  w.ctx.roster_(req(['Test T.']));
  const now = w.files.SA.sheets.Roster.table(5).slice(1).filter(r => r[0]).map(r => r[0] + r[1] + r[4]);
  assert.deepStrictEqual(now.slice(0, before.length), before);
});
t('skips repeats in the list; an unflagged roster match comes back as a conflict, nothing written for it', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Test T.', 'test   t.', 'AVA R.', 'ben t.', 'New N.']));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Test T.', 'New N.']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.skipped)), [{ name: 'test T.', reason: 'duplicate' }]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.conflicts)), [{ name: 'AVA R.' }, { name: 'ben T.' }]);
  assert.ok(!w.files.SA.sheets.Roster.table(5).some(row => row[0] === 'AVA R.' || row[0] === 'ben T.'));
});
t('all on roster -> ok, nothing written, all in conflicts', () => {
  const w = fresh(); const before = dump(w.files.SA.sheets.Roster, 5);
  const r = w.ctx.roster_(req(['Ava R.']));
  assert.strictEqual(r.ok, true); assert.strictEqual(r.added.length, 0); assert.strictEqual(r.conflicts.length, 1);
  assert.strictEqual(dump(w.files.SA.sheets.Roster, 5), before);
});
t('any invalid name rejects the whole add and writes nothing', () => {
  const w = fresh(); const before = dump(w.files.SA.sheets.Roster, 5);
  const r = w.ctx.roster_(req(['Good G.', '=IMPORTXML("http://x")', 'ava@x.com']));
  assert.strictEqual(r.error, 'invalid');
  assert.deepStrictEqual([...r.problems.map(p => p.reason)], ['formula', 'email']);
  assert.strictEqual(dump(w.files.SA.sheets.Roster, 5), before);
});
t('blank lines ignored; empty list -> error empty', () => {
  const w = fresh();
  assert.strictEqual(w.ctx.roster_(req(['', '  ', '\t'])).error, 'empty');
});
t('51 names -> too_many', () => {
  const w = fresh();
  const names = Array.from({ length: 51 }, (_, i) => 'Kid ' + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)) + '.');
  const r = w.ctx.roster_(req(names));
  assert.deepStrictEqual([r.error, r.max, r.count], ['too_many', 50, 51]);
});
t('50 names -> ok', () => {
  const w = fresh();
  const names = Array.from({ length: 50 }, (_, i) => 'Kid ' + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)) + '.');
  assert.strictEqual(w.ctx.roster_(req(names)).added.length, 50);
});
t('roster cap 300: past it -> roster_full with room; at it -> ok', () => {
  const w = fresh();
  const ro = w.files.SA.sheets.Roster;
  // fill to 296 named rows (4 named exist)
  for (let i = 0; i < 292; i++) ro.write(ro.getLastRow() + 1, 1, 'Fill ' + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)) + ' F.');
  w.ctx.syncRosters();
  const named = ro.table(5).slice(1).filter(r => r[0]).length;
  assert.strictEqual(named, 296);
  const five = ['Va A.', 'Vb B.', 'Vc C.', 'Vd D.', 'Ve E.'];
  const r = w.ctx.roster_(req(five));
  assert.deepStrictEqual([r.error, r.max, r.current, r.room], ['roster_full', 300, 296, 4]);
  assert.strictEqual(w.ctx.roster_(req(five.slice(0, 4))).ok, true);
});
t('wrong key -> not_found, logged, key not logged', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Test T.'], { key: 'f'.repeat(40) }));
  assert.strictEqual(r.error, 'not_found');
  assert.ok(w.logs.some(l => l[0] === 'coach_auth_failed' && l[1] === 'MPR-TEST'));
  assert.ok(!JSON.stringify(w.logs).includes('f'.repeat(40)));
});
t('another class\'s key -> not_found', () => assert.strictEqual(fresh().ctx.roster_(req(['Test T.'], { key: KEY_B })).error, 'not_found'));
t('inactive class -> not_found', () => assert.strictEqual(fresh().ctx.roster_(req(['Test T.'], { class: 'OLD-BAND', key: 'c'.repeat(40) })).error, 'not_found'));
t('malformed key / class -> not_found', () => {
  const w = fresh();
  assert.strictEqual(w.ctx.roster_(req(['T T.'], { key: 'short' })).error, 'not_found');
  assert.strictEqual(w.ctx.roster_(req(['T T.'], { class: '<script>' })).error, 'not_found');
});
t('rate limit: 21st add in 10 min -> try_later (own bucket, dashboard unaffected)', () => {
  const w = fresh();
  for (let i = 0; i < 20; i++) w.ctx.roster_(req(['Ava R.']));
  assert.strictEqual(w.ctx.roster_(req(['Ava R.'])).error, 'try_later');
  assert.ok(!w.cache.has('d:MPR-TEST'), 'dashboard counter untouched');
});
t('lock busy -> busy, nothing written', () => {
  const w = fresh(); const before = dump(w.files.SA.sheets.Roster, 5);
  w.lockState.free = false;
  assert.strictEqual(w.ctx.roster_(req(['Test T.'])).error, 'busy');
  assert.strictEqual(dump(w.files.SA.sheets.Roster, 5), before);
});
t('unknown op -> unknown_op', () => assert.strictEqual(fresh().ctx.roster_(req([], { op: 'rename' })).error, 'unknown_op'));
t('names is not an array -> invalid', () => assert.strictEqual(fresh().ctx.roster_(req('Ava R.')).error, 'invalid'));
t('doPost routes type:roster', () => {
  const w = fresh();
  const out = w.ctx.doPost({ postData: { contents: JSON.stringify(req(['Test T.'])) } });
  assert.strictEqual(JSON.parse(out.s).added[0].name, 'Test T.');
});
t('new name never lands beside an old student\'s leftover code/ID', () => {
  const w = fresh();
  const ro = w.files.SA.sheets.Roster;
  const last = ro.getLastRow();
  ro.write(last + 1, 2, 'OLDCD'); ro.write(last + 1, 5, 'S999999999999'); // coach cleared a name but left B:E
  const r = w.ctx.roster_(req(['Test T.']));
  assert.notStrictEqual(r.added[0].code, 'OLDCD');
  assert.ok(ro.table(5).some(row => row[0] === 'Test T.' && row[4] !== 'S999999999999'));
});

/* ============ 4. Formula safety on every sheet write ============ */
console.log('\n4. Formula safety');
t('sheetText_ prefixes = + - @ with an apostrophe, leaves names alone', () => {
  assert.strictEqual(S.sheetText_('=SUM(1)'), "'=SUM(1)"); assert.strictEqual(S.sheetText_('+x'), "'+x");
  assert.strictEqual(S.sheetText_('-x'), "'-x"); assert.strictEqual(S.sheetText_('@x'), "'@x"); assert.strictEqual(S.sheetText_('Ava R.'), 'Ava R.');
});
t('a coach-typed "=..." roster name is written to Students/Summary as text, never a formula', () => {
  const wd = world(); wd.coach.SA.Roster.push(['=HYPERLINK("http://x","hi")', '', '', '', '']);
  const w = load(NEW, wd, { seed: 7 });
  w.ctx.syncRosters();
  assert.deepStrictEqual(w.hub.sheets.Students.formulaWrites, []);
  assert.deepStrictEqual(w.files.SA.sheets.Summary.formulaWrites, []);
  assert.ok(w.hub.sheets.Students.table(6).some(r => r[2] === '=HYPERLINK("http://x","hi")'), 'stored as the literal text');
  w.ctx.roster_(req(['Test T.'])); // replaceClassStudents_ rewrites kept rows too
  assert.deepStrictEqual(w.hub.sheets.Students.formulaWrites, []);
});
if (OLD) t('old code DID write it as a formula (shows the fix is real)', () => {
  const wd = world(); wd.coach.SA.Roster.push(['=HYPERLINK("http://x","hi")', '', '', '', '']);
  const w = load(OLD, wd, { seed: 7 });
  w.ctx.syncRosters();
  assert.ok(w.hub.sheets.Students.formulaWrites.length > 0);
});

/* ============ 5. doPost routing and what reaches log_ ============ */
console.log('\n5. doPost routing and logging');
const SECRET_KEY = 'e'.repeat(40), SECRET_NAME = 'Zed Secretname';
const post = (w, body) => JSON.parse(w.ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).s);
const logText = w => JSON.stringify(w.logs);
t('unknown type -> unknown_type, nothing logged', () => {
  const w = fresh(); const n = w.logs.length;
  const r = post(w, { type: 'rosterz', class: 'MPR-TEST', key: SECRET_KEY, names: [SECRET_NAME] });
  assert.strictEqual(r.error, 'unknown_type');
  assert.strictEqual(w.logs.length, n, 'no log rows');
  assert.ok(!logText(w).includes(SECRET_KEY) && !logText(w).includes(SECRET_NAME));
});
t('non-string type (object) -> unknown_type', () => assert.strictEqual(post(fresh(), { type: { x: 1 } }).error, 'unknown_type'));
t('rejected result logs only the error and class code', () => {
  const w = fresh();
  const r = post(w, { type: 'result', classCode: 'MPR-TEST', studentId: 'S111111111111', key: SECRET_KEY, name: SECRET_NAME, level: 99 });
  assert.strictEqual(r.error, 'invalid');
  const rows = w.logs.filter(l => l[0] === 'rejected');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(rows)), [['rejected', 'invalid MPR-TEST']]);
  assert.ok(!logText(w).includes(SECRET_KEY) && !logText(w).includes(SECRET_NAME));
});
t('rejected result with a bad class code logs the error only', () => {
  const w = fresh();
  post(w, { type: 'result', classCode: '<img src=x> ' + SECRET_NAME, resultId: 'x' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w.logs.filter(l => l[0] === 'rejected'))), [['rejected', 'invalid']]);
});
t('missing type is routed as a result (older builds), rejected without logging the body', () => {
  const w = fresh();
  const r = post(w, { classCode: 'MPR-TEST', key: SECRET_KEY, names: [SECRET_NAME] });
  assert.strictEqual(r.error, 'invalid');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w.logs.filter(l => l[0] === 'rejected'))), [['rejected', 'invalid MPR-TEST']]);
  assert.ok(!logText(w).includes(SECRET_KEY) && !logText(w).includes(SECRET_NAME));
});
t('JSON null / array bodies are rejected cleanly', () => {
  const w = fresh();
  assert.strictEqual(post(w, 'null').error, 'invalid');
  assert.strictEqual(post(w, '[1,2]').error, 'invalid');
  assert.strictEqual(post(w, '{bad').error, 'bad_json');
});
t('a valid lesson result (type:result, the shape the lesson sends) is still recorded', () => {
  const w = fresh();
  const r = post(w, { type: 'result', resultId: 'test-0001-abcd', lesson: 'field-reading', classCode: 'MPR-TEST', studentId: 'S111111111111',
    level: 2, score: 8, total: 10, passed: true, attempt: 1, missed: ['Counts needed'], field: 'college', clientTime: 'now', appVersion: 'test' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const coach = w.files.SA.sheets.Results.table(10);
  assert.ok(coach.some(row => row[1] === 'Ava R.' && row[2] === 2 && row[3] === 8), 'coach Results row');
  assert.ok(w.hub.sheets.Results.table(16).some(row => row[1] === 'test-0001-abcd'), 'hub Results row');
});
t('the lesson page sends type:\'result\' in every result payload', () => {
  const lesson = fs.readFileSync(path.join(ROOT, 'docs', 'lessons', 'field-reading', 'index.html'), 'utf8');
  assert.ok(/q\.push\(\{type:'result',/.test(lesson));
  assert.ok(!/RESULTS_URL/.test(fs.readFileSync(path.join(ROOT, 'docs', 'try', 'index.html'), 'utf8')), 'demo posts nothing');
});
if (OLD) t('old code DID copy the body (with the key) into the Log tab (shows the fix is real)', () => {
  const w = load(OLD, world(), { seed: 7 }); w.ctx.syncRosters();
  w.ctx.doPost({ postData: { contents: JSON.stringify({ type: 'rosterz', classCode: 'MPR-TEST', key: SECRET_KEY }) } });
  assert.ok(logText(w).includes(SECRET_KEY));
});

/* ============ 6. Shortening rules ============ */
console.log('\n6. Shortening (first name + last initial)');
{
  const H = load(NEW, world(), { seed: 7 }).ctx;
  const cases = [
    ['Jordan Smith', 'Jordan S.'], ['Mary Kate Smith', 'Mary Kate S.'], ['Ana Garcia-Lopez', 'Ana G.'],
    ['Jordan Smith Jr.', 'Jordan S.'], ['Jordan Smith jr', 'Jordan S.'], ['Jordan Smith III', 'Jordan S.'], ['Jordan Jr.', 'Jordan Jr.'],
    ['Jordan S.', 'Jordan S.'], ['Li', 'Li'], ['Cher', 'Cher'], ['Ava R', 'Ava R.'], ['jordan smith', 'jordan S.'],
    ["Liam O'Neil", 'Liam O.'], ["D'Andre Jones", "D'Andre J."], ['Zoë Ölander', 'Zoë Ö.'], ['Ana de la Cruz', 'Ana C.'],
    ['Ludwig van Beethoven', 'Ludwig B.'], ['Van Morrison', 'Van M.'], ['Jordan Sm.', 'Jordan Sm.'], ['Jordan Smi.', 'Jordan Smi.'],
    ['Jordan S. 2', 'Jordan S. 2'], ['Jordan Smith 2', 'Jordan S. 2'], ['Ana Garcia Lopez', 'Ana Garcia L.'], ['Nguyễn Văn An', 'Nguyễn Văn A.'],
    ['Nguyễn T.', 'Nguyễn T.'], ['  Jordan   Smith  ', 'Jordan S.'], ['Ana de la C.', 'Ana C.'], ['Liam o’neil', 'Liam O.'],
  ];
  cases.forEach(([a, b]) => t(JSON.stringify(a) + ' -> ' + JSON.stringify(b), () => assert.strictEqual(H.shortenName_(a), b)));
  t('shortening twice changes nothing (every short form survives)', () =>
    cases.forEach(([a]) => { const s = H.shortenName_(a); assert.strictEqual(H.shortenName_(s), s, a); }));
  t('k-letter prefixes: Smith 2 -> Sm., 3 -> Smi., O\'Neil 2 -> O\'N.', () => {
    assert.strictEqual(H.shortenName_('Jordan Smith', 2), 'Jordan Sm.');
    assert.strictEqual(H.shortenName_('Jordan Smith', 3), 'Jordan Smi.');
    assert.strictEqual(H.shortenName_("Liam O'Neil", 2), "Liam O'N.");
  });
  t('a long full name passes if its short form fits in 60', () => {
    const long = 'Ana María de los Ángeles ' + 'Fernández'.repeat(5);
    assert.ok(long.length > 60);
    assert.strictEqual(H.checkName_(H.cleanName_(long)), '');
    assert.strictEqual(H.checkName_('A'.repeat(61)), 'length');
  });
  t('bad input is still caught before shortening (email in a full name)', () => assert.strictEqual(H.checkName_('Jordan ava@example.com'), 'email'));

  const R = (texts, roster, auto) => JSON.parse(JSON.stringify(H.resolveNames_(texts.map(H.cleanName_), roster, auto)));
  t('two new names, different last names: shortest distinguishing prefix (Sm. / St.)', () =>
    assert.deepStrictEqual(R(['Jordan Smith', 'Jordan Stone'], []).map(x => x.name), ['Jordan Sm.', 'Jordan St.']));
  t('Smith / Smythe -> Smi. / Smy.', () => assert.deepStrictEqual(R(['Jordan Smith', 'Jordan Smythe'], []).map(x => x.name), ['Jordan Smi.', 'Jordan Smy.']));
  t('Smithson / Smithers (3 letters not enough) -> Jordan S. / Jordan S. 2', () => {
    const r = R(['Jordan Smithson', 'Jordan Smithers'], []);
    assert.deepStrictEqual(r.map(x => x.name), ['Jordan S.', 'Jordan S. 2']); assert.deepStrictEqual(r.map(x => x.numbered), [false, true]);
  });
  t('different first names never collide (Jordan Smith / Taylor Smith -> S. each)', () =>
    assert.deepStrictEqual(R(['Jordan Smith', 'Taylor Smith'], []).map(x => x.name), ['Jordan S.', 'Taylor S.']));
  t('roster has Jordan S., new Jordan Stone -> ask, match Jordan S.', () => {
    const [r] = R(['Jordan Stone'], ['Jordan S.']);
    assert.deepStrictEqual([r.ask, r.match, r.name], [true, 'Jordan S.', 'Jordan S.']);
  });
  t('roster has Jordan Sm., new Jordan Smith -> ask (prefix fits)', () => assert.strictEqual(R(['Jordan Smith'], ['Jordan Sm.'])[0].ask, true));
  t('roster has Jordan Sm., new Jordan Stone -> Jordan St. (no ask)', () => {
    const [r] = R(['Jordan Stone'], ['Jordan Sm.']); assert.deepStrictEqual([r.ask, r.name], [false, 'Jordan St.']);
  });
  t('roster has Jordan S. 2 only, new Jordan Stone -> ask (numbered names count)', () => assert.strictEqual(R(['Jordan Stone'], ['Jordan S. 2'])[0].ask, true));
  t('short name typed that is on the roster (Ava R.) -> ask', () => assert.strictEqual(R(['ava r.'], ['Ava R.'])[0].ask, true));
  t('exact repeat in the list -> dup', () => assert.deepStrictEqual(R(['Jordan Smith', 'jordan  smith'], []).map(x => x.dup), [false, true]));
  t('auto (sheet sync): asks become numbers, repeats are separate students', () => {
    assert.deepStrictEqual(R(['Jordan Stone'], ['Jordan S.'], true).map(x => x.name), ['Jordan S. 2']);
    assert.deepStrictEqual(R(['Jordan Smith', 'Jordan Smith'], [], true).map(x => x.name), ['Jordan S.', 'Jordan S. 2']);
  });

  // the page's copy of the rules must be the same code
  const html2 = fs.readFileSync(DASH, 'utf8');
  const pageBlock = /\/\* roster-names:[\s\S]*?\*\/([\s\S]*?)\/\* end roster-names \*\//.exec(html2)[1];
  const P = new Function(pageBlock + '; return {cleanName, checkName, shortenName, resolveNames};')();
  const corpus2 = cases.map(c => c[0]).concat(['Jordan Stone', 'Jordan Smythe', 'Ava R.', 'x@y.z', 'A'.repeat(70), 'Ana María de los Ángeles ' + 'Fernández'.repeat(5)]);
  t('page and server shorten and check all ' + corpus2.length + ' inputs the same way', () => corpus2.forEach(n => {
    assert.strictEqual(P.shortenName(n), H.shortenName_(n), n);
    assert.strictEqual(P.checkName(P.cleanName(n)), H.checkName_(H.cleanName_(n)), n);
  }));
  t('page and server resolve collisions the same way', () => {
    const sets = [[['Jordan Smith', 'Jordan Stone', 'Jordan Smithson', 'Jordan Smithers'], ['Jordan Sm.']], [['Jordan Stone', 'Ava R.'], ['Jordan S.', 'Ava R.']]];
    sets.forEach(([tx, ro]) => [false, true].forEach(auto =>
      assert.deepStrictEqual(JSON.parse(JSON.stringify(P.resolveNames(tx, ro, auto))), R(tx, ro, auto))));
  });
  t('page block is the server block with the trailing _ removed (source match)', () => {
    const src = fs.readFileSync(NEW, 'utf8');
    const a = src.indexOf('const NAME_SUFFIX_RE_'), b = src.indexOf('/** Anything written to a sheet cell');
    const server = src.slice(a, b).replace(/\b(\w+)_(?=\W)/g, (m, w) => (/^[A-Z_]+$/.test(w) ? m : w)).replace(/NAME_SUFFIX_RE_/g, 'NAME_SUFFIX_RE').replace(/NAME_PARTICLES_/g, 'NAME_PARTICLES').trim();
    assert.strictEqual(pageBlock.trim(), server);
  });
}

/* ============ 7. Adds with the different flag ============ */
console.log('\n7. Adds: the different flag and numbering (decided by the server)');
t('mixed strings and objects; added carries the student ID', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Jordan Sm.', { name: 'Jordan St.' }]));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Jordan Sm.', 'Jordan St.']);
  r.added.forEach(x => assert.match(x.id, /^S[a-f0-9]{12}$/));
});
t('different on an exact roster match -> numbered by the server', () => {
  const w = fresh();
  const r = w.ctx.roster_(req([{ name: 'Ava R.', different: true }]));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Ava R. 2']);
});
t('numbering skips taken numbers (Ava R., Ava R. 2 on roster -> Ava R. 3)', () => {
  const w = fresh();
  w.ctx.roster_(req([{ name: 'Ava R.', different: true }]));
  const r = w.ctx.roster_(req([{ name: 'Ava R.', different: true }]));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Ava R. 3']);
});
t('the page\'s numbering is never trusted: "Ava R. 2" + different -> server picks the free number', () => {
  const w = fresh();
  w.ctx.roster_(req([{ name: 'Ava R.', different: true }])); // Ava R. 2 now exists
  const r = w.ctx.roster_(req([{ name: 'Ava R. 2', different: true }]));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Ava R. 3']);
});
t('different on a name that is NOT on the roster -> added as-is, no number', () => {
  const w = fresh();
  assert.deepStrictEqual(w.ctx.roster_(req([{ name: 'Zed Z.', different: true }])).added.map(x => x.name), ['Zed Z.']);
});
t('two "Jordan S." in one add, second flagged different -> Jordan S. and Jordan S. 2', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Jordan S.', { name: 'Jordan S.', different: true }]));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Jordan S.', 'Jordan S. 2']);
});
t('a full name sent by an old page is shortened by the server', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Jordan Smith', 'Mary Kate Smith Jr.']));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Jordan S.', 'Mary Kate S.']);
  assert.ok(!JSON.stringify(w.files.SA.sheets.Roster.table(5)).includes('Smith'), 'no full last name on the sheet');
});
t('log line for an add with conflicts has counts only', () => {
  const w = fresh();
  w.ctx.roster_(req(['Zed Z.', 'Ava R.']));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w.logs.filter(l => l[0] === 'roster_add'))), [['roster_add', 'MPR-TEST: 1 added, 0 skipped, 1 to check']]);
});

/* ============ 8. Sync shortens names typed on the sheet ============ */
console.log('\n8. Sync: full last names typed on the Roster tab');
function typedWorld() {
  const wd = world();
  wd.coach.SA.Roster.push(['Taylor Brooks', '', '', '', ''], ['Ava Ross', '', '', '', ''], ['Sam Lee', 'Q2W3E', L('MPR-TEST', 'Q2W3E'), true, 'S444444444444'], ['Ava R', 'R4T5Y', L('MPR-TEST', 'R4T5Y'), true, 'S555555555555']);
  wd.coach.SA.Results.push([new Date(), 'Sam Lee', 1, 8, 8, 'Yes', 1, '', 'College', 'S444444444444']);
  wd.hub.Results.push([new Date(), 'res-1', 1, 'field-reading', 'MPR-TEST', 'S444444444444', 'Sam Lee', 1, 8, 8, 'Yes', 1, '', 'college', '', 't']);
  wd.coach.SB.Roster.push(['Dana Wolfe', '', '', '', '']);
  return wd;
}
t('names typed in full are shortened; collisions numbered; bare initial gets a period', () => {
  const w = load(NEW, typedWorld(), { seed: 7 });
  w.ctx.syncRosters();
  const names = w.files.SA.sheets.Roster.table(5).slice(1).map(r => r[0]).filter(Boolean);
  // Ava R. (roster) + "Ava R" -> Ava R. would collide -> the full "Ava Ross" asks Ava R. -> auto -> numbered
  assert.deepStrictEqual(names, ['Ava R.', 'Ben T.', 'Carmen L.', 'José M.', 'Taylor B.', 'Ava R. 2', 'Sam L.', 'Ava R. 3']);
  assert.deepStrictEqual(w.files.SB.sheets.Roster.table(5).slice(1).map(r => r[0]).filter(Boolean), ['Dana W.', 'Eli K.', 'Dana W. 2']);
});
t('existing students keep their ID and code when renamed', () => {
  const w = load(NEW, typedWorld(), { seed: 7 });
  w.ctx.syncRosters();
  const row = w.files.SA.sheets.Roster.table(5).find(r => r[4] === 'S444444444444');
  assert.deepStrictEqual([row[0], row[1]], ['Sam L.', 'Q2W3E']);
});
t('renamed students\' names are rewritten on both Results tabs (by ID)', () => {
  const w = load(NEW, typedWorld(), { seed: 7 });
  w.ctx.syncRosters();
  assert.strictEqual(w.files.SA.sheets.Results.table(10).find(r => r[9] === 'S444444444444')[1], 'Sam L.');
  assert.strictEqual(w.hub.sheets.Results.table(16).find(r => r[5] === 'S444444444444')[6], 'Sam L.');
  assert.ok(!JSON.stringify(w.hub.sheets.Students.table(6)).includes('Brooks'));
});
t('Log: names_shortened lists class codes and counts, no names', () => {
  const w = load(NEW, typedWorld(), { seed: 7 });
  w.ctx.syncRosters();
  const rows = JSON.parse(JSON.stringify(w.logs.filter(l => l[0] === 'names_shortened')));
  assert.deepStrictEqual(rows, [['names_shortened', '5 name(s) in 2 class(es): MPR-TEST 4, GVHS-VIS 1']]);
  assert.ok(!/Brooks|Ross|Lee|Wolfe|Taylor|Sam|Dana/.test(JSON.stringify(w.logs)));
});
t('a second sync changes nothing and logs nothing', () => {
  const w = load(NEW, typedWorld(), { seed: 7 });
  w.ctx.syncRosters();
  const before = dump(w.files.SA.sheets.Roster, 5), n = w.logs.length;
  w.ctx.syncRosters();
  assert.strictEqual(dump(w.files.SA.sheets.Roster, 5), before);
  assert.strictEqual(w.logs.length, n);
});
t('menu "Shorten full last names on all rosters" reports counts by class', () => {
  const w = load(NEW, typedWorld(), { seed: 7 });
  w.ctx.shortenAllRosters();
  assert.match(w.alerts[0], /^5 name\(s\) shortened in 2 class\(es\): MPR-TEST 4, GVHS-VIS 1\./);
  w.ctx.shortenAllRosters();
  assert.match(w.alerts[1], /No full last names found/);
});

/* ============ 9. Delete a student ============ */
console.log('\n9. Delete a student');
function withResults() {
  const w = fresh();
  const ctx = w.ctx;
  ['res-a1', 'res-a2', 'res-a3', 'res-a4'].forEach((id, i) => ctx.recordResult_({ type: 'result', resultId: id + '-xxxxxx', classCode: 'MPR-TEST',
    studentId: 'S111111111111', level: 1, score: 6 + (i % 3), total: 8, passed: true, attempt: i + 1, missed: [], field: 'college' }));
  ctx.recordResult_({ type: 'result', resultId: 'res-b1-xxxxxx', classCode: 'GVHS-VIS', studentId: w.hub.sheets.Students.table(6).find(r => r[1] === 'GVHS-VIS')[0],
    level: 1, score: 8, total: 8, passed: true, attempt: 1, missed: [], field: 'college' });
  return w;
}
const del = (sid, extra) => Object.assign({ type: 'roster', op: 'delete', class: 'MPR-TEST', key: KEY_A, studentId: sid }, extra || {});
t('removes Roster row, Students row and both Results tabs\' rows; counts right', () => {
  const w = withResults();
  const r = w.ctx.roster_(del('S111111111111'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), { ok: true, classCode: 'MPR-TEST', removed: { students: 1, results: 4 } });
  assert.ok(!w.files.SA.sheets.Roster.table(5).some(row => row[4] === 'S111111111111'));
  assert.ok(!w.hub.sheets.Students.table(6).some(row => row[0] === 'S111111111111'));
  assert.ok(!w.files.SA.sheets.Results.table(10).some(row => row[9] === 'S111111111111'));
  assert.ok(!w.hub.sheets.Results.table(16).some(row => row[5] === 'S111111111111'));
  assert.ok(!w.files.SA.sheets.Summary.table(9).some(row => row[0] === 'Ava R.'), 'Summary rebuilt');
  assert.strictEqual(w.cache.has('students'), false);
});
t('other students and other classes untouched (codes, results)', () => {
  const w = withResults();
  const sb = dump(w.files.SB.sheets.Roster, 5), hubB = w.hub.sheets.Results.table(16).filter(r => r[4] === 'GVHS-VIS').length;
  const ben = w.files.SA.sheets.Roster.table(5).find(r => r[0] === 'Ben T.');
  w.ctx.roster_(del('S111111111111'));
  assert.strictEqual(dump(w.files.SB.sheets.Roster, 5), sb);
  assert.strictEqual(w.hub.sheets.Results.table(16).filter(r => r[4] === 'GVHS-VIS').length, hubB);
  assert.deepStrictEqual(w.files.SA.sheets.Roster.table(5).find(r => r[0] === 'Ben T.'), ben);
});
t('log has counts only', () => {
  const w = withResults();
  w.ctx.roster_(del('S111111111111'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(w.logs.filter(l => l[0] === 'roster_delete'))), [['roster_delete', 'MPR-TEST: 1 student, 4 results']]);
  assert.ok(!JSON.stringify(w.logs).includes('Ava'));
});
t('after delete: the lesson gets unknown_student, join gets not_found', () => {
  const w = withResults();
  w.ctx.roster_(del('S111111111111'));
  const res = w.ctx.recordResult_({ type: 'result', resultId: 'res-after-xxxxxx', classCode: 'MPR-TEST', studentId: 'S111111111111', level: 1, score: 8, total: 8, passed: true, attempt: 9, missed: [], field: 'college' });
  assert.strictEqual(res.error, 'unknown_student');
  assert.strictEqual(w.ctx.progress_({ class: 'MPR-TEST', student: 'S111111111111' }).error, 'unknown_student');
  assert.strictEqual(w.ctx.join_({ class: 'MPR-TEST', code: 'K7QPM' }).error, 'not_found');
});
t('a student from another class -> unknown_student, nothing removed', () => {
  const w = withResults();
  const other = w.hub.sheets.Students.table(6).find(r => r[1] === 'GVHS-VIS')[0];
  const before = w.hub.sheets.Results.table(16).length;
  assert.strictEqual(w.ctx.roster_(del(other)).error, 'unknown_student');
  assert.strictEqual(w.hub.sheets.Results.table(16).length, before);
});
t('bad ID -> invalid; wrong key -> not_found', () => {
  const w = withResults();
  assert.strictEqual(w.ctx.roster_(del('Ava R.')).error, 'invalid');
  assert.strictEqual(w.ctx.roster_(del('S111111111111', { key: 'f'.repeat(40) })).error, 'not_found');
});
t('rate limit: 31st delete call in 10 min -> try_later (own counter)', () => {
  const w = withResults();
  for (let i = 0; i < 30; i++) w.ctx.roster_(del('S999999999999'));
  assert.strictEqual(w.ctx.roster_(del('S111111111111')).error, 'try_later');
  assert.ok(!w.cache.has('ra:MPR-TEST') && !w.cache.has('d:MPR-TEST'));
});
t('lock busy -> busy, nothing removed', () => {
  const w = withResults(); w.lockState.free = false;
  assert.strictEqual(w.ctx.roster_(del('S111111111111')).error, 'busy');
  assert.ok(w.files.SA.sheets.Roster.table(5).some(row => row[4] === 'S111111111111'));
});
t('deleting the only student on a roster works', () => {
  const wd = world(); wd.coach.SB.Roster = [wd.coach.SB.Roster[0], ['Solo S.', 'S0L0X', 'x', true, 'S777777777777']];
  const w = load(NEW, wd, { seed: 7 }); w.ctx.syncRosters();
  const r = w.ctx.roster_(Object.assign(del('S777777777777'), { class: 'GVHS-VIS', key: KEY_B }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(w.files.SB.sheets.Roster.table(5).slice(1).filter(x => x[0]).length, 0);
});

/* ============ 10. Dashboard data is keyed by student ID ============ */
console.log('\n10. Dashboard data: IDs on Summary rows, roster and activity');
t('summary.ids line up with Summary rows; roster and recent rows carry IDs', () => {
  const w = withResults();
  const d = w.ctx.dashboard_({ class: 'MPR-TEST', key: KEY_A });
  assert.strictEqual(d.summary.ids.length, d.summary.rows.length);
  const roster = w.files.SA.sheets.Roster.table(5).slice(1).filter(r => r[0] && r[4]);
  d.summary.rows.forEach((row, i) => assert.strictEqual(row[0], roster.find(r => r[4] === d.summary.ids[i])[0]));
  assert.ok(d.roster.every(s => /^S[a-f0-9]{12}$/.test(s.id)));
  assert.ok(d.recent.length === 4 && d.recent.every(x => x.studentId === 'S111111111111'));
});
t('same first name + initial and a renamed student keep separate activity (matched by ID)', () => {
  const wd = world();
  wd.coach.SA.Roster.push(['Jordan S.', 'J1J1J', 'x', true, 'Saaaaaaaaaaa1'], ['Jordan S. 2', 'J2J2J', 'x', true, 'Saaaaaaaaaaa2'], ['Taylor Brooks', 'T3T3T', 'x', true, 'Saaaaaaaaaaa3']);
  // one check each; Jordan S. 2's row still says "Jordan S." (typed by hand), Taylor's says the old full name
  wd.coach.SA.Results.push([new Date(), 'Jordan S.', 1, 8, 8, 'Yes', 1, '', 'College', 'Saaaaaaaaaaa1'],
    [new Date(), 'Jordan S.', 2, 5, 10, 'No', 1, 'Counts needed', 'College', 'Saaaaaaaaaaa2'],
    [new Date(), 'Taylor Brooks', 3, 7, 8, 'Yes', 1, '', 'College', 'Saaaaaaaaaaa3']);
  const w = load(NEW, wd, { seed: 7 });
  w.files.SA.sheets.Results.write(3, 2, 'Jordan S.'); // keep the stale name after the sync's rename pass
  w.ctx.syncRosters();
  w.files.SA.sheets.Results.write(3, 2, 'Jordan S.');
  const d = w.ctx.dashboard_({ class: 'MPR-TEST', key: KEY_A });
  const byId = id => d.recent.filter(x => x.studentId === id).map(x => x.level);
  assert.deepStrictEqual([byId('Saaaaaaaaaaa1'), byId('Saaaaaaaaaaa2'), byId('Saaaaaaaaaaa3')], [[1], [2], [3]]);
  const row = id => d.summary.rows[d.summary.ids.indexOf(id)];
  assert.strictEqual(row('Saaaaaaaaaaa3')[0], 'Taylor B.', 'renamed on the Summary');
  assert.strictEqual(row('Saaaaaaaaaaa2')[2], '–', 'Jordan S. 2 has no Level 1 best (the Level 1 check is Jordan S.\'s)');
  assert.strictEqual(row('Saaaaaaaaaaa1')[2], '8 of 8');
});

/* ============ 11. Class field (hs / college) ============ */
console.log('\n11. Class field: migration, sign-up, approval, endpoints, setField');
const REQ_H17 = ['Received', 'Coach name', 'Coach email', 'Group name', 'Section', 'Location', 'Est. students', 'Access', 'Student names', 'Notes',
  'Class code', 'Approve', 'Status', 'Coach sheet link', 'Title / role', 'Pilot', 'Agreed to terms'];
/** world() plus a Requests tab with the pilot columns (1-17) and one old approved request; Classes as before (9 columns). */
function fieldWorld(reqHeader) {
  const wd = world();
  wd.hub.Requests = [reqHeader || REQ_H17, [new Date('2026-11-01T00:00:00Z'), 'Old Coach', 'old@example.com', 'Old HS', 'Visual', 'Town', 20, 'Email reports', '', '',
    'OHS-VIS', true, 'Approved', 'u', 'Director', 'Yes', 'Yes']];
  return wd;
}
const fw = (opts, wd) => { const w = load(NEW, wd || fieldWorld(), Object.assign({ seed: 7 }, opts)); w.ctx.syncRosters(); return w; };
const stubClassMaking = w => {
  w.ctx.createCoachSheet_ = () => ({ id: 'SN', url: 'https://example.com/new', shareNote: '' });
  w.ctx.writeStartHere_ = () => {}; w.ctx.sendWelcome_ = () => {};
  w.files.SN = { getSheetByName: () => null };
};
const clsRow = (w, code) => w.hub.sheets.Classes.table(10).find(r => r[0] === code);
const SIGNUP = { type: 'signup', pilot: true, agreed: true, coachName: 'Pat Lee', title: 'Director', email: 'pat@example.com',
  groupName: 'Lake View High School', section: 'Visual', location: 'Town, ST', estStudents: '30', notes: '' };

t('migration: adds Field to Requests (18) and Classes (10), existing classes get hs, columns 1-17 / 1-9 untouched', () => {
  const w = fw(); const rq = dump(w.hub.sheets.Requests, 17), cs = dump(w.hub.sheets.Classes, 9);
  w.ctx.migrateFieldColumns();
  assert.strictEqual(w.hub.sheets.Requests.get(1, 18), 'Field');
  assert.strictEqual(w.hub.sheets.Classes.get(1, 10), 'Field');
  assert.deepStrictEqual(['MPR-TEST', 'GVHS-VIS', 'OLD-BAND'].map(c => clsRow(w, c)[9]), ['hs', 'hs', 'hs']);
  assert.strictEqual(dump(w.hub.sheets.Requests, 17), rq); assert.strictEqual(dump(w.hub.sheets.Classes, 9), cs);
  assert.strictEqual(w.hub.sheets.Requests.get(2, 18), undefined, 'old requests are left alone');
  assert.deepStrictEqual(w.logs.filter(l => l[0] === 'migrate'), [['migrate', 'Field: added Requests column 18, Classes column 10; 3 classes set to hs']]);
});
t('migration: safe to re-run; a class already on college keeps it', () => {
  const w = fw(); w.ctx.migrateFieldColumns(); w.hub.sheets.Classes.write(2, 10, 'college');
  const before = dump(w.hub.sheets.Classes, 10); w.ctx.migrateFieldColumns();
  assert.strictEqual(dump(w.hub.sheets.Classes, 10), before);
  assert.match(w.alerts[w.alerts.length - 1], /already there[\s\S]*0 classes/);
});
t('migration: stops (nothing changed) when Requests has no pilot columns yet', () => {
  const w = fw({}, fieldWorld(REQ_H17.slice(0, 14)));
  w.ctx.migrateFieldColumns();
  assert.match(w.alerts[0], /column 15 of Requests[\s\S]*Add pilot columns to Requests/);
  assert.strictEqual(w.hub.sheets.Requests.get(1, 18), undefined); assert.strictEqual(w.hub.sheets.Classes.get(1, 10), undefined);
  assert.strictEqual(clsRow(w, 'MPR-TEST')[9], '');
});
t('migration: stops when a Classes header is not what it expects', () => {
  const w = fw(); w.hub.sheets.Classes.write(1, 3, 'Email');
  w.ctx.migrateFieldColumns();
  assert.match(w.alerts[0], /column 3 of Classes is "Email"/);
  assert.strictEqual(w.hub.sheets.Requests.get(1, 18), undefined, 'Requests untouched too');
});
t('sign-up: field college / hs / winter / missing / toString -> column 18 college / hs / hs / hs / hs', () => {
  const got = ['college', 'hs', 'winter', undefined, 'toString'].map(f => {
    const w = fw(); const b = Object.assign({}, SIGNUP); if (f !== undefined) b.field = f;
    assert.strictEqual(post(w, b).ok, true); return w.hub.sheets.Requests.get(3, 18);
  });
  assert.deepStrictEqual(got, ['college', 'hs', 'hs', 'hs', 'hs']);
});
t('sign-up: columns 1-17 written exactly as before this change (baseline Code.gs from Unity6_Dev)', () => {
  const base = path.join(os.tmpdir(), 'mada-hub-unity6dev.gs');
  fs.writeFileSync(base, execFileSync('git', ['show', 'Unity6_Dev:backend/results-hub/Code.gs'], { cwd: ROOT }));
  const a = load(base, fieldWorld(), { seed: 7 }), b = fw(); a.ctx.syncRosters();
  post(a, Object.assign({}, SIGNUP)); post(b, Object.assign({ field: 'college' }, SIGNUP));
  assert.strictEqual(dump(b.hub.sheets.Requests, 17), dump(a.hub.sheets.Requests, 17));
});
t('sign-up emails: admin alert and confirmation name the field (pilot and older form)', () => {
  const w = fw(); post(w, Object.assign({ field: 'college' }, SIGNUP));
  const [admin, coach] = w.mails;
  assert.ok(admin.htmlBody.includes('<li>Field: College hashes (front hash 32 steps)</li>'), 'admin alert');
  assert.ok(coach.to === 'pat@example.com' && coach.htmlBody.includes('<b>college hashes</b> (the front hash is 32 steps from the front sideline)') &&
    coach.htmlBody.includes('change this any time on your dashboard'), 'confirmation');
  const w2 = fw(); post(w2, Object.assign({}, SIGNUP, { pilot: false, title: '', access: 'email' }));
  assert.ok(w2.mails[0].htmlBody.includes('Field: High school hashes (front hash 28 steps)'));
  assert.ok(w2.mails[1].htmlBody.includes('<b>high school hashes</b> (the front hash is 28 steps'));
});
t('approval copies the request\'s field to Classes column 10 (read leniently; blank -> hs)', () => {
  const got = ['College hashes', '', 'college', 'HS'].map((f, i) => {
    const w = fw(); stubClassMaking(w); post(w, Object.assign({}, SIGNUP));
    w.hub.sheets.Requests.write(3, 18, f);
    w.ctx.approveRequest_(w.hub.sheets.Requests, 3);
    return clsRow(w, w.hub.sheets.Requests.get(3, 11))[9];
  });
  assert.deepStrictEqual(got, ['college', 'hs', 'college', 'hs']);
});
t('MPR > Add class… asks for the field (college; blank -> hs)', () => {
  const run = ans => { const w = fw({ prompts: ['NEW-CLS', 'Coach X', 'x@example.com', ans] }); stubClassMaking(w); w.ctx.addClass(); return w; };
  const w = run('college');
  assert.strictEqual(clsRow(w, 'NEW-CLS')[9], 'college');
  assert.match(w.alerts[w.alerts.length - 1], /NEW-CLS is ready \(college hashes\)/);
  assert.strictEqual(clsRow(run(''), 'NEW-CLS')[9], 'hs');
  const c = fw({ prompts: ['NEW-CLS', 'Coach X', 'x@example.com', null] }); stubClassMaking(c); c.ctx.addClass();
  assert.strictEqual(clsRow(c, 'NEW-CLS'), undefined, 'Cancel on the field prompt adds nothing');
});
t('join, progress, coachcheck and dashboard return the class field (blank -> hs)', () => {
  const w = fw(); w.hub.sheets.Classes.write(2, 10, 'college');
  const code = w.hub.sheets.Students.table(5).find(r => r[0] === 'S111111111111')[3];
  assert.strictEqual(w.ctx.join_({ class: 'MPR-TEST', code }).field, 'college');
  assert.strictEqual(w.ctx.progress_({ class: 'MPR-TEST', student: 'S111111111111' }).field, 'college');
  assert.strictEqual(JSON.stringify(w.ctx.coachCheck_({ class: 'MPR-TEST', key: KEY_A })), JSON.stringify({ ok: true, classCode: 'MPR-TEST', field: 'college' }));
  assert.strictEqual(w.ctx.dashboard_({ class: 'MPR-TEST', key: KEY_A }).field, 'college');
  assert.strictEqual(w.ctx.coachCheck_({ class: 'GVHS-VIS', key: KEY_B }).field, 'hs', 'blank cell');
});
const setF = (w, f, extra) => post(w, Object.assign({ type: 'class', op: 'setField', class: 'MPR-TEST', key: KEY_A, field: f }, extra));
t('setField: hs -> college writes Classes column 10 and logs "field_change MPR-TEST: hs -> college" (no names, no key)', () => {
  const w = fw(); w.ctx.migrateFieldColumns(); const n = w.logs.length;
  assert.deepStrictEqual(setF(w, 'college'), { ok: true, classCode: 'MPR-TEST', field: 'college', changed: true });
  assert.strictEqual(clsRow(w, 'MPR-TEST')[9], 'college');
  assert.deepStrictEqual(w.logs.slice(n), [['field_change', 'MPR-TEST: hs -> college']]);
  assert.ok(!logText(w).includes(KEY_A) && !logText(w).includes('Test Coach'));
  assert.strictEqual(clsRow(w, 'GVHS-VIS')[9], 'hs', 'other classes untouched');
  assert.deepStrictEqual(setF(w, 'hs'), { ok: true, classCode: 'MPR-TEST', field: 'hs', changed: true });
  assert.deepStrictEqual(w.logs[w.logs.length - 1], ['field_change', 'MPR-TEST: college -> hs']);
});
t('setField: the same field again changes and logs nothing (blank cell counts as hs)', () => {
  const w = fw(); const n = w.logs.length;
  assert.deepStrictEqual(setF(w, 'hs'), { ok: true, classCode: 'MPR-TEST', field: 'hs', changed: false });
  assert.strictEqual(w.logs.length, n); assert.strictEqual(clsRow(w, 'MPR-TEST')[9], '');
});
t('setField: wrong key, unknown class, inactive class -> not_found; nothing written', () => {
  const w = fw();
  assert.strictEqual(setF(w, 'college', { key: 'f'.repeat(40) }).error, 'not_found');
  assert.strictEqual(setF(w, 'college', { class: 'NOPE-CLS' }).error, 'not_found');
  assert.strictEqual(setF(w, 'college', { class: 'OLD-BAND', key: 'c'.repeat(40) }).error, 'not_found');
  assert.strictEqual(setF(w, 'college', { key: '' }).error, 'not_found');
  assert.ok(w.hub.sheets.Classes.table(10).slice(1).every(r => r[9] === ''));
});
t('setField: winter, missing, toString, an object -> invalid; nothing written', () => {
  const w = fw();
  ['winter', undefined, 'toString', 'HS', { a: 1 }].forEach(f => assert.strictEqual(setF(w, f).error, 'invalid', String(f)));
  assert.strictEqual(clsRow(w, 'MPR-TEST')[9], '');
});
t('setField: own rate limit (cf:, 10 per 10 min) that leaves the dashboard\'s untouched', () => {
  const w = fw();
  for (let i = 0; i < 10; i++) assert.strictEqual(setF(w, i % 2 ? 'hs' : 'college').ok, true);
  assert.strictEqual(setF(w, 'college').error, 'try_later');
  assert.strictEqual(w.cache.get('d:MPR-TEST'), undefined);
  assert.strictEqual(w.ctx.coachCheck_({ class: 'MPR-TEST', key: KEY_A }).ok, true, 'dashboard and coachcheck still work');
});
t('setField: lock busy -> busy, nothing written; unknown op -> unknown_op', () => {
  const w = fw(); w.lockState.free = false;
  assert.strictEqual(setF(w, 'college').error, 'busy'); assert.strictEqual(clsRow(w, 'MPR-TEST')[9], '');
  w.lockState.free = true;
  assert.strictEqual(post(w, { type: 'class', op: 'rename', class: 'MPR-TEST', key: KEY_A }).error, 'unknown_op');
});
t('results: the field of each check is kept (hs -> High school, college -> College, missing -> High school)', () => {
  const w = fw();
  ['hs', 'college', undefined].forEach((f, i) => assert.strictEqual(post(w, { type: 'result', resultId: 'res-test-000' + i, classCode: 'MPR-TEST',
    studentId: 'S111111111111', level: 1, score: 8, total: 8, passed: true, attempt: i + 1, field: f }).ok, true));
  assert.deepStrictEqual(w.files.SA.sheets.Results.table(10).slice(1).map(r => r[8]), ['High school', 'College', 'High school']);
  assert.deepStrictEqual(w.hub.sheets.Results.table(14).slice(1).map(r => r[13]), ['hs', 'college', 'hs']);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
