# 0.4-D 2a 内部延迟：逐帧 trace -> 中位/p95/p99/最大 + SDL 队列深度
# 口径与 0.4-B a2 完全一致：
#   L_i = (sub_i - arr_i) + q_i/48 + 15 ms
#   q_i = max(0, q_{i-1} - 48*(end_i - end_{i-1})) + dec_i   （未丢帧入队）
#   q_i = max(0, q_{i-1} - 48*(end_i - end_{i-1}))           （drop=1 不入队）
# 48 = 48000 样本/s / 1000 ms；设备缓冲按日志实测 720 样本 = 15 ms 全额计入。
import sys, re, statistics as st

def pct(sorted_vals, p):
    if not sorted_vals: return float('nan')
    k = (len(sorted_vals) - 1) * p / 100.0
    f = int(k); c = min(f + 1, len(sorted_vals) - 1)
    return sorted_vals[f] + (sorted_vals[c] - sorted_vals[f]) * (k - f)

def load(path):
    rows = []
    for line in open(path, encoding='utf-8', errors='replace'):
        if not line.startswith('ATRACE '): continue
        d = dict(re.findall(r'(\w+)=(-?\d+)', line))
        km = re.search(r'kind=(\w+)', line)
        row = {k: int(v) for k, v in d.items()}
        row['kind'] = km.group(1) if km else '?'
        rows.append(row)
    return rows

def analyze(path, dev_buf_ms=15.0):
    rows = load(path)
    q = 0.0; prev_end = None; L = []; Q = []; SUB = []; DROPS = 0; kinds = {}
    for r in rows:
        k = r.get('i', 0)
        if prev_end is None:
            prev_end = r['end']
        dt = max(0, r['end'] - prev_end); prev_end = r['end']
        q = max(0.0, q - 48.0 * dt)
        if r['drop']:
            DROPS += 1
        else:
            q += r['dec']
            sub = r['sub'] - r['arr']
            L.append(sub + q / 48.0 + dev_buf_ms)
            Q.append(q / 48.0); SUB.append(sub)
            kinds[r['kind']] = kinds.get(r['kind'], 0) + 1
    Ls = sorted(L); Qs = sorted(Q); Ss = sorted(SUB)
    out = {
        'trace': path, 'frames_total': len(rows), 'frames_enqueued': len(L), 'dropped': DROPS,
        'kinds': kinds,
        'sub_arr': (st.median(Ss), pct(Ss, 95), max(Ss)),
        'q_ms': (st.median(Qs), pct(Qs, 95), max(Qs)),
        'L_ms': (st.median(Ls), pct(Ls, 95), pct(Ls, 99), max(Ls)),
        'le40_ratio': sum(1 for x in L if x <= 40.0) / len(L) if L else float('nan'),
        'first_arr': rows[0]['arr'] if rows else None, 'last_end': rows[-1]['end'] if rows else None,
    }
    return out

if __name__ == '__main__':
    for p in sys.argv[1:]:
        o = analyze(p)
        print(f"== {o['trace']}")
        print(f"frames_total={o['frames_total']} enqueued={o['frames_enqueued']} dropped={o['dropped']} kinds={o['kinds']} win={o['first_arr']}..{o['last_end']} ms")
        print("decode+submit(sub-arr) ms: median=%.1f p95=%.1f max=%.1f" % o['sub_arr'])
        print("SDL queue depth ms: median=%.1f p95=%.1f max=%.1f" % o['q_ms'])
        print("internal latency L ms: median=%.1f p95=%.1f p99=%.1f max=%.1f ; <=40ms ratio=%.1f%%" % (*o['L_ms'], o['le40_ratio'] * 100))