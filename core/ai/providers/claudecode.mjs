// The Claude plan through the player's own Claude Code (manifests/claude-code.json, "process": "claude-code").
// Spellmind never signs in to Claude, never sees or keeps a Claude token: it runs the player's installed,
// unmodified `claude` binary in print mode, which uses whatever sign-in the player gave it. Anthropic's terms
// (code.claude.com/docs/en/legal-and-compliance, read 2026-12-25) bar a third-party app from offering
// Claude.ai login or handling its credentials, and don't "prevent an end user from signing in to the
// unmodified Claude Code binary with their own Claude subscription". Programmatic use (claude -p) draws on the
// plan's monthly Agent SDK credit, at API prices, not its chat limits; the result line says what it cost.
//
// One request is one `claude -p` run:
//   - the system prompt in a file (--system-prompt-file: the pack is longer than a command line may be);
//   - the chat on stdin, as one message (print mode takes no earlier assistant turns: promptText);
//   - no built-in tools (--tools ""), or only WebSearch when the turn searches; no MCP servers, no settings
//     files (so none of the player's hooks, plugins or CLAUDE.md), no slash commands, nothing saved;
//   - run in its own empty folder, so no project's CLAUDE.md is found;
//   - --output-format stream-json with partial messages: the API's own stream events, then a result line
//     with the usage, the cost and any error.
// A message that ends in a tool call (a search) is the model's preamble, never the answer: its text is
// dropped, so only the last message's text is said (each message's text is said when it ends).
//
//   findClaude({ platform, env, home, exists }) → the binary's path, or null
//   claudeArgs(manifest, req, systemFile) → argv · promptText(messages) → stdin text
//   createClaudeCodeProvider(manifest, opts) → { id, manifest, validate, testCall, stream, reach, thinking, status }
import { spawn as nodeSpawn, execFile as nodeExecFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeError, errorLogFields } from './errors.mjs';
import { effortFragment, effortLevels, nearestEffort, num } from './util.mjs';

/** A model id as the CLI takes it (a full name or an alias): it goes on the command line, so nothing else. */
export const CLI_MODEL_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
/** The levels --effort takes. */
export const CLI_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
/** Turns a searching request may take (its searches, then the answer); 1 without search. */
export const SEARCH_TURNS = 4;
const STATUS_MS = 15000;
const CWD_NAME = 'spellmind-claude';

/**
 * Where the player's Claude Code is: the PATH first, then where its installers put it (an app started from
 * the Dock or the Start menu may not have the shell's PATH). On Windows only the native claude.exe: the old
 * npm install's claude.cmd can only be run through a shell, and nothing here is.
 */
export function findClaude({ platform = process.platform, env = process.env, home = os.homedir(), exists = isFile } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const name = platform === 'win32' ? 'claude.exe' : 'claude';
  const dirs = String(env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  dirs.push(p.join(home, '.local', 'bin'), p.join(home, '.claude', 'local'));
  if (platform !== 'win32') dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  for (const d of dirs) {
    if (!p.isAbsolute(d)) continue; // a relative PATH entry would find a claude in whatever folder we're in
    const f = p.join(d, name);
    if (exists(f)) return f;
  }
  return null;
}

function isFile(f) {
  try { return fs.statSync(f).isFile(); } catch { return false; }
}

/** The command line for one request. The model and the effort are checked: they're the only words from settings. */
export function claudeArgs(manifest, req, systemFile) {
  const model = String(req.model ?? manifest.models.default);
  if (!CLI_MODEL_RE.test(model)) throw new Error('bad model id');
  const effort = effortFragment(manifest, model, req.effort)?.effort;
  const search = !!(req.webSearch && manifest.webSearch);
  const args = [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', model,
    '--system-prompt-file', systemFile,
    '--tools', search ? 'WebSearch' : '',
    '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
    '--no-session-persistence', '--permission-prompts', 'none',
    '--max-turns', String(search ? SEARCH_TURNS : 1),
  ];
  if (search) args.push('--allowedTools', 'WebSearch');
  if (CLI_EFFORTS.includes(effort)) args.push('--effort', effort);
  return args;
}

/**
 * The chat as the one message print mode takes: the last message alone, or the chat so far written out above
 * it. The system prompt is the pack's, as on every other AI.
 */
export function promptText(messages = []) {
  const msgs = messages.filter(m => m && typeof m.content === 'string' && m.content.trim());
  if (!msgs.length) return '';
  const last = msgs[msgs.length - 1];
  if (msgs.length === 1) return last.content;
  const said = msgs.slice(0, -1).map(m => `${m.role === 'assistant' ? 'You' : 'The player'}:\n${m.content}`).join('\n\n');
  return `The chat so far:\n\n${said}\n\nThe player's new message:\n${last.content}`;
}

/**
 * A reply without the "Sources:" list Claude Code's web search asks for at its end (links the game can't show,
 * one per line, or all on the "Sources:" line): its citations in the text stay, and the window names their sites
 * (link/render.mjs). A "Sources:" line with words besides its links is the answer's, and stays.
 */
export function dropSourcesList(text) {
  return String(text)
    .replace(/\n+[ \t]*(?:\*\*|__)?Sources?:?(?:\*\*|__)?:?[ \t]*\n(?:[ \t]*(?:[-*•]|\d+\.)[ \t]+[^\n]*(?:\n|$))+\s*$/i, '')
    .replace(/\n+[ \t]*(?:\*\*|__)?Sources?:?(?:\*\*|__)?:?[ \t]*(?:\[[^\]\n]*\]\([^)\s]+\)[ \t]*[,;|·]?[ \t]*)+\s*$/i, '');
}

const FINISH = { end_turn: 'stop', stop_sequence: 'stop', pause_turn: 'stop', tool_use: 'stop', max_tokens: 'length', refusal: 'refusal' };
const THINKING = new Set(['thinking', 'redacted_thinking']);
const SEARCH_TOOLS = new Set(['WebSearch', 'web_search']);
const SIGNED_OUT_RE = /not logged in|please run \/login|invalid api key|oauth token|authentication/i;

function usageOf(u = {}, costUsd) {
  const out = {
    input: num(u.input_tokens),
    output: num(u.output_tokens),
    cacheRead: num(u.cache_read_input_tokens),
    cacheWrite: num(u.cache_creation_input_tokens),
    reasoning: num(u.output_tokens_details?.thinking_tokens),
    exact: typeof costUsd === 'number' && Number.isFinite(costUsd),
  };
  if (out.exact) out.costUsd = costUsd;
  return out;
}

/**
 * The error a result line carries ({is_error: true}), as a provider error. Its words are never kept: the
 * status the API gave, a few known shapes of the CLI's own message, and a rejected rate limit seen before it.
 */
export function resultError(id, r, rejected = null, now = Date.now()) {
  const status = Number.isInteger(r?.api_error_status) ? r.api_error_status : null;
  const text = typeof r?.result === 'string' ? r.result : '';
  const mk = (kind, code, extra = {}) => makeError({ kind, provider: id, ...(status ? { status } : {}), code, ...extra });
  const limit = () => {
    const at = Number(rejected?.resetsAt) > 0 ? Number(rejected.resetsAt) * 1000 : null;
    if (at && at - now > 60 * 60 * 1000) return mk('rate_limited_daily', 'plan_limit', { resetAt: at, retryable: false });
    return mk('rate_limited', 'plan_limit', at ? { retryAfterMs: Math.max(0, at - now) } : {});
  };
  if (status === 401 || status === 403) return mk('oauth_expired', 'cli_signed_out', { retryable: false });
  if (status === 404) return mk('model_not_found', 'model_not_found', { retryable: false });
  if (status === 429 || rejected) return limit();
  if (status === 413) return mk('context_too_long', 'too_long', { retryable: false });
  if (status === 529 || (status >= 500 && status < 600)) return mk('overloaded', 'overloaded');
  if (status === 400) return mk('bad_request', 'bad_request', { retryable: false });
  if (!status && SIGNED_OUT_RE.test(text)) return mk('oauth_expired', 'cli_signed_out', { retryable: false });
  return mk('unknown', 'cli_error', { retryable: false });
}

/**
 * The stream-json lines of one run, as TurnEvents. Ends with usage then done, or an error; returns
 * {ended: true} once a result line was read.
 */
export async function* parseLines(lines, { id, now = Date.now } = {}) {
  let text = ''; // this message's text, said when it ends unless it ends in a tool call
  let stop = null;
  let thinkingIndex = null;
  let rejected = null;
  let said = false;
  for await (const raw of lines) {
    let line;
    try { line = JSON.parse(raw); } catch { continue; }
    if (!line || typeof line !== 'object') continue;
    if (line.type === 'stream_event') {
      const ev = line.event || {};
      if (ev.type === 'message_start') { text = ''; stop = null; yield { type: 'progress' }; }
      else if (ev.type === 'content_block_start') {
        const b = ev.content_block || {};
        if (THINKING.has(b.type)) { thinkingIndex = ev.index ?? -1; yield { type: 'thinking', active: true }; }
        else if (b.type === 'text') { if (b.text) text += b.text; yield { type: 'progress' }; }
        else if ((b.type === 'tool_use' || b.type === 'server_tool_use') && SEARCH_TOOLS.has(b.name)) yield { type: 'progress', searching: true };
        else yield { type: 'progress' };
      } else if (ev.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') text += ev.delta.text;
        yield { type: 'progress' };
      } else if (ev.type === 'content_block_stop') {
        if (thinkingIndex !== null && (ev.index ?? -1) === thinkingIndex) { thinkingIndex = null; yield { type: 'thinking', active: false }; }
        else yield { type: 'progress' };
      } else if (ev.type === 'message_delta') {
        if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        yield { type: 'progress' };
      } else if (ev.type === 'message_stop') {
        const reply = stop === 'tool_use' ? '' : dropSourcesList(text);
        if (reply) { said = true; yield { type: 'text', delta: reply }; }
        text = '';
      } else yield { type: 'progress' };
    } else if (line.type === 'rate_limit_event') {
      if (line.rate_limit_info?.status === 'rejected') rejected = { resetsAt: line.rate_limit_info.resetsAt };
    } else if (line.type === 'result') {
      const usage = usageOf(line.usage, line.total_cost_usd);
      if (line.is_error === true) {
        if (usage.input || usage.output) yield { type: 'usage', usage: { ...usage, partial: true } };
        yield { type: 'error', error: resultError(id, line, rejected, now()) };
        return { ended: true };
      }
      yield { type: 'usage', usage };
      // Out of turns while searching (error_max_turns): what was said, or nothing (the turn says so).
      yield { type: 'done', finish: FINISH[line.stop_reason ?? stop] ?? (said ? 'stop' : 'length') };
      return { ended: true };
    } else if (line.type === 'user' || line.type === 'assistant') yield { type: 'progress' };
    // system lines (init, status) and anything new are skipped.
  }
  return { ended: false };
}

/** What `claude auth status --json` says, cut to what the app shows: never the account's email or org. */
export function authOf(json) {
  if (!json || typeof json !== 'object') return { loggedIn: false };
  const word = (v) => (typeof v === 'string' && /^[a-z0-9_.-]{1,32}$/i.test(v) ? v : null);
  return { loggedIn: json.loggedIn === true, method: word(json.authMethod), plan: word(json.subscriptionType) };
}

export function createClaudeCodeProvider(manifest, opts = {}) {
  const {
    log = () => {},
    timeouts = {},
    onRequest = null,
    now = Date.now,
    spawn = nodeSpawn,
    execFile = nodeExecFile,
    find = () => findClaude(),
    tmpdir = os.tmpdir,
    env = process.env,
  } = opts;
  const t = { firstTokenMs: 60000, idleMs: 30000, runMs: 180000, requestMs: 30000, ...timeouts };
  const id = manifest.id;
  const missing = () => makeError({ kind: 'local_unreachable', provider: id, code: 'cli_missing', retryable: false });
  const logError = (err, model) => { log('provider.error', { provider: id, model, ...errorLogFields(err) }); return { type: 'error', error: err }; };

  // Its own empty folder, the same each run (Claude Code keys some of its data by folder).
  function workDir() {
    const d = path.join(tmpdir(), CWD_NAME);
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  // Is it installed, and signed in? → { found, loggedIn, method, plan }
  async function status({ signal } = {}) {
    const bin = find();
    if (!bin) return { found: false, loggedIn: false };
    const out = await new Promise((done) => {
      try {
        execFile(bin, ['auth', 'status', '--json'], { cwd: workDir(), timeout: STATUS_MS, windowsHide: true, signal, maxBuffer: 256 * 1024, env }, (err, stdout) => {
          // Signed out exits 1 and still prints its JSON.
          let json = null;
          try { json = JSON.parse(String(stdout || '')); } catch { /* not JSON */ }
          done(json ? authOf(json) : { loggedIn: false, error: err?.code ?? 'bad_output' });
        });
      } catch (e) { done({ loggedIn: false, error: e?.code ?? 'spawn_failed' }); }
    });
    return { found: true, ...out };
  }

  async function validate({ signal } = {}) {
    const s = await status({ signal });
    if (!s.found) { const e = missing(); logError(e); return { ok: false, error: e }; }
    if (!s.loggedIn) { const e = makeError({ kind: 'oauth_expired', provider: id, code: 'cli_signed_out', retryable: false }); logError(e); return { ok: false, error: e }; }
    return { ok: true, models: manifest.models.list.map(m => m.id), auth: { method: s.method, plan: s.plan } };
  }

  async function reach() {
    return find() ? { ok: true, status: 0 } : { ok: false, error: missing() };
  }

  async function* stream(req, { signal, onRequest: onThisRequest = null } = {}) {
    if (signal?.aborted) { yield { type: 'error', error: makeError({ kind: 'interrupted', provider: id, aborted: true, retryable: false }) }; return; }
    const bin = find();
    if (!bin) { yield logError(missing(), req.model); return; }
    let args, dir, systemFile, input;
    try {
      dir = workDir();
      systemFile = path.join(dir, `system-${process.pid}-${now()}-${Math.random().toString(36).slice(2, 8)}.md`);
      args = claudeArgs(manifest, req, systemFile);
      const system = (req.system || []).map(b => (typeof b === 'string' ? b : b?.text)).filter(Boolean).join('\n\n');
      input = promptText(req.messages);
      if (!input) throw new Error('empty prompt');
      fs.writeFileSync(systemFile, system, { mode: 0o600 });
    } catch {
      yield logError(makeError({ kind: 'unknown', provider: id, code: 'bad_request_shape', retryable: false }), req.model);
      return;
    }
    for (const hook of [onRequest, onThisRequest]) {
      if (typeof hook !== 'function') continue;
      try { hook({ method: 'RUN', url: 'claude -p', headers: {}, body: { model: req.model, effort: req.effort ?? null, search: !!req.webSearch, args: args.filter(a => a !== systemFile) } }); } catch { /* best effort */ }
    }
    const maxTokens = Number.isInteger(req.maxTokens) && req.maxTokens > 0 ? req.maxTokens : manifest.limits.maxOutputTokens;
    let child;
    let why = null;
    const timers = {};
    const stop = (reason) => { if (!why) { why = reason; try { child?.kill(); } catch { /* gone */ } } };
    const onAbort = () => stop('caller');
    try {
      child = spawn(bin, args, { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxTokens) } });
    } catch {
      try { fs.rmSync(systemFile, { force: true }); } catch { /* gone */ }
      yield logError(missing(), req.model);
      return;
    }
    let spawnError = null;
    const exited = new Promise((done) => {
      child.on('error', (e) => { spawnError = e; done(null); });
      child.on('close', (code) => done(code));
    });
    child.stderr?.resume(); // its words are never read: a full pipe would stall it
    child.stdin?.on('error', () => { /* it exited before reading: the result says why */ });
    child.stdin?.end(input);
    signal?.addEventListener('abort', onAbort, { once: true });
    timers.first = setTimeout(() => stop('first_token'), t.firstTokenMs);
    timers.run = setTimeout(() => stop('run'), t.runMs);
    let started = false, reasoning = false, reasoned = false;
    const armIdle = () => { clearTimeout(timers.idle); timers.idle = reasoning ? null : setTimeout(() => stop('idle'), t.idleMs); };
    const touch = () => { if (!started) { started = true; clearTimeout(timers.first); } armIdle(); };
    const failure = () => {
      if (why === 'caller') return makeError({ kind: 'interrupted', provider: id, aborted: true, retryable: false });
      const afterMs = why === 'first_token' ? t.firstTokenMs : why === 'idle' ? t.idleMs : t.runMs;
      return makeError({ kind: 'timeout', provider: id, phase: why, afterMs, retryable: false });
    };
    try {
      yield { type: 'start', requestId: null, rateLimit: null };
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      const it = parseLines(lines, { id, now });
      let r;
      while (!(r = await it.next()).done) {
        const ev = r.value;
        if (why) break;
        if (ev.type === 'thinking' || ev.type === 'progress') {
          if (ev.type === 'thinking') reasoning = ev.active !== false;
          touch();
          if (!reasoned && ev.type === 'thinking' && reasoning) { reasoned = true; yield { type: 'reasoning' }; }
          if (ev.searching === true) yield { type: 'progress', searching: true };
          continue;
        }
        if (ev.type === 'text') { reasoning = false; touch(); }
        if (ev.type === 'error') { yield logError(ev.error, req.model); return; }
        if (ev.type === 'usage') log('provider.usage', { provider: id, model: req.model, ...ev.usage });
        clearTimeout(timers.idle);
        yield ev;
        if (started) armIdle();
        if (ev.type === 'done') return;
      }
      if (why) { yield logError(failure(), req.model); return; }
      const code = await exited;
      if (spawnError) { yield logError(spawnError.code === 'ENOENT' ? missing() : makeError({ kind: 'unknown', provider: id, code: 'cli_spawn', retryable: false }), req.model); return; }
      yield logError(makeError({ kind: 'unknown', provider: id, code: 'cli_exit', ...(Number.isInteger(code) ? { status: code } : {}), retryable: false }), req.model);
    } catch {
      yield logError(why ? failure() : makeError({ kind: 'unknown', provider: id, code: 'cli_read', retryable: false }), req.model);
    } finally {
      for (const k of Object.keys(timers)) clearTimeout(timers[k]);
      signal?.removeEventListener('abort', onAbort);
      if (child && child.exitCode === null && !child.killed) { try { child.kill(); } catch { /* gone */ } }
      try { fs.rmSync(systemFile, { force: true }); } catch { /* gone */ }
    }
  }

  // One small request at the lowest level, as the other AIs' test is.
  async function testCall({ model, signal } = {}) {
    const m = model ?? manifest.models.default;
    const req = { model: m, system: [{ text: 'Reply with one word.' }], messages: [{ role: 'user', content: 'ping' }], maxTokens: manifest.limits.testMaxTokens, effort: nearestEffort(effortLevels(manifest, m), 'off') };
    let usage = null, finish = null;
    for await (const ev of stream(req, { signal })) {
      if (ev.type === 'error') return { ok: false, error: ev.error };
      if (ev.type === 'usage') usage = ev.usage;
      if (ev.type === 'done') finish = ev.finish;
    }
    return finish ? { ok: true, usage, finish } : { ok: false, error: makeError({ kind: 'unknown', provider: id }) };
  }

  return Object.freeze({ id, manifest, validate, testCall, stream, reach, thinking: async () => null, status });
}
