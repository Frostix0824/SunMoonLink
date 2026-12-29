/**
 * 0.6.3-C1.5 客户端界面取证（dev 模式 Electron，只操作渲染进程，不改产品代码）。
 * 用法：node docs/0.6.3-evidence/scripts/verify_ui_c1_5.js
 *   1) 重载页面，采集加载期控制台报错；
 *   2) 进 设置 → 本机虚拟屏，抓该节标题/副标题/正文与 DOM，并截图；
 *   3) 核对 17 个设置节：导航项数、顺序（hostvdd 在 video 之后 audio 之前）、逐节点击；
 *   4) 开关与下拉各操作一次并还原；滚动测试；全程控制台零报错。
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
  const consoleWarnings = [];
  let loaded = false;
  cli.on((m) => {
    if (m.method === 'Page.loadEventFired') loaded = true;
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      consoleErrors.push('EXCEPTION: ' + (d.exception && d.exception.description || d.text));
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = m.params.type;
      const text = m.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      if (t === 'error') consoleErrors.push('console.error: ' + text);
      if (t === 'warning') consoleWarnings.push(text);
    }
    if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      if (e.level === 'error') consoleErrors.push('log.error: ' + e.text + (e.url ? ' @' + e.url : ''));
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
  const clickRect = async (rx, ry) => {
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rx, y: ry });
    await cli.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: rx, y: ry, button: 'left', clickCount: 1 });
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rx, y: ry, button: 'left', clickCount: 1 });
  };

  loaded = false;
  await cli.call('Page.reload', { ignoreCache: true });
  for (let i = 0; i < 80 && !loaded; i++) await sleep(100);
  await sleep(2200);
  const errorsAtLoad = consoleErrors.slice();

  await evalJs("document.querySelector('[data-act=nav][data-view=settings]').click(); 1");
  await sleep(600);

  const setOrderInfo = await evalJs("({len:SET_ORDER.length, order:SET_ORDER.slice(), defs:Object.keys(SET_DEFS), hostvddTitle:SET_DEFS.hostvdd && SET_DEFS.hostvdd.n, hostvddDesc:SET_DEFS.hostvdd && SET_DEFS.hostvdd.d})");

  // 进「本机虚拟屏」节（点击导航项），等异步取值回填
  await evalJs("document.querySelector('[data-act=setnav][data-k=hostvdd]').click(); 1");
  let hostVdd = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    hostVdd = await evalJs("S.hostVdd");
    if (hostVdd) break;
  }
  await sleep(500);
  const vddSection = await evalJs(`(()=>{
    const R = el => { const r = el.getBoundingClientRect(); return {x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1)}; };
    const page = document.querySelector('.set-page');
    const panel = page.querySelector('.panel');
    return {
      set:S.set, hostVdd:S.hostVdd,
      h1:(page.querySelector('h1')||{}).textContent||'',
      sd:(page.querySelector('.sd')||{}).textContent||'',
      panelText:(panel.textContent||'').trim(),
      rows:[...panel.querySelectorAll('.row')].map(r=>({t:(r.querySelector('.t')||{}).textContent||'', d:(r.querySelector('.d')||{}).textContent||''})),
      counts:{ buttons:panel.querySelectorAll('button').length, selects:panel.querySelectorAll('select').length, switches:panel.querySelectorAll('.switch').length, inputs:panel.querySelectorAll('input').length, rows:panel.querySelectorAll('.row').length },
      navActive:(document.querySelector('[data-act=setnav].on')||{}).dataset ? document.querySelector('[data-act=setnav].on').dataset.k : '',
      panelRect:R(panel), pageRect:R(page)
    };
  })()`);
  const shotHostVdd = await shot('0.6.3-C1.5_hostvdd_FROSTIX.png');
  const errorsAfterHostVdd = consoleErrors.slice();

  // 遍历全部设置节
  const sections = await evalJs(`(async()=>{
    const ks=[...document.querySelectorAll('[data-act=setnav]')].map(e=>e.dataset.k);
    const out=[];
    for(const k of ks){
      document.querySelector('[data-act=setnav][data-k="'+k+'"]').click();
      await new Promise(r=>setTimeout(r,260));
      const page=document.querySelector('.set-page');
      out.push({k, set:S.set, h1:page?((page.querySelector('h1')||{}).textContent||''):'', rows:document.querySelectorAll('.panel .row').length, switches:document.querySelectorAll('.panel .switch').length, selects:document.querySelectorAll('.panel select').length});
    }
    return {navCount:ks.length, ks, out};
  })()`);

  // 滚动测试：在「常规」节找可滚动容器（没有就试 video 节）
  const scrollTest = await evalJs(`(async()=>{
    const out=[];
    for(const k of ['general','video']){
      document.querySelector('[data-act=setnav][data-k="'+k+'"]').click();
      await new Promise(r=>setTimeout(r,300));
      const sc=[document.querySelector('.set-page')||document, ...document.querySelectorAll('.set-page, .set-page *')].find(e=>e.scrollHeight>e.clientHeight+20 && /auto|scroll/.test(getComputedStyle(e).overflowY));
      if(sc){ const z0=sc.scrollTop; sc.scrollTop=0; await new Promise(r=>setTimeout(r,100)); const before=sc.scrollTop; sc.scrollTop=Math.min(200, sc.scrollHeight-sc.clientHeight); await new Promise(r=>setTimeout(r,200)); const after=sc.scrollTop; sc.scrollTop=z0; out.push({k, cls:sc.tagName+'.'+sc.className, scrollHeight:sc.scrollHeight, clientHeight:sc.clientHeight, at0:before, after, moved:after>before}); }
      else out.push({k, found:false, scrollHeight:(document.querySelector('.set-page')||{}).scrollHeight, innerHeight:window.innerHeight});
    }
    return out;
  })()`);

  // 开关测试：常规节第一个开关，真实鼠标点两次（改回原值）
  await evalJs("document.querySelector('[data-act=setnav][data-k=general]').click(); 1");
  await sleep(400);
  const swInfo = await evalJs(`(()=>{const b=document.querySelector('.panel button.switch'); if(!b) return null; const r=b.getBoundingClientRect(); return {rect:{x:r.x+r.width/2,y:r.y+r.height/2}, cls:b.className, act:b.dataset.act, key:b.dataset.key};})()`);
  let swTest = null;
  if (swInfo) {
    await clickRect(swInfo.rect.x, swInfo.rect.y);
    await sleep(350);
    const after1 = await evalJs(`(()=>{const b=document.querySelector('.panel button.switch'); return {cls:b?b.className:'', tg:(S.tg&&S.tg[${JSON.stringify(swInfo.key)}])};})()`);
    await clickRect(swInfo.rect.x, swInfo.rect.y);
    await sleep(350);
    const after2 = await evalJs(`(()=>{const b=document.querySelector('.panel button.switch'); return {cls:b?b.className:'', tg:(S.tg&&S.tg[${JSON.stringify(swInfo.key)}])};})()`);
    swTest = { before: swInfo, after1, after2, changed: after1.cls !== swInfo.cls, restored: after2.cls === swInfo.cls };
  }

  // 下拉测试：视频节 data-opt=fpsSel（或 res），改一次再还原
  await evalJs("document.querySelector('[data-act=setnav][data-k=video]').click(); 1");
  await sleep(450);
  const selTest = await evalJs(`(async()=>{
    const s=document.querySelector('.panel select[data-opt]');
    if(!s) return null;
    const key=s.dataset.opt, orig=s.value;
    const cand=[...s.options].filter(o=>!o.disabled && o.value!==orig);
    if(!cand.length) return {key, orig, skipped:'no alternative option'};
    const pick=cand[0].value;
    s.value=pick; s.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise(r=>setTimeout(r,350));
    const changedVal=opt(key,'__none__');
    const s2=document.querySelector('.panel select[data-opt="'+key+'"]')||document.querySelector('.panel select[data-opt]');
    s2.value=orig; s2.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise(r=>setTimeout(r,350));
    return {key, orig, pick, afterChange:changedVal, changed:changedVal===pick, restored:opt(key,'__none__')===orig};
  })()`);

  // 最后回到 hostvdd 截一张（收尾）
  await evalJs("document.querySelector('[data-act=setnav][data-k=hostvdd]').click(); 1");
  await sleep(700);
  const back = await evalJs("({set:S.set, text:(document.querySelector('.panel')||{}).textContent||'', hostVdd:S.hostVdd})");
  const errorsEnd = consoleErrors.slice();

  const report = { at: new Date().toISOString(), page: page.url, errorsAtLoad, errorsAfterHostVdd, errorsEnd, consoleWarnings, setOrderInfo, hostVdd, vddSection, shotHostVdd, sections, scrollTest, swTest, selTest, back };
  fs.mkdirSync(LOGS, { recursive: true });
  fs.writeFileSync(path.join(LOGS, 'ui_check_0.6.3-C1.5.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ errorsAtLoad, errorsAfterHostVdd, errorsEnd, consoleWarnings, setOrderInfo, hostVdd, vddSection, shotHostVdd, sections, scrollTest, swTest, selTest, back }, null, 1));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });
