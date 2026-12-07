# SunMoonLink

轻量级局域网低延迟游戏串流客户端（Windows，Moonlight 协议兼容）。目标是界面现代、内核可换、全显卡（NVIDIA / AMD / Intel）可用。

> 当前处于 **T01：仓库骨架与构建链**。界面是占位页，串流、解码、网络均未实现。

## 状态

| 项目 | 状态 |
| --- | --- |
| Electron 骨架（主进程 / 渲染层分离） | ✅ |
| electron-builder + NSIS 安装包 | ✅ |
| 真实界面 | ⬜ T03 |
| 串流内核（moonlight-common-c） | ⬜ 后续 |

详细进度见 [`docs/PROGRESS.md`](docs/PROGRESS.md)。

## 开发环境

- Windows 11 x64
- Node.js 20+（本机 v26.14.0）
- Visual Studio 2022 Build Tools（后续编译 C 内核需要）
- CMake 3.31+（后续编译 C 内核需要）

## 快速开始

```bash
npm install      # 安装依赖
npm run dev      # 开发模式启动，窗口标题 SunMoonLink
npm run dist     # 打包出 NSIS 安装包，产物在 dist/
```

`npm run pack` 只生成免安装目录（`dist/win-unpacked/`），调试打包问题更快。

## 目录结构

```
main/       Electron 主进程 + preload（窗口、系统能力、IPC）
app/        渲染层界面（纯 HTML/CSS/JS，无构建步骤）
core/       串流内核（后续放 C 代码与 CMake）
build/      打包资源（图标、NSIS 脚本等）
docs/       文档与进度
dist/       打包输出（已 gitignore）
```

## 上游致谢

SunMoonLink 站在两个开源项目肩上，协议实现与主机端能力都来自它们：

- **Moonlight** — 客户端与协议。本项目后续使用其 C 语言协议库 [`moonlight-common-c`](https://github.com/moonlight-stream/moonlight-common-c)，参考客户端 [moonlight-qt](https://github.com/moonlight-stream/moonlight-qt)。
- **Sunshine** — 主机端（被控端）开源实现：[LizardByte/Sunshine](https://github.com/LizardByte/Sunshine)。

两者均为 GPLv3 授权。SunMoonLink 不包含任何来自 NVIDIA GameStream 的专有代码。

## 许可证

[GPL-3.0-or-later](LICENSE)。分发修改版时请同样以 GPLv3 开源，并保留上游版权声明。