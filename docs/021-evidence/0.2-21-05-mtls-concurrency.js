'use strict';
// 0.2-21 诊断：8 路并发 mTLS 握手打对端 47984 /sml/pair，分离「握手卡住」和「握手完成但响应不回」。
// 用法：node 0.2-21-05-mtls-concurrency.js --peer 10.126.126.22 --n 8

const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

const PEER = arg('peer', '10.126.126.22');
const N = parseInt(arg('n', '8'), 10);
const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const cert = fs.readFileSync(path.join(base, 'SunMoonLink', 'client.crt'));
const key = fs.readFileSync(path.join(base, 'SunMoonLink', 'client.key'));

const one = (i) =>
  new Promise((resolve) => {
    const t0 = Date.now();
    const marks = {};
    const body = JSON.stringify({ password: '0000', cert: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', name: 'probe' + i });
    const socket = tls.connect(
      {
        host: PEER, port: 47984, cert, key,
        rejectUnauthorized: false, servername: PEER,
        minVersion: 'TLSv1.2',
      },
      () => {
        marks.handshake = Date.now() - t0;
        socket.write(
          'POST /sml/pair HTTP/1.1\r\nHost: ' + PEER + ':47984\r\nContent-Type: application/json\r\n' +
          'Content-Length: ' + Buffer.byteLength(body) + '\r\nConnection: close\r\n\r\n' + body,
        );
      },
    );
    let data = '';
    socket.setTimeout(30000);
    socket.on('data', (c) => (data += c.toString('utf8')));
    socket.on('end', () => {
      const status = (data.match(/HTTP\/1\.1 (\d+)/) || [])[1] || '-';
      resolve({ i, handshake: marks.handshake, total: Date.now() - t0, status });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ i, handshake: marks.handshake ?? -1, total: Date.now() - t0, status: 'timeout' });
    });
    socket.on('error', (e) => {
      resolve({ i, handshake: marks.handshake ?? -1, total: Date.now() - t0, status: 'ERR:' + e.code });
    });
  });

(async () => {
  const results = await Promise.all(Array.from({ length: N }, (_, i) => one(i)));
  for (const r of results) {
    console.log(JSON.stringify(r));
  }
  const hs = results.map((r) => r.handshake).filter((v) => v >= 0);
  if (hs.length) console.log('handshake max=' + Math.max(...hs) + 'ms');
})();