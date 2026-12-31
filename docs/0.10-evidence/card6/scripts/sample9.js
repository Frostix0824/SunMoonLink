// 0.10 卡6 验收 9：全屏下菜单面板（画质）打开→关闭全程连续抄 render:rect 回显（每 100ms）
const fs = require('fs');
const { execFile } = require('child_process');
const probe = 'D:\\dev\\SunMoonLink\\core\\build\\testdata\\slot-rect.json';
const inp = 'D:\\dev\\SunMoonLink\\docs\\0.10-evidence\\card6\\scripts\\c5input.ps1';
const out = process.argv[2] || 'D:\\dev\\SunMoonLink\\docs\\0.10-evidence\\card6\\logs\\69_rect_series.json';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = [];
let stop = false;
function tick() {
  try {
    const j = JSON.parse(fs.readFileSync(probe, 'utf8'));
    log.push({ t: Date.now(), probeT: j.t, rect: j.rect, css: j.css, inner: j.inner });
  } catch (e) {}
  if (!stop) setTimeout(tick, 100);
}
function act(...args) {
  return new Promise(res => execFile('pwsh', ['-NoProfile', '-File', inp, ...args], () => res()));
}
(async () => {
  tick();
  await sleep(800);
  await act('-Op', 'click', '-X', '2510', '-Y', '50');   // 点悬浮球
  await sleep(800);
  await act('-Op', 'click', '-X', '2487', '-Y', '105');  // 点球菜单「画质」
  await sleep(2200);
  await act('-Op', 'esc');                               // 关菜单
  await sleep(1000);
  stop = true;
  fs.writeFileSync(out, JSON.stringify(log, null, 1));
  console.log('samples=' + log.length + ' out=' + out);
})();
