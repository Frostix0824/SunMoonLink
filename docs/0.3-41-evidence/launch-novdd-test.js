// 0.3-41 P0 验证：完整 /launch（复刻 smcore 的参数集）+ useVdd=1 + 物理屏不支持的 2560x1440@120
const fs = require('node:fs');
const https = require('node:https');
const crypto = require('node:crypto');
const path = require('node:path');

const dir = path.join(process.env.LOCALAPPDATA, 'SunMoonLink');
const crt = fs.readFileSync(path.join(dir, 'client.crt'), 'utf8');
const key = fs.readFileSync(path.join(dir, 'client.key'), 'utf8');
const HOST = process.env.SML_HOST || '10.126.126.22';
const UID = process.env.SML_UID || 'BC24AE0C-D9CE-4C01-ADE2-AA7A4911BA27'; // A 机已配对的 uniqueid

function get(p) {
  return new Promise((resolve) => {
    const req = https.request({ host: HOST, port: 47984, path: p, method: 'GET', rejectUnauthorized: false, cert: crt, key, timeout: 30000, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, body: 'ERR ' + e.message }));
    req.end();
  });
}

function randHex(nbytes) {
  return crypto.randomBytes(nbytes).toString('hex');
}

(async () => {
  const list = await get('/applist');
  console.log('applist status=' + list.status);
  const ids = [...list.body.matchAll(/<App>[\s\S]*?<(?:ID|Id)>(\d+)<\/(?:ID|Id)>/g)].map((x) => x[1]);
  const appid = ids.length ? ids[0] : '1';
  console.log('appid=' + appid + ' count=' + ids.length);

  const rikey = randHex(16);
  const rikeyid = parseInt(randHex(4), 16);
  const q = `/launch?uniqueid=${UID}&uuid=${randHex(16)}&appid=${appid}`
    + `&mode=2560x1440x120&additionalStates=1&sops=0`
    + `&rikey=${rikey}&rikeyid=${rikeyid}`
    + `&localAudioPlayMode=0&surroundAudioInfo=196610&remoteControllersBitmap=0&gcmap=0&gcpersist=1`
    + `&useVdd=0`;
  const r = await get(q);
  console.log('launch status=' + r.status);
  console.log(r.body.slice(0, 1500));
})();

