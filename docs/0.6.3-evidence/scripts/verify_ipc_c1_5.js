/**
 * 0.6.3-C1.5 IPC 只读核对（dev 模式 Electron，只读不改任何状态）：
 *   1) 从渲染进程直接调 window.sunmoon.renderer.vddHostRecord()，打印返回值；
 *   2) 与本机 reg query "HKLM\SOFTWARE\SunMoonLink\Vdd" /reg:64 结果对照 present/source/deviceInstanceId；
 *   3) 读不到时：临时把主进程 process.env.SystemRoot 指到一个不存在的目录（只改主进程内存里的环境变量，
 *      不写注册表、不删键、测完立即还原），再调一次，确认返回 {ok:false, reason} 且不抛异常（Promise 正常 resolve）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const LOGS = path.join(__dirname, '..', 'logs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    const id2 = ++id;
    pending.set(id2, { resolve, reject });
    ws.send(JSON.stringify({ id: id2, method, params }));
  });
  return { ready, call, close: () => ws.close() };
}

(async () => {
  // 1) reg query 基线
  let regRaw = '', regExit = 0;
  try {
    regRaw = cp.execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe'),
      ['query', 'HKLM\\SOFTWARE\\SunMoonLink\\Vdd', '/reg:64'], { encoding: 'utf8' });
  } catch (e) {
    regExit = e.status;
    regRaw = String(e.stdout || '') + String(e.stderr || '');
  }
  const rv = {};
  if (regExit === 0) {
    for (const line of regRaw.split(/\r?\n/)) {
      const m = /^\s+(\S.*?)\s+(REG_[A-Z_]+)\s*(.*)$/.exec(line);
      if (m) rv[m[1].trim().toLowerCase()] = m[3].trim();
    }
  }
  const regExpect = regExit !== 0 ? { present: false } : {
    present: true,
    source: (rv['source'] || '').toLowerCase() === 'external' ? 'external' : 'ours',
    deviceInstanceId: rv['deviceinstanceid'] || '',
    stage: rv['stage'] || ''
  };

  // 2) 渲染进程调用
  const pages = await (await fetch('http://127.0.0.1:9333/json/list')).json();
  const page = pages.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || ''));
  if (!page) throw new Error('找不到 index.html 页面');
  const rc = connect(page.webSocketDebuggerUrl);
  await rc.ready;
  const evalRenderer = async (expr) => {
    const r = await rc.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) return { __evalException: (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text };
    return r.result.value;
  };
  const callApi = () => evalRenderer("window.sunmoon.renderer.vddHostRecord().then(r=>({resolved:true,r})).catch(e=>({resolved:false,err:String((e&&e.message)||e)}))");

  const normal = await callApi();

  // 3) 读不到时（SystemRoot 指向不存在目录，只改主进程内存环境变量）
  const mains = await (await fetch('http://127.0.0.1:9229/json/list')).json();
  const main = mains.find((p) => p.type === 'node') || mains[0];
  if (!main) throw new Error('找不到主进程 inspector');
  const mc = connect(main.webSocketDebuggerUrl);
  await mc.ready;
  const evalMain = async (expr) => {
    const r = await mc.call('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (r.exceptionDetails) throw new Error('MAIN_EVAL: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  };
  const origSysRoot = await evalMain('process.env.SystemRoot');
  let failPath = null;
  try {
    await evalMain("process.env.SystemRoot='C:\\\\__c15_no_such_root__'; 1");
    await sleep(200);
    const bad = await callApi();
    failPath = { injectedSystemRoot: 'C:\\\\__c15_no_such_root__', callResult: bad };
  } finally {
    await evalMain('process.env.SystemRoot=' + JSON.stringify(origSysRoot));
    mc.close();
  }
  await sleep(200);
  const afterRestore = await callApi();
  rc.close();

  const compare = {
    presentMatch: (normal.r && normal.r.present) === regExpect.present,
    sourceMatch: (normal.r && normal.r.source) === regExpect.source,
    deviceInstanceIdMatch: (normal.r && normal.r.deviceInstanceId) === regExpect.deviceInstanceId
  };
  const report = { at: new Date().toISOString(), regQuery: { exit: regExit, raw: regRaw, parsed: rv, expect: regExpect }, normalCall: normal, compare, failPath, afterRestore, origSysRoot };
  fs.mkdirSync(LOGS, { recursive: true });
  fs.writeFileSync(path.join(LOGS, 'ipc_check_0.6.3-C1.5.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  const pass = normal.resolved && normal.r && normal.r.ok === true && normal.r.present === true &&
    compare.presentMatch && compare.sourceMatch && compare.deviceInstanceIdMatch &&
    failPath && failPath.callResult && failPath.callResult.resolved === true && failPath.callResult.r && failPath.callResult.r.ok === false && !!failPath.callResult.r.reason &&
    afterRestore.resolved && afterRestore.r && afterRestore.r.ok === true && afterRestore.r.deviceInstanceId === normal.r.deviceInstanceId;
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });
