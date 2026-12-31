/** 卡8 阶段1c：A 机服务已恢复 -> 真点中央框「重试」按钮 -> 正在连接… -> 出帧消失 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
(async () => {
  const before = await L.promptState();
  const retry = before.chrome.retryRect; const sx = before.chrome.sx, sy = before.chrome.sy;
  const px = sx + retry[0] + Math.round(retry[2] / 2), py = sy + retry[1] + Math.round(retry[3] / 2);
  const res = { before, clickAt: [px, py], series: [], final: null };
  const off = L.t07size();
  L.click(px, py); const t0 = Date.now(); let shot = false, shot2 = false;
  while (Date.now() - t0 < 20000) {
    const st = await L.promptState();
    res.series.push({ dt: Date.now() - t0, prompt: st.main.prompt, cp: st.chrome && { text: st.chrome.text, disp: st.chrome.disp, cls: st.chrome.cls, retryDisabled: st.chrome.retryDisabled } });
    if (!shot && st.main.prompt && st.main.prompt.btnDisabled) { L.shot('19_retry_connecting_window.png', true); shot = true; }
    if (shot && !st.main.prompt) { L.shot('20_retry_recovered_window.png', true); shot2 = true; res.final = st; break; }
    await L.sleep(120);
  }
  res.log = L.t07from(off);
  fs.writeFileSync(__dirname + '/../logs/p1c_result.json', JSON.stringify(res, null, 2));
  console.log('clickAt', px, py, 'beforeText', before.main.prompt && before.main.prompt.text);
  console.log('series head', JSON.stringify(res.series.slice(0, 5)));
  console.log('final', JSON.stringify(res.final));
  console.log('LOG\n' + res.log);
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
