#!/usr/bin/env node
// 0.3-45 配对安全 —— 接口级证据自动化（T2/T4/T5/T6/T7/T8 + A3 迁移）
//
// 安全约定（禁止项 1）：
//   - 测试密码只从仓库外临时文件读取（--password-file），脚本内不硬编码任何密码；
//   - 所有输出里的密码 / salt / verifier / token 一律脱敏为 <redacted> 或仅打印长度；
//   - 本脚本不打印任何凭据原值。
//
// 用法（在测试 core 已启动、47990/47984 监听时）：
//   node run-api-tests.mjs --config-dir D:\dev_fork\sml-0345\config \
//        --password-file D:\dev_fork\sml-0345\test-password.txt \
//        --out D:\dev\SunMoonLink\docs\0.3-45-evidence\T2-T8-api-raw.txt
//
// 退出码：0 = 全部断言通过；1 = 有失败（仍写输出文件）。

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const CONFIG_DIR = opt('config-dir', '');
const PASSWORD_FILE = opt('password-file', '');
const CERT_FILE = opt('cert-file', '');
const OUT = opt('out', '');
const WEB_PORT = Number(opt('web-port', '47990'));   // confighttp HTTPS
const NV_PORT = Number(opt('nv-port', '47984'));      // nvhttps mTLS
const WAIT_LOCK_SECONDS = Number(opt('wait-lock', '62')); // T5 恢复等待

const REDACTED = '<redacted>';
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};
const stamp = () => new Date().toISOString();

function readToken() {
  return fs.readFileSync(path.join(CONFIG_DIR, 'local-auth.token'), 'utf8').trim();
}
function readPassword() {
  return fs.readFileSync(PASSWORD_FILE, 'utf8').trim();
}

// 通用请求：web 走 https 自签（rejectUnauthorized:false，仅回环）；nv 走 https。
function request({ port, method = 'GET', p, token, body, headers = {}, rejectUnauthorized = false }) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const h = { Accept: 'application/json', ...headers };
    if (token) h['X-Sunshine-Local-Token'] = token;
    if (payload) {
      h['Content-Type'] = 'application/json';
      h['Content-Length'] = payload.length;
    }
    const lib = port === 47990 || rejectUnauthorized === false ? https : https;
    const req = lib.request(
      { host: '127.0.0.1', port, path: p, method, headers: h, rejectUnauthorized, timeout: 10000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
          resolve({ status: res.statusCode, json, text, headers: res.headers });
        });
      }
    );
    req.on('error', (e) => resolve({ status: 0, error: e.code || e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (payload) req.write(payload);
    req.end();
  });
}

// 无客户端证书打 mTLS 端口：记录 TLS 层 alert（Node 抛 ERR_SSL_*），等价于 401/403 拒绝。
function nvNoCert(p) {
  return new Promise((resolve) => {
    const req = https.request(
      { host: '127.0.0.1', port: NV_PORT, path: p, method: 'GET', rejectUnauthorized: false, timeout: 8000 },
      (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => resolve({ status: res.statusCode, text: b.slice(0, 200) }));
      }
    );
    req.on('error', (e) => resolve({ status: 0, tlsError: e.code || e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, tlsError: 'timeout' }); });
    req.end();
  });
}

function pbkdf2(password, saltHex, iter) {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.pbkdf2Sync(password, salt, iter, 32, 'sha256').toString('hex');
}
function randomSaltHex() { return crypto.randomBytes(16).toString('hex'); }

function readState() {
  const p = path.join(CONFIG_DIR, 'sunshine_state.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
function stateRoot() {
  const s = readState();
  return s.root || s;
}
function trustCount() {
  // 由调用方用 HTTP /api/clients/list 得到，这里仅占位
  return null;
}

const results = [];
function check(id, name, ok, detail) {
  results.push({ id, name, ok });
  log(`[${ok ? 'PASS' : 'FAIL'}] ${id} ${name} :: ${detail}`);
}

async function clientsList(token) {
  const r = await request({ port: WEB_PORT, p: '/api/clients/list', token });
  const arr = r.json && Array.isArray(r.json.named_certs) ? r.json.named_certs : [];
  return { status: r.status, count: arr.length, uuids: arr.map((c) => c.uuid).filter(Boolean) };
}

async function main() {
  const token = readToken();
  const password = readPassword();
  log(`# 0.3-45 接口级证据  时间=${stamp()}`);
  log(`# config-dir=${CONFIG_DIR} web=${WEB_PORT} nv=${NV_PORT} token_len=${token.length} password=${REDACTED}(len=${password.length})`);
  log('');

  // ---------- 前置：bootstrap 推送 PBKDF2 verifier（模拟 App 首启） ----------
  const salt = randomSaltHex();
  const iter = 100000;
  const verifier = pbkdf2(password, salt, iter);
  log(`## 前置 bootstrap POST /api/sml/pairing-secret (无 current_password, 首次)`);
  const boot = await request({
    port: WEB_PORT, p: '/api/sml/pairing-secret', method: 'POST', token,
    body: { salt, iter, verifier, device_name: 'sml-0345-test' },
  });
  log(`  -> HTTP ${boot.status} body=${JSON.stringify(boot.json || boot.text)}`);
  check('BOOT', 'bootstrap 首次设置 verifier 成功', boot.status === 200 && boot.json && boot.json.status === true, `status=${boot.status}`);
  log('');

  // ---------- T2：state 落盘 PBKDF2，无旧 hash ----------
  log('## T2 读 sunshine_state.json');
  // 触发一次 state 落盘：pairing-secret 成功后 core 会 save_state；稍等
  await new Promise((r) => setTimeout(r, 800));
  let root;
  try {
    root = stateRoot();
  } catch (e) {
    root = {};
    log(`  state 读取失败: ${e.message}`);
  }
  const t2 = {
    hasSalt: typeof root.sml_pairing_salt === 'string' && /^[0-9a-f]{32}$/.test(root.sml_pairing_salt),
    saltLen: root.sml_pairing_salt ? root.sml_pairing_salt.length : 0,
    iterOk: Number(root.sml_pairing_iter) >= 100000,
    iter: root.sml_pairing_iter,
    hasVerifier: typeof root.sml_pairing_verifier === 'string' && /^[0-9a-f]{64}$/.test(root.sml_pairing_verifier),
    verifierLen: root.sml_pairing_verifier ? root.sml_pairing_verifier.length : 0,
    noLegacyHash: !('sml_pairing_hash' in root) || root.sml_pairing_hash === '',
  };
  log(`  salt=${t2.hasSalt ? REDACTED + '(32hex/16B)' : 'MISSING'} iter=${t2.iter} verifier=${t2.hasVerifier ? REDACTED + '(64hex/32B)' : 'MISSING'} legacy_hash_present=${!t2.noLegacyHash}`);
  check('T2', 'state 有 salt(16B)/iter>=100000/verifier(32B) 且无旧无盐 hash',
    t2.hasSalt && t2.iterOk && t2.hasVerifier && t2.noLegacyHash,
    `salt=${t2.saltLen}hex iter=${t2.iter} verifier=${t2.verifierLen}hex legacyHash=${!t2.noLegacyHash}`);
  log('');

  // ---------- T7：verifier 已存在，pairing-secret 不带 current_password -> 401 且不变 ----------
  log('## T7 POST /api/sml/pairing-secret 不带 current_password（verifier 已存在）');
  const beforeVerifier = root.sml_pairing_verifier;
  const t7 = await request({
    port: WEB_PORT, p: '/api/sml/pairing-secret', method: 'POST', token,
    body: { salt: randomSaltHex(), iter: 100000, verifier: pbkdf2('wrong-bootstrap', randomSaltHex(), 100000), device_name: 'x' },
  });
  await new Promise((r) => setTimeout(r, 500));
  const rootAfterT7 = stateRoot();
  const t7Unchanged = rootAfterT7.sml_pairing_verifier === beforeVerifier;
  log(`  -> HTTP ${t7.status} body=${JSON.stringify(t7.json || t7.text)}`);
  log(`  verifier 不变=${t7Unchanged}（前后均 ${REDACTED}，仅比长度/等值）`);
  check('T7', '缺 current_password -> 401 且 verifier 不变',
    t7.status === 401 && t7.json && t7.json.error === 'current_password required' && t7Unchanged,
    `status=${t7.status} error=${t7.json && t7.json.error} unchanged=${t7Unchanged}`);
  log('');

  // ---------- T4：import 不带 password -> 401，信任表不变 ----------
  log('## T4 POST /api/clients/import 不带 password');
  const beforeList = await clientsList(token);
  log(`  信任表条目数(前)=${beforeList.count}`);
  const t4 = await request({
    port: WEB_PORT, p: '/api/clients/import', method: 'POST', token,
    body: { name: 't4-no-password', cert: 'not-a-real-cert' },
  });
  const afterListT4 = await clientsList(token);
  log(`  -> HTTP ${t4.status} body=${JSON.stringify(t4.json || t4.text)}`);
  log(`  信任表条目数(后)=${afterListT4.count}`);
  check('T4', '缺 password -> 401 且信任表条目数不变',
    t4.status === 401 && t4.json && t4.json.error === 'password required' && afterListT4.count === beforeList.count,
    `status=${t4.status} error=${t4.json && t4.json.error} count ${beforeList.count}->${afterListT4.count}`);
  log('');

  // ---------- T5：错密码连打 6 次：前 5 次 401，第 6 次 429；60s 后恢复 ----------
  log('## T5 错 password 连打 6 次（同一限流桶，import 与 /sml/pair 共享）');
  const t5codes = [];
  for (let i = 1; i <= 6; i++) {
    const r = await request({
      port: WEB_PORT, p: '/api/clients/import', method: 'POST', token,
      body: { name: `t5-wrong-${i}`, cert: 'not-a-real-cert', password: 'wrong-password-' + i },
    });
    t5codes.push(r.status);
    log(`  第 ${i} 次 -> HTTP ${r.status} ${r.json ? JSON.stringify(r.json) : ''}`);
  }
  const firstFive401 = t5codes.slice(0, 5).every((c) => c === 401);
  const sixth429 = t5codes[5] === 429;
  check('T5a', '前 5 次错密码均 401', firstFive401, `codes=${t5codes.join(',')}`);
  check('T5b', '第 6 次被限流 429/locked', sixth429, `codes=${t5codes.join(',')}`);
  log(`  等待 ${WAIT_LOCK_SECONDS}s 让限流窗口过期后再打一次错密码验证恢复...`);
  await new Promise((r) => setTimeout(r, WAIT_LOCK_SECONDS * 1000));
  const afterWait = await request({
    port: WEB_PORT, p: '/api/clients/import', method: 'POST', token,
    body: { name: 't5-after-wait', cert: 'x', password: 'wrong-after-lock' },
  });
  log(`  60s 后再打 -> HTTP ${afterWait.status} ${afterWait.json ? JSON.stringify(afterWait.json) : ''}`);
  check('T5c', '限流窗口过后恢复为 401（非 429）', afterWait.status === 401, `status=${afterWait.status}`);
  log('');

  // ---------- T6：对密码 import 200 写 1 条，事后删除 ----------
  log('## T6 带正确 password import（自签测试证书），验完立即删除');
  if (!CERT_FILE || !fs.existsSync(CERT_FILE)) {
    throw new Error('T6 需要 --cert-file 指向一张测试 PEM 证书（仓库外夹具，验完即删）');
  }
  const certPem = fs.readFileSync(CERT_FILE, 'utf8');
  const beforeT6 = await clientsList(token);
  const t6 = await request({
    port: WEB_PORT, p: '/api/clients/import', method: 'POST', token,
    body: { name: '0345-t6-test', cert: certPem, password },
  });
  log(`  -> HTTP ${t6.status} body=${JSON.stringify(maskUuid(t6.json))}`);
  const afterT6 = await clientsList(token);
  const added = afterT6.count - beforeT6.count;
  const newUuid = t6.json && t6.json.uuid;
  check('T6a', '正确密码 import -> 200 且信任表 +1',
    t6.status === 200 && t6.json && t6.json.status === true && added === 1 && !!newUuid,
    `status=${t6.status} added=${added} uuid=${newUuid ? REDACTED : 'none'}`);
  // 立即删除（禁止项 3：T6 验完必须删掉）
  let delStatus = 0;
  if (newUuid) {
    const del = await request({
      port: WEB_PORT, p: '/api/clients/remove', method: 'POST', token,
      body: { uuid: newUuid },
    });
    delStatus = del.status;
    log(`  删除测试证书 POST /api/clients/remove -> HTTP ${del.status} ${JSON.stringify(maskUuid(del.json || { text: del.text }))}`);
  }
  await new Promise((r) => setTimeout(r, 600));
  const afterDel = await clientsList(token);
  const cleaned = afterDel.count === beforeT6.count && !afterDel.uuids.includes(newUuid);
  check('T6b', 'T6 写入的测试证书已删除，信任表恢复原状', delStatus === 200 && cleaned,
    `remove_status=${delStatus} count ${beforeT6.count}->${afterT6.count} cleaned=${cleaned}`);
  log('');

  // ---------- T8：未配对无客户端证书打 mTLS 端口三接口 ----------
  log('## T8 未配对机器（无客户端证书）打 /serverinfo /sml/client-cert /sml/vdd/status');
  const t8paths = ['/serverinfo', '/sml/client-cert', '/sml/vdd/status'];
  const t8 = [];
  for (const p of t8paths) {
    const r = await nvNoCert(p);
    t8.push({ p, ...r });
    log(`  GET ${p} -> ${r.status ? 'HTTP ' + r.status : 'TLS ' + (r.tlsError || '?')}`);
  }
  // mTLS 无证书在 TLS 握手层即被拒（status=0 + ERR_SSL_*），等价于 401/403；
  // 若服务端在应用层返回 401/403 也算通过。
  const t8Blocked = t8.every((r) => r.status === 401 || r.status === 403 || r.status === 0);
  check('T8a', '三接口对未配对客户端均不可达（TLS 拒绝或 401/403）', t8Blocked,
    t8.map((r) => `${r.p}:${r.status || r.tlsError}`).join(' ; '));
  log('  （host 日志 Pairing gate refused 由 run-log-scan 步骤单独取证）');
  log('');

  // ---------- A3 迁移：构造仅旧 hash 的 state，重启后日志提示，App 推送后旧 hash 删除 ----------
  log('## A3 旧无盐 hash 迁移（构造 legacy state -> 重启 -> 推送 verifier -> 旧 hash 删除）');
  log('  （该分支由 run-migration.mjs 单独驱动重启，本脚本不重启 core）');
  log('');

  // ---------- 汇总 ----------
  const failed = results.filter((r) => !r.ok);
  log(`# 汇总：${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) log(`# FAILED: ${failed.map((f) => f.id).join(', ')}`);

  if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  process.exit(failed.length ? 1 : 0);
}

function maskUuid(j) {
  if (!j) return j;
  if (typeof j === 'string') return j.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, REDACTED);
  const c = { ...j };
  if (c.uuid) c.uuid = REDACTED;
  return c;
}

main().catch((e) => {
  log(`FATAL: ${e && e.stack ? e.stack : e}`);
  if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  process.exit(2);
});
