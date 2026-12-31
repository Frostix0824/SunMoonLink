/** 卡8 阶段3：真全屏 —— 进入/铺满、全屏菜单贴锚点+零位移+1s 帧率、全屏右键面板/帧明细、菜单闸×全屏菜单(A机读数)、全屏菜单×置顶、退出回窗口 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const CW = 680, CH = 293;
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function moveWait(x, y, ms = 260) { L.move(x, y); await L.sleep(ms); }
async function aState() {
  const r = await fetch('http://192.168.31.178:8899/state'); const t = (await r.text()).trim();
  return JSON.parse(t);
}
async function mainState() {
  const s = await L.ev('main', `JSON.stringify({full:S.full,disp:S.rd.dispMode,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),inner:[innerWidth,innerHeight],screen:[screenX,screenY],slot:(typeof rectOfEl==='function'&&slotElOf(1))?rectOfEl(slotElOf(1)):null,slotCss:(slotElOf(1)?(()=>{const b=slotElOf(1).getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})():null),prompt:currentPrompt()})`);
  return JSON.parse(s);
}
async function chromeState() {
  const s = await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,fps:document.getElementById('cFps').textContent,statDisp:getComputedStyle(document.getElementById('cstat')).display,statOpacity:getComputedStyle(document.getElementById('cstat')).opacity,statRect:(()=>{const b=document.getElementById('cstat').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenu:document.getElementById('cmenu').className,cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,t:e.textContent,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}}),lat:document.getElementById('cLat').textContent,priv:document.getElementById('cPriv').textContent,time:document.getElementById('cTime').textContent})`);
  return JSON.parse(s);
}
async function menuInfo() {
  try {
    return await L.ev('menu', `(()=>{const b=document.body.firstElementChild?document.body.firstElementChild.getBoundingClientRect():null;return {sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,400),len:(document.body.innerHTML||'').length};})()`);
  } catch (e) { return { err: String(e && e.message || e) }; }
}
async function openFsMenu(tag) {
  // 球菜单：移到球上等 hover -> 点球 -> 点「画质」
  let cs = await chromeState();
  const b = cs.ball; const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  await moveWait(bx, by, 300); fastClick(bx, by); await L.sleep(420);
  cs = await chromeState();
  const item = cs.cmenuItems.find(x => x.m === 'quality') || cs.cmenuItems[0];
  if (!item) return { ok: false, why: 'no cmenu item', cs };
  const ix = cs.sx + item.x + Math.round(item.w / 2), iy = cs.sy + item.y + Math.round(item.h / 2);
  await moveWait(ix, iy, 220); fastClick(ix, iy); await L.sleep(650);
  return { ok: true, ballClick: [bx, by], itemClick: [ix, iy], csBefore: cs };
}
function corePid() { try { return require('node:child_process').execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }

(async () => {
  res.pid0 = corePid();
  res.windowBefore = { main: await mainState(), winclient: L.ps('winclient.ps1') };
  // ---------- 进入真全屏（真点工具栏「全屏」按钮） ----------
  let off = L.t07size();
  const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:${CW}+Math.round(b.x+b.width/2),y:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(fb.x, fb.y); await L.sleep(1800);
  res.enter = { click: [fb.x, fb.y], main: await mainState(), chrome: await chromeState(), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  L.shot('70_fullscreen_entered.png', true);
  console.log('ENTER main', JSON.stringify(res.enter.main), 'chrome', JSON.stringify(res.enter.chrome), 'win', res.enter.winclient);
  console.log('ENTER LOG', res.enter.log);

  // ---------- 耦合点5 + 项9：菜单开合期间 1 秒帧率 + 画面矩形四条不变 + MENUOPEN 锚点 ----------
  off = L.t07size();
  let sampling = true; const samples = [];
  const sampler = (async () => { while (sampling) { try { const cs = await chromeState(); const ms = JSON.parse(await L.ev('main', `JSON.stringify({slot:rectOfEl(slotElOf(1)),slotCss:(()=>{const b=slotElOf(1).getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})()})`)); samples.push({ t: Date.now(), fps: cs.fps, cTime: cs.time, slot: ms.slot, slotCss: ms.slotCss }); } catch (e) { samples.push({ t: Date.now(), err: String(e && e.message || e) }); } await L.sleep(180); } })();
  await L.sleep(1200);
  const open = await openFsMenu('main');
  await L.sleep(800);
  const menuOpenState = await mainState(); const menuOpenInfo = await menuInfo();
  L.shot('71_fullscreen_menu_open.png', true); L.shot('71b_fullscreen_menu_cdp.png', false);
  const zo1 = L.zorder('c5_01_fullscreen_menu_zorder.txt');
  console.log('FS MENU OPEN', JSON.stringify(menuOpenState), 'menuInfo', JSON.stringify(menuOpenInfo).slice(0, 200));
  await L.sleep(1800);
  L.esc(); await L.sleep(700);
  const menuClosedState = await mainState();
  await L.sleep(1800);
  sampling = false; await sampler;
  const fpsVals = []; let last = null;
  for (const s of samples) { if (s.fps !== last) { fpsVals.push({ t: s.t, fps: s.fps }); last = s.fps; } }
  const slotSet = [...new Set(samples.map(s => JSON.stringify(s.slot)))]; const slotCssSet = [...new Set(samples.map(s => JSON.stringify(s.slotCss)))];
  res.coupling5 = { openInfo: open.ok, open, menuOpenState, menuOpenInfo, menuClosedState, samples: samples.length, fpsChanges: fpsVals, slotSet, slotCssSet, zorderTop: zo1.split('\n').slice(0, 8), log: L.t07from(off) };
  console.log('COUPLING5 fpsChanges', JSON.stringify(fpsVals), 'slotSet', JSON.stringify(slotSet), 'slotCssSet', JSON.stringify(slotCssSet), 'samples', samples.length);
  console.log('C5 LOG\n' + res.coupling5.log);

  // ---------- 耦合点2 全屏：右键全屏状态栏面板 + 全屏帧明细 ----------
  {
    let cs = await chromeState(); const st = cs.statRect;
    const rx = cs.sx + st[0] + 40, ry = cs.sy + st[1] + Math.round(st[3] / 2);
    await moveWait(rx, ry, 300); L.ps('c5input.ps1', ['-Op', 'rightclick', '-X', String(rx), '-Y', String(ry), '-Steps', '1', '-IntervalMs', '0']); await L.sleep(800);
    const ms = await mainState(); const mi = await menuInfo();
    const zo = L.zorder('c2_03_fullscreen_stat_zorder.txt');
    L.shot('73_fullscreen_stat_panel.png', true);
    console.log('FS STAT', JSON.stringify({ mwk: ms.mwk, txt: mi.txt && mi.txt.slice(0, 120) }));
    res.fsStat = { rightClick: [rx, ry], state: ms, menu: mi, zorderTop: zo.split('\n').slice(0, 8), log: L.t07tail(5) };
    L.esc(); await L.sleep(450);
    res.fsStat.closed = await mainState();
    // 帧明细
    cs = await chromeState();
    const fpsRect = await L.ev('chrome', `(()=>{const b=document.getElementById('cFps').getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY}})()`);
    const fx = fpsRect.sx + fpsRect.x + Math.round(fpsRect.w / 2), fy = fpsRect.sy + fpsRect.y + Math.round(fpsRect.h / 2);
    await moveWait(fx, fy, 300); fastClick(fx, fy); await L.sleep(800);
    const ms2 = await mainState(); const mi2 = await menuInfo();
    L.shot('74_fullscreen_frames.png', true); L.shot('74b_fullscreen_frames_cdp.png', false);
    console.log('FS FRAMES', JSON.stringify({ mwk: ms2.mwk, txt: mi2.txt && mi2.txt.slice(0, 150) }));
    res.fsFrames = { click: [fx, fy], state: ms2, menu: mi2, log: L.t07tail(5) };
    L.esc(); await L.sleep(500);
    res.fsFrames.closed = await mainState();
    console.log('FS closed after stat/frames', JSON.stringify({ stat: res.fsStat.closed.mwk, frames: res.fsFrames.closed.mwk }));
  }

  // ---------- 耦合点3：全屏菜单开着真点画面 → 菜单收起、那一下不到远端（A 机读数） ----------
  {
    const aMark0 = await aState();
    off = L.t07size();
    const open = await openFsMenu('gate');
    const msOpen = await mainState();
    console.log('GATE menu open', JSON.stringify({ ok: open.ok, menu: msOpen.menu, mwk: msOpen.mwk }));
    fastClick(1282, 721); await L.sleep(900);
    const msAfter = await mainState();
    const aMark1 = await aState();
    L.shot('75_fullscreen_gate_click_menu_closed.png', true);
    const log1 = L.t07from(off);
    // 再点一下同一位置（菜单已关）→ 应到远端
    fastClick(1282, 721); await L.sleep(1200);
    const aMark2 = await aState();
    res.coupling3 = { open, msOpen, msAfter, aBefore: aMark0, aSuppressed: aMark1, aAfterNormal: aMark2, log: log1 };
    console.log('GATE aCounts', aMark0.clickLogLines, '->', aMark1.clickLogLines, '->', aMark2.clickLogLines);
    console.log('GATE LOG\n' + log1);
  }

  // ---------- 耦合点4：全屏菜单开着切到别的软件（Notepad）→ 菜单收起、SunMoonLink 不压别人；切回不自动重开、能重新打开 ----------
  {
    const open1 = await openFsMenu('top');
    await L.sleep(400);
    const msOpen = await mainState();
    off = L.t07size();
    L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']); await L.sleep(250);
    const fg = L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']); await L.sleep(1000);
    const msAway = await mainState();
    const zoAway = L.zorder('c4_01_fullscreen_away_zorder.txt');
    L.shot('76_fullscreen_away_notepad.png', true);
    const logAway = L.t07from(off);
    console.log('C4 fg', fg); console.log('C4 AWAY ZORDER\n' + zoAway.split('\n').slice(0, 14).join('\n')); console.log('C4 AWAY LOG\n' + logAway);
    // 切回：真点我们自己的全屏画面（Notepad 在 100..620 左侧，不重叠）
    off = L.t07size();
    fastClick(2000, 1300); await L.sleep(1100);
    const msBack = await mainState();
    const zoBack = L.zorder('c4_02_fullscreen_back_zorder.txt');
    L.shot('77_fullscreen_back.png', true);
    const logBack = L.t07from(off);
    console.log('C4 BACK ZORDER\n' + zoBack.split('\n').slice(0, 10).join('\n')); console.log('C4 BACK LOG\n' + logBack);
    // 切回后重新打开菜单
    const reopen = await openFsMenu('reopen'); await L.sleep(400);
    const msReopen = await mainState();
    const zoRe = L.zorder('c4_03_fullscreen_reopen_zorder.txt');
    L.shot('78_fullscreen_menu_reopen.png', true);
    console.log('C4 REOPEN', JSON.stringify({ ok: reopen.ok, menu: msReopen.menu, mwk: msReopen.mwk }));
    L.esc(); await L.sleep(500);
    const msReClosed = await mainState();
    res.coupling4 = { open1, msOpen, fg, msAway, zoAwayTop: zoAway.split('\n').slice(0, 14), logAway, msBack, zoBackTop: zoBack.split('\n').slice(0, 10), logBack, reopen, msReopen, zoReopenTop: zoRe.split('\n').slice(0, 8), msReClosed };
  }

  // ---------- 耦合点7：真全屏铺满核对（已在上文）+ 真实热键 Ctrl+Alt+F 退出全屏 → 窗口位置尺寸正确 ----------
  {
    off = L.t07size();
    L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
    let ms = await mainState();
    if (ms.full) { // 热键未生效则用菜单同款 setDispMode('窗口') 兜底并如实记录
      console.log('HOTKEY_EXIT_FAILED, fallback setDispMode');
      await L.ev('main', `setDispMode('窗口')`); await L.sleep(1500); ms = await mainState();
      res.exitVia = 'fallback setDispMode(窗口)';
    } else res.exitVia = 'real hotkey Ctrl+Alt+F';
    const wc = L.ps('winclient.ps1');
    L.shot('79_window_restored.png', true);
    res.exit = { main: ms, winclient: wc, log: L.t07from(off), chrome: await (async () => { try { return await chromeState(); } catch (e) { return { err: String(e.message) }; } })() };
    console.log('EXIT via', res.exitVia, 'main', JSON.stringify(ms), 'win', wc);
    console.log('EXIT LOG\n' + res.exit.log);
  }

  res.pid1 = corePid();
  fs.writeFileSync(path.join(L.LOG, 'p3_fullscreen_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE p3 pid0', res.pid0, 'pid1', res.pid1);
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p3_fullscreen_result_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
