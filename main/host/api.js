'use strict';

/**
 * core（阶段 A 产物）的管理接口客户端。
 * 只走 47990 + X-Sunshine-Local-Token，不依赖浏览器、不依赖 Web UI 资源。
 *
 * 为什么是 https：47990 是自签证书的 HTTPS 服务端，明文 http 会被直接断连（curl exit 52）。
 * 本机回环访问，`rejectUnauthorized: false` 只作用于 127.0.0.1。
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const DEFAULT_PORT = 47990;

/** token 在 core 的数据目录里：<install>\config\local-auth.token，每次 core 启动轮换。 */
function readToken(configDir) {
  const p = path.join(configDir, 'local-auth.token');
  try {
    return fs.readFileSync(p, 'utf8').trim();
  } catch {
    return '';
  }
}

function tokenMtime(configDir) {
  try {
    return fs.statSync(path.join(configDir, 'local-auth.token')).mtimeMs;
  } catch {
    return 0;
  }
}

function rawRequest({ port, method = 'GET', path: reqPath, token, body, timeout = 8000 }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = { Accept: 'application/json' };
    if (token) headers['X-Sunshine-Local-Token'] = token;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    } else if (method !== 'GET' && method !== 'HEAD') {
      // 无请求体的 POST：显式 Content-Length: 0，否则 Core 的 HTTP 服务会直接断连（socket hang up）
      headers['Content-Length'] = 0;
    }
    const req = https.request(
      { host: '127.0.0.1', port, path: reqPath, method, headers, rejectUnauthorized: false, timeout, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            /* 非 JSON 原样返回 text */
          }
          resolve({ status: res.statusCode, json, text });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`timeout after ${timeout}ms: ${method} ${reqPath}`)));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

class HostApi {
  constructor({ configDir, port = DEFAULT_PORT } = {}) {
    this.configDir = configDir;
    this.port = port;
    this.token = '';
    this.tokenStamp = 0;
  }

  /** core 每次启动都会轮换 token：读太早会拿到旧值并 401，所以按 mtime 缓存。 */
  refreshToken(force = false) {
    const stamp = tokenMtime(this.configDir);
    if (force || !this.token || stamp !== this.tokenStamp) {
      this.token = readToken(this.configDir);
      this.tokenStamp = stamp;
    }
    return this.token;
  }

  async call(method, reqPath, body, timeout = 8000) {
    this.refreshToken();
    let res = await rawRequest({ port: this.port, method, path: reqPath, token: this.token, body, timeout });
    // token 轮换瞬间可能撞上 401：重读一次再试。但配对密码闸（B1/B2）的 401
    // 是密码错误/缺参，不是 token 失效，绝不能重试——否则一次错密码会在共享
    // 限流桶里记两次，提前锁死。
    if (res.status === 401) {
      let gateCode = '';
      try { gateCode = res.json && res.json.error ? String(res.json.error) : ''; } catch { /* ignore */ }
      const passwordGate = ['bad_password', 'no_secret', 'password required', 'bad_current_password'].includes(gateCode);
      if (!passwordGate) {
        this.refreshToken(true);
        res = await rawRequest({ port: this.port, method, path: reqPath, token: this.token, body, timeout });
      }
    }
    if (res.status >= 400) {
      const err = new Error(`${method} ${reqPath} -> ${res.status}`);
      err.status = res.status;
      err.body = res.text;
      throw err;
    }
    return res;
  }

  /* ---- 五个动作 ---- */
  async listApps() {
    const r = await this.call('GET', '/api/apps');
    const apps = (r.json && r.json.apps) || [];
    // core 的列表里没有显式 appId 字段，id 藏在封面 URL 的 ?appid=NNN 里（前端也是这么取的）
    return apps.map((a) => {
      const url = a['cover-portrait-url'] || a['cover-landscape-url'] || (a.cover && a.cover.portrait) || '';
      const m = /[?&]appid=(\d+)/.exec(url);
      return { ...a, appId: m ? m[1] : undefined };
    });
  }

  async launchApp(appId) {
    const r = await this.call('POST', '/api/apps/launch', { appId: Number(appId) });
    return r.json;
  }

  async closeApp(appId) {
    const r = await this.call('POST', '/api/apps/close', { appId: Number(appId) });
    return r.json;
  }

  async getConfig() {
    const r = await this.call('GET', '/api/config');
    return r.json;
  }

  async setConfig(patch) {
    const r = await this.call('POST', '/api/config', patch);
    return r.json;
  }

  /**
   * 0.3-04 第二刀：真的探测编码器能不能初始化。
   * 走 core 的 /api/doctor?only=encoder —— 它内部对每个后端做一次真实 init（不是名字比对），
   * 每个后端最多 15 秒，5 个后端最坏 75 秒，所以单独给一个长超时。
   * 返回 items[]：{ id:'encoder.nvenc', status:'pass'|'fail'|'warn', detail:'...' }
   */
  async doctorEncoders(timeout = 90000) {
    const r = await this.call('GET', '/api/doctor?only=encoder', undefined, timeout);
    return r.json;
  }

  /* ---- 0.13.1：本机被控端运行控制（托盘与设置页共用，回环 + 本地 token） ---- */
  async runtimeAdmission() {
    return (await this.call('GET', '/api/runtime/admission', undefined, 4000)).json;
  }

  async runtimePause(seconds) {
    const body = (seconds === undefined || seconds === null) ? undefined : { seconds: Number(seconds) };
    return (await this.call('POST', '/api/runtime/admission/pause', body, 4000)).json;
  }

  async runtimeResume() {
    return (await this.call('POST', '/api/runtime/admission/resume', undefined, 4000)).json;
  }

  async runtimeSessions() {
    return (await this.call('GET', '/api/runtime/sessions', undefined, 4000)).json;
  }

  async runtimeStopSessions() {
    return (await this.call('POST', '/api/runtime/sessions/stop', undefined, 4000)).json;
  }

  /* ---- 其它 ---- */
  async telemetryStatus() {
    return (await this.call('GET', '/api/telemetry/status')).json;
  }

  async clients() {
    return (await this.call('GET', '/api/clients/list')).json;
  }

  async savePin(pin, name) {
    return (await this.call('POST', '/api/pin', { pin: String(pin), name: name || '' })).json;
  }

  /**
   * 0.2-02：把对端的客户端证书写进本机信任名单（走 0.2-01 的 POST /api/clients/import）。
   * 只在本机回环 + 本地 token 下可用；本机被控端服务没起时会抛错，由调用方降级为单向。
   * @param {string} name 对端在本机显示的名字
   * @param {string} certPem 对端 client.crt 的 PEM 正文（公钥，不含私钥）
   * @returns {Promise<{status:boolean, uuid?:string, error?:string}>}
   */
  /**
   * 0.2-09b：把配对密码的 sha256 与本机设备名推给 core（走 47990，回环 + 本地 token）。
   * 明文密码永远不出 App；core 只存这份哈希，重启后从自己的 state 文件读回。
   * @param {string} sha256Hex 64 位小写 hex
   * @param {string} deviceName 本机设备名（配对时回报给对方）
   * @returns {Promise<{status:boolean, error?:string}>}
   */
  /** 0.2-09b: 配对进本机的对端（core 记住的 socket 地址 + 对方报的名字）。 */
  async peers() {
    const r = await this.call('GET', '/api/sml/peers');
    return (r.json && r.json.peers) || [];
  }

  /**
   * 0.3-45 A3/B2：推送 PBKDF2 verifier（salt/iter/verifier，均为 hex）。
   * core 已存在 verifier 时必须带 currentPassword（校验通过才允许替换）；
   * 首次 bootstrap（core 无 verifier，含老 hash 迁移）可不带。
   * currentPassword 仅用于本机回环校验，不写日志、不落盘。
   */
  async setPairingSecret({ currentPassword, salt, iter, verifier, deviceName } = {}) {
    const body = {
      salt: String(salt || ''),
      iter: Number(iter) || 0,
      verifier: String(verifier || ''),
      device_name: String(deviceName || '本机').slice(0, 64)
    };
    if (currentPassword) body.current_password = String(currentPassword);
    const r = await this.call('POST', '/api/sml/pairing-secret', body);
    return r.json;
  }

  /**
   * 0.3-45 B1：把对端证书写进本机信任名单，必须带本机配对密码。
   * 与 POST /sml/pair 同一 PBKDF2 校验、同一限流桶、同样 401/429；缺/错不写任何东西。
   * @param {string} name 对端在本机显示的名字
   * @param {string} certPem 对端 client.crt 的 PEM 正文（公钥，不含私钥）
   * @param {string} password 本机配对密码（safeStorage 解密后的内存值）
   */
  async importClient(name, certPem, password) {
    const r = await this.call('POST', '/api/clients/import', {
      name: String(name || 'SunMoonLink').slice(0, 256),
      cert: String(certPem || ''),
      password: String(password || '')
    });
    return r.json;
  }

  /**
   * 0.2-11 删除即失效：把对端证书从本机信任名单摘掉（POST /api/clients/remove）。
   * 同样的回环 + 本地 token 门禁；core 内部会 reload_authorized_clients() 热生效，
   * 对端下一次握手就被拒，不用重启服务。
   * @param {{uuid?:string, name?:string, ip?:string}} who 三样至少给一个（名称优先）
   * @returns {Promise<{status:boolean, uuid?:string, error?:string}>}
   */
  async removeClient(who) {
    const body = {};
    if (who && who.uuid) body.uuid = String(who.uuid).slice(0, 64);
    if (who && who.name) body.name = String(who.name).slice(0, 256);
    if (who && who.ip) body.ip = String(who.ip).slice(0, 64);
    const r = await this.call('POST', '/api/clients/remove', body);
    return r.json;
  }
}

module.exports = { HostApi, readToken, DEFAULT_PORT };