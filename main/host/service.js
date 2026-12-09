'use strict';

/**
 * Windows 服务（SunshineService）的安装 / 检测 / 起停 / 卸载。
 * core 自身没有 --install，官方版那个服务包装是 tools\sunshinesvc.exe（上游同一 tag 的 target），
 * 它按 <install>\tools\sunshinesvc.exe + <install>\sunshine.exe 的固定布局找主程序，所以目录结构不能改。
 *
 * 0.1.3：全部改成 execFile 异步 + 状态缓存 3 秒。
 * 以前 query() 用 spawnSync 连跑 sc qc / sc query，界面每 5 秒问一次就把主进程按住近一秒。
 */

const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

const SERVICE_NAME = 'SunshineService';
const SERVICE_DISPLAY = 'Sunshine Service';

/** 服务状态缓存：3 秒内的重复查询直接给上次结果，起停后再主动作废。 */
const STATE_TTL = 3000;
let stateCache = new Map(); // name -> { at, st }
let queryInflight = new Map(); // name -> Promise

function run(exe, args, timeout = 30000) {
  return new Promise((resolve) => {
    execFile(exe, args, { encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && typeof err.code === 'number' ? err.code : err ? -1 : 0;
      resolve({ code, out: `${stdout || ''}${stderr || ''}`.trim() });
    });
  });
}

function invalidateStateCache(name = SERVICE_NAME) {
  stateCache.delete(name);
}

async function queryFresh(name) {
  const qc = await run('sc.exe', ['qc', name]);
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
  const q = await run('sc.exe', ['query', name]);
  const m = /STATE\s*:\s*\d+\s+(\w+)/.exec(q.out);
  if (m) st.state = m[1].toLowerCase(); // running / stopped / start_pending ...
  return st;
}

/** sc qc + sc query 合成一份状态。服务不存在时 exists=false。默认吃 3 秒缓存。 */
async function query(name = SERVICE_NAME, { fresh = false } = {}) {
  const hit = stateCache.get(name);
  if (!fresh && hit && Date.now() - hit.at < STATE_TTL) return hit.st;
  const running = queryInflight.get(name);
  if (running) return running;
  const p = queryFresh(name)
    .then((st) => {
      stateCache.set(name, { at: Date.now(), st });
      return st;
    })
    .finally(() => {
      queryInflight.delete(name);
    });
  queryInflight.set(name, p);
  return p;
}

async function start(name = SERVICE_NAME) {
  const r = await run('sc.exe', ['start', name], 60000);
  invalidateStateCache(name);
  return r;
}

async function stop(name = SERVICE_NAME) {
  const r = await run('sc.exe', ['stop', name], 60000);
  invalidateStateCache(name);
  return r;
}

/** 退出码 1060 = 服务不存在 */
async function uninstall(name = SERVICE_NAME) {
  const st = await query(name, { fresh: true });
  if (!st.exists) return { ok: true, already: true, out: 'service not installed' };
  if (st.state !== 'stopped') await stop(name);
  const r = await run('sc.exe', ['delete', name], 60000);
  invalidateStateCache(name);
  return { ok: r.code === 0, out: r.out, code: r.code };
}

async function install(installDir, name = SERVICE_NAME) {
  const svcExe = path.join(installDir, 'tools', 'sunshinesvc.exe');
  const coreExe = path.join(installDir, 'sunshine.exe');
  if (!fs.existsSync(svcExe)) throw new Error(`服务包装程序不存在: ${svcExe}`);
  if (!fs.existsSync(coreExe)) throw new Error(`core 不存在: ${coreExe}`);

  const st = await query(name, { fresh: true });
  if (st.exists) {
    // 已存在：先停，再改指到我们这边。调用方负责在改之前把「将替换」的提示给用户看。
    if (st.state !== 'stopped') await stop(name);
    const cfg = await run('sc.exe', ['config', name, 'binPath=', `"${svcExe}"`, 'start=', 'auto', 'obj=', 'LocalSystem', 'DisplayName=', SERVICE_DISPLAY], 60000);
    if (cfg.code !== 0) throw new Error(`sc config 失败: ${cfg.out}`);
    invalidateStateCache(name);
    return { ok: true, replaced: true, previous: st };
  }
  const create = await run('sc.exe', [
    'create', name,
    'binPath=', `"${svcExe}"`,
    'start=', 'auto',
    'obj=', 'LocalSystem',
    'DisplayName=', SERVICE_DISPLAY
  ], 60000);
  if (create.code !== 0) throw new Error(`sc create 失败: ${create.out}`);
  await run('sc.exe', ['description', name, 'SunMoonLink host service (Sunshine-Foundation core)']);
  invalidateStateCache(name);
  return { ok: true, replaced: false };
}

/**
 * 检测「机器上已经有一套 Sunshine」——服务、正在跑的进程、以及它们的版本。
 * 安装器拿这个结果决定要不要弹「将替换现有的 Sunshine 服务」。
 */
async function detectExisting() {
  const svc = await query(undefined, { fresh: true });
  const procs = [];
  const ps = await run('powershell.exe', [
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
    const ver = await run(exe, ['--version'], 20000);
    installs.push({ dir, exe, version: (ver.out.match(/version:\s*(\S+)/i) || [, '?'])[1] });
  }

  return {
    service: svc,
    processes: procs,
    installs,
    hasExisting: svc.exists || procs.length > 0 || installs.length > 0
  };
}

module.exports = {
  SERVICE_NAME,
  SERVICE_DISPLAY,
  query,
  start,
  stop,
  install,
  uninstall,
  detectExisting,
  invalidateStateCache,
  run
};