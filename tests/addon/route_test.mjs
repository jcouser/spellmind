// The route (addon/Spellmind/Route.lua, docs/milestone-23-route.md phase 1): this character's steps
// where it stands, in an order that keeps the rules (pick up, do, turn in; a chain in order) and is
// short; ticked off by the game's state; the tracker window (/sm route).
import test from 'node:test';
import assert from 'node:assert/strict';
import { newVM, reloadVM } from '../helpers/addon-vm.mjs';

// A small Loch Modan (area 38, map 1432, 3000 x 2000 yards in the stub). The player stands at (40, 40).
// In the log: Kobold Candles (700, kill Tunnel Rats around (20, 20), back to Mountaineer Kadrell at
// (50, 52)), and Mountaineer's Report (701, complete, to Kadrell too). To pick up: Ironband's
// Excavation (702, from Prospector Ironband at (85, 85), Stonesplinters at (87, 83), back to him);
// Not yet: Ironband Wants Help (703, after 702), Grey Pelts (704, far below the level).
const ZONE = `
  STUB.player.x, STUB.player.y = 0.40, 0.40
  STUB.player.level = 15
  STUB.quests = {
    { title = "Loch Modan", isHeader = true },
    { title = "Kobold Candles", questID = 700, level = 14 },
    { title = "Mountaineer's Report", questID = 701, level = 13, complete = true },
  }
  STUB.objectives = { [700] = { { text = "Tunnel Rat: 0/8", numFulfilled = 0, numRequired = 8 } } }
  STUB.questsOnMap = {}
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  Q[700] = { name = "Kobold Candles", zone = 38, level = 14, obj = { { { 800 } }, {}, {} }, ender = 801 }
  Q[701] = { name = "Mountaineer's Report", zone = 38, level = 13, ender = 801 }
  Q[702] = { name = "Ironband's Excavation", zone = 38, level = 15, npc = 802, obj = { { { 803 } }, {}, {} }, ender = 802 }
  Q[703] = { name = "Ironband Wants Help", zone = 38, level = 16, npc = 802, single = { 702 }, ender = 802 }
  Q[704] = { name = "Grey Pelts", zone = 38, level = 6, npc = 802, obj = { { { 803 } }, {}, {} }, ender = 802 }
  N[800] = { name = "Tunnel Rat", zone = 38, spawns = { [38] = { { 20, 20 }, { 21, 21 }, { 19.5, 20.5 }, { 60, 10 } } } }
  N[801] = { name = "Mountaineer Kadrell", zone = 38, spawns = { [38] = { { 50, 52 } } }, friendly = "A" }
  N[802] = { name = "Prospector Ironband", zone = 38, spawns = { [38] = { { 85, 85 } } }, friendly = "A" }
  N[803] = { name = "Stonesplinter Trogg", zone = 38, spawns = { [38] = { { 87, 83 }, { 88, 84 } } } }
  STUB.UseQuestieDB()
  LibQuestieDB.Quest.objectives = function(id) local q = Q[id]; if q then return q.obj or { {}, {}, {} } end end
  LibQuestieDB.Quest.finishedBy = function(id) local q = Q[id]; if q and q.ender then return { { q.ender }, {} } end end
`;
const session = () => newVM({ before: ZONE }).login().advance(9);
const keys = vm => JSON.parse(vm.evaluate(`NS.State.JSON.encode((function()
  local out = {} for i, s in ipairs(NS.Route.Build().stops) do out[i] = s.key end return out end)())`));

test('the route: the log\'s quests and the zone\'s pickup, close goals as one stop, in an order that keeps the rules and is short', () => {
  const vm = session();
  assert.deepEqual(keys(vm), ['do:700', 'turnin:700,turnin:701', 'pickup:702', 'do:702', 'turnin:702,pickup:703,turnin:703'],
    'the rats first (the nearest step that can be done), then both turn-ins at Kadrell, then Ironband\'s quest at his camp: picked up, its troggs a step of their own (the player, 2026-12-01), then the turn-in and its follow-up from him');
  const later = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.Build().stops)'));
  assert.ok(!JSON.stringify(later).includes('"q":704'), 'a quest far below the level isn\'t a step');
  assert.equal(vm.evaluate('NS.Route.Here().zone'), 'Loch Modan');
});

test('questing: a dungeon quest in the log isn\'t a stop out here; it\'s said under Elsewhere, and turned in once done (the player, 2026-11-28: Horrors in the Highland was the next stop)', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.quests[700].zone = 1581
    -- As the game's log has it: a dungeon quest under the dungeon's header.
    STUB.quests = { { title = "Loch Modan", isHeader = true }, STUB.quests[3], { title = "The Deadmines", isHeader = true }, STUB.quests[2] }
    C_QuestLog.GetQuestTagInfo = function(id) if id == 700 then return { tagID = 81, tagName = "Dungeon" } end end` }).login().advance(9);
  const ks = keys(vm).join(' ');
  assert.ok(!ks.includes(':700'), `no step for it: ${ks}`);
  assert.ok(ks.includes('turnin:701'), `the rest of the route stays: ${ks}`);
  const away = vm.json('NS.Route.AwayLines(NS.R.route)').join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(away, /In a run of The Deadmines: Kobold Candles/, away);
  vm.slash('route');
  assert.deepEqual(JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.Part())')).dungeonQuests, ['Kobold Candles (in The Deadmines)']);
  // Done in the run: its turn-in is a stop again.
  vm.run('STUB.objectives[700][1].numFulfilled = 8; STUB.quests[4].complete = true');
  assert.ok(keys(vm).join(' ').includes('turnin:700'), keys(vm).join(' '));
  // Who takes it back unknown to Questie, the game's marker at the way in (the player, 2026-11-28:
  // Songblade Search's turn-in was a stop at Excavation Site: Wetlands' entrance): not a stop. Looked for
  // on the way in's map (The Deadmines', in Westfall), from Loch Modan.
  vm.run('STUB.qdb.quests[700].ender = nil; STUB.questsOnMap = { [1436] = { { questID = 700, x = 0.427, y = 0.719 } } }');
  assert.ok(!keys(vm).join(' ').includes(':700'), keys(vm).join(' '));
  const after = vm.json('NS.Route.AwayLines(NS.R.route)').join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(after, /In a run of The Deadmines: turn in Kobold Candles/, after);
  // The marker away from the way in (the review: The Secret Prison, taken back outside, its taker
  // unknown to Questie): a stop there.
  vm.run('STUB.questsOnMap = { [1436] = { { questID = 700, x = 0.20, y = 0.30 } } }');
  const st = vm.json(`(function() for _, s in ipairs(NS.Route.Build().stops) do if s.key == "turnin:700" then return { map = s.map, x = s.x, y = s.y } end end end)()`);
  assert.deepEqual(st, { map: 1436, x: 20, y: 30 });
});

test('questing: no game tag (WoW Forever\'s quests have none), the group finder\'s list in only later: the route sorts it out then, and keeps the dungeon for the next login (the player, 2026-11-28)', () => {
  const setup = ZONE + `
    STUB.qdb.quests[700].zone = 1581
    STUB.quests = { { title = "Loch Modan", isHeader = true }, STUB.quests[3], { title = "The Deadmines", isHeader = true }, STUB.quests[2] }
    STUB.questsOnMap = { [1432] = { { questID = 700, x = 0.30, y = 0.30 } } }
    STUB.lfg = {}
    STUB.UseLFG()`;
  const vm = newVM({ before: setup }).login().advance(9);
  assert.ok(keys(vm).join(' ').includes('do:700'), 'nothing says it\'s a dungeon\'s yet: at the game\'s marker, as before');
  // The list comes in: the route is rebuilt by itself, without the dungeon's quest.
  vm.run('STUB.lfg = { { 1, "The Deadmines", 17, 26 } }; NS.Dungeons.listed = nil');
  vm.slash('route');
  vm.run('NS.Dungeons.Listed()');
  vm.advance(5);
  const ks = vm.json('(function() local t = {} for _, s in ipairs(NS.R.route.stops) do t[#t + 1] = s.key end return t end)()').join(' ');
  assert.ok(!ks.includes(':700'), `rebuilt without it: ${ks}`);
  assert.equal(vm.evaluate('tostring(SpellmindDB.runHeaders["The Deadmines"])'), 'true', 'kept, by its log heading');
  // The next login, the list empty again: still known.
  const vm2 = newVM({ before: setup + `
    SpellmindDB = SpellmindDB or {}; SpellmindDB.runHeaders = { ["The Deadmines"] = true }` }).login().advance(9);
  assert.ok(!keys(vm2).join(' ').includes(':700'), keys(vm2).join(' '));
});

// QuestieDB's dungeon table (its support data): The Deadmines (area 1581, with 1582 part of it), in
// Westfall (40), its way in at (42.6, 71.8).
const QDUNGEONS = `
  LibQuestieDB.Support.Get = function(name)
    if name == "ZoneDB" then return { private = { dungeons = { [1581] = { "The Deadmines", { 1582 }, 40, { { 40, 42.6, 71.8 } } } } } } end
  end`;

test('questing: Questie\'s dungeon table says a quest is a dungeon\'s, from login, with no game tag or group finder list (the player, 2026-11-28)', () => {
  const vm = newVM({ before: ZONE + QDUNGEONS + `
    STUB.qdb.quests[700].zone = 1582
    STUB.quests = { { title = "Loch Modan", isHeader = true }, STUB.quests[3], { title = "The Deadmines", isHeader = true }, STUB.quests[2] }
    STUB.questsOnMap = { [1432] = { { questID = 700, x = 0.30, y = 0.30 } } }` }).login().advance(9);
  assert.ok(!keys(vm).join(' ').includes(':700'), keys(vm).join(' '));
  const away = vm.json('NS.Route.AwayLines(NS.R.route)').join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(away, /In a run of The Deadmines: Kobold Candles/, 'by its other area too');
  assert.equal(vm.evaluate('NS.Dungeons.AreaOf("Deadmines")'), '1581');
});

test('questing: a dungeon quest Questie has no zone for, under the dungeon\'s log heading, is in a run (the review, 2026-11-28: The Drowned City\'s, Alcaz Prison\'s)', () => {
  const vm = newVM({ before: ZONE + QDUNGEONS + `
    STUB.qdb.quests[700].zone = nil
    STUB.quests = { { title = "Loch Modan", isHeader = true }, STUB.quests[3], { title = "The Deadmines", isHeader = true }, STUB.quests[2] }
    STUB.questsOnMap = { [1432] = { { questID = 700, x = 0.30, y = 0.30 } } }` }).login().advance(9);
  assert.ok(!keys(vm).join(' ').includes(':700'), keys(vm).join(' '));
  assert.equal(vm.evaluate('NS.Route.DungeonOf(700)'), 'The Deadmines');
  assert.equal(vm.evaluate('tostring(NS.Route.DungeonOf(701))'), 'nil', 'under Loch Modan: not a dungeon\'s');
});

test('dungeon prep: a giver Questie has in a zone outside but with no spot is under that zone, not "Pick up in the run" (the review, 2026-11-28: Earthseer Farsen, in Dun Morogh)', () => {
  const vm = newVM({ before: ZONE + PREP + `
    STUB.qdb.npcs[850] = { name = "Earthseer Farsen", zone = 40, spawns = {} }
    STUB.qdb.quests[1001].npc = 850` }).login().advance(9);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const west = vm.json('(function() local t = {} for _, g in ipairs(NS.R.route.elsewhere.Westfall or {}) do t[#t + 1] = NS.Route.GoalText(g) end return t end)()')
    .map(l => l.replace(/\|c[0-9a-f]{8}|\|r/g, ''));
  assert.ok(west.some(l => /^Pick up .*Red Silk Bandanas from Earthseer Farsen$/.test(l)), JSON.stringify(west));
  assert.equal(vm.evaluate('tostring(NS.R.route.inRun)'), 'nil');
});

test('a chain step with no prerequisite in Questie, but the quest before it names it as next: after it (the review, 2026-11-28: The Hidden Chamber after The Lost Dwarves)', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.quests[703].single = nil
    STUB.qdb.quests[702].next = 703
    LibQuestieDB.Quest.nextQuestInChain = function(id) local q = STUB.qdb.quests[id]; return q and q.next end` }).login().advance(9);
  vm.run('NS.Dungeons.Index()');
  vm.advance(1);
  assert.deepEqual(vm.json('NS.Dungeons.Missing(703)'), [702]);
  assert.deepEqual(vm.json('NS.Route.FollowUps(702)'), [703]);
});

test('a breadcrumb never holds the quest it leads to (the player, 2026-11-29: Down the Coast held behind The Shamed Lieutenant)', () => {
  for (const how of ['breadcrumbForQuestId', 'breadcrumbs']) {
    const vm = newVM({ before: ZONE + `
      STUB.qdb.quests[703].single = nil
      STUB.qdb.quests[702].next = 703
      LibQuestieDB.Quest.nextQuestInChain = function(id) local q = STUB.qdb.quests[id]; return q and q.next end
      LibQuestieDB.Quest.breadcrumbForQuestId = function(id) if "${how}" == "breadcrumbForQuestId" and id == 702 then return 703 end end
      LibQuestieDB.Quest.breadcrumbs = function(id) if "${how}" == "breadcrumbs" and id == 703 then return { 702 } end end` }).login().advance(9);
    vm.run('NS.Dungeons.Index()');
    vm.advance(1);
    assert.equal(vm.json('#NS.Dungeons.Missing(703)'), 0, how);
  }
});

test('dungeon prep: the way in from Questie\'s dungeon table when Spellmind\'s own has none', () => {
  const vm = newVM({ before: ZONE + PREP + QDUNGEONS }).login().advance(9);
  vm.run('NS.Route.ENTRANCES = {}; NS.Route.SetMode("dungeon", "The Deadmines")');
  const door = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do if s.key == "enter:0" then return { map = s.map, x = s.x, y = s.y, text = NS.Route.StopText(s) } end end end)()`);
  assert.deepEqual([door.map, door.x, door.y], [1436, 42.6, 71.8]);
  assert.match(door.text.replace(/\|c[0-9a-f]{8}|\|r/g, ''), /Enter The Deadmines \(around 43, 72 in Westfall\)/);
});

test('questing: an outdoor zone is never kept as a dungeon\'s, though a quest there is tagged Dungeon', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.quests[701].zone = 40
    C_QuestLog.GetQuestTagInfo = function(id) if id == 701 then return { tagID = 81, tagName = "Dungeon" } end end` }).login().advance(9);
  assert.equal(vm.evaluate('NS.Route.DungeonOf(701)'), 'Westfall', 'said as its zone');
  assert.equal(vm.evaluate('tostring(SpellmindDB.runAreas and SpellmindDB.runAreas[40])'), 'nil', 'Westfall has a map: not kept');
});

test('questing: a quest in the log done in another zone is under that zone, not "No known spot" (the player, 2026-11-28: Worgen in the Woods, in Duskwood)', () => {
  const vm = newVM({ before: ZONE + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    N[830] = { name = "Defias Trapper", zone = 40, spawns = { [40] = { { 50, 60 }, { 51, 61 } } } }
    Q[705] = { name = "Trappers in the West", zone = 40, level = 15, obj = { { { 830 } }, {}, {} }, ender = 801 }
    Q[706] = { name = "Somewhere in Westfall", zone = 40, level = 15, obj = { {}, {}, {} } }
    table.insert(STUB.quests, { title = "Westfall", isHeader = true })
    table.insert(STUB.quests, { title = "Trappers in the West", questID = 705, level = 15 })
    table.insert(STUB.quests, { title = "Somewhere in Westfall", questID = 706, level = 15 })
    STUB.objectives[705] = { { text = "Defias Trapper: 0/5", numFulfilled = 0, numRequired = 5 } }
    STUB.objectives[706] = { { text = "Look around: 0/1", numFulfilled = 0, numRequired = 1 } }` }).login().advance(9);
  vm.run('NS.Route.Build()');
  const west = vm.json('(function() local t = {} for _, g in ipairs(NS.R.route.elsewhere.Westfall or {}) do t[#t + 1] = g.kind .. ":" .. g.q end return t end)()');
  assert.deepEqual(west.sort(), ['do:705', 'do:706'], 'its mobs\' zone, and Questie\'s zone for one with none');
  assert.equal(vm.evaluate('tostring(NS.R.route.elsewhere[""])'), 'nil', 'no "No known spot"');
});

test('questing: a quest that isn\'t a dungeon\'s, its taker unknown to Questie, is still turned in at the game\'s marker', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.quests[701].ender = nil
    STUB.questsOnMap = { [1432] = { { questID = 701, x = 0.30, y = 0.30 } } }` }).login().advance(9);
  assert.ok(keys(vm).join(' ').includes('turnin:701'), keys(vm).join(' '));
});

test('XP an hour, stage 1 (the player, 2026-11-28): a quest\'s XP from the log, else Questie\'s, else the estimate; a mob\'s XP as Classic gives it', () => {
  const vm = newVM({ before: ZONE + `
    LibQuestieDB.Support.Get = function(name) if name == "QuestXP" then return { db = { [702] = { 15, 1150 }, [704] = { 8, 400 } } } end end` }).login().advance(9);
  assert.deepEqual(vm.json('{ NS.Route.QuestXP(702, 15, 15) }'), [1150, true], 'Questie\'s');
  assert.deepEqual(vm.json('{ NS.Route.QuestXP(704, 15, 8) }'), [240, true], 'Questie\'s, the game\'s cut for a quest far below (7 levels: 60%)');
  assert.deepEqual(vm.json('{ NS.Route.QuestXP(703, 15, 16) }'), [1220, false], 'neither: the estimate');
  // Level 20: 145 at 20, 5% a level above, the zero-difference band below (11 at 20), grey at 13 and under.
  assert.deepEqual(vm.json('{ NS.Route.MobXP(20, 20), NS.Route.MobXP(22, 20), NS.Route.MobXP(30, 20), NS.Route.MobXP(17, 20), NS.Route.MobXP(13, 20), NS.Route.MobXP(20, 20, true) }'),
    [145, 159, 174, 105, 0, 290]);
});

test('XP an hour: a kill quest\'s kills, what\'s left of them in the log, else a guess; and on the route\'s lines, each quest\'s reward', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.npcs[800].lvl = 14
    LibQuestieDB.Npc.minLevel = function(id) local n = STUB.qdb.npcs[id]; return n and n.lvl end
    LibQuestieDB.Npc.maxLevel = function(id) local n = STUB.qdb.npcs[id]; return n and n.lvl end
    STUB.objectives[700][1].type = "monster"
    STUB.objectives[700][1].numFulfilled = 3` }).login().advance(9);
  // Level 15 against level 14 rats: 120 * (1 - 1/8) = 105 each; 5 of the 8 left.
  assert.deepEqual(vm.json('{ NS.Route.KillXP(LibQuestieDB, 700, 15, true) }'), [525, 5]);
  assert.deepEqual(vm.json('{ NS.Route.KillXP(LibQuestieDB, 700, 15, false) }'), [840, 8], 'not in the log: the guess');
  vm.run('NS.Route.Build()');
  const line = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do
    if g.kind == "pickup" and g.q == 702 then return NS.Route.GoalText(g) end end end end)()`).replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(line, /^Pick up \[15\] Ironband's Excavation · [\d,]+ XP$/, line);
});

test('XP an hour: what you earn, over the last half hour, through a /reload; the route window says it with the next level and the route\'s own', () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  vm.slash('route');
  vm.run('STUB.player.xp, STUB.player.xpMax = 1000, 20000; STUB.FireEvent("PLAYER_XP_UPDATE")');
  assert.equal(vm.evaluate('tostring(NS.Route.Pace())'), 'nil', 'not enough known yet');
  // 6,000 XP over 10 minutes: 36,000 an hour; 13,000 to go: about 22 minutes.
  for (let k = 1; k <= 10; k++) vm.advance(60).run(`STUB.player.xp = ${1000 + 600 * k}; STUB.FireEvent("PLAYER_XP_UPDATE")`);
  const [rate, toLevel] = vm.json('{ NS.Route.Pace() }');
  // (The first sample is at login, a few seconds before the first XP: within 2%.)
  assert.ok(Math.abs(rate - 36000) < 36000 * 0.02, String(rate));
  assert.ok(Math.abs(toLevel - 21.67) < 0.5, String(toLevel));
  // A level up counts what was left of the old one.
  vm.advance(60).run('STUB.player.xp, STUB.player.xpMax = 200, 22000; STUB.player.level = 16; STUB.FireEvent("PLAYER_XP_UPDATE")');
  const after = vm.json('{ NS.Route.Pace() }')[0];
  assert.ok(Math.abs(after - (6000 + 13000 + 200) / 660 * 3600) < after * 0.02, String(after));
  vm.run('NS.Route.Draw()');
  const pace = vm.evaluate('SpellmindRoute.pace:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(pace, /^Earning [\d.]+k XP\/hr · level 17 in about \d+ min · this route [\d.]+k? XP\/hr$/, pace);
  assert.equal(vm.evaluate('tostring(SpellmindRoute.pace.shown)'), 'true');
  // Kept per character through a /reload.
  const saved = vm.json('SpellmindDB.routeUI.pace');
  assert.equal(Object.keys(saved).length, 1);
  assert.ok(Object.values(saved)[0].gained >= 19200, JSON.stringify(saved));
});

test("the player's own pace: a kill's time from the log's ticks, long gaps and the first left out; kept per character", () => {
  const vm = newVM({ before: ZONE + 'STUB.objectives[700][1].type = "monster"' }).login().advance(9);
  vm.run('STUB.FireEvent("QUEST_LOG_UPDATE")');
  assert.equal(vm.json('NS.Route.KillSeconds()'), 20, 'nothing known: the default');
  // A tick every 30 seconds, five of them: four gaps known (the first has none before it).
  for (let k = 1; k <= 5; k++) vm.advance(30).run(`STUB.objectives[700][1].numFulfilled = ${k}; STUB.FireEvent("QUEST_LOG_UPDATE")`);
  // Then one after five minutes away: not a kill's time.
  vm.advance(300).run('STUB.objectives[700][1].numFulfilled = 6; STUB.FireEvent("QUEST_LOG_UPDATE")');
  assert.deepEqual(vm.json('{ NS.Route.Learned() }'), [4, 0]);
  // (20 x 10 + 120) / 14
  assert.ok(Math.abs(vm.json('NS.Route.KillSeconds()') - 320 / 14) < 0.01, vm.evaluate('NS.Route.KillSeconds()'));
  const saved = vm.json('SpellmindDB.routeUI.learn');
  assert.equal(Object.keys(saved).length, 1);
  assert.equal(Object.values(saved)[0].kills, 4);
});

test("the player's own pace: a quest's time between turn-ins, less its kills, not counting time away or inside a dungeon", () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  const walk = (sec, inst) => { for (let t = 0; t < sec; t += 10) vm.advance(10).run(`STUB.player.x = STUB.player.x + 0.001`); };
  vm.run('SpellmindDB.routeUI.learn = {}'); // the clock from here
  assert.equal(vm.json('NS.Route.QuestMinutes()'), 7, 'nothing known: the default');
  walk(600);
  vm.run('NS.Route.LearnTurnIn(701)');
  // Ten minutes against the default's three: (7 x 3 + 10) / 4.
  assert.ok(Math.abs(vm.json('NS.Route.QuestMinutes()') - 31 / 4) < 0.05, vm.evaluate('NS.Route.QuestMinutes()'));
  // Standing still a long while: only RT.LEARN_IDLE of it counts.
  vm.advance(1200);
  vm.run('NS.Route.LearnTurnIn(701)');
  const p = vm.json('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do return p end end)()');
  assert.ok(Math.abs(p.questS - 600 - 90) < 5, JSON.stringify(p));
  // In a dungeon: neither the time nor the turn-in.
  vm.run('STUB.instance = { name = "The Deadmines", type = "party" }');
  walk(600);
  vm.run('NS.Route.LearnTurnIn(701); STUB.instance = nil');
  assert.equal(vm.json('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do return p.quests end end)()'), 2);
  // Kills' time comes off the quest's.
  vm.run('STUB.objectives[700][1].type = "monster"; STUB.FireEvent("QUEST_LOG_UPDATE")');
  for (let k = 1; k <= 4; k++) { walk(30); vm.run(`STUB.objectives[700][1].numFulfilled = ${k}; STUB.FireEvent("QUEST_LOG_UPDATE")`); }
  vm.run('NS.Route.LearnTurnIn(700)');
  const q = vm.json('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do return p end end)()');
  assert.ok(Math.abs(q.questS - 690 - 30) < 5, JSON.stringify(q));
  // Many quests: the last RT.LEARN_QUESTS weigh, the total shrinks to them.
  for (let k = 0; k < 30; k++) { walk(120); vm.run('NS.Route.LearnTurnIn(701)'); }
  const r = vm.json('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do return p end end)()');
  assert.equal(r.quests, 20);
  assert.ok(vm.json('NS.Route.QuestMinutes()') < 3, vm.evaluate('NS.Route.QuestMinutes()'));
});

test('XP an hour after a login: the last session\'s, greyed, until this one\'s is known (the player, 2026-11-30)', () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  vm.run('STUB.player.xp, STUB.player.xpMax = 1000, 50000; STUB.FireEvent("PLAYER_XP_UPDATE")');
  for (let k = 1; k <= 10; k++) vm.advance(60).run(`STUB.player.xp = ${1000 + 600 * k}; STUB.FireEvent("PLAYER_XP_UPDATE")`);
  const before = vm.json('NS.Route.Pace()');
  // Logged out an hour, back in.
  vm.advance(3600).run('NS.Route.NotePace(true)');
  const [rate, , last] = vm.json('{ NS.Route.Pace() }');
  assert.equal(last, true);
  assert.ok(Math.abs(rate - before) < before * 0.02, `${rate} vs ${before}`);
  vm.slash('route');
  vm.run('NS.Route.Draw()');
  assert.match(vm.evaluate('SpellmindRoute.pace:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, ''), /^Last session [\d.]+k XP\/hr/);
  assert.equal(JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())')).route.xpPerHour, undefined, 'not to the AI as now');
  // Five minutes of this session: its own.
  for (let k = 1; k <= 6; k++) vm.advance(60).run(`STUB.player.xp = ${7000 + 100 * k}; STUB.FireEvent("PLAYER_XP_UPDATE")`);
  const now = vm.json('{ NS.Route.Pace() }');
  assert.equal(now[2], false);
  assert.ok(now[0] < 10000, String(now[0]));
});

test("standing at the giver, a quest ready to hand in is done now, not joined to the other quest's turn-in that waits for its objectives (the player, 2026-11-30: hearthed to Southshore)", () => {
  const vm = newVM({ before: ZONE + "STUB.player.x, STUB.player.y = 0.50, 0.52" }).login().advance(9);
  const ks = keys(vm);
  assert.equal(ks[0], "turnin:701", ks.join(" | "));
  assert.ok(ks.indexOf("do:700") < ks.indexOf("turnin:700"), ks.join(" | "));
});

test("a route kept as you quest: arriving at a giver with a quest ready to hand in puts it first (the player, 2026-11-30: Costly Menace complete beside them, the shore first)", () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  keys(vm);
  vm.run("STUB.player.x, STUB.player.y = 0.50, 0.52; NS.Route.Build()");
  const ks = keys(vm);
  assert.ok(ks[0].startsWith("turnin:701"), ks.join(" | "));
});

test('the order: 2-opt keeps a rule even where breaking it would be shorter', () => {
  const vm = session();
  // Two stops on a line: the turn-in nearer than the objective. Shorter would be turn-in first; the rule says no.
  const r = JSON.parse(vm.evaluate(`NS.State.JSON.encode((function()
    local here = { w = 1000, h = 1000 }
    local a = { x = 10, y = 0, goals = { { kind = "turnin", q = 1 } } }
    local b = { x = 50, y = 0, goals = { { kind = "do", q = 1 } } }
    local rules = NS.Route.Rules({ a, b })
    local o = NS.Route.Order({ a, b }, { x = 0, y = 0 }, here, rules)
    return { o[1].goals[1].kind, o[2].goals[1].kind, NS.Route.Keeps(o, rules) }
  end)())`));
  assert.deepEqual(r, ['do', 'turnin', true]);
});

test('steps advance by the game\'s state: objectives full, a turn-in, a pick up; done ones never show', () => {
  const vm = session();
  vm.run('NS.Route.Build()');
  const cur = () => vm.evaluate('(NS.Route.Current() or {}).key or "none"');
  assert.equal(cur(), 'do:700');
  // The eighth rat: the objective is full, the quest complete.
  vm.run('STUB.objectives[700][1].numFulfilled = 8; STUB.quests[2].complete = true; STUB.FireEvent("QUEST_LOG_UPDATE")');
  assert.equal(cur(), 'turnin:700,turnin:701', 'on to the turn-ins, without a rebuild');
  // Both turned in.
  vm.run('table.remove(STUB.quests, 3); table.remove(STUB.quests, 2); STUB.completed[700] = true; STUB.completed[701] = true');
  assert.equal(cur(), 'pickup:702');
  // Picked up: on to its troggs, a step of their own.
  vm.run('table.insert(STUB.quests, { title = "Ironband\'s Excavation", questID = 702, level = 15 })');
  assert.equal(vm.evaluate('tostring(NS.Route.GoalDone({ kind = "pickup", q = 702 }))'), 'true');
  assert.equal(cur(), 'do:702');
  // A rebuild now leaves out what's done.
  assert.deepEqual(keys(vm), ['do:702', 'turnin:702,pickup:703,turnin:703'], 'and the follow-up after it');
});

test('Skip moves past a step, Back brings it back; a rebuild keeps the skip', () => {
  const vm = session();
  vm.run('NS.Route.Build(); NS.Route.Skip()');
  assert.equal(vm.evaluate('NS.Route.Current().key'), 'turnin:700,turnin:701');
  vm.run('NS.Route.Build()');
  assert.equal(vm.evaluate('NS.Route.Current().key'), 'turnin:700,turnin:701', 'skipped still');
  vm.run('NS.Route.Back()');
  assert.equal(vm.evaluate('NS.Route.Current().key'), 'do:700');
});

test('/sm route: the tracker with the zone, the step, its goals, Go, Up next; Go sets the game\'s pin', () => {
  const vm = session();
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.shown)'), 'true');
  assert.equal(vm.evaluate('SpellmindRoute.title:GetText()'), 'Route · Loch Modan');
  assert.equal(vm.evaluate('SpellmindRoute.step:GetText()'), '5 steps left');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /^Kobold Candles: 0\/8 Tunnel Rat$/);
  assert.equal(vm.evaluate('SpellmindRoute.next[1]:GetText()').replace(/^\|cffb48cff\d+\.\|r /, ''), 'Turn in 2 quests to Mountaineer Kadrell |cff888888· 2,090 XP|r', 'two turn-ins to one NPC: one line');
  assert.match(vm.evaluate('SpellmindRoute.next[2]:GetText()'), /^\|cffb48cff\d+\.\|r Pick up \|cffffff00\[15\]\|r Ironband's Excavation/, 'its level, in the game\'s colour');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.go)'), 'nil', 'no Go: the arrow and the map show the way');
  assert.equal(vm.evaluate('string.format("%.2f", NS.Route.Current().x / 100)'), '0.20', 'the rats\' densest spot, not the stray one');
  assert.match(vm.evaluate('SpellmindRoute.credit:GetText()'), /Quest data from Questie/, 'the credit, its own line');
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.shown)'), 'false', 'and closes it');
});

test('without QuestieDB: the log\'s quests the game places on this map; no pickups; the tracker says what QuestieDB adds', () => {
  const vm = newVM({ before: `
    STUB.player.x, STUB.player.y = 0.40, 0.40
    STUB.quests = { { title = "Kobold Candles", questID = 700, level = 14 } }
    STUB.questsOnMap = { [1432] = { { questID = 700, x = 0.2, y = 0.2 } } }` }).login().advance(9);
  assert.deepEqual(keys(vm), ['do:700']);
  vm.run('STUB.questsOnMap = {}; NS.R.routeStale = true');
  vm.slash('route');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Nothing left here.*With QuestieDB installed/s);
});

// Look to the Stars (705): bring a Bronze Tube (item 900), which nothing in Loch Modan drops.
const TUBE = `
  table.insert(STUB.quests, { title = "Look to the Stars", questID = 705, level = 15 })
  STUB.objectives[705] = { { text = "Bronze Tube: 0/1", numFulfilled = 0, numRequired = 1 } }
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  Q[705] = { name = "Look to the Stars", zone = 38, level = 15, obj = { {}, {}, { { 900 } } }, ender = 801 }
  N[804] = { name = "Tinkerwiz", zone = 1537, spawns = { [1537] = { { 68, 44 } } }, friendly = "A" }
  local items = { [900] = { name = "Bronze Tube", vendors = { 804 } } }
  LibQuestieDB.Item = { name = function(id) return items[id] and items[id].name end, vendors = function(id) return items[id] and items[id].vendors end,
    npcDrops = function() return nil end, objectDrops = function() return nil end }`;

test('an item nothing sells or drops (the player, 2026-11-30: Hillman\'s Cloak): said under Elsewhere as what to get, made by you when you know the recipe; one in the bags isn\'t', () => {
  const vm = session();
  vm.run(`
    table.insert(STUB.quests, { title = "Bartolo's Yeti Fur Cloak", questID = 706, level = 15 })
    STUB.objectives[706] = { { text = "Yeti Fur: 0/2", numFulfilled = 0, numRequired = 2 }, { text = "Hillman's Cloak: 0/1", numFulfilled = 0, numRequired = 1 } }
    local Q = STUB.qdb.quests
    Q[706] = { name = "Bartolo's Yeti Fur Cloak", zone = 38, level = 15, obj = { {}, {}, { { 901 }, { 902 } } }, ender = 801 }
    local items = { [901] = { name = "Yeti Fur", drops = { 800 } }, [902] = { name = "Hillman's Cloak" } }
    LibQuestieDB.Item = { name = function(id) return items[id] and items[id].name end, vendors = function() return nil end,
      npcDrops = function(id) return items[id] and items[id].drops end, objectDrops = function() return nil end }`);
  vm.slash('route');
  const away = () => [].concat(Object.values(vm.json('NS.Route.AwayLines(NS.R.route)') || {})).join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(away(), /Bartolo's Yeti Fur Cloak: get Hillman's Cloak \(nobody sells or drops it: a crafter or the Auction House\)/);
  assert.doesNotMatch(away(), /No known spot/);
  // A leatherworker who knows it.
  vm.run(`SpellmindDB.crafts = { [NS.State.Key()] = { Leatherworking = { recipes = { { id = 1, name = "Hillman's Cloak" } } } } }`);
  assert.match(away(), /get Hillman's Cloak \(you can make it: Leatherworking\)/);
  // In the bags: nothing to say.
  vm.run('STUB.objectives[706][2].numFulfilled = 1; STUB.objectives[706][2].text = "Hillman\'s Cloak: 1/1"; STUB.FireEvent("QUEST_LOG_UPDATE"); NS.Route.Build()');
  assert.doesNotMatch(away(), /Hillman's Cloak/);
});

test('an item nothing here drops (the player, 2026-11-19: a Bronze Tube): no turn-in step before it; where it\'s sold, under Elsewhere', () => {
  const vm = session();
  vm.run(TUBE);
  const ks = keys(vm);
  assert.ok(!ks.some(k => /turnin:705/.test(k)), `no turn-in before the tube: ${ks}`);
  assert.equal(vm.evaluate('(function() local z = {} for k in pairs(NS.R.route.elsewhere) do z[#z + 1] = k end table.sort(z) return table.concat(z, ",") end)()'), 'Ironforge');
  assert.equal(vm.evaluate('NS.R.route.elsewhere.Ironforge[1].buy'), 'Bronze Tube');
  assert.equal(vm.evaluate('NS.Route.GoalText(NS.R.route.elsewhere.Ironforge[1])'), 'Look to the Stars: 0/1 Bronze Tube |cff888888(sold by Tinkerwiz)|r');
  vm.slash('route');
  // Its own heading, one line per zone saying what's there (the player, 2026-11-19: the crammed line was hard to read).
  assert.equal(vm.evaluate('SpellmindRoute.awayLabel:GetText()'), 'Elsewhere');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.awayLabel.shown)'), 'true');
  assert.match(vm.evaluate('SpellmindRoute.away[1]:GetText()'), /Ironforge:.*Look to the Stars: 0\/1 Bronze Tube/);
  assert.equal(vm.evaluate('tostring(SpellmindRoute.away[2].shown)'), 'false', 'no empty lines');
  // No known spot and above the level: named, not counted.
  const lines = vm.evaluate(`(function() local o = {} for _, l in ipairs(NS.Route.AwayLines({ elsewhere = { [""] = { { title = "Ogre Thievery" } } }, later = { "Gyrodrillmatic Excavationators" } })) do o[#o + 1] = l end return table.concat(o, "\\n") end)()`);
  assert.match(lines, /No known spot:\|r Ogre Thievery/);
  assert.match(lines, /Above your level for now:\|r Gyrodrillmatic Excavationators/);
});

test('an item sold in this zone: a step at the vendor, then the turn-in', () => {
  const vm = session();
  vm.run(TUBE + `
    STUB.qdb.npcs[804].spawns = { [38] = { { 45, 45 } } }`);
  const ks = keys(vm);
  const buy = ks.findIndex(k => /do:705/.test(k)), back = ks.findIndex(k => /turnin:705/.test(k));
  assert.ok(buy >= 0 && back > buy, `buy, then turn in: ${ks}`);
});

test('a route vendor without the item (limited stock, the player 2026-11-19): the step moves off, a line says so, Auction House suggested', () => {
  const vm = session();
  vm.run(TUBE + `
    STUB.qdb.npcs[804].spawns = { [38] = { { 45, 45 } } }`);
  assert.ok(keys(vm).some(k => /do:705/.test(k)));
  // Herble's window, without a Bronze Tube.
  vm.run(`UnitGUID = (function(old) return function(u) if u == "npc" then return "Creature-0-5250-0-38-804-0000ABCD" end return old(u) end end)(UnitGUID)
    GetMerchantNumItems = function() return 2 end
    GetMerchantItemLink = function(i) return "item:" .. ({ 2901, 4399 })[i] end
    STUB.FireEvent("MERCHANT_SHOW")`);
  assert.ok(!JSON.stringify(vm.evaluate('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do o[#o + 1] = s.key end return table.concat(o, " ") end)()')).includes('do:705'), 'off the route');
  assert.ok(vm.savedLines().some(l => /Tinkerwiz has no Bronze Tube right now.*Auction House/.test(l)) || vm.chatLines().some(l => /Tinkerwiz has no Bronze Tube right now/.test(l)));
  assert.match(vm.evaluate('NS.Route.GoalText(NS.R.route.elsewhere[""][1])'), /Tinkerwiz has none right now: try the Auction House or an engineer/);
  // Kept through a /reload (the saved data), and tried again after a few hours (limited stock restocks).
  assert.ok(vm.num('SpellmindDB.routeNoStock["804:900"]') > 0, 'in the saved data');
  vm.run('NS.R.route = nil; NS.Route.Build()');
  assert.ok(!vm.evaluate('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do o[#o + 1] = s.key end return table.concat(o, " ") end)()').includes('do:705'), 'still off after a rebuild');
  vm.run('SpellmindDB.routeNoStock["804:900"] = time() - 4 * 3600; NS.Route.Build()');
  assert.ok(vm.evaluate('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do o[#o + 1] = s.key end return table.concat(o, " ") end)()').includes('do:705'), 'back after the hours pass');
});

test('a giver who also takes the quest back, its mobs elsewhere (the player, 2026-11-19: Calor, Worgen in the Woods): two visits, the turn-in after the kills', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil -- quests added after login: the index again
    Q[706] = { name = "Worgen in the Woods", zone = 38, level = 15, npc = 805, obj = { { { 806 } }, {}, {} }, ender = 805 }
    N[805] = { name = "Calor", zone = 38, spawns = { [38] = { { 42, 41 } } }, friendly = "A" }
    N[806] = { name = "Nightbane Shadow Weaver", zone = 38, spawns = { [38] = { { 10, 70 }, { 11, 71 } } } }`);
  const ks = keys(vm);
  const pick = ks.findIndex(k => /pickup:706/.test(k)), kill = ks.findIndex(k => /do:706/.test(k)), back = ks.findIndex(k => /turnin:706/.test(k));
  assert.ok(pick >= 0 && kill > pick && back > kill, `pick up, kill, then turn in: ${ks.join(' | ')}`);
  assert.equal(vm.evaluate('tostring(NS.Route.Keeps(NS.R.route.stops, NS.R.route.rules))'), 'true');
});

test('one NPC\'s many quests (the player, 2026-11-19: Field Captain Palandar\'s thirteen pick ups and three turn-ins): one line each, names under it, two "Then" lines, three Up next, the window fits', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil -- quests added after login: the index again
    N[807] = { name = "Field Captain Palandar", zone = 38, spawns = { [38] = { { 40.5, 40.5 } } }, friendly = "A" }
    N[808] = { name = "Deranged Ogre", zone = 38, spawns = { [38] = { { 70, 20 } } } }
    for i = 1, 6 do Q[710 + i] = { name = "Duskwood Mission " .. i, zone = 38, level = 15, npc = 807, obj = { { { 808 } }, {}, {} }, ender = 807 } end
    for i = 1, 2 do
      table.insert(STUB.quests, { title = "Duskwood Mission Done " .. i, questID = 730 + i, level = 15, complete = true })
      Q[730 + i] = { name = "Duskwood Mission Done " .. i, zone = 38, level = 15, ender = 807 }
    end`);
  vm.slash('route');
  // Wherever the order puts Palandar's stop (the shortest path may pass him on the way): skipped to it.
  for (let i = 0; i < 6 && !/Palandar/.test(vm.evaluate('SpellmindRoute.now:GetText()')); i++) vm.run('NS.Route.Skip()');
  assert.equal(vm.evaluate('SpellmindRoute.now:GetText()'), 'Turn in 2 quests to Field Captain Palandar |cff888888· 2,300 XP|r', 'turn-ins first, as one line');
  assert.match(vm.evaluate('SpellmindRoute.nowSub:GetText()'), /^Duskwood Mission Done [12], Duskwood Mission Done [12]$/);
  assert.equal(vm.evaluate('SpellmindRoute.thens[1]:GetText()'), '|cff888888Then:|r Pick up 6 quests from Field Captain Palandar |cff888888· 6,900 XP|r');
  const shown = [1, 2, 3, 4].map(i => vm.evaluate(`tostring(SpellmindRoute.next[${i}] and SpellmindRoute.next[${i}].shown)`));
  assert.deepEqual(shown, ['true', 'true', 'true', 'false'], 'three Up next lines at most');
  assert.ok(vm.num('SpellmindRoute.height') <= 260, `the window fits its lines: ${vm.num('SpellmindRoute.height')}`);
});

test('a giver who doesn\'t offer a pick up (the player, 2026-11-19: Season of Discovery missions Questie hides): off the route when you talk to him, until the next level', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil -- quests added after login: the index again
    N[807] = { name = "Field Captain Palandar", zone = 38, spawns = { [38] = { { 30, 60 } } }, friendly = "A" }
    N[808] = { name = "Deranged Ogre", zone = 38, spawns = { [38] = { { 31, 62 } } } }
    for i = 1, 3 do Q[740 + i] = { name = "Duskwood Mission " .. i, zone = 38, level = 15, npc = 807, obj = { { { 808 } }, {}, {} }, ender = 807 } end`);
  assert.equal(keys(vm).filter(k => /pickup:74[123]/.test(k)).length, 1, 'all three, at his spot');
  // Talking to him: he offers only Mission 2.
  vm.run(`UnitGUID = (function(old) return function(u) if u == "npc" then return "Creature-0-5250-0-38-807-0000ABCD" end return old(u) end end)(UnitGUID)
    C_GossipInfo = C_GossipInfo or {}
    C_GossipInfo.GetAvailableQuests = function() return { { questID = 742, title = "Duskwood Mission 2" } } end
    STUB.FireEvent("GOSSIP_SHOW")`);
  const after = keys(vm).join(' ');
  assert.ok(after.includes('pickup:742'), after);
  assert.ok(!/pickup:741|pickup:743/.test(after), `the two he didn't offer are off: ${after}`);
  assert.ok(vm.chatLines().some(l => /Field Captain Palandar doesn't offer 2 of the quests/.test(l)) || vm.savedLines().some(l => /doesn't offer 2/.test(l)));
  // The next level: they're tried again.
  vm.run('STUB.player.level = 16');
  assert.ok(/pickup:741/.test(keys(vm).join(' ')), 'back at the next level');
});

test('a quest the game server doesn\'t have (the player, 2026-11-19: Season of Discovery\'s Duskwood Missions; Palandar isn\'t in Forever): never a step; asked once, kept', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil -- quests added after login: the index again
    N[807] = { name = "Field Captain Palandar", zone = 38, spawns = { [38] = { { 30, 60 } } }, friendly = "A" }
    N[808] = { name = "Deranged Ogre", zone = 38, spawns = { [38] = { { 31, 62 } } } }
    Q[7777] = { name = "Duskwood Mission I", zone = 38, level = 15, npc = 807, obj = { { { 808 } }, {}, {} }, ender = 807 }
    STUB.serverUnknown[7777] = true
    NS.db.routeKnown = nil`);
  assert.ok(!keys(vm).join(' ').includes('7777'), 'not while the server is asked');
  vm.advance(1);
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeKnown[7777])'), 'false', 'the server said no: kept');
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeKnown[702])'), 'true', 'a quest it has: kept too');
  assert.ok(!keys(vm).join(' ').includes('7777'));
  assert.ok(keys(vm).join(' ').includes('pickup:702'), 'the zone\'s real quest is still there');
});

test('quests not in this version of the game (the player, 2026-11-19): Questie\'s own hidden list when Questie is loaded; Season of Discovery\'s ids on Forever without it', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil -- quests added after login: the index again
    N[807] = { name = "Field Captain Palandar", zone = 38, spawns = { [38] = { { 30, 60 } } }, friendly = "A" }
    N[808] = { name = "Deranged Ogre", zone = 38, spawns = { [38] = { { 31, 62 } } } }
    Q[81730] = { name = "Duskwood Mission I", zone = 38, level = 15, npc = 807, obj = { { { 808 } }, {}, {} }, ender = 807 }`);
  // The server knows its title (as Forever's does): only the hidden list or the id range can tell.
  assert.ok(!keys(vm).join(' ').includes('81730'), 'without Questie, on Forever: a Season of Discovery id is left out');
  assert.ok(keys(vm).join(' ').includes('pickup:702'));
  // With Questie's list: what it hides is left out, whatever the id; what it doesn't, stays.
  vm.run('QuestieLoader = { _modules = { QuestieCorrections = { hiddenQuests = { [702] = true, [81730] = false } } } }');
  const ks = keys(vm).join(' ');
  assert.ok(!ks.includes('pickup:702'), `Questie hides 702: ${ks}`);
  assert.ok(ks.includes('pickup:81730'), 'and says 81730 is fine: its list wins over the id range');
});

test('the tracker sized by its corner shows more of Up next; the fold shows the current step alone; both kept (the player, 2026-11-19)', () => {
  const vm = session();
  // Eight more quests to pick up, each at its own spot along the zone.
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil -- quests added after login: the index again
    for i = 1, 8 do
      N[820 + i] = { name = "Giver " .. i, zone = 38, spawns = { [38] = { { 5 + i * 9, 95 } } }, friendly = "A" }
      Q[750 + i] = { name = "Errand " .. i, zone = 38, level = 15, npc = 820 + i, ender = 820 + i }
    end`);
  vm.slash('route');
  const shown = () => Array.from({ length: 12 }, (_, i) => vm.evaluate(`tostring(SpellmindRoute.next[${i + 1}].shown)`)).filter(x => x === 'true').length;
  assert.equal(shown(), 3, 'three until it\'s sized');
  // The player drags the corner: the size is kept, and more steps fit.
  vm.run('SpellmindRoute.height = 480; SpellmindRoute.grip.scripts.OnMouseUp(SpellmindRoute.grip)');
  assert.equal(vm.num('SpellmindDB.routeUI.h'), 480);
  assert.ok(shown() > 3, `more of Up next: ${shown()}`);
  assert.equal(vm.num('SpellmindRoute.height'), 480, 'the player\'s height kept');
  // The fold: the current step alone; the choice kept.
  vm.run('SpellmindRoute.fold.scripts.OnClick(SpellmindRoute.fold)');
  assert.equal(shown(), 0);
  assert.equal(vm.evaluate('tostring(SpellmindRoute.skip.shown)'), 'false');
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeUI.compact)'), 'true');
  assert.ok(vm.num('SpellmindRoute.height') < 150, 'short when folded');
  vm.run('SpellmindRoute.fold.scripts.OnClick(SpellmindRoute.fold)');
  assert.ok(shown() > 3, 'unfolded: back to the player\'s size');
});

// Where next (the player, 2026-11-19: a leveling guide sent them to Stormwind while Duskwood still had
// quests for them). Ironforge (3000 yards east of Loch Modan's corner): two quests from Thane Ironbelly.
// Westfall (9000 yards): three from Gryan, and one above the level that doesn't count.
const MORE = `
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  Q[710] = { name = "Forge Work", zone = 1537, level = 15, npc = 900 }
  Q[711] = { name = "Anvil Dust", zone = 1537, level = 16, npc = 900 }
  N[810] = { name = "Gryan Stoutmantle", zone = 40, spawns = { [40] = { { 56, 48 } } }, friendly = "A" }
  Q[712] = { name = "Westfall Stew", zone = 40, level = 14, npc = 810 }
  Q[713] = { name = "Harvest Golems", zone = 40, level = 15, npc = 810 }
  Q[714] = { name = "Murloc Fins", zone = 40, level = 16, npc = 810 }
  Q[715] = { name = "The Defias Lair", zone = 40, level = 22, req = 20, npc = 810 }
  -- These tests are about the way there and its time: a zone's XP volume in its rank and the way on after it
  -- (2026-11-29) are tested on their own.
  NS.Route.VOLUME_WEIGHT, NS.Route.LEAVE_MINUTES = 0, 0`;

test('Where next ranks a zone worth a level or more over a nearer one of a couple of quests, though that one\'s XP an hour is higher (the player, 2026-11-29: "we want to gain a level or two in a zone")', () => {
  const vm = newVM({ before: ZONE + MORE + `
    NS.Route.VOLUME_WEIGHT, NS.Route.LEAVE_MINUTES = 1, 5
    -- Ironforge's two quests: 6,000 XP, near. Westfall's three: 12,000, farther. A level is 14,400.
    LibQuestieDB.Support.Get = function(name) if name == "QuestXP" then return { db = {
      [710] = { 15, 3000 }, [711] = { 16, 3000 }, [712] = { 14, 4000 }, [713] = { 15, 4000 }, [714] = { 16, 4000 } } } end end` }).login().advance(9);
  const zs = vm.json('(function() local o = {} for _, z in ipairs(NS.Route.Zones(true)) do if not z.here then o[#o + 1] = { zone = z.zone, xph = math.floor(z.xph), levels = math.floor(z.levels * 100) / 100 } end end return o end)()');
  const list = Array.isArray(zs) ? zs : Object.values(zs);
  const ifg = list.find(z => z.zone === 'Ironforge'), wf = list.find(z => z.zone === 'Westfall');
  assert.ok(ifg.xph > wf.xph, `Ironforge pays more an hour: ${JSON.stringify(list)}`);
  assert.ok(wf.levels > ifg.levels, 'but Westfall is worth more of a level');
  assert.equal(list[0].zone, 'Westfall', JSON.stringify(list));
  assert.match(vm.evaluate(`(function() for _, z in ipairs(NS.Route.Zones()) do if z.zone == "Westfall" then return NS.Route.WhereText(z) end end end)()`), /0\.8 levels/);
});

test('done here, a zone next door with quests of your log comes first: the band, the zone held, the plan (the player, 2026-11-30: a quest just completed, its turn-in next door, and "Next: Desolace")', () => {
  const vm = newVM({ before: ZONE + MORE + `
    NS.Route.VOLUME_WEIGHT, NS.Route.LEAVE_MINUTES = 1, 5
    NS.Route.FINISH_MINUTES = 10 -- Ironforge counted as next door here (the default's 5: the test after)
    LibQuestieDB.Support.Get = function(name) if name == "QuestXP" then return { db = {
      [710] = { 15, 3000 }, [711] = { 16, 3000 }, [712] = { 14, 4000 }, [713] = { 15, 4000 }, [714] = { 16, 4000 } } } end end
    -- Done in Loch Modan; one in the log, complete, handed in at Ironforge (10 minutes away).
    local Q = STUB.qdb.quests
    Q[730] = { name = "Ironforge Errand", zone = 1537, level = 15, npc = 900, ender = 900 }
    STUB.quests = { { title = "Dun Morogh", isHeader = true }, { title = "Ironforge Errand", questID = 730, level = 15, complete = true } }
    for id = 700, 704 do STUB.completed[id] = true end` }).login().advance(9);
  vm.slash('route');
  assert.equal(vm.evaluate('NS.Route.Current() and "steps" or "none"'), 'none', 'done here');
  const best = vm.json('(function() for _, z in ipairs(NS.R.route.where) do if not z.here then return z.zone end end end)()');
  assert.equal(best, 'Westfall', 'Westfall ranks first');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Next: \|cffffd100Ironforge\|r \|cff888888\(1 quest to hand in there\)/);
  assert.equal(vm.json('NS.Route.GetNext().to'), vm.json('(function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Ironforge" then return z.area end end end)()'));
  const legs = vm.json('(function() local o = {} for _, z in ipairs(NS.R.route.trip.legs) do o[#o + 1] = z.zone end return o end)()');
  assert.equal(legs[0], 'Ironforge', JSON.stringify(legs));
});

test('a turn-in farther than RT.FINISH_MINUTES doesn\'t jump ahead of a better zone: it\'s ranked like any (the player, 2026-12-01: "it sent me to another zone by flight for 1 quest?")', () => {
  const vm = newVM({ before: ZONE + MORE + `
    NS.Route.VOLUME_WEIGHT, NS.Route.LEAVE_MINUTES = 1, 5
    LibQuestieDB.Support.Get = function(name) if name == "QuestXP" then return { db = {
      [710] = { 15, 3000 }, [711] = { 16, 3000 }, [712] = { 14, 4000 }, [713] = { 15, 4000 }, [714] = { 16, 4000 } } } end end
    local Q = STUB.qdb.quests
    Q[730] = { name = "Ironforge Errand", zone = 1537, level = 15, npc = 900, ender = 900 }
    STUB.quests = { { title = "Dun Morogh", isHeader = true }, { title = "Ironforge Errand", questID = 730, level = 15, complete = true } }
    for id = 700, 704 do STUB.completed[id] = true end` }).login().advance(9);
  vm.slash('route');
  assert.equal(vm.json('NS.Route.FINISH_MINUTES'), 5);
  assert.equal(vm.evaluate('tostring(NS.Route.FinishZone(NS.R.route))'), 'nil', 'Ironforge is 10 minutes away');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Next: \|cffffd100Westfall\|r/);
});

test('the player\'s own pace: the median of the recent ones, so a slow hunt doesn\'t make every kill slow (the player, 2026-11-30: "hunting a specific lion"); turn-ins together share their time', () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  vm.run(`SpellmindDB.routeUI.learn = {}
    local p = (function() NS.Route.KillSeconds(); for _, p in pairs(SpellmindDB.routeUI.learn) do return p end end)()
    for i = 1, 30 do p.kg[#p.kg + 1] = 20 end
    for i = 1, 10 do p.kg[#p.kg + 1] = 100 end`);
  assert.equal(vm.json('NS.Route.KillSeconds()'), 20, 'the slow ten aside');
  // Three turned in together after 12 minutes: 4 minutes each, not 12, 0 and 0.
  vm.run('NS.Route.LearnTurnIn(701)');
  vm.advance(30).run('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do p.since = 720 end end)()');
  vm.run('NS.Route.LearnTurnIn(701)');
  vm.advance(3).run('NS.Route.LearnTurnIn(702)');
  vm.advance(3).run('NS.Route.LearnTurnIn(703)');
  const qt = vm.json('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do return p.qt end end)()');
  // (The six seconds between them count too.)
  const last = qt.slice(-3);
  assert.ok(last.every(x => x === last[0] && Math.abs(x - 240) <= 3), JSON.stringify(qt));
});

test('the player\'s own pace: over RT.LEARN_QUEST_MAX between turn-ins isn\'t one quest (the player, 2026-11-30: 108 minutes since the last)', () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  vm.run('SpellmindDB.routeUI.learn = {}');
  vm.run('NS.Route.LearnTurnIn(701)');
  vm.run('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do p.since = 108 * 60 end end)()');
  vm.run('NS.Route.LearnTurnIn(701)');
  const p = vm.json('(function() for _, p in pairs(SpellmindDB.routeUI.learn) do return p end end)()');
  assert.equal(p.quests, 1, 'the first only');
  assert.equal(p.since, 0, 'the clock starts again');
});

test('Where next counts what a zone\'s quests open: the follow-ups after them, and quests at the level its XP takes you to (the player, 2026-11-28: Hillsbrad\'s "3 quests")', () => {
  const vm = newVM({ before: ZONE + MORE + `
    local Q = STUB.qdb.quests
    Q[716] = { name = "Stew Follow-Up", zone = 40, level = 15, npc = 810, single = { 713 } }
    Q[717] = { name = "Further Follow-Up", zone = 40, level = 16, npc = 810, single = { 716 } }
    Q[718] = { name = "At Seventeen", zone = 40, level = 17, req = 17, npc = 810 }
    Q[719] = { name = "Out of Reach", zone = 40, level = 25, req = 25, npc = 810 }
    -- Westfall's quests worth enough to take a level 15 at 2,944 / 14,400 past 17.
    LibQuestieDB.Support.Get = function(name) if name == "QuestXP" then return { db = {
      [712] = { 14, 9000 }, [713] = { 15, 9000 }, [714] = { 16, 9000 }, [716] = { 15, 9000 }, [717] = { 16, 9000 } } } end end` }).login().advance(9);
  // Level 15 with 11,456 to go, then 16,000 for 16, 17,700 for 17: 45,000 more is level 17.
  assert.equal(vm.num('NS.Route.LevelAfter(45000)'), 17);
  assert.equal(vm.num('NS.Route.LevelAfter(100)'), 15);
  const west = vm.json('(function() for _, z in ipairs(NS.Route.Zones(true)) do if z.zone == "Westfall" then return { q = z.quests, after = z.after, text = NS.Route.WhereText(z) } end end end)()');
  assert.equal(west.q, 3, 'open now: the stew, the golems, the fins');
  assert.equal(west.after, 3, 'after them: both follow-ups, and the one at 17 their XP takes you to; not the one at 25');
  assert.match(west.text.replace(/\|c[0-9a-f]{8}|\|r/g, ''), /^3 quests to pick up \(level 14–17\), \+3 after them · [\d.]+ levels?/, west.text);
  const zones = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.ZonesPart())'));
  assert.equal(zones.find(z => z.zone === 'Westfall').opensAfter, 3, 'the AI has it too');
});

test('XP an hour: the route\'s own pace only with a few turn-ins left, not for one (the player, 2026-11-29: "this route ~31k XP/hr" on a single turn-in)', () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  vm.run('NS.Route.Build()');
  assert.notEqual(vm.evaluate('tostring(NS.Route.RoutePace())'), 'nil', 'four turn-ins');
  vm.run('NS.Route.PACE_MIN_QUESTS = 5');
  assert.equal(vm.evaluate('tostring(NS.Route.RoutePace())'), 'nil', 'fewer than it takes');
  assert.equal(vm.evaluate('tostring(NS.Route.PaceText(NS.R.route))'), 'nil', 'nothing earned yet either: no pace line');
});

test('XP an hour: a kill quest\'s kills take time (RT.KILL_SECONDS): a kill-heavy quest isn\'t free XP', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.npcs[800].lvl = 15
    LibQuestieDB.Npc.minLevel = function(id) local n = STUB.qdb.npcs[id]; return n and n.lvl end
    LibQuestieDB.Npc.maxLevel = function(id) local n = STUB.qdb.npcs[id]; return n and n.lvl end
    STUB.objectives[700][1].type = "monster"` }).login().advance(9);
  vm.run('NS.Route.Build()');
  const withKills = vm.json('NS.Route.RoutePace()');
  vm.run('NS.Route.KILL_SECONDS = 0');
  const free = vm.json('NS.Route.RoutePace()');
  assert.ok(withKills < free, `${withKills} < ${free}`);
});

test('Where next: the zones by quests left for this character and the time to get there; the AI has it too', async () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  const zones = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.ZonesPart())'));
  assert.deepEqual(zones.map(z => z.zone), ['Loch Modan', 'Ironforge', 'Westfall'], 'here first while it has quests, then the nearer one');
  assert.equal(zones[0].here, true);
  assert.deepEqual([zones[1].toPickUp, zones[1].minutesAway], [2, 10]);
  assert.deepEqual([zones[2].toPickUp, zones[2].levels], [3, '14–16'], 'the one above the level left out');
  // The AI's advisor part carries it, and the app's contract takes it.
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.equal(part.whereNext.length, 3);
  const { validatePart } = await import('../../core/link/charstate.mjs');
  assert.equal(validatePart('advisor', part).ok, true);
  // Three steps left here: the tracker shows Where next, each line a pin at that zone's quest givers.
  vm.slash('route');
  assert.equal(vm.evaluate('SpellmindRoute.whereLabel:GetText()'), 'Where next');
  assert.equal(vm.evaluate('SpellmindRoute.where[2].text:GetText()'), '|cffffd100Ironforge:|r 2 quests to pick up (level 15–16) · 0.2 levels · |cff19ff195.9k XP/hr|r · about 10 min away');
  // A click on a zone: the arrow points the way there (steps still left here), marked; again: back.
  // (The steps here wait: the band says where you're going, and the first line is "Quest here instead".)
  vm.run('SpellmindRoute.where[3].scripts.OnClick(SpellmindRoute.where[3]); NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Westfall: Gryan Stoutmantle');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /On the way to.*Westfall/);
  // With both zones' XP an hour, to choose by (the player, 2026-11-29: not a "Stay in" line while questing here).
  assert.match(vm.evaluate('SpellmindRoute.where[1].text:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, ''),
    /^Quest here instead: Loch Modan, \d+ steps? · [\d.]+k XP\/hr here \([\d.]+k there\)$/);
  assert.equal(vm.evaluate('tostring(STUB.waypoints[1])'), 'nil', 'no pin');
  vm.run('SpellmindRoute.where[1].scripts.OnClick(SpellmindRoute.where[1]); NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /Kobold Candles/, 'back to the steps');
  // Chosen, then a zone change that isn't the chosen zone: the choice holds (until you arrive).
  vm.run('SpellmindRoute.where[2].scripts.OnClick(SpellmindRoute.where[2]); STUB.FireEvent("ZONE_CHANGED_NEW_AREA")');
  assert.notEqual(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
});

test('Where next: done here, the band names the next zone and Go pins it', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.slash('route');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Done here at your level.*Next: .*Ironforge/);
  assert.match(vm.evaluate('SpellmindRoute.nowSub:GetText()'), /2 quests to pick up \(level 15–16\) · 0\.2 levels · \|cff19ff195\.9k XP\/hr\|r · about 10 min away/);
  assert.equal(vm.evaluate('SpellmindRoute.whereLabel:GetText()'), 'Or');
  assert.match(vm.evaluate('SpellmindRoute.where[1].text:GetText()'), /Westfall/);
  vm.run('NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Ironforge: Thane Ironbelly', 'the arrow shows the way');
  assert.equal(vm.evaluate('tostring(STUB.waypoints[1])'), 'nil', 'no pin');
});

test('Where next shows with plenty left here, so a zone can be chosen (the player, 2026-11-19: in Loch Modan, Wetlands couldn\'t be)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('NS.Route.WHERE_ZONES = 1');
  vm.slash('route');
  assert.ok(vm.num('select(2, NS.Route.Progress()) - select(1, NS.Route.Progress())') > 1, 'plenty left');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.whereLabel.shown)'), 'true');
  assert.match(vm.evaluate('SpellmindRoute.where[1].text:GetText()'), /Ironforge/);
  // The chosen one among them, however it ranks.
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  assert.match(vm.evaluate('NS.Route.WhereLines(NS.R.route)[1].zone'), /Westfall/);
});

test('done here, the zone suggested next is locked in once you leave, as if chosen, until you arrive (the player, 2026-11-29: it changed from Desolace to Hillsbrad on the way)', () => {
  const vm = newVM({ before: ZONE + MORE + `
    STUB.quests = { { title = "Loch Modan", isHeader = true } }
    STUB.completed[702], STUB.completed[703], STUB.completed[704] = true, true, true` }).login().advance(9);
  vm.slash('route');
  const next = vm.json('NS.Route.WhereLines(NS.R.route)[1].zone');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), new RegExp(`Done here.*Next:.*${next}`));
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil', 'still in Loch Modan: only a suggestion');
  // A /reload before leaving (the session's note gone): it's kept.
  vm.run('NS.R.routeNext = nil');
  // Off on the way (another zone, not the one suggested): it's where you're going now.
  const other = next === 'Westfall' ? [1455, 'Ironforge'] : [1436, 'Westfall'];
  vm.run(`STUB.player.map, STUB.player.zone = ${other[0]}, "${other[1]}"; NS.Route.Build(); NS.Route.Draw()`);
  assert.notEqual(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
  assert.equal(vm.evaluate('tostring(NS.R.routeAimAuto)'), 'true');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, ''), new RegExp(`On the way to ${next} \\(heading there\\)`));
  // Arrived: done, the route plans its quests.
  const there = next === 'Westfall' ? [1436, 'Westfall'] : [1455, 'Ironforge'];
  vm.run(`STUB.player.map, STUB.player.zone = ${there[0]}, "${there[1]}"; NS.Route.Build()`);
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
});

test('following a plan, a step into a zone not in it heads back to the plan\'s zone, "(the plan)" (the player, 2026-12-01: in Stranglethorn, back over the line, the route planned Duskwood)', () => {
  const vm = newVM({ before: ZONE + MORE + 'NS.Route.TRIP_LEGS = 2' }).login().advance(9);
  vm.slash('route');
  const legs = vm.json('(function() local o = {} for _, z in ipairs(NS.R.route.trip.legs) do o[#o + 1] = z.zone end return o end)()');
  assert.deepEqual(legs.length, 2);
  assert.equal(legs[0], 'Loch Modan');
  vm.run('NS.Route.StartTrip(NS.R.route.trip); NS.Route.Build()');
  assert.equal(vm.json('NS.Route.Following().at'), 1, 'in its first zone: noted');
  // Over the line into the zone that isn't in the plan.
  const out = legs[1] === 'Westfall' ? [1455, 'Ironforge'] : [1436, 'Westfall'];
  vm.run(`STUB.player.map, STUB.player.zone = ${out[0]}, "${out[1]}"; NS.Route.Build(); NS.Route.Draw()`);
  vm.run('NS.Route.Draw()');
  assert.equal(vm.evaluate('tostring(NS.R.routeAimAuto)'), 'true');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, ''), /On the way to Loch Modan \(the plan\)/);
  // Back in: the route plans it again.
  vm.run('STUB.player.map, STUB.player.zone = 1432, "Loch Modan"; NS.Route.Build()');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
  assert.equal(vm.evaluate('NS.R.route.zone'), 'Loch Modan');
});

test('the zone chosen is kept through a /reload, for that character only', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  const area = vm.evaluate('tostring(NS.R.routeAim)');
  const saved = vm.json('SpellmindDB.routeUI.aims');
  const keys = Object.keys(saved);
  assert.equal(keys.length, 1);
  assert.ok(!/Tester|Player/i.test(keys[0]), 'a hash, not the name');
  // A reload: memory gone, the saved one back.
  vm.run('NS.R.routeAim, NS.R.routeAimLoaded = nil, nil; NS.Route.Build(); NS.Route.Refresh()');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), area);
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /On the way to.*Westfall/);
  // Another character: not theirs.
  vm.run('STUB.player.guid = "Player-1-00000002"; NS.R.routeAim, NS.R.routeAimLoaded = nil, nil; NS.Route.Build()');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
});

test('a narrow window wraps a long line (the player, 2026-11-19: it cut them off) and moves what\'s under it down', () => {
  const vm = session();
  vm.slash('route');
  const top = i => vm.num(`select(5, SpellmindRoute.next[${i}]:GetPoint())`);
  const gap = top(1) - top(2);
  assert.equal(gap, 15, 'one line each');
  // The first line wraps to two (the game measures 26).
  vm.run('SpellmindRoute.next[1].GetStringHeight = function() return 26 end; NS.Route.Draw()');
  assert.equal(top(1) - top(2), 30, 'the next line under both of its lines');
});

// The flight map in Loch Modan: Thelsamar where the player stands (1200, 800 in the world), Sentinel
// Hill at Gryan's spot in Westfall (10680, 960).
const TAXI = `
  GetTaxiMapID = function() return 1415 end
  NumTaxiNodes = function() return 3 end
  TaxiNodeName = function(i) return ({ "Thelsamar, Loch Modan", "Sentinel Hill, Westfall", "Menethil Harbor, Wetlands" })[i] end
  TaxiNodeGetType = function(i) return ({ "CURRENT", "REACHABLE", "NONE" })[i] end
  TaxiNodePosition = function(i) return ({ { 0.1, 0.1 }, { 0.89, 0.12 }, { 0.3, 0.3 } })[i][1], ({ { 0.1, 0.1 }, { 0.89, 0.12 }, { 0.3, 0.3 } })[i][2] end`;

test('travel by a flight path the character knows (the player, 2026-11-19): Westfall by air is nearer than Ironforge on foot', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  const spots = vm.json('NS.State.Me().flightSpots');
  assert.deepEqual(Object.keys(spots).sort(), ['Sentinel Hill, Westfall', 'Thelsamar, Loch Modan'], 'the known ones, not the one it doesn\'t know');
  assert.equal(Math.round(-spots['Sentinel Hill, Westfall'].y), 10680, 'west is +y: 10680 yards east is y = -10680');
  const zones = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.ZonesPart())'));
  assert.deepEqual(zones.map(z => z.zone), ['Loch Modan', 'Westfall', 'Ironforge']);
  assert.deepEqual([zones[1].minutesAway, zones[1].via], [5, 'fly Thelsamar to Sentinel Hill']);
  assert.equal(zones[2].via, undefined, 'Ironforge on foot');
  vm.slash('route');
  assert.equal(vm.evaluate('SpellmindRoute.where[2].text:GetText()'), '|cffffd100Westfall:|r 3 quests to pick up (level 14–16) · 0.2 levels · |cff19ff197.9k XP/hr|r · about 5 min away by flight');
});

test('the flight map\'s spots are trusted only when the one you stand at comes out where you stand', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(TAXI + '; TaxiNodePosition = function(i) return 0.5, 0.5 end; STUB.FireEvent("TAXIMAP_OPENED")');
  const spots = vm.json('NS.State.Me().flightSpots');
  assert.deepEqual(Object.keys(spots), ['Thelsamar, Loch Modan'], 'just the one under your feet');
  assert.equal(Math.round(-spots['Thelsamar, Loch Modan'].y), 1200);
});

test('the hearthstone: its landing spot noted after it\'s used; used for travel only when it\'s ready', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  // Bound in Westfall; the player hearths there and the spot is noted, then walks back to Loch Modan.
  vm.run(`GetBindLocation = function() return "Sentinel Hill" end
    GetItemCount = function(id) return id == 6948 and 1 or 0 end
    STUB.hearthCD = 0
    GetItemCooldown = function(id) return 0, STUB.hearthCD end
    STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1436, "Westfall", 0.56, 0.48
    STUB.FireEvent("UNIT_SPELLCAST_SUCCEEDED", "player", "cast", 8690)`); vm.advance(6);
  assert.equal(vm.evaluate('NS.State.Me().hearthSpot.name'), 'Sentinel Hill');
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1432, "Loch Modan", 0.40, 0.40; NS.R.routeWhere = nil');
  let zones = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.ZonesPart())'));
  const west = () => zones.find(z => z.zone === 'Westfall');
  assert.deepEqual([west().minutesAway, west().via], [1, 'hearthstone to Sentinel Hill']);
  // On its cooldown: on foot again.
  vm.run('STUB.hearthCD = 3600; NS.R.routeWhere = nil');
  zones = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.ZonesPart())'));
  assert.equal(west().via, undefined);
  assert.equal(west().minutesAway, 30);
});

test('Where next pins a real quest giver, not the empty middle of a spread-out group (the player, 2026-11-19: Wetlands)', () => {
  // Gryan at (50, 40), the Saldeans at (56, 46) and (58, 48): one group, its middle (54.7, 44.7) empty.
  const vm = newVM({ before: ZONE + MORE + `
    local N = STUB.qdb.npcs
    N[810].spawns = { [40] = { { 50, 40 } } }
    N[811] = { name = "Farmer Saldean", zone = 40, spawns = { [40] = { { 56, 46 } } }, friendly = "A" }
    N[812] = { name = "Salma Saldean", zone = 40, spawns = { [40] = { { 58, 48 } } }, friendly = "A" }
    STUB.qdb.quests[713].npc = 811
    STUB.qdb.quests[714].npc = 812` }).login().advance(9);
  const z = vm.json('(function() for _, z in ipairs(NS.Route.Zones(true)) do if z.zone == "Westfall" then return z.spot end end end)()');
  assert.deepEqual([z.x, z.y, z.giver], [56, 46, 'Farmer Saldean'], 'the giver nearest the middle (54.7, 44.7), where nobody stands');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.Route.Zones()) do if z.zone == "Westfall" then return z end end end)())');
  vm.slash('route');
  vm.run('NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Westfall: Farmer Saldean');
});

// The arrow. Loch Modan's rats (the first step) are around (20.2, 20.5); the player at (40, 40) on a
// 3000 x 2000 yard map: about 595 yards west and 390 north.
test('the arrow: points at the current step from where you face, with the yards; green straight on', () => {
  const vm = session();
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'true', 'shown with the tracker');
  const c = vm.json('NS.Route.Current()');
  const west = (40 - c.x) * 30, north = (40 - c.y) * 20;
  const angle = Math.atan2(west, north);
  vm.run('NS.Route.ArrowUpdate()');
  assert.equal(vm.num('math.floor(SpellmindArrow.yards + 0.5)'), Math.round(Math.hypot(west, north)));
  assert.ok(Math.abs(vm.num('SpellmindArrow.tex.rotation') - angle) < 1e-6, 'facing north: turned left, toward the north-west');
  assert.match(vm.evaluate('SpellmindArrow.dist:GetText()'), /^\d+ yd$/);
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /Kobold Candles/);
  // Facing it: no turn, green.
  vm.run(`STUB.player.facing = ${angle}; NS.Route.ArrowUpdate()`);
  assert.ok(Math.abs(vm.num('SpellmindArrow.tex.rotation')) < 1e-6);
  // Facing west: it's to the right (clockwise, a negative turn).
  vm.run(`STUB.player.facing = ${Math.PI / 2}; NS.Route.ArrowUpdate()`);
  assert.ok(Math.abs(vm.num('SpellmindArrow.tex.rotation') - (angle - Math.PI / 2)) < 1e-6);
  // Standing on it (a kill step: inside its area, which says so).
  vm.run(`STUB.player.x, STUB.player.y = ${c.x / 100}, ${c.y / 100}; NS.Route.ArrowUpdate()`);
  assert.match(vm.evaluate('SpellmindArrow.dist:GetText()'), /You're there|You're in the area/);
  assert.equal(vm.evaluate('tostring(SpellmindArrow.tex.shown)'), 'false');
  // In an instance: no position, and it says so.
  vm.run('STUB.player.facing = false; NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.dist:GetText()'), /No position in here/);
});

test('the arrow, done here: to the next zone\'s giver on foot, or to the flight master to fly from', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.slash('route');
  vm.run('NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Ironforge: Thane Ironbelly');
  assert.ok(vm.num('SpellmindArrow.yards') > 2000, 'into the next zone');
  // Knowing the flight paths: Westfall by air is best, and the arrow points at the flight master first.
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED"); NS.Route.Build(); NS.Route.Draw(); NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Flight master at Thelsamar');
  assert.equal(vm.evaluate('SpellmindArrow.sub:GetText()'), 'then fly to Sentinel Hill', 'it lands in Westfall');
  assert.match(vm.evaluate('SpellmindArrow.dist:GetText()'), /You're there/, 'standing at it');
});

test('the arrow: right-click hides it (kept), /sm arrow brings it back; closing the tracker hides it', () => {
  const vm = session();
  vm.slash('route');
  vm.run('SpellmindArrow.scripts.OnClick(SpellmindArrow, "RightButton")');
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'false');
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeUI.arrowOff)'), 'true');
  vm.run('NS.Route.Draw()');
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'false', 'stays hidden');
  vm.slash('arrow');
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'true');
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'false', 'closed with the tracker');
});

test('a follow-up is planned after the turn-in that opens it (the player, 2026-11-19: Calor\'s next Worgen in the Woods); not one behind a quest done elsewhere', () => {
  const vm = newVM({ before: ZONE + `
    local Q = STUB.qdb.quests
    -- Kobold Candles (700, in the log, turned in to Kadrell here) opens Kobold Wicks (706) from Kadrell, then Kobold Wax (707).
    Q[706] = { name = "Kobold Wicks", zone = 38, level = 15, npc = 801, single = { 700 }, obj = { { { 800 } }, {}, {} }, ender = 801 }
    Q[707] = { name = "Kobold Wax", zone = 38, level = 16, npc = 801, single = { 706 }, ender = 801 }
    -- One behind a quest neither done nor on the route stays out.
    Q[708] = { name = "Far Errand", zone = 38, level = 15, npc = 801, single = { 9999 }, ender = 801 }` }).login().advance(9);
  const ks = keys(vm);
  const at = k => ks.findIndex(x => x.split(',').includes(k));
  assert.ok(at('turnin:700') >= 0 && at('pickup:706') >= 0, `planned: ${ks}`);
  assert.ok(at('turnin:700') <= at('pickup:706'), 'picked up after the turn-in');
  assert.ok(at('do:706') > at('pickup:706') && at('turnin:706') >= at('do:706'));
  assert.ok(at('pickup:707') >= at('turnin:706'), 'two steps down the chain');
  assert.ok(!ks.join(' ').includes(':708'), 'not behind a quest done elsewhere');
  // At Kadrell's stop: the turn-in before the pick up it opens.
  const stop = ks[at('pickup:706')].split(',');
  assert.ok(stop.indexOf('turnin:700') < stop.indexOf('pickup:706'), `in the stop: ${stop}`);
});

test('the follow-up after a turn-in is its own line in the stop, not counted with the pick up before it', () => {
  const vm = session();
  vm.run('NS.Route.Build()');
  const gs = JSON.parse(vm.evaluate(`NS.State.JSON.encode((function()
    for _, s in ipairs(NS.R.route.stops) do if s.key:find("pickup:703") then
      local o = {} for _, g in ipairs(NS.Route.Groups(s)) do o[#o + 1] = g.kind .. ":" .. g.goals[1].q .. "x" .. #g.goals end return o end end end)())`));
  assert.deepEqual(gs, ['turnin:702x1', 'pickup:703x1', 'turnin:703x1'], 'three lines, in order (its pick up and troggs are steps before it)');
});

test('levels: a quest in the log to +3 is done on the route; +4 and up wait for the level; in a group, two more', () => {
  const vm = newVM({ before: ZONE + `
    table.insert(STUB.quests, { title = "Orange Errand", questID = 720, level = 19 })
    table.insert(STUB.quests, { title = "Red Errand", questID = 721, level = 20 })
    STUB.questsOnMap = { [1432] = { { questID = 720, x = 0.3, y = 0.3 }, { questID = 721, x = 0.31, y = 0.31 } } }
    STUB.grouped = false
    IsInGroup = function() return STUB.grouped end` }).login().advance(9);
  let ks = keys(vm).join(' ');
  assert.ok(!ks.includes('do:720') && !ks.includes('do:721'), `solo: +4 and +5 wait: ${ks}`);
  assert.deepEqual(vm.json('NS.R.route.later').sort(), ['Orange Errand', 'Red Errand']);
  vm.run('STUB.grouped = true');
  ks = keys(vm).join(' ');
  assert.ok(ks.includes('do:720') && !ks.includes('do:721'), 'in a group: +4 done, +5 still later');
  // Done in the group, then solo again: the turn-in is still on the route (free XP at any level).
  vm.run('STUB.grouped = false; STUB.quests[#STUB.quests].complete = true; STUB.qdb.quests[721] = { name = "Red Errand", zone = 38, level = 20, ender = 801 }');
  ks = keys(vm).join(' ');
  assert.ok(ks.includes('turnin:721'), `a done one above the level: its turn-in stays: ${ks}`);
  assert.ok(!vm.json('NS.R.route.later').includes('Red Errand'));
});

test('talking to a giver to turn in doesn\'t mark the follow-up he\'ll give after as one he doesn\'t offer (the player, 2026-11-19: Calor); what he shows clears an old mark', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.quests[706] = { name = "Kobold Wicks", zone = 38, level = 15, npc = 801, single = { 700 }, obj = { { { 800 } }, {}, {} }, ender = 801 }` }).login().advance(9);
  assert.ok(keys(vm).join(' ').includes('pickup:706'), 'planned');
  // At Kadrell, to turn in: he offers nothing to pick up yet.
  vm.run(`UnitGUID = (function(old) return function(u) if u == "npc" then return "Creature-0-5250-0-38-801-0000ABCD" end return old(u) end end)(UnitGUID)
    C_GossipInfo = C_GossipInfo or {}
    C_GossipInfo.GetAvailableQuests = function() return {} end
    STUB.FireEvent("GOSSIP_SHOW")`);
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeNotOffered[706])'), 'nil', 'not marked: it waits on Kobold Candles');
  assert.ok(keys(vm).join(' ').includes('pickup:706'), 'still planned');
  // An old mark (from before this fix): cleared when he shows it.
  vm.run('SpellmindDB.routeNotOffered[706] = 15; table.remove(STUB.quests, 2); STUB.completed[700] = true; NS.Route.Build()');
  assert.ok(!keys(vm).join(' ').includes('pickup:706'), 'off while marked');
  vm.run('C_GossipInfo.GetAvailableQuests = function() return { { questID = 706, title = "Kobold Wicks" } } end; STUB.FireEvent("GOSSIP_SHOW")');
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeNotOffered[706])'), 'nil');
  assert.ok(keys(vm).join(' ').includes('pickup:706'), 'back on the route');
});

test('a quest is done on the route to +2 solo (the AI\'s review: leave a +3 one until closer), +4 in a group; orange ones picked up for later', () => {
  const vm = newVM({ before: ZONE + `
    STUB.qdb.quests[729] = { name = "Hard Pick Up", zone = 38, level = 18, npc = 802, ender = 802 }
    STUB.qdb.quests[730] = { name = "Orange Pick Up", zone = 38, level = 19, npc = 802, ender = 802 }
    STUB.qdb.quests[731] = { name = "Red Pick Up", zone = 38, level = 20, npc = 802, ender = 802 }
    STUB.qdb.npcs[809] = { name = "Lonely Hermit", zone = 38, spawns = { [38] = { { 8, 92 } } }, friendly = "A" }
    STUB.qdb.quests[732] = { name = "Hermit's Errand", zone = 38, level = 19, npc = 809, ender = 809 }
    STUB.grouped = false
    IsInGroup = function() return STUB.grouped end` }).login().advance(9);
  let ks = keys(vm).join(' ');
  assert.ok(ks.includes('pickup:729') && !ks.includes('turnin:729'), `solo, +3: picked up for later, not done: ${ks}`);
  assert.ok(ks.includes('pickup:730') && !ks.includes('turnin:730'), `solo, +4: picked up for later, not done: ${ks}`);
  assert.ok(!ks.includes(':731'), `solo, +5: not at all: ${ks}`);
  assert.ok(!ks.includes(':732'), `+4 from a giver the route doesn't pass: no detour: ${ks}`);
  vm.run('STUB.player.x, STUB.player.y = 0.085, 0.915');
  assert.ok(keys(vm).join(' ').includes('pickup:732'), 'standing by that giver: picked up for later');
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40');
  assert.equal(vm.evaluate(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do
    if g.q == 730 then return NS.Route.GoalText(g) end end end end)()`), 'Pick up |cffffff00[19]|r Orange Pick Up |cff888888· 1,430 XP|r |cff888888(for later)|r');
  vm.run('STUB.grouped = true');
  ks = keys(vm).join(' ');
  assert.ok(ks.includes('turnin:729') && ks.includes('turnin:730'), `in a group: +3 and +4 done: ${ks}`);
  assert.ok(ks.includes('pickup:731') && !ks.includes('turnin:731'), `in a group: +5 for later: ${ks}`);
});

// The world map: a canvas 1000 x 667 showing Loch Modan.
const MAP = `
  WorldMapFrame.canvas = CreateFrame("Frame", nil, WorldMapFrame)
  WorldMapFrame.canvas:SetSize(1000, 667)
  function WorldMapFrame:GetCanvas() return self.canvas end
  STUB.mapShown = 1432
  function WorldMapFrame:GetMapID() return STUB.mapShown end`;

test('OpenMap\'s stitched map: the steps drawn whichever zone is underneath, past its edge, over its art; redrawn as its view moves (the player, 2026-12-22)', () => {
  const vm = session();
  vm.run(MAP);
  // A stand-in OpenMap (its API, docs/api.md): stitched, its art up to level 5000, callbacks kept.
  vm.run(`OpenMapAPI = { stitched = true, cbs = {} }
    function OpenMapAPI.IsStitched() return OpenMapAPI.stitched end
    function OpenMapAPI.ArtTopLevel() return 5000 end
    function OpenMapAPI.RegisterCallback(owner, ev, fn) OpenMapAPI.cbs[ev] = fn end`);
  vm.slash('route');
  const M = 'NS.Route.marks';
  assert.equal(vm.num(`${M}.shown`), 5, 'on the route\'s own map');
  assert.ok(vm.num(`${M}.layer:GetFrameLevel()`) > 5000, 'over the stitched art');
  const own = vm.json(`(function() local _, _, _, x, y = ${M}.dots[1]:GetPoint(); return { x = x, y = y } end)()`);
  // The neighbour to the east underneath (near the border, or zoomed): the same steps, a map's width to the left.
  vm.run('STUB.mapShown = 1455; OpenMapAPI.cbs.OpenMap_ViewChanged("OpenMap_ViewChanged", 0.5, 0.5, 3)');
  assert.equal(vm.num(`${M}.shown`), 5, 'still drawn');
  const there = vm.json(`(function() local _, _, _, x, y = ${M}.dots[1]:GetPoint(); return { x = x, y = y } end)()`);
  assert.ok(Math.abs(there.x - (own.x - 1000)) < 1 && Math.abs(there.y - own.y) < 1, JSON.stringify({ own, there }));
  assert.equal(vm.evaluate(`tostring(${M}.areas[1].shown)`), 'true', 'its area too');
  // Blizzard's own map (not stitched): another zone shows none, as before.
  vm.run('OpenMapAPI.stitched = false; NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.shown`), 0);
});

test('the world map: each step still to do numbered at its spot, its objective\'s area shaded (the player, 2026-11-19)', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  const M = 'NS.Route.marks';
  assert.equal(vm.num(`${M}.shown`), 5, 'five steps, five dots');
  assert.equal(vm.evaluate(`${M}.dots[1].num:GetText()`), '1');
  // The rats' area (around 20.2, 20.5): at least 2.5% each way, so 50 x 33 on the canvas.
  const a = vm.json(`(function() local t = ${M}.areas[1]; local _, _, _, x, y = t:GetPoint(); return { x = x, y = y, w = t.width, h = t.height, shown = t.shown } end)()`);
  assert.ok(Math.abs(a.x - 201.7) < 0.5 && Math.abs(a.y + 136.7) < 0.5, JSON.stringify(a));
  assert.ok(Math.abs(a.w - 50) < 0.01 && Math.abs(a.h - 33.35) < 0.01, JSON.stringify(a));
  assert.equal(a.shown, true);
  assert.equal(vm.evaluate(`tostring(${M}.areas[2] and ${M}.areas[2].shown)`), 'true', 'Ironband\'s troggs too');
  assert.equal(vm.evaluate(`tostring(${M}.dots[2].scripts.OnClick)`), 'nil', 'hover only: no pin');
  // The rats done: their dot and area go; the numbers stay the tracker's.
  vm.run('STUB.objectives[700][1].numFulfilled = 8; STUB.quests[2].complete = true; STUB.FireEvent("QUEST_LOG_UPDATE")');
  assert.equal(vm.num(`${M}.shown`), 4);
  assert.equal(vm.evaluate(`${M}.dots[1].num:GetText()`), '2');
  assert.equal(vm.evaluate('SpellmindRoute.step:GetText()'), '4 steps left');
  // Another map shown: none; the tracker closed: none.
  vm.run('STUB.mapShown = 1436; NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.shown`), 0);
  vm.run('STUB.mapShown = 1432; NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.shown`), 4);
  vm.slash('route');
  assert.equal(vm.num(`${M}.shown`), 0, 'closed with the tracker');
  assert.equal(vm.evaluate(`tostring(${M}.dots[1].shown)`), 'false');
});

test('the world map: a step that waits on an earlier one is dimmed, its tooltip says which (the player, 2026-11-28: This Land Was Their Land\'s turn-in, picked up at step 1)', () => {
  // Mountaineer's Report gone: Kadrell's stop is only Kobold Candles' turn-in, after the rats.
  const vm = newVM({ before: ZONE + 'table.remove(STUB.quests, 3)' }).login().advance(9);
  vm.run(MAP);
  vm.slash('route');
  const ks = keys(vm);
  assert.deepEqual(ks.slice(0, 2), ['do:700', 'turnin:700'], ks.join(' '));
  vm.run('NS.Route.DrawMap()');
  const dot = k => vm.json(`(function() for _, d in pairs(NS.Route.marks.dots) do if d.shown and d.index == ${k} then
    return { alpha = d:GetAlpha(), waits = d.waits } end end end)()`);
  assert.deepEqual(dot(1), { alpha: 1 }, 'the current step: as bright as ever');
  assert.deepEqual(dot(2), { alpha: 0.45, waits: 1 }, 'the turn-in waits on the rats');
  assert.deepEqual(dot(3), { alpha: 1 }, 'Ironband\'s: all of it can be done once there');
  const tip = vm.json(`(function() local out = {}
    GameTooltip.SetOwner, GameTooltip.Show = function() end, function() end
    GameTooltip.SetText = function(_, t) out[#out + 1] = t end
    GameTooltip.AddLine = function(_, t) out[#out + 1] = t end
    for _, d in pairs(NS.Route.marks.dots) do if d.shown and d.index == 2 then d.scripts.OnEnter(d) end end
    return out end)()`);
  assert.equal(tip[0], 'Step 2');
  assert.equal(tip[tip.length - 1], 'After step 1', JSON.stringify(tip));
  // The minimap's next-step pin too.
  vm.run('NS.RoutePins.Refresh()');
  assert.deepEqual(vm.json('{ n = NS.RoutePins.points.next.num, waits = NS.RoutePins.points.next.waits, sub = NS.RoutePins.points.next.sub }'),
    { n: '2', waits: 1, sub: 'After step 1' });
  // The rats done: nothing waits.
  vm.run('STUB.objectives[700][1].numFulfilled = 8; STUB.quests[2].complete = true; STUB.FireEvent("QUEST_LOG_UPDATE"); NS.Route.DrawMap()');
  assert.equal(vm.evaluate('tostring(NS.Route.StopWaits(NS.R.route.stops[2]))'), 'nil');
});

test('the route on stays on: open again after a /reload and at login; the X turns it off, kept (the player, 2026-11-19)', () => {
  let vm = session();
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeUI.on)'), 'true');
  vm = reloadVM(vm, { before: ZONE }).login().advance(5);
  assert.equal(vm.evaluate('tostring(SpellmindRoute and SpellmindRoute.shown)'), 'true', 'open again after the /reload');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Kobold Candles/);
  vm.run('SpellmindRoute.close.scripts.OnClick(SpellmindRoute.close)');
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeUI.on)'), 'nil');
  assert.ok(vm.chatLines().some(l => /The route is off\. \/sm route, or Settings, brings it back\./.test(l)));
  vm = reloadVM(vm, { before: ZONE }).login().advance(5);
  assert.equal(vm.evaluate('tostring(SpellmindRoute and SpellmindRoute.shown or false)'), 'false', 'off stays off');
});

test('the Route tab (the player, 2026-11-19: the route is a core feature, not a switch in Settings): its switches, every step with Skip, where next with Aim', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(MAP);
  vm.run('NS.Panel.Show("route")');
  const drawn = () => { const v = vm.json('SpellmindPanel.drawn'); return Array.isArray(v) ? v : Object.values(v || {}); };
  const rowOf = text => drawn().findIndex(x => x.kind === 'item' && typeof x.text === 'string' && x.text.includes(text)) + 1;
  const click = (row, k = 1) => vm.run(`SpellmindPanel.rows[${row}].actions[${k}].scripts.OnClick(SpellmindPanel.rows[${row}].actions[${k}], "LeftButton")`);
  assert.equal(vm.evaluate('SpellmindPanel.tabs[3].text:GetText()'), 'Route');
  // Off: the switch, the arrow's and the map's dimmed, no steps.
  assert.ok(rowOf('Quest route') > 0);
  assert.equal(drawn().filter(x => x.kind === 'head').map(x => x.text).join(','), 'Quest route');
  click(rowOf('Quest route'));
  assert.equal(vm.evaluate('tostring(SpellmindRoute.shown)'), 'true', 'on: the tracker opens');
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'true');
  // On: the steps, numbered, the current one "now"; where next; the arrow's and map's switches.
  const heads = drawn().filter(x => x.kind === 'head').map(x => x.text);
  assert.deepEqual(heads.slice(0, 3), ['Quest route', 'Steps', 'Where next']);
  const first = drawn()[rowOf('1.|r ') - 1];
  assert.match(first.text, /Kobold Candles/);
  assert.match(first.right, /now/);
  assert.match(drawn()[rowOf('Quest route') - 1].sub, /5 steps left · Loch Modan/);
  // Skip the first from here: the tracker moves on; Unskip brings it back.
  click(rowOf('1.|r '));
  assert.equal(vm.evaluate('NS.Route.Current().key'), 'turnin:700,turnin:701');
  assert.match(drawn()[rowOf('1.|r ') - 1].right, /skipped/);
  click(rowOf('1.|r '));
  assert.equal(vm.evaluate('NS.Route.Current().key'), 'do:700');
  // Aim at a zone: the arrow's target.
  click(rowOf('Westfall'));
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), '40');
  // The arrow and the map's steps off from here.
  click(rowOf('The arrow'));
  assert.equal(vm.evaluate('tostring(SpellmindArrow.shown)'), 'false');
  click(rowOf('Steps on the world map'));
  assert.equal(vm.num('NS.Route.marks.shown'), 0);
  // The quick asks: Review my route and Why this order?, with the route on.
  assert.equal(vm.evaluate('SpellmindPanel.asks[1].text:GetText()'), 'Ask: Review my route');
  assert.equal(vm.evaluate('SpellmindPanel.asks[2].text:GetText()'), 'Ask: Why this order?');
  assert.match(vm.evaluate('NS.Panel.RouteQuestion("ROUTE_REVIEW")'), /Review my quest route/);
  // The tracker's owl opens this tab.
  vm.run('NS.Panel.Show("quests"); SpellmindRoute.owl.scripts.OnClick(SpellmindRoute.owl)');
  assert.equal(vm.evaluate('NS.Panel.tab'), 'route');
  // Off again from here.
  click(rowOf('Quest route'));
  assert.equal(vm.evaluate('tostring(SpellmindRoute.shown)'), 'false');
});

test('the AI gets the route (advisor.route): the steps in words, without live counts; the contract takes it', async () => {
  const vm = session();
  vm.slash('route');
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.equal(part.route.zone, 'Loch Modan');
  assert.deepEqual([part.route.step, part.route.of], [1, 5]);
  assert.deepEqual(part.route.steps, ['1. do Kobold Candles (at 20, 21)', '2. turn in Kobold Candles, Mountaineer\'s Report to Mountaineer Kadrell (at 50, 52)',
    '3. pick up Ironband\'s Excavation (level 15) from Prospector Ironband (at 85, 85)', '4. do Ironband\'s Excavation (at 88, 84)',
    '5. turn in Ironband\'s Excavation to Prospector Ironband; pick up Ironband Wants Help (level 16) from Prospector Ironband; turn in Ironband Wants Help to Prospector Ironband (at 85, 85)'],
    'each with where it is (the AI searched the web for a giver\'s place)');
  const { validatePart } = await import('../../core/link/charstate.mjs');
  assert.equal(validatePart('advisor', part).ok, true);
  vm.slash('route');
  assert.equal(JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())')).route, undefined, 'the route off: not sent');
});

test('the map\'s layer goes over the map\'s art, under its points of interest (seen in game: it was under the art)', () => {
  const vm = session();
  vm.run(MAP + `
    WorldMapFrame.canvas:SetFrameLevel(5)
    function WorldMapFrame:GetPinFrameLevelsManager()
      return { GetValidFrameLevel = function(self, kind) return kind == "PIN_FRAME_LEVEL_AREA_POI" and 600 or 50 end }
    end`);
  vm.slash('route');
  assert.equal(vm.num('SpellmindRouteMap:GetFrameLevel()'), 599);
  vm.run('WorldMapFrame.GetPinFrameLevelsManager = nil; NS.Route.DrawMap()');
  assert.equal(vm.num('SpellmindRouteMap:GetFrameLevel()'), 105, 'no levels to ask: well over the canvas');
});

test('the tracker\'s place is kept through a /reload (the player, 2026-11-19), and its size', () => {
  let vm = session();
  vm.slash('route');
  // Dragged: the game re-anchors it to the screen's corner.
  vm.run('SpellmindRoute:SetPoint("TOPLEFT", UIParent, "TOPLEFT", 120, -80); SpellmindRoute.scripts.OnDragStop(SpellmindRoute)');
  assert.deepEqual(vm.json('SpellmindDB.routeUI.pos'), ['TOPLEFT', 'TOPLEFT', 120, -80]);
  vm.run('SpellmindRoute:SetSize(400, 420); SpellmindRoute.grip.scripts.OnMouseUp(SpellmindRoute.grip)');
  vm = reloadVM(vm, { before: ZONE }).login().advance(5);
  const p = vm.json('(function() local a, _, _, x, y = SpellmindRoute:GetPoint(); return { a, 0, 0, x, y } end)()');
  assert.deepEqual([p[0], p[3], p[4]], ['TOPLEFT', 120, -80], 'where it was left');
  assert.equal(vm.num('SpellmindRoute:GetWidth()'), 400);
  assert.equal(vm.num('SpellmindRoute:GetHeight()'), 420);
});

test('a window shorter than what it shows scrolls (the player, 2026-11-19: the text ran out of it)', () => {
  const vm = session();
  vm.slash('route');
  // The sections are the scroll's content, so the window clips them.
  assert.equal(vm.evaluate('tostring(SpellmindRoute.next[1].parent == SpellmindRoute.content)'), 'true');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.away[1].parent == SpellmindRoute.content)'), 'true');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.where[1].parent == SpellmindRoute.content)'), 'true');
  // Sized short: the content is taller than the room between the band and the credit line.
  vm.run('SpellmindDB.routeUI.h = 160; NS.Route.Draw()');
  assert.equal(vm.num('SpellmindRoute:GetHeight()'), 160);
  const contentH = vm.num('SpellmindRoute.content:GetHeight()');
  const bandH = vm.num('SpellmindRoute.band:GetHeight()');
  const room = 160 - (36 + bandH + 4) - 50;
  assert.ok(contentH > room, `content ${contentH} > room ${room}: it scrolls`);
  // The wheel scrolls it, within its range.
  vm.run('SpellmindRoute.scroll.GetVerticalScrollRange = function() return 40 end; SpellmindRoute.scroll.scripts.OnMouseWheel(SpellmindRoute.scroll, -1)');
  assert.equal(vm.num('SpellmindRoute.scroll.vscroll'), 30);
  vm.run('SpellmindRoute.scroll.GetVerticalScroll = function() return 30 end; SpellmindRoute.scroll.scripts.OnMouseWheel(SpellmindRoute.scroll, -1)');
  assert.equal(vm.num('SpellmindRoute.scroll.vscroll'), 40, 'not past its end');
  // Folded: no scroll.
  vm.run('SpellmindRoute.fold.scripts.OnClick(SpellmindRoute.fold)');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.scroll.shown)'), 'false');
});

test('two steps at one spot (a pick up and its turn-in, the objectives between): their dots side by side, not one on the other', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  vm.run(`NS.R.route = { map = 1432, zone = "Loch Modan", stops = {
      { x = 50, y = 50, key = "pickup:901", goals = { { kind = "pickup", q = 901, title = "A" } } },
      { x = 30, y = 30, key = "do:901", goals = { { kind = "do", q = 901, title = "A" } } },
      { x = 50.2, y = 50.1, key = "turnin:901", goals = { { kind = "turnin", q = 901, title = "A" } } } } }
    NS.Route.DrawMap()`);
  const at = k => vm.json(`(function() local _, _, _, x, y = NS.Route.marks.dots[${k}]:GetPoint(); return { x, y } end)()`);
  const [a, c] = [at(1), at(3)];
  assert.equal(vm.evaluate('NS.Route.marks.dots[3].num:GetText()'), '3');
  assert.equal(c[0] - a[0], vm.num('NS.Route.DOT') + 2, 'beside it, to the right');
  assert.ok(Math.abs(c[1] - a[1]) < 1, 'on the same line');
  const b = at(2);
  assert.deepEqual(b, [300, -200.1], 'one on its own spot stays there');
});

test('the way to a chosen zone on the map (the player, 2026-11-19: with the pins gone it showed nothing): a green » on each map that has it', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(MAP);
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  const M = 'NS.Route.marks';
  // On Loch Modan's map: its steps set aside on the way; Gryan is off this map, so a mark on its edge toward Westfall.
  vm.run('NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.shown`), 0);
  assert.equal(vm.num(`${M}.legsShown`), 1);
  assert.equal(vm.evaluate(`${M}.legs[1].tip[1]`), 'Toward Westfall');
  // On Westfall's: Gryan, where the arrow heads; no steps (they're Loch Modan's).
  vm.run('STUB.mapShown = 1436; NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.shown`), 0);
  assert.equal(vm.num(`${M}.legsShown`), 1);
  const at = vm.json(`(function() local _, _, _, x, y = ${M}.legs[1]:GetPoint(); return { x, y } end)()`);
  assert.ok(Math.abs(at[0] - 560) < 0.5 && Math.abs(at[1] + 320.2) < 0.5, JSON.stringify(at));
  assert.equal(vm.evaluate(`${M}.legs[1].tip[1]`), 'Westfall: Gryan Stoutmantle');
  // By air: the flight master on Loch Modan's map too.
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED"); NS.Route.Build(); STUB.mapShown = 1432; NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.legsShown`), 2, 'the flight master, then the edge toward where it lands');
  assert.equal(vm.evaluate(`${M}.legs[1].tip[1]`), 'Flight master at Thelsamar');
  assert.equal(vm.evaluate(`${M}.legs[2].tip[1]`), 'Toward Westfall');
  // Back to the steps: none.
  vm.run('NS.R.routeAim = nil; NS.Route.DrawMap()');
  assert.equal(vm.num(`${M}.legsShown`), 0);
});

test('the route\'s line on the map (the player, 2026-11-19, as NeverQuestAlone\'s): you to the current step in gold, live; on through the steps; a switch', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  const M = 'NS.Route.marks';
  const line = k => vm.json(`{ from = ${M}.lines[${k}].from, to = ${M}.lines[${k}].to, color = ${M}.lines[${k}].color, shown = ${M}.lines[${k}].shown }`);
  assert.equal(vm.num(`${M}.linesShown`), 5, 'you to step 1, then on through steps 2 to 5');
  const first = line(1);
  assert.deepEqual(first.from.map(Math.round), [400, -267], 'from where you stand');
  assert.deepEqual(first.to.map(Math.round), [202, -137], 'to the rats');
  assert.deepEqual(first.color.slice(0, 3), [1, 0.82, 0], 'gold');
  assert.deepEqual(line(2).color.slice(0, 3), [0.62, 0.49, 1], 'then purple');
  // You move: the line follows, the rest stays.
  vm.run('STUB.player.x = 0.5; NS.Route.MapLive()');
  assert.deepEqual(line(1).from.map(Math.round), [500, -267]);
  // The switch (the Route tab's): off, none.
  vm.run('NS.Route.SetLines(false)');
  assert.equal(vm.num(`${M}.linesShown`), 0);
  assert.equal(vm.num(`${M}.shown`), 5, 'the dots stay');
  vm.run('NS.Route.SetLines(true)');
  assert.equal(vm.num(`${M}.linesShown`), 5);
});

test('the line to a chosen zone: green, from you through its legs, on the continent\'s map', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(MAP);
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  vm.run('STUB.mapShown = 1415; NS.Route.DrawMap()');
  const M = 'NS.Route.marks';
  assert.equal(vm.num(`${M}.linesShown`), 1, 'you to Gryan');
  const l = vm.json(`{ from = ${M}.lines[1].from, to = ${M}.lines[1].to, color = ${M}.lines[1].color }`);
  assert.deepEqual(l.color.slice(0, 3), [0.3, 0.95, 0.4]);
  // Eastern Kingdoms here is 12000 x 8000 on a 1000 x 667 canvas: you at (1200, 800), Gryan at (10680, 960).
  assert.deepEqual(l.from.map(Math.round), [100, -67]);
  assert.deepEqual(l.to.map(Math.round), [890, -80]);
});

// The minimap: 140 px across, 200 yards to its rim (70 px), so 0.35 px a yard.
test('the minimap (the player, 2026-11-19): the current step, on the rim with an arrow when it\'s farther; the next one in view; a switch', () => {
  const vm = session();
  vm.slash('route');
  const P = 'NS.RoutePins.pins';
  vm.run('NS.RoutePins.Update(true)');
  // The rats: 595 yards west, 390 north: off the minimap, so on its rim toward them, with the arrow.
  assert.equal(vm.evaluate(`tostring(${P}[1].shown)`), 'true');
  assert.equal(vm.evaluate(`tostring(${P}[1].onEdge)`), 'true');
  assert.equal(vm.evaluate(`tostring(${P}[1].arrow.shown)`), 'true');
  assert.equal(vm.evaluate(`${P}[1].num:GetText()`), '1');
  const rim = vm.json(`(function() local _, _, _, x, y = ${P}[1]:GetPoint(); return { x, y } end)()`);
  assert.ok(rim[0] < 0 && rim[1] > 0, 'up and to the left: north-west');
  assert.ok(Math.hypot(rim[0], rim[1]) < 70, 'inside the rim');
  assert.equal(vm.evaluate(`tostring(${P}[2].shown)`), 'false', 'Kadrell, the next, is out of view');
  // Close to the rats: in view, where they are; Kadrell still out.
  vm.run('STUB.player.x, STUB.player.y = 0.22, 0.22; NS.Route.Draw(); NS.RoutePins.Update(true)');
  assert.equal(vm.evaluate(`tostring(${P}[1].onEdge)`), 'nil');
  const at = vm.json(`(function() local _, _, _, x, y = ${P}[1]:GetPoint(); return { x, y } end)()`);
  const c = vm.json('NS.Route.Current()');
  assert.ok(Math.abs(at[0] - (c.x - 22) * 30 * 0.35) < 0.5 && Math.abs(at[1] - (22 - c.y) * 20 * 0.35) < 0.5, JSON.stringify([at, c.x, c.y]));
  // The next in view: a wider minimap.
  vm.run('STUB.minimapRadius = 2000; NS.RoutePins.Update(true)');
  assert.equal(vm.evaluate(`tostring(${P}[2].shown)`), 'true');
  assert.equal(vm.evaluate(`${P}[2].num:GetText()`), '2');
  // A turning minimap, facing west: north (the rats) is now to the right.
  vm.run(`STUB.minimapRadius = 200; STUB.cvars.rotateMinimap = "1"; STUB.player.facing = ${Math.PI / 2}; NS.RoutePins.Update(true)`);
  const turned = vm.json(`(function() local _, _, _, x, y = ${P}[1]:GetPoint(); return { x, y } end)()`);
  assert.ok(Math.abs(turned[0] - at[1]) < 0.5 && Math.abs(turned[1] + at[0]) < 0.5, 'facing west: north to the right, west up: ' + JSON.stringify([at, turned]));
  // The switch: off, none.
  vm.run('STUB.cvars.rotateMinimap = nil; NS.Route.SetMinimap(false)');
  assert.equal(vm.evaluate(`tostring(${P}[1].shown)`), 'false');
  vm.run('NS.Route.SetMinimap(true)');
  assert.equal(vm.evaluate(`tostring(${P}[1].shown)`), 'true');
  // The tracker closed: none.
  vm.slash('route');
  assert.equal(vm.evaluate(`tostring(${P}[1].shown)`), 'false');
});

test('a zone on another continent says how: "by boat" (the player, 2026-11-19: Ashenvale\'s minutes didn\'t say)', () => {
  const vm = session();
  assert.equal(vm.evaluate('NS.Route.WhereText({ quests = 6, inLog = 0, minutes = 12, how = "boat" })'), '6 quests to pick up · about 12 min away by boat');
});

test('done here: no Up next, and no gap where it would be', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.nextLabel.shown)'), 'false');
  const bandBottom = -(36 + vm.num('SpellmindRoute.band:GetHeight()'));
  const top = 36 + vm.num('SpellmindRoute.band:GetHeight()') + 4; // the scroll's top, under the band
  // The first section under the band (the way there when it shows, else "Or") starts right under it.
  const first = vm.evaluate('tostring(SpellmindRoute.wayLabel.shown)') === 'true' ? 'wayLabel' : 'whereLabel';
  const orY = vm.num(`select(5, SpellmindRoute.${first}:GetPoint())`);
  assert.ok(orY > -24, `${first} right under the band: ${orY} (band ends at ${bandBottom}, scroll at -${top})`);
});

test('Where next is worked out again when the hearthstone comes off its cooldown, and when a flight map notes paths', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(`GetBindLocation = function() return "Sentinel Hill" end
    GetItemCount = function(id) return id == 6948 and 1 or 0 end
    STUB.hearthStart = GetTime()
    GetItemCooldown = function(id) return STUB.hearthStart, 60 end
    STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1436, "Westfall", 0.56, 0.48`);
  vm.run('NS.World.NoteHearth()');
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1432, "Loch Modan", 0.40, 0.40');
  vm.slash('route');
  const west = () => JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.ZonesPart())')).find(z => z.zone === 'Westfall');
  assert.equal(west().via, undefined, 'on its cooldown: on foot');
  // The minute passes: the route is built again, and the hearthstone counts.
  vm.advance(63);
  assert.equal(vm.evaluate('NS.R.route.where and (function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z.via end end end)()'), 'hearthstone to Sentinel Hill');
  // A flight map opened: worked out again too.
  vm.run('NS.R.routeWhere = { at = GetTime(), area = 38, level = 15, list = {} }');
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  vm.advance(2);
  assert.ok(vm.num('#NS.R.routeWhere.list') > 0, 'the stale (empty) count replaced');
  assert.ok(vm.num('#NS.R.route.where') > 0, 'and the route built again');
});

test('a flight that lands short of the zone says where (the player, 2026-11-19: "fly on to Wetlands" with no path there)', () => {
  const vm = session();
  const z = (land) => `{ zone = "Wetlands", land = ${land} }`;
  assert.equal(vm.evaluate(`NS.Route.LandText(${z('{ name = "Thelsamar, Loch Modan" }')})`), 'then fly to Thelsamar, and on to Wetlands from there');
  assert.equal(vm.evaluate(`NS.Route.LandText(${z('{ name = "Menethil Harbor, Wetlands" }')})`), 'then fly to Menethil Harbor');
  // On the map: the landing spot is its own green mark, the line through it.
  const v2 = newVM({ before: ZONE + MORE }).login().advance(9);
  v2.run(MAP);
  v2.run(TAXI + '; TaxiNodeName = function(i) return ({ "Thelsamar, Loch Modan", "Sentinel Hill, Elwynn", "Menethil Harbor, Wetlands" })[i] end; STUB.FireEvent("TAXIMAP_OPENED")');
  v2.slash('route');
  v2.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)()); STUB.mapShown = 1415; NS.Route.DrawMap()');
  assert.equal(v2.num('NS.Route.marks.legsShown'), 2, 'the flight master; where it lands and the quest giver, one stacked mark');
  assert.equal(v2.evaluate('NS.Route.marks.legs[2].tip[1]'), 'Land at Sentinel Hill');
  assert.equal(v2.evaluate('NS.Route.marks.legs[2].tip[2]'), 'Then on to Westfall from there');
  assert.equal(v2.evaluate('NS.Route.marks.legs[2].num:GetText()'), '»2', 'two legs in it');
});

// A detour (the player, 2026-11-19): Thane's Errand (750, done) is handed in to Thane Ironbelly in
// Ironforge, and opens Thane's Second Errand (751, from him), whose rats are here in Loch Modan.
const DETOUR = `
  table.insert(STUB.quests, { title = "Thane's Errand", questID = 750, level = 15, complete = true })
  local Q = STUB.qdb.quests
  Q[750] = { name = "Thane's Errand", zone = 38, level = 15, ender = 900 }
  Q[751] = { name = "Thane's Second Errand", zone = 38, level = 15, npc = 900, single = { 750 }, obj = { { { 800 } }, {}, {} }, ender = 801 }`;

test('routes across zones: a detour to hand in a quest elsewhere when what it opens here pays for the trip', () => {
  const vm = newVM({ before: ZONE + DETOUR }).login().advance(9);
  const ks = keys(vm);
  const at = k => ks.findIndex(x => x.split(',').includes(k));
  assert.ok(at('turnin:750') >= 0, `the turn-in in Ironforge: ${ks}`);
  assert.ok(at('pickup:751') >= 0 && at('do:751') > at('pickup:751') && at('turnin:751') >= at('do:751'), `then the follow-up, back here: ${ks}`);
  assert.ok(at('turnin:750') <= at('pickup:751'));
  // That stop is Ironforge's: its own map, and the tracker says so.
  const stop = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("turnin:750") then return { map = s.map, zone = s.zoneName } end end end)()`);
  assert.deepEqual(stop, { map: 1455, zone: 'Ironforge' });
  assert.equal(vm.evaluate('tostring(NS.R.route.elsewhere.Ironforge)'), 'nil', 'not under Elsewhere any more');
  vm.slash('route');
  const lines = [1, 2, 3, 4].map(k => vm.evaluate(`SpellmindRoute.next[${k}]:GetText()`));
  assert.ok(lines.some(l => /^\|cffb48cff\d+\.\|r \|cffffd100In Ironforge:\|r Turn in Thane's Errand to Thane Ironbelly/.test(l)), JSON.stringify(lines));
  // The AI's steps name the zone too.
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.ok(part.route.steps.some(s => /In Ironforge: .*turn in Thane's Errand/.test(s)), JSON.stringify(part.route.steps));
});

test('no detour when another zone pays better: the turn-in waits under Elsewhere', () => {
  const vm = newVM({ before: ZONE + MORE + DETOUR }).login().advance(9);
  const ks = keys(vm).join(' ');
  assert.ok(!ks.includes('turnin:750') && !ks.includes(':751'), ks);
  assert.ok(vm.evaluate('NS.R.route.elsewhere.Ironforge[1].q') === '750' || vm.num('NS.R.route.elsewhere.Ironforge[1].q') === 750);
});

test('the map shows a stop on its own map: the Ironforge turn-in on Ironforge\'s, not on Loch Modan\'s', () => {
  const vm = newVM({ before: ZONE + DETOUR }).login().advance(9);
  vm.run(MAP);
  vm.slash('route');
  const shownHere = vm.num('NS.Route.marks.shown');
  vm.run('STUB.mapShown = 1455; NS.Route.DrawMap()');
  assert.equal(vm.num('NS.Route.marks.shown'), 1, 'the one in Ironforge');
  assert.ok(shownHere >= 3, `Loch Modan's: ${shownHere}`);
});

// The Deadmines (area 1581; its way in is in Westfall): Red Silk Bandanas (1001) from Gryan at Sentinel
// Hill, open now; Collecting Memories (1002) opens after The Defias Brotherhood (1003), from Gryan too,
// whose trappers are in Westfall.
const PREP = `
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  N[810] = { name = "Gryan Stoutmantle", zone = 40, spawns = { [40] = { { 56, 48 } } }, friendly = "A" }
  N[830] = { name = "Defias Trapper", zone = 40, spawns = { [40] = { { 50, 60 }, { 51, 61 } } } }
  Q[1001].npc, Q[1001].ender = 810, 810
  Q[1003] = { name = "The Defias Brotherhood", zone = 40, level = 14, npc = 810, obj = { { { 830 } }, {}, {} }, ender = 810 }
  Q[1002].npc, Q[1002].ender, Q[1002].single = 810, 810, { 1003 }`;

test('dungeon prep (the player, 2026-11-19): its quests, the questline that opens the locked one, across zones, then the way in', () => {
  const vm = newVM({ before: ZONE + PREP }).login().advance(9);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const ks = keys(vm);
  const at = k => ks.findIndex(x => x.split(',').includes(k));
  for (const k of ['pickup:1001', 'pickup:1003', 'do:1003', 'turnin:1003', 'pickup:1002', 'enter:0']) assert.ok(at(k) >= 0, `${k}: ${ks}`);
  assert.ok(at('pickup:1003') < at('do:1003') && at('do:1003') < at('turnin:1003') && at('turnin:1003') <= at('pickup:1002'), `the questline in order: ${ks}`);
  assert.equal(at('enter:0'), ks.length - 1, 'the way in last');
  assert.ok(!ks.join(' ').includes('turnin:1001'), 'the dungeon\'s own turn-ins wait for the run');
  assert.ok(!ks.join(' ').includes(':700'), 'not this zone\'s quests: it\'s the dungeon\'s plan');
  // Westfall's stops say so; the tracker says what it's for.
  vm.slash('route');
  assert.equal(vm.evaluate('SpellmindRoute.title:GetText()'), 'Route · The Deadmines prep');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /In Westfall:/);
  const door = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do if s.key == "enter:0" then return { map = s.map, x = s.x, y = s.y, text = NS.Route.StopText(s) } end end end)()`);
  assert.deepEqual([door.map, door.x, door.y], [1436, 42.6, 71.8]);
  assert.match(door.text, /In Westfall:.*Enter The Deadmines/);
});

test('dungeon prep: a dungeon\'s quest given inside is "Pick up in the run", not "No known spot" (the player, 2026-11-28: Fallen in the Fen, Heartwoven)', () => {
  const vm = newVM({ before: ZONE + PREP + `
    STUB.qdb.quests[1001].npc = nil` }).login().advance(9);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const ks = keys(vm).join(' ');
  assert.ok(!ks.includes('pickup:1001'), ks);
  const away = vm.json('NS.Route.AwayLines(NS.R.route)').join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(away, /Pick up in the run: Red Silk Bandanas/, away);
  assert.doesNotMatch(away, /No known spot/, away);
});

test('in a dungeon (the player, 2026-11-29): no position, so the run\'s list: its quests and what\'s left (an item\'s droppers), what to pick up inside, what\'s done', () => {
  const vm = newVM({ before: ZONE + PREP + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    N[860] = { name = "Defias Pirate", zone = 1581, spawns = { [1581] = { { 50, 50 } } } }
    N[861] = { name = "Captain Greenskin", zone = 1581, spawns = {} }
    Q[1001].obj = { {}, {}, { { 8801 } } }
    Q[1004] = { name = "The Captain's Head", zone = 1581, level = 18, npc = 810, ender = 810 }
    Q[1005] = { name = "Greenskin's Request", zone = 1581, level = 18, npc = 861 }
    local items = { [8801] = { name = "Red Silk Bandana", drops = { 860 } } }
    LibQuestieDB.Item = { name = function(id) return items[id] and items[id].name end, npcDrops = function(id) return items[id] and items[id].drops end }
    LibQuestieDB.Quest.objectives = function(id) local q = Q[id]; if q then return q.obj or { {}, {}, {} } end end
    LibQuestieDB.Quest.finishedBy = function(id) local q = Q[id]; if q and q.ender then return { { q.ender }, {} } end end
    table.insert(STUB.quests, { title = "The Deadmines", isHeader = true })
    table.insert(STUB.quests, { title = "Red Silk Bandanas", questID = 1001, level = 17 })
    table.insert(STUB.quests, { title = "The Captain's Head", questID = 1004, level = 18, complete = true })
    STUB.objectives[1001] = { { text = "Red Silk Bandana: 3/10", type = "item", numFulfilled = 3, numRequired = 10 } }` }).login().advance(9);
  vm.slash('route');
  // Inside: no map position.
  vm.run('STUB.instance = { name = "The Deadmines", type = "party" }; STUB.player.map = nil; STUB.FireEvent("ZONE_CHANGED_NEW_AREA")');
  vm.advance(3);
  vm.run('NS.Route.Build(); NS.Route.Draw()');
  const strip = s => s.replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.equal(strip(vm.evaluate('SpellmindRoute.now:GetText()')), 'In The Deadmines: 2 things to do here');
  assert.equal(vm.evaluate('SpellmindRoute.awayLabel:GetText()'), 'This run');
  const lines = vm.json('(function() local t = {} for _, l in ipairs(SpellmindRoute.away) do if l.shown then t[#t + 1] = l:GetText() end end return t end)()').map(strip);
  assert.deepEqual(lines, [
    'Red Silk Bandanas: Red Silk Bandana: 3/10 (Defias Pirate)',
    'Done: The Captain\'s Head (turn in outside to Gryan Stoutmantle)',
    'Pick up Greenskin\'s Request from Captain Greenskin',
    '1 quest to turn in outside after the run',
  ]);
  // The bandanas looted: the count moves without a rebuild.
  vm.run('STUB.objectives[1001][1].numFulfilled = 4; STUB.objectives[1001][1].text = "Red Silk Bandana: 4/10"; STUB.FireEvent("QUEST_LOG_UPDATE")');
  assert.match(strip(vm.evaluate('SpellmindRoute.away[1]:GetText()')), /4\/10/);
});

test('dungeon prep with nothing left to do inside: no "Enter" step, though the run isn\'t remembered after a /reload (the player, 2026-11-29: sent back in to turn in outside)', () => {
  const vm = newVM({ before: ZONE + PREP + `
    STUB.completed[1003] = true; STUB.completed[1002] = true
    table.insert(STUB.quests, { title = "The Deadmines", isHeader = true })
    table.insert(STUB.quests, { title = "Red Silk Bandanas", questID = 1001, level = 17, complete = true })` }).login().advance(9);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const ks = keys(vm).join(' ');
  assert.ok(!ks.includes('enter:0'), `no way in: ${ks}`);
  assert.ok(ks.includes('turnin:1001'), `the turn-in outside: ${ks}`);
  // Not complete yet: the way in again.
  vm.run('STUB.quests[#STUB.quests].complete = false');
  assert.ok(keys(vm).join(' ').includes('enter:0'));
});

test('planning a dungeon: a Back to questing button in the window; questing: none (the player, 2026-11-28)', () => {
  const vm = newVM({ before: ZONE + PREP }).login().advance(9);
  vm.slash('route');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.quit.shown)'), 'false', 'questing: nothing to go back to');
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.quit.shown)'), 'true');
  assert.equal(vm.evaluate('SpellmindRoute.quit.text:GetText()'), 'Back to questing');
  // Nothing left to do before the run: still there.
  vm.run('NS.Route.ENTRANCES = {}; NS.Route.SetMode("dungeon", "The Deadmines"); NS.R.route.stops = {}; NS.Route.Draw()');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.quit.shown)'), 'true', 'with nothing left too');
  vm.run('SpellmindRoute.quit.scripts.OnClick(SpellmindRoute.quit)');
  assert.equal(vm.evaluate('SpellmindRoute.title:GetText()'), 'Route · Loch Modan');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.quit.shown)'), 'false');
});

test('dungeon prep: no way in known, the game\'s marker for its quest in the log is the way in (the player, 2026-11-28: Excavation Site: Wetlands\' prep was "Nothing left here")', () => {
  const vm = newVM({ before: ZONE + PREP + `
    table.insert(STUB.quests, { title = "The Deadmines", isHeader = true })
    table.insert(STUB.quests, { title = "Red Silk Bandanas", questID = 1001, level = 17 })
    STUB.questsOnMap = { [1432] = { { questID = 1001, x = 0.62, y = 0.33 } } }` }).login().advance(9);
  vm.run('NS.Route.ENTRANCES = {}; NS.Route.SetMode("dungeon", "The Deadmines")');
  const door = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do if s.key == "enter:0" then return { map = s.map, x = s.x, y = s.y, text = NS.Route.StopText(s) } end end end)()`);
  assert.ok(door, vm.evaluate('NS.State.JSON.encode(NS.R.route.stops)'));
  assert.ok(Math.abs(door.x - 62) < 0.01 && Math.abs(door.y - 33) < 0.01, JSON.stringify(door));
  assert.match(door.text.replace(/\|c[0-9a-f]{8}|\|r/g, ''), /Enter The Deadmines \(around 62, 33 in Loch Modan\)/);
});

test('Where next: a dungeon quest whose giver has no spot isn\'t counted to pick up (the player, 2026-11-28: Excavation Site: Wetlands said "2 to pick up", both from inside)', () => {
  const vm = newVM({ before: ZONE + PREP + `
    STUB.lfg = { { 1, "The Deadmines", 17, 26 } }
    STUB.UseLFG()` }).login().advance(9);
  vm.run(ITEM_START(1581));
  assert.deepEqual(vm.json('NS.Route.DungeonPicks()'), [{ name: 'The Deadmines', range: '17–26', log: 0, now: 1 }],
    'Red Silk Bandanas only: The Defias Brotherhood starts from an item dropped inside');
});

// The Defias Brotherhood (1003) started by an item, Defias Orders (8800), that Mr. Smite (840) drops,
// as Lost Relic Carry starts from a Titan Relic (the player, 2026-11-28).
const ITEM_START = where => `
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  Q[1003].npc = nil
  N[840] = { name = "Mr. Smite", zone = ${where}, spawns = { [${where}] = { { 30, 70 }, { 31, 71 } } } }
  local items = { [8800] = { name = "Defias Orders", drops = { 840 } } }
  local startedBy = LibQuestieDB.Quest.startedBy
  LibQuestieDB.Quest.startedBy = function(id) if id == 1003 then return { {}, {}, { 8800 } } end return startedBy(id) end
  LibQuestieDB.Item = { name = function(id) return items[id] and items[id].name end, npcDrops = function(id) return items[id] and items[id].drops end }`;

test('questing: Where next names a dungeon at your level with quests for you; a click plans its prep (the player, 2026-11-28)', () => {
  const vm = newVM({ before: ZONE + PREP + `
    STUB.lfg = { { 1, "The Deadmines", 17, 26 }, { 2, "Ragefire Chasm", 13, 18 } }
    STUB.UseLFG()` }).login().advance(9);
  vm.slash('route');
  const picks = vm.json('NS.R.route.dungeons');
  assert.deepEqual(picks, [{ name: 'The Deadmines', range: '17–26', log: 0, now: 2 }], 'Red Silk Bandanas and The Defias Brotherhood; Ragefire Chasm has nothing for you');
  const lines = vm.json('(function() local t = {} for _, b in ipairs(SpellmindRoute.where) do if b.shown then t[#t + 1] = b.text:GetText() end end return t end)()')
    .map(l => l.replace(/\|c[0-9a-f]{8}|\|r/g, ''));
  assert.ok(lines.includes('Dungeon: The Deadmines (17–26) · 2 to pick up'), JSON.stringify(lines));
  vm.run('for _, b in ipairs(SpellmindRoute.where) do if b.zone and b.zone.dungeon then b.scripts.OnClick(b) end end');
  assert.equal(vm.evaluate('SpellmindRoute.title:GetText()'), 'Route · The Deadmines prep');
  assert.equal(vm.evaluate('tostring(NS.R.route.dungeons)'), 'nil', 'none while planning one');
});

test('dungeon prep: a chain\'s step started by an item dropped in the dungeon holds up the steps after it (the player, 2026-11-28: Prehistoric Prism shown as a pick up before Lost Relic Carry)', () => {
  const vm = newVM({ before: ZONE + PREP }).login().advance(9);
  vm.run(ITEM_START(1581));
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const ks = keys(vm).join(' ');
  assert.ok(ks.includes('pickup:1001'), `the open quest still: ${ks}`);
  assert.ok(!ks.includes(':1003') && !ks.includes(':1002'), `nothing of the held-up chain: ${ks}`);
  const away = vm.json('NS.Route.AwayLines(NS.R.route)').join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(away, /The Defias Brotherhood starts from Defias Orders \(Mr\. Smite drops it, in The Deadmines\)/, away);
  assert.match(away, /After The Defias Brotherhood: Collecting Memories \(Deadmines\)/, away);
  assert.doesNotMatch(away, /No known spot/, 'said what starts it, not "no known spot"');
  vm.slash('route');
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.ok(part.route.waiting.some(w => /Collecting Memories \(Deadmines\) \(after The Defias Brotherhood\)/.test(w)), JSON.stringify(part.route));
});

test('dungeon prep: a chain\'s step started by an item dropped outside: looted where its dropper is, then the next step', () => {
  const vm = newVM({ before: ZONE + PREP }).login().advance(9);
  vm.run(ITEM_START(40));
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const ks = keys(vm);
  const at = k => ks.findIndex(x => x.split(',').includes(k));
  for (const k of ['pickup:1003', 'do:1003', 'turnin:1003', 'pickup:1002']) assert.ok(at(k) >= 0, `${k}: ${ks}`);
  assert.ok(at('pickup:1003') <= at('do:1003') && at('turnin:1003') <= at('pickup:1002'), `in order: ${ks}`);
  const stop = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "pickup" and g.q == 1003 then return { map = s.map, x = s.x, y = s.y, text = NS.Route.GoalText(g) } end end end end)()`);
  assert.equal(stop.map, 1436, 'in Westfall');
  assert.ok(Math.abs(stop.x - 30.5) < 1 && Math.abs(stop.y - 70.5) < 1, JSON.stringify(stop));
  assert.equal(stop.text.replace(/\|c[0-9a-f]{8}|\|r/g, ''), 'Loot Defias Orders from Mr. Smite to start [14] The Defias Brotherhood · 1,080 XP');
});

test('dungeon prep: inside, the way in is done and its spot learned; done quests are turned in after the run; back to questing', () => {
  const vm = newVM({ before: ZONE + PREP + `
    table.insert(STUB.quests, { title = "Red Silk Bandanas", questID = 1001, level = 17 })` }).login().advance(9);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  vm.slash('route');
  // Standing at the door in Westfall, then inside.
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1436, "Westfall", 0.43, 0.72; NS.Route.ArrowUpdate()');
  vm.run('STUB.instance = { name = "The Deadmines", type = "party" }; STUB.FireEvent("PLAYER_ENTERING_WORLD")');
  assert.equal(vm.evaluate('tostring(NS.Route.Entered("The Deadmines"))'), 'true');
  const learned = vm.json('SpellmindDB.routeEntrances.deadmines');
  assert.deepEqual([learned.map, Math.round(learned.x), Math.round(learned.y)], [1436, 43, 72], 'where you went in');
  // The run's done: back outside with the bandanas.
  vm.run('STUB.instance = nil; STUB.quests[#STUB.quests].complete = true; NS.Route.Build()');
  const ks = keys(vm);
  assert.ok(ks.some(k => k.includes('turnin:1001')), `the turn-in after the run: ${ks}`);
  assert.ok(!ks.some(k => k.includes('enter:0')), 'the way in done');
  // Back in Loch Modan, questing again.
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1432, "Loch Modan", 0.40, 0.40; NS.Route.SetMode("questing")');
  assert.ok(keys(vm).some(k => k.includes('do:700')), 'this zone\'s quests again');
  assert.equal(vm.evaluate('SpellmindRoute.title:GetText()'), 'Route · Loch Modan');
});

test('the Route tab and the Dungeons tab: Prep a dungeon, back to questing', () => {
  const vm = newVM({ before: ZONE + PREP + `
    table.insert(STUB.quests, { title = "Red Silk Bandanas", questID = 1001, level = 17 })` }).login().advance(9);
  // The Deadmines in the log (the game tags its quests Dungeon, under its header).
  vm.run('NS.Dungeons.FromLog = function() return { { name = "The Deadmines", quests = {}, ready = 0, low = 17, high = 17 } } end');
  vm.run('NS.Route.SetOn(true); NS.Panel.Show("route")');
  const drawn = () => { const v = vm.json('SpellmindPanel.drawn'); return Array.isArray(v) ? v : Object.values(v || {}); };
  const rowOf = text => drawn().findIndex(x => x.kind === 'item' && typeof x.text === 'string' && x.text.includes(text)) + 1;
  const click = (row, k = 1) => vm.run(`SpellmindPanel.rows[${row}].actions[${k}].scripts.OnClick(SpellmindPanel.rows[${row}].actions[${k}], "LeftButton")`);
  assert.ok(rowOf('Plan for') > 0);
  const d = rowOf('The Deadmines');
  assert.ok(d > 0, JSON.stringify(drawn().map(x => x.text)));
  click(d);
  assert.equal(vm.evaluate('select(2, NS.Route.Mode())'), 'The Deadmines');
  assert.match(drawn()[rowOf('Plan for') - 1].right, /The Deadmines prep/);
  click(rowOf('Plan for'));
  assert.equal(vm.evaluate('NS.Route.Mode()'), 'questing');
});

test('a flight path sits on its own flight master (the player, 2026-11-19: Ironforge\'s was at the Great Forge)', () => {
  const vm = newVM({ before: ZONE + MORE + `
    LibQuestieDB.Enum.npcFlags = { FLIGHT_MASTER = 8192 }
    local Npc = LibQuestieDB.Npc
    local extra = { [352] = { name = "Thor", flags = 8192, zone = 40, spawns = { [40] = { { 56.6, 52.6 } } }, friendly = "A" } }
    Npc.GetAllIds = function() return { 352 } end
    Npc.npcFlags = function(id) return extra[id] and extra[id].flags end
    local name, zone, spawns, friendly = Npc.name, Npc.zoneID, Npc.spawns, Npc.friendlyToFaction
    Npc.name = function(id) return extra[id] and extra[id].name or name(id) end
    Npc.zoneID = function(id) return extra[id] and extra[id].zone or zone(id) end
    Npc.spawns = function(id) return extra[id] and extra[id].spawns or spawns(id) end
    Npc.friendlyToFaction = function(id) return extra[id] and extra[id].friendly or friendly(id) end` }).login().advance(9);
  vm.run('NS.World.Index()');
  vm.advance(1);
  // The flight map put Sentinel Hill's path at (56, 48) in Westfall; Thor stands at (56.6, 52.6), 92 yards off.
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  const f = vm.json('(function() for _, f in ipairs(NS.Route.Flights()) do if f.name == "Sentinel Hill, Westfall" then return f end end end)()');
  assert.equal(f.npc, 'Thor');
  assert.equal(Math.round(-f.y), Math.round(9000 + 0.566 * 3000), 'on Thor');
  // The arrow's line names him.
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)()); NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /flight master at Thelsamar|Flight master at Thelsamar/);
});

test('a step in another zone: the way there on this map, to its edge, as "done here" draws it (the player, 2026-11-19: prep\'s Duskwood step showed nothing in Redridge)', () => {
  const vm = newVM({ before: ZONE + PREP }).login().advance(9);
  vm.run(MAP);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  vm.slash('route');
  // On foot (no flight paths known): the arrow says which way, the map marks its edge toward Westfall.
  vm.run('NS.Route.ArrowUpdate(); NS.Route.DrawMap()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /In Westfall:/);
  assert.match(vm.evaluate('SpellmindArrow.sub:GetText()'), /^head (east|north-east|south-east) to Westfall$/);
  const M = 'NS.Route.marks';
  assert.equal(vm.num(`${M}.legsShown`), 1);
  assert.equal(vm.evaluate(`tostring(${M}.legs[1].edge)`), 'true');
  assert.equal(vm.evaluate(`${M}.legs[1].tip[1]`), 'Toward Westfall');
  const at = vm.json(`(function() local _, _, _, x, y = ${M}.legs[1]:GetPoint(); return { x, y } end)()`);
  assert.ok(Math.abs(at[0] - 970) < 1, `on the right edge (3% in): ${at}`);
  assert.ok(vm.num(`${M}.linesShown`) >= 1, 'and the green line to it');
  // By air: the flight master first.
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED"); NS.R.routeWay = nil; NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /Flight master at Thelsamar/);
  assert.match(vm.evaluate('SpellmindArrow.sub:GetText()'), /^then fly to Sentinel Hill, for: .*In Westfall:/);
});

// The way there across zones: Loch Modan (0, 0), Ironforge (3000, 0) and Westfall (9000, 0) side by side
// in the stub's world; crossings at their shared edges, and a long road from Ironforge to Westfall.
const LINKS = `
  NS.Route.LINKS = {
    { "Loch Modan", 99, 50, "Ironforge", 1, 50, name = "the pass" },
    { "Ironforge", 99, 50, "Westfall", 1, 50, name = "the long road" },
  }
  NS.R.routeLinks = nil`;

test('the way there (the player, 2026-11-19): on foot through the crossings, leg by leg; by air when that\'s faster', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(LINKS);
  const legs = () => vm.json(`NS.Route.PlanLegs((NS.Route.Plan({ map = 1432, x = 40, y = 40 }, { map = 1436, x = 56, y = 48 })), { "Gryan" }, "Westfall")`);
  let l = legs();
  assert.deepEqual(l.map(x => x.tip[0]), ['Cross into Ironforge', 'Cross into Westfall', 'Gryan'], 'through Ironforge on foot');
  assert.equal(l[0].tip[1], 'By the pass (about here)');
  // Knowing the flight paths: fly from Thelsamar to Sentinel Hill instead.
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  l = legs();
  assert.deepEqual(l.map(x => x.tip[0]), ['Flight master at Thelsamar', 'Fly to Sentinel Hill', 'Gryan']);
  // No crossing joins them, no flight: no plan (the straight way stands).
  vm.run('NS.Route.LINKS = {}; NS.R.routeLinks = nil; SpellmindDB.chars = {}');
  assert.equal(vm.evaluate('tostring(NS.Route.Plan({ map = 1432, x = 40, y = 40 }, { map = 1436, x = 56, y = 48 }))'), 'nil');
});

test('the arrow and the map follow the planned legs; a walked crossing is learned and replaces the written one', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(MAP + LINKS);
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)()); NS.R.routePlan = nil; NS.Route.ArrowUpdate(); NS.Route.DrawMap()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Cross into Ironforge');
  assert.equal(vm.evaluate('SpellmindArrow.sub:GetText()'), 'then cross into Westfall');
  // Loch Modan's map: the crossing (on the map), then the edge toward Ironforge's next leg.
  const M = 'NS.Route.marks';
  assert.equal(vm.evaluate(`${M}.legs[1].tip[1]`), 'Cross into Ironforge');
  // Walking across at (99.5, 52) into Ironforge (0.5, 52), 30 yards: learned, and it replaces "the pass".
  vm.run('STUB.player.x, STUB.player.y = 0.995, 0.52; NS.Route.NoteOutside()');
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1455, "Ironforge", 0.005, 0.52; NS.Route.NoteOutside()');
  const c = vm.json('SpellmindDB.routeCrossings[1]');
  assert.deepEqual([c.a.map, c.b.map], [1432, 1455]);
  const links = vm.json('(function() local o = {} for _, l in ipairs(NS.Route.Links()) do o[#o + 1] = l.name or "learned" end return o end)()');
  assert.deepEqual(links, ['learned', 'the long road'], 'the walked one in place of the written one');
  // Now in Ironforge, the plan starts here: the next leg first.
  vm.run('NS.R.routePlan = nil; NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Cross into Westfall');
});

test('the way to a step in another zone: on the step\'s own map, its numbered dot ends the line, no second mark (the player, 2026-11-19)', () => {
  const vm = newVM({ before: ZONE + PREP }).login().advance(9);
  vm.run(MAP + `
    NS.Route.LINKS = { { "Loch Modan", 99, 50, "Westfall", 1, 50, name = "the road" } }
    NS.R.routeLinks = nil`);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  vm.slash('route');
  // Westfall's map: the step's dot, the crossing's mark, no » on the step.
  vm.run('STUB.mapShown = 1436; NS.R.routePlan = nil; NS.Route.DrawMap()');
  const M = 'NS.Route.marks';
  const tips = vm.json(`(function() local o = {} for k = 1, ${M}.legsShown do o[k] = ${M}.legs[k].tip[1] end return o end)()`);
  const list = Array.isArray(tips) ? tips : Object.values(tips || {});
  assert.ok(!list.some(x => /Pick up/.test(x)), `no » on the step: ${JSON.stringify(tips)}`);
  assert.ok(vm.num(`${M}.shown`) >= 1, 'its numbered dot');
  // Loch Modan's map: where the way leaves it (the crossing) still marked.
  vm.run('STUB.mapShown = 1432; NS.Route.DrawMap()');
  assert.equal(vm.evaluate(`${M}.legs[1].tip[1]`), 'Cross into Westfall');
});

test('a flight path named by its zone\'s short name still has its map (the player, 2026-11-19: "Lakeshire, Redridge" was left out)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(TAXI + '; TaxiNodeName = function(i) return ({ "Thelsamar, Loch", "Sentinel Hill, Westfall", "Menethil Harbor, Wetlands" })[i] end; STUB.FireEvent("TAXIMAP_OPENED")');
  const f = vm.json('(function() for _, f in ipairs(NS.Route.Flights()) do if f.name == "Thelsamar, Loch" then return f end end end)()');
  assert.equal(f.map, 1432, '"Loch" is Loch Modan');
  assert.equal(vm.num('NS.Route.ZoneMap("Westfall")'), 1436);
  assert.equal(vm.evaluate('tostring(NS.Route.ZoneMap("Nowhere"))'), 'nil');
});

test('legs too close together for two marks are one, its tooltip naming both (the player, 2026-11-19: Darkshire\'s landing and step on the continent\'s map)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(MAP);
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  vm.slash('route');
  // Westfall chosen: the flight master at Thelsamar, the landing at Sentinel Hill and Gryan there,
  // on the continent's map (12000 x 8000 on 1000 px: Sentinel Hill and Gryan are the same few pixels).
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)()); NS.R.routePlan = nil; STUB.mapShown = 1415; NS.Route.DrawMap()');
  const M = 'NS.Route.marks';
  const tips = vm.json(`(function() local o = {} for k = 1, ${M}.legsShown do o[k] = ${M}.legs[k].tip end return o end)()`);
  const list = Array.isArray(tips) ? tips : Object.values(tips || {});
  assert.equal(list.length, 2, `the flight master, then one mark for the landing and Gryan: ${JSON.stringify(list)}`);
  const last = Array.isArray(list[1]) ? list[1] : Object.values(list[1]);
  assert.match(last.join(' | '), /Fly to Sentinel Hill.*Westfall: Gryan Stoutmantle/);
  assert.equal(vm.evaluate(`${M}.legs[2].num:GetText()`), '»2');
});

test('travel times as measured (AzerothGPS\'s planner): 32 yards a second and 15 s a flight, the hearthstone 25 s; the player\'s own speed; a flight flown keeps its time', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  assert.ok(Math.abs(vm.num('NS.Route.FlightMinutes({ x = 0, y = 0 }, { x = 1920, y = 0 })') - 1.25) < 1e-9, '1920 yards: a minute, and 15 s');
  assert.equal(vm.num('NS.Route.Speed()'), 7, 'no reading: on foot');
  vm.run('GetUnitSpeed = function() return 0, 9.8 end');
  assert.equal(vm.num('NS.Route.Speed()'), 9.8, 'the game\'s (mounted)');
  vm.run('GetUnitSpeed = nil');
  // Flying Thelsamar to Sentinel Hill: 200 s on the clock.
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  vm.run('STUB.onTaxi = false; UnitOnTaxi = function() return STUB.onTaxi end; NS.Route.NoteFlight()');
  vm.run('STUB.onTaxi = true; NS.Route.NoteFlight()');
  vm.advance(200);
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1436, "Westfall", 0.56, 0.48; STUB.onTaxi = false; NS.Route.NoteFlight()');
  assert.equal(vm.num('SpellmindDB.routeFlightTimes["Thelsamar, Loch Modan>Sentinel Hill, Westfall"]'), 200);
  assert.ok(Math.abs(vm.num(`NS.Route.FlightMinutes({ name = "Thelsamar, Loch Modan", x = 0, y = 0 }, { name = "Sentinel Hill, Westfall", x = 1, y = 0 })`) - (200 / 60 + 0.25)) < 1e-9, 'its own time next');
});

// Trails: a walk recorded, then the way that follows it. Loch Modan is 3000 x 2000 yards in the stub:
// 1% is 30 yards east-west, 20 yards north-south.
const WALK = (vm, pts) => { for (const [x, y] of pts) vm.run(`STUB.player.x, STUB.player.y = ${x}, ${y}; NS.Route.NoteOutside()`); };

test('ground walked (the player, 2026-11-21): the squares you walk through, the same road again adds none; Forget', () => {
  const vm = session();
  vm.slash('route');
  // East along y = 40%, from 40% to 50% (300 yards), a step of 0.5% (15 yards) at a time.
  const east = []; for (let x = 40; x <= 50; x += 0.5) east.push([x / 100, 0.40]);
  WALK(vm, east);
  const n1 = vm.num('NS.Route.TrailCount()');
  assert.ok(n1 >= 36 && n1 <= 41, `a square every 8 yards: ${n1}`);
  // Back the same way: no new ground.
  WALK(vm, east.slice().reverse());
  assert.equal(vm.num('NS.Route.TrailCount()'), n1, 'the same road');
  // The Route tab says it in yards.
  vm.run('NS.Panel.Show("route")');
  const v = vm.json('SpellmindPanel.drawn'); const d = Array.isArray(v) ? v : Object.values(v || {});
  assert.ok(d.some(x => /About 300 yards walked so far/.test(JSON.stringify(x))), 'in yards');
  vm.run('NS.Route.ForgetTrails()');
  assert.ok(vm.num('NS.Route.TrailCount()') <= 1, 'gone (but the square you stand in)');
});

test('the way along a trail: around a bend instead of straight over it; the arrow aims ahead along it, the yards along it', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  // A trail from where the player stands (40, 40) south to (40, 60), then west to the rats' (20, 60) and north to them (20, 21).
  const pts = [];
  for (let y = 40; y <= 60; y += 0.5) pts.push([0.40, y / 100]);
  for (let x = 40; x >= 20; x -= 0.5) pts.push([x / 100, 0.60]);
  for (let y = 60; y >= 21; y -= 0.5) pts.push([0.20, y / 100]);
  WALK(vm, pts);
  // Back where we started.
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const c = vm.json('NS.Route.Current()');
  const path = vm.json(`NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y}))`);
  const list = Array.isArray(path) ? path : Object.values(path || {});
  assert.ok(list.length >= 3 && list.length <= 6, `its bends kept, the rest simplified: ${list.length}`);
  // The arrow aims south, along the trail, not north-west straight at the rats.
  vm.run('STUB.player.facing = 0; NS.Route.ArrowUpdate()');
  const turn = vm.num('SpellmindArrow.tex.rotation');
  assert.ok(Math.abs(Math.abs(turn) - Math.PI) < 0.3, `south: ${turn}`);
  assert.ok(vm.num('SpellmindArrow.yards') > 1000, `the yards along the trail (400 + 600 + 780), not the 710 straight: ${vm.num('SpellmindArrow.yards')}`);
  // The map's gold line follows it: more than one part.
  vm.run('NS.Route.DrawMap()');
  assert.ok(vm.num('NS.Route.marks.linesShown') >= 4, 'the trail\'s bends drawn');
  // No trail near: straight, as before.
  vm.run('NS.Route.ForgetTrails(); NS.R.routeTrailWay = nil; NS.Route.ArrowUpdate()');
  const straight = Math.atan2((40 - c.x) * 30, (40 - c.y) * 20);
  assert.ok(Math.abs(vm.num('SpellmindArrow.tex.rotation') - straight) < 1e-6);
});

test('a trail far from the way is left: the straight way stands', () => {
  const vm = session();
  vm.slash('route');
  // A long loop far east, away from the way to the rats.
  const pts = [];
  for (let x = 40; x <= 90; x += 0.5) pts.push([x / 100, 0.40]);
  WALK(vm, pts);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40');
  const c = vm.json('NS.Route.Current()');
  assert.equal(vm.evaluate(`tostring(NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y})))`), 'nil');
});

test('the way there, listed under "Done here" and on the Route tab (the player, 2026-11-19)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  vm.slash('route');
  vm.run('NS.R.routePlan = nil; NS.Route.Draw()');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Done here at your level.*Next: .*Westfall/);
  assert.equal(vm.evaluate('SpellmindRoute.wayLabel:GetText()'), 'The way there');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.wayLabel.shown)'), 'true');
  const lines = [1, 2, 3].map(k => vm.evaluate(`SpellmindRoute.way[${k}]:GetText()`));
  assert.match(lines[0], /^\|cffffd1001\.\|r Flight master at Thelsamar/);
  assert.match(lines[1], /2\.\|r Fly to Sentinel Hill/);
  assert.match(lines[2], /3\.\|r Westfall: Gryan Stoutmantle/);
  // The Route tab too.
  vm.run('NS.Panel.Show("route")');
  const v = vm.json('SpellmindPanel.drawn'); const d = Array.isArray(v) ? v : Object.values(v || {});
  assert.ok(d.some(x => x.kind === 'head' && x.text === 'The way there'));
  // Questing here again (steps left): no way there.
  vm.run('NS.Route.Aim(nil); STUB.completed = {}; table.insert(STUB.quests, { title = "Kobold Candles", questID = 700, level = 14 }); NS.Route.Build(); NS.Route.Draw()');
  assert.equal(vm.evaluate('tostring(SpellmindRoute.wayLabel.shown)'), 'false');
});

test('a swim on a trail counts at the swim\'s pace: taken only when it\'s really faster than going round (the player, 2026-11-19)', () => {
  const vm = session();
  vm.slash('route');
  vm.run('STUB.swimming = false; IsSwimming = function() return STUB.swimming end');
  // Two ways from (40, 40) to (40, 60), 400 yards straight south: a swim straight across, and a walk round
  // by (46, 50): 2 x 220 = 440 yards.
  const swim = []; for (let y = 40; y <= 60; y += 0.5) swim.push([0.40, y / 100]);
  vm.run('STUB.swimming = true'); WALK(vm, swim); vm.run('STUB.swimming = false; NS.R.routeTrailAt = nil');
  const round = [];
  for (let k = 0; k <= 20; k++) round.push([(40 + 6 * k / 20) / 100, (40 + 10 * k / 20) / 100]);
  for (let k = 1; k <= 20; k++) round.push([(46 - 6 * k / 20) / 100, (50 + 10 * k / 20) / 100]);
  WALK(vm, round); vm.run('NS.R.routeTrailAt = nil');
  const via = () => {
    const p = vm.json('NS.Route.TrailBetween(NS.Route.World(1432, 40, 40), NS.Route.World(1432, 40, 60))');
    const list = Array.isArray(p) ? p : Object.values(p || {});
    return list.some(q => -q.y > 0.43 * 3000) ? 'round' : 'swim';
  };
  // 400 yards swum at 1.48 a yard (~593) against 440 walked: round.
  assert.equal(via(), 'round');
  // A fast swimmer (the game says 7 and 7): the swim.
  vm.run('GetUnitSpeed = function() return 0, 7, 0, 7 end');
  assert.equal(via(), 'swim');
});

test('a prep route across zones goes by travel time, not the straight line (the player, 2026-11-19: it zig-zagged)', () => {
  // A third Deadmines quest from Thane Ironbelly in Ironforge. From Loch Modan, Ironforge is nearer in a
  // straight line, but Westfall is 5 minutes by air and Ironforge 10 on foot.
  const vm = newVM({ before: ZONE + PREP + `
    STUB.qdb.quests[1004] = { name = "Ironforge's Errand", zone = 1581, level = 17, npc = 900, ender = 900 }` }).login().advance(9);
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  const firstZone = () => vm.evaluate('(function() local s = NS.R.route.stops[1]; return s.zoneName or "here" end)()');
  assert.equal(firstZone(), 'Ironforge', 'no flight paths: the nearer, Ironforge');
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED"); NS.Route.Build()');
  assert.equal(firstZone(), 'Westfall', 'by air, Westfall first: the quicker');
});

test('yards between two spots on another zone\'s map are that map\'s, not the player\'s zone\'s size', () => {
  const vm = session();
  // Two spots 10% apart east-west on Westfall's map (3000 yards wide in the stub, like Loch Modan's): 300 yards.
  vm.run('STUB.mapSizes[1436] = { 6000, 4000 }');
  assert.equal(Math.round(vm.num('NS.Route.Yards({ map = 1436, x = 10, y = 50 }, { map = 1436, x = 20, y = 50 }, NS.Route.Here())')), 600, 'Westfall\'s 6000 yards, not Loch Modan\'s 3000');
});

test('a quest 3 or more levels above you comes later in the route, said "hard for now" (the player, 2026-12-05: step 1 was a level 37 turn-in at 33, among Kurzen mobs)', () => {
  const vm = newVM({ before: ZONE + `
    -- Level 15; complete in the log, a level 18 quest handed in close by (but not where you stand).
    STUB.qdb.npcs[835] = { name = "Strongbox", zone = 38, spawns = { [38] = { { 45, 45 } } }, friendly = "A" }
    STUB.qdb.quests[734] = { name = "The Hidden Key", zone = 38, level = 18, req = 14, npc = 835, ender = 835 }
    table.insert(STUB.quests, { title = "The Hidden Key", questID = 734, level = 18, complete = true })` }).login().advance(9);
  vm.run('NS.Route.Build()');
  const ks = keys(vm);
  const at = ks.findIndex(k => k.includes('turnin:734'));
  assert.ok(at > 0, `not first though nearest: ${ks.join(' | ')}`);
  assert.equal(vm.json('NS.R.route.hard[734]'), 18);
  const text = vm.evaluate(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.q == 734 then return NS.Route.StopText(s) end end end end)()`);
  assert.match(text, /\(level 18: hard for now\)/, text);
  // Last, not just a little later (seen in game, 2026-12-05: still step 1, its strongbox 311 yards off).
  assert.equal(at, ks.length - 1, `last: ${ks.join(' | ')}`);
  // A plan kept from before (its order made without the rule): last too.
  vm.run('local st = NS.R.route.stops; local s = table.remove(st); table.insert(st, 1, s)');
  const now = () => Object.values(vm.json('(function() local o = {} for i, s in ipairs(NS.R.route.stops) do o[i] = s.key end return o end)()'));
  assert.ok(now()[0].includes('turnin:734'), 'first in the old order');
  vm.run('NS.Route.Build()');
  assert.equal(vm.evaluate('tostring(NS.R.route.kept)'), 'true', 'the kept order');
  const ks2 = now();
  assert.equal(ks2.findIndex(k => k.includes('turnin:734')), ks2.length - 1, `last again: ${ks2.join(' | ')}`);
});

test('inside an objective\'s area, a pick up or turn-in still to do at that stop keeps the line: you\'re only "there" once only objectives are left (the player, 2026-12-01: in Tiger Mastery\'s circle, the line to Nesingwary\'s camp went)', () => {
  const vm = session();
  vm.run('NS.Route.Build()');
  // You at (40, 40); the area around you.
  const inArea = (goals) => vm.evaluate(`tostring(NS.Route.InArea({ goals = { ${goals} } }))`);
  const area = '{ kind = "do", q = 700, ax = 40, ay = 40, rx = 10, ry = 10 }';
  assert.equal(inArea(area), 'true', 'objectives only: there');
  assert.equal(inArea(`{ kind = "pickup", q = 702 }, ${area}`), 'false', 'a pick up to do there first');
  assert.equal(inArea(`{ kind = "turnin", q = 702 }, ${area}`), 'false', 'a turn-in to do there first');
});

test('a quest giver on patrol: the pick up at the point of the path nearest you, said so (the player, 2026-12-01: Private Thorsen wasn\'t at his one spawn point)', () => {
  const vm = newVM({ before: ZONE + `
    -- Prospector Ironband (85, 85) walks a road toward the player (40, 40).
    LibQuestieDB.Npc.waypoints = function(id) if id == 802 then return { [38] = { { { 85, 85 }, { 70, 70 }, { 55, 55 }, { 45, 44 } } } } end end` }).login().advance(9);
  vm.run('NS.Route.Build()');
  const st = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "pickup" and g.q == 702 then return { x = g.sx, y = g.sy, to = g.to } end end end end)()`);
  assert.deepEqual([st.x, st.y], [45, 44], 'the near end of his walk, not his spawn at (85, 85)');
  assert.equal(st.to, 'Prospector Ironband, on patrol');
});

test('a pick up for later at a far quest\'s stop doesn\'t hide the walk from it: still "worth skipping?" (the player, 2026-12-01: Supply and Demand, Booty Bay and back)', () => {
  const vm = newVM({ before: ZONE + HERMIT + `
    -- At the hermit's too: a quest a few levels up, picked up for later since the route goes there.
    STUB.qdb.quests[732] = { name = "Hermit's Later Errand", zone = 38, level = 18, req = 14, npc = 809, ender = 809 }` }).login().advance(9);
  const ks = keys(vm);
  assert.ok(ks.some(k => /pickup:732/.test(k) && /709/.test(k)), `the later one joins the hermit's stop: ${ks}`);
  assert.equal(vm.evaluate('tostring(NS.R.route.low[709])'), 'true', 'the walk is the errand\'s');
});

test('XP for the walk (the player, 2026-11-19): a far quest with little XP is "worth skipping?" and comes later; the log\'s own XP read', () => {
  const vm = newVM({ before: ZONE + `
    STUB.questRewards = { [700] = { xp = 3000 }, [701] = { xp = 2500 } }
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    -- A grey-ish errand (level 10 at 15) from a hermit in the far corner, a long walk for 800 XP.
    N[809] = { name = "Lonely Hermit", zone = 38, spawns = { [38] = { { 98, 2 } } }, friendly = "A" }
    Q[709] = { name = "Hermit's Errand", zone = 38, level = 10, npc = 809, ender = 809 }` }).login().advance(9);
  assert.equal(vm.num('NS.Route.QuestXP(700, 15, 14)'), 3000, 'the quest log\'s reward');
  assert.equal(vm.num('NS.Route.QuestXP(709, 15, 10)'), 800, 'an estimate by its level');
  assert.equal(vm.num('NS.Route.QuestXP(709, 21, 10)'), 80, 'far below: down to a tenth, as the game does');
  const ks = keys(vm);
  assert.equal(vm.evaluate('tostring(NS.R.route.low[709])'), 'true', `worth skipping: ${ks}`);
  assert.equal(vm.evaluate('tostring(NS.R.route.low[700])'), 'nil');
  assert.ok(ks[ks.length - 1].includes(':709'), `its stop last: ${ks}`);
  // Said on the tracker, the Route tab and to the AI.
  vm.slash('route');
  const all = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.q == 709 then return NS.Route.StopText(s) end end end end)()');
  assert.match(all, /Hermit's Errand.*worth skipping\? little XP for the walk/);
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.ok(part.route.steps.some(x => /Hermit's Errand.*worth skipping\?/.test(x)));
  vm.run('NS.Panel.Show("route")');
  const v = vm.json('SpellmindPanel.drawn'); const d = Array.isArray(v) ? v : Object.values(v || {});
  assert.ok(d.some(x => /Kobold Candles|Mountaineer Kadrell/.test(x.text || '') && /XP/.test(x.right || '')), 'a turn-in step\'s XP');
});

const HERMIT = `
    STUB.questRewards = { [700] = { xp = 3000 }, [701] = { xp = 2500 } }
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    N[809] = { name = "Lonely Hermit", zone = 38, spawns = { [38] = { { 98, 2 } } }, friendly = "A" }
    Q[709] = { name = "Hermit's Errand", zone = 38, level = 10, npc = 809, ender = 809 }`;
const routeKeys = vm => vm.json('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do o[#o + 1] = s.key end return o end)()').join(' ');

test('Fastest leveling (the player, 2026-11-29): the slow quest is left out, said on the window and to the AI; Back brings it back; off, it\'s there again', () => {
  const vm = newVM({ before: ZONE + HERMIT }).login().advance(9);
  vm.slash('route');
  vm.run('NS.Route.Build()');
  assert.ok(routeKeys(vm).includes(':709'), 'all quests: the errand is on the route');
  vm.run('NS.Route.SetFast(true); NS.Route.Build()');
  assert.ok(!routeKeys(vm).includes(':709'), `left out: ${routeKeys(vm)}`);
  assert.ok(routeKeys(vm).includes(':700'), 'the rest stays');
  assert.deepEqual(vm.json('{ select(2, NS.Route.FastLeftOut()) }'), [1]);
  assert.match(vm.evaluate('NS.Route.LeftText()'), / · Fastest leveling: 1 quest left out$/);
  // The window: short in its header (the title stays clear), the mode on the pace line.
  vm.run('NS.Route.Draw()');
  assert.match(vm.evaluate('SpellmindRoute.step:GetText()'), /steps? left · 1 left out$/);
  assert.match(vm.evaluate('SpellmindRoute.pace:GetText()'), /^|cffffd100Fastest leveling|r/);
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.equal(part.route.mode, 'fastest leveling');
  assert.deepEqual(part.route.leftOut, ["Hermit's Errand"]);
  // Built again (a quest log update): still out, nothing else goes as the rest's pace rises.
  vm.run('NS.Route.Build()');
  assert.ok(!routeKeys(vm).includes(':709'));
  // Back: it's back, and stays.
  vm.run('NS.Route.Back(); NS.Route.Build()');
  assert.ok(routeKeys(vm).includes(':709'), 'Back brings it back');
  vm.run('NS.Route.Build()');
  assert.ok(routeKeys(vm).includes(':709'), 'and it stays');
  // Off: all quests.
  vm.run('NS.Route.SetFast(false); NS.Route.Build()');
  assert.ok(routeKeys(vm).includes(':709'));
  assert.equal(JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())')).route.mode, 'all quests');
});

test('Fastest leveling: never a class quest or one that opens another on the route; a switch on the Route tab', () => {
  const vm = newVM({ before: ZONE + HERMIT + `
    STUB.qdb.quests[709].classes = 8` }).login().advance(9);
  vm.run('NS.Route.SetFast(true); NS.Route.Build()');
  assert.ok(routeKeys(vm).includes(':709'), 'a class quest stays');
  // One that opens only a pick up for later doesn't stay for it (the player, 2026-12-02: Supply and
  // Demand kept, two crossings of Stranglethorn, for Some Assembly Required [36] at 32).
  const vm3 = newVM({ before: ZONE + HERMIT + `
    STUB.qdb.quests[733] = { name = "The Hermit's Later Thanks", zone = 38, level = 18, req = 14, npc = 809, ender = 809, single = { 709 } }` }).login().advance(9);
  vm3.run('NS.Route.Build()');
  assert.ok(routeKeys(vm3).includes(':709'), 'all quests: on the route');
  vm3.run('NS.Route.SetFast(true); NS.Route.Build()');
  const k3 = routeKeys(vm3);
  assert.ok(!k3.includes(':709') && !k3.includes(':733'), k3);
  // One that opens a follow-up on the route stays, for the follow-up.
  const vm2 = newVM({ before: ZONE + HERMIT + `
    STUB.qdb.quests[719] = { name = "The Hermit's Thanks", zone = 38, level = 16, npc = 809, ender = 809, single = { 709 } }` }).login().advance(9);
  vm2.run('NS.Route.SetFast(true); NS.Route.Build()');
  const k2 = routeKeys(vm2);
  assert.ok(k2.includes(':709') && k2.includes(':719'), k2);
  vm.run('NS.Panel.Show("route")');
  const v = vm.json('SpellmindPanel.drawn'); const d = Array.isArray(v) ? v : Object.values(v || {});
  assert.ok(d.some(x => /Fastest leveling/.test(x.text || x.left || '')), 'the switch');
});

test('Fastest leveling: a zone much faster than here is said first in Where next, a click to go there', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('NS.Route.SetFast(true); NS.Route.Build()');
  vm.slash('route');
  // Here at a third of the best zone's pace.
  vm.run(`local best
    for _, z in ipairs(NS.R.route.where) do if not z.here and z.xph and not best then best = z end end
    local mine
    for _, z in ipairs(NS.R.route.where) do if z.here then mine = z end end
    if not mine then mine = { here = true, zone = "Loch Modan" }; table.insert(NS.R.route.where, mine) end
    mine.xph = best.xph / 3
    NS.Route.Draw()`);
  const f = vm.json('NS.Route.Faster(NS.R.route)');
  assert.ok(f && f.faster, 'faster somewhere');
  const line = vm.evaluate('SpellmindRoute.where[1].text:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(line, new RegExp(`^Faster in ${f.to.zone}: [\\d.]+k? XP/hr \\([\\d.]+k? here\\) · `), line);
  vm.run('SpellmindRoute.where[1]:GetScript("OnClick")(SpellmindRoute.where[1])');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), String(f.to.area), 'the click goes there');
  // All quests: no nudge.
  vm.run('NS.Route.SetFast(false)');
  assert.equal(vm.evaluate('tostring(NS.Route.Faster(NS.R.route))'), 'nil');
});

test('/sm route why says why each of this zone\'s quests isn\'t on the route (the player, 2026-11-29: five level-33 quests "all skipped")', () => {
  const vm = newVM({ before: ZONE + HERMIT + `
    local Q = STUB.qdb.quests
    Q[720] = { name = "Ogre Trouble", zone = 38, level = 20, npc = 802, obj = { { { 803 } }, {}, {} }, ender = 802 }
    Q[721] = { name = "Trogg Bounty", zone = 38, level = 18, npc = 809, ender = 809 }
    Q[722] = { name = "The Elder's Call", zone = 38, level = 16, req = 17, npc = 802, ender = 802 }` }).login().advance(9);
  vm.run('NS.Route.SetFast(true); NS.Route.Build()');
  const list = vm.json('NS.Route.NotHere()');
  const why = Object.fromEntries((Array.isArray(list) ? list : Object.values(list)).map(e => [e.title, e.why]));
  assert.match(why["Hermit's Errand"], /Fastest leveling/);
  assert.match(why['Ogre Trouble'], /^level 20: more than 4 above you$/);
  assert.match(why['Trogg Bounty'], /^for later \(level 18/);
  assert.equal(why["The Elder's Call"], 'needs level 17');
  assert.equal(why["Ironband's Excavation"], undefined, 'on the route: none');
  vm.slash('route why');
  const chat = vm.json('STUB.chat').join('\n');
  assert.match(chat, /Quests here not on the route:/);
  assert.match(chat, /Ogre Trouble \[20\]: level 20/);
});

test('skip chips (the player, 2026-11-19): the review\'s "Skip: <quest>" lines become buttons that skip that quest\'s steps', () => {
  const vm = session();
  vm.slash('route');
  vm.run('NS.Route.Build()');
  // The lines out of the text; only quests on the route; quotes and colour aside.
  const r = vm.json(`(function() local t, s = NS.Route.SkipLines("Looks good.\\nSkip: \\"Ironband's Excavation\\"\\n- Skip: |cffffd100Nope Quest|r\\nThen Wetlands.") return { t = t, s = s } end)()`);
  assert.equal(r.t, 'Looks good.\nThen Wetlands.');
  const s = Array.isArray(r.s) ? r.s : Object.values(r.s || {});
  assert.deepEqual(s.map(x => x.title), ["Ironband's Excavation"], 'not one off the route');
  // Its steps skipped.
  const n = vm.num(`NS.Route.SkipQuest(${s[0].q})`);
  assert.equal(n, 3, 'its three steps (pick up, its troggs, the turn-in at Ironband)');
  assert.ok(!vm.evaluate('NS.Route.UpNext(5) and (function() local o = {} for _, x in ipairs(NS.Route.UpNext(5)) do o[#o + 1] = x.key end return table.concat(o, " ") end)()').includes('702'));
  vm.run('NS.Route.Back()');
  assert.ok(vm.evaluate('(function() local o = {} for _, x in ipairs(NS.Route.UpNext(5)) do o[#o + 1] = x.key end return table.concat(o, " ") end)()').includes('702'), 'Back brings it back');
  // The review question asks for the lines.
  assert.match(vm.evaluate('NS.Panel.RouteQuestion("ROUTE_REVIEW")'), /Skip: <the quest's exact name>/);
});

test('a trip (the player, 2026-11-29: "finish Duskwood, then Desolace"): zones in a row, each from where the last ends at the level it gets you to; followed, each done-here hands on to the next', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.slash('route');
  // Steps left here: the trip starts here, then the zones after.
  const trip = vm.json('(function() local t = NS.R.route.trip; local o = {} for _, z in ipairs(t.legs) do o[#o + 1] = z.zone end return { legs = o, here = t.here, level = t.level } end)()');
  assert.equal(trip.legs[0], 'Loch Modan');
  assert.equal(trip.here, true);
  assert.ok(trip.legs.length >= 2 && new Set(trip.legs).size === trip.legs.length, JSON.stringify(trip));
  const line = vm.evaluate('SpellmindRoute.where[1].text:GetText()').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(line, /^Plan · [\d.]+k? XP\/hr · to level \d+ \(click to follow\)\n   1\. Loch Modan \(finish here, [\d.]+ levels?\)\n   2\. \w+ \([\d.]+ levels?\)/, line);
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())'));
  assert.equal(part.route.plan.length, trip.legs.length);
  // Followed: nothing to aim at yet (the steps here first); the line says it's followed.
  vm.run('SpellmindRoute.where[1].scripts.OnClick(SpellmindRoute.where[1])');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
  assert.match(vm.evaluate('SpellmindRoute.where[1].text:GetText()'), /Following the plan.*\n   1\. .*Loch Modan/);
  assert.equal(JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Advisor.Part())')).route.followingPlan, true);
  // Kept per character.
  assert.deepEqual(Object.values(vm.json('SpellmindDB.routeUI.trips'))[0].names, trip.legs);
  // Done here: the next is the trip's second zone.
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end; NS.Route.Build()');
  assert.equal(vm.json('NS.Route.GetNext().to'), vm.json(`(function() for _, z in ipairs(NS.R.route.where) do if z.zone == "${trip.legs[1]}" then return z.area end end end)()`));
  vm.run('NS.Route.Draw()');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), new RegExp(`Next: .*${trip.legs[1]}.*the plan`), 'the band names the trip\'s next');
  // Another zone chosen by hand: the trip ends.
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if not z.here then return z end end end)())');
  assert.equal(vm.evaluate('tostring(NS.Route.Following())'), 'nil');
});

test('done here, the arrow heads for the zone noted next (a trip\'s), as the band says, not the best one (the player, 2026-12-01: "Next: Stranglethorn Vale (the plan)", the way there to Desolace)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.slash('route');
  const best = vm.json('(function() for _, z in ipairs(NS.R.route.where) do if not z.here then return z.zone end end end)()');
  const other = vm.json(`(function() for _, z in ipairs(NS.R.route.where) do if not z.here and z.zone ~= "${best}" then return z.zone end end end)()`);
  vm.run(`(function() for _, z in ipairs(NS.R.route.where) do if z.zone == "${other}" then NS.Route.SetNext({ from = NS.R.route.area, to = z.area }) end end end)(); NS.Route.Draw()`);
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), new RegExp(`Next: \\|cffffd100${other}`));
  assert.equal(vm.evaluate('NS.Route.ArrowTarget().zone.zone'), other, `the arrow too, not ${best}`);
});

test('nothing left here but pick ups for later: done here, and they\'re named under Elsewhere (the player, 2026-12-01: sent to a giver for a level 36 quest at 32, then on to the next zone)', () => {
  const vm = newVM({ before: ZONE + MORE + `
    -- Level 15; one quest at 18 (for later), its giver right where the player stands.
    STUB.qdb.npcs[830] = { name = "Bounty Board", zone = 38, spawns = { [38] = { { 40.5, 40.5 } } }, friendly = "A" }
    STUB.qdb.quests[731] = { name = "Worth Its Weight", zone = 38, level = 18, req = 14, npc = 830, ender = 830 }` }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.slash('route');
  assert.equal(vm.evaluate('NS.Route.Current() and "steps" or "none"'), 'none', 'done here');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Done here at your level/);
  const away = [].concat(Object.values(vm.json('NS.Route.AwayLines(NS.R.route)') || {})).join('\n').replace(/\|c[0-9a-f]{8}|\|r/g, '');
  assert.match(away, /Above your level for now: Worth Its Weight/);
});

test('done here with a zone chosen: the band names the chosen one, "Or" offers the rest (the player, 2026-11-19)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.quests = {}; for id = 700, 704 do STUB.completed[id] = true end');
  vm.slash('route');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Next: .*Ironforge/, 'the best first');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /Next: \|cffffd100Westfall\|r \|cff888888\(your choice\)/);
  const or = [1, 2, 3, 4].map(k => vm.evaluate(`SpellmindRoute.where[${k}].text:GetText()`) || '');
  assert.ok(or.some(x => /Ironforge/.test(x)), `Ironforge under Or now: ${JSON.stringify(or)}`);
  assert.ok(!or.some(x => /Westfall/.test(x) && !/Plan/.test(x)), 'not Westfall twice (the plan starts there)');
});

test('on a flight path the route holds still; it\'s built again where you land (the player, 2026-11-19: it changed with each zone flown over)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run('STUB.onTaxi = false; UnitOnTaxi = function() return STUB.onTaxi end');
  vm.slash('route');
  assert.equal(vm.evaluate('NS.R.route.zone'), 'Loch Modan');
  // Taking off; flying over Westfall.
  vm.run('STUB.onTaxi = true; NS.Route.NoteFlight()');
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1436, "Westfall", 0.5, 0.5; STUB.FireEvent("ZONE_CHANGED_NEW_AREA")');
  vm.advance(3);
  assert.equal(vm.evaluate('NS.R.route.zone'), 'Loch Modan', 'held');
  vm.run('NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /In flight/);
  // Landed: built again here.
  vm.run('STUB.onTaxi = false; STUB.FireEvent("PLAYER_CONTROL_GAINED")');
  vm.advance(3);
  assert.equal(vm.evaluate('NS.R.route.zone'), 'Westfall');
});

test('a zone chosen holds on the way, through other zones, until you arrive (the player, 2026-11-19: flying to Wetlands through Loch Modan, the route had them questing there)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.slash('route');
  assert.ok(vm.evaluate('NS.Route.Current() ~= nil'), 'steps here');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  // The steps here set aside: the band, Up next, the map's dots.
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /On the way to.*Westfall/);
  assert.equal(String(vm.evaluate('SpellmindRoute.next[1]:IsShown()')), 'false', 'no Up next');
  assert.match(vm.evaluate('SpellmindRoute.where[1].text:GetText()'), /Quest here instead:.*Loch Modan.*steps?/);
  assert.equal(vm.evaluate('NS.State.JSON.encode(NS.Route.Part())').includes('"headingTo":"Westfall"'), true, 'the AI told');
  // Through Ironforge: still on the way.
  vm.run('STUB.player.map, STUB.player.zone, STUB.player.x, STUB.player.y = 1455, "Ironforge", 0.5, 0.5; STUB.FireEvent("ZONE_CHANGED_NEW_AREA")');
  vm.advance(3);
  assert.equal(vm.evaluate('NS.R.route.zone'), 'Ironforge');
  assert.match(vm.evaluate('SpellmindRoute.now:GetText()'), /On the way to.*Westfall/, 'held through Ironforge');
  // Arrived: the choice done, Westfall's own route.
  vm.run('STUB.player.map, STUB.player.zone = 1436, "Westfall"; STUB.FireEvent("ZONE_CHANGED_NEW_AREA")');
  vm.advance(3);
  assert.equal(vm.evaluate('NS.R.route.zone'), 'Westfall');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil', 'arrived');
  assert.doesNotMatch(vm.evaluate('SpellmindRoute.now:GetText()'), /On the way to/);
});

test('quest here instead: one click ends the trip, the steps here come back', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  vm.run('SpellmindRoute.where[1]:GetScript("OnClick")(SpellmindRoute.where[1])');
  assert.equal(vm.evaluate('tostring(NS.R.routeAim)'), 'nil');
  assert.doesNotMatch(vm.evaluate('SpellmindRoute.now:GetText()'), /On the way to/);
  assert.equal(String(vm.evaluate('SpellmindRoute.next[1]:IsShown()')), 'true', 'Up next back');
});

test('lines on the minimap (the player, 2026-11-19: thin versions of the map lines, a switch): you to the step, on to the next; cut at the rim', () => {
  const vm = session();
  vm.slash('route');
  // Near the rats, a minimap 2000 yards to its rim: the gold line, you to them, and the purple on to Kadrell.
  // Just outside the rats' area (inside it, there's no line to them).
  vm.run('STUB.player.x, STUB.player.y = 0.26, 0.26; STUB.minimapRadius = 2000; NS.Route.Draw(); NS.RoutePins.Update(true)');
  const L = 'NS.RoutePins.lines';
  assert.ok(vm.num('NS.RoutePins.linesShown') >= 2, 'two lines at least');
  const first = vm.json(`{ from = ${L}[1].from, to = ${L}[1].to, color = ${L}[1].color, thick = ${L}[1].thickness }`);
  assert.deepEqual(first.color.slice(0, 3), [1, 0.82, 0], 'gold, to the current step');
  assert.ok(Math.hypot(first.from[0], first.from[1]) < 0.01, 'from you, the middle');
  assert.ok(Math.abs(first.thick - 1.25 * 768 / 1080) < 1e-6, 'thin: 1.25 screen pixels at 1080p, scale 1: ' + first.thick);
  const pin = vm.json('(function() local _, _, _, x, y = NS.RoutePins.pins[1]:GetPoint(); return { x, y } end)()');
  assert.ok(Math.abs(first.to[0] - pin[0]) < 0.5 && Math.abs(first.to[1] - pin[1]) < 0.5, 'to its pin');
  const n = vm.num('NS.RoutePins.linesShown');
  const last = vm.json(`{ color = ${L}[${n}].color }`);
  assert.deepEqual(last.color.slice(0, 3), [0.62, 0.49, 1], 'purple, on to the next');
  // Zoomed in (200 yards): the steps are off the minimap; the lines end at its rim.
  vm.run('STUB.player.x, STUB.player.y = 0.4, 0.4; STUB.minimapRadius = 200; NS.Route.Draw(); NS.RoutePins.Update(true)');
  assert.ok(vm.num('NS.RoutePins.linesShown') >= 1);
  const cut = vm.json(`${L}[1].to`);
  assert.ok(Math.hypot(cut[0], cut[1]) <= 70, 'inside the rim: ' + JSON.stringify(cut));
  assert.ok(Math.hypot(cut[0], cut[1]) > 65, 'at the rim: ' + JSON.stringify(cut));
  // The switch: off, none; the pins stay.
  vm.run('NS.Route.SetMinimapLines(false)');
  assert.equal(vm.num('NS.RoutePins.linesShown'), 0);
  assert.equal(vm.evaluate('tostring(NS.RoutePins.pins[1].shown)'), 'true');
  vm.run('NS.Route.SetMinimapLines(true)');
  assert.ok(vm.num('NS.RoutePins.linesShown') >= 1);
});

test('/sm route why <step> (the player, 2026-11-19: "so we can ensure we\'re optimizing our routes"): its rules, its way, and every earlier place it could go', () => {
  const vm = session();
  vm.slash('route');
  const n = vm.num('#NS.R.route.stops');
  // A turn-in step: its objectives must come first, so earlier places say which step forbids them.
  const k = vm.num(`(function() for i, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "turnin" and g.q == 700 then return i end end end end)()`);
  const lines = vm.json(`NS.Route.Why(${k})`);
  const all = (Array.isArray(lines) ? lines : Object.values(lines)).join('\n');
  assert.match(all, new RegExp(`^Step ${k} of ${n}: `));
  assert.match(all, /The way: \d+ yd from/);
  assert.match(all, /After step \d+ \(Kobold Candles: .*\): its objectives come before the turn-in\./);
  if (k > 1) assert.match(all, /As step \d+: .*(shorter|longer|the same); (allowed|not allowed: step \d+ .* must come first)\./);
  // The command prints it; a step that isn't there says so.
  vm.slash(`route why ${k}`);
  assert.ok(vm.chatLines().some(l => /Step \d+ of/.test(l)), JSON.stringify(vm.chatLines()));
  assert.match(vm.json('NS.Route.Why(99)')[0] ?? Object.values(vm.json('NS.Route.Why(99)'))[0], /There's no step 99/);
  // An order that could be better is called out.
  vm.run('local s = NS.R.route.stops; s[1], s[2] = s[2], s[1]');
  const swapped = vm.json('NS.Route.Why(2)'); const sw = (Array.isArray(swapped) ? swapped : Object.values(swapped)).join('\n');
  assert.match(sw, /As step 1: /);
});

test('Up next says what else a stop holds (the player, 2026-11-19: "(+2)" wasn\'t descriptive)', () => {
  const vm = session();
  vm.slash('route');
  assert.equal(vm.evaluate(`NS.Route.AlsoText({ { kind = "turnin", goals = { {} } }, { kind = "pickup", goals = { {}, {} } }, { kind = "turnin", goals = { {} } }, { kind = "do", goals = { {} } } }, 2)`),
    ' |cff888888(also here: 1 to turn in, 2 to pick up, 1 objective)|r');
  assert.equal(vm.evaluate('NS.Route.AlsoText({ { kind = "pickup", goals = { {} } } }, 2)'), '');
  // Ironband's stop: pick up, do, turn in, and the next quest; its line names the first and the rest.
  const k = vm.num(`(function() for i, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.q == 703 then return i end end end end)()`);
  const text = vm.evaluate(`NS.Route.StopText(NS.R.route.stops[${k}])`);
  assert.match(text, /\(also here: .*to (turn in|pick up)/, text);
  assert.doesNotMatch(text, /\(\+\d+\)/);
  // On the tracker: a grey line of its own under the row (the player: "better as subtext"). The window
  // sized to show it (its fifth step).
  vm.run('SpellmindRoute.height = 480; SpellmindRoute.grip.scripts.OnMouseUp(SpellmindRoute.grip)');
  const row = vm.num(`(function() for i, x in ipairs(NS.Route.UpNext(9)) do if x == NS.R.route.stops[${k}] then return i end end end)()`);
  assert.doesNotMatch(vm.evaluate(`SpellmindRoute.next[${row}]:GetText()`), /also here/);
  assert.match(vm.evaluate(`SpellmindRoute.nextSub[${row}]:GetText()`), /^Also here: .*to (turn in|pick up)/);
  assert.equal(vm.evaluate(`tostring(SpellmindRoute.nextSub[${row}].shown)`), 'true');
  const top = i => vm.num(`select(5, SpellmindRoute.${i}:GetPoint())`);
  assert.ok(top(`nextSub[${row}]`) < top(`next[${row}]`), 'under its row');
  if (vm.evaluate(`tostring(SpellmindRoute.next[${row + 1}].shown)`) === 'true') assert.ok(top(`next[${row + 1}]`) < top(`nextSub[${row}]`), 'the next row under it');
});

test('/sm route why keeps the route for a closer look: its steps, rules and spawns, nothing about the character', () => {
  const vm = session();
  vm.slash('route');
  vm.slash('route why 2');
  const d = vm.json('SpellmindDB.routeDebug');
  assert.equal(d.zone, 'Loch Modan');
  assert.equal(d.step, 2);
  const stops = Array.isArray(d.stops) ? d.stops : Object.values(d.stops);
  assert.equal(stops.length, vm.num('#NS.R.route.stops'));
  assert.ok(stops.every(s => typeof s.x === 'number' && s.goals), 'each step its spot and goals');
  const rules = Array.isArray(d.rules) ? d.rules : Object.values(d.rules);
  assert.ok(rules.includes('do:700>turnin:700'));
  assert.ok(Object.keys(d.spawns).length > 0, 'the objectives\' spawns');
  const why = Array.isArray(d.why) ? d.why : Object.values(d.why);
  assert.match(why[0], /^Step 2 of/);
  assert.ok(!JSON.stringify(d).includes(vm.evaluate('UnitName("player")')), 'not the character\'s name');
  assert.ok(vm.chatLines().some(l => /saved for a closer look/.test(l)));
});

test('an objective where it\'s least out of the way (the player, 2026-11-19, Wetlands: the busiest crocolisks were 1533 yards off, a group of 13 by the step before)', () => {
  // The rats: a busy group far off in the north-east (6), a smaller one (4) on the way to Kadrell.
  const vm = newVM({ before: ZONE + `
    STUB.qdb.npcs[800].spawns = { [38] = { { 90, 8 }, { 91, 9 }, { 90.5, 8.5 }, { 89.5, 9 }, { 90, 9.5 }, { 91, 8 },
      { 45, 46 }, { 46, 47 }, { 45.5, 46.5 }, { 44.5, 47 } } }` }).login().advance(9);
  vm.slash('route');
  const rats = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 700 then return { x = s.x, y = s.y, ax = g.ax } end end end end)()`);
  assert.ok(Math.abs(rats.x - 45.25) < 1 && Math.abs(rats.y - 46.6) < 1, 'the group on the way: ' + JSON.stringify(rats));
  assert.ok(Math.abs(rats.ax - rats.x) < 0.01, 'its area moved with it');
  // A group too small to count stays out of it.
  vm.run('NS.Route.ALT_SHARE = 0.9; NS.Route.Build()');
  const far = vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 700 then return { x = s.x, y = s.y } end end end end)()`);
  assert.ok(far.x > 85, 'only the busiest then: ' + JSON.stringify(far));
  // Why says which group.
  vm.run('NS.Route.ALT_SHARE = 0.4; NS.Route.Build()');
  const k = vm.num(`(function() for i, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 700 then return i end end end end)()`);
  const why = vm.json(`NS.Route.Why(${k})`); const w = (Array.isArray(why) ? why : Object.values(why)).join('\n');
  assert.match(w, /the group least out of the way, 4 of 10 spawns here \(2 groups; the busiest has 6\)/);
});

test('Up next numbers each step as the map does (the player, 2026-11-19)', () => {
  const vm = session();
  vm.slash('route');
  const up = vm.json('(function() local o = {} for _, s in ipairs(NS.Route.UpNext(3)) do o[#o + 1] = NS.Route.StopIndex(s) end return o end)()');
  const ks = Array.isArray(up) ? up : Object.values(up);
  ks.forEach((k, i) => assert.match(vm.evaluate(`SpellmindRoute.next[${i + 1}]:GetText()`), new RegExp(`^\\|cffb48cff${k}\\.\\|r `)));
});

// Class questlines (the player, 2026-11-20): a rogue's line from a trainer in Ironforge to a mentor in
// Loch Modan, its last step above the level; a one-step class quest here; a warrior's, not this rogue's.
const CLASS = `
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  Q[950] = { name = "Rogue Training", zone = 1537, level = 10, req = 10, classes = 8, npc = 950, ender = 950 }
  Q[951] = { name = "The Sly Trade", zone = 38, level = 12, req = 10, classes = 8, single = { 950 }, npc = 950, ender = 951 }
  Q[952] = { name = "Mastery of Shadows", zone = 38, level = 20, req = 18, classes = 8, single = { 951 }, npc = 951, ender = 951 }
  Q[953] = { name = "Lockpicking Practice", zone = 38, level = 14, req = 10, classes = 8, npc = 951, ender = 951 }
  Q[960] = { name = "Warrior's Way", zone = 38, level = 10, req = 10, classes = 1, npc = 951, ender = 951 }
  N[950] = { name = "Fenthwick", zone = 1537, spawns = { [1537] = { { 51, 15 } } }, friendly = "A" }
  N[951] = { name = "Shadow Mentor", zone = 38, spawns = { [38] = { { 60, 60 } } }, friendly = "A" }`;
const lines = vm => { const v = vm.json('NS.Dungeons.ClassLines()'); return Array.isArray(v) ? v : Object.values(v || {}); };

test('class questlines: this class\'s, joined by their prerequisites, each with the step to do now and where', () => {
  const vm = newVM({ before: ZONE + CLASS }).login().advance(9);
  const ls = lines(vm);
  assert.deepEqual(ls.map(l => l.name), ['Lockpicking Practice', 'Mastery of Shadows'], 'by level; not the warrior\'s');
  const m = ls[1];
  assert.equal(m.total, 3);
  assert.equal(m.current.id, 950);
  assert.match(m.current.from, /^Fenthwick, Ironforge \(51, 15\)/);
  assert.equal(vm.evaluate('NS.Dungeons.ClassLineText(NS.Dungeons.ClassLine(952))'), 'Step 1 of 3: Rogue Training · from Fenthwick, Ironforge (51, 15)');
  // A step done: the next one is the step to do now.
  vm.run('STUB.completed[950] = true; NS.Dungeons.classCache = nil');
  assert.equal(vm.num('NS.Dungeons.ClassLine(952).current.id'), 951);
});

test('a class questline as the route, one at a time (the player, 2026-11-20: like a dungeon\'s prep): across zones, its step above the level later; done, back to questing', () => {
  const vm = newVM({ before: ZONE + CLASS }).login().advance(9);
  vm.slash('route');
  // While questing: the one here is a step, tagged; the line elsewhere is pointed to under Where next.
  assert.ok(keys(vm).some(k => k.includes('pickup:953')));
  const all = [1, 2, 3, 4].map(k => vm.evaluate(`SpellmindRoute.next[${k}]:GetText()`) || '').join(' | ') + ' | ' + vm.evaluate('SpellmindRoute.now:GetText()');
  assert.match(all, /Lockpicking Practice.*\(class quest\)/);
  const ptr = [1, 2, 3].map(k => vm.evaluate(`SpellmindRoute.where[${k}].text:GetText()`) || '');
  const at = ptr.findIndex(t => /Class quest:.*Lockpicking Practice|Class quest:.*Mastery of Shadows/.test(t));
  assert.ok(at >= 0, JSON.stringify(ptr));
  // A click: the route through that line.
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  assert.equal(vm.evaluate('NS.R.route.classLine'), 'Mastery of Shadows');
  assert.match(vm.evaluate('SpellmindRoute.title:GetText()'), /Mastery of Shadows \(class quest\)/);
  const ks = keys(vm);
  for (const k of ['pickup:950', 'turnin:950', 'pickup:951', 'turnin:951']) assert.ok(ks.some(x => x.includes(k)), `${k} in ${ks.join(' | ')}`);
  assert.ok(!ks.some(x => x.includes(':953')) && !ks.some(x => x.includes(':952')), 'only this line, up to the level');
  assert.ok(vm.evaluate('NS.R.route.later[1]').includes('Mastery of Shadows (level 18)'));
  assert.equal(vm.evaluate('tostring(NS.Route.Keeps(NS.R.route.stops, NS.R.route.rules))'), 'true');
  const ironforge = vm.json('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("pickup:950") then return { map = s.map } end end end)()');
  assert.equal(ironforge.map, 1455, 'its first step in Ironforge');
  // Kept through a reload (the mode is saved).
  assert.deepEqual(vm.json('{ NS.Route.Mode() }'), ['class', 952, 'Mastery of Shadows']);
  // The line done: back to questing.
  vm.run('for id = 950, 952 do STUB.completed[id] = true end; NS.Dungeons.classCache = nil; NS.Route.Build()');
  assert.equal(vm.evaluate('NS.Route.Mode()'), 'questing');
  assert.equal(vm.evaluate('tostring(NS.R.route.classLine)'), 'nil');
});

test('class quests on the Quests tab and the Route tab, with the AI told; a nudge when one is open', () => {
  const vm = newVM({ before: ZONE + CLASS }).login().advance(9);
  vm.run('NS.Panel.Show("quests")');
  const q = vm.json('SpellmindPanel.drawn'); const qd = Array.isArray(q) ? q : Object.values(q || {});
  const head = qd.findIndex(r => r.kind === 'head' && r.text === 'Class quests');
  assert.ok(head >= 0, 'its section');
  assert.match(qd[head + 2].text, /Mastery of Shadows/);
  assert.match(qd[head + 2].sub, /Step 1 of 3: Rogue Training · from Fenthwick/);
  vm.slash('route');
  vm.run('NS.Panel.Show("route")');
  const r = vm.json('SpellmindPanel.drawn'); const rd = Array.isArray(r) ? r : Object.values(r || {});
  assert.ok(rd.some(x => /Class quest:.*Mastery of Shadows/.test(x.text || '')), 'under Plan for');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const part = JSON.parse(vm.evaluate('NS.State.JSON.encode(NS.Route.Part())'));
  assert.equal(part.classQuest, 'Mastery of Shadows');
  // The nudge: both lines open now, one toast.
  const n = vm.json('NS.Nudges.Detect.classq()');
  const one = Array.isArray(n) ? n[0] : n[1];
  assert.equal(one.title, '2 class quests ready');
  assert.match(one.text, /^Lockpicking Practice.*, and 1 more\.$/);
  assert.doesNotMatch(one.text, /Quests tab/, 'short: the hover says where a click goes');
  assert.equal(vm.evaluate('NS.Nudges.TabFor("classq")'), 'quests');
});

test('inside the current step\'s area, no line from you to it, on the map or the minimap (the player, 2026-11-20)', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  // Away from the rats: the gold line on both.
  vm.run('NS.Route.DrawMap()');
  const gold = (vm2) => { const n = vm2.num('NS.Route.marks.linesShown'); const c = []; for (let k = 1; k <= n; k++) c.push(vm2.json(`NS.Route.marks.lines[${k}].color`)); return c.filter(x => x && x[0] === 1 && x[1] === 0.82).length; };
  assert.ok(gold(vm) > 0, 'the line to the rats');
  vm.run('STUB.minimapRadius = 2000; NS.Route.Draw(); NS.RoutePins.Update(true)');
  const miniGold = () => { const n = vm.num('NS.RoutePins.linesShown'); let g = 0; for (let k = 1; k <= n; k++) { const c = vm.json(`NS.RoutePins.lines[${k}].color`); if (c[0] === 1 && c[1] === 0.82) g++; } return g; };
  assert.ok(miniGold() > 0);
  // Among them (their area around 20, 20): none; the step after's line stays.
  vm.run('STUB.player.x, STUB.player.y = 0.205, 0.205; NS.Route.MapLive(); NS.Route.Draw(); NS.RoutePins.Update(true)');
  assert.equal(vm.evaluate('tostring(NS.Route.InArea(NS.Route.Current()))'), 'true');
  assert.equal(gold(vm), 0, 'none on the map');
  assert.equal(miniGold(), 0, 'none on the minimap');
  // The arrow says you're there, no yards, no arrow.
  vm.run('NS.Route.ArrowSync(); NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.dist:GetText()'), /You're in the area/);
  assert.equal(vm.evaluate('tostring(SpellmindArrow.tex.shown)'), 'false');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /Kobold Candles/);
  // The minimap shows the area, faintly, centred on it (the player, 2026-11-20).
  assert.equal(vm.evaluate('tostring(NS.RoutePins.areaShown)'), 'true');
  const area = vm.json('(function() local t = NS.RoutePins.areaTex; local _, _, _, x, y = t:GetPoint(); return { w = t:GetWidth(), h = t:GetHeight(), x = x, y = y, a = t.vertexColor and t.vertexColor[4] } end)()');
  const g = vm.json('(function() for _, g in ipairs(NS.Route.Current().goals) do if g.kind == "do" then return { ax = g.ax, ay = g.ay, rx = g.rx, ry = g.ry } end end end)()');
  // 3000 x 2000 yards, 70 px to 2000 yards: 0.035 px a yard.
  assert.ok(Math.abs(area.w - 2 * g.rx / 100 * 3000 * 0.035) < 0.01 && Math.abs(area.h - 2 * g.ry / 100 * 2000 * 0.035) < 0.01, JSON.stringify([area, g]));
  assert.ok(Math.abs(area.x - (g.ax - 20.5) * 30 * 0.035) < 0.05 && Math.abs(area.y - (20.5 - g.ay) * 20 * 0.035) < 0.05, 'at its middle: ' + JSON.stringify([area, g]));
  // Out again: back.
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.Route.MapLive()');
  assert.ok(gold(vm) > 0, 'back on the map');
  vm.run('NS.RoutePins.Update(true)');
  assert.equal(vm.evaluate('tostring(NS.RoutePins.areaShown)'), 'nil', 'out of it: gone');
});

test('class lines on real data (the player, 2026-11-20): Season of Discovery\'s ids and quests the server lacks left out; one far below listed last as "low level", no nudge', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    STUB.isForever = true
    local Q = STUB.qdb.quests
    -- A Season of Discovery class quest (no race limit, an object gives it), and one the server doesn't have.
    Q[78270] = { name = "Goblin Lockpicks", zone = 38, level = 23, req = 1, classes = 8, npc = 951, ender = 951 }
    Q[96786] = { name = "The Syndicate Sting", zone = 38, level = 14, req = 10, classes = 8, npc = 951, ender = 951 }
    STUB.serverUnknown[96786] = true
    -- A low one: level 6 at 15.
    Q[970] = { name = "Old Rogue Errand", zone = 38, level = 6, req = 4, classes = 8, npc = 951, ender = 951 }` }).login().advance(9);
  vm.run('NS.Dungeons.classCache = nil');
  vm.advance(6); // the server's answers
  vm.run('NS.Dungeons.classCache = nil');
  const ls = lines(vm);
  const names = ls.map(l => l.name);
  assert.ok(!names.includes('Goblin Lockpicks'), 'Season of Discovery: ' + names);
  assert.ok(!names.includes('The Syndicate Sting'), 'not on the server: ' + names);
  assert.equal(names[names.length - 1], 'Old Rogue Errand', 'the low one last');
  assert.equal(ls[ls.length - 1].low, true);
  assert.match(vm.evaluate('NS.Dungeons.ClassLineText(NS.Dungeons.ClassLine(970))'), /^Low level now/);
  const n = vm.json('NS.Nudges.Detect.classq()'); const one = Array.isArray(n) ? n[0] : n[1];
  assert.doesNotMatch(one.text, /Old Rogue Errand/);
});

test('versions of one class step (the player, 2026-11-20): from each race\'s starting area, one shown (your race\'s), the others under it; the step\'s level shown', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    -- The same rogue step at 16 from Stormwind, Teldrassil and Ironforge.
    Q[981] = { name = "Alther's Mill", zone = 38, level = 16, req = 16, classes = 8, npc = 981, ender = 981 }
    Q[982] = { name = "Erion's Behest", zone = 38, level = 16, req = 16, classes = 8, npc = 982, ender = 982 }
    Q[983] = { name = "To Hulfdan!", zone = 38, level = 16, req = 16, classes = 8, npc = 983, ender = 983 }
    N[981] = { name = "Renzik", zone = 1519, spawns = { [1519] = { { 78, 71 } } }, friendly = "A" }
    N[982] = { name = "Jannok Breezesong", zone = 141, spawns = { [141] = { { 56, 60 } } }, friendly = "A" }
    N[983] = { name = "Hulfdan Blackbeard", zone = 1537, spawns = { [1537] = { { 52, 15 } } }, friendly = "A" }` }).login().advance(9);
  const names = lines(vm).map(l => l.name);
  assert.ok(names.includes('To Hulfdan!'), 'the dwarf\'s own: ' + names);
  assert.ok(!names.includes("Alther's Mill") && !names.includes("Erion's Behest"), 'the others folded: ' + names);
  const v = vm.evaluate('NS.Dungeons.VersionsText(NS.Dungeons.ClassLine(983))');
  assert.match(v, /^Other versions: /);
  assert.match(v, /Renzik/); assert.match(v, /Jannok Breezesong/);
  // A folded one can still be routed (as when it was planned before).
  assert.equal(vm.evaluate('NS.Dungeons.ClassLine(981).name'), "Alther's Mill");
  // A human: the human's shown.
  vm.run('STUB.player.race = { "Human", "Human", 1 }; NS.Dungeons.classCache = nil');
  const h = lines(vm).map(l => l.name);
  assert.ok(h.includes("Alther's Mill") && !h.includes('To Hulfdan!'), 'the human\'s own: ' + h);
  // Started one wins: the night elf version in the log.
  vm.run('STUB.quests[#STUB.quests + 1] = { title = "Erion\'s Behest", questID = 982, level = 16 }; NS.Dungeons.classCache = nil');
  const s = lines(vm).map(l => l.name);
  assert.ok(s.includes("Erion's Behest"), 'the one started: ' + s);
  // The line's level is its current step's: the Mastery of Shadows line shows 10 (Rogue Training), not 20.
  assert.equal(vm.num('NS.Dungeons.ClassLine(952).stepLevel'), 10);
});

test('a nudge as tall as its words: a long one grows the toast, the buttons under the text (the player, 2026-11-20)', () => {
  const vm = newVM().login().advance(9);
  vm.run('NS.Nudges.Demo()');
  vm.advance(3);
  const short = vm.num('SpellmindNudge:GetHeight()');
  assert.equal(short, 74);
  vm.run('SpellmindNudge.text.GetStringHeight = function() return 42 end; SpellmindNudge:Hide(); NS.Nudges.Next()');
  assert.equal(vm.num('SpellmindNudge:GetHeight()'), 10 + 14 + 3 + 42 + 26, 'room for three lines and the buttons');
});

test('the route keeps its order as you quest (the player, 2026-11-20: six steps done quickly, the whole order changed); new steps where they add least; Rebuild makes it again', () => {
  const vm = session();
  vm.slash('route');
  const first = keys(vm);
  // Walked off to Ironband's corner: made again from here, his stops would come first; kept, they don't,
  // but for his pick up, done there on the spot (2026-11-30).
  vm.run('STUB.player.x, STUB.player.y = 0.84, 0.84; NS.Route.Build()');
  assert.equal(vm.evaluate('tostring(NS.R.route.kept)'), 'true');
  assert.deepEqual(keys(vm), ['pickup:702', ...first.filter(k => k !== 'pickup:702')], 'the same order, his pick up first');
  // A new pick up by Kadrell: in beside his stop, the rest as they were.
  vm.run(`local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    N[990] = { name = "Kadrell's Friend", zone = 38, spawns = { [38] = { { 51, 53 } } }, friendly = "A" }
    Q[990] = { name = "A Friend's Favour", zone = 38, level = 15, npc = 990, ender = 990 }
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil
    NS.Route.Build()`);
  vm.advance(1); vm.run('NS.Route.Build()');
  const after = keys(vm);
  const at = after.findIndex(k => k.includes(':990'));
  assert.ok(at >= 0, 'the new step: ' + after.join(' | '));
  // (His pick up, where the player stands, first: done on the spot.)
  assert.deepEqual(after.filter(k => !k.includes(':990') && k !== 'pickup:702'), first.filter(k => after.includes(k) && k !== 'pickup:702'), 'the others in their order');
  const kad = after.findIndex(k => k.includes('turnin:700'));
  assert.ok(Math.abs(at - kad) <= 1, 'with Kadrell, or next to him: ' + after.join(' | '));
  // Rebuild: made again from here.
  vm.run('SpellmindRoute.rebuild.scripts.OnClick(SpellmindRoute.rebuild)');
  assert.equal(vm.evaluate('tostring(NS.R.route.kept)'), 'nil');
  assert.match(keys(vm)[0], /702/, 'Ironband first, from his corner: ' + keys(vm).join(' | '));
});

test('the class quest nudge says where a line starts, short: a zone, or the item it starts from', () => {
  const vm = newVM().login().advance(9);
  assert.equal(vm.evaluate('NS.Nudges.ClassWhere("Master Mathias Shaw, Stormwind City (78, 71)")'), ', in Stormwind City');
  assert.equal(vm.evaluate('NS.Nudges.ClassWhere("an item: Elegant Letter")'), ', from an Elegant Letter (a drop)');
  assert.equal(vm.evaluate('NS.Nudges.ClassWhere("an item: Torn Page")'), ', from a Torn Page (a drop)');
  assert.equal(vm.evaluate('NS.Nudges.ClassWhere(nil)'), '');
});

test('skipping a pick up takes the quest off the route: its objective, its turn-in, its follow-ups; Back brings them back (the player, 2026-11-20)', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil
    Q[706] = { name = "Worgen in the Woods", zone = 38, level = 15, npc = 805, obj = { { { 806 } }, {}, {} }, ender = 805 }
    Q[707] = { name = "Worgen in the Woods Again", zone = 38, level = 15, npc = 805, single = { 706 }, ender = 805 }
    N[805] = { name = "Calor", zone = 38, spawns = { [38] = { { 42, 41 } } }, friendly = "A" }
    N[806] = { name = "Nightbane Shadow Weaver", zone = 38, spawns = { [38] = { { 10, 70 }, { 11, 71 } } } }`);
  vm.slash('route');
  const live = () => vm.evaluate('(function() local o = {} local c = NS.Route.Current() if c then o[#o + 1] = c.key end for _, s in ipairs(NS.Route.UpNext(20)) do o[#o + 1] = s.key end return table.concat(o, " | ") end)()');
  assert.match(live(), /do:706/);
  // Skip the stop with the pick up.
  const k = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("pickup:706") then return s.key end end end)()');
  vm.run(`NS.Route.SetSkip("${k}", true)`);
  const after = live();
  assert.doesNotMatch(after, /:706\b/, 'its objective and turn-in gone: ' + after);
  assert.doesNotMatch(after, /:707\b/, 'and the follow-up: ' + after);
  assert.match(after, /:70[0-3]/, 'the rest stay');
  // Unskip on a stop it took off (the Route tab): the quest back, its pick up too.
  const doKey = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("do:706") then return s.key end end end)()');
  vm.run(`NS.Route.SetSkip("${doKey}", false)`);
  assert.match(live(), /pickup:706/);
  assert.match(live(), /do:706/);
  vm.run(`NS.Route.SetSkip("${k}", true)`);
  // Back: all of it again.
  vm.run('NS.Route.Back()');
  assert.match(live(), /do:706/);
  assert.equal(vm.evaluate('tostring(NS.R.routeSkipQ[706])'), 'nil');
  // A turn-in of a quest in the log: only that step.
  const t700 = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("turnin:700") then return s.key end end end)()');
  vm.run(`NS.Route.SetSkip("${t700}", true)`);
  assert.equal(vm.evaluate('tostring(NS.R.routeSkipQ[700])'), 'nil', 'in the log: not taken off');
});

test('skipping an objective of a quest in the log skips its turn-in and the follow-ups; a turn-in, its follow-ups (the player, 2026-11-20: "any required step")', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil
    Q[707] = { name = "Kobold Candles Again", zone = 38, level = 15, npc = 801, single = { 700 }, ender = 801 }`);
  vm.slash('route');
  const live = () => vm.evaluate('(function() local o = {} local c = NS.Route.Current() if c then o[#o + 1] = c.key end for _, s in ipairs(NS.Route.UpNext(20)) do o[#o + 1] = s.key end return table.concat(o, " | ") end)()');
  const groups = () => vm.evaluate('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do if not NS.Route.Skipped(s) then for _, gr in ipairs(NS.Route.Groups(s)) do for _, g in ipairs(gr.goals) do o[#o + 1] = g.kind .. ":" .. g.q end end end end return table.concat(o, " ") end)()');
  assert.match(groups(), /turnin:700/);
  // Kobold Candles (in the log): skip its rats.
  const rats = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("do:700") then return s.key end end end)()');
  vm.run(`NS.Route.SetSkip("${rats}", true)`);
  const g = groups();
  assert.doesNotMatch(g, /turnin:700/, 'its turn-in: ' + g);
  assert.doesNotMatch(g, /:707/, 'its follow-up: ' + g);
  assert.match(g, /turnin:701/, 'Kadrell\'s other turn-in stays: ' + g);
  vm.run('NS.Route.Back()');
  assert.match(groups(), /turnin:700/);
  // Its turn-in skipped: the follow-up goes, the rats stay.
  const back = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("turnin:700") then return s.key end end end)()');
  vm.run(`NS.Route.SetSkip("${back}", true)`);
  const g2 = groups();
  assert.match(g2, /do:700/, 'the rats stay: ' + g2);
  assert.doesNotMatch(g2, /pickup:707/, 'the follow-up goes: ' + g2);
});

test('the counter says what\'s left, skipped apart (the player, 2026-11-20: "Step 3 of 25" started again at each rebuild)', () => {
  const vm = session();
  vm.slash('route');
  assert.equal(vm.evaluate('SpellmindRoute.step:GetText()'), '5 steps left');
  vm.run('NS.Route.Skip()');
  assert.equal(vm.evaluate('SpellmindRoute.step:GetText()'), '4 steps left · 1 skipped');
  vm.run('NS.Route.Back()');
  assert.equal(vm.evaluate('SpellmindRoute.step:GetText()'), '5 steps left');
});

test('a stop joined from nearby goals points at the goal to do first there, then the next (the player, 2026-11-20: Alchemical Hazards marked at The Third Fleet\'s spot)', () => {
  const vm = session();
  vm.run(`
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    NS.Dungeons.index, NS.Dungeons.classIds, NS.Dungeons.classCache = nil, nil, nil
    -- A giver 60 yards from Kadrell: one stop with his turn-ins.
    N[991] = { name = "Caitlin Grassman", zone = 38, spawns = { [38] = { { 50, 55 } } }, friendly = "A" }
    Q[991] = { name = "Alchemical Hazards", zone = 38, level = 15, npc = 991, ender = 991 }`);
  vm.slash('route');
  const stop = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("pickup:991") and s.key:find("turnin:700") then return s.key end end end)()');
  assert.ok(stop, 'one stop: ' + vm.evaluate('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do o[#o + 1] = s.key end return table.concat(o, " | ") end)()'));
  const point = () => vm.json(`(function() for _, s in ipairs(NS.R.route.stops) do if s.key == "${stop}" then local x, y = NS.Route.StopPoint(s) return { x, y } end end end)()`);
  assert.deepEqual(point(), [50, 52], 'Kadrell first: his turn-ins');
  // Turned in: Caitlin's spot, not his.
  vm.run('for id = 700, 701 do STUB.completed[id] = true end; STUB.quests = { { title = "Loch Modan", isHeader = true } }');
  assert.deepEqual(point(), [50, 55], 'then Caitlin');
});

test('the map\'s dots keep their size on screen when the map is zoomed, in the same place (the player, 2026-11-20)', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  vm.run('NS.Route.DrawMap()');
  const at1 = vm.json('(function() local d = NS.Route.marks.dots[1]; local _, _, _, x, y = d:GetPoint(); return { x = x, y = y, s = d:GetScale() } end)()');
  vm.run('WorldMapFrame.GetCanvasScale = function() return 2 end; NS.Route.DrawMap()');
  const at2 = vm.json('(function() local d = NS.Route.marks.dots[1]; local _, _, _, x, y = d:GetPoint(); return { x = x, y = y, s = d:GetScale() } end)()');
  assert.equal(at2.s, 0.5, 'half scale at twice the zoom: the same on screen');
  assert.ok(Math.abs(at2.x * at2.s - at1.x * at1.s) < 0.01 && Math.abs(at2.y * at2.s - at1.y * at1.s) < 0.01, 'the same spot: ' + JSON.stringify([at1, at2]));
});

test('a kept order much longer than a fresh plan from here: Rebuild says how much shorter, the order stays (the player, 2026-11-20)', () => {
  const vm = session();
  vm.slash('route');
  const first = keys(vm);
  assert.equal(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), 'Rebuild');
  // Off to Ironband's corner: kept, the fresh plan from there shorter.
  vm.run('STUB.player.x, STUB.player.y = 0.84, 0.84; NS.Route.Build(); NS.Route.Draw()');
  assert.deepEqual(keys(vm), ['pickup:702', ...first.filter(k => k !== 'pickup:702')], 'the order stays, his pick up (here) first');
  const label = vm.evaluate('SpellmindRoute.rebuild.text:GetText()');
  assert.match(label, /^Rebuild: \|cff19ff19[\d,]+ yd shorter\|r$/, label);
  assert.ok(vm.num('SpellmindRoute.rebuild:GetWidth()') > 76, 'wide enough for it');
  // Taken: the fresh plan; the button says so, then is plain again.
  vm.run('SpellmindRoute.rebuild.scripts.OnClick(SpellmindRoute.rebuild)');
  assert.match(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), /Re-planned from here/);
  vm.advance(4);
  assert.equal(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), 'Rebuild');
  assert.notDeepEqual(keys(vm), first);
});

test('Rebuild says what it did: the same order ("Already the best order") or a new one, for a few seconds (the player, 2026-11-20: it seemed to do nothing)', () => {
  const vm = session();
  vm.slash('route');
  vm.run('SpellmindRoute.rebuild.scripts.OnClick(SpellmindRoute.rebuild)');
  assert.match(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), /Already the best order/);
  vm.advance(4);
  assert.equal(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), 'Rebuild', 'back after a moment');
  // Elsewhere, kept, then made again: a new order.
  vm.run('STUB.player.x, STUB.player.y = 0.84, 0.84; NS.Route.Build(); NS.Route.Draw()');
  vm.run('SpellmindRoute.rebuild.scripts.OnClick(SpellmindRoute.rebuild)');
  assert.match(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), /Re-planned from here/);
});



// Four errands, two by the rats (one joins their stop), two by Ironband (one stop); a stale order sends
// you from Ironband's corner to the rats' and back.
const ERRANDS = `
  local Q, N = STUB.qdb.quests, STUB.qdb.npcs
  for i, at in ipairs({ { 15, 15 }, { 80, 80 }, { 18, 18 }, { 82, 82 } }) do
    N[994 + i] = { name = "Errand Giver " .. i, zone = 38, spawns = { [38] = { at } }, friendly = "A" }
    Q[994 + i] = { name = "Errand " .. i, zone = 38, level = 15, npc = 994 + i, ender = 994 + i }
  end`;
const STALE = `
  local function S(p) for _, s in ipairs(NS.R.route.stops) do if s.key:find(p) then return s end end end
  local first = S("do:700")
  NS.R.route.stops = { first, S(":996"), S(":995"), S("turnin:701"), S(":702") }
  NS.R.routeCurKey = first.key`;
const DONE = 'STUB.player.x, STUB.player.y = 0.2, 0.2; STUB.objectives[700][1].numFulfilled = 8; STUB.quests[2].complete = true; STUB.completed[997] = true; NS.Route.Build(); NS.Route.Draw()';

test('a step finished: the steps after the next one re-planned when that saves a lot, the next one kept, the button says so (the player, 2026-11-20)', () => {
  const vm = newVM({ before: ZONE + ERRANDS }).login().advance(9);
  vm.slash('route');
  vm.run(STALE);
  vm.run(DONE);
  const ks = keys(vm);
  assert.match(ks[0], /996/, 'the next one kept: ' + ks.join(' | '));
  assert.match(ks[1], /702/, 'then Ironband, beside it: ' + ks.join(' | '));
  assert.match(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), /Re-planned: [\d,]+ yd shorter/);
});

test('re-plan when it saves a lot: off, the stale order stays and only the hint shows', () => {
  const vm = newVM({ before: ZONE + ERRANDS }).login().advance(9);
  vm.slash('route');
  vm.run('NS.Route.SetAutoReplan(false)');
  vm.run(STALE);
  vm.run(DONE);
  const ks = keys(vm);
  assert.match(ks[1], /995/, 'kept as it was: ' + ks.join(' | '));
  assert.match(vm.evaluate('SpellmindRoute.rebuild.text:GetText()'), /^Rebuild: .*yd shorter/);
});

test('in combat the client keeps some values secret (a player\'s report, 2026-11-20: 331 errors a fight from the speed): never compared, the last known used', () => {
  const vm = session();
  vm.slash('route');
  // Out of combat: the speeds as they are.
  vm.run('STUB.speed = { 7, 7, 7, 4.72 }; GetUnitSpeed = function() return unpack(STUB.speed) end');
  vm.run('unpack = unpack or table.unpack');
  const cost = vm.num('NS.Route.SwimCost()');
  assert.ok(Math.abs(cost - 7 / 4.72) < 1e-6);
  // In combat: a secret value, which errors if compared (as the client's does).
  vm.run(`local S = setmetatable({}, { __lt = function() error("attempt to compare a secret number value") end,
      __le = function() error("attempt to compare a secret number value") end })
    issecretvalue = function(v) return v == S end
    GetUnitSpeed = function() return S, S, S, S end
    GetPlayerFacing = function() return S end`);
  assert.ok(Math.abs(vm.num('NS.Route.SwimCost()') - cost) < 1e-6, 'the last known');
  assert.equal(vm.num('NS.Route.Speed()'), 7);
  vm.run('NS.Route.ArrowUpdate(); NS.RoutePins.Update(true)');
  assert.equal(vm.evaluate('tostring(NS.Plain(GetPlayerFacing()))'), 'nil');
  // Without the client's check: a comparison tried safely.
  vm.run('issecretvalue = nil');
  assert.equal(vm.evaluate('tostring(NS.Plain(GetPlayerFacing()))'), 'nil');
  assert.equal(vm.num('NS.Plain(3)'), 3);
});

test('a class line\'s objectives placed though the quest has a category, not a zone; its goods bought at a vendor (the player, 2026-11-20: The Touch of Zanzil)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    -- Class quests carry a category (-162, Rogue) where a zone would be.
    Q[950].zone, Q[951].zone, Q[952].zone = -162, -162, -162
    -- The Sly Trade: kill troggs in Loch Modan.
    Q[951].obj = { { { 803 } }, {}, {} }
    -- Rogue Training: goods a vendor in Ironforge sells.
    STUB.qdb.items = STUB.qdb.items or {}
    STUB.qdb.items[5000] = { name = "Leaded Vial", vendors = { 960 } }
    N[960] = { name = "Vial Seller", zone = 1537, spawns = { [1537] = { { 55, 20 } } }, friendly = "A" }
    Q[950].obj = { {}, {}, { { 5000 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = LibQuestieDB.Item.npcDrops or function() return nil end
    LibQuestieDB.Item.objectDrops = LibQuestieDB.Item.objectDrops or function() return nil end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const goals = vm.json('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do o[#o + 1] = { k = g.kind .. ":" .. g.q, buy = g.buy, from = g.from, map = s.map } end end return o end)()');
  const gs = Array.isArray(goals) ? goals : Object.values(goals);
  const doTrogg = gs.find(g => g.k === 'do:951');
  assert.ok(doTrogg, 'the troggs, a step: ' + JSON.stringify(gs));
  const buy = gs.find(g => g.k === 'do:950');
  assert.ok(buy && buy.buy === 'Leaded Vial' && buy.from === 'Vial Seller', 'the vial, bought: ' + JSON.stringify(gs));
});

test('over the sea to a zone with no crossing known past the boat: the boat, then on to it (the player, 2026-11-29: Desolace from Menethil Harbor showed only "Desolace: Corporal Melkins")', () => {
  const vm = newVM({ before: ZONE }).login().advance(9);
  // Kalimdor (continent 1): Darkshore (1439) where the boat lands, Desolace (1443) with no crossing known to it.
  vm.run(`
    STUB.mapNames[1439], STUB.mapNames[1443] = "Darkshore", "Desolace"
    STUB.mapOrigins[1439], STUB.mapOrigins[1443] = { 0, 0 }, { 0, 4000 }
    local world, children = C_Map.GetWorldPosFromMapPos, C_Map.GetMapChildrenInfo
    C_Map.GetWorldPosFromMapPos = function(map, v) local c, w = world(map, v); return (map == 1439 or map == 1443) and 1 or c, w end
    C_Map.GetMapChildrenInfo = function(parent, kind)
      if parent == 947 then return { { mapID = 1415, name = "Eastern Kingdoms" }, { mapID = 1414, name = "Kalimdor" } } end
      if parent == 1414 then return { { mapID = 1439, name = "Darkshore" }, { mapID = 1443, name = "Desolace" } } end
      return children(parent, kind)
    end
    NS.Route.LINKS = { { "Loch Modan", 10, 50, "Darkshore", 50, 50, name = "the boat to Auberdine", how = "boat", minutes = 6 } }
    NS.R.routeLinks = nil`);
  const path = vm.json(`(function() local p = NS.Route.Plan({ map = 1432, x = 40, y = 40 }, { map = 1443, x = 50, y = 50 })
    if not p then return nil end local o = {} for _, s in ipairs(p) do o[#o + 1] = s.node.kind .. ":" .. tostring(s.how) end return o end)()`);
  assert.ok(path, 'a way');
  assert.deepEqual(Object.values(path), ['start:nil', 'link:walk', 'link:boat', 'dest:walk'], 'to the boat, over, then on to Desolace');
  const legs = vm.json(`(function() local o = {} for _, l in ipairs(NS.Route.PlanLegs(NS.Route.Plan({ map = 1432, x = 40, y = 40 }, { map = 1443, x = 50, y = 50 }), { "Desolace: Corporal Melkins" }, "Desolace")) do o[#o + 1] = l.tip[1] end return o end)()`);
  assert.deepEqual(Object.values(legs), ['Take the boat to Auberdine', 'Desolace: Corporal Melkins']);
});

test('Where next on a flight: each zone timed from where it lands, as the way there is (the player, 2026-12-01: "about 1 min away" from the plane)', () => {
  const vm = newVM({ before: ZONE + MORE + TAXI + `
    TakeTaxiNode = function(i) end` }).login().advance(9);
  vm.run('STUB.FireEvent("TAXIMAP_OPENED")');
  const mins = () => vm.json('(function() for _, z in ipairs(NS.Route.Zones(true)) do if z.zone == "Westfall" then return z.minutes end end end)()');
  const ground = mins();
  // Off to Sentinel Hill, Westfall: Westfall is where it lands.
  vm.run('TakeTaxiNode(2); STUB.onTaxi = true; UnitOnTaxi = function() return STUB.onTaxi end; NS.Route.NoteFlight()');
  vm.run('STUB.player.map, STUB.player.x, STUB.player.y = 1415, 0.5, 0.11');
  const landing = mins();
  assert.ok(typeof ground === 'number' && typeof landing === 'number' && landing < ground, `from where it lands ${landing}, from Loch Modan ${ground}`);
});

test('a flight the route didn\'t plan: the way on from where it lands ("In flight to …"), never "Cross into Eastern Kingdoms" from the air (the player, 2026-11-29)', () => {
  const vm = newVM({ before: ZONE + PREP + TAXI + `
    TakeTaxiNode = function(i) end` }).login().advance(9);
  vm.run('STUB.FireEvent("TAXIMAP_OPENED")');
  vm.slash('route');
  vm.run('NS.Route.SetMode("dungeon", "The Deadmines")');
  // Taken off for Sentinel Hill (the flight map's node 2), now over the continent.
  vm.run('TakeTaxiNode(2); STUB.onTaxi = true; UnitOnTaxi = function() return STUB.onTaxi end; NS.Route.NoteFlight()');
  assert.equal(vm.evaluate('NS.R.routeTaxiTo'), 'Sentinel Hill, Westfall');
  vm.run('STUB.player.map, STUB.player.x, STUB.player.y = 1415, 0.5, 0.11');
  const legs = () => { const o = vm.json('(function() local o = {} for _, l in ipairs(NS.Route.ArrowTarget().legs) do o[#o + 1] = l.tip[1] end return o end)()'); return Array.isArray(o) ? o : Object.values(o); };
  const d = legs();
  assert.match(d[0], /^In flight to Sentinel Hill/, JSON.stringify(d));
  assert.ok(!d.some(x => /^Cross into/.test(x)), JSON.stringify(d));
  // Where it lands not known (taken off before a /reload): nothing rather than a way from the air.
  vm.run('NS.R.routeTaxiTo = nil; NS.R.routePlan = nil; NS.R.routeWay = nil');
  assert.equal(vm.evaluate('NS.Route.ArrowTarget().text'), 'In flight');
  assert.deepEqual(legs(), []);
});

test('on a flight path the way there starts at the landing, "In flight to …"; the map line toward it (the player, 2026-11-20: it still began at the flight master left behind)', () => {
  const vm = newVM({ before: ZONE + MORE }).login().advance(9);
  vm.run(TAXI + '; STUB.FireEvent("TAXIMAP_OPENED")');
  vm.slash('route');
  vm.run('NS.Route.Aim((function() for _, z in ipairs(NS.R.route.where) do if z.zone == "Westfall" then return z end end end)())');
  const before = vm.json('(function() local o = {} for _, l in ipairs(NS.Route.ArrowTarget().legs) do o[#o + 1] = l.tip[1] end return o end)()');
  const b = Array.isArray(before) ? before : Object.values(before);
  assert.match(b[0], /Flight master at Thelsamar/, JSON.stringify(b));
  // Taken off.
  vm.run('STUB.onTaxi = true; UnitOnTaxi = function() return STUB.onTaxi end; NS.Route.NoteFlight()');
  const during = vm.json('(function() local o = {} for _, l in ipairs(NS.Route.ArrowTarget().legs) do o[#o + 1] = l.tip[1] end return o end)()');
  const d = Array.isArray(during) ? during : Object.values(during);
  assert.match(d[0], /^In flight to /, JSON.stringify(d));
  assert.ok(!d.some(x => /Flight master at Thelsamar/.test(x)), 'the takeoff left behind');
});

test('goods to buy away from the giver: the nearest vendor friendly to you, not the first one found (the player, 2026-11-20: a Stormwind quest\'s goods placed in The Barrens)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[950].zone = -162
    STUB.qdb.items = STUB.qdb.items or {}
    -- Sold in Westfall by a Horde-only goblin (listed first), and in Westfall by a friendly one.
    STUB.qdb.items[5000] = { name = "Leaded Vial", vendors = { 961, 962 } }
    N[961] = { name = "Horde Goblin", zone = 40, spawns = { [40] = { { 10, 10 } } }, friendly = "H" }
    N[962] = { name = "Friendly Seller", zone = 40, spawns = { [40] = { { 50, 50 } } }, friendly = "AH" }
    Q[950].obj = { {}, {}, { { 5000 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = LibQuestieDB.Item.npcDrops or function() return nil end
    LibQuestieDB.Item.objectDrops = LibQuestieDB.Item.objectDrops or function() return nil end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const buy = vm.json('(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 950 then return { from = g.from, zone = s.zoneName } end end end end)()');
  assert.equal(buy.from, 'Friendly Seller', JSON.stringify(buy));
});

test('the gold line runs only to the current step: not to another step on this map when the current one is elsewhere (the player, 2026-11-20)', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  vm.run('NS.Route.DrawMap()');
  const gold = () => { const n = vm.num('NS.Route.marks.linesShown'); let g = 0; for (let k = 1; k <= n; k++) { const c = vm.json(`NS.Route.marks.lines[${k}].color`); if (c && c[0] === 1 && c[1] === 0.82) g++; } return g; };
  assert.ok(gold() > 0, 'to the rats, here');
  // Skip the rats: the current step is Kadrell's; then mark his stop as another map's: none on this one.
  vm.run('local s = NS.Route.Current(); NS.Route.SetSkip(s.key, true); local c = NS.Route.Current(); c.map = 1436; NS.Route.DrawMap()');
  assert.equal(gold(), 0, 'the current step elsewhere: no gold line to another step');
});

test('/sm route why on a buy step lists every seller known, where, whose and how far; the snapshot keeps them (the player, 2026-11-20)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[950].zone = -162
    STUB.qdb.items = STUB.qdb.items or {}
    STUB.qdb.items[5000] = { name = "Leaded Vial", vendors = { 961, 962 } }
    N[961] = { name = "Horde Goblin", zone = 40, spawns = { [40] = { { 10, 10 } } }, friendly = "H" }
    N[962] = { name = "Friendly Seller", zone = 40, spawns = { [40] = { { 50, 50 } } }, friendly = "AH" }
    Q[950].obj = { {}, {}, { { 5000 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = LibQuestieDB.Item.npcDrops or function() return nil end
    LibQuestieDB.Item.objectDrops = LibQuestieDB.Item.objectDrops or function() return nil end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const k = vm.num('(function() for i, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.buy then return i end end end end)()');
  vm.slash(`route why ${k}`);
  const lines = vm.chatLines().join('\n');
  assert.match(lines, /bought from Friendly Seller; 2 seller\(s\) known/);
  assert.match(lines, /Leaded Vial: Horde Goblin, Westfall · H \(not for you\)/);
  assert.match(lines, /Leaded Vial: Friendly Seller, Westfall · AH/);
  const v = vm.json('SpellmindDB.routeDebug.vendors[950]');
  assert.equal((Array.isArray(v) ? v : Object.values(v)).length, 2);
});

test('items sold nearby and dropped far away: bought (the player, 2026-11-20: The Touch of Zanzil\'s goods went to a drop area in The Barrens)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[950].zone = -162
    STUB.qdb.items = STUB.qdb.items or {}
    -- Dropped by mobs in Westfall (many), sold in Ironforge (by the giver).
    STUB.qdb.items[5000] = { name = "Leaded Vial", vendors = { 962 }, drops = { 963 } }
    N[962] = { name = "Ironforge Seller", zone = 1537, spawns = { [1537] = { { 52, 16 } } }, friendly = "A" }
    N[963] = { name = "Vial Thief", zone = 40, spawns = { [40] = { { 40, 40 }, { 41, 41 }, { 42, 40 }, { 40, 42 } } } }
    Q[950].obj = { {}, {}, { { 5000 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = function(id) local it = STUB.qdb.items[id]; return it and it.drops end
    LibQuestieDB.Item.objectDrops = function() return nil end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const g = vm.json('(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 950 then return { buy = g.buy, from = g.from, zone = s.zoneName } end end end end)()');
  assert.equal(g.buy, 'Leaded Vial', JSON.stringify(g));
  assert.equal(g.from, 'Ironforge Seller');
});

test('the line from you starts beside you on the way, not back at its nearest corner (the player, 2026-12-01: it ran back to where the way began, then turned round)', () => {
  const vm = session();
  // Planned from (0, 0): a short dip to a corner, then a long straight stretch the other way to the target.
  // You've walked on since, beside that stretch's middle.
  const r = vm.json(`(function()
    local list = { { c = 0, x = 0, y = 0 }, { c = 0, x = 60, y = -60 }, { c = 0, x = -1000, y = 1000 }, { c = 0, x = -1050, y = 1050 }, { c = 0, x = -1100, y = 1100 } }
    local out = NS.Route.Ahead({ c = 0, x = -300, y = 330 }, list)
    local o = {}
    for _, p in ipairs(out) do o[#o + 1] = p.x end
    return o
  end)()`);
  assert.deepEqual(r, [-1000, -1050, -1100], 'the corner and the start behind are gone');
  // Before the way's start: it's kept.
  const before = vm.json(`(function()
    local list = { { c = 0, x = 0, y = 0 }, { c = 0, x = 100, y = 0 }, { c = 0, x = 200, y = 0 } }
    return #NS.Route.Ahead({ c = 0, x = -50, y = 0 }, list)
  end)()`);
  assert.equal(before, 3);
});

test('a trail around a wall: the minimap and the arrow follow it, though the target is nearer in a straight line (the player, 2026-11-20, in Stormwind)', () => {
  const vm = session();
  vm.slash('route');
  // You at (0, 0) yards; the target 150 north; the trail goes 200 west, 400 north, then back east.
  const r = vm.json(`(function()
    local me = { c = 0, x = 0, y = 0 }
    local path = { { c = 0, x = 0, y = 200 }, { c = 0, x = 400, y = 200 }, { c = 0, x = 400, y = 0 } }
    local target = { c = 0, x = 150, y = 0 }
    local aim = NS.Route.LookAhead(me, path, target)
    return { x = aim.x, y = aim.y }
  end)()`);
  assert.ok(r.y > 50, 'aimed along the trail (west), not at the target: ' + JSON.stringify(r));
});

test('walking a trail, the arrow\'s yards only go down: a point walked past isn\'t counted back to (the player, 2026-11-26)', () => {
  const vm = session();
  vm.slash('route');
  // A trail north with a bend: points 100 yards apart, then east to the target.
  const yards = vm.json(`(function()
    local path = { { c = 0, x = 0, y = 0 }, { c = 0, x = 100, y = 0 }, { c = 0, x = 200, y = 0 }, { c = 0, x = 300, y = -100 } }
    local target = { c = 0, x = 300, y = -200 }
    local out = {}
    for s = 0, 290, 10 do
      local me = s <= 200 and { c = 0, x = s, y = 0 } or { c = 0, x = s, y = -(s - 200) }
      local _, along = NS.Route.LookAhead(me, path, target)
      out[#out + 1] = along
    end
    return out
  end)()`);
  const ys = Array.isArray(yards) ? yards : Object.values(yards);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] < ys[i - 1] + 1e-6, 'went up at step ' + i + ': ' + ys.map(Math.round).join(' '));
});

test('in a class line\'s stop, the quests\' own order: turn in the one done before picking up the next (the player, 2026-11-20: at Doc Mixilpixil)', () => {
  const vm = newVM({ before: ZONE + CLASS }).login().advance(9);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  // Fenthwick gives Rogue Training (950), takes it back, and gives The Sly Trade (951): one stop.
  const order = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do if s.key:find("950") then local o = {} for _, g in ipairs(s.goals) do o[#o + 1] = g.kind .. ":" .. g.q end return table.concat(o, " ") end end end)()');
  const at = k => order.split(' ').indexOf(k);
  assert.ok(at('pickup:950') < at('turnin:950') && at('turnin:950') < at('pickup:951'), order);
});

test('goods from two shops: a step for each item, with its seller; done as the log counts it (the player, 2026-11-20: four items in four places were one step)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[950].zone = -162
    STUB.qdb.items = STUB.qdb.items or {}
    STUB.qdb.items[5000] = { name = "Simple Wildflowers", vendors = { 964 } }
    STUB.qdb.items[5001] = { name = "Bronze Tube", vendors = { 965 } }
    N[964] = { name = "Florist", zone = 1537, spawns = { [1537] = { { 20, 30 } } }, friendly = "A" }
    N[965] = { name = "Jasper Fel", zone = 1537, spawns = { [1537] = { { 80, 70 } } }, friendly = "A" }
    Q[950].obj = { {}, {}, { { 5000 }, { 5001 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = function() return nil end
    LibQuestieDB.Item.objectDrops = function() return nil end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const items = vm.json('(function() local o = {} for i, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 950 then o[#o + 1] = { stop = i, key = NS.Route.GoalKey(g), text = NS.Route.GoalText(g) } end end end return o end)()');
  const it = Array.isArray(items) ? items : Object.values(items);
  assert.equal(it.length, 2, JSON.stringify(it));
  assert.notEqual(it[0].stop, it[1].stop, 'two stops: the shops are far apart');
  assert.ok(it.some(x => /buy Simple Wildflowers .*from Florist/.test(x.text)) && it.some(x => /buy Bronze Tube .*from Jasper Fel/.test(x.text)), JSON.stringify(it));
  // Each before the turn-in.
  assert.equal(vm.evaluate('tostring(NS.Route.Keeps(NS.R.route.stops, NS.R.route.rules))'), 'true');
  // The wildflowers counted in the log: that step done.
  vm.run('STUB.quests[#STUB.quests + 1] = { title = "Rogue Training", questID = 950, level = 10 }; STUB.objectives[950] = { { text = "Simple Wildflowers: 1/1", numFulfilled = 1, numRequired = 1 }, { text = "Bronze Tube: 0/1", numFulfilled = 0, numRequired = 1 } }');
  const done = vm.json('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 950 then o[#o + 1] = { buy = g.buy, done = NS.Route.GoalDone(g) } end end end return o end)()');
  const d = Array.isArray(done) ? done : Object.values(done);
  assert.deepEqual(d.map(x => x.buy + ':' + x.done).sort(), ['Bronze Tube:false', 'Simple Wildflowers:true']);
});

test('an item no one sells, taken from the ground: a step of its own, "take … (on the ground)" (the player, 2026-11-20: the silk thread spool)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[950].zone = -162
    STUB.qdb.items = STUB.qdb.items or {}
    STUB.qdb.items[5001] = { name = "Bronze Tube", vendors = { 965 } }
    STUB.qdb.items[5002] = { name = "Spool of Silk Thread", objs = { 970 } }
    STUB.qdb.objects = STUB.qdb.objects or {}
    STUB.qdb.objects[970] = { spawns = { [1537] = { { 20, 80 } } } }
    N[965] = { name = "Jasper Fel", zone = 1537, spawns = { [1537] = { { 80, 20 } } }, friendly = "A" }
    Q[950].obj = { {}, {}, { { 5001 }, { 5002 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = function() return nil end
    LibQuestieDB.Item.objectDrops = function(id) local it = STUB.qdb.items[id]; return it and it.objs end
    LibQuestieDB.Object = LibQuestieDB.Object or {}
    LibQuestieDB.Object.spawns = function(id) local o = STUB.qdb.objects[id]; return o and o.spawns end
    LibQuestieDB.Object.name = function() return "Spool" end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  const texts = vm.json('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 950 then o[#o + 1] = NS.Route.GoalText(g) end end end return o end)()');
  const tx = (Array.isArray(texts) ? texts : Object.values(texts)).join(' | ');
  assert.match(tx, /buy Bronze Tube .*from Jasper Fel/, tx);
  assert.match(tx, /take Spool of Silk Thread .*on the ground/, tx);
});

test('questing: a quest of several goods, a step for each where it\'s got here (a seller, a drop area, the ground), the rest under Elsewhere; the turn-in waits for them (the player, 2026-11-20)', () => {
  const vm = session();
  vm.run(`
    table.insert(STUB.quests, { title = "Mixed Goods", questID = 706, level = 15 })
    STUB.objectives[706] = { { text = "Bronze Tube: 0/1", numFulfilled = 0, numRequired = 1 }, { text = "Murloc Fin: 0/4", numFulfilled = 0, numRequired = 4 },
      { text = "Spool of Thread: 0/1", numFulfilled = 0, numRequired = 1 }, { text = "Blue Gem: 0/1", numFulfilled = 0, numRequired = 1 } }
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[706] = { name = "Mixed Goods", zone = 38, level = 15, obj = { {}, {}, { { 900 }, { 901 }, { 902 }, { 903 } } }, ender = 801 }
    N[804] = { name = "Tinkerwiz", zone = 38, spawns = { [38] = { { 45, 45 } } }, friendly = "A" }
    N[805] = { name = "Murloc", zone = 38, spawns = { [38] = { { 70, 20 }, { 71, 21 }, { 69, 19 } } } }
    N[806] = { name = "Gemcutter", zone = 1537, spawns = { [1537] = { { 50, 50 } } }, friendly = "A" }
    local items = { [900] = { name = "Bronze Tube", vendors = { 804 } }, [901] = { name = "Murloc Fin", drops = { 805 } },
      [902] = { name = "Spool of Thread", objs = { 970 } }, [903] = { name = "Blue Gem", vendors = { 806 } } }
    local objs = { [970] = { [38] = { { 30, 70 } } } }
    LibQuestieDB.Item = { name = function(id) return items[id] and items[id].name end, vendors = function(id) return items[id] and items[id].vendors end,
      npcDrops = function(id) return items[id] and items[id].drops end, objectDrops = function(id) return items[id] and items[id].objs end }
    LibQuestieDB.Object = LibQuestieDB.Object or {}
    LibQuestieDB.Object.spawns = function(id) return objs[id] end
    LibQuestieDB.Object.name = function() return "Spool" end`);
  const ks = keys(vm).join(' ');
  for (const k of ['do:706.1', 'do:706.2', 'do:706.3']) assert.ok(ks.includes(k), `${k} in ${ks}`);
  assert.ok(!ks.includes('turnin:706'), `no turn-in while the gem is elsewhere: ${ks}`);
  const texts = vm.json('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.q == 706 then o[#o + 1] = NS.Route.GoalText(g) .. (g.rx and " [area]" or "") end end end return o end)()');
  const tx = (Array.isArray(texts) ? texts : Object.values(texts)).join(' | ');
  assert.match(tx, /buy Bronze Tube .*from Tinkerwiz/, tx);
  assert.match(tx, /get Murloc Fin .*0\/4.*\[area\]/, tx);
  assert.match(tx, /take Spool of Thread .*on the ground/, tx);
  assert.match(vm.evaluate('NS.Route.GoalText(NS.R.route.elsewhere.Ironforge[1])'), /buy Blue Gem .*from Gemcutter/);
  // The gem got: the turn-in comes on the route, after the rest.
  vm.run('STUB.objectives[706][4] = { text = "Blue Gem: 1/1", numFulfilled = 1, numRequired = 1, finished = true }');
  const after = keys(vm);
  const at = re => after.findIndex(k => re.test(k));
  assert.ok(at(/turnin:706/) > at(/do:706\.1/) && at(/turnin:706/) > at(/do:706\.2/) && at(/turnin:706/) > at(/do:706\.3/), after.join(' '));
});

test('an item two quests in the log need: the buy step says how many (the player, 2026-11-20)', () => {
  const vm = session();
  vm.run(TUBE + `
    STUB.qdb.npcs[804].spawns = { [38] = { { 45, 45 } } }
    table.insert(STUB.quests, { title = "Gnome Parts", questID = 707, level = 15 })
    STUB.objectives[707] = { { text = "Bronze Tube: 0/1", numFulfilled = 0, numRequired = 1 } }
    STUB.qdb.quests[707] = { name = "Gnome Parts", zone = 38, level = 15, obj = { {}, {}, { { 900 } } }, ender = 801 }`);
  keys(vm);
  const text = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 705 then return NS.Route.GoalText(g) end end end end)()');
  assert.match(text, /\(buy 2: Gnome Parts needs one too\)/, text);
  // The other one's tube got: no note.
  vm.run('STUB.objectives[707][1] = { text = "Bronze Tube: 1/1", numFulfilled = 1, numRequired = 1, finished = true }');
  const later = vm.evaluate('(function() for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 705 then return NS.Route.GoalText(g) end end end end)()');
  assert.doesNotMatch(later, /buy 2/, later);
});

test('a sold-out seller of one of a class quest\'s goods: seen at the window, that item\'s step says so; the other item\'s step stays (the player, 2026-11-20: Billibub had no Bronze Tube)', () => {
  const vm = newVM({ before: ZONE + CLASS + `
    local Q, N = STUB.qdb.quests, STUB.qdb.npcs
    Q[950].zone = -162
    STUB.qdb.items = STUB.qdb.items or {}
    STUB.qdb.items[5000] = { name = "Simple Wildflowers", vendors = { 964 } }
    STUB.qdb.items[5001] = { name = "Bronze Tube", vendors = { 965 } }
    N[964] = { name = "Florist", zone = 1537, spawns = { [1537] = { { 20, 30 } } }, friendly = "A" }
    N[965] = { name = "Jasper Fel", zone = 1537, spawns = { [1537] = { { 80, 70 } } }, friendly = "A" }
    Q[950].obj = { {}, {}, { { 5000 }, { 5001 } } }` }).login().advance(9);
  vm.run(`LibQuestieDB.Item = LibQuestieDB.Item or {}
    LibQuestieDB.Item.name = function(id) local it = STUB.qdb.items[id]; return it and it.name end
    LibQuestieDB.Item.vendors = function(id) local it = STUB.qdb.items[id]; return it and it.vendors end
    LibQuestieDB.Item.npcDrops = function() return nil end
    LibQuestieDB.Item.objectDrops = function() return nil end`);
  vm.slash('route');
  vm.run('NS.Route.SetMode("class", 952, "Mastery of Shadows")');
  vm.run(`UnitGUID = (function(old) return function(u) if u == "npc" then return "Creature-0-5250-0-38-965-0000ABCD" end return old(u) end end)(UnitGUID)
    GetMerchantNumItems = function() return 1 end
    GetMerchantItemLink = function() return "item:2901" end
    STUB.FireEvent("MERCHANT_SHOW")`);
  assert.ok(vm.num('SpellmindDB.routeNoStock["965:5001"]') > 0, 'remembered');
  const texts = vm.json('(function() local o = {} for _, s in ipairs(NS.R.route.stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 950 then o[#o + 1] = NS.Route.GoalText(g) end end end return o end)()');
  const tx = (Array.isArray(texts) ? texts : Object.values(texts)).join(' | ');
  assert.match(tx, /Bronze Tube .*Jasper Fel has none right now/, tx);
  assert.match(tx, /buy Simple Wildflowers .*from Florist/, tx);
});

test('out in the open, a trail back the way you came is left: the straight way; in a city it stands (the player, 2026-11-20, in the Wetlands)', () => {
  const vm = session();
  vm.slash('route');
  // From (40, 40) south to (40, 60), west to (20, 60), north to the rats (20, 21): first well away from them.
  const pts = [];
  for (let y = 40; y <= 60; y += 0.5) pts.push([0.40, y / 100]);
  for (let x = 40; x >= 20; x -= 0.5) pts.push([x / 100, 0.60]);
  for (let y = 60; y >= 21; y -= 0.5) pts.push([0.20, y / 100]);
  WALK(vm, pts);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const c = vm.json('NS.Route.Current()');
  const way = `NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y}))`;
  vm.run('STUB.player.resting = false');
  assert.equal(vm.evaluate(`tostring(${way})`), 'nil', 'straight');
  vm.run('STUB.player.resting = true');
  assert.notEqual(vm.evaluate(`tostring(${way})`), 'nil', 'in a city: the trail');
});

test('the world map\'s gold line leaves a trail point once you\'re past it, as the minimap does (the player, 2026-11-20: the line went back to it)', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  // A trail from (40, 40) south to (40, 60), west, north to the rats; in a city, so it's taken.
  const pts = [];
  for (let y = 40; y <= 60; y += 0.5) pts.push([0.40, y / 100]);
  for (let x = 40; x >= 20; x -= 0.5) pts.push([x / 100, 0.60]);
  for (let y = 60; y >= 21; y -= 0.5) pts.push([0.20, y / 100]);
  WALK(vm, pts);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil; NS.Route.ArrowUpdate(); NS.Route.DrawMap()');
  const first = vm.json('NS.Route.marks.live.first');
  assert.ok(first, 'the line drawn along the trail');
  // Walked down the trail, past its first bend's point, the kept way unchanged: the map draws again, from the next one.
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.61; NS.Route.MapLive()');
  const after = vm.json('NS.Route.marks.live.first');
  assert.notDeepEqual(after, first, 'not back to the point walked past');
});

test('out in the open, a road walked end to end is followed, not left for a straight line over ground no one walked (the player, 2026-11-29: over the mountains to Excavation Site: Wetlands)', () => {
  const vm = session();
  vm.slash('route');
  vm.run('STUB.player.resting = false');
  const c = vm.json('NS.Route.Current()');
  // The same dog-leg as a trip taken once (next test), walked twice: a road round something.
  const leg = [];
  for (let x = 40; x >= c.x; x -= 0.5) leg.push([x / 100, 0.40]);
  for (let y = 40; y >= c.y; y -= 0.5) leg.push([c.x / 100, y / 100]);
  WALK(vm, leg);
  WALK(vm, [...leg].reverse());
  WALK(vm, leg);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const way = `NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y}))`;
  assert.notEqual(vm.evaluate(`tostring(${way})`), 'nil', 'the road');
  assert.equal(vm.evaluate('NS.Ground.last.result'), 'along the ground walked, end to end');
  // Far longer than the straight way (more than RT.STRAIGHT_WALKED): the straight way after all.
  vm.run(`NS.Route.STRAIGHT_WALKED = 1.2; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil`);
  assert.equal(vm.evaluate(`tostring(${way})`), 'nil');
});

test('a road that goes the other way first (2.5x the straight way, like the one up the mountain to Excavation Site: Wetlands) is followed when it\'s a road, not when it was walked once (the player, 2026-11-29)', () => {
  const road = (vm, c, times) => {
    // South first, then west, then north up to the target: about 2.5x the straight way.
    const leg = [];
    for (let y = 40; y <= 60; y += 0.5) leg.push([0.40, y / 100]);
    for (let x = 40; x >= c.x; x -= 0.5) leg.push([x / 100, 0.60]);
    for (let y = 60; y >= c.y; y -= 0.5) leg.push([c.x / 100, y / 100]);
    for (let k = 0; k < times; k++) WALK(vm, k % 2 ? [...leg].reverse() : leg);
  };
  for (const [times, followed] of [[2, true], [1, false]]) {
    const vm = session();
    vm.slash('route');
    vm.run('STUB.player.resting = false');
    const c = vm.json('NS.Route.Current()');
    road(vm, c, times);
    vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
    vm.evaluate(`tostring(NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y})))`);
    const last = vm.json('{ result = NS.Ground.last.result, share = NS.Ground.last.roadShare, len = NS.Ground.last.walkedLength, straight = NS.Ground.last.straight }');
    if (followed) assert.equal(last.result, 'along the ground walked, end to end', JSON.stringify(last));
    else assert.notEqual(last.result, 'along the ground walked, end to end', JSON.stringify(last));
  }
});

test('a road that goes well out of its way round ground walked across all along is left for the straight way; round ground no one walked it stands (the player, 2026-12-14, by Lake Nazferiti)', () => {
  for (const [crossed, followed] of [[false, true], [true, false]]) {
    const vm = session();
    vm.slash('route');
    vm.run('STUB.player.resting = false');
    const c = vm.json('NS.Route.Current()');
    // South first, then west, then north up to the target (about 2.5x the straight way), walked twice: a road.
    const leg = [];
    for (let y = 40; y <= 60; y += 0.5) leg.push([0.40, y / 100]);
    for (let x = 40; x >= c.x; x -= 0.5) leg.push([x / 100, 0.60]);
    for (let y = 60; y >= c.y; y -= 0.5) leg.push([c.x / 100, y / 100]);
    WALK(vm, leg);
    WALK(vm, [...leg].reverse());
    if (crossed) {
      // The field between: short walks across the straight line every 0.8% (24 yards), each its own trip
      // (a jump far off between them, so they aren't one walk along the line).
      const dx = c.x - 40, dy = c.y - 40, d = Math.hypot(dx, dy);
      const px = -dy / d * 0.3, py = dx / d * 0.3;
      for (let k = 1; k * 0.8 < d; k++) {
        const t = k * 0.8 / d, x = 40 + dx * t, y = 40 + dy * t;
        WALK(vm, [[(x - px) / 100, (y - py) / 100], [x / 100, y / 100], [(x + px) / 100, (y + py) / 100], [0.95, 0.95]]);
      }
    }
    vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
    const way = vm.evaluate(`tostring(NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y})))`);
    const last = vm.json('{ result = NS.Ground.last.result, gap = NS.Ground.last.gap, open = NS.Ground.last.open, len = NS.Ground.last.walkedLength, straight = NS.Ground.last.straight }');
    if (followed) {
      assert.equal(last.result, 'along the ground walked, end to end', JSON.stringify(last));
      assert.ok(last.gap > 40, 'the ground between not walked: ' + JSON.stringify(last));
    } else {
      assert.equal(way, 'nil', 'straight: ' + JSON.stringify(last));
      assert.equal(last.open, true, JSON.stringify(last));
    }
  }
});

test('a road walked end to end: its ends walked only once (the last stretch to a way in, walked going in) still join it (the player, 2026-11-29)', () => {
  const vm = session();
  vm.slash('route');
  vm.run('STUB.player.resting = false');
  const c = vm.json('NS.Route.Current()');
  const leg = [];
  for (let x = 40; x >= c.x; x -= 0.5) leg.push([x / 100, 0.40]);
  for (let y = 40; y >= c.y; y -= 0.5) leg.push([c.x / 100, y / 100]);
  WALK(vm, leg);
  // The middle walked twice more; the first 200 yards and the last 200 only that once.
  const middle = leg.filter(([x, y]) => x <= 0.40 - 200 / 3000 && !(x === c.x / 100 && y <= c.y / 100 + 200 / 2000));
  WALK(vm, [...middle].reverse());
  WALK(vm, middle);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const way = `NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y}))`;
  assert.notEqual(vm.evaluate(`tostring(${way})`), 'nil', 'the road');
  assert.equal(vm.evaluate('NS.Ground.last.result'), 'along the ground walked, end to end');
});

test('out in the open, a trail is taken only when it\'s about as direct as the straight way: a road there, not another trip walked (the player, 2026-11-20)', () => {
  const vm = session();
  vm.slash('route');
  vm.run('STUB.player.resting = false');
  const c = vm.json('NS.Route.Current()');
  // Another trip: a dog-leg west then north to the rats, never farther from them than now, but ~1.4x the straight way.
  const leg = [];
  for (let x = 40; x >= c.x; x -= 0.5) leg.push([x / 100, 0.40]);
  for (let y = 40; y >= c.y; y -= 0.5) leg.push([c.x / 100, y / 100]);
  WALK(vm, leg);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const way = `NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y}))`;
  assert.equal(vm.evaluate(`tostring(${way})`), 'nil', 'the straight way');
  // In a city, the same trail is a way round walls.
  vm.run('STUB.player.resting = true');
  assert.notEqual(vm.evaluate(`tostring(${way})`), 'nil');
  // A road almost straight there: taken out in the open too.
  vm.run('NS.Route.ForgetTrails(); STUB.player.resting = false');
  const road = [];
  for (let k = 0; k <= 40; k++) road.push([(40 + (c.x - 40) * k / 40) / 100, (40 + (c.y - 40) * k / 40 + (k > 0 && k < 40 ? 0.3 : 0)) / 100]);
  WALK(vm, road);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  assert.notEqual(vm.evaluate(`tostring(${way})`), 'nil', 'the road');
});

test('a turn-in Questie puts in another zone isn\'t placed at the game\'s marker on this map (the player, 2026-11-27: Historian Karnik, in Ironforge, at the Wetlands map\'s edge)', () => {
  const vm = session();
  vm.run(`STUB.qdb.npcs[810] = { name = "Historian Karnik", zone = 1537, spawns = { [1537] = { { 70, 18 } } }, friendly = "A" }
    STUB.qdb.quests[701].ender = 810
    STUB.questsOnMap = { [1432] = { { questID = 701, x = 0.23, y = 0.9 } } }`);
  const r = vm.json(`(function()
    local route = NS.Route.Build()
    local placed = false
    for _, s in ipairs(route.stops) do for _, g in ipairs(s.goals) do if g.q == 701 and g.kind == "turnin" then placed = true end end end
    local away = false
    for zone, list in pairs(route.elsewhere or {}) do for _, g in ipairs(list) do if g.q == 701 then away = zone end end end
    return { placed = placed, away = away }
  end)()`);
  assert.equal(r.placed, false, 'no step at the marker');
  assert.equal(r.away, 'Ironforge', 'listed under Ironforge');
});

test('an objective Questie has no spot for, placed at the game marker: a circle around it, as the others have (the player, 2026-11-20: Trying Times)', () => {
  const vm = session();
  vm.run('STUB.qdb.npcs[800].spawns = {}; STUB.questsOnMap = { [1432] = { { questID = 700, x = 0.2, y = 0.2 } } }');
  const g = vm.json('(function() for _, s in ipairs(NS.Route.Build().stops) do for _, g in ipairs(s.goals) do if g.kind == "do" and g.q == 700 then return { ax = g.ax, ay = g.ay, rx = g.rx, ry = g.ry } end end end end)()');
  assert.equal(g.ax, 20); assert.equal(g.ay, 20);
  assert.ok(g.rx > 0 && g.ry > 0, JSON.stringify(g));
});

const BEND = () => {
  // From (40, 40) south to (40, 60), west to (20, 60), north to the rats (20, 21).
  const pts = [];
  for (let y = 40; y <= 60; y += 0.5) pts.push([0.40, y / 100]);
  for (let x = 40; x >= 20; x -= 0.5) pts.push([x / 100, 0.60]);
  for (let y = 60; y >= 21; y -= 0.5) pts.push([0.20, y / 100]);
  return pts;
};

test('ground walked is kept through a /reload, packed small (the player, 2026-11-21)', () => {
  const vm = session();
  vm.slash('route');
  WALK(vm, BEND());
  const n = vm.num('NS.Route.TrailCount()');
  const vm2 = reloadVM(vm, { before: ZONE }).login().advance(9);
  const g = vm2.json('SpellmindDB.routeGround');
  const chunks = Object.values(g.c || {})[0];
  const list = Array.isArray(chunks) ? chunks : Object.values(chunks);
  assert.equal(list.length, 1, 'one string');
  assert.equal(list[0].length, n * 8, 'eight characters a square');
  assert.equal(vm2.num('NS.Route.TrailCount()'), n);
  vm2.run('STUB.player.x, STUB.player.y = 0.40, 0.40');
  const c = vm2.json('NS.Route.Current()');
  assert.notEqual(vm2.evaluate(`tostring(NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y})))`), 'nil', 'the way along it');
});

test('trails kept before 0.6.5 (points and lines) become ground walked, once (the player, 2026-11-21)', () => {
  const vm = session();
  vm.slash('route');
  // The old shape: an L of points 10 yards apart, joined in turn.
  const w = vm.json('NS.Route.World(1432, 40, 40)');
  vm.run(`(function()
    local X, Y, E = {}, {}, {}
    for k = 0, 30 do X[#X + 1] = ${w.x} + k * 10; Y[#Y + 1] = ${w.y} end
    for k = 1, 30 do X[#X + 1] = ${w.x} + 300; Y[#Y + 1] = ${w.y} + k * 10 end
    for k = 1, #X - 1 do E[#E + 1] = k; E[#E + 1] = k + 1 end
    SpellmindDB.routeTrails = { [${w.c}] = { x = X, y = Y, e = E } }
  end)()`);
  assert.ok(vm.num('NS.Route.TrailCount()') >= 60, 'counted before');
  const way = vm.json(`NS.Route.TrailBetween({ c = ${w.c}, x = ${w.x}, y = ${w.y} }, { c = ${w.c}, x = ${w.x} + 300, y = ${w.y} + 300 })`);
  const pts = Array.isArray(way) ? way : Object.values(way || {});
  assert.ok(pts.length >= 2, 'along the old trail');
  assert.ok(pts.some(p => Math.abs(p.x - (w.x + 300)) < 8 && Math.abs(p.y - w.y) < 8), 'by its corner: ' + JSON.stringify(pts));
  assert.equal(vm.evaluate(`tostring(SpellmindDB.routeTrails[${w.c}])`), 'nil', 'the old shape gone');
  // Kept as ground through a /reload.
  const vm2 = reloadVM(vm, { before: ZONE }).login().advance(9);
  assert.ok(vm2.num('NS.Route.TrailCount()') >= 60);
});

test('ground walked one way is a way back too (the player, 2026-11-21)', () => {
  const vm = session();
  vm.slash('route');
  WALK(vm, BEND());
  // From the rats back to where the walk began: along it, though it was walked the other way.
  const a = vm.json('NS.Route.World(1432, 20, 21)'), b = vm.json('NS.Route.World(1432, 40, 40)');
  const way = vm.json(`NS.Route.TrailBetween({ c = ${a.c}, x = ${a.x}, y = ${a.y} }, { c = ${b.c}, x = ${b.x}, y = ${b.y} })`);
  const pts = Array.isArray(way) ? way : Object.values(way || {});
  assert.ok(pts.length >= 3, 'round the bend: ' + pts.length);
});

test('a field walked over every which way is crossed straight, not along the lines walked (the player, 2026-11-21)', () => {
  const vm = session();
  vm.slash('route');
  // Rows and columns 0.25% apart (7.5 yards across, 5 down) over 40-50% x 40-50%: a field filled in.
  for (let y = 40; y <= 50; y += 0.25) { WALK(vm, [[0.40, y / 100], [0.50, y / 100]].flatMap(([x0, yy], k, arr) => k ? [] : Array.from({ length: 41 }, (_, s) => [(40 + s * 0.25) / 100, yy]))); vm.run('NS.R.routeTrailAt = nil'); }
  for (let x = 40; x <= 50; x += 0.25) { WALK(vm, Array.from({ length: 41 }, (_, s) => [x / 100, (40 + s * 0.25) / 100])); vm.run('NS.R.routeTrailAt = nil'); }
  // Corner to corner: one straight line (its ends), not a staircase.
  const a = vm.json('NS.Route.World(1432, 40.5, 40.5)'), b = vm.json('NS.Route.World(1432, 49.5, 47)');
  const way = vm.json(`NS.Route.TrailBetween({ c = ${a.c}, x = ${a.x}, y = ${a.y} }, { c = ${b.c}, x = ${b.x}, y = ${b.y} })`);
  const pts = Array.isArray(way) ? way : Object.values(way || {});
  assert.ok(pts.length >= 1 && pts.length <= 3, 'straight: ' + JSON.stringify(pts));
});

test('out in the open, a road walked part of the way is followed, then straight on (the player, 2026-11-21: Menethil to a step past the road)', () => {
  const vm = session();
  vm.slash('route');
  vm.run('STUB.player.resting = false');
  // A road from the player (40, 40) east to (70, 40): 900 yards. The target, at (90, 45), is 600 yards past its end.
  const road = []; for (let x = 40; x <= 70; x += 0.5) road.push([x / 100, 0.40]);
  WALK(vm, road);
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const b = vm.json('NS.Route.World(1432, 90, 45)'), end = vm.json('NS.Route.World(1432, 70, 40)');
  const to = `{ c = ${b.c}, x = ${b.x}, y = ${b.y} }`;
  const way = vm.json(`NS.Route.TrailBetween(NS.Route.PlayerWorld(), ${to})`);
  const pts = Array.isArray(way) ? way : Object.values(way || {});
  assert.ok(pts.length >= 2, 'along the road');
  const last = pts[pts.length - 1];
  assert.ok(Math.hypot(last.x - end.x, last.y - end.y) < 60, 'left near its end: ' + JSON.stringify(last) + ' ' + JSON.stringify(end));
  // In a city, a road that doesn't reach the target isn't followed (leaving it early is how lines go through walls).
  vm.run('STUB.player.resting = true; NS.R.routeTrailWay = nil');
  assert.equal(vm.evaluate(`tostring(NS.Route.TrailBetween(NS.Route.PlayerWorld(), ${to}))`), 'nil');
});

test('shared roads (Roads.lua) are a way too, with your own ground; the Route tab says where from and has the share switch (the player, 2026-11-21)', () => {
  const vm = session();
  vm.slash('route');
  // A road from (40, 40) south to (40, 60), west and north to the rats, walked by someone else: packed as Roads.lua is.
  const pts = [];
  for (let y = 40; y <= 60; y += 0.5) pts.push([0.40, y / 100]);
  for (let x = 40; x >= 20; x -= 0.5) pts.push([x / 100, 0.60]);
  for (let y = 60; y >= 21; y -= 0.5) pts.push([0.20, y / 100]);
  WALK(vm, pts);
  vm.run('NS.Ground.Save(); SpellmindRoads = { v = 1, date = "2026-11-21", players = 12, c = SpellmindDB.routeGround.c }; NS.Route.ForgetTrails()');
  assert.ok(vm.num('NS.Route.TrailCount()') <= 1, 'none of my own');
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const c = vm.json('NS.Route.Current()');
  const way = vm.json(`NS.Route.TrailBetween(NS.Route.PlayerWorld(), NS.Route.World(1432, ${c.x}, ${c.y}))`);
  const list = Array.isArray(way) ? way : Object.values(way || {});
  assert.ok(list.length >= 3, 'round the bend, on the shared road: ' + list.length);
  vm.run('NS.Panel.Show("route")');
  const v = vm.json('SpellmindPanel.drawn'); const d = Array.isArray(v) ? v : Object.values(v || {});
  const all = JSON.stringify(d);
  assert.match(all, /Share the ground I walk/);
  assert.match(all, /From 12 players, 2026-11-21/);
  // Turned off: kept for the app to read.
  assert.equal(vm.evaluate('tostring(SpellmindDB.routeShareOff)'), 'nil', 'on unless turned off');
});

test('the minimap\'s line follows the trail once it\'s worked out, as the map\'s does (the player, 2026-11-22: the map followed the road, the minimap went straight)', () => {
  const vm = session();
  vm.run(MAP);
  vm.slash('route');
  vm.run('NS.Route.Draw(); NS.RoutePins.Refresh()');
  const n = () => { const l = vm.json('NS.RoutePins.points.lines and NS.RoutePins.points.lines[1] and NS.RoutePins.points.lines[1].pts'); return (Array.isArray(l) ? l : Object.values(l || {})).length; };
  assert.equal(n(), 1, 'no trail yet: straight to the step');
  // Then the road is walked; the route itself doesn't change.
  WALK(vm, BEND());
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailAt = nil; NS.R.routeTrailWay = nil');
  vm.run('local d = NS.RoutePins.driver; d:GetScript("OnUpdate")(d, 1.1)');
  assert.ok(n() >= 3, 'the minimap\'s line along the trail now: ' + n());
});

test('a stop with one quest\'s items: no names under its line; quests named once each (the player, 2026-11-22: "Uncovering the Past" four times)', () => {
  const vm = session();
  const g = (q, title, sub) => `{ kind = "do", q = ${q}, title = "${title}", sub = ${sub}, buy = "Fragment ${sub}" }`;
  const one = vm.evaluate(`tostring(NS.Route.GroupNames({ kind = "do", goals = { ${g(1, 'Uncovering the Past', 1)}, ${g(1, 'Uncovering the Past', 2)}, ${g(1, 'Uncovering the Past', 3)}, ${g(1, 'Uncovering the Past', 4)} } }))`);
  assert.equal(one, 'nil', 'one quest: its line says it');
  const two = vm.evaluate(`NS.Route.GroupNames({ kind = "do", goals = { ${g(1, 'Uncovering the Past', 1)}, ${g(1, 'Uncovering the Past', 2)}, ${g(2, "Ormer's Revenge", 'nil')} } })`);
  assert.equal(two, "Uncovering the Past, Ormer's Revenge");
});

test('the way along the trail, worked out again in the background a frame\'s share at a time, not in one frame every 5 seconds; not at all standing still (issue #2: the game stuttered every 5 seconds with the route on)', () => {
  const vm = session();
  vm.slash('route');
  const pts = [];
  for (let y = 40; y <= 60; y += 0.5) pts.push([0.40, y / 100]);
  for (let x = 40; x >= 20; x -= 0.5) pts.push([x / 100, 0.60]);
  for (let y = 60; y >= 21; y -= 0.5) pts.push([0.20, y / 100]);
  WALK(vm, pts);
  vm.run('STUB.player.resting = true; STUB.player.x, STUB.player.y = 0.40, 0.40; NS.R.routeTrailWay = nil; NS.R.routeTrailAt = nil');
  const c = vm.json('NS.Route.Current()');
  vm.run(`TARGET = NS.Route.World(1432, ${c.x}, ${c.y}); P1 = NS.Route.TrailTo("t", TARGET)`);
  assert.equal(vm.evaluate('type(P1)'), 'table', 'a new target: worked out at once');
  assert.equal(vm.num('NS.Route.Jobs()'), 0);
  // 6 seconds on, standing where it was worked out: kept, nothing searched.
  vm.run('STUB.now = STUB.now + 6');
  assert.equal(vm.evaluate('NS.Route.TrailTo("t", TARGET) == P1'), 'true');
  assert.equal(vm.num('NS.Route.Jobs()'), 0, 'standing still: no search');
  assert.ok(vm.num('GetTime() - NS.R.routeTrailWay.at') < 1, 'kept as fresh');
  // Walked down the trail, 6 seconds on: the old way still shown, the new one searched in the background.
  vm.run('STUB.player.x, STUB.player.y = 0.40, 0.55; STUB.now = STUB.now + 6');
  assert.equal(vm.evaluate('NS.Route.TrailTo("t", TARGET) == P1'), 'true', 'the old way meanwhile');
  assert.equal(vm.evaluate('NS.Route.TrailTo("t", TARGET) == P1'), 'true');
  assert.equal(vm.num('NS.Route.Jobs()'), 1, 'one search, however often asked');
  // A few squares a frame: it takes several frames, and finds what one search at once finds.
  vm.run('NS.Route.JOB_STEPS, NS.Route.PAUSE_EVERY = 5, 1; FRAMES = 0; while NS.Route.Jobs() > 0 and FRAMES < 5000 do NS.Route.RunJobs(); FRAMES = FRAMES + 1 end');
  assert.ok(vm.num('FRAMES') > 1, 'spread over frames');
  assert.equal(vm.num('NS.Route.Jobs()'), 0);
  const fresh = vm.json('NS.R.routeTrailWay.path');
  assert.ok(fresh && vm.evaluate('NS.R.routeTrailWay.path ~= P1') === 'true', 'the new way in place');
  assert.deepEqual(fresh, vm.json('NS.Route.TrailBetween(NS.Route.PlayerWorld(), TARGET)'), 'the same way as a search at once');
  assert.ok(vm.num('GetTime() - NS.R.routeTrailWay.at') < 1);
  // The game's clock (debugprofilestop): a frame's few milliseconds, then the next frame.
  vm.run('debugprofilestop = function() return os.clock() * 1000 end; NS.Route.JOB_MS = 0; STUB.player.y = 0.58; STUB.now = STUB.now + 6; NS.Route.TrailTo("t", TARGET)');
  vm.run('FRAMES = 0; while NS.Route.Jobs() > 0 and FRAMES < 5000 do NS.Route.RunJobs(); FRAMES = FRAMES + 1 end');
  assert.ok(vm.num('FRAMES') > 1, 'stopped when the frame\'s time was up');
  // The route's next step (another target): at once again.
  vm.run('P2 = NS.Route.TrailTo("u", TARGET)');
  assert.equal(vm.evaluate('type(P2)'), 'table');
  assert.equal(vm.num('NS.Route.Jobs()'), 0);
});

// A timed quest (the player, 2026-12-27): Helping Hands (705), an escort with no objectives Questie knows
// and no marker from the game, taken back to Kadrell, on a ten-minute clock.
const TIMED = ZONE + `
  table.insert(STUB.quests, { title = "Helping Hands", questID = 705, level = 15 })
  STUB.qdb.quests[705] = { name = "Helping Hands", zone = 38, level = 15, ender = 801 }
  LibQuestieDB.Quest.objectivesText = function(id) if id == 705 then return { "Go with Hurley to save Curly." } end end
  STUB.timers = { { questID = 705, questTimer = 600 } }
  C_QuestLog.GetQuestTimers = function() return STUB.timers end
`;
const plain = s => s.replace(/\|c[0-9a-f]{8}|\|r/g, '');
const shownKeys = vm => vm.json('(function() local t = {} for _, s in ipairs(NS.R.route.stops) do if not NS.Route.StopDone(s) then t[#t + 1] = s.key end end return t end)()');

test('a timed quest with no spot known: done here and now, step 1, its turn-in next, not held back by another quest\'s (the player, 2026-12-27: Helping Hands)', () => {
  const vm = newVM({ before: TIMED }).login().advance(9);
  const ks = keys(vm);
  assert.equal(ks[0], 'do:705', ks.join(' '));
  assert.ok(ks[1].includes('turnin:705') && !ks[1].includes('turnin:700'), `its turn-in next, apart from Kobold Candles' (rats still to kill): ${ks.join(' ')}`);
  assert.ok(ks.indexOf('do:700') < ks.findIndex(k => k.includes('turnin:700')), ks.join(' '));
  assert.equal(plain(vm.evaluate('NS.Route.GoalText(NS.R.route.stops[1].goals[1])')), 'Helping Hands: Go with Hurley to save Curly (timed)');
  assert.equal(vm.evaluate('tostring(NS.Route.InArea(NS.R.route.stops[1]))'), 'true', 'no line to follow: where you are');
  const away = vm.evaluate('NS.State.JSON.encode(NS.R.route.elsewhere)');
  assert.ok(!away.includes('705'), `not under "no known spot": ${away}`);
  // Walked off with the escort: the step goes with the player.
  vm.run('STUB.player.x, STUB.player.y = 0.47, 0.70');
  assert.deepEqual(vm.json('{ NS.Route.StopPoint(NS.R.route.stops[1]) }'), [47, 70]);
});

test('a timed quest with objectives across the zone comes before nearer steps (the player, 2026-12-27)', () => {
  const vm = newVM({ before: ZONE + `
    table.insert(STUB.quests, { title = "Ironband's Excavation", questID = 702, level = 15 })
    STUB.objectives[702] = { { text = "Stonesplinter Trogg: 0/6", numFulfilled = 0, numRequired = 6 } }
    C_QuestLog.GetQuestTimers = function() return { { questID = 702, questTimer = 900 } } end` }).login().advance(9);
  const ks = keys(vm);
  assert.equal(ks[0], 'do:702', ks.join(' '));
  assert.ok(ks[1].startsWith('turnin:702'), ks.join(' '));
  assert.match(plain(vm.evaluate('NS.Route.GoalText(NS.R.route.stops[1].goals[1])')), /\(timed\)$/);
  // The older timer API (a client without C_QuestLog.GetQuestTimers): the same.
  vm.run(`C_QuestLog.GetQuestTimers = nil
    GetQuestTimers = function() return 900 end
    GetQuestIndexForTimer = function(i) if i == 1 then return C_QuestLog.GetLogIndexForQuestID(702) end end`);
  assert.equal(keys(vm)[0], 'do:702');
});

test('a quest just complete builds the route again: its turn-in, unknown till then, is a step (the player, 2026-12-27: Helping Hands done, the turn-in beside them wasn\'t one)', () => {
  // No clock: the quest's objectives unknown, so no turn-in on the route while it's under way.
  const vm = newVM({ before: TIMED + 'STUB.timers = {}' }).login().advance(9);
  vm.slash('route');
  assert.ok(!shownKeys(vm).join(' ').includes(':705'), shownKeys(vm).join(' '));
  vm.run('STUB.quests[#STUB.quests].complete = true; STUB.FireEvent("QUEST_LOG_UPDATE")');
  vm.advance(3);
  assert.ok(shownKeys(vm).join(' ').includes('turnin:705'), shownKeys(vm).join(' '));
  // Nothing new: no rebuild on the next update.
  vm.run('NS.R.route.mark = true; STUB.FireEvent("QUEST_LOG_UPDATE")');
  vm.advance(3);
  assert.equal(vm.evaluate('tostring(NS.R.route.mark)'), 'true');
});

test('the timed escort done: its turn-in comes first while the clock runs (the player, 2026-12-27)', () => {
  const vm = newVM({ before: TIMED }).login().advance(9);
  vm.slash('route');
  assert.equal(shownKeys(vm)[0], 'do:705');
  vm.run('STUB.quests[#STUB.quests].complete = true; STUB.FireEvent("QUEST_LOG_UPDATE")');
  vm.advance(3);
  assert.ok(shownKeys(vm)[0].includes('turnin:705'), shownKeys(vm).join(' '));
});

test('dead: the arrow says to release, then leads a ghost back to the body, then the route again (the player, 2026-12-27: "ignores the fact that your dead")', () => {
  const vm = newVM({ before: ZONE + `
    STUB.dead, STUB.ghost, STUB.corpse = false, false, nil
    UnitIsDeadOrGhost = function(u) return STUB.dead or STUB.ghost end
    UnitIsGhost = function(u) return STUB.ghost end
    C_DeathInfo = { GetCorpseMapPosition = function(map) if STUB.corpse and map == 1432 then return { x = STUB.corpse[1], y = STUB.corpse[2] } end end }` }).login().advance(9);
  vm.slash('route');
  vm.run('NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /Kobold Candles/);
  // Died: release first.
  vm.run('STUB.dead = true; STUB.FireEvent("PLAYER_DEAD"); NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), "You're dead");
  assert.match(vm.evaluate('SpellmindArrow.sub:GetText()'), /Release your spirit/);
  // Released at the graveyard (60, 70), the body at (45, 45): the arrow there, with the yards.
  vm.run('STUB.dead, STUB.ghost, STUB.corpse = false, true, { 0.45, 0.45 }; STUB.player.x, STUB.player.y = 0.60, 0.70; STUB.FireEvent("PLAYER_ALIVE"); NS.Route.ArrowUpdate()');
  assert.equal(vm.evaluate('SpellmindArrow.text:GetText()'), 'Your body');
  const yd = Math.round(Math.hypot((60 - 45) * 30, (70 - 45) * 20));
  assert.ok(Math.abs(vm.num('SpellmindArrow.yards') - yd) < 2, `${vm.num('SpellmindArrow.yards')} vs ${yd}`);
  const t = vm.json('(function() local t = NS.Route.ArrowTarget(); return { away = t.away, legs = #t.legs, corpse = t.corpse } end)()');
  assert.deepEqual(t, { away: true, legs: 1, corpse: true }, 'drawn as a way, green, not as the next step');
  vm.run('NS.RoutePins.Refresh()');
  assert.equal(vm.evaluate('tostring(NS.RoutePins.points.next)'), 'nil', 'no next step pin on the way back');
  vm.run(MAP); vm.run('NS.Route.DrawMap()');
  assert.equal(vm.num('NS.Route.marks.legsShown'), 1, 'on the world map: a green mark at the body');
  assert.equal(vm.evaluate('NS.Route.marks.legs[1].tip[1]'), 'Your body');
  // The body somewhere the game gives no spot for (a dungeon): said in words.
  vm.run('STUB.corpse = nil; NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.sub:GetText()'), /entrance/);
  // Alive: the route again.
  vm.run('STUB.ghost = false; STUB.FireEvent("PLAYER_UNGHOST"); NS.Route.ArrowUpdate()');
  assert.match(vm.evaluate('SpellmindArrow.text:GetText()'), /Kobold Candles/);
});
