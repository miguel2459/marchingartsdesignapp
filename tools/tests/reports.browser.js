// Weekly reports: the dashboard section and the stop page (docs/reports/stop/), against tools/tests/mock-hub.js.
// Behaviour checks + screenshots (desktop and 375px, light and dark). Needs Node 20+ and Chrome or Edge.
//   node tools/tests/mock-hub.js                     (in one terminal)
//   node --experimental-websocket tools/tests/reports.browser.js [outDir]
// Resets the Report schedule cells it uses, so it can run before or after dashboard.browser.js.
// CHROME=<path> overrides the browser. Screenshots default to <tmp>/mada-reports-shots.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mada-reports-shots'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:8765';
const DASH = (code, key) => BASE + '/coach/dashboard/#class=' + code + '&key=' + key;
const PILOT = DASH('MPR-TEST', 'a'.repeat(40)), OTHER = DASH('RHS-BAND', 'e'.repeat(40));
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra !== undefined && !ok ? '  -> ' + JSON.stringify(extra) : '')); };
const cell = async (code, v) => (await fetch(BASE + '/cell?class=' + code + '&col=11' + (v === undefined ? '' : '&v=' + encodeURIComponent(v)))).text();
const mode = m => fetch(BASE + '/mode?m=' + m);

(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mada-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9334', '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars', 'about:blank']);
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9334/json/list')).json(); if (targets.length) break; } catch (e) {} await sleep(200); }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params) => new Promise(res => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  const until = async (expr, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(100); } return false; };
  const click = sel => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(!b)return false;b.click();return true})()`);
  const text = sel => ev(`(document.querySelector(${JSON.stringify(sel)})||{}).innerText||''`);
  // pick a month and day the way a person would (each fires change); md "MM-DD"
  const setMD = (k, end, md) => ev(`(()=>{const p=document.querySelector('.sp-m[data-sp-key="${k}"][data-sp-end="${end}"]').closest('.sp-pick');
    const m=p.querySelector('.sp-m');m.value=String(+'${md}'.slice(0,2));m.dispatchEvent(new Event('change',{bubbles:true}));
    const d=p.querySelector('.sp-d');d.value=String(+'${md}'.slice(3));d.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`);
  const readMD = (k, end) => ev(`(()=>{const p=document.querySelector('.sp-m[data-sp-key="${k}"][data-sp-end="${end}"]').closest('.sp-pick');
    const z=n=>(n<10?'0':'')+n;return z(+p.querySelector('.sp-m').value)+'-'+z(+p.querySelector('.sp-d').value)})()`);
  const tick = (k, on) => ev(`(()=>{const c=document.querySelector('[data-act="rep-on"][data-key="${k}"]');if(c.checked!==${on})c.click();return c.checked})()`);
  const pick = m => click(`[data-act="rep-mode"][value="${m}"]`);
  const posts = () => ev('window.__posts.length');

  async function open(url, width, dark, ready) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 812 : 900, deviceScaleFactor: width < 500 ? 2 : 1, mobile: width < 500 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url });
    await sleep(300);
    await until(ready);
    await ev(`(()=>{window.__posts=[];const f=window.fetch;window.fetch=(u,o)=>{if(o&&o.method==='POST')window.__posts.push(String(o.body));return f(u,o)};return 1})()`);
    await ev('document.fonts.ready.then(()=>1)');
  }
  const dash = (url, width, dark) => open(url + '&r=' + Math.random(), width, dark, "!!document.querySelector('#part-r .reports')");
  async function shot(name, fromSelector, height) {
    const y = fromSelector ? await ev(`Math.max(0, document.querySelector(${JSON.stringify(fromSelector)}).getBoundingClientRect().top + scrollY - 16)`) : 0;
    const vw = await ev('document.documentElement.clientWidth');
    const h = await ev('document.documentElement.scrollHeight');
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width: vw, height: Math.min(h - y, height || 1200), scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
    console.log('  shot ' + name + '.png');
  }

  await mode('ok'); await cell('MPR-TEST', ''); await cell('RHS-BAND', '');

  // ---------- dashboard, pilot class ----------
  console.log('Dashboard 1280, light: pilot class');
  await dash(PILOT, 1280, false);
  check('section sits after the join links, before the footer links', await ev(`(()=>{const b=document.getElementById('part-b'),r=document.getElementById('part-r'),c=document.getElementById('part-c');
    return !!(b.compareDocumentPosition(r)&Node.DOCUMENT_POSITION_FOLLOWING) && !!(r.compareDocumentPosition(c)&Node.DOCUMENT_POSITION_FOLLOWING) && /lesson/.test(c.innerText)})()`));
  check('status: Next report: Monday, Jan 11 (pilot report weeks)', (await text('#rep-status')) === 'Next report: Monday, Jan 11.', await text('#rep-status'));
  check('two choices: During my seasons + Off (no Every week)', JSON.stringify(await ev(`[...document.querySelectorAll('[data-act="rep-mode"]')].map(r=>r.value)`)) === '["seasons","off"]');
  check('During my seasons is chosen; no "Pick your season" prompt', await ev(`document.querySelector('[data-act="rep-mode"][value="seasons"]').checked && !document.getElementById('rep-prompt')`));
  const rows = await ev(`[...document.querySelectorAll('.season')].map(s=>{const z=n=>(n<10?'0':'')+n,p=s.querySelectorAll('.sp-pick'),md=x=>z(+x.querySelector('.sp-m').value)+'-'+z(+x.querySelector('.sp-d').value);
    return [s.dataset.season,s.querySelector('[data-act="rep-on"]').checked,md(p[0]),md(p[1]),p[0].querySelector('select').disabled]})`);
  check('Winter ticked with Jan 11 – Apr 5; Fall and Summer unticked with preset dates, dropdowns disabled', JSON.stringify(rows) ===
    JSON.stringify([['fall', false, '08-01', '11-30', true], ['winter', true, '01-11', '04-05', false], ['summer', false, '06-01', '08-15', true]]), rows);
  check('Month + Day dropdowns, no date inputs, no year, no "Repeats every year" hint', await ev(`!document.querySelector('#part-r input[type=date]') && document.querySelectorAll('#part-r .sp-m').length===6 &&
    document.querySelectorAll('#part-r .sp-d').length===6 && !/Repeats every year/.test(document.getElementById('part-r').innerText) && !/20\\d\\d/.test(document.querySelector('.seasons').innerText)`));
  check('dropdowns are named (Winter start month / day)', await ev(`document.querySelector('.sp-m[data-sp-key="winter"][data-sp-end="from"]').getAttribute('aria-label')==='Winter start month' &&
    document.querySelector('.sp-d[data-sp-key="winter"][data-sp-end="to"]').getAttribute('aria-label')==='Winter end day'`));
  check('controls are 44px tall', await ev(`[...document.querySelectorAll('.reports .choice, .season-on, .sp-pick select, [data-act="rep-save"]')].every(x=>x.getBoundingClientRect().height>=44)`));
  await shot('desktop-light-reports', '#rep-h', 760);

  // the day list follows the month
  await setMD('winter', 'from', '02-29');
  check('February offers 29 days', await ev(`document.querySelector('.sp-d[data-sp-key="winter"][data-sp-end="from"]').options.length===29`) && (await readMD('winter', 'from')) === '02-29');
  await setMD('winter', 'from', '01-31');
  await ev(`(()=>{const m=document.querySelector('.sp-m[data-sp-key="winter"][data-sp-end="from"]');m.value='4';m.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`);
  check('Jan 31 -> April: the day drops to 30 (April has 30 days)', (await readMD('winter', 'from')) === '04-30' && await ev(`document.querySelector('.sp-d[data-sp-key="winter"][data-sp-end="from"]').options.length===30`));
  check('changing a dropdown keeps focus on it (no re-render)', await ev(`(()=>{const m=document.querySelector('.sp-m[data-sp-key="winter"][data-sp-end="to"]');m.focus();m.value='5';m.dispatchEvent(new Event('change',{bubbles:true}));return document.activeElement===m})()`));
  await setMD('winter', 'from', '11-15'); await setMD('winter', 'to', '02-28');
  check('Nov 15 – Feb 28 shows "Runs into the next year."', !(await ev(`document.getElementById('cross-winter').hidden`)) && (await text('#cross-winter')) === 'Runs into the next year.');
  await setMD('winter', 'from', '01-11'); await setMD('winter', 'to', '04-05');
  check('back to Jan 11 – Apr 5: the note goes away', await ev(`document.getElementById('cross-winter').hidden`));

  // validation: nothing is sent
  await tick('winter', false); await click('[data-act="rep-save"]');
  check('no season ticked -> "Choose at least one season, or pick Off." (nothing sent)', /Choose at least one season, or pick Off\./.test(await text('#part-r .msg.err')) && await posts() === 0);
  await tick('winter', true); await setMD('winter', 'to', '01-11');
  await click('[data-act="rep-save"]');
  check('same start and end -> error, season marked, focus on its end month', /Pick an end date for Winter that isn.t the same day as the start\./.test(await text('#part-r .msg.err')) &&
    await ev(`document.querySelector('.sp-m[data-sp-key="winter"][data-sp-end="to"]').getAttribute('aria-invalid')==='true' && document.activeElement.dataset.spKey==='winter' && document.activeElement.dataset.spEnd==='to'`) && await posts() === 0);
  await shot('desktop-light-reports-error', '#rep-h', 760);
  await setMD('winter', 'to', '04-05');
  check('fixing it clears the mark', await ev(`!document.querySelector('.sp-pick select[aria-invalid]')`));

  // edits survive the 2-minute refresh
  await tick('fall', true); await setMD('fall', 'from', '08-10');
  await ev('load()'); await sleep(900);
  check('unsaved edits survive the auto-refresh', await ev(`document.querySelector('[data-act="rep-on"][data-key="fall"]').checked`) && (await readMD('fall', 'from')) === '08-10');

  // save seasons
  await click('[data-act="rep-save"]');
  await until(`!!document.getElementById('rep-msg')`);
  check('Save -> "Saved. Next report: Monday, Jan 11."', (await text('#rep-msg')) === 'Saved. Next report: Monday, Jan 11.', await text('#rep-msg'));
  check('stored as month-days, in season order', (await cell('MPR-TEST')) === '{"fall":["08-10","11-30"],"winter":["01-11","04-05"]}', await cell('MPR-TEST'));
  const body = JSON.parse(await ev('window.__posts[0]'));
  check('the post: op setReports with month-days', body.op === 'setReports' && body.type === 'class' &&
    JSON.stringify(body.schedule) === '{"fall":["08-10","11-30"],"winter":["01-11","04-05"]}', body);
  check('focus stays on Save', await ev(`document.activeElement.dataset.act==='rep-save'`));
  await ev('load()'); await sleep(900);
  check('after a refresh, the saved seasons show', (await readMD('fall', 'from')) === '08-10' && await ev(`document.querySelector('[data-act="rep-on"][data-key="winter"]').checked`));

  // off keeps the seasons; busy
  await pick('off');
  check('Off disables the season dropdowns', await ev(`document.querySelector('.seasons').disabled`));
  await mode('busy'); await click('[data-act="rep-save"]');
  await until(`!!document.querySelector('#part-r .msg.err')`);
  check('busy -> "Couldn\'t save right now. Try again in a minute." and the choice is kept', /Couldn't save right now\. Try again in a minute\./.test(await text('#part-r .msg.err')) &&
    await ev(`document.querySelector('[data-act="rep-mode"][value="off"]').checked`));
  await mode('ok'); await click('[data-act="rep-save"]');
  await until(`!!document.getElementById('rep-msg')`);
  check('Off -> "Saved. Weekly reports are off." and status says off', (await text('#rep-msg')) === 'Saved. Weekly reports are off.' && (await text('#rep-status')) === 'Weekly reports are off.');
  check('off keeps the seasons', (await cell('MPR-TEST')) === '{"off":true,"fall":["08-10","11-30"],"winter":["01-11","04-05"]}', await cell('MPR-TEST'));
  await shot('desktop-light-reports-off', '#rep-h', 760);
  await pick('seasons');
  check('back to seasons: the kept seasons are still ticked', await ev(`document.querySelector('[data-act="rep-on"][data-key="fall"]').checked && !document.querySelector('.seasons').disabled`));

  // ---------- dashboard, older class on every week (blank schedule, not a pilot) ----------
  console.log('Dashboard 1280, dark: older class still on every week');
  await dash(OTHER, 1280, true);
  check('two choices only; During my seasons chosen', JSON.stringify(await ev(`[...document.querySelectorAll('[data-act="rep-mode"]')].map(r=>r.value+(r.checked?'*':''))`)) === '["seasons*","off"]');
  check('"Pick your season" prompt above the seasons', (await text('#rep-prompt')) === 'Pick your season. Reports go out every Monday until you pick your season.' &&
    await ev(`(()=>{const p=document.getElementById('rep-prompt'),s=document.querySelector('.season');return !!(p.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING)})()`));
  check('no season pre-checked', await ev(`[...document.querySelectorAll('[data-act="rep-on"]')].every(c=>!c.checked)`));
  check('status: Next report: Monday, Dec 14 (still every week)', (await text('#rep-status')) === 'Next report: Monday, Dec 14.', await text('#rep-status'));
  await shot('desktop-dark-reports-pick-season', '#rep-h', 820);
  await click('[data-act="rep-save"]');
  check('Save with no season -> inline message, nothing sent', /Choose at least one season, or pick Off\./.test(await text('#part-r .msg.err')) && await posts() === 0);
  await tick('fall', true); await click('[data-act="rep-save"]');
  await until(`!!document.getElementById('rep-msg')`);
  check('saved: a normal season schedule; the prompt is gone', (await cell('RHS-BAND')) === '{"fall":["08-01","11-30"]}' && await ev(`!document.getElementById('rep-prompt')`), await cell('RHS-BAND'));
  check('status follows the season (next Monday in fall)', /^Saved\. Next report: Monday, Aug 2\.$/.test(await text('#rep-msg')), await text('#rep-msg'));
  await cell('RHS-BAND', '');

  // ---------- 375 ----------
  for (const dark of [false, true]) {
    console.log('Dashboard 375, ' + (dark ? 'dark' : 'light'));
    await cell('MPR-TEST', '');
    await dash(PILOT, 375, dark);
    await tick('fall', true);
    check('no horizontal overflow at 375', await ev(`document.documentElement.scrollWidth<=375`), await ev('document.documentElement.scrollWidth'));
    check('Start and End stacked under the season name, month and day side by side', await ev(`(()=>{const s=document.querySelectorAll('.season')[0],[c,a,b]=[...s.querySelectorAll('.season-on,.sp-end')].map(x=>x.getBoundingClientRect());
      const [m,d]=[...s.querySelectorAll('.sp-end')[0].querySelectorAll('select')].map(x=>x.getBoundingClientRect());return a.top>=c.bottom-1&&b.top>=a.bottom-1&&Math.abs(m.top-d.top)<2&&d.left>m.left})()`));
    check('controls 44px at 375', await ev(`[...document.querySelectorAll('.reports .choice, .season-on, .sp-pick select, [data-act="rep-save"]')].every(x=>x.getBoundingClientRect().height>=44)`));
    await shot('phone-' + (dark ? 'dark' : 'light') + '-reports', '#rep-h', 1300);
  }
  await dash(OTHER, 375, false);
  check('375: the prompt fits', await ev(`document.documentElement.scrollWidth<=375`));
  await shot('phone-light-reports-pick-season', '#rep-h', 1300);

  // ---------- stop page ----------
  console.log('Stop page');
  await cell('MPR-TEST', '{"fall":["08-01","11-30"],"winter":["01-04","03-31"]}');
  const link = await (await fetch(BASE + '/sig?class=MPR-TEST')).text();
  check('stop link: class + 32-character signature, no key', /^\/reports\/stop\/#class=MPR-TEST&sig=[A-Za-z0-9_-]{32}$/.test(link) && !link.includes('a'.repeat(20)), link);
  await open(BASE + link, 1280, false, "!!document.getElementById('h')");
  check('asks first: "Stop weekly reports for MPR-TEST?"', (await text('#h')) === 'Stop weekly reports for MPR-TEST?');
  await sleep(500);
  check('opening the page changes nothing', (await cell('MPR-TEST')) === '{"fall":["08-01","11-30"],"winter":["01-04","03-31"]}');
  check('noindex and no-referrer', await ev(`!!document.querySelector('meta[name=robots][content=noindex]') && !!document.querySelector('meta[name=referrer][content=no-referrer]')`));
  await shot('stop-desktop-light-confirm', null, 700);
  await mode('busy'); await click('button[data-on="false"]');
  await until(`!!document.getElementById('msg').textContent`);
  check('busy -> try again message, button back', /Try again in a minute/.test(await text('#msg')) && await ev(`!document.querySelector('button[data-on]').disabled`));
  await mode('ok'); await click('button[data-on="false"]');
  await until(`/are off/.test(document.getElementById('h').innerText)`);
  check('after the click: "Weekly reports are off for MPR-TEST." + dashboard still works', (await text('#h')) === 'Weekly reports are off for MPR-TEST.' && /Your dashboard still works\./.test(await text('main')));
  check('note about season dates on the dashboard', /season dates/.test(await text('.note')));
  check('focus moves to the new heading', await ev(`document.activeElement.id==='h'`));
  check('off keeps the seasons', (await cell('MPR-TEST')) === '{"off":true,"fall":["08-01","11-30"],"winter":["01-04","03-31"]}', await cell('MPR-TEST'));
  const sent = JSON.parse(await ev('window.__posts[1]'));
  check('the post carries class, sig and on only (never a key)', JSON.stringify(Object.keys(sent).sort()) === '["class","on","op","sig","type"]' && sent.on === false, sent);
  await shot('stop-desktop-light-off', null, 700);
  await click('button[data-on="true"]');
  await until(`/back on/.test(document.getElementById('h').innerText)`);
  check('"Turn them back on" restores the seasons and says when the next one comes', (await cell('MPR-TEST')) === '{"fall":["08-01","11-30"],"winter":["01-04","03-31"]}' &&
    (await text('.lead')) === 'Next report: Monday, Jan 4.', await text('.lead'));
  await shot('stop-desktop-light-on', null, 700);

  const bad = link.replace(/sig=(.)/, (m, c) => 'sig=' + (c === 'A' ? 'B' : 'A'));
  await open(BASE + bad + '&x=1', 375, true, "!!document.getElementById('h')");
  await click('button[data-on="false"]');
  await until(`/isn.t valid/.test(document.getElementById('h').innerText)`);
  check('wrong signature -> "This link isn\'t valid. Reply to any weekly report…"', /Reply to any weekly report and I'll turn them off for you\./.test(await text('main')));
  check('nothing changed', (await cell('MPR-TEST')) === '{"fall":["08-01","11-30"],"winter":["01-04","03-31"]}');
  await open(BASE + '/reports/stop/#class=MPR-TEST', 375, false, "!!document.getElementById('h')");
  check('no signature -> not valid, no button', /isn.t valid/.test(await text('#h')) && await ev(`!document.querySelector('button')`));
  await open(BASE + link + '&y=1', 375, false, "!!document.getElementById('h')");
  check('375: no overflow, button full width and 44px', await ev(`document.documentElement.scrollWidth<=375 && (b=>b.getBoundingClientRect().height>=44 && b.getBoundingClientRect().width>280)(document.querySelector('button[data-on]'))`));
  await shot('stop-phone-light-confirm', null, 812);
  await open(BASE + link + '&z=1', 375, true, "!!document.getElementById('h')");
  await click('button[data-on="false"]'); await until(`/are off/.test(document.getElementById('h').innerText)`);
  await shot('stop-phone-dark-off', null, 812);
  await cell('MPR-TEST', '');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  ws.close(); ch.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
