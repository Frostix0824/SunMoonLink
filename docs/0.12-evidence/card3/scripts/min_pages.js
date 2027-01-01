'use strict';
/* 0.12 卡3：最小窗口尺寸下 设置页/设备页 是否横向溢出（调用前窗口已被压到该档最小尺寸） */
const fs = require('fs'), path = require('path');
const { openPage, sleep } = require('./c3.js');
const OUT = path.resolve(__dirname, '..');
const tier = Number(process.argv[2] || 100);
const DEV_A = 'dev_1798704562356_1';
(async()=>{
  const pg = await openPage('main');
  const measureExpr = `JSON.stringify((()=>{
    const de=document.documentElement, main=document.getElementById('main');
    const bad=[];
    if(main){
      for(const e of main.querySelectorAll('*')){
        const c=getComputedStyle(e); if(c.display==='none'||c.visibility==='hidden'||c.position==='fixed') continue;
        const b=e.getBoundingClientRect(); if(b.width<=0||b.height<=0) continue;
        if(b.right>innerWidth+0.5 || b.left<-0.5){
          // 仅记录自身真正可见且不是被父级裁剪的元素
          let clipped=false, p=e.parentElement; while(p && p!==main.parentElement){ const pc=getComputedStyle(p); if(pc.overflowX==='hidden'||pc.overflowX==='auto'||pc.overflowX==='scroll'||pc.overflow==='hidden'){ const pb=p.getBoundingClientRect(); if(b.left>=pb.left-0.5 && b.right<=pb.right+0.5){clipped=true;break;} } p=p.parentElement; }
          if(!clipped) bad.push({tag:e.tagName,cls:(e.className&&e.className.toString().slice(0,40)),right:+b.right.toFixed(1),left:+b.left.toFixed(1),w:+b.width.toFixed(1)});
        }
      }
    }
    const scrollers=[];
    for(const e of document.querySelectorAll('*')){
      const c=getComputedStyle(e); if(c.display==='none') continue;
      if(e.scrollWidth>e.clientWidth+1 && (c.overflowX==='auto'||c.overflowX==='scroll')){
        scrollers.push({tag:e.tagName,id:e.id,cls:(e.className&&e.className.toString().slice(0,40)),scrollW:e.scrollWidth,clientW:e.clientWidth});
      }
    }
    return { viewport:{w:innerWidth,h:innerHeight,dpr:devicePixelRatio}, docScrollW:de.scrollWidth, docClientW:de.clientWidth,
      bodyScrollW:document.body.scrollWidth, mainScrollW:main?main.scrollWidth:null, mainClientW:main?main.clientWidth:null,
      mainScrollH:main?main.scrollHeight:null, mainClientH:main?main.clientHeight:null,
      horizScrollers:scrollers, overflowing:[...new Map(bad.map(x=>[x.tag+x.cls+':'+x.right+':'+x.left,x])).values()].slice(0,12) };
  })())`;
  const res = {};
  // 设置页
  await pg.evaluate(`(()=>{ S.view='settings'; if(S.ui) S.ui.set='general'; render(); return 'ok'; })()`);
  await sleep(700);
  res.settings = JSON.parse(await pg.evaluate(measureExpr));
  let s = await pg.cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  fs.writeFileSync(path.join(OUT,'logs',`min${tier}_settings.png`), Buffer.from(s.data,'base64'));
  // 设备页
  await pg.evaluate(`(()=>{ S.view='host'; S.cur='${DEV_A}'; render(); return 'ok'; })()`);
  await sleep(900);
  res.device = JSON.parse(await pg.evaluate(measureExpr));
  s = await pg.cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  fs.writeFileSync(path.join(OUT,'logs',`min${tier}_device.png`), Buffer.from(s.data,'base64'));
  fs.writeFileSync(path.join(OUT,'logs',`min${tier}_overflow.json`), JSON.stringify(res,null,1));
  console.log(JSON.stringify(res));
  pg.cli.close();
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });

