/* ---------- 選股頁籤 ---------- */
const ps = { persona: 'office', sub: {}, sort: null, open: null, info: false };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fp = v => v >= 1000 ? v.toFixed(0) : v >= 100 ? v.toFixed(1) : v.toFixed(2);
const chg = s => s.c / s.p - 1;
const cls = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
const pc = (v, d = 1) => v == null ? '-%' : `${v.toFixed(d)}%`;

function candle(s) {
  const H = 46, r = s.h - s.l || 1, y = v => 2 + (H - 4) * (s.h - v) / r, col = s.c >= s.o ? 'var(--up)' : 'var(--down)';
  const top = y(Math.max(s.o, s.c)), bh = Math.max(2, Math.abs(y(s.o) - y(s.c)));
  return `<svg width="14" height="${H}"><line x1="7" x2="7" y1="${y(s.h)}" y2="${y(s.l)}" stroke="${col}" stroke-width="2"/><rect x="1" y="${top}" width="12" height="${bh}" fill="${col}"/></svg>`;
}
/* 當日走勢：5 分鐘收盤價；虛線是昨收，線在昨收之上紅色、之下綠色 */
let sparkId = 0;
function spark(a, base) {
  if (!a || a.length < 2) return '<span class="dim">—</span>';
  const W = 110, H = 40, lo = Math.min(base, ...a), hi = Math.max(base, ...a), r = hi - lo || 1, y = v => 3 + (H - 6) * (hi - v) / r;
  const d = a.map((v, i) => `${i ? 'L' : 'M'}${(i * W / (a.length - 1)).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const id = 'sg' + sparkId++, cut = (y(base) / H * 100).toFixed(1);
  return `<svg width="${W}" height="${H}"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">
    <stop offset="${cut}%" stop-color="#f0484d"/><stop offset="${cut}%" stop-color="#3fb27f"/></linearGradient></defs>
    <line x1="0" x2="${W}" y1="${y(base)}" y2="${y(base)}" stroke="#888" stroke-dasharray="3 3"/><path d="${d}" fill="none" stroke="url(#${id})" stroke-width="1.6"/></svg>`;
}
const cName = s => `<div class="nm">${esc(s.name)}</div><div class="cd">${esc(s.code)}${s._unk ? ' <span class="dim">？</span>' : ''}</div>`;
/* 漲跌停：用昨收算出漲停價（昨收 ×1.1 往下取到升降單位）和跌停價（昨收 ×0.9 往上取），收在那個價位就亮燈。美股沒有漲跌停 */
const tick = (v, etf) => etf ? (v < 50 ? .01 : .05) : v < 10 ? .01 : v < 50 ? .05 : v < 100 ? .1 : v < 500 ? .5 : v < 1000 ? 1 : 5;
function atLimit(s) {
  if (!/^\d/.test(s.code)) return false;
  const etf = s.code.startsWith('00'), up = s.p * 1.1, dn = s.p * .9, tu = tick(up, etf), td = tick(dn, etf);
  return Math.abs(s.c - Math.floor(up / tu + 1e-6) * tu) < tu / 2 || Math.abs(s.c - Math.ceil(dn / td - 1e-6) * td) < td / 2;   // 剛好收在漲停價或跌停價
}
const cPrice = s => { const g = chg(s), lim = atLimit(s) ? 'lim ' : '';
  return `<div class="px">${candle(s)}<div class="${lim}${cls(g)} num"><b>${fp(s.c)}</b><small>${g > 0 ? '+' : ''}${(g * 100).toFixed(2)}%</small></div></div>`; };
const cRev = s => !s.rev ? '<span class="dim">—</span>' :
  `<div class="rv num"><span class="${s.rev.yoy >= 30 ? 'up' : s.rev.yoy < 0 ? 'down' : ''}">${s.rev.high ? '<span class="badge">創高</span>' : ''}${pc(s.rev.yoy)}</span><span class="${s.rev.cum >= 30 ? 'up' : s.rev.cum < 0 ? 'down' : ''}">${pc(s.rev.cum)}</span></div>`;

const COL = {
  name: { h: '股票名稱', k: s => s.code, c: cName },
  price: { h: '股價', k: chg, c: cPrice },
  amt: { h: '成交金額<br>(億)', k: s => s.amt, c: s => `<span class="amt num">${s.amt >= 1000 ? s.amt.toLocaleString() : s.amt}</span>` },
  rev: { h: '單月營收年增<br>當年累計年增', k: s => s.rev?.yoy ?? -1e9, c: cRev },
  sp: { h: '當日走勢', c: s => spark(s.it, s.p) },
  ind: { h: '產業別', k: s => s.ind || '', c: s => `<div class="ind">${esc(s.ind || '—')}</div>` },
  val: { h: '評價', c: () => { const k = DB.twiiMonthK, t = k > 80 ? ['昂貴', 'dear'] : k < 40 ? ['便宜', 'cheap'] : ['合理', '']; return `<span class="tag ${t[1]}">${t[0]}</span>`; } },
  yld: { h: '殖利率<br>歷年均', k: s => s.yld ?? -1, c: s => `<div class="rv num" style="align-items:center"><span>${s.yld ?? '-'}</span><span>${s.yldAvg ?? '-'}</span></div>` },
  freq: { h: '配息週期', k: s => s.freq, c: s => s.freq },
  ret: { h: '近一年<br>報酬率 (%)', k: s => s.ret1y ?? -1e9, c: s => s.ret1y == null ? '—' : `<span class="num ${cls(s.ret1y)}" style="font-size:18px">${s.ret1y}</span>` },
  usamt: { h: '昨日成交金額<br>(億 USD)', k: s => s.amt, c: s => `<span class="amt num">${s.amt}</span>` },
};

function currentView() {
  const p = PERSONAS.find(x => x.id === ps.persona), sub = ps.sub[p.id] ?? p.subs[0];
  if (p.us) return { p, sub, rows: DB.us, cols: ['name', 'price', 'usamt', 'sp', 'ind'], def: 'usamt', rank: true };
  if (p.etf) return { p, sub, rows: DB.etfs.filter(e => e.kind === sub), cols: ['name', 'price', 'val', 'yld', 'amt', 'freq', 'ret'], def: 'amt', sop: ETF_SOP };
  if (p.rank) {
    const rows = sub === '成交金額' ? DB.stocks.slice(0, 30)
      : sub === '營收年增' ? DB.stocks.filter(s => s.rev?.yoy != null).sort((a, b) => b.rev.yoy - a.rev.yoy).slice(0, 30)
      : DB.stocks.filter(s => s.rev?.high).slice(0, 30);
    return { p, sub, rows, cols: sub === '成交金額' ? ['name', 'price', 'amt', 'rev', 'sp', 'ind'] : ['name', 'price', 'rev', 'amt', 'sp', 'ind'], def: sub === '營收年增' ? 'rev' : 'amt', rank: true, stock: true };
  }
  return { p, sub, rows: DB.stocks.filter(s => passes(s, sub)), cols: ['name', 'price', 'amt', 'rev', 'sp', 'ind'], def: 'amt', strat: sub, sop: STRATS[sub].sop, stock: true };
}

function sopHTML(sop) {
  return Object.entries(sop).map(([k, v]) => `<h3>${k}</h3>${Array.isArray(v) ? `<ol>${v.map(x => `<li>${x}</li>`).join('')}</ol>` : `<p>${v}</p>`}`).join('');
}
function detailHTML(s, v) {
  const li = c => `<li><span class="${c.ok == null ? 'na' : c.ok ? 'ok' : 'no'}">${c.ok == null ? '？' : c.ok ? '✓' : '✗'}</span><span>${c.t} <em>${c.v}</em></span></li>`;
  if (v.strat) return `<ul class="conds">${STRATS[v.strat].conds(s).map(li).join('')}</ul>`;
  const hit = Object.keys(STRATS).filter(id => passes(s, id)).map(id => STRATS[id].name);
  return `<ul class="conds"><li><span>${hit.length ? '目前符合的策略：' + hit.join('、') : '目前沒有符合任何策略的條件'}</span></li>
    ${s.rev ? `<li><em>營收資料月份：${s.rev.ym}${s.rev.high == null ? '（是否創高待補）' : ''}</em></li>` : ''}</ul>`;
}

function renderPick(el) {
  const o = lastWind('otc'), v = currentView(), { p } = v;
  const sort = ps.sort || { key: v.def, dir: -1 };
  const kf = COL[sort.key].k;
  const rows = [...v.rows].sort((a, b) => { const x = kf(a), y = kf(b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
  const head = (v.rank ? '<th class="rk">排<br>行</th>' : '') + v.cols.map(id => {
    const c = COL[id], on = sort.key === id;
    return `<th data-sort="${c.k ? id : ''}" class="${on ? 'on' : ''}">${c.h}${c.k ? `<span class="ar">${on ? (sort.dir < 0 ? '▼' : '▲') : '▲▼'}</span>` : ''}</th>`;
  }).join('');
  const span = v.cols.length + (v.rank ? 1 : 0);
  const body = rows.map((s, i) => `<tr class="row" data-code="${esc(s.code)}">${v.rank ? `<td class="rk">${i + 1}</td>` : ''}${v.cols.map(id => `<td>${COL[id].c(s)}</td>`).join('')}</tr>` +
    (v.stock && ps.open === s.code ? `<tr class="detail"><td colspan="${span}">${detailHTML(s, v)}</td></tr>` : '')).join('');
  rows.forEach(s => { s._unk = !!v.strat && STRATS[v.strat].conds(s).some(c => c.ok == null && !/未檢查/.test(c.v)); });
  const unk = rows.filter(s => s._unk).length;
  const subName = id => STRATS[id] ? STRATS[id].name : p.etf ? id + 'ETF' : id;
  el.innerHTML = `
    <div class="banner"><b style="color:${WCOL[o.level]}">行情：${WIND[o.level]}</b></div>
    <p class="advice">櫃買目前是<span class="cyc${o.cyc}">${CYC[o.cyc]}</span>${p.adv ? `｜${p.name}：${p.adv[o.cyc]}` : ''}</p>
    <div class="ptabs">${PERSONAS.map(x => `<button data-persona="${x.id}" class="${x.id === p.id ? 'on' : ''}">${x.name}</button>`).join('')}</div>
    ${p.subs.length ? `<div class="stabs">${v.sop ? `<button class="info ${ps.info ? 'on' : ''}" data-info aria-label="策略說明">i</button>` : ''}${p.subs.map(id => `<button data-sub="${id}" class="${id === v.sub ? 'on' : ''}">${subName(id)}</button>`).join('')}</div>` : ''}
    ${ps.info && v.sop ? `<div class="sop">${sopHTML(v.sop)}</div>` : ''}
    ${v.stock ? `<div class="count">${v.strat ? `符合條件 ${rows.length} 檔（從成交金額 ≥ 1 億的前 ${DB.stocks.length} 檔篩選）${unk ? `，其中 ${unk} 檔有條件缺資料、尚未確認（標「？」）` : ''}` : `${rows.length} 檔`}，點一列看${v.strat ? '各條件' : '符合哪些策略'}</div>` : ''}
    ${rows.length ? `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
      : `<p class="empty">目前沒有符合「${subName(v.sub)}」條件的股票。<br>這個策略只在特定行情才會篩出標的，沒有就是還不到出手的時候。</p>`}`;
  el.onclick = e => {
    const b = e.target.closest('button,th,tr.row'); if (!b) return;
    if (b.dataset.persona) { ps.persona = b.dataset.persona; ps.sort = null; ps.open = null; }
    else if (b.dataset.sub) { ps.sub[p.id] = b.dataset.sub; ps.sort = null; ps.open = null; }
    else if ('info' in b.dataset) ps.info = !ps.info;
    else if (b.dataset.sort) ps.sort = { key: b.dataset.sort, dir: sort.key === b.dataset.sort ? -sort.dir : -1 };
    else if (b.dataset.code && v.stock) ps.open = ps.open === b.dataset.code ? null : b.dataset.code;
    else return;
    const x = el.querySelector('.ptabs').scrollLeft;
    renderPick(el);
    el.querySelector('.ptabs').scrollLeft = x;
  };
}
