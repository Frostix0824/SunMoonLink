/** F3 复现（改前）：画质浮层菜单窗 stale 面板（主窗重排后菜单窗还没换新面板）里选 1920×1080，
 *  记录三环节：a 菜单窗选项值 / b 主进程是否收到并应用（S.streamPrefs + 日志）/ c 设备偏好读回。
 *  用法: node f3_repro.js [devId]
 */
'use strict';
const fs = require('fs');
const { openPage, sleep } = require('./f3lib.js');
const DEV = process.argv[2] || 'dev_1798704562356_1';

(async()=>{
  const main = await openPage('main');
  const menu = await openPage('menu');
  const out = { dev: DEV, steps: [] };

  // 0) 把该设备分辨率偏好重置为「沿用设置(inherit)」，等会话重挂完成
  await main.evaluate(`(()=>{ setStreamPref('${DEV}','res','inherit','device'); return JSON.stringify(S.streamPrefs['${DEV}']); })()`);
  await sleep(7000);

  // 1) 打开画质浮层菜单（若没开），等菜单窗拿到 27 个分辨率选项
  await main.evaluate(`(()=>{ if(S.menu !== 'quality'){ const b=document.querySelector('.rf[data-m="quality"]'); if(b) b.click(); } return S.menu; })()`);
  for(let i=0;i<40;i++){
    const ready = await menu.evaluate(`(()=>{ const s=document.querySelector('select[data-qpref="res"]'); return !!(s && s.options.length>20); })()`);
    if(ready) break;
    await sleep(150);
  }
  out.before = JSON.parse(await main.evaluate(`JSON.stringify({ menu:S.menu, pref:S.streamPrefs['${DEV}'], prefView:prefOf('${DEV}').res, midCount:menuMidMap.size, connCount:[...menuMidMap.values()].filter(e=>e.isConnected===true).length })`));
  out.menuPanelBefore = JSON.parse(await menu.evaluate(`(()=>{ const s=document.querySelector('select[data-qpref="res"]'); return JSON.stringify({ mid:s.dataset.mid, dev:s.dataset.dev, value:s.value, n:s.options.length }); })()`));

  // 2) 主窗发生一次重排（render → renderMenu 换掉 #rmenu 子节点并 rAF 重推菜单窗）；
  //    菜单窗此刻还显示着上一版面板（旧 data-mid）。就在这一瞬间在菜单窗里改分辨率并派发 change。
  out.race = JSON.parse(await main.evaluate(`(()=>{
    render();
    const box = document.getElementById('rmenu');
    const s = box.querySelector('select[data-qpref="res"]');
    const old = [...menuMidMap.values()].filter(e=>e.matches && e.matches('select[data-qpref="res"]'));
    return JSON.stringify({ newMid: s ? s.dataset.mid : null, mapHasMid: !!(s && menuMidMap.has(s.dataset.mid)), stampedNodesConnected: old.map(e=>e.isConnected) });
  })()`));
  // 不等 rAF/菜单窗重绘：立即在菜单窗改值并派发 change（界面已变）
  out.change = JSON.parse(await menu.evaluate(`(()=>{
    const s = document.querySelector('select[data-qpref="res"]');
    if(!s) return JSON.stringify({ err:'no select' });
    const mid = s.dataset.mid, before = s.value;
    s.value = '1920x1080';
    const okOpt = s.value === '1920x1080';
    s.dispatchEvent(new Event('change', { bubbles:true }));
    return JSON.stringify({ mid, before, after:s.value, optionPresent:okOpt, panelCount:s.options.length });
  })()`));

  await sleep(500);
  // 3) 读回三环节结果
  out.after = JSON.parse(await main.evaluate(`JSON.stringify({
    pref:S.streamPrefs['${DEV}'],
    prefView:prefOf('${DEV}').res,
    resolved:resolvedQuality({ id:'${DEV}' }).resText,
    mainSel:(()=>{ const s=document.querySelector('#rmenu select[data-qpref="res"]'); return s? s.value : null; })(),
    midCount:menuMidMap.size
  })`));
  out.menuPanelAfter = JSON.parse(await menu.evaluate(`(()=>{ const s=document.querySelector('select[data-qpref="res"]'); return JSON.stringify({ mid:s.dataset.mid, value:s.value, n:s.options.length }); })()`));
  out.result = JSON.stringify(out, null, 2);
  console.log(out.result);
  main.cli.close(); menu.cli.close();
})().catch(e=>{ console.error(String(e && e.stack || e)); process.exit(1); });
