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
| `b7-core-keylines.txt` | 本场 core 关键行（FOLLOW / 协商 / VSTAT / dump / rectcheck） |
| `dumpback/` | 回读帧：`back_001.bmp+png`（首帧全黑）、`back_359.bmp+png`（有内容） |
| `conv/` | 视频处理器转换帧 `conv_0/1/2.png`（2560×1440） |
| `round1..round5/` | 5 轮复现的截图 + `r*_zorder.txt`（窗口 z 序快照） |
| `probe/` | 起流后第一张确认出画的窗口截图 |
| `scripts/` | 三个抓证脚本 |

`round*/` 里的 png 是系统级抓屏原图，2560×1440，每张 0.5–1.6 MB。

## 六、0.5-B7-2 点球定向复现（`ball/`）

上一轮把场景写成「全屏 → 开/关浮层」，漏了用户真实动作「全屏下点悬浮球」。`ball/` 是按原话重做的
5 轮 × 4 组（每轮两场会话，每场两次点球）取证，只取证、没改一行产品代码。

一句话结论：点球链路 20/20 次闭合，J1–J4 四支都不成立，「恢复后黑屏」没复现；点球后整屏变黑是
`rectOfEl` 主动报 `0×0` 让 core `SW_HIDE` 收起画面的**设计行为**。帧率对照场（1080P/60、取证口全关）
只有 24.7 fps，记未通过并交回。

| 路径 | 内容 |
| --- | --- |
| `ball/判词.md` | 一句话判词、J1–J4 逐条检视、20 组读数、验收三态、不宣称 |
| `ball/点球时间线.md` / `timeline.tsv` / `timeline.jsonl` | 每组的四个时刻（点球 / rect 0×0 下发 / overlay hidden / overlay shown）与毫秒 Δ |
| `ball/r1A..r5D_*` | 每组四路：系统抓屏 `_screen.png`、回读帧 `_back.png`、`_app.log`、`_zorder.txt`；每场 core 日志 `_core.txt` |
| `ball/lum.tsv` | 全部证据图的 meanL / sdL（同一算法重算） |
| `ball/帧率对照.md` | 1080P/60 关取证口的读数、判据、已被排除的两个假设、三台并列（历史值另注来源） |
| `ball/fps_core.txt` / `ball/fps-host-log.txt` | 该场 core 日志原件；A 机 `sunshine.log` 原文与 fps 句式统计 |
| `ball/dump/` | `--dump-back` 落盘目录（BMP 已清，图已拷成 PNG） |
| `scripts/ballinput.ps1` | SendInput 真实点球（`SetCursorPos` 对浮层窗无效，见判词「怎么点的」） |
| `scripts/do-session.ps1` / `run-rounds.ps1` / `gen-timeline.ps1` / `weval.js` | 一场四路取证 / 5 轮循环 / 时间线生成 / 按 URL 选页做 CDP eval |

## 七、0.5-B7-3 帧率定责（`fps/`）

主测场 FROSTIX → A 机（198.51.100.x 直连）三场、对照台两场（TC572 → FROSTIX 经 EasyTier、A 机 → FROSTIX 局域网），每场 1920×1080@60 HEVC、三个取证口全关。判词 K1/K2/K3 三支判据逐条不成立，记未验证交回。

| 路径 | 内容 |
| --- | --- |
| `fps/结论.md` | 三路读数并列、K1/K2/K3 逐条核对、B1/B2 差异表、验收三态、限制与未验证 |
| `fps/对照台.md` | 两场对照台明细、被控端 NVENC 采样、FROSTIX 主机日志原样行、两场并列表 |
| `fps/core-main.txt` / `core-main-raw.txt` / `core-codec.txt` | 主测场三场的客户端 core 日志（VSTAT 全字段） |
| `fps/gpu-codec.csv` | A 机 AMF `engtype_video codec 0`（sunshine.exe pid 5240）46 样本，会话期 19.18–20.01% |
| `fps/gpu-nvenc.csv` | FROSTIX NVENC `engtype_videoencode`（sunshine.exe pid 11212）39 样本，会话期 8.38–9.59% |
| `fps/ping.txt` | FROSTIX → A 机 40 包 ping 原文（0 丢包、0ms） |

## 八、0.5-B7-3b 换客户端对照 + 三段耗时定位（`fps-ab/`）

同主机（A 机 198.51.100.178）、同参数（1920×1080@60 HEVC、三个取证口全关）换控制端做 A/B：
C1 = 装机版 0.4.1 客户端（core `45A723F4…5C119`），C2 = 当前 HEAD `d4882b2` dev 客户端，
C3 = HEAD + `--decoder-force software`（卡面条件触发），另补 D1 = HEAD + 主机桌面持续重绘。

一句话结论：**判 L2**——C1 稳态 24.0–24.1、C2 稳态 24.0–24.1（复跑一致），两者差 <0.1fps，
与 0.5 无关；两场 host 8.4–8.6ms / dec 0.2–0.3ms / q 0.9ms（队列峰值 ≤1），三段都不涨。
把主机画面变成持续重绘（D1）后同客户端立刻回到 60.0fps（au 600/10s），
说明 24fps 是主机「静态桌面无新帧 → 重复帧等满 33.33ms 超时 + 8.5ms 处理 ≈ 41.8ms/帧」的供给节拍，
不是客户端回归、不是解码问题（C3 软解同样 24）、也不是硬件不行（同机动态下满速）。

| 路径 | 内容 |
| --- | --- |
| `fps-ab/结论.md` | 五场读数、L1/L2/L3 逐条核对、判词 L2、机制解释、与 B1/B2 60fps 的关系、验收三态 |
| `fps-ab/三段耗时摘录.md` | 按 0.3-16 口径逐场列 host/dec/q（稳态并列 + 首窗瞬态单列 + 原始 VSTAT 行） |
| `fps-ab/主机日志行.txt` | A 机 sunshine.log 五场原样行（Client framerate / Desktop / encoder / Minimum frame time） |
| `fps-ab/core-c1-installed-raw.txt` | C1 装机版场 core 日志原件 |
| `fps-ab/core-c2-static.txt` | C2（硬件解码、静态桌面）复跑场 core 日志 |
| `fps-ab/core-c3-swdecode.txt` | C3（`--decoder-force software`）场 core 日志 |
| `fps-ab/core-d1-dynamic.txt` | D1（主机桌面持续重绘）场 core 日志 |

## 九、0.5-B7-3c 只动鼠标一场（`fps-motion/`）

同 B7-3b 的 C2 组（A 机被控、1920×1080@60、HEVC、三个取证口全关、HEAD 客户端），
把「被控端画面有没有变化」拆成四档各 30 秒：

| 场 | 受控变量 | 稳态帧率 | au/10s |
| --- | --- | --- | --- |
| M2 完全静止（不碰鼠标键盘） | 无任何变化 | 24.0 / 24.0 / 24.0 | 240–241 |
| M1 只动鼠标（光标匀速划圈，不点不滚） | 只有光标在动 | 59.4 / 59.6 / 59.6 | 595–596 |
| M1b（补场）光标在 240×240 小方块里跳 | 只有光标在小范围动 | 58.9 / 58.8 / 59.0 | 589–590 |
| M3 参照：Edge kiosk 全屏 rAF 换色 | 持续重绘 | 60.0 / 60.0 / 60.0 | 600 |

一句话结论：**判词第一支成立**——M1 落在 60±2，静止画面 24 是用户无感的既有节奏，
帧率条可记「通过（活动画面 60）」；纯静止画面主机按 ~24fps 补重复帧属主机侧既有行为，不是本版引入。
M1b 用来排掉「画圈划过窗口触发重绘」这一替代解释：光标只在 240×240 小方块里跳、桌面其余完全静止，仍是 58.8–59.0，
说明光标本身移动就够主机出帧。

`capture_cursor`：A 机 `sunshine.conf` 无此键（未显式设置），源码默认为 true；
主机未暴露 Sunshine Web API（47989 的 `/api/config` 等均 404、47984/47990 不通），运行期生效值未取到 API 侧确认，记未验证。

| 路径 | 内容 |
| --- | --- |
| `fps-motion/结论.md` | 四场读数、判词、机制、capture_cursor 记录、验收三态 |
| `fps-motion/主机日志行.txt` | A 机 sunshine.log 四场关键行原样 + 逐字段对照 |
| `fps-motion/core-m2-static.txt` | M2 完全静止场 core 日志 |
| `fps-motion/core-m1-mouse.txt` | M1 只动鼠标（画圈）场 core 日志 |
| `fps-motion/core-m3-anim.txt` | M3 持续动画参照场 core 日志 |
| `fps-motion/core-m1b-jitter.txt` | M1b 光标小方块跳动补场 core 日志 |

## 十、0.5-B7-4 点球菜单不再收起画面（`ball-fix/`）

改法只一处语义：删掉 `rectOfEl` 里 `if(S.ballMenu) return 0×0`（文件传输那条 `S.ft.open` 的 0×0 原样留着），
球菜单改由**路径 A** 承载——画进 `chrome.html` 那个透明全屏浮层窗（和球同一个窗，本来就压过 core 的原生画面窗），
关菜单不做任何 rect 变化、不报 0×0。菜单仍是原来 5 项（画质/窗口/音频/外设/功能），未新增可见控件。

一句话结论：**20 次点球闭环，开菜单亮度 48.02–48.03、关菜单 48.03–48.04（差 ≤0.02），core 全程 0 次
`rect 0x0 -> overlay hidden by request`**；改前同手法是「开菜单 0.30、关菜单 58.95」。文件传输弹窗那条 0×0 仍在
（触发后计数 0→1，`[  40.868] I rect 0x0 -> overlay hidden by request`）。

三态（验收 c）如实交回：无边框全屏这一档通过；最大化/窗口态**没有悬浮球**（`syncChrome()` 非全屏直接 `on:false`，
浮层窗整窗隐藏；主渲染层 `.rball` 也只在 `.remote.full` 才 grid），原球位置真点两次 `S.ballMenu` 恒 False，
该两态的"点球"无法执行——按三态纪律记**未验证**，要三态都能点球属功能范围扩展，未做。

| 路径 | 内容 |
| --- | --- |
| `ball-fix/结论.md` | 改动清单、20 次闭环表、5 项面板、三态、文件传输回归、回读帧、验收三态 |
| `ball-fix/loop20.tsv` | 20 次闭环逐轮读数（开/关 meanL、sdL、`S.ballMenu`、`rect0x0` 累计） |
| `ball-fix/loop/loop01open.jpg（该截图含敏感信息，已移除）` … `loop20close.jpg（该截图含敏感信息，已移除）` | 20 次闭环 40 张系统抓屏（原 PNG 转 JPEG q85，尺寸不变） |
| `ball-fix/menu-items.tsv` + `item_*_screen.png` | 5 项逐项点到、面板打开 |
| `ball-fix/three-modes.tsv` + `mode_*_screen.png` | 三态读数（含窗口态缩到 1184×792 的补场 `mode_window2_screen.png`） |
| `ball-fix/ft_dialog_open.png` / `ft_dialog_closed.png（该截图含敏感信息，已移除）` | 文件传输弹窗 0×0 回归 |
| `ball-fix/dumpback-e.tsv` + `dumpback-e/*.png` | 回读帧 back_118（菜单开着）/238/359 三张，无断档 |
| `ball-fix/run-*.ps1`、`shot2.ps1`、`cdp2.js` | 本卡取证脚本（`cdp2.js` 可按 url 挑浮层窗 target，`shot2.ps1` 抓屏前只把主窗置到前台） |

## 十一、0.5-H1 高帧率取证 90/120/144/180（`docs/0.5-H1-evidence/`）

A 机（RX 5700，物理 2560×1440@180）被控、FROSTIX 控制，HEVC，画面源全程用 A 机 Edge kiosk 全屏 rAF 动画
（每像素每帧都变，避开「无新帧→重复帧」那条路），三个取证口全关，界面码率一律最高固定档 80 Mbps。

| 场 | 请求 | 稳态帧率（3窗） | recv/req | host | dec | q | 主机 codec 引擎 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 2K@60 | 60 | 59.93 | 62.8–65.2k / 63.0k | 12.0–16.5 | 0.3 | 1.9 | 66.62% |
| F2 2K@90 | 90 | 90.00 | 64.5–64.7k / 63.0k | 6.3 | 0.2–0.3 | 1.9–2.0 | 50.48% |
| F3 2K@120 | 120 | 120.00 | 66.3–66.7k / 63.0k | 6.3 | 0.2 | 2.0 | 66.86% |
| F4 2K@144 | 144 | 144.03 | 66.3–66.8k / 63.0k | 6.3–6.4 | 0.2 | 2.1 | 80.30% |
| F5 2K@180 | 180 | **163.33** | 60.0–60.9k / 63.0k | 11.4–11.5 | 0.2 | 2.0–2.3 | **91.21%** |
| C2 2K@180/120M | 180 | 162.73 | 90.3–90.5k / 95.0k | 11.4 | 0.2 | 2.1–2.3 | 91.02% |
| C1 1080P@180 | 180 | **179.93** | 66.2–67.0k / 63.0k | 3.8 | 0.2 | 2.0–2.3 | 59.15% |

一句话结论：**判 H3**——60/90/120/144 全部落在 ±5% 内（59.93/90.00/120.00/144.03），180 在 2K 只到 163.33
（请求的 90.7%，未达 171），缺的是**主机侧 `hevc_amf` 在 2560×1440 的编码吞吐**：提码率 50%（C2）帧率零变化、
码率排除；同客户端降 1080P（C1）立刻满 180，客户端/链路排除；2K@180 编码引擎 91.21%，线性外推满 180 需 ≈100.5%。
本轮只取证不改码，结论**不进 0.5 十三条总账**；界面 180 档与实测 163 的落差要不要记限制/置灰，另行拍板。

读数与证据：`docs/0.5-H1-evidence/结论.md`（七场读数、三段耗时、判词、验收三态、现场还原），
`主机日志四行.md`（A 机 sunshine.log 原样四行；`Adjusted capture rate` 全文 0 条，记「未出现」），
`gpu-amf.csv`（七段编码引擎聚合，原始 1 s 采样 593 行归档 `https://aka.doubaocdn.com/s/EynzsZhVhs`），
`run-h1.ps1` + `core-*.txt` + `*.vstat.txt`（脚本与七场原件）。

测试经验：H1 七场主机日志里 Adjusted capture rate 一行 0 条，按卡面记『未出现』，不填推测值——没读到就不写数，避免把推测当读数。
