// The Market tab (the player, 2026-12-05: "a light version of BootyBayBroker", phase 2): searching the
// auction house, an item's prices and last 30 days, the bags' worth, deals and a shopping list. Every
// answer comes from the app (window.spellmind.market → core/market/browse.mjs); text is set with
// textContent only, icons are data: URLs the app made. Uses app.js's $, sm and toast.
'use strict';

const QUALITY_COLORS = ['#9d9d9d', '#ffffff', '#1eff00', '#0070dd', '#a335ee', '#ff8000'];
const mk = { list: [], item: null, icons: new Map(), iconQueue: [], iconBusy: false, lastBags: '' };

// Copper as gold, silver and copper, each coloured as the game does.
function money(copper) {
  const span = document.createElement('span');
  span.className = 'money';
  if (copper === null || copper === undefined || !Number.isFinite(copper)) { span.textContent = '—'; return span; }
  const c = Math.round(copper);
  const g = Math.floor(c / 10000), s = Math.floor((c % 10000) / 100), k = c % 100;
  const parts = [];
  if (g) parts.push([g, 'g', 'gold']);
  if (g || s) parts.push([s, 's', 'silver']);
  parts.push([k, 'c', 'copper']);
  for (const [n, u, cls] of parts) {
    const b = document.createElement('span');
    b.className = cls;
    b.textContent = `${n.toLocaleString()}${u}`;
    span.append(b, ' ');
  }
  return span;
}

// An item's icon, asked of the app one at a time and kept.
function iconImg(id, big) {
  const img = document.createElement('img');
  img.className = 'mk-icon' + (big ? ' big' : '');
  img.alt = '';
  setIcon(img, id);
  return img;
}
function setIcon(img, id) {
  img.dataset.id = String(id);
  const have = mk.icons.get(id);
  if (have) { img.src = have; return; }
  img.removeAttribute('src');
  if (have === null) return; // none to be had
  mk.iconQueue.push([img, id]);
  pumpIcons();
}
async function pumpIcons() {
  if (mk.iconBusy) return;
  mk.iconBusy = true;
  try {
    while (mk.iconQueue.length) {
      const [img, id] = mk.iconQueue.shift();
      if (img.dataset.id !== String(id) || !img.isConnected) continue;
      if (!mk.icons.has(id)) {
        const r = await sm.market({ op: 'icon', id }).catch(() => null);
        mk.icons.set(id, r && r.ok && typeof r.url === 'string' && r.url.startsWith('data:image/jpeg;base64,') ? r.url : null);
      }
      const url = mk.icons.get(id);
      if (url && img.dataset.id === String(id)) img.src = url;
    }
  } finally { mk.iconBusy = false; }
}

// A row: icon, name (in its quality's colour) with a line under it, and a value on the right.
function row({ item, sub, right, onClick }) {
  const li = document.createElement('li');
  li.className = 'mk-row' + (onClick ? ' click' : '');
  li.append(iconImg(item.id));
  const mid = document.createElement('div');
  mid.className = 'grow';
  const name = document.createElement('div');
  name.className = 'mk-name';
  name.textContent = item.name || `Item ${item.id}`;
  name.style.color = QUALITY_COLORS[item.q ?? 1] || QUALITY_COLORS[1];
  mid.append(name);
  if (sub) {
    const s = document.createElement('div');
    s.className = 'note';
    if (typeof sub === 'string') s.textContent = sub; else s.append(...sub);
    mid.append(s);
  }
  li.append(mid);
  if (right) {
    const r = document.createElement('div');
    r.className = 'mk-right';
    r.append(...(Array.isArray(right) ? right : [right]));
    li.append(r);
  }
  if (onClick) {
    li.tabIndex = 0;
    li.addEventListener('click', onClick);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') onClick(); });
  }
  return li;
}

async function ask(payload) {
  const r = await sm.market(payload).catch(e => ({ ok: false, detail: String(e?.message || e) }));
  if (r && r.ok === false) {
    toast(r.error === 'market_off' ? 'Auction house prices are off (Home → Auction house).' : (r.detail || `That didn't work (${r.error}).`), true);
    return null;
  }
  if (r && r.house) $('mkHouse').textContent = `Prices at ${r.house.label}.`;
  return r;
}

// ---- tabs
function showTab(which) {
  const market = which === 'market';
  $('homeView').hidden = market;
  $('marketView').hidden = !market;
  $('tabHome').classList.toggle('on', !market);
  $('tabMarket').classList.toggle('on', market);
  $('tabHome').setAttribute('aria-pressed', String(!market));
  $('tabMarket').setAttribute('aria-pressed', String(market));
  if (market && !mk.listLoaded) loadList();
}
$('tabHome').addEventListener('click', () => showTab('home'));
$('tabMarket').addEventListener('click', () => showTab('market'));

// ---- search
async function search() {
  const q = $('mkSearch').value.trim();
  if (q.length < 2) { $('mkResults').replaceChildren(); return; }
  $('mkGo').disabled = true;
  try {
    const r = await ask({ op: 'search', q });
    if (!r) return;
    const rows = (r.results || []).map(it => row({ item: it, sub: [it.kind, it.req ? ` · level ${it.req}` : ''].join(''), onClick: () => openItem(it.id) }));
    $('mkResults').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { className: 'note', textContent: 'Nothing by that name.' })]));
  } finally { $('mkGo').disabled = false; }
}
$('mkGo').addEventListener('click', search);
$('mkSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });

// ---- an item
function mkFact(dl, label, value) {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  if (typeof value === 'string') dd.textContent = value; else dd.append(value);
  dl.append(dt, dd);
}
async function openItem(id) {
  const r = await ask({ op: 'item', id });
  if (!r || !r.item) return;
  mk.item = r.item;
  $('mkItemCard').hidden = false;
  setIcon($('mkItemIcon'), r.item.id);
  $('mkItemName').textContent = r.item.name;
  $('mkItemName').style.color = QUALITY_COLORS[r.item.q ?? 1];
  $('mkItemKind').textContent = [r.item.kind, r.item.ilvl ? `item level ${r.item.ilvl}` : '', r.item.req ? `level ${r.item.req}` : ''].filter(Boolean).join(' · ');
  const dl = $('mkItemFacts');
  dl.replaceChildren();
  mkFact(dl, 'Market value', money(r.market));
  mkFact(dl, 'Lowest now', money(r.lowest));
  if (r.historical) mkFact(dl, '60-day value', money(r.historical));
  if (r.trend !== null && r.trend !== undefined) {
    const t = document.createElement('span');
    t.className = r.trend > 2 ? 'good' : (r.trend < -2 ? 'bad' : 'muted');
    t.textContent = `${r.trend > 0 ? '+' : ''}${r.trend.toFixed(1)}%`;
    mkFact(dl, 'Trend', t);
  }
  mkFact(dl, 'Listed', `${(r.auctions ?? 0).toLocaleString()} auctions${r.quantity ? `, ${r.quantity.toLocaleString()} in all` : ''}`);
  if (r.item.vendor) mkFact(dl, 'A vendor pays', money(r.item.vendor));
  chart(r.history || []);
  $('mkItemCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('mkItemClose').addEventListener('click', () => { $('mkItemCard').hidden = true; mk.item = null; });

// The last 30 days: the typical price (10th percentile) and the lowest, as lines.
function chart(points) {
  const box = $('mkChart');
  box.replaceChildren();
  const pts = points.filter(p => p.p10 !== null || p.lowest !== null);
  if (pts.length < 2) { $('mkChartNote').textContent = 'Not enough history for a chart yet.'; return; }
  const W = 520, H = 120, P = 6;
  const vals = pts.flatMap(p => [p.p10, p.lowest]).filter(v => v !== null && v > 0);
  const max = Math.max(...vals), min = Math.min(...vals);
  const x = i => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = v => H - P - ((v - min) / Math.max(1, max - min)) * (H - 2 * P);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'mk-svg');
  for (const [key, color] of [['lowest', '#9d94c4'], ['p10', '#ffd100']]) {
    const d = pts.map((p, i) => (p[key] ? `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}` : null)).filter(Boolean).join(' ');
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', d);
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', key === 'p10' ? '2.5' : '1.5');
    svg.append(line);
  }
  box.append(svg);
  const note = $('mkChartNote');
  note.replaceChildren(`${pts[0].day} to ${pts[pts.length - 1].day}: typical price (gold line) from `, money(Math.min(...pts.map(p => p.p10).filter(Boolean))), ' to ', money(Math.max(...pts.map(p => p.p10).filter(Boolean))), '; lowest listing in grey.');
}

// ---- the bags (the link's status: market.bags)
function marketDraw(s) {
  const m = s?.run?.market;
  const bags = Array.isArray(m?.bags) ? m.bags : [];
  const sig = JSON.stringify(bags.map(b => [b.id, b.n, b.worth]));
  if (sig === mk.lastBags) return;
  mk.lastBags = sig;
  const priced = bags.filter(b => b.worth !== null);
  const total = priced.reduce((t, b) => t + b.worth, 0);
  $('mkBagsNote').replaceChildren(...(bags.length
    ? [`${priced.length} of ${bags.length} items priced, worth `, money(total), ' at market value.']
    : ['Your bags show here once the game is running and the app has seen them.']));
  $('mkBags').replaceChildren(...bags.map(b => row({
    item: b,
    sub: b.each !== null ? [`${b.n} × `, money(b.each)] : `${b.n} · not on the auction house`,
    right: b.worth !== null ? money(b.worth) : null,
    onClick: () => openItem(b.id),
  })));
}

// ---- deals
async function deals() {
  $('mkDealsGo').disabled = true;
  try {
    const mode = $('mkDealMode').value;
    const r = await ask({ op: 'deals', mode });
    if (!r) return;
    const rows = r.rows || [];
    $('mkDealsNote').textContent = rows.length
      ? (mode === 'vendor' ? 'Buy and sell to any vendor for the difference.' : 'Listed well under their market value, for items that sell most days.')
      : 'None right now.';
    $('mkDeals').replaceChildren(...rows.map(d => row({
      item: d.item,
      sub: [`${d.quantity > 1 ? `${d.quantity} × ` : ''}`, money(d.unit), mode === 'vendor' ? ' · a vendor pays ' : ' · worth ', money(mode === 'vendor' ? d.vendor : d.market),
        d.discount ? ` (${Math.round(d.discount)}% under)` : ''],
      right: d.profit ? ['+', money(d.profit)] : null,
      onClick: () => openItem(d.item.id),
    })));
  } finally { $('mkDealsGo').disabled = false; }
}
$('mkDealsGo').addEventListener('click', deals);

// ---- the shopping list (kept in the app's settings)
async function loadList() {
  const r = await ask({ op: 'listGet' });
  if (!r) return;
  mk.listLoaded = true;
  mk.list = r.list || [];
  drawList();
}
async function saveList() {
  const r = await ask({ op: 'listSet', list: mk.list });
  if (r) { mk.list = r.list; drawList(); }
}
function drawList(priced) {
  const by = new Map((priced?.lines || []).map(l => [l.item.id, l]));
  $('mkList').replaceChildren(...mk.list.map((x, i) => {
    const l = by.get(x.id);
    const li = row({
      item: x,
      sub: l ? [`${x.n} for `, money(l.cost), l.complete ? '' : ` (only ${l.units ?? 0} listed)`] : `${x.n} wanted`,
      onClick: () => openItem(x.id),
    });
    const del = document.createElement('button');
    del.className = 'quiet';
    del.textContent = 'Remove';
    del.addEventListener('click', (e) => { e.stopPropagation(); mk.list.splice(i, 1); saveList(); });
    li.append(del);
    return li;
  }));
  if (!mk.list.length) $('mkListTotal').textContent = 'Add items from a search.';
  else if (priced) $('mkListTotal').replaceChildren('All of it: ', money(priced.total), priced.complete ? '' : ' (not all of it is listed)');
  else $('mkListTotal').textContent = `${mk.list.length} item${mk.list.length === 1 ? '' : 's'}: Price it to see the cost now.`;
}
$('mkAdd').addEventListener('click', () => {
  if (!mk.item) return;
  const n = Math.max(1, Math.min(10000, parseInt($('mkAddN').value, 10) || 1));
  const have = mk.list.find(x => x.id === mk.item.id);
  if (have) have.n = n; else mk.list.push({ id: mk.item.id, n, name: mk.item.name, q: mk.item.q });
  saveList().then(() => toast(`${mk.item.name}: ${n} on your shopping list.`));
});
$('mkListPrice').addEventListener('click', async () => {
  if (!mk.list.length) return;
  $('mkListPrice').disabled = true;
  try {
    const r = await ask({ op: 'shopping' });
    if (r) drawList(r);
  } finally { $('mkListPrice').disabled = false; }
});
