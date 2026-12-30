const https=require('https'),fs=require('fs'),path=require('path');
const dir=path.join(process.env.LOCALAPPDATA,'SunMoonLink');
const req=https.request({host:'127.0.0.1',port:47984,path:'/displays',method:'GET',rejectUnauthorized:false,cert:fs.readFileSync(path.join(dir,'client.crt')),key:fs.readFileSync(path.join(dir,'client.key'))},res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>{console.log('status='+res.statusCode);console.log(d);});});
req.on('error',e=>{console.error('ERR '+e.message);process.exit(1);});req.end();