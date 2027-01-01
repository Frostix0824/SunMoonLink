/** 0.12-4 卡4 尾巴2 取证：
 *  A) 连开 10 次独立窗（弹 → 读标题栏 #tbSub/文档标题 → 合回），记录每次文本并统计「—」出现次数；
 *  B) 真无状态场景：新起一路后立刻弹出独立窗，趁主进程还没推过 status（detached 无 lastStatus）读标题栏，
 *     证明该段整段不出现（不再写「— fps」）；同时读 chrome 状态栏页面：无 fps 时整个 fps 字段隐藏、点 #cFps 不抛错。
 *  用法: CDP_PORT=9333 node tail2_rounds.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { openPage, sleep, pages } = require('./cdp.js');
const OUT = path.join(__dirname, '..', 'logs');
const SHOTS = path.join(__dirname, '..', 'screens');

async function waitFor(fn, ms, step = 150) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(step);
  }
  return null;
}
async function findDetachedPage() {
  const list = await pages();
  return list.find(x => x.type === 'page' && /detached\.html/.test(x.url || '')) || null;
}
async function shot(pg, file) {
  const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.data, 'base64'));
}

(async () => {
  const main = await openPage('main');
  const out = { startedAt: new Date().toISOString(), rounds: [], branchReal: null };
  // ---------- A) 10 次开独立窗 ----------
  for (let i = 1; i <= 10; i++) {
    const pop = await main.evaluate(`(async()=>{ if(!S.tabs.length || !S.remote) return 'NO_SESSION'; const ok = await detachTab(S.active, null); return JSON.stringify({ok, tabs:S.tabs.length, remote:!!S.remote}); })()`);
    if (pop === 'NO_SESSION') { out.aborted = 'NO_SESSION'; break; }
    const found = await waitFor(findDetachedPage, 10000, 120);
    if (!found) { out.aborted = 'detached page not found round ' + i; break; }
    const det = await openPage('detached');
    await sleep(100);
    const first = JSON.parse(await det.evaluate(`JSON.stringify({title:document.title,tbName:document.getElementById('tbName').textContent,tbSub:document.getElementById('tbSub').textContent})`));
    await sleep(1600);
    const settled = JSON.parse(await det.evaluate(`JSON.stringify({tbSub:document.getElementById('tbSub').textContent})`));
    if (i === 1 || i === 5) await shot(det, `tail2_detached_open${String(i).padStart(2,'0')}.png`);
    const rec = { round: i, pop: JSON.parse(pop), first, settled };
    out.rounds.push(rec);
    console.log(JSON.stringify(rec));
    await det.evaluate(`document.getElementById('btnMerge').click()`);
    det.cli.close();
    const back = await waitFor(async () => {
      if (await findDetachedPage()) return null;
      const r = JSON.parse(await main.evaluate(`JSON.stringify({tabs:S.tabs.length,remote:!!S.remote,active:S.active,sessions:VIDEO.sessions.size})`));
      return r.tabs > 0 ? r : null;
    }, 10000, 200);
    if (!back) { out.aborted = 'merge back timeout round ' + i; break; }
    await sleep(500);
  }
  out.roundsCount = out.rounds.length;
  out.dashHits = out.rounds.filter(r => /—/.test(r.first.tbSub) || /—/.test(r.first.title) || /—/.test(r.settled.tbSub)).length;

  // ---------- B) 真无状态（新起一路后立刻弹出，主进程尚未推过 status） ----------
  try {
    // 先关掉当前标签，确保新一路 mount 时 lastStatusJSON 为空
    await main.evaluate(`(async()=>{ if(S.active!=null) await closeTabById(S.active); return 'closed'; })()`);
    await waitFor(async () => JSON.parse(await main.evaluate(`JSON.stringify({tabs:S.tabs.length,sessions:VIDEO.sessions.size})`)).sessions === 0, 8000, 200);
    await sleep(600);
    const startDetach = await main.evaluate(`(async()=>{
      S.view='host'; S.cur='dev_1798704562356_1';
      const d = DEVICES[S.cur] || {}; if(!d.online) await probeDevice(S.cur,'manual');
      render(); await new Promise(r=>setTimeout(r,1200));
      const b=document.querySelector('#main [data-act="stream"]'); if(!b) return 'NO_STREAM_BTN';
      b.click();
      for(let i=0;i<200;i++){ if(VIDEO.sessions.size) break; await new Promise(r=>setTimeout(r,30)); }
      if(!VIDEO.sessions.size) return 'NO_SESSION_CREATED';
      const ok = await detachTab(S.active, null);
      return JSON.stringify({ok, active:S.active, tabs:S.tabs.length, remote:!!S.remote});
    })()`);
    const found = await waitFor(findDetachedPage, 10000, 80);
    if (found) {
      const det = await openPage('detached');
      // 无状态窗口：越快读越可能是 lastStatus=null
      const noStatus = JSON.parse(await det.evaluate(`JSON.stringify({tbSub:document.getElementById('tbSub').textContent,tbName:document.getElementById('tbName').textContent,title:document.title})`));
      await shot(det, 'tail2_detached_nostatus_titlebar.png');
      // chrome 状态栏同一时刻（boot 已用无状态 payload 推过一次）
      let chrome = null;
      try {
        const chr = await openPage('chrome');
        await sleep(120);
        const dom1 = JSON.parse(await chr.evaluate(`JSON.stringify((()=>{
          const el=document.getElementById('cFps'); const cf=el.closest('.cf'); const cs=getComputedStyle(cf);
          return { statShow:document.getElementById('cstat').classList.contains('show'), fpsFieldDisplay:cs.display, fpsText:el.textContent, fpsOffsetParent:!!el.offsetParent,
            statText:document.getElementById('cstat').innerText.replace(/\\s+/g,' ').trim() };
        })())`));
        // 隐藏态点 #cFps：记录是否抛错 / 是否触发 window.onerror
        const clickRes = JSON.parse(await chr.evaluate(`JSON.stringify((()=>{
          let err=''; const onerr=(e)=>{ err = String(e && e.message || e); };
          window.addEventListener('error', onerr);
          let ret='ok'; try{ document.getElementById('cFps').click(); }catch(e){ ret='throw:'+e.message; }
          window.removeEventListener('error', onerr);
          return { clickRet:ret, windowError:err };
        })())`));
        await shot(chr, 'tail2_chrome_nofps_hidden.png');
        chrome = { dom: dom1, click: clickRes };
        chr.cli.close();
      } catch (e) { chrome = { error: String(e && e.message || e) }; }
      await sleep(1400);
      const after = JSON.parse(await det.evaluate(`JSON.stringify({tbSub:document.getElementById('tbSub').textContent})`));
      out.branchReal = { startDetach, noStatus, chrome, afterStatusArrived: after };
      console.log('BRANCH', JSON.stringify(out.branchReal));
      det.cli.close();
      // 清理：合回主窗
      await main.evaluate(`(async()=>'noop')()`);
    } else {
      out.branchReal = { startDetach, error: 'detached not found' };
    }
  } catch (e) { out.branchReal = { error: String(e && e.stack || e) }; }

  fs.writeFileSync(path.join(OUT, 'tail2_rounds.json'), JSON.stringify(out, null, 2), 'utf8');
  console.log('SUMMARY', JSON.stringify({ roundsCount: out.roundsCount, dashHits: out.dashHits, firstSubs: out.rounds.map(r=>r.first.tbSub), settledSubs: out.rounds.map(r=>r.settled.tbSub), aborted: out.aborted || null, branchReal: out.branchReal }));
  main.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
