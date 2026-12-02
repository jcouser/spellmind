// Web search run by the app (issue #1, 2026-12-01: "we want web_search tool for local models"): for an
// AI whose own service has no search (Other, Ollama and LM Studio among them; Gemini through its
// OpenAI-compatible API), the app offers the model a web_search tool, runs the search itself, and
// hands the results back (core/app/turn.mjs). The AIs that search on their own side (Claude, ChatGPT,
// Grok: manifest webSearch) don't use this.
//
// Three engines, the player's pick (config searchWith):
//   wowhead: Wowhead Classic's own search, no key, no account: game facts only (quests, items, NPCs,
//            spells, as Wowhead has them; WoW Forever's own content may be missing).
//   brave:   the Brave Search API, with the player's key (an account with a card: about $5 of free
//            credit a month, 2026).
//   searxng: the player's own SearXNG, at its address (its JSON output turned on in its settings).
//   server:  Other's own server searches (Unsloth Studio's built-in web_search, issue #1, 2026-12-01:
//            the player's proxy for it answered what Wowhead couldn't). The app asks for it with
//            SERVER_SEARCH_FIELDS in the request and offers no tool of its own; other servers ignore them.
// Only the words the AI searches for are sent, never the character's data.
//
//   createWebSearch({ engine, fetch, key, baseUrl }) → { engine, hosts, search(query) → { results } | { error } }
//   searchHosts(engine, baseUrl) → the hosts the egress allowlist needs for it
//   SEARCH_TOOL: the tool as Chat Completions takes it
//   resultsText(query, out) → what the model reads back

export const ENGINES = ['wowhead', 'brave', 'searxng', 'server'];
export const SERVER_SEARCH_FIELDS = Object.freeze({ enable_tools: true, enabled_tools: Object.freeze(['web_search']), permission_mode: 'off' });
export const DEFAULT_ENGINE = 'wowhead';
export const RESULTS_MAX = 5;
export const SNIPPET_MAX = 420;
export const TEXT_MAX = 2600;
export const TIMEOUT_MS = 8000;

export const SEARCH_TOOL = Object.freeze({
  type: 'function',
  function: Object.freeze({
    name: 'web_search',
    description: 'Search the web for World of Warcraft (Classic era) facts you are not sure of: quests, items, NPCs, where something drops or is sold, who teaches what. Use short searches like "Hillman\'s Cloak" or "Bartolo\'s Yeti Fur Cloak quest".',
    parameters: Object.freeze({
      type: 'object',
      properties: Object.freeze({ query: Object.freeze({ type: 'string', description: 'What to search for, in a few words.' }) }),
      required: Object.freeze(['query']),
    }),
  }),
});

const WOWHEAD = 'https://www.wowhead.com';
const WOWHEAD_TIPS = 'https://nether.wowhead.com';
const BRAVE = 'https://api.search.brave.com';
// Wowhead's types: the ones with a page and a tooltip.
const WH_TYPES = { 1: 'npc', 2: 'object', 3: 'item', 5: 'quest', 6: 'spell', 7: 'zone' };
const WH_TIP = new Set(['npc', 'object', 'item', 'quest', 'spell']);

/** The SearXNG address, checked: http(s), no credentials; → { ok, base, host } | { ok: false, error }. */
export function checkSearxngUrl(text) {
  let u;
  try { u = new URL(String(text || '').trim()); } catch { return { ok: false, error: 'bad_url' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'bad_url' };
  if (u.username || u.password) return { ok: false, error: 'bad_url' };
  const base = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  return { ok: true, base, host: u.hostname };
}

export function searchHosts(engine, baseUrl) {
  if (engine === 'server') return []; // the player's own server searches: nothing more for the app to reach
  if (engine === 'brave') return ['api.search.brave.com'];
  if (engine === 'searxng') { const c = checkSearxngUrl(baseUrl); return c.ok ? [c.host] : []; }
  return ['www.wowhead.com', 'nether.wowhead.com'];
}

// Plain text from a bit of HTML: tags out, entities in, spaces closed up.
export function plain(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '. ')
    // Inline tags join their words (<b>Hillman</b>'s); the rest part them.
    .replace(/<\/?(?:b|strong|i|em|span|a|u|small|font)\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/(\.\s*){2,}/g, '. ')
    .trim();
}
const cut = (s, n) => { s = String(s || ''); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };

async function getJSON(fetch, url, headers = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: ctl.signal, redirect: 'manual' });
    if (!res.ok) return { status: res.status || 0 };
    try { return { json: await res.json() }; } catch { return { status: 'not_json' }; }
  } catch (e) {
    return { status: e?.name === 'AbortError' ? 'timeout' : 'network' };
  } finally { clearTimeout(t); }
}

// Wowhead's search matches names: the words a model adds to a web search ("Hillman's Cloak wow classic",
// Gemini's, 2026-12-01) found nothing. They go; and with nothing found, the search goes again shorter.
const FILLER = /\b(?:world of warcraft|wow|classic|era|vanilla|forever|wowhead|wiki|guide|location|locations|where (?:to|do i) (?:get|find|buy)|how (?:to|do i) get|drop|drops|vendor|quest|item|npc)\b/gi;
export function wowheadQueries(query) {
  const clean = query.replace(FILLER, ' ').replace(/[?!]/g, ' ').replace(/\s+/g, ' ').trim() || query;
  const words = clean.split(' ');
  const out = [clean];
  for (let n = words.length - 1; n >= 2 && out.length < 3; n--) out.push(words.slice(0, n).join(' '));
  return [...new Set(out)];
}

// Wowhead Classic: its search's suggestions, then the first ones' tooltips for the details.
async function wowhead(fetch, query) {
  let r, list = [];
  for (const q of wowheadQueries(query)) {
    r = await getJSON(fetch, `${WOWHEAD}/classic/search/suggestions-template?q=${encodeURIComponent(q)}`);
    if (!r.json) return { error: `wowhead_${r.status}` };
    list = Array.isArray(r.json.results) ? r.json.results : [];
    if (list.some(x => WH_TYPES[x?.type])) break;
  }
  const out = [];
  for (const x of list) {
    const type = WH_TYPES[x?.type];
    if (!type || !x.id || typeof x.name !== 'string') continue;
    // Wowhead's own "The location of this NPC is unknown." on every one: not so, and read as "none there".
    const about = plain(x.pinDescription || '').replace(/\s*The location of this [A-Za-z ]+ is unknown\.?/g, '').trim();
    out.push({ type, id: x.id, title: `${x.name} (${x.typeName || type})`, url: `${WOWHEAD}/classic/${type}=${x.id}`, snippet: about });
    if (out.length >= RESULTS_MAX) break;
  }
  // The first two with a tooltip: what it is, its objectives or stats.
  for (const o of out.filter(o => WH_TIP.has(o.type)).slice(0, 2)) {
    const t = await getJSON(fetch, `${WOWHEAD_TIPS}/classic/tooltip/${o.type}/${o.id}`);
    const tip = t.json && plain(t.json.tooltip);
    if (tip) o.snippet = cut(`${o.snippet ? `${o.snippet} ` : ''}${tip}`, SNIPPET_MAX);
  }
  return { results: out.map(({ title, url, snippet }) => ({ title, url, snippet: cut(snippet, SNIPPET_MAX) })), note: WOWHEAD_NOTE };
}
// The model told what Wowhead's search can't do (issue #1: "no innkeeper in Tanaris", from ten other innkeepers).
export const WOWHEAD_NOTE = 'Wowhead\'s search matches names only, ten at most, and knows nothing of places: if what was asked isn\'t in these, that doesn\'t mean it isn\'t in the game. Say you could not find it, never that it doesn\'t exist.';

async function brave(fetch, query, key) {
  if (!key) return { error: 'brave_no_key' };
  const r = await getJSON(fetch, `${BRAVE}/res/v1/web/search?q=${encodeURIComponent(query)}&count=${RESULTS_MAX}`, { 'x-subscription-token': key });
  if (!r.json) return { error: r.status === 401 || r.status === 403 ? 'brave_key_refused' : r.status === 429 ? 'brave_limit' : `brave_${r.status}` };
  const list = Array.isArray(r.json.web?.results) ? r.json.web.results : [];
  return { results: list.slice(0, RESULTS_MAX).map(x => ({ title: plain(x.title), url: String(x.url || ''), snippet: cut(plain(x.description), SNIPPET_MAX) })) };
}

async function searxng(fetch, query, baseUrl) {
  const c = checkSearxngUrl(baseUrl);
  if (!c.ok) return { error: 'searxng_no_url' };
  const r = await getJSON(fetch, `${c.base}/search?q=${encodeURIComponent(query)}&format=json`);
  // A SearXNG with only HTML output on answers 403 to format=json.
  if (!r.json) return { error: r.status === 403 ? 'searxng_json_off' : `searxng_${r.status}` };
  const list = Array.isArray(r.json.results) ? r.json.results : [];
  return { results: list.slice(0, RESULTS_MAX).map(x => ({ title: plain(x.title), url: String(x.url || ''), snippet: cut(plain(x.content), SNIPPET_MAX) })) };
}

export function createWebSearch({ engine = DEFAULT_ENGINE, fetch, key = null, baseUrl = null, server = false } = {}) {
  // The server's own: only for Other (a server the player runs); any other AI falls back to Wowhead.
  const e = ENGINES.includes(engine) && (engine !== 'server' || server) ? engine : DEFAULT_ENGINE;
  if (e === 'server') return { engine: e, hosts: [], server: true, fields: SERVER_SEARCH_FIELDS, async search() { return { error: 'server_search' }; } };
  return {
    engine: e,
    hosts: searchHosts(e, baseUrl),
    async search(query) {
      const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!q) return { error: 'empty_query' };
      try {
        if (e === 'brave') return await brave(fetch, q, typeof key === 'function' ? await key() : key);
        if (e === 'searxng') return await searxng(fetch, q, baseUrl);
        return await wowhead(fetch, q);
      } catch {
        return { error: 'search_failed' };
      }
    },
  };
}

// What the model reads back: the results, numbered, or why there are none.
const ERROR_WORDS = {
  brave_no_key: 'Web search is set to Brave, but no Brave key is saved in the Spellmind app.',
  brave_key_refused: 'Brave refused the saved key.',
  brave_limit: 'Brave\'s limit for the key is reached for now.',
  searxng_no_url: 'Web search is set to SearXNG, but no address is saved in the Spellmind app.',
  searxng_json_off: 'The SearXNG server has its JSON output turned off (search.formats in its settings).',
};
export function resultsText(query, out) {
  if (!out || out.error) return `No results for "${query}": ${ERROR_WORDS[out?.error] || 'the search failed.'} Answer from what you know, and say you could not check.`;
  if (!out.results.length) return `No results for "${query}".${out.note ? ` ${out.note}` : ''}`;
  const lines = [`Results for "${query}":`];
  out.results.forEach((r, i) => lines.push(`${i + 1}. ${r.title} (${r.url})${r.snippet ? `\n${r.snippet}` : ''}`));
  return cut(lines.join('\n'), TEXT_MAX - (out.note ? out.note.length + 2 : 0)) + (out.note ? `\n${out.note}` : '');
}
