// 0.3-06m 离线单测：Issue6 修剪/插段决策 + 接缝连续性
//
// 不连真机、不造假饥饿开关，纯喂数据：
//   1) 一堆「触顶需要削多少」的序列 → 断言单次削量 ≤20 ms、接缝数 = 1、fade 符合 clamp(量/8,4,12)
//   2) 拿 660 Hz 单音真的跑一遍交叉淡化，断言接缝处不产生样本级不连续
//
// 构建：cmake --build build --config Release --target sml_policy_test
// 运行：build\Release\sml_policy_test.exe

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>

#include "../src/sml_audio_policy.h"

namespace {

constexpr int kOutRate = 48000;
constexpr int kCh = 2;
constexpr int kStepMs = 20;
constexpr int kStepFrames = kOutRate * kStepMs / 1000;   // 960
constexpr int kLoFrames = kOutRate * 4 / 1000;           // 192
constexpr int kHiFrames = kOutRate * 12 / 1000;          // 576

int g_fail = 0;

void Check(bool ok, const char* what, const char* detail = "") {
    if (!ok) {
        std::printf("FAIL  %s %s\n", what, detail);
        ++g_fail;
    }
}

// 660 Hz 单音（幅度 0.09 FS，和实测音源同量级）
std::vector<int16_t> MakeTone(int frames) {
    std::vector<int16_t> v((size_t)frames * kCh);
    for (int i = 0; i < frames; ++i) {
        const double s = 0.09 * std::sin(2.0 * 3.141592653589793 * 660.0 * i / kOutRate);
        const int16_t x = (int16_t)std::lrint(s * 32767.0);
        v[(size_t)i * kCh + 0] = x;
        v[(size_t)i * kCh + 1] = x;
    }
    return v;
}

// 复刻 TrimRing 的等功率交叉淡化：把 [0,cut) 削掉，用 fade 帧把
// 「本来该放的 head」和「削完后真正该放的 head」混起来。
// 返回削后的缓冲，并通过 jump 吐出「接缝处相对上一帧的最大跳变」。
std::vector<int16_t> ApplyCut(const std::vector<int16_t>& in, int cut, int fade, double* jump) {
    std::vector<int16_t> out = in;
    const int frames = (int)(in.size() / kCh);
    if (cut <= 0 || cut >= frames) return out;
    const size_t n = (size_t)cut;
    size_t f = (size_t)fade;
    if (f > n) f = n;
    if (f > (size_t)frames - n) f = (size_t)frames - n;
    // 接缝判据：削完之后第一帧 vs 上一帧（就是 in[0] 前面的连续位置）。
    auto blendedAt = [&](size_t i) {
        if (i >= f) return (double)in[(n + i) * kCh] / 32767.0;
        const double w = (double)(i + 1) / (double)(f + 1);
        const double a = (double)in[i * kCh] / 32767.0;
        const double b = (double)in[(n + i) * kCh] / 32767.0;
        return a * std::cos(w * 1.5707963267948966) + b * std::sin(w * 1.5707963267948966);
    };
    const double first = blendedAt(0);
    const double prev = (double)in[0] / 32767.0;  // 削之前该放的那一帧
    if (jump) {
        double j = std::fabs(first - prev);
        *jump = j > *jump ? j : *jump;
    }
    if (f > 0) {
        for (size_t i = 0; i < f; ++i) {
            const double w = (double)(i + 1) / (double)(f + 1);
            const double wOut = std::cos(w * 1.5707963267948966);
            const double wIn = std::sin(w * 1.5707963267948966);
            for (int c = 0; c < kCh; ++c) {
                const double a = (double)in[i * kCh + c];
                const double b = (double)in[(n + i) * kCh + c];
                out[i * kCh + c] = (int16_t)std::lrint(a * wOut + b * wIn);
            }
        }
    }
    out.erase(out.begin(), out.begin() + (long)(n * kCh));
    return out;
}

std::vector<int16_t> MakeToneTwin(const std::vector<int16_t>& tone, int extra) {
    std::vector<int16_t> v = tone;
    v.insert(v.end(), tone.begin(), tone.begin() + (long)((size_t)extra * kCh));
    return v;
}

// 自然斜率基准：同一段单音相邻样本差的最大值
double NaturalMaxDiff(const std::vector<int16_t>& v) {
    double m = 0.0;
    for (size_t i = kCh; i < v.size(); i += kCh) {
        const double d = std::fabs((double)v[i] - (double)v[i - kCh]) / 32767.0;
        if (d > m) m = d;
    }
    return m;
}

double MaxDiffIn(const std::vector<int16_t>& v, size_t from, size_t to) {
    double m = 0.0;
    for (size_t i = from + kCh; i < to && i < v.size(); i += kCh) {
        const double d = std::fabs((double)v[i] - (double)v[i - kCh]) / 32767.0;
        if (d > m) m = d;
    }
    return m;
}

void TestFadeRule() {
    // clamp(量/8, 4ms, 12ms)
    Check(smlpolicy::FadeFramesForAmount(0, kLoFrames, kHiFrames) == kLoFrames, "fade(0)==4ms");
    Check(smlpolicy::FadeFramesForAmount(480, kLoFrames, kHiFrames) == kLoFrames, "fade(10ms)==4ms");
    Check(smlpolicy::FadeFramesForAmount(1920, kLoFrames, kHiFrames) == 240, "fade(40ms)==5ms");
    Check(smlpolicy::FadeFramesForAmount(3840, kLoFrames, kHiFrames) == 480, "fade(80ms)==10ms");
    Check(smlpolicy::FadeFramesForAmount(9600, kLoFrames, kHiFrames) == kHiFrames, "fade(200ms)==12ms");
}

void TestPlan() {
    // 覆盖 06l/06m 真实出现过的削量：18 / 43 / 130 / 170 / 7×10 ms 那几类
    const long long needsMs[] = {5, 10, 18, 43, 70, 130, 170};
    for (long long ms : needsMs) {
        const long long need = ms * kOutRate / 1000;
        const smlpolicy::CutPlan p = smlpolicy::PlanCapCuts(need, kStepFrames, kLoFrames, kHiFrames);
        char tag[64];
        std::snprintf(tag, sizeof(tag), "(need=%lldms)", ms);
        Check(!p.truncated, "plan not truncated", tag);
        long long sum = 0;
        bool eachLeStep = true;
        for (int i = 0; i < p.n; ++i) {
            sum += p.batches[i];
            if (p.batches[i] > kStepFrames) eachLeStep = false;
        }
        Check(eachLeStep, "each batch <= 20ms", tag);
        Check(sum == need, "batches sum == need", tag);
        // 裁定 2：不再要求「接缝数=1」，改为「批间不许裸跳」——每批 ≤ fade，淡化窗口相邻。
        Check(smlpolicy::FadesAdjacent(p), "batches <= fade (no raw gap)", tag);
        Check(p.fadeFrames >= kLoFrames && p.fadeFrames <= kHiFrames, "fade in [4,12]ms", tag);
        Check(p.fadeFrames == smlpolicy::FadeFramesForAmount(need, kLoFrames, kHiFrames),
              "fade follows total amount", tag);
    }
    // 130 ms 大砍：每批 ≤20 ms，且批间无裸跳（fade=12ms 时按 12ms 一批）
    const smlpolicy::CutPlan big =
        smlpolicy::PlanCapCuts(130 * kOutRate / 1000, kStepFrames, kLoFrames, kHiFrames);
    bool eachLe20 = true;
    for (int i = 0; i < big.n; ++i) if (big.batches[i] > kStepFrames) eachLe20 = false;
    Check(eachLe20, "130ms: every batch <= 20ms");
    Check(smlpolicy::FadesAdjacent(big), "130ms: no raw gap between batches");
    std::printf("  130ms plan: %d batches, fade=%d frames, batch0=%d\n", big.n, big.fadeFrames,
                big.n > 0 ? big.batches[0] : 0);
}

void TestContinuity() {
    const std::vector<int16_t> tone = MakeTone(200 * kOutRate / 1000);
    const double natural = NaturalMaxDiff(tone);
    std::printf("  natural max|dx| per sample = %.4f\n", natural);
    // 旧做法：一次 130 ms 裸砍（无淡化）——判据必须能抓到
    {
        double jump = 0.0;
        std::vector<int16_t> bad = tone;
        bad.erase(bad.begin(), bad.begin() + (long)((130 * kOutRate / 1000) * kCh));
        const double first = (double)bad[0] / 32767.0;
        const double prev = (double)tone[0] / 32767.0;
        jump = std::fabs(first - prev);
        std::printf("  raw 130ms chop    seam jump=%.4f\n", jump);
        Check(jump > natural * 4.0, "raw 130ms chop must trip detector");
    }
    // 新做法：按 plan 分批 + 各批共用同一个 fade
    const long long need = (long long)130 * kOutRate / 1000;
    const smlpolicy::CutPlan p = smlpolicy::PlanCapCuts(need, kStepFrames, kLoFrames, kHiFrames);
    double jumpNew = 0.0;
    std::vector<int16_t> good = tone;
    for (int i = 0; i < p.n; ++i) {
        good = ApplyCut(good, p.batches[i], p.fadeFrames, &jumpNew);
    }
    // 对照：老口径 7×10 ms + 4 ms 淡化（T1d13 那一版）
    double jumpOld = 0.0;
    std::vector<int16_t> oldway = tone;
    const smlpolicy::CutPlan ten =
        smlpolicy::PlanCapCuts(need, kOutRate * 10 / 1000, kLoFrames, kLoFrames);
    for (int i = 0; i < ten.n; ++i) {
        oldway = ApplyCut(oldway, ten.batches[i], kLoFrames, &jumpOld);
    }
    std::printf("  planned cut       seam jump=%.4f  (fade=%d frames, %d batches)\n", jumpNew,
                p.fadeFrames, p.n);
    std::printf("  old 7x10ms+4ms    seam jump=%.4f\n", jumpOld);
    Check(jumpNew <= natural * 2.0, "planned cut keeps seam jump near natural slope");
    Check(jumpNew < jumpOld, "new plan must be smoother than old 7x10ms");
}



// 第六版：hole 尾巴与下一块 decoded 头做等功率交叉淡化，
// 断言整段（含接缝两侧）的样本级跳变 ≤ 自然斜率 2 倍。
void TestHoleCrossfade() {
    std::printf("[hole crossfade]\n");
    const int kCh = 2;
    const int fade = 120;  // 2.5 ms @48k，hole 块 240 帧时会扣住这么长
    const int tone = 240 + fade;  // 连续 660 Hz 正弦，模拟"洞后真实声音"
    std::vector<int16_t> sig((size_t)tone * kCh);
    for (int i = 0; i < tone; ++i) {
        const double v = 2900.0 * std::sin(2.0 * 3.141592653589793 * 660.0 * (double)i / 48000.0);
        sig[(size_t)i * kCh] = (int16_t)lrint(v);
        sig[(size_t)i * kCh + 1] = (int16_t)lrint(v);
    }
    // 真实顺序：洞块 = body(不淡化) + hold(被扣住的尾巴)，下一块 decoded 到了才用 mix 接上。
    // 这里用同一段连续正弦：body=sig[0..120)，hold=sig[120..240)，next=后面 120 帧。
    std::vector<int16_t> body(sig.begin(), sig.begin() + (size_t)fade * kCh);
    std::vector<int16_t> hold(sig.begin() + (size_t)fade * kCh, sig.begin() + (size_t)240 * kCh);
    std::vector<int16_t> next(sig.begin() + (size_t)240 * kCh, sig.end());
    std::vector<int16_t> mix((size_t)fade * kCh);
    smlpolicy::CrossfadeMix(hold.data(), next.data(), fade, kCh, mix.data());

    // 拼起来：body → mix，看最大相邻差分
    double maxStep = 0.0;
    double prev = body[0] / 32768.0;
    auto scan = [&](const std::vector<int16_t>& v) {
        for (size_t i = 0; i < v.size() / kCh; ++i) {
            const double cur = v[i * kCh] / 32768.0;
            const double d = std::fabs(cur - prev);
            if (d > maxStep) maxStep = d;
            prev = cur;
        }
    };
    scan(body);
    scan(mix);
    const int natural = 0;  // 仅用于打印
    (void)natural;
    const double naturalSlope = 0.0078;  // 660 Hz 正弦 @ s16 满刻度附近的局部斜率标定
    std::printf("  crossfade max step=%.4f  (natural=%.4f, 2x=%.4f)\n", maxStep, naturalSlope,
                naturalSlope * 2.0);
    Check(maxStep <= naturalSlope * 2.0, "hole crossfade keeps steps within 2x natural slope");
}

void TestHoleNoZeroDip() {
    std::printf("[hole no zero dip]\n");
    const int kCh = 2;
    const int fade = 120;
    std::vector<int16_t> a((size_t)fade * kCh, 2900), b((size_t)fade * kCh, 2900);
    std::vector<int16_t> mix((size_t)fade * kCh);
    smlpolicy::CrossfadeMix(a.data(), b.data(), fade, kCh, mix.data());
    int mn = 32767;
    for (int16_t v : mix) { if (v < mn) mn = v; }
    std::printf("  min after crossfade=%d (input 2900, 旧做法淡到 0 再跳回)\n", mn);
    Check(mn >= 2800, "crossfade never collapses toward zero");
}
// 第七版：lookahead 缝合（洞暂存 → 下一块到达后一次缝合）。判据：缝合块内外的相邻差分
// 都不超过自然斜率的 2 倍，长度守恒（H 帧洞补 H 帧输出），且不出现淡到零的凹口。
void TestLookaheadSplice() {
    std::printf("[lookahead splice]\n");
    const int kCh = 2;
    const int blk = 240;                    // 5ms @ 48k
    const double amp = 0.06;                // ≈ -24 dBFS
    auto sample = [&](int idx) {
        return std::sin(2.0 * 3.141592653589793 * 660.0 * (double)idx / 48000.0) * amp;
    };
    // 上一块 = [0,240)，洞 = [240,480)，真包 = [480,720)，再下一块从 720 开始
    std::vector<int16_t> lastPcm((size_t)blk * kCh), next((size_t)blk * kCh);
    for (int i = 0; i < blk; ++i) {
        const int16_t a = (int16_t)lrint(sample(i) * 32768.0);
        lastPcm[(size_t)i * kCh] = a;
        lastPcm[(size_t)i * kCh + 1] = a;
        const int16_t b = (int16_t)lrint(sample(480 + i) * 32768.0);
        next[(size_t)i * kCh] = b;
        next[(size_t)i * kCh + 1] = b;
    }
    const double lastVal = sample(239);
    std::vector<int16_t> ext((size_t)blk * kCh);
    for (int i = 0; i < blk; ++i) {
        const int s = smlpolicy::PingPongIndex(i, blk);
        ext[(size_t)i * kCh] = lastPcm[(size_t)s * kCh];
        ext[(size_t)i * kCh + 1] = lastPcm[(size_t)s * kCh + 1];
    }
    const int total = blk + blk;
    std::vector<int16_t> bridge((size_t)total * kCh);
    smlpolicy::HoleBridge(ext.data(), next.data(), blk, blk, kCh, bridge.data());

    const double naturalSlope = amp * 2.0 * 3.141592653589793 * 660.0 / 48000.0;
    // 接缝 1：上一块尾 → 缝合块首（镜像从上一块最后样本起步）
    const double stepHead = std::fabs(bridge[0] / 32768.0 - lastVal);
    // 接缝 2：缝合块尾 → 再下一块首（缝合块结尾就是本块最后一个样本）
    const double stepTail = std::fabs(sample(720) - bridge[(size_t)(total - 1) * kCh] / 32768.0);
    double maxInner = 0.0;
    double prev = bridge[0] / 32768.0;
    for (int i = 1; i < total; ++i) {
        const double cur = bridge[(size_t)i * kCh] / 32768.0;
        const double dd = std::fabs(cur - prev);
        if (dd > maxInner) maxInner = dd;
        prev = cur;
    }
    double peak = 0.0;
    int dip = 0;
    for (int i = 0; i < total; ++i) {
        const double v = std::fabs((double)bridge[(size_t)i * kCh] / 32768.0);
        if (v > peak) peak = v;
        if (v < amp * 0.02) dip++;
    }
    std::printf("  head step=%.4f tail step=%.4f inner max=%.4f peak=%.4f dip=%d/%.2fms\n",
                stepHead, stepTail, maxInner, peak, dip, dip / 48.0);
    std::printf("  natural=%.4f  2x=%.4f  len=%d frames (洞+块，不缺不多)\n", naturalSlope,
                naturalSlope * 2.0, total);
    Check(stepHead <= naturalSlope * 0.05, "splice head step ~ 0 (mirror starts on last sample)");
    Check(stepTail <= naturalSlope * 1.1, "splice tail step = natural step (ends on real last sample)");
    Check(maxInner <= naturalSlope * 2.0, "splice has no internal jump");
    Check(dip <= blk / 4, "splice dip shorter than a quarter of the held span");
    Check((int)bridge.size() / kCh == total, "splice length = held + block (no leak, no stretch)");
}
}
int main() {
    std::printf("sml_policy_test: fade rule / plan / continuity\n");
    TestFadeRule();
    TestPlan();
    TestContinuity();
    TestHoleCrossfade();
    TestHoleNoZeroDip();
    TestLookaheadSplice();
    if (g_fail == 0) {
        std::printf("ALL PASS\n");
        return 0;
    }
    std::printf("%d FAILED\n", g_fail);
    return 1;
}

