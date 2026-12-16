// T9 真机配对（协议级，用 A 的真实 App 客户端证书，不走 import、不用 token）
// 用法: node t9-pair.mjs <host> <password> <name>
const fs=require('fs'),https=require('https'),crypto=require('crypto');
const host=process.argv[2]||'10.126.126.22';
const password=process.argv[3]||'0000';
const name=process.argv[4]||'FROSTIX';
const crt=fs.readFileSync('C:/Users/26736/AppData/Local/SunMoonLink/client.crt','utf8');
const key=fs.readFileSync('C:/Users/26736/AppData/Local/SunMoonLink/client.key','utf8');
const fp=crypto.createHash('sha256').update(crt.replace(/\r/g,'')).digest('hex').slice(0,16);
const body=JSON.stringify({password,cert:crt,name});
const req=https.request({host,port:47984,path:'/sml/pair',method:'POST',rejectUnauthorized:false,cert:crt,key:key,
  headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
  let d='';res.on('data',c=>d+=c);res.on('end',()=>{
    console.log('HTTP',res.statusCode);
    let j={};try{j=JSON.parse(d)}catch{}
    console.log('uuid',j.uuid||'-','name',j.name||'-','hasServerCert',!!(j.cert||j.client_cert));
    if(res.statusCode!==200)console.log('body',d.slice(0,200));
  });});
req.on('error',e=>console.log('ERR',e.message));
req.end(body);
console.log('certFp16',fp);
