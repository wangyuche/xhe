#!/usr/bin/env python3
"""底部訊號(依 Gg 2026-11-17 確認的規則,2026-11-27 修訂;照順序判斷,前一步成立才看下一步)。
用法: python3 -I bottom_signal.py <30分K.json> [<60分K.json>] [--asof "YYYY-MM-DD HH:MM"] [--days 4] [--keep-days 10]
                                  [--zone-days 2] [--channel-from "YYYY-MM-DD HH:MM"] [--svg out.svg] [--title T]
資料: Fugle candles JSON({"data":[{date,open,high,low,close,volume}...]}),歷史 + 今天盤中已由 run.sh 合併。

流程(以 30 分 K 為主,回看最近 --days 個交易日,預設 4 天):
 ① 低檔鈍化  : D 值碰到 20 以下(碰一次就算);背離是保留下來的時候,從背離前低算起
 ② 底部背離  : 兩個相鄰的確認波段低點 a → b,前低 a 的 D < 20(在鈍化區),
                後低 b 價格更低、D 沒有創低(D[b] > D[a]),且 D[b] < 30。
                背離確認後保留到跌破背離低點才失效,不受 --days 限制,最多往回 --keep-days 個交易日(Gg 2026-11-27 3A);
                回看範圍開始前就被跌破的舊背離當作沒有,繼續往回找更早、仍有效的背離
                沒有仍有效的一般背離時,改看破底翻背離(Gg 2026-12-16,見 _pdf_divergence)
 ③ 黃金交叉  : 背離低點 b(含)之後,K 由下往上穿越 D,交叉那根 D < 50(Gg 2026-11-27 1C 維持);
                破底翻背離從跌破那根(含)起找(Gg 2026-12-16 確認)
 ④ 突破 20MA : 黃金交叉之後,看「當下這根」收盤是否在 MA20 上方(跌回就不算)
 ⑤ 突破下降壓力線: 黃金交叉之後,當下這根收盤站上任一條就算(Gg 2026-11-27 2D):
                高點連線 = 背離低點 b 之前,最近兩個「後高 < 前高」的確認波段高點連線;
                通道上緣 = 給 --channel-from(30 分 K)時,下緣 低點 1 → b,平行通過兩點間離下緣最遠的高點
 ⑥ 突破水平壓力區間: 黃金交叉之後,看當下這根收盤是否站上區間上緣(Gg 2026-11-19);
                區間 = 背離低點 b 之前 --zone-days 個交易日(預設 2)內確認波段高點的最低～最高
 ⑦ 60 分 K 確認: 30 分 K 走到 ③ 之後,用同一套流程看 60 分 K 走到第幾步(不畫通道)
「首次站上」= 當下這次連續站上的第一根(中間跌回過就從最後一次重新站上算)。

KD(9,3,3): RSV 9 根;K = 2/3 前K + 1/3 RSV;D = 2/3 前D + 1/3 K;初值 50。
波段點: 前後各 3 根中的最低/最高,右邊 3 根走完才算確認(不偷看未來)。
30 分 K 的 13:30 收盤集合競價獨立 K 棒會併進 13:00(與 Fugle 60 分 K 一致)。"""
import datetime as _dt, json, sys

args = sys.argv[1:]
FLAGS = ("--asof", "--days", "--keep-days", "--zone-days", "--channel-from", "--svg", "--title")
def opt(name, default=None):
    if name in args:
        i = args.index(name)
        # 沒帶值:在最後,或後面直接接另一個已知旗標(--title "--測試" 這種值照收)
        if i + 1 >= len(args) or args[i+1] in FLAGS:
            sys.exit(f"用法錯誤: {name} 後面要接值")
        v = args[i+1]; del args[i:i+2]; return v
    return default
import re
def posint(name, default):
    v = opt(name, default)
    if not re.fullmatch(r"[1-9][0-9]*", str(v)):
        sys.exit(f"用法錯誤: {name} 要是正整數(收到 {v!r})")
    return int(v)
asof = opt("--asof"); svg = opt("--svg"); title = opt("--title", "加權指數")
days = posint("--days", "4")
zone_days = posint("--zone-days", "2")
keep_days = posint("--keep-days", "10")     # 背離確認後最多往回保留幾個交易日(Gg 2026-11-27 3A:保留到跌破才失效);小於 --days 時以 --days 為準
ch_from = opt("--channel-from")             # 通道下緣起點(低點 1)的 30 分 K 棒時間 "YYYY-MM-DD HH:MM";只用在 30 分 K
                                            # 沒給就不畫通道:低點 1 的自動選法待 Gg 確認(用背離前低會讓通道過陡、失真)
if ch_from:
    m = re.fullmatch(r"\s*(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})\s*", ch_from)
    if not m:
        sys.exit(f'用法錯誤: --channel-from 格式要是 "YYYY-MM-DD HH:MM"(收到 {ch_from!r})')
    ch_from = f"{m.group(1)} {int(m.group(2)):02d}:{m.group(3)}"
NSTEP = 6
W = 3

def tstr(b): return b["date"][:16].replace("T", " ")
def px(v): s = f"{v:,.2f}"; return s[:-3] if s.endswith(".00") else s.rstrip("0")
def zstr(z): return px(z["hi"]) if z["lo"] == z["hi"] else f"{px(z['lo'])}～{px(z['hi'])}"

def load(path):
    raw = json.load(open(path))
    if not isinstance(raw, dict) or not raw.get("data"):
        sys.exit(f"資料錯誤: {path} 沒有 K 棒(Fugle 回應: {str(raw)[:200]})")
    merged = []
    for b in sorted(raw["data"], key=lambda b: b["date"]):
        p = merged[-1] if merged else None
        if b["date"][11:16] == "13:30" and p and p["date"][:10] == b["date"][:10]:
            p.update(high=max(p["high"], b["high"]), low=min(p["low"], b["low"]), close=b["close"],
                     volume=p.get("volume", 0) + b.get("volume", 0))
        else:
            merged.append(dict(b))
    if asof:
        merged = [b for b in merged if tstr(b) <= asof]
    return merged, int(raw.get("timeframe", "30") or 30)

class Series:
    def __init__(self, bars, tf, ch=None):
        self.bars, self.tf, self.ch = bars, tf, ch     # ch = 通道低點 1 的時間(只有 30 分 K 會給)
        self.notes = []
        n = self.n = len(bars)
        self.O = [b["open"] for b in bars]; self.H = [b["high"] for b in bars]
        self.L = [b["low"] for b in bars]; self.C = [b["close"] for b in bars]
        self.K, self.D = [], []
        k = d = 50.0
        for i in range(n):
            lo, hi = min(self.L[max(0, i-8):i+1]), max(self.H[max(0, i-8):i+1])
            rsv = 50.0 if hi == lo else (self.C[i] - lo) / (hi - lo) * 100
            k = 2/3*k + rsv/3; d = 2/3*d + k/3
            self.K.append(k); self.D.append(d)
        self.MA = [sum(self.C[i-19:i+1])/20 if i >= 19 else None for i in range(n)]
        dates = sorted({b["date"][:10] for b in bars})[-days:]
        self.w0 = next(i for i, b in enumerate(bars) if b["date"][:10] >= dates[0])
        kdates = sorted({b["date"][:10] for b in bars})[-max(days, keep_days):]
        self.k0 = next(i for i, b in enumerate(bars) if b["date"][:10] >= kdates[0])
        self.last = n - 1
        self.lows = self._swings(self.L, True); self.highs = self._swings(self.H, False)
        # 通道低點 1:一開始就對 K 棒,對不到就先記下提示(不管走到第幾步都會印)
        self.p1 = None
        if ch:
            self.p1 = next((i for i, b in enumerate(bars) if tstr(b) == ch), None)
            if self.p1 is None:
                if ch > tstr(bars[-1]):
                    self.notes.append(f"通道:低點 1 {ch} 晚於資料最後一根 K 棒 {tstr(bars[-1])}(含 --asof),沒有畫通道")
                else:
                    self.notes.append(f"通道:找不到 --channel-from 指定的 K 棒 {ch}(要是 {tf} 分 K 的開始時間,例如 09:00、09:30),沒有畫通道")

    def _swings(self, arr, is_low):
        out = []
        for i in range(W, self.n - W):
            seg = arr[i-W:i+W+1]
            if arr[i] == (min(seg) if is_low else max(seg)):
                if out and i - out[-1] <= W:
                    if (arr[i] < arr[out[-1]]) if is_low else (arr[i] > arr[out[-1]]):
                        out[-1] = i
                    continue
                out.append(i)
        return out

    def t(self, i): return tstr(self.bars[i])[5:].replace("-", "/")

    def _pdf_divergence(self):
        """破底翻背離(Gg 2026-12-16「1B 2A」+ 破底翻 A):先認出破底翻,再看 KD 是否背離。
        鈍化區 = 連續 D<20 的一段;前低 a = 跌破那根之前、這段裡 D 值最低那根(鈍化區常延續到新低,
        新低那根的 D 可能更低,所以只看跌破之前的部分);
        跌破 = a 之後第一根低點 < L[a] 的 K 棒 br;破底翻 = br(含)之後第一根紅 K r(收 > 開),不必站回前低;
        背離 = L[r] < L[a] 且 D[r] > D[a] 且 D[r] < 30。
        失效 = r 之後任何一根跌破這次破底的最低點(br～r 的最低價)。從最新的鈍化區往回找,最多到 --keep-days。"""
        L, D, O, C, last = self.L, self.D, self.O, self.C, self.last
        # 跨 --keep-days 起點(k0)的鈍化區往回接到它真正的開頭,但最多再往回 --keep-days 個交易日(不無限往回);
        # 前低 a 可以在 k0 之前,但跌破 br 一定要在 k0 之後(破底這件事要在保留範圍內)
        xd = sorted({b["date"][:10] for b in self.bars[:self.k0]})[-max(days, keep_days):]
        lim = next((j for j, b in enumerate(self.bars) if xd and b["date"][:10] >= xd[0]), self.k0)
        i = lim                                                    # 從往回延伸的起點開始找鈍化區(跌破要在 k0 之後,見下)
        runs = []
        while i <= last:
            if D[i] < 20:
                j = i
                while j + 1 <= last and D[j+1] < 20: j += 1
                runs.append((i, j)); i = j + 1
            else:
                i += 1
        allc = []                                                  # 所有鈍化區、所有下跌腳的破底翻(時間順序)
        for s, e in runs:
            # 一段鈍化區裡可能跌破好幾次:每一段「下跌腳」= 前低 a 被跌破(br)→ 第一根紅 K(r);
            # a 只從這一腳跌破之前的鈍化區 K 棒選(跌破那根與 br～r 之間的 K 棒不能當前低),
            # 下一腳從紅 K r(含)起重新選前低(r 是止跌那根,它的低點是正常的前低候選)
            cands, g = [], s                                       # g = 這一腳可選前低的起點
            while g <= e:
                a, br = g, None
                for k in range(g+1, min(e+1, last)+1):            # 跌破要在鈍化區內或結束後下一根,
                                                                   # 鈍化區結束很久後再跌破不算「破底」
                    if (D[k-1], -(k-1)) < (D[a], -a):              # D 最低;同值取較晚那根
                        a = k - 1
                    if L[k] < L[a]:
                        br = k; break
                if br is None: break                               # 這段之後沒有再跌破
                # 紅 K 要在 D 離開低檔(D>=30)之前出現;D 已經回升過 30 才出現的紅 K 不算這次破底翻
                r = None
                for k in range(br, last+1):
                    if C[k] > O[k]: r = k; break
                    if D[k] >= 30: r = -1; break
                cands.append((a, br, r))
                if r == -1: break
                if r is None: break                                # 已破底、還沒出現紅 K
                g = r                                              # br > 上一個 r,所以 g 一定往後走
            for a, br, r in cands:
                if br >= self.k0 and r is not None and r >= 0 and L[r] < L[a] and D[r] > D[a] and D[r] < 30:
                    lo = min(range(br, r+1), key=lambda k: L[k])
                    allc.append({"a": a, "i": r, "confirm": r, "kept": a < self.w0, "kind": "破底翻", "br": br, "lo": lo})
        self.pdf_all = allc                                        # ③ 起點注入用(不受之後行情影響)
        # 跟一般背離一樣:成立後保留到跌破這次破底的最低點才失效(Gg 2026-11-27 3A 同一原則);
        # 較新的破底還沒跌破這個低點(還沒紅 K 或不背離)時,不影響已成立的破底翻。最新且仍有效的優先
        for c in reversed(allc):
            if not any(L[k] < L[c["lo"]] for k in range(c["i"]+1, last+1)):
                return c
        return None

    def run(self):
        """回傳 {stage, steps:{1..5: dict|None}}"""
        L, D, K, C, MA, H = self.L, self.D, self.K, self.C, self.MA, self.H
        w0, last = self.w0, self.last
        st = {}
        # ② 背離:從最新的相鄰低點往回找,第一組符合條件的就是這次的背離。
        #    先看回看範圍(--days);背離確認後保留到「跌破背離低點」才失效,不受回看天數限制,
        #    最多往回 --keep-days 個交易日(Gg 2026-11-27 3A)
        #    已被跌破的背離(不管跌破在回看範圍內或之前)都繼續往回找更早、仍沒被跌破的背離(到 --keep-days 為止),
        #    同一份行情不會因 --days 不同而結論相反(PR #41 第三輪 review)
        div = broken = None
        for j in range(len(self.lows)-1, 0, -1):
            a, b = self.lows[j-1], self.lows[j]
            if a < self.k0: break
            if D[a] < 20 and L[b] < L[a] and D[b] > D[a] and D[b] < 30:
                # 失效:背離低點之後任何一根跌破背離低點(新低點確認前就要判定,不等右邊 3 根)
                brk = next((i for i in range(b+1, last+1) if L[i] < L[b]), None)
                if brk is None:
                    div = {"a": a, "i": b, "confirm": b + W, "kept": a < w0}; break
                if broken is None and brk >= w0:   # 最新一組「在回看範圍內」被跌破的,用來報失效或附註
                    broken = {"a": a, "b": b, "i": brk, "low": min(L[b+1:last+1])}
        # 破底翻背離(Gg 2026-12-16):沒有仍有效的一般背離時用它。
        # 一般背離的後低 b 就是這次破底的低點(br～r 之間)時,一般背離照用(舊結果不變),
        # 但破底翻比 b 被確認(右邊 3 根走完)更早出現,③ 交叉沿用破底翻從 br 起找,
        # 不會因為低點晚一點被確認、交叉起點往後挪而 STAGE 倒退
        pdf = self._pdf_divergence()
        if div and pdf and div["a"] <= pdf["i"] < div["i"]:
            # 一般背離的後低在破底翻紅 K 之後才出現(還沒跌破破底低點):破底翻已先成立,維持破底翻,
            # 不因為之後才確認的一般背離讓 ③ 起點往後挪、STAGE 倒退
            div = pdf
        elif div:
            # 用成立過、且還沒被跌破的破底翻找(不依賴當下最新那個),前低 a 要在跌破之前,交叉才不會早於前低
            m = next((c for c in reversed(self.pdf_all) if div["a"] < c["br"] <= div["i"] <= c["i"] < div["confirm"]
                      and not any(L[k] < L[c["lo"]] for k in range(c["i"]+1, last+1))), None)
            if m: div["br"] = m["br"]
        elif pdf:
            div = pdf
            if broken and pdf["br"] > broken["b"]:
                self.pdf_replaced = broken      # 附註:原背離已跌破,改用(較晚的)破底翻背離
                broken = None                   # 破底翻較早時,broken 走下面的 newer_broken 附註
        if div is None and broken:
            self.div_broken = broken            # 找不到仍有效的背離 → 報「失效 ❌」(不管 ① 是否成立)
        elif div and broken:
            self.newer_broken = broken          # 仍有效的較早背離照用,附註較新那組已失效
        # ① 鈍化:回看範圍內 D<20;背離是保留下來的(前低在回看範圍外)時,鈍化從背離前低算起
        s0 = min(w0, div["a"]) if div else w0
        dz = [i for i in range(s0, last+1) if D[i] < 20]
        st[1] = {"i": dz[0], "min": min(D[i] for i in dz)} if dz else None
        st[2] = div if st[1] else None
        # ③ 黃金交叉(背離低點那根本身的交叉也算,Gg 2026-11-18)
        st[3] = None
        if st[2]:
            # 破底翻背離:從跌破前低那根(含)起找交叉(Gg 2026-12-16 確認 A;當天交叉在紅 K 前一根)
            b = st[2].get("br", st[2]["i"])
            for i in range(max(b, 1), last+1):
                if K[i-1] <= D[i-1] and K[i] > D[i] and D[i] < 50:
                    st[3] = {"i": i}; break
        # ④ 20MA(當下這根)
        st[4] = st[5] = st[6] = None
        def run_start(ok, lo):
            """當下這次連續成立的第一根(中間跌回過就從最後一次重新站上算),不早於 lo"""
            i = last
            while i > lo and ok(i-1): i -= 1
            return i
        if st[3]:
            if MA[last] and C[last] > MA[last]:
                first = run_start(lambda i: MA[i] and C[i] > MA[i], st[3]["i"])
                st[4] = {"i": first, "ma": MA[last]}
            # ⑤ 下降壓力線,兩條任一條當下收盤站上就成立(Gg 2026-11-27 2D)
            #   線 A:背離低點之前的最近兩個下降波段高點連線
            #   線 B:下降通道上緣 = 下緣(低點 1 → 背離低點 b)的平行線,通過兩低點之間離下緣最遠的高點
            b = st[2].get("lo", st[2]["i"])     # 破底翻用這次破底的最低那根當錨點(不是紅 K)
            hs = [h for h in self.highs if h < b]
            lines = []
            for j in range(len(hs)-1, 0, -1):
                a2, b2 = hs[j-1], hs[j]
                if H[b2] < H[a2]:
                    s = (H[b2]-H[a2])/(b2-a2)
                    lines.append({"kind": "高點連線", "a": a2, "b": b2, "x0": b2, "y0": H[b2], "s": s}); break
            if self.p1 is not None:
                p1 = self.p1
                if p1 >= b:
                    self.notes.append(f"通道:低點 1 {self.ch} 不在背離低點 {tstr(self.bars[b])} 之前,沒有畫通道")
                elif L[p1] <= L[b]:
                    self.notes.append(f"通道:低點 1 {px(L[p1])} 不高於背離低點 {px(L[b])},通道不是往下,不算下降壓力線")
                else:
                    if p1 not in self.lows:
                        self.notes.append(f"通道:低點 1 {self.ch} 不是確認的波段低點,下緣可能切過中間的低點,通道參考性較低")
                    s = (L[b]-L[p1])/(b-p1)
                    p2 = max(range(p1, b+1), key=lambda i: H[i] - (L[p1] + s*(i-p1)))
                    lines.append({"kind": "通道上緣", "a": p1, "b": b, "p2": p2, "x0": p2, "y0": H[p2], "s": s})
            for e in lines:
                ln = lambda x, e=e: e["y0"] + e["s"]*(x-e["x0"])
                e["line"] = ln(last)
                e["i"] = run_start(lambda i, ln=ln: C[i] > ln(i), st[3]["i"]) if C[last] > ln(last) else None
            self.lines = lines
            ok = [e for e in lines if e["i"] is not None]
            if ok:
                st[5] = min(ok, key=lambda e: e["i"])
            # ⑥ 水平壓力區間:背離低點之前 zone_days 個交易日內的確認波段高點,取最低～最高
            zd = sorted({bb["date"][:10] for bb in self.bars[:b+1]})[-zone_days:]
            zh = [h for h in hs if self.bars[h]["date"][:10] >= zd[0]] if zd else []
            if not zh and hs: zh = [hs[-1]]          # 期間內沒有高點時,退回最近一個
            if zh:
                zlo, zhi = min(H[h] for h in zh), max(H[h] for h in zh)
                self.zone = {"lo": zlo, "hi": zhi, "idx": zh}
                if C[last] > zhi:
                    st[6] = {"i": run_start(lambda i: C[i] > zhi, st[3]["i"]), "lo": zlo, "hi": zhi}
            # 參考價位(只畫線、不算步驟):前波高點 = 背離低點之前 10 個交易日內的最高價
            dts = sorted({bb["date"][:10] for bb in self.bars[:b]})[-10:]
            if dts:
                p0 = next(i for i, bb in enumerate(self.bars) if bb["date"][:10] >= dts[0])
                pk = max(range(p0, b), key=lambda i: H[i])
                self.prior_high = {"i": pk, "price": H[pk]}
        stage = 0
        for s in (1, 2, 3):
            if st[s]: stage = s
            else: break
        if stage == 3: stage = 3 + sum(1 for s in (4, 5, 6) if st[s])
        return {"stage": stage, "steps": st}

def report(S, r, label):
    st, t, D, K, L, C, MA = r["steps"], S.t, S.D, S.K, S.L, S.C, S.MA
    last = S.last
    end = _dt.datetime.strptime(tstr(S.bars[last]), "%Y-%m-%d %H:%M") + _dt.timedelta(minutes=S.tf)
    now = _dt.datetime.now(_dt.timezone(_dt.timedelta(hours=8))).replace(tzinfo=None)
    live = not asof and now < end and tstr(S.bars[last])[11:] < "13:30"
    keep = f";背離保留自 {t(st[2]['a'])}" if st[2] and st[2].get("kept") else ""
    out = [f"【{label}】{t(last)} 收 {C[last]:,.2f}  K {K[last]:.1f} / D {D[last]:.1f}  (回看 {days} 天:{t(S.w0)} 起{keep})"
           + ("  ⚠️ 最後一根還沒走完,訊號可能變動" if live else "")]
    skip = "⏸ 前一步未成立,不判斷"
    s1 = st[1]
    out.append(f"① 低檔鈍化 D<20: " + (f"有 ✅ {t(s1['i'])} 起,最低 D {s1['min']:.1f}" if s1 else f"沒有 ❌(回看期間 D 最低 {min(D[S.w0:]):.1f})"))
    if not s1 and not getattr(S, "div_broken", None): out.append("② 底部背離: " + skip)
    elif st[2]:
        a, b = st[2]["a"], st[2]["i"]
        if st[2].get("kind") == "破底翻":
            br, lo = st[2]["br"], st[2]["lo"]
            kept = f";前低已超出回看 {days} 天,未跌破破底低點 {px(L[lo])} 所以保留" if st[2].get("kept") else ""
            out.append(f"② 底部背離: 有 ✅(破底翻)前低 {t(a)} {px(L[a])}(D{D[a]:.1f},鈍化區 D 最低)→ {t(br)} 跌破、最低 {t(lo)} {px(L[lo])}"
                       f" → 破底翻紅 K {t(b)} 低 {px(L[b])}(D{D[b]:.1f}),價更低、D 較高{kept}"
                       + ("  ⚠️ 紅 K 是還沒走完的最後一根,收盤變黑 K 就不算" if live and b == last else ""))
            pr = getattr(S, "pdf_replaced", None)
            if pr:
                out.append(f"　附註:原背離 {t(pr['a'])} {px(L[pr['a']])} → {t(pr['b'])} {px(L[pr['b']])} 已在 {t(pr['i'])} 跌破失效,改用破底翻背離;跌破 {px(L[lo])} 才失效")
            else:
                out.append(f"　附註:跌破破底低點 {px(L[lo])} 才失效")
        else:
            kept = f";前低已超出回看 {days} 天,未跌破背離低點 {L[b]:,.0f} 所以保留" if st[2].get("kept") else ""
            out.append(f"② 底部背離: 有 ✅ 前低 {t(a)} {L[a]:,.0f}(D{D[a]:.1f})→ 後低 {t(b)} {L[b]:,.0f}(D{D[b]:.1f}),{t(st[2]['confirm'])} 確認{kept}")
        nb = getattr(S, "newer_broken", None)
        if nb:
            out.append(f"　附註:較新的背離 {t(nb['a'])} {px(L[nb['a']])} → {t(nb['b'])} {px(L[nb['b']])} 已在 {t(nb['i'])} 跌破失效,改用上面這組仍沒被跌破的背離")
    elif getattr(S, "div_broken", None):
        e = S.div_broken
        out.append(f"② 底部背離: 失效 ❌ {t(e['i'])} 跌破背離低點 {px(L[e['b']])}(原背離 {t(e['a'])} {px(L[e['a']])} → {t(e['b'])} {px(L[e['b']])};之後最低 {px(e['low'])}),要等新低點確認後重新判斷")
    else: out.append("② 底部背離: 沒有 ❌(需前低 D<20、後低價更低且 D 較高、D<30;或破底翻紅 K 比鈍化區 D 最低那根價更低、D 較高)")
    if not st[2]: out.append("③ 黃金交叉 D<50: " + skip)
    elif st[3]: out.append(f"③ 黃金交叉 D<50: 有 ✅ {t(st[3]['i'])} K{K[st[3]['i']]:.1f} 上穿 D{D[st[3]['i']]:.1f}")
    else: out.append(f"③ 黃金交叉 D<50: 沒有 ❌(目前 K{K[last]:.1f} {'>' if K[last] > D[last] else '<'} D{D[last]:.1f})")
    if not st[3]:
        out.append("④ 突破 20MA: " + skip); out.append("⑤ 突破下降壓力線: " + skip)
        out.append("⑥ 突破水平壓力區間: " + skip)
    else:
        out.append(f"④ 突破 20MA: 有 ✅ 當下收 {C[last]:,.0f} > MA20 {MA[last]:,.0f}(黃金交叉後 {t(st[4]['i'])} 首次站上)" if st[4]
                   else f"④ 突破 20MA: 沒有 ❌ 當下收 {C[last]:,.0f},MA20 {MA[last]:,.0f}(差 {C[last]-MA[last]:+,.0f})")
        lines = getattr(S, "lines", [])
        if not lines: out.append("⑤ 突破下降壓力線: 沒有 ❌(找不到壓力線)")
        else:
            out.append("⑤ 突破下降壓力線(任一條站上就算): " + ("有 ✅" if st[5] else "沒有 ❌"))
            for e in lines:
                if e["kind"] == "高點連線":
                    how = f"{t(e['a'])} {S.H[e['a']]:,.0f} → {t(e['b'])} {S.H[e['b']]:,.0f}"
                else:
                    how = f"下緣 {t(e['a'])} {L[e['a']]:,.0f} → {t(e['b'])} {L[e['b']]:,.0f},平行通過 {t(e['p2'])} {S.H[e['p2']]:,.0f}"
                mark = f"✅ {t(e['i'])} 首次站上" if e["i"] is not None else f"❌ 差 {C[last]-e['line']:+,.0f}"
                out.append(f"　{e['kind']}:線 {e['line']:,.0f}({how})當下收 {C[last]:,.0f} {mark}")
        z = getattr(S, "zone", None)
        if st[6]:
            out.append(f"⑥ 突破水平壓力區間: 有 ✅ 當下收 {px(C[last])} > 區間上緣 {px(z['hi'])}(區間 {zstr(z)},{t(st[6]['i'])} 首次站上)")
        elif z:
            pos = "在區間內" if C[last] >= z["lo"] else "在區間下方"
            gap = C[last]-z['hi']; gs = ("+" if gap >= 0 else "-") + px(abs(gap))
            out.append(f"⑥ 突破水平壓力區間: 沒有 ❌ 當下收 {px(C[last])},區間 {zstr(z)}({pos},離上緣 {gs})")
        else: out.append("⑥ 突破水平壓力區間: 沒有 ❌(背離前找不到波段高點)")
        v = getattr(S, "prior_high", None)
        if v: out.append(f"　參考 前波高點(10 日內最高): {t(v['i'])} {v['price']:,.0f}(當下收差 {C[last]-v['price']:+,.0f})")
    for nt in S.notes:                 # 通道提示不管走到第幾步都印
        out.append(f"⚠️ {nt}")
    out.append(f"STAGE {r['stage']}/{NSTEP}")
    return "\n".join(out)

b30, tf30 = load(args[0])
S30 = Series(b30, tf30, ch_from); r30 = S30.run()   # --channel-from 是 30 分 K 的時間,60 分 K 不套用
print(report(S30, r30, f"{tf30}分K"))
r60 = None
if len(args) > 1:
    b60, tf60 = load(args[1])
    S60 = Series(b60, tf60); r60 = S60.run()
    print()
    if r30["stage"] >= 3:
        print("⑦ 60 分 K 確認(30 分 K 已到黃金交叉):")
        print(report(S60, r60, f"{tf60}分K"))
    else:
        print(f"⑦ 60 分 K 確認: ⏸ 30 分 K 還沒走到黃金交叉,先不看(參考:60 分 K 目前 STAGE {r60['stage']}/{NSTEP})")

# 圖:30 分 K 走到 ② 背離以上才畫(走到 ③ 黃金交叉時另加前波高點、水平壓力線)
if svg and r30["stage"] >= 2:
    S, st = S30, r30["steps"]
    n, last = S.n, S.last
    O, H, L, C, K, D, MA, t = S.O, S.H, S.L, S.C, S.K, S.D, S.MA, S.t
    ph = getattr(S, "prior_high", None); zn = getattr(S, "zone", None) if st[3] else None
    i0 = max(0, min(S.w0, st[2]["a"], ph["i"] if ph else n, S.p1 if S.p1 is not None else n) - 5); N = n - i0 + 2
    Wd, Ht = 1200, 1200; Lm, Rm, T = 110, 40, 150
    P1b, P2t, P2b = 680, 915, 1120          # 價格 T..P1b;圖例 P1b..P2t(最多 5 行);KD P2t..P2b
    lo = min(L[i0:]); hi = max(H[i0:]); pad = (hi-lo)*0.06; lo -= pad; hi += pad
    X = lambda i: Lm + (Wd-Lm-Rm)*(i-i0+0.5)/N
    Y = lambda v: T + (P1b-T)*(1-(v-lo)/(hi-lo))
    YK = lambda v: P2t + (P2b-P2t)*(1-v/100)
    f = 'font-family="PingFang TC, Heiti TC, sans-serif"'
    conf = f"　60分K STAGE {r60['stage']}/{NSTEP}" if r60 and r30["stage"] >= 3 else ""
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 {Wd} {Ht}">',
         f'<rect width="{Wd}" height="{Ht}" fill="#fcfcfb"/>',
         f'<clipPath id="pricearea"><rect x="{Lm}" y="{T}" width="{Wd-Lm-Rm}" height="{P1b-T}"/></clipPath>',
         f'<text x="{Lm}" y="60" {f} font-size="38" font-weight="600" fill="#0b0b0b">{title}　{S.tf}分K 底部訊號</text>',
         f'<text x="{Lm}" y="104" {f} font-size="24" fill="#52514e">{t(i0)} – {t(last)}　STAGE {r30["stage"]}/{NSTEP}{conf}　KD(9,3,3)　Fugle</text>']
    step = next(s for s in [10, 20, 50, 100, 200, 250, 500, 1000, 2000] if (hi-lo)/s <= 8)
    v = (int(lo/step)+1)*step
    while v < hi:
        o.append(f'<line x1="{Lm}" x2="{Wd-Rm}" y1="{Y(v):.1f}" y2="{Y(v):.1f}" stroke="#ecebe6"/>')
        o.append(f'<text x="{Lm-10}" y="{Y(v)+8:.1f}" {f} font-size="20" fill="#52514e" text-anchor="end">{v:,.0f}</text>'); v += step
    o.append(f'<rect x="{X(S.w0)-8:.1f}" y="{T}" width="{X(last)-X(S.w0)+16:.1f}" height="{P2b-T}" fill="#2b6cb0" opacity="0.04"/>')
    o.append(f'<rect x="{Lm}" y="{YK(20):.1f}" width="{Wd-Lm-Rm}" height="{YK(0)-YK(20):.1f}" fill="#1e8449" opacity="0.07"/>')
    for lv in (20, 30, 50, 80):
        o.append(f'<line x1="{Lm}" x2="{Wd-Rm}" y1="{YK(lv):.1f}" y2="{YK(lv):.1f}" stroke="#e2e1dc" stroke-dasharray="{"6 4" if lv in (20, 30, 50) else "0"}"/>')
        o.append(f'<text x="{Lm-10}" y="{YK(lv)+7:.1f}" {f} font-size="20" fill="#52514e" text-anchor="end">{lv}</text>')
    o.append(f'<text x="{Lm+6}" y="{P2t-10}" {f} font-size="22" fill="#52514e">KD　<tspan fill="#2b6cb0">K</tspan>　<tspan fill="#e08a1e">D</tspan>　綠底＝D&lt;20 鈍化區</text>')
    prev, lastx = None, -999
    for i in range(i0, n):
        day = tstr(S.bars[i])[5:10]
        if day != prev and X(i) - lastx > 60:
            o.append(f'<line x1="{X(i)-8:.1f}" x2="{X(i)-8:.1f}" y1="{T}" y2="{P2b}" stroke="#f1f0ec"/>')
            o.append(f'<text x="{X(i):.1f}" y="{P2b+34}" {f} font-size="20" fill="#52514e">{day.replace("-", "/")}</text>'); lastx = X(i)
        prev = day
    pts = [(i, MA[i]) for i in range(i0, n) if MA[i]]
    o.append('<path d="' + " ".join(f'{"M" if j == 0 else "L"}{X(i):.1f},{Y(m):.1f}' for j, (i, m) in enumerate(pts)) + '" fill="none" stroke="#e08a1e" stroke-width="2.5"/>')
    o.append(f'<text x="{Wd-Rm-150}" y="{T-12}" {f} font-size="22" fill="#e08a1e">— MA20</text>')
    cw = (Wd-Lm-Rm)/N*0.6
    for i in range(i0, n):
        col = "#d64545" if C[i] >= O[i] else "#2f9e5a"
        o.append(f'<line x1="{X(i):.1f}" x2="{X(i):.1f}" y1="{Y(H[i]):.1f}" y2="{Y(L[i]):.1f}" stroke="{col}" stroke-width="1.5"/>')
        yt, yb = Y(max(O[i], C[i])), Y(min(O[i], C[i]))
        o.append(f'<rect x="{X(i)-cw/2:.1f}" y="{yt:.1f}" width="{cw:.1f}" height="{max(yb-yt, 1.5):.1f}" fill="{col}"/>')
    for arr, colr in ((K, "#2b6cb0"), (D, "#e08a1e")):
        o.append('<path d="' + " ".join(f'{"M" if j == 0 else "L"}{X(i):.1f},{YK(arr[i]):.1f}' for j, i in enumerate(range(i0, n))) + f'" fill="none" stroke="{colr}" stroke-width="2.2"/>')
    # 水平壓力區間:青色色帶(上下緣虛線),標籤在上緣靠右
    if zn:
        z0 = max(i0, min(zn["idx"]))
        yt_, yb_ = Y(zn["hi"]), Y(zn["lo"])
        o.append(f'<rect x="{X(z0):.1f}" y="{yt_:.1f}" width="{Wd-Rm-X(z0):.1f}" height="{max(yb_-yt_, 3):.1f}" fill="#0e7490" opacity="0.14"/>')
        for zy in (yt_, yb_):
            o.append(f'<line x1="{X(z0):.1f}" x2="{Wd-Rm}" y1="{zy:.1f}" y2="{zy:.1f}" stroke="#0e7490" stroke-width="2" stroke-dasharray="10 6"/>')
        for j in zn["idx"]:
            if j >= i0: o.append(f'<circle cx="{X(j):.1f}" cy="{Y(H[j]):.1f}" r="6" fill="none" stroke="#0e7490" stroke-width="2.5"/>')
        o.append(f'<text x="{Wd-Rm-6}" y="{yt_-8:.1f}" {f} font-size="21" font-weight="600" fill="#0e7490" text-anchor="end">水平壓力區間 {zstr(zn)}</text>')
    # 前波高點(從該高點畫到最右邊,標籤在線上方靠右)
    for v, colr, nm in ((ph, "#9b2c2c", "前波高點"),):
        if v and v["i"] >= i0:
            y = Y(v["price"])
            o.append(f'<line x1="{X(v["i"]):.1f}" x2="{Wd-Rm}" y1="{y:.1f}" y2="{y:.1f}" stroke="{colr}" stroke-width="2.5" stroke-dasharray="12 6"/>')
            o.append(f'<circle cx="{X(v["i"]):.1f}" cy="{y:.1f}" r="7" fill="none" stroke="{colr}" stroke-width="2.5"/>')
            o.append(f'<text x="{Wd-Rm-6}" y="{y-8:.1f}" {f} font-size="21" font-weight="600" fill="{colr}" text-anchor="end">{nm} {v["price"]:,.0f}</text>')
    def badge(x, y, num, colr):
        o.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="17" fill="{colr}"/>')
        o.append(f'<text x="{x:.1f}" y="{y+8:.1f}" {f} font-size="22" font-weight="700" fill="#fff" text-anchor="middle">{num}</text>')
    GRN, BLU, ORG, PUR = "#1e8449", "#2b6cb0", "#c0392b", "#7b3fbf"
    legend = []
    a, b = st[2]["a"], st[2]["i"]
    o.append(f'<line x1="{X(a):.1f}" y1="{Y(L[a]):.1f}" x2="{X(b):.1f}" y2="{Y(L[b]):.1f}" stroke="{GRN}" stroke-width="3" stroke-dasharray="8 5"/>')
    o.append(f'<line x1="{X(a):.1f}" y1="{YK(D[a]):.1f}" x2="{X(b):.1f}" y2="{YK(D[b]):.1f}" stroke="{GRN}" stroke-width="3" stroke-dasharray="8 5"/>')
    badge(X(b), Y(L[b]) + 34, 2, GRN)
    nm2 = "破底翻背離" if st[2].get("kind") == "破底翻" else "背離"
    legend.append((2, GRN, f"{nm2} {t(a)} {L[a]:,.0f}(D{D[a]:.0f}) → {t(b)} {L[b]:,.0f}(D{D[b]:.0f})"))
    if st[3]:
        i = st[3]["i"]
        o.append(f'<circle cx="{X(i):.1f}" cy="{YK(D[i]):.1f}" r="9" fill="none" stroke="{BLU}" stroke-width="3"/>')
        badge(X(i), YK(D[i]) - 34, 3, BLU)
        legend.append((3, BLU, f"黃金交叉 {t(i)}　K{K[i]:.0f} 上穿 D{D[i]:.0f}"))
    if st[4]:
        i = st[4]["i"]
        o.append(f'<circle cx="{X(i):.1f}" cy="{Y(MA[i]):.1f}" r="9" fill="none" stroke="{ORG}" stroke-width="3"/>')
        badge(X(i) + 30, Y(MA[i]) + 60, 4, ORG)
        legend.append((4, ORG, f"站上 20MA {t(i)}　當下收 {C[last]:,.0f} > {MA[last]:,.0f}"))
    for e in getattr(S, "lines", []):
        ln = lambda x, e=e: e["y0"] + e["s"]*(x-e["x0"])
        dash = "" if e["kind"] == "高點連線" else ' stroke-dasharray="14 7"'
        if e["kind"] == "高點連線":
            xa = max(e["a"], i0)
            for j in (e["a"], e["b"]):
                if j >= i0: o.append(f'<circle cx="{X(j):.1f}" cy="{Y(H[j]):.1f}" r="7" fill="none" stroke="{PUR}" stroke-width="2.5"/>')
        else:   # 通道:上緣＋下緣(下緣用細線),上緣通過的高點畫圈
            xa = max(e["a"], i0); sl = e["s"]; la = e["a"]
            o.append(f'<line x1="{X(xa):.1f}" y1="{Y(L[la]+sl*(xa-la)):.1f}" x2="{X(last):.1f}" y2="{Y(L[la]+sl*(last-la)):.1f}" stroke="{PUR}" stroke-width="1.5"{dash} clip-path="url(#pricearea)"/>')
            if e["p2"] >= i0: o.append(f'<circle cx="{X(e["p2"]):.1f}" cy="{Y(H[e["p2"]]):.1f}" r="7" fill="none" stroke="{PUR}" stroke-width="2.5"/>')
        o.append(f'<line x1="{X(xa):.1f}" y1="{Y(ln(xa)):.1f}" x2="{X(last):.1f}" y2="{Y(ln(last)):.1f}" stroke="{PUR}" stroke-width="3"{dash} clip-path="url(#pricearea)"/>')
    if st[5]:
        i = st[5]["i"]
        o.append(f'<path d="M{X(i):.1f},{Y(H[i])-14:.1f} l-9,-18 h18 z" fill="{PUR}"/>')
        badge(X(i), Y(H[i]) - 48, 5, PUR)
        legend.append((5, PUR, f"突破{st[5]['kind']} {t(i)}　當下收 {C[last]:,.0f} > 線 {st[5]['line']:,.0f}"))
    if st[6]:
        TEAL = "#0e7490"; i = st[6]["i"]
        o.append(f'<path d="M{X(i):.1f},{Y(H[i])-14:.1f} l-9,-18 h18 z" fill="{TEAL}"/>')
        badge(X(i) + 34, Y(H[i]) - 48, 6, TEAL)
        legend.append((6, TEAL, f"突破水平壓力區間 {t(i)}　當下收 {px(C[last])} > {px(st[6]['hi'])}"))
    ly = P1b + 62
    o.append(f'<rect x="{Lm+8}" y="{ly-26}" width="660" height="{30*len(legend)+16}" fill="#fcfcfb" opacity="0.92" stroke="#e2e1dc"/>')
    for k2, (num, colr, txt) in enumerate(sorted(legend)):
        yy = ly + 30*k2
        o.append(f'<circle cx="{Lm+28}" cy="{yy-6}" r="11" fill="{colr}"/>')
        o.append(f'<text x="{Lm+28}" y="{yy}" {f} font-size="15" font-weight="700" fill="#fff" text-anchor="middle">{num}</text>')
        o.append(f'<text x="{Lm+48}" y="{yy}" {f} font-size="21" fill="#0b0b0b">{txt}</text>')
    o.append("</svg>")
    open(svg, "w").write("\n".join(o))
    print(f"SVG {svg}")
