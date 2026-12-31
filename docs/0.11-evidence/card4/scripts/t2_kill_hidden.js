'use strict';
/* 卡4 验收2 + 验收6 + 卡3遗留1：杀掉隐藏标签(tab1/A)的 smcore（此时活动标签是 tab2/I，可见）。
   期望：tab2 的 PID / 画面 / 码率不动；tab1 标签出现弱提示（截图）；自动重连成功后提示消失、PID 更新；
   tab1 仍处于隐藏态 → 重连成功后走 action=rehide 压回 2000 并留日志。
   同时抓「有弱提示」「无弱提示」两张图对齐同一标签。 */
const fs = require('fs');
const path = require('path');
const L = require('./lib3.js');
const { openPage } = require('./ev.js');
const STATE = fs.readFileSync(path.join(__dirname, 'tmp/state.js'), 'utf8');

async function snap(pg, file) {
  const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(L.SCR, file), Buffer.from(r.data, 'base64'));
}
function pidsOf() {
  const out = require('child_process').execFileSync('pwsh', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='smcore.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }"], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('|'); const cmd = l.slice(i + 1); const m = cmd.match(/--host (\S+)/); return { pid: Number(l.slice(0, i)), host: m ? m[1] : '' }; });
}
(async () => {
  const pg = await openPage('main');
  const ev = (e) => pg.evaluate(e);
  const off0 = L.t07size();
  const before = JSON.parse(await ev(STATE));
  const pidsBefore = pidsOf();
  console.log('BEFORE', JSON.stringify(before.sessions.map(s => ({ tabId: s.tabId, pid: s.status && s.status.pid, hidden: s.hidden, lastVisibleBps: s.lastVisibleBps, budget: s.budget }))));
  console.log('PIDS_BEFORE', JSON.stringify(pidsBefore));
  // tab1 = A，隐藏；杀它的 smcore
  const victim = pidsBefore.find(p => p.host === '192.168.31.178');
  if (!victim) throw new Error('未找到 A 路 smcore 进程');
  process.kill(victim.pid);
  console.log('KILLED', victim.pid);
  // 轮询直到出现弱提示 → 截图「有弱提示」
  let shotHad = false, stateHad = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    const st = JSON.parse(await ev(STATE));
    const w = st.tabsDom.find(t => t.id === '1');
    if (!shotHad && w && w.warn) {
      stateHad = st;
      await snap(pg, '02_weak_hint_on_tab1.png');
      shotHad = true;
      console.log('HAD_HINT', JSON.stringify(w), 'reconnecting', JSON.stringify(st.reconnecting), 'linkFail', JSON.stringify(st.linkFail));
    }
    if (shotHad && st.reconnecting.length === 0 && st.linkFail.length === 0) {
      const s1 = st.sessions.find(s => s.tabId === 1);
      if (s1 && s1.status && s1.status.ready) break;
    }
    await L.sleep(120);
  }
  await L.sleep(1800);   // 给 rehide 落日志留时间
  const after = JSON.parse(await ev(STATE));
  await snap(pg, '02_weak_hint_gone_tab1.png');
  const pidsAfter = pidsOf();
  const log = L.t07from(off0);
  L.wfile('02_kill_hidden_reconnect.log', log);
  console.log('AFTER', JSON.stringify(after));
  console.log('PIDS_AFTER', JSON.stringify(pidsAfter));
  console.log('LOG_FILTERED\n' + log.split('\n').filter(l => /SESSHIDE|QUALITY|auto-reconnect|exited|remount|mount\(tab1\)|reconnect|pid=/i.test(l)).join('\n'));
  pg.cli.close();
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
