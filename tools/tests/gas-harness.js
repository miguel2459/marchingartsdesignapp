// Minimal Apps Script stand-in for running Code.gs in Node's vm. Deterministic: seeded RNG, counter UUIDs, fixed clock.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const KIT = path.join(__dirname, '..', '..', 'backend', 'results-hub', 'EmailKit.gs');

function seeded(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

class FakeRange {
  constructor(sheet, row, col, nr, nc) { Object.assign(this, { sheet, row, col, nr: nr || 1, nc: nc || 1 }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const line = [];
      for (let c = 0; c < this.nc; c++) { const v = this.sheet.get(this.row + r, this.col + c); line.push(v === undefined ? '' : v); }
      out.push(line);
    }
    return out;
  }
  getDisplayValues() { return this.getValues().map(r => r.map(v => (v instanceof Date ? v.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).replace(',', '') : String(v)))); }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some(r => r.length !== this.nc)) throw new Error('setValues size mismatch on ' + this.sheet.name);
    vals.forEach((r, i) => r.forEach((v, j) => this.sheet.write(this.row + i, this.col + j, v)));
    return this;
  }
  setValue(v) { this.sheet.write(this.row, this.col, v); return this; }
  clearContent() { for (let r = 0; r < this.nr; r++) for (let c = 0; c < this.nc; c++) this.sheet.cells.delete(this.row + r + ',' + (this.col + c)); return this; }
  insertCheckboxes() { for (let r = 0; r < this.nr; r++) for (let c = 0; c < this.nc; c++) { const k = (this.row + r) + ',' + (this.col + c); if (!this.sheet.cells.has(k)) this.sheet.cells.set(k, false); } return this; }
  setNumberFormat(f) { for (let r = 0; r < this.nr; r++) this.sheet.formats.set((this.row + r) + ',' + this.col, f); return this; }
  setFontWeight() { return this; } setNote() { return this; } setWrap() { return this; } setFontSize() { return this; }
  protect() { return { setDescription() { return this; } }; }
}

class FakeSheet {
  constructor(name, rows) {
    this.name = name; this.cells = new Map(); this.formats = new Map(); this.formulaWrites = [];
    (rows || []).forEach((r, i) => r.forEach((v, j) => { if (v !== '' && v !== undefined) this.cells.set((i + 1) + ',' + (j + 1), v); }));
  }
  get(r, c) { return this.cells.get(r + ',' + c); }
  // Sheets semantics: a leading apostrophe forces text and is not stored; an unescaped = + - @ string would be parsed as a formula.
  write(r, c, v) {
    if (typeof v === 'string' && v[0] === "'") v = v.slice(1);
    else if (typeof v === 'string' && /^[=+\-@]/.test(v)) this.formulaWrites.push({ r, c, v });
    if (v === '' || v === undefined || v === null) this.cells.delete(r + ',' + c); else this.cells.set(r + ',' + c, v);
  }
  getLastRow() { let m = 0; for (const k of this.cells.keys()) m = Math.max(m, +k.split(',')[0]); return m; }
  getMaxColumns() { return this.maxCols || 26; }
  insertColumnsAfter(after, n) { this.maxCols = this.getMaxColumns() + n; }
  getName() { return this.name; }
  getMaxRows() { return Math.max(this.getLastRow(), this.maxRows || 1000); }
  getFrozenRows() { return 1; }
  insertRowsAfter(after, n) { this.maxRows = this.getMaxRows() + n; }
  // Sheets semantics: rows below move up; refuse to delete every non-frozen row
  deleteRows(start, n) {
    if (this.getMaxRows() - n <= this.getFrozenRows()) throw new Error('cannot delete all non-frozen rows');
    const moved = new Map();
    for (const [k, v] of this.cells) {
      const [r, c] = k.split(',').map(Number);
      if (r < start) moved.set(k, v); else if (r >= start + n) moved.set((r - n) + ',' + c, v);
    }
    this.cells = moved;
    if (this.maxRows) this.maxRows -= n;
  }
  deleteRow(r) { this.deleteRows(r, 1); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') return new FakeRange(this, 1, 1, 1, 1);
    return new FakeRange(this, a, b, c, d);
  }
  getDataRange() { let mc = 0; for (const k of this.cells.keys()) mc = Math.max(mc, +k.split(',')[1]); return new FakeRange(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, mc)); }
  appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, j) => this.write(r, j + 1, v)); }
  table(nc) { return new FakeRange(this, 1, 1, this.getLastRow(), nc).getValues(); }
}

class FakeSS {
  constructor(id, sheets) { this.id = id; this.sheets = {}; Object.entries(sheets).forEach(([n, rows]) => { this.sheets[n] = new FakeSheet(n, rows); }); }
  getSheetByName(n) { return this.sheets[n] || null; }
  getId() { return this.id; }
}

/**
 * world: { hub: {tab: rows}, coach: {sheetId: {tab: rows}} }
 * opts: seed, lockFree, prompts (ui.prompt answers, null = Cancel), confirms (answers for ui.alert with buttons: 'YES' | 'NO';
 *       default YES), now (ISO time for the fixed clock), quota (MailApp daily quota left), props (Script Properties),
 *       kit (false = don't load EmailKit.gs before the code; it shares the global scope, as in Apps Script)
 */
function load(codePath, world, opts) {
  opts = opts || {};
  const files = {};
  const hub = new FakeSS('HUB', world.hub);
  Object.entries(world.coach).forEach(([id, tabs]) => { files[id] = new FakeSS(id, tabs); });
  const rng = seeded(opts.seed || 42);
  let uuidN = 0;
  const cache = new Map();
  const logs = [];
  const lockState = { free: opts.lockFree !== false };
  const FIXED = new Date(opts.now || '2026-12-09T15:00:00Z').getTime();
  const RealDate = Date;
  class FixedDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FIXED); } static now() { return FIXED; } }
  const summaryCalls = [];
  const alerts = [];
  const mails = [];
  const prompts = opts.prompts || []; // answers for ui.prompt, in order (null = Cancel)
  const confirms = opts.confirms || [];
  const dialogs = []; // [title, message] of every ui.alert that offered buttons
  const props = new Map(Object.entries(Object.assign({ HUB_ID: 'HUB' }, opts.props || {})));
  const quota = { left: opts.quota == null ? 100 : opts.quota };

  const ctx = {
    console, JSON, Set, Map, Array, Object, String, Number, RegExp, Error, encodeURIComponent, parseInt, isNaN,
    Date: FixedDate,
    Math: Object.assign(Object.create(Math), { random: rng, floor: Math.floor, max: Math.max, min: Math.min }),
    SpreadsheetApp: {
      openById: id => { if (id === 'HUB') return hub; if (!files[id]) throw new Error('no file ' + id); return files[id]; },
      getActiveSpreadsheet: () => hub, flush() {},
      getUi: () => ({ alert: (a, b, buttons) => {
          if (buttons) { dialogs.push([String(a), String(b)]); return confirms.length ? confirms.shift() : 'YES'; }
          alerts.push(String(b === undefined ? a : a + '\n' + b)); return 'OK'; },
        prompt: () => { const a = prompts.shift(); return { getSelectedButton: () => (a === null ? 'CANCEL' : 'OK'), getResponseText: () => String(a == null ? '' : a) }; },
        ButtonSet: { OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' }, Button: { OK: 'OK', YES: 'YES', NO: 'NO' } }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (props.has(k) ? props.get(k) : null),
      setProperty: (k, v) => { props.set(k, String(v)); }, deleteProperty: k => { props.delete(k); } }) },
    CacheService: { getScriptCache: () => ({ get: k => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => lockState.free, waitLock() { if (!lockState.free) throw new Error('lock'); }, releaseLock() {} }) },
    Utilities: {
      getUuid: () => { const n = (++uuidN).toString(16).padStart(12, '0'); return n.slice(4, 12) + '-' + n.slice(0, 4) + '-cccc-dddd-eeeeeeeeeeee'; },
      formatDate: d => new RealDate(d).toISOString(), // the script time zone is UTC here
      computeHmacSha256Signature: (value, key) => [...crypto.createHmac('sha256', String(key)).update(String(value)).digest()].map(b => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => b & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    },
    Session: { getScriptTimeZone: () => 'UTC', getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Logger: { log() {} },
    MailApp: { sendEmail(o) { if (quota.fail && quota.fail(o)) throw new Error('mail failed'); mails.push(o); quota.left--; }, getRemainingDailyQuota: () => quota.left },
  };
  vm.createContext(ctx);
  if (opts.kit !== false) vm.runInContext(fs.readFileSync(KIT, 'utf8') + '\nthis.EK = EK;', ctx, { filename: KIT });
  vm.runInContext(fs.readFileSync(codePath, 'utf8'), ctx, { filename: codePath });
  // record which classes get a Summary rebuild (keep the real one running too)
  const realSummary = ctx.rebuildSummary_;
  ctx.rebuildSummary_ = (cls, ss) => { summaryCalls.push(cls.code); return realSummary(cls, ss); };
  ctx.log_ = (t, d) => logs.push([t, String(d)]);
  return { ctx, hub, files, cache, logs, lockState, summaryCalls, alerts, mails, prompts, dialogs, props, quota };
}

module.exports = { load };
