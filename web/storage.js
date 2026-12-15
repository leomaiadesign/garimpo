import {
  SEED_HISTORY,
  SEED_AI_USAGE,
} from './seed-data.js';

const KEYS = {
  seeded: 'garimpo:v1:seeded',
  config: 'garimpo:v1:config',
  history: 'garimpo:v1:history',
  profileArtists: 'garimpo:v1:profile-artists',
  aiUsage: 'garimpo:v1:ai-usage',
  impressions: 'garimpo:v1:impressions',
  cache: 'garimpo:v1:cache',
};

export const DEFAULT_MAX_DAILY_APPEARANCES = 5;

function readStorage(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Migrate Leo's CLI history & AI token counters into browser localStorage on first visit.
 */
export function ensureSeeded() {
  try {
    if (window.localStorage.getItem(KEYS.seeded) === '1') return;

    if (!window.localStorage.getItem(KEYS.history) && SEED_HISTORY?.items) {
      writeStorage(KEYS.history, { items: { ...SEED_HISTORY.items } });
    }
    if (!window.localStorage.getItem(KEYS.aiUsage) && SEED_AI_USAGE) {
      writeStorage(KEYS.aiUsage, { ...SEED_AI_USAGE });
    }
    if (!window.localStorage.getItem(KEYS.config)) {
      writeStorage(KEYS.config, {
        musicApp: '',
        preferLocalApp: true,
        aiProvider: 'gemini',
        geminiApiKey: '',
        groqApiKey: '',
        aiAutoLore: false,
      });
    }
    window.localStorage.setItem(KEYS.seeded, '1');
  } catch {
    // Ignore storage access errors in restricted private browsing modes
  }
}

// --- Config ---

export function loadWebConfig() {
  ensureSeeded();
  const saved = readStorage(KEYS.config, {});
  const preferLocalApp =
    typeof saved.preferLocalApp === 'boolean'
      ? saved.preferLocalApp
      : typeof saved.preferSpotifyApp === 'boolean'
        ? saved.preferSpotifyApp
        : true;
  return {
    musicApp: '',
    aiProvider: 'gemini',
    geminiApiKey: '',
    groqApiKey: '',
    aiAutoLore: false,
    ...saved,
    preferLocalApp,
  };
}

export function saveWebConfig(partial) {
  const current = loadWebConfig();
  const next = { ...current, ...partial };
  writeStorage(KEYS.config, next);
  return next;
}

// --- Album history & 1-10 ratings ---

export function loadWebHistory() {
  ensureSeeded();
  const raw = readStorage(KEYS.history, { items: {} });
  return raw && typeof raw.items === 'object' ? raw : { items: {} };
}

export function saveWebHistory(history) {
  writeStorage(KEYS.history, history);
}

export function markWebAlbum(key, info) {
  const history = loadWebHistory();
  history.items[key] = {
    ...info,
    updatedAt: new Date().toISOString(),
  };
  saveWebHistory(history);
  return history;
}

export function removeWebAlbum(key) {
  const history = loadWebHistory();
  const existed = Boolean(history.items[key]);
  delete history.items[key];
  saveWebHistory(history);
  return existed;
}

export function clearWebHistory() {
  saveWebHistory({ items: {} });
}

// --- Saved Musical Profile Artists (account-free, multi-user friendly) ---

function normArtistKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const MAX_PROFILE_ARTISTS = 60;

export function loadWebProfileArtists() {
  const raw = readStorage(KEYS.profileArtists, []);
  return Array.isArray(raw) ? raw.filter((a) => a && a.name) : [];
}

export function saveWebProfileArtists(list) {
  const clean = (Array.isArray(list) ? list : [])
    .filter((a) => a && a.name)
    .slice(0, MAX_PROFILE_ARTISTS);
  writeStorage(KEYS.profileArtists, clean);
  return clean;
}

export function addWebProfileArtist(artist) {
  if (!artist?.name) return loadWebProfileArtists();
  const current = loadWebProfileArtists();
  const targetNorm = normArtistKey(artist.name);
  if (!targetNorm) return current;

  const existingIdx = current.findIndex((a) => normArtistKey(a.name) === targetNorm);
  if (existingIdx >= 0) {
    const prev = current[existingIdx];
    const next = [...current];
    next[existingIdx] = {
      ...prev,
      id: prev.id || artist.id || null,
      image: prev.image || artist.image || '',
      fans: Number(prev.fans || artist.fans || 0),
    };
    return saveWebProfileArtists(next);
  }

  if (current.length >= MAX_PROFILE_ARTISTS) {
    return current;
  }

  const next = [
    ...current,
    {
      id: artist.id || null,
      name: String(artist.name).trim(),
      image: artist.image || '',
      fans: Number(artist.fans || 0),
    },
  ];
  return saveWebProfileArtists(next);
}

export function removeWebProfileArtist(nameOrId) {
  const targetStr = String(nameOrId || '');
  const targetNorm = normArtistKey(targetStr);
  const current = loadWebProfileArtists();
  const next = current.filter(
    (a) => String(a.id || '') !== targetStr && normArtistKey(a.name) !== targetNorm
  );
  return saveWebProfileArtists(next);
}

export function clearWebProfileArtists() {
  return saveWebProfileArtists([]);
}

// --- Gemini AI usage stats ---

export function loadWebAiUsage() {
  ensureSeeded();
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    lastCallTokens: 0,
    ...readStorage(KEYS.aiUsage, {}),
  };
}

export function recordWebAiUsage(usage) {
  if (!usage || typeof usage !== 'object') return loadWebAiUsage();
  const input = Number(usage.total_input_tokens || 0);
  const output = Number(usage.total_output_tokens || 0);
  const total = Number(usage.total_tokens || input + output);
  const current = loadWebAiUsage();
  const next = {
    calls: current.calls + 1,
    inputTokens: current.inputTokens + input,
    outputTokens: current.outputTokens + output,
    totalTokens: current.totalTokens + total,
    lastCallTokens: total,
    updatedAt: new Date().toISOString(),
  };
  writeStorage(KEYS.aiUsage, next);
  return next;
}

// --- Daily album impressions (5x/day cap, resets automatically on new local date) ---

export function getLocalDateKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normSimple(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function loadWebDailyImpressions(now = new Date()) {
  const today = getLocalDateKey(now);
  const raw = readStorage(KEYS.impressions, null);
  if (!raw || raw.date !== today || typeof raw.albums !== 'object') {
    return { date: today, runSeq: 0, albums: {}, artists: {}, titleYears: {} };
  }
  return {
    date: today,
    runSeq: Number(raw.runSeq || 0),
    albums: raw.albums || {},
    artists: raw.artists || {},
    titleYears: raw.titleYears || {},
  };
}

export function recordWebDailyImpressions(items, now = new Date()) {
  const list = (items || []).filter(Boolean);
  if (list.length === 0) return loadWebDailyImpressions(now);

  const state = loadWebDailyImpressions(now);
  const nextRun = state.runSeq + 1;
  state.runSeq = nextRun;

  const seenAlbums = new Set();
  const seenArtists = new Set();
  const seenTitleYears = new Set();

  for (const item of list) {
    const albumKey = typeof item === 'string' ? item : item.albumKey;
    if (albumKey && !seenAlbums.has(albumKey)) {
      seenAlbums.add(albumKey);
      const prev = state.albums[albumKey];
      state.albums[albumKey] = { count: (prev?.count || 0) + 1, lastRun: nextRun };
    }

    if (typeof item === 'object' && item.artist) {
      const artistNorm = normSimple(item.artist);
      if (artistNorm && !seenArtists.has(artistNorm)) {
        seenArtists.add(artistNorm);
        const prevA = state.artists[artistNorm];
        state.artists[artistNorm] = { count: (prevA?.count || 0) + 1, lastRun: nextRun };
      }
    }

    if (typeof item === 'object' && item.title) {
      const tyKey = `${normSimple(item.title)}::${item.year || ''}`;
      if (tyKey !== '::' && !seenTitleYears.has(tyKey)) {
        seenTitleYears.add(tyKey);
        const prevTy = state.titleYears[tyKey];
        state.titleYears[tyKey] = { count: (prevTy?.count || 0) + 1, lastRun: nextRun };
      }
    }
  }

  writeStorage(KEYS.impressions, state);
  return state;
}

export function clearWebDailyImpressions() {
  try {
    window.localStorage.removeItem(KEYS.impressions);
    return true;
  } catch {
    return false;
  }
}

// --- Quota-safe TTL Cache in localStorage ---

const MAX_CACHE_ENTRIES = 600;

export class WebDiskCache {
  constructor() {
    this.data = readStorage(KEYS.cache, {});
    this.dirty = false;
  }

  get(key) {
    const entry = this.data[key];
    if (!entry) return undefined;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      delete this.data[key];
      this.dirty = true;
      return undefined;
    }
    return entry.value;
  }

  set(key, value, ttlMs = 24 * 60 * 60 * 1000) {
    this.data[key] = {
      value,
      expiresAt: Date.now() + ttlMs,
      touchedAt: Date.now(),
    };
    this.dirty = true;
  }

  prune() {
    const now = Date.now();
    for (const key of Object.keys(this.data)) {
      if (this.data[key]?.expiresAt && now > this.data[key].expiresAt) {
        delete this.data[key];
      }
    }
    const keys = Object.keys(this.data);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys
        .sort((a, b) => (this.data[a]?.touchedAt || 0) - (this.data[b]?.touchedAt || 0))
        .slice(0, keys.length - MAX_CACHE_ENTRIES)
        .forEach((k) => delete this.data[k]);
    }
  }

  flush() {
    if (!this.dirty) return;
    this.prune();
    if (!writeStorage(KEYS.cache, this.data)) {
      // If localStorage quota is tight, drop half of oldest entries and retry
      const keys = Object.keys(this.data).sort(
        (a, b) => (this.data[a]?.touchedAt || 0) - (this.data[b]?.touchedAt || 0)
      );
      keys.slice(0, Math.ceil(keys.length * 0.6)).forEach((k) => delete this.data[k]);
      writeStorage(KEYS.cache, this.data);
    }
    this.dirty = false;
  }

  size() {
    const now = Date.now();
    return Object.values(this.data).filter((e) => !e.expiresAt || now <= e.expiresAt).length;
  }

  clear() {
    this.data = {};
    this.dirty = false;
    try {
      window.localStorage.removeItem(KEYS.cache);
    } catch {
      // ignore
    }
  }
}

// --- Export / Import JSON backup (supports full web backup or CLI history.json) ---

export function exportBackupPayload() {
  const cfg = loadWebConfig();
  return {
    app: 'garimpo',
    exportedAt: new Date().toISOString(),
    history: loadWebHistory(),
    profileArtists: loadWebProfileArtists(),
    aiUsage: loadWebAiUsage(),
    impressions: loadWebDailyImpressions(),
    preferences: {
      musicApp: cfg.musicApp || '',
      preferLocalApp: Boolean(cfg.preferLocalApp),
      aiProvider: cfg.aiProvider || 'gemini',
      aiAutoLore: Boolean(cfg.aiAutoLore),
    },
  };
}

export function importBackupPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Arquivo JSON inválido.');
  }

  let importedAlbums = 0;

  // Format A: CLI ~/.config/garimpo/history.json ({ items: { ... } })
  const historySource = raw.history?.items || raw.items;
  if (historySource && typeof historySource === 'object') {
    const current = loadWebHistory();
    const merged = { ...current.items };
    for (const [key, item] of Object.entries(historySource)) {
      if (!item || typeof item !== 'object' || !item.title) continue;
      merged[key] = item;
      importedAlbums++;
    }
    saveWebHistory({ items: merged });
  }

  if (Array.isArray(raw.profileArtists)) {
    saveWebProfileArtists(raw.profileArtists);
  }

  if (raw.aiUsage && typeof raw.aiUsage === 'object') {
    writeStorage(KEYS.aiUsage, raw.aiUsage);
  }

  if (raw.impressions && typeof raw.impressions === 'object' && raw.impressions.date) {
    writeStorage(KEYS.impressions, raw.impressions);
  }

  if (raw.preferences && typeof raw.preferences === 'object') {
    const legacyLocal =
      typeof raw.preferences.preferLocalApp === 'boolean'
        ? raw.preferences.preferLocalApp
        : typeof raw.preferences.preferSpotifyApp === 'boolean'
          ? raw.preferences.preferSpotifyApp
          : undefined;
    saveWebConfig({
      ...(typeof raw.preferences.musicApp === 'string' ? { musicApp: raw.preferences.musicApp } : {}),
      ...(raw.preferences.aiProvider ? { aiProvider: raw.preferences.aiProvider } : {}),
      ...(typeof raw.preferences.aiAutoLore === 'boolean'
        ? { aiAutoLore: raw.preferences.aiAutoLore }
        : {}),
      ...(typeof legacyLocal === 'boolean' ? { preferLocalApp: legacyLocal } : {}),
    });
  }

  if (importedAlbums === 0 && !raw.aiUsage && !raw.preferences && !Array.isArray(raw.profileArtists)) {
    throw new Error('Nenhum dado compatível encontrado no JSON.');
  }

  return { importedAlbums };
}
