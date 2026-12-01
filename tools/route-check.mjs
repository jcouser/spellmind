// The route's efficiency, from the game's own saved route (dev only, nothing here ships): the player,
// 2026-12-01, "numerous quests in the same area without back and forth running". Reads the snapshot
// /sm route why keeps (SpellmindDB.routeDebug, written to disk at /reload) and says:
//   - the walk, stop to stop, in yards (straight lines: the route's own measure, roads aside);
//   - returns: a spot the route leaves and comes back to later, with the steps between that go away;
//   - while you're there: quests left off the route (for later, a few levels up) whose mobs are where
//     the route goes anyway, or whose giver is on it.
//
//   node tools/route-check.mjs [--file <SavedVariables/Spellmind.lua>] [--json]
//
// The file defaults to the usual WoW Forever install's (the first account folder with one).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const SAME_YARDS = 150; // two stops this close are the same place
const AWAY_YARDS = 300; // a step between them this far from both went away
const NEAR_YARDS = 250; // a left-off quest's objectives or giver this near a stop: on the way

function defaultFile() {
  const root = 'C:/Program Files (x86)/World of Warcraft/_forever_/WTF/Account';
  try {
    for (const a of fs.readdirSync(root)) {
      const f = path.join(root, a, 'SavedVariables', 'Spellmind.lua');
      if (fs.existsSync(f)) return f;
    }
  } catch { /* no install here */ }
  return null;
}

// The SavedVariables file run in Lua, its routeDebug back as JSON.
export function readSnapshot(text) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const enc = `
    local function enc(v)
      local t = type(v)
      if t == "table" then
        local n = #v
        local isArr = n > 0
        if isArr then for k in pairs(v) do if type(k) ~= "number" or k < 1 or k > n or k % 1 ~= 0 then isArr = false break end end end
        local out = {}
        if isArr then
          for i = 1, n do out[i] = enc(v[i]) end
          return "[" .. table.concat(out, ",") .. "]"
        end
        for k, x in pairs(v) do out[#out + 1] = string.format("%q", tostring(k)) .. ":" .. enc(x) end
        return "{" .. table.concat(out, ",") .. "}"
      elseif t == "string" then return (string.format("%q", v):gsub("\\\\\\n", "\\\\n"))
      elseif t == "number" then return (v ~= v or v == math.huge or v == -math.huge) and "null" or string.format("%.14g", v)
      elseif t == "boolean" then return tostring(v)
      end
      return "null"
    end
    return enc(SpellmindDB and SpellmindDB.routeDebug)`;
  if (lauxlib.luaL_dostring(L, to_luastring(text)) !== 0) throw new Error(`the file didn't load: ${to_jsstring(lua.lua_tostring(L, -1))}`);
  if (lauxlib.luaL_dostring(L, to_luastring(enc)) !== 0) throw new Error(`couldn't read routeDebug: ${to_jsstring(lua.lua_tostring(L, -1))}`);
  return JSON.parse(to_jsstring(lua.lua_tostring(L, -1)));
}

// Map percent to yards with the map's size (snap.size = [w, h]).
const yards = (size) => (a, b) => Math.hypot((a[0] - b[0]) / 100 * size[0], (a[1] - b[1]) / 100 * size[1]);

const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : null);

export function check(snap) {
  if (!snap || !list(snap.stops)) return { error: 'no route saved: run /sm route why in game, then /reload' };
  const size = Array.isArray(snap.size) ? snap.size : [1000, 1000];
  const d = yards(size);
  const stops = list(snap.stops).filter(s => !s.done && !s.skipped && !s.map && typeof s.x === 'number').map(s => ({ n: s.n, at: [s.x, s.y], goals: s.goals || [] }));
  const label = (s) => `${s.n}. ${[...new Set(s.goals.map(g => `${g.kind} ${g.title}`))].slice(0, 2).join('; ')}`;
  let walk = 0, prev = Array.isArray(snap.start) ? snap.start : null;
  for (const s of stops) { if (prev) walk += d(prev, s.at); prev = s.at; }
  // Returns: i and j the same place, j later, a step between away from both.
  const returns = [];
  for (let i = 0; i < stops.length; i++) {
    for (let j = i + 2; j < stops.length; j++) {
      if (d(stops[i].at, stops[j].at) > SAME_YARDS) continue;
      const away = stops.slice(i + 1, j).filter(m => d(m.at, stops[i].at) > AWAY_YARDS && d(m.at, stops[j].at) > AWAY_YARDS);
      // Needed when what's handed in or picked up there waited on what was done in between (a quest's
      // rules); otherwise worth a look.
      const doneBetween = new Set(stops.slice(i + 1, j).flatMap(m => m.goals.filter(g => g.kind === 'do' || g.kind === 'turnin').map(g => g.title)));
      const needed = stops[j].goals.some(g => (g.kind === 'turnin' || g.kind === 'pickup') && doneBetween.has(g.title));
      if (away.length) returns.push({ first: label(stops[i]), again: label(stops[j]), between: away.map(label), yards: Math.round(2 * Math.max(...away.map(m => d(m.at, stops[i].at)))), needed });
    }
  }
  // While you're there: a quest left off whose objectives, or giver, are by a stop.
  const near = [];
  for (const e of list(snap.notHere) || []) {
    if (!/^for later|^level \d+: more than/.test(e.why || '')) continue;
    const byObj = e.at && stops.find(s => s.goals.some(g => g.kind === 'do') && d(e.at, s.at) <= NEAR_YARDS);
    const byGiver = e.giver && stops.find(s => d(e.giver, s.at) <= NEAR_YARDS);
    if (byObj || byGiver) near.push({ quest: `${e.title} [${e.level}]`, why: e.why, objectivesBy: byObj ? label(byObj) : null, giverBy: byGiver ? label(byGiver) : null });
  }
  return { zone: snap.zone, level: snap.level, at: snap.at, stops: stops.length, walkYards: Math.round(walk), returns, whileThere: near };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const file = opt('--file') || defaultFile();
  if (!file) { console.error('No SavedVariables/Spellmind.lua found: pass --file'); process.exit(2); }
  const r = check(readSnapshot(fs.readFileSync(file, 'utf8')));
  if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  if (r.error) { console.log(r.error); process.exit(1); }
  console.log(`${r.zone}, level ${r.level}, saved ${r.at}: ${r.stops} stops, about ${r.walkYards.toLocaleString('en-US')} yards stop to stop.`);
  console.log(`\nReturns (a place left and come back to, steps between that go away): ${r.returns.length}`);
  for (const x of r.returns) console.log(`  ${x.needed ? '(needed) ' : '(worth a look) '}${x.first}\n    again at ${x.again}, after ${x.between.join(' | ')} (about ${x.yards} yd out and back)`);
  console.log(`\nWhile you're there (left off, but its mobs or giver are on the route): ${r.whileThere.length}`);
  for (const x of r.whileThere) console.log(`  ${x.quest}: ${x.why}${x.objectivesBy ? `\n    its mobs by ${x.objectivesBy}` : ''}${x.giverBy ? `\n    its giver by ${x.giverBy}` : ''}`);
}
