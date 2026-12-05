// The desktop app's AI settings (docs/milestone-3.md): what the window offers, and a change checked
// before it's saved to config.json. The game's chat window starts from these and can still pick its
// own thinking level and search for a question.
//
//   aiChoices(cfg) → { provider, name, models: [{ id, label }], model, efforts, effort, hasSearch, search,
//                      appSearch, searchWith, searxng, local }
// appSearch: the search is the app's own (core/ai/search/web.mjs), so the window offers where it
// searches: Wowhead, Brave (a key) or the player's SearXNG (its address).
//   applyAI(cfg, change) → { ok, cfg } | { ok: false, error }
import { loadManifests, effortLevels } from '../ai/providers/index.mjs';
import { pickAI, searchEngine } from './runner.mjs';
import { ENGINES, checkSearxngUrl } from '../ai/search/web.mjs';

export function aiChoices(cfg = {}, manifests = loadManifests()) {
  const p = pickAI(cfg, {}, manifests);
  if (p.error) return { error: p.error };
  const { m, model, effort, search, appSearch } = p;
  return {
    provider: m.id,
    name: m.name,
    card: m.display?.card || m.name,
    signIn: typeof m.auth?.signIn === 'string',
    models: m.models.list.map(x => ({ id: x.id, label: x.label || x.id })),
    model,
    efforts: effortLevels(m, model),
    effort,
    hasSearch: !!m.webSearch || appSearch,
    search,
    appSearch,
    searchWith: searchEngine(cfg),
    searxng: typeof cfg.searxng === 'string' ? cfg.searxng : null,
    local: !!m.local,
    custom: m.custom === true,
  };
}

export function applyAI(cfg = {}, change = {}, manifests = loadManifests()) {
  const now = aiChoices(cfg, manifests);
  if (now.error) return { ok: false, error: now.error };
  const next = { ...cfg };
  if (change.model !== undefined) {
    if (!now.models.some(x => x.id === change.model)) return { ok: false, error: 'unknown_model' };
    next.model = change.model;
  }
  if (change.effort !== undefined) {
    // The effort is checked against the model it will run with (a changed one too).
    const efforts = aiChoices(next, manifests).efforts;
    if (!efforts.includes(change.effort)) return { ok: false, error: 'unknown_effort' };
    next.effort = change.effort;
  } else if (next.effort && !aiChoices(next, manifests).efforts.includes(next.effort)) {
    delete next.effort; // the new model hasn't the old level: its default
  }
  if (change.search !== undefined) {
    if (typeof change.search !== 'boolean') return { ok: false, error: 'bad_search' };
    next.search = change.search ? 'on' : 'off';
  }
  // Where the app's search goes (any AI's settings keep it, for when one without its own is picked).
  if (change.searchWith !== undefined) {
    if (!ENGINES.includes(change.searchWith)) return { ok: false, error: 'bad_search_engine' };
    next.searchWith = change.searchWith;
  }
  if (change.searxng !== undefined) {
    if (change.searxng === null || change.searxng === '') delete next.searxng;
    else {
      const c = checkSearxngUrl(change.searxng);
      if (!c.ok) return { ok: false, error: 'bad_searxng_url' };
      next.searxng = c.base;
    }
  }
  return { ok: true, cfg: next };
}

// Which auction house's prices (core/market/market.mjs): 'auto' (find the player's own), 'all' (the
// region's pool), a house's key, or 'off'. → { ok, cfg } | { ok: false, error }
export function applyAuctionHouse(cfg = {}, house) {
  const ok = house === 'auto' || house === 'all' || house === 'off' || (Number.isInteger(house) && house > 0 && house < 1e6);
  if (!ok) return { ok: false, error: 'bad_house' };
  const next = { ...cfg };
  if (house === 'auto') delete next.ahHouse; else next.ahHouse = house;
  return { ok: true, cfg: next };
}
export const auctionHouse = (cfg = {}) => (cfg.ahHouse === undefined ? 'auto' : cfg.ahHouse);
