/** 卡8 阶段1b：A 机服务已停 -> 杀本地 smcore -> 等自动重连 5 次失败，出现失败态中央框 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
(async () => {
  const res = { series: [], failed: null };
  const off = L.t07size();
  require('node:child_process').execSync(`pwsh -NoProfile -Command "Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Stop-Process -Force"`, { stdio: 'ignore' });
  const t0 = Date.now();
  let shot = false;
  while (Date.now() - t0 < 90000) {
    const st = await L.promptState();
    const p = st.main.prompt;
    res.series.push({ dt: Date.now() - t0, prompt: p, cp: st.chrome && { text: st.chrome.text, disp: st.chrome.disp, cls: st.chrome.cls, retryDisp: st.chrome.retryDisp, retryDisabled: st.chrome.retryDisabled } });
    if (p && p.btn === 'retry' && !p.btnDisabled && /离线|失败|重试/.test(p.text || '')) {
      if (!shot) { L.shot('17_failed_window.png', true); shot = true; res.failed = st; break; }
    }
    await L.sleep(250);
  }
  res.log = L.t07from(off);
  res.elapsedMs = Date.now() - t0;
  fs.writeFileSync(__dirname + '/../logs/p1b_result.json', JSON.stringify(res, null, 2));
  console.log('FAILED', JSON.stringify(res.failed));
  console.log('elapsedMs', res.elapsedMs, 'seriesPoints', res.series.length);
  console.log('distinct prompts', JSON.stringify([...new Set(res.series.map(x => x.prompt && x.prompt.text))]));
  console.log('LOG\n' + res.log);
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
