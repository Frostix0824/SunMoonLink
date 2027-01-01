/** 0.12-4 卡4 尾巴2 补充取证（B）：新起一路后立刻弹出独立窗 → 无 status 的标题栏不出现 fps 段；
 *  同时读 chrome 状态栏页面：无 fps 时整个 fps 字段隐藏、隐藏态点 #cFps 不抛错、不出 window.onerror。
 *  用法: CDP_PORT=9333 node tail2_nostatus.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { openPage, sleep, pages } = require('./cdp.js');
const OUT = path.join(__dirname, '..', 'logs');
const SHOTS = path.join(__dirname, '..', 'screens');
async function waitFor(fn, ms, step = 80) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (_) {} await sleep(step); }
  return null;
}
const findDetached = async () => (await pages()).find(x => x.type === 'page' && /detached\.html/.test(x.url || '')) || null;
async function shot(pg, file) {
  const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.data, 'base64'));
}
(async () => {
  const main = await openPage('main');
  const out = { at: new Date().toISOString() };
  // 先确保没有残留标签/会话
  await main.evaluate(`(async()=>{ for(const t of [...S.tabs]) await closeTabById(t.id); return 'cleaned'; })()`);
  await waitFor(async () => JSON.parse(await main.evaluate(`JSON.stringify({n:VIDEO.sessions.size})`)).n === 0, 8000, 200);
  await sleep(700);
  const started = await main.evaluate(`(async()=>{
    openDevice('dev_1798704562356_1');
    S.streamPrefs[S.cur]={resMode:'inherit',res:null,fpsMode:'inherit',fps:null,bpsMode:'inherit',bps:null,bpsCustom:null};
    render(); await new Promise(r=>setTimeout(r,1500));
    const b=document.querySelector('#main [data-act="stream"]'); if(!b) return 'NO_STREAM_BTN';
    b.click();
    for(let i=0;i<400;i++){ if(VIDEO.sessions.size) break; await new Promise(r=>setTimeout(r,20)); }
    if(!VIDEO.sessions.size) return JSON.stringify({error:'NO_SESSION_CREATED',linkFail:[...VIDEO.linkFail.entries()],tabs:S.tabs.length});
    const act=S.active;
    const ok=await detachTab(act,null);
    return JSON.stringify({ok,active:act,tabs:S.tabs.length,remote:!!S.remote});
  })()`);
  out.started = started;
  console.log('started', started);
  const dpg = await waitFor(findDetached, 10000, 60);
  if (!dpg) { out.error = 'detached not found'; }
  else {
    const det = await openPage('detached');
    // 趁 status 还没来，先读标题栏
    await sleep(60);
    out.noStatusTitle = JSON.parse(await det.evaluate(`JSON.stringify({tbSub:document.getElementById('tbSub').textContent,tbName:document.getElementById('tbName').textContent,title:document.title})`));
    await shot(det, 'tail2_detached_nostatus_titlebar.png');
    // 读 chrome 状态栏 DOM
    await sleep(150);
    try {
      const chr = await openPage('chrome');
      out.chrome = JSON.parse(await chr.evaluate(`JSON.stringify((()=>{
        const el=document.getElementById('cFps'); const cf=el.closest('.cf'); const cs=getComputedStyle(cf);
        let err=''; const onerr=(e)=>{ err=String(e && e.message || e); };
        window.addEventListener('error', onerr);
        let ret='ok'; try{ document.getElementById('cFps').click(); }catch(e){ ret='throw:'+e.message; }
        window.removeEventListener('error', onerr);
        return { statShow:document.getElementById('cstat').classList.contains('show'),
          fpsFieldDisplay:cs.display, fpsText:el.textContent, fpsOffsetParent:!!el.offsetParent,
          statText:document.getElementById('cstat').innerText.replace(/\\s+/g,' ').trim(),
          clickRet:ret, windowError:err };
      })())`));
      await shot(chr, 'tail2_chrome_nofps_hidden.png');
      chr.cli.close();
    } catch (e) { out.chrome = { error: String(e && e.message || e) }; }
    await sleep(1500);
    out.afterStatus = JSON.parse(await det.evaluate(`JSON.stringify({tbSub:document.getElementById('tbSub').textContent})`));
    // 有 fps 之后 chrome 状态栏 fps 字段应恢复显示
    try {
      const chr = await openPage('chrome');
      out.chromeAfterStatus = JSON.parse(await chr.evaluate(`JSON.stringify((()=>{
        const el=document.getElementById('cFps'); const cf=el.closest('.cf'); const cs=getComputedStyle(cf);
        return { fpsFieldDisplay:cs.display, fpsText:el.textContent };
      })())`));
      chr.cli.close();
    } catch (e) { out.chromeAfterStatus = { error: String(e && e.message || e) }; }
    det.cli.close();
    console.log('BRANCH', JSON.stringify(out));
  }
  fs.writeFileSync(path.join(OUT, 'tail2_nostatus.json'), JSON.stringify(out, null, 2), 'utf8');
  main.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
