const http=require('http'),fs=require('fs'),path=require('path');
const base='D:\\dev\\SunMoonLink\\tools\\vdd-assistant';
http.createServer((req,res)=>{
  const name=req.url.replace(/^\//,'').split('?')[0];
  const f=path.join(base,name);
  if(!fs.existsSync(f)){res.writeHead(404);res.end('no');return;}
  const st=fs.statSync(f);
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':st.size});
  fs.createReadStream(f).pipe(res);
}).listen(8091,'0.0.0.0',()=>console.log('serving assistant on 8091'));
