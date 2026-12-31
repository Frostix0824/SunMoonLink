/** 卡8 全屏 清洁复跑2：避开 shot.ps1 抢前台（一律 -NoForeground / 纯 CDP 菜单截图）
 * 覆盖：耦合点5（fps 1 秒节拍+零位移）、全屏帧明细、耦合点4（干净的前后台切换） */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const CW = 680, CH = 293;
const res = {};
const { openPage } = require('./ev.js');
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function moveWait(x, y, ms = 280) { L.move(x, y); await L.sleep(ms); }
async function mainState() {
  const s = await L.ev('main', `JSON.stringify({full:S.full,disp:S.rd.dispMode,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),inner:[innerWidth,innerHeight],screen:[screenX,screenY],slot:rectOfEl(slotElOf(1)),slotCss:(()=>{const b=slotElOf(1).getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),prompt:currentPrompt()})`);
  return JSON.parse(s);
}
async function chromeState() {
  const s = await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,fps:document.getElementById('cFps').textContent,statRect:(()=>{const b=document.getElementById('cstat').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}}),lat:document.getElementById('cLat').textContent,priv:document.getElementById('cPriv').textContent,time:document.getElementById('cTime').textContent})`);
  return JSON.parse(s);
}
async function menuInfo() {
  try { return await L.ev('menu', `(()=>{return {sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,320),len:(document.body.innerHTML||'').length};})()`); }
  catch (e) { return { err: String(e && e.message || e) }; }
}
async function menuShot(file) { const pg = await openPage('menu'); try { const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(L.SCR, file), Buffer.from(r.data, 'base64')); } finally { pg.cli.close(); } }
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

(async () => {
  // 主窗点到前台
  L.click(1280, 313); await L.sleep(500);
  let off = L.t07size();
  const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:${CW}+Math.round(b.x+b.width/2),y:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(fb.x, fb.y); await L.sleep(1800);
  res.enter = { main: await mainState(), chrome: await chromeState(), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  console.log('ENTER', JSON.stringify(res.enter.main), 'lat', res.enter.chrome.lat, 'priv', res.enter.chrome.priv);
  L.shot('70_fullscreen_entered.png', true);

  // ---------- 耦合点5：全屏菜单开合期间 fps 1 秒节拍 + 画面矩形零位移 ----------
  {
    off = L.t07size();
    let sampling = true; const samples = [];
    const sampler = (async () => { while (sampling) { try { const cs = await chromeState(); const ms = JSON.parse(await L.ev('main', `JSON.stringify({slot:rectOfEl(slotElOf(1)),slotCss:(()=>{const b=slotElOf(1).getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})()})`)); samples.push({ t: Date.now(), fps: cs.fps, cTime: cs.time, slot: ms.slot, slotCss: ms.slotCss }); } catch (e) { samples.push({ t: Date.now(), err: String(e && e.message || e) }); } await L.sleep(150); } })();
    await L.sleep(1400);
    const open = await openFsMenu(); const w = await waitMwk('menu'); const tOpen = Date.now();
    await L.sleep(900);
    const mi = await menuInfo();
    L.shot('71_fullscreen_menu_open.png', true);
    await menuShot('71b_fullscreen_menu_cdp.png');
    const zo = L.zorder('c5_01_fullscreen_menu_zorder.txt');
    await L.sleep(1100);
    const tClose = Date.now();
    fastClick(300, 1200);
    const wc = await waitMwk(null); const tClosed = Date.now();
    await L.sleep(2400);
    sampling = false; await sampler;
    const fpsVals = []; let last = null;
    for (const s of samples) { if (s.fps !== last) { fpsVals.push({ t: s.t, fps: s.fps }); last = s.fps; } }
    const fmt = t => new Date(t).toISOString().slice(11, 23);
    const gaps = fpsVals.slice(1).map((v, i) => ({ gap: +(v.t - fpsVals[i].t).toFixed(0), from: fmt(fpsVals[i].t), to: fmt(v.t) }));
    const maxGap = gaps.reduce((a, g) => Math.max(a, g.gap), 0);
    const slotSet = [...new Set(samples.map(s => JSON.stringify(s.slot)))]; const slotCssSet = [...new Set(samples.map(s => JSON.stringify(s.slotCss)))];
    res.coupling5 = { open, opened: w, menuInfo: mi, closed: wc, samples: samples.length, fpsChanges: fpsVals.map(v => ({ t: fmt(v.t), fps: v.fps })), gaps, maxGap, slotSet, slotCssSet, tOpen, tClose, tClosed, zorderTop: zo.split('\n').slice(0, 8), log: L.t07from(off) };
    console.log('C5 open', w.ok, 'close', wc.ok, 'samples', samples.length, 'maxGap', maxGap);
    console.log('C5 fpsChanges', JSON.stringify(res.coupling5.fpsChanges));
    console.log('C5 gaps', JSON.stringify(gaps));
    console.log('C5 slotSet', JSON.stringify(slotSet), 'slotCssSet', JSON.stringify(slotCssSet));
    console.log('C5 LOG\n' + res.coupling5.log);
  }

  // ---------- 全屏帧明细（真点 #cFps），关闭用点画面消掉第一次点击 ----------
  {
    off = L.t07size();
    const fr = await L.ev('chrome', `(()=>{const b=document.getElementById('cFps').getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY}})()`);
    const fx = fr.sx + fr.x + Math.round(fr.w / 2), fy = fr.sy + fr.y + Math.round(fr.h / 2);
    await moveWait(fx, fy, 320); fastClick(fx, fy);
    const w = await waitMwk('frames', 2000); await L.sleep(500);
    const mi = await menuInfo(); const zo = L.zorder('c2_04_fullscreen_frames_zorder.txt');
    L.shot('74_fullscreen_frames.png', true); await menuShot('74b_fullscreen_frames_cdp.png');
    const msOpen = await mainState();
    fastClick(300, 1200); const wc = await waitMwk(null); await L.sleep(350);
    const msClosed = await mainState();
    res.fsFrames = { click: [fx, fy], opened: w, msOpen, menu: mi, zorderTop: zo.split('\n').slice(0, 8), msClosed, log: L.t07from(off) };
    console.log('FS FRAMES ok', w.ok, 'closed', wc.ok, 'txt', mi.txt && mi.txt.slice(0, 110));
    console.log('FS FRAMES LOG\n' + res.fsFrames.log);
  }

  // ---------- 耦合点4：全屏菜单开着切 Notepad ----------
  {
    off = L.t07size();
    const open1 = await openFsMenu(); const wOpen = await waitMwk('menu'); await L.sleep(300);
    const msOpen = await mainState(); const miOpen = await menuInfo();
    L.shot('76a_fullscreen_menu_before_away.png', true); await menuShot('76b_fullscreen_menu_before_away_cdp.png');
    const zoBefore = L.zorder('c4_00_fullscreen_menu_open_zorder.txt');
    const logOpen = L.t07from(off);
    off = L.t07size();
    L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']); await L.sleep(250);
    const fg = L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']); await L.sleep(1100);
    const msAway = await mainState(); const zoAway = L.zorder('c4_01_fullscreen_away_zorder.txt');
    L.shot('76_fullscreen_away_notepad.png', true); const logAway = L.t07from(off);
    console.log('C4 fg', fg);
    console.log('C4 OPEN main', JSON.stringify({ ok: open1.ok, opened: wOpen.ok, menu: msOpen.menu, mwk: msOpen.mwk }), 'txt', miOpen.txt && miOpen.txt.slice(0, 40));
    console.log('C4 OPEN zorder\n' + zoBefore.split('\n').slice(0, 7).join('\n'));
    console.log('C4 OPEN LOG\n' + logOpen);
    console.log('C4 AWAY main', JSON.stringify(msAway));
    console.log('C4 AWAY ZORDER\n' + zoAway.split('\n').slice(0, 8).join('\n'));
    console.log('C4 AWAY LOG\n' + logAway);
    off = L.t07size();
    fastClick(2000, 1300); await L.sleep(1200);
    const msBack = await mainState(); const zoBack = L.zorder('c4_02_fullscreen_back_zorder.txt');
    L.shot('77_fullscreen_back.png', true); const logBack = L.t07from(off);
    console.log('C4 BACK main', JSON.stringify({ menu: msBack.menu, mwk: msBack.mwk })); console.log('C4 BACK LOG\n' + logBack);
    const reopen = await openFsMenu(); const wRe = await waitMwk('menu'); await L.sleep(350);
    const zoRe = L.zorder('c4_03_fullscreen_reopen_zorder.txt');
    L.shot('78_fullscreen_menu_reopen.png', true); await menuShot('78b_fullscreen_menu_reopen_cdp.png');
    const msRe = await mainState();
    fastClick(300, 1200); const wReClose = await waitMwk(null); await L.sleep(250);
    res.coupling4 = { open1, opened: wOpen, msOpen, menuOpenInfo: miOpen, zoBeforeTop: zoBefore.split('\n').slice(0, 7), logOpen, fg, msAway, zoAwayTop: zoAway.split('\n').slice(0, 8), logAway, msBack, zoBackTop: zoBack.split('\n').slice(0, 6), logBack, reopen, reopened: wRe, msReopen: msRe, zoReopenTop: zoRe.split('\n').slice(0, 6), reclosed: wReClose.ok, msReclosed: await mainState(), logReclose: L.t07tail(4) };
    console.log('C4 REOPEN', JSON.stringify({ ok: reopen.ok, opened: wRe.ok, menu: msRe.menu, mwk: msRe.mwk }), 'reclosed', wReClose.ok);
  }

  // ---------- 耦合点7：热键退出全屏 ----------
  {
    off = L.t07size(); L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
    const ms = await mainState(); const wc = L.ps('winclient.ps1'); L.shot('79_window_restored.png', true);
    res.exit = { main: ms, winclient: wc, log: L.t07from(off) };
    console.log('EXIT', JSON.stringify(ms), 'win', wc);
  }
  fs.writeFileSync(path.join(L.LOG, 'p5_fullscreen_clean2_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE p5');
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p5_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
