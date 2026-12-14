const http = require('http');
const fs = require('fs');
const path = require('path');
const root = 'D:\\dev\\SunMoonLink\\dist';
const srv = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.replace(/^\//, '').split('?')[0]);
  const file = path.join(root, name);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('no'); return;
  }
  const stat = fs.statSync(file);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': stat.size });
  fs.createReadStream(file).pipe(res);
});
srv.listen(8092, '0.0.0.0', () => console.log('serving dist on 8092'));
