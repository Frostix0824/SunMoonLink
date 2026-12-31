/** 0.10 卡9 项6（不重连不冻结快照）+ 项7 回归快验（卡2 中央框 / 卡4 右键面板 / 卡5 点画面收菜单 / 卡6 锚点+画面矩形） */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs'); const path = require('node:path');
const { execSync } = require('node:child_process');
const res = {};
const LOG = path.join(__dirname, '..', 'logs');
const CORE_LOG = 'D:\\dev\\SunMoonLink\\core\\build\\stream-ui.tab1.log';
async function mainState() {
  const s = await L.ev('main', `JSON.stringify({full:S.full,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),inner:[innerWidth,innerHeight],screen:[screenX,screenY],prompt:currentPrompt(),slot:(typeof slotElOf==='function'&&slotElOf(1))?rectOfEl(slotElOf(1)):null})`);
  return JSON.parse(s);
}
async function chromeState() {
  const s = await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,fps:document.getElementById('cFps').textContent,time:document.getElementById('cTime').textContent,statDisp:getComputedStyle(document.getElementById('cstat')).display,statRect:(()=>{const b=document.getElementById('cstat').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),ballCls:document.getElementById('cball').className,ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenu:document.getElementById('cmenu').className,cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,t:e.textContent,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})})`);
  return JSON.parse(s);
}
async function chromeP() {
  return L.ev('chrome', `(()=>{const e=document.getElementById('cprompt'); const b=e.getBoundingClientRect(); const r=document.getElementById('cpromptRetry'); const rb=r?r.getBoundingClientRect():null; return {sx:screenX,sy:screenY,cls:e.className,text:(e.innerText||'').replace(/\\n+/g,' | '),show:getComputedStyle(e).display!=='none'&&b.width>0,rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],retry:rb?[Math.round(screenX+rb.x+rb.width/2),Math.round(screenY+rb.y+rb.height/2)]:null,retryDisabled:r?r.disabled:null};})()`);
}
async function menuInfo() { try { return await L.ev('menu', `(()=>({sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,240),len:(document.body.innerHTML||'').length}))()`); } catch (e) { return { err: String(e && e.message || e) }; } }
async function waitMwk(want, timeout = 2500, step = 25) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); if (ms.mwk === want) return { ok: true, at: Date.now(), ms }; await L.sleep(step); } return { ok: false, ms: await mainState() }; }
async function openFsMenu() {
  let cs = await chromeState(); const b = cs.ball;
  const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  L.move(bx, by); await L.sleep(240);
  L.ps('seq9.ps1', ['-Steps', `click:${bx},${by}`]); await L.sleep(420);
  cs = await chromeState();
  const item = cs.cmenuItems.find(x => x.m === 'quality');
  if (!item) return { ok: false };
  const ix = cs.sx + item.x + Math.round(item.w / 2), iy = cs.sy + item.y + Math.round(item.h / 2);
  L.move(ix, iy); await L.sleep(200);
  L.ps('seq9.ps1', ['-Steps', `click:${ix},${iy}`]); await L.sleep(600);
  return { ok: true, ball: [bx, by], item: [ix, iy] };
}
async function waitPrompt(pred, timeout) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); if (pred(ms.prompt, ms)) return { ok: true, ms, p: ms.prompt }; await L.sleep(50); } const ms = await mainState(); return { ok: false, ms, p: ms.prompt }; }
function pid() { try { return execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }

(async () => {
  // ===== 项6：串流全程不重连、不冻结（主会话时间线 + 采样） =====
  {
    const t07all = fs.readFileSync('D:\\dev\\SunMoonLink\\core\\build\\t07-render.log', 'utf8').split(/\r?\n/);
    const lines = t07all.filter(l => /mount\(tab1\)|stop\(tab1\)|exited\(tab1\)|auto-reconnect\(tab1\)/.test(l));
    const sessStart = t07all.findIndex(l => /mount\(tab1\) hwnd=0x280D36/.test(l));
    const sessionLines = t07all.slice(sessStart);
    fs.writeFileSync(path.join(LOG, 't07_session_timeline.txt'), sessionLines.join('\n'), 'utf8');
    const coreLines = fs.readFileSync(CORE_LOG, 'utf8').split(/\r?\n/).filter(l => /^FG hwnd=/.test(l));
    fs.writeFileSync(path.join(LOG, 'core_fg_lines.txt'), coreLines.join('\n'), 'utf8');
    const samples = [];
    for (let i = 0; i < 5; i++) { const cs = await chromeState(); samples.push({ t: Date.now(), fps: cs.fps, time: cs.time, statDisp: cs.statDisp, ballCls: cs.ballCls }); await L.sleep(300); }
    res.item6 = { pidNow: pid(), mounts: lines.slice(-6), sessionStartLine: sessStart + 1, samples, main: await mainState() };
    console.log('ITEM6 pid', res.item6.pidNow, 'sessionStartLine', sessStart + 1);
    console.log('ITEM6 samples', JSON.stringify(samples));
  }

  // ===== 项7-1：卡6 全屏菜单贴锚点 + 画面矩形四条不变 =====
  {
    let off = L.t07size();
    const open = await openFsMenu(); const w = await waitMwk('menu'); await L.sleep(500);
    const ms = await mainState(); const cs = await chromeState(); const mi = await menuInfo();
    const zo = L.zorder('card9_06_menu_anchor_zorder.txt');
    L.shot('card9_06_menu_anchor.png', true);
    const log = L.t07from(off).split(/\r?\n/).filter(Boolean);
    res.reg_card6 = { openOk: open.ok, opened: w.ok, main: ms, chrome: cs, menu: mi, zorderTop: zo.split(/\r?\n/).slice(0, 8), log };
    console.log('REG6', JSON.stringify({ open: open.ok, opened: w.ok, menu: ms.menu, slot: ms.slot, inner: ms.inner, screen: ms.screen, chrome: {sx:cs.sx,sy:cs.sy,iw:cs.iw,ih:cs.ih,fps:cs.fps}, menuTxt: (mi.txt||'').slice(0,80) }));
    console.log('REG6 LOG\n' + log.join('\n'));
    L.ps('seq9.ps1', ['-Steps', 'click:300,1200']); await waitMwk(null); await L.sleep(300);
  }

  // ===== 项7-2：卡4 右键状态栏面板 =====
  {
    let off = L.t07size();
    const cs = await chromeState(); const st = cs.statRect;
    const rx = cs.sx + st[0] + 40, ry = cs.sy + st[1] + Math.round(st[3] / 2);
    L.move(rx, ry); await L.sleep(240);
    L.ps('seq9.ps1', ['-Steps', `rightclick:${rx},${ry}`]);
    const w = await waitMwk('stat', 2500); await L.sleep(500);
    const mi = await menuInfo(); const zo = L.zorder('card9_04_stat_panel_zorder.txt');
    L.shot('card9_04_stat_panel.png', true);
    const log = L.t07from(off).split(/\r?\n/).filter(Boolean);
    res.reg_card4 = { rightClick: [rx, ry], opened: w.ok, mwk: w.ms && w.ms.mwk, menu: mi, zorderTop: zo.split(/\r?\n/).slice(0, 8), log };
    console.log('REG4 ok', w.ok, 'mwk', w.ms && w.ms.mwk, 'txt', (mi.txt||'').slice(0, 120));
    console.log('REG4 LOG\n' + log.join('\n'));
    L.ps('seq9.ps1', ['-Steps', 'click:300,1200']); const wc = await waitMwk(null); await L.sleep(300);
    res.reg_card4.closed = wc.ok;
    console.log('REG4 closed', wc.ok);
  }

  // ===== 项7-3：卡5 点画面收菜单（一次快验） =====
  {
    const open = await openFsMenu(); const w = await waitMwk('menu'); await L.sleep(300);
    let off = L.t07size();
    L.ps('seq9.ps1', ['-Steps', 'click:1282,721']);
    const wc = await waitMwk(null, 2000, 25); await L.sleep(250);
    const log = L.t07from(off).split(/\r?\n/).filter(Boolean);
    res.reg_card5 = { openOk: open.ok, opened: w.ok, closed: wc.ok, log, main: await mainState() };
    console.log('REG5 open', open.ok, 'opened', w.ok, 'closed', wc.ok);
    console.log('REG5 LOG\n' + log.join('\n'));
  }

  // ===== 项7-4：卡2 连接中（真 videoReconnect）+ 失败中央框（既有 currentPrompt 路径注入失败态） =====
  {
    // 连接中：真触发既有 videoReconnect()（会按设计 remount 一次，属于回归注入，单独标注）
    const pid0 = pid();
    let off = L.t07size();
    res.reg_card2 = { pid0 };
    await L.ev('main', `(()=>{ videoReconnect(); return 1; })()`);
    const c1 = await waitPrompt(p => p && p.kind === 'conn' && /正在连接/.test(p.text), 2500);
    res.reg_card2.connecting = { w: c1, chrome: await chromeP() };
    if (c1.ok) L.shot('card9_02_connecting_prompt.png', true);
    console.log('REG2 connecting', c1.ok, JSON.stringify(c1.p), JSON.stringify(res.reg_card2.connecting.chrome));
    const c2 = await waitPrompt(p => !p, 12000); await L.sleep(400);
    res.reg_card2.recovered = { ok: c2.ok, ms: c2.ms, pid1: pid(), fps: (await chromeState()).fps };
    res.reg_card2.connecting.log = L.t07from(off).split(/\r?\n/).filter(Boolean);
    console.log('REG2 recovered', c2.ok, 'pid', pid0, '->', res.reg_card2.recovered.pid1, 'fps', res.reg_card2.recovered.fps);
    // 失败中央框：走既有 currentPrompt 读 VIDEO.linkFail 的同一路径，临时注入失败态再清掉
    const failShow = await L.ev('main', `(()=>{ const t=curTab(); VIDEO.linkFail.set(t.id, '主机已离线，请稍后重试'); syncChrome(); return 1; })()`);
    await L.sleep(350);
    const cpFail = await chromeP(); const msFail = await mainState();
    L.shot('card9_02_failed_prompt.png', true);
    const failClear = await L.ev('main', `(()=>{ const t=curTab(); VIDEO.linkFail.delete(t.id); syncChrome(); return 1; })()`);
    await L.sleep(350);
    const cpAfter = await chromeP(); const msAfter = await mainState();
    res.reg_card2.failed = { failShow, msFail, chrome: cpFail, failClear, msAfter, chromeAfter: cpAfter };
    console.log('REG2 failed', JSON.stringify({ prompt: msFail.prompt, chrome: cpFail }));
    console.log('REG2 failed cleared', JSON.stringify({ prompt: msAfter.prompt, show: cpAfter.show, cls: cpAfter.cls }));
  }

  fs.writeFileSync(path.join(LOG, 'p9c_reg_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE p9c');
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(LOG, 'p9c_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
