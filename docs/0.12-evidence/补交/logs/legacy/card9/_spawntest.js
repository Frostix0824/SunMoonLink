const {spawnSync} = require('child_process'); const path=require('path');
const ps = path.join('D:/dev/SunMoonLink/docs/0.12-evidence/card9/scripts','snap_now.ps1');
const out = path.join('D:/dev/SunMoonLink/docs/0.12-evidence/card9/logs/p2_shots','nodetest_网络连接中断_正在重连_第_1_5_次_.png');
const r = spawnSync('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',ps,'-Out',out], {encoding:'utf8'});
console.log('status', r.status, 'stdout', r.stdout, 'stderr', r.stderr);
