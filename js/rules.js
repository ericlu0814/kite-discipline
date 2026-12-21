/* ---------- 規則（依課程講義）。標「推估」的是講義沒給數字、從 App 畫面反推的 ---------- */
const WIND = ['無風', '陣風', '亂流', '強風'];
const CYC = { 0: '無風循環', 1: '循環交界', 3: '強風循環' };
const BAND = 0.02;   // 推估：收盤高於 20MA 2% 以上＝強風循環，低於 2% 以上＝無風循環，中間＝循環交界

/* ---------- 指標（指數用；個股的指標在 scripts/fetch.py 算好） ---------- */
function sma(a, n) { const o = []; let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; o.push(i >= n - 1 ? s / n : null); } return o; }
function ema(a, n) { const k = 2 / (n + 1), o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[0]; o.push(e); } return o; }
function osc(a) { const f = ema(a, 12), s = ema(a, 26), dif = f.map((v, i) => v - s[i]), dea = ema(dif, 9); return dif.map((v, i) => v - dea[i]); }
const di = (h, l, c) => (h + l + 2 * c) / 4;

/* 風度（講義）：站上 20MA 且日 MACD 柱比前一天長＝強風，站上但縮短＝亂流；
   20MA 之下但柱變長＝陣風，之下且縮短＝無風 */
function windSeries(m) {
  if (m._w) return m._w;
  const c = m.close, m20 = sma(c, 20), o = osc(c.map((x, i) => di(m.high[i], m.low[i], x)));
  const rows = c.map((x, i) => {
    if (m20[i] == null || !i) return null;
    const above = x >= m20[i], up = o[i] > o[i - 1], dev = x / m20[i] - 1;
    return { level: above ? (up ? 3 : 2) : (up ? 1 : 0), cyc: dev > BAND ? 3 : dev < -BAND ? 0 : 1, dev, ma: m20[i] };
  });
  /* 週 MACD 柱方向（講義：儀表板指針往右或往左看的是這個） */
  const wk = []; let key = null;
  m.dates.forEach((d, i) => {
    const t = new Date(d + 'T00:00:00Z'), k = t - ((t.getUTCDay() + 6) % 7) * 864e5;
    if (k !== key) { wk.push({ h: m.high[i], l: m.low[i], c: c[i] }); key = k; }
    else { const b = wk[wk.length - 1]; b.h = Math.max(b.h, m.high[i]); b.l = Math.min(b.l, m.low[i]); b.c = c[i]; }
  });
  const ow = osc(wk.map(b => di(b.h, b.l, b.c)));
  rows.weekUp = ow[ow.length - 1] > ow[ow.length - 2];
  return m._w = rows;
}
/* 推估：指針角度 0（最左）～180（最右）。循環交界佔中間兩格（67.5～112.5 度），離 20MA 8% 就到底 */
function needleAngle(dev) {
  const a = Math.abs(dev) <= BAND ? dev / BAND * 22.5 : Math.sign(dev) * (22.5 + Math.min(1, (Math.abs(dev) - BAND) / 0.06) * 67.5);
  return 90 + a;
}

/* ---------- 人格與策略 ---------- */
const C = (t, ok, v) => ({ t, ok, v });          // ok：true／false／null（沒資料，不算未過）
const f1 = v => v == null ? '—' : (+v).toFixed(1);
const f2 = v => v == null ? '—' : (+v).toFixed(2);
const monthUp = (s, from, to, k) => {            // 第 from～to 個月前，有沒有哪個月的月收盤比前一個月高 k 倍以上
  const m = s.x.mc, q = m.length - 1; let best = null;
  for (let n = from; n <= to; n++) if (q - n - 1 >= 0) best = Math.max(best ?? -9, m[q - n] / m[q - n - 1] - 1);
  return best == null ? C('', null, '資料不足') : C('', best >= k, `最大單月 ${best >= 0 ? '+' : ''}${(best * 100).toFixed(0)}%`);
};
const named = (t, c) => (c.t = t, c);
const allPos = (a, n) => !a || a.length < n ? null : a.slice(-n).every(v => v > 0);

const STRATS = {
  day: { name: '強勢日風箏', conds: s => { const x = s.x, q = x.q || {}, has = (...v) => v.every(n => n != null); return [
    C('當日上漲', s.c > s.p, `${((s.c / s.p - 1) * 100).toFixed(1)}%`),
    C('5MA > 20MA', has(q.ma5, q.ma20) ? q.ma5 > q.ma20 : null, `${f2(q.ma5)}／${f2(q.ma20)}`),
    C('5MA > 60MA', has(q.ma5, q.ma60) ? q.ma5 > q.ma60 : null, `${f2(q.ma5)}／${f2(q.ma60)}`),
    C('收盤站上 5MA', has(q.c, q.ma5) ? q.c > q.ma5 : null, f2(q.ma5)),
    C('日 MACD 快線（DIF）> 0', has(q.dif) ? q.dif > 0 : null, f2(q.dif)),
    C('股價站上 120MA 與 240MA', has(q.c, q.ma120, q.ma240) ? q.c > q.ma120 && q.c > q.ma240 : null, `${f2(q.ma120)}／${f2(q.ma240)}`),
    C('本週 OSC > 0', x.ow[2] > 0, f2(x.ow[2]))]; },
    sop: { 重點: '參與持續有金流湧入的強勢股。先確認看到的當下離「起點」是近是遠。講義的條件（近 6 個月單月漲 20%、成交量 1,000 張、OSC 上升）套到 2026/12/21 原 App 名單只對中 9／20 檔，所以改用從名單反推的這 7 條：原名單 20 檔全中，但會比原 App 多出一些股票，表示還有沒猜到的條件。',
      買點: ['10 點以後找點買進', '看到就買進', '選一個你買得下去的地方買進'],
      '賣點（帳面未滿 +10%，擇一）': ['跌破買進當天的紅 K', '跌 5% 就走', '三天沒漲超過 5% 就走'],
      '賣點（成本拉開 >10%，擇一）': ['快跌回 +10% 時，一律賺錢先賣', '當週五尾盤價格比上週低', '收盤價跌破五日線'], 不建議: ['用均線當停損（例：5 日均線）'] } },
  /* 「前一週漲幅」講義沒有定義怎麼算。兩種讀法任一成立就算過：
     上一個日曆週（上週五收盤 ÷ 上上週五收盤），或到前一個交易日為止的 5 個交易日 */
  pull: { name: '拉回日風箏', conds: s => { const w = s.x.wc, n = s.sp.length, pct = v => v == null ? '—' : `${(v * 100).toFixed(1)}%`;
    const gw = w.length >= 3 ? w[1] / w[0] - 1 : null, g5 = n >= 7 ? s.sp[n - 2] / s.sp[n - 7] - 1 : null; return [
    C('日成交金額 > 1 億', s.amt > 1, `${f1(s.amt)} 億`),
    C('前一週漲幅 ≥ 15%', gw == null && g5 == null ? null : gw >= .15 || g5 >= .15, `上週 ${pct(gw)}、前 5 個交易日 ${pct(g5)}`),
    C('當日是下跌的', s.c < s.p, `${((s.c / s.p - 1) * 100).toFixed(1)}%`)]; },
    sop: { 重點: '參與強勢股的拉回／休息。用 2026/12/21 原 App 名單核對過：成交金額 1 億以上的 25 檔全數相同、沒有多出的。「前一週漲幅」上一個日曆週或前 5 個交易日任一達 15% 就算符合（核對當天是週一，兩種算法相同，分不出原 App 用哪一種），點開每一列可以看到兩個數字。',
      買點: ['10 點以後有下跌就找點買進', '看到就買進', '選一個你買得下去的地方買進'],
      '賣點（帳面未滿 +10%，擇一）': ['跌破前一根大漲的紅 K', '跌 5% 就走', '三天沒漲超過 5% 就走'],
      '賣點（成本拉開 >10%，擇一）': ['快跌回 +10% 時，一律賺錢先賣', '當週五尾盤價格比上週低', '收盤價跌破五日線'], 不建議: ['用均線當停損（例：5 日均線）'] } },
  week: { name: '週趨勢風箏', conds: s => { const o = s.x.ow; return [
    C('本週 OSC > 前一週 OSC', o[2] > o[1], `${f2(o[2])}／${f2(o[1])}`),
    C('本週 OSC > 0', o[2] > 0, f2(o[2])),
    C('前一週 OSC < 0', o[1] < 0, f2(o[1])),
    C('成交金額 > 1 億', s.amt > 1, `${f1(s.amt)} 億`)]; },
    sop: { 重點: '參與週 MACD 柱形成上漲趨勢的起點。起點過了就會從名單消失。週 OSC 用還原權息價計算（與原 App 名單核對過）。',
      買點: ['尾盤 1 點以後買進', '買當天尾盤是下跌的', '買靠近五日線（5MA）'], 不建議: ['看到大漲追', '一開盤衝進去'],
      '賣出（帳面未滿 +10%，擇一）': ['當週五收盤的週 MACD 柱往下走（縮短）', '週五收盤價低於上週五收盤價', '跌破 5 週線'],
      '停利（成本拉開 >10%，擇一）': ['快跌回 +10% 時，一律賺錢先賣', '當週的價格未再創高', '當週五尾盤價格比上週低', '跌破你自己設定的均線'] } },
  sweek: { name: '起漲週風箏', conds: s => { const x = s.x, o = x.ow, q = x.q || {}, has = (...v) => v.every(n => n != null); return [
    C('本週 OSC > 前一週 OSC', o[2] > o[1], `${f2(o[2])}／${f2(o[1])}`),
    C('日 MACD 快線（DIF）> 0', has(q.dif) ? q.dif > 0 : null, f2(q.dif)),
    C('5MA > 20MA', has(q.ma5, q.ma20) ? q.ma5 > q.ma20 : null, `${f2(q.ma5)}／${f2(q.ma20)}`),
    C('60MA 上揚', has(q.ma60, q.ma60p) ? q.ma60 > q.ma60p : null, `${f2(q.ma60)}／前一日 ${f2(q.ma60p)}`),
    C('股價站上 120MA 與 240MA', has(q.c, q.ma120, q.ma240) ? q.c > q.ma120 && q.c > q.ma240 : null, `${f2(q.ma120)}／${f2(q.ma240)}`),
    C('5 週線、20 週線都上揚', has(q.w5, q.w5p, q.w20, q.w20p) ? q.w5 > q.w5p && q.w20 > q.w20p : null, `${f2(q.w5)}／${f2(q.w20)}`),
    C('最新月營收年增 > 0', s.rev && s.rev.yoy != null ? s.rev.yoy > 0 : null, s.rev && s.rev.yoy != null ? `${f1(s.rev.yoy)}%` : '')]; },
    sop: { 重點: '週 MACD 柱開始往上、日線與週線都偏多的起漲股。原 App 沒公開這個頁籤的條件，以上 7 條是用 2026/12/18 原 App 的名單反推的（指標用還原權息價計算）：原名單 20 檔全數符合，但這裡會比原 App 多出一些股票，表示原 App 還有沒猜到的條件。操作方式沿用講義「強勢週風箏」。',
      買點: ['10 點以後找點買進', '尾盤 1 點以後買進', '1:25 掛最後一盤'], 不建議: ['看到大漲追', '一開盤衝進去', '用均線當停損'],
      '賣出（帳面未滿 +10%，擇一）': ['跌破買進當天的紅 K', '跌 5% 就走', '三天不漲就走'],
      '停利（成本拉開 >10%，擇一）': ['快跌回 +10% 時，一律賺錢先賣', '當週的價格未再創高', '當週五尾盤價格比上週低', '跌破五日線'] } },
  wpull: { name: '週拉回風箏', conds: s => { const x = s.x; return [
    named('過去 4 個月內曾單月漲 > 30%', monthUp(s, 0, 4, .3)),
    C('月 OSC > 前一根 OSC', x.om[1] > x.om[0], `${f2(x.om[1])}／${f2(x.om[0])}`),
    C('收盤價 > 240MA', x.ma240 == null ? null : s.c > x.ma240, f2(x.ma240)),
    C('成交金額 > 1 億', s.amt > 1, `${f1(s.amt)} 億`),
    C('本週 OSC < 前一週 OSC（拉回中）', x.ow[2] < x.ow[1], `${f2(x.ow[2])}／${f2(x.ow[1])}`),
    C('收盤價 < 5MA', s.c < x.ma5, f2(x.ma5))]; },
    sop: { 重點: '（前 4 條是講義條件；後 2 條是用 2026/12/21 原 App 名單反推的，原名單 3 檔全中，但還會多出幾檔。）參與好公司在上漲大趨勢中的下跌拉回。先設定一個持續買入的區間，再決定分幾筆買（3 筆、5 筆…風度越差分越多筆）。',
      買點: ['尾盤買進：12 點以後、1 點以後', '盤中看到大跌買進：例如 −5% 以上'],
      '賣點（帳面未滿 +10%，擇一）': ['跌破你設定的均線', '當月的 MACD 柱往下'],
      '賣點（成本拉開 >10%，擇一）': ['快跌回 +10% 時，一律賺錢先賣', '當週五尾盤價格比上週低', '當週或當月的 MACD 柱往下'] } },
  cheap: { name: '廉價收購', conds: s => { const x = s.x; return [
    named('過去 6 個月內曾單月漲 > 30%', monthUp(s, 0, 6, .3)),
    C('本週 OSC < 前一週 OSC', x.ow[2] < x.ow[1], `${f2(x.ow[2])}／${f2(x.ow[1])}`),
    C('60MA 往上（> 前一日 60MA）', x.ma60 > x.ma60p, `${f2(x.ma60)}／${f2(x.ma60p)}`),
    C('收盤價 > 120MA 且 < 20MA', x.ma120 == null ? null : s.c > x.ma120 && s.c < x.ma20, `120MA ${f2(x.ma120)}、20MA ${f2(x.ma20)}`),
    C('成交金額 > 1 億', s.amt > 1, `${f1(s.amt)} 億`),
    C('月 OSC > 前一根 OSC', x.om[1] > x.om[0], `${f2(x.om[1])}／${f2(x.om[0])}`)]; },
    sop: { 重點: '（前 5 條是講義條件；最後 1 條是用 2026/12/21 原 App 名單反推的，加上後與原名單 5 檔完全相同。）同樣是買好公司的拉回，週期比週拉回再長一些，等更便宜。先設定買入區間與分批筆數。',
      買點: ['尾盤買進：12 點以後、1 點以後', '盤中看到大跌買進：例如 −5% 以上'],
      '賣點（帳面未滿 +10%，擇一）': ['跌破你設定的均線', '當月的 MACD 柱往下'],
      '賣點（成本拉開 >10%，擇一）': ['快跌回 +10% 時，一律賺錢先賣', '當週五尾盤價格比上週低', '當週或當月的 MACD 柱往下'] } },
  lead: { name: '龍頭風箏', conds: s => { const x = s.x, f = s.fin, k = x.mk[x.mk.length - 1]; return [
    C('月 K 值 < 25', k < 25, f1(k)),
    C('近 5 年 EPS 皆 > 0', f ? allPos(f.epsY, 5) : null, f ? f.epsY.join('、') : '財報待補'),
    C('成交金額 > 3 億', s.amt > 3, `${f1(s.amt)} 億`),
    C('近 3 年毛利率皆 > 20%', f && f.gmY.length >= 3 ? f.gmY.every(v => v > 20) : null, f ? f.gmY.map(v => v + '%').join('、') : '財報待補'),
    C('年營收成長率 > 0', s.rev && s.rev.cum != null ? s.rev.cum > 0 : null, s.rev ? `累計年增 ${f1(s.rev.cum)}%` : '—')]; },
    sop: { 重點: '崩盤時彎腰撿好公司，屬於左側、價值投資。先設定分批筆數（5 筆、10 筆或更多）。',
      買點: ['用時間分批（例如一週買一次）', '有利空時就買一次', '股價破底時就買一次'],
      '賣點（帳面未滿 +10%）': ['價值投資不停損——所以必須挑股價一定會回來的公司'],
      '賣點（放出風箏 >10% 後，擇一）': ['乾脆都不要賣', '全面利多時再賣', '月 MACD 柱往下就賣'] } },
  grow: { name: '成長期風箏', conds: s => { const x = s.x, f = s.fin, k = x.mk, d = x.md, n = k.length - 1; return [
    C('月 K 值 < 30', k[n] < 30, f1(k[n])),
    C('前一月 K < D', k[n - 1] < d[n - 1], `${f1(k[n - 1])}／${f1(d[n - 1])}`),
    C('本月或前 1～3 個月 K > D', [0, 1, 2, 3].some(i => k[n - i] > d[n - i]), `本月 ${f1(k[n])}／${f1(d[n])}`),
    C('近 4 季 EPS 皆 > 0', f ? allPos(f.eps4, 4) : null, f ? f.eps4.join('、') : '財報待補'),
    C('近 3 年資產占股本比皆 ≥ 50', null, '沒有這項資料，未檢查'),
    C('成交金額 > 1 億', s.amt > 1, `${f1(s.amt)} 億`)]; },
    sop: { 重點: '崩盤完、低檔有金流進駐的龍頭公司。先設定分批筆數（3 筆、5 筆或更多）。',
      買點: ['跌破 10 日線就買一次', '日 MACD 往上就買一次'],
      賣點: ['同龍頭風箏：不停損；放出風箏後可選擇不賣、全面利多再賣，或月 MACD 柱往下就賣'] } },
};
const ETF_SOP = { 重點: '被動型不用選，用市值挑最大的就夠了。用配置的想法持續執行買入計畫。',
  '評價（看大盤月 K 值）': ['月 K > 80＝昂貴 → 賣', '月 K 40～80＝合理 → 買', '月 K < 40＝便宜 → 大買'],
  '怎麼買（擇一）': ['合理月月買，便宜出現週週買', '合理不買，便宜出現一直買'],
  '怎麼賣（擇一）': ['昂貴時月月分批賣', '指數每創高賣一次，陸續賣'] };

const PERSONAS = [
  { id: 'work', name: '打工型', subs: ['day', 'pull'], adv: { 3: '勝率 > 60%，該積極不要猶豫', 1: '勝率 < 30%，循環交界最危險', 0: '勝率 < 10%，該休息就休息' } },
  { id: 'office', name: '上班族型', subs: ['sweek', 'week'], adv: { 3: '勝率 > 50%', 1: '勝率 < 40%，循環交界最危險', 0: '勝率 < 20%，該休息就休息' } },
  { id: 'boss', name: '老闆型', subs: ['wpull', 'cheap'], adv: { 3: '等待時間：短', 1: '等待時間：中', 0: '等待時間：長，分批要分更多筆' } },
  { id: 'growth', name: '成長型', subs: ['lead', 'grow'], adv: { 3: '不是出手的時機 ✕', 1: '不是出手的時機 ✕', 0: '撿鑽石的時機 ✓' } },
  { id: 'passive', name: '被動型', subs: ['市值型', '高息型', '非股票型'], etf: true, adv: { 3: '不是加碼的時機 ✕', 1: '不是加碼的時機 ✕', 0: '加碼的時機 ✓' } },
  { id: 'tw', name: '台股排行榜', subs: ['成交金額', '營收年增', '營收創高'], rank: true },
  { id: 'us', name: '美股排行榜', subs: [], us: true },
];
const passes = (s, id) => STRATS[id].conds(s).every(c => c.ok !== false);
