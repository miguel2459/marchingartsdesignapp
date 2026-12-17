// Lesson layout: the full lesson uses the demo's screens. Checks that every lesson screen fits, that the demo is unchanged,
// and saves screenshots for review.
//   node --experimental-websocket tools/tests/lesson-layout.browser.js [--base <git ref>] [--quick]
//   1. Lesson fit, on high school (28) and college (32) hashes, at 1280x800, 1366x657, 1440x900, 1920x1080, 375x700, 390x844
//      and 768x1024: home, every level's Learn tab, start screen, every practice question (unanswered, then answered: right
//      and wrong in turn) and end screen, and Results. No sideways scrolling anywhere. At the four desktop sizes a question,
//      its feedback and Next fit in the window with the page at the top (the footer may sit below the fold, as in the demo).
//      Answer letters on the field never overlap. Every screen starts the same gap under the header (the lesson doesn't
//      centre), the panel never moves (answering, next question, other levels, Learn vs Practice), and the tabs sit in one
//      place. Two seeds per field type: each question type is seen 4 times per size. Also: the home and locked screens'
//      main button in view at 1280x800 and 1366x657, and on phones "How to solve it" after the question. The calculator
//      button shows only on unanswered Level 2-4 questions (every screen, every size); the calculator starts empty on every
//      new question, closes on answering, and an outside click or tap closes it without answering (1366x657 and 390x844).
//   2. The demo, before (git ref, default Unity6_Dev) and after: every screen identical (the window's pixels, the DOM and the
//      page height) at all 7 sizes
//      (and dark at 1366x657 and 390x844).
//   3. Screenshots in tools/tests/out/phase5a/ (gitignored), replaced each run: the halfway diagram answered (1366x657) and a
//      formation (390x844). (Learn's screens are shot by learn.browser.js with SHOTS=1.)
// --quick: one seed, one field type (high school). --size WxH: one size. --seeds N: a wider sample (N seeds per field type).
// DEMO_ONLY=1: only the demo comparison. DIAG=1: print where a demo screen's DOM differs. CHROME=<path> overrides the browser. Nothing is sent anywhere (fetch fails).
'use strict';
const { spawn, execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const bi = args.indexOf('--base');
const BASE_REF = bi >= 0 ? args.splice(bi, 2)[1] : 'Unity6_Dev';
const QUICK = args.includes('--quick');
const ni = args.indexOf('--seeds'), NSEEDS = ni >= 0 ? +args[ni + 1] : 0; // --seeds N: N seeds per field type instead of 2 (a wider sample)
const si = args.indexOf('--size'), ONLY = si >= 0 ? args[si + 1] : ''; // --size 1366x657: the lesson fit checks at one size only
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(__dirname, 'out', 'phase5a');
const PORT = 8767, DBG = 9336, BASE = `http://localhost:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DESK = [[1280, 800], [1366, 657], [1440, 900], [1920, 1080]];
const SMALL = [[375, 700], [390, 844], [768, 1024]];
const SIZES = [...DESK, ...SMALL].filter(([w, h]) => !ONLY || `${w}x${h}` === ONLY);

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
function samePixels(b1, b2) { if (b1.equals(b2)) return true; const A = pngPixels(b1), B = pngPixels(b2); if (A.w !== B.w || A.h !== B.h) return false;
  for (let i = 0; i < A.w * A.h; i++) for (let c = 0; c < 3; c++) if (A.px[i * A.bpp + c] !== B.px[i * B.bpp + c]) return false;
  return true; }

let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra !== undefined && !ok ? '  -> ' + JSON.stringify(extra).slice(0, 900) : '')); };

// ---------- static server: docs/, and /__before/... from git ----------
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

// Seeded Math.random, no network, animations frozen (?freeze=1). The lesson: a joined class on ?field= (hs | college), Levels 1-4 open.
const PRELUDE = `(()=>{const q=new URLSearchParams(location.search);const sd=q.get('seed');
  if(sd!==null){let a=+sd>>>0;Math.random=()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  window.fetch=()=>Promise.reject(new TypeError('offline (test)'));
  if(q.get('freeze')){window.requestAnimationFrame=()=>0;}
  if(location.pathname.includes('/lessons/')){const f=q.get('field')||'college';localStorage.clear();if(!q.get('locked'))
    localStorage.setItem('mpr-class-v1',JSON.stringify({classCode:'TEST-01',studentId:'S000000000001',name:'Alex R.',field:f,joinedAt:'2026-01-01T00:00:00Z'}));
    localStorage.setItem('cb-lesson-v1',JSON.stringify({name:'',hash:f,grid:true,best:{1:8,2:10,3:10},unlocked:4,owner:'S000000000001',l2v:2,l3v:3}));}
  if(location.pathname.includes('/try/'))localStorage.removeItem('mpr-demo-v1');})();`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await new Promise(r => server.listen(PORT, r));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mada-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + DBG, '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars',
    // software rendering, one raster thread: the same page gives the same pixels
    '--disable-gpu', '--disable-gpu-rasterization', '--num-raster-threads=1', '--force-color-profile=srgb', '--disable-lcd-text', '--run-all-compositor-stages-before-draw', 'about:blank']);
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json(); if (targets.length) break; } catch (e) {} await sleep(200); }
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

  async function viewport(w, h, dark) {
    const touch = w < 700;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 0 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  }
  async function load(url) {
    await send('Page.navigate', { url: BASE + url });
    await sleep(150);
    await until(`document.readyState==='complete'&&!!document.getElementById('app')&&document.getElementById('app').children.length>0`);
    await ev('document.fonts.ready.then(()=>1)'); await sleep(80);
  }
  async function shot(name, full) {
    const p = { format: 'png' };
    if (full) { const w = await ev('document.documentElement.clientWidth'), h = await ev('document.documentElement.scrollHeight'); Object.assign(p, { captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }); }
    const r = await send('Page.captureScreenshot', p);
    const buf = Buffer.from(r.result.data, 'base64');
    if (name) fs.writeFileSync(path.join(OUT, name + '.png'), buf);
    return buf;
  }
  const click = sel => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(!b)return false;b.click();return true})()`);
  // Real input (as in demo-calc): mouse clicks, touch taps and keys go through the browser, so the calculator's outside-tap
  // handling runs as it would for a person.
  const rect = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2,b:r.bottom}})()`);
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: buttons || 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  async function clickAt(x, y) { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y); await sleep(60); }
  const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  async function tap(x, y) { await touch('touchStart', x, y); await sleep(30); await touch('touchEnd'); await sleep(150); }
  const VK = { Enter: 13, Escape: 27 };
  async function key(k) { const p = VK[k] ? { key: k, code: k, windowsVirtualKeyCode: VK[k] } : { key: k, text: k };
    if (k === 'Enter') p.text = '\r';
    await send('Input.dispatchKeyEvent', Object.assign({ type: VK[k] && k !== 'Enter' ? 'rawKeyDown' : 'keyDown' }, p)); await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, p)); await sleep(30); }
  const typeKeys = async t => { for (const c of t) await key(c); };

  // One measurement of the screen as it stands. over: px past the window bottom of the screen block and Next (page at its
  // current scroll); sw: page width; overlap: pairs of field labels that overlap, when answer letters are on the field.
  const MEASURE = `(()=>{const app=document.getElementById('app'),kids=[...app.children];
    const nb=document.getElementById('nextBtn'),bottom=Math.max(...kids.map(k=>k.getBoundingClientRect().bottom),nb?nb.getBoundingClientRect().bottom:0);
    const L=[...document.querySelectorAll('#app svg.field text.dot-label')].map(t=>({t:t.textContent,r:t.getBoundingClientRect()}));
    const ov=[];if(document.querySelector('#app .dot.opt'))for(let i=0;i<L.length;i++)for(let j=i+1;j<L.length;j++){const a=L[i].r,b=L[j].r;
      const w=Math.min(a.right,b.right)-Math.max(a.left,b.left),h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);if(w>1&&h>1)ov.push(L[i].t+'/'+L[j].t);}
    const pg=e=>e?Math.round(e.getBoundingClientRect().top+scrollY):null,tabs=app.querySelector('.lvl>.tabs');
    const panel=app.querySelector('[role=tabpanel]>.two,[role=tabpanel].learn')||app.querySelector('#app>.two');
    return {anchor:pg(tabs||app.firstElementChild),tabs:pg(tabs),panel:pg(panel),over:Math.round(bottom-innerHeight),sy:Math.round(scrollY),sw:document.documentElement.scrollWidth,iw:innerWidth,ov,
      type:typeof quiz!=='undefined'&&quiz&&!quiz.done?PLANS[quiz.n][quiz.i]:'',field:typeof S!=='undefined'?S.hash:'',calc:!!document.getElementById('calcBtn'),
      rl:[...document.querySelectorAll('#app svg.field')].flatMap(svg=>{const ls=[...svg.querySelectorAll('line.yl')].map(l=>({x:+l.getAttribute('x1'),a:+l.getAttribute('y2'),b:+l.getAttribute('y1')}));
        return [...svg.querySelectorAll('text.ref-label')].filter(t=>!t.hasAttribute('filter')&&getComputedStyle(t).filter==='none').map(t=>{const b=t.getBBox();
          const hit=ls.filter(l=>l.x>b.x&&l.x<b.x+b.width&&l.a<b.y+b.height&&l.b>b.y);return hit.length?t.textContent+' (x '+b.x.toFixed(2)+', width '+b.width.toFixed(2)+') crossed at x='+hit.map(l=>l.x):null}).filter(Boolean)})}})()`;

  try {
    // ====================== 1. Lesson: every screen fits ======================
    if (!process.env.DEMO_ONLY) {
    console.log('\nLesson fit');
    const FIELDS = QUICK ? ['hs'] : ['hs', 'college'], SEEDS = NSEEDS ? Array.from({ length: NSEEDS }, (_, i) => 101 + i * 7) : QUICK ? [3] : [3, 8];
    const stats = {}; // per size+field: wide screens, per-level worst question, overlaps
    let questions = 0;
    for (const fld of FIELDS) for (const [w, h] of SIZES) {
      const key = `${w}x${h} ${fld}`, st = stats[key] = { wide: [], worst: {}, ov: [], seen: new Set(), anchor: {}, panel: {}, tabs: {}, calc: [], unw: {}, rl: [] };
      const desk = w >= 860;
      await viewport(w, h, false);
      for (const seed of SEEDS) {
        await load(`/lessons/field-reading/?seed=${seed}&field=${fld}`);
        // anchor: where the screen starts (the tabs on level screens); panel: the panel's top. Both in page coordinates.
        const note = (map, v, label) => { if (v !== null) (map[v] = map[v] || []).push(label); };
        const look = async label => { const m = await ev(MEASURE); if (m.sw > m.iw) st.wide.push(`${label} (${m.sw}px)`);
          note(st.anchor, m.anchor, label); if (m.tabs !== null) note(st.panel, m.panel, label);
          const lv = (label.match(/^L(\d)/) || [])[1]; if (lv && m.tabs !== null) (st.tabs[lv] = st.tabs[lv] || new Set()).add(m.tabs);
          if (m.calc !== /^L[234] q\d+$/.test(label)) st.calc.push(label + (m.calc ? ': shown' : ': missing'));
          m.rl.forEach(x => st.rl.push(label + ': ' + x));
          return m; };
        await look('home');
        for (const n of [1, 2, 3, 4]) {
          await click(`[data-act=goto][data-n="${n}"]`); await sleep(30);
          await look(`L${n} learn`);
          await ev(`(window.scrollTo(0,0),document.querySelector('[role=tab][data-tab=practice]').click(),1)`); await sleep(30);
          await look(`L${n} start`);
          await click('[data-act=begin]'); await sleep(30);
          for (let i = 0; i < 12 && await ev('!!quiz&&!quiz.done'); i++) {
            const un = await look(`L${n} q${i + 1}`);
            // answer: wrong on odd questions (a named mistake when there is one), right on even ones
            await ev(`(()=>{const q=quiz.q;let k=q.correct;if(${i % 2}){k=q.options.findIndex((o,j)=>j!==q.correct&&q.why&&q.why[o]);if(k<0)k=q.correct?0:1;}
              document.querySelector('[data-act=answer][data-i="'+k+'"]').click();return 1})()`);
            await sleep(20);
            const an = await look(`L${n} q${i + 1} answered`);
            questions++; st.seen.add(`${n}:${un.type}`);
            if (an.ov.length) st.ov.push(`L${n} ${un.type}: ${an.ov.join(', ')}`);
            if (desk) { const o = Math.max(un.over, an.over + an.sy, an.sy ? 1 : -1e9);
              if (n > 1 && (st.unw[n] === undefined || un.over > st.unw[n])) st.unw[n] = un.over; // unanswered, the calculator button showing
              const wv = st.worst[n]; if (!wv || o > wv.o) st.worst[n] = { o, type: un.type, un: un.over, an: an.over, sy: an.sy, seed }; }
            await click('#nextBtn'); await sleep(20);
          }
          await look(`L${n} end`);
        }
        await click('[data-act=results]'); await sleep(30);
        await look('results');
      }
    }
    for (const [key, st] of Object.entries(stats)) {
      check(`${key}: no sideways scrolling on any screen`, st.wide.length === 0, st.wide);
      check(`${key}: answer letters on the field never overlap`, st.ov.length === 0, st.ov);
      check(`${key}: field labels (Front hash, Back hash, Back sideline) never crossed by a yard line`, st.rl.length === 0, st.rl.slice(0, 6));
      check(`${key}: the calculator button only on unanswered Level 2-4 questions (not Level 1, Learn, start, answered, end, Results, home)`, st.calc.length === 0, st.calc.slice(0, 8));
      const sum = map => Object.fromEntries(Object.entries(map).map(([v, l]) => [v, l.length + ' screens, e.g. ' + l.slice(0, 3).join(', ')]));
      check(`${key}: every screen starts the same gap under the header (home, Learn, start, questions, end, Results)`, Object.keys(st.anchor).length === 1, sum(st.anchor));
      check(`${key}: the panel never moves (Learn, start, every question before and after answering, end; all levels)`, Object.keys(st.panel).length === 1, sum(st.panel));
      check(`${key}: the tabs sit in the same place on Learn and Practice, every level`, Object.values(st.tabs).every(s => s.size === 1) && new Set(Object.values(st.tabs).map(s => [...s][0])).size === 1,
        Object.fromEntries(Object.entries(st.tabs).map(([k, s]) => [k, [...s]])));
      if (key.split('x')[0] >= 860) for (const n of [1, 2, 3, 4]) {
        const wv = st.worst[n];
        check(`${key} Level ${n}: every question fits with feedback and Next, no scrolling (tightest: ${wv.type}, ${-wv.o}px spare${n > 1 ? `; unanswered with the calculator button: ${-st.unw[n]}px` : ''})`, wv.o <= 0, wv);
      }
    }
    console.log(`  ${questions} questions measured (each unanswered and answered)`);
    if (!NSEEDS || NSEEDS >= 1) check('every question type (29: Level 1 repeats its 3) seen at every size', Object.values(stats).every(st => st.seen.size === 29), Object.entries(stats).map(([k, st]) => k + ':' + st.seen.size));

    // Coach preview strip showing: the hardest levels still fit on the short and the common desktop window
    console.log('\nLesson fit in coach preview (the strip showing)');
    for (const [w, h] of [[1366, 657], [1280, 800]]) {
      await viewport(w, h, false);
      let worst = -1e9, at = ''; const cpTabs = [];
      for (const seed of SEEDS) for (const n of [3, 4]) {
        await load(`/lessons/field-reading/?seed=${seed}&field=hs`);
        await ev(`(()=>{const c=document.getElementById('coachNote');c.firstElementChild.textContent='Coach preview: all levels unlocked. Nothing here is recorded.';c.hidden=false;return 1})()`);
        await click(`[data-act=goto][data-n="${n}"]`); await sleep(30); const tl = (await ev(MEASURE)).tabs;
        await ev(`(go({name:'level',n:${n},tab:'practice'}),1)`); await click('[data-act=begin]'); await sleep(30);
        const tp = (await ev(MEASURE)).tabs; if (tl !== tp) cpTabs.push(`L${n}: Learn ${tl}, Practice ${tp}`);
        for (let i = 0; i < 12 && await ev('!!quiz&&!quiz.done'); i++) {
          const un = await ev(MEASURE); await ev(`(document.querySelector('[data-act=answer][data-i="'+(quiz.q.correct?0:1)+'"]').click(),1)`); await sleep(20);
          const an = await ev(MEASURE); const o = Math.max(un.over, an.over + an.sy, an.sy ? 1 : -1e9);
          if (o > worst) { worst = o; at = `L${n} ${un.type} seed ${seed}`; }
          await click('#nextBtn'); await sleep(20);
        }
      }
      check(`${w}x${h} in coach preview: Levels 3 and 4 fit (the strip steps aside on level screens) (tightest: ${at}, ${-worst}px spare)`, worst <= 0, { worst, at });
      check(`${w}x${h} in coach preview: the tabs don't move between Learn and Practice`, cpTabs.length === 0, cpTabs);
    }

    // Find your dot, measured on screen: many formations at every size, both field types
    console.log('\nFind your dot: letters');
    const FIND = `(()=>{const svg=document.querySelector('#app svg.field.find');if(!svg)return null;const m=svg.getScreenCTM(),vb=svg.viewBox.baseVal;
      const pt=(x,y)=>({x:m.a*x+m.e,y:m.d*y+m.f}),step=m.a;
      const dots=[...svg.querySelectorAll('g.dot')].map(g=>{const b=g.querySelector('.xc').getBBox(),t=g.querySelector('text');
        const d={c:pt(b.x+b.width/2,b.y+b.height/2),x:[pt(b.x,b.y),pt(b.x+b.width,b.y+b.height)]};
        if(t){const fs=parseFloat(getComputedStyle(t).fontSize),tb=t.getBBox(),base=+t.getAttribute('y'),cx=tb.x+tb.width/2;
          d.t=t.textContent;d.l=pt(cx,base-0.35*fs);d.box=[pt(tb.x,base-0.7*fs),pt(tb.x+tb.width,base)];}return d;});
      const bad=[],L=dots.filter(d=>d.t),dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),ov=(a,b)=>Math.min(a[1].x,b[1].x)-Math.max(a[0].x,b[0].x)>0&&Math.min(a[1].y,b[1].y)-Math.max(a[0].y,b[0].y)>0;
      const e0=pt(vb.x,vb.y),e1=pt(vb.x+vb.width,vb.y+vb.height),r=svg.getBoundingClientRect();
      const inside=(a,g)=>a[0].x-e0.x>=g&&e1.x-a[1].x>=g&&a[0].y-e0.y>=g&&e1.y-a[1].y>=g;
      for(const d of L){for(const o of dots){if(o===d)continue;if(dist(d.l,o.c)<2*dist(d.l,d.c))bad.push(d.t+' 2x '+(dist(d.l,o.c)/dist(d.l,d.c)).toFixed(2));if(o.t&&ov(d.box,o.box))bad.push(d.t+' over '+o.t);}
        for(const o of dots)if(ov(d.box,o.x))bad.push(d.t+' over an X');
        if(!inside(d.box,2*step-0.5))bad.push(d.t+' near the edge');
        if(d.box[0].x<r.left-0.5||d.box[1].x>r.right+0.5||d.box[0].y<r.top-0.5||d.box[1].y>r.bottom+0.5)bad.push(d.t+' clipped');}
      for(const d of dots)if(!inside([d.c,d.c],2*step-0.5))bad.push('a dot near the edge');
      return {n:L.length,bad,shape:quiz.q.form.shape}})()`;
    const l1Find = (areas, want) => ev(`(()=>{go({name:'level',n:1,tab:'practice'});for(let g=0;g<200;g++){quiz=newQuiz(1);quiz.l1=${JSON.stringify(areas)};quiz.i=1;quiz.q=genQ();if(quiz.q.form&&(${want || 'true'}))break;}preQuiz=null;render();window.scrollTo(0,0);return quiz.q.form&&quiz.q.form.shape})()`);
    for (const fld of FIELDS) for (const [w, h] of SIZES) {
      await viewport(w, h, false); await load(`/lessons/field-reading/?seed=11&field=${fld}`);
      const bad = [], shapes = new Set();
      for (let i = 0; i < 40; i++) {
        await l1Find([['back', 'fifty', 'goal', 'side', 'front'][i % 5]]); await sleep(10);
        const r = await ev(FIND);
        if (!r || r.n !== 4) bad.push('no formation'); else { shapes.add(r.shape); if (r.bad.length) bad.push(r.shape + ': ' + r.bad.join(', ')); }
      }
      check(`${w}x${h} ${fld}: 40 formations (${[...shapes].join(' ')}): letters 2x from other dots, no overlaps, 2 steps from the edge`, bad.length === 0, bad.slice(0, 5));
    }
    const DOTS = path.join(__dirname, 'out', 'l1-dots'); fs.mkdirSync(DOTS, { recursive: true });
    for (const [w, h] of [[1366, 657], [390, 844]]) {
      await viewport(w, h, false); await load('/lessons/field-reading/?seed=4&field=hs');
      for (const [name, areas, want] of [['vertical-file', ['front'], `quiz.q.form.shape==='v'`], ['goal-line', ['goal'], `quiz.q.field.pts.some(p=>p.x===0||p.x===160)`]]) {
        await l1Find(areas, want); await sleep(150); fs.writeFileSync(path.join(DOTS, `${name}-${w}x${h}.png`), await shot(null, w < 700));
      }
    }

    // Home and locked: the main button is under the intro, above the level list, in view without scrolling
    console.log('\nHome and locked: main button in view');
    for (const fld of FIELDS) for (const [w, h] of [[1280, 800], [1366, 657]]) {
      await viewport(w, h, false);
      await load(`/lessons/field-reading/?seed=3&field=${fld}`);
      const hm = await ev(`(()=>{const b=document.querySelector('[data-act=start]').getBoundingClientRect(),l=document.querySelector('.hero .levels-list').getBoundingClientRect(),p=document.querySelector('.hero .lede').getBoundingClientRect();
        return {bottom:Math.round(b.bottom),ih:innerHeight,afterIntro:b.top>=p.bottom,beforeList:b.bottom<=l.top}})()`);
      check(`home ${w}x${h} ${fld}: Start/Continue under the intro, above the level list, in view`, hm.afterIntro && hm.beforeList && hm.bottom <= hm.ih, hm);
      await load(`/lessons/field-reading/?seed=3&field=${fld}&locked=1`);
      const lk = await ev(`(()=>{const s=document.querySelector('.locked');const b=s&&s.querySelector('.btn.primary');if(!b)return null;const r=b.getBoundingClientRect(),p=s.querySelector('.lede').getBoundingClientRect();
        return {bottom:Math.round(r.bottom),ih:innerHeight,afterIntro:r.top>=p.bottom,text:b.textContent}})()`);
      check(`locked ${w}x${h} ${fld}: "${lk && lk.text}" under the intro, in view`, !!lk && lk.afterIntro && lk.bottom <= lk.ih, lk);
    }
    // Phones: givens, question, "How to solve it", (card), field, answers; the card stays open for the level only
    console.log('\nPhones: "How to solve it" after the question');
    for (const [w, h] of [[375, 700], [390, 844]]) {
      await viewport(w, h, false); await load('/lessons/field-reading/?seed=3&field=hs');
      await ev(`(go({name:'level',n:3,tab:'practice'}),1)`); await click('[data-act=begin]'); await sleep(40);
      const order = () => ev(`(()=>{const r=s=>{const e=document.querySelector(s);return e&&e.offsetParent!==null?e.getBoundingClientRect():null};
        const g=r('.q .givens'),a=r('.q .prompt.ask'),t=r('.q .tg-row'),c=r('.q .card-wrap'),f=r('.q .fig-wrap'),o=r('.q .opts');
        return {ok:!!(a&&t&&f&&o)&&(!g||g.bottom<=a.top)&&a.bottom<=t.top&&t.bottom<=(c?c.top:f.top)&&(!c||c.bottom<=f.top)&&f.bottom<=o.top,open:!!c}})()`);
      const o1 = await order();
      await click('.q .tg'); await sleep(30); const o2 = await order();
      await ev(`(document.querySelector('[data-act=answer]').click(),document.getElementById('nextBtn').click(),1)`); await sleep(30); const o3 = await order();
      await ev(`(go({name:'level',n:4,tab:'practice'}),1)`); await click('[data-act=begin]'); await sleep(30); const o4 = await order();
      check(`${w}x${h}: givens, question, How to solve it, field, answers (closed, then open)`, o1.ok && !o1.open && o2.ok && o2.open, { o1, o2 });
      check(`${w}x${h}: once opened the card stays open for the level, and starts closed on a new level`, o3.open && o3.ok && !o4.open && o4.ok, { o3, o4 });
    }

    // The calculator, as in the demo: under the question, empty on every new question, closed by answering; with it open, an
    // outside click or tap closes it without answering, the next one answers, and Enter on a focused answer answers.
    console.log('\nLesson calculator');
    for (const [w, h] of [[1366, 657], [390, 844]]) {
      const ph = w < 700, tag = `${w}x${h}`;
      await viewport(w, h, false); await load('/lessons/field-reading/?seed=3&field=hs');
      const press = async sel => { const r = await rect(sel); if (!r) throw new Error('no element ' + sel); ph ? await tap(r.cx, r.cy) : await clickAt(r.cx, r.cy); };
      const state = () => ev(`(()=>{const p=document.getElementById('calcPanel');return {open:!!p&&!p.hidden,hist:p?p.querySelectorAll('.calc-hist li').length:0,
        expr:p?p.querySelector('.calc-et').textContent:'',btn:!!document.getElementById('calcBtn'),answered:!!quiz&&quiz.answered,i:quiz?quiz.i:-1,n:quiz?quiz.n:0}})()`);
      // a sum in the calculator, then closed with Escape: history 1
      const use = async () => { await press('#calcBtn'); await sleep(60); await typeKeys('3*4'); await key('Enter'); const s = await state(); await key('Escape'); await sleep(30); return s; };
      // an answer the calculator doesn't cover: on phones the page is scrolled so the answer sits just above the sheet
      const outsideAnswer = () => ev(`(()=>{const p=document.getElementById('calcPanel').getBoundingClientRect(),as=[...document.querySelectorAll('[data-act=answer]')];
        if(${ph}){window.scrollBy(0,as[0].getBoundingClientRect().bottom-(p.top-24));}
        for(const a of as){const r=a.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(document.elementFromPoint(x,y)===a)return {x,y,i:a.dataset.i};}return null})()`);
      await ev(`(go({name:'level',n:2,tab:'practice'}),1)`); await sleep(40);
      const startScr = await state();
      await click('[data-act=begin]'); await sleep(60);
      const order = await ev(`(()=>{const r=s=>{const e=document.querySelector(s);return e&&e.offsetParent!==null?e.getBoundingClientRect():null};
        const a=r('.q .prompt.ask'),b=r('#calcBtn'),t=r('.q .tg-row'),c=r('.q .card-wrap'),f=r('.q .fig-wrap');
        const after=t||c;return !!(a&&b)&&a.bottom<=b.top&&(!after||b.bottom<=after.top)&&(${ph}?b.bottom<=f.top:true)})()`);
      check(`${tag}: no button on the start screen; on Level 2 questions it sits right under the question${ph ? ' (before "How to solve it" and the field)' : ''}`, !startScr.btn && order, { startScr, order });
      const s1 = await use();
      check(`${tag}: the calculator works on a question (3 × 4 = 12, history 1)`, s1.open && s1.hist === 1, s1);
      await press('#calcBtn'); await sleep(60);
      const pt = await outsideAnswer(); ph ? await tap(pt.x, pt.y) : await clickAt(pt.x, pt.y);
      const s2 = await state();
      check(`${tag}: open calculator, ${ph ? 'tap' : 'click'} on an answer outside it: closes, does not answer`, !s2.open && !s2.answered && s2.btn, s2);
      await press(`[data-act=answer][data-i="${pt.i}"]`); // the same answer (on phones the page moves when the sheet closes)
      const s3 = await state();
      check(`${tag}: … the next ${ph ? 'tap' : 'click'} answers, and the button goes`, s3.answered && !s3.btn, s3);
      await click('#nextBtn'); await sleep(40);
      const s4 = await state();
      check(`${tag}: Next: the new question's calculator is empty`, s4.i === 1 && s4.btn && s4.hist === 0 && s4.expr === '', s4);
      await use(); await press('#calcBtn'); await sleep(60);
      await ev(`document.querySelector('[data-act=answer]').focus({preventScroll:true})`); await key('Enter'); await sleep(40);
      const s5 = await state();
      check(`${tag}: open calculator, Enter on a focused answer: answers and the calculator closes`, s5.answered && !s5.open && !s5.btn, s5);
      await click('#nextBtn'); await sleep(40);
      await use(); await click('[data-act=tab][data-tab=learn]'); await sleep(40);
      const s6 = await state(); await click('[data-act=tab][data-tab=practice]'); await sleep(40); const s7 = await state();
      check(`${tag}: Learn mid-check: no button there; back on the same question the calculator is empty`, !s6.btn && s7.btn && s7.i === 2 && s7.hist === 0 && s7.expr === '', { s6, s7 });
      await use(); await click('[data-act=goto][data-n="3"]'); await sleep(40); await click('[data-act=goto][data-n="2"]'); await sleep(40);
      await click('[data-act=tab][data-tab=practice]'); await sleep(40); const s8 = await state();
      check(`${tag}: another level mid-check and back: the calculator is empty`, s8.btn && s8.n === 2 && s8.i === 2 && s8.hist === 0, s8);
      await use();
      await ev(`(()=>{for(let k=0;k<12&&!quiz.done;k++){if(!quiz.answered)document.querySelector('[data-act=answer]').click();document.getElementById('nextBtn').click();}return 1})()`); await sleep(40);
      const s9 = await state(); await click('[data-act=begin]'); await sleep(40); const s10 = await state();
      check(`${tag}: no button on the end screen; Try again: the calculator is empty`, !s9.btn && s10.btn && s10.i === 0 && s10.hist === 0, { s9, s10 });
      await use(); await ev(`(go({name:'level',n:3,tab:'practice'}),1)`); await click('[data-act=begin]'); await sleep(40); const s11 = await state();
      check(`${tag}: a new level's check: the calculator is empty`, s11.btn && s11.n === 3 && s11.hist === 0, s11);
      await use(); await ev(`(go({name:'level',n:1,tab:'practice'}),1)`); await click('[data-act=begin]'); await sleep(40); const s12 = await state();
      check(`${tag}: no button on Level 1 questions`, s12.n === 1 && !s12.btn && !s12.open, s12);
    }

    // Home: the marcher is drawn on the end dot with reduced motion (the tests run with reduced motion) and never loops
    await viewport(1366, 657, false); await load('/lessons/field-reading/?seed=3&field=hs');
    check('home: the marcher stands still on the end dot with reduced motion', await ev(`(()=>{const m=document.getElementById('herom');return !!m&&heroDone&&+m.getAttribute('transform').match(/translate\\(([-\\d.]+)/)[1]===HERO.x2})()`),
      await ev(`(()=>{const m=document.getElementById('herom');return m&&m.getAttribute('transform')})()`));

    // With motion allowed: it walks the move once (about 10 seconds), stops on the end dot and stays there
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await load('/lessons/field-reading/?seed=3&field=hs');
    const mx = () => ev(`+document.getElementById('herom').getAttribute('transform').match(/translate\\(([-\\d.]+)/)[1]`);
    const x0 = await mx(); await sleep(2500); const x1 = await mx();
    await until('heroDone', 15000); const x2 = await mx(); await sleep(2500); const x3 = await mx();
    check('home: with motion the marcher walks once and stops on the end dot (no loop)', x0 < x1 && x1 < 58 && x2 === 58 && x3 === 58, { x0, x1, x2, x3 });
    }

    // ====================== 2. The demo: unchanged ======================
    console.log(`\nDemo: ${BASE_REF} vs this branch (pixels and DOM)`);
    let same = 0; const diff = [], padded = [];
    const demoRun = async (ver, phone) => {
      const out = [], pre = ver === 'before' ? '/__before' : '';
      await load(`${pre}/try/?seed=21&freeze=1`);
      // The window as shown, plus the whole DOM and the page height (a full-page capture resizes the window, which re-renders
      // the demo at another layout mid-test).
      const snap = async label => { await sleep(120); out.push({ label, png: await shot(null, false),
        dom: await ev(`document.documentElement.scrollHeight+' '+scrollY+'\\n'+[...document.body.children].filter(e=>e.tagName!=='SCRIPT').map(e=>e.outerHTML.replace(/>\\s+</g,'><')).join('\\n')`) }); };
      await snap('start');
      await click('[data-act=start]'); await ev('window.scrollTo(0,0)');
      for (let i = 0; i < 4; i++) {
        await snap(`Q${i + 1}`);
        if (i === 1 && !phone) { await click('.calc-open'); await snap('Q2 calculator open'); await click('.calc-open'); }
        await ev(`(()=>{const q=run.q;let k=q.correct;if(${i % 2}){k=q.options.findIndex((o,j)=>j!==q.correct&&q.why&&q.why[o]);if(k<0)k=q.correct?0:1;}document.querySelector('[data-act=answer][data-i="'+k+'"]').click();return 1})()`);
        await snap(`Q${i + 1} answered`);
        await click('[data-act=next]'); await ev('window.scrollTo(0,0)');
      }
      await snap('end');
      return out;
    };
    const DEMO_SIZES = [...SIZES.map(([w, h]) => [w, h, false]), [1366, 657, true], [390, 844, true]];
    // Warm-up, not compared: the score screen is the first to use some web-font faces, and a face still downloading when the
    // screen is centred moves it by a pixel. One run of each version first, so both compared runs have every font ready.
    await viewport(1280, 800, false); await demoRun('before', false); await demoRun('after', false);
    for (const [w, h, dark] of DEMO_SIZES) {
      await viewport(w, h, dark);
      const B = await demoRun('before', w < 860), A = await demoRun('after', w < 860);
      if (B.length !== A.length) diff.push(`${w}x${h}: ${B.length} vs ${A.length} screens`);
      // The one change allowed (Phase 5a): a turf pad behind a field label a yard line would cross. The rest of the DOM must
      // be identical once the pad is taken out; those screens are listed, not failed.
      const unpad = d => d.replace(/ filter="url\(#[^)"]*pad\)"/g, '').replace(/<defs><filter id="[^"]*pad"[\s\S]*?<\/defs>/g, '');
      B.forEach((b, i) => { const a = A[i]; if (a && b.dom === a.dom && samePixels(b.png, a.png)) same++;
        else if (a && b.dom !== a.dom && b.dom === unpad(a.dom)) padded.push(`${w}x${h}${dark ? ' dark' : ''} ${b.label}`); else { diff.push(`${w}x${h}${dark ? ' dark' : ''} ${b.label}${a && b.dom !== a.dom ? (samePixels(b.png, a.png) ? ' (DOM only, same pixels)' : ' (DOM and pixels)') : ' (pixels)'}`);
        if (process.env.DIAG && a && b.dom !== a.dom) { let k = 0; while (k < b.dom.length && b.dom[k] === a.dom[k]) k++; console.log(`    ${w}x${h} ${b.label}: before …${JSON.stringify(b.dom.slice(k - 40, k + 120))}…\n      after …${JSON.stringify(a.dom.slice(k - 40, k + 120))}…`); } } });
    }
    console.log(`  ${same} demo screens identical (pixels and DOM), ${padded.length} with only a label pad added, ${diff.length} other changes`);
    if (padded.length) console.log('  label pad only: ' + padded.join(', '));
    check('demo: every screen identical before and after, at every size (apart from label pads)', diff.length === 0, diff);

    if (!process.env.DEMO_ONLY) {
    // ====================== 3. Screenshots for review: Level 1 on the whole field ======================
    // Replaces two of the phase5a screenshots: the halfway diagram and a formation on a phone.
    console.log('\nScreenshots: ' + OUT);
    // A Level 1 check with its areas in a set order, at question i (a concept slot set to the classic or whole-field bank)
    const l1At = (i, areas, extra) => ev(`(go({name:'level',n:1,tab:'practice'}),quiz=newQuiz(1),quiz.l1=${JSON.stringify(areas)},${extra || ''}quiz.i=${i},quiz.q=genQ(),preQuiz=null,render(),window.scrollTo(0,0),1)`);
    const AREAS = ['back', 'goal', 'front', 'fifty', 'side', 'front'];
    await viewport(1366, 657, false); await load('/lessons/field-reading/?seed=4&field=hs');
    await l1At(2, AREAS, `quiz.l1c=1,quiz.used=new Set([0,1,2,4,5]),`); await sleep(60);
    await ev(`(document.querySelector('[data-act=answer][data-i="'+quiz.q.correct+'"]').click(),window.scrollTo(0,0),1)`); await sleep(120); await shot('halfway-diagram-answered-1366x657', false);
    await viewport(390, 844, false); await load('/lessons/field-reading/?seed=4&field=hs');
    await l1At(1, ['back', 'front', 'goal', 'fifty', 'side', 'front']); await sleep(80); await shot('formation-390x844', true);
    console.log('  ' + fs.readdirSync(OUT).filter(f => f.endsWith('.png')).length + ' screenshots');
    }

    check('no page errors', errors.length === 0, errors);
  } catch (e) { fail++; console.log('  FAIL (exception) ' + e.stack); }
  console.log(`\n${pass} passed, ${fail} failed`);
  ws.close(); ch.kill(); server.close();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {}
  process.exit(fail ? 1 : 0);
})();
