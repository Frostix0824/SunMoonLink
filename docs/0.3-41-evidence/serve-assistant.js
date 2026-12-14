const http=require('http'),fs=require('fs'),path=require('path');
const roots=['D:\\dev\\SunMoonLink\\tools\\vdd-assistant','D:\\dev\\SunMoonLink\\docs\\0.3-41-evidence','D:\\dev\\SunMoonLink\\dist'];
http.createServer((req,res)=>{
  const name=req.url.replace(/^\//,'').split('?')[0];
  for(const base of roots){
    const f=path.join(base,name);
    if(fs.existsSync(f)&&fs.statSync(f).isFile()){
      const st=fs.statSync(f);
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':st.size});
      fs.createReadStream(f).pipe(res); return;
    }
  }
  res.writeHead(404);res.end('no');
}).listen(8091,'0.0.0.0',()=>console.log('serving on 8091'));
