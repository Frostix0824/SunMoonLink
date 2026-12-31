/** 卡8 阶段1：窗口模式 切走再切回 + 连接三态/操作提示（真机 N→A） */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const off0 = L.t07size();
const res = { start: null, away: null, back: null, connecting: null, reconnect: null, transient: null };

(async () => {
  res.start = await L.promptState();
  res.start.tabs = await L.ev('main', `JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,dev:t.dev,mode:t.mode})), active:S.active, view:S.view, remote:S.remote, full:S.full, disp:S.rd.dispMode})`);
  console.log('START', JSON.stringify(res.start));

  // --- 切走：把 Notepad 挪到主窗左侧后切到前台（Win32 SetForegroundWindow；桌面另有豆包等窗口遮挡，点坐标会点到别的程序）---
  L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']);
  await L.sleep(300);
  console.log('fgwin:', L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']));
  await L.sleep(800);
  const za = L.zorder('c1_01_away_window_zorder.txt');
  res.away = { zorderTop: za.split('\n').slice(0, 6), log: L.t07from(off0) };
  L.shot('c1_01_away_window_desktop.png', true);
  console.log('AWAY ZORDER\n' + za.split('\n').slice(0, 6).join('\n'));
  console.log('AWAY LOG\n' + res.away.log);
  const offA = L.t07size();

  // --- 切回：真点主窗空白处（内容坐标 600,20 -> 屏幕 1280,313）---
  L.click(1280, 313); await L.sleep(900);
  const zb = L.zorder('c1_02_back_window_zorder.txt');
  res.back = { zorderTop: zb.split('\n').slice(0, 6), log: L.t07from(offA) };
  L.shot('c1_02_back_window_desktop.png', true);
  console.log('BACK ZORDER\n' + zb.split('\n').slice(0, 6).join('\n'));
  console.log('BACK LOG\n' + res.back.log);
  const offB = L.t07size();

  // --- 连接中：调既有入口 videoReconnect()（点框里重试按钮走的就是它）---
  await L.ev('main', `(()=>{ videoReconnect(); return 'started'; })()`);
  const cSeries = [];
  let shotDone = false;
  const tc0 = Date.now();
  while (Date.now() - tc0 < 12000) {
    const st = await L.promptState();
    cSeries.push({ dt: Date.now() - tc0, prompt: st.main.prompt, cp: st.chrome && { text: st.chrome.text, disp: st.chrome.disp, cls: st.chrome.cls, rect: st.chrome.rect } });
    if (!shotDone && st.chrome && st.chrome.disp !== 'none' && /正在连接/.test(st.chrome.text || '')) {
      L.shot('12_connecting_window.png', true); shotDone = true;
    }
    if (st.main.main ? false : false) {}
    if (cSeries.length > 8 && !st.main.prompt) break;
    await L.sleep(120);
  }
  // 等首帧
  const rec = await L.waitFor(async () => { const st = await L.promptState(); const ready = await L.ev('main', `(()=>{const s=[...VIDEO.sessions.values()][0];return !!(s&&s.status&&s.status.ready);})()`); return { ok: ready && !st.main.prompt, st, ready }; }, 15000, 200);
  L.shot('13_connecting_recovered.png', true);
  res.connecting = { series: cSeries, final: rec };
  console.log('CONNECTING series head', JSON.stringify(cSeries.slice(0, 6)), 'points', cSeries.length, 'final', JSON.stringify(rec).slice(0, 400));

  // --- 重连中：杀本地 smcore 一次，等自动重连 ---
  const offC = L.t07size();
  require('node:child_process').execSync(`pwsh -NoProfile -Command "Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Stop-Process -Force"`, { stdio: 'ignore' });
  const rSeries = []; let rShot = false;
  const tr0 = Date.now();
  while (Date.now() - tr0 < 15000) {
    const st = await L.promptState();
    rSeries.push({ dt: Date.now() - tr0, prompt: st.main.prompt, cp: st.chrome && { text: st.chrome.text, disp: st.chrome.disp, cls: st.chrome.cls, rect: st.chrome.rect } });
    if (!rShot && st.chrome && /正在重连/.test(st.chrome.text || '')) { L.shot('15_reconnecting_window.png', true); rShot = true; }
    if (rShot && !st.main.prompt) break;
    await L.sleep(120);
  }
  const rec2 = await L.waitFor(async () => { const st = await L.promptState(); const ready = await L.ev('main', `(()=>{const s=[...VIDEO.sessions.values()][0];return !!(s&&s.status&&s.status.ready);})()`); return { ok: ready && !st.main.prompt, st, ready }; }, 25000, 250);
  L.shot('16_reconnected_window.png', true);
  res.reconnect = { series: rSeries, final: rec2, log: L.t07from(offC) };
  console.log('RECONNECT series head', JSON.stringify(rSeries.slice(0, 8)), 'points', rSeries.length, 'rShot', rShot, 'final', JSON.stringify(rec2).slice(0, 300));
  console.log('RECONNECT LOG\n' + res.reconnect.log);

  // --- 操作提示：鼠标移入画面后真按 Ctrl+Alt+Enter 释放鼠标 ---
  L.move(1280, 800); await L.sleep(600);
  const offD = L.t07size();
  const hudBefore = await L.ev('main', `(()=>{const s=[...VIDEO.sessions.values()][0];return s&&s.hud?JSON.parse(JSON.stringify(s.hud)):null;})()`);
  L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+Enter']);
  const tSeries = []; let tShot = false, tSeen = 0;
  const tt0 = Date.now();
  while (Date.now() - tt0 < 6000) {
    const st = await L.promptState();
    tSeries.push({ dt: Date.now() - tt0, prompt: st.main.prompt, cp: st.chrome && { text: st.chrome.text, disp: st.chrome.disp, cls: st.chrome.cls } });
    if (!tShot && st.main.prompt) { L.shot('18_transient_prompt.png', true); tShot = true; }
    if (st.main.prompt) tSeen = Date.now() - tt0;
    await L.sleep(150);
  }
  if (!tShot) { // 兜底：热键没触发就调用同一入口 cpTransientShow 验证淡出（单独标注）
    await L.ev('main', `(()=>{cpTransientShow('鼠标已释放（智能档）· 再按 Ctrl + Alt + Enter 或点击画面恢复');return 1})()`);
    const ts2 = []; const tt2 = Date.now();
    while (Date.now() - tt2 < 5000) { const st = await L.promptState(); ts2.push({ dt: Date.now() - tt2, prompt: st.main.prompt, cp: st.chrome && { text: st.chrome.text, disp: st.chrome.disp, cls: st.chrome.cls } }); if (!tShot && st.main.prompt) { L.shot('18_transient_prompt.png', true); tShot = true; } await L.sleep(150); }
    res.transient = { via: 'cpTransientShow(fallback)', hudBefore, series: ts2 };
  } else {
    res.transient = { via: 'real hotkey Ctrl+Alt+Enter', hudBefore, series: tSeries };
  }
  console.log('TRANSIENT via', res.transient.via, 'tShot', tShot, JSON.stringify(res.transient.series.filter(x => x.prompt).slice(0, 3)), 'last', JSON.stringify(res.transient.series.slice(-2)));

  fs.writeFileSync(__dirname + '/../logs/p1a_result.json', JSON.stringify(res, null, 2));
  console.log('DONE p1a');
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(__dirname + '/../logs/p1a_result.json', JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
