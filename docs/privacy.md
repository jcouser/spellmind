# Privacy

Spellmind has no account. What leaves your PC goes to the AI you chose, only when you ask it something; the app's check for a new version on GitHub; the item numbers of your bags' items, to look up auction house prices ([below](#auction-house-prices)); and, with the app, the ground you walk for shared roads, which you can turn off ([below](#shared-roads)). The Spellmind authors receive nothing else: no telemetry, no analytics, no crash reports.

## What the addon reads in the game

What your character is and has, so the panel and your AI can give advice that fits:

- class, race, level, spec, zone and position on the map;
- stats, gear, bags, talents, spells, professions, reputations and gold;
- your quest log and the quest text the game shows you;
- the dungeons and quests around your level.

**Never read:** your realm, your guild, your account or Battle.net details, other players' names, and chat. The one exception: the addon reads your character's name in a single place, only to blank it out of quest text the game wrote it into (`ns.Redact` in `Core.lua`). The name is never kept, saved or sent; a test checks this.

## What is sent, and where

| What | Where it goes | When |
|---|---|---|
| Your question, and the game data you allow (above) | The desktop app on your PC, through the screen (see [screen-reading.md](screen-reading.md)) | When you ask, and as the data changes |
| Your question and that game data | **Your AI** (OpenAI, Anthropic, xAI, Google, or the service you set under Other) | Only when you ask something |
| Your leveling guide's link | Your AI, which reads the page with its web search | Only when you import a guide |
| Web searches your AI chooses to make | Your AI's own search (Claude, ChatGPT, Grok) | When web search is on and your AI decides to look something up |
| The words of a web search, and nothing else: no question, no game data | For an AI with no search of its own (Gemini, and Other: Ollama, LM Studio, OpenRouter…), the app searches for it, with what you picked under "Search with": **Wowhead** (www.wowhead.com, nether.wowhead.com), **Brave Search** (api.search.brave.com, with your key) or **your own SearXNG** (its address); or, for Other, **your server's own search** (Unsloth Studio's built-in web search: the app only asks for it, and your server decides what it searches) | When web search is on and your AI asks for a search: at most 6 for an answer, and 6 more if it's double-checked. For a model on your own computer, web search is off until you turn it on |
| A request for the newest version (no data about you or the game) | GitHub, this repository's releases page | 30 s after the app starts, then every 6 hours, while "Check for new versions of Spellmind" is on (it is by default) |
| The ground you walked: squares of the world (8 yards each), which way you crossed each and whether you swam it, under a random id the app made (see [Shared roads](#shared-roads)) | The Spellmind roads server, run by the Spellmind authors on Cloudflare | When you close WoW (at most every 30 minutes), and otherwise about once a day while the app runs, while "Share the ground I walk" (the Route tab) is on (it is by default). Only what's new; nothing when there's nothing new |
| A request for the shared roads (no data about you or the game) | The same server | Every 6 hours while the app runs, and when you click "Check shared roads now" |
| Item numbers (your bags' items that can be sold, not soulbound) and an auction house's number (see [Auction house prices](#auction-house-prices)) | **Forever AH** (forever-ah.com), a free, public price site for WoW: Forever | A few seconds after your bags change, and every hour, while the app runs and "Prices from" (the app's Auction house section) isn't Off. Each item at most once an hour. Every 6 hours, the whole house's prices too (a request with nothing about you), written into the addon's `Prices.lua` for loot and other items not in your bags |

Your AI's own privacy policy covers what it does with your messages. If you sign in with a ChatGPT plan, OpenAI's terms for that plan apply.

**You choose the game data.** In game, Settings → "Game data the AI gets" has a switch for each part (gear, bags, quests, talents and so on) and one for all of it. With it off, your AI gets only your class, level and zone. "What the app has now", in the same section, shows each part it has.

## Shared roads

The route follows the roads players walk, so every player's route gets better as people play. The addon records the ground you walk while the route is on (squares of the world, 8 yards each, and which way you crossed from one into the next); with the app, what's new of it goes to the Spellmind roads server when you close WoW, or about once a day.

- **Sent:** those squares and crossings, whether you swam them, the game's and the addon's version, and a random id the app made for itself (`%APPDATA%\Spellmind\roads.json`), tied to nothing else.
- **Never sent:** when you walked (beyond the day it arrived), the order you walked it in, your character's name, realm or guild, your account, or anything else in your saved data. The app reads only the ground from it.
- **Shared back:** a crossing becomes part of the roads only once at least 2 different installs walked it, so no one player's path ever shows.
- **Kept:** 90 days, then dropped.
- **Off:** "Share the ground I walk" on the Route tab. With it off on every account on your PC, the app sends nothing more and deletes what it sent before.
- **The server** is a Cloudflare Worker that stores uploads and serves the roads; it keeps no IP addresses. Cloudflare's own privacy policy covers the connection. Its code is in [server/roads](../server/roads).

## Auction house prices

The app looks up auction house prices for your bags' items at [Forever AH](https://forever-ah.com), which reads WoW: Forever's auction houses from Blizzard's Battle.net API about hourly. The tooltips, the Gold tab and your AI use them.

- **Sent:** item numbers and which house, nothing else: not your character, not your realm, not your gold.
- **Which house:** WoW: Forever numbers its houses, it doesn't name them by realm. The app starts with your region's pool ("all US houses"), then finds your own by comparing your faction's houses' prices with Auctionator's last scan of yours, if you use Auctionator: your bag items' scan prices and up to 30 other items scanned within a day (item numbers and prices only), checked again when they change. The match is kept in `%APPDATA%Spellmindmarket.json`. You can pick a house, or turn it off, under "Prices from" in the app.
- Forever AH's own terms and privacy cover the connection.

## What stays on your PC

- **Your API keys and your ChatGPT sign-in:** in Windows' Credential Manager, under "Spellmind". Never in a file, never in the game, never in the log.
- **Settings:** `%APPDATA%\Spellmind\config.json`.
- **The game data the app was last given,** so a question after a restart still has it: `%APPDATA%\Spellmind\link`.
- **The log:** `%APPDATA%\Spellmind\logs`, kept 7 days. It has what the app did (connected, a question's size, an error's kind), not your questions or answers. Keys and tokens are scrubbed from every line.
- **The ground you walk:** in the game's own saved data for the addon, as your trails. "Forget my trails" on the Route tab clears it.
- **Your chat history:** in the game's own saved data for the addon (`WTF\Account\...\SavedVariables\Spellmind.lua`), like any addon's settings.

## Removing everything

1. Uninstall the app (Windows Settings → Apps → Spellmind).
2. Delete `%APPDATA%\Spellmind`.
3. In Credential Manager → Windows Credentials, remove the entries under "Spellmind".
4. Delete the `Spellmind` and `Spellmind_S001` to `Spellmind_S200` folders from `World of Warcraft\_forever_\Interface\AddOns`, and `Spellmind.lua` from your `SavedVariables` folders.

## Questions

Open an issue on [GitHub](https://github.com/jcouser/spellmind/issues), or see [SECURITY.md](../SECURITY.md) for anything sensitive.
