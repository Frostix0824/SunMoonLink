/**
 * 0.3-40 界面证据：设置页「编码加速」文案 + 「解码器优先级」两轴拆分。
 * 全部走真实页面（CDP），不伪造控件状态：
 *   1) 自动 + 有实测结果 → 下拉应显示「自动（NVENC）」
 *   2) 「解码方式」三档 + 格式顺序三行（可上下移）
 *   3) 把 H.264 提到最前，读 videoRequestOptions 里的 codecOrder
 *   4) 停掉被控端服务 → 读不到状态时下拉只显示「自动」（中性，不拼半句话）
 *
 * 用法：node docs/0.3-40-evidence/ui-check-40.js [port]
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.argv[2] || 9222);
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

async function shotRect(cli, rect, name) {
  const r = await cli.call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 }
  });
  const p = path.join(OUT, name);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  return p;
}

const rowRectExpr = (label, extraBottom = 0) => `
(function(){
  const rows = Array.from(document.querySelectorAll('.row'));
  const row = rows.find(r => (r.querySelector('.t')||{}).textContent && r.querySelector('.t').textContent.trim() === ${JSON.stringify(label)});
  if(!row) return null;
  const rb = row.getBoundingClientRect();
  const sy = window.scrollY;
  return { x: 0, y: rb.top + sy - 12, width: Math.min(1280, document.documentElement.clientWidth), height: rb.height + 24 + ${extraBottom} };
})()`;

(async () => {
  const wsUrl = await pickPage();
  const cli = connect(wsUrl);
  await cli.ready;
  await cli.call('Page.enable', {});
  const report = {};

  // 进入设置 → 视频，并触发一次真实的状态回读
  await evaluate(cli, "S.view='settings'; S.set='video'; render(); refreshEncNow(); 'ok'");
  await sleep(1200);

  report.encNow = await evaluate(cli, 'JSON.parse(JSON.stringify(S.encNow))');
  report.encOptions = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      if(!sel) return [];
      return Array.from(sel.options).map(o=>o.value+' | '+o.textContent.trim());
    })()`);
  report.encSelectedText = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      return sel ? sel.options[sel.selectedIndex].textContent.trim() : '';
    })()`);
  report.encDesc = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      const row = sel && sel.closest('.row');
      return row ? row.querySelector('.d').textContent.trim() : '';
    })()`);

  const rectA = await evaluate(cli, rowRectExpr('编码加速（本机被控端）', 8));
  report.shotA = rectA ? await shotRect(cli, rectA, 'ui-a-auto-with-family.png') : 'NO_ROW';

  // 解码两轴：解码方式 + 格式顺序（把两块裁在一张里）
  const rectDec = await evaluate(cli, rowRectExpr('解码方式'));
  const rectFmt = await evaluate(cli, `
    (function(){
      const rows = Array.from(document.querySelectorAll('.row'));
      const row = rows.find(r => (r.querySelector('.t')||{}).textContent && r.querySelector('.t').textContent.trim() === '优先请求的编码格式');
      if(!row) return null;
      const first = row.nextElementSibling;
      if(!first || !first.classList.contains('codec')) return null;
      let last = first, n = first;
      while (n && n.classList.contains('codec')) { last = n; n = n.nextElementSibling; }
      const top = row.getBoundingClientRect().top;
      const end = last.getBoundingClientRect().bottom;
      return { x: 0, y: top + window.scrollY - 12, width: Math.min(1280, document.documentElement.clientWidth), height: end - top + 30 };
    })()`);
  report.shotB = null;
  if (rectDec && rectFmt) {
    const top = Math.min(rectDec.y, rectFmt.y);
    const bottom = Math.max(rectDec.y + rectDec.height, rectFmt.y + rectFmt.height);
    report.shotB = await shotRect(cli, { x: 0, y: top, width: Math.max(rectDec.width, rectFmt.width), height: bottom - top }, 'ui-b-dec-two-axes.png');
  }

  report.decModeText = await evaluate(cli, "decModeText()");
  report.decModeChips = await evaluate(cli, `
    (function(){
      const seg = document.querySelector('.seg');
      const btns = seg ? Array.from(seg.querySelectorAll('button')).filter(b=>b.dataset.key==='decMode') : [];
      return btns.map(b=>(b.textContent||'').trim());
    })()`);
  report.codecOrder = await evaluate(cli, "JSON.parse(JSON.stringify(S.codecOrder))");
  report.codecRows = await evaluate(cli, `
    (function(){
      return Array.from(document.querySelectorAll('.codec')).map(c=>{
        const name = (c.querySelector('.nmc .line span')||{}).textContent || '';
        const note = (c.querySelector('.nmc .line em')||{}).textContent || '';
        const sub = (c.querySelector('.nmc .sub')||{}).textContent || '';
        return { name: name.trim(), note: note.trim(), sub: sub.trim() };
      });
    })()`);

  // 把 H.264 提到最前（真实点击「上移」两次）
  for (let i = 0; i < 2; i++) {
    await evaluate(cli, `
      (function(){
        const rows = Array.from(document.querySelectorAll('.codec'));
        const idx = rows.findIndex(r => /H\.264/.test((r.querySelector('.nmc .line span')||{}).textContent||''));
        if(idx <= 0) return 'already';
        const btn = rows[idx].querySelector('button[data-act="ctop"]');
        btn.click();
        return 'clicked';
      })()`);
    await sleep(350);
  }
  report.codecOrderAfterMove = await evaluate(cli, "JSON.parse(JSON.stringify(S.codecOrder))");
  report.codecRowsAfterMove = await evaluate(cli, `
    (function(){
      return Array.from(document.querySelectorAll('.codec')).map(c=>({
        name: (c.querySelector('.nmc .line span')||{}).textContent.trim(),
        note: (c.querySelector('.nmc .line em')||{}).textContent.trim()
      }));
    })()`);
  // 这条是主进程真正拿到的请求参数（doMount 读的就是它）
  report.requestOptions = await evaluate(cli, "videoRequestOptions({id:'probe-0.3-40'})");

  // 读不到被控端状态时：下拉只剩「自动」（中性文案）
  await evaluate(cli, 'S.encNow = null; render(); "ok"');
  await sleep(500);
  report.encSelectedTextNoState = await evaluate(cli, `
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      return sel ? sel.options[sel.selectedIndex].textContent.trim() : '';
    })()`);
  const rectA2 = await evaluate(cli, rowRectExpr('编码加速（本机被控端）', 8));
  report.shotA2 = rectA2 ? await shotRect(cli, rectA2, 'ui-a-auto-no-state.png') : 'NO_ROW';

  fs.writeFileSync(path.join(OUT, 'ui-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  cli.close();
  process.exit(0);
})().catch((e) => {
  console.error('ui-check-40 失败：', e && e.stack || e);
  process.exit(1);
});
