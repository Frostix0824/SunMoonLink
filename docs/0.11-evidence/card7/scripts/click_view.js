// 0.11-E 卡6 验收6/8 用：真实点击左侧导航（设备 host / 设置 settings）并读出各会话 hidden 状态。
// 用法： node click_view.js host|settings
'use strict';
const { openPage } = require('./ev.js');
(async () => {
  const view = String(process.argv[2] || 'settings');
  const pg = await openPage('main');
  const js = `(async()=>{
    const el=document.querySelector('.rail-item[data-view="${view}"]');
    if(el) el.click();
    await new Promise(r=>setTimeout(r,900));
    return JSON.stringify({view:S.view,remote:!!S.remote,hidden:[...VIDEO.sessions.values()].map(s=>({k:s.key,h:!!s.hidden,why:s.hiddenWhy||''})),states:(await window.sunmoon.audio.deviceStates())});
  })()`;
  console.log(await pg.evaluate(js));
  pg.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
