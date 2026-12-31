/** 卡8 阶段2：窗口模式 帧明细/右键面板/功能→状态栏同步/菜单开关×10 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const { openPage } = require('./ev.js');
const CW = 680, CH = 293; // 主窗客户区屏幕原点（winclient.ps1 实测，p2 开头会再核一次）

async function mainRect(sel) {
  const r = await L.ev('main', `(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),cls:e.className,vis:getComputedStyle(e).display};})()`);
  if (!r) return null;
  return { ...r, sx: CW + r.x + Math.round(r.w / 2), sy: CH + r.y + Math.round(r.h / 2) };
}
async function menuInfo() {
  try {
    return await L.ev('menu', `(()=>{const d=document.body;const b=document.body.firstElementChild?document.body.firstElementChild.getBoundingClientRect():null;return {sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,txt:(d.innerText||'').slice(0,600),len:(d.innerHTML||'').length,rects:[...document.querySelectorAll('[data-k]')].map(e=>{const r=e.getBoundingClientRect();return {k:e.dataset.k,cls:e.className,r:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]}}),vis:(getComputedStyle(d.querySelector('.rmenu,.rsub,.frpop,.wrap,#root')||d.body||d)||{}).display};})()`);
  } catch (e) { return { err: String(e && e.message || e) }; }
}
async function pageShot(kind, file) {
  const pg = await openPage(kind);
  try { const r = await pg.cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); } finally { pg.cli.close(); }
}
function corePid() { try { return require('node:child_process').execSync(`pwsh -NoProfile -Command "(Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | Select-Object -First 1).Id"`, { encoding: 'utf8' }).trim(); } catch { return ''; } }

(async () => {
  const res = { winclient: L.ps('winclient.ps1'), base: null, frames: null, stat: null, sync: null, loop: [] };
  res.pid0 = corePid();
  const mainBase = await L.ev('main', `(()=>{const r=e=>{const b=e.getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}};return {full:S.full,disp:S.rd.dispMode,inner:[innerWidth,innerHeight],screen:[screenX,screenY],rstat:r(document.querySelector('#remote .rstat')),rFps:r(document.getElementById('rFps')),rMerge:r(document.getElementById('rMerge')),slot:r(slotElOf(1)),statHz:S.rd.statHz,statFields:S.rd.statFields,prompt:currentPrompt()};})()`);
  res.base = mainBase;
  console.log('BASE', JSON.stringify(mainBase));

  // ---------- 1) 窗口模式 帧明细（真点 #rFps） ----------
  {
    const rf = await mainRect('#rFps');
    L.click(rf.sx, rf.sy); await L.sleep(700);
    const st = await L.ev('main', `JSON.stringify({menuWinKind,menu:S.menu})`);
    const mi = await menuInfo();
    L.shot('51_frames_window.png', true); L.shot('51b_frames_menu_cdp.png', false);
    await pageShot('menu', path.join(L.SCR, '51c_frames_menu_page.png'));
    const zo = L.zorder('c2_01_frames_window_zorder.txt');
    res.frames = { clickAt: [rf.sx, rf.sy], state: st, menu: mi, zorderTop: zo.split('\n').slice(0, 14), log: L.t07tail(4) };
    console.log('FRAMES state', st, 'menuTxt', mi.txt && mi.txt.replace(/\n/g, ' | ').slice(0, 200), 'rects', JSON.stringify(mi.rects && mi.rects.slice(0, 6)));
    L.esc(); await L.sleep(400);
    res.frames.closed = await L.ev('main', `JSON.stringify({menuWinKind,menu:S.menu})`);
    console.log('FRAMES closed', res.frames.closed);
  }

  // ---------- 2) 窗口模式 右键状态栏设置面板 + 延迟勾选 + 功能→状态栏同步 ----------
  {
    const bar = await mainRect('#remote .rstat');
    L.rclick(bar.sx, bar.sy); await L.sleep(700);
    const st = await L.ev('main', `JSON.stringify({menuWinKind,menu:S.menu,statFields:S.rd.statFields})`);
    const mi = await menuInfo();
    L.shot('52_stat_window_panel.png', true);
    await pageShot('menu', path.join(L.SCR, '52b_stat_panel_page.png'));
    const zo = L.zorder('c2_02_stat_window_zorder.txt');
    res.stat = { rclickAt: [bar.sx, bar.sy], state: st, menu: mi, zorderTop: zo.split('\n').slice(0, 14), log: L.t07tail(4) };
    console.log('STAT state', st, 'menuTxt', mi.txt && mi.txt.replace(/\n/g, ' | ').slice(0, 260));
    // 真点面板里的「延迟」勾选框（menu 窗坐标 = 窗内元素 rect + screenX/Y）
    const lat = mi.rects.find(x => x.k === '@statFields.latency');
    const tx = mi.sx + lat.r[0] + Math.round(lat.r[2] / 2), ty = mi.sy + lat.r[1] + Math.round(lat.r[3] / 2);
    L.click(tx, ty); await L.sleep(500);
    const after = await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,menuWinKind})`);
    const mi2 = await menuInfo();
    const lat2 = mi2.rects.find(x => x.k === '@statFields.latency');
    L.shot('53_stat_latency_on_window.png', true);
    res.stat.toggleLatency = { clickAt: [tx, ty], after, menuBtnClass: lat2 && lat2.cls };
    console.log('STAT toggle latency ->', JSON.stringify(res.stat.toggleLatency));
    L.esc(); await L.sleep(500);
    console.log('STAT closed', await L.ev('main', `JSON.stringify({menuWinKind,menu:S.menu})`));
  }
  // 功能 → 状态栏 子菜单：同一份 S.rd.statFields
  {
    const tools = await mainRect('[data-act="rmenu"][data-m="tools"]');
    L.click(tools.sx, tools.sy); await L.sleep(600);
    let mi = await menuInfo();
    const item = await L.ev('menu', `(()=>{const els=[...document.querySelectorAll('button,div,span')].filter(e=>e.children.length===0&&(e.textContent||'').trim()==='状态栏'); if(!els.length) return null; const e=els[0]; const b=e.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY};})()`);
    console.log('TOOLS menu', mi.txt && mi.txt.replace(/\n/g, ' | ').slice(0, 160), 'statTab', JSON.stringify(item));
    if (item) {
      L.click(item.sx + item.x + Math.round(item.w / 2), item.sy + item.y + Math.round(item.h / 2)); await L.sleep(700);
      const mi3 = await menuInfo();
      const lat3 = mi3.rects && mi3.rects.find(x => x.k === '@statFields.latency');
      L.shot('54_tools_stat_sync_window.png', true);
      await pageShot('menu', path.join(L.SCR, '54b_tools_stat_menu_page.png'));
      res.sync = { toolsClick: [tools.sx, tools.sy], subTxt: mi3.txt && mi3.txt.replace(/\n/g, ' | ').slice(0, 300), latencyBtnClass: lat3 && lat3.cls, state: await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,menu:S.menu,menu2:S.menu2})`) };
      console.log('SYNC submenu latency class', lat3 && lat3.cls, res.sync.state);
      // 在 功能→状态栏 里再点一次延迟：关回去
      if (lat3) {
        const bx = mi3.sx + lat3.r[0] + Math.round(lat3.r[2] / 2), by = mi3.sy + lat3.r[1] + Math.round(lat3.r[3] / 2);
        L.click(bx, by); await L.sleep(500);
        res.sync.toggleOff = await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency})`);
        console.log('SYNC toggle off ->', res.sync.toggleOff);
      }
    }
    L.esc(); await L.sleep(300); L.esc(); await L.sleep(500);
    const closed = await L.ev('main', `JSON.stringify({menu:S.menu,menu2:S.menu2,menuWinKind})`);
    console.log('TOOLS closed', closed);
    if (res.sync) res.sync.closed = closed;
  }

  // ---------- 3) 菜单开关 10 次：页内无残留、每次重绘完整 ----------
  for (let i = 1; i <= 10; i++) {
    const q = await mainRect('[data-act="rmenu"][data-m="quality"]');
    L.click(q.sx, q.sy); await L.sleep(400);
    const openMain = JSON.parse(await L.ev('main', `JSON.stringify({menu:S.menu,menuWinKind})`));
    const mi = await menuInfo();
    const shotFile = `c6_menu_iter${String(i).padStart(2, '0')}.png`;
    try { await pageShot('menu', path.join(L.SCR, shotFile)); } catch (e) {}
    const items = (mi.txt || '').split('\n').filter(x => x.trim()).length;
    L.esc(); await L.sleep(350);
    const closeMain = JSON.parse(await L.ev('main', `JSON.stringify({menu:S.menu,menuWinKind,leftover:[...document.querySelectorAll('.rmenu,.rsub,.frpop,[id^=rmenu]')].filter(e=>{if(e.id==='statPanelSrc')return false;const b=e.getBoundingClientRect();const cs=getComputedStyle(e);return b.width>1&&b.height>1&&cs.display!=='none'&&cs.visibility!=='hidden';}).length,pageLen:document.body.innerHTML.length})`));
    res.loop.push({ i, openMain, menuLen: mi.len, menuTxtLen: (mi.txt || '').length, items, shot: shotFile, closeMain });
    console.log(`ITER ${i}`, JSON.stringify({ openMain, menuLen: mi.len, items, closeMain: { menu: closeMain.menu, mwk: closeMain.menuWinKind, leftover: closeMain.leftover } }));
  }
  res.pid1 = corePid();
  fs.writeFileSync(path.join(L.LOG, 'p2_window_result.json'), JSON.stringify(res, null, 2));
  console.log('DONE p2 pid0', res.pid0, 'pid1', res.pid1);
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
