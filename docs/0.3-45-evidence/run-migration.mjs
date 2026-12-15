#!/usr/bin/env node
// 0.3-45 A3 / T10-后端：旧无盐 SHA-256 state 迁移到 PBKDF2 verifier。
// 流程：备份当前 state -> 注入 legacy sml_pairing_hash(无盐 sha256) -> 启动最终 exe
//       -> 日志确认加载旧 hash -> bootstrap 推送 PBKDF2 verifier -> state 旧 hash 删除、新字段落盘。
// 密码只从 --password-file 读；证据输出一律 <redacted>。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const CONFIG_DIR = opt('config-dir', '');
const PASSWORD_FILE = opt('password-file', '');
const EXE = opt('exe', '');
const CONF = opt('conf', '');
const OUT = opt('out', '');
const WEB_PORT = Number(opt('web-port', '47990'));
const KEEP_RUNNING = process.argv.includes('--keep-running');

const REDACTED = '<redacted>';
const lines = [];
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); lines.push(s); console.log(s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function req({ method = 'GET', p, token, body }) {
  return new Promise((resolve) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const h = { Accept: 'application/json', 'X-Sunshine-Local-Token': token };
    if (payload) { h['Content-Type'] = 'application/json'; h['Content-Length'] = payload.length; }
    const r = https.request({ host: '127.0.0.1', port: WEB_PORT, path: p, method, headers: h, rejectUnauthorized: false, timeout: 10000 }, (res) => {
      const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => { const t = Buffer.concat(c).toString(); let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json: j, text: t }); });
    });
    r.on('error', (e) => resolve({ status: 0, error: e.code || e.message }));
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (payload) r.write(payload); r.end();
  });
}
const pbkdf2 = (pw, saltHex, iter) => crypto.pbkdf2Sync(pw, Buffer.from(saltHex, 'hex'), iter, 32, 'sha256').toString('hex');

async function waitReady(tokenPath) {
  for (let i = 0; i < 50; i++) {
    await sleep(1000);
    if (fs.existsSync(tokenPath)) {
      try {
        const tok = fs.readFileSync(tokenPath, 'utf8').trim();
        const r = await req({ p: '/api/sml/peers', token: tok });
        if (r.status === 200) return tok;
      } catch {}
    }
  }
  return null;
}

const main = async () => {
  const password = fs.readFileSync(PASSWORD_FILE, 'utf8').trim();
  const statePath = path.join(CONFIG_DIR, 'sunshine_state.json');
  const tokenPath = path.join(CONFIG_DIR, 'local-auth.token');
  const logPath = path.join(CONFIG_DIR, 'sunshine.log');

  log(`# A3 旧 hash 迁移证据 时间=${new Date().toISOString()}`);
  log(`# config=${CONFIG_DIR} exe=${EXE} password=${REDACTED}(len=${password.length})`);

  // 1) 备份并构造 legacy state
  const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  fs.writeFileSync(statePath + '.verifier.bak.json', JSON.stringify(raw, null, 2));
  const root = raw.root || (raw.root = {});
  delete root.sml_pairing_salt;
  delete root.sml_pairing_iter;
  delete root.sml_pairing_verifier;
  const legacyHash = crypto.createHash('sha256').update(password, 'utf8').digest('hex');
  root.sml_pairing_hash = legacyHash; // 无盐 SHA-256，模拟旧版落盘
  fs.writeFileSync(statePath, JSON.stringify(raw, null, 2));
  log(`## 步骤1 已注入 legacy sml_pairing_hash（无盐 sha256，值=${REDACTED}），旧 salt/iter/verifier 已移除`);

  // 2) 启动最终 exe
  const outFd = fs.openSync(path.join(CONFIG_DIR, 'migration-stdout.log'), 'a');
  const errFd = fs.openSync(path.join(CONFIG_DIR, 'migration-stderr.log'), 'a');
  const child = spawn(EXE, [CONF], { cwd: path.dirname(EXE), stdio: ['ignore', outFd, errFd], detached: true });
  log(`## 步骤2 启动最终构建 PID=${child.pid}`);

  const token = await waitReady(tokenPath);
  if (!token) { log('FATAL: core 未在 50s 内就绪'); process.exit(2); }
  log(`## 步骤3 core 就绪，token_len=${token.length}`);

  // 3) 日志确认加载旧 hash
  await sleep(800);
  const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
  const migrated = /legacy pairing hash loaded, awaiting PBKDF2 migration/.test(logText);
  log(`## 步骤4 启动日志含「legacy pairing hash loaded, awaiting PBKDF2 migration」: ${migrated ? 'PASS' : 'FAIL'}`);

  // 4) bootstrap 推送 PBKDF2 verifier（legacy 状态下 has_verifier=false，允许一次 bootstrap）
  const salt = crypto.randomBytes(16).toString('hex');
  const iter = 100000;
  const verifier = pbkdf2(password, salt, iter);
  const push = await req({ method: 'POST', p: '/api/sml/pairing-secret', token, body: { salt, iter, verifier, device_name: 'sml-0345-migration' } });
  log(`## 步骤5 bootstrap 推送 PBKDF2 verifier -> HTTP ${push.status} ${JSON.stringify(push.json || push.text)}`);
  await sleep(900);

  // 5) 读 state 验证
  const after = JSON.parse(fs.readFileSync(statePath, 'utf8')).root || {};
  const hashGone = !('sml_pairing_hash' in after) || after.sml_pairing_hash === '';
  const saltOk = /^[0-9a-f]{32}$/.test(after.sml_pairing_salt || '');
  const iterOk = Number(after.sml_pairing_iter) >= 100000;
  const verifierOk = /^[0-9a-f]{64}$/.test(after.sml_pairing_verifier || '');
  const noPlaintext = !JSON.stringify(after).includes(password);
  log(`## 步骤6 迁移后 state：legacy_hash 删除=${hashGone} salt(16B)=${saltOk} iter>=100000=${iterOk} verifier(32B)=${verifierOk} 无明文=${noPlaintext}`);

  const pass = migrated && push.status === 200 && hashGone && saltOk && iterOk && verifierOk && noPlaintext;
  log(`# 结论：${pass ? 'PASS 旧无盐 hash 已被 PBKDF2 verifier 替换并删除' : 'FAIL 迁移未完成'}`);

  if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');

  if (!KEEP_RUNNING) {
    try { process.kill(-child.pid); } catch { try { child.kill(); } catch {} }
    log('# 测试实例已停止（--keep-running 可保留）');
  }
  process.exit(pass ? 0 : 1);
};
main().catch((e) => { log(`FATAL ${e.stack || e}`); if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n'); process.exit(2); });
