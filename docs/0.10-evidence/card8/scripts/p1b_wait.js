'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
(async () => {
  const res = { series: [], failed: null, t0: new Date().toISOString() };
  const off = L.t07size();
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    let st; try { st = await L.promptState(); } catch (e) { await L.sleep(300); continue; }
    const p = st.main.prompt;
    res.series.push({ dt: Date.now() - t0, prompt: p, cp: st.chrome && { text: st.chrome.text, cls: st.chrome.cls, retryDisp: st.chrome.retryDisp, retryDisabled: st.chrome.retryDisabled } });
    if (p && p.btn === 'retry' && !p.btnDisabled && /离线|失败|重试/.test(p.text || '')) {
      L.shot('17_failed_window.png', true); res.failed = st; break;
    }
    await L.sleep(250);
  }
  res.log = L.t07from(off);
  res.elapsedMs = Date.now() - t0;
  fs.writeFileSync(__dirname + '/../logs/p1b_result.json', JSON.stringify(res, null, 2));
  console.log('FAILED', JSON.stringify(res.failed));
  console.log('elapsedMs', res.elapsedMs, 'points', res.series.length);
  console.log('distinct', JSON.stringify([...new Set(res.series.map(x => x.prompt && x.prompt.text))]));
  console.log('LOG\n' + res.log);
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
