'use strict';
/**
 * 0.6.3-C1：出包前强制编译并校验 VDD 特权助手（VddAssistant.exe）。
 *
 * 背景：package.json 的 build.extraFiles 会把 tools/vdd-assistant/VddAssistant.exe 打进
 * resources/vdd-assistant/，但该 exe 由 .gitignore 排除、不在版本库里，scripts 里也没有任何一步
 * 先编译它。文件缺失时 electron-builder 不报错（日志只有一行 file source doesn't exist），
 * 静默产出残包；装上后安装器报「assistant payload missing（安装包不完整）」并 ABORTED
 * （0.6.1-beta.1 就是这么打出来的，三台装机 ExitCode 3）。
 *
 * 本脚本把「缺产物」变成硬失败：
 *   1. 默认模式：执行 tools/vdd-assistant/build.ps1（系统 csc 现场编译），返回码非 0 直接 exit 1；
 *      编完校验 tools/vdd-assistant/VddAssistant.exe 存在且大小 >= 60KB，不满足 exit 1。
 *   2. --check-packed <dir> 模式：校验 <dir>/resources/vdd-assistant/VddAssistant.exe 存在且
 *      大小 >= 60KB，缺了同样 exit 1。
 *
 * 用法：
 *   node tools/build-vdd-assistant.js                                  出包前编译 + 校验
 *   node tools/build-vdd-assistant.js --check-packed dist/win-unpacked 校验打包产物
 * 退出码：0 = 通过；1 = 拦截。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TAG = '[vdd-assistant]';
const repoRoot = path.resolve(__dirname, '..');
const assistantDir = path.join(__dirname, 'vdd-assistant');
const buildScript = path.join(assistantDir, 'build.ps1');
const builtExe = path.join(assistantDir, 'VddAssistant.exe');
const MIN_SIZE = 60 * 1024;
const PACKED_REL = path.join('resources', 'vdd-assistant', 'VddAssistant.exe');

function fail(reason, detail) {
  console.error(TAG + ' FAIL ' + reason);
  if (detail) {
    const lines = Array.isArray(detail) ? detail : [detail];
    for (const l of lines) console.error(TAG + '      ' + l);
  }
  console.error(TAG + ' VddAssistant.exe 未生成或体积异常，安装包会残，已中止');
  process.exit(1);
}

function checkExe(exePath, what) {
  let st = null;
  try {
    st = fs.statSync(exePath);
  } catch (_) {
    st = null;
  }
  if (!st || !st.isFile()) {
    fail(`${what}不存在：${exePath}`, `缺了它打包会静默产出残包（安装器报 assistant payload missing）`);
  }
  if (st.size < MIN_SIZE) {
    fail(`${what}体积异常：${st.size} 字节 < 最低 ${MIN_SIZE} 字节（60KB）`, `文件：${exePath}`);
  }
  console.log(TAG + ` OK ${what}存在且大小正常：${st.size} 字节（>= ${MIN_SIZE}）${exePath}`);
  return st.size;
}

function compile() {
  if (!fs.existsSync(buildScript)) {
    fail(`编译脚本不存在：${buildScript}`, '无法现场编译 VddAssistant.exe（tools/vdd-assistant/build.ps1 缺失或已被改名）');
  }
  console.log(TAG + ' 开始编译：' + buildScript);
  // 用系统自带的 Windows PowerShell（5.1）调 build.ps1；清掉继承来的 PSModulePath，
  // 否则从 pwsh 7 启动时会带上 7 的模块路径，5.1 找不到自己的 Get-FileHash 等命令而误报失败。
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const psExe = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = Object.assign({}, process.env);
  delete env.PSModulePath;
  const r = spawnSync(fs.existsSync(psExe) ? psExe : 'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', buildScript], {
      cwd: repoRoot,
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
  if (r.error) {
    fail('无法调用 PowerShell 执行 build.ps1：' + r.error.message);
  }
  if (r.status !== 0) {
    fail(`build.ps1 返回码非 0（exit=${r.status}${r.signal ? ' signal=' + r.signal : ''}），放弃出包`);
  }
  checkExe(builtExe, '编译产物');
  console.log(TAG + ' OK 编译与校验完成，VddAssistant.exe 已就绪');
}

function checkPacked(args) {
  const idx = args.indexOf('--check-packed');
  const dirArg = args[idx + 1];
  if (!dirArg || dirArg.startsWith('--')) {
    fail('--check-packed 需要指定打包输出目录，例如：--check-packed dist/win-unpacked');
  }
  const outDir = path.resolve(repoRoot, dirArg);
  if (!fs.existsSync(outDir)) {
    fail(`打包输出目录不存在：${outDir}`);
  }
  const packedExe = path.join(outDir, PACKED_REL);
  checkExe(packedExe, '打包产物');
  console.log(TAG + ' OK 打包目录里的 VddAssistant.exe 校验通过');
}

const args = process.argv.slice(2);
if (args.includes('--check-packed')) {
  checkPacked(args);
} else {
  compile();
}