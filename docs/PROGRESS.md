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

- **T02**：设备发现 / 配对（UDP 广播 + mDNS 探测）——具体范围按任务表来，T01 里没有碰。
- **T03**：把 `SunMoonLink-UI.html` 拆成 `app/` 下的组件化界面，接入现有标签栏与设置页。