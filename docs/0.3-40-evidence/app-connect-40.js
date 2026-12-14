/** 0.3-40：由 App 自己发起一次连接（TC572，10.126.126.21），把 H.264 提到最前，抓真实请求与协商。 */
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

  // 1) 设置页：把 H.264 提到最前（真实点上移）
  await ev("S.view='settings'; S.set='video'; render(); 'ok'");
  await sleep(600);
  for(let i=0;i<3;i++){
    const moved = await ev(`(function(){const rows=[...document.querySelectorAll('.codec')];const idx=rows.findIndex(r=>/H\\.264/.test((r.querySelector('.nmc .line span')||{}).textContent||''));if(idx<=0)return 'done';rows[idx].querySelector('button[data-act="ctop"]').click();return 'clicked';})()`);
    if(moved==='done') break;
    await sleep(320);
  }
  const order = await ev("JSON.stringify(S.codecOrder)");

  // 2) 选中 TC572 那台设备，点真的「开始串流」
  const devId = await ev(`(function(){const d=Object.values(DEVICES).find(x=>x.host==='10.126.126.21');return d?d.id:'';})()`);
  await ev(`(function(){ S.cur=${JSON.stringify(devId)}; S.view='host'; S.slot=0; render(); return 'ok';})()`);
  await sleep(800);
  const clicked = await ev(`(function(){const b=document.querySelector('button.stream');if(!b)return 'NO_BTN';b.click();return 'clicked';})()`);

  // 3) 等会话建立（最多 25 秒）
  let status = [];
  for(let i=0;i<50;i++){
    await sleep(500);
    const st = await ev(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,dev:t.dev})),active:S.active,remote:S.remote})`);
    status.push(st);
    const o = JSON.parse(st);
    if(o.tabs.length) break;
  }
  await sleep(12000);
  const final = await ev(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,dev:t.dev,online:tabOnline(t.id)})),active:S.active})`);

  const rep = {order, devId, clicked, tabsAfterWait: JSON.parse(final), lastStatus: status.slice(-2)};
  fs.writeFileSync(path.join(OUT,'app-connect.json'), JSON.stringify(rep,null,2),'utf8');
  console.log(JSON.stringify(rep));
  ws.close();
}
main().catch(e=>{console.error(e && e.stack || e);process.exit(1);});
