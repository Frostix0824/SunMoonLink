'use strict';
const L = require('../lib3.js');
const fs = require('node:fs');
const path = require('node:path');
const A_DEV = 'dev_1798704562356_1';
const I_DEV = 'dev_1798704437590_1';
async function clickNav(label) {
  return await L.ev('main', `(()=>{const el=[...document.querySelectorAll('[data-act=nav]')].find(e=>(e.textContent||'').trim()===${JSON.stringify(label)}); if(!el) return 'no nav ${label}'; el.click(); return 'ok';})()`);
}
async function clickTab(id) {
  return await L.ev('main', `(()=>{const el=document.querySelector('[data-act=tab][data-id="${id}"]'); if(!el) return 'no tab'; el.click(); return 'ok';})()`);
}
async function snap(tag, shotName) {
  L.ps('bring_app.ps1'); await L.sleep(500);
  const st = await L.state();
  const pids = L.smcorePids();
  const sh = shotName ? L.shot(shotName) : '';
  return { tag, state: st, pids, shot: sh, t: new Date().toISOString() };
}
async function waitReady(tabId, timeoutMs = 40000) {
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
  const out = { start: new Date().toISOString(), files: {} };
  // ---------- connect A ----------
  const offConnect = L.t07size();
  const devA = await L.ev('main', `(()=>{const el=document.querySelector('[data-act=device][data-id="${A_DEV}"]'); if(!el) return 'no A el'; el.click(); return 'ok';})()`);
  await L.sleep(700);
  await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
  await L.sleep(2000);
  let aReady = await waitReady(1, 40000);
  if(!aReady){
    await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
    await L.sleep(2000);
    aReady = await waitReady(1, 40000);
  }
  await L.sleep(600);
  out.connectA = { devClick: devA, ready: aReady, state: await L.state(), pids: L.smcorePids(), log: L.t07from(offConnect) };
  L.wfile('01_connectA.json', out.connectA);
  console.log('CONNECT A ready=', !!aReady, 'pids', JSON.stringify(L.smcorePids()));

  // ---------- helper: leave & return ----------
  async function leaveReturn(tagKey, leaveFn) {
    const off0 = L.t07size();
    const appBefore = L.appLogLines().length;
    const s0 = await snap('before', `01_${tagKey}_before.png`);
    await leaveFn();
    await L.sleep(1100);
    const s1 = await snap('hidden', `02_${tagKey}_hidden.png`);
    const logHidden = L.t07from(off0);
    await L.sleep(200);
    const off1 = L.t07size();
    await clickTab(1);
    await L.sleep(1100);
    const s2 = await snap('shown', `03_${tagKey}_back_stream.png`);
    const logShown = L.t07from(off1);
    const appLines = L.appLogLines().slice(appBefore).filter(l=>/SESSHIDE|QUALITY/.test(l));
    const res = { tag: tagKey, steps: [s0, s1, s2], logHidden, logShown, appLines };
    L.wfile(`t1_${tagKey}_result.json`, res);
    console.log(`[${tagKey}] before pid=${JSON.stringify(s0.pids)} hidden=${s1.state.sessions[0].hidden} rect=${JSON.stringify(s1.state.probe.rect)} pid=${JSON.stringify(s1.pids)} shown rect=${JSON.stringify(s2.state.probe.rect)} hidden=${s2.state.sessions[0].hidden} pid=${JSON.stringify(s2.pids)}`);
    console.log(`[${tagKey}] HIDE: ${appLines.filter(l=>l.includes('SESSHIDE')&&l.includes('action=hide')).join(' | ')}`);
    console.log(`[${tagKey}] SHOW: ${appLines.filter(l=>l.includes('SESSHIDE')&&l.includes('action=show')).join(' | ')}`);
  }

  // ---------- 1) 设置 ----------
  await leaveReturn('settings', async()=>{ await clickNav('设置'); });

  // ---------- 2) 设备 ----------
  await leaveReturn('device', async()=>{ await clickNav('设备'); });

  // ---------- 3) 本机（串流页点主页面 → 设备页 → 本机卡） ----------
  await leaveReturn('self', async()=>{
    await L.ev('main', `(()=>{const el=document.querySelector('[data-act=home]'); if(!el) return 'no home'; el.click(); return 'ok';})()`);
    await L.sleep(700);
    await L.ev('main', `(()=>{const el=document.querySelector('[data-act=device][data-id=me]'); if(!el) return 'no me'; el.click(); return 'ok';})()`);
    await L.sleep(700);
  });

  // ---------- connect tab2 = TC572(I) while tab1 alive ----------
  const offTab2 = L.t07size();
  await L.ev('main', `(()=>{VDD_CACHE.delete('${I_DEV}'); openDevice('${I_DEV}'); return 'ok';})()`);
  const t0d = Date.now(); let pe = null;
  while (Date.now() - t0d < 40000) {
    const js = await L.ev('main', `(()=>{const p=peerDisplaysOf(curDev()); return JSON.stringify(p?{ok:!!p.ok,checked:!!p.checked,error:p.error||'',n:(p.displays||[]).length,screens:(S.screens||[]).length}:null);})()`);
    pe = JSON.parse(js || 'null');
    if (pe && pe.checked && pe.screens > 0) break;
    await L.sleep(500);
  }
  out.pe = pe;
  console.log('PEER_DISPLAYS', JSON.stringify(pe), 'waitMs', Date.now()-t0d);
  await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
  await L.sleep(2000);
  let iReady = await waitReady(2, 50000);
  if(!iReady){
    await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
    await L.sleep(1800);
    iReady = await waitReady(2, 50000);
  }
  await L.sleep(700);
  out.tab2 = { pe, ready: iReady, state: await L.state(), pids: L.smcorePids(), log: L.t07from(offTab2) };
  L.wfile('05_tab2_connect.json', out.tab2);
  console.log('CONNECT TAB2 ready=', !!iReady, 'state', JSON.stringify(out.tab2.state.sessions.map(s=>({tab:s.tabId,hidden:s.hidden,ready:s.status&&s.status.ready,budget:s.budget}))), 'pids', JSON.stringify(out.tab2.pids));
  if(!iReady) throw new Error('tab2 not ready');

  // ---------- 4) two tabs switch 10 times ----------
  const offSw = L.t07size();
  const appBeforeSw = L.appLogLines().length;
  const pidsBefore = L.smcorePids();
  const sw = { pidsBefore, cycles: [] };
  let current = 2; // tab2 visible after connect
  for(let i=1;i<=10;i++){
    const target = current === 2 ? 1 : 2;
    const offC = L.t07size();
    await clickTab(target);
    await L.sleep(900);
    L.ps('bring_app.ps1');
    await L.sleep(300);
    const st = await L.state();
    const pids = L.smcorePids();
    let shotInfo = '';
    let shotName = '';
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
  console.log('DONE run_all part1');
  fs.writeFileSync(path.join(L.DIR, 'tmp','run_all_state.json'), JSON.stringify({ pidsBefore: sw.pidsBefore, pidsAfter: sw.pidsAfter, active: current }, null, 2));
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });

