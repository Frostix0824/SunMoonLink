"""T1b26（0.3-06i）客户端统计：ASTAT 的 pgap 尾部 + PCM 静音段 + RMS 波动。

用法：python t1b26_stats.py <raw.log> <out.pcm>
输出：
  ASTAT 窗口数、pgap max / p95 的窗口级最大值、n>100ms 总次数、pgap>200ms 的窗口数
  PCM：>150 ms 静音段数与最长一段、逐 10 s 窗口 RMS 的最大波动
"""
import math
import re
import struct
import sys

RATE = 48000
CH = 2


def atsat(raw_path):
    rows = []
    pat = re.compile(r"pgap max=(\d+) p95=(\d+) n>100ms=(\d+)")
    recv = re.compile(r"ASTAT recv=(\d+) pkt=(\d+)")
    with open(raw_path, "r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            if not line.startswith("ASTAT"):
                continue
            m = pat.search(line)
            r = recv.search(line)
            if not m:
                continue
            rows.append(
                {
                    "max": int(m.group(1)),
                    "p95": int(m.group(2)),
                    "n100": int(m.group(3)),
                    "recv": int(r.group(1)) if r else 0,
                }
            )
    return rows


def pcm(pcm_path):
    data = open(pcm_path, "rb").read()
    n = len(data) // (2 * CH)
    frames = struct.unpack("<%dh" % (n * CH), data[: n * CH * 2])

    # 静音段：连续 10 ms 块峰值 <= 3 LSB
    block = RATE // 100  # 480 frames = 10 ms
    silent_blocks = []
    for i in range(0, n - block, block):
        chunk = frames[i * CH : (i + block) * CH]
        if max(abs(v) for v in chunk) <= 3:
            silent_blocks.append(i // block)

    # 合成连续静音段
    segs = []
    start = prev = None
    for b in silent_blocks:
        if start is None:
            start = prev = b
        elif b == prev + 1:
            prev = b
        else:
            segs.append((start, prev))
            start = prev = b
    if start is not None:
        segs.append((start, prev))

    ms = [(s * 10, (e - s + 1) * 10) for s, e in segs]
    over150 = [d for _, d in ms if d >= 150]

    # 逐 10 s RMS（dBFS），看波动
    win = RATE * 10
    rms = []
    for i in range(0, n - win, win):
        chunk = frames[i * CH : (i + win) * CH]
        acc = 0.0
        for v in chunk[::64]:  # 抽样
            acc += (v / 32768.0) ** 2
        cnt = len(chunk[::64])
        r = (acc / cnt) ** 0.5 if cnt else 0.0
        rms.append(20.0 * math.log10(r) if r > 0 else -120.0)
    return n / RATE, over150, max(over150) if over150 else 0, ms, rms


def main():
    raw, pcmf = sys.argv[1], sys.argv[2]
    rows = atsat(raw)
    print("ASTAT windows=%d" % len(rows))
    if rows:
        print("pgap max(win 最大)=%d ms" % max(r["max"] for r in rows))
        print("pgap p95(win 最大)=%d ms" % max(r["p95"] for r in rows))
        print("n>100ms 合计=%d 次" % sum(r["n100"] for r in rows))
        print("pgap>200ms 窗口=%d 个" % sum(1 for r in rows if r["max"] > 200))
        print("recv=0 窗口=%d 个" % sum(1 for r in rows if r["recv"] == 0))

    dur, over150, longest, ms, rms = pcm(pcmf)
    print("PCM 时长=%.1f s" % dur)
    print(">150ms 静音段=%d 段，最长=%d ms" % (len(over150), longest))
    if ms:
        print("最长 5 段(起点 ms, 时长 ms)=%s" % sorted(ms, key=lambda x: -x[1])[:5])
    if rms:
        print("RMS 逐 10s: min=%.2f max=%.2f 波动=%.2f dB" % (min(rms), max(rms), max(rms) - min(rms)))


if __name__ == "__main__":
    main()
