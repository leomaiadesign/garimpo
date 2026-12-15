import { normalizeText } from '../src/filters.js';

export function artistImageUrl(artist) {
  if (artist?.image) return String(artist.image);
  if (artist?.picture_medium) return String(artist.picture_medium);
  if (artist?.picture_big) return String(artist.picture_big);
  if (artist?.picture) return String(artist.picture);
  if (artist?.id) return `https://api.deezer.com/artist/${artist.id}/image?size=medium`;
  return '';
}

const RAW_STARTERS = [
  { id: 399, name: 'Radiohead', fans: 4142849 },
  { id: 525046, name: 'Kendrick Lamar', fans: 6226811 },
  { id: 9635624, name: 'Billie Eilish', fans: 9346170 },
  { id: 3543, name: 'Chico Buarque', fans: 1011550 },
  { id: 10583405, name: 'Bad Bunny', fans: 8123998 },
  { id: 1350335, name: 'Frank Ocean', fans: 1288033 },
  { id: 27, name: 'Daft Punk', fans: 5258280 },
  { id: 8691, name: 'Charlie Brown Jr.', fans: 4016662 },
  { id: 1182, name: 'Arctic Monkeys', fans: 5000246 },
  { id: 4495513, name: 'Travis Scott', fans: 3177001 },
  { id: 4050205, name: 'The Weeknd', fans: 14876741 },
  { id: 6659564, name: 'Tim Bernardes', fans: 40573 },
  { id: 155887202, name: 'Milo J', fans: 112902 },
  { id: 5531258, name: 'SZA', fans: 1358775 },
  { id: 76053262, name: 'Fred again..', fans: 129952 },
  { id: 4633500, name: "BK'", fans: 431894 },
  { id: 134790, name: 'Tame Impala', fans: 1195826 },
  { id: 1194083, name: 'Tyler, The Creator', fans: 1407099 },
  { id: 12246, name: 'Taylor Swift', fans: 12821034 },
  { id: 4917, name: 'Jorge Ben Jor', fans: 507372 },
  { id: 554792, name: 'Rosalía', fans: 1077223 },
  { id: 9052, name: 'Amy Winehouse', fans: 3896400 },
  { id: 1910, name: 'Miles Davis', fans: 1121995 },
  { id: 4390053, name: 'Anitta', fans: 7431510 },
];

export const STARTER_ARTISTS = RAW_STARTERS.map((a) => ({
  id: a.id,
  name: a.name,
  image: artistImageUrl(a),
  fans: a.fans,
}));

/**
 * Merge newly discovered/related artists into the onboarding wall without duplicates.
 * Supports:
 * - insertPosition = 'after' (default): inserts right after the matching artist (by ID or normalized name)
 * - insertPosition = 'append': always appends to the end of the wall
 * - insertPosition = 'prepend' (or insertAtStart = true): inserts at the top of the wall
 */
export function mergeExpandedArtists(
  currentList,
  incomingList,
  {
    afterArtistId = null,
    afterArtistName = '',
    maxInsert = 6,
    insertAtStart = false,
    insertPosition = insertAtStart ? 'prepend' : 'after',
  } = {}
) {
  const base = Array.isArray(currentList) ? [...currentList] : [];
  const seenIds = new Set(base.map((a) => Number(a.id)).filter(Boolean));
  const seenNames = new Set(base.map((a) => normalizeText(a.name)).filter(Boolean));

  const inserted = [];
  for (const raw of incomingList || []) {
    if (!raw?.name) continue;
    const id = raw.id ? Number(raw.id) : null;
    const norm = normalizeText(raw.name);
    if (!norm || seenNames.has(norm) || (id && seenIds.has(id))) continue;

    seenNames.add(norm);
    if (id) seenIds.add(id);

    inserted.push({
      id,
      name: String(raw.name).trim(),
      image: artistImageUrl(raw),
      fans: Number(raw.fans ?? raw.nb_fan ?? 0),
    });

    if (inserted.length >= maxInsert) break;
  }

  if (inserted.length === 0) {
    return { list: base, inserted: [] };
  }

  if (insertAtStart || insertPosition === 'prepend') {
    return { list: [...inserted, ...base], inserted };
  }

  if (insertPosition === 'append') {
    return { list: [...base, ...inserted], inserted };
  }

  const targetNameNorm = afterArtistName ? normalizeText(afterArtistName) : '';
  let anchorIdx = -1;
  if (afterArtistId != null) {
    anchorIdx = base.findIndex((a) => Number(a.id) === Number(afterArtistId));
  }
  if (anchorIdx < 0 && targetNameNorm) {
    anchorIdx = base.findIndex((a) => normalizeText(a.name) === targetNameNorm);
  }
  if (anchorIdx >= 0) {
    const next = [...base];
    next.splice(anchorIdx + 1, 0, ...inserted);
    return { list: next, inserted };
  }

  return { list: [...base, ...inserted], inserted };
}
