#!/usr/bin/env node
'use strict';
/*
 * 0.13-1：系统键捕获纯函数 DecideSysKeysCapture 的自检入口（node 可直接跑）。
 * 纯函数本体在 core/src/sml_syskeys_policy.h，断言在 core/tests/syskeys_policy_test.cpp。
 * 本脚本：① 做一个源码守卫（判定不许依赖指针锁定/鼠标档位/全局状态）；
 *         ② 源文件比 exe 新或 exe 不存在时用 cmake 增量构建 sml_syskeys_test；
 *         ③ 运行并逐行打印 PASS/FAIL，整套失败时退出码非 0。
 * 用法：node scripts/syskeys-policy-selftest.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const buildDir = path.join(root, 'core', 'build');
const exe = path.join(buildDir, 'Release', 'sml_syskeys_test.exe');
const policyFile = path.join(root, 'core', 'src', 'sml_syskeys_policy.h');
const testFile = path.join(root, 'core', 'tests', 'syskeys_policy_test.cpp');
const cmakeFile = path.join(root, 'core', 'CMakeLists.txt');
const deps = [policyFile, testFile, cmakeFile];

let extraFail = 0;

// ① 源码守卫：纯函数里不得再出现指针锁定 / 鼠标档位 / 全局捕获状态依赖
const policySrc = fs.readFileSync(policyFile, 'utf8');
const stripped = policySrc.replace(/\/\/[^\n]*/g, ''); // 去掉注释再查，避免注释误伤
if (/\blockApplied\b|\bMouseMode\b|\blocked_\b|\bsysKeysCaptureActive\b/.test(stripped)) {
  console.log('[FAIL] policy_has_no_pointer_lock_or_mouse_mode_dependency (found banned identifier in code)');
  extraFail++;
} else {
  console.log('[PASS] policy_has_no_pointer_lock_or_mouse_mode_dependency');
}

// ② 按需构建（增量；没有 core/build 时先自动 cmake 配置）
const needBuild = !fs.existsSync(exe) ||
  deps.some((f) => fs.existsSync(f) && fs.statSync(f).mtimeMs > fs.statSync(exe).mtimeMs);
if (needBuild) {
  if (!fs.existsSync(path.join(buildDir, 'CMakeCache.txt'))) {
    const c = spawnSync('cmake', ['-S', path.join(root, 'core'), '-B', buildDir], {
      cwd: root, encoding: 'utf8'
    });
    if (c.error || c.status !== 0) {
      console.error('cmake 配置 core 失败：' + (c.error ? c.error.message : ''));
      if (c.stdout) console.error(c.stdout);
      if (c.stderr) console.error(c.stderr);
      process.exit(c.status || 2);
    }
  }
  const b = spawnSync('cmake', ['--build', buildDir, '--config', 'Release', '--target', 'sml_syskeys_test'], {
    cwd: root, encoding: 'utf8'
  });
  if (b.error || b.status !== 0) {
    console.error('构建 sml_syskeys_test 失败：' + (b.error ? b.error.message : ''));
    if (b.stdout) console.error(b.stdout);
    if (b.stderr) console.error(b.stderr);
    process.exit(b.status || 2);
  }
}

// ③ 运行并转发 PASS/FAIL 与退出码
const r = spawnSync(exe, [], { cwd: root, encoding: 'utf8' });
if (r.error) {
  console.error('运行 ' + exe + ' 失败：' + r.error.message);
  process.exit(2);
}
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
const failedLines = (String(r.stdout || '').match(/^\[FAIL\]/gm) || []).length + extraFail;
process.exit((r.status !== 0 || failedLines > 0) ? 1 : 0);
