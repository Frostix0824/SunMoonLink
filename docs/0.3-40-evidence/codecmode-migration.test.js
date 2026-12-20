// 0.3-40 三尾巴：codecMode 归位规则的四组单元验证（临时目录，不碰真配置）
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfigStore } = require('D:/dev/SunMoonLink/main/config.js');

function run(name, seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smlcfg-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(seed, null, 2), 'utf8');
  const store = createConfigStore(dir);
  store.get();          // 触发 load()（迁移在这里）
  store.flush();
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  console.log(`\n== ${name} ==`);
  console.log('  before : codecMode=' + JSON.stringify(seed.codecMode) + '  codecOrder=' + JSON.stringify(seed.codecOrder));
  console.log('  after  : codecMode=' + JSON.stringify(after.codecMode) + '  codecOrder=' + JSON.stringify(after.codecOrder));
  return after;
}

const base = { version: 1, opts: {}, tg: {}, rd: {}, codecMigrated: true, decFollowOrder: true };

// 1) 老配置：没有 codecMode，codecOrder 恰好默认 → 应补 auto
run('1 缺 codecMode + 默认顺序', { ...base, codecOrder: ['av1', 'hevc', 'h264'] });
// 2) 老配置：没有 codecMode，codecOrder 为空/缺失 → 应补 auto
run('2 缺 codecMode + 没有 codecOrder', { ...base });
// 3) 反例一：没有 codecMode，但顺序是用户手排的 → 不补、不改
run('3 反例 缺 codecMode + 手排顺序 h264,hevc,av1', { ...base, codecOrder: ['h264', 'hevc', 'av1'] });
// 4) 反例二：codecMode 已是 h264 → 不动
run('4 反例 codecMode=h264 + 默认顺序', { ...base, codecMode: 'h264', codecOrder: ['av1', 'hevc', 'h264'] });
// 5) 二次启动不重复改写
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smlcfg-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ ...base, codecOrder: ['av1', 'hevc', 'h264'] }), 'utf8');
  createConfigStore(dir).get();
  const once = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  const m1 = fs.statSync(path.join(dir, 'config.json')).mtimeMs;
  const s2 = createConfigStore(dir);
  s2.get(); s2.flush();
  const twice = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  console.log('\n== 5 二次启动 ==');
  console.log('  codecMode=' + JSON.stringify(JSON.parse(twice).codecMode) + '  内容相同=' + (once === twice));
}
