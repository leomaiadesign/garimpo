import { APP_NAME, APP_VERSION } from './version.js';
import {
  DEFAULT_MAX_DAILY_APPEARANCES,
  WebDiskCache,
  addWebProfileArtist,
  clearWebDailyImpressions,
  clearWebHistory,
  clearWebTokens,
  ensureSeeded,
  exportBackupPayload,
  importBackupPayload,
  loadWebAiUsage,
  loadWebConfig,
  loadWebDailyImpressions,
  loadWebHistory,
  loadWebProfileArtists,
  markWebAlbum,
  recordWebDailyImpressions,
  removeWebAlbum,
  removeWebProfileArtist,
  saveWebConfig,
} from './storage.js';
import { WebDeezerClient } from './deezer-web.js';
import {
  WebSpotifyClient,
  detectDevicePlatform,
  getWebRedirectUri,
  handleSpotifyCallbackIfPresent,
  openSpotifyUrl,
  startSpotifyLogin,
} from './spotify-web.js';
import {
  AI_PROVIDERS,
  generateWebAiAlbumLore,
  getWebAlbumLore,
  testAiApiKey,
} from './lore-web.js';
import { isDeezerPreviewExpired, pickCuratedTopTracks } from '../src/deezer.js';
import { normalizeText } from '../src/filters.js';
import {
  extractProfileFeedback,
  getRatingMeta,
  mergeRatedSeeds,
} from '../src/profile.js';
import {
  buildTasteGraph,
  discoverEssenciais,
  discoverLadoB,
  discoverLancamentos,
} from '../src/discovery.js';
import {
  TERRITORIES,
  discoverHorizontes,
  expandArtistsOrGenres,
  getTerritoryById,
  inferUserGenresFromSeeds,
} from '../src/horizons.js';

ensureSeeded();

const cache = new WebDiskCache();
const deezer = new WebDeezerClient({ cache, useCache: true });
const spotify = new WebSpotifyClient({ cache });

const RANGE_LABELS = {
  short: '4 semanas',
  medium: '6 meses',
  long: 'Geral',
  all: 'Combinado',
};

const DAYS_OPTIONS = [90, 180, 365];

const state = {
  tab: 'descobrir', // 'descobrir' | 'horizontes' | 'buscar' | 'historico' | 'artistas'
  connected: spotify.isAuthenticated(),
  userProfile: null,

  // Descobrir state
  discoverMode: 'tudo', // 'tudo' | 'essenciais' | 'lancamentos' | 'lado-b'
  range: 'medium',
  days: 180,
  manualArtists: '',
  discoverLoading: false,
  discoverStatus: '',
  discoverError: '',
  discoverData: null, // { sourceLabel, seeds, savedFilteredCount, sections }

  // Horizontes state
  territoryId: null, // null = Opostos mix
  horizonsLoading: false,
  horizonsStatus: '',
  horizonsError: '',
  horizonsData: null,

  // Buscar state
  searchQuery: '',
  searchLoading: false,
  searchSearchedOnce: false,
  searchResults: [],

  // Historico state
  historyFilter: 'all', // 'all' | 'salvo' | 'perfil' | 'ouvido' | 'evitado' | 'ignorado'
  historyQuery: '',

  // Artistas & Perfil Musical state
  artistsLoading: false,
  artistsError: '',
  topArtists: [],
  buildingProfile: loadWebProfileArtists().length === 0,
  pickerQuery: '',
  pickerLoading: false,
  pickerResults: [],

  // Album Lore cache in-memory for quick card/modal updates
  loreByKey: new Map(),
  loreLoadingKeys: new Set(),
  aiGeneratingKeys: new Set(),
  albumEnrichingKeys: new Set(),

  // Modals
  loreModalAlbum: null,
  rateModal: null, // { album, score }
  spotifyModalOpen: false,
  settingsOpen: false,
  settingsFocusSection: '',
  settingsTestingAi: false,
  settingsAiMessage: '',

  // Audio preview state
  playingPreviewKey: '',
  loadingPreviewKey: '',
  previewCurrentTime: 0,
  previewDuration: 30,

  // Toast & Undo
  toast: null, // { text, hasUndo }
  pendingUndo: null,
};

let audioEl = null;
let toastTimer = null;
let previewSeq = 0;
let pickerDebounceTimer = null;

function getActiveAiConfig(cfg = loadWebConfig()) {
  const provider = cfg.aiProvider === 'groq' ? 'groq' : 'gemini';
  const apiKey = provider === 'groq' ? cfg.groqApiKey || '' : cfg.geminiApiKey || '';
  return {
    provider,
    apiKey: apiKey.trim(),
    hasKey: Boolean(apiKey.trim()),
    autoLore: Boolean(cfg.aiAutoLore),
    providerMeta: AI_PROVIDERS[provider] || AI_PROVIDERS.gemini,
  };
}

function handleSpotifyAllowlistError(err) {
  if (!err?.isSpotifyAllowlist) return false;
  clearWebTokens();
  spotify.reload();
  state.connected = false;
  state.userProfile = null;
  state.topArtists = [];
  showToast(err.message);
  render();
  return true;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return '';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

function formatFans(nbFan) {
  if (!nbFan || nbFan <= 0) return '';
  if (nbFan >= 1_000_000) return `${(nbFan / 1_000_000).toFixed(1).replace('.', ',')}M fãs`;
  if (nbFan >= 1_000) return `${(nbFan / 1_000).toFixed(1).replace('.', ',')}k fãs`;
  return `${nbFan} fãs`;
}

function formatDateBR(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function showToast(text, { undo = null } = {}) {
  if (toastTimer) window.clearTimeout(toastTimer);
  state.pendingUndo = undo;
  state.toast = { text, hasUndo: Boolean(undo) };
  render();
  toastTimer = window.setTimeout(() => {
    state.toast = null;
    state.pendingUndo = null;
    render();
  }, undo ? 7500 : 3200);
}

function applyPendingUndo() {
  const undo = state.pendingUndo;
  if (!undo) return;
  state.pendingUndo = null;

  if (undo.prevItem) {
    markWebAlbum(undo.albumKey, undo.prevItem);
    showToast(`Restaurado: ${undo.prevItem.title}`);
  } else {
    removeWebAlbum(undo.albumKey);
    showToast('Ação desfeita.');
  }
}

function formatPreviewTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function syncPlayingTrackProgressDom() {
  const row = document.querySelector('.track-row.is-playing');
  if (!row) return;
  const duration = state.previewDuration > 0 ? state.previewDuration : 30;
  const pct = Math.max(0, Math.min(100, (state.previewCurrentTime / duration) * 100));
  const fill = row.querySelector('.track-progress-fill');
  const line = row.querySelector('.track-progress-line');
  const timer = row.querySelector('.track-timer');
  if (fill) fill.style.width = `${pct.toFixed(1)}%`;
  if (line) line.style.width = `${pct.toFixed(1)}%`;
  if (timer) {
    timer.textContent = `${formatPreviewTime(state.previewCurrentTime)} / ${formatPreviewTime(duration)}`;
  }
}

function stopAudioPreview() {
  previewSeq++;
  if (audioEl) {
    try {
      audioEl.pause();
      audioEl.removeAttribute('src');
      audioEl.load();
    } catch {
      // ignore
    }
  }
  state.playingPreviewKey = '';
  state.loadingPreviewKey = '';
  state.previewCurrentTime = 0;
  state.previewDuration = 30;
}

function ensureAudioElement() {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
        state.previewDuration = audioEl.duration;
        syncPlayingTrackProgressDom();
      }
    });
    audioEl.addEventListener('timeupdate', () => {
      state.previewCurrentTime = audioEl.currentTime || 0;
      if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
        state.previewDuration = audioEl.duration;
      }
      syncPlayingTrackProgressDom();
    });
    audioEl.addEventListener('ended', () => {
      state.playingPreviewKey = '';
      state.previewCurrentTime = 0;
      state.previewDuration = 30;
      render();
    });
  }
  return audioEl;
}

function updateModalTrackPreviewUrl(trackKey, trackId, trackTitle, freshUrl) {
  if (!state.loreModalAlbum || !freshUrl) return;
  const normTarget = normalizeText(trackTitle || '');
  const patchList = (list) =>
    Array.isArray(list)
      ? list.map((t) => {
          const idMatch = trackId && String(t.id || '') === String(trackId);
          const keyMatch = String(t.id || normalizeText(t.title) || t.preview) === trackKey;
          const titleMatch = normTarget && normalizeText(t.title) === normTarget;
          return idMatch || keyMatch || titleMatch ? { ...t, preview: freshUrl } : t;
        })
      : list;

  state.loreModalAlbum = {
    ...state.loreModalAlbum,
    curatedTracks: patchList(state.loreModalAlbum.curatedTracks),
    tracks: patchList(state.loreModalAlbum.tracks),
  };
}

async function resolveFreshTrackPreview({ trackKey, trackId, albumId, trackTitle }) {
  if (trackId) {
    const directUrl = await deezer.getTrackPreview(trackId);
    if (directUrl) {
      updateModalTrackPreviewUrl(trackKey, trackId, trackTitle, directUrl);
      cache.flush();
      return directUrl;
    }
  }

  const targetAlbumId = albumId || state.loreModalAlbum?.deezerAlbumId;
  if (targetAlbumId) {
    const details = await deezer.getAlbumDetails(targetAlbumId, { bypassCache: true });
    cache.flush();
    if (details) {
      const pool = [...(details.curatedTracks || []), ...(details.tracks || [])];
      const normTarget = normalizeText(trackTitle || '');
      const matched =
        (trackId && pool.find((t) => String(t.id || '') === String(trackId))) ||
        (normTarget && pool.find((t) => normalizeText(t.title) === normTarget)) ||
        null;

      if (state.loreModalAlbum && String(state.loreModalAlbum.deezerAlbumId || '') === String(targetAlbumId)) {
        state.loreModalAlbum = {
          ...state.loreModalAlbum,
          curatedTracks: details.curatedTracks || state.loreModalAlbum.curatedTracks,
          tracks: details.tracks || state.loreModalAlbum.tracks,
        };
      }
      if (matched?.preview) return matched.preview;
    }
  }
  return '';
}

async function toggleAudioPreview({ previewUrl, trackKey, trackId, albumId, trackTitle }) {
  if (!trackKey && !previewUrl) return;
  const activeKey = trackKey || previewUrl;

  if (state.playingPreviewKey === activeKey || state.loadingPreviewKey === activeKey) {
    stopAudioPreview();
    render();
    return;
  }

  stopAudioPreview();
  const seq = previewSeq;
  const audio = ensureAudioElement();

  const playUrlNow = async (url) => {
    audio.src = url;
    state.playingPreviewKey = activeKey;
    state.loadingPreviewKey = '';
    render();
    await audio.play();
  };

  if (previewUrl && !isDeezerPreviewExpired(previewUrl)) {
    try {
      await playUrlNow(previewUrl);
      return;
    } catch {
      if (seq !== previewSeq) return;
      // Signed URL may still have been rejected/expired; try one silent refresh
    }
  }

  state.playingPreviewKey = '';
  state.loadingPreviewKey = activeKey;
  render();

  const freshUrl = await resolveFreshTrackPreview({
    trackKey: activeKey,
    trackId,
    albumId,
    trackTitle,
  });
  if (seq !== previewSeq) return;

  if (!freshUrl) {
    state.loadingPreviewKey = '';
    state.playingPreviewKey = '';
    showToast('Não foi possível reproduzir a prévia de áudio.');
    render();
    return;
  }

  try {
    await playUrlNow(freshUrl);
  } catch {
    if (seq !== previewSeq) return;
    state.loadingPreviewKey = '';
    state.playingPreviewKey = '';
    showToast('Não foi possível reproduzir a prévia de áudio.');
    render();
  }
}

function parseManualArtists(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name, idx) => ({
      name,
      rank: idx + 1,
      weight: 1 / Math.sqrt(idx + 1),
    }));
}

function findAlbumByKey(albumKey) {
  if (state.discoverData?.sections) {
    for (const sec of state.discoverData.sections) {
      const found = sec.albums.find((a) => a.albumKey === albumKey);
      if (found) return found;
    }
  }
  if (state.horizonsData?.albums) {
    const found = state.horizonsData.albums.find((a) => a.albumKey === albumKey);
    if (found) return found;
  }
  const fromSearch = state.searchResults.find((a) => a.albumKey === albumKey);
  if (fromSearch) return fromSearch;
  const histItem = loadWebHistory().items[albumKey];
  if (histItem) return { albumKey, ...histItem };
  return null;
}

function formatAlbumReason(album) {
  if (album.mode === 'essenciais') {
    const seeds = (album.connectedSeeds || []).slice(0, 4).join(' + ');
    if (album.overlapCount > 1) {
      return `Conecta ${album.overlapCount} favoritos: ${seeds}`;
    }
    return seeds ? `Similar a ${seeds}` : 'Álbum essencial de artista parecido';
  }
  if (album.mode === 'lancamentos') {
    const when = formatDateBR(album.releaseDate);
    if (album.origin === 'your_artist') return `Seu artista · ${when}`;
    if (album.origin === 'followed') return `Você segue · ${when}`;
    const seeds = (album.connectedSeeds || []).slice(0, 3).join(' + ');
    return `Similar a ${seeds} · ${when}`;
  }
  if (album.mode === 'lado-b') {
    const fans = formatFans(album.artistFans);
    const fanSuffix = fans ? ` (${fans})` : '';
    if (album.discoveryType === 'second_hop') {
      const bridges = (album.bridges || []).slice(0, 2).join(', ');
      const origins = (album.originSeeds || []).slice(0, 3).join(', ');
      return `2º grau via ${bridges} ← ${origins}${fanSuffix}`;
    }
    const origins = (album.originSeeds || []).slice(0, 3).join(' + ');
    return `Joia rara ligada a ${origins}${fanSuffix}`;
  }
  if (album.mode === 'horizontes') {
    const via = album.viaAnchor ? ` (via ${album.viaAnchor})` : '';
    return `${album.territoryName}${via} · ${album.territoryMood}`;
  }
  return '';
}

function getModeBadge(album) {
  if (album.mode === 'essenciais') return { label: 'Essencial', cls: 'badge-outline' };
  if (album.mode === 'lancamentos') return { label: 'Lançamento', cls: 'badge-filled' };
  if (album.mode === 'lado-b') return { label: 'Lado B', cls: 'badge-subtle' };
  if (album.mode === 'horizontes') return { label: album.territoryShortName || 'Horizonte', cls: 'badge-ember' };
  return { label: 'Álbum', cls: 'badge-outline' };
}

// --- Data Actions ---

async function refreshUserProfile() {
  state.connected = spotify.isAuthenticated();
  if (!state.connected) {
    state.userProfile = null;
    return;
  }
  try {
    state.userProfile = await spotify.getMe();
  } catch {
    state.userProfile = null;
  }
}

async function runDiscover({ force = false } = {}) {
  if (state.discoverLoading) return;
  const hasManual = Boolean(state.manualArtists.trim());
  const savedProfile = loadWebProfileArtists();
  const hasSpotify = spotify.isAuthenticated();
  if (!hasManual && !hasSpotify && savedProfile.length === 0) {
    return;
  }

  state.discoverLoading = true;
  state.discoverError = '';
  state.discoverStatus = 'Preparando seu garimpo...';
  if (force) state.discoverData = null;
  render();

  try {
    const history = loadWebHistory();
    const excludedAlbumKeys = new Set(Object.keys(history.items));
    const { boostedSeeds, dislikedArtistNames } = extractProfileFeedback(history.items);
    const dailyImpressions = loadWebDailyImpressions();

    let seeds = [];
    let allKnownTopNames = [];
    let followedArtists = [];
    let sourceLabel = '';

    if (hasManual) {
      const expanded = expandArtistsOrGenres(state.manualArtists);
      seeds = expanded.seeds;
      allKnownTopNames = seeds.map((s) => s.name);
      if (expanded.matchedGenres.length > 0) {
        sourceLabel = `Gênero: ${expanded.matchedGenres.join(', ')}`;
      } else {
        sourceLabel = seeds.length === 1 ? `Foco em ${seeds[0].name}` : `Busca: ${seeds.map((s) => s.name).slice(0, 3).join(', ')}`;
      }
    } else if (hasSpotify) {
      state.discoverStatus = `Lendo seus top artistas no Spotify (${RANGE_LABELS[state.range]})...`;
      render();

      const [me, allTop, followed, savedKeys] = await Promise.all([
        spotify.getMe(),
        spotify.getTopArtists({ range: state.range, limit: 50 }),
        spotify.getFollowedArtists({ max: 60 }),
        spotify.getSavedAlbumKeys({ max: 400 }),
      ]);

      state.userProfile = me;
      if (!allTop || allTop.length === 0) {
        throw new Error('O Spotify não retornou top artistas neste período. Tente outro período ou use artistas manuais.');
      }

      seeds = mergeRatedSeeds(allTop.slice(0, 15), boostedSeeds, 6);
      allKnownTopNames = allTop.map((a) => a.name);
      followedArtists = followed;
      for (const k of savedKeys) excludedAlbumKeys.add(k);
      const extraRated = Math.max(0, seeds.length - Math.min(15, allTop.length));
      const ratedNote = extraRated > 0 ? ` · +${extraRated} do seu perfil` : '';
      sourceLabel = `${me.display_name || me.id} · ${RANGE_LABELS[state.range]}${ratedNote}`;
    } else {
      const baseSeeds = savedProfile.map((a, idx) => ({
        name: a.name,
        rank: idx + 1,
        weight: 1 / Math.sqrt(idx + 1),
      }));
      seeds = mergeRatedSeeds(baseSeeds, boostedSeeds, 6);
      allKnownTopNames = seeds.map((s) => s.name);
      const extraRated = Math.max(0, seeds.length - baseSeeds.length);
      sourceLabel = extraRated > 0
        ? `Seu perfil musical · +${extraRated} das suas notas`
        : 'Seu perfil musical';
    }

    const graph = await buildTasteGraph({
      seeds,
      allKnownTopNames,
      followedArtists,
      dislikedArtistNames: hasManual ? new Set() : dislikedArtistNames,
      deezer,
      onProgress: (msg) => {
        state.discoverStatus = msg;
        const statusEl = document.getElementById('discover-progress');
        if (statusEl) statusEl.textContent = msg;
      },
    });

    if (graph.resolvedSeeds.length === 0) {
      throw new Error('Não encontramos nenhum dos artistas base no catálogo do Deezer.');
    }

    const mode = state.discoverMode;
    const limit = mode === 'tudo' ? 4 : 9;
    const sections = [];
    let essenciais = [];

    if (mode === 'essenciais' || mode === 'tudo') {
      essenciais = await discoverEssenciais(graph, {
        deezer,
        spotify: spotify.isAuthenticated() ? spotify : null,
        limit,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
        resolveSpotifyLinks: spotify.isAuthenticated(),
        onProgress: (msg) => {
          state.discoverStatus = msg;
          const statusEl = document.getElementById('discover-progress');
          if (statusEl) statusEl.textContent = msg;
        },
      });
      sections.push({
        key: 'essenciais',
        title: 'Essenciais',
        subtitle: 'Álbuns marcantes de artistas parecidos cruzando seus favoritos',
        albums: essenciais,
      });
    }

    if (mode === 'lancamentos' || mode === 'tudo') {
      const lancamentos = await discoverLancamentos(graph, {
        deezer,
        spotify: spotify.isAuthenticated() ? spotify : null,
        limit,
        days: state.days,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
        resolveSpotifyLinks: spotify.isAuthenticated(),
        onProgress: (msg) => {
          state.discoverStatus = msg;
          const statusEl = document.getElementById('discover-progress');
          if (statusEl) statusEl.textContent = msg;
        },
      });
      sections.push({
        key: 'lancamentos',
        title: 'Lançamentos recentes',
        subtitle: `Últimos ${state.days} dias entre seus artistas e similares`,
        albums: lancamentos,
      });
    }

    if (mode === 'lado-b' || mode === 'tudo') {
      const extraExcludedAlbums = new Set(excludedAlbumKeys);
      const extraExcludedArtists = new Set();
      for (const al of essenciais) {
        extraExcludedAlbums.add(al.albumKey);
        extraExcludedArtists.add(al.artistId);
      }

      const ladoB = await discoverLadoB(graph, {
        deezer,
        spotify: spotify.isAuthenticated() ? spotify : null,
        limit,
        excludedAlbumKeys: extraExcludedAlbums,
        excludedArtistIds: extraExcludedArtists,
        dailyImpressions,
        maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
        resolveSpotifyLinks: spotify.isAuthenticated(),
        onProgress: (msg) => {
          state.discoverStatus = msg;
          const statusEl = document.getElementById('discover-progress');
          if (statusEl) statusEl.textContent = msg;
        },
      });
      sections.push({
        key: 'lado-b',
        title: 'Lado B · Fora da bolha',
        subtitle: 'Descobertas menos óbvias em 2º grau e joias raras',
        albums: ladoB,
      });
    }

    const flatAlbums = sections.flatMap((s) => s.albums);
    recordWebDailyImpressions(flatAlbums);
    cache.flush();

    state.discoverData = {
      sourceLabel,
      seeds: graph.resolvedSeeds.map((s) => s.name),
      savedFilteredCount: excludedAlbumKeys.size,
      sections,
    };
  } catch (err) {
    if (!handleSpotifyAllowlistError(err)) {
      state.discoverError = err.message || 'Erro ao gerar recomendações.';
    }
  } finally {
    state.discoverLoading = false;
    state.discoverStatus = '';
    cache.flush();
    render();
  }
}

async function runHorizons() {
  if (state.horizonsLoading) return;
  state.horizonsLoading = true;
  state.horizonsError = '';
  state.horizonsStatus = 'Mapeando mundos sonoros opostos ao seu perfil...';
  render();

  try {
    const history = loadWebHistory();
    const excludedAlbumKeys = new Set(Object.keys(history.items));
    const { boostedSeeds, dislikedArtistNames } = extractProfileFeedback(history.items);
    const dailyImpressions = loadWebDailyImpressions();

    let userGenres = [];
    let knownArtistNames = new Set([
      ...boostedSeeds.map((a) => a.name),
      ...Array.from(dislikedArtistNames),
    ].map(normalizeText).filter(Boolean));

    if (spotify.isAuthenticated()) {
      try {
        const [allTop, followed, savedKeys] = await Promise.all([
          spotify.getTopArtists({ range: state.range, limit: 40 }),
          spotify.getFollowedArtists({ max: 60 }),
          spotify.getSavedAlbumKeys({ max: 400 }),
        ]);
        for (const k of savedKeys) excludedAlbumKeys.add(k);
        for (const a of allTop) {
          knownArtistNames.add(normalizeText(a.name));
          if (a.genres?.length) userGenres.push(...a.genres);
        }
        for (const f of followed) knownArtistNames.add(normalizeText(f.name));

        if (!state.territoryId && allTop.length > 0 && userGenres.length < 3) {
          state.horizonsStatus = 'Analisando seu perfil musical para escolher oposição de gêneros...';
          const statusEl = document.getElementById('horizons-progress');
          if (statusEl) statusEl.textContent = state.horizonsStatus;
          const inferred = await inferUserGenresFromSeeds(allTop.slice(0, 10), deezer, 10);
          userGenres.push(...inferred);
        }
      } catch (err) {
        if (err?.isSpotifyAllowlist) {
          handleSpotifyAllowlistError(err);
        }
        // Continue with open territory discovery even if Spotify lookup hiccups
      }
    } else {
      const savedProfile = loadWebProfileArtists();
      for (const a of savedProfile) knownArtistNames.add(normalizeText(a.name));
      const seedSample = [...savedProfile, ...boostedSeeds].slice(0, 8);
      if (!state.territoryId && seedSample.length > 0) {
        state.horizonsStatus = 'Analisando seu perfil musical para escolher oposição de gêneros...';
        const statusEl = document.getElementById('horizons-progress');
        if (statusEl) statusEl.textContent = state.horizonsStatus;
        const inferred = await inferUserGenresFromSeeds(seedSample, deezer, 8);
        userGenres.push(...inferred);
      }
    }

    const res = await discoverHorizontes({
      userGenres,
      knownArtistNames,
      excludedAlbumKeys,
      dailyImpressions,
      maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
      territoryId: state.territoryId,
      deezer,
      spotify: spotify.isAuthenticated() ? spotify : null,
      limit: 9,
      resolveSpotifyLinks: spotify.isAuthenticated(),
      onProgress: (msg) => {
        state.horizonsStatus = msg;
        const statusEl = document.getElementById('horizons-progress');
        if (statusEl) statusEl.textContent = msg;
      },
    });

    recordWebDailyImpressions(res.albums);
    cache.flush();
    state.horizonsData = res;
  } catch (err) {
    state.horizonsError = err.message || 'Erro ao explorar Horizontes.';
  } finally {
    state.horizonsLoading = false;
    state.horizonsStatus = '';
    cache.flush();
    render();
  }
}

async function runAlbumSearch(query) {
  const clean = String(query || '').trim();
  state.searchQuery = clean;
  if (!clean) return;

  state.searchLoading = true;
  state.searchSearchedOnce = true;
  render();

  try {
    const basic = await deezer.searchAlbums(clean, 15);
    state.searchResults = basic;
    cache.flush();
  } catch {
    state.searchResults = [];
    showToast('Erro ao buscar no catálogo do Deezer.');
  } finally {
    state.searchLoading = false;
    render();
  }
}

async function loadTopArtistsTab() {
  if (!spotify.isAuthenticated()) {
    state.topArtists = [];
    return;
  }
  state.artistsLoading = true;
  state.artistsError = '';
  render();
  try {
    state.topArtists = await spotify.getTopArtists({ range: state.range, limit: 24 });
    cache.flush();
  } catch (err) {
    if (!handleSpotifyAllowlistError(err)) {
      state.artistsError = err.message || 'Erro ao ler top artistas do Spotify.';
    }
  } finally {
    state.artistsLoading = false;
    render();
  }
}

async function ensureAlbumEnriched(album) {
  let target = album;
  if (!target.deezerAlbumId && target.artist && target.title) {
    try {
      const candidates = await deezer.searchAlbums(`${target.artist} ${target.title}`, 6);
      const targetTitleNorm = normalizeText(target.title);
      const targetArtistNorm = normalizeText(target.artist);
      const best =
        candidates.find(
          (c) =>
            normalizeText(c.title) === targetTitleNorm &&
            normalizeText(c.artist).includes(targetArtistNorm)
        ) ||
        candidates.find((c) => normalizeText(c.title) === targetTitleNorm) ||
        candidates[0];
      if (best?.deezerAlbumId) {
        target = {
          ...target,
          deezerAlbumId: best.deezerAlbumId,
          cover: target.cover || best.cover || '',
          nbTracks: target.nbTracks || best.nbTracks || 0,
        };
      }
    } catch {
      // Ignore fallback search failures cleanly
    }
  }

  const existingTracks = [...(target.curatedTracks || []), ...(target.tracks || [])];
  const hasStaleOrMissingPreview =
    existingTracks.length > 0 &&
    existingTracks.some((t) => !t.id || isDeezerPreviewExpired(t.preview));

  if (
    target.deezerAlbumId &&
    (!target.curatedTracks?.length || !target.tracks?.length || !target.year || !target.duration || hasStaleOrMissingPreview)
  ) {
    const details = await deezer.getAlbumDetails(target.deezerAlbumId, {
      bypassCache: hasStaleOrMissingPreview,
    });
    const spotifyLink = spotify.isAuthenticated() && !target.spotifyExactMatch
      ? await spotify.findAlbumUrl(target.artist, target.title)
      : { url: target.spotifyUrl, exact: Boolean(target.spotifyExactMatch) };
    cache.flush();
    const mergedTracks = details?.tracks || target.tracks || [];
    const curatedTracks = details?.curatedTracks?.length
      ? details.curatedTracks
      : pickCuratedTopTracks(mergedTracks, 3);
    target = {
      ...target,
      cover: details?.cover || target.cover || '',
      year: details?.release_date ? details.release_date.slice(0, 4) : target.year || '',
      duration: details?.duration || target.duration || 0,
      nbTracks: details?.nb_tracks || target.nbTracks || 0,
      genres: details?.genres || target.genres || [],
      label: details?.label || target.label || '',
      topTracks: details?.topTracks || target.topTracks || [],
      curatedTracks,
      featuredArtists: details?.featuredArtists || target.featuredArtists || [],
      tracks: mergedTracks,
      spotifyUrl: spotifyLink.url || target.spotifyUrl,
      spotifyExactMatch: spotifyLink.exact,
    };
  } else if (!target.curatedTracks?.length && target.tracks?.length) {
    target = {
      ...target,
      curatedTracks: pickCuratedTopTracks(target.tracks, 3),
    };
  }
  return target;
}

async function openLoreModal(album) {
  state.loreModalAlbum = album;
  state.albumEnrichingKeys.add(album.albumKey);
  render();

  let enriched = album;
  try {
    enriched = await ensureAlbumEnriched(album);
  } finally {
    state.albumEnrichingKeys.delete(album.albumKey);
  }

  if (state.loreModalAlbum?.albumKey === album.albumKey) {
    state.loreModalAlbum = enriched;
    render();
  }

  if (!state.loreByKey.has(enriched.albumKey)) {
    state.loreLoadingKeys.add(enriched.albumKey);
    render();
    try {
      const aiCfg = getActiveAiConfig();
      const lore = await getWebAlbumLore(enriched, {
        cache,
        aiProvider: aiCfg.provider,
        aiApiKey: aiCfg.apiKey || null,
        autoAi: aiCfg.autoLore,
      });
      if (lore) state.loreByKey.set(enriched.albumKey, lore);
    } finally {
      state.loreLoadingKeys.delete(enriched.albumKey);
      render();
    }
  }
}

async function openRateModal(album) {
  const existing = loadWebHistory().items[album.albumKey];
  state.rateModal = {
    album,
    score: existing?.rating || 7,
    alreadyMarked: Boolean(existing),
  };
  render();

  const enriched = await ensureAlbumEnriched(album);
  if (state.rateModal?.album?.albumKey === album.albumKey) {
    state.rateModal.album = enriched;
    render();
  }
}

function confirmRateModal({ withRating = true } = {}) {
  if (!state.rateModal) return;
  const { album, score } = state.rateModal;

  markWebAlbum(album.albumKey, {
    title: album.title,
    artist: album.artist,
    year: album.year || '',
    cover: album.cover || '',
    spotifyUrl: album.spotifyUrl || '',
    deezerAlbumId: album.deezerAlbumId || null,
    status: 'ouvido',
    ...(withRating ? { rating: score } : {}),
  });

  state.rateModal = null;

  if (withRating) {
    const meta = getRatingMeta(score);
    if (meta.impact === 'positive') {
      showToast(`${score}/10 (${meta.label}) — ${album.artist} entrou no seu perfil musical!`);
    } else if (meta.impact === 'negative') {
      showToast(`${score}/10 (${meta.label}) — Vamos evitar novos discos de ${album.artist}.`);
    } else {
      showToast(`${score}/10 (${meta.label}) — Salvo no seu histórico.`);
    }
  } else {
    showToast(`Marcado como ouvido: ${album.title}`);
  }
  render();
}

function saveAlbumAction(album) {
  const existing = loadWebHistory().items[album.albumKey];
  if (existing?.status === 'salvo') {
    const prevItem = { ...existing };
    removeWebAlbum(album.albumKey);
    showToast(`Removido de Quero ouvir: ${album.title}`, {
      undo: { albumKey: album.albumKey, prevItem },
    });
  } else {
    markWebAlbum(album.albumKey, {
      title: album.title,
      artist: album.artist,
      year: album.year || '',
      cover: album.cover || '',
      spotifyUrl: album.spotifyUrl || '',
      deezerAlbumId: album.deezerAlbumId || null,
      status: 'salvo',
    });
    showToast(`Salvo em Quero ouvir: ${album.title}`);
  }
  render();
}

function ignoreAlbumAction(album) {
  const existing = loadWebHistory().items[album.albumKey];
  markWebAlbum(album.albumKey, {
    title: album.title,
    artist: album.artist,
    year: album.year || '',
    cover: album.cover || '',
    spotifyUrl: album.spotifyUrl || '',
    deezerAlbumId: album.deezerAlbumId || null,
    status: 'ignorado',
  });
  if (state.loreModalAlbum?.albumKey === album.albumKey) {
    stopAudioPreview();
    state.loreModalAlbum = null;
  }
  showToast(`Ignorado: ${album.title}`, {
    undo: { albumKey: album.albumKey, prevItem: existing ? { ...existing } : null },
  });
  render();
}

function openAlbumOnSpotify(album) {
  const cfg = loadWebConfig();
  const url = album.spotifyUrl || `https://open.spotify.com/search/${encodeURIComponent(`${album.artist} ${album.title}`)}/albums`;
  openSpotifyUrl(url, Boolean(cfg.preferSpotifyApp));
}

// --- Rendering ---

function renderAlbumCard(album) {
  const history = loadWebHistory().items;
  const hist = history[album.albumKey];
  const badge = getModeBadge(album);
  const lore = state.loreByKey.get(album.albumKey);
  const metaParts = [
    album.year,
    album.genres?.[0],
    album.nbTracks ? `${album.nbTracks} faixas` : '',
    formatDuration(album.duration),
  ].filter(Boolean);

  const isSaved = hist?.status === 'salvo';
  const isListened = hist?.status === 'ouvido';

  const ratingTag = hist?.rating
    ? `<span class="badge ${hist.rating >= 8 ? 'badge-ember' : 'badge-filled'}">${hist.rating}/10</span>`
    : isListened
      ? '<span class="badge badge-filled">Ouvido</span>'
      : isSaved
        ? '<span class="badge badge-ember">Quero ouvir</span>'
        : hist?.status === 'ignorado'
          ? '<span class="badge badge-subtle">Ignorado</span>'
          : '';

  const coverHtml = album.cover
    ? `<img class="album-cover" src="${escapeHtml(album.cover)}" alt="Capa de ${escapeHtml(album.title)}" loading="lazy" />`
    : `<div class="album-cover-fallback">${escapeHtml(album.title)}</div>`;

  const loreSnippet = lore?.text
    ? `<div class="album-lore-snippet">${escapeHtml(lore.text)}</div>`
    : '';

  return `
    <article class="album-card is-clickable" data-album-key="${escapeHtml(album.albumKey)}" data-card-open="${escapeHtml(album.albumKey)}">
      <div class="album-cover-wrap">${coverHtml}</div>
      <div class="album-body">
        <div class="album-tags">
          <span class="badge ${badge.cls}">${escapeHtml(badge.label)}</span>
          ${album.year ? `<span class="badge badge-outline">${escapeHtml(album.year)}</span>` : ''}
          ${ratingTag}
        </div>
        <h3 class="album-title">${escapeHtml(album.title)}</h3>
        <p class="album-artist">${escapeHtml(album.artist)}</p>
        <p class="album-reason">${escapeHtml(formatAlbumReason(album))}</p>
        ${metaParts.length ? `<div class="album-meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
        ${loreSnippet}
        <div class="album-actions">
          <button class="btn btn-primary btn-sm" data-action="spotify" data-key="${escapeHtml(album.albumKey)}">Spotify</button>
          <button class="btn btn-neutral btn-sm" data-action="lore" data-key="${escapeHtml(album.albumKey)}">Lore</button>
          ${!isListened ? `
            <button class="btn ${isSaved ? 'btn-saved' : 'btn-neutral'} btn-sm" data-action="save-album" data-key="${escapeHtml(album.albumKey)}">${isSaved ? 'Salvo' : 'Salvar'}</button>
          ` : ''}
          <button class="btn btn-neutral btn-sm" data-action="rate" data-key="${escapeHtml(album.albumKey)}">${hist?.rating ? `${hist.rating}/10` : 'Avaliar'}</button>
          <button class="btn btn-ghost btn-icon" title="Ignorar álbum" data-action="ignore" data-key="${escapeHtml(album.albumKey)}">×</button>
        </div>
      </div>
    </article>
  `;
}

function renderSkeletonGrid(count = 6) {
  return `
    <div class="album-grid">
      ${Array.from({ length: count }, () => `
        <div class="skeleton-card">
          <div class="skeleton-box" style="aspect-ratio:1/1;width:100%;"></div>
          <div style="padding:24px;display:flex;flex-direction:column;gap:10px;">
            <div class="skeleton-box" style="height:22px;width:90px;border-radius:12px;"></div>
            <div class="skeleton-box" style="height:24px;width:78%;border-radius:10px;"></div>
            <div class="skeleton-box" style="height:16px;width:52%;border-radius:8px;"></div>
            <div class="skeleton-box" style="height:38px;width:100%;border-radius:14px;margin-top:8px;"></div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderArtistPickerResultsHtml() {
  const q = state.pickerQuery.trim();
  if (!q) return '';
  if (state.pickerLoading) {
    return `<div class="picker-empty">Buscando artistas...</div>`;
  }
  if (!state.pickerResults.length) {
    return `<div class="picker-empty">Nenhum artista encontrado para "${escapeHtml(q)}". Você ainda pode buscar direto por gênero ou nome.</div>`;
  }
  const savedSet = new Set(loadWebProfileArtists().map((a) => normalizeText(a.name)));
  return `
    <div class="picker-results">
      ${state.pickerResults.map((a) => {
        const added = savedSet.has(normalizeText(a.name));
        const initials = escapeHtml((a.name || '?').slice(0, 2).toUpperCase());
        const avatar = a.image
          ? `<img class="picker-avatar" src="${escapeHtml(a.image)}" alt="" loading="lazy" />`
          : `<div class="picker-avatar-fallback">${initials}</div>`;
        return `
          <div class="picker-item">
            ${avatar}
            <div class="picker-meta">
              <strong>${escapeHtml(a.name)}</strong>
              ${a.fans ? `<span>${escapeHtml(formatFans(a.fans))}</span>` : ''}
            </div>
            ${added
              ? `<button class="btn btn-saved btn-sm" type="button" data-action="remove-profile-artist" data-name="${escapeHtml(a.name)}">Adicionado ✓</button>`
              : `<button class="btn btn-neutral btn-sm" type="button" data-action="add-profile-artist" data-id="${escapeHtml(a.id || '')}" data-name="${escapeHtml(a.name)}" data-image="${escapeHtml(a.image || '')}" data-fans="${escapeHtml(a.fans || 0)}">+ Adicionar</button>`}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderDiscoverTab() {
  const daily = loadWebDailyImpressions();
  const seenToday = Object.keys(daily.albums || {}).length;
  const histCount = Object.keys(loadWebHistory().items).length;
  const savedProfile = loadWebProfileArtists();

  const modes = [
    { id: 'tudo', label: 'Tudo' },
    { id: 'essenciais', label: 'Essenciais' },
    { id: 'lancamentos', label: 'Lançamentos' },
    { id: 'lado-b', label: 'Lado B' },
  ];

  // Clean fullscreen Musical Profile onboarding when disconnected & building profile
  if (!state.connected && state.buildingProfile && !state.discoverData && !state.discoverLoading && !state.discoverError) {
    const starterArtists = [
      'Radiohead',
      'Milo J',
      'Don Toliver',
      'Beach House',
      'Tim Bernardes',
      'Bill Evans',
      'Kendrick Lamar',
      'Frank Ocean',
    ];
    const quickGenres = ['Jazz', 'MPB', 'Dream Pop', 'Cena Latina'];
    const savedSet = new Set(savedProfile.map((a) => normalizeText(a.name)));

    return `
      <section class="landing-hero">
        <span class="badge badge-ember" style="margin-bottom:14px;">100% gratuito · sem criar conta</span>
        <h1 class="landing-title">Monte seu perfil musical em segundos</h1>
        <p class="landing-subtitle">
          Escolha artistas que você ama (ou busque um gênero) para receber álbuns inteiros sob medida sempre que voltar.
        </p>

        <div class="profile-builder">
          <form class="picker-form" id="artist-picker-form">
            <input
              class="input landing-input"
              id="artist-picker-input"
              type="search"
              placeholder="Buscar artista para adicionar ao perfil (ex: Radiohead, Milo J, Don Toliver)..."
              value="${escapeHtml(state.pickerQuery)}"
              autocomplete="off"
            />
          </form>

          <div id="artist-picker-results">${renderArtistPickerResultsHtml()}</div>

          ${savedProfile.length > 0 ? `
            <div class="selected-artists">
              ${savedProfile.map((a) => `
                <button class="artist-chip" type="button" data-action="remove-profile-artist" data-name="${escapeHtml(a.name)}" title="Remover ${escapeHtml(a.name)}">
                  ${a.image ? `<img src="${escapeHtml(a.image)}" alt="" />` : ''}
                  <span>${escapeHtml(a.name)}</span>
                  <span aria-hidden="true">×</span>
                </button>
              `).join('')}
            </div>
          ` : ''}

          ${savedProfile.length < 5 ? `
            <div class="starter-row">
              <span class="starter-label">Sugestões para começar:</span>
              <div class="selected-artists">
                ${starterArtists.map((name) => {
                  const active = savedSet.has(normalizeText(name));
                  return `<button class="seg-btn ${active ? 'is-active' : ''}" type="button" data-action="add-starter-artist" data-artist="${escapeHtml(name)}">${active ? '✓ ' : '+ '}${escapeHtml(name)}</button>`;
                }).join('')}
              </div>
            </div>
          ` : ''}
        </div>

        <div class="landing-actions" style="margin-top:18px;">
          <button class="btn btn-primary btn-lg" type="button" data-action="start-profile-discover">
            ${savedProfile.length > 0 ? `Salvar perfil (${savedProfile.length}) e garimpar` : 'Salvar perfil e garimpar'}
          </button>
          <button class="btn btn-ghost btn-lg" type="button" data-action="connect-spotify">Conectar Spotify</button>
        </div>

        <div class="landing-chips">
          <span style="font-size:12px;color:var(--color-fog);align-self:center;">Ou explorar por gênero:</span>
          ${quickGenres.map((seed) => `
            <button class="seg-btn" type="button" data-action="quick-seed" data-seed="${escapeHtml(seed)}">${escapeHtml(seed)}</button>
          `).join('')}
        </div>
      </section>
    `;
  }

  const manualRefineStrip = !state.connected && (state.manualArtists.trim() || savedProfile.length === 0)
    ? `
      <div class="toolbar">
        <form class="manual-bar" id="manual-discover-form" style="flex:1 1 380px;">
          <input class="input" id="manual-artists-input" type="text" placeholder="Pesquise outro artista ou gênero..." value="${escapeHtml(state.manualArtists)}" />
          <button class="btn btn-primary" type="submit">Garimpar</button>
        </form>
        <div class="toolbar-right">
          ${savedProfile.length > 0
            ? `<button class="btn btn-neutral" type="button" data-action="use-saved-profile">Voltar ao meu perfil (${savedProfile.length})</button>`
            : `<button class="btn btn-neutral" type="button" data-action="set-tab" data-tab="artistas">Montar perfil</button>`}
          <button class="btn btn-ghost" type="button" data-action="connect-spotify">Conectar Spotify</button>
        </div>
      </div>
    `
    : '';

  let contentHtml = '';
  if (state.discoverLoading) {
    contentHtml = `
      <div class="toolbar">
        <span id="discover-progress" style="font-size:14px;color:var(--color-iron);">${escapeHtml(state.discoverStatus)}</span>
        <span class="badge badge-outline">Buscando novidades</span>
      </div>
      ${renderSkeletonGrid(6)}
    `;
  } else if (state.discoverError) {
    contentHtml = `
      <div class="empty-card">
        <h3>Não foi possível completar a busca</h3>
        <p>${escapeHtml(state.discoverError)}</p>
        <button class="btn btn-primary" data-action="refresh-discover">Tentar novamente</button>
      </div>
    `;
  } else if (!state.discoverData) {
    contentHtml = renderSkeletonGrid(6);
  } else {
    contentHtml = state.discoverData.sections
      .map((sec) => {
        if (!sec.albums.length) {
          return `
            <section class="section-block">
              <div class="section-head">
                <h2 class="section-title">${escapeHtml(sec.title)}</h2>
                <p class="section-sub">${escapeHtml(sec.subtitle)}</p>
              </div>
              <div class="empty-card">
                <p style="margin-bottom:0;">Nenhum álbum encontrado com os filtros atuais. Tente ampliar o período ou os dias.</p>
              </div>
            </section>
          `;
        }
        return `
          <section class="section-block">
            <div class="section-head">
              <h2 class="section-title">${escapeHtml(sec.title)}</h2>
              <p class="section-sub">${escapeHtml(sec.subtitle)}</p>
            </div>
            <div class="album-grid">
              ${sec.albums.map(renderAlbumCard).join('')}
            </div>
          </section>
        `;
      })
      .join('');
  }

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Descobrir álbuns</h1>
        <p class="view-subtitle">
          ${state.discoverData
            ? `${escapeHtml(state.discoverData.sourceLabel || '')} · ${escapeHtml(state.discoverData.seeds.slice(0, 5).join(', '))}${state.discoverData.seeds.length > 5 ? ` +${state.discoverData.seeds.length - 5}` : ''}`
            : 'Álbuns inteiros filtrados pelo seu histórico, com rotação diária de novidades.'}
        </p>
      </div>
      <div class="view-meta-strip">
        ${!state.connected && savedProfile.length > 0 ? `
          <button class="btn btn-neutral btn-sm" type="button" data-action="set-tab" data-tab="artistas">Editar perfil (${savedProfile.length})</button>
        ` : ''}
        <span class="badge badge-outline">${histCount} no histórico</span>
        <span class="badge badge-subtle">${seenToday} vistos hoje</span>
      </div>
    </div>

    ${manualRefineStrip}

    <div class="toolbar">
      <div class="segmented">
        ${modes.map((m) => `
          <button class="seg-btn ${state.discoverMode === m.id ? 'is-active' : ''}" data-action="set-mode" data-mode="${m.id}">
            ${escapeHtml(m.label)}
          </button>
        `).join('')}
      </div>
      <div class="toolbar-right">
        ${state.connected ? `
          <select class="select" id="range-select" aria-label="Período do Spotify">
            ${Object.entries(RANGE_LABELS).map(([k, label]) => `
              <option value="${k}" ${state.range === k ? 'selected' : ''}>Período: ${escapeHtml(label)}</option>
            `).join('')}
          </select>
        ` : ''}
        ${state.discoverMode === 'tudo' || state.discoverMode === 'lancamentos' ? `
          <select class="select" id="days-select" aria-label="Janela de lançamentos">
            ${DAYS_OPTIONS.map((d) => `
              <option value="${d}" ${state.days === d ? 'selected' : ''}>Últimos ${d} dias</option>
            `).join('')}
          </select>
        ` : ''}
        <button class="btn btn-primary" data-action="refresh-discover" ${state.discoverLoading ? 'disabled' : ''}>
          Atualizar novidades
        </button>
      </div>
    </div>

    ${contentHtml}
  `;
}

function renderHorizontesTab() {
  const activeTerr = state.territoryId ? getTerritoryById(state.territoryId) : null;

  let bodyHtml = '';
  if (state.horizonsLoading) {
    bodyHtml = `
      <div class="toolbar">
        <span id="horizons-progress" style="font-size:14px;color:var(--color-iron);">${escapeHtml(state.horizonsStatus)}</span>
        <span class="badge badge-ember">Explorando</span>
      </div>
      ${renderSkeletonGrid(6)}
    `;
  } else if (state.horizonsError) {
    bodyHtml = `
      <div class="empty-card">
        <h3>Erro ao carregar Horizontes</h3>
        <p>${escapeHtml(state.horizonsError)}</p>
        <button class="btn btn-primary" data-action="refresh-horizons">Tentar novamente</button>
      </div>
    `;
  } else if (!state.horizonsData) {
    bodyHtml = renderSkeletonGrid(6);
  } else {
    bodyHtml = `
      <div class="album-grid">
        ${state.horizonsData.albums.map(renderAlbumCard).join('')}
      </div>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Novos horizontes</h1>
        <p class="view-subtitle">
          ${activeTerr
            ? `${escapeHtml(activeTerr.name)} — ${escapeHtml(activeTerr.description)}`
            : 'Mundos sonoros e emocionais opostos ao que você já escuta, para descobrir sensações novas.'}
        </p>
      </div>
      <div class="view-meta-strip">
        <span class="badge badge-ember">${activeTerr ? escapeHtml(activeTerr.shortName) : 'Opostos ao seu gosto'}</span>
      </div>
    </div>

    <div class="toolbar horizontes-toolbar">
      <div class="segmented">
        <button class="seg-btn is-ember ${!state.territoryId ? 'is-active' : ''}" data-action="set-territory" data-id="">
          Opostos ao meu gosto
        </button>
        ${TERRITORIES.map((t) => `
          <button class="seg-btn is-ember ${state.territoryId === t.id ? 'is-active' : ''}" data-action="set-territory" data-id="${t.id}">
            ${escapeHtml(t.shortName)}
          </button>
        `).join('')}
      </div>
      <div class="toolbar-right">
        <button class="btn btn-primary" data-action="refresh-horizons" ${state.horizonsLoading ? 'disabled' : ''}>
          Sortear discos
        </button>
      </div>
    </div>

    ${bodyHtml}
  `;
}

function renderBuscarTab() {
  let bodyHtml = '';
  if (state.searchLoading) {
    bodyHtml = renderSkeletonGrid(6);
  } else if (state.searchResults.length > 0) {
    bodyHtml = `
      <div class="album-grid">
        ${state.searchResults.map(renderAlbumCard).join('')}
      </div>
    `;
  } else if (state.searchSearchedOnce) {
    bodyHtml = `
      <div class="empty-card">
        <h3>Nenhum álbum encontrado</h3>
        <p>Tente incluir o nome do artista junto com um trecho do título do disco.</p>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="empty-card">
        <h3>Busque qualquer disco que você ouviu</h3>
        <p>Encontre álbuns fora do garimpo (como Milo J, Beach House ou qualquer outro), dê nota de 1 a 10 e alimente seu perfil musical.</p>
      </div>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Buscar & Avaliar</h1>
        <p class="view-subtitle">Encontre qualquer álbum ou EP para ler a lore, ouvir prévias ou avaliar de 1 a 10.</p>
      </div>
    </div>

    <div class="toolbar">
      <form class="manual-bar" id="album-search-form" style="width:100%;">
        <input class="input" id="album-search-input" type="search" placeholder="Digite o nome do álbum ou artista (ex: Milo J 111)..." value="${escapeHtml(state.searchQuery)}" />
        <button class="btn btn-primary" type="submit" ${state.searchLoading ? 'disabled' : ''}>Buscar álbum</button>
      </form>
    </div>

    ${bodyHtml}
  `;
}

function renderHistoricoTab() {
  const history = loadWebHistory().items;
  const allEntries = Object.entries(history)
    .map(([key, item]) => ({ albumKey: key, ...item }))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const savedCount = allEntries.filter((e) => e.status === 'salvo').length;
  const profileCount = allEntries.filter((e) => e.rating >= 7).length;
  const listenedCount = allEntries.filter((e) => e.status === 'ouvido').length;
  const avoidedCount = allEntries.filter((e) => e.rating && e.rating <= 4).length;
  const ignoredCount = allEntries.filter((e) => e.status === 'ignorado').length;

  const q = normalizeText(state.historyQuery);
  const filtered = allEntries.filter((item) => {
    if (state.historyFilter === 'salvo' && item.status !== 'salvo') return false;
    if (state.historyFilter === 'perfil' && !(item.rating >= 7)) return false;
    if (state.historyFilter === 'ouvido' && item.status !== 'ouvido') return false;
    if (state.historyFilter === 'evitado' && !(item.rating && item.rating <= 4)) return false;
    if (state.historyFilter === 'ignorado' && item.status !== 'ignorado') return false;
    if (q) {
      const hay = normalizeText(`${item.title} ${item.artist}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filters = [
    { id: 'all', label: `Todos (${allEntries.length})` },
    { id: 'salvo', label: `Quero ouvir (${savedCount})`, ember: true },
    { id: 'perfil', label: `No perfil (${profileCount})` },
    { id: 'ouvido', label: `Ouvidos (${listenedCount})` },
    { id: 'evitado', label: `Evitados (${avoidedCount})` },
    { id: 'ignorado', label: `Ignorados (${ignoredCount})` },
  ];

  const emptyStateHtml = state.historyFilter === 'salvo' && !q
    ? `
      <div class="empty-card">
        <h3>Nenhum álbum salvo em Quero ouvir</h3>
        <p>Clique em <strong>Salvar</strong> em qualquer cartão de disco em Descobrir, Horizontes ou Buscar para guardar aqui os álbuns que você quer ouvir depois.</p>
      </div>
    `
    : `
      <div class="empty-card">
        <h3>Nenhum álbum nesse filtro</h3>
        <p>Ajuste a busca ou explore novos álbuns em Descobrir e Horizontes.</p>
      </div>
    `;

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Seu histórico</h1>
        <p class="view-subtitle">Seus discos salvos, ouvidos e ignorados — suas melhores notas guiam as próximas buscas.</p>
      </div>
    </div>

    <div class="stats-row">
      <button type="button" class="stat-card is-clickable ${state.historyFilter === 'salvo' ? 'is-active' : ''}" data-action="set-history-filter" data-filter="salvo">
        <span class="stat-value">${savedCount}</span><span class="stat-label">Quero ouvir</span>
      </button>
      <button type="button" class="stat-card is-clickable ${state.historyFilter === 'ouvido' ? 'is-active' : ''}" data-action="set-history-filter" data-filter="ouvido">
        <span class="stat-value">${listenedCount}</span><span class="stat-label">Ouvidos</span>
      </button>
      <button type="button" class="stat-card is-clickable ${state.historyFilter === 'perfil' ? 'is-active' : ''}" data-action="set-history-filter" data-filter="perfil">
        <span class="stat-value">${profileCount}</span><span class="stat-label">No perfil</span>
      </button>
      <button type="button" class="stat-card is-clickable ${state.historyFilter === 'all' ? 'is-active' : ''}" data-action="set-history-filter" data-filter="all">
        <span class="stat-value">${allEntries.length}</span><span class="stat-label">Total</span>
      </button>
    </div>

    <div class="toolbar">
      <div class="segmented">
        ${filters.map((f) => `
          <button class="seg-btn ${f.ember ? 'is-ember' : ''} ${state.historyFilter === f.id ? 'is-active' : ''}" data-action="set-history-filter" data-filter="${f.id}">
            ${escapeHtml(f.label)}
          </button>
        `).join('')}
      </div>
      <div class="toolbar-right" style="flex:1 1 240px;justify-content:flex-end;">
        <input class="input" id="history-filter-input" type="search" placeholder="Filtrar por disco ou artista..." value="${escapeHtml(state.historyQuery)}" style="min-width:220px;" />
      </div>
    </div>

    ${filtered.length === 0
      ? emptyStateHtml
      : `
        <div class="history-list">
          ${filtered.map((item) => {
            const meta = item.rating ? getRatingMeta(item.rating) : null;
            const statusBadge = item.rating
              ? `<span class="badge ${item.rating >= 8 ? 'badge-ember' : item.rating >= 7 ? 'badge-filled' : 'badge-outline'}">${item.rating}/10 · ${escapeHtml(meta?.label || '')}</span>`
              : item.status === 'salvo'
                ? '<span class="badge badge-ember">Quero ouvir</span>'
                : item.status === 'ignorado'
                  ? '<span class="badge badge-subtle">Ignorado</span>'
                  : '<span class="badge badge-outline">Ouvido</span>';

            return `
              <div class="history-row is-clickable" data-card-open="${escapeHtml(item.albumKey)}">
                <div class="history-main">
                  ${item.cover ? `<img class="history-cover" src="${escapeHtml(item.cover)}" alt="" loading="lazy" />` : ''}
                  <div class="history-info">
                    <p class="history-title">${escapeHtml(item.title)}${item.year ? ` <span style="font-weight:400;color:var(--color-fog);">(${escapeHtml(item.year)})</span>` : ''}</p>
                    <p class="history-sub">${escapeHtml(item.artist)}</p>
                  </div>
                </div>
                <div class="history-actions">
                  ${statusBadge}
                  ${item.status === 'salvo' ? `<button class="btn btn-ghost btn-sm" data-action="ignore" data-key="${escapeHtml(item.albumKey)}">Ignorar</button>` : ''}
                  <button class="btn btn-neutral btn-sm" data-action="rate" data-key="${escapeHtml(item.albumKey)}">${item.rating ? 'Editar nota' : 'Avaliar'}</button>
                  <button class="btn btn-primary btn-sm" data-action="spotify" data-key="${escapeHtml(item.albumKey)}">Spotify</button>
                  <button class="btn btn-ghost btn-icon" title="Remover do histórico" data-action="remove-history" data-key="${escapeHtml(item.albumKey)}">×</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
  `;
}

function renderArtistasTab() {
  const feedback = extractProfileFeedback(loadWebHistory().items);
  const savedProfile = loadWebProfileArtists();

  const savedProfileSection = `
    <section class="section-block">
      <div class="section-head">
        <div>
          <h2 class="section-title">Seu Perfil Musical</h2>
          <p class="section-sub">Salvo localmente no seu navegador — funciona para todos sem limite de contas</p>
        </div>
        ${savedProfile.length > 0 ? `
          <button class="btn btn-primary btn-sm" data-action="use-saved-profile">Garimpar com este perfil</button>
        ` : ''}
      </div>

      <div class="toolbar" style="flex-direction:column;align-items:stretch;gap:12px;">
        <form class="picker-form" id="artist-picker-form" style="width:100%;">
          <input
            class="input"
            id="artist-picker-input"
            type="search"
            style="width:100%;"
            placeholder="Adicionar artista ao perfil (ex: Radiohead, Milo J, Don Toliver)..."
            value="${escapeHtml(state.pickerQuery)}"
            autocomplete="off"
          />
        </form>
        <div id="artist-picker-results">${renderArtistPickerResultsHtml()}</div>
      </div>

      ${savedProfile.length === 0 ? `
        <div class="empty-card">
          <h3>Nenhum artista salvo no perfil ainda</h3>
          <p>Adicione seus artistas favoritos acima para receber recomendações personalizadas sempre que abrir o site.</p>
        </div>
      ` : `
        <div class="artist-grid">
          ${savedProfile.map((a) => {
            const initials = escapeHtml((a.name || '?').slice(0, 2).toUpperCase());
            const avatar = a.image
              ? `<img class="artist-avatar" src="${escapeHtml(a.image)}" alt="${escapeHtml(a.name)}" loading="lazy" />`
              : `<div class="artist-avatar-placeholder">${initials}</div>`;
            return `
              <div class="artist-card">
                ${avatar}
                <div class="artist-meta">
                  <p class="artist-name">${escapeHtml(a.name)}</p>
                  <p class="artist-sub">${a.fans ? escapeHtml(formatFans(a.fans)) : 'No seu perfil'}</p>
                </div>
                <button class="btn btn-neutral btn-sm" data-action="discover-artist" data-artist="${escapeHtml(a.name)}">Garimpar</button>
                <button class="btn btn-ghost btn-icon" title="Remover do perfil" data-action="remove-profile-artist" data-name="${escapeHtml(a.name)}">×</button>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </section>
  `;

  let spotifySection = '';
  if (!state.connected) {
    spotifySection = `
      <div class="toolbar" style="margin-bottom:0;">
        <div>
          <strong style="font-size:15px;color:var(--color-obsidian);">Spotify (opcional)</strong>
          <p style="margin:3px 0 0;font-size:13px;color:var(--color-steel);">Puxa seus top artistas automaticamente para contas autorizadas no app (limite gratuito do Spotify: 5 usuários).</p>
        </div>
        <button class="btn btn-neutral" data-action="connect-spotify">Conectar Spotify</button>
      </div>
    `;
  } else if (state.artistsLoading) {
    spotifySection = `<div class="toolbar"><span style="font-size:14px;">Carregando seus top artistas...</span></div>`;
  } else if (state.artistsError) {
    spotifySection = `
      <div class="empty-card">
        <h3>Erro ao ler artistas do Spotify</h3>
        <p>${escapeHtml(state.artistsError)}</p>
        <button class="btn btn-primary" data-action="reload-artists">Tentar novamente</button>
      </div>
    `;
  } else {
    spotifySection = `
      <section class="section-block">
        <div class="section-head">
          <h2 class="section-title">Seus top artistas no Spotify</h2>
          <p class="section-sub">${escapeHtml(RANGE_LABELS[state.range])}</p>
        </div>
        <div class="artist-grid">
          ${state.topArtists.map((a, idx) => {
            const initials = escapeHtml((a.name || '?').slice(0, 2).toUpperCase());
            const avatar = a.image
              ? `<img class="artist-avatar" src="${escapeHtml(a.image)}" alt="${escapeHtml(a.name)}" loading="lazy" />`
              : `<div class="artist-avatar-placeholder">${initials}</div>`;
            return `
              <div class="artist-card">
                ${avatar}
                <div class="artist-meta">
                  <p class="artist-name">${String(idx + 1).padStart(2, '0')} · ${escapeHtml(a.name)}</p>
                  <p class="artist-sub">${escapeHtml((a.genres || []).slice(0, 2).join(' · ') || 'Spotify')}</p>
                </div>
                <button class="btn btn-neutral btn-sm" data-action="discover-artist" data-artist="${escapeHtml(a.name)}">Garimpar</button>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  const ratedSection = feedback.boostedSeeds.length > 0
    ? `
      <section class="section-block">
        <div class="section-head">
          <h2 class="section-title">Adicionados pelo seu perfil</h2>
          <p class="section-sub">Artistas promovidos automaticamente pelas suas avaliações positivas</p>
        </div>
        <div class="artist-grid">
          ${feedback.boostedSeeds.map((s) => `
            <div class="artist-card">
              <div class="artist-avatar-placeholder">${escapeHtml(s.name.slice(0, 2).toUpperCase())}</div>
              <div class="artist-meta">
                <p class="artist-name">${escapeHtml(s.name)}</p>
                <p class="artist-sub">Nota máxima ${s.rating}/10</p>
              </div>
              <button class="btn btn-neutral btn-sm" data-action="discover-artist" data-artist="${escapeHtml(s.name)}">Garimpar</button>
            </div>
          `).join('')}
        </div>
      </section>
    `
    : '';

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Seus artistas</h1>
        <p class="view-subtitle">A base musical usada para cruzar gostos e descobrir álbuns novos.</p>
      </div>
      ${state.connected ? `
        <div class="toolbar-right">
          <select class="select" id="artists-range-select" aria-label="Período">
            ${Object.entries(RANGE_LABELS).map(([k, label]) => `
              <option value="${k}" ${state.range === k ? 'selected' : ''}>Período: ${escapeHtml(label)}</option>
            `).join('')}
          </select>
        </div>
      ` : ''}
    </div>

    ${savedProfileSection}
    ${ratedSection}
    ${spotifySection}
  `;
}

function renderLoreModal() {
  const album = state.loreModalAlbum;
  if (!album) return '';

  const lore = state.loreByKey.get(album.albumKey);
  const isLoading = state.loreLoadingKeys.has(album.albumKey);
  const isEnriching = state.albumEnrichingKeys.has(album.albumKey);
  const isAiGenerating = state.aiGeneratingKeys.has(album.albumKey);
  const isAi = lore?.source === 'Gemini IA' || lore?.source === 'Groq IA';
  const aiCfg = getActiveAiConfig();
  const topPreviews = album.curatedTracks?.length
    ? album.curatedTracks.slice(0, 3)
    : pickCuratedTopTracks(album.tracks || [], 3);
  const hist = loadWebHistory().items[album.albumKey];

  const coverHtml = album.cover
    ? `<img class="lore-cover" src="${escapeHtml(album.cover)}" alt="${escapeHtml(album.title)}" />`
    : `<div class="lore-cover album-cover-fallback" style="border-radius:24px;">${escapeHtml(album.title.slice(0, 2))}</div>`;

  let loreContent = `<p style="color:var(--color-fog);">Buscando história e contexto do projeto...</p>`;
  if (!isLoading && lore?.text) {
    loreContent = `<p>${escapeHtml(lore.text)}</p>`;
  } else if (!isLoading) {
    loreContent = `<p style="color:var(--color-fog);">Resumo adicional indisponível para este disco no momento.</p>`;
  }

  return `
    <div class="modal-backdrop" data-action="close-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Ficha do disco">
        <div class="modal-head">
          <div class="lore-hero" style="margin-bottom:0;">
            ${coverHtml}
            <div>
              <div class="album-tags" style="margin-bottom:8px;">
                <span class="badge ${getModeBadge(album).cls}">${escapeHtml(getModeBadge(album).label)}</span>
                ${album.year ? `<span class="badge badge-outline">${escapeHtml(album.year)}</span>` : ''}
                ${hist?.status === 'salvo' ? '<span class="badge badge-ember">Quero ouvir</span>' : ''}
                ${hist?.status === 'ignorado' ? '<span class="badge badge-subtle">Ignorado</span>' : ''}
                ${hist?.rating ? `<span class="badge badge-ember">${hist.rating}/10</span>` : ''}
              </div>
              <h2 style="margin:0;font-size:24px;font-weight:600;line-height:1.2;color:var(--color-obsidian);">${escapeHtml(album.title)}</h2>
              <p style="margin:4px 0 0;font-size:15px;color:var(--color-steel);">${escapeHtml(album.artist)}</p>
              <p style="margin:6px 0 0;font-size:12px;color:var(--color-fog);">
                ${escapeHtml([album.genres?.join(' / '), album.nbTracks ? `${album.nbTracks} faixas` : '', formatDuration(album.duration), album.label].filter(Boolean).join(' · '))}
              </p>
            </div>
          </div>
          <button class="modal-close" data-action="close-lore" aria-label="Fechar">×</button>
        </div>

        <div class="lore-box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:13px;color:var(--color-obsidian);">Sobre o projeto</strong>
            ${lore?.source ? `<span class="badge ${isAi ? 'badge-ember' : 'badge-outline'}">${escapeHtml(lore.source)}</span>` : ''}
          </div>
          ${loreContent}
          ${!isLoading && !isAi ? `
            <div class="lore-ai-bar">
              <span>${lore?.lang === 'en'
                ? 'Resumo da Wikipedia em inglês · gere uma análise em português com IA gratuita.'
                : 'Resumo automático da Wikipedia/catálogo · quer aprofundar no significado do disco?'}</span>
              ${aiCfg.hasKey
                ? `<button class="btn btn-neutral btn-sm" data-action="generate-ai-lore" data-key="${escapeHtml(album.albumKey)}" ${isAiGenerating ? 'disabled' : ''}>${isAiGenerating ? 'Gerando com IA...' : `Resumir com ${aiCfg.providerMeta.shortName}`}</button>`
                : `<button class="btn btn-neutral btn-sm" data-action="open-ai-setup">Ativar resumo com IA (grátis)</button>`}
            </div>
          ` : ''}
        </div>

        ${album.featuredArtists?.length ? `
          <p style="margin:0 0 12px;font-size:13px;color:var(--color-steel);">
            <strong>Participações:</strong> ${escapeHtml(album.featuredArtists.join(', '))}
          </p>
        ` : ''}

        ${topPreviews.length ? `
          <div style="margin-bottom:20px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
              <strong style="font-size:13px;color:var(--color-obsidian);">Mais curtidas do álbum</strong>
              <span class="badge badge-subtle">Top 3 · prévias 30s</span>
            </div>
            <div class="tracks-list">
              ${topPreviews.map((t, idx) => {
                const trackKey = String(t.id || normalizeText(t.title) || t.preview);
                const isPlaying = state.playingPreviewKey === trackKey;
                const isTrackLoading = state.loadingPreviewKey === trackKey;
                const duration = state.previewDuration > 0 ? state.previewDuration : 30;
                const pct = isPlaying ? Math.max(0, Math.min(100, (state.previewCurrentTime / duration) * 100)) : 0;
                return `
                  <div class="track-row ${isPlaying ? 'is-playing' : ''}" ${isPlaying ? 'data-seek-preview="1" title="Clique para avançar ou voltar na prévia"' : ''}>
                    ${isPlaying ? `
                      <div class="track-progress-fill" style="width:${pct.toFixed(1)}%;"></div>
                      <div class="track-progress-line" style="width:${pct.toFixed(1)}%;"></div>
                    ` : ''}
                    <span class="track-row-info" style="min-width:0;">
                      <span style="color:var(--color-fog);">${String(idx + 1).padStart(2, '0')}</span>
                      <span>${escapeHtml(t.title)}</span>
                      ${idx === 0 && t.rank > 0 ? '<span class="badge badge-subtle">Destaque</span>' : ''}
                    </span>
                    <div class="track-row-controls">
                      ${isPlaying ? `<span class="track-timer">${formatPreviewTime(state.previewCurrentTime)} / ${formatPreviewTime(duration)}</span>` : ''}
                      ${t.preview || t.id
                        ? `<button class="btn btn-neutral btn-sm" data-action="toggle-preview" data-track-key="${escapeHtml(trackKey)}" data-track-id="${escapeHtml(t.id || '')}" data-album-id="${escapeHtml(album.deezerAlbumId || '')}" data-track-title="${escapeHtml(t.title)}" data-url="${escapeHtml(t.preview || '')}" ${isTrackLoading ? 'disabled' : ''}>${isTrackLoading ? 'Carregando...' : isPlaying ? 'Pausar' : 'Ouvir 30s'}</button>`
                        : `<span style="font-size:12px;color:var(--color-ash);">${formatDuration(t.duration)}</span>`}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : isEnriching ? `
          <div style="margin-bottom:20px;">
            <p style="margin:0;font-size:13px;color:var(--color-fog);">Buscando as 3 faixas mais curtidas...</p>
          </div>
        ` : ''}

        <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;">
          ${hist?.status !== 'ouvido' && hist?.status !== 'ignorado' ? `
            <button class="btn btn-ghost" data-action="ignore" data-key="${escapeHtml(album.albumKey)}">Ignorar</button>
          ` : ''}
          ${hist?.status !== 'ouvido' ? `
            <button class="btn ${hist?.status === 'salvo' ? 'btn-ghost' : 'btn-neutral'}" data-action="save-album" data-key="${escapeHtml(album.albumKey)}">${hist?.status === 'salvo' ? 'Remover de Quero ouvir' : 'Salvar para ouvir'}</button>
          ` : ''}
          <button class="btn btn-neutral" data-action="rate" data-key="${escapeHtml(album.albumKey)}">${hist?.rating ? `Editar nota (${hist.rating}/10)` : 'Avaliar'}</button>
          <button class="btn btn-primary" data-action="spotify" data-key="${escapeHtml(album.albumKey)}">Abrir no Spotify</button>
        </div>
      </div>
    </div>
  `;
}

function renderRateModal() {
  if (!state.rateModal) return '';
  const { album, score, alreadyMarked } = state.rateModal;
  const meta = getRatingMeta(score);
  const isHigh = score >= 8;

  const impactTitle =
    meta.impact === 'positive'
      ? 'Entra no seu perfil musical'
      : meta.impact === 'negative'
        ? 'Sinal negativo nas recomendações'
        : 'Neutro · apenas no histórico';

  return `
    <div class="modal-backdrop" data-action="close-backdrop">
      <div class="modal-card is-dark rate-center" role="dialog" aria-modal="true" aria-label="Avaliar álbum">
        <div class="modal-head" style="margin-bottom:8px;">
          <span class="badge ${isHigh ? 'badge-ember' : 'badge-filled'}">Avaliação · 1 a 10</span>
          <button class="modal-close" data-action="close-rate" aria-label="Cancelar">×</button>
        </div>

        <h2 class="rate-album-title">${escapeHtml(album.title)}</h2>
        <p class="rate-album-sub">${escapeHtml(album.artist)}${album.year ? ` (${escapeHtml(album.year)})` : ''}</p>

        <div class="rate-grid">
          ${Array.from({ length: 10 }, (_, idx) => {
            const n = idx + 1;
            const classes = [
              'rate-num',
              n <= score ? 'is-filled' : '',
              n === score ? 'is-selected' : '',
              n === score && isHigh ? 'is-high' : '',
            ].filter(Boolean).join(' ');
            return `<button class="${classes}" data-action="pick-score" data-score="${n}">${n}</button>`;
          }).join('')}
        </div>

        <div class="rate-gauge">
          <div class="rate-gauge-fill ${isHigh ? 'is-high' : ''}" style="width:${score * 10}%;"></div>
        </div>

        <p class="rate-label-row">${score} / 10 · ${escapeHtml(meta.label)}</p>
        <p class="rate-quote">"${escapeHtml(meta.quote)}"</p>

        <div class="rate-impact">
          <span class="badge ${meta.impact === 'positive' ? 'badge-ember' : 'badge-filled'}">${impactTitle}</span>
          <p>${escapeHtml(meta.impactText.replace('desse artista', `de ${album.artist}`).replace('o artista', album.artist))}</p>
        </div>

        <div class="rate-actions">
          <button class="btn btn-primary" style="background:var(--color-snow);color:var(--color-obsidian);border-color:var(--color-snow);" data-action="confirm-rate">
            Confirmar ${score}/10
          </button>
          <button class="btn btn-ghost" style="background:var(--color-slate);color:var(--color-snow);border-color:var(--color-iron);" data-action="confirm-rate-no-score">
            Só marcar ouvido
          </button>
          ${alreadyMarked ? `
            <button class="btn btn-ghost" style="background:transparent;color:var(--color-mist);border-color:var(--color-iron);" data-action="unmark-rate">
              Desmarcar
            </button>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

function renderSettingsModal() {
  if (!state.settingsOpen) return '';
  const cfg = loadWebConfig();
  const redirectUri = getWebRedirectUri();
  const aiUsage = loadWebAiUsage();
  const avg = aiUsage.calls > 0 ? Math.round(aiUsage.totalTokens / aiUsage.calls) : 0;
  const daily = loadWebDailyImpressions();
  const device = detectDevicePlatform();
  const activeProvider = cfg.aiProvider === 'groq' ? 'groq' : 'gemini';
  const activeMeta = AI_PROVIDERS[activeProvider] || AI_PROVIDERS.gemini;
  const currentKey = activeProvider === 'groq' ? (cfg.groqApiKey || '') : (cfg.geminiApiKey || '');

  return `
    <div class="modal-backdrop" data-action="close-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Configurações">
        <div class="modal-head">
          <div>
            <h2 style="margin:0;font-size:24px;font-weight:600;color:var(--color-obsidian);">Configurações & Dados</h2>
            <p style="margin:4px 0 0;font-size:13px;color:var(--color-fog);">100% gratuito — suas preferências e histórico ficam salvos só neste navegador.</p>
          </div>
          <button class="modal-close" data-action="close-settings" aria-label="Fechar">×</button>
        </div>

        <div class="settings-group" id="settings-ai-section">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
            <h3 style="margin:0;">Lore com IA gratuita (opcional)</h3>
            <span class="badge ${currentKey ? 'badge-ember' : 'badge-outline'}">${currentKey ? `${activeMeta.shortName} ativo` : 'Grátis · sem servidor'}</span>
          </div>

          <div class="segmented" style="margin-bottom:12px;">
            ${Object.values(AI_PROVIDERS).map((p) => `
              <button class="seg-btn ${activeProvider === p.id ? 'is-active' : ''}" type="button" data-action="set-ai-provider" data-provider="${p.id}">
                ${escapeHtml(p.name)} · ${escapeHtml(p.badge)}
              </button>
            `).join('')}
          </div>

          <ol class="setup-steps">
            <li>Abra o <a href="${escapeHtml(activeMeta.keyUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--color-obsidian);font-weight:600;">${escapeHtml(activeMeta.keyLabel)} ↗</a> (login com sua conta Google/GitHub).</li>
            <li>Clique em <strong>Create API Key</strong> (plano gratuito) e copie a chave gerada.</li>
            <li>Cole abaixo e clique em <strong>Testar & Salvar</strong> — sua chave nunca sai do seu navegador.</li>
          </ol>

          <div class="field-row">
            <input class="input" id="settings-ai-key" type="password" value="${escapeHtml(currentKey)}" placeholder="${escapeHtml(activeMeta.placeholder)}" />
            <a class="btn btn-ghost" href="${escapeHtml(activeMeta.keyUrl)}" target="_blank" rel="noopener noreferrer">Criar chave grátis ↗</a>
            <button class="btn btn-primary" data-action="test-ai-key" ${state.settingsTestingAi ? 'disabled' : ''}>
              ${state.settingsTestingAi ? 'Testando...' : 'Testar & Salvar'}
            </button>
          </div>

          <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--color-graphite);cursor:pointer;margin-top:4px;">
            <input type="checkbox" id="settings-ai-auto" ${cfg.aiAutoLore ? 'checked' : ''} />
            Gerar resumo com IA automaticamente ao abrir a ficha (desmarcado = só ao clicar no botão)
          </label>
          <p style="margin:8px 0 0;font-size:12px;color:var(--color-fog);">Consumo acumulado: <strong>${aiUsage.calls} discos · ${aiUsage.totalTokens.toLocaleString('pt-BR')} tokens</strong>${avg ? ` (~${avg}/disco)` : ''}.</p>
          ${state.settingsAiMessage ? `<p style="margin:6px 0 0;font-size:12px;color:var(--color-obsidian);">${escapeHtml(state.settingsAiMessage)}</p>` : ''}
        </div>

        <div class="settings-group">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
            <h3 style="margin:0;">Spotify & Dispositivo</h3>
            ${state.connected
              ? `<span class="badge badge-filled">Conectado${state.userProfile?.display_name ? `: ${escapeHtml(state.userProfile.display_name)}` : ''}</span>`
              : '<span class="badge badge-outline">Opcional · Dispositivo: ' + escapeHtml(device.label) + '</span>'}
          </div>
          <p>O app funciona 100% sem Spotify usando o <strong>Perfil Musical</strong>. Por regra do Spotify, apps gratuitos aceitam até 5 contas autorizadas no modo pessoal.</p>

          <div class="field-row">
            ${state.connected
              ? `<button class="btn btn-ghost" data-action="disconnect-spotify">Desconectar Spotify</button>`
              : `<button class="btn btn-primary" data-action="connect-spotify">Conectar Spotify</button>`}
          </div>

          ${device.isMobile ? `
            <p style="margin:6px 0 0;font-size:12px;color:var(--color-fog);">No <strong>${escapeHtml(device.label)}</strong>, os links abrem via <code>open.spotify.com</code> e redirecionam direto para o app do Spotify se instalado.</p>
          ` : `
            <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--color-graphite);cursor:pointer;margin-top:4px;">
              <input type="checkbox" id="settings-prefer-app" ${cfg.preferSpotifyApp ? 'checked' : ''} />
              Abrir links direto no app do Spotify (${escapeHtml(device.label)}) via protocolo <code>spotify:</code>
            </label>
          `}

          <details class="advanced-box">
            <summary>Avançado: usar seu próprio app do Spotify (Client ID / Redirect URI)</summary>
            <div style="margin-top:12px;">
              <ol class="setup-steps">
                <li>Abra o <strong>Spotify Developer Dashboard</strong> e crie um app ou abra o existente.</li>
                <li>Em <strong>Settings → Redirect URIs</strong>, cole a URI abaixo (com <code>/</code> no final), clique em <strong>Add</strong> e depois em <strong>Save</strong> lá embaixo.</li>
                <li>Para liberar amigos no seu app, adicione o nome e e-mail deles em <strong>User Management</strong> (até 5 contas).</li>
              </ol>
              <div class="mono-box" style="margin-bottom:10px;">${escapeHtml(redirectUri)}</div>
              <div class="field-row" style="margin-bottom:0;">
                <input class="input" id="settings-client-id" type="text" value="${escapeHtml(cfg.clientId || '')}" placeholder="Spotify Client ID" />
                <button class="btn btn-neutral" data-action="copy-redirect">Copiar URI</button>
                <a class="btn btn-ghost" href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">Dashboard ↗</a>
                <button class="btn btn-primary" data-action="save-connect-spotify">Salvar & Conectar</button>
              </div>
            </div>
          </details>
        </div>

        <div class="settings-group" style="margin-bottom:0;">
          <h3>Backup & Cache local</h3>
          <p>Cache ativo: ${cache.size()} entradas · Rotação de hoje: ${Object.keys(daily.albums || {}).length} discos.</p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button class="btn btn-primary btn-sm" data-action="export-backup">Exportar backup JSON</button>
            <label class="btn btn-neutral btn-sm" style="margin:0;">
              Importar JSON
              <input type="file" id="import-backup-input" accept="application/json,.json" hidden />
            </label>
            <button class="btn btn-neutral btn-sm" data-action="reset-rotation">Resetar rotação de hoje</button>
            <button class="btn btn-neutral btn-sm" data-action="clear-cache">Limpar cache</button>
            <button class="btn btn-ghost btn-sm" data-action="clear-history">Zerar histórico</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  const tabs = [
    { id: 'descobrir', label: 'Descobrir' },
    { id: 'horizontes', label: 'Horizontes' },
    { id: 'buscar', label: 'Buscar' },
    { id: 'historico', label: 'Histórico' },
    { id: 'artistas', label: 'Artistas' },
  ];

  let viewHtml = '';
  if (state.tab === 'descobrir') viewHtml = renderDiscoverTab();
  else if (state.tab === 'horizontes') viewHtml = renderHorizontesTab();
  else if (state.tab === 'buscar') viewHtml = renderBuscarTab();
  else if (state.tab === 'historico') viewHtml = renderHistoricoTab();
  else if (state.tab === 'artistas') viewHtml = renderArtistasTab();

  const topbarActions = state.connected
    ? `
      <div class="topbar-actions">
        <button class="btn btn-neutral btn-pill-cta btn-sm topbar-user-btn" data-action="open-settings" title="Configurações e conta">
          <span class="status-dot" aria-hidden="true"></span>
          <span>${escapeHtml(state.userProfile?.display_name || 'Conta')}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
          </svg>
        </button>
      </div>
    `
    : `
      <div class="topbar-actions">
        <button class="btn btn-ghost btn-pill-cta btn-sm" data-action="open-settings">Configurações</button>
        <button class="btn btn-primary btn-pill-cta btn-sm" data-action="connect-spotify">Conectar Spotify</button>
      </div>
    `;

  root.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <button class="brand" data-action="go-home">
          <span class="brand-mark" aria-hidden="true"></span>
          <span>${APP_NAME}</span>
        </button>

        <nav class="nav-pills" aria-label="Navegação principal">
          ${tabs.map((t) => `
            <button class="nav-pill ${state.tab === t.id ? 'is-active' : ''}" data-action="set-tab" data-tab="${t.id}">
              ${escapeHtml(t.label)}
            </button>
          `).join('')}
        </nav>

        ${topbarActions}
      </div>
    </header>

    <main class="page">
      ${viewHtml}
    </main>

    <footer class="footer">
      <span>${APP_NAME} v${APP_VERSION} · dados salvos localmente no seu navegador</span>
      <span>GitHub Pages</span>
    </footer>

    ${renderLoreModal()}
    ${renderRateModal()}
    ${renderSettingsModal()}

    ${state.toast ? `
      <div class="toast" role="status">
        <span class="toast-dot"></span>
        <span>${escapeHtml(typeof state.toast === 'string' ? state.toast : state.toast.text)}</span>
        ${state.toast.hasUndo ? `<button class="toast-undo" data-action="undo-toast">Desfazer</button>` : ''}
      </div>
    ` : ''}
  `;

  bindDomEvents();
}

function bindDomEvents() {
  const pickerForm = document.getElementById('artist-picker-form');
  if (pickerForm) {
    pickerForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.tab === 'descobrir') {
        const savedProfile = loadWebProfileArtists();
        const rawText = (document.getElementById('artist-picker-input')?.value || state.pickerQuery || '').trim();
        if (savedProfile.length === 0 && rawText) {
          state.manualArtists = rawText;
          state.buildingProfile = false;
          runDiscover({ force: true });
        } else if (savedProfile.length > 0 && !rawText) {
          state.buildingProfile = false;
          state.manualArtists = '';
          runDiscover({ force: true });
        }
      }
    });
  }

  const pickerInput = document.getElementById('artist-picker-input');
  if (pickerInput) {
    pickerInput.addEventListener('input', (e) => {
      const val = e.target.value;
      state.pickerQuery = val;
      if (pickerDebounceTimer) window.clearTimeout(pickerDebounceTimer);

      const resultsEl = document.getElementById('artist-picker-results');
      if (!val.trim()) {
        state.pickerLoading = false;
        state.pickerResults = [];
        if (resultsEl) resultsEl.innerHTML = '';
        return;
      }

      state.pickerLoading = true;
      if (resultsEl) resultsEl.innerHTML = renderArtistPickerResultsHtml();

      pickerDebounceTimer = window.setTimeout(async () => {
        const querySnap = val.trim();
        const found = await deezer.searchArtists(querySnap, 6);
        cache.flush();
        if (state.pickerQuery.trim() !== querySnap) return;
        state.pickerLoading = false;
        state.pickerResults = found;
        const container = document.getElementById('artist-picker-results');
        if (container) container.innerHTML = renderArtistPickerResultsHtml();
      }, 240);
    });
  }

  const aiAutoEl = document.getElementById('settings-ai-auto');
  if (aiAutoEl) {
    aiAutoEl.addEventListener('change', (e) => {
      saveWebConfig({ aiAutoLore: Boolean(e.target.checked) });
      showToast('Preferência de IA salva.');
    });
  }

  const manualForm = document.getElementById('manual-discover-form');
  if (manualForm) {
    manualForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('manual-artists-input');
      state.manualArtists = input?.value || '';
      if (!state.manualArtists.trim()) {
        showToast('Digite pelo menos um artista para garimpar.');
        return;
      }
      runDiscover({ force: true });
    });
  }

  const searchForm = document.getElementById('album-search-form');
  if (searchForm) {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('album-search-input');
      runAlbumSearch(input?.value || '');
    });
  }

  const rangeSelect = document.getElementById('range-select');
  if (rangeSelect) {
    rangeSelect.addEventListener('change', (e) => {
      state.range = e.target.value;
      runDiscover({ force: true });
    });
  }

  const daysSelect = document.getElementById('days-select');
  if (daysSelect) {
    daysSelect.addEventListener('change', (e) => {
      state.days = Number(e.target.value) || 180;
      runDiscover({ force: true });
    });
  }

  const artistsRange = document.getElementById('artists-range-select');
  if (artistsRange) {
    artistsRange.addEventListener('change', (e) => {
      state.range = e.target.value;
      loadTopArtistsTab();
    });
  }

  const histInput = document.getElementById('history-filter-input');
  if (histInput) {
    histInput.addEventListener('input', (e) => {
      state.historyQuery = e.target.value;
      render();
      const el = document.getElementById('history-filter-input');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  const preferAppEl = document.getElementById('settings-prefer-app');
  if (preferAppEl) {
    preferAppEl.addEventListener('change', (e) => {
      saveWebConfig({ preferSpotifyApp: Boolean(e.target.checked) });
      showToast('Preferência de abertura salva.');
    });
  }

  const clientIdEl = document.getElementById('settings-client-id');
  if (clientIdEl) {
    clientIdEl.addEventListener('change', (e) => {
      saveWebConfig({ clientId: e.target.value.trim() });
    });
  }

  const importInput = document.getElementById('import-backup-input');
  if (importInput) {
    importInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        const res = importBackupPayload(raw);
        showToast(`Backup importado (${res.importedAlbums} álbuns).`);
        render();
      } catch (err) {
        showToast(err.message || 'Falha ao importar JSON.');
      }
    });
  }
}

document.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) {
    const seekRow = e.target.closest('.track-row.is-playing[data-seek-preview]');
    if (seekRow && audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      const rect = seekRow.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
      audioEl.currentTime = ratio * audioEl.duration;
      state.previewCurrentTime = audioEl.currentTime;
      state.previewDuration = audioEl.duration;
      syncPlayingTrackProgressDom();
      return;
    }

    const card = e.target.closest('[data-card-open]');
    if (card) {
      const album = findAlbumByKey(card.dataset.cardOpen);
      if (album) openLoreModal(album);
    }
    return;
  }

  const action = target.dataset.action;

  if (action === 'undo-toast') {
    applyPendingUndo();
    return;
  }

  if (action === 'close-backdrop') {
    if (e.target !== target) return;
    stopAudioPreview();
    state.loreModalAlbum = null;
    state.rateModal = null;
    state.spotifyModalOpen = false;
    state.settingsOpen = false;
    render();
    return;
  }

  if (action === 'go-home') {
    state.tab = 'descobrir';
    render();
    return;
  }

  if (action === 'set-tab') {
    const nextTab = target.dataset.tab;
    state.tab = nextTab;
    render();
    if (nextTab === 'descobrir' && !state.discoverData && !state.discoverLoading && (state.connected || loadWebProfileArtists().length > 0)) {
      runDiscover();
    } else if (nextTab === 'horizontes' && !state.horizonsData && !state.horizonsLoading) {
      runHorizons();
    } else if (nextTab === 'artistas' && state.connected && state.topArtists.length === 0 && !state.artistsLoading) {
      loadTopArtistsTab();
    }
    return;
  }

  if (action === 'add-profile-artist') {
    addWebProfileArtist({
      id: target.dataset.id ? Number(target.dataset.id) : null,
      name: target.dataset.name || '',
      image: target.dataset.image || '',
      fans: Number(target.dataset.fans || 0),
    });
    state.pickerQuery = '';
    state.pickerResults = [];
    showToast(`Adicionado ao perfil: ${target.dataset.name}`);
    render();
    return;
  }

  if (action === 'add-starter-artist') {
    const artistName = target.dataset.artist || '';
    const existing = loadWebProfileArtists().find((a) => normalizeText(a.name) === normalizeText(artistName));
    if (existing) {
      removeWebProfileArtist(artistName);
    } else {
      addWebProfileArtist({ name: artistName });
    }
    render();
    return;
  }

  if (action === 'remove-profile-artist') {
    const name = target.dataset.name || '';
    removeWebProfileArtist(name);
    showToast(`Removido do perfil: ${name}`);
    render();
    return;
  }

  if (action === 'start-profile-discover') {
    const saved = loadWebProfileArtists();
    const rawText = (document.getElementById('artist-picker-input')?.value || state.pickerQuery || '').trim();
    if (saved.length === 0) {
      if (!rawText) {
        showToast('Adicione pelo menos 1 artista ou digite um gênero para começar.');
        return;
      }
      state.manualArtists = rawText;
    } else {
      state.manualArtists = '';
    }
    state.buildingProfile = false;
    state.pickerQuery = '';
    state.pickerResults = [];
    runDiscover({ force: true });
    return;
  }

  if (action === 'use-saved-profile') {
    state.manualArtists = '';
    state.buildingProfile = false;
    state.tab = 'descobrir';
    runDiscover({ force: true });
    return;
  }

  if (action === 'set-mode') {
    state.discoverMode = target.dataset.mode;
    runDiscover({ force: true });
    return;
  }

  if (action === 'refresh-discover') {
    runDiscover({ force: true });
    return;
  }

  if (action === 'set-territory') {
    state.territoryId = target.dataset.id || null;
    runHorizons();
    return;
  }

  if (action === 'refresh-horizons') {
    runHorizons();
    return;
  }

  if (action === 'set-history-filter') {
    state.historyFilter = target.dataset.filter || 'all';
    render();
    return;
  }

  if (action === 'discover-artist') {
    state.manualArtists = target.dataset.artist || '';
    state.buildingProfile = false;
    state.tab = 'descobrir';
    runDiscover({ force: true });
    return;
  }

  if (action === 'quick-seed') {
    state.manualArtists = target.dataset.seed || '';
    state.buildingProfile = false;
    state.tab = 'descobrir';
    runDiscover({ force: true });
    return;
  }

  if (action === 'reload-artists') {
    loadTopArtistsTab();
    return;
  }

  if (action === 'spotify') {
    const album = findAlbumByKey(target.dataset.key);
    if (album) openAlbumOnSpotify(album);
    return;
  }

  if (action === 'lore') {
    const album = findAlbumByKey(target.dataset.key);
    if (album) openLoreModal(album);
    return;
  }

  if (action === 'rate') {
    const album = findAlbumByKey(target.dataset.key);
    if (album) {
      state.loreModalAlbum = null;
      stopAudioPreview();
      openRateModal(album);
    }
    return;
  }

  if (action === 'save-album') {
    const album = findAlbumByKey(target.dataset.key);
    if (album) saveAlbumAction(album);
    return;
  }

  if (action === 'ignore') {
    const album = findAlbumByKey(target.dataset.key);
    if (album) ignoreAlbumAction(album);
    return;
  }

  if (action === 'remove-history') {
    const key = target.dataset.key;
    const existing = key ? loadWebHistory().items[key] : null;
    if (key && removeWebAlbum(key)) {
      showToast('Removido do histórico.', {
        undo: existing ? { albumKey: key, prevItem: { ...existing } } : null,
      });
      render();
    }
    return;
  }

  if (action === 'toggle-preview') {
    toggleAudioPreview({
      previewUrl: target.dataset.url || '',
      trackKey: target.dataset.trackKey || '',
      trackId: target.dataset.trackId || '',
      albumId: target.dataset.albumId || '',
      trackTitle: target.dataset.trackTitle || '',
    });
    return;
  }

  if (action === 'close-lore') {
    stopAudioPreview();
    state.loreModalAlbum = null;
    render();
    return;
  }

  if (action === 'close-rate') {
    state.rateModal = null;
    render();
    return;
  }

  if (action === 'pick-score') {
    if (state.rateModal) {
      state.rateModal.score = Number(target.dataset.score) || 7;
      render();
    }
    return;
  }

  if (action === 'confirm-rate') {
    confirmRateModal({ withRating: true });
    return;
  }

  if (action === 'confirm-rate-no-score') {
    confirmRateModal({ withRating: false });
    return;
  }

  if (action === 'unmark-rate') {
    if (state.rateModal) {
      const albumKey = state.rateModal.album.albumKey;
      const existing = loadWebHistory().items[albumKey];
      removeWebAlbum(albumKey);
      showToast(`Desmarcado: ${state.rateModal.album.title}`, {
        undo: existing ? { albumKey, prevItem: { ...existing } } : null,
      });
      state.rateModal = null;
      render();
    }
    return;
  }

  if (action === 'open-settings') {
    state.settingsAiMessage = '';
    state.settingsOpen = true;
    render();
    return;
  }

  if (action === 'close-settings') {
    state.settingsOpen = false;
    render();
    return;
  }

  if (action === 'close-spotify-modal') {
    state.spotifyModalOpen = false;
    render();
    return;
  }

  if (action === 'generate-ai-lore') {
    const album = findAlbumByKey(target.dataset.key);
    const aiCfg = getActiveAiConfig();
    if (!album || !aiCfg.hasKey) {
      state.settingsFocusSection = 'ai';
      state.settingsOpen = true;
      render();
      return;
    }
    state.aiGeneratingKeys.add(album.albumKey);
    render();
    try {
      const { lore, error } = await generateWebAiAlbumLore(album, {
        cache,
        provider: aiCfg.provider,
        apiKey: aiCfg.apiKey,
      });
      if (lore) {
        state.loreByKey.set(album.albumKey, lore);
      } else {
        showToast(`Não foi possível gerar com IA (${error || 'tente novamente'}).`);
      }
    } finally {
      state.aiGeneratingKeys.delete(album.albumKey);
      render();
    }
    return;
  }

  if (action === 'open-ai-setup') {
    stopAudioPreview();
    state.loreModalAlbum = null;
    state.settingsAiMessage = '';
    state.settingsFocusSection = 'ai';
    state.settingsOpen = true;
    render();
    const el = document.getElementById('settings-ai-section');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  if (action === 'connect-spotify') {
    const cfg = loadWebConfig();
    try {
      await startSpotifyLogin(cfg.clientId);
    } catch (err) {
      showToast(err.message || 'Erro ao iniciar login no Spotify.');
      state.settingsOpen = true;
      render();
    }
    return;
  }

  if (action === 'save-connect-spotify') {
    const settingsInput = document.getElementById('settings-client-id');
    const clientId = (settingsInput?.value || loadWebConfig().clientId || '').trim();
    if (clientId) saveWebConfig({ clientId });
    try {
      await startSpotifyLogin(clientId);
    } catch (err) {
      showToast(err.message || 'Erro ao iniciar login no Spotify.');
      render();
    }
    return;
  }

  if (action === 'disconnect-spotify') {
    clearWebTokens();
    spotify.reload();
    state.connected = false;
    state.userProfile = null;
    state.topArtists = [];
    showToast('Spotify desconectado.');
    render();
    return;
  }

  if (action === 'copy-redirect') {
    const uri = getWebRedirectUri();
    try {
      await navigator.clipboard.writeText(uri);
      showToast('Redirect URI copiada!');
    } catch {
      showToast(uri);
    }
    return;
  }

  if (action === 'set-ai-provider') {
    const provider = target.dataset.provider === 'groq' ? 'groq' : 'gemini';
    saveWebConfig({ aiProvider: provider });
    state.settingsAiMessage = '';
    render();
    return;
  }

  if (action === 'test-ai-key') {
    const cfg = loadWebConfig();
    const provider = cfg.aiProvider === 'groq' ? 'groq' : 'gemini';
    const keyField = provider === 'groq' ? 'groqApiKey' : 'geminiApiKey';
    const input = document.getElementById('settings-ai-key');
    const key = (input?.value || '').trim();
    if (!key) {
      saveWebConfig({ [keyField]: '' });
      state.loreByKey.clear();
      state.settingsAiMessage = 'Chave removida. Usando Wikipedia + Catálogo.';
      render();
      return;
    }
    state.settingsTestingAi = true;
    state.settingsAiMessage = '';
    render();
    const res = await testAiApiKey(provider, key);
    state.settingsTestingAi = false;
    if (res.ok) {
      saveWebConfig({ [keyField]: key, aiProvider: provider });
      state.loreByKey.clear();
      state.settingsAiMessage = `Chave validada e salva (${res.model})!`;
    } else {
      saveWebConfig({ [keyField]: key, aiProvider: provider });
      state.settingsAiMessage = `Chave salva, mas o teste retornou: ${res.error}`;
    }
    render();
    return;
  }

  if (action === 'export-backup') {
    const payload = exportBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `garimpo-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup JSON exportado!');
    return;
  }

  if (action === 'clear-cache') {
    cache.clear();
    state.loreByKey.clear();
    showToast('Cache local limpo.');
    render();
    return;
  }

  if (action === 'reset-rotation') {
    clearWebDailyImpressions();
    showToast('Rotação diária zerada.');
    render();
    return;
  }

  if (action === 'clear-history') {
    if (window.confirm('Tem certeza que deseja zerar todo o histórico de álbuns e notas?')) {
      clearWebHistory();
      showToast('Histórico zerado.');
      render();
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (state.rateModal) {
    if (e.key === 'Escape') {
      state.rateModal = null;
      render();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      state.rateModal.score = Math.max(1, state.rateModal.score - 1);
      render();
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      state.rateModal.score = Math.min(10, state.rateModal.score + 1);
      render();
      return;
    }
    if (e.key >= '1' && e.key <= '9') {
      state.rateModal.score = Number(e.key);
      render();
      return;
    }
    if (e.key === '0') {
      state.rateModal.score = 10;
      render();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmRateModal({ withRating: true });
      return;
    }
  }

  if (e.key === 'Escape') {
    if (state.loreModalAlbum || state.settingsOpen || state.spotifyModalOpen) {
      stopAudioPreview();
      state.loreModalAlbum = null;
      state.spotifyModalOpen = false;
      state.settingsOpen = false;
      render();
    }
  }
});

async function bootstrap() {
  const cb = await handleSpotifyCallbackIfPresent();
  if (cb.handled && cb.connected) {
    saveWebConfig({ spotifyConnectedOnce: true });
  }
  await refreshUserProfile();
  render();

  if (cb.handled) {
    if (cb.connected) {
      showToast(`Spotify conectado${state.userProfile?.display_name ? ` como ${state.userProfile.display_name}` : ''}!`);
    } else if (cb.error) {
      showToast(cb.error);
    }
  }

  if (state.connected || loadWebProfileArtists().length > 0) {
    runDiscover();
  }
}

bootstrap();
