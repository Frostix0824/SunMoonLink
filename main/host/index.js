'use strict';

/**
 * 「让别人连我」这一侧的门面：服务状态、47990 接口、本机地址、日志、首次引导判定。
 * 所有能力都建立在阶段 A 的 core 上，这里不实现任何串流/协议逻辑。
 */

const fs = require('node:fs');
const path = require('node:path');
const { HostApi } = require('./api');
const svc = require('./service');
const net = require('./net');

const GUI_AGENT_LINE = /GUI agent is not running/i;

function resolveInstallDir(app) {
  if (process.env.SML_HOST_DIR) return process.env.SML_HOST_DIR;
  if (app && app.isPackaged) return path.dirname(app.getPath('exe'));
  // 开发态：优先用仓库里的 host/ 目录（安装器打包的就是它）
  const local = path.join(__dirname, '..', '..', 'host');
  if (fs.existsSync(path.join(local, 'sunshine.exe'))) return local;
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