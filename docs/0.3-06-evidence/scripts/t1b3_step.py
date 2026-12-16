"""量回环录音里的“台阶”爆音：相邻采样最大跳变（归一化到正弦幅度）。

用法: python t1b3_step.py <wav> [exclude_radius_s]

判据思路：660 Hz / 48 kHz 正弦的自然每采样步进 = 2*pi*660/48000 ≈ 0.0864（相对幅度 A）。
裸删削采样在接缝处会出现 ~1.0 的台阶（满幅跳变），交叉淡化后应与正弦斜率同量级。
本脚本给：全局最大台阶、按 10 ms 窗的最大台阶分布、超过 0.15 / 0.20 的次数与时刻，
并把“源换轨缝 ±radius”单列（源换轨是 C 端 20 s 文件循环，与 trim 无关）。
"""
import json
import sys
import wave

import numpy as np


def load(path):
    with wave.open(path, "rb") as f:
        n = f.getnframes()
        ch = f.getnchannels()
        rate = f.getframerate()
        raw = f.readframes(n)
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    data = data.reshape(-1, ch)
    return data.mean(axis=1), rate


def source_seams(mono, rate):
    """20±0.7 s 间隔的静音缝 → 源文件换轨边界。"""
    win = int(rate * 0.05)
    env = np.sqrt(np.convolve(mono ** 2, np.ones(win) / win, mode="same"))
    db = 20 * np.log10(np.maximum(env, 1e-9))
    # 静音阈值取自适应：源循环换轨缝的底噪不一定低到 -50 dB，按整体响度的相对深度判定。
    quiet = db < (float(np.percentile(db, 90)) - 8.0)
    seams, i = [], 0
    while i < len(quiet):
        if quiet[i]:
            j = i
            while j < len(quiet) and quiet[j]:
                j += 1
            dur = (j - i) / rate
            if dur >= 0.03:
                seams.append((i + j) / 2 / rate)
            i = j
        else:
            i += 1
    if not seams:
        return []
    groups = [[seams[0]]]
    for s in seams[1:]:
        if 19.3 <= s - groups[-1][-1] <= 20.7:
            groups[-1].append(s)
        else:
            groups.append([s])
    return [g for g in groups if len(g) >= 2]


def main():
    path = sys.argv[1]
    radius = float(sys.argv[2]) if len(sys.argv) > 2 else 0.5
    mono, rate = load(path)
    amp = float(np.percentile(np.abs(mono), 99.9)) or 1.0
    step = np.abs(np.diff(mono)) / amp
    t = np.arange(len(step)) / rate

    seams = source_seams(mono, rate)
    seam_t = [s for g in seams for s in g]
    in_seam = np.zeros(len(step), dtype=bool)
    for s in seam_t:
        in_seam |= np.abs(t - s) <= radius

    w = int(rate * 0.01)
    nwin = len(step) // w
    win_max = step[: nwin * w].reshape(nwin, w).max(axis=1)

    def summary(mask):
        s = step[mask]
        if len(s) == 0:
            return {"n": 0}
        return {
            "max": round(float(s.max()), 4),
            "gt0.15": int((s > 0.15).sum()),
            "gt0.20": int((s > 0.20).sum()),
            "gt0.50": int((s > 0.50).sum()),
            "win_max_mean": round(float(np.mean(s)), 5),
        }

    top_idx = np.argsort(step)[-6:][::-1]
    out = {
        "file": path,
        "rate": rate,
        "duration_s": round(len(mono) / rate, 3),
        "amp_p999": round(amp, 3),
        "natural_sine_step_660hz": round(2 * 3.1415926 * 660 / rate, 4),
        "max_step_all": round(float(step.max()), 4),
        "win10ms_max_mean": round(float(win_max.mean()), 4),
        "win10ms_max_p95": round(float(np.percentile(win_max, 95)), 4),
        "source_seams_s": [round(s, 2) for s in seam_t],
        "all": summary(np.ones(len(step), dtype=bool)),
        "excluding_source_seam": summary(~in_seam),
        "at_source_seam": summary(in_seam),
        "top6_step_time": [
            [round(float(t[i]), 2), round(float(step[i]), 4)] for i in top_idx
        ],
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

