'use strict';
const fs=require('fs');
const outFile=process.argv[2]||'C:/sml_supp/D/sampler.jsonl';
const stopFile=process.argv[3]||'C:/sml_supp/D/stop.flag';
const port=9333;
function connect(url){return new Promise((resolve,reject)=>{const ws=new WebSocket(url);let id=0;const pend=new Map();ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data);if(m.id&&pend.has(m.id)){const {res,rej}=pend.get(m.id);pend.delete(m.id);m.error?rej(new Error(m.error.message)):res(m.result);}});ws.addEventListener('open',()=>{const call=(method,params)=>new Promise((res,rej)=>{const mid=++id;pend.set(mid,{res,rej});ws.send(JSON.stringify({id:mid,method,params}));});resolve({ws,call});},{once:true});ws.addEventListener('error',e=>reject(new Error(String(e&&e.message))),{once:true});});}
async function evalC(c,expr){const r=await Promise.race([c.call('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true}),new Promise((_,rej)=>setTimeout(()=>rej(new Error('eval timeout')),800))]);if(r.exceptionDetails)return null;return r.result.value;}
(async()=>{
  fs.mkdirSync('C:/sml_supp/D/shots',{recursive:true});
  const list=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const mt=list.find(x=>x.type==='page'&&/index\.html(\?|$)/.test(x.url||'')&&!/menu=1/.test(x.url||''));
  const ct=list.find(x=>x.type==='page'&&/chrome\.html/.test(x.url||''));
  if(!mt||!ct){console.error('missing target');process.exit(2);}
  const m=await connect(mt.webSocketDebuggerUrl); await m.call('Runtime.enable',{});
  const c=await connect(ct.webSocketDebuggerUrl); await c.call('Runtime.enable',{});
  const MEXPR=`(()=>{const t=curTab();const ss=t?sessOf(t.id):null;const st=ss&&ss.status;const te=document.querySelector('#toast');return JSON.stringify({tabs:(S.tabs||[]).map(x=>x.id),active:S.active,remote:S.remote,sessions:VIDEO.sessions?[...VIDEO.sessions.keys()]:[],mounting:[...(VIDEO.mounting||[])],reconnecting:[...(VIDEO.reconnecting||[])],dead:VIDEO.dead?[...VIDEO.dead]:[],status:st?{ready:!!st.ready,connected:!!st.connected,w:st.width,h:st.height,fps:st.fps,dec1s:st.dec1s}:null,rstat:(document.querySelector('.rstat')?document.querySelector('.rstat').innerText.replace(/\\s+/g,' ').trim():null),toast:(te&&te.offsetParent!==null?te.innerText:null),bodyHasReconnect:(document.body.innerText||'').includes('正在重连')})})()`;
  const CEXPR=`(()=>{const cs=(typeof __chromeState==='function')?__chromeState():null;const pe=document.getElementById('cpromptText');const cp=document.getElementById('cprompt');const cst=document.getElementById('cstat');const cps=cp?getComputedStyle(cp):null;const pr=cp?cp.getBoundingClientRect():null;const op=cps?parseFloat(cps.opacity):0;return JSON.stringify({cs:cs,promptText:pe?pe.textContent:'',promptEl:(cp?(cp.innerText||'').replace(/\\s+/g,' ').trim():''),promptClass:cp?cp.className:null,promptOpacity:op,promptVisible:!!(cp&&cps&&cps.display!=='none'&&op>0.05),promptRect:pr?{x:Math.round(pr.x),y:Math.round(pr.y),w:Math.round(pr.width),h:Math.round(pr.height),cx:Math.round(pr.x+pr.width/2),cy:Math.round(pr.y+pr.height/2)}:null,cstat:cst?cst.innerText.replace(/\\s+/g,' ').trim():null,cstatDisp:cst?getComputedStyle(cst).display:null,bodyText:(document.body.innerText||'').replace(/\\s+/g,' ').trim().slice(0,400)})})()`;
  const fd=fs.openSync(outFile,'a'); const t0=Date.now(); let n=0;
  while(!fs.existsSync(stopFile) && Date.now()-t0<420000){
    let mo=null,co=null,me=null,ce=null;
    try{const r=await evalC(m,MEXPR); mo=r?JSON.parse(r):null;}catch(e){me=String(e);}
    try{const r=await evalC(c,CEXPR); co=r?JSON.parse(r):null;}catch(e){ce=String(e);}
    fs.writeSync(fd,JSON.stringify({n:n++,t:Date.now(),iso:new Date().toISOString(),main:mo,chrome:co,me,ce})+'\n');
    await new Promise(r=>setTimeout(r,50));
  }
  fs.closeSync(fd); process.exit(0);
})().catch(e=>{try{fs.appendFileSync(outFile,'ERR '+String(e&&e.stack||e)+'\n');}catch(_){};process.exit(1);});
