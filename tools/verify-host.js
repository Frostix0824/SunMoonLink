'use strict';
/**
 * 出包前的 host 闸门（硬拦截，不是警告）。两件事，一个入口：
 *
 * A) host 二进制对得上清单（0.3-34）
 * B) config-template 与版本库一致（0.3-35）
 *
 * ═══ A. host 二进制 ═══
 * 背景：host/sunshine.exe 是 311MB 预编译二进制，靠手工拷进 host/，而 host/ 整个目录被
 * .gitignore 的 /host/ 排除 —— 这个进包的二进制不受版本控制，谁在哪台机出包用的就是那台机
 * 当下那份。踩过一次：实装 / 仓库 / 出包三处一度分属 0.2.0 与 0.2-27（差别是有没有
 * /sml/peercheck），行为完全不同。
 *   1. 从 tools/host-manifest.json 取 active 指向的那条记录；
 *   2. 比对 host/sunshine.exe 的字节大小与 SHA256；
 *   3. 不一致 → 打印期望值与实际值，exit 1；
 *   4. 实际内容对不上清单里任何一条 → 报「未登记的 host 二进制」，同样 exit 1。
 *
 * ═══ B. config-template ═══
 * 背景：0.3-09 弹终端那次，根因是有人手工往 host/config-template/apps.json 里加了一条
 * detached 探针、没提交，被当成默认模板打进了安装包。host/ 被整体排除，模板改完没人知道。
 *   1. 模板必须已被 git 跟踪（未跟踪 / 缺失 → 中止）；
 *   2. 模板目录有未提交改动（M / ?? → 中止）；
 *   3. 打出来的包里那份模板，与仓库逐字节一致（--check-packaged 模式，在生成安装包之前跑）。
 *
 * 用法：
 *   node tools/verify-host.js                     出包前跑（脏工作区 / 清单不符就拦）
 *   node tools/verify-host.js --check-packaged    比对 dist/win-unpacked/config-template
 *   node tools/verify-host.js --quiet-on-ok       只在失败时说话
 * 退出码：0 = 通过；1 = 拦截（electron-builder 不会继续）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const manifestPath = path.join(__dirname, 'host-manifest.json');
const TAG = '[host-check]';
const TPL_TAG = '[template-check]';
const TEMPLATE_REL = 'host/config-template';
const TEMPLATE_MUST = ['apps.json', 'sunshine.conf'];
const PACKAGED_TEMPLATE = path.join(repoRoot, 'dist', 'win-unpacked', 'config-template');

function fail(lines) {
  console.error(TAG + ' FAIL ' + lines[0]);
  for (const l of lines.slice(1)) console.error(TAG + '      ' + l);
  console.error(TAG + ' 已中止出包：host 二进制没通过校验，安装包没有开始生成。');
  process.exit(1);
}

function failTemplate(lines) {
  console.error(TPL_TAG + ' FAIL ' + lines[0]);
  for (const l of lines.slice(1)) console.error(TPL_TAG + '      ' + l);
  console.error(TPL_TAG + ' 已中止出包：模板没通过校验，安装包没有开始生成。');
  process.exit(1);
}

function gitCandidates() {
  const list = [];
  if (process.env.GIT) list.push(process.env.GIT);
  list.push('git');
  list.push('C:\\Program Files\\Git\\cmd\\git.exe');
  list.push('C:\\Program Files (x86)\\Git\\cmd\\git.exe');
  list.push('C:\\Program Files\\Git\\bin\\git.exe');
  return list;
}

function git(args) {
  let lastErr = null;
  for (const exe of gitCandidates()) {
    try {
      return execFileSync(exe, args, {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      lastErr = e;
      if (e.code === 'ENOENT') continue; // 这个候选不存在，换下一个
      return null; // 命令本身跑失败（不是 git）
    }
  }
  if (!lastErr) return null;
  failTemplate([
    '找不到 git 可执行文件，无法确认模板是否已纳入版本库',
    '试过：' + gitCandidates().join(' / '),
    '装好 git（或在出包环境里设 GIT=C:\\Program Files\\Git\\cmd\\git.exe）后再出包。',
  ]);
}

function sha256(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex').toUpperCase();
}

function fmt(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const quiet = process.argv.includes('--quiet-on-ok');

/* ═══════════ B. config-template 与版本库一致 ═══════════ */

function checkTemplate() {
  const tplDir = path.join(repoRoot, TEMPLATE_REL);
  if (!fs.existsSync(tplDir)) {
    failTemplate([
      'config-template 未纳入版本库：目录不存在',
      '期望路径 ' + TEMPLATE_REL + '（安装器首次创建 config 就靠它）',
    ]);
  }

  // 1) 必须被 git 跟踪
  const trackedRaw = git(['ls-files', '--', TEMPLATE_REL]);
  if (trackedRaw === null) {
    failTemplate(['git ls-files 执行失败，无法确认 ' + TEMPLATE_REL + ' 是否已纳入版本库']);
  }
  const tracked = trackedRaw.split('\n').map((s) => s.trim()).filter(Boolean);
  if (tracked.length === 0) {
    failTemplate([
      'config-template 未纳入版本库',
      TEMPLATE_REL + ' 下没有任何被跟踪的文件 —— 模板改了没人知道、出包会直接带走。',
      '先 git add ' + TEMPLATE_REL + '（.gitignore 里要放行这一层），提交后再出包。',
    ]);
  }
  const missing = TEMPLATE_MUST.filter(
    (f) => !tracked.some((t) => t.replace(/\\/g, '/').endsWith('/' + f))
  );
  if (missing.length) {
    failTemplate([
      'config-template 未纳入版本库：缺必需文件 ' + missing.join('、'),
      '当前被跟踪：' + tracked.join('、'),
    ]);
  }

  // 2) 不许有未提交改动（M / ?? / A 都算）
  const statusRaw = git(['status', '--porcelain', '--', TEMPLATE_REL]);
  const dirty = (statusRaw || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (dirty.length) {
    failTemplate([
      '模板有未提交改动，出包会带出与版本库不一致的模板',
      ...dirty.map((d) => '  ' + d),
      '先把这些改动提交（或撤掉），再出包。模板不进版本库 = 出包内容不可追溯。',
    ]);
  }

  // 3) 目录里每个文件都必须是被跟踪的那份（计划外的文件不许混进模板）
  const onDisk = fs
    .readdirSync(tplDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);
  const trackedNames = tracked.map((t) => t.replace(/\\/g, '/').split('/').pop());
  const strays = onDisk.filter((n) => !trackedNames.includes(n) && !/\.bak/i.test(n));
  if (strays.length && !process.argv.includes('--check-packaged')) {
    failTemplate([
      'config-template 里有未纳入版本库的文件：' + strays.join('、'),
      '这些文件会跟着出包一起发出去，但版本库里没有它们 —— 先决定提交还是移走。',
    ]);
  }

  if (!quiet) {
    console.log(
      TPL_TAG + ' OK config-template 已纳入版本库且无未提交改动（跟踪 ' + tracked.length +
      ' 个文件：' + trackedNames.join('、') + '）'
    );
  }
  return tracked.map((t) => t.replace(/\\/g, '/'));
}

/* ═══════════ 打出来的包里那份模板必须逐字节一致 ═══════════ */

function checkPackaged(tracked) {
  if (!fs.existsSync(PACKAGED_TEMPLATE)) {
    failTemplate([
      '找不到打包产物里的模板目录：dist/win-unpacked/config-template',
      '--check-packaged 要在 electron-builder --dir 之后跑。',
    ]);
  }
  const pkgFiles = fs
    .readdirSync(PACKAGED_TEMPLATE, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);
  const expected = tracked.map((t) => t.split('/').pop());
  const extra = pkgFiles.filter((n) => !expected.includes(n));
  const lines = [];

  for (const t of tracked) {
    const rel = t.replace(/\\/g, '/');
    const name = rel.split('/').pop();
    const srcPath = path.join(repoRoot, rel);
    const pkgPath = path.join(PACKAGED_TEMPLATE, name);
    if (!fs.existsSync(pkgPath)) {
      lines.push('包里缺文件：config-template/' + name);
      continue;
    }
    const sSize = fs.statSync(srcPath).size;
    const pSize = fs.statSync(pkgPath).size;
    const sSha = sha256(srcPath);
    const pSha = sha256(pkgPath);
    if (sSize !== pSize || sSha !== pSha) {
      lines.push(
        '包里那份 ' + name + ' 和仓库不一致：仓库 ' + fmt(sSize) + ' B / ' + sSha +
        '，包里 ' + fmt(pSize) + ' B / ' + pSha
      );
    }
  }
  if (extra.length) lines.push('包里多出没登记的模板文件：' + extra.join('、'));
  if (lines.length) {
    failTemplate(['打出来的包里那份模板与仓库 ' + TEMPLATE_REL + ' 不是逐字节一致', ...lines]);
  }
  const summary = tracked
    .map((t) => {
      const rel = t.replace(/\\/g, '/');
      const name = rel.split('/').pop();
      return name + '=' + sha256(path.join(repoRoot, rel));
    })
    .join(' ');
  console.log(TPL_TAG + ' OK 包里模板与仓库逐字节一致 ' + summary);
}

/* ═══════════ A. host 二进制 ═══════════ */

function checkBinary() {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    fail(['读不出清单 ' + manifestPath + '：' + e.message]);
  }

  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const relPath = manifest.binaryRelPath || 'host/sunshine.exe';
  const binPath = path.join(repoRoot, relPath);

  if (!fs.existsSync(binPath)) {
    fail([
      '找不到 host 二进制：' + relPath,
      '出包必须有 ' + relPath + '（二进制不入库，需要手工从基线构建里拷进来）',
    ]);
  }

  // 1) 取 active 那条
  const activeId = manifest.active;
  const active = entries.find((e) => e.id === activeId);
  if (!active) {
    const ids = entries.map((e) => e.id).join(', ') || '(空)';
    fail([
      '未登记的 host 二进制：清单里没有 active 指向的条目',
      '清单 active = ' + JSON.stringify(activeId) + '，现有条目：' + ids,
      '清单文件：tools/host-manifest.json',
    ]);
  }

  const actualBytes = fs.statSync(binPath).size;
  const actualSha = sha256(binPath);

  // 2) 大小
  if (actualBytes !== active.bytes) {
    fail([
      'host 二进制大小不符：' + relPath,
      '期望 ' + fmt(active.bytes) + ' 字节，实际 ' + fmt(actualBytes) + ' 字节（差 ' + fmt(actualBytes - active.bytes) + '）',
      '期望条目 ' + active.id + '（' + active.applicableVersion + '）',
    ]);
  }

  // 3) SHA256
  if (actualSha !== String(active.sha256).toUpperCase()) {
    const other = entries.find((e) => String(e.sha256).toUpperCase() === actualSha && e.id !== active.id);
    const lines = [
      'host 二进制哈希不符：' + relPath,
      '期望 ' + String(active.sha256).toUpperCase() + '（' + active.id + ' / ' + active.applicableVersion + '）',
      '实际 ' + actualSha,
    ];
    if (other) {
      lines.push('注意：实际内容等于清单里的 ' + other.id + '（' + other.applicableVersion + '），不是当前该用的 ' + active.id);
      lines.push('如果本次确实要换成 ' + other.id + '，改 tools/host-manifest.json 的 active 字段，别偷偷替换二进制。');
    } else {
      lines.push('实际内容对不上清单里任何一条 —— 未登记的 host 二进制，先登记再出包。');
    }
    fail(lines);
  }

  // 4) 通过
  if (!quiet) {
    console.log(
      TAG + ' OK host 校验通过 size=' + fmt(actualBytes) + ' bytes sha256=' + actualSha +
      ' entry=' + active.id + '（' + active.applicableVersion + '，peercheck=' + (active.customInterfaces && active.customInterfaces.peercheck ? '有' : '无') + '）'
    );
  }
}

const trackedTemplate = checkTemplate();
/* ═══════════ C. vendor 补丁处于"基准 + 已应用"状态（0.3-06） ═══════════ */
// 背景：moonlight-common-c 的音频改动从"子模块本地提交 44ecd5e"改成了 patch 承载。
// 子模块一旦不在上游基准 f007641 上，或者补丁没打，编出来的 smcore 就缺音频握手 /
// 少了 --no-audio 的关闭分支，而且这种事不会编译失败 —— 只有真连上才发现没声音。
// 所以出包前硬拦：
//   1. 子模块 HEAD 必须等于 patch 文件头写的基准 commit；
//   2. patch 必须已应用（git apply --check --reverse 通过）。
//   任一不满足 → exit 1，提示先跑 tools/apply-vendor-patches.js。
const VENDOR_TAG = '[vendor-check]';
const PATCH_DIR_REL = 'tools/vendor-patches';

function failVendor(lines) {
  console.error(VENDOR_TAG + ' FAIL ' + lines[0]);
  for (const l of lines.slice(1)) console.error(VENDOR_TAG + '      ' + l);
  console.error(VENDOR_TAG + ' 已中止出包：vendor 未在基准状态，先跑 node tools/apply-vendor-patches.js');
  process.exit(1);
}

function runGitRaw(args, cwd) {
  for (const exe of gitCandidates()) {
    try {
      return {
        ok: true,
        out: execFileSync(exe, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '',
      };
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      return { ok: false, out: ((e.stderr || '') + (e.stdout || '')).toString() };
    }
  }
  return { ok: false, out: '找不到 git 可执行文件（试过：' + gitCandidates().join(' / ') + '）' };
}

function checkVendorPatches() {
  const patchDir = path.join(repoRoot, PATCH_DIR_REL);
  if (!fs.existsSync(patchDir)) failVendor(['找不到补丁目录 ' + PATCH_DIR_REL]);
  const patches = fs.readdirSync(patchDir).filter((n) => n.endsWith('.patch')).sort();
  if (!patches.length) failVendor([PATCH_DIR_REL + ' 下没有任何 .patch 文件']);

  for (const name of patches) {
    const patchPath = path.join(patchDir, name);
    const text = fs.readFileSync(patchPath, 'utf8');
    const repoM = text.match(/^#\s*适用仓库:\s*(.+)$/m);
    const baseM = text.match(/^#\s*基准\s*commit:\s*([0-9a-fA-F]{7,40})/m);
    if (!repoM || !baseM) {
      failVendor([name + ' 的文件头缺「# 适用仓库:」或「# 基准 commit:」']);
    }
    const vendorDir = path.join(repoRoot, repoM[1].trim());
    const base = baseM[1].trim().toLowerCase();
    if (!fs.existsSync(path.join(vendorDir, 'src'))) {
      failVendor([
        name + ' 的适用仓库不完整：' + repoM[1].trim(),
        '先 git submodule update --init --recursive',
      ]);
    }

    const rev = runGitRaw(['rev-parse', 'HEAD'], vendorDir);
    if (!rev.ok) failVendor([name + '：读不到子模块 HEAD', rev.out.trim()]);
    const headSha = rev.out.trim().toLowerCase();
    if (!headSha.startsWith(base)) {
      failVendor([
        name + '：子模块不在基准 commit 上（当前 ' + headSha.slice(0, 7) + '，基准 ' + base.slice(0, 7) + '）',
        'submodule = ' + repoM[1].trim(),
        '回到基准：git -C ' + repoM[1].trim() + ' checkout ' + base,
        '再跑：node tools/apply-vendor-patches.js',
      ]);
    }

    const reverse = runGitRaw(['apply', '--check', '--reverse', patchPath], vendorDir);
    if (!reverse.ok) {
      const files = [];
      for (const line of reverse.out.split('\n')) {
        const m = line.match(/error: patch failed: (\S+):/);
        if (m && !files.includes(m[1])) files.push(m[1]);
        const m2 = line.match(/error: (\S+): patch does not apply/);
        if (m2 && !files.includes(m2[1])) files.push(m2[1]);
      }
      failVendor([
        name + ' 没有应用到这个子模块上（反向检查不通过）',
        files.length ? '受影响的文件：' + files.join('、') : '（git 没报出具体文件）',
        '跑一次：node tools/apply-vendor-patches.js',
      ]);
    }
  }

  if (!quiet) {
    console.log(VENDOR_TAG + ' OK ' + patches.length + ' 张 vendor 补丁已应用，子模块在上游基准上');
  }
}

checkVendorPatches();
// 0.3-11 C1：v0.3 不做 web UI —— 出包自检断言「装完/打完之后包里不存在 web 目录」。
// 这里在出包链路里也拦一道，避免有人把前端页面又塞回 assets。发现就中止，不靠人眼。
const WEB_TAG = '[web-check]';
function failWebCheck(where, hit) {
  console.error(WEB_TAG + ' FATAL 0.3-11 C1: found a web UI directory in ' + where + ': ' + hit);
  console.error(WEB_TAG + '        v0.3 ships an API-only management surface; remove the web assets before packaging.');
  process.exit(1);
}

function assertNoWebUi() {
  const targets = process.argv.includes('--check-packaged')
    ? [path.join(repoRoot, 'dist', 'win-unpacked')]
    : [path.join(repoRoot, 'host')];
  for (const root of targets) {
    if (!fs.existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      let names = [];
      try {
        names = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of names) {
        const full = path.join(dir, ent.name);
        const rel = path.relative(repoRoot, full).replace(/\\/g, '/');
        if (ent.isDirectory()) {
          if (ent.name.toLowerCase() === 'web') failWebCheck(rel, rel);
          stack.push(full);
        } else if (ent.isFile() && /^index\.html?$/i.test(ent.name)) {
          failWebCheck(rel, rel);
        }
      }
    }
  }
  if (!quiet) console.log(WEB_TAG + ' OK 0.3-11 C1: no web UI directory in the package payload');
}

assertNoWebUi();

/* ═══════════ D. 0.7-B 随包 ZakoVDD 载荷 / MIT 许可 / 无 MTT 与 VddAssistant ═══════════ */
const VDD_TAG = '[vdd-check]';
const VDD_MANIFEST_REL = 'tools/vdd-manifest.json';
const VDD_SRC_DIR = path.join(repoRoot, 'installer', 'vdd');
const VDD_PKG_DIR = path.join(repoRoot, 'dist', 'win-unpacked', 'resources', 'vdd');

function failVdd(lines) {
  console.error(VDD_TAG + ' FAIL ' + lines[0]);
  for (const l of lines.slice(1)) console.error(VDD_TAG + '      ' + l);
  console.error(VDD_TAG + ' 已中止出包：随包 VDD 载荷/许可校验没通过，安装包没有开始生成。');
  process.exit(1);
}

function loadVddManifest() {
  let m;
  try {
    m = JSON.parse(fs.readFileSync(path.join(repoRoot, VDD_MANIFEST_REL), 'utf8'));
  } catch (e) {
    failVdd(['读不出清单 ' + VDD_MANIFEST_REL + '：' + e.message]);
  }
  const lines = [];
  if (Number(m.schema) !== 2) lines.push('清单 schema=' + m.schema + '（期望 2）');
  if (!/^MIT$/i.test(String((m.license || {}).id || ''))) lines.push('清单 license.id 不是 MIT');
  if (!/Copyright \(c\) 2024 Virtual Display/.test(String((m.license || {}).copyright || ''))) lines.push('清单 license.copyright 缺 Copyright (c) 2024 Virtual Display');
  for (const key of ['win11', 'win10']) {
    const p = (m.payloads || {})[key];
    if (!p) { lines.push('清单缺 payloads.' + key); continue; }
    if (String(p.provider) !== 'ZakoTech') lines.push(key + ' provider 不是 ZakoTech');
    const names = (p.files || []).map((f) => String(f.relPath).replace(/\\/g, '/').split('/').pop());
    for (const req of ['ZakoVDD.inf', 'ZakoVDD.dll', 'zakovdd.cat', 'ZakoVDD.cer']) {
      if (!names.includes(req)) lines.push(key + ' 缺必需文件 ' + req);
    }
  }
  if (lines.length) failVdd(['' + VDD_MANIFEST_REL + ' 校验失败', ...lines]);
  return m;
}

function readTextAuto(p) {
  const buf = fs.readFileSync(p);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.slice(2)).swap16().toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

function verifyVddTree(rootDir, manifest, where) {
  const lines = [];
  const checkFile = (rel, bytes, sha, label) => {
    const p = path.join(rootDir, rel);
    if (!fs.existsSync(p)) { lines.push(label + ' 缺失：' + rel); return; }
    const st = fs.statSync(p);
    const got = sha256(p);
    if (st.size !== bytes || got !== String(sha).toUpperCase()) {
      lines.push(label + ' 不一致：' + rel + ' 期望 ' + bytes + ' B/' + sha + '，实际 ' + st.size + ' B/' + got);
    }
  };
  const lic = manifest.license || {};
  checkFile(lic.relPath, lic.bytes, lic.sha256, 'LICENSE');
  const licPath = path.join(rootDir, String(lic.relPath || ''));
  if (fs.existsSync(licPath)) {
    const txt = fs.readFileSync(licPath, 'utf8');
    if (!/MIT License/.test(txt) || !/Copyright \(c\) 2024 Virtual Display/.test(txt)) {
      lines.push('LICENSE 文本缺 MIT License 或 Copyright (c) 2024 Virtual Display');
    }
  }
  for (const t of manifest.tools || []) checkFile(t.relPath, t.bytes, t.sha256, 'tool');
  for (const key of ['win11', 'win10']) {
    const p = manifest.payloads[key];
    for (const f of p.files) checkFile(f.relPath, f.bytes, f.sha256, key);
    const infPath = path.join(rootDir, p.dir, 'ZakoVDD.inf');
    if (fs.existsSync(infPath)) {
      const m = readTextAuto(infPath).match(/^\s*DriverVer\s*=\s*[^,\r\n]*,\s*([^\r\n]+)/im);
      const ver = m ? m[1].trim() : '';
      if (ver !== String(p.driverVersion)) lines.push(key + ' INF DriverVer=' + ver + ' != manifest ' + p.driverVersion);
    }
  }
  // 目录里不允许出现任何 MTT / VddAssistant 残留（白名单之外的文件也算）
  const allowed = new Set();
  for (const f of [...(manifest.tools || []), ...manifest.payloads.win11.files, ...manifest.payloads.win10.files]) {
    allowed.add(String(f.relPath).replace(/\\/g, '/').toLowerCase());
  }
  allowed.add(String(lic.relPath).toLowerCase());
  if (where === 'packaged') allowed.add('manifest.json');
  else allowed.add('manifest.json');
  allowed.add('tools/nefcon-license.txt');
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (/^MttVDD/i.test(ent.name) || /VddAssistant/i.test(ent.name)) lines.push('发现禁止的旧组件文件：' + rel);
      else if (!allowed.has(rel.toLowerCase())) lines.push('发现清单外文件：' + rel);
    }
  };
  walk(rootDir);
  if (lines.length) failVdd([where + ' 随包 VDD 目录校验失败：' + rootDir, ...lines]);
  const total = (manifest.payloads.win11.files.length + manifest.payloads.win10.files.length + (manifest.tools || []).length + 1);
  if (!quiet) console.log(VDD_TAG + ' OK ' + where + ' 随包 ZakoVDD 校验通过：win11=' + manifest.payloads.win11.driverVersion + '(' + manifest.payloads.win11.files.length + ' files) win10=' + manifest.payloads.win10.driverVersion + '(' + manifest.payloads.win10.files.length + ' files) + MIT LICENSE；共 ' + total + ' 项 bytes+sha256 一致，无 MttVDD/VddAssistant');
}

function findForbiddenLegacyInPackaged() {
  const rootDir = path.join(repoRoot, 'dist', 'win-unpacked');
  if (!fs.existsSync(rootDir)) failVdd(['找不到打包产物目录：dist/win-unpacked（--check-packaged 要在 electron-builder --dir 之后跑）']);
  const hits = [];
  const walk = (dir) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (ent.name.toLowerCase() === 'vdd-assistant') hits.push(rel + '/');
        walk(full);
      } else if (/^MttVDD/i.test(ent.name) || /^VddAssistant\.exe$/i.test(ent.name)) {
        hits.push(rel);
      }
    }
  };
  walk(rootDir);
  if (hits.length) failVdd(['打包产物里出现旧组件（0.7-B 起包内只允许 ZakoVDD，不得含 MTT / VddAssistant）', ...hits]);
}

function checkVddSource() {
  const m = loadVddManifest();
  verifyVddTree(VDD_SRC_DIR, m, 'source');
  // package.json 不得再引用 VddAssistant 载荷
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const extra = ((pkg.build && pkg.build.extraFiles) || []).map((e) => String(e.from || '') + ' -> ' + String(e.to || '')).join('\n');
  if (/vdd-assistant|VddAssistant/i.test(extra)) failVdd(['package.json build.extraFiles 仍引用 VddAssistant 载荷']);
  if (process.argv.includes('--check-packaged')) return m;
  return m;
}

function checkVddPackaged(m) {
  // 1) 打包产物根目录/任意目录不得有 MttVDD 或 VddAssistant
  findForbiddenLegacyInPackaged();
  // 2) resources/vdd 树按清单逐文件校验
  if (!fs.existsSync(VDD_PKG_DIR)) failVdd(['打包产物缺 resources/vdd 目录：' + VDD_PKG_DIR]);
  const srcManifest = path.join(repoRoot, VDD_MANIFEST_REL);
  const pkgManifest = path.join(VDD_PKG_DIR, 'manifest.json');
  if (!fs.existsSync(pkgManifest)) failVdd(['打包产物缺 resources/vdd/manifest.json']);
  if (sha256(srcManifest) !== sha256(pkgManifest)) failVdd(['包里 resources/vdd/manifest.json 与仓库 tools/vdd-manifest.json 不一致']);
  verifyVddTree(VDD_PKG_DIR, m, 'packaged');
  // 3) 包内 sunshine.exe 也必须等于 host-manifest active（release-0.4-50）
  const hm = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const active = (hm.entries || []).find((e) => e.id === hm.active);
  if (!active) failVdd(['host-manifest active 条目不存在：' + hm.active]);
  const pkgBin = path.join(repoRoot, 'dist', 'win-unpacked', 'sunshine.exe');
  if (!fs.existsSync(pkgBin)) failVdd(['打包产物缺 sunshine.exe（dist/win-unpacked/sunshine.exe）']);
  const pSize = fs.statSync(pkgBin).size;
  const pSha = sha256(pkgBin);
  if (pSize !== active.bytes || pSha !== String(active.sha256).toUpperCase()) {
    failVdd(['包装进包里的 sunshine.exe 与 host-manifest active=' + active.id + ' 不符', '期望 ' + active.bytes + ' / ' + active.sha256, '实际 ' + pSize + ' / ' + pSha]);
  }
  if (!quiet) console.log(TAG + ' OK packaged host 二进制与清单 active=' + active.id + '（' + active.applicableVersion + '）一致 size=' + fmt(pSize) + ' sha256=' + pSha);
}

const vddManifest = checkVddSource();
if (process.argv.includes('--check-packaged')) {
  checkVddPackaged(vddManifest);
  checkPackaged(trackedTemplate);
} else {
  checkBinary();
}
process.exit(0);