'use strict';
/* 卡9 任务B：真断网观察器。每 ~150ms 读主窗会话状态 + chrome 浮层窗真实提示框(#cprompt)，变化时落一行 jsonl 并抓一张 OS 客户区截图。
 * 用法: node poll_cut.js --ms 150000 --out logs/x.jsonl --shots logs/shots_dir [--every 150] */
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const PORT = 9333;
function arg(name, def){ const i = process.argv.indexOf('--'+name); return i>=0 ? process.argv[i+1] : def; }
const MS = Number(arg('ms', 150000));
const OUT = arg('out', null);
const SHOTS = arg('shots', null);
const EVERY = Number(arg('every', 150));
const SNAP_PS = path.join(__dirname, 'snap_now.ps1');
async function pages(){ const r = await fetch(`http://127.0.0.1:${PORT}/json/list`); return r.json(); }
function connect(url){
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev)=>{ const m = JSON.parse(ev.data); if(m.id && pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); if(m.error) reject(new Error(m.error.message)); else resolve(m.result); } });
  const ready = new Promise((res,rej)=>{ ws.addEventListener('open',res,{once:true}); ws.addEventListener('error',(e)=>rej(new Error('ws error')),{once:true}); });
  const call = (method,params)=>new Promise((resolve,reject)=>{ const mid=++id; pending.set(mid,{resolve,reject}); ws.send(JSON.stringify({id:mid,method,params})); });
  return { ready, call, close:()=>ws.close() };
}
async function openByUrl(re){
  const list = await pages();
  const p = list.find(x=>re.test(x.url||''));
  if(!p) throw new Error('page not found '+re);
  const cli = connect(p.webSocketDebuggerUrl); await cli.ready; await cli.call('Runtime.enable',{});
  const evaluate = async (expression)=>{
    const r = await cli.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails){ const d=(r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text; throw new Error('EVAL_ERROR: '+d); }
    return r.result.value;
  };
  return { cli, evaluate };
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const MAIN_SNAP = `(()=>{ const t=curTab(); const s=t?sessOf(t.id):null; const st=(s&&s.status)||{}; const f=st.frames||null;
 let prompt=null; try{ const p=currentPrompt(); prompt=p?{text:p.text,kind:p.kind||'',btn:p.btn||'',btnDisabled:!!p.btnDisabled,fade:!!p.fade}:null; }catch(e){ prompt={err:String(e)}; }
 let rc=null; try{ rc=VIDEO.reconnecting.size? [...VIDEO.reconnecting.entries()].map(([k,v])=>({tab:k,attempt:v.attempt,max:v.max,phase:v.phase})):null; }catch(e){ rc='ERR '+e; }
 let lf=null; try{ lf=VIDEO.linkFail.size? [...VIDEO.linkFail.entries()]:null; }catch(e){ lf='ERR '+e; }
 let lb=null; try{ lb=[...VIDEO.linkBusy]; }catch(e){}
 let dead=null, mounting=null, sessSize=null; try{ dead=[...VIDEO.dead]; mounting=[...VIDEO.mounting]; sessSize=VIDEO.sessions.size; }catch(e){}
 const rs=document.querySelector('.rstat');
 return { at:Date.now(), tab:t?t.id:null, remote:S.remote, view:S.view, tabsCount:(S.tabs||[]).length, label:(t&&(t.label||t.name))||null,
  ready:!!st.ready, width:(st.width!==undefined?st.width:null), height:(st.height!==undefined?st.height:null), fps:(st.fps!==undefined?st.fps:null), connected:(st.connected!==undefined?st.connected:null),
  fShown:(f&&f.shown!==undefined)?f.shown:null, fFps:(f&&f.fps!==undefined)?f.fps:null, fRes:(f&&f.res)||null,
  sessions:sessSize, dead:dead, mounting:mounting, reconnecting:rc, linkFail:lf, linkBusy:lb,
  prompt:prompt, winClass:document.querySelector('.win')?document.querySelector('.win').className:null,
  rstat:rs?rs.innerText.replace(/\\s+/g,' ').trim():null }; })()`;
const CHROME_SNAP = `(()=>{ const p=document.getElementById('cprompt'); const t=document.getElementById('cpromptText'); const b=document.getElementById('cpromptRetry');
 const cs=document.getElementById('cstat');
 return { at:Date.now(), show:p?p.classList.contains('show'):null, cls:p?p.className:null, text:t?t.textContent:null, fade:p?p.classList.contains('fade'):null,
  btnShown:b?getComputedStyle(b).display!=='none':null, btnText:b?b.textContent:null, btnDisabled:b?b.disabled:null,
  cstat:cs?cs.innerText.replace(/\\s+/g,' ').trim():null }; })()`;
function shot(file){
  try { const cp = spawn('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File', SNAP_PS, '-Out', file], { stdio: 'ignore', windowsHide: true }); cp.on('error', ()=>{}); } catch(e){}
}
(async()=>{
  const main = await openByUrl(/app\/index\.html$/);
  let chrome = null; try { chrome = await openByUrl(/app\/chrome\.html/); } catch(e){ console.error('chrome page unavailable: '+e.message); }
  const t0 = Date.now();
  const lines = []; let lastSig = ''; let shotIdx = 0; let lastShotAt = 0; let lastPeriodic = 0;
  while(Date.now() - t0 < MS){
    const el = Date.now() - t0;
    let m=null, c=null, err=null;
    try { m = await main.evaluate(MAIN_SNAP); } catch(e){ err = 'MAIN '+String(e&&e.message||e); }
    if(chrome){ try { c = await chrome.evaluate(CHROME_SNAP); } catch(e){ err = (err?err+' | ':'') + 'CHROME '+String(e&&e.message||e); } }
    const rec = { t: el, abs: Date.now(), main: m, chrome: c, err: err||undefined };
    const sigM = m ? JSON.stringify([m.ready,m.remote,m.sessions,m.dead,m.mounting,m.reconnecting,m.linkFail,m.linkBusy,m.prompt,m.fRes,m.fFps,m.tabsCount,m.label,m.winClass]) : '';
    const sigC = c ? JSON.stringify([c.show,c.cls,c.text,c.fade,c.btnShown,c.btnDisabled,c.cstat]) : '';
    const sig = sigM + '||' + sigC;
    const changed = sig !== lastSig;
    if(changed || el - lastPeriodic >= 2000 || lines.length === 0){
      const rec2 = Object.assign({}, rec);
      if(SHOTS && changed && (Date.now() - lastShotAt > 450) && lines.length > 0){
        const tag = c ? ((c.show?('P_'+(c.text||'empty')):('N_'+(c.cstat||'nostat')))) : 'nochrome';
        const safe = tag.replace(/[\\/:*?"<>|()\s（），,。.]/g,'_').slice(0,42);
        const fn = path.join(SHOTS, `s${String(shotIdx).padStart(3,'0')}_t${el}_${safe}.png`);
        shot(fn); shotIdx++; lastShotAt = Date.now(); rec2.shot = path.basename(fn);
      }
      lines.push(JSON.stringify(rec2));
      if(changed) lastSig = sig;
      if(el - lastPeriodic >= 2000) lastPeriodic = el;
    }
    await sleep(EVERY);
  }
  if(OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n');
  console.log('poll done lines=' + lines.length + ' shots=' + shotIdx + ' elapsed=' + (Date.now()-t0));
  main.cli.close(); if(chrome) chrome.cli.close();
  process.exit(0);
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
