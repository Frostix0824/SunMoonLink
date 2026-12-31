/** 卡8 全屏补跑 C：干净实例 起流→DOM点全屏按钮→全屏下切走切回→连接中/操作提示/重连中 */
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
async function waitPrompt(pred, timeout) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); if (pred(ms.prompt, ms)) return { ok: true, ms, p: ms.prompt }; await L.sleep(110); } const ms = await mainState(); return { ok: false, ms, p: ms.prompt }; }
function smcorePid() { try { return execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }

(async () => {
  // 首页 DOM：选 A → 开始串流
  await L.ev('main', `(()=>{const a=[...document.querySelectorAll('.dev')].find(d=>/^A\\b/.test((d.innerText||'').trim())); if(a) a.click(); return !!a;})()`);
  await L.sleep(500);
  await L.ev('main', `(()=>{const b=document.querySelector('[data-act="stream"]'); if(b) b.click(); return !!b;})()`);
  await L.sleep(3000);
  for (let i = 0; i < 25; i++) { const ms = await mainState(); if (ms.slot && !ms.prompt && ms.full === false) break; await L.sleep(300); }
  res.stream = { main: await mainState(), winclient: L.ps('winclient.ps1') };
  console.log('stream', JSON.stringify({ slot: res.stream.main.slot, prompt: res.stream.main.prompt, fg: res.stream.winclient.split('\n').pop() }));
  // DOM 点“全屏”按钮（走产品按钮处理 setDispMode('无边框全屏')）
  const btn = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]'); if(!e) return null; e.click(); return true;})()`);
  await L.sleep(2000);
  res.entered = { btn, main: await mainState(), winclient: L.ps('winclient.ps1') };
  console.log('entered', btn, JSON.stringify({ full: res.entered.main.full, inner: res.entered.main.inner, slot: res.entered.main.slot }), res.entered.winclient.split('\n').pop());
  L.shot('90_fullscreen_streaming.png', true);
  if (!res.entered.main.full) { fs.writeFileSync(path.join(L.LOG, 'p11_result.json'), JSON.stringify(res, null, 2)); console.log('NOT FULLSCREEN'); return; }
  // 切走再切回
  res.fgAway = L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']); await L.sleep(1000);
  res.away = await mainState();
  fastClick(2000, 1300); await L.sleep(1100);
  res.back = { main: await mainState(), winclient: L.ps('winclient.ps1') };
  console.log('away/back', JSON.stringify({ backFull: res.back.main.full, fg: res.back.winclient.split('\n').pop() }));
  // 连接中
  await L.ev('main', `(()=>{ videoReconnect(); return 1; })()`);
  const c1 = await waitPrompt(p => p && p.kind === 'conn' && /正在连接/.test(p.text), 1500);
  res.connecting = { w: c1, chrome: await chromeP() };
  if (c1.ok) L.shot('91_fullscreen_connecting.png', true);
  console.log('connecting', c1.ok, JSON.stringify(c1.p), JSON.stringify(res.connecting.chrome));
  const c2 = await waitPrompt(p => !p, 8000); await L.sleep(300);
  res.connectingRecovered = { ok: c2.ok, ms: c2.ms }; L.shot('92_fullscreen_connecting_recovered.png', true);
  console.log('connecting recovered', c2.ok);
  // 操作提示
  L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+Enter']);
  const t1 = await waitPrompt(p => p && /鼠标已释放/.test(p.text), 1800);
  res.transient = { w: t1, chrome: await chromeP() };
  if (t1.ok) L.shot('93_fullscreen_transient.png', true);
  console.log('transient', t1.ok, JSON.stringify(t1.p));
  const t2 = await waitPrompt(p => !p, 6000); res.transientGone = { ok: t2.ok };
  console.log('transient gone', t2.ok);
  L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+Enter']);
  const t3 = await waitPrompt(p => !p, 6000); await L.sleep(300);
  res.relock = { ok: t3.ok };
  // 重连中
  const pid0 = smcorePid(); res.reconnect = { pid0 }; console.log('kill smcore pid', pid0);
  if (pid0) execSync(`pwsh -NoProfile -Command "Stop-Process -Id ${pid0} -Force"`);
  const r1 = await waitPrompt(p => p && /重连/.test(p.text), 5000);
  res.reconnect.w = r1; res.reconnect.chrome = await chromeP();
  if (r1.ok) L.shot('94_fullscreen_reconnecting.png', true);
  console.log('reconnecting', r1.ok, JSON.stringify(r1.p), JSON.stringify(res.reconnect.chrome));
  const r2 = await waitPrompt(p => !p, 15000); await L.sleep(400);
  res.reconnect.recovered = { ok: r2.ok, ms: r2.ms, pid1: smcorePid() };
  L.shot('95_fullscreen_reconnected.png', true);
  console.log('reconnected', r2.ok, 'pid', pid0, '->', res.reconnect.recovered.pid1);
  res.final = await mainState();
  fs.writeFileSync(path.join(L.LOG, 'p11_fullscreen_prompts_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p11_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
