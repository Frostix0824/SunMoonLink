/**
 * 0.10 卡4 验收 9（窗口模式）：帧明细 & 右键状态栏面板各验「再点/再右键」「Esc」「点面板外」三种关闭。
 * 每一步记录时间戳(s)与关闭后状态（menuWinKind 应为 null，menuWinShown false）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { openPage, sleep } = require('./ev.js');

(async () => {
  const main = await openPage('main');
  const menu = await openPage('menu');
  if (await main.evaluate('menuWinKind')) { await main.evaluate('closeMenuOverlay()'); await sleep(300); }
  const events = [];
  const t0 = Date.now();
  const snap = async (label) => {
    const s = JSON.parse(await main.evaluate('JSON.stringify({kind:menuWinKind, shown:menuWinShown, key:framesPanelKey})'));
    const panel = await menu.evaluate(`JSON.stringify({frames:!!document.querySelector('#menuHost .frpop'), stat:!!document.querySelector('#menuHost .rsub.show')})`);
    events.push({ at: new Date().toISOString(), ms: Date.now() - t0, label, ...s, menuDom: JSON.parse(panel) });
    return s;
  };
  const openFrames = async () => {
    await main.evaluate(`(()=>{document.getElementById('rFps').click(); return true;})()`);
    await sleep(500);
  };
  const openStat = async () => {
    await main.evaluate(`(()=>{const bar=document.querySelector('#remote .rstat'); const r=bar.getBoundingClientRect();
      const ev=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10,button:2});
      bar.dispatchEvent(ev); return ev.defaultPrevented;})()`);
    await sleep(500);
  };
  // ===== 帧明细 =====
  await openFrames(); await snap('frames:open');
  // (1) 再点一次 #rFps
  await main.evaluate(`(()=>{document.getElementById('rFps').click(); return true;})()`);
  await sleep(450); await snap('frames:closed-by-reclick-rFps');
  // (2) Esc（主窗 document keydown）
  await openFrames(); await snap('frames:open-again');
  await main.evaluate(`(()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return true;})()`);
  await sleep(450); await snap('frames:closed-by-Esc-main');
  // (2b) Esc（菜单窗 keydown → menu:close-request → menu:closed）
  await openFrames(); await snap('frames:open-third');
  await menu.evaluate(`(()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return true;})()`);
  await sleep(450); await snap('frames:closed-by-Esc-menuWin');
  // (3) 点面板外一次（主窗顶部标签栏空白处）
  await openFrames(); await snap('frames:open-fourth');
  await main.evaluate(`(()=>{document.getElementById('tabs').click(); return true;})()`);
  await sleep(450); await snap('frames:closed-by-outside-click');

  // ===== 右键状态栏面板 =====
  const dp = await openStat(); await snap('stat:open');
  // (1) 再右键一次状态栏
  await main.evaluate(`(()=>{const bar=document.querySelector('#remote .rstat'); const r=bar.getBoundingClientRect();
    bar.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10,button:2})); return true;})()`);
  await sleep(450); await snap('stat:closed-by-recontextmenu');
  // (2) Esc（主窗）
  await openStat(); await snap('stat:open-again');
  await main.evaluate(`(()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return true;})()`);
  await sleep(450); await snap('stat:closed-by-Esc-main');
  // (2b) Esc（菜单窗）
  await openStat(); await snap('stat:open-third');
  await menu.evaluate(`(()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return true;})()`);
  await sleep(450); await snap('stat:closed-by-Esc-menuWin');
  // (3) 点面板外一次
  await openStat(); await snap('stat:open-fourth');
  await main.evaluate(`(()=>{document.getElementById('tabs').click(); return true;})()`);
  await sleep(450); await snap('stat:closed-by-outside-click');

  const out = { contextmenuPreventDefaultOnOpen: dp, events };
  fs.writeFileSync(path.resolve(__dirname, '../logs/close_methods_window.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(events.map(e => ({ ms: e.ms, label: e.label, kind: e.kind, shown: e.shown, key: e.key })), null, 2));
  main.cli.close(); menu.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
