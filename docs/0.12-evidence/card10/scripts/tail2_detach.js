/** 0.12 卡10 任务A-2（尾巴2 fps 文案）：把当前活动标签 detach 成独立窗，紧贴弹出瞬间高频采样
 *  detached.html 标题副行 #tbSub 与它自己的 chrome.html 状态栏 #cFps（display/文本/offsetParent），
 *  直到有 status（fps>0）到达后再多采 1.2s。用法: node tail2_detach.js <tabId> <outJson> */
'use strict';
const fs = require('fs');
const PORT = Number(process.env.CDP_PORT || 9333);
async function list(){ const r = await fetch(`http://127.0.0.1:${PORT}/json/list`); return r.json(); }
function connect(url){
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message',(ev)=>{ const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(m.error.message)):resolve(m.result); } });
  const ready = new Promise((res,rej)=>{ ws.addEventListener('open',res,{once:true}); ws.addEventListener('error',(e)=>rej(new Error(String(e&&e.message))),{once:true}); });
  const call=(method,params)=>new Promise((resolve,reject)=>{ const mid=++id; pending.set(mid,{resolve,reject}); ws.send(JSON.stringify({id:mid,method,params})); });
  return { ready, call, close:()=>ws.close() };
}
async function evalIn(conn, expr){
  const r = await conn.call('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});
  if(r.exceptionDetails){ const d=(r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text; throw new Error('EVAL: '+d); }
  return r.result.value;
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const DET_SNAP = `(()=>{const q=id=>{const e=document.getElementById(id);return e?e.textContent:null};return JSON.stringify({pn:Math.round(performance.now()),tbName:q('tbName'),tbSub:q('tbSub'),ttl:document.title})})()`;
const CHR_SNAP = `(()=>{const f=document.getElementById('cFps'); if(!f) return JSON.stringify({pn:Math.round(performance.now()),missing:true,url:location.href}); const cell=f.closest('.cf')||f.parentElement; const st=document.getElementById('cstat'); const r=f.getBoundingClientRect(); return JSON.stringify({pn:Math.round(performance.now()),cFps:f.textContent,fText:f.innerText,fDisplay:getComputedStyle(cell).display,fOffset:!!f.offsetParent,fRectW:Math.round(r.width),statShow:st?st.classList.contains('show'):null,statDisplay:st?getComputedStyle(st).display:null,statText:st?st.innerText.replace(/\\s+/g,' ').trim():null,vis:document.visibilityState,iw:innerWidth,cs:(typeof window.__chromeState==='function')?window.__chromeState():null})})()`;
(async()=>{
  const tabId = Number(process.argv[2]||0); const out = process.argv[3];
  const L = await list();
  const mainT = L.find(x=>x.type==='page' && /index\.html$/.test(x.url||''));
  const mconn = connect(mainT.webSocketDebuggerUrl); await mconn.ready; await mconn.call('Runtime.enable',{});
  const before = await evalIn(mconn, `JSON.stringify({tabs:(S.tabs||[]).map(t=>t.id),active:S.active,rstat:document.querySelector('.rstat')?document.querySelector('.rstat').innerText.replace(/\\s+/g,' ').trim():null})`);
  const rec = { tabId, t0: Date.now(), before: JSON.parse(before), detached: [], chrome: [] };
  let detConn=null, chrConn=null, detUrl=null, chrUrl=null, detT0=null, chrT0=null;
  await evalIn(mconn, `window.__detP = detachTab(${tabId}, null); 'started'`);
  const start = Date.now();
  while(Date.now()-start < 4500){
    const now = Date.now();
    if(!detConn){
      const p = (await list()).find(x=>x.type==='page' && /detached\.html/.test(x.url||''));
      if(p){ detUrl=p.url; detConn=connect(p.webSocketDebuggerUrl); try{ await detConn.ready; await detConn.call('Runtime.enable',{}); detT0=Date.now(); }catch(e){ detConn=null; } }
    }
    if(!chrConn){
      const cs = (await list()).filter(x=>x.type==='page' && /chrome\.html/.test(x.url||''));
      for(const c of cs){
        const c1 = connect(c.webSocketDebuggerUrl);
        try{ await c1.ready; await c1.call('Runtime.enable',{}); const v = await evalIn(c1, `(()=>{const s=(typeof window.__chromeState==='function')?window.__chromeState():null; return JSON.stringify({slot:s?s.slotKey:'', on:s?s.on:null, cs:window.__chromeState?1:0, vis:document.visibilityState, iw:innerWidth})})()`); const o=JSON.parse(v); if(o.cs && o.on && o.slot==='tab'+tabId && o.vis==='visible'){ chrConn=c1; chrUrl=c.url; chrT0=Date.now(); break; } else c1.close(); }catch(e){ try{c1.close()}catch(_){} }
      }
    }
    if(detConn){
      try{ const a=JSON.parse(await evalIn(detConn, DET_SNAP)); a.ms=now-rec.t0; rec.detached.push(a); }catch(e){ rec.detErr=String(e); detConn=null; }
    }
    if(chrConn){
      try{ const a=JSON.parse(await evalIn(chrConn, CHR_SNAP)); a.ms=now-rec.t0; rec.chrome.push(a); }catch(e){ rec.chrErr=String(e); chrConn=null; }
    }
    if(detConn && chrConn && rec.chrome.length>60 && rec.chrome.slice(-30).every(x=>x.cFps && x.cFps.trim()!=='' )) break;
    await sleep(12);
  }
  try{ rec.detachResult = await evalIn(mconn, `window.__detP`); }catch(_){}
  try{ const after = await evalIn(mconn, `JSON.stringify({tabs:(S.tabs||[]).map(t=>t.id),active:S.active,remote:S.remote,sessions:[...VIDEO.sessions.keys()],rstat:document.querySelector('.rstat')?document.querySelector('.rstat').innerText.replace(/\\s+/g,' ').trim():null,win:document.querySelector('.win').className})`); rec.after=JSON.parse(after); }catch(_){}
  rec.detUrl=detUrl; rec.chrUrl=chrUrl; rec.detLatencyMs = detT0? detT0-rec.t0 : null; rec.chrLatencyMs = chrT0? chrT0-rec.t0 : null;
  try{ detConn&&detConn.close(); }catch(_){}; try{ chrConn&&chrConn.close(); }catch(_){}; try{ mconn.close(); }catch(_){}
  const txt = JSON.stringify(rec, null, 1);
  if(out) fs.writeFileSync(out, txt);
  // 摘要
  const sum = (arr, keys)=>arr.map(x=>keys.map(k=>x[k]).join('|'));
  console.log(JSON.stringify({ tabId, before: rec.before, after: rec.after, detLatencyMs: rec.detLatencyMs, chrLatencyMs: rec.chrLatencyMs, nDet: rec.detached.length, nChr: rec.chrome.length, detachResult: rec.detachResult,
    detFirst3: rec.detached.slice(0,3), chrFirst4: rec.chrome.slice(0,4), chrDashCount: rec.chrome.filter(x=>x.cFps && x.cFps.indexOf('—')>=0).length, chrHiddenCount: rec.chrome.filter(x=>x.fDisplay==='none').length, chrShownCount: rec.chrome.filter(x=>x.fDisplay && x.fDisplay!=='none' && x.cFps && x.cFps.trim()).length, detDashSub: rec.detached.filter(x=>x.tbSub && x.tbSub.indexOf('—')>=0).length, detNoFps: rec.detached.filter(x=>x.tbSub && x.tbSub.indexOf('fps')<0).length, detWithFps: rec.detached.filter(x=>x.tbSub && x.tbSub.indexOf('fps')>=0).length }, null, 1));
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
