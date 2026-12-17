"""J3：排除断链窗口后的静音与 RMS（与含断链段的口径对照）。

用法：python t1b26_excl.py <raw.log> <out.pcm>
断链窗口 = pgap max > 200 ms 的 10 s 窗口；这些窗口整段排除后再统计。
"""
import math
import re
import struct
import sys

RATE, CH = 48000, 2


def windows(raw):
    rows = []
    with open(raw, encoding="utf-8", errors="ignore") as f:
        for line in f:
            if not line.startswith("ASTAT"):
                continue
            m = re.search(r"pgap max=(\d+)", line)
            if m:
                rows.append(int(m.group(1)))
    return rows


def main():
    raw, p = sys.argv[1], sys.argv[2]
    pg = windows(raw)
    bad = [i for i, v in enumerate(pg) if v > 200]
    # 把相邻断链窗口合并成区间（含 1 窗余量）
    iv = []
    for i in bad:
        if iv and i <= iv[-1][1] + 1:
            iv[-1][1] = i + 1
        else:
            iv.append([i, i + 1])
    print("断链区间(窗口): %s  合计 %.0f s" % (iv, sum(b - a for a, b in iv) * 10))

    data = open(p, "rb").read()
    n = len(data) // (2 * CH)
    fr = struct.unpack("<%dh" % (n * CH), data[: n * CH * 2])
    block = RATE // 100

    def in_bad(ms):
        for a, b in iv:
            if a * 10000 <= ms < b * 10000:
                return True
        return False

    # 静音段（10 ms 块峰值 <=3）
    sil = []
    for i in range(0, n - block, block):
        c = fr[i * CH : (i + block) * CH]
        if max(abs(v) for v in c) <= 3:
            sil.append(i // block)
    segs, s0, p0 = [], None, None
    for b in sil:
        if s0 is None:
            s0 = p0 = b
        elif b == p0 + 1:
            p0 = b
        else:
            segs.append((s0, p0))
            s0 = p0 = b
    if s0 is not None:
        segs.append((s0, p0))
    segs_ms = [(a * 10, (b - a + 1) * 10) for a, b in segs]
    over = [x for x in segs_ms if x[1] >= 150]

    clean_over = [x for x in over if not in_bad(x[0])]
    print("全部 >150ms 静音段=%d（合计 %.1f s，最长 %d ms）" % (
        len(over), sum(d for _, d in over) / 1000.0,
        max([d for _, d in over] or [0])))
    print("排除断链窗口后 >150ms 静音段=%d（合计 %.1f s，最长 %d ms）%s" % (
        len(clean_over), sum(d for _, d in clean_over) / 1000.0,
        max([d for _, d in clean_over] or [0]),
        " 明细=" + str(clean_over[:6]) if clean_over else ""))

    # RMS：逐 10 s，排除断链窗口
    win = RATE * 10
    allr, cleanr = [], []
    for k, i in enumerate(range(0, n - win, win)):
        c = fr[i * CH : (i + win) * CH : 64]
        acc = sum((v / 32768.0) ** 2 for v in c)
        r = math.sqrt(acc / len(c)) if c else 0.0
        db = 20 * math.log10(r) if r > 0 else -120.0
        allr.append(db)
        if k not in bad:
            cleanr.append(db)
    print("RMS 全部窗口: min=%.2f max=%.2f 波动=%.2f dB（%d 窗）" % (
        min(allr), max(allr), max(allr) - min(allr), len(allr)))
    if cleanr:
        print("RMS 排除断链窗口: min=%.2f max=%.2f 波动=%.2f dB（%d 窗）" % (
            min(cleanr), max(cleanr), max(cleanr) - min(cleanr), len(cleanr)))


if __name__ == "__main__":
    main()
