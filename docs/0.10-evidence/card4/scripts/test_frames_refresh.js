/**
 * 0.10 卡4 验收 1/2（窗口模式）：点 #rFps 打开 menuWin 帧明细，连续截 2 张（间隔 ≥0.5s），
 * 记录两次的面板 DOM rect（位置+大小）与面板内数值文本，证明数值刷新且位置大小不动。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { openPage, sleep } = require('./ev.js');

const DIR = path.resolve(__dirname, '..');
const SHOT = path.join(__dirname, 'shot.ps1');
function osShot(out) {
  const r = spawnSync('pwsh', ['-NoProfile', '-File', SHOT, '-Out', out], { encoding: 'utf8' });
  return (r.stdout || '').trim();
}
async function panelSnap(main, menu) {
  const mainState = JSON.parse(await main.evaluate(`JSON.stringify({
    kind: menuWinKind, key: framesPanelKey, timer: !!framesPanelTimer,
    time: document.getElementById('rTime').textContent,
    rFps: document.getElementById('rFps').textContent
  })`));
  const menuState = JSON.parse(await menu.evaluate(`(()=>{
    const pop = document.querySelector('#menuHost .frpop');
    const r = pop ? pop.getBoundingClientRect() : null;
    const fields = {};
    document.querySelectorAll('#menuHost .frpop [data-fv]').forEach(el=>{ fields[el.dataset.fv] = el.textContent; });
    return JSON.stringify({ rect: r ? {x:r.x,y:r.y,w:r.width,h:r.height} : null,
      win: { sx: window.screenX, sy: window.screenY, ow: window.outerWidth, oh: window.outerHeight, dpr: window.devicePixelRatio },
      fields });
  })()`));
  return { main: mainState, menu: menuState };
}
(async () => {
  const main = await openPage('main');
  const menu = await openPage('menu');
  if (await main.evaluate('menuWinKind')) { await main.evaluate('closeMenuOverlay()'); await sleep(300); }
  const trigger = await main.evaluate(`(()=>{ const el = document.getElementById('rFps'); el.click(); return true; })()`);
  await sleep(450);
  const s1pre = await panelSnap(main, menu);
  const shot1 = path.join(DIR, 'screens', '04a_frames_window_refresh_t1.png');
  const out1 = osShot(shot1);
  const s1 = await panelSnap(main, menu);
  // 等数值刷新（最多 4 秒，找 fps1/head 变化）
  let s2pre = null;
  for (let i = 0; i < 40; i++) {
    await sleep(120);
    s2pre = await panelSnap(main, menu);
    const a = JSON.stringify(s1pre.menu.fields), b = JSON.stringify(s2pre.menu.fields);
    if (a !== b) break;
  }
  const shot2 = path.join(DIR, 'screens', '04b_frames_window_refresh_t2.png');
  const out2 = osShot(shot2);
  const s2 = await panelSnap(main, menu);
  const res = {
    trigger, shot1: { path: shot1, stdout: out1, snapBefore: s1pre, snapAfter: s1 },
    shot2: { path: shot2, stdout: out2, snapBefore: s2pre, snapAfter: s2 },
    rectSame: JSON.stringify(s1.menu.rect) === JSON.stringify(s2.menu.rect),
    winSame: JSON.stringify(s1.menu.win) === JSON.stringify(s2.menu.win),
    fieldsSame: JSON.stringify(s1.menu.fields) === JSON.stringify(s2.menu.fields),
    fields1: s1.menu.fields, fields2: s2.menu.fields,
    rect1: s1.menu.rect, rect2: s2.menu.rect
  };
  fs.writeFileSync(path.join(DIR, 'logs', 'frames_refresh_window.json'), JSON.stringify(res, null, 2));
  console.log(JSON.stringify({ rectSame: res.rectSame, winSame: res.winSame, fieldsSame: res.fieldsSame, rect1: res.rect1, rect2: res.rect2, fields1: res.fields1, fields2: res.fields2, out1, out2 }, null, 2));
  main.cli.close(); menu.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
