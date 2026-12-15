#!/usr/bin/env node
// 0.3-45 T3 / A4：扫描 core 日志与 App 日志，确认密码明文、salt、verifier、旧 hash 0 命中。
// 安全：只输出每个文件的命中计数，绝不打印匹配行/敏感值。
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const CONFIG_DIR = opt('config-dir', '');
const PASSWORD_FILE = opt('password-file', '');
const STATE_FILE = opt('state-file', '');
const APP_LOG_DIRS = opt('app-log-dirs', '').split(';').filter(Boolean);
const OUT = opt('out', '');

const lines = [];
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); lines.push(s); console.log(s); };

const needles = [];
const password = fs.readFileSync(PASSWORD_FILE, 'utf8').trim();
needles.push({ label: 'password-plaintext', value: password });
if (STATE_FILE && fs.existsSync(STATE_FILE)) {
  const root = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).root || {};
  if (root.sml_pairing_salt) needles.push({ label: 'salt', value: root.sml_pairing_salt });
  if (root.sml_pairing_verifier) needles.push({ label: 'verifier', value: root.sml_pairing_verifier });
  if (root.sml_pairing_hash) needles.push({ label: 'legacy-hash', value: root.sml_pairing_hash });
}

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else if (/\.(log|txt|out|err)$/i.test(name) || /^sunshine\.log/i.test(name)) acc.push(p);
  }
  return acc;
}

const files = [...walk(CONFIG_DIR), ...APP_LOG_DIRS.flatMap((d) => walk(d))];
log(`# T3/A4 日志脱敏扫描 时间=${new Date().toISOString()}`);
log(`# 扫描文件 ${files.length} 个；敏感特征 ${needles.length} 个（值不打印）`);
let totalHits = 0;
for (const f of files) {
  let content;
  try { content = fs.readFileSync(f, 'utf8'); } catch { continue; }
  const hits = [];
  for (const n of needles) {
    if (!n.value) continue;
    let count = 0;
    let idx = content.indexOf(n.value);
    while (idx >= 0) { count++; idx = content.indexOf(n.value, idx + n.value.length); }
    if (count > 0) hits.push(`${n.label}=${count}`);
    totalHits += count;
  }
  log(`  ${path.basename(f)}: ${hits.length ? hits.join(', ') : '0 命中'}`);
}
log(`# 结论：${totalHits === 0 ? 'PASS 日志中无密码/salt/verifier/旧hash' : 'FAIL 发现 ' + totalHits + ' 处敏感串'}`);
if (OUT) fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
process.exit(totalHits === 0 ? 0 : 1);
