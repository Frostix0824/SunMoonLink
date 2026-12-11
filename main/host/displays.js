'use strict';

/**
 * 0.2-06 被控端「串流哪块屏」。
 *
 * 只动主工程（Electron + 配置）：
 *   - 枚举 GET /api/config 的 display_devices（结构化字段只有 device_id=GUID；
 *     `\\.\DISPLAYx` 与 PRIMARY 标记都在 data 多行文本里，2026-12-10 A 机实测，别按文档猜）；
 *   - 物理分辨率 / 刷新率 / 坐标优先用 Win32 EnumDisplaySettings 权威枚举（按名字精确合并），
 *     失败再退 Electron screen（/api/config 不下发分辨率）；
 *   - 保存时写 output_name + 三个连带项（0.2-05 b3 实测：只选下拉不关掉两个适配项承诺不了不改主屏），
 *     并先读回 conf 全量键整体提交（该 fork POST 落盘是提交集替换，见 readConfMap）；
 *   - 持久化 { device_id, width, height, x, y } 防编号漂移：GUID 命中 → 坐标+分辨率最近 → 回退主屏并提示；
 *   - 手工脏配置（如 \\.\DISPLAY9）在界面上可见告警，不静默成功。
 *
 * 不改 core、不重编 sunshine.exe。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** 选屏时必须一起下发的连带项（0.2-05 三组对照结论）。 */
const ADAPT_PATCH = {
  resolution_change: 'no_operation',
  refresh_rate_change: 'no_operation',
  display_device_prep: 'no_operation'
};

/**
 * 解析 /api/config 的 display_devices[].data 文本。
 * 实测样例（A 机 FROSTIX，2026-12-10）：
 *   { "device_id": "{01b1941b-...}",
 *     "data": "DISPLAY NAME: \\\\.\\DISPLAY2\nFRIENDLY NAME: \\\\.\\DISPLAY2\nDEVICE STATE: ACTIVE\nHDR STATE: DISABLED" }
 *   { "device_id": "{a5606abe-...}",
 *     "data": "DISPLAY NAME: \\\\.\\DISPLAY1\nFRIENDLY NAME: H27T22C\nDEVICE STATE: PRIMARY\nHDR STATE: DISABLED" }
 */
function parseCoreDevices(displayDevices) {
  const out = [];
  if (!Array.isArray(displayDevices)) return out;
  for (const item of displayDevices) {
    if (!item || typeof item !== 'object') continue;
    const deviceId = typeof item.device_id === 'string' ? item.device_id : '';
    const data = typeof item.data === 'string' ? item.data : '';
    const get = (label) => {
      const m = new RegExp(`^${label}\\s*:\\s*(.*)$`, 'im').exec(data);
      return m ? m[1].trim() : '';
    };
    const name = get('DISPLAY NAME');
    const friendly = get('FRIENDLY NAME');
    const state = get('DEVICE STATE').toUpperCase();
    out.push({
      device_id: deviceId,
      name, // 字面 \\.\DISPLAY2（两个反斜杠）
      friendly: friendly && friendly !== name ? friendly : '',
      primary: state === 'PRIMARY',
      active: state === 'ACTIVE' || state === 'PRIMARY',
      hdr: get('HDR STATE')
    });
  }
  return out;
}

/** Electron screen 补物理分辨率。Electron 主进程是 per-monitor DPI aware，bounds 为 DIP，乘 scaleFactor 得物理像素。 */
function electronScreens() {
  let screen;
  try {
    ({ screen } = require('electron'));
  } catch {
    return [];
  }
  if (!screen || typeof screen.getAllDisplays !== 'function') return [];
  return screen.getAllDisplays().map((d) => {
    const sf = Number(d.scaleFactor) || 1;
    return {
      electronId: d.id,
      label: d.label || '',
      primary: !!d.isPrimary,
      internal: !!d.internal,
      scaleFactor: sf,
      x: d.bounds ? d.bounds.x : 0,
      y: d.bounds ? d.bounds.y : 0,
      dipWidth: d.bounds ? d.bounds.width : 0,
      dipHeight: d.bounds ? d.bounds.height : 0,
      width: d.bounds ? Math.round(d.bounds.width * sf) : 0,
      height: d.bounds ? Math.round(d.bounds.height * sf) : 0
    };
  });
}

function attachScreen(item, s) {
  item.width = s.width;
  item.height = s.height;
  item.x = s.x;
  item.y = s.y;
  item.scaleFactor = s.scaleFactor;
  item.internal = s.internal;
  item.screenLabel = s.label;
  item.matched = true;
}

/**
 * Win32 权威枚举：EnumDisplaySettings 取当前物理模式（不受 150% 缩放影响），
 * System.Windows.Forms.Screen 给 \\.\DISPLAYx 名字 / 主屏 / 坐标。
 * 生产环境（Windows）优先用它，按名字精确合并；失败再退 Electron screen。
 */
const WIN32_PS = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DmEnum {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 public struct DEVMODE {
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName;
  public ushort dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
  public uint dmFields;
  public int dmPositionX, dmPositionY;
  public uint dmDisplayOrientation, dmDisplayFixedOutput;
  public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName;
  public ushort dmLogPixels;
  public uint dmBitsPerPel;
  public int dmPelsWidth, dmPelsHeight;
  public uint dmDisplayFlags, dmDisplayFrequency;
  public uint dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
 }
 [DllImport("user32.dll", CharSet=CharSet.Unicode)]
 public static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
}
"@
$res = @()
foreach($s in [System.Windows.Forms.Screen]::AllScreens){
  $dm = New-Object "DmEnum+DEVMODE"
  $dm.dmSize = [System.Runtime.InteropServices.Marshal]::SizeOf([type]"DmEnum+DEVMODE")
  $ok = [DmEnum]::EnumDisplaySettings($s.DeviceName, -1, [ref]$dm)
  $res += [pscustomobject]@{
    name = $s.DeviceName
    primary = [bool]$s.Primary
    width = if($ok){$dm.dmPelsWidth}else{0}
    height = if($ok){$dm.dmPelsHeight}else{0}
    freq = if($ok){$dm.dmDisplayFrequency}else{0}
    x = $s.Bounds.X; y = $s.Bounds.Y
  }
}
$res | ConvertTo-Json -Compress
`;

function win32Displays() {
  try {
    const b64 = Buffer.from(WIN32_PS, 'utf16le').toString('base64');
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', b64],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 }
    );
    const start = out.indexOf('[');
    const end = out.lastIndexOf(']');
    if (start >= 0 && end > start) {
      const arr = JSON.parse(out.slice(start, end + 1));
      return Array.isArray(arr) ? arr : [arr];
    }
    // 单屏机器：ConvertTo-Json 会输出单个对象（没有方括号），别把它当没数据
    const s2 = out.indexOf('{');
    const e2 = out.lastIndexOf('}');
    if (s2 >= 0 && e2 > s2) return [JSON.parse(out.slice(s2, e2 + 1))];
    return [];
  } catch {
    return [];
  }
}

/** Win32 结果按 \\.\DISPLAYx 名字与 core 设备精确合并（名字是两边共有的稳定键）。 */
function mergeWin32(coreDevices, osDisplays) {
  const byName = new Map(osDisplays.map((o) => [String(o.name).toLowerCase(), o]));
  return coreDevices.map((c) => {
    const item = {
      ...c,
      width: 0,
      height: 0,
      freq: 0,
      x: 0,
      y: 0,
      scaleFactor: 1,
      internal: false,
      screenLabel: '',
      matched: false
    };
    const o = byName.get(String(c.name).toLowerCase());
    if (o) {
      item.width = Number(o.width) || 0;
      item.height = Number(o.height) || 0;
      item.freq = Number(o.freq) || 0;
      item.x = Number(o.x) || 0;
      item.y = Number(o.y) || 0;
      item.matched = true;
    }
    return item;
  });
}

/** 把 core 设备（GUID + \\.\DISPLAYx + PRIMARY）和 Electron 屏（物理分辨率 + 坐标 + label）合并。 */
function mergeDisplays(coreDevices, screens) {
  const used = new Set();
  const items = coreDevices.map((c) => ({
    ...c,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    scaleFactor: 1,
    internal: false,
    screenLabel: '',
    matched: false
  }));

  // 1) 主屏标记精确配对（core PRIMARY ↔ Electron isPrimary）；
  //    Electron 在无窗口/某些上下文里 isPrimary 可能都报 false，再用「主屏恒在原点 (0,0)」兜底。
  for (const it of items) {
    if (!it.primary) continue;
    let s = screens.find((sc) => sc.primary && !used.has(sc.electronId));
    if (!s) s = screens.find((sc) => !used.has(sc.electronId) && sc.x === 0 && sc.y === 0);
    if (s) {
      attachScreen(it, s);
      used.add(s.electronId);
    }
  }
  // 2) 友好名（显示器型号，如 H27T22C）配对；core 里 FRIENDLY NAME 退化成 \\.\DISPLAYx 时跳过
  for (const it of items) {
    if (it.matched || !it.friendly || it.friendly.startsWith('\\')) continue;
    const s = screens.find(
      (sc) => !used.has(sc.electronId) && sc.label && sc.label.toLowerCase() === it.friendly.toLowerCase()
    );
    if (s) {
      attachScreen(it, s);
      used.add(s.electronId);
    }
  }
  // 3) 剩余一对一兜底（单屏 / 双屏机器，主屏已在第 1 步配掉）
  const restC = items.filter((i) => !i.matched);
  const restS = screens.filter((s) => !used.has(s.electronId));
  if (restC.length === 1 && restS.length === 1) {
    attachScreen(restC[0], restS[0]);
    used.add(restS[0].electronId);
  }
  return items;
}

/** 直接读 sunshine.conf（GET /api/config 不下发 output_name / 适配键，只能读文件）。 */
function readConf(configDir) {
  const p = path.join(configDir, 'sunshine.conf');
  const out = {
    exists: false,
    file: p,
    output_name: '',
    resolution_change: '',
    refresh_rate_change: '',
    display_device_prep: ''
  };
  let text = '';
  try {
    text = fs.readFileSync(p, 'utf8');
    out.exists = true;
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([a-zA-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const k = m[1];
    if (k in out) out[k] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * 读 sunshine.conf 全部 key=value（保存时整体回提交用）。
 * 实测该 fork 的 POST /api/config 落盘是「提交集替换」：update_full_config 从空 map 开始，
 * 只写本次提交的键（+受保护字段），不是磁盘合并 patch。只发 4 个键会把其它配置从文件抹掉，
 * 所以 Electron 侧必须先读回现有全量键、合并本次改动后整体提交（等价官方 Web UI 的整表保存）。
 */
function readConfMap(configDir) {
  const p = path.join(configDir, 'sunshine.conf');
  const map = {};
  let text = '';
  try {
    text = fs.readFileSync(p, 'utf8');
  } catch {
    return map;
  }
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith(';')) continue;
    const m = /^([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) map[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return map;
}

function even(n) {
  n = Math.round(n);
  return n % 2 === 0 ? n : n - 1;
}

/**
 * 按目标屏原生宽高比等比缩放到不超过 cap（默认 1920×1080），宽高取偶数（H.264 要求）。
 * 2560×1600（16:10）→ 1728×1080（卡面示例）。不放大。
 * 客户端靠黑边适配，绝不为填满手机而拉伸（0.2-05 b1 实测非等比压缩横向拉宽约 11%）。
 */
function computeStreamMode(width, height, capW = 1920, capH = 1080) {
  if (!width || !height) return null;
  const scale = Math.min(capW / width, capH / height, 1);
  let w = even(width * scale);
  let h = even(height * scale);
  if (w > capW) {
    w = even(capW);
    h = even((w * height) / width);
  }
  if (h > capH) {
    h = even(capH);
    w = even((h * width) / height);
  }
  return { width: w, height: h, sourceWidth: width, sourceHeight: height };
}

function sameGeometry(a, b) {
  if (!a || !b) return false;
  return Number(a.width) === Number(b.width) && Number(a.height) === Number(b.height) &&
    Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y);
}

/**
 * 0.2-06b：选屏「单一真相」。
 *
 * 背景：0.2-06 有两份记录——sunshine.conf 的 output_name（采集层只认它、优先级最高）
 * 与 Electron config.json 的 hostDisplay（只供界面 GUID/坐标兜底）。旧逻辑里 conf 名字
 * 命中会在 GUID/坐标兜底之前短路，导致界面提示的屏和实际采集的屏可能不是同一块。
 *
 * 现在以 conf 的 output_name 为唯一真相：
 *   - 打开设置页先读 conf 实际值作为当前选中；hostDisplay 只在 conf 失效（空 / 名字枚举不到）
 *     时用于「找回」；
 *   - 每次解析出「最终该采哪块」，若与 conf 现值不同，调用方负责把结果同步写回 conf
 *     （走先读全量再合并提交），只在不同时写，避免每次打开页面都触发 core 规范化重载；
 *   - conf 现值与持久化上次选择不一致（用户手改过 conf）时，界面显示 conf 实际值并标
 *     「与上次选择不同，已按实际配置显示」。
 *
 * 解析优先级（conf 有效时一律以 conf 为准，不再被 GUID/坐标分支短路）：
 *   0) conf 写了名字但当前枚举不到（脏配置，如手工 \\.\DISPLAY9）→ 选中主屏并告警，
 *      由调用方把回退结果同步写回 conf；
 *   1) conf 名字在当前枚举里 → 直接选中 conf（唯一真相）；
 *   2) conf 为空 / 失效：持久化 device_id（GUID）命中；
 *   3) 坐标+分辨率最近匹配；
 *   4) 都失败 → 回退主屏并给提示；
 *   5) 无 conf 无持久化 → 默认主屏（不自动写盘，由调用方按 conf 是否为空决定）。
 * 返回 { status, selectedName, warning, confMissing, confName, confChanged, diffFromPersisted }。
 */
function resolveSelection({ items, conf, persisted }) {
  const byName = new Map(items.map((i) => [i.name, i]));
  const primary = items.find((i) => i.primary) || items[0] || null;
  const confName = (conf && conf.output_name) || '';
  const persistedName = persisted && persisted.selected ? persisted.selected.name : '';
  // 与 Electron config.json 里「上次保存的选择」是否不一致（用户手改 conf 的场景）。
  const diffFromPersisted = !!(confName && persistedName && confName !== persistedName);

  // 0) 脏配置：conf 写了名字但当前枚举不到（如手工写 \\.\DISPLAY9）。
  //    core 串流时会在显示设备层回退主屏（0.2-05 用例 D），界面必须可见告警，
  //    并把回退到的主屏同步写回 conf，让「界面说的」和「采集层认的」一致。
  if (confName && !byName.has(confName)) {
    return {
      status: 'dirty_config',
      selectedName: primary ? primary.name : '',
      confMissing: confName,
      confName,
      confChanged: !!primary && confName !== primary.name,
      diffFromPersisted,
      warning: `配置的屏幕 ${confName} 当前不存在，串流时会回退到主屏（${primary ? primary.name : '未枚举到主屏'}）。已按实际可用屏幕显示，保存后生效。`
    };
  }

  // 1) conf 名字命中：唯一真相，直接选中，不做 GUID/坐标兜底（避免界面与采集不一致）。
  if (confName && byName.has(confName)) {
    return { status: 'ok', selectedName: confName, warning: '', confName, confChanged: false, diffFromPersisted };
  }

  // 2) conf 为空 / 失效：持久化 GUID 命中
  const sel = persisted && persisted.selected;
  if (sel && sel.device_id) {
    const hit = items.find((i) => i.device_id === sel.device_id);
    if (hit) {
      // conf 为空（或失效但名字恰好不在枚举里已在上面 0 处理）→ 解析结果与 conf 不同，需写回。
      return {
        status: 'ok',
        selectedName: hit.name,
        warning: '',
        confName,
        confChanged: confName !== hit.name,
        diffFromPersisted: false
      };
    }

    // 3) 坐标 + 分辨率最近匹配
    const geo = items
      .filter((i) => i.matched)
      .map((i) => ({ i, d: Math.abs(i.x - sel.x) + Math.abs(i.y - sel.y) + (i.width === sel.width && i.height === sel.height ? 0 : 10000) }))
      .sort((a, b) => a.d - b.d)[0];
    if (geo && geo.d < 10000) {
      return {
        status: 'matched_by_geometry',
        selectedName: geo.i.name,
        warning: `原屏幕编号已变化，已按位置和分辨率匹配到 ${geo.i.name}，并同步写入实际配置。`,
        confName,
        confChanged: confName !== geo.i.name,
        diffFromPersisted: false
      };
    }

    // 4) 回退主屏
    if (primary) {
      return {
        status: 'fallback_primary',
        selectedName: primary.name,
        warning: `原屏幕不在了，已改用主屏（${primary.name}），并同步写入实际配置。`,
        confName,
        confChanged: confName !== primary.name,
        diffFromPersisted: false
      };
    }
  }

  // 5) 无 conf、无持久化：默认主屏。conf 为空与解析结果不同，按「不同才写」规则由调用方对齐写回一次。
  if (primary) {
    return { status: 'default_primary', selectedName: primary.name, warning: '', confName, confChanged: confName !== primary.name, diffFromPersisted };
  }
  return { status: 'no_display', selectedName: '', warning: '没有枚举到任何物理屏幕。', confName, confChanged: false, diffFromPersisted };
}

/** 组装本次改动的 4 个键：output_name + 三个连带 no_operation（调用方再与 conf 全量键合并后整体提交）。 */
function buildSavePatch(item) {
  return { output_name: item.name, ...ADAPT_PATCH };
}

/** 持久化记录（防编号漂移），含等比推荐请求分辨率。 */
function buildPersistedRecord(item) {
  return {
    device_id: item.device_id || '',
    name: item.name,
    friendly: item.friendly || '',
    width: item.width || 0,
    height: item.height || 0,
    freq: item.freq || 0,
    x: item.x || 0,
    y: item.y || 0,
    primary: !!item.primary,
    recommended: computeStreamMode(item.width, item.height),
    savedAt: Date.now()
  };
}

module.exports = {
  ADAPT_PATCH,
  parseCoreDevices,
  electronScreens,
  win32Displays,
  mergeWin32,
  mergeDisplays,
  readConf,
  readConfMap,
  computeStreamMode,
  resolveSelection,
  buildSavePatch,
  buildPersistedRecord
};
