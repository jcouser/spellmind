// tools/route-check.mjs: the route's efficiency from the game's saved snapshot (the player, 2026-12-01:
// "numerous quests in the same area without back and forth running").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot, check } from '../../tools/route-check.mjs';

const SAVED = `
SpellmindDB = {
  ["routeDebug"] = {
    ["zone"] = "Arathi Highlands", ["level"] = 32, ["at"] = "2026-12-01 18:00", ["size"] = { 3600, 2400 }, ["start"] = { 46, 46 },
    ["stops"] = {
      { ["n"] = 1, ["x"] = 46, ["y"] = 47, ["goals"] = { { ["kind"] = "pickup", ["title"] = "Hints of a New Plague?" } } },
      { ["n"] = 2, ["x"] = 70, ["y"] = 70, ["goals"] = { { ["kind"] = "do", ["title"] = "Raptor Mastery" } } },
      { ["n"] = 3, ["x"] = 46, ["y"] = 47.5, ["goals"] = { { ["kind"] = "turnin", ["title"] = "Raptor Mastery" } } },
      { ["n"] = 4, ["x"] = 20, ["y"] = 30, ["goals"] = { { ["kind"] = "do", ["title"] = "Northfold Manor" } } },
    },
    ["notHere"] = {
      { ["id"] = 1, ["title"] = "Crystal Hunt", ["level"] = 35, ["why"] = "for later (level 35, over 2 above you): picked up only when the route passes its giver", ["at"] = { 71, 69 } },
      { ["id"] = 2, ["title"] = "Far Off", ["level"] = 35, ["why"] = "for later (level 35, over 2 above you)", ["at"] = { 5, 95 } },
      { ["id"] = 3, ["title"] = "Grey One", ["level"] = 20, ["why"] = "grey: level 20, too low for XP", ["at"] = { 70, 70 } },
    },
  },
}`;

test('route-check: the walk, a place left and come back to, and a quest left off whose mobs are on the route', () => {
  const r = check(readSnapshot(SAVED));
  assert.equal(r.zone, 'Arathi Highlands');
  assert.equal(r.stops, 4);
  assert.ok(r.walkYards > 2000, String(r.walkYards));
  assert.equal(r.returns.length, 1);
  assert.match(r.returns[0].first, /^1\. pickup Hints/);
  assert.match(r.returns[0].again, /^3\. turnin Raptor Mastery/);
  assert.match(r.returns[0].between[0], /^2\. do Raptor Mastery/);
  assert.equal(r.returns[0].needed, true, 'its objectives are in between: the quest\'s own rules');
  assert.deepEqual(r.whileThere.map(x => x.quest), ['Crystal Hunt [35]'], 'not one far off, nor a grey one');
  assert.match(r.whileThere[0].objectivesBy, /^2\. do Raptor Mastery/);
});

test('route-check: nothing saved, or no stops (an empty Lua table), said plainly', () => {
  assert.match(check(null).error, /run \/sm route why/);
  assert.equal(check(readSnapshot('SpellmindDB = { routeDebug = { zone = "X", stops = {} } }')).stops, 0);
});
