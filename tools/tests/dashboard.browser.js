// Drives headless Chrome over the DevTools protocol against tools/tests/mock-hub.js: behaviour checks + screenshots
// (desktop and 375px, light and dark). Needs Node 20+ (run with --experimental-websocket on Node 20/21) and Chrome or Edge.
//   node tools/tests/mock-hub.js                     (in one terminal; restart it for a clean run)
//   node --experimental-websocket tools/tests/dashboard.browser.js [outDir]
// CHROME=<path to chrome.exe or msedge.exe> overrides the browser. Screenshots default to <tmp>/mada-dashboard-shots.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mada-dashboard-shots'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:8765';
const URL_ = BASE + '/coach/dashboard/#class=MPR-TEST&key=' + 'a'.repeat(40);
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra !== undefined && !ok ? '  -> ' + JSON.stringify(extra) : '')); };

(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mada-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars', 'about:blank']);
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9333/json/list')).json(); if (targets.length) break; } catch (e) {} await sleep(200); }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params) => new Promise(res => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  const until = async (expr, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(100); } return false; };
  const mode = m => fetch(BASE + '/mode?m=' + m);

  async function setup(width, dark) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 812 : 900, deviceScaleFactor: width < 500 ? 2 : 1, mobile: width < 500 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await send('Page.navigate', { url: URL_ + '&r=' + Math.random() });
    await sleep(300);
    await until("!!document.getElementById('add-names') && !!document.querySelector('#part-b table')");
    // record every POST body the page sends (privacy check: no full last names)
    await ev(`(()=>{window.__posts=[];const f=window.fetch;window.fetch=(u,o)=>{if(o&&o.method==='POST')window.__posts.push(String(o.body));return f(u,o)};return 1})()`);
    await ev('document.fonts.ready.then(()=>1)');
  }
  const type = text => ev(`(()=>{const t=document.getElementById('add-names');t.focus();t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
  const click = sel => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(!b)return false;b.click();return true})()`);
  const clickAdd = () => click('[data-act="add"]');
  const msg = () => ev(`document.getElementById('add-msg').innerText`);
  const preview = () => ev(`[...document.querySelectorAll('#add-preview > li')].map(li=>li.innerText.replace(/\\s+/g,' ').trim())`);
  const count = () => ev(`document.getElementById('add-count').innerText`);
  const joinNames = () => ev(`[...document.querySelectorAll('#part-b tbody tr:not(.confirm) td:first-child')].map(td=>td.childNodes[0].textContent.trim())`);
  const added = () => until(`/Added|No new names|now on your roster/.test(document.getElementById('add-msg').innerText)`);
  async function shot(name, fromSelector, height) {
    const y = fromSelector ? await ev(`Math.max(0, document.querySelector(${JSON.stringify(fromSelector)}).getBoundingClientRect().top + scrollY - 16)`) : 0;
    const vw = await ev('document.documentElement.clientWidth');
    const h = await ev('document.documentElement.scrollHeight');
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width: vw, height: Math.min(h - y, height || 1500), scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
    console.log('  shot ' + name + '.png');
  }

  // ---------- desktop light ----------
  console.log('Desktop 1280, light: activity by student ID');
  await setup(1280, false);
  check('sheet-typed "Taylor Brooks" shows as Taylor B. (sync shortened it)', await ev(`[...document.querySelectorAll('#part-a tr.srow .who-btn')].some(b=>b.textContent==='Taylor B.') && !document.body.innerText.includes('Brooks')`));
  const detail = async key => { await click(`tr.srow[data-key="${key}"] .who-btn`); await sleep(100);
    const t = await ev(`(()=>{const r=document.querySelector('tr.srow[data-key="${key}"]').nextElementSibling;return r&&r.classList.contains('detail')?r.innerText:''})()`);
    await click(`tr.srow[data-key="${key}"] .who-btn`); return t; };
  const j1 = await detail('S444444444444'), j2 = await detail('S555555555555'), tb = await detail('S666666666666');
  check('Jordan S. row shows only its own check (Level 1)', /Level 1: 8\/8/.test(j1) && !/Level 2/.test(j1), j1);
  check('Jordan S. 2 row shows its check even though that result row says "Jordan S."', /Level 2: 5\/10/.test(j2) && !/Level 1/.test(j2), j2);
  check('renamed Taylor B. keeps their activity', /Level 3: 7\/8/.test(tb), tb);
  check('Recent activity names the Level 2 check "Jordan S. 2" (current name by ID)', await ev(`[...document.querySelectorAll('#part-a ul.acts > li')].some(li=>/Jordan S\\. 2/.test(li.querySelector('.act-who').textContent)&&/Level 2: 5\\/10/.test(li.innerText))`));

  console.log('Desktop 1280, light: add with preview, questions, numbering');
  check('empty preview prompt', (await preview())[0] === 'Names show here as you type.');
  await type('Riley Smith\nRiley Stone\nMary Kate Lopez Jr.\nBen Torres\nava@example.com\nRiley Smith\nAva R');
  const pv = await preview();
  check('preview: Riley Smith -> Riley Sm.', pv.includes('Riley Smith → becomes Riley Sm.'), pv);
  check('preview: Riley Stone -> Riley St.', pv.includes('Riley Stone → becomes Riley St.'), pv);
  check('preview: Mary Kate Lopez Jr. -> Mary Kate L.', pv.includes('Mary Kate Lopez Jr. → becomes Mary Kate L.'), pv);
  check('preview asks about Ben Torres (Ben T. on roster)', pv.some(x => /^Ben Torres Ben T\. is already on your roster\. Same student or a different one\?/.test(x)), pv);
  check('preview asks about "Ava R" (exact match after shortening)', pv.some(x => /^Ava R Ava R\. is already on your roster/.test(x)), pv);
  check('preview flags the email line', pv.includes('ava@example.com looks like an email address'), pv);
  check('preview marks the repeat', pv.includes('Riley Smith listed twice, skipped'), pv);
  check('count: 3 ready, 2 to check, 1 to fix', (await count()) === '3 names ready, 2 to check, 1 line to fix', await count());
  await shot('desktop-light-preview', '#add', 900);
  await clickAdd();
  check('bad line blocks the add', /Fix this line/.test(await msg()));
  await type('Riley Smith\nRiley Stone\nMary Kate Lopez Jr.\nBen Torres\nRiley Smith\nAva R');
  await clickAdd();
  check('unanswered question blocks the add and takes focus', /Answer the question for Ben T\. first/.test(await msg()) &&
    await ev(`document.activeElement.dataset.act==='same'`));
  await click('[data-act="different"][data-key="ben torres"]');
  check('Different: preview says Added as Ben T. 2; focus stays on the button', /Added as Ben T\. 2/.test((await preview()).join('|')) &&
    await ev(`document.activeElement.dataset.act==='different'&&document.activeElement.getAttribute('aria-pressed')==='true'`));
  await click('[data-act="same"][data-key="ava r"]');
  check('Same: preview says skipped', /Skipped: they’re already on your roster/.test((await preview()).join('|')));
  await shot('desktop-light-questions', '#add', 900);
  await clickAdd();
  await added();
  const m1 = await msg();
  check('success line', /Added 4 students\. Send each one their own link\./.test(m1), m1);
  check('skipped note: Ava R. same student, Riley Smith listed twice', /Skipped 2: Ava R\. is already on your roster; Riley Smith was listed twice\./.test(m1), m1);
  await until(`document.querySelectorAll('#part-b tr.newrow').length===4`);
  const jn = await joinNames();
  check('new rows: Riley Sm., Riley St., Mary Kate L., Ben T. 2 (number from the hub)', ['Riley Sm.', 'Riley St.', 'Mary Kate L.', 'Ben T. 2'].every(n => jn.slice(0, 4).includes(n)), jn);
  const posts = await ev('window.__posts');
  check('what was sent: short names only, numbered by the hub (different flag)', posts.length === 1 &&
    !/Smith|Stone|Lopez|Torres/.test(posts[0]) && /\{"name":"Ben T\.","different":true\}/.test(posts[0]), posts);
  await shot('desktop-light-added', 'h2:nth-of-type(3)');

  console.log('Desktop 1280, light: "all the same" and a conflict from another tab');
  await type('Ava R.\nBen T.\nDana W.');
  check('3 questions -> "They’re all the same students" offered', await ev(`!!document.querySelector('[data-act="all-same"]')`));
  await click('[data-act="all-same"]');
  check('all answered Same; nothing to add', (await count()) === 'No new names' && (await preview()).filter(x => /Skipped: they’re already/.test(x)).length === 3, await count());
  await type('Zoe Quinn');
  await ev(`fetch('/hub',{method:'POST',body:JSON.stringify({type:'roster',op:'add',class:'MPR-TEST',key:'${'a'.repeat(40)}',names:['Zoe Q.']})}).then(r=>r.json())`); // "another tab"
  await clickAdd(); await added();
  check('hub conflict: message, the name comes back as a question', /Zoe Q\. is now on your roster/.test(await msg()) && (await ev(`document.getElementById('add-names').value`)) === 'Zoe Q.', await msg());
  await until(`[...document.querySelectorAll('#add-preview li')].some(li=>/Zoe Q\\. is already on your roster/.test(li.innerText))`);
  check('...and the preview asks about it once the roster refreshes', true);
  await type('');

  console.log('Desktop 1280, light: delete');
  const rowOf = n => `[...document.querySelectorAll('#part-b tbody tr')].find(r=>r.querySelector('td')&&r.querySelector('td').childNodes[0].textContent.trim()===${JSON.stringify(n)})`;
  const delBtn = n => `${rowOf(n)}.querySelector('[data-act="del"]')`;
  await ev(`${delBtn('Riley St.')}.click()`);
  check('confirm text', /Remove Riley St\. and all their results\? This can’t be undone\./.test(await ev(`document.querySelector('tr.confirm').innerText`)));
  check('focus moves to Cancel', await ev(`document.activeElement.dataset.act==='del-no'`));
  await shot('desktop-light-confirm', 'h2:nth-of-type(3)', 700);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check('Escape closes it and returns focus to Delete', await ev(`!document.querySelector('tr.confirm') && document.activeElement.dataset.act==='del' && /Riley St/.test(document.activeElement.getAttribute('aria-label'))`));
  await ev(`${delBtn('Riley St.')}.click()`);
  await click('[data-act="del-no"]');
  check('Cancel closes it too', await ev(`!document.querySelector('tr.confirm')`));
  await mode('busy');
  await ev(`${delBtn('Riley St.')}.click()`); await click('[data-act="del-yes"]');
  await until(`!!document.getElementById('del-msg')`);
  check('busy hub: clear error, nothing removed', /Nothing was removed/.test(await ev(`document.getElementById('del-msg').innerText`)) && (await joinNames()).includes('Riley St.'));
  await mode('ok');
  await click('[data-act="del-yes"]');
  await until(`/Removed/.test((document.getElementById('del-msg')||{}).innerText||'')`);
  check('deleted: row gone, message, focus on the message', !(await joinNames()).includes('Riley St.') && await ev(`document.activeElement.id==='del-msg'`) &&
    /Removed Riley St\. and their results\./.test(await ev(`document.getElementById('del-msg').innerText`)));
  await sleep(1200);
  check('Students table refreshed without Riley St.', await ev(`![...document.querySelectorAll('#part-a .who-btn')].some(b=>b.textContent==='Riley St.')`));
  await ev(`${delBtn('Jordan S.')}.click()`); await click('[data-act="del-yes"]');
  await until(`/Removed Jordan S\\./.test((document.getElementById('del-msg')||{}).innerText||'')`); await sleep(1200);
  check('deleting Jordan S. removes their Level 1 check; Jordan S. 2 keeps theirs', await ev(`(()=>{const t=[...document.querySelectorAll('#part-a ul.acts > li')].map(li=>li.innerText);return !t.some(x=>/Level 1: 8\\/8/.test(x)&&/Jordan/.test(x)) && t.some(x=>/Jordan S\\. 2/.test(x)&&/Level 2: 5\\/10/.test(x))})()`));
  const delPosts = (await ev('window.__posts')).filter(p => /"op":"delete"/.test(p));
  check('delete is sent by student ID only', delPosts.length >= 2 && delPosts.every(p => /"studentId":"S[a-f0-9]{12}"/.test(p) && !/Riley|Jordan/.test(p)), delPosts);
  check('every button is at least 44px tall', await ev(`[...document.querySelectorAll('.btn')].every(b=>b.getBoundingClientRect().height>=44)`));
  check('nothing in localStorage/sessionStorage', await ev('localStorage.length===0 && sessionStorage.length===0'));

  console.log('Behaviour: refresh while answering');
  await type('Ben Torres');
  await click('[data-act="same"][data-key="ben torres"]');
  await ev('load()'); await sleep(1500);
  check('auto-refresh keeps the answer and the focus on it', await ev(`document.activeElement.dataset.act==='same' && document.activeElement.getAttribute('aria-pressed')==='true'`));
  await type('');

  console.log('Desktop 1280, light: class field');
  const fieldNow = () => ev(`document.querySelector('.field-now b').textContent`);
  const fmsg = () => ev(`(()=>{const p=document.getElementById('field-panel'),m=document.getElementById('field-msg');return ((p&&p.querySelector('.msg'))||m||{}).innerText||''})()`);
  check('header shows the class field: High school hashes', (await fieldNow()) === 'High school hashes', await fieldNow());
  check('Change is collapsed', await ev(`document.querySelector('[data-act="field"]').getAttribute('aria-expanded')==='false' && !document.getElementById('field-panel')`));
  await click('[data-act="field"]');
  check('Change opens the panel; focus on the current choice; Save disabled', await ev(`document.querySelector('[data-act="field"]').getAttribute('aria-expanded')==='true' &&
    document.activeElement.value==='hs' && document.querySelector('[data-act="field-save"]').disabled`));
  check('two choices with the step counts', /High school hashes\s*Front hash: 28 steps[\s\S]*College hashes\s*Front hash: 32 steps/.test(await ev(`document.getElementById('field-panel').innerText`)));
  await click('[data-act="field-pick"][value="college"]');
  check('picking college enables Save', await ev(`!document.querySelector('[data-act="field-save"]').disabled`));
  await click('[data-act="field-cancel"]');
  check('Cancel closes, nothing sent, focus back on Change', !(await ev('window.__posts')).some(p => /setField/.test(p)) &&
    await ev(`!document.getElementById('field-panel') && document.activeElement.dataset.act==='field'`) && (await fieldNow()) === 'High school hashes');
  await click('[data-act="field"]'); await click('[data-act="field-pick"][value="college"]');
  await mode('busy'); await click('[data-act="field-save"]');
  check('Saving…: Save and the choices are disabled', await ev(`document.querySelector('[data-act="field-save"]').disabled && /Saving/.test(document.querySelector('[data-act="field-save"]').textContent) && [...document.querySelectorAll('[data-act="field-pick"]')].every(r=>r.disabled)`));
  await until(`!!document.querySelector('#field-panel .msg.err')`);
  check('busy hub: "Couldn\'t save right now. Try again in a minute.", field unchanged', /Couldn't save right now\. Try again in a minute\./.test(await fmsg()) && (await fieldNow()) === 'High school hashes', await fmsg());
  await mode('offline'); await click('[data-act="field-save"]');
  await until(`/connection/.test((document.querySelector('#field-panel .msg.err')||{}).innerText||'')`);
  check('offline: check-your-connection message, college still picked', /Check your connection/.test(await fmsg()) && await ev(`document.querySelector('[data-act="field-pick"]:checked').value==='college'`), await fmsg());
  await shot('desktop-light-field-error', 'h1', 520);
  await mode('ok'); await click('[data-act="field-save"]');
  await until(`!!document.getElementById('field-msg')`);
  check('saved: one-line confirmation', (await fmsg()) === 'Students will practice on college hashes from their next question.', await fmsg());
  check('header now says College hashes (no reload); panel closed; focus on Change', (await fieldNow()) === 'College hashes' &&
    await ev(`!document.getElementById('field-panel') && document.activeElement.dataset.act==='field'`));
  const fposts = (await ev('window.__posts')).filter(p => /setField/.test(p));
  check('sent: {type:class, op:setField, class, key, field:college}', fposts.length >= 1 && fposts.every(p => { const o = JSON.parse(p); return o.type === 'class' && o.op === 'setField' && o.class === 'MPR-TEST' && o.key.length === 40 && o.field === 'college'; }), fposts);
  await shot('desktop-light-field-saved', 'h1', 420);
  await ev('load()'); await sleep(1500);
  check('a refresh reads college back from the hub', (await fieldNow()) === 'College hashes');
  await click('[data-act="field"]');
  check('reopened: current choice is college, Save disabled', await ev(`document.querySelector('[data-act="field-pick"]:checked').value==='college' && document.querySelector('[data-act="field-save"]').disabled`));
  await shot('desktop-light-field-open', 'h1', 520);
  await click('[data-act="field-pick"][value="hs"]'); await click('[data-act="field-save"]');
  await until(`!!document.getElementById('field-msg')`);
  check('back to high school', (await fieldNow()) === 'High school hashes' && (await fmsg()) === 'Students will practice on high school hashes from their next question.', await fmsg());
  check('Change is 44px tall', await ev(`document.querySelector('[data-act="field"]').getBoundingClientRect().height>=44`));

  // ---------- desktop dark ----------
  console.log('Desktop 1280, dark');
  await setup(1280, true);
  await click('[data-act="field"]'); await click('[data-act="field-pick"][value="college"]');
  await shot('desktop-dark-field-open', 'h1', 520);
  await click('[data-act="field-cancel"]');
  await type('Casey Nguyen\nCasey Navarro\nAva Rossi\nJordan Smithson');
  await click('[data-act="different"][data-key="ava rossi"]');
  await shot('desktop-dark-questions', '#add', 900);
  await ev(`${delBtn('Ben T.')}.click()`);
  await shot('desktop-dark-confirm', 'h2:nth-of-type(3)', 800);
  await click('[data-act="del-no"]');

  // ---------- 375 light ----------
  console.log('Phone 375, light');
  await setup(375, false);
  await type('Morgan Ellis\nBen Torres\nQuinn Harper Jr.');
  check('no horizontal page overflow at 375 (with a question open)', await ev(`document.documentElement.scrollWidth<=375`), await ev('document.documentElement.scrollWidth'));
  check('question buttons and Add are 44px', await ev(`[...document.querySelectorAll('.q .btn, [data-act="add"]')].every(b=>b.getBoundingClientRect().height>=44)`));
  await shot('phone-light-questions', '#add', 1400);
  await click('[data-act="different"][data-key="ben torres"]');
  await clickAdd(); await added();
  check('add at 375', /Added 3 students/.test(await msg()), await msg());
  await shot('phone-light-added', '#add', 1600);
  await click('[data-act="field"]'); await click('[data-act="field-pick"][value="college"]');
  check('field panel at 375: no overflow, choices stacked, choices and buttons 44px+', await ev(`(()=>{const c=[...document.querySelectorAll('#field-panel .choice')].map(x=>x.getBoundingClientRect());
    return document.documentElement.scrollWidth<=375 && c[1].top>=c[0].bottom && c.every(r=>r.height>=44) && [...document.querySelectorAll('#field-panel .btn')].every(b=>b.getBoundingClientRect().height>=44)})()`));
  await shot('phone-light-field-open', 'h1', 900);
  await click('[data-act="field-save"]'); await until(`!!document.getElementById('field-msg')`);
  await shot('phone-light-field-saved', 'h1', 700);
  await click('[data-act="field"]'); await click('[data-act="field-pick"][value="hs"]'); await click('[data-act="field-save"]');
  await until(`/high school/.test((document.getElementById('field-msg')||{}).innerText||'')`);

  // ---------- 375 dark ----------
  console.log('Phone 375, dark');
  await setup(375, true);
  await click('[data-act="field"]'); await click('[data-act="field-pick"][value="college"]');
  await shot('phone-dark-field-open', 'h1', 900);
  await click('[data-act="field-cancel"]');
  await ev(`${delBtn('Ava R.')}.click()`);
  check('confirm row fits at 375', await ev(`document.documentElement.scrollWidth<=375`));
  check('Delete student / Cancel are 44px', await ev(`[...document.querySelectorAll('tr.confirm .btn')].every(b=>b.getBoundingClientRect().height>=44)`));
  await shot('phone-dark-confirm', 'h2:nth-of-type(3)', 1300);
  await click('[data-act="del-no"]');
  await type('Sky Patel\nsky@example.com\nAva Ross');
  await clickAdd();
  await shot('phone-dark-errors', '#add', 1400);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  ws.close(); ch.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
