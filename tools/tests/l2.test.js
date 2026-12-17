// Level 2 practice generators, no browser. The shared code is read from the lesson, between the demo-sync:js markers, with a
// seeded Math.random: the type mix, 4 distinct options, step counts / gut checks / step sizes re-worked from the givens, every
// dot closest to the front sideline or front hash (no midpoint passed), the old types' skill names still listed, and no question, option
// or explanation in inches.
//   node tools/tests/l2.test.js [runs per field type, default 3000]
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RUNS = +process.argv[2] || 3000;
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'lessons', 'field-reading', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const m = /\/\* demo-sync:js:start[^\n]*\n([\s\S]*?)\/\* demo-sync:js:end \*\//.exec(html);
if (!m) throw new Error('demo-sync:js markers not found');
const PRE = `var __s=1;Math.random=()=>{__s=(__s+0x6D2B79F5)|0;let t=Math.imul(__s^(__s>>>15),1|__s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
var FIELDS={hs:{fh:28,bh:57,bs:85},college:{fh:32,bh:53,bs:85}},FIELD_STEPS={hs:28,college:32},DEPTH=85,FULL_FIELD=true,FIELD_Q=null;
var S={hash:'hs'};var H=()=>FIELD_STEPS[FIELD_Q||S.hash];var hashName=()=>S.hash;var innerWidth=1366,innerHeight=657;`;
const ctx = {};
vm.runInNewContext(PRE + m[1] + `\nthis.api={gen2,P2,fmtSS,seed:v=>{__s=v;},setField:f=>{S.hash=f;}};`, ctx);
const A = ctx.api;

let pass = 0, fail = 0; const fails = {};
const check = (name, ok, got) => { if (ok) { pass++; return; } fail++; fails[name] = fails[name] || { n: 0, eg: got }; fails[name].n++; };

const lat = t => { const lx = (sd, ln) => ln === '50' ? 80 : ln === 'goal line' ? (sd === 'S1' ? 0 : 160) : (sd === 'S1' ? 8 * (+ln / 5) : 160 - 8 * (+ln / 5));
  let r = /^On the (?:(S[12]) (goal line|\d+)|(50))$/.exec(t); if (r) return r[3] ? 80 : lx(r[1], r[2]);
  r = /^([\d.]+) steps? toward Side ([12]) off the 50$/.exec(t); if (r) return 80 + (r[2] === '1' ? -1 : 1) * +r[1];
  r = /^([\d.]+) steps? (inside|outside) the (S[12]) (goal line|\d+)$/.exec(t); if (!r) return NaN;
  return lx(r[3], r[4]) + (r[2] === 'inside' ? 1 : -1) * (r[3] === 'S1' ? 1 : -1) * +r[1]; };

const want = { countLine: 1, countOffset: 2, gut: 2, sizeLine: 1, sizeOffOn: 1, sizeOffOff: 1, cross50: 1, compare: 1 };
const got = A.P2.reduce((o, t) => (o[t] = (o[t] || 0) + 1, o), {});
check('10 questions with the expected type mix', A.P2.length === 10 && JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort()), got);
check('countsNeeded and land are gone from the generators', !/gen2_(countsNeeded|land)/.test(html));
check('their skill names are still listed', /countsNeeded:'Counts needed'/.test(html) && /land:'Where you land'/.test(html));

for (const fld of ['hs', 'college']) {
  A.setField(fld); A.seed(fld === 'hs' ? 11 : 22);
  const fh = fld === 'hs' ? 28 : 32, bh = fld === 'hs' ? 57 : 53;
  for (let run = 0; run < RUNS; run++) {
    const qz = { n: 2, i: 0, used: new Set(), missed: new Set() };
    for (let i = 0; i < 10; i++) {
      qz.i = i; const q = A.gen2(qz), t = A.P2[i];
      check(`${fld} ${t}: 4 distinct options, one correct`, q.options.length === 4 && new Set(q.options).size === 4 && q.correct >= 0, q.options);
      const words = [q.prompt, q.explain, ...q.options, ...Object.values(q.why || {}), ...(q.givens || []).map(x => x.value)].join('\n').replace(/<[^>]*>/g, '');
      check(`${fld} ${t}: nothing in inches`, !/inch|22\.5|\d"/i.test(words), words);
      if (t === 'compare') check(`${fld} compare: asks which step is bigger`, q.prompt === 'Which move takes the bigger step?', q.prompt);
      const pts = [...q.field.pts, ...(q.reveal || [])];
      check(`${fld} ${t}: no dot past the midpoint between the front and back hashes`, pts.every(p => p.y < (fh + bh) / 2), pts);
      const g = Object.fromEntries((q.givens || []).map(x => [x.label, x.value])), ans = q.options[q.correct];
      if (g.Start) { const st = Math.abs(lat(g.End) - lat(g.Start)), c = +g.Counts;
        if (/How many/.test(q.prompt)) check(`${fld} ${t}: step count`, +ans === st, { g, ans });
        else if (/Without calculating/.test(q.prompt)) check(`${fld} ${t}: gut check`, ans === (c === st ? 'Exactly an 8-to-5' : c > st ? 'Smaller than an 8-to-5' : 'Bigger than an 8-to-5'), { g, ans });
        else check(`${fld} ${t}: step size`, ans === A.fmtSS(8 * c / st), { g, ans }); }
    }
  }
  console.log(`${fld}: ${RUNS} runs`);
}
for (const [k, v] of Object.entries(fails)) console.log(`  FAIL ${k} (${v.n}x)  -> ${JSON.stringify(v.eg).slice(0, 500)}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
