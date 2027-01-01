/** 卡6 取证：带客户端证书直连主机 HTTPS 接口（GET），打印状态码与正文
 * 用法: node hostget.js <host_ip> <pathAndQuery> [port]
 */
'use strict';
const https = require('https'), fs = require('fs'), path = require('path'), os = require('os');
const host = process.argv[2], p = process.argv[3], port = Number(process.argv[4] || 47984);
const dir = path.join(os.homedir(), 'AppData', 'Local', 'SunMoonLink');
const opt = {
  host, port, path: p, method: 'GET', rejectUnauthorized: false, timeout: 8000,
  cert: fs.readFileSync(path.join(dir, 'client.crt')),
  key: fs.readFileSync(path.join(dir, 'client.key')),
};
const req = https.request(opt, (res) => {
  let body = ''; res.on('data', c => body += c);
  res.on('end', () => { console.log('HTTP ' + res.statusCode); console.log(body); });
});
req.on('timeout', () => { console.log('TIMEOUT'); req.destroy(); });
req.on('error', (e) => { console.log('ERR ' + e.message); process.exitCode = 2; });
req.end();
