import sys, wave, numpy as np

p, out, t0, dur = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
x = np.fromfile(p, dtype=np.int16)
i0 = int(t0 * 48000) * 2
n = int(dur * 48000) * 2
seg = x[i0:i0 + n]
w = wave.open(out, "wb")
w.setnchannels(2); w.setsampwidth(2); w.setframerate(48000)
w.writeframes(seg.tobytes()); w.close()
print("%s  %.3fs  %d bytes" % (out, len(seg) / 2 / 48000, len(seg) * 2))
