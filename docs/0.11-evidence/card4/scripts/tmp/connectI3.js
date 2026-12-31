(async () => {
  const sl = ms => new Promise(r => setTimeout(r, ms));
  const d = DEVICES['dev_1798704437590_1'];
  S.cur = d.id; S.view = 'host'; S.screen = null; S.screenInitFor = null; S.screens = []; render();
  let pe = null;
  for (let i = 0; i < 40; i++) {
    pe = peerDisplaysOf(d);
    if (pe && pe.checked) break;
    // 触发/等待读取
    if (pe && !pe.checked && i % 5 === 0) { try { await peerReadDisplays(d); } catch (_) {} }
    await sl(500);
  }
  if (pe && pe.ok && pe.displays && pe.displays[0]) { S.screen = pe.displays[0].deviceId; S.screens = [S.screen]; }
  render();
  await sl(300);
  let err = '';
  try { await startStreamFlow(false); } catch (e) { err = String(e && e.message || e); }
  await sl(1500);
  let s = null;
  for (let i = 0; i < 60; i++) {
    s = [...VIDEO.sessions.values()].find(x => x.tabId !== 1);
    if (s && s.status && s.status.ready) break;
    await sl(500);
  }
  await sl(600);
  return JSON.stringify({
    pe: pe ? { ok: pe.ok, checked: pe.checked, n: (pe.displays || []).length } : null, err,
    tabs: S.tabs.map(t => ({ id: t.id, dev: t.dev, screen: t.screen, onlyView: !!t.onlyView })), active: S.active, view: S.view, remote: !!S.remote,
    sessions: [...VIDEO.sessions.values()].map(x => ({ tabId: x.tabId, key: x.key, hidden: !!x.hidden, budget: x.budget, status: x.status && { ready: x.status.ready } }))
  });
})()
