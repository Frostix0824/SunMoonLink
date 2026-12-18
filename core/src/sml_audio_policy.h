// 0.3-06m：修剪/插段决策的纯函数（不依赖环形缓冲、不依赖时钟）。
// 抽出来的目的：能在离线单测里喂水位序列，断言
//   a) 单次削量 ≤ stepMs（默认 20 ms）
//   b) 一次触顶事件只产生一道接缝（所有批次共用一个淡化长度）
//   c) 淡化长度符合 clamp(量/8, 4, 12) ms
// 产品二进制里**不提供**任何「人为饥饿」开关，验证只走这里。
#pragma once

#include <cstdint>

namespace smlpolicy {

constexpr int kMaxBatches = 64;

// fade = clamp(量/8, lo, hi) 帧
inline int FadeFramesForAmount(long long amountFrames, int loFade, int hiFade) {
    if (amountFrames <= 0) return loFade;
    long long f = amountFrames / 8;
    if (f < loFade) f = loFade;
    if (f > hiFade) f = hiFade;
    return (int)f;
}

struct CutPlan {
    int batches[kMaxBatches];
    int n = 0;
    long long totalFrames = 0;
    int fadeFrames = 0;
    bool truncated = false;  // true = 需要的量超过 kMaxBatches 个批次（不该发生）
};

// 一次触顶事件要削掉 needFrames：按 stepFrames 分批，淡化按「总量」算。
// 各批共用同一个 fade，先尾相接 → 听感上是一道接缝，不是 N 道台阶。
inline CutPlan PlanCapCuts(long long needFrames, int stepFrames, int loFade, int hiFade) {
    CutPlan p;
    p.totalFrames = needFrames > 0 ? needFrames : 0;
    p.fadeFrames = FadeFramesForAmount(p.totalFrames, loFade, hiFade);
    if (p.totalFrames == 0) return p;
    if (stepFrames <= 0) stepFrames = (int)p.totalFrames;
    long long left = p.totalFrames;
    while (left > 0 && p.n < kMaxBatches) {
        const int b = left > (long long)stepFrames ? stepFrames : (int)left;
        p.batches[p.n++] = b;
        left -= b;
    }
    if (left > 0) p.truncated = true;
    return p;
}

// 接缝数：一次触顶事件 = 1（所有批次共用同一个 fade）。
inline int SeamCount(const CutPlan& p) { return p.n > 0 ? 1 : 0; }

}  // namespace smlpolicy
