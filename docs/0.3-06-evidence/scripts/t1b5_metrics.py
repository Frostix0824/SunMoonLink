#!/usr/bin/env python
"""0.3-06e 客观指标一次算完（E2 机械重复 / E4 音量 / V3 断音）。

用法：
    python t1b5_metrics.py <wav> <astat_log> <offset_sec>

口径（和 0.3-06e 卡一致，不许放宽）：
  - 静音段：10 ms RMS < -50 dBFS 连续 >= 200 ms 记为一段
  - 爆点：相邻 10 ms RMS 跳变 > 20 dB
  - 机械重复（V2 代理判据）：相邻 100 ms 波形归一化相关系数 > 0.95 的最长连续段数
    （同一帧被反复播放时前后块几乎完全相关；正常音乐/正弦连续段不会长期 > 0.95 且不重复）
  - 音量（E4）：100 ms 窗 RMS(dBFS)，排除静音窗后算极差/分位差/5 分钟线性趋势斜率
输出 JSON。
"""
import json
import math
import re
import sys
import wave

WIN_MS = 10
LVL_MS = 100


def load_wav(path):
    with wave.open(path, 'rb') as w:
        rate = w.getframerate()
        ch = w.getnchannels()
        sw = w.getsampwidth()
        n = w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        raise SystemExit('only 16-bit wav supported')
    import array
    a = array.array('h')
    a.frombytes(raw)
    return a, rate, ch, n / float(rate)


def env_10ms(a, rate, ch):
    win = max(1, rate * WIN_MS // 1000)
    env = []
    nfr = len(a) // ch
    for i in range(0, nfr - win + 1, win):
        base = i * ch
        s = 0.0
        for j in range(base, base + win * ch):
            v = a[j] / 32768.0
            s += v * v
        rms = math.sqrt(s / (win * ch))
        env.append(20.0 * math.log10(rms) if rms > 1e-9 else -120.0)
    return env


ASTAT_RE = re.compile(
    r'ASTAT recv=(\d+) pkt=(\d+) lost=(\d+) plc=(\d+) dec=(\d+) stall=(\d+) '
    r'reopen=(\d+) trim=(\d+) realigns=(\d+)/(\d+)'
    r'(?: fade=(\d+) jbuf=(\d+)/(\d+))?'
    r'(?: ring=(\d+))?(?: ppm=(-?\d+))?(?: resamp=(-?\d+))?'
    # 0.3-06h H2：pgap 由单个累计值改为 max/p95/n>100ms 三量（单包间隙分布）
    r'(?: pgap max=(\d+) p95=(\d+) n>100ms=(\d+))?'
    r' buf=(-?\d+)/(-?\d+)/(-?\d+)')


def load_astat(log):
    rows = []
    with open(log, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            m = ASTAT_RE.search(line)
            if m:
                rows.append({
                    'pkt': int(m.group(2)), 'lost': int(m.group(3)), 'plc': int(m.group(4)),
                    'dec': int(m.group(5)), 'stall': int(m.group(6)), 'reopen': int(m.group(7)),
                    'trim': int(m.group(8)), 'realigns_win': int(m.group(9)),
                    'realigns_tot': int(m.group(10)),
                    'fade': int(m.group(11)) if m.group(11) else None,
                    'jbuf': (int(m.group(12)), int(m.group(13))) if m.group(12) else None,
                    'ring': int(m.group(14)) if m.group(14) else None,
                    'ppm': int(m.group(15)) if m.group(15) else None,
                    'resamp': int(m.group(16)) if m.group(16) else None,
                    # (max, p95, n>100ms)；老日志无此段，留 None
                    'pgap': ((int(m.group(17)), int(m.group(18)), int(m.group(19)))
                             if m.group(17) is not None else None),
                    'buf': (int(m.group(20)), int(m.group(21)), int(m.group(22))),
                })
    return rows


def fmt_astat(r):
    if not r:
        return '（无）'
    s = ('pkt=%d lost=%d plc=%d dec=%d stall=%d trim=%d realigns=%d/%d'
         % (r['pkt'], r['lost'], r['plc'], r['dec'], r['stall'], r['trim'],
            r['realigns_win'], r['realigns_tot']))
    if r['fade'] is not None:
        s += ' fade=%d jbuf=%d/%d' % (r['fade'], r['jbuf'][0], r['jbuf'][1])
    if r['ring'] is not None:
        s += ' ring=%d' % r['ring']
    if r['ppm'] is not None:
        s += ' ppm=%d resamp=%d' % (r['ppm'], r['resamp'] or 0)
    if r.get('pgap'):
        s += ' pgap max=%d p95=%d n>100ms=%d' % r['pgap']
    s += ' buf=%d/%d/%d' % r['buf']
    return s


def corr_repeat(a, rate, ch):
    """相邻 100 ms 块的归一化相关系数，返回最长连续 > 0.95 的块数。"""
    blk = rate * LVL_MS // 1000
    mono = [0.0] * (len(a) // ch)
    # 下混 + 归一化，避免 28.8M 次乘法以外的开销
    for i in range(len(mono)):
        if ch == 1:
            mono[i] = a[i] / 32768.0
        else:
            mono[i] = (a[i * ch] + a[i * ch + 1]) / 65536.0
    nblk = len(mono) // blk
    best = 0
    cur = 0
    details = []
    prev = None
    for b in range(nblk):
        seg = mono[b * blk:(b + 1) * blk]
        s2 = sum(v * v for v in seg)
        if prev is not None and prev[2] > 1e-6 and s2 > 1e-6:
            dot = sum(p * q for p, q in zip(prev[1], seg))
            c = dot / math.sqrt(prev[2] * s2)
        else:
            c = 0.0
        if c > 0.95:
            cur += 1
            if cur > best:
                best = cur
        else:
            cur = 0
        if c > 0.95:
            details.append(round(b * LVL_MS / 1000.0, 2))
        prev = (b, seg, s2)
    return best, details[-12:]


def level_stats(env, sil_th=-50.0):
    per = LVL_MS // WIN_MS
    lv = []
    t = []
    for i in range(0, len(env) - per + 1, per):
        chunk = env[i:i + per]
        # 用功率平均（dB 域平均会失真）
        p = sum(10.0 ** (e / 10.0) for e in chunk) / per
        lv.append(10.0 * math.log10(p) if p > 0 else -120.0)
        t.append(i * WIN_MS / 1000.0)
    keep = [(ti, v) for ti, v in zip(t, lv) if v > sil_th]
    if not keep:
        return None
    vals = sorted(v for _, v in keep)
    n = len(vals)
    p5 = vals[int(n * 0.05)]
    p95 = vals[min(n - 1, int(n * 0.95))]
    mean = sum(vals) / n
    # 线性趋势（dB/分钟）：用最小二乘
    xs = [ti for ti, _ in keep]
    ys = [v for _, v in keep]
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    den = sum((x - mx) ** 2 for x in xs)
    slope_per_s = num / den if den else 0.0
    # 最长单调下滑段（连续 100 ms 窗累计下降）
    worst = 0.0
    run = 0.0
    for i in range(1, len(lv)):
        if lv[i] > sil_th and lv[i - 1] > sil_th:
            d = lv[i] - lv[i - 1]
            run = run + d if d < 0 else 0.0
            if run < worst:
                worst = run
    return {
        'windows': len(lv), 'used': n,
        'mean_dbfs': round(mean, 2),
        'range_p5_p95_db': round(p95 - p5, 2),
        'min_max_db': round(vals[-1] - vals[0], 2),
        'slope_db_per_min': round(slope_per_s * 60.0, 3),
        'worst_monotonic_drop_db': round(worst, 2),
    }


def main():
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    wav, log, offset = sys.argv[1], sys.argv[2], float(sys.argv[3])
    a, rate, ch, dur = load_wav(wav)
    env = env_10ms(a, rate, ch)
    astat = load_astat(log)

    sil_th = -50.0
    segs = []
    run_start = None
    for i, e in enumerate(env):
        if e < sil_th:
            if run_start is None:
                run_start = i
        else:
            if run_start is not None:
                segs.append((run_start, i))
                run_start = None
    if run_start is not None:
        segs.append((run_start, len(env)))
    long_segs = [(s, e) for s, e in segs if (e - s) * WIN_MS >= 200]

    pops = [i for i in range(1, len(env)) if abs(env[i] - env[i - 1]) > 20.0]

    best, det = corr_repeat(a, rate, ch)

    def win_of(t):
        return int((t + offset) // 10)

    table = []
    for s, e in long_segs:
        t0, t1 = s * WIN_MS / 1000.0, e * WIN_MS / 1000.0
        k = win_of(t0)
        table.append({'kind': 'silence', 't': round(t0, 2), 'ms': (e - s) * WIN_MS,
                      'win': k, 'astat': fmt_astat(astat[k] if 0 <= k < len(astat) else None)})
    for i in pops:
        k = win_of(i * WIN_MS / 1000.0)
        table.append({'kind': 'pop', 't': round(i * WIN_MS / 1000.0, 2), 'ms': WIN_MS,
                      'win': k, 'astat': fmt_astat(astat[k] if 0 <= k < len(astat) else None)})

    out = {
        'wav': wav,
        'duration_s': round(dur, 2),
        'astat_windows': len(astat),
        'astat_offset_s': offset,
        'silence': {
            'segments_total': len(segs),
            'gt200ms': len(long_segs),
            'longest_ms': round(max([(e - s) * WIN_MS for s, e in segs], default=0), 1),
            'per_minute': round(len(long_segs) / (dur / 60.0), 2),
            'over250ms': len([1 for s, e in long_segs if (e - s) * WIN_MS > 250]),
        },
        'pops': {'count': len(pops)},
        'repetition': {'blocks_100ms': int(len(a) // ch // (rate // 10)),
                       'max_consec_corr_gt095': best},
        'level': level_stats(env, sil_th),
        'table': table,
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
