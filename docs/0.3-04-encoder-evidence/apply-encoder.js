/**
 * 0.3-04 第二刀：编码加速（本机被控端）的接线验证脚本。
 * 直接调主进程里的 HostManager（和界面走同一条代码路径），产出真实的
 * ENCODER try / selected 日志与 conf 落盘结果，不经过任何假数据。
 *
 * 用法（在仓库根目录）：
 *   node docs/0.3-04-encoder-evidence/apply-encoder.js auto
 *   node docs/0.3-04-encoder-evidence/apply-encoder.js amdvce
 *   node docs/0.3-04-encoder-evidence/apply-encoder.js software
 */
'use strict';

const path = require('node:path');
const { HostManager, resolveInstallDir } = require(path.join(__dirname, '..', '..', 'main', 'host'));

(async () => {
  const want = process.argv[2] || 'auto';
  const hm = new HostManager({ app: { isPackaged: false, getPath: () => '' } });
  console.log(`# installDir=${hm.installDir}`);
  console.log(`# configDir=${hm.configDir}`);
  const r = await hm.applyEncoderFamily(want);
  console.log('--- ENCODER log lines ---');
  for (const line of (r.logLines || [])) console.log(line);
  console.log('--- result ---');
  console.log(JSON.stringify({
    ok: r.ok,
    requested: r.requested,
    selected: r.selected,
    family: r.family,
    encoderName: r.encoderName,
    device: r.device,
    fellBack: r.fellBack,
    fallbackReason: r.fallbackReason,
    configuredBefore: r.configuredBefore,
    restarted: r.restarted,
    restartNote: r.restartNote,
    error: r.error || ''
  }, null, 2));
  process.exit(r.ok ? 0 : 1);
})();
