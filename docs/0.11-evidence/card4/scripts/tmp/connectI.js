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
  for (let i = 0; i < 60; i++) {
    const s = [...VIDEO.sessions.values()].find(x => x.tabId === 2);
    if (s && s.status && s.status.ready) break;
    await sl(500);
  }
  await sl(500);
  return JSON.stringify({
    tabs: S.tabs.map(t => ({ id: t.id, name: t.name, dev: t.dev, mode: t.mode })), active: S.active, view: S.view, remote: !!S.remote,
    sessions: [...VIDEO.sessions.values()].map(s => ({ tabId: s.tabId, key: s.key, budget: s.budget, reqBps: s.req && s.req.bitrate, hidden: s.hidden, autoBitrate: s.autoBitrate, lastVisibleBps: s.lastVisibleBps, status: s.status && { ready: s.status.ready, codec: s.status.codec } }))
  });
})()
