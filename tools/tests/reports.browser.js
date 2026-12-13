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
  // set a date input the way a person would (fires change)
  const setDate = (k, which, v) => ev(`(()=>{const i=document.querySelector('[data-act="rep-${which}"][data-key="${k}"]');i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('change',{bubbles:true}));return i.value})()`);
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
  check('status: Next report: Monday, Jan 4 (pilot window)', (await text('#rep-status')) === 'Next report: Monday, Jan 4.', await text('#rep-status'));
  check('pilot class: During my seasons + Off only (no Every week)', JSON.stringify(await ev(`[...document.querySelectorAll('[data-act="rep-mode"]')].map(r=>r.value)`)) === '["seasons","off"]');
  check('During my seasons is chosen', await ev(`document.querySelector('[data-act="rep-mode"][value="seasons"]').checked`));
  const rows = await ev(`[...document.querySelectorAll('.season')].map(s=>{const i=s.querySelectorAll('input');return [i[0].dataset.key,i[0].checked,i[1].value,i[2].value,i[1].disabled]})`);
  check('Winter ticked with Jan 4 – Mar 31; Fall and Summer unticked, dates disabled, preset dates shown', JSON.stringify(rows.map(r => [r[0], r[1], r[2].slice(5), r[3].slice(5), r[4]])) ===
    JSON.stringify([['fall', false, '08-01', '11-30', true], ['winter', true, '01-04', '03-31', false], ['summer', false, '06-01', '08-15', true]]), rows);
  check('winter dates are the coming season (start before end, same school year)', rows[1][2] < rows[1][3] && /^20\d\d-01-04$/.test(rows[1][2]), rows[1]);
  check('hint next to the dates, tied to every date input', (await text('#rep-hint')) === 'Repeats every year (only the month and day are used).' &&
    await ev(`[...document.querySelectorAll('.season input[type=date]')].every(i=>i.getAttribute('aria-describedby')==='rep-hint')`));
  check('date inputs and checkboxes have names (Fall start, …)', await ev(`document.querySelector('[data-act="rep-from"][data-key="fall"]').getAttribute('aria-label')==='Fall start'`));
  check('controls are 44px tall', await ev(`[...document.querySelectorAll('.reports .choice, .season-on, .season input[type=date], [data-act="rep-save"]')].every(x=>x.getBoundingClientRect().height>=44)`));
  await shot('desktop-light-reports', '#rep-h', 760);

  // validation: nothing is sent
  await tick('winter', false); await click('[data-act="rep-save"]');
  check('no season ticked -> "Choose at least one season, or pick Off." (nothing sent)', /Choose at least one season, or pick Off\./.test(await text('#part-r .msg.err')) && await posts() === 0);
  await tick('winter', true); await setDate('winter', 'to', (rows[1][2].slice(0, 4)) + '-01-02');
  await click('[data-act="rep-save"]');
  check('end before start -> error, season marked invalid, focus on its start date', /end date for Winter must be after the start/.test(await text('#part-r .msg.err')) &&
    await ev(`document.querySelector('[data-act="rep-to"][data-key="winter"]').getAttribute('aria-invalid')==='true' && document.activeElement.dataset.key==='winter'`) && await posts() === 0);
  await setDate('winter', 'to', (+rows[1][2].slice(0, 4) + 1) + '-03-31');
  await click('[data-act="rep-save"]');
  check('longer than a year -> error', /Winter can't be longer than a year\./.test(await text('#part-r .msg.err')) && await posts() === 0, await text('#part-r .msg.err'));
  await setDate('winter', 'to', rows[1][3]);
  await tick('fall', false);
  await tick('summer', true);
  await setDate('summer', 'from', '');
  await click('[data-act="rep-save"]');
  check('missing date -> "Pick a start and end date for Summer."', /Pick a start and end date for Summer\./.test(await text('#part-r .msg.err')) && await posts() === 0);
  await shot('desktop-light-reports-error', '#rep-h', 760);

  // edits survive the 2-minute refresh
  await tick('summer', false); await tick('fall', true);
  await setDate('fall', 'from', rows[0][2].slice(0, 4) + '-08-10');
  await ev('load()'); await sleep(900);
  check('unsaved edits survive the auto-refresh', await ev(`document.querySelector('[data-act="rep-on"][data-key="fall"]').checked && document.querySelector('[data-act="rep-from"][data-key="fall"]').value.endsWith('-08-10') && !document.querySelector('[data-act="rep-on"][data-key="summer"]').checked`));

  // save seasons
  await click('[data-act="rep-save"]');
  await until(`!!document.getElementById('rep-msg')`);
  check('Save -> "Saved. Next report: Monday, Jan 4."', (await text('#rep-msg')) === 'Saved. Next report: Monday, Jan 4.', await text('#rep-msg'));
  check('stored as month-days, in season order', (await cell('MPR-TEST')) === '{"fall":["08-10","11-30"],"winter":["01-04","03-31"]}', await cell('MPR-TEST'));
  const body = JSON.parse(await ev('window.__posts[0]'));
  check('the post: op setReports with month-days, the key only as the coach key field', body.op === 'setReports' && body.type === 'class' &&
    JSON.stringify(body.schedule) === '{"fall":["08-10","11-30"],"winter":["01-04","03-31"]}', body);
  check('focus stays on Save', await ev(`document.activeElement.dataset.act==='rep-save'`));
  await ev('load()'); await sleep(900);
  check('after a refresh, the saved seasons show', await ev(`document.querySelector('[data-act="rep-from"][data-key="fall"]').value.endsWith('-08-10') && document.querySelector('[data-act="rep-on"][data-key="winter"]').checked`));

  // off keeps the seasons; busy
  await pick('off');
  check('Off disables the season dates', await ev(`document.querySelector('.seasons').disabled`));
  await mode('busy'); await click('[data-act="rep-save"]');
  await until(`!!document.querySelector('#part-r .msg.err')`);
  check('busy -> "Couldn\'t save right now. Try again in a minute." and the choice is kept', /Couldn't save right now\. Try again in a minute\./.test(await text('#part-r .msg.err')) &&
    await ev(`document.querySelector('[data-act="rep-mode"][value="off"]').checked`));
  await mode('ok'); await click('[data-act="rep-save"]');
  await until(`!!document.getElementById('rep-msg')`);
  check('Off -> "Saved. Weekly reports are off." and status says off', (await text('#rep-msg')) === 'Saved. Weekly reports are off.' && (await text('#rep-status')) === 'Weekly reports are off.');
  check('off keeps the seasons', (await cell('MPR-TEST')) === '{"off":true,"fall":["08-10","11-30"],"winter":["01-04","03-31"]}', await cell('MPR-TEST'));
  await shot('desktop-light-reports-off', '#rep-h', 760);
  await pick('seasons');
  check('back to seasons: the kept seasons are still ticked', await ev(`document.querySelector('[data-act="rep-on"][data-key="fall"]').checked && !document.querySelector('.seasons').disabled`));

  // ---------- dashboard, class that isn't a pilot ----------
  console.log('Dashboard 1280, dark: class that isn\'t a pilot');
  await dash(OTHER, 1280, true);
  check('Every week is offered and chosen (blank cell)', JSON.stringify(await ev(`[...document.querySelectorAll('[data-act="rep-mode"]')].map(r=>r.value+(r.checked?'*':''))`)) === '["seasons","always*","off"]');
  check('status: Next report: Monday, Dec 14', (await text('#rep-status')) === 'Next report: Monday, Dec 14.', await text('#rep-status'));
  check('season dates disabled while Every week is chosen', await ev(`document.querySelector('.seasons').disabled`));
  await shot('desktop-dark-reports-every-week', '#rep-h', 760);
  await pick('seasons'); await tick('fall', true); await click('[data-act="rep-save"]');
  await until(`!!document.getElementById('rep-msg')`);
  check('seasons saved', (await cell('RHS-BAND')) === '{"fall":["08-01","11-30"]}', await cell('RHS-BAND'));
  await pick('always'); await click('[data-act="rep-save"]');
  await until(`/Monday, Dec 14/.test((document.getElementById('rep-msg')||{}).innerText||'')`);
  check('Every week saved: the cell is blank again', (await cell('RHS-BAND')) === '');

  // ---------- 375 ----------
  for (const dark of [false, true]) {
    console.log('Dashboard 375, ' + (dark ? 'dark' : 'light'));
    await cell('MPR-TEST', '');
    await dash(PILOT, 375, dark);
    await tick('fall', true);
    check('no horizontal overflow at 375', await ev(`document.documentElement.scrollWidth<=375`), await ev('document.documentElement.scrollWidth'));
    check('date inputs side by side, under their season name', await ev(`(()=>{const s=document.querySelectorAll('.season')[0],[c,a,b]=[...s.querySelectorAll('.season-on,label.d')].map(x=>x.getBoundingClientRect());return a.top>=c.bottom-1&&Math.abs(a.top-b.top)<2&&b.left>a.left})()`));
    check('controls 44px at 375', await ev(`[...document.querySelectorAll('.reports .choice, .season-on, .season input[type=date], [data-act="rep-save"]')].every(x=>x.getBoundingClientRect().height>=44)`));
    await shot('phone-' + (dark ? 'dark' : 'light') + '-reports', '#rep-h', 1100);
  }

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
