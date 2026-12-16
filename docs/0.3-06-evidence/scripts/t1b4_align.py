#!/usr/bin/env python
"""0.3-06e E1：把听感（录音里的静音段/爆点）和 ASTAT 窗口对齐。

用法：
    python t1b4_align.py <wav> <astat_log> <offset_sec>

offset_sec = 录音起点相对「第 0 个 ASTAT 窗口起点」的偏移（秒）。
即：窗口 k 覆盖录音时间 [k*10 - offset, (k+1)*10 - offset)。

输出：
  1) 静音段（>200 ms）及其时间戳、所在窗口、该窗 ASTAT 关键字段
  2) 爆点（相邻 10 ms 能量跳变 > 20 dB）时间戳及所在窗口
  3) 统计：静音段次数、每分钟次数、最长静音
"""
import json
import math
import re
import sys
import wave

WIN_MS = 10


def load_env(path):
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
    win = max(1, rate * WIN_MS // 1000)
    env = []
    for i in range(0, len(a) // ch - win + 1, win):
        s = 0.0
        base = i * ch
        for j in range(base, base + win * ch):
            v = a[j] / 32768.0
            s += v * v
        rms = math.sqrt(s / (win * ch))
        env.append(20.0 * math.log10(rms) if rms > 1e-9 else -120.0)
    return env, rate, len(a) // ch / rate


ASTAT_RE = re.compile(
    r'ASTAT recv=(\d+) pkt=(\d+) lost=(\d+) plc=(\d+) dec=(\d+) stall=(\d+) '
    r'reopen=(\d+) trim=(\d+) realigns=(\d+)/(\d+) buf=(-?\d+)/(-?\d+)/(-?\d+)')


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
                    'buf': (int(m.group(11)), int(m.group(12)), int(m.group(13))),
                })
    return rows


def win_of(t_sec, offset):
    return int((t_sec + offset) // 10)


def fmt_astat(r):
    if not r:
        return '（无）'
    return ('pkt=%d lost=%d plc=%d dec=%d stall=%d trim=%d realigns=%d/%d buf=%d/%d/%d'
            % (r['pkt'], r['lost'], r['plc'], r['dec'], r['stall'], r['trim'],
               r['realigns_win'], r['realigns_tot'], r['buf'][0], r['buf'][1], r['buf'][2]))


def main():
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    wav, log, offset = sys.argv[1], sys.argv[2], float(sys.argv[3])
    env, rate, dur = load_env(wav)
    astat = load_astat(log)

    # 静音阈值：660 Hz 单音约 -20 dBFS，取 -50 dB 以下视为静音（相对口径，不做绝对猜测）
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
    long_segs = [(a, b) for a, b in segs if (b - a) * WIN_MS >= 200]

    pops = []
    for i in range(1, len(env)):
        if abs(env[i] - env[i - 1]) > 20.0:
            pops.append(i)

    out = {}
    out['wav'] = wav
    out['duration_s'] = round(dur, 2)
    out['silence_threshold_db'] = sil_th
    out['silence_segments_total'] = len(segs)
    out['silence_segments_gt200ms'] = len(long_segs)
    out['longest_silence_ms'] = round(max([(b - a) * WIN_MS for a, b in segs], default=0), 1)
    out['per_minute'] = round(len(long_segs) / (dur / 60.0), 2) if dur > 0 else 0
    out['pop_count'] = len(pops)

    table = []
    for a, b in long_segs:
        t0 = a * WIN_MS / 1000.0
        t1 = b * WIN_MS / 1000.0
        k = win_of(t0, offset)
        table.append({
            'kind': 'silence',
            't_start': round(t0, 3), 't_end': round(t1, 3), 'dur_ms': (b - a) * WIN_MS,
            'win': k, 'astat': fmt_astat(astat[k] if 0 <= k < len(astat) else None),
        })
    for i in pops:
        t0 = i * WIN_MS / 1000.0
        k = win_of(t0, offset)
        table.append({
            'kind': 'pop',
            't_start': round(t0, 3), 't_end': round(t0 + WIN_MS / 1000.0, 3), 'dur_ms': WIN_MS,
            'win': k, 'astat': fmt_astat(astat[k] if 0 <= k < len(astat) else None),
        })
    out['table'] = table
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
