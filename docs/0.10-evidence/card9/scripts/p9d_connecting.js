/** 0.10 卡9 回归补拍：卡2 连接中中央框（真 videoReconnect），等到 chrome 浮层真的显示出来再截 */
'use strict';
const L = require('./lib.js'); const fs = require('node:fs'); const path = require('node:path');
const { execSync } = require('node:child_process');
const LOG = path.join(__dirname, '..', 'logs');
async function chromeP() {
  return L.ev('chrome', `(()=>{const e=document.getElementById('cprompt'); const b=e.getBoundingClientRect(); const r=document.getElementById('cpromptRetry'); const rb=r?r.getBoundingClientRect():null; return {sx:screenX,sy:screenY,cls:e.className,text:(e.innerText||'').replace(/\\n+/g,' | '),show:getComputedStyle(e).display!=='none'&&b.width>0,rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],retry:rb?[Math.round(screenX+rb.x+rb.width/2),Math.round(screenY+rb.y+rb.height/2)]:null,retryDisabled:r?r.disabled:null};})()`);
}
async function mainP() { return L.ev('main', `JSON.stringify({full:S.full,prompt:currentPrompt()})`).then(JSON.parse); }
function pid() { try { return execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }
(async () => {
  const res = { pid0: pid() };
  let off = L.t07size();
  await L.ev('main', `(()=>{ videoReconnect(); return 1; })()`);
  let cp = null; const t0 = Date.now();
  while (Date.now() - t0 < 3000) { cp = await chromeP(); if (cp.show && /正在连接/.test(cp.text)) break; await L.sleep(30); }
  res.connecting = { cp, main: await mainP(), atMs: Date.now() - t0 };
  L.shot('card9_02_connecting_prompt.png', true);
  console.log('CONNECTING shown=', cp.show, JSON.stringify(cp));
  // 等恢复
  let done = false; const t1 = Date.now();
  while (Date.now() - t1 < 12000) { const m = await mainP(); if (!m.prompt) { done = true; break; } await L.sleep(80); }
  await L.sleep(500);
  res.recovered = { ok: done, pid1: pid(), main: await mainP(), chrome: await chromeP(), log: L.t07from(off).split(/\r?\n/).filter(Boolean) };
  console.log('RECOVERED', done, 'pid', res.pid0, '->', res.recovered.pid1);
  fs.writeFileSync(path.join(LOG, 'p9d_connecting_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
