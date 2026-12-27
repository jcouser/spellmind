-- Route.lua: the route (docs/milestone-23-route.md, phase 1): this character's next steps where it
-- stands, in an efficient order, ticked off by what happens in the game, in a small tracker window.
--
--   steps     pick up, do (a quest's objectives), turn in; grouped when they're close together
--   order     pick up before doing before turning in, a chain's earlier quest before its next;
--             nearest next from where the player stands, then improved by swaps (2-opt) while the
--             order holds
--   done      by state, never by step number: in the log, objectives full, the game counts the quest
--             completed; a step done out of order is skipped past, and one done already never shows
--   data      the quest log, and the game's quest map markers; with QuestieDB (its public API, at
--             runtime only), where givers, turn-ins, mobs and objects are, and the zone's quests to
--             pick up. Without it, the route has the log's quests the game can place on this map.
--
-- Advice only: Go sets the game's map pin on the player's click; nothing is accepted, turned in or
-- clicked for them. Written for Spellmind; nothing taken from other guide addons.

local _, ns = ...
local RT = {}
ns.Route = RT
local R = ns.R

RT.GROUP_YARDS = 90 -- stops this close are one stop
RT.SPOTS_MAX = 80 -- an objective's spawn points read, at most
RT.CLUSTER = 7 -- map percent: the radius of an objective's densest spot
RT.BELOW, RT.ABOVE = 5, 2 -- quests this far below (grey) or above (past yellow) the character's level aren't done on the route
-- A quest is done on the route up to +2, yellow, taken or not (the player, 2026-11-19: +4 is a lot solo;
-- the AI's review: a +3 quest at the top of the route is better left until closer to its level); in a
-- group, two levels more. Orange ones (+3, +4) are still a pick up "for later" when its giver is by
-- another stop (the player: "I should have at least picked up the quest"): taken, they wait in the log
-- until the level (or a group) comes.
RT.LOG_ABOVE, RT.GROUP_ABOVE = 2, 2
RT.LATER_ABOVE = 2 -- this many levels past the cap (orange), a pick up is still a step "for later"
RT.STOPS_MAX = 40
RT.CHAIN_PASSES = 3 -- follow-ups planned this many steps down a chain
RT.DETOUR_MIN_RATE = 0.05 -- a detour's value a minute, at least, when no other zone is counted

RT.PASSES = 8 -- improvement passes over the order
RT.REBUILD_DELAY = 1.5 -- seconds: game events coalesce into one rebuild
RT.NEXT_SHOWN = 3

local function Try(fn, ...) return ns.Try(fn, ...) end
local function DG() return ns.Dungeons end
local function L() return ns.Dungeons and ns.Dungeons.DB and ns.Dungeons.DB() end
local function Level() return tonumber((Try(UnitLevel, "player"))) or 1 end
local function InCombat() return type(InCombatLockdown) == "function" and InCombatLockdown() and true or false end
local function InGroup()
	local f = rawget(_G, "IsInGroup")
	if type(f) == "function" then return Try(f) and true or false end
	return (tonumber((Try(rawget(_G, "GetNumPartyMembers")))) or 0) > 0
end
-- The most levels above the character a quest may be: one in the log (inLog) or one to pick up.
function RT.Above(inLog) return (inLog and RT.LOG_ABOVE or RT.ABOVE) + (InGroup() and RT.GROUP_ABOVE or 0) end

-- The quests each quest opens (its follow-ups): QuestieDB's prerequisites turned around, once a
-- session (one pass over the quests the index has).
function RT.FollowUps(id)
	if not R.routeFollow then
		local Q = L()
		local index = Q and DG().Index()
		if not index then return {} end
		local rev = {}
		local function Add(p, q) if type(p) == "number" then rev[p] = rev[p] or {}; table.insert(rev[p], q) end end
		for _, ids in pairs(index) do
			for _, q in ipairs(ids) do
				local single, group = Try(Q.Quest.preQuestSingle, q), Try(Q.Quest.preQuestGroup, q)
				for _, p in ipairs(type(single) == "table" and single or {}) do Add(p, q) end
				for _, p in ipairs(type(group) == "table" and group or {}) do Add(p, q) end
				-- No prerequisite listed: the quest whose next in chain it is.
				if (type(single) ~= "table" or #single == 0) and (type(group) ~= "table" or #group == 0) and DG().prevOf and DG().prevOf[q] then Add(DG().prevOf[q], q) end
			end
		end
		R.routeFollow = rev
	end
	return R.routeFollow[id] or {}
end

-- The rate a detour has to reach: the best other zone's (Where next), else RT.DETOUR_MIN_RATE.
function RT.DetourBar()
	local best = RT.DETOUR_MIN_RATE
	for _, z in ipairs(RT.Zones and RT.Zones() or {}) do
		if not z.here and z.rate and z.rate > best then best = z.rate end
	end
	return best
end

---------------------------------------------------------------------------
-- Where the player is
---------------------------------------------------------------------------

-- { map, zone, area, x, y (0-100), w, h (yards) }, or nil (no position: an instance, a loading screen).
function RT.Here()
	local M = rawget(_G, "C_Map")
	if type(M) ~= "table" then return nil end
	local map = Try(M.GetBestMapForUnit, "player")
	if type(map) ~= "number" then return nil end
	-- A town or a building's own map: its zone's, so the route is the zone's.
	local info = Try(M.GetMapInfo, map)
	local depth = 0
	while type(info) == "table" and tonumber(info.mapType) and info.mapType > 3 and info.parentMapID and depth < 4 do
		map, info, depth = info.parentMapID, Try(M.GetMapInfo, info.parentMapID), depth + 1
	end
	local pos = Try(M.GetPlayerMapPosition, map, "player")
	local x, y
	if type(pos) == "table" then
		if type(pos.GetXY) == "function" then x, y = pos:GetXY() else x, y = pos.x, pos.y end
	end
	if type(x) ~= "number" or type(y) ~= "number" then return nil end
	local w, h = Try(M.GetMapWorldSize, map)
	local zone = type(info) == "table" and info.name or nil
	return { map = map, zone = zone, area = zone and DG() and DG().AreaOf(zone) or nil, x = x * 100, y = y * 100,
		w = (type(w) == "number" and w > 0) and w or 1000, h = (type(h) == "number" and h > 0) and h or 1000 }
end

-- A map's size in yards: width (east-west), height (north-south), or nil.
function RT.MapYards(map)
	local M = rawget(_G, "C_Map")
	if type(M) ~= "table" then return nil end
	local w, h = Try(M.GetMapWorldSize, map)
	if type(w) == "number" and w > 0 and type(h) == "number" and h > 0 then return w, h end
	return nil
end

-- Where a stop points now (the player, 2026-11-20: Alchemical Hazards' pick up, joined to The Third
-- Fleet's stop nearby, was marked at the Third Fleet's spot): the spot of the goal to do first there,
-- else the stop's.
function RT.StopPoint(st)
	local gr = st and RT.Groups(st)[1]
	local g = gr and gr.goals[1]
	if g and type(g.buys) == "table" and #g.buys > 1 then
		for _, b in ipairs(g.buys) do
			if not b.none and not RT.ItemHad(g.q, b.item) and DG().MapForArea(b.zone) == RT.StopMap(st) then return b.x, b.y end
		end
	end
	-- Done where the player is: there, wherever that is now.
	if g and g.here then
		local h = RT.Here()
		if h and h.map == RT.StopMap(st) then return h.x, h.y end
	end
	if g and g.sx and g.sy then return g.sx, g.sy end
	return st and st.x, st and st.y
end

-- Inside a step's objective area (the player, 2026-11-20: standing among the murlocs, the line to the
-- area's middle said nothing): the shaded ellipse of one of its objectives not done, on the map the
-- player is on.
function RT.InArea(st, here)
	if type(here) ~= "table" then here = RT.Here() end
	if not st or not here or RT.StopMap(st) ~= here.map then return false end
	-- A pick up or turn-in still to do there is at someone, not anywhere in the area: the line stays on
	-- (the player, 2026-12-01: inside Tiger Mastery's circle, the line to Nesingwary's camp for Welcome
	-- to the Jungle went).
	for _, g in ipairs(st.goals or {}) do
		if (g.kind == "pickup" or g.kind == "turnin") and not RT.GoalDone(g) and not RT.GoalOff(g) then return false end
	end
	for _, g in ipairs(st.goals or {}) do
		if g.kind == "do" and g.here and not RT.GoalDone(g) and not RT.GoalOff(g) then return true end
		if g.kind == "do" and g.ax and g.rx and g.ry and g.rx > 0 and g.ry > 0 and not RT.GoalDone(g) and not RT.GoalOff(g) then
			local dx, dy = (here.x - g.ax) / g.rx, (here.y - g.ay) / g.ry
			if dx * dx + dy * dy <= 1 then return true end
		end
	end
	return false
end

-- Yards between two points (x, y 0-100 on their map). On the same map, by the map's size; a point on
-- another map (a route across zones: map = its uiMapID; none is the player's) by the world's yards,
-- and another continent is as good as out of reach.
RT.FAR = 1e6
local function PointWorld(p, map)
	if p.w == nil then p.w = (RT.World and RT.World(map, p.x, p.y)) or false end
	return p.w or nil
end
function RT.Yards(a, b, here)
	local am, bm = a.map or (here and here.map), b.map or (here and here.map)
	if am and bm and (am ~= bm or (here and here.map and am ~= here.map)) then
		local wa, wb = PointWorld(a, am), PointWorld(b, bm)
		if not wa or not wb or wa.c ~= wb.c then return RT.FAR end
		return math.sqrt((wa.x - wb.x) ^ 2 + (wa.y - wb.y) ^ 2)
	end
	local dx, dy = (a.x - b.x) * here.w / 100, (a.y - b.y) * here.h / 100
	return math.sqrt(dx * dx + dy * dy)
end
-- A stop's map: its own, or the route's (the zone the route is built in).
function RT.StopMap(s) return s and (s.map or (R.route and R.route.map)) or nil end
-- "In Ironforge: " for a stop in another zone than the route's.
function RT.StopZone(s)
	if s and s.map and R.route and s.map ~= R.route.map then return "|cffffd100In " .. ns.Escape(s.zoneName or "another zone") .. ":|r " end
	return ""
end

---------------------------------------------------------------------------
-- Where things are (QuestieDB)
---------------------------------------------------------------------------

local function AddSpawns(points, list, area)
	local t = type(list) == "table" and list[area]
	if type(t) ~= "table" then return end
	for _, c in ipairs(t) do
		local x, y = type(c) == "table" and tonumber(c[1]), type(c) == "table" and tonumber(c[2])
		if x and y and x >= 0 and y >= 0 and #points < RT.SPOTS_MAX then points[#points + 1] = { x, y } end
	end
end

-- Every spot a quest's objectives can be done in this area: its mobs, objects, the mobs and objects
-- that drop its items, its kill-credit mobs, its "go there" spot.
local function SpawnTables(Q, id)
	local out = {}
	local o = Try(Q.Quest.objectives, id)
	local N, O, I = Q.Npc, Q.Object, Q.Item
	-- An objective is a tuple { id, text, count }; anything else is skipped, never indexed.
	local function Ids(list)
		local ids = {}
		for _, c in ipairs(type(list) == "table" and list or {}) do
			if type(c) == "table" and tonumber(c[1]) then ids[#ids + 1] = c[1] end
		end
		return ids
	end
	local function Add(t) if type(t) == "table" then out[#out + 1] = t end end
	if type(o) == "table" then
		for _, npc in ipairs(Ids(o[1])) do if N then Add(Try(N.spawns, npc)) end end
		for _, obj in ipairs(Ids(o[2])) do if O then Add(Try(O.spawns, obj)) end end
		for _, item in ipairs(Ids(o[3])) do
			if I then
				for _, npc in ipairs(type(I.npcDrops) == "function" and Try(I.npcDrops, item) or {}) do if N then Add(Try(N.spawns, npc)) end end
				for _, obj in ipairs(type(I.objectDrops) == "function" and Try(I.objectDrops, item) or {}) do if O then Add(Try(O.spawns, obj)) end end
			end
		end
		for _, c in ipairs(type(o[5]) == "table" and o[5] or {}) do
			for _, npc in ipairs(type(c) == "table" and type(c[1]) == "table" and c[1] or {}) do if N then Add(Try(N.spawns, npc)) end end
		end
	end
	local trig = type(Q.Quest.triggerEnd) == "function" and Try(Q.Quest.triggerEnd, id) or nil
	if type(trig) == "table" then Add(trig[2]) end
	return out
end
function RT.ObjectiveSpots(Q, id, area)
	local pts = {}
	for _, t in ipairs(SpawnTables(Q, id)) do AddSpawns(pts, t, area) end
	return pts
end
-- The zone where most of a quest's objectives are (the player, 2026-11-20: class quests have a
-- category, "Rogue", where a zone would be, and Klaven's Tower's objective had no step at all), or nil.
function RT.ObjectiveZone(Q, id)
	local n = {}
	for _, t in ipairs(SpawnTables(Q, id)) do
		for z, list in pairs(t) do
			z = tonumber(z)
			if z and z > 0 and type(list) == "table" then n[z] = (n[z] or 0) + #list end
		end
	end
	local best, most
	for z, c in pairs(n) do if not most or c > most or (c == most and z < best) then best, most = z, c end end
	return best
end

-- Whether QuestieDB lists any objective for a quest (mobs, objects, items, kill credit, a spot to reach).
function RT.HasObjectives(Q, id)
	local o = Try(Q.Quest.objectives, id)
	if type(o) == "table" then
		for _, k in ipairs({ 1, 2, 3, 5 }) do if type(o[k]) == "table" and #o[k] > 0 then return true end end
	end
	local trig = type(Q.Quest.triggerEnd) == "function" and Try(Q.Quest.triggerEnd, id) or nil
	return type(trig) == "table"
end

RT.NO_STOCK_HOURS = 3
-- Was this vendor seen without this item lately? SpellmindDB.routeNoStock = { ["npc:item"] = time() }.
function RT.NoStock(npc, item)
	local t = ns.db and ns.db.routeNoStock
	local at = t and t[npc .. ":" .. item]
	if not at then return false end
	if time() - at > RT.NO_STOCK_HOURS * 3600 then t[npc .. ":" .. item] = nil; return false end
	return true
end

-- An item objective nothing here drops (the player, 2026-11-19: a Bronze Tube, bought or crafted):
-- who sells it, { item, name, spot } in this area, else { item, name, zone } or { item } (no vendor known).
function RT.Vendor(Q, id, area)
	local o = Try(Q.Quest.objectives, id)
	local I, N = Q.Item, Q.Npc
	if type(o) ~= "table" or type(o[3]) ~= "table" or not I or not N then return nil end
	local away, empty
	for _, c in ipairs(o[3]) do
		local itemID = type(c) == "table" and tonumber(c[1]) or nil
		local item = itemID and Try(I.name, itemID) or nil
		for _, npc in ipairs(itemID and type(I.vendors) == "function" and Try(I.vendors, itemID) or {}) do
			local name = Try(N.name, npc)
			-- Seen this session without it (limited stock sells out: the player, 2026-11-19).
			if RT.NoStock(npc, itemID) then
				empty = empty or name
			else
				local sp = Try(N.spawns, npc)
				local at = type(sp) == "table" and type(sp[area]) == "table" and sp[area][1]
				if at and tonumber(at[1]) and tonumber(at[2]) then
					return { item = item, itemID = itemID, npc = npc, name = name, spot = { x = at[1], y = at[2] } }
				end
				away = away or { item = item, itemID = itemID, npc = npc, name = name, zone = Try(N.zoneID, npc) }
			end
		end
		if not away and type(item) == "string" then away = { item = item, itemID = itemID, empty = empty } end
	end
	return away
end

-- A seller for each of a quest's goods (the player, 2026-11-20: The Touch of Zanzil's wildflowers and
-- bronze tube are sold in two shops; one seller was named for both): in the zones given, in order,
-- else the nearest friendly one from a world spot. { { item, name, zone, x, y } }.
function RT.ItemSellers(Q, id, from, zones)
	local out = {}
	local o = Try(Q.Quest.objectives, id)
	local I, N = Q.Item, Q.Npc
	if type(o) ~= "table" or type(o[3]) ~= "table" or not I or not N or type(I.vendors) ~= "function" then return out end
	local faction = Try(UnitFactionGroup, "player")
	local mine = faction == "Alliance" and "A" or (faction == "Horde" and "H") or nil
	for _, c in ipairs(o[3]) do
		local itemID = type(c) == "table" and tonumber(c[1]) or nil
		local item = itemID and Try(I.name, itemID) or nil
		local best, bestD, bestZ, empty
		for _, npc in ipairs(itemID and Try(I.vendors, itemID) or {}) do
			local friendly = Try(N.friendlyToFaction, npc)
			local ours = not (friendly and mine and not tostring(friendly):find(mine, 1, true))
			-- Seen without it lately (the player, 2026-11-20: Billibub Cogspinner's Bronze Tube sold out).
			if ours and RT.NoStock(npc, itemID) then empty = empty or Try(N.name, npc) end
			if ours and not RT.NoStock(npc, itemID) then
				local sp = Try(N.spawns, npc)
				for zone, list in pairs(type(sp) == "table" and sp or {}) do
					zone = tonumber(zone)
					local at = zone and zone > 0 and type(list) == "table" and list[1]
					if at and tonumber(at[1]) and tonumber(at[2]) then
						-- A zone given first (its place in the list), then the distance.
						local rank = 99
						for k, z in ipairs(zones or {}) do if z == zone then rank = k; break end end
						local map = DG().MapForArea(zone)
						local w = map and RT.World(map, at[1], at[2])
						local d = (w and from and w.c == from.c) and ((w.x - from.x) ^ 2 + (w.y - from.y) ^ 2) or 1e12
						if not best or rank < bestZ or (rank == bestZ and d < bestD) then
							best, bestD, bestZ = { item = item, itemID = itemID, npc = npc, name = Try(N.name, npc), zone = zone, x = tonumber(at[1]), y = tonumber(at[2]) }, d, rank
						end
					end
				end
			end
		end
		-- No seller: an object it's taken from (the player, 2026-11-20: the Spool of Light Chartreuse Silk
		-- Thread lies on a counter in The Finest Thread), else its name alone, so no item goes unsaid.
		if not best then
			local O = Q.Object
			for _, obj in ipairs(itemID and type(I.objectDrops) == "function" and Try(I.objectDrops, itemID) or {}) do
				local sp = O and Try(O.spawns, obj)
				for zone, list in pairs(type(sp) == "table" and sp or {}) do
					zone = tonumber(zone)
					local at = zone and zone > 0 and type(list) == "table" and list[1]
					if at and tonumber(at[1]) and tonumber(at[2]) then
						local rank = 99
						for k, z in ipairs(zones or {}) do if z == zone then rank = k; break end end
						local map = DG().MapForArea(zone)
						local w = map and RT.World(map, at[1], at[2])
						local d = (w and from and w.c == from.c) and ((w.x - from.x) ^ 2 + (w.y - from.y) ^ 2) or 1e12
						if not best or rank < bestZ or (rank == bestZ and d < bestD) then
							best, bestD, bestZ = { item = item, itemID = itemID, take = true, zone = zone, x = tonumber(at[1]), y = tonumber(at[2]) }, d, rank
						end
					end
				end
			end
		end
		out[#out + 1] = best or { item = item, itemID = itemID, none = true, empty = empty }
	end
	return out
end

-- How many of an item a quest's log line counts: have, need (nil when no line names it).
function RT.ItemCount(q, item)
	local obj = ns.State and ns.State.Objectives and ns.State.Objectives(q)
	for _, o in ipairs(type(obj) == "table" and obj or {}) do
		local f = {}
		for _, kv in ipairs(type(o) == "table" and o._o or {}) do f[kv[1]] = kv[2] end
		if type(f.text) == "string" and type(item) == "string" and f.text:find(item, 1, true) then
			return tonumber(f.have) or 0, tonumber(f.need) or 1
		end
	end
end

-- An item a quest asks for, had already (its objective counted full in the log).
function RT.ItemHad(q, item)
	local have, need = RT.ItemCount(q, item)
	return have ~= nil and have >= need
end

-- A quest whose objectives are items alone (what a vendor could sell), no mobs, objects or spots.
function RT.OnlyItems(Q, id)
	local o = Try(Q.Quest.objectives, id)
	if type(o) ~= "table" or type(o[3]) ~= "table" or #o[3] == 0 then return false end
	for _, k in ipairs({ 1, 2, 5 }) do if type(o[k]) == "table" and #o[k] > 0 then return false end end
	local trig = type(Q.Quest.triggerEnd) == "function" and Try(Q.Quest.triggerEnd, id) or nil
	return type(trig) ~= "table"
end

-- Every seller of a quest's goods Questie knows: { item, name, friendly, zone, zoneName, x, y, placed
-- (on a map), yards (from the spot given; nil on another continent), ok (friendly and in stock) }.
function RT.VendorCandidates(Q, id, from)
	local out = {}
	local o = Try(Q.Quest.objectives, id)
	local I, N = Q.Item, Q.Npc
	if type(o) ~= "table" or type(o[3]) ~= "table" or not I or not N or type(I.vendors) ~= "function" then return out end
	local faction = Try(UnitFactionGroup, "player")
	local mine = faction == "Alliance" and "A" or (faction == "Horde" and "H") or nil
	local M = rawget(_G, "C_Map")
	for _, c in ipairs(o[3]) do
		local itemID = type(c) == "table" and tonumber(c[1]) or nil
		local item = itemID and Try(I.name, itemID) or nil
		local sellers = itemID and Try(I.vendors, itemID) or nil
		if type(sellers) ~= "table" or #sellers == 0 then
			out[#out + 1] = { item = item or ("item " .. tostring(itemID)), none = true }
		end
		for _, npc in ipairs(type(sellers) == "table" and sellers or {}) do
			local friendly = Try(N.friendlyToFaction, npc)
			local ok = not (friendly and mine and not tostring(friendly):find(mine, 1, true)) and not RT.NoStock(npc, itemID)
			local sp = Try(N.spawns, npc)
			local any = false
			for zone, list in pairs(type(sp) == "table" and sp or {}) do
				zone = tonumber(zone)
				local at = zone and zone > 0 and type(list) == "table" and list[1]
				if at and tonumber(at[1]) and tonumber(at[2]) then
					any = true
					local map = DG().MapForArea(zone)
					local w = map and RT.World(map, at[1], at[2])
					out[#out + 1] = { item = item, name = Try(N.name, npc), friendly = friendly, zone = zone,
						zoneName = M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, zone) or nil,
						x = tonumber(at[1]), y = tonumber(at[2]), placed = w ~= nil,
						yards = (w and from and w.c == from.c) and math.floor(math.sqrt((w.x - from.x) ^ 2 + (w.y - from.y) ^ 2)) or nil, ok = ok }
				end
			end
			if not any then out[#out + 1] = { item = item, name = Try(N.name, npc), friendly = friendly, nowhere = true, ok = ok } end
		end
	end
	return out
end

-- The nearest vendor of a quest's goods friendly to the player's faction (or to both), from a world
-- spot (another continent last): { zone, x, y, item, name }, or nil.
function RT.NearestVendor(Q, id, from)
	local o = Try(Q.Quest.objectives, id)
	local I, N = Q.Item, Q.Npc
	if type(o) ~= "table" or type(o[3]) ~= "table" or not I or not N or type(I.vendors) ~= "function" then return nil end
	local faction = Try(UnitFactionGroup, "player")
	local mine = faction == "Alliance" and "A" or (faction == "Horde" and "H") or nil
	local best, bestD
	for _, c in ipairs(o[3]) do
		local itemID = type(c) == "table" and tonumber(c[1]) or nil
		local item = itemID and Try(I.name, itemID) or nil
		for _, npc in ipairs(itemID and Try(I.vendors, itemID) or {}) do
			local friendly = Try(N.friendlyToFaction, npc)
			if not (friendly and mine and not tostring(friendly):find(mine, 1, true)) and not RT.NoStock(npc, itemID) then
				local sp = Try(N.spawns, npc)
				for zone, list in pairs(type(sp) == "table" and sp or {}) do
					zone = tonumber(zone)
					local at = zone and zone > 0 and type(list) == "table" and list[1]
					if at and tonumber(at[1]) and tonumber(at[2]) then
						local map = DG().MapForArea(zone)
						local w = map and RT.World(map, at[1], at[2])
						local d = (w and from and w.c == from.c) and ((w.x - from.x) ^ 2 + (w.y - from.y) ^ 2) or 1e12
						if not bestD or d < bestD then
							best, bestD = { zone = zone, x = tonumber(at[1]), y = tonumber(at[2]), item = item, itemID = itemID, npc = npc, name = Try(N.name, npc) }, d
						end
					end
				end
			end
		end
	end
	return best
end

-- The middle of the densest group of points (where most of a quest's mobs are), or nil.
function RT.Center(pts, radius)
	radius = radius or RT.CLUSTER
	local r2, best, most = radius * radius, nil, -1
	for _, p in ipairs(pts) do
		local n = 0
		for _, q in ipairs(pts) do if (p[1] - q[1]) ^ 2 + (p[2] - q[2]) ^ 2 <= r2 then n = n + 1 end end
		if n > most then best, most = p, n end
	end
	if not best then return nil end
	local sx, sy, c = 0, 0, 0
	for _, q in ipairs(pts) do
		if (best[1] - q[1]) ^ 2 + (best[2] - q[2]) ^ 2 <= r2 then sx, sy, c = sx + q[1], sy + q[2], c + 1 end
	end
	return { x = sx / c, y = sy / c }
end

-- Every group of an objective's spawns, the busiest first: { { x, y, rx, ry, n } }. Each the densest
-- group of what's left, as RT.Center finds it.
function RT.SpawnGroups(pts, radius)
	radius = radius or RT.CLUSTER
	local r2, left, out = radius * radius, {}, {}
	for _, p in ipairs(pts or {}) do left[#left + 1] = p end
	while #left > 0 and #out < RT.GROUPS_MAX do
		local c = RT.Center(left, radius)
		if not c then break end
		local keep, n, rx, ry = {}, 0, 0, 0
		for _, q in ipairs(left) do
			if (q[1] - c.x) ^ 2 + (q[2] - c.y) ^ 2 <= r2 then
				n = n + 1
				rx, ry = math.max(rx, math.abs(q[1] - c.x)), math.max(ry, math.abs(q[2] - c.y))
			else
				keep[#keep + 1] = q
			end
		end
		if n == 0 then break end
		out[#out + 1] = { x = c.x, y = c.y, n = n, rx = math.max(RT.AREA_MIN, rx + RT.AREA_PAD), ry = math.max(RT.AREA_MIN, ry + RT.AREA_PAD) }
		left = keep
	end
	return out
end
RT.GROUPS_MAX = 8

-- An objective's area for the world map: the densest group's middle and its reach each way (map
-- percent), at least RT.AREA_MIN, with RT.AREA_PAD around the outer spawns.
RT.AREA_MIN, RT.AREA_PAD = 2.5, 1.5
RT.GAME_AREA = 4 -- an objective placed at the game's marker: this far around it (map percent)
function RT.Area(pts, radius)
	local c = RT.Center(pts, radius)
	if not c then return nil end
	radius = radius or RT.CLUSTER
	local r2, rx, ry = radius * radius, 0, 0
	for _, q in ipairs(pts) do
		if (q[1] - c.x) ^ 2 + (q[2] - c.y) ^ 2 <= r2 then
			rx, ry = math.max(rx, math.abs(q[1] - c.x)), math.max(ry, math.abs(q[2] - c.y))
		end
	end
	c.rx, c.ry = math.max(RT.AREA_MIN, rx + RT.AREA_PAD), math.max(RT.AREA_MIN, ry + RT.AREA_PAD)
	return c
end
local function AreaOf(c) return c and c.rx and { ax = c.x, ay = c.y, rx = c.rx, ry = c.ry } or nil end

-- A quest's goods one by one for the questing route, as for a class line (the player, 2026-11-20): each
-- item where it's got in this area (a seller first, then the mobs or things that drop it, a spot on the
-- ground), else the zone it's got in. nil for one item, or a quest with something else to do.
-- { { item, spot (here) or zone (elsewhere), extra = the goal's { sub, buy, from, take, drop, none, area } } }.
function RT.ItemSteps(Q, id, area, from)
	if not (Q and Q.Item and area and RT.OnlyItems(Q, id)) then return nil end
	local o = Try(Q.Quest.objectives, id)
	if #o[3] < 2 then return nil end
	local I, N, O = Q.Item, Q.Npc, Q.Object
	local sellers = type(I.vendors) == "function" and RT.ItemSellers(Q, id, from, { area }) or {}
	local out = {}
	for k, c in ipairs(o[3]) do
		local itemID = type(c) == "table" and tonumber(c[1]) or nil
		local name = itemID and Try(I.name, itemID) or nil
		if type(name) ~= "string" then return nil end
		local drops, things, zones = {}, {}, {}
		local function Count(t)
			for z, list in pairs(type(t) == "table" and t or {}) do
				z = tonumber(z)
				if z and z > 0 and type(list) == "table" then zones[z] = (zones[z] or 0) + #list end
			end
		end
		for _, npc in ipairs(type(I.npcDrops) == "function" and Try(I.npcDrops, itemID) or {}) do
			local sp = N and Try(N.spawns, npc)
			AddSpawns(drops, sp, area); Count(sp)
		end
		for _, obj in ipairs(type(I.objectDrops) == "function" and Try(I.objectDrops, itemID) or {}) do
			local sp = O and Try(O.spawns, obj)
			AddSpawns(things, sp, area); Count(sp)
		end
		local b = sellers[k]
		local extra = { sub = k, buy = name, buyID = itemID, empty = b and b.empty }
		local step = { item = name, extra = extra }
		local function Spread(pts)
			local a = RT.Area(pts)
			if a then
				extra.drop = true
				for key, v in pairs(AreaOf(a) or {}) do extra[key] = v end
				step.spot = { x = a.x, y = a.y }
			end
		end
		if b and not b.none and not b.take and b.zone == area then
			extra.from, extra.fromID, step.spot = b.name, b.npc, { x = b.x, y = b.y }
		elseif #drops > 0 then
			for _, p in ipairs(things) do if #drops < RT.SPOTS_MAX then drops[#drops + 1] = p end end
			Spread(drops)
		elseif #things > 2 then
			Spread(things)
		elseif #things > 0 then
			extra.take, step.spot = true, { x = things[1][1], y = things[1][2] }
		elseif b and not b.none then
			extra.from, extra.fromID, extra.take, step.zone = b.name, b.npc, b.take, b.zone
		else
			local best, most
			for z, n in pairs(zones) do if not most or n > most or (n == most and z < best) then best, most = z, n end end
			if best then extra.drop, step.zone = true, best else extra.none = true end
		end
		out[#out + 1] = step
	end
	return out
end

-- A quest giver who walks a patrol (QuestieDB's waypoints; the player, 2026-12-01: Private Thorsen walks
-- the road out of the Rebel Camp, and his one spawn point, the far end of it, was where the route sent
-- them, and he wasn't there): the point of the path nearest near (map percent), the spot marked patrol.
-- The spot as it was for one who stands still.
function RT.Patrol(Q, spot, area, near)
	local N = Q and Q.Npc
	if not (spot and spot.npc and near and N and type(N.waypoints) == "function") then return spot end
	local w = Try(N.waypoints, spot.npc)
	local paths = type(w) == "table" and w[area]
	if type(paths) ~= "table" then return spot end
	local best, bd
	for _, path in ipairs(paths) do
		for _, p in ipairs(type(path) == "table" and path or {}) do
			local x, y = type(p) == "table" and tonumber(p[1]), type(p) == "table" and tonumber(p[2])
			if x and y then
				local d = (x - near.x) ^ 2 + (y - near.y) ^ 2
				if not bd or d < bd then best, bd = { x, y }, d end
			end
		end
	end
	if not best then return spot end
	local out = {}
	for k, v in pairs(spot) do out[k] = v end
	out.x, out.y, out.patrol = best[1], best[2], true
	return out
end

-- Who takes a quest back: { name, spot = { x, y } in this area } or { name, zone = areaID } elsewhere.
function RT.TurnIn(Q, id, area)
	local by = Try(Q.Quest.finishedBy, id)
	if type(by) ~= "table" then return nil end
	local function From(kind, list)
		local T = Q[kind]
		for _, who in ipairs(type(list) == "table" and list or {}) do
			local name = T and Try(T.name, who)
			if type(name) == "string" and name ~= "" then
				local sp = T and Try(T.spawns, who)
				local here = type(sp) == "table" and type(sp[area]) == "table" and sp[area][1]
				if here and tonumber(here[1]) and tonumber(here[2]) then return { name = name, spot = { x = here[1], y = here[2] } } end
				return { name = name, zone = T and Try(T.zoneID, who) }
			end
		end
	end
	return From("Npc", by[1]) or From("Object", by[2])
end

---------------------------------------------------------------------------
-- The order
---------------------------------------------------------------------------

local RANK = { pickup = 1, ["do"] = 2, turnin = 3, enter = 5 }
RT.RANK = RANK

-- A goal's key: "pickup:123", or with its item for a quest's goods taken one by one ("do:123.4567":
-- the player, 2026-11-20, four of The Touch of Zanzil's items in four places were one step).
function RT.GoalKey(g) return g.kind .. ":" .. g.q .. (g.sub and ("." .. g.sub) or "") end

-- The order rules as pairs { before, after } of goal keys ("pickup:123"): a quest's pick up, do and
-- turn in in that order, and a chain's turn in before the next quest's pick up.
function RT.Rules(stops, chains)
	local have = {}
	for _, s in ipairs(stops) do for _, g in ipairs(s.goals) do have[RT.GoalKey(g)] = true end end
	local rules = {}
	local function Rule(a, b) if have[a] and have[b] then rules[#rules + 1] = { a, b } end end
	for key in pairs(have) do
		local sq = key:match("^%a+:(%d+)%.")
		if sq then Rule("pickup:" .. sq, key); Rule(key, "turnin:" .. sq) end
		local kind, q = key:match("^(%a+):(%d+)$")
		if kind == "pickup" then Rule(key, "do:" .. q); Rule(key, "turnin:" .. q) end
		if kind == "do" then Rule(key, "turnin:" .. q) end
	end
	for _, c in ipairs(chains or {}) do Rule("turnin:" .. c[1], "pickup:" .. c[2]) end
	return rules
end

-- Can these stops be put in an order that keeps the rules? False when a rule's two goals sit in two
-- stops that must each come before the other (the player, 2026-11-19: Calor gives and takes back
-- Worgen in the Woods, so its pick up and turn in were one stop with the kills elsewhere, and the
-- turn-in came first). stopOf: goal key -> stop.
function RT.Orderable(stops, rules, stopOf)
	local edges = {}
	for _, r in ipairs(rules) do
		local a, b = stopOf[r[1]], stopOf[r[2]]
		if a and b and a ~= b then
			edges[a] = edges[a] or {}
			edges[a][b] = true
		end
	end
	local state = {}
	local function Visit(n)
		if state[n] == 1 then return false end -- on the path: a cycle
		if state[n] == 2 then return true end
		state[n] = 1
		for m in pairs(edges[n] or {}) do if not Visit(m) then return false end end
		state[n] = 2
		return true
	end
	for _, st in ipairs(stops) do if not Visit(st) then return false end end
	return true
end

-- Does an order of stops keep every rule? (A goal and the one it must follow may share a stop.)
function RT.Keeps(order, rules)
	local at = {}
	for i, s in ipairs(order) do for _, g in ipairs(s.goals) do at[RT.GoalKey(g)] = i end end
	for _, r in ipairs(rules) do
		local a, b = at[r[1]], at[r[2]]
		if a and b and a > b then return false end
	end
	return true
end

-- The length of a path from start through the stops, in yards.
function RT.Length(order, start, here, cost)
	cost = cost or RT.Yards
	local total, at = 0, start
	for _, s in ipairs(order) do total = total + cost(at, s, here); at = s end
	return total
end

-- The stops in an efficient order that keeps the rules: nearest next (of the stops whose earlier
-- goals are done or behind), then 2-opt passes, each kept only when it's shorter and keeps the rules.
function RT.Order(stops, start, here, rules, cost, placedBefore)
	cost = cost or RT.Yards
	local left, order = {}, {}
	for _, s in ipairs(stops) do left[#left + 1] = s end
	local placed = {}
	for k in pairs(placedBefore or {}) do placed[k] = true end
	local function Ready(s)
		for _, r in ipairs(rules) do
			for _, g in ipairs(s.goals) do
				if r[2] == RT.GoalKey(g) and not placed[r[1]] then
					-- the earlier goal may be in this same stop
					local mine = false
					for _, h in ipairs(s.goals) do if RT.GoalKey(h) == r[1] then mine = true end end
					if not mine then return false end
				end
			end
		end
		return true
	end
	local at = start
	while #left > 0 do
		local best, bestD
		for i, s in ipairs(left) do
			if Ready(s) then
				local d = cost(at, s, here)
				if not bestD or d < bestD then best, bestD = i, d end
			end
		end
		if not best then -- nothing ready (a rule the data gets wrong): the nearest, so nothing is lost
			for i, s in ipairs(left) do
				local d = cost(at, s, here)
				if not bestD or d < bestD then best, bestD = i, d end
			end
		end
		local s = table.remove(left, best)
		order[#order + 1] = s
		for _, g in ipairs(s.goals) do placed[RT.GoalKey(g)] = true end
		at = s
	end
	-- 2-opt: reverse a stretch when that's shorter and still keeps the rules.
	local n = #order
	for _ = 1, RT.PASSES do
		local better = false
		local len = RT.Length(order, start, here, cost)
		for i = 1, n - 1 do
			for j = i + 1, n do
				local try = {}
				for k = 1, i - 1 do try[#try + 1] = order[k] end
				for k = j, i, -1 do try[#try + 1] = order[k] end
				for k = j + 1, n do try[#try + 1] = order[k] end
				local l2 = RT.Length(try, start, here, cost)
				if l2 < len - 0.5 and RT.Keeps(try, rules) then order, len, better = try, l2, true end
			end
		end
		if not better then break end
	end
	return order
end

---------------------------------------------------------------------------
-- The goals, and whether they're done
---------------------------------------------------------------------------

local function Done(id) return DG() and DG().Done(id) or false end
-- In the log now: its log index (the game's, live), else the game's own check.
local function Have(id)
	local QL = C_QuestLog
	if type(QL) ~= "table" then return false end
	if type(QL.GetLogIndexForQuestID) == "function" then
		local i = Try(QL.GetLogIndexForQuestID, id)
		if type(i) == "number" and i > 0 then return true end
	end
	return type(QL.IsOnQuest) == "function" and Try(QL.IsOnQuest, id) and true or false
end
local function Complete(id)
	local QL = C_QuestLog
	local c = QL and Try(QL.IsComplete, id)
	if c == nil and QL then c = Try(QL.ReadyForTurnIn, id) end
	return c and true or false
end

-- A goal is done by the game's state, whatever order things happened in.
function RT.GoalDone(g)
	if g.kind == "enter" then return RT.Entered(g.title) end
	if g.kind == "pickup" then return Have(g.q) or Done(g.q) end
	if g.kind == "do" and g.sub and g.buy then return Done(g.q) or (Have(g.q) and (Complete(g.q) or RT.ItemHad(g.q, g.buy))) end
	if g.kind == "do" then return Done(g.q) or (Have(g.q) and Complete(g.q)) end
	return Done(g.q)
end

function RT.StopDone(s)
	for _, g in ipairs(s.goals) do if not RT.GoalDone(g) then return false end end
	return true
end

-- Quests on a clock (the player, 2026-12-27: Helping Hands, an escort that fails when its time is up,
-- was picked up and the route pointed at another quest's objective): { [id] = seconds left }, from the
-- game's quest timers. The clock runs until the turn-in, so the turn-in is timed too.
function RT.Timers()
	local out = {}
	local QL = C_QuestLog
	local list = type(QL) == "table" and Try(QL.GetQuestTimers) or nil
	if type(list) == "table" then
		for _, t in ipairs(list) do
			local id = type(t) == "table" and tonumber(t.questID)
			if id then out[id] = tonumber(t.questTimer) or 0 end
		end
		return out
	end
	-- The older form: the seconds of each timer, and the log row each is for.
	local All, Row = rawget(_G, "GetQuestTimers"), rawget(_G, "GetQuestIndexForTimer")
	if type(All) ~= "function" or type(Row) ~= "function" then return out end
	local got = { pcall(All) }
	if not got[1] then return out end
	for k = 2, #got do
		local i = Try(Row, k - 1)
		local info = i and type(QL) == "table" and Try(QL.GetInfo, i)
		local id = type(info) == "table" and tonumber(info.questID)
		if id and id > 0 then out[id] = tonumber(got[k]) or 0 end
	end
	return out
end

-- A stop with a timed quest's goal still to do in it.
function RT.TimedStop(st, timed)
	for _, g in ipairs(st.goals or {}) do
		if timed[g.q] and not RT.GoalDone(g) and not RT.GoalOff(g) then return true end
	end
	return false
end

-- The timed quests' stops first, in the order they had (the turn-in after the objectives), each when
-- that keeps the rules; a stop the player skipped stays where it is.
function RT.TimedFirst(order, timed, rules)
	if not next(timed) then return order end
	local front = {}
	for _, st in ipairs(order) do
		if RT.TimedStop(st, timed) and not RT.Skipped(st) then front[#front + 1] = st end
	end
	if #front == 0 then return order end
	-- One by one: a stop that can't come first (it waits on another's step) keeps its place.
	local out = {}
	for _, st in ipairs(order) do out[#out + 1] = st end
	local n = 0
	for _, st in ipairs(front) do
		local trial = {}
		for i = 1, n do trial[#trial + 1] = out[i] end
		trial[#trial + 1] = st
		for i = n + 1, #out do if out[i] ~= st then trial[#trial + 1] = out[i] end end
		if RT.Keeps(trial, rules) then out, n = trial, n + 1 end
	end
	return out
end

-- What a rebuild hangs on that the log's own events don't rebuild for: which quests are complete, and
-- which are timed (the player, 2026-12-27: Helping Hands done, its turn-in beside them wasn't a step;
-- a quest with nothing the route could place had no turn-in on it until it was complete, and nothing
-- built the route again then).
function RT.LogState()
	local QL = C_QuestLog
	if type(QL) ~= "table" then return "" end
	local ids = {}
	for i = 1, tonumber((Try(QL.GetNumQuestLogEntries))) or 0 do
		local info = Try(QL.GetInfo, i)
		local id = type(info) == "table" and not info.isHeader and tonumber(info.questID)
		if id and id > 0 and Complete(id) then ids[#ids + 1] = id end
	end
	table.sort(ids)
	local timed = {}
	for id in pairs(RT.Timers()) do timed[#timed + 1] = id end
	table.sort(timed)
	return table.concat(ids, ",") .. "|" .. table.concat(timed, ",")
end

RT.WAIT_ALPHA = 0.45 -- a stop's mark while it waits on an earlier step
function RT.WaitText(n) return "After step " .. n end

-- The step a stop waits on, or nil (the player, 2026-11-28: This Land Was Their Land's turn-in, next to
-- them, looked like a stop for now while its pick up was across the zone at step 1): every goal left
-- in it comes after a goal not done yet in an earlier stop. That stop's number, the latest of them.
function RT.StopWaits(s, route)
	route = route or R.route
	if not s or not route or not route.rules then return nil end
	local at, stopOf = {}, {}
	for k, st in ipairs(route.stops or {}) do
		at[st] = k
		for _, g in ipairs(st.goals) do stopOf[RT.GoalKey(g)] = st end
	end
	local me = at[s]
	if not me then return nil end
	local latest, left = nil, false
	for _, g in ipairs(s.goals) do
		if not RT.GoalDone(g) and not RT.GoalOff(g) then
			left = true
			local key, wait = RT.GoalKey(g), nil
			for _, r in ipairs(route.rules) do
				if r[2] == key then
					local t = stopOf[r[1]]
					if t and t ~= s and at[t] < me then
						for _, h in ipairs(t.goals) do
							if RT.GoalKey(h) == r[1] and not RT.GoalDone(h) and not RT.GoalOff(h) then
								wait = math.max(wait or 0, at[t])
							end
						end
					end
				end
			end
			if not wait then return nil end
			latest = math.max(latest or 0, wait)
		end
	end
	return left and latest or nil
end

-- The quest log: { [id] = { id, title, level } }, read as State does (headers, hidden rows and
-- tasks aren't quests).
local function ReadLog()
	local QL = C_QuestLog
	local out = {}
	if type(QL) ~= "table" then return out end
	for i = 1, tonumber((Try(QL.GetNumQuestLogEntries))) or 0 do
		local info = Try(QL.GetInfo, i)
		if type(info) == "table" and not info.isHeader and not info.isHidden and not info.isTask and type(info.questID) == "number" and info.questID > 0 then
			out[info.questID] = { id = info.questID, title = info.title, level = tonumber(info.level) }
		end
	end
	return out
end

-- The game's map marker for a quest in the log on a map: { x, y } (0-100), or nil.
function RT.MarkerOn(map, id)
	for _, q in ipairs(map and Try(C_QuestLog.GetQuestsOnMap, map) or {}) do
		if type(q) == "table" and q.questID == id and type(q.x) == "number" and type(q.y) == "number" then return { x = q.x * 100, y = q.y * 100 } end
	end
	return nil
end
RT.DOOR_NEAR = 3 -- map percent: a marker this close to a dungeon's way in is the way in

-- The dungeon a quest is done in, by name, or nil (the player, 2026-11-28: the questing route's next
-- stop was Horrors in the Highland, a quest for a run in Excavation Site: Wetlands): the game's tag
-- (Dungeon, Raid), else Questie's zone for it being a dungeon the group finder lists.
RT.RUN_TAGS = { [81] = true, [62] = true, [88] = true, [89] = true }
function RT.DungeonOf(id)
	local QL = C_QuestLog
	local t = QL and Try(QL.GetQuestTagInfo, id)
	local tagged = type(t) == "table" and (RT.RUN_TAGS[tonumber(t.tagID) or -1] or t.tagName == "Dungeon" or t.tagName == "Raid")
	local Q = L()
	local area = Q and tonumber((Try(Q.Quest.zoneOrSort, id)))
	local M = rawget(_G, "C_Map")
	local aname = area and area > 0 and M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, area) or nil
	aname = type(aname) == "string" and aname ~= "" and aname or nil
	-- A dungeon's area, once known, is kept (the player, 2026-11-28: after a /reload Horrors in the Highland
	-- was a stop again: the game's tag and the group finder's list can come in only later): an area with
	-- no zone map of its own, so an outdoor zone is never taken for one.
	local kept = ns.db and type(ns.db.runAreas) == "table" and area and ns.db.runAreas[area]
	if type(kept) == "string" then return kept end
	-- Questie's own dungeon table: there from login, WoW Forever's dungeons in it.
	local qd = DG() and DG().DungeonAt and DG().DungeonAt(area)
	if qd then return qd.name end
	-- The game's log heading, when it's a dungeon's name (the review, 2026-11-28: Questie has no zone for
	-- the quests of WoW Forever's newer dungeons, The Drowned City, Alcaz Prison, Krol'dok Stronghold):
	-- one in Questie's dungeon table or the group finder's list. Kept, as an area is.
	local header = ns.Quests and ns.Quests.Header and Try(ns.Quests.Header, id)
	if type(header) == "string" and header ~= "" and DG() then
		local heads = ns.db and type(ns.db.runHeaders) == "table" and ns.db.runHeaders or nil
		if heads and heads[header] then return header end
		local hd = DG().DungeonNamed and DG().DungeonNamed(header)
		if hd then return hd.name end
		local want = DG().Norm(header)
		for _, d in ipairs(DG().Listed() or {}) do
			if DG().Norm(d.name) == want then
				if ns.db then
					ns.db.runHeaders = type(ns.db.runHeaders) == "table" and ns.db.runHeaders or {}
					ns.db.runHeaders[header] = true
				end
				return d.name
			end
		end
	end
	local function Keep(name)
		if ns.db and area and area > 0 and aname and not (DG() and DG().MapForArea(area)) then
			ns.db.runAreas = type(ns.db.runAreas) == "table" and ns.db.runAreas or {}
			ns.db.runAreas[area] = name
		end
		return name
	end
	if tagged then
		local header = ns.Quests and ns.Quests.Header and Try(ns.Quests.Header, id)
		return Keep(aname or (type(header) == "string" and header ~= "" and header) or "a dungeon")
	end
	if aname and DG() then
		local want = DG().Norm(aname)
		for _, d in ipairs(DG().Listed() or {}) do
			if DG().Norm(d.name) == want then return Keep(d.name) end
		end
	end
	return nil
end

-- The other quests in the log still short of an item (the player, 2026-11-20: buy two when two quests
-- need one each): { { title, n } }, by title.
function RT.OthersNeeding(item, q)
	local out = {}
	if type(item) ~= "string" then return out end
	for id, e in pairs(ReadLog()) do
		if id ~= q then
			local have, need = RT.ItemCount(id, item)
			if have and have < need then out[#out + 1] = { title = e.title, n = need - have } end
		end
	end
	table.sort(out, function(a, b) return tostring(a.title) < tostring(b.title) end)
	return out
end

-- " (buy 2: Look to the Stars needs one too)", or "" when no other quest needs it.
function RT.MoreNote(g, verb)
	local others = RT.OthersNeeding(g.buy, g.q)
	if #others == 0 then return "" end
	local have, need = RT.ItemCount(g.q, g.buy)
	local n = (have and need) and math.max(need - have, 0) or nil
	local names = {}
	for _, o in ipairs(others) do
		if n then n = n + o.n end
		names[#names + 1] = ns.Escape(o.title or "?") .. (#others > 1 and (" " .. o.n) or "")
	end
	local each = #others == 1 and (others[1].n == 1 and " needs one too" or (" needs " .. others[1].n .. " too")) or " need them too"
	return " |cff19ff19(" .. (n and (verb .. " " .. n .. ": ") or "") .. table.concat(names, ", ") .. each .. ")|r"
end

---------------------------------------------------------------------------
-- Building the route
---------------------------------------------------------------------------

-- R.route = { zone, map, area, stops = { { x, y, goals = { { kind, q, title, to } } } }, elsewhere =
-- { [zone name] = { goals } }, later = { titles }, db = true when QuestieDB placed things }.
-- What the route plans for (the player, 2026-11-19): the quests where you stand ("questing", the
-- default), or everything to get ready for one dungeon ("dungeon": UI().dungeon, its name).
local function ModeUI()
	ns.db.routeUI = type(ns.db.routeUI) == "table" and ns.db.routeUI or {}
	return ns.db.routeUI
end
-- The zone the player chose (Aim), kept through /reload and logins (the player, 2026-11-19: a /reload
-- forgot Wetlands), per character: SpellmindDB.routeUI.aims[ns.State.Key()] = { area, from }, the key a
-- hash of the character's GUID, never its name.
local function Aims()
	local ui = ModeUI()
	ui.aims = type(ui.aims) == "table" and ui.aims or {}
	return ui.aims
end
local function AimKey() return ns.State and ns.State.Key and ns.State.Key() or nil end
-- The zone suggested next when this one was done, kept through /reload the same way (the player,
-- 2026-11-29: a /reload mid-flight would lose it): SpellmindDB.routeUI.nexts[key] = { from, to }.
function RT.SetNext(n)
	R.routeNext = n
	local ui, key = ModeUI(), AimKey()
	ui.nexts = type(ui.nexts) == "table" and ui.nexts or {}
	if key then ui.nexts[key] = n end
end
function RT.GetNext()
	if R.routeNext == nil then
		local ui, key = ModeUI(), AimKey()
		local n = key and type(ui.nexts) == "table" and ui.nexts[key]
		R.routeNext = (type(n) == "table" and tonumber(n.from) and tonumber(n.to)) and { from = tonumber(n.from), to = tonumber(n.to) } or false
	end
	return R.routeNext or nil
end
function RT.SetAim(area, from, auto)
	R.routeAim, R.routeAimFrom, R.routeAimAuto = area, area and from or nil, area and auto or nil
	local key = AimKey()
	if key then Aims()[key] = area and { area = area, from = from, auto = auto or nil } or nil end
end
-- Once a session: the saved choice back.
function RT.LoadAim()
	if R.routeAimLoaded then return end
	R.routeAimLoaded = true
	local key = AimKey()
	local a = key and Aims()[key]
	if type(a) == "table" and tonumber(a.area) then R.routeAim, R.routeAimFrom = tonumber(a.area), tonumber(a.from); R.routeAimAuto = a.auto and true or nil end
end

-- Or one class questline ("class": UI().classLine, its key; UI().className, its name).
function RT.Mode()
	local ui = ModeUI()
	if ui.mode == "class" and ui.classLine then return "class", ui.classLine, ui.className end
	return ui.mode == "dungeon" and ui.dungeon and "dungeon" or "questing", ui.dungeon
end
function RT.SetMode(mode, name, label)
	local ui = ModeUI()
	ui.mode, ui.dungeon, ui.classLine, ui.className = nil, nil, nil, nil
	if mode == "dungeon" and name then ui.mode, ui.dungeon = "dungeon", name
	elseif mode == "class" and name then ui.mode, ui.classLine, ui.className = "class", tonumber(name), label end
	R.routeSkip, R.routeSkipped, R.routeSkipQ = {}, {}, {}
	RT.SetAim(nil)
	RT.Build()
	RT.Refresh()
end

-- In a dungeon (the player, 2026-11-29: "something more than this while in the dungeon would be good"):
-- the game gives no position there, so no steps; instead this run's list. Its quests in the log and
-- what's left of each (an item's droppers named), what's picked up inside and after what, the items a
-- boss drops that start a quest, what's handed in inside, and how many wait outside after the run.
-- { name, left (things still to do here), lines = { text } }, or nil outside a dungeon.
function RT.RunList(name)
	if type(name) ~= "string" or name == "" or not DG() then return nil end
	local Q = L()
	local want = DG().Norm(name)
	local area = DG().AreaOf and DG().AreaOf(name)
	local out = { name = name, left = 0, lines = {} }
	local function RunLine(t) out.lines[#out.lines + 1] = t end
	local function Dim(t) return "|cff888888" .. t .. "|r" end
	local outside = 0
	-- Who drops an item, by its name: "Highland Horror".
	local function Droppers(id, itemName)
		if not Q or not Q.Item then return nil end
		local o = Try(Q.Quest.objectives, id)
		for _, c in ipairs(type(o) == "table" and type(o[3]) == "table" and o[3] or {}) do
			local iid = type(c) == "table" and c[1]
			if iid and Try(Q.Item.name, iid) == itemName then
				local names = {}
				for _, npc in ipairs(type(Q.Item.npcDrops) == "function" and Try(Q.Item.npcDrops, iid) or {}) do
					local n = Q.Npc and Try(Q.Npc.name, npc)
					if type(n) == "string" and #names < 2 then names[#names + 1] = n end
				end
				return #names > 0 and table.concat(names, ", ") or nil
			end
		end
	end
	-- This dungeon's quests in the log.
	local ids = {}
	for id, q in pairs(ReadLog()) do
		local d = RT.DungeonOf(id)
		local zone = Q and tonumber((Try(Q.Quest.zoneOrSort, id)))
		if (d and DG().Norm(d) == want) or (area and zone == area) then ids[#ids + 1] = { id = id, title = q.title or ("quest " .. id) } end
	end
	table.sort(ids, function(a, b) return a.title < b.title end)
	for _, q in ipairs(ids) do
		if Complete(q.id) then
			local fin = Q and RT.TurnIn(Q, q.id, -1)
			local inside = not fin or not fin.zone or (DG().DungeonAt and DG().DungeonAt(fin.zone))
			if inside then
				out.left = out.left + 1
				RunLine("|cffffd100" .. ns.Escape(q.title) .. ":|r turn in here" .. (fin and fin.name and (" to " .. ns.Escape(fin.name)) or ""))
			else
				outside = outside + 1
				RunLine("|cff19ff19Done:|r " .. ns.Escape(q.title) .. Dim(" (turn in outside" .. (fin and fin.name and (" to " .. ns.Escape(fin.name)) or "") .. ")"))
			end
		else
			out.left = out.left + 1
			local bits = {}
			for _, o in ipairs(Try(C_QuestLog.GetQuestObjectives, q.id) or {}) do
				if type(o) == "table" and not o.finished then
					local text = tostring(o.text or "")
					local from = o.type == "item" and Droppers(q.id, (text:gsub("%s*:?%s*%d+%s*/%s*%d+%s*$", ""))) or nil
					bits[#bits + 1] = ns.Escape(text) .. (from and Dim(" (" .. ns.Escape(from) .. ")") or "")
				end
			end
			RunLine("|cffffd100" .. ns.Escape(q.title) .. ":|r " .. (#bits > 0 and table.concat(bits, ", ") or "to do"))
		end
	end
	-- Picked up inside: the dungeon's quests whose giver has no spot outside, and those an item starts.
	local qs = DG().Quests and DG().Quests(name)
	for _, p in ipairs(qs and qs.pickup or {}) do
		-- (A giver Questie has in a zone outside, with no spot, isn't inside: the review, 2026-11-28.)
		local gz = Q and not p.spot and RT.GiverZone(Q, p.id)
		local outdoor = gz and gz.zone and not (DG().DungeonAt and DG().DungeonAt(gz.zone)) and gz.zone ~= area
		if not p.at and not p.spot and not outdoor and not Have(p.id) and not Done(p.id) then
			local starter = Q and type(p.from) == "string" and p.from:find("^an item") and RT.Starter(Q, p.id)
			if starter then
				out.left = out.left + 1
				RunLine("Loot " .. ns.Escape(starter.item) .. (starter.from and (" from " .. ns.Escape(starter.from)) or "") .. " to start " .. ns.Escape(p.name))
			else
				out.left = out.left + 1
				local giver = type(p.from) == "string" and p.from:gsub(",.*$", "") or nil
				RunLine("Pick up " .. ns.Escape(p.name) .. (giver and giver ~= "" and (" from " .. ns.Escape(giver)) or "")
					.. (p.after and Dim(" (after " .. ns.Escape(p.after) .. ")") or ""))
			end
		end
	end
	if outside > 0 then RunLine(Dim(outside .. (outside == 1 and " quest" or " quests") .. " to turn in outside after the run")) end
	return out
end

-- No position: in a dungeon, its run's list (RT.RunList).
local function Nowhere(route)
	route.nowhere = true
	local inst = DG() and DG().Here and DG().Here()
	if inst then route.run = RT.RunList(inst.name) end
	return route
end

-- Why a quest of this zone isn't on the route, the checks in the order Build makes them; nil when it
-- is on it.
function RT.WhyNot(Q, id, ctx, level, here, turnsHere, fast, planned, placed)
	if fast and fast.drop[id] then return "left out by Fastest leveling (little XP for its time)" end
	if placed[id] then return nil end
	if planned and planned[id] then return "planned with another quest" end
	if RT.Hidden(id) then return "hidden: the game doesn't show it" end
	if RT.NotOffered(id) then return "its giver didn't offer it (the server said no)" end
	if not DG().Fits(Q, id, ctx, function(q) return Have(q) end) then return "not for this character (race, class or profession)" end
	if not RT.Known(id) then return "not known to the server yet" end
	local miss = DG().Missing(id)
	local open = #miss == 0
	if not open then
		open = true
		for _, p in ipairs(miss) do if not turnsHere[p] then open = false end end
	end
	if not open then
		local names = {}
		for k, p in ipairs(miss) do if k <= 3 then names[#names + 1] = DG().Name(Q, p) or ("quest " .. p) end end
		return "needs " .. table.concat(names, ", ") .. " first"
	end
	local req = tonumber((Try(Q.Quest.requiredLevel, id))) or 1
	local ql = tonumber((Try(Q.Quest.questLevel, id))) or req
	if req > level then return "needs level " .. req end
	if ql < level - RT.BELOW then return "grey: level " .. ql .. ", too low for XP" end
	if ql > level + RT.Above() + RT.LATER_ABOVE then return "level " .. ql .. ": more than " .. (RT.Above() + RT.LATER_ABOVE) .. " above you" end
	local _, friendly, spot = DG().Giver(Q, id)
	local mine = not friendly or not ctx.faction or tostring(friendly):find(ctx.faction == "Alliance" and "A" or "H", 1, true)
	if not mine then return "given by the other faction" end
	if not spot then return "no known spot for its giver" end
	if spot.zone ~= here.area then return "given in another zone" end
	if ql > level + RT.Above() then return "for later (level " .. ql .. ", over " .. RT.Above() .. " above you): picked up only when the route passes its giver" end
	return "its objectives aren't in this zone"
end

function RT.Build()
	if RT.Mode() == "dungeon" then return RT.BuildPrep(select(2, RT.Mode())) end
	if RT.Mode() == "class" then return RT.BuildClass(select(2, RT.Mode())) end
	local here = RT.Here()
	local prev = R.route
	-- Fastest leveling's second pass (below): planned as the first was, without what it leaves out.
	if R.routeFastPass then prev = R.routeFastPass.prev end
	local replan = R.routeReplan
	R.routeReplan = nil
	local route = { stops = {}, elsewhere = {}, later = {}, built = GetTime() }
	R.route = route
	if not here then return Nowhere(route) end
	route.zone, route.map, route.area = here.zone, here.map, here.area
	-- Arrived in the zone the player chose: the choice is done, the route plans its quests.
	RT.LoadAim()
	if R.routeAim and R.routeAim == here.area then RT.SetAim(nil) end
	-- Left a zone done for the zone it suggested (the player, 2026-11-29: "the chosen destination stays
	-- locked in"; the suggestion had changed on the way, Desolace to Hillsbrad): that zone is where you're
	-- going, as if chosen, until you arrive (another choice, or Quest here instead, ends it).
	local nxt = RT.GetNext()
	if nxt and not R.routeAim and here.area ~= nxt.from then
		RT.SetNext(nil)
		if here.area ~= nxt.to then RT.SetAim(nxt.to, nxt.from, true) end
	end
	-- Following a plan: in one of its zones, that's noted (its "at"); stepped out into a zone that isn't
	-- one of them, the zone it was at is where you're going, as if chosen (the player, 2026-12-01: in
	-- Stranglethorn, a few steps back into Duskwood and the route planned Duskwood). Quest here instead
	-- ends the plan.
	local trip = RT.Following()
	if trip and not R.routeAim and not RT.GetNext() then
		local k
		for i, a in ipairs(trip.areas) do if a == here.area then k = i end end
		if k then trip.at = k
		elseif tonumber(trip.at) and trip.areas[trip.at] then RT.SetAim(trip.areas[trip.at], nil, true) end
	end
	local Q = L()
	route.db = Q ~= nil
	local level = Level()
	local log = ReadLog()
	local timed = RT.Timers()
	route.timed = timed
	R.routeLogState = RT.LogState()
	R.routeLog = {}
	for id in pairs(log) do R.routeLog[id] = true end
	local raw = {}
	local chains = {}
	-- extra: { buy = item name, from = vendor } for an item to buy.
	local function Goal(kind, id, title, to, extra)
		local g = { kind = kind, q = id, title = title, to = to }
		for k, v in pairs(extra or {}) do g[k] = v end
		-- A class quest (the player, 2026-11-20): what it opens is worth more than its XP.
		if Q and id and id > 0 and (tonumber((Try(Q.Quest.requiredClasses, id))) or 0) > 0 then g.class = true end
		return g
	end
	-- The quests turned in on this route (a follow-up of one can be planned: picked up after it).
	local turnsHere = {}
	local fast = RT.FastOn() and RT.FastState(here.area, replan and not R.routeFastPass) or nil
	local function Place(kind, id, title, spot, to, extra)
		if fast and id and fast.drop[id] then return end
		local g = Goal(kind, id, title, to, extra)
		g.sx, g.sy = spot.x, spot.y -- its own spot, kept when its stop is joined to a nearby one
		raw[#raw + 1] = { x = spot.x, y = spot.y, map = spot.map, zoneName = spot.zoneName, goals = { g } }
		if kind == "turnin" then turnsHere[id] = true end
	end
	-- after[id] = { the quests on this route it opens after }: a follow-up, planned. planned: the
	-- quests a detour already placed.
	local after, planned = {}, {}
	-- What's left in another zone, by its name; "" for what Spellmind can't place at all.
	local function Elsewhere(zoneName, kind, id, title, to, extra)
		local key = zoneName or ""
		route.elsewhere[key] = route.elsewhere[key] or {}
		table.insert(route.elsewhere[key], Goal(kind, id, title, to, extra))
	end
	local function AreaName(area)
		local M = rawget(_G, "C_Map")
		local n = area and M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, area) or nil
		return type(n) == "string" and n ~= "" and n or nil
	end
	-- The game's own spot for a quest in the log on this map (its map marker), as a fallback.
	local function GameSpot(id)
		for _, q in ipairs(Try(C_QuestLog.GetQuestsOnMap, here.map) or {}) do
			if type(q) == "table" and q.questID == id and type(q.x) == "number" and type(q.y) == "number" then
				return { x = q.x * 100, y = q.y * 100 }
			end
		end
	end
	-- A detour (the player, 2026-11-19): a quest of this zone handed in somewhere else, whose follow-ups
	-- are done here again, goes there and back when the turn-in and what it opens pay for the trip as
	-- well as the best other zone would. Otherwise it waits under Elsewhere.
	local function Detour(id, title, fin)
		if not Q or not here.area or type(fin) ~= "table" or not fin.zone or fin.zone == here.area then return false end
		local follow = RT.FollowUps(id)
		if #follow == 0 then return false end
		local finAt = RT.TurnIn(Q, id, fin.zone)
		local finMap = DG().MapForArea(fin.zone)
		if not finAt or not finAt.spot or not finMap then return false end
		local ctx = DG().Context(Q)
		local function Has(x) return log[x] ~= nil end
		local cands = {}
		for _, f in ipairs(follow) do
			if not log[f] and not Done(f) and not RT.Hidden(f) and not RT.NotOffered(f) and DG().Fits(Q, f, ctx, Has) then
				local req = tonumber((Try(Q.Quest.requiredLevel, f))) or 1
				local ql = tonumber((Try(Q.Quest.questLevel, f))) or req
				if req <= level and ql >= level - RT.BELOW and ql <= level + RT.Above() then
					local center = RT.Area(RT.ObjectiveSpots(Q, f, here.area))
					local _, _, gspot = DG().Giver(Q, f)
					if center and gspot then
						cands[#cands + 1] = { id = f, title = DG().Name(Q, f) or ("quest " .. f), level = ql, center = center, giver = gspot, fin = RT.TurnIn(Q, f, here.area) }
					end
				end
			end
		end
		if #cands == 0 then return false end
		-- Worth the way there and back?
		local me = RT.PlayerWorld()
		local there = RT.World(finMap, finAt.spot.x, finAt.spot.y)
		local way = me and there and RT.Travel(me, there, RT.Speed())
		if not way then return false end
		local value = 1 + #cands
		if value / (2 * way.minutes + value * RT.QuestMinutes()) < RT.DetourBar() then return false end
		local zname = AreaName(fin.zone)
		Place("turnin", id, title, { x = finAt.spot.x, y = finAt.spot.y, map = finMap, zoneName = zname }, fin.name)
		for _, c in ipairs(cands) do
			local gMap = c.giver.zone ~= here.area and DG().MapForArea(c.giver.zone) or nil
			if c.giver.zone == here.area or gMap then
				planned[c.id] = true
				Place("pickup", c.id, c.title, { x = c.giver.x, y = c.giver.y, map = gMap, zoneName = gMap and AreaName(c.giver.zone) or nil },
					c.giver.name, { fromID = c.giver.npc, level = c.level })
				Place("do", c.id, c.title, c.center, nil, AreaOf(c.center))
				if c.fin and c.fin.spot then Place("turnin", c.id, c.title, c.fin.spot, c.fin.name) end
				chains[#chains + 1] = { id, c.id }
				after[c.id] = { id }
			end
		end
		route.detours = (route.detours or 0) + 1
		return true
	end

	-- The log's quests: what's left of each, here or elsewhere.
	for id, q in pairs(log) do
		local title = q.title or ("quest " .. id)
		local qlevel = (Q and tonumber((Try(Q.Quest.questLevel, id)))) or q.level or level
		-- Above the level: for later, unless it's done and only the turn-in is left (free XP at any level).
		local dungeon = RT.DungeonOf(id)
		local function InRun(what)
			route.runs = route.runs or {}
			if not route.runs[dungeon] then route.runs[dungeon] = {}; route.runOrder = route.runOrder or {}; table.insert(route.runOrder, dungeon) end
			table.insert(route.runs[dungeon], { q = id, title = what })
		end
		if dungeon and not Complete(id) then
			-- Done in a run, not out here: said under Elsewhere, its turn-in on the route once it's complete.
			InRun(title)
		elseif qlevel > level + RT.Above(true) and not Complete(id) then
			route.later[#route.later + 1] = title
		else
			local complete = Complete(id)
			local fin = Q and here.area and RT.TurnIn(Q, id, here.area) or nil
			local doHere = false
			local steps = (not complete) and Q and here.area and RT.ItemSteps(Q, id, here.area, RT.PlayerWorld()) or nil
			if steps then
				-- Each item its own step (the player, 2026-11-20); the turn-in waits for any got elsewhere.
				local away = false
				for _, st in ipairs(steps) do
					if st.spot then Place("do", id, title, st.spot, nil, st.extra)
					elseif not RT.ItemHad(id, st.item) then
						-- Only what's still to get (the player, 2026-11-30: "No known spot" for an item in the bags).
						Elsewhere(st.zone and AreaName(st.zone), "do", id, title, nil, st.extra)
						away = true
					end
				end
				doHere = not away
			elseif not complete then
				local center = Q and here.area and RT.Area(RT.ObjectiveSpots(Q, id, here.area)) or nil
				center = center or GameSpot(id)
				-- The game's own marker, Questie knowing no spot (the player, 2026-11-20: Trying Times had a dot and no
				-- circle): the objective is about there, so a circle around it, as wide as RT.GAME_AREA.
				if center and not center.rx then center.rx, center.ry = RT.GAME_AREA, RT.GAME_AREA end
				if center then
					Place("do", id, title, center, nil, AreaOf(center)); doHere = true
				else
					-- An item nothing here drops: bought here, or got elsewhere.
					local v = Q and here.area and RT.Vendor(Q, id, here.area) or nil
					if v and v.spot then
						Place("do", id, title, v.spot, nil, { buy = v.item, buyID = v.itemID, from = v.name, fromID = v.npc, empty = v.empty }); doHere = true
					elseif v then
						Elsewhere(AreaName(v.zone), "do", id, title, nil, { buy = v.item, buyID = v.itemID, from = v.name, fromID = v.npc, empty = v.empty })
					else
						-- Done in another zone (the player, 2026-11-28: Worgen in the Woods, in Duskwood, was "No known
						-- spot" from the Wetlands): that zone, where its objectives are, else Questie's zone for it.
						local z = Q and RT.ObjectiveZone(Q, id)
						if not z or z == here.area then
							local zs = Q and tonumber((Try(Q.Quest.zoneOrSort, id)))
							z = zs and zs > 0 and zs or nil
						end
						if timed[id] and (not z or z == here.area) then
							-- On a clock with no spot known (the player, 2026-12-27: Helping Hands, "Go with
							-- Hurley to save Curly"): done where the player is, now, and its turn-in on the route.
							local said = Q and Try(Q.Quest.objectivesText, id)
							said = type(said) == "table" and type(said[1]) == "string" and said[1]:gsub("%.%s*$", "") or nil
							Place("do", id, title, { x = here.x, y = here.y }, nil, { here = true, said = said ~= "" and said or nil })
							doHere = true
						else
							Elsewhere(z and z ~= here.area and AreaName(z) or nil, "do", id, title)
						end
					end
				end
			end
			-- Its turn-in: on the route once the quest is complete, or once its objectives are on it too
			-- (the player, 2026-11-19: a turn-in came up as the step before the item it needed).
			if complete or doHere then
				if fin and fin.spot then Place("turnin", id, title, fin.spot, fin.name)
				elseif complete then
					-- The game's marker, unless Questie says who takes it back is in another zone (the player,
					-- 2026-11-27: For Further Study, to Historian Karnik in Ironforge, had its marker on the Wetlands
					-- map, at Ironforge's spot under the mountains at its edge: step 1, 953 yd over them).
					-- A taker Questie has in a dungeon is in it, not away.
					local finIn = fin and fin.zone and DG().DungeonAt and DG().DungeonAt(fin.zone)
					local away = fin and fin.zone and not finIn and tonumber(fin.zone) ~= tonumber(here.area)
					if dungeon and not away then
						-- A dungeon's quest (the player, 2026-11-28: Songblade Search's marker was Excavation Site:
						-- Wetlands' way in, its taker unknown to Questie): the game marks the way in for one taken back
						-- inside, and the taker's spot for one taken back outside (the review: The Secret Prison, Alcaz
						-- Prison's, taken back outside, its taker unknown to Questie). Looked for on this map, then on
						-- the way in's.
						local door = RT.Entrance(dungeon)
						local mk, mkMap = GameSpot(id), here.map
						if not mk and door and door.map ~= here.map then mk, mkMap = RT.MarkerOn(door.map, id), door.map end
						local atDoor = mk and door and door.map == mkMap and math.abs(mk.x - door.x) <= RT.DOOR_NEAR and math.abs(mk.y - door.y) <= RT.DOOR_NEAR
						if mk and not atDoor then
							Place("turnin", id, title, { x = mk.x, y = mk.y, map = mkMap ~= here.map and mkMap or nil, zoneName = mkMap ~= here.map and door and door.zoneName or nil }, fin and fin.name)
						elseif atDoor or finIn or (fin and not fin.zone) then
							InRun("turn in " .. title)
						else
							Elsewhere(nil, "turnin", id, title, fin and fin.name)
						end
					else
						-- The game's marker, unless Questie says who takes it back is in another zone.
						local spot = not away and GameSpot(id) or nil
						if spot then Place("turnin", id, title, spot, fin and fin.name)
						elseif not Detour(id, title, fin) then Elsewhere(fin and AreaName(fin.zone), "turnin", id, title, fin and fin.name) end
					end
				elseif fin and not Detour(id, title, fin) then Elsewhere(AreaName(fin.zone), "turnin", id, title, fin.name) end
			end
		end
	end
	-- This zone's quests to pick up (QuestieDB): for this character, open now, at its level, given here,
	-- with their objectives here too (or none), so a pick up never sends the player away.
	local index = Q and here.area and DG().Index(function() RT.Dirty() end)
	R.routeAskedNow = 0
	if index and index[here.area] then
		local ctx = DG().Context(Q)
		local function Has(id) return log[id] ~= nil end
		local taken, forLater = {}, {}
		-- Open now, or once the quests it needs are turned in on this route.
		local function Opens(id)
			local miss = DG().Missing(id)
			if #miss == 0 then return true end
			for _, p in ipairs(miss) do if not turnsHere[p] then return false end end
			return true, miss
		end
		for pass = 1, RT.CHAIN_PASSES do
		local added = false
		for _, id in ipairs(index[here.area]) do
			local open, needs = false, nil
			if not taken[id] and not planned[id] and not log[id] and not Done(id) then open, needs = Opens(id) end
			if open and not RT.Hidden(id) and not RT.NotOffered(id) and DG().Fits(Q, id, ctx, Has) and RT.Known(id) then
				local req = tonumber((Try(Q.Quest.requiredLevel, id))) or 1
				local ql = tonumber((Try(Q.Quest.questLevel, id))) or req
				local later = ql > level + RT.Above()
				if req <= level and ql >= level - RT.BELOW and ql <= level + RT.Above() + RT.LATER_ABOVE then
					local _, friendly, spot = DG().Giver(Q, id)
					local mine = not friendly or not ctx.faction or tostring(friendly):find(ctx.faction == "Alliance" and "A" or "H", 1, true)
					if later and mine and spot and spot.zone == here.area then
						taken[id] = true
						forLater[#forLater + 1] = { id = id, title = DG().Name(Q, id) or ("quest " .. id), spot = spot, needs = needs, level = ql }
					elseif mine and spot and spot.zone == here.area then
						local title = DG().Name(Q, id) or ("quest " .. id)
						local center = RT.Area(RT.ObjectiveSpots(Q, id, here.area))
						local fin = RT.TurnIn(Q, id, here.area)
						-- Its objectives have to be doable here (mobs, objects, a vendor), or it has none.
						local hasObjectives = RT.HasObjectives(Q, id)
						local v = hasObjectives and not center and RT.Vendor(Q, id, here.area) or nil
						local doable = center or (v and v.spot) or nil
						if (hasObjectives and doable) or (not hasObjectives and fin and fin.spot) then
							taken[id], added = true, true
							spot = RT.Patrol(Q, spot, here.area, { x = here.x, y = here.y })
							Place("pickup", id, title, spot, spot.patrol and (spot.name .. ", on patrol") or spot.name, { fromID = spot.npc, level = ql })
							if center then Place("do", id, title, center, nil, AreaOf(center))
							elseif v and v.spot then Place("do", id, title, v.spot, nil, { buy = v.item, buyID = v.itemID, from = v.name, fromID = v.npc, empty = v.empty }) end
							if fin and fin.spot then Place("turnin", id, title, fin.spot, fin.name) end
							local pre = Try(Q.Quest.preQuestSingle, id)
							if type(pre) == "table" and pre[1] then chains[#chains + 1] = { pre[1], id } end
							for _, p in ipairs(needs or {}) do
								chains[#chains + 1] = { p, id }
								after[id] = after[id] or {}
								table.insert(after[id], p)
							end
						end
					end
				end
			end
		end
		if not added then break end
		end
		-- For later: only where the route already goes, or where the player stands (the player, 2026-11-19:
		-- at Calor, the rest of the route at Sven's camp); no detour for a quest not done now.
		for _, p in ipairs(forLater) do
			local near = RT.Yards({ x = here.x, y = here.y }, p.spot, here) <= RT.GROUP_YARDS
			for _, r in ipairs(raw) do
				if RT.Yards(r, p.spot, here) <= RT.GROUP_YARDS then near = true; break end
			end
			if near then
				local ps = RT.Patrol(Q, p.spot, here.area, { x = here.x, y = here.y })
				Place("pickup", p.id, p.title, ps, ps.patrol and (ps.name .. ", on patrol") or ps.name, { fromID = ps.npc, later = true, level = p.level })
				for _, q in ipairs(p.needs or {}) do
					chains[#chains + 1] = { q, p.id }
					after[p.id] = after[p.id] or {}
					table.insert(after[p.id], q)
				end
			end
		end
	end
	-- Why each of this zone's quests isn't on the route (the player, 2026-11-29: "about 5 quests here
	-- around level 33, curious as to why those were all skipped"): worked out when asked (RT.NotHere),
	-- what it needs kept.
	if index and index[here.area] then
		local placedQ = {}
		for _, r in ipairs(raw) do for _, g in ipairs(r.goals) do placedQ[g.q] = true end end
		route.whyNot = { turnsHere = turnsHere, placed = placedQ, fast = fast, planned = planned, log = log }
	end
	route.after = after
	-- Goals already done never show (a quest completed since the log was read, a pick up taken).
	local keep = {}
	for _, s in ipairs(raw) do if not RT.StopDone(s) then keep[#keep + 1] = s end end
	-- Close ones are one stop, unless that leaves no order that keeps the rules (a quest's pick up and
	-- turn in at one giver, its objectives elsewhere: two visits, not one).
	local rules = RT.Rules(keep, chains)
	local stops, stopOf = {}, {}
	-- Where you stand, a quest ready to hand in isn't joined to a stop that waits (a turn-in still to be
	-- earned): it's done now, not after the other's objectives (the player, 2026-11-30: hearthed to
	-- Southshore beside it, and it was step 2, after the shore). Away from it, one stop is one visit.
	local standing = { x = here.x, y = here.y }
	local function Ready(st)
		if RT.Yards(st, standing, here) > RT.GROUP_YARDS then return false end
		for _, g in ipairs(st.goals) do if g.kind == "turnin" and Complete(g.q) then return true end end
	end
	local function Waits(st) for _, g in ipairs(st.goals) do if g.kind == "turnin" and not Complete(g.q) then return true end end end
	-- A kill or collect objective over an area is a step of its own, never joined to pick ups and
	-- turn-ins at someone (the player, 2026-12-01: Nesingwary's camp was one step of eight: pick ups, ten
	-- tigers to kill, the turn-in and the next pick up).
	local function Roams(st) for _, g in ipairs(st.goals) do if g.kind == "do" and g.rx then return true end end end
	local function AtSomeone(st) for _, g in ipairs(st.goals) do if g.kind == "pickup" or g.kind == "turnin" then return true end end end
	-- Done where the player is (a timed quest with no spot known): a step of its own.
	local function Anywhere(st) for _, g in ipairs(st.goals) do if g.here then return true end end end
	-- A timed quest's stop comes first (RT.TimedFirst): never joined to one that waits on other steps
	-- (another quest's turn-in still to earn, objectives), which would hold it back.
	local function Timed(st) for _, g in ipairs(st.goals) do if timed[g.q] then return true end end end
	local function Holds(st)
		for _, g in ipairs(st.goals) do
			if not timed[g.q] and (g.kind == "do" or (g.kind == "turnin" and not Complete(g.q))) then return true end
		end
	end
	local function HeldBack(a, b) return Timed(a) and Holds(b) end
	for _, s in ipairs(keep) do
		local joined
		for _, t in ipairs(stops) do
			if RT.Yards(s, t, here) <= RT.GROUP_YARDS and not Anywhere(s) and not Anywhere(t) and not HeldBack(s, t) and not HeldBack(t, s)
				and not ((Ready(s) and Waits(t)) or (Waits(s) and Ready(t)))
				and not ((Roams(s) and AtSomeone(t)) or (AtSomeone(s) and Roams(t))) then
				for _, g in ipairs(s.goals) do stopOf[RT.GoalKey(g)] = t end
				if RT.Orderable(stops, rules, stopOf) then joined = t; break end
			end
		end
		if joined then
			for _, g in ipairs(s.goals) do joined.goals[#joined.goals + 1] = g end
		else
			stops[#stops + 1] = s
			for _, g in ipairs(s.goals) do stopOf[RT.GoalKey(g)] = s end
		end
	end
	-- In a stop: turn-ins first (one may open the next quest), then pick ups, then objectives; a quest
	-- picked up and finished in the same stop keeps its own order.
	local function Base(g, st)
		if g.kind == "turnin" then
			for _, h in ipairs(st.goals) do if h.q == g.q and h.kind ~= "turnin" then return 4 end end
			return 0
		end
		return RANK[g.kind]
	end
	-- How far down a chain a quest is in this stop: 0, or 1 + its opener's when that's turned in here.
	local function Depth(q, st, n)
		n = n or 0
		if n > RT.CHAIN_PASSES then return n end
		for _, p in ipairs(after[q] or {}) do
			for _, h in ipairs(st.goals) do
				if h.kind == "turnin" and h.q == p then return 1 + Depth(p, st, n + 1) end
			end
		end
		return 0
	end
	local function Rank(g, st) return Depth(g.q, st) * 10 + Base(g, st) end
	for _, s in ipairs(stops) do
		table.sort(s.goals, function(a, b) return Rank(a, s) < Rank(b, s) end)
		-- A stop's key: its goals, so a skip outlives a rebuild that keeps the stop.
		local keys = {}
		for _, g in ipairs(s.goals) do keys[#keys + 1] = RT.GoalKey(g) end
		s.key = table.concat(keys, ",")
	end
	while #stops > RT.STOPS_MAX do table.remove(stops) end
	rules = RT.Rules(stops, chains)
	local start = { x = here.x, y = here.y }
	-- The plan kept as you quest (the player, 2026-11-20: six steps done quickly in the Wetlands, and the
	-- whole order had changed, made again from wherever they stood each time): the steps still to do in
	-- the order they had, each new one where it adds least. Made again on Rebuild, in another zone or
	-- mode, or when more is new than kept.
	local keptOrder = not replan and prev and not prev.nowhere and not prev.prep and not prev.classLine
		and prev.area == here.area and RT.KeptOrder(prev, stops, start, here, rules) or nil
	-- Just finished the step that was next (the player, 2026-11-20: "should that be automatic?"): the
	-- steps after the new next one made again when that saves a lot (the next one stays: the arrow
	-- doesn't switch under the player), and said on the button. A switch on the Route tab.
	if keptOrder and RT.AutoReplanOn() and R.routeCurKey then
		local was
		for _, s in ipairs(prev.stops or {}) do if s.key == R.routeCurKey then was = s end end
		if was and RT.StopDone(was) then
			local cur
			for _, s in ipairs(keptOrder) do if not RT.Skipped(s) then cur = s; break end end
			if cur then
				local rest, placedBefore = {}, {}
				for _, s in ipairs(keptOrder) do if s ~= cur then rest[#rest + 1] = s end end
				for _, g in ipairs(cur.goals) do placedBefore[RT.GoalKey(g)] = true end
				local anchored = { cur }
				for _, s in ipairs(RT.Order(rest, { x = cur.x, y = cur.y, map = cur.map }, here, rules, nil, placedBefore)) do anchored[#anchored + 1] = s end
				local gain = RT.Length(keptOrder, start, here) - RT.Length(anchored, start, here)
				if gain >= RT.AUTO_YARDS and RT.Keeps(anchored, rules) then
					keptOrder = anchored
					R.rebuildNote = "Re-planned: " .. RT.Thousands(math.floor(gain / 100 + 0.5) * 100) .. " yd shorter"
					R.rebuildNoteUntil = GetTime() + RT.AUTO_NOTE
				end
			end
		end
	end
	if keptOrder then
		route.stops, route.kept = keptOrder, true
		-- A shorter plan from here (the player, 2026-11-20: the kept order was 1,300 yards longer than
		-- a fresh one): said on Rebuild, never taken by itself.
		local fresh = RT.Order(stops, start, here, rules)
		local saves = RT.Length(keptOrder, start, here) - RT.Length(fresh, start, here)
		route.shorter = saves >= RT.SHORTER_YARDS and math.floor(saves / 100 + 0.5) * 100 or nil
		route.xp, route.low, route.ups, route.kxp, route.worth = RT.Worth(route.stops, start, here, level)
		route.hard, route.late = RT.Hard(route.stops, level, log, route.low)
		route.stops = RT.HardLast(route.stops, route.hard, here, rules)
		RT.PlaceObjectives(route.stops, start, here)
	else
	route.stops = RT.Order(stops, start, here, rules)
	-- XP for the walk (the player, 2026-11-19): a quest far below the route's XP a minute that costs a
	-- real detour is marked "worth skipping?", and its stops come later (the order again, those stops'
	-- way dearer), so the ones worth more come first. Nothing is dropped: Skip is the player's.
	route.xp, route.low, route.ups, route.kxp, route.worth = RT.Worth(route.stops, start, here, level)
	route.hard, route.late = RT.Hard(route.stops, level, log, route.low)
	if next(route.late) then
		local function Cost(a, b, h)
			local d = RT.Yards(a, b, h)
			if b.goals and RT.StopLow(b, route.late) then d = d * RT.LOW_LATER end
			return d
		end
		route.stops = RT.Order(stops, start, here, rules, Cost)
	end
	-- Each objective where it's least out of the way, then the order again (twice at most).
	local lowCost = next(route.late) and function(a, b, h)
		local d = RT.Yards(a, b, h)
		if b.goals and RT.StopLow(b, route.late) then d = d * RT.LOW_LATER end
		return d
	end or nil
	for _ = 1, RT.PLACE_PASSES do
		if not RT.PlaceObjectives(route.stops, start, here, lowCost) then break end
		route.stops = RT.Order(stops, start, here, rules, lowCost)
	end
	route.stops = RT.HardLast(route.stops, route.hard, here, rules)
	end
	-- Where you stand: a stop done on the spot (pick ups, quests ready to hand in) comes first, when no
	-- rule holds it (the player, 2026-11-30: at the giver in Southshore, its turn-in was put after the
	-- shore, a tie in where it added least). A stop with objectives keeps its place.
	local function OnTheSpot(st)
		for _, g in ipairs(st.goals) do
			if not RT.GoalDone(g) and not (g.kind == "pickup" or (g.kind == "turnin" and Complete(g.q))) then return false end
		end
		return true
	end
	do
		local standing = { x = here.x, y = here.y }
		for i, st in ipairs(route.stops) do
			if not RT.StopDone(st) and not RT.Skipped(st) and not st.map and OnTheSpot(st) and RT.Yards(st, standing, here) <= RT.GROUP_YARDS then
				if i > 1 then
					local trial = { st }
					for j, o in ipairs(route.stops) do if j ~= i then trial[#trial + 1] = o end end
					if RT.Keeps(trial, rules) then route.stops = trial end
				end
				break
			end
		end
	end
	-- A quest on a clock comes before everything else, its turn-in too.
	route.stops = RT.TimedFirst(route.stops, timed, rules)
	route.rules = rules
	-- Nothing left here but pick ups for later (quests a few levels up, picked up where the route goes):
	-- done here, and they're named under Elsewhere (the player, 2026-12-01: sent to Refuge Pointe for
	-- Worth Its Weight in Gold [36] at 32, the last step, then on to the next zone for good).
	do
		local left, onlyLater = false, true
		for _, st in ipairs(route.stops) do
			for _, g in ipairs(st.goals) do
				if not RT.GoalDone(g) and not RT.GoalOff(g) then
					left = true
					if not g.later then onlyLater = false end
				end
			end
		end
		if left and onlyLater then
			route.laterPickups = {}
			for _, st in ipairs(route.stops) do
				for _, g in ipairs(st.goals) do if g.later and not RT.GoalDone(g) then route.laterPickups[#route.laterPickups + 1] = g.title end end
			end
			route.stops = {}
		end
	end
	-- Fastest leveling: what's new and slow is left out, and the route made again without it.
	if fast and not R.routeFastPass then
		local drop = RT.FastDrops(route, route.worth, fast)
		if next(drop) then
			for q, t in pairs(drop) do fast.drop[q] = t end
			R.routeFastPass = { prev = prev }
			R.routeReplan = replan
			local ok, again = pcall(RT.Build)
			R.routeFastPass = nil
			if ok then return again end
			R.route = route
		end
	end
	R.routeCurKey = nil
	for _, s in ipairs(route.stops) do if not RT.Skipped(s) then R.routeCurKey = s.key; break end end
	-- What the order was made from, for /sm route why.
	route.start, route.here, route.cost = start, here, route.late and next(route.late) and function(a, b, h)
		local d = RT.Yards(a, b, h)
		if b.goals and RT.StopLow(b, route.late) then d = d * RT.LOW_LATER end
		return d
	end or nil
	if Q then route.where = RT.Zones(true) end
	-- Done here: the zone suggested next, noted for when you leave (above).
	if not R.routeAim then
		local open = false
		for _, s in ipairs(route.stops) do if not RT.StopDone(s) and not RT.Skipped(s) then open = true; break end end
		local first = not open and (RT.FinishZone(route) or RT.WhereLines(route)[1]) or nil
		-- Following a trip: its next zone, and done with its last.
		local t = RT.Following()
		local k
		for i, a in ipairs(t and t.areas or {}) do if a == here.area then k = i end end
		if not open and k then
			local to = t.areas[k + 1]
			-- Its next zone is now the one it's at: wandered off on the way, that's where you're going.
			if to then first = { area = to }; t.at = k + 1 else RT.StopTrip() end
		end
		RT.SetNext(first and { from = here.area, to = first.area } or nil)
	end
	route.trip = RT.Trip(route)
	route.dungeons = RT.DungeonPicks()
	return route
end

-- Where to do an objective (the player, 2026-11-19, Wetlands: Young Crocolisk Skins went to the busiest
-- group of crocolisks across the zone, 1533 yards out of the way, with a group of 13 by the murlocs
-- the step before): once the order is made, each step that's one quest's objectives alone takes the
-- group of its spawns that's the least out of the way between the steps around it, of the groups at
-- least RT.ALT_SHARE the size of the busiest (and RT.ALT_MIN spawns). True when one moved.
RT.ALT_SHARE, RT.ALT_MIN = 0.4, 4
RT.PLACE_PASSES = 2
function RT.PlaceObjectives(order, start, here, cost)
	local Q = L()
	if not Q or not here or not here.area then return false end
	cost = cost or RT.Yards
	local moved = false
	for i, st in ipairs(order) do
		local q
		for _, g in ipairs(st.goals) do
			if g.kind ~= "do" or (q and g.q ~= q) or g.buy then q = false; break end
			q = g.q
		end
		if q and not st.map then
			local groups = RT.SpawnGroups(RT.ObjectiveSpots(Q, q, here.area))
			if #groups > 1 then
				local prev, nxt = order[i - 1] or start, order[i + 1]
				local function Way(p) return cost(prev, p, here) + (nxt and cost(p, nxt, here) or 0) end
				local least = math.max(RT.ALT_MIN, groups[1].n * RT.ALT_SHARE)
				local best, bestWay = nil, Way(st)
				for _, gr in ipairs(groups) do
					if gr.n >= least then
						local w = Way({ x = gr.x, y = gr.y, goals = st.goals })
						if w < bestWay - 1 then best, bestWay = gr, w end
					end
				end
				if best then
					st.x, st.y = best.x, best.y
					for _, g in ipairs(st.goals) do g.ax, g.ay, g.rx, g.ry, g.sx, g.sy = best.x, best.y, best.rx, best.ry, best.x, best.y end
					moved = true
				end
			end
		end
	end
	return moved
end

-- The last route's order for this build's stops: each stop at the place of its goal that came first
-- there; a new stop (a goal the last route didn't have: a pick up, a follow-up, a quest taken on the
-- way) where it adds the least way and keeps the rules. nil when the order should be made again: more
-- new stops than kept ones, none kept, or the kept order breaking a rule.
RT.SHORTER_YARDS = 800 -- a fresh plan at least this much shorter is offered on Rebuild
RT.REBUILD_NOTE = 3 -- seconds Rebuild says what it did
RT.AUTO_YARDS = 1500 -- a step finished: the steps after the next one made again when that saves this much
RT.AUTO_NOTE = 6 -- seconds the button says it did

-- Rebuild: made again from here, and it says what came of it (the player, 2026-11-20: when the order
-- was already the best one, the click seemed to do nothing).
local function Order()
	local o = {}
	for _, s in ipairs(R.route and R.route.stops or {}) do
		if not RT.StopDone(s) and not RT.Skipped(s) then o[#o + 1] = s.key end
	end
	return table.concat(o, "|")
end
function RT.Replan()
	local before = Order()
	R.routeReplan = true
	RT.Build()
	local same = Order() == before
	R.rebuildNote = same and "Already the best order" or "Re-planned from here"
	R.rebuildNoteUntil = GetTime() + RT.REBUILD_NOTE
	RT.Draw()
	C_Timer.After(RT.REBUILD_NOTE + 0.1, function() if RT.Shown() then RT.Draw() end end)
	return same
end
function RT.KeptOrder(prev, stops, start, here, rules, cost)
	cost = cost or RT.Yards
	local rank = {}
	for i, s in ipairs(prev.stops or {}) do
		for _, g in ipairs(s.goals or {}) do
			local k = RT.GoalKey(g)
			if not rank[k] then rank[k] = i end
		end
	end
	local kept, new = {}, {}
	for _, s in ipairs(stops) do
		local r
		for _, g in ipairs(s.goals) do
			local k = rank[RT.GoalKey(g)]
			if k and (not r or k < r) then r = k end
		end
		if r then kept[#kept + 1] = { s = s, r = r } else new[#new + 1] = s end
	end
	if #kept == 0 or #new > #kept then return nil end
	table.sort(kept, function(a, b) if a.r ~= b.r then return a.r < b.r end return (a.s.key or "") < (b.s.key or "") end)
	local order = {}
	for _, k in ipairs(kept) do order[#order + 1] = k.s end
	if not RT.Keeps(order, rules) then return nil end
	for _, s in ipairs(new) do
		local best, bestAdd
		for p = 1, #order + 1 do
			local before, after = order[p - 1] or start, order[p]
			local add = cost(before, s, here) + (after and (cost(s, after, here) - cost(before, after, here)) or 0)
			if not bestAdd or add < bestAdd then
				table.insert(order, p, s)
				if RT.Keeps(order, rules) then best, bestAdd = p, add end
				table.remove(order, p)
			end
		end
		table.insert(order, best or (#order + 1), s)
	end
	if not RT.Keeps(order, rules) then return nil end
	return order
end

-- A quest's XP: the quest log's reward when it's there, else QuestieDB's (the player, 2026-11-28: XP an
-- hour, stage 1), else an estimate by its level; the last two reduced as the game reduces quests far
-- below the character (by 20% a level past five, down to a tenth). Second: whether it's known.
RT.XP_BASE, RT.XP_PER_LEVEL = 100, 70
function RT.QuestXP(id, level, qlevel)
	local xp = tonumber((Try(rawget(_G, "GetQuestLogRewardXP"), id)))
	if xp and xp > 0 then return xp, true end
	local qxp, qlv = DG() and DG().QuestieXP and DG().QuestieXP(id)
	local ql = tonumber(qlevel) or qlv or level
	local diff = level - ql
	local share = diff <= 5 and 1 or math.max(0.1, 1 - 0.2 * (diff - 5))
	if qxp then return math.floor(qxp * share + 0.5), true end
	return math.floor((RT.XP_BASE + RT.XP_PER_LEVEL * ql) * share), false
end

-- A mob's XP for the character, as Classic gives it: 45 + 5 a level at the character's own level, 5% more
-- a level above (four at most), less below by the zero-difference band, none once it's grey; twice for an
-- elite.
local function GreyLevel(l)
	if l <= 5 then return 0 end
	if l <= 39 then return l - math.floor(l / 10) - 5 end
	if l <= 59 then return l - math.floor(l / 5) - 1 end
	return l - 9
end
local function ZeroDiff(l)
	if l < 8 then return 5 elseif l < 10 then return 6 elseif l < 12 then return 7 elseif l < 16 then return 8
	elseif l < 20 then return 9 elseif l < 30 then return 11 elseif l < 40 then return 12 elseif l < 45 then return 13
	elseif l < 50 then return 14 elseif l < 55 then return 15 elseif l < 60 then return 16 end
	return 17
end
function RT.MobXP(mob, level, elite)
	mob, level = tonumber(mob), tonumber(level)
	if not mob or not level or mob <= GreyLevel(level) then return 0 end
	local base, d = 45 + 5 * level, mob - level
	local xp = d >= 0 and base * (1 + 0.05 * math.min(d, 4)) or base * (1 - (-d) / ZeroDiff(level))
	return math.max(0, math.floor(xp * (elite and 2 or 1)))
end

-- The kills a quest asks: in the log, what's left of its objectives (an item takes RT.DROP_KILLS kills);
-- else a guess per objective. With the mobs' levels (QuestieDB's), the kill XP: { xp, kills }.
RT.KILL_GUESS, RT.DROP_GUESS, RT.DROP_KILLS = 8, 6, 1.5
RT.KILL_SECONDS = 20 -- a kill's time, on average: finding it, the fight, looting (the player, 2026-11-28: XP an hour)
RT.killFacts = {}
function RT.KillXP(Q, id, level, inLog)
	if not Q or not id or id <= 0 then return 0, 0 end
	-- The mobs and the guess, once a session: { levels (average of each mob), elite share, guess }.
	local f = RT.killFacts[id]
	if not f then
		f = { lv = 0, n = 0, elite = 0, guess = 0 }
		local o = Try(Q.Quest.objectives, id)
		local N, I = Q.Npc, Q.Item
		local function Mob(npc)
			local lo, hi = N and tonumber((Try(N.minLevel, npc))), N and tonumber((Try(N.maxLevel, npc)))
			lo = lo or hi; hi = hi or lo
			if lo and lo > 0 then
				f.lv, f.n = f.lv + (lo + hi) / 2, f.n + 1
				local rank = N and tonumber((Try(N.rank, npc))) or 0
				if rank == 1 or rank == 2 then f.elite = f.elite + 1 end
				return true
			end
		end
		if type(o) == "table" then
			for _, c in ipairs(type(o[1]) == "table" and o[1] or {}) do
				if type(c) == "table" and Mob(c[1]) then f.guess = f.guess + RT.KILL_GUESS end
			end
			for _, c in ipairs(type(o[3]) == "table" and o[3] or {}) do
				local any = false
				for _, npc in ipairs(type(c) == "table" and I and type(I.npcDrops) == "function" and Try(I.npcDrops, c[1]) or {}) do
					if Mob(npc) then any = true end
				end
				if any then f.guess = f.guess + RT.DROP_GUESS * RT.DROP_KILLS end
			end
			for _, c in ipairs(type(o[5]) == "table" and o[5] or {}) do
				local list = type(c) == "table" and c[1]
				if type(list) == "table" and list[1] and Mob(list[1]) then f.guess = f.guess + RT.KILL_GUESS end
			end
		end
		if f.n > 0 then f.lv, f.elite = f.lv / f.n, f.elite / f.n end
		RT.killFacts[id] = f
	end
	if f.n == 0 then return 0, 0 end
	local kills = f.guess
	if inLog then
		kills = 0
		for _, ob in ipairs(Try(C_QuestLog.GetQuestObjectives, id) or {}) do
			if type(ob) == "table" then
				local left = math.max(0, (tonumber(ob.numRequired) or 0) - (tonumber(ob.numFulfilled) or 0))
				if ob.type == "monster" then kills = kills + left elseif ob.type == "item" then kills = kills + left * RT.DROP_KILLS end
			end
		end
	end
	local each = RT.MobXP(f.lv, level, false) * (1 - f.elite) + RT.MobXP(f.lv, level, true) * f.elite
	return math.floor(kills * each), kills
end

-- The XP from one level to the next, as Classic has it (1 to 60); the game's own for the level the
-- character is at scales it, should WoW Forever's differ.
RT.XP_TO_LEVEL = { 400, 900, 1400, 2100, 2800, 3600, 4500, 5400, 6500, 7600, 8800, 10100, 11400, 12900, 14400, 16000,
	17700, 19400, 21300, 23200, 25200, 27300, 29400, 31700, 34000, 36400, 38900, 41400, 44300, 47400, 50800, 54500, 58600,
	62800, 67100, 71600, 76100, 80800, 85700, 90700, 95800, 101000, 106300, 111800, 117500, 123200, 129100, 135100, 141200,
	147500, 153900, 160400, 167100, 173900, 180800, 187900, 195000, 202300, 209800 }
RT.WHERE_SOON = 2 -- Where next counts quests opening up to this many levels on, when the zone's XP gets you there
-- The level xp more XP takes the character to.
function RT.LevelAfter(xp)
	local level = Level()
	local cur, max = tonumber((Try(UnitXP, "player"))) or 0, tonumber((Try(UnitXPMax, "player"))) or 0
	local base = RT.XP_TO_LEVEL[level]
	if max <= 0 then max = base or 0 end
	if max <= 0 then return level end
	local scale = base and max / base or 1
	local left, g, l = math.max(1, max - cur), tonumber(xp) or 0, level
	while g >= left and l < 60 do
		g, l = g - left, l + 1
		left = (RT.XP_TO_LEVEL[l] or left) * scale
	end
	return l
end

-- "12.4k XP/hr", "950 XP/hr" (no "~": the game's font draws it high, the player, 2026-11-30).
function RT.PerHour(n)
	n = tonumber(n)
	if not n or n <= 0 then return nil end
	if n >= 1000 then return (string.format("%.1fk XP/hr", n / 1000):gsub("%.0k", "k")) end
	return math.floor(n / 10 + 0.5) * 10 .. " XP/hr"
end
-- "1,450 XP"
function RT.XPText(n)
	n = tonumber(n)
	if not n or n <= 0 then return nil end
	return RT.Thousands(n) .. " XP"
end

-- "Earning ~14.2k XP/hr · level 23 in ~38 min · this route ~11k XP/hr", or nil when neither is known.
local function Minutes(m)
	m = math.floor(m + 0.5)
	if m < 60 then return m .. " min" end
	return math.floor(m / 60) .. " h " .. (m % 60) .. " min"
end
function RT.PaceText(route)
	local bits = {}
	-- The mode, while it's on (the player, 2026-11-30: said in the header, it ran into the title).
	route = route or R.route
	if RT.FastOn() and route and not route.prep and not route.classLine and not route.nowhere then bits[#bits + 1] = "|cffffd100Fastest leveling|r" end
	local rate, toLevel, last = RT.Pace()
	if rate and rate > 0 and last then
		bits[#bits + 1] = "|cff888888Last session " .. RT.PerHour(rate) .. "|r"
	elseif rate and rate > 0 then
		bits[#bits + 1] = "|cff19ff19Earning " .. RT.PerHour(rate) .. "|r"
		if toLevel and toLevel < 600 then bits[#bits + 1] = "level " .. (Level() + 1) .. " in about " .. Minutes(toLevel) end
	end
	local est = RT.RoutePace(route)
	if est then bits[#bits + 1] = (#bits > 0 and "this route " or "This route ") .. RT.PerHour(est) end
	return #bits > 0 and table.concat(bits, " · ") or nil
end

-- The route's own pace (the player, 2026-11-28: "the route window could report XP an hour"): the XP of
-- the quests it turns in (their rewards and their kills) over its time, its way walked and
-- RT.QuestMinutes() a quest (the player's, learned: its walking in it) or the way walked, whichever is
-- longer. XP an hour, or nil.
function RT.RoutePace(route)
	route = route or R.route
	if not route or not route.stops or #route.stops == 0 or not route.xp then return nil end
	local here = route.here or RT.Here()
	local speed = RT.Speed()
	local Q, level = L(), Level()
	local seen, xp, n, killMin = {}, 0, 0, 0
	local yards, prev, maps = 0, route.start, 0
	for _, st in ipairs(route.stops) do
		if not RT.StopDone(st) and not RT.Skipped(st) then
			for _, g in ipairs(st.goals) do
				if g.kind == "turnin" and not seen[g.q] and not RT.GoalDone(g) then
					seen[g.q] = true
					n = n + 1
					xp = xp + (route.xp[g.q] or 0) + (route.kxp and route.kxp[g.q] or 0)
					local _, kills = RT.KillXP(Q, g.q, level, Have(g.q))
					killMin = killMin + (kills or 0) * RT.KillSeconds() / 60
				end
			end
			if prev and here and (st.map or route.map) == (prev.map or route.map) then yards = yards + RT.Yards(prev, st, here)
			else maps = maps + 1 end
			prev = st
		end
	end
	-- Too few to say (the player, 2026-11-29: one turn-in left read "this route ~31k XP/hr" while earning 7.3k).
	if n < RT.PACE_MIN_QUESTS or xp <= 0 then return nil end
	local walk = yards * RT.PATH_FACTOR / speed / 60 + maps * RT.MAP_MINUTES + n * RT.QUEST_TALK
	local minutes = math.max(n * RT.QuestMinutes(), walk) + killMin
	return minutes > 0 and xp / minutes * 60 or nil
end
RT.MAP_MINUTES = 5 -- a stop on another map: this long to get there, in the route's pace
RT.PACE_MIN_QUESTS = 3 -- the route's own pace only with this many turn-ins left on it
RT.QUEST_TALK = 1 -- a quest's minutes at its giver and taker, walking aside

-- What the character really earns (the player, 2026-11-28): the XP gained over the last RT.PACE_WINDOW,
-- kept per character through /reload (SpellmindDB.routeUI.pace[ns.State.Key()]: { gained, last, max,
-- samples = { { t = time(), g = gained so far } } }). Shown once RT.PACE_MIN of it is known.
RT.PACE_WINDOW, RT.PACE_MIN = 1800, 300
local function PaceStore()
	local key = ns.State and ns.State.Key and Try(ns.State.Key)
	if not ns.db or not key then return nil end
	ns.db.routeUI = type(ns.db.routeUI) == "table" and ns.db.routeUI or {}
	local all = type(ns.db.routeUI.pace) == "table" and ns.db.routeUI.pace or {}
	ns.db.routeUI.pace = all
	local p = type(all[key]) == "table" and all[key] or { gained = 0, samples = {} }
	all[key] = p
	p.samples = type(p.samples) == "table" and p.samples or {}
	p.gained = tonumber(p.gained) or 0
	return p
end
RT.PACE_GAP = 600 -- at a login, samples older than this are another session's: the pace starts again
function RT.NotePace(login)
	local p = PaceStore()
	if not p then return end
	if login and p.samples[#p.samples] and time() - p.samples[#p.samples].t > RT.PACE_GAP then
		-- The last session's pace kept, said until this one's is known (the player, 2026-11-30: "logging
		-- back in, I'm not seeing an XP / hr").
		local last = RT.PaceRate(p, p.samples[#p.samples].t)
		if last and last > 0 then p.prev = math.floor(last) end
		p.samples = {}
	end
	local xp, max = tonumber((Try(UnitXP, "player"))), tonumber((Try(UnitXPMax, "player")))
	if not xp or not max then return end
	local now = time()
	if p.last then
		local d = xp - p.last
		if d < 0 then d = math.max(0, (tonumber(p.max) or 0) - p.last) + xp end -- a level up
		if d > 0 then p.gained = p.gained + d end
	end
	p.last, p.max = xp, max
	local s = p.samples
	-- One sample every few seconds at most; the oldest past the window go, but one before it stays.
	if s[#s] and now - s[#s].t < 10 then s[#s].g = p.gained else s[#s + 1] = { t = now, g = p.gained } end
	while #s > 2 and s[2].t <= now - RT.PACE_WINDOW do table.remove(s, 1) end
end
-- XP an hour, and the minutes to the next level at it; nil until RT.PACE_MIN is known.
-- XP an hour over the window up to now (the samples' gained by then), or nil under RT.PACE_MIN.
function RT.PaceRate(p, now)
	local s = p and p.samples
	if not s or #s == 0 then return nil end
	local from = now - RT.PACE_WINDOW
	local base, t0, gained = nil, nil, s[1].g
	for _, x in ipairs(s) do
		if x.t <= from then base, t0 = x.g, from end
		if x.t <= now then gained = x.g end
	end
	if not base then base, t0 = s[1].g, s[1].t end
	local span = now - t0
	if span < RT.PACE_MIN then return nil end
	return (math.max(gained, now >= time() and p.gained or gained) - base) / span * 3600
end
-- XP an hour, the minutes to the next level at it, and true when it's the last session's (this one's
-- not known yet).
function RT.Pace()
	local p = PaceStore()
	if not p then return nil end
	local rate = RT.PaceRate(p, time())
	local last = false
	if not rate then
		rate = tonumber(p.prev)
		if not rate then return nil end
		last = true
	end
	if rate <= 0 then return 0, nil end
	local xp, max = tonumber((Try(UnitXP, "player"))), tonumber((Try(UnitXPMax, "player")))
	return rate, (xp and max and max > xp) and ((max - xp) / rate * 60) or nil, last
end
for _, ev in ipairs({ "PLAYER_XP_UPDATE", "PLAYER_LEVEL_UP" }) do ns.On(ev, function() pcall(RT.NotePace) end) end
ns.On("PLAYER_LOGIN", function() pcall(RT.NotePace, true) end)

-- The character's own pace (the player, 2026-11-29: "learn the player's pace"): how long a kill and a
-- quest really take, in place of RT.KILL_SECONDS and RT.QUEST_MINUTES. Kept per character
-- (SpellmindDB.routeUI.learn[ns.State.Key()]: { killS, kills, questS, quests }), the last
-- RT.LEARN_KILLS kills and RT.LEARN_QUESTS quests weighing most.
--  * A kill: the time between two ticks of the log's kill or loot objectives (any quest's: the area's
--    mobs are killed together), RT.LEARN_KILL_MAX at most (longer, the player was doing something
--    else); a loot tick is RT.DROP_KILLS kills.
--  * A quest: the time questing between turn-ins, less its kills' time, over the turn-ins (walking,
--    talking, looting things, dying: all of it). Questing: on the ground, out of instances, not away
--    (RT.LEARN_IDLE without moving, a fight, XP or the log changing). A dungeon quest's turn-in isn't
--    counted (its run isn't in the time).
-- Until enough is known, the defaults count as RT.LEARN_PRIOR_* of it.
RT.LEARN_KILLS, RT.LEARN_QUESTS = 60, 20
RT.LEARN_PRIOR_KILLS, RT.LEARN_PRIOR_QUESTS = 10, 3
RT.LEARN_KILL_MAX = 120
RT.LEARN_QUEST_MAX = 40 -- minutes
RT.LEARN_BATCH = 20 -- seconds: turn-ins this close together share their time
RT.LEARN_IDLE = 90
RT.LEARN_KILL_RANGE, RT.LEARN_QUEST_RANGE = { 6, 90 }, { 1.5, 20 } -- seconds a kill, minutes a quest
local function LearnStore()
	local key = ns.State and ns.State.Key and Try(ns.State.Key)
	if not ns.db or not key then return nil end
	ns.db.routeUI = type(ns.db.routeUI) == "table" and ns.db.routeUI or {}
	local all = type(ns.db.routeUI.learn) == "table" and ns.db.routeUI.learn or {}
	ns.db.routeUI.learn = all
	local p = type(all[key]) == "table" and all[key] or {}
	all[key] = p
	for _, k in ipairs({ "killS", "kills", "questS", "quests", "since", "sinceKill" }) do p[k] = tonumber(p[k]) or 0 end
	-- The recent ones, each its own (seconds): kg a kill's, qt a quest's.
	p.kg = type(p.kg) == "table" and p.kg or {}
	p.qt = type(p.qt) == "table" and p.qt or {}
	return p
end
-- The middle one of a list (the player, 2026-11-30: hunting one rare lion slowly made every kill
-- count as slow; the median lets a few slow ones be).
local function Median(list)
	local t = {}
	for _, v in ipairs(list) do t[#t + 1] = tonumber(v) or 0 end
	table.sort(t)
	local n = #t
	if n == 0 then return nil end
	if n % 2 == 1 then return t[(n + 1) / 2] end
	return (t[n / 2] + t[n / 2 + 1]) / 2
end
-- With this many of its own, the median; fewer, the mean blended with the default (below).
RT.LEARN_MEDIAN_KILLS, RT.LEARN_MEDIAN_QUESTS = 10, 5
-- The learned pace blended with the default: (default × prior + total) / (prior + count), within range.
local function Blend(total, n, default, prior, range)
	local v = (default * prior + (total or 0)) / (prior + (n or 0))
	return math.max(range[1], math.min(range[2], v))
end
function RT.KillSeconds()
	local p = LearnStore()
	if not p then return RT.KILL_SECONDS end
	if #p.kg >= RT.LEARN_MEDIAN_KILLS then
		return math.max(RT.LEARN_KILL_RANGE[1], math.min(RT.LEARN_KILL_RANGE[2], Median(p.kg)))
	end
	return Blend(p.killS, p.kills, RT.KILL_SECONDS, RT.LEARN_PRIOR_KILLS, RT.LEARN_KILL_RANGE)
end
function RT.QuestMinutes()
	local p = LearnStore()
	if not p then return RT.QUEST_MINUTES end
	if #p.qt >= RT.LEARN_MEDIAN_QUESTS then
		return math.max(RT.LEARN_QUEST_RANGE[1], math.min(RT.LEARN_QUEST_RANGE[2], Median(p.qt) / 60))
	end
	return Blend(p.questS and p.questS / 60, p.quests, RT.QUEST_MINUTES, RT.LEARN_PRIOR_QUESTS, RT.LEARN_QUEST_RANGE)
end
-- Keep the last n of a list.
local function Last(list, n) while #list > n do table.remove(list, 1) end end
-- How much is known: kills, quests (whole numbers).
function RT.Learned()
	local p = LearnStore()
	if not p then return 0, 0 end
	return math.floor(p.kills + 0.5), math.floor(p.quests + 0.5)
end
-- Totals past their span shrink to it, so the recent weighs most.
local function Span(p, total, n, span)
	if p[n] > span then p[total], p[n] = p[total] * span / p[n], span end
end

-- Questing now? On the ground, out of instances, not away.
R.learnActive = R.learnActive or 0 -- GetTime() of the last sign of play
function RT.LearnBusy() R.learnActive = GetTime() end
function RT.Questing()
	if Try(rawget(_G, "UnitOnTaxi"), "player") or Try(rawget(_G, "UnitIsAFK"), "player") then return false end
	local inside = Try(rawget(_G, "IsInInstance"))
	if inside then return false end
	return GetTime() - (R.learnActive or 0) <= RT.LEARN_IDLE
end
-- Once a second: the time questing, and whether the player moved (a sign of play).
function RT.LearnTick()
	local now = GetTime()
	local dt = R.learnAt and math.min(5, now - R.learnAt) or 0
	R.learnAt = now
	local h = RT.Here()
	if h then
		local last = R.learnPos
		if not last or last.map ~= h.map or math.abs(last.x - h.x) + math.abs(last.y - h.y) > 0.05 then RT.LearnBusy() end
		R.learnPos = { map = h.map, x = h.x, y = h.y }
	end
	if Try(rawget(_G, "UnitAffectingCombat"), "player") then RT.LearnBusy() end
	if dt > 0 and RT.Questing() then
		local p = LearnStore()
		if p then p.since = p.since + dt end
	end
end

-- The log's kill and loot objectives: { [quest] = { [i] = fulfilled } }, as last seen (this session).
R.learnObj = R.learnObj or nil
function RT.LearnObjectives()
	local QL = C_QuestLog
	if type(QL) ~= "table" or type(QL.GetQuestObjectives) ~= "function" then return end
	local seen, ticks = {}, 0
	for id in pairs(ReadLog()) do
		local was = R.learnObj and R.learnObj[id]
		seen[id] = {}
		for i, ob in ipairs(Try(QL.GetQuestObjectives, id) or {}) do
			if type(ob) == "table" and (ob.type == "monster" or ob.type == "item") then
				local got = tonumber(ob.numFulfilled) or 0
				seen[id][i] = got
				if was and was[i] and got > was[i] then
					ticks = ticks + (got - was[i]) * (ob.type == "item" and RT.DROP_KILLS or 1)
				end
			end
		end
	end
	local first = R.learnObj == nil
	R.learnObj = seen
	if first or ticks <= 0 then return end
	RT.LearnBusy()
	local now = GetTime()
	local gap = R.learnKillAt and now - R.learnKillAt
	R.learnKillAt = now
	local p = LearnStore()
	if not p or not gap or gap > RT.LEARN_KILL_MAX or not RT.Questing() then return end
	p.killS, p.kills = p.killS + gap, p.kills + ticks
	p.sinceKill = p.sinceKill + gap
	Span(p, "killS", "kills", RT.LEARN_KILLS)
	for _ = 1, math.max(1, math.floor(ticks + 0.5)) do p.kg[#p.kg + 1] = math.floor(gap / ticks * 10 + 0.5) / 10 end
	Last(p.kg, RT.LEARN_KILLS)
end

-- A turn-in: the questing time since the last one, less its kills', is its time.
function RT.LearnTurnIn(id)
	RT.LearnBusy()
	local p = LearnStore()
	if not p then return end
	local own = math.max(0, p.since - p.sinceKill)
	p.since, p.sinceKill = 0, 0
	if (id and RT.DungeonOf(id)) or Try(rawget(_G, "IsInInstance")) then return end
	-- Longer than RT.LEARN_QUEST_MAX: something else in between (the player's, 2026-11-30: 108 minutes
	-- since the last turn-in), not one quest's time.
	if own > RT.LEARN_QUEST_MAX * 60 then return end
	-- Turn-ins together: the time was the first's; the others add a quest each.
	p.questS, p.quests = p.questS + own, p.quests + 1
	Span(p, "questS", "quests", RT.LEARN_QUESTS)
	-- Each its own share of the time: turn-ins RT.LEARN_BATCH apart or less share it.
	local now = GetTime()
	local b = R.learnBatch
	if b and now - b.at <= RT.LEARN_BATCH and b.from >= 1 and b.from <= #p.qt then
		b.total, b.at = b.total + own, now
		p.qt[#p.qt + 1] = 0
		local n = #p.qt - b.from + 1
		for i = b.from, #p.qt do p.qt[i] = math.floor(b.total / n + 0.5) end
	else
		p.qt[#p.qt + 1] = math.floor(own + 0.5)
		R.learnBatch = { from = #p.qt, total = own, at = now }
	end
	local before = #p.qt
	Last(p.qt, RT.LEARN_QUESTS)
	if R.learnBatch then R.learnBatch.from = R.learnBatch.from - (before - #p.qt) end
end
ns.On("QUEST_TURNED_IN", function(id) pcall(RT.LearnTurnIn, id) end)
for _, ev in ipairs({ "QUEST_LOG_UPDATE", "QUEST_WATCH_UPDATE" }) do ns.On(ev, function() pcall(RT.LearnObjectives) end) end
for _, ev in ipairs({ "QUEST_ACCEPTED", "PLAYER_XP_UPDATE", "PLAYER_REGEN_DISABLED" }) do ns.On(ev, function() RT.LearnBusy() end) end
RT.LEARN_TICK = 1
if C_Timer and C_Timer.NewTicker then
	C_Timer.NewTicker(RT.LEARN_TICK, function() if ns.db then pcall(RT.LearnTick) end end)
end

RT.LOW_SHARE = 0.35 -- a quest under this share of the route's XP a minute ...
RT.LOW_MINUTES = 2 -- ... and adding at least this many minutes of walking, is worth skipping?
RT.LOW_LATER = 1.5 -- its stops' way this much dearer in the order: later
-- Each quest's XP, and the ones worth skipping: { [q] = xp }, { [q] = true }. Its extra walking: the
-- way through its own stops (those with only its goals) less the way straight past them.
function RT.Worth(stops, start, here, level)
	local Q = L()
	local xp, own, mins, kxp, kills = {}, {}, {}, {}, {}
	local speed = RT.Speed()
	for k, st in ipairs(stops) do
		local qs = {}
		for _, g in ipairs(st.goals) do qs[g.q] = true end
		-- Whose stop it is: a pick up for later doesn't share it, being there only because the stop is
		-- (the player, 2026-12-01: Supply and Demand's giver in Booty Bay, its objective up north, two
		-- crossings of Stranglethorn; three for-later pick ups at Drizzlik's stop hid the walk from it).
		local only
		for _, g in ipairs(st.goals) do
			if not (g.later and g.kind == "pickup") and g.q ~= only then only = (only == nil) and g.q or false end
		end
		if only then
			local prev, nxt = stops[k - 1] or start, stops[k + 1]
			local extra = RT.Yards(prev, st, here) + (nxt and RT.Yards(st, nxt, here) or 0) - (nxt and RT.Yards(prev, nxt, here) or 0)
			own[only] = (own[only] or 0) + math.max(0, extra)
		end
		for q in pairs(qs) do
			if not xp[q] and q ~= 0 then
				local ql = Q and tonumber((Try(Q.Quest.questLevel, q))) or nil
				xp[q] = RT.QuestXP(q, level, ql)
				if Q then kxp[q], kills[q] = RT.KillXP(Q, q, level, Have(q)) else kxp[q] = 0 end
			end
		end
	end
	local totalXP, totalMin = 0, 0
	-- A quest's own time: RT.QuestMinutes(), or only its hand in once it's complete.
	local base = {}
	for q in pairs(xp) do base[q] = (Have(q) and Complete(q)) and RT.QUEST_TALK or RT.QuestMinutes() end
	for q, x in pairs(xp) do
		mins[q] = (own[q] or 0) * RT.PATH_FACTOR / speed / 60 + base[q] + (kills[q] or 0) * RT.KillSeconds() / 60
		-- Its kills' XP too (the player, 2026-11-28: XP an hour, stage 1).
		totalXP, totalMin = totalXP + x + (kxp[q] or 0), totalMin + mins[q]
	end
	local avg = totalMin > 0 and totalXP / totalMin or 0
	-- Worth more than XP (the player, 2026-11-20): a class quest, and one whose reward is an upgrade.
	local class, ups = {}, {}
	for _, st in ipairs(stops) do for _, g in ipairs(st.goals) do if g.class then class[g.q] = true end end end
	local Gear = ns.Gear
	for q in pairs(xp) do
		local up = Gear and Gear.RewardUpgrade and Gear.RewardUpgrade(q)
		if up then ups[q] = up end
	end
	local low = {}
	-- Each quest's XP a minute and its walking, against the route's (Fastest leveling, below).
	local info = { rate = {}, walk = {}, mins = mins, avg = avg, class = class }
	for q, x in pairs(xp) do
		local walk = mins[q] - base[q] - (kills[q] or 0) * RT.KillSeconds() / 60
		info.rate[q], info.walk[q] = mins[q] > 0 and (x + (kxp[q] or 0)) / mins[q] or 0, walk
		if avg > 0 and info.rate[q] < avg * RT.LOW_SHARE and walk >= RT.LOW_MINUTES and not class[q] and not ups[q] then low[q] = true end
	end
	return xp, low, ups, kxp, info
end

-- Fastest leveling (the player, 2026-11-29, XP an hour stage 2: "Route for: All quests · Fastest
-- leveling"): the route leaves out the quests that give little XP for their time, under RT.FAST_SHARE
-- of the route's XP a minute and taking RT.FAST_MINUTES or more: their own walking, their own time and
-- their kills (the player, 2026-11-29: on, and nothing changed: own walking alone left out nothing in
-- a zone where the stops are shared; and a quest at a shared stop still takes its time). Never a class quest,
-- one whose reward is an upgrade, or one that opens another on the route. Decided once a zone (each
-- quest when first seen: what's left out stays out, and isn't weighed again as the rest's pace rises),
-- made again on Rebuild; Back brings them back. A switch on the Route tab (SpellmindDB.routeFast).
RT.FAST_SHARE, RT.FAST_MINUTES = 0.6, 2
RT.FAST_NUDGE = 1.25 -- a zone this much faster than here: said at the top of Where next
function RT.FastOn() return (ns.db and ns.db.routeFast) and true or false end
function RT.SetFast(on)
	if not ns.db then return end
	ns.db.routeFast = on and true or nil
	R.routeFast = nil
	R.routeReplan = true
	if RT.Dirty then RT.Dirty() end
end
-- The zone's decisions: { area, seen = { [q] = true }, drop = { [q] = title }, kept = { [q] = true } }.
function RT.FastState(area, fresh)
	local F = R.routeFast
	if not F or F.area ~= area then F = { area = area, seen = {}, drop = {}, kept = {} }; R.routeFast = F end
	if fresh then F.seen, F.drop = {}, {} end
	return F
end
-- What the route leaves out now: { [q] = title }, and how many.
function RT.FastLeftOut()
	local F = R.routeFast
	if not RT.FastOn() or not F or not R.route or F.area ~= R.route.area or R.route.prep or R.route.classLine then return {}, 0 end
	local n = 0
	for _ in pairs(F.drop) do n = n + 1 end
	return F.drop, n
end
-- Back: every quest left out comes back, and stays (this zone).
function RT.FastBack()
	local F = R.routeFast
	if not F or not next(F.drop) then return false end
	for q in pairs(F.drop) do F.kept[q] = true end
	F.drop = {}
	if RT.Dirty then RT.Dirty() end
	return true
end
-- The quests to leave out of a route just built, among those not weighed yet: { [q] = title }.
function RT.FastDrops(route, info, F)
	local out = {}
	if not info or not info.avg or info.avg <= 0 then return out end
	-- What it opens counts only when that's done on the route, not just picked up for later (the
	-- player, 2026-12-01: Supply and Demand kept, two crossings of Stranglethorn, for Some Assembly
	-- Required [36], a pick up for later at 32).
	local doing = {}
	for _, st in ipairs(route.stops) do
		for _, g in ipairs(st.goals) do if g.kind ~= "pickup" and not g.later then doing[g.q] = true end end
	end
	local opens = {}
	for _, r in ipairs(route.rules or {}) do
		local qa = tostring(r[1]):match("^turnin:(%d+)$")
		local qb = tonumber(tostring(r[2]):match("^pickup:(%d+)$"))
		if qa and qb and doing[qb] then opens[tonumber(qa)] = true end
	end
	local titles = {}
	for _, st in ipairs(route.stops) do for _, g in ipairs(st.goals) do titles[g.q] = titles[g.q] or g.title end end
	for q, rate in pairs(info.rate) do
		if not F.seen[q] and not F.kept[q] then
			F.seen[q] = true
			if rate < info.avg * RT.FAST_SHARE and (info.mins[q] or 0) >= RT.FAST_MINUTES and not info.class[q]
				and not (route.ups and route.ups[q]) and not opens[q] and q > 0 then
				out[q] = titles[q] or ("quest " .. q)
			end
		end
	end
	return out
end
-- "1,300": a whole number with thousands marked.
function RT.Thousands(n)
	local txt = tostring(math.floor(tonumber(n) or 0)):reverse():gsub("(%d%d%d)", "%1,"):reverse():gsub("^,", "")
	return txt
end

-- "1,150 XP": what a stop's turn-ins give (the Route tab).
function RT.StopXP(st)
	local xp = R.route and R.route.xp or {}
	local n = 0
	for _, g in ipairs(st.goals or {}) do if g.kind == "turnin" and xp[g.q] then n = n + xp[g.q] end end
	if n <= 0 then return nil end
	local txt = tostring(math.floor(n)):reverse():gsub("(%d%d%d)", "%1,"):reverse():gsub("^,", "")
	return (ns.Theme and ns.Theme.Accent() or "|cffb48cff") .. txt .. " XP|r"
end
-- A stop whose every quest is worth skipping.
function RT.StopLow(st, low)
	low = low or (R.route and R.route.low) or {}
	local any = false
	for _, g in ipairs(st.goals or {}) do
		if not low[g.q] then return false end
		any = true
	end
	return any
end

---------------------------------------------------------------------------
-- Where next
---------------------------------------------------------------------------

-- The player (2026-11-19): a leveling guide sent them to Stormwind for its next stretch while Duskwood
-- still had quests for them, and the AI said stay. So the zones are ranked by what's really left for
-- this character (quests it can pick up there now, at its level, not done, and its log's quests there),
-- against the time it takes to get there and do them. Needs QuestieDB.
RT.WHERE_SHOWN = 6 -- lines: "Faster in", the trip, a class quest, up to RT.WHERE_DUNGEONS dungeons, then zones
RT.VOLUME_WEIGHT = 1 -- in a zone's rank, its total XP counts this much against its XP an hour (both as shares of the best)
RT.LEAVE_MINUTES = 5 -- going to a zone: this long again to the one after, in its rank
RT.WHERE_ZONES = 3 -- of them zones, at most
RT.WHERE_MAX = 5 -- other zones kept (for the tracker and the AI)
RT.WHERE_MIN = 2 -- fewer quests than this isn't somewhere to go next
-- A quest's time, on average, all but its kills: to the giver, the objectives, back. Until the
-- character's own is learned (RT.QuestMinutes()); 7 for the player's first measure, 2026-11-28 (the
-- route's estimate ~1.6x what they earned at 5).
RT.QUEST_MINUTES = 7
RT.RUN_SPEED, RT.MOUNT_LEVEL, RT.MOUNT_SPEED = 7, 40, 11 -- yards a second
RT.PATH_FACTOR = 1.35 -- roads and hills: the way is longer than the straight line (AzerothGPS's measure)
-- The player's own speed on foot or mounted (the game's: buffs, talents, the mount), else by level.
-- In combat the client keeps the speed secret (ns.Plain): the last one known then.
function RT.Speed()
	local _, run = Try(rawget(_G, "GetUnitSpeed"), "player")
	run = tonumber(ns.Plain(run))
	if run and run > 0 then R.lastRunSpeed = run; return run end
	return R.lastRunSpeed or (Level() >= RT.MOUNT_LEVEL and RT.MOUNT_SPEED or RT.RUN_SPEED)
end
RT.SEA_MINUTES = 12 -- another continent: a boat or a tram, about
RT.WHERE_KEEP = 30 -- seconds a count is kept (quest events clear it sooner)

-- A spot's place in the world: { c = continent, x, y } in yards, or nil. x, y: 0-100 on the map.
function RT.World(map, x, y)
	local M = rawget(_G, "C_Map")
	if not map or type(M) ~= "table" or type(M.GetWorldPosFromMapPos) ~= "function" then return nil end
	local V = rawget(_G, "CreateVector2D")
	local v = type(V) == "function" and V(x / 100, y / 100) or { x = x / 100, y = y / 100 }
	local ok, c, pos = pcall(M.GetWorldPosFromMapPos, map, v)
	if not ok or type(c) ~= "number" or type(pos) ~= "table" then return nil end
	local px, py
	if type(pos.GetXY) == "function" then px, py = pos:GetXY() else px, py = pos.x, pos.y end
	if type(px) ~= "number" or type(py) ~= "number" then return nil end
	return { c = c, x = px, y = py }
end
local World = RT.World

-- The player's own: from where they stand on their zone's map.
function RT.PlayerWorld()
	local here = RT.Here()
	return here and World(here.map, here.x, here.y) or nil
end

-- The continent map the player is on (the flight map's own, when the game doesn't say).
function RT.ContinentMap()
	local M = rawget(_G, "C_Map")
	if type(M) ~= "table" then return nil end
	local map = Try(M.GetBestMapForUnit, "player")
	local info, depth = type(map) == "number" and Try(M.GetMapInfo, map), 0
	while type(info) == "table" and depth < 6 do
		if tonumber(info.mapType) == 2 then return map end
		map = info.parentMapID
		info, depth = map and Try(M.GetMapInfo, map), depth + 1
	end
	return nil
end

-- Getting there (the player, 2026-11-19): on foot (mounted from 40), by a flight path the character
-- knows (World.lua notes where each one is at the flight map), or by its hearthstone when it's ready
-- and where it lands is known; the quickest. Flights fly about this fast, turns and all.
-- (the measures of AzerothGPS's planner, 2026-11-19: a gryphon flies about 32 yards a second, a trip has
-- about 15 seconds of its own, the hearthstone 25 seconds; a flight once flown, its own time)
RT.FLY_SPEED = 32 -- yards a second, the straight line between the two
RT.FLY_MINUTES = 0.25 -- the flight master, take off, landing
RT.HEARTH_MINUTES = 25 / 60 -- the cast and the loading screen

-- A flight's minutes: as flown before (SpellmindDB.routeFlightTimes["A>B"], seconds), else by distance.
function RT.FlightMinutes(a, b)
	local t = ns.db and type(ns.db.routeFlightTimes) == "table" and a.name and b.name and ns.db.routeFlightTimes[a.name .. ">" .. b.name]
	if tonumber(t) then return tonumber(t) / 60 + RT.FLY_MINUTES end
	return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2) / RT.FLY_SPEED / 60 + RT.FLY_MINUTES
end
RT.HEARTHSTONE = 6948

local function Dist(a, b) return math.sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2) end
local function Short(name) return (tostring(name):gsub(",.*$", "")) end

-- The flight paths known, with where they are: { { name, c, x, y } }.
function RT.Flights()
	local me = ns.State and ns.State.Me and ns.State.Me()
	local out = {}
	local known = me and type(me.flights) == "table" and me.flights or {}
	R.routeSnapTried = R.routeSnapTried or {}
	for name, w in pairs(me and type(me.flightSpots) == "table" and me.flightSpots or {}) do
		if known[name] and type(w) == "table" and w.c and w.x and w.y then
			if not w.snapped and not R.routeSnapTried[name] and ns.World and ns.World.SnapFlight then
				local s = ns.World.SnapFlight(w)
				if s then me.flightSpots[name] = s; w = s else R.routeSnapTried[name] = true end
			end
			-- Its zone's map: its flight master's (QuestieDB), else the zone its name says ("Thelsamar, Loch
			-- Modan"; the player, 2026-11-19: "Lakeshire, Redridge" found no map named "Redridge", so the
			-- path left Lakeshire's flight master out).
			local map = w.map or (type(name) == "string" and name:match(",%s*(.+)$") and RT.ZoneMap(name:match(",%s*(.+)$"))) or nil
			out[#out + 1] = { name = name, c = w.c, x = w.x, y = w.y, npc = w.npc, map = map }
		end
	end
	return out
end

-- Where the hearthstone lands, when it's in the bags, off its cooldown and its landing spot is known.
function RT.Hearth()
	local me = ns.State and ns.State.Me and ns.State.Me()
	local h = me and me.hearthSpot
	if type(h) ~= "table" or not h.c then return nil end
	if h.name ~= ns.State.Text(Try(GetBindLocation)) then return nil end -- bound somewhere else since
	if (tonumber((Try(rawget(_G, "GetItemCount"), RT.HEARTHSTONE))) or 0) < 1 then return nil end
	local C = rawget(_G, "C_Container")
	local cd = rawget(_G, "GetItemCooldown") or (type(C) == "table" and C.GetItemCooldown) or nil
	local start, dur = Try(cd, RT.HEARTHSTONE)
	start, dur = tonumber(start), tonumber(dur)
	if not start then return nil end
	local left = (dur and dur > 0) and (start + dur - GetTime()) or 0
	if left > 0 then
		-- Ready again later: Where next is worked out again then (nothing else would say so).
		if not R.routeHearthWake then
			R.routeHearthWake = true
			C_Timer.After(math.min(left + 1, 3600), function()
				R.routeHearthWake = nil
				R.routeWhere = nil
				RT.Dirty()
			end)
		end
		return nil
	end
	return h
end

-- Something that changes the way to other zones (a flight map's paths noted, the hearthstone's landing
-- spot): Where next worked out again.
function RT.TravelChanged()
	R.routeWhere = nil
	RT.Dirty()
end

-- The quickest way from one world spot to another: { minutes, how = "walk" | "fly" | "hearth",
-- via = words for it }, or nil when neither way is known (another continent, no hearth there).
function RT.Travel(from, to, speed)
	if not from or not to then return nil end
	speed = speed or RT.RUN_SPEED
	local function Walk(a, b) return a.c == b.c and Dist(a, b) * RT.PATH_FACTOR / speed / 60 or nil end
	local flights = RT.Flights()
	local function Nearest(p)
		local best, bd
		for _, n in ipairs(flights) do
			if n.c == p.c then local d = Dist(n, p); if not bd or d < bd then best, bd = n, d end end
		end
		return best
	end
	local function Fly(a, b)
		local A, B = Nearest(a), Nearest(b)
		if not A or not B or A == B or A.c ~= B.c then return nil end
		local m = Walk(a, A) + RT.FlightMinutes(A, B) + Walk(B, b)
		return m, Short(A.name) .. " to " .. Short(B.name), A, B
	end
	-- leg: where the way starts (a flight master's spot, or "hearth"); nil on foot.
	local best
	-- land: where a flight comes down (the player, 2026-11-19: "fly on to Wetlands" read as a flight to
	-- Wetlands they don't have; it lands at the known path nearest it, and goes on from there).
	local function Try2(m, how, via, leg, land) if m and (not best or m < best.minutes) then best = { minutes = m, how = how, via = via, leg = leg, land = land } end end
	Try2(Walk(from, to), "walk")
	local fm, fv, fa, fb = Fly(from, to)
	Try2(fm, "fly", fv and ("fly " .. fv), fa, fb)
	local h = RT.Hearth()
	if h then
		Try2(Walk(h, to) and (RT.HEARTH_MINUTES + Walk(h, to)), "hearth", "hearthstone to " .. h.name, "hearth")
		local hm, hv = Fly(h, to)
		Try2(hm and (RT.HEARTH_MINUTES + hm), "hearth", hv and ("hearthstone to " .. h.name .. ", fly " .. hv), "hearth")
	end
	return best
end

local function ZoneName(area)
	local M = rawget(_G, "C_Map")
	local n = area and M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, area) or nil
	return type(n) == "string" and n ~= "" and n or nil
end

-- A quest's fixed facts, read once a session: its levels and (when asked) its giver.
local facts = {}
local function Facts(Q, id)
	local f = facts[id]
	if not f then
		local req = tonumber((Try(Q.Quest.requiredLevel, id))) or 1
		f = { req = req, ql = tonumber((Try(Q.Quest.questLevel, id))) or req }
		facts[id] = f
	end
	return f
end

-- R.routeWhere.list = { { area, zone, map, here, quests (to pick up), inLog, low, high, minutes (to
-- get there), spot (its quest givers, for Go), rate } }, best first; the player's own zone is in it
-- (here = true) for the AI, so "stay" can be the answer. nil without QuestieDB or a position.
-- opts, for a trip's later legs (RT.Trip): { at = { map, x, y, area, zone } (where that leg starts),
-- level (the level by then), xpDone (the XP of the legs before), levelXP, skip = { [area] = true }
-- (the zones before) }; nothing kept.
function RT.Zones(fresh, opts)
	local here = opts and opts.at or RT.Here()
	local Q = L()
	if not here or not Q or not here.area then return nil end
	local level = opts and opts.level or Level()
	local skip, xpDone = opts and opts.skip or {}, opts and opts.xpDone or 0
	local c = R.routeWhere
	if not opts and not fresh and c and c.area == here.area and c.level == level and GetTime() - c.at < RT.WHERE_KEEP then return c.list end
	local index = DG().Index(function() R.routeWhere = nil; RT.Dirty() end)
	if not index then return nil end
	local log = ReadLog()
	local ctx = DG().Context(Q)
	local function Has(id) return log[id] ~= nil end
	local faction = ctx.faction == "Alliance" and "A" or (ctx.faction == "Horde" and "H") or nil
	local known = ns.db.routeKnown or {}
	local zones = {}
	local function Zone(area)
		local z = zones[area]
		if not z then z = { area = area, quests = 0, after = 0, inLog = 0, value = 0, xp = 0, mins = 0, ids = {}, givers = {} }; zones[area] = z end
		return z
	end
	-- To pick up: the same rules as the route's own pick ups. And those that open after them (the
	-- player, 2026-11-28: Hillsbrad's "3 quests" left out the chains they start and the quests a level
	-- or two up): a follow-up whose quests before it are counted, or one that opens at a level the
	-- zone's XP gets you to (RT.Soon, below). Each quest's time: RT.QuestMinutes() and its kills (RT.KillSeconds()).
	local soon = {} -- by area: { { id, f } } that open later
	local function Count(z, id, f, later)
		local kxp, kills = RT.KillXP(Q, id, level, false)
		z.xp = z.xp + RT.QuestXP(id, level, f.ql) + kxp
		z.mins = z.mins + RT.QuestMinutes() + kills * RT.KillSeconds() / 60
		z.low, z.high = math.min(z.low or f.ql, f.ql), math.max(z.high or f.ql, f.ql)
		z.ids[id] = true
		if later then z.after = z.after + 1 else
			z.quests = z.quests + 1
			-- A quest a few levels below gives less.
			z.value = z.value + (f.ql >= level - 2 and 1 or 0.6)
			z.givers[#z.givers + 1] = { f.giver.x, f.giver.y, f.giver.name }
		end
	end
	for area, ids in pairs(index) do
		for _, id in ipairs(ids) do
			local f = Facts(Q, id)
			if not skip[area] and not log[id] and f.req <= level + RT.WHERE_SOON and f.ql >= level - RT.BELOW and f.ql <= level + RT.Above() + RT.WHERE_SOON
				and not Done(id) and known[id] ~= false and not RT.Hidden(id) and not RT.NotOffered(id)
				and DG().Fits(Q, id, ctx, Has) then
				if f.giver == nil then
					local _, friendly, spot = DG().Giver(Q, id)
					f.giver, f.friendly = spot or false, friendly
				end
				local mine = not f.friendly or not faction or tostring(f.friendly):find(faction, 1, true)
				if f.giver and mine and f.giver.zone == area then
					local miss = DG().Missing(id)
					if f.req <= level and f.ql <= level + RT.Above() and #miss == 0 then
						Count(Zone(area), id, f, false)
					else
						soon[area] = soon[area] or {}
						table.insert(soon[area], { id = id, f = f, miss = miss })
					end
				end
			end
		end
	end
	-- In the log: where its objectives are, or where it's handed in once complete.
	for id, q in pairs(log) do
		local ql = tonumber((Try(Q.Quest.questLevel, id))) or q.level or level
		if ql <= level + RT.Above(true) or Complete(id) then
			local area
			if Complete(id) then local fin = RT.TurnIn(Q, id, -1); area = fin and tonumber(fin.zone)
			else area = tonumber((Try(Q.Quest.zoneOrSort, id))) end
			if area and area > 0 and not skip[area] then
				local z = Zone(area)
				z.inLog, z.value = z.inLog + 1, z.value + 1
				if Complete(id) then z.ready = (z.ready or 0) + 1 end
				local kxp, kills = 0, 0
				if not Complete(id) then kxp, kills = RT.KillXP(Q, id, level, true) end
				z.xp = z.xp + RT.QuestXP(id, level, ql) + kxp
				z.mins = z.mins + RT.QuestMinutes() + kills * RT.KillSeconds() / 60
				z.ids[id] = true
			end
		end
	end
	-- What opens after: a few passes, each counting the follow-ups whose quests before it are counted
	-- (or in the log), and the quests open by the level the zone's XP so far gets you to.
	for area, list in pairs(soon) do
		local z = zones[area]
		if z then
			for _ = 1, RT.CHAIN_PASSES do
				local added = false
				local reach = RT.LevelAfter(xpDone + z.xp)
				for _, s in ipairs(list) do
					if not z.ids[s.id] and s.f.req <= reach and s.f.ql <= reach + RT.Above() then
						local ok = true
						for _, p in ipairs(s.miss) do if not z.ids[p] and not log[p] then ok = false end end
						if ok then Count(z, s.id, s.f, true); added = true end
					end
				end
				if not added then break end
			end
		end
	end
	-- The time: the quests, and the way there (on foot or mounted; flight paths not yet).
	local me = World(here.map, here.x, here.y)
	-- On a flight: from where it lands, as the way there is (the player, 2026-12-01: in flight to
	-- Menethil Harbor, Arathi said "about 1 min away", measured from the plane).
	local fromPlan = { map = here.map, x = here.x, y = here.y }
	local land = not opts and RT.Landing()
	if land and land.x and land.y then me = { c = land.c, x = land.x, y = land.y }; fromPlan = { w = me, map = land.map } end
	local speed = RT.Speed()
	local others, mine = {}, nil
	for area, z in pairs(zones) do
		local isHere = area == here.area
		local map = isHere and here.map or DG().MapForArea(area)
		z.zone = isHere and here.zone or ZoneName(area)
		if map and z.zone and (isHere or z.quests + z.inLog >= RT.WHERE_MIN) then
			z.map, z.here = map, isHere or nil
			-- The pin goes on a real quest giver: the one nearest the middle of the busiest group (the
			-- player, 2026-11-19: Wetlands' givers are spread out, and the middle was empty ground).
			local hub = RT.Center(z.givers, 10)
			local at
			if hub then
				local bd
				for _, g in ipairs(z.givers) do
					local d = (g[1] - hub.x) ^ 2 + (g[2] - hub.y) ^ 2
					if not bd or d < bd then at, bd = g, d end
				end
			end
			z.spot = { zone = area, x = at and at[1] or 50, y = at and at[2] or 50, giver = at and at[3] or nil, givers = at and true or nil }
			local travel = 0
			if not isHere then
				local there = World(map, z.spot.x, z.spot.y)
				local way = RT.Travel(me, there, speed)
				if way then travel, z.how, z.via, z.leg, z.land = way.minutes, way.how, way.via, way.leg, way.land
				elseif me and there then
					-- Over the sea: the planner's time, boats and all (the player, 2026-11-29: Desolace said
					-- "about 12 min away by boat", a guess), else the guess.
					local _, mins = RT.Plan(fromPlan, { map = map, x = z.spot.x, y = z.spot.y }, speed)
					travel, z.how, z.via = mins or RT.SEA_MINUTES, "boat", "a boat or the tram to another continent"
				else travel = nil end
			end
			z.minutes = travel and math.max(isHere and 0 or 1, math.floor(travel + 0.5)) or nil
			z.rate = z.value / ((z.quests + z.inLog) * RT.QuestMinutes() + (travel or RT.SEA_MINUTES))
			-- XP an hour: its quests' XP over the same time (Where next is ranked by it; rate stays the
			-- detour's measure).
			z.xph = z.mins > 0 and z.xp / (z.mins + (travel or RT.SEA_MINUTES)) * 60 or nil
			-- Its XP in levels (shown: "~1.3 levels"), and its pace with the way on after it too
			-- (RT.LEAVE_MINUTES), for its rank (below).
			local levelXP = opts and opts.levelXP or tonumber((Try(UnitXPMax, "player"))) or 0
			z.levels = levelXP > 0 and z.xp / levelXP or nil
			z.pace = z.mins > 0 and z.xp / (z.mins + (travel or RT.SEA_MINUTES) + (isHere and 0 or RT.LEAVE_MINUTES)) * 60 or 0
			z.givers, z.ids = nil, nil
			if isHere then mine = z else others[#others + 1] = z end
		end
	end
	-- The rank (the player, 2026-11-29: "the total XP volume plus XP an hour"; not a zone of two quests
	-- because it's near): its pace as a share of the best pace, plus RT.VOLUME_WEIGHT times its XP as a
	-- share of the most XP.
	local bestPace, bestXP = 0, 0
	for _, z in ipairs(others) do bestPace, bestXP = math.max(bestPace, z.pace or 0), math.max(bestXP, z.xp or 0) end
	if mine then bestPace, bestXP = math.max(bestPace, mine.pace or 0), math.max(bestXP, mine.xp or 0) end
	local function Score(z)
		return (bestPace > 0 and (z.pace or 0) / bestPace or 0) + RT.VOLUME_WEIGHT * (bestXP > 0 and (z.xp or 0) / bestXP or 0)
	end
	for _, z in ipairs(others) do z.score = Score(z) end
	if mine then mine.score = Score(mine) end
	local function Better(a, b)
		local x, y = a.score or 0, b.score or 0
		if x ~= y then return x > y end
		if a.rate ~= b.rate then return a.rate > b.rate end
		return a.zone < b.zone
	end
	table.sort(others, Better)
	-- The zone the player chose stays, however it ranks (or it would drop out of the list on the way).
	-- And the next one noted (a trip's), and a zone near with quests of your log (RT.FinishZone).
	local noted = RT.GetNext()
	local function Keep(z)
		return (R.routeAim and z.area == R.routeAim) or (noted and z.area == noted.to)
			or ((z.inLog or 0) > 0 and z.minutes and z.minutes <= RT.FINISH_MINUTES)
	end
	while #others > RT.WHERE_MAX do
		local k = #others
		while k > 1 and Keep(others[k]) do k = k - 1 end
		table.remove(others, k)
	end
	if mine then others[#others + 1] = mine; table.sort(others, Better) end
	if not opts then R.routeWhere = { at = GetTime(), area = here.area, level = level, list = others } end
	return others
end

-- A trip (the player, 2026-11-29: "finish off what Duskwood has to offer, then move on to Desolace"):
-- up to RT.TRIP_LEGS zones in a row, each chosen as Where next would choose it at the level the ones
-- before it get you to, from where they end. The first: the zone chosen (Aim), else this one while
-- its steps last, else the best. { legs = { zone }, xp, minutes, xph, level (by the end), here (the
-- first is this zone) }, or nil for fewer than two. Kept while Where next's count is.
-- A zone near (RT.FINISH_MINUTES away at most) with quests of your log, the ones to hand in first (the
-- player, 2026-11-30: a quest just completed, its turn-in in Hillsbrad next door, and the route said
-- "Next: Desolace"): it comes before a new zone, done here, and in a trip.
RT.FINISH_MINUTES = 5 -- a short walk or ride (the player, 2026-12-01: 15 had them fly to Arathi for one turn-in)
function RT.FinishZone(route)
	local best
	for _, z in ipairs(route and route.where or {}) do
		if not z.here and (z.inLog or 0) > 0 and z.minutes and z.minutes <= RT.FINISH_MINUTES then
			local better = not best or (z.ready or 0) > (best.ready or 0)
				or ((z.ready or 0) == (best.ready or 0) and (z.inLog > best.inLog or (z.inLog == best.inLog and z.minutes < best.minutes)))
			if better then best = z end
		end
	end
	return best
end

-- A leg after the first: the best of the next zones, on the continent it starts on unless one across
-- the sea is RT.TRIP_CROSS times better (the player, 2026-11-30: Desolace, Stranglethorn, Thousand
-- Needles: two crossings).
RT.TRIP_CROSS = 1.3
local function Continent(z)
	local w = z and z.map and World(z.map, z.spot and z.spot.x or 50, z.spot and z.spot.y or 50)
	return w and w.c
end
RT.TRIP_LEGS = 3
function RT.Trip(route)
	route = route or R.route
	local list = route and route.where
	local here = route and not route.nowhere and not route.prep and not route.classLine and RT.Here()
	if not list or #list == 0 or not here or not here.area then return nil end
	local w = R.routeWhere
	local open = RT.Current() ~= nil
	local key = tostring(w and w.at) .. ":" .. tostring(R.routeAim) .. ":" .. tostring(open) .. ":" .. here.area
	if R.routeTrip and R.routeTrip.key == key then return R.routeTrip.trip end
	local first, mine, best
	for _, z in ipairs(list) do
		if z.here then mine = z
		elseif R.routeAim and z.area == R.routeAim then first = z
		elseif not best then best = z end
	end
	local isHere = false
	local finish = RT.FinishZone(route)
	if not first and open and mine and (mine.xp or 0) > 0 then first, isHere = mine, true end
	first = first or finish or best
	local trip
	if first then
		local legs, skip = { first }, { [here.area] = true, [first.area] = true }
		local xp, minutes = first.xp or 0, (first.mins or 0) + (isHere and 0 or (first.minutes or 0))
		-- Here first, then the quests of your log next door.
		if isHere and finish and not skip[finish.area] then
			legs[2], skip[finish.area] = finish, true
			xp, minutes = xp + (finish.xp or 0), minutes + (finish.mins or 0) + (finish.minutes or 0)
		end
		local base = RT.XP_TO_LEVEL[Level()]
		local max = tonumber((Try(UnitXPMax, "player"))) or 0
		local scale = (base and max > 0) and max / base or 1
		local at = legs[#legs]
		for _ = #legs + 1, RT.TRIP_LEGS do
			local lv = RT.LevelAfter(xp)
			local start = at.here and { map = here.map, x = here.x, y = here.y, area = here.area, zone = here.zone }
				or { map = at.map, x = at.spot and at.spot.x or 50, y = at.spot and at.spot.y or 50, area = at.area, zone = at.zone }
			local nextList = RT.Zones(true, { at = start, level = lv, xpDone = xp, skip = skip, levelXP = (RT.XP_TO_LEVEL[lv] or base or 0) * scale })
			local z, same
			local cont = Continent(at.here and { map = here.map, spot = { x = here.x, y = here.y } } or at)
			for _, c in ipairs(nextList or {}) do
				if not c.here and not skip[c.area] then
					z = z or c
					if not same and cont and Continent(c) == cont then same = c end
				end
			end
			if z and same and z ~= same and (z.score or 0) < (same.score or 0) * RT.TRIP_CROSS then z = same end
			if not z then break end
			legs[#legs + 1] = z
			skip[z.area] = true
			xp, minutes = xp + (z.xp or 0), minutes + (z.mins or 0) + (z.minutes or 0)
			at = z
		end
		if #legs >= 2 then
			trip = { legs = legs, xp = xp, minutes = minutes, xph = minutes > 0 and xp / minutes * 60 or nil, level = RT.LevelAfter(xp), here = isHere or nil }
		end
	end
	R.routeTrip = { key = key, trip = trip }
	return trip
end

-- The trip followed (its zones' areas and names), per character through /reload: SpellmindDB.routeUI
-- .trips[key] = { areas = { area }, names = { zone } }. Each zone's done-here hands on to the next
-- (Build); the last one's ends it. Another zone chosen, or Quest here instead, ends it.
local function Trips()
	local ui = ModeUI()
	ui.trips = type(ui.trips) == "table" and ui.trips or {}
	return ui.trips
end
function RT.Following()
	local key = AimKey()
	local t = key and Trips()[key]
	if type(t) ~= "table" or type(t.areas) ~= "table" or #t.areas == 0 then return nil end
	return t
end
function RT.StopTrip()
	local key = AimKey()
	if key then Trips()[key] = nil end
end
function RT.StartTrip(trip)
	local key = AimKey()
	if not key or not trip or not trip.legs then return end
	local t = { areas = {}, names = {} }
	for k, z in ipairs(trip.legs) do t.areas[k], t.names[k] = z.area, z.zone end
	Trips()[key] = t
	local first = trip.legs[1]
	RT.SetNext(nil)
	if first.here then RT.SetAim(nil) else RT.SetAim(first.area, R.route and R.route.area) end
	RT.Refresh()
end
-- "0.3 levels", "1 level"
function RT.LevelsText(n)
	if n >= 0.95 and n < 1.05 then return "1 level" end
	return string.format("%.1f levels", n)
end
-- The plan, a line for each zone (the player, 2026-11-30: one line per zone, not wrapped):
-- "Plan · 11.5k XP/hr · to level 33", then "1. Hillsbrad Foothills (finish here, 0.2 levels)", ...
-- following: the plan followed ({ areas, names }), its zone now in green.
function RT.TripText(trip, following, route)
	local lines = {}
	if following then
		lines[1] = "|cff19ff19Following the plan|r |cff888888(click to stop)|r"
		for k, n in ipairs(following.names or {}) do
			local now = route and (following.areas[k] == route.area or following.areas[k] == R.routeAim)
			lines[#lines + 1] = "   " .. k .. ". " .. (now and "|cff19ff19" or "|cffffd100") .. ns.Escape(tostring(n)) .. "|r"
		end
		return table.concat(lines, "\n")
	end
	local ph = RT.PerHour(trip.xph)
	lines[1] = "|cff19ff19Plan|r" .. (ph and (" · |cff19ff19" .. ph .. "|r") or "") .. " · to level " .. trip.level .. " |cff888888(click to follow)|r"
	for k, z in ipairs(trip.legs) do
		local notes = {}
		if k == 1 and trip.here then notes[#notes + 1] = "finish here" end
		if (z.ready or 0) > 0 and not z.here then notes[#notes + 1] = z.ready == 1 and "1 quest to hand in" or (z.ready .. " quests to hand in") end
		if z.levels and z.levels >= 0.05 then notes[#notes + 1] = RT.LevelsText(z.levels) end
		lines[#lines + 1] = "   " .. k .. ". |cffffd100" .. ns.Escape(z.zone or "?") .. "|r" .. (#notes > 0 and (" |cff888888(" .. table.concat(notes, ", ") .. ")|r") or "")
	end
	return table.concat(lines, "\n")
end

-- For the AI (the advisor part): the same ranking, best first, the player's zone marked.
function RT.ZonesPart()
	local list = RT.Zones()
	if not list or #list == 0 then return nil end
	local O = ns.State.JSON.O
	local out = {}
	for _, z in ipairs(list) do
		out[#out + 1] = O("zone", z.zone, "here", z.here, "toPickUp", z.quests, "inLog", z.inLog,
			"xpPerHour", z.xph and math.floor(z.xph) or nil,
			"opensAfter", (z.after or 0) > 0 and z.after or nil,
			"levels", z.low and DG().Range(z.low, z.high) or nil, "minutesAway", (not z.here) and z.minutes or nil,
			"via", (not z.here) and z.via or nil)
	end
	return out
end

-- A zone chosen from Where next: the arrow points the way there instead of at the route's steps,
-- until it's clicked again or the player arrives there (the player, 2026-11-19: flying to Wetlands
-- through Loch Modan, the choice ended at Loch Modan and the route had them questing there).
-- R.routeAim = its area ID (saved: RT.SetAim).
function RT.Aim(z)
	if type(z) ~= "table" then return end
	RT.SetNext(nil)
	RT.StopTrip()
	if R.routeAim == z.area and not R.routeAimAuto then RT.SetAim(nil) else RT.SetAim(z.area, R.route and R.route.area) end
	RT.Refresh()
end

-- "Westfall: 3 quests to pick up, 1 in your log · about 4 min away"
function RT.WhereText(z)
	local bits = {}
	if z.quests > 0 then bits[#bits + 1] = z.quests .. (z.quests == 1 and " quest" or " quests") .. " to pick up" end
	-- The quests they open, and the ones the zone's XP gets you to (the player, 2026-11-28).
	if (z.after or 0) > 0 then bits[#bits + 1] = "+" .. z.after .. " after them" end
	if z.inLog > 0 then bits[#bits + 1] = z.inLog .. " in your log" end
	-- Its quests' levels, on the first count (the player, 2026-11-29: why nine quests in Desolace beat a
	-- dozen in Duskwood): "3 quests to pick up (level 30–36), +6 after them".
	if z.low and z.high and bits[1] and (z.quests or 0) + (z.after or 0) > 0 then
		bits[1] = bits[1] .. " (level " .. (z.low == z.high and z.low or (z.low .. "–" .. z.high)) .. ")"
	end
	-- (the player, 2026-11-19: Ashenvale's "about 12 min away" didn't say it's over the sea)
	local how = z.how == "fly" and " away by flight" or (z.how == "hearth" and " away by hearthstone")
		or (z.how == "boat" and " away by boat") or " away"
	local ph = RT.PerHour(z.xph)
	-- What it's worth: "~1.3 levels" (the player, 2026-11-29: a level or two in a zone).
	local lv = z.levels and z.levels >= 0.05 and (" · " .. RT.LevelsText(z.levels)) or ""
	return table.concat(bits, ", ") .. lv .. (ph and (" · |cff19ff19" .. ph .. "|r") or "") .. (z.minutes and (" · about " .. z.minutes .. " min" .. how) or "")
end

-- The zone the arrow heads for: the one the player chose (Aim), else the one noted next when this
-- one was done (a trip's next, RT.SetNext), else nil.
function RT.NextZone(route)
	local nxt = not R.routeAim and RT.GetNext()
	local want = R.routeAim or (nxt and route and nxt.from == route.area and nxt.to)
	if not want then return nil end
	for _, z in ipairs(route and route.where or {}) do if z.area == want then return z end end
	-- Not in Where next's list (a zone a plan heads back to, with too few quests left to be listed): the
	-- zone itself, its map's middle, so the way there still shows.
	local map = DG().MapForArea(want)
	local name = map and ZoneName(want)
	if not map or not name then return nil end
	route.nextShell = route.nextShell and route.nextShell.area == want and route.nextShell
		or { area = want, zone = name, map = map, spot = { zone = want, x = 50, y = 50 }, quests = 0, inLog = 0, after = 0 }
	return route.nextShell
end

-- On the way to the zone the player chose (in another zone): that zone, else nil. The steps here are
-- set aside meanwhile: the arrow, the band, the map and the minimap show the way there.
function RT.Traveling(route)
	route = route or R.route
	if not R.routeAim or not route or route.nowhere or route.prep or route.classLine or route.area == R.routeAim then return nil end
	return RT.NextZone(route)
end

-- A class questline to point to while questing (the player, 2026-11-20): the first open now whose
-- step isn't in the log yet (one in the log is on the route already, or under Elsewhere). nil in
-- another mode.
function RT.ClassReady(route)
	if not route or route.prep or route.classLine or route.nowhere or not DG().ClassLines then return nil end
	for _, l in ipairs(DG().ClassLines() or {}) do
		if not l.current.at and not l.current.inLog and not l.low then return l end
	end
	return nil
end

-- Dungeons to point to while questing (the player, 2026-11-28: "could Where next also have dungeon
-- recommendations"): the ones with quests in the log or to pick up now, at the level (the Route tab's
-- Prep list), the most to do first; at most RT.WHERE_DUNGEONS. { { name, range, log, now } }.
RT.WHERE_DUNGEONS = 2
function RT.DungeonPicks()
	local D = DG()
	if not (D and D.Quests and D.FromLog and D.AtLevel) then return {} end
	local out, seen = {}, {}
	local function Add(name, low, high)
		local key = D.Norm(name)
		if seen[key] then return end
		seen[key] = true
		local ok, qs = pcall(D.Quests, name)
		if not ok or not qs or (qs.total or 0) == 0 then return end
		local now = 0
		-- Only those whose giver has a spot (the player, 2026-11-28: Excavation Site: Wetlands said "2 to pick
		-- up", Fallen in the Fen from an NPC inside and Lost Relic Carry from an item a boss drops).
		for _, q in ipairs(qs.pickup or {}) do if not q.after and not q.at and q.spot then now = now + 1 end end
		local log = #(qs.log or {})
		if log + now == 0 then return end
		out[#out + 1] = { name = name, range = D.Range(low, high), log = log, now = now }
	end
	for _, d in ipairs(D.FromLog() or {}) do Add(d.name, d.low, d.high) end
	for _, d in ipairs(D.AtLevel() or {}) do Add(d.name, d.low, d.high) end
	table.sort(out, function(a, b)
		local sa, sb = 2 * a.log + a.now, 2 * b.log + b.now
		if sa ~= sb then return sa > sb end
		return a.name < b.name
	end)
	while #out > RT.WHERE_DUNGEONS do table.remove(out) end
	return out
end
-- "Excavation Site: Wetlands (24–29) · 3 in your log, 2 to pick up"
function RT.DungeonText(d)
	local bits = {}
	if d.log > 0 then bits[#bits + 1] = d.log .. " in your log" end
	if d.now > 0 then bits[#bits + 1] = d.now .. " to pick up" end
	return "|cff66bbffDungeon:|r |cffffd100" .. ns.Escape(d.name) .. "|r" .. (d.range and (" (" .. d.range .. ")") or "") .. " · " .. table.concat(bits, ", ")
end

-- The other zones for the tracker: the best few, always (the player, 2026-11-19: in Loch Modan with
-- steps left, Wetlands couldn't be chosen; it showed only once few were left), the chosen one among them.
-- Fastest leveling: the best zone, when it's RT.FAST_NUDGE times faster than questing here (both as
-- Where next weighs them): { faster, to = zone, here, there }, or nil.
function RT.Faster(route)
	if not RT.FastOn() or not route or route.prep or route.classLine then return nil end
	local mine, best
	for _, z in ipairs(route.where or {}) do
		if z.here then mine = z elseif not best and z.xph then best = z end
	end
	local here = (mine and mine.xph) or RT.RoutePace(route)
	if not best or not here or here <= 0 or best.xph < here * RT.FAST_NUDGE then return nil end
	return { faster = true, to = best, here = here, there = best.xph }
end
function RT.WhereLines(route)
	local out = {}
	local aimed
	for _, z in ipairs(route.where or {}) do
		if not z.here then
			if #out < RT.WHERE_ZONES then out[#out + 1] = z
			elseif R.routeAim and z.area == R.routeAim then aimed = z end
		end
	end
	if aimed then out[#out] = aimed end
	return out
end

-- The current step: the first stop not done and not skipped, with its number.
function RT.Current()
	local route = R.route
	if not route then return nil end
	R.routeSkip = R.routeSkip or {}
	for i, s in ipairs(route.stops) do
		if not RT.StopDone(s) and not RT.Skipped(s) then return s, i end
	end
	return nil
end

-- A stop's number on the route (as on the map), or nil.
function RT.StopIndex(st)
	for i, s2 in ipairs(R.route and R.route.stops or {}) do if s2 == st then return i end end
	return nil
end

-- Steps still to do after the current one, at most n.
function RT.UpNext(n)
	local out, seen = {}, false
	local cur = RT.Current()
	for _, s in ipairs(R.route and R.route.stops or {}) do
		if s == cur then seen = true
		elseif seen and not RT.StopDone(s) and not RT.Skipped(s) then
			out[#out + 1] = s
			if #out >= (n or RT.NEXT_SHOWN) then break end
		end
	end
	return out
end

-- What's left (the player, 2026-11-20: "Step 3 of 25" was the current step's place in a list that
-- starts again at each rebuild, and counted the skipped): "22 steps left", "22 steps left · 2 skipped",
-- or "" with nothing left.
-- short: the route window's header (the player, 2026-11-30: the long one ran into the title): what's
-- left out only; the mode is said on the pace line.
function RT.LeftText(short)
	local left, skipped = 0, 0
	for _, s in ipairs(R.route and R.route.stops or {}) do
		if not RT.StopDone(s) then
			if RT.Skipped(s) then skipped = skipped + 1 else left = left + 1 end
		end
	end
	if left == 0 then return "" end
	-- Fastest leveling said while it's on, what it left out or not (the player, 2026-11-29: "didn't see
	-- any change").
	local _, out = RT.FastLeftOut()
	local route = R.route
	local fast = RT.FastOn() and route and not route.prep and not route.classLine
		and (short and (out > 0 and (" · " .. out .. " left out") or "")
			or (" · Fastest leveling: " .. (out > 0 and (out .. (out == 1 and " quest" or " quests") .. " left out") or "all worth doing"))) or ""
	return left .. (left == 1 and " step left" or " steps left") .. (skipped > 0 and (" · " .. skipped .. " skipped") or "") .. fast
end

-- How many of the route's stops are done (or skipped).
function RT.Progress()
	local done, total = 0, 0
	for _, s in ipairs(R.route and R.route.stops or {}) do
		total = total + 1
		if RT.StopDone(s) or RT.Skipped(s) then done = done + 1 end
	end
	return done, total
end

-- One line for a goal: "Pick up Collecting Memories", "Do Oh Brother...: 0/1 Foreman Thistlenettle's
-- Explorers' League Badge", "Turn in Wanted: Lieutenant Fangore to Magistrate Solomon".
-- A quest's level in the game's difficulty colour, "[28] " (the player, 2026-11-19: shown by a pick up).
function RT.LevelTag(level)
	level = tonumber(level)
	if not level then return "" end
	local c = Try(rawget(_G, "GetQuestDifficultyColor"), level)
	local function B(v) return math.max(0, math.min(255, math.floor((tonumber(v) or 1) * 255 + 0.5))) end
	local hex = type(c) == "table" and string.format("|cff%02x%02x%02x", B(c.r), B(c.g), B(c.b)) or "|cffffffff"
	return hex .. "[" .. level .. "]|r "
end
-- A quest's XP on its line (the player, 2026-11-28: "display XP rewards of the quests in the route"):
-- " · 1,450 XP" in grey, from the route's own figures, or "".
function RT.XPTag(q)
	local x = R.route and R.route.xp and R.route.xp[q]
	local t = x and RT.XPText(x)
	return t and (" |cff888888· " .. t .. "|r") or ""
end
-- A timed quest's mark: the game shows its clock, the route says not to leave it for later.
function RT.TimedTag(q)
	return (R.route and R.route.timed and R.route.timed[q]) and " |cffff8800(timed)|r" or ""
end
function RT.GoalText(g)
	if g.kind == "enter" then return "Enter " .. ns.Escape(g.title) .. (g.to and (" |cff888888(" .. ns.Escape(g.to) .. ")|r") or "") end
	if g.kind == "pickup" and g.startItem then
		return "Loot " .. ns.Escape(g.startItem) .. (g.startFrom and (" from " .. ns.Escape(g.startFrom)) or "")
			.. " to start " .. RT.LevelTag(g.level) .. ns.Escape(g.title) .. RT.XPTag(g.q)
	end
	if g.kind == "pickup" then return "Pick up " .. RT.LevelTag(g.level) .. ns.Escape(g.title) .. (g.fromName and (" from " .. ns.Escape(g.fromName)) or "") .. RT.XPTag(g.q) .. (g.later and " |cff888888(for later)|r" or "") end
	if g.kind == "turnin" then return "Turn in " .. ns.Escape(g.title) .. (g.to and (" to " .. ns.Escape(g.to)) or "") .. RT.XPTag(g.q) .. RT.TimedTag(g.q) end
	local left = ns.Quests and ns.Quests.Left and ns.Quests.Left({ obj = ns.State and ns.State.Objectives and ns.State.Objectives(g.q) }) or nil
	if g.here then return ns.Escape(g.title) .. ": " .. (left or (g.said and ns.Escape(g.said)) or "do it here") .. RT.TimedTag(g.q) end
	if g.buy and g.sub then
		if g.drop then
			local have, need = RT.ItemCount(g.q, g.buy)
			return ns.Escape(g.title) .. ": get " .. ns.Escape(g.buy) .. (have and (" |cff888888" .. have .. "/" .. need .. "|r") or "") .. RT.MoreNote(g, "get")
		end
		if g.take then return ns.Escape(g.title) .. ": take " .. ns.Escape(g.buy) .. " |cff888888(on the ground)|r" .. RT.MoreNote(g, "take") end
		if g.none and g.empty then
			return ns.Escape(g.title) .. ": get " .. ns.Escape(g.buy) .. " |cff888888(" .. ns.Escape(g.empty) .. " has none right now: try the Auction House or an engineer)|r" .. RT.MoreNote(g, "get")
		end
		if g.none then return ns.Escape(g.title) .. ": get " .. ns.Escape(g.buy) .. " |cff888888(no seller known)|r" .. RT.MoreNote(g, "get") end
		return ns.Escape(g.title) .. ": buy " .. ns.Escape(g.buy) .. (g.from and (" |cff888888from " .. ns.Escape(g.from) .. "|r") or "") .. RT.MoreNote(g, "buy")
	end
	if g.buy then
		if g.empty then
			return ns.Escape(g.title) .. ": " .. (left or ("get " .. ns.Escape(g.buy)))
				.. " |cff888888(" .. ns.Escape(g.empty) .. " has none right now: try the Auction House or an engineer)|r"
		end
		-- Two sellers or more: each item still needed, from its own.
		if type(g.buys) == "table" and #g.buys > 1 then
			local bits = {}
			local takes = {}
			for _, b in ipairs(g.buys) do
				if not RT.ItemHad(g.q, b.item) then
					if b.take then takes[#takes + 1] = "take " .. ns.Escape(b.item or "?") .. " |cff888888(on the ground)|r"
					elseif b.none then takes[#takes + 1] = "get " .. ns.Escape(b.item or "?") .. " |cff888888(no seller known)|r"
					else bits[#bits + 1] = ns.Escape(b.item or "?") .. " |cff888888from " .. ns.Escape(b.name or "?") .. "|r" end
				end
			end
			if #bits > 0 or #takes > 0 then
				return ns.Escape(g.title) .. ": " .. (#bits > 0 and ("buy " .. table.concat(bits, ", ")) or "")
					.. ((#bits > 0 and #takes > 0) and "; " or "") .. table.concat(takes, "; ")
			end
		end
		return ns.Escape(g.title) .. ": " .. (left or ("get " .. ns.Escape(g.buy)))
			.. (g.from and (" |cff888888(sold by " .. ns.Escape(g.from) .. ")|r") or "") .. RT.MoreNote(g, "buy")
	end
	return ns.Escape(g.title) .. (left and (": " .. left) or "") .. RT.TimedTag(g.q)
end

-- A stop's goals still to do, grouped: the pick ups from one NPC, the turn-ins to one NPC, the
-- objectives here (the player, 2026-11-19: one captain's thirteen pick ups and three turn-ins were
-- sixteen lines). { { kind, to, goals } }, in the stop's order.
function RT.Groups(st, all)
	local out, last, lastKey = {}, nil, nil
	for _, g in ipairs(st.goals) do
		if (all or not RT.GoalDone(g)) and not RT.GoalOff(g) then
			local key = g.kind .. "|" .. (g.kind == "do" and "" or (g.to or ""))
			if key ~= lastKey then
				last = { kind = g.kind, to = g.kind ~= "do" and g.to or nil, goals = {} }
				out[#out + 1], lastKey = last, key
			end
			last.goals[#last.goals + 1] = g
		end
	end
	return out
end

-- A group's line: the goal's own for one; "Pick up 13 quests from Field Captain Palandar" for many.
function RT.GroupText(gr)
	local n = #gr.goals
	if n == 1 then return RT.GoalText(gr.goals[1]) end
	local function Total()
		local sum, seen = 0, {}
		for _, g in ipairs(gr.goals) do
			if not seen[g.q] then seen[g.q] = true; sum = sum + (R.route and R.route.xp and R.route.xp[g.q] or 0) end
		end
		local t = RT.XPText(sum)
		return t and (" |cff888888· " .. t .. "|r") or ""
	end
	if gr.kind == "pickup" then return "Pick up " .. n .. " quests" .. (gr.to and (" from " .. ns.Escape(gr.to)) or "") .. Total() end
	if gr.kind == "turnin" then return "Turn in " .. n .. " quests" .. (gr.to and (" to " .. ns.Escape(gr.to)) or "") .. Total() end
	local items, same = {}, true
	for _, g in ipairs(gr.goals) do
		if not (g.sub and g.buy) or g.q ~= gr.goals[1].q then same = false end
		items[#items + 1] = ns.Escape(g.buy or "?")
	end
	if same then return ns.Escape(gr.goals[1].title) .. ": get " .. table.concat(items, ", ") .. " here" end
	return "Objectives of " .. n .. " quests here"
end

-- The names under a many-quest line: the first few, then how many more.
function RT.GroupNames(gr, max)
	max = max or 3
	if #gr.goals < 2 then return nil end
	-- Each quest once (the player, 2026-11-22: one quest's four fragments, a goal each, read "Uncovering the Past,
	-- Uncovering the Past, Uncovering the Past, +1 more"); one quest alone needs no names under its own line.
	local names, seen, distinct = {}, {}, 0
	for _, g in ipairs(gr.goals) do
		if not seen[g.q] then
			seen[g.q] = true
			distinct = distinct + 1
			if #names < max then names[#names + 1] = (g.kind == "pickup" and RT.LevelTag(g.level) or "") .. ns.Escape(g.title) end
		end
	end
	if distinct < 2 then return nil end
	local more = distinct - #names
	return table.concat(names, ", ") .. (more > 0 and (", +" .. more .. " more") or "")
end

-- What else a stop holds, after the groups a line shows (the player, 2026-11-19: "(+2)" at the end of
-- Up next's rows wasn't descriptive): " (also here: 2 to pick up, 1 to turn in)", or "".
local function AlsoBits(groups, from)
	local n = { turnin = 0, pickup = 0, ["do"] = 0, enter = 0 }
	for k = from or 2, #groups do
		local gr = groups[k]
		n[gr.kind] = (n[gr.kind] or 0) + #gr.goals
	end
	local bits = {}
	if n.turnin > 0 then bits[#bits + 1] = n.turnin .. " to turn in" end
	if n.pickup > 0 then bits[#bits + 1] = n.pickup .. " to pick up" end
	if n["do"] > 0 then bits[#bits + 1] = n["do"] .. (n["do"] == 1 and " objective" or " objectives") end
	if n.enter > 0 then bits[#bits + 1] = "the way in" end
	return bits
end
function RT.AlsoText(groups, from)
	local bits = AlsoBits(groups, from)
	if #bits == 0 then return "" end
	return " |cff888888(also here: " .. table.concat(bits, ", ") .. ")|r"
end
-- The same as a line of its own, under a row (the player, 2026-11-19: "better as subtext as a line
-- underneath"): "Also here: 2 to pick up", or nil.
function RT.AlsoLine(st)
	local bits = AlsoBits(RT.Groups(st), 2)
	if #bits == 0 then return nil end
	return "Also here: " .. table.concat(bits, ", ")
end

-- A stop in one short line (Up next): its first group, and what else is done there.
RT.LOW_TAG = " |cff888888(worth skipping? little XP for the walk)|r"
-- short: without what else is done there (the tracker puts that on a line underneath).
function RT.StopText(st, short)
	local groups = RT.Groups(st)
	if #groups == 0 then return "" end
	return RT.StopZone(st) .. RT.GroupText(groups[1]) .. RT.StopTags(st) .. (short and "" or RT.AlsoText(groups, 2)) .. (RT.StopLow(st) and RT.LOW_TAG or "")
end
-- " (class quest)", " (upgrade: Hands)": what makes a stop worth more than its XP.
function RT.StopTags(st)
	local class, up, hard
	local ups = R.route and R.route.ups or {}
	local hards = R.route and R.route.hard or {}
	for _, g in ipairs(st.goals or {}) do
		if g.class then class = true end
		if ups[g.q] then up = ups[g.q] end
		if hards[g.q] and not RT.GoalDone(g) then hard = math.max(hard or 0, hards[g.q]) end
	end
	return (class and " |cffff9933(class quest)|r" or "") .. (up and (" |cff19ff19(upgrade: " .. ns.Escape(up) .. ")|r") or "")
		.. (hard and (" |cffff8040(level " .. hard .. ": hard for now)|r") or "")
end

-- Quests RT.HARD_ABOVE levels or more above you (the player, 2026-12-05: step 1 was The Hidden Key's
-- turn-in, level 37 at 33, among Kurzen mobs; complete, so let through at any level): { [q] = level },
-- and with the ones worth skipping, the ones whose stops come later in the order (RT.LOW_LATER), by
-- which time you've levelled. A pick up for later isn't hard: it's only picked up.
RT.HARD_ABOVE = 3
function RT.Hard(stops, level, log, low)
	local Q = L()
	local hard, late = {}, {}
	for q in pairs(low or {}) do late[q] = true end
	for _, st in ipairs(stops) do
		for _, g in ipairs(st.goals) do
			if g.q and g.q > 0 and hard[g.q] == nil and not g.later then
				local ql = tonumber(g.level) or (log and log[g.q] and tonumber(log[g.q].level)) or (Q and tonumber((Try(Q.Quest.questLevel, g.q)))) or nil
				hard[g.q] = (ql and ql >= level + RT.HARD_ABOVE) and ql or false
			end
		end
	end
	for q, ql in pairs(hard) do if ql then late[q] = true else hard[q] = nil end end
	return hard, late
end

-- The hard ones last (seen in game, 2026-12-05: The Hidden Key's turn-in, level 37 at 33, stayed
-- step 1: the strongbox was 311 yards away, and a dearer way there, RT.LOW_LATER, still left it the
-- nearest). A stop with only hard quests' goals goes after the rest, with what must follow it; one
-- with other goals too stays (you're there anyway). → the order.
function RT.HardLast(order, hard, here, rules)
	if not next(hard or {}) then return order end
	local move = {}
	for _, s in ipairs(order) do if RT.StopLow(s, hard) then move[s] = true end end
	if not next(move) then return order end
	local at = {}
	for _, s in ipairs(order) do for _, g in ipairs(s.goals or {}) do at[RT.GoalKey(g)] = s end end
	local grew = true
	while grew do
		grew = false
		for _, r in ipairs(rules or {}) do
			local a, b = at[r[1]], at[r[2]]
			if a and b and move[a] and not move[b] then move[b] = true; grew = true end
		end
	end
	local head, tail, placed = {}, {}, {}
	for _, s in ipairs(order) do
		if move[s] then tail[#tail + 1] = s
		else
			head[#head + 1] = s
			for _, g in ipairs(s.goals or {}) do placed[RT.GoalKey(g)] = true end
		end
	end
	if #head == 0 then return order end
	for _, s in ipairs(RT.Order(tail, head[#head], here, rules or {}, nil, placed)) do head[#head + 1] = s end
	return head
end

-- Skip the current step (the player's Next); Back brings the last one skipped back.
-- A quest off the route (its pick up skipped): R.routeSkipQ[q]. Its goals leave every stop; a stop
-- with nothing else to do counts as skipped.
function RT.GoalOff(g) return (R.routeSkipQ and g and g.q and R.routeSkipQ[g.q]) and true or false end
function RT.StopOff(s)
	local any = false
	for _, g in ipairs(s.goals or {}) do
		if RT.GoalOff(g) then any = true elseif not RT.GoalDone(g) then return false end
	end
	return any
end
function RT.Skipped(s) return (R.routeSkip and R.routeSkip[s.key]) or RT.StopOff(s) end

-- Skipping a step skips what needs it (the player, 2026-11-20: a skipped pick up left its objective
-- and turn-in on the route; "effectively any required step of a quest"). A pick up or an objective:
-- the quest is off the route (its turn-in with it), and the follow-ups it opens, down the chain. A
-- turn-in: the follow-ups it opens (its objective stays: it can still be done and handed in later).
-- Returns what it took ({ quests }), for Back and Unskip.
local function Cascade(s)
	local route = R.route
	if not route then return nil end
	local Q, opens, log = {}, {}, R.routeLog or {}
	for _, g in ipairs(s.goals or {}) do
		if (g.kind == "pickup" or g.kind == "do") and g.q and g.q > 0 and not RT.GoalOff(g) then Q[g.q] = true
		elseif g.kind == "turnin" then opens[g.q] = true end
	end
	local grew = true
	while grew do
		grew = false
		for _, r in ipairs(route.rules or {}) do
			local ka, qa = tostring(r[1]):match("^(%a+):(%d+)$")
			local kb, qb = tostring(r[2]):match("^(%a+):(%d+)$")
			qa, qb = tonumber(qa), tonumber(qb)
			if ka == "turnin" and kb == "pickup" and (Q[qa] or opens[qa]) and not Q[qb] and not log[qb] then Q[qb] = true; grew = true end
		end
	end
	if not next(Q) then return nil end
	R.routeSkipQ = R.routeSkipQ or {}
	local took = { quests = {} }
	for q in pairs(Q) do R.routeSkipQ[q] = true; took.quests[#took.quests + 1] = q end
	return took
end
local function Uncascade(took)
	for _, q in ipairs(took and took.quests or {}) do if R.routeSkipQ then R.routeSkipQ[q] = nil end end
end

function RT.Skip()
	local s = RT.Current()
	if not s then return end
	R.routeSkip = R.routeSkip or {}
	R.routeSkip[s.key] = true
	R.routeSkipped = R.routeSkipped or {}
	s.took = Cascade(s)
	table.insert(R.routeSkipped, s)
	RT.Refresh()
end
function RT.SetSkip(key, on)
	R.routeSkip = R.routeSkip or {}
	R.routeSkipped = R.routeSkipped or {}
	if on and not R.routeSkip[key] then
		R.routeSkip[key] = true
		for _, s in ipairs(R.route and R.route.stops or {}) do
			if s.key == key then s.took = Cascade(s); table.insert(R.routeSkipped, s) end
		end
	elseif not on then
		R.routeSkip[key] = nil
		for k = #R.routeSkipped, 1, -1 do
			if R.routeSkipped[k].key == key then Uncascade(R.routeSkipped[k].took); table.remove(R.routeSkipped, k) end
		end
		-- A stop off with its quest: Unskip undoes the skip that took the quest off.
		local off = {}
		for _, st in ipairs(R.route and R.route.stops or {}) do
			if st.key == key then for _, g in ipairs(st.goals) do if RT.GoalOff(g) then off[g.q] = true end end end
		end
		for k = #R.routeSkipped, 1, -1 do
			local e = R.routeSkipped[k]
			local hit = false
			for _, q in ipairs(e.took and e.took.quests or {}) do if off[q] then hit = true end end
			if hit then R.routeSkip[e.key] = nil; Uncascade(e.took); table.remove(R.routeSkipped, k) end
		end
	end
	RT.Refresh()
end
function RT.Back()
	local list = R.routeSkipped
	if not list or #list == 0 then
		-- Nothing skipped by hand: the quests Fastest leveling left out come back.
		if RT.FastBack() then RT.Refresh() end
		return
	end
	local s = table.remove(list)
	R.routeSkip[s.key] = nil
	Uncascade(s.took)
	RT.Refresh()
end

---------------------------------------------------------------------------
-- Keeping it current
---------------------------------------------------------------------------

-- Something changed what the route should be (the log, the zone, a level): rebuilt a moment later,
-- once however many events came, never in combat (it waits for the fight to end).
-- On a flight path (the player, 2026-11-19: the route kept changing to each zone flown over): the
-- route holds still, and is built again where the player lands.
function RT.OnTaxi() return Try(rawget(_G, "UnitOnTaxi"), "player") and true or false end
function RT.Landed()
	R.routeAfterTaxi = nil
	R.routePlan, R.routeWay, R.routeTrailWay, R.routeWhere = nil, nil, nil, nil
	RT.Dirty()
end
ns.On("PLAYER_CONTROL_GAINED", function() if R.routeAfterTaxi and not RT.OnTaxi() then RT.Landed() end end)
-- Taken off: the way there and the map say so (the plan itself holds still).
ns.On("PLAYER_CONTROL_LOST", function()
	C_Timer.After(0.5, function() if RT.OnTaxi() and RT.Shown() then pcall(RT.Refresh) end end)
end)

function RT.Dirty()
	if RT.OnTaxi() then R.routeAfterTaxi = true; return end
	if not RT.Shown() then R.routeStale = true; return end
	if R.routeTimer then return end
	R.routeTimer = true
	C_Timer.After(RT.REBUILD_DELAY, function()
		R.routeTimer = nil
		if InCombat() then R.routeStale = true; return end
		-- A rebuild asked for just before takeoff waits for the landing too.
		if RT.OnTaxi() then R.routeAfterTaxi = true; return end
		RT.Build()
		RT.Refresh()
	end)
end

-- Progress changed (an objective ticked, an item looted): the tracker drawn again, the order kept.
function RT.Refresh()
	if RT.Shown() and RT.Draw then RT.Draw() end
	local P = ns.Panel
	if P and P.tab == "route" and P.Soon then P.Soon() end
end

function RT.Shown() return RT.frame and RT.frame:IsShown() and true or false end

-- Quests not in this version of the game (the player, 2026-11-19: Season of Discovery's Duskwood
-- Missions and their Field Captain Palandar are in the quest database, not in Forever; the server even
-- knows their titles, and nothing in the data marks them). Questie keeps a hand-made list of the quests
-- it hides on each version (QuestieCorrections.hiddenQuests): read when Questie is loaded, read only,
-- by the maintainer's choice (2026-11-19) the one exception to "only QuestieDB's and Auctionator's
-- public interfaces"; a list it stops keeping there is simply not read. Without Questie, on WoW
-- Forever: Season of Discovery's quest ids (the 76000s to 91000s), a rough fallback.
RT.SOD_FROM, RT.SOD_TO = 76000, 91999
local function QuestieHidden()
	local loader = rawget(_G, "QuestieLoader")
	local mods = type(loader) == "table" and rawget(loader, "_modules")
	local qc = type(mods) == "table" and rawget(mods, "QuestieCorrections")
	local hidden = type(qc) == "table" and rawget(qc, "hiddenQuests")
	if type(hidden) == "table" and next(hidden) ~= nil then return hidden end
	return nil
end
function RT.IsForever()
	local iface = select(4, Try(GetBuildInfo))
	iface = tonumber(iface)
	return iface ~= nil and iface >= 16000 and iface < 17000
end
function RT.Hidden(id)
	-- Questie's own word first, either way; a quest it doesn't name, on Forever, by the id: Season of
	-- Discovery's (the player, 2026-11-20: Questie's list doesn't name Goblin Lockpicks or The Eye of
	-- Bhossca, 78270 and 78676, and they came through as class quests).
	local ok, hidden = pcall(QuestieHidden)
	if ok and hidden then
		local v = hidden[id]
		if v ~= nil then return v ~= false end
	end
	return RT.IsForever() and id >= RT.SOD_FROM and id <= RT.SOD_TO or false
end

-- Does the game server have this quest at all? (The player, 2026-11-19: the quest database has
-- Season of Discovery's Duskwood Missions and their Field Captain Palandar; Forever has neither,
-- and the route sent the player to an empty spot. The server knows "Wolves at Our Heels" and not
-- "Duskwood Mission I".) The game answers with the quest's title once it has it; a quest it's never
-- heard of stays without one. Asked once per quest and kept (SpellmindDB.routeKnown); a quest not
-- answered yet is left out until it is, so nothing unknown is ever a step.
RT.ASK_PER_BUILD = 40
RT.ASK_WAIT = 5 -- seconds before a quest still without a title counts as unknown (no load event)
function RT.Known(id)
	ns.db.routeKnown = ns.db.routeKnown or {}
	local known = ns.db.routeKnown[id]
	if known ~= nil then return known end
	local QL = C_QuestLog
	local title = QL and type(QL.GetTitleForQuestID) == "function" and Try(QL.GetTitleForQuestID, id) or nil
	if type(title) == "string" and title ~= "" then ns.db.routeKnown[id] = true; return true end
	R.routeAsked = R.routeAsked or {}
	local asked = R.routeAsked[id]
	if asked then
		if GetTime() - asked >= RT.ASK_WAIT and not (QL and type(QL.RequestLoadQuestByID) == "function") then
			ns.db.routeKnown[id] = false
		end
		return false
	end
	R.routeAskedNow = (R.routeAskedNow or 0) + 1
	if R.routeAskedNow > RT.ASK_PER_BUILD then return false end
	R.routeAsked[id] = GetTime()
	if QL and type(QL.RequestLoadQuestByID) == "function" then pcall(QL.RequestLoadQuestByID, id)
	else C_Timer.After(RT.ASK_WAIT + 0.5, function() RT.Dirty() end) end
	return false
end
ns.On("QUEST_DATA_LOAD_RESULT", function(_, id, ok)
	if type(id) ~= "number" or not (R.routeAsked and R.routeAsked[id]) then return end
	ns.db.routeKnown = ns.db.routeKnown or {}
	ns.db.routeKnown[id] = ok and true or false
	R.routeAsked[id] = nil
	if DG() then DG().classCache = nil end
	if ok then RT.Dirty() end
end)

-- What a quest giver really offers (the player, 2026-11-19: Field Captain Palandar's eighteen
-- Season of Discovery missions are in the quest database, and Questie itself hides them): when the
-- player talks to an NPC the route sends them to for a pick up, a pick up he doesn't offer is left
-- out, and remembered until the character's next level (one may open then).
-- SpellmindDB.routeNotOffered = { [questID] = the level it wasn't offered at }.
function RT.NotOffered(id)
	local t = ns.db and ns.db.routeNotOffered
	local at = t and t[id]
	return at ~= nil and at >= Level()
end

-- The quests the NPC in front of the player offers now: { [questID] = true }, { [title] = true }.
local function Offered(event)
	local ids, titles = {}, {}
	if event == "QUEST_DETAIL" then
		local id = Try(GetQuestID)
		if type(id) == "number" and id > 0 then ids[id] = true end
		local t = Try(GetTitleText)
		if type(t) == "string" then titles[t] = true end
	elseif event == "QUEST_GREETING" then
		for i = 1, tonumber((Try(GetNumAvailableQuests))) or 0 do
			local t = Try(GetAvailableTitle, i)
			if type(t) == "string" then titles[t] = true end
			if type(GetAvailableQuestInfo) == "function" then
				local r = { pcall(GetAvailableQuestInfo, i) }
				if r[1] and type(r[6]) == "number" then ids[r[6]] = true end
			end
		end
	else
		local G = rawget(_G, "C_GossipInfo")
		for _, q in ipairs(G and type(G.GetAvailableQuests) == "function" and Try(G.GetAvailableQuests) or {}) do
			if type(q) == "table" then
				if type(q.questID) == "number" then ids[q.questID] = true end
				if type(q.title) == "string" then titles[q.title] = true end
			end
		end
	end
	return ids, titles
end

function RT.OnGiver(event)
	local route = R.route
	if not route then return end
	-- The NPC by his id, from his GUID (only ns.Redact ever reads a unit's name: the privacy rule).
	local guid = Try(UnitGUID, "npc")
	local npc = type(guid) == "string" and tonumber(guid:match("^%a+%-%d+%-%d+%-%d+%-%d+%-(%d+)")) or nil
	if not npc then return end
	local ids, titles = Offered(event)
	local who
	-- A single-quest window shows one quest, not all he offers: it only confirms, never rules out.
	local single = event == "QUEST_DETAIL"
	ns.db.routeNotOffered = ns.db.routeNotOffered or {}
	-- Whatever he does offer is his, whether the route has it or not (an earlier "doesn't" forgotten).
	local cleared = false
	for id in pairs(ids) do
		if ns.db.routeNotOffered[id] then ns.db.routeNotOffered[id] = nil; cleared = true end
	end
	-- A follow-up the route plans after a turn-in can't be offered yet (the player, 2026-11-19: talking to
	-- Calor to turn in Worgen in the Woods marked its next part as one he doesn't give).
	local function Waits(q)
		for _, p in ipairs((route.after or {})[q] or {}) do if not Done(p) then return true end end
		return false
	end
	local dropped = 0
	for _, st in ipairs(route.stops or {}) do
		for _, g in ipairs(st.goals) do
			if g.kind == "pickup" and g.fromID == npc and not RT.GoalDone(g) and not Waits(g.q) then
				who = who or g.to
				if ids[g.q] or titles[g.title] then
					ns.db.routeNotOffered[g.q] = nil
				elseif not single then
					ns.db.routeNotOffered[g.q] = Level()
					dropped = dropped + 1
				end
			end
		end
	end
	if dropped > 0 then
		ns.Chat.System(ns.Escape(who or "This quest giver") .. " doesn't offer " .. dropped .. " of the quests the route had for him; they're off the route until your next level.")
	end
	if dropped > 0 or cleared then
		if not InCombat() then RT.Build() end
		RT.Refresh()
	end
end
for _, ev in ipairs({ "GOSSIP_SHOW", "QUEST_GREETING", "QUEST_DETAIL" }) do
	ns.On(ev, function() pcall(RT.OnGiver, ev) end)
end

-- A merchant the route sends the player to buy from: when the item isn't in his list (limited stock
-- sells out; the player, 2026-11-19), that step moves off the route for the session, and a line says
-- so; when it is, any earlier "none" is forgotten.
function RT.OnMerchant()
	local route = R.route
	if not route then return end
	local guid = Try(UnitGUID, "npc")
	local npc = type(guid) == "string" and tonumber(guid:match("^%a+%-%d+%-%d+%-%d+%-%d+%-(%d+)")) or nil
	if not npc then return end
	local have = {}
	for i = 1, math.min(tonumber((Try(GetMerchantNumItems))) or 0, 200) do
		local link = Try(GetMerchantItemLink, i)
		local id = type(link) == "string" and tonumber(link:match("item:(%d+)")) or nil
		if id then have[id] = true end
	end
	ns.db.routeNoStock = ns.db.routeNoStock or {}
	local stock = ns.db.routeNoStock
	local gone
	for _, s in ipairs(route.stops or {}) do
		for _, g in ipairs(s.goals) do
			if g.buyID and g.fromID == npc then
				local key = npc .. ":" .. g.buyID
				if have[g.buyID] then stock[key] = nil
				elseif not RT.NoStock(npc, g.buyID) then stock[key] = time(); gone = gone or g end
			end
		end
	end
	if gone then
		ns.Chat.System(ns.Escape(gone.from or "This vendor") .. " has no " .. ns.Escape(gone.buy) .. " right now (it's limited stock, or not sold here). Try the Auction House or an engineer; the route moves on.")
		if not InCombat() then RT.Build() end
		RT.Refresh()
	end
end
ns.On("MERCHANT_SHOW", function() pcall(RT.OnMerchant) end)

for _, ev in ipairs({ "QUEST_ACCEPTED", "QUEST_TURNED_IN", "QUEST_REMOVED", "ZONE_CHANGED_NEW_AREA", "PLAYER_LEVEL_UP", "GROUP_ROSTER_UPDATE" }) do
	ns.On(ev, function() R.routeWhere = nil; RT.Dirty() end)
end
for _, ev in ipairs({ "QUEST_LOG_UPDATE", "QUEST_WATCH_UPDATE", "BAG_UPDATE_DELAYED" }) do
	ns.On(ev, function() RT.Refresh() end)
end
-- A quest just complete, or a clock started or stopped: built again (RT.LogState).
ns.On("QUEST_LOG_UPDATE", function()
	if R.routeLogState and R.route and not R.route.prep and not R.route.classLine and RT.LogState() ~= R.routeLogState then
		R.routeLogState = RT.LogState()
		RT.Dirty()
	end
end)
ns.On("PLAYER_REGEN_ENABLED", function() if R.routeStale and RT.Shown() then R.routeStale = nil; RT.Dirty() end end)
-- Died, released, alive again: the way to the body, or the route again (RT.Corpse).
for _, ev in ipairs({ "PLAYER_DEAD", "PLAYER_ALIVE", "PLAYER_UNGHOST" }) do
	ns.On(ev, function() R.routeTrailWay = nil; RT.Refresh() end)
end

---------------------------------------------------------------------------
-- The tracker: a small window to leave open while questing (closed by default; /sm route)
---------------------------------------------------------------------------

RT.W, RT.H = 330, 240
RT.UPNEXT_LINES = 3 -- until the player sizes the window; then as many as fit
RT.NEXT_MAX = 12
RT.THEN_LINES = 2
RT.AWAY_LINES = 12
RT.WAY_LINES = 6
RT.MIN_W, RT.MIN_H, RT.MAX_W, RT.MAX_H = 260, 150, 640, 720
-- The window's size and fold, kept: SpellmindDB.routeUI = { w, h, compact }.
local function UI()
	ns.db.routeUI = type(ns.db.routeUI) == "table" and ns.db.routeUI or {}
	return ns.db.routeUI
end

local BACKDROP = { bgFile = "Interface\\Tooltips\\UI-Tooltip-Background", edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
	tile = true, tileSize = 16, edgeSize = 14, insets = { left = 4, right = 4, top = 4, bottom = 4 } }

local function Line(parent, font, width)
	local fs = parent:CreateFontString(nil, "OVERLAY", font)
	fs:SetJustifyH("LEFT")
	fs:SetWidth(width)
	if fs.SetWordWrap then fs:SetWordWrap(true) end
	return fs
end

-- The tracker's place, kept: SpellmindDB.routeUI.pos = { point, relative point, x, y }.
function RT.KeepPlace(f)
	local p, _, rp, x, y = f:GetPoint()
	if not p then return end
	UI().pos = { p, rp or p, math.floor((tonumber(x) or 0) + 0.5), math.floor((tonumber(y) or 0) + 0.5) }
end

local function Build()
	if RT.frame then return RT.frame end
	local f = CreateFrame("Frame", "SpellmindRoute", UIParent, "BackdropTemplate")
	if ns.Theme then ns.Theme.Adopt(f, "window") end
	f:SetSize(RT.W, RT.H)
	-- Where the player left it (the player, 2026-11-19: back in the default spot after a /reload).
	local pos = UI().pos
	if type(pos) == "table" and pos[1] then
		f:SetPoint(pos[1], UIParent, pos[2] or pos[1], tonumber(pos[3]) or 0, tonumber(pos[4]) or 0)
	else
		f:SetPoint("RIGHT", UIParent, "RIGHT", -60, 40)
	end
	f:SetFrameStrata("MEDIUM")
	f:SetClampedToScreen(true)
	f:EnableMouse(true)
	f:SetMovable(true)
	f:RegisterForDrag("LeftButton")
	f:SetScript("OnDragStart", function(self) self:StartMoving() end)
	f:SetScript("OnDragStop", function(self) self:StopMovingOrSizing(); RT.KeepPlace(self) end)
	if f.SetBackdrop then
		f:SetBackdrop(BACKDROP)
		f:SetBackdropColor(0.05, 0.04, 0.1, 0.94)
		f:SetBackdropBorderColor(0.62, 0.49, 1, 1)
	end
	if ns.Window and ns.Window.Corners then ns.Window.Corners(f, 18) end
	f.portrait = f:CreateTexture(nil, "ARTWORK")
	f.portrait:SetSize(22, 22)
	f.portrait:SetPoint("TOPLEFT", f, "TOPLEFT", 9, -8)
	f.portrait:SetTexture(ns.Marks and ns.Marks.PORTRAIT or "Interface\\AddOns\\Spellmind\\Media\\Portrait")
	-- The owl: the Route tab, with every step, the switches and the questions (the player, 2026-11-19).
	f.owl = CreateFrame("Button", nil, f)
	f.owl:SetAllPoints(f.portrait)
	f.owl:SetScript("OnClick", function() if ns.Panel then ns.Panel.Show("route") end end)
	f.owl:SetScript("OnEnter", function(self)
		if not GameTooltip then return end
		GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
		GameTooltip:SetText("The Route tab")
		GameTooltip:AddLine("Every step, where next, the switches, and questions for your AI.", 1, 1, 1, true)
		GameTooltip:Show()
	end)
	f.owl:SetScript("OnLeave", function() if GameTooltip then GameTooltip:Hide() end end)
	f.title = f:CreateFontString(nil, "OVERLAY", "GameFontNormal")
	f.title:SetPoint("TOPLEFT", f, "TOPLEFT", 36, -12)
	f.close = CreateFrame("Button", nil, f, "UIPanelCloseButton")
	f.close:SetPoint("TOPRIGHT", f, "TOPRIGHT", -2, -2)
	f.close:SetScript("OnClick", function()
		RT.Toggle(false)
		ns.Chat.System("The route is off. /sm route, or Settings, brings it back.")
	end)
	-- The fold (the player, 2026-11-19): only the current step, for less on screen while questing.
	f.fold = CreateFrame("Button", nil, f)
	f.fold:SetSize(16, 16)
	f.fold:SetPoint("RIGHT", f.close, "LEFT", 0, 0)
	f.fold:SetScript("OnClick", function() local ui = UI(); ui.compact = not ui.compact or nil; RT.Draw() end)
	f.step = f:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
	f.step:SetPoint("RIGHT", f.fold, "LEFT", -4, 0)
	-- The title cut short (…) before the count, never under it.
	f.title:SetPoint("RIGHT", f.step, "LEFT", -8, 0)
	f.title:SetJustifyH("LEFT")
	if f.title.SetWordWrap then f.title:SetWordWrap(false) end
	-- The current step, on a lighter band: its line (with progress), the names under a many-quest
	-- line, and Go; then up to two more lines of the same stop.
	f.band = CreateFrame("Frame", nil, f, "BackdropTemplate")
	if ns.Theme then ns.Theme.Adopt(f.band, "box") end
	f.band:SetPoint("TOPLEFT", f, "TOPLEFT", 8, -36)
	f.band:SetPoint("TOPRIGHT", f, "TOPRIGHT", -8, -36)
	if f.band.SetBackdrop then
		f.band:SetBackdrop({ bgFile = "Interface\\Tooltips\\UI-Tooltip-Background", edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
			tile = true, tileSize = 16, edgeSize = 10, insets = { left = 3, right = 3, top = 3, bottom = 3 } })
		f.band:SetBackdropColor(0.16, 0.11, 0.3, 0.9)
		f.band:SetBackdropBorderColor(0.62, 0.49, 1, 0.9)
	end
	f.now = Line(f.band, "GameFontHighlight", RT.W - 32)
	f.now:SetPoint("TOPLEFT", f.band, "TOPLEFT", 8, -8)
	f.nowSub = Line(f.band, "GameFontDisableSmall", RT.W - 32)
	-- Everything under the band scrolls when the window is shorter than it (the player, 2026-11-19:
	-- the text ran out of the window). The bar shows only then.
	f.scroll = CreateFrame("ScrollFrame", nil, f)
	f.content = CreateFrame("Frame", nil, f.scroll)
	f.content:SetSize(RT.W - 22, 10)
	f.scroll:SetScrollChild(f.content)
	f.scroll:EnableMouseWheel(true)
	f.scroll:SetScript("OnMouseWheel", function(self, delta)
		local range = tonumber((self:GetVerticalScrollRange())) or 0
		local y = (tonumber((self:GetVerticalScroll())) or 0) - delta * 30
		self:SetVerticalScroll(math.max(0, math.min(range, y)))
		if f.bar and f.bar.Update then f.bar.Update() end
	end)
	f.bar = ns.Window and ns.Window.ScrollBar and ns.Window.ScrollBar(f.scroll, 4) or nil
	local C = f.content
	f.thens = {}
	for i = 1, RT.THEN_LINES do
		local l = Line(C, "GameFontHighlightSmall", RT.W - 40)
		if l.SetMaxLines then l:SetMaxLines(3) end
		f.thens[i] = l
	end
	-- The way there (the player, 2026-11-19: list the travel steps under "Done here" when the way is to
	-- another zone): its legs in order, the one to do now in gold.
	f.wayLabel = C:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	f.wayLabel:SetText("The way there")
	f.way = {}
	for i = 1, RT.WAY_LINES do
		local l = Line(C, "GameFontHighlightSmall", RT.W - 40)
		if l.SetMaxLines then l:SetMaxLines(2) end
		f.way[i] = l
	end
	f.nextLabel = C:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	f.nextLabel:SetText("Up next")
	f.next, f.nextSub = {}, {}
	for i = 1, RT.NEXT_MAX do
		local l = Line(C, "GameFontHighlightSmall", RT.W - 40)
		if l.SetMaxLines then l:SetMaxLines(3) end
		f.next[i] = l
		local sub = Line(C, "GameFontDisableSmall", RT.W - 50)
		if sub.SetTextScale then sub:SetTextScale(0.92) end
		sub:Hide()
		f.nextSub[i] = sub
	end
	-- Planning a dungeon or a class questline: a way back to questing where you are (the player,
	-- 2026-11-28: "there should be a button to exit / return to questing").
	f.quit = ns.GearUI.Button(C, "Back to questing", 130)
	f.quit.tip = "Stop planning this and quest where you are again."
	f.quit:SetScript("OnClick", function() RT.SetMode("questing") end)
	f.quit:Hide()
	-- Where next: the best zones to go on to, each a line to click for a pin at its quest givers.
	f.whereLabel = C:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	f.whereLabel:SetText("Where next")
	f.where = {}
	for i = 1, RT.WHERE_SHOWN do
		local b = CreateFrame("Button", nil, C)
		b:SetSize(RT.W - 40, 15)
		b.text = Line(b, "GameFontHighlightSmall", RT.W - 40)
		if b.text.SetMaxLines then b.text:SetMaxLines(1 + RT.TRIP_LEGS) end -- the plan: a line for each zone
		b.text:SetPoint("TOPLEFT", b, "TOPLEFT", 0, 0)
		b:SetHighlightTexture("Interface\\QuestFrame\\UI-QuestTitleHighlight", "ADD")
		b:SetScript("OnClick", function(self)
			local z = self.zone
			if z and z.classLine then
				RT.SetMode("class", z.classLine.id, z.classLine.name)
			elseif z and z.dungeon then
				RT.SetMode("dungeon", z.dungeon.name)
			elseif z and z.trip then
				RT.StartTrip(z.trip)
			elseif z and z.following then
				RT.StopTrip()
				RT.Refresh()
			elseif z and z.faster then
				RT.Aim(z.to)
			elseif z then
				RT.Aim(z)
			end
		end)
		f.where[i] = b
	end
	-- Elsewhere: its own heading and lines (the player, 2026-11-19: one crammed line was hard to read),
	-- and where the route's data comes from, on a line of its own above the buttons.
	f.awayLabel = C:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	f.awayLabel:SetText("Elsewhere")
	f.away = {}
	for i = 1, RT.AWAY_LINES do
		local l = Line(C, "GameFontHighlightSmall", RT.W - 40)
		if l.SetMaxLines then l:SetMaxLines(3) end
		f.away[i] = l
	end
	f.credit = Line(f, "GameFontDisableSmall", RT.W - 28)
	f.credit:SetPoint("BOTTOMLEFT", f, "BOTTOMLEFT", 14, 36)
	-- The pace (the player, 2026-11-28): XP an hour earned, the next level, and the route's own; above the credit.
	f.pace = Line(f, "GameFontHighlightSmall", RT.W - 28)
	f.pace:Hide()
	-- Back, Skip, Rebuild.
	f.back = ns.GearUI.Button(f, "Back", 60)
	f.back:SetPoint("BOTTOMLEFT", f, "BOTTOMLEFT", 10, 10)
	f.back:SetScript("OnClick", function() RT.Back() end)
	f.skip = ns.GearUI.Button(f, "Skip", 60)
	f.skip:SetPoint("LEFT", f.back, "RIGHT", 6, 0)
	f.skip:SetScript("OnClick", function() RT.Skip() end)
	f.rebuild = ns.GearUI.Button(f, "Rebuild", 76)
	f.rebuild:SetPoint("BOTTOMRIGHT", f, "BOTTOMRIGHT", -10, 10)
	f.rebuild:SetScript("OnClick", function() RT.Replan() end)
	-- Sized by its corner (the player, 2026-11-19): taller shows more of Up next; the size is kept.
	f:SetResizable(true)
	if f.SetResizeBounds then f:SetResizeBounds(RT.MIN_W, RT.MIN_H, RT.MAX_W, RT.MAX_H)
	elseif f.SetMinResize then f:SetMinResize(RT.MIN_W, RT.MIN_H); if f.SetMaxResize then f:SetMaxResize(RT.MAX_W, RT.MAX_H) end end
	f.grip = CreateFrame("Button", nil, f)
	f.grip:SetSize(16, 16)
	f.grip:SetPoint("BOTTOMRIGHT", f, "BOTTOMRIGHT", -3, 3)
	f.grip:SetNormalTexture("Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Up")
	f.grip:SetHighlightTexture("Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Highlight")
	f.grip:SetPushedTexture("Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Down")
	f.grip:SetScript("OnMouseDown", function() f.sizing = true; f:StartSizing("BOTTOMRIGHT") end)
	f.grip:SetScript("OnMouseUp", function()
		f:StopMovingOrSizing()
		f.sizing = nil
		local ui = UI()
		ui.w, ui.h = math.floor((tonumber(f:GetWidth()) or RT.W) + 0.5), math.floor((tonumber(f:GetHeight()) or RT.H) + 0.5)
		RT.KeepPlace(f)
		RT.Draw()
	end)
	f:SetScript("OnSizeChanged", function() if f.sizing then RT.Draw() end end)
	f:SetScript("OnHide", function()
		if RT.arrow then RT.arrow:Hide() end
		pcall(RT.DrawMap)
		if ns.RoutePins then pcall(ns.RoutePins.Refresh); pcall(ns.RoutePins.Update, true) end
	end)
	local ui = UI()
	if ui.w then f:SetWidth(math.max(RT.MIN_W, math.min(RT.MAX_W, ui.w))) end
	f:Hide()
	RT.frame = f
	return f
end

-- Elsewhere, in lines a player can read: "Westfall: Turn in Wolves at Our Heels to Gryan Stoutmantle
-- (+1)", "No known spot: Look to the Stars, Ogre Thievery", "Above your level for now: …".
local function Names(goals, max)
	local out, seen = {}, {}
	for _, g in ipairs(goals) do
		if not seen[g.title] and #out < max then seen[g.title] = true; out[#out + 1] = ns.Escape(g.title) end
	end
	local n = 0
	for _ in pairs(seen) do n = n + 1 end
	return table.concat(out, ", ") .. (n > #out and (", +" .. (n - #out)) or "")
end
function RT.AwayLines(route)
	-- In a dungeon: this run's list instead.
	if route.run then
		local out = {}
		for k, l in ipairs(route.run.lines) do if k <= RT.AWAY_LINES then out[k] = l end end
		return out
	end
	local zones, unplaced = {}, {}
	for zone, goals in pairs(route.elsewhere or {}) do
		if zone == "" then unplaced = goals else zones[#zones + 1] = { zone = zone, goals = goals } end
	end
	table.sort(zones, function(a, b) if #a.goals ~= #b.goals then return #a.goals > #b.goals end return a.zone < b.zone end)
	local lines = {}
	for i, z in ipairs(zones) do
		if i > 3 then break end
		local more = #z.goals - 1
		lines[#lines + 1] = "|cffffd100" .. ns.Escape(z.zone) .. ":|r " .. RT.GoalText(z.goals[1]) .. (more > 0 and (" |cff888888(and " .. more .. " more there)|r") or "")
	end
	if #zones > 3 then lines[#lines + 1] = "|cff888888and " .. (#zones - 3) .. " more zones|r" end
	-- An item nothing sells or drops (the player, 2026-11-30: Hillman's Cloak, made by leatherworkers):
	-- what it is, and that you can make it, from the recipes your professions' windows showed.
	local plain, made = {}, {}
	for _, g in ipairs(unplaced) do
		if g.none and g.buy then made[#made + 1] = g else plain[#plain + 1] = g end
	end
	if #plain > 0 then lines[#lines + 1] = "|cff888888No known spot:|r " .. Names(plain, 2) end
	for i, g in ipairs(made) do
		if i > 2 then break end
		local prof = ns.Professions and ns.Professions.Maker and ns.Professions.Maker(g.buy)
		lines[#lines + 1] = "|cffffd100" .. ns.Escape(g.title) .. ":|r get " .. ns.Escape(g.buy) .. " |cff888888("
			.. (prof and ("you can make it: " .. ns.Escape(prof)) or "nobody sells or drops it: a crafter or the Auction House") .. ")|r"
	end
	-- Quests an item starts, the item dropped where the map can't show: "Lost Relic Carry starts from
	-- Titan Relic (Relic Guardian drops it, in Excavation Site: Wetlands)".
	for i, s in ipairs(route.starts or {}) do
		if i > 2 then break end
		lines[#lines + 1] = ns.Escape(s.title) .. " |cff888888starts from|r " .. ns.Escape(s.item)
			.. ((s.from or s.where) and (" |cff888888(" .. (s.from and (ns.Escape(s.from) .. " drops it") or "dropped")
				.. (s.where and (", in " .. ns.Escape(s.where)) or "") .. ")|r") or "")
	end
	-- The log's quests done in a run: "In a run of Excavation Site: Wetlands: Horrors in the Highland".
	local runs = {}
	for _, n in ipairs(route.runOrder or {}) do runs[#runs + 1] = n end
	table.sort(runs)
	for i, n in ipairs(runs) do
		if i > 2 then break end
		lines[#lines + 1] = "|cff888888In a run of " .. ns.Escape(n) .. ":|r " .. Names(route.runs[n], 2)
	end
	-- A dungeon's quests given inside it: "Pick up in the run: Heartwoven, Fallen in the Fen".
	if #(route.inRun or {}) > 0 then lines[#lines + 1] = "|cff888888Pick up in the run:|r " .. Names(route.inRun, 3) end
	-- What waits on those: "After Lost Relic Carry: Prehistoric Prism".
	local after, order = {}, {}
	for _, b in ipairs(route.blocked or {}) do
		if not after[b.afterTitle] then after[b.afterTitle] = {}; order[#order + 1] = b.afterTitle end
		table.insert(after[b.afterTitle], { title = b.title })
	end
	for i, on in ipairs(order) do
		if i > 2 then break end
		lines[#lines + 1] = "|cff888888After " .. ns.Escape(on) .. ":|r " .. Names(after[on], 2)
	end
	if #(route.later or {}) + #(route.laterPickups or {}) > 0 then
		local later = {}
		for _, t in ipairs(route.later or {}) do later[#later + 1] = { title = t } end
		for _, t in ipairs(route.laterPickups or {}) do later[#later + 1] = { title = t } end
		lines[#lines + 1] = "|cff888888Above your level for now:|r " .. Names(later, 2)
	end
	return lines
end
function RT.Credit(route)
	if route.nowhere then return nil end
	return route.db and "Quest data from Questie" or "Questie adds quests to pick up here and exact objective spots"
end

-- (kept for anything that still asks for the old one-paragraph form)
local function AlsoText(route)
	local bits, unplaced = {}, 0
	for zone, goals in pairs(route.elsewhere or {}) do
		if zone == "" then unplaced = #goals else bits[#bits + 1] = { zone = zone, n = #goals } end
	end
	table.sort(bits, function(a, b) if a.n ~= b.n then return a.n > b.n end return a.zone < b.zone end)
	local words = {}
	for i, b in ipairs(bits) do
		if i > 3 then break end
		words[#words + 1] = ns.Escape(b.zone) .. ": " .. b.n
	end
	if unplaced > 0 then words[#words + 1] = unplaced .. " Spellmind can't place" end
	local text = #words > 0 and ("Elsewhere: " .. table.concat(words, " · ")) or nil
	if #(route.later or {}) > 0 then
		text = (text and (text .. "\n") or "") .. #route.later .. " quest" .. (#route.later > 1 and "s" or "") .. " in your log for later (above your level)"
	end
	-- Where the route's knowledge comes from, said plainly (the player, 2026-11-19: Questie is the
	-- popular choice; credit it, and say what it adds when it isn't there).
	if not route.nowhere then
		local source = route.db and "Quest data from Questie"
			or "Questie adds quests to pick up here and exact objective spots"
		text = (text and (text .. "\n") or "") .. source
	end
	return text
end

local function Row(fs)
	local h = tonumber(fs:GetStringHeight()) or 12
	return h > 16 and math.floor(h + 4.5) or 15
end

function RT.Draw()
	local f = RT.frame
	if not f then return end
	local route = R.route or {}
	local ui = UI()
	RT.ArrowSync()
	pcall(RT.DrawMap)
	if ns.RoutePins then pcall(ns.RoutePins.Refresh) end
	local W = tonumber(f:GetWidth()) or RT.W
	f.now:SetWidth(W - 32); f.nowSub:SetWidth(W - 32); f.credit:SetWidth(W - 28); f.pace:SetWidth(W - 28)
	for _, l in ipairs(f.away) do l:SetWidth(W - 40) end
	for _, b in ipairs(f.where) do b:SetWidth(W - 40); b.text:SetWidth(W - 40) end
	local wl = RT.WhereLines(route)
	for _, l in ipairs(f.thens) do l:SetWidth(W - 40) end
	for _, l in ipairs(f.next) do l:SetWidth(W - 40) end
	for _, l in ipairs(f.nextSub) do l:SetWidth(W - 50) end
	f.fold:SetNormalTexture(ui.compact and "Interface\\Buttons\\UI-PlusButton-Up" or "Interface\\Buttons\\UI-MinusButton-Up")
	f.fold.tip = ui.compact and "Show Up next" or "Only the current step"
	f.title:SetText("Route" .. (route.prep and (" · " .. ns.Escape(route.prep) .. " prep")
		or (route.classLine and (" · " .. ns.Escape(route.classLine) .. " (class quest)"))
		or (route.zone and (" · " .. ns.Escape(route.zone)) or "")))
	local cur, i = RT.Current()
	local done, total = RT.Progress()
	-- On the way to a chosen zone: the steps here wait. Done in the zone it was chosen in, the band says
	-- so as ever ("Done here ... Next: Westfall (your choice)").
	local going = RT.Traveling(route)
	if going and not cur and route.area == R.routeAimFrom then going = nil end
	if going then cur = nil end
	f.step:SetText(going and "" or RT.LeftText(true))
	local groups = cur and RT.Groups(cur) or {}
	local sub
	-- In a dungeon, the run's list read again at each draw: the quest log's counts move as you go.
	if route.nowhere then
		local inst = DG() and DG().Here and DG().Here()
		route.run = inst and RT.RunList(inst.name) or nil
	end
	if route.nowhere and route.run then
		local run = route.run
		f.now:SetText("In |cffffd100" .. ns.Escape(run.name) .. "|r" .. (run.left > 0 and (": " .. run.left .. (run.left == 1 and " thing" or " things") .. " to do here")
			or (#run.lines > 0 and ": |cff19ff19nothing left to do here|r" or "")))
		sub = "|cff888888The route's steps wait until you're outside.|r"
	elseif route.nowhere then
		f.now:SetText("|cff888888No map position here (an instance or a loading screen): the route waits until you're outside.|r")
	elseif going then
		local inPlan = false
		for _, a in ipairs((RT.Following() or {}).areas or {}) do if a == going.area then inPlan = true end end
		f.now:SetText("|cff19ff19On the way to|r |cffffd100" .. ns.Escape(going.zone) .. "|r |cff888888" .. (inPlan and "(the plan)" or R.routeAimAuto and "(heading there)" or "(your choice)") .. "|r")
		sub = RT.WhereText(going)
	elseif not cur and wl[1] then
		-- The zone the player chose, else the best (the player, 2026-11-19: Wetlands chosen, the band still
		-- said Stormwind City).
		local nz = RT.NextZone(route) or wl[1]
		local planned = false
		for _, a in ipairs((RT.Following() or {}).areas or {}) do if a == nz.area then planned = true end end
		local fin = RT.FinishZone(route)
		local finishing = fin and fin.area == nz.area
		f.now:SetText("|cff19ff19Done here at your level.|r Next: |cffffd100" .. ns.Escape(nz.zone) .. "|r" .. (planned and " |cff888888(the plan)|r"
			or (finishing and (" |cff888888(" .. ((nz.ready or 0) > 0 and ((nz.ready == 1 and "1 quest" or (nz.ready .. " quests")) .. " to hand in there") or "your quests there") .. ")|r"))
			or (R.routeAim == nz.area and (" |cff888888" .. (R.routeAimAuto and "(heading there)" or "(your choice)") .. "|r")) or ""))
		sub = RT.WhereText(nz)
	elseif not cur then
		f.now:SetText("|cff19ff19Nothing left here that Spellmind knows of.|r" .. (route.db and "" or
			"\n|cff888888With QuestieDB installed, the route also lists quests to pick up here, and where mobs are.|r"))
	else
		f.now:SetText(groups[1] and (RT.StopZone(cur) .. RT.GroupText(groups[1]) .. RT.StopTags(cur)) or "")
		sub = groups[1] and RT.GroupNames(groups[1])
	end
	f.nowSub:SetText(sub or "")
	f.nowSub:ClearAllPoints()
	f.nowSub:SetPoint("TOPLEFT", f.now, "BOTTOMLEFT", 0, -3)
	if sub then f.nowSub:Show() else f.nowSub:Hide() end
	local bandH = 16 + math.max(20, tonumber(f.now:GetStringHeight()) or 20) + (sub and (3 + (tonumber(f.nowSub:GetStringHeight()) or 12)) or 0)
	f.band:SetHeight(bandH)
	local rest = { f.nextLabel, f.wayLabel, f.whereLabel, f.awayLabel, f.credit, f.back, f.skip, f.rebuild, f.grip, f.quit, f.pace }
	-- Folded: the current step alone.
	if ui.compact then
		for _, l in ipairs(f.thens) do l:Hide() end
		for _, l in ipairs(f.next) do l:Hide() end
		for _, l in ipairs(f.nextSub) do l:Hide() end
		for _, l in ipairs(f.away) do l:Hide() end
		for _, l in ipairs(f.way) do l:Hide() end
		for _, b in ipairs(f.where) do b:Hide() end
		for _, r in ipairs(rest) do r:Hide() end
		f.scroll:Hide()
		if f.bar then f.bar:Hide() end
		if not f.sizing then f:SetHeight(36 + bandH + 10) end
		return
	end
	for _, r in ipairs({ f.credit, f.back, f.skip, f.rebuild, f.grip }) do r:Show() end
	f.scroll:Show()
	local top = -36 - bandH - 4 -- the scroll's top, from the window's
	local y = -36 - bandH - 8
	-- Then: the rest of this stop, two lines at most.
	for k, l in ipairs(f.thens) do
		local gr = groups[k + 1]
		l:ClearAllPoints()
		l:SetPoint("TOPLEFT", f.content, "TOPLEFT", 16 - 8, y - top)
		if gr then
			local last = k == RT.THEN_LINES and #groups > RT.THEN_LINES + 1
			l:SetText("|cff888888Then:|r " .. RT.GroupText(gr) .. (last and RT.AlsoText(groups, RT.THEN_LINES + 2) or ""))
			l:Show()
			y = y - Row(l)
		else
			l:SetText("")
			l:Hide()
		end
	end
	f.quit:ClearAllPoints()
	if route.prep or route.classLine then
		y = y - 4
		f.quit:SetPoint("TOPLEFT", f.content, "TOPLEFT", 16 - 8, y - top)
		f.quit:Show()
		y = y - 26
	else
		f.quit:Hide()
	end
	y = y - 6
	-- The way there: the legs of the arrow's way when it leads to another zone.
	local wt = RT.ArrowTarget()
	local wayLegs = (wt and (wt.away or wt.zone) and wt.legs) or {}
	f.wayLabel:ClearAllPoints()
	if #wayLegs > 0 then
		y = y - 8
		f.wayLabel:SetPoint("TOPLEFT", f.content, "TOPLEFT", 6, y - top)
		f.wayLabel:Show()
		y = y - 16
	else
		f.wayLabel:Hide()
	end
	for k, l in ipairs(f.way) do
		local leg = wayLegs[k]
		l:ClearAllPoints()
		l:SetPoint("TOPLEFT", f.content, "TOPLEFT", 12, y - top)
		if leg then
			local more = k == RT.WAY_LINES and #wayLegs > RT.WAY_LINES
			l:SetText((k == 1 and "|cffffd100" or "|cffffffff") .. k .. ".|r " .. (leg.tip and leg.tip[1] or "?") .. (more and (" |cff888888(then " .. (#wayLegs - RT.WAY_LINES) .. " more " .. ((#wayLegs - RT.WAY_LINES) == 1 and "leg" or "legs") .. ")|r") or ""))
			l:Show()
			y = y - Row(l)
		else
			l:SetText("")
			l:Hide()
		end
	end
	if #wayLegs > 0 then y = y - 4 end
	-- How many of Up next: three, or as many as the player's size of the window holds.
	local away = RT.AwayLines(route)
	local credit = RT.Credit(route)
	f.credit:SetText(credit and ("|cff777777" .. credit .. "|r") or "")
	local pace = RT.PaceText(route)
	f.pace:SetText(pace or "")
	f.pace:ClearAllPoints()
	f.pace:SetPoint("BOTTOMLEFT", f, "BOTTOMLEFT", 14, credit and 50 or 36)
	if pace then f.pace:Show() else f.pace:Hide() end
	local paceH = pace and Row(f.pace) or 0
	-- Where next, when the band isn't already saying it: the zones after the first.
	local shownWhere = {}
	if going then
		-- Quest here instead: ends the choice (Aim on the chosen zone again), the steps here back.
		local left = total - done
		-- With both zones' XP an hour, so the choice is an informed one (the player, 2026-11-29).
		local mine
		for _, z in ipairs(route.where or {}) do if z.here then mine = z end end
		if left > 0 then shownWhere[1] = { instead = true, area = going.area, zone = route.zone, left = left, here = mine and mine.xph, there = going.xph } end
		if RT.Following() then shownWhere[#shownWhere + 1] = { following = RT.Following() } end
		for _, z in ipairs(route.where or {}) do
			if not z.here and z ~= going and #shownWhere < RT.WHERE_ZONES then shownWhere[#shownWhere + 1] = z end
		end
	else
		local named = not cur and (RT.NextZone(route) or wl[1]) or nil
		local ready = RT.ClassReady(route)
		-- Fastest leveling: a zone much faster than here, said first (going is the player's: a click).
		local faster = cur and RT.Faster(route)
		if faster then shownWhere[#shownWhere + 1] = faster end
		-- The trip: the one followed, else the one planned (a click to follow it).
		if RT.Following() then shownWhere[#shownWhere + 1] = { following = RT.Following() }
		elseif route.trip then shownWhere[#shownWhere + 1] = { trip = route.trip } end
		if ready then shownWhere[#shownWhere + 1] = { classLine = ready } end
		for _, d in ipairs(route.dungeons or {}) do if #shownWhere < RT.WHERE_SHOWN then shownWhere[#shownWhere + 1] = { dungeon = d } end end
		for _, z in ipairs(wl) do if z ~= named and (not faster or z ~= faster.to) and #shownWhere < RT.WHERE_SHOWN then shownWhere[#shownWhere + 1] = z end end
	end
	local whereH, awayH = 0, 0
	for k, b in ipairs(f.where) do
		local z = shownWhere[k]
		b.zone = z
		local aimed = z and R.routeAim == z.area
		if z and z.classLine then
			local l = z.classLine
			b.text:SetText("|cffff9933Class quest:|r |cffffd100" .. ns.Escape(l.name) .. "|r · " .. ns.Escape(l.current.from or l.current.name))
		elseif z and z.dungeon then
			b.text:SetText(RT.DungeonText(z.dungeon))
		elseif z and z.trip then
			b.text:SetText(RT.TripText(z.trip))
		elseif z and z.following then
			b.text:SetText(RT.TripText(nil, z.following, route))
		elseif z and z.faster then
			b.text:SetText("|cff19ff19Faster in|r |cffffd100" .. ns.Escape(z.to.zone) .. ":|r " .. RT.PerHour(z.there) .. " |cff888888(" .. RT.PerHour(z.here):gsub(" XP/hr", "") .. " here)|r · " .. RT.WhereText(z.to))
		elseif z and z.instead then
			local ph, th = RT.PerHour(z.here), RT.PerHour(z.there)
			b.text:SetText("|cff19ff19Quest here instead:|r |cffffd100" .. ns.Escape(z.zone or "here") .. "|r, " .. z.left .. (z.left == 1 and " step" or " steps")
				.. (ph and (" · " .. ph .. " here" .. (th and (" |cff888888(" .. th:gsub(" XP/hr", "") .. " there)|r") or "")) or ""))
		else
			b.text:SetText(z and ((aimed and "|cff19ff19\194\187|r " or "") .. "|cffffd100" .. ns.Escape(z.zone) .. ":|r " .. RT.WhereText(z)) or "")
		end
		if z then b:SetHeight(Row(b.text)); whereH = whereH + Row(b.text) end
	end
	for k, l in ipairs(f.away) do
		l:SetText(away[k] or "")
		if away[k] then awayH = awayH + Row(l) end
	end
	local alsoH = (#away > 0 and (14 + 16 + awayH) or 0) + (credit and 16 or 0)
		+ (#shownWhere > 0 and (14 + 16 + whereH) or 0)
	local fixedH = f.sizing and (tonumber(f:GetHeight()) or RT.H) or ui.h
	-- Room for Up next: three, or as many as the player's size of the window holds (one at least).
	local room = fixedH and (fixedH + y - 16 - alsoH - 44) or nil
	local upnext = going and {} or RT.UpNext(fixedH and RT.NEXT_MAX or RT.UPNEXT_LINES)
	f.nextLabel:ClearAllPoints()
	f.nextLabel:SetPoint("TOPLEFT", f.content, "TOPLEFT", 14 - 8, y - top)
	-- No Up next: no heading, and no room kept for it (the player's screenshot, 2026-11-19: a gap
	-- under "Done here" before "Or").
	if #upnext > 0 then f.nextLabel:Show(); y = y - 16 else f.nextLabel:Hide(); y = y + 6 end
	local used = 0
	for k, l in ipairs(f.next) do
		local s = upnext[k]
		local sub = f.nextSub[k]
		l:ClearAllPoints()
		l:SetPoint("TOPLEFT", f.content, "TOPLEFT", 20 - 8, y - top)
		-- Its number, as on the map (the player, 2026-11-19).
		if s then l:SetText((ns.Theme and ns.Theme.Accent() or "|cffb48cff") .. (RT.StopIndex(s) or "?") .. ".|r " .. RT.StopText(s, true)) else l:SetText("") end
		-- What else is done there: a grey line underneath, indented.
		local also = s and RT.AlsoLine(s)
		sub:SetText(also or "")
		local h1 = s and Row(l)
		local h = s and (h1 + (also and (Row(sub) - 3) or 0))
		if s and (k == 1 or not room or used + h <= room) then
			l:Show()
			sub:ClearAllPoints()
			sub:SetPoint("TOPLEFT", f.content, "TOPLEFT", 20 - 8 + 10, y - h1 + 2 - top)
			if also then sub:Show() else sub:Hide() end
			y, used = y - h, used + h
		else
			upnext[k] = nil
			l:Hide()
			sub:Hide()
		end
	end
	-- Where next: a gap, its heading ("Or" when the band names the first), its lines.
	f.whereLabel:ClearAllPoints()
	if #shownWhere > 0 then
		y = y - 14
		f.whereLabel:SetText((cur and "Where next") or (going and "Or") or "Or")
		f.whereLabel:SetPoint("TOPLEFT", f.content, "TOPLEFT", 14 - 8, y - top)
		f.whereLabel:Show()
		y = y - 16
	else
		f.whereLabel:Hide()
	end
	for k, b in ipairs(f.where) do
		local z = shownWhere[k]
		b:ClearAllPoints()
		b:SetPoint("TOPLEFT", f.content, "TOPLEFT", 20 - 8, y - top)
		if z then b:Show(); y = y - Row(b.text) else b:Hide() end
	end
	-- Elsewhere: a gap, its heading, its lines.
	f.awayLabel:ClearAllPoints()
	f.awayLabel:SetText(route.run and "This run" or "Elsewhere")
	if #away > 0 then
		y = y - 14
		f.awayLabel:SetPoint("TOPLEFT", f.content, "TOPLEFT", 14 - 8, y - top)
		f.awayLabel:Show()
		y = y - 16
	else
		f.awayLabel:Hide()
	end
	for k, l in ipairs(f.away) do
		l:ClearAllPoints()
		l:SetPoint("TOPLEFT", f.content, "TOPLEFT", 20 - 8, y - top)
		if away[k] then l:Show(); y = y - Row(l) else l:Hide() end
	end
	-- The content's height (what scrolls), and the scroll between the band and the credit line.
	f.content:SetSize(W - 22, math.max(1, top - y + 4))
	f.scroll:ClearAllPoints()
	f.scroll:SetPoint("TOPLEFT", f, "TOPLEFT", 8, top)
	f.scroll:SetPoint("BOTTOMRIGHT", f, "BOTTOMRIGHT", -14, (credit and 50 or 38) + (pace and (paceH + 2) or 0))
	if credit then y = y - 16 end
	if pace then y = y - paceH - 2 end
	-- As tall as what it shows, with room for the buttons (the player, 2026-11-19: text ran out of it),
	-- or the player's own size.
	if not f.sizing then f:SetHeight(ui.h and math.max(RT.MIN_H, math.min(RT.MAX_H, ui.h)) or math.max(RT.MIN_H, -y + 44)) end
	if f.bar and f.bar.Update then f.bar.Update() end
	if (R.routeSkipped and #R.routeSkipped > 0) or select(2, RT.FastLeftOut()) > 0 then f.back:Enable() else f.back:Disable() end
	if cur and not going then f.skip:Enable() else f.skip:Disable() end
	-- Rebuild, with what a fresh plan from here saves when it's worth it.
	local shorter = route.kept and route.shorter
	local label = shorter and ("Rebuild: |cff19ff19" .. RT.Thousands(shorter) .. " yd shorter|r") or "Rebuild"
	if R.rebuildNoteUntil and GetTime() < R.rebuildNoteUntil then label = "|cff19ff19" .. R.rebuildNote .. "|r" end
	if f.rebuild.text then
		f.rebuild.text:SetText(label)
		f.rebuild:SetWidth(math.max(76, (tonumber((f.rebuild.text:GetStringWidth())) or 60) + 20))
	end
end

-- The route on or off, kept (SpellmindDB.routeUI.on): on, the tracker is open through /reload and
-- logins (the player, 2026-11-19: "I have to type /sm route every time").
function RT.On() return UI().on == true end
function RT.SetOn(v) RT.Toggle(v and true or false) end
ns.On("PLAYER_LOGIN", function()
	C_Timer.After(RT.OPEN_DELAY, function() if RT.On() and not RT.Shown() then RT.Toggle(true) end end)
end)
RT.OPEN_DELAY = 3 -- seconds after login: the map and the quest log are ready

-- The arrow and the map's steps, each its own switch (Settings).
function RT.ArrowOn() return not UI().arrowOff end
function RT.SetArrow(v) UI().arrowOff = (not v) or nil; RT.ArrowSync() end
function RT.MapOn() return not UI().mapOff end
function RT.LinesOn() return not UI().linesOff end
function RT.AutoReplanOn() return not UI().autoReplanOff end
function RT.SetAutoReplan(v) UI().autoReplanOff = (not v) or nil end
-- The lines on the minimap (the player, 2026-11-19), on by default: thin, under the pins.
function RT.MinimapLinesOn() return not UI().miniLinesOff end
function RT.SetMinimapLines(v) UI().miniLinesOff = (not v) or nil; if ns.RoutePins then ns.RoutePins.Refresh(); pcall(ns.RoutePins.Update, true) end end
function RT.MinimapOn() return not UI().minimapOff end
function RT.SetMinimap(v) UI().minimapOff = (not v) or nil; if ns.RoutePins then ns.RoutePins.Refresh(); pcall(ns.RoutePins.Update, true) end end
function RT.SetLines(v) UI().linesOff = (not v) or nil; pcall(RT.DrawMap) end
function RT.SetMap(v) UI().mapOff = (not v) or nil; pcall(RT.DrawMap) end

-- /sm route: open (built fresh when it's stale) or close.
function RT.Toggle(show)
	local f = Build()
	if show == nil then show = not f:IsShown() end
	UI().on = show or nil
	if not show then f:Hide(); return false end
	f:Show()
	if not R.route or R.routeStale then R.routeStale = nil; RT.Build() end
	RT.Draw()
	return true
end

---------------------------------------------------------------------------
-- The arrow (docs/milestone-23-route.md phase 2): on screen, pointing at the current step, with the
-- yards to it
---------------------------------------------------------------------------

-- The player (2026-11-19): navigation to the next objective, and on to the next questing area. It
-- points at the current step; with nothing left here, at the way to the next zone (its first leg: the
-- flight master to fly from, or the zone's quest giver on foot; the hearthstone said in words). From
-- the game's facing and world positions; in an instance there's no position, and it says so. Shown
-- with the tracker; right-click hides it (/sm arrow brings it back), drag moves it (kept).
RT.ARROW_TICK = 0.05 -- seconds between turns
RT.ARRIVE_YARDS = 12
RT.AHEAD = 0.35 -- radians either side of straight on: the arrow goes green

-- What the arrow points at: { world = { c, x, y }, text, sub, hearth }, or nil.
-- The way to somewhere in another zone (the player, 2026-11-19: a prep step in Duskwood showed nothing
-- on Redridge's map, while "done here" drew a clear path): { minutes, how, leg, land } from RT.Travel,
-- kept a few seconds per target so the arrow's ticks don't work it out again each time.
RT.WAY_KEEP = 5

-- Work spread over frames (issue #2, 2026-12-03: "the game is stuttering ... once in 5 seconds ticks",
-- only with the route on: the ways below, each worked out again in one frame as it turned 5 seconds
-- old, the trail's search over thousands of squares among them). RT.Later(slot, make, done) runs make()
-- in a coroutine, at most RT.JOB_MS a frame, then done(its result); the searches give way through
-- RT.Pause (Ground.Way). Nothing between a job and RT.Pause may be a pcall: Lua 5.1 can't yield
-- across one.
RT.JOB_MS = 3
RT.JOB_STEPS = 400 -- squares a frame without the game's clock (debugprofilestop)
RT.PAUSE_EVERY = 50 -- squares between looks at the clock
local jobs, slice = {}, nil
local function Clock() local f = rawget(_G, "debugprofilestop"); return type(f) == "function" and f() or nil end
local function Over() local c = slice.clock and Clock(); return (c and c >= slice.stop) or (not slice.clock and slice.n >= RT.JOB_STEPS) end
function RT.Pause()
	if not slice then return end
	slice.n = slice.n + 1
	if slice.n % RT.PAUSE_EVERY == 0 and Over() then coroutine.yield() end
end
local jobFrame
function RT.RunJobs()
	local now = Clock()
	slice = { clock = now ~= nil, stop = (now or 0) + RT.JOB_MS, n = 0 }
	while jobs[1] do
		local j = jobs[1]
		local ok, res = coroutine.resume(j.co)
		if coroutine.status(j.co) == "dead" then
			table.remove(jobs, 1)
			if ok then pcall(j.done, res) end
		end
		if Over() then break end
	end
	slice = nil
	if not jobs[1] and jobFrame then jobFrame:Hide() end
end
function RT.Later(slot, make, done)
	for _, j in ipairs(jobs) do if j.slot == slot then return end end
	jobs[#jobs + 1] = { slot = slot, co = coroutine.create(make), done = done }
	if not jobFrame and CreateFrame then
		jobFrame = CreateFrame("Frame")
		jobFrame:SetScript("OnUpdate", function() RT.RunJobs() end)
	end
	if jobFrame then jobFrame:Show() end
end
function RT.Jobs() return #jobs end

-- A way kept a few seconds per target, in R[slot] = { key, at, from, [field] = the way }: a new target
-- worked out at once; the same one, RT.WAY_KEEP on, again in the background (the old way shown
-- meanwhile), and not at all while the player stands where it was worked out from.
RT.WAY_STILL = 3 -- yards
local function Kept(slot, field, key, make)
	local c = R[slot]
	if c and c.key == key then
		if GetTime() - c.at < RT.WAY_KEEP or RT.OnTaxi() then return c[field] end
		local me = RT.PlayerWorld()
		if me and c.from and me.c == c.from.c and Dist(me, c.from) < RT.WAY_STILL then c.at = GetTime(); return c[field] end
		RT.Later(slot, function() return { from = RT.PlayerWorld(), value = make() } end, function(res)
			if R[slot] and R[slot].key == key then R[slot] = { key = key, at = GetTime(), from = res.from, [field] = res.value } end
		end)
		return c[field]
	end
	local from = RT.PlayerWorld()
	local value = make()
	R[slot] = { key = key, at = GetTime(), from = from, [field] = value }
	return value
end

function RT.WayTo(key, target)
	return Kept("routeWay", "way", key, function()
		local me = RT.PlayerWorld()
		return me and target and RT.Travel(me, target, RT.Speed()) or nil
	end)
end

-- "south-west": the way from the player to a world spot (x north, y west).
function RT.Heading(to)
	local me = RT.PlayerWorld()
	if not me or not to or me.c ~= to.c then return nil end
	local a = math.atan2 and math.atan2(to.y - me.y, to.x - me.x) or math.atan(to.y - me.y, to.x - me.x)
	local k = math.floor((a / (math.pi / 4)) + 0.5) % 8
	return ({ "north", "north-west", "west", "south-west", "south", "south-east", "east", "north-east" })[k + 1]
end

local function FlightText(leg) return (leg.npc and (leg.npc .. ", the flight master at ") or "Flight master at ") .. Short(leg.name) end

-- The legs to a destination: the flight master and where it lands (when flying is quickest), then the
-- destination itself, each { world, tip, zone }.
local function Legs(way, dest, destTip, destZone)
	local legs = {}
	if way and way.how == "fly" and type(way.leg) == "table" then
		legs[#legs + 1] = { world = way.leg, tip = { FlightText(way.leg), type(way.land) == "table" and ("Fly to " .. Short(way.land.name)) or nil } }
		if type(way.land) == "table" then
			legs[#legs + 1] = { world = way.land, tip = { "Land at " .. Short(way.land.name), "Then on to " .. (destZone or "the next step") .. " from there" }, zone = way.land.name:match(",%s*(.+)$") }
		end
	end
	if dest then legs[#legs + 1] = { world = dest, tip = destTip, zone = destZone, dest = true } end
	return legs
end

-- Dead (the player, 2026-12-27: "Spellmind ignores the fact that you're dead instead of routing to your
-- corpse"): not released yet, it says to release; a ghost, the way back to the corpse, then the route
-- as it was. The corpse's spot from the game, on the player's map or else the continent's.
function RT.Corpse()
	if not Try(rawget(_G, "UnitIsDeadOrGhost"), "player") then return nil end
	if not Try(rawget(_G, "UnitIsGhost"), "player") then
		return { corpse = true, text = "You're dead", sub = "Release your spirit, and the arrow leads you back to your body.", legs = {} }
	end
	local D, M = rawget(_G, "C_DeathInfo"), rawget(_G, "C_Map")
	local here = RT.Here()
	local Pos = type(D) == "table" and D.GetCorpseMapPosition
	local world
	for _, map in ipairs({ here and here.map or (type(M) == "table" and Try(M.GetBestMapForUnit, "player")), RT.ContinentMap() }) do
		local pos = map and Try(Pos, map)
		local x, y
		if type(pos) == "table" then
			if type(pos.GetXY) == "function" then x, y = pos:GetXY() else x, y = pos.x, pos.y end
		end
		if type(x) == "number" and type(y) == "number" and (x > 0 or y > 0) then world = World(map, x * 100, y * 100) end
		if world then break end
	end
	local text, sub = "Your body", "Run back to it; the route picks up once you're alive."
	if not world then return { corpse = true, text = text, sub = "Run back to it (in a dungeon: its entrance); the route picks up once you're alive.", legs = {} } end
	local path = RT.TrailTo("corpse@" .. math.floor(world.x) .. "," .. math.floor(world.y), world)
	return { corpse = true, away = true, world = world, text = text, sub = sub, path = path,
		legs = { { world = world, path = path, tip = { text, sub }, dest = true } } }
end

function RT.ArrowTarget()
	local dead = RT.Corpse()
	if dead then return dead end
	local route = R.route
	if not route or route.nowhere then return nil end
	local z
	for _, w in ipairs(route.where or {}) do if R.routeAim and w.area == R.routeAim then z = w end end
	local cur = RT.Current()
	if cur and not z then
		local gr = RT.Groups(cur)[1]
		local text = RT.StopZone(cur) .. (gr and RT.GroupText(gr) or RT.GoalText(cur.goals[1]))
		local cx, cy = RT.StopPoint(cur)
		local target = World(RT.StopMap(cur), cx, cy)
		local here = RT.Here()
		-- In another zone: the quickest way there, leg by leg.
		if target and here and RT.StopMap(cur) ~= here.map then
			local plan = RT.PlanTo(cur.key, { map = RT.StopMap(cur), x = cur.x, y = cur.y }, { text, "Your next step." }, cur.zoneName)
			if plan then local t = RT.PlanTarget(plan); if t then t.step = cur end; return t end
			if RT.OnTaxi() then return { text = "In flight", sub = "The way on is worked out when you land.", legs = {}, away = true, step = cur } end
			local way = RT.WayTo(cur.key, target)
			local legs = Legs(way, target, { text, "Your next step." }, cur.zoneName)
			if way and way.how == "hearth" then
				return { hearth = true, text = "Use your hearthstone", sub = (way.via and (way.via:gsub("^hearthstone ", "")) or "") .. ", then on to " .. (cur.zoneName or "the next step"), legs = legs, away = true }
			end
			if way and way.how == "fly" and type(way.leg) == "table" then
				local land = type(way.land) == "table" and Short(way.land.name)
				return { world = way.leg, text = FlightText(way.leg), sub = "then fly to " .. (land or "?") .. ", for: " .. text, legs = legs, away = true }
			end
			local dir = RT.Heading(target)
			return { world = target, text = text, sub = dir and ("head " .. dir .. " to " .. (cur.zoneName or "the next zone")) or nil, legs = legs, away = true }
		end
		return { world = target, text = text, path = RT.TrailTo(cur.key .. "@" .. math.floor(cx * 10) .. "," .. math.floor(cy * 10), target), step = cur }
	end
	-- Else the zone noted next (a trip's), as the band says it (the player, 2026-12-01: the band said
	-- "Next: Stranglethorn Vale (the plan)" and the way there led to the boat for Desolace), else the best.
	z = z or RT.NextZone(route) or RT.WhereLines(route)[1]
	if not z then return nil end
	if z.spot then
		local plan = RT.PlanTo("zone:" .. tostring(z.area), { map = z.map, x = z.spot.x, y = z.spot.y },
			{ z.zone .. (z.spot.giver and (": " .. z.spot.giver) or ""), RT.WhereText(z), "Where the arrow is heading." }, z.zone)
		if plan then local t = RT.PlanTarget(plan); t.zone = z; return t end
	end
	local dest = z.spot and World(z.map, z.spot.x, z.spot.y)
	local legs = Legs({ how = z.how, leg = z.leg, land = z.land }, dest,
		{ z.zone .. (z.spot and z.spot.giver and (": " .. z.spot.giver) or ""), RT.WhereText(z), "Where the arrow is heading." }, z.zone)
	if z.leg == "hearth" then
		return { hearth = true, zone = z, legs = legs, text = "Use your hearthstone", sub = (z.via and (z.via:gsub("^hearthstone ", "")) or "") .. ", then on to " .. z.zone }
	end
	if type(z.leg) == "table" then
		return { world = z.leg, zone = z, legs = legs, text = FlightText(z.leg), sub = RT.LandText(z) }
	end
	return { world = dest, zone = z, legs = legs, text = z.zone .. (z.spot and z.spot.giver and (": " .. z.spot.giver) or "") }
end

-- Where a flight to a zone comes down: in the zone itself (its flight path's name says the zone:
-- "Menethil Harbor, Wetlands"), or at a known path short of it.
function RT.LandsIn(z)
	local name = type(z.land) == "table" and z.land.name
	return type(name) == "string" and DG().Norm(name:match(",%s*(.+)$") or "") == DG().Norm(z.zone) or false
end
function RT.LandText(z)
	if type(z.land) ~= "table" then return "then fly on to " .. z.zone end
	local at = Short(z.land.name)
	if RT.LandsIn(z) then return "then fly to " .. at end
	return "then fly to " .. at .. ", and on to " .. z.zone .. " from there"
end

-- The arrow's turn (radians, counterclockwise from straight up) and the yards from the player to a
-- spot. The game's world positions run x to the north and y to the west; its facing is 0 to the north,
-- counterclockwise.
function RT.Bearing(me, to, facing)
	local north, west = to.x - me.x, to.y - me.y
	local angle = math.atan2 and math.atan2(west, north) or math.atan(west, north)
	return angle - (facing or 0), math.sqrt(north * north + west * west)
end

function RT.BuildArrow()
	if RT.arrow then return RT.arrow end
	local a = CreateFrame("Button", "SpellmindArrow", UIParent)
	a:SetSize(64, 64)
	local spot = UI().arrow
	if type(spot) == "table" and spot[1] then a:SetPoint(spot[1], UIParent, spot[1], tonumber(spot[2]) or 0, tonumber(spot[3]) or 0)
	else a:SetPoint("TOP", UIParent, "TOP", 0, -120) end
	a:SetFrameStrata("MEDIUM")
	a:SetClampedToScreen(true)
	a:EnableMouse(true)
	a:SetMovable(true)
	a:RegisterForDrag("LeftButton")
	a:SetScript("OnDragStart", function(self) self:StartMoving() end)
	a:SetScript("OnDragStop", function(self)
		self:StopMovingOrSizing()
		local p, _, _, x, y = self:GetPoint()
		UI().arrow = { p or "CENTER", math.floor((tonumber(x) or 0) + 0.5), math.floor((tonumber(y) or 0) + 0.5) }
	end)
	if a.RegisterForClicks then a:RegisterForClicks("RightButtonUp") end
	a:SetScript("OnClick", function(_, button) if button == "RightButton" then RT.ArrowOff(true) end end)
	a:SetScript("OnEnter", function(self)
		if not GameTooltip then return end
		GameTooltip:SetOwner(self, "ANCHOR_BOTTOM")
		GameTooltip:SetText("Spellmind: the route")
		GameTooltip:AddLine("Points at the current step. Drag to move it; right-click to hide it (/sm arrow shows it again).", 1, 1, 1, true)
		GameTooltip:Show()
	end)
	a:SetScript("OnLeave", function() if GameTooltip then GameTooltip:Hide() end end)
	-- The game's own arrow art (the minimap's), turned.
	a.tex = a:CreateTexture(nil, "ARTWORK")
	a.tex:SetSize(48, 48)
	a.tex:SetPoint("CENTER", a, "CENTER", 0, 4)
	a.tex:SetTexture("Interface\\Minimap\\MinimapArrow")
	a.dist = a:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
	a.dist:SetPoint("TOP", a, "BOTTOM", 0, 4)
	a.text = a:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	a.text:SetPoint("TOP", a.dist, "BOTTOM", 0, -2)
	a.text:SetWidth(240)
	a.sub = a:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
	a.sub:SetPoint("TOP", a.text, "BOTTOM", 0, -2)
	a.sub:SetWidth(240)
	local acc = 0
	a:SetScript("OnUpdate", function(_, dt)
		acc = acc + (tonumber(dt) or 0)
		if acc >= RT.ARROW_TICK then acc = 0; RT.ArrowUpdate() end
	end)
	a:Hide()
	RT.arrow = a
	return a
end

-- Shown while the tracker is, unless the player hid it.
function RT.ArrowSync()
	local show = RT.Shown() and not UI().arrowOff
	if not show then if RT.arrow then RT.arrow:Hide() end return end
	local a = RT.BuildArrow()
	if not a:IsShown() then a:Show() end
	RT.ArrowUpdate()
end

function RT.ArrowOff(off)
	UI().arrowOff = off and true or nil
	RT.ArrowSync()
	if off then ns.Chat.System("The route's arrow is hidden. /sm arrow shows it again.") end
end

-- /sm arrow: the arrow back (and the tracker with it), or hidden.
function RT.ToggleArrow()
	if UI().arrowOff or not RT.Shown() then
		UI().arrowOff = nil
		RT.Toggle(true)
		return true
	end
	RT.ArrowOff(true)
	return false
end

function RT.ArrowUpdate()
	pcall(RT.NoteOutside)
	local a = RT.arrow
	if not a or not a:IsShown() then return end
	local t = RT.ArrowTarget()
	a.turn, a.yards = nil, nil
	local function Still(dist, text, sub)
		a.tex:Hide()
		a.dist:SetText(dist or "")
		a.text:SetText(text or "")
		a.sub:SetText(sub or "")
	end
	if RT.OnTaxi() then return Still("", (ns.Theme and ns.Theme.Accent() or "|cffb48cff") .. "In flight|r", "The route picks up where you land.") end
	if not t then return Still("", "|cff19ff19Nothing left on the route here.|r") end
	if t.hearth then return Still("", t.text, t.sub) end
	local me = RT.PlayerWorld()
	local facing = ns.Plain(Try(rawget(_G, "GetPlayerFacing")))
	if not me or type(facing) ~= "number" then return Still("|cff888888No position in here|r", t.text, t.sub) end
	if not t.world then return Still("", t.text, t.sub) end
	if t.world.c ~= me.c then return Still("|cff888888On another continent|r", t.text, t.sub) end
	-- Inside the current step's area (the player, 2026-11-20: 139 yd to the middle of the murlocs, standing
	-- among them): no arrow, no yards; it says so.
	if t.step and RT.InArea(t.step) then
		local now = false
		for _, g in ipairs(t.step.goals or {}) do if g.here and not RT.GoalDone(g) then now = true end end
		return Still(now and "|cff19ff19Here, now|r" or "|cff19ff19You're in the area|r", t.text, t.sub)
	end
	local aim, along = t.world, nil
	if t.path then aim, along = RT.LookAhead(me, t.path, t.world) end
	local turn, yards = RT.Bearing(me, aim, facing)
	yards = along or yards
	if yards <= RT.ARRIVE_YARDS then return Still("|cff19ff19You're there|r", t.text, t.sub) end
	a.tex:Show()
	a.tex:SetRotation(turn)
	local off = math.abs(((turn + math.pi) % (2 * math.pi)) - math.pi)
	if off <= RT.AHEAD then a.tex:SetVertexColor(0.35, 1, 0.35) else a.tex:SetVertexColor(1, 0.82, 0) end
	a.dist:SetText(math.floor(yards + 0.5) .. " yd")
	a.text:SetText(t.text or "")
	a.sub:SetText(t.sub or "")
	a.turn, a.yards = turn, yards
end

---------------------------------------------------------------------------
-- The world map (phase 2): the next steps numbered, their objectives' areas shaded
---------------------------------------------------------------------------

-- The player (2026-11-19): "shaded areas with numbers indicating which step they're for". On the
-- route's own zone map, while the tracker is open: a numbered dot at each step still to do (the
-- tracker's Step numbers; hover for what it is, click for the game's pin), and over each kill or loot
-- objective the area its mobs or objects are in (the current step gold, the rest Spellmind's purple).
-- Drawn on the map's canvas, under the map's own pins (Questie's spawn marks stay on top).
RT.MAP_STEPS = 12
RT.DOT = 19 -- on screen at any zoom (the player, 2026-11-20: zoomed in, the dots were big and overlapped)
local AREA_TEX = "Interface\\AddOns\\Spellmind\\Media\\Area"
local DOT_TEX = "Interface\\AddOns\\Spellmind\\Media\\Dot"
local marks = { areas = {}, dots = {}, shown = 0 }
RT.marks = marks

-- Above the map's own art, under its points of interest (Questie's marks among them): the map gives
-- each kind of pin its frame level (seen in game, 2026-11-19: a layer 2 levels over the canvas was
-- under the map's art, and nothing showed).
RT.MAP_POI_LEVEL = "PIN_FRAME_LEVEL_AREA_POI"
-- OpenMap (the player, 2026-12-22: near a zone's edge, or zoomed in and out, the route flashed and went): its
-- stitched map shows every zone at once, the map underneath following the view (a neighbour near a border, the
-- continent zoomed out), and its art lies over the canvas's own pins. Its API (OpenMapAPI, docs/api.md) says.
local function OpenMapCall(name)
	local O = rawget(_G, "OpenMapAPI")
	if type(O) ~= "table" or type(O[name]) ~= "function" then return nil end
	local ok, v = pcall(O[name])
	return ok and v or nil
end
local function Stitched() return OpenMapCall("IsStitched") == true end
function RT.MapStitched() return Stitched() end
local function LayerLevel(W, canvas)
	local m = type(W.GetPinFrameLevelsManager) == "function" and Try(W.GetPinFrameLevelsManager, W) or nil
	local lvl = type(m) == "table" and type(m.GetValidFrameLevel) == "function" and tonumber((Try(m.GetValidFrameLevel, m, RT.MAP_POI_LEVEL))) or nil
	lvl = lvl and math.max(1, lvl - 1) or (tonumber((canvas:GetFrameLevel())) or 1) + 100
	-- Over OpenMap's art, as it lifts other addons' pins.
	local top = Stitched() and tonumber(OpenMapCall("ArtTopLevel")) or nil
	if top then lvl = math.max(lvl, top + 2) end
	return lvl
end
local function Layer(W, canvas)
	local l = marks.layer
	if not l then
		l = CreateFrame("Frame", "SpellmindRouteMap", canvas)
		l:SetAllPoints(canvas)
		local wait = 0
		l:SetScript("OnUpdate", function(_, dt)
			wait = wait - (tonumber(dt) or 0)
			if wait > 0 then return end
			wait = RT.LINE_TICK
			pcall(RT.MapLive)
		end)
		marks.layer = l
	end
	l:SetFrameLevel(LayerLevel(W, canvas))
	return l
end
local function AreaTex(layer, k)
	local t = marks.areas[k]
	if not t then
		t = layer:CreateTexture(nil, "BACKGROUND")
		t:SetTexture(AREA_TEX)
		marks.areas[k] = t
	end
	return t
end
local function Dot(layer, k, pool)
	pool = pool or marks.dots
	local d = pool[k]
	if d then return d end
	d = CreateFrame("Button", nil, layer)
	d:SetSize(RT.DOT, RT.DOT)
	d.tex = d:CreateTexture(nil, "ARTWORK")
	d.tex:SetAllPoints(d)
	d.tex:SetTexture(DOT_TEX)
	d.num = d:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
	d.num:SetPoint("CENTER", d, "CENTER", 0, 0)
	d:SetScript("OnEnter", function(self)
		if GameTooltip and self.tip then
			GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
			GameTooltip:SetText(self.tip[1])
			for k = 2, #self.tip do GameTooltip:AddLine(self.tip[k], 1, 1, 1, true) end
			GameTooltip:Show()
			return
		end
		if not GameTooltip or not self.stop then return end
		GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
		GameTooltip:SetText("Step " .. self.index)
		for _, gr in ipairs(RT.Groups(self.stop)) do GameTooltip:AddLine(RT.GroupText(gr), 1, 1, 1, true) end
		if self.waits then GameTooltip:AddLine(RT.WaitText(self.waits), 0.6, 0.6, 0.6, true) end
		GameTooltip:Show()
	end)
	d:SetScript("OnLeave", function() if GameTooltip then GameTooltip:Hide() end end)
	pool[k] = d
	return d
end

-- A world spot on the map shown (0-100), or nil when it's off that map.
local function OnMap(world, mapID)
	local M = rawget(_G, "C_Map")
	if not world or not mapID or type(M) ~= "table" or type(M.GetMapPosFromWorldPos) ~= "function" then return nil end
	local V = rawget(_G, "CreateVector2D")
	local v = type(V) == "function" and V(world.x, world.y) or { x = world.x, y = world.y }
	local ok, _, pos = pcall(M.GetMapPosFromWorldPos, world.c, v, mapID)
	if not ok or type(pos) ~= "table" then return nil end
	local x, y
	if type(pos.GetXY) == "function" then x, y = pos:GetXY() else x, y = pos.x, pos.y end
	if type(x) ~= "number" or type(y) ~= "number" or x < 0 or x > 1 or y < 0 or y > 1 then return nil end
	return x * 100, y * 100
end
-- A world spot on a map's coordinates (0-100), off the map too (for the edge toward it).
local function OnMapRaw(world, mapID)
	local M = rawget(_G, "C_Map")
	if not world or not mapID or type(M) ~= "table" or type(M.GetMapPosFromWorldPos) ~= "function" then return nil end
	local V = rawget(_G, "CreateVector2D")
	local v = type(V) == "function" and V(world.x, world.y) or { x = world.x, y = world.y }
	local ok, _, pos = pcall(M.GetMapPosFromWorldPos, world.c, v, mapID)
	if not ok or type(pos) ~= "table" then return nil end
	local x, y
	if type(pos.GetXY) == "function" then x, y = pos:GetXY() else x, y = pos.x, pos.y end
	if type(x) ~= "number" or type(y) ~= "number" then return nil end
	return x * 100, y * 100
end
-- Where the line from (x1, y1), on the map, to (x2, y2), off it, crosses its edge (kept 3% in).
RT.EDGE_IN = 3
local function Clip(x1, y1, x2, y2)
	local lo, hi = RT.EDGE_IN, 100 - RT.EDGE_IN
	local t = 1
	local dx, dy = x2 - x1, y2 - y1
	if dx > 0 and x2 > hi then t = math.min(t, (hi - x1) / dx) elseif dx < 0 and x2 < lo then t = math.min(t, (lo - x1) / dx) end
	if dy > 0 and y2 > hi then t = math.min(t, (hi - y1) / dy) elseif dy < 0 and y2 < lo then t = math.min(t, (lo - y1) / dy) end
	if t <= 0 then return nil end
	return x1 + dx * t, y1 + dy * t
end
marks.legs = {}
marks.legsShown = 0

RT.LINE_TICK = 0.1 -- seconds between moves of the line from the player
marks.lines = {}
marks.linesShown = 0
-- The same width on screen at any zoom (the map's canvas scales its children).
local function Scale()
	local W = rawget(_G, "WorldMapFrame")
	local s = W and type(W.GetCanvasScale) == "function" and tonumber((Try(W.GetCanvasScale, W))) or nil
	return (s and s > 0) and s or 1
end
local function MapLine(layer, x1, y1, x2, y2, r, g, b, a, thick)
	marks.linesShown = marks.linesShown + 1
	local l = marks.lines[marks.linesShown]
	if not l then
		l = layer:CreateLine(nil, "ARTWORK")
		marks.lines[marks.linesShown] = l
	end
	l:SetThickness(thick / Scale())
	l:SetColorTexture(r, g, b, a)
	l:SetStartPoint("TOPLEFT", layer, x1, -y1)
	l:SetEndPoint("TOPLEFT", layer, x2, -y2)
	l:Show()
	return l
end
-- The player on the map shown (canvas units), or nil.
local function PlayerOnMap(mapID, route, cw, ch)
	local here = RT.Here()
	if here and here.map == mapID then return { here.x / 100 * cw, here.y / 100 * ch } end
	-- On OpenMap's stitched map, past the map underneath too: the view shows beyond it.
	local x, y = (Stitched() and OnMapRaw or OnMap)(RT.PlayerWorld(), mapID)
	if x then return { x / 100 * cw, y / 100 * ch } end
	return nil
end

-- Drawn again when the map opens, changes map or changes size.
local hooked
local function Hook(W)
	if hooked then return end
	hooked = true
	local function Again() pcall(RT.DrawMap) end
	if type(W.HookScript) == "function" then W:HookScript("OnShow", Again) end
	if type(W.OnMapChanged) == "function" then hooksecurefunc(W, "OnMapChanged", Again) end
	if type(W.OnCanvasSizeChanged) == "function" then hooksecurefunc(W, "OnCanvasSizeChanged", Again) end
	-- OpenMap's view moved or zoomed (a few times a second at most), or its stitched map came or went.
	local O = rawget(_G, "OpenMapAPI")
	if type(O) == "table" and type(O.RegisterCallback) == "function" then
		pcall(O.RegisterCallback, marks, "OpenMap_ViewChanged", Again)
		pcall(O.RegisterCallback, marks, "OpenMap_StitchedChanged", Again)
	end
end

function RT.DrawMap()
	local W = rawget(_G, "WorldMapFrame")
	if type(W) ~= "table" or type(W.GetCanvas) ~= "function" then return end
	Hook(W)
	local canvas = W:GetCanvas()
	if not canvas then return end
	local layer = Layer(W, canvas)
	for _, t in pairs(marks.areas) do t:Hide() end
	for _, d in pairs(marks.dots) do d:Hide(); d.stop = nil end
	for _, d in pairs(marks.legs) do d:Hide(); d.tip = nil end
	for _, l in pairs(marks.lines) do l:Hide() end
	marks.shown, marks.legsShown, marks.linesShown, marks.live = 0, 0, 0, nil
	local route = R.route
	if not RT.Shown() or not RT.MapOn() or not W:IsShown() or not route or not route.map then return end
	local shownMap = W:GetMapID()
	local onRouteMap = shownMap == route.map
	local cw, ch = tonumber((canvas:GetWidth())) or 0, tonumber((canvas:GetHeight())) or 0
	if cw <= 0 or ch <= 0 then return end
	local cur = RT.Current()
	local base = tonumber((layer:GetFrameLevel())) or 1
	-- The dots the same size on screen at any zoom, as the lines are (the canvas scales its children).
	local zoom = Scale()
	local D = RT.DOT / zoom
	local na, nd = 0, 0
	local path = {} -- the steps' own spots (canvas units), in order, for the lines
	-- Dots already placed (canvas units): one that would cover another sits beside it (the player,
	-- 2026-11-19: a pick up and its turn-in at Sven Yorgen, two steps apart, were one on the other).
	local placed = {}
	local function Free(px, py)
		local moved = true
		while moved do
			moved = false
			for _, q in ipairs(placed) do
				if math.abs(q[1] - px) < D and math.abs(q[2] - py) < D then px, moved = q[1] + D + 2 / zoom, true; break end
			end
		end
		placed[#placed + 1] = { px, py }
		return px, py
	end
	local going = RT.Traveling(route)
	-- On OpenMap's stitched map, every zone's steps on the map underneath (0-100 past its edges too).
	local stitched = Stitched()
	local function Across(map, x, y)
		if not x or not y then return nil end
		if map == shownMap then return x, y end
		if not stitched then return nil end
		return OnMapRaw(World(map, x, y), shownMap)
	end
	for i, s in ipairs(going and {} or route.stops or {}) do
		if nd >= RT.MAP_STEPS then break end
		local sm = RT.StopMap(s)
		local sx, sy
		if (sm == shownMap or stitched) and not RT.StopDone(s) and not RT.Skipped(s) then sx, sy = Across(sm, RT.StopPoint(s)) end
		if sx then
			local now = s == cur
			local r, g, b = now and 1 or 0.62, now and 0.82 or 0.49, now and 0 or 1
			for _, goal in ipairs(s.goals) do
				if goal.kind == "do" and goal.rx and not RT.GoalDone(goal) and not RT.GoalOff(goal) then
					local ax, ay = Across(sm, goal.ax, goal.ay)
					local ex = Across(sm, goal.ax + goal.rx, goal.ay)
					local _, ey = Across(sm, goal.ax, goal.ay + goal.ry)
					if ax and ex and ey then
						na = na + 1
						local t = AreaTex(layer, na)
						t:ClearAllPoints()
						t:SetPoint("CENTER", layer, "TOPLEFT", ax / 100 * cw, -ay / 100 * ch)
						t:SetSize(2 * math.abs(ex - ax) / 100 * cw, 2 * math.abs(ey - ay) / 100 * ch)
						t:SetVertexColor(r, g, b, now and 0.55 or 0.35)
						t:Show()
					end
				end
			end
			nd = nd + 1
			local d = Dot(layer, nd)
			d:ClearAllPoints()
			path[#path + 1] = { sx / 100 * cw, sy / 100 * ch, now = now }
			local px, py = Free(sx / 100 * cw, sy / 100 * ch)
			d:SetScale(1 / zoom)
			d:SetPoint("CENTER", layer, "TOPLEFT", px * zoom, -py * zoom)
			d.tex:SetVertexColor(r, g, b)
			d.num:SetText(tostring(i))
			if now then d.num:SetTextColor(0.1, 0.05, 0) else d.num:SetTextColor(1, 1, 1) end
			-- Waiting on an earlier step: dimmed, and its tooltip says which.
			local waits = not now and RT.StopWaits(s, route) or nil
			d:SetAlpha(waits and RT.WAIT_ALPHA or 1)
			d.stop, d.index, d.waits = s, i, waits
			d:SetFrameLevel(base + (now and 3 or 1))
			d:Show()
		end
	end
	marks.shown = nd
	local lines = RT.LinesOn()
	local me = lines and PlayerOnMap(shownMap, route, cw, ch) or nil
	-- A line from a point to another along a trail's points between them (world spots) when there's one,
	-- else straight; live: its first part is the one that follows the player.
	local function Along(from, to, interior, r, g, b, live)
		local pts = {}
		for _, w in ipairs(interior or {}) do
			local x, y = OnMapRaw(w, shownMap)
			if x then pts[#pts + 1] = { x / 100 * cw, y / 100 * ch } end
		end
		pts[#pts + 1] = to
		local at = from
		for k, c in ipairs(pts) do
			local first = live and k == 1
			local l = MapLine(layer, at[1], at[2], c[1], c[2], r, g, b, first and 0.9 or 0.7, live and 3 or 2)
			if first then marks.live = { line = l, to = c } end
			at = c
		end
	end
	local t = RT.ArrowTarget()
	local away = t and (t.zone or t.corpse)
	-- The route's line (the player, 2026-11-19, as NeverQuestAlone draws its): from the player to the
	-- current step in gold, kept live as they move, then on through the next steps in purple.
	if lines then
		-- Not while you're inside the current step's area: you're there.
		marks.inArea = path[1] and path[1].now and RT.InArea(cur) or false
		-- Only to the current step, when it's on this map (the player, 2026-11-20: with it in Westfall, the
		-- gold line ran to the first step on Stormwind's map instead).
		if me and path[1] and path[1].now and not away and not marks.inArea then
			local way, meW = t and t.path or nil, RT.PlayerWorld()
			local ahead
			if way and meW and t.world then
				local list = {}
				for _, p in ipairs(way) do list[#list + 1] = p end
				list[#list + 1] = t.world
				ahead = RT.Ahead(meW, list)
				way = {}
				for k = 1, #ahead - 1 do way[k] = ahead[k] end
			end
			Along(me, path[1], way, 1, 0.82, 0, true)
			if marks.live then marks.live.path, marks.live.first, marks.live.target, marks.live.track = t and t.path, ahead and ahead[1], t and t.world, true end
		end
		for k = 1, #path - 1 do MapLine(layer, path[k][1], path[k][2], path[k + 1][1], path[k + 1][2], 0.62, 0.49, 1, 0.7, 2) end
	end
	-- The way somewhere else (the player, 2026-11-19: with the pins gone a chosen zone showed nothing, and
	-- a prep step in another zone left the map empty): the target's legs, each a green » on the maps
	-- that show it, joined by the green line from the player; where the way leaves this map, a » on its
	-- edge toward it.
	local t = RT.ArrowTarget()
	local legs = t and t.legs
	if not legs or #legs == 0 then return end
	local legPts = {}
	local prev = me and { me[1] / cw * 100, me[2] / ch * 100 } or nil
	local stepHere = t.step and (RT.StopMap(t.step) == shownMap or stitched)
	for _, leg in ipairs(legs) do
		-- (On OpenMap's stitched map nothing is off the map: no » on its edge.)
		local x, y = (stitched and OnMapRaw or OnMap)(leg.world, shownMap)
		local edge = false
		if x and leg.dest and stepHere then
			-- Its numbered dot is here already: the line ends on it, no second mark.
			legPts[#legPts + 1] = { x / 100 * cw, y / 100 * ch, path = leg.path }
			break
		end
		if not x and prev then
			-- Off this map: where the line to it crosses the edge.
			local rx, ry = OnMapRaw(leg.world, shownMap)
			if rx then x, y = Clip(prev[1], prev[2], rx, ry); edge = x ~= nil end
		end
		-- Too close to the last leg's mark to be its own (the player, 2026-11-19: on the continent's map the
		-- landing at Darkshire and the step there were one on the other, and the step was pushed aside
		-- over Deadwind Pass): it joins that mark, its words added to the tooltip.
		local last = marks.legsShown > 0 and marks.legs[marks.legsShown] or nil
		if x and last and last.at and math.abs(last.at[1] - x / 100 * cw) < D and math.abs(last.at[2] - y / 100 * ch) < D then
			local tip = { last.tip and last.tip[1] or "" }
			for k = 2, #(last.tip or {}) do tip[#tip + 1] = last.tip[k] end
			for _, line in ipairs(edge and { "Toward " .. (leg.zone or "the next zone") } or leg.tip or {}) do tip[#tip + 1] = line end
			last.tip = tip
			-- How many legs it holds (the player's idea: a number on stacked marks, their tooltips joined).
			last.count = (last.count or 1) + 1
			last.num:SetText("\194\187" .. last.count)
			if edge then break end
		elseif x then
			legPts[#legPts + 1] = { x / 100 * cw, y / 100 * ch, path = leg.path }
			marks.legsShown = marks.legsShown + 1
			local d = Dot(layer, marks.legsShown, marks.legs)
			d.at, d.count = { x / 100 * cw, y / 100 * ch }, 1
			d:ClearAllPoints()
			local px, py = Free(x / 100 * cw, y / 100 * ch)
			d:SetScale(1 / zoom)
			d:SetPoint("CENTER", layer, "TOPLEFT", px * zoom, -py * zoom)
			d.tex:SetVertexColor(0.3, 0.95, 0.4)
			d.num:SetText("\194\187")
			d.num:SetTextColor(0.05, 0.15, 0.05)
			d.tip = edge and { "Toward " .. (leg.zone or "the next zone"), leg.tip and leg.tip[1] or nil } or leg.tip
			d.edge = edge or nil
			d:SetFrameLevel(base + 4)
			d:Show()
			prev = { x, y }
			if edge then break end
		end
	end
	-- Its line, in green: from the player (live) through each leg this map shows.
	if lines and #legPts > 0 then
		if me then Along(me, legPts[1], legPts[1].path, 0.3, 0.95, 0.4, true) end
		for k = 1, #legPts - 1 do Along(legPts[k], legPts[k + 1], legPts[k + 1].path, 0.3, 0.95, 0.4) end
	end
end

-- The line from the player, moved with them a few times a second while the map is open.
function RT.MapLive()
	local live = marks.live
	local W = rawget(_G, "WorldMapFrame")
	if type(W) ~= "table" or not W:IsShown() then return end
	-- Into or out of the current step's area: the line goes or comes back.
	if marks.inArea ~= nil and (RT.InArea((RT.Current())) or false) ~= marks.inArea then pcall(RT.DrawMap); return end
	if not live then return end
	if live.track then
		local cur = R.routeTrailWay and R.routeTrailWay.path or nil
		if cur ~= live.path then pcall(RT.DrawMap); return end
		local meW = live.path and live.target and RT.PlayerWorld()
		if meW then
			local list = {}
			for _, p in ipairs(live.path) do list[#list + 1] = p end
			list[#list + 1] = live.target
			if RT.Ahead(meW, list)[1] ~= live.first then pcall(RT.DrawMap); return end
		end
	end
	local canvas = W:GetCanvas()
	local cw, ch = tonumber((canvas:GetWidth())) or 0, tonumber((canvas:GetHeight())) or 0
	local me = PlayerOnMap(W:GetMapID(), R.route, cw, ch)
	if not me then live.line:Hide(); return end
	live.line:SetStartPoint("TOPLEFT", marks.layer, me[1], -me[2])
	live.line:Show()
end

---------------------------------------------------------------------------
-- For the AI (the advisor part's route): the plan the player sees, so every answer starts from it
---------------------------------------------------------------------------

-- The player (2026-11-19): with the route in place, "Plan my next hour" became "Review my route". The
-- steps in words without their live counts (the quests part has those; a count in here would send the
-- part again at every kill).
RT.AI_STEPS = 10
local function Plain(s)
	local bits = {}
	for _, gr in ipairs(RT.Groups(s)) do
		local names = {}
		for _, g in ipairs(gr.goals) do names[#names + 1] = g.title .. ((gr.kind == "pickup" and g.level) and (" (level " .. g.level .. ")") or "") end
		local list = table.concat(names, ", ")
		if gr.kind == "pickup" then bits[#bits + 1] = "pick up " .. list .. (gr.to and (" from " .. gr.to) or "")
		elseif gr.kind == "turnin" then bits[#bits + 1] = "turn in " .. list .. (gr.to and (" to " .. gr.to) or "")
		else
			local g = gr.goals[1]
			bits[#bits + 1] = "do " .. list .. (g.buy and (" (buy " .. g.buy .. (g.from and (" from " .. g.from) or "") .. ")") or "")
		end
	end
	local at = (tonumber(s.x) and tonumber(s.y)) and (" (at " .. math.floor(s.x + 0.5) .. ", " .. math.floor(s.y + 0.5) .. ")") or ""
	return table.concat(bits, "; ") .. at
end
function RT.Part()
	if not RT.On() then return nil end
	local route = R.route
	if not route or route.nowhere then return nil end
	local O = ns.State.JSON.O
	local steps, skipped = {}, 0
	local _, i = RT.Current()
	local _, total = RT.Progress()
	for k, s in ipairs(route.stops or {}) do
		local skip = RT.Skipped(s)
		if skip then skipped = skipped + 1 end
		if #steps < RT.AI_STEPS and not RT.StopDone(s) and not skip then
			steps[#steps + 1] = ns.State.Text(k .. ". " .. RT.StopZone(s) .. Plain(s) .. (RT.StopLow(s) and " (little XP for the walk: worth skipping?)" or ""), 400)
		end
	end
	local later = {}
	for _, t in ipairs(route.later or {}) do if #later < 6 then later[#later + 1] = ns.State.Text(t, 80) end end
	-- Quests waiting on a step the route can't place, so the AI doesn't send the player to them.
	local waiting = {}
	for _, b in ipairs(route.blocked or {}) do
		if #waiting < 6 then waiting[#waiting + 1] = ns.State.Text(b.title .. " (after " .. b.afterTitle .. ")", 120) end
	end
	for _, g in ipairs(route.inRun or {}) do
		if #waiting < 6 then waiting[#waiting + 1] = ns.State.Text(g.title .. " (picked up in the run)", 120) end
	end
	for _, s in ipairs(route.starts or {}) do
		if #waiting < 6 then waiting[#waiting + 1] = ns.State.Text(s.title .. " (starts from " .. s.item .. (s.from and (", dropped by " .. s.from) or "") .. (s.where and (" in " .. s.where) or "") .. ")", 160) end
	end
	local inRuns = {}
	for _, n in ipairs(route.runOrder or {}) do
		for _, g in ipairs(route.runs[n]) do
			if #inRuns < 6 then inRuns[#inRuns + 1] = ns.State.Text(g.title .. " (in " .. n .. ")", 120) end
		end
	end
	-- XP an hour (the player, 2026-11-28): what the character earns, the next level at it, the route's own.
	local earned, toLevel, lastSession = RT.Pace()
	if lastSession then earned, toLevel = nil, nil end -- the last session's: not what it earns now
	local est = RT.RoutePace(route)
	local going = RT.Traveling(route)
	-- The character's own pace, once some of it is learned: a kill's seconds, a quest's minutes.
	local kills, quests = RT.Learned()
	-- Fastest leveling: the mode, and the quests it leaves out.
	local outList = {}
	for _, t in pairs((RT.FastLeftOut())) do if #outList < 6 then outList[#outList + 1] = t end end
	table.sort(outList)
	local faster = RT.Faster(route)
	-- The trip: the one followed, else the one planned ("Duskwood (~0.8 levels)").
	local plan, following = {}, RT.Following()
	if following then
		for _, n in ipairs(following.names or {}) do plan[#plan + 1] = tostring(n) end
	elseif route.trip then
		for _, z in ipairs(route.trip.legs) do
			plan[#plan + 1] = tostring(z.zone) .. (z.levels and string.format(" (~%.1f levels)", z.levels) or "")
		end
	end
	return O("zone", route.zone, "mode", RT.FastOn() and "fastest leveling" or "all quests", "leftOut", #outList > 0 and outList or nil,
		"fasterIn", faster and faster.to.zone or nil, "plan", #plan > 0 and plan or nil, "followingPlan", following and true or nil, "dungeonQuests", #inRuns > 0 and inRuns or nil, "step", i, "of", total, "steps", #steps > 0 and steps or nil,
		"xpPerHour", earned and earned > 0 and math.floor(earned) or nil, "minutesToLevel", toLevel and math.floor(toLevel + 0.5) or nil,
		"routeXpPerHour", est and math.floor(est) or nil,
		"killSeconds", kills > 0 and math.floor(RT.KillSeconds() + 0.5) or nil, "questMinutes", quests > 0 and math.floor(RT.QuestMinutes() + 0.5) or nil,
		"later", #later > 0 and later or nil, "waiting", #waiting > 0 and waiting or nil, "skipped", skipped > 0 and skipped or nil,
		"headingTo", going and going.zone or nil, "classQuest", route.classLine)
end

---------------------------------------------------------------------------
-- Dungeon prep (the player, 2026-11-19): every quest for one dungeon, the questlines that open them,
-- across zones, then the way in; after the run, the turn-ins
---------------------------------------------------------------------------

-- Where each dungeon's way in is (Spellmind's own table, approximate: the game didn't say where its
-- entrance markers come from): { zone, x, y } by the dungeon's name. Replaced by where the player
-- really stood just outside, the first time they go in (SpellmindDB.routeEntrances).
RT.ENTRANCES = {
	["The Deadmines"] = { "Westfall", 42.6, 71.8 },
	["The Stockade"] = { "Stormwind City", 41.0, 57.5 },
	["Gnomeregan"] = { "Dun Morogh", 24.4, 39.8 },
	["Shadowfang Keep"] = { "Silverpine Forest", 44.8, 67.8 },
	["Scarlet Monastery"] = { "Tirisfal Glades", 84.5, 31.0 },
	["Uldaman"] = { "Badlands", 42.4, 13.0 },
	["The Temple of Atal'Hakkar"] = { "Swamp of Sorrows", 69.7, 53.6 },
	["Ragefire Chasm"] = { "Orgrimmar", 52.8, 49.1 },
	["Wailing Caverns"] = { "The Barrens", 46.0, 36.4 },
	["Razorfen Kraul"] = { "The Barrens", 42.3, 89.9 },
	["Razorfen Downs"] = { "The Barrens", 49.0, 93.9 },
	["Blackfathom Deeps"] = { "Ashenvale", 14.1, 13.9 },
	["Zul'Farrak"] = { "Tanaris", 39.2, 21.3 },
	["Maraudon"] = { "Desolace", 29.2, 62.5 },
	["The Hall of Thanes"] = { "Dun Morogh", 47.0, 52.0 },
}

-- The way in: the player's own (learned), else the table's. { map, x, y, zoneName, learned }.
function RT.Entrance(name)
	local key = DG().Norm(name)
	local mine = ns.db and type(ns.db.routeEntrances) == "table" and ns.db.routeEntrances[key]
	if type(mine) == "table" and mine.map then return { map = mine.map, x = mine.x, y = mine.y, zoneName = mine.zone, learned = true } end
	-- Questie's dungeon table (the player, 2026-11-28: WoW Forever's dungeons aren't in Spellmind's): the
	-- way in on the player's own map when it has one there, else the first.
	local qd = DG().DungeonNamed and DG().DungeonNamed(name)
	if qd and #qd.doors > 0 then
		local here = RT.Here()
		local pick
		for _, d in ipairs(qd.doors) do
			local map = DG().MapForArea(d.zone)
			if map and (not pick or (here and map == here.map)) then pick = { map = map, x = d.x, y = d.y, zone = d.zone } end
		end
		if pick then
			local M = rawget(_G, "C_Map")
			local zn = M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, pick.zone) or nil
			return { map = pick.map, x = pick.x, y = pick.y, zoneName = type(zn) == "string" and zn or nil }
		end
	end
	for n, e in pairs(RT.ENTRANCES) do
		if DG().Norm(n) == key then
			local map = DG().MapNamed(e[1])
			if map then return { map = map, x = e[2], y = e[3], zoneName = e[1] } end
		end
	end
	return nil
end

-- Kept a few times a second while the route is on: where the player stands outside, so that going
-- into a dungeon notes its way in.
-- A flight flown while the route is on: its time kept, from the known path nearest where it began to
-- the one nearest where it landed (each within RT.FLIGHT_NEAR yards).
RT.FLIGHT_NEAR = 150
local function NearestFlight(w)
	local best, bd
	for _, f in ipairs(RT.Flights()) do
		if w and f.c == w.c then local d = Dist(f, w); if d <= RT.FLIGHT_NEAR and (not bd or d < bd) then best, bd = f, d end end
	end
	return best
end
function RT.NoteFlight()
	local onTaxi = Try(rawget(_G, "UnitOnTaxi"), "player") and true or false
	local w = RT.PlayerWorld()
	if onTaxi and not R.routeTaxi then
		local from = R.routeGround and NearestFlight(R.routeGround)
		R.routeTaxi = { from = from and from.name, at = GetTime() }
		-- With its landing known (TakeTaxiNode), the ways planned on the ground are planned again from it (RT.Landing);
		-- else the route's own plan, its flight in it, stays (RT.AirborneLegs).
		if R.routeTaxiTo then R.routePlan, R.routeWay = nil, nil end
	elseif not onTaxi and R.routeTaxi then
		local to = NearestFlight(w)
		local t = R.routeTaxi
		R.routeTaxi = nil
		R.routeTaxiTo = nil
		if t.from and to and to.name ~= t.from then
			ns.db.routeFlightTimes = type(ns.db.routeFlightTimes) == "table" and ns.db.routeFlightTimes or {}
			ns.db.routeFlightTimes[t.from .. ">" .. to.name] = math.floor(GetTime() - t.at + 0.5)
		end
		if R.routeAfterTaxi then RT.Landed() end
	end
	if not onTaxi then R.routeGround = w end
end

-- Where a flight goes (the player, 2026-11-29: mid-flight the way there began "Cross into Eastern
-- Kingdoms, Cross into Wetlands", planned from the air over the continent's map): the flight map's
-- node taken, by its name as World.lua keeps the flight paths.
-- Hooked once, at login.
ns.On("PLAYER_LOGIN", function()
	if R.taxiHooked or type(hooksecurefunc) ~= "function" or type(rawget(_G, "TakeTaxiNode")) ~= "function" then return end
	R.taxiHooked = true
	hooksecurefunc("TakeTaxiNode", function(i)
		local n = Try(rawget(_G, "TaxiNodeName"), i)
		R.routeTaxiTo = type(n) == "string" and n ~= "" and ns.State.Text(n) or nil
	end)
end)
-- On a flight: where it lands, { name, c, x, y, map } (RT.Flights'), or nil when that isn't known.
function RT.Landing()
	if not RT.OnTaxi() or not R.routeTaxiTo then return nil end
	for _, f in ipairs(RT.Flights()) do if f.name == R.routeTaxiTo then return f end end
	return nil
end

function RT.NoteOutside()
	pcall(RT.NoteFlight)
	local here = RT.Here()
	if not here then return end
	local prev = R.routeOutside
	if prev and prev.map ~= here.map and not Try(rawget(_G, "UnitOnTaxi"), "player") then
		local a, b = World(prev.map, prev.x, prev.y), World(here.map, here.x, here.y)
		if a and b and a.c == b.c and Dist(a, b) <= RT.CROSS_YARDS then RT.LearnCrossing(prev, here) end
	end
	R.routeOutside = { map = here.map, x = here.x, y = here.y, zone = here.zone }
	pcall(RT.NoteTrail, World(here.map, here.x, here.y))
end
local function Inside()
	local inst, kind = Try(rawget(_G, "IsInInstance"))
	if not inst or (kind ~= "party" and kind ~= "raid") then return nil end
	local name = Try(rawget(_G, "GetInstanceInfo"))
	return type(name) == "string" and name or nil
end
function RT.OnEnterWorld()
	local name = Inside()
	if not name then return end
	R.routeEntered = R.routeEntered or {}
	R.routeEntered[DG().Norm(name)] = true
	local out = R.routeOutside
	if out and ns.db then
		ns.db.routeEntrances = type(ns.db.routeEntrances) == "table" and ns.db.routeEntrances or {}
		ns.db.routeEntrances[DG().Norm(name)] = { map = out.map, x = out.x, y = out.y, zone = out.zone }
	end
	RT.Refresh()
end
for _, ev in ipairs({ "PLAYER_ENTERING_WORLD", "ZONE_CHANGED_NEW_AREA" }) do ns.On(ev, function() pcall(RT.OnEnterWorld) end) end
-- Been in this session (or every quest for it done: the run is over).
function RT.Entered(name)
	return (R.routeEntered and R.routeEntered[DG().Norm(name)]) and true or false
end

-- The item a quest starts from, and what drops it: { item, itemID, from, npc, where (zone name),
-- zone, x, y, rx, ry (the drop area, when its zone has a map) }, or nil (not started by an item).
function RT.Starter(Q, id, here)
	local by = Try(Q.Quest.startedBy, id)
	local items = type(by) == "table" and type(by[3]) == "table" and by[3] or {}
	local I, N, O = Q.Item, Q.Npc, Q.Object
	local M = rawget(_G, "C_Map")
	for _, itemID in ipairs(items) do
		local name = I and Try(I.name, itemID)
		if type(name) == "string" and name ~= "" then
			local out = { item = name, itemID = itemID }
			local function Try1(T, list)
				for _, who in ipairs(type(list) == "table" and list or {}) do
					local n = T and Try(T.name, who)
					local zone = T and tonumber((Try(T.zoneID, who)))
					if type(n) == "string" and n ~= "" then
						if not out.from then out.from, out.npc = n, (T == N) and who or nil end
						if zone and zone > 0 and not out.where then
							out.where = M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, zone) or nil
						end
						local pts = {}
						if zone and ((here and zone == here.area) or DG().MapForArea(zone)) then AddSpawns(pts, Try(T.spawns, who), zone) end
						local a = RT.Area(pts)
						if a then
							out.from, out.npc = n, (T == N) and who or nil
							out.zone, out.x, out.y, out.rx, out.ry = zone, a.x, a.y, a.rx, a.ry
							return true
						end
					end
				end
			end
			if not Try1(N, I and type(I.npcDrops) == "function" and Try(I.npcDrops, itemID)) then
				Try1(O, I and type(I.objectDrops) == "function" and Try(I.objectDrops, itemID))
			end
			return out
		end
	end
	return nil
end

-- A quest's three places, wherever they are: its giver, its objectives' area, its finisher; each
-- { x, y, map (nil when it's the player's), zoneName } or nil.
local function SpotOn(area, x, y, here)
	if not area or not x or not y then return nil end
	if here and area == here.area then return { x = x, y = y } end
	local map = DG().MapForArea(area)
	if not map then return nil end
	local M = rawget(_G, "C_Map")
	local zname = M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, area) or nil
	return { x = x, y = y, map = map, zoneName = zname }
end
function RT.QuestPlaces(Q, id, here)
	local out = {}
	local _, _, g = DG().Giver(Q, id)
	if g then out.giver = SpotOn(g.zone, g.x, g.y, here); if out.giver then out.giver.name, out.giver.npc = g.name, g.npc end end
	-- Started by an item (the player, 2026-11-28: Lost Relic Carry, from a Titan Relic that a Relic
	-- Guardian drops): where it drops, when that's somewhere the map knows; else who drops it, and where.
	if not g then
		out.starter = RT.Starter(Q, id, here)
		local s = out.starter
		if s and s.zone then
			out.giver = SpotOn(s.zone, s.x, s.y, here)
			if out.giver then out.giver.name, out.giver.npc = s.from, s.npc end
		end
	end
	local area = tonumber((Try(Q.Quest.zoneOrSort, id)))
	if not area or area <= 0 then area = RT.ObjectiveZone(Q, id) end
	if area and area > 0 then
		local c = RT.Area(RT.ObjectiveSpots(Q, id, area))
		if c then out.area = SpotOn(area, c.x, c.y, here); if out.area then out.area.rx, out.area.ry, out.area.cx, out.area.cy = c.rx, c.ry, c.x, c.y end end
	end
	local fin = RT.TurnIn(Q, id, -1)
	if fin and fin.zone then
		local at = RT.TurnIn(Q, id, fin.zone)
		if at and at.spot then out.fin = SpotOn(tonumber(fin.zone), at.spot.x, at.spot.y, here); if out.fin then out.fin.name = at.name end end
	end
	-- Items a vendor sells, also dropped somewhere (the player, 2026-11-20: The Touch of Zanzil's
	-- Simple Wildflowers and Leaded Vial, placed as a drop area in The Barrens for a Stormwind quest):
	-- bought, when the nearest friendly seller is nearer the giver than that area.
	local fromW = g and DG().MapForArea(tonumber(g.zone)) and World(DG().MapForArea(tonumber(g.zone)), g.x, g.y) or RT.PlayerWorld()
	if out.area and RT.OnlyItems(Q, id) then
		local v = RT.NearestVendor(Q, id, fromW)
		local aw = area and DG().MapForArea(area) and World(DG().MapForArea(area), out.area.cx or out.area.x, out.area.cy or out.area.y)
		local vw = v and DG().MapForArea(v.zone) and World(DG().MapForArea(v.zone), v.x, v.y)
		local function Far(w) if not w or not fromW or w.c ~= fromW.c then return 1e12 end return (w.x - fromW.x) ^ 2 + (w.y - fromW.y) ^ 2 end
		if v and Far(vw) < Far(aw) then
			out.area = nil
			out.buy = SpotOn(v.zone, v.x, v.y, here)
			if out.buy then out.buy.item, out.buy.vendor, out.buy.itemID, out.buy.npc = v.item, v.name, v.itemID, v.npc end
		end
	end
	-- Nowhere to do it, and something to buy (the player, 2026-11-20: The Touch of Zanzil's goods): a
	-- vendor in the giver's zone, the turn-in's or here; else the nearest one friendly to the player,
	-- from the giver (the first one found was in The Barrens, for a Stormwind quest).
	if out.buy then out.buy.buys = RT.ItemSellers(Q, id, fromW, { g and tonumber(g.zone), fin and tonumber(fin.zone), here and here.area }) end
	if not out.area and not out.buy then
		local tried = {}
		for _, z in ipairs({ g and tonumber(g.zone), fin and tonumber(fin.zone), here and here.area }) do
			if z and not tried[z] and not out.buy then
				tried[z] = true
				local v = RT.Vendor(Q, id, z)
				if v and v.spot then
					out.buy = SpotOn(z, v.spot.x, v.spot.y, here)
					if out.buy then out.buy.item, out.buy.vendor, out.buy.itemID, out.buy.npc = v.item, v.name, v.itemID, v.npc end
				end
			end
		end
		if not out.buy then
			local v = RT.NearestVendor(Q, id, fromW)
			if v then
				out.buy = SpotOn(v.zone, v.x, v.y, here)
				if out.buy then out.buy.item, out.buy.vendor, out.buy.itemID, out.buy.npc = v.item, v.name, v.itemID, v.npc end
			end
		end
		if out.buy then out.buy.buys = RT.ItemSellers(Q, id, fromW, { g and tonumber(g.zone), fin and tonumber(fin.zone), here and here.area }) end
	end
	return out
end

-- The questline from a step to a dungeon quest: the quests between them, in order (follow-ups walked
-- forward, at most eight deep), or nil.
local function Path(from, to)
	local seen, queue = { [from] = true }, { { from } }
	while #queue > 0 do
		local p = table.remove(queue, 1)
		local last = p[#p]
		if last == to then return p end
		if #p < 9 then
			for _, f in ipairs(RT.FollowUps(last)) do
				if not seen[f] then seen[f] = true; local q = {}; for k, v in ipairs(p) do q[k] = v end; q[#q + 1] = f; queue[#queue + 1] = q end
			end
		end
	end
	return nil
end

-- An area's name, or nil.
local function AreaNameOf(area)
	local M = rawget(_G, "C_Map")
	local n = area and M and type(M.GetAreaInfo) == "function" and Try(M.GetAreaInfo, area) or nil
	return type(n) == "string" and n ~= "" and n or nil
end
-- Who gives a quest and the zone Questie has them in, though it may have no spot for them: { name,
-- zone } (zone nil when it says none), or nil when it names no giver.
function RT.GiverZone(Q, id)
	local by = Try(Q.Quest.startedBy, id)
	if type(by) ~= "table" then return nil end
	for k, kind in ipairs({ "Npc", "Object" }) do
		local T = Q[kind]
		for _, who in ipairs(type(by[k]) == "table" and by[k] or {}) do
			local name = T and Try(T.name, who)
			if type(name) == "string" and name ~= "" then
				local z = T and tonumber((Try(T.zoneID, who)))
				return { name = name, zone = z and z > 0 and z or nil }
			end
		end
	end
	return nil
end

-- Shared by the dungeon prep and the class questlines (the player, 2026-11-20): quests placed step by
-- step (picked up unless in the log, their objectives, their turn-in), then grouped and ordered across
-- zones by the time to get there.
local function QuestPlacer(route, Q, here, log)
	local P = { raw = {}, placed = {} }
	function P.Place(kind, id, title, spot, to, x)
		if not spot then return false end
		local g = { kind = kind, q = id, title = title, to = to }
		for k, v in pairs(x or {}) do g[k] = v end
		g.sx, g.sy = spot.x, spot.y
		P.raw[#P.raw + 1] = { x = spot.x, y = spot.y, map = spot.map, zoneName = spot.zoneName, goals = { g } }
		P.placed[kind .. ":" .. id .. ((x and x.sub) and ("." .. x.sub) or "")] = true
		return true
	end
	-- One quest, as far as it goes: picked up (unless in the log), its objectives (when outside), its
	-- turn-in (unless it's this dungeon's and not done yet: that's after the run).
	function P.Quest(id, title, dungeonQuest)
		local p = RT.QuestPlaces(Q, id, here)
		if not log[id] and not Done(id) then
			local lv = tonumber((Try(Q.Quest.questLevel, id)))
			local s = p.starter
			local x = { fromID = p.giver and p.giver.npc, level = lv, startItem = s and s.item, startFrom = s and s.from }
			if not P.Place("pickup", id, title, p.giver, p.giver and p.giver.name, x) then
				-- Started by an item that drops where the map can't show (in a dungeon): said, with who drops it.
				if s then
					route.starts = route.starts or {}
					table.insert(route.starts, { q = id, title = title, item = s.item, from = s.from, where = s.where })
				else
					-- Who gives it, where Questie has no spot for them: their zone, when it says (the review,
					-- 2026-11-28: Earthseer Farsen, Old Ironforge Incursion's giver, in Dun Morogh).
					local gz = RT.GiverZone(Q, id)
					local outdoor = gz and gz.zone and gz.zone ~= P.runArea and not (DG().DungeonAt and DG().DungeonAt(gz.zone)) and AreaNameOf(gz.zone)
					if outdoor then
						route.elsewhere[outdoor] = route.elsewhere[outdoor] or {}
						table.insert(route.elsewhere[outdoor], { kind = "pickup", q = id, title = title, fromName = gz.name })
					-- The dungeon's own quest, its giver in no zone outside (the player, 2026-11-28: Fallen in the Fen and
					-- Heartwoven, from NPCs inside Excavation Site: Wetlands, were "No known spot"): picked up in the run.
					elseif P.runArea and tonumber((Try(Q.Quest.zoneOrSort, id))) == P.runArea then
						route.inRun = route.inRun or {}
						table.insert(route.inRun, { q = id, title = title })
					else
						route.elsewhere[""] = route.elsewhere[""] or {}
						table.insert(route.elsewhere[""], { kind = "pickup", q = id, title = title })
					end
				end
				return false
			end
		end
		if p.area and not (log[id] and Complete(id)) then
			P.Place("do", id, title, p.area, nil, { ax = p.area.cx, ay = p.area.cy, rx = p.area.rx, ry = p.area.ry })
		elseif p.buy and not (log[id] and Complete(id)) then
			-- Each item where it's got, a step of its own (the player, 2026-11-20).
			local placedOne = false
			if type(p.buy.buys) == "table" and #p.buy.buys > 1 then
				for k, b in ipairs(p.buy.buys) do
					local at = (not b.none) and b.zone and SpotOn(b.zone, b.x, b.y, here) or p.buy
					if P.Place("do", id, title, at, nil, { sub = k, buy = b.item, from = b.name, take = b.take, none = b.none, buyID = b.itemID, fromID = b.npc, empty = b.empty }) then placedOne = true end
				end
			end
			if not placedOne then P.Place("do", id, title, p.buy, nil, { buy = p.buy.item, from = p.buy.vendor, buys = p.buy.buys, buyID = p.buy.itemID, fromID = p.buy.npc }) end
		end
		if not dungeonQuest or (log[id] and Complete(id)) then P.Place("turnin", id, title, p.fin, p.fin and p.fin.name) end
		return true
	end
	return P
end
-- A stop's goals in the quests' own order (the player, 2026-11-20: at Doc Mixilpixil, the next Touch of
-- Zanzil's pick up came before handing in the one done): each goal after the ones the rules put
-- before it in the same stop (pick up, objectives, turn-in, then the follow-up's pick up); else
-- turn-ins first (one may open the next quest), then pick ups, then objectives.
RT.STOP_BASE = { turnin = 0, pickup = 1, ["do"] = 2, enter = 5 }
function RT.SortStop(s, rules)
	local here, level = {}, {}
	for _, g in ipairs(s.goals) do here[RT.GoalKey(g)] = g; level[g] = 0 end
	for _ = 1, #s.goals do
		local changed = false
		for _, r in ipairs(rules or {}) do
			local a, b = here[r[1]], here[r[2]]
			if a and b and a ~= b and level[b] < level[a] + 1 then level[b] = level[a] + 1; changed = true end
		end
		if not changed then break end
	end
	table.sort(s.goals, function(a, b)
		if level[a] ~= level[b] then return level[a] < level[b] end
		return (RT.STOP_BASE[a.kind] or 9) < (RT.STOP_BASE[b.kind] or 9)
	end)
end

local function OrderAcross(route, raw, chains, extra, here)
	-- As the questing route does: what's done never shows; close ones are one stop when they can be.
	local keep = {}
	for _, s in ipairs(raw) do if not RT.StopDone(s) then keep[#keep + 1] = s end end
	local function Rules(stops)
		local rules = RT.Rules(stops, chains)
		local have = {}
		for _, s in ipairs(stops) do for _, g in ipairs(s.goals) do have[RT.GoalKey(g)] = true end end
		for _, r in ipairs(extra) do if have[r[1]] and have[r[2]] then rules[#rules + 1] = r end end
		return rules
	end
	local rules = Rules(keep)
	local stops, stopOf = {}, {}
	for _, s in ipairs(keep) do
		local joined
		for _, t in ipairs(stops) do
			if RT.Yards(s, t, here) <= RT.GROUP_YARDS then
				for _, g in ipairs(s.goals) do stopOf[RT.GoalKey(g)] = t end
				if RT.Orderable(stops, rules, stopOf) then joined = t; break end
			end
		end
		if joined then
			for _, g in ipairs(s.goals) do joined.goals[#joined.goals + 1] = g end
		else
			stops[#stops + 1] = s
			for _, g in ipairs(s.goals) do stopOf[RT.GoalKey(g)] = s end
		end
	end
	for _, s in ipairs(stops) do
		RT.SortStop(s, rules)
		local keys = {}
		for _, g in ipairs(s.goals) do keys[#keys + 1] = RT.GoalKey(g) end
		s.key = table.concat(keys, ",")
	end
	rules = Rules(stops)
	-- Across zones by the time to get there (the player, 2026-11-19: Duskwood, Wetlands, then Stormwind
	-- zig-zagged): the way there's own fastest path (flights, crossings, tram, boats), as yards walked at
	-- the player's speed; within a zone, the yards. Each pair worked out once.
	local speed = RT.Speed()
	local memo = {}
	local function Cost(p, q)
		local pm, qm = p.map or here.map, q.map or here.map
		if pm == qm then return RT.Yards(p, q, here) end
		memo[p] = memo[p] or {}
		local c = memo[p][q]
		if c then return c end
		local _, minutes = RT.Plan({ map = pm, x = p.x, y = p.y }, { map = qm, x = q.x, y = q.y }, speed)
		c = minutes and minutes * 60 * speed or RT.Yards(p, q, here) * RT.PATH_FACTOR
		memo[p][q] = c
		return c
	end
	route.stops = RT.Order(stops, { x = here.x, y = here.y }, here, rules, Cost)
	route.start, route.here = route.start or { x = here.x, y = here.y }, route.here or here
	route.rules = rules
	-- Each quest's XP, for its lines and the pace (the questing route has them from RT.Worth).
	local Q, level = L(), Level()
	route.xp, route.kxp = {}, {}
	for _, s in ipairs(route.stops) do
		for _, g in ipairs(s.goals) do
			if g.q and g.q > 0 and not route.xp[g.q] then
				route.xp[g.q] = RT.QuestXP(g.q, level, Q and tonumber((Try(Q.Quest.questLevel, g.q))))
				route.kxp[g.q] = Q and RT.KillXP(Q, g.q, level, Have(g.q)) or 0
			end
		end
	end
	return route
end

-- The prep route: R.route as RT.Build makes it (stops, rules), with prep = the dungeon's name.
function RT.BuildPrep(name)
	local here = RT.Here()
	local route = { stops = {}, elsewhere = {}, later = {}, built = GetTime(), prep = name }
	R.route = route
	if not here then return Nowhere(route) end
	route.zone, route.map, route.area = here.zone, here.map, here.area
	local Q = L()
	route.db = Q ~= nil
	local qs = Q and DG().Quests(name)
	if not qs then route.noData = true; return route end
	local log = ReadLog()
	local P = QuestPlacer(route, Q, here, log)
	P.runArea = qs.area
	local raw, placed, Place, Quest = P.raw, P.placed, P.Place, P.Quest
	local chains, extra = {}, {}
	local dungeonIds = {}
	-- A chain's step the route can't place holds up the steps after it (the player, 2026-11-28: Lost
	-- Relic Carry starts from a Titan Relic dropped in the run, and the route said to pick up Prehistoric
	-- Prism, its follow-up, as if it were open): those wait, said under Elsewhere with the step first.
	local stuck, waiting = {}, {}
	local function Wait(step, on)
		if waiting[step] then return end
		waiting[step] = true
		route.blocked = route.blocked or {}
		route.blocked[#route.blocked + 1] = { q = step, title = DG().Name(Q, step) or ("quest " .. step), after = on, afterTitle = DG().Name(Q, on) or ("quest " .. on) }
	end
	-- This dungeon's quests open now, and the questlines to the locked ones.
	for _, q in ipairs(qs.pickup) do
		if not q.at then
			if q.after or q.first then
				-- The chain's step to do now, then each quest after it up to this one.
				local start = q.first and q.id or nil
				if not start then
					for _, c in ipairs(qs.chains) do for _, o in ipairs(c.opens) do if o.id == q.id then start = c.id end end end
				end
				local path = start and Path(start, q.id) or (q.first and { q.id }) or nil
				local held
				for k, step in ipairs(path or {}) do
					if held then
						Wait(step, held)
					elseif stuck[step] then
						held = step
					elseif not placed["pickup:" .. step] and not placed["turnin:" .. step] then
						local last = k == #path and not q.first
						if Quest(step, DG().Name(Q, step) or ("quest " .. step), last) then
							if last then dungeonIds[#dungeonIds + 1] = step end
						else
							stuck[step], held = true, step
						end
					end
					if k > 1 and not held then chains[#chains + 1] = { path[k - 1], step } end
				end
			elseif not stuck[q.id] and not waiting[q.id] then
				if Quest(q.id, q.name, true) then dungeonIds[#dungeonIds + 1] = q.id else stuck[q.id] = true end
			end
		else
			route.later[#route.later + 1] = q.name
		end
	end
	-- Its quests already in the log: their turn-ins once done (after the run).
	for id, q in pairs(log) do
		if tonumber((Try(Q.Quest.zoneOrSort, id))) == qs.area then
			dungeonIds[#dungeonIds + 1] = id
			Quest(id, q.title or ("quest " .. id), true)
		end
	end
	-- The way in: known, else the game's marker for one of its quests in the log, which it puts at the way
	-- in (the player, 2026-11-28: Excavation Site: Wetlands, WoW Forever's, had no way in known, and the
	-- prep was "Nothing left here").
	local door = RT.Entrance(name)
	if not door and here.map then
		for _, mq in ipairs(Try(C_QuestLog.GetQuestsOnMap, here.map) or {}) do
			local id = type(mq) == "table" and mq.questID
			if not door and id and log[id] and type(mq.x) == "number" and type(mq.y) == "number" then
				for _, d in ipairs(dungeonIds) do
					if d == id then door = { map = here.map, x = mq.x * 100, y = mq.y * 100, zoneName = here.zone, marker = true } end
				end
			end
		end
	end
	-- Only with something left to do inside (the player, 2026-11-29: every quest done, the turn-ins left,
	-- and after a /reload the prep sent them back in): a quest of it to pick up or not yet complete, one
	-- picked up inside, or an item a boss drops that starts one.
	local inside = #(route.inRun or {}) > 0 or #(route.starts or {}) > 0
	for _, id in ipairs(dungeonIds) do
		if not log[id] or not Complete(id) then inside = true end
	end
	if door and inside then
		local spot = door.map == here.map and { x = door.x, y = door.y } or door
		raw[#raw + 1] = { x = spot.x, y = spot.y, map = spot.map, zoneName = spot.zoneName,
			goals = { { kind = "enter", q = 0, title = name, to = door.learned and nil or ("around " .. math.floor(door.x + 0.5) .. ", " .. math.floor(door.y + 0.5) .. " in " .. (door.zoneName or "?")) } } }
		for _, id in ipairs(dungeonIds) do
			if not log[id] then extra[#extra + 1] = { "pickup:" .. id, "enter:0" } end
			extra[#extra + 1] = { "enter:0", "turnin:" .. id }
		end
	end
	return OrderAcross(route, raw, chains, extra, here)
end

-- A class questline (the player, 2026-11-20: one at a time, as a dungeon's prep): from the step to do
-- now to its last, across zones; a step above the level waits (later).
function RT.BuildClass(id)
	local here = RT.Here()
	local route = { stops = {}, elsewhere = {}, later = {}, built = GetTime() }
	R.route = route
	local _, _, label = RT.Mode()
	route.classLine = label or ("quest " .. tostring(id))
	if not here then return Nowhere(route) end
	route.zone, route.map, route.area = here.zone, here.map, here.area
	local Q = L()
	route.db = Q ~= nil
	local lines = Q and DG().ClassLines()
	if not lines then route.noData = true; return route end
	local line = DG().ClassLine(id)
	if not line then
		-- Done (or no longer this character's): back to questing.
		if ns.Chat and ns.Chat.System then ns.Chat.System("Class quest done: " .. ns.Escape(route.classLine) .. ". The route is back to questing.") end
		local ui = ModeUI()
		ui.mode, ui.classLine, ui.className = nil, nil, nil
		return RT.Build()
	end
	route.classLine = line.name
	local level = Level()
	local log = ReadLog()
	local P = QuestPlacer(route, Q, here, log)
	local chains = {}
	local prev
	for k = line.current.step, #line.steps do
		local step = line.steps[k]
		if not Done(step) then
			local req = tonumber((Try(Q.Quest.requiredLevel, step))) or 1
			if req > level and not log[step] then
				route.later[#route.later + 1] = (DG().Name(Q, step) or ("quest " .. step)) .. " (level " .. req .. ")"
				break
			end
			-- A step the route can't place holds up the rest of the line, as in a dungeon's prep.
			if not P.Quest(step, DG().Name(Q, step) or ("quest " .. step), false) then
				local on = DG().Name(Q, step) or ("quest " .. step)
				route.blocked = route.blocked or {}
				for j = k + 1, #line.steps do
					local nxt = line.steps[j]
					if not Done(nxt) then route.blocked[#route.blocked + 1] = { q = nxt, title = DG().Name(Q, nxt) or ("quest " .. nxt), after = step, afterTitle = on } end
				end
				break
			end
			if prev then chains[#chains + 1] = { prev, step } end
			prev = step
		end
	end
	return OrderAcross(route, P.raw, chains, {}, here)
end

---------------------------------------------------------------------------
-- The way there (the player, 2026-11-19: "fly to Ironforge, walk through Loch Modan and north to
-- Wetlands: the map and the markers should show that"): the fastest path over walking within a zone,
-- crossings between zones, the flight paths the character knows, the tram and the boats, and the
-- hearthstone; shown leg by leg
---------------------------------------------------------------------------

-- Where one zone meets the next (Spellmind's own, approximate: the game has no such data): { zone, x,
-- y, zone, x, y, name, how ("road", "tram", "boat"), minutes (a tram's or a boat's) }. A crossing the
-- player walks is noted exactly (SpellmindDB.routeCrossings) and replaces the one here.
RT.LINKS = {
	{ "Stormwind City", 70.5, 89.5, "Elwynn Forest", 32.0, 50.0, name = "Stormwind's gates" },
	{ "Elwynn Forest", 20.8, 81.0, "Westfall", 61.5, 17.0, name = "the road to Westfall" },
	{ "Elwynn Forest", 31.8, 93.0, "Duskwood", 21.5, 8.5, name = "the bridge to Duskwood" },
	{ "Elwynn Forest", 91.0, 72.5, "Redridge Mountains", 2.7, 75.8, name = "the road to Redridge" },
	{ "Redridge Mountains", 4.0, 92.0, "Duskwood", 92.0, 25.0, name = "Three Corners" },
	{ "Redridge Mountains", 41.8, 6.5, "Burning Steppes", 66.0, 79.0, name = "the road to Burning Steppes" },
	{ "Westfall", 68.5, 71.0, "Duskwood", 8.5, 58.0, name = "the road to Duskwood" },
	{ "Duskwood", 36.0, 95.0, "Stranglethorn Vale", 38.0, 4.0, name = "the road to Stranglethorn" },
	{ "Duskwood", 88.0, 80.0, "Deadwind Pass", 30.0, 30.0, name = "Deadwind Pass" },
	{ "Deadwind Pass", 60.0, 60.0, "Swamp of Sorrows", 5.0, 60.0, name = "the road to the Swamp of Sorrows" },
	{ "Swamp of Sorrows", 32.0, 98.0, "Blasted Lands", 50.0, 2.0, name = "the road to the Blasted Lands" },
	{ "Ironforge", 15.5, 85.5, "Dun Morogh", 53.5, 34.6, name = "the Gates of Ironforge" },
	{ "Dun Morogh", 85.8, 51.0, "Loch Modan", 21.0, 68.0, name = "the North Gate Pass" },
	{ "Loch Modan", 24.5, 1.5, "Wetlands", 57.5, 72.5, name = "Dun Algaz" },
	{ "Loch Modan", 47.0, 96.0, "Badlands", 50.0, 5.0, name = "the road to the Badlands" },
	{ "Wetlands", 53.7, 11.6, "Arathi Highlands", 44.5, 92.0, name = "Thandol Span" },
	{ "Arathi Highlands", 20.0, 30.0, "Hillsbrad Foothills", 86.0, 45.0, name = "the road to Hillsbrad" },
	{ "Hillsbrad Foothills", 13.0, 45.0, "Silverpine Forest", 68.0, 78.0, name = "the road to Silverpine" },
	{ "Silverpine Forest", 45.0, 5.0, "Tirisfal Glades", 55.0, 90.0, name = "the road to Tirisfal" },
	{ "Stormwind City", 64.0, 8.0, "Ironforge", 76.6, 51.0, name = "the Deeprun Tram", how = "tram", minutes = 2 },
	{ "Wetlands", 4.8, 63.0, "Darkshore", 32.5, 44.0, name = "the boat between Menethil Harbor and Auberdine", how = "boat", minutes = 6 },
	{ "Wetlands", 4.8, 57.5, "Dustwallow Marsh", 71.6, 56.3, name = "the boat between Menethil Harbor and Theramore", how = "boat", minutes = 6 },
	{ "Stranglethorn Vale", 25.8, 73.0, "The Barrens", 63.6, 38.6, name = "the boat between Booty Bay and Ratchet", how = "boat", minutes = 6 },
	{ "Darkshore", 33.0, 40.0, "Teldrassil", 55.0, 96.0, name = "the boat between Auberdine and Rut'theran", how = "boat", minutes = 3 },
	-- Kalimdor (the player, 2026-11-29: Desolace from Menethil Harbor had no way past the boat): approximate as
	-- the rest, until walked.
	{ "Darkshore", 44.0, 95.0, "Ashenvale", 27.5, 11.0, name = "the road from Darkshore to Ashenvale" },
	{ "Ashenvale", 3.0, 63.0, "Stonetalon Mountains", 80.0, 42.0, name = "the road from Ashenvale to Stonetalon" },
	{ "Ashenvale", 68.0, 88.0, "The Barrens", 49.0, 6.0, name = "the Mor'shan Ramparts" },
	{ "Ashenvale", 93.0, 39.0, "Azshara", 11.0, 78.0, name = "the road to Azshara" },
	{ "Ashenvale", 56.0, 4.0, "Felwood", 51.0, 92.0, name = "the road to Felwood" },
	{ "Felwood", 66.0, 6.0, "Winterspring", 28.0, 35.0, name = "Timbermaw Hold" },
	{ "Stonetalon Mountains", 33.0, 82.0, "Desolace", 54.0, 4.0, name = "the road from Stonetalon to Desolace" },
	{ "Stonetalon Mountains", 83.0, 97.0, "The Barrens", 33.0, 26.0, name = "the road from Stonetalon to the Barrens" },
	{ "Desolace", 44.0, 97.0, "Feralas", 72.0, 22.0, name = "the road from Desolace to Feralas" },
	{ "Feralas", 89.5, 45.5, "Thousand Needles", 11.0, 38.0, name = "the road from Feralas to Thousand Needles" },
	{ "The Barrens", 44.5, 91.0, "Thousand Needles", 32.0, 22.0, name = "the Great Lift" },
	{ "The Barrens", 62.5, 44.0, "Durotar", 34.0, 42.0, name = "the road to Durotar" },
	{ "The Barrens", 38.5, 60.0, "Mulgore", 68.0, 63.0, name = "the road to Mulgore" },
	{ "The Barrens", 63.0, 63.0, "Dustwallow Marsh", 28.0, 47.0, name = "the road to Dustwallow Marsh" },
	{ "Thousand Needles", 77.0, 77.0, "Tanaris", 51.0, 21.0, name = "the road to Tanaris" },
	{ "Tanaris", 27.0, 56.0, "Un'Goro Crater", 79.0, 23.0, name = "the road to Un'Goro" },
	{ "Silithus", 85.0, 15.0, "Un'Goro Crater", 30.0, 90.0, name = "the road to Silithus" },
}
RT.NO_CROSSING = 2.5 -- between zones with no crossing known, a straight way costs this much more
RT.CROSS_YARDS = 60 -- one tick's move across a border, at most (a loading screen or a flight is no crossing)
RT.LEARNED_NEAR = 400 -- a learned crossing replaces a written one this close, for the same two zones

-- A crossing the player walked: kept, replacing one near it for the same two zones.
function RT.LearnCrossing(from, to)
	ns.db.routeCrossings = type(ns.db.routeCrossings) == "table" and ns.db.routeCrossings or {}
	local list = ns.db.routeCrossings
	local a = World(from.map, from.x, from.y)
	for k = #list, 1, -1 do
		local c = list[k]
		local same = (c.a.map == from.map and c.b.map == to.map) or (c.a.map == to.map and c.b.map == from.map)
		local w = same and World(c.a.map, c.a.x, c.a.y)
		if w and a and Dist(w, a) <= RT.LEARNED_NEAR then table.remove(list, k) end
	end
	list[#list + 1] = { a = { map = from.map, x = from.x, y = from.y }, b = { map = to.map, x = to.x, y = to.y } }
	R.routeLinks = nil
end

-- Every crossing, with its two sides' maps and world spots: the learned, then the written ones no
-- learned one replaces. Worked out once a session (and after a crossing is learned).
-- A zone's map by its name, or by the start of it ("Redridge" for Redridge Mountains, "Elwynn" for
-- Elwynn Forest: the flight paths' short names). Kept for the session.
function RT.ZoneMap(name)
	R.routeZoneMaps = R.routeZoneMaps or {}
	local hit = R.routeZoneMaps[name]
	if hit ~= nil then return hit or nil end
	local map = DG().MapNamed(name)
	if not map then
		local want = DG().Norm(name)
		local M = rawget(_G, "C_Map")
		local E = type(Enum) == "table" and Enum.UIMapType or {}
		for _, c in ipairs(M and Try(M.GetMapChildrenInfo, 947, E.Continent or 2, true) or {}) do
			for _, z in ipairs(Try(M.GetMapChildrenInfo, c.mapID, E.Zone or 3, true) or {}) do
				if not map and type(z) == "table" and type(z.name) == "string" and want ~= "" and DG().Norm(z.name):sub(1, #want) == want then map = z.mapID end
			end
		end
	end
	R.routeZoneMaps[name] = map or false
	return map
end

function RT.Links()
	if R.routeLinks then return R.routeLinks end
	local out = {}
	local function Side(map, x, y) local w = map and World(map, x, y); return w and { map = map, x = x, y = y, w = w } or nil end
	for _, c in ipairs(ns.db and type(ns.db.routeCrossings) == "table" and ns.db.routeCrossings or {}) do
		local a, b = Side(c.a.map, c.a.x, c.a.y), Side(c.b.map, c.b.x, c.b.y)
		if a and b then out[#out + 1] = { a = a, b = b, how = "road", learned = true } end
	end
	for _, l in ipairs(RT.LINKS) do
		local a, b = Side(DG().MapNamed(l[1]), l[2], l[3]), Side(DG().MapNamed(l[4]), l[5], l[6])
		if a and b then
			local replaced = false
			for _, m in ipairs(out) do
				if m.learned and ((m.a.map == a.map and m.b.map == b.map) or (m.a.map == b.map and m.b.map == a.map))
					and (Dist(m.a.w, a.w) <= RT.LEARNED_NEAR or Dist(m.a.w, b.w) <= RT.LEARNED_NEAR) then replaced = true end
			end
			if not replaced then out[#out + 1] = { a = a, b = b, name = l.name, how = l.how or "road", minutes = l.minutes, zoneA = l[1], zoneB = l[4] } end
		end
	end
	R.routeLinks = out
	return out
end

local function ZoneOf(map)
	local M = rawget(_G, "C_Map")
	local info = map and M and Try(M.GetMapInfo, map)
	return type(info) == "table" and info.name or nil
end

-- The fastest path from one spot to another ({ map, x, y }), as nodes with the way to each: nil when
-- no path is known (the crossings don't join the two zones).
function RT.Plan(from, to, speed, loose)
	speed = speed or RT.RUN_SPEED
	local fw, tw = from.w or (from.map and World(from.map, from.x, from.y)), to.map and World(to.map, to.x, to.y)
	if not fw or not tw then return nil end
	local nodes = {}
	local function Node(n) nodes[#nodes + 1] = n; n.i = #nodes; return n end
	local s = Node({ kind = "start", map = from.map, w = fw })
	local d = Node({ kind = "dest", map = to.map, w = tw })
	for _, f in ipairs(RT.Flights()) do if f.map then Node({ kind = "fp", map = f.map, w = f, name = f.name, npc = f.npc }) end end
	local h = RT.Hearth()
	local hn = h and h.map and Node({ kind = "hearth", map = h.map, w = h, name = h.name }) or nil
	for _, l in ipairs(RT.Links()) do
		local a = Node({ kind = "link", map = l.a.map, w = l.a.w, link = l })
		local b = Node({ kind = "link", map = l.b.map, w = l.b.w, link = l })
		a.other, b.other = b, a
	end
	local function Walk(u, v) return Dist(u.w, v.w) * RT.PATH_FACTOR / speed / 60 end
	local dist, prev, how, done = {}, {}, {}, {}
	dist[s.i] = 0
	while true do
		local u, best
		for i, n in ipairs(nodes) do if not done[i] and dist[i] and (not best or dist[i] < best) then u, best = n, dist[i] end end
		if not u or u == d then break end
		done[u.i] = true
		local function Relax(v, cost, kind)
			if v ~= u and not done[v.i] and cost and (not dist[v.i] or best + cost < dist[v.i]) then dist[v.i], prev[v.i], how[v.i] = best + cost, u, kind end
		end
		for _, v in ipairs(nodes) do
			if v.map == u.map and v.w.c == u.w.c and v.kind ~= "hearth" then Relax(v, Walk(u, v), "walk")
			-- Another zone on the same continent with no crossing known on the way (the player, 2026-11-29:
			-- Desolace past the boat): only when no way over the crossings known was found (loose), straight on,
			-- dearer, so a plan is never empty for want of a crossing.
			elseif loose and v.w.c == u.w.c and v.kind ~= "hearth" and (v.kind == "dest" or v.kind == "link") then Relax(v, Walk(u, v) * RT.NO_CROSSING, "walk") end
			if u.kind == "fp" and v.kind == "fp" and v.w.c == u.w.c then Relax(v, RT.FlightMinutes({ name = u.name, x = u.w.x, y = u.w.y }, { name = v.name, x = v.w.x, y = v.w.y }), "fly") end
		end
		if u.kind == "link" and u.other then Relax(u.other, u.link.minutes or Walk(u, u.other), u.link.how) end
		if u == s and hn then Relax(hn, RT.HEARTH_MINUTES, "hearth") end
	end
	-- No way over the crossings known to another continent: once more, straight on between zones where none
	-- is known. (On one continent RT.Travel's way, by flights, is the fallback.)
	if not dist[d.i] then if loose or fw.c == tw.c then return nil end return RT.Plan(from, to, speed, true) end
	local path = {}
	local n = d
	while n do table.insert(path, 1, { node = n, how = how[n.i], at = dist[n.i] }); n = prev[n.i] end
	return path, dist[d.i]
end

-- The path as legs to show and follow: { world, map, tip = { title, line }, zone, hearth }.
function RT.PlanLegs(path, destTip, destZone)
	local legs = {}
	for k = 2, #path do
		local p, n = path[k], path[k].node
		local nxt = path[k + 1]
		local walked = p.how == "walk" and path[k - 1].node.w and RT.TrailBetween(path[k - 1].node.w, n.w) or nil
		if n.kind == "dest" then
			legs[#legs + 1] = { path = walked, world = n.w, map = n.map, tip = destTip, zone = destZone, dest = true }
		elseif p.how == "hearth" then
			legs[#legs + 1] = { path = walked, world = n.w, map = n.map, hearth = true, tip = { "Use your hearthstone", "To " .. tostring(n.name) }, zone = ZoneOf(n.map) }
		elseif n.kind == "fp" and p.how == "fly" then
			legs[#legs + 1] = { path = walked, world = n.w, map = n.map, tip = { "Fly to " .. Short(n.name), "Land at the flight master there" }, zone = ZoneOf(n.map), landing = true }
		elseif n.kind == "fp" and nxt and nxt.how == "fly" then
			legs[#legs + 1] = { path = walked, world = n.w, map = n.map, tip = { (n.npc and (n.npc .. ", the flight master at ") or "Flight master at ") .. Short(n.name), "Fly to " .. Short(nxt.node.name) }, zone = ZoneOf(n.map), takeoff = true }
		elseif n.kind == "link" and nxt and nxt.node == n.other then
			-- The near side of a crossing (the far side is the same place): cross, or take the tram or boat.
			local l, into = n.link, ZoneOf(n.other.map) or "the next zone"
			local title = (l.how == "tram" or l.how == "boat") and ("Take " .. (l.name or ("the " .. l.how))) or ("Cross into " .. into)
			legs[#legs + 1] = { path = walked, world = n.w, map = n.map, tip = { title, (l.how == "road" and l.name) and ("By " .. l.name .. (l.learned and "" or " (about here)")) or ("To " .. into) }, zone = ZoneOf(n.map), crossing = true }
		end
	end
	return legs
end

-- Planned from where the player stands, kept a few seconds per target (the arrow asks many times a
-- second; as the player goes, the next plan starts where they are, so the legs advance).
local function PlanNow(to, destTip, destZone)
	local here = RT.Here()
	local legs
	local land = RT.Landing()
	if land and land.map and to.map then
		-- In the air: from the landing on, the landing first ("In flight to …", RT.AirborneLegs).
		local path = RT.Plan({ map = land.map, w = land }, to, RT.Speed())
		legs = path and RT.PlanLegs(path, destTip, destZone) or {}
		table.insert(legs, 1, { world = land, map = land.map, zone = ZoneOf(land.map), landing = true, tip = { "Fly to " .. Short(land.name), "Land at the flight master there" } })
	elseif RT.OnTaxi() then
		legs = nil -- in the air, the landing not known: nothing rather than a way from the air
	elseif here and to.map then
		local path = RT.Plan({ map = here.map, x = here.x, y = here.y }, to, RT.Speed())
		if path then legs = RT.PlanLegs(path, destTip, destZone) end
	end
	return legs
end
function RT.PlanTo(key, to, destTip, destZone)
	return Kept("routePlan", "legs", key, function() return PlanNow(to, destTip, destZone) end)
end

-- The arrow's target for planned legs: the first, with the second as "then …".
-- On a flight path (the player, 2026-11-20: mid-flight, the way there still began at the flight master
-- left behind, and the map's line pointed back at her): the legs from the landing on, the landing
-- "In flight to Stormwind".
function RT.AirborneLegs(legs)
	if not RT.OnTaxi() then return legs end
	local from
	for k, l in ipairs(legs) do if l.landing then from = k; break end end
	if not from then return legs end
	local out = {}
	for k = from, #legs do
		local l = legs[k]
		if k == from then
			l = { world = l.world, map = l.map, zone = l.zone, landing = true, inFlight = true,
				tip = { (tostring(l.tip and l.tip[1] or ""):gsub("^Fly to", "In flight to")), l.tip and l.tip[2] } }
		end
		out[#out + 1] = l
	end
	return out
end

function RT.PlanTarget(legs)
	legs = RT.AirborneLegs(legs)
	local first, second = legs[1], legs[2]
	if not first then return nil end
	local thenLine = second and ("then " .. second.tip[1]:gsub("^%u", string.lower)) or first.tip[2]
	if first.hearth then return { hearth = true, text = first.tip[1], sub = first.tip[2] .. (second and (", " .. thenLine) or ""), legs = legs, away = true } end
	return { world = first.world, text = first.tip[1], sub = thenLine, legs = legs, away = true, path = first.path }
end

---------------------------------------------------------------------------
-- Trails learned from walking (the player, 2026-11-19: "learned trails, offline for now"): the paths the
-- player walks while the route is on, kept as a road network on this PC only, so the arrow and the
-- lines follow them instead of a straight line over a ridge. Ideas from studying AzerothGPS (none of
-- its code or data): a point every 10 yards, a walk near an old one merged into it, the ends joined to
-- the nearest trail, walking off it dearer than along it and a straight line dearest, and the arrow
-- aimed a little way ahead along the way.
---------------------------------------------------------------------------

-- Kept as squares of ground walked since 0.6.5: Ground.lua (the player, 2026-11-21).
RT.TRAIL_JUMP = 40 -- farther in one tick is a loading screen, a flight or a portal: the trail breaks
RT.TRAIL_JOIN = 150 -- how far to look for ground walked from where a way starts or ends
-- Outside a city (the player, 2026-11-20: "it's just the path I had walked from a different point a to b ... on
-- flat terrain"): a trail is taken only when it's about as direct as the straight way (a road going there
-- anyway), and never one taking you farther than this from the target than you are.
RT.TRAIL_BACK = 30
RT.STRAIGHT_OPEN = 1.3
RT.STRAIGHT_WALKED = 4 -- a road walked end to end, out in the open: taken up to this many times the straight way (its length)
RT.ROAD_SHARE_WALKED = 0.6 -- ... when this much of it is road (shared, or walked RT.ROAD_PASSES times)
-- ... unless the straight line was walked across all along (the player, 2026-12-14: the road by Lake Nazferiti
-- looped east and back round an open field): no stretch of it longer than RT.STRAIGHT_GAP yards without ground
-- walked within RT.STRAIGHT_NEAR of it. Only when it's at least RT.STRAIGHT_GAP_MIN yards: a short one could be
-- over a cliff's edge, and no ground walked says so.
RT.STRAIGHT_GAP, RT.STRAIGHT_NEAR, RT.STRAIGHT_GAP_MIN = 40, 16, 80
RT.ROAD_PASSES = 2 -- walked this many times (or on the shared roads): a road, not a trip taken once
RT.ONCE_COST = 2 -- in a way over roads, ground walked less than that costs this much more
-- yards cost: off a trail, and a straight line with no trail. A straight line costs 3 here, not the 2 AzerothGPS
-- uses: it knows whether the straight line is blocked (its terrain), Spellmind doesn't, and a trail walked is a way
-- that exists.
RT.OFF_TRAIL, RT.STRAIGHT = 1.25, 3
RT.LOOK_NEAR, RT.LOOK_FAR = 36, 84 -- the arrow aims at the trail's points this far ahead, averaged
-- A stretch swum (the player, 2026-11-19: "if I walk across the water because it's faster"): dearer by
-- running speed over swimming speed (the game's two when it says, about 7 against 4.7, so 1.5 a yard).
RT.SWIM_SPEED = 4.72
function RT.SwimCost()
	local _, run, _, swim = Try(rawget(_G, "GetUnitSpeed"), "player")
	run, swim = tonumber(ns.Plain(run)), tonumber(ns.Plain(swim))
	if run and swim and run > 0 and swim > 0 then R.lastSwimCost = math.max(1, run / swim); return R.lastSwimCost end
	return R.lastSwimCost or (RT.RUN_SPEED / RT.SWIM_SPEED)
end

-- One tick of walking: the squares walked through (Ground.lua), nothing on a flight or with the switch off.
function RT.NoteTrail(w)
	if not w or (ns.db and ns.db.routeTrailsOff) or Try(rawget(_G, "UnitOnTaxi"), "player") then ns.Ground.Note(nil); return end
	ns.Ground.Note(w, Try(rawget(_G, "IsSwimming")) and true or false)
end

-- Noted four times a second while the route is on, the arrow shown or not (crossings, flights, trails).
RT.NOTE_TICK = 0.25
if C_Timer and C_Timer.NewTicker then
	C_Timer.NewTicker(RT.NOTE_TICK, function() if RT.Shown() and ns.db then pcall(RT.NoteOutside) end end)
end

-- How many squares of ground this PC knows walked (the Route tab).
function RT.TrailCount() return ns.Ground.Count() end
function RT.ForgetTrails()
	ns.Ground.Forget()
	R.routeTrailAt, R.routeTrailWay = nil, nil
	RT.Refresh()
end

-- The way from one world spot to another over the ground walked (Ground.lua): the points between them
-- (world spots) when it's cheaper than the straight line by the rules above, else nil.
RT.TRAIL_EXPAND = 20000 -- search steps, at most
function RT.TrailBetween(a, b) return ns.Ground.Way(a, b) end

-- The trail from where the player stands to a world spot, kept a few seconds per target.
function RT.TrailTo(key, target)
	return Kept("routeTrailWay", "path", key, function()
		local me = RT.PlayerWorld()
		return me and target and RT.TrailBetween(me, target) or nil
	end)
end

-- A way's points still ahead of the player (world spots, the target last): from the nearest of its own
-- points on, never the target (the player, 2026-11-20, in Stormwind: the target was nearer in a straight
-- line than the trail around the walls), and that one dropped too once they're past it toward the next.
-- The minimap and the world map alike (the player, 2026-11-20: the map's line went back to a point walked past).
-- The stretch the player is beside, not its nearest corner (the player, 2026-12-01: beside the middle
-- of a long straight stretch, its nearest corner was where the way started, behind them: the line ran
-- back to it and turned round): from that stretch's far end on. Never the target's own stretch, unless
-- it's the only one.
function RT.Ahead(me, list)
	if #list <= 1 then
		local out = {}
		for k, p in ipairs(list) do out[k] = p end
		return out
	end
	local last = #list > 2 and #list - 2 or 1 -- the stretches looked at: 1 .. last (k to k + 1)
	local best, bd = nil, nil
	for k = 1, last do
		local a, b = list[k], list[k + 1]
		if (a.c == nil or a.c == me.c) and (b.c == nil or b.c == me.c) then
			local abx, aby = b.x - a.x, b.y - a.y
			local len2 = abx * abx + aby * aby
			local t = len2 > 0 and math.max(0, math.min(1, ((me.x - a.x) * abx + (me.y - a.y) * aby) / len2)) or 0
			local px, py = a.x + t * abx, a.y + t * aby
			local d = (me.x - px) ^ 2 + (me.y - py) ^ 2
			if not bd or d < bd then best, bd = { k = k, t = t }, d end
		end
	end
	-- Before the way's start (beside its first point, not yet along it): from the start.
	local from = (not best or (best.k == 1 and best.t == 0)) and 1 or best.k + 1
	local out = {}
	for k = from, #list do out[#out + 1] = list[k] end
	return out
end

-- Where the arrow aims on a way along points (world spots) to a target: the average of the points
-- RT.LOOK_NEAR to RT.LOOK_FAR yards ahead of the player along it (so a bend doesn't swing it), and the
-- yards still to go along it.
function RT.LookAhead(me, path, target)
	local pts = {}
	for _, p in ipairs(path) do pts[#pts + 1] = p end
	pts[#pts + 1] = target
	-- The way's points still ahead, as the map's line has them (RT.Ahead): from the nearest of its own points,
	-- not the target (in Stormwind the target was nearer in a straight line than the trail around the walls:
	-- the arrow aimed through them), and that one dropped once the player is past it toward the next (the
	-- player, 2026-11-26: the yards went up walking toward the green arrow; they were counted back to the
	-- point just walked past, then on).
	pts = RT.Ahead(me, pts)
	local along, sx, sy, n = 0, 0, 0, 0
	local at = me
	for _, p in ipairs(pts) do
		along = along + Dist(at, p)
		if along >= RT.LOOK_NEAR and along <= RT.LOOK_FAR then sx, sy, n = sx + p.x, sy + p.y, n + 1 end
		at = p
	end
	if n == 0 then
		-- Nothing in the window: the first point past it, or the target.
		local acc = 0
		at = me
		for _, p in ipairs(pts) do acc = acc + Dist(at, p); at = p; if acc >= RT.LOOK_NEAR then return p, along end end
		return target, along
	end
	return { c = me.c, x = sx / n, y = sy / n }, along
end

---------------------------------------------------------------------------
-- Skip chips (the player, 2026-11-19): the route review asks the AI to end with "Skip: <quest>" lines;
-- each one naming a quest on the route becomes a button that skips its steps
---------------------------------------------------------------------------

RT.SKIPS_MAX = 3
-- The quest on the route with this name (any case, colour codes and quotes aside), or nil.
local function OnRoute(name)
	local want = DG().Norm(name)
	if want == "" then return nil end
	for _, st in ipairs(R.route and R.route.stops or {}) do
		for _, g in ipairs(st.goals) do
			if g.title and DG().Norm(g.title) == want then return g.q, g.title end
		end
	end
	return nil
end
-- A reply's text without its "Skip:" lines, and the quests they name that are on the route: { { q, title } }.
function RT.SkipLines(text)
	local keep, skips, seen = {}, {}, {}
	for line in (tostring(text or "") .. "\n"):gmatch("(.-)\n") do
		local plain = line:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")
		local name = plain:match("^[%s%-%*•]*[Ss]kip:%s*(.-)%s*$")
		if name then
			name = name:gsub("^[\"'“‘]+", ""):gsub("[\"'”’%.!]+$", "")
			local q, title = OnRoute(name)
			if q and not seen[q] and #skips < RT.SKIPS_MAX then seen[q] = true; skips[#skips + 1] = { q = q, title = title } end
		else
			keep[#keep + 1] = line
		end
	end
	return table.concat(keep, "\n"):gsub("%s+$", ""), skips
end
-- Every step of a quest skipped (its other quests' goals in a shared stop stay; that stop isn't
-- skipped). Returns how many steps.
function RT.SkipQuest(q)
	-- The quest and the follow-ups planned after it (they can't come without it).
	local set, after = { [q] = true }, R.route and R.route.after or {}
	local grew = true
	while grew do
		grew = false
		for f, pres in pairs(after) do
			if not set[f] then
				for _, p in ipairs(pres) do if set[p] then set[f], grew = true, true end end
			end
		end
	end
	local n = 0
	for _, st in ipairs(R.route and R.route.stops or {}) do
		local only = #st.goals > 0
		for _, g in ipairs(st.goals) do if not set[g.q] then only = false end end
		if only and not (R.routeSkip and R.routeSkip[st.key]) and not RT.StopDone(st) then RT.SetSkip(st.key, true); n = n + 1 end
	end
	return n
end

---------------------------------------------------------------------------
-- /sm route why <step> (the player, 2026-11-19: "so we can ensure we're optimizing our routes"): why a
-- step sits where it is. Its rules (what must come before and after it, and why), its weighting, its
-- spot (for an objective: which of the mobs' groups, and how near the others are), and every earlier
-- place it could go: how much shorter or longer the route would be, and the rule that forbids it.
---------------------------------------------------------------------------

RT.WHY_TRIES = 3 -- the best earlier places shown
local function Bare(t) return (tostring(t or ""):gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")) end
local function Yd(n) return math.floor(n + 0.5) .. " yd" end
-- The goal for a rule's key on the route ("turnin:702"), its stop's number and its words.
local function GoalAt(route, key)
	for i, st in ipairs(route.stops or {}) do
		for _, g in ipairs(st.goals) do
			if RT.GoalKey(g) == key then return i, Bare(RT.GoalText(g)) end
		end
	end
	return nil, key
end
local function RuleWhy(a, b)
	local ka, qa = a:match("^(%a+):(%d+)$")
	local kb, qb = b:match("^(%a+):(%d+)$")
	if qa == qb and ka == "pickup" then return "it has to be picked up first" end
	if qa == qb and ka == "do" then return "its objectives come before the turn-in" end
	if ka == "turnin" and kb == "pickup" then return "a chain: turning in the one opens the other" end
	return "a rule"
end
-- The first rule an order breaks, or nil.
function RT.Broken(order, rules)
	local at = {}
	for i, st in ipairs(order) do for _, g in ipairs(st.goals) do at[RT.GoalKey(g)] = i end end
	for _, r in ipairs(rules) do
		local a, b = at[r[1]], at[r[2]]
		if a and b and a > b then return r end
	end
	return nil
end

function RT.Why(n)
	local route = R.route
	n = tonumber(n)
	if not route or route.nowhere or not route.stops then return { "No route to explain: open it with /sm route." } end
	local st = n and route.stops[n]
	if not st then return { "There's no step " .. tostring(n) .. ": the route has " .. #route.stops .. " (/sm route why <step>)." } end
	local here, cost = route.here or RT.Here(), route.cost or RT.Yards
	local start = route.start or (here and { x = here.x, y = here.y })
	local out = {}
	local function Add(t) out[#out + 1] = t end
	Add("Step " .. n .. " of " .. #route.stops .. ": " .. Bare(Plain(st)))
	local prev, nxt = route.stops[n - 1] or start, route.stops[n + 1]
	if here and prev then
		Add("  The way: " .. Yd(RT.Yards(prev, st, here)) .. " from " .. (n > 1 and ("step " .. (n - 1)) or "where the route began")
			.. (nxt and (", then " .. Yd(RT.Yards(st, nxt, here)) .. " to step " .. (n + 1)) or ""))
	end
	-- Its rules.
	local mine = {}
	for _, g in ipairs(st.goals) do mine[RT.GoalKey(g)] = true end
	local after, before = {}, {}
	for _, r in ipairs(route.rules or {}) do
		if mine[r[2]] and not mine[r[1]] then
			local k, words = GoalAt(route, r[1])
			after[#after + 1] = "  After step " .. tostring(k or "?") .. " (" .. words .. "): " .. RuleWhy(r[1], r[2]) .. "."
		elseif mine[r[1]] and not mine[r[2]] then
			local k, words = GoalAt(route, r[2])
			before[#before + 1] = "  Before step " .. tostring(k or "?") .. " (" .. words .. "): " .. RuleWhy(r[1], r[2]) .. "."
		end
	end
	if #after == 0 and #before == 0 then Add("  No rule ties it to another step.") end
	for _, t in ipairs(after) do Add(t) end
	for _, t in ipairs(before) do Add(t) end
	-- Its weighting.
	if RT.StopLow(st) then
		Add("  Marked worth skipping? (little XP for the walk): its way counts " .. RT.LOW_LATER .. "x in the order, so it comes later.")
	end
	-- Its spot: for an objective, which group of the mobs, and the nearest one to the steps around it.
	local Q = L()
	for _, g in ipairs(st.goals) do
		if g.kind == "do" and Q and here and here.area and not st.map then
			local pts = RT.ObjectiveSpots(Q, g.q, here.area)
			if #pts > 1 then
				local groups = RT.SpawnGroups(pts)
				local mineG
				for _, gr in ipairs(groups) do if math.abs(gr.x - st.x) < 0.05 and math.abs(gr.y - st.y) < 0.05 then mineG = gr end end
				if mineG and #groups > 1 then
					Add("  " .. Bare(g.title) .. ": the spot is " .. (mineG == groups[1] and "the busiest group" or "the group least out of the way")
						.. ", " .. mineG.n .. " of " .. #pts .. " spawns here (" .. #groups .. " groups; the busiest has " .. groups[1].n .. ").")
				end
				local function Nearest(from)
					local best
					for _, p in ipairs(pts) do
						local d = RT.Yards(from, { x = p[1], y = p[2] }, here)
						if not best or d < best then best = d end
					end
					return best
				end
				if prev then
					local near = Nearest(prev)
					local spot = RT.Yards(prev, st, here)
					if near and near + 50 < spot then Add("    The nearest of them to the step before is " .. Yd(near) .. " from it (the spot: " .. Yd(spot) .. ").") end
				end
			end
		end
	end
	-- Something to buy: every seller known, and what Spellmind makes of each (the player, 2026-11-20:
	-- The Touch of Zanzil's goods went to The Barrens).
	for _, g in ipairs(st.goals) do
		if g.kind == "do" and Q and (g.buy or RT.OnlyItems(Q, g.q)) then
			local p = DG().Giver(Q, g.q) and select(3, DG().Giver(Q, g.q))
			local fromW = p and DG().MapForArea(tonumber(p.zone)) and World(DG().MapForArea(tonumber(p.zone)), p.x, p.y) or RT.PlayerWorld()
			local cands = RT.VendorCandidates(Q, g.q, fromW)
			Add("  " .. Bare(g.title) .. ": " .. (g.buy and ("bought from " .. tostring(g.from or "?")) or "gathered where it drops") .. "; " .. #cands .. " seller(s) known:")
			for k, v in ipairs(cands) do
				if k > 8 then Add("    …and " .. (#cands - 8) .. " more (in the saved snapshot)"); break end
				if v.none then Add("    " .. tostring(v.item) .. ": no seller known")
				else
					Add("    " .. tostring(v.item) .. ": " .. tostring(v.name) .. ", " .. tostring(v.zoneName or v.zone or "nowhere known")
						.. " · " .. tostring(v.friendly or "both") .. (v.ok and "" or " (not for you)")
						.. (v.nowhere and " · no spot" or (not v.placed and " · not on a map") or (v.yards and (" · " .. v.yards .. " yd") or " · another continent")))
				end
			end
		end
	end
	-- Every earlier place: the route's length with this step moved there.
	if here and start then
		local base = RT.Length(route.stops, start, here, cost)
		local tries = {}
		for p = 1, n - 1 do
			local try = {}
			for k, s2 in ipairs(route.stops) do if k ~= n then try[#try + 1] = s2 end end
			table.insert(try, p, st)
			tries[#tries + 1] = { p = p, d = RT.Length(try, start, here, cost) - base, broken = RT.Broken(try, route.rules or {}) }
		end
		table.sort(tries, function(a, b) return a.d < b.d end)
		local shown = 0
		for _, t in ipairs(tries) do
			if shown >= RT.WHY_TRIES then break end
			shown = shown + 1
			local what = t.d < -0.5 and (Yd(-t.d) .. " shorter") or (t.d > 0.5 and (Yd(t.d) .. " longer") or "the same")
			local why
			if t.broken then
				local k, words = GoalAt(route, t.broken[1])
				why = "not allowed: step " .. tostring(k or "?") .. " (" .. words .. ") must come first"
			else
				why = t.d < -0.5 and "allowed: |cffff9933the order could be better|r" or "allowed"
			end
			Add("  As step " .. t.p .. ": " .. what .. "; " .. why .. ".")
		end
		if #tries == 0 then Add("  It's the first step.") end
	end
	return out
end

-- The route as it stands, for working out an order away from the game (the player, 2026-11-19: "what
-- would you need?"): kept in SpellmindDB.routeDebug by /sm route why, written to disk at /reload or
-- logout. Its steps (spot, map, goals), its rules, where the order began, the quests worth skipping,
-- and each objective's spawn spots here. Quests and places only: nothing about the character.
RT.DEBUG_SPAWNS = 300
-- This zone's quests not on the route: { { id, title, level, why } }.
function RT.NotHere(route)
	route = route or R.route
	local w = route and route.whyNot
	local Q = L()
	if not w or not Q or not route.area then return {} end
	local index = DG().Index()
	local out = {}
	local ctx, level, here = DG().Context(Q), Level(), route.here or RT.Here()
	if not here then return out end
	for _, id in ipairs(index and index[route.area] or {}) do
		if not w.log[id] and not Done(id) then
			local why = RT.WhyNot(Q, id, ctx, level, here, w.turnsHere, w.fast, w.planned, w.placed)
			if why then out[#out + 1] = { id = id, title = DG().Name(Q, id) or ("quest " .. id), level = tonumber((Try(Q.Quest.questLevel, id))), why = why } end
		end
	end
	return out
end
-- For /sm route why: "Name [33]: why", the ones for this character, nearest your level first;
-- RT.WHY_NOT_LINES at most.
RT.WHY_NOT_LINES = 15
function RT.WhyNotLines()
	local list = {}
	local level = Level()
	for _, e in ipairs(RT.NotHere()) do
		local ql = e.level or 0
		if not e.why:find("^not for this") and e.why ~= "given by the other faction" and ql >= level - RT.BELOW then list[#list + 1] = e end
	end
	table.sort(list, function(a, b)
		local da, db = math.abs((a.level or 0) - level), math.abs((b.level or 0) - level)
		if da ~= db then return da < db end
		return a.title < b.title
	end)
	local out = {}
	for k, e in ipairs(list) do
		if k > RT.WHY_NOT_LINES then out[#out + 1] = "  (and " .. (#list - RT.WHY_NOT_LINES) .. " more)"; break end
		out[#out + 1] = "  " .. e.title .. (e.level and (" [" .. e.level .. "]") or "") .. ": " .. e.why
	end
	return out, #list
end
function RT.Snapshot(whyLines, n)
	local route = R.route
	if not route or route.nowhere then return nil end
	local here = route.here
	local snap = {
		at = date and date("%Y-%m-%d %H:%M") or nil, zone = route.zone, map = route.map, area = route.area,
		level = Level(), size = here and { here.w, here.h } or nil,
		start = route.start and { route.start.x, route.start.y } or nil,
		why = whyLines, step = n, stops = {}, rules = {}, low = {}, spawns = {},
	}
	local Q = L()
	for i, st in ipairs(route.stops or {}) do
		local goals = {}
		for _, g in ipairs(st.goals) do
			goals[#goals + 1] = { kind = g.kind, q = g.q, title = g.title, to = g.to, done = RT.GoalDone(g) or nil, buy = g.buy, from = g.from }
			if g.kind == "do" and Q and (g.buy or RT.OnlyItems(Q, g.q)) then
				snap.vendors = snap.vendors or {}
				local p = select(3, DG().Giver(Q, g.q))
				local fromW = p and DG().MapForArea(tonumber(p.zone)) and RT.World(DG().MapForArea(tonumber(p.zone)), p.x, p.y) or nil
				snap.vendors[g.q] = RT.VendorCandidates(Q, g.q, fromW)
			end
			if g.kind == "do" and Q and route.area and not st.map and not snap.spawns[g.q] then
				local pts, list = RT.ObjectiveSpots(Q, g.q, route.area), {}
				for k, p in ipairs(pts) do
					if k > RT.DEBUG_SPAWNS then break end
					list[#list + 1] = { math.floor(p[1] * 10 + 0.5) / 10, math.floor(p[2] * 10 + 0.5) / 10 }
				end
				snap.spawns[g.q] = list
			end
		end
		snap.stops[i] = { n = i, key = st.key, x = st.x, y = st.y, map = st.map, zone = st.zoneName,
			done = RT.StopDone(st) or nil, skipped = (R.routeSkip and R.routeSkip[st.key]) or nil, goals = goals }
	end
	for _, r in ipairs(route.rules or {}) do snap.rules[#snap.rules + 1] = r[1] .. ">" .. r[2] end
	-- The class questlines, each quest's own data (the player, 2026-11-20: a dwarf's list had night elf
	-- and Horde rogue quests): its races and classes masks, levels, who gives it and their faction.
	local DGm = DG()
	local ctx = Q and DGm.Context(Q)
	snap.you = ctx and { race = ctx.race, class = ctx.class, faction = ctx.faction } or nil
	-- The line's way (the player, 2026-11-21: still straight past a road walked): from where to where, and why.
	local t = RT.ArrowTarget and RT.ArrowTarget()
	local me = RT.PlayerWorld()
	if t and t.world and me then
		local path = RT.TrailBetween(me, t.world)
		local function W(p) return { c = p.c, x = math.floor(p.x + 0.5), y = math.floor(p.y + 0.5) } end
		snap.way = { from = W(me), to = W(t.world), points = path and #path or 0, why = ns.Ground and ns.Ground.last }
	end
	snap.classLines = {}
	for _, l in ipairs(Q and DGm.ClassLines and DGm.ClassLines() or {}) do
		local qs = {}
		for _, id in ipairs(l.steps) do
			local from, friendly = DGm.Giver(Q, id)
			qs[#qs + 1] = { id = id, name = DGm.Name(Q, id), races = tonumber((Try(Q.Quest.requiredRaces, id))), classes = tonumber((Try(Q.Quest.requiredClasses, id))),
				level = tonumber((Try(Q.Quest.questLevel, id))), req = tonumber((Try(Q.Quest.requiredLevel, id))), zone = tonumber((Try(Q.Quest.zoneOrSort, id))),
				from = from, friendly = friendly, done = DGm.Done(id) or nil }
		end
		snap.classLines[#snap.classLines + 1] = { id = l.id, name = l.name, quests = qs }
	end
	for q in pairs(route.low or {}) do snap.low[#snap.low + 1] = q end
	snap.notHere = RT.NotHere(route)
	-- Where each one's objectives and giver are (tools/route-check.mjs: a quest left off whose mobs are
	-- where the route goes anyway, the player, 2026-12-01: "numerous quests in the same area without
	-- back and forth"). Not for one never for this character.
	for _, e in ipairs(snap.notHere) do
		if Q and not e.why:find("^not for this") and e.why ~= "given by the other faction" then
			local c = RT.Area(RT.ObjectiveSpots(Q, e.id, route.area))
			if c then e.at = { math.floor(c.x * 10 + 0.5) / 10, math.floor(c.y * 10 + 0.5) / 10 } end
			local _, _, spot = DG().Giver(Q, e.id)
			if spot and spot.zone == route.area then e.giver = { spot.x, spot.y } end
		end
	end
	return snap
end

