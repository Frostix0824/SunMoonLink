"""0.3-06h H3/H4：把主机发包时刻与客户端收包窗口对齐，判空档归因。

输入三份东西：
  1) aenc.log      主机 opus 编码后逐包时刻（AENC pkt=<seq> t=<epoch ms>）
  2) 客户端日志     T1b21-listen.log（带 [+ms] 前缀的 ASTAT，pgap max/p95/n>100ms）
  3) acap.txt      从 sunshine.log 抠出来的 ACAP 行（每 10 s 一窗，带 ms 时间戳）

用法：
  python t1b21_align.py <aenc.log> <client.log> <acap.txt> [--out md]

墙钟不直接比：先用「会话内同位事件」求偏移 —— 主机 pkt=1 的发包时刻 t1，对客户端
AUDIO firstpkt wall=<ms> 收到首包的时刻，二者之差就是 offset（含单程延迟）。
按卡面要求再用 RTT/2 校正一次（RTT 从客户端首包行附近取，没有就退化为不校正并注明）。
"""

import argparse
import re
import sys

WIN_MS = 10000

AENC_RE = re.compile(r'pkt=(\d+) t=(\d+)')
ACAP_RE = re.compile(r'\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\]'
                     r'.*ACAP win=(\d+) cb=(\d+) maxgap=(\d+) sumframes=(\d+)')
ASTAT_RE = re.compile(
    r'ASTAT recv=(\d+) pkt=(\d+) lost=(\d+) plc=(\d+) dec=(\d+) stall=(\d+) '
    r'reopen=(\d+) trim=(\d+) realigns=(\d+)/(\d+)'
    r'(?: fade=(\d+) jbuf=(\d+)/(\d+))?'
    r'(?: ring=(\d+))?(?: ppm=(-?\d+))?(?: resamp=(-?\d+))?'
    r'(?: pgap max=(\d+) p95=(\d+) n>100ms=(\d+))?'
    r' buf=(-?\d+)/(-?\d+)/(-?\d+)')
STAMP_RE = re.compile(r'^(\d{2}):(\d{2}):(\d{2})\.(\d{3}) \[(?:([+-]\d+)ms|(--))\] ')
FIRSTPKT_RE = re.compile(r'AUDIO firstpkt wall=(\d+)')


def ms_of_clock(h, m, s, msec):
    """一天内的时钟 → 毫秒，只用于换算客户端行间相对时间。"""
    return ((h * 60 + m) * 60 + s) * 1000 + msec


def load_aenc(path):
    pkts = []
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            m = AENC_RE.search(line)
            if m:
                pkts.append((int(m.group(1)), int(m.group(2))))
    pkts.sort(key=lambda x: x[0])
    return pkts


def load_client(path):
    """返回 (rows, firstpkt_wall)。rows: 每窗 ASTAT 与其相对 t0 的毫秒偏移。"""
    rows = []
    firstpkt = None
    t0_ms = None
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            m = FIRSTPKT_RE.search(line)
            if m:
                firstpkt = int(m.group(1))
            st = STAMP_RE.match(line)
            if not st:
                continue
            rel = st.group(5) if st.group(5) else ('--' if st.group(6) else None)
            if rel is None:
                continue
            if rel == '--':
                if t0_ms is None:
                    t0_ms = ms_of_clock(int(st.group(1)), int(st.group(2)),
                                        int(st.group(3)), int(st.group(4)))
                continue
            rel_ms = int(rel)
            am = ASTAT_RE.search(line)
            if am:
                rows.append({
                    'rel_ms': rel_ms,
                    'pkt': int(am.group(2)), 'lost': int(am.group(3)),
                    'plc': int(am.group(4)), 'dec': int(am.group(5)),
                    'trim': int(am.group(8)),
                    'ring': int(am.group(14)) if am.group(14) else None,
                    'ppm': int(am.group(15)) if am.group(15) else None,
                    'resamp': int(am.group(16)) if am.group(16) else None,
                    'pgap_max': int(am.group(17)) if am.group(17) else 0,
                    'pgap_p95': int(am.group(18)) if am.group(18) else 0,
                    'pgap_n': int(am.group(19)) if am.group(19) else 0,
                })
    return rows, firstpkt


def load_acap(path):
    out = []
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            m = ACAP_RE.search(line)
            if not m:
                continue
            ts = m.group(1)
            hh, mm, ss = int(ts[11:13]), int(ts[14:16]), int(ts[17:19])
            msec = int(ts[20:23])
            out.append({'wall_ms': ms_of_clock(hh, mm, ss, msec),
                        'win': int(m.group(2)), 'cb': int(m.group(3)),
                        'maxgap': int(m.group(4)), 'sumframes': int(m.group(5))})
    out.sort(key=lambda r: r['wall_ms'])
    return out


def aenc_gaps(pkts):
    gaps = []
    for i in range(1, len(pkts)):
        gaps.append((pkts[i][1] - pkts[i - 1][1], pkts[i][0]))
    return gaps


def pct(vals, p):
    if not vals:
        return 0
    s = sorted(vals)
    k = min(len(s) - 1, max(0, int(round((p / 100.0) * (len(s) - 1)))))
    return s[k]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('aenc')
    ap.add_argument('client_log')
    ap.add_argument('acap')
    ap.add_argument('--rtt', type=float, default=None)
    ap.add_argument('--out', default=None)
    a = ap.parse_args()

    pkts = load_aenc(a.aenc)
    rows, firstpkt = load_client(a.client_log)
    acap = load_acap(a.acap)

    if not pkts:
        sys.exit('AENC 里没有包')
    if not rows:
        sys.exit('客户端日志里没有 ASTAT')
    if firstpkt is None:
        sys.exit('客户端日志里没有 AUDIO firstpkt wall=')

    t_first_pkt = pkts[0][1]
    offset = firstpkt - t_first_pkt          # 客户端首包墙钟 − 主机首包墙钟 ≈ 单程延迟 + 主从时钟差
    rtt_corr = (a.rtt / 2.0) if a.rtt else 0.0

    # 主机包时刻映射到客户端 t0 轴
    # 客户端窗 k 的 t0 绝对墙钟 = firstpkt_wall - (第一个 ASTAT 窗口相对它的偏差)…
    # 更稳的做法：用客户端行自带墙钟与 rel_ms 反推 t0 墙钟。
    t0_wall = None
    for line_no, ln in enumerate(open(a.client_log, 'r', encoding='utf-8', errors='replace')):
        st = STAMP_RE.match(ln)
        if st and st.group(5):
            rel = int(st.group(5))
            clk = ms_of_clock(int(st.group(1)), int(st.group(2)),
                              int(st.group(3)), int(st.group(4)))
            t0_wall = clk - rel
            break
    if t0_wall is None:
        sys.exit('推不出客户端 t0 墙钟')

    gaps = aenc_gaps(pkts)
    gap_vals = [g[0] for g in gaps]
    host_big = [(g, p) for g, p in gaps if g > 200]

    lines = []
    def w(s=''):
        lines.append(s)

    w('# 0.3-06h 上游空档对齐（T1b21）')
    w()
    w('## 对齐')
    w()
    w('| 项 | 值 |')
    w('| --- | --- |')
    w('| 主机首包 AENC pkt=1 t | %d |' % t_first_pkt)
    w('| 客户端首包到达 AUDIO firstpkt wall | %d |' % firstpkt)
    w('| offset（客户端 − 主机） | %d ms |' % offset)
    w('| RTT/2 校正 | %.1f ms |' % rtt_corr)
    w('| 对齐后主机时刻 → 客户端 t0 轴偏移 | %d ms |' % (offset + rtt_corr))
    w('| 主机包数 | %d |' % len(pkts))
    w('| 客户端 t0 墙钟 | %d |' % t0_wall)
    w()
    w('## 主机发包间隙（AENC）')
    w()
    w('| 项 | 值 |')
    w('| --- | --- |')
    w('| 间隙数 | %d |' % len(gap_vals))
    w('| 中位 | %d ms |' % pct(gap_vals, 50))
    w('| p95 | %d ms |' % pct(gap_vals, 95))
    w('| p99 | %d ms |' % pct(gap_vals, 99))
    w('| 最大 | %d ms |' % max(gap_vals))
    w('| >100 ms | %d 次 |' % sum(1 for g in gap_vals if g > 100))
    w('| >200 ms | %d 次 |' % len(host_big))
    w()

    # 主机空档按客户端轴归窗
    host_win = {}
    for g, p in host_big:
        tt = pkts[[x[0] for x in pkts].index(p)][1]
        rel = tt + offset + rtt_corr - t0_wall
        k = int(rel // WIN_MS) if rel >= 0 else -1
        host_win.setdefault(k, []).append((rel, g, p))

    client_win_big = [r for r in rows if r['pgap_max'] > 200]

    w('## 逐窗对照（只列任一侧 >200 ms 的窗）')
    w()
    w('| 窗 k | 客户端 pgap max / p95 / n>100 | 主机最大间隙 | 主机 >200 次数 | 判定 |')
    w('| --- | --- | --- | --- | --- |')
    acap_by_win = {r['win']: r for r in acap}
    ks = sorted(set([int(r['rel_ms'] // WIN_MS) for r in client_win_big]) | set(host_win.keys()))
    both = host_only = client_only = 0
    for k in ks:
        crow = None
        for r in rows:
            if int(r['rel_ms'] // WIN_MS) == k:
                crow = r
                break
        hv = host_win.get(k, [])
        hmax = max([x[1] for x in hv], default=0)
        # ACAP 相邻窗兜底（窗边界不对齐，取 k-1..k+1 的 maxgap 最大值）
        ac = [acap_by_win.get(k - 1), acap_by_win.get(k), acap_by_win.get(k + 1)]
        ac_max = max([x['maxgap'] for x in ac if x], default=0)
        hmax = max(hmax, ac_max)
        verdict = '两侧都有' if (crow and crow['pgap_max'] > 200 and hmax > 200) else (
            '仅主机' if hmax > 200 else '仅客户端')
        if verdict == '两侧都有':
            both += 1
        elif verdict == '仅主机':
            host_only += 1
        else:
            client_only += 1
        w('| %d | %s | %d | %d | %s |' % (
            k,
            ('%d / %d / %d' % (crow['pgap_max'], crow['pgap_p95'], crow['pgap_n'])) if crow else '—',
            hmax, len(hv), verdict))
    w()

    n_big = both + host_only + client_only
    w('## H4 判定')
    w()
    w('| 类别 | 窗数 | 占比 |')
    w('| --- | --- | --- |')
    for name, n in (('两侧都空', both), ('仅主机空', host_only), ('仅客户端空', client_only)):
        w('| %s | %d | %.1f%% |' % (name, n, (100.0 * n / n_big) if n_big else 0.0))
    w()
    if n_big:
        co = 100.0 * both / n_big
        if co >= 70:
            w('**结论：主机进程内**（重合率 %.1f%% ≥ 70%%）→ 走 H5-A。' % co)
        elif co < 30:
            w('**结论：网络成簇**（重合率 %.1f%% < 30%%）→ 走 H5-B。' % co)
        else:
            w('**结论：混合**（重合率 %.1f%%，两类占比见上表）。' % co)
    else:
        w('**本轮没有任何 >200 ms 的空档窗**：上游干净，pgap 全窗 ≤200 ms。')

    text = '\n'.join(lines) + '\n'
    if a.out:
        open(a.out, 'w', encoding='utf-8').write(text)
        print('已写 %s' % a.out)
    else:
        print(text)


if __name__ == '__main__':
    main()
