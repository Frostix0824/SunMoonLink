'use strict';
/* 0.12 卡5 出包冒烟（打包版 UI 读数）：版本号 / 客户区 / 界面高度 125（标题栏40+标签栏40+工具条45）
   用法：node smoke_card5.js <CDP端口> <输出目录>
   只读产品；.rtop 在不串流时父级 #remote 是隐藏的，测量期间临时改它 style.display=block、量完立刻原样恢复，
   不改任何产品代码与持久状态。 */
const fs = require('fs'), path = require('path');
const PORT = Number(process.argv[2] || 9333);
const OUT = path.resolve(process.argv[3] || path.join(__dirname, '..', 'logs'));
async function pages(){ const r = await fetch(`http://127.0.0.1:${PORT}/json/list`); return r.json(); }
function connect(url){
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev)=>{ const m = JSON.parse(ev.data); if(m.id && pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); if(m.error) reject(new Error(m.error.message)); else resolve(m.result); } });
  const ready = new Promise((res,rej)=>{ ws.addEventListener('open',res,{once:true}); ws.addEventListener('error',(e)=>rej(new Error(String(e&&e.message))),{once:true}); });
  const call = (method,params)=>new Promise((resolve,reject)=>{ const mid=++id; pending.set(mid,{resolve,reject}); ws.send(JSON.stringify({id:mid,method,params})); });
  return { ready, call, close:()=>ws.close() };
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async()=>{
  const list = await pages();
  const p = list.find(x=>x.type==='page' && /index\.html$/.test(x.url||''));
  if(!p) throw new Error('main page not found; pages='+JSON.stringify(list.map(x=>x.url)));
  const cli = connect(p.webSocketDebuggerUrl); await cli.ready; await cli.call('Runtime.enable',{});
  const evaluate = async (expression)=>{
    const r = await cli.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(r.exceptionDetails){ const d=(r.exceptionDetails.exception&&r.exceptionDetails.exception.description)||r.exceptionDetails.text; throw new Error('EVAL_ERROR: '+d); }
    return r.result.value;
  };
  const res = { url: p.url, at: new Date().toISOString() };

  // 1) 视口 / 客户区（CSS 像素 = DIP）
  res.viewport = JSON.parse(await evaluate(`JSON.stringify({innerW:innerWidth, innerH:innerHeight, dpr:devicePixelRatio, outerW:outerWidth, outerH:outerHeight, screenW:screen.width, screenH:screen.height, availW:screen.availWidth, availH:screen.availHeight})`));

  // 2) 界面高度：.tbar / .tabs 直接量；.rtop 临时显形量完恢复
  res.chrome = JSON.parse(await evaluate(`JSON.stringify((()=>{
    const r = el => { const b = el.getBoundingClientRect(); return { top:+b.top.toFixed(2), h:+b.height.toFixed(2), w:+b.width.toFixed(2), computedH:getComputedStyle(el).height, display:getComputedStyle(el).display }; };
    const tbar = document.querySelector('.tbar'), tabs = document.querySelector('.tabs'), rtop = document.querySelector('.rtop'), remote = document.getElementById('remote');
    const out = { tbar:r(tbar), tabs:r(tabs) };
    const prev = remote.style.display;
    remote.style.display = 'block';
    out.rtop = r(rtop);
    remote.style.display = prev;
    out.remoteRestoredDisplay = remote.style.display;
    out.sum_h = +(out.tbar.h + out.tabs.h + out.rtop.h).toFixed(2);
    return out;
  })())`));

  // 3) 渲染层拿到的版本号（preload 给界面的 hw.version → APP_VERSION）
  res.rendererVersion = JSON.parse(await evaluate(`JSON.stringify({APP_VERSION: (typeof APP_VERSION!=='undefined'?APP_VERSION:null), hwVersion: (window.hw && hw.version)||null})`));

  // 4) 截图：设备页（默认）
  let s = await cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  fs.writeFileSync(path.join(OUT,'smoke5_device.png'), Buffer.from(s.data,'base64'));

  // 5) 切到 设置 → 关于，读“当前版本”这一行文字并截图
  await evaluate(`(()=>{ S.view='settings'; S.set='about'; render(); return 'ok'; })()`);
  await sleep(700);
  res.about = JSON.parse(await evaluate(`JSON.stringify((()=>{
    const main = document.getElementById('main');
    const rows = [...main.querySelectorAll('.row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim()).filter(Boolean);
    const hit = rows.find(t=>t.includes('当前版本'))||null;
    const ival = [...main.querySelectorAll('.row .ival')].map(e=>e.textContent.trim());
    return { rows: rows.slice(0,12), currentVersionRow: hit, ivals: ival };
  })())`));
  s = await cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  fs.writeFileSync(path.join(OUT,'smoke5_about_version.png'), Buffer.from(s.data,'base64'));

  // 6) 回到设备页
  await evaluate(`(()=>{ S.view='host'; render(); return 'ok'; })()`);
  await sleep(400);

  fs.writeFileSync(path.join(OUT,'smoke5_cdp.json'), JSON.stringify(res,null,2));
  console.log(JSON.stringify(res,null,2));
  cli.close();
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
