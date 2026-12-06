// The addon's Market tab (Panel.lua Tabs.market, Gold.lua; the player, 2026-12-05: "in the addon").
import test from 'node:test';
import assert from 'node:assert/strict';
import { newVM } from '../helpers/addon-vm.mjs';

const list = (vm, expr) => { const v = vm.json(expr); return Array.isArray(v) ? v : Object.values(v || {}); };
const plain = t => String(t || '').replace(/\|c\w{8}|\|r/g, '');
const session = () => {
  const vm = newVM().login().advance(9);
  // The app's whole house (Prices.lua) and the slot's prices with its deals.
  vm.run(`SpellmindPricesData = { house = "your house (#123)", at = 1, items = { [4306] = 205, [4305] = 1500, [2318] = 999, [2589] = 30 },
      names = { [4306] = "Silk Cloth", [4305] = "Bolt of Silk Cloth", [2318] = "Light Leather", [2589] = "Linen Cloth" }, quality = {} }
    NS.Gold.TakePrices({ house = "your house (#123)", at = 1, items = { { 2318, 200, 260 }, { 2589, 25, 30 } },
      deals = { { 4306, 150, 208, 20, "m", 1, "Silk Cloth" }, { 14047, 302, 400, 1, "v", 1, "Runecloth" } } })`);
  return vm;
};
const drawn = (vm) => { vm.run('NS.Panel.Show("market")'); return list(vm, 'SpellmindPanel.drawn'); };

test('Market tab: a search box, the shopping list, the app\'s deals, the bags at market value', () => {
  const vm = session();
  const d = drawn(vm);
  assert.equal(d[0].kind, 'search');
  const heads = d.filter(x => x.kind === 'head').map(x => x.text);
  assert.deepEqual(heads, ['Shopping list', 'Deals', 'Your bags'], 'no Search section without words');
  const silk = d.find(x => plain(x.text) === 'Silk Cloth');
  assert.match(plain(silk.right), /^1s 50c each, 20$/, 'the deal: 1s 50c');
  assert.match(plain(silk.sub), /worth 2s 8c · 28% under/);
  assert.ok(d.some(x => x.text === 'Under what a vendor pays'));
  assert.ok(d.some(x => plain(x.text) === 'Runecloth'));
  // The bags: 20 Light Leather at its market 2s 60c (the slot's) first, then Linen.
  const bags = d.slice(d.findIndex(x => x.text === 'Your bags'));
  assert.match(plain(bags[1].text), /Worth about 56s 20c/, '52s of leather, 14 Linen at 30c');
  assert.equal(plain(bags[2].text), 'Light Leather');
  assert.match(plain(bags[2].sub), /20 × 2s 60c/);
  assert.match(plain(d[d.length - 1].text), /Forever AH, your house \(#123\)/);
});

test('Market tab: search by name, any order of words, a name starting with them first; + List adds to the shopping list, kept', () => {
  const vm = session();
  vm.run('NS.Panel.marketQuery = "silk"');
  let d = drawn(vm);
  const at = d.findIndex(x => x.text === 'Search');
  assert.ok(at > 0);
  assert.deepEqual(d.slice(at + 1, at + 3).map(x => plain(x.text)), ['Silk Cloth', 'Bolt of Silk Cloth'], 'starting with it first');
  assert.equal(plain(d[at + 1].right), '2s 5c', 'its market value');
  vm.run('NS.Panel.marketQuery = "cloth bolt"');
  d = drawn(vm);
  assert.deepEqual(d.filter(x => x.kind === 'item' && /Bolt/.test(x.text || '')).length, 1);
  assert.equal(vm.json('#NS.Gold.Search("zz")'), 0);
  // + List, twice, and right-click for 10.
  vm.run('NS.Gold.ShopAdd(4305); NS.Gold.ShopAdd(4305); NS.Gold.ShopAdd(4306, 10)');
  vm.run('NS.Panel.marketQuery = ""');
  d = drawn(vm);
  const shop = d.slice(d.findIndex(x => x.text === 'Shopping list') + 1);
  assert.equal(plain(shop[0].text), 'Bolt of Silk Cloth');
  assert.match(plain(shop[0].sub), /^2 × 15s$/);
  assert.equal(plain(shop[0].right), '30s');
  assert.match(plain(shop[2].text), /About 50s 50c at market value/, '2 bolts at 15s, 10 silk at 2s 5c');
  vm.run('NS.Gold.ShopSet(4305, 0)');
  assert.equal(vm.json('#SpellmindDB.shopList'), 1, 'taken off; kept in SpellmindDB');
});

test('Market tab: without the app\'s house prices, the search says what it needs', () => {
  const vm = newVM().login().advance(9);
  vm.run('NS.Panel.marketQuery = "silk"');
  const d = drawn(vm);
  assert.ok(d.some(x => /Search needs the auction house's prices from the Spellmind app/.test(x.text || '')));
  assert.ok(d.some(x => /looks for deals every hour/.test(x.text || '')));
});
