/** 0.3-40：把格式顺序恢复默认并把两轴完整截一张（设置页内层滚动容器）。 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.argv[2] || 9222);
const OUT = __dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main(){
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(p=>p.type==='page' && /SunMoonLink/.test(p.title)) || list.find(p=>p.type==='page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const pending=new Map();
  ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data);const it=pending.get(m.id);if(it){pending.delete(m.id);m.error?it.reject(new Error(m.error.message)):it.resolve(m.result);}});
  await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',rej,{once:true});});
  const call=(method,params)=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}));});
  const ev=async(expr)=>{const r=await call('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value;};
  await call('Page.enable',{});
  await ev("S.remote=false; S.view='settings'; S.set='video'; render(); 'ok'");
  await sleep(500);

  // 归位：把 H.264 下移两次，回到 AV1 → HEVC → H.264
  for(let i=0;i<3;i++){
    const moved = await ev(`(function(){const rows=[...document.querySelectorAll('.codec')];const idx=rows.findIndex(r=>/H\\.264/.test((r.querySelector('.nmc .line span')||{}).textContent||''));if(idx<0||idx===rows.length-1)return 'done';rows[idx].querySelector('button[data-act="cbot"]').click();return 'clicked';})()`);
    if(moved==='done') break;
    await sleep(320);
  }
  const order = await ev("JSON.stringify(S.codecOrder)");

  // 内层滚动，把「解码方式」放到顶部
  await ev(`(function(){
    const rows=[...document.querySelectorAll('.row')];
    const r=rows.find(x=>(x.querySelector('.t')||{}).textContent.trim()==='解码方式');
    const sc=document.querySelector('.set-page');
    sc.scrollTop = r.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 8;
    return 'scrolled '+sc.scrollTop;
  })()`);
  await sleep(400);

  const r = await call('Page.captureScreenshot',{format:'png'});
  const p = path.join(OUT,'ui-b-dec-two-axes.png');
  fs.writeFileSync(p, Buffer.from(r.data,'base64'));
  console.log(JSON.stringify({order, shot:p}));
  ws.close();
}
main().catch(e=>{console.error(e && e.stack || e);process.exit(1);});
