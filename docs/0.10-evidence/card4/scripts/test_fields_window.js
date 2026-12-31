/**
 * 0.10 卡4 验收 5（窗口模式）：逐个勾掉/勾上 7 个字段，记录 S.rd.statFields 与状态栏 .cf 实际 display。
 * 说明：
 *  - 隐私屏字段依赖真实状态 S.tg.privScreen；本场该开关被 UNAVAIL_TG 禁用恒为 false，
 *    为验证显隐通路，测试期间临时把该状态位置 true（并 applyPriv），结束还原 false，不伪造任何读数。
 *  - 帧合并字段依赖真实状态 statPaint.merge（需要 10 秒窗口 mg/au ≥ 30%）；本场 mg=0/au=616 未发生合并，
 *    勾选后字段本应因真实状态为 false 而隐藏。为验证显隐通路，每次读 display 前临时置 statPaint.merge=true，
 *    由 applyStatFields() 计算，不写任何假统计进 DOM。
 */
'use strict';
const fs = require('node:fs');
const { openPage, sleep } = require('./ev.js');

const KEYS = ['device', 'mode', 'time', 'fps', 'latency', 'priv', 'merge'];

(async () => {
  const main = await openPage('main');
  const menu = await openPage('menu');
  // 确保右键面板打开
  const kind = await main.evaluate('menuWinKind');
  if (kind !== 'stat') {
    if (kind) { await main.evaluate('closeMenuOverlay()'); await sleep(250); }
    await main.evaluate(`(()=>{const bar=document.querySelector('#remote .rstat'); const r=bar.getBoundingClientRect();
      bar.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10,button:2})); return true;})()`);
    await sleep(500);
  }
  // 测试态：真实隐私屏状态置 true（页面内 #rPriv 标记本来只在这个状态下显示）；不改变 S.rd.statFields
  await main.evaluate('S.tg.privScreen = true; applyPriv(); applyStatFields(); "harness on"');
  await sleep(200);

  const results = [];
  for (const key of KEYS) {
    const seq = [];
    // 起始值
    const before = JSON.parse(await main.evaluate(`JSON.stringify({val:statFieldsVal()['${key}']})`));
    // 目标操作序列：从 false(latency 初始) 或 true 开始，最终回到默认值（latency=false，其余 true）
    let ops;
    if (key === 'latency') ops = [['on', true], ['off', false]];
    else ops = [['off', false], ['on', true]];
    for (const [name, expectVal] of ops) {
      // 点菜单窗里的勾选框（点前先确保面板是当前内容；每次点击后主窗会重建面板并回推，菜单窗 HTML 更新）
      await menu.evaluate(`(()=>{const b=document.querySelector('#menuHost [data-k="@statFields.${key}"]'); if(!b) return 'missing'; b.click(); return true;})()`);
      await sleep(350);
      const snap = JSON.parse(await main.evaluate(`(()=>{
        // 帧合并显示通路：当前真实合并状态 false，读显隐前临时置 true 让 applyStatFields 计算
        const harnessMerge = (${JSON.stringify(key)} === 'merge');
        if(harnessMerge){ statPaint.merge = true; ['rMerge','fMerge'].forEach(id=>{const e=document.getElementById(id); if(e) e.style.display='';}); applyStatFields(); }
        const cf = document.querySelector('#remote .rstat .cf[data-sf="${key}"]') || document.querySelector('#remote .rstat [data-sf="${key}"]');
        const inner = (cf && (cf.querySelector('#rFps,#rMerge,#rLat,#rPriv,#rTime,#rName,#rMode') || cf.firstElementChild)) || null;
        const out = {
          sfVal: S.rd.statFields['${key}'],
          cfDisplay: cf ? getComputedStyle(cf).display : null,
          cfVisible: !!(cf && cf.offsetWidth > 0 && cf.offsetHeight > 0),
          innerText: inner ? (inner.textContent || '').trim() : null,
          privState: !!S.tg.privScreen,
          statMerge: statPaint.merge
        };
        if(harnessMerge) { /* 下一拍 paintFrames 会按真实 f.mergeRatio 覆盖回 false，不持久改 */ }
        return JSON.stringify(out);
      })()`));
      seq.push({ op: name, expect: expectVal, ...snap });
    }
    results.push({ key, before: before.val, seq });
  }
  // 还原测试态
  await main.evaluate('S.tg.privScreen = false; applyPriv(); applyStatFields(); "harness off"');
  // 保证面板内容回显最新默认（勾选框状态）
  await sleep(200);
  fs.writeFileSync(process.argv[2] || '../logs/fields_window.json', JSON.stringify({ env: { privHarness: true, mergeHarness: true }, results }, null, 2));
  console.log(JSON.stringify(results.map(r => ({ key: r.key, before: r.before, seq: r.seq.map(s => ({ op: s.op, sfVal: s.sfVal, display: s.cfDisplay, visible: s.cfVisible, inner: s.innerText })) })), null, 2));
  main.cli.close(); menu.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
