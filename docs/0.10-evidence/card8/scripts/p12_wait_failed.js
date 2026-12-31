'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const res = { seen: [] };
async function mainState() { return L.ev('main', `({full:S.full,inner:[innerWidth,innerHeight],prompt:currentPrompt(),mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null)})`); }
async function chromeP() { return L.ev('chrome', `(()=>{const e=document.getElementById('cprompt'); const b=e.getBoundingClientRect(); const r=document.getElementById('cpromptRetry'); const rb=r?r.getBoundingClientRect():null; return {sx:screenX,sy:screenY,cls:e.className,text:(e.innerText||'').replace(/\\n+/g,' | '),show:getComputedStyle(e).display!=='none'&&b.width>0,rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],retry:rb?[Math.round(screenX+rb.x+rb.width/2),Math.round(screenY+rb.y+rb.height/2)]:null,retryDisabled:r?r.disabled:null};})()`); }
(async () => {
  let last = '__';
  const t0 = Date.now();
  let hit = null;
  while (Date.now() - t0 < 170000) {
    let ms; try { ms = await mainState(); } catch (e) { await L.sleep(400); continue; }
    const p = ms.prompt;
    const key = p ? `${p.kind}|${p.text}|dis=${p.btnDisabled}` : 'none';
    if (key !== last) { res.seen.push({ t: new Date().toISOString().slice(11, 19), key, ms }); console.log('PROMPT', res.seen[res.seen.length - 1].t, key); last = key; }
    if (p && /主机已离线/.test(p.text)) { hit = ms; break; }
    await L.sleep(350);
  }
  res.hit = !!hit; res.finalMain = await mainState();
  await L.sleep(400);
  res.chrome = await chromeP();
  L.shot('96_fullscreen_failed.png', true);
  res.logTail = L.t07tail(14);
  console.log('HIT', res.hit, JSON.stringify(res.finalMain.prompt), JSON.stringify(res.chrome));
  console.log(res.logTail);
  fs.writeFileSync(path.join(L.LOG, 'p12_fullscreen_failed_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
