// The Market tab's Forever AH answers (core/market/browse.mjs; the player, 2026-12-05).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBrowse, CACHE_MS } from '../../core/market/browse.mjs';

const SILK = { item_id: 4306, name: 'Silk Cloth', quality: 'COMMON', item_class: 'Trade Goods', item_subclass: 'Cloth', item_level: 30, required_level: 0, sell_price: 150 };
const PAPER = { item_id: 5042, name: 'Red Ribboned Wrapping Paper', quality: 'COMMON', item_class: 'Consumable', item_subclass: 'Other', item_level: 5, sell_price: 12 };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function rig({ busyOnce = false } = {}) {
  let t = 5_000_000, busy = busyOnce;
  const asked = [];
  const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
  const fetch = async (url) => {
    asked.push(String(url));
    const u = new URL(url);
    const p = u.pathname;
    if (busy) { busy = false; return json({ error: 'server busy, try again' }); }
    if (p === '/v1/items/search') return json(u.searchParams.get('q') === 'silk' ? [SILK] : []);
    if (p === '/v1/items/4306') return json(SILK);
    if (p.endsWith('/items/4306/stats')) return json({ stats: { market_value: 208, historical_value: 205, trend_pct: -3.1, sold_per_day: 1500 } });
    if (p.endsWith('/items/4306/history')) return json({ points: [{ ts: '2026-11-30T00:00:00Z', min_unit: 170, p10_unit: 210 }, { ts: '2026-12-01T00:00:00Z', min_unit: 180, p10_unit: 220 }] });
    if (p.endsWith('/items/4306/auctions')) return json({ as_of: '2026-12-05T21:40:31Z', total_auctions: 3, total_quantity: 60, rows: [{ unit_buyout: 199 }, { unit_buyout: 160 }, { unit_buyout: 250 }] });
    if (p.endsWith('/deals')) {
      const mode = u.searchParams.get('mode');
      return json({ as_of: 'x', rows: mode === 'vendor' ? [{ item: SILK, quantity: 1, unit_buyout: 120, sell_price: 150, profit: 30 }] : [
        { item: PAPER, quantity: 10, unit_buyout: 999, buyout: 9990, market_value: 125852, sold_per_day: 0.5, discount_pct: 80 }, // little sold: a guess
        { item: PAPER, quantity: 10, unit_buyout: 999, buyout: 9990, market_value: 125852, sold_per_day: 4, discount_pct: 99 }, // 99% under: its value gone wrong
        { item: SILK, quantity: 20, unit_buyout: 150, market_value: 208, sold_per_day: 1500, discount_pct: 28, sellable_profit: 1160 },
        { item: SILK, quantity: 5, unit_buyout: 200, market_value: 208, sold_per_day: 1500, discount_pct: 4 }, // barely under
      ] });
    }
    if (p.endsWith('/shopping')) return json({ as_of: 'x', lines: [{ item: SILK, quantity: 20, best: { house_key: 3, cost: 3000, units: 20, complete: true }, houses: [{ house_key: 14, cost: 3200, units: 12, complete: false }] }] });
    if (p === '/v1/items/4306/icon') return { ok: true, status: 200, arrayBuffer: async () => JPEG };
    if (p === '/v1/items/1/icon') return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('<html>') };
    return json({ error: 'not found' }, 404);
  };
  const iconDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-icons-'));
  const b = createBrowse({ fetch, now: () => t, sleep: async (ms) => { t += ms; }, iconDir });
  return { b, asked, iconDir, tick: (ms) => { t += ms; } };
}

test('browse: a search, as the window shows it; short words ask nothing; answers kept a while', async () => {
  const r = rig();
  assert.deepEqual(await r.b.search('silk'), [{ id: 4306, name: 'Silk Cloth', q: 1, kind: 'Trade Goods · Cloth', ilvl: 30, req: null, vendor: 150 }]);
  assert.deepEqual(await r.b.search('s'), []);
  const n = r.asked.length;
  await r.b.search('silk');
  assert.equal(r.asked.length, n, 'from the cache');
  r.tick(CACHE_MS + 1);
  await r.b.search('silk');
  assert.equal(r.asked.length, n + 1, 'asked again later');
});

test('browse: an item at a house: market value, the lowest auction now, trend, history', async () => {
  const { b } = rig();
  const it = await b.item(14, 4306);
  assert.equal(it.item.name, 'Silk Cloth');
  assert.equal(it.market, 208);
  assert.equal(it.lowest, 160, 'the cheapest unit price listed');
  assert.equal(it.auctions, 3);
  assert.equal(it.quantity, 60);
  assert.deepEqual(it.history.map(p => [p.day, p.p10, p.lowest]), [['2026-11-30', 210, 170], ['2026-12-01', 220, 180]]);
  await assert.rejects(b.item(14, 'x'), /bad item/);
});

test('browse: deals under market value only for items that sell and well under; under a vendor\'s price all', async () => {
  const { b } = rig();
  const m = await b.deals(14, 'market');
  assert.deepEqual(m.rows.map(d => [d.item.name, d.unit, d.profit]), [['Silk Cloth', 150, 1160]], 'not the wrapping paper (little sold; 99% under), not 4% under');
  const v = await b.deals(14, 'vendor');
  assert.deepEqual(v.rows.map(d => [d.item.name, d.unit, d.vendor]), [['Silk Cloth', 120, 150]]);
});

test('browse: a shopping list priced at this house (not the cheapest elsewhere)', async () => {
  const { b, asked } = rig();
  const s = await b.shopping(14, [{ id: 4306, n: 20 }, { id: 'x', n: 2 }, { id: 2589, n: 0 }]);
  assert.ok(asked.some(u => u.includes('items=4306%3A20') || u.includes('items=4306:20')), asked.join('\n'));
  assert.deepEqual(s.lines.map(l => [l.item.id, l.cost, l.units, l.complete]), [[4306, 3200, 12, false]]);
  assert.equal(s.total, 3200);
  assert.equal(s.complete, false);
  assert.deepEqual(await b.shopping(14, []), { lines: [], total: 0, complete: true });
});

test('browse: icons as data: URLs, a JPEG only, kept on disk; "server busy" tried again', async () => {
  const r = rig({ busyOnce: true });
  assert.deepEqual(await r.b.search('silk').then(x => x.length), 1, 'busy once, then the answer');
  const url = await r.b.icon(4306);
  assert.equal(url, `data:image/jpeg;base64,${JPEG.toString('base64')}`);
  assert.ok(fs.existsSync(path.join(r.iconDir, '4306.jpg')));
  const n = r.asked.length;
  assert.equal(await r.b.icon(4306), url);
  assert.equal(r.asked.length, n, 'from disk');
  assert.equal(await r.b.icon(1), null, 'not a JPEG: none');
  assert.equal(await r.b.icon(-3), null);
});
