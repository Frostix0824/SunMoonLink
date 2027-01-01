const http=require('http'),fs=require('fs'),path=require('path');
const dir=process.argv[2];
http.createServer((q,s)=>{
  if(q.method==='GET'&&q.url==='/ping'){s.writeHead(200);return s.end('pong');}
  if(q.method==='POST'&&q.url.startsWith('/put/')){
    const name=decodeURIComponent(q.url.slice(5));
    if(name.includes('/')||name.includes('\\')||name.includes('..')){s.writeHead(400);return s.end('bad');}
    const chunks=[];
    q.on('data',c=>chunks.push(c));
    q.on('end',()=>{const buf=Buffer.concat(chunks);fs.writeFileSync(path.join(dir,name),buf);console.log('got',name,buf.length);s.writeHead(200);s.end('ok '+buf.length);});
    return;
  }
  s.writeHead(404);s.end('nf');
}).listen(8793,'0.0.0.0',()=>console.log('recv up'));
