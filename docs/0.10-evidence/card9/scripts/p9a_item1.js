/** 0.10 卡9 验收项1：真全屏 Esc 关菜单 → ≤200ms 再点悬浮球开菜单，菜单不被自动收起 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs'); const path = require('node:path');
const { openPage } = require('./ev.js');
const res = {};
const LOG = path.join(__dirname, '..', 'logs');
function readCoreLog() { try { return fs.readFileSync('D:\\dev\\SunMoonLink\\core\\build\\stream-ui.tab1.log', 'utf8'); } catch { return ''; } }
function t07linesSince(off) { return L.t07from(off).split(/\r?\n/).filter(Boolean); }
async function mainState() {
  const s = await L.ev('main', `JSON.stringify({full:S.full,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),ballMenu:!!S.ballMenu,inner:[innerWidth,innerHeight],screen:[screenX,screenY],prompt:currentPrompt()})`);
  return JSON.parse(s);
}
async function chromeState() {
  const s = await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,fps:document.getElementById('cFps').textContent,time:document.getElementById('cTime').textContent,statDisp:getComputedStyle(document.getElementById('cstat')).display,statOpacity:getComputedStyle(document.getElementById('cstat')).opacity,statCls:document.getElementById('cstat').className,statRect:(()=>{const b=document.getElementById('cstat').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),ballCls:document.getElementById('cball').className,ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenu:document.getElementById('cmenu').className,cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,t:e.textContent,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})})`);
  return JSON.parse(s);
}
async function menuInfo() {
  try { return await L.ev('menu', `(()=>{return {sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,240),len:(document.body.innerHTML||'').length};})()`); }
  catch (e) { return { err: String(e && e.message || e) }; }
}
async function openFsMenu() {
  let cs = await chromeState(); const b = cs.ball;
  const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  L.move(bx, by); await L.sleep(260);
  L.ps('seq9.ps1', ['-Steps', `click:${bx},${by}`]); await L.sleep(420);
  cs = await chromeState();
  const item = cs.cmenuItems.find(x => x.m === 'quality');
  if (!item) return { ok: false, cs };
  const ix = cs.sx + item.x + Math.round(item.w / 2), iy = cs.sy + item.y + Math.round(item.h / 2);
  L.move(ix, iy); await L.sleep(220);
  L.ps('seq9.ps1', ['-Steps', `click:${ix},${iy}`]); await L.sleep(650);
  return { ok: true, ball: [bx, by], item: [ix, iy] };
}
async function waitMwk(want, timeout = 2500, step = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const ms = await mainState(); if (ms.mwk === want) return { ok: true, at: Date.now(), ms }; await L.sleep(step); }
  return { ok: false, at: Date.now(), ms: await mainState() };
}
(async () => {
  // 先把窗口流主窗点回前台
  L.ps('seq9.ps1', ['-Steps', 'click:1280,313']); await L.sleep(500);
  res.before = { main: await mainState(), chrome: await chromeState() };
  // 进入真全屏
  const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:Math.round(screenX+b.x+b.width/2),y:Math.round(screenY+b.y+b.height/2),sx:screenX,sy:screenY}})()`);
  let off = L.t07size();
  L.ps('seq9.ps1', ['-Steps', `click:${fb.x},${fb.y}`]); await L.sleep(1800);
  res.enter = { fb, main: await mainState(), chrome: await chromeState(), log: t07linesSince(off) };
  L.shot('card9_01_fullscreen_enter.png', true);
  console.log('ENTER', JSON.stringify({ main: res.enter.main, chrome: {sx:res.enter.chrome.sx,sy:res.enter.chrome.sy,iw:res.enter.chrome.iw,ih:res.enter.chrome.ih,fps:res.enter.chrome.fps,ball:res.enter.chrome.ball,stat:res.enter.chrome.statRect,statDisp:res.enter.chrome.statDisp,ballCls:res.enter.chrome.ballCls} }));
  // 打开菜单
  const open1 = await openFsMenu(); const w1 = await waitMwk('menu'); await L.sleep(400);
  console.log('MENU OPEN', JSON.stringify({ openOk: open1.ok, wOk: w1.ok, mwk: w1.ms.mwk, menu: w1.ms.menu }));
  res.menuOpen = { open1, w1, info: await menuInfo(), zorder: L.zorder('card9_01_menu_open_zorder.txt').split(/\r?\n/).slice(0, 8), chrome: await chromeState() };
  L.shot('card9_01_menu_open.png', true);
  // Esc 关菜单 → 120ms 后点悬浮球
  const cs = await chromeState(); const b = cs.ball;
  const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  off = L.t07size(); const coreOff = readCoreLog().length;
  const tSeq0 = Date.now();
  const seqOut = L.ps('seq9.ps1', ['-Steps', `esc;wait:120;click:${bx},${by}`]);
  const tSeq1 = Date.now();
  const seqLines = seqOut.split(/\r?\n/).map(l => { const m = /^(\d+) (.*)$/.exec(l.trim()); return m ? { t: Number(m[1]), op: m[2] } : { op: l }; });
  const tEsc = (seqLines.find(x => x.op === 'esc') || {}).t || 0;
  const tBall = (seqLines.find(x => /^click /.test(x.op || '')) || {}).t || 0;
  // 等球菜单弹出
  let cs2 = null; const tB0 = Date.now();
  while (Date.now() - tB0 < 1200) { cs2 = await chromeState(); if (cs2.cmenuItems && cs2.cmenuItems.some(x => x.m === 'quality')) break; await L.sleep(30); }
  const item = (cs2 && cs2.cmenuItems || []).find(x => x.m === 'quality');
  const tItemFound = Date.now();
  res.escToBall = { bx, by, tEsc, tBall, deltaEscBallMs: tBall - tEsc, seqOut, tSeq0, tSeq1, itemFound: !!item, itemFoundAfterBallMs: tItemFound - tBall, cs2: cs2 && { cmenu: cs2.cmenu, cmenuItems: cs2.cmenuItems, fps: cs2.fps, time: cs2.time, statDisp: cs2.statDisp, statRect: cs2.statRect, ballCls: cs2.ballCls } };
  console.log('ESC->BALL', JSON.stringify(res.escToBall));
  if (!item) throw new Error('radial menu not open after ball click');
  const ix = cs2.sx + item.x + Math.round(item.w / 2), iy = cs2.sy + item.y + Math.round(item.h / 2);
  const seq2 = L.ps('seq9.ps1', ['-Steps', `click:${ix},${iy}`]);
  const m2 = /^(\d+) click/.exec(seq2.trim()); const tItemClick = m2 ? Number(m2[1]) : Date.now();
  // 轮询菜单窗出现并保持可见 1500ms
  const appear = await waitMwk('menu', 1500, 20);
  const tAppear = appear.at;
  const samples = [];
  const tHold0 = Date.now();
  let shotTaken = false;
  while (Date.now() - tHold0 < 1500) {
    const ms = await mainState();
    samples.push({ t: Date.now(), mwk: ms.mwk, menu: ms.menu, full: ms.full });
    if (!shotTaken && Date.now() - tHold0 > 250) { L.shot('card9_01_menu_reopened.png', true); shotTaken = true; }
    if (ms.mwk !== 'menu') break;
    await L.sleep(80);
  }
  const tHoldEnd = Date.now();
  const stay = samples.every(s => s.mwk === 'menu' && s.menu === 'quality');
  res.reopen = {
    itemClick: [ix, iy], tItemClick, tAppear, appearMs: tAppear - tItemClick,
    stayMs: tHoldEnd - tAppear, stayedVisible: stay, samples,
    info: await menuInfo(), chrome: await chromeState(),
    zorder: L.zorder('card9_01_menu_reopened_zorder.txt').split(/\r?\n/).slice(0, 8),
    log: t07linesSince(off),
    coreFg: readCoreLog().slice(coreOff).split(/\r?\n/).filter(l => /^FG hwnd=/.test(l)),
    tEsc, tBall, deltaEscBallMs: tBall - tEsc
  };
  L.shot('card9_01_menu_reopened_after_hold.png', true);
  console.log('REOPEN', JSON.stringify({ appearMs: res.reopen.appearMs, stayMs: res.reopen.stayMs, stayedVisible: stay, samplesN: samples.length, chrome: {fps:res.reopen.chrome.fps,statDisp:res.reopen.chrome.statDisp,statRect:res.reopen.chrome.statRect,ballCls:res.reopen.chrome.ballCls,ball:res.reopen.chrome.ball} }));
  console.log('REOPEN LOG\n' + res.reopen.log.join('\n'));
  console.log('CORE FG\n' + res.reopen.coreFg.join('\n'));
  // 关闭菜单：点画面空白
  L.ps('seq9.ps1', ['-Steps', 'click:300,1200']); const wc = await waitMwk(null); await L.sleep(300);
  res.closed = { ok: wc.ok, ms: await mainState(), log: L.t07tail(6) };
  fs.writeFileSync(path.join(LOG, 'p9a_item1_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE item1 closed=', wc.ok);
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(LOG, 'p9a_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
