const http = require('http');
const fs = require('fs');
const path = 'D:\\dev\\SunMoonLink\\dist\\win-unpacked\\sunshine.exe';
const srv = http.createServer((req, res) => {
  if (req.url.startsWith('/sunshine.exe')) {
    const stat = fs.statSync(path);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': stat.size });
    fs.createReadStream(path).pipe(res);
  } else {
    res.writeHead(404); res.end('no');
  }
});
srv.listen(8090, '0.0.0.0', () => console.log('serving on 8090'));
