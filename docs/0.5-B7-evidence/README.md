# 0.5-B7 取证手册（三个调试口怎么开 + 本轮怎么抓）

本目录是 0.5-B7 卡的取证现场。卡面第 2 步「黑屏 5 轮复现」本轮**没有复现**，
第 3~5 步按卡面要求全部未执行（不修复、不升版本、不出包、不打 tag），
结论见同目录 `结论.md`。

## 一、三个调试口

| 口 | 形态 | 谁读 | 怎么开 |
| --- | --- | --- | --- |
| `--dump-back <dir>` | 命令行参数 | core（`core/src/smcore_main.cpp:4111`，回读在 2447-2451） | 不手写；设环境变量 `SML_DUMP_BACK=<绝对目录>`，由 `main/index.js` 透传（见下） |
| `SML_DUMP_CONV=<dir>` | 环境变量 | core 自己 `getenv`（2434） | 启动客户端**之前**设，子进程继承 |
| `SML_HASH_FRAMES=1` | 环境变量 | core 自己 `getenv`（4003） | 同上 |

### `SML_DUMP_BACK` —— 本轮新补的透传口

`main/index.js`（`registerIpc()` 里 args 拼装处，新增 11 行，见 `step1/`）：
环境变量有值且目录存在 → `args.push('--dump-back', <dir>)`；不设或目录不存在 → 一个参数都不加。

core 侧行为：`presented<=2`、118–128、238–248、359 这几档帧各回读一张 `back_<NNN>.bmp`
（`presented` 是**已呈现到屏幕**的帧计数，不是收到的帧数），所以回读帧代表「屏幕上真出现了什么」。

**必须在启动客户端之前设**：core 是 app 的子进程，只能继承启动那一刻的环境。
命令示例（开发模式，PowerShell）：

```powershell
$env:SML_DUMP_BACK = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\dumpback'
$env:SML_DUMP_CONV = 'D:\dev\SunMoonLink\docs\0.5-B7-evidence\conv'
$env:SML_HASH_FRAMES = '1'
& '.\node_modules\electron\dist\electron.exe' . '--remote-debugging-port=9333'
```

`SML_DUMP_CONV` 只在**走视频处理器转换**那条路上出图，且只出前 3 帧（`conv_0/1/2.bmp`）。
`SML_HASH_FRAMES=1` 不打印每帧日志，只在会话结束打两行汇总（见下）。

### 三个口的实测证据（同一场，A 机 2560×1440）

- 命令行出现 `--dump-back D:\dev\SunMoonLink\docs\0.5-B7-evidence\dumpback`（`step1/step1-cmd-armed.txt`）。
- `dumpback/` 出 25 张 `back_*.bmp`，其中 `back_001.bmp` 全黑（meanL=0，首帧还没画上去），
  `back_359.bmp` meanL=58.51（有内容，与系统级抓屏 58.8 一致）。
- `conv/` 出 `conv_0/1/2.bmp`，均 2560×1440（视频处理器转换帧）。
- core 日志出现哈希汇总两行：

```
       重复帧: 同字节数 5851/6224 = 94.0% ，完全同内容 0.0%
       画面重复: 6224/6224 = 100.0%（同一张解码图送了两遍）
```

（100% 画面重复是**被控端桌面全程静止**的正常结果，不是缺陷；这一条只用来证明该口已生效。）

## 二、抓证脚本（本目录 `scripts/`）

| 脚本 | 作用 | 要点 |
| --- | --- | --- |
| `cdp.js` | 驱动渲染进程（dev 模式 Electron + `--remote-debugging-port=9333`） | `eval` 按 `url` 含 `index.html` 选页；**不按标题选**——全屏浮层窗的标题也叫「SunMoonLink」，会选错到 `chrome.html` |
| `shot.ps1` | 系统级抓屏 `CopyFromScreen` + 亮度读数（meanL/sdL） | 只 `ShowWindow(4)`+`SetForegroundWindow` 提前台；**绝不能用 SW_RESTORE(9)**，那会把最大化窗口还原、篡改被测状态（本轮踩过） |
| `zorder.ps1` | 顶层窗口 z 序 + 尺寸 + topmost/layered 标志 | `EnumWindows` 顺序即 z 序 |

- `Page.captureScreenshot`（`cdp.js shot`）抓不到 `--child-of` 原生子窗，视频区一律纯黑，
  **只能拍界面，不能当出画证据**；出画一律用 `shot.ps1` 的系统级抓屏。
- 开发模式的 core 日志不在 `%APPDATA%\SunMoonLink\logs`，而在
  `D:\dev\SunMoonLink\core\build\stream-ui.tab<N>.log`（安装版才是 `logs\core-*-YYYYMMDD.log`）。

## 三、本目录文件

| 路径 | 内容 |
| --- | --- |
| `step1/step1-cmd-before.txt` | 改动前（`git stash` 回 HEAD）同条件一场的 core 命令行 |
| `step1/step1-cmd-after.txt` | 改动后同条件一场的 core 命令行（默认不设任何变量） |
| `step1/step1-cmd-armed.txt` | 设了 `SML_DUMP_BACK` 后的 core 命令行 |
| `b7-core-keylines.log` | 本场 core 关键行（FOLLOW / 协商 / VSTAT / dump / rectcheck） |
| `dumpback/` | 回读帧：`back_001.bmp+png`（首帧全黑）、`back_359.bmp+png`（有内容） |
| `conv/` | 视频处理器转换帧 `conv_0/1/2.png`（2560×1440） |
| `round1..round5/` | 5 轮复现的截图 + `r*_zorder.txt`（窗口 z 序快照） |
| `probe/` | 起流后第一张确认出画的窗口截图 |
| `scripts/` | 三个抓证脚本 |

`round*/` 里的 png 是系统级抓屏原图，2560×1440，每张 0.5–1.6 MB。
