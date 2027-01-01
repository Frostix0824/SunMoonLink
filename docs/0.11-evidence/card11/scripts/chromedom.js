'use strict';
// 用法：node chromedom.js <查哪扇: main|det> "<js 表达式>"
//   main = 取 __chromeState().iw 最大的那扇（主窗浮层，全屏时 2560x1440 / 窗口态 1200x672）
//   det  = 取 __chromeState().slotKey 以 tab 开头且 iw 最小/排除最大... —— 简单起见：打印两扇的 (slotKey,iw,ih) 与表达式结果
(async () => {
  const expr = process.argv[2] || 'JSON.stringify(window.__chromeState && window.__chromeState())';
  const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
  for (const p of list.filter(x => /chrome\.html/.test(x.url || ''))) {
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    let id = 0; const pend = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
    const call = (method, params) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
    const st = await call('Runtime.evaluate', { expression: 'JSON.stringify(window.__chromeState?window.__chromeState():null)', returnByValue: true });
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    ws.close();
    let s = null; try { s = JSON.parse(st.result.value); } catch (_) {}
    const tag = s ? `[chrome slotKey=${s.slotKey} iw=${s.iw} ih=${s.ih}]` : '[chrome ?]';
    console.log(tag + ' ' + (r.exceptionDetails ? 'ERR ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text) : (r.result && r.result.value)));
  }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
