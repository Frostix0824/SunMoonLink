/** 0.12 卡7 F3 改后复测：菜单窗滞留面板场景（与改前 f3_repro.js 完全相同）+ 正常路径。
 *  依次：分辨率 1920×1080 → 等重挂 → 读协商结果；帧率 30 帧 → 等重挂 → 读协商结果。
 */
'use strict';
const fs = require('fs');
const { openPage, sleep } = require('./f3lib.js');
const DEV = process.argv[2] || 'dev_1798704562356_1';

async function openQuality(main, menu){
  await main.evaluate(`(()=>{ if(S.menu !== 'quality'){ const b=document.querySelector('.rf[data-m="quality"]'); if(b) b.click(); } return S.menu; })()`);
  for(let i=0;i<50;i++){
    const ready = await menu.evaluate(`(()=>{ const s=document.querySelector('select[data-qpref="res"]'); return !!(s && s.options.length>20 && s.dataset.dev); })()`);
    if(ready) break;
    await sleep(150);
  }
}
async function statOf(main){
  return JSON.parse(await main.evaluate(`(()=>{ const t=curTab(); const s=t? sessOf(t.id):null; const st=s&&s.status||{}; return JSON.stringify({ tab:t?t.id:null, pid:s&&s.pid||null, ready:!!st.ready, w:st.width||null, h:st.height||null, fps:st.fps||null, actualFps:st.actualFps||null, pref:S.streamPrefs['${DEV}'], prefView:{res:prefOf('${DEV}').res, fps:prefOf('${DEV}').fps}, resolved:resolvedQuality({id:'${DEV}'}) }); })()`));
}

(async()=>{
  const main = await openPage('main');
  const out = {};
  // 先确保置顶菜单窗已创建（懒创建：首次点开会新建 index.html?menu=1）
  await main.evaluate(`(()=>{ const b=document.querySelector('.rf[data-m="quality"]'); if(S.menu!=='quality' && b) b.click(); return S.menu; })()`);
  await sleep(1200);
  let menu = null;
  for(let i=0;i<20;i++){ try{ menu = await openPage('menu'); break; }catch(_){ await sleep(300); } }
  if(!menu) throw new Error('menu page not found');

  // 1) 分辨率：与改前完全相同的竞态场景（主窗刚重排、菜单窗还没换新面板时就在菜单窗改值）
  await openQuality(main, menu);
  out.resBefore = await statOf(main);
  out.resRace = JSON.parse(await main.evaluate(`(()=>{
    render();
    const box = document.getElementById('rmenu');
    const s = box.querySelector('select[data-qpref="res"]');
    const old = [...menuMidMap.values()].filter(e=>e.matches && e.matches('select[data-qpref="res"]'));
    return JSON.stringify({ newMid: s ? s.dataset.mid : null, stampedNodesConnected: old.map(e=>e.isConnected) });
  })()`));
  out.resChange = JSON.parse(await menu.evaluate(`(()=>{
    const s = document.querySelector('select[data-qpref="res"]');
    if(!s) return JSON.stringify({ err:'no select' });
    const mid = s.dataset.mid, before = s.value;
    s.value = '1920x1080';
    const okOpt = s.value === '1920x1080';
    s.dispatchEvent(new Event('change', { bubbles:true }));
    return JSON.stringify({ mid, before, after:s.value, optionPresent:okOpt, panelCount:s.options.length });
  })()`));
  await sleep(800);
  out.resMid = await statOf(main);
  await sleep(6000);
  out.resSettled = await statOf(main);

  // 2) 帧率：菜单窗里改 30 帧
  await openQuality(main, menu);
  out.fpsBefore = await statOf(main);
  out.fpsChange = JSON.parse(await menu.evaluate(`(()=>{
    const s = document.querySelector('select[data-qpref="fps"]');
    if(!s) return JSON.stringify({ err:'no fps select' });
    const mid = s.dataset.mid, before = s.value;
    s.value = '30 帧';
    const okOpt = s.value === '30 帧';
    s.dispatchEvent(new Event('change', { bubbles:true }));
    return JSON.stringify({ mid, before, after:s.value, optionPresent:okOpt, panelCount:s.options.length });
  })()`));
  await sleep(800);
  out.fpsMid = await statOf(main);
  await sleep(6000);
  out.fpsSettled = await statOf(main);

  console.log(JSON.stringify(out, null, 2));
  main.cli.close(); menu.cli.close();
})().catch(e=>{ console.error(String(e && e.stack || e)); process.exit(1); });
