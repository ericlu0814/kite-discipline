/* ---------- 啟動：讀 data/ 裡由 scripts/fetch.py 產生的檔案 ---------- */
let DB = null, page = 'pick', pillAt = 0;
const main = document.getElementById('main');

function renderPill() {
  const [id, name] = [['twii', '大盤'], ['otc', '上櫃']][pillAt % 2], c = DB.markets[id].close, d = c[c.length - 1] - c[c.length - 2];
  const el = document.getElementById('pill');
  el.className = 'pill ' + (d >= 0 ? 'up' : 'down');
  el.textContent = `${name} ${d >= 0 ? '▲' : '▼'}${Math.abs(d).toFixed(2)}`;
}
function render() {
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('on', b.dataset.page === page));
  document.getElementById('title').textContent = page === 'pick' ? '風箏選股' : '台股市場行情';
  main.onclick = null;
  (page === 'pick' ? renderPick : renderWind)(main);
}
async function start() {
  const get = u => fetch(u, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
  try {
    const [m, s, e, u] = await Promise.all(['markets', 'stocks', 'etf', 'us'].map(n => get(`data/${n}.json`)));
    DB = { markets: m.markets, date: m.date, twiiMonthK: m.twiiMonthK, stocks: s.stocks, etfs: e.etfs, us: u.us };
  } catch (err) {
    main.innerHTML = `<p class="empty">讀不到資料（${err.message}）。<br>請先執行 <code>python3 scripts/fetch.py</code>，並用本機伺服器開啟這個頁面。</p>`;
    return;
  }
  document.getElementById('asof').textContent = `資料日 ${DB.date.slice(5).replace('-', '/')}`;
  renderPill();
  setInterval(() => { pillAt++; renderPill(); }, 4000);
  document.getElementById('pill').onclick = () => { pillAt++; renderPill(); };
  document.querySelector('.nav').onclick = e => { const b = e.target.closest('button'); if (b) { page = b.dataset.page; scrollTo(0, 0); render(); } };
  render();
}
start();
