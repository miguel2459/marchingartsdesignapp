// Level 1 on the whole field (FULL_FIELD): generator checks, no browser. The shared code is read from the lesson, between the
// demo-sync:js markers, with a seeded Math.random. Thousands of runs per field type (high school 28/57/85, college 32/53/85):
// every answer is right (an independent parser turns each name back into coordinates and checks the closest-line rule), the
// 4 options are distinct, nothing is on a midpoint, letters don't overlap, every run covers the back hash, the 50, a goal line,
// a sideline and the front hash, formations are real (whole steps, on the field, a near miss lettered), the back-of-field
// concept is asked in every run, and Levels 2-4 still name depth from the front sideline and front hash exactly as before
// (only "off the front sideline" became "behind the front sideline").
//   node tools/tests/l1.test.js [runs per field type, default 5000]
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RUNS = +process.argv[2] || 5000;
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'lessons', 'field-reading', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const m = /\/\* demo-sync:js:start[^\n]*\n([\s\S]*?)\/\* demo-sync:js:end \*\//.exec(html);
if (!m) throw new Error('demo-sync:js markers not found');
const PRE = `var __s=1;Math.random=()=>{__s=(__s+0x6D2B79F5)|0;let t=Math.imul(__s^(__s>>>15),1|__s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
var FIELDS={hs:{fh:28,bh:57,bs:85},college:{fh:32,bh:53,bs:85}},FIELD_STEPS={hs:28,college:32},DEPTH=85,FULL_FIELD=true,FIELD_Q=null;
var S={hash:'hs'};var H=()=>FIELD_STEPS[FIELD_Q||S.hash];var hashName=()=>S.hash==='hs'?'a high school field':'a college field';
var innerWidth=1366,innerHeight=657;`;
const ctx = {};
vm.runInNewContext(PRE + m[1] + `\nthis.api={gen1,GEN:{2:gen2,3:gen3,4:gen4},P1,
  posDesc:p=>withFullDepth(()=>posDesc(p)),depDesc:y=>withFullDepth(()=>depDesc(y)),frontDesc:depDesc,latDesc,fieldSVG,seed:v=>{__s=v;},setFF:v=>{FULL_FIELD=v;},setField:f=>{S.hash=f;}};`, ctx);
const A = ctx.api;

let pass = 0, fail = 0;
const fails = {};
const check = (name, ok, got) => { if (ok) { pass++; return; } fail++; fails[name] = fails[name] || { n: 0, eg: got }; fails[name].n++; };

// Independent naming: coordinates from a name, and the closest-line rule.
function parseLat(t) {
  const lx = (sd, ln) => ln === '50' ? 80 : ln === 'goal line' ? (sd === 'S1' ? 0 : 160) : (sd === 'S1' ? 8 * (+ln / 5) : 160 - 8 * (+ln / 5));
  let r = /^On the (?:(S[12]) (goal line|\d+)|(50))$/.exec(t); if (r) return r[3] ? 80 : lx(r[1], r[2]);
  r = /^(\d+(?:\.\d+)?) steps? toward Side ([12]) off the 50$/.exec(t); if (r) return 80 + (r[2] === '1' ? -1 : 1) * +r[1];
  r = /^(\d+(?:\.\d+)?) steps? (inside|outside) the (S[12]) (goal line|\d+)$/.exec(t); if (!r) return null;
  const L = lx(r[3], r[4]), toward50 = r[3] === 'S1' ? 1 : -1; return L + (r[2] === 'inside' ? 1 : -1) * toward50 * +r[1];
}
function parseDep(t, F) {
  const ref = { 'front sideline': 0, 'front hash': F.fh, 'back hash': F.bh, 'back sideline': F.bs };
  let r = /^on the (front sideline|front hash|back hash|back sideline)$/.exec(t); if (r) return { y: ref[r[1]], ref: ref[r[1]] };
  r = /^(\d+(?:\.\d+)?) steps? (behind|in front of) the (front sideline|front hash|back hash|back sideline)$/.exec(t); if (!r) return null;
  return { y: ref[r[3]] + (r[2] === 'behind' ? 1 : -1) * +r[1], ref: ref[r[3]] };
}
function parsePos(t, F) { const i = t.indexOf(', '); if (i < 0) return null; const x = parseLat(t.slice(0, i)), d = parseDep(t.slice(i + 2), F);
  return x === null || !d ? null : { x, y: d.y, ref: d.ref }; }
const refsOf = F => [0, F.fh, F.bh, F.bs];
const mids = F => [F.fh / 2, (F.fh + F.bh) / 2, (F.bh + F.bs) / 2];
const closestOK = (y, ref, F) => refsOf(F).every(r => r === ref || Math.abs(y - ref) < Math.abs(y - r));
const onMid = (y, F) => mids(F).some(v => Math.abs(v - y) < 1e-9);
const latOK = x => { const k = Math.round(x / 8), off = Math.abs(x - 8 * k); return off < 4; }; // Level 1 never uses the 4-step halfway

const plain = s => String(s).replace(/<[^>]+>/g, '');
for (const fld of ['hs', 'college']) {
  A.setField(fld); A.setFF(true); A.seed(fld === 'hs' ? 101 : 202);
  const F = { hs: { fh: 28, bh: 57, bs: 85 }, college: { fh: 32, bh: 53, bs: 85 } }[fld];
  let finds = 0, names = 0, forms = {};
  for (let run = 0; run < RUNS; run++) {
    const qz = { n: 1, i: 0, used: new Set() }, seen = { back: 0, fifty: 0, goal: 0, side: 0, front: 0 };
    let wholeConcept = 0;
    for (let i = 0; i < 8; i++) {
      qz.i = i; const q = A.gen1(qz), t = A.P1[i];
      check(`${fld}: 4 distinct options`, q.options.length === 4 && new Set(q.options.map(plain)).size === 4, q.options);
      check(`${fld}: correct index in range`, q.correct >= 0 && q.correct < 4, q.correct);
      if (t === 'concept') {
        if (/back hash|back sideline/.test(q.prompt) && !/^"4 behind the front hash"/.test(q.prompt)) wholeConcept++;
        if (/halfway between the S1 30/.test(q.prompt)) check(`${fld}: halfway question has the field and both rulers after answering`, !!q.field && q.field.rulers.length === 2 && q.field.rulers.every(r => r.after), q.field);
        if (/Which direction is "inside"/.test(q.prompt) || /"4 behind the front hash"/.test(q.prompt)) check(`${fld}: inside / 4 behind questions have a field and a reveal`, !!q.field && !!q.reveal, q.prompt);
        continue;
      }
      let p;
      if (t === 'name') { names++; p = q.field.pts[0];
        const ans = plain(q.options[q.correct]), got = parsePos(ans, F);
        check(`${fld} name: the answer parses back to the dot`, got && got.x === p.x && got.y === p.y, { ans, p });
        check(`${fld} name: named from the closest line`, got && closestOK(p.y, got.ref, F), { ans, p });
        for (const o of q.options) { const g = parsePos(plain(o), F);
          check(`${fld} name: every option parses, off midpoints, closest-line rule`, g && !onMid(g.y, F) && closestOK(g.y, g.ref, F) && g.y >= 0 && g.y <= F.bs && g.x >= 0 && g.x <= 160, { o, g }); }
      } else { finds++;
        const L = q.field.pts.filter(d => d.cls === 'opt'), me = L.find(d => d.opt === q.correct);
        p = me; const giv = parsePos(q.givens[0].value, F);
        check(`${fld} find: "Your dot" parses to the correct letter's dot`, giv && giv.x === me.x && giv.y === me.y, { giv, me });
        check(`${fld} find: named from the closest line`, giv && closestOK(me.y, giv.ref, F), q.givens[0].value);
        check(`${fld} find: 4 lettered dots, A-D, distinct names, 2+ steps apart, off midpoints`, L.length === 4 && L.map(d => d.label).join('') === 'ABCD' &&
          new Set(L.map(d => A.posDesc(d))).size === 4 && L.every((a, i) => L.slice(i + 1).every(b => Math.hypot(a.x - b.x, a.y - b.y) >= 2)) && L.every(d => !onMid(d.y, F) && latOK(d.x)), L);
        if (q.form) { forms[q.form.shape] = (forms[q.form.shape] || 0) + 1;
          const all = q.field.pts;
          check(`${fld} find: formation dots on whole steps, on the field (no end zone)`, all.every(d => Number.isInteger(d.x) && Number.isInteger(d.y) && d.x >= 0 && d.x <= 160 && d.y >= 0 && d.y <= F.bs), all);
          const ry = parseDep(A.depDesc(me.y), F).ref, k = Math.round(me.x / 8);
          const tough = L.filter(d => d !== me).some(d => (d.y === me.y && (d.x === 16 * k - me.x || d.x === 160 - me.x)) || (d.x === me.x && d.y === 2 * ry - me.y) ||
            Math.hypot(d.x - me.x, d.y - me.y) <= q.form.iv + 1e-9 || (d.x === me.x && Math.abs(d.y - me.y) === 1));
          check(`${fld} find: a near miss is lettered (mirror twin or a neighbour)`, tough, { L, form: q.form });
        } else check(`${fld} find: built as a formation`, false, q.prompt);
        // letters: placed by the field drawing (desktop crop); boxes of letters never overlap each other or another dot's X
        const spec = JSON.parse(JSON.stringify(q.field)); spec.crop = { aspect: 2 }; spec.minW = 40; A.fieldSVG(spec);
        const box = d => ({ x0: d.x + d.lx - 0.6, x1: d.x + d.lx + 0.6, y0: d.y + d.ly, y1: d.y + d.ly + 1.68 }); // Barlow Condensed capital at 2.4
        const ov = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.05 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.05;
        const lb = spec.pts.filter(d => d.cls === 'opt').map(d => ({ d, b: box(d) }));
        const clash = []; lb.forEach((a, i) => { lb.slice(i + 1).forEach(b => { if (ov(a.b, b.b)) clash.push(a.d.label + '/' + b.d.label); });
          spec.pts.forEach(o => { if (o !== a.d && ov(a.b, { x0: o.x - 0.45, x1: o.x + 0.45, y0: o.y - 0.45, y1: o.y + 0.45 })) clash.push(a.d.label + '/X'); });
          (spec.refBoxes || []).forEach(r => { if (ov(a.b, r)) clash.push(a.d.label + '/hash label'); }); });
        // 2x rule: a letter's middle is at least twice as far from every other dot as from its own X
        const far = L.every(d => { const cx = d.x + d.lx, cy = d.y + d.ly + 0.84, own = Math.hypot(cx - d.x, cy - d.y);
          return d.anchor === 'middle' && q.field.pts.every(o => o === d || Math.hypot(cx - o.x, cy - o.y) >= 2 * own); });
        check(`${fld} find: every letter is 2x closer to its own X than to any other dot`, far, q.field.pts);
        // outside, one side: lines square to the line and all the same way; boxes and arcs away from the centre
        if (q.form) { const all = q.field.pts, xs = all.map(d => d.x), ys = all.map(d => d.y), v = d => [d.lx, d.ly + 0.84], sh = q.form.shape;
          let out;
          if (sh === 'h' || sh === 'v' || sh === 'd') { const dx = all[1].x - all[0].x, dy = all[1].y - all[0].y;
            out = L.every(d => Math.abs(v(d)[0] * dx + v(d)[1] * dy) / Math.hypot(dx, dy) < 0.03 && Math.hypot(v(d)[0] - v(L[0])[0], v(d)[1] - v(L[0])[1]) < 0.02); }
          else { // no dot of the formation lies further out than the letter's own dot in the letter's direction (box), or the letter leaves the hull (arc)
            out = L.every(d => all.every(o => (o.x - d.x) * v(d)[0] + (o.y - d.y) * v(d)[1] <= 0.05)); }
          check(`${fld} find: letters outside the formation, on one side of a line (${sh})`, out, { sh, all }); }
        // 2+ steps of field from any dot or letter to the figure edge, at every crop shape
        for (const [aspect, minW] of [[1.6, 32], [2, 40], [2.2, 40], [2.7, 40]]) {
          const sp = JSON.parse(JSON.stringify(q.field)); sp.crop = { aspect }; sp.minW = minW;
          const [vx, vy, vw, vh] = A.fieldSVG(sp).match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
          const bx = q.field.pts.flatMap(d => [{ x0: d.x, x1: d.x, y0: d.y, y1: d.y }, ...(d.cls === 'opt' ? [box(d)] : [])]);
          check(`${fld} find: nothing within 2 steps of the figure edge`, bx.every(b => b.x0 - vx >= 2 && vx + vw - b.x1 >= 2 && b.y0 - (-vy - vh) >= 2 - 0.011 && -vy - b.y1 >= 2 - 0.011), { aspect, view: [vx, vy, vw, vh], pts: q.field.pts }); }
        check(`${fld} find: letters never overlap each other, another dot or a hash label`, clash.length === 0, { clash, pts: spec.pts.map(d => [d.x, d.y, d.label || '']) });
      }
      check(`${fld}: the answer's dot is never on a midpoint`, !onMid(p.y, F), p);
      const r = parseDep(A.depDesc(p.y), F).ref, k = Math.round(p.x / 8);
      if (r === F.bh) seen.back++; if (r === 0 || r === F.bs) seen.side++; if (r === F.fh) seen.front++;
      if (k === 10) seen.fifty++; if (k === 0 || k === 20) seen.goal++;
    }
    check(`${fld}: every run has the back hash, the 50, a goal line, a sideline and 2+ front-hash dots`, seen.back && seen.fifty && seen.goal && seen.side && seen.front >= 2, seen);
    check(`${fld}: every run asks one back-of-field concept (back hash, back sideline 85)`, wholeConcept === 1, wholeConcept);
  }
  console.log(`${fld}: ${RUNS} runs (${names} name, ${finds} find; formations ${JSON.stringify(forms)})`);

  // Levels 2-4: depth still named from the front sideline or the front hash, exactly as before
  let ys = 0;
  for (const n of [2, 3, 4]) for (let run = 0; run < 400; run++) {
    const qn = n === 4 ? 8 : 10, qz = { n, i: 0, used: new Set(), missed: new Set(), fields: [], res: [] };
    for (let i = 0; i < qn; i++) { qz.i = i; const q = A.GEN[n](qz); const f = q.field || {};
      const pts = [...(f.pts || []), ...(f.paths || []).flatMap(pa => pa.pts), ...(q.reveal || [])];
      for (const d of pts) { ys++; const now = A.frontDesc(d.y), r = parseDep(now, F);
        check(`${fld} L2-4: depth named from the front sideline or front hash`, r && (r.ref === 0 || r.ref === F.fh) && r.y === Math.round(d.y * 100) / 100, { n, y: d.y, now });
        A.setFF(false); const old = A.frontDesc(d.y); A.setFF(true);
        check(`${fld} L2-4: the same name as before ("off" -> "behind the front sideline" only)`, old.replace(' off the front sideline', ' behind the front sideline') === now, { y: d.y, old, now }); }
    }
  }
  console.log(`${fld}: Levels 2-4, ${ys} dots checked`);
}
for (const [k, v] of Object.entries(fails)) console.log(`  FAIL ${k} (${v.n}x)  -> ${JSON.stringify(v.eg).slice(0, 600)}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
