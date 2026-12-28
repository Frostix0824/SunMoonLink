// 0.6.3-A3 acceptance h: feed an illegal hotkey expression to a live smcore stdin.
// Usage: node verify_a3_h.js <childHwndHex>
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = 'D:\\dev\\SunMoonLink';
const exe = path.join(root, 'core', 'build', 'Release', 'smcore.exe');
const hwnd = process.argv[2] || '0x0';
const keyScript = path.join(root, 'docs', '0.6.3-evidence', 'scripts', 'send_key_a3.ps1');
const outLog = path.join(root, 'docs', '0.6.3-evidence', 'logs', '0.6.3-A3_h_stdin.log');
const args = [
  '--host', '192.168.31.178', '--pin', '1234',
  '--child-of', hwnd, '--slot-rect', '40,120,320,180',
  '--seconds', '0', '--bitrate', '2000', '--codec-order', 'h264', '--audio-channels', 'stereo',
  '--key-release', 'Ctrl + Shift + F5', '--key-stop', 'Ctrl + Alt + Shift + Q'
];
const p = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
p.stdout.on('data', (d) => { out += d.toString('utf8'); });
p.stderr.on('data', (d) => { out += '[stderr] ' + d.toString('utf8'); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    if (/输入线程已启动/.test(out)) { ready = true; break; }
    if (p.exitCode !== null) break;
  }
  console.log('ready=' + ready + ' exit=' + p.exitCode);
  if (ready) {
    await sleep(800);
    p.stdin.write('hotkey release ABC++\n');
    await sleep(1500);
    spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', keyScript, '-Keys', 'CTRL+SHIFT+F5'], { stdio: 'ignore' });
    await sleep(1500);
    p.stdin.write('hotkey stop Ctrl + Alt\n');
    await sleep(1200);
    p.stdin.write('hotkey release F2\n');
    await sleep(1200);
    p.stdin.write('quit\n');
    await sleep(1500);
  }
  try { p.kill(); } catch (_) {}
  await sleep(400);
  fs.writeFileSync(outLog, out, 'utf8');
  const lines = out.split(/\r?\n/).filter((l) => /热键键位|ipc hotkey|快捷键|error|EVT|直播|帧率|VSTAT|quit/.test(l));
  console.log(lines.slice(-25).join('\n'));
  console.log('WROTE ' + outLog + ' bytes=' + out.length);
})();