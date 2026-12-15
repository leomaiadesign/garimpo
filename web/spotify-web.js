import {
  normalizeText,
  makeAlbumKey,
  stripEditionSuffixes,
  buildSpotifySearchUrl,
} from '../src/filters.js';
import {
  loadWebConfig,
  loadWebTokens,
  saveWebTokens,
  clearWebTokens,
} from './storage.js';

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

const PKCE_SESSION_KEYS = {
  verifier: 'garimpo:pkce:verifier',
  state: 'garimpo:pkce:state',
  clientId: 'garimpo:pkce:clientId',
  redirectUri: 'garimpo:pkce:redirectUri',
};
const PKCE_LOCAL_BACKUP_KEY = 'garimpo:pkce:pending';
const PKCE_MAX_AGE_MS = 10 * 60 * 1000;

export const SPOTIFY_SCOPES = [
  'user-top-read',
  'user-library-read',
  'user-follow-read',
];

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createWebPkcePair() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error('Login do Spotify requer HTTPS ou 127.0.0.1 (contexto seguro do navegador).');
  }
  const random = new Uint8Array(64);
  globalThis.crypto.getRandomValues(random);
  const verifier = toBase64Url(random);
  const encoded = new TextEncoder().encode(verifier);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

export function getWebRedirectUri(loc = typeof window !== 'undefined' ? window.location : null) {
  if (!loc) return 'https://leomaiadesign.github.io/garimpo/';
  const origin = loc.origin;
  let pathname = loc.pathname || '/';
  // Normalize /index.html -> / so GitHub Pages always matches https://<user>.github.io/<repo>/
  if (pathname.endsWith('/index.html')) {
    pathname = pathname.slice(0, -'index.html'.length);
  }
  // Keep other file paths intact, ensure directory paths end with /
  const lastSegment = pathname.split('/').pop() || '';
  if (!lastSegment.includes('.') && !pathname.endsWith('/')) {
    pathname += '/';
  }
  return `${origin}${pathname}`;
}

export function buildSpotifyAuthUrl({ clientId, redirectUri, state, challenge }) {
  const authUrl = new URL(SPOTIFY_AUTH_URL);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', SPOTIFY_SCOPES.join(' '));
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('show_dialog', 'true');
  return authUrl.toString();
}

function savePendingPkce({ verifier, state, clientId, redirectUri }) {
  try {
    window.sessionStorage.setItem(PKCE_SESSION_KEYS.verifier, verifier);
    window.sessionStorage.setItem(PKCE_SESSION_KEYS.state, state);
    window.sessionStorage.setItem(PKCE_SESSION_KEYS.clientId, clientId);
    window.sessionStorage.setItem(PKCE_SESSION_KEYS.redirectUri, redirectUri);
  } catch {
    // Ignore sessionStorage failures
  }
  try {
    window.localStorage.setItem(
      PKCE_LOCAL_BACKUP_KEY,
      JSON.stringify({ verifier, state, clientId, redirectUri, createdAt: Date.now() })
    );
  } catch {
    // Ignore localStorage failures
  }
}

function readAndClearPendingPkce() {
  let expectedState = null;
  let verifier = null;
  let clientId = null;
  let redirectUri = null;

  try {
    expectedState = window.sessionStorage.getItem(PKCE_SESSION_KEYS.state);
    verifier = window.sessionStorage.getItem(PKCE_SESSION_KEYS.verifier);
    clientId = window.sessionStorage.getItem(PKCE_SESSION_KEYS.clientId);
    redirectUri = window.sessionStorage.getItem(PKCE_SESSION_KEYS.redirectUri);
  } catch {
    // ignore
  }

  let backup = null;
  try {
    const raw = window.localStorage.getItem(PKCE_LOCAL_BACKUP_KEY);
    if (raw) backup = JSON.parse(raw);
  } catch {
    backup = null;
  }

  const backupValid =
    backup &&
    typeof backup === 'object' &&
    Number.isFinite(backup.createdAt) &&
    Date.now() - backup.createdAt < PKCE_MAX_AGE_MS;

  if ((!verifier || !expectedState) && backupValid) {
    expectedState = expectedState || backup.state;
    verifier = verifier || backup.verifier;
    clientId = clientId || backup.clientId;
    redirectUri = redirectUri || backup.redirectUri;
  }

  try {
    Object.values(PKCE_SESSION_KEYS).forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // ignore
  }
  try {
    window.localStorage.removeItem(PKCE_LOCAL_BACKUP_KEY);
  } catch {
    // ignore
  }

  return {
    expectedState,
    verifier,
    clientId: clientId || loadWebConfig().clientId,
    redirectUri: redirectUri || getWebRedirectUri(),
  };
}

export async function startSpotifyLogin(clientIdInput) {
  const clientId = String(clientIdInput || loadWebConfig().clientId || '').trim();
  if (!clientId || clientId.length < 16) {
    throw new Error('Informe um Spotify Client ID válido antes de conectar.');
  }

  const redirectUri = getWebRedirectUri();
  const { verifier, challenge } = await createWebPkcePair();
  const stateBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(stateBytes);
  const state = Array.from(stateBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  savePendingPkce({ verifier, state, clientId, redirectUri });

  const authUrl = buildSpotifyAuthUrl({ clientId, redirectUri, state, challenge });
  window.location.assign(authUrl);
}

async function exchangeWebToken(bodyParams) {
  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(bodyParams).toString(),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { error: text };
  }
  if (!res.ok) {
    const detail = json.error_description || json.error || `HTTP ${res.status}`;
    throw new Error(`Spotify OAuth falhou: ${detail}`);
  }
  return json;
}

export async function handleSpotifyCallbackIfPresent() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');

  if (!code && !error) {
    return { handled: false, connected: false, error: null };
  }

  // Clean URL query params immediately
  const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash || ''}`;
  window.history.replaceState({}, document.title, cleanUrl);

  if (error) {
    readAndClearPendingPkce();
    return {
      handled: true,
      connected: false,
      error: `Autorização cancelada no Spotify (${error}).`,
    };
  }

  const { expectedState, verifier, clientId, redirectUri } = readAndClearPendingPkce();

  if (!verifier || !expectedState || state !== expectedState) {
    return {
      handled: true,
      connected: false,
      error: 'Estado OAuth inválido. Tente conectar novamente.',
    };
  }

  try {
    const tokenData = await exchangeWebToken({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });

    saveWebTokens({
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      scope: tokenData.scope,
      tokenType: tokenData.token_type,
      expiresAt: Date.now() + (tokenData.expires_in || 3600) * 1000,
      clientId,
    });

    return { handled: true, connected: true, error: null };
  } catch (err) {
    return {
      handled: true,
      connected: false,
      error: err.message || 'Falha ao concluir login no Spotify.',
    };
  }
}

export function toSpotifyAppUri(url) {
  if (!url) return null;
  if (String(url).startsWith('spotify:')) return String(url);

  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith('spotify.com')) return null;

    const parts = parsed.pathname.split('/').filter(Boolean);
    const cleanParts = parts[0]?.startsWith('intl-') ? parts.slice(1) : parts;
    const [kind, value] = cleanParts;

    if (kind === 'album' && value) return `spotify:album:${value}`;
    if (kind === 'artist' && value) return `spotify:artist:${value}`;
    if (kind === 'track' && value) return `spotify:track:${value}`;
    if (kind === 'playlist' && value) return `spotify:playlist:${value}`;
    if (kind === 'search' && value) return `spotify:search:${value}`;
  } catch {
    return null;
  }
  return null;
}

export function detectDevicePlatform(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0
) {
  const ua = String(userAgent || '');
  const touches = Number(maxTouchPoints || 0);

  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touches > 1)) {
    return { os: 'ios', isMobile: true, label: 'iPhone / iPad' };
  }
  if (/Android/i.test(ua)) {
    return { os: 'android', isMobile: true, label: 'Android' };
  }
  if (/Mac OS X|Macintosh/i.test(ua)) {
    return { os: 'macos', isMobile: false, label: 'Mac' };
  }
  if (/Windows|Win32|Win64/i.test(ua)) {
    return { os: 'windows', isMobile: false, label: 'Windows' };
  }
  if (/Linux|X11/i.test(ua)) {
    return { os: 'linux', isMobile: false, label: 'Linux' };
  }
  return { os: 'unknown', isMobile: false, label: 'Navegador' };
}

export function openSpotifyUrl(url, preferApp = false) {
  if (!url) return;
  const device = detectDevicePlatform();
  // On mobile, https://open.spotify.com hands off cleanly to the Spotify app if installed
  if (device.isMobile) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  const uri = toSpotifyAppUri(url);
  if (preferApp && uri) {
    window.location.href = uri;
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export class WebSpotifyClient {
  constructor({ cache = null } = {}) {
    this.cache = cache;
    this.tokens = loadWebTokens();
    this.clientId = this.tokens?.clientId || loadWebConfig().clientId;
  }

  reload() {
    this.tokens = loadWebTokens();
    this.clientId = this.tokens?.clientId || loadWebConfig().clientId;
  }

  isAuthenticated() {
    this.reload();
    return Boolean(
      this.tokens?.accessToken &&
      (this.tokens?.refreshToken || this.tokens?.expiresAt > Date.now())
    );
  }

  async ensureAccessToken() {
    this.reload();
    if (!this.tokens) {
      throw new Error('Conecte sua conta do Spotify para puxar seus artistas.');
    }
    const needsRefresh = !this.tokens.expiresAt || Date.now() >= this.tokens.expiresAt - 60_000;
    if (!needsRefresh) {
      return this.tokens.accessToken;
    }
    if (!this.tokens.refreshToken || !this.clientId) {
      clearWebTokens();
      throw new Error('Sessão do Spotify expirada. Conecte novamente em Configurações.');
    }

    const refreshed = await exchangeWebToken({
      client_id: this.clientId,
      grant_type: 'refresh_token',
      refresh_token: this.tokens.refreshToken,
    });

    this.tokens = {
      ...this.tokens,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || this.tokens.refreshToken,
      scope: refreshed.scope || this.tokens.scope,
      expiresAt: Date.now() + (refreshed.expires_in || 3600) * 1000,
      clientId: this.clientId,
    };
    saveWebTokens(this.tokens);
    return this.tokens.accessToken;
  }

  async request(path, params = {}, attempt = 0) {
    const token = await this.ensureAccessToken();
    const url = new URL(`${SPOTIFY_API_BASE}${path}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.status === 429 && attempt < 3) {
      const retryAfter = Number(res.headers.get('retry-after') || '2');
      await new Promise((r) => setTimeout(r, Math.min(retryAfter, 5) * 1000));
      return this.request(path, params, attempt + 1);
    }

    if (res.status >= 500 && res.status <= 504 && attempt < 3) {
      const delay = 800 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delay));
      return this.request(path, params, attempt + 1);
    }

    if (res.status === 401 && attempt === 0 && this.tokens?.refreshToken) {
      this.tokens.expiresAt = 0;
      saveWebTokens(this.tokens);
      return this.request(path, params, 1);
    }

    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { error: { message: text } };
    }

    if (!res.ok) {
      if (res.status === 403) {
        const err = new Error(
          'Conta não liberada no modo pessoal do Spotify (limite de 5 contas do Spotify). Use o Perfil Musical gratuito — funciona igual e sem limite!'
        );
        err.status = 403;
        err.isSpotifyAllowlist = true;
        throw err;
      }
      const message = json?.error?.message || `HTTP ${res.status}`;
      const err = new Error(`Spotify API (${res.status}): ${message}`);
      err.status = res.status;
      throw err;
    }

    return json;
  }

  async getMe() {
    if (this.cache) {
      const cached = this.cache.get('spotify:me');
      if (cached) return cached;
    }
    const me = await this.request('/me');
    if (this.cache && me) {
      this.cache.set('spotify:me', me, 60 * 60 * 1000);
    }
    return me;
  }

  async getTopArtists({ range = 'medium', limit = 30 } = {}) {
    const cacheKey = `spotify:top:${range}:${limit}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached) return cached;
    }

    const rangeMap = {
      short: 'short_term',
      medium: 'medium_term',
      long: 'long_term',
    };

    let result;
    if (range !== 'all') {
      const timeRange = rangeMap[range] || 'medium_term';
      const data = await this.request('/me/top/artists', {
        time_range: timeRange,
        limit: Math.min(limit, 50),
      });
      result = (data.items || []).map((artist, idx) => ({
        spotifyId: artist.id,
        name: artist.name,
        genres: artist.genres || [],
        image: artist.images?.[1]?.url || artist.images?.[0]?.url || '',
        spotifyUrl: artist.external_urls?.spotify || null,
        rank: idx + 1,
        weight: 1 / Math.sqrt(idx + 1),
        sources: [range],
      }));
    } else {
      const configs = [
        { key: 'medium', api: 'medium_term', factor: 1.0 },
        { key: 'short', api: 'short_term', factor: 0.9 },
        { key: 'long', api: 'long_term', factor: 0.85 },
      ];

      const responses = await Promise.all(
        configs.map(async (c) => {
          try {
            const data = await this.request('/me/top/artists', { time_range: c.api, limit: 35 });
            return { ...c, items: data.items || [] };
          } catch {
            return { ...c, items: [] };
          }
        })
      );

      const byKey = new Map();
      for (const resp of responses) {
        resp.items.forEach((artist, idx) => {
          const key = normalizeText(artist.name);
          const rankScore = resp.factor / Math.sqrt(idx + 1);
          const existing = byKey.get(key);
          if (!existing) {
            byKey.set(key, {
              spotifyId: artist.id,
              name: artist.name,
              genres: artist.genres || [],
              image: artist.images?.[1]?.url || artist.images?.[0]?.url || '',
              spotifyUrl: artist.external_urls?.spotify || null,
              weight: rankScore,
              sources: [resp.key],
            });
          } else {
            existing.weight += rankScore * 0.85;
            if (!existing.sources.includes(resp.key)) existing.sources.push(resp.key);
          }
        });
      }

      result = Array.from(byKey.values())
        .sort((a, b) => b.weight - a.weight)
        .slice(0, limit)
        .map((artist, idx) => ({ ...artist, rank: idx + 1 }));
    }

    if (this.cache && result?.length) {
      this.cache.set(cacheKey, result, 30 * 60 * 1000);
    }
    return result;
  }

  async getFollowedArtists({ max = 60 } = {}) {
    const cacheKey = `spotify:followed:${max}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached) return cached;
    }

    const result = [];
    let after = null;
    try {
      while (result.length < max) {
        const data = await this.request('/me/following', {
          type: 'artist',
          limit: 50,
          ...(after ? { after } : {}),
        });
        const items = data?.artists?.items || [];
        for (const artist of items) {
          result.push({
            spotifyId: artist.id,
            name: artist.name,
            spotifyUrl: artist.external_urls?.spotify || null,
          });
        }
        after = data?.artists?.cursors?.after || null;
        if (!after || items.length === 0) break;
      }
    } catch {
      // Optional enrichment
    }
    const sliced = result.slice(0, max);
    if (this.cache && sliced.length > 0) {
      this.cache.set(cacheKey, sliced, 60 * 60 * 1000);
    }
    return sliced;
  }

  async getSavedAlbumKeys({ max = 400 } = {}) {
    const cacheKey = `spotify:saved-keys:${max}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached) return new Set(cached);
    }

    const keys = new Set();
    let offset = 0;
    try {
      while (offset < max) {
        const data = await this.request('/me/albums', { limit: 50, offset });
        const items = data.items || [];
        for (const entry of items) {
          const album = entry?.album;
          if (!album?.name) continue;
          const artistName = album.artists?.[0]?.name || '';
          keys.add(makeAlbumKey(artistName, album.name));
        }
        if (!data.next || items.length < 50) break;
        offset += 50;
      }
    } catch {
      // Optional enrichment
    }
    if (this.cache && keys.size > 0) {
      this.cache.set(cacheKey, Array.from(keys), 30 * 60 * 1000);
    }
    return keys;
  }

  async findAlbumUrl(artistName, albumTitle) {
    const fallback = buildSpotifySearchUrl(artistName, albumTitle);
    if (!this.isAuthenticated()) return { url: fallback, exact: false };

    const cleanTitle = stripEditionSuffixes(albumTitle);
    const cacheKey = `spotify:album-url:${normalizeText(artistName)}::${normalizeText(cleanTitle)}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached) return cached;
    }

    try {
      const query = `album:${cleanTitle} artist:${artistName}`;
      const data = await this.request('/search', {
        q: query,
        type: 'album',
        limit: 5,
      });

      const targetArtist = normalizeText(artistName);
      const targetAlbum = normalizeText(cleanTitle);
      const candidates = data?.albums?.items || [];

      const match = candidates.find((item) => {
        const itemArtist = normalizeText(item.artists?.[0]?.name || '');
        const itemTitle = normalizeText(stripEditionSuffixes(item.name || ''));
        const artistMatches =
          itemArtist === targetArtist ||
          itemArtist.includes(targetArtist) ||
          targetArtist.includes(itemArtist);
        const titleMatches =
          itemTitle === targetAlbum ||
          itemTitle.includes(targetAlbum) ||
          targetAlbum.includes(itemTitle);
        return artistMatches && titleMatches;
      });

      const resolved = match?.external_urls?.spotify
        ? { url: match.external_urls.spotify, exact: true }
        : { url: fallback, exact: false };

      if (this.cache) {
        this.cache.set(cacheKey, resolved, 7 * 24 * 60 * 60 * 1000);
      }
      return resolved;
    } catch {
      return { url: fallback, exact: false };
    }
  }
}
