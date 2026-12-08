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

## Windows 输入硬限制

键盘走 raw input（`RIDEV_INPUTSINK`），只能旁听、不能拦截，所以下面几条改不了，属于 Windows 的规则而不是 bug：

1. **Win 键会先在本机弹开始菜单**。按键照常转发给主机，但本机也会响应，开始菜单会盖在画面上。要验证远端收没收到，用"按 Win 后主机开始菜单是否弹出"来判断，不要用本机有没有弹。
2. **Alt+Tab / Alt+F4 本机先执行**。切走之后窗口失去焦点，键盘按规则立刻停止转发并补松所有按住的键，远端不会收到这两个组合。想切远端窗口，用鼠标点远端画面里的任务栏。
3. **Ctrl+Alt+Del 发不进远端**。这个组合由 Windows 的 secure attention 序列截获，任何用户态程序都拿不到，raw input 也收不到。
4. **键盘只在窗口有焦点时生效**。窗口在后台时一个字都不发（这是有意的：焦点在别的程序上还往远端打字是更坏的行为）。
5. **鼠标位置可以不跟焦点走，键盘必须跟**。光标压在卡片画面上、窗口在后台时，客户端照常发绝对位置（"悬停接管"，移进去就能动远端光标），但一个按键都不发。判据由 C++ 按镜头矩形（物理像素）算，不吃网页层的 `pointermove`——窗口没有焦点时 Chromium 把 rAF 节流掉，网页层的事件根本不更新，靠它永远不触发。

## 验收脚本注意（都踩过）

1. **跑验收前不要执行 `--cancel`**。它会抹掉主机上的配对记录，之后所有挂载都会被拒，得重新配对。想清 BUSY 用 `smcore --host <ip> --release`，它只释放会话、保留配对。
2. **`--web` 必须写 `user:pass`，不能写 URL**。写成 `http://host:47984/` 这种会被当成密码的一部分，Sunshine 直接 401。
3. **断链测试前先 `--release`**。上一轮没收干净的会话会让下一次挂载撞 `SUNSHINE_SERVER_BUSY`，看起来像代码挂了。

## FAQ

**远端打字时英文变成了中文（或空格没了）。**

不是丢键，是被控端的输入法状态。串流只把按键原样送到主机，主机上是什么输入法，就按什么输入法解释：中文模式下打 `a b c d` 会出 `啊吧从d`，空格被当成"上屏"吃掉，于是 `SunMoonLink 123` 变成 `SunMoonLink123`。在被控端插物理键盘直接打，结果完全一样，所以这不是客户端的问题。

处理：在被控端按 `Shift` 或 `Ctrl+空格` 切到英文，或者把被控端的默认输入法设成英文。

**按住键的时候直接断网，远端会一直按着那个键。**

客户端在没有任何输入变化时是不发包的，所以断网那一刻主机收不到"抬起"。实测主机侧只会记一条 `CLIENT DISCONNECTED`，Sunshine 自己**不会**替客户端松开按住的键；客户端这边也没法补发，因为会话已经断了。这是上游行为，改不了，别指望补松能救硬断网。

能救的只有"链路抖一下又回来"：断流路径已经补过一次全抬起，超过 2 秒没帧就停发（按住的键保持不动），15 秒判终止才补松。真要遇到硬断网，重新连一次。

## 链路与抖动（环境限制，不是 bug）

**异地广域网串流不在 V0.1 的验收范围。** V0.1 的验收是在同一局域网（或同一 NAT 后）跑的；跨公网的链路质量由运营商和组网工具（本项目实测用 EasyTier）决定，不归客户端代码管。

实测数据（2026-12-09，A 机浙江移动家宽 ↔ C 机浙江移动家宽，EasyTier 2.7.1）：

- 两端是 **P2P 直连**（TCP 打洞），中继 `225284.xyz` 只做控制与兜底，不是数据通道。
- 直连 RTT 8–13 ms，30 分钟里出现 4 次 5–12 秒的整段停顿，停顿时 ICMP 与视频同时断。
- 客户端到本机网关 30 分钟 0 丢包，说明断点在运营商出口或组网层，不在本机无线。

因此 V0.1 对抖动只保证"行为正确"：2 秒判暂停、15 秒判终止、终止后可一键重连（先 `--release` 再挂）。**不保证不抖**——那是换有线、换运营商、换组网方式要解决的事。

## 上游致谢

SunMoonLink 站在两个开源项目肩上，协议实现与主机端能力都来自它们：

- **Moonlight** — 客户端与协议。本项目后续使用其 C 语言协议库 [`moonlight-common-c`](https://github.com/moonlight-stream/moonlight-common-c)，参考客户端 [moonlight-qt](https://github.com/moonlight-stream/moonlight-qt)。
- **Sunshine** — 主机端（被控端）开源实现：[LizardByte/Sunshine](https://github.com/LizardByte/Sunshine)。

两者均为 GPLv3 授权。SunMoonLink 不包含任何来自 NVIDIA GameStream 的专有代码。

## 许可证

[GPL-3.0-or-later](LICENSE)。分发修改版时请同样以 GPLv3 开源，并保留上游版权声明。