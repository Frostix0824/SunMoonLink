/**
 * 0.6.3-D FROSTIX 补验 C1.5 i 第 2 步：仓库 dev 模式（electron .）进 设置 → 本机虚拟屏，
 * 记录该节文案并截图。只操作渲染进程，不改产品代码、不改配置。
 * 用法：node docs/0.6.3-evidence/scripts/0.6.3-D_c15i_devui.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.CDP_PORT || 9333);
const SCREENS = path.join(__dirname, '..', 'screens');
const LOGS = path.join(__dirname, '..', 'logs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method) listeners.forEach((fn) => fn(msg));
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
  return { ready, call, on: (fn) => listeners.push(fn), close: () => ws.close() };
}

(async () => {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const page = list.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || ''));
  if (!page) throw new Error('找不到 index.html 页面');
  const cli = connect(page.webSocketDebuggerUrl);
  await cli.ready;
  await cli.call('Runtime.enable', {});
  await cli.call('Log.enable', {});
  await cli.call('Page.enable', {});

  const consoleErrors = [];
  cli.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      consoleErrors.push('EXCEPTION: ' + (d.exception && d.exception.description || d.text));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push('console.error: ' + m.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' '));
    }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      consoleErrors.push('log.error: ' + m.params.entry.text);
    }
  });

  const evalJs = async (expr) => {
    const r = await cli.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('EVAL_ERROR: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const shot = async (file) => {
    fs.mkdirSync(SCREENS, { recursive: true });
    const r = await cli.call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENS, file), Buffer.from(r.data, 'base64'));
    return file;
  };

  // 等页面脚本就绪
  for (let i = 0; i < 60; i++) {
    const ok = await evalJs("typeof S === 'object' && typeof SET_DEFS === 'object' && !!document.querySelector('[data-act=nav][data-view=settings]')").catch(() => false);
    if (ok) break;
    await sleep(250);
  }
  await sleep(800);

  // 进设置页 → 本机虚拟屏节
  await evalJs("document.querySelector('[data-act=nav][data-view=settings]').click(); 1");
  await sleep(600);
  await evalJs("document.querySelector('[data-act=setnav][data-k=hostvdd]').click(); 1");
  let hostVdd = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    hostVdd = await evalJs("S.hostVdd");
    if (hostVdd) break;
  }
  await sleep(600);

  const vddSection = await evalJs(`(()=>{
    const page = document.querySelector('.set-page');
    const panel = page.querySelector('.panel');
    return {
      set:S.set, hostVdd:S.hostVdd,
      h1:(page.querySelector('h1')||{}).textContent||'',
      sd:(page.querySelector('.sd')||{}).textContent||'',
      panelText:(panel.textContent||'').trim(),
      rows:[...panel.querySelectorAll('.row')].map(r=>({t:(r.querySelector('.t')||{}).textContent||'', d:(r.querySelector('.d')||{}).textContent||''})),
      counts:{ buttons:panel.querySelectorAll('button').length, selects:panel.querySelectorAll('select').length, switches:panel.querySelectorAll('.switch').length, inputs:panel.querySelectorAll('input').length, rows:panel.querySelectorAll('.row').length },
      navActive:(document.querySelector('[data-act=setnav].on')||{}).dataset ? document.querySelector('[data-act=setnav].on').dataset.k : ''
    };
  })()`);
  const shotFile = await shot('0.6.3-D_c15i_FROSTIX_dev_hostvdd.png');
  const errorsEnd = consoleErrors.slice();

  const panelText = vddSection.panelText || '';
  const checks = {
    shows_not_found: panelText.includes('未检测到虚拟屏驱动'),
    shows_external: panelText.includes('外部安装'),
    shows_ours: panelText.includes('本程序安装'),
    shows_read_error: panelText.includes('无法读取'),
    hostVdd_present_false: !!(hostVdd && hostVdd.ok === true && hostVdd.present === false),
  };
  const report = { at: new Date().toISOString(), page: page.url, checks, hostVdd, vddSection, shotFile, errorsEnd };
  fs.mkdirSync(LOGS, { recursive: true });
  fs.writeFileSync(path.join(LOGS, '0.6.3-D_c15i_devui.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 1));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });