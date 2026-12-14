import {
  normalizeText,
  makeAlbumKey,
  filterAndDedupeAlbums,
  buildSpotifySearchUrl,
} from './filters.js';
import { getDailyFreshnessFactor } from './profile.js';

/**
 * Curated sonic & emotional territories designed for deep, feeling-first album discovery.
 * Each territory lists genre cues used to detect whether the user ALREADY listens to it
 * (so "Opostos ao seu gosto" avoids worlds the user already inhabits).
 */
export const TERRITORIES = [
  {
    id: 'latino-alma',
    name: 'Nova Cena Latina & Raiz Poética',
    shortName: 'Cena Latina',
    mood: 'confessional, orgânico, poético e visceral',
    description: 'Narrativa íntima, raízes sul-americanas, violão, melancolia e identidade crua — a linhagem emocional de nomes como Milo J e Natalia Lafourcade.',
    overlapKeywords: ['latin', 'latino', 'argentine', 'argentino', 'espanol', 'urbano latino', 'reggaeton', 'rock en espanol', 'nova trova', 'folklore argentino'],
    anchors: [
      'Natalia Lafourcade',
      'Silvana Estrada',
      'Jorge Drexler',
      'Gustavo Cerati',
      'Mon Laferte',
      'WOS',
      'Charly García',
      'Luis Alberto Spinetta',
      'Nathy Peluso',
      'El Cuarteto de Nos',
      'Vicente García',
      'C. Tangana',
    ],
  },
  {
    id: 'mpb-psicodelia',
    name: 'MPB Clássica & Psicodelia Brasileira',
    shortName: 'MPB & Psicodelia',
    mood: 'nostálgico, luminoso, afetivo e cinematográfico',
    description: 'Arranjos exuberantes, harmonias de arrepiar e discos-obra da música brasileira clássica e contemporânea.',
    overlapKeywords: ['mpb', 'bossa nova', 'tropicalia', 'samba', 'brazilian', 'brasileira', 'nova mpb', 'pagode'],
    anchors: [
      'Milton Nascimento',
      'Lô Borges',
      'Arthur Verocai',
      'Gal Costa',
      'Tim Bernardes',
      'Marcos Valle',
      'Novos Baianos',
      'Ana Frango Elétrico',
      'Secos & Molhados',
      'Sessa',
      'Jorge Ben Jor',
      'Caetano Veloso',
    ],
  },
  {
    id: 'jazz-alma',
    name: 'Jazz Espiritual & Nu-Jazz Noturno',
    shortName: 'Jazz Noturno',
    mood: 'noturno, hipnótico, quente e contemplativo',
    description: 'Instrumentação viva, calor analógico e atmosferas profundas — do jazz clássico intimista à cena londrina moderna.',
    overlapKeywords: ['jazz', 'nu jazz', 'bebop', 'bossa', 'smooth jazz', 'fusion', 'acid jazz'],
    anchors: [
      'Bill Evans',
      'Chet Baker',
      'Miles Davis',
      'Kamasi Washington',
      'Yussef Dayes',
      'Alfa Mist',
      'Nubya Garcia',
      'BADBADNOTGOOD',
      'Nala Sinephro',
      'Mulatu Astatke',
      'Robert Glasper',
      'Ahmad Jamal',
    ],
  },
  {
    id: 'trip-hop-dream',
    name: 'Trip-Hop, Dream Pop & Shoegaze',
    shortName: 'Dream Pop / Trip-Hop',
    mood: 'imersivo, etéreo, melancólico e hipnotizante',
    description: 'Paredes sonoras nebulosas, batidas lentas e vocais flutuantes feitos para ouvir de fone à noite.',
    overlapKeywords: ['shoegaze', 'dream pop', 'trip hop', 'downtempo', 'ethereal'],
    anchors: [
      'Portishead',
      'Massive Attack',
      'Beach House',
      'Slowdive',
      'Cocteau Twins',
      'Mazzy Star',
      'Cigarettes After Sex',
      'Men I Trust',
      'Air',
      'My Bloody Valentine',
      'Zero 7',
      'Khruangbin',
    ],
  },
  {
    id: 'pos-rock-folk',
    name: 'Pós-Rock, Art Rock & Folk Intimista',
    shortName: 'Art Rock / Folk',
    mood: 'catártico, intimista, épico e arrepiante',
    description: 'Crescendos emocionais, silêncios carregados e discos inteiros construídos como filmes sonoros.',
    overlapKeywords: ['post-rock', 'post rock', 'indie folk', 'folk', 'art rock', 'alt rock', 'alternative rock', 'indie rock', 'singer-songwriter'],
    anchors: [
      'Sigur Rós',
      'Bon Iver',
      'Sufjan Stevens',
      'Jeff Buckley',
      'Radiohead',
      'Nick Drake',
      'Fleet Foxes',
      'Explosions in the Sky',
      'Phoebe Bridgers',
      'Elliott Smith',
      'Agnes Obel',
      'The National',
    ],
  },
  {
    id: 'eletronica-cinema',
    name: 'Eletrônica Emocional & Ambient',
    shortName: 'Eletrônica / Ambient',
    mood: 'sensorial, melancólico, expansivo e cinematográfico',
    description: 'Eletrônica feita para sentir — texturas orgânicas, euforia melancólica e paisagens sonoras imersivas.',
    overlapKeywords: ['electronic', 'eletronica', 'edm', 'house', 'techno', 'ambient', 'idm', 'uk garage', 'drum and bass'],
    anchors: [
      'Four Tet',
      'Bonobo',
      'Burial',
      'Jamie xx',
      'Floating Points',
      'Boards of Canada',
      'Nils Frahm',
      'Ryuichi Sakamoto',
      'Caribou',
      'Jon Hopkins',
      'Röyksopp',
      'Bicep',
    ],
  },
  {
    id: 'asia-citypop',
    name: 'City Pop, Jazz Japonês & Indie Asiático',
    shortName: 'Japão & Ásia',
    mood: 'sonhador, nostálgico, delicado e urbano',
    description: 'Sofisticação melódica de Tóquio, violões etéreos, grooves nostálgicos e atmosferas fora do eixo ocidental.',
    overlapKeywords: ['j-pop', 'j-rock', 'city pop', 'japanese', 'k-pop', 'k-indie', 'shibuya-kei', 'anime'],
    anchors: [
      'Lamp',
      'Ichiko Aoba',
      'Nujabes',
      'Ryo Fukui',
      'Casiopea',
      'Masayoshi Takanaka',
      'Fishmans',
      'Haruomi Hosono',
      'Sunset Rollercoaster',
      'Hyukoh',
      'Anri',
      'Toe',
    ],
  },
  {
    id: 'africa-groove',
    name: 'Desert Blues, Afrobeat & Groove Africano',
    shortName: 'África & Saara',
    mood: 'pulsante, hipnótico, solar e espiritual',
    description: 'Guitarras hipnóticas do deserto do Saara, polirritmia hipnotizante e soul africano de alto impacto.',
    overlapKeywords: ['afrobeat', 'afrobeats', 'afropop', 'desert blues', 'tuareg', 'amapiano', 'african'],
    anchors: [
      'Tinariwen',
      'Mdou Moctar',
      'Fela Kuti',
      'Ali Farka Touré',
      'Oumou Sangaré',
      'Ebo Taylor',
      'SAULT',
      'Antibalas',
      'Bombino',
      'Tems',
      'Orchestra Baobab',
      'Seun Kuti',
    ],
  },
  {
    id: 'soul-classico',
    name: 'Soul Profundo & Funk Psicodélico',
    shortName: 'Soul Profundo',
    mood: 'visceral, humano, quente e atemporal',
    description: 'Vozes que rasgam a alma, arranjos de cordas e grooves quentes que atravessam décadas.',
    overlapKeywords: ['soul', 'neo soul', 'funk', 'motown', 'r&b', 'rnb', 'contemporary r&b', 'blues'],
    anchors: [
      'Marvin Gaye',
      'Curtis Mayfield',
      'Nina Simone',
      'Bill Withers',
      'Stevie Wonder',
      'Erykah Badu',
      'Funkadelic',
      'Otis Redding',
      'Michael Kiwanuka',
      'Black Pumas',
      'Leon Bridges',
      'Cleo Sol',
    ],
  },
  {
    id: 'hiphop-lirico',
    name: 'Hip-Hop Poético, Jazz Rap & Experimental',
    shortName: 'Jazz Rap / Poético',
    mood: 'lírico, inventivo, intenso e narrativo',
    description: 'Narrativa afiada, samples de jazz e álbuns conceituais — ideal para quem quase não escuta rap.',
    overlapKeywords: ['hip hop', 'rap', 'trap', 'drill', 'boom bap', 'gangster rap', 'melodic rap', 'brazilian hip hop', 'funk carioca'],
    anchors: [
      'MF DOOM',
      'A Tribe Called Quest',
      'Little Simz',
      'J Dilla',
      'Outkast',
      'Kendrick Lamar',
      'Criolo',
      'Sabotage',
      'Noname',
      'Madvillain',
      'Saba',
      'Common',
    ],
  },
  {
    id: 'indie-europeu',
    name: 'Indie Francês, Chanson & Pop Europeu',
    shortName: 'Indie Europeu',
    mood: 'elegante, solar, nostálgico e cinematográfico',
    description: 'Sintetizadores franceses, chanson moderna, grooves disco elegantes e pop europeu luminoso.',
    overlapKeywords: ['french pop', 'french indie', 'chanson', 'indie pop', 'synthpop', 'nu disco'],
    anchors: [
      "L'Impératrice",
      'Phoenix',
      'Sébastien Tellier',
      'La Femme',
      'Stromae',
      'Angèle',
      'Parcels',
      'Metronomy',
      'Daft Punk',
      'Polo & Pan',
      'Clara Luciani',
      'Air',
    ],
  },
  {
    id: 'dub-reggae',
    name: 'Dub Psicodélico, Reggae Raiz & Caribe',
    shortName: 'Dub & Reggae',
    mood: 'grave, orgânico, ensolarado e hipnótico',
    description: 'Graves profundos, ecos analógicos da Jamaica clássica e fusões modernas de reggae e dub.',
    overlapKeywords: ['reggae', 'dub', 'roots reggae', 'dancehall', 'ska'],
    anchors: [
      'King Tubby',
      'Augustus Pablo',
      'Bob Marley & The Wailers',
      'Lee "Scratch" Perry',
      'Burning Spear',
      'Dennis Brown',
      'The Congos',
      'Chronixx',
      'Protoje',
      'Koffee',
      'Steel Pulse',
      "Fat Freddy's Drop",
    ],
  },
  {
    id: 'neoclassico-piano',
    name: 'Neoclássico, Piano Minimalista & Trilhas',
    shortName: 'Neoclássico / Piano',
    mood: 'silencioso, cinematográfico, denso e emocionante',
    description: 'Piano intimista, cordas minimalistas e trilhas sonoras feitas para desacelerar ou mergulhar fundo.',
    overlapKeywords: ['classical', 'neoclassical', 'modern classical', 'piano', 'soundtrack', 'trilha', 'instrumental'],
    anchors: [
      'Ólafur Arnalds',
      'Max Richter',
      'Ludovico Einaudi',
      'Hania Rani',
      'Yann Tiersen',
      'Joep Beving',
      'Ennio Morricone',
      'Joe Hisaishi',
      "Dustin O'Halloran",
      'Kiasmos',
      'Chilly Gonzales',
      'Lambert',
    ],
  },
  {
    id: 'pos-punk-newwave',
    name: 'Pós-Punk, New Wave & Indie Sombrio',
    shortName: 'Pós-Punk / New Wave',
    mood: 'elétrico, noturno, pulsante e visceral',
    description: 'Baixos marcantes, guitarras cortantes e romantismo sombrio dos anos 80 aos novos nomes britânicos.',
    overlapKeywords: ['post-punk', 'post punk', 'new wave', 'punk', 'goth', 'darkwave', 'britpop'],
    anchors: [
      'Joy Division',
      'The Cure',
      'Talking Heads',
      'Interpol',
      'Fontaines D.C.',
      'The Smiths',
      'New Order',
      'IDLES',
      'Depeche Mode',
      'Tears for Fears',
      'King Krule',
      'The Strokes',
    ],
  },
];

const DEEZER_GENRE_ID_MAP = {
  2: ['african', 'afrobeat'],
  16: ['japanese', 'city pop', 'k-indie'],
  52: ['french pop', 'chanson'],
  71: ['latin'],
  78: ['mpb', 'brazilian'],
  79: ['samba', 'brazilian'],
  85: ['alternative rock', 'indie rock'],
  98: ['classical', 'neoclassical'],
  106: ['electronic', 'ambient'],
  113: ['electronic', 'house'],
  116: ['rap', 'hip hop', 'trap'],
  122: ['latin', 'reggaeton'],
  129: ['jazz'],
  144: ['reggae', 'dub'],
  152: ['rock', 'alt rock'],
  153: ['blues'],
  165: ['r&b'],
  169: ['soul', 'funk'],
  173: ['soundtrack', 'neoclassical'],
  466: ['folk', 'indie folk'],
  472: ['brazilian hip hop', 'rap', 'funk carioca'],
};

const GENRE_TERRITORY_ALIASES = {
  rock: 'pos-rock-folk',
  indie: 'pos-rock-folk',
  pop: 'indie-europeu',
  piano: 'neoclassico-piano',
  classica: 'neoclassico-piano',
  trilha: 'neoclassico-piano',
  trilhas: 'neoclassico-piano',
  latino: 'latino-alma',
  latina: 'latino-alma',
  brasil: 'mpb-psicodelia',
  brasileira: 'mpb-psicodelia',
  japao: 'asia-citypop',
  asia: 'asia-citypop',
  africa: 'africa-groove',
  eletronica: 'eletronica-cinema',
  punk: 'pos-punk-newwave',
  reggae: 'dub-reggae',
  dub: 'dub-reggae',
};

function findMatchingTerritory(rawToken) {
  const norm = normalizeText(rawToken);
  if (!norm || norm.length < 2) return null;

  const aliasId = GENRE_TERRITORY_ALIASES[norm];
  if (aliasId) return getTerritoryById(aliasId);

  for (const territory of TERRITORIES) {
    const idNorm = normalizeText(territory.id);
    const shortNorm = normalizeText(territory.shortName);
    const nameNorm = normalizeText(territory.name);
    if (norm === idNorm || norm === shortNorm || norm === nameNorm) return territory;
    if (norm.length >= 3 && (shortNorm.includes(norm) || nameNorm.includes(norm))) return territory;

    for (const kw of territory.overlapKeywords) {
      const kwNorm = normalizeText(kw);
      if (norm === kwNorm || (norm.length >= 4 && kwNorm.includes(norm))) {
        return territory;
      }
    }
  }
  return null;
}

/**
 * Expand a comma-separated list of artist names OR music genres (e.g. "Jazz, Don Toliver")
 * into seed artists usable by `buildTasteGraph`.
 */
export function expandArtistsOrGenres(rawInput, rng = Math.random) {
  const tokens = String(rawInput || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const seedNames = [];
  const seen = new Set();
  const matchedGenres = [];

  const addSeed = (name) => {
    const norm = normalizeText(name);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    seedNames.push(name);
  };

  for (const token of tokens) {
    const territory = findMatchingTerritory(token);
    if (territory) {
      matchedGenres.push(territory.shortName);
      const picked = shuffleArray(territory.anchors, rng).slice(0, 5);
      for (const anchor of picked) addSeed(anchor);
    } else {
      addSeed(token);
    }
  }

  return {
    seeds: seedNames.slice(0, 15).map((name, idx) => ({
      name,
      rank: idx + 1,
      weight: 1 / Math.sqrt(idx + 1),
    })),
    matchedGenres: Array.from(new Set(matchedGenres)),
  };
}

/**
 * Infer user genres from their top artists' Deezer albums as a resilient fallback
 * when Spotify Development Mode omits `artist.genres`.
 */
export async function inferUserGenresFromSeeds(seeds, deezer, maxSeeds = 10) {
  const genres = [];
  const sample = seeds.slice(0, maxSeeds);

  await Promise.all(
    sample.map(async (seed) => {
      let deezerId = seed.deezerId;
      if (!deezerId) {
        const match = await deezer.searchArtist(seed.name);
        deezerId = match?.id;
      }
      if (!deezerId) return;
      const albums = await deezer.getArtistAlbums(deezerId, 6);
      const seenForArtist = new Set();
      for (const al of albums) {
        const mapped = DEEZER_GENRE_ID_MAP[al.genre_id];
        if (!mapped) continue;
        for (const g of mapped) {
          if (!seenForArtist.has(g)) {
            seenForArtist.add(g);
            genres.push(g);
          }
        }
      }
    })
  );

  return genres;
}

export function getTerritoryById(id) {
  if (!id) return null;
  const norm = normalizeText(id);
  return (
    TERRITORIES.find(
      (t) => normalizeText(t.id) === norm || normalizeText(t.shortName) === norm
    ) || null
  );
}

/**
 * Score how much a user ALREADY listens to each sonic territory (0 = totally opposite, higher = familiar).
 * Inspects both Spotify artist genres and known artist names against each territory's cues/anchors.
 */
export function rankOppositeTerritories({ userGenres = [], knownArtistNames = new Set() } = {}) {
  const normGenres = userGenres.map(normalizeText).filter(Boolean);

  return TERRITORIES.map((territory) => {
    let familiarity = 0;

    // 1. Check Spotify genres overlap
    for (const g of normGenres) {
      for (const kw of territory.overlapKeywords) {
        const normKw = normalizeText(kw);
        if (g === normKw || g.includes(normKw) || normKw.includes(g)) {
          familiarity += 1;
          break;
        }
      }
    }

    // 2. Check if user already listens to anchor artists from this territory
    for (const anchor of territory.anchors) {
      if (knownArtistNames.has(normalizeText(anchor))) {
        familiarity += 3;
      }
    }

    return {
      territory,
      familiarity,
    };
  }).sort((a, b) => a.familiarity - b.familiarity);
}

function shuffleArray(list, rng = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Discover emotionally resonant albums from genres/territories OPPOSITE to the user's usual taste
 * (or focused inside a specific chosen territory).
 */
export async function discoverHorizontes({
  userGenres = [],
  knownArtistNames = new Set(),
  excludedAlbumKeys = new Set(),
  dailyImpressions = null,
  maxDailyAppearances = 5,
  territoryId = null,
  deezer,
  spotify = null,
  limit = 10,
  includeLive = false,
  includeEps = false,
  resolveSpotifyLinks = true,
  rng = Math.random,
  onProgress = () => {},
}) {
  const chosenTerritory = territoryId ? getTerritoryById(territoryId) : null;

  let targetTerritories = [];
  if (chosenTerritory) {
    targetTerritories = [chosenTerritory];
  } else {
    const ranked = rankOppositeTerritories({ userGenres, knownArtistNames });
    // Take territories with lowest familiarity (truly opposite worlds), prioritizing zero-overlap first
    const untouched = ranked.filter((r) => r.familiarity === 0);
    const pool = untouched.length >= 4 ? untouched : ranked.slice(0, Math.max(5, Math.min(8, ranked.length)));
    targetTerritories = shuffleArray(pool.map((r) => r.territory), rng).slice(0, Math.min(pool.length, Math.max(limit, 6)));
  }

  onProgress(
    chosenTerritory
      ? `Explorando o horizonte: ${chosenTerritory.name}...`
      : `Mapeando ${targetTerritories.length} mundos sonoros opostos ao seu perfil...`
  );

  const candidateArtists = [];
  const seenArtistIds = new Set();

  // For each selected territory, pick fresh anchor artists (plus occasional 1-hop discovery neighbors!)
  const anchorsPerTerritory = chosenTerritory ? 8 : 2;
  let resolvedCount = 0;

  await Promise.all(
    targetTerritories.map(async (territory) => {
      const availableAnchors = shuffleArray(
        territory.anchors.filter((name) => !knownArtistNames.has(normalizeText(name))),
        rng
      ).slice(0, anchorsPerTerritory);

      for (const anchorName of availableAnchors) {
        const artist = await deezer.searchArtist(anchorName);
        resolvedCount++;
        onProgress(`Garimpando artistas fora da sua zona de conforto (${resolvedCount})...`);
        if (!artist) continue;
        if (knownArtistNames.has(normalizeText(artist.name))) continue;

        // 45% of the time (or when exploring a single territory deeply), hop 1 step to a soulful neighbor
        // so repeated runs keep uncovering fresh artists beyond the curated anchor list!
        let picked = artist;
        let viaAnchor = null;

        if (chosenTerritory && rng() < 0.45) {
          const related = await deezer.getRelatedArtists(artist.id, 12);
          const freshRel = shuffleArray(
            related.filter(
              (r) =>
                !seenArtistIds.has(r.id) &&
                !knownArtistNames.has(normalizeText(r.name)) &&
                (r.nb_fan || 0) >= 3_000
            ),
            rng
          );
          if (freshRel[0]) {
            picked = freshRel[0];
            viaAnchor = artist.name;
          }
        }

        if (seenArtistIds.has(picked.id)) continue;
        seenArtistIds.add(picked.id);

        candidateArtists.push({
          ...picked,
          territory,
          viaAnchor,
        });
      }
    })
  );

  onProgress(`Selecionando álbuns marcantes (${candidateArtists.length} artistas)...`);
  const picks = [];

  await Promise.all(
    candidateArtists.map(async (artist) => {
      const rawAlbums = await deezer.getArtistAlbums(artist.id, 40);
      const studioAlbums = filterAndDedupeAlbums(rawAlbums, artist.name, {
        includeLive,
        includeEps,
        excludedAlbumKeys,
      });

      if (studioAlbums.length === 0) return;

      // Sort by fan popularity, skip albums that hit today's daily cap, and prefer unseen-today picks
      const rankedAlbums = studioAlbums
        .sort((a, b) => {
          const fanDiff = (b.fans || 0) - (a.fans || 0);
          if (fanDiff !== 0) return fanDiff;
          return String(b.release_date || '').localeCompare(String(a.release_date || ''));
        })
        .slice(0, Math.min(4, studioAlbums.length))
        .map((al) => {
          const albumKey = makeAlbumKey(artist.name, al.title);
          const freshness = getDailyFreshnessFactor(albumKey, dailyImpressions, maxDailyAppearances);
          return { al, albumKey, freshness };
        })
        .filter((x) => x.freshness > 0);

      if (rankedAlbums.length === 0) return;

      const unseenToday = rankedAlbums.filter((x) => x.freshness >= 0.99);
      const pool = unseenToday.length > 0 ? unseenToday.slice(0, 2) : rankedAlbums.slice(0, 2);
      const picked = pool[Math.floor(rng() * pool.length)] || rankedAlbums[0];
      const al = picked.al;

      picks.push({
        mode: 'horizontes',
        albumKey: picked.albumKey,
        deezerAlbumId: al.id,
        artistId: artist.id,
        artist: artist.name,
        artistFans: artist.nb_fan || 0,
        title: al.title,
        cover: al.cover || '',
        releaseDate: al.release_date || '',
        year: al.release_date ? al.release_date.slice(0, 4) : '',
        recordType: al.record_type || 'album',
        albumFans: al.fans || 0,
        territoryId: artist.territory.id,
        territoryName: artist.territory.name,
        territoryShortName: artist.territory.shortName,
        territoryMood: artist.territory.mood,
        territoryDescription: artist.territory.description,
        viaAnchor: artist.viaAnchor,
        _freshness: picked.freshness,
      });
    })
  );

  // Deduplicate collab albums and interleave across territories so every slot is a different vibe
  const uniquePicks = [];
  const seenAlbumIds = new Set();
  const seenTitleYear = new Set();
  for (const p of picks) {
    const ty = `${normalizeText(p.title)}::${p.year || ''}`;
    if (seenAlbumIds.has(p.deezerAlbumId) || seenTitleYear.has(ty)) continue;
    seenAlbumIds.add(p.deezerAlbumId);
    seenTitleYear.add(ty);
    uniquePicks.push(p);
  }

  const ordered = interleaveByTerritory(uniquePicks, rng).map(({ _freshness, ...rest }) => rest);
  const candidatePool = ordered.slice(0, Math.min(ordered.length, limit + 4));

  onProgress(`Buscando detalhes e links dos álbuns (${candidatePool.length} candidatos)...`);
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

  const valid = includeEps
    ? withDetails
    : withDetails.filter((al) => al.nbTracks === 0 || al.nbTracks >= 4);
  const chosen = (valid.length > 0 ? valid : withDetails).slice(0, limit);

  if (resolveSpotifyLinks && spotify?.isAuthenticated()) {
    onProgress(`Resolvendo links diretos no Spotify (${chosen.length} álbuns)...`);
  }

  const enriched = await Promise.all(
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

  return {
    albums: enriched,
    activeTerritory: chosenTerritory,
    exploredTerritories: targetTerritories.map((t) => ({ id: t.id, name: t.name, shortName: t.shortName })),
  };
}

function interleaveByTerritory(items, rng = Math.random) {
  // Keep unseen-today albums prioritized ahead of already-shown-today ones within each territory
  const buckets = new Map();
  for (const item of shuffleArray(items, rng)) {
    const key = item.territoryId;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }
  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => (b._freshness ?? 1) - (a._freshness ?? 1));
  }

  const result = [];
  const keys = shuffleArray(Array.from(buckets.keys()), rng);
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const k of keys) {
      const bucket = buckets.get(k);
      if (bucket.length > 0) {
        result.push(bucket.shift());
        remaining = true;
      }
    }
  }
  return result;
}
