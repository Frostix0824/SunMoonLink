/** 0.10 卡9 验收项2-5（真全屏）：菜单开着点画面→立刻再开；切 Notepad/任务管理器≤200ms降级；切回恢复；主窗↔菜单窗5次不误撤 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs'); const path = require('node:path');
const { openPage } = require('./ev.js');
const res = {};
const LOG = path.join(__dirname, '..', 'logs');
const CORE_LOG = 'D:\\dev\\SunMoonLink\\core\\build\\stream-ui.tab1.log';
function readCoreLog() { try { return fs.readFileSync(CORE_LOG, 'utf8'); } catch { return ''; } }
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
async function waitMwk(want, timeout = 2500, step = 20) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const ms = await mainState(); if (ms.mwk === want) return { ok: true, at: Date.now(), ms }; await L.sleep(step); }
  return { ok: false, at: Date.now(), ms: await mainState() };
}
async function aState() { const r = await fetch('http://192.168.31.178:8899/state'); return JSON.parse((await r.text()).trim()); }
function seqTimed(steps) {
  const out = L.ps('seq9.ps1', ['-Steps', steps]);
  const lines = out.split(/\r?\n/).map(l => { const m = /^(\d+) (.*)$/.exec(l.trim()); return m ? { t: Number(m[1]), op: m[2] } : { op: l }; });
  return { out, lines };
}
function zline(file) { try { return fs.readFileSync(path.join(LOG, file), 'utf8'); } catch { return ''; } }

(async () => {
  res.start = { main: await mainState(), chrome: await chromeState() };
  if (!res.start.main.full) throw new Error('not fullscreen at p9b start');
  console.log('START', JSON.stringify({ full: res.start.main.full, fps: res.start.chrome.fps }));

  // ===== 项2：菜单开着点画面（不到远端）→ 立刻再开菜单 =====
  {
    const open = await openFsMenu(); const w = await waitMwk('menu'); await L.sleep(350);
    const a0 = await aState();
    const cs = await chromeState(); const b = cs.ball;
    const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
    let off = L.t07size(); const coreOff = readCoreLog().length;
    // 点画面 (1282,721) 收盘单闸吞掉，120ms 后点悬浮球
    const s1 = seqTimed(`click:1282,721;wait:120;click:${bx},${by}`);
    let cs2 = null; const tB = Date.now();
    while (Date.now() - tB < 1200) { cs2 = await chromeState(); if (cs2.cmenuItems && cs2.cmenuItems.some(x => x.m === 'quality')) break; await L.sleep(25); }
    const item = (cs2.cmenuItems || []).find(x => x.m === 'quality');
    const tItemFound = Date.now();
    const aMid = await aState();
    if (!item) throw new Error('item2 radial not open');
    const ix = cs2.sx + item.x + Math.round(item.w / 2), iy = cs2.sy + item.y + Math.round(item.h / 2);
    const s2 = seqTimed(`click:${ix},${iy}`);
    const appear = await waitMwk('menu', 1500, 20);
    const tAppear = appear.at;
    // 保持可见 900ms
    const samples = []; const tH = Date.now();
    while (Date.now() - tH < 900) { const ms = await mainState(); samples.push({ t: Date.now(), mwk: ms.mwk, menu: ms.menu }); if (ms.mwk !== 'menu') break; await L.sleep(80); }
    const stayed = samples.every(s => s.mwk === 'menu' && s.menu === 'quality');
    const a1 = await aState();
    L.shot('card9_02_gate_click_reopen_menu.png', true);
    const tPic = (s1.lines.find(x => /^click /.test(x.op || '')) || {}).t;
    const tBall = (s1.lines.filter(x => /^click /.test(x.op || ''))[1] || {}).t;
    const tQual = (s2.lines.find(x => /^click /.test(x.op || '')) || {}).t;
    res.item2 = {
      open, opened: w.ok, a0, aMid, a1,
      aClickDeltaAfterScreenClick: aMid.clickLogLines - a0.clickLogLines,
      aClickDeltaAfterReopen: a1.clickLogLines - a0.clickLogLines,
      tPic, tBall, deltaPicBallMs: tBall - tPic, tQual, tAppear, appearMs: tAppear - tQual,
      stayedVisible: stayed, samples,
      chrome: await chromeState(),
      log: t07linesSince(off),
      coreFg: readCoreLog().slice(coreOff).split(/\r?\n/).filter(l => /^FG hwnd=/.test(l)),
      zorder: L.zorder('card9_02_reopen_zorder.txt').split(/\r?\n/).slice(0, 8)
    };
    console.log('ITEM2', JSON.stringify({ aDeltaMid: res.item2.aClickDeltaAfterScreenClick, aDeltaReopen: res.item2.aClickDeltaAfterReopen, deltaPicBallMs: res.item2.deltaPicBallMs, appearMs: res.item2.appearMs, stayedVisible: stayed, aLines: [a0.clickLogLines, aMid.clickLogLines, a1.clickLogLines] }));
    console.log('ITEM2 LOG\n' + res.item2.log.join('\n'));
    // 关菜单：点画面
    L.ps('seq9.ps1', ['-Steps', 'click:300,1200']); const wc = await waitMwk(null); await L.sleep(300);
    res.item2.closed = { ok: wc.ok };
  }

  // ===== 项3a：切到 Notepad (≤200ms 全部窗降到其下) =====
  L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']); await L.sleep(200);
  {
    let off = L.t07size();
    const fm = L.ps('fgmeasure.ps1', ['-TitleMatch', 'Notepad']);
    await L.sleep(250);
    const zo = L.zorder('card9_03a_notepad_away_zorder.txt');
    L.shot('card9_03a_away_notepad.png', true);
    const log = t07linesSince(off);
    res.item3a = { fgmeasure: fm, zorderTop: zo.split(/\r?\n/).slice(0, 10), log, main: await mainState(), chrome: await chromeState() };
    console.log('ITEM3a fgmeasure:', fm); console.log('ITEM3a LOG\n' + log.join('\n')); console.log('ITEM3a Z\n' + res.item3a.zorderTop.join('\n'));
    const m = /tSet=(\d+).*dtFromSet=(\d+)ms/.exec(fm);
    const awayLine = log.find(l => /TOPMOST verdict=away trigger=fg /.test(l));
    let logLag = null;
    if (m && awayLine) { const ts = Date.parse(awayLine.slice(0, 24)); logLag = ts - Number(m[1]); }
    res.item3a.dtFromSet = m ? Number(m[2]) : null; res.item3a.logLagMs = logLag;
    console.log('ITEM3a dtFromSet', res.item3a.dtFromSet, 'logLagMs', logLag);
  }

  // ===== 项4a：切回主窗（真点画面空白）恢复置顶/浮层/菜单能再开 =====
  {
    let off = L.t07size();
    const s = seqTimed('click:2000,1300');
    await L.sleep(700);
    const zo = L.zorder('card9_04a_restored_zorder.txt');
    L.shot('card9_04a_restored_fullscreen.png', true);
    const ms = await mainState(); const cs = await chromeState();
    const log = t07linesSince(off);
    res.item4a = { click: s, zorderTop: zo.split(/\r?\n/).slice(0, 9), main: ms, chrome: cs, log };
    console.log('ITEM4a', JSON.stringify({ full: ms.full, mwk: ms.mwk, fps: cs.fps, statDisp: cs.statDisp, statRect: cs.statRect, ballCls: cs.ballCls }));
    console.log('ITEM4a LOG\n' + log.join('\n'));
    // 菜单能再打开
    const open = await openFsMenu(); const w = await waitMwk('menu'); await L.sleep(500);
    const ms2 = await mainState(); const zo2 = L.zorder('card9_04a_reopen_zorder.txt');
    L.shot('card9_04a_menu_reopen.png', true);
    res.item4a.reopen = { open, wOk: w.ok, ms: ms2, zorderTop: zo2.split(/\r?\n/).slice(0, 8) };
    console.log('ITEM4a REOPEN', JSON.stringify({ ok: open.ok, wOk: w.ok, menu: ms2.menu, mwk: ms2.mwk }));
    L.ps('seq9.ps1', ['-Steps', 'click:300,1200']); await waitMwk(null); await L.sleep(300);
  }

  // ===== 项3b：切到任务管理器 (≤200ms) =====
  L.ps('movewin.ps1', ['-TitleMatch', '任务管理器', '-X', '1380', '-Y', '120', '-W', '500', '-H', '360']); await L.sleep(200);
  {
    let off = L.t07size();
    const fm = L.ps('fgmeasure.ps1', ['-TitleMatch', '任务管理器']);
    await L.sleep(250);
    const zo = L.zorder('card9_03b_taskmgr_away_zorder.txt');
    L.shot('card9_03b_away_taskmgr.png', true);
    const log = t07linesSince(off);
    res.item3b = { fgmeasure: fm, zorderTop: zo.split(/\r?\n/).slice(0, 10), log };
    console.log('ITEM3b fgmeasure:', fm); console.log('ITEM3b LOG\n' + log.join('\n'));
    const m = /tSet=(\d+).*dtFromSet=(\d+)ms/.exec(fm);
    const awayLine = log.find(l => /TOPMOST verdict=away trigger=fg /.test(l));
    let logLag = null;
    if (m && awayLine) { const ts = Date.parse(awayLine.slice(0, 24)); logLag = ts - Number(m[1]); }
    res.item3b.dtFromSet = m ? Number(m[2]) : null; res.item3b.logLagMs = logLag;
    console.log('ITEM3b dtFromSet', res.item3b.dtFromSet, 'logLagMs', logLag);
  }

  // ===== 项4b：切回主窗 =====
  {
    let off = L.t07size();
    L.ps('seq9.ps1', ['-Steps', 'click:2000,1300']); await L.sleep(700);
    const zo = L.zorder('card9_04b_restored_zorder.txt');
    L.shot('card9_04b_restored_fullscreen.png', true);
    const ms = await mainState(); const cs = await chromeState(); const log = t07linesSince(off);
    res.item4b = { zorderTop: zo.split(/\r?\n/).slice(0, 9), main: ms, chrome: cs, log };
    console.log('ITEM4b', JSON.stringify({ full: ms.full, fps: cs.fps, statDisp: cs.statDisp, ballCls: cs.ballCls }));
    console.log('ITEM4b LOG\n' + log.join('\n'));
  }

  // ===== 项5：主窗 ↔ 菜单窗来回点 5 次，不误撤 =====
  {
    res.item5 = [];
    for (let i = 1; i <= 5; i++) {
      let off = L.t07size(); const coreOff = readCoreLog().length;
      const open = await openFsMenu(); const w = await waitMwk('menu'); await L.sleep(300);
      // 点菜单窗标题区，焦点进菜单窗（FG 变 menuWin）
      const zoMenu = L.zorder(`card9_05_iter${i}_menu_open_zorder.txt`);
      const ml = zoMenu.split(/\r?\n/).find(l => /topmost=1/.test(l) && /SunMoonLink/.test(l) && !/全屏浮层/.test(l) && /size=\d+x\d+/.test(l) && !/size=2576x1448/.test(l));
      const rm = ml && /rect=(-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(ml);
      let mx, my, mhwnd = '';
      if (rm) { mx = Number(rm[1]) + 60; my = Number(rm[2]) + 16; } else { mx = 1330; my = 142; }
      const hm = ml && /hwnd=(0x[0-9A-F]+)/.exec(ml); if (hm) mhwnd = hm[1];
      const sA = seqTimed(`click:${mx},${my}`); await L.sleep(450);
      // 再点主窗画面（菜单闸收起菜单，前台回主窗）
      const sB = seqTimed('click:300,1200');
      const wc = await waitMwk(null, 2000, 20); await L.sleep(450);
      const log = t07linesSince(off);
      const coreFg = readCoreLog().slice(coreOff).split(/\r?\n/).filter(l => /^FG hwnd=/.test(l));
      const away = log.filter(l => /TOPMOST verdict=away/.test(l));
      const verdicts = log.filter(l => /TOPMOST verdict=/.test(l));
      const ms = await mainState();
      res.item5.push({ i, openOk: open.ok, menuOpened: w.ok, menuHwnd: mhwnd, menuClick: [mx, my], sA: sA.lines, sB: sB.lines, closed: wc.ok, afterMenu: ms.menu, afterMwk: ms.mwk, verdicts, awayCount: away.length, coreFg, log });
      console.log(`ITEM5 iter${i}`, JSON.stringify({ openOk: open.ok, opened: w.ok, closed: wc.ok, awayCount: away.length, verdicts: verdicts.map(v => v.replace(/^.*\[render\] /, '')) }));
    }
  }

  fs.writeFileSync(path.join(LOG, 'p9b_items2to5_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE p9b');
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(LOG, 'p9b_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
