// Parser tests for the shared calculator (calcEval, calcFmt, calcMsg). The code is read from the lesson, between
// /* calc:parser:start */ and /* calc:parser:end */, and the demo's copy must match it. No browser needed.
//   node tools/tests/calc.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..');
const grab = f => {
  const t = fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
  const m = /\/\* calc:parser:start \*\/\n([\s\S]*?)\/\* calc:parser:end \*\//.exec(t);
  if (!m) throw new Error(f + ': calc:parser markers not found');
  return m[1];
};
const code = grab('docs/lessons/field-reading/index.html');
const ctx = {};
vm.runInNewContext(code + '\nthis.calcEval=calcEval;this.calcFmt=calcFmt;this.calcMsg=calcMsg;', ctx);
const { calcEval, calcFmt, calcMsg } = ctx;

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; if (!ok) console.log('  FAIL ' + name + '  -> ' + JSON.stringify(got)); };
const val = (src, want, ans) => { const r = calcEval(src, ans); check(`${src} = ${want}`, r.ok && Math.abs(r.v - want) < 1e-9, r); };
const err = (src, want, ans) => { const r = calcEval(src, ans); check(`${src} -> ${want}`, !r.ok && r.err === want, r); };

console.log('calc parser');
check('demo copy matches the lesson', grab('docs/try/index.html') === code);
check('no eval / Function in the parser', !/\beval\s*\(|\bFunction\s*\(|new\s+Function/.test(code.replace(/\/\/.*$/gm, '')));

// arithmetic and precedence
val('2+3', 5); val('7−10', -3); val('7-10', -3); val('6×7', 42); val('6*7', 42); val('9÷4', 2.25); val('9/4', 2.25);
val('2+3×4', 14); val('20−8÷2', 16); val('10−4−3', 3); val('48÷6÷2', 4);
val('8×16÷21', 8 * 16 / 21); val('8 × 16 ÷ 21', 8 * 16 / 21); val('.5+1.', 1.5); val('0.25×4', 1);
// brackets
val('(2+3)×4', 20); val('2×(3+4)', 14); val('((1+2)×(3+4))', 21); val('(2+3', 5); val('2×(3+(4', 14); val('√(9', 3);
// implied ×
val('2(3)', 6); val('(2)(3)', 6); val('2√9', 6); val('3Ans', 12, 4); val('(2)3', 6);
// x² and √
val('3²', 9); val('3²²', 81); val('−3²', -9); val('(−3)²', 9); val('2×3²', 18); val('(1+2)²', 9);
val('√9', 3); val('√(9)', 3); val('√(30²+12²)', Math.hypot(30, 12)); val('√(12²+5²)', 13); val('√√16', 2); val('√4²', 4);
val('√(30²+12²)×8÷24', Math.hypot(30, 12) / 3); val('5−−2', 7); val('2×−3', -6); val('+4', 4);
// Ans
val('Ans', 6.095238095238095, 6.095238095238095); val('Ans÷16', 0.5, 8); val('Ans×Ans', 2.25, 1.5); val('ans+1', 3, 2);
val('Ans', -2.5, -2.5); val('3×(−2.5)', -7.5);
err('Ans', 'bad'); err('Ans+1', 'bad', null); err('Ans', 'bad', Infinity);
// math errors
err('5÷0', 'div0'); err('5÷(2−2)', 'div0'); err('0÷0', 'div0'); err('1/0', 'div0'); err('8×16÷(21−21)', 'div0');
err('√(−4)', 'neg'); err('√−4', 'neg'); err('√(2−5)', 'neg'); val('√0', 0); val('−√4', -2);
// bad input
for (const s of ['', '   ', '.', '5..2', '1.2.3', '×3', '÷2', '3×', '3+', '()', ')(', '(', '√', '√(', '3)', '(2))', '2^2', 'x', 'abc', '5%', '1e3', '2,5'])
  err(s, 'bad');
val('AnsAns', 4, 2); // implied ×, like 2(3)
check('a very deep bracket nest is bad input, not a crash', (() => { try { return calcEval('('.repeat(200000) + '1').err === 'bad'; } catch (e) { return false; } })());
err('9'.repeat(400) + '×' + '9'.repeat(400), 'bad'); // not finite

// formatting: up to 4 decimals, trailing zeros dropped, real minus sign
const fmt = (v, want) => check(`fmt ${v} -> ${want}`, calcFmt(v) === want, calcFmt(v));
fmt(8 * 16 / 21, '6.0952'); fmt(21 / 16, '1.3125'); fmt(10, '10'); fmt(6.095, '6.095'); fmt(0.5, '0.5'); fmt(-2.5, '−2.5');
fmt(Math.hypot(30, 12), '32.311'); fmt(1 / 3, '0.3333'); fmt(2 / 3, '0.6667'); fmt(0.00004, '0'); fmt(-0.00004, '0'); fmt(0, '0'); fmt(123456.78901, '123456.789');
// messages
check('div0 message', calcMsg('div0') === "Can't divide by 0");
check('neg message', calcMsg('neg') === "Can't take √ of a negative number");
check('other message', calcMsg('bad') === 'Check the expression');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
