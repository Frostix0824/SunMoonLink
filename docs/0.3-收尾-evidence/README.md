# 0.3 收尾证据（2026-12-16）

对应文档：`docs/0.3-收尾零碎.md`。全部用**同一次实构建**的安装包取证：
`SunMoonLink-Setup-0.3.0.exe`，221,443,777 B / 11:42:39 / SHA256 `8EF58274…0EA318`；
包内与装后 host 均为 312,371,486 B / `E022AA02…8B9A`（清单 `cleanup-0.3-minframemsg`）。

| 文件 | 证的是什么 | 怎么拿的 |
|---|---|---|
| `V1-安装与版本.txt` | 包名/字节/哈希、应用和功能 `0.3.0`、App FileVersion、启动日志、覆盖安装后配置未重置、`verify-host --check-packaged` | 安装后直接查注册表、文件版本、`%APPDATA%\SunMoonLink\logs\app-*.log`、`node tools/verify-host.js --check-packaged` |
| `V2-minframe-log.txt` | 144/60 两路 host 日志原文（`2 x … frame period`）+ 客户端 VSTAT 实测帧率（143.4 / 60.1） | 安装版 App 带 `--remote-debugging-port=9222`（仅取证）启动，CDP 直连本机 host 各起一路流 15s/12s，读 `C:\Program Files\SunMoonLink\config\sunshine.log` 与 `%APPDATA%\SunMoonLink\logs\core-v2-*.log` |
| `V4-配对弹窗预填.png` | 弹窗里「设备名称」预填「本机」 | CDP `askAdd()` 后 `Page.captureScreenshot` |
| `V4-default-value.json` | 同上，机器可读：`{"open":true,"name":"本机",…}` | CDP `Runtime.evaluate` 读 `#addName.value` |
| `V4-默认值与兜底.txt` | 空串提交时主进程上报名是「本机」；这一步没改任何名单；未重跑项如实标注 | CDP 调 `devices.pair({host:'127.0.0.2', name:''})`，读主进程日志 |
| `v2-v4-cdp.mjs` | 上面 V2/V4 的取证脚本（**只用于取证，不是生产启动参数**） | — |

## 口径说明

- 所有串流都是 **A 机回环（客户端 → 本机 host 10.126.126.2）**，不依赖 B/C 在线，不动任何一台的配对关系。
- V2 的 144 那一路在 host 日志里同时有 `Display refresh rate [143.999Hz]` 与 `Adjusted capture rate to 143.999fps`，
  客户端 VSTAT `au=1434 fr=1433 帧率=143.4 lost=0` —— 帧率没有被这个值卡住。
- V4 的 `127.0.0.2` 是回环别名，请求打到本机 host 被 401 拒（`bad_password`），只为了让主进程把最终上报名写进日志；
  跑完复查 `config.json devices=3`、`sunshine_state named_devices=3 sml_peers=0`，没有新增条目。
- 取证结束已把 App 按正常方式（不带调试端口）重启回托盘。
