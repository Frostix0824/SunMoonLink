(async () => {
  const tabsDom = Array.from(document.querySelectorAll('.tab')).map(e => ({
    id: e.dataset.id, on: e.classList.contains('on'),
    text: e.innerText.replace(/\s+/g, ' ').trim(),
    warn: (e.querySelector('.twarn') || {}).textContent || ''
  }));
  const sessions = [...VIDEO.sessions.values()].map(s => ({
    tabId: s.tabId, key: s.key, hidden: !!s.hidden, budget: s.budget, lastVisibleBps: s.lastVisibleBps,
    hiddenBpsApplied: !!s.hiddenBpsApplied, autoBitrate: !!s.autoBitrate, everReady: !!s.everReady,
    status: s.status ? { ready: s.status.ready, pid: s.status.pid, connected: s.status.connected, width: s.status.width, height: s.status.height, fps: s.status.fps, bitrate: s.status.bitrate } : null
  }));
  return JSON.stringify({
    view: S.view, active: S.active, tabs: S.tabs.map(t => ({ id: t.id, dev: t.dev })), tabsDom, sessions,
    reconnecting: [...VIDEO.reconnecting.keys()], linkFail: [...VIDEO.linkFail.entries()], dead: [...VIDEO.dead.keys()]
  });
})()
