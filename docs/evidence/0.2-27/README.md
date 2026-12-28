# 0.2-27 被删方「对方已删除」闭环 — 真机证据索引

- 任务卡：`C:\Users\26736\Doubao\chats\2026-12-09\new-chat-2\0.2-27-被删方revoked闭环任务卡.md`（只读，未改）
- 基底提交：`D:\dev_fork\Sunshine-Foundation` 分支 `sml-base`，`9f2ab22a`（父 `2a484ef2`）
- 主工程提交：`D:\dev\SunMoonLink` 分支 `main`，`8a33896`（父 `8bcfd69`）
- 真机：B = TC572（`192.0.2.21`，Windows，客户端）；C = PC-20260803HECV（`192.0.2.22`，Windows，被控端）。B 机 360 已退。
- 时间口径：B 客户端 app 日志用 UTC（`Z`），C 核心 `sunshine.log` 用本机时间；两台测试机时钟未做同步，跨机只按事件顺序对应，不比对绝对时间戳。

## 验收四条与对应证据

| 条目 | 结论 | 原始记录 | 截图 |
|---|---|---|---|
| ① C 删离线 B → B 恢复后灰点「对方已删除」、`revoked=true`、重启仍灰 | 通过 | `01-被删方revoked闭环.md`、`b-app-latest.log`、`c-core-sunshine.log.1` | `b-01-after-startup.png（该截图含敏感信息，已移除）`、`b-02-after-restart.png（该截图含敏感信息，已移除）` |
| ② 反向：C 仅断网/停服务、未删除 → B 仍「已配对」无灰点 | 通过 | `02-反向断网不误伤.md`、`b-app-latest.log` | `b-07-c-offline-no-gray.png（该截图含敏感信息，已移除）`、`b-06-pair-done.png（该截图含敏感信息，已移除）` |
| ③ 真实 revoked 后 C 只丢包不通 → 探活失败不得清回 false | 通过 | `03-revoked后丢包不清回.md`、`b-app-latest.log` | `b-03-revoked-then-packetdrop.png（该截图含敏感信息，已移除）` |
| ④ 在线路径不回归：B 删 C 两边消失；正常连接能串流 | 通过 | `04-在线删除与串流回归.md`、`b-app-latest.log`、`c-core-sunshine.log`、`b-config-final.json`、`c-config-final.json` | `b-10-after-delete.png`、`c-01-after-b-delete.png`、`b-13-stream-connected.png`、`b-08-online-ok.png（该截图含敏感信息，已移除）` |

## 接口层原始报文（根因与新判据）

- `c-peercheck-403.txt`：C 核心 `GET /sml/peercheck`，证书不在授权名单 → **HTTP 403**，`Content-Type: application/xml`，body `<root><status>403</status>…</root>`。
- `c-serverinfo-baseline.txt`：`GET /serverinfo` 免鉴权端点 → **HTTP 200**，但 XML 属性 `status_code="401"`（配对门拒绝形态）。这正是旧客户端只看 HTTP 状态误判 ok 的根因；0.2-27 已把 `/serverinfo` 的任何已到达响应锁死为 `unknown`，禁止清/写 revoked。

## 原始日志 / 配置

- `b-app-latest.log`：B 客户端 `%APPDATA%\SunMoonLink\logs\app-20261212.log`（含全天多轮，按事件内容检索）。
- `b-config-final.json`：B 最终 config（④ 重配并串流后的配对态，`revoked=false`；① 的 revoked 落盘态以截图 + 日志为准）。
- `c-core-sunshine.log` / `c-core-sunshine.log.1`：C 核心日志（`SMLPeerCheck` / `SMLUnpair`）。
- `c-config-final.json`：C 最终 config（④ 双向重配后已生成 B 卡片，`revoked=false`）。

> 说明：① 首次检出 revoked=true 的那份 config 在④重配后被覆盖，未单独留存 JSON；其落盘事实由当时 PowerShell 读取输出（`revoked=True`、mtime 18:04:43）、`b-01/b-02` 截图与 `b-app-latest.log` 的 `PeerVerdict kind=revoked revoked=true` / `SMLProbe status=revoked changed=true` 共同证明。
