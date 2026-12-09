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
t('skips duplicates in the list and names already on the roster (case/spaces ignored)', () => {
  const w = fresh();
  const r = w.ctx.roster_(req(['Test T.', 'test   t.', 'AVA R.', 'ben t.', 'New N.']));
  assert.deepStrictEqual(r.added.map(x => x.name), ['Test T.', 'New N.']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.skipped)), [{ name: 'test t.', reason: 'duplicate' }, { name: 'AVA R.', reason: 'on_roster' }, { name: 'ben t.', reason: 'on_roster' }]);
});
t('all on roster -> ok, nothing written', () => {
  const w = fresh(); const before = dump(w.files.SA.sheets.Roster, 5);
  const r = w.ctx.roster_(req(['Ava R.']));
  assert.strictEqual(r.ok, true); assert.strictEqual(r.added.length, 0); assert.strictEqual(dump(w.files.SA.sheets.Roster, 5), before);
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
t('unknown op -> unknown_op', () => assert.strictEqual(fresh().ctx.roster_(req([], { op: 'delete' })).error, 'unknown_op'));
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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
