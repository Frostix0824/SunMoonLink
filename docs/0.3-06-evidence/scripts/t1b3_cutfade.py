"""0.3-06c C1：削采样「裸删 vs 等功率交叉淡化」的确定性对比。

不依赖现场录音：造一段 660 Hz / 48 kHz / 双声道正弦（和 C 端源音同频），
在任意相位点削掉 N 个采样，分别用两种做法接回去，量三个数：
  max_step   相邻采样最大跳变（满幅 = 32767）
  pops       相邻 10 ms 窗口能量跳变 > 20 dB 的次数（与现场判据同口径）
  dc_jump    削点两侧的第一阶差（越小越顺）
覆盖 N = 48（生产 1 ms/s 每次的量）到 960（压力档单次上限）。
"""
import json

import numpy as np

RATE = 48000
FREQ = 660.0
AMP = 0.5  # -6 dBFS，和现场回环的 RMS 量级接近


def tone(n, phase0=0.0):
    t = np.arange(n) / RATE
    return AMP * np.sin(2 * np.pi * FREQ * t + phase0)


def cut_raw(sig, at, n):
    return np.concatenate([sig[:at], sig[at + n:]])


def cut_crossfade(sig, at, n, fade=None):
    """等价于 sml_audio.cpp TrimRing 的写法：
    被削那段的头 fade 帧 与 削完真正接着播的 fade 帧，做等功率 cos/sin 混音后写回新头部。"""
    if fade is None:
        fade = min(96, n)  # 2 ms
    head = sig[:at]
    old = sig[at:at + fade]            # 本来接着该放的
    new = sig[at + n:at + n + fade]    # 削完之后接着放的
    w = (np.arange(1, fade + 1) / (fade + 1))
    blend = old * np.cos(w * np.pi / 2) + new * np.sin(w * np.pi / 2)
    return np.concatenate([head, blend, sig[at + n + fade:]])


def metrics(sig):
    win = int(RATE * 0.01)
    m = len(sig) // win
    env = np.array([20 * np.log10(max(np.sqrt(np.mean(sig[k * win:(k + 1) * win] ** 2)), 1e-12))
                    for k in range(m)])
    pops = int((np.abs(np.diff(env)) > 20).sum())
    step = float(np.max(np.abs(np.diff(sig))) / AMP)  # 归一化到信号幅度
    return pops, step


def run(n):
    sig = tone(RATE * 2)
    at = 30000  # 任意相位点
    raw = cut_raw(sig, at, n)
    xf = cut_crossfade(sig, at, n)
    # 只量削点附近 ±50 ms，避免把别处的东西算进来
    lo, hi = at - int(RATE * 0.05), at + int(RATE * 0.05)
    out = {}
    for name, s in (("raw", raw), ("crossfade", xf)):
        pops, step = metrics(s[lo:hi])
        out[name] = {"pops": pops, "max_step_norm": round(step, 3)}
    # 理论上纯 660 Hz 正弦的自然最大步进 = 2πf/fs ≈ 0.0864
    out["natural_step_norm"] = round(float(np.max(np.abs(np.diff(sig))) / AMP), 3)
    out["cut_samples"] = n
    return out


if __name__ == "__main__":
    print(json.dumps({str(n): run(n) for n in (48, 240, 480, 960)}, ensure_ascii=False, indent=1))
