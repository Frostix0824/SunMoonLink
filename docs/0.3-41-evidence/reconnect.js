const PORT=9222;
(async()=>{
 const list=await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
 const page=list.find(p=>p.type==='page');
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pend=new Map();
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const it=pend.get(m.id);if(it){pend.delete(m.id);m.error?it.reject(new Error(m.error.message)):it.resolve(m.result);}});
 await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 const call=(m,p)=>new Promise((res,rej)=>{const i=++id;pend.set(i,{resolve:res,reject:rej});ws.send(JSON.stringify({id:i,method:m,params:p}));});
 const ev=async x=>{const r=await call('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.result.value;};
 const r = await ev("(function(){const btn=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('重新连接'));if(!btn)return 'NO';btn.click();return 'clicked';})()");
 console.log(r);
 await new Promise(r=>setTimeout(r,14000));
 const shot=await call('Page.captureScreenshot',{format:'png'});
 require('node:fs').writeFileSync('D:/dev/SunMoonLink/docs/0.3-41-evidence/after-reconnect.png', Buffer.from(shot.data,'base64'));
 ws.close();
})().catch(e=>{console.error(e);process.exit(1)});
