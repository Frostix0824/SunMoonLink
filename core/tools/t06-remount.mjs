// T06 任务 6 补测：同一会话内「点挂载 → 断开 → 再挂载」连做 3 次。
// 走真实 UI 路径（点 [data-act="mountvideo"] → videoToggle → IPC render:mount / render:unmount），
// 每次都要出画面（画面输出就绪 + 统计行有帧尺寸）、不黑屏、主机不 BUSY。
//
// 由 t06-remount.ps1 调用，环境变量：
//   CDP_PORT          远程调试端口
//   SML_SHOT_DIR      截图目录
//   SML_TAG           截图文件名前缀
//   SML_ORIGIN        "cx,cy" 页面客户区左上角的屏幕坐标（winmove --query 得出）
//   SML_DUMP          dumpscreen.exe 路径
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = process.env.CDP_PORT || '9223';
const SHOT_DIR = process.env.SML_SHOT_DIR;
const TAG = process.env.SML_TAG || 'remount';
const DUMP = process.env.SML_DUMP;
const LOG = process.env.SML_LOG;
const [ox, oy] = (process.env.SML_ORIGIN || '0,0').split(',').map(Number);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}

const targets = (await listTargets()).filter((t) => t.type === 'page');
if (!targets.length) {
  console.error('CDP: 没有找到页面');
  process.exit(2);
}
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};

function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res) => pending.set(id, res));
}

async function evalJs(expr) {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true
  });
  if (r.result && r.result.exceptionDetails) {
    throw new Error('evaluate 失败: ' + JSON.stringify(r.result.exceptionDetails));
  }
  return r.result?.result?.value;
}

async function waitFor(expr, timeoutMs, label) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await evalJs(expr)) return true;
    await sleep(300);
  }
  throw new Error('超时: ' + label);
}

function shot(name, x, y, w, h) {
  const bmp = path.join(SHOT_DIR, name + '.bmp');
  execFileSync(DUMP, ['--out', bmp, '--rect', `${x},${y},${w},${h}`], { stdio: 'ignore' });
  return bmp;
}

const slot = await evalJs(`(()=>{const r=document.getElementById('videoSlot').getBoundingClientRect();
  return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};})()`);
const winRect = await evalJs(`(()=>({x:0,y:0,w:innerWidth,h:innerHeight}))()`);

const out = [];
for (let i = 1; i <= 3; i++) {
  const t0 = Date.now();
  await evalJs(`document.querySelector('[data-act="mountvideo"]').click(); 1`);
  await waitFor(`(typeof VIDEO !== "undefined" && VIDEO.mounted)`, 90000, `第 ${i} 次挂载 mounted`);
  await waitFor(
    `/帧\\s*\\d+[x×]\\d+/.test(document.getElementById('videoStats').textContent)`,
    30000,
    `第 ${i} 次挂载统计行`
  );
  await sleep(1500);
  // 等实测码率出来（第一次统计行要 5 秒左右）
  try {
    await waitFor(`/实测\\s*\\d/.test(document.getElementById('videoStats').textContent)`, 20000, '实测码率');
  } catch { /* 记 — 也能接受 */ }
  const stats = await evalJs(`document.getElementById('videoStats').textContent.trim()`);
  const state = await evalJs(`document.getElementById('videoState').textContent.trim()`);
  // smcore 的日志每次挂载都被 'w' 重写，所以当场读一次，作为这一次挂载的独立证据
  const logTxt = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '';
  const ready = /画面输出就绪/.test(logTxt);
  const busy = /还有应用没结束|按 R 重试|失败。/.test(logTxt);
  // 采样槽位中心像素，判断有没有"黑卡"
  const png = shot(`${TAG}-${i}`, ox + slot.x, oy + slot.y, slot.w, slot.h);
  out.push({ cycle: i, ms: Date.now() - t0, state, stats, ready, busy, shot: png });

  // 断开（同一个按钮再点一次 = videoUnmount）
  await evalJs(`document.querySelector('[data-act="mountvideo"]').click(); 1`);
  await waitFor(`(typeof VIDEO !== "undefined" && !VIDEO.mounted)`, 30000, `第 ${i} 次断开`);
  await sleep(1200);
}

console.log(JSON.stringify({ slot, win: winRect, cycles: out }, null, 2));
ws.close();

