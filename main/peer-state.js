'use strict';

/**
 * 0.2-28：配对状态（peerUuid / revoked）的纯逻辑层。
 *
 * 这一层不碰 electron、不碰 fs、不碰网络，只吃普通对象、吐普通对象，
 * 目的是让「哪个值能写、什么时候必须清」这几条规则能被单测钉死
 * （见 main/peerstate-selftest.js）。
 *
 * ── 两个字段的语义（一句话版） ──────────────────────────────────
 *   peerUuid：对端证书在**本机信任名单**里的 uuid。只说本机自己的命名空间；
 *             对方给「本机证书」分配的 uuid 属于另一套命名空间，写进来就是错值。
 *   revoked ：只能表示「当前态」，不是永久墓碑。任何一次明确的正面证据
 *             （串流成功 / peercheck enabled=true / 时间衰减）都要能覆盖它。
 *
 * ── 铁律（改这一层之前先读一遍） ─────────────────────────────────
 *   除非主机明确拒绝（401/403、enabled=false），任何状态字段都不允许让用户连不上。
 *   404 / 超时 / 不明形态一律只算「不知道」：不动字段、不阻断。
 */

/** revoked 的时间衰减窗口：超过这个时长没有被再次确认，就降级成 unknown。
 *  写成常量，以后要调只改这一行（单测也引用它，不另抄一份数字）。 */
const REVOKED_TTL_MS = 10 * 60 * 1000;

/** 主机没有 peercheck 接口（404）时唯一允许打的一行日志，措辞固定，验收按这行抓。 */
const PEERCHECK_MISSING_LOG = '主机无 peercheck 接口，无法确认对端状态，按可用处理';

/** uuid 比较统一走大写去空白：核心的 uuid 大小写写法历史上有过两种。 */
function ukey(v) {
  return String(v || '').trim().toUpperCase();
}

/** 证书正文归一：去 PEM 头尾和所有空白，只留 base64 正文小写。
 *  用来「按证书认人」——uuid 是各机器自己分配的，只有证书正文才跨机器可比。 */
function certBody(pem) {
  const s = String(pem || '');
  if (!s.includes('BEGIN CERTIFICATE')) return '';
  return s.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '').toLowerCase();
}

/**
 * 本机自己的 uuid 集合。三个来源都要收：
 *   1) 本机客户端身份 id（client.uid）
 *   2) 本机被控端 uniqueid（sunshine_state.json 的 root.uniqueid）
 *   3) 本机 client.crt 在**自家信任名单**里那条记录的 uuid（自配对留下的自条目）
 * 任何落进这个集合的值都不能当对端的 peerUuid。
 */
function selfUuids({ clientUid, hostUniqueId, selfCertUuids } = {}) {
  const set = new Set();
  const add = (v) => {
    const k = ukey(v);
    if (k) set.add(k);
  };
  add(clientUid);
  add(hostUniqueId);
  for (const u of selfCertUuids || []) add(u);
  return set;
}

const LOCAL_HOST_NAMES = new Set(['127.0.0.1', 'localhost', '::1', '0:0:0:0:0:0:0:1']);

/** host 是否指向本机：回环名字 / 127.0.0.0/8，或本机网卡地址之一。 */
function isLocalHost(host, localAddrs = []) {
  const h = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (LOCAL_HOST_NAMES.has(h) || /^127\./.test(h)) return true;
  return (localAddrs || []).some((a) => String(a || '').trim().toLowerCase() === h);
}

/**
 * 0.9-C3：同机自配对允许落进卡片的 peerUuid 集合。
 * 只收「本机被控端给本机 client.crt 登记的那条自条目 uuid」和「本机被控端 uniqueid」。
 * 本机客户端身份 id（client.uid）不在里面——它不是对端命名空间的值。
 */
function selfPairUuids({ hostUniqueId, selfCertUuids } = {}) {
  const set = new Set();
  const add = (v) => {
    const k = ukey(v);
    if (k) set.add(k);
  };
  add(hostUniqueId);
  for (const u of selfCertUuids || []) add(u);
  return set;
}

/**
 * 0.9-C3：这张卡是不是合法的「同机自配对」——
 *   1) host 指向本机；
 *   2) peerUuid 落在 selfPairSet（本机被控端自己的身份条目）；
 *   3) 卡上记了 certFp 时必须等于本机身份证书指纹（对端证书就是本机 client.crt）；没记指纹时只按 1+2 认。
 * 跨机卡（host 不指向本机）或指向 127.0.0.1 但证书不是本机身份的一律返回 false，照旧判错。
 */
function isSelfPairedPeer(dev, selfPairSet, { localAddrs, localCertFp } = {}) {
  if (!dev || !selfPairSet || !selfPairSet.size) return false;
  if (!isLocalHost(dev.host, localAddrs)) return false;
  const v = ukey(dev.peerUuid);
  if (!v || !selfPairSet.has(v)) return false;
  const fp = String(dev.certFp || '').trim().toLowerCase();
  if (fp) {
    const mine = String(localCertFp || '').trim().toLowerCase();
    if (!mine || fp !== mine) return false;
  }
  return true;
}

/**
 * 决定卡片该写哪个 peerUuid。
 * 只接受「对端证书在本机信任名单里的 uuid」：优先 importClient 的返回值，
 * 其次按证书正文在本机名单里反查的结果。本机自己的 uuid 一律丢掉（宁可留空）。
 * 0.9-C3 例外：同机自配对（sameMachine=true，对端证书就是本机身份）时，
 * 本机被控端给本机证书登记的自条目 uuid（selfPairSet 内）是合法值，放行。
 * 留空是安全的：空值不参与「证书不在名单」的吊销判定，删除设备也还有 name/ip 兜底。
 */
function pickPeerUuid({ importedUuid, resolvedUuid, selfSet, selfPairSet, sameMachine = false } = {}) {
  for (const cand of [importedUuid, resolvedUuid]) {
    const v = String(cand || '').trim().slice(0, 64);
    if (!v) continue;
    if (selfSet && selfSet.has(ukey(v))) {
      if (sameMachine && selfPairSet && selfPairSet.has(ukey(v))) return v;
      continue;
    }
    return v;
  }
  return '';
}

/**
 * 落盘前的 patch 消毒（devices:add / devices:update 的唯一入口）。
 * 目的只有一个：错的/空的值不许把已有的正确值擦掉。
 * ctx 可选：{ selfPairSet, localAddrs, localCertFp }，用于放行同机自配对的合法自条目 uuid。
 * 返回 { patch, dropped }，dropped 里带原因，调用方负责写日志。
 */
function sanitizePeerUuidPatch(patch, existing, selfSet, ctx = {}) {
  const out = { ...(patch && typeof patch === 'object' ? patch : {}) };
  const dropped = [];
  if (!('peerUuid' in out)) return { patch: out, dropped };

  const incoming = String(out.peerUuid || '').trim();
  const current = String((existing && existing.peerUuid) || '').trim();
  const hostForCheck = out.host !== undefined ? out.host : (existing && existing.host);
  const certFpForCheck = out.certFp !== undefined ? out.certFp : (existing && existing.certFp);
  const incomingIsSelf = !!incoming && !!selfSet && selfSet.has(ukey(incoming));
  const incomingIsLegitSelfPair = incomingIsSelf &&
    isSelfPairedPeer({ host: hostForCheck, certFp: certFpForCheck, peerUuid: incoming }, ctx.selfPairSet, ctx);
  const currentIsSelfPair = !!current && !!selfSet && selfSet.has(ukey(current)) &&
    isSelfPairedPeer({ host: existing && existing.host, certFp: existing && existing.certFp, peerUuid: current }, ctx.selfPairSet, ctx);
  const currentIsGood = !!current && (!(selfSet && selfSet.has(ukey(current))) || currentIsSelfPair);

  if (incomingIsSelf && !incomingIsLegitSelfPair) {
    // 本机自己的 uuid 永远不许落进卡片（这就是 T2.1 要堵的那条路）
    dropped.push('self_uuid');
    if (currentIsGood) delete out.peerUuid;
    else out.peerUuid = '';
    return { patch: out, dropped };
  }
  if (!incoming) {
    // 空串：只在「本来就没有正确值」时才落，否则保留现有的正确值
    if (currentIsGood) {
      dropped.push('empty_keep_existing');
      delete out.peerUuid;
    } else {
      dropped.push('empty');
      out.peerUuid = '';
    }
    return { patch: out, dropped };
  }
  if (ukey(incoming) === ukey(current)) delete out.peerUuid;
  return { patch: out, dropped };
}

/**
 * 启动迁移：卡片上已经是错值的，置空。
 * 只处理「明显错误」这一种：peerUuid 等于本机自己的 uuid，且不是同机自配对（0.9-C3 放行）。
 * 0.9-C3：不再写 needsRepair 脏标记（只写不读、没有可见归宿），跨机错值只置空 peerUuid。
 * 置空不等于锁定——卡片仍是已配对、仍能起流、仍能走正常配对流程把值重新填回来。
 */
function migratePeerUuid(dev, selfSet, ctx = {}) {
  const v = String((dev && dev.peerUuid) || '').trim();
  if (!v) return null;
  if (!(selfSet && selfSet.has(ukey(v)))) return null;
  if (isSelfPairedPeer(dev, ctx.selfPairSet, ctx)) return null;
  return { patch: { peerUuid: '' }, reason: 'peerUuid_is_self_uuid', from: v };
}

/** 一次探活 / 一次会话结果 → 四档之一。 */
function classifyPeer(r, pathName) {
  if (!r || r.reached === false) return 'offline';
  // 免鉴权端点：任何已到达的响应都只能算 unknown，禁止用它清/写 revoked
  if (pathName === '/serverinfo') return 'unknown';
  const refused = r.status === 401 || r.status === 403 || r.xmlStatus === 401 || r.xmlStatus === 403;
  if (refused) return 'revoked';
  if (r.status === 200 || r.xmlStatus === 200) {
    // peercheck 明确回 enabled=false 也算「主机明确拒绝」
    if (r.json && typeof r.json === 'object' && r.json.enabled === false) return 'revoked';
    return 'ok';
  }
  return 'unknown';
}

/** 主机没有 peercheck 接口：404 且连接是通的（不是断网）。 */
function isPeercheckMissing(r) {
  return !!(r && r.reached !== false && (r.status === 404 || r.xmlStatus === 404));
}

/** 期望状态 vs 卡片现状 → 要落盘的 patch。空对象 = 不动字段（也不写盘）。 */
function verdictPatch(dev, kind, now) {
  const ts = Number(now) || Date.now();
  if (kind === 'revoked') {
    if (!dev || !dev.revoked) return { revoked: true, revokedAt: ts };
    // 已经是 revoked：只把确认时间往后推，避免「真被删了反而因超时被降级」
    const age = ts - (Number(dev.revokedAt) || 0);
    return age > REVOKED_TTL_MS / 2 ? { revokedAt: ts } : {};
  }
  if (kind !== 'ok') return {};
  if (!dev || !dev.revoked) return {};
  return { revoked: false, revokedAt: 0 };
}

/** 时间衰减判定：revoked 是「当前态」，没时间戳或已超时就不再算数。 */
function shouldDecay(dev, now) {
  if (!dev || !dev.revoked) return false;
  const t = Number(dev.revokedAt) || 0;
  if (!t) return true; // 没有本次确认时间 = 不是当前态（老配置、手工改的、墓碑）
  return Number(now) - t > REVOKED_TTL_MS;
}

/* ---------- 三条清除路径：各自一个薄函数，函数名就是证据 ---------- */

/** a) 串流成功（/launch OK 或收到首帧）。只在卡片确实是 revoked 时才动字段。 */
function clearByStream(dev, now) {
  const patch = verdictPatch(dev, 'ok', now);
  return Object.keys(patch).length ? { patch, reason: 'stream_ok' } : null;
}

/** b) 主机 peercheck 明确回 enabled=true。 */
function clearByPeercheck(dev, now) {
  const patch = verdictPatch(dev, 'ok', now);
  return Object.keys(patch).length ? { patch, reason: 'peercheck_enabled' } : null;
}

/** c) 时间衰减：超过 REVOKED_TTL_MS 没被再次确认 → 降级 unknown，只提示不阻断。 */
function clearByDecay(dev, now) {
  if (!shouldDecay(dev, now)) return null;
  return { patch: { revoked: false, revokedAt: 0 }, reason: 'decay_ttl' };
}

module.exports = {
  REVOKED_TTL_MS,
  PEERCHECK_MISSING_LOG,
  ukey,
  certBody,
  isLocalHost,
  selfUuids,
  selfPairUuids,
  isSelfPairedPeer,
  pickPeerUuid,
  sanitizePeerUuidPatch,
  migratePeerUuid,
  classifyPeer,
  isPeercheckMissing,
  verdictPatch,
  shouldDecay,
  clearByStream,
  clearByPeercheck,
  clearByDecay
};