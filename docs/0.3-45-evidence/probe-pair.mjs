#!/usr/bin/env node
// 0.3-45 三验收：/sml/pair 单次探测 + /sml/unpair 对称删除。
// 密码从命令行传入但绝不打印（证据侧一律以 **** 代替）。
import fs from 'node:fs';
import https from 'node:https';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const PORT = Number(opt('port', '47984'));
const HOST = opt('host', '127.0.0.1');
const CERT = opt('cert', '');
const KEY = opt('key', '');
const NAME = opt('name', '');
const MODE = opt('mode', 'pair'); // pair | unpair
const OUT = opt('out', '');
const PASSWORD = opt('password', '');

const lines = [];
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); lines.push(s); console.log(s); };

const reqOpts = {
  host: HOST, port: PORT, method: 'POST',
  cert: fs.readFileSync(CERT), key: fs.readFileSync(KEY),
  rejectUnauthorized: false, timeout: 10000,
  headers: { 'Content-Type': 'application/json' },
};

function call(path, body) {
  return new Promise((resolve) => {
    const r = https.request({ ...reqOpts, path }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', (e) => resolve({ status: 0, tlsError: e.code || e.message }));
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, tlsError: 'timeout' }); });
    r.end(body ? JSON.stringify(body) : '');
  });
}

const mask = (s) => (s ? s.replace(/./g, '*') : '');
function redact(text) {
  let out = String(text || '');
  if (PASSWORD) out = out.split(PASSWORD).join('****');
  return out.replace(/\s+/g, ' ').slice(0, 400);
}

const run = async () => {
  const stamp = new Date().toISOString();
  if (MODE === 'pair') {
    const certPem = fs.readFileSync(CERT, 'utf8');
    log(`# /sml/pair 探测 时间=${stamp} 目标=${HOST}:${PORT} 条目名=${NAME} password=${mask(PASSWORD)}(长度${PASSWORD.length}) 证书=${CERT.split('/').pop()}(内容不打印)`);
    const r = await call('/sml/pair', { password: PASSWORD, cert: certPem, name: NAME });
    log(`POST /sml/pair -> HTTP ${r.status}${r.tlsError ? ' / TLS ' + r.tlsError : ''}`);
    if (r.body) log(`  body=${redact(r.body)}`);
    log(`# 判定：${r.status === 200 ? '200 = 该密码就是当前配对密码' : r.status === 401 ? '401 = 密码不是这个值（bad_password/no_secret）' : r.status === 429 ? '429 = 被限流桶锁住' : '其它/失败'}`);
    if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
    process.exit(r.status === 200 ? 0 : 1);
  }
  log(`# /sml/unpair 时间=${stamp} 目标=${HOST}:${PORT}（凭本机客户端证书对称删除）`);
  const r = await call('/sml/unpair', {});
  log(`POST /sml/unpair -> HTTP ${r.status}${r.tlsError ? ' / TLS ' + r.tlsError : ''}`);
  if (r.body) log(`  body=${redact(r.body)}`);
  if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  process.exit(r.status === 200 ? 0 : 1);
};
run();
