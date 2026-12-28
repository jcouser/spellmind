// Choosing the AI in the desktop app (docs/milestone-3.md): every AI the core can talk to, each set
// up its own way, and the one the link uses.
//   - The ChatGPT plan: the browser sign-in (main.mjs, core/ai/signin).
//   - The Claude plan: the player's own Claude Code (providers/claudecode.mjs), installed and signed in by
//     the player; nothing to sign in to here. Ready when `claude auth status` says signed in (checked at
//     most every CLI_CHECK_MS, or at once on recheck).
//   - Anthropic, OpenAI, xAI, Google: an API key, pasted into the window's field and sent once (reading
//     the clipboard failed for the player, 2026-11-13). Its shape tells the AI (providers/keytext.mjs); a
//     live call tests it (the models list); only then is it kept in the OS credential store.
//   - Other: any OpenAI-compatible address (OpenRouter, Groq, Ollama, LM Studio…), with a model and
//     an optional key, tested the same way.
// Nothing here logs a key; a result never carries one.
//
//   createAISetup({ manifests, keystore, signInFor, fetchFor, cliFor }) → {
//     list(cfg) → [{ id, card, maker, kind, ready, current, keyExample, keysUrl }]
//     pasteKey(cfg, text) → { ok, cfg, id, card } | { ok: false, error, detail }
//     removeKey(cfg, id) → { ok }
//     connectCustom(cfg, { baseUrl, model }, keyText|null) → { ok, cfg } | { ok: false, error, detail, models? }
//     choose(cfg, id) → { ok, cfg } | { ok: false, error }
//     recheck(cfg, id) → { ok, cfg } | { ok: false, error, detail }   (the Claude plan: look again, use it when ready)
//   }
import { createProvider, customManifest, checkCustomUrl, CUSTOM_MODEL_RE, CUSTOM_MAX_TOKENS, customMaxTokens, modelAvailable, isSignIn, isProcess, userLine } from '../ai/providers/index.mjs';
import { pasteShape } from '../ai/providers/keytext.mjs';

const kindOf = (m) => (m.custom ? 'custom' : isSignIn(m) ? 'signin' : isProcess(m) ? 'cli' : 'key');
/** How long what Claude Code said of its sign-in is trusted before asking it again. */
export const CLI_CHECK_MS = 60000;

/** The settings for a new AI: its own model and thinking unless the old ones are its too. */
function switchTo(cfg, m) {
  const next = { ...cfg, provider: m.id };
  const listed = (m.models?.list || []).some(x => x.id === next.model);
  if (!listed && !m.models?.allowAny) delete next.model;
  if (m.custom) delete next.model;
  const model = next.model || m.models?.default;
  if (next.effort && !Object.keys(m.effort?.[model] || {}).includes(next.effort)) delete next.effort;
  return next;
}

export function createAISetup({ manifests, keystore, signInFor = () => null, fetchFor = () => globalThis.fetch, cliFor = (m) => createProvider(m), now = Date.now } = {}) {
  const byId = (id) => manifests.find(m => m.id === id) || null;
  const template = manifests.find(m => m.custom === true) || null;
  const errorWords = (m, e) => { const l = userLine(e, { provider: m?.name || 'your AI', product: 'Spellmind' }); return `${l.headline} ${l.detail}`.trim(); };

  // A live check: the models list, with this key (null for a server that takes none).
  async function test(m, key) {
    const provider = createProvider(m, { getKey: async () => key, fetch: fetchFor(m) });
    return provider.validate();
  }

  // Claude Code's own word on whether it's installed and signed in, kept a minute: the window asks often.
  const cliSeen = new Map(); // id -> { at, s }
  const cliAsking = new Map(); // id -> the question in flight, shared by the window's overlapping refreshes
  async function cliStatus(m, { fresh = false } = {}) {
    const had = cliSeen.get(m.id);
    if (!fresh && had && now() - had.at < CLI_CHECK_MS) return had.s;
    if (cliAsking.has(m.id)) return cliAsking.get(m.id);
    const asking = (async () => {
      let s;
      try { s = await cliFor(m).status(); } catch { s = { found: false, loggedIn: false }; }
      cliSeen.set(m.id, { at: now(), s });
      return s;
    })().finally(() => cliAsking.delete(m.id));
    cliAsking.set(m.id, asking);
    return asking;
  }

  async function ready(m, cfg) {
    const kind = kindOf(m);
    try {
      if (kind === 'cli') return !!(await cliStatus(m)).loggedIn;
      if (kind === 'signin') { const s = signInFor(m); return s ? !!(await s.signedIn()) : false; }
      if (kind === 'custom') return !!(template && customManifest(template, cfg.custom));
      return !!(await keystore.get(m.id));
    } catch { return false; }
  }

  async function list(cfg = {}) {
    const current = cfg.provider || 'chatgpt';
    const out = [];
    for (const m of [...manifests].filter(x => !x.hidden).sort((a, b) => (a.display?.order ?? 99) - (b.display?.order ?? 99))) {
      out.push({
        id: m.id,
        card: m.display?.card || m.name,
        maker: m.display?.maker || null,
        kind: kindOf(m),
        ready: await ready(m, cfg),
        current: m.id === current,
        keyExample: m.keyExample || null,
        keysUrl: m.links?.keys || null,
        ...(kindOf(m) === 'cli' ? { cli: await (async () => { const c = await cliStatus(m); return { found: !!c.found, plan: c.plan || null, method: c.method || null }; })() } : {}),
        ...(m.custom && cfg.custom ? { custom: { baseUrl: cfg.custom.baseUrl, model: cfg.custom.model, ...(cfg.custom.keyHost ? { keyHost: cfg.custom.keyHost } : {}), ...(customMaxTokens(cfg.custom.maxTokens) ? { maxTokens: cfg.custom.maxTokens } : {}) } } : {}),
      });
    }
    return out;
  }

  async function pasteKey(cfg = {}, text) {
    const shape = pasteShape(text, manifests);
    if (!shape.key) {
      const detail = {
        clipboard_empty: 'The box is empty. Paste your API key in it first.',
        not_a_key: 'That isn\'t an API key. Copy the key itself from your AI\'s site and paste it in the box.',
        subscription_token: 'That\'s a Claude sign-in token, which other apps can\'t use. Make an API key on Claude\'s console, or pick Claude plan to use your plan through Claude Code.',
        admin_key: 'That\'s an admin key, which can\'t send messages. Make a regular API key.',
        custom_key: 'That\'s an OpenRouter key: set it up under Other, with OpenRouter\'s address.',
      }[shape.reason] || 'That key isn\'t one Spellmind recognises.';
      return { ok: false, error: shape.reason || 'not_a_key', detail };
    }
    const m = byId(shape.id);
    if (!m || m.hidden) return { ok: false, error: 'unknown_ai', detail: 'That key is for an AI Spellmind doesn\'t offer.' };
    const v = await test(m, shape.key);
    if (!v.ok) return { ok: false, error: v.error?.kind || 'failed', detail: errorWords(m, v.error) };
    await keystore.set(m.id, shape.key);
    // The default model, if this key can use it; else the first listed one it can (the audit: a model
    // retired since the list was written answered every message with "This model was retired").
    const next = switchTo(cfg, m);
    const usable = (id) => !v.models?.length || modelAvailable(id, v.models);
    const model = next.model || m.models.default;
    if (!usable(model)) {
      const alt = m.models.list.find(x => !x.retiresAfter && usable(x.id));
      if (alt) next.model = alt.id;
    }
    return { ok: true, cfg: next, id: m.id, card: m.display?.card || m.name };
  }

  async function removeKey(cfg, id) {
    const m = byId(id);
    if (!m || kindOf(m) !== 'key') return { ok: false, error: 'not_a_key_ai' };
    await keystore.delete(id);
    return { ok: true };
  }

  async function connectCustom(cfg = {}, { baseUrl, model, maxTokens } = {}, keyText = null) {
    if (!template) return { ok: false, error: 'unsupported' };
    const c = checkCustomUrl(baseUrl);
    if (!c.ok) {
      const detail = {
        empty: 'Type the service\'s address (its base URL).',
        too_long: 'That address is too long.',
        bad_url: 'That isn\'t a web address.',
        not_http: 'The address starts with https:// (or http:// for this computer).',
        https_required: 'Use https:// for a service on the internet; http:// is only for this computer or your home network.',
        credentials: 'Leave the user name and password out of the address: paste the key instead.',
        query: 'Leave anything after ? or # out of the address.',
      }[c.error];
      return { ok: false, error: c.error, detail };
    }
    const id = typeof model === 'string' ? model.trim() : '';
    if (!CUSTOM_MODEL_RE.test(id)) return { ok: false, error: 'bad_model', detail: 'Type the model\'s name as the service writes it (like llama3.3 or openai/gpt-oss-120b).' };
    // Max tokens: empty for the usual 1,200.
    const room = maxTokens == null || String(maxTokens).trim() === '' ? null : customMaxTokens(maxTokens);
    if (maxTokens != null && String(maxTokens).trim() !== '' && !room) return { ok: false, error: 'bad_max_tokens', detail: `Max tokens: a whole number from ${CUSTOM_MAX_TOKENS.min} to ${CUSTOM_MAX_TOKENS.max.toLocaleString('en-US')}, or empty for 1,200.` };
    const m = customManifest(template, { baseUrl: c.baseUrl, model: id, ...(room ? { maxTokens: room } : {}) });
    if (!m) return { ok: false, error: 'bad_settings', detail: 'Those settings didn\'t make a working connection.' };
    // An optional key, from the window's field: any key-looking text (services' keys have many shapes).
    let key = null;
    if (keyText != null) {
      key = String(keyText).trim();
      if (!key || key.length > 512 || /\s/.test(key)) return { ok: false, error: 'not_a_key', detail: 'That isn\'t a key (no spaces, at most 512 characters). Paste it again, or connect without one.' };
    }
    const v = await test(m, key);
    if (!v.ok) return { ok: false, error: v.error?.kind || 'failed', detail: errorWords(m, v.error) };
    // The model has to be one the service lists (when it lists any).
    if (v.models.length && !modelAvailable(id, v.models)) {
      // Only names shaped like model names, as the service sends them (the security review: any text, any length).
      const names = v.models.filter(x => typeof x === 'string' && CUSTOM_MODEL_RE.test(x));
      return { ok: false, error: 'model_not_found', detail: `The service doesn't list ${id}. It has: ${names.slice(0, 8).join(', ') || 'no models Spellmind can name'}${names.length > 8 ? '…' : ''}`, models: names.slice(0, 50) };
    }
    // The key belongs to the address it was given for (the security review: kept under "custom" alone,
    // it went to the next address typed in, in the clear over a home network's http). A new key is kept
    // with its host; a new host without one drops the old key.
    const oldHost = (() => { try { return cfg.custom?.baseUrl ? new URL(cfg.custom.baseUrl).host : null; } catch { return null; } })();
    const newHost = new URL(c.baseUrl).host;
    let keyHost = cfg.custom?.keyHost || null;
    if (key) { await keystore.set(m.id, key); keyHost = newHost; }
    else if (oldHost !== newHost || keyHost !== newHost) { await keystore.delete(m.id); keyHost = null; }
    return { ok: true, cfg: switchTo({ ...cfg, custom: { baseUrl: c.baseUrl, model: id, ...(keyHost ? { keyHost } : {}), ...(room ? { maxTokens: room } : {}) } }, m) };
  }

  // Other, undone: its key gone, its address and model forgotten; the ChatGPT plan answers if Other did.
  async function disconnectCustom(cfg = {}) {
    await keystore.delete('custom');
    const next = { ...cfg };
    delete next.custom;
    if (next.provider === 'custom') { next.provider = 'chatgpt'; delete next.model; }
    return { ok: true, cfg: next };
  }

  async function choose(cfg = {}, id) {
    const m = byId(id);
    if (!m || m.hidden) return { ok: false, error: 'unknown_ai' };
    if (!(await ready(m, cfg))) return { ok: false, error: 'not_ready' };
    return { ok: true, cfg: switchTo(cfg, m.custom ? customManifest(template, cfg.custom) : m) };
  }

  // The Claude plan: ask Claude Code again (the player just installed it or signed in), and use it when it's ready.
  async function recheck(cfg = {}, id) {
    const m = byId(id);
    if (!m || m.hidden || kindOf(m) !== 'cli') return { ok: false, error: 'unknown_ai' };
    const s = await cliStatus(m, { fresh: true });
    if (!s.found) return { ok: false, error: 'cli_missing', detail: `${m.name} isn't installed on this computer, or Spellmind can't find it. Install it, then click Check again.` };
    if (!s.loggedIn) return { ok: false, error: 'cli_signed_out', detail: `${m.name} is installed but not signed in. Run claude in a terminal, sign in with your Claude plan, then click Check again.` };
    return { ok: true, cfg: switchTo(cfg, m), plan: s.plan || null };
  }

  return { list, pasteKey, removeKey, connectCustom, disconnectCustom, choose, recheck };
}
