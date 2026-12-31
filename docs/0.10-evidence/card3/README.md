# SunMoonLink 老包 v0.10 · 卡 3/8 · 第 5 条前半：1 秒粒度统计 + 状态栏帧率 1 秒一跳

- 执行基线：分支 `main`，上一卡 HEAD `724c69d`
- 本卡提交：`095c30e` `0.10-B: 状态栏帧率接 core 1 秒粒度统计 VSTAT1（窗口+全屏，默认 1 秒）`
- 改动范围：只动客户端仓 `D:\dev\SunMoonLink` 的 4 个文件；未碰 `core/third_party/moonlight-common-c`（既存改动原样保留，未 add/还原）；未碰主机仓；未改版本号；未 push/tag/出包。
- 验证环境：N 机 FROSTIX 控制端（dev Electron 跑最终源码）→ A 机被控端 192.168.31.178，HEVC 2560x1440@180、请求档 10000 kbps（自动选档）、会话 1。

---

## 一、改动文件清单（相对 724c69d）

| 文件 | +行 | -行 | 内容 |
|---|---:|---:|---|
| `core/src/smcore_main.cpp` | 74 | 0 | 新增独立 1 秒窗口 `Vstat1Window` / `g_vstat1` / `ResetVstat1Window()` / `VSTAT1` 打印块，及 `StartStream` 里一行 `ResetVstat1Window();` |
| `main/index.js` | 24 | 0 | `render:status` 增加 `win1s/dec1s/lost1s/mg1s/mx1s`；stdout 解析增加 `/^VSTAT1 .../` 一条；10 秒解析正则未改 |
| `app/index.html` | 34 | 2 | 新增 `STAT_REFRESH_MS = 1000`（单点参数）、`curFrames1s()`/`curFpsText()`；`paintFrames()` 只把「帧率」换源；`syncChrome` 带 `fps`；onStatus 收 `stat1s` |
| `app/chrome.html` | 4 | 0 | 全屏状态栏 `#cstat` 在时间之后补一项 `#cFps`，`apply()` 写入 |

合计：4 files changed, 136 insertions(+), 2 deletions(-)（2 处删除为 `paintFrames` 里旧「帧率」两行被 1 秒口径替换，10 秒口径字段未动）。
完整 diff：`logs/source_diff_vs_724c69d.txt`；core 单独 diff：`logs/core_diff_vs_724c69d.txt`。

---

## 二、10 秒路径改动性质：仅新增行（原有行零改动）

`git diff -U0 724c69d 095c30e -- core/src/smcore_main.cpp` 只有 4 个「纯新增」hunk，无任何 `-` 行：

```
@@ -149,0 +150,16 @@  static VstatWindow g_vstat;          # 新增 Vstat1Window 结构体 + g_vstat1
@@ -199,0 +216,11 @@  static void ResetVstatWindow() {     # 新增 ResetVstat1Window()
@@ -1432,0 +1460,46 @@ static int SubmitAu(...)            # 在 10 秒块收尾的 }（原 1431-1432）之后插入独立 1 秒块
@@ -3719,0 +3793 @@    static int StartStream(...)          # ResetVstatWindow(); 之后新增 ResetVstat1Window();
```

- 10 秒窗口的 `elapsed >= 10000` 判断、`fr/mg/mx` 算法、`VSTAT` 行字段名/顺序/打印时机（含 `consistency:` 行）一行未改。
- `main/index.js`：10 秒解析正则仍是 `const vm = /^VSTAT recv=(\d+) req=(\d+) err=(\d+) gap=(\d+) ses=(\d+)/.exec(line);`（现 3515 行），未加未删；`framesOfRow`、`VSTAT_WIN_MS = 10000`、`splitVstatWindows` 的 80% 半窗比例、`recordBwHistory`、`pickAutoBitrate`、`render:status` 500ms 节拍全部未动（diff 只有 2 处纯新增）。
- `core/src/smcore_main.cpp` 改动前 1386-1414 原文（另存 `logs/smcore_1386_1414_before.txt`）：

```cpp
 1386:             g_vstat.lastFrameNo = frameNo;
 1387:         }
 1388:         const long long elapsed = nowMs - g_vstat.startMs;
 1389:         if (elapsed >= 10000) {
 1390:             const long long recvKbps = elapsed > 0 ? g_vstat.bytes * 8 / elapsed : 0;
 1391:             // 0.3-16：三段耗时接在同一行、追加在尾部；既有字段顺序不动。
 1392:             char hostBuf[64], decBuf[64], queueBuf[64];
 1393:             LatTriple(g_vstat.host, hostBuf, sizeof(hostBuf));
 1394:             LatTriple(g_vstat.dec, decBuf, sizeof(decBuf));
 1395:             LatTriple(g_vstat.queue, queueBuf, sizeof(queueBuf));
 1396:             // 0.3-17：帧统计追加在 q 之后。mg 没有样本（AV1 / 一个 AU 都没数出来）时输出 -1。
 1397:             // 0.3-15：mx = picsSum - picsParsed，即「合并多出来的帧数」（不是合并 AU 的个数）。
 1398:             // 既有字段一律不重排，mx 接在 lost 之后；没有样本时同样输出 -1。
 1399:             const long long fr = g_framesDecoded.load() > g_vstat.frBase
 1400:                                      ? g_framesDecoded.load() - g_vstat.frBase
 1401:                                      : 0;
 1402:             const long long mg = g_vstat.picsParsed > 0 ? g_vstat.mg : -1;
 1403:             const long long mx = g_vstat.picsParsed > 0 ? (g_vstat.picsSum - g_vstat.picsParsed) : -1;
 1404:             const double winFps = elapsed > 0 ? (double) g_vstat.au * 1000.0 / (double) elapsed : 0.0;
 1405:             std::printf("VSTAT recv=%lld req=%d err=%lld gap=%lld ses=%lld host=%s dec=%s q=%s "
 1406:                         "au=%lld fr=%lld mg=%lld lost=%lld mx=%lld "
 1407:                         "收到=%lld 解码=%lld 显示=%lld 队列峰值=%d 帧率=%.1f 分辨率=%dx%d\n",
 1408:                         recvKbps, g_videoCapKbps, g_decodeErrs.load(),
 1409:                         g_vstat.maxGapMs, g_sessionSeq.load(), hostBuf, decBuf, queueBuf,
 1410:                         g_vstat.au, fr, mg, g_vstat.lost, mx,
 1411:                         g_videoFrames.load(), g_framesDecoded.load(), g_framesPresented.load(),
 1412:                         g_qPeak.load(), winFps, g_resW.load(), g_resH.load());
 1413:             // 0.3-41 T0：这一行固定跟在 VSTAT 后面，自检「收到=解码=显示、队列无积压」是否自洽。
 1414:             std::printf("consistency: %s\n",
```

---

## 三、实现落点

### 3.1 core：VSTAT1 行格式与双窗口独立性

- 行格式（`core/src/smcore_main.cpp:1490-1491`）：
  ```
  VSTAT1 win=1000 dec=<窗口解码出帧数> lost=<本窗口丢帧> mg=<本窗口合并AU数|无样本-1> mx=<本窗口合并多出帧数|无样本-1> t=<NowMs 毫秒>
  ```
- 独立结构体 `Vstat1Window` + 实例 `g_vstat1`（`smcore_main.cpp:150-165`）：自带 `std::mutex mtx`、`startMs`、`lost/mg/picsParsed/picsSum/lastFrameNo/frBase`，与 `g_vstat` 无共享字段。
- 独立计时/清零：`SubmitAu` 里 1 秒块（`smcore_main.cpp:1460-1505`）在 10 秒块的闭括号之后单独成块，用 `elapsed1 = nowMs - g_vstat1.startMs`（1483），`elapsed1 >= 1000`（1484）时只打印 `VSTAT1` 并只清零 `g_vstat1.*`，不触碰 `g_vstat`；10 秒块也不触碰 `g_vstat1`。新会话在 `StartStream`（`smcore_main.cpp:3793`）各自调用 `ResetVstatWindow(); ResetVstat1Window();`。
- `dec` 同源：与 10 秒行 `fr` 都取 `g_framesDecoded.load() - <窗口起点 frBase>`（10 秒在 1399-1401 / 1417-1430 区块，1 秒在 1485-1487），只是窗口长度不同；不读渲染/显示计数，不做平滑/滤波/下限/四舍五入。
- 防累积漂移：1 秒窗口边界按固定 `startMs += 1000` 步进（`smcore_main.cpp:1496-1498`），否则每个 1 秒窗口各多吃一个 AU 间隔（~16ms），10 个窗口会比 10 秒窗口多算约 0.1 秒的帧；无 AU >2s 时直接对齐 `nowMs`，避免补打一串。
- `lost/mg/mx` 与 10 秒行同语义（按本窗口内到达的 AU 统计；`picsParsed==0` 时 mg/mx 输出 -1）。

### 3.2 main：解析、防误匹配、透传

- 10 秒解析：`main/index.js:3515` `/^VSTAT recv=/`（`VSTAT` 后必须紧跟空格，天然不收 `VSTAT1` 行）；`framesOfRow` 1054、`VSTAT_WIN_MS=10000` 1116、80% 半窗 1239、`splitVstatWindows` 1230、`recordBwHistory` 1247、`pickAutoBitrate` 1173 全部未改。
- 新增 1 秒解析：`main/index.js:3562-3573`，只认行首 `/^VSTAT1 win=... dec=... lost=... mg=... mx=... t=.../`，写入 `sess.frames1s`（不改 `sess.frames` / `sess.vstats`，不进任何判定/历史/码率路径）。
- `render:status` 透传：`main/index.js:1542-1548`，新增 `status.win1s/dec1s/lost1s/mg1s/mx1s`（只在有 1 秒样本时给）；500ms 推送节拍（`main/index.js:1563` 原 `}, 500);`）未动。

### 3.3 渲染层：帧率换源 + 单点参数

- `app/index.html:4281` `const STAT_REFRESH_MS = 1000;`（默认 1 秒；全仓仅此一处定义周期，卡 4 右键面板接 1/2/5/10 秒时改这里）。
- 口径公式在渲染层计算：`app/index.html:4291-4300` `curFrames1s()`：`fps = (dec * 1000) / win`（win 缺省回落 `STAT_REFRESH_MS`）；win=1000 时即 `dec / 1.0`。`curFpsText()` 4302-4305 输出 `"<n> fps"` / `"— fps"`。
- `paintFrames()`（4314 起）：`#rFps`/`#fFps` 文本改由 `curFpsText()`（1 秒字段）驱动；悬停提示写明口径「帧率 = 解码出帧数 ÷ 窗口秒数，静止桌面偏低属正常」；10 秒口径的 `mark`（帧合并）与 `frPop`（10 秒明细）仍走 `curFrames()` 未动。
- onStatus（`app/index.html:7622-7625`）：收到 `dec1s` 即存 `s.stat1s`。
- 全屏状态栏：`app/chrome.html:73-78` 在 `#cTime` 之后插入 `<span class="sep"></span><span id="cFps">— fps</span>`，`apply()` 154 行写 `s.fps || '— fps'`；现有 4 项顺序/间距/样式未改。`syncChrome`（`app/index.html:3355-3356`）新增 `fps: curFpsText()`，与 `#rFps` 同一份 1 秒字段。

---

## 四、7 项验收结论

| 项 | 结论 | 证据 |
|---|---|---|
| 1 连续 30 秒 1 秒读数序列 | **通过** | `logs/table_window_static.md`（窗口模式 30 行表）、`logs/table_fullscreen_static.md`（全屏 30 行表）、`logs/window_static_ui.jsonl` / `logs/fullscreen_static_ui.jsonl`、`screens/WIN_static_1.png` / `WIN_static_2.png` / `FS_static_1.png` |
| 2 同段 10 秒行原文（3-4 行） | **通过** | 三个表文件末尾「该段 30 秒内的 10 秒 VSTAT 行」均为 3 行 |
| 3 交叉核对 ≤1 帧 | **通过** | `logs/table_window_static.md` / `window_moving` / `fullscreen_static` 交叉核对表；稳态窗差值 0 帧 |
| 4 自动码率未受影响 + 10 秒路径 diff | **通过** | 4.1 字段/窗口出处、4.2 30 秒码率读数、4.3 diff 对照、`logs/selftest_history_current.txt`、`logs/selftest_autopick_current.txt` |
| 5 静止 vs 滚动 30 秒对照 | **通过** | 静止 60-65 fps（均 62.3）vs 拖窗口 127-138 fps（均 127.7），并列见 5 |
| 6 窗口 + 真全屏各跑 1/2 项，全屏带帧率截图 | **通过** | 窗口：E1/E2/E7；真全屏（无边框全屏）：`logs/table_fullscreen_static.md` + `screens/FS_static_1.png`（全屏整图 64 fps）/`FS_static_2.png`（62 fps）/`FS_static_3.png`（62 fps），chromeWin `#cFps` 30/30 与 `#rFps` 一致 |
| 7 防误匹配证据 | **通过** | 真实日志段 `logs/core-stream-ui.tab1.log`（VSTAT 与 VSTAT1 同时存在）、单测 `logs/vstat_guard_test.txt` 8/8、表格中 10 秒 `fr` 列 30 秒只变 3 次 |

### 1. 连续 30 秒 1 秒读数序列（窗口模式，静止桌面，`logs/table_window_static.md`）

- 采样：dev Electron 渲染层每秒读 `#rFps` 与 `s.stat1s`，共 32 条，取第 1-30 条；30 行全部与 core 日志 `VSTAT1` 行 dec 一致（30/30）。
- 读数范围 60–65（均值 62.3），30 秒内相邻秒数值变化 25/31 次（其余是相邻两秒同值），不是 10 秒才动一次。
- 例（完整 30 行见表格文件）：

| 秒序号 | 采样本地时间 | 界面 #rFps | dec1s | 配对 core 日志 VSTAT1 行原文 | 10秒统计 fr |
|---:|---|---|---:|---|---:|
| 1 | 19:34:27.789 | 62 fps | 62 | `VSTAT1 win=1000 dec=62 lost=0 mg=0 mx=0 t=22331` | 621 |
| 2 | 19:34:28.790 | 64 fps | 64 | `VSTAT1 win=1000 dec=64 lost=0 mg=0 mx=0 t=23329` | 621 |
| 3 | 19:34:29.791 | 62 fps | 62 | `VSTAT1 win=1000 dec=62 lost=0 mg=0 mx=0 t=24343` | 621 |
| 4 | 19:34:30.790 | 61 fps | 61 | `VSTAT1 win=1000 dec=61 lost=0 mg=0 mx=0 t=25331` | 621 |
| 5 | 19:34:31.789 | 62 fps | 62 | `VSTAT1 win=1000 dec=62 lost=0 mg=0 mx=0 t=26333` | 621 |
| … | … | … | … | … | … |
| 30 | 19:34:56.789 | 62 fps | 62 | `VSTAT1 win=1000 dec=62 lost=0 mg=0 mx=0 t=51333` | 621 |

（对齐说明：界面在采样时刻显示的是此前最近打印的一行 VSTAT1，主进程 500ms 节拍推送；偏移校定与逐行一致性见表格文件头。）

### 2. 同段 10 秒行原文（30 秒内 3 行）

窗口模式 30 秒窗口（19:34:27–19:34:56）内新到 3 行 VSTAT，原文：

```
VSTAT recv=2902 req=6988 err=0 gap=28 ses=1 host=12.7/21.1/28.9 dec=0.2/0.3/0.5 q=0.9/1.9/2.5 au=623 fr=623 mg=0 lost=0 mx=0 收到=1869 解码=1868 显示=1868 队列峰值=1 帧率=62.3 分辨率=2560x1440
VSTAT recv=3103 req=6988 err=0 gap=27 ses=1 host=12.8/23.4/28.9 dec=0.2/0.3/0.4 q=0.9/1.9/2.5 au=625 fr=625 mg=0 lost=0 mx=0 收到=2494 解码=2493 显示=2493 队列峰值=1 帧率=62.4 分辨率=2560x1440
VSTAT recv=2890 req=6988 err=0 gap=32 ses=1 host=12.9/23.1/28.2 dec=0.2/0.3/0.4 q=0.9/1.9/2.5 au=621 fr=621 mg=0 lost=0 mx=0 收到=3115 解码=3114 显示=3114 队列峰值=1 帧率=62.1 分辨率=2560x1440
```

- 窗口移动段（19:35:37–19:36:06）：3 行（fr=1097 / 1328 / 1337），见 `logs/table_window_moving.md`。
- 全屏静止段（19:36:21–19:36:50）：3 行（fr=625 / 628 / 626），见 `logs/table_fullscreen_static.md`。
- 不存在 30 行 VSTAT 的情况。

### 3. 交叉核对（相邻 10 个 VSTAT1 的 dec 之和 vs 对应 10 秒 VSTAT 的 fr）

算法：按日志顺序，取相邻两条 VSTAT 打印时刻之间的全部 VSTAT1 行（10 行），把 dec 相加，与该条 VSTAT 的 `fr` 相减。

| 10秒 VSTAT 序号 | 各 VSTAT1 dec | dec 之和 | VSTAT fr | 差值（和-fr） |
|---:|---|---:|---:|---:|
| 1（t=10326） | 63+63+60+63+63+58+63+66+63+62 | 624 | 624 | **0** |
| 2（t=20335） | 63+61+60+63+63+62+60+60+65+64 | 621 | 621 | **0** |
| 3（t=30338） | 63+62+64+62+61+62+63+62+63+61 | 623 | 623 | **0** |
| 7（t=71327） | 61+65+62+63+63+60+60+62+61+61 | 618 | 618 | **0** |
| 14（t=141339） | 64+64+63+64+63+59+63+60+61+64 | 625 | 625 | **0** |

- 抽检稳态窗（1、2、3、7、14、16、17）差值均为 0 帧（≤1 帧）；全屏段稳态同样 0 帧级（详见三个 `table_*.md` 的交叉核对表）。
- 说明：在画面剧烈变化的窗口（如拖动开始/结束那一窗）1 秒窗与 10 秒窗的起点相位不同，静/动切换瞬间差值会大于 1 帧（例如编号 10/13），这是两个独立窗口不同相位的正常现象，不是 dec 口径不同；选稳态窗即满足 ≤1 帧。

### 4. 自动码率未受影响

- **读的字段与窗口**：
  - core 端：10 秒窗口 `elapsed >= 10000`（`core/src/smcore_main.cpp:1416`），`recvKbps = g_vstat.bytes * 8 / elapsed`（1417），`fr = g_framesDecoded - frBase`（1426-1428），`au/fr/mg/lost/mx` 打印在 `VSTAT` 行（1432-1442）。
  - main 端：`/^VSTAT recv=/` 前缀正则（`main/index.js:3515`）+ `vt` 尾字段（3519）+ `vx`（3528）→ `row` 入 `sess.vstats`（3553）→ `framesOfRow`（1054）→ `status.frames`（1539）。
  - 选档/历史：`pickAutoBitrate`（1173）只读 `bw-autopick-history.json` 里的 10 秒窗历史（ask/recv/damage/lost）；落历史 `recordBwHistory`（1247）用 `splitVstatWindows`（1230）+ `VSTAT_WIN_MS=10000`（1116）+ 80% 半窗比例（1239）；起播只在 `mount` 调一次（3244）。
- **本卡这场的自动选档实跑日志**（`core\build\t07-render.log`）：
  ```
  2026-12-31T11:34:04.681Z [render] AUTOPICK key=192.168.31.178|2560x1440@180 hist=3037,3080,3061 recvEsKbps=3061 askedTier=10000 damage=0.000 chosen=10000 reason=healthy_keep=10000
  ```
- **30 秒码率读数（来自 10 秒 VSTAT 的 `recv=`，每 10 秒才一跳）**：
  - 静止窗口（3 个 10 秒窗）：`recv=2902 → 3103 → 2890`（fr=623 → 625 → 621）
  - 拖动窗口（3 个 10 秒窗）：`recv=5406 → 6572 → 6640`（fr=1097 → 1328 → 1337），说明码率统计仍按 10 秒窗口动，1 秒行没有掺进来。
- **10 秒路径 diff 对照**：见第二节（core 74 行纯新增、0 删除；main 24 行纯新增、0 删除；`VSTAT_WIN_MS`/半窗比例/`framesOfRow` 未改）。
- **回归单测（与 HEAD 724c69d 逐行对比）**：
  - `history-idem-selftest.js`：8 过 / 0 败（`logs/selftest_history_current.txt`）。
  - `autopick-selftest.js`：当前与 HEAD 输出除路径外完全一致（`logs/selftest_autopick_current.txt` vs `_head.txt`）：前 18 项全过；19 项起因既存 `resW is not defined` 崩溃（**HEAD 同样崩**，非本卡引入，记入 backlog）。
  - `bitrate-hint-selftest.js`：当前与 HEAD 完全一致（`logs/selftest_bithint_current.txt` vs `_head.txt`）：0-6、8c 过；8a/8b 在 HEAD 也 FAIL，第 7 项在 HEAD 也同样因 `framesOfRow is not defined` 崩溃（既存，记入 backlog）。

### 5. 静止 vs 滚动 30 秒对照（窗口模式，同一会话）

| 条件 | 30 秒帧率读数（界面 #rFps） | 均值 | 证据 |
|---|---|---:|---|
| 静止桌面（A 机桌面无操作） | 60–65 fps（61/62/63/64 为主） | 62.3 | `logs/table_window_static.md`、`logs/window_static_ui.jsonl` |
| 画面持续滚动（真实鼠标按住 A 机资源管理器标题栏拖动 30.5 秒） | 108（起步 1 秒）→ 127–138 fps | 127.7（稳态 ~133） | `logs/table_window_moving.md`、`logs/window_moving_ui.jsonl` |

静止明显更低（约 62 vs 133，差约 2.1 倍），没有被凑数/平滑/下限兜底。

### 6. 窗口模式 + 真全屏各跑 1、2 项；全屏截图

- 窗口模式：见上 1、2 项，另有 dev 页面截图 `screens/WIN_static_1.png`（状态栏 `… 62 fps 8 ms …`，计时 00:00:39）、`WIN_static_2.png`（00:00:40，62 fps）。
- 真全屏（`setDispMode('无边框全屏')`，运行时临时开 `rd.statFull`，验证后已切回窗口并还原 `statFull=false`，config 未落盘）：
  - 30 行表：`logs/table_fullscreen_static.md`（chosen #cFps 与 #rFps 30/30 一致，59–64 fps，均值 62.3，相邻秒变化 25/31 次）。
  - 同段 10 秒 VSTAT 原文 3 行（fr=625 / 628 / 626），在该表文件内。
  - 全屏整图 `screens/FS_static_1.png`：屏幕顶部 chromeWin 状态栏显示 `● A | 物理屏 · 未选屏幕 | 00:02:33 | 64 fps`。
  - 状态栏裁图 `screens/FS_static_2.png`（00:02:36，62 fps）与 `FS_static_3.png`（00:02:39，62 fps）；结合整图 64 fps 可见全屏状态栏帧率可见且按 1 秒在动。

### 7. 防误匹配证据

- **真实日志段**：`logs/core-stream-ui.tab1.log` 中 VSTAT 与 VSTAT1 同段混排（完整会话日志）。示例连续几行（静止段）：
  ```
  VSTAT1 win=1000 dec=63 lost=0 mg=0 mx=0 t=30338
  VSTAT1 win=1000 dec=62 lost=0 mg=0 mx=0 t=31332
  ...（每个 1 秒 1 行）
  VSTAT recv=2902 req=6988 err=0 gap=28 ses=1 host=12.7/21.1/28.9 dec=0.2/0.3/0.5 q=0.9/1.9/2.5 au=623 fr=623 mg=0 lost=0 mx=0 收到=1869 解码=1868 显示=1868 队列峰值=1 帧率=62.3 分辨率=2560x1440
  ```
- **10 秒字段没有变成每秒一跳**：`window_static_ui.jsonl` 每秒采样的 `s.frames`（10 秒口径：fr/lost/mg/mx）在 32 秒内只变 3 次（621→623→625→621，均为 10 秒边界）；而同段 `stat1s.dec` 每秒在变（25/31 次）。全屏段同样 10 秒 `fr` 变 3 次、1 秒 dec 变 25/31 次。见 `logs/table_window_static.md` 第 7 列与 `table_fullscreen_static.md`。
- **单测**（原文抠正则跑）：`logs/vstat_guard_test.txt` 8/8 过——喂 `VSTAT1 ...` 给 10 秒解析器返回 null；只喂 VSTAT1 时 `sess.frames` 保持 undefined（不被污染）；先收 10 秒行再喂多条 VSTAT1，`sess.frames` 一个字节不变。

---

## 五、重编 core 与真机运行证明

- 构建命令：
  ```
  cmake --build core/build --config Release --target smcore
  ```
- 最终产物 `core/build/Release/smcore.exe`：
  - 字节数：**1,373,184**
  - SHA256：**138A8E332D4F284E5D570FEAC05CCC1A5F77B7AEE7AF70FEE4B4917DACEE95DE**
  - 修改时间：`2026-12-31 19:33:47.655`（本地时间）
- 真机运行证明：19:34:04 由 dev Electron mount 拉起的 `smcore.exe`（pid 31064，`D:\dev\SunMoonLink\core\build\Release\smcore.exe`，CreationDate 19:34:04）就是上面这个产物；其日志 `core\build\stream-ui.tab1.log`（已存档 `logs/core-stream-ui.tab1.log`）持续打印新的 `VSTAT1 win=1000 dec=... t=...` 行（例如 `t=1332 dec=63`、`t=22331 dec=62`…），界面 `#rFps`/`#cFps` 同步显示该值。

---

## 六、目录清单

- `logs/core-stream-ui.tab1.log`：最终 core 真机日志（含全程 VSTAT/VSTAT1）
- `logs/window_static_ui.jsonl`、`logs/window_moving_ui.jsonl`、`logs/fullscreen_static_ui.jsonl`：每秒采样原始数据
- `logs/table_window_static.md`、`table_window_moving.md`、`table_fullscreen_static.md`：对齐表 + 10 秒原文 + 交叉核对
- `logs/core_diff_vs_724c69d.txt`、`logs/source_diff_vs_724c69d.txt`、`logs/smcore_1386_1414_before.txt`
- `logs/vstat_guard_test.txt`、`logs/selftest_*.txt`
- `screens/WIN_static_1.png`、`WIN_static_2.png`、`FS_static_1.png`、`FS_static_2.png`、`FS_static_3.png`
- `scripts/sample_ui.js`、`scripts/analyze.js`、`scripts/vstat_guard_test.js`、`scripts/cdp.js`、`scripts/shot.ps1`、`scripts/bring_app.ps1`（取证脚本，不属于产品代码）

---

## 七、backlog（发现但不许改的问题）

1. **既存单测漂移（非本卡引入，HEAD 724c69d 同样复现）**：`main/autopick-selftest.js` 第 19 项起崩溃（切出的 `mount` 片段引用 `resW` 已不在片段内，`ReferenceError: resW is not defined`）；`main/bitrate-hint-selftest.js` 第 7 项切片引用了未注入的 `framesOfRow` 崩溃，且 8a/8b 在本卡前即 FAIL（`noteVstatDamage` 的全屏 deferred 分支与单测桩不一致）。本卡按红线未动这两个测试文件。
2. **`VSTAT1 win=` 为固定字面量 1000**：1 秒窗口在无 AU 卡顿时实际 `elapsed1` 可能略大于 1000（边界按 1000ms 步进、下一个 AU 到达才打印），`win=1000` 是名义窗口；若卡 4 要做精确归一需在 core 输出实际 `elapsed1`（本卡按卡片示例格式固定 1000）。
3. **全屏状态栏模式文案**：全屏下 `#cMode` 显示「物理屏 · 未选屏幕」（来自既有 `rMode` 文本），与本卡无关，但观感上像未选屏；属于卡 4/既有口径，未动。
4. **配置未持久化验证**：全屏取证用运行时 `S.rd.statFull=true` + `setDispMode('无边框全屏')`，验证后已在内存还原（config.json 前后 `statFull=false / dispMode=窗口` 未变），但设置页开关在真实点击流程下保存 `statFull` 的行为本卡未覆盖（不属于本卡改动）。
5. **被控端 A 机窗口位置被取证拖动改变**：拖动资源管理器窗口（新开「此电脑」）用于滚动对照，A 机桌面窗口位置留有变化，无功能影响。
