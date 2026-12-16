// 0.3-45b 验收脚本：V1 / V2 走真 HTTPS 配对与撤销。
// 用法：node sml-test.mjs <mode> [name]
import fs from 'node:fs';
import https from 'node:https';

const EV = 'D:/dev/SunMoonLink/docs/0.3-45b-evidence';
const CERT = fs.readFileSync(EV + '/../0.3-45-evidence/probe-client.crt', 'utf8');
const KEY = fs.readFileSync(EV + '/../0.3-45-evidence/probe-client.key', 'utf8');
const STATE = 'C:/Program Files/SunMoonLink/config/sunshine_state.json';
const HOST = '127.0.0.1';
const PORT = 47984;

const req = (path, body) => new Promise((resolve) => {
  const payload = body ? JSON.stringify(body) : null;
  const r = https.request({
    host: HOST, port: PORT, path, method: body ? 'POST' : 'GET',
    cert: CERT, key: KEY, rejectUnauthorized: false,
    headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
  }, (res) => {
    let data = '';
    res.on('data', (c) => data += c);
    res.on('end', () => resolve({ status: res.statusCode, body: data }));
  });
  r.on('error', (e) => resolve({ status: 0, body: String(e.message) }));
  if (payload) r.write(payload);
  r.end();
});

const readState = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const devices = () => {
  const d = (readState().root.named_devices) || {};
  return Object.keys(d).map((k) => d[k]);
};

const mode = process.argv[2];
const name = process.argv[3] || 'v-check';

if (mode === 'pair') {
  const r = await req('/sml/pair', { password: '0000', cert: CERT, name });
  console.log('PAIR', name, r.status, r.body);
  const uuid = (() => { try { return JSON.parse(r.body).uuid || ''; } catch { return ''; } })();
  console.log('STATE', JSON.stringify(devices().map((e) => ({ name: e.name, uuid: e.uuid, fp: (e.cert_sha256 || '').slice(0, 16) }))));
  console.log('PAIR_UUID', uuid);
} else if (mode === 'unpair') {
  const r = await req('/sml/unpair', {});
  console.log('UNPAIR', r.status, r.body);
  const s = readState();
  const d = (s.root.named_devices) || {};
  const peers = s.root.sml_peers || [];
  console.log('STATE_AFTER', JSON.stringify({
    named: Object.keys(d).map((k) => ({ name: d[k].name, uuid: d[k].uuid })),
    peers: peers.map((p) => ({ ip: p.ip, name: p.name, uuid: p.uuid })),
  }));
} else if (mode === 'show') {
  const s = readState();
  console.log(JSON.stringify({
    named: devices().map((e) => ({ name: e.name, uuid: e.uuid, enabled: e.enabled, fp: e.cert_sha256 || '' })),
    peers: (s.root.sml_peers || []).map((p) => ({ ip: p.ip, name: p.name, uuid: p.uuid })),
  }, null, 1));
}
