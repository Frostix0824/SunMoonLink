// 0.3-22 验证小工具：通过 CDP 在渲染层执行一段 JS
// 用法: node cdp.mjs "<js表达式>"
const expr = process.argv[2] || '1+1';

const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = targets.find(t => t.type === 'page');
if (!page) { console.error('no page target'); process.exit(2); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
const out = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('cdp timeout')), 15000);
  ws.onopen = () => {
    ws.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate',
      params: { expression: expr, awaitPromise: true, returnByValue: true }
    }));
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) { clearTimeout(timer); resolve(msg); }
  };
  ws.onerror = (e) => { clearTimeout(timer); reject(e); };
});
ws.close();
const r = out.result;
if (r.exceptionDetails) {
  console.error('EXCEPTION', JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
  process.exit(3);
}
console.log(typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value));