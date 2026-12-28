// The Claude plan through the player's own Claude Code (core/ai/providers/claudecode.mjs): where the binary
// is found, the command line it gets (no tools but web search, no settings, no MCP, nothing saved), the chat
// on stdin, the stream-json lines read back as turn events, and its errors in the player's words. A stand-in
// child process plays Claude Code; nothing here runs the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { findClaude, claudeArgs, promptText, createClaudeCodeProvider, authOf, resultError, dropSourcesList, SEARCH_TURNS } from '../../core/ai/providers/claudecode.mjs';
import { getManifest, createProvider, userLine, validateManifest } from '../../core/ai/providers/index.mjs';
import { createAISetup } from '../../core/app/ai.mjs';

const M = getManifest('claude-code');
const AT = '@';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cc-test-'));

// A stand-in Claude Code: records what it was given, then prints `lines` (objects) and exits.
function fakeSpawn(lines, { code = 0, hold = false } = {}) {
  const runs = [];
  const spawn = (bin, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.exitCode = null;
    child.killed = false;
    const run = { bin, args, opts, stdin: '', system: null, child };
    const sysAt = args.indexOf('--system-prompt-file');
    run.system = sysAt >= 0 ? fs.readFileSync(args[sysAt + 1], 'utf8') : null;
    run.systemFile = sysAt >= 0 ? args[sysAt + 1] : null;
    runs.push(run);
    const finish = (c) => { if (child.exitCode !== null) return; child.exitCode = c; child.stdout.end(); child.emit('close', c); };
    child.kill = () => { child.killed = true; finish(null); return true; };
    child.stdin.on('data', (d) => { run.stdin += d; });
    child.stdin.on('end', () => {
      setImmediate(() => {
        for (const l of lines) child.stdout.write(JSON.stringify(l) + '\n');
        if (!hold) setImmediate(() => finish(code));
      });
    });
    return child;
  };
  return { spawn, runs };
}

const ev = (event) => ({ type: 'stream_event', event });
const message = (text, stop = 'end_turn', extra = []) => [
  ev({ type: 'message_start', message: { usage: { input_tokens: 5 } } }),
  ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  ...text.match(/.{1,6}/gs).map(t => ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
  ev({ type: 'content_block_stop', index: 0 }),
  ...extra,
  ev({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 9 } }),
  ev({ type: 'message_stop' }),
];
const result = (fields = {}) => ({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', total_cost_usd: 0.0123, usage: { input_tokens: 5, output_tokens: 9, cache_read_input_tokens: 700, cache_creation_input_tokens: 40, output_tokens_details: { thinking_tokens: 3 } }, ...fields });
const init = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-6', apiKeySource: 'none' };

const provider = (spawn, extra = {}) => createClaudeCodeProvider(M, { spawn, find: () => '/fake/claude', tmpdir: () => tmp, ...extra });
async function collect(it) { const out = []; for await (const e of it) out.push(e); return out; }
const req = (over = {}) => ({ model: 'claude-sonnet-5-6', effort: 'medium', system: [{ text: 'You are Spellmind.', cache: true }, { text: 'Game data.' }], messages: [{ role: 'user', content: 'Where is the Wailing Caverns?' }], maxTokens: 3000, ...over });

test('the manifest: a program on this computer, no address, hosts, key or paths; the Claude plan card after Claude; links to install and the plan', () => {
  assert.deepEqual(validateManifest(M), []);
  assert.equal(M.process, 'claude-code');
  assert.equal(M.baseUrl, null);
  assert.deepEqual(M.hosts, []);
  assert.equal(M.auth, null);
  assert.equal(M.display.card, 'Claude plan');
  assert.equal(M.priceSource, 'response');
  assert.match(M.links.install, /^https:\/\/code\.claude\.com\//);
  assert.match(M.terms.playerNotes.join(' '), /Agent SDK credit/);
  // A process manifest that names an address or a key is refused.
  assert.ok(validateManifest({ ...structuredClone(M), baseUrl: 'https://api.anthropic.com', hosts: ['api.anthropic.com'] }).length > 0);
  assert.ok(validateManifest({ ...structuredClone(M), auth: { header: 'authorization', scheme: 'Bearer' } }).length > 0);
  assert.ok(validateManifest({ ...structuredClone(M), process: 'something-else', adapter: 'something-else' }).length > 0);
});

test('findClaude: the PATH first, then where its installers put it; on Windows the native claude.exe only, never claude.cmd; never a relative PATH entry', () => {
  const have = (set) => (f) => set.has(f);
  assert.equal(findClaude({ platform: 'linux', env: { PATH: '/usr/bin:/home/me/bin' }, home: '/home/me', exists: have(new Set(['/home/me/bin/claude'])) }), '/home/me/bin/claude');
  assert.equal(findClaude({ platform: 'darwin', env: { PATH: '/usr/bin' }, home: '/Users/me', exists: have(new Set(['/Users/me/.local/bin/claude'])) }), '/Users/me/.local/bin/claude', 'an app from the Dock has no shell PATH');
  assert.equal(findClaude({ platform: 'darwin', env: { PATH: '' }, home: '/Users/me', exists: have(new Set(['/opt/homebrew/bin/claude'])) }), '/opt/homebrew/bin/claude');
  const win = { platform: 'win32', home: 'C:\\Users\\me' };
  assert.equal(findClaude({ ...win, env: { Path: 'C:\\npm;C:\\tools' }, exists: have(new Set(['C:\\npm\\claude.cmd', 'C:\\tools\\claude.exe'])) }), 'C:\\tools\\claude.exe');
  assert.equal(findClaude({ ...win, env: { Path: 'C:\\npm' }, exists: have(new Set(['C:\\npm\\claude.cmd'])) }), null, 'the npm shim alone: not found');
  assert.equal(findClaude({ ...win, env: { PATH: '' }, exists: have(new Set(['C:\\Users\\me\\.local\\bin\\claude.exe'])) }), 'C:\\Users\\me\\.local\\bin\\claude.exe');
  assert.equal(findClaude({ platform: 'linux', env: { PATH: '.:bin' }, home: '/h', exists: () => false }), null);
  assert.equal(findClaude({ platform: 'linux', env: { PATH: '.' }, home: '/h', exists: (f) => f === 'claude' || f === './claude' }), null, 'a claude in the current folder is never run');
});

test('the command line: print mode, stream-json with partial messages, no tools, no MCP, no settings files, no slash commands, nothing saved, one turn; the model and effort checked', () => {
  const a = claudeArgs(M, req(), '/tmp/sys.md');
  const after = (flag) => a[a.indexOf(flag) + 1];
  assert.equal(a[0], '-p');
  assert.equal(after('--output-format'), 'stream-json');
  assert.ok(a.includes('--include-partial-messages') && a.includes('--verbose'));
  assert.equal(after('--model'), 'claude-sonnet-5-6');
  assert.equal(after('--system-prompt-file'), '/tmp/sys.md');
  assert.equal(after('--tools'), '', 'no built-in tools');
  assert.equal(after('--setting-sources'), '', 'none of the player\'s hooks, plugins or CLAUDE.md');
  for (const f of ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(a.includes(f), f);
  assert.equal(after('--permission-prompts'), 'none');
  assert.equal(after('--max-turns'), '1');
  assert.equal(after('--effort'), 'medium');
  assert.ok(!a.includes('--allowedTools'));
  // Search: only WebSearch, allowed, and turns for it.
  const s = claudeArgs(M, req({ webSearch: true, effort: 'high' }), '/tmp/sys.md');
  assert.equal(s[s.indexOf('--tools') + 1], 'WebSearch');
  assert.equal(s[s.indexOf('--allowedTools') + 1], 'WebSearch');
  assert.equal(s[s.indexOf('--max-turns') + 1], String(SEARCH_TURNS));
  assert.equal(s[s.indexOf('--effort') + 1], 'high');
  // A level the model hasn't sends none; a model id that isn't one never reaches the command line.
  assert.ok(!claudeArgs(M, req({ effort: 'off' }), '/x').includes('--effort'));
  assert.throws(() => claudeArgs(M, req({ model: 'sonnet; rm -rf /' }), '/x'));
  assert.throws(() => claudeArgs(M, req({ model: '--dangerously-skip-permissions' }), '/x'));
});

test('the chat on stdin: the message alone, or the chat so far written out above the new one', () => {
  assert.equal(promptText([{ role: 'user', content: 'Hi' }]), 'Hi');
  const t = promptText([{ role: 'user', content: 'Where is Thrall?' }, { role: 'assistant', content: 'In Orgrimmar.' }, { role: 'user', content: 'And Jaina?' }]);
  assert.match(t, /^The chat so far:/);
  assert.ok(t.indexOf('The player:\nWhere is Thrall?') < t.indexOf('You:\nIn Orgrimmar.'));
  assert.match(t, /The player's new message:\nAnd Jaina\?$/);
  assert.equal(promptText([]), '');
});

test('a reply: the system prompt in a file (removed after), the chat on stdin, the reply\'s text, its usage with the cost Claude Code gave, done', async () => {
  const { spawn, runs } = fakeSpawn([init, ...message('Wailing Caverns is in the Barrens.'), result()]);
  const p = provider(spawn);
  const out = await collect(p.stream(req()));
  const run = runs[0];
  assert.equal(run.bin, '/fake/claude');
  assert.equal(run.system, 'You are Spellmind.\n\nGame data.');
  assert.equal(fs.existsSync(run.systemFile), false, 'the system prompt file is gone');
  assert.equal(run.stdin, 'Where is the Wailing Caverns?');
  assert.equal(run.opts.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '3000');
  assert.equal(run.opts.cwd, path.join(tmp, 'spellmind-claude'), 'its own empty folder');
  assert.deepEqual(out.filter(e => e.type === 'text').map(e => e.delta), ['Wailing Caverns is in the Barrens.']);
  const usage = out.find(e => e.type === 'usage').usage;
  assert.deepEqual(usage, { input: 5, output: 9, cacheRead: 700, cacheWrite: 40, reasoning: 3, exact: true, costUsd: 0.0123 });
  assert.deepEqual(out.at(-1), { type: 'done', finish: 'stop' });
  assert.equal(out[0].type, 'start');
});

test('a search: the message that ends in the search is preamble and never said; the search is said as progress; the answer after it is the reply', async () => {
  const tool = [
    ev({ type: 'content_block_start', index: 1, content_block: { type: 'server_tool_use', name: 'web_search' } }),
    ev({ type: 'content_block_stop', index: 1 }),
  ];
  const { spawn, runs } = fakeSpawn([init, ...message('Let me look that up.', 'tool_use', tool), { type: 'user', message: {} }, ...message('Grimtotem Post, per Wowhead.'), result()]);
  const out = await collect(provider(spawn).stream(req({ webSearch: true })));
  assert.deepEqual(out.filter(e => e.type === 'text').map(e => e.delta), ['Grimtotem Post, per Wowhead.']);
  assert.ok(out.some(e => e.type === 'progress' && e.searching), 'the search shows');
  assert.ok(runs[0].args.includes('WebSearch'));
});

test('the "Sources:" list web search adds at the end goes; citations in the text and lists that are the answer stay', async () => {
  const list = 'Level 15 to 25, per [Wowhead](https://www.wowhead.com/x).\n\nSources:\n- [Wowhead: quests](https://www.wowhead.com/x)\n- [Icy Veins](https://www.icy-veins.com/y)\n';
  assert.equal(dropSourcesList(list), 'Level 15 to 25, per [Wowhead](https://www.wowhead.com/x).');
  assert.equal(dropSourcesList('Answer.\n\n**Sources:**\n1. [A](https://a.com)'), 'Answer.');
  const steps = 'Do these:\n- Kill 10 boars\n- Return to Gornek';
  assert.equal(dropSourcesList(steps), steps);
  assert.equal(dropSourcesList('Sources: the Barrens questgivers.'), 'Sources: the Barrens questgivers.');
  // The one-line form a real run gave (claude 2.1.357, 2026-12-28).
  assert.equal(dropSourcesList('**Helping Hands** is a level 39 quest.\n\nSources: [Helping Hands](https://warcraft.wiki.gg/wiki/Helping_Hands)'), '**Helping Hands** is a level 39 quest.');
  assert.equal(dropSourcesList('Answer.\n**Sources:** [A](https://a.com), [B](https://b.com)\n'), 'Answer.');
  assert.equal(dropSourcesList('Ask Ryback.\nSources: [A](https://a.com) and the old guide'), 'Ask Ryback.\nSources: [A](https://a.com) and the old guide');
  const { spawn } = fakeSpawn([...message(list), result()]);
  const out = await collect(provider(spawn).stream(req({ webSearch: true })));
  assert.deepEqual(out.filter(e => e.type === 'text').map(e => e.delta), ['Level 15 to 25, per [Wowhead](https://www.wowhead.com/x).']);
});

test('thinking keeps the turn alive and says so once', async () => {
  const think = [
    ev({ type: 'message_start', message: {} }),
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }),
    ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } }),
    ev({ type: 'content_block_stop', index: 0 }),
    ev({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: 'Yes.' } }),
    ev({ type: 'content_block_stop', index: 1 }),
    ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
    ev({ type: 'message_stop' }),
  ];
  const { spawn } = fakeSpawn([...think, result()]);
  const out = await collect(provider(spawn).stream(req()));
  assert.equal(out.filter(e => e.type === 'reasoning').length, 1);
  assert.deepEqual(out.filter(e => e.type === 'text').map(e => e.delta), ['Yes.']);
});

test('signed out: Claude Code\'s own "Not logged in" is never said as the reply; the player is told to sign in to it', async () => {
  const { spawn } = fakeSpawn([
    { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } },
    result({ is_error: true, api_error_status: null, total_cost_usd: 0, usage: {}, result: 'Not logged in · Please run /login', stop_reason: 'stop_sequence' }),
  ], { code: 1 });
  const logs = [];
  const out = await collect(provider(spawn, { log: (k, d) => logs.push([k, d]) }).stream(req()));
  assert.equal(out.filter(e => e.type === 'text').length, 0);
  const err = out.at(-1).error;
  assert.equal(err.kind, 'oauth_expired');
  assert.equal(err.code, 'cli_signed_out');
  const l = userLine(err, { provider: 'Claude Code' });
  assert.equal(l.headline, 'Claude Code isn\'t signed in.');
  assert.match(l.detail, /Run claude in a terminal/);
  // The log has the kind and code, never the CLI's words.
  assert.doesNotMatch(JSON.stringify(logs), /Not logged in/);
});

test('its errors by the API\'s status: a model not on the plan, busy, too long, a bad request', () => {
  const kind = (status) => resultError('claude-code', { is_error: true, api_error_status: status, result: 'x' }).kind;
  assert.equal(kind(404), 'model_not_found');
  assert.equal(kind(529), 'overloaded');
  assert.equal(kind(500), 'overloaded');
  assert.equal(kind(413), 'context_too_long');
  assert.equal(kind(400), 'bad_request');
  assert.equal(kind(401), 'oauth_expired');
  assert.equal(resultError('claude-code', { is_error: true, api_error_status: null, result: 'something new' }).code, 'cli_error');
});

test('the plan\'s limit or its Agent SDK credit used up (a rejected rate limit): when it renews, extra usage, another AI', async () => {
  const now = Date.UTC(2026, 11, 25, 12);
  const resetsAt = Math.floor(now / 1000) + 6 * 24 * 3600;
  const { spawn } = fakeSpawn([
    { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } },
    result({ is_error: true, api_error_status: 429, result: 'limit', usage: {} }),
  ], { code: 1 });
  const out = await collect(provider(spawn, { now: () => now }).stream(req()));
  const err = out.at(-1).error;
  assert.equal(err.kind, 'rate_limited_daily');
  assert.equal(err.code, 'plan_limit');
  assert.equal(err.resetAt, resetsAt * 1000);
  const l = userLine(err, { provider: 'Claude Code', now, timeZone: 'UTC' });
  assert.match(l.headline, /Claude plan's limit for Claude Code is used up/);
  assert.match(l.detail, /extra usage/);
  assert.ok(l.alt, 'another AI one click away');
  // A short wait is a slow-down, retried.
  const soon = resultError('claude-code', { is_error: true, api_error_status: 429 }, { resetsAt: Math.floor(now / 1000) + 30 }, now);
  assert.equal(soon.kind, 'rate_limited');
  assert.equal(soon.retryAfterMs, 30000);
});

test('not installed: found nowhere, or gone when run; it says to install it or pick another AI', async () => {
  const p = createClaudeCodeProvider(M, { find: () => null, tmpdir: () => tmp });
  const out = await collect(p.stream(req()));
  assert.equal(out.at(-1).error.code, 'cli_missing');
  const l = userLine(out.at(-1).error, { provider: 'Claude Code' });
  assert.equal(l.headline, 'Claude Code isn\'t installed on this computer.');
  assert.equal((await p.reach()).ok, false);
  assert.equal((await p.validate()).error.code, 'cli_missing');
  // The binary vanished between finding and running it.
  const gone = createClaudeCodeProvider(M, { find: () => '/fake/claude', tmpdir: () => tmp, spawn: () => {
    const c = new EventEmitter(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.stdin = new PassThrough(); c.exitCode = null; c.kill = () => {};
    setImmediate(() => { c.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })); c.stdout.end(); });
    return c;
  } });
  assert.equal((await collect(gone.stream(req()))).at(-1).error.code, 'cli_missing');
});

test('it stops without a result line: an error, never a silent empty reply', async () => {
  const { spawn } = fakeSpawn([init, ...message('Half an ans', 'end_turn').slice(0, 4)], { code: 3 });
  const out = await collect(provider(spawn).stream(req()));
  const err = out.at(-1).error;
  assert.equal(err.kind, 'unknown');
  assert.equal(err.code, 'cli_exit');
  assert.equal(err.status, 3);
});

test('stopped by the player, or silent too long: Claude Code is ended and the turn says why', async () => {
  const { spawn, runs } = fakeSpawn([init, ev({ type: 'message_start', message: {} })], { hold: true });
  const ctl = new AbortController();
  const p = provider(spawn);
  const seen = [];
  for await (const e of p.stream(req(), { signal: ctl.signal })) { seen.push(e); if (e.type === 'start') setTimeout(() => ctl.abort(), 20); }
  assert.equal(seen.at(-1).error.kind, 'interrupted');
  assert.equal(runs[0].child.killed, true);
  // The idle timer.
  const slow = fakeSpawn([init, ev({ type: 'message_start', message: {} })], { hold: true });
  const out = await collect(provider(slow.spawn, { timeouts: { idleMs: 50 } }).stream(req()));
  assert.equal(out.at(-1).error.kind, 'timeout');
  assert.equal(out.at(-1).error.phase, 'idle');
  assert.equal(slow.runs[0].child.killed, true);
});

test('signed in or not, from claude auth status: only signed-in, the method and the plan are kept, never the account\'s email or organization', async () => {
  assert.deepEqual(authOf({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: `me${AT}example.com`, orgName: 'Mine', orgId: 'abc' }), { loggedIn: true, method: 'claude.ai', plan: 'max' });
  assert.deepEqual(authOf({ loggedIn: false, authMethod: 'none' }), { loggedIn: false, method: 'none', plan: null });
  assert.deepEqual(authOf(null), { loggedIn: false });
  const calls = [];
  const execFile = (json, code = 0) => (bin, args, opts, cb) => { calls.push({ bin, args, opts }); setImmediate(() => cb(code ? Object.assign(new Error('exit'), { code }) : null, JSON.stringify(json), '')); };
  const signedIn = createClaudeCodeProvider(M, { find: () => '/fake/claude', tmpdir: () => tmp, execFile: execFile({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro', email: `me${AT}example.com` }) });
  const s = await signedIn.status();
  assert.deepEqual(s, { found: true, loggedIn: true, method: 'claude.ai', plan: 'pro' });
  assert.deepEqual(calls[0].args, ['auth', 'status', '--json']);
  const v = await signedIn.validate();
  assert.equal(v.ok, true);
  assert.deepEqual(v.models, M.models.list.map(m => m.id));
  // Signed out exits 1 with its JSON still printed.
  const out = createClaudeCodeProvider(M, { find: () => '/fake/claude', tmpdir: () => tmp, execFile: execFile({ loggedIn: false, authMethod: 'none' }, 1) });
  assert.equal((await out.status()).loggedIn, false);
  assert.equal((await out.validate()).error.code, 'cli_signed_out');
});

test('createProvider hands a process manifest to Claude Code\'s provider, with the usual timers', async () => {
  const { spawn } = fakeSpawn([...message('Hi.'), result()]);
  const p = createProvider(M, { spawn, find: () => '/fake/claude', tmpdir: () => tmp, getKey: async () => { throw new Error('never asked for a key'); } });
  assert.equal(typeof p.status, 'function');
  const out = await collect(p.stream(req()));
  assert.equal(out.at(-1).type, 'done');
});

test('the window\'s setup: the Claude plan card is Claude Code\'s, ready when it says signed in (asked again at most a minute later), never a key; Check again uses it once it\'s ready', async () => {
  const { loadManifests } = await import('../../core/ai/providers/index.mjs');
  let said = { found: false, loggedIn: false };
  let asked = 0;
  let clock = 1000;
  const setup = createAISetup({ manifests: loadManifests(), keystore: { get: async () => null, set: async () => {}, delete: async () => {} }, cliFor: () => ({ status: async () => { asked++; return said; } }), now: () => clock });
  let card = (await setup.list({})).find(x => x.id === 'claude-code');
  assert.equal(card.kind, 'cli');
  assert.equal(card.ready, false);
  assert.deepEqual(card.cli, { found: false, plan: null, method: null });
  assert.equal((await setup.choose({}, 'claude-code')).error, 'not_ready');
  let r = await setup.recheck({}, 'claude-code');
  assert.equal(r.error, 'cli_missing');
  said = { found: true, loggedIn: false };
  r = await setup.recheck({}, 'claude-code');
  assert.equal(r.error, 'cli_signed_out');
  assert.match(r.detail, /sign in with your Claude plan/);
  said = { found: true, loggedIn: true, plan: 'max', method: 'claude.ai' };
  r = await setup.recheck({ provider: 'chatgpt', model: 'gpt-6-luna' }, 'claude-code');
  assert.equal(r.ok, true);
  assert.equal(r.cfg.provider, 'claude-code');
  assert.equal(r.cfg.model, undefined, 'another AI\'s model isn\'t kept');
  assert.equal(r.plan, 'max');
  // Kept a minute: the window asks often.
  const n = asked;
  card = (await setup.list({ provider: 'claude-code' })).find(x => x.id === 'claude-code');
  assert.equal(card.ready, true);
  assert.equal(card.current, true);
  assert.equal(asked, n);
  clock += 61000;
  await setup.list({});
  assert.ok(asked > n, 'asked again after a minute');
  assert.equal((await setup.removeKey({}, 'claude-code')).ok, false, 'no key to remove');
  assert.equal((await setup.recheck({}, 'anthropic')).error, 'unknown_ai');
});
