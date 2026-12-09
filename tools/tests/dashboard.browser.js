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
    await ev('document.fonts.ready.then(()=>1)');
  }
  const type = text => ev(`(()=>{const t=document.getElementById('add-names');t.focus();t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
  const clickAdd = () => ev(`document.querySelector('[data-act="add"]').click()`);
  const msg = () => ev(`document.getElementById('add-msg').innerText`);
  async function shot(name, fromSelector) {
    const y = fromSelector ? await ev(`Math.max(0, document.querySelector(${JSON.stringify(fromSelector)}).getBoundingClientRect().top + scrollY - 16)`) : 0;
    const vw = await ev('document.documentElement.clientWidth');
    const h = await ev('document.documentElement.scrollHeight');
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width: vw, height: Math.min(h - y, 1500), scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
    console.log('  shot ' + name + '.png');
  }

  // ---------- desktop light: success ----------
  console.log('Desktop 1280, light');
  await setup(1280, false);
  check('empty count says "No names yet"', (await ev(`document.getElementById('add-count').innerText`)) === 'No names yet');
  await type("Test T.\nO'Neil K.\nMary-Kate R.\nava   r.\nTest T.\n\nNguyễn T.");
  check('live count: 4 names ready', /4\s*names ready/.test(await ev(`document.getElementById('add-count').innerText`)));
  await clickAdd();
  check('button shows Adding… while sending', (await ev(`document.querySelector('[data-act="add"]').textContent`)) === 'Adding…');
  await until(`/Added/.test(document.getElementById('add-msg').innerText)`);
  const m1 = await msg();
  check('success line', /Added 4 students\. Send each one their own link\./.test(m1), m1);
  check('skipped note (on roster + listed twice)', /Skipped 2: ava r\. is already on your roster; Test T\. was listed twice\./.test(m1), m1);
  check('textarea cleared', (await ev(`document.getElementById('add-names').value`)) === '');
  await until(`document.querySelectorAll('#part-b tr.newrow').length===4`);
  check('4 New rows at the top of the join-links table', await ev(`[...document.querySelectorAll('#part-b tbody tr')].slice(0,4).every(r=>r.classList.contains('newrow'))`));
  check('new rows have Copy buttons', await ev(`[...document.querySelectorAll('#part-b tr.newrow [data-act="copy"]')].length===4`));
  await sleep(1200);
  check('Students table shows them after the background refresh', await ev(`['Test T.',"O'Neil K.",'Mary-Kate R.','Nguyễn T.'].every(n=>[...document.querySelectorAll('#part-a tr.srow')].some(r=>r.dataset.name===n))`));
  check('success line survives the refresh', /Added 4/.test(await msg()));
  check('every button is at least 44px tall', await ev(`[...document.querySelectorAll('.btn')].every(b=>b.getBoundingClientRect().height>=44)`));
  await shot('desktop-light-added', 'h2:nth-of-type(3)');
  await shot('desktop-light-full');

  // ---------- desktop dark: validation errors ----------
  console.log('Desktop 1280, dark');
  await setup(1280, true);
  await type("Zoë Ö.\nava@example.com\n=HYPERLINK(\"x\")\nBen 5551234\nwww.site.com\n<b>Bold</b>");
  await clickAdd();
  const m2 = await msg();
  check('lists each bad line with its reason; nothing sent', /Fix these lines/.test(m2) && /Line 2: “ava@example\.com” looks like an email address/.test(m2) &&
    /Line 3: .*can't start with = \+ - or @/.test(m2) && /Line 4: .*long number/.test(m2) && /Line 5: .*web address/.test(m2) && /Line 6: .*start with a letter/.test(m2), m2);
  check('names escaped (no <b> element injected)', await ev(`!document.querySelector('#add-msg b')`));
  check('textarea marked aria-invalid', (await ev(`document.getElementById('add-names').getAttribute('aria-invalid')`)) === 'true');
  check('text kept so the coach can fix it', /Zoë/.test(await ev(`document.getElementById('add-names').value`)));
  await shot('desktop-dark-errors', '#add');
  await type('Zoë Ö.\nPriya S.');
  await clickAdd();
  await until(`/Added/.test(document.getElementById('add-msg').innerText)`);
  check('fixing the list then adding works; aria-invalid cleared', /Added 2 students/.test(await msg()) && !(await ev(`document.getElementById('add-names').hasAttribute('aria-invalid')`)));
  await shot('desktop-dark-added', 'h2:nth-of-type(3)');

  // ---------- 375 light ----------
  console.log('Phone 375, light');
  await setup(375, false);
  check('no horizontal page overflow at 375', await ev(`document.documentElement.scrollWidth<=375`), await ev('document.documentElement.scrollWidth'));
  check('Add button full width at 375', await ev(`(()=>{const b=document.querySelector('[data-act="add"]').getBoundingClientRect(),t=document.getElementById('add-names').getBoundingClientRect();return Math.abs(b.width-t.width)<2})()`));
  await type('Marcus J.\nSeán Ó.\nD’Andre J.');
  await shot('phone-light-typed', '#add');
  await clickAdd();
  await until(`/Added/.test(document.getElementById('add-msg').innerText)`);
  check('success at 375', /Added 3 students/.test(await msg()));
  await shot('phone-light-added', '#add');

  // ---------- 375 dark ----------
  console.log('Phone 375, dark');
  await setup(375, true);
  await type('Mary- Kate\nx@y.z');
  await clickAdd();
  check('count with only bad lines reads "2 lines to fix"', /^2\s*lines to fix$/.test(await ev(`document.getElementById('add-count').innerText`)), await ev(`document.getElementById('add-count').innerText`));
  await shot('phone-dark-errors', '#add');
  await type('Lena V.');
  await clickAdd();
  await until(`/Added/.test(document.getElementById('add-msg').innerText)`);
  await shot('phone-dark-added', '#add');
  await setup(375, true);
  await shot('phone-dark-full');

  // ---------- behaviour ----------
  console.log('Behaviour');
  await setup(1280, false);
  await type('Half typed N.');
  await ev(`(()=>{const t=document.getElementById('add-names');t.setSelectionRange(4,4);return 1})()`);
  await ev('load()'); await sleep(1500);
  check('auto-refresh keeps typed text, focus and caret', await ev(`(()=>{const t=document.getElementById('add-names');return t.value==='Half typed N.'&&document.activeElement===t&&t.selectionStart===4})()`));
  await type(Array.from({ length: 51 }, (_, i) => 'Kid ' + String.fromCharCode(65 + i % 26) + String.fromCharCode(65 + Math.floor(i / 26)) + '.').join('\n'));
  check('count warns past 50', /51\s*names\. Add up to 50/.test(await ev(`document.getElementById('add-count').innerText`)));
  await clickAdd();
  check('51 names blocked client-side', /You listed 51 names\. Add up to 50 at a time\./.test(await msg()));
  await type('Test T.\nTEST  t.');
  await clickAdd();
  check('all already on roster: no request, clear note', /already on your roster/.test(await msg()) && /No new names to add/.test(await msg()), await msg());
  await type('');
  await clickAdd();
  check('empty box: asks for a name', /Type at least one name/.test(await msg()));
  for (const [m, re] of [['busy', /busy updating\. Nothing was added/], ['limited', /Too many adds/], ['offline', /Couldn't add students right now.*safe to retry/]]) {
    await mode(m);
    await type('Mode ' + m.charAt(0).toUpperCase() + '.');
    await clickAdd();
    await until(`!document.querySelector('[data-act="add"]').disabled && document.getElementById('add-msg').innerText.length>0`);
    check('server ' + m + ' -> clear message, text kept', re.test(await msg()) && /Mode/.test(await ev(`document.getElementById('add-names').value`)), await msg());
  }
  await mode('ok');
  await ev(`(()=>{const k=location.hash.replace(/key=\\w+/,'key='+'f'.repeat(40));history.replaceState(null,'',k);return 1})()`);
  // bad key: re-run page with a wrong key via a direct POST
  const bad = await ev(`fetch('/hub',{method:'POST',body:JSON.stringify({type:'roster',op:'add',class:'MPR-TEST',key:'${'f'.repeat(40)}',names:['X Y.']})}).then(r=>r.json())`);
  check('wrong key -> not_found from the hub', bad.error === 'not_found', bad);
  check('nothing written to localStorage/sessionStorage', await ev('localStorage.length===0 && sessionStorage.length===0'));
  await ev(`(()=>{document.getElementById('add-names').focus();return 1})()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  check('Tab from the box reaches the Add button', await ev(`document.activeElement.dataset.act==='add'`));
  await shot('desktop-light-focus', '#add');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  ws.close(); ch.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
