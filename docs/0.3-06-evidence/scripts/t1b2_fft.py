import sys, json, wave
import numpy as np

RATE = 48000


def load(path):
    with wave.open(path, "rb") as w:
        raw = w.readframes(w.getnframes())
    pcm = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    return pcm.reshape(-1, 2).mean(axis=1)


def seg_peak(seg):
    s = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
    f = np.fft.rfftfreq(len(seg), 1.0 / RATE)
    i = int(np.argmax(s[1:])) + 1
    return float(f[i]), float(s[i] / (s[1:].mean() + 1e-12))


def analyze(path, segs=8):
    mono = load(path)
    spec = np.abs(np.fft.rfft(mono * np.hanning(len(mono))))
    freqs = np.fft.rfftfreq(len(mono), 1.0 / RATE)
    i = int(np.argmax(spec[1:])) + 1
    win = int(RATE * 0.01)
    m = len(mono) // win
    env = np.array([20 * np.log10(max(np.sqrt(np.mean(mono[k * win:(k + 1) * win] ** 2)), 1e-12))
                    for k in range(m)])
    jumps = np.abs(np.diff(env))
    pops = np.flatnonzero(jumps > 20)
    L = len(mono) // segs
    peaks = [seg_peak(mono[k * L:(k + 1) * L]) for k in range(segs)]
    return {
        "file": path,
        "duration_s": round(len(mono) / RATE, 3),
        "fft_peak_hz": round(float(freqs[i]), 1),
        "fft_peak_over_mean": round(float(spec[i] / (spec[1:].mean() + 1e-12)), 1),
        "segment_peak_hz": [round(p[0], 1) for p in peaks],
        "segment_peak_over_mean": [round(p[1], 1) for p in peaks],
        "pops_gt20dB_10ms": int(len(pops)),
        "pop_times_s": [round(float(t * 0.01), 2) for t in pops],
    }


if __name__ == "__main__":
    print(json.dumps(analyze(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 8),
                     ensure_ascii=False))
