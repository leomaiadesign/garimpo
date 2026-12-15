import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  normalizeText,
  stripEditionSuffixes,
  makeAlbumKey,
  isLiveAlbum,
  isCompilationOrNoise,
  filterAndDedupeAlbums,
  buildSpotifySearchUrl,
} from '../src/filters.js';
import {
  DeezerClient,
  pickBestArtistMatch,
  extractAlbumHighlights,
  pickCuratedTopTracks,
  isDeezerPreviewExpired,
} from '../src/deezer.js';
import {
  cleanWikipediaExtract,
  isMatchingAlbumPage,
  buildCatalogFallbackLore,
  extractGeminiInteractionText,
} from '../src/lore.js';
import {
  TERRITORIES,
  getTerritoryById,
  rankOppositeTerritories,
  discoverHorizontes,
  expandArtistsOrGenres,
} from '../src/horizons.js';
import {
  getRatingMeta,
  extractProfileFeedback,
  mergeRatedSeeds,
  getDailyFreshnessFactor,
} from '../src/profile.js';
import {
  nicheMultiplier,
  diversifyBySeeds,
  buildTasteGraph,
  discoverEssenciais,
  discoverLancamentos,
  discoverLadoB,
} from '../src/discovery.js';
import { createPkcePair, getRedirectUri, toSpotifyAppUri, SpotifyClient } from '../src/spotify.js';
import { parseArgs } from '../src/cli.js';
import {
  DiskCache,
  loadConfig,
  saveConfig,
  markAlbumInHistory,
  loadHistory,
  recordAiUsage,
  loadAiUsage,
  loadDailyImpressions,
  recordDailyImpressions,
} from '../src/config.js';
import { APP_VERSION } from '../src/version.js';
import {
  parseKeypress,
  computeScrollWindow,
  truncatePlain,
  wrapText,
  visibleLength,
  renderBrandBanner,
  GarimpoTui,
} from '../src/tui.js';

test('version reads cleanly from package.json', () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
});

test('normalizeText strips accents, punctuation, and case', () => {
  assert.equal(normalizeText('Cícero & Albatroz'), 'cicero and albatroz');
  assert.equal(normalizeText('Sigur Rós'), 'sigur ros');
  assert.equal(normalizeText('  OK Computer! '), 'ok computer');
});

test('stripEditionSuffixes normalizes deluxe, remastered, and anniversary editions', () => {
  assert.equal(stripEditionSuffixes('OK Computer (Deluxe Edition)'), 'OK Computer');
  assert.equal(stripEditionSuffixes('Revolver (2022 Remaster)'), 'Revolver');
  assert.equal(stripEditionSuffixes('In Rainbows [Expanded Version]'), 'In Rainbows');
  assert.equal(stripEditionSuffixes('Clube da Esquina (Edição Especial)'), 'Clube da Esquina');
  assert.equal(
    makeAlbumKey('Radiohead', 'OK Computer (Remastered 2017)'),
    makeAlbumKey('Radiohead', 'OK Computer')
  );
});

test('filterAndDedupeAlbums removes live, compilations, singles, excluded keys, and duplicate editions', () => {
  const raw = [
    { id: 1, title: 'Currents', record_type: 'album', fans: 50000, release_date: '2015-07-17' },
    { id: 2, title: 'Currents (Deluxe Edition)', record_type: 'album', fans: 65000, release_date: '2015-07-17' },
    { id: 3, title: 'Live Versions (Live)', record_type: 'album', fans: 12000, release_date: '2014-04-19' },
    { id: 4, title: 'Greatest Hits', record_type: 'album', fans: 80000, release_date: '2020-01-01' },
    { id: 5, title: 'Patience', record_type: 'single', fans: 30000, release_date: '2019-03-22' },
    { id: 6, title: 'Lonerism', record_type: 'album', fans: 45000, release_date: '2012-10-05' },
  ];

  const excluded = new Set([makeAlbumKey('Tame Impala', 'Lonerism')]);
  const filtered = filterAndDedupeAlbums(raw, 'Tame Impala', { excludedAlbumKeys: excluded });

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].title, 'Currents'); // Canonical edition preferred over comparable Deluxe
  assert.equal(isLiveAlbum('MTV Unplugged Ao Vivo'), true);
  assert.equal(isCompilationOrNoise('Os Grandes Sucessos'), true);
  assert.equal(isCompilationOrNoise('Complete B Sides: 1988-97 (Remaster)'), true);
});

test('diversifyBySeeds balances recommendations across distinct taste clusters', () => {
  const items = [
    { id: 1, score: 100, seeds: ['Radiohead'] },
    { id: 2, score: 92, seeds: ['Radiohead'] },
    { id: 3, score: 85, seeds: ['Radiohead'] },
    { id: 4, score: 70, seeds: ['Tim Bernardes'] },
  ];
  const ordered = diversifyBySeeds(items, (x) => x.seeds, 3, 0.6);
  assert.equal(ordered[0].id, 1);
  assert.equal(ordered[1].id, 4); // Tim Bernardes cluster surfaces before 3rd Radiohead item
});

test('pickBestArtistMatch prefers exact normalized match and high fan tiebreaker', () => {
  const candidates = [
    { id: 10, name: 'The Strokes Tribute', nb_fan: 500 },
    { id: 20, name: 'The Strokes', nb_fan: 3000000 },
    { id: 30, name: 'The Strokes', nb_fan: 120 },
  ];
  assert.equal(pickBestArtistMatch('The Strokes', candidates)?.id, 20);
  assert.equal(pickBestArtistMatch('Strokes', candidates)?.id, 20);
  assert.equal(pickBestArtistMatch('Artista Totalmente Diferente', candidates), null);
});

test('PKCE pair and 127.0.0.1 redirect URI conform to Spotify OAuth rules', () => {
  const { verifier, challenge } = createPkcePair();
  assert.ok(verifier.length >= 43);
  assert.ok(challenge.length >= 43);
  assert.notEqual(verifier, challenge);
  assert.equal(getRedirectUri(8888), 'http://127.0.0.1:8888/callback');
  assert.ok(!getRedirectUri(8888).includes('localhost'));
});

test('parseArgs handles commands, long flags, short flags, and --flag=value', () => {
  const parsed = parseArgs([
    'lancamentos',
    '-d',
    '90',
    '--range=all',
    '--artists',
    'Radiohead, Tim Bernardes',
    '--json',
  ]);
  assert.deepEqual(parsed.positionals, ['lancamentos']);
  assert.equal(parsed.flags.days, '90');
  assert.equal(parsed.flags.range, 'all');
  assert.equal(parsed.flags.artists, 'Radiohead, Tim Bernardes');
  assert.equal(parsed.flags.json, true);
});

test('nicheMultiplier rewards mid-underground artists and damps megastars', () => {
  assert.ok(nicheMultiplier(15_000) > nicheMultiplier(2_000_000));
  assert.ok(nicheMultiplier(15_000) > nicheMultiplier(50));
});

test('discovery engine ranks multi-seed overlaps, recent releases, and 2nd-hop Lado B cleanly', async () => {
  const mockArtists = {
    'seed a': { id: 1, name: 'Seed A', nb_fan: 500_000, nb_album: 5 },
    'seed b': { id: 2, name: 'Seed B', nb_fan: 400_000, nb_album: 4 },
  };

  const mockRelated = {
    1: [
      { id: 10, name: 'Overlap Hero', nb_fan: 250_000, nb_album: 6 },
      { id: 11, name: 'Single Neighbor', nb_fan: 900_000, nb_album: 8 },
      { id: 12, name: 'Cult Gem 1Hop', nb_fan: 4_500, nb_album: 3 },
    ],
    2: [
      { id: 10, name: 'Overlap Hero', nb_fan: 250_000, nb_album: 6 },
      { id: 13, name: 'Bridge Indie', nb_fan: 120_000, nb_album: 4 },
    ],
    10: [{ id: 20, name: 'Deep Discovery', nb_fan: 14_000, nb_album: 3 }],
    13: [{ id: 20, name: 'Deep Discovery', nb_fan: 14_000, nb_album: 3 }],
    11: [{ id: 21, name: 'Mega Pop Star', nb_fan: 8_000_000, nb_album: 10 }],
    12: [],
  };

  const mockAlbums = {
    1: [{ id: 1001, title: 'Seed A New LP', record_type: 'album', fans: 40_000, release_date: '2026-11-15' }],
    2: [{ id: 1002, title: 'Seed B Classic', record_type: 'album', fans: 50_000, release_date: '2018-05-01' }],
    10: [
      { id: 1010, title: 'Masterpiece LP', record_type: 'album', fans: 90_000, release_date: '2019-09-10' },
      { id: 1011, title: 'Fresh Drop', record_type: 'album', fans: 12_000, release_date: '2026-10-20' },
    ],
    11: [{ id: 1012, title: 'Mainstream Album', record_type: 'album', fans: 120_000, release_date: '2020-02-02' }],
    12: [{ id: 1013, title: 'Rare Studio LP', record_type: 'album', fans: 1_200, release_date: '2023-03-03' }],
    13: [{ id: 1014, title: 'Bridge LP', record_type: 'album', fans: 30_000, release_date: '2021-04-04' }],
    20: [{ id: 1020, title: 'Hidden Underground LP', record_type: 'album', fans: 3_500, release_date: '2024-06-15' }],
    21: [{ id: 1021, title: 'Chart Topper', record_type: 'album', fans: 900_000, release_date: '2022-01-01' }],
  };

  const mockDeezer = {
    async searchArtist(name) {
      return mockArtists[normalizeText(name)] || null;
    },
    async getRelatedArtists(id) {
      return mockRelated[id] || [];
    },
    async getArtistAlbums(id) {
      return mockAlbums[id] || [];
    },
    async getAlbumDetails(id) {
      return { id, duration: 2520, nb_tracks: 10, genres: ['Alternativo'], label: 'Indie' };
    },
  };

  const graph = await buildTasteGraph({
    seeds: [
      { name: 'Seed A', rank: 1, weight: 1 },
      { name: 'Seed B', rank: 2, weight: 0.7 },
    ],
    deezer: mockDeezer,
  });

  // 1. Essenciais: Overlap Hero connects BOTH Seed A and Seed B so it must rank #1
  const essenciais = await discoverEssenciais(graph, {
    deezer: mockDeezer,
    limit: 5,
    resolveSpotifyLinks: false,
  });
  assert.equal(essenciais[0].artist, 'Overlap Hero');
  assert.equal(essenciais[0].title, 'Masterpiece LP');
  assert.equal(essenciais[0].overlapCount, 2);
  assert.equal(
    essenciais[0].spotifyUrl,
    buildSpotifySearchUrl('Overlap Hero', 'Masterpiece LP')
  );

  // 2. Lançamentos: should surface Seed A New LP (your_artist) and Fresh Drop (similar)
  const lancamentos = await discoverLancamentos(graph, {
    deezer: mockDeezer,
    limit: 5,
    days: 180,
    now: new Date('2026-12-03T12:00:00Z'),
    resolveSpotifyLinks: false,
  });
  assert.equal(lancamentos.length, 2);
  assert.equal(lancamentos[0].title, 'Seed A New LP');
  assert.equal(lancamentos[0].origin, 'your_artist');
  assert.equal(lancamentos[1].title, 'Fresh Drop');
  assert.equal(lancamentos[1].origin, 'similar');

  // 3. Lado B: Deep Discovery (2nd hop reached via 2 bridges + niche sweet spot) beats Mega Pop Star,
  //    and Mega Pop Star (8M fans) is excluded by the outside-the-bubble cap.
  const ladoB = await discoverLadoB(graph, {
    deezer: mockDeezer,
    limit: 5,
    excludedArtistIds: new Set([10]), // Overlap Hero already shown in Essenciais
    resolveSpotifyLinks: false,
  });
  assert.equal(ladoB[0].artist, 'Deep Discovery');
  assert.equal(ladoB[0].discoveryType, 'second_hop');
  assert.ok(ladoB[0].bridges.length >= 2);
  assert.equal(ladoB.some((a) => a.artist === 'Mega Pop Star'), false);
});

test('config, cache TTL, and history isolate cleanly under GARIMPO_CONFIG_DIR', () => {
  const dir = mkdtempSync(join(tmpdir(), 'garimpo-test-'));
  const prev = process.env.GARIMPO_CONFIG_DIR;
  process.env.GARIMPO_CONFIG_DIR = dir;

  try {
    saveConfig({ clientId: 'test_client_id_123456', redirectPort: 8899 });
    const cfg = loadConfig();
    assert.equal(cfg.clientId, 'test_client_id_123456');
    assert.equal(cfg.redirectPort, 8899);

    const cache = new DiskCache();
    cache.set('k1', { hello: 'world' }, 60_000);
    cache.set('expired', { old: true }, -10);
    cache.flush();

    const reloaded = new DiskCache();
    assert.deepEqual(reloaded.get('k1'), { hello: 'world' });
    assert.equal(reloaded.get('expired'), undefined);

    markAlbumInHistory('radiohead::ok computer', {
      title: 'OK Computer',
      artist: 'Radiohead',
      status: 'ouvido',
    });
    const hist = loadHistory();
    assert.equal(hist.items['radiohead::ok computer'].status, 'ouvido');
  } finally {
    if (prev === undefined) delete process.env.GARIMPO_CONFIG_DIR;
    else process.env.GARIMPO_CONFIG_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SpotifyClient retries transient 503 responses automatically', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { status: 503, message: 'Turnstile Unavailable' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ id: 'leo', display_name: 'Léo Maia' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const client = new SpotifyClient({
      clientId: 'test_client_id',
      tokens: {
        accessToken: 'fake_token',
        refreshToken: 'fake_refresh',
        expiresAt: Date.now() + 3600_000,
      },
    });
    const me = await client.getMe();
    assert.equal(calls, 2);
    assert.equal(me.display_name, 'Léo Maia');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseKeypress decodes arrows, vim keys, enter, escape, ctrl+c, and chars', () => {
  assert.equal(parseKeypress('\x1b[A').name, 'up');
  assert.equal(parseKeypress('\x1b[B').name, 'down');
  assert.equal(parseKeypress('k').name, 'up');
  assert.equal(parseKeypress('j').name, 'down');
  assert.equal(parseKeypress('\r').name, 'enter');
  assert.equal(parseKeypress('\x1b').name, 'escape');
  assert.equal(parseKeypress('\x03').name, 'ctrl_c');
  assert.equal(parseKeypress('\t').name, 'tab');
  assert.equal(parseKeypress('V').char, 'v');
});

test('computeScrollWindow keeps selected item smoothly inside viewport', () => {
  assert.deepEqual(computeScrollWindow(20, 0, 5, 0), { start: 0, end: 5, offset: 0 });
  assert.deepEqual(computeScrollWindow(20, 6, 5, 0), { start: 2, end: 7, offset: 2 });
  assert.deepEqual(computeScrollWindow(20, 1, 5, 4), { start: 1, end: 6, offset: 1 });
  assert.deepEqual(computeScrollWindow(3, 2, 10, 0), { start: 0, end: 3, offset: 0 });
});

test('TUI banner and screens render cleanly within terminal dimensions', () => {
  const banner = renderBrandBanner({ userLabel: 'Léo Maia', connected: true });
  assert.equal(banner.length, 6);
  for (const line of banner) {
    assert.ok(visibleLength(line) <= 95, `Banner line too wide: ${visibleLength(line)}`);
  }

  assert.equal(truncatePlain('Um título muito longo de álbum', 12), 'Um título m…');

  const tui = new GarimpoTui({
    spotify: { isAuthenticated: () => true },
    runDiscovery: async () => ({ flatAlbums: [], seeds: [], sourceLabel: '', savedFilteredCount: 0 }),
    fetchTopArtists: async () => [],
    runLoginFlow: async () => {},
  });
  tui.connected = true;
  tui.userLabel = 'Léo Maia';
  const menuLines = tui.renderMenuScreen();
  assert.ok(menuLines.some((l) => l.includes('Tudo')));
  assert.ok(menuLines.some((l) => l.includes('Lado B')));
  assert.ok(menuLines.some((l) => l.includes('Período')));

  // Verify results screen renders spotlight + list cleanly
  tui.allAlbums = [
    {
      mode: 'essenciais',
      albumKey: 'artist::album',
      title: 'Album Teste',
      artist: 'Artista Teste',
      year: '2024',
      nbTracks: 12,
      duration: 2400,
      genres: ['Hip Hop'],
      overlapCount: 2,
      connectedSeeds: ['Future', 'Don Toliver'],
      spotifyUrl: 'https://open.spotify.com/album/abc',
    },
  ];
  tui.resultsMode = 'tudo';
  tui.resultsSourceLabel = 'Léo Maia · últimos 6 meses';
  tui.loreCache.set('artist::album', {
    text: 'Álbum marcante de trap atmosférico que consolidou o som do artista na cena.',
    source: 'Wikipedia PT',
    lang: 'pt',
  });
  const resultsLines = tui.renderResultsScreen();
  assert.ok(resultsLines.some((l) => l.includes('Album Teste')));
  assert.ok(resultsLines.some((l) => l.includes('Conecta 2 favoritos')));
  assert.ok(resultsLines.some((l) => l.includes('trap atmosférico')));

  const detailLines = tui.renderDetailScreen();
  assert.ok(detailLines.some((l) => l.includes('Ficha do disco')));
  assert.ok(detailLines.some((l) => l.includes('Wikipedia PT')));
});

test('extractAlbumHighlights pulls top tracks by rank and unique featured artists', () => {
  const tracks = [
    { title: 'Ghostface Killers (feat. Travis Scott)', rank: 610000, artist: { name: '21 Savage' } },
    { title: 'Ric Flair Drip (with Metro Boomin)', rank: 740000, artist: { name: 'Offset' } },
    { title: 'Rap Saved Me (feat. Quavo)', rank: 580000, artist: { name: '21 Savage' } },
    { title: 'Nightmare', rank: 400000, artist: { name: 'Offset' } },
  ];
  const { topTracks, featuredArtists } = extractAlbumHighlights(tracks, '21 Savage');
  assert.deepEqual(topTracks, ['Ric Flair Drip', 'Ghostface Killers', 'Rap Saved Me']);
  assert.deepEqual(featuredArtists, ['Travis Scott', 'Offset', 'Metro Boomin', 'Quavo']);
});

test('lore helpers strictly validate Wikipedia album pages, wrap text, and parse Gemini output', () => {
  const validWiki = {
    title: 'Without Warning (album)',
    description: '2017 studio album by 21 Savage, Offset, and Metro Boomin',
    extract: 'Without Warning is a collaborative studio album by 21 Savage, Offset, and Metro Boomin.',
  };
  const unrelatedWiki = {
    title: 'Tropkillaz',
    description: 'dupla musical',
    extract: 'Tropkillaz é um projeto de música eletrônica formado em 2012.',
  };
  assert.equal(isMatchingAlbumPage(validWiki, 'Without Warning', '21 Savage'), true);
  assert.equal(isMatchingAlbumPage(unrelatedWiki, "Sou Rock N' Roll", 'Dfideliz'), false);

  const cleaned = cleanWikipediaExtract('Foo (/ˈfuː/; born 1990) is great. Second sentence! Third one. Fourth.', 2, 200);
  assert.ok(!cleaned.includes('/ˈfuː/'));
  assert.ok(cleaned.includes('Second sentence!'));
  assert.ok(!cleaned.includes('Fourth.'));

  const fallback = buildCatalogFallbackLore({
    title: "Sou Rock N' Roll",
    artist: 'Dfideliz',
    year: '2019',
    genres: ['Rap/Hip Hop'],
    label: 'White Monkey Recordings',
    nbTracks: 14,
    duration: 2040,
    featuredArtists: ['Derek', 'Klyn'],
    connectedSeeds: ['Dudu', 'Alee', 'Yunk Vino'],
  });
  assert.ok(fallback.text.includes('White Monkey Recordings'));
  assert.ok(fallback.text.includes('Derek, Klyn'));

  const geminiText = extractGeminiInteractionText({
    steps: [
      { type: 'model_output', content: [{ type: 'text', text: 'Disco sombrio de Halloween.' }] },
    ],
  });
  assert.equal(geminiText, 'Disco sombrio de Halloween.');

  const wrapped = wrapText('Uma descrição longa o suficiente para quebrar em múltiplas linhas limpas', 26, 2);
  assert.equal(wrapped.length, 2);
  assert.ok(wrapped[1].endsWith('…'));
});

test('rankOppositeTerritories pushes familiar genres to the bottom and elevates untouched worlds', () => {
  const ranked = rankOppositeTerritories({
    userGenres: ['rap', 'hip hop', 'trap', 'r&b', 'brazilian hip hop'],
    knownArtistNames: new Set(['kendrick lamar', 'future']),
  });

  // Hip-hop and soul/r&b should have higher familiarity than untouched territories like jazz or japan
  const hiphop = ranked.find((r) => r.territory.id === 'hiphop-lirico');
  const soul = ranked.find((r) => r.territory.id === 'soul-classico');
  const jazz = ranked.find((r) => r.territory.id === 'jazz-alma');
  const latino = ranked.find((r) => r.territory.id === 'latino-alma');

  assert.ok(hiphop.familiarity > 0);
  assert.ok(soul.familiarity > 0);
  assert.equal(jazz.familiarity, 0);
  assert.equal(latino.familiarity, 0);
  assert.equal(getTerritoryById('latino-alma')?.id, 'latino-alma');
  assert.ok(TERRITORIES.length >= 10);
});

test('discoverHorizontes returns diverse albums outside user genres and renders territory picker', async () => {
  let idCounter = 100;
  const mockDeezer = {
    async searchArtist(name) {
      return { id: ++idCounter, name, nb_fan: 80_000, nb_album: 5 };
    },
    async getRelatedArtists() {
      return [];
    },
    async getArtistAlbums(id) {
      return [
        { id: id * 10, title: `Classic Album ${id}`, record_type: 'album', fans: 25_000, release_date: '2018-04-10' },
      ];
    },
    async getAlbumDetails(albumId) {
      return {
        id: albumId,
        duration: 2600,
        nb_tracks: 11,
        genres: ['Jazz'],
        label: 'Blue Note',
        topTracks: ['Faixa Um', 'Faixa Dois'],
        featuredArtists: [],
      };
    },
  };

  const res = await discoverHorizontes({
    userGenres: ['rap', 'hip hop', 'trap', 'r&b'],
    knownArtistNames: new Set(['future', 'drake']),
    excludedAlbumKeys: new Set(),
    deezer: mockDeezer,
    limit: 5,
    resolveSpotifyLinks: false,
    rng: () => 0.1,
  });

  assert.equal(res.albums.length, 5);
  assert.ok(res.albums.every((a) => a.mode === 'horizontes'));
  // None of the auto-picked opposite albums should come from hiphop-lirico
  assert.ok(res.albums.every((a) => a.territoryId !== 'hiphop-lirico'));
  // Multiple distinct territories represented
  const distinctTerritories = new Set(res.albums.map((a) => a.territoryId));
  assert.ok(distinctTerritories.size >= 4);

  const tui = new GarimpoTui({
    spotify: { isAuthenticated: () => true },
    runDiscovery: async () => ({ flatAlbums: [], seeds: [], sourceLabel: '', savedFilteredCount: 0 }),
    fetchTopArtists: async () => [],
    runLoginFlow: async () => {},
  });
  const terrLines = tui.renderTerritoriesScreen();
  assert.ok(terrLines.some((l) => l.includes('Opostos ao meu gosto')));
  assert.ok(terrLines.some((l) => l.includes('Nova Cena Latina')));
});

test('toSpotifyAppUri converts album, artist, search, and intl URLs to native spotify: URIs', () => {
  assert.equal(
    toSpotifyAppUri('https://open.spotify.com/album/4bJCKmpKgti10f3ltz6LLl'),
    'spotify:album:4bJCKmpKgti10f3ltz6LLl'
  );
  assert.equal(
    toSpotifyAppUri('https://open.spotify.com/intl-pt/artist/1URnnhqYAYcrqrcwql10ft'),
    'spotify:artist:1URnnhqYAYcrqrcwql10ft'
  );
  assert.equal(
    toSpotifyAppUri('https://open.spotify.com/search/Bon%20Iver%2022/albums'),
    'spotify:search:Bon%20Iver%2022'
  );
  assert.equal(toSpotifyAppUri('https://example.com/foo'), null);
});

test('recordAiUsage accumulates token counts cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'garimpo-usage-'));
  const prev = process.env.GARIMPO_CONFIG_DIR;
  process.env.GARIMPO_CONFIG_DIR = dir;
  try {
    recordAiUsage({ total_input_tokens: 290, total_output_tokens: 120, total_tokens: 410 });
    recordAiUsage({ total_input_tokens: 310, total_output_tokens: 140, total_tokens: 450 });
    const stats = loadAiUsage();
    assert.equal(stats.calls, 2);
    assert.equal(stats.inputTokens, 600);
    assert.equal(stats.outputTokens, 260);
    assert.equal(stats.totalTokens, 860);
    assert.equal(stats.lastCallTokens, 450);
  } finally {
    if (prev === undefined) delete process.env.GARIMPO_CONFIG_DIR;
    else process.env.GARIMPO_CONFIG_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extractProfileFeedback and mergeRatedSeeds promote >=7, ignore 5-6, and block <=4', () => {
  assert.equal(getRatingMeta(10)?.impact, 'positive');
  assert.equal(getRatingMeta(6)?.impact, 'neutral');
  assert.equal(getRatingMeta(2)?.impact, 'negative');

  const feedback = extractProfileFeedback({
    a: { title: 'Devotion', artist: 'Beach House', status: 'ouvido', rating: 9 },
    b: { title: '22, A Million', artist: 'Bon Iver', status: 'ouvido', rating: 8 },
    c: { title: 'Neutral LP', artist: 'Mid Artist', status: 'ouvido', rating: 5 },
    d: { title: 'Bad LP', artist: 'Disliked Act', status: 'ouvido', rating: 2 },
  });

  assert.equal(feedback.boostedSeeds.length, 2);
  assert.equal(feedback.boostedSeeds[0].name, 'Beach House');
  assert.equal(feedback.dislikedArtistNames.has('disliked act'), true);
  assert.equal(feedback.dislikedArtistNames.has('mid artist'), false);

  const merged = mergeRatedSeeds(
    [{ name: 'Future', rank: 1, weight: 1.0 }],
    feedback.boostedSeeds
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[1].name, 'Beach House');
  assert.equal(merged[1].fromRating, true);
});

test('fullscreen Rating Screen renders 1-10 selector and responds to arrow keys', async () => {
  const tui = new GarimpoTui({
    spotify: { isAuthenticated: () => true },
    runDiscovery: async () => ({ flatAlbums: [], seeds: [], sourceLabel: '', savedFilteredCount: 0 }),
    fetchTopArtists: async () => [],
    runLoginFlow: async () => {},
  });
  tui.openRatingScreen(
    {
      albumKey: 'bon iver::22 a million',
      title: '22, A Million',
      artist: 'Bon Iver',
      year: '2016',
      genres: ['Alternativo'],
      nbTracks: 10,
      duration: 2040,
    },
    'results'
  );
  assert.equal(tui.screen, 'rate');
  assert.equal(tui.rateScore, 7);

  await tui.handleRateKey({ name: 'right' });
  await tui.handleRateKey({ name: 'right' });
  assert.equal(tui.rateScore, 9);

  await tui.handleRateKey({ name: 'char', char: '0' });
  assert.equal(tui.rateScore, 10);

  await tui.handleRateKey({ name: 'left' });
  assert.equal(tui.rateScore, 9);

  const lines = tui.renderRateScreen();
  assert.ok(lines.some((l) => l.includes('Avaliação do disco')));
  assert.ok(lines.some((l) => l.includes('9 / 10')));
  assert.ok(lines.some((l) => l.includes('ENTRA NO SEU PERFIL MUSICAL')));
});

test('Search & Rate screen handles typing (including j/k/accents), searching, and launching rating', async () => {
  const searched = [];
  const tui = new GarimpoTui({
    spotify: { isAuthenticated: () => true },
    runDiscovery: async () => ({ flatAlbums: [], seeds: [], sourceLabel: '', savedFilteredCount: 0 }),
    fetchTopArtists: async () => [],
    searchAlbums: async (q) => {
      searched.push(q);
      return [
        {
          albumKey: 'milo j::111',
          deezerAlbumId: 533944192,
          artist: 'Milo j',
          title: '111',
          nbTracks: 10,
          recordType: 'album',
          year: '',
          duration: 0,
          genres: [],
          spotifyUrl: 'https://open.spotify.com/search/Milo%20j%20111/albums',
        },
      ];
    },
    enrichSearchAlbum: async (al) => ({ ...al, year: '2023', duration: 1620, genres: ['Urbano'] }),
    runLoginFlow: async () => {},
  });

  await tui.openSearch('');
  assert.equal(tui.screen, 'search');
  assert.equal(tui.searchFocus, 'input');

  // Typing "Milo J" includes 'J' which maps to 'down' in vim nav, must type cleanly in input mode!
  for (const ch of ['M', 'i', 'l', 'o', ' ', 'J']) {
    await tui.handleSearchKey(parseKeypress(ch));
  }
  assert.equal(tui.searchQuery, 'Milo J');

  // Press Enter to search
  await tui.handleSearchKey(parseKeypress('\r'));
  assert.deepEqual(searched, ['Milo J']);
  assert.equal(tui.searchFocus, 'list');
  assert.equal(tui.searchResults.length, 1);

  const searchLines = tui.renderSearchScreen();
  assert.ok(searchLines.some((l) => l.includes('111 — Milo j')));

  // Press Enter on result -> enriches and opens fullscreen Rating Screen
  await tui.handleSearchKey(parseKeypress('\r'));
  assert.equal(tui.screen, 'rate');
  assert.equal(tui.rateAlbum.title, '111');
  assert.equal(tui.rateAlbum.year, '2023');
  assert.equal(tui.rateReturnScreen, 'search');
});

test('daily impressions rotate fresh albums on consecutive searches, cap at 5x/day, and reset next day', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'garimpo-impressions-'));
  const prev = process.env.GARIMPO_CONFIG_DIR;
  process.env.GARIMPO_CONFIG_DIR = dir;

  try {
    const day1 = new Date('2026-12-03T11:00:00');
    const day2 = new Date('2026-12-04T09:00:00');

    // Record album A 5 times on day 1
    let state;
    for (let i = 0; i < 5; i++) {
      state = recordDailyImpressions(['artist a::album 1'], day1);
    }
    assert.equal(state.albums['artist a::album 1'].count, 5);
    assert.equal(getDailyFreshnessFactor('artist a::album 1', state, 5), 0); // Hard-excluded for rest of day
    assert.equal(getDailyFreshnessFactor('artist b::album 2', state, 5), 1); // Unseen today has full priority

    // On day 2, impressions automatically reset so Album 1 is eligible again!
    const nextDayState = loadDailyImpressions(day2);
    assert.equal(Object.keys(nextDayState.albums).length, 0);
    assert.equal(getDailyFreshnessFactor('artist a::album 1', nextDayState, 5), 1);

    // Consecutive discovery runs rotate immediately to fresh albums
    const mockDeezer = {
      async searchArtist(name) {
        return { id: 1, name, nb_fan: 500_000, nb_album: 5 };
      },
      async getRelatedArtists() {
        return [
          { id: 10, name: 'Artist One', nb_fan: 300_000, nb_album: 4 },
          { id: 11, name: 'Artist Two', nb_fan: 280_000, nb_album: 4 },
          { id: 12, name: 'Artist Three', nb_fan: 260_000, nb_album: 4 },
          { id: 13, name: 'Artist Four', nb_fan: 240_000, nb_album: 4 },
        ];
      },
      async getArtistAlbums(id) {
        return [
          { id: id * 100 + 1, title: `LP Main ${id}`, record_type: 'album', fans: 50_000, release_date: '2020-01-01' },
        ];
      },
      async getAlbumDetails(id) {
        return { id, duration: 2400, nb_tracks: 10, genres: ['Pop'], label: 'Label', topTracks: [], featuredArtists: [] };
      },
    };

    const graph = await buildTasteGraph({
      seeds: [{ name: 'Seed', rank: 1, weight: 1 }],
      deezer: mockDeezer,
    });

    const run1Impressions = loadDailyImpressions(day2);
    const run1 = await discoverEssenciais(graph, {
      deezer: mockDeezer,
      limit: 2,
      dailyImpressions: run1Impressions,
      maxDailyAppearances: 5,
      rng: () => 0.5,
      resolveSpotifyLinks: false,
    });
    assert.equal(run1.length, 2);

    const run2Impressions = recordDailyImpressions(run1.map((a) => a.albumKey), day2);
    const run2 = await discoverEssenciais(graph, {
      deezer: mockDeezer,
      limit: 2,
      dailyImpressions: run2Impressions,
      maxDailyAppearances: 5,
      rng: () => 0.5,
      resolveSpotifyLinks: false,
    });
    assert.equal(run2.length, 2);
    // Run 2 should surface the two fresh albums instead of repeating Run 1!
    const run1Keys = new Set(run1.map((a) => a.albumKey));
    assert.equal(run2.some((a) => run1Keys.has(a.albumKey)), false);
  } finally {
    if (prev === undefined) delete process.env.GARIMPO_CONFIG_DIR;
    else process.env.GARIMPO_CONFIG_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('web version stays in sync with package.json and web/seed-data.js stays clean without secrets', async () => {
  const { readFileSync } = await import('node:fs');
  const { APP_VERSION: WEB_VERSION } = await import('../web/version.js');
  const { SEED_HISTORY, SEED_AI_USAGE } = await import('../web/seed-data.js');

  assert.equal(WEB_VERSION, APP_VERSION);
  assert.equal(WEB_VERSION, '2.3.3');
  assert.equal(Object.keys(SEED_HISTORY.items || {}).length, 0);
  assert.equal(SEED_AI_USAGE.calls || 0, 0);

  const seedSource = readFileSync(new URL('../web/seed-data.js', import.meta.url), 'utf8');
  assert.equal(/AIza[0-9A-Za-z_-]{20,}/.test(seedSource), false);
  assert.equal(seedSource.includes('DEFAULT_SPOTIFY_CLIENT_ID'), false);
  assert.equal(seedSource.includes('accessToken'), false);
  assert.equal(seedSource.includes('refreshToken'), false);
  assert.equal(seedSource.includes('geminiApiKey'), false);
  assert.equal(seedSource.includes('groqApiKey'), false);
});

test('music-apps exposes 6 streaming apps and resolves desktop local URIs vs web fallback', async () => {
  const { MUSIC_APPS, getMusicAppById, resolveAlbumListenTarget } = await import('../web/music-apps.js');

  assert.deepEqual(
    MUSIC_APPS.map((a) => a.id),
    ['spotify', 'apple', 'youtube_music', 'deezer', 'tidal', 'amazon']
  );
  assert.equal(
    MUSIC_APPS.every((a) => typeof a.iconSvg === 'string' && a.iconSvg.includes('<svg')),
    true
  );
  assert.equal(getMusicAppById('apple')?.name, 'Apple Music');
  assert.equal(getMusicAppById('unknown'), null);

  const album = {
    title: 'In Rainbows',
    artist: 'Radiohead',
    url: 'https://www.deezer.com/album/302127',
    deezerAlbumId: 302127,
  };

  // Desktop + local preference: apps with native URI scheme open locally
  const macSpotify = resolveAlbumListenTarget(album, {
    appId: 'spotify',
    preferLocalApp: true,
    device: { os: 'macos', isMobile: false, label: 'Mac' },
  });
  assert.equal(macSpotify.mode, 'app');
  assert.equal(macSpotify.url, 'spotify:search:Radiohead%20In%20Rainbows');

  const macApple = resolveAlbumListenTarget(album, {
    appId: 'apple',
    preferLocalApp: true,
    device: { os: 'macos', isMobile: false, label: 'Mac' },
  });
  assert.equal(macApple.mode, 'app');
  assert.equal(macApple.url.startsWith('music://music.apple.com/search?term='), true);

  const macDeezer = resolveAlbumListenTarget(album, {
    appId: 'deezer',
    preferLocalApp: true,
    device: { os: 'macos', isMobile: false, label: 'Mac' },
  });
  assert.equal(macDeezer.mode, 'app');
  assert.equal(macDeezer.url, 'deezer://www.deezer.com/album/302127');

  // YouTube Music never uses local URI scheme, even on desktop
  const macYtMusic = resolveAlbumListenTarget(album, {
    appId: 'youtube_music',
    preferLocalApp: true,
    device: { os: 'macos', isMobile: false, label: 'Mac' },
  });
  assert.equal(macYtMusic.mode, 'web');
  assert.equal(macYtMusic.url.startsWith('https://music.youtube.com/search?q='), true);

  // Desktop with preferLocalApp disabled -> uses browser https URL
  const macSpotifyWeb = resolveAlbumListenTarget(album, {
    appId: 'spotify',
    preferLocalApp: false,
    device: { os: 'macos', isMobile: false, label: 'Mac' },
  });
  assert.equal(macSpotifyWeb.mode, 'web');
  assert.equal(macSpotifyWeb.url.startsWith('https://open.spotify.com/search/'), true);

  // Mobile always opens https Universal Link so OS redirects to installed app safely
  const iosApple = resolveAlbumListenTarget(album, {
    appId: 'apple',
    preferLocalApp: true,
    device: { os: 'ios', isMobile: true, label: 'iPhone / iPad' },
  });
  assert.equal(iosApple.mode, 'web');
  assert.equal(iosApple.url.startsWith('https://music.apple.com/search?term='), true);

  const iosDeezer = resolveAlbumListenTarget(album, {
    appId: 'deezer',
    preferLocalApp: true,
    device: { os: 'ios', isMobile: true, label: 'iPhone / iPad' },
  });
  assert.equal(iosDeezer.mode, 'web');
  assert.equal(iosDeezer.url, 'https://www.deezer.com/album/302127');
});

test('saved "salvo" watchlist albums stay neutral until rated and are excluded from discovery duplicates', () => {
  const historyItems = {
    'milo j::111': {
      title: '111',
      artist: 'Milo J',
      year: '2023',
      status: 'salvo',
    },
    'radiohead::in rainbows': {
      title: 'In Rainbows',
      artist: 'Radiohead',
      year: '2007',
      status: 'ouvido',
      rating: 9,
    },
  };

  const feedback = extractProfileFeedback(historyItems);
  assert.equal(feedback.boostedSeeds.some((s) => s.name === 'Milo J'), false);
  assert.equal(feedback.boostedSeeds.some((s) => s.name === 'Radiohead'), true);
  assert.equal(feedback.dislikedArtistNames.has('milo j'), false);

  const raw = [
    { id: 1, title: '111', record_type: 'album', fans: 50000, release_date: '2023-11-30' },
    { id: 2, title: '166', record_type: 'album', fans: 60000, release_date: '2024-10-04' },
  ];
  const filtered = filterAndDedupeAlbums(raw, 'Milo J', {
    excludedAlbumKeys: new Set(Object.keys(historyItems)),
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].title, '166');
});

test('pickCuratedTopTracks returns top 3 ranked playable tracks with id across full tracklist', () => {
  const tracks = Array.from({ length: 16 }, (_, idx) => ({
    id: 1000 + idx,
    title: `Track ${idx + 1}`,
    rank: idx === 14 ? 950_000 : idx === 13 ? 880_000 : idx === 15 ? 810_000 : 100_000 + idx,
    duration: 210,
    preview: idx === 14 || idx === 13 || idx === 15 ? `https://cdnt.example/${idx + 1}.mp3` : `https://cdnt.example/${idx + 1}.mp3`,
  }));
  tracks.push({ id: 9999, title: 'Mega Hit Without Preview', rank: 999_999, duration: 200, preview: '' });
  tracks.push({ id: 2015, title: 'Track 15 (feat. Guest)', rank: 700_000, duration: 210, preview: 'https://cdnt.example/dup.mp3' });

  const curated = pickCuratedTopTracks(tracks, 3);
  assert.equal(curated.length, 3);
  assert.deepEqual(
    curated.map((t) => t.title),
    ['Track 15', 'Track 14', 'Track 16']
  );
  assert.equal(curated[0].id, 1014);
});

test('isDeezerPreviewExpired detects expired, near-expiry, valid, and unsigned URLs', () => {
  const nowMs = 1_797_265_000_000; // 1797265000s
  assert.equal(isDeezerPreviewExpired('', nowMs), true);
  assert.equal(
    isDeezerPreviewExpired('https://cdnt-preview.dzcdn.net/a.mp3?hdnea=exp=1797264900~acl=/*', nowMs),
    true
  );
  // Within 30s safety window (exp = 1797265020, only 20s left)
  assert.equal(
    isDeezerPreviewExpired('https://cdnt-preview.dzcdn.net/a.mp3?hdnea=exp=1797265020~acl=/*', nowMs),
    true
  );
  // 120s left -> valid
  assert.equal(
    isDeezerPreviewExpired('https://cdnt-preview.dzcdn.net/a.mp3?hdnea=exp=1797265120~acl=/*', nowMs),
    false
  );
  // Non-signed static URL -> not expired
  assert.equal(isDeezerPreviewExpired('https://example.com/preview.mp3', nowMs), false);
});

test('TERRITORIES holds 14 worlds and expandArtistsOrGenres expands genres alongside artists', () => {
  assert.equal(TERRITORIES.length, 14);
  const res = expandArtistsOrGenres('Jazz, Don Toliver', () => 0.5);
  assert.deepEqual(res.matchedGenres, ['Jazz Noturno']);
  assert.ok(res.seeds.some((s) => s.name === 'Don Toliver'));
  assert.ok(res.seeds.length >= 6);
});

test('detectDevicePlatform distinguishes iPhone, iPad, Android, Mac, Windows, and Linux', async () => {
  const { detectDevicePlatform } = await import('../web/music-apps.js');

  assert.deepEqual(
    detectDevicePlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5),
    { os: 'ios', isMobile: true, label: 'iPhone / iPad' }
  );
  assert.deepEqual(
    detectDevicePlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5),
    { os: 'ios', isMobile: true, label: 'iPhone / iPad' }
  );
  assert.deepEqual(
    detectDevicePlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5),
    { os: 'android', isMobile: true, label: 'Android' }
  );
  assert.deepEqual(
    detectDevicePlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)', 0),
    { os: 'macos', isMobile: false, label: 'Mac' }
  );
  assert.deepEqual(
    detectDevicePlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0),
    { os: 'windows', isMobile: false, label: 'Windows' }
  );
  assert.deepEqual(
    detectDevicePlatform('Mozilla/5.0 (X11; Linux x86_64)', 0),
    { os: 'linux', isMobile: false, label: 'Linux' }
  );
});

test('lore-web exposes free Gemini and Groq providers and parses Groq completion text', async () => {
  const { AI_PROVIDERS, extractGroqCompletionText } = await import('../web/lore-web.js');
  assert.equal(AI_PROVIDERS.gemini.badge, 'Grátis');
  assert.equal(AI_PROVIDERS.groq.badge, 'Grátis');
  assert.equal(
    extractGroqCompletionText({
      choices: [{ message: { content: '  Um disco   íntimo sobre   amizade.  ' } }],
    }),
    'Um disco íntimo sobre amizade.'
  );
});

test('DeezerClient.searchArtists deduplicates matches and returns photos for picker autocomplete', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 1, name: 'Milo j', picture_medium: 'https://img.example/milo1.jpg', nb_fan: 500000 },
          { id: 2, name: 'Milo J', picture_medium: 'https://img.example/milo2.jpg', nb_fan: 10 },
          { id: 3, name: 'Milo Greene', picture_medium: 'https://img.example/greene.jpg', nb_fan: 80000 },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    const client = new DeezerClient({ useCache: false });
    const artists = await client.searchArtists('Milo', 5);
    assert.equal(artists.length, 2);
    assert.equal(artists[0].name, 'Milo j');
    assert.equal(artists[0].image, 'https://img.example/milo1.jpg');
    assert.equal(artists[1].name, 'Milo Greene');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('onboarding-artists exposes 24 diverse starters and mergeExpandedArtists inserts related without dupes', async () => {
  const { STARTER_ARTISTS, artistImageUrl, mergeExpandedArtists } = await import(
    '../web/onboarding-artists.js'
  );

  assert.equal(STARTER_ARTISTS.length, 24);
  const seenIds = new Set(STARTER_ARTISTS.map((a) => a.id));
  assert.equal(seenIds.size, 24);
  assert.equal(
    STARTER_ARTISTS.every((a) => a.id > 0 && artistImageUrl(a).includes(`/artist/${a.id}/image`)),
    true
  );

  const incoming = [
    { id: 399, name: 'Radiohead', picture_medium: 'https://img.example/rh.jpg', nb_fan: 4000000 },
    { id: 664, name: 'Jeff Buckley', picture_medium: 'https://img.example/jb.jpg', nb_fan: 900000 },
    { id: 743, name: 'Blur', picture_medium: 'https://img.example/blur.jpg', nb_fan: 1800000 },
    { id: 743, name: 'Blur', picture_medium: 'https://img.example/blur.jpg', nb_fan: 1800000 },
  ];

  const merged = mergeExpandedArtists(STARTER_ARTISTS, incoming, {
    afterArtistId: 399,
    maxInsert: 6,
  });
  assert.equal(merged.inserted.length, 2);
  assert.equal(merged.list[0].name, 'Radiohead');
  assert.equal(merged.list[1].name, 'Jeff Buckley');
  assert.equal(merged.list[2].name, 'Blur');
  assert.equal(merged.list.length, 26);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 664, name: 'Jeff Buckley', picture_medium: 'https://img.example/jb2.jpg', nb_fan: 900000, nb_album: 5 },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  try {
    const client = new DeezerClient({ useCache: false });
    const related = await client.getRelatedArtists(399, 5);
    assert.equal(related.length, 1);
    assert.equal(related[0].image, 'https://img.example/jb2.jpg');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const { MAX_PROFILE_ARTISTS } = await import('../web/storage.js');
  assert.equal(MAX_PROFILE_ARTISTS, 60);

  // Append mode & name-anchor fallback when artist starts with id: null
  const withNullAnchor = [{ id: null, name: 'Don Toliver', image: '', fans: 0 }, ...STARTER_ARTISTS];
  const afterByName = mergeExpandedArtists(
    withNullAnchor,
    [{ id: 99901, name: 'SoFaygo', picture_medium: 'https://img.example/sf.jpg', nb_fan: 50000 }],
    { afterArtistId: null, afterArtistName: 'Don Toliver', maxInsert: 6, insertPosition: 'after' }
  );
  assert.equal(afterByName.list[0].name, 'Don Toliver');
  assert.equal(afterByName.list[1].name, 'SoFaygo');

  const appended = mergeExpandedArtists(
    STARTER_ARTISTS,
    [{ id: 99902, name: 'Khruangbin', picture_medium: 'https://img.example/kh.jpg', nb_fan: 300000 }],
    { insertPosition: 'append', maxInsert: 6 }
  );
  assert.equal(appended.list[appended.list.length - 1].name, 'Khruangbin');

  // DeezerClient.searchArtist now returns image field
  const origFetch2 = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        data: [{ id: 123, name: 'Don Toliver', picture_medium: 'https://img.example/dt.jpg', nb_fan: 900000, nb_album: 6 }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  try {
    const client = new DeezerClient({ useCache: false });
    const found = await client.searchArtist('Don Toliver');
    assert.equal(found?.image, 'https://img.example/dt.jpg');
  } finally {
    globalThis.fetch = origFetch2;
  }
});
