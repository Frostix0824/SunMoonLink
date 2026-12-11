'use strict';
/**
 * 0.2-21 core 假死复现脚本：反复「配对对端 -> 删对端」，不问断，不重启服务。
 *
 * 用法：
 *   node 0.2-21-03-repro-pair-loop.js --peer 10.126.126.22 --password 0000 --count 20
 *
 * 每个周期：
 *   1) POST https://<peer>:47984/sml/pair   带本机 client.crt 做客户端认证
 *   2) POST https://127.0.0.1:47990/api/clients/import   把对端证书写进本机名单
 *   3) POST https://<peer>:47984/sml/unpair 通知对端摘掉本机
 *   4) POST https://127.0.0.1:47990/api/clients/remove   本机摘掉对端
 *   5) GET  https://127.0.0.1:47990/api/clients/list     本机自检（卡死时这里会超时）
 *
 * 结果同时打到 stdout 和 JSONL 文件，供 docs 报告直接引用。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

const PEER = arg('peer', '10.126.126.22');
const PASSWORD = arg('password', '0000');
const COUNT = parseInt(arg('count', '20'), 10);
const PAIR_TIMEOUT = parseInt(arg('pair-timeout', '12000'), 10);
const LOCAL_TIMEOUT = parseInt(arg('local-timeout', '5000'), 10);
const OUT = arg('out', path.join(__dirname, 'repro-pair-loop.jsonl'));
const GAP_MS = parseInt(arg('gap', '300'), 10);
const DEVICE_NAME = arg('name', '本机');

const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const CRT_PATH = path.join(base, 'SunMoonLink', 'client.crt');
const KEY_PATH = path.join(base, 'SunMoonLink', 'client.key');
const TOKEN_PATH = 'C:\\Program Files\\SunMoonLink\\config\\local-auth.token';

const certPem = fs.readFileSync(CRT_PATH, 'utf8');
const keyPem = fs.readFileSync(KEY_PATH, 'utf8');
const token = fs.readFileSync(TOKEN_PATH, 'utf8').trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 23);

function post(host, port, p, bodyObj, opts = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const payload = bodyObj == null ? '' : JSON.stringify(bodyObj);
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
    if (opts.token) headers['X-Sunshine-Local-Token'] = token;
    const req = https.request(
      {
        host, port, path: p, method: opts.method || 'POST',
        rejectUnauthorized: false,
        cert: certPem, key: keyPem,
        headers, timeout: opts.timeout || PAIR_TIMEOUT,
        // 和 App 一致：一次一连接。核心服务端会主动关空闲 socket，复用只会误报 ECONNRESET
        agent: false,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () =>
          resolve({ ok: true, status: res.statusCode, body: data, ms: Date.now() - started }));
      });
    req.on('timeout', () => { req.destroy(new Error('ETIMEDOUT')); });
    req.on('error', (e) => resolve({ ok: false, code: e.code || e.message, ms: Date.now() - started }));
    if (payload) req.write(payload);
    req.end();
  });
}

const localApi = (p, body, opts = {}) =>
  post('127.0.0.1', 47990, p, body, { token: true, timeout: opts.timeout || LOCAL_TIMEOUT, method: opts.method || 'POST' });

const j = (s) => { try { return JSON.parse(s); } catch { return null; } };

async function oneCycle(n) {
  const rec = { cycle: n, at: now() };

  // 1) 配对
  const pair = await post(PEER, 47984, '/sml/pair', { password: PASSWORD, cert: certPem, name: DEVICE_NAME }, { timeout: PAIR_TIMEOUT });
  rec.pair = { status: pair.status, code: pair.code, ms: pair.ms };
  const pr = pair.ok && pair.status === 200 ? j(pair.body) : null;
  const peerCert = pr ? (pr.client_cert || pr.cert || '') : '';
  if (!pair.ok || pair.status !== 200 || !String(peerCert).includes('BEGIN CERTIFICATE')) {
    rec.pair.body = (pair.body || '').slice(0, 200);
    rec.verdict = pair.ok ? 'pair_rejected' : 'pair_unreachable';
    return rec;
  }
  const peerUuidOnPeer = pr.uuid || '';
  rec.pair.peerName = pr.name;
  rec.pair.uuidOnPeer = peerUuidOnPeer;

  // 2) 本机导入对端证书（双向建卡的本地一半）
  const imp = await localApi('/api/clients/import', { name: pr.name || 'Peer', cert: peerCert });
  const impJson = j(imp.body) || {};
  const peerUuid = impJson.uuid || '';
  rec.import = { status: imp.status, code: imp.code, ms: imp.ms, status_field: impJson.status, uuid: peerUuid };
  if (!imp.ok) rec.verdict = 'local_import_unreachable';
  else if (impJson.status !== true) rec.verdict = 'local_import_rejected';

  // 3) 通知对端 unpair
  const unp = await post(PEER, 47984, '/sml/unpair', null, { timeout: 5000 });
  rec.peerUnpair = { status: unp.status, code: unp.code, ms: unp.ms };

  // 4) 本机摘掉对端
  const rem = await localApi('/api/clients/remove', { uuid: peerUuid, name: pr.name || '', ip: PEER });
  rec.localRemove = { status: rem.status, code: rem.code, ms: rem.ms, status_field: (j(rem.body) || {}).status };

  // 5) 本机自检
  const chk = await localApi('/api/clients/list', null, { method: 'GET' });
  rec.selfCheck = { status: chk.status, code: chk.code, ms: chk.ms };

  if (!rec.verdict) {
    if (!chk.ok) rec.verdict = 'self_check_dead';
    else if (!rem.ok) rec.verdict = 'local_remove_dead';
    else rec.verdict = 'ok';
  }
  return rec;
}

(async () => {
  const head = {
    start: now(), peer: PEER, count: COUNT, node: process.version,
    certPath: CRT_PATH, out: OUT,
  };
  console.log(JSON.stringify({ phase: 'start', ...head }));
  fs.writeFileSync(OUT, JSON.stringify({ phase: 'start', ...head }) + '\n');

  let ok = 0, fail = 0;
  for (let n = 1; n <= COUNT; n++) {
    const rec = await oneCycle(n);
    if (rec.verdict === 'ok') ok++; else fail++;
    const line = JSON.stringify(rec);
    console.log(line);
    fs.appendFileSync(OUT, line + '\n');
    if (rec.verdict !== 'ok') {
      // 一出现异常就不再往下压：现场只有一次，先保住
      const stop = { phase: 'abort', cycle: n, verdict: rec.verdict, at: now() };
      console.log(JSON.stringify(stop));
      fs.appendFileSync(OUT, JSON.stringify(stop) + '\n');
      break;
    }
    await sleep(GAP_MS);
  }
  const tail = { phase: 'end', at: now(), ok, fail };
  console.log(JSON.stringify(tail));
  fs.appendFileSync(OUT, JSON.stringify(tail) + '\n');
  process.exit(fail === 0 ? 0 : 2);
})();