// Learn click-through (Deck): the panels, Back / Next, keys and swipe, the saved place, the Practice lock, quick checks (not scored,
// not sent), images that are missing or there, and that every panel fits on every screen, on both field types.
// Drives headless Chrome over the DevTools protocol and serves docs/ itself; the hub is stubbed inside the page, so nothing is sent.
//   node --experimental-websocket tools/tests/learn.browser.js [outDir]
// SHOTS=1 also writes the review screenshots (every step, 1366 x 657 and 390 x 844) to <outDir> (default tools/tests/out/learn-deck).
// CHROME=<path to chrome.exe or msedge.exe> overrides the browser.
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.resolve(process.argv[2] || path.join(__dirname, 'out', 'learn-deck'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 8768, DBG = 9337, BASE = `http://localhost:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, extra) => { ok ? pass++ : fail++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra !== undefined && !ok ? '  -> ' + JSON.stringify(extra).slice(0, 600) : '')); };

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webp': 'image/webp' };
const PIXEL = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64'); // a 1 x 1 webp, standing in for the lesson's own images
let withImages = false;
const server = http.createServer((req, res) => {
  let u = decodeURIComponent(new URL(req.url, BASE).pathname);
  if (u.endsWith('/')) u += 'index.html';
  if (/\/img\/l1-\d\d-.*\.webp$/.test(u)) { if (!withImages) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'Content-Type': 'image/webp' }); return res.end(PIXEL); }
  const f = path.join(ROOT, 'docs', u);
  let buf = null;
  try { if (f.startsWith(path.join(ROOT, 'docs'))) buf = fs.readFileSync(f); } catch (e) { buf = null; }
  if (!buf) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(u)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(buf);
});

// Seeded Math.random; a stub hub (window.__reqs records every request); ?setup=<json> seeds localStorage (cleared first).
const PRELUDE = `(()=>{const q=new URLSearchParams(location.search);
  let a=(+(q.get('seed')||7))>>>0;Math.random=()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
  if(q.get('setup')){localStorage.clear();const s=JSON.parse(q.get('setup'));Object.keys(s).forEach(k=>localStorage.setItem(k,JSON.stringify(s[k])));}
  window.__reqs=[];
  const ans=o=>Promise.resolve(new Response(JSON.stringify(o),{headers:{'Content-Type':'application/json'}}));
  window.fetch=(u,o)=>{u=String(u);window.__reqs.push({u,body:o&&o.body?String(o.body):''});
    if(o&&o.method==='POST')return ans({ok:true});
    const p=new URL(u).searchParams,act=p.get('action'),f=q.get('field')||'hs';
    if(act==='join'||act==='progress'||act==='coachcheck')return ans({ok:true,classCode:p.get('class'),studentId:'S000000000001',name:'Alex R.',field:f,best:{},attempts:{},lastSent:null});
    return ans({ok:false});};})();`;

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mada-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + DBG, '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars',
    '--disable-gpu', '--force-color-profile=srgb', 'about:blank']);
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json(); if (targets.length) break; } catch (e) {} await sleep(200); }
  const pg = targets.find(t => t.type === 'page');
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params) => new Promise(res => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  const until = async (expr, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(60); } return false; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: PRELUDE });
  const errors = [];
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description) || m.params.exceptionDetails.text); });

  async function viewport(w, h) {
    const touch = w < 700;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 0 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
  }
  // The lesson as a student of a joined class (Level 1 open), or as a coach in preview. state: the saved progress to start from.
  async function openLesson({ field = 'hs', state = {}, preview = false, fresh = true, level = 1 } = {}) {
    if (level === 2) state = Object.assign({ best: { 1: 8 }, unlocked: 2 }, state);
    const saved = Object.assign({ name: '', hash: field, grid: true, best: {}, unlocked: 1, owner: 'S000000000001' }, state);
    const setup = preview ? {} : { 'mpr-class-v1': { classCode: 'TEST-01', studentId: 'S000000000001', name: 'Alex R.', field, joinedAt: '2026-01-01T00:00:00Z' }, 'cb-lesson-v1': saved };
    const qs = `?field=${field}` + (fresh ? `&setup=${encodeURIComponent(JSON.stringify(setup))}` : '');
    await send('Page.navigate', { url: 'about:blank' }); await sleep(60);
    await send('Page.navigate', { url: BASE + '/lessons/field-reading/' + qs + (preview ? '#coachclass=TEST-01&coachkey=KEY' : '') });
    await until(`document.readyState==='complete'&&!!document.getElementById('app')&&document.getElementById('app').children.length>0`);
    await ev('document.fonts.ready.then(()=>1)');
    if (preview) await until(`document.getElementById('clsChip').textContent==='Coach preview'`);
    await ev(`(()=>{const b=document.querySelector('[data-act=start]')||document.querySelector('[data-act=goto][data-n="1"]');if(b)b.click();return 1})()`); await sleep(120);
    if (level !== 1) { await ev(`(go({name:'level',n:${level},tab:'learn'}),1)`); await sleep(120); }
  }
  const click = sel => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(!b||b.disabled)return false;b.click();return true})()`);
  const pos = () => ev(`(document.querySelector('.dk-pos')||{}).textContent||''`);
  const title = () => ev(`(document.querySelector('.dk h2')||{}).textContent||''`);
  let N = 0;
  const key = async k => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: k === 'ArrowRight' ? 39 : 37 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k }); await sleep(60); };
  const swipe = async (dx, dy = 0) => { const x = 200, y = 400;
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx / 2, y: y + dy / 2 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); 
    // the page reads the end point from changedTouches: send the last position with the end
    await sleep(60); };
  const saved = () => ev(`JSON.parse(localStorage.getItem('cb-lesson-v1')||'{}')`);

  // ======================= 1. The click-through =======================
  console.log('Click-through');
  await viewport(1366, 657); await openLesson(); N = await ev('DECKS[1]().length');
  check('Level 1 Learn opens on panel 1', (await pos()) === `Level 1 · The field · 1 of ${N}` && (await title()) === 'One field, one map', await pos());
  check('Back is disabled on panel 1; progress dots, one per step', await ev(`document.getElementById('dkPrev').disabled&&document.querySelectorAll('.dk-dots i').length===${N}&&document.querySelectorAll('.dk-dots i.cur').length===1`));
  await click('#dkNext');
  check('Next moves to panel 2, Back returns', (await pos()).includes(`2 of ${N}`) && (await click('#dkPrev')) && (await pos()).includes(`1 of ${N}`));
  await key('ArrowRight'); await key('ArrowRight');
  check('arrow keys: right, right goes to panel 3', (await pos()).includes(`3 of ${N}`), await pos());
  await key('ArrowLeft');
  check('arrow key left goes back', (await pos()).includes(`2 of ${N}`), await pos());
  await ev(`(()=>{const i=document.createElement('input');i.id='tmpIn';document.body.appendChild(i);i.focus();return 1})()`);
  await key('ArrowRight');
  check('arrow keys do nothing while typing in a field', (await pos()).includes(`2 of ${N}`), await pos());
  await ev(`document.getElementById('tmpIn').remove()`);
  for (let k = 0; k < 10; k++) await key('ArrowRight');
  const ckIdx = await ev(`DECKS[1]().findIndex(s=>s.kind==='check')`);
  check('keys stop at the quick check until it is answered', (await ev('dk.i')) === ckIdx, [await ev('dk.i'), ckIdx]);
  await key('ArrowLeft');
  check('Back still works from the quick check', (await ev('dk.i')) === ckIdx - 1, await ev('dk.i'));

  // ======================= 2. Quick check: not scored, not sent, retry =======================
  console.log('Quick check');
  await openLesson(); for (let k = 0; k < ckIdx; k++) await click('#dkNext');
  check('quick check: question, four options, Next disabled', (await ev(`document.querySelectorAll('#dkOpts .opt').length===4&&document.getElementById('dkNext').disabled&&/front hash from the front sideline/.test(document.querySelector('.dk-text').textContent)`)));
  const wrong = await ev(`(()=>{const s=DECKS[1]()[dk.i];return s.options.findIndex((o,j)=>j!==s.correct)})()`);
  await click(`#dkOpts .opt[data-i="${wrong}"]`);
  check('a wrong answer: that option is greyed, "Not quite" with why, Next still disabled, retry possible', await ev(`document.querySelector('#dkOpts .opt[data-i="${wrong}"]').disabled&&/Not quite/.test(document.querySelector('.fb-box').textContent)&&document.getElementById('dkNext').disabled&&document.querySelectorAll('#dkOpts .opt:not(:disabled)').length===3`));
  await click(`#dkOpts .opt[data-i="${await ev('DECKS[1]()[dk.i].correct')}"]`);
  check('the right answer: explanation shown, Next enabled', await ev(`!!document.querySelector('.fb.ok')&&!document.getElementById('dkNext').disabled`));
  check('not scored and not sent: no best score, nothing queued, no request to the hub for it', await ev(`Object.keys(S.best).length===0&&!localStorage.getItem('mpr-queue-v1')&&!window.__reqs.some(r=>/result/i.test(r.body))`));
  if (ckIdx < N - 1) { await click('#dkNext'); check('after the check, Next moves on', (await ev('dk.i')) === ckIdx + 1, await ev('dk.i')); }
  else check('the last step offers "Start the practice check", now enabled', await ev(`/Start the practice check/.test(document.getElementById('dkNext').textContent)&&!document.getElementById('dkNext').disabled`));

  // ======================= 3. Saved place =======================
  console.log('Saved place');
  await openLesson(); await click('#dkNext'); await click('#dkNext');
  const sv = await saved();
  check('the place is saved (at and far)', sv.learn && sv.learn['1'] && sv.learn['1'].at === 2 && sv.learn['1'].far === 2, sv.learn);
  await openLesson({ fresh: false });
  check('after a reload, Level 1 Learn opens where the student left off', (await pos()).includes(`3 of ${N}`), await pos());
  await click('#dkPrev'); await openLesson({ fresh: false });
  check('going back is remembered too', (await pos()).includes(`2 of ${N}`), await pos());
  await openLesson({ preview: true }); await click('#dkNext'); await click('#dkNext');
  check('coach preview: moves, saves nothing', (await pos()).includes(`3 of ${N}`) && !((await saved()).learn));
  await openLesson({ preview: true, fresh: false });
  check('coach preview: a reload starts at panel 1', (await pos()).includes(`1 of ${N}`), await pos());

  // ======================= 4. Practice lock =======================
  console.log('Practice lock');
  const tabLocked = () => ev(`(()=>{const t=document.querySelector('.tab[data-tab=practice]');return {disabled:t.disabled,note:!!document.getElementById('tabnote')}})()`);
  const lockOn = () => ev(`(DECK_LOCK=true,render(),1)`);
  await openLesson(); await lockOn();
  let t = await tabLocked();
  check('a new student: the Practice tab is locked, with the reason shown', t.disabled && t.note, t);
  await ev(`document.querySelector('.tab[data-tab=practice]').click()`);
  check('clicking the locked tab does nothing', (await ev('view.tab')) === 'learn');
  await ev(`(S.learn[1]={at:${N - 1},far:${N - 1}},render(),1)`); t = await tabLocked();
  check('after the whole lesson (the last panel reached) it opens', !t.disabled && !t.note, t);
  await openLesson({ state: { best: { 1: 8 }, unlocked: 2 } }); await lockOn(); await ev(`(view={name:'level',n:1,tab:'learn'},render(),1)`); t = await tabLocked();
  check('a student who already passed Level 1 is treated as finished', !t.disabled, t);
  await openLesson({ preview: true }); await lockOn(); t = await tabLocked();
  check('coach preview is never locked', !t.disabled, t);
  await openLesson({ state: {} }); await lockOn(); await ev(`(view={name:'level',n:3,tab:'learn'},render(),1)`); t = await tabLocked();
  check('a level without a deck yet is never locked (Level 3)', !t.disabled, t);

  // ======================= Level 2 deck =======================
  console.log('Level 2 deck');
  await openLesson({ level: 2 });
  const L2 = await ev(`DECKS[2]().map(s=>s.id)`), N2 = L2.length;
  check('Level 2: 14 panels and 3 quick checks, in order', L2.join() === 'p1,p2,p3,p4,p5,p6,q1,p7,p8,q2,p9,p10,p11,p12,p13,q3,p14', L2);
  check('Level 2 opens on panel 1', (await pos()) === `Level 2 · The one question · 1 of ${N2}` && (await title()) === 'One question', await pos());
  await click('#dkNext'); await key('ArrowRight'); await click('#dkPrev');
  check('Level 2: Next, arrow key, Back', (await pos()).includes(`2 of ${N2}`), await pos());
  await openLesson({ level: 2, fresh: false });
  check('Level 2: the place comes back after a reload', (await pos()).includes(`2 of ${N2}`), await pos());
  await lockOn(); t = await tabLocked();
  check('Level 2: Practice locked until the lesson is finished', t.disabled && t.note, t);
  await ev(`(S.learn[2].far=${N2 - 1},render(),1)`); t = await tabLocked();
  check('Level 2: open after the last panel', !t.disabled, t);
  await openLesson({ level: 2, state: { best: { 1: 8, 2: 8 }, unlocked: 3, l2v: 2 } }); t = await tabLocked();
  check('Level 2: a student who already passed is not locked', !t.disabled, t);
  await openLesson({ level: 2, preview: true }); await click('#dkNext'); t = await tabLocked();
  check('Level 2: coach preview is not locked and saves nothing', !t.disabled && !((await saved()).learn), t);
  await openLesson({ level: 2 });
  for (let i = 0; i < N2; i++) {
    const st = await ev(`(()=>{const s=DECKS[2]()[dk.i];return {kind:s.kind||'',c:s.correct,n:s.options&&s.options.length}})()`);
    if (st.kind === 'check') {
      const id = L2[i];
      check(`Level 2 ${id}: Next off until answered`, await ev(`document.getElementById('dkNext').disabled`));
      await click(`#dkOpts .opt[data-i="${(st.c + 1) % st.n}"]`);
      check(`Level 2 ${id}: a wrong answer says why, Next still off`, await ev(`/Not quite/.test(document.querySelector('.fb-box').textContent)&&document.querySelector('.fb-box .fb p+p').textContent.length>20&&document.getElementById('dkNext').disabled`));
      await click(`#dkOpts .opt[data-i="${st.c}"]`);
      check(`Level 2 ${id}: right answer enables Next`, await ev(`!!document.querySelector('.fb.ok')&&!document.getElementById('dkNext').disabled`));
    }
    if (i < N2 - 1) await click('#dkNext');
  }
  check('Level 2 checks are not scored or sent', await ev(`S.best[2]===undefined&&!localStorage.getItem('mpr-queue-v1')&&!window.__reqs.some(r=>/result/i.test(r.body))`));
  check('Level 2: the last panel offers the practice check', await ev(`/Start the practice check/.test(document.getElementById('dkNext').textContent)`));
  await click('#dkNext');
  check('it opens the Level 2 practice check', (await ev(`view.tab+view.n`)) === 'practice2');
  await ev(`(go({name:'level',n:2,tab:'learn'}),dk.i=13,render(),1)`);
  const bars = await ev(`[...document.querySelectorAll('.dk .ssbar')].map(r=>({v:+r.querySelector('.bar').style.getPropertyValue('--len'),w:r.querySelector('.bar').getBoundingClientRect().width}))`);
  check('Level 2 step-length bars are to scale', bars.length >= 4 && bars.every(b => Math.abs(b.w / b.v - bars[0].w / bars[0].v) < 0.1), bars);

  // ======================= 5. Images =======================
  console.log('Images');
  withImages = false; await openLesson(); await sleep(250);
  check('image missing: panel 1 shows its text only, centred', await ev(`(()=>{const d=document.querySelector('.dk');return d.classList.contains('noart')&&!document.querySelector('.dk-img')&&getComputedStyle(document.querySelector('.dk .dk-main')).textAlign==='center'&&document.querySelector('.dk-text').textContent.length>20})()`));
  withImages = true; await openLesson(); await sleep(250);
  check('image there: 16:10, beside the text', await ev(`(()=>{const i=document.querySelector('.dk-img');if(!i)return false;const r=i.getBoundingClientRect();return Math.abs(r.width/r.height-1.6)<0.03&&r.left>document.querySelector('.dk .side').getBoundingClientRect().left+100})()`));
  check('the image has alt text', await ev(`document.querySelector('.dk-img').alt.length>10`));
  withImages = false;

  // ======================= 6. Swipe (phone) =======================
  console.log('Swipe');
  await viewport(390, 844); await openLesson();
  const sw = async dx => ev(`(()=>{const el=document.querySelector('.dk .dk-text'),mk=(t,x,y)=>new TouchEvent(t,{bubbles:true,cancelable:true,touches:t==='touchend'?[]:[new Touch({identifier:1,target:el,clientX:x,clientY:y})],changedTouches:[new Touch({identifier:1,target:el,clientX:x,clientY:y})]});
    el.dispatchEvent(mk('touchstart',200,400));el.dispatchEvent(mk('touchend',${200 + dx},400));return 1})()`);
  await sw(-90); await sleep(60);
  check('swipe left goes to the next panel', (await pos()).includes(`2 of ${N}`), await pos());
  await sw(90); await sleep(60);
  check('swipe right goes back', (await pos()).includes(`1 of ${N}`), await pos());
  await sw(-30); await sleep(60);
  check('a short drag does nothing', (await pos()).includes(`1 of ${N}`), await pos());
  await ev(`(()=>{const el=document.querySelector('.dk .dk-text'),mk=(t,x,y)=>new TouchEvent(t,{bubbles:true,touches:t==='touchend'?[]:[new Touch({identifier:1,target:el,clientX:x,clientY:y})],changedTouches:[new Touch({identifier:1,target:el,clientX:x,clientY:y})]});
    el.dispatchEvent(mk('touchstart',200,300));el.dispatchEvent(mk('touchend',100,500));return 1})()`);
  check('a mostly vertical drag (scrolling) does nothing', (await pos()).includes(`1 of ${N}`), await pos());
  await sw(-90); await sw(-90); await sw(-90); await sw(-90); await sw(-90); await sw(-90); await sleep(60);
  check('swiping stops at the quick check until it is answered', (await ev('dk.i')) === ckIdx, await ev('dk.i'));

  // ======================= 7. Fit, and the same panel and buttons on every step =======================
  console.log('Fit');
  const SIZES = [[1366, 657], [1280, 800], [1440, 900], [1920, 1080], [768, 1024], [390, 844], [375, 700]];
  const answerCheck = () => ev(`(()=>{const n=view.n,s=DECKS[n]()[dk.i];if(s.kind==='check'&&!ckDone(n,dk.i)){dk.ok.add(n+':'+dk.i);render();}return 1})()`);
  const MEASURE = `(()=>{const d=document.querySelector('.dk'),r=d.getBoundingClientRect(),de=document.documentElement,f=d.querySelector('.play svg'),fr=f&&f.getBoundingClientRect(),
    pv=document.getElementById('dkPrev').getBoundingClientRect(),nx=document.getElementById('dkNext').getBoundingClientRect(),side=d.querySelector('.side'),tx=d.querySelector('.dk-text').getBoundingClientRect(),
    rd=e=>[Math.round(e.left*10)/10,Math.round(e.top*10)/10];
    const bar=d.querySelector('.dk-bar').getBoundingClientRect(),ps=d.querySelector('.dk-pos').getBoundingClientRect();
    return {bar:[Math.round(bar.height),Math.round(ps.height)],over:de.scrollHeight-innerHeight,x:de.scrollWidth-innerWidth,panel:[Math.round(r.left*10)/10,Math.round(r.top*10)/10,Math.round(r.width*10)/10,Math.round(r.height*10)/10],prev:rd(pv),next:rd(nx),
      clipped:d.scrollHeight>d.clientHeight+1||side.scrollHeight>side.clientHeight+1,clip:[d.scrollHeight,d.clientHeight,side.scrollHeight,side.clientHeight],fig:fr?[Math.round(fr.width),Math.round(fr.height)]:null,
      figInside:fr?(fr.left>=r.left-1&&fr.right<=r.right+1&&fr.top>=r.top-1&&fr.bottom<=r.bottom+1):true,textInside:tx.right<=r.right+1}})()`;
  // text on the field (labels, numbers) with no pad that a yard line runs through
  const CROSSED = `(()=>{const out=[];document.querySelectorAll('.dk .play svg.field').forEach(sv=>{const ls=[...sv.querySelectorAll('line.yl')].map(l=>+l.getAttribute('x1'));
    sv.querySelectorAll('text.ref-label,text.dmark,text.third-label').forEach(t=>{if(t.getAttribute('filter'))return;const b=t.getBBox();if(ls.some(x=>x>b.x+0.05&&x<b.x+b.width-0.05))out.push(t.textContent)});});return out})()`;
  const bad = {}, push = (k, m) => (bad[k] = bad[k] || []).push(m);
  const SAME = {}, BARS = {};
  for (const LV of [1, 2]) for (const imgs of LV === 1 ? [false, true] : [false]) for (const field of ['hs', 'college']) for (const [w, h] of SIZES) {
    withImages = imgs; await viewport(w, h); await openLesson({ field, level: LV }); await sleep(150);
    const N = await ev(`DECKS[${LV}]().length`);
    for (let i = 0; i < N; i++) {
      const isCheck = (await ev(`DECKS[${LV}]()[dk.i].kind`)) === 'check';
      for (const answered of isCheck ? [false, true] : [false]) {
        if (answered) await answerCheck();
        const m = await ev(MEASURE); const k = `L${LV} ${field} ${w}x${h} step ${i + 1}${imgs ? ' (with images)' : ''}${answered ? ' answered' : ''}`;
        const desktop = w >= 860;
        if (m.x > 0) push('x', `${k}: ${m.x}px sideways`);
        if (desktop && m.over > 0) push('over', `${k}: page ${m.over}px taller than the window`);
        if (desktop && m.clipped) push('clipped', `${k}: content taller than the panel ${JSON.stringify(m.clip)}`);
        if (!m.figInside || !m.textInside) push('inside', `${k}: figure ${JSON.stringify(m.fig)} outside the panel`);
        if (m.fig && w < 860 && m.fig[1] > h * 0.62) push('tall', `${k}: figure ${m.fig[1]}px tall`);
        (BARS[`L${LV} ${field} ${w}x${h}`] = BARS[`L${LV} ${field} ${w}x${h}`] || new Set()).add(JSON.stringify(m.bar));
        const cr = await ev(CROSSED); if (cr.length) push('crossed', `${k}: ${cr.join(', ')}`);
        if (desktop) { const key = `L${LV} ${field} ${w}x${h}${imgs ? ' img' : ''}`; (SAME[key] = SAME[key] || []).push({ k, panel: m.panel, prev: m.prev, next: m.next, bar: m.bar }); }
      }
      if (i < N - 1) { await answerCheck(); await click('#dkNext'); await sleep(40); }
    }
  }
  withImages = false;
  check('no sideways scroll on any step, any size, both fields', !bad.x, bad.x);
  check('desktop: no step makes the page scroll (1366x657, 1280x800, 1440x900, 1920x1080)', !bad.over, bad.over);
  check('desktop: nothing is cut off inside the panel (every step, answered or not)', !bad.clipped, bad.clipped);
  check('every figure and text sits inside its panel', !bad.inside, bad.inside);
  check('phones and tablets: the figure never takes more than 62% of the window', !bad.tall, bad.tall);
  check('no field label or number has a yard line through it', !bad.crossed, bad.crossed);
  const diff = [];
  for (const [key, list] of Object.entries(SAME)) { const a = list[0]; for (const e of list) if (JSON.stringify([e.panel, e.prev, e.next]) !== JSON.stringify([a.panel, a.prev, a.next])) diff.push(`${key}: ${e.k} panel ${e.panel} back ${e.prev} next ${e.next} vs step 1: panel ${a.panel} back ${a.prev} next ${a.next}`); }
  check('desktop: every step (text only, figure, quick check) has the same panel size and Back / Next in the same place', diff.length === 0, diff.slice(0, 4));

  const wraps = Object.entries(BARS).filter(([, v]) => v.size !== 1).map(([k, v]) => k + ' ' + [...v].join(' '));
  check('the progress line is the same height on every step (never wraps), every size', wraps.length === 0, wraps);

  // ======================= 8. Phones: order; the figures =======================
  console.log('Phone order and figures');
  await viewport(390, 844); await openLesson({ field: 'hs' });
  const order = [];
  for (let i = 0; i < N; i++) {
    const o = await ev(`(()=>{const q=s=>{const e=document.querySelector(s);return e?e.getBoundingClientRect().top+scrollY:null};return {bar:q('.dk-bar'),h2:q('.dk h2'),fig:q('.dk .play svg, .dk .play img'),text:q('.dk-text'),nav:q('.dk-nav')}})()`);
    const seq = [o.bar, o.h2, o.fig, o.text, o.nav].filter(v => v !== null);
    if (!seq.every((v, j) => j === 0 || v >= seq[j - 1])) order.push(`step ${i + 1}: ${JSON.stringify(o)}`);
    if (i < N - 1) { await answerCheck(); await click('#dkNext'); }
  }
  check('phones: progress line, title, figure, text, Back / Next, in that order, on every step', order.length === 0, order);
  const goStep = id => ev(`(()=>{const k=DECKS[1]().findIndex(s=>s.id==='${id}');for(let j=0;j<=k;j++){const st=DECKS[1]()[j];if(st.kind==='check')dk.ok.add('1:'+j)}dk.i=k;render();return k})()`);
  for (const [w, h] of [[1366, 657], [390, 844]]) {
    await viewport(w, h); await openLesson({ field: 'hs' }); await goStep('p5'); await sleep(60);
    const g = await ev(`(()=>{const sv=document.querySelector('.dk .play svg'),vb=sv.getAttribute('viewBox').split(' ').map(Number),sc=sv.getBoundingClientRect().width/vb[2],
      th=document.querySelector('.third'),ap=[...sv.querySelectorAll('rect')].filter(r=>getComputedStyle(r).fill&&r.getAttribute('fill')==='var(--apron)'),top=ap.find(r=>+r.getAttribute('y')<=vb[1]+0.01);
      const lab=[...sv.querySelectorAll('text')].map(t=>t.textContent),ar=sv.querySelector('path.arrow');
      return {sliver:+th.getAttribute('height'),sliverPx:th.getBoundingClientRect().height,gridPx:sc,band:top?+top.getAttribute('height'):0,lab,arrow:!!ar,y:+th.getAttribute('y')}})()`);
    check(`${w}x${h} panel 5: the sliver is 1/3 of one grid step, just past the 85 line`, Math.abs(g.sliver - 1 / 3) < 0.01 && Math.abs(g.sliverPx - g.gridPx / 3) < 1.5 && Math.abs(g.y + 85 + 1 / 3) < 0.01, g);
    check(`${w}x${h} panel 5: "Back sideline · 85" on the line, the note outside the sliver with a pointer, no large dark band`, g.lab.includes('Back sideline · 85') && g.lab.includes('⅓ step, not counted') && g.arrow && g.band <= 1.3, g);
    await goStep('p4'); await sleep(60);
    const p4 = await ev(`(()=>{const sv=document.querySelector('.dk .play svg'),t=[...sv.querySelectorAll('text')];const nums=t.filter(x=>x.classList.contains('dmark'));
      return {sl:t.some(x=>x.textContent==='Front sideline'),nums:nums.map(x=>x.textContent),padded:nums.every(x=>x.getAttribute('filter'))}})()`);
    check(`${w}x${h} panel 4: "Front sideline" at 0; the 0 / 28 / 57 numbers padded`, p4.sl && p4.nums.length === 3 && p4.padded, p4);
  }

  // ======================= Screenshots =======================
  if (process.env.SHOTS) {
    const dir = path.join(__dirname, 'out', 'l2-learn'); fs.mkdirSync(dir, { recursive: true });
    for (const [w, h, ids] of [[1366, 657, ['p2', 'p6', 'p11', 'p12', 'q2']], [390, 844, ['p12']]]) {
      await viewport(w, h); await openLesson({ field: 'hs', level: 2 });
      for (const id of ids) {
        await ev(`(()=>{const st=DECKS[2](),k=st.findIndex(s=>s.id==='${id}');st.forEach((x,j)=>{if(j<k&&x.kind==='check')dk.ok.add('2:'+j)});dk.i=k;render();return 1})()`); await sleep(150);
        const full = w < 700, wd = await ev('document.documentElement.clientWidth'), ht = await ev('document.documentElement.scrollHeight');
        const r = await send('Page.captureScreenshot', full ? { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: wd, height: Math.max(ht, h), scale: 1 } } : { format: 'png' });
        fs.writeFileSync(path.join(dir, `${id[0] === 'q' ? 'quick-check-' + id[1] : 'panel-' + String(+id.slice(1)).padStart(2, '0')}-${w}x${h}.png`), Buffer.from(r.result.data, 'base64'));
      }
    }
    console.log('  Level 2 screenshots in ' + dir);
  }
  if (process.env.SHOTS) {
    fs.mkdirSync(OUT, { recursive: true });
    for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT, f));
    const SHOT = [[1366, 657, ['p1', 'p5', 'p9', 'p11', 'p15', 'q2']], [390, 844, ['p4', 'p11']]];
    for (const [w, h, ids] of SHOT) {
      await viewport(w, h); await openLesson({ field: 'hs' });
      for (const id of ids) {
        await goStep(id); await sleep(150);
        const full = w < 700, wd = await ev('document.documentElement.clientWidth'), ht = await ev('document.documentElement.scrollHeight');
        const r = await send('Page.captureScreenshot', full ? { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: wd, height: Math.max(ht, h), scale: 1 } } : { format: 'png' });
        fs.writeFileSync(path.join(OUT, `${id[0] === 'q' ? 'quick-check-' + id[1] : 'panel-' + String(+id.slice(1)).padStart(2, '0')}-${w}x${h}.png`), Buffer.from(r.result.data, 'base64'));
      }
    }
    console.log('  screenshots in ' + OUT);
  }
  check('no page errors', errors.length === 0, errors);
  console.log(`\n${pass} passed, ${fail} failed`);
  ch.kill(); server.close();
  process.exit(fail ? 1 : 0);
})();
