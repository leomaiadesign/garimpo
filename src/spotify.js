import crypto from 'node:crypto';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { loadConfig, loadTokens, saveTokens, clearTokens } from './config.js';
import { normalizeText, makeAlbumKey, stripEditionSuffixes, buildSpotifySearchUrl } from './filters.js';

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

export const SPOTIFY_SCOPES = [
  'user-top-read',
  'user-library-read',
  'user-follow-read',
];

export function getRedirectUri(port = 8888) {
  // Spotify requires 127.0.0.1 (explicit loopback IP) rather than "localhost"
  return `http://127.0.0.1:${port}/callback`;
}

export function createPkcePair() {
  const verifier = crypto.randomBytes(64).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function openInBrowser(url) {
  const platform = process.platform;
  let cmd = 'open';
  let args = [url];
  if (platform === 'linux') {
    cmd = 'xdg-open';
  } else if (platform === 'win32') {
    cmd = 'cmd';
    args = ['/c', 'start', '', url];
  }
  try {
    const child = execFile(cmd, args, () => {});
    child.unref();
  } catch {
    // User can always click or copy the printed URL
  }
}

/**
 * Convert an open.spotify.com HTTPS URL into a native `spotify:` desktop app URI.
 */
export function toSpotifyAppUri(url) {
  if (!url) return null;
  if (String(url).startsWith('spotify:')) return String(url);

  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith('spotify.com')) return null;

    const parts = parsed.pathname.split('/').filter(Boolean);
    // Strip optional locale prefix like /intl-pt/album/...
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

export function isSpotifyAppInstalled() {
  if (process.platform === 'darwin') {
    return (
      existsSync('/Applications/Spotify.app') ||
      existsSync(join(homedir(), 'Applications', 'Spotify.app'))
    );
  }
  return false;
}

/**
 * Open a Spotify URL directly in the native desktop app when installed,
 * gracefully falling back to the browser otherwise.
 */
export function openInSpotify(url) {
  const uri = toSpotifyAppUri(url);
  if (process.platform === 'darwin' && uri && isSpotifyAppInstalled()) {
    try {
      const child = execFile('open', ['-a', 'Spotify', uri], (err) => {
        if (err) openInBrowser(url);
      });
      child.unref();
      return { target: 'app', uri };
    } catch {
      openInBrowser(url);
      return { target: 'browser', uri: url };
    }
  }
  openInBrowser(url);
  return { target: 'browser', uri: url };
}

function callbackHtml(title, subtitle, ok = true) {
  const accent = ok ? '#1DB954' : '#E74C3C';
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>garimpo — Spotify</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: #121212; color: #f5f5f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      max-width: 440px; padding: 32px 36px; border-radius: 16px;
      background: #1d1d1d; border: 1px solid #2e2e2e; text-align: center;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    }
    .dot {
      width: 48px; height: 48px; border-radius: 999px; margin: 0 auto 18px;
      background: ${accent}; display: grid; place-items: center;
      color: #121212; font-size: 24px; font-weight: 800;
    }
    h1 { margin: 0 0 10px; font-size: 22px; }
    p { margin: 0; color: #b3b3b3; line-height: 1.5; font-size: 15px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="dot">${ok ? '✓' : '!'}</div>
    <h1>${title}</h1>
    <p>${subtitle}</p>
  </div>
</body>
</html>`;
}

async function exchangeToken(bodyParams) {
  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(bodyParams).toString(),
  });
  const text = await res.text();
  let json;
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

export async function loginWithPkce({ clientId, port = 8888, onAuthUrl }) {
  if (!clientId) {
    throw new Error('Client ID do Spotify não configurado.');
  }

  const redirectUri = getRedirectUri(port);
  const { verifier, challenge } = createPkcePair();
  const state = crypto.randomBytes(16).toString('hex');

  const authUrl = new URL(SPOTIFY_AUTH_URL);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', SPOTIFY_SCOPES.join(' '));
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('show_dialog', 'true');

  const code = await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close(() => fn(value));
    };

    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }

        const error = reqUrl.searchParams.get('error');
        const returnedState = reqUrl.searchParams.get('state');
        const returnedCode = reqUrl.searchParams.get('code');

        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackHtml('Autorização cancelada', `O Spotify retornou: ${error}. Pode fechar esta aba.`, false));
          finish(reject, new Error(`Autorização cancelada no Spotify (${error}).`));
          return;
        }

        if (!returnedCode || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(callbackHtml('Estado inválido', 'Não foi possível validar o retorno do Spotify. Tente novamente no terminal.', false));
          finish(reject, new Error('Callback OAuth inválido (state/code incorretos).'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackHtml('Conectado ao Spotify!', 'Você já pode fechar esta aba e voltar para o terminal.', true));
        finish(resolve, returnedCode);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Erro interno');
        finish(reject, err);
      }
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        finish(reject, new Error(`A porta ${port} já está em uso. Tente outra porta com --port ${port + 1} (e adicione o Redirect URI correspondente no Spotify Developer).`));
      } else {
        finish(reject, err);
      }
    });

    const timer = setTimeout(() => {
      finish(reject, new Error('Tempo esgotado aguardando autorização no navegador (3 minutos).'));
    }, 3 * 60 * 1000);

    server.listen(port, '127.0.0.1', () => {
      if (onAuthUrl) onAuthUrl(authUrl.toString(), redirectUri);
      openInBrowser(authUrl.toString());
    });
  });

  const tokenData = await exchangeToken({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });

  const stored = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    scope: tokenData.scope,
    tokenType: tokenData.token_type,
    expiresAt: Date.now() + (tokenData.expires_in || 3600) * 1000,
    clientId,
  };
  saveTokens(stored);
  return stored;
}

export class SpotifyClient {
  constructor({ tokens, clientId, cache = null } = {}) {
    const config = loadConfig();
    this.tokens = tokens || loadTokens();
    this.clientId = clientId || this.tokens?.clientId || config.clientId;
    this.cache = cache;
  }

  isAuthenticated() {
    return Boolean(this.tokens?.accessToken && (this.tokens?.refreshToken || this.tokens?.expiresAt > Date.now()));
  }

  async ensureAccessToken() {
    if (!this.tokens) {
      throw new Error('Você ainda não conectou sua conta do Spotify. Rode: garimpo login');
    }
    const needsRefresh = !this.tokens.expiresAt || Date.now() >= this.tokens.expiresAt - 60_000;
    if (!needsRefresh) {
      return this.tokens.accessToken;
    }
    if (!this.tokens.refreshToken || !this.clientId) {
      clearTokens();
      throw new Error('Sessão do Spotify expirada. Rode novamente: garimpo login');
    }

    const refreshed = await exchangeToken({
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
    saveTokens(this.tokens);
    return this.tokens.accessToken;
  }

  async request(path, params = {}, attempt = 0) {
    const token = await this.ensureAccessToken();
    const url = new URL(`${SPOTIFY_API_BASE}${path}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }

    const res = await fetch(url, {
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
      const message = json?.error?.message || `HTTP ${res.status}`;
      const err = new Error(`Spotify API (${res.status}): ${message}`);
      err.status = res.status;
      throw err;
    }

    return json;
  }

  async getMe() {
    return this.request('/me');
  }

  async getTopArtists({ range = 'medium', limit = 30 } = {}) {
    const rangeMap = {
      short: 'short_term',
      medium: 'medium_term',
      long: 'long_term',
    };

    if (range !== 'all') {
      const timeRange = rangeMap[range] || 'medium_term';
      const data = await this.request('/me/top/artists', {
        time_range: timeRange,
        limit: Math.min(limit, 50),
      });
      return (data.items || []).map((artist, idx) => ({
        spotifyId: artist.id,
        name: artist.name,
        genres: artist.genres || [],
        spotifyUrl: artist.external_urls?.spotify || null,
        rank: idx + 1,
        weight: 1 / Math.sqrt(idx + 1),
        sources: [range],
      }));
    }

    // Blend short, medium, and long term for a rich taste profile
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

    return Array.from(byKey.values())
      .sort((a, b) => b.weight - a.weight)
      .slice(0, limit)
      .map((artist, idx) => ({ ...artist, rank: idx + 1 }));
  }

  async getFollowedArtists({ max = 100 } = {}) {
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
      // Optional enrichment: do not fail discovery if scope/endpoint is unavailable
    }
    return result.slice(0, max);
  }

  async getSavedAlbumKeys({ max = 400 } = {}) {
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
      // Optional enrichment: gracefully continue if library read isn't available
    }
    return keys;
  }

  /**
   * Resolve a direct Spotify album URL via GET /v1/search (respecting 2026 Dev Mode limit <= 10).
   */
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
        const artistMatches = itemArtist === targetArtist || itemArtist.includes(targetArtist) || targetArtist.includes(itemArtist);
        const titleMatches = itemTitle === targetAlbum || itemTitle.includes(targetAlbum) || targetAlbum.includes(itemTitle);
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
