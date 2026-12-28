// Auction house prices from Forever AH (core/market/market.mjs; the player, 2026-12-05).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMarket, pricesFile, REFRESH_MS, RECHECK_MS } from '../../core/market/market.mjs';

const HOUSES = [
  { house_key: 17, region: 'us', house_id: 0, name: 'All Auction Houses', house_type: 'unified' },
  { house_key: 2, region: 'us', house_id: 110, name: 'Alliance Auction House', house_type: 'real' },
  { house_key: 3, region: 'us', house_id: 111, name: 'Alliance Auction House', house_type: 'real' },
  { house_key: 5, region: 'us', house_id: 113, name: 'Horde Auction House', house_type: 'real' },
  { house_key: 33, region: 'eu', house_id: 0, name: 'All Auction Houses', house_type: 'unified' },
];
// Each house's lowest prices (copper) by item.
const PRICES = {
  17: { 2589: 30, 4306: 1600, 3719: 1125 },
  2: { 2589: 100, 4306: 4000, 3719: 3000 }, // far from the scan
  3: { 2589: 28, 4306: 1550, 3719: 1100 }, // the player's own: close to their scan
  5: { 2589: 31, 4306: 1700, 3719: 1150 },
};
function rig({ setting = 'auto', file = null } = {}) {
  let t = 1_000_000;
  const asked = [];
  const fetch = async (url) => {
    asked.push(String(url));
    const u = new URL(url);
    const json = (o) => ({ ok: true, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    const m = u.pathname.match(/^\/v1\/houses\/(\d+)\/market$/);
    if (m) {
      const ids = u.searchParams.get('ids').split(',').map(Number);
      const p = PRICES[m[1]] || {};
      return json({ as_of: '2026-12-05T20:00:00Z', rows: ids.filter(id => p[id]).map(id => ({ item: { item_id: id }, current: { min_unit: p[id] }, stats: { market_value: p[id] + 100, sold_per_day: 12.34, trend_pct: 1 } })) });
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const mk = createMarket({ fetch, file, now: () => t, setting: () => setting, sleep: async (ms) => { t += ms; } });
  return { mk, asked, tick: (ms) => { t += ms; } };
}
const game = (items, char = { faction: 'Alliance', region: 1 }) => ({ state: { char, bags: { items } } });
const BAGS = [
  { id: 2589, name: 'Linen Cloth', q: 1, n: 20 },
  { id: 4306, name: 'Silk Cloth', q: 1, n: 5 },
  { id: 3719, name: "Hillman's Cloak", q: 2, n: 1 },
  { id: 9999, name: 'Bound Thing', q: 2, n: 1, bound: true },
];

test('market: no scan to go by, the region\'s pool ("all US houses"); the bags\' items priced, soulbound left out', async () => {
  const r = rig();
  assert.equal(await r.mk.update(game(BAGS)), true);
  const t = r.mk.table();
  assert.equal(t.house, 'all US houses');
  assert.equal(t.at, Date.parse('2026-12-05T20:00:00Z') / 1000);
  assert.deepEqual(t.items.map(x => x[0]).sort(), [2589, 3719, 4306]);
  assert.deepEqual(t.items.find(x => x[0] === 4306), [4306, 1600, 1700]);
  assert.ok(!r.asked.some(u => u.includes('9999')), 'the soulbound one isn\'t asked for');
  // Within the hour: not asked again.
  const n = r.asked.length;
  assert.equal(await r.mk.update(game(BAGS)), false);
  assert.equal(r.asked.length, n);
  r.tick(REFRESH_MS + 1);
  assert.equal(await r.mk.update(game(BAGS)), true, 'an hour on: again');
});

test('market: the player\'s own house found from Auctionator\'s scan, among their faction\'s, and kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-market-'));
  const file = path.join(dir, 'market.json');
  const scanned = BAGS.map(it => ({ ...it, scan: { 2589: 27, 4306: 1500, 3719: 1080 }[it.id] }));
  const r = rig({ file });
  await r.mk.update(game(scanned));
  assert.equal(r.mk.table().house, 'your house (#111)');
  assert.deepEqual(r.mk.table().items.find(x => x[0] === 4306).slice(0, 2), [4306, 1550], 'its prices');
  assert.ok(!r.asked.some(u => u.includes('/houses/5/')), 'not the other faction\'s');
  // Kept for next time.
  const again = rig({ file });
  await again.mk.update(game(BAGS));
  assert.equal(again.mk.table().house, 'your house (#111)');
});

test('market: no clear match, the pool still; picked by hand, that house; off, nothing', async () => {
  // A scan close to both Alliance houses' prices: no clear winner.
  const PR = { ...PRICES };
  PRICES[2] = { ...PRICES[3] };
  try {
    const r = rig();
    await r.mk.update(game(BAGS.map(it => ({ ...it, scan: { 2589: 27, 4306: 1500, 3719: 1080 }[it.id] }))));
    assert.equal(r.mk.table().house, 'all US houses');
  } finally { Object.assign(PRICES, PR); }
  const picked = rig({ setting: 2 });
  await picked.mk.update(game(BAGS));
  assert.equal(picked.mk.table().house, 'Alliance Auction House (#110)');
  const off = rig({ setting: 'off' });
  assert.equal(await off.mk.update(game(BAGS)), false);
  assert.deepEqual(off.mk.table(), { off: true }, 'the addon drops what it kept');
  assert.equal(off.asked.length, 0, 'nothing asked');
  // Europe: its own pool.
  const eu = rig();
  await eu.mk.update(game(BAGS, { faction: 'Horde', region: 3 }));
  assert.equal(eu.mk.table().house, 'all EU houses');
});

test('market: the AI sees each bag item\'s prices and which house', async () => {
  const r = rig();
  await r.mk.update(game(BAGS));
  const g = r.mk.enrich(game(BAGS));
  const silk = g.state.bags.items.find(x => x.id === 4306);
  assert.deepEqual(silk.ah, { lowest: 1600, market: 1700 });
  assert.equal(g.state.bags.ahHouse, 'all US houses, from Forever AH');
  assert.equal(g.state.bags.items.find(x => x.id === 9999).ah, undefined);
});

test('market: the window\'s choices (the pool and the faction\'s houses), and finding the house again', async () => {
  const r = rig();
  assert.deepEqual(r.mk.status().choices, [], 'before the game is seen: none');
  const scanned = BAGS.map(it => ({ ...it, scan: { 2589: 27, 4306: 1500, 3719: 1080 }[it.id] }));
  await r.mk.update(game(scanned));
  assert.deepEqual(r.mk.status().choices.map(c => c.label), ['All US houses', 'Alliance Auction House (#110)', 'Alliance Auction House (#111)']);
  assert.equal(r.mk.status().house.kind, 'found');
  r.mk.forget();
  assert.equal(r.mk.table(), null, 'the found house dropped');
  await r.mk.update(game(BAGS));
  assert.equal(r.mk.table().house, 'all US houses', 'tried again: no scan now, the pool');
});

test('market: the auction house setting, checked', async () => {
  const { applyAuctionHouse, auctionHouse } = await import('../../core/app/settings.mjs');
  assert.deepEqual(applyAuctionHouse({ ahHouse: 3, x: 1 }, 'auto'), { ok: true, cfg: { x: 1 } });
  assert.deepEqual(applyAuctionHouse({}, 3).cfg, { ahHouse: 3 });
  assert.equal(applyAuctionHouse({}, 'off').cfg.ahHouse, 'off');
  for (const bad of ['3', -1, 1.5, 'mine', null]) assert.equal(applyAuctionHouse({}, bad).ok, false, String(bad));
  assert.equal(auctionHouse({}), 'auto');
  assert.equal(auctionHouse({ ahHouse: 'all' }), 'all');
});

test('market: the whole house, page by page, into Prices.lua (loot and the rest); "server busy" tried again; every few hours', async () => {
  const { FULL_MS, PAGE } = await import('../../core/market/market.mjs');
  let t = 1_000_000, busy = 1;
  const asked = [];
  const total = PAGE + 3;
  const fetch = async (url) => {
    asked.push(String(url));
    const u = new URL(url);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    if (u.searchParams.get('offset') !== null) {
      if (busy-- > 0) return json({ error: 'server busy, try again' });
      const off = Number(u.searchParams.get('offset'));
      const NAMED = { 0: { name: 'Silk "Cloth" \\ x', quality: 'COMMON' }, 1: { name: 'Mithril Bar', quality: 'UNCOMMON', item_class_id: 4, item_subclass_id: 2, required_level: 25, item_level: 30 } };
      const rows = [];
      for (let i = off; i < Math.min(total, off + PAGE); i++) rows.push({ item: { item_id: 1000 + i, ...NAMED[i] }, current: { min_unit: 50 }, stats: { market_value: i === 0 ? null : 70 } });
      return json({ as_of: '2026-12-05T20:00:00Z', total, rows });
    }
    return json({ as_of: '2026-12-05T20:00:00Z', rows: [] });
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-full-')), 'market.json');
  const mk = createMarket({ fetch, file, now: () => t, sleep: async (ms) => { t += ms; } });
  assert.match(mk.pricesLua(), /SpellmindPricesData = nil/, 'none yet');
  assert.equal(await mk.updateFull(), false, 'no house yet');
  await mk.update(game(BAGS));
  assert.equal(await mk.updateFull(), true);
  const lua = mk.pricesLua();
  assert.match(lua, /SpellmindPricesData = \{ house = "all US houses", at = \d+, stamp = \d+, items = \{/);
  assert.match(lua, /\[1000\]=50,\[1001\]=70/, 'the market value, else the lowest');
  assert.match(lua, /\[1202\]=70\n\}, low/, 'all pages');
  assert.ok(lua.includes('names = {\n[1000]="Silk \\"Cloth\\" \\\\ x",[1001]="Mithril Bar"\n}'), 'names, escaped');
  assert.ok(lua.includes('quality = {\n[1001]=2\n}'), 'qualities other than common');
  assert.ok(lua.includes('gear = {\n[1001]={4,2,25,30}\n}'), 'armour and weapons: class, subclass, required level, item level');
  assert.match(lua, /low = \{\n\[1001\]=50,\[1002\]=50,/, 'the cheapest listing beside the market value');
  assert.doesNotMatch(lua, /low = \{\n\[1000\]/, 'not where it\'s the same');
  // It parses as Lua, and reads back.
  const { lauxlib, lualib, lua: L, to_luastring } = (await import('fengari')).default;
  const st = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(st);
  assert.equal(lauxlib.luaL_dostring(st, to_luastring(`${lua}\nreturn SpellmindPricesData.names[1000] .. "|" .. SpellmindPricesData.items[1202] .. "|" .. SpellmindPricesData.low[1202]`)), 0);
  assert.equal(L.lua_tojsstring(st, -1), 'Silk "Cloth" \\ x|70|50');
  assert.equal(asked.filter(u => u.includes('offset=')).length, 3, 'two pages, one asked twice (busy)');
  assert.equal(await mk.updateFull(), false, 'not again soon');
  // A restart within the hours: Prices.lua from what was kept on disk, Forever AH not asked.
  const n = asked.filter(u => u.includes('offset=')).length;
  const again = createMarket({ fetch, file, now: () => t, sleep: async (ms) => { t += ms; } });
  await again.update(game(BAGS));
  assert.equal(await again.updateFull(), true, 'written from disk');
  assert.equal(asked.filter(u => u.includes('offset=')).length, n, 'no page asked');
  assert.equal(again.pricesLua(), lua, 'the same file');
  assert.equal(await again.updateFull(), false);
  t += FULL_MS + 1;
  assert.equal(await mk.updateFull(), true, 'a few hours on: again');
});

test('market: the top deals for the addon\'s Market tab, in the slot\'s table, hourly', async () => {
  const { DEALS_MS } = await import('../../core/market/market.mjs');
  let t = 1_000_000;
  const asked = [];
  const SILK = { item_id: 4306, name: 'Silk Cloth', quality: 'COMMON' };
  const fetch = async (url) => {
    asked.push(String(url));
    const u = new URL(url);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    if (u.pathname.endsWith('/deals')) {
      return json(u.searchParams.get('mode') === 'vendor'
        ? { rows: [{ item: { item_id: 14047, name: 'Runecloth', quality: 'COMMON' }, quantity: 1, unit_buyout: 302, sell_price: 400 }] }
        : { rows: [{ item: SILK, quantity: 20, unit_buyout: 150, market_value: 208, sold_per_day: 100, discount_pct: 28 }, { item: SILK, quantity: 1, unit_buyout: 1, market_value: 999, sold_per_day: 100, discount_pct: 99 }] });
    }
    return json({ rows: [] });
  };
  const mk = createMarket({ fetch, now: () => t, sleep: async (ms) => { t += ms; } });
  assert.equal(await mk.updateDeals(), false, 'no house yet');
  await mk.update(game(BAGS));
  assert.equal(await mk.updateDeals(), true);
  assert.deepEqual(mk.table().deals, [[4306, 150, 208, 20, 'm', 1, 'Silk Cloth'], [14047, 302, 400, 1, 'v', 1, 'Runecloth']], 'the 99% one left out');
  assert.equal(await mk.updateDeals(), false, 'not again within the hour');
  t += DEALS_MS + 1;
  assert.equal(await mk.updateDeals(), true);
});

test('market: deals that failed (Forever AH busy) are asked again in a few minutes, not an hour', async () => {
  const { RETRY_MS } = await import('../../core/market/market.mjs');
  let t = 1_000_000, down = true;
  const fetch = async (url) => {
    const u = new URL(url);
    const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    if (u.pathname.endsWith('/deals')) return down ? json({}, 503) : json({ rows: [] });
    return json({ rows: [] });
  };
  const mk = createMarket({ fetch, now: () => t, sleep: async (ms) => { t += ms; } });
  await mk.update(game(BAGS));
  assert.equal(await mk.updateDeals(), false, '503 every try');
  down = false;
  assert.equal(await mk.updateDeals(), false, 'not at once');
  t += RETRY_MS + 1;
  assert.equal(await mk.updateDeals(), true, 'a few minutes on');
});

test('market: the whole house\'s download tells its progress, in the slot\'s table, then the stamp of the Prices.lua written', async () => {
  let t = 1_000_000;
  const seen = [];
  const fetch = async (url) => {
    const u = new URL(url);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    if (u.searchParams.get('offset') !== null) {
      seen.push(mk.table().full);
      const off = Number(u.searchParams.get('offset'));
      return json({ total: 250, rows: [{ item: { item_id: 5000 + off }, current: { min_unit: 10 }, stats: { market_value: 12 } }] });
    }
    return json({ rows: [] });
  };
  let rings = 0;
  const mk = createMarket({ fetch, now: () => t, sleep: async (ms) => { t += ms; }, onProgress: () => { rings += 1; } });
  await mk.update(game(BAGS));
  assert.equal(mk.table().full, undefined, 'nothing yet');
  assert.equal(await mk.updateFull(), true);
  assert.deepEqual(seen, [{ loading: [0, 0] }, { loading: [1, 2] }], 'how far, as each page is asked');
  assert.deepEqual(mk.table().full, { stamp: Math.floor(t / 1000) });
  assert.match(mk.pricesLua(), new RegExp(`stamp = ${Math.floor(t / 1000)}, items`));
  assert.equal(rings, 4, 'the start, each page, the end');
});

test('market: a question\'s items priced for the AI (matched in the app; only their ids asked of Forever AH), with the deals when it\'s about prices', async () => {
  let t = 1_000_000;
  const asked = [];
  const NAMES = { 4306: 'Silk Cloth', 4305: 'Bolt of Silk Cloth', 3858: 'Mithril Ore', 3860: 'Mithril Bar', 7908: 'Mithril Coif', 7005: 'Skinning Knife' };
  const fetch = async (url) => {
    asked.push(String(url));
    const u = new URL(url);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    if (u.searchParams.get('offset') !== null) {
      return json({ total: 6, rows: Object.entries(NAMES).map(([id, name]) => ({ item: { item_id: Number(id), name, quality: 'COMMON' }, current: { min_unit: 100 }, stats: { market_value: Number(id) } })) });
    }
    if (u.pathname.endsWith('/deals')) return json({ rows: u.searchParams.get('mode') === 'market' ? [{ item: { item_id: 4306, name: 'Silk Cloth' }, quantity: 20, unit_buyout: 150, market_value: 208, sold_per_day: 9, discount_pct: 28 }] : [] });
    const ids = u.searchParams.get('ids');
    if (ids && slow) return new Promise(() => {}); // never answers
    if (ids) return json({ rows: ids.split(',').map(Number).map(id => ({ item: { item_id: id }, current: { min_unit: 90 }, stats: { market_value: id + 1, trend_pct: -3.4 } })) });
    return json({ rows: [] });
  };
  let slow = false;
  const mk = createMarket({ fetch, now: () => t, sleep: async (ms) => { t += ms; } });
  await mk.update(game(BAGS));
  await mk.updateFull();
  await mk.updateDeals();
  const ask = async (q) => (await mk.forTurn(game(BAGS), q)).state.market;
  const names = m => (m?.items || []).map(i => i.name);
  assert.deepEqual(names(await ask("what's mithril worth?")).sort(), ['Mithril Bar', 'Mithril Coif', 'Mithril Ore']);
  assert.deepEqual(names(await ask('cheapest way to get 20 silk bolts?')), ['Bolt of Silk Cloth', 'Silk Cloth'], 'the bolts, and the cloth to compare');
  const silk = await ask('Is Silk Cloth worth selling?');
  assert.deepEqual(names(silk), ['Silk Cloth'], 'the whole name: that one');
  assert.deepEqual(silk.items[0], { name: 'Silk Cloth', typicalPrice: '43s 7c', buyNowFrom: '90c', trendPct: -3 }, 'its prices now, in gold, silver and copper');
  assert.match(silk.house, /forever-ah\.com/, 'the real source, by name and address');
  assert.match(silk.note, /buying wants buyNowFrom/);
  // A price question leaves out what it doesn't need, so the bags fit.
  const full = (await mk.forTurn({ state: { char: {}, bags: { items: [] }, world: { npcs: [] }, rep: {}, talents: {}, spells: {}, quests: {} } }, 'what can I buy silk for?')).state;
  assert.deepEqual(Object.keys(full).sort(), ['bags', 'char', 'market']);
  // Forever AH slow: the cheapest listing from the last download.
  slow = true;
  const late = await ask('what can I buy Silk Cloth for?');
  slow = false;
  assert.deepEqual(late.items[0], { name: 'Silk Cloth', typicalPrice: '43s 6c', buyNowFrom: '1s' }, 'the download\'s: its market value and cheapest listing');
  assert.deepEqual(silk.deals, [{ name: 'Silk Cloth', price: '1s 50c', worth: '2s 8c', count: 20 }]);
  assert.match(silk.house, /Forever AH/);
  assert.ok(!asked.some(u => /silk|worth|selling/i.test(u)), 'the question never leaves the app');
  assert.equal((await mk.forTurn(game(BAGS), 'how do I level skinning?')).state.market, undefined, 'not about prices, no whole name: nothing');
  assert.deepEqual(names(await ask('where do I train with a Skinning Knife?')), ['Skinning Knife'], 'a whole name: that one');
});

test('market: a request that never answers ends in a timeout, so it can\'t hold the queue', async () => {
  const { within } = await import('../../core/market/market.mjs');
  let aborted = false;
  await assert.rejects(within(20, signal => new Promise(() => { signal?.addEventListener('abort', () => { aborted = true; }); })), /timeout/);
  assert.equal(aborted, true, 'the request itself aborted');
  assert.equal(await within(1000, async () => 7), 7);
});

test('market: an older saved price list (no cheapest listings) is used while a fresh one is downloaded a few minutes on', async () => {
  const { RETRY_MS } = await import('../../core/market/market.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-v2-'));
  const file = path.join(dir, 'market.json');
  let t = 5_000_000;
  fs.writeFileSync(path.join(dir, 'market-full.json'), JSON.stringify({ v: 2, key: 17, label: 'all US houses', at: 1, fetchedAt: t - 1000, items: [[4306, 208]], meta: [[4306, 'Silk Cloth', 1]] }));
  const pages = [];
  const fetch = async (url) => {
    const u = new URL(url);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.pathname === '/v1/houses') return json(HOUSES);
    if (u.searchParams.get('offset') !== null) { pages.push(url); return json({ total: 1, rows: [{ item: { item_id: 4306, name: 'Silk Cloth' }, current: { min_unit: 150 }, stats: { market_value: 210 } }] }); }
    return json({ rows: [] });
  };
  const mk = createMarket({ fetch, file, now: () => t, sleep: async (ms) => { t += ms; } });
  await mk.update(game(BAGS));
  assert.equal(await mk.updateFull(), true, 'the old one, at once');
  assert.match(mk.pricesLua(), /\[4306\]=208/);
  assert.equal(pages.length, 0);
  assert.equal(await mk.updateFull(), false);
  t += RETRY_MS + 1;
  assert.equal(await mk.updateFull(), true, 'downloaded again soon');
  assert.equal(pages.length, 1);
});

test('market: Prices.lua put back empty by an addon update (CurseForge\'s) is written again; one never written is left alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spellmind-prices-'));
  const file = path.join(dir, 'Prices.lua');
  const logged = [];
  const p = pricesFile(file, { log: (k) => logged.push(k) });
  fs.writeFileSync(file, 'SpellmindPricesData = nil\n');
  let made = 0;
  const make = () => { made++; return 'SpellmindPricesData = { stamp = 2 }\n'; };
  assert.equal(p.keep(make), false, 'not written by this app yet: the addon\'s own');
  assert.equal(p.write('SpellmindPricesData = { stamp = 1 }\n'), true);
  assert.equal(p.keep(make), false, 'as written');
  assert.equal(made, 0, 'nothing made while the file is as written');
  // The update: the zip's empty one.
  fs.writeFileSync(file, '-- Spellmind\nSpellmindPricesData = nil\n');
  assert.equal(p.keep(make), true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'SpellmindPricesData = { stamp = 2 }\n');
  assert.deepEqual(logged, ['market-rewrite']);
  assert.equal(p.keep(make), false, 'once');
  // Gone (the addon folder removed and installed again): written again too; no folder, nothing written.
  fs.rmSync(file);
  assert.equal(p.keep(make), true);
  assert.ok(fs.existsSync(file));
  assert.equal(pricesFile(path.join(dir, 'none', 'Prices.lua')).write('x'), false);
  assert.deepEqual(fs.readdirSync(dir), ['Prices.lua'], 'no temporary file left');
});

test('market: a found house is checked again against newer scans, and another that clearly fits better takes its place (seen 2026-12-28: one found on Dec 5 was wrong for three weeks)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-market-'));
  const file = path.join(dir, 'market.json');
  // Found long ago, wrongly: #110 (house 2), no check since.
  fs.writeFileSync(file, JSON.stringify({ found: { 'us:Alliance': { key: 2, at: 1 } }, tried: {} }));
  const r = rig({ file });
  await r.mk.update(game(BAGS));
  assert.equal(r.mk.table().house, 'your house (#110)', 'no scans to go by: kept');
  // Two bag items scanned, and the addon's fresh scans of other items (bags.scans): enough to compare.
  const g = { state: { char: { faction: 'Alliance', region: 1 }, bags: { items: BAGS.map(it => ({ ...it, scan: { 2589: 27, 4306: 1500 }[it.id] })), scans: [[3719, 1080], [4306, 9], ['x', 1]] } } };
  await r.mk.update(g);
  assert.equal(r.mk.table().house, 'your house (#111)', 'moved to the house the scans fit');
  assert.deepEqual(r.mk.table().items.find(x => x[0] === 4306).slice(0, 2), [4306, 1550], 'its prices, asked again');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).found['us:Alliance'].key, 3, 'kept');
  // The same scans again: not checked again (no house asked).
  const n = r.asked.length;
  r.tick(RECHECK_MS + 1);
  await r.mk.update(g);
  assert.equal(r.asked.filter(u => /ids=/.test(u)).length, r.asked.slice(0, n).filter(u => /ids=/.test(u)).length, 'nothing asked for the same scans');
  // New scans within the half hour: not yet; after it, checked, and the house that still fits stays.
  const g2 = { state: { ...g.state, bags: { ...g.state.bags, scans: [[3719, 1090]] } } };
  await r.mk.update(g2);
  const before = r.asked.length;
  r.tick(RECHECK_MS + 1);
  await r.mk.update(g2);
  assert.ok(r.asked.length > before, 'checked again');
  assert.equal(r.mk.table().house, 'your house (#111)');
});

test('market: the scans aren\'t for the AI', async () => {
  const r = rig({ setting: 'off' });
  const g = r.mk.enrich({ state: { char: {}, bags: { items: BAGS, scans: [[3719, 1080]] } } });
  assert.equal('scans' in g.state.bags, false);
  assert.equal(g.state.bags.items.length, BAGS.length);
});
