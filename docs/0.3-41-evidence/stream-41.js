/**
 * 0.3-41：由 App 自己发起一次真实跨机串流（A=FROSTIX → C=PC-20260803HECV 10.126.126.22），
 * 记录建立过程、抓一段状态、截图、最后从界面「断开」。
 * 用法：node stream-41.js <port> <host> <seconds> <outPrefix>
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.argv[2] || 9222);
const HOST = process.argv[3] || '10.126.126.22';
const SECONDS = Number(process.argv[4] || 14);
const PREFIX = process.argv[5] || 'stream';
const OUT = __dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main(){
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(p=>p.type==='page' && /SunMoonLink/.test(p.title)) || list.find(p=>p.type==='page');
  if(!page) throw new Error('no page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const pending=new Map();
  ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data);const it=pending.get(m.id);if(it){pending.delete(m.id);m.error?it.reject(new Error(m.error.message)):it.resolve(m.result);}});
  await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',rej,{once:true});});
  const call=(method,params)=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}));});
  const ev=async(expr)=>{const r=await call('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value;};
  await call('Page.enable',{});

  const devId = await ev(`(function(){const d=Object.values(DEVICES).find(x=>x.host===${JSON.stringify(HOST)});return d?d.id:'NO_DEV';})()`);
  if(devId==='NO_DEV') throw new Error('device not found: '+HOST);
  await ev(`(function(){ S.cur=${JSON.stringify(devId)}; S.view='host'; S.mode='physical'; render(); return 'ok';})()`);
  await sleep(900);
  const btnState = await ev(`(function(){const b=document.querySelector('button.stream');if(!b)return 'NO_BTN';if(b.disabled)return 'DISABLED';b.click();return 'clicked';})()`);

  const t0 = Date.now();
  let firstTab = null;
  for(let i=0;i<60;i++){
    await sleep(400);
    const st = await ev(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,dev:t.dev})),active:S.active,remote:S.remote})`);
    if(JSON.parse(st).tabs.length){ firstTab = Date.now()-t0; break; }
  }
  const samples = [];
  const deadline = Date.now() + SECONDS*1000;
  while(Date.now() < deadline){
    await sleep(1000);
    samples.push(await ev(`JSON.stringify({t:Math.round(performance.now()),fps:(document.getElementById('rFps')||{}).textContent||'',stat:(document.getElementById('rStat')||{}).textContent||''})`));
  }
  const shot = await call('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(OUT,`${PREFIX}-shot.png`), Buffer.from(shot.data,'base64'));
  const finalStats = await ev(`JSON.stringify({fps:(document.getElementById('rFps')||{}).textContent||'', batch:(document.getElementById('rBatch')||{}).textContent||''})`);

  const disc = await ev(`(function(){const b=document.querySelector('[data-act="disconnect"]');if(!b)return 'NO_BTN';b.click();return 'clicked';})()`);
  await sleep(2500);
  const after = await ev(`JSON.stringify({remote:S.remote,tabs:S.tabs.length})`);

  const rep = {host:HOST, devId, btnState, firstTabMs:firstTab, samples: samples.slice(-6), finalStats: JSON.parse(finalStats), disconnect: disc, after: JSON.parse(after)};
  fs.writeFileSync(path.join(OUT,`${PREFIX}-report.json`), JSON.stringify(rep,null,2),'utf8');
  console.log(JSON.stringify(rep));
  ws.close();
}
main().catch(e=>{console.error(e && e.stack || e);process.exit(1);});
