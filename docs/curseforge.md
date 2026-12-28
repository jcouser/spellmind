# The CurseForge listing

What to fill in on CurseForge for the addon, and the rules it has to follow. The project page is created by hand by the maintainer; nothing here uploads anything.

## Project

- **Page:** https://www.curseforge.com/wow/addons/spellmind-ai-companion (project ID 1804129, created and approved 2026-11-14). The ID is the TOC's `X-Curse-Project-ID`.

- **Game:** World of Warcraft. **Game version / flavor:** WoW Forever (interface 16001).
- **Name:** Spellmind: AI Companion
- **Summary** (what CurseForge's search reads most; the names people search for, in a sentence, never a keyword list): *Quest route planner and AI companion for WoW Forever: the shortest way through your quests, on roads players really walk, and ask ChatGPT, Claude, Gemini or Grok about your quests, gear and talents.*
- **Categories:** Quests & Leveling (main), Bags & Inventory, Professions, Map & Minimap. (Not "Companions": on CurseForge that means battle pets.)
- **License:** MIT.
- **Avatar:** `art/curseforge-avatar.png` (400×400, from `art/source/logo.png`).
- **Screenshots:** `docs/images/` (each checked for character, guild and realm names before upload).
- **Release type:** Beta for the first files, until signing is set up and a few players have used it.

## Files

**Uploaded by GitHub Actions** ([curseforge.yml](../.github/workflows/curseforge.yml)) when a GitHub release is published: the release's own `Spellmind-<version>.zip`, its notes as the changelog, as Beta (the variable `CF_RELEASE_TYPE` changes that). It needs the secret `CF_API_TOKEN` and the variable `CF_GAME_VERSION_IDS`; run the workflow by hand with no tag to list the game versions (WoW Forever 1.60.1 is 17053, type 88568 "wow-forever", set 2026-11-14). A release published before it existed is uploaded by running it with that tag.


By hand (the workflow down, or a fix to a file it sent): upload `Spellmind-<version>.zip` from the GitHub release, the same file, unchanged. It holds the `Spellmind` folder and the 200 `Spellmind_S001`…`Spellmind_S200` parts. The display name is `Spellmind <version>`; the changelog is the GitHub release's notes.

## The rules that matter here

- **No download links for files outside CurseForge** in the description. The app is a separate program, not this project's file, and is linked as the project's home page; the description's last line names the GitHub page, which CurseForge allows.
- **The addon has to work on its own,** and it does: every tab, the tooltip lines and the nudges need no app. The description says plainly which parts need the app.
- **It follows the game's terms:** no automation, nothing that plays for the player. The description says so and links how the app reads the game.
- **No copied text or files from other CurseForge projects.**
- Moderation reviews new projects and files in order, on European working days; a first file can take a day or two.

## Description

As published (Markdown), 2026-11-14; the quest route added for 0.5.0 (2026-11-19) and described in full after its release (2026-11-20); class quests for 0.6.0; shared roads and a step per item for 0.6.5 (2026-11-21); the Linux app and "Check shared roads now" for 0.6.7 (2026-11-25); dungeons in Where next, dungeon quests kept for the run and the dimmed steps for 0.7.0 (2026-11-28); XP on the steps, the pace, Where next by XP an hour and the dungeon run for 0.8.0 (2026-11-29); zones ranked by XP volume and pace, the destination held, for 0.8.1 (2026-11-29); Fastest leveling and the learned pace for 0.9.0 (2026-11-30); web search for every AI for 0.9.1 (2026-12-01); a server's own search (Unsloth Studio) for 0.9.2 (2026-12-02); the plan of your next zones and fewer trips back for 0.10.0 (2026-12-03); auction house prices, the Market tab and Upgrades for sale for 0.11.0 (2026-12-10); nothing to change for 0.11.1 to 0.11.6; the Claude plan and the Auction line's two prices for 0.11.7 (2026-12-28). Paste it into the project's description by hand. Keep it to what the addon does; anything that needs the app says so. The images come from this repository (raw.githubusercontent.com); renaming or moving one in docs/images breaks it here.

> **Spellmind** is a companion for **WoW Forever** that knows your character as you play: your quests, gear, bags, talents, spells and professions. It plans your quest route on the roads players really walk, tells you what to do next, and with the free Spellmind app, it becomes an **AI chatbot** you can ask anything about your character, right in the game.
>
> **Everything in the panel, the tooltips and the nudges works on its own.** No app, no AI, no account. The AI chat is an optional extra.
>
> ![Asking whether to keep questing, do a class quest or get ready for a dungeon: your AI weighs your route, your class quests and Gnomeregan's quests and upgrades](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/chat-plan-ahead.png)
>
> ## Your quest route
>
> Turn it on in the **Route tab** (or `/sm route`). Spellmind plans your leveling from your own quest log and where you stand, keeps the plan up to date as you play, and shows you the way: in a small window that stays on screen, with an arrow, and on the world map and minimap.
>
> ![The world map in the Wetlands: a gold line to your current step, then the numbered steps around Menethil Harbor, each objective's area shaded](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/route-wetlands-map.png)
>
> ### How it plans
>
> - **The shortest order that works:** every pickup, objective and turn-in around you, in an order that keeps the quests' own rules: picked up before the objectives, objectives before the turn-in, a chain in order. Follow-up quests are planned after the turn-in that opens them.
> - **Quests that fit you:** quests above your level wait until you're ready (or in a group).
> - **The mobs nearest your way:** a kill or collect step goes to the group of mobs that's least out of your way, not just the biggest.
> - **Worth the walk?** A far quest that gives little XP for the walk is marked "worth skipping?" and comes later. Skip any step, and what needs it goes too; Back brings it back.
> - **Fastest leveling:** a switch on the Route tab. The route leaves out the quests that give little XP for the time they take (class quests and upgrades always stay; Back brings the rest back), and Where next says when another zone levels you faster than here.
> - **Your own pace:** how long a kill and a quest really take you is measured as you play, and goes into every XP an hour figure.
> - **Each item where it's got:** a quest's goods each get their own step: "buy Bronze Tube from Billibub Cogspinner", "take the spool (on the ground)", or the mobs that drop it. When another quest in your log needs the same item, it says how many to buy. A vendor seen sold out is noticed, and the next one found.
> - **Up to date by itself:** steps tick off the moment you finish them, and the plan is made again when your quest log changes. It holds still while you're on a flight path.
>
> ### On your screen
>
> - **The route window:** your current step, then the next ones, numbered as on the map, each with what else is done at the same spot and each quest's XP. At the bottom, what you're earning an hour, when you'll level, and the route's own estimate. It stays on screen through reloads, where you put it.
> - **The arrow:** points to your next step with the yards to it, along the roads players walk rather than through a wall or a mountain.
> - **The world map:** numbered steps, each objective's area shaded, and a line from you through them.
> - **The minimap:** the current step and the next one, with thin lines to them.
> - **When you're there:** inside an objective's area, the arrow says so and the minimap shades it faintly.
>
> ![The route window in the Wetlands: the current step, the next ones numbered (a step for each of Carnage's items), where to go next and quests elsewhere](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/route-window.png)
>
> ### Where next, and the way there
>
> - **When a zone runs dry,** Spellmind ranks the best zones for your level by how much XP their quests hold for you (the quests they lead to and those that open as you level included) and how fast, the time to get there counted: a zone worth a level or two comes before a quick stop of two quests. Each says what it's worth ("~0.8 levels") and its quests' levels. Dungeons with quests for you are suggested too.
> - **Pick one, and the route takes you there,** holding to it through the zones on the way until you arrive; done in a zone, the one it suggests is held the same way once you leave. "Quest here instead" changes your mind, and says what each zone pays.
> - **A plan of your next zones:** Where next lines up to three zones in a row, each chosen for the level the ones before get you to. Follow it: as each zone runs dry the next one is lined up, and a step out of it heads you back.
> - **The way there, leg by leg:** the flight paths you know, the roads between zones, the tram, the boats and your hearthstone. The arrow and the map follow them.
>
> ![Done in a zone: the best next zone for your level, by flight](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/route-where-next.png)
>
> ### And more
>
> - **Ready for a dungeon:** pick a dungeon on the Route tab or from **Where next** (it suggests the ones at your level with quests for you), and Spellmind routes you through its quests and the questlines that open them, across zones, to its door. It knows every WoW Forever dungeon's way in, what you pick up or hand in during the run, which quests start from an item a boss drops, and what has to wait for what. **Back to questing** in the route window takes you back.
> - **Dungeon quests stay in the dungeon:** while you quest, a quest done in a run is never a stop out in the zone. It waits under Elsewhere, "In a run of …", and its turn-in comes back on the route once it's done.
> - **Inside a dungeon:** the game gives no position there, so the route window lists the run instead: its quests and what's left of each, what to pick up inside, the items a boss drops that start a quest, and what to hand in before you leave.
> - **What comes first:** a step that waits on an earlier one is dimmed on your maps, with "After step N" on it, and a quest you can't take yet is never sent as a pick up.
> - **Your class quests:** the questlines for your class, wherever they start, one per level milestone (the versions from other races' starting areas fold under yours). The Quests tab and the Route tab list them with the step you're on; **Route** plans the way through one, across zones. A nudge says when a new one opens at your level.
> - **Roads every player walks:** as you go, Spellmind remembers the ground you walk, so the arrow and the lines follow real paths: along a road as far as it helps, straight across where it's open, round the walls in a city. With the free app, everyone's walking is merged into shared roads that every player's route follows, and they're in every release too. Only squares crossed are shared (no times, no character, no account, and a crossing only once 2 players walked it); "Share the ground I walk" on the Route tab turns it off.
> - **Ask about it:** with the free app, your AI sees the same route. "Review my route" says what to skip and why, with a **Skip** button for each. Without the app, `/sm route why <step>` says why a step is where it is.
> - **A switch for every part** on the Route tab: the window, the arrow, the world map's steps, the minimap, and the lines.
>
> **Works best with Questie installed:** it adds the quests to pick up and where the mobs are. Without it, the route covers the quests in your log.
>
> ![Your class questlines on the Route tab: the step you're on, where it starts, and Route](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/route-class-tab.png)
>
> ![The route window on a class questline, by boat to Teldrassil](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/route-class-window.png)
>
> ![The world map at Menethil Harbor: the line follows the road east as far as it helps, then cuts across to the step](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/route-road.png)
>
> ## The panel
>
> Open it with the minimap button or `/sm`. Each tab shows what matters now and what to do next, live as you play.
>
> - **Quests:** what's ready to turn in and how much of your level that is, what to do here and now, what can wait, and which quests are for a dungeon. **Go** sets the game's waypoint.
> - **Dungeons:** which dungeons your quests are for, the questlines that lead there (the step you're on, who to hand it to, where to pick up the next one), and what's at your level. **LFG** starts a LookingForGroup message for you to send.
> - **Gear:** upgrades within reach from your quests' rewards with their stat changes, your weakest slots, and what your bags are good for: can't use yet, sell, or keep for your profession.
> - **Talents:** what to spend your points on. Import your leveling guide from its link (your AI reads the page, so this one needs the app) and Spellmind follows its build: the next points to take, and when you're behind.
> - **Spells:** what your trainer has for you now and what it costs, what comes at your next levels, and your imported guide's rotation.
> - **Professions:** what to do next for each profession, and when it's near its cap.
> - **Gold:** what came in and went out this session and today (and per hour), what's coming up (spells to train, repairs), and what your bags are worth at a vendor and on the Auction House (from your auction house's prices with the app, or Auctionator's last scan).
> - **Market** (with the app): search the auction house, a shopping list, deals, what your bags are worth, and **Upgrades for sale**: the gear on sale that's better for you, the biggest upgrades you can afford and the most upgrade for the gold.
> - **Nudges** and **Settings:** what's waiting, and a switch for every part of Spellmind.
>
> ![The Quests tab: what's ready to turn in, with XP and distance](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/quests-tab.png)
>
> ![The Dungeons tab: the questlines that lead to the Deadmines](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/dungeons-tab.png)
>
> ![The Gear tab: upgrades from quest rewards, weakest slots, and your bags](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/gear-tab.png)
>
> ## In the game's own windows
>
> - **Quest log:** Spellmind's mark on a quest's details. Hover for its level against yours, what's left, where it is and its rewards.
> - **Item tooltips:** a line or two: upgrade or not and by how much, whether you can use it, and what to do with it: sell it, with its vendor price ("sell: grey junk (12c each)"), take it to the Auction House, or keep it for your profession. With the app, an **Auction** line: the cheapest listing on your auction house and its 2-week average (the whole stack's with Shift).
> - **Quest rewards:** which reward to pick when you turn a quest in.
> - **Character sheet:** a dot on a slot that has a better item waiting in your bags.
> - **Merchant** and **class trainer:** what to sell, and what to train first.
>
> ![An item tooltip with Spellmind's lines: the stat changes against your belt, and sell advice with the vendor price](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/tooltip-item.png)
>
> ![A mace tooltip: no One-Handed Maces skill yet, a weapon master may teach it, so sell unless you'll learn it](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/tooltip-item-skill.png)
>
> ![Spellmind's tooltip on a quest](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/tooltip-quest.png)
>
> ## Nudges
>
> A small toast by the minimap when something's waiting, never in combat and never a stream of them: spells to train, a class quest ready, talent points to spend, gear about to break, bags nearly full, a dungeon you just entered, professions near their cap. Each kind has its own switch, and **Dismiss** means not again for the same thing.
>
> ![A nudge: 5 spells to train](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/nudge-toast.png)
>
> ## Ask your AI (optional, with the free app)
>
> With the free **Spellmind app** for Windows (or Linux, as a preview), ask **your own AI** anything about your character in Spellmind's chat window:
>
> - "Should I take [Dusty Mining Gloves] from this quest?" (shift-click items and quests into the box)
> - "What should I do next here?" / "Review my route"
> - "What in my bags is worth selling on the Auction House?"
> - "Plan my next 5 talent points"
>
> Its answers use your real character: your gear, quest log, talents, gold and where you are. Buttons under an answer ask the obvious next question, and a **Pin** button sets the game's map pin when the answer sends you somewhere.
>
> ![Asking what in your bags is worth selling on the Auction House](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/chat-auction-house.png)
>
> **Break it down:** click Spellmind's mark on a quest, and your AI explains it in steps beside the window: where to go, what you'll need, and whether it's worth doing now.
>
> ![Break it down on a quest, beside the quest log](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/break-it-down.png)
>
> **Your AI, your choice:**
> - A **ChatGPT plan** (Plus or Pro): sign in in your browser, with no API key.
> - A **Claude plan** (Pro or Max), through Claude Code on your PC, with no API key. Replies use your plan's monthly Agent SDK credit.
> - An **API key** for **Claude**, **ChatGPT**, **Grok** or **Gemini**.
> - **Other:** OpenRouter, Groq, or a model on your own PC with Ollama or LM Studio.
>
> Pick the model and thinking level; with web search on, your AI can check quest and NPC details online, with any AI: for Gemini and local models the app searches Wowhead, Brave Search or your own SearXNG. Answers that name places, NPCs or routes get double-checked first (you can turn that off).
>
> **Shared roads:** the app sends the ground you walk (squares crossed, nothing else) and brings back the paths every player walks, so your route follows real paths in places you've never been. Its window shows how much you've shared and how many players the paths came from; **Check shared roads now** fetches the newest.
>
> Type `/sm app` in game to see where to get the app. It installs and updates the addon too, and updates itself.
>
> ![The welcome: what works right away, and what the free app adds](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/welcome.png)
>
> ![The Spellmind app: its status with the shared roads (squares shared, and paths from 23 players), your AI, model and thinking level](https://raw.githubusercontent.com/jcouser/spellmind/main/docs/images/desktop-app-roads.png)
>
> ## Advice only, and private
>
> - **Advice only.** Spellmind never plays for you: it never sends input to the game, never clicks, casts, buys or equips. Waypoints are set only when you click **Go**.
> - **The app reads only Spellmind's own signal strip** from the game's window, and never the game's memory.
> - **Never sent anywhere:** your character's name, realm and guild, your account, other players' names or chat.
> - **Your questions go only to the AI you chose,** only when you ask, with the game data you allow (a switch for each part in Settings). Nothing goes to the Spellmind authors but the ground you walk, for the shared roads (with the app; "Share the ground I walk" on the Route tab turns it off): no telemetry, no account. For auction house prices, the app asks Forever AH (forever-ah.com) for item numbers only.
>
> ## Commands
>
> | Command | What it does |
> |---|---|
> | `/sm` | Open or close the chat |
> | `/sm quests`, `/sm dungeons`, `/sm gear`, `/sm talents`, `/sm spells`, `/sm professions`, `/sm gold`, `/sm settings` | Open that tab |
> | `/sm <question>` | Ask your AI (with the app) |
> | `/sm app` | Where to get the free app |
> | `/sm route` | The quest route on or off (the Route tab has its switches) |
> | `/sm route why <step>` | Why a step is where it is: what must come before it, and how long the route would be with it earlier |
> | `/sm arrow` | The route's arrow on or off |
> | `/sm news` | What's new in this version |
> | `/sm welcome` | The first-time welcome again |
> | `/sm nudges on`, `off`, `reset` | The nudges |
> | `/sm minimap on`, `off` | The minimap button |
> | `/sm help` | All the commands |
>
> ## Good to know
>
> - **Keep all the "Spellmind Part" addons checked.** They're tiny, load only when an answer comes in, and carry the app's answers into the game.
> - **Works alongside Questie and Auctionator** and uses their data when they're installed, but needs neither.
> - Made for **WoW Forever** (1.60.1). The app runs on Windows 10 and 11, and on Linux as a preview (WoW under Proton or Wine).
> - **The chat never answers?** The app has to be running, WoW restarted once after installing, and every "Spellmind Part" addon ticked. The FAQ (github.com/jcouser/spellmind/blob/main/docs/faq.md) has the rest.
> - Spellmind is unofficial and not made or endorsed by Blizzard Entertainment.
>
> **Found a bug, or an answer that's wrong?** Tell us on GitHub (github.com/jcouser/spellmind/issues), and leave your character's name out of screenshots.
>
> Source code, the app, privacy and how it works: [github.com/jcouser/spellmind](https://github.com/jcouser/spellmind)
