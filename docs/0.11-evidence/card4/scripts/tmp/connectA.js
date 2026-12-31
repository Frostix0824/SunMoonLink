(async () => {
  const sl = ms => new Promise(r => setTimeout(r, ms));
  const dev = Array.from(document.querySelectorAll('[data-act=device]')).find(e => e.dataset.id === 'dev_1798704562356_1');
  if (!dev) return JSON.stringify({ err: 'no device A el', body: document.body.innerText.slice(0, 200) });
  dev.click();
  await sl(800);
  const st0 = { view: S.view, remote: !!S.remote, cur: S.cur };
  await startStreamFlow(false);
  await sl(2500);
  if (!S.tabs.length) { await startStreamFlow(false); await sl(2500); }
  for (let i = 0; i < 60; i++) {
    const s = [...VIDEO.sessions.values()][0];
    if (s && s.status && s.status.ready) break;
    await sl(250);
  }
  const s = [...VIDEO.sessions.values()][0];
  return JSON.stringify({
    st0, tabs: S.tabs.map(t => ({ id: t.id, name: t.name, dev: t.dev, mode: t.mode })), active: S.active, view: S.view, remote: !!S.remote,
    session: s ? { tabId: s.tabId, key: s.key, budget: s.budget, reqBps: s.req && s.req.bitrate, hidden: s.hidden, autoBitrate: s.autoBitrate, lastVisibleBps: s.lastVisibleBps, everReady: s.everReady, status: s.status && { ready: s.status.ready, pid: s.status.pid, codec: s.status.codec } } : null
  });
})()
