/**
 * 0.3-41 收尾 W1：让 App 自己走一遍「扩展虚拟屏」会话——开会话自动切、停会话自动回。
 * 用法：node w1-session.js <port> <host> <seconds> <prefix> [mode]
 * 与 stream-41.js 的差别：mode 默认 extend（触发 /sml/vdd/prepare），断开时走 disconnect（触发 restore）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.argv[2] || 9222);
const HOST = process.argv[3] || '10.126.126.22';
const SECONDS = Number(process.argv[4] || 15);
const PREFIX = process.argv[5] || 'w1';
const MODE = process.argv[6] || 'extend';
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

  await ev(`(function(){ S.cur=${JSON.stringify(devId)}; S.view='host'; S.mode='${MODE}'; render(); return 'ok';})()`);
  // 等 vddOf 那一次异步查询回来（界面上的「扩展虚拟屏」是否置灰取决于它）
  await sleep(2500);
  const vddUi = JSON.parse(await ev(`(function(){const c=document.querySelector('.mode[data-k="extend"]');return JSON.stringify({cls:c?c.className:'NO',act:c?c.dataset.act:'NO',msg:c?c.dataset.msg:'NO',text:c?c.textContent.replace(/\\s+/g,' ').trim().slice(0,120):'NO'});})()`));
  const t0 = Date.now();
  const btnState = await ev(`(function(){const b=document.querySelector('button.stream');if(!b)return 'NO_BTN';if(b.disabled)return 'DISABLED';b.click();return 'clicked';})()`);

  let firstTab = null;
  for(let i=0;i<60;i++){
    await sleep(400);
    const st = await ev(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,dev:t.dev,mode:t.mode}),),active:S.active,remote:S.remote})`);
    if(JSON.parse(st).tabs.length){ firstTab = Date.now()-t0; break; }
  }
  const samples = [];
  const deadline = Date.now() + SECONDS*1000;
  while(Date.now() < deadline){
    await sleep(1000);
    samples.push(await ev(`JSON.stringify({fps:(document.getElementById('rFps')||{}).textContent||'', stat:(document.getElementById('rStat')||{}).textContent||''})`));
  }
  const shot = await call('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(OUT,`${PREFIX}-shot.png`), Buffer.from(shot.data,'base64'));

  const disc = await ev(`(function(){const b=document.querySelector('[data-act="disconnect"]');if(!b)return 'NO_BTN';b.click();return 'clicked';})()`);
  await sleep(3500);
  const after = await ev(`JSON.stringify({remote:S.remote,tabs:S.tabs.length})`);
  const vddUiAfter = JSON.parse(await ev(`(function(){const c=document.querySelector('.mode[data-k="extend"]');return JSON.stringify({cls:c?c.className:'NO',msg:c?c.dataset.msg:'NO'});})()`));

  const rep = {host:HOST, mode:MODE, devId, vddUiAtStart: vddUi, btnState, firstTabMs:firstTab, samples: samples.slice(-6), disconnect:disc, after:JSON.parse(after), vddUiAfter};
  fs.writeFileSync(path.join(OUT,`${PREFIX}-report.json`), JSON.stringify(rep,null,2),'utf8');
  console.log(JSON.stringify(rep));
  ws.close();
}
main().catch(e=>{console.error(e && e.stack || e);process.exit(1);});
