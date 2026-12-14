const fs=require('node:fs'),https=require('node:https'),crypto=require('node:crypto'),path=require('node:path');
const dir=path.join(process.env.LOCALAPPDATA,'SunMoonLink');
const crt=fs.readFileSync(path.join(dir,'client.crt'),'utf8'),key=fs.readFileSync(path.join(dir,'client.key'),'utf8');
const p='/cancel?uniqueid=BC24AE0C-D9CE-4C01-ADE2-AA7A4911BA27&uuid='+crypto.randomBytes(16).toString('hex');
const req=https.request({host:'10.126.126.22',port:47984,path:p,method:'GET',rejectUnauthorized:false,cert:crt,key,timeout:20000,agent:false},res=>{const c=[];res.on('data',d=>c.push(d));res.on('end',()=>console.log('cancel status='+res.statusCode+' '+Buffer.concat(c).toString('utf8').slice(0,300)));});
req.on('error',e=>console.log('ERR '+e.message));req.end();
