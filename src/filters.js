/**
 * Normalization, edition deduplication, and clutter filters for artists & albums.
 */

const EDITION_SUFFIX_PATTERNS = [
  /\s*[\(\[](?:super\s+)?deluxe(?:\s+(?:edition|version|reissue|remaster(?:ed)?))?[\)\]]/gi,
  /\s*[\(\[](?:expanded|collector'?s|special|legacy|bonus\s+track|complete|definitive|platinum|gold|standard|explicit|clean|international|japan(?:ese)?|uk|us)(?:\s+(?:edition|version|reissue))?[\)\]]/gi,
  /\s*[\(\[](?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+(?:edition|version|reissue))?[\)\]]/gi,
  /\s*[\(\[]\d+(?:th|st|nd|rd)?\s+anniversary(?:\s+(?:edition|version|reissue|deluxe))?[\)\]]/gi,
  /\s*[\(\[](?:edi[cç][aã]o\s+(?:especial|deluxe|comemorativa)|remasterizado(?:\s+\d{4})?)[\)\]]/gi,
  /\s*-\s*(?:deluxe|expanded|remaster(?:ed)?(?:\s+\d{4})?|special\s+edition|anniversary\s+edition).*$/gi,
];

const LIVE_PATTERNS = [
  /\b(?:live\s+(?:at|in|from|on|@)|in\s+concert|ao\s+vivo|ac[uú]stico|unplugged|mtv\s+unplugged|bbc\s+(?:sessions?|live)|tiny\s+desk|audiotree|kexp|spotify\s+(?:singles|sessions))\b/i,
  /[\(\[]\s*live\b[^\)\]]*[\)\]]/i,
  /\blive\s+recordings?\b/i,
];

const COMPILATION_OR_NOISE_PATTERNS = [
  /\b(?:greatest\s+hits|best\s+of|the\s+very\s+best|anthology|essential\s+collection|essentials|gold\s+collection|complete\s+recordings|singles\s+collection|collected|retrospective|box\s+set|os\s+grandes\s+sucessos|grandes\s+sucessos|perfil|millennium|novo\s+millennium|20\s+super\s+sucessos|s[eé]rie\s+gold|hits\s+collection|b[\s-]?sides(?:\s+(?:&|and)\s+rarities)?|rarities)\b/i,
  /\b(?:karaoke|instrumental\s+version|tribute\s+to|commentary|track\s+by\s+track|sped\s+up|slowed\s+\+\s+reverb)\b/i,
];

export function normalizeText(value) {
  if (!value) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripEditionSuffixes(title) {
  if (!title) return '';
  let clean = String(title).trim();
  let prev;
  do {
    prev = clean;
    for (const pattern of EDITION_SUFFIX_PATTERNS) {
      clean = clean.replace(pattern, '').trim();
    }
  } while (clean !== prev);
  return clean || String(title).trim();
}

export function makeAlbumKey(artistName, albumTitle) {
  const artist = normalizeText(artistName);
  const album = normalizeText(stripEditionSuffixes(albumTitle));
  return `${artist}::${album}`;
}

export function isLiveAlbum(title) {
  if (!title) return false;
  return LIVE_PATTERNS.some((rx) => rx.test(title));
}

export function isCompilationOrNoise(title) {
  if (!title) return false;
  return COMPILATION_OR_NOISE_PATTERNS.some((rx) => rx.test(title));
}

export function isEditionVariant(title) {
  if (!title) return false;
  return stripEditionSuffixes(title).length < String(title).trim().length;
}

export function isValidDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  if (dateStr.startsWith('0000')) return false;
  const ts = Date.parse(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(ts);
}

/**
 * Filter raw artist albums (studio albums only by default) and deduplicate
 * Deluxe / Remastered / Anniversary variants, keeping the cleanest/strongest edition.
 */
export function filterAndDedupeAlbums(albums, artistName, options = {}) {
  const {
    includeLive = false,
    includeEps = false,
    excludedAlbumKeys = new Set(),
  } = options;

  const allowedTypes = includeEps ? new Set(['album', 'ep']) : new Set(['album']);
  const groups = new Map();

  for (const album of albums) {
    if (!album || !album.title) continue;
    const recordType = String(album.record_type || 'album').toLowerCase();
    if (!allowedTypes.has(recordType)) continue;
    if (!includeLive && isLiveAlbum(album.title)) continue;
    if (isCompilationOrNoise(album.title)) continue;

    const key = makeAlbumKey(artistName, album.title);
    if (excludedAlbumKeys.has(key)) continue;

    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, album);
      continue;
    }

    // Prefer the canonical (non-deluxe/non-remaster) edition if fan counts are comparable,
    // otherwise keep the higher-fan edition.
    const existingIsVariant = isEditionVariant(existing.title);
    const candidateIsVariant = isEditionVariant(album.title);
    const existingFans = existing.fans || 0;
    const candidateFans = album.fans || 0;

    if (existingIsVariant && !candidateIsVariant && candidateFans >= existingFans * 0.25) {
      groups.set(key, album);
    } else if (!existingIsVariant && candidateIsVariant) {
      if (candidateFans > existingFans * 4) {
        groups.set(key, album);
      }
    } else if (candidateFans > existingFans) {
      groups.set(key, album);
    }
  }

  return Array.from(groups.values());
}

export function buildSpotifySearchUrl(artistName, albumTitle) {
  const cleanTitle = stripEditionSuffixes(albumTitle);
  const query = `${artistName} ${cleanTitle}`.trim();
  return `https://open.spotify.com/search/${encodeURIComponent(query)}/albums`;
}
