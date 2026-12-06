// The app window's Market tab (the player, 2026-12-05: "a light version of BootyBayBroker", phase 2):
// searching items, an item's prices and history, deals, and a shopping list, from Forever AH
// (forever-ah.com; credit "Forever AH" and Blizzard's Battle.net API; about one request a second,
// cached). The window never goes online itself: it asks the app (main.mjs), which asks here.
//
//   createBrowse({ fetch, now, sleep, iconDir }) → {
//     houses(), search(q), item(key, id), deals(key, mode), shopping(key, list), icon(id)
//   }
// Every answer is plain data for the window: names, copper, counts. Nothing about the player is sent:
// a search's words, an item's id, a house.
import fs from 'node:fs';
import path from 'node:path';
import { FAH, GAP_MS, BUSY_TRIES, BUSY_WAIT_MS, REQUEST_MS, within } from './market.mjs';

export const CACHE_MS = 10 * 60 * 1000; // an answer kept this long (Forever AH: about hourly)
export const HOUSES_MS = 24 * 60 * 60 * 1000;
export const HISTORY_DAYS = 30;
export const SEARCH_MAX = 20;
export const LIST_MAX = 40; // items in a shopping list
// A deal worth showing: some sales a day (else its "market value" is a guess from little data: seen
// live, wrapping paper at 10s "worth" 12g), and at least this far under market value.
export const DEAL_MIN_SOLD = 1;
export const DEAL_MIN_DISCOUNT = 20;
// And not more than this: a "deal" 99% under is its market value gone wrong (seen live: Red Ribboned
// Wrapping Paper at 10s, "worth" 12g, 4 sold a day).
export const DEAL_MAX_DISCOUNT = 90;
export const DEALS_MAX = 30;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const QUALITY = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5 };

// An item as the window shows it.
export function itemOf(it) {
  if (!it || !Number.isInteger(it.item_id)) return null;
  return {
    id: it.item_id,
    name: typeof it.name === 'string' ? it.name.slice(0, 80) : `Item ${it.item_id}`,
    q: QUALITY[it.quality] ?? 1,
    kind: [it.item_class, it.item_subclass].filter(x => typeof x === 'string').join(' · ').slice(0, 60),
    ilvl: num(it.item_level),
    req: num(it.required_level) || null,
    vendor: num(it.sell_price) || null,
  };
}

// A deals answer's rows worth showing (the window's and the addon's: market.mjs).
export function dealRows(j, mode) {
  const rows = Array.isArray(j?.rows) ? j.rows : [];
  return rows.filter(r => mode === 'vendor' || ((num(r.sold_per_day) ?? 0) >= DEAL_MIN_SOLD && (num(r.discount_pct) ?? 0) >= DEAL_MIN_DISCOUNT && (num(r.discount_pct) ?? 0) <= DEAL_MAX_DISCOUNT))
    .map(r => ({
      item: itemOf(r.item), quantity: num(r.quantity), unit: num(r.unit_buyout), buyout: num(r.buyout),
      market: num(r.market_value), vendor: num(r.sell_price), discount: num(r.discount_pct), profit: num(r.sellable_profit ?? r.profit),
      soldPerDay: num(r.sold_per_day), timeLeft: typeof r.time_left === 'string' ? r.time_left : null,
    }))
    .filter(r => r.item && r.unit !== null)
    .slice(0, DEALS_MAX);
}

export function createBrowse({ fetch, now = Date.now, sleep = (ms) => new Promise(r => setTimeout(r, ms)), iconDir = null } = {}) {
  let lastAt = 0;
  let queue = Promise.resolve();
  const cache = new Map(); // path → { at, body }

  async function getNow(p, { raw = false } = {}) {
    for (let tries = 1; ; tries++) {
      const wait = lastAt + GAP_MS - now();
      if (wait > 0) await sleep(wait);
      lastAt = now();
      let res;
      try { res = await within(REQUEST_MS, signal => fetch(`${FAH}${p}`, { headers: { accept: raw ? 'image/jpeg' : 'application/json' }, redirect: 'manual', signal })); } catch (e) { throw new Error(`network: ${e?.message || e}`); }
      if ((res.status === 429 || res.status === 503) && tries < BUSY_TRIES) { await sleep(BUSY_WAIT_MS); continue; }
      if (!res.ok) throw new Error(`status ${res.status}`);
      if (raw) return Buffer.from(await res.arrayBuffer());
      const body = await res.json();
      if (body && typeof body.error === 'string') {
        if (/busy/i.test(body.error) && tries < BUSY_TRIES) { await sleep(BUSY_WAIT_MS); continue; }
        throw new Error(body.error.slice(0, 60));
      }
      return body;
    }
  }
  // One at a time, GAP_MS apart; the same path within CACHE_MS from the cache.
  function get(p, ttl = CACHE_MS) {
    const hit = cache.get(p);
    if (hit && now() - hit.at < ttl) return Promise.resolve(hit.body);
    const run = queue.then(() => getNow(p)).then((body) => {
      cache.set(p, { at: now(), body });
      if (cache.size > 300) cache.delete(cache.keys().next().value);
      return body;
    });
    queue = run.catch(() => {});
    return run;
  }

  async function houses() {
    const list = await get('/v1/houses', HOUSES_MS);
    return (Array.isArray(list) ? list : []).filter(h => Number.isInteger(h?.house_key)).map(h => ({
      key: h.house_key, region: String(h.region || ''), pool: h.house_type === 'unified', id: h.house_id,
      label: h.house_type === 'unified' ? `All ${String(h.region || '').toUpperCase()} houses` : `${h.name} (#${h.house_id})`,
    }));
  }

  async function search(q) {
    const words = String(q || '').trim().slice(0, 60);
    if (words.length < 2) return [];
    const list = await get(`/v1/items/search?q=${encodeURIComponent(words)}`);
    return (Array.isArray(list) ? list : []).map(itemOf).filter(Boolean).slice(0, SEARCH_MAX);
  }

  // An item at a house: its prices now, its stats, its last HISTORY_DAYS days, and its auctions.
  async function item(key, id) {
    if (!Number.isInteger(key) || !Number.isInteger(id)) throw new Error('bad item');
    const day = 24 * 60 * 60 * 1000;
    const from = new Date(Math.floor((now() - HISTORY_DAYS * day) / day) * day).toISOString();
    const [info, stats, history, auctions] = await Promise.all([
      get(`/v1/items/${id}`),
      get(`/v1/houses/${key}/items/${id}/stats`),
      get(`/v1/houses/${key}/items/${id}/history?resolution=day&from=${encodeURIComponent(from)}`),
      get(`/v1/houses/${key}/items/${id}/auctions`),
    ]);
    const st = stats?.stats || {};
    const rows = Array.isArray(auctions?.rows) ? auctions.rows : [];
    const units = rows.map(r => num(r.unit_buyout)).filter(v => v !== null && v > 0).sort((a, b) => a - b);
    return {
      item: itemOf(info),
      market: num(st.market_value), historical: num(st.historical_value), trend: num(st.trend_pct),
      // Forever AH: auctions gone between snapshots with 2 hours or more left, bought or cancelled.
      soldPerDay: num(st.sold_per_day),
      lowest: units[0] ?? null,
      auctions: num(auctions?.total_auctions) ?? rows.length, quantity: num(auctions?.total_quantity),
      asOf: typeof auctions?.as_of === 'string' ? auctions.as_of : null,
      history: (Array.isArray(history?.points) ? history.points : []).map(p => ({
        day: String(p.ts || '').slice(0, 10), lowest: num(p.min_unit), p10: num(p.p10_unit), median: num(p.median_unit), quantity: num(p.quantity),
      })).filter(p => p.day),
    };
  }

  // Auctions under market value (mode 'market', filtered for real sales) or under the vendor's price.
  async function deals(key, mode = 'market') {
    if (!Number.isInteger(key)) throw new Error('bad house');
    const m = mode === 'vendor' ? 'vendor' : 'market';
    const j = await get(`/v1/houses/${key}/deals?mode=${m}`);
    return { mode: m, asOf: typeof j?.as_of === 'string' ? j.as_of : null, rows: dealRows(j, m) };
  }

  // A shopping list ([{ id, n }]) against the house's auctions now: each line's cost and whether
  // there's enough.
  async function shopping(key, list) {
    if (!Number.isInteger(key)) throw new Error('bad house');
    const want = (Array.isArray(list) ? list : []).filter(x => Number.isInteger(x?.id) && Number.isInteger(x?.n) && x.n > 0).slice(0, LIST_MAX);
    if (!want.length) return { lines: [], total: 0, complete: true };
    const j = await get(`/v1/houses/${key}/shopping?items=${want.map(x => `${x.id}:${Math.min(x.n, 10000)}`).join(',')}`, 5 * 60 * 1000);
    const lines = (Array.isArray(j?.lines) ? j.lines : []).map(l => {
      const here = (Array.isArray(l.houses) ? l.houses : []).find(h => h.house_key === key) || l.best || {};
      return { item: itemOf(l.item), n: num(l.quantity), cost: num(here.cost), units: num(here.units), complete: here.complete === true, highest: num(here.max_unit) };
    }).filter(l => l.item);
    return { lines, total: lines.reduce((t, l) => t + (l.cost || 0), 0), complete: lines.every(l => l.complete), asOf: typeof j?.as_of === 'string' ? j.as_of : null };
  }

  // An item's icon as a data: URL (JPEG), kept on disk.
  async function icon(id) {
    if (!Number.isInteger(id) || id <= 0) return null;
    const file = iconDir ? path.join(iconDir, `${id}.jpg`) : null;
    let buf = null;
    if (file) { try { buf = fs.readFileSync(file); } catch { buf = null; } }
    if (!buf) {
      const run = queue.then(() => getNow(`/v1/items/${id}/icon`, { raw: true }));
      queue = run.catch(() => {});
      try { buf = await run; } catch { return null; }
      if (!buf || buf.length > 64 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return null; // a JPEG, small
      if (file) { try { fs.mkdirSync(iconDir, { recursive: true }); fs.writeFileSync(file, buf); } catch { /* kept in memory only */ } }
    }
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  }

  return { houses, search, item, deals, shopping, icon };
}
