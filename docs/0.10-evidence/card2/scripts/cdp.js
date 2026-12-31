/**
 * 0.5-B7 取证用最小 CDP 客户端（只操作渲染进程，不改产品代码）。
 * 用法：
 *   node cdp.js list
 *   node cdp.js eval "<js 表达式>"        # 返回 JSON 化的结果
 *   node cdp.js shot <out.png>            # Page.captureScreenshot（抓不到 --child-of 子窗，视视频区全黑，仅用于界面）
 */
'use strict';
const fs = require('node:fs');
const PORT = Number(process.env.CDP_PORT || 9333);

async function pickPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  if (process.argv[2] === 'list') return { list };
  const match = process.env.CDP_MATCH ? new RegExp(process.env.CDP_MATCH, 'i') : null;
  const page = (match && list.find((p) => p.type === 'page' && match.test(p.url || ''))) ||
    list.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || '')) ||
    list.find((p) => p.type === 'page' && p.title === 'SunMoonLink') ||
    list.find((p) => p.type === 'page');
  if (!page) throw new Error('找不到页面');
  return { url: page.webSocketDebuggerUrl };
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

(async () => {
  const cmd = process.argv[2];
  const picked = await pickPage();
  if (cmd === 'list') {
    console.log(JSON.stringify(picked.list.map((p) => ({ type: p.type, title: p.title, url: p.url })), null, 2));
    process.exit(0);
  }
  const cli = connect(picked.url);
  await cli.ready;
  await cli.call('Page.enable', {});
  if (cmd === 'eval') {
    const r = await cli.call('Runtime.evaluate', {
      expression: process.argv[3],
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (r.exceptionDetails) {
      console.error('EVAL_ERROR: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      cli.close();
      process.exit(2);
    }
    console.log(JSON.stringify(r.result.value === undefined ? null : r.result.value));
  } else if (cmd === 'shot') {
    const r = await cli.call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(process.argv[3], Buffer.from(r.data, 'base64'));
    console.log('saved ' + process.argv[3]);
  } else {
    console.error('unknown cmd');
  }
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });
