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
| `core/src/main.cpp` | 窗口与入口 |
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