/**
 * 收尾：把界面下拉切回「自动」（本机 conf 已经是 nvenc，所以这步不该重启服务），
 * 顺便确认 applyEncFamily 的 auto 路径也走通、并把 config.json 的 encFamily 复原成 auto。
 */
'use strict';

const PORT = Number(process.argv[2] || 9333);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((p) => p.type === 'page' && /SunMoonLink/.test(p.title));
  if (!page) throw new Error('找不到页面');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const call = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })).result.value;

  await evalJs("S.view='settings'; S.set='video'; render(); 'ok'");
  await sleep(400);
  await evalJs(`
    (function(){
      const sel = document.querySelector('select[data-encfamily]');
      sel.value = 'auto';
      sel.dispatchEvent(new Event('change', { bubbles:true }));
      return sel.value;
    })()`);
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    if (!(await evalJs('!!S.encApplying'))) break;
  }
  await sleep(800);
  console.log(JSON.stringify({
    encFamily: await evalJs('S.encFamily'),
    selectValue: await evalJs("document.querySelector('select[data-encfamily]').value"),
    encNow: await evalJs('JSON.parse(JSON.stringify(S.encNow))')
  }, null, 2));
  ws.close();
  process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
