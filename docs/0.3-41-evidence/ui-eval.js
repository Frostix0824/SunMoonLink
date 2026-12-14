// 在客户端渲染进程里执行一段 JS，打印返回值
// 用法：node ui-eval.js <port> "<expression>"
const http = require('http');

const port = Number(process.argv[2] || 9222);
const expr = process.argv[3] || '1';

function getJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const list = await getJson('/json/list');
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url || '')) || list.find((t) => t.type === 'page');
  if (!page) { console.log('NO_PAGE'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onopen = () => ws.send(JSON.stringify({
    id: 1, method: 'Runtime.evaluate',
    params: { expression: expr, awaitPromise: true, returnByValue: true }
  }));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) {
      const r = msg.result || {};
      if (r.exceptionDetails) console.log('EXCEPTION', JSON.stringify(r.exceptionDetails.text || r.exceptionDetails));
      else console.log(JSON.stringify(r.result && r.result.value));
      ws.close(); process.exit(0);
    }
  };
  ws.onerror = (e) => { console.log('WS_ERR', e.message || e); process.exit(1); };
})();
