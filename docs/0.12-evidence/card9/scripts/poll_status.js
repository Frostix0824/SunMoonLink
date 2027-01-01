/** 卡8：轮询主窗会话状态（100ms 一次），可选在指定时刻对菜单窗执行一次触发表达式。
 * 用法: node poll_status.js --ms 25000 --out logs/x.jsonl [--at 1500 --page menu --trigger expr.js]
 * 输出：每行 {"t":ms相对,"s":快照对象}
 */
'use strict';
const fs = require('fs');
const { openPage, sleep } = require('./f3lib.js');
function arg(name, def){ const i = process.argv.indexOf('--'+name); return i>=0 ? process.argv[i+1] : def; }
const SNAP = `(()=>{ const t=curTab(); const s=t?sessOf(t.id):null; const st=(s&&s.status)||{}; const f=st.frames||null; let pref=null, res=null, menu=null; try{ pref=prefOf('dev_1798704562356_1'); res=resolvedQuality({id:'dev_1798704562356_1'}); menu=S.menu; }catch(e){} return {at:Date.now(), tab:t?t.id:null, ready:!!st.ready, keys:Object.keys(st), width:(st.width!==undefined?st.width:null), height:(st.height!==undefined?st.height:null), fps:(st.fps!==undefined?st.fps:null), connected:(st.connected!==undefined?st.connected:null), paused:(st.paused!==undefined?st.paused:null), framesRes:f?(f.res||null):null, framesFps:(f&&f.fps!==undefined)?f.fps:null, framesWin:f?(f.win||null):null, framesShown:f?(f.shown!==undefined?f.shown:null):null, mounted:!!(s&&s.mounted), pid:(s&&s.pid)||null, hz:(typeof S!=='undefined'?(S.hz||null):null), pref:pref?{r:pref.resMode,f:pref.fpsMode,b:pref.bpsMode}:null, res:res?{r:res.resText,f:res.fpsText,b:res.bpsText}:null, menu:menu||null }; })()`;
(async () => {
  const ms = Number(arg('ms', 20000));
  const outFile = arg('out', null);
  const at = Number(arg('at', -1));
  const trig = arg('trigger', null);
  const pageKind = arg('page', 'menu');
  const main = await openPage('main');
  let trigPage = null;
  if (trig) trigPage = await openPage(pageKind);
  const trigExpr = trig ? fs.readFileSync(trig, 'utf8') : null;
  const t0 = Date.now();
  const lines = [];
  let lastSig = '', triggered = false, trigResult = null;
  while (Date.now() - t0 < ms) {
    const el = Date.now() - t0;
    if (trig && !triggered && el >= at) {
      triggered = true;
      try { trigResult = await trigPage.evaluate(trigExpr); } catch (e) { trigResult = 'TRIG_ERROR: ' + String(e && e.message || e); }
      lines.push(JSON.stringify({ t: el, trigger: trigResult }));
    }
    let snap;
    try { snap = await main.evaluate(SNAP); } catch (e) { snap = { err: String(e && e.message || e) }; }
    const sig = JSON.stringify([snap.ready, snap.width, snap.height, snap.fps, snap.framesRes, snap.mounted, snap.pid, snap.connected, snap.paused, snap.pref && snap.pref.f + snap.pref.r, snap.res && snap.res.r + '/' + snap.res.f, snap.menu]);
    if (sig !== lastSig) { lastSig = sig; lines.push(JSON.stringify({ t: el, change: snap })); }
    await sleep(100);
  }
  const txt = lines.join('\n') + '\n';
  if (outFile) fs.writeFileSync(outFile, txt);
  console.log(txt);
  main.cli.close(); if (trigPage) trigPage.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
