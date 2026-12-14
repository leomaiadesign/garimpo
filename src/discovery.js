import {
  normalizeText,
  makeAlbumKey,
  filterAndDedupeAlbums,
  isValidDate,
  buildSpotifySearchUrl,
} from './filters.js';
import { getDailyFreshnessFactor, getDailyArtistCooldown } from './profile.js';

/**
 * Sweet-spot curve for "Lado B" (outside the bubble) discovery.
 * Rewards real underground / cult / mid-indie artists while damping mega-mainstream stars
 * and tiny misattributed uploads.
 */
export function nicheMultiplier(nbFan) {
  const fans = Number(nbFan) || 0;
  if (fans < 150) return 0.25;
  if (fans < 1000) return 0.85;
  if (fans <= 60_000) return 1.35;
  if (fans <= 180_000) return 1.0;
  if (fans <= 400_000) return 0.55;
  return 0.2;
}

export function daysBetween(dateStr, nowDate = new Date()) {
  if (!isValidDate(dateStr)) return Infinity;
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  const diff = nowDate.getTime() - ms;
  return Math.floor(diff / (24 * 60 * 60 * 1000));
}

/**
 * Greedily re-order ranked items with soft diminishing returns on repeated seed clusters,
 * so multi-genre taste profiles get balanced recommendations across all vibes.
 */
export function diversifyBySeeds(items, getSeeds, maxItems, decay = 0.62) {
  const remaining = [...items];
  const selected = [];
  const seedCounts = new Map();

  while (selected.length < maxItems && remaining.length > 0) {
    let bestIdx = 0;
    let bestAdjusted = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const seeds = getSeeds(item) || [];
      let avgPenalty = 1;
      if (seeds.length > 0) {
        let sumPenalty = 0;
        for (const s of seeds) {
          const count = seedCounts.get(s) || 0;
          sumPenalty += Math.pow(decay, count);
        }
        avgPenalty = sumPenalty / seeds.length;
      }
      const adjusted = (item.score || 1) * avgPenalty;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIdx = i;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    selected.push(chosen);
    for (const s of getSeeds(chosen) || []) {
      seedCounts.set(s, (seedCounts.get(s) || 0) + 1);
    }
  }

  return selected;
}

/**
 * Resolve seed artists (and optional extra followed artists) into Deezer IDs
 * and build the 1-hop related artist overlap graph.
 */
export async function buildTasteGraph({
  seeds,
  allKnownTopNames = [],
  followedArtists = [],
  dislikedArtistNames = new Set(),
  deezer,
  onProgress = () => {},
}) {
  const knownTopNames = new Set(
    [...seeds.map((s) => s.name), ...allKnownTopNames].map(normalizeText).filter(Boolean)
  );
  const followedNames = new Set(
    followedArtists.map((a) => normalizeText(a.name)).filter(Boolean)
  );
  const dislikedNames = new Set(
    Array.from(dislikedArtistNames || []).map(normalizeText).filter(Boolean)
  );

  onProgress(`Mapeando ${seeds.length} artistas base no catálogo musical...`);
  const resolvedSeeds = [];
  const knownIds = new Set();

  let done = 0;
  await Promise.all(
    seeds.map(async (seed) => {
      const match = await deezer.searchArtist(seed.name);
      done++;
      if (match) {
        resolvedSeeds.push({
          ...seed,
          deezerId: match.id,
          deezerName: match.name,
          nb_fan: match.nb_fan,
        });
        knownIds.add(match.id);
        knownTopNames.add(normalizeText(match.name));
      }
      onProgress(`Mapeando artistas base (${done}/${seeds.length})...`);
    })
  );

  // Preserve original seed ranking order
  resolvedSeeds.sort((a, b) => (a.rank || 999) - (b.rank || 999));

  // Optionally resolve up to 10 extra followed artists (not already in seeds) for new releases
  const extraFollowed = followedArtists
    .filter((f) => !knownTopNames.has(normalizeText(f.name)))
    .slice(0, 10);

  const resolvedFollowed = [];
  if (extraFollowed.length > 0) {
    await Promise.all(
      extraFollowed.map(async (f) => {
        const match = await deezer.searchArtist(f.name);
        if (match && !knownIds.has(match.id)) {
          resolvedFollowed.push({
            name: f.name,
            deezerId: match.id,
            deezerName: match.name,
            nb_fan: match.nb_fan,
            isFollowed: true,
          });
        }
      })
    );
  }

  // Build 1-hop related artist graph
  const candidatesMap = new Map();
  let relDone = 0;
  onProgress(`Cruzando artistas parecidos (0/${resolvedSeeds.length})...`);

  await Promise.all(
    resolvedSeeds.map(async (seed) => {
      const related = await deezer.getRelatedArtists(seed.deezerId, 25);
      relDone++;
      onProgress(`Cruzando artistas parecidos (${relDone}/${resolvedSeeds.length})...`);

      related.forEach((rel, pos) => {
        const norm = normalizeText(rel.name);
        if (knownIds.has(rel.id) || knownTopNames.has(norm) || dislikedNames.has(norm)) return;

        const posDecay = 1 / (1 + pos * 0.12);
        const contribution = (seed.weight || 1) * posDecay;

        let entry = candidatesMap.get(rel.id);
        if (!entry) {
          entry = {
            id: rel.id,
            name: rel.name,
            nb_fan: rel.nb_fan || 0,
            nb_album: rel.nb_album || 0,
            isFollowed: followedNames.has(norm),
            connectedSeeds: new Map(),
            weightedSum: 0,
          };
          candidatesMap.set(rel.id, entry);
        }

        const prev = entry.connectedSeeds.get(seed.name) || 0;
        if (contribution > prev) {
          entry.weightedSum += contribution - prev;
          entry.connectedSeeds.set(seed.name, contribution);
        }
      });
    })
  );

  // Rank 1-hop candidates by multi-seed overlap + weighted strength + gentle popularity
  const firstHopRanked = Array.from(candidatesMap.values())
    .map((c) => {
      const overlap = c.connectedSeeds.size;
      const overlapBoost = Math.pow(overlap, 1.55);
      const popFactor = Math.log10(Math.max(c.nb_fan, 10) + 10);
      const score = overlapBoost * c.weightedSum * (0.6 + 0.12 * popFactor);
      const orderedSeeds = Array.from(c.connectedSeeds.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name]) => name);

      return {
        ...c,
        overlapCount: overlap,
        seedNames: orderedSeeds,
        score,
      };
    })
    .sort((a, b) => b.score - a.score);

  return {
    resolvedSeeds,
    resolvedFollowed,
    knownIds,
    knownTopNames,
    followedNames,
    dislikedNames,
    firstHopRanked,
    firstHopIds: new Set(firstHopRanked.map((a) => a.id)),
  };
}

/**
 * Enrich candidate albums with duration, track count, genres, and Spotify URL,
 * filtering out mislabeled 1-3 track singles unless includeEps is enabled.
 */
async function enrichAlbums(items, {
  deezer,
  spotify = null,
  limit = items.length,
  includeEps = false,
  resolveSpotifyLinks = true,
  onProgress = () => {},
}) {
  if (items.length === 0) return [];
  const candidatePool = items.slice(0, Math.min(items.length, limit + 4));
  onProgress(`Buscando detalhes dos álbuns (${candidatePool.length} candidatos)...`);

  const withDetails = await Promise.all(
    candidatePool.map(async (item) => {
      const details = await deezer.getAlbumDetails(item.deezerAlbumId);
      return {
        ...item,
        cover: details?.cover || item.cover || '',
        duration: details?.duration || 0,
        nbTracks: details?.nb_tracks || 0,
        genres: details?.genres || [],
        label: details?.label || '',
        topTracks: details?.topTracks || [],
        curatedTracks: details?.curatedTracks || [],
        featuredArtists: details?.featuredArtists || [],
        tracks: details?.tracks || [],
      };
    })
  );

  // Filter out mislabeled singles (1-3 tracks) when looking strictly for full albums
  const valid = includeEps
    ? withDetails
    : withDetails.filter((al) => al.nbTracks === 0 || al.nbTracks >= 4);

  const chosen = (valid.length > 0 ? valid : withDetails).slice(0, limit);

  if (resolveSpotifyLinks && spotify?.isAuthenticated()) {
    onProgress(`Resolvendo links diretos no Spotify (${chosen.length} álbuns)...`);
  }

  return Promise.all(
    chosen.map(async (item) => {
      const spotifyLink =
        resolveSpotifyLinks && spotify?.isAuthenticated()
          ? await spotify.findAlbumUrl(item.artist, item.title)
          : { url: buildSpotifySearchUrl(item.artist, item.title), exact: false };
      return {
        ...item,
        spotifyUrl: spotifyLink.url,
        spotifyExactMatch: spotifyLink.exact,
      };
    })
  );
}

/**
 * Mode 1: Essential studio albums from overlapping similar artists.
 */
export async function discoverEssenciais(graph, {
  deezer,
  spotify = null,
  limit = 10,
  maxPerArtist = 1,
  includeLive = false,
  includeEps = false,
  excludedAlbumKeys = new Set(),
  dailyImpressions = null,
  maxDailyAppearances = 5,
  rng = Math.random,
  resolveSpotifyLinks = true,
  onProgress = () => {},
}) {
  const poolSize = Math.min(graph.firstHopRanked.length, Math.max(limit * 3 + 12, 36));
  const topCandidates = diversifyBySeeds(
    graph.firstHopRanked.slice(0, Math.min(graph.firstHopRanked.length, 70)),
    (a) => a.seedNames,
    poolSize,
    0.72
  );

  onProgress(`Analisando discografias de ${topCandidates.length} artistas similares...`);
  const picks = [];

  await Promise.all(
    topCandidates.map(async (artist) => {
      const rawAlbums = await deezer.getArtistAlbums(artist.id, 50);
      const studioAlbums = filterAndDedupeAlbums(rawAlbums, artist.name, {
        includeLive,
        includeEps,
        excludedAlbumKeys,
      });

      if (studioAlbums.length === 0) return;

      // Rank artist's top studio albums, preferring albums not yet shown today and skipping >= daily cap
      const scoredAlbums = studioAlbums
        .sort((a, b) => {
          const fanDiff = (b.fans || 0) - (a.fans || 0);
          if (fanDiff !== 0) return fanDiff;
          return String(b.release_date || '').localeCompare(String(a.release_date || ''));
        })
        .slice(0, Math.max(3, maxPerArtist + 2))
        .map((al, rankIdx) => {
          const albumKey = makeAlbumKey(artist.name, al.title);
          const year = al.release_date ? al.release_date.slice(0, 4) : '';
          const freshness = getDailyFreshnessFactor(
            { albumKey, title: al.title, year },
            dailyImpressions,
            maxDailyAppearances
          );
          const rankWeight = rankIdx === 0 ? 1.0 : rankIdx === 1 ? 0.88 : 0.78;
          return { al, albumKey, year, freshness, rankWeight };
        })
        .filter((x) => x.freshness > 0)
        .sort((a, b) => b.freshness * b.rankWeight - a.freshness * a.rankWeight);

      const artistCooldown = getDailyArtistCooldown(artist.name, dailyImpressions);
      for (const { al, albumKey, year, freshness, rankWeight } of scoredAlbums.slice(0, maxPerArtist)) {
        const albumPopBoost = Math.log10((al.fans || 10) + 10);
        const jitter = dailyImpressions ? 0.95 + rng() * 0.1 : 1;
        picks.push({
          mode: 'essenciais',
          albumKey,
          deezerAlbumId: al.id,
          artistId: artist.id,
          artist: artist.name,
          artistFans: artist.nb_fan,
          title: al.title,
          cover: al.cover || '',
          releaseDate: al.release_date || '',
          year,
          recordType: al.record_type || 'album',
          albumFans: al.fans || 0,
          overlapCount: artist.overlapCount,
          connectedSeeds: artist.seedNames,
          score: artist.score * (0.75 + 0.08 * albumPopBoost) * rankWeight * freshness * artistCooldown * jitter,
        });
      }
    })
  );

  picks.sort((a, b) => b.score - a.score);
  const uniquePicks = dedupeCollabAlbums(picks);
  const diversePicks = diversifyBySeeds(uniquePicks, (p) => p.connectedSeeds, limit + 4, 0.65);

  return enrichAlbums(diversePicks, { deezer, spotify, limit, includeEps, resolveSpotifyLinks, onProgress });
}

/**
 * Mode 2: Recent album releases from your favorite/followed artists + top similar artists.
 */
export async function discoverLancamentos(graph, {
  deezer,
  spotify = null,
  limit = 10,
  days = 180,
  includeLive = false,
  includeEps = false,
  excludedAlbumKeys = new Set(),
  dailyImpressions = null,
  maxDailyAppearances = 5,
  resolveSpotifyLinks = true,
  now = new Date(),
  onProgress = () => {},
}) {
  const sources = [];
  const seenArtistIds = new Set();

  // Pool A: User's own top artists & followed artists
  for (const seed of graph.resolvedSeeds) {
    if (seenArtistIds.has(seed.deezerId)) continue;
    seenArtistIds.add(seed.deezerId);
    sources.push({
      id: seed.deezerId,
      name: seed.deezerName || seed.name,
      nb_fan: seed.nb_fan || 0,
      origin: 'your_artist',
      priority: 2,
      connectedSeeds: [seed.name],
    });
  }

  for (const fol of graph.resolvedFollowed) {
    if (seenArtistIds.has(fol.deezerId)) continue;
    seenArtistIds.add(fol.deezerId);
    sources.push({
      id: fol.deezerId,
      name: fol.deezerName || fol.name,
      nb_fan: fol.nb_fan || 0,
      origin: 'followed',
      priority: 1.8,
      connectedSeeds: [fol.name],
    });
  }

  // Pool B: Top overlapping similar artists (diversified across all taste clusters)
  const similarPool = diversifyBySeeds(
    graph.firstHopRanked.slice(0, Math.min(graph.firstHopRanked.length, 65)),
    (a) => a.seedNames,
    32,
    0.68
  );
  for (const sim of similarPool) {
    if (seenArtistIds.has(sim.id)) continue;
    seenArtistIds.add(sim.id);
    sources.push({
      id: sim.id,
      name: sim.name,
      nb_fan: sim.nb_fan || 0,
      origin: 'similar',
      priority: 1 + Math.min(sim.overlapCount, 5) * 0.12,
      connectedSeeds: sim.seedNames,
    });
  }

  onProgress(`Verificando lançamentos dos últimos ${days} dias (${sources.length} artistas)...`);
  const releasesMap = new Map();

  await Promise.all(
    sources.map(async (src) => {
      const rawAlbums = await deezer.getArtistAlbums(src.id, 25);
      const studioAlbums = filterAndDedupeAlbums(rawAlbums, src.name, {
        includeLive,
        includeEps,
        excludedAlbumKeys,
      });

      for (const al of studioAlbums) {
        if (!isValidDate(al.release_date)) continue;
        const ageDays = daysBetween(al.release_date, now);
        if (ageDays < 0 || ageDays > days) continue;

        const key = makeAlbumKey(src.name, al.title);
        const existing = releasesMap.get(key);
        if (existing && existing.priority >= src.priority) continue;

        releasesMap.set(key, {
          mode: 'lancamentos',
          albumKey: key,
          deezerAlbumId: al.id,
          artistId: src.id,
          artist: src.name,
          artistFans: src.nb_fan,
          title: al.title,
          cover: al.cover || '',
          releaseDate: al.release_date,
          year: al.release_date.slice(0, 4),
          daysAgo: ageDays,
          recordType: al.record_type || 'album',
          albumFans: al.fans || 0,
          origin: src.origin,
          priority: src.priority,
          connectedSeeds: src.connectedSeeds,
        });
      }
    })
  );

  const releases = Array.from(releasesMap.values())
    .map((rel) => ({
      ...rel,
      _freshness: getDailyFreshnessFactor(rel.albumKey, dailyImpressions, maxDailyAppearances),
    }))
    .filter((rel) => rel._freshness > 0)
    .sort((a, b) => {
      // Strongly prefer unseen-today releases first, then newest date within same freshness tier
      const tierA = a._freshness >= 0.99 ? 2 : a._freshness > 0.2 ? 1 : 0;
      const tierB = b._freshness >= 0.99 ? 2 : b._freshness > 0.2 ? 1 : 0;
      if (tierB !== tierA) return tierB - tierA;
      const dateDiff = b.releaseDate.localeCompare(a.releaseDate);
      if (dateDiff !== 0) return dateDiff;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return (b.albumFans || 0) - (a.albumFans || 0);
    })
    .map(({ _freshness, ...rel }) => rel);

  // Cap at 1 release per artist and deduplicate collab albums shared across artists
  const perArtistReleases = [];
  const seenReleaseArtists = new Set();
  for (const rel of dedupeCollabAlbums(releases)) {
    if (seenReleaseArtists.has(rel.artistId)) continue;
    seenReleaseArtists.add(rel.artistId);
    perArtistReleases.push(rel);
  }

  return enrichAlbums(perArtistReleases, { deezer, spotify, limit, includeEps, resolveSpotifyLinks, onProgress });
}

/**
 * Mode 3: "Lado B" — Less obvious / outside-the-bubble discoveries via 2-hop graph exploration
 * + niche sweet-spot scoring (plus ultra-niche 1-hop hidden gems).
 */
export async function discoverLadoB(graph, {
  deezer,
  spotify = null,
  limit = 10,
  includeLive = false,
  includeEps = false,
  excludedAlbumKeys = new Set(),
  excludedArtistIds = new Set(),
  dailyImpressions = null,
  maxDailyAppearances = 5,
  rng = Math.random,
  resolveSpotifyLinks = true,
  onProgress = () => {},
}) {
  // Choose diverse 1-hop bridge artists to venture into the 2nd degree
  const bridges = selectDiverseBridges(graph.firstHopRanked, 12);
  const topObviousFirstHopIds = new Set(graph.firstHopRanked.slice(0, 10).map((a) => a.id));

  const deepMap = new Map();
  let hopDone = 0;
  onProgress(`Explorando 2º grau para fugir do óbvio (0/${bridges.length})...`);

  await Promise.all(
    bridges.map(async (bridge) => {
      const secondHop = await deezer.getRelatedArtists(bridge.id, 20);
      hopDone++;
      onProgress(`Explorando 2º grau para fugir do óbvio (${hopDone}/${bridges.length})...`);

      secondHop.forEach((cand, pos) => {
        const norm = normalizeText(cand.name);
        if (graph.knownIds.has(cand.id) || graph.knownTopNames.has(norm)) return;
        if (graph.followedNames.has(norm) || graph.dislikedNames?.has(norm)) return;
        if (excludedArtistIds.has(cand.id)) return;
        // Skip the top most obvious 1-hop neighbors so Lado B truly explores further out
        if (topObviousFirstHopIds.has(cand.id) && (cand.nb_fan || 0) > 45_000) return;

        const posDecay = 1 / (1 + pos * 0.14);
        const stepScore = posDecay;

        let entry = deepMap.get(cand.id);
        if (!entry) {
          entry = {
            id: cand.id,
            name: cand.name,
            nb_fan: cand.nb_fan || 0,
            nb_album: cand.nb_album || 0,
            discoveryType: 'second_hop',
            bridges: new Map(),
            originSeeds: new Set(),
            rawStrength: 0,
          };
          deepMap.set(cand.id, entry);
        }

        const prev = entry.bridges.get(bridge.name) || 0;
        if (stepScore > prev) {
          entry.rawStrength += stepScore - prev;
          entry.bridges.set(bridge.name, stepScore);
        }
        for (const s of bridge.seedNames) {
          entry.originSeeds.add(s);
        }
      });
    })
  );

  // Also allow genuinely underground 1-hop gems (<= 45k fans) that weren't already used in Essenciais
  for (const cand of graph.firstHopRanked) {
    if (excludedArtistIds.has(cand.id) || cand.isFollowed) continue;
    if (cand.nb_fan < 200 || cand.nb_fan > 45_000) continue;
    if (deepMap.has(cand.id)) continue;

    deepMap.set(cand.id, {
      id: cand.id,
      name: cand.name,
      nb_fan: cand.nb_fan,
      nb_album: cand.nb_album,
      discoveryType: 'hidden_gem',
      bridges: new Map(),
      originSeeds: new Set(cand.seedNames),
      rawStrength: Math.min(cand.weightedSum, 1.5),
    });
  }

  const allScoredDeep = Array.from(deepMap.values())
    .map((c) => {
      const seedCount = Math.max(c.originSeeds.size, 1);
      const bridgeCount = c.bridges.size;
      const niche = nicheMultiplier(c.nb_fan);
      const depthBonus = c.discoveryType === 'second_hop' ? 1.15 : 1.0;
      const seedBoost = 1 + 0.45 * (seedCount - 1);
      const bridgeBonus = bridgeCount > 1 ? 1 + 0.35 * (bridgeCount - 1) : 1.0;
      const score = seedBoost * bridgeBonus * c.rawStrength * niche * depthBonus;

      const orderedBridges = Array.from(c.bridges.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name]) => name);

      return {
        ...c,
        orderedBridges,
        originSeedList: Array.from(c.originSeeds),
        score,
      };
    })
    .sort((a, b) => b.score - a.score);

  // Enforce true "fora da bolha" cap (<= 150k fans), widening to 400k only if pool is too sparse
  const nichePool = allScoredDeep.filter((c) => c.nb_fan <= 150_000);
  const rankedDeep =
    nichePool.length >= limit + 4
      ? nichePool
      : allScoredDeep.filter((c) => c.nb_fan <= 400_000);
  const finalDeepPool = rankedDeep.length > 0 ? rankedDeep : allScoredDeep;

  const poolSize = Math.min(finalDeepPool.length, Math.max(limit * 3 + 12, 38));
  const candidates = diversifyBySeeds(
    finalDeepPool.slice(0, Math.min(finalDeepPool.length, 80)),
    (a) => a.originSeedList,
    poolSize,
    0.52
  );

  onProgress(`Garimpando álbuns fora da bolha (${candidates.length} artistas)...`);
  const picks = [];

  await Promise.all(
    candidates.map(async (artist) => {
      const rawAlbums = await deezer.getArtistAlbums(artist.id, 40);
      const studioAlbums = filterAndDedupeAlbums(rawAlbums, artist.name, {
        includeLive,
        includeEps,
        excludedAlbumKeys,
      });

      if (studioAlbums.length === 0) return;

      // Pick the best eligible studio album not yet shown today (and below daily cap)
      const rankedAlbums = studioAlbums
        .sort((a, b) => {
          const fanDiff = (b.fans || 0) - (a.fans || 0);
          if (fanDiff !== 0) return fanDiff;
          return String(b.release_date || '').localeCompare(String(a.release_date || ''));
        })
        .slice(0, 3)
        .map((al, idx) => {
          const albumKey = makeAlbumKey(artist.name, al.title);
          const year = al.release_date ? al.release_date.slice(0, 4) : '';
          const freshness = getDailyFreshnessFactor(
            { albumKey, title: al.title, year },
            dailyImpressions,
            maxDailyAppearances
          );
          const rankWeight = idx === 0 ? 1.0 : idx === 1 ? 0.88 : 0.78;
          return { al, albumKey, year, freshness, rankWeight };
        })
        .filter((x) => x.freshness > 0)
        .sort((a, b) => b.freshness * b.rankWeight - a.freshness * a.rankWeight);

      if (rankedAlbums.length === 0) return;
      const { al, albumKey, year, freshness, rankWeight } = rankedAlbums[0];
      const artistCooldown = getDailyArtistCooldown(artist.name, dailyImpressions);
      const jitter = dailyImpressions ? 0.94 + rng() * 0.12 : 1;

      picks.push({
        mode: 'lado-b',
        albumKey,
        deezerAlbumId: al.id,
        artistId: artist.id,
        artist: artist.name,
        artistFans: artist.nb_fan,
        title: al.title,
        cover: al.cover || '',
        releaseDate: al.release_date || '',
        year,
        recordType: al.record_type || 'album',
        albumFans: al.fans || 0,
        discoveryType: artist.discoveryType,
        bridges: artist.orderedBridges.slice(0, 3),
        originSeeds: artist.originSeedList.slice(0, 4),
        score: artist.score * rankWeight * freshness * artistCooldown * jitter,
      });
    })
  );

  picks.sort((a, b) => b.score - a.score);
  const uniquePicks = dedupeCollabAlbums(picks);
  const diversePicks = diversifyBySeeds(uniquePicks, (p) => p.originSeeds, limit + 4, 0.58);

  return enrichAlbums(diversePicks, { deezer, spotify, limit, includeEps, resolveSpotifyLinks, onProgress });
}

/**
 * Remove duplicate collab albums credited under multiple artists
 * (e.g. "Without Warning" appearing under both 21 Savage and Offset).
 */
function dedupeCollabAlbums(items) {
  const seenIds = new Set();
  const seenTitleYear = new Set();
  const out = [];
  for (const item of items) {
    const idKey = item.deezerAlbumId;
    const titleYearKey = `${normalizeText(item.title)}::${item.year || ''}`;
    if ((idKey && seenIds.has(idKey)) || (item.title && seenTitleYear.has(titleYearKey))) {
      continue;
    }
    if (idKey) seenIds.add(idKey);
    if (item.title) seenTitleYear.add(titleYearKey);
    out.push(item);
  }
  return out;
}

/**
 * Select diverse 1-hop bridge artists covering multiple seeds and avoiding megastar monopoly.
 */
function selectDiverseBridges(firstHopRanked, maxBridges = 12) {
  const weighted = firstHopRanked
    .slice(0, 50)
    .map((artist) => {
      const fanPenalty = artist.nb_fan > 1_500_000 ? 0.55 : artist.nb_fan < 500 ? 0.4 : 1.0;
      return { ...artist, score: artist.score * fanPenalty };
    })
    .sort((a, b) => b.score - a.score);

  return diversifyBySeeds(weighted, (a) => a.seedNames, maxBridges, 0.52);
}
