/**
 * 0.3-04 第二刀：界面侧证据（真实界面，CDP 驱动，不点假按钮）。
 * 用 Electron 自带的 --remote-debugging-port，直接跑页面里的真实函数：
 *   1) 打开设置 → 视频，截一张「编码加速（本机被控端）」那一行；
 *   2) 读下拉的选项、说明文字、当前实际编码器；
 *   3) 真的把下拉切到 AMF（本机没有 AMD 卡），走完整的 change 事件
 *      → 主进程实测 → 回退 NVENC → toast 说清楚 → 截图 + 读配置。
 *
 * 用法：node docs/0.3-04-encoder-evidence/ui-check.js [port]
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.argv[2] || 9333);
const OUT = __dirname;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const page = list.find((p) => p.type === 'page' && /SunMoonLink/.test(p.title)) || list.find((p) => p.type === 'page');
  if (!page) throw new Error('找不到页面');
  return page.webSocketDebuggerUrl;
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error(String(e && e.message))), { once: true });
  });
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params }));
    });
  return { ready, call, close: () => ws.close() };
}

async function evaluate(cli, expr) {
  const r = await cli.call('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description));
  return r.result.value;
}

async function shot(cli, name) {
  const r = await cli.call('Page.captureScreenshot', { format: 'png' });
  const p = path.join(OUT, name);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  return p;
}

(async () => {
  const wsUrl = await pickPage();
  const cli = connect(wsUrl);
  await cli.ready;
  await cli.call('Page.enable', {});
  const report = {};

  // 1) 打开设置 → 视频
  await evaluate(cli, "S.view='settings'; S.set='video'; render(); 'ok'");
  await sleep(600);

  report.rowLabel = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      if(!sel) return 'NO_SELECT';
      const rowEl = sel.closest('.row');
      return rowEl ? rowEl.querySelector('.t').textContent.trim() : 'NO_ROW';
    })()`);
  report.rowDesc = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      const rowEl = sel && sel.closest('.row');
      return rowEl ? rowEl.querySelector('.d').textContent.trim() : 'NO_ROW';
    })()`);
  report.options = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      return sel ? Array.from(sel.options).map(o=>o.value+' | '+o.textContent.trim()) : [];
    })()`);
  report.encFamilyInState = await evaluate(cli, 'S.encFamily');
  await evaluate(cli, `
    (function(){
      const rowEl = document.querySelector('select[data-encfamily]').closest('.row');
      rowEl.scrollIntoView({block:'center'});
      return 'scrolled';
    })()`);
  await sleep(300);
  report.shotA = await shot(cli, 'ui-a-settings-encoder.png');

  // 2) 真的切到 AMF（本机没有 AMD 卡 → 实测失败 → 回退 NVENC）
  await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      sel.value = 'amdvce';
      sel.dispatchEvent(new Event('change', { bubbles:true }));
      return sel.value;
    })()`);
  const seenToasts = new Set();
  let stable = 0;
  for (let i = 0; i < 60; i++) {
    await sleep(400);
    const st = await evaluate(cli, `
      (function(){
        const t = document.getElementById('toast');
        return { toast: (t && Number(t.style.opacity || 1) > 0 ? t.textContent.trim() : ''), applying: !!S.encApplying };
      })()`);
    if (st.toast) seenToasts.add(st.toast);
    if (!st.applying) {
      stable++;
      if (stable >= 3 && seenToasts.size) break;
    } else stable = 0;
  }
  report.toasts = Array.from(seenToasts);
  report.encFamilyAfter = await evaluate(cli, 'S.encFamily');
  report.encNowAfter = await evaluate(cli, 'JSON.parse(JSON.stringify(S.encNow))');
  report.selectValueAfter = await evaluate(cli, "document.querySelector('select[data-encfamily]').value");
  report.selectTextAfter = await evaluate(cli, `
    (function(){ const s=document.querySelector('select[data-encfamily]'); return s ? s.options[s.selectedIndex].textContent.trim() : ''; })()`);
  report.shotB = await shot(cli, 'ui-b-after-amf-fallback.png');

  fs.writeFileSync(path.join(OUT, 'ui-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  cli.close();
  process.exit(0);
})().catch((e) => {
  console.error('ui-check 失败：', e && e.stack || e);
  process.exit(1);
});
