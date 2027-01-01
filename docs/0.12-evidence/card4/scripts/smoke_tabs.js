/** 0.12-4 卡4 全量冒烟：真点 UI 完成 开标签 → 切标签（占位/真会话来回）→ 关非活动 → 关最后标签，
 *  连跑 3 轮；记录每步读数、smcore 进程数、页面异常（window.onerror / unhandledrejection / alert）。
 *  用法: CDP_PORT=9333 node smoke_tabs.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { openPage, sleep } = require('./cdp.js');
const OUT = path.join(__dirname, '..', 'logs');
const I_DEV = 'dev_1798704437590_1';
const A_DEV = 'dev_1798704562356_1';
function smcoreCount() {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq smcore.exe" /FO CSV /NH', { encoding: 'utf8' });
    return out.split(/\r?\n/).filter(l => /smcore\.exe/i.test(l)).length;
  } catch (_) { return -1; }
}
async function waitFor(fn, ms, step = 150) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (_) {} await sleep(step); } return null; }
(async () => {
  const main = await openPage('main');
  const ev = async (expr) => { const v = await main.evaluate(expr); if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (_) { return v; } };
  // 页面异常采集
  await ev(`(()=>{ if(!window.__smoke){ window.__smoke={errs:[],alerts:0}; window.addEventListener('error', e=>window.__smoke.errs.push('error:'+(e.message||''))); window.addEventListener('unhandledrejection', e=>window.__smoke.errs.push('reject:'+String((e.reason&&e.reason.message)||e.reason))); const oa=window.alert; window.alert=function(m){ window.__smoke.alerts++; try{ oa && oa.call(window,m); }catch(_){} }; } return 'ok'; })()`);
  const out = { at: new Date().toISOString(), rounds: [] };
  for (let r = 1; r <= 3; r++) {
    const rec = { round: r };
    // 开标签（真点「开始串流」）
    const opened = await ev(`(async()=>{
      for(const t of [...S.tabs]) await closeTabById(t.id);
      VDD_CACHE.delete('${A_DEV}');
      openDevice('${A_DEV}');
      S.streamPrefs['${A_DEV}']={resMode:'inherit',res:null,fpsMode:'inherit',fps:null,bpsMode:'inherit',bps:null,bpsCustom:null};
      render(); await new Promise(x=>setTimeout(x,1800));
      const b=document.querySelector('#main [data-act="stream"]'); if(!b) return JSON.stringify({error:'no_stream_btn'});
      b.click();
      for(let i=0;i<160;i++){ if(S.remote && S.tabs.length===1 && VIDEO.sessions.size===1) break; await new Promise(x=>setTimeout(x,150)); }
      const t=curTab(); const s=t?sessOf(t.id):null;
      for(let i=0;i<40;i++){ if(s && s.status && s.status.ready) break; await new Promise(x=>setTimeout(x,200)); }
      return JSON.stringify({tabs:S.tabs.map(x=>x.id), active:S.active, remote:!!S.remote, sessions:VIDEO.sessions.size, ready:!!(s&&s.status&&s.status.ready), mountFail:[...VIDEO.linkFail.entries()]});
    })()`);
    rec.opened = opened;
    if (!opened.ready) { rec.abort = 'not_ready'; out.rounds.push(rec); break; }
    const L = opened.active;
    rec.pidsAfterOpen = smcoreCount();
    // 加一个离线设备 I 的占位标签（标 dead 不触发 mount），然后真点标签来回切
    const sw = await ev(`(async()=>{
      const id=S.nextTabId++; S.tabs.push({id, dev:'${I_DEV}', screen:null, mode:'physical', onlyView:false}); VIDEO.dead.add(id);
      render(); await new Promise(x=>setTimeout(x,300));
      const dEl=document.querySelector('#tabs .tab[data-act="tab"][data-id="'+id+'"]'); if(!dEl) return JSON.stringify({error:'no_dummy_tab'});
      dEl.click(); await new Promise(x=>setTimeout(x,500));
      const st1={active:S.active, remote:!!S.remote, tabs:S.tabs.length};
      const lEl=document.querySelector('#tabs .tab[data-act="tab"][data-id="${L}"]'); if(!lEl) return JSON.stringify({error:'no_live_tab', st1});
      lEl.click(); await new Promise(x=>setTimeout(x,800));
      const s=sessOf(${L});
      const st2={active:S.active, remote:!!S.remote, tabs:S.tabs.length, hidden:!!(s&&s.hidden), ready:!!(s&&s.status&&s.status.ready)};
      return JSON.stringify({dummy:id, toDummy:st1, backLive:st2});
    })()`);
    rec.switch = sw;
    // 点占位标签的关闭按钮（非活动标签；此时活动为 live L）
    const closeDummy = await ev(`(async()=>{
      const el=document.querySelector('#tabs .tab[data-id="'+${sw.dummy}+'"] .x'); if(!el) return JSON.stringify({error:'no_close_btn'});
      el.click();
      for(let i=0;i<100;i++){ if(!S.tabs.some(t=>t.id===${sw.dummy})) break; await new Promise(x=>setTimeout(x,100)); }
      await new Promise(x=>setTimeout(x,400));
      const s=sessOf(${L});
      return JSON.stringify({tabs:S.tabs.map(x=>x.id), active:S.active, remote:!!S.remote, sessions:VIDEO.sessions.size, liveStillReady:!!(s&&s.status&&s.status.ready)});
    })()`);
    rec.closeNonActive = closeDummy;
    // 点活动标签的关闭按钮（最后一个）→ 必须回设备页、无会话无进程
    const closeLive = await ev(`(async()=>{
      const el=document.querySelector('#tabs .tab[data-id="${L}"] .x'); if(!el) return JSON.stringify({error:'no_close_btn_live'});
      el.click();
      for(let i=0;i<150;i++){ if(S.tabs.length===0 && VIDEO.sessions.size===0 && !S.remote) break; await new Promise(x=>setTimeout(x,100)); }
      await new Promise(x=>setTimeout(x,700));
      return JSON.stringify({tabs:S.tabs.length, active:S.active, remote:!!S.remote, view:S.view, sessions:VIDEO.sessions.size, reconnecting:VIDEO.reconnecting.size, raf:!!VIDEO.raf});
    })()`);
    rec.closeActive = closeLive;
    await sleep(600);
    rec.smcoreAfterClose = smcoreCount();
    out.rounds.push(rec);
    console.log(JSON.stringify(rec));
  }
  out.pageErrors = await ev(`JSON.stringify({errs:(window.__smoke&&window.__smoke.errs)||[], alerts:(window.__smoke&&window.__smoke.alerts)||0, modalDialogs:document.querySelectorAll('dialog[open],.modal.show,.dlg.show').length})`);
  fs.writeFileSync(path.join(OUT, 'smoke_tabs.json'), JSON.stringify(out, null, 2), 'utf8');
  console.log('PAGE', JSON.stringify(out.pageErrors));
  main.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
