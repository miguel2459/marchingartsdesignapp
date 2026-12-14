// Class field (hs | college): pilot sign-up choice, the lesson following the class's field, and the hub homepage sample.
// Drives headless Chrome over the DevTools protocol and serves docs/ itself. The hub is stubbed inside the page
// (window.__hub sets its answers; window.__reqs records every request), so nothing is sent anywhere.
//   node --experimental-websocket tools/tests/field.browser.js [outDir]
// CHROME=<path to chrome.exe or msedge.exe> overrides the browser. Screenshots default to <tmp>/mada-field-shots.
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mada-field-shots'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ROOT = path.join(__dirname, '..', '..');
const PORT = 8767, BASE = `http://localhost:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra !== undefined && !ok ? '  -> ' + JSON.stringify(extra) : '')); };

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let u = decodeURIComponent(new URL(req.url, BASE).pathname);
  if (u.endsWith('/')) u += 'index.html';
  const f = path.join(ROOT, 'docs', u);
  let buf = null;
  try { if (f.startsWith(path.join(ROOT, 'docs'))) buf = fs.readFileSync(f); } catch (e) { buf = null; }
  if (!buf) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(u)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(buf);
});

// Runs before each page. Seeded Math.random; a stub hub answering from window.__hub (kept in sessionStorage so a
// reload keeps the same hub); ?setup=<json> seeds localStorage before the page reads it.
const PRELUDE = `(()=>{const q=new URLSearchParams(location.search);
  let a=(+(q.get('seed')||7))>>>0;Math.random=()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
  if(q.get('setup')){localStorage.clear();const s=JSON.parse(q.get('setup'));Object.keys(s).forEach(k=>localStorage.setItem(k,JSON.stringify(s[k])));}
  window.__hub=JSON.parse(sessionStorage.getItem('__hub')||'{"join":"college","progress":"college","coach":"college"}');
  window.__reqs=[];
  const ans=(o)=>Promise.resolve(new Response(JSON.stringify(o),{headers:{'Content-Type':'application/json'}}));
  window.fetch=(u,o)=>{u=String(u);const H=window.__hub;window.__reqs.push({u,body:o&&o.body?String(o.body):''});
    if(H.offline)return Promise.reject(new TypeError('offline (test)'));
    const fld=v=>v===undefined?{}:{field:v};
    if(o&&o.method==='POST'){const b=JSON.parse(o.body);return ans(b.type==='signup'?{ok:true}:{ok:true,resultId:b.resultId});}
    const p=new URL(u).searchParams,act=p.get('action');
    if(act==='join')return ans(Object.assign({ok:true,classCode:p.get('class'),studentId:'S000000000001',name:'Alex R.'},fld(H.join)));
    if(act==='progress')return ans(Object.assign({ok:true,classCode:p.get('class'),best:{},attempts:{},lastSent:null},fld(H.progress)));
    if(act==='coachcheck')return ans(Object.assign({ok:true,classCode:p.get('class')},fld(H.coach)));
    return ans({ok:false,error:'unknown_action'});};})();`;

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mada-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9335', '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars',
    '--disable-gpu', '--force-color-profile=srgb', 'about:blank']);
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9335/json/list')).json(); if (targets.length) break; } catch (e) {} await sleep(200); }
  const pg = targets.find(t => t.type === 'page');
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params) => new Promise(res => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(expr.slice(0, 80) + ' :: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  const until = async (expr, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(80); } return false; };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: PRELUDE });
  async function open(url, width, dark, hub) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 812 : 900, deviceScaleFactor: width < 500 ? 2 : 1, mobile: width < 500 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.navigate', { url: 'about:blank' }); await sleep(100);
    if (hub) { await send('Page.navigate', { url: BASE + '/404.html' }); await sleep(200); await ev(`sessionStorage.setItem('__hub',${JSON.stringify(JSON.stringify(hub))})`); }
    await send('Page.navigate', { url: BASE + url });
    await until(`document.readyState==='complete'`);
    await ev('document.fonts.ready.then(()=>1)');
  }
  async function shot(name, fromSelector, height) {
    const y = fromSelector ? await ev(`Math.max(0, document.querySelector(${JSON.stringify(fromSelector)}).getBoundingClientRect().top + scrollY - 16)`) : 0;
    const vw = await ev('document.documentElement.clientWidth');
    const h = await ev('document.documentElement.scrollHeight');
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width: vw, height: Math.min(h - y, height || 1200), scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
    console.log('  shot ' + name + '.png');
  }
  const click = sel => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(!b)return false;b.click();return true})()`);

  // ---------------- pilot sign-up ----------------
  for (const [w, dark] of [[1280, false], [375, false], [375, true]]) {
    console.log(`Pilot ${w}${dark ? ', dark' : ''}`);
    await open('/pilot/', w, dark, {});
    if (w === 1280 && !dark) {
      check('field question after Section, high school checked by default', await ev(`(()=>{const f=document.getElementById('field');return f.previousElementSibling.querySelector('#section')!==null &&
        f.querySelector('legend').textContent==='Which field do your students march on?' && document.querySelector('input[name="field"]:checked').value==='hs'})()`));
      check('hint text, tied to the group with aria-describedby', await ev(`document.getElementById('field').getAttribute('aria-describedby')==='field-hint' &&
        document.getElementById('field-hint').textContent==='The front hash is 28 steps from the front sideline on high school hashes, 32 on college. You can change it later on your dashboard.'`));
      check('choices side by side on desktop', await ev(`(()=>{const c=[...document.querySelectorAll('#field .choice')].map(x=>x.getBoundingClientRect());return Math.abs(c[0].top-c[1].top)<1&&c[1].left>c[0].right})()`));
    } else {
      check('choices stacked at 375, no overflow', await ev(`(()=>{const c=[...document.querySelectorAll('#field .choice')].map(x=>x.getBoundingClientRect());return c[1].top>=c[0].bottom&&document.documentElement.scrollWidth<=375})()`));
    }
    check('choices are 44px+ tall', await ev(`[...document.querySelectorAll('#field .choice')].every(c=>c.getBoundingClientRect().height>=44)`));
    if (w === 375 && dark) await click('input[name="field"][value="college"]');
    await shot(`pilot-${w}${dark ? '-dark' : ''}`, '#section', 520);
  }
  const fill = `(()=>{const set=(i,v)=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};
    set('coachName','Sam Rivera');set('title','Director');set('email','coach@example.com');set('groupName','Example High School');
    set('section','Visual');set('location','Austin, TX');set('estStudents','40');document.getElementById('agreed').checked=true;return 1})()`;
  const submitted = async () => { await click('#submitBtn'); await until(`window.__reqs.some(r=>r.body)`); return JSON.parse((await ev(`window.__reqs.find(r=>r.body).body`))); };
  await open('/pilot/', 1280, false, {}); await ev(fill);
  let pl = await submitted();
  check('default sign-up sends field: hs', pl.type === 'signup' && pl.field === 'hs', pl);
  await open('/pilot/', 1280, false, {}); await ev(fill); await click('input[name="field"][value="college"]');
  pl = await submitted();
  check('choosing college sends field: college', pl.field === 'college', pl);
  await open('/pilot/', 1280, false, {}); await ev(fill + `;document.querySelectorAll('input[name="field"]').forEach(r=>r.checked=false)`);
  await click('#submitBtn'); await sleep(200);
  check('no choice (not possible by hand): error, focus on the first choice, nothing sent', await ev(`document.getElementById('field-err').textContent==='Please choose a field.' &&
    document.activeElement.name==='field' && !window.__reqs.length`));
  await click('input[name="field"][value="hs"]');
  check('picking one clears the error', await ev(`document.getElementById('field-err').textContent===''`));

  // ---------------- pilot sign-up: report seasons ----------------
  console.log('Pilot sign-up: report seasons');
  const md = (k, end) => ev(`(()=>{const p=document.querySelector('.sp-m[data-sp-key="${k}"][data-sp-end="${end}"]').closest('.sp-pick'),z=n=>(n<10?'0':'')+n;
    return z(+p.querySelector('.sp-m').value)+'-'+z(+p.querySelector('.sp-d').value)})()`);
  const setMD = (k, end, v) => ev(`(()=>{const p=document.querySelector('.sp-m[data-sp-key="${k}"][data-sp-end="${end}"]').closest('.sp-pick');
    const m=p.querySelector('.sp-m');m.value=String(+'${v}'.slice(0,2));m.dispatchEvent(new Event('change',{bubbles:true}));
    const d=p.querySelector('.sp-d');d.value=String(+'${v}'.slice(3));d.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`);
  await open('/pilot/', 1280, false, {});
  check('"When do your students practice?" after the field question, with the helper line', await ev(`(()=>{const s=document.getElementById('seasons');
    return s.previousElementSibling.id==='field' && s.querySelector('legend').textContent==='When do your students practice?' && s.getAttribute('aria-describedby')==='seasons-hint' &&
    document.getElementById('seasons-hint').textContent==='Weekly reports come on Mondays between these dates. You can change them on your dashboard.'})()`));
  check('Fall / Winter / Summer; only Winter checked, Jan 11 – Apr 5; others prefilled from the presets and disabled', JSON.stringify(await ev(`[...document.querySelectorAll('#seasonRows .season')].map(r=>[r.dataset.season,r.querySelector('input[type=checkbox]').checked,r.querySelector('select').disabled])`)) ===
    JSON.stringify([['fall', false, true], ['winter', true, false], ['summer', false, true]]) &&
    JSON.stringify([await md('winter', 'from'), await md('winter', 'to'), await md('fall', 'from'), await md('fall', 'to'), await md('summer', 'from'), await md('summer', 'to')]) ===
    JSON.stringify(['01-11', '04-05', '08-01', '11-30', '06-01', '08-15']));
  check('no Winter note while Winter is checked', (await ev(`document.getElementById('winter-note').textContent`)) === '');
  check('dropdowns and checkboxes 44px', await ev(`[...document.querySelectorAll('#seasons .season-on, #seasons select')].every(x=>x.getBoundingClientRect().height>=44)`));
  await shot('pilot-seasons-1280', '#seasons', 520);
  await click('#season-winter');
  check('Winter unchecked -> "You won\'t get weekly reports during the pilot (Jan 11 – Apr 5)."', (await ev(`document.getElementById('winter-note').textContent`)) ===
    'You won\u2019t get weekly reports during the pilot (Jan 11 \u2013 Apr 5).' && await ev(`document.querySelector('.sp-m[data-sp-key="winter"]').disabled`));
  await ev(fill); await click('#submitBtn'); await sleep(200);
  check('no season -> "Please choose at least one season.", focus on Fall, nothing sent', await ev(`document.getElementById('seasons-err').textContent==='Please choose at least one season.' &&
    document.activeElement.id==='season-fall' && !window.__reqs.length`));
  await shot('pilot-seasons-error-1280', '#seasons', 560);
  await click('#season-fall');
  check('ticking a season clears the error and enables its dropdowns', await ev(`document.getElementById('seasons-err').textContent==='' && !document.querySelector('.sp-m[data-sp-key="fall"]').disabled`));
  await setMD('fall', 'to', '08-01'); await click('#submitBtn'); await sleep(200);
  check('same start and end -> error naming the season, focus on its end month, nothing sent', /Pick an end date for Fall that isn.t the same day as the start\./.test(await ev(`document.getElementById('seasons-err').textContent`)) &&
    await ev(`document.activeElement.dataset.spKey==='fall' && document.activeElement.dataset.spEnd==='to' && !window.__reqs.length`));
  await setMD('fall', 'from', '11-15'); await setMD('fall', 'to', '02-28');
  check('Nov 15 – Feb 28 -> "Runs into the next year."', await ev(`!document.getElementById('cross-fall').hidden`));
  await setMD('summer', 'from', '02-29');
  check('February offers 29 days', await ev(`document.querySelector('.sp-d[data-sp-key="summer"][data-sp-end="from"]').options.length===29`));
  await click('#season-winter');
  check('Winter checked again: the note goes away', (await ev(`document.getElementById('winter-note').textContent`)) === '');
  pl = await submitted();
  check('payload: schedule with the checked seasons as month-days', JSON.stringify(pl.schedule) === '{"fall":["11-15","02-28"],"winter":["01-11","04-05"]}', pl.schedule);
  await open('/pilot/', 1280, false, {}); await ev(fill);
  pl = await submitted();
  check('default payload: schedule {winter: [01-11, 04-05]}', JSON.stringify(pl.schedule) === '{"winter":["01-11","04-05"]}', pl.schedule);
  for (const dark of [false, true]) {
    await open('/pilot/', 375, dark, {});
    await click('#season-fall'); await click('#season-winter');
    check(`375${dark ? ' dark' : ''}: no overflow; Start and End stacked; month and day side by side`, await ev(`(()=>{const r=document.querySelector('.season[data-season="fall"]'),[a,b]=[...r.querySelectorAll('.sp-end')].map(x=>x.getBoundingClientRect());
      const [m,d]=[...r.querySelectorAll('.sp-end')[0].querySelectorAll('select')].map(x=>x.getBoundingClientRect());
      return document.documentElement.scrollWidth<=375&&b.top>=a.bottom-1&&Math.abs(m.top-d.top)<2&&d.left>m.left})()`));
    await shot('pilot-seasons-375' + (dark ? '-dark' : ''), '#seasons', 900);
  }

  // ---------------- lesson ----------------
  const L = '/lessons/field-reading/';
  const qField = `(quiz&&quiz.q&&quiz.q.hash)`;
  const hashY = `(()=>{const h=document.querySelector('#app .fig .hashline');return h?-(+h.getAttribute('y1')):null})()`;
  // Level 1 question 1 is a spot on the field; Next until a question draws a field
  const nextWithField = async () => { for (let i = 0; i < 8; i++) { if (await ev(`!!document.querySelector('#app .fig .hashline')`)) return true;
    await ev(`(()=>{document.querySelector('[data-act="answer"][data-i="'+quiz.q.correct+'"]').click();document.getElementById('nextBtn').click();return 1})()`); } return false; };
  // the lesson's Learn is finished first (the Practice tab is locked until it is): saved place at the end of the deck
  const goPractice = async n => { await ev(`(S.learn[${n}]={at:99,far:99},go({name:'level',n:${n},tab:'practice'}))`); await click('[data-act="begin"]'); await until(`!!document.querySelector('[data-act="answer"]')`); };

  console.log('Lesson: join a college class');
  await open(L + '?class=TEST-01&code=ABCDE', 1280, false, { join: 'college', progress: 'college' });
  await until(`!!localStorage.getItem('mpr-class-v1')`);
  await sleep(300);
  check('join saves the class field in mpr-class-v1', JSON.parse(await ev(`localStorage.getItem('mpr-class-v1')`)).field === 'college');
  check('the lesson uses it: S.hash college, H() 32', await ev(`S.hash==='college' && H()===32`));
  check('footer field selector is gone; Reset progress is hidden for students', await ev(`!document.getElementById('hashSel') && !document.querySelector('.foot select') && document.getElementById('resetBtn').hidden`));
  check('progress was asked for on join', await ev(`window.__reqs.some(r=>/action=progress/.test(r.u))`));
  await shot('lesson-footer-1280', '.foot', 200);
  await goPractice(1);
  check('a question draws the front hash at 32 steps', (await nextWithField()) && (await ev(hashY)) === 32 && (await ev(qField)) === 'college', await ev(hashY));
  await shot('lesson-question-college-1280', '#app', 760);

  console.log('Lesson: the coach switches the class to high school mid-check');
  await ev(`(window.__hub.progress='hs',1)`);
  const progCount = () => ev(`window.__reqs.filter(r=>/action=progress/.test(r.u)).length`);
  const before = await progCount();
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`); await sleep(200);
  check('back on the tab within 5 minutes: no new progress request', (await progCount()) === before);
  await ev(`(lastProgress=Date.now()-5*60*1000-1,1)`);
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`S.hash==='hs'`);
  check('after 5 minutes: progress asked again; class field now hs', (await progCount()) === before + 1 && await ev(`JSON.parse(localStorage.getItem('mpr-class-v1')).field==='hs'`));
  check('the question on screen keeps its field (hash still at 32)', (await ev(hashY)) === 32 && (await ev(qField)) === 'college' && await ev('H()===32'));
  await ev(`document.querySelector('[data-act="answer"][data-i="'+quiz.q.correct+'"]').click()`);
  check('...also after answering it', (await ev(hashY)) === 32 && await ev(`!!document.querySelector('.fb')`));
  await click('#nextBtn');
  check('the next question is made on high school hashes', (await ev(qField)) === 'hs' && await ev('H()===28'));
  await nextWithField();
  check('...and draws the hash at 28 steps', (await ev(hashY)) === 28, await ev(hashY));
  await shot('lesson-question-hs-1280', '#app', 760);
  check('the Learn tab uses the class field', await ev(`(document.querySelector('[data-act="tab"][data-tab="learn"]').click(),H()===28)`));
  await click('[data-act="tab"][data-tab="practice"]');
  check('back on the Practice tab: the question keeps its own field', (await ev('H()')) === (await ev(`({hs:28,college:32})[quiz.q.hash]`)));
  // finish the check: questions so far were college then hs; the rest are hs -> reports hs
  for (let i = 0; i < 12 && await ev(`!quiz.done`); i++) await ev(`(()=>{const a=document.querySelector('[data-act="answer"][data-i="'+quiz.q.correct+'"]');if(a)a.click();document.getElementById('nextBtn').click();return 1})()`);
  await until(`window.__reqs.some(r=>/"type":"result"/.test(r.body))`);
  const res1 = JSON.parse(await ev(`window.__reqs.filter(r=>/"type":"result"/.test(r.body)).pop().body`));
  const fields1 = await ev('quiz.fields');
  check('the result reports the field most questions used (' + fields1.filter(f => f === 'college').length + ' college, ' + fields1.filter(f => f === 'hs').length + ' hs -> hs)', res1.field === 'hs' && res1.level === 1, res1);
  check('majority rule: 2 college / 1 hs -> college; tie -> last question\'s field', await ev(`checkField({fields:['college','hs','college']})==='college' && checkField({fields:['college','hs']})==='hs' &&
    checkField({fields:['hs','college']})==='college' && checkField({fields:['hs','college','college','hs']})==='hs' && checkField({fields:[]})===S.hash`));

  console.log('Lesson: missing or unknown field -> high school');
  await open(L + '?class=TEST-02&code=ABCDE', 1280, false, { progress: undefined });
  await until(`!!localStorage.getItem('mpr-class-v1')`); await sleep(300);
  check('join without a field: hs', JSON.parse(await ev(`localStorage.getItem('mpr-class-v1')`)).field === 'hs' && await ev(`S.hash==='hs'`));
  const old = { 'mpr-class-v1': { classCode: 'TEST-01', studentId: 'S000000000001', name: 'Alex R.', joinedAt: '2026-01-01T00:00:00Z' },
    'cb-lesson-v1': { name: '', hash: 'college', grid: true, best: { 1: 8 }, unlocked: 2, owner: 'S000000000001' } };
  await open(L + '?setup=' + encodeURIComponent(JSON.stringify(old)), 1280, false, { offline: true });
  await sleep(400);
  check('a student joined before this change, offline: the old saved college setting is ignored -> hs', await ev(`S.hash==='hs' && H()===28`));
  await open(L + '?setup=' + encodeURIComponent(JSON.stringify(old)), 1280, false, { progress: 'college' });
  await until(`S.hash==='college'`);
  check('...and picks up the class field from progress once online', await ev(`JSON.parse(localStorage.getItem('mpr-class-v1')).field==='college' && H()===32`));
  await open(L + '?setup=' + encodeURIComponent(JSON.stringify(old)), 1280, false, { progress: 'winter' });
  await sleep(500);
  check('an unknown field from the hub -> hs', await ev(`S.hash==='hs' && JSON.parse(localStorage.getItem('mpr-class-v1')).field==='hs'`));

  console.log('Lesson: coach preview');
  await open(L + '?setup=%7B%7D#coachclass=TEST-01&coachkey=' + 'b'.repeat(40), 1280, false, { coach: 'college' }); // empty storage
  await until(`PREVIEW===true`);
  check('preview uses coachcheck\'s field (college)', await ev(`S.hash==='college' && H()===32`));
  await goPractice(1);
  check('preview questions are on college hashes', (await nextWithField()) && (await ev(hashY)) === 32);
  check('preview saves nothing (no class, no college setting stored)', await ev(`!localStorage.getItem('mpr-class-v1') && !/college/.test(localStorage.getItem('cb-lesson-v1')||'')`));
  {
    const before = await ev(`JSON.stringify(Object.entries(localStorage))`);
    const shown = await ev(`!document.getElementById('resetBtn').hidden`);
    await ev(`(document.getElementById('resetBtn').click(),document.getElementById('resetBtn').click(),1)`); await sleep(100);
    check('coach preview: Reset progress shows, and using it leaves storage untouched', shown && before === await ev(`JSON.stringify(Object.entries(localStorage))`) && await ev(`PREVIEW===true`), before);
  }
  await open(L + '#coachclass=TEST-01&coachkey=' + 'b'.repeat(40), 1280, false, { coach: undefined });
  await until(`PREVIEW===true`);
  check('preview with no field: hs', await ev(`S.hash==='hs' && H()===28`));

  console.log('Lesson at 375');
  await open(L + '?class=TEST-01&code=ABCDE', 375, false, { join: 'hs', progress: 'hs' });
  await until(`!!localStorage.getItem('mpr-class-v1')`); await sleep(300);
  check('footer at 375: no selector, no overflow', await ev(`!document.querySelector('.foot select') && document.documentElement.scrollWidth<=375`));
  await shot('lesson-footer-375', '.foot', 200);

  console.log('Demo stays high school');
  await open('/try/', 1280, false, {});
  check('demo has no field selector and uses 28 steps', await ev(`!document.querySelector('select') && H()===28`));

  console.log('Hub homepage sample: high school hashes');
  for (const [w, dark] of [[1280, false], [375, false]]) {
    await open('/', w, dark, {});
    await ev(`document.getElementById('ph-field').scrollIntoView({block:'center'})`); await sleep(200);
    const info = await ev(`(()=>{const h=document.querySelector('#ph-field .hashline');const lab=document.querySelector('#ph-field svg').getAttribute('aria-label');
      return {hash:-(+h.getAttribute('y1')),note:document.querySelector('.fnote').textContent,lab}})()`);
    check(`homepage ${w}: hash at 28, note says 28 steps`, info.hash === 28 && info.note === 'Front sideline: 28 steps in front of the hash (not shown).', info);
    check(`homepage ${w}: start is 4 in front, end 4 behind (figure label)`, /4 steps in front of the front hash/.test(info.lab) && /4 steps behind the fron/.test(info.lab), info.lab);
    await click('#ph-opts button:nth-child(2)'); await sleep(300);
    const dots = await ev(`[...document.querySelectorAll('#ph-field .dot')].map(g=>{const p=g.querySelector('path').getAttribute('d');const m=/M([-\\d.]+),([-\\d.]+)/.exec(p);return [g.getAttribute('class'),Math.round(+m[1]+0.42),Math.round(-(+m[2])-0.42)]})`);
    check(`homepage ${w}: Start (50,24), End (62,32), count 4 at (53,26)`, JSON.stringify(dots.map(d => d.slice(1))) === JSON.stringify([[50, 24], [62, 32], [53, 26]]), dots);
    await shot(`home-sample-${w}`, '.lc-body', w < 500 ? 1400 : 700);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  ws.close(); ch.kill(); server.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
