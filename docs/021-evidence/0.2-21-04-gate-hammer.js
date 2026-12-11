'use strict';
/**
 * 0.2-21 补充取证：反复打「配对门禁拒绝」路径。
 * 现场日志里对端一直被打回：SSL Verification error + Pairing gate refused path=/serverinfo，
 * 本脚本复刻这条路径：本机证书在被对端摘掉之后，继续高频打 /serverinfo，并周期补一次 /sml/unpair。
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const PEER = process.argv[2] || '10.126.126.22';
const N = parseInt(process.argv[3] || '300', 10);
const base = process.env.LOCALAPPDATA;
const cert = fs.readFileSync(path.join(base, 'SunMoonLink', 'client.crt'), 'utf8');
const key = fs.readFileSync(path.join(base, 'SunMoonLink', 'client.key'), 'utf8');

function req(p, method = 'GET') {
  return new Promise((r) => {
    const t0 = Date.now();
    const q = https.request({ host: PEER, port: 47984, path: p, method, rejectUnauthorized: false, cert, key, timeout: 8000, agent: false },
      (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => r({ s: res.statusCode, ms: Date.now() - t0, len: d.length })); });
    q.on('timeout', () => q.destroy(new Error('ETIMEDOUT')));
    q.on('error', (e) => r({ err: e.code || e.message, ms: Date.now() - t0 }));
    q.end();
  });
}

(async () => {
  let ok = 0, bad = 0, maxMs = 0;
  for (let i = 1; i <= N; i++) {
    const r = await req('/serverinfo');
    if (r.err) { bad++; console.log(`#${i} ERR ${r.err} ${r.ms}ms`); }
    else { ok++; if (r.ms > maxMs) maxMs = r.ms; }
    if (i % 10 === 0) {
      const u = await req('/sml/unpair', 'POST');
      console.log(`#${i} unpair=${u.s || u.err} ${u.ms}ms  serverinfo_max=${maxMs}ms`);
    }
  }
  console.log(JSON.stringify({ done: true, n: N, ok, bad, maxMs }));
  process.exit(0);
})();