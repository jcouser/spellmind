// Auction house prices (the player, 2026-12-05: "auction price as a tooltip … a light version of
// BootyBayBroker"): from Forever AH (forever-ah.com), a free, read-only API of WoW: Forever's auction
// houses, refreshed about hourly from Blizzard's Battle.net API. Credit "Forever AH" and Blizzard's
// Battle.net API; about one request a second at most, cached (its own terms).
//
// Which house: Forever AH names houses by faction and a number only ("Alliance Auction House (#110)"),
// never by realm, so nobody can say which is theirs (the player: "I don't know how anyone would know
// what their actual auction house number is"). Spellmind starts with the region's pool ("All Auction
// Houses"), then finds the player's own: their faction's houses' prices against Auctionator's last
// scan of their own (the bag items' scan prices, sent by the addon), the closest match kept. The
// player can pick one in the app instead. The realm is never read.
//
//   createMarket({ fetch, file, now, log, setting }) → {
//     update(game): refresh what the game's bags need (and find the house), → true when prices changed
//     table(): the slot's bridge.prices for the addon, or null
//     enrich(game): the game data with each bag item's prices, for the AI
//     status(): what the app's window shows, with the houses it can pick from
//     forget(): find the player's house again
//     updateFull(): the whole house's prices, every FULL_MS → true when new
//     pricesLua(): those as the addon's Prices.lua (items not in the bags: loot, a vendor's), or null
//     updateDeals(): the top deals for the addon's Market tab, hourly → true when new (in table())
//   }
//   setting(): 'auto' | 'all' | a house_key (number) | 'off'
import fs from 'node:fs';
import path from 'node:path';
import { dealRows } from './browse.mjs';

export const FAH = 'https://forever-ah.com';
export const MARKET_HOSTS = ['forever-ah.com'];
export const REFRESH_MS = 60 * 60 * 1000; // an item's price kept this long (Forever AH: about hourly)
export const GAP_MS = 1100; // between two requests (Forever AH: about one a second)
export const IDS_PER_REQUEST = 50;
export const ITEMS_MAX = 200; // prices kept and sent
export const HOUSES_MS = 24 * 60 * 60 * 1000; // the house list, kept a day
export const FULL_MS = 6 * 60 * 60 * 1000; // the whole house's prices (Prices.lua), this often
export const PAGE = 200; // Forever AH's most rows a request
export const PAGES_MAX = 60; // 12,000 items at most
export const BUSY_TRIES = 5; // "server busy" (or a 503, seen 2026-12-06): tried again, a while apart
export const BUSY_WAIT_MS = 6000;
export const REQUEST_MS = 30000; // one request, answer and body, at most this long (a hung one held the queue)
// p, or a "timeout" error after ms (the request itself aborted where the fetch takes a signal).
export function within(ms, run) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => { ctl?.abort(); no(new Error('timeout')); }, ms); });
  return Promise.race([run(ctl?.signal), late]).finally(() => clearTimeout(timer));
}
// The addon's Prices.lua, written by the app: write(text) puts it in place (whole, through a temporary
// file); keep(make) writes make() again when the file isn't what was written last. An addon update (CurseForge's)
// puts the empty one from the zip back, and the game had no prices until the app's next full download,
// hours later. Only a file this app wrote is kept, by its size and time (no read every few seconds).
export function pricesFile(file, { log = () => {} } = {}) {
  let written = null;
  const stat = () => { try { const s = fs.statSync(file); return `${s.size}:${s.mtimeMs}`; } catch { return null; } };
  function write(text) {
    try {
      if (!fs.existsSync(path.dirname(file))) return false;
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
      written = stat();
      return true;
    } catch (e) { log('market-write-failed', { code: e?.code || 'error' }); return false; }
  }
  function keep(make) {
    if (!written || stat() === written) return false;
    log('market-rewrite', {});
    return write(make());
  }
  return { write, keep };
}
export const RETRY_MS = 5 * 60 * 1000; // a background job (deals, the whole house) that failed: again after this
export const DEALS_MS = 60 * 60 * 1000; // the deals the addon's Market tab shows, this often
export const DEALS_SENT = { market: 10, vendor: 5 }; // at most, in the slot
export const LOOKUP_ITEMS = 8; // items a question names, priced for the AI
export const LOOKUP_WAIT_MS = 2500; // their prices now, asked of Forever AH, waited for this long at most
export const DETECT_MIN = 3; // items priced both in the scan and at a house, to compare them
export const DETECT_CLOSE = 0.25; // the best house's typical difference at most this (log ratio, about 28%)
export const DETECT_CLEAR = 0.7; // and this much below the next best's
export const DETECT_RETRY_MS = 6 * 60 * 60 * 1000; // a match not found: tried again after this
// A house found is checked again against newer scans (seen 2026-12-28: one found on Dec 5 was wrong,
// and kept for three weeks): when the scan prices changed, at most this often.
export const RECHECK_MS = 30 * 60 * 1000;
// WoW's GetCurrentRegion(): 1 Americas, 2 Korea, 3 Europe, 4 Taiwan.
export const REGIONS = { 1: 'us', 2: 'kr', 3: 'eu', 4: 'tw' };

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// onProgress(): the whole house's download moved on (a page, its end), for the addon to be told.
export function createMarket({ fetch, file = null, now = Date.now, log = () => {}, setting = () => 'auto', sleep = (ms) => new Promise(r => setTimeout(r, ms)), onProgress = () => {} } = {}) {
  // Saved: the house found for each region and faction ({ "us:Alliance": { key, at } }), and when a
  // search found none.
  let saved = { found: {}, tried: {} };
  if (file) { try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); if (isObj(s)) saved = { found: isObj(s.found) ? s.found : {}, tried: isObj(s.tried) ? s.tried : {} }; } catch { /* none yet */ } }
  const save = () => { if (!file) return; try { fs.writeFileSync(file, JSON.stringify(saved)); } catch (e) { log('market-save-failed', { code: e?.code || 'error' }); } };

  let houses = null, housesAt = 0;
  let house = null; // { key, label, kind: 'all' | 'found' | 'picked' }
  const prices = new Map(); // id → { m, v, s, t, at }
  let asOf = null, lastError = null, busy = false, lastAt = 0;
  let where = null; // the game's { region, faction }, for the window's choices
  let lastBags = []; // the bags' items last seen ({ id, name, q, n }), for the window's Market tab

  // One request at a time (queued), GAP_MS apart; "server busy" tried again a few times.
  let queue = Promise.resolve();
  function get(path) {
    const run = queue.then(() => getNow(path));
    queue = run.catch(() => {});
    return run;
  }
  async function getNow(path) {
    for (let tries = 1; ; tries++) {
      const wait = lastAt + GAP_MS - now();
      if (wait > 0) await sleep(wait);
      lastAt = now();
      let res;
      let body = null;
      try {
        await within(REQUEST_MS, async (signal) => {
          res = await fetch(`${FAH}${path}`, { headers: { accept: 'application/json' }, redirect: 'manual', signal });
          if (res.ok) { try { body = await res.json(); } catch { body = null; } }
        });
      } catch (e) { throw new Error(`network: ${e?.message || e}`); }
      const busy = res.status === 429 || res.status === 503 || (body && typeof body.error === 'string' && /busy/i.test(body.error));
      if (busy && tries < BUSY_TRIES) { await sleep(BUSY_WAIT_MS); continue; }
      if (!res.ok) throw new Error(`status ${res.status}`);
      if (!body || body.error) throw new Error(body?.error ? String(body.error).slice(0, 60) : 'bad reply');
      return body;
    }
  }
  async function houseList() {
    if (houses && now() - housesAt < HOUSES_MS) return houses;
    const list = await get('/v1/houses');
    houses = Array.isArray(list) ? list.filter(h => isObj(h) && Number.isInteger(h.house_key)) : [];
    housesAt = now();
    return houses;
  }
  const pool = (list, region) => list.find(h => h.region === region && h.house_type === 'unified');
  const ofFaction = (list, region, faction) => list.filter(h => h.region === region && h.house_type === 'real' && String(h.name || '').toLowerCase().startsWith(String(faction || '').toLowerCase()));
  const regionName = r => String(r || '').toUpperCase();

  // Prices of ids at a house: { id → { m, v, s, t } }.
  async function market(key, ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
      const j = await get(`/v1/houses/${key}/market?ids=${ids.slice(i, i + IDS_PER_REQUEST).join(',')}`);
      if (j?.as_of) asOf = j.as_of;
      for (const row of Array.isArray(j?.rows) ? j.rows : []) {
        const id = row?.item?.item_id;
        const m = num(row?.current?.min_unit);
        if (!Number.isInteger(id) || m === null) continue;
        // Not its sold_per_day: it counts what leaves the house, expired too (seen live: 52,509 Linen
        // Cloth a day at a house with 19,421 listed).
        out[id] = { m, v: num(row?.stats?.market_value), t: num(row?.stats?.trend_pct) };
      }
    }
    return out;
  }

  // The bag items to price (not soulbound, not grey), and those with a scan price from Auctionator.
  function bagItems(game) {
    const items = game?.state?.bags?.items;
    return (Array.isArray(items) ? items : []).filter(it => Number.isInteger(it?.id) && !it.bound && (it.q ?? 1) > 0);
  }

  // What the player's own scan says of prices: the bag items' scan prices and the addon's fresh scans
  // of other items (bags.scans), one per item → [{ id, scan }].
  function scanPrices(game) {
    const out = new Map();
    for (const it of bagItems(game)) if (num(it.scan) > 0 && !out.has(it.id)) out.set(it.id, it.scan);
    const extra = game?.state?.bags?.scans;
    for (const p of Array.isArray(extra) ? extra : []) {
      if (Array.isArray(p) && Number.isInteger(p[0]) && num(p[1]) > 0 && !out.has(p[0])) out.set(p[0], p[1]);
    }
    return [...out].slice(0, IDS_PER_REQUEST).map(([id, scan]) => ({ id, scan }));
  }

  // The player's own house, from their scan: each of their faction's houses against it. A house found
  // is kept, and checked again when the scan prices changed (RECHECK_MS at most): another house that
  // clearly fits them better takes its place (a wrong match, or a character on another realm).
  async function detect(list, region, faction, game) {
    const id = `${region}:${faction}`;
    const had = saved.found[id] || null;
    const scanned = scanPrices(game);
    const sig = scanned.map(it => `${it.id}:${it.scan}`).join(',');
    if (had) {
      if (scanned.length < DETECT_MIN || sig === had.sig || (had.checked && now() - had.checked < RECHECK_MS)) return had.key;
    } else {
      if (saved.tried[id] && now() - saved.tried[id] < DETECT_RETRY_MS) return null;
      if (scanned.length < DETECT_MIN) return null;
    }
    const candidates = ofFaction(list, region, faction);
    if (!candidates.length) return had ? had.key : null;
    const ids = scanned.map(it => it.id);
    const scores = [];
    for (const h of candidates) {
      const p = await market(h.house_key, ids);
      const diffs = scanned.filter(it => p[it.id]?.m > 0).map(it => Math.abs(Math.log(it.scan / p[it.id].m))).sort((a, b) => a - b);
      if (diffs.length >= DETECT_MIN) scores.push({ key: h.house_key, n: diffs.length, d: diffs[Math.floor(diffs.length / 2)] });
    }
    scores.sort((a, b) => a.d - b.d);
    const [best, next] = scores;
    const clear = best && best.d <= DETECT_CLOSE && (!next || best.d <= next.d * DETECT_CLEAR);
    if (had) {
      if (clear && best.key !== had.key) {
        saved.found[id] = { key: best.key, at: now(), checked: now(), sig };
        log('market-house-moved', { region, faction, from: had.key, key: best.key, items: best.n });
      } else {
        saved.found[id] = { ...had, checked: now(), sig };
      }
      save();
      return saved.found[id].key;
    }
    saved.tried[id] = now();
    if (clear) {
      saved.found[id] = { key: best.key, at: now(), checked: now(), sig };
      log('market-house-found', { region, faction, key: best.key, items: best.n });
      save();
      return best.key;
    }
    log('market-house-not-found', { region, faction, houses: scores.length });
    save();
    return null;
  }

  async function choose(game) {
    const list = await houseList();
    const region = REGIONS[game?.state?.char?.region] || null;
    const faction = game?.state?.char?.faction || null;
    if (region) where = { region, faction };
    const want = setting();
    const byKey = (k) => list.find(h => h.house_key === k);
    if (Number.isInteger(want) && byKey(want)) {
      const h = byKey(want);
      return { key: h.house_key, label: `${h.name} (#${h.house_id})`, kind: 'picked' };
    }
    if (!region) return null;
    const all = pool(list, region);
    if (want === 'auto' && faction) {
      const k = await detect(list, region, faction, game);
      const h = k && byKey(k);
      if (h) return { key: h.house_key, label: `your house (#${h.house_id})`, kind: 'found' };
    }
    return all ? { key: all.house_key, label: `all ${regionName(region)} houses`, kind: 'all' } : null;
  }

  async function update(game) {
    if (setting() === 'off' || busy) return false;
    busy = true;
    try {
      // The bags, summed by item, for the window.
      const sum = new Map();
      for (const it of bagItems(game)) {
        const e = sum.get(it.id) || { id: it.id, name: typeof it.name === "string" ? it.name.slice(0, 80) : null, q: it.q ?? 1, n: 0 };
        e.n += Number.isInteger(it.n) && it.n > 0 ? it.n : 1;
        sum.set(it.id, e);
      }
      lastBags = [...sum.values()];
      const h = await choose(game);
      if (!h) return false;
      if (!house || house.key !== h.key) { prices.clear(); house = h; }
      house.label = h.label;
      const stale = bagItems(game).map(it => it.id).filter((id, i, a) => a.indexOf(id) === i)
        .filter(id => !prices.has(id) || now() - prices.get(id).at > REFRESH_MS);
      if (!stale.length) return false;
      const got = await market(house.key, stale);
      const at = now();
      for (const id of stale) prices.set(id, got[id] ? { ...got[id], at } : { m: null, at });
      // The newest ITEMS_MAX kept.
      while (prices.size > ITEMS_MAX) prices.delete(prices.keys().next().value);
      lastError = null;
      log('market-prices', { house: house.kind, items: stale.length, priced: Object.keys(got).length });
      return true;
    } catch (e) {
      lastError = String(e?.message || e).slice(0, 120);
      log('market-error', { error: lastError });
      return false;
    } finally { busy = false; }
  }

  // For the addon: { house, at (Unix seconds), items = { { id, lowest, market (0: none) } } }.
  // Off: { off: true }, so the addon drops the prices it kept.
  function table() {
    if (setting() === 'off') return { off: true };
    if (!house) return null;
    const items = [];
    for (const [id, p] of prices) if (p.m !== null) items.push([id, Math.round(p.m), p.v === null ? 0 : Math.round(p.v)]);
    const at = asOf ? Math.floor(Date.parse(asOf) / 1000) : null;
    // The whole house: its download's progress, or the stamp of the Prices.lua written last (the addon
    // compares its own, read at login: different, a /reload reads the new one).
    const fullOf = loading ? { loading: [loading.done, loading.pages ?? 0] } : (full ? { stamp: Math.floor(fullAt / 1000) } : null);
    return { house: house.label, at: Number.isFinite(at) ? at : null, items, ...(deals && dealsKey === house.key ? { deals } : {}), ...(fullOf ? { full: fullOf } : {}) };
  }

  // For the AI: each bag item's prices beside it (copper), and which house.
  function enrich(game) {
    // The scans are for finding the house, not for the AI.
    if (game?.state?.bags && 'scans' in game.state.bags) {
      const { scans, ...bags } = game.state.bags;
      game = { ...game, state: { ...game.state, bags } };
    }
    if (!house || !game?.state?.bags?.items || setting() === 'off') return game;
    const items = game.state.bags.items.map((it) => {
      const p = prices.get(it?.id);
      if (!p || p.m === null) return it;
      return { ...it, ah: { lowest: Math.round(p.m), ...(p.v !== null ? { market: Math.round(p.v) } : {}) } };
    });
    return { ...game, state: { ...game.state, bags: { ...game.state.bags, items, ahHouse: `${house.label}, from Forever AH` } } };
  }

  // What the window shows, with the houses it offers to pick from (once the game's region is known):
  // the region's pool and the player's faction's own.
  function status() {
    return { on: setting() !== 'off', setting: setting(), house: house ? { label: house.label, kind: house.kind, key: house.key } : null,
      priced: [...prices.values()].filter(p => p.m !== null).length, asOf, error: lastError, choices: choices(), bags: bags(), loading };
  }
  // The bags' items with their prices, worth most first (the window's Market tab).
  function bags() {
    return lastBags.map((b) => {
      const p = prices.get(b.id);
      const each = p && p.m !== null ? Math.round(p.v ?? p.m) : null;
      return { ...b, each, lowest: p && p.m !== null ? Math.round(p.m) : null, worth: each === null ? null : each * b.n };
    }).sort((a, b) => (b.worth ?? -1) - (a.worth ?? -1)).slice(0, 80);
  }
  function choices() {
    if (!houses || !where) return [];
    const { region, faction } = where;
    return houses.filter(h => h.region === region && (h.house_type === 'unified' || !faction || ofFaction([h], region, faction).length))
      .map(h => ({ key: h.house_key, pool: h.house_type === 'unified', label: h.house_type === 'unified' ? `All ${regionName(region)} houses` : `${h.name} (#${h.house_id})` }));
  }
  // Find the player's house again (the window's "Find my house": a wrong match, or a move).
  function forget() {
    if (!where) return;
    const id = `${where.region}:${where.faction}`;
    delete saved.found[id]; delete saved.tried[id]; save();
    if (house?.kind === 'found') { house = null; prices.clear(); }
  }
  // The whole house (the player, 2026-12-05: "add Auction to the tooltips of items still on
  // corpses"): every item's market value (else its lowest), page by page, into Prices.lua, which the
  // game reads at login and /reload. The bags' own stay live in the slot.
  let full = null, fullAt = 0, fullBusy = false;
  let loading = null; // { done, pages } while the whole house downloads
  // Kept on disk beside market.json (seen 2026-12-06: Forever AH slow, 15 s a page, so 8 minutes for
  // the 31 pages after each restart): a restart within FULL_MS writes Prices.lua from it at once.
  const fullFile = file ? file.replace(/\.json$/, '') + '-full.json' : null;
  let cached = null;
  if (fullFile) {
    try {
      const c = JSON.parse(fs.readFileSync(fullFile, 'utf8'));
      // An older one (v2: no cheapest listings) is used too, and downloaded again soon (seen
      // 2026-12-06: thrown away, the AI had no prices while a slow download ran).
      if (c && (c.v === 3 || c.v === 2) && Number.isInteger(c.key) && Array.isArray(c.items) && Number.isFinite(c.fetchedAt)) cached = c;
    } catch { /* none yet */ }
  }
  function saveFull() {
    if (!fullFile || !full) return;
    try {
      fs.writeFileSync(fullFile, JSON.stringify({ key: full.key, label: full.label, at: full.at, fetchedAt: fullAt,
        v: 3, items: [...full.items], lows: [...(full.lows || new Map())], meta: [...full.meta].map(([id, m]) => [id, m.name, m.q, m.c ?? null, m.s ?? null, m.r ?? null, m.l ?? null]) }));
    } catch (e) { log('market-save-failed', { code: e?.code || 'error', full: true }); }
  }
  async function updateFull() {
    if (setting() === 'off' || !house || fullBusy) return false;
    if (full && full.key === house.key && now() - fullAt < FULL_MS) return false;
    if (!full && cached && cached.key === house.key && now() - cached.fetchedAt < FULL_MS) {
      full = { key: cached.key, label: house.label, at: cached.at ?? null, items: new Map(cached.items), lows: new Map(Array.isArray(cached.lows) ? cached.lows : []),
        meta: new Map((cached.meta || []).map(([id, name, q, c, s, r, l]) => [id, { name, q, ...(c ? { c, s, r, l } : {}) }])) };
      fullAt = cached.v === 3 ? cached.fetchedAt : Math.min(cached.fetchedAt, now() - FULL_MS + RETRY_MS);
      cached = null;
      log('market-full', { house: house.kind, items: full.items.size, kept: true });
      return true;
    }
    cached = null;
    fullBusy = true;
    try {
      const items = new Map(), meta = new Map(), lows = new Map();
      let total = Infinity, at = null;
      // Its progress, for the Market tab (the player, 2026-12-06: "report on download progress").
      loading = { done: 0, pages: null };
      try { onProgress(); } catch { /* a listener's */ }
      for (let page = 0; page < PAGES_MAX && page * PAGE < total; page++) {
        const j = await get(`/v1/houses/${house.key}/market?limit=${PAGE}&offset=${page * PAGE}`);
        total = Number.isFinite(j?.total) ? j.total : 0;
        loading = { done: page + 1, pages: Math.min(PAGES_MAX, Math.ceil(total / PAGE)) };
        try { onProgress(); } catch { /* a listener's */ }
        if (j?.as_of) at = j.as_of;
        const rows = Array.isArray(j?.rows) ? j.rows : [];
        if (!rows.length) break;
        for (const row of rows) {
          const id = row?.item?.item_id;
          const v = num(row?.stats?.market_value) ?? num(row?.current?.min_unit);
          if (Number.isInteger(id) && v !== null && v > 0) {
            items.set(id, Math.round(v));
            // The cheapest listing then (the AI's "buy now from" when Forever AH is slow to answer).
            const low = num(row?.current?.min_unit);
            if (low !== null && low > 0) lows.set(id, Math.round(low));
            // Its name and quality, for the addon's search (Market tab).
            const QL = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5 };
            if (typeof row.item.name === 'string' && row.item.name) {
              // Armour and weapons (classes 4 and 2): their kind, required level and item level, so the
              // addon can tell which could be upgrades (Market tab: Upgrades for sale) before loading them.
              const c = row.item.item_class_id, gear = c === 2 || c === 4;
              meta.set(id, { name: row.item.name.slice(0, 80), q: QL[row.item.quality] ?? 1,
                ...(gear ? { c, s: num(row.item.item_subclass_id) ?? 0, r: num(row.item.required_level) ?? 0, l: num(row.item.item_level) ?? 0 } : {}) });
            }
          }
        }
      }
      if (!items.size) return false;
      const t = at ? Math.floor(Date.parse(at) / 1000) : null;
      full = { key: house.key, label: house.label, at: Number.isFinite(t) ? t : null, items, meta, lows };
      fullAt = now();
      saveFull();
      log('market-full', { house: house.kind, items: items.size });
      return true;
    } catch (e) {
      lastError = String(e?.message || e).slice(0, 120);
      log('market-error', { error: lastError, full: true });
      fullAt = now() - FULL_MS + RETRY_MS; // tried again in a few minutes
      return false;
    } finally {
      fullBusy = false;
      loading = null;
      try { onProgress(); } catch { /* a listener's */ }
    }
  }
  // The deals for the addon's Market tab (the player, 2026-12-05: in game too): the top few under
  // market value and under a vendor's price, every DEALS_MS.
  let deals = null, dealsAt = 0, dealsKey = null;
  async function updateDeals() {
    if (setting() === 'off' || !house) return false;
    if (dealsKey === house.key && now() - dealsAt < DEALS_MS) return false; // a failure waits too (RETRY_MS)
    dealsAt = now();
    try {
      const out = [];
      for (const mode of ['market', 'vendor']) {
        const j = await get(`/v1/houses/${house.key}/deals?mode=${mode}`);
        for (const d of dealRows(j, mode).slice(0, DEALS_SENT[mode])) {
          out.push([d.item.id, d.unit, mode === 'vendor' ? d.vendor : d.market, d.quantity || 1, mode === 'vendor' ? 'v' : 'm', d.item.q, d.item.name]);
        }
      }
      deals = out; dealsKey = house.key;
      return true;
    } catch (e) {
      lastError = String(e?.message || e).slice(0, 120);
      log('market-error', { error: lastError, deals: true });
      if (dealsKey !== house.key) deals = null; // not another house's
      dealsAt = now() - DEALS_MS + RETRY_MS; dealsKey = house.key; // again in a few minutes, not an hour
      return false;
    }
  }

  function pricesLua() {
    const head = '-- Spellmind: auction house prices from Forever AH (forever-ah.com), for items not in your bags (loot, a\n'
      + '-- vendor\'s). Written by the Spellmind app every few hours, read at login and /reload; nil until then.\n';
    if (setting() === 'off' || !full) return `${head}SpellmindPricesData = nil\n`;
    const label = String(full.label || '').replace(/[^\w ()#,.-]/g, '').slice(0, 40);
    const ids = [...full.items.keys()].sort((a, b) => a - b);
    const lines = [];
    for (let i = 0; i < ids.length; i += 20) lines.push(ids.slice(i, i + 20).map(id => `[${id}]=${full.items.get(id)}`).join(','));
    // The cheapest listing, where it isn't the market value (the tooltip shows both).
    const lowIds = ids.filter(id => full.lows?.get(id) > 0 && full.lows.get(id) !== full.items.get(id));
    const lw = [];
    for (let i = 0; i < lowIds.length; i += 20) lw.push(lowIds.slice(i, i + 20).map(id => `[${id}]=${full.lows.get(id)}`).join(','));
    // Names (a Lua string: quotes, backslashes and control characters escaped) and qualities other than
    // common, for the Market tab's search.
    const esc = t => t.replace(/[\\"]/g, c => `\\${c}`).replace(/[\x00-\x1f]/g, ' ');
    const nm = [], ql = [];
    for (let i = 0; i < ids.length; i += 10) {
      const part = ids.slice(i, i + 10).filter(id => full.meta?.get(id));
      if (part.length) nm.push(part.map(id => `[${id}]="${esc(full.meta.get(id).name)}"`).join(','));
    }
    const odd = ids.filter(id => (full.meta?.get(id)?.q ?? 1) !== 1);
    for (let i = 0; i < odd.length; i += 20) ql.push(odd.slice(i, i + 20).map(id => `[${id}]=${full.meta.get(id).q}`).join(','));
    // Armour and weapons: { class, subclass, required level, item level }, for Upgrades for sale.
    const gr = [];
    const gearIds = ids.filter(id => full.meta?.get(id)?.c);
    for (let i = 0; i < gearIds.length; i += 10) {
      gr.push(gearIds.slice(i, i + 10).map((id) => { const m = full.meta.get(id); return `[${id}]={${m.c},${m.s},${m.r},${m.l}}`; }).join(','));
    }
    return `${head}SpellmindPricesData = { house = "${label}", at = ${full.at ?? 'nil'}, stamp = ${Math.floor(fullAt / 1000)}, items = {\n${lines.join(',\n')}\n}, low = {\n${lw.join(',\n')}\n}, names = {\n${nm.join(',\n')}\n}, quality = {\n${ql.join(',\n')}\n}, gear = {\n${gr.join(',\n')}\n} }\n`;
  }
  // ---- For the AI: the items a question names, priced (the player, 2026-12-06: "price lookup via
  // AI"). Matched here against the whole house's names (the question never leaves the app; Forever
  // AH is asked only for those items' ids, and only within LOOKUP_WAIT_MS), with the deals when the
  // question is about the market. → the game data with a "market" part, or as it was.
  const MONEYISH = /\b(auction|ah|prices?|priced|worth|costs?|sell|selling|sold|buy|buying|deals?|flip|flipping|gold|cheap|cheapest|market|value|undercut|vendor)\b/i;
  const STOP = new Set(['the', 'of', 'and', 'for', 'with', 'what', 'whats', 'worth', 'price', 'prices', 'how', 'much', 'many', 'is', 'are', 'a', 'an', 'to', 'in', 'on', 'my', 'me', 'i', 'it', 'its', 'can', 'should', 'do', 'does', 'buy', 'sell', 'cost', 'costs', 'cheapest', 'cheap', 'way', 'get', 'gold', 'ah', 'auction', 'house', 'market', 'value', 'some', 'any', 'or', 'at', 'now', 'right', 'there', 'than', 'more', 'less', 'make', 'from', 'this', 'that', 'these', 'those', 'one', 'two', 'all', 'deal', 'deals', 'item', 'items']);
  const wordsOf = t => String(t || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).map(w => w.replace(/'s$/, '').replace(/'/g, '')).filter(Boolean);
  const stem = w => (w.length > 4 && w.endsWith('es') && !w.endsWith('ses') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  // whole: only items whose whole name is in the question (one not about prices).
  function namedItems(text, whole = false) {
    if (!full?.meta?.size) return [];
    const asked = new Set(wordsOf(text).filter(w => w.length >= 3 && !STOP.has(w)).map(stem));
    if (!asked.size) return [];
    const lower = String(text).toLowerCase();
    let best = 0;
    const scored = [];
    for (const [id, m] of full.meta) {
      const nw = wordsOf(m.name).filter(w => !STOP.has(w)).map(stem);
      if (!nw.length) continue;
      const hit = nw.filter(w => asked.has(w)).length;
      if (!hit) continue;
      // The whole name in the question counts most; then the share of its words asked for.
      const all = lower.includes(m.name.toLowerCase());
      if (whole && !all) continue;
      const score = (all ? 10 : 0) + hit + (hit === nw.length ? 2 : 0);
      if (score > best) best = score;
      scored.push({ id, m, score, nw, len: nw.length });
    }
    // The best matches, and those a word short of them ("silk bolts": Bolt of Silk Cloth, and Silk
    // Cloth to compare) unless a whole name was asked for.
    const floor = best >= 10 ? best : best >= 2 ? best - 1 : best;
    // Ranked: the best match; then those sharing most of its words (seen live: "silk bolts" brought
    // Bolt of Runecloth before Silk Cloth); trade goods before gear ("mithril": the ore and the bar
    // before a blunderbuss); shorter names; dearer.
    const top = new Set(scored.filter(x => x.score === best).flatMap(x => x.nw));
    const rel = x => x.nw.filter(w => top.has(w)).length / x.len;
    return scored.filter(x => x.score >= floor && best >= 1)
      .sort((a, b) => b.score - a.score || rel(b) - rel(a) || (a.m.c ? 1 : 0) - (b.m.c ? 1 : 0) || a.len - b.len || (full.items.get(b.id) || 0) - (full.items.get(a.id) || 0))
      .slice(0, LOOKUP_ITEMS);
  }
  const gsc = (c) => {
    if (!Number.isFinite(c)) return null;
    const g = Math.floor(c / 10000), s = Math.floor((c % 10000) / 100), k = Math.round(c % 100);
    return [g ? `${g}g` : '', s ? `${s}s` : '', k || (!g && !s) ? `${k}c` : ''].filter(Boolean).join(' ');
  };
  async function forTurn(game, text) {
    const g = enrich(game);
    if (setting() === 'off' || !house || typeof text !== 'string') return g;
    const moneyish = MONEYISH.test(text);
    const named = namedItems(text, !moneyish);
    if (!named.length && !moneyish) return g;
    // The items' prices now (the cheapest listing, the trend), in one request if it's quick.
    let now = {};
    if (named.length) {
      try {
        now = await Promise.race([market(house.key, named.map(x => x.id)), new Promise(r => setTimeout(() => r({}), LOOKUP_WAIT_MS))]);
      } catch { now = {}; }
    }
    const items = named.map(({ id, m }) => {
      const p = now[id];
      const low = p?.m ?? full.lows?.get(id);
      return { name: m.name, typicalPrice: gsc(p?.v ?? full.items.get(id)), ...(low ? { buyNowFrom: gsc(low) } : {}), ...(Number.isFinite(p?.t) ? { trendPct: Math.round(p.t) } : {}),
        ...(m.r ? { reqLevel: m.r } : {}) };
    });
    const dealList = moneyish && deals && dealsKey === house.key ? deals.slice(0, 8).map(d => ({ name: d[6], price: gsc(d[1]), ...(d[4] === 'v' ? { vendorPays: gsc(d[2]) } : { worth: gsc(d[2]) }), count: d[3] })) : [];
    if (!items.length && !dealList.length) return g;
    // A question about prices: the parts it doesn't need left out, so the bags fit (seen in game,
    // 2026-12-06: "what can I buy silk for" sent no bag items, the data at its limit; 2026-12-10: still
    // some cut, so the quest log too).
    const { world, rep, talents, spells, quests, ...state } = isObj(g?.state) ? g.state : {};
    const kept = moneyish ? state : { ...state, ...(world ? { world } : {}), ...(rep ? { rep } : {}), ...(talents ? { talents } : {}), ...(spells ? { spells } : {}), ...(quests ? { quests } : {}) };
    return { ...g, state: { ...kept, market: {
      // (seen: the AI cited "wowfah.com"; the real name and address)
      house: `the player's auction house: ${house.label}. Prices from Forever AH (forever-ah.com), from Blizzard's Battle.net API`,
      note: "Auction house prices for the items the question names (matched by name: a name may match more than the player meant). buyNowFrom: what one costs to buy now, the cheapest listing (this hour, or the last few hours). typicalPrice: what it usually sells for lately (Forever AH's 14-day value): the price to sell at. A question about buying wants buyNowFrom; about selling, typicalPrice.",
      ...(items.length ? { items } : {}), ...(dealList.length ? { deals: dealList } : {}),
    } } };
  }

  return { update, table, enrich, forTurn, status, forget, updateFull, pricesLua, updateDeals };
}
