'use strict';

/**
 * 0.3-04 VRR 子项：这个开关已删除，老配置里的历史值必须能安全加载。
 * 跑法：node main/config-vrr-selftest.js
 * 只碰临时目录，不动 %APPDATA% 里的真配置。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfigStore, DEFAULT_CONFIG } = require('./config');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}

function freshDir(tag) {
  const d = path.join(os.tmpdir(), `sml-vrr-${tag}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function writeCfg(dir, obj) {
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(obj, null, 2), 'utf8');
}
function readCfg(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
}

/* 把 console.log 抓下来，用来验证「旧值被丢弃」有没有留一行日志 */
const logs = [];
const realLog = console.log;
function capture(fn) {
  logs.length = 0;
  console.log = (...a) => logs.push(a.join(' '));
  try { return fn(); } finally { console.log = realLog; }
}

console.log('--- 1. 开关已经从默认值里消失 ---');
check('1a DEFAULT_CONFIG.tg 没有 vrr 键', !('vrr' in DEFAULT_CONFIG.tg), JSON.stringify(DEFAULT_CONFIG.tg));

console.log('\n--- 2. 带旧值的配置：能加载、值被丢弃、立刻落盘 ---');
{
  const dir = freshDir('legacy');
  writeCfg(dir, {
    version: 1,
    opts: { fpsSel: '120 帧', bps: '20M' },
    tg: { vrr: true, hdr: true, boot: false, lockPointer: true, clip: false },
    codec: ['H.264'],
    codecMigrated: true,
    devices: []
  });
  let threw = null, got = null;
  const store = createConfigStore(dir);
  try { got = capture(() => store.get()); } catch (e) { threw = e; }
  check('2a 带 tg.vrr 的老配置能正常加载（不抛）', !threw, threw ? String(threw.message) : 'ok');
  check('2b 返回对象里没有 vrr', got && !('vrr' in got.tg), got ? JSON.stringify(got.tg) : '(null)');
  check('2c 其它开关原样保留', got && got.tg.hdr === true && got.tg.boot === false && got.tg.lockPointer === true && got.tg.clip === false,
    got ? `hdr=${got.tg.hdr} boot=${got.tg.boot} lockPointer=${got.tg.lockPointer} clip=${got.tg.clip}` : '');
  check('2d opts 不受影响', got && got.opts.fpsSel === '120 帧' && got.opts.bps === '20M', got ? JSON.stringify(got.opts) : '');
  const onDisk = readCfg(dir);
  check('2e 磁盘上已经没有 vrr（自动落盘一次）', !('vrr' in (onDisk.tg || {})), JSON.stringify(onDisk.tg));
  check('2f 打过一行丢弃日志', logs.some((s) => s.includes('SMLVrr: dropped legacy tg.vrr')), logs.filter((s) => s.includes('SMLVrr'))[0] || '(无)');
}

console.log('\n--- 3. 只有 vrr 的极简/半残配置也能起（默认值补齐）---');
{
  const dir = freshDir('minimal');
  writeCfg(dir, { version: 1, tg: { vrr: false } });
  let threw = null, got = null;
  try { got = createConfigStore(dir).get(); } catch (e) { threw = e; }
  check('3a 不抛', !threw, threw ? String(threw.message) : 'ok');
  check('3b tg.vrr 被丢掉且 tg 为空对象', got && Object.keys(got.tg).length === 0, got ? JSON.stringify(got.tg) : '');
  check('3c 其它字段补成默认', got && Array.isArray(got.codec) && got.decPriority.length === 2 && got.pairingPassword === '0000',
    got ? `codec=${JSON.stringify(got.codec)} decPriority=${JSON.stringify(got.decPriority)}` : '');
}

console.log('\n--- 4. 渲染层/旧备份再把 vrr 塞回来：set() 也不让它落盘 ---');
{
  const dir = freshDir('set');
  const store = createConfigStore(dir);
  const r1 = store.set({ tg: { vrr: true, hdr: false, rumble: true } });
  check('4a set 的返回里没有 vrr', !('vrr' in r1.tg), JSON.stringify(r1.tg));
  check('4b 同批其它键照样写进去', r1.tg.hdr === false && r1.tg.rumble === true, `hdr=${r1.tg.hdr} rumble=${r1.tg.rumble}`);
  const r2 = store.set({ tg: { ...r1.tg, vrr: false } });
  check('4c 再塞一次 false 也不留', !('vrr' in r2.tg), JSON.stringify(r2.tg));
  store.flush();
  const onDisk = readCfg(dir);
  check('4d flush 后磁盘仍无 vrr', !('vrr' in (onDisk.tg || {})), JSON.stringify(onDisk.tg));
}

console.log('\n--- 5. 删干净：源码里没有残留的消费者/界面项 ---');
{
  const appHtml = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const cfgSrc = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  check('5a 界面里没有「可变刷新率」文案', !appHtml.includes('可变刷新率'), 'index.html');
  check('5b 界面里没有 S.tg.vrr 用法', !/S\.tg\.vrr/.test(appHtml), 'index.html');
  check('5c DEF_TG 里没有 vrr', !/DEF_TG\s*=\s*\{[^}]*\bvrr\b/.test(appHtml), 'DEF_TG');
  check('5d main 的启动逻辑不读 vrr（只保留丢弃闸门）',
    !/vrr/i.test(mainSrc.replace(/\/\*[\s\S]*?\*\//g, '')),
    'index.js 无 vrr 引用');
  const hits = (cfgSrc.match(/\bvrr\b/g) || []).length;
  check('5e config.js 里 vrr 只出现在两处丢弃闸门（6 次命中：normalize 2 + load 3 + 日志 1）', hits === 6, `命中 ${hits} 次`);
}

console.log(`\n结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
process.exit(fail === 0 ? 0 : 1);
