'use strict';
// 0.6-B1 h/3.3 验证：界面不再写旧假键时，盘上已有历史值必须保留（0.3-38 keepLegacyUnavail）。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfigStore, SCHEMA_VERSION } = require('D:/dev/SunMoonLink/main/config.js');

(async () => {
  const dir = path.join(os.tmpdir(), 'sml-b1', 'legacy-config-test');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const seed = {
    version: SCHEMA_VERSION,
    opts: { scale: 100, mouseSpeed: 150, kb: '跟随本机' },
    tg: { lockPointer: true, winKey: true, sticky: true, reconnect: true },
    rd: { dispMode: '窗口' }
  };
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(seed, null, 2));
  const store = createConfigStore(dir);
  const before = store.get();
  // 模拟渲染层保存：界面现在只带新键，不带 mouseSpeed / kb / winKey / sticky / lockPointer
  store.set({
    opts: { scale: 110, mouseMode: '智能', captureSysKeysMode: 'CSK_FULLSCREEN' },
    tg: { reconnect: true }
  });
  await new Promise((r) => setTimeout(r, 600));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  const result = {
    before_opts: before.opts,
    before_tg: before.tg,
    after_opts: raw.opts,
    after_tg: raw.tg,
    legacy_opts_kept: raw.opts.mouseSpeed === 150 && raw.opts.kb === '跟随本机',
    legacy_tg_kept: raw.tg.lockPointer === true && raw.tg.winKey === true && raw.tg.sticky === true,
    new_keys_saved: raw.opts.mouseMode === '智能' && raw.opts.captureSysKeysMode === 'CSK_FULLSCREEN'
  };
  console.log(JSON.stringify(result, null, 2));
  if (!(result.legacy_opts_kept && result.legacy_tg_kept && result.new_keys_saved)) process.exit(1);
})();