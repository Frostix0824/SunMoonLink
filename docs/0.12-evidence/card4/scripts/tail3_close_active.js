/** 0.12-4 卡4 尾巴3 取证：关活动标签切到剩余标签（左邻 / 最左回退原右侧第一 / 只剩最后一个才回设备页）。
 *  依赖：主窗已有一路真实串流（A 机），另用离线设备 I 的占位标签凑「三个标签」形态
 *  （0.11 主机侧限制：同一主机同时只允许一路真实会话；占位标签标 VIDEO.dead，不触发 mount）。
 *  用法: CDP_PORT=9333 node tail3_close_active.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { openPage, sleep } = require('./cdp.js');
const OUT = path.join(__dirname, '..', 'logs');
const SHOTS = path.join(__dirname, '..', 'screens');
const WIN_SHOT = path.join(__dirname, 'win_shot.ps1');
const T07 = 'D:\\dev\\SunMoonLink\\core\\build\\t07-render.log';
const I_DEV = 'dev_1798704437590_1';

function osShot(name) {
  try {
    const r = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${WIN_SHOT}" -Out "${path.join(SHOTS, name)}" -ProcName electron -Title "SunMoonLink"`, { encoding: 'utf8' });
    return r.trim();
  } catch (e) { return 'shot_failed: ' + String(e && e.message || e); }
}

function smcorePids() {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq smcore.exe" /FO CSV /NH', { encoding: 'utf8' });
    return out.split(/\r?\n/).map(l => (l.split(',')[1] || '').replace(/"/g, '')).filter(x => /^\d+$/.test(x));
  } catch (_) { return []; }
}
function t07MountLines() {
  try { return fs.readFileSync(T07, 'utf8').split(/\r?\n/).filter(l => /\[render\] (mount\(|stop\(|exited\(|DETACH |MERGE )/.test(l)); } catch (_) { return []; }
}

const SNAP = `JSON.stringify({
  tabs:S.tabs.map(t=>({id:t.id,dev:t.dev,name:(DEVICES[t.dev]||{}).name||'',disp:tabDispSuffix(t)})),
  active:S.active, remote:!!S.remote, view:S.view,
  sessions:[...VIDEO.sessions.keys()],
  sessInfo:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,mounted:!!s.mounted,hidden:!!s.hidden,everReady:!!s.everReady,ready:!!(s.status&&s.status.ready)})),
  mounting:[...VIDEO.mounting], dead:[...VIDEO.dead], reconnecting:[...VIDEO.reconnecting.keys()],
  raf:!!VIDEO.raf, timer:S.timer,
  tabWarn:Object.fromEntries(S.tabs.map(t=>[t.id,(tabWarn(t.id)||{}).text||''])),
  onTab:(document.querySelector('#tabs .tab.on .nm')||{}).textContent||'',
  prompt:(document.querySelector('#cpromptText')||{}).textContent||''
})`;

(async () => {
  const main = await openPage('main');
  const ev = async (expr) => { const v = await main.evaluate(expr); if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (_) { return v; } };
  const out = { at: new Date().toISOString(), pidsStart: smcorePids(), t07Base: t07MountLines().length };
  const before = await ev(SNAP);
  out.before = before;
  if (before.sessions.length !== 1) { out.error = 'need exactly one live session first'; console.log(JSON.stringify(out)); process.exit(1); }
  const L = before.sessions[0];
  out.L = L;

  // ---------- 场景1：三个标签 [L, D1(active), D2]，关中间 D1 → 切到左邻 L（原会话直接出画面） ----------
  const s1setup = await ev(`(async()=>{
    window.__t3_sess = sessOf(${L});
    const mk=()=>{ const id=S.nextTabId++; S.tabs.push({id, dev:'${I_DEV}', screen:null, mode:'physical', onlyView:false}); VIDEO.dead.add(id); return id; };
    const d1=mk(), d2=mk(); window.__t3_d1=d1; window.__t3_d2=d2;
    S.active=d1; S.cur='${I_DEV}'; render();
    await new Promise(r=>setTimeout(r,350));
    return ${SNAP};
  })()`);
  out.s1_before = s1setup;
  out.s1_shot_before = osShot('tail3_s1_before_three_tabs_middle_active.png');
  out.s1_pids_before = smcorePids();
  out.s1_t07_before = t07MountLines().length;
  const s1 = await ev(`(async()=>{
    const t0=performance.now(); const r=await closeTabById(window.__t3_d1); const dt=Math.round(performance.now()-t0);
    await new Promise(r=>setTimeout(r,1200));
    const s=sessOf(${L});
    return JSON.stringify({r, dtMs:dt, sameSessionObj:(s===window.__t3_sess), session:s?{tabId:s.tabId,mounted:!!s.mounted,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready)}:null, snap:${SNAP}});
  })()`);
  await sleep(300);
  out.s1_pids_after = smcorePids();
  out.s1_t07_after = t07MountLines().length;
  out.s1_after = s1;
  out.s1_shot_after = osShot('tail3_s1_after_close_middle_to_left.png');
  console.log('S1', JSON.stringify(s1));

  // ---------- 场景2：三个标签 [D0(active,最左), L, D2]，关最左 D0 → 切到原右侧第一个 L ----------
  const s2setup = await ev(`(async()=>{
    const id=S.nextTabId++; S.tabs.unshift({id, dev:'${I_DEV}', screen:null, mode:'physical', onlyView:false}); VIDEO.dead.add(id);
    window.__t3_d0=id; S.active=id; S.cur='${I_DEV}'; render();
    await new Promise(r=>setTimeout(r,350));
    return ${SNAP};
  })()`);
  out.s2_before = s2setup;
  const s2 = await ev(`(async()=>{
    const t0=performance.now(); const r=await closeTabById(window.__t3_d0); const dt=Math.round(performance.now()-t0);
    await new Promise(r=>setTimeout(r,1200));
    const s=sessOf(${L});
    return JSON.stringify({r, dtMs:dt, sameSessionObj:(s===window.__t3_sess), session:s?{tabId:s.tabId,mounted:!!s.mounted,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready)}:null, snap:${SNAP}});
  })()`);
  out.s2_after = s2;
  out.s2_shot_after = osShot('tail3_s2_after_close_leftmost_to_right_first.png');
  console.log('S2', JSON.stringify(s2));

  // ---------- 非活动标签关闭：加 D3 在末尾，active 仍为 L，关 D3 → 其他标签与 active 不变 ----------
  const s5setup = await ev(`(async()=>{
    const id=S.nextTabId++; S.tabs.push({id, dev:'${I_DEV}', screen:null, mode:'physical', onlyView:false}); VIDEO.dead.add(id);
    window.__t3_d3=id; render(); await new Promise(r=>setTimeout(r,300));
    return ${SNAP};
  })()`);
  out.s5_before = s5setup;
  const s5 = await ev(`(async()=>{
    const r=await closeTabById(window.__t3_d3);
    await new Promise(r=>setTimeout(r,500));
    return JSON.stringify({r, snap:${SNAP}});
  })()`);
  out.s5_after = s5;
  console.log('S5', JSON.stringify(s5));

  // ---------- 场景4（补口径3）：左邻 L 重连中，关掉活动占位标签 D2 → 仍停在串流视图，标签弱提示「重连中」 ----------
  const s4setup = await ev(`(async()=>{
    VIDEO.reconnecting.set(${L}, {attempt:1, max:5, phase:'waiting'});
    const s=sessOf(${L}); if(s && s.status) s.status=Object.assign({}, s.status, {ready:false});
    S.active=window.__t3_d2; S.cur='${I_DEV}'; renderTabs(); paintStats(); render();
    await new Promise(r=>setTimeout(r,300));
    return ${SNAP};
  })()`);
  out.s4_before = s4setup;
  const s4 = await ev(`(async()=>{
    const r=await closeTabById(window.__t3_d2);
    await new Promise(r=>setTimeout(r,500));
    return JSON.stringify({r, snap:${SNAP}});
  })()`);
  out.s4_after = s4;
  out.s4_shot_after = osShot('tail3_s4_after_close_active_neighbor_reconnecting.png');
  console.log('S4', JSON.stringify(s4));
  // 还原模拟的重连态
  await ev(`(async()=>{
    VIDEO.reconnecting.delete(${L}); const s=sessOf(${L}); if(s && s.status) s.status=Object.assign({}, s.status, {ready:true});
    renderTabs(); paintStats(); render(); await new Promise(r=>setTimeout(r,600)); return 'restored';
  })()`);
  await sleep(900);
  out.beforeLastClose = await ev(SNAP);
  out.pidsBeforeLast = smcorePids();

  // ---------- 场景3：只剩最后一个 L，关它 → 回设备页、清计时器、无残留会话/进程 ----------
  const s3 = await ev(`(async()=>{
    const t0=performance.now(); const r=await closeTabById(${L}); const dt=Math.round(performance.now()-t0);
    const t1=S.timer;
    await new Promise(r=>setTimeout(r,1500));
    const t2=S.timer;
    return JSON.stringify({r, dtMs:dt, timerAtClose:t1, timerAfter1_5s:t2, timerStopped:(t1===t2), snap:${SNAP}});
  })()`);
  out.s3_after = s3;
  out.s3_shot_after = osShot('tail3_s3_after_close_last_to_device_page.png');
  out.pidsAfterLast = smcorePids();
  out.t07Total = t07MountLines().length;
  out.t07New = t07MountLines().slice(out.t07Base);
  fs.writeFileSync(path.join(OUT, 'tail3_close_active.json'), JSON.stringify(out, null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT, 'tail3_t07_diff.txt'), out.t07New.join('\n'), 'utf8');
  console.log('S3', JSON.stringify(s3));
  console.log('PIDS start/beforeLast/afterLast:', JSON.stringify({ start: out.pidsStart, beforeLast: out.pidsBeforeLast, afterLast: out.pidsAfterLast }));
  console.log('T07 new:', out.t07New.length, 'lines');
  main.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
