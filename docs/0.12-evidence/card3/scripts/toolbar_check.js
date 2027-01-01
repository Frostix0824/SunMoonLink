'use strict';
/* 0.12 卡3：串流页顶部工具条（45，1.5dppx=44.5）内控件是否被裁切/溢出/出现双滚动条 */
const fs = require('fs'), path = require('path');
const { openPage, sleep } = require('./c3.js');
const OUT = path.resolve(__dirname, '..');
(async()=>{
  const pg = await openPage('main');
  if(!(await pg.evaluate('S.remote'))){ throw new Error('not streaming; start stream first'); }
  const rows = [];
  for(const t of [100,125,150,175]){
    await pg.evaluate(`(()=>{S.opts.scale=${t};appliedScale=0;applyScale(true);return 'ok'})()`);
    await sleep(2200);
    const m = JSON.parse(await pg.evaluate(`JSON.stringify((()=>{
      const rt=document.querySelector('#remote .rtop'); const rb=rt.getBoundingClientRect(); const rc=getComputedStyle(rt);
      const kids=[...rt.querySelectorAll('button,.rf,.rstat,.rstat b,.rstat span,.rchip,.rsel,.rbtn,select')].filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0;});
      const clipped=kids.filter(e=>{const b=e.getBoundingClientRect();return b.top<rb.top-0.51||b.bottom>rb.bottom+0.51;}).map(e=>({tag:e.tagName,cls:e.className.toString().slice(0,30),top:+e.getBoundingClientRect().top.toFixed(1),bottom:+e.getBoundingClientRect().bottom.toFixed(1)}));
      const overflow=kids.filter(e=>{const b=e.getBoundingClientRect();return b.left<rb.left-0.51||b.right>rb.right+0.51;}).map(e=>({tag:e.tagName,cls:e.className.toString().slice(0,30),left:+e.getBoundingClientRect().left.toFixed(1),right:+e.getBoundingClientRect().right.toFixed(1)}));
      const vis=[...rt.children].filter(e=>getComputedStyle(e).display!=='none').map(e=>({cls:e.className.toString().slice(0,24),rect:(()=>{const b=e.getBoundingClientRect();return [Math.round(b.left),Math.round(b.top),Math.round(b.width),Math.round(b.height)];})()}));
      return {tier:${t},dpr:devicePixelRatio,rtop:{y:+rb.y.toFixed(2),h:+rb.height.toFixed(2),bottom:+rb.bottom.toFixed(2)},cssH:rc.height,borderBottom:rc.borderBottomWidth,overflowX:rc.overflowX,overflowY:rc.overflowY,scrollH:rt.scrollHeight,clientH:rt.clientHeight,scrollW:rt.scrollWidth,clientW:rt.clientWidth,childCount:kids.length,clipped,overflow,children:vis,docScrollW:document.documentElement.scrollWidth,docClientW:document.documentElement.clientWidth};
    })())`));
    rows.push(m);
    console.log(JSON.stringify(m));
  }
  fs.writeFileSync(path.join(OUT,'logs','toolbar_readings.json'), JSON.stringify(rows,null,1));
  pg.cli.close();
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
