// 0.3-06m：修剪/插段决策的纯函数（不依赖环形缓冲、不依赖时钟）。
// 抽出来的目的：能在离线单测里喂水位序列，断言
//   a) 单次削量 ≤ stepMs（默认 20 ms）
//   b) 任何接缝的样本级跳变 ≤ 自然斜率 2 倍（660 Hz 正弦局部斜率标定）
//   c) 淡化长度符合 clamp(量/8, 4, 12) ms
//   d) 批间不许裸跳：相邻批的淡化窗口必须相邻或重叠（即每批 ≤ fade）
// 产品二进制里**不提供**任何「人为饥饿」开关，验证只走这里。
//
// 口径变更（裁定 2）：不再要求「接缝数 = 1」。20 ms 上限不放松——
// 突破 20 ms 会把 130 ms 大砍的水位崩塌 + 变频硬追请回来，属用真缺陷换假指标。
// 取而代之：批与批之间不留未淡化片段，接缝跳变按自然斜率卡。
#pragma once

#include <cmath>
#include <cstdint>

namespace smlpolicy {

constexpr int kMaxBatches = 256;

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

// 一次触顶事件要削掉 needFrames：
//   - 每批 ≤ stepFrames（20 ms 上限，不许放松）
//   - 每批 ≤ fadeFrames（保证相邻批的淡化窗口相接，批间不留裸跳）
//   - fade 按「总量」算，所有批共用
inline CutPlan PlanCapCuts(long long needFrames, int stepFrames, int loFade, int hiFade) {
    CutPlan p;
    p.totalFrames = needFrames > 0 ? needFrames : 0;
    p.fadeFrames = FadeFramesForAmount(p.totalFrames, loFade, hiFade);
    if (p.totalFrames == 0) return p;
    int chunkLimit = stepFrames > 0 ? stepFrames : (int)p.totalFrames;
    if (p.fadeFrames > 0 && chunkLimit > p.fadeFrames) chunkLimit = p.fadeFrames;
    if (chunkLimit <= 0) chunkLimit = 1;
    long long left = p.totalFrames;
    while (left > 0 && p.n < kMaxBatches) {
        const int b = left > (long long)chunkLimit ? chunkLimit : (int)left;
        p.batches[p.n++] = b;
        left -= b;
    }
    if (left > 0) p.truncated = true;
    return p;
}

// 批间不许裸跳：每批都不长于淡化窗口，则各批淡化首尾相接。
inline bool FadesAdjacent(const CutPlan& p) {
    for (int i = 0; i < p.n; ++i) {
        if (p.batches[i] > p.fadeFrames) return false;
    }
    return true;
}

// 洞（hole）尾巴与下一块 decoded 头的等功率交叉淡化。
// 目的：洞块不许"淡到零再硬跳"，而是用这几十帧把两段波形熔在一起。
inline void CrossfadeMix(const int16_t* hold, const int16_t* next, int frames, int ch, int16_t* out) {
    if (!hold || !next || !out || frames <= 0) return;
    constexpr double kPi2 = 1.5707963267948966;
    for (int i = 0; i < frames; ++i) {
        const double w = std::sin(kPi2 * (double)(i + 1) / (double)(frames + 1));  // 0→1
        for (int c = 0; c < ch; ++c) {
            const double a = (double)hold[(size_t)i * ch + c];
            const double b = (double)next[(size_t)i * ch + c];
            out[(size_t)i * ch + c] = (int16_t)lrint(a * (1.0 - w) + b * w);
        }
    }
}

// 第七版：洞事件 lookahead 用。
// 等功率（cos/sin）交叉淡化：i=0 时全取 hold，i=frames-1 时全取 next。
// 与 CrossfadeMix 的线性权重相比，等功率不会在两段相位不同时"对消"出凹口。
inline void CrossfadeEqPower(const int16_t* hold, const int16_t* next, int frames, int ch,
                             int16_t* out) {
    if (!hold || !next || !out || frames <= 0 || ch <= 0) return;
    constexpr double kPi2 = 1.5707963267948966;
    const double denom = frames > 1 ? (double)(frames - 1) : 1.0;
    for (int i = 0; i < frames; ++i) {
        const double t = (double)i / denom;            // 0→1
        const double wOut = std::cos(t * kPi2);        // hold 淡出
        const double wIn = std::sin(t * kPi2);         // next 淡入
        for (int c = 0; c < ch; ++c) {
            const double a = (double)hold[(size_t)i * ch + c];
            const double b = (double)next[(size_t)i * ch + c];
            out[(size_t)i * ch + c] = (int16_t)lrint(a * wOut + b * wIn);
        }
    }
}

// 洞事件缝合：前一半把 ext（上一块的乒乓镜像）等功率淡出到 0，后一半把 next 等功率淡入。
// 两段不在同一时刻叠加，所以不会出现"两段反相相消"那种抖动式凹口；代价是中点必然过零，
// 也就是一个长度 = 洞长的短凹口。相位未知时这已经是能做到的最干净处理。
inline void FunnelSplice(const int16_t* ext, const int16_t* next, int frames, int ch,
                         int16_t* out) {
    if (!ext || !next || !out || frames <= 0 || ch <= 0) return;
    constexpr double kPi2 = 1.5707963267948966;
    const int half = frames / 2 > 0 ? frames / 2 : 1;
    for (int i = 0; i < frames; ++i) {
        double g = 0.0;
        const int16_t* src = ext;
        if (i < half) {
            g = std::cos(kPi2 * (double)i / (double)half);        // 1 → 0
            src = ext;
        } else {
            const int k = i - half;
            const int span = frames - half > 0 ? frames - half : 1;
            g = std::sin(kPi2 * (double)k / (double)span);        // 0 → 1
            src = next;
        }
        for (int c = 0; c < ch; ++c) {
            out[(size_t)i * ch + c] = (int16_t)lrint((double)src[(size_t)i * ch + c] * g);
        }
    }
}

// 洞事件缝合（第七版口径）：
//   前 hFrames 帧 = ext（上一块的乒乓镜像）淡出到 0，顶上被洞占掉的那段时间；
//   后 nFrames 帧 = next 整块淡入，从 0 回到 1。
// 两段不重叠，所以不会出现"两段反相相消"的抖动凹口；总长度 = hFrames + nFrames，
// 正好等于「洞 + 下一块」的真实时长，环里不会少帧、不会多帧（不制造水位突变）。
inline void HoleBridge(const int16_t* ext, const int16_t* next, int hFrames, int nFrames, int ch,
                       int16_t* out) {
    if (!ext || !next || !out || hFrames <= 0 || nFrames <= 0 || ch <= 0) return;
    constexpr double kPi2 = 1.5707963267948966;
    for (int i = 0; i < hFrames; ++i) {
        const double g = std::cos(kPi2 * (double)(i + 1) / (double)hFrames);  // 1 → 0
        for (int c = 0; c < ch; ++c) {
            out[(size_t)i * ch + c] = (int16_t)lrint((double)ext[(size_t)i * ch + c] * g);
        }
    }
    for (int i = 0; i < nFrames; ++i) {
        const double g = std::sin(kPi2 * (double)(i + 1) / (double)nFrames);  // 0 → 1
        for (int c = 0; c < ch; ++c) {
            out[(size_t)(hFrames + i) * ch + c] =
                (int16_t)lrint((double)next[(size_t)i * ch + c] * g);
        }
    }
}

// 洞填充的读指针：从上一块的末尾往回"乒乓"读。
// 值在两端都连续（只有导数折角，没有样本级跳变），所以接缝第一样本天然等于
// 上一块最后一个样本，不需要再做"相位对齐"的搜索。
inline int PingPongIndex(int i, int frames) {
    if (frames <= 1) return 0;
    const int period = 2 * (frames - 1);
    int k = i % period;
    if (k < 0) k += period;
    return (k <= frames - 1) ? (frames - 1 - k) : (k - (frames - 1));
}

}  // namespace smlpolicy
