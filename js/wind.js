/* ---------- 風度圖頁籤 ---------- */
const ws = { tab: 'gauge', mkt: 'otc', range: 1, note: false };
const WCOL = ['var(--w0)', 'var(--w1)', 'var(--w2)', 'var(--w3)'];
const CCOL = { 0: 'var(--c0)', 1: 'var(--c1)', 3: 'var(--c3)' };
const lastWind = id => { const w = windSeries(DB.markets[id]); return w[w.length - 1]; };

function gaugeSVG() {
  const cx = 180, cy = 200, R = 150;
  const pt = (a, r) => { const t = a * Math.PI / 180; return [cx - r * Math.cos(t), cy - r * Math.sin(t)]; };
  const cols = ['#46e83c', '#8cf57a', '#c9f7c0', '#ffffff', '#ffffff', '#ffc9cc', '#ff5a5f', '#f41515'];
  let s = '';
  cols.forEach((c, i) => {
    const [x1, y1] = pt(i * 22.5 + 2.5, R), [x2, y2] = pt((i + 1) * 22.5 - 2.5, R);
    s += `<path d="M${x1} ${y1}A${R} ${R} 0 0 1 ${x2} ${y2}" stroke="${c}" stroke-width="15" stroke-linecap="round" fill="none"/>`;
  });
  const wo = windSeries(DB.markets.otc), n = wo.length - 1;
  const now = needleAngle(wo[n].dev), prev = needleAngle(wo[n - 1].dev), lo = Math.min(now, prev), hi = Math.max(now, prev);
  for (let a = 4; a <= 176; a += 4) {
    const [x, y] = pt(a, 127), on = a >= lo - 2 && a <= hi + 2;
    const op = on ? .35 + .65 * (1 - Math.abs(a - now) / Math.max(4, hi - lo)) : 1;
    s += `<circle cx="${x}" cy="${y}" r="4" fill="${on ? '#f6a623' : '#6f6f74'}" opacity="${op.toFixed(2)}"/>`;
  }
  const needle = (a, len, col) => {
    const [tx, ty] = pt(a, len), [ax, ay] = pt(a - 90, 9), [bx, by] = pt(a + 90, 9);
    return `<polygon points="${tx},${ty} ${cx + (ax - cx)},${ay} ${cx + (bx - cx)},${by}" fill="${col}"/>`;
  };
  s += needle(needleAngle(lastWind('twii').dev), 62, '#22a7e6') + needle(now, 82, '#f6a623');
  s += `<circle cx="${cx}" cy="${cy}" r="9" fill="#1d1d1f" stroke="#fff" stroke-width="4"/>`;
  const up = now >= prev;   // 指針比前一天往右＝風轉強
  s += `<rect x="${cx - 62}" y="86" width="124" height="28" rx="14" fill="#f6a623"/>
    <text x="${cx}" y="105.5" text-anchor="middle" font-size="15" font-weight="700" fill="#201400">日 ${up ? '▶ 風轉強' : '◀ 風轉弱'}</text>`;
  s += `<text x="${cx}" y="26" text-anchor="middle" font-size="16" fill="#9a9aa0">循環交界</text>
    <text x="14" y="232" font-size="16" fill="#9a9aa0">無風循環</text><text x="346" y="232" text-anchor="end" font-size="16" fill="#9a9aa0">強風循環</text>`;
  return `<svg class="gauge" viewBox="0 0 360 240" role="img" aria-label="風度儀表板">${s}</svg>`;
}

function chartSVG(m, days) {
  const w = windSeries(m), N = m.close.length, i0 = Math.max(20, N - days), n = N - i0;
  const W = 360, H = 300, L = 2, Rr = 62, T = 8, B = 30, pw = W - L - Rr, ph = H - T - B;
  const idx = [...Array(n)].map((_, k) => i0 + k);
  let lo = Infinity, hi = -Infinity;
  idx.forEach(i => { lo = Math.min(lo, m.close[i], w[i].ma * (1 - BAND)); hi = Math.max(hi, m.close[i], w[i].ma * (1 + BAND)); });
  const raw = (hi - lo) / 6, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(v => v >= raw);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const sx = W => W, bw = pw / n, X = k => L + bw * (k + .5), Y = v => T + ph * (1 - (v - lo) / (hi - lo));
  let s = '';
  idx.forEach((i, k) => { s += `<rect x="${(L + bw * k).toFixed(1)}" y="${T}" width="${(bw + .4).toFixed(1)}" height="${ph}" fill="${CCOL[w[i].cyc]}"/>`; });
  for (let v = lo; v <= hi + 1e-9; v += step) {
    s += `<line x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}" stroke="#fff" stroke-opacity=".12" stroke-dasharray="5 5"/>
      <text x="${L + pw + 6}" y="${Y(v) + 5}" font-size="14" fill="#f2f2f2">${v.toLocaleString()}</text>`;
  }
  const path = f => idx.map((i, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(f(i)).toFixed(1)}`).join('');
  s += `<path d="${path(i => w[i].ma * (1 + BAND))}" stroke="#aaa" stroke-dasharray="5 4" fill="none"/>
    <path d="${path(i => w[i].ma * (1 - BAND))}" stroke="#aaa" stroke-dasharray="5 4" fill="none"/>
    <path d="${path(i => w[i].ma)}" stroke="#f6a623" stroke-width="1.5" fill="none"/>
    <path d="${path(i => m.close[i])}" stroke="#fff" stroke-width="${n > 130 ? 1.2 : 2}" fill="none" stroke-linejoin="round"/>`;
  const r = n <= 25 ? 5.5 : n <= 70 ? 3.2 : n <= 130 ? 2.2 : 1.4;
  idx.forEach((i, k) => { s += `<circle cx="${X(k).toFixed(1)}" cy="${Y(m.close[i]).toFixed(1)}" r="${r}" fill="${WCOL[w[i].level]}"/>`; });
  const ticks = 5;
  for (let t = 0; t < ticks; t++) {
    const k = Math.round((n - 1) * t / (ticks - 1)), d = m.dates[idx[k]];
    s += `<text x="${X(k)}" y="${H - 8}" font-size="13" fill="#f2f2f2" text-anchor="${t === 0 ? 'start' : t === ticks - 1 ? 'end' : 'middle'}">${n > 200 ? d.slice(2, 7).replace('-', '/') : d.slice(5).replace('-', '/')}</text>`;
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="歷史線圖">${s}</svg>`;
}

function renderWind(el) {
  const o = lastWind('otc'), t = lastWind('twii');
  const dirCell = (name, r) => `<div><small><b>${name}</b>風度循環</small><strong class="cyc${r.cyc}">${CYC[r.cyc]}</strong></div>`;
  let body;
  if (ws.tab === 'gauge') {
    body = `<p class="hint"><span class="o">▲櫃買</span>指針為主，<span class="b">▲加權</span>為輔<br>指針往右移動：風轉強／行情變好<br>指針往左移動：風轉弱／行情變差</p>
      ${gaugeSVG()}
      <div class="legend"><span><span class="o" style="color:var(--accent)">▲</span> 櫃買指數</span><span><span style="color:var(--blue)">▲</span> 加權指數</span></div>`;
  } else {
    const m = DB.markets[ws.mkt], days = { 1: 21, 3: 63, 6: 126, 12: 250 }[ws.range], r = lastWind(ws.mkt), n = m.close.length - 1;
    body = `<div class="seg">${[['otc', '櫃買'], ['twii', '加權']].map(([id, nm]) => `<button data-mkt="${id}" class="${ws.mkt === id ? 'on' : ''}">${nm}</button>`).join('')}</div>
      <div class="seg">${[[1, '近 1 月'], [3, '近 3 月'], [6, '近 6 月'], [12, '近 1 年']].map(([v, nm]) => `<button data-range="${v}" class="${ws.range === v ? 'on' : ''}">${nm}</button>`).join('')}</div>
      <div class="legend">${[3, 1, 2, 0].map(l => `<span style="color:${WCOL[l]}"><i style="background:${WCOL[l]}"></i>${WIND[l]}</span>`).join('')}</div>
      <div class="legend"><span>循環：</span>${[3, 1, 0].map(c => `<span><i class="sq" style="background:${CCOL[c]}"></i>${CYC[c].replace('循環', '').replace('交界', '交界')}</span>`).join('')}</div>
      ${chartSVG(m, days)}
      <p class="note num">${m.dates[n].slice(5).replace('-', '/')} 收盤 <b>${m.close[n].toLocaleString()}</b>　20MA <b>${r.ma.toFixed(2)}</b>（${r.dev >= 0 ? '+' : ''}${(r.dev * 100).toFixed(1)}%）　<b style="color:${WCOL[r.level]}">${WIND[r.level]}</b><br>橘線＝20MA，虛線＝20MA 上下 2%。</p>`;
  }
  el.innerHTML = `
    <section class="card"><h2>行情大方向</h2><div class="dir">${dirCell('櫃買指數', o)}${dirCell('加權指數', t)}</div></section>
    <section class="card">
      <div class="tabs2"><button data-tab="gauge" class="${ws.tab === 'gauge' ? 'on' : ''}">風度儀表板</button><button data-tab="hist" class="${ws.tab === 'hist' ? 'on' : ''}">歷史線圖</button></div>
      ${body}
    </section>
    <section class="card">
      <div class="today"><div><h2 style="margin:0">當日風度</h2><b style="color:${WCOL[o.level]}">${WIND[o.level]}</b></div><button class="linkbtn" data-note>說明 ${ws.note ? '∨' : '›'}</button></div>
      ${ws.note ? `<p class="note">
        <b>風度</b>看櫃買指數的金流方向：站上 20MA 且日 MACD 柱變長＝<b style="color:var(--w3)">強風</b>，站上但柱縮短＝<b style="color:var(--w2)">亂流</b>；20MA 之下但柱變長＝<b style="color:var(--w1)">陣風</b>，之下且柱縮短＝<b style="color:var(--w0)">無風</b>。<br>
        <b>行情好</b>：強風－亂流會循環。<b>行情爛</b>：無風－陣風會循環。<b>循環交界</b>：沒方向、四種風度亂吹，最危險。<br>
        <b>櫃買</b>＝散戶體感，<b>加權</b>＝法人大錢體感，最終同方向、只是時間差；不要糾結，看櫃買指針就好。<br>
        儀表板中間的「日 風轉強／風轉弱」是指針和前一個交易日相比往右還是往左。<br>
        循環的分界（20MA 上下 2%）與指針位置是依原 App 畫面推估的，講義沒有公開算法，和原 App 可能有出入。</p>` : ''}
    </section>`;
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) ws.tab = b.dataset.tab;
    else if (b.dataset.mkt) ws.mkt = b.dataset.mkt;
    else if (b.dataset.range) ws.range = +b.dataset.range;
    else if ('note' in b.dataset) ws.note = !ws.note;
    else return;
    renderWind(el);
  };
}
