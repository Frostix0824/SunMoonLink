'use strict';
const L = require('../lib3.js');
const fs = require('node:fs');
const path = require('node:path');
async function clickTab(id) { return await L.ev('main', `(()=>{const el=document.querySelector('[data-act=tab][data-id="${id}"]'); if(!el) return 'no tab'; el.click(); return 'ok';})()`); }
async function waitReady(tabId, timeoutMs = 50000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const js = await L.ev('main', `(()=>{const s=[...VIDEO.sessions.values()].find(x=>x.tabId===${tabId});return JSON.stringify(s?{ready:!!(s.status&&s.status.ready),hidden:s.hidden,budget:s.budget,key:s.key,status:s.status||null}:null);})()`);
    const o = JSON.parse(js);
    if (o && o.ready) return o;
    await L.sleep(300);
  }
  return null;
}
(async()=>{
  const offTab2 = L.t07size();
  // 重开设备 I（清 3 秒缓存重新读 /displays），确保 S.screens 已按真实显示器初始化（TC572 网络较弱）
  await L.ev('main', "(()=>{VDD_CACHE.delete('dev_1798704437590_1'); openDevice('dev_1798704437590_1'); return 'ok';})()");
  // 等被控端显示器列表读取完成（TC572 网络较弱）
  const t0 = Date.now(); let pe = null;
  while (Date.now() - t0 < 40000) {
    const js = await L.ev('main', `(()=>{const p=peerDisplaysOf(curDev()); return JSON.stringify(p?{ok:!!p.ok,checked:!!p.checked,error:p.error||'',n:(p.displays||[]).length,screens:(S.screens||[]).length}:null);})()`);
    pe = JSON.parse(js || 'null');
    if (pe && pe.checked && pe.screens > 0) break;
    await L.sleep(500);
  }
  console.log('PEER_DISPLAYS', JSON.stringify(pe), 'waitMs', Date.now()-t0);
  await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
  await L.sleep(2000);
  let iReady = await waitReady(2, 50000);
  if(!iReady){
    await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
    await L.sleep(2000);
    iReady = await waitReady(2, 50000);
  }
  await L.sleep(700);
  const tab2 = { pe, ready: iReady, state: await L.state(), pids: L.smcorePids(), log: L.t07from(offTab2) };
  L.wfile('05_tab2_connect.json', tab2);
  console.log('CONNECT TAB2 ready=', !!iReady, 'state', JSON.stringify(tab2.state.sessions.map(s=>({tab:s.tabId,hidden:s.hidden,ready:s.status&&s.status.ready,budget:s.budget,key:s.key}))), 'pids', JSON.stringify(tab2.pids));
  if(!iReady) throw new Error('tab2 not ready');

  const offSw = L.t07size();
  const appBeforeSw = L.appLogLines().length;
  const pidsBefore = L.smcorePids();
  const sw = { pidsBefore, cycles: [] };
  let current = 2;
  for(let i=1;i<=10;i++){
    const target = current === 2 ? 1 : 2;
    const offC = L.t07size();
    await clickTab(target);
    await L.sleep(900);
    L.ps('bring_app.ps1');
    await L.sleep(300);
    const st = await L.state();
    const pids = L.smcorePids();
    let shotInfo = '', shotName = '';
    if(i <= 2 || i === 10){
      shotName = `06_switch_${String(i).padStart(2,'0')}_tab${target}.png`;
      shotInfo = L.shot(shotName);
    } else {
      const tmpOut = path.join(L.DIR, 'tmp', `br_${i}.png`);
      shotInfo = L.ps('shot.ps1', ['-Out', tmpOut, '-NoForeground']);
      try { fs.unlinkSync(tmpOut); } catch(_){}
    }
    const logC = L.t07from(offC);
    const lines = logC.split(/\r?\n/).filter(l=>l.includes('SESSHIDE')||l.includes('session_kept=1'));
    const cycle = {
      i, targetTab: target, pids, shot: shotInfo, shotName,
      sessions: st.sessions.map(s=>({tabId:s.tabId,hidden:s.hidden,budget:s.budget,ready:s.status&&s.status.ready,lastVisibleBps:s.lastVisibleBps,hiddenBpsApplied:s.hiddenBpsApplied})),
      probe: st.probe, lines
    };
    sw.cycles.push(cycle);
    console.log(`SW${i} -> tab${target} pids=${JSON.stringify(pids)} ${JSON.stringify(cycle.sessions)} ${shotInfo}`);
    console.log('   ' + lines.join('\n   '));
    current = target;
  }
  sw.pidsAfter = L.smcorePids();
  sw.logAll = L.t07from(offSw);
  sw.appLines = L.appLogLines().slice(appBeforeSw).filter(l=>/SESSHIDE|QUALITY/.test(l));
  L.wfile('06_switch10_result.json', sw);
  console.log('PIDS before', JSON.stringify(sw.pidsBefore), 'after', JSON.stringify(sw.pidsAfter));
  console.log('DONE part2 activeTab', current);
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });

