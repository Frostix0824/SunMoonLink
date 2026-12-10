'use strict';

/**
 * 「让别人连我」这一侧的门面：服务状态、47990 接口、本机地址、日志、首次引导判定。
 * 所有能力都建立在阶段 A 的 core 上，这里不实现任何串流/协议逻辑。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { HostApi } = require('./api');
const svc = require('./service');
const net = require('./net');

const GUI_AGENT_LINE = /GUI agent is not running/i;

/** 读安装器写的 HKCU\Software\SunMoonLink\InstallDir；要求该目录下 sunshine.exe 与 config\ 都存在才采用。 */
function readInstallDirFromRegistry() {
  try {
    const out = execFileSync('reg.exe', ['query', 'HKCU\\Software\\SunMoonLink', '/v', 'InstallDir'], {
      encoding: 'utf8',
      windowsHide: true
    });
    const line = out.split(/\r?\n/).find((l) => /InstallDir/i.test(l) && /REG_SZ/i.test(l));
    if (!line) return '';
    const dir = line.split(/REG_SZ/i)[1].trim();
    if (dir && fs.existsSync(path.join(dir, 'sunshine.exe')) && fs.existsSync(path.join(dir, 'config'))) {
      return dir;
    }
  } catch {
    /* 没装过 / 读不到：走后续兜底 */
  }
  return '';
}

function resolveInstallDir(app) {
  // 1) 显式环境变量最高优先
  if (process.env.SML_HOST_DIR) return process.env.SML_HOST_DIR;
  // 2) 安装器写入的注册表目录（开发态据此探到真正在跑的那份 config，local-auth.token 才对得上，消除 401）
  const regDir = readInstallDirFromRegistry();
  if (regDir) return regDir;
  // 3) 打包态：exe 所在目录
  if (app && app.isPackaged) return path.dirname(app.getPath('exe'));
  // 4) 开发态兜底：仓库里的 host/ 目录（安装器打包的就是它）
  const local = path.join(__dirname, '..', '..', 'host');
  if (fs.existsSync(path.join(local, 'sunshine.exe'))) return local;
  // 5) 旧兜底路径
  return 'D:\\dev_fork\\sml-stageB';
}

class HostManager {
  constructor({ app }) {
    this.installDir = resolveInstallDir(app);
    this.configDir = path.join(this.installDir, 'config');
    this.api = new HostApi({ configDir: this.configDir });
    this.lastError = '';
    this._statusCache = null;
    this.seedConfig();
    this.cleanTelemetryIfStopped();
  }

  /**
   * 首次运行铺模板配置。必须在 core 起之前完成：core 第一次跑会用默认值改写 apps.json，
   * 并且会往里注入一条要调用未打包 GUI 的 Big Screen 条目。
   */
  seedConfig() {
    const tpl = path.join(this.installDir, 'config-template');
    const apps = path.join(this.configDir, 'apps.json');
    if (fs.existsSync(apps) || !fs.existsSync(tpl)) return false;
    try {
      fs.mkdirSync(this.configDir, { recursive: true });
      for (const f of fs.readdirSync(tpl)) {
        const src = path.join(tpl, f);
        if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(this.configDir, f));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 0.1.3-06：没走卸载的场景（直接删目录 / 服务被外部停掉等）下，启动时若服务未运行，
   * 清掉 config\telemetry 可再生遥测目录。服务在跑时遥测可能正在写，不动；任何失败都不阻塞启动。
   */
  async cleanTelemetryIfStopped() {
    try {
      const s = await svc.query(undefined, { fresh: true });
      if (s.exists && s.state === 'running') return;
      const telDir = path.join(this.configDir, 'telemetry');
      if (!fs.existsSync(telDir)) return;
      fs.rmSync(telDir, { recursive: true, force: true });
    } catch {
      /* 权限不足 / 文件占用等：清理是尽力而为，不影响主流程 */
    }
  }

  /** 服务状态 + 接口能不能通。这是界面上「运行中 / 已停止 / 异常」的唯一来源。
   *  0.1.3：服务查询走异步 + 3 秒缓存，接口探测结果也缓存 2 秒，避免轮询把主进程咬住。 */
  async status() {
    const now = Date.now();
    if (this._statusCache && now - this._statusCache.at < 2000) return this._statusCache.out;
    const s = await svc.query();
    const out = { service: s, api: null, state: 'stopped', note: '' };
    if (!s.exists) {
      out.state = 'not-installed';
      out.note = '服务未安装';
      this._statusCache = { at: now, out };
      return out;
    }
    if (s.state !== 'running') {
      out.state = 'stopped';
      out.note = `服务${s.state === 'stopped' ? '已停止' : s.state}`;
      this._statusCache = { at: now, out };
      return out;
    }
    try {
      const tel = await this.api.telemetryStatus();
      out.api = { ok: true, telemetry: tel };
      out.state = 'running';
    } catch (e) {
      out.state = 'error';
      out.note = `服务在跑但 47990 接口不通：${e.message}`;
      this.lastError = out.note;
    }
    this._statusCache = { at: now, out };
    return out;
  }

  async start() {
    if (!(await svc.query(undefined, { fresh: true })).exists) return { ok: false, error: '服务未安装' };
    const r = await svc.start();
    this._statusCache = null;
    return { ok: r.code === 0 || /already/i.test(r.out), out: r.out };
  }

  async stop() {
    const r = await svc.stop();
    this._statusCache = null;
    return { ok: r.code === 0 || /not started|已停止/i.test(r.out), out: r.out };
  }

  async addresses({ force = false } = {}) {
    const list = await net.listAddresses({ force });
    const primary = net.primaryAddress(list);
    return { list, primary: primary ? primary.ip : null };
  }

  /** 日志尾部：默认把服务包装层那条每秒/每 30 秒刷的噪音过滤掉。 */
  logTail(lines = 200, { keepGuiAgent = false } = {}) {
    const p = path.join(this.configDir, 'sunshine.log');
    if (!fs.existsSync(p)) return { path: p, lines: [], filtered: 0 };
    const all = fs.readFileSync(p, 'utf8').split(/\r?\n/);
    const kept = [];
    let filtered = 0;
    for (const line of all) {
      if (!line) continue;
      if (!keepGuiAgent && GUI_AGENT_LINE.test(line)) {
        filtered++;
        continue;
      }
      kept.push(line);
    }
    return { path: p, lines: kept.slice(-lines), filtered };
  }

  /** 首次引导判定：core 从没在这里跑过 = 还没生成身份。 */
  needsSetup() {
    const state = path.join(this.configDir, 'sunshine_state.json');
    return !fs.existsSync(state);
  }

  identity() {
    const statePath = path.join(this.configDir, 'sunshine_state.json');
    try {
      const j = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      const root = j.root || {};
      return { uniqueid: root.uniqueid || '', name: root.nickname || '' };
    } catch {
      return { uniqueid: '', name: '' };
    }
  }

  async clients() {
    try {
      const r = await this.api.clients();
      return (r && (r.named_devices || r.clients)) || [];
    } catch (e) {
      return [];
    }
  }
}

module.exports = { HostManager, resolveInstallDir };