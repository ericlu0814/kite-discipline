#!/usr/bin/env python3
"""抓行情資料，寫到 data/ 底下的 markets.json、stocks.json、etf.json、us.json。

用法：python3 scripts/fetch.py          更新台股（指數、個股、ETF），盤後的排程用
      python3 scripts/fetch.py --us     只更新美股，早上的排程用
      python3 scripts/fetch.py --all    台股和美股都更新
只用 Python 內建模組，不需要另外安裝套件。

資料來源
- 加權、櫃買指數：FinMind
- 個股、ETF、美股日線：Yahoo Finance
- 當日成交金額、名稱：證交所、櫃買中心公開資料（成交金額只算盤中整股，不含鉅額、盤後定價、零股）
- 月營收年增率、產業別：證交所、櫃買中心公開資料（最新一個月）
- 營收是否創高、財報（EPS、毛利率）：FinMind，有請求上限，所以分次補齊並存在 data/cache.json

個股的指標（均線、MACD 柱、月 KD）在這裡算好，網頁只負責套條件和顯示。
"""
import json, os, sys, time, datetime, urllib.request, urllib.parse
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
MIN_AMT = 1.0        # 成交金額滿幾億才納入（所有策略都要求 > 1 億）
MAX_STOCKS = 1000    # 最多抓幾檔（成交金額滿 1 億的通常 600 檔上下，等於不設限）
REV_HISTORY_PER_RUN = 150   # 每次最多向 FinMind 補幾檔的營收歷史
FIN_PER_RUN = 60            # 每次最多補幾檔財報
UA = "Mozilla/5.0"
TOKEN = os.environ.get("FINMIND_TOKEN", "")

ETFS = {
    "市值型": ["0050", "006208", "00981A", "00881", "00662", "00830"],
    "高息型": ["0056", "00878", "00919", "00929", "00918", "00713"],
    "非股票型": ["00631L", "00937B", "00751B", "00679B", "00933B", "00724B"],
}
US = [("MU", "美光科技", "半導體"), ("NVDA", "輝達", "半導體"), ("AAPL", "蘋果", "電腦硬體"),
      ("AVGO", "博通", "半導體"), ("MSFT", "微軟", "軟體與服務"), ("AMZN", "亞馬遜", "零售"),
      ("TSLA", "特斯拉", "汽車"), ("GOOGL", "Alphabet", "網路服務"), ("META", "Meta", "網路服務"),
      ("AMD", "超微", "半導體"), ("TSM", "台積電 ADR", "半導體"), ("PLTR", "Palantir", "軟體與服務"),
      ("NFLX", "Netflix", "媒體"), ("ORCL", "甲骨文", "軟體與服務"), ("INTC", "英特爾", "半導體")]


def get(url, headers=None, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            last = e
            time.sleep(1.5 * (i + 1))
    raise last


def finmind(dataset, data_id, start):
    q = urllib.parse.urlencode({"dataset": dataset, "data_id": data_id, "start_date": start})
    h = {"Authorization": "Bearer " + TOKEN} if TOKEN else None
    d = get("https://api.finmindtrade.com/api/v4/data?" + q, h, tries=1)
    if d.get("status") != 200:
        raise RuntimeError("FinMind %s %s: %s" % (dataset, data_id, d.get("msg")))
    return d["data"]


def yahoo(symbol, rng="5y"):
    """回傳 {dates,o,h,l,c,v,divs:[(date,amount)]}，抓不到回傳 None。"""
    url = "https://query1.finance.yahoo.com/v8/finance/chart/%s?range=%s&interval=1d&events=div" % (
        urllib.parse.quote(symbol), rng)
    try:
        res = get(url)["chart"]["result"]
    except Exception:
        return None
    if not res or "timestamp" not in res[0]:
        return None
    r = res[0]
    off = r["meta"].get("gmtoffset", 0)
    q = r["indicators"]["quote"][0]
    day = lambda t: datetime.datetime.utcfromtimestamp(t + off).strftime("%Y-%m-%d")
    out = {k: [] for k in ("dates", "o", "h", "l", "c", "v", "f")}
    adj = ((r["indicators"].get("adjclose") or [{}])[0].get("adjclose")) or [None] * len(r["timestamp"])
    for t, o, h, l, c, v, a in zip(r["timestamp"], q["open"], q["high"], q["low"], q["close"], q["volume"], adj):
        if c is None:
            continue
        out["f"].append(a / c if a and c else 1.0)   # 還原權息係數（還原價 = 原價 × f）
        out["dates"].append(day(t))
        out["o"].append(o if o is not None else c)
        out["h"].append(h if h is not None else c)
        out["l"].append(l if l is not None else c)
        out["c"].append(c)
        out["v"].append(v or 0)
    divs = (r.get("events") or {}).get("dividends") or {}
    out["divs"] = sorted((day(d["date"]), d["amount"]) for d in divs.values())
    return out if len(out["c"]) >= 2 else None


def intraday(symbol):
    """最近一個交易日的 5 分鐘收盤價（畫當日走勢用），抓不到回傳空串列。"""
    try:
        r = get("https://query1.finance.yahoo.com/v8/finance/chart/%s?range=1d&interval=5m" % urllib.parse.quote(symbol), tries=2)
        c = r["chart"]["result"][0]["indicators"]["quote"][0]["close"]
        return [round(x, 2) for x in c if x is not None]
    except Exception:
        return []


def num(s):
    try:
        return float(str(s).replace(",", ""))
    except ValueError:
        return None


# ---------- 指標 ----------
def sma_last(a, n, back=0):
    end = len(a) - back
    return sum(a[end - n:end]) / n if end >= n else None


def ema(a, n):
    k, out, e = 2 / (n + 1), [], a[0]
    for i, x in enumerate(a):
        e = x * k + e * (1 - k) if i else x
        out.append(e)
    return out


def osc(a):
    """MACD 柱（DIF − 訊號線）。"""
    f, s = ema(a, 12), ema(a, 26)
    dif = [x - y for x, y in zip(f, s)]
    dea = ema(dif, 9)
    return [x - y for x, y in zip(dif, dea)]


def bars(d, key):
    """把日線併成週線或月線，回傳 [{k,h,l,c}]。"""
    out = []
    for i, date in enumerate(d["dates"]):
        k = key(date)
        if out and out[-1]["k"] == k:
            b = out[-1]
            b["h"], b["l"], b["c"] = max(b["h"], d["h"][i]), min(b["l"], d["l"][i]), d["c"][i]
        else:
            out.append({"k": k, "h": d["h"][i], "l": d["l"][i], "c": d["c"][i]})
    return out


def week_key(date):
    y, w, _ = datetime.date.fromisoformat(date).isocalendar()
    return "%d-%02d" % (y, w)


def di(b):  # 需求指數，台灣看盤軟體算 MACD 的慣用價
    return (b["h"] + b["l"] + 2 * b["c"]) / 4


def kd(bs, n=9):
    K, D, ks, ds = 50.0, 50.0, [], []
    for i in range(len(bs)):
        w = bs[max(0, i - n + 1):i + 1]
        hi, lo = max(b["h"] for b in w), min(b["l"] for b in w)
        rsv = (bs[i]["c"] - lo) / (hi - lo) * 100 if hi > lo else 50
        K = K * 2 / 3 + rsv / 3
        D = D * 2 / 3 + K / 3
        ks.append(K)
        ds.append(D)
    return ks, ds


def r2(x, n=2):
    return None if x is None else round(x, n)


def snapshot(d):
    """算出選股條件需要的所有數值。"""
    c = d["c"]
    daily = [{"h": h, "l": l, "c": x} for h, l, x in zip(d["h"], d["l"], c)]
    od = osc([di(b) for b in daily])
    wk, mo = bars(d, week_key), bars(d, lambda s: s[:7])
    om = osc([di(b) for b in mo])
    # 原 App 的週線指標用「還原權息」價格算（用名單反推確認過），所以週 OSC 與起漲週的均線都用還原價
    f = d.get("f") or [1.0] * len(c)
    a = {"dates": d["dates"], "h": [x * y for x, y in zip(d["h"], f)], "l": [x * y for x, y in zip(d["l"], f)],
         "c": [x * y for x, y in zip(c, f)]}
    ac, awk = a["c"], bars(a, week_key)
    ow = osc([di(b) for b in awk])
    awc = [b["c"] for b in awk]
    e12, e26 = ema(ac, 12), ema(ac, 26)
    mk, md = kd(mo)
    return {
        "od": [r2(x, 3) for x in od[-2:]],          # 日 OSC：前一日、當日
        "ow": [r2(x, 3) for x in ow[-3:]],          # 週 OSC：前兩週、前一週、本週
        "om": [r2(x, 3) for x in om[-2:]],          # 月 OSC：前一月、本月
        "mk": [r2(x, 1) for x in mk[-5:]],          # 月 K：最後一個是本月
        "md": [r2(x, 1) for x in md[-5:]],
        "ma5": r2(sma_last(c, 5)), "ma20": r2(sma_last(c, 20)), "ma60": r2(sma_last(c, 60)),
        "ma60p": r2(sma_last(c, 60, 1)), "ma120": r2(sma_last(c, 120)), "ma240": r2(sma_last(c, 240)),
        "mc": [r2(b["c"]) for b in mo[-8:]],        # 月收盤：最後一個是本月
        "wc": [r2(b["c"]) for b in wk[-3:]],        # 週收盤：最後一個是本週
        "nw": len(wk), "nm": len(mo),
        # 起漲週風箏用（全部以還原價計算）
        "q": {"c": r2(ac[-1]), "dif": r2(e12[-1] - e26[-1], 3),
              "ma5": r2(sma_last(ac, 5)), "ma20": r2(sma_last(ac, 20)),
              "ma60": r2(sma_last(ac, 60)), "ma60p": r2(sma_last(ac, 60, 1)),
              "ma120": r2(sma_last(ac, 120)), "ma240": r2(sma_last(ac, 240)),
              "w5": r2(sma_last(awc, 5)), "w5p": r2(sma_last(awc, 5, 1)),
              "w20": r2(sma_last(awc, 20)), "w20p": r2(sma_last(awc, 20, 1))},
    }


def last_bar(d):
    return {"o": r2(d["o"][-1]), "h": r2(d["h"][-1]), "l": r2(d["l"][-1]), "c": r2(d["c"][-1]), "p": r2(d["c"][-2])}


# ---------- 交易所資料 ----------
def exchange_quotes():
    """{代號: (名稱, 市場, 成交金額億, 成交張數)}，含 ETF。"""
    out = {}
    rows = get("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL")
    # 證交所的全日成交金額含鉅額、盤後定價與零股；原 App 的成交金額榜只算盤中整股，所以把這四項扣掉
    # （櫃買中心的數字本來就不含，不用扣）。每項：(網址, 股數欄, 股數倍率, 金額欄)
    ymd = str(int(rows[0]["Date"][:-4]) + 1911) + rows[0]["Date"][-4:] if rows and rows[0].get("Date") else ""
    # openapi 這份要到傍晚才換成當天的資料，太早跑會拿到前一個交易日的成交金額（股價卻是當天的）。
    # 所以先問證交所網站的「每日收盤行情」有沒有比較新的日期，有就用它。
    day = datetime.datetime.utcnow() + datetime.timedelta(hours=8)
    for _ in range(7):
        d8 = day.strftime("%Y%m%d")
        if d8 <= ymd:
            break
        try:
            d = get("https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=%s&type=ALLBUT0999&response=json" % d8, tries=2)
            tb = [t for t in d.get("tables") or [] if "每日收盤行情" in (t.get("title") or "") and t.get("data")]
            if d.get("stat") == "OK" and tb:
                rows = [{"Code": x[0].strip(), "Name": x[1].strip(), "TradeVolume": x[2], "TradeValue": x[4]} for x in tb[0]["data"]]
                ymd = d8
                break
        except Exception:
            pass
        day -= datetime.timedelta(days=1)
        time.sleep(0.6)
    print("上市成交資料日：%s" % ymd)
    base = "https://www.twse.com.tw/rwd/zh/"
    extra = {}
    for path, vi, mult, ai in (("block/BFIAUU?selectType=S&", 4, 1, 5), ("afterTrading/BFT41U?selectType=ALL&", 2, 1000, 4),
                               ("afterTrading/TWTC7U?", 2, 1, 4), ("afterTrading/TWT53U?", 2, 1, 4)):
        try:
            d = get("%s%sdate=%s&response=json" % (base, path, ymd))
            if d.get("stat") != "OK":
                raise RuntimeError(d.get("stat"))
            for x in d.get("data") or []:
                e = extra.setdefault(x[0].strip(), [0, 0])
                e[0] += (num(x[ai]) or 0)
                e[1] += (num(x[vi]) or 0) * mult
            time.sleep(0.6)
        except Exception as e:
            print("盤外交易資料抓不到（%s：%s），這一項沒扣，上市股的成交金額會偏高" % (path.split("?")[0], e), file=sys.stderr)
    for r in rows:
        ev, es = extra.get(r["Code"], (0, 0))
        out[r["Code"]] = (r["Name"], "上市", max(0, (num(r["TradeValue"]) or 0) - ev) / 1e8,
                          max(0, (num(r["TradeVolume"]) or 0) - es) / 1000)
    for r in get("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes"):
        out[r["SecuritiesCompanyCode"]] = (r["CompanyName"], "上櫃", (num(r["TransactionAmount"]) or 0) / 1e8,
                                           (num(r["TradingShares"]) or 0) / 1000)
    return out


def revenues():
    """{代號: {ym, rev(千元), yoy(%), cum(%), ind}}，最新一個月。"""
    out = {}
    for url in ("https://openapi.twse.com.tw/v1/opendata/t187ap05_L",
                "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O"):
        try:
            rows = get(url)
        except Exception as e:
            print("營收抓不到 %s：%s" % (url, e), file=sys.stderr)
            continue
        for r in rows:
            ym = r["資料年月"]
            out[r["公司代號"]] = {
                "ym": "%d-%s" % (int(ym[:-2]) + 1911, ym[-2:]),
                "rev": num(r["營業收入-當月營收"]),
                "yoy": r2(num(r["營業收入-去年同月增減(%)"]), 1),
                "cum": r2(num(r["累計營業收入-前期比較增減(%)"]), 1),
                "ind": r["產業別"],
            }
    return out


def fetch_stock(code, mkt):
    sym = code + (".TW" if mkt == "上市" else ".TWO")
    d = yahoo(sym)
    if not d or len(d["c"]) < 130:
        return None
    d["it"] = intraday(sym)
    return d


def fetch_us(dump, now):
    us = []
    for sym, name, ind in US:
        d = yahoo(sym, "3mo")
        if not d:
            print("美股抓不到 %s" % sym, file=sys.stderr)
            continue
        us.append({"code": sym, "name": name, "ind": ind, **last_bar(d), "date": d["dates"][-1],
                   "amt": r2(d["c"][-1] * d["v"][-1] / 1e8, 1), "it": intraday(sym)})
    us.sort(key=lambda x: -x["amt"])
    dump("us.json", {"updated": now, "us": us})
    print("美股：%d 檔" % len(us))



def main():
    os.makedirs(DATA, exist_ok=True)
    today = datetime.date.today()
    now = datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    cpath = os.path.join(DATA, "cache.json")
    cache = json.load(open(cpath, encoding="utf-8")) if os.path.exists(cpath) else {}
    cache.setdefault("revmax", {})
    cache.setdefault("fin", {})
    dump = lambda name, obj: json.dump(obj, open(os.path.join(DATA, name), "w", encoding="utf-8"),
                                       ensure_ascii=False, separators=(",", ":"))

    if "--us" in sys.argv:        # 只更新美股（早上的排程用）
        fetch_us(dump, now)
        return

    # ---- 指數 ----
    start = (today - datetime.timedelta(days=1500)).isoformat()
    markets = {}
    mpath = os.path.join(DATA, "markets.json")
    old = json.load(open(mpath, encoding="utf-8"))["markets"] if os.path.exists(mpath) else {}
    for mid, did, ysym in (("twii", "TAIEX", "^TWII"), ("otc", "TPEx", "^TWOII")):
        try:
            rows = [x for x in finmind("TaiwanStockPrice", did, start) if x["close"]]
            markets[mid] = {"dates": [x["date"] for x in rows], "close": [x["close"] for x in rows],
                            "high": [x["max"] or x["close"] for x in rows], "low": [x["min"] or x["close"] for x in rows]}
        except Exception as e:       # FinMind 額度用完：改用 Yahoo，再不行就沿用上次的指數資料
            print("指數 %s 向 FinMind 抓不到（%s），改用備援" % (did, e), file=sys.stderr)
            y = yahoo(ysym)
            if y and (mid not in old or y["dates"][-1] >= old[mid]["dates"][-1]):
                markets[mid] = {"dates": y["dates"], "close": [r2(x) for x in y["c"]],
                                "high": [r2(x) for x in y["h"]], "low": [r2(x) for x in y["l"]]}
            elif mid in old:
                markets[mid] = old[mid]
            else:
                sys.exit("指數資料抓不到，請稍後再試")
    tw = markets["twii"]
    mo = bars({"dates": tw["dates"], "h": tw["high"], "l": tw["low"], "c": tw["close"]}, lambda s: s[:7])
    date = tw["dates"][-1]
    dump("markets.json", {"updated": now, "date": date, "markets": markets, "twiiMonthK": r2(kd(mo)[0][-1], 1)})
    print("指數：最新 %s" % date)

    # ---- 個股 ----
    quotes = exchange_quotes()
    revs = revenues()
    cand = [(c, q) for c, q in quotes.items() if len(c) == 4 and c.isdigit() and not c.startswith("00") and q[2] >= MIN_AMT]
    cand.sort(key=lambda x: -x[1][2])
    cand = cand[:MAX_STOCKS]
    with ThreadPoolExecutor(max_workers=8) as ex:
        got = list(ex.map(lambda it: fetch_stock(it[0], it[1][1]), cand))
    stocks = []
    for (code, (name, mkt, amt, lots)), d in zip(cand, got):
        if not d:
            continue
        est = [v * (h + l + 2 * c) / 4 / 1e8 for v, h, l, c in zip(d["v"][-15:], d["h"][-15:], d["l"][-15:], d["c"][-15:])]
        k = min(1.5, max(0.8, amt / est[-1])) if est[-1] > 0 and d["dates"][-1] == date else 1   # Yahoo 的量不含盤後，用當日實際值校正
        s = {"code": code, "name": name, "mkt": mkt, "amt": r2(amt, 1), "lots": round(lots),
             "amt15": r2(sum(est) / len(est) * k, 1), "date": d["dates"][-1],
             **last_bar(d), "x": snapshot(d), "sp": [r2(x) for x in d["c"][-30:]], "it": d["it"]}
        rv = revs.get(code)
        if rv:
            s["ind"] = rv["ind"]
            s["rev"] = {"ym": rv["ym"], "yoy": rv["yoy"], "cum": rv["cum"]}
        stocks.append(s)
    print("個股：%d／%d 檔" % (len(stocks), len(cand)))
    if len(stocks) < len(cand) * 0.6:
        sys.exit("個股資料太少，這次不更新")

    # 營收創高：歷史最高營收存在快取，沒有的才向 FinMind 補（有請求上限，分次補齊）
    left = REV_HISTORY_PER_RUN
    for s in stocks:
        rv = revs.get(s["code"])
        if not rv or rv["rev"] is None:
            continue
        m = cache["revmax"].get(s["code"])
        if m is None and left > 0:
            try:
                hist = finmind("TaiwanStockMonthRevenue", s["code"], "2010-01-01")
                left -= 1
                prior = [x["revenue"] / 1000 for x in hist
                         if "%d-%02d" % (x["revenue_year"], x["revenue_month"]) < rv["ym"]]
                m = cache["revmax"][s["code"]] = {"max": max(prior) if prior else 0, "ym": rv["ym"]}
            except Exception as e:
                print("營收歷史暫時抓不到（%s），下次再補" % e, file=sys.stderr)
                left = 0
        if m is None:
            continue
        if m["ym"] < rv["ym"]:                      # 換月了：上次的當月營收併入歷史最高
            m["max"] = max(m["max"], m.get("cur", 0))
            m["ym"] = rv["ym"]
        m["cur"] = rv["rev"]
        s["rev"]["high"] = rv["rev"] > m["max"]

    # 財報：只有月 K 夠低（成長型策略的候選）才抓
    left = FIN_PER_RUN
    fstart = "%d-01-01" % (today.year - 6)
    for s in stocks:
        if s["x"]["mk"][-1] is None or s["x"]["mk"][-1] >= 35:
            continue
        f = cache["fin"].get(s["code"])
        if (f is None or f.get("at", "") < (today - datetime.timedelta(days=30)).isoformat()) and left > 0:
            try:
                rows = finmind("TaiwanStockFinancialStatements", s["code"], fstart)
                left -= 1
                by = {}
                for x in rows:
                    by.setdefault(x["date"], {})[x["type"]] = x["value"]
                qs = sorted(by)
                eps = [by[q].get("EPS") for q in qs]
                years = {}
                for q in qs:
                    y = years.setdefault(q[:4], {"eps": 0, "gp": 0, "rev": 0, "n": 0})
                    y["eps"] += by[q].get("EPS") or 0
                    y["gp"] += by[q].get("GrossProfit") or 0
                    y["rev"] += by[q].get("Revenue") or 0
                    y["n"] += 1
                full = [y for y in sorted(years) if years[y]["n"] == 4]
                f = cache["fin"][s["code"]] = {
                    "at": today.isoformat(), "eps4": [r2(x) for x in eps[-4:]],
                    "epsY": [r2(years[y]["eps"]) for y in full[-5:]],
                    "gmY": [r2(years[y]["gp"] / years[y]["rev"] * 100, 1) if years[y]["rev"] else None for y in full[-3:]],
                }
            except Exception as e:
                print("財報暫時抓不到（%s），下次再補" % e, file=sys.stderr)
                left = 0
        if f:
            s["fin"] = {k: f[k] for k in ("eps4", "epsY", "gmY")}
    dump("cache.json", cache)
    dump("stocks.json", {"updated": now, "date": date, "stocks": stocks})

    # ---- ETF ----
    etfs = []
    year_ago = (today - datetime.timedelta(days=365)).isoformat()
    for kind, codes in ETFS.items():
        for code in codes:
            name, mkt, amt, _ = quotes.get(code, (code, "上市", 0, 0))
            sym = code + (".TW" if mkt == "上市" else ".TWO")
            d = yahoo(sym, "10y")
            if not d:
                print("ETF 抓不到 %s" % code, file=sys.stderr)
                continue
            for i in range(len(d["c"]) - 1, 0, -1):      # Yahoo 沒還原的分割：單日跳空超過四成就把之前的價格換算回來
                k = d["c"][i] / d["c"][i - 1]
                if k < 0.6 or k > 1.6:
                    for key in ("o", "h", "l", "c"):
                        d[key][:i] = [x * k for x in d[key][:i]]
                    d["divs"] = [(dt, a * k if dt < d["dates"][i] else a) for dt, a in d["divs"]]
            px = d["c"][-1]
            ttm =[a for dt, a in d["divs"] if dt >= year_ago]
            byyear = {}
            for dt, a in d["divs"]:
                if dt[:4] < str(today.year):
                    byyear[dt[:4]] = byyear.get(dt[:4], 0) + a
            first_year = d["dates"][0][:4]
            yearly = [v for y, v in byyear.items() if y > first_year]      # 只算完整年度
            i0 = next((i for i, dt in enumerate(d["dates"]) if dt >= year_ago), 0)
            n = len(ttm)
            etfs.append({"code": code, "name": name, "kind": kind, "amt": r2(amt, 1), **last_bar(d),
                         "yld": r2(sum(ttm) / px * 100, 1) if ttm else None,
                         "yldAvg": r2(sum(yearly) / len(yearly) / px * 100, 1) if yearly else None,
                         "freq": "不配息" if n == 0 else "月" if n >= 10 else "季" if n >= 3 else "半年" if n == 2 else "年",
                         "ret1y": r2((px + sum(ttm)) / d["c"][i0] * 100 - 100, 1) if i0 > 0 else None,
                         "it": intraday(sym)})
    dump("etf.json", {"updated": now, "date": date, "etfs": etfs})
    print("ETF：%d 檔" % len(etfs))

    if "--all" in sys.argv:       # 平常盤後這次不更新美股，美股由早上的排程（--us）更新
        fetch_us(dump, now)

if __name__ == "__main__":
    main()
