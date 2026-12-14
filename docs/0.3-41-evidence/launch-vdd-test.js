// 0.3-41 P0 验证：用 A 机已配对客户端证书向 C 机 host 发一次「要虚拟屏 + 物理屏不支持的尺寸/帧率」的启动请求
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const dir = path.join(process.env.LOCALAPPDATA, 'SunMoonLink');
const crt = fs.readFileSync(path.join(dir, 'client.crt'), 'utf8');
const key = fs.readFileSync(path.join(dir, 'client.key'), 'utf8');
const HOST = process.env.SML_HOST || '10.126.126.22';

function get(p) {
  return new Promise((resolve) => {
    const req = https.request({ host: HOST, port: 47984, path: p, method: 'GET', rejectUnauthorized: false, cert: crt, key, timeout: 25000, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, body: 'ERR ' + e.message }));
    req.end();
  });
}

(async () => {
  const list = await get('/applist');
  console.log('applist status=' + list.status);
  let appid = '1';
  try {
    const xml = list.body;
    const m = xml.match(/<App><IsHdrSupported>[^<]*<\/IsHdrSupported><AppTitle>([^<]*)<\/AppTitle>/);
    const ids = [...xml.matchAll(/<App>[\s\S]*?<ID>(\d+)<\/ID>[\s\S]*?<AppTitle>([^<]*)<\/AppTitle>/g)].map((x) => ({ id: x[1], title: x[2] }));
    console.log('apps=' + JSON.stringify(ids.slice(0, 6)));
    if (ids.length) appid = ids[0].id;
    else if (m) console.log('title=' + m[1]);
  } catch (e) { console.log('parse err ' + e.message); }

  // 关键：useVdd=1（要求虚拟屏）+ 物理屏原生不支持的 2560x1440@120
  const q = `/launch?appid=${appid}&width=2560&height=1440&fps=120&useVdd=1&rtsp_port=48010`;
  const r = await get(q);
  console.log('launch status=' + r.status);
  console.log(r.body.slice(0, 1200));
})();
