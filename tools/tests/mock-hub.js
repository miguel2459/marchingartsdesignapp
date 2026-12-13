// Mock hub: the real backend/results-hub/Code.gs (stubbed Sheets, see gas-harness.js) behind a copy of the coach dashboard
// whose RESULTS_URL points here. Nothing touches Google. All data is made up.
//   node tools/tests/mock-hub.js [port]          (default 8765)
//   open http://localhost:8765/coach/dashboard/#class=MPR-TEST&key=aaaa…(40 a's; printed on start)
//   open http://localhost:8765/reports/stop/#class=MPR-TEST&sig=… (GET /sig?class=MPR-TEST gives a valid stop link)
// Failure modes for the next requests: GET /mode?m=busy|offline|limited|slow|ok
// Test-only: GET /cell?class=CODE&col=11 reads a Classes cell; add &v=… to write it. RHS-BAND (key 'e' x 40) isn't a pilot class.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { load } = require('./gas-harness');
const ROOT = path.resolve(__dirname, '..', '..');
const CODE = path.join(ROOT, 'backend', 'results-hub', 'Code.gs');
const DASH = path.join(ROOT, 'docs', 'coach', 'dashboard', 'index.html');
const STOP = path.join(ROOT, 'docs', 'reports', 'stop', 'index.html');
const PORT = +(process.argv[2] || 8765);

const KEY = 'a'.repeat(40);
const RH = ['Student name', 'Join code', 'Join link', 'Active', 'Student ID'];
const RES = ['Date', 'Student', 'Level', 'Score', 'Out of', 'Passed', 'Attempt', 'Missed skills', 'Field', 'Student ID'];
const L = c => 'https://mada.mprstudios.com/lessons/field-reading/?class=MPR-TEST&code=' + c;
const d = h => new Date(Date.UTC(2026, 11, 8, h));
const w = load(CODE, {
  hub: {
    Classes: [['Class code', 'Coach name', 'Coach email', 'Coach sheet ID', 'Coach sheet link', 'Active', 'Created', 'Access', 'Coach key', 'Field',
      'Report schedule', 'Pilot'],
      ['MPR-TEST', 'Sam Rivera', 'coach@example.com', 'SA', 'u', true, '', 'Email reports', KEY, 'hs', '', 'Yes'],
      ['RHS-BAND', 'Rae Kim', 'rae@example.com', 'SE', 'u', true, '', 'Email reports', 'e'.repeat(40), 'hs', '', '']],
    Students: [['Student ID', 'Class code', 'Name', 'Join code', 'Active', 'Updated']], Results: [['Received']], Log: [['Time', 'Type', 'Detail']],
  },
  coach: { SA: {
    Roster: [RH, ['Ava R.', 'K7QPM', L('K7QPM'), true, 'S111111111111'], ['Ben T.', 'M2XRT', L('M2XRT'), true, 'S222222222222'],
      ['Dana W.', 'P9HJT', L('P9HJT'), false, 'S333333333333'],
      ['Jordan S.', 'J4J4J', L('J4J4J'), true, 'S444444444444'], ['Jordan S. 2', 'J5J5J', L('J5J5J'), true, 'S555555555555'],
      ['Taylor Brooks', 'T6T6T', L('T6T6T'), true, 'S666666666666']], // full name typed on the sheet: the sync shortens it
    Results: [RES, [d(15), 'Ava R.', 1, 8, 8, 'Yes', 1, '', 'College', 'S111111111111'],
      [d(16), 'Ava R.', 2, 7, 10, 'No', 1, 'Counts needed', 'College', 'S111111111111'],
      [d(17), 'Ben T.', 1, 6, 8, 'No', 1, 'Front hash depth', 'High school', 'S222222222222'],
      [d(18), 'Jordan S.', 1, 8, 8, 'Yes', 1, '', 'College', 'S444444444444'],
      [d(19), 'Jordan S.', 2, 5, 10, 'No', 1, 'Crossing the 50', 'College', 'S555555555555'], // stale name: belongs to Jordan S. 2
      [d(20), 'Taylor Brooks', 3, 7, 8, 'Yes', 1, '', 'College', 'S666666666666']],
    Summary: [['Student']],
  }, SE: { Roster: [RH], Results: [RES], Summary: [['Student']] } },
}, { seed: 11 });
w.ctx.summaryHeaders_().forEach((h, i) => w.files.SA.sheets.Summary.write(1, i + 1, h));
w.ctx.syncRosters();
let mode = 'ok';

const page = f => fs.readFileSync(f, 'utf8').replace(/const RESULTS_URL = '[^']+';/, "const RESULTS_URL = '/hub';");
const rowOf = code => w.hub.sheets.Classes.table(12).findIndex(r => r[0] === code) + 1;

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (u.pathname === '/mode') { mode = u.searchParams.get('m') || 'ok'; return send(200, 'text/plain', 'mode=' + mode); }
  if (u.pathname === '/coach/dashboard/' || u.pathname === '/coach/dashboard/index.html') return send(200, 'text/html; charset=utf-8', page(DASH));
  if (u.pathname === '/reports/stop/' || u.pathname === '/reports/stop/index.html') return send(200, 'text/html; charset=utf-8', page(STOP));
  if (u.pathname === '/sig') {
    const c = w.ctx.getClasses_().find(x => x.code === u.searchParams.get('class'));
    return c ? send(200, 'text/plain', w.ctx.stopUrl_(c).replace('https://mada.mprstudios.com', '')) : send(404, 'text/plain', '');
  }
  if (u.pathname === '/cell') {
    const r = rowOf(u.searchParams.get('class')), col = +u.searchParams.get('col');
    if (r < 2 || !(col >= 1 && col <= 12)) return send(404, 'text/plain', '');
    if (u.searchParams.has('v')) w.hub.sheets.Classes.write(r, col, u.searchParams.get('v'));
    return send(200, 'text/plain', String(w.hub.sheets.Classes.get(r, col) == null ? '' : w.hub.sheets.Classes.get(r, col)));
  }
  if (u.pathname.startsWith('/favicon/')) return send(404, 'text/plain', '');
  if (u.pathname === '/hub') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const reply = () => {
        if (req.method === 'POST' && mode === 'offline') return send(500, 'text/html', '<html>Error</html>');
        w.lockState.free = mode !== 'busy';
        ['ra:MPR-TEST', 'rs:MPR-TEST', 'rl:*'].forEach(k => (mode === 'limited' ? w.cache.set(k, '999') : w.cache.delete(k)));
        ['rl:MPR-TEST', 'rl:RHS-BAND'].forEach(k => w.cache.delete(k));
        const out = req.method === 'POST' ? w.ctx.doPost({ postData: { contents: body } })
          : w.ctx.doGet({ parameter: Object.fromEntries(u.searchParams) });
        if (req.method === 'POST') console.log('POST', body.replace(/"key":"[^"]+"/, '"key":"…"'), '->', out.s.slice(0, 300));
        send(200, 'application/json', out.s);
      };
      mode === 'slow' ? setTimeout(reply, 2500) : setTimeout(reply, 400);
    });
    return;
  }
  send(404, 'text/plain', 'not found');
}).listen(PORT, () => console.log('mock hub on http://localhost:' + PORT + '/coach/dashboard/#class=MPR-TEST&key=' + KEY));
