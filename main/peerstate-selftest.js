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
  check('4b peerUuid == 本机 uuid → 置空 + needsRepair', !!m && m.patch.peerUuid === '' && m.patch.needsRepair === true, JSON.stringify(m));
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

/* ---------- 5. 配置层：新字段能落盘、能读回、不丢 ---------- */
console.log('\n--- 5. 配置层：revokedAt / needsRepair 能落盘读回 ---');
{
  const dir = path.join(os.tmpdir(), `sml-peerstate-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = createConfigStore(dir);
  store.addDevice({ name: '远程主机', host: '10.126.126.22', paired: true, peerUuid: PEER, revoked: true, revokedAt: NOW, needsRepair: true });
  const back = store.listDevices()[0];
  check('5a revokedAt 落盘读回', back.revokedAt === NOW, String(back.revokedAt));
  check('5b needsRepair 落盘读回', back.needsRepair === true);
  store.updateDevice(back.id, { revoked: false, revokedAt: 0, peerUuid: '', needsRepair: false });
  const after = store.listDevices()[0];
  check('5c 清 revoked 时 revokedAt 一起归零', after.revoked === false && after.revokedAt === 0);
  check('5d peerUuid 置空后落盘就是空串', after.peerUuid === '');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);