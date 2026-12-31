/**
 * 0.10 卡4 验收 6：测某个刷新频率档位下，状态栏 #rFps 的实际重绘节拍。
 * 用法：node measure_hz.js <hz> <seconds> <out.json>
 * 流程：确保右键状态栏面板打开 → 点对应档位 → 在主窗 #rFps 上挂 MutationObserver 记录每次 DOM 重绘时刻，
 *       同时记录数值文本真实变化（值相同也会重绘，但文本不变）。
 */
'use strict';
const fs = require('node:fs');
const { openPage, sleep } = require('./ev.js');

(async () => {
  const hz = String(process.argv[2]);
  const secs = Number(process.argv[3] || 12);
  const outPath = process.argv[4] || ('hz_' + hz + '.json');
  const main = await openPage('main');
  const menu = await openPage('menu');

  const kind = await main.evaluate('menuWinKind');
  if (kind !== 'stat') {
    if (kind) { await main.evaluate('closeMenuOverlay()'); await sleep(250); }
    await main.evaluate(`(()=>{const bar=document.querySelector('#remote .rstat'); const r=bar.getBoundingClientRect();
      bar.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10,button:2})); return true;})()`);
    await sleep(500);
  }
  // 重置观测器
  await main.evaluate(`(()=>{window.__hzObs=[]; const el=document.getElementById('rFps'); if(window.__hzMo) window.__hzMo.disconnect();
    window.__hzMo=new MutationObserver(()=>window.__hzObs.push({t:Date.now(), txt:el.textContent}));
    window.__hzMo.observe(el,{childList:true,characterData:true,subtree:true}); return true;})()`);
  const clicked = await menu.evaluate(`(()=>{const b=document.querySelector('#menuHost [data-k="@statHz"][data-v="${hz}"]'); if(!b) return 'no chip'; b.click(); return b.className;})()`);
  await sleep(300);
  // 点击后清空观测（避免换档瞬间强制重绘混进统计）
  await main.evaluate('window.__hzObs.length = 0');
  const state = await main.evaluate('JSON.stringify({hz:S.rd.statHz, STAT_REFRESH_MS:STAT_REFRESH_MS, kind:menuWinKind, time:(document.getElementById("rTime")||{}).textContent||""})');
  const t0 = Date.now();

  // 每 80ms 采样 #rFps 文本与 #rTime
  const samples = [];
  let lastTxt = null;
  const textChanges = [];
  let lastTimeTxt = null;
  const timeChanges = [];
  while (Date.now() - t0 < secs * 1000) {
    const v = await main.evaluate('JSON.stringify({t:Date.now(), txt:(document.getElementById("rFps")||{}).textContent||"", time:(document.getElementById("rTime")||{}).textContent||""})');
    const o = JSON.parse(v);
    samples.push(o);
    if (lastTxt !== null && o.txt !== lastTxt) textChanges.push({ t: o.t, dtFromStart: o.t - t0, from: lastTxt, to: o.txt });
    lastTxt = o.txt;
    if (lastTimeTxt !== null && o.time !== lastTimeTxt) timeChanges.push({ t: o.t, dtFromStart: o.t - t0, from: lastTimeTxt, to: o.time });
    lastTimeTxt = o.time;
    await sleep(80);
  }
  const obsRaw = await main.evaluate('JSON.stringify(window.__hzObs)');
  const obs = JSON.parse(obsRaw).filter(x => x.t >= t0);
  const repaints = obs.map((x, i) => ({ dtFromStart: x.t - t0, gapFromPrevMs: i ? x.t - obs[i - 1].t : null, txt: x.txt }));
  const gaps = repaints.slice(1).map(r => r.gapFromPrevMs);
  const avgGap = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
  const res = {
    hz: Number(hz), seconds: secs, clicked, state: JSON.parse(state),
    repaintCount: repaints.length, repaints, avgRepaintGapMs: avgGap,
    textChangeCount: textChanges.length, textChanges, timeChangeCount: timeChanges.length, timeChanges, samples
  };
  fs.writeFileSync(outPath, JSON.stringify(res, null, 2));
  console.log(JSON.stringify({ hz: res.hz, state: res.state, repaintCount: repaints.length, avgRepaintGapMs: avgGap,
    repaintDts: repaints.map(r => r.dtFromStart), repaintGaps: gaps,
    textChangeCount: textChanges.length, textChangeDts: textChanges.map(c => c.dtFromStart),
    timeChangeCount: timeChanges.length, timeChangeDts: timeChanges.map(c => c.dtFromStart) }, null, 2));
  main.cli.close(); menu.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
