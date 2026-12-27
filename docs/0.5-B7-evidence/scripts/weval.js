/**
 * 0.5-B7 取证用：对「指定网页」做 CDP eval（cdp.js 只认 index.html，本脚本按 url 片段选页）。
 * 用法：
 *   node weval.js <url 片段> "<js 表达式>"
 *   node weval.js list
 * 例：
 *   node weval.js chrome.html "JSON.stringify({w:innerWidth,h:innerHeight,dpr:devicePixelRatio,sx:screenX,sy:screenY})"
 *   node weval.js index.html "JSON.stringify({full:S.full,remote:S.remote,mode:S.mode})"
 */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);

async function pick(frag) {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const pages = list.filter((p) => p.type === 'page');
  const hit = pages.find((p) => (p.url || '').toLowerCase().includes(frag.toLowerCase()));
  return { pages, hit };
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
  const frag = process.argv[2] || '';
  const { pages, hit } = await pick(frag);
  if (frag === 'list') {
    console.log(JSON.stringify(pages.map((p) => ({ title: p.title, url: p.url })), null, 2));
    process.exit(0);
  }
  if (!hit) {
    console.error('找不到匹配页：' + frag);
    console.error(JSON.stringify(pages.map((p) => p.url)));
    process.exit(3);
  }
  const cli = connect(hit.webSocketDebuggerUrl);
  await cli.ready;
  await cli.call('Page.enable', {});
  const r = await cli.call('Runtime.evaluate', {
    expression: process.argv[3],
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (r.exceptionDetails) {
    console.error('EVAL_ERROR: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    cli.close();
    process.exit(2);
  }
  console.log(JSON.stringify(r.result.value === undefined ? null : r.result.value));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', (e && e.stack) || e); process.exit(1); });
