/** 卡8 全屏补跑 A：设备A起流→进全屏→切走/切回→连接中/操作提示/重连中（全屏） */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function mainState() {
  return L.ev('main', `({full:S.full,disp:S.rd.dispMode,menu:S.menu,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),inner:[innerWidth,innerHeight],screen:[screenX,screenY],slot:(typeof slotElOf==='function'&&slotElOf(1))?rectOfEl(slotElOf(1)):null,prompt:currentPrompt()})`);
}
async function chromeP() {
  return L.ev('chrome', `(()=>{const e=document.getElementById('cprompt'); const b=e.getBoundingClientRect(); const r=document.getElementById('cpromptRetry'); const rb=r?r.getBoundingClientRect():null; return {sx:screenX,sy:screenY,cls:e.className,text:(e.innerText||'').replace(/\\n+/g,' | '),show:getComputedStyle(e).display!=='none'&&b.width>0,rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],retry:rb?[Math.round(screenX+rb.x+rb.width/2),Math.round(screenY+rb.y+rb.height/2)]:null,retryDisabled:r?r.disabled:null};})()`);
}
async function waitPrompt(pred, timeout) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); const p = ms.prompt; if (pred(p, ms)) return { ok: true, ms, p }; await L.sleep(120); } return { ok: false, ms: await mainState(), p: (await mainState()).prompt }; }
function smcorePid() { try { return execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\\\dev\\\\SunMoonLink\\\\*' } | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }

(async () => {
  // 首页：选 A 设备 → 开始串流
  const clicked = await L.ev('main', `(()=>{const ds=[...document.querySelectorAll('.dev')]; const a=ds.find(d=>/^A\\b/.test((d.innerText||'').trim())); if(a) a.click(); return {found:!!a, txt:a?(a.innerText||'').trim().slice(0,30):null};})()`);
  await L.sleep(400);
  await L.ev('main', `(()=>{const b=document.querySelector('[data-act="stream"]'); if(b) b.click(); return !!b;})()`);
  await L.sleep(3500);
  res.homeStart = { clicked, main: await mainState() };
  console.log('start', JSON.stringify({ found: res.homeStart.clicked, prompt: res.homeStart.main.prompt, slot: res.homeStart.main.slot, full: res.homeStart.main.full, disp: res.homeStart.main.disp }));
  // 等两秒出画面
  for (let i = 0; i < 20; i++) { const ms = await mainState(); if (ms.slot && !ms.prompt) break; await L.sleep(300); }
  // 进全屏：若未全屏，真点全屏按钮
  let ms = await mainState();
  if (!ms.full) {
    const origin = L.ps('winclient.ps1'); const m = /clientOrigin=(\d+),(\d+)/.exec(origin); const ox = m ? +m[1] : 680, oy = m ? +m[2] : 293;
    const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]'); const b=e.getBoundingClientRect(); return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)};})()`);
    L.click(ox + fb.x, oy + fb.y); await L.sleep(1800);
  }
  res.entered = { main: await mainState(), winclient: L.ps('winclient.ps1') };
  console.log('entered', JSON.stringify({ full: res.entered.main.full, inner: res.entered.main.inner, prompt: res.entered.main.prompt }));
  L.shot('90_fullscreen_streaming.png', true);
  // 切走再切回
  L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']); await L.sleep(250);
  res.fgAway = L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']); await L.sleep(900);
  res.away = await mainState();
  fastClick(2000, 1300); await L.sleep(1000);
  res.back = await mainState();
  console.log('away/back', JSON.stringify({ away: res.away.menu, backFull: res.back.full }));
  // 连接中：调既有 videoReconnect()
  await L.ev('main', `(()=>{ videoReconnect(); return 1; })()`);
  const c1 = await waitPrompt(p => p && p.kind === 'conn' && /正在连接/.test(p.text), 1500);
  res.connecting = { w: c1, chrome: await chromeP() };
  if (c1.ok) L.shot('91_fullscreen_connecting.png', true);
  console.log('connecting', c1.ok, JSON.stringify(c1.p), JSON.stringify(res.connecting.chrome));
  const c2 = await waitPrompt(p => !p, 8000);
  await L.sleep(300); res.connectingRecovered = { ok: c2.ok, ms: c2.ms }; L.shot('92_fullscreen_connecting_recovered.png', true);
  console.log('connecting recovered', c2.ok);

  // 操作提示：真热键 Ctrl+Alt+Enter
  L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+Enter']);
  const t1 = await waitPrompt(p => p && /鼠标已释放/.test(p.text), 1800);
  res.transient = { w: t1, chrome: await chromeP() };
  if (t1.ok) L.shot('93_fullscreen_transient.png', true);
  console.log('transient', t1.ok, JSON.stringify(t1.p));
  const t2 = await waitPrompt(p => !p, 6000);
  res.transientGone = { ok: t2.ok, at: Date.now() };
  console.log('transient gone', t2.ok);

  // 重连中：杀本地 smcore 一次
  const pid0 = smcorePid(); res.reconnect = { pid0 };
  L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+Enter']); // 先把鼠标锁回，避免误释放态
  await L.sleep(500);
  if (pid0) execSync(`pwsh -NoProfile -Command "Stop-Process -Id ${pid0} -Force"`);
  const r1 = await waitPrompt(p => p && /重连/.test(p.text), 4000);
  res.reconnect.w = r1; res.reconnect.chrome = await chromeP();
  if (r1.ok) L.shot('94_fullscreen_reconnecting.png', true);
  console.log('reconnecting', r1.ok, JSON.stringify(r1.p), JSON.stringify(res.reconnect.chrome));
  const r2 = await waitPrompt(p => !p, 15000);
  await L.sleep(400); res.reconnect.recovered = { ok: r2.ok, ms: r2.ms, pid1: smcorePid() };
  L.shot('95_fullscreen_reconnected.png', true);
  console.log('reconnected', r2.ok, 'pid', pid0, '->', res.reconnect.recovered.pid1);
  res.final = await mainState();
  fs.writeFileSync(path.join(L.LOG, 'p9a_fullscreen_prompts_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p9a_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
