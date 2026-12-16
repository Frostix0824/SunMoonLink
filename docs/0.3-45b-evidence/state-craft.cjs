// V7/V8 造数 + 校验（node 运行，避免 PowerShell 引号转义）
const fs = require('fs');
const p = process.argv[2];
const mode = process.argv[3];
if (mode === 'craft-empty-string') {
  const s = JSON.parse(fs.readFileSync(p, 'utf8'));
  s.root.named_devices = '';
  fs.writeFileSync(p, JSON.stringify(s, null, 4));
  console.log('crafted named_devices = ""');
} else if (mode === 'craft-null') {
  const s = JSON.parse(fs.readFileSync(p, 'utf8'));
  s.root.named_devices = null;
  if (typeof s.root.sml_peers === 'object') s.root.sml_peers = null;
  fs.writeFileSync(p, JSON.stringify(s, null, 4));
  console.log('crafted named_devices = null, sml_peers = null');
} else if (mode === 'show') {
  const t = fs.readFileSync(p, 'utf8');
  const s = JSON.parse(t);
  console.log('file named_devices   :', JSON.stringify(s.root.named_devices).slice(0, 60));
  console.log('file sml_peers       :', JSON.stringify(s.root.sml_peers).slice(0, 120));
  console.log('isArray(named_devices):', Array.isArray(s.root.named_devices));
  console.log('isArray(sml_peers)    :', Array.isArray(s.root.sml_peers));
  console.log('parsed devices count  :', Array.isArray(s.root.named_devices) ? s.root.named_devices.length : 'N/A');
}
