// 卡6 取证用：临时静态文件服务（只读 dist 目录，供 A / TC572 下载安装包与老主机 exe）
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = 'D:\\dev\\SunMoonLink\\dist';
http.createServer((req, res) => {
  const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
  const file = path.resolve(ROOT, rel);
  if (!file.toLowerCase().startsWith(ROOT.toLowerCase())) { res.writeHead(403); return res.end('no'); }
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Length': st.size, 'Content-Type': 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}).listen(8790, '0.0.0.0', () => console.log('serving ' + ROOT + ' on 8790'));
