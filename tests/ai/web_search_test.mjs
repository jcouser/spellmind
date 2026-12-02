// The app's own web search (issue #1, 2026-12-01: "we want web_search tool for local models"):
// core/ai/search/web.mjs's engines, the Chat Completions adapter's tools, the turn's search rounds,
// and the settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebSearch, searchHosts, checkSearxngUrl, resultsText, plain, SEARCH_TOOL } from '../../core/ai/search/web.mjs';
import { chatRequest, chatParse } from '../../core/ai/providers/adapters/openai.mjs';
import { loadManifests, customManifest, getManifest } from '../../core/ai/providers/index.mjs';
import { loadPack } from '../../core/ai/pack.mjs';
import { createTurn, SEARCH_ROUNDS } from '../../core/app/turn.mjs';
import { pickAI, appSearchable } from '../../core/app/runner.mjs';
import { aiChoices, applyAI } from '../../core/app/settings.mjs';

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
// A fetch that answers by URL: { 'part of the url': body or (url) => Response }; the URLs asked are kept.
function fakeFetch(routes) {
  const asked = [];
  const f = async (url, init) => {
    asked.push({ url: String(url), headers: init?.headers || {} });
    for (const [part, v] of Object.entries(routes)) if (String(url).includes(part)) return typeof v === 'function' ? v(url) : json(v);
    return json({}, 404);
  };
  f.asked = asked;
  return f;
}

test('Wowhead: its search\'s suggestions, the first ones\' tooltips in plain words; no key, its two hosts', async () => {
  const fetch = fakeFetch({
    'suggestions-template': { results: [
      { type: 3, id: 3719, name: "Hillman's Cloak", typeName: 'Item', pinDescription: 'This white cloak goes in the "Back" slot. It is crafted.' },
      { type: 6, id: 3760, name: "Hillman's Cloak", typeName: 'Spell', pinDescription: 'In the Profession Spells category.' },
      { type: 99, id: 1, name: 'A guide', typeName: 'Guide' },
    ] },
    'tooltip/item/3719': { tooltip: '<table><tr><td><b>Hillman\'s Cloak</b><br>Item Level 30<br>20 Armor</td></tr></table>' },
    'tooltip/spell/3760': { tooltip: '<b>Hillman&#39;s Cloak</b><br>Leatherworking' },
  });
  const ws = createWebSearch({ engine: 'wowhead', fetch });
  assert.deepEqual(ws.hosts, ['www.wowhead.com', 'nether.wowhead.com']);
  const out = await ws.search("  Hillman's   Cloak ");
  assert.equal(out.results.length, 2, 'a guide has no page of the kind: left out');
  assert.equal(out.results[0].title, "Hillman's Cloak (Item)");
  assert.equal(out.results[0].url, 'https://www.wowhead.com/classic/item=3719');
  assert.match(out.results[0].snippet, /It is crafted\. Hillman's Cloak\. Item Level 30\. 20 Armor/);
  assert.match(out.results[1].snippet, /Leatherworking/);
  assert.match(fetch.asked[0].url, /q=Hillman's%20Cloak$/, 'spaces closed up');
});

test('Wowhead: the words a model adds to a web search go (Gemini\'s "Hillman\'s Cloak wow classic" found nothing), then shorter', async () => {
  const { wowheadQueries } = await import('../../core/ai/search/web.mjs');
  assert.deepEqual(wowheadQueries("Hillman's Cloak wow classic"), ["Hillman's Cloak"]);
  assert.deepEqual(wowheadQueries('Where to get Bolt of Woolen Cloth?'), ['Bolt of Woolen Cloth', 'Bolt of Woolen', 'Bolt of']);
  const fetch = fakeFetch({ 'q=Bolt%20of%20Woolen%20Cloth': { results: [] }, 'q=Bolt%20of%20Woolen': { results: [{ type: 3, id: 2997, name: 'Bolt of Woolen Cloth', typeName: 'Item' }] }, tooltip: { tooltip: '' } });
  const out = await createWebSearch({ engine: 'wowhead', fetch }).search('Bolt of Woolen Cloth vendor');
  assert.equal(out.results[0].title, 'Bolt of Woolen Cloth (Item)');
});

test('Brave: the key in its header, its results; no key or a refused one said so', async () => {
  const fetch = fakeFetch({ 'api.search.brave.com': { web: { results: [{ title: '<strong>Hillman</strong>\'s Cloak', url: 'https://example.com/a', description: 'Crafted by <b>leatherworkers</b>.' }] } } });
  const ws = createWebSearch({ engine: 'brave', fetch, key: async () => 'BSAkey_0123456789abcdef' });
  assert.deepEqual(ws.hosts, ['api.search.brave.com']);
  const out = await ws.search('hillmans cloak');
  assert.deepEqual(out.results, [{ title: "Hillman's Cloak", url: 'https://example.com/a', snippet: 'Crafted by leatherworkers.' }]);
  assert.equal(fetch.asked[0].headers['x-subscription-token'], 'BSAkey_0123456789abcdef');
  assert.deepEqual(await createWebSearch({ engine: 'brave', fetch, key: null }).search('x'), { error: 'brave_no_key' });
  const refused = createWebSearch({ engine: 'brave', fetch: fakeFetch({ brave: () => json({}, 401) }), key: 'k' });
  assert.deepEqual(await refused.search('x'), { error: 'brave_key_refused' });
  assert.match(resultsText('x', { error: 'brave_key_refused' }), /Brave refused the saved key/);
});

test('SearXNG: the player\'s address (its host alone allowed), JSON results; JSON turned off said so', async () => {
  assert.deepEqual(checkSearxngUrl('http://localhost:8888/'), { ok: true, base: 'http://localhost:8888', host: 'localhost' });
  assert.equal(checkSearxngUrl('ftp://x').ok, false);
  assert.equal(checkSearxngUrl('https://me:pw@search.example.com').ok, false, 'no credentials in it');
  assert.deepEqual(searchHosts('searxng', 'https://search.example.com/sx'), ['search.example.com']);
  const fetch = fakeFetch({ '/sx/search?q=': { results: [{ title: 'Yeti Fur', url: 'https://w/a', content: 'Dropped by yetis.' }] } });
  const out = await createWebSearch({ engine: 'searxng', fetch, baseUrl: 'https://search.example.com/sx' }).search('yeti fur');
  assert.equal(out.results[0].snippet, 'Dropped by yetis.');
  assert.match(fetch.asked[0].url, /format=json/);
  const off = createWebSearch({ engine: 'searxng', fetch: fakeFetch({ search: () => json({}, 403) }), baseUrl: 'http://localhost:8888' });
  assert.deepEqual(await off.search('x'), { error: 'searxng_json_off' });
});

test('what the model reads back: numbered results with their addresses, held short; a failure says to answer from memory', () => {
  const text = resultsText('q', { results: [{ title: 'A', url: 'https://a', snippet: 'aaa' }, { title: 'B', url: 'https://b', snippet: '' }] });
  assert.equal(text, 'Results for "q":\n1. A (https://a)\naaa\n2. B (https://b)');
  assert.match(resultsText('q', { error: 'search_failed' }), /Answer from what you know/);
  assert.equal(plain('a&amp;b<br>c'), 'a&b. c');
});

// A streamed Chat Completions reply, as the server sends it.
const sse = (chunks) => new Response(chunks.map(c => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const ctx = { fail: () => ({ kind: 'unknown' }), error: (f) => f, truncated: () => ({ kind: 'truncated' }) };
async function parse(res) { const out = []; for await (const ev of chatParse(res, ctx)) out.push(ev); return out; }

test('Chat Completions: the tool offered, the model\'s calls and their results sent back in its words', () => {
  const m = getManifest('custom');
  const t = chatRequest({ ...m, baseUrl: 'http://localhost:11434/v1', limits: { maxOutputTokens: 1200 } }, {
    model: 'qwen3:8b', system: ['S'], tools: [SEARCH_TOOL], toolChoice: 'none',
    messages: [{ role: 'user', content: 'Q' }, { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'web_search', args: { query: 'yeti' } }] }, { role: 'tool', toolCallId: 'c1', content: 'Results' }],
  });
  assert.deepEqual(t.body.tools, [SEARCH_TOOL]);
  assert.equal(t.body.tool_choice, 'none');
  assert.deepEqual(t.body.messages[2], { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"query":"yeti"}' } }] });
  assert.deepEqual(t.body.messages[3], { role: 'tool', tool_call_id: 'c1', content: 'Results' });
  const plainReq = chatRequest({ ...m, baseUrl: 'http://localhost:11434/v1', limits: { maxOutputTokens: 1200 } }, { model: 'x', messages: [{ role: 'user', content: 'Q' }] });
  assert.equal(plainReq.body.tools, undefined, 'no tools unless asked');
});

test('Chat Completions: Gemini 3\'s thought signature on a call (no index on it) comes back with it', async () => {
  const events = await parse(sse([
    { choices: [{ delta: { role: 'assistant', tool_calls: [{ extra_content: { google: { thought_signature: 'SIG' } }, function: { arguments: '{"query":"x"}', name: 'web_search' }, id: 'call_9', type: 'function' }] }, index: 0 }] },
    { choices: [{ delta: { role: 'assistant' }, finish_reason: 'stop', index: 0 }] },
    '[DONE]',
  ]));
  const calls = events.find(e => e.type === 'tool_calls').calls;
  assert.deepEqual(calls, [{ id: 'call_9', name: 'web_search', args: { query: 'x' }, extra: { google: { thought_signature: 'SIG' } } }]);
  const m = getManifest('custom');
  const t = chatRequest({ ...m, baseUrl: 'http://localhost:11434/v1', limits: { maxOutputTokens: 1200 } }, { model: 'x', messages: [{ role: 'user', content: 'Q' }, { role: 'assistant', content: '', toolCalls: calls }, { role: 'tool', toolCallId: 'call_9', content: 'R' }] });
  assert.deepEqual(t.body.messages[1].tool_calls[0].extra_content, { google: { thought_signature: 'SIG' } });
});

test('Chat Completions: a tool call streamed in pieces is put together; its arguments parsed', async () => {
  const events = await parse(sse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'web_search', arguments: '' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"query":"Hill' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'man\'s Cloak"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    '[DONE]',
  ]));
  assert.deepEqual(events.find(e => e.type === 'tool_calls'), { type: 'tool_calls', calls: [{ id: 'call_1', name: 'web_search', args: { query: "Hillman's Cloak" } }] });
  assert.deepEqual(events[events.length - 1], { type: 'done', finish: 'stop' });
});

// The turn, against a stand-in AI and a stand-in search.
const manifests = loadManifests();
const pack = loadPack();
const GAME = { state: { char: { class: 'Rogue', level: 31 } }, stale: false };
function rig(scripts, { m = customManifest(manifests.find(x => x.id === 'custom'), { baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b' }), search = true, results = { results: [{ title: "Hillman's Cloak (Item)", url: 'https://www.wowhead.com/classic/item=3719', snippet: 'It is crafted.' }] } } = {}) {
  const calls = [], searched = [], lines = [];
  const provider = { async *stream(req) { calls.push(structuredClone(req)); for (const ev of scripts.shift() || [{ type: 'text', delta: 'Fine.' }, { type: 'done', finish: 'stop' }]) yield ev; } };
  const webSearch = { engine: 'wowhead', async search(q) { searched.push(q); return results; } };
  const t = createTurn({ m, model: m.models.default || 'qwen3:8b', provider, pack, log: (k, d) => lines.push([k, d]), effort: 'medium', search, webSearch, retryMaxMs: 50 });
  return { ...t, calls, searched, lines };
}
const asks = (q, id = 'c1') => [{ type: 'tool_calls', calls: [{ id, name: 'web_search', args: { query: q } }] }, { type: 'done', finish: 'stop' }];
const says = (text) => [{ type: 'text', delta: text }, { type: 'done', finish: 'stop' }];

test('a turn with the app\'s search: the model searches, reads the results, answers; the log never has what was searched', async () => {
  const r = rig([asks("Hillman's Cloak"), says('Leatherworkers make Hillman\'s Cloak (source: Wowhead).')]);
  const out = await r.turn({ chatId: 'c', text: 'Where do I get Hillman\'s Cloak?', history: [], game: GAME, check: false });
  assert.equal(out.text, 'Leatherworkers make Hillman\'s Cloak (source: Wowhead).');
  assert.deepEqual(r.searched, ["Hillman's Cloak"]);
  assert.deepEqual(r.calls[0].tools, [SEARCH_TOOL]);
  assert.equal(r.calls[0].webSearch, false, 'not the provider\'s own');
  const second = r.calls[1].messages;
  assert.deepEqual(second[second.length - 2], { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'web_search', args: { query: "Hillman's Cloak" } }] });
  assert.equal(second[second.length - 1].role, 'tool');
  assert.match(second[second.length - 1].content, /Hillman's Cloak \(Item\) \(https:\/\/www\.wowhead\.com\/classic\/item=3719\)/);
  assert.ok(r.lines.some(([k, d]) => k === 'web-search' && d.engine === 'wowhead'));
  assert.ok(!JSON.stringify(r.lines).includes('Hillman'), 'the search words aren\'t logged');
});

test('a turn with the app\'s search: SEARCH_ROUNDS rounds at most, then the model must answer from what they found', async () => {
  const scripts = [];
  for (let i = 0; i < SEARCH_ROUNDS; i++) scripts.push(asks(`q${i}`, `c${i}`));
  scripts.push(says('Done.'));
  const r = rig(scripts);
  assert.equal((await r.turn({ chatId: 'c', text: 'hi', history: [], game: GAME, check: false })).text, 'Done.');
  assert.equal(r.searched.length, SEARCH_ROUNDS);
  // The last: no tool; the results as plain words, to answer from.
  const lastReq = r.calls[SEARCH_ROUNDS];
  assert.equal(lastReq.tools, undefined);
  assert.ok(!lastReq.messages.some(x => x.role === 'tool' || x.toolCalls), 'no tool messages');
  const said = lastReq.messages[lastReq.messages.length - 1];
  assert.equal(said.role, 'user');
  assert.match(said.content, /Results for "q0"[\s\S]*Results for "q2"[\s\S]*no more searching/);
});

test('a model without tool support (the server says 400): asked again without them, and from then on', async () => {
  const r = rig([[{ type: 'error', error: { kind: 'bad_request', provider: 'custom', retryable: false } }], says('From memory.'), says('Again.')]);
  assert.equal((await r.turn({ chatId: 'c', text: 'hi', history: [], game: GAME, check: false })).text, 'From memory.');
  assert.equal(r.calls[1].tools, undefined);
  assert.ok(r.lines.some(([k]) => k === 'search-tools-refused'));
  await r.turn({ chatId: 'c', text: 'more', history: [], game: GAME, check: false });
  assert.equal(r.calls[2].tools, undefined, 'not offered again');
});

test('search off for the turn: no tool offered; an AI with its own search doesn\'t get the app\'s', async () => {
  const r = rig([says('ok')], { search: false });
  await r.turn({ chatId: 'c', text: 'hi', history: [], game: GAME, check: false });
  assert.equal(r.calls[0].tools, undefined);
  const claude = rig([says('ok')], { m: manifests.find(x => x.id === 'anthropic') });
  await claude.turn({ chatId: 'c', text: 'hi', history: [], game: GAME, check: false });
  assert.equal(claude.calls[0].tools, undefined);
  assert.equal(claude.calls[0].webSearch, true, 'its own search, as before');
});

test('settings: the app\'s search for Other and Gemini; off by default for a model on this computer; where it searches checked', () => {
  assert.equal(appSearchable(manifests.find(x => x.id === 'google')), true);
  assert.equal(appSearchable(manifests.find(x => x.id === 'anthropic')), false, 'Claude has its own');
  const local = { provider: 'custom', custom: { baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b' } };
  const a = aiChoices(local);
  assert.equal(a.hasSearch, true);
  assert.equal(a.appSearch, true);
  assert.equal(a.search, false, 'nothing leaves this computer until the player says so');
  assert.equal(a.searchWith, 'wowhead');
  assert.equal(pickAI({ ...local, search: 'on' }).search, true);
  const cloud = aiChoices({ provider: 'custom', custom: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-5-mini' } });
  assert.equal(cloud.search, true, 'on for a service elsewhere, as an AI\'s own is');
  assert.equal(applyAI(local, { searchWith: 'brave' }).cfg.searchWith, 'brave');
  assert.equal(applyAI(local, { searchWith: 'google' }).error, 'bad_search_engine');
  assert.equal(applyAI(local, { searxng: 'http://localhost:8888/' }).cfg.searxng, 'http://localhost:8888');
  assert.equal(applyAI(local, { searxng: 'not a url' }).error, 'bad_searxng_url');
  assert.equal('searxng' in applyAI({ ...local, searxng: 'http://x' }, { searxng: '' }).cfg, false);
});

test('the server\'s own search (Unsloth Studio, issue #1): the request asks for it, no tool of the app\'s; only for Other', async () => {
  const { SERVER_SEARCH_FIELDS } = await import('../../core/ai/search/web.mjs');
  const server = createWebSearch({ engine: 'server', server: true });
  assert.equal(server.server, true);
  assert.deepEqual(server.hosts, [], 'nothing more for the app to reach');
  assert.equal(createWebSearch({ engine: 'server', server: false }).engine, 'wowhead', 'Gemini: Wowhead instead');
  const r = rig([says('Innkeeper Fizzgrimble, Gadgetzan (52, 28).')]);
  const calls = [];
  const provider = { async *stream(req) { calls.push(structuredClone(req)); yield { type: 'text', delta: 'Fizzgrimble.' }; yield { type: 'done', finish: 'stop' }; } };
  const m = customManifest(manifests.find(x => x.id === 'custom'), { baseUrl: 'http://localhost:8888/v1', model: 'unsloth/Model-GGUF' });
  const t = createTurn({ m, model: 'unsloth/Model-GGUF', provider, pack, effort: 'medium', search: true, webSearch: server });
  assert.equal((await t.turn({ chatId: 'c', text: 'Pin the innkeeper in Tanaris', history: [], game: GAME, check: false })).text, 'Fizzgrimble.');
  assert.deepEqual(calls[0].serverOptions, { ...SERVER_SEARCH_FIELDS });
  assert.equal(calls[0].tools, undefined);
  // In the request's body, as Unsloth Studio takes them.
  const body = chatRequest({ ...getManifest('custom'), baseUrl: 'http://localhost:8888/v1', limits: { maxOutputTokens: 1200 } }, { ...calls[0], system: ['S'] }).body;
  assert.equal(body.enable_tools, true);
  assert.deepEqual(body.enabled_tools, ['web_search']);
  assert.equal(body.permission_mode, 'off');
  // Search off for the turn: not asked for.
  await t.turn({ chatId: 'c', text: 'hi', history: [], game: GAME, check: false, search: false });
  assert.equal(calls[1].serverOptions, undefined);
  assert.equal(r.calls.length, 0);
});

test('Wowhead: not its "location of this NPC is unknown"; and the model told a name search can\'t say a thing isn\'t there (issue #1: "no innkeeper in Tanaris")', async () => {
  const fetch = fakeFetch({ 'suggestions-template': { results: [{ type: 1, id: 6746, name: 'Innkeeper Pala', typeName: 'NPC', pinDescription: 'Innkeeper Pala is a level 30 NPC. The location of this NPC is unknown.' }] }, tooltip: { tooltip: '' } });
  const out = await createWebSearch({ engine: 'wowhead', fetch }).search('innkeeper in Tanaris');
  assert.equal(out.results[0].snippet, 'Innkeeper Pala is a level 30 NPC.');
  const text = resultsText('innkeeper in Tanaris', out);
  assert.match(text, /never that it doesn't exist\.$/);
});
