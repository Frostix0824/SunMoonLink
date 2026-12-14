// 截图工具：通过 CDP 抓当前页面 PNG
// 用法: node cdp-shot.mjs <输出路径>
import { writeFileSync } from 'node:fs';
const out = process.argv[2] || 'shot.png';
const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = targets.find(t => t.type === 'page');
if (!page) { console.error('no page target'); process.exit(2); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
const send = (id, method, params) => ws.send(JSON.stringify({ id, method, params }));
const shot = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('cdp timeout')), 20000);
  ws.onopen = () => send(1, 'Page.captureScreenshot', { format: 'png' });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) { clearTimeout(timer); resolve(msg.result); }
  };
  ws.onerror = (e) => { clearTimeout(timer); reject(e); };
});
ws.close();
writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log('saved ' + out);