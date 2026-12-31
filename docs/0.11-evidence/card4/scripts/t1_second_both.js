'use strict';
/* 卡4 验收1 状态留档（第二次复现）：重连 TC572 起第二个标签，两路 ready 后把渲染层状态 + 内核 PID 落盘。 */
const fs = require('fs');
const path = require('path');
const L = require('./lib3.js');
const { openPage } = require('./ev.js');
const STATE = fs.readFileSync(path.join(__dirname, 'tmp/state.js'), 'utf8');
function pidsOf() {
  const out = require('child_process').execFileSync('pwsh', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='smcore.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }"], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('|'); const cmd = l.slice(i + 1); const m = cmd.match(/--host (\S+)/); const b = cmd.match(/--bitrate (\d+)/); const na = /--no-audio/.test(cmd); return { pid: Number(l.slice(0, i)), host: m ? m[1] : '', bitrate: b ? Number(b[1]) : null, noAudio: na }; });
}
(async () => {
  const pg = await openPage('main');
  const ev = (e) => pg.evaluate(e);
  const off0 = L.t07size();
  await ev(fs.readFileSync(path.join(__dirname, 'tmp/connectI3.js'), 'utf8'));
  await L.sleep(1200);
  const st = JSON.parse(await ev(STATE));
  const pids = pidsOf();
  const shot = await pg.cli.call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(L.SCR, '01b_two_tabs_both_ready.png'), Buffer.from(shot.data, 'base64'));
  const log = L.t07from(off0);
  L.wfile('01b_second_both_ready.log', log);
  L.wfile('01_state_both_ready.json', { state: st, pids });
  console.log(JSON.stringify({ tabs: st.tabsDom, sessions: st.sessions.map(s => ({ tabId: s.tabId, hidden: s.hidden, lastVisibleBps: s.lastVisibleBps, ready: s.status && s.status.ready })), pids }, null, 1));
  pg.cli.close();
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
