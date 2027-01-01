const https=require('https'),fs=require('fs'),os=require('os'),path=require('path');
const dir=path.join(process.env.LOCALAPPDATA,'SunMoonLink');
const opt={cert:fs.readFileSync(path.join(dir,'client.crt')),key:fs.readFileSync(path.join(dir,'client.key')),rejectUnauthorized:false,timeout:5000};
function get(host,p){return new Promise(res=>{const r=https.get({...opt,host,port:47984,path:p},x=>{let d='';x.on('data',c=>d+=c);x.on('end',()=>res(x.statusCode+' '+d.replace(/\s+/g,' ').slice(0,500)));});r.on('error',e=>res('ERR '+e.message));r.on('timeout',()=>{r.destroy();res('TIMEOUT');});});}
(async()=>{for(const h of ['10.126.126.21','192.168.31.178']){console.log(h,await get(h,'/serverinfo?uniqueid=0123456789ABCDEF'));}})();
