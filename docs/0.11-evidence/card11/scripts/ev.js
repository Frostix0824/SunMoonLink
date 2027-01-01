/**
 * 0.10 卡4 取证小工具：连 CDP 页面、eval、截屏（只读/操作 UI，不改产品代码）。
 * 用法：node ev.js list
 *       node ev.js eval main|menu|chrome "<js 表达式>"
 */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
const fs = require('node:fs');

async function pages() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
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
  const call = (method, params) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
  return { ready, call, close: () => ws.close() };
}
async function pick(kind) {
  const list = await pages();
  const main = list.find(p => p.type === 'page' && /index\.html$/.test(p.url || ''));
  const host2 = list.find(p => p.type === 'page' && /index\.html\?devHost=2/.test(p.url || ''));
  const menu = list.find(p => p.type === 'page' && /index\.html\?menu=1/.test(p.url || ''));
  const chrome = list.find(p => p.type === 'page' && /chrome\.html/.test(p.url || ''));
  const detached = list.find(p => p.type === 'page' && /detached\.html/.test(p.url || ''));
  const p = kind === 'menu' ? menu : kind === 'chrome' ? chrome : kind === 'host2' ? host2 : kind === 'detached' ? detached : main;
  if (!p) throw new Error('page not found: ' + kind);
  return p;
}
async function openPage(kind) {
  const p = await pick(kind);
  const cli = connect(p.webSocketDebuggerUrl);
  await cli.ready;
  await cli.call('Runtime.enable', {});
  const evaluate = async (expression) => {
    const r = await cli.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text;
      throw new Error('EVAL_ERROR: ' + d);
    }
    return r.result.value;
  };
  return { cli, evaluate, url: p.url };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = { openPage, sleep, pages };

if (require.main === module) {
  (async () => {
    const cmd = process.argv[2];
    if (cmd === 'list') {
      const list = await pages();
      console.log(JSON.stringify(list.map(p => ({ type: p.type, title: p.title, url: p.url })), null, 2));
      return;
    }
    if (cmd === 'eval') {
      const pg = await openPage(process.argv[3] || 'main');
      const v = await pg.evaluate(process.argv[4]);
      console.log(JSON.stringify(v === undefined ? null : v));
      pg.cli.close();
      return;
    }
    if (cmd === 'shot') {
      const pg = await openPage(process.argv[3] || 'main');
      const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(process.argv[4], Buffer.from(r.data, 'base64'));
      console.log('saved ' + process.argv[4]);
      pg.cli.close();
      return;
    }
    console.error('unknown cmd');
    process.exit(1);
  })().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
}
