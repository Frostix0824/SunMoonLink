// 临时静态文件服务：给 A 机下载 0.11 基线主机 exe（D5 老主机兜底用），仅监听局域网口
const http=require('http'), fs=require('fs'), path=require('path');
const root='D:\\dev\\SunMoonLink\\dist\\_baseline';
http.createServer((req,res)=>{
  const name=decodeURIComponent((req.url||'/').split('?')[0]).replace(/^\/+/,'');
  const f=path.join(root,name);
  if(!f.startsWith(root)||!fs.existsSync(f)){ res.writeHead(404); res.end('nf'); return; }
  const st=fs.statSync(f); res.writeHead(200,{'Content-Length':st.size,'Content-Type':'application/octet-stream'});
  fs.createReadStream(f).pipe(res);
}).listen(8799,'0.0.0.0',()=>console.log('serving',root,'on 8799'));
