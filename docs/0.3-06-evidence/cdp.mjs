// 0.3-06l 验收用：给运行中的 App 发 CDP 命令（真窗口，非无头渲染）
// 用法: node cdp.mjs "<JS 表达式>" [targetUrlSubstr]
const expr = process.argv[2] || '1';
const want = process.argv[3] || 'app/index.html';

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const t = list.find((x) => x.type === 'page' && x.url.includes(want));
if (!t) { console.error('no target; have: ' + list.map((x) => x.url).join(' | ')); process.exit(2); }

const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });

const call = (method, params) => new Promise((resolve, reject) => {
  const id = Math.floor(Math.random() * 1e9);
  const onMsg = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id !== id) return;
    ws.removeEventListener('message', onMsg);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  };
  ws.addEventListener('message', onMsg);
  ws.send(JSON.stringify({ id, method, params: params || {} }));
});

const r = await call('Runtime.evaluate', {
  expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
});
if (r.exceptionDetails) {
  console.log('EXC ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
} else {
  console.log(typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value));
}
ws.close();
