'use strict';

/**
 * 0.8-C C1 只读探针：走客户端现有的主机配置通路读 FEC 三键。
 * 通路：main/host/api.js HostApi.getConfig() -> GET https://127.0.0.1:47990/api/config
 *      （X-Sunshine-Local-Token，取自主机 config/local-auth.token）。
 * 只读，不改主机配置。
 *
 * 用法：node docs/0.8-C-evidence/scripts/read-host-fec.js [installDir]
 */

const path = require('node:path');
const { HostApi } = require(path.resolve(__dirname, '..', '..', '..', 'main', 'host', 'api.js'));

const installDir = process.argv[2] || 'D:\\software\\SunMoonLink';
const api = new HostApi({ configDir: path.join(installDir, 'config') });

(async () => {
  try {
    const cfg = await api.getConfig();
    const pct = cfg.fec_percentage;
    const auto = cfg.fec_auto;
    const max = cfg.fec_auto_max_percentage;
    console.log(`HOSTCFG source=GET /api/config fec_percentage=${pct === undefined ? '<unset>' : pct} fec_auto=${auto === undefined ? '<unset>' : auto} fec_auto_max_percentage=${max === undefined ? '<unset>' : max}`);
    process.exit(0);
  } catch (e) {
    console.error(`HOSTCFG read failed: ${(e && e.message) || e}`);
    process.exit(1);
  }
})();
