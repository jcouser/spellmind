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
  assert.deepEqual(heads, ['Upgrades for sale', 'Shopping list', 'Deals', 'Your bags'], 'no Search section without words');
  assert.ok(d.some(x => /a version that sends gear/.test(x.text || '')), 'an older Prices.lua: no gear to weigh');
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

test('Market tab: upgrades for sale, weighed against your gear (empty hands, a sword above your gold, a mace you can\'t use, plate a rogue can\'t wear, boots for level 17)', () => {
  const vm = newVM().login().advance(9);
  vm.run(`
    STUB.items[8020] = { "Swift Boots", 2, 20, 17, "Armor", "Leather", 1, "INVTYPE_FEET", 132535, 400, 4, 2 }
    STUB.itemStats[8020] = { ITEM_MOD_AGILITY_SHORT = 6, RESISTANCE0_NAME = 60 }
    STUB.tooltips[STUB.ItemLink(8020)] = { "Swift Boots", { "Requires Level 17", red = "left" } }
    STUB.items[8021] = { "Iron Greaves", 2, 20, 14, "Armor", "Plate", 1, "INVTYPE_FEET", 132535, 400, 4, 4 }
    SpellmindPricesData = { house = "your house (#123)", at = 2,
      items = { [7001] = 5000, [7003] = 3000, [2140] = 20000, [7002] = 100, [8020] = 6000, [8021] = 100 },
      names = { [7001] = "Ironband's Gloves", [7003] = "Idol Cloak", [2140] = "Fine Longsword", [7002] = "Trogg Mace", [8020] = "Swift Boots", [8021] = "Iron Greaves" },
      quality = {},
      gear = { [7001] = { 4, 2, 13, 18 }, [7003] = { 4, 1, 13, 18 }, [2140] = { 2, 7, 14, 19 }, [7002] = { 2, 4, 13, 18 }, [8020] = { 4, 2, 17, 20 }, [8021] = { 4, 4, 14, 20 } } }`);
  assert.deepEqual(Object.values(vm.json('NS.Gold.UpgradeCandidates()')).sort(), [2140, 7001, 7002, 7003, 8020], 'not the plate');
  vm.run('NS.Panel.Show("market")');
  let d = list(vm, 'SpellmindPanel.drawn');
  assert.ok(d.some(x => /Weighing 5 items on the auction house/.test(x.text || '')), 'weighing first');
  vm.advance(3);
  d = list(vm, 'SpellmindPanel.drawn');
  const at = d.findIndex(x => x.text === 'Upgrades for sale');
  const rows = d.slice(at + 1).filter(x => x.kind === 'item').slice(0, 6);
  const names = rows.map(x => plain(x.text));
  assert.ok(names.includes("Ironband's Gloves"), names.join(', '));
  assert.match(plain(rows.find(x => /Gloves/.test(x.text)).sub), /^Hands: fills an empty slot/);
  const boots = rows.find(x => /Swift Boots/.test(x.text));
  assert.ok(boots, 'a level ahead counts');
  assert.match(plain(boots.sub), /\(level 17\)$/);
  assert.ok(!names.includes('Trogg Mace'), 'no Maces skill');
  assert.ok(!names.includes('Fine Longsword'), 'above your gold');
  assert.ok(d.some(x => /1 more cost more than you have/.test(x.text || '')));
  // Kept until something changes; a new piece of gear weighs again.
  vm.run('NS.Panel.Show("market")');
  assert.ok(!list(vm, 'SpellmindPanel.drawn').some(x => /Weighing/.test(x.text || '')), 'kept');
  vm.run('STUB.FireEvent("PLAYER_EQUIPMENT_CHANGED", 10, true); NS.Panel.Show("market")');
  assert.ok(list(vm, 'SpellmindPanel.drawn').some(x => /Weighing/.test(x.text || '')), 'weighed again');
});

test('Market tab: a slot without deals (the app just started, Forever AH busy) keeps the last ones', () => {
  const vm = session();
  vm.run('NS.Gold.TakePrices({ house = "your house (#123)", at = 2, items = { { 2318, 200, 260 } } })');
  assert.equal(vm.json('#NS.Gold.Deals()'), 2, 'kept');
  vm.run('NS.Gold.TakePrices({ house = "your house (#123)", at = 3, items = {}, deals = {} })');
  assert.equal(vm.json('#NS.Gold.Deals()'), 0, 'an empty list is the app\'s answer: none now');
});

test('Market tab: the app\'s download of the whole house as a bar, page by page; then new prices ready, with Reload now, until a /reload reads them', () => {
  const vm = session();
  const said = () => list(vm, 'SpellmindPanel.drawn').map(x => `${x.kind}: ${plain(x.text)}`);
  vm.run('NS.Gold.TakePrices({ house = "h", items = {}, full = { loading = { 12, 31 } } })');
  vm.run('NS.Panel.Show("market")');
  assert.ok(said().includes('progress: Downloading auction house prices: 12 of 31 pages'), said().join(' | '));
  assert.equal(vm.evaluate('tostring(SpellmindPanel.rows[2].bar.fill.shown ~= false)'), 'true', 'filled part way');
  vm.run('NS.Gold.TakePrices({ house = "h", items = {}, full = { loading = { 0, 0 } } })');
  vm.run('NS.Panel.Show("market")');
  assert.ok(said().includes('progress: Downloading auction house prices: starting…'));
  vm.run('NS.Gold.TakePrices({ house = "h", items = {}, full = { stamp = 1765000000 } })');
  vm.run('NS.Panel.Show("market")');
  assert.ok(said().includes('item: New auction house prices are ready'), 'not the ones the game read');
  vm.run('SpellmindPricesData.stamp = 1765000000; NS.Panel.Show("market")');
  assert.ok(!said().some(t => /are ready|Downloading/.test(t)), 'read: nothing to say');
});
