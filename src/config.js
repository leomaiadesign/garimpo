import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function getConfigDir() {
  if (process.env.GARIMPO_CONFIG_DIR) {
    return process.env.GARIMPO_CONFIG_DIR;
  }
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'garimpo');
}

export function ensureConfigDir() {
  const dir = getConfigDir();
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function filePath(name) {
  return join(getConfigDir(), name);
}

function readJson(name, fallback) {
  const p = filePath(name);
  if (!existsSync(p)) return fallback;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(name, data, secret = false) {
  ensureConfigDir();
  const p = filePath(name);
  writeFileSync(p, JSON.stringify(data, null, 2) + '\n', {
    encoding: 'utf8',
    mode: secret ? 0o600 : 0o644,
  });
  if (secret) {
    try {
      chmodSync(p, 0o600);
    } catch {
      // ignore chmod failures on unsupported filesystems
    }
  }
}

// --- App config (clientId, port, preferences) ---

export function loadConfig() {
  const saved = readJson('config.json', {});
  return {
    redirectPort: 8888,
    ...saved,
    clientId: process.env.SPOTIFY_CLIENT_ID || saved.clientId || null,
    geminiApiKey: process.env.GEMINI_API_KEY || saved.geminiApiKey || null,
  };
}

export function saveConfig(partial) {
  const current = readJson('config.json', {});
  const next = { ...current, ...partial };
  writeJson('config.json', next, false);
  return next;
}

// --- OAuth tokens ---

export function loadTokens() {
  return readJson('tokens.json', null);
}

export function saveTokens(tokens) {
  writeJson('tokens.json', tokens, true);
}

export function clearTokens() {
  const p = filePath('tokens.json');
  if (existsSync(p)) rmSync(p, { force: true });
}

// --- Disk cache with TTL ---

const CACHE_FILE = 'cache.json';

export class DiskCache {
  constructor() {
    this.data = readJson(CACHE_FILE, {});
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
    };
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    // Prune expired entries on flush
    const now = Date.now();
    for (const key of Object.keys(this.data)) {
      if (this.data[key]?.expiresAt && now > this.data[key].expiresAt) {
        delete this.data[key];
      }
    }
    writeJson(CACHE_FILE, this.data, false);
    this.dirty = false;
  }

  size() {
    const now = Date.now();
    return Object.values(this.data).filter((e) => !e.expiresAt || now <= e.expiresAt).length;
  }
}

export function clearCache() {
  const p = filePath(CACHE_FILE);
  if (existsSync(p)) {
    rmSync(p, { force: true });
    return true;
  }
  return false;
}

// --- Seen / dismissed albums history ---

const HISTORY_FILE = 'history.json';

export function loadHistory() {
  const raw = readJson(HISTORY_FILE, { items: {} });
  return raw && typeof raw.items === 'object' ? raw : { items: {} };
}

export function saveHistory(history) {
  writeJson(HISTORY_FILE, history, false);
}

export function markAlbumInHistory(key, info) {
  const history = loadHistory();
  history.items[key] = {
    ...info,
    updatedAt: new Date().toISOString(),
  };
  saveHistory(history);
  return history;
}

export function removeAlbumFromHistory(key) {
  const history = loadHistory();
  const existed = Boolean(history.items[key]);
  delete history.items[key];
  saveHistory(history);
  return existed;
}

// --- Last discovery snapshot (for quick `garimpo marcar 3`) ---

export function loadLastResults() {
  return readJson('last-results.json', []);
}

export function saveLastResults(items) {
  writeJson('last-results.json', items, false);
}

// --- Gemini IA token usage stats ---

const USAGE_FILE = 'ai-usage.json';

export function loadAiUsage() {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    lastCallTokens: 0,
    ...readJson(USAGE_FILE, {}),
  };
}

export function recordAiUsage(usage) {
  if (!usage || typeof usage !== 'object') return loadAiUsage();
  const input = Number(usage.total_input_tokens || 0);
  const output = Number(usage.total_output_tokens || 0);
  const total = Number(usage.total_tokens || input + output);
  const current = loadAiUsage();
  const next = {
    calls: current.calls + 1,
    inputTokens: current.inputTokens + input,
    outputTokens: current.outputTokens + output,
    totalTokens: current.totalTokens + total,
    lastCallTokens: total,
    updatedAt: new Date().toISOString(),
  };
  writeJson(USAGE_FILE, next, false);
  return next;
}

// --- Daily album impression tracking (resets automatically every local calendar day) ---

const IMPRESSIONS_FILE = 'impressions.json';
export const DEFAULT_MAX_DAILY_APPEARANCES = 5;

export function getLocalDateKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadDailyImpressions(now = new Date()) {
  const today = getLocalDateKey(now);
  const raw = readJson(IMPRESSIONS_FILE, null);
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

function normSimple(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function recordDailyImpressions(items, now = new Date()) {
  const list = (items || []).filter(Boolean);
  if (list.length === 0) return loadDailyImpressions(now);

  const state = loadDailyImpressions(now);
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

  writeJson(IMPRESSIONS_FILE, state, false);
  return state;
}

export function clearDailyImpressions() {
  const p = filePath(IMPRESSIONS_FILE);
  if (existsSync(p)) {
    rmSync(p, { force: true });
    return true;
  }
  return false;
}
