/**
 * 0.6.3-A2 evidence helper: dispatch a renderer-level key event through CDP Input.dispatchKeyEvent.
 * Usage: node send_cdp_key.js <key> <code> <vk> [modifiers=0]
 *   modifiers bitmask: Alt=1, Ctrl=2, Meta=4, Shift=8 (CDP spec)
 * (used where the OS intercepts the physical key, e.g. Ctrl+Alt+Del — Winlogon SAS;
 *  and for Ctrl+Alt+F while the app's globalShortcut grabs it before the page sees it)
 */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
const [key, code, vkStr, modStr] = process.argv.slice(2);
const vk = Number(vkStr || 0), modifiers = Number(modStr || 0);
(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pg = list.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || ''));
  if (!pg) throw new Error('page not found');
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const call = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const base = { key, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await new Promise((r) => setTimeout(r, 60));
  await call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  console.log(`sent CDP rawKeyDown+keyUp key=${key} code=${code} vk=${vk} modifiers=${modifiers}`);
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });