// Demo calculator: behaviour checks, no-scroll fit measurements, the lesson before/after comparison, and screenshots.
// Drives headless Chrome over the DevTools protocol. Serves docs/ itself; /__before/... serves the same file from git
// (default ref Unity6_Dev) so the lesson and the demo can be compared with the version before this branch.
//   node --experimental-websocket tools/tests/demo-calc.browser.js [outDir] [--base <git ref>]
// CHROME=<path to chrome.exe or msedge.exe> overrides the browser. Screenshots default to <tmp>/mada-calc-shots.
// Math.random is seeded (?seed=N) so the before and after pages draw the same questions. Nothing is sent anywhere:
// fetch is stubbed to fail, as if offline.
'use strict';
const { spawn, execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const bi = args.indexOf('--base');
const BASE_REF = bi >= 0 ? args.splice(bi, 2)[1] : 'Unity6_Dev';
const OUT = path.resolve(args[0] || path.join(os.tmpdir(), 'mada-calc-shots'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ROOT = path.join(__dirname, '..', '..');
const PORT = 8766, BASE = `http://localhost:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Minimal PNG decoder (8-bit RGB/RGBA, not interlaced: what Chrome writes) for pixel comparisons.
function pngPixels(buf) {
  const zlib = require('zlib'); let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) { const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); p += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(w * h * bpp), st = w * bpp;
  for (let y = 0; y < h; y++) { const f = raw[y * (st + 1)], src = raw.subarray(y * (st + 1) + 1, (y + 1) * (st + 1)), o = y * st;
    for (let x = 0; x < st; x++) { const a = x >= bpp ? out[o + x - bpp] : 0, b = y ? out[o - st + x] : 0, c = x >= bpp && y ? out[o - st + x - bpp] : 0;
      let v = src[x]; if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + x] = v & 255; } }
  return { w, h, bpp, px: out };
}
// Pixels that differ between two screenshots, and where.
function pixelDiff(b1, b2) { const A = pngPixels(b1), B = pngPixels(b2); if (A.w !== B.w || A.h !== B.h) return { n: -1, size: [A.w, A.h, B.w, B.h] };
  let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < A.w * A.h; i++) for (let c = 0; c < 3; c++) if (A.px[i * A.bpp + c] !== B.px[i * B.bpp + c]) { n++; const x = i % A.w, y = (i / A.w) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); break; }
  return { n, box: n ? [x0, y0, x1, y1] : null }; }
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra !== undefined && !ok ? '  -> ' + JSON.stringify(extra) : '')); };

// ---------- static server ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let u = decodeURIComponent(new URL(req.url, BASE).pathname), before = false;
  if (u.startsWith('/__before/')) { before = true; u = u.slice('/__before'.length); }
  if (u.endsWith('/')) u += 'index.html';
  let buf = null;
  try {
    if (before) buf = execFileSync('git', ['show', `${BASE_REF}:docs${u}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
    else { const f = path.join(ROOT, 'docs', u); if (f.startsWith(path.join(ROOT, 'docs'))) buf = fs.readFileSync(f); }
  } catch (e) { buf = null; }
  if (!buf) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(u)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(buf);
});

// Seeded Math.random, no network, and (for the lesson) a joined class with Levels 1-4 open. Animations frozen for the comparison.
const PRELUDE = `(()=>{const q=new URLSearchParams(location.search);const sd=q.get('seed');
  if(sd!==null){let a=+sd>>>0;Math.random=()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  window.fetch=()=>Promise.reject(new TypeError('offline (test)'));
  if(q.get('freeze')){window.requestAnimationFrame=()=>0;}
  if(location.pathname.includes('/lessons/')){localStorage.clear();
    localStorage.setItem('mpr-class-v1',JSON.stringify({classCode:'TEST-01',studentId:'S000000000001',name:'Alex R.',field:'college',joinedAt:'2026-01-01T00:00:00Z'}));
    localStorage.setItem('cb-lesson-v1',JSON.stringify({name:'',hash:'college',grid:true,best:{1:8,2:10,3:10},unlocked:4,owner:'S000000000001',l2v:2,l3v:3}));}
  if(location.pathname.includes('/try/'))localStorage.removeItem('mpr-demo-v1');})();`;

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mada-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9334', '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars',
    // software rendering, one raster thread: the same page gives the same pixels (GPU raster differed run to run)
    '--disable-gpu', '--disable-gpu-rasterization', '--num-raster-threads=1', '--force-color-profile=srgb', '--disable-lcd-text', '--run-all-compositor-stages-before-draw', 'about:blank']);
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9334/json/list')).json(); if (targets.length) break; } catch (e) {} await sleep(200); }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params) => new Promise(res => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500)); return r.result.result.value; };
  const until = async (expr, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(60); } return false; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: PRELUDE });
  const errors = [];
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text); });

  let cur = { w: 0, h: 0, touch: false };
  async function viewport(w, h, dark, touch) {
    cur = { w, h, touch: !!touch };
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: touch ? 2 : 1, mobile: !!touch });
    await send('Emulation.setTouchEmulationEnabled', { enabled: !!touch, maxTouchPoints: touch ? 5 : 0 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  }
  async function load(url) {
    await send('Page.navigate', { url: BASE + url });
    await sleep(150);
    await until(`document.readyState==='complete'&&!!document.getElementById('app')&&document.getElementById('app').children.length>0`);
    await ev('document.fonts.ready.then(()=>1)'); await sleep(80);
  }
  async function shot(name, full) {
    if (name) await sleep(300); // let short UI states (a key's 110 ms press flash) finish
    const p = { format: 'png' };
    if (full) { const w = await ev('document.documentElement.clientWidth'), h = await ev('document.documentElement.scrollHeight'); Object.assign(p, { captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }); }
    const r = await send('Page.captureScreenshot', p);
    const buf = Buffer.from(r.result.data, 'base64');
    if (name) { fs.writeFileSync(path.join(OUT, name + '.png'), buf); console.log('  shot ' + name + '.png'); }
    return buf;
  }
  // input
  const rect = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2,r:r.right,b:r.bottom}})()`);
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons: buttons || 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  async function clickAt(x, y) { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y); await sleep(40); }
  async function clickSel(sel) { const r = await rect(sel); if (!r) throw new Error('no element ' + sel); await clickAt(r.cx, r.cy); }
  async function drag(x, y, x2, y2) { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1);
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x + (x2 - x) * i / 8, y + (y2 - y) * i / 8, 1);
    await mouse('mouseReleased', x2, y2); await sleep(40); }
  const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  async function tap(x, y) { await touch('touchStart', x, y); await sleep(30); await touch('touchEnd'); await sleep(120); }
  async function tapSel(sel) { const r = await rect(sel); if (!r) throw new Error('no element ' + sel); await tap(r.cx, r.cy); }
  async function swipe(x, y, x2, y2) { await touch('touchStart', x, y); for (let i = 1; i <= 8; i++) { await touch('touchMove', x + (x2 - x) * i / 8, y + (y2 - y) * i / 8); await sleep(16); } await touch('touchEnd'); await sleep(260); }
  const VK = { Enter: 13, Backspace: 8, Escape: 27, Delete: 46 };
  async function key(k) { const p = VK[k] ? { key: k, code: k, windowsVirtualKeyCode: VK[k] } : { key: k, text: k };
    if (k === 'Enter') p.text = '\r';
    await send('Input.dispatchKeyEvent', Object.assign({ type: VK[k] && k !== 'Enter' ? 'rawKeyDown' : 'keyDown' }, p)); await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, p)); }
  const typeKeys = async s => { for (const c of s) await key(c); };
  // demo state
  const expr = () => ev(`document.querySelector('#calcPanel .calc-et').textContent`);
  const result = () => ev(`document.querySelector('#calcPanel .calc-res').textContent`);
  const isOpen = () => ev(`!!document.getElementById('calcPanel')&&!document.getElementById('calcPanel').hidden`);
  const answered = () => ev(`!!(run&&run.answered)`);
  const focusId = () => ev(`document.activeElement&&document.activeElement.id`);
  const panelRect = () => rect('#calcPanel');
  async function demoTo(level, seed) { // fresh demo at Level `level`, unanswered
    await load(`/try/?seed=${seed}`); await ev(`document.querySelector('[data-act=start]').click()`);
    for (let i = 1; i < level; i++) { await ev(`document.querySelector('[data-act=answer]').click()`); await ev(`document.querySelector('[data-act=next]').click()`); }
    await sleep(60); }
  const answerWrong = () => ev(`(()=>{const q=run.q;const i=q.options.findIndex((o,k)=>k!==q.correct&&q.why&&q.why[o]);document.querySelector('[data-act=answer][data-i="'+(i<0?(q.correct?0:1):i)+'"]').click();return 1})()`);

  try {
    // ====================== 1. No-scroll fits, before and after ======================
    console.log('\nFit: page height vs window (worst of 3 seeds per level; "before" = ' + BASE_REF + ')');
    const fits = [];
    const SEEDS = [11, 22, 33];
    for (const [w, h] of [[1280, 800], [1366, 657], [375, 700]]) {
      const phone = w < 700;
      await viewport(w, h, false, phone);
      for (const ver of ['before', 'after']) {
        for (const lvl of [2, 3, 4]) {
          let worst = { un: -1e9, an: -1e9 };
          for (const seed of SEEDS) {
            await load(`${ver === 'before' ? '/__before' : ''}/try/?seed=${seed}`);
            await ev(`document.querySelector('[data-act=start]').click()`);
            for (let i = 1; i < lvl; i++) { await ev(`document.querySelector('[data-act=answer]').click()`); await ev(`document.querySelector('[data-act=next]').click()`); }
            await ev(`window.scrollTo(0,0)`); await sleep(50);
            // over = pixels past the window bottom. Desktop: the whole page (scrollHeight). Phone: the last answer, from the top.
            // over = pixels past the window bottom, page at the top. Desktop: the question block (the footer may sit below the
            // fold by design). Phone: the last answer.
            const un = await ev(phone ? `Math.round(Math.max(...[...document.querySelectorAll('.q .opts .opt')].map(e=>e.getBoundingClientRect().bottom))-innerHeight)` : `Math.round(document.querySelector('#app .two').getBoundingClientRect().bottom-innerHeight)`);
            await answerWrong(); await sleep(80);
            // Answered: the page scrolls as the demo does (showFeedback); over = the block's bottom (desktop) or Next's (phone) past the window.
            const an = await ev(phone ? `Math.round(document.getElementById('nextBtn').getBoundingClientRect().bottom-innerHeight)` : `Math.round(Math.max(document.querySelector('#app .two').getBoundingClientRect().bottom,document.getElementById('nextBtn').getBoundingClientRect().bottom)-innerHeight)`);
            worst = { un: Math.max(worst.un, un), an: Math.max(worst.an, an) };
          }
          fits.push({ size: `${w}x${h}`, ver, lvl, ...worst });
        }
      }
    }
    for (const f of fits.filter(f => f.ver === 'after')) {
      const b = fits.find(g => g.size === f.size && g.lvl === f.lvl && g.ver === 'before');
      const fmt = v => v <= 0 ? `fits (${-v}px spare)` : `${v}px over`;
      console.log(`  ${f.size} L${f.lvl}  unanswered: before ${fmt(b.un)}, after ${fmt(f.un)}   answered: before ${fmt(b.an)}, after ${fmt(f.an)}`);
      check(`${f.size} Level ${f.lvl}: no new scrolling (unanswered)`, f.un <= Math.max(0, b.un), { before: b.un, after: f.un });
      check(`${f.size} Level ${f.lvl}: no new scrolling (answered)`, f.an <= Math.max(0, b.an), { before: b.an, after: f.an });
    }

    // ====================== 2. Lesson: before and after look and behave the same ======================
    console.log('\nLesson: ' + BASE_REF + ' vs this branch (pixels and DOM)');
    let same = 0, diff = [];
    for (const [w, h, dark] of [[1280, 800, false], [1280, 800, true], [375, 700, false]]) {
      await viewport(w, h, dark, w < 700);
      const run = async ver => {
        const out = [];
        await load(`${ver === 'before' ? '/__before' : ''}/lessons/field-reading/?seed=5&freeze=1`);
        // The class chip in the header is hidden in both versions: its left edge differed by a few pixels between two loads of the
        // same unchanged page (a before-vs-before control run). The style goes in <head>, so the compared body DOM is untouched.
        const snap = async label => { await ev(`window.scrollTo(0,0)`); await ev(`(()=>{if(!document.getElementById('t-mask')){const m=document.createElement('style');m.id='t-mask';m.textContent='#clsChip{visibility:hidden}.foot label:has(#hashSel){display:none}';document.head.appendChild(m);}return document.fonts.ready.then(()=>1)})()`); await sleep(350);
          out.push({ label, png: await shot(null, true), dom: await ev(`[...document.body.children].filter(e=>e.tagName!=='SCRIPT').map(e=>{const c=e.cloneNode(true);c.querySelectorAll('label:has(#hashSel)').forEach(x=>x.remove());return c.outerHTML.replace(/>\\s+</g,'><')}).join('\\n')`) }); };
        await snap('intro');
        for (const n of [1, 2, 3, 4]) {
          await ev(`document.querySelector('[data-act=goto][data-n="${n}"]').click()`); await snap(`L${n} learn`);
          await ev(`(()=>{const t=document.querySelector('[data-act=tab][data-tab=practice]');if(t)t.click();const b=document.querySelector('[data-act=begin]');if(b)b.click();return 1})()`);
          await snap(`L${n} question`);
          await ev(`document.querySelector('[data-act=answer]').click()`); await snap(`L${n} answered`);
        }
        out.extra = await ev(`({panel:!!document.getElementById('calcPanel'),btn:!!document.getElementById('calcBtn'),on:typeof CALC_ON!=='undefined'?CALC_ON:'none',calc:typeof Calc})`);
        return out;
      };
      const B = await run('before'), A = await run(process.env.CONTROL ? 'before' : 'after');
      check(`lesson ${w}x${h}${dark ? ' dark' : ''}: same screens visited`, B.length === A.length && B.length === 13);
      B.forEach((b, i) => { const a = A[i]; if (a && b.dom === a.dom && (b.png.equals(a.png) || pixelDiff(b.png, a.png).n === 0)) same++; else {
        diff.push(`${w}x${h}${dark ? ' dark' : ''} ${b.label}`);
        if (process.env.DIAG) { let k = 0; while (k < b.dom.length && b.dom[k] === a.dom[k]) k++;
          console.log(`    ${b.label}: pixels ${JSON.stringify(pixelDiff(b.png, a.png))}, dom ${b.dom === a.dom ? 'same' : 'differs at ' + k + ': before …' + b.dom.slice(k - 60, k + 80) + '… after …' + a.dom.slice(k - 60, k + 80)}`); } } });
      check(`lesson ${w}x${h}${dark ? ' dark' : ''}: calculator off (no button, no panel)`, !A.extra.btn && !A.extra.panel && A.extra.on === false && A.extra.calc === 'object', A.extra);
      if (dark) { fs.writeFileSync(path.join(OUT, 'lesson-before-L2-question-dark.png'), B[6].png); fs.writeFileSync(path.join(OUT, 'lesson-after-L2-question-dark.png'), A[6].png); }
      if (w === 375) { fs.writeFileSync(path.join(OUT, 'lesson-before-L4-question-375.png'), B[12].png); fs.writeFileSync(path.join(OUT, 'lesson-after-L4-question-375.png'), A[12].png); }
    }
    console.log(`  ${same} screens identical (pixels and DOM), ${diff.length} different`);
    check('lesson: every screen identical before and after', diff.length === 0, diff);

    // ====================== 3. Demo, desktop 1280 x 800 ======================
    console.log('\nDemo, desktop 1280x800');
    await viewport(1280, 800, false, false);
    await demoTo(1, 7);
    check('Level 1: no Calculator button', !(await rect('#calcBtn')));
    await ev(`document.querySelector('[data-act=answer]').click()`); await ev(`document.querySelector('[data-act=next]').click()`);
    const cb = await rect('#calcBtn');
    check('Level 2: Calculator button under the question, 44px, labelled', cb && cb.h >= 44 && (await ev(`document.getElementById('calcBtn').textContent.trim()`)) === 'Calculator'
      && (await ev(`document.querySelector('.ask').getBoundingClientRect().bottom<=document.getElementById('calcBtn').getBoundingClientRect().top`)), cb);
    await shot('desktop-1280x800-L2-button');
    await clickSel('#calcBtn');
    check('opens: non-modal dialog with a label, focus inside, aria-expanded', await isOpen() && (await ev(`(()=>{const p=document.getElementById('calcPanel');return p.getAttribute('role')==='dialog'&&p.getAttribute('aria-modal')==='false'&&document.getElementById(p.getAttribute('aria-labelledby')).textContent==='Calculator'&&p.contains(document.activeElement)&&document.getElementById('calcBtn').getAttribute('aria-expanded')==='true'})()`)));
    let pr = await panelRect(), br = await rect('#calcBtn');
    const side = await rect('.q .side');
    check('first open: beside the question column, level with the button', Math.abs(pr.x - (side.r + 16)) <= 1 && (Math.abs(pr.cy - br.cy) <= 1 || pr.y === 8 || Math.abs(pr.b - 792) <= 1), { pr, br, side });
    check('first open: the question is not covered', await ev(`document.querySelector('.ask').getBoundingClientRect().right<=document.getElementById('calcPanel').getBoundingClientRect().left`));
    await shot('desktop-1280x800-L2-first-open');
    check('every key has a name', await ev(`[...document.querySelectorAll('#calcPanel button')].every(b=>(b.getAttribute('aria-label')||b.textContent).trim().length>0)`));
    check('23 keys', (await ev(`document.querySelectorAll('#calcPanel .calc-k').length`)) === 23);
    // keyboard
    await typeKeys('8*16/21'); check('typing shows the expression', (await expr()) === '8 × 16 ÷ 21', await expr());
    check('live preview while typing (muted)', (await result()) === '6.0952' && await ev(`document.querySelector('#calcPanel .calc-res').classList.contains('pre')`));
    await key('Enter');
    check('Enter: 8 × 16 ÷ 21 = 6.0952', (await result()) === '6.0952' && !(await ev(`document.querySelector('#calcPanel .calc-res').classList.contains('pre')`)));
    check('history line "8 × 16 ÷ 21 = 6.0952"', (await ev(`document.querySelector('#calcPanel .calc-h').textContent`)) === '8 × 16 ÷ 21 = 6.0952');
    await sleep(120); check('result announced politely', (await ev(`document.querySelector('#calcPanel [aria-live=polite]').textContent`)) === 'equals 6.0952');
    await key('/'); check('operator after = carries on from Ans', (await expr()) === 'Ans ÷', await expr());
    await typeKeys('16'); await key('Enter'); check('Ans ÷ 16 = 0.381 (full precision Ans)', (await result()) === '0.381', await result());
    // clicked keys: √(30² + 12²)
    for (const k of ['C', '√', '3', '0', '²', '+', '1', '2', '²', ')', '=']) await clickSel(`#calcPanel .calc-k[data-k="${k}"]`);
    check('keys: √(30² + 12²) = 32.311', (await expr()) === '√(30² + 12²)' && (await result()) === '32.311', [await expr(), await result()]);
    for (const k of ['A', '×', '8', '÷', '2', '4', '=']) await clickSel(`#calcPanel .calc-k[data-k="${k}"]`);
    check('Ans × 8 ÷ 24 = 10.7703', (await result()) === '10.7703', await result());
    await key('Delete'); await typeKeys('5/0'); await key('Enter'); check('"Can\'t divide by 0"', (await result()) === "Can't divide by 0" && (await expr()) === '5 ÷ 0');
    await key('Backspace'); await key('Backspace'); check('Backspace deletes one token', (await expr()) === '5', await expr());
    await key('Delete'); await clickSel('#calcPanel .calc-k[data-k="√"]'); await clickSel('#calcPanel .calc-k[data-k="("]'); await typeKeys('(9');
    check('"(" right after √( is ignored (key and keyboard): no √((', (await expr()) === '√(9', await expr());
    await key('Enter'); check('… √(9 = 3', (await result()) === '3', await result());
    await typeKeys('(2'); check('"(" elsewhere still works', (await expr()) === '(2', await expr());
    await key('Delete'); await clickSel('#calcPanel .calc-k[data-k="√"]'); await typeKeys('-4'); await key('Enter');
    check('"Can\'t take √ of a negative number"', (await result()) === "Can't take √ of a negative number", await result());
    await key('Delete'); await typeKeys('5..2'); await key('Enter'); check('"Check the expression" and no crash', (await result()) === 'Check the expression' && (await isOpen()));
    check('errors are not added to history', (await ev(`document.querySelectorAll('#calcPanel .calc-h').length`)) === 5);
    await key('Delete'); await typeKeys('2*');
    await clickSel('#calcPanel .calc-h[data-h="2"]'); // 3, 10.7703, 32.311, …
    check('history tap inserts its result', (await expr()) === '2 × 32.311', await expr());
    await key('Enter'); check('… and it evaluates', (await result()) === '64.622', await result());
    await ev(`document.querySelector('#calcPanel .calc-h').focus()`); await key('Enter');
    check('Enter on a history line inserts it (does not evaluate)', (await expr()) === '64.622', await expr());
    await shot('desktop-1280x800-L2-calculator');
    // drag
    pr = await panelRect(); let t = await rect('#calcPanel .calc-title');
    await drag(t.cx, t.cy, 1279, 799); pr = await panelRect();
    check('drag to bottom-right: clamped 8px inside', Math.abs(pr.r - 1272) <= 1 && Math.abs(pr.b - 792) <= 1, pr);
    t = await rect('#calcPanel .calc-title'); await drag(t.cx, t.cy, 0, 0); pr = await panelRect();
    check('drag to top-left: clamped 8px inside', Math.abs(pr.x - 8) <= 1 && Math.abs(pr.y - 8) <= 1, pr);
    t = await rect('#calcPanel .calc-title'); await drag(t.cx, t.cy, t.cx + 500, t.cy + 200); const moved = await panelRect();
    check('drag in the middle moves by the pointer', Math.abs(moved.x - 508) <= 1 && Math.abs(moved.y - 208) <= 1, moved);
    const k7 = await rect('#calcPanel .calc-k[data-k="7"]'); const e7 = await expr(); await drag(k7.cx, k7.cy, k7.cx - 200, k7.cy - 150); pr = await panelRect();
    check('a key never starts a drag', pr.x === moved.x && pr.y === moved.y && (await expr()) === e7, pr);
    const xb = await rect('#calcPanel .calc-x'); await drag(xb.cx, xb.cy, xb.cx - 100, xb.cy + 100);
    check('the close button never starts a drag', (await panelRect()).x === moved.x);
    if (!(await isOpen())) await clickSel('#calcBtn');
    t = await rect('#calcPanel .calc-title'); await drag(t.cx, t.cy, 1279, 799);
    await viewport(1000, 640, false, false); await sleep(250); pr = await panelRect();
    check('resize: re-clamped inside the smaller window', pr.r <= 992.5 && pr.b <= 632.5 && pr.x >= 8 && pr.y >= 8, pr);
    await viewport(1280, 800, false, false); await sleep(250); pr = await panelRect();
    check('resize back: returns to the chosen spot', Math.abs(pr.r - 1272) <= 1 && Math.abs(pr.b - 792) <= 1, pr);
    t = await rect('#calcPanel .calc-title'); await drag(t.cx, t.cy, t.cx - 600, t.cy - 300); const spot = await panelRect();
    await clickSel('#calcPanel .calc-x');
    check('× closes and focus returns to the button', !(await isOpen()) && (await focusId()) === 'calcBtn' && (await ev(`document.getElementById('calcBtn').getAttribute('aria-expanded')`)) === 'false');
    await clickSel('#calcBtn'); pr = await panelRect();
    check('reopens where it was left', pr.x === spot.x && pr.y === spot.y, { pr, spot });
    await key('Escape'); check('Escape closes, focus to the button', !(await isOpen()) && (await focusId()) === 'calcBtn');
    // keyboard routing: another control's keys are its own
    await clickSel('#calcBtn'); await key('Delete');
    await ev(`document.querySelector('[data-act=answer]').focus()`); await typeKeys('5');
    check('keys go to a focused answer, not the calculator', (await expr()) === '' && !(await answered()));
    await key('Escape');
    // outside click on an answer: closes, does not answer
    await clickSel('#calcBtn'); const ans0 = await rect('[data-act=answer][data-i="0"]');
    await clickAt(ans0.cx, ans0.cy);
    check('outside click on an answer: closes', !(await isOpen()));
    check('… and does NOT answer', !(await answered()) && !(await ev(`!!document.querySelector('.fb-box')`)));
    check('… focus returns to the button', (await focusId()) === 'calcBtn');
    // a tap with no click: the swallow is armed for the click that would follow, and only that one
    const synthTap = `(()=>{const b=document.querySelector('[data-act=answer][data-i="0"]'),r=b.getBoundingClientRect(),o={bubbles:true,cancelable:true,composed:true,pointerId:9,pointerType:'touch',isPrimary:true,clientX:r.x+6,clientY:r.y+6};
      b.dispatchEvent(new PointerEvent('pointerdown',o));b.dispatchEvent(new PointerEvent('pointerup',o));return 1})()`;
    await clickSel('#calcBtn'); await ev(synthTap);
    check('tap outside with no click: closes', !(await isOpen()));
    await ev(`document.querySelector('[data-act=answer][data-i="0"]').click()`);
    check('… a click right after it (no pointerdown, within 400 ms) is the tap\'s own click: swallowed', !(await answered()));
    await ev(`document.querySelector('[data-act=answer][data-i="0"]').click()`);
    check('… the swallow is used up: the next click answers', await answered());
    check('answered: Calculator button hidden', !(await rect('#calcBtn')) && !(await isOpen()));
    await ev(`document.querySelector('[data-act=next]').click()`); await sleep(50);
    check('Level 3: Calculator button again', !!(await rect('#calcBtn')));
    await clickSel('#calcBtn');
    check('next question: history and expression cleared', (await ev(`document.querySelectorAll('#calcPanel .calc-h').length`)) === 0 && (await expr()) === '' && (await ev(`!document.querySelector('#calcPanel .calc-empty').hidden`)));
    await typeKeys('2^'); await key('Enter'); check('^ is x²: 2² = 4', (await result()) === '4', await result());
    // swallow expiry 1: a tap with no click, then the next real click (its pointerdown clears the flag)
    await ev(synthTap); check('tap with no click closes (Level 3)', !(await isOpen()));
    const ans1 = await rect('[data-act=answer][data-i="1"]'); await clickAt(ans1.cx, ans1.cy);
    check('… then a real answer click within 400 ms still answers (cleared by its pointerdown)', await answered() && (await ev('run.choice')) === 1);
    await ev(`document.querySelector('[data-act=next]').click()`); await sleep(50);
    // swallow expiry 2: after 400 ms a click with no pointerdown is not eaten
    await clickSel('#calcBtn'); await ev(synthTap); await sleep(450);
    await ev(`document.querySelector('[data-act=answer][data-i="0"]').click()`);
    check('Level 4: after 400 ms the swallow has expired: a later click answers', await answered());
    await ev(`document.querySelector('[data-act=next]').click()`);
    check('score screen: no Calculator button', !(await rect('#calcBtn')) && !(await isOpen()));
    // Clear history
    await demoTo(2, 7); await clickSel('#calcBtn'); await typeKeys('3*4'); await key('Enter');
    await clickSel('#calcPanel .calc-clearh');
    check('Clear history empties the list, focus stays in the dialog', (await ev(`document.querySelectorAll('#calcPanel .calc-h').length`)) === 0 && (await ev(`document.getElementById('calcPanel').contains(document.activeElement)`)));
    check('nothing saved: no calculator data in localStorage', !(await ev(`Object.keys(localStorage).some(k=>/calc/i.test(k)||/6\\.0952|12/.test(localStorage.getItem(k)||''))`)));
    await key('Escape');

    // dark + short window screenshots
    await viewport(1280, 800, true, false); await demoTo(3, 21); await clickSel('#calcBtn');
    await typeKeys('30^+12^'); await key('Enter'); await typeKeys('5/0'); await key('Enter');
    await shot('desktop-1280x800-L3-calculator-dark-error');
    await viewport(1366, 657, false, false); await demoTo(4, 21); await shot('desktop-1366x657-L4-button');
    await clickSel('#calcBtn'); await shot('desktop-1366x657-L4-first-open'); await typeKeys('8/24'); await key('Enter'); await shot('desktop-1366x657-L4-calculator');
    check('1366x657: panel fits in the window', (await panelRect()).b <= 657 - 8 + 0.5, await panelRect());

    // ====================== 4. Demo, phone 375 x 700 (touch) ======================
    console.log('\nDemo, phone 375x700 (touch)');
    await viewport(375, 700, false, true);
    await demoTo(2, 7); await shot('phone-375x700-L2-button');
    await ev(`document.getElementById('calcBtn').scrollIntoView({block:'center'})`); await sleep(50);
    await tapSel('#calcBtn');
    check('tap opens a bottom sheet', await isOpen() && (await ev(`document.getElementById('calcPanel').classList.contains('sheet')`)));
    pr = await panelRect();
    check('sheet: full width, at the bottom', Math.abs(pr.x) < 0.5 && Math.abs(pr.w - 375) < 0.5 && Math.abs(pr.b - 700) < 0.5, pr);
    check('keys at least 44px', await ev(`[...document.querySelectorAll('#calcPanel .calc-k')].every(b=>b.getBoundingClientRect().height>=44&&b.getBoundingClientRect().width>=44)`));
    check('body padded by the sheet height', (await ev(`parseFloat(document.body.style.paddingBottom)`)) === Math.round(pr.h) || Math.abs((await ev(`parseFloat(document.body.style.paddingBottom)`)) - pr.h) <= 1);
    const askTop = await ev(`document.querySelector('.ask').getBoundingClientRect().top-document.querySelector('.top').getBoundingClientRect().bottom`);
    check('the question scrolls to just under the header', askTop >= 0 && askTop <= 12, askTop);
    check('the question stays readable: prompt above the sheet', await ev(`document.querySelector('.ask .prompt.ask, .ask .prompt').getBoundingClientRect().bottom<=document.getElementById('calcPanel').getBoundingClientRect().top`));
    for (const k of ['8', '×', '1', '6', '÷', '2', '1', '=']) await tapSel(`#calcPanel .calc-k[data-k="${k}"]`);
    check('taps: 8 × 16 ÷ 21 = 6.0952', (await result()) === '6.0952', await result());
    check('history chip, 44px tall', (await rect('#calcPanel .calc-h')).h >= 44);
    await shot('phone-375x700-L2-sheet-full');
    const fullH = pr.h; let bar = await rect('#calcPanel .calc-title');
    await swipe(bar.cx, bar.cy, bar.cx, bar.cy + 160);
    pr = await panelRect();
    check('drag the bar down: mini', await ev(`document.getElementById('calcPanel').classList.contains('mini')`) && pr.h < 130 && Math.abs(pr.b - 700) < 0.5, pr);
    check('mini still shows expression and result', (await result()) === '6.0952' && (await expr()) === '8 × 16 ÷ 21');
    check('body padding follows the sheet', Math.abs((await ev(`parseFloat(document.body.style.paddingBottom)`)) - pr.h) <= 1);
    await shot('phone-375x700-L2-sheet-mini');
    bar = await rect('#calcPanel .calc-title'); await swipe(bar.cx, bar.cy, bar.cx, bar.cy - 120);
    check('drag the bar up: full again', !(await ev(`document.getElementById('calcPanel').classList.contains('mini')`)) && Math.abs((await panelRect()).h - fullH) <= 1);
    bar = await rect('#calcPanel .calc-title'); await tap(bar.cx - 60, bar.cy);
    check('tap the bar: toggles to mini', await ev(`document.getElementById('calcPanel').classList.contains('mini')`));
    bar = await rect('#calcPanel .calc-title'); await tap(bar.cx - 60, bar.cy);
    check('tap again: full', !(await ev(`document.getElementById('calcPanel').classList.contains('mini')`)));
    await swipe(180, 200, 180, 120);
    check('scrolling the page (a swipe outside) leaves it open', await isOpen());
    // tap outside on an answer (scrolled above the sheet)
    await ev(`(()=>{const o=document.querySelector('.q .opts');window.scrollTo(0,o.getBoundingClientRect().top+scrollY-document.querySelector('.top').offsetHeight-10);return 1})()`); await sleep(60);
    const a0 = await rect('[data-act=answer][data-i="0"]');
    check('an answer is visible above the sheet', a0.b <= (await panelRect()).y, { a0, sheet: await panelRect() });
    await tap(a0.cx, a0.cy);
    check('tap outside on an answer: closes', !(await isOpen()));
    check('… and does NOT answer', !(await answered()));
    check('… body padding removed', (await ev(`document.body.style.paddingBottom`)) === '');
    const a0b = await rect('[data-act=answer][data-i="0"]'); await tap(a0b.cx, a0b.cy); // the page moved: the sheet's padding is gone
    check('the next tap on the answer answers', await answered());
    check('answered: button hidden', !(await rect('#calcBtn')));
    await ev(`document.querySelector('[data-act=next]').click()`); await sleep(60);
    await viewport(375, 700, true, true); await ev(`window.scrollTo(0,0)`);
    await ev(`document.getElementById('calcBtn').scrollIntoView({block:'center'})`); await tapSel('#calcBtn');
    await tapSel('#calcPanel .calc-k[data-k="√"]'); for (const k of ['3', '0', '²', '+', '1', '2', '²', '=']) await tapSel(`#calcPanel .calc-k[data-k="${k}"]`);
    check('open brackets are closed in the expression and the history line', (await expr()) === '√(30² + 12²)' && (await ev(`document.querySelector('#calcPanel .calc-h').textContent`)) === '√(30² + 12²) = 32.311', await expr());
    await shot('phone-375x700-L3-sheet-full-dark');
    await tapSel('#calcPanel .calc-x');
    check('× closes (phone), focus to the button', !(await isOpen()) && (await focusId()) === 'calcBtn');

    check('no page errors', errors.length === 0, errors);
  } catch (e) { fail++; console.log('  FAIL (exception) ' + e.message); }
  console.log(`\n${pass} passed, ${fail} failed. Screenshots: ${OUT}`);
  ws.close(); ch.kill(); server.close();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
