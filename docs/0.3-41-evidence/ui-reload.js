// 重载客户端渲染进程页面：让 VDD_CACHE 重新向 host 询问 /sml/vdd/status
// 用法：node ui-reload.js [port]
const http = require('http');

const port = Number(process.argv[2] || 9222);

function getJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

(async () => {
  const list = await getJson('/json/list');
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url || '')) || list.find((t) => t.type === 'page');
  if (!page) { console.log('NO_PAGE'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: { ignoreCache: true } }));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) { console.log('RELOAD_OK'); ws.close(); process.exit(0); }
  };
  ws.onerror = (e) => { console.log('WS_ERR', e.message || e); process.exit(1); };
})();
