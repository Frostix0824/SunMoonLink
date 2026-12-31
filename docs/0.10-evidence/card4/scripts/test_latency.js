/**
 * 0.10 卡4 验收 7：延迟字段真读数对照。
 * 1) 正常网络：勾上延迟字段，记录界面 #rLat 文本/悬停说明 + 对应 core VSTAT 原文（含 host=avg/p95/max）+ OS 截图。
 * 2) 同段大流量拥塞：UDP 压测约 1Gbps 链路跑 15 秒（目标 192.168.31.178:9，非串流端口），拥塞窗口内再采一组界面+VSTAT+截图。
 * 3) 结束时把延迟字段恢复默认不勾。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { openPage, sleep } = require('./ev.js');

const DIR = path.resolve(__dirname, '..');
const CORE_BUILD = 'D:/dev/SunMoonLink/core/build';
const SHOT = path.join(__dirname, 'shot.ps1');
function latestCoreLog() {
  const files = fs.readdirSync(CORE_BUILD).filter(f => /^stream-ui\.tab\d+\.log$/.test(f))
    .map(f => ({ f, full: path.join(CORE_BUILD, f), mtime: fs.statSync(path.join(CORE_BUILD, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return files.length ? files[0].full : null;
}
function lastVstat() {
  const log = latestCoreLog();
  if (!log) return null;
  const lines = fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(l => /^VSTAT recv=/.test(l));
  return { file: log, line: lines.length ? lines[lines.length - 1] : null };
}
function parseVstat(line) {
  if (!line) return null;
  const m = /host=(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/.exec(line);
  const a = /au=(\d+)/.exec(line), fr = /fr=(\d+)/.exec(line);
  return m ? { hostAvg: Number(m[1]), hostP95: Number(m[2]), hostMax: Number(m[3]), au: a ? Number(a[1]) : null, fr: fr ? Number(fr[1]) : null } : null;
}
function osShot(out) {
  return (spawnSync('pwsh', ['-NoProfile', '-File', SHOT, '-Out', out], { encoding: 'utf8' }).stdout || '').trim();
}
(async () => {
  const main = await openPage('main');
  const menu = await openPage('menu');
  // 确保右键面板打开并勾上延迟
  let kind = await main.evaluate('menuWinKind');
  if (kind !== 'stat') {
    if (kind) { await main.evaluate('closeMenuOverlay()'); await sleep(250); }
    await main.evaluate(`(()=>{const bar=document.querySelector('#remote .rstat'); const r=bar.getBoundingClientRect();
      bar.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10,button:2})); return true;})()`);
    await sleep(500);
  }
  const wasOn = JSON.parse(await main.evaluate('JSON.stringify({on:!!S.rd.statFields.latency})')).on;
  if (!wasOn) {
    await menu.evaluate(`document.querySelector('#menuHost [data-k="@statFields.latency"]').click(); 'on'`);
    await sleep(500);
  }
  // 关面板（Esc 主窗）
  await main.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); 'closed'`);
  await sleep(1500);
  const ui = async () => JSON.parse(await main.evaluate(`JSON.stringify({
    lat: document.getElementById('rLat').textContent,
    latTitle: document.getElementById('rLat').title,
    latVisible: getComputedStyle(document.querySelector('#remote .rstat .cf[data-sf="latency"]')).display !== 'none',
    hostAvg: curFrames() && curFrames().hostAvg,
    fps: document.getElementById('rFps').textContent,
    at: new Date().toISOString()
  })`));
  // 正常组
  let normalUi, normalV, normalStat;
  for (let i = 0; i < 30; i++) {
    await sleep(300);
    normalUi = await ui();
    normalV = lastVstat();
    normalStat = parseVstat(normalV && normalV.line);
    if (normalStat && normalUi.hostAvg === normalStat.hostAvg && normalUi.lat === `主机 ${normalStat.hostAvg} ms`) break;
  }
  const shotNormal = path.join(DIR, 'screens', '06a_latency_normal.png');
  const outNormal = osShot(shotNormal);
  const normalLineBeforeShot = normalV && normalV.line;
  normalUi = await ui(); normalV = lastVstat(); normalStat = parseVstat(normalV && normalV.line);

  // 拥塞组：UDP 压测 15 秒
  const child = spawn('pwsh', ['-NoProfile', '-File', path.join(__dirname, 'udp_flood.ps1'), '-Seconds', '15', '-Threads', '4'],
    { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  await sleep(13000);
  let congestUi, congestV, congestStat;
  for (let i = 0; i < 30; i++) {
    await sleep(250);
    congestUi = await ui();
    congestV = lastVstat();
    congestStat = parseVstat(congestV && congestV.line);
    if (congestStat && congestUi.hostAvg === congestStat.hostAvg && congestUi.lat === `主机 ${congestStat.hostAvg} ms`
        && congestV.line !== normalLineBeforeShot) break;
  }
  const shotCongest = path.join(DIR, 'screens', '06b_latency_congested.png');
  const outCongest = osShot(shotCongest);
  congestUi = await ui(); congestV = lastVstat(); congestStat = parseVstat(congestV && congestV.line);

  // 恢复延迟默认不勾
  await main.evaluate(`(()=>{const bar=document.querySelector('#remote .rstat'); const r=bar.getBoundingClientRect();
    bar.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10,button:2})); return true;})()`);
  await sleep(500);
  await menu.evaluate(`(()=>{const b=document.querySelector('#menuHost [data-k="@statFields.latency"]'); if(b && b.classList.contains('on')) b.click(); return !!b;})()`);
  await sleep(500);
  await main.evaluate(`(()=>{ if(menuWinKind) closeMenuOverlay(); return true; })()`);
  await sleep(200);

  const res = {
    normal: { ui: normalUi, coreLog: normalV && normalV.file, vstat: normalV && normalV.line, parsed: normalStat, shot: shotNormal, shotOut: outNormal },
    congested: { ui: congestUi, coreLog: congestV && congestV.file, vstat: congestV && congestV.line, parsed: congestStat, shot: shotCongest, shotOut: outCongest,
      method: 'UDP flood 60KB datagrams x4 threads to 192.168.31.178:9 for 15s (saturated 1Gbps segment, not stream port)' },
    differ: normalUi.hostAvg !== congestUi.hostAvg,
    uiMatchesVstatNormal: normalUi.hostAvg === normalStat.hostAvg,
    uiMatchesVstatCongested: congestUi.hostAvg === congestStat.hostAvg,
    restoredLatencyDefault: JSON.stringify(JSON.parse(await main.evaluate('JSON.stringify({latency:S.rd.statFields.latency})')))
  };
  fs.writeFileSync(path.join(DIR, 'logs', 'latency_samples.json'), JSON.stringify(res, null, 2));
  console.log(JSON.stringify(res, null, 2));
  main.cli.close(); menu.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
