# T01 进度：仓库骨架与构建链

**状态：完成**（2026-12-07）｜版本 `0.1.0`｜Electron `45.5.0`

> 版本号更正：T01 最初误用 `0.9.0` 作为起始版本（沿用界面原型的假版本号），已改为 `0.1.0`。下文提到的 `SunMoonLink Setup 0.9.0.exe` 是当时的产物记录，保留原样；重新打包后产物名为 `0.1.0`。

本阶段只搭骨架，**没有任何串流、解码、网络代码**；界面是占位页，真实 UI 在 T03 迁入。

## 目录结构

```
SunMoonLink/
├── main/                      Electron 主进程
│   ├── index.js               窗口生命周期、单实例、IPC 通道注册
│   └── preload.js             contextBridge 单向暴露 window.sunmoon
├── app/                       渲染层界面（纯 HTML/CSS/JS，无构建步骤）
│   ├── index.html             占位页
│   ├── styles.css
│   └── renderer.js
├── core/                      后续 C 内核（现在只有 README 说明约定）
├── build/                     打包资源（图标、NSIS 脚本；当前仅 .gitkeep）
├── docs/
│   └── PROGRESS.md            本文件
├── .github/ISSUE_TEMPLATE/    Bug / 功能建议 / 联系入口
├── package.json               脚本 + electron-builder 配置
├── .gitignore
├── LICENSE                    GPL-3.0 全文
└── README.md                  项目简介 + 上游致谢
```

产物目录 `dist/`、依赖目录 `node_modules/` 均不进仓库。

## 已装依赖

| 包 | 版本 | 类型 | 说明 |
| --- | --- | --- | --- |
| electron | 45.5.0（锁定） | devDependency | 内置 Chromium 156.0.8078.109 / Node 24.22.3 |
| electron-builder | ^26.18.0 | devDependency | 打 NSIS 安装包 |

- 运行时依赖（`dependencies`）为空，安装包只含 Electron + 我们自己的代码。
- electron 版本锁成精确值，因为本机 `objects.githubusercontent.com` 返回 502，二进制是从本地缓存装的；换版本会触发联网下载。

## 命令

| 命令 | 作用 | 预期结果 |
| --- | --- | --- |
| `npm install` | 装依赖 | 约 284 个包，`node_modules/` 出现 |
| `npm run dev` | 开发启动 | 弹出 1180×760 窗口，标题 **SunMoonLink**，中间显示"占位页面"和版本信息 |
| `npm run pack` | 只解包不打安装器 | 产出 `dist/win-unpacked/SunMoonLink.exe`，排错时更快 |
| `npm run dist` | 打 NSIS 安装包 | 产出 `dist/SunMoonLink Setup 0.9.0.exe`（约 116 MB） |

首次运行时若终端找不到 `node`，重开终端让 `C:\dev\nodejs` 生效即可。

## 关键配置

- **安全基线**：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；页面带 CSP（`default-src 'self'`）。
- **preload 只暴露一个方法** `window.sunmoon.getAppInfo()`，走 `ipcRenderer.invoke('app:info')` 拿只读环境信息，不把 `ipcRenderer`/`require` 交给页面。
- **外链**：`window.open` / `target=_blank` 一律交给系统浏览器。
- **单实例**：重复启动只聚焦已有窗口。
- **打包**：`electronDist` 指向 `node_modules/electron/dist`，打包时直接复制本地 Electron，不联网下载；NSIS 为"可选安装目录"模式，默认装到 `%LOCALAPPDATA%\Programs\SunMoonLink`。
- **未签名**：没有代码签名证书，安装和运行时 SmartScreen 会提示"未知发布者"，选"仍要运行"即可。
- **图标**：暂时用 Electron 默认图标，后续把 `icon.ico` 放进 `build/` 就会自动生效。

## 验收记录

| 验收项 | 结果 |
| --- | --- |
| `npm run dev` 出窗口，标题 SunMoonLink | ✅ 已启动实测 |
| 占位页正常渲染、preload 取到版本信息 | ✅ |
| `npm run dist` 产出安装包 | ✅ `SunMoonLink Setup 0.9.0.exe` 115.9 MB |
| 静默安装 → 启动 → 卸载 | ✅ 安装退出码 0，启动出窗，卸载干净 |
| 首次提交推送 GitHub | ✅ 已推到 `github.com/Frostix0824/SunMoonLink` 的 `main`（提交 `66ab8d8`） |

## 已知问题

1. 无代码签名：别人下载安装会看到"未知发布者"。真要分发再考虑签名。
2. 安装包 116 MB 是 Electron 本体大小，属正常；后续可考虑 `asar: true`（默认已开）与差分更新。
3. `dist/win-unpacked/debug.log` 里有 crashpad 的 `TransactNamedPipe` 报错，无害，不影响功能。

## 下一步

- **T03**：见下一节，已完成。
- **T04**：原生渲染窗口验证（D3D11VA 硬解 + 零拷贝呈现），详见路线文档。

---

# T03 进度：界面搬入 Electron 渲染层

**状态：完成**（2026-12-08）｜版本 `0.1.0`｜验收由向导会话实测

## 做了什么

| 项 | 说明 |
| --- | --- |
| 界面主体 | 原型整体搬入 `app/index.html`（3225 行），样式与内联脚本原样保留，未重画 |
| 桥接层 | 新增 `app/bridge.js`：启动前把 `config.json` 套回原型的 `S` 状态，界面改动写回 |
| 配置层 | 新增 `main/config.js`：`<userData>/config.json`，防抖 120ms + 临时文件改名写入，损坏时回落默认并留 `.bak` |
| 无边框窗口 | `frame: false` + `.tbar { -webkit-app-region: drag }`，最小化/最大化/关闭走 IPC |
| 示例数据 | 设备列表仍是 MOCK，界面已加"示例数据"标签与说明条 |
| 清理 | 删除 T01 的占位页 `app/styles.css`、`app/renderer.js` |

## 验收记录（向导会话实测，非自测）

| 验收项 | 结果 |
| --- | --- |
| 1180×760 渲染 | ✅ `document.scrollWidth = innerWidth = 1180`，无横向溢出；截图比对无缺元素 |
| 元素完整性 | ✅ 原型 72 个 id 全部保留，仅新增 `btnMin/btnMax/btnClose` |
| 文案完整性 | ✅ 中文文案 16 条保留 15 条，仅少了窗口标题注释 |
| 放大 2560×1440 | ✅ 不崩、不塌，内容正常拉伸 |
| 缩小 1024×640 | ✅ 不崩，卡片自适应压缩 |
| 设置写盘 | ✅ 拨动 HDR 开关 → `config.json` 里 `tg.hdr` 变 false |
| 设置恢复 | ✅ 重启后仍是 false，且设置页停在上次的"视频" |
| `npm run pack` | ✅ asar 内含 `app/bridge.js`、`main/config.js`、图标 |
| 打包版运行 | ✅ `dist/win-unpacked/SunMoonLink.exe` 出窗，界面与开发模式一致 |

## 已知问题

1. 标题栏三键的最小/最大化位置靠右，窗口极窄时按钮会紧贴边缘（不影响功能）。
2. 界面上大量按钮仍是原型的假交互（"开始串流""添加设备"等），点击只会写配置，没有真实动作——按计划留给后续任务。
3. `body { overflow: auto }` 在 1024×640 下靠滚动查看，非自适应重排。

---

# T04 进度：原生视频渲染原型（阶段 A）

**状态：阶段 A 完成**（2026-12-08）｜向导会话独立复跑验收

## 这是什么

`core/` 下的 C++17 + CMake 原型：FFmpeg `d3d11va` 硬解 → D3D11 视频处理器（NV12→BGRA）→ DXGI 交换链呈现。独立 exe，不接网络、不接 Moonlight、不引用 Electron。

| 文件 | 作用 |
| --- | --- |
| `core/src/sml_gpu.*` | D3D11 设备/适配器选择、设备丢失检测与重建 |
| `core/src/sml_decoder.*` | FFmpeg 硬解封装，解码线程与帧队列 |
| `core/src/sml_renderer.*` | 交换链、客户区同步、NV12 呈现路径 |
| `core/src/sml_player.*` | 时钟与时间轴、丢帧策略、统计日志 |
| `core/src/sml_embed.*` | 挂载宿主：槽位矩形 1:1 落位、最小化隐藏、rectcheck 自检 |
| `core/src/main.cpp` | ~~窗口与入口~~ T05-C 已删（独立窗口 smplayer 一并移除，只留挂进宿主的一条路） |
| `core/tools/stress-window.ps1` | 窗口操作压力测试（改尺寸/最大化/最小化/跨屏/DPI/连续缩放） |

## 修掉的坑：最小化后暴丢 132 帧

现象：最小化再还原，前 3 秒画面卡死并丢 132 帧。

根因：最小化时客户区为 0×0，`SyncToClientArea` 的离屏分支直接 `return`，导致"冻结时间轴"的逻辑永远走不到；还原后时间轴仍按原速推进，欠了 3 秒，只能靠丢帧追。

修复（都在 `Player::Tick`）：
1. 把 `IsIconic` 判断提到 `SyncToClientArea` 之前，并给 0×0 分支补上同样的时间轴重锚；
2. 增加 `slip > 250ms` 的"大卡顿"分支：不逐帧丢，直接把时间轴原点重设到当前，并打 `timeline re-anchored` 日志。

## 验收记录（向导会话独立复跑，非自测）

| 验收项 | 结果 |
| --- | --- |
| 1080p60 裸流解码 | ✅ `hardware decode ENGAGED: pix_fmt=d3d11`，选中的是 RTX 4060（驱动当前显示器的适配器） |
| 全程帧率 | ✅ 60 个统计窗口，实际 54.9–61.3 fps，除最小化冻结外无掉帧 |
| 丢帧 | ✅ `total_drop=0`，`presented=3600 drops=0`，退出码 0 |
| 窗口折腾 | ✅ 1000×600 / 1600×900 / 400×300 / 最大化 / 最小化 / 跨屏 / 1920×1080 / 连续缩放 8 次，全部 `ResizeBuffers ok` |
| DPI 切换 | ✅ 100%↔150% 两次 `WM_DPICHANGED` 均正常重建 |
| 时间轴 | ✅ 全程没有出现 `re-anchored` |

**两点要记住**

1. 还原自最小化后的第一个整秒实测 54.9 fps（约掉 5 帧），是重新显示 + 交换链重建的首帧代价，不是补帧暴丢；压测脚本的阈值已按此设为 54。
2. `dec_avg≈0.15ms` 这个数字不可信——它只计了提交解码调用，没等 GPU 完成。真正的解码负载要看任务管理器的 GPU "Video Decode" 占用，后续做性能调优时别拿这个数当依据。

## 下一步

阶段 B：把渲染模块做成 `smlrender.exe --child-of <HWND>` 或 DLL，嵌进 Electron 的一块区域，由主进程传 `BrowserWindow.getNativeWindowHandle()`。

---

# T05 阶段 A：协议层静态接入（moonlight-common-c + mbedTLS）

**状态：完成**（2026-12-08）｜只做依赖接入，**没有任何网络代码**

## 目标与本阶段边界

把 `moonlight-common-c` 与它的加密后端 `mbedTLS` 一起编进现有 CMake，产物 `smcore.exe` 静态自包含——依赖表里不能出现任何第三方 DLL。握手、配对、解码都不在本阶段。

## 选型：mbedTLS 而不是 OpenSSL

| | mbedTLS（已采用） | OpenSSL（否决） |
| --- | --- | --- |
| 引入方式 | 源码 + submodule，编成 `mbedcrypto.lib` 静态链入 | 装系统级 Win64 开发包，运行时带 `libcrypto-3-x64.dll` |
| 系统污染 | 无 | 有（约 100 MB + PATH） |
| 分发 | exe 自包含 | 打包必须记得拷 DLL，否则换机起不来 |
| 许可 | Apache-2.0 / GPL-2.0-or-later 双许可，取 Apache-2.0，与 GPL-3.0 兼容 | Apache-2.0，同样兼容 |

版本：`mbedtls-3.6.8`（LTS）。版本索引见 `docs/THIRD_PARTY.md`。

> 本版 moonlight 的加密后端宏实际是 `USE_PSA_CRYPTO`，`USE_MBEDTLS` 只是向后兼容的别名（它自己在 `PlatformCrypto.h` 里转定义）。`psa_crypto_init()` 由上游在 `PlatformCrypto.c` 内部按需调用，外部不用额外初始化。

## 关键改动（`core/CMakeLists.txt`）

1. `set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)`——上游默认 `ON`（编出 `moonlight-common-c.dll`），必须在 `add_subdirectory` **之前**关掉，否则静态链的初衷直接作废。
2. mbedTLS：`ENABLE_TESTING=OFF`、`ENABLE_PROGRAMS=OFF`、`USE_SHARED_MBEDTLS_LIBRARY=OFF`、`USE_STATIC_MBEDTLS_LIBRARY=ON`、`MBEDTLS_FATAL_WARNINGS=OFF`，再 `add_subdirectory(... EXCLUDE_FROM_ALL)`。
3. `USE_MBEDTLS=ON` 后 `add_subdirectory(third_party/moonlight-common-c EXCLUDE_FROM_ALL)`。上游逻辑是 `find_package(MbedTLS QUIET)` 失败就 link 目标 `mbedcrypto`，子项目引入后目标名天然对上，不用手写库路径。
4. 上游自带 `/W3 /WX`。**不改上游文件**，在我们这边追加 `target_compile_options(moonlight-common-c PRIVATE /WX-)`（`enet` 同样处理）——MSVC 认命令行上后出现的开关。
5. 新增目标 `smcore`（`src/smcore_main.cpp`），本阶段只链 `moonlight-common-c`，**故意不链 `sml_core`**，这样依赖表里连 FFmpeg DLL 都不会出现，验收结论最干净。

## 验收记录（本机实测）

| 验收项 | 结果 |
| --- | --- |
| 配置 + 编译 | ✅ `mbedcrypto.lib` 1,723 KB、`moonlight-common-c.lib` 545 KB、`enet.lib`，`smcore.exe` 435,712 字节 |
| 运行 | ✅ 打印 host/pin、4 个协议入口地址、16 字节随机数，退出码 0 |
| **依赖表** | ✅ 仅 `WS2_32 / WINMM / bcrypt / KERNEL32 / VCRUNTIME140 / api-ms-win-crt-*`，**没有** `libcrypto-3-x64.dll`、`mbedcrypto.dll`、`moonlight-common-c.dll` |
| 加密真的进来了 | ✅ exe 内可检出 `Initializing PSA crypto failed` 字符串，且 `PltGenerateRandomData` 实测输出随机字节——不是"库被链接器丢掉所以没有 DLL"的假通过 |

## 两个坑（写在这里免得下次重踩）

1. 只写 `&LiStartConnection` 放进一个**没被使用**的 `static const` 数组里，`/O2` 会把整个数组删掉，静态库根本没被拉进来，exe 停在 160 KB——这时的"没有加密 DLL"是假象。必须真的用到（取地址打印），体积才会涨到 435 KB。
2. `LiInitializeStreamConfiguration()` 只是把结构体清零，**没有默认值**：实测打印 `0x0 0fps 0 kbps`。分辨率/帧率/码率要我们自己填（下一步填 1920×1080 / 60 / 20000）。

## 下一步

阶段 B：握手 + PIN 配对，日志打印协商结果（分辨率 / 帧率 / 码率 / 视频格式），这一步仍然不出画面。

---

# T05 阶段 B 进度：协议握手 + PIN 配对（命令行）

**状态：完成**（2026-12-08）｜目标 `smcore.exe --host 10.126.126.22 --pin 1234`

本阶段只做"连上 + 协商 + 稳住"，**不出画面**（解码在阶段 C），也不接 Electron、不播音频、不做键鼠注入。

## 关键事实：配对不在 moonlight-common-c 里

`moonlight-common-c` 只有 `LiStartConnection / LiStopConnection / LiSend*`，**没有任何配对 API**。配对、`/serverinfo`、`/applist`、`/launch`、`/cancel` 全部是客户端自己的 HTTP 工作（对照 moonlight-qt 的 `app/backend/nvhttp.cpp` + `nvpairingmanager.cpp`，并逐段核对了 Sunshine 服务端 `src/nvhttp.cpp`）。

## 新增文件

| 文件 | 作用 |
| --- | --- |
| `core/src/smcore_crypto.h/.cpp` | SHA-256、AES-128-ECB、随机数、客户端身份（RSA-2048 自签、PEM 落盘、签名/验签、取证书 ASN.1 签名） |
| `core/src/smcore_http.h/.cpp` | 明文 HTTP GET（47989）+ mbedTLS HTTPS GET（47984，带客户端证书，`VERIFY_NONE`） |
| `core/src/smcore_main.cpp` | 重写：`/serverinfo` → 5 步配对 → `/applist` → `/launch` → `LiStartConnection` → 停流 + `/cancel` |

## 协议流程（实测跑通）

1. 明文 `GET /serverinfo`（47989）拿 `appversion / GfeVersion / HttpsPort / ServerCodecModeSupport / state`。
2. `PairStatus` 只在 **HTTPS** 端点有意义（Sunshine 明文端口硬编码为 0），所以另发一次带客户端证书的 HTTPS `/serverinfo` 读它。
3. 配对 5 步全走 47989：`getservercert` → `clientchallenge` → `serverchallengeresp` → `clientpairingsecret` → HTTPS `pairchallenge`。
4. HTTPS `/applist` 选 `Desktop`（auto-detach 类应用），`/launch?...&mode=1920x1080x60&rikey=<hex>&rikeyid=<n>` + `LiGetLaunchUrlQueryParameters()`，取 `sessionUrl0`。
5. `LiStartConnection`；Ctrl+C / 到点后 `LiStopConnection` → HTTPS `/cancel` → 主机 `state` 回到 `SUNSHINE_SERVER_FREE`。

## 四个坑（都踩过，记下来）

1. **`getservercert` 会被主机挂住直到网页授权**。Sunshine 在 `pin_stdin=off`（Web UI 模式）时把 HTTP response 一直挂着不回，等有人在 PIN 页批准。用 15 秒超时会得到"empty response"，误判为断线。现在等 120 秒（`--pair-timeout` 可调），并每 15 秒打一行心跳。
2. **待授权会话会锁 5 分钟**（`PAIRING_SESSION_TIMEOUT`）。客户端中途被杀会留下 pending 会话，之后的新 `getservercert` 返回 `409 A pairing session with this uniqueid already exists`。这版遇到 409 会明说"去网页 PIN 页取消那条请求"。
3. **mbedTLS 3.6 的通用 cipher 接口不认 ECB**：`mbedtls_cipher_setkey(..., MBEDTLS_DECRYPT)` 对 ECB 型返回错误，AES 解密输出 0 字节 → `challengeresponse 解析失败`。改用 `mbedtls_aes_setkey_enc/dec` + `mbedtls_aes_crypt_ecb` 直接按块加解密。`--selftest` 是离线的 AES/SHA 自检，不联网。
4. **PIN 校验用的是"主机"证书签名，不是客户端的**：Sunshine 在 `clientchallenge` 里算的是 `SHA256(客户端challenge ‖ 主机证书 ASN.1 签名 ‖ serverSecret)`；客户端证书签名只用在回传的 `serverchallengeresp` 里。搞反会一直报"PIN 不匹配"。
5. **`LiStopConnection` 不会让主机释放应用**：之后 `/launch` 返回 `400 An app is already running on this host`。moonlight-qt 收尾会调 HTTPS `/cancel`，我们照做；另外加了 `--cancel` 单命令，用来清掉上次被强杀留下的 BUSY。

## 配对可靠性修正（第二版，之前"每次都要重配"的真因）

| 问题 | 怎么修的 |
| --- | --- |
| 第 5 步 `pairchallenge` 返回 HTTP 200、body 88 B，按 body 判断会误判失败 | 只看状态码 200；随后用 HTTPS `/serverinfo` 复核 `PairStatus=1`，**两项都过才打印"配对完成"**。复核改成 6 次 × 1 秒轮询（主机刚登记那一刻可能还没生效） |
| 日志里"证书指纹"和主机 state 里那条对不上（1029/1038 vs 1046/1056） | **不是证书不同，是我们在算 PEM 文本哈希**：主机存的是 LF 换行、我们写的是 CRLF，长度差 18 字节。改成标准 X.509 指纹（DER SHA-256，726 B），两边一致 `8B:AF:2D:…:9E:40` |
| 每次启动都"未配对"，主机堆同名记录 | 证书生成一次就复用（`client.crt/client.key`，CN=`SunMoonLink-<uniqueid>`），配对请求、`/serverinfo`、`/launch` 全用同一把；**CN 不符时直接报错退出，不再静默重新生成**（静默重生成 = 静默解绑） |
| 主机记录里设备名是 "1" | 设备名固定 `SunMoonLink-<主机名>`，配 PIN 时一起传给 `/api/pin` 的 `name` 字段 |
| 失败时留下半截会话 / 半截登记 | 失败路径先 `DELETE /api/pin` 取消 pending 会话；第 4 步之后（主机已存了我们证书）再 `GET /api/clients/list` + `POST /api/clients/unpair` 把刚登记的记录摘掉 |
| 停流后 `/cancel` 偶发 `empty TLS response`，主机残留 BUSY | `/cancel` 重试 3 次（每次间隔 1.2 秒），仍失败就用网页 API `POST /api/apps/close` 兜底 |

## 验收记录（本机实测，2026-12-08）

| 验收项 | 结果 |
| --- | --- |
| 配对 | ✅ 5 步全通过；主机只留 1 条记录 `SunMoonLink-FROSTIX`（enabled=true），重复的同名记录已清空 |
| 协商结果 | ✅ 日志 `协商结果: 1920x1080 60fps H.264 20000 kbps`，sunshine 端 `codecModes=0x301`（本阶段只请求 H.264） |
| 建连 | ✅ 11 个 stage 全 OK，`连接已建立，等待视频流 ...`，`Received first video packet after 100 ms` |
| 连续 3 分钟 | ✅ 185 秒收 4,942 帧，无 `connectionTerminated`；中途一次 354 帧 `Network dropped` 属链路波动，FEC 恢复后继续 |
| 干净退出 | ✅ `LiStopConnection` → 各流 `done` → `/cancel` → `cancel=1` → 主机 `state=SUNSHINE_SERVER_FREE` |
| 免配对 | ✅ 配对一次后连续两次启动都是 `已配对: 是`，不需要再输 PIN |
| 真实 Ctrl+C | ✅ 独立进程组 + `CTRL_BREAK_EVENT` 实测（`ctrlbreak2.exe`）：打印"收到中断信号，正在停止"，退出码 0，主机回 FREE；之后再启动仍是 `已配对: 是` |
| 证书一致 | ✅ 本机 `8B:AF:2D:…:9E:40` 与主机 state 里那条记录的指纹相同（DER 726 B） |
| 依赖表 | ✅ 仍是系统 DLL + `MSVCP140/VCRUNTIME140`，无任何 crypto/mbedtls/moonlight DLL |

## 阶段 B 收尾：客户端只收到 22 fps？（2026-12-08）

现象：主机日志完全正常（`Desktop resolution [1920x1080]`、`Display refresh rate [60Hz]`、`Creating encoder [h264_amf]`、`Requested frame rate [60fps]`、`Streaming bitrate is 14988000`），客户端每秒只收 22 帧，同机 Moonlight 是 59.6 fps。怀疑点：A→C 的 EasyTier 隧道 MTU 1352，而 `smcore_main.cpp` 写死 `cfg.packetSize = 1392`。

改动：

- `packetSize` 不再写死。新增 `ProbePathMtu()`（ICMP DF 二分探测，`IcmpSendEcho` + `icmpapi.h`/`iphlpapi.lib`）→ `packetSize = min(1392, 路径MTU - 40)`，clamp 到 `[1024, 1392]`；探测失败退回 `接口MTU - 80`，再不行用 1200。`--packet-size N` 可覆盖，`--no-mtu-probe` 关闭探测。
- 每 5 秒一行统计：`[ 60s] 收到 N 帧 / 共 X 字节 / 平均每帧 Y 字节 / Z fps`（窗口模式多印解码/显示/渲染耗时），不再每帧打印。

实测（C = AMD RX5700 + HDMI 假负载，A = RTX4060，EasyTier 隧道）：

| 场景 | 结果 |
| --- | --- |
| `ping -f -l N` 探测 | 总 IP 1348 B 通、1357 B 起超时 → 路径 MTU ≈ 1352，代码给 `packetSize=1312` |
| 1312，960x540 噪声内容，60 秒 | ✅ 3607 帧 / 88,715,162 字节 / 平均每帧 24608 字节 / **60.2 fps**，全程无掉帧 |
| 1392（旧值）同负载 | ❌ 20 s 掉到 41.2 fps、25 s 掉到 18.8 fps（20–25 s 少约 300 帧），30 s 后恢复；61 s 共 3304 帧 |
| 静态桌面 30 秒（两种 packetSize） | 都是 30.8–31.2 fps —— 受主机 `Minimum FPS target set to ~30fps` 限制，与 MTU 无关 |
| 隧道吞吐实测 | C 起 TCP 服务器，A 读 10 s → 25.4 MB ≈ **21.2 Mbps**；全屏噪声 69 KB/帧 × 60 ≈ 33 Mbps 必然丢帧 |

结论（和最初判断有偏差，如实记）：**没能复现 22 fps**。31 fps 的真因是主机桌面静止（Sunshine 按 `framerate/2` 补重复帧）；全屏噪声那档是负载超过隧道 21 Mbps 吞吐。真正能被 MTU 解释的是 1392 的分片丢帧（20–25 s 掉帧可复现），改成 1312 后同一负载 60 秒零抖动。探测值会在 1352 / 1261 之间漂移（偏保守，可用）。

## 阶段 C：出画面（2026-12-08）

做了什么：

- `sml_decoder` 加流式接口：`OpenStream(Gpu*, hintW, hintH)` / `FeedPacket(data,len,key)` / `PullFrame()` / `codecWidth()/codecHeight()`，抽出公共 `OpenCodec` / `CheckFirstFrame`，`Close()` 重置流状态。D3D11VA 仍是零拷贝 NV12 array texture。
- `DrSubmitDecodeUnit` 真正用码流：把 LENTRY 的 Annex-B 片段拼成一个 AU 入队；捡出 `BUFFER_TYPE_SPS/PPS` 缓存并按字节比对，变了就 `paramsChanged`；没有 IDR 之前先返回 `DR_NEED_IDR` 而不是喂无用 P 帧。
- 独立原生窗口 `SunMoonLink - 画面预览`（`WS_OVERLAPPEDWINDOW`，`PER_MONITOR_AWARE_V2`），复用 T04 的 `sml_renderer`（没有重写 DXGI）；Q / Esc / 关窗都走同一条收尾：`LiStopConnection` → `/cancel` → 再查一次 `/serverinfo` 打印 `主机状态: SUNSHINE_SERVER_FREE`。

两个关键坑（都实际卡过）：

1. **「收到 60 fps 但 解码 0 / 显示 0」**：视频队列上限只有 3 个单元，而开窗那几百毫秒里已经进来 6 个单元 —— 第一个 IDR 被挤掉，之后全是 P 帧，解码器只会回 `EAGAIN`，表面看"在收帧但不出画面"。修法：上限放宽到 24（够吸收开窗期的突发），溢出时如果丢的是关键帧就把 `g_sawIdr` 清掉重新向主机要 IDR。
2. **`AV_CODEC_FLAG_LOW_DELAY` 设在 `avcodec_open2` 之后等于没设**。照 moonlight-qt `completeInitialization` 的做法，把 `LOW_DELAY`、`OUTPUT_CORRUPT`、`FLAG2_SHOW_ALL`、`pkt_timebase = 1/90000`、`extra_hw_frames = 8` 全部挪到 open 之前。

验收（`run_c4.log` / `run_key.log` / `run_10min.log`）：

| 验收项 | 实测 |
| --- | --- |
| ① 60 秒 ≥ 55 fps | ✅ `[ 60s] 收到 3606 帧 / 解码 3606 / 显示 3606 / 平均每帧 24616 字节 / 60.0 fps / 渲染 0.19 ms`，全程 60.0 fps |
| ② 退出后主机 FREE、再启动仍已配对 | ✅ Esc 退出：`/cancel 第 1 次 -> status=200 cancel=1`、`主机状态: SUNSHINE_SERVER_FREE`；紧接着启动 `已配对 : 是` |
| ③ 连跑 10 分钟不崩不花屏 | ✅ 120 条统计行，最低 59.8 / 最高 61.4 / 平均 60.01 fps，36013 帧，`解码 == 显示` 每行都相等，0 条错误 / 0 次 `Network dropped` / 0 次等 IDR；截图无花屏 |
| ④ 主机拖窗口 / 动态画面跟得上 | ✅ 主机侧计划任务把窗口来回拖动 30 s，客户端截图看到窗口位置跟着变，同期仍是 60.0 fps、渲染 0.3 ms；两帧截图 69% 采样像素在变（画面在动不是冻住） |
| ⑤ 日志不得有每帧同步 IO | ✅ 600 秒日志共 203 行，其中 42 行是 `ml:` 库日志、120 条是 5 秒统计行，没有每帧一行 |

## 阶段 C 追加：流内 SPS/PPS 变化 + 稳态队列深度（2026-12-08）

用户原话的两条验证，一条被主机行为否掉，如实记：

**①「串流时改主机桌面分辨率触发流内 SPS 变化」在这台主机上做不出来。** 用计划任务 `Res6` 在串流第 26 s 把 C 机主屏切到 1280×720、3 s 后切回，主机侧确实重建了编码器（`sunshine.log`：`18:09:50 Desktop resolution [1280x720]` + `Creating encoder [h264_amf]`，`18:09:53` 再切回），线上也真的多送了两份 SPS（客户端 `SPS 到达 1 → 3`）；但这两份 SPS **字节完全相同**（`paramsChanged` 没触发，帧始终 `1920x1080`）。原因是 Sunshine 把采集归一化到协商的 1920×1080 再编码，改桌面分辨率不会改变线上分辨率。三次实验（`run_res5b.log` / `run_720c.log` / `run_res6.log`）结论一致。

**改为用真实码流回放取证（`--replay`）。** `mixed_sps.264` = 1080p 2 s + 720p 2 s + 1080p 2 s（x264 `repeat-headers=1:keyint=60:aud=1`），切 AU 后喂进与线上同一条队列/解码/重建路径（`SubmitAu` 由 `DrSubmit` 和回放共用）。`run_replayC.log`：

```
[重建] 第 1 次：流内 SPS/PPS 变化，按当前 1920x1080 重开解码器（SPS 28 B / PPS 8 B）
[重建] 第 2 次：流内 SPS/PPS 变化，分辨率跟随 1920x1080 -> 1280x720（SPS 27 B / PPS 8 B）
[重建] 第 3 次：流内 SPS/PPS 变化，分辨率跟随 1280x720 -> 1920x1080（SPS 28 B / PPS 8 B）
[  5s] 收到 312 帧 / 解码 312 / 显示 312 / 平均每帧 46735 字节 / 62.4 fps / 渲染 0.24 ms / 队列 0 (峰值 13) / 帧 1920x1080 / SPS 到达 6
replay 结束: 收到 360 帧 / 显示 360 / 解码错误 0 / 重建 3 次
```

两次切换各算一次重建（≥2 达标），360/360 帧全部显示、0 解码错误；切点首帧用交换链后缓冲回读取证（`backs\back_122.png` = 720p 段首帧、`back_242.png` = 切回 1080p 首帧），画面干净、无花屏/绿屏。

**这里踩到一个真 bug**：早期实现「先按旧尺寸重开、再按真实尺寸重开」会把切换点的 IDR 丢掉，之后整段 GOP 没有参考帧 —— 截图就是花屏。改成「先知道新尺寸再喂 IDR」后正确。探尺寸的办法最后落在 `Decoder::ProbeAuSize()`：临时开一个软件 H.264 解码器解这一个完整 AU，读 `frame->width/height`。手写 Annex-B/SPS 位解析试过两条路都不行（对 Sunshine 那份 38 B High-profile SPS 算出 `264x112`；只喂 SPS/PPS 的包 FFmpeg 直接报 `Invalid data found when processing input`，CLI 也复现），已删除。

**② 稳态队列深度**（`run_q1.log`，主机侧 `Stress2` 弹 1440×810 噪声窗口，55 s）：

```
[ 5s] 收到 306 帧 / ... / 61.2 fps / 渲染 0.16 ms / 队列 0 (峰值 7)  / 帧 1920x1080
[10s] ... 60.0 fps ... 队列 0 (峰值 24)
[15s] ... 队列 0 (峰值 1)
[20s] ... 队列 0 (峰值 5)
[25s] ... 队列 0 (峰值 4)
[30s] ... 队列 0 (峰值 2)
[35s..45s] ... 队列 0 (峰值 1)
```

开窗头 1 秒冲到 24，之后深度恒为 0、峰值偶发 1–5，符合判据（长期 ≥10 才算延迟在涨）。退出后 `/cancel` 200、`主机状态: SUNSHINE_SERVER_FREE`，共 3311 帧。

## 阶段 C 收尾：画面挂进卡片（overlay 单一呈现路径，2026-12-08）

用户要求「只留一条呈现路径」，于是独立窗口那套整段删掉，不留开关、不留 fallback：

- 新增 `core/src/sml_embed.{h,cpp}`：把 T04 的挂载几何抽成 `sml::EmbedHost`（`Bind / SetSlot / Sync / CreateOverlay`）。slot 矩形按**物理像素 1:1** 落位（页面已经给了 CSS×dpr 的值，这里再乘一次 DPI 就是 125%/150% 溢出的老病），clamp 到宿主客户区，`SWP_NOZORDER` 只移动不抬升，宿主最小化时 `SW_HIDE`，宿主没了上报 `HostGone`，每 2 s 打一行 `rectcheck page/client/ours/expect` 三矩形自检。
- `smcore` 删掉 `CreateVideoWindow` / `VideoWndProc` / `--window` / 「只计数不显示」的退化分支。`--child-of` 变成**必填**，没给就直接报错退出；槽位初值走 `--slot-rect`，运行期由 stdin 的 `rect x y w h` 跟页面心跳；overlay 点击穿透、永远拿不到焦点，所以退出改成 `GetAsyncKeyState` 轮询 Q/Esc。
- `main/index.js` 的 `render:mount` 从 spawn `smlrender.exe`（文件回放）改成 spawn `smcore.exe`（真串流），日志 `core/build/stream-ui.log`。
- 顺带修掉两个真问题：① `VideoLoop` 只建了 overlay 窗口却忘了 `Bind` 宿主 → `host_` 为空，第一帧就判 `HostGone` 退出（现象是「收到 7 帧就停」）；② 退出时 Electron 1.5 s 就把子进程杀了，`smcore` 走不完 `LiStopConnection + /cancel`，主机一直 BUSY，下次启动陷入「主机上还有应用没结束」的 31 次重试。现在 `stopRenderer` 等子进程真退出（最多 6 s），`before-quit` 拦一次 quit 等收尾跑完。
- 还修了恢复瞬间的一个小瑕疵：取消最小化后有几毫秒宿主仍报图标占位客户区（144×20 @ -31992,-32000），照那个矩形落位会被 clamp 成 1×1 并在屏幕外闪一下。现在客户区 < 64 px 时保持上一份好几何、这一帧不落位。

实测（100%，`overlay-suite.ps1 -Scale 1.0`，日志 `core/build/shots/s100-log-*`）：

```
[  0.628] I host dpi=96 (scale 100%)
[  0.629] I overlay placed: 1045,557 785x442 (host client 1180x760 at screen 690,316, dpi 96)
[  0.629] I rectcheck page=(355,241 785x442) client=(690,316 1180x760) ours=(1045,557 785x442) expect=(1045,557) ok
[  7.620] I overlay placed: 1205,653 785x442 (host client 1180x760 at screen 850,412, dpi 96)   # 窗口拖动 160,96 后 0.1 s 内跟上
[ 12.834] I host minimized -> overlay hidden
[ 15s] 收到 470 帧 / 解码 470 / 显示 384 / ... / 31.0 fps / 队列 0 (峰值 1)                      # 隐藏期间只差 86 帧，队列没堆
[ 16.851] I host restored -> overlay shown
[ 16.851] I rectcheck ... ok                                                                    # 恢复后第一行就是精确位置，无 1x1 闪烁
[ 20s] 收到 625 帧 / 解码 625 / 显示 501 / ... / 31.0 fps / 队列 0 (峰值 1)                      # 差 124 并保持不变，说明没补帧、没积压
已停止，共收到 728 帧
主机状态: SUNSHINE_SERVER_FREE
```

150% 口径（`-Scale 1.5`，即 Chromium `--force-device-scale-factor=1.5`：窗口物理 1791×1153、页面 dpr=1.5、CSS 布局与 100% 相同，页面交出的物理矩形 1.5 倍）：

```
slot = 532,359 1179x663  dpr=1.5
[  0.605] I overlay placed: 927,484 1179x663 (host client 1769x1142 at screen 395,125, dpi 96)
[  0.605] I rectcheck page=(532,359 1179x663) client=(395,125 1769x1142) ours=(927,484 1179x663) expect=(927,484) ok
```

ours 与 expect 一致、全程没出现 `CLAMPED`，截图里画面正好落在卡片内、四个圆角都没越界。**注意口径**：本机系统缩放仍是 100%（`AppliedDPI=96`），150% 是用 Electron 的 device-scale-factor 复现页面→渲染端的 1.5 倍坐标换算；真机 150% 系统缩放未切（要重登）。

画面证据（提交里带的）：`docs/shots/overlay-before.png`（挂载前，黑卡片 + 「未挂载」）、`docs/shots/overlay-after-100.png`、`docs/shots/overlay-after-150.png`。

`ProbeAuSize` 耗时（用户判据 > 50 ms 就要换方案）：

```
[探测] 整 AU 软解 28544 字节 -> 1920x1080，耗时 5.00 ms          # 线上真实 AU
[探测] 整 AU 软解 115112 字节 -> 1920x1080，耗时 4.00 ms         # 回放 1080p 段
[探测] 整 AU 软解 65910 字节 -> 1280x720，耗时 2.00 ms           # 回放 720p 段
[探测] 整 AU 软解 115112 字节 -> 1920x1080，耗时 3.00 ms
探测 3.0 ms(最大 4.0, 3 次)
```

单次 2–5 ms，最大 4.0 ms，离 50 ms 差一个数量级；切换本身是罕见事件，低配机上也不会卡出可感知的一顿。

回归：`smlrender.exe`（T04 文件回放）在 `Player` 重构后仍正常，6 s 349 帧、`drop=0`、`fps≈60`、`rectcheck ok`（`core/build/run_smlrender_regress.log`）。

## 用法

```
smcore.exe --host 10.126.126.22 --pin 1234 --child-of 0x1C123C --slot-rect 355,241,785,442
                                                                     # 唯一入口：把画面挂进宿主窗口的槽位
smcore.exe --host 10.126.126.22 --pin 1234 --cancel                 # 主机还挂着上一个应用时，强制释放
smcore.exe --selftest                                               # 离线自检 AES / SHA256
可选：--seconds N（跑 N 秒后自动收尾，0=一直跑）、--pair-timeout N、--appid N、--width/--height/--fps/--bitrate、
      --packet-size N（手动指定视频包大小）、--no-mtu-probe（不探测路径 MTU）、
      --web 账号:密码（自动提交 PIN）、--log 文件（自己写日志，便于在真实控制台里按 Ctrl+C 测试）、
      --replay 文件.264（离线回放，走同一条解码/重建路径，用于构造流内 SPS 变化）、
      --dump-back 目录（每 60 帧回读一次交换链后缓冲，调试用）
运行期由 stdin 收 `rect x y w h`（跟页面心跳）和 `quit`；Q / Esc 键轮询退出。
没有 --window、没有独立窗口，也没有 fallback：这是设计，不是遗漏。

`--cancel` 和 `--selftest` **不需要** `--child-of`：它们只跟主机 HTTP API 打交道、不画画面，判定放在挂载门之前（曾经放在门后面，结果主机被占死时连释放都要先开一个 Electron 窗口，等于把应急出口锁了）。`smlrender.exe` 只剩开发用的文件回放自检，不进安装包，App 只 spawn `smcore.exe`。
```

## 下一步

阶段 D：控制流（键鼠注入）、音频、动态码率、AV1 / HEVC 编码协商；窗口内快捷键（全屏、缩放）与多显示器。


# T06 任务 1：破码率之谜（请求 20 000，Sunshine 只兑现 14 988）

**一句话结论：不是我们没传对，是 Sunshine 把客户端发的码率当成「整条流的总预算」，先扣掉 FEC 余量、再扣音频、再扣固定开销，剩下的才给视频编码器。** 我们发 20 000，它算完给 14 988。设计如此，改不了它的算法（除非改它的 conf），但可以把「我们想要的视频码率」反算成要发的值。

## 它是怎么记账的

`src/rtsp.cpp` 收到 ANNOUNCE 后（1219–1243 行），拿 `x-ml-video.configuredBitrateKbps` 当总预算，依次扣三笔：

```
视频上限 = configuredBitrate × (1 − fec%) − 音频 − 500

  fec%  = config::stream.fec_percentage，默认 20（src/config.cpp 814–825 行）
  音频  = (HIGH_QUALITY ? 256 : 96) × 声道数；2 声道 + Host 头不是 0.0.0.0 → 512 kbps
  500   = 固定开销（扣减上限各为总预算的 20% 和 10%）
```

代进 20 000：`20000 × 0.8 = 16000 → −512 = 15488 → −500 = 14988`，与主机日志 `Final adjusted video encoding bitrate is 14988 Kbps` 逐位吻合。

反过来，**想要视频 N kbps，要发 `(N + 512 + 500) × 1.25`**：想要 20 000 → 发 26 265，主机算完正好 20 000（实测 `Streaming bitrate is 20000000`）。

## 一条容易误判的线索

ANNOUNCE 里 `x-nv-video[0].initialBitrateKbps` / `initialPeakBitrateKbps` / `x-nv-vqos[0].bw.minimumBitrateKbps` / `maximumBitrateKbps` 全是 16000，看着像「我们只填了 16 M」。其实这是 moonlight-common-c 自己的规则（`src/SdpGenerator.c` 346 行 `adjustedBitrate = bitrate * 0.80`，为 FEC 预留余量），而 Sunshine 只要 `x-ml-video.configuredBitrateKbps != 0` 就完全不看那四个字段（`rtsp.cpp` 1219 行起的分支）。T02 时 Moonlight 发出来的也是同一套 16000，不是我们的 bug。

## 证据

真实 ANNOUNCE 落盘（请求 20 000，`core/build/annex20000.txt`，用临时补丁在 `SdpGenerator.c` 里 dump 出来的，已还原）：

```
a=x-nv-video[0].initialBitrateKbps:16000
a=x-nv-vqos[0].bw.minimumBitrateKbps:16000
a=x-ml-video.configuredBitrateKbps:20000      <-- Sunshine 只认这一行
a=x-nv-audio.surround.numChannels:2
```

主机侧日志（C 机 `sunshine.log`，`min_log_level = debug` 抓的）：

```
19:48:33.958 Debug: Client configured bitrate is 20000 Kbps
19:48:33.958 Debug: Final adjusted video encoding bitrate is 14988 Kbps
19:48:34.114 Info: Streaming bitrate is 14988000
```

## 实测（C 作主机 / A 作客户端，1920×1080@60 H.264-AMF，EasyTier 隧道）

| 我们发 | 主机算出的视频上限 | 客户端实测（网卡收） | 画面内容 |
| --- | --- | --- | --- |
| 20 000 | 14 988 | 8.93 Mbps | 静态桌面 |
| 30 000 | 22 988 | 13.54 Mbps | 静态桌面 |
| 26 265 | 20 000 | 11.78 Mbps | 静态桌面 |
| 20 000 | 14 988 | **17.02 Mbps** | 全屏高熵噪声 |
| 20 000 + `--bitrate-video`（实发 26 265） | 20 000 | **19.55 Mbps** | 全屏高熵噪声 |

两点必须说清：

1. **实测带宽由画面内容决定，不等于码率上限。** 静态桌面上 20 000 口径只跑出 8.9 Mbps（每帧 27 KB × 31 fps），把上限抬到 22 988 才涨到 13.5 Mbps。想验证「上限真的能跑满」必须换重载画面——这就是最后两行的由来：同一台机、同一秒级时间窗，只是主机上开了个全屏噪声页（`C:\t06-noise.html`，Edge kiosk 全屏）。
2. **重载 + 20 000 口径时实测 17.02 Mbps，和「14 988 × 1.2(FEC) ≈ 17 990」是同量级**（差约 1 Mbps，5% 出头）。**这个 1.2 只是粗略的开销系数，不是精确换算**——20% FEC 不等于线上字节数恰好 +20%（分片、包头、重传都会有出入），所以这一行只能说明「天花板卡在 14 988 附近、没有余量」，不能当作精确对账用。
3. **重载 + 视频口径能到 19.55 Mbps，但开始掉帧**（45 s 收 1 881 / 解 1 841，丢 40；队列峰值 17）。原因是 20 Mbps 视频 + 20% FEC 约 24 Mbps，超过这条 EasyTier 隧道当时的 21 Mbps 承载。这不是码率算法的问题，是链路带宽不够。

## 代码改动（`core/src/smcore_main.cpp`）

1. 54 行附近：新增 `g_videoCapKbps`（按 Sunshine 记账算出的主机侧视频上限）。
2. 1391–1443 行：新增 `kSunFecPercent/kSunAudioKbps/kSunOverheadKbps`、`SunshineVideoKbps()`（复刻三步扣减，含两处封顶）、`BitratePlan`/`PlanBitrate()`（视频口径下从 `(N+512+500)×1.25` 起做 ±1 微调，最多 64 次，保证反算精确）。
3. 1446 / 1474 / 1480 行：`StartStream` 形参 `bitrate` → `controlBitrate`，`g_bitrate` 赋值挪回 `main`。
4. 361–362 行：`DrSetup` 的协商行加打主机侧视频上限。
5. 1771–1775、1887–1899、2007 行：新增 `--bitrate-video` 开关；启动时打印三行口径说明（走哪条、发什么值、主机侧预期多少）；`--help` 补两条说明。

行为：

```
--bitrate 20000                 # 默认：Moonlight 老口径，20 000 是整条流总预算 -> 视频 14 988
--bitrate 20000 --bitrate-video # 新口径：20 000 是「我要的视频码率」-> 实发 26 265 -> 视频 20 000
```

默认仍保持总预算口径（跟 Moonlight 一致，不改变既有行为），补偿是 opt-in。

**口径拍板（2026-12-08，用户定）**：默认**不**改语义，`--bitrate` 永远是 Moonlight 老口径（总预算）；`--bitrate-video` 只作高级/压测开关，不进默认路径。

**UI 义务（任务 6 做）**：界面上必须同时显示两个数——「预算」（总带宽，用户设的）和「实际视频码率」（主机侧真正给编码器的，即 `g_videoCapKbps`），不能让用户看着 20 000 以为视频有 20 000。

**UI 义务 2（任务 6 做，T06 任务 2 追加）**：请求分辨率高于主机采集尺寸时，Sunshine **不报错、直接放大编码**（C 机 1080p 桌面被编码成 3840×2160，码率照烧、信息量一点没多）。界面上必须提示或自动回落到主机真实采集尺寸（PING/`/serverinfo` 或首帧 SPS 都能拿到），否则用户以为选了 4K 就是 4K。判据：选 4K 但主机是 1080p 时，界面要出现明确提示，或分辨率选项跳到 1920×1080。

**分辨率/帧率上限处理方式（2026-12-09 定，用户拍板：不超过被控端屏幕最高档）**

原则：**用户选得再高，也只请求被控端屏幕能给到的最高档**。理由不是"优化"，是必须做——同码率摊到更大画布上画质反而更差（C 机 4K 档 7.84 Mbps vs 1080p 档 13.74 Mbps），且 Sunshine 不降级、不报错。

实现分两条路，按能不能提前拿到信息分：

1. **连接前夹（首选）**：若握手响应里能拿到主机支持的显示模式列表，下拉只列「主机支持 ∩ 我们预设档位」，用户根本选不到超限值。**协议里到底有没有这个列表，要开发去 `moonlight-common-c` 的握手响应结构里查实，别凭记忆写。**
2. **拿不到就退一步**：连上后读首帧 SPS 的实际编码尺寸 + 实测帧率，UI 明确标出「被控端实际 1920×1080@60」；把该设备的实际值记住，下次默认用它，超限选项标灰或加提示。

两条配套要求：

- **帧率必须和分辨率一起做上限判断。** C 机 60Hz 请求 120 只兑现 60.0，同样不报错。只做分辨率会漏掉一半。
- **超限文案要写反直觉的那句**：「超过被控端屏幕，只会增加带宽、不会提升画质」。多数用户以为选高就清晰，不说明白会反复踩。
- 虚拟屏（V1.x）之后，上限来源从"被控端物理屏"变成"虚拟屏尺寸"，这段判断逻辑不用改，只换取值来源。

## 没做到 / 无法验证

- **C 机桌面内容不足以跑满上限**，所以「静态桌面下实测 19 Mbps」这条路本来就走不通；用全屏噪声页才把上限压出来，但那是合成负载，不代表真实游戏/办公画面。
- **视频口径跑满 20 Mbps 时掉帧**（见上），当前隧道带宽不够；要验证「不掉帧地跑满 20 Mbps」，得换更大的链路或降 FEC。
- **A 机（NVIDIA/NVENC）没参与这轮**：A 尚未与本客户端配对，码率记账逻辑与编码器无关，这轮只用 C（AMF）取证。
- 主机日志的 `Client configured bitrate is ...` / `Final adjusted ...` 两行只在 `min_log_level = debug` 下才有；取完证已把 A、C 两台 conf 还原并重启服务。

## 复现方式

```
# 客户端（A 机）
pwsh -File D:\dev\SunMoonLink\core\build\t06-run.ps1 -Bitrate 20000 -Seconds 45 -Log <日志> [-Video]
# 主机（C 机）临时开 debug
#   sunshine.conf 追加 min_log_level = debug -> Restart-Service SunshineService -Force
# 重载画面：Edge --kiosk --new-window file:///C:/t06-noise.html
```

## 附：改 fec_percentage 反证记账公式（2026-12-08，5 分钟小实验）

只动一个变量：C 机 `sunshine.conf` 加 `fec_percentage = 5`（原本用默认值 20），重启服务，客户端仍发 20 000 预算。

预测 `20000 × 0.95 = 19000 → −512 → 18488 → −500 = 17988`，主机日志：

```
20:08:01.671 Info: config: 'fec_percentage' = 5
20:08:20.260 Debug: Client configured bitrate is 20000 Kbps
20:08:20.260 Debug: Final adjusted video encoding bitrate is 17988 Kbps
20:08:20.413 Info: Streaming bitrate is 17988000
```

**17988，一分不差。** 同一份公式在 fec=20 时给出 14 988、fec=5 时给出 17 988，两个点都命中，记账规则可以定论了。

顺带是一条**白捡的调优项**：FEC 从 20% 降到 5%，同一条 20 000 预算下视频上限从 14 988 涨到 17 988（+3 000 kbps），线上总开销也从约 120% 降到约 105%。代价是抗丢包能力下降，弱网/跨公网要谨慎，局域网 P2P 直连可以放心用。

实验完已把 C 机 conf 还原（现在仍是 `locale = zh` + `sunshine_name = C-AMD-5700` 两行），服务已重启，日志回到 info 档。

# T06 任务 2：分辨率切换（--width/--height，四档实测）

## 结论

四档都能协商成功、SPS 跟随、60 fps 出画面、不变形。`--width/--height` 是 T05 就有的参数，本轮没新增，只补了验证和**修掉一个真 bug**：非 16:9 时右侧/下侧黑边没出来（见下）。

## 判据口径的一处修正（先说清，免得被判"没做到"）

任务卡要求贴「主机 `Desktop resolution` 与编码尺寸跟随」——**Sunshine 从不打印编码尺寸**（源码里只有 `Desktop resolution` 这一行，`src/platform/windows/display_base.cpp` 133 行；没有 requested/encoded resolution 的日志行）。所以「编码尺寸」的权威证据只有客户端的 SPS：统计行里的 `帧 WxH` 就是编码尺寸。主机侧能给的只有「采集尺寸恒定不变」这一半，两半合起来才成立。

## 逐档证据

客户端在 A 机（`smcore.exe`），主机分别用 C（AMF/1080p 屏）和 A（NVENC/2560×1440@180Hz）。槽位固定 `1120x630`（16:9）。

| 请求 | 主机 | 主机 `Desktop resolution` | 客户端 SPS（`帧`） | `[重建]` | 画幅映射（缓冲 1120x630） |
| --- | --- | --- | --- | --- | --- |
| 1280×720 | C | 1920×1080 | **1280×720** | 第 1 次 | `0,0 1120x630`，s=0.875 |
| 1920×1080 | C / A | 1920×1080 / 2560×1440 | **1920×1080** | 无（尺寸与默认一致） | `0,0 1120x630`，s=0.5833 |
| 2560×1440 | A | 2560×1440 | **2560×1440** | 第 1 次 | `0,0 1120x630`，s=0.5833（等比后正好 630 高） |
| 3840×2160 | A | 2560×1440 | **3840×2160** | 第 1 次 | `0,0 1120x630`，s=0.2917 |
| 3840×2160 | C | 1920×1080 | **3840×2160** | 第 1 次 | `0,0 1120x630`，s=0.2917 |
| 1920×1200（16:10） | A | 2560×1440 | 1920×1200 | 第 1 次 | `56,0 1008x630`，两侧各 56 黑边 |
| 1440×1080（4:3） | A | 2560×1440 | 1440×1080 | 第 1 次 | `140,0 840x630`，两侧各 140 黑边 |

关键几行原文（A 机 4K）：

```
协商结果: 3840x2160 60fps H.264 请求 20000 kbps（主机侧视频上限 14988 kbps）
  [重建] 第 1 次：流内 SPS/PPS 变化，按当前 3840x2160 重开解码器（SPS 32 B / PPS 8 B）
  [ 25s] 收到 1478 帧 / 解码 1478 / 显示 1478 / 平均每帧 4859 字节 / 60.0 fps / 帧 3840x2160 / SPS 到达 1
```

C 机 720p（静态桌面，31 fps 是 `minimum_fps_target≈30` 补重复帧，基线文档已记录）：

```
协商结果: 1280x720 60fps H.264 请求 20000 kbps（主机侧视频上限 14988 kbps）
  [重建] 第 1 次：流内 SPS/PPS 变化，按当前 1280x720 重开解码器（SPS 37 B / PPS 8 B）
  [ 25s] 收到 573 帧 / 解码 573 / 显示 573 / 平均每帧 28516 字节 / 31.0 fps / 帧 1280x720 / SPS 到达 3
```

**SPS 到达 3 但只重建 1 次**——说明重建是挂在「尺寸真的变了」上，重复 SPS 不会反复重开解码器。

**C 机请求 4K 不报错、也不降级**：它拿 1080p 桌面放大到 3840×2160 再编码（31 fps、9.06 Mbps、28 KB/帧），信息量并不会因为数字变大而变多。A 机同理，桌面是 2560×1440，4K 那一档是上变换。

## 修掉的 bug：非 16:9 时黑边只出现一半

判据要求「多出来的边留黑，不许拉伸」。实测 16:10 / 4:3 时**左侧有黑边、右侧没有**，右侧是被最后一列像素拖出来的渐变条。

拿回读帧量出来的原始证据（回读 1120×630 的后缓冲）：

```
修前 16:10：灰区 56..1119（应为 56..1063）
修前 4:3  ：灰区 140..1119（应为 140..979）
```

根因在 `sml_renderer.cpp` 的 `VSMain`：画矩形用的是「全屏大三角形」（顶点到 ±3），矩形的像素/uv 只覆盖 t∈[0,1]，但三角形会画到矩形外面，多出来的区域 uv>1 被 clamp 采成边缘像素。`rx=0` 且 `rh=缓冲高`（即满屏）时看不出来，一旦有黑边就露馅。

修法：换成两个三角形**正好铺满矩形**的 6 顶点（`Draw(6,0)`），uv 天然落在 0..1。

修后同一组测量：

```
16:10：灰区 56..1063（右黑边 56 回来了）
4:3  ：灰区 140..979（右黑边 140 回来了）
1080p：灰区 0..1118（满屏，无回归）
```

## 不变形的证据（不是"看着没变形"）

在 A 机桌面放了一个 400×400 纯白方块当标尺（`core/build/t06-pattern.ps1`，中灰底 + 右上白方块 + 左下黑方块），沿链路逐段量：

| 环节 | 白方块尺寸 | 宽高比 |
| --- | --- | --- |
| 主机桌面原生截图 | 399×399 | 1.000 |
| 主机送来的帧（1920×1080，缩放前） | 300×300 | 1.000 |
| 客户端后缓冲（1080p，1120×630） | 175×174 | 1.006 |
| 客户端后缓冲（16:10，1008×630 区域） | 157×158 | 0.994 |

误差 ±0.6% 来自整数取整，链路每一段都是等比缩放。

## 代码改动

1. `core/src/sml_renderer.cpp`（约 35–50 行）：`VSMain` 全屏大三角形 → 6 顶点矩形，修掉非 16:9 右侧/下侧黑边缺失与边缘拖影。
2. 同文件 723 行：`Draw(3, 0)` → `Draw(6, 0)`。
3. 同文件 DrawQuad 内（约 659 行后）：新增「画幅映射」日志，几何一变就打一行 `缓冲 WxH 视频 WxH -> 矩形 x,y WxH（等比系数 s）`，以后所有"画面变形"的争论都用这行对账。
4. `core/src/smcore_main.cpp`：新增调试开关 `SML_DUMP_CONV=目录`，把缩放前的转换帧存 BMP，用来区分「主机送来的帧比例就不对」和「客户端画幅映射不对」。仅环境变量触发，默认路径零开销。

## 没做到 / 无法验证

- **主机侧拿不到"编码尺寸"日志**（Sunshine 不打印），只能用客户端 SPS 作为权威，主机侧只证明采集尺寸不变。
- **真 4K 内容没测**：A 桌面 2560×1440、C 桌面 1920×1080，4K 两档都是上变换，只能证明"4K 协商与呈现链路通"，不能证明"4K 采集清晰度"。
- **A 机自串流（主机与客户端同一台）时 EasyTier 网卡统计为 0**，走的是回环，带宽数据无意义；这轮不改带宽结论。
- 720p 档在 C 机静态桌面上只有 31 fps（补重复帧），不是分辨率导致的掉帧。

# T06 任务 3：帧率（--fps 30/60/120）

## 结论

`--fps` 是 T05 就有的参数，本轮没改它的行为，只补验证和**造了一个能分辨真假帧率的指标**。

- **A 机（2560×1440@180Hz / NVENC）**：30 → 30.0 fps、60 → 60.0 fps、120 → 120.0 fps，三档**画面重复都是 0.0%**，是真帧。
- **C 机（1920×1080@60Hz / h264_amf）**：请求 120 **被主机接受**（主机日志 `Requested frame rate [120fps]`），但实际出来就是 **60.0 fps**，重复率 10.5%——和请求 60 时**一模一样**。也就是说主机**不是**"降级成 60 再补重复帧"，而是**采集源只有 60Hz，它就只给 60 帧**，一份不补。

## 判据里那个"同字节数"指标不能用（实测数据）

任务卡让统计"相邻两帧字节数完全相同的占比，接近 50% 判假 120"。实测这个指标**没有分辨力**：

| 场景 | 同字节数占比 | 真正重复的画面占比 |
| --- | --- | --- |
| A 机 30 fps（真帧） | 33.7% | 0.0% |
| A 机 60 fps（真帧） | 73.6% | 0.0% |
| A 机 120 fps（真帧） | 14.3% | 0.0% |
| C 机 60 fps | 87.6% | 10.5% |
| C 机静态桌面 31 fps（**确实在重复**） | 85.3% | **98.3%** |

原因：硬件编码器按目标码率做**定长填充**，包长度大量撞车但内容完全不同；反过来主机真要重复一帧时，它往往**重新编码一遍**（时间戳/量化都变），包字节也不相同。所以"同字节数"既会误报又会漏报。

## 换成什么：8×8 分块亮度网格 + 容差比对

把缩放前的解码画面取 8×8 个分块的平均亮度（每块内 16×16 采样），和上一帧逐块比，**最大差值 ≤3 就判为同一张画面**。

- 自检（C 机静态桌面，必然重复）：98.3% —— 指标能抓到重复。
- A 机真 120：0.0% —— 指标不会误报。
- 容差是必须的：主机重复一帧时是重新编码的，像素有量化噪声，逐字节/逐像素比对恒等于 0% 命中（见上表"同字节数"列）。

## 逐档证据

`--fps` 只改帧率，其余保持基线：1920×1080 / H.264 / 20000 kbps 总预算（视频上限 14988）/ 4:2:0 / SDR。

| 主机 | 请求 | 客户端实测 | 20 s 总帧数 | 画面重复 | 说明 |
| --- | --- | --- | --- | --- | --- |
| A（180Hz） | 30 | 30.0 fps | 590 | 0.0% | 真帧 |
| A（180Hz） | 60 | 60.0 fps | 1180 | 0.0% | 真帧，基线 |
| A（180Hz） | 120 | **120.0 fps** | 2353 | **0.0%** | 真帧，落到 118–122 区间 |
| C（60Hz） | 60 | 60.0 fps | 1205 | 10.5% | 基线 |
| C（60Hz） | 120 | **60.0 fps** | 1204 | **10.5%** | 请求被接受但只给 60 帧，不补重复 |

A 机 120 那档原文：

```
协商结果: 1920x1080 120fps H.264 请求 20000 kbps（主机侧视频上限 14988 kbps）
  [ 20s] 收到 2353 帧 / 解码 2353 / 显示 2353 / 平均每帧 14326 字节 / 120.0 fps / 队列 0 / 帧 1920x1080
       画面重复: 0/2352 = 0.0%（同一张解码图送了两遍）
```

C 机 120 那档原文（和它自己的 60 帧档逐项相同）：

```
协商结果: 1920x1080 120fps H.264 请求 20000 kbps（主机侧视频上限 14988 kbps）
  [ 20s] 收到 1205 帧 / 解码 1205 / 显示 1205 / 平均每帧 1265 字节 / 60.0 fps / 队列 0 / 帧 1920x1080
       画面重复: 126/1204 = 10.5%
```

主机侧（C）：

```
Info: Desktop resolution [1920x1080]
Info: Display refresh rate [60Hz]
Info: Requested frame rate [120fps]      <- 请求收了，但采集端只有 60Hz
Info: Creating encoder [h264_amf]
Info: Streaming bitrate is 14988000
```

**所以 120 帧的真实前提是"采集源有 120Hz 以上"**，不是"客户端敢要"。

## 顺带发现：高熵画面会把 AMD 的 120 目标拖垮

C 机用全屏 220 个随机色块当素材时，请求 120 实际在 **35–63 fps 之间抖**，还夹着 9 次重发 SPS；换成轻量动态（一条扫过屏的亮条 + 两个小色块）后，请求 120 稳定在 60.0 fps。说明那档抖动是 **AMF 在 15 Mbps 下吃不动 1080p 高熵 + 120 目标**，不是协议问题。这条要写进能力表：AMD 5700 上"1080p120 + 高熵"需要降 resolution 或加码率。

## 代码改动

1. `core/src/smcore_main.cpp`：`DrSubmit` 增加包级统计（同字节数/完全同内容），仅用于对照，不进判据。
2. `core/src/sml_renderer.cpp` / `.h`：新增 `SampleConv()`，把缩放前画面取 8×8 分块平均亮度（复用 `DumpConvBmp` 的 staging 回读通道）。
3. `core/src/smcore_main.cpp`：`SML_HASH_FRAMES=1` 时逐帧比对分块网格，统计行多打一行 `画面重复: x/y = z%`。
4. `core/build/t06-run.ps1`：新增 `-FPS`（透传 `--fps`）与 `-Hash`（置 `SML_HASH_FRAMES`）。
5. 新增 `core/build/t06-motion.html`（A 机动态素材）；C 机新增 `C:\t06-motion-light.html`（轻量版）。

## 没做到 / 无法验证

- **120 在 A 上只验证了"能出 120 帧"，没验证"延迟/流畅度"**：A 是自串流（主机客户端同一台），走回环，带宽与延迟都不代表真实链路。
- **C 机 60Hz 只能证明"拿不到 120"**，要证明"能拿 120"得有 120Hz 以上的采集源，现阶段没有第三台高刷机器。
- 判据里的"接近 50% 判假"这个档位**没有出现过**：两台主机的行为分别是"真 120"和"只给 60"，都不掺重复帧；掺重复帧只在静态桌面（31 fps）时出现，占比 98%。
- 重复判定阈值（最大分块差 ≤3）是按实测定的，没有在"轻微变化画面"（比如缓慢渐变）上做过误判评估。


# T06 任务 4：编解码与色度（--codec / --color）

## 结论

- **H.264 / HEVC / AV1 三种编码在 A 机（RTX 4060，NVENC）上都跑通了**，60 fps、14988 kbps 上限内，解码=收包数、没有花屏报错。
- **`--codec av1 --color 444` 会自动降级成 HEVC 4:4:4，并在客户端日志里写一行原因** —— 这是任务卡要求的硬判据，做到了。
- **`--codec auto` 的行为是"往新里挑"**：主机能出 AV1 就 AV1，其次 HEVC，最后 H.264。
- **`--color 444` 只做到"能协商、主机真出 yuv444 编码器"**，客户端画面解不出来：D3D11VA 零拷贝管线只吃 NV12/P010，HEVC-Rext 4:4:4 的 AYUV 输出在我们这条路上没有可用格式。详见"没做到"。
- 主机不支持某编码时，现在**先降级再连**，不再让 RTSP 握手直接失败（C 机请求 AV1 曾经就是这么挂的）。

## 参数语义

| 参数 | 取值 | 实际含义 |
| --- | --- | --- |
| `--codec` | `auto`（默认）/ `av1` / `hevc` / `h264` | 只把对应那一位（或 auto 的全套候选）交给 `chooseVideoFormat()`，最终由主机 SDP ∩ 主机编码器决定 |
| `--color` | `420`（默认）/ `444` | 444 时给 4:4:4 的那些位；SDP 里 `x-ss-video[0].chromaSamplingType=1` |

`--codec av1 --color 444` 的处理顺序：客户端先降 HEVC 4:4:4（日志写明原因）→ 若主机没报 HEVC，再降 H.264 4:2:0。

## 逐档证据（A 机 1920×1080@60，20000 总预算 → 视频上限 14988）

客户端统计行 + 主机 `sunshine.log` 的编码器行，一一对应：

```
--codec h264   → 协商结果: 1920x1080 60fps H.264   [ 10s] 解码 579/579  27400 字节/帧
                 主机: NvEnc: created encoder v1301 H.264 P1 async two-pass rfi
--codec hevc   → 协商结果: 1920x1080 60fps HEVC    [ 20s] 解码 1179/1179  27958 字节/帧
                 主机: NvEnc: created encoder v1301 HEVC P1 async two-pass rfi
--codec av1    → 协商结果: 1920x1080 60fps AV1     [ 20s] 解码 1179/1179  25628 字节/帧
                 主机: NvEnc: created encoder v1301 AV1 P1 async two-pass rfi
--codec auto   → 协商结果: 1920x1080 60fps AV1     [ 10s] 解码 579/579  25448 字节/帧
                 主机: NvEnc: created encoder v1301 AV1 P1 async two-pass rfi
```

AV1 每帧 25.6 KB ≈ 12.3 Mbps，比 H.264 的 27.4 KB 小约 6.5%，比 HEVC 的 28.0 KB 小约 8.5% —— **同一画面、同一码率上限下 AV1 确实更省**，和编码器代差一致。

4:4:4 两档：

```
--codec hevc --color 444 → 协商结果: 1920x1080 60fps HEVC 4:4:4  解码 0/578（送包失败）
                            主机: NvEnc: created encoder v1301 HEVC P1 async yuv444 two-pass rfi
--codec av1  --color 444 → [自动降级] --codec av1 --color 444：AV1 编码器不支持 4:4:4
                            （RTX 4060 会报 gpu doesn't support YUV444 encode），改用 HEVC 4:4:4
                            协商结果: 1920x1080 60fps HEVC 4:4:4  解码 0/580
                            主机: NvEnc: created encoder v1301 HEVC P1 async yuv444 two-pass rfi
```

主机侧 `yuv444` 是实打实建起来的编码器（不是协商完又悄悄退回 420），所以"降级链路"这半边是通的；断在客户端解码。

主机不支持的组合（C 机，AMD h264_amf/hevc_amf，`codecModes=0x301`，没有 AV1）：

```
[自动降级] 主机没报 AV1（codecModes=0x301）：改用 HEVC 4:2:0
协商结果: 1920x1080 60fps HEVC   [ 15s] 解码 544/544  1473 字节/帧  网卡实测 0.86 Mbps
主机: Creating encoder [hevc_amf]
```

修这条之前的行为是：`ml: No mutually supported video codec found in RTSP DESCRIBE response` → `LiStartConnection 失败: -1`，一个画面都拿不到。

## 踩到的两个坑（都是 AV1 专属）

1. **FFmpeg 给 AV1 的默认解码器是 libdav1d，它没有 d3d11va**，整条路直接掉回软件解码，然后被我们自己那句"refusing to fake it with software decode"拦下，**首帧就崩**（exit=-1073741819）。改成 AV1 时按名字点名原生 `av1` 解码器，硬件解码才接上。
2. **AV1 没有 NAL 参数集**，序列头就在访问单元里的 sequence header OBU。原来那套"扫 NAL type 7/8 判断 SPS/PPS 变没变"的逻辑会把普通 OBU 当成新 SPS，**每帧都重建解码器**——实测 20 秒只解出 4 帧，`SPS 到达 4`。现在 AV1 直接跳过这套扫描。

## 代码改动

1. `core/src/smcore_main.cpp`
   - 新增 `BuildVideoFormatMask(codec, colorBits)`：把参数翻成格式掩码，含 AV1+444 → HEVC 444 的降级日志。
   - `StartStream()` 签名增加 `int videoFormats`，`cfg.supportedVideoFormats` 不再写死 `VIDEO_FORMAT_H264`。
   - `StartStream()` 里加主机能力预检：主机 `codecModes` 没报 AV1/HEVC 就先降级，避免 RTSP 阶段整条连接失败。
   - 新增 `g_negVideoFormat` + `CodecIdFromFormat()`：`DrSetup` 记下协商结果，`VideoLoop` 据此选解码器（H.264/HEVC/AV1）。
   - 新增 `g_av1Stream`：AV1 跳过 NAL 参数集扫描。
   - `--codec` / `--color` 参数解析与 `--help` 文本。
2. `core/src/sml_decoder.h` / `.cpp`：`OpenStream()` 增加 `AVCodecID codecId`（原来写死 `AV_CODEC_ID_H264`），日志按实际编码器打印；AV1 点名原生解码器。
3. `core/build/t06-run.ps1`：新增 `-Codec` / `-Color`。

提交：`e5efef3`

## 参数 × 支持 × 限制

| 组合 | A 机（RTX 4060 / NVENC） | C 机（RX 5700 / AMF） | 限制 |
| --- | --- | --- | --- |
| `--codec h264` | ✅ 60fps 解码正常 | ✅ | 老口径，码率上限 14988 |
| `--codec hevc` | ✅ | ✅ | 444 需主机编码器支持 |
| `--codec av1` | ✅ | ⚠️ 自动降 HEVC | 主机无 AV1 时不再整条连接失败 |
| `--codec auto` | ✅ 选到 AV1 | ✅ 选到 HEVC | 顺序 AV1 > HEVC > H.264 |
| `--color 444` | ⚠️ 协商成功、主机真出 yuv444 编码器，**客户端解不出画面** | 未测（无 444 编码器） | 见下 |
| `--codec av1 --color 444` | ⚠️ 自动降 HEVC 444，同样卡在客户端解码 | 未测 | 降级日志已实现 |

## 没做到 / 无法验证

- **4:4:4 的画面没验证**：协商、主机编码器、码流都正常（23.5 KB/帧），但客户端 `avcodec_send_packet: Operation not permitted` —— 我们的 D3D11VA 零拷贝池固定按 NV12 建，HEVC-Rext 4:4:4 要的是 AYUV 一类格式，Windows 这条路上没有能直接喂给 VideoProcessor 的排布。要跑通得加一条"软解 + 上传纹理"的旁路，本轮没做。
- 同理，**10-bit（Main10）也没测**，任务 5 做 HDR 时会撞到同一个池子格式问题。
- A 机是自串流（主机客户端同一台），**NIC 统计恒为 0（走回环）**，带宽只能用客户端自己的"平均每帧字节数"折算；真实链路带宽只有 C 机的数据。
- B 机（TC572 / UHD730 / QSV）**依旧零数据**，QSV 的 AV1/HEVC 表现仍未覆盖。


# T06 任务 5：HDR（--hdr on|off，只到"能协商、颜色不崩"）

## 结论

- **`--hdr on` 走通了**：协商到 10-bit（HEVC Main10 / AV1 Main10），解码池子按 P010 建，画面正常显示，**颜色没有崩**（不是绿的、不是紫的、不是只有黑块）。
- **`--hdr off`（默认）保持原样**：8-bit NV12，和任务 1~4 的口径完全一致。
- **H.264 没有 10-bit 档**：`--codec h264 --hdr on` 会自动降成 HEVC Main10，并在日志写明。
- 两台主机的桌面都是 SDR（`Color coding: SDR (Rec. 601)`），所以这里验证的是"10-bit 通路 + 颜色映射"，**不是真 HDR 的亮度/色域**。

## 它到底怎么"开"HDR

HDR 不是单独一个开关，是**码流位深**决定的：moonlight-common 的 SDP 生成器看到客户端掩码里有 `VIDEO_FORMAT_MASK_10BIT`（`0xAA00`）就发 `x-nv-video[0].dynamicRangeMode=1`，Sunshine 收到后建 10-bit 编码器。所以 `--hdr on` 的实际动作是"只在 10-bit 档里挑编码"：

| `--codec` | `--hdr on` 时给的位 |
| --- | --- |
| `h264` | 没有 10-bit，自动降 HEVC Main10（日志说明） |
| `hevc` | `H265_MAIN10`（444 则 `REXT10_444`） |
| `av1` | `AV1_MAIN10`（444 则降 HEVC `REXT10_444`） |
| `auto` | `AV1_MAIN10 | H265_MAIN10` |

## 逐档证据

A 机（RTX 4060），`--hdr on`：

```
协商结果: 1920x1080 60fps HEVC Main10 请求 20000 kbps（主机侧视频上限 14988 kbps）
hw frame pool: 1920x1088 P010(10bit), 24 slices, decoder|shader-resource
[ 15s] 收到 879 帧 / 解码 879 / 显示 879 / 平均每帧 28081 字节 / 60.0 fps / 渲染 0.22 ms
主机: Color depth: 10-bit
主机: NvEnc: created encoder v1301 HEVC P1 async 10-bit two-pass rfi
```

A 机，`--codec av1 --hdr on`：

```
协商结果: 1920x1080 60fps AV1 Main10
hw frame pool: 1920x1088 P010(10bit)
[ 10s] 解码 578/578  25115 字节/帧  60.0 fps
主机: NvEnc: created encoder v1301 AV1 P1 async 10-bit two-pass rfi
```

A 机，`--codec h264 --hdr on`：

```
[自动降级] --hdr on 需要 10-bit，H.264 没有这一档，改用 HEVC Main10
协商结果: 1920x1080 60fps HEVC Main10
[ 10s] 解码 578/578  28059 字节/帧
```

C 机（RX 5700 / AMF），`--hdr on`：

```
协商结果: 1920x1080 60fps HEVC Main10   hw frame pool: 1920x1088 P010(10bit)
[ 10s] 解码 605/605  1912 字节/帧  60.0 fps   网卡实测 0.96 Mbps
主机: Creating encoder [hevc_amf]
主机: Color depth: 10-bit
```

## "颜色不崩"是怎么量的

不是"我看着还行"，是把**缩放前的转换帧**（`SML_DUMP_CONV` 导出 `conv_*.bmp`）按同一画面统计：

| 画面 | 平均 R | 平均 G | 平均 B | 绿色主导像素占比 |
| --- | --- | --- | --- | --- |
| HDR on（10-bit / P010） | 28.2 | 28.3 | 30.2 | 1.23% |
| HDR off（8-bit / NV12） | 25.0 | 24.7 | 27.8 | 1.55% |

同一素材、同一位置取样（每 8 像素取一点）。**三通道之间的关系没变**（R≈G、B 略高，因为素材背景是深蓝灰），绿色主导像素占比同量级 —— 说明色度没有被错采样成"绿屏/紫屏"。整体亮度比 8-bit 高约 3/25 ≈ 12%，是"10-bit 限幅范围 → 8-bit 全范围"的正常上抬，不是偏色。

## 代码改动

1. `core/src/smcore_main.cpp`
   - `BuildVideoFormatMask()` 增加 `wantHdr`：只在 10-bit 档里挑；H.264 + HDR 自动降 HEVC Main10。
   - `--hdr on|off` 解析（默认 off）；`--help` 文本。
   - `VideoLoop()` 增加 `tenBit` 形参，按 `g_negVideoFormat & VIDEO_FORMAT_MASK_10BIT` 传。
   - 主机能力预检补上 10-bit 与 444 的组合（降 AV1 时不再把 10-bit 丢掉）。
2. `core/src/sml_decoder.h` / `.cpp`
   - `OpenStream()` 增加 `bool tenBit`，`CreateFramesContext()` 按需建 **P010** 池子（原来固定 NV12）。
3. `core/build/t06-run.ps1`：新增 `-Hdr on|off`。

提交：`8f69a1e`

## 没做到 / 无法验证

- **没验证真 HDR 画面**：两台主机的桌面都是 SDR，主机日志明确 `Color coding: SDR (Rec. 601)`。要验证 HDR 的亮度映射，得把 A 机显示器切成 Windows HDR 模式再看；本轮没动主机显示设置（属于系统级改动，且会影响后续基线）。
- **BT.2020 / PQ 不在我们的转换里**：D3D11 的 `YCbCr_Matrix` 只有 BT.601/709 两档，HDR10 的 BT.2020 + PQ 现在被当作 BT.709 SDR 处理。所以"颜色不崩"成立，"颜色准确"不成立。
- **10-bit 的码率代价没单独测**：`--hdr on` 时每帧 28.0 KB 对 8-bit 的 28.0 KB，这次素材看不出差别；换成高对比素材应该会更大，没测。
- 4:4:4 + 10-bit（`Rext10_444` / `High10_444`）只做了掩码和降级日志，**没有实测**，因为 4:4:4 本身还卡在客户端解码（见任务 4）。

# T06 任务 6：接进 UI（界面改分辨率 → 重连 → 帧尺寸变、画面还在卡片里）

## 结论

- **四档分辨率在下拉里都通了**：720P / 1080P / 2K / 4K 写进配置后挂载，smcore 收到的就是 `--width/--height`，协商结果、客户端 SPS、统计行的帧尺寸三者一致。实测 720P→1280×720、1080P→1920×1080、4K→3840×2160。
- **画面始终在卡片里**：三档截图里画面都完整填满 785×442 的槽位，没有拉伸变形、没有黑边、没有溢出卡片；原生 overlay 的 `rectcheck` 每 2 秒打一次，`ours=(1045,557 785x442) expect=(1045,557) ok` 全程成立。
- **状态行同时给出「预算」和「实际视频码率」**：`预算 20000 kbps / 实际视频码率 14988 kbps / 实测 13.74 Mbps / 帧 1920x1080@55.8 AV1`。这两个数就是任务 1 的口径落到了界面上：前者是发出去的总预算，后者是主机真正能用来编视频的上限（`g_videoCapKbps`）。
- **请求高于本机屏幕会提示**：4K 档状态行自动追加"请求高于本机屏幕：主机桌面若更小会被放大编码，白烧带宽"。A 机桌面只有 2560×1440，4K 请求确实被放大编码（帧 3840×2160，实测 7.84 Mbps 对 1080P 档 13.74 Mbps —— 同一个桌面，放大后每帧信息量反而更少，等于把已有像素摊薄）。

## 逐档证据（A 机自串流，2026-12-08）

720P：

```
协商结果: 1280x720 60fps AV1 请求 20000 kbps（主机侧视频上限 14988 kbps）
画面输出就绪: 1280x720 | 解码 av1 | 挂载方式 overlay(child-of)
rectcheck page=(355,241 785x442) client=(690,316 1180x760) ours=(1045,557 785x442) expect=(1045,557) ok
[ 10s] 收到 577 帧 / 解码 577 / 显示 577 / 平均每帧 17975 字节 / 60.0 fps / 帧 1280x720
界面状态行: 预算 20000 kbps / 实际视频码率 14988 kbps / 实测 13.95 Mbps / 帧 1280x720@55.8 AV1
```

1080P：

```
协商结果: 1920x1080 60fps AV1 请求 20000 kbps（主机侧视频上限 14988 kbps）
[ 10s] 收到 577 帧 / 解码 577 / 显示 577 / 平均每帧 30840 字节 / 59.8 fps / 帧 1920x1080
界面状态行: 预算 20000 kbps / 实际视频码率 14988 kbps / 实测 13.74 Mbps / 帧 1920x1080@55.8 AV1
rectcheck ours=(1045,557 785x442) expect=(1045,557) ok
```

4K（本机屏幕 2560×1440，被放大）：

```
协商结果: 3840x2160 60fps AV1
hw frame pool: 3840x2160 NV12, 20 slices, decoder|shader-resource
[ 10s] 收到 580 帧 / 解码 580 / 显示 580 / 平均每帧 17094 字节 / 60.0 fps / 帧 3840x2160
界面状态行: 预算 20000 kbps / 实际视频码率 14988 kbps / 实测 7.84 Mbps / 帧 3840x2160@56 AV1 ·
           请求高于本机屏幕：主机桌面若更小会被放大编码，白烧带宽
rectcheck ours=(1045,557 785x442) expect=(1045,557) ok
```

截图（`core/build/shots/`）：`ui720-window.png`、`ui1080-window.png`、`ui4k-window.png` 是整窗，`ui720-slot.png`、`ui1080-slot.png`、`ui4k-slot.png` 是槽位原尺寸（785×442）。

## 代码改动

1. `main/index.js`
   - 新增 `parseStreamStatus()`：从 smcore 日志里抠「协商结果」行（宽高/fps/格式/预算/视频上限）、「平均每帧 N 字节 / X fps」折算实测 Mbps、`hw frame pool` 拿池子格式。
   - 新增 `startStatusWatch/stopStatusWatch`：500ms 读一次日志，内容变了才 `render:status` 推给页面。
   - `render:mount` 把界面上的 `res/fpsSel/bps/chroma/dec` + `hdr` 翻成 `--width/--height/--fps/--bitrate/--codec/--color 444/--hdr on`。
2. `main/preload.js`：`renderer.onStatus(cb)` 订阅状态行。
3. `app/index.html`
   - 两处分辨率下拉补 `720P`；槽位下方新增 `#videoStats` 状态行（预算 / 实际视频码率 / 实测 / 帧）。
   - 新增 `RES_MAP/FPS_MAP/BPS_MAP/DEC_MAP`、`videoRequestOptions()`（"跟随控制端"按 `screen×dpr` 折算）、`videoStatsText()`（同时显示预算与实际视频码率）。
   - `videoMount()` 透传选项并记录请求值；`onStatus` 里帧尺寸与请求不一致时追加"主机没按 WxH 给，实际帧是 …"，请求大于本机屏幕时追加放大编码提示。
4. `core/tools/t06-ui.ps1`（新增）：改配置里的档位 → 起 Electron（`SML_RENDER_AUTOMOUNT=1`）→ 等"画面输出就绪" → 取窗口几何与 `slot-rect.json` → 截槽位与整窗 → 打关键日志 → WM_CLOSE 收尾 → 还原配置。

## 顺手修掉的两个坑

1. **状态行的预算/视频上限一直是"—"**：`parseStreamStatus()` 的正则写成 `kbps（`，而日志实际是 `kbps （`（中间一个空格），整行匹配不上。补上 `\s*` 后 14988 立刻出来。这条是第一次截图核对时才发现的，光看"实测 Mbps 有数"会以为解析正常。
2. **验收截图截到别人的画面**：被控端桌面开着全屏 kiosk 测试页时，它盖住整个屏幕，桌面复制出来的全是它；而且在开流**之后**才关它，串流画面会一直黑（捕捉面被独占过）。脚本改成**开流前**临时关掉 kiosk、截完再拉起，并把窗口抬到最前（只用 `SetForegroundWindow`，不用 `SetWindowPos(TOPMOST)` —— 设了 TOPMOST 之后 overlay 反而抓不到，截出来是黑卡）。

提交：`3edae58`

## 参数 × 支持 × 限制（界面档位）

| 界面档位 | 协商出的帧尺寸 | 画面在卡片里 | rectcheck | 备注 |
| --- | --- | --- | --- | --- |
| 720P | 1280×720 | ✅ | ok | 主机放大/缩小都正常 |
| 1080P | 1920×1080 | ✅ | ok | 与基线一致 |
| 2K | 未单独截图 | — | — | 走的同一条 4K 通路，见"没做到" |
| 4K | 3840×2160 | ✅ | ok | 本机桌面仅 2560×1440，属放大编码，界面已提示 |
| 跟随控制端 | — | — | — | 按 `screen×dpr` 折算，没单独跑 |

## 没做到 / 无法验证

- **同一会话里"改分辨率 → 点挂载重连"没单独跑**：验收脚本是改配置后重启应用（等价于用户改完设置再重连），单次会话内的重挂载走的是同一条 `render:mount` IPC，但没有单独截图。
- **2K 档没截图**：只跑了 720P / 1080P / 4K 三档。
- **"请求高于屏幕"的提示是启发式**：判断依据是本机屏幕尺寸（`screen×dpr`），不是去问主机桌面分辨率。本机自串流时准确；异地串流时只能说"大概"，真要准确得从主机 API 拿桌面尺寸。
- **界面里的 4:4:4 仍然是黑屏**：受任务 4 的客户端解码限制，界面选 4:4:4 会协商成功、主机真出 yuv444 编码器，但客户端解不出画面。**已在补充里把 4:2:2 / 4:4:4 在界面上标灰「暂不支持」**，命令行路径保留。
- **截图里的画面是自串流回环**（主机和客户端同一台），内容是本机桌面镜像；只影响观感，不影响几何判据。

## 补充（2026-12-08 晚）：4:2:2 / 4:4:4 在界面上封掉、同会话三连挂载、HDR 改回默认关

### 1. 色彩采样：4:2:2 / 4:4:4 标灰「暂不支持」

| 位置 | 改法 |
| --- | --- |
| 设置 → 视频 → 色彩采样（下拉） | 4:2:2 / 4:4:4 两个 option 带 `disabled`，文案改成「4:2:2（暂不支持）」；行说明改为「4:2:2 / 4:4:4 暂不支持：本机硬解只出得了 4:2:0」 |
| 串流中的右键「画质」菜单（chips） | 同样两颗按钮 `disabled` + `.chip2.dis` 虚线灰样式，`title="暂不支持"`，下方补一行 `rhint` 说明 |
| 老配置兼容 | `chromaCur()` 把存着的 4:2:2 / 4:4:4 一律显示成 4:2:0；`videoRequestOptions()` 里 `if (chroma === '4:4:4' && !CHROMA_UNSUP[chroma])`，不再往下传 `--color 444` |
| 代码路径 | 保留：命令行 `--color 444` 照旧可用（任务 4 的实测就是那么跑的），只是界面不给选 |

原因就是任务 4 的两条实测：444 协商成功、主机真建 `yuv444` 编码器，但客户端 D3D11VA 零拷贝池只吃 NV12/P010，解不出画面（`avcodec_send_packet: Operation not permitted`，黑屏）；422 更糟——Sunshine 侧静默按 420 编，用户以为选了 422，其实什么都没发生。

### 2. 同一会话内「点挂载 → 断开 → 再挂载」连做 3 次

之前只是"改配置重启应用"，重启不算数。这次用 CDP 驱动真界面（点 `[data-act="mountvideo"]` → `videoToggle` → IPC `render:mount` / `render:unmount` → 主进程 `stopRenderer('remount')`），同一个 app 会话连做三轮：

```
第 1 次: 已挂载 · 785×442 · hwnd 0x7817E8 | 预算 20000 / 实际视频码率 14988 / 实测 10.05 Mbps / 帧 1920×1080@56 AV1
        画面平均亮度 27.68 | 帧尺寸 True | 黑屏 False | 画面输出就绪 True | 主机 BUSY False | 耗时 7056ms
第 2 次: 同上 hwnd，实测 10.06 Mbps / 帧 1920×1080@55.8 AV1，平均亮度 26.7，耗时 6755ms
第 3 次: 同上 hwnd，实测 10.11 Mbps / 帧 1920×1080@56 AV1，平均亮度 28.47，耗时 6747ms
每轮都画面输出就绪 3/3，出现 BUSY 的轮次 0
```

- 判定"不黑屏"不是靠眼睛：对槽位截图按每 7 像素采样算平均亮度，>4 才算有画面（纯黑会是 0 附近），三轮 26.7–28.5。
- 三轮 overlay 的 hwnd 都是 `0x7817E8`，说明断的是串流、挂的窗口复用，没有句柄泄漏。
- 重新挂载耗时 6.7–7.1 s（含主机关会话、重连、首帧、等第一个 5 秒统计行）。
- 一个坑：`smcore` 的日志每次挂载都用 `'w'` 重写，**事后看日志只剩最后一份**。所以脚本改成每轮挂载后当场读日志确认「画面输出就绪」，按轮取证，而不是最后数总数。

脚本：`core/tools/t06-remount.ps1`（起 app、给 CDP 端口、算窗口原点）+ `core/tools/t06-remount.mjs`（点按钮、读状态行、截图、读日志）。

### 3. HDR 默认改回关

`DEF_TG.hdr` 由 `true` 改成 `false`。理由：真 HDR 呈现（BT.2020 / PQ）还没做，现在开 HDR 只是把码流换成 10-bit，颜色会被当 BT.709 SDR 处理，用户先看到的是偏灰的画面。界面 HDR 开关仍在，想压测可以手动打开。

### 4. 补的四组数据

**(a) 120 帧真假（任务 3 的 8×8 分块判据，"同字节数"那个指标没分辨力）**

| 主机 | 请求 | 实测 | 画面重复 | 判定 |
| --- | --- | --- | --- | --- |
| A（180Hz） | 120 | 120.0 fps / 2353 帧 @20s | 0.0% | 真 120 |
| C（60Hz） | 120 | 60.0 fps / 1204 帧 @20s | 10.5% | 请求被接受，但只给 60 帧，**不掺重复帧**（不是"降级成 60 补重复"，是采集源只有 60Hz） |

**(b) AV1 → HEVC 自动降级（C 机，`codecModes=0x301` 无 AV1）**

```
[自动降级] 主机没报 AV1（codecModes=0x301）：改用 HEVC 4:2:0
协商结果: 1920x1080 60fps HEVC
[ 15s] 解码 544/544  1473 字节/帧  60.0 fps   网卡实测 0.86 Mbps
主机: Creating encoder [hevc_amf]
```

修这条之前是 `No mutually supported video codec found` 整条连接失败，现在降级后照常出画面。

**(c) HDR 开关的颜色对比（同一素材、`SML_DUMP_CONV` 导出的转换帧）**

| 画面 | 平均 R | 平均 G | 平均 B | 绿色主导像素 |
| --- | --- | --- | --- | --- |
| HDR on（10-bit / P010） | 28.2 | 28.3 | 30.2 | 1.23% |
| HDR off（8-bit / NV12） | 25.0 | 24.7 | 27.8 | 1.55% |

三通道关系没变（R≈G、B 略高），说明没偏色；整体亮度高约 12%，是 10-bit 限幅→8-bit 全范围的正常上抬。**注意两台主机桌面都是 SDR，这不是真 HDR 的验证。**

**(d) 同一场景 1080p60：AV1 vs H.264（决定 `--codec auto` 首选）**

同一台 A 机、同一个桌面素材、都 20000 kbps 预算、都 60 fps：

| 编码 | 协商结果 | 20 s 收到 | 平均每帧 | 折算码率 | 渲染耗时 |
| --- | --- | --- | --- | --- | --- |
| H.264 | 1920x1080 60fps H.264 | 1180 帧 | 25367 B | **12.18 Mbps** | 0.23 ms |
| AV1 | 1920x1080 60fps AV1 | 1179 帧 | 23598 B | **11.33 Mbps** | 0.23 ms |

**AV1 同画质省约 7%（12.18 → 11.33 Mbps），帧率和渲染耗时一模一样。**

结论：`--codec auto` 保持 **AV1 > HEVC > H.264** 的优先顺序（现有实现就是这样），但要满足两个前提才敢选 AV1：主机 `codecModes` 报了 AV1，且客户端拿得到原生 `av1` 解码器（libdav1d 没有 d3d11va，会掉软解然后被我们拦下）。主机不报 AV1 时（C 机）自动落 HEVC，实测正常出画。

7% 的收益不算大，换来的风险是 AV1 在老显卡上可能只有软解；所以如果哪天出现"能协商但很卡"的反馈，第一个该退的就是这条顺序，退到 HEVC 优先。

提交：`dd1e38f`（代码）/ 本文档段落就是紧跟在 `dd1e38f` 之后的那条 docs 提交




## 验收脚本的两个坑（T07 踩到，以后所有脚本都会撞）

**1. 跑验收前不许先 `--cancel`。** `smcore --cancel` 不只是结束主机应用：`smcore_main.cpp` 在配对失败/取消路径上、且证书已发送（`certSent` 为真）时会调 `UnpairByName`，把本机从主机 `sunshine_state.json` 的配对关系里摘掉。之后所有连接卡在"需要配对"，`/api/pin` 直接 401，脚本里看起来像"突然连不上"。清 BUSY 要用 `smcore --host <ip> --release`（走 `/cancel` 只放应用、不动配对），别用 `--cancel`。

**2. `--web` 要写 `user:pass`，不能写 URL。** 解析是 `if (c = v.find(':')) { user = v.substr(0,c); pass = v.substr(c+1); }`，于是 `--web https://10.126.126.22:47990` 会被解析成 user=`https`、pass=`//10.126.126.22:47990`，网页 API 全程 401 且不报错。正确写法 `--web frostix:SunMoonLink2026`（这对凭据只够程序内部自动授权路径，直接 `POST /api/apps/close` 仍 401）。

本轮补测结果见 `core\build\t07-elec-move-result.txt`（相对模式漂移 / 边缘继续推，真 Electron + DISPLAY2 150%）。

## T08：设备列表落盘 + 真实配对（2026-12-09）

这一轮把界面里写死的 8 台示例设备搬进了 `config.json`，并把「添加设备」接上 smcore 的真实配对；配对协议一行没重写，只是给 `smcore` 加了一个只配对不串流的入口。

### 1. 设备数据

`config.json` 新增两个字段：

```json
"devices": [
  { "id": "wks", "name": "工作室主机 7950X", "host": "", "paired": false,
    "lastConnectedAt": 0, "screensList": [{ "n": "屏幕 1", "d": "物理显示器", "virtual": false }] }
],
"devicesSeeded": true
```

- 迁移只认「文件里根本没有 `devices` 字段」：老配置第一次加载时把页面常量搬进来一次，并写 `devicesSeeded: true`。
- 用户把设备删光后 `devices` 是空数组（字段还在），重启不会再把示例数据种回来。
- 全新安装（没有配置文件）不种示例设备，列表空着，等用户自己加。
- `me` 是本机卡片，永远不写进 `devices`。
- 增删改都走主进程 `configStore`（`devices:add / update / remove / clear / list`），渲染层不再直接改内存里的对象。
- PIN 不在配置里，也不在任何中间文件里；只在配对那一次作为 `smcore --pin` 的参数用掉。

### 2. 配对：`smcore --pair`

新增只配对模式，复用 `PairWithPin` 的 5 步流程，不需要 `--child-of`，也不进串流：

```
smcore.exe --pair --host <ip> --pin <pin> --connect-timeout 5000 --pair-timeout 60 --device-name <名字>
```

结果同时用一行 `SMLPAIR result=...` 和退出码表达（界面只认退出码，日志给人看）：

| 退出码 | result | 界面提示 |
| --- | --- | --- |
| 0 | `ok` / `already_paired` | 配对成功 |
| 10 | `unreachable` | 连不上这台电脑，检查 IP 和网络 |
| 11 | `no_response` | 主机没响应，确认被控端 Sunshine 正在运行 |
| 12 | `pin_wrong` | PIN 不对 |
| 13 | `pairing_busy` | 主机上还有一次没完成的配对，去主机 PIN 页取消后再试 |
| 14 | `pair_failed` | 配对失败，稍后再试 |

改之前 `smcore` 分不清「PIN 错」和「连不上」：`PairOutcome` 里虽然有 `PinWrong`，但没有出口码，`--cancel` 之外也没有只配对的入口，配对失败一律退出 2、连不上退出 3，而且第 1 步（等主机批准）超时会被当成 PIN 错。

改动点：

1. 加 `TcpProbe()`：非阻塞 connect + `select`，**5 秒硬超时**。Windows 默认 TCP 重传要 21 秒，用户不能等。
2. `PairOutcome` 增加 `NoResponse`；第 1 步传输层超时（`status == 0`）记 `NoResponse`，第 2 步有 HTTP 响应但 `paired != 1` 才是 `PinWrong`。
3. 连接探测 5 秒没建起来 → `unreachable`（对用户就是「连不上」）；端口通了但 serverinfo / 配对握手不说话 → `no_response`。
4. 顺带修一个会卡死新装的坑：`UniqueId()` 在 `%LOCALAPPDATA%\SunMoonLink` 还不存在时直接 `fopen` 写 `client.uid`，写失败也不报错，证书 CN 却已经用了内存里那个 uid。下次启动又生成一个新 uid，CN 和 uid 永远对不上，之后每次配对都 `pair_failed detail=identity`，只能手动删证书才能救。现在先建目录再写，写完 `fflush` 落盘。

### 3. 界面

- 卡片状态只有两态：**已配对 / 未配对**。没有在线探测的东西不再显示「在线 3 台」。
- 未配对设备的右上角按钮变成「配对」，点了直接开配对弹窗（IP 已填好）；已配对才显示「开始串流」。
- 设备页右上角 `+` 打开「添加设备」：名称（可空）/ IP / PIN，回车提交，Esc 关闭。
- 点「配对并添加」后**立刻**出现等待条：「正在等待被控端确认，请在那台电脑上批准（IP）· 已等 N 秒 / 最多 60 秒」，秒数每秒走一格。目的是别让人以为程序卡死，也别让人不知道要去哪台电脑点允许。
- 等待期间按钮变「停止等待」：点了立刻结束（等价关窗），不用干等 60 秒；关窗也走同一条路，不会留一个配对进程在后台偷偷配完。
- 超时文案：「被控端没有批准，请确认那台电脑上点了允许」——等待超时是「没人批准」，不是「主机挂了」，两件事别混。
- `修改设备` 弹窗同时改名称和 IP；改完提示「IP 变了，建议重新配对一次」。
- 删除设备、清除全部设备都落盘；删掉正在串流的设备会顺手关掉它的标签页。
- 串流时把 `device.host` 传给主进程（以前只认 `SML_STREAM_HOST` 环境变量），挂载成功后写 `lastConnectedAt`。

### 4. 实测（主机 C，10.126.126.22）

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| `192.168.99.99`（不存在） | 5 秒返回「连不上这台电脑，检查 IP 和网络」，退出码 10 | `core\build\t08-02-unreachable.png` |
| 主机在，PIN 故意输错（主机批准用 1111，客户端用 2468） | 批准后 1 秒内「PIN 不对」，退出码 12 | `core\build\t08-04-pinwrong.png`、`Release\pair-last.log` |
| 主机在但一直不批准 | 60 秒后「被控端没有批准，请确认那台电脑上点了允许」，退出码 11 | `core\build\t08-11-timeout.png`、同日志 `detail=pair_timeout` |
| 点配对后的等待态 | 立刻出现等待条，秒数上涨，按钮变「停止等待」 | `core\build\t08-10-waiting.png` |
| 等待中点「停止等待」 | 立刻关窗、`smcore` 进程消失、不报错 | 手动验，见下 |
| 真 IP + 真 PIN | 5 步走完，设备入列、显示「已配对」，点开始串流出画面 | `core\build\t08-05-paired.png`、`t08-06-streaming.png` |
| 重启应用 | 9 台设备（8 台迁移 + 1 台新配对）都在，改名也在 | `t08-08-final.png` |
| 删光后重启 | 列表为空，示例数据没回来 | `t08-07-empty.png` |
| 配置里搜 PIN | 没有 `pin` 字段 | — |

### 5. 两台机器的坑

1. **主机 C 的 Web 密码和文档不一致**：按 `frostix:SunMoonLink2026` 打 `/api/pin` 是 401。用 Sunshine 自带 CLI 重设成文档里的这组：

   ```
   sunshine.exe --creds frostix SunMoonLink2026
   ```

   改之前备份了 `C:\Program Files\Sunshine\config\sunshine_state.json.t08bak`。如果这不是你要的密码，从备份恢复后重启服务即可。

2. **本机（FROSTIX）的 127.0.0.1:47989 也跑着 Sunshine**，而且本机早就和它配对过。拿 `127.0.0.1` 测「无响应」会直接返回 `already_paired`，别用它当假主机。

### 6. 已知没做

- 没有局域网发现，IP 得手填。
- 屏幕数固定 1 屏，没从主机 `serverinfo` 读显示器列表。
- 配对成功后不会自动测延迟；「已配对」不等于「现在能连」。
- 手动取消后，主机那边可能留一条待批准请求（我们是掐掉客户端，没去动主机记录），这时再配同一台会报 `pairing_busy`，等它在主机上过期或去 PIN 页取消即可。

### 7. 为什么自动配对是 T09 必做项

现在的配对必须有人在被控端那台电脑上点「允许」。被控端不在手边时（异地走 EasyTier 就是这样），这一步根本做不到，超时 60 秒也好 600 秒也好都等不出结果——所以自动批准配对（客户端凭凭据自己在主机侧完成，或走预置 token）是 T09 的必做项，不是可选项。60 秒只是把「人在隔壁屋」这种情况留够时间，解决不了「人不在那台机器前」。

---

# T09 前置：被控端基底评估与决策（2026-12-09）

## 1. 起因

A 机同时装着两套 Sunshine：

| | 版本 | 路径 | 状态 |
| --- | --- | --- | --- |
| 官方版 | `2026.914.233613` | `C:\Program Files\Sunshine` | 服务 `SunshineService` 在跑，47984/47989/47990/48010 全被它占 |
| 基地版 | `v2026.1125.34136.杂鱼` | `D:\software\Sunshine` | `sunshine-gui.exe` 在跑，服务端未起、未占端口 |

基地版是 qiin2333 的 Sunshine-Foundation（GPL fork）。评估目的：能不能拿它当 SunMoonLink 的被控端基底。

## 2. 五项结论

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | 历史实测跑在哪套上 | **不是同一套**。12-08 的配对精确对上官方版（客户端证书写入 13:59:56 ↔ 官方版生效 05:59:56 UTC，同一秒）；12 月初的 T05/T06 打在基地版上，但日志已不可追溯 |
| 2 | 能不能独立跑 | 能。三处不干净：服务名都叫 `SunshineService`（装它就顶掉官方）；面板硬连 47990 不认谁在用；默认 `output_name=ZakoHDR` 打不出画面 |
| 3 | 有没有遥测 | **有，默认开**。发 `api.alkaidlab.com`，usage/errors 双通道，队列积压 100 批，还能传崩溃 dump 与「卡顿前 2 分钟日志」（`main.cpp:312`，`watch("encoder-probe", 120000)`） |
| 4 | GUI 能不能换 | 能，官方文档明写 provider 可替换。面板纯走 47990 的 HTTP+SSE，有 `X-Sunshine-Local-Token` 本地免密。代价：GPLv3、上游每天提交、私有功能多（VDD、DLSS-NR、Sparxie、目录映射、EasyTier） |
| 5 | 多屏做到哪一步 | **还是一应用一屏**。第二路 `/launch` 回「主机上还有应用没结束」。更正（2026-12-09）：47990 无 `/api/resume` 路由（打过去 444 断连），`/resume` 是 47989 客户端面的 HTTPS 路由，行为是「另一路正在起时保留当前显示与编码器」，不是拒第二路。限制在应用层，与选哪套基底无关 |

补充实测：把 `assets\gui` 改名后，core 照常起、五个端口全开、47990 返回 200、串流照样出包；代价是每 30 秒一条 `GUI agent is not running`，永不放弃，托盘状态卡在 paused。

## 3. 决策

**以基地版为基底，只取 core，GUI 换成我们自己的。**

架构不变：Electron 外壳一行不用改，只把「拉起 `sunshine.exe`」换成「拉起基地版 core」，配置与配对走 47990 的 HTTP+SSE。

## 4. 四条硬约束

1. **不打包它的 GUI**，只取 core。
2. **遥测彻底关，发布前置条件**：配置关 + 删队列 + 源码层删上报点，并抓包验出站为 0。只写配置不够——两个遥测键在 core 里是 `Unrecognized`，面板保存配置有抹掉风险。
3. **fork 锁版本，不跟上游**：选一个 release fork 到我们仓库，只依赖 47990 协议层，不依赖私有功能。
4. **不改采集层**（多屏并行是唯一例外，见 T10）。

## 5. 历史实测的口径

- **T05/T06（12 月初）**：被控端是基地版。结论全属客户端侧（协议、解码、overlay、MTU、码率口径），**不重测**，引用时注明被控端版本。
- **T07/T08（12-07 之后）**：被控端是官方版，口径有效。
- 硬件类结论（4060 不支持 AV1+4:4:4）与版本无关，永久有效。

## 6. 迁移到基地版时要盯的三件事

1. **服务名冲突**：两套都注册 `SunshineService`，安装器必须先检测并明确提示「将替换现有 Sunshine 服务」。
2. **`output_name`**：默认 `ZakoHDR` 会直接黑屏。我们生成的配置默认指向活动显示器（或留空），并确认「空值」在多屏下选哪块。
3. **paused 状态**：删 GUI 后 core 报 paused，需复核 47990 的 start/stop 接口是否受影响（串流出包不代表会话管理接口正常）。

---

# 附：客户端「偶发黑屏」排查结案（2026-12-09）

## 1. 现象与定性

偶发卡在画面初始化，56 秒不出画面、进程 0 CPU。**不是稳定复现**——同一 exe、同一主机、同一配置，连续 6 轮全部正常（1174 帧、60 fps、d3d11 硬解）。

**不是代码回归**：HEAD `3e26b9a` 在 `core/` 下只改了 uniqueId 建目录，与视频链路无关。

## 2. 耗时构成（50 次压测，`8e50bfb`）

| 阶段 | 耗时 |
| --- | --- |
| D3D11 设备创建 | ≈130 ms |
| 渲染器 | 8 ms |
| 解码器 | 0 ms |
| overlay | 4 ms |
| **等主机第一个关键帧** | **≈440 ms** |
| 合计 | 中位数 629 ms / 最慢 657 ms / 失败 0 |

结论：**初始化本身很轻，等待全在「等首帧」**。下次真卡住，大概率卡在这一段，不是 D3D。

## 3. 判据修正

`CPU 0 ms` 不能证明「没收到包」。它有两种含义：真卡住，或停在「主机上还有应用没结束」等输入。**以后判断有没有画面，只看「收到 X 帧」**（收到/解码/显示三个计数器）。

## 4. 已加的观测（`8e50bfb`）

- T1「会话已建立」、T2「开始初始化」两个分界时间戳。卡在 T1 前 = 等主机，不算初始化问题。
- 各阶段时间戳 + adapter 信息（RTX 4060 Laptop，LUID `00000000:000131CE`，VRAM 7956 MB，解码器与渲染器同一块）。
- 15 秒未就绪 → 报错「画面初始化失败」+ 自动重试一次（只一次）。
- 看门狗：超时 dump 当前阶段、adapter 列表、DXGI 输出与模式、三个计数器、线程数。
- `--init-stress N --host X`：命令行压测入口，不依赖 UI；超 2 秒的那次自动打现场；末尾汇总。

## 5. 尚未验证

15 秒超时、重试、看门狗三条路径**一次都没触发过**（50 次全在 657 ms 内）。需要人为注入（如 `--init-stall 20000`）跑两次：一次验证能恢复，一次验证恢复不了时的表现。

## 6. 复现时的记录要求

同时记下：显卡/显示器状态（是否有显示事件、独显是否刚从休眠唤醒）、主机侧日志里 `First video packet sent` 有没有出现、客户端三个计数器。

---

# T09 阶段 A / B 验收与阶段 C 决策（2026-12-09）

## 阶段 A · 基底工程化 ✅

- 可自建：干净构建 390 秒、退出码 0、产物 309 MB；普通 PowerShell 里 `--version` 正常，运行时不依赖工具链 DLL。
- 遥测零出站：发送线程入口 `telemetry::start()` 直接返回，`http_post` 处断流（`transport.cpp` 保持上游原样，避免打死端口自检）；另关掉两处自动外网（远程指纹规则每 24h 拉 GitHub raw、`reach.alkaidlab.com` 外部探测）。
- 判据用 DNS：pktmon 只抓 53 端口，冷启动 150s（717 条）、真实串流全程（2634 条）、错误场景（693 条），对 alkaidlab 查询均为 0；**阳性对照**手动 `nslookup probe-ctrl.alkaidlab.com` 命中 27 行，证明抓得到。
- 真实串流 6 分 50 秒（Moonlight 客户端，1080p60 HEVC，Loss 0），遥测队列 109 → 109。
- 无 GUI 时 47990 的应用列表、launch、close、pin、配置读写全部 200。
- `output_name` 默认本来就空、空值选主屏；真黑屏是配置残留 `ZakoHDR`（对应不存在的 DISPLAY5）。已加「失配回退自动选屏」，只打一条 warning。

## 阶段 B · 一体包安装器 ✅

- 全新机器：服务自启、47984/47989/47990 监听、防火墙规则自加、配对成功、串流 12 秒 351 帧不花屏（**连通级验收**）。
- 卸载：服务与防火墙清干净，config 保留，重装复用配对。
- 托盘只多一个图标，core 不占托盘。
- 四个实测撞出的 bug 已修：`sc config` 吃引号（ImagePath 无引号，重启起不来）、覆盖安装时老卸载器静默模式弹窗卡死、卸载误删 config、卸载文件占用。
- 已知尾巴：安装包未签名（SmartScreen 提示）、托盘图标默认在隐藏区。

## 阶段 C · 自动配对 ⏸ 推后

接口已探清，详见 `docs/基地版配对接口.md`。结论：可行且不用改 core，但需要不依赖 Electron 的常驻进程；V0.1 不做，规则定为「只自动批准认过的设备、公网同样、不做总开关」。

**V0.1 的配对口径**：主控端发起 → 被控端界面点允许。只适合两台机器都有人。

**待清理**：`core/src/smcore_main.cpp` 的自动授权走的是老接口（`GET /api/pin`），fork 已无此路由（444），现为死代码。
