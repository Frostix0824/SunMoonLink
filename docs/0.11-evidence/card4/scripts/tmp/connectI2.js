(async () => {
  const sl = ms => new Promise(r => setTimeout(r, ms));
  const el0 = document.querySelector('[data-act=home]');
  if (el0) el0.click();
  await sl(700);
  const el = document.querySelector('[data-act=device][data-id="dev_1798704437590_1"]');
  if (!el) return JSON.stringify({ err: 'no device I el' });
  el.click();
  await sl(700);
  render();
  await sl(500);
  await startStreamFlow(false);
  await sl(1500);
  let s = null;
  for (let i = 0; i < 60; i++) {
    s = [...VIDEO.sessions.values()].find(x => x.tabId !== 1);
    if (s && s.status && s.status.ready) break;
    await sl(500);
  }
  await sl(800);
  return JSON.stringify({
    tabs: S.tabs.map(t => ({ id: t.id, dev: t.dev, onlyView: !!t.onlyView })), active: S.active, view: S.view, remote: !!S.remote,
    sessions: [...VIDEO.sessions.values()].map(s => ({ tabId: s.tabId, key: s.key, hidden: !!s.hidden, budget: s.budget, status: s.status && { ready: s.status.ready } }))
  });
})()
