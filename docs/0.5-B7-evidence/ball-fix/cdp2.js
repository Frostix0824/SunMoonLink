/**
 * 0.5-B7-4 取证用 CDP 客户端：可按 url 关键字挑 target（默认 index.html 那个主窗）。
 * 用法： node cdp2.js eval "<js>" [urlKeyword]
 */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);

async function pick(keyword) {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const kw = keyword || 'index.html';
  const page = list.find((p) => p.type === 'page' && (p.url || '').includes(kw));
  if (!page) throw new Error('找不到页面: ' + kw);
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

(async () => {
  const cmd = process.argv[2];
  const url = await pick(process.argv[4]);
  const cli = connect(url);
  await cli.ready;
  if (cmd !== 'eval') throw new Error('unknown cmd');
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
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });
