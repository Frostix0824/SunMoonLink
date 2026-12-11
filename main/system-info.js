'use strict';

/**
 * 0.2-10 本机硬件信息（只读）。
 *
 * 背景：界面上「本机」的名字 / 系统 / 显卡 / 屏幕原来是写死在 app/index.html 里的开发机信息
 * （FROSTIX-R9000P、RTX 4060 Laptop、2560×1600·165Hz），换台机器照样显示，用户会照着抄。
 * 现在统一由主进程取真值，渲染层只负责显示；取不到就给空值，界面显示「—」，不再写死默认值。
 *
 * 取值来源（每条都对得上，验收文档里逐条列）：
 *   - 名称：COMPUTERNAME 环境变量（保留大小写，如 FROSTIX），退回 os.hostname()
 *   - 系统：注册表 HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion 的 ProductName + 版本号 os.release()；
 *           build ≥ 22000 时 ProductName 里的 Windows 10 要改成 Windows 11（微软这套注册表值不跟着改）
 *   - 显卡：Win32_VideoController（WMI）。只留 PCI 设备，Zako / GameViewer / Virtual Display
 *           这类 ROOT\DISPLAY 虚拟适配器不参与展示、也不生成编码器选项；
 *           厂商按 PNPDeviceID 的 VEN_ 号判定（10DE=NVIDIA / 1002=AMD / 8086=Intel），驱动改名前缀也不影响
 *   - 屏幕：优先 0.2-06 已接的 display_devices（/api/config，给名字/主屏标记），
 *           分辨率/刷新率一律走 EnumDisplaySettings 物理模式；display_devices 不给刷新率时
 *           按 宽×高 + 主屏标记 回填；服务没起时只用 EnumDisplaySettings。
 *           不用 BrowserWindow / Electron screen 的尺寸（150% 缩放下会取整成 2561×1601）
 *   - CPU：Win32_Processor Name（原样显示，不截断）
 *   - 局域网 IP：os.networkInterfaces() 的非回环 IPv4（界面上「网络」一行不再写死假 IP）
 *
 * 性能：WMI 有几十毫秒开销，PowerShell 冷启动更贵；全部结果进程内缓存，只在打开页面时查一次，
 * 不进任何轮询。界面点「刷新」时带 refresh:true 才重查。
 */

const os = require('node:os');
const { execFileSync } = require('node:child_process');
const displays = require('./host/displays');

const PS_TIMEOUT = 15000;

/** 一次 PowerShell 取系统版本 + CPU + 显卡（合成一次调用，省一次冷启动） */
const PS_SYSINFO = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$cv = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
$gpus = @()
foreach($g in @(Get-CimInstance Win32_VideoController)){
  $gpus += [pscustomobject]@{ name = [string]$g.Name; pnp = [string]$g.PNPDeviceID; compat = [string]$g.AdapterCompatibility }
}
$cpu = ''
foreach($c in @(Get-CimInstance Win32_Processor)){ $cpu = [string]$c.Name; break }
$out = [pscustomobject]@{ product = [string]$cv.ProductName; build = [string]$cv.CurrentBuildNumber; cpu = $cpu; gpus = $gpus }
$out | ConvertTo-Json -Depth 5 -Compress
`;

let cache = null;

function runPowershell(script) {
  try {
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', b64], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: PS_TIMEOUT,
      maxBuffer: 4 * 1024 * 1024
    });
  } catch {
    return '';
  }
}

/** 从可能夹着杂音的 stdout 里抠出第一个 JSON 对象 */
function parseJsonObject(text) {
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function readSystemFacts() {
  const j = parseJsonObject(runPowershell(PS_SYSINFO)) || {};
  const rawGpus = Array.isArray(j.gpus) ? j.gpus : (j.gpus ? [j.gpus] : []);
  return {
    product: String(j.product || '').trim(),
    build: String(j.build || '').trim(),
    cpu: String(j.cpu || '').replace(/\s+/g, ' ').trim(),
    gpus: rawGpus
      .map((g) => ({
        name: String((g && g.name) || '').replace(/\s+/g, ' ').trim(),
        pnp: String((g && g.pnp) || '').trim(),
        compat: String((g && g.compat) || '').trim()
      }))
      .filter((g) => g.name)
  };
}

/** 厂商判定：PNPDeviceID 的 VEN_ 号最可靠（驱动改名、中文名都不影响）；拿不到再看名字关键字 */
function vendorOf(name, pnp) {
  const p = String(pnp || '').toUpperCase();
  if (p.indexOf('VEN_10DE') >= 0) return 'nvidia';
  if (p.indexOf('VEN_1002') >= 0 || p.indexOf('VEN_1022') >= 0) return 'amd';
  if (p.indexOf('VEN_8086') >= 0) return 'intel';
  const n = String(name || '').toLowerCase();
  if (n.indexOf('nvidia') >= 0 || n.indexOf('geforce') >= 0 || n.indexOf('quadro') >= 0 || n.indexOf('rtx') >= 0) return 'nvidia';
  if (n.indexOf('amd') >= 0 || n.indexOf('radeon') >= 0 || n.indexOf('ati ') >= 0) return 'amd';
  if (n.indexOf('intel') >= 0) return 'intel';
  return 'other';
}

const ENCODER_OF = { nvidia: 'NVENC', amd: 'AMF', intel: 'QSV' };

/** 虚拟 / 软件适配器不参与展示：ROOT\ 开头的都是假显示设备（Zako、GameViewer、虚拟屏驱动等） */
function isVirtualGpu(g) {
  const pnp = String(g.pnp || '').toUpperCase();
  const name = String(g.name || '');
  if (pnp && pnp.indexOf('PCI\\') !== 0) return true;
  if (/virtual|basic display|基本显示|indirect|remote|parsec|zako|gameviewer|idd/i.test(name)) return true;
  return false;
}

function buildGpus(rawGpus) {
  const real = rawGpus.filter((g) => !isVirtualGpu(g));
  // 全被过滤掉（极端机器）就退回原样列出，宁可在界面上看到怪名字，也不要显示「—」
  const list = real.length ? real : rawGpus;
  return list.map((g) => {
    const vendor = vendorOf(g.name, g.pnp);
    return { name: g.name, vendor, encoder: ENCODER_OF[vendor] || '' };
  });
}

const WIN_PRODUCT_MAP = [
  ['Pro for Workstations', '专业工作站版'],
  ['Enterprise LTSC', '企业版 LTSC'],
  ['Enterprise', '企业版'],
  ['Education', '教育版'],
  ['Pro', '专业版'],
  ['Home', '家庭版'],
  ['SE', 'SE 版']
];

/** ProductName + 版本号 → 界面上那一行；build ≥ 22000 视为 Windows 11 */
function buildOsName(product, build) {
  let name = String(product || '').trim();
  if (!name) return '—';
  const b = Number(build) || Number(os.release().split('.')[2]) || 0;
  if (b >= 22000) name = name.replace(/^Windows 10/i, 'Windows 11');
  for (const [en, cn] of WIN_PRODUCT_MAP) {
    if (new RegExp(`${en}$`).test(name)) {
      name = name.replace(new RegExp(`${en}$`), cn);
      break;
    }
  }
  const ver = os.release();
  return ver ? `${name} · ${ver}` : name;
}

/**
 * 屏幕：宽度/高度/刷新率只认 EnumDisplaySettings（物理模式，不受 DPI 缩放影响）。
 * display_devices 能拿到时用它的名字/主屏标记（\\.\DISPLAYx），拿不到就只用 EnumDisplaySettings。
 * Electron screen 只用来认「内置屏」和型号名；它的坐标/尺寸是 DIP（150% 缩放下对不上物理像素），
 * 所以按主屏标记 + 宽高比 + 面积配对，不按坐标精确匹配。
 */
function pairElectronScreens(items, electronScreens) {
  const used = new Set();
  const map = new Map();
  const restE = () => electronScreens.filter((s) => !used.has(s.electronId));
  for (const it of items) {
    if (!it.primary) continue;
    const s = restE().find((e) => e.primary);
    if (s) { used.add(s.electronId); map.set(it, s); }
  }
  const restI = items.filter((it) => !map.has(it));
  const cands = restE();
  for (const it of restI) {
    const w = Number(it.width) || 0;
    const h = Number(it.height) || 0;
    if (!w || !h) continue;
    // 宽高比最接近且面积差最小的一对（同一台机器两块屏型号常常一样，靠这个区分不了，
    // 那就按顺序配对——顺序只影响显示名，不影响分辨率/刷新率）
    let best = null;
    for (const e of cands) {
      if (used.has(e.electronId) || !e.width || !e.height) continue;
      const ar = Math.abs((w / h) - (e.width / e.height));
      const area = Math.abs((w * h) - (e.width * e.height)) / (w * h);
      const score = ar * 10 + area;
      if (!best || score < best.score) best = { e, score };
    }
    if (best) { used.add(best.e.electronId); map.set(it, best.e); }
  }
  return map;
}

function buildScreens(items, electronScreens, w32) {
  const eMap = pairElectronScreens(items, electronScreens);
  const pool = (w32 || []).slice();
  const sorted = items.slice().sort((a, b) => (Number(a.x) - Number(b.x)) || (Number(a.y) - Number(b.y)));
  return sorted.map((it, i) => {
    const w = Number(it.width) || 0;
    const h = Number(it.height) || 0;
    let freq = Number(it.freq) || 0;
    if (freq <= 1 && pool.length && w && h) {
      // display_devices 只给分辨率、不给刷新率时，用 EnumDisplaySettings 补。
      // 先按 宽×高 + 主屏标记 找；EnumDisplaySettings 在 150% 缩放下会被 DPI 虚拟化成
      // 1920×1080 之类，所以再按「宽高比相同 + 主屏标记相同」兜底（同一块屏只能用一次）
      const ar = w / h;
      let j = pool.findIndex((o) => Number(o.width) === w && Number(o.height) === h && (!!o.primary === !!it.primary));
      if (j < 0) j = pool.findIndex((o) => Number(o.width) === w && Number(o.height) === h);
      if (j < 0) j = pool.findIndex((o) => {
        const ow = Number(o.width) || 0; const oh = Number(o.height) || 0;
        return ow && oh && Math.abs((ow / oh) - ar) < 0.005 && (!!o.primary === !!it.primary);
      });
      if (j >= 0) { freq = Number(pool[j].freq) || 0; pool.splice(j, 1); }
    }
    const e = eMap.get(it) || null;
    let label = '';
    if (e && e.internal) label = '内置屏幕';
    else if (e && e.label && e.label.indexOf('\\') !== 0) label = e.label.trim();
    if (!label) label = `屏幕 ${i + 1}`;
    let detail = '物理显示器';
    if (w && h) detail += ` · ${w}×${h}`;
    if (freq > 1) detail += ` · ${freq}Hz`;
    return { n: label, d: detail, w, h, freq, primary: !!it.primary, internal: !!(e && e.internal) };
  });
}

function buildIps() {
  const out = [];
  try {
    const nics = os.networkInterfaces() || {};
    for (const key of Object.keys(nics)) {
      for (const a of nics[key] || []) {
        if (!a || a.internal || a.family !== 'IPv4') continue;
        if (/^169\.254\./.test(a.address)) continue;
        if (out.indexOf(a.address) < 0) out.push(a.address);
      }
    }
  } catch { /* 拿不到就返回空 */ }
  // 局域网常见网段排前面（192.168 / 10 / 172），其余（如组网虚拟网卡）排后面
  const rank = (ip) => (/^192\.168\./.test(ip) ? 0 : (/^(10|172)\./.test(ip) ? 1 : 2));
  return out.sort((a, b) => (rank(a) - rank(b)) || a.localeCompare(b));
}

async function collect(hostManager) {
  const facts = readSystemFacts();
  let screens = [];
  let screensSource = '';
  const electronScreens = displays.electronScreens();
  // EnumDisplaySettings 一定先跑一遍：display_devices 有时只给分辨率不给刷新率，用它补
  const w32 = displays.win32Displays();

  let items = [];
  if (hostManager && typeof hostManager.enumerateDisplayItems === 'function') {
    try {
      const r = await hostManager.enumerateDisplayItems();
      if (r && !r.serviceDown && Array.isArray(r.items) && r.items.length) {
        items = r.items;
        screensSource = 'display_devices + EnumDisplaySettings(win32)';
      }
    } catch { /* 服务没起 / 接口不通：走下面的直连枚举 */ }
  }
  if (!items.length) {
    if (w32.length) {
      items = w32.map((o) => ({
        name: o.name, primary: !!o.primary, width: o.width, height: o.height,
        freq: o.freq, x: o.x, y: o.y
      }));
      screensSource = 'EnumDisplaySettings';
    }
  }
  if (items.length) screens = buildScreens(items, electronScreens, w32);

  const gpus = buildGpus(facts.gpus);

  return {
    ok: true,
    name: process.env.COMPUTERNAME || os.hostname() || '—',
    os: buildOsName(facts.product, facts.build),
    cpu: facts.cpu || '—',
    gpus,
    screens,
    ips: buildIps(),
    version: '',
    sources: {
      name: 'COMPUTERNAME / os.hostname',
      os: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion ProductName + os.release()',
      cpu: 'Win32_Processor',
      gpu: 'Win32_VideoController(WMI) + PNPDeviceID VEN_ 判定',
      screens: screensSource || '（未枚举到屏幕）'
    }
  };
}

/**
 * 带缓存的取值入口。refresh=true 才重查（界面点刷新用），其余一律吃缓存。
 * version 由调用方传入（app.getVersion()），不在这里 require('electron')，便于单独测。
 */
async function get(opts = {}) {
  const hostManager = opts.hostManager || null;
  const version = String(opts.version || '');
  if (!cache || opts.refresh) {
    cache = collect(hostManager);
    cache = cache.catch((e) => ({
      ok: false,
      error: String((e && e.message) || e),
      name: process.env.COMPUTERNAME || os.hostname() || '—',
      os: '—', cpu: '—', gpus: [], screens: [], ips: buildIps(), sources: {}
    }));
  }
  const r = await cache;
  return { ...r, version };
}

function clearCache() {
  cache = null;
}

module.exports = { get, clearCache, buildOsName, buildScreens, buildGpus, vendorOf };
