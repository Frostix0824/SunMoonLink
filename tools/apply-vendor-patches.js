'use strict';
/**
 * 编译 core 之前必须跑：把 tools/vendor-patches 下登记过的 vendor 补丁打到对应子模块。
 *
 * 背景（0.3-06）：moonlight-common-c 的音频改动曾经存在于子模块的本地提交 44ecd5e，
 * 而 .gitmodules 指向的是上游仓库 —— 别人 clone + submodule update 根本拿不到那个提交，
 * 构建直接缺音频握手。所以子模块回到上游基准 f007641，改动改成 patch 承载。
 *
 * 每个 patch 的文件头自带三条信息，本脚本只认这三行，不猜目录：
 *   # 适用仓库: core/third_party/moonlight-common-c
 *   # 基准 commit: f007641bd148a0d2f3b611178f4f606facb9156b
 *   # 用途: ...
 *
 * 每张 patch 的处理顺序（幂等，重复跑不会重复打）：
 *   1. HEAD 不在基准 commit 上 → 直接失败（不是基准状态就别硬打，结果不可预测）
 *   2. git apply --check --reverse 通过 → 说明已经打过了，打印 "already applied" 跳过
 *   3. git apply --check 不通过 → 打印冲突文件清单，exit 1（绝不静默跳过）
 *   4. 通过 → git apply，打印 applied
 *
 * 用法：
 *   node tools/apply-vendor-patches.js            打补丁（幂等）
 *   node tools/apply-vendor-patches.js --check    只检查，不打（供 verify 用）
 * 退出码：0 = 全部补丁处于"已应用"状态；1 = 有 patch 没打上 / 状态不对。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const patchDir = path.join(__dirname, 'vendor-patches');
const TAG = '[vendor-patch]';
const checkOnly = process.argv.includes('--check');

function gitCandidates() {
  const list = [];
  if (process.env.GIT) list.push(process.env.GIT);
  list.push('git');
  list.push('C:\\Program Files\\Git\\cmd\\git.exe');
  list.push('C:\\Program Files (x86)\\Git\\cmd\\git.exe');
  list.push('C:\\Program Files\\Git\\bin\\git.exe');
  return list;
}

// 返回 { ok, out, err }；找不到 git 可执行文件时 ok=false 且 err 提示
function runGit(args, cwd) {
  let lastErr = null;
  for (const exe of gitCandidates()) {
    try {
      const out = execFileSync(exe, args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { ok: true, out: out || '', err: '' };
    } catch (e) {
      if (e.code === 'ENOENT') continue; // 候选不存在，换下一个
      return {
        ok: false,
        out: (e.stdout || '').toString(),
        err: ((e.stderr || '') + (e.stdout || '')).toString() || e.message,
      };
    }
  }
  return {
    ok: false,
    out: '',
    err: '找不到 git 可执行文件（试过：' + gitCandidates().join(' / ') + '）',
    noGit: true,
    lastErr,
  };
}

function fail(lines) {
  console.error(TAG + ' FAIL ' + lines[0]);
  for (const l of lines.slice(1)) console.error(TAG + '      ' + l);
  process.exit(1);
}

function readHeader(patchPath) {
  const text = fs.readFileSync(patchPath, 'utf8');
  const repo = text.match(/^#\s*适用仓库:\s*(.+)$/m);
  const base = text.match(/^#\s*基准\s*commit:\s*([0-9a-fA-F]{7,40})/m);
  const purpose = text.match(/^#\s*用途:\s*(.+)$/m);
  return {
    repo: repo ? repo[1].trim() : null,
    base: base ? base[1].trim().toLowerCase() : null,
    purpose: purpose ? purpose[1].trim() : '',
  };
}

function conflictFiles(errText) {
  const hits = new Set();
  for (const line of errText.split('\n')) {
    const m = line.match(/error: patch failed: (\S+):/);
    if (m) hits.add(m[1]);
    const m2 = line.match(/error: (\S+): patch does not apply/);
    if (m2) hits.add(m2[1]);
  }
  return [...hits];
}

function main() {
  if (!fs.existsSync(patchDir)) fail(['找不到补丁目录 ' + patchDir]);

  const patches = fs
    .readdirSync(patchDir)
    .filter((n) => n.endsWith('.patch'))
    .sort();

  if (!patches.length) fail(['tools/vendor-patches 下没有任何 .patch 文件']);

  const summary = [];

  for (const name of patches) {
    const patchPath = path.join(patchDir, name);
    const head = readHeader(patchPath);
    if (!head.repo || !head.base) {
      fail([
        name + ' 的文件头不合格：缺「# 适用仓库:」或「# 基准 commit:」',
        '格式见 tools/vendor-patches/README.md',
      ]);
    }
    const vendorDir = path.join(repoRoot, head.repo);
    if (!fs.existsSync(vendorDir)) {
      fail([name + ' 的适用仓库不存在：' + head.repo + '（先 git submodule update --init）']);
    }
    if (!fs.existsSync(path.join(vendorDir, 'src'))) {
      fail([name + ' 的适用仓库不完整：' + head.repo + ' 下没有 src/（先 git submodule update --init）']);
    }

    // 1) HEAD 必须在基准 commit 上
    const rev = runGit(['rev-parse', 'HEAD'], vendorDir);
    if (!rev.ok) fail([name + '：读不到 ' + head.repo + ' 的 HEAD', rev.err.trim()]);
    const headSha = rev.out.trim().toLowerCase();
    if (!headSha.startsWith(head.base)) {
      fail([
        name + '：子模块不在基准 commit 上（当前 ' + headSha.slice(0, 7) + '，基准 ' + head.base.slice(0, 7) + '）',
        '先 git -C ' + head.repo + ' checkout ' + head.base,
        '不要在别的提交上硬打补丁 —— 结果和基准状态不一致，问题会藏起来。',
      ]);
    }

    // 2) 已打过？反向检查通过 = 工作区就是"打过之后"的样子
    const reverse = runGit(['apply', '--check', '--reverse', patchPath], vendorDir);
    if (reverse.ok) {
      summary.push({ name, state: 'already applied' });
      if (!checkOnly) console.log(TAG + ' SKIP ' + name + ' (already applied)');
      continue;
    }

    // 3) 能正向打吗？不能就报冲突文件，绝不静默继续
    const forward = runGit(['apply', '--check', patchPath], vendorDir);
    if (!forward.ok) {
      const files = conflictFiles(forward.err);
      fail([
        name + ' 打不上：不是「已应用」也不是「干净基准」—— 子模块工作区被改过或版本不对',
        files.length ? '冲突文件：' + files.join('、') : '（git 没报出具体文件）',
        ...forward.err.split('\n').filter(Boolean).slice(0, 8).map((l) => '  ' + l),
        '手工处理办法：git -C ' + head.repo + ' checkout -- . 回到干净基准后重跑本脚本。',
      ]);
    }

    if (checkOnly) {
      fail([
        name + ' 还没打上（--check 模式不会动手）',
        '先在项目根目录跑：node tools/apply-vendor-patches.js',
      ]);
    }

    // 4) 真打
    const applied = runGit(['apply', patchPath], vendorDir);
    if (!applied.ok) {
      fail([name + ' 应用失败', ...applied.err.split('\n').filter(Boolean).slice(0, 8).map((l) => '  ' + l)]);
    }
    summary.push({ name, state: 'applied' });
    console.log(TAG + ' APPLY ' + name + ' -> ' + head.repo + '（' + head.purpose + '）');
  }

  if (checkOnly) {
    console.log(TAG + ' OK 全部补丁已应用（' + summary.map((s) => s.name).join('、') + '）');
  } else {
    const applied = summary.filter((s) => s.state === 'applied').length;
    console.log(
      TAG + ' OK ' + summary.length + ' 张补丁就绪（本次新打 ' + applied + '，已应用 ' + (summary.length - applied) + '）'
    );
  }
  process.exit(0);
}

main();
