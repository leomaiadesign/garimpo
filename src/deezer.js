import { normalizeText, makeAlbumKey, buildSpotifySearchUrl } from './filters.js';

const DEEZER_API_BASE = 'https://api.deezer.com';

const TTL_ARTIST_SEARCH = 7 * 24 * 60 * 60 * 1000;
const TTL_RELATED = 24 * 60 * 60 * 1000;
const TTL_ALBUMS = 12 * 60 * 60 * 1000;
const TTL_ALBUM_DETAIL = 7 * 24 * 60 * 60 * 1000;

export function extractAlbumHighlights(tracks, primaryArtistName = '') {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return { topTracks: [], featuredArtists: [] };
  }

  const primaryNorm = normalizeText(primaryArtistName);
  const featSeen = new Set(primaryNorm ? [primaryNorm] : []);
  const featuredArtists = [];

  const addFeat = (rawName) => {
    const clean = String(rawName || '').trim().replace(/^and\s+/i, '').trim();
    const norm = normalizeText(clean);
    if (!clean || !norm || norm.length < 2 || featSeen.has(norm)) return;
    featSeen.add(norm);
    featuredArtists.push(clean);
  };

  for (const t of tracks) {
    if (t?.artist?.name) addFeat(t.artist.name);
    const title = String(t?.title || '');
    const featMatches = title.matchAll(/[\(\[](?:feat\.?|ft\.?|with|com)\s+([^\)\]]+)[\)\]]/gi);
    for (const m of featMatches) {
      const parts = m[1].split(/\s*(?:,|&| e | and |\+|\/)\s*/i);
      for (const p of parts) addFeat(p);
    }
  }

  const topTracks = [...tracks]
    .filter((t) => t?.title)
    .sort((a, b) => (b.rank || 0) - (a.rank || 0))
    .slice(0, 4)
    .map((t) => String(t.title).replace(/\s*[\(\[](?:feat\.?|ft\.?|with)\s+[^\)\]]+[\)\]]/gi, '').trim());

  return {
    topTracks: Array.from(new Set(topTracks)).slice(0, 3),
    featuredArtists: featuredArtists.slice(0, 6),
  };
}

/**
 * Detect whether a signed Deezer preview CDN URL (`hdnea=exp=<unix>...`) has expired.
 * Treats URLs expiring within 30 seconds as expired.
 */
export function isDeezerPreviewExpired(previewUrl, nowMs = Date.now()) {
  if (!previewUrl) return true;
  const match = String(previewUrl).match(/[?&=~]exp=(\d+)/);
  if (!match) return false;
  const expSec = Number(match[1]);
  if (!Number.isFinite(expSec)) return false;
  return nowMs >= (expSec - 30) * 1000;
}

/**
 * Pick the top N most popular tracks in an album (by Deezer rank),
 * preferring playable 30s previews first and deduplicating repeated titles.
 */
export function pickCuratedTopTracks(tracks, limit = 3) {
  if (!Array.isArray(tracks) || tracks.length === 0) return [];

  const deduped = [];
  const seen = new Set();
  const sorted = [...tracks]
    .filter((t) => t?.title)
    .sort((a, b) => (b.rank || 0) - (a.rank || 0));

  for (const t of sorted) {
    const baseTitle = String(t.title)
      .replace(/\s*[\(\[](?:feat\.?|ft\.?|with|com)\s+[^\)\]]+[\)\]]/gi, '')
      .trim();
    const key = normalizeText(baseTitle || t.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      id: t.id || null,
      title: String(t.title).trim(),
      rank: Number(t.rank || 0),
      duration: Number(t.duration || 0),
      preview: String(t.preview || ''),
    });
  }

  const playable = deduped.filter((t) => Boolean(t.preview));
  const nonPlayable = deduped.filter((t) => !t.preview);
  return [...playable, ...nonPlayable].slice(0, limit);
}

function stripLeadingArticle(norm) {
  return norm.replace(/^(?:the|a|o|os|as|los|las|le|la|les)\s+/, '').trim();
}

function tokenJaccard(a, b) {
  const setA = new Set(a.split(' ').filter(Boolean));
  const setB = new Set(b.split(' ').filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  return inter / (setA.size + setB.size - inter);
}

export function pickBestArtistMatch(queryName, candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const target = normalizeText(queryName);
  const targetNoArticle = stripLeadingArticle(target);

  // 1. Exact normalized match (highest nb_fan wins ties)
  const exactMatches = candidates
    .filter((c) => normalizeText(c.name) === target)
    .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
  if (exactMatches.length > 0) return exactMatches[0];

  // 2. Match ignoring leading article ("The Strokes" vs "Strokes")
  const articleMatches = candidates
    .filter((c) => stripLeadingArticle(normalizeText(c.name)) === targetNoArticle)
    .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
  if (articleMatches.length > 0) return articleMatches[0];

  // 3. Strong token similarity
  let best = null;
  let bestScore = 0;
  for (const c of candidates) {
    const cNorm = normalizeText(c.name);
    const jaccard = tokenJaccard(target, cNorm);
    if (jaccard < 0.6) continue;
    const score = jaccard * 100 + Math.log10((c.nb_fan || 1) + 10);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export class DeezerClient {
  constructor({ cache = null, useCache = true, concurrency = 3 } = {}) {
    this.cache = useCache ? cache : null;
    this.concurrency = concurrency;
    this.active = 0;
    this.queue = [];
  }

  enqueue(fn) {
    return new Promise((resolve, reject) => {
      const run = async () => {
        this.active++;
        try {
          resolve(await fn());
        } catch (err) {
          reject(err);
        } finally {
          this.active--;
          const next = this.queue.shift();
          if (next) next();
        }
      };

      if (this.active < this.concurrency) {
        run();
      } else {
        this.queue.push(run);
      }
    });
  }

  async fetchJson(path, cacheKey, ttlMs, attempt = 0) {
    if (this.cache && cacheKey) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    const result = await this.enqueue(async () => {
      const res = await fetch(`${DEEZER_API_BASE}${path}`);
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const delay = 700 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delay));
        return null; // signal retry outside semaphore
      }
      if (!res.ok) {
        throw new Error(`Deezer API HTTP ${res.status} em ${path}`);
      }
      const data = await res.json();
      // Deezer signals rate-limit quota exceeded with HTTP 200 and { error: { code: 4 } }
      if (data?.error?.code === 4 && attempt < 4) {
        const delay = 1000 * Math.pow(1.7, attempt);
        await new Promise((r) => setTimeout(r, delay));
        return null;
      }
      if (data?.error) {
        throw new Error(`Deezer API erro (${data.error.code}): ${data.error.message}`);
      }
      return data;
    });

    if (result === null) {
      return this.fetchJson(path, cacheKey, ttlMs, attempt + 1);
    }

    if (this.cache && cacheKey) {
      this.cache.set(cacheKey, result, ttlMs);
    }
    return result;
  }

  async searchArtist(name) {
    const norm = normalizeText(name);
    if (!norm) return null;
    const cacheKey = `deezer:search:v2:${norm}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    try {
      const data = await this.fetchJson(
        `/search/artist?q=${encodeURIComponent(name)}&limit=10`,
        null,
        0
      );
      const match = pickBestArtistMatch(name, data?.data || []);
      const simplified = match
        ? {
            id: match.id,
            name: match.name,
            image: match.picture_medium || match.picture_big || match.picture || '',
            nb_fan: match.nb_fan || 0,
            nb_album: match.nb_album || 0,
          }
        : null;
      if (this.cache) {
        this.cache.set(cacheKey, simplified, TTL_ARTIST_SEARCH);
      }
      return simplified;
    } catch {
      return null;
    }
  }

  async searchArtists(query, limit = 8) {
    const clean = String(query || '').trim();
    const norm = normalizeText(clean);
    if (!norm) return [];
    const cacheKey = `deezer:search-artists:${norm}:${limit}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    try {
      const data = await this.fetchJson(
        `/search/artist?q=${encodeURIComponent(clean)}&limit=${Math.min(limit * 2, 20)}`,
        null,
        0
      );
      const seen = new Set();
      const results = [];
      for (const a of data?.data || []) {
        if (!a?.name) continue;
        const aNorm = normalizeText(a.name);
        if (!aNorm || seen.has(aNorm)) continue;
        seen.add(aNorm);
        results.push({
          id: a.id || null,
          name: a.name,
          image: a.picture_medium || a.picture_big || a.picture || '',
          fans: a.nb_fan || 0,
        });
        if (results.length >= limit) break;
      }
      if (this.cache) {
        this.cache.set(cacheKey, results, 24 * 60 * 60 * 1000);
      }
      return results;
    } catch {
      return [];
    }
  }

  async searchAlbums(query, limit = 20) {
    const clean = String(query || '').trim();
    if (!clean) return [];
    const cacheKey = `deezer:search-album:${normalizeText(clean)}:${limit}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    try {
      const data = await this.fetchJson(
        `/search/album?q=${encodeURIComponent(clean)}&limit=${Math.min(limit * 2, 40)}`,
        null,
        0
      );

      const seen = new Set();
      const results = [];
      for (const al of data?.data || []) {
        if (!al?.title || !al?.artist?.name) continue;
        const type = String(al.record_type || 'album').toLowerCase();
        // Skip 1-2 track singles so album/EP search stays clean
        if (type === 'single' && (al.nb_tracks || 0) <= 3) continue;
        if (type === 'compile') continue;

        const key = makeAlbumKey(al.artist.name, al.title);
        if (seen.has(key)) continue;
        seen.add(key);

        results.push({
          albumKey: key,
          deezerAlbumId: al.id,
          artistId: al.artist.id,
          artist: al.artist.name,
          title: al.title,
          cover: al.cover_big || al.cover_medium || al.cover || '',
          nbTracks: al.nb_tracks || 0,
          recordType: type,
          year: '',
          duration: 0,
          genres: [],
          spotifyUrl: buildSpotifySearchUrl(al.artist.name, al.title),
        });
        if (results.length >= limit) break;
      }

      if (this.cache) {
        this.cache.set(cacheKey, results, TTL_ALBUMS);
      }
      return results;
    } catch {
      return [];
    }
  }

  async getRelatedArtists(artistId, limit = 25) {
    const cacheKey = `deezer:related:v2:${artistId}:${limit}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    try {
      const data = await this.fetchJson(
        `/artist/${artistId}/related?limit=${limit}`,
        null,
        0
      );
      const list = (data?.data || []).map((a) => ({
        id: a.id,
        name: a.name,
        image: a.picture_medium || a.picture_big || a.picture || '',
        nb_fan: a.nb_fan || 0,
        nb_album: a.nb_album || 0,
      }));
      if (this.cache) {
        this.cache.set(cacheKey, list, TTL_RELATED);
      }
      return list;
    } catch {
      return [];
    }
  }

  async getArtistAlbums(artistId, limit = 50) {
    const cacheKey = `deezer:albums:${artistId}:${limit}`;
    if (this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    try {
      const data = await this.fetchJson(
        `/artist/${artistId}/albums?limit=${limit}`,
        null,
        0
      );
      const list = (data?.data || []).map((al) => ({
        id: al.id,
        title: al.title,
        cover: al.cover_big || al.cover_medium || al.cover || '',
        release_date: al.release_date || '',
        record_type: al.record_type || 'album',
        fans: al.fans || 0,
        genre_id: al.genre_id || 0,
        link: al.link || '',
      }));
      if (this.cache) {
        this.cache.set(cacheKey, list, TTL_ALBUMS);
      }
      return list;
    } catch {
      return [];
    }
  }

  async getTrackPreview(trackId) {
    if (!trackId) return '';
    try {
      const data = await this.fetchJson(`/track/${trackId}`, null, 0);
      return String(data?.preview || '');
    } catch {
      return '';
    }
  }

  async getAlbumDetails(albumId, { bypassCache = false } = {}) {
    const cacheKey = `deezer:album-detail:v4:${albumId}`;
    if (!bypassCache && this.cache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    try {
      const data = await this.fetchJson(`/album/${albumId}`, null, 0);
      const tracks = data.tracks?.data || [];
      const { topTracks, featuredArtists } = extractAlbumHighlights(tracks, data.artist?.name || '');
      const curatedTracks = pickCuratedTopTracks(tracks, 3);
      const details = {
        id: data.id,
        cover: data.cover_big || data.cover_xl || data.cover_medium || data.cover || '',
        duration: data.duration || 0,
        nb_tracks: data.nb_tracks || 0,
        fans: data.fans || 0,
        release_date: data.release_date || '',
        label: data.label || '',
        genres: (data.genres?.data || []).map((g) => g.name).filter(Boolean),
        topTracks,
        curatedTracks,
        featuredArtists,
        tracks: tracks.slice(0, 20).map((t) => ({
          id: t.id || null,
          title: t.title,
          rank: t.rank || 0,
          duration: t.duration || 0,
          preview: t.preview || '',
        })),
      };
      if (this.cache) {
        this.cache.set(cacheKey, details, TTL_ALBUM_DETAIL);
      }
      return details;
    } catch {
      return null;
    }
  }
}
