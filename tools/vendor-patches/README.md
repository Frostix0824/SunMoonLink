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
4. **不许把改过的 vendor 源码目录直接提交进主仓**，只许 patch。（0.4.1 收口特例见文末「0.4.1 收口说明」：子模块指针 `a46fd49` 是含已登记补丁的本地提交，主仓不入库任何 vendor 源码，改动仍以本目录 patch 文件留档。）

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
| `moonlight-common-c-audio.patch` | moonlight-common-c | `a46fd49851ea37954feaf96d970fe5ff200606ca` | 0.4.1 vendor 收口：内容 = 上游 `f007641` 到 `a46fd49` 的全部改动（0.3-06 音频握手 + `--no-audio`；0.3-06s 丢包注入钩子 `LiAudioLossInjectHook`；0.4-B SDP 原文抓取钩子 `SML_RTSP_SDP_DUMP`）。基准登记为 `a46fd49` 本身（该提交已包含本补丁），子模块指针 = `a46fd49`，脚本按 already applied 跳过，干净状态 `vendor:check` 直接通过 |

### 0.4.1 收口说明（为什么基准不是上游 f007641）

- 0.3-06 立的规矩是「子模块停上游基准 + 改动走 patch」；0.4-B（主仓 0508058）把 0.3-06 补丁与新增的 15 行 SDP 抓取钩子一起提交成了子模块本地提交 `a46fd49`（在 `f007641` 之上），主仓指针随之指向 `a46fd49`，但本目录的基准登记与 patch 文件没有同步改，仍写 `f007641`，于是 `vendor:check` / `host:verify` 在干净仓库上失败（当前 a46fd49，基准 f007641）。
- 实际出包（0.4.0-beta.1 起的 smcore.exe，0.4.1 沿用）就是由 `a46fd49` 源码编出的（二进制内含 0.4-B 专属字符串 `SML_RTSP_SDP_DUMP`），因此收口方向是把登记统一到实际出包状态：指针保持 `a46fd49`，patch 文件改为 `f007641 → a46fd49` 的完整 diff 并把基准登记为 `a46fd49`。补丁内容完整留档在 patch 文件里，`f007641 + 本补丁 == a46fd49` 已逐字节核对（差 0 行）。
- 影响：`apply-vendor-patches.js` 在 `a46fd49` 上走「反向检查通过 = already applied」跳过分支，不会再往子模块工作区打改动；`npm run dist` / `npm run pack` 的 vendor 闸门在干净状态下直接放行，不再需要临时 checkout `f007641` 或套临时补丁。
- 遗留：`a46fd49` 是子模块本地提交（`origin` 指上游 moonlight-stream/moonlight-common-c，无推送权限），别人 clone 时需先把子模块 URL 指到含该提交的仓（本地仓或自建 fork），这是 0.4-B 起就存在的既有状况，本次未改变。
