import { normalizeText } from './filters.js';

export const RATING_SCALE = [
  {
    score: 1,
    label: 'Não rolou',
    quote: 'Passou bem longe do que me toca — melhor seguir outro caminho.',
    impact: 'negative',
    seedWeight: 0,
    impactText: 'Evita novos discos desse artista nas próximas buscas.',
    color: 'red',
  },
  {
    score: 2,
    label: 'Não conectou',
    quote: 'Difícil de engatar do começo ao fim.',
    impact: 'negative',
    seedWeight: 0,
    impactText: 'Evita novos discos desse artista nas próximas buscas.',
    color: 'red',
  },
  {
    score: 3,
    label: 'Fraco',
    quote: 'Poucos momentos salvaram a experiência.',
    impact: 'negative',
    seedWeight: 0,
    impactText: 'Evita novos discos desse artista nas próximas buscas.',
    color: 'red',
  },
  {
    score: 4,
    label: 'Morno',
    quote: 'Ok de fundo, mas não deu vontade de voltar.',
    impact: 'negative',
    seedWeight: 0,
    impactText: 'Sinal negativo leve — não puxa mais discos desse artista.',
    color: 'amber',
  },
  {
    score: 5,
    label: 'Mediano',
    quote: 'Tem ideias interessantes, mas não chegou a me ganhar.',
    impact: 'neutral',
    seedWeight: 0,
    impactText: 'Neutro — fica só no histórico, sem alterar seu perfil.',
    color: 'amber',
  },
  {
    score: 6,
    label: 'Legal',
    quote: 'Boa audição — valeu conhecer, sem virar obsessão.',
    impact: 'neutral',
    seedWeight: 0,
    impactText: 'Neutro — fica só no histórico, sem alterar seu perfil.',
    color: 'cyan',
  },
  {
    score: 7,
    label: 'Curti muito',
    quote: 'Disco consistente, entrou no radar com prazer.',
    impact: 'positive',
    seedWeight: 0.45,
    impactText: 'Adiciona o artista ao seu perfil musical (peso leve).',
    color: 'cyan',
  },
  {
    score: 8,
    label: 'Marcante',
    quote: 'Me pegou de verdade — quero explorar mais nessa linha.',
    impact: 'positive',
    seedWeight: 0.72,
    impactText: 'Adiciona o artista ao seu perfil musical (peso médio).',
    color: 'green',
  },
  {
    score: 9,
    label: 'Incrível',
    quote: 'Daqueles que ficam ecoando na cabeça dias depois.',
    impact: 'positive',
    seedWeight: 0.95,
    impactText: 'Adiciona o artista ao seu perfil musical (peso alto).',
    color: 'green',
  },
  {
    score: 10,
    label: 'Obra-prima',
    quote: 'Experiência transformadora — entrou pra história pessoal.',
    impact: 'positive',
    seedWeight: 1.15,
    impactText: 'Entra com peso máximo no seu perfil e guia novas descobertas!',
    color: 'gold',
  },
];

export function clampRating(value) {
  const n = Number.parseInt(String(value), 10);
  if (Number.isNaN(n)) return null;
  return Math.max(1, Math.min(10, n));
}

export function getRatingMeta(score) {
  const clamped = clampRating(score);
  if (!clamped) return null;
  return RATING_SCALE[clamped - 1];
}

/**
 * Derive boosted artist seeds (rating >= 7) and disliked artists (rating <= 4)
 * from the user's saved album history.
 */
export function extractProfileFeedback(historyItems = {}) {
  const byArtist = new Map();

  for (const item of Object.values(historyItems || {})) {
    if (!item || !item.artist) continue;
    const rating = clampRating(item.rating);
    if (!rating) continue;

    const norm = normalizeText(item.artist);
    if (!norm) continue;

    let entry = byArtist.get(norm);
    if (!entry) {
      entry = {
        norm,
        name: item.artist,
        maxRating: rating,
        minRating: rating,
        lovedCount: 0,
        dislikedCount: 0,
      };
      byArtist.set(norm, entry);
    }

    if (rating > entry.maxRating) entry.maxRating = rating;
    if (rating < entry.minRating) entry.minRating = rating;
    if (rating >= 7) entry.lovedCount++;
    if (rating <= 4) entry.dislikedCount++;
  }

  const boostedSeeds = [];
  const dislikedArtistNames = new Set();
  const dislikedArtists = [];

  for (const entry of byArtist.values()) {
    if (entry.maxRating >= 7) {
      const meta = getRatingMeta(entry.maxRating);
      const multiBonus = Math.min(0.24, Math.max(0, entry.lovedCount - 1) * 0.08);
      boostedSeeds.push({
        name: entry.name,
        weight: (meta?.seedWeight || 0.5) + multiBonus,
        rating: entry.maxRating,
        fromRating: true,
      });
    } else if (entry.minRating <= 4) {
      dislikedArtistNames.add(entry.norm);
      dislikedArtists.push({
        name: entry.name,
        rating: entry.minRating,
      });
    }
  }

  boostedSeeds.sort((a, b) => b.weight - a.weight);

  return {
    boostedSeeds,
    dislikedArtistNames,
    dislikedArtists,
  };
}

/**
 * Merge user-rated favorite artists into the active discovery seed list without duplicating
 * existing Spotify seeds (instead amplifying existing ones and adding new discoveries).
 */
export function mergeRatedSeeds(baseSeeds, boostedSeeds, maxExtraSeeds = 6) {
  const merged = baseSeeds.map((s) => ({ ...s }));
  const indexByNorm = new Map();
  merged.forEach((s, idx) => {
    const norm = normalizeText(s.name);
    if (norm) indexByNorm.set(norm, idx);
  });

  let added = 0;
  for (const rated of boostedSeeds) {
    const norm = normalizeText(rated.name);
    if (!norm) continue;
    if (indexByNorm.has(norm)) {
      const idx = indexByNorm.get(norm);
      merged[idx].weight = (merged[idx].weight || 0.5) + rated.weight * 0.35;
      merged[idx].ratingBoost = rated.rating;
    } else if (added < maxExtraSeeds) {
      merged.push({
        name: rated.name,
        rank: merged.length + 1,
        weight: rated.weight,
        rating: rated.rating,
        fromRating: true,
      });
      indexByNorm.set(norm, merged.length - 1);
      added++;
    }
  }

  return merged;
}

/**
 * Compute freshness penalty for an album based on today's impressions.
 * - Unseen today (count === 0): 1.0 (full priority)
 * - Shown >= maxDailyAppearances (default 5): 0 (hard excluded for the rest of today)
 * - Shown in the immediately previous run: strong cooldown (0.18) so every new search shows fresh picks
 * - Shown earlier today: progressive decay (0.52^count)
 */
export function getDailyFreshnessFactor(albumOrKey, dailyImpressions, maxDailyAppearances = 5) {
  if (!dailyImpressions?.albums || !albumOrKey) return 1;
  const albumKey = typeof albumOrKey === 'string' ? albumOrKey : albumOrKey.albumKey;
  const entry = albumKey ? dailyImpressions.albums[albumKey] : null;

  // Also check cross-artist collab key (`title::year`) so a collab album doesn't repeat under a co-artist
  let tyEntry = null;
  if (typeof albumOrKey === 'object' && albumOrKey.title && dailyImpressions.titleYears) {
    const tyKey = `${normalizeText(albumOrKey.title)}::${albumOrKey.year || ''}`;
    tyEntry = dailyImpressions.titleYears[tyKey] || null;
  }

  const count = Math.max(entry?.count || 0, tyEntry?.count || 0);
  const lastRun = Math.max(entry?.lastRun || 0, tyEntry?.lastRun || 0);

  if (count === 0) return 1;
  if (count >= maxDailyAppearances) return 0;

  const justShown = dailyImpressions.runSeq > 0 && lastRun === dailyImpressions.runSeq;
  const decay = Math.pow(0.52, count);
  return justShown ? Math.min(decay, 0.18) : decay;
}

/**
 * Soft cooldown for artists already shown in recent runs today,
 * so consecutive searches surface fresh artists as well as fresh albums.
 */
export function getDailyArtistCooldown(artistName, dailyImpressions) {
  if (!dailyImpressions?.artists || !artistName) return 1;
  const norm = normalizeText(artistName);
  const entry = dailyImpressions.artists[norm];
  if (!entry || !entry.count) return 1;
  const justShown = dailyImpressions.runSeq > 0 && entry.lastRun === dailyImpressions.runSeq;
  const decay = Math.pow(0.72, entry.count);
  return justShown ? Math.min(decay, 0.3) : decay;
}

/**
 * Filter out albums that already hit today's hard cap (`count >= maxDailyAppearances`),
 * gracefully falling back to the least-shown items only if excluding would leave fewer than `minKeep`.
 */
export function filterByDailyCap(items, dailyImpressions, { maxDailyAppearances = 5, minKeep = 1 } = {}) {
  if (!dailyImpressions?.albums || items.length === 0) return items;

  const eligible = items.filter((item) => {
    const count = dailyImpressions.albums[item.albumKey]?.count || 0;
    return count < maxDailyAppearances;
  });

  if (eligible.length >= Math.min(minKeep, items.length)) {
    return eligible;
  }
  return eligible;
}
