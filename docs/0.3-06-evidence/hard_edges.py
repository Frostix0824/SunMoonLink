import sys, wave, numpy as np

path = sys.argv[1]; t0 = float(sys.argv[2]); t1 = float(sys.argv[3]); thr = float(sys.argv[4]) if len(sys.argv) > 4 else 0.03
FS = 48000
w = wave.open(path, 'rb'); ch = w.getnchannels()
w.setpos(int(t0 * FS))
raw = w.readframes(int((t1 - t0) * FS))
w.close()
x = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
if ch == 2:
    x = x.reshape(-1, 2).mean(axis=1)
d = np.abs(np.diff(x))
idx = np.where(d > thr)[0]
print("region %.2f-%.2fs  hard_edges(|dx|>%.3f)=%d" % (t0, t1, thr, len(idx)))
prev = None
for i in idx:
    t = t0 + i / FS
    gap = "" if prev is None else "  gap=%.1fms" % ((t - prev) * 1000)
    print("  t=%.4fs |dx|=%.3f%s" % (t, d[i], gap))
    prev = t
if len(idx) > 1:
    gaps = np.diff(np.array([t0 + i / FS for i in idx])) * 1000
    print("gap stats: n=%d min=%.1f p50=%.1f mean=%.1f max=%.1f ms" % (
        len(gaps), gaps.min(), np.median(gaps), gaps.mean(), gaps.max()))
