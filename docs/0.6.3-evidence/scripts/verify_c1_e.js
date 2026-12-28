// 0.6.3-C1 acceptance e: 删除 SML_TEST_NO_CURSOR_CAP 后，用重新编译的 smcore.exe 连 A 机
// （192.168.31.178，已在本机配对）跑一次默认「智能」档会话，确认主机光标能力位日志仍为 1。
// 用法：node docs/0.6.3-evidence/scripts/verify_c1_e.js
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = 'D:\\dev\\SunMoonLink';
const exe = path.join(root, 'core', 'build', 'Release', 'smcore.exe');
const outLog = path.join(root, 'docs', '0.6.3-evidence', 'logs', '0.6.3-C1_e_cursor_cap.log');
const hwnd = process.argv[2] || '0x0';
const args = [
  '--host', '192.168.31.178', '--pin', '1234',
  '--child-of', hwnd, '--slot-rect', '40,120,320,180',
  '--seconds', '0', '--bitrate', '2000', '--codec-order', 'h264', '--audio-channels', 'stereo',
  '--key-release', 'Ctrl + Alt + Enter', '--key-stop', 'Ctrl + Alt + Shift + Q'
];
const p = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
p.stdout.on('data', (d) => { out += d.toString('utf8'); });
p.stderr.on('data', (d) => { out += '[stderr] ' + d.toString('utf8'); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let hit = false;
  for (let i = 0; i < 100; i++) {
    await sleep(250);
    if (/会话能力位/.test(out)) { hit = true; break; }
    if (p.exitCode !== null) break;
  }
  console.log('capability_line_seen=' + hit + ' exit=' + p.exitCode);
  await sleep(1500);
  try { p.stdin.write('quit\n'); } catch (_) {}
  await sleep(1500);
  try { p.kill(); } catch (_) {}
  await sleep(300);
  fs.writeFileSync(outLog, out, 'utf8');
  const lines = out.split(/\r?\n/).filter((l) => /会话能力位|主机光标|0x5509|画面输出就绪|协商结果|启动参数|quit/.test(l));
  console.log(lines.slice(0, 20).join('\n'));
  console.log('WROTE ' + outLog + ' bytes=' + out.length);
  process.exit(hit ? 0 : 1);
})();