'use strict';

/**
 * 0.2-28：配对状态健壮性（peerUuid / revoked）单测。
 * 跑法：node main/peerstate-selftest.js
 *
 * 四组：
 *   1) 清除路径 a —— 串流成功（/launch OK / 首帧）
 *   2) 清除路径 b —— peercheck 明确 enabled=true
 *   3) 清除路径 c —— 时间衰减（常量 REVOKED_TTL_MS）
 *   4) peerUuid 错值迁移 + 落盘消毒
 *   5) 配置层字段落盘读回（needsRepair 已废弃）
 *   6) 0.9-C3 同机自配对豁免、跨机照旧判错
 * 只跑纯函数（main/peer-state.js），不碰 electron、不碰网络、不动真配置。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ps = require('./peer-state');
const { createConfigStore } = require('./config');

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`); }
  else { fail += 1; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}

const NOW = 1765000000000; // 固定时间轴，断言不依赖机器时钟
const SELF = 'C948B0C0-D1B4-442D-95A2-961922FBAFDC';
const PEER = 'EDF9836B-38AB-4926-B044-5F7239568939';

/* ---------- 1. 清除路径 a：串流成功 ---------- */
console.log('--- 1. 清除路径 a：串流成功（/launch OK 或首帧） ---');
{
  const revokedDev = { id: 'd1', revoked: true, revokedAt: NOW - 60 * 1000 };
  const r = ps.clearByStream(revokedDev, NOW);
  check('1a revoked=true 的卡片被清成 false', !!r && r.patch.revoked === false && r.patch.revokedAt === 0, JSON.stringify(r));
  check('1b 清除原因标成 stream_ok', !!r && r.reason === 'stream_ok');

  const clean = { id: 'd1', revoked: false, revokedAt: 0 };
  check('1c 本来就没 revoked：不写盘（空 patch）', ps.clearByStream(clean, NOW) === null);

  // 串流成功也要能把「已超时但还没扫描到」的卡片一次清干净，不需要先走衰减
  const stale = { id: 'd1', revoked: true, revokedAt: NOW - ps.REVOKED_TTL_MS - 1 };
  check('1d 超时卡片被串流成功直接清掉', !!ps.clearByStream(stale, NOW));

  // unknown（404/超时/网络错误）不允许碰字段
  check('1e verdictPatch(kind=unknown) 返回空 patch', Object.keys(ps.verdictPatch(revokedDev, 'unknown', NOW)).length === 0);
  check('1f verdictPatch(kind=offline) 返回空 patch', Object.keys(ps.verdictPatch(revokedDev, 'offline', NOW)).length === 0);
}

/* ---------- 2. 清除路径 b：peercheck enabled=true ---------- */
console.log('\n--- 2. 清除路径 b：主机 peercheck 明确 enabled=true ---');
{
  const dev = { id: 'd2', revoked: true, revokedAt: NOW - 5 * 60 * 1000 };
  const r = ps.clearByPeercheck(dev, NOW);
  check('2a enabled=true → 清 revoked', !!r && r.patch.revoked === false && r.reason === 'peercheck_enabled');

  const okRes = { reached: true, status: 200, xmlStatus: 200, json: { status: true, enabled: true } };
  check('2b peercheck 200 + enabled=true 判 ok', ps.classifyPeer(okRes, '/sml/peercheck') === 'ok');

  const disabled = { reached: true, status: 200, xmlStatus: 200, json: { status: true, enabled: false } };
  check('2c peercheck 200 + enabled=false 判 revoked（主机明确拒绝）', ps.classifyPeer(disabled, '/sml/peercheck') === 'revoked');

  const forbidden = { reached: true, status: 403, xmlStatus: 403 };
  check('2d 403 判 revoked', ps.classifyPeer(forbidden, '/sml/peercheck') === 'revoked');

  // T2.3：404 只能算 unknown，且必须命中那行固定日志
  const missing = { reached: true, status: 404, xmlStatus: 404, text: '<root status_code="404"/>' };
  check('2e 404 判 unknown（不改字段、不阻断）', ps.classifyPeer(missing, '/sml/peercheck') === 'unknown');
  check('2f 404 被识别为「主机无 peercheck 接口」', ps.isPeercheckMissing(missing));
  check('2g 固定日志措辞', ps.PEERCHECK_MISSING_LOG === '主机无 peercheck 接口，无法确认对端状态，按可用处理', ps.PEERCHECK_MISSING_LOG);
  check('2h 404 落盘 patch 为空（一个字段都不动）', Object.keys(ps.verdictPatch(dev, ps.classifyPeer(missing, '/sml/peercheck'), NOW)).length === 0);

  const timeout = { reached: false, code: 'ETIMEDOUT' };
  check('2i 超时判 offline，不动字段', ps.classifyPeer(timeout, '/sml/peercheck') === 'offline');
  const serverinfo = { reached: true, status: 200, xmlStatus: 200, json: {} };
  check('2j /serverinfo 的 200 只能算 unknown（免鉴权，不能当证据）', ps.classifyPeer(serverinfo, '/serverinfo') === 'unknown');
}

/* ---------- 3. 清除路径 c：时间衰减 ---------- */
console.log('\n--- 3. 清除路径 c：时间衰减（REVOKED_TTL_MS） ---');
{
  check('3a TTL 常量是 10 分钟', ps.REVOKED_TTL_MS === 10 * 60 * 1000, String(ps.REVOKED_TTL_MS));

  const fresh = { id: 'd3', revoked: true, revokedAt: NOW - 9 * 60 * 1000 };
  check('3b 9 分钟前的确认：还留着（不降级）', ps.clearByDecay(fresh, NOW) === null && ps.shouldDecay(fresh, NOW) === false);

  const stale = { id: 'd3', revoked: true, revokedAt: NOW - 11 * 60 * 1000 };
  const r = ps.clearByDecay(stale, NOW);
  check('3c 11 分钟没再确认：降级 unknown', !!r && r.patch.revoked === false && r.reason === 'decay_ttl');

  const legacy = { id: 'd3', revoked: true, revokedAt: 0 };
  check('3d 没有 revokedAt（老配置/手改）：立刻降级', ps.shouldDecay(legacy, NOW) === true);

  const kept = { id: 'd3', revoked: true, revokedAt: NOW - 6 * 60 * 1000 };
  const again = ps.verdictPatch(kept, 'revoked', NOW);
  check('3e 真被删（403 一直来）：过了半程就推一次确认时间，不抖字段', Object.keys(again).length === 1 && again.revokedAt === NOW, JSON.stringify(again));
  const pushed = { id: 'd3', revoked: true, revokedAt: NOW - 20 * 1000 };
  check('3f 20 秒内重复确认：不写盘', Object.keys(ps.verdictPatch(pushed, 'revoked', NOW)).length === 0);
}

/* ---------- 4. peerUuid 错值迁移与落盘消毒 ---------- */
console.log('\n--- 4. peerUuid：错值迁移 + 落盘消毒 ---');
{
  const selfSet = ps.selfUuids({ clientUid: '34e5b3da5ed31716', hostUniqueId: 'E6FAB80A', selfCertUuids: [SELF] });
  check('4a 本机 uuid 集合收齐三个来源', selfSet.has(SELF) && selfSet.has('E6FAB80A') && selfSet.has('34E5B3DA5ED31716'));

  const bad = { id: 'd4', peerUuid: SELF, paired: true };
  const m = ps.migratePeerUuid(bad, selfSet);
  check('4b peerUuid == 本机 uuid（跨机卡）→ 置空，不再写 needsRepair', !!m && m.patch.peerUuid === '' && !('needsRepair' in m.patch), JSON.stringify(m));
  check('4c 迁移不动 paired（不锁死：仍能配对、仍能起流）', m && !('paired' in m.patch) && !('revoked' in m.patch));

  const good = { id: 'd4', peerUuid: 'EDF9836B-38AB-4926-B044-5F7239568939', paired: true };
  check('4d 正确值不动', ps.migratePeerUuid(good, selfSet) === null);
  check('4e 空值不动（空是「不知道」，不是错）', ps.migratePeerUuid({ id: 'd4', peerUuid: '' }, selfSet) === null);

  check('4f 写入时丢掉本机 uuid，退回按证书反查的值', ps.pickPeerUuid({ importedUuid: SELF, resolvedUuid: PEER, selfSet }) === PEER);
  check('4g 两个候选都是本机 uuid → 留空（宁可空也不写错）', ps.pickPeerUuid({ importedUuid: SELF, resolvedUuid: SELF, selfSet }) === '');
  check('4h 跨命名空间的 uuidOnPeer 永远不会被选', ps.pickPeerUuid({ importedUuid: '', resolvedUuid: '', selfSet }) === '');

  const existing = { id: 'd4', peerUuid: PEER };
  const s1 = ps.sanitizePeerUuidPatch({ peerUuid: SELF }, existing, selfSet);
  check('4i 渲染层传来本机 uuid：丢掉，保住已有正确值', !('peerUuid' in s1.patch) && s1.dropped.includes('self_uuid'), JSON.stringify(s1));
  const s2 = ps.sanitizePeerUuidPatch({ peerUuid: '' }, existing, selfSet);
  check('4j 渲染层传空串：不擦掉已有正确值', !('peerUuid' in s2.patch) && s2.dropped.includes('empty_keep_existing'), JSON.stringify(s2));
  const s3 = ps.sanitizePeerUuidPatch({ peerUuid: '' }, { id: 'd4', peerUuid: SELF }, selfSet);
  check('4k 已有值是错值：允许被置空', s3.patch.peerUuid === '');
  const s4 = ps.sanitizePeerUuidPatch({ peerUuid: PEER.toLowerCase() }, existing, selfSet);
  check('4l 大小写不同的同一个 uuid：认成同一个，不重复写', !('peerUuid' in s4.patch));
  const s5 = ps.sanitizePeerUuidPatch({ peerUuid: 'AAAABBBB-1111-2222-3333-444455556666' }, existing, selfSet);
  check('4m 正常新值原样放行', s5.patch.peerUuid === 'AAAABBBB-1111-2222-3333-444455556666');
}

/* ---------- 5. 配置层：新字段能落盘、能读回；needsRepair 已废弃 ---------- */
console.log('\n--- 5. 配置层：revokedAt 能落盘读回；needsRepair 读回丢弃 ---');
{
  const dir = path.join(os.tmpdir(), `sml-peerstate-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = createConfigStore(dir);
  store.addDevice({ name: '远程主机', host: '192.0.2.22', paired: true, peerUuid: PEER, revoked: true, revokedAt: NOW, needsRepair: true });
  const back = store.listDevices()[0];
  check('5a revokedAt 落盘读回', back.revokedAt === NOW, String(back.revokedAt));
  check('5b needsRepair 脏标记不再落盘（旧配置带进来的读回即丢）', !('needsRepair' in back));
  store.updateDevice(back.id, { revoked: false, revokedAt: 0, peerUuid: '' });
  const after = store.listDevices()[0];
  check('5c 清 revoked 时 revokedAt 一起归零', after.revoked === false && after.revokedAt === 0);
  check('5d peerUuid 置空后落盘就是空串', after.peerUuid === '');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* ---------- 6. 0.9-C3：同机自配对合法 peerUuid 放行，跨机照旧判错 ---------- */
console.log('\n--- 6. 同机自配对豁免（C3） ---');
{
  const MYFP = 'a'.repeat(64);
  const OTHERFP = 'b'.repeat(64);
  const SELF_PAIR_UUID = '75C3EB4C-0000-4000-8000-000000000001';
  const HOST_UID = '6B4708CF-1111-4222-8333-444444444444';
  const CLIENT_UID = '34e5b3da5ed31716';
  const selfSet = ps.selfUuids({ clientUid: CLIENT_UID, hostUniqueId: HOST_UID, selfCertUuids: [SELF_PAIR_UUID] });
  const selfPairSet = ps.selfPairUuids({ hostUniqueId: HOST_UID, selfCertUuids: [SELF_PAIR_UUID] });
  const ctx = { selfPairSet, localAddrs: ['192.168.31.178'], localCertFp: MYFP };

  check('6a isLocalHost 认回环与 localhost 与本机地址', ps.isLocalHost('127.0.0.1', ctx.localAddrs) && ps.isLocalHost('localhost', ctx.localAddrs) && ps.isLocalHost('::1', ctx.localAddrs) && ps.isLocalHost('192.168.31.178', ctx.localAddrs));
  check('6b isLocalHost 不认他机 IP', !ps.isLocalHost('192.168.31.200', ctx.localAddrs) && !ps.isLocalHost('', ctx.localAddrs));
  check('6c selfPairUuids 不收 client.uid', !selfPairSet.has(ps.ukey(CLIENT_UID)) && selfPairSet.has(ps.ukey(SELF_PAIR_UUID)) && selfPairSet.has(ps.ukey(HOST_UID)));

  const selfDev = { id: 's', host: '127.0.0.1', peerUuid: SELF_PAIR_UUID, certFp: MYFP, paired: true };
  check('6d 同机自配对卡（127.0.0.1 + 本机身份指纹 + 自条目 uuid）：迁移不清空', ps.migratePeerUuid(selfDev, selfSet, ctx) === null);
  check('6e 同机自配对卡（本机地址 + 无指纹老卡）：迁移放行', ps.migratePeerUuid({ id: 's', host: '192.168.31.178', peerUuid: SELF_PAIR_UUID, paired: true }, selfSet, ctx) === null);
  check('6f 同机自配对卡用被控端 uniqueid：迁移放行', ps.migratePeerUuid({ id: 's', host: '127.0.0.1', peerUuid: HOST_UID, certFp: MYFP, paired: true }, selfSet, ctx) === null);

  const crossDev = { id: 'x', host: '192.168.31.200', peerUuid: SELF_PAIR_UUID, certFp: MYFP, paired: true };
  check('6g 跨机卡即使 uuid 撞上本机自条目：照旧置空且不写 needsRepair', (() => { const r = ps.migratePeerUuid(crossDev, selfSet, ctx); return !!r && r.patch.peerUuid === '' && !('needsRepair' in r.patch); })());
  const wrongCertDev = { id: 'x', host: '127.0.0.1', peerUuid: SELF_PAIR_UUID, certFp: OTHERFP, paired: true };
  check('6h 127.0.0.1 但证书指纹不是本机身份：照旧置空', (() => { const r = ps.migratePeerUuid(wrongCertDev, selfSet, ctx); return !!r && r.patch.peerUuid === ''; })());
  const clientUidDev = { id: 'x', host: '127.0.0.1', peerUuid: CLIENT_UID, certFp: MYFP, paired: true };
  check('6i 同机卡写的是本机 client.uid：照旧置空', (() => { const r = ps.migratePeerUuid(clientUidDev, selfSet, ctx); return !!r && r.patch.peerUuid === ''; })());

  check('6j pickPeerUuid 同机自配对同证书：放行自条目 uuid', ps.pickPeerUuid({ importedUuid: SELF_PAIR_UUID, resolvedUuid: SELF_PAIR_UUID, selfSet, selfPairSet, sameMachine: true }) === SELF_PAIR_UUID);
  check('6k pickPeerUuid 跨机（sameMachine=false）：照旧丢弃', ps.pickPeerUuid({ importedUuid: SELF_PAIR_UUID, resolvedUuid: SELF_PAIR_UUID, selfSet, selfPairSet, sameMachine: false }) === '');
  check('6l pickPeerUuid 同机但候选是 client.uid：丢弃', ps.pickPeerUuid({ importedUuid: CLIENT_UID, resolvedUuid: CLIENT_UID, selfSet, selfPairSet, sameMachine: true }) === '');

  const addSelf = ps.sanitizePeerUuidPatch({ host: '127.0.0.1', certFp: MYFP, peerUuid: SELF_PAIR_UUID }, null, selfSet, ctx);
  check('6m devices:add 同机自配对：peerUuid 原样落盘', addSelf.patch.peerUuid === SELF_PAIR_UUID && !addSelf.dropped.includes('self_uuid'), JSON.stringify(addSelf));
  const addCross = ps.sanitizePeerUuidPatch({ host: '192.168.31.200', certFp: MYFP, peerUuid: SELF_PAIR_UUID }, null, selfSet, ctx);
  check('6n devices:add 跨机卡写本机 uuid：照旧丢弃', addCross.patch.peerUuid === '' && addCross.dropped.includes('self_uuid'), JSON.stringify(addCross));
  const keepSelf = ps.sanitizePeerUuidPatch({ peerUuid: '' }, { id: 's', host: '127.0.0.1', peerUuid: SELF_PAIR_UUID, certFp: MYFP }, selfSet, ctx);
  check('6o devices:update 空串：不擦掉同机自配对卡的合法值', !('peerUuid' in keepSelf.patch) && keepSelf.dropped.includes('empty_keep_existing'), JSON.stringify(keepSelf));
  const addLegitButExistingBad = ps.sanitizePeerUuidPatch({ peerUuid: '' }, { id: 'x', host: '192.168.31.200', peerUuid: SELF_PAIR_UUID, certFp: MYFP }, selfSet, ctx);
  check('6p devices:update 跨机卡的错值：允许置空', addLegitButExistingBad.patch.peerUuid === '');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);