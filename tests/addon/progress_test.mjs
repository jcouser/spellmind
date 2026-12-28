// Milestone 14 (docs/milestone-14.md): the Professions and Gold tabs say what to do next, not what the
// game already shows. Professions: the next rank (train now, or at what skill and level), recipes worth
// crafting for a skill-up with how many the bags make, and the bags' materials. Gold: income this
// session and today, costs coming up, and what the bags would fetch (vendor, and Auctionator's prices).
import test from 'node:test';
import assert from 'node:assert/strict';
import { newVM } from '../helpers/addon-vm.mjs';

const list = (vm, expr) => { const v = vm.json(expr); return Array.isArray(v) ? v : Object.values(v || {}); };
const session = () => newVM().login().advance(9);
const drawn = (vm, tab) => { vm.run(`NS.Panel.Show("${tab}")`); return list(vm, 'SpellmindPanel.drawn'); };

// The Leatherworking window: Light Armor Kit orange (4 Light Leather), Handstitched Leather Boots
// yellow (2 Light Leather, 3 Ruined Leather Scraps), a yellow belt needing thread you don't have, a
// grey one left out.
const LW = `C_TradeSkillUI = {
  GetBaseProfessionInfo = function() return { professionName = "Leatherworking", skillLevel = 61 } end,
  GetAllRecipeIDs = function() return { 2152, 2149, 3753, 9058 } end,
  GetRecipeInfo = function(id) return ({
    [2152] = { name = "Light Armor Kit", learned = true, relativeDifficulty = 0 },
    [2149] = { name = "Handstitched Leather Boots", learned = true, relativeDifficulty = 1 },
    [3753] = { name = "Handstitched Leather Belt", learned = true, relativeDifficulty = 1 },
    [9058] = { name = "Handstitched Leather Cloak", learned = true, relativeDifficulty = 3 } })[id] end,
  GetRecipeSchematic = function(id) return ({
    [2152] = { reagentSlotSchematics = { { quantityRequired = 4, reagents = { { itemID = 2318 } } } } },
    [2149] = { reagentSlotSchematics = { { quantityRequired = 2, reagents = { { itemID = 2318 } } }, { quantityRequired = 3, reagents = { { itemID = 2934 } } } } },
    [3753] = { reagentSlotSchematics = { { quantityRequired = 6, reagents = { { itemID = 2318 } } }, { quantityRequired = 1, reagents = { { itemID = 2320 } } } } },
    [9058] = { reagentSlotSchematics = { { quantityRequired = 2, reagents = { { itemID = 2318 } } } } } })[id] end,
}; STUB.FireEvent("TRADE_SKILL_SHOW")`;

test('Professions: the next rank, train now when skill and level allow; before its window is read, a crafting one says to open it', () => {
  const vm = session();
  const d = drawn(vm, 'professions');
  const lw = d.find(x => x.text === 'Leatherworking');
  assert.match(lw.sub, /Train Journeyman now/, '61 of 75, level 15: skill 50 and level 10 are met');
  assert.equal(lw.tag, 'train');
  assert.ok(d.some(x => /Open your Leatherworking window once/.test(x.text || '')));
  assert.ok(!d.some(x => /Open your Skinning window/.test(x.text || '')), 'Skinning has no recipes');
  assert.match(vm.evaluate('NS.Professions.NextRank(104, 150).name'), /^Expert$/);
  assert.equal(vm.evaluate('tostring(NS.Professions.NextRank(104, 150).ready)'), 'false', '125 and level 20');
  assert.equal(vm.evaluate('NS.Professions.NextRank(300, 300)'), 'max');
});

test('Professions: skill-ups, orange first, with how many the bags make and what\'s short; the materials and what they make', () => {
  const vm = session();
  vm.run(LW);
  vm.advance(1.5);
  const d = drawn(vm, 'professions');
  const ups = d.filter(x => / {2}.cff888888(orange|yellow)/.test(x.text || ''));
  assert.deepEqual(ups.map(x => x.text.replace(/\|c\w{8}|\|r/g, '').replace(/\s+(orange|yellow)$/, '')),
    ['Light Armor Kit', 'Handstitched Leather Boots', 'Handstitched Leather Belt'], 'the grey cloak left out; one you can make before one you can\'t');
  assert.match(ups[0].right, /make 5/, '20 Light Leather / 4');
  assert.match(ups[1].right, /make 1/, '4 scraps / 3');
  assert.match(ups[2].right, /make 0/);
  assert.match(ups[2].sub, /\|cffff6060item 2320 0\/1\|r/, 'what\'s short in red');
  const mats = d.find(x => /^Light Leather x20$/.test(x.text || ''));
  assert.match(mats.right, /makes 5 Light Armor Kit/);
  assert.match(mats.sub, /also Handstitched Leather Boots/);
});

test('Professions: after skill-ups since the window was read, a line says the colours may have moved', () => {
  const vm = session();
  vm.run(LW);
  vm.advance(1.5);
  vm.run('for _, s in ipairs(STUB.skills) do if s.name == "Leatherworking" then s.rank = 64 end end');
  assert.ok(drawn(vm, 'professions').some(x => /As of skill 61: open the window again/.test(x.text || '')));
});

test('Gold: in and out this session and today, from the game\'s money changes', () => {
  const vm = session();
  vm.run('STUB.player.money = STUB.player.money + 500; STUB.FireEvent("PLAYER_MONEY")');
  vm.run('STUB.player.money = STUB.player.money - 200; STUB.FireEvent("PLAYER_MONEY")');
  const d = drawn(vm, 'gold');
  const ses = d.find(x => x.text === 'This session');
  assert.match(ses.right, /\+.*3s/);
  assert.match(ses.sub, /in .*5s.* · out .*2s/);
  assert.match(d.find(x => x.text === 'Today').right, /\+.*3s/);
});

test('Gold: costs coming up (trainer spells, a rank to train) against your gold; what the bags fetch at a vendor', () => {
  const vm = session();
  vm.run('for _, t in ipairs(STUB.spellbook.tabs) do for i = #t.items, 1, -1 do if t.items[i].itemType == 2 then table.remove(t.items, i) end end end');
  vm.run('STUB.trainer = { { "Sprint", "Rank 1", "available", 600, 10 }, { "Backstab", "Rank 2", "available", 300, 12 } }; STUB.FireEvent("TRAINER_SHOW")');
  vm.advance(0.3);
  const d = drawn(vm, 'gold');
  const spells = d.find(x => x.text === '2 spells at your trainer');
  assert.match(spells.right, /9s/);
  assert.ok(d.some(x => x.text === 'Journeyman Leatherworking' && /train now/.test(x.sub)));
  assert.ok(d.some(x => /Known costs: .*9s.* of your/.test(x.text || '')));
  const vendor = d.find(x => x.text === 'Safe to sell at a vendor');
  assert.match(vendor.right, /45c/);
  assert.match(vendor.sub, /Rabbit's Foot/);
  assert.ok(d.some(x => /With the Spellmind app or Auctionator, auction house prices/.test(x.text || '')), 'no Auctionator: says what it would add');
});

test('Gold: the auction house worth from Auctionator\'s public API, soulbound and grey left out', () => {
  const vm = session();
  vm.run('Auctionator = { API = { v1 = { GetAuctionPriceByItemID = function(caller, id) STUB.ahCaller = caller; return ({ [2318] = 200, [2589] = 50, [6948] = 9999, [3300] = 9999 })[id] end } } }');
  const ah = drawn(vm, 'gold').find(x => x.text === 'On the auction house');
  assert.match(ah.right, /47s/, '20 Light Leather at 2s, 14 Linen Cloth at 50c');
  assert.match(ah.sub, /Light Leather x20 .*40s/);
  assert.equal(vm.evaluate('STUB.ahCaller'), 'Spellmind');
});

test('Gold: the app\'s auction house prices (Forever AH) without Auctionator, kept through a reload; the tooltip line', () => {
  const vm = session();
  vm.run('NS.Gold.TakePrices({ house = "all US houses", at = 1765000000, items = { { 2318, 200, 260 }, { 2589, 50, 0 }, { 6948, 9999, 0 }, "junk", { "x", 1 } } })');
  const ah = drawn(vm, 'gold').find(x => x.text === 'On the auction house');
  assert.match(ah.right, /59s/, '20 Light Leather at its market 2s 60c, 14 Linen Cloth at its lowest 50c (no market value)');
  assert.match(ah.sub, /\(Forever AH, all US houses\)/, 'says where they\'re from');
  assert.equal(vm.evaluate('NS.db.prices.items[2318][1]'), '200', 'kept in SpellmindDB');
  const plain = t => String(t).replace(/\|c[0-9a-f]{8}|\|r/g, '');
  const ahp = (link, data = '{ lines = {} }') => Object.values(vm.json(`{ NS.Tooltip.AHPrice(${link}, ${data}) }`) || {}).map(plain);
  const line = ahp('STUB.ItemLink(2318)').join(' = ');
  assert.equal(line, 'Auction = 2s (2-week avg 2s 60c)', 'its own line: the cheapest listing, then the market value (the player, 2026-12-28: "show both prices")');
  vm.run('GetCoinTextureString = function(c) return "C" .. c end');
  assert.equal(ahp('STUB.ItemLink(2318)')[1], 'C200 (2-week avg C260)', 'the game\'s coin icons when it has them');
  vm.run('GetCoinTextureString = nil');
  assert.doesNotMatch(line, /sold/);
  assert.deepEqual(ahp('STUB.ItemLink(2589)'), ['Auction', '50c'], 'no market value: the lowest alone');
  assert.deepEqual(ahp('"|Hitem:4306::::|h[Silk Cloth]|h"'), [], 'not priced: no line');
  assert.deepEqual(ahp('STUB.ItemLink(2318)', '{ lines = { { leftText = "Soulbound" } } }'), [], 'soulbound: none');
  // Holding Shift: the stack's (its guid, as a bag slot's tooltip has it).
  vm.run('C_Item.GetItemLocation = function(g) return g == "G1" and { g = g } or nil end; C_Item.GetStackCount = function(loc) return 20 end; STUB.shift = true');
  assert.match(ahp('STUB.ItemLink(2318)', '{ lines = {}, guid = "G1" }').join(' = '), /^Auction x20 = 40s \(2-week avg 52s\)$/);
  // Seen on Forever: no guid way. The button the tooltip is for: the game's bag button (its bag and
  // slot: 12 Light Leather in bag 0, slot 2), else the count on its icon (Baganator's).
  vm.run('C_Item.GetItemLocation = nil');
  const tipFor = (owner) => Object.values(vm.json(`{ NS.Tooltip.AHPrice(STUB.ItemLink(2318), { lines = {} }, { GetOwner = function() return ${owner} end }) }`) || {});
  assert.equal(tipFor('{ GetID = function() return 2 end, GetBagID = function() return 0 end }')[0], 'Auction x12');
  assert.equal(tipFor('{ GetID = function() return 0 end, Count = { GetText = function() return "22" end, IsShown = function() return true end } }')[0], 'Auction x22');
  assert.equal(tipFor('{ Count = { GetText = function() return "22" end, IsShown = function() return false end } }')[0], 'Auction', 'a hidden count: one');
  assert.equal(tipFor('nil')[0], 'Auction');
  vm.run('STUB.shift = false');
  assert.equal(tipFor('{ GetID = function() return 2 end, GetBagID = function() return 0 end }')[0], 'Auction', 'without Shift: one');
  // On the tooltip itself.
  vm.run('STUB.ShowItem(GameTooltip, STUB.ItemLink(2318))');
  assert.ok(Object.values(vm.json('GameTooltip.added') || {}).some(l => /^Auction = 2s .*2s 60c/.test(l)), JSON.stringify(vm.json('GameTooltip.added')));
  // With the game's Sell Price line: right under it, before Spellmind's other lines, once.
  vm.run('STUB.sellLine = true; STUB.ShowItem(GameTooltip, STUB.ItemLink(2318)); STUB.sellLine = nil');
  const added = Object.values(vm.json('GameTooltip.added') || {});
  assert.equal(added[0], 'Sell Price:');
  assert.match(added[1], /^Auction = 2s .*2s 60c/, JSON.stringify(added));
  assert.equal(added.filter(l => /Auction/.test(l)).length, 1, 'not again at the bottom');
  // Auctionator's scan first when there is one.
  vm.run('Auctionator = { API = { v1 = { GetAuctionPriceByItemID = function(_, id) return ({ [2318] = 300 })[id] end } } }');
  const ah2 = drawn(vm, 'gold').find(x => x.text === 'On the auction house');
  assert.match(ah2.right, /67s/, 'Light Leather at Auctionator\'s 3s, Linen still the app\'s 50c');
  assert.match(ah2.sub, /Auctionator's last scan/);
  assert.equal(vm.evaluate('NS.Gold.ScanPrice(2318)'), '300');
  // Turned off in the app: the kept prices go.
  vm.run('NS.Gold.TakePrices({ off = true })');
  assert.equal(vm.evaluate('tostring(NS.db.prices)'), 'nil');
  // The whole house's, from Prices.lua: for what isn't in the bags (loot); the bags' first.
  vm.run('SpellmindPricesData = { house = "your house (#123)", at = 1, items = { [4306] = 205, [2318] = 999 } }');
  assert.deepEqual(ahp('"|Hitem:4306::::|h[Silk Cloth]|h"'), ['Auction', '2s 5c'], 'loot: the file\'s price');
  vm.run('NS.Gold.TakePrices({ house = "all US houses", items = { { 2318, 200, 260 } } })');
  assert.deepEqual(ahp('STUB.ItemLink(2318)'), ['Auction', '2s (2-week avg 2s 60c)'], 'the bags\' live one first');
  // The file's cheapest listing beside its market value (low), where they differ.
  vm.run('SpellmindPricesData = { house = "your house (#110)", at = 1, items = { [4481] = 2562, [4306] = 205 }, low = { [4481] = 1585 } }');
  assert.deepEqual(ahp('"|Hitem:4481::::|h[Cresting Charm]|h"'), ['Auction', '15s 85c (2-week avg 25s 62c)']);
  assert.deepEqual(ahp('"|Hitem:4306::::|h[Silk Cloth]|h"'), ['Auction', '2s 5c'], 'no cheapest listing apart: one price');
  vm.run('SpellmindPricesData = nil');
});

test('Gold: Auctionator without prices yet says to scan', () => {
  const vm = session();
  vm.run('Auctionator = { API = { v1 = { GetAuctionPriceByItemID = function() return nil end } } }');
  const ah = drawn(vm, 'gold').find(x => x.text === 'On the auction house');
  assert.match(ah.sub, /scan at the auction house with Auctionator/);
});

test('the advisor part stays the same as time passes (seen in game: a per-hour rate made it go again and again, and arrive late)', () => {
  const vm = session();
  vm.run('STUB.player.money = STUB.player.money + 500; STUB.FireEvent("PLAYER_MONEY")');
  const a = vm.evaluate('NS.State.JSON.encode(NS.State.Collect.advisor())');
  vm.advance(900); // 15 minutes on
  assert.equal(vm.evaluate('NS.State.JSON.encode(NS.State.Collect.advisor())'), a);
  assert.match(a, /"sessionNet":500/);
});

test('weapon skills: only a weapon you wear that\'s well behind (the review: the list copied the Skills window)', () => {
  const vm = session();
  let d = drawn(vm, 'professions');
  assert.ok(!d.some(x => x.text === 'Weapon skills'), 'the dagger in hand is 72/75: nothing to say');
  vm.run('STUB.equipped[17] = { id = 2140, link = STUB.ItemLink(2140) }');
  d = drawn(vm, 'professions');
  assert.ok(d.some(x => /Swords 40\/75/.test(x.text || '') && /miss often/.test(x.sub)), JSON.stringify(d.map(x => x.text)));
});

test('Gold: Auctionator\'s fresh scans beyond the bags go in the bags part, for the app to find the player\'s house (seen 2026-12-28: a wrong house kept)', async () => {
  const vm = session();
  assert.equal(vm.evaluate('tostring(NS.Gold.Scans())'), 'nil', 'no Auctionator: none');
  // 50 items in the whole house's list; Auctionator has 40 of them, 35 seen within a day.
  vm.run(`SpellmindPricesData = { house = "x", at = 1, items = {} }
    for i = 1, 50 do SpellmindPricesData.items[1000 + i] = 100 end
    STUB.lookups = 0
    Auctionator = { API = { v1 = {
      GetAuctionPriceByItemID = function(_, id) STUB.lookups = STUB.lookups + 1; return (id > 1010) and (id * 2) or nil end,
      GetAuctionAgeByItemID = function(_, id) return (id <= 1015) and 5 or 0 end,
    } } }`);
  const scans = vm.json('NS.Gold.Scans()');
  assert.equal(scans.length, 30, 'at most 30');
  assert.ok(scans.every(([id, p]) => id > 1015 && p === id * 2), 'only fresh ones, with their prices');
  assert.deepEqual(scans[0], [1016, 2032]);
  assert.ok(scans[29][0] >= 1045, 'spread across them, not the first 30');
  // Worked out once a minute at most.
  const n = vm.evaluate('STUB.lookups');
  vm.json('NS.Gold.Scans()');
  assert.equal(vm.evaluate('STUB.lookups'), n);
  // In the bags part, and the app takes it.
  const bags = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.State.Collect.bags())'));
  assert.equal(bags.scans.length, 30);
  const { validatePart } = await import('../../core/link/charstate.mjs');
  assert.equal(validatePart('bags', bags).ok, true);
  assert.equal(validatePart('bags', { ...bags, scans: [[1, 'x']] }).ok, false, 'a bad pair: malformed');
  vm.run('SpellmindPricesData = nil; Auctionator = nil');
});
