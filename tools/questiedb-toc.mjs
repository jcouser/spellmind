// A read-only reader for QuestieDB's baked data, offline (dev tools only: tools/dungeon-quest-review.mjs).
// QuestieDB keeps its entities in its TOC file as metadata: "## X-Quest-<id>-S: <base64 CBOR>" for a
// quest's scalar row ({ [fieldIndex] = value, p = presence mask of its table fields }), and
// "## X-Quest-<id>-<field>: <base64 CBOR>" for each table field. A long value is split: "~N~", then
// the parts under "<key>-1" .. "<key>-N". Lua tables come back as arrays when dense (index 0 = Lua's
// 1) or objects keyed by their Lua index when sparse; use at(t, i) for either.
import fs from 'node:fs';

/** The TOC's metadata: Map key ("X-Quest-95772-S") -> value. */
export function loadToc(file) {
  const meta = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^## (X-[^:]+): (.*)$/.exec(line);
    if (m) meta.set(m[1], m[2]);
  }
  return meta;
}

/** A stored value, its parts put back together. */
export function stored(meta, key) {
  const v = meta.get(key);
  if (v == null) return null;
  const c = /^~(\d+)~$/.exec(v);
  if (!c) return v;
  let out = '';
  for (let i = 1; i <= +c[1]; i++) {
    const part = meta.get(`${key}-${i}`);
    if (part == null) throw new Error(`${key}: part ${i} of ${c[1]} missing`);
    out += part;
  }
  return out;
}

/** CBOR, as much of it as QuestieDB writes: ints, strings, arrays, maps, tags, simple values, floats. */
export function cbor(buf) {
  let p = 0;
  const u = (n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + buf[p++]; return v; };
  const len = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) return u(1);
    if (ai === 25) return u(2);
    if (ai === 26) return u(4);
    if (ai === 27) return u(8);
    throw new Error('CBOR: indefinite lengths are not supported');
  };
  function item() {
    const b = buf[p++];
    const mt = b >> 5, ai = b & 31;
    switch (mt) {
      case 0: return len(ai);
      case 1: return -1 - len(ai);
      case 2: case 3: { const n = len(ai); const s = buf.toString('utf8', p, p + n); p += n; return s; }
      case 4: { const n = len(ai); const a = []; for (let i = 0; i < n; i++) a.push(item()); return a; }
      case 5: { const n = len(ai); const o = {}; for (let i = 0; i < n; i++) { const k = item(); o[k] = item(); } return o; }
      case 6: len(ai); return item();
      default: {
        if (ai === 20) return false;
        if (ai === 21) return true;
        if (ai === 22 || ai === 23) return null;
        if (ai === 25) {
          const h = u(2), s = h >> 15, e = (h >> 10) & 31, f = h & 1023;
          const m = e === 0 ? f / 1024 * 2 ** -14 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15);
          return s ? -m : m;
        }
        if (ai === 26) { const v = buf.readFloatBE(p); p += 4; return v; }
        if (ai === 27) { const v = buf.readDoubleBE(p); p += 8; return v; }
        return null;
      }
    }
  }
  return item();
}

/** A stored value decoded, or null. */
export function decode(meta, key) {
  const s = stored(meta, key);
  return s == null ? null : cbor(Buffer.from(s, 'base64'));
}

/** Lua's t[i] on a decoded table, dense (array) or sparse (object). */
export function at(t, i) {
  if (t == null) return undefined;
  return Array.isArray(t) ? t[i - 1] : t[String(i)];
}

/** An entity's scalar row ({ [fieldIndex]: value, p }) or null. kind: "Quest", "Npc", "Object", "Item". */
export function row(meta, kind, id) {
  const r = decode(meta, `X-${kind}-${id}-S`);
  if (r == null) return null;
  if (Array.isArray(r)) { const o = {}; r.forEach((v, i) => { if (v != null) o[i + 1] = v; }); return o; }
  return r;
}

/** One field: a scalar from the row, or a table field when the row's presence mask says it's there. */
export function field(meta, kind, id, index, isTable) {
  const r = row(meta, kind, id);
  if (!r) return undefined;
  if (!isTable) return r[index];
  if (!r.p || Math.floor(r.p / 2 ** (index - 1)) % 2 !== 1) return undefined;
  return decode(meta, `X-${kind}-${id}-${index}`) ?? undefined;
}

// QuestieDB's field indices (its src/meta/*Meta.lua) for what the review reads.
export const QUEST = { name: 1, startedBy: 2, finishedBy: 3, objectives: 10, preQuestGroup: 12, preQuestSingle: 13, zoneOrSort: 17, nextQuestInChain: 22, breadcrumbForQuestId: 27, breadcrumbs: 28 };
export const NPC = { name: 1, spawns: 7, zoneID: 9 };
export const OBJECT = { name: 1, zoneID: 5 };
