/** 0.12 卡2 取证：CDP 连接主窗、eval、截屏（只操作 UI / 读状态，不改产品代码） */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
async function pages(){ const r = await fetch(`http://127.0.0.1:${PORT}/json/list`); return r.json(); }
function connect(url){
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev)=>{ const m = JSON.parse(ev.data); if(m.id && pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); if(m.error) reject(new Error(m.error.message)); else resolve(m.result); } });
  const ready = new Promise((res,rej)=>{ ws.addEventListener('open',res,{once:true}); ws.addEventListener('error',(e)=>rej(new Error(String(e&&e.message))),{once:true}); });
  const call = (method,params)=>new Promise((resolve,reject)=>{ const mid=++id; pending.set(mid,{resolve,reject}); ws.send(JSON.stringify({id:mid,method,params})); });
  return { ready, call, close:()=>ws.close() };
}
async function openPage(kind){
  const list = await pages();
  const p = kind==='menu' ? list.find(x=>/index\.html\?menu=1/.test(x.url||''))
    : kind==='detached' ? list.find(x=>x.type==='page' && /detached\.html/.test(x.url||''))
    : kind==='chrome' ? list.find(x=>x.type==='page' && /chrome\.html/.test(x.url||''))
    : list.find(x=>x.type==='page' && /index\.html$/.test(x.url||''));
  if(!p) throw new Error('page not found: '+kind);
  const cli = connect(p.webSocketDebuggerUrl); await cli.ready; await cli.call('Runtime.enable',{});
  const evaluate = async (expression)=>{
    const r = await cli.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(r.exceptionDetails){ const d=(r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text; throw new Error('EVAL_ERROR: '+d); }
    return r.result.value;
  };
  return { cli, evaluate, url:p.url };
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
module.exports = { openPage, sleep, pages };
if(require.main===module){
  (async()=>{
    const cmd=process.argv[2];
    const pg=await openPage(process.argv[3]||'main');
    if(cmd==='eval'){ const v=await pg.evaluate(process.argv[4]); console.log(typeof v==='string'?v:JSON.stringify(v)); }
    else if(cmd==='evalfile'){ const fs=require('fs'); const v=await pg.evaluate(fs.readFileSync(process.argv[4],'utf8')); console.log(typeof v==='string'?v:JSON.stringify(v)); }
    else if(cmd==='shot'){ const r=await pg.cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}); require('fs').writeFileSync(process.argv[4],Buffer.from(r.data,'base64')); console.log('saved '+process.argv[4]); }
    pg.cli.close();
  })().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
}

