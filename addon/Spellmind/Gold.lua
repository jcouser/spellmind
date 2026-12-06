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
	ns.db.prices = { house = type(p.house) == "string" and p.house:sub(1, 40) or nil, at = tonumber(p.at), items = items, deals = deals }
end
-- An item's price: { min, market, house, at } or nil. The bags' (live, in the slot), else the whole
-- house's the app writes into Prices.lua (SpellmindPricesData: { house, at, items = { [id] = market } },
-- read at login and /reload), for loot and the rest.
function GL.Price(id)
	local P = ns.db and type(ns.db.prices) == "table" and ns.db.prices
	local e = P and type(P.items) == "table" and P.items[tonumber(id) or -1]
	if type(e) ~= "table" then
		local D = rawget(_G, "SpellmindPricesData")
		local v = type(D) == "table" and type(D.items) == "table" and tonumber(D.items[tonumber(id) or -1])
		if not v or v <= 0 then return nil end
		return { min = v, market = v, house = type(D.house) == "string" and D.house or nil, at = tonumber(D.at) }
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

ns.On("PLAYER_LOGIN", function() C_Timer.After(1, GL.Start) end)
ns.On("PLAYER_MONEY", function() GL.OnMoney() end)
