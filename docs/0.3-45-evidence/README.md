# 0.3-45 配对安全 — 证据索引（T1–T11）

> 所有证据均用**最终构建**（fork `f30e2f1d`，host exe sha256 `64700FAF…BABB62B4D`；App `SunMoonLink-Setup-0.2.0.exe` 221,428,905 字节，2026-12-15 21:21:57）重跑。
> 密码/verifier/salt/旧 hash 一律 `<redacted>`，截图中密码框打码。测试密码仅存于仓库外 `D:\dev_fork\sml-0345\test-password.txt`，不进 git。

## 已实测（接口/迁移/日志/构建）

| 验收 | 证据文件 | 结论 |
|---|---|---|
| T2 存储无明文、PBKDF2 参数 | `T2-T8-api-raw.txt`（BOOT/T2 段） | PASS：salt 16B、iter=100000、verifier 32B，无旧无盐 hash |
| T3 日志/接口/响应无密码或可逆摘要 | `T3-log-scan-raw.txt`、`T2-T8-api-raw.txt` | PASS：core 日志 0 命中；响应仅长度/`<redacted>` |
| T4 import 缺密码 401 且不写表 | `T2-T8-api-raw.txt`（T4 段） | PASS：缺 password → 401，信任表计数 0→0 |
| T5 限流桶与 /sml/pair 一致 | `T2-T8-api-raw.txt`（T5 段） | PASS：5 次 401 后第 6 次 429 retry_after=60，冷却后恢复 |
| T6 正确密码 import 建卡、验完即删 | `T2-T8-api-raw.txt`（T6 段） | PASS：200 信任表 +1，remove 200 计数恢复（uuid 已脱敏） |
| T7 pairing-secret 缺 current_password | `T2-T8-api-raw.txt`（T7 段） | PASS：401，verifier 不变 |
| T8 无客户端证书打 47984 三接口 | `T8-mtls-raw.txt` | PASS：TLS 层 CERTIFICATE_REQUIRED / 应用层 401，日志三条 gate refused |
| A3 旧无盐 hash 自动迁移 | `A3-migration-raw.txt` | PASS：legacy hash 加载→PBKDF2 verifier 落盘、旧 hash 删除、无明文 |
| 构建可复现 | `build-dist.log` | DIST_EXIT=0；包内 sunshine.exe sha 与 host 一致；模板逐字节校验 OK |
| T11 威胁面清单 | `T11-threat-surface.md` | 写信任表入口 10 个 + 凭据入口 5 个，逐条门禁 |

## 待 GUI / 真机实测（见各文件状态，未伪造）

| 验收 | 证据文件 | 状态 |
|---|---|---|
| T1 干净安装默认掩码、config 无明文 | `T1-clean-install-*.txt/png` | 待最终安装包 GUI 实测 |
| T9 真机 A↔C 一次配对/双向建卡/串流≥30s | `T9-real-pair-*.txt/png` | 待双机环境 |
| T10 升级首启三分支（保持/修改/已非 0000 不弹） | `T10-gui-*.png` | 待最终安装包 GUI 实测 |

## 复跑脚本（密码只从仓库外文件读，输出自动脱敏）

- `run-api-tests.mjs --config-dir <隔离config> --password-file <仓库外密码文件> --cert-file <t6公钥> --out <raw>`
- `run-t8-mtls.mjs --cert <未配对客户端证书> --key <私钥> --out <raw>`
- `run-log-scan.mjs --config-dir <config> --password-file <pw> --state-file <state> --app-log-dirs <dir...> --out <raw>`
- `run-migration.mjs --config-dir <config> --password-file <pw> --exe <最终sunshine.exe> --conf <conf> --out <raw>`
