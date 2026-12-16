// 0.3 收尾取证脚本：通过 CDP 驱动安装版界面（**只用于取证，不是生产启动参数**）
// 用法：node v2-v4-cdp.mjs v4   → 打开配对弹窗、读默认值、截图
//       node v2-v4-cdp.mjs mount <fps> <seconds> → 直连本机 host 起一路流，用来收 host 日志
// 前提：App 已用 --remote-debugging-port=9222 启动（取证会话专用）。
import fs from 'node:fs';

const OUT = 'D:\\dev\\SunMoonLink\\docs\\0.3-收尾-evidence';
fs.mkdirSync(OUT, { recursive: true });

const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = targets.find((t) => t.type === 'page' && /app\/index\.html/.test(t.url || ''));
if (!page) throw new Error('没找到主窗口 target');

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});
function cmd(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evalJs(expression) {
  const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result?.value;
}

const mode = process.argv[2] || 'v4';

if (mode === 'v4') {
  const value = await evalJs(`(() => { askAdd(); const el = document.getElementById('addName');
    return JSON.stringify({ open: !!document.getElementById('addbox') && document.getElementById('addbox').classList.contains('show'),
                            name: el ? el.value : null, placeholder: el ? el.placeholder : null }); })()`);
  fs.writeFileSync(OUT + '\\V4-default-value.json', value + '\n', 'utf8');
  const shot = await cmd('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(OUT + '\\V4-配对弹窗预填.png', Buffer.from(shot.data, 'base64'));
  console.log('V4 value=' + value);
  // 关掉弹窗，别留在界面上
  await evalJs('closeAdd(); true');
} else if (mode === 'v4b') {
  // 空名字兜底：往一个不可达地址发起配对，只为了让主进程把「最终上报名」写进渲染日志；
  // 请求本身会 unreachable 失败，不会改任何一端的名单。
  const res = await evalJs(`window.sunmoon.devices.pair({ host: '127.0.0.2', password: '1234', name: '' }).then(r => JSON.stringify(r))`);
  console.log('v4b pair(empty name) → ' + res);
} else if (mode === 'mount') {
  const fps = Number(process.argv[3] || 144);
  const seconds = Number(process.argv[4] || 15);
  const res = await evalJs(`window.sunmoon.renderer.mount({ host: '10.126.126.2', fps: ${fps}, bitrate: 20000,
      codec: 'h264', seconds: ${seconds}, key: 'v2-${fps}' }).then(r => JSON.stringify(r))`);
  console.log(`mount fps=${fps} → ${res}`);
  await new Promise((r) => setTimeout(r, (seconds + 3) * 1000));
  const un = await evalJs(`window.sunmoon.renderer.unmount({ key: 'v2-${fps}' }).then(r => JSON.stringify(r))`);
  console.log(`unmount fps=${fps} → ${un}`);
}
ws.close();
