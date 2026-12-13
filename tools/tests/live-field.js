// Live check of the class field against the deployed hub, on the MPR-TEST class. Run it after deploying Code.gs and
// running MPR > Add Field columns to Requests and Classes (one-time). It changes MPR-TEST's field to college and back to hs.
// The coach key is read from the environment, never from the repo:
//   MPR_TEST_KEY=<MPR-TEST coach key> [MPR_TEST_STUDENT=<a student ID on MPR-TEST>] node tools/tests/live-field.js
// The hub URL is read from docs/coach/dashboard/index.html (RESULTS_URL). Needs Node 18+.
'use strict';
const fs = require('fs');
const path = require('path');

const KEY = (process.env.MPR_TEST_KEY || '').trim();
const STUDENT = (process.env.MPR_TEST_STUDENT || '').trim();
const CLASS = 'MPR-TEST';
if (!KEY) { console.error('Set MPR_TEST_KEY to the MPR-TEST coach key (it stays out of the repo).'); process.exit(2); }
const dash = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'coach', 'dashboard', 'index.html'), 'utf8');
const URL_ = (/const RESULTS_URL = '([^']+)'/.exec(dash) || [])[1];
if (!URL_) { console.error('RESULTS_URL not found in the dashboard page.'); process.exit(2); }

let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (!ok && extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); };
const get = async params => (await fetch(URL_ + '?' + new URLSearchParams(params), { cache: 'no-store' })).json();
const post = async body => (await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })).json();
const setField = field => post({ type: 'class', op: 'setField', class: CLASS, key: KEY, field });

(async () => {
  console.log('Hub: ' + URL_.replace(/\/s\/([^/]{6})[^/]+/, '/s/$1…'));
  let d = await get({ action: 'coachcheck', class: CLASS, key: KEY });
  check('coachcheck ok and returns a field', d.ok && (d.field === 'hs' || d.field === 'college'), d);
  const start = d.field;
  d = await get({ action: 'dashboard', class: CLASS, key: KEY });
  check('dashboard returns the same field', d.ok && d.field === start, { ok: d.ok, field: d.field, error: d.error });

  d = await setField('winter');
  check('setField with an unknown value -> invalid', !d.ok && d.error === 'invalid', d);
  d = await post({ type: 'class', op: 'setField', class: CLASS, key: 'x'.repeat(40), field: 'college' });
  check('setField with a wrong key -> not_found', !d.ok && d.error === 'not_found', d);

  d = await setField('college');
  check('setField college -> ok, field college', d.ok && d.field === 'college' && d.changed === (start !== 'college'), d);
  d = await setField('college');
  check('same value again -> ok, changed: false', d.ok && d.changed === false, d);
  d = await get({ action: 'coachcheck', class: CLASS, key: KEY });
  check('coachcheck now says college', d.ok && d.field === 'college', d);
  if (STUDENT) {
    d = await get({ action: 'progress', class: CLASS, student: STUDENT });
    check('progress (what the lesson reads) says college', d.ok && d.field === 'college', { ok: d.ok, field: d.field, error: d.error });
  } else console.log('  skip progress check (set MPR_TEST_STUDENT to a student ID on MPR-TEST)');

  d = await setField('hs');
  check('back to hs', d.ok && d.field === 'hs' && d.changed === true, d);
  d = await get({ action: 'coachcheck', class: CLASS, key: KEY });
  check('coachcheck says hs', d.ok && d.field === 'hs', d);

  console.log('\nIn the hub Log tab, look for:\n  field_change MPR-TEST: ' + (start === 'college' ? 'college -> hs' : start + ' -> college') +
    (start === 'college' ? '' : '\n  field_change MPR-TEST: college -> hs'));
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
