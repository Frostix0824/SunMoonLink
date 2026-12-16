#!/usr/bin/env python3
"""0.3-06g：直接分析「真正写进声卡的 PCM」（SML_AUDIO_DUMP 落盘的 s16le 交织裸流）。

用法：python g2_pcm_stats.py <dump.pcm> [--ch 2] [--rate 48000] [--sil-db -50]

输出：
  1 静音段统计（>150 ms / >200 ms），给 V1/V3 用
  2 排除静音后的 100 ms RMS 波动（V4）
  3 分段均值与趋势斜率（看有无单调下滑）
"""
import sys
import numpy as np

def main():
    path = sys.argv[1]
    ch, rate, sil_db = 2, 48000, -50.0
    args = sys.argv[2:]
    for i, v in enumerate(args):
        if v == '--ch':
            ch = int(args[i + 1])
        if v == '--rate':
            rate = int(args[i + 1])
        if v == '--sil-db':
            sil_db = float(args[i + 1])

    raw = np.fromfile(path, dtype='<i2')
    raw = raw[: raw.size - (raw.size % ch)]
    x = raw.reshape(-1, ch).astype(np.float32) / 32768.0
    mono = x.mean(axis=1)
    frames = mono.size
    dur = frames / rate
    print('总时长 = %.1f s（%d 帧，%d 声道 %d Hz）' % (dur, frames, ch, rate))

    step = rate // 100                      # 10 ms 窗
    n = frames // step
    blk = mono[: n * step].reshape(n, step)
    rms = np.sqrt((blk ** 2).mean(axis=1) + 1e-20)
    db = 20 * np.log10(rms + 1e-10)

    sil = db < sil_db
    # 连续静音段
    segs = []
    idx = np.flatnonzero(np.diff(np.concatenate(([0], sil.astype(np.int8), [0]))))
    for a, b in zip(idx[0::2], idx[1::2]):
        segs.append((b - a) * 10)
    print('静音窗占比 = %.2f%%（阈值 %.0f dBFS，10 ms 窗）' % (100.0 * sil.mean(), sil_db))
    for lim in (150, 200, 250):
        bad = [s for s in segs if s > lim]
        rate_min = len(bad) / (dur / 60.0) if dur else 0.0
        print('静音段 > %d ms：%d 段 / 最长 %d ms / %.2f 段每分钟' %
              (lim, len(bad), max(bad) if bad else 0, rate_min))
    if segs:
        print('最长的 10 段(ms)：', sorted(segs, reverse=True)[:10])

    # 100 ms RMS，排除跨静音
    s2 = rate // 10
    n2 = frames // s2
    b2 = mono[: n2 * s2].reshape(n2, s2)
    d2 = 20 * np.log10(np.sqrt((b2 ** 2).mean(axis=1)) + 1e-10)
    ok = d2 > sil_db
    good = d2[ok]
    if good.size:
        print('100 ms RMS（排除静音窗）：n=%d 均值 %.2f dBFS 范围 [%.2f, %.2f] 峰峰 %.2f dB' %
              (good.size, good.mean(), good.min(), good.max(), good.max() - good.min()))
        t = np.arange(d2.size) / 10.0
        tg = t[ok]
        # 5 分钟分段
        seglen = 300.0
        for s0 in np.arange(0, dur, seglen):
            m = (tg >= s0) & (tg < s0 + seglen)
            if m.sum() > 10:
                print('  %4.0f-%4.0f s 均值 %.2f dBFS' % (s0, s0 + seglen, d2[ok][m].mean()))
        slope = np.polyfit(tg, good, 1)[0]
        print('趋势斜率 %.3f dB/min（最小二乘）' % (slope * 60.0))
    else:
        print('没有有效的非静音窗')

if __name__ == '__main__':
    main()
