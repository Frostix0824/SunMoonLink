(async () => {
  const r = await window.sunmoon.menuWin.open({
    theme: 'dark',
    union: { x: 120, y: 120, w: 220, h: 140 },
    panels: [{ cls: 'rmenu show', html: '<div style="padding:10px;color:#fff">H1ONLY-MENU</div>', rect: { x: 120, y: 120, w: 220, h: 140 } }]
  });
  await new Promise((r) => setTimeout(r, 700));
  return JSON.stringify(r);
})()
