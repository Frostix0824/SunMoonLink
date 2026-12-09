'use strict';

/**
 * 任务 0 自检：在 Electron 主进程里直接打 47990，不依赖浏览器。
 * 跑法：npx electron main/selftest-main.js  （可选 --install=路径）
 * 退出码 0 = 五个动作全过。
 */

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { HostApi } = require('./host/api');
const svc = require('./host/service');

function argValue(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const INSTALL_DIR = argValue('install', 'D:\\dev_fork\\sml-stageB');
const CONFIG_DIR = path.join(INSTALL_DIR, 'config');

const results = [];
function step(name, ok, detail) {
  results.push({ step: name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail ? JSON.stringify(detail) : ''}`);
}

async function main() {
  const api = new HostApi({ configDir: CONFIG_DIR });

  const st = svc.query();
  step('service.running', st.exists && st.state === 'running', {
    exists: st.exists, state: st.state, binPath: st.binPath,
    pointsToOurInstall: st.binPath.toLowerCase().startsWith(INSTALL_DIR.toLowerCase())
  });

  let apps = [];
  try {
    apps = await api.listApps();
    step('1.listApps', apps.length > 0, apps.map((a) => ({ name: a.name, appId: a.appId ?? a.index })));
  } catch (e) {
    step('1.listApps', false, String(e.message));
  }

  const target = apps.find((a) => /桌面|desktop/i.test(a.name || '')) || apps[0];
  const appId = target && (target.appId ?? target.index);

  if (appId !== undefined) {
    try {
      const r = await api.launchApp(appId);
      step('2.launch', r && String(r.status) === 'true', r);
      await new Promise((res) => setTimeout(res, 2500));
      const c = await api.closeApp(appId);
      step('3.close', c && String(c.status) === 'true', c);
    } catch (e) {
      step('2.launch', false, String(e.message));
      step('3.close', false, 'launch 失败未继续');
    }
  } else {
    step('2.launch', false, '没有可启动的应用');
    step('3.close', false, '没有可启动的应用');
  }

  let cfg = null;
  try {
    cfg = await api.getConfig();
    step('4.readConfig', cfg && typeof cfg === 'object' && 'min_log_level' in cfg, {
      keys: cfg ? Object.keys(cfg).length : 0, min_log_level: cfg && cfg.min_log_level
    });
  } catch (e) {
    step('4.readConfig', false, String(e.message));
  }

  // 5. 写配置：改一项 → 读回 → 落盘
  const from = cfg && typeof cfg.min_log_level !== 'undefined' ? Number(cfg.min_log_level) : 2;
  const to = from === 3 ? 2 : 3;
  try {
    await api.setConfig({ min_log_level: to });
    const back = await api.getConfig();
    const confPath = path.join(CONFIG_DIR, 'sunshine.conf');
    const onDisk = fs.readFileSync(confPath, 'utf8');
    const m = new RegExp(`^min_log_level\\s*=\\s*(\\d+)`, 'm').exec(onDisk);
    step('5.writeConfig', Number(back.min_log_level) === to && m && Number(m[1]) === to, {
      wrote: to, readBack: back.min_log_level, onDisk: m && m[1], file: confPath
    });
    // 还原，别把测试改动留在配置里
    await api.setConfig({ min_log_level: from });
    const restored = await api.getConfig();
    step('5b.restore', Number(restored.min_log_level) === from, { restored: restored.min_log_level });
  } catch (e) {
    step('5.writeConfig', false, String(e.message));
  }

  try {
    const tel = await api.telemetryStatus();
    step('6.telemetryOff', tel && tel.active === false, tel);
  } catch (e) {
    step('6.telemetryOff', false, String(e.message));
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSUMMARY ${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}  (${results.length} checks)`);
  return failed === 0 ? 0 : 1;
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  let code = 1;
  try {
    code = await main();
  } catch (e) {
    console.error('SELFTEST CRASH', e && e.stack ? e.stack : e);
  }
  app.exit(code);
});