-- Tooltip.lua: one quiet line at the bottom of an item's tooltip (docs/features.md §2, docs/milestone-5.md),
-- from local rules only (no AI, no cost):
--
--   Spellmind: no Bows skill yet: a weapon master may teach it    the game shows it in red
--   Spellmind: needs level 20                  (a requirement in red: level, skill, armor, class)
--   Spellmind: fills your empty Ranged slot
--   Spellmind: +0.9 dps, +2 Agi vs your Craftsman's Dagger
--
-- Through TooltipDataProcessor.AddTooltipPostCall (OnTooltipSetItem is gone on Forever, probe round 4),
-- on the game's own tooltip and the link tooltip only. The red check reads the game's own tooltip data
-- (its lines and colours), never what other addons added. Pawn's lines and scores stay Pawn's: this
-- is one fact, not a score. /sm marks off turns it off with the marks.

local _, ns = ...
local T = {}
ns.Tooltip = T

T.PREFIX = "|cff9d7dffSpellmind:|r "
T.NAME_MAX = 32
T.GAIN, T.LOSS = "|cff19ff19", "|cffff1919" -- GREEN_FONT_COLOR and RED_FONT_COLOR
-- Where an item is worn: its equip location's slots (the first is the one compared).
T.SLOTS = {
	INVTYPE_HEAD = { 1 }, INVTYPE_NECK = { 2 }, INVTYPE_SHOULDER = { 3 }, INVTYPE_BODY = { 4 }, INVTYPE_CHEST = { 5 },
	INVTYPE_ROBE = { 5 }, INVTYPE_WAIST = { 6 }, INVTYPE_LEGS = { 7 }, INVTYPE_FEET = { 8 }, INVTYPE_WRIST = { 9 },
	INVTYPE_HAND = { 10 }, INVTYPE_FINGER = { 11, 12 }, INVTYPE_TRINKET = { 13, 14 }, INVTYPE_CLOAK = { 15 },
	INVTYPE_WEAPON = { 16, 17 }, INVTYPE_2HWEAPON = { 16 }, INVTYPE_WEAPONMAINHAND = { 16 }, INVTYPE_WEAPONOFFHAND = { 17 },
	INVTYPE_SHIELD = { 17 }, INVTYPE_HOLDABLE = { 17 }, INVTYPE_RANGED = { 18 }, INVTYPE_RANGEDRIGHT = { 18 },
	INVTYPE_THROWN = { 18 }, INVTYPE_RELIC = { 18 }, INVTYPE_TABARD = { 19 },
}
T.SLOT_NAMES = { "Head", "Neck", "Shoulder", "Shirt", "Chest", "Waist", "Legs", "Feet", "Wrist", "Hands", "Ring", "Ring",
	"Trinket", "Trinket", "Back", "Main Hand", "Off Hand", "Ranged", "Tabard" }
-- The stats a line names, in order, with their short names. Others still count toward nothing:
-- the line states differences, it doesn't weigh them.
T.STATS = { { "dps", "dps" }, { "str", "Str" }, { "agi", "Agi" }, { "sta", "Sta" }, { "int", "Int" }, { "spi", "Spi" },
	{ "ap", "AP" }, { "sp", "Spell Power" }, { "heal", "Healing" }, { "crit", "Crit" }, { "hit", "Hit" }, { "def", "Defense" },
	{ "armor", "Armor" } }
T.STATS_SHOWN = 3

local function Red(c)
	if type(c) ~= "table" then return false end
	local r, g, b
	if type(c.GetRGB) == "function" then r, g, b = c:GetRGB() else r, g, b = c.r, c.g, c.b end
	return type(r) == "number" and r > 0.9 and (g or 1) < 0.3 and (b or 1) < 0.3
end

-- The red texts of the game's own tooltip (requirements the character doesn't meet), past the name:
-- either side of a line (a rogue without Bows sees "Ranged" and "Bow" both in red).
function T.RedTexts(data)
	local out = {}
	for i, line in ipairs(type(data) == "table" and type(data.lines) == "table" and data.lines or {}) do
		if i > 1 and type(line) == "table" then
			for _, side in ipairs({ { line.leftColor, line.leftText }, { line.rightColor, line.rightText } }) do
				if Red(side[1]) and type(side[2]) == "string" then
					local text = ns.State.Text(side[2], 40)
					if text then out[#out + 1] = text end
				end
			end
		end
	end
	return out
end

-- What the red texts mean, in a few words. A weapon type the character lacks is a skill a weapon
-- master may teach: the game doesn't say which classes can learn which (and Forever differs from
-- classic: its rogues learn Axes), so it says "may". classID 2 is a weapon, 4 armor.
-- What each class can ever learn to use (Classic's rules, which WoW Forever keeps), by the item's
-- subclass id (GetItemInfo's 13th return), not its name: so "a weapon master may teach it" is said
-- only when one can (the player, 2026-11-17: a rogue was told so for a two-handed mace).
--   weapons (class 2): 0 1H axe, 1 2H axe, 2 bow, 3 gun, 4 1H mace, 5 2H mace, 6 polearm,
--                      7 1H sword, 8 2H sword, 10 staff, 13 fist, 15 dagger, 16 thrown, 18 crossbow, 19 wand
--   armor (class 4):   1 cloth, 2 leather, 3 mail, 4 plate, 6 shield
local function Set(list) local t = {} for _, v in ipairs(list) do t[v] = true end return t end
T.CAN_USE = {
	WARRIOR = { [2] = Set({ 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 13, 15, 16, 18 }), [4] = Set({ 1, 2, 3, 4, 6 }) },
	PALADIN = { [2] = Set({ 0, 1, 4, 5, 6, 7, 8 }), [4] = Set({ 1, 2, 3, 4, 6 }) },
	HUNTER = { [2] = Set({ 0, 1, 2, 3, 6, 7, 8, 10, 13, 15, 16, 18 }), [4] = Set({ 1, 2, 3 }) },
	ROGUE = { [2] = Set({ 2, 3, 4, 7, 13, 15, 16, 18 }), [4] = Set({ 1, 2 }) },
	PRIEST = { [2] = Set({ 4, 10, 15, 19 }), [4] = Set({ 1 }) },
	SHAMAN = { [2] = Set({ 0, 1, 4, 5, 10, 13, 15 }), [4] = Set({ 1, 2, 3, 6 }) },
	MAGE = { [2] = Set({ 7, 10, 15, 19 }), [4] = Set({ 1 }) },
	WARLOCK = { [2] = Set({ 7, 10, 15, 19 }), [4] = Set({ 1 }) },
	DRUID = { [2] = Set({ 4, 5, 10, 13, 15 }), [4] = Set({ 1, 2 }) },
}

-- Whether the player's class can ever use a weapon or armor of this kind: true, false, or nil when
-- it isn't known (another kind of item, a class or subclass not in the table).
function T.ClassCanUse(classID, subID)
	classID, subID = tonumber(classID), tonumber(subID)
	if (classID ~= 2 and classID ~= 4) or not subID then return nil end
	local token = type(UnitClass) == "function" and select(2, UnitClass("player")) or nil
	local byClass = token and T.CAN_USE[token]
	if not byClass or not byClass[classID] then return nil end
	if classID == 2 and subID == 20 then return true end -- fishing poles: anyone
	if classID == 4 and (subID == 0 or subID > 6) then return nil end -- miscellaneous, librams, idols, totems
	return byClass[classID][subID] == true
end

function T.Why(reds, classID, sub, subID)
	local bits, other = {}, nil
	for _, t in ipairs(reds) do
		local lvl = t:match("[Rr]equires [Ll]evel (%d+)")
		if lvl then bits[#bits + 1] = "needs level " .. lvl elseif not other then other = t end
	end
	if other then
		local never = T.ClassCanUse(classID, subID) == false
		if never and type(sub) == "string" and sub ~= "" then
			bits[#bits + 1] = (classID == 2 and "your class can't use " or "your class can't wear ") .. sub
		elseif classID == 2 and type(sub) == "string" and sub ~= "" then
			bits[#bits + 1] = "no " .. sub .. " skill yet: a weapon master may teach it"
		elseif classID == 4 and type(sub) == "string" and sub ~= "" then
			bits[#bits + 1] = "can't wear " .. sub .. " yet"
		else
			bits[#bits + 1] = "can't use: " .. other
		end
	end
	return table.concat(bits, "; ")
end

local function Fmt(key, v)
	-- Rounded half away from zero: -2 stays -2 (floor(-2 - 0.5) made it -3).
	local whole = v >= 0 and math.floor(v + 0.5) or -math.floor(-v + 0.5)
	local n = key == "dps" and string.format("%.1f", v) or string.format("%d", whole)
	n = n:gsub("%.0$", "")
	return (v > 0 and "+" or "") .. n
end

-- The line for an item link (nil: nothing worth a line). data: the game's tooltip data, for the red check.
function T.Line(link, data)
	if type(link) ~= "string" then return nil end
	-- The equip location is GetItemInfo's ninth return (ns.Try keeps four, so pcall here).
	local r = C_Item and type(C_Item.GetItemInfo) == "function" and { pcall(C_Item.GetItemInfo, link) } or {}
	local equipLoc = r[1] and r[10] or nil
	local slots = type(equipLoc) == "string" and T.SLOTS[equipLoc]
	if not slots then return nil end
	local reds = T.RedTexts(data)
	if #reds > 0 then
		-- GetItemInfo's 7th return is the sub-type ("Bows"), its 12th the class id.
		local sub = ns.State.Text(r[8], 30)
		return T.PREFIX .. ns.Escape(T.Why(reds, tonumber(r[13]), sub, tonumber(r[14])))
	end
	local id = tonumber(link:match("item:(%d+)"))
	-- Worn already, in any of its slots: nothing to say.
	for _, s in ipairs(slots) do
		if id and ns.Try(GetInventoryItemID, "player", s) == id then return nil end
	end
	local slot = slots[1]
	-- A ring or trinket: the empty one of the pair, else the first. (A one-handed weapon is compared
	-- with the main hand: not every class can use the off hand.)
	if equipLoc == "INVTYPE_FINGER" or equipLoc == "INVTYPE_TRINKET" then
		for _, s in ipairs(slots) do
			if not ns.Try(GetInventoryItemID, "player", s) then slot = s; break end
		end
	end
	local wornId = ns.Try(GetInventoryItemID, "player", slot)
	if not wornId then return T.PREFIX .. "fills your empty " .. T.SLOT_NAMES[slot] .. " slot" end
	if wornId == id then return nil end
	local wornLink = ns.Try(GetInventoryItemLink, "player", slot)
	if not wornLink then return nil end
	-- A one-hand weapon, both hands filled: compared the best way to wear it (Gear.WeaponPlan), with
	-- the off hand's, or with the main hand's moved to the off hand.
	local plan = ns.Gear and ns.Gear.WeaponPlan and ns.Gear.WeaponPlan(link)
	local where = ""
	if plan and plan.vs and (plan.slot == 17 or plan.swap) then
		wornLink = plan.vs
		local moved = plan.swap and ns.State.Text(plan.swap:match("|h%[(.-)%]|h"), T.NAME_MAX)
		where = plan.swap and (" (in your main hand, " .. ns.Escape(moved or "yours") .. " to your off hand)") or " (off hand)"
	end
	local a, b = ns.State.ItemStats(link), ns.State.ItemStats(wornLink)
	local bits = {}
	for _, st in ipairs(T.STATS) do
		local d = (tonumber(a[st[1]]) or 0) - (tonumber(b[st[1]]) or 0)
		if math.abs(d) >= (st[1] == "dps" and 0.05 or 0.5) and #bits < T.STATS_SHOWN then
			-- Green for a gain, red for a loss: the game's own comparison colours.
			bits[#bits + 1] = (d > 0 and T.GAIN or T.LOSS) .. Fmt(st[1], d) .. " " .. st[2] .. "|r"
		end
	end
	local name = ns.State.Text(wornLink:match("|h%[(.-)%]|h"), T.NAME_MAX) or "item"
	if #bits == 0 then return T.PREFIX .. "about the same as your " .. ns.Escape(name) .. where end
	return T.PREFIX .. table.concat(bits, ", ") .. " vs your " .. ns.Escape(name) .. where
end

-- The focus part for an item linked in the chat box (milestone 6): what the AI needs to weigh it.
-- usable and why from the game's own red text; vs is the tooltip line's comparison, in words.
function T.Focus(link)
	if type(link) ~= "string" then return nil end
	local r = C_Item and type(C_Item.GetItemInfo) == "function" and { pcall(C_Item.GetItemInfo, link) } or {}
	if not r[1] or type(r[2]) ~= "string" then return nil end
	local S = ns.State
	local data = C_TooltipInfo and type(C_TooltipInfo.GetHyperlink) == "function" and select(2, pcall(C_TooltipInfo.GetHyperlink, link)) or nil
	local reds = T.RedTexts(type(data) == "table" and data or nil)
	local why = #reds > 0 and T.Why(reds, tonumber(r[13]), S.Text(r[8], 30), tonumber(r[14])) or nil
	local equipLoc = type(r[10]) == "string" and r[10] or ""
	local wearable = T.SLOTS[equipLoc] ~= nil
	local vs
	if wearable and not why then
		local ok, line = pcall(T.Line, link, data)
		if ok and type(line) == "string" then
			vs = S.Text((line:gsub("^|cff9d7dffSpellmind:|r ", ""):gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")), 120)
		end
	end
	local O = S.JSON.O
	return O("v", 1, "kind", "item", "id", tonumber(link:match("item:(%d+)")), "name", S.Text(r[2]), "q", S.Whole(r[4]),
		"ilvl", S.Whole(r[5]), "req", S.Whole(r[6]), "type", S.Text(r[7], 30), "sub", S.Text(r[8], 30),
		"equip", wearable and S.Text(equipLoc:gsub("^INVTYPE_", ""):lower()) or nil, "st", wearable and S.ItemStatsO(link) or nil,
		"usable", why == nil, "why", why, "vs", vs)
end

function T.OnTooltip(tooltip, data)
	if not ns.db then return end
	-- A worn item's tooltip on the character sheet, rebuilt from its data: the slot's own line
	-- (GearUI), whichever way the game refreshed it.
	local owner = tooltip.GetOwner and tooltip:GetOwner()
	local slot = ns.GearUI and ns.GearUI.SlotOf(owner)
	if slot then pcall(ns.GearUI.SlotTip, slot, tooltip) end
	if not ns.Marks.On("tooltip") then return end
	if tooltip ~= rawget(_G, "GameTooltip") and tooltip ~= rawget(_G, "ItemRefTooltip") then return end
	local link
	if type(tooltip.GetItem) == "function" then
		local ok, _, l = pcall(tooltip.GetItem, tooltip)
		if ok then link = l end
	end
	local ok, line = pcall(T.Line, link, data)
	if ok and line then
		-- An upgrade (Gear.Upgrade: usable, clearly ahead) says so first.
		-- pcall's first return checked: on an error the second is the message, which isn't "an upgrade" (the review).
		local okUp, up = false, nil
		if ns.Gear then okUp, up = pcall(ns.Gear.Upgrade, link) end
		up = okUp and up or nil
		if up and not line:find("can't use") and not line:find("needs level") and not line:find("skill yet") then
			line = line:gsub("^(|cff9d7dffSpellmind:|r )", "%1|cff19ff19upgrade:|r ")
		end
		tooltip:AddLine(line, 1, 1, 1, true)
		T.last = line
	end
	-- What the Gear tab knows, where the player looks (the player asked, 2026-11-12): sell advice and
	-- what the item is to the character's professions. At most these two more lines.
	T.extra = {}
	for _, fn in ipairs({ T.SellLine, T.ProfLine }) do
		local ok2, l = pcall(fn, link, data)
		if ok2 and type(l) == "string" then
			tooltip:AddLine(l, 1, 1, 1, true)
			T.extra[#T.extra + 1] = l
		end
	end
	-- The auction house's price: its own line, as Auctionator's "Auction" is; here at the bottom
	-- only when it wasn't put under the sell price (T.OnSellPrice).
	if tooltip.smAHDone == link and link ~= nil then
		tooltip.smAHDone = nil
		return
	end
	tooltip.smAHDone = nil
	T.AddAH(tooltip, link, data)
end

function T.AddAH(tooltip, link, data)
	local okAH, left, right = pcall(T.AHPrice, link, data, tooltip)
	if okAH and left and type(tooltip.AddDoubleLine) == "function" then
		tooltip:AddDoubleLine(left, right, 0x9d / 255, 0x7d / 255, 1, 1, 1, 1) -- Spellmind's purple (T.PREFIX)
		T.extra = T.extra or {}
		T.extra[#T.extra + 1] = left .. " " .. right
		return true
	end
	return false
end

-- The tooltip's lines so far, as tooltip data's ({ { leftText } }): to tell a soulbound item while
-- the game is still adding lines.
local function LinesSoFar(tooltip)
	local out, name = {}, tooltip.GetName and tooltip:GetName()
	local n = tooltip.NumLines and tonumber(tooltip:NumLines()) or 0
	for i = 1, n do
		local fs = name and rawget(_G, name .. "TextLeft" .. i)
		local tx = fs and fs.GetText and fs:GetText()
		if type(tx) == "string" then out[#out + 1] = { leftText = tx } end
	end
	return { lines = out }
end

-- Right under the game's "Sell Price" line, above other addons' (the player, 2026-12-05: "the first
-- thing under sell price"): a post-call for that line, where the client has one.
function T.OnSellPrice(tooltip)
	if not ns.db or not ns.Marks.On("tooltip") then return end
	if tooltip ~= rawget(_G, "GameTooltip") and tooltip ~= rawget(_G, "ItemRefTooltip") then return end
	if type(tooltip.GetItem) ~= "function" then return end
	local ok, _, link = pcall(tooltip.GetItem, tooltip)
	if not ok or type(link) ~= "string" then return end
	if T.AddAH(tooltip, link, LinesSoFar(tooltip)) then tooltip.smAHDone = link end
end

local function Money(copper)
	return ns.GearUI and ns.GearUI.Money(copper) or (tostring(copper) .. "c")
end

local function ItemInfo(link)
	local r = C_Item and type(C_Item.GetItemInfo) == "function" and { pcall(C_Item.GetItemInfo, link) } or {}
	if not r[1] or not r[2] then return nil end
	return { name = r[2], q = r[4], sub = r[8], equipLoc = r[10], sell = r[12], classID = r[13], subID = r[14] }
end

local function Soulbound(data)
	local bound = rawget(_G, "ITEM_SOULBOUND") or "Soulbound"
	for _, l in ipairs(type(data) == "table" and type(data.lines) == "table" and data.lines or {}) do
		if type(l) == "table" and l.leftText == bound then return true end
	end
	return false
end

-- Copper in the game's coin icons ("7 [g] 2 [s]"), as its price lines show it; letters without them.
function T.Coins(copper)
	local f = rawget(_G, "GetCoinTextureString") or (C_CurrencyInfo and C_CurrencyInfo.GetCoinTextureString)
	local s = type(f) == "function" and ns.Try(f, copper)
	return type(s) == "string" and s ~= "" and s or Money(copper)
end

-- How many in the stack the tooltip is for (the item's guid, as the game gives it for a bag slot),
-- or 1.
-- or 1. Seen in game (2026-12-05): the item's guid way gave nothing on Forever, so the button the
-- tooltip is for is asked too: its bag and slot (the game's bags), else the count on its icon (any
-- bag addon built on the game's item button, Baganator's too).
local function StackOf(data, tooltip)
	local n
	local guid = type(data) == "table" and data.guid
	if type(guid) == "string" and C_Item and type(C_Item.GetItemLocation) == "function" and type(C_Item.GetStackCount) == "function" then
		local loc = ns.Try(C_Item.GetItemLocation, guid)
		n = loc and tonumber((ns.Try(C_Item.GetStackCount, loc)))
	end
	local owner = not n and tooltip and type(tooltip.GetOwner) == "function" and tooltip:GetOwner() or nil
	if type(owner) == "table" then
		local slot = type(owner.GetID) == "function" and tonumber((ns.Try(owner.GetID, owner)))
		local bag = type(owner.GetBagID) == "function" and tonumber((ns.Try(owner.GetBagID, owner)))
		if bag and slot and C_Container and type(C_Container.GetContainerItemInfo) == "function" then
			local info = ns.Try(C_Container.GetContainerItemInfo, bag, slot)
			n = type(info) == "table" and tonumber(info.stackCount) or nil
		end
		local count = not n and type(owner.Count) == "table" and owner.Count
		if count and type(count.GetText) == "function" and (type(count.IsShown) ~= "function" or count:IsShown()) then
			n = tonumber((ns.Try(count.GetText, count)))
		end
	end
	return n and n > 1 and math.floor(n) or 1
end

-- The auction house's price (the app's, from Forever AH) as its own line, like Auctionator's
-- "Auction" (the player, 2026-12-05: "best as its own line item similar to 'Auction'"): left
-- "Auction" in Spellmind's purple, right its cheapest listing and market value; holding Shift, the
-- stack's ("Auction x20").
-- The market value: the lowest listing can be one odd 1c one (seen live on the US pool).
-- Forever AH's "sold per day" counts what leaves the house, expired too (52,509 Linen Cloth a day
-- with 19,421 listed), so it isn't shown. Not for what can't be sold there.
-- → left, right, or nil.
function T.AHPrice(link, data, tooltip)
	if type(link) ~= "string" or not (ns.Gold and ns.Gold.Price) then return nil end
	local id = tonumber(link:match("item:(%d+)"))
	local p = id and ns.Gold.Price(id)
	if not p or Soulbound(data) then return nil end
	local n = (type(IsShiftKeyDown) == "function" and IsShiftKeyDown()) and StackOf(data, tooltip) or 1
	-- The cheapest listing, then the market value in grey (the player, 2026-12-28: "show both prices";
	-- the market value alone read 25s where the house sold at 16s), named "2-week avg" (the player, the
	-- same day): Forever AH's 14-day average of each day's 10th-percentile price, recent days counting
	-- more. One when they're the same or only one is known. In coin icons like the game's other price lines.
	local low, market = p.min, p.market
	local function C(v) return T.Coins(math.floor(v * n + 0.5)) end
	local left = "Auction" .. (n > 1 and (" x" .. n) or "")
	if low and market and math.floor(low * n + 0.5) ~= math.floor(market * n + 0.5) then
		return left, C(low) .. " |cff9d9d9d(2-week avg|r " .. C(market) .. "|cff9d9d9d)|r"
	end
	return left, C(low or market)
end

-- Sell advice: grey junk; gear that can't be used or is worse than what's worn (safe to sell when
-- it's soulbound, else "sell, or the auction house"). Nothing for an item worn now.

function T.SellLine(link, data)
	if type(link) ~= "string" then return nil end
	local info = ItemInfo(link)
	if not info then return nil end
	local id = tonumber(link:match("item:(%d+)"))
	local price = tonumber(info.sell) or 0
	local each = price > 0 and (" (" .. Money(price) .. (info.q == 0 and " each" or "") .. ")") or ""
	if info.q == 0 and price > 0 then return T.PREFIX .. "sell: grey junk" .. each end
	local slots = T.SLOTS[info.equipLoc or ""]
	if not slots or not ns.Gear then return nil end
	for _, s in ipairs(slots) do
		if id and ns.Try(GetInventoryItemID, "player", s) == id then return nil end -- worn
	end
	local bound = Soulbound(data)
	if not ns.Gear.Usable(link) then
		local reds = T.RedTexts(data or (C_TooltipInfo and select(2, pcall(C_TooltipInfo.GetHyperlink, link))))
		local levelOnly, skill = #reds > 0, nil
		for _, t in ipairs(reds) do
			if not t:match("[Rr]equires [Ll]evel") then levelOnly = false end
		end
		-- Only a level away: it'll be usable, so no "sell".
		if levelOnly then return nil end
		-- A weapon or armor the class can never use: sell, without "unless you'll learn it".
		if T.ClassCanUse(info.classID, info.subID) == false then
			return T.PREFIX .. (bound and "safe to sell: your class can't use it" or "your class can't use it: sell, or the auction house") .. each
		end
		-- A weapon skill a weapon master may teach: sell unless they'll learn it.
		if tonumber(info.classID) == 2 and type(info.sub) == "string" then
			return T.PREFIX .. "sell unless you'll learn " .. ns.Escape(info.sub) .. (bound and "" or ", or the auction house") .. each
		end
		return T.PREFIX .. (bound and "safe to sell: you can't use it" or "you can't use it: sell, or the auction house") .. each
	end
	if ns.Gear.Upgrade(link) then return nil end
	-- A weapon: worse only when every way to wear it is (Gear.WeaponPlan).
	local plan = ns.Gear.WeaponPlan and ns.Gear.WeaponPlan(link)
	if plan then
		if plan.gain >= 0 then return nil end
		return T.PREFIX .. (bound and "safe to sell: worse than what you wear" or "worse than yours: sell, or the auction house") .. each
	end
	local worn
	for _, s in ipairs(slots) do
		local wl = ns.Try(GetInventoryItemLink, "player", s)
		if wl and (not worn or ns.Gear.Weight(wl) < ns.Gear.Weight(worn)) then worn = wl end
	end
	if worn and ns.Gear.Weight(link) < ns.Gear.Weight(worn) then
		return T.PREFIX .. (bound and "safe to sell: worse than what you wear" or "worse than yours: sell, or the auction house") .. each
	end
	return nil
end

-- A trade good's subtype and the professions that use it.
T.MATERIALS = { Leather = { "Leatherworking" }, Cloth = { "Tailoring", "First Aid" }, Meat = { "Cooking" }, Cooking = { "Cooking" },
	Herb = { "Alchemy" }, ["Metal & Stone"] = { "Blacksmithing", "Engineering" }, Elemental = { "Alchemy", "Blacksmithing", "Enchanting" },
	Enchanting = { "Enchanting" }, Parts = { "Engineering" } }

-- The character's professions: { [name] = { rank, max } }.
local function MyProfessions()
	local out = {}
	local s = ns.State and ns.State.Collect and ns.State.Collect.skills and select(2, pcall(ns.State.Collect.skills))
	for _, kv in ipairs(type(s) == "table" and s._o or {}) do
		if kv[1] == "prof" and type(kv[2]) == "table" then
			for _, p in ipairs(kv[2]) do
				local t = {}
				for _, f in ipairs(p._o or {}) do t[f[1]] = f[2] end
				if t.name then out[t.name] = { rank = t.rank, max = t.max } end
			end
		end
	end
	return out
end

-- What the item is to the character's professions: the recipes of theirs that use it (Professions.lua,
-- kept as they open a profession's window), else whether it's a material of a profession they have.
function T.ProfLine(link, data)
	if type(link) ~= "string" then return nil end
	local id = tonumber(link:match("item:(%d+)"))
	local uses = ns.Professions and ns.Professions.Uses(id) or {}
	if #uses > 0 then
		local learned, prof = {}, uses[1].prof
		for _, r in ipairs(uses) do if r.learned then learned[#learned + 1] = r.name end end
		if #learned > 0 then
			local names = table.concat(learned, ", ", 1, math.min(2, #learned)) .. (#learned > 2 and (" and " .. (#learned - 2) .. " more") or "")
			return T.PREFIX .. "used in your " .. ns.Escape(prof) .. ": " .. ns.Escape(names)
		end
		return T.PREFIX .. "used in " .. ns.Escape(prof) .. " recipes you haven't learned yet"
	end
	local info = ItemInfo(link)
	if not info then return nil end
	-- A crafting reagent: a trade good, or one the game's tooltip calls a "Crafting Reagent".
	local reagentText = "Crafting Reagent"
	local reagent = tonumber(info.classID) == 7
	for _, l in ipairs(type(data) == "table" and type(data.lines) == "table" and data.lines or {}) do
		if type(l) == "table" and l.leftText == reagentText then reagent = true end
	end
	if not reagent then return nil end
	local mine = MyProfessions()
	local profs = T.MATERIALS[info.sub or ""]
	for _, p in ipairs(profs or {}) do
		local m = mine[p]
		if m then return T.PREFIX .. "a " .. p .. " material (your " .. p .. " " .. (m.rank or 0) .. "/" .. (m.max or 0) .. ")" end
	end
	local price = tonumber(info.sell) or 0
	local each = price > 0 and (" (" .. Money(price) .. ")") or ""
	-- None of the character's recipes use it, once every crafting profession of theirs was read
	-- (Professions.lua): only then is that true (seen in game: a Shadowgem had nothing to say).
	local names = {}
	for name in pairs(mine) do names[#names + 1] = name end
	if ns.Professions and ns.Professions.AllRead(names) then
		return T.PREFIX .. "not used by your recipes: sell, or the auction house" .. each
	end
	if profs then
		return T.PREFIX .. "a " .. table.concat(profs, " and ") .. " material: not one of your professions (sell, or the auction house)"
	end
	return nil
end

function T.Hook()
	if T.hooked then return end
	local TDP = rawget(_G, "TooltipDataProcessor")
	local kind = Enum and Enum.TooltipDataType and Enum.TooltipDataType.Item
	if type(TDP) ~= "table" or type(TDP.AddTooltipPostCall) ~= "function" or kind == nil then return end
	TDP.AddTooltipPostCall(kind, T.OnTooltip)
	local sell = Enum.TooltipDataLineType and Enum.TooltipDataLineType.SellPrice
	if sell ~= nil and type(TDP.AddLinePostCall) == "function" then
		TDP.AddLinePostCall(sell, function(tooltip) pcall(T.OnSellPrice, tooltip) end)
	end
	T.hooked = true
end

ns.On("PLAYER_LOGIN", function() T.Hook() end)
