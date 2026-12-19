import sys, numpy as np
p = sys.argv[1]
lo = float(sys.argv[2]); hi = float(sys.argv[3])
minms = float(sys.argv[4]) if len(sys.argv) > 4 else 2.0
a = np.fromfile(p, dtype='<i2').reshape(-1, 2).astype(np.int32)
n = len(a)
zero = np.all(a == 0, axis=1)
i0, i1 = int(lo * 48000), min(int(hi * 48000), n)
segs = []
run = 0
for i in range(i0, i1):
    if zero[i]:
        run += 1
    else:
        if run * 1000.0 / 48000 >= minms:
            segs.append((i - run, i - 1, run))
        run = 0
if run * 1000.0 / 48000 >= minms:
    segs.append((i1 - run, i1 - 1, run))
print("file=%s 总样本=%d 时长=%.3fs 扫描窗=[%.1f,%.1f)s 阈值=%.1fms" % (p, n, n / 48000.0, lo, hi, minms))
print("零段数=%d" % len(segs))
for s, e, ln in segs:
    print("  start_sample=%d  end_sample=%d  start_ms=%.1f  end_ms=%.1f  时长_ms=%.1f"
          % (s, e, s * 1000.0 / 48000, (e + 1) * 1000.0 / 48000, ln * 1000.0 / 48000))
