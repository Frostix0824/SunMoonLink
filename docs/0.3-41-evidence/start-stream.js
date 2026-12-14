const PORT=9222;
(async()=>{
 const list=await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
 const page=list.find(p=>p.type==='page');
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pend=new Map();
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const it=pend.get(m.id);if(it){pend.delete(m.id);m.error?it.reject(new Error(m.error.message)):it.resolve(m.result);}});
 await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 const call=(m,p)=>new Promise((res,rej)=>{const i=++id;pend.set(i,{resolve:res,reject:rej});ws.send(JSON.stringify({id:i,method:m,params:p}));});
 const ev=async x=>{const r=await call('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.result.value;};
 console.log(await ev("(function(){const b=document.querySelector('[data-act=\"closetab\"]');if(b)b.click();const d=Object.values(DEVICES).find(x=>x.host==='10.126.126.22');if(!d)return 'NO_DEV';S.cur=d.id;S.view='host';S.mode='physical';render();return 'ok';})()"));
 await new Promise(r=>setTimeout(r,800));
 console.log(await ev("(function(){const b=document.querySelector('button.stream');if(!b)return 'NO_BTN';b.click();return 'clicked';})()"));
 ws.close();
})().catch(e=>{console.error(e);process.exit(1)});
