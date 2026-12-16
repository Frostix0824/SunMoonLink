"""0.3-06c：按「排除 ±0.5 s 换轨边界」的口径数爆音，并把两类静音缝分开。

爆音判据与 t1b2_fft.py 一致：相邻 10 ms 窗口能量跳变 > 20 dB 记一次。

静音缝分两类：
  - 源换轨缝（source seam）：成对出现、间隔 20±0.7 s（C 端 20 s 源文件循环换轨），按卡面口径排除；
  - 掉点缝（dropout seam）：其它静音段（欠载/丢包自愈留下的空档），不算"换轨边界"，
    它旁边的爆音照实计入，不许拿它当挡箭牌。
用法: python t1b3_pop.py <wav> [排除半径秒=0.5]
"""
import sys, json, wave
import numpy as np

RATE = 48000
LOOP_S = 20.0


def load(path):
    with wave.open(path, "rb") as w:
        raw = w.readframes(w.getnframes())
    pcm = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    return pcm.reshape(-1, 2).mean(axis=1)


def analyze(path, radius=0.5):
    mono = load(path)
    win = int(RATE * 0.01)
    m = len(mono) // win
    env = np.array([20 * np.log10(max(np.sqrt(np.mean(mono[k * win:(k + 1) * win] ** 2)), 1e-12))
                    for k in range(m)])
    pops = [float(t * 0.01) for t in np.flatnonzero(np.abs(np.diff(env)) > 20)]

    sil = env < -60.0
    seams = []
    k = 0
    while k < len(sil):
        if sil[k]:
            j = k
            while j < len(sil) and sil[j]:
                j += 1
            if j - k >= 2:
                seams.append(((k + j - 1) / 2.0) * 0.01)
            k = j
        else:
            k += 1

    # 只有彼此相隔 20±0.7 s 的缝才算源循环换轨
    src = [s for s in seams if any(abs(abs(s - o) - LOOP_S) <= 0.7 for o in seams if o != s)]

    at_src = [p for p in pops if any(abs(p - s) <= radius for s in src)]
    rest = [p for p in pops if p not in at_src]
    return {
        "file": path,
        "duration_s": round(len(mono) / RATE, 3),
        "pops_total": len(pops),
        "source_seams_s": [round(s, 2) for s in src],
        "all_silence_seams_s": [round(s, 2) for s in seams],
        "seam_silence_ms": round(float(sil.sum()) * 10.0, 1),
        "pops_at_source_seam": len(at_src),
        "pops_excluding_source_seam": len(rest),
        "pops_excluding_source_seam_times": [round(p, 2) for p in rest],
        "exclude_radius_s": radius,
    }


if __name__ == "__main__":
    print(json.dumps(analyze(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 0.5),
                     ensure_ascii=False))
