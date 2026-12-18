import re, sys, os, statistics as st

# 0.3-06o 第 1 步 ASTAT 解析：三档同口径对比
# 用法: py t1e01_stats.py <raw.log> [more logs...]

KEYS = {
    'recv': r'recv=(-?\d+)', 'pkt': r'pkt=(-?\d+)', 'lost': r'lost=(-?\d+)',
    'plc': r'plc=(-?\d+)', 'trim': r'trim=(-?\d+)', 'trimcum': r'trim_ms=-?\d+/(-?\d+)',
    'rimax': r'rimax=(-?\d+)', 'phasejump': r'phasejump=(-?\d+)/',
    'pjmax': r'pjmax=(-?\d+)', 'hole': r'hole=(-?\d+)', 'jbuf': r'jbuf=(\d+)/',
    'jbufpeak': r'jbuf=\d+/(\d+)', 'ring': r'ring=(-?\d+)', 'resamp': r'resamp=(-?\d+)',
    'gapmax': r'pgap max=(-?\d+)', 'p95': r'p95=(-?\d+)', 'n100': r'n>100ms=(-?\d+)',
    'und': r'und=(-?\d+)', 'lkah': r'lkah=(-?\d+)',
    'gapmed': r'pgap_med=(-?\d+)', 'n50': r'n>50ms=(-?\d+)',
    'trimsingle': r'trimmax_single=(-?\d+)', 'trimwin': r'trim_win=(-?\d+)',
    'trim5s': r'trim_5s=(-?\d+)', 'undpgap': r'und_pgap=(-?\d+)',
    'undtrim': r'und_trim=(-?\d+)', 'evdrop': r'evdrop=(-?\d+)',
    # 0.3-06r：lost 改包级口径，块级口径改名 lostblk；新增 rcv（实收包数）与断言计数
    'lostblk': r'lostblk=(-?\d+)', 'audit': r'audit=(-?\d+)',
    'inj': r'inj=(-?\d+)', 'rcv': r'rcv=(-?\d+)',
}
MODE = re.compile(r'awrite=(\w+)')


def parse(path):
    rows = []
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            if not line.startswith('ASTAT '):
                continue
            r = {}
            for k, pat in KEYS.items():
                m = re.search(pat, line)
                r[k] = int(m.group(1)) if m else None
            m = MODE.search(line)
            r['mode'] = m.group(1) if m else 'sync(旧)'
            rows.append(r)
    return rows


def q(vals, p):
    vals = sorted(vals)
    if not vals:
        return None
    k = (len(vals) - 1) * p
    lo, hi = int(k), min(int(k) + 1, len(vals) - 1)
    return vals[lo] + (vals[hi] - vals[lo]) * (k - lo)


def report(path):
    rows = parse(path)
    if not rows:
        print(f'{os.path.basename(path)}: 没有 ASTAT 行')
        return
    winmax = [r['gapmax'] for r in rows if r['gapmax'] is not None]
    med_new = [r['gapmed'] for r in rows if r['gapmed'] is not None]
    n100 = sum(r['n100'] or 0 for r in rows)
    n50 = sum(r['n50'] or 0 for r in rows)
    w50 = sum(1 for r in rows if (r['gapmax'] or 0) > 50)
    w100 = sum(1 for r in rows if (r['gapmax'] or 0) > 100)
    trimcum = [r['trimcum'] for r in rows if r['trimcum'] is not None]
    print('=' * 78)
    print(f'{os.path.basename(path)}  mode={rows[-1]["mode"]}  windows={len(rows)}')
    print(f'  pgap 窗 max：中位={st.median(winmax):.0f} ms  p95={q(winmax,0.95):.0f}  '
          f'max={max(winmax)}  >50 窗={w50}  >100 窗={w100}')
    if med_new:
        print(f'  pgap 真中位（每窗 pgap_med 的中位）={st.median(med_new):.0f} ms  '
              f'（逐窗范围 {min(med_new)}–{max(med_new)}）')
    print(f'  pgap >100ms 次数合计={n100}   >50ms 次数合计={n50}')
    print(f'  trim 次数={sum(r["trim"] or 0 for r in rows)}  '
          f'trimmax_single 峰值={max([r["rimax"] or 0 for r in rows])} ms  '
          f'trim_win 合计={sum(r["trimwin"] or 0 for r in rows)} ms  '
          f'trim_5s 峰值={max([r["trim5s"] or 0 for r in rows])} ms  '
          f'累计 trim_ms={max(trimcum) if trimcum else None}')
    print(f'  und 累计={rows[-1]["und"]}  und_pgap={sum(r["undpgap"] or 0 for r in rows)}  '
          f'und_trim={sum(r["undtrim"] or 0 for r in rows)}')
    print(f'  lost={sum(r["lost"] or 0 for r in rows)}（包级/FEC补回）  '
          f'lostblk={sum(r["lostblk"] or 0 for r in rows)}（块级/救不回）  '
          f'inj={sum(r["inj"] or 0 for r in rows)}  audit={sum(r["audit"] or 0 for r in rows)}  '
          f'plc={sum(r["plc"] or 0 for r in rows)}  '
          f'hole={rows[-1]["hole"]}  lkah={rows[-1]["lkah"]}  '
          f'phasejump={rows[-1]["phasejump"]} pjmax={max([r["pjmax"] or 0 for r in rows])}')
    naud = 0
    try:
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            naud = sum(1 for line in f if line.startswith('AUDIT '))
    except OSError:
        pass
    print(f'  AUDIT 行（文件内实计）={naud}')
    print(f'  ring 范围={min([r["ring"] for r in rows])}–{max([r["ring"] for r in rows])} ms  '
          f'jbuf 峰值={max([r["jbufpeak"] or 0 for r in rows])}  evdrop={sum(r["evdrop"] or 0 for r in rows)}')
    # 冒头时刻（窗序号 × 10 s）
    over = [(i * 10, r['gapmax'], r['n100']) for i, r in enumerate(rows) if (r['gapmax'] or 0) > 50]
    if over:
        print('  pgap max >50 的窗（t 秒, max, n>100）: ' +
              ', '.join(f'{t}:{m}({n})' for t, m, n in over[:24]))
    return rows


if __name__ == '__main__':
    for p in sys.argv[1:]:
        report(p)
