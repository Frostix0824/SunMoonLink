'use strict';
/* 卡4 验收3：两路都在线时关掉活动标签 tab2（I/TC572），验证另一路 tab1（A/隐藏）不断流、PID 不变、标签不出现弱提示。 */
const fs = require('fs');
const path = require('path');
const L = require('./lib3.js');
const { openPage } = require('./ev.js');
const STATE = fs.readFileSync(path.join(__dirname, 'tmp/state.js'), 'utf8');
function pidsOf() {
  const out = require('child_process').execFileSync('pwsh', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='smcore.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }"], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('|'); const cmd = l.slice(i + 1); const m = cmd.match(/--host (\S+)/); return { pid: Number(l.slice(0, i)), host: m ? m[1] : '' }; });
}
(async () => {
  const pg = await openPage('main');
  const ev = (e) => pg.evaluate(e);
  // 先把可见标签的控制权要回来（会话之前切标签被自动 release 成仅观看，与本题无关，只为截图干净）
  await ev(`(async()=>{ const t=curTab(); if(t && t.onlyView){ await claimControl(t); } render(); return 'ok'; })()`);
  await L.sleep(400);
  const before = JSON.parse(await ev(STATE));
  const pb = pidsOf();
  console.log('BEFORE', JSON.stringify(before.tabsDom), JSON.stringify(pb));
  const off0 = L.t07size();
  const r = await ev(`(async()=>{ await closeTabById(2); await new Promise(r=>setTimeout(r,300)); return 'closed'; })()`);
  await L.sleep(2500);
  const after = JSON.parse(await ev(STATE));
  const pa = pidsOf();
  await pg.cli.call('Page.captureScreenshot', { format: 'png' });
  const shot = await pg.cli.call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(L.SCR, '03_after_close_tab2.png'), Buffer.from(shot.data, 'base64'));
  const log = L.t07from(off0);
  L.wfile('03_close_tab2.log', log);
  console.log('CLOSE', r);
  console.log('AFTER', JSON.stringify(after));
  console.log('PIDS', JSON.stringify(pa));
  console.log('LOG_FILTERED\n' + log.split('\n').filter(l => /SESSHIDE|QUALITY|exited|unmount|user-stop|auto-reconnect|mount\(/i.test(l)).join('\n'));
  pg.cli.close();
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
