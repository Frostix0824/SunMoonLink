/**
 * 0.10 卡4 验收 5（全屏模式）：全屏右键面板已打开前提下，逐个勾掉/勾上 7 个字段，
 * 记录 S.rd.statFields 与 chromeWin #cstat .cf 的实际 display。
 * 隐私屏/帧合并真实状态位处理同窗口测试：测试期间临时置真验证显隐通路，结束还原。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { openPage, sleep } = require('./ev.js');
const KEYS = ['device', 'mode', 'time', 'fps', 'latency', 'priv', 'merge'];

(async () => {
  const main = await openPage('main');
  const menu = await openPage('menu');
  const chrome = await openPage('chrome');
  let kind = await main.evaluate('menuWinKind');
  if (kind !== 'stat') {
    if (kind) { await main.evaluate('closeMenuOverlay()'); await sleep(250); }
    await chrome.evaluate(`(()=>{const st=document.getElementById('cstat'); const r=st.getBoundingClientRect();
      st.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10,button:2})); return true;})()`);
    await sleep(500);
  }
  await main.evaluate('S.tg.privScreen = true; applyPriv(); "privOn"');
  await sleep(250);

  const readChrome = async (key, forceMerge) => {
    if (forceMerge) {
      await main.evaluate(`(()=>{ statPaint.merge = true; syncChrome(); return true; })()`);
      await sleep(120);
    }
    const raw = await chrome.evaluate(`(()=>{ const cf = document.querySelector('#cstat .cf[data-sf="${key}"]'); const r = cf ? cf.getBoundingClientRect() : null;
      return JSON.stringify({ display: cf ? getComputedStyle(cf).display : null, w: r ? r.width : 0, h: r ? r.height : 0,
        text: cf ? cf.textContent.replace(/\\s+/g,' ').trim() : null }); })()`);
    let o = JSON.parse(raw);
    // 合并通路若被 1 秒状态推送盖回 false，重试一次
    if (forceMerge && o.display === 'none') {
      await main.evaluate(`(()=>{ statPaint.merge = true; syncChrome(); return true; })()`);
      await sleep(120);
      o = JSON.parse(await chrome.evaluate(`(()=>{ const cf = document.querySelector('#cstat .cf[data-sf="${key}"]'); const r = cf ? cf.getBoundingClientRect() : null;
        return JSON.stringify({ display: cf ? getComputedStyle(cf).display : null, w: r ? r.width : 0, h: r ? r.height : 0,
          text: cf ? cf.textContent.replace(/\\s+/g,' ').trim() : null }); })()`));
    }
    return o;
  };

  const results = [];
  for (const key of KEYS) {
    const before = JSON.parse(await main.evaluate(`JSON.stringify({val:statFieldsVal()['${key}']})`));
    const ops = key === 'latency' ? [['on', true], ['off', false]] : [['off', false], ['on', true]];
    const seq = [];
    for (const [name, expect] of ops) {
      await menu.evaluate(`(()=>{const b=document.querySelector('#menuHost [data-k="@statFields.${key}"]'); if(!b) return 'missing'; b.click(); return true;})()`);
      await sleep(380);
      const sfVal = JSON.parse(await main.evaluate(`JSON.stringify({sfVal:S.rd.statFields['${key}'],privState:!!S.tg.privScreen})`));
      const vis = await readChrome(key, key === 'merge');
      seq.push({ op: name, expect, sfVal: sfVal.sfVal, privState: sfVal.privState, ...vis, visible: vis.display !== 'none' && vis.w > 0 && vis.h > 0 });
    }
    results.push({ key, before: before.val, seq });
  }
  await main.evaluate('S.tg.privScreen = false; applyPriv(); "privOff"');
  await sleep(200);
  const out = process.argv[2] || path.resolve(__dirname, '../logs/fields_fullscreen.json');
  fs.writeFileSync(out, JSON.stringify({ env: { mode: 'fullscreen', privHarness: true, mergeHarness: true }, results }, null, 2));
  console.log(JSON.stringify(results.map(r => ({ key: r.key, before: r.before, seq: r.seq.map(s => ({ op: s.op, sfVal: s.sfVal, display: s.display, visible: s.visible, text: s.text })) })), null, 2));
  main.cli.close(); menu.cli.close(); chrome.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
