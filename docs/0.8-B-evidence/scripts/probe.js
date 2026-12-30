const https = require('https'), fs = require('fs');
const cert = fs.readFileSync('C:/Users/26736/AppData/Local/SunMoonLink/client.crt');
const key = fs.readFileSync('C:/Users/26736/AppData/Local/SunMoonLink/client.key');
const tokenPath = fs.existsSync('D:/software/SunMoonLink/config/local-auth.token')
  ? 'D:/software/SunMoonLink/config/local-auth.token'
  : 'C:/Program Files/SunMoonLink/config/local-auth.token';
const token = fs.readFileSync(tokenPath, 'utf8').trim();
function get(port, path, useMtls, headers) {
  return new Promise((res, rej) => {
    const opt = { host: '127.0.0.1', port, path, method: 'GET', rejectUnauthorized: false, headers: headers || {} };
    if (useMtls) { opt.cert = cert; opt.key = key; }
    https.get(opt, (r) => { let b = ''; r.on('data', (d) => b += d); r.on('end', () => res({ status: r.statusCode, body: b })); }).on('error', rej);
  });
}
(async () => {
  const out = process.argv[2];
  const displays = await get(47984, '/displays', true, {});
  const serverinfo = await get(47984, '/serverinfo', true, {});
  const config = await get(47990, '/api/config', false, { 'X-Sunshine-Local-Token': token });
  fs.writeFileSync(out + '-displays.json', displays.body);
  fs.writeFileSync(out + '-displays.http.txt', 'HTTP ' + displays.status + '\n');
  fs.writeFileSync(out + '-serverinfo.xml', serverinfo.body);
  fs.writeFileSync(out + '-api_config.json', config.body);
  fs.writeFileSync(out + '-api_config.http.txt', 'HTTP ' + config.status + '\n');
  console.log('displays HTTP', displays.status, displays.body);
  const m = /<FsDisplayModes>([^<]*)<\/FsDisplayModes>/.exec(serverinfo.body);
  console.log('FsDisplayModes', m ? m[1] : '(none)');
  console.log('api/config HTTP', config.status, 'len', config.body.length);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
