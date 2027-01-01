'use strict';

/**
 * SunMoonLink 本机配置读写模块。
 * 落盘位置：<userData>/config.json（Windows 为 %APPDATA%\SunMoonLink\config.json）
 * 约定：
 *   - 渲染层只负责把「整份设置快照」丢过来，字段校验与合并都在这里做；
 *   - 写入是防抖 + 临时文件改名，避免频繁点击时写坏文件；
 *   - 文件缺失或损坏时回落到默认值，损坏的那份留一份 .bak 便于排查。
 */

const fs = require('node:fs');
const path = require('node:path');

const CONFIG_FILE = 'config.json';
const SCHEMA_VERSION = 1;

/* 0.3-45 A2：配对密码只以 DPAPI（Windows safeStorage）密文落盘。
   明文 pairingPassword 只存在于进程内存视图（get() 时解密注入），绝不写 config.json。 */
const ENC_PREFIX = 'enc:v1:';
const DEFAULT_PAIRING_PASSWORD = '0000';
let _safeStorage = null;
function getSafeStorage() {
  if (_safeStorage === null) {
    try {
      const electron = require('electron');
      _safeStorage = electron && electron.safeStorage ? electron.safeStorage : false;
    } catch (_) {
      _safeStorage = false;
    }
  }
  return _safeStorage;
}
function encryptPairingSecret(plain) {
  const ss = getSafeStorage();
  if (!ss || !ss.isEncryptionAvailable()) return null;
  try {
    return ENC_PREFIX + ss.encryptString(plain).toString('base64');
  } catch (_) {
    return null;
  }
}
function decryptPairingSecret(stored) {
  if (typeof stored !== 'string' || !stored.startsWith(ENC_PREFIX)) return null;
  const ss = getSafeStorage();
  if (!ss || !ss.isEncryptionAvailable()) return null;
  try {
    const buf = Buffer.from(stored.slice(ENC_PREFIX.length), 'base64');
    const plain = ss.decryptString(buf);
    return typeof plain === 'string' ? plain : null;
  } catch (_) {
    return null;
  }
}

/** 默认值：渲染层拿不到或字段缺失时用它兜底 */
const DEFAULT_CONFIG = {
  version: SCHEMA_VERSION,
  /* 0.13-1：系统键捕获默认「总是」（CSK_ALWAYS）。没设置过时内存与落盘都是它。
     其余 opts 字段按需由界面保存时写入，不在默认骨架里预置。 */
  opts: { captureSysKeysMode: 'CSK_ALWAYS' },
  tg: {},
  rd: {},
  /* 0.2-19 步骤0：本版默认 H.264。AV1 只在界面标「实验功能」，不锁死，用户手选仍生效。
     旧配置里的 AV1/HEVC 在 load() 里一次性迁移到 H.264，codecMigrated 记「只迁一次」。
     0.3-06y：这个数组自 0.3-40 起**不再参与任何决策**（没有读者），只是历史值原样留着做兼容：
     0.3-40 把它迁成了 codecOrder，用户在设置页能选的是 codecMode + codecOrder。
     新的读取路径只有一条：config.codecMode（自动 / 单一）→ main/index.js 拼 --codec 或 --codec-order。 */
  codec: ['H.264'],
  codecMigrated: true,
  /* 0.3-04：解码器优先级（实际下发给 core 的 --decoder-priority）。
     硬解在前、软件在后是默认，不是"调优"，别为了看起来快把顺序改掉。
     codec 数组是编码家族的老开关，保留但不再当解码器优先级用。 */
  decPriority: ['d3d11va', 'software'],
  /* 0.3-06y：设置页「编码格式」的唯一权威字段。
     auto = 按 codecOrder 顺序挨个试（主机不支持就退下一个）；
     av1 / hevc / h264 = 只请求这一种，下发给 core 的是 --codec（不带 --codec-order），
     主机不支持就按错误终止会话，绝不静默换成别的编码。 */
  codecMode: 'auto',
  /* 0.3-40：设置页「优先请求的编码格式」的顺序。只是「先试谁」：core 按主机 /serverinfo 报的
     codecModes 挨个试，主机不支持就退下一个并写日志；最终用哪种由主机协商决定。
     默认 AV1 → HEVC → H.264。界面可上下移改顺序，三项永远是这三项。
     0.3-06y：只在 codecMode === 'auto' 时下发（--codec-order）；单一编码模式下一律不带。 */
  codecOrder: ['av1', 'hevc', 'h264'],
  /* 0.3-40：格式选择从「会话菜单的编码格式下拉」搬到设置页的「优先请求的编码格式」顺序上。
     老配置里 opts.dec 存的都是格式（H.264 编码是当年的默认值），一次性归位到「自动」，
     让设置页的顺序真正生效；decFollowOrder 记「只迁一次」，之后用户再显式选格式不会被覆盖。 */
  decFollowOrder: true,
  accent: 'blue',
  accentCustom: '#7c5cff',
  selfPerm: 'paired',
  pwd: '',
  /* 0.2-09b：本机设备名（被控端在配对时把这个名字报给对方）。
     0.3-45 A2：配对密码不再明文落盘，只存 pairingPasswordEnc（DPAPI 密文）；
     默认密码常量 DEFAULT_PAIRING_PASSWORD 仅在内存视图里兜底，推给 core 的是 PBKDF2 verifier。 */
  hostDeviceName: '本机',
  /* 0.3-45 A1b：升级后首次启动若仍是默认密码，弹一次原生提示；点过「保持」或「修改」后置 true，不再弹。 */
  defaultPasswordPrompted: false,
  // 开机自启总开关（应用侧 setLoginItemSettings 据此写 HKCU Run），默认开
  autoStart: true,
  /* 0.3-04 第二刀：本机被控端用哪一族编码器（写进 core 的 sunshine.conf `encoder`）。
     auto = 按 nvenc → amdvce → quicksync → 软件 的顺序逐个实测，第一个能初始化的就用；
     其余四档 = 指定家族，实测不可用时回退到后面的档，并把回退原因写进日志。
     只是「家族」，不是「第几块卡」——所以界面上叫「编码加速」，不叫编码显卡。 */
  encFamily: 'auto',
  fwdDev: [],
  bk: { settings: true, devices: true },
  ui: { set: 'general', filter: 'all' },
  /* 真实设备列表：id / name / host / paired / lastConnectedAt / screensList。
     PIN 不在这里，也不在任何地方——它只在配对那一次用，用完就丢。 */
  devices: [],
  devicesSeeded: false,
  /* 0.7-C C5：旧 hostDisplay（output_name 旁路，host:save-display）字段已删除；显示设置不再由客户端改 sunshine.conf。 */
  /* 0.2-15 控制端按设备记住的串流画面偏好，分辨率与帧率两维独立：
     [devId] = { resMode:'inherit'|'own'|'follow', res:'2K'|null,
                 fpsMode:'inherit'|'own'|'follow', fps:'60 帧'|null }
     inherit = 沿用设置页当前值（跟着设置变）；own = 本设备单独设；follow = 跟随被控端（不传参）。
     只在本机生效，不推对端、不进 core。 */
  streamPrefs: {},
  /* 0.5-B5：主机编码能力缓存（"记忆"），键 = 主机证书指纹（sha256 去冒号小写），不是 IP（IP 会变）。
     { "<fp>": { codecModes: 数字, appVersion: '...', at: 毫秒时间戳 } }
     用途只有一个：core 从 /serverinfo 读不到 ServerCodecModeSupport 时兜底。
     红线（别越界）：只在读不到时用；不许拿它永久置灰设置页任何编码档位；
     不许把它当「这台主机不支持 X」的判决——每次连上都用真实读数覆盖它。 */
  hostCaps: {},
  /* 0.2-23：本机 AV1 解码能力记忆（不是 per-device）。
     true = 上一次 AV1 会话 5 秒内没出首帧，之后发起会话不再 offer AV1；
     只在设置页手动「重新检测解码能力」时清除，绝不自动重试。 */
  av1_decode_unsupported: false,
  av1_decode_checked_at: 0
};

/* 老版本把设备写死在页面里。第一次加载没有 devices 字段的配置时，把它们搬进来一次；
   之后用户删光了也不会再冒出来（devicesSeeded 记着「已经搬过了」）。 */
const SEED_DEVICES = [
  { id: 'wks', name: '工作室主机 7950X' },
  { id: 'mbp', name: 'MacBook Pro M4' },
  { id: 'xm15', name: '小米 15' },
  { id: 'nas', name: '飞牛 NAS' },
  { id: 'off1', name: '办公室主机 13700K' },
  { id: 'k60', name: '红米 K60 Pro' },
  { id: 'pad5', name: '小米平板 5 Pro 12.4' },
  { id: 'mb19', name: 'MacBook Pro 2019' }
];

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

/** 配对密码规则：4–16 位，只允许字母和数字，区分大小写 */
const isPairingPassword = (v) => typeof v === 'string' && /^[A-Za-z0-9]{4,16}$/.test(v);

/** 设备记录：脏字段直接丢掉，id 缺失时补一个 */
function normalizeDevice(raw, index) {
  if (!isPlainObject(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `dev_${Date.now()}_${index}`;
  const host = typeof raw.host === 'string' ? raw.host.trim() : '';
  let name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) name = host || '未命名设备';
  const screens = Array.isArray(raw.screensList)
    ? raw.screensList
        .filter((s) => isPlainObject(s) && typeof s.n === 'string')
        .map((s) => ({ n: s.n, d: typeof s.d === 'string' ? s.d : '', virtual: !!s.virtual }))
        .slice(0, 8)
    : [];
  return {
    id,
    name: name.slice(0, 40),
    host,
    paired: !!raw.paired,
    // 0.2-02：双向配对结果。bidirectional=true 表示对端证书已导入本机信任名单；
    // false 时 bidirReason 记录降级原因（旧版本/服务没起/超时等），供界面点开查看。
    bidirectional: !!raw.bidirectional,
    bidirReason: typeof raw.bidirReason === 'string' ? raw.bidirReason.slice(0, 200) : '',
    /* 0.2-11：对方把本机证书从它的信任名单里删了 → revoked。
       0.2-28：revoked 只表示「当前态」，不是墓碑。revokedAt = 这次判断被确认的时刻，
       超过 peer-state.REVOKED_TTL_MS 没被再次确认就降级 unknown（只提示不阻断）。 */
    revoked: !!raw.revoked,
    revokedAt: Number.isFinite(Number(raw.revokedAt)) ? Number(raw.revokedAt) : 0,
    /* 对端证书在本机信任名单里的 uuid（配对时 importClient 返回）；删设备时按它摘证书。
       0.2-28：只允许本机命名空间的值；等于本机自己 uuid 的历史错值会被置空。
       0.9-C3：同机自配对的自条目 uuid 合法；needsRepair 脏标记已废弃，旧配置里的值读回时丢弃。 */
    peerUuid: typeof raw.peerUuid === 'string' ? raw.peerUuid.slice(0, 64) : '',
    lastConnectedAt: Number.isFinite(Number(raw.lastConnectedAt)) ? Number(raw.lastConnectedAt) : 0,
    /* 0.5-B5：对端证书指纹（sha256 去冒号小写），只当 hostCaps 缓存的键用。
       配对成功时由 main 用 certFingerprint(peerCert) 写入；拿不到就留空（用空值时只走实时值、不传缓存）。 */
    certFp: typeof raw.certFp === 'string' && /^[0-9a-f]{64}$/.test(raw.certFp.trim().toLowerCase())
      ? raw.certFp.trim().toLowerCase()
      : '',
    /* 0.7-E：配对时本机报给对端的名字（对端按它登记并写入会话 client_name，
       会话内改码率的 /bitrate?clientname= 必须和它一致；老配置没有就留空，主进程回退当前 hostDeviceName） */
    clientName: typeof raw.clientName === 'string' ? raw.clientName.trim().slice(0, 64) : '',
    /* 0.7-D D4：每台设备的显示方式（原字段名 mode，旧值 physlock/exclusive 原样保留不改写）。 */
    mode: ['physical', 'extend', 'physlock', 'exclusive'].includes(raw.mode) ? raw.mode : 'physical',
    /* 0.11-E 卡6：设备级本机扬声器静音（设备记录里跟设备 id 绑；重启应用后保持，默认 false=出声）。 */
    audioMuted: !!raw.audioMuted,
    screensList: screens
  };
}

function normalizeDevices(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  list.forEach((raw, i) => {
    const d = normalizeDevice(raw, i);
    if (!d || d.id === 'me' || seen.has(d.id)) return;   // me 是本机卡片，不能存进列表
    seen.add(d.id);
    out.push(d);
  });
  return out;
}

/* 0.7-C C5：旧 normalizeHostDisplay（hostDisplay 白名单清洗）随旧旁路字段一并删除。 */

/** 0.5-B5：主机能力缓存只认三个键——codecModes / appVersion / at。
    键必须是指纹形态（sha256 去冒号小写 64 位十六进制），其它键、其它形状的脏值一律丢，不报错。 */
const FP_RE = /^[0-9a-f]{64}$/;
function normalizeHostCaps(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [fp, val] of Object.entries(raw)) {
    const k = String(fp || '').trim().toLowerCase();
    if (!FP_RE.test(k)) continue;
    if (!isPlainObject(val)) continue;
    const modes = Number(val.codecModes);
    if (!Number.isFinite(modes) || modes <= 0 || modes > 0x7fffffff) continue;
    const at = Number(val.at);
    out[k] = {
      codecModes: Math.round(modes),
      appVersion: typeof val.appVersion === 'string' ? val.appVersion.slice(0, 64) : '',
      at: Number.isFinite(at) && at > 0 ? at : 0
    };
  }
  return out;
}

/** 第一次迁移：只认「文件里根本没有 devices 这个字段」，空数组不算 */
function seedDevices() {
  return SEED_DEVICES.map((d) => ({
    id: d.id,
    name: d.name,
    host: '',
    paired: false,
    lastConnectedAt: 0,
    screensList: [{ n: '屏幕 1', d: '物理显示器', virtual: false }]
  }));
}

/* 0.2-15：控制端「按设备记住的 res/fps」，分辨率与帧率各自三态（沿用设置 / 本设备单独设 / 跟随被控端）。
   只做轻校验，脏条目直接丢：
   - key 必须是设备 id（非空字符串，超长截断）；
   - 每维只认三种 mode；own 必须有具体预设名，否则降级成 follow（宁可跟随也不要存个空值）；
   - 非 own 一律不落值，避免以后把残留值误判成用户选过。 */
const STREAM_MODES = new Set(['inherit', 'own', 'follow']);
function normalizeStreamDim(mode, val) {
  const m = STREAM_MODES.has(mode) ? mode : 'follow';
  if (m !== 'own') return { mode: m, val: null };
  const v = typeof val === 'string' && val.trim() ? val.trim().slice(0, 24) : '';
  if (!v) return { mode: 'follow', val: null };
  return { mode: 'own', val: v };
}
/* 0.7-E：设备级码率三维里的第三维（沿用设置 / 单独设：自动、固定档或自定义）。
   老条目没有 bps 字段时默认「沿用设置」，res/fps 的既有归一化规则一个字不动。 */
const STREAM_BPS_PRESETS = new Set(['自动', '2 Mbps', '5 Mbps', '10 Mbps', '20 Mbps', '40 Mbps', '80 Mbps', '自定义…']);
const STREAM_BPS_CUSTOM = '自定义…';
function normalizeBpsPref(val) {
  const inherit = { bpsMode: 'inherit', bps: null, bpsCustom: null };
  if (!isPlainObject(val) || !('bpsMode' in val)) return inherit;
  if (val.bpsMode !== 'own') return inherit;
  const v = typeof val.bps === 'string' ? val.bps.trim().slice(0, 24) : '';
  if (!v || !STREAM_BPS_PRESETS.has(v)) return inherit;
  if (v === STREAM_BPS_CUSTOM) {
    const n = Number(val.bpsCustom);
    if (!Number.isInteger(n) || n < 1 || n > 1000) return inherit;
    return { bpsMode: 'own', bps: v, bpsCustom: n };
  }
  return { bpsMode: 'own', bps: v, bpsCustom: null };
}
function normalizeStreamPrefs(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [id, val] of Object.entries(raw)) {
    if (typeof id !== 'string' || !id.trim()) continue;
    if (!isPlainObject(val)) continue;
    let res;
    let fps;
    if ('resMode' in val || 'fpsMode' in val) {
      res = normalizeStreamDim(val.resMode, val.res);
      fps = normalizeStreamDim(val.fpsMode, val.fps);
    } else {
      // 早期一版只有 followHost：整体跟随，或两个都算「单独设」
      const follow = val.followHost !== false;
      res = follow ? { mode: 'follow', val: null } : normalizeStreamDim('own', val.res);
      fps = follow ? { mode: 'follow', val: null } : normalizeStreamDim('own', val.fps);
    }
    const bps = normalizeBpsPref(val);
    out[id.slice(0, 64)] = {
      resMode: res.mode, res: res.val,
      fpsMode: fps.mode, fps: fps.val,
      bpsMode: bps.bpsMode, bps: bps.bps, bpsCustom: bps.bpsCustom
    };
  }
  return out;
}

/** 0.3-21 S1.3：会话菜单「编码格式 / 解码器」旧文案 → 新文案。
    只换标签，不改传参：映射结果与以前完全一致（av1 / hevc / h264 / force software）。 */
const DEC_LABEL_ALIAS = {
  'AV1 硬解（实验功能）': 'AV1 编码（实验功能）',
  'H.265 硬解': 'H.265 编码',
  'H.264 硬解': 'H.264 编码',
  '软件解码': '软件解码（CPU）'
};

/** 以默认值为骨架做一层校验，类型不符的字段直接丢弃 */
function normalize(patch) {  const base = clone(DEFAULT_CONFIG);
  if (!isPlainObject(patch)) return base;

  if (isPlainObject(patch.opts)) base.opts = { ...patch.opts };
  /* 0.6-B1：鼠标三档（默认智能）与系统键捕获三态（CSK_OFF/CSK_FULLSCREEN/CSK_ALWAYS）。
     旧占位值按语义迁移：自动→智能、绝对→使用被控端鼠标、相对→使用主控端鼠标；脏值回落默认。 */
  if (base.opts && base.opts.mouseMode !== undefined) {
    const m = String(base.opts.mouseMode);
    base.opts.mouseMode = (m === '使用被控端鼠标' || m === '绝对')
      ? '使用被控端鼠标'
      : (m === '使用主控端鼠标' || m === '相对') ? '使用主控端鼠标' : '智能';
  }
  /* 0.13-1：系统键捕获三态默认 CSK_ALWAYS（没设置过 / 缺字段 / 脏值都落「总是」）；
     用户显式选过「关」（CSK_OFF/off）才保留关，全屏保留全屏。 */
  if (base.opts) {
    const k = String(base.opts.captureSysKeysMode === undefined ? '' : base.opts.captureSysKeysMode);
    base.opts.captureSysKeysMode = (k === 'CSK_OFF' || k === 'off')
      ? 'CSK_OFF'
      : (k === 'CSK_FULLSCREEN' || k === 'fullscreen') ? 'CSK_FULLSCREEN' : 'CSK_ALWAYS';
  }
  if (base.opts && DEC_LABEL_ALIAS[String(base.opts.dec || '')]) {
    base.opts.dec = DEC_LABEL_ALIAS[String(base.opts.dec)];
  }
  /* 0.3-40：解码方式只认 auto/hw/sw 三个值；脏值直接删，界面回落「自动」。 */
  if (base.opts && base.opts.decMode !== undefined &&
      !['auto', 'hw', 'sw'].includes(String(base.opts.decMode))) {
    delete base.opts.decMode;
  }
  /* 0.4-C：声道只认「立体声 / 5.1 / 7.1」三档（对应 --audio-channels stereo|5.1|7.1）；脏值删掉回落立体声。 */
  if (base.opts && base.opts.aChannels !== undefined &&
      !['立体声', '5.1', '7.1'].includes(String(base.opts.aChannels))) {
    delete base.opts.aChannels;
  }
  /* 0.3-04 VRR 子项：这个开关已删除（界面上没有、也没有任何消费者）。
     老配置或在旧备份里带回来的 tg.vrr 一律丢掉，不报错、不影响其它开关。 */
  if (isPlainObject(patch.tg)) {
    base.tg = { ...patch.tg };
    delete base.tg.vrr;
    /* 0.4-C：主机静音只认布尔（缺省视为开，界面按 !== false 读）；脏值删掉按缺省走。 */
    if (base.tg.muteHost !== undefined && typeof base.tg.muteHost !== 'boolean') delete base.tg.muteHost;
  }
  if (isPlainObject(patch.rd)) base.rd = { ...patch.rd };
  if (Array.isArray(patch.codec) && patch.codec.length > 0) {
    base.codec = patch.codec.filter((c) => typeof c === 'string').slice(0, 3);
  }
  // 0.2-19：编码一次性迁移标记，迁移后用户手动改回 AV1/HEVC 也不允许再被覆盖
  if (typeof patch.codecMigrated === 'boolean') base.codecMigrated = patch.codecMigrated;
  /* 0.3-04 解码器优先级：只认两个后端名；全被过滤掉就回默认（硬解优先）。
     这里只做名字合法性，不做"少一个候选就补一个"之类的隐式改写。 */
  if (Array.isArray(patch.decPriority)) {
    const ok = patch.decPriority.filter((d) => d === 'd3d11va' || d === 'software');
    if (ok.length > 0) base.decPriority = ok.slice(0, 2);
  }
  /* 0.3-06y 编码格式的唯一决策字段：只认 auto/av1/hevc/h264，脏值丢掉回落 auto。
     注意它和 codecOrder 是「二选一」的两条路：auto 走顺序，其余走单一 --codec。 */
  if (typeof patch.codecMode === 'string') {
    const ok = ['auto', 'av1', 'hevc', 'h264'];
    if (ok.includes(patch.codecMode)) base.codecMode = patch.codecMode;
  }
  /* 0.3-40 格式顺序：只认 av1/hevc/h264；脏值丢掉，缺的那项补在最后，顺序本身原样保留。 */
  if (Array.isArray(patch.codecOrder)) {
    const ok = ['av1', 'hevc', 'h264'];
    const list = patch.codecOrder.filter((c) => ok.includes(c));
    if (list.length > 0) {
      for (const k of ok) if (!list.includes(k)) list.push(k);
      base.codecOrder = list.slice(0, 3);
    }
  }
  if (typeof patch.accent === 'string') base.accent = patch.accent;
  if (typeof patch.accentCustom === 'string') base.accentCustom = patch.accentCustom;
  if (typeof patch.selfPerm === 'string') base.selfPerm = patch.selfPerm;
  if (typeof patch.autoStart === 'boolean') base.autoStart = patch.autoStart;
  /* 0.3-04 第二刀：编码加速只认五个家族名，脏值一律回 auto（宁可自动也不留个界面选不中的值）。 */
  if (typeof patch.encFamily === 'string') {
    const ok = ['auto', 'nvenc', 'amdvce', 'quicksync', 'software'];
    base.encFamily = ok.includes(patch.encFamily) ? patch.encFamily : 'auto';
  }
  if (typeof patch.pwd === 'string') base.pwd = patch.pwd;
  /* 0.7-D D4：老配置里可能存着顶层 mode / vddMode（0.3-42 之前写下的 physlock / exclusive）。
     现在不再重置为 physical，也不再在保存时把它们抹掉：原字段、原值保留。 */
  for (const k of ['mode', 'vddMode']) {
    if (typeof patch[k] === 'string' && ['physical', 'extend', 'physlock', 'exclusive'].includes(patch[k])) {
      base[k] = patch[k];
    }
  }

  // 设备名：空的就回落「本机」，超长截断；纯空白不算名字
  if (typeof patch.hostDeviceName === 'string') {
    const nm = patch.hostDeviceName.trim();
    base.hostDeviceName = nm ? nm.slice(0, 24) : DEFAULT_CONFIG.hostDeviceName;
  }

  /* 0.3-45 A2：配对密码只认 DPAPI 密文 pairingPasswordEnc；明文 pairingPassword
     不进 normalize（由 set() 在写入前加密转换）。密文带 enc:v1: 前缀、长度封顶。 */
  if (typeof patch.pairingPasswordEnc === 'string' &&
      patch.pairingPasswordEnc.startsWith(ENC_PREFIX) &&
      patch.pairingPasswordEnc.length <= 4096) {
    base.pairingPasswordEnc = patch.pairingPasswordEnc;
  }
  if (typeof patch.defaultPasswordPrompted === 'boolean') {
    base.defaultPasswordPrompted = patch.defaultPasswordPrompted;
  }
  if (Array.isArray(patch.fwdDev)) base.fwdDev = patch.fwdDev.filter((d) => typeof d === 'string');
  if (isPlainObject(patch.bk)) base.bk = { ...base.bk, ...patch.bk };
  if (isPlainObject(patch.ui)) base.ui = { ...base.ui, ...patch.ui };
  if (Array.isArray(patch.devices)) base.devices = normalizeDevices(patch.devices);
  if (typeof patch.devicesSeeded === 'boolean') base.devicesSeeded = patch.devicesSeeded;
  base.streamPrefs = normalizeStreamPrefs(patch.streamPrefs);
  /* 0.5-B5：主机能力缓存（只读不判档，见 DEFAULT_CONFIG 里的红线说明） */
  base.hostCaps = normalizeHostCaps(patch.hostCaps);
  /* 0.2-23：AV1 解码记忆。只有明确的 true 才算「不可用」，缺字段一律回落 false。 */
  if (patch.av1_decode_unsupported !== undefined) {
    base.av1_decode_unsupported = patch.av1_decode_unsupported === true;
  }
  if (patch.av1_decode_checked_at !== undefined) {
    base.av1_decode_checked_at = Number(patch.av1_decode_checked_at) || 0;
  }
  return base;
}

/* 0.3-37/0.3-38：本版本「未接入」的那些键（手柄三项 + 设置页里界面有、实际不生效的项）。
   界面已按集中清单置灰、渲染层也不再带这些键。渲染层的写盘是「整份 opts/tg 覆盖」，
   缺键就等于丢掉——所以这里从写盘前的旧数据把它们搬回来：老配置里存过的值原样保留，
   不删、不改、也不让任何一次界面保存把它抹掉。等以后真接了功能，界面重新接管即可。 */
const LEGACY_UNAVAIL_OPTS = [
  'pad', 'deadzone',                                     // 手柄（0.3-37）
  'lang', 'privMask', 'mouseSpeed', 'kb',                // 通用·语言 / 隐私屏·遮罩 / 鼠标速度 / 键盘布局（0.3-38；0.6-B1 删界面）
  'micMode', 'micKey', 'micDev', 'micGain',              // 麦克风
  'fwdBps', 'tlimit', 'aQuality', 'kBall', 'kMini'
];
const LEGACY_UNAVAIL_TG = [
  'rumble',                                              // 手柄（0.3-37）
  'nosleep', 'privScreen', 'privAuto', 'winKey', 'sticky',
  'lockPointer',                                         // 0.6-B1：点击画面捕获入口改为按鼠标三档语义，旧锁开关不再写
  'fwdOn', 'resume', 'clip', 'audioOn', 'muteRemote', 'micNs',
  'gFull', 'gBall', 'gWatch', 'gMini'
];
function keepLegacyUnavail(next, before) {
  const bOpts = isPlainObject(before && before.opts) ? before.opts : {};
  const bTg = isPlainObject(before && before.tg) ? before.tg : {};
  if (!isPlainObject(next.opts)) next.opts = {};
  if (!isPlainObject(next.tg)) next.tg = {};
  for (const k of LEGACY_UNAVAIL_OPTS) {
    if (k in bOpts && !(k in next.opts)) next.opts[k] = bOpts[k];
  }
  for (const k of LEGACY_UNAVAIL_TG) {
    if (k in bTg && !(k in next.tg)) next.tg[k] = bTg[k];
  }
  return next;
}

/** 从内部落盘数据解析出当前配对密码（内存视图用，绝不写盘）。 */
function resolvePairingPassword(internal) {
  const enc = internal && internal.pairingPasswordEnc;
  if (typeof enc === 'string' && enc.startsWith(ENC_PREFIX)) {
    const plain = decryptPairingSecret(enc);
    if (plain !== null && isPairingPassword(plain)) return plain;
  }
  return DEFAULT_PAIRING_PASSWORD;
}

/** 对外视图：深拷贝后注入解密后的 pairingPassword，同时删掉密文字段。 */
function toConfigView(internal) {
  const view = clone(internal);
  view.pairingPassword = resolvePairingPassword(internal);
  delete view.pairingPasswordEnc;
  return view;
}

function createConfigStore(userDataDir) {
  const file = path.join(userDataDir, CONFIG_FILE);
  const tmpFile = `${file}.tmp`;

  let data = null;
  let timer = null;
  let pending = false;

  function load() {
    if (data) return data;
    let freshCreated = false;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      // 老配置没有 devices 字段（注意：空数组不算，那是用户自己删空的）→ 迁移一次
      if (isPlainObject(raw) && !('devices' in raw) && raw.devicesSeeded !== true) {
        raw.devices = seedDevices();
        raw.devicesSeeded = true;
      }
      /* 0.3-40 B2（本卡收口）：编码格式的一次性迁移，只「归位等于当年默认值的项」。
         当年默认值 = H.264（设置页 codec=['H.264']、会话下拉 opts.dec='H.264 编码'）。
         用户显式设过 AV1 / HEVC 的，一律保留：写进「优先请求的编码格式」顺序的首位，
         绝不再像老逻辑那样整串压回 H.264 —— 那等于静默改掉用户的选择。
         两个标记各只跑一次；跑过之后用户再改格式/改后端都不会被覆盖。 */
      let codecMigratedNow = false;
      const fmtKeyOf = (v) => {
        const s = String(v || '').trim();
        if (/av1/i.test(s)) return 'av1';
        if (/hevc|h\.?26[45]/i.test(s)) return 'hevc';
        if (/h\.?264/i.test(s)) return 'h264';
        return '';
      };
      if (isPlainObject(raw) && raw.codecMigrated !== true) {
        const explicitFmt = [];
        const keepFmt = (v) => {
          const f = fmtKeyOf(v);
          if (f && f !== 'h264' && !explicitFmt.includes(f)) explicitFmt.push(f);
        };
        if (Array.isArray(raw.codec)) for (const c of raw.codec) keepFmt(c);
        if (isPlainObject(raw.opts)) keepFmt(raw.opts.dec);
        if (explicitFmt.length) {
          // 显式选过：提到顺序最前，其余按新默认补齐；codec 数组与 opts.dec 都不动用户的格式值
          const order = explicitFmt.slice(0, 3);
          for (const f of ['av1', 'hevc', 'h264']) if (!order.includes(f)) order.push(f);
          raw.codecOrder = order;
          console.log(`SMLCodec: keep explicit format ${explicitFmt.join(',')} -> codecOrder=${order.join(',')}`);
        } else {
          // 等于当年默认值（H.264）：归位，不写任何用户偏好
          raw.codec = ['H.264'];
        }
        raw.codecMigrated = true;
        codecMigratedNow = true;
      }
      /* 0.3-40 B3（收法 a：合并）：opts.dec 不再是「格式选择」也不是「软解开关」。
         老值一次性处理：格式值归「自动」（格式交给 codecOrder）；
         「软件解码」这种显式软解意图，迁进后端轴 opts.decMode='sw'，不静默丢弃。
         decFollowOrder 只跑一次。 */
      let decFollowMigrated = false;
      if (isPlainObject(raw) && raw.decFollowOrder !== true) {
        const decRaw = isPlainObject(raw.opts) ? String(raw.opts.dec || '') : '';
        if (isPlainObject(raw.opts) && fmtKeyOf(decRaw)) {
          if (/软件解码|software/i.test(decRaw)) {
            if (!raw.opts.decMode) raw.opts.decMode = 'sw';
            console.log(`SMLCodec: opts.dec ${decRaw} → decMode=sw（软解入口收到设置页一轴）`);
          } else {
            console.log(`SMLCodec: opts.dec ${decRaw} → 自动（格式改由设置页顺序决定）`);
          }
          raw.opts.dec = '自动';
        } else if (isPlainObject(raw.opts) && /软件解码|software/i.test(decRaw)) {
          if (!raw.opts.decMode) raw.opts.decMode = 'sw';
          raw.opts.dec = '自动';
          console.log(`SMLCodec: opts.dec ${decRaw} → decMode=sw（软解入口收到设置页一轴）`);
        }
        raw.decFollowOrder = true;
        decFollowMigrated = true;
      }
      /* 0.3-04 VRR 子项：开关删除后，老配置里可能还留着 tg.vrr。
         值没有任何消费者，这里直接丢掉并立刻落盘一次，免得它永远挂在文件里被人误会「还在生效」。 */
      let vrrDropped = false;
      if (isPlainObject(raw) && isPlainObject(raw.tg) && 'vrr' in raw.tg) {
        delete raw.tg.vrr;
        vrrDropped = true;
        console.log('SMLVrr: dropped legacy tg.vrr=legacy —— 该开关已于 0.3-04 删除，值不参与任何逻辑');
      }
      /* 0.3-40 三尾巴收口：老配置「归位自动」，只认一种情况——
         config.json 里**没有** codecMode，且 codecOrder 为空或恰好等于默认 ["av1","hevc","h264"]。
         用户手工排过顺序的（例如 ["h264","hevc","av1"]）一律不补、不覆盖；
         codecMode 已存在（哪怕是脏值）也不动，脏值交给 normalize 回落。
         补进去的就是默认档 "auto"，不写任何别的偏好，也不碰 codec / codecOrder。 */
      let codecModeFilled = false;
      if (isPlainObject(raw) && !('codecMode' in raw)) {
        const ord = Array.isArray(raw.codecOrder) ? raw.codecOrder : [];
        const defaultOrder = ord.length === 3 && ord[0] === 'av1' && ord[1] === 'hevc' && ord[2] === 'h264';
        if (ord.length === 0 || defaultOrder) {
          raw.codecMode = 'auto';
          codecModeFilled = true;
          console.log(`SMLCodec: codecMode 缺省 + codecOrder=${ord.length ? ord.join(',') : '(空)'}（空/默认）→ 归位 auto`);
        } else {
          console.log(`SMLCodec: codecMode 缺省但 codecOrder=${ord.join(',')} 是用户排的 → 不补、不改`);
        }
      }
      /* 0.3-45 A2：老配置明文 pairingPassword 一次性迁移到 DPAPI 密文。
         已有密文时以密文为准；无论加密成功与否都删掉明文字段，绝不让明文留在文件里。 */
      let pairingSecretMigrated = false;
      let pairingSecretPlainRemoved = false;
      if (isPlainObject(raw) && typeof raw.pairingPassword === 'string' && raw.pairingPassword.length > 0) {
        if (typeof raw.pairingPasswordEnc !== 'string' || !raw.pairingPasswordEnc.startsWith(ENC_PREFIX)) {
          const enc = encryptPairingSecret(raw.pairingPassword);
          if (enc) {
            raw.pairingPasswordEnc = enc;
            pairingSecretMigrated = true;
          } else {
            console.error('[config] safeStorage unavailable; plaintext pairing password is not persisted');
          }
        }
        delete raw.pairingPassword;
        pairingSecretPlainRemoved = true;
      }
      data = normalize(raw);
      /* 0.13-1：老配置缺 captureSysKeysMode（或存的是旧脏值）时，normalize 回落 CSK_ALWAYS；
         立刻落盘一次，保证「没设置过」的默认值在文件里也是 CSK_ALWAYS，重启后仍是。 */
      const rawSysKeys = isPlainObject(raw) && isPlainObject(raw.opts) ? raw.opts.captureSysKeysMode : undefined;
      const syskeysDefaultFilled = isPlainObject(raw) &&
        String(rawSysKeys === undefined ? '' : rawSysKeys) !== String((data.opts || {}).captureSysKeysMode || '');
      // 迁移结果立刻落盘，避免渲染层还没保存就退出、下次启动重复判定
      if (freshCreated || vrrDropped || codecMigratedNow || decFollowMigrated || codecModeFilled ||
          pairingSecretMigrated || pairingSecretPlainRemoved || syskeysDefaultFilled) writeNow(true);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        // 全新安装：不给假设备，列表空着等用户添加
        data = clone(DEFAULT_CONFIG);
        freshCreated = true;
      } else {
        // 内容损坏：留档后重建，避免用户下次启动直接崩
        try {
          fs.renameSync(file, `${file}.bak`);
        } catch (_) {
          /* 留档失败不影响启动 */
        }
        console.warn('[config] 配置文件读取失败，已回落到默认值：', err && err.message);
        data = clone(DEFAULT_CONFIG);
        freshCreated = true;
      }
    }
    /* 0.3-45 T1：默认密码 0000 也以 DPAPI 密文落盘，保证 config.json 里密码字段
       只有 pairingPasswordEnc、绝无明文 pairingPassword。已有合法密文（含老明文迁移
       成功）时不重复加密；safeStorage 不可用时不阻断启动（内存视图仍回落默认 0000）。 */
    if (typeof data.pairingPasswordEnc !== 'string' ||
        !data.pairingPasswordEnc.startsWith(ENC_PREFIX)) {
      const defaultEnc = encryptPairingSecret(DEFAULT_PAIRING_PASSWORD);
      if (defaultEnc) {
        data.pairingPasswordEnc = defaultEnc;
        writeNow(true);
      }
    }
    // 0.13-1：全新安装 / 损坏重建也立刻把默认配置落盘（opts.captureSysKeysMode=CSK_ALWAYS）。
    if (freshCreated) writeNow(true);
    return data;
  }

  function writeNow(force) {
    if (!pending && !force) return;
    pending = false;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmpFile, file);
    } catch (err) {
      console.error('[config] 写入失败：', err && err.message);
    }
  }

  function schedule() {
    pending = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      writeNow();
    }, 120);
  }

  return {
    file,

    /** 读：返回深拷贝视图（含解密后的 pairingPassword，不含密文），避免渲染层改到内存那份 */
    get() {
      return toConfigView(load());
    },

    /** 写：整份快照覆盖（只保留受支持的字段）；明文配对密码先转 DPAPI 密文 */
    set(patch) {
      const before = load();
      const nextPatch = isPlainObject(patch) ? { ...patch } : {};
      if (typeof nextPatch.pairingPassword === 'string') {
        if (isPairingPassword(nextPatch.pairingPassword)) {
          const enc = encryptPairingSecret(nextPatch.pairingPassword);
          if (enc) {
            nextPatch.pairingPasswordEnc = enc;
          } else {
            console.error('[config] safeStorage unavailable; pairing password not persisted');
          }
        }
        // 明文字段绝不进内部 data / 落盘
        delete nextPatch.pairingPassword;
      }
      data = keepLegacyUnavail(normalize({ ...before, ...nextPatch }), before);
      schedule();
      return toConfigView(data);
    },

    /** 恢复默认：设备列表属于用户资产，不跟着设置一起清 */
    reset() {
      const keep = load();
      data = keepLegacyUnavail(
        normalize({ ...clone(DEFAULT_CONFIG), devices: keep.devices, devicesSeeded: keep.devicesSeeded }),
        keep);
      schedule();
      return toConfigView(data);
    },

    /* ---------- 设备列表 ---------- */
    listDevices() {
      return clone(load().devices);
    },

    addDevice(dev) {
      const list = load().devices.slice();
      const item = normalizeDevice(dev, list.length);
      if (!item) return clone(list);
      const i = list.findIndex((d) => d.id === item.id);
      if (i >= 0) list[i] = item;
      else list.push(item);
      data = normalize({ ...load(), devices: list });
      schedule();
      return clone(data.devices);
    },

    updateDevice(id, patch) {
      const list = load().devices.slice();
      const i = list.findIndex((d) => d.id === id);
      if (i < 0) return clone(list);
      list[i] = normalizeDevice({ ...list[i], ...(isPlainObject(patch) ? patch : {}), id }, i);
      data = normalize({ ...load(), devices: list });
      schedule();
      return clone(data.devices);
    },

    removeDevice(id) {
      const list = load().devices.filter((d) => d.id !== id);
      data = normalize({ ...load(), devices: list });
      schedule();
      return clone(data.devices);
    },

    clearDevices() {
      data = normalize({ ...load(), devices: [], devicesSeeded: true });
      schedule();
      return clone(data.devices);
    },

    /* ---------- 0.5-B5：主机编码能力缓存 ----------
       只给 core 的「读不到 codecModes 时兜底」用；不参与设置页置灰，也不当「不支持 X」的判决。 */
    hostCaps() {
      return clone(load().hostCaps || {});
    },

    /** 写一条（键=对端证书指纹）。fp 不合法直接忽略，不写盘。 */
    setHostCap(fp, cap) {
      const key = String(fp || '').trim().toLowerCase();
      if (!FP_RE.test(key)) return this.hostCaps();
      const cur = clone(load().hostCaps || {});
      cur[key] = { ...(cur[key] || {}), ...(isPlainObject(cap) ? cap : {}) };
      data = normalize({ ...load(), hostCaps: cur });
      // 缓存要立刻落盘：它唯一的用处就是「下次读不到时兜底」，拖到防抖窗口掉电就白记了
      writeNow(true);
      return clone(data.hostCaps);
    },

    /** 退出前把还没落盘的写操作刷下去 */
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      writeNow(true);
    }
  };
}

module.exports = {
  createConfigStore,
  DEFAULT_CONFIG,
  DEFAULT_PAIRING_PASSWORD,
  SCHEMA_VERSION,
  isPairingPassword
};