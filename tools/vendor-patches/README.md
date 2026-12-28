# vendor 补丁目录（tools/vendor-patches）

这里放"对第三方子模块"的源码改动。子模块一律保持 `.gitmodules` 指向的上游提交，**不往上写本地提交**，
改动由 patch 承载 —— 这样别人 `git clone` + `git submodule update --init` 拿到的是干净的上游代码，
再由构建脚本把补丁打上去，不会出现"clone 下来缺一段代码、编出来没声音"的情况。

## 规则

1. **一张 patch 一个主题**，文件名写清模块和用途，例如 `moonlight-common-c-audio.patch`。
2. **文件头必须有三行**（脚本只认这三行，多写别的会被当注释忽略）：

   ```
   # 适用仓库: core/third_party/moonlight-common-c
   # 基准 commit: <40 位 sha>
   # 用途: 一句话说这张 patch 解决什么
   ```

   `适用仓库` 是相对项目根的路径，必须是 `.gitmodules` 里的子模块目录；
   `基准 commit` 是打补丁前子模块 HEAD 必须等于的提交（hash 前缀也行，脚本按前缀比对）。
3. **patch 用 `git diff` 从子模块导出**，路径是 `a/src/...` 这种子模块内的相对路径：

   ```
   git -C core/third_party/moonlight-common-c diff > tools/vendor-patches/xxx.patch
   ```

   然后手工补上那三行文件头。
4. **不许把改过的 vendor 源码目录直接提交进主仓**，只许 patch。

## 怎么用

```
node tools/apply-vendor-patches.js          # 打补丁（幂等：已打过会打印 already applied 并跳过）
node tools/apply-vendor-patches.js --check  # 只检查，不动手；没打上就 exit 1
```

`npm run pack` / `npm run dist` 开头已经串了这一步，`tools/verify-host.js` 里还有一道硬断言
（子模块必须在基准 commit 上、patch 必须已应用），状态不对会直接中止出包。

失败时脚本会打印冲突文件并 exit 1，**不会静默跳过**。看到冲突一般是子模块工作区被手工改过：

```
git -C core/third_party/moonlight-common-c checkout -- .
node tools/apply-vendor-patches.js
```

注意：补丁打过之后，主仓 `git status` 会显示 ` M core/third_party/moonlight-common-c`（子模块工作区有改动）。
**这是正常的，不要提交它** —— 那个指针必须一直等于上游基准提交，改动只走 patch。

## 现有补丁

| 文件 | 模块 | 基准 | 用途 |
| --- | --- | --- | --- |
| `moonlight-common-c-audio.patch` | moonlight-common-c | `f007641bd148a0d2f3b611178f4f606facb9156b` | 全部本地 vendor 改动（5 文件 +79 −9）：0.3-06 音频握手（audio streamid=audio 照常 SETUP）+ `--no-audio` 关闭支持；0.3-06s 丢包注入钩子 `LiAudioLossInjectHook`；0.4-B SDP 原文抓取钩子 `SML_RTSP_SDP_DUMP`（纯观测，2026-12-27 补登记） |
| `moonlight-common-c-cursor.patch` | moonlight-common-c | `f007641bd148a0d2f3b611178f4f606facb9156b` | 0.6.1 主控端鼠标档走 Sunshine 正规光标通道：新增导出函数 `LiSendCursorModePacket(uint8_t mode)`（`src/ControlStream.c` 实现、`src/Limelight.h` 声明，2 文件 +46 行），向加密控制流发类型 0x5509、载荷 `{1, mode, 0, 0}` 的 `IDX_CURSOR` 请求；只做发送，不改收包循环、不加回调 |

### 0.4.1 收口记录：基准 f007641 + 补丁承载（子模块指针回退）

- 0.4-B（主仓 0508058）曾把 0.3-06 补丁与新增的 15 行 SDP 抓取钩子一起提交成子模块**本地提交** `a46fd49`（在 `f007641` 之上），主仓指针也指向了它，但本目录的基准登记与 patch 没跟着改，于是 `vendor:check` / `host:verify` 在干净仓库上失败（当前 a46fd49，基准 f007641）；出包时只能临时 checkout `f007641` 再套补丁过闸门。
- `a46fd49` 是本地提交，上游 `origin` 拿不到，标准 clone 无法从零重建。2026-12-27 收口：**子模块指针回退上游基准 `f007641bd148a0d2f3b611178f4f606facb9156b`（远端可取）**；`moonlight-common-c-audio.patch` 内容改为 `f007641 → a46fd49` 的全量 diff（5 文件 +79 −9，把 0.4-B 的 SDP 钩子补登记进来），文件头基准写回 `f007641`。这样 `f007641 + 本补丁` 的源码树与出包 `smcore.exe` 的源码状态逐字节一致（git tree `30c0017b08036972f16c232689ef168742154e7c` == 原 `a46fd49` 的 tree）。
- 标准流程：`git clone` + `git submodule update --init` 拿到上游 `f007641` → `node tools/apply-vendor-patches.js` 打补丁（或直接 `npm run dist` / `npm run pack`，开头已串这一步）→ 校验通过。**补丁应用后子模块工作区是脏的（` M src/...`，主仓 ` M core/third_party/moonlight-common-c`），这是本设计的预期状态，不是问题，不要提交子模块指针**；出包校验要求的正是「HEAD == f007641 且补丁已应用」。
- 依据与日志：`docs\0.4.1-evidence\build\`（`clean-clone\` 为本地 clone 从零重建日志，`compare-pack-vs-installed.txt` 为对照包比对）。
