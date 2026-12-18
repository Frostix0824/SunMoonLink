import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';

const base = path.join(process.env.LOCALAPPDATA, 'SunMoonLink');
const cert = fs.readFileSync(path.join(base, 'client.crt'), 'utf8');
const key = fs.readFileSync(path.join(base, 'client.key'), 'utf8');

const body = JSON.stringify({ password: process.argv[2] || 'SunMoonLink2026', cert, name: 'FROSTIX' });
const req = https.request({
  host: '10.126.126.22', port: 47984, path: '/sml/pair', method: 'POST',
  rejectUnauthorized: false, cert, key, agent: false, timeout: 12000,
  headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
}, (res) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => {
    console.log('status=' + res.statusCode);
    console.log(Buffer.concat(chunks).toString('utf8').slice(0, 800));
  });
});
req.on('timeout', () => { console.log('TIMEOUT'); req.destroy(); });
req.on('error', (e) => console.log('ERR ' + (e.code || '') + ' ' + e.message));
req.end(body);
