/** 0.12 卡10 任务C/D4：会话中改画质一项（res/fps/bps），高频采样主窗 chrome 中央提示 + 会话状态。
 *  用法: node taskC_change.js <tabId> <res|fps|bps> <value> <maxMs> <outJson> [menuValOut]
 */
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
async function ev(conn, expr){
  const r = await conn.call('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true,userGesture:true});
  if(r.exceptionDetails){ throw new Error('EVAL: '+((r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text)); }
  return r.result.value;
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async()=>{
  const tabId=Number(process.argv[2]); const qkey=process.argv[3]; const val=process.argv[4]; const maxMs=Number(process.argv[5]||25000); const out=process.argv[6];
  const L=await list();
  const mainT=L.find(x=>x.type==='page' && /index\.html$/.test(x.url||''));
  const menuT=L.find(x=>x.type==='page' && /index\.html\?menu=1/.test(x.url||''));
  if(!mainT||!menuT) throw new Error('main/menu target missing main='+!!mainT+' menu='+!!menuT);
  const mc=connect(mainT.webSocketDebuggerUrl); await mc.ready; await mc.call('Runtime.enable',{});
  const qc=connect(menuT.webSocketDebuggerUrl); await qc.ready; await qc.call('Runtime.enable',{});
  // 找主窗自己的 chrome 页（iw>=1000）
  let cc=null;
  for(const c of L.filter(x=>x.type==='page' && /chrome\.html/.test(x.url||''))){
    const c1=connect(c.webSocketDebuggerUrl);
    try{ await c1.ready; await c1.call('Runtime.enable',{}); const v=JSON.parse(await ev(c1,`JSON.stringify({iw:innerWidth,slot:(window.__chromeState&&__chromeState().slotKey)||''})`)); if(v.iw>=1000 && (v.slot==='tab'+tabId)){ cc=c1; break; } c1.close(); }catch(e){ try{c1.close()}catch(_){} }
  }
  const P = await ev(mc, `(()=>{ window.__c0=VIDEO.sessions.get(${tabId}); return JSON.stringify({ok:!!window.__c0}); })()`);
  const MAIN_SNAP = `(()=>{const s=VIDEO.sessions.get(${tabId}); const qa=VIDEO.qualityApplying.get(${tabId}); return JSON.stringify({t:Date.now(), has:!!s, sameObj:!!s&&s===window.__c0, mounted:!!(s&&s.mounted), ready:!!(s&&s.status&&s.status.ready), connected:!!(s&&s.status&&s.status.connected), w:s&&s.status?s.status.width:null, h:s&&s.status?s.status.height:null, fps:s&&s.status?s.status.fps:null, fmt:s&&s.status?s.status.format:null, budget:s&&s.status?s.status.budgetKbps:null, dec1s:s&&s.status?s.status.dec1s:null, qa: qa?{msg:qa.msg,type:qa.type,newText:qa.newText}:null, mounting:[...VIDEO.mounting], reconnecting:[...(VIDEO.reconnecting||[])], tabs:(S.tabs||[]).map(t=>t.id), active:S.active, remote:S.remote, win1s:s&&s.status?s.status.win1s:null, full:!!S.full, toast:(document.querySelector('#toast')?document.querySelector('#toast').innerText:(document.querySelector('.toast')?document.querySelector('.toast').innerText:null))})})()`;
  const CHR_SNAP = `(()=>{const cs=(typeof window.__chromeState==='function')?window.__chromeState():null; const f=document.getElementById('cFps'); const cell=f?f.closest('.cf'):null; const st=document.getElementById('cstat'); const cpEl=document.getElementById('cprompt'); return JSON.stringify({t:Date.now(), on: cs?cs.on:null, pshow: !!(cpEl&&cpEl.classList.contains('show')), ptext: document.getElementById('cpromptText')?document.getElementById('cpromptText').textContent:'', prompt: cs?cs.prompt:null, promptDisp: cs?cs.promptRect.disp:null, cstat: st?st.innerText.replace(/\\s+/g,' ').trim():null, cFps: f?f.textContent:null, fpsDisp: cell?getComputedStyle(cell).display:null, statDisp: st?getComputedStyle(st).display:null})})()`;
  const rec={tabId,qkey,val,t0:0,main:[],chrome:[],menuSelectBefore:null,menuAfter:null,changeVal:null};
  const chSnap=async()=>{ if(!cc) return null; try{ return JSON.parse(await ev(cc,CHR_SNAP)); }catch(e){ return {err:String(e)}; } };
  for(let i=0;i<8;i++){ rec.main.push(JSON.parse(await ev(mc,MAIN_SNAP))); const c=await chSnap(); if(c) rec.chrome.push(c); await sleep(40); }
  rec.menuSelectBefore = JSON.parse(await ev(qc, `(()=>{const s=document.querySelector('select[data-qpref="${qkey}"]'); return JSON.stringify(s?{value:s.value, count:s.options.length}:null)})()`));
  const trig = JSON.parse(await ev(qc, `(()=>{const s=document.querySelector('select[data-qpref="${qkey}"]'); if(!s) return JSON.stringify({err:'no select'}); s.value=${JSON.stringify(val)}; const ok=s.value===${JSON.stringify(val)}; const t0=Date.now(); s.dispatchEvent(new Event('change',{bubbles:true})); return JSON.stringify({t0, ok, now:s.value}); })()`));
  rec.t0 = trig.t0; rec.trig = trig; const t0=trig.t0;
  const start=Date.now();
  const mkV = x => !!(x && x.on && x.pshow && x.ptext);
  let readySeen=null;
  while(Date.now()-t0 < maxMs){
    const a=JSON.parse(await ev(mc,MAIN_SNAP)); a.ms=a.t-t0; rec.main.push(a);
    const c=await chSnap(); if(c){ c.ms=c.t-t0; c.pvis=mkV(c); rec.chrome.push(c); }
    // 结束条件：已见过 ready，且随后 chrome 提示框真正不再可见（on&&show&&text 为假）连续 >=1200ms
    if(a.ms>800 && a.ready && !a.qa && a.mounting.length===0 && a.reconnecting.length===0){
      if(readySeen===null) readySeen=a.ms;
      const rc=rec.chrome.slice(-8);
      const cP=rc.length>=8 && rc.every(x=>!x.pvis);
      if(cP && a.ms - readySeen > 1200) break;
    }
    await sleep(35);
  }
  try{ rec.menuAfter = JSON.parse(await ev(qc, `(()=>{const s=document.querySelector('select[data-qpref="${qkey}"]'); return JSON.stringify(s?{value:s.value}:null)})()`)); }catch(_){}
  try{ const fin=JSON.parse(await ev(mc, MAIN_SNAP)); fin.ms=fin.t-t0; rec.final=fin; }catch(_){}
  try{ mc.close(); }catch(_){}; try{ qc.close(); }catch(_){}; try{ cc&&cc.close(); }catch(_){}
  // 摘要
  const M=rec.main, C=rec.chrome;
  const promptOn=C.filter(x=>x.pvis);
  const firstPrompt=promptOn[0]; const lastPrompt=promptOn[promptOn.length-1];
  const texts=[...new Set(promptOn.map(x=>x.ptext))];
  const firstNotReady=M.find(x=>!x.ready); const firstReadyAgain=M.find(x=>x.ms>(firstNotReady?firstNotReady.ms:0) && x.ready);
  const firstWinFrame=M.find(x=>x.ms>(firstNotReady?firstNotReady.ms:0) && (Number(x.win1s)>0 || Number(x.dec1s)>0));
  const promptClearSm=C.find(x=>firstReadyAgain && x.ms>=firstReadyAgain.ms && !x.pvis);
  const sum={ tabId,qkey,val,t0, trigOk:trig.ok, menuSelectBefore:rec.menuSelectBefore, menuAfter:rec.menuAfter,
    nMain:M.length,nChr:C.length, firstNotReadyMs:firstNotReady?firstNotReady.ms:null, firstReadyAgainMs:firstReadyAgain?firstReadyAgain.ms:null,
    firstWinStatMs:firstWinFrame?firstWinFrame.ms:null,
    promptSeen:promptOn.length>0, promptTexts:texts, firstPromptMs:firstPrompt?firstPrompt.ms:-1, firstPromptText:firstPrompt?firstPrompt.ptext:null,
    lastPromptMs:lastPrompt?lastPrompt.ms:null, promptClearMs:promptClearSm?promptClearSm.ms:null,
    qaMs:(M.find(x=>x.qa)?M.find(x=>x.qa).ms:-1), maxNotReadyStreakMs:(()=>{let s=-1,e=-1; for(const x of M){ if(!x.ready){ if(s<0)s=x.ms; e=x.ms; } } return s<0?0:e-s;})(),
    finalW:rec.final&&rec.final.w, finalH:rec.final&&rec.final.h, finalFps:rec.final&&rec.final.fps, finalBudget:rec.final&&rec.final.budget, finalReady:rec.final&&rec.final.ready, finalDec1s:rec.final&&rec.final.dec1s, finalWin1s:rec.final&&rec.final.win1s,
    full:M.some(x=>x.full),
    mainSeq:(()=>{const out=[];let prev=null;for(const x of M){const k=[x.ready,x.connected,x.qa?x.qa.msg:null,x.w+'x'+x.h,x.fps,x.budget,'win1s='+x.win1s,'dec1s='+x.dec1s].join('|'); if(k!==prev){ out.push({ms:x.ms,k}); prev=k; }} return out;})(),
    chrPromptSeq:(()=>{const out=[];let prev=null;for(const x of C){const k=(x.pvis?'[可见]':'[隐藏]')+(x.ptext||'')+'|on='+x.on+'|show='+x.pshow+'|'+x.cstat+'|'+x.cFps; if(k!==prev){ out.push({ms:x.ms,k}); prev=k; }} return out;})()
  };
  if(out){ fs.writeFileSync(out, JSON.stringify(rec)); fs.writeFileSync(out.replace(/\.json$/,'.summary.json'), JSON.stringify(sum,null,1)); }
  console.log(JSON.stringify(sum,null,1));
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });

