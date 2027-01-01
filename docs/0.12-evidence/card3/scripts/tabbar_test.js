'use strict';
/* 0.12 卡3：标签栏 40 证据（文字不截断 / 关闭按钮 16x16 不被挤 / 信息图标悬停提示贴图标） */
const fs = require('fs'), path = require('path');
const { openPage, sleep } = require('./c3.js');
const OUT = path.resolve(__dirname, '..');
(async()=>{
  const pg = await openPage('main');
  const read = async()=>JSON.parse(await pg.evaluate(`JSON.stringify((()=>{
    const R=e=>{const b=e.getBoundingClientRect();return {x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2),bottom:+b.bottom.toFixed(2),right:+b.right.toFixed(2)}};
    const bar=document.getElementById('tabs'); const info=document.getElementById('tabInfo'); const tip=document.getElementById('tabInfoTip');
    return { viewport:{w:innerWidth,h:innerHeight,dpr:devicePixelRatio}, bar:R(bar), barCssHeight:getComputedStyle(bar).height,
      tabs:[...bar.querySelectorAll('.tab')].map(t=>{const nm=t.querySelector('.nm'); const x=t.querySelector('.x'); return {
        text:t.innerText.replace(/\\n/g,'|'), rect:R(t), nm:nm?{text:nm.textContent, rect:R(nm), scrollW:nm.scrollWidth, clientW:nm.clientWidth, truncated:nm.scrollWidth>nm.clientWidth}:null,
        x:x?R(x):null, xInsideTab: x? (R(x).y>=R(t).y && R(x).bottom<=R(t).bottom && R(x).right<=R(t).right):null }; }),
      info: info?R(info):null, tip: tip && tip.classList.contains('show') ? {rect:R(tip), text:tip.textContent, insideBar:(R(tip).y>=R(bar).y && R(tip).bottom<=R(bar).bottom)} : null,
      tipTextRaw: tip?tip.textContent:null };
  })())`));
  const before = await read();
  const shot = async(clip,name)=>{
    const r = await pg.cli.call('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:false});
    fs.writeFileSync(path.join(OUT,'screens',name), Buffer.from(r.data,'base64'));
  };
  await shot({x:0,y:38,width:1200,height:44,scale:1}, 'tabbar_01_text_fit.png');
  await shot({x:90,y:40,width:124,height:40,scale:3}, 'tabbar_02_close_btn_zoom3x.png');
  if(!before.info) throw new Error('no tabInfo icon (need >=2 sessions)');
  const cx = before.info.x + before.info.w/2, cy = before.info.y + before.info.h/2;
  await pg.cli.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:cx,y:cy});
  await sleep(500);
  const after = await read();
  await shot({x:0,y:38,width:1200,height:44,scale:1}, 'tabbar_03_info_tip.png');
  fs.writeFileSync(path.join(OUT,'logs','tabbar_readings.json'), JSON.stringify({before, afterHover:after}, null, 1));
  console.log(JSON.stringify({beforeTabs:before.tabs, bar:before.bar, info:before.info, tip:after.tip}, null, 1));
  pg.cli.close();
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
