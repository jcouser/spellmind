// The dungeon quest review (dev only, nothing here ships): NeedRoll's WoW Forever dungeon quests, which
// its author corrects by hand, against what Spellmind's route would say about them from QuestieDB's
// data, the rules in addon/Spellmind/Route.lua as of the review of 2026-11-28. It reads both addons'
// files where the game has them, on this PC; nothing of NeedRoll's goes into Spellmind.
//
//   node tools/dungeon-quest-review.mjs [--addons <Interface/AddOns folder>] [--json <file>]
//
// The folder defaults to WOW_ADDONS, else the usual WoW Forever install. What each section means is
// printed with it. Re-run it after Questie or NeedRoll updates, or after a change to the route's
// dungeon rules (keep the rules below in step with Route.lua's).
import fs from 'node:fs';
import path from 'node:path';
import { loadToc, row, field, at, QUEST, NPC, OBJECT } from './questiedb-toc.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const ADDONS = opt('--addons') || process.env.WOW_ADDONS || 'C:/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns';
const need = (p) => { if (!fs.existsSync(p)) { console.error(`Not found: ${p} (pass --addons <Interface/AddOns folder>)`); process.exit(2); } return p; };

const meta = loadToc(need(path.join(ADDONS, 'QuestieDB', 'QuestieDB_Forever.toc')));

// QuestieDB's zone names (its Enum.zoneIDs, as Spellmind's DG.FindArea reads them): area -> normalized name,
// for a quest zoned to an area named after its dungeon though the dungeon table hasn't it (QuestieDB of
// 2026-11-28: The Drowned City 16550, Alcaz Prison 16620...).
const norm = (s) => String(s || '').toLowerCase().replace(/^the[\s_]+/, '').replace(/[^a-z0-9]/g, '');
const zoneName = new Map();
const zonesFile = path.join(ADDONS, 'QuestieDB', 'src', 'corrections', 'enum', 'zones.lua');
if (fs.existsSync(zonesFile)) {
  for (const line of fs.readFileSync(zonesFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(\d+),/.exec(line);
    if (m && !zoneName.has(+m[2])) zoneName.set(+m[2], norm(m[1]));
  }
}

// QuestieDB's dungeon table (its support data, as Spellmind reads it in game): area -> name.
const dungeonArea = new Map();
for (const line of fs.readFileSync(need(path.join(ADDONS, 'QuestieDB', 'support', 'Forever', 'Zones', 'dungeons.lua')), 'utf8').split(/\r?\n/)) {
  const m = /^\s*\[(\d+)\]\s*=\s*\{"([^"]+)",(\{[^}]*\}|nil)/.exec(line);
  if (!m) continue;
  dungeonArea.set(+m[1], m[2]);
  if (m[3] !== 'nil') for (const a of m[3].slice(1, -1).split(',')) if (a.trim()) dungeonArea.set(+a, m[2]);
}

// NeedRoll's dungeon quests (Data/Quests.lua, by dungeon), with what Data/Chains.lua adds.
const num = (s, k) => { const m = new RegExp(`\\b${k} = (-?\\d+)`).exec(s); return m ? +m[1] : undefined; };
const txt = (s, k) => { const m = new RegExp(`\\b${k} = "([^"]*)"`).exec(s); return m ? m[1] : undefined; };
const nr = [];
let dungeon = null;
for (const line of fs.readFileSync(need(path.join(ADDONS, 'NeedRoll', 'Data', 'Quests.lua')), 'utf8').split(/\r?\n/)) {
  const d = /RegisterQuests\("([A-Z_]+)", \{\s*--\s*(.*)$/.exec(line);
  if (d) { dungeon = d[2].trim(); continue; }
  if (!dungeon || !/^\s*\{ id = \d+/.test(line)) continue;
  const chain = /\bchain = \{([^}]*)\}/.exec(line);
  nr.push({
    dungeon, id: num(line, 'id'), name: txt(line, 'name'), side: txt(line, 'side'),
    giver: txt(line, 'giver'), giverInside: !!txt(line, 'giverInside'),
    turnIn: txt(line, 'turnIn'), turnInInside: !!txt(line, 'turnInInside'),
    startItem: txt(line, 'startItem') || (num(line, 'chainStep') === 1 ? txt(line, 'chainStartItem') : undefined),
    chainStep: num(line, 'chainStep'), chain: chain ? chain[1].split(',').map(Number).filter(Boolean) : [],
  });
}
const chainsFile = path.join(ADDONS, 'NeedRoll', 'Data', 'Chains.lua');
if (fs.existsSync(chainsFile)) {
  const extra = new Map();
  for (const line of fs.readFileSync(chainsFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*\[(\d+)\] = \{ name = /.exec(line);
    if (m) extra.set(+m[1], { startItem: txt(line, 'startItem'), giverInside: !!txt(line, 'giverInside'), turnInInside: !!txt(line, 'turnInInside') });
  }
  for (const q of nr) {
    const c = extra.get(q.id);
    if (c) { q.startItem ||= c.startItem; q.giverInside ||= c.giverInside; q.turnInInside ||= c.turnInInside; }
  }
}

// The quest whose next in chain each quest is (Spellmind's DG.prevOf), a breadcrumb aside (it only
// leads to the next: QuestieDB's breadcrumbForQuestId, or the next one's breadcrumbs).
const prevOf = new Map();
for (const k of meta.keys()) {
  const m = /^X-Quest-(\d+)-S$/.exec(k);
  if (!m) continue;
  const id = +m[1];
  const nx = field(meta, 'Quest', id, QUEST.nextQuestInChain, false);
  if (!nx || nx === id || prevOf.has(nx)) continue;
  const crumb = field(meta, 'Quest', id, QUEST.breadcrumbForQuestId, false) === nx
    || (field(meta, 'Quest', nx, QUEST.breadcrumbs, true) || []).includes(id);
  if (!crumb) prevOf.set(nx, id);
}

// Who's named first in a quest's startedBy / finishedBy, with Questie's spot and zone for them.
function who(list) {
  for (const [k, kind, T] of [[1, 'Npc', NPC], [2, 'Object', OBJECT]]) {
    for (const id of at(list, k) || []) {
      const r = row(meta, kind, id);
      if (!r) continue;
      const spawns = kind === 'Npc' ? field(meta, 'Npc', id, NPC.spawns, true) : undefined;
      const outdoor = Object.keys(spawns || {}).map(Number).find(z => z > 0 && !dungeonArea.has(z) && (spawns[z] || []).length > 0);
      const zone = r[T.zoneID];
      return { id, kind, name: r[T.name], outdoor, zone: zone > 0 ? zone : undefined };
    }
  }
  return null;
}
const outside = (z) => z != null && !dungeonArea.has(z);

const found = {
  pickupInRunButOutside: [], pickupOutsideButInside: [], turninInRunButOutside: [], turninOutsideButInside: [],
  turninByMarker: [], missingPrereq: [], byHeading: [], notADungeonQuest: [],
};
let fine = 0;
for (const q of nr) {
  const r = row(meta, 'Quest', q.id);
  if (!r) { found.notADungeonQuest.push({ ...q, why: 'not in Questie' }); continue; }
  const zone = r[QUEST.zoneOrSort];
  let bad = false;
  if (!dungeonArea.has(zone)) {
    // No zone, or one named after the dungeon: known in game by the log heading and the group finder's list.
    if (zone == null || zoneName.get(zone) === norm(q.dungeon)) found.byHeading.push(q);
    else { found.notADungeonQuest.push({ ...q, why: `Questie zone ${zone}` }); bad = true; }
  }
  const sb = field(meta, 'Quest', q.id, QUEST.startedBy, true);
  const fb = field(meta, 'Quest', q.id, QUEST.finishedBy, true);
  const itemStart = (at(sb, 3) || []).length > 0 || !!q.startItem;
  // Pick up, as Spellmind's prep says it: a spot outside; else the giver's zone outside; else, for the
  // dungeon's own quest, "Pick up in the run".
  const g = who(sb);
  const saidOutside = g && (g.outdoor || outside(g.zone));
  if (!itemStart && q.giver) {
    if (q.giverInside && saidOutside) { found.pickupOutsideButInside.push({ ...q, questie: g }); bad = true; }
    if (!q.giverInside && !saidOutside) { found.pickupInRunButOutside.push({ ...q, questie: g }); bad = true; }
  }
  // Turn in, once complete: a spot or zone outside; else the game's marker decides (at the way in: in
  // the run); a taker in no zone: in the run.
  const f = who(fb);
  const finOutside = f && (f.outdoor || outside(f.zone));
  if (q.turnIn) {
    if (q.turnInInside && finOutside) { found.turninOutsideButInside.push({ ...q, questie: f }); bad = true; }
    else if (!q.turnInInside && !finOutside) {
      if (!f) found.turninByMarker.push(q);
      else { found.turninInRunButOutside.push({ ...q, questie: f }); bad = true; }
    }
  }
  // A later chain step with no prerequisite Spellmind can see: counted as open.
  const pre = [...(field(meta, 'Quest', q.id, QUEST.preQuestGroup, true) || []), ...(field(meta, 'Quest', q.id, QUEST.preQuestSingle, true) || [])];
  if ((q.chainStep || 1) > 1 && pre.length === 0 && !prevOf.has(q.id)) { found.missingPrereq.push(q); bad = true; }
  if (!bad) fine++;
}

const name = (v) => (typeof v === 'string' ? v : '?');
const line = (q, extra = '') => `  ${q.id} ${q.name} [${q.dungeon}${q.side ? ', ' + q.side : ''}]${extra}`;
console.log(`NeedRoll dungeon quests: ${nr.length}. Nothing found for ${fine}.`);
const sections = [
  ['pickupInRunButOutside', 'Pick up: NeedRoll has the giver outside, Spellmind would say "Pick up in the run" (Questie: no spot, no zone outside)', q => ` giver ${q.giver}${q.questie ? `, Questie zone ${q.questie.zone ?? 'none'}` : ', no giver in Questie'}`],
  ['pickupOutsideButInside', 'Pick up: NeedRoll has the giver inside, Spellmind would send you outside', q => ` Questie: ${name(q.questie.name)}, zone ${q.questie.outdoor ?? q.questie.zone}`],
  ['turninInRunButOutside', 'Turn in: NeedRoll has the taker outside, Spellmind would say "in the run" (Questie: a taker in no zone outside)', q => ` to ${q.turnIn}`],
  ['turninOutsideButInside', 'Turn in: NeedRoll has the taker inside, Spellmind would make it a stop outside', q => ` Questie: ${name(q.questie.name)}, zone ${q.questie.outdoor ?? q.questie.zone}`],
  ['turninByMarker', 'Turn in outside, no taker in Questie: the game\'s map marker decides (not checkable offline)', q => ` to ${q.turnIn}`],
  ['missingPrereq', 'A later chain step with no prerequisite in Questie (nor a quest naming it next): counted as open', q => ` after ${q.chain.join(', ')}`],
  ['byHeading', 'No zone in Questie, or one named after the dungeon but not in its dungeon table: known only by the log heading and the group finder\'s list (not checkable offline)', () => ''],
  ['notADungeonQuest', 'Not zoned to a dungeon in Questie\'s table: the route takes it as an outdoor quest (class quests and such are fine)', q => ` (${q.why})`],
];
for (const [k, title, extra] of sections) {
  console.log(`\n${title}: ${found[k].length}`);
  for (const q of found[k]) console.log(line(q, extra(q)));
}
const json = opt('--json');
if (json) fs.writeFileSync(json, JSON.stringify(found, null, 1));
