'use strict';

/**
 * 本机地址枚举 + 「这个地址该不该给用户抄」的判断。
 *
 * 硬约束（任务卡任务 3）：装了 EasyTier / VPN 的机器上，引导页绝不能默认显示 10.126.x.x——
 * 用户会照抄，然后连不上。所以这里把地址分成两类：局域网（physical）和虚拟网卡（virtual），
 * 默认只高亮前者。
 *
 * 0.1.3：枚举从 spawnSync 改成 execFile 异步，并且整份结果缓存 5 分钟。
 * 以前每次刷新都要同步起两个 powershell（各 ~400 ms），主进程被卡住，界面跟着无响应。
 */

const { execFile } = require('node:child_process');

const VIRTUAL_HINT = /EasyTier|VPN|TAP|TUN|WireGuard|ZeroTier|Tailscale|Hyper-?V|VMware|VirtualBox|WSL|Radmin|Hamachi|Npcap|Loopback|虚拟/i;

/** 地址缓存：网卡地址不会几分钟变一次，5 分钟刷一次足够（需要立即刷新时传 force）。 */
const CACHE_MS = 5 * 60 * 1000;
let cache = { at: 0, list: null };
let inflight = null;

function psJson(cmd) {
  const wrapped = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ${cmd}`;
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', wrapped],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (_err, stdout) => {
        const out = (stdout || '').trim();
        if (!out) return resolve(null);
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve(null);
        }
      }
    );
  });
}

function isPrivateV4(ip) {
  const p = ip.split('.').map(Number);
  if (p[0] === 10) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  return false;
}

function isCgnat(ip) {
  const p = ip.split('.').map(Number);
  return p[0] === 100 && p[1] >= 64 && p[1] <= 127;
}

async function scanAddresses() {
  const [data, adapters] = await Promise.all([
    psJson(
      'Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne "127.0.0.1" } | ' +
        'Select-Object IPAddress,PrefixLength,InterfaceIndex,InterfaceAlias | ConvertTo-Json -Compress'
    ),
    psJson('Get-NetAdapter | Select-Object ifIndex,Name,InterfaceDescription,Status,Virtual | ConvertTo-Json -Compress')
  ]);
  if (!data) return [];

  const rows = Array.isArray(data) ? data : [data];
  const ad = adapters || [];
  const adRows = Array.isArray(ad) ? ad : [ad];
  const byIndex = new Map(adRows.map((a) => [a.ifIndex, a]));

  const result = [];
  for (const r of rows) {
    const ip = String(r.IPAddress || '');
    if (!ip) continue;
    if (ip.startsWith('169.254.')) continue; // APIPA 链路本地地址，抄了也连不上
    const a = byIndex.get(r.InterfaceIndex) || {};
    const label = `${r.InterfaceAlias || ''} ${a.InterfaceDescription || ''}`;
    let virtual = !!a.Virtual;
    let reason = virtual ? '虚拟适配器' : '';
    if (!virtual && VIRTUAL_HINT.test(label)) {
      virtual = true;
      reason = '适配器名像虚拟网卡';
    }
    if (!virtual && isCgnat(ip)) {
      virtual = true;
      reason = '100.64/10 运营商级 NAT 段（通常是组网工具）';
    }
    if (!virtual && !isPrivateV4(ip)) {
      // 公网地址：能连但不建议当默认（多为 PPPoE / 直连公网）
      reason = '不是私有网段';
    }
    result.push({
      ip,
      prefix: r.PrefixLength,
      ifIndex: r.InterfaceIndex,
      alias: r.InterfaceAlias || '',
      description: a.InterfaceDescription || '',
      status: a.Status || '',
      virtual,
      reason
    });
  }

  // 排序：局域网优先，且 192.168 排在 10.x 前面
  const score = (x) => (x.virtual ? 100 : 0) + (x.ip.startsWith('192.168.') ? 0 : x.ip.startsWith('10.') ? 1 : 2);
  result.sort((x, y) => score(x) - score(y));
  return result;
}

/**
 * 返回 [{ ip, prefix, ifIndex, alias, description, virtual, reason }]
 * virtual=true 的默认折叠，physical 的默认选中（优先 192.168.*）。
 * 5 分钟内直接给缓存；force=true 强制重扫。同一时刻只跑一次扫描，其它调用共用它。
 */
async function listAddresses({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.list && now - cache.at < CACHE_MS) return cache.list;
  if (inflight) return inflight;
  inflight = scanAddresses()
    .then((list) => {
      // 扫失败（powershell 起不来）不覆盖旧缓存，留上一份还能用
      if (list && list.length) cache = { at: Date.now(), list };
      return list;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** 引导页默认选中的那个地址：第一块非虚拟的私有地址。 */
function primaryAddress(list) {
  const rows = Array.isArray(list) ? list : [];
  return rows.find((x) => !x.virtual && isPrivateV4(x.ip)) || rows.find((x) => !x.virtual) || null;
}

/** 网卡变动（插拔网线 / 连上 EasyTier）后主动作废缓存。 */
function invalidateAddressCache() {
  cache = { at: 0, list: null };
}

module.exports = { listAddresses, primaryAddress, isPrivateV4, invalidateAddressCache };