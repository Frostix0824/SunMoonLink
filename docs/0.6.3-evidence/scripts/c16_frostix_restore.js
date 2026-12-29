const https = require('node:https'); const fs = require('node:fs');
const cert = fs.readFileSync(process.env.LOCALAPPDATA + '\\SunMoonLink\\client.crt');
const key = fs.readFileSync(process.env.LOCALAPPDATA + '\\SunMoonLink\\client.key');
function call(method, pathName, body, timeout) {
  return new Promise((resolve) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {};
    const req = https.request({ host: '127.0.0.1', port: 47984, path: pathName, method, rejectUnauthorized: false, cert, key, timeout, headers, agent: false }, (res) => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => { console.log('--- ' + method + ' ' + pathName + ' => HTTP ' + res.statusCode); console.log(Buffer.concat(chunks).toString('utf8').slice(0,2000)); resolve(); });
    });
    req.on('timeout', () => { console.log('--- TIMEOUT'); req.destroy(); resolve(); });
    req.on('error', e => { console.log('--- ERR ' + (e.code||e.message)); resolve(); });
    req.end(payload || undefined);
  });
}
(async () => {
  await call('POST', '/sml/vdd/restore', { why: 'c16_f_regression_cleanup' }, 45000);
  await call('GET', '/sml/vdd/status', null, 8000);
})();
