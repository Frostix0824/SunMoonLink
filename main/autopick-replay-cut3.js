'use strict';

/**
 * 0.3-04 第三刀 T3：用真机历史回放「修前 / 修后」的选档结果（不用真打流）。
 *
 * 跑法：node main/autopick-replay-cut3.js
 *       （修前源码默认用 main/index.js.bak-20261213-2025，可用 SML_OLD_BAK 覆盖）
 *
 * 修前 = 改这张卡之前的线上版本；修后 = 当前 main/index.js。
 * 两份源码都按原文切函数（不是复刻），mount 里那段「手动档不介入」也是切出来跑的，
 * 所以每组贴的 AUTOPICK 行就是线上真正会打的那一行。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const R = (p) => path.join(__dirname, p);
const OLD_FILE = process.env.SML_OLD_BAK || 'index.js.bak-20261213-2025';
const NEW_SRC = fs.readFileSync(R('index.js'), 'utf8');
const OLD_SRC = fs.readFileSync(R(OLD_FILE), 'utf8');

function slice(text, startMarker, endMarker) {
  const i = text.indexOf(startMarker);
  const j = text.indexOf(endMarker, i + startMarker.length);
  if (i < 0 || j < 0) throw new Error(`切不出 ${startMarker} .. ${endMarker}`);
  return text.slice(i, j);
}

function build(text) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-cut3-'));
  const bwSrc = slice(text, 'const BW_TIERS = [', 'function stopStatusWatch(');
  const mountSrc = slice(text, 'const totalKbps = Number(opts.bitrateTotal || 0);', '/* 0.2-23：本机记录过');
  const logs = [];
  const api = new Function('fs', 'path', 'app', 'appLog', 'writeRenderLog', bwSrc +
    '\nreturn { pickAutoBitrate, recordBwHistory, loadBwHistory, saveBwHistory, bwKeyOf };'
  )(fs, path, { getPath: () => userDataDir }, () => {}, (s) => logs.push(s));
  const runMount = new Function('opts', 'vw', 'vh', 'fps', 'host', 'key', 'args', 'bwKeyOf', 'pickAutoBitrate', 'loadBwHistory', 'writeRenderLog',
    `${mountSrc}\nreturn { bitrate, share };`);

  return {
    api,
    logs,
    userDataDir,
    histPath: path.join(userDataDir, 'bw-autopick-history.json'),
    /** 起播：自动档 → 选一次；手动档 → skipped=manual、原值透传 */
    mount(opts) {
      logs.length = 0;
      const args = [];
      const out = runMount(opts, 1280, 720, 60, '10.126.126.22', 'k', args,
        api.bwKeyOf, api.pickAutoBitrate, api.loadBwHistory, (s) => logs.push(s));
      return { bitrate: out.bitrate, args: args.join(' '), line: logs.find((s) => s.startsWith('AUTOPICK')) || '' };
    },
    write(sess) { api.recordBwHistory(sess); },
    read() { return (api.loadBwHistory().entries[KEY] || []); },
    clear() { fs.rmSync(this.histPath, { force: true }); }
  };
}

const KEY = '10.126.126.22|1280x720@60';
const t0 = 1000000;
/* 满窗：au=fr=600、mx=0、lost=0（0.3-17 真机那 6 行同口径），只补 at 落位到 10s 一窗 */
const fullWin = (asked, at) => ({ asked, recv: 998, req: 14988, au: 600, fr: 600, mx: 0, lost: 0, at });

const CASES = [
  {
    id: 'a0',
    name: 'a0) 真机第 2 场（0.3-21 S1.1 原始记录 asked=10000 damage=0.002 lost=3，关标签停在窗口中途）',
    /* 这条不是拼的：数值逐字来自 docs/0.3-21-evidence/s11-idem-runs.txt 的 history-saved 行。
       真机会话的逐窗 VSTAT 只留了聚合值，所以直接把这条聚合记录塞进历史里回放。 */
    seed: [{ asked: 10000, recv: 5356, req: 6988, ratio: 0.766, damage: 0.002, lost: 3, mx: 0, ts: 1797161534000 }],
    sess: null,
    asked: null
  },
  {
    id: 'r',
    name: 'r) 真机现存历史文件原样回放（%APPDATA%\\SunMoonLink\\bw-autopick-history.json 全部 3 条）',
    realFile: true,
    sess: null,
    asked: null
  },
  {
    id: 'a',
    name: 'a) 正常关标签：2 个满窗 + 1 个 4.2s 半窗（au=300 fr=297 lost=3），上一场 asked=10000',
    sess: (asked) => ({
      readySeen: true, bwKey: KEY, opts: { bitrate: asked }, vstatStartAt: t0,
      vstats: [
        fullWin(asked, t0 + 10000),
        fullWin(asked, t0 + 20000),
        { asked, recv: 2500, req: 14988, au: 300, fr: 297, mx: 0, lost: 3, at: t0 + 24200 }
      ]
    }),
    asked: 10000
  },
  {
    id: 'b',
    name: 'b) 真丢包 16.7%：au=500 lost=100（(500+100−500)/600=0.167），上一场 asked=20000',
    sess: (asked) => ({
      readySeen: true, bwKey: KEY, opts: { bitrate: asked }, vstatStartAt: t0,
      vstats: [{ asked, recv: 2200, req: 14988, au: 500, fr: 500, mx: 0, lost: 100, at: t0 + 10000 }]
    }),
    asked: 20000
  },
  {
    id: 'c',
    name: 'c) 满帧流：6 个满窗 lost=0，上一场 asked=20000',
    sess: (asked) => ({
      readySeen: true, bwKey: KEY, opts: { bitrate: asked }, vstatStartAt: t0,
      vstats: [0, 1, 2, 3, 4, 5].map((i) => fullWin(asked, t0 + 10000 * (i + 1)))
    }),
    asked: 20000
  },
  { id: 'd', name: 'd) 无历史：直接起播（自动档）', sess: null, asked: null },
  { id: 'e', name: 'e) 手动档：用户选 40000', sess: null, asked: 40000, manual: true }
];

const out = [];
const outl = (s) => { out.push(s); console.log(s); };

outl('===== 0.3-04 第三刀 T3：真机历史回放（修前 vs 修后）=====');
outl(`修前源码: ${OLD_FILE}`);
outl('修后源码: index.js');
outl('');

const IMPL = { '修前': build(OLD_SRC), '修后': build(NEW_SRC) };

for (const c of CASES) {
  outl(`【${c.name}】`);
  const res = {};
  for (const tag of ['修前', '修后']) {
    const impl = IMPL[tag];
    impl.clear();
    if (c.realFile) {
      /* 直接搬真机现存历史文件（%APPDATA%\SunMoonLink\bw-autopick-history.json），
         只把 key 改成回放用的 1280x720@60，记录本体一个字段都不动。 */
      const real = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'SunMoonLink', 'bw-autopick-history.json'), 'utf8'));
      const realRows = real.entries[Object.keys(real.entries)[0]] || [];
      fs.writeFileSync(impl.histPath, JSON.stringify({ version: 1, entries: { [KEY]: realRows } }, null, 2), 'utf8');
    } else if (c.seed) {
      fs.writeFileSync(impl.histPath, JSON.stringify({ version: 1, entries: { [KEY]: c.seed } }, null, 2), 'utf8');
    } else if (c.sess) impl.write(c.sess(c.asked));
    const rows = impl.read();
    const m = c.manual
      ? impl.mount({ bitrate: c.asked, width: 1280, height: 720, fps: 60 })
      : impl.mount({ width: 1280, height: 720, fps: 60 });
    res[tag] = { rows, m, skip: impl.logs.filter((s) => s.includes('history-skip')) };
  }
  for (const tag of ['修前', '修后']) {
    const r = res[tag];
    outl(`  ${tag}·历史输入  ${r.rows.length
      ? JSON.stringify(r.rows.map((x) => ({ asked: x.asked, damage: x.damage, lost: x.lost, mx: x.mx })))
      : '（空）'}`);
    for (const s of r.skip) outl(`  ${tag}·跳窗日志  ${s}`);
    outl(`  ${tag}·AUTOPICK   ${r.m.line}`);
    outl(`  ${tag}·起播参数   ${r.m.args || '（不传 --bitrate）'}`);
  }
  outl('');
}

/* a2) 连打 4 场、每场都停在「关标签半窗 lost=3」：修前会不会一场一场往下掉 */
outl('【a2) 连打 4 场，每场都以「关标签半窗 lost=3」结束】');
const chainOut = {};
for (const tag of ['修前', '修后']) {
  const impl = IMPL[tag];
  impl.clear();
  const tiers = [];
  for (let i = 0; i < 4; i++) {
    impl.logs.length = 0;
    const m = impl.mount({ width: 1280, height: 720, fps: 60 });
    tiers.push(m.bitrate);
    outl(`  ${tag}·第 ${i + 1} 场  ${m.line}`);
    impl.write({
      readySeen: true, bwKey: KEY, opts: { bitrate: m.bitrate }, vstatStartAt: t0,
      vstats: [
        fullWin(m.bitrate, t0 + 10000),
        fullWin(m.bitrate, t0 + 20000),
        { asked: m.bitrate, recv: 2500, req: 14988, au: 300, fr: 297, mx: 0, lost: 3, at: t0 + 24200 }
      ]
    });
    outl(`  ${tag}·落盘历史  ${JSON.stringify(impl.read().map((x) => ({ asked: x.asked, damage: x.damage, lost: x.lost })))}`);
  }
  chainOut[tag] = tiers.join(' → ');
}
outl('');
outl(`  修前 4 场档位：${chainOut['修前']}`);
outl(`  修后 4 场档位：${chainOut['修后']}`);
outl('');

const dir = R('../docs/0.3-04-autopick-evidence');
fs.mkdirSync(dir, { recursive: true });
const dest = path.join(dir, 't3-replay.txt');
fs.writeFileSync(dest, out.join('\n') + '\n', 'utf8');
console.log(`\n（已写入 ${dest}）`);
