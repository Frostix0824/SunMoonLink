/**
 * 卡 B 验收：选 10.126.126.22（C 机）→ 物理屏 → 点开始串流，保持不断开（随后手工截窗口、再用手/脚本断开）。
 * 用法：node cb-start.js <port> <host> <waitSeconds>
 */
'use strict';
const PORT = Number(process.argv[2] || 9222);
const HOST = process.argv[3] || '10.126.126.22';
const WAIT = Number(process.argv[4] || 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main(){
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(p=>p.type==='page') || list[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const pending=new Map();
  ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data);const it=pending.get(m.id);if(it){pending.delete(m.id);m.error?it.reject(new Error(m.error.message)):it.resolve(m.result);}});
  await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',rej,{once:true});});
  const call=(m,p)=>new Promise((res,rej)=>{const i=++id;pending.set(i,{resolve:res,reject:rej});ws.send(JSON.stringify({id:i,method:m,params:p}));});
  const ev=async(x)=>{const r=await call('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value;};

  console.log('hostapi=' + await ev('JSON.stringify(HOSTAPI)'));
  const devId = await ev(`(function(){const d=Object.values(DEVICES).find(x=>x.host===${JSON.stringify(HOST)});return d?d.id:'NO_DEV';})()`);
  console.log('devId=' + devId);
  if(devId==='NO_DEV') throw new Error('device not found');
  await ev(`(function(){const b=document.querySelector('[data-act="closetab"]');if(b)b.click();S.cur=${JSON.stringify(devId)};S.view='host';S.mode='physical';render();return 'ok';})()`);
  await sleep(2500);
  console.log('btn=' + await ev(`(function(){const b=document.querySelector('button.stream');if(!b)return 'NO_BTN';if(b.disabled)return 'DISABLED';b.click();return 'clicked';})()`));
  const t0=Date.now();
  for(let i=0;i<70;i++){
    await sleep(400);
    if(JSON.parse(await ev('JSON.stringify(S.tabs.length)'))){
      console.log('firstTabMs=' + (Date.now()-t0)); break;
    }
  }
  for(let i=0;i<Math.ceil(WAIT/2);i++){
    await sleep(2000);
    console.log('samples=' + await ev(`JSON.stringify({fps:(document.getElementById('rFps')||{}).textContent||'',stat:(document.getElementById('rStat')||{}).textContent||'',remote:S.remote,hostapi:HOSTAPI})`));
  }
  ws.close();
}
main().catch(e=>{console.error(e && e.stack || e);process.exit(1);});
