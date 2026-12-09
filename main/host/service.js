'use strict';

/**
 * Windows 服务（SunshineService）的安装 / 检测 / 起停 / 卸载。
 * core 自身没有 --install，官方版那个服务包装是 tools\sunshinesvc.exe（上游同一 tag 的 target），
 * 它按 <install>\tools\sunshinesvc.exe + <install>\sunshine.exe 的固定布局找主程序，所以目录结构不能改。
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const SERVICE_NAME = 'SunshineService';
const SERVICE_DISPLAY = 'Sunshine Service';

function run(exe, args, timeout = 30000) {
  const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout });
  return {
    code: r.status === null ? -1 : r.status,
    out: `${r.stdout || ''}${r.stderr || ''}`.trim()
  };
}

/** sc qc + sc query 合成一份状态。服务不存在时 exists=false。 */
function query(name = SERVICE_NAME) {
  const qc = run('sc.exe', ['qc', name]);
  const exists = qc.code === 0;
  const st = { name, exists, state: 'not-installed', binPath: '', startName: '', startType: '', displayName: '' };
  if (!exists) return st;

  for (const line of qc.out.split(/\r?\n/)) {
    const [k, ...rest] = line.split(':');
    const v = rest.join(':').trim();
    if (/BINARY_PATH_NAME/i.test(k)) st.binPath = v.replace(/^"|"$/g, '');
    else if (/SERVICE_START_NAME/i.test(k)) st.startName = v;
    else if (/START_TYPE/i.test(k)) st.startType = v.split(/\s+/)[0];
    else if (/DISPLAY_NAME/i.test(k)) st.displayName = v;
  }
  const q = run('sc.exe', ['query', name]);
  const m = /STATE\s*:\s*\d+\s+(\w+)/.exec(q.out);
  if (m) st.state = m[1].toLowerCase(); // running / stopped / start_pending ...
  return st;
}

function start(name = SERVICE_NAME) {
  return run('sc.exe', ['start', name], 60000);
}

function stop(name = SERVICE_NAME) {
  return run('sc.exe', ['stop', name], 60000);
}

/** 退出码 1060 = 服务不存在 */
function uninstall(name = SERVICE_NAME) {
  const st = query(name);
  if (!st.exists) return { ok: true, already: true, out: 'service not installed' };
  if (st.state !== 'stopped') stop(name);
  const r = run('sc.exe', ['delete', name], 60000);
  return { ok: r.code === 0, out: r.out, code: r.code };
}

function install(installDir, name = SERVICE_NAME) {
  const svcExe = path.join(installDir, 'tools', 'sunshinesvc.exe');
  const coreExe = path.join(installDir, 'sunshine.exe');
  if (!fs.existsSync(svcExe)) throw new Error(`服务包装程序不存在: ${svcExe}`);
  if (!fs.existsSync(coreExe)) throw new Error(`core 不存在: ${coreExe}`);

  const st = query(name);
  if (st.exists) {
    // 已存在：先停，再改指到我们这边。调用方负责在改之前把「将替换」的提示给用户看。
    if (st.state !== 'stopped') stop(name);
    const cfg = run('sc.exe', ['config', name, 'binPath=', `"${svcExe}"`, 'start=', 'auto', 'obj=', 'LocalSystem', 'DisplayName=', SERVICE_DISPLAY], 60000);
    if (cfg.code !== 0) throw new Error(`sc config 失败: ${cfg.out}`);
    return { ok: true, replaced: true, previous: st };
  }
  const create = run('sc.exe', [
    'create', name,
    'binPath=', `"${svcExe}"`,
    'start=', 'auto',
    'obj=', 'LocalSystem',
    'DisplayName=', SERVICE_DISPLAY
  ], 60000);
  if (create.code !== 0) throw new Error(`sc create 失败: ${create.out}`);
  run('sc.exe', ['description', name, 'SunMoonLink host service (Sunshine-Foundation core)']);
  return { ok: true, replaced: false };
}

/**
 * 检测「机器上已经有一套 Sunshine」——服务、正在跑的进程、以及它们的版本。
 * 安装器拿这个结果决定要不要弹「将替换现有的 Sunshine 服务」。
 */
function detectExisting() {
  const svc = query();
  const procs = [];
  const ps = run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    'Get-Process sunshine,sunshinesvc -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,Path | ConvertTo-Json -Compress'
  ]);
  if (ps.out) {
    try {
      const parsed = JSON.parse(ps.out);
      for (const p of Array.isArray(parsed) ? parsed : [parsed]) procs.push(p);
    } catch {
      /* 没有进程时输出空 */
    }
  }
  const paths = new Set();
  if (svc.exists && svc.binPath) paths.add(path.dirname(path.dirname(svc.binPath)));
  for (const p of procs) if (p.Path) paths.add(path.dirname(p.Path));

  const installs = [];
  for (const dir of paths) {
    const exe = path.join(dir, 'sunshine.exe');
    if (!fs.existsSync(exe)) continue;
    const ver = run(exe, ['--version'], 20000);
    installs.push({ dir, exe, version: (ver.out.match(/version:\s*(\S+)/i) || [, '?'])[1] });
  }

  return {
    service: svc,
    processes: procs,
    installs,
    hasExisting: svc.exists || procs.length > 0 || installs.length > 0
  };
}

module.exports = { SERVICE_NAME, SERVICE_DISPLAY, query, start, stop, install, uninstall, detectExisting, run };