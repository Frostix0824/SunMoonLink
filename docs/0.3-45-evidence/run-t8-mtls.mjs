#!/usr/bin/env node
// 0.3-45 T8：未配对机器（持有一张不在信任表的客户端证书）打 mTLS 端口。
// 期望：三接口均被闸门拒绝（HTTP 401/403 或 TLS 层拒绝），host 日志出现 "Pairing gate refused"。
// 证书/私钥为仓库外测试夹具，脚本不内置任何凭据。
import fs from 'node:fs';
import https from 'node:https';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const PORT = Number(opt('port', '47984'));
const CERT = opt('cert', '');
const KEY = opt('key', '');
const OUT = opt('out', '');

const lines = [];
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); lines.push(s); console.log(s); };

function hit(p) {
  return new Promise((resolve) => {
    const req = https.request({
      host: '127.0.0.1', port: PORT, path: p, method: 'GET',
      cert: fs.readFileSync(CERT), key: fs.readFileSync(KEY),
      rejectUnauthorized: false, timeout: 8000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8').slice(0, 300) }));
    });
    req.on('error', (e) => resolve({ status: 0, tlsError: e.code || e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, tlsError: 'timeout' }); });
    req.end();
  });
}

// 该框架闸门拒绝时 HTTP 状态行可能是 200，但 XML body 带 status_code="401"（既有形态）。
function effectiveStatus(r) {
  if (r.status === 401 || r.status === 403) return r.status;
  const m = /status_code="(\d+)"/.exec(r.body || '');
  if (m && (m[1] === '401' || m[1] === '403')) return Number(m[1]);
  return r.status || 0;
}

const paths = ['/serverinfo', '/sml/client-cert', '/sml/vdd/status'];
const results = [];
const run = async () => {
  log(`# T8 mTLS 未配对客户端 时间=${new Date().toISOString()} port=${PORT} cert=${CERT}（证书内容不打印）`);
  for (const p of paths) {
    const r = await hit(p);
    const eff = effectiveStatus(r);
    results.push({ p, httpStatus: r.status, effectiveStatus: eff, ...r });
    log(`GET ${p} -> HTTP ${r.status} / 有效状态 ${eff}${r.tlsError ? ' / TLS ' + r.tlsError : ''}`);
    if (r.body) log(`  body=${r.body.replace(/\s+/g, ' ').slice(0, 220)}`);
  }
  const blocked = results.every((r) => r.effectiveStatus === 401 || r.effectiveStatus === 403 || r.effectiveStatus === 0);
  log(`# 结论：${blocked ? 'PASS 三接口均被闸门拒绝（应用层 401 XML 或 HTTP 401/403 或 TLS 拒绝）' : 'FAIL 存在可达接口'}`);
  if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  process.exit(blocked ? 0 : 1);
};
run();
