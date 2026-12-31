/** 卡8 阶段3-清洁复跑：真全屏 全屏菜单/右键面板/帧明细/菜单闸×A机读数/置顶/10次开关/退出回窗口 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const CW = 680, CH = 293;
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function moveWait(x, y, ms = 280) { L.move(x, y); await L.sleep(ms); }
async function aState() { const r = await fetch('http://192.168.31.178:8899/state'); return JSON.parse((await r.text()).trim()); }
async function mainState() {
  const s = await L.ev('main', `JSON.stringify({full:S.full,disp:S.rd.dispMode,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),inner:[innerWidth,innerHeight],screen:[screenX,screenY],slot:rectOfEl(slotElOf(1)),slotCss:(()=>{const b=slotElOf(1).getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),prompt:currentPrompt()})`);
  return JSON.parse(s);
}
async function chromeState() {
  const s = await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,fps:document.getElementById('cFps').textContent,statDisp:getComputedStyle(document.getElementById('cstat')).display,statOpacity:getComputedStyle(document.getElementById('cstat')).opacity,statRect:(()=>{const b=document.getElementById('cstat').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenu:document.getElementById('cmenu').className,cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,t:e.textContent,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}}),lat:document.getElementById('cLat').textContent,priv:document.getElementById('cPriv').textContent,time:document.getElementById('cTime').textContent})`);
  return JSON.parse(s);
}
async function menuInfo() {
  try { return await L.ev('menu', `(()=>{return {sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,320),len:(document.body.innerHTML||'').length};})()`); }
  catch (e) { return { err: String(e && e.message || e) }; }
}
async function menuShot(file) { const pg = await openPage('menu'); try { const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(L.SCR, file), Buffer.from(r.data, 'base64')); } finally { pg.cli.close(); } }
const { openPage } = require('./ev.js');
async function openFsMenu() {
  let cs = await chromeState(); const b = cs.ball;
  const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  await moveWait(bx, by, 320); fastClick(bx, by); await L.sleep(420);
  cs = await chromeState();
  const item = cs.cmenuItems.find(x => x.m === 'quality');
  if (!item) return { ok: false, cs };
  const ix = cs.sx + item.x + Math.round(item.w / 2), iy = cs.sy + item.y + Math.round(item.h / 2);
  await moveWait(ix, iy, 240); fastClick(ix, iy); await L.sleep(650);
  return { ok: true, ball: [bx, by], item: [ix, iy] };
}
async function waitMwk(want, timeout = 2500) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const ms = await mainState(); if (ms.mwk === want) return { ok: true, ms }; await L.sleep(120); }
  return { ok: false, ms: await mainState() };
}
function corePid() { try { return require('node:child_process').execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }

(async () => {
  res.pid0 = corePid();
  res.windowBefore = { main: await mainState(), winclient: L.ps('winclient.ps1') };
  // 先把主窗点到前台（之前 p3 用 Esc 关菜单留下过 fg=none）
  L.click(1280, 313); await L.sleep(500);
  // ---------- 进入真全屏 ----------
  let off = L.t07size();
  const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:${CW}+Math.round(b.x+b.width/2),y:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(fb.x, fb.y); await L.sleep(1800);
  res.enter = { click: [fb.x, fb.y], main: await mainState(), chrome: await chromeState(), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  L.shot('70_fullscreen_entered.png', true);
  console.log('ENTER main', JSON.stringify(res.enter.main), 'win', res.enter.winclient, 'chrome', JSON.stringify({sx:res.enter.chrome.sx,sy:res.enter.chrome.sy,iw:res.enter.chrome.iw,ih:res.enter.chrome.ih,fps:res.enter.chrome.fps,lat:res.enter.chrome.lat,priv:res.enter.chrome.priv}));

  // ---------- 耦合点5 + 项9：全屏菜单开合期间 fps 1 秒节拍 + 画面矩形四条不变 + 锚点 ----------
  {
    off = L.t07size();
    let sampling = true; const samples = [];
    const sampler = (async () => { while (sampling) { try { const cs = await chromeState(); const ms = JSON.parse(await L.ev('main', `JSON.stringify({slot:rectOfEl(slotElOf(1)),slotCss:(()=>{const b=slotElOf(1).getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})()})`)); samples.push({ t: Date.now(), fps: cs.fps, cTime: cs.time, slot: ms.slot, slotCss: ms.slotCss }); } catch (e) { samples.push({ t: Date.now(), err: String(e && e.message || e) }); } await L.sleep(160); } })();
    await L.sleep(1400);
    const tOpen0 = Date.now();
    const open = await openFsMenu();
    const w = await waitMwk('menu'); const tOpen1 = Date.now();
    await L.sleep(900);
    const menuOpenInfo = await menuInfo();
    L.shot('71_fullscreen_menu_open.png', true); L.shot('71b_fullscreen_menu_cdp.png', false);
    const zo1 = L.zorder('c5_01_fullscreen_menu_zorder.txt');
    await L.sleep(1200);
    const tClose0 = Date.now();
    fastClick(300, 1200); // 菜单开着点画面空白处 → 收起并吃掉这一下，主窗拿回前台
    const wc = await waitMwk(null); const tClose1 = Date.now();
    await L.sleep(2200);
    sampling = false; await sampler;
    const fpsVals = []; let last = null;
    for (const s of samples) { if (s.fps !== last) { fpsVals.push({ t: s.t, fps: s.fps }); last = s.fps; } }
    const slotSet = [...new Set(samples.map(s => JSON.stringify(s.slot)))]; const slotCssSet = [...new Set(samples.map(s => JSON.stringify(s.slotCss)))];
    res.coupling5 = { open, opened: w, menuOpenInfo, closed: wc, samples: samples.length, fpsChanges: fpsVals, slotSet, slotCssSet, zorderTop: zo1.split('\n').slice(0, 8), log: L.t07from(off), tOpen0, tOpen1, tClose0, tClose1 };
    console.log('C5 open', w.ok, 'close', wc.ok, 'samples', samples.length, 'fpsChanges', JSON.stringify(fpsVals));
    console.log('C5 slotSet', JSON.stringify(slotSet), 'slotCssSet', JSON.stringify(slotCssSet));
    console.log('C5 LOG\n' + res.coupling5.log);
  }

  // ---------- 全屏右键状态栏面板 ----------
  {
    const cs = await chromeState(); const st = cs.statRect;
    const rx = cs.sx + st[0] + 40, ry = cs.sy + st[1] + Math.round(st[3] / 2);
    await moveWait(rx, ry, 320);
    L.ps('c5input.ps1', ['-Op', 'rightclick', '-X', String(rx), '-Y', String(ry), '-Steps', '1', '-IntervalMs', '0']);
    const w = await waitMwk('stat', 2000); await L.sleep(400);
    const mi = await menuInfo(); const zo = L.zorder('c2_03_fullscreen_stat_zorder.txt');
    L.shot('73_fullscreen_stat_panel.png', true);
    res.fsStat = { rightClick: [rx, ry], opened: w, menu: mi, zorderTop: zo.split('\n').slice(0, 8), log: L.t07tail(6) };
    console.log('FS STAT ok', w.ok, 'txt', mi.txt && mi.txt.slice(0, 100), 'z0', zo.split('\n')[0]);
    fastClick(300, 1200); const wc = await waitMwk(null); await L.sleep(300);
    res.fsStat.closed = { ok: wc.ok, ms: await mainState(), log: L.t07tail(4) };
    console.log('FS STAT closed', wc.ok, JSON.stringify(res.fsStat.closed.log));
  }
  // ---------- 全屏帧明细（真点 #cFps） ----------
  {
    const fr = await L.ev('chrome', `(()=>{const b=document.getElementById('cFps').getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY}})()`);
    const fx = fr.sx + fr.x + Math.round(fr.w / 2), fy = fr.sy + fr.y + Math.round(fr.h / 2);
    await moveWait(fx, fy, 320); fastClick(fx, fy);
    const w = await waitMwk('frames', 2000); await L.sleep(400);
    const mi = await menuInfo(); const zo = L.zorder('c2_04_fullscreen_frames_zorder.txt');
    L.shot('74_fullscreen_frames.png', true); L.shot('74b_fullscreen_frames_cdp.png', false);
    res.fsFrames = { click: [fx, fy], opened: w, menu: mi, zorderTop: zo.split('\n').slice(0, 8), log: L.t07tail(6) };
    console.log('FS FRAMES ok', w.ok, 'txt', mi.txt && mi.txt.slice(0, 100));
    fastClick(300, 1200); const wc = await waitMwk(null); await L.sleep(300);
    res.fsFrames.closed = { ok: wc.ok, ms: await mainState(), log: L.t07tail(4) };
  }

  // ---------- 耦合点3：全屏菜单开着真点画面 → 菜单收起、那一下不到远端（A 机读数） ----------
  {
    const a0 = await aState();
    off = L.t07size();
    const open = await openFsMenu(); const w = await waitMwk('menu'); await L.sleep(300);
    console.log('GATE menu open', JSON.stringify({ ok: open.ok, opened: w.ok, menu: w.ms && w.ms.menu }));
    fastClick(1282, 721); await L.sleep(1000);
    const msAfter = await mainState(); const a1 = await aState();
    L.shot('75_fullscreen_gate_click_menu_closed.png', true);
    const log1 = L.t07from(off);
    fastClick(1282, 721); await L.sleep(1200);
    const a2 = await aState();
    res.coupling3 = { open, opened: w, msAfter, aBefore: a0, aSuppressed: a1, aAfterNormal: a2, log: log1 };
    console.log('GATE A clickLogLines', a0.clickLogLines, '->', a1.clickLogLines, '->', a2.clickLogLines);
    console.log('GATE LOG\n' + log1);
    console.log('GATE A after lastLines', JSON.stringify(a2.lastLines));
  }

  // ---------- 耦合点4：全屏菜单开着切到 Notepad → 菜单收起、不压别人；切回不自动重开、能重开 ----------
  {
    const open1 = await openFsMenu(); const wOpen = await waitMwk('menu'); await L.sleep(300);
    off = L.t07size();
    L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']); await L.sleep(250);
    const fg = L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']); await L.sleep(1000);
    const msAway = await mainState(); const zoAway = L.zorder('c4_01_fullscreen_away_zorder.txt');
    L.shot('76_fullscreen_away_notepad.png', true); const logAway = L.t07from(off);
    console.log('C4 fg', fg); console.log('C4 AWAY main', JSON.stringify(msAway));
    console.log('C4 AWAY ZORDER\n' + zoAway.split('\n').slice(0, 12).join('\n')); console.log('C4 AWAY LOG\n' + logAway);
    off = L.t07size();
    fastClick(2000, 1300); await L.sleep(1100);
    const msBack = await mainState(); const zoBack = L.zorder('c4_02_fullscreen_back_zorder.txt');
    L.shot('77_fullscreen_back.png', true); const logBack = L.t07from(off);
    console.log('C4 BACK main', JSON.stringify(msBack));
    console.log('C4 BACK ZORDER\n' + zoBack.split('\n').slice(0, 8).join('\n')); console.log('C4 BACK LOG\n' + logBack);
    const reopen = await openFsMenu(); const wRe = await waitMwk('menu'); await L.sleep(350);
    const zoRe = L.zorder('c4_03_fullscreen_reopen_zorder.txt');
    L.shot('78_fullscreen_menu_reopen.png', true);
    console.log('C4 REOPEN', JSON.stringify({ ok: reopen.ok, opened: wRe.ok, menu: wRe.ms && wRe.ms.menu, mwk: wRe.ms && wRe.ms.mwk }));
    fastClick(300, 1200); const wReClose = await waitMwk(null); await L.sleep(300);
    res.coupling4 = { open1, opened: wOpen, fg, msAway, zoAwayTop: zoAway.split('\n').slice(0, 12), logAway, msBack, zoBackTop: zoBack.split('\n').slice(0, 8), logBack, reopen, reopened: wRe, zoReopenTop: zoRe.split('\n').slice(0, 8), reclosed: wReClose.ok, msReclosed: await mainState(), logReclose: L.t07tail(4) };
  }

  // ---------- 耦合点6：全屏菜单开关 10 次（无残留、每次重绘完整） ----------
  {
    res.fsLoop = [];
    for (let i = 1; i <= 10; i++) {
      const open = await openFsMenu(); const w = await waitMwk('menu', 2000); await L.sleep(250);
      const mi = await menuInfo();
      const file = `c6_fs_menu_iter${String(i).padStart(2, '0')}.png`;
      try { await menuShot(file); } catch (e) {}
      fastClick(300, 1200); const wc = await waitMwk(null, 2000); await L.sleep(250);
      const leftover = await L.ev('main', `(()=>[...document.querySelectorAll('.rmenu,.rsub,.frpop,[id^=rmenu]')].filter(e=>{if(e.id==='statPanelSrc')return false;const b=e.getBoundingClientRect();const cs=getComputedStyle(e);return b.width>1&&b.height>1&&cs.display!=='none'&&cs.visibility!=='hidden';}).length)()`);
      res.fsLoop.push({ i, openOk: open.ok, opened: w.ok, menuLen: mi.len, items: (mi.txt || '').split(' | ').filter(x => x.trim()).length, shot: file, closed: wc.ok, leftover });
      console.log(`FS ITER ${i}`, JSON.stringify(res.fsLoop[i]));
    }
  }

  // ---------- 耦合点7：热键退出全屏 → 窗口位置尺寸正确 ----------
  {
    off = L.t07size();
    L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
    let ms = await mainState();
    res.exitVia = ms.full ? 'fallback setDispMode(窗口)' : 'real hotkey Ctrl+Alt+F';
    if (ms.full) { await L.ev('main', `setDispMode('窗口')`); await L.sleep(1500); ms = await mainState(); }
    const wc = L.ps('winclient.ps1'); L.shot('79_window_restored.png', true);
    res.exit = { main: ms, winclient: wc, log: L.t07from(off) };
    console.log('EXIT via', res.exitVia, 'main', JSON.stringify(ms), 'win', wc); console.log('EXIT LOG\n' + res.exit.log);
  }
  res.pid1 = corePid();
  fs.writeFileSync(path.join(L.LOG, 'p4_fullscreen_clean_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE p4 pid0', res.pid0, 'pid1', res.pid1);
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p4_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
