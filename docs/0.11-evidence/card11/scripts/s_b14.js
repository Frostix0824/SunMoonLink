'use strict';
// B14：在当前标签连开 20 次菜单再收起，统计 MENUGATE 成对情况与 S.menu 状态
const { openPage } = require('./ev.js');
(async () => {
  const pg = await openPage(process.argv[2] || 'main');
  const r = await pg.evaluate(`(async()=>{
    const sl=ms=>new Promise(r=>setTimeout(r,ms));
    const btn=document.querySelector('.rf[data-m=quality]');
    if(!btn) return JSON.stringify({err:'no .rf[data-m=quality]', view:S.view, remote:!!S.remote});
    const res={opens:0,closes:0,menuAfter:null};
    for(let i=0;i<20;i++){ btn.click(); await sl(300); if(S.menu) res.opens++; closeMenuOverlay(); await sl(300); if(!S.menu) res.closes++; }
    res.menuAfter=S.menu;
    return JSON.stringify(res);
  })()`);
  console.log(r);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
