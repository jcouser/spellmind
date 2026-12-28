-- Gold.lua: the Gold tab's numbers the game doesn't show (docs/milestone-14.md).
--
--   income   what came in and went out this session and today, and per hour, from the game's own
--            money changes (PLAYER_MONEY). Kept per character: SpellmindDB.gold[charKey] = { day,
--            earned, spent }. Counting starts when Spellmind is running.
--   costs    what's coming: spells due at the class trainer (Trainer.lua), a profession rank to
--            train, gear about to break.
--   worth    what the bags would fetch: safe to sell at a vendor (Gear.SellList, as the merchant card),
--            and on the auction house from Auctionator's last scan, through its public API
--            (Auctionator.API.v1), for what isn't soulbound.
--
-- Read only: nothing is sold, posted or bought.

local _, ns = ...
local GL = {}
ns.Gold = GL

GL.CALLER = "Spellmind" -- Auctionator's API asks who's calling
GL.PER_HOUR_AFTER = 600 -- a rate needs 10 minutes of play to mean anything
GL.AH_MAX = 5

local R = ns.R

local function Money() return tonumber((ns.Try(GetMoney))) or 0 end
local function Today() return date("%Y-%m-%d") end

local function Day()
	local db = ns.db
	if not db or not ns.State then return { earned = 0, spent = 0 } end
	if type(db.gold) ~= "table" then db.gold = {} end
	local key = ns.State.Key()
	local d = db.gold[key]
	if type(d) ~= "table" or d.day ~= Today() then
		d = { day = Today(), earned = 0, spent = 0 }
		db.gold[key] = d
	end
	return d
end

function GL.Start()
	R.gold = { at = time(), last = Money(), earned = 0, spent = 0 }
	Day()
end

-- A money change: in or out, for the session and the day.
function GL.OnMoney()
	local s = R.gold
	if not s then GL.Start(); return end
	local now = Money()
	local delta = now - (s.last or now)
	s.last = now
	if delta == 0 then return end
	local d = Day()
	if delta > 0 then
		s.earned, d.earned = s.earned + delta, (d.earned or 0) + delta
	else
		s.spent, d.spent = s.spent + -delta, (d.spent or 0) + -delta
	end
end

-- { session = { earned, spent, net, perHour? }, today = { earned, spent, net } }.
function GL.Income()
	local s = R.gold or { at = time(), earned = 0, spent = 0 }
	local d = Day()
	local secs = math.max(0, time() - (s.at or time()))
	local net = s.earned - s.spent
	return {
		session = { earned = s.earned, spent = s.spent, net = net, secs = secs,
			perHour = secs >= GL.PER_HOUR_AFTER and math.floor(net * 3600 / secs) or nil },
		today = { earned = d.earned or 0, spent = d.spent or 0, net = (d.earned or 0) - (d.spent or 0) },
	}
end

-- What's coming: { { label, copper?, note } }, and the known total.
function GL.Costs()
	local out, total = {}, 0
	if ns.Trainer then
		local ok, p = pcall(ns.Trainer.Plan)
		if ok and p and #p.due > 0 then
			out[#out + 1] = { label = #p.due .. " spell" .. (#p.due > 1 and "s" or "") .. " at your trainer", copper = p.total }
			total = total + p.total
		end
	end
	local skills = ns.State and ns.State.Collect and select(2, pcall(ns.State.Collect.skills))
	for _, kv in ipairs(type(skills) == "table" and skills._o or {}) do
		if kv[1] == "prof" then
			for _, p in ipairs(kv[2] or {}) do
				local t = {}
				for _, f in ipairs(p._o or {}) do t[f[1]] = f[2] end
				local nr = ns.Professions and ns.Professions.NextRank(t.rank, t.max)
				if type(nr) == "table" and nr.ready then
					out[#out + 1] = { label = nr.name .. " " .. tostring(t.name), note = "train now: the price is at the trainer" }
				end
			end
		end
	end
	-- Gear about to break: repairs. Their cost shows only at a merchant who repairs.
	local gear = ns.State and ns.State.Collect and select(2, pcall(ns.State.Collect.gear))
	local worst, broken = nil, 0
	for _, kv in ipairs(type(gear) == "table" and gear._o or {}) do
		if kv[1] == "items" then
			for _, it in ipairs(kv[2] or {}) do
				for _, f in ipairs(it._o or {}) do
					if f[1] == "dur" and type(f[2]) == "table" and (tonumber(f[2][2]) or 0) > 0 then
						local pct = math.floor(f[2][1] / f[2][2] * 100 + 0.5)
						if pct < 100 then broken = broken + 1 end
						if not worst or pct < worst then worst = pct end
					end
				end
			end
		end
	end
	if worst and worst < 60 then
		out[#out + 1] = { label = "Repairs", note = broken .. " item" .. (broken > 1 and "s" or "") .. " worn, the worst at " .. worst .. "%" }
	end
	return out, total
end

-- Auctionator's public API, when it's loaded.
local function AH()
	local A = rawget(_G, "Auctionator")
	local api = type(A) == "table" and type(A.API) == "table" and A.API.v1
	if type(api) ~= "table" or type(api.GetAuctionPriceByItemID) ~= "function" then return nil end
	return api
end
GL.HasAH = function() return AH() ~= nil end
-- Auctionator's last scan price of an item (copper), or nil.
function GL.ScanPrice(id)
	local api = AH()
	local p = api and tonumber((ns.Try(api.GetAuctionPriceByItemID, GL.CALLER, id)))
	return p and p > 0 and math.floor(p) or nil
end

-- Auctionator's fresh scan prices of items beyond the bags, so the app can tell the player's own
-- auction house from the others (seen 2026-12-28: a house found on Dec 5 from three bag items was
-- the wrong one, 64s where the player's house sold at 16s, and the bags then held only two scanned
-- items). The items: the whole house's list (Prices.lua) and the bags' kept prices, each scanned at
-- most SCAN_AGE_DAYS ago, at most SCANS_MAX spread across them. Worked out at most every SCANS_EVERY
-- seconds (thousands of lookups). → { { id, copper }, ... } or nil.
GL.SCANS_MAX = 30
GL.SCAN_AGE_DAYS = 1
GL.SCANS_EVERY = 60
function GL.Scans()
	local api = AH()
	if not api then return nil end
	local t = type(GetTime) == "function" and GetTime() or 0
	if GL.scans and GL.scansAt and t - GL.scansAt < GL.SCANS_EVERY then return GL.scans end
	local ids, seen = {}, {}
	local function Add(id)
		id = tonumber(id)
		if id and not seen[id] then seen[id] = true ids[#ids + 1] = id end
	end
	local D = rawget(_G, "SpellmindPricesData")
	if type(D) == "table" and type(D.items) == "table" then for id in pairs(D.items) do Add(id) end end
	local P = ns.db and type(ns.db.prices) == "table" and type(ns.db.prices.items) == "table" and ns.db.prices.items
	if P then for id in pairs(P) do Add(id) end end
	table.sort(ids)
	local age = type(api.GetAuctionAgeByItemID) == "function" and api.GetAuctionAgeByItemID or nil
	local fresh = {}
	for _, id in ipairs(ids) do
		local p = tonumber((ns.Try(api.GetAuctionPriceByItemID, GL.CALLER, id)))
		if p and p > 0 then
			local days = age and tonumber((ns.Try(age, GL.CALLER, id)))
			if not age or (days and days <= GL.SCAN_AGE_DAYS) then fresh[#fresh + 1] = { id, math.floor(p) } end
		end
	end
	local out = fresh
	if #fresh > GL.SCANS_MAX then
		out = {}
		local step = #fresh / GL.SCANS_MAX
		for i = 0, GL.SCANS_MAX - 1 do out[#out + 1] = fresh[math.floor(i * step) + 1] end
	end
	GL.scans, GL.scansAt = #out > 0 and out or nil, t
	return GL.scans
end

-- The app's auction house prices (core/market/market.mjs, from Forever AH; the player, 2026-12-05):
-- the slot's bridge.prices, kept through /reload (SpellmindDB.prices = { house, at, items = { [id] =
-- { lowest, market } } }). Its house: "all US houses", or "your house (#110)" once found.
function GL.TakePrices(p)
	-- Turned off in the app: the kept ones go.
	if type(p) == "table" and p.off == true and ns.db then ns.db.prices = nil return end
	if type(p) ~= "table" or type(p.items) ~= "table" or not ns.db then return end
	local items = {}
	for _, r in ipairs(p.items) do
		local id, m = type(r) == "table" and tonumber(r[1]), type(r) == "table" and tonumber(r[2])
		if id and m and m > 0 then items[id] = { m, tonumber(r[3]) or 0 } end
	end
	-- The app's deals: { id, unit, ref, n, "m" | "v", q, name } each.
	local deals = {}
	for _, r in ipairs(type(p.deals) == "table" and p.deals or {}) do
		local id, unit = type(r) == "table" and tonumber(r[1]), type(r) == "table" and tonumber(r[2])
		if id and unit and unit > 0 and #deals < 20 then
			deals[#deals + 1] = { id = id, unit = unit, ref = tonumber(r[3]), n = tonumber(r[4]) or 1, vendor = r[5] == "v",
				q = tonumber(r[6]) or 1, name = type(r[7]) == "string" and r[7]:sub(1, 80) or nil }
		end
	end
	-- No deals in this slot (the app just started, or Forever AH was busy): the last ones stay.
	if type(p.deals) ~= "table" and type(ns.db.prices) == "table" and type(ns.db.prices.deals) == "table" then deals = ns.db.prices.deals end
	-- The whole house's download (the Market tab says how far, and when a /reload reads new prices).
	local full = type(p.full) == "table" and p.full or nil
	if full then
		local L = type(full.loading) == "table" and full.loading
		full = L and { loading = { tonumber(L[1]) or 0, tonumber(L[2]) or 0 } } or { stamp = tonumber(full.stamp) }
	end
	ns.db.prices = { house = type(p.house) == "string" and p.house:sub(1, 40) or nil, at = tonumber(p.at), items = items, deals = deals, full = full }
	-- The Market tab, open: drawn again with what came.
	if ns.Panel and ns.Panel.tab == "market" and ns.Panel.Soon then ns.Panel.Soon() end
end

-- What the Market tab says of the whole house's prices: "loading", done, pages; "ready" (written
-- since the game read Prices.lua: a /reload reads them); or nil.
function GL.FullState()
	local P = ns.db and type(ns.db.prices) == "table" and ns.db.prices
	local full = P and type(P.full) == "table" and P.full
	if not full then return nil end
	if full.loading then return "loading", full.loading[1], full.loading[2] end
	local D = rawget(_G, "SpellmindPricesData")
	local have = type(D) == "table" and tonumber(D.stamp) or nil
	if full.stamp and full.stamp ~= have then return "ready" end
	return nil
end
-- An item's price: { min, market, house, at } or nil. The bags' (live, in the slot), else the whole
-- house's the app writes into Prices.lua (SpellmindPricesData: { house, at, items = { [id] = market },
-- low = { [id] = cheapest listing } }, read at login and /reload), for loot and the rest.
function GL.Price(id)
	local P = ns.db and type(ns.db.prices) == "table" and ns.db.prices
	local e = P and type(P.items) == "table" and P.items[tonumber(id) or -1]
	if type(e) ~= "table" then
		local D = rawget(_G, "SpellmindPricesData")
		local v = type(D) == "table" and type(D.items) == "table" and tonumber(D.items[tonumber(id) or -1])
		if not v or v <= 0 then return nil end
		-- low: the cheapest listing then, where it isn't the market value (an older Prices.lua has none).
		local low = type(D.low) == "table" and tonumber(D.low[tonumber(id)]) or nil
		return { min = low and low > 0 and low or v, market = v, house = type(D.house) == "string" and D.house or nil, at = tonumber(D.at) }
	end
	return { min = e[1], market = (e[2] or 0) > 0 and e[2] or nil, house = P.house, at = P.at }
end

-- What the bags would fetch on the auction house: { total, list = { { name, n, copper } }, priced },
-- or nil without Auctionator. Soulbound items and grey junk can't be sold there and are left out.
function GL.AHWorth()
	local api = AH()
	local P = ns.db and type(ns.db.prices) == "table" and ns.db.prices
	local D = rawget(_G, "SpellmindPricesData")
	if not api and not P and type(D) ~= "table" then return nil end
	local C = rawget(_G, "C_Container")
	local by, order = {}, {}
	for bag = 0, (NUM_BAG_SLOTS or 4) do
		for slot = 1, tonumber((ns.Try(C.GetContainerNumSlots, bag))) or 0 do
			local it = ns.Try(C.GetContainerItemInfo, bag, slot)
			local id = type(it) == "table" and tonumber(it.itemID)
			if id and not it.isBound and (it.quality or 1) > 0 then
				if not by[id] then by[id] = { id = id, name = it.itemName or ns.Professions.ItemName(id), n = 0 }; order[#order + 1] = id end
				by[id].n = by[id].n + (tonumber(it.stackCount) or 1)
			end
		end
	end
	local list, total = {}, 0
	for _, id in ipairs(order) do
		local price = api and tonumber((ns.Try(api.GetAuctionPriceByItemID, GL.CALLER, id))) or nil
		local app = GL.Price(id)
		-- The app's: its market value (the lowest listing can be an odd 1c one), else the lowest.
		if (not price or price <= 0) and app then price = app.market or app.min end
		if price and price > 0 then
			local e = by[id]
			e.copper = price * e.n
			total = total + e.copper
			list[#list + 1] = e
		end
	end
	table.sort(list, function(a, b) return a.copper > b.copper end)
	return { total = total, list = list, priced = #list, source = api and "Auctionator's last scan" or (P and P.house and ("Forever AH, " .. P.house)) or (type(D) == "table" and type(D.house) == "string" and ("Forever AH, " .. D.house)) or nil }
end

---------------------------------------------------------------------------
-- The Market tab (Panel.lua; the player, 2026-12-05: in the addon too): names to search, the app's
-- deals, the bags at market value and a shopping list. All from the app's prices: the slot's (the
-- bags', the deals) and Prices.lua's (the whole house, with names).
---------------------------------------------------------------------------

local function Data()
	local D = rawget(_G, "SpellmindPricesData")
	return type(D) == "table" and D or nil
end
GL.HasHouseData = function() local D = Data(); return D ~= nil and type(D.names) == "table" end

-- An item's name and quality: the game's, else Prices.lua's.
function GL.ItemName(id)
	id = tonumber(id)
	if not id then return nil end
	local n = C_Item and ns.Try(C_Item.GetItemNameByID, id) or nil
	if type(n) == "string" and n ~= "" then return n end
	local D = Data()
	n = D and type(D.names) == "table" and D.names[id]
	return type(n) == "string" and n or nil
end
function GL.ItemQuality(id)
	id = tonumber(id)
	local q = id and C_Item and tonumber((ns.Try(C_Item.GetItemQualityByID, id))) or nil
	if q then return q end
	local D = Data()
	return D and type(D.quality) == "table" and tonumber(D.quality[id]) or 1
end
function GL.ItemIcon(id)
	id = tonumber(id)
	if not id then return nil end
	return (C_Item and ns.Try(C_Item.GetItemIconByID, id)) or ns.Try(rawget(_G, "GetItemIcon"), id) or "Interface\\Icons\\INV_Misc_QuestionMark"
end

-- Items whose names have the words (any order, any case): { { id, name }, … }, the closest first
-- (a name starting with them, then the shortest), at most max.
GL.SEARCH_MAX = 15
function GL.Search(words, max)
	local D = Data()
	if not D or type(D.names) ~= "table" or type(words) ~= "string" then return {} end
	local parts = {}
	for w in words:lower():gmatch("%S+") do parts[#parts + 1] = w end
	if #parts == 0 or #words:gsub("%s", "") < 2 then return {} end
	local first = parts[1]
	local out = {}
	for id, name in pairs(D.names) do
		if type(name) == "string" then
			local low = name:lower()
			local all = true
			for _, w in ipairs(parts) do if not low:find(w, 1, true) then all = false; break end end
			if all then out[#out + 1] = { id = id, name = name, starts = low:sub(1, #first) == first } end
		end
	end
	table.sort(out, function(a, b)
		if a.starts ~= b.starts then return a.starts end
		if #a.name ~= #b.name then return #a.name < #b.name end
		return a.name < b.name
	end)
	local n = max or GL.SEARCH_MAX
	for i = #out, n + 1, -1 do out[i] = nil end
	return out
end

-- The app's deals: { { id, unit, ref (market value, or a vendor's price), n, vendor = bool, q, name } }.
function GL.Deals()
	local P = ns.db and type(ns.db.prices) == "table" and ns.db.prices
	return P and type(P.deals) == "table" and P.deals or {}
end

-- The bags' items at the app's prices (market value, else the lowest): { total, list = { { id, name,
-- n, each, copper } } }, worth most first.
function GL.BagsAtMarket()
	local C = rawget(_G, "C_Container")
	local by, order = {}, {}
	for bag = 0, (NUM_BAG_SLOTS or 4) do
		for slot = 1, tonumber((ns.Try(C.GetContainerNumSlots, bag))) or 0 do
			local it = ns.Try(C.GetContainerItemInfo, bag, slot)
			local id = type(it) == "table" and tonumber(it.itemID)
			if id and not it.isBound and (it.quality or 1) > 0 then
				if not by[id] then by[id] = { id = id, name = it.itemName or GL.ItemName(id), q = it.quality, n = 0 }; order[#order + 1] = id end
				by[id].n = by[id].n + (tonumber(it.stackCount) or 1)
			end
		end
	end
	local list, total = {}, 0
	for _, id in ipairs(order) do
		local p = GL.Price(id)
		local each = p and (p.market or p.min)
		if each and each > 0 then
			local e = by[id]
			e.each, e.copper = each, each * e.n
			total = total + e.copper
			list[#list + 1] = e
		end
	end
	table.sort(list, function(a, b) return a.copper > b.copper end)
	return { total = total, list = list }
end

-- The shopping list (SpellmindDB.shopList: { { id, n } }), kept through /reload. GL.ShopSet(id, n):
-- n 0 or less takes it off.
GL.SHOP_MAX = 40
function GL.ShopList()
	if not ns.db then return {} end
	if type(ns.db.shopList) ~= "table" then ns.db.shopList = {} end
	return ns.db.shopList
end
function GL.ShopSet(id, n)
	id, n = tonumber(id), math.floor(tonumber(n) or 0)
	if not id then return end
	local L = GL.ShopList()
	for i, e in ipairs(L) do
		if e.id == id then
			if n <= 0 then table.remove(L, i) else e.n = math.min(n, 10000) end
			return
		end
	end
	if n > 0 and #L < GL.SHOP_MAX then L[#L + 1] = { id = id, n = math.min(n, 10000) } end
end
function GL.ShopAdd(id, n)
	for _, e in ipairs(GL.ShopList()) do
		if e.id == tonumber(id) then return GL.ShopSet(id, e.n + (n or 1)) end
	end
	GL.ShopSet(id, n or 1)
end

-- Upgrades for sale (the player, 2026-12-06: "the best gear upgrades based on the current level and
-- stat upgrades … for the price"): the house's armour and weapons (Prices.lua's gear: class,
-- subclass, required level, item level) that you could wear by GL.UPGRADE_AHEAD levels from now,
-- loaded from the game a batch at a time, each weighed as the tooltips do (Gear.UpgradeNow: your
-- guide's stats, both hands for a dual-wielder). Kept until your gear, level or the prices change.
GL.UPGRADE_AHEAD = 2 -- levels: an item needing up to this many more still counts
GL.UPGRADE_ILVL_BELOW = 15 -- item levels under yours (your level, about) not looked at
GL.UPGRADE_BATCH = 25 -- items weighed a tick
GL.UPGRADE_TRIES = 8 -- ticks an item may take to load before it's left out
-- The armour a class can ever wear (subclass ids: 0 misc, 1 cloth, 2 leather, 3 mail, 4 plate, 6 shields);
-- the game says the rest (a level for mail or plate, a weapon skill) as red in the tooltip.
GL.ARMOR = {
	WARRIOR = { [0] = true, [1] = true, [2] = true, [3] = true, [4] = true, [6] = true },
	PALADIN = { [0] = true, [1] = true, [2] = true, [3] = true, [4] = true, [6] = true },
	HUNTER = { [0] = true, [1] = true, [2] = true, [3] = true },
	SHAMAN = { [0] = true, [1] = true, [2] = true, [3] = true, [6] = true },
	ROGUE = { [0] = true, [1] = true, [2] = true },
	DRUID = { [0] = true, [1] = true, [2] = true },
	PRIEST = { [0] = true, [1] = true }, MAGE = { [0] = true, [1] = true }, WARLOCK = { [0] = true, [1] = true },
}
GL.upgrades = nil -- { state = "loading" | "done", left, list = { { id, link, slot, reason, gain, price, need } }, key }

local function UpgradeKey()
	local D = Data()
	return table.concat({ tostring(D and D.at), tostring(ns.Try(UnitLevel, "player")),
		tostring(ns.Gear and ns.Gear.Weights and select(2, ns.Gear.Weights())) }, ":")
end

-- The candidates: { id, … } from Prices.lua's gear.
function GL.UpgradeCandidates()
	local D = Data()
	if not D or type(D.gear) ~= "table" or type(D.items) ~= "table" then return nil end
	local level = tonumber((ns.Try(UnitLevel, "player"))) or 1
	local _, class = ns.Try(UnitClass, "player")
	local armor = GL.ARMOR[class or ""] or GL.ARMOR.WARRIOR
	local out = {}
	for id, g in pairs(D.gear) do
		if type(g) == "table" and D.items[id] then
			local c, sub, req, ilvl = tonumber(g[1]), tonumber(g[2]), tonumber(g[3]) or 0, tonumber(g[4]) or 0
			if req <= level + GL.UPGRADE_AHEAD and ilvl >= level - GL.UPGRADE_ILVL_BELOW and (c == 2 or (c == 4 and armor[sub or -1])) then
				out[#out + 1] = id
			end
		end
	end
	return out
end

-- Starts (or restarts) the weighing; GL.upgrades fills as it goes, and onDone runs at the end.
function GL.ScanUpgrades(onDone)
	local ids = GL.UpgradeCandidates()
	if not ids then GL.upgrades = nil; return end
	local key = UpgradeKey()
	local run = { state = "loading", left = #ids, list = {}, key = key, total = #ids }
	GL.upgrades = run
	local level = tonumber((ns.Try(UnitLevel, "player"))) or 1
	local queue, tries = {}, {}
	for i, id in ipairs(ids) do queue[i] = id end
	local function Tick()
		if GL.upgrades ~= run then return end -- a newer run took over
		local n, again = 0, {}
		while #queue > 0 and n < GL.UPGRADE_BATCH do
			local id = table.remove(queue)
			n = n + 1
			local r = C_Item and { pcall(C_Item.GetItemInfo, id) } or {}
			local link = r[1] and r[3]
			if type(link) ~= "string" then
				-- Not loaded yet: asked for, and tried again later (a few times).
				if C_Item and type(C_Item.RequestLoadItemDataByID) == "function" then pcall(C_Item.RequestLoadItemDataByID, id) end
				tries[id] = (tries[id] or 0) + 1
				if tries[id] < GL.UPGRADE_TRIES then again[#again + 1] = id else run.left = run.left - 1 end
			else
				run.left = run.left - 1
				local ok, slot, reason, gain = pcall(ns.Gear.UpgradeNow, link, level + GL.UPGRADE_AHEAD)
				if ok and slot and gain and gain > 0.5 then
					local need = ns.Gear.UsableBy(link, level + GL.UPGRADE_AHEAD)
					run.list[#run.list + 1] = { id = id, link = link, slot = slot, reason = reason, gain = gain, price = GL.Price(id) and (GL.Price(id).market or GL.Price(id).min) or 0, need = need and need > 0 and need or nil }
				end
			end
		end
		for _, id in ipairs(again) do table.insert(queue, 1, id) end
		if #queue > 0 then
			C_Timer.After(0.2, Tick)
		else
			run.state = "done"
			if onDone then pcall(onDone) end
		end
	end
	C_Timer.After(0, Tick)
end

-- What to show: { biggest = { … }, value = { … }, dearer = n } from the weighed list, one per slot
-- each: the biggest upgrades you can afford, then the most upgrade for the gold.
GL.UPGRADES_SHOWN = 6
function GL.UpgradesToShow()
	local run = GL.upgrades
	if not run then return nil end
	local money = tonumber((ns.Try(GetMoney))) or 0
	local can, dearer = {}, 0
	for _, e in ipairs(run.list) do
		if e.price > 0 and e.price <= money then can[#can + 1] = e elseif e.price > money then dearer = dearer + 1 end
	end
	local function Pick(list, score, skip)
		table.sort(list, function(a, b) return score(a) > score(b) end)
		local out, slots = {}, {}
		for _, e in ipairs(list) do
			if #out >= GL.UPGRADES_SHOWN then break end
			if not slots[e.slot] and not (skip and skip[e.id]) then slots[e.slot] = true; out[#out + 1] = e end
		end
		return out
	end
	local biggest = Pick(can, function(e) return e.gain end)
	local shown = {}
	for _, e in ipairs(biggest) do shown[e.id] = true end
	local value = Pick(can, function(e) return e.gain / math.max(1, e.price / 10000) end, shown)
	return { biggest = biggest, value = value, dearer = dearer, state = run.state, left = run.left, total = run.total }
end
-- Weighed again when the gear, the level, the guide or the prices change.
function GL.UpgradesStale()
	return GL.upgrades == nil or GL.upgrades.key ~= UpgradeKey()
end
ns.On("PLAYER_EQUIPMENT_CHANGED", function() GL.upgrades = nil end)

ns.On("PLAYER_LOGIN", function() C_Timer.After(1, GL.Start) end)
ns.On("PLAYER_MONEY", function() GL.OnMoney() end)
