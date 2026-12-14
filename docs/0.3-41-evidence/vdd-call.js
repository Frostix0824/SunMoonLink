// 0.3-41 收尾：用本机客户端证书（mTLS）打 host 的 /sml/vdd/* 接口。
// 用法：node vdd-call.js <METHOD> <path> [jsonBody]
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');

const host = process.env.SML_HOST || '10.126.126.22';
const port = Number(process.env.SML_PORT || 47984);
const certDir = process.env.SML_CERT_DIR || path.join(os.homedir(), 'AppData', 'Local', 'SunMoonLink');

const method = process.argv[2] || 'GET';
const urlPath = process.argv[3] || '/sml/vdd/status';
const body = process.argv[4] || '';
const timeoutMs = Number(process.env.SML_TIMEOUT || 90000);

const started = Date.now();
const req = https.request(
  {
    host,
    port,
    path: urlPath,
    method,
    cert: fs.readFileSync(path.join(certDir, 'client.crt')),
    key: fs.readFileSync(path.join(certDir, 'client.key')),
    rejectUnauthorized: false,
    agent: false,
    headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
  },
  res => {
    let text = '';
    res.on('data', c => (text += c));
    res.on('end', () => {
      const ms = Date.now() - started;
      console.log(JSON.stringify({ status: res.statusCode, ms, text }, null, 2));
      process.exit(res.statusCode >= 200 && res.statusCode < 300 ? 0 : 2);
    });
  }
);
req.on('error', e => {
  console.error('ERR ' + e.message);
  process.exit(3);
});
req.setTimeout(timeoutMs, () => {
  req.destroy(new Error('timeout after ' + timeoutMs + 'ms'));
});
if (body) req.write(body);
req.end();
