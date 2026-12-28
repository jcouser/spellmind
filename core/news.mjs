// What's new in each version: the addon's "What's new" window after it updates (Welcome.lua's
// WL.NEWS, kept word for word the same by tests/app/news_test.mjs) and the app's card after it
// updates itself (main.mjs, renderer/app.js). Newest last; a version's entry is written when it's
// released (docs/releasing.md). Written to say what each thing does for the player (the maintainer,
// 2026-11-19: "more producty"): a headline, a line under it, a few highlights, a footnote. Any version
// can instead (or as well) list its changes, plainly (the maintainer: "release note changes as things
// change from version to version"); a version without a headline shows "What's changed".

export const NEWS = Object.freeze([
  Object.freeze({
    version: '0.5.0',
    headline: 'Meet your quest route',
    tagline: 'Spellmind now plans your leveling for you: built from your own quest log, and kept up to date as you play.',
    features: Object.freeze([
      Object.freeze({ title: 'A plan that knows your character', text: 'Every pickup, objective and turn-in around you, in the shortest order, ticked off the moment you finish it.' }),
      Object.freeze({ title: 'Never lose your way', text: 'An arrow on screen points to your next step. The world map numbers each step and shades where to go, and the minimap draws the line to it.' }),
      Object.freeze({ title: 'The way there, leg by leg', text: 'Flight paths you know, the roads between zones, the tram and the boats: the arrow and the map take you there by the fastest way you have.' }),
      Object.freeze({ title: 'Always know where to go next', text: 'When a zone runs dry, Spellmind ranks the best zones for your level. Pick one and the route takes you there, and holds to it until you arrive.' }),
      Object.freeze({ title: 'Ready for any dungeon', text: 'Pick a dungeon on the Route tab: Spellmind routes you through its quests and the questlines that open them, across zones, to its door.' }),
      Object.freeze({ title: 'Ask your AI about it', text: 'Your AI sees the same route. Ask "Review my route" for what to skip, and why.' }),
    ]),
    note: 'Works best with Questie installed. Find it all in the new Route tab.',
    changes: Object.freeze([
      "The Quests tab's \"Plan my next hour\" is now \"Review my route\", and each quest your AI says to skip gets a Skip button.",
      "After each update, this window says what's new. /sm news shows it again.",
      "A quest handed in in another zone is planned as a trip there and back when what it opens makes it worth it.",
      "The arrow and the lines follow the roads you've walked (learned on your PC only), and hold still on a flight path.",
      "Far quests that give little XP for the walk are marked \"worth skipping?\", and each kill step goes to the mobs least out of your way.",
      "Up next numbers each step as the map does. /sm route why <step> says why a step is where it is.",
    ]),
  }),
  Object.freeze({
    version: '0.6.0',
    headline: 'Your class quests, planned',
    tagline: 'Spellmind now finds your class\'s own questlines, wherever they start, and takes you through them.',
    features: Object.freeze([
      Object.freeze({ title: 'Every class questline for you', text: 'The Quests tab lists your class\'s questlines at your level, with the step you\'re on and where it starts. Versions from other starting areas fold under yours.' }),
      Object.freeze({ title: 'Routed like a dungeon', text: 'Pick one and the route takes you through it, across zones, by boat and flight path, to its last turn-in.' }),
      Object.freeze({ title: 'Never miss one', text: 'A nudge when a new class questline opens at your level, and a pointer in the route window while you quest.' }),
      Object.freeze({ title: 'Know when you\'re there', text: 'Inside an objective\'s area, the arrow says so and the minimap shades it, with no line pointing at its middle.' }),
    ]),
    note: 'Works best with Questie installed. Find it on the Quests tab and the Route tab.',
    changes: Object.freeze([
      'Class quests, and quests whose reward is an upgrade for you, are never marked "worth skipping?".',
      'The route keeps its order as you quest: new steps slot in where they fit, and Rebuild plans it afresh.',
      'Fixed: a spell you had trained could stay "to train" after a trainer visit.',
      'Season of Discovery quests no longer slip into the route on WoW Forever.',
      'Spellmind\'s lines in the game\'s chat have their own colours, and nudges grow to fit their words.',
    ]),
  }),
  Object.freeze({
    version: '0.6.1',
    changes: Object.freeze([
      "Skipping a step skips what needs it: skip a pickup or an objective and the quest's turn-in and follow-ups go with it; skip a turn-in and its follow-ups go. Back brings them back.",
      'The route counts the steps left ("22 steps left · 2 skipped"), not "Step 3 of 25".',
      'When a fresh plan from where you stand would be clearly shorter, Rebuild says so ("Rebuild: 1,300 yd shorter"). After you finish a step, a much shorter order is taken by itself, your next step kept (a switch on the Route tab).',
      'Fixed: in a step with goals at several NPCs close together, the arrow and the map pointed at the first one placed, not the one to do now.',
    ]),
  }),
  Object.freeze({
    version: '0.6.2',
    changes: Object.freeze([
      "Fixed: Lua errors in combat from the route's arrow (the game's \"large number of errors\" warning).",
    ]),
  }),
  Object.freeze({
    version: '0.6.3',
    changes: Object.freeze([
      "Class questlines include every step: objectives placed (class quests have no zone of their own), and items to buy at a vendor.",
      "Items a vendor sells are bought from the nearest friendly seller, not farmed in a zone far away.",
      "On a flight path, the way there starts where you land (\"In flight to Stormwind\").",
      "Fixed: the map's gold line could run to another step when your current one was on a different map.",
      "/sm route why lists every seller of a step's items: where, whose, and how far.",
    ]),
  }),
  Object.freeze({
    version: '0.6.4',
    changes: Object.freeze([
      "A quest's items each get their own step, with their own seller and navigation: in class questlines and in your zone's quests.",
      "Items picked up off the ground are listed as \"take ... (on the ground)\", so no item goes unsaid.",
      "When another quest in your log needs the same item, the step says how many to buy (\"buy 2: ... needs one too\").",
      "A vendor seen sold out of an item is noticed on these steps too: the next seller, or the Auction House.",
      "At one NPC, the finished quest is turned in before its follow-up is picked up.",
      "Fixed: the minimap line and the arrow cut through walls when the target was nearer in a straight line.",
      "Out in the open, the line and the arrow go straight to the step unless a trail you walked heads there anyway: no more going back along another trip.",
      "Fixed: the world map's line ran back to a trail point you had already walked past.",
    ]),
  }),
  Object.freeze({
    version: '0.6.5',
    headline: "Roads every player walks",
    tagline: "Your route now follows the paths players really take, and gets better the more people play.",
    features: Object.freeze([
      Object.freeze({ title: "Roads every player walks", text: "With the Spellmind app, the ground players walk is shared and merged into roads. The arrow and the lines follow them, kept up to date by the app and in every release." }),
      Object.freeze({ title: "Straight where it's open", text: "Out in the open the line goes straight, unless a road heads your way: then it follows the road as far as it helps and cuts across. In a city it follows the streets." }),
      Object.freeze({ title: "Your own trails, smarter", text: "A field you've crossed every which way is crossed straight, a wall no one walked through stays a wall, and a road walked one way is a way back too." }),
      Object.freeze({ title: "Yours to turn off", text: "Only squares crossed are shared: no times, no character, no account, and a crossing only once 2 players walked it. \"Share the ground I walk\" on the Route tab turns it off." }),
    ]),
    note: "Shared roads need the free Spellmind app. The switches are on the Route tab.",
    changes: Object.freeze([
      "The welcome shows what the free app adds, in a box of its own.",
      "The app's Status card says how much ground you've shared and when, and the roads you've received.",
      "An objective Questie has no spot for gets a circle around the game's marker, as the others have.",
      "/sm route why also says why the line goes the way it does.",
      "Your trails from before are turned into the new kind once, by themselves.",
    ]),
  }),
  Object.freeze({
    version: '0.6.6',
    changes: Object.freeze([
      "Fixed: with a long leveling guide imported, your AI got none of your talents, and answers said the game data was stale.",
      "The app shares the ground you walk right after you close WoW, not up to a day later.",
      "Fixed: the minimap's line could stay straight while the world map's followed your road.",
    ]),
  }),
  Object.freeze({
    version: '0.6.7',
    changes: Object.freeze([
      "The Spellmind app for Linux (preview): an AppImage for WoW Forever under Proton or Wine. Thanks to the player who tested it on Bazzite.",
      "The app looks for new shared paths every 6 hours, and \"Check shared roads now\" on its Status card shares your new ground and fetches the newest paths at once.",
      "The app's Status card says how many players the shared paths came from.",
    ]),
  }),
  Object.freeze({
    version: '0.6.8',
    changes: Object.freeze([
      "A Classic WoW look: Blizzard's dialog frame over the Options window's rock, the standard red buttons and gold text. Settings, Look; it comes in at your next /reload. Thanks to the player on CurseForge who asked.",
      "Fixed: walking along a trail, the arrow's yards could climb before they dropped.",
      "Fixed: a quest handed in in another zone could be a step at this zone's map edge, the nearest point to it, as if it were a short walk.",
      "Fixed: a step's line named the same quest once for each of its objectives.",
    ]),
  }),
  Object.freeze({
    version: '0.7.0',
    headline: 'Dungeons, planned properly',
    tagline: 'Spellmind now knows which of your quests are done in a run, what to pick up before you go, and where every WoW Forever dungeon\'s way in is.',
    features: Object.freeze([
      Object.freeze({ title: 'Dungeons in Where next', text: 'Where next suggests dungeons at your level with quests for you, the ones you\'ve started first. One click plans the prep.' }),
      Object.freeze({ title: 'Questing stays outside', text: 'Quests done in a dungeon are no longer stops on your route. They wait under Elsewhere, "In a run of …", and their turn-ins come back once they\'re done.' }),
      Object.freeze({ title: 'Prep that tells it straight', text: 'What you pick up inside, the item a boss drops that starts a quest, and what waits on what, said plainly. With every dungeon\'s way in, from Questie.' }),
      Object.freeze({ title: 'Know what comes first', text: 'A step that waits on an earlier one is dimmed on your maps, and its tooltip says after which. A quest that can\'t be taken yet is never sent as a pick up.' }),
    ]),
    note: 'Works best with Questie installed. Pick a dungeon from Where next or the Route tab.',
    changes: Object.freeze([
      'The route window has a Back to questing button while it plans a dungeon or a class questline.',
      'An empty chat with no app running says what the app does, with a link to its newest version. The welcome and /sm app link there too.',
      'A quest done in another zone is listed under that zone, not "No known spot".',
      'A quest started by an item is placed where that item drops, when your map shows it.',
      'Every WoW Forever dungeon quest was checked against hand-made data: givers and turn-ins that are outside are said there, with their zone.',
    ]),
  }),
  Object.freeze({
    version: '0.8.0',
    headline: 'Level smarter',
    tagline: 'Spellmind now counts XP: what every quest gives, how fast you\'re earning, and which zone pays best for your time.',
    features: Object.freeze([
      Object.freeze({ title: 'XP on every step', text: 'Each pick up and turn-in on your route says its XP, and the route window shows what you\'re earning an hour and when you\'ll level.' }),
      Object.freeze({ title: 'Where next, by XP an hour', text: 'Zones are ranked by the XP an hour their quests give you, with the trip there, counting the quests they lead to and those that open as you level.' }),
      Object.freeze({ title: 'A dungeon, step by step', text: 'Inside a dungeon the route window lists its quests and what\'s left, what to pick up inside, the items a boss drops that start a quest, and what to hand in before you leave.' }),
      Object.freeze({ title: 'Roads, not mountains', text: 'The line follows a road walked all the way, round the mountains, instead of a straight line over them.' }),
    ]),
    note: 'Works best with Questie installed. The XP figures are estimates while Spellmind learns how you play.',
    changes: Object.freeze([
      'The "Spellmind picks" box at a reward choice shows its stat changes in colour again, not as codes.',
      '"Worth skipping?" counts the XP and the time of a quest\'s kills too.',
      'Where next says how many quests a zone opens after the ones you can take now: "3 quests to pick up, +5 after them".',
    ]),
  }),
  Object.freeze({
    version: '0.8.1',
    changes: Object.freeze([
      'Where next ranks zones by how much XP they hold as well as how fast: a zone worth a level or two comes before a quick stop of two quests. Each zone says what it\'s worth ("~0.8 levels") and its quests\' levels.',
      'Heading to the next zone, it\'s held until you get there, through the zones on the way and a /reload. "Quest here instead" says what each pays.',
      'To another continent, the way there goes on past the boat, through Kalimdor\'s zones.',
      'On a flight, the way on starts where you land.',
      'After a dungeon run, its prep no longer sends you back in when only turn-ins are left.',
    ]),
  }),
  Object.freeze({
    version: '0.9.0',
    headline: 'Level at your pace',
    tagline: 'Spellmind learns how fast you play, and can plan your route for the fastest leveling.',
    features: Object.freeze([
      Object.freeze({ title: 'Fastest leveling', text: 'A switch on the Route tab: the route leaves out the quests that give little XP for the time they take. Class quests and upgrades always stay, and Back brings the rest back.' }),
      Object.freeze({ title: 'Faster somewhere else?', text: 'With Fastest leveling on, Where next says when another zone levels you faster than here, with both rates. One click to go; it never moves you by itself.' }),
      Object.freeze({ title: 'It learns your pace', text: 'How long a kill and a quest really take you, measured as you play, goes into every XP an hour figure in place of a guess.' }),
    ]),
    note: 'Fastest leveling is off until you switch it on. Works best with Questie installed.',
    changes: Object.freeze([
      'Quests with only an optional lead-in before them are on your route again, like Southshore\'s Down the Coast and its chain: about 140 across the game were held back.',
      '/sm route why also lists your zone\'s quests that aren\'t on the route, and why.',
      'After you log in, the route window shows your last session\'s XP an hour until this one\'s is known.',
      'Until it has learned yours, the XP an hour figures count 7 minutes a quest instead of 5: they were running high.',
    ]),
  }),
  Object.freeze({
    version: '0.9.1',
    changes: Object.freeze([
      'Web search for every AI: Gemini and Other (Ollama, LM Studio, OpenRouter and the like) now look things up too. The app searches for them, on Wowhead (no setup), Brave Search (your key) or your own SearXNG: "Search with" in the app\'s settings. Only the words searched for leave your PC.',
      'For a model on your own computer, web search is off until you turn it on. It needs a model with tool support (in Ollama, one tagged "tools"); one without answers from memory, as before.',
    ]),
  }),
  Object.freeze({
    version: '0.9.2',
    changes: Object.freeze([
      'Other can use your server\'s own web search: "Your server\'s own search (Unsloth Studio)" under "Search with" in the app\'s settings turns on Unsloth Studio\'s built-in web search for each question.',
      'With Wowhead, a name it can\'t find is no longer taken as "it doesn\'t exist": its search matches names only, and your AI now says it couldn\'t find it. For places or news, Brave, SearXNG or your server\'s own search does better.',
    ]),
  }),
  Object.freeze({
    version: '0.10.0',
    headline: 'Your next zones, planned',
    tagline: 'Where next plans the next few zones in a row, and your route wastes fewer steps getting through each one.',
    features: Object.freeze([
      Object.freeze({ title: 'A plan, zone by zone', text: 'Where next lines up to three zones, each chosen for the level the ones before get you to. Follow it: when a zone runs dry the next one is lined up, and a step off the way heads you back.' }),
      Object.freeze({ title: 'Fewer trips back', text: 'Mobs to kill are a step of their own, a turn-in where you stand comes first, and a far detour for one quest is flagged and left out with Fastest leveling.' }),
      Object.freeze({ title: 'Your quests next door first', text: 'Done in a zone with quests of yours a short walk over the border, the route sends you there before a new zone. And a quest giver who walks a patrol is found along his path.' }),
    ]),
    note: 'Works best with Questie installed. /sm route why says why each of your zone\'s quests is or isn\'t on the route.',
    changes: Object.freeze([
      'On a flight, Where next times each zone from where you land; and the arrow heads where the window says.',
      'A zone left with only quests for later is done: no detour to pick them up.',
      'An item no one sells or drops is named, with "you can make it" when you know the recipe.',
      'The line from you starts beside you on the way, and stays on while you still have someone to see in an objective\'s area.',
    ]),
  }),
  Object.freeze({
    version: '0.11.0',
    headline: 'The auction house, in Spellmind',
    tagline: 'Prices from your own auction house in your tooltips, a new Market tab, and your AI\'s answers.',
    features: Object.freeze([
      Object.freeze({ title: 'Prices where you look', text: 'Every item you could sell shows its auction price in its tooltip (the whole stack\'s with Shift), loot still on a corpse too. Spellmind finds your own auction house from Auctionator\'s scan, or uses your region\'s.' }),
      Object.freeze({ title: 'A Market tab', text: 'Search the auction house, keep a shopping list, and see deals and what your bags are worth. Upgrades for sale finds the gear on sale that\'s better for you, the biggest and the most for the gold.' }),
      Object.freeze({ title: 'Ask your AI about prices', text: '"What\'s mithril worth?" gets your own house\'s prices: what one costs to buy now, and what it usually sells for.' }),
    ]),
    note: 'Needs the Spellmind app running: prices come from Forever AH (forever-ah.com). Only item numbers leave your PC, never your character.',
    changes: Object.freeze([
      'A weapon is weighed every way you could wear it: a main-hand weapon for a dual-wielder, with your main hand moved to the off hand. No more "safe to sell" for an upgrade.',
      'A quest 3 or more levels above you comes last on the route, marked "hard for now".',
      'The app has a Market tab too: search any item, its price over 30 days, deals, and a shopping list priced against what\'s listed now.',
    ]),
  }),
  Object.freeze({
    version: '0.11.1',
    changes: Object.freeze([
      'Two more ChatGPT plan models: GPT-6.2 Sol and GPT-6.2 Astra, in the app\'s AI settings.',
      'Auction prices stay in your tooltips after a CurseForge update: the app puts them back right away, instead of a few hours later.',
    ]),
  }),
  Object.freeze({
    version: '0.11.2',
    changes: Object.freeze([
      'No more stutter every few seconds with the route on: the way to your next step is worked out again in the background, a little each frame, and not at all while you stand still.',
    ]),
  }),
  Object.freeze({
    version: '0.11.3',
    changes: Object.freeze([
      'Other has a Max tokens setting in the app: a thinking model on your own computer (Qwen, DeepSeek R1 and the like) needs 4000 or more, or its whole answer goes to thinking and comes back empty. It gets more time to write too.',
    ]),
  }),
  Object.freeze({
    version: '0.11.4',
    changes: Object.freeze([
      'The app on Linux finds WoW run through Steam as a non-Steam game (Steam Deck), whose window has no title.',
    ]),
  }),
  Object.freeze({
    version: '0.11.5',
    changes: Object.freeze([
      "The route goes straight across ground you've walked over before, instead of following a road that loops far round it.",
      "With OpenMap, the route stays on the world map near a zone's edge and as you zoom in and out.",
    ]),
  }),
  Object.freeze({
    version: '0.11.6',
    changes: Object.freeze([
      "The route puts a timed quest first, its turn-in too, and a timed escort with no spot known is a step done where you are.",
      "A quest just completed puts its turn-in on the route straight away.",
      "Dead, the arrow leads you back to your body; alive again, back to your route.",
    ]),
  }),
  Object.freeze({
    version: '0.11.7',
    changes: Object.freeze([
      "Use your Claude plan (Pro or Max) through Claude Code on your PC: pick Claude plan under Your AI in the app, no API key.",
      "Item tooltips show the cheapest listing and the 2-week average, so you see what it actually lists for.",
      "The app checks your auction house again when Auctionator's scans change, and moves to the one whose prices match yours.",
    ]),
  }),
]);

const parts = (v) => String(v ?? '').split('.').map((n) => parseInt(n, 10) || 0);

/** Is version a newer than b? ("0.5.0" > "0.4.7") */
export function newer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? 0, q = y[i] ?? 0;
    if (p !== q) return p > q;
  }
  return false;
}

/** What one window shows for the entries since the version last seen: the newest headline (with its
 * line and footnote; "What's changed" when none has one), every entry's highlights and changes, newest
 * first (a change with its version when there's more than one entry). */
export function digest(list) {
  if (!list?.length) return null;
  const n = list[list.length - 1];
  const newestFirst = list.slice().reverse();
  const lead = newestFirst.find((e) => e.headline) || null;
  // The newest headline's highlights alone (the player, 2026-11-20: every version's made a window too
  // long to read); an older version with a headline is its headline in one line.
  const leadAt = lead ? list.indexOf(lead) : list.length - 1;
  const features = [...(lead?.features || [])], changes = [];
  for (const e of newestFirst) {
    const i = list.indexOf(e);
    if (i < leadAt && e.headline) changes.push({ version: e.version, text: e.headline });
    else for (const c of e.changes || []) changes.push({ version: e.version, text: c });
  }
  return { version: n.version, headline: lead?.headline || "What's changed", tagline: lead?.tagline || null,
    features, note: lead?.note || null, changes, versions: list.length };
}

/** The app's What's new card after it updated (the player, 2026-11-20: keep the release's showcase,
 * with a version history under it): the newest release with a headline up to this version (its line,
 * highlights, footnote), even when a fix came after it; and history, every version up to this one,
 * newest first, each with its changes, "isNew" on the ones since the version last seen. null when
 * nothing since has a headline: a fix alone shows nothing (it's in the history). */
export function card(list, all = NEWS) {
  if (!list?.length || !list.some((e) => e.headline)) return null;
  const current = list[list.length - 1].version;
  const upTo = all.filter((e) => !newer(e.version, current));
  const lead = upTo.slice().reverse().find((e) => e.headline);
  const fresh = new Set(list.map((e) => e.version));
  return { version: current, headline: lead.headline, tagline: lead.tagline || null, features: [...(lead.features || [])],
    note: lead.note || null,
    history: upTo.slice().reverse().map((e) => ({ version: e.version, headline: e.headline || null, changes: [...(e.changes || [])], isNew: fresh.has(e.version) })) };
}

/** The entries after the version last seen, up to the one running now, oldest first. */
export function newsSince(seen, current) {
  return NEWS.filter((n) => newer(n.version, seen || '0') && !newer(n.version, current));
}
