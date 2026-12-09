#!/usr/bin/env node
// Copies the lesson's shared code into the demo page, so both stay self-contained single files.
//   node tools/demo-sync.mjs          copy docs/lessons/field-reading/index.html -> docs/try/index.html
//   node tools/demo-sync.mjs --check  exit 1 if the demo is out of date (run before committing)
// Shared regions are marked in both files:
//   /* demo-sync:css:start ... */  ...  /* demo-sync:css:end */
//   /* demo-sync:js:start ... */   ...  /* demo-sync:js:end */
// Edit the shared code in the lesson only; edits inside the demo's markers are overwritten.
// Node 20+, no dependencies.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'docs/lessons/field-reading/index.html');
const DST = join(root, 'docs/try/index.html');
const REGIONS = ['css', 'js'];
const check = process.argv.includes('--check');

const lf = s => s.replace(/\r\n/g, '\n');

// Returns {head, body, tail}: body is the text between the start marker's line and the end marker's line.
function split(text, name, file) {
  const start = new RegExp(`^.*/\\* demo-sync:${name}:start\\b.*\\*/[^\\n]*\\n`, 'm');
  const end = new RegExp(`^[ \\t]*/\\* demo-sync:${name}:end \\*/`, 'm');
  const s = start.exec(text);
  if (!s) throw new Error(`${file}: missing /* demo-sync:${name}:start */ marker`);
  const from = s.index + s[0].length;
  const e = end.exec(text.slice(from));
  if (!e) throw new Error(`${file}: missing /* demo-sync:${name}:end */ marker after the start marker`);
  return { head: text.slice(0, from), body: text.slice(from, from + e.index), tail: text.slice(from + e.index) };
}

const srcRaw = readFileSync(SRC, 'utf8');
const dstRaw = readFileSync(DST, 'utf8');
const crlf = dstRaw.includes('\r\n');
let src = lf(srcRaw), out = lf(dstRaw);

const stale = [];
for (const name of REGIONS) {
  const { body } = split(src, name, 'lesson');
  const d = split(out, name, 'demo');
  if (d.body !== body) stale.push(name);
  out = d.head + body + d.tail;
}

if (check) {
  if (stale.length) {
    console.error(`demo-sync: docs/try/index.html is out of date (${stale.join(', ')}). Run: node tools/demo-sync.mjs`);
    process.exit(1);
  }
  console.log('demo-sync: docs/try/index.html is up to date.');
} else {
  if (stale.length) {
    writeFileSync(DST, crlf ? out.replace(/\n/g, '\r\n') : out);
    console.log(`demo-sync: updated docs/try/index.html (${stale.join(', ')}).`);
  } else console.log('demo-sync: docs/try/index.html was already up to date.');
}
