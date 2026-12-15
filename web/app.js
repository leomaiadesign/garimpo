import { APP_NAME, APP_VERSION } from './version.js';
import {
  DEFAULT_MAX_DAILY_APPEARANCES,
  MAX_PROFILE_ARTISTS,
  WebDiskCache,
  addWebProfileArtist,
  clearWebDailyImpressions,
  clearWebHistory,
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
  saveWebProfileArtists,
} from './storage.js';
import { WebDeezerClient } from './deezer-web.js';
import {
  MUSIC_APPS,
  getMusicAppById,
  openAlbumInMusicApp,
} from './music-apps.js';
import {
  STARTER_ARTISTS,
  artistImageUrl,
  mergeExpandedArtists,
} from './onboarding-artists.js';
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

const DAYS_OPTIONS = [90, 180, 365];

const state = {
  tab: 'descobrir', // 'descobrir' | 'horizontes' | 'buscar' | 'historico' | 'artistas'

  // Descobrir state
  discoverMode: 'tudo', // 'tudo' | 'essenciais' | 'lancamentos' | 'lado-b'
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
  buildingProfile: loadWebProfileArtists().length === 0,
  configuringProfile: false,
  wallArtists: STARTER_ARTISTS.map((a) => ({ ...a })),
  wallExpandedIds: new Set(),
  wallExpandedNames: new Set(),
  wallExpandingCount: 0,
  wallSearchQuery: '',
  wallSearchResults: [],
  wallSearchLoading: false,
  artistPhotosByName: new Map(),
  hydratingArtists: false,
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
  musicAppModalAlbum: null,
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
let wallSearchDebounceTimer = null;
let lastRenderedViewKey = '';

const SEARCH_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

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

async function runDiscover({ force = false } = {}) {
  if (state.discoverLoading) return;
  const hasManual = Boolean(state.manualArtists.trim());
  const savedProfile = loadWebProfileArtists();
  if (!hasManual && savedProfile.length === 0) {
    return;
  }

  const discoverStartedAt = Date.now();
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
    } else {
      let profilePool = savedProfile;
      if (savedProfile.length > 14) {
        const shuffled = [...savedProfile];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        profilePool = shuffled.slice(0, 14);
      }
      const baseSeeds = profilePool.map((a, idx) => ({
        name: a.name,
        rank: idx + 1,
        weight: 1 / Math.sqrt(idx + 1),
      }));
      seeds = mergeRatedSeeds(baseSeeds, boostedSeeds, 6);
      const knownSeen = new Set();
      allKnownTopNames = [];
      for (const name of [...savedProfile.map((a) => a.name), ...boostedSeeds.map((s) => s.name)]) {
        const norm = normalizeText(name);
        if (!norm || knownSeen.has(norm)) continue;
        knownSeen.add(norm);
        allKnownTopNames.push(name);
      }
      const extraRated = Math.max(0, seeds.length - baseSeeds.length);
      sourceLabel = extraRated > 0
        ? `Seu perfil musical · +${extraRated} das suas notas`
        : 'Seu perfil musical';
    }

    const graph = await buildTasteGraph({
      seeds,
      allKnownTopNames,
      followedArtists: [],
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
        limit,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
        resolveSpotifyLinks: false,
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
        limit,
        days: state.days,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
        resolveSpotifyLinks: false,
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
        limit,
        excludedAlbumKeys: extraExcludedAlbums,
        excludedArtistIds: extraExcludedArtists,
        dailyImpressions,
        maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
        resolveSpotifyLinks: false,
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
    state.discoverError = err.message || 'Erro ao gerar recomendações.';
  } finally {
    if (state.configuringProfile) {
      const elapsed = Date.now() - discoverStartedAt;
      if (elapsed < 550) {
        await new Promise((r) => setTimeout(r, 550 - elapsed));
      }
    }
    state.configuringProfile = false;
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

    const userGenres = [];
    const knownArtistNames = new Set([
      ...boostedSeeds.map((a) => a.name),
      ...Array.from(dislikedArtistNames),
    ].map(normalizeText).filter(Boolean));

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

    const res = await discoverHorizontes({
      userGenres,
      knownArtistNames,
      excludedAlbumKeys,
      dailyImpressions,
      maxDailyAppearances: DEFAULT_MAX_DAILY_APPEARANCES,
      territoryId: state.territoryId,
      deezer,
      limit: 9,
      resolveSpotifyLinks: false,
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
  // Spotify integration removed from web app; keep no-op removal clean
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

function openAlbumAction(album) {
  const cfg = loadWebConfig();
  if (!cfg.musicApp || !getMusicAppById(cfg.musicApp)) {
    state.musicAppModalAlbum = album;
    render();
    return;
  }
  openAlbumInMusicApp(album, {
    appId: cfg.musicApp,
    preferLocalApp: true,
  });
}

// --- Rendering ---

function renderAlbumCard(album) {
  const history = loadWebHistory().items;
  const hist = history[album.albumKey];
  const badge = getModeBadge(album);
  const lore = state.loreByKey.get(album.albumKey);
  const metaParts = [
    album.genres?.[0],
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
          <button class="btn btn-primary btn-sm" data-action="listen" data-key="${escapeHtml(album.albumKey)}">Ouvir</button>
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

function renderWallTileHtml(artist, isSelected, isNew = false) {
  const imgUrl = artistImageUrl(artist);
  const initials = escapeHtml((artist.name || '?').slice(0, 2).toUpperCase());
  const avatarHtml = imgUrl
    ? `<img class="artist-wall-avatar" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(artist.name)}" loading="lazy" />`
    : `<div class="artist-wall-avatar-fallback">${initials}</div>`;

  return `
    <button
      class="artist-wall-tile ${isSelected ? 'is-selected' : ''} ${isNew ? 'is-new' : ''}"
      type="button"
      data-action="toggle-wall-artist"
      data-id="${escapeHtml(artist.id || '')}"
      data-name="${escapeHtml(artist.name)}"
      data-image="${escapeHtml(imgUrl)}"
      data-fans="${escapeHtml(artist.fans ?? artist.nb_fan ?? 0)}"
    >
      <span class="artist-wall-avatar-wrap">
        <span class="artist-wall-avatar-clip">${avatarHtml}</span>
        <span class="artist-wall-check" aria-hidden="true">✓</span>
      </span>
      <span class="artist-wall-name">${escapeHtml(artist.name)}</span>
    </button>
  `;
}

function renderWallGridInnerHtml() {
  const savedSet = new Set(loadWebProfileArtists().map((a) => normalizeText(a.name)));
  const q = state.wallSearchQuery.trim();
  if (q) {
    if (state.wallSearchLoading) {
      return `<div class="artist-wall-empty">Buscando artistas...</div>`;
    }
    if (!state.wallSearchResults.length) {
      return `<div class="artist-wall-empty">Nenhum artista encontrado para "${escapeHtml(q)}".</div>`;
    }
    return state.wallSearchResults
      .map((a) => renderWallTileHtml(a, savedSet.has(normalizeText(a.name))))
      .join('');
  }
  return state.wallArtists
    .map((a) => renderWallTileHtml(a, savedSet.has(normalizeText(a.name))))
    .join('');
}

function renderOnboardingDockInnerHtml(savedProfile = loadWebProfileArtists()) {
  const count = savedProfile.length;
  const avatarsHtml = savedProfile
    .slice(-5)
    .map((a) => {
      const img = artistImageUrl(a);
      if (img) {
        return `<img class="dock-avatar" src="${escapeHtml(img)}" alt="" />`;
      }
      return `<span class="dock-avatar dock-avatar-fallback">${escapeHtml((a.name || '?').slice(0, 1).toUpperCase())}</span>`;
    })
    .join('');

  const titleText = count === 0
    ? 'Escolha alguns artistas'
    : count === 1
      ? '1 selecionado'
      : `${count} selecionados`;
  const subText = count > 0 && count < 3 ? 'Escolha 3+ para afinar melhor' : '';

  return `
    <div class="dock-left">
      ${count > 0 ? `<div class="dock-avatars">${avatarsHtml}</div>` : ''}
      <div class="dock-text">
        <span class="dock-label">${escapeHtml(titleText)}</span>
        ${subText ? `<span class="dock-sub">${escapeHtml(subText)}</span>` : ''}
      </div>
    </div>
    <button class="dock-cta" type="button" data-action="start-profile-discover" ${count === 0 ? 'disabled' : ''}>
      Salvar preferências
    </button>
  `;
}

function syncWallSelectionDom() {
  const saved = loadWebProfileArtists();
  const savedSet = new Set(saved.map((a) => normalizeText(a.name)));
  document.querySelectorAll('#artist-wall-grid .artist-wall-tile').forEach((btn) => {
    const isSel = savedSet.has(normalizeText(btn.dataset.name || ''));
    btn.classList.toggle('is-selected', isSel);
  });
  const dock = document.getElementById('onboarding-dock');
  if (dock) {
    dock.innerHTML = renderOnboardingDockInnerHtml(saved);
  }
}

function updateWallTileDomMetadata(artist) {
  if (!artist?.name) return;
  const targetNorm = normalizeText(artist.name);
  const grid = document.getElementById('artist-wall-grid');
  if (!grid) return;

  const imgUrl = artistImageUrl(artist);
  grid.querySelectorAll('.artist-wall-tile').forEach((btn) => {
    if (normalizeText(btn.dataset.name || '') !== targetNorm) return;
    if (artist.id && !btn.dataset.id) btn.dataset.id = String(artist.id);
    if (artist.fans && (!btn.dataset.fans || btn.dataset.fans === '0')) {
      btn.dataset.fans = String(artist.fans);
    }
    if (imgUrl) {
      btn.dataset.image = imgUrl;
      const clip = btn.querySelector('.artist-wall-avatar-clip');
      if (clip && !clip.querySelector('img')) {
        clip.innerHTML = `<img class="artist-wall-avatar" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(artist.name)}" loading="lazy" />`;
      }
    }
  });
}

async function hydrateArtistsMetadata() {
  if (state.hydratingArtists) return;
  state.hydratingArtists = true;

  try {
    const starterByName = new Map(STARTER_ARTISTS.map((s) => [normalizeText(s.name), s]));
    const saved = loadWebProfileArtists();
    const boosted = extractProfileFeedback(loadWebHistory().items).boostedSeeds;

    let profileDirty = false;
    let photoMapChanged = false;
    const updatedSaved = saved.map((a) => {
      const norm = normalizeText(a.name);
      const existingImg = artistImageUrl(a);
      if (existingImg && !state.artistPhotosByName.has(norm)) {
        state.artistPhotosByName.set(norm, existingImg);
        photoMapChanged = true;
      }
      const starter = starterByName.get(norm);
      if (starter && (!a.id || !a.image || !a.fans)) {
        profileDirty = true;
        state.artistPhotosByName.set(norm, starter.image);
        photoMapChanged = true;
        return {
          ...a,
          id: a.id || starter.id,
          image: a.image || starter.image,
          fans: Number(a.fans || starter.fans || 0),
        };
      }
      return a;
    });

    for (const s of boosted) {
      const norm = normalizeText(s.name);
      if (state.artistPhotosByName.has(norm)) continue;
      const starter = starterByName.get(norm);
      if (starter?.image) {
        state.artistPhotosByName.set(norm, starter.image);
        photoMapChanged = true;
      }
    }

    const toFetch = [];
    const queuedNames = new Set();
    const queueIfMissing = (name, needsProfile = false) => {
      const norm = normalizeText(name);
      if (!norm || queuedNames.has(norm)) return;
      const hasPhoto = Boolean(state.artistPhotosByName.get(norm));
      const profEntry = updatedSaved.find((p) => normalizeText(p.name) === norm);
      const missingProf = needsProfile && profEntry && (!profEntry.id || !profEntry.image);
      if (!hasPhoto || missingProf) {
        queuedNames.add(norm);
        toFetch.push(name);
      }
    };

    for (const a of updatedSaved) queueIfMissing(a.name, true);
    for (const b of boosted) queueIfMissing(b.name, false);

    if (profileDirty) {
      saveWebProfileArtists(updatedSaved);
      for (const a of updatedSaved) updateWallTileDomMetadata(a);
    }

    if (toFetch.length > 0) {
      const resolvedList = [];
      for (const name of toFetch.slice(0, 14)) {
        const found = await deezer.searchArtist(name);
        if (!found) continue;
        const norm = normalizeText(name);
        const imgUrl = artistImageUrl(found);
        if (imgUrl) {
          state.artistPhotosByName.set(norm, imgUrl);
          photoMapChanged = true;
        }
        resolvedList.push({
          norm,
          id: found.id || null,
          image: imgUrl,
          fans: Number(found.nb_fan || 0),
        });
      }

      if (resolvedList.length > 0) {
        const byNorm = new Map(resolvedList.map((r) => [r.norm, r]));
        const finalSaved = updatedSaved.map((a) => {
          const r = byNorm.get(normalizeText(a.name));
          if (!r) return a;
          profileDirty = true;
          return {
            ...a,
            id: a.id || r.id,
            image: a.image || r.image,
            fans: Number(a.fans || r.fans || 0),
          };
        });
        if (profileDirty) {
          saveWebProfileArtists(finalSaved);
        }

        state.wallArtists = state.wallArtists.map((w) => {
          const r = byNorm.get(normalizeText(w.name));
          if (!r) return w;
          const enriched = {
            ...w,
            id: w.id || r.id,
            image: w.image || r.image,
            fans: Number(w.fans || r.fans || 0),
          };
          updateWallTileDomMetadata(enriched);
          return enriched;
        });
      }
      cache.flush();
    }

    if (profileDirty || photoMapChanged) {
      if (state.tab === 'artistas') {
        render();
      } else if (state.buildingProfile) {
        syncWallSelectionDom();
      }
    }
  } finally {
    state.hydratingArtists = false;
  }
}

function insertWallTilesIntoDom(
  inserted,
  { anchorArtistId = null, anchorArtistName = '', insertPosition = 'after' } = {}
) {
  const grid = document.getElementById('artist-wall-grid');
  if (!grid || !inserted.length || state.wallSearchQuery.trim()) return;

  const savedSet = new Set(loadWebProfileArtists().map((a) => normalizeText(a.name)));
  const temp = document.createElement('div');
  temp.innerHTML = inserted
    .map((a) => renderWallTileHtml(a, savedSet.has(normalizeText(a.name)), true))
    .join('');
  const newNodes = Array.from(temp.children);
  if (newNodes.length === 0) return;

  if (insertPosition === 'prepend') {
    const first = grid.firstChild;
    for (const node of newNodes) {
      grid.insertBefore(node, first);
    }
    return;
  }

  if (insertPosition === 'append') {
    for (const node of newNodes) {
      grid.appendChild(node);
    }
    return;
  }

  const tiles = Array.from(grid.querySelectorAll('.artist-wall-tile'));
  const targetNameNorm = anchorArtistName ? normalizeText(anchorArtistName) : '';
  let anchorEl = anchorArtistId != null
    ? tiles.find((el) => Number(el.dataset.id) === Number(anchorArtistId))
    : null;
  if (!anchorEl && targetNameNorm) {
    anchorEl = tiles.find((el) => normalizeText(el.dataset.name || '') === targetNameNorm);
  }

  if (anchorEl) {
    let ref = anchorEl.nextSibling;
    for (const node of newNodes) {
      grid.insertBefore(node, ref);
    }
    return;
  }

  for (const node of newNodes) {
    grid.appendChild(node);
  }
}

async function expandWallForArtist(artist, { insertPosition = 'after', maxInsert = 6 } = {}) {
  const normName = normalizeText(artist?.name || '');
  let artistId = Number(artist?.id || 0);
  if (normName) state.wallExpandedNames.add(normName);

  if (!artistId && artist?.name) {
    const match = await deezer.searchArtist(artist.name);
    artistId = Number(match?.id || 0);
    if (artistId) {
      const img = artistImageUrl(match);
      if (img && normName) state.artistPhotosByName.set(normName, img);
      const enriched = {
        id: artistId,
        name: artist.name,
        image: img || artist.image || '',
        fans: Number(match?.nb_fan || artist.fans || 0),
      };
      state.wallArtists = state.wallArtists.map((w) =>
        normalizeText(w.name) === normName ? { ...w, ...enriched } : w
      );
      updateWallTileDomMetadata(enriched);
      if (loadWebProfileArtists().some((p) => normalizeText(p.name) === normName)) {
        addWebProfileArtist(enriched);
        syncWallSelectionDom();
      }
    }
  }

  if (!artistId || state.wallExpandedIds.has(artistId)) return 0;

  state.wallExpandedIds.add(artistId);
  state.wallExpandingCount++;
  try {
    const related = await deezer.getRelatedArtists(artistId, Math.max(12, maxInsert * 2));
    cache.flush();
    const { list, inserted } = mergeExpandedArtists(state.wallArtists, related, {
      afterArtistId: artistId,
      afterArtistName: artist?.name || '',
      maxInsert,
      insertPosition,
    });
    state.wallArtists = list;
    if (state.buildingProfile && !state.wallSearchQuery.trim() && inserted.length > 0) {
      insertWallTilesIntoDom(inserted, {
        anchorArtistId: artistId,
        anchorArtistName: artist?.name || '',
        insertPosition,
      });
    }
    return inserted.length;
  } finally {
    state.wallExpandingCount = Math.max(0, state.wallExpandingCount - 1);
  }
}

function renderDiscoverTab() {
  const savedProfile = loadWebProfileArtists();

  const modes = [
    { id: 'tudo', label: 'Tudo' },
    { id: 'essenciais', label: 'Essenciais' },
    { id: 'lancamentos', label: 'Lançamentos' },
    { id: 'lado-b', label: 'Lado B' },
  ];

  // Real loading transition while computing first recommendations after onboarding
  if (state.configuringProfile && state.discoverLoading) {
    const avatarsHtml = savedProfile
      .slice(0, 6)
      .map((a) => {
        const img = artistImageUrl(a);
        return img
          ? `<img class="setup-avatar" src="${escapeHtml(img)}" alt="${escapeHtml(a.name)}" />`
          : `<div class="setup-avatar dock-avatar-fallback" style="font-size:18px;">${escapeHtml((a.name || '?').slice(0, 2).toUpperCase())}</div>`;
      })
      .join('');

    return `
      <section class="setup-loading-screen" aria-live="polite">
        <div class="setup-avatars">${avatarsHtml}</div>
        <h2>Montando seu garimpo</h2>
        <p id="discover-progress">${escapeHtml(state.discoverStatus || 'Analisando seu perfil musical...')}</p>
        <div class="setup-progress-track">
          <div class="setup-progress-bar"></div>
        </div>
      </section>
    `;
  }

  // Visual, auto-expanding Artist Wall onboarding
  if (state.buildingProfile && !state.discoverData && !state.discoverLoading && !state.discoverError) {
    const hasSearch = Boolean(state.wallSearchQuery.trim());
    return `
      <section class="onboarding-wall-section">
        <div class="onboarding-header">
          <div class="onboarding-brand">
            <span class="brand-mark" aria-hidden="true"></span>
            <span>${APP_NAME}</span>
          </div>
          <h1>Escolha artistas que você curte</h1>
          <p>Clique nos que você gosta e novos parecidos aparecem na&nbsp;hora.</p>
        </div>

        <div class="wall-search-wrap">
          <form id="wall-search-form">
            <div class="search-field is-hero">
              <span class="search-field-icon">${SEARCH_ICON_SVG}</span>
              <input
                class="input"
                id="wall-search-input"
                type="search"
                placeholder="Buscar artista para adicionar..."
                value="${escapeHtml(state.wallSearchQuery)}"
                autocomplete="off"
              />
              ${hasSearch
                ? `<button class="search-clear-btn" id="wall-search-clear" type="button" data-action="clear-wall-search" aria-label="Limpar busca">×</button>`
                : ''}
            </div>
          </form>
        </div>

        <div class="artist-wall" id="artist-wall-grid">
          ${renderWallGridInnerHtml()}
        </div>

        ${!hasSearch ? `
          <div class="wall-more-row">
            <button class="btn btn-neutral" id="wall-load-more-btn" type="button" data-action="wall-load-more">
              Mostrar mais artistas
            </button>
          </div>
        ` : ''}
      </section>

      <div class="onboarding-dock" id="onboarding-dock">
        ${renderOnboardingDockInnerHtml(savedProfile)}
      </div>
    `;
  }

  const manualRefineStrip = state.manualArtists.trim() || savedProfile.length === 0
    ? `
      <div class="toolbar">
        <form class="manual-bar" id="manual-discover-form" style="flex:1 1 380px;">
          <div class="search-field">
            <span class="search-field-icon">${SEARCH_ICON_SVG}</span>
            <input class="input" id="manual-artists-input" type="search" placeholder="Pesquisar outro artista ou gênero..." value="${escapeHtml(state.manualArtists)}" />
          </div>
          <button class="btn btn-primary" type="submit">Garimpar</button>
        </form>
        <div class="toolbar-right">
          ${savedProfile.length > 0
            ? `<button class="btn btn-neutral" type="button" data-action="use-saved-profile">Voltar ao meu perfil (${savedProfile.length})</button>`
            : `<button class="btn btn-neutral" type="button" data-action="set-tab" data-tab="artistas">Montar perfil</button>`}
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
                <p style="margin-bottom:0;">Nenhum álbum encontrado com os filtros atuais. Tente ampliar a janela de&nbsp;dias.</p>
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
            : 'Álbuns inteiros filtrados pelo seu histórico, com rotação diária de&nbsp;novidades.'}
        </p>
      </div>
      ${savedProfile.length > 0 ? `
        <div class="view-meta-strip">
          <button class="btn btn-neutral btn-sm" type="button" data-action="set-tab" data-tab="artistas">Editar perfil (${savedProfile.length})</button>
        </div>
      ` : ''}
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
            : 'Descubra mundos sonoros fora da sua&nbsp;bolha.'}
        </p>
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
        <p>Tente incluir o nome do artista junto com o título do&nbsp;disco.</p>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="empty-card">
        <h3>Busque qualquer disco</h3>
        <p>Pesquise um álbum que você ouviu para avaliar e atualizar seu&nbsp;perfil.</p>
      </div>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Buscar & Avaliar</h1>
        <p class="view-subtitle">Encontre qualquer álbum para ouvir prévias ou dar&nbsp;nota.</p>
      </div>
    </div>

    <div class="toolbar">
      <form class="manual-bar" id="album-search-form" style="width:100%;">
        <div class="search-field is-hero">
          <span class="search-field-icon">${SEARCH_ICON_SVG}</span>
          <input class="input" id="album-search-input" type="search" placeholder="Buscar álbum ou artista..." value="${escapeHtml(state.searchQuery)}" />
          ${state.searchQuery.trim()
            ? `<button class="search-clear-btn" id="album-search-clear" type="button" data-action="clear-album-search" aria-label="Limpar busca">×</button>`
            : ''}
        </div>
        <button class="btn btn-primary" type="submit" style="min-height:50px;" ${state.searchLoading ? 'disabled' : ''}>Buscar álbum</button>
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
        <p>Clique em <strong>Salvar</strong> em qualquer álbum para guardar&nbsp;aqui.</p>
      </div>
    `
    : `
      <div class="empty-card">
        <h3>Nenhum álbum nesse filtro</h3>
        <p>Ajuste a busca ou explore novos álbuns em Descobrir e&nbsp;Horizontes.</p>
      </div>
    `;

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Seu histórico</h1>
        <p class="view-subtitle">Discos salvos, ouvidos e&nbsp;ignorados.</p>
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
      <div class="toolbar-right" style="flex:1 1 260px;justify-content:flex-end;">
        <div class="search-field" style="min-width:240px;max-width:340px;">
          <span class="search-field-icon">${SEARCH_ICON_SVG}</span>
          <input class="input" id="history-filter-input" type="search" placeholder="Filtrar disco ou artista..." value="${escapeHtml(state.historyQuery)}" />
          ${state.historyQuery.trim()
            ? `<button class="search-clear-btn" id="history-search-clear" type="button" data-action="clear-history-search" aria-label="Limpar filtro">×</button>`
            : ''}
        </div>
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
                  <button class="btn btn-primary btn-sm" data-action="listen" data-key="${escapeHtml(item.albumKey)}">Ouvir</button>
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
  const savedNameSet = new Set(savedProfile.map((a) => normalizeText(a.name)));
  const ratedOnly = feedback.boostedSeeds.filter((s) => !savedNameSet.has(normalizeText(s.name)));

  const savedProfileSection = `
    <section class="section-block">
      <div class="section-head">
        <div>
          <h2 class="section-title">Seu Perfil Musical</h2>
          <p class="section-sub">Artistas que guiam suas recomendações</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-neutral btn-sm" type="button" data-action="open-visual-wall">Explorar no mural</button>
          ${savedProfile.length > 0 ? `
            <button class="btn btn-primary btn-sm" type="button" data-action="use-saved-profile">Garimpar com este perfil</button>
          ` : ''}
        </div>
      </div>

      <div class="toolbar" style="flex-direction:column;align-items:stretch;gap:12px;">
        <form class="picker-form" id="artist-picker-form" style="width:100%;">
          <div class="search-field">
            <span class="search-field-icon">${SEARCH_ICON_SVG}</span>
            <input
              class="input"
              id="artist-picker-input"
              type="search"
              placeholder="Buscar artista para adicionar ao perfil..."
              value="${escapeHtml(state.pickerQuery)}"
              autocomplete="off"
            />
            ${state.pickerQuery.trim()
              ? `<button class="search-clear-btn" id="artist-picker-clear" type="button" data-action="clear-artist-picker" aria-label="Limpar busca">×</button>`
              : ''}
          </div>
        </form>
        <div id="artist-picker-results">${renderArtistPickerResultsHtml()}</div>
      </div>

      ${savedProfile.length === 0 ? `
        <div class="empty-card">
          <h3>Nenhum artista salvo no perfil ainda</h3>
          <p>Adicione seus artistas favoritos acima para personalizar suas&nbsp;descobertas.</p>
        </div>
      ` : `
        <div class="artist-grid">
          ${savedProfile.map((a) => {
            const initials = escapeHtml((a.name || '?').slice(0, 2).toUpperCase());
            const imgUrl = artistImageUrl(a) || state.artistPhotosByName.get(normalizeText(a.name)) || '';
            const avatar = imgUrl
              ? `<img class="artist-avatar" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(a.name)}" loading="lazy" />`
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

  const ratedSection = ratedOnly.length > 0
    ? `
      <section class="section-block">
        <div class="section-head">
          <h2 class="section-title">Promovidos pelas suas notas</h2>
        </div>
        <div class="artist-grid">
          ${ratedOnly.map((s) => {
            const initials = escapeHtml(s.name.slice(0, 2).toUpperCase());
            const imgUrl = state.artistPhotosByName.get(normalizeText(s.name)) || '';
            const avatar = imgUrl
              ? `<img class="artist-avatar" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(s.name)}" loading="lazy" />`
              : `<div class="artist-avatar-placeholder">${initials}</div>`;
            return `
              <div class="artist-card">
                ${avatar}
                <div class="artist-meta">
                  <p class="artist-name">${escapeHtml(s.name)}</p>
                  <p class="artist-sub">Nota máxima ${s.rating}/10</p>
                </div>
                <button class="btn btn-neutral btn-sm" data-action="discover-artist" data-artist="${escapeHtml(s.name)}">Garimpar</button>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `
    : '';

  return `
    <div class="view-header">
      <div>
        <h1 class="view-title">Seus artistas</h1>
        <p class="view-subtitle">A base musical usada para descobrir álbuns&nbsp;novos.</p>
      </div>
    </div>

    ${savedProfileSection}
    ${ratedSection}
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
                ? 'Resumo em inglês · aprofundar em português com&nbsp;IA?'
                : 'Quer uma análise mais&nbsp;profunda?'}</span>
              ${aiCfg.hasKey
                ? `<button class="btn btn-neutral btn-sm" data-action="generate-ai-lore" data-key="${escapeHtml(album.albumKey)}" ${isAiGenerating ? 'disabled' : ''}>${isAiGenerating ? 'Gerando...' : `Gerar com ${aiCfg.providerMeta.shortName}`}</button>`
                : `<button class="btn btn-neutral btn-sm" data-action="open-ai-setup">Ativar IA grátis</button>`}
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
              <span class="badge badge-subtle">Prévias 30s</span>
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
          <button class="btn btn-primary" data-action="listen" data-key="${escapeHtml(album.albumKey)}">${(() => {
            const activeApp = getMusicAppById(loadWebConfig().musicApp);
            return activeApp ? `Ouvir no ${escapeHtml(activeApp.name)}` : 'Ouvir álbum';
          })()}</button>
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

function renderMusicAppModal() {
  if (!state.musicAppModalAlbum) return '';
  const cfg = loadWebConfig();

  return `
    <div class="modal-backdrop" data-action="close-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Escolher app de música">
        <div class="modal-head">
          <div>
            <h2 style="margin:0;font-size:24px;font-weight:600;color:var(--color-obsidian);">Onde você ouve música?</h2>
            <p style="margin:4px 0 0;font-size:13px;color:var(--color-fog);">Você pode trocar depois em&nbsp;Configurações.</p>
          </div>
          <button class="modal-close" data-action="close-music-app-modal" aria-label="Fechar">×</button>
        </div>

        <div class="music-app-grid">
          ${MUSIC_APPS.map((app) => {
            const isSelected = cfg.musicApp === app.id;
            return `
              <button class="music-app-card ${isSelected ? 'is-selected' : ''}" type="button" data-action="pick-music-app" data-app="${app.id}">
                <span class="music-app-icon">${app.iconSvg}</span>
                <span class="music-app-name">${escapeHtml(app.name)}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderSettingsModal() {
  if (!state.settingsOpen) return '';
  const cfg = loadWebConfig();
  const aiUsage = loadWebAiUsage();
  const avg = aiUsage.calls > 0 ? Math.round(aiUsage.totalTokens / aiUsage.calls) : 0;
  const activeProvider = cfg.aiProvider === 'groq' ? 'groq' : 'gemini';
  const activeMeta = AI_PROVIDERS[activeProvider] || AI_PROVIDERS.gemini;
  const currentKey = activeProvider === 'groq' ? (cfg.groqApiKey || '') : (cfg.geminiApiKey || '');

  return `
    <div class="modal-backdrop" data-action="close-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Configurações">
        <div class="modal-head">
          <div>
            <h2 style="margin:0;font-size:24px;font-weight:600;color:var(--color-obsidian);">Configurações</h2>
          </div>
          <button class="modal-close" data-action="close-settings" aria-label="Fechar">×</button>
        </div>

        <div class="settings-group" id="settings-music-section">
          <h3 style="margin:0 0 12px;">Onde ouvir</h3>
          <div class="music-app-grid">
            ${MUSIC_APPS.map((app) => {
              const isSelected = cfg.musicApp === app.id;
              return `
                <button class="music-app-card ${isSelected ? 'is-selected' : ''}" type="button" data-action="set-music-app" data-app="${app.id}">
                  <span class="music-app-icon">${app.iconSvg}</span>
                  <span class="music-app-name">${escapeHtml(app.name)}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <div class="settings-group" id="settings-ai-section">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
            <h3 style="margin:0;">Lore com IA (opcional)</h3>
            ${currentKey ? `<span class="badge badge-ember">${escapeHtml(activeMeta.shortName)} ativo</span>` : ''}
          </div>

          <div class="segmented" style="margin-bottom:10px;">
            ${Object.values(AI_PROVIDERS).map((p) => `
              <button class="seg-btn ${activeProvider === p.id ? 'is-active' : ''}" type="button" data-action="set-ai-provider" data-provider="${p.id}">
                ${escapeHtml(p.name)}
              </button>
            `).join('')}
          </div>

          <p style="margin:0 0 10px;font-size:13px;color:var(--color-steel);">
            Cole sua chave gratuita do <a href="${escapeHtml(activeMeta.keyUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--color-obsidian);font-weight:600;">${escapeHtml(activeMeta.keyLabel)} ↗</a> — salva só neste&nbsp;navegador.
          </p>

          <div class="field-row">
            <input class="input" id="settings-ai-key" type="password" value="${escapeHtml(currentKey)}" placeholder="${escapeHtml(activeMeta.placeholder)}" />
            <button class="btn btn-primary" data-action="test-ai-key" ${state.settingsTestingAi ? 'disabled' : ''}>
              ${state.settingsTestingAi ? 'Testando...' : 'Testar & Salvar'}
            </button>
          </div>

          <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--color-graphite);cursor:pointer;margin-top:4px;">
            <input type="checkbox" id="settings-ai-auto" ${cfg.aiAutoLore ? 'checked' : ''} />
            Gerar automaticamente ao abrir a ficha
          </label>
          ${aiUsage.calls > 0 ? `<p style="margin:8px 0 0;font-size:12px;color:var(--color-fog);">Consumo: <strong>${aiUsage.calls} discos · ${aiUsage.totalTokens.toLocaleString('pt-BR')} tokens</strong>${avg ? ` (~${avg}/disco)` : ''}.</p>` : ''}
          ${state.settingsAiMessage ? `<p style="margin:6px 0 0;font-size:12px;color:var(--color-obsidian);">${escapeHtml(state.settingsAiMessage)}</p>` : ''}
        </div>

        <div class="settings-group" style="margin-bottom:0;">
          <h3 style="margin:0 0 12px;">Dados & Backup</h3>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button class="btn btn-primary btn-sm" data-action="export-backup">Exportar JSON</button>
            <label class="btn btn-neutral btn-sm" style="margin:0;">
              Importar JSON
              <input type="file" id="import-backup-input" accept="application/json,.json" hidden />
            </label>
            <button class="btn btn-neutral btn-sm" data-action="reset-rotation">Resetar dia</button>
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

  const isOnboardingFocus =
    state.tab === 'descobrir' &&
    ((state.configuringProfile && state.discoverLoading) ||
      (state.buildingProfile && !state.discoverData && !state.discoverLoading && !state.discoverError));

  const viewKey = `${state.tab}:${isOnboardingFocus ? (state.configuringProfile ? 'setup' : 'wall') : 'main'}`;
  const shouldAnimateView = lastRenderedViewKey !== '' && lastRenderedViewKey !== viewKey;
  lastRenderedViewKey = viewKey;

  const topbarActions = `
    <div class="topbar-actions">
      <button class="btn btn-ghost btn-pill-cta btn-sm" data-action="open-settings">Configurações</button>
    </div>
  `;

  root.innerHTML = `
    ${isOnboardingFocus ? '' : `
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
    `}

    <main class="page ${isOnboardingFocus ? 'is-onboarding' : ''}">
      <div class="page-view ${shouldAnimateView ? 'is-entering' : ''}">
        ${viewHtml}
      </div>
    </main>

    ${isOnboardingFocus ? '' : `
      <footer class="footer-fixed">
        <div class="footer-inner">
          <span>${APP_NAME} v${APP_VERSION}</span>
          <div class="footer-links">
            <span>Desenvolvido por <strong style="color:var(--color-obsidian);font-weight:600;">Léo Maia</strong></span>
            <a class="footer-link" href="https://github.com/leomaiadesign/garimpo" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
            <a class="footer-link" href="https://www.behance.net/leomaia_design" target="_blank" rel="noopener noreferrer">Behance ↗</a>
          </div>
        </div>
      </footer>
    `}

    ${renderLoreModal()}
    ${renderRateModal()}
    ${renderMusicAppModal()}
    ${renderSettingsModal()}

    ${state.toast ? `
      <div class="toast ${isOnboardingFocus ? 'is-onboarding' : ''}" role="status">
        <span class="toast-dot"></span>
        <span>${escapeHtml(typeof state.toast === 'string' ? state.toast : state.toast.text)}</span>
        ${state.toast.hasUndo ? `<button class="toast-undo" data-action="undo-toast">Desfazer</button>` : ''}
      </div>
    ` : ''}
  `;

  bindDomEvents();
}

function bindDomEvents() {
  const wallSearchForm = document.getElementById('wall-search-form');
  if (wallSearchForm) {
    wallSearchForm.addEventListener('submit', (e) => {
      e.preventDefault();
    });
  }

  const wallSearchInput = document.getElementById('wall-search-input');
  if (wallSearchInput) {
    wallSearchInput.addEventListener('input', (e) => {
      const val = e.target.value;
      state.wallSearchQuery = val;
      if (wallSearchDebounceTimer) window.clearTimeout(wallSearchDebounceTimer);

      const gridEl = document.getElementById('artist-wall-grid');
      const wrapEl = wallSearchInput.closest('.search-field');
      const moreRow = document.querySelector('.wall-more-row');
      const existingClear = document.getElementById('wall-search-clear');

      if (!val.trim()) {
        state.wallSearchLoading = false;
        state.wallSearchResults = [];
        if (existingClear) existingClear.remove();
        if (moreRow) moreRow.style.display = 'flex';
        if (gridEl) gridEl.innerHTML = renderWallGridInnerHtml();
        return;
      }

      if (!existingClear && wrapEl) {
        const clearBtn = document.createElement('button');
        clearBtn.className = 'search-clear-btn';
        clearBtn.id = 'wall-search-clear';
        clearBtn.type = 'button';
        clearBtn.dataset.action = 'clear-wall-search';
        clearBtn.setAttribute('aria-label', 'Limpar busca');
        clearBtn.textContent = '×';
        wrapEl.appendChild(clearBtn);
      }
      if (moreRow) moreRow.style.display = 'none';

      state.wallSearchLoading = true;
      if (gridEl) gridEl.innerHTML = renderWallGridInnerHtml();

      wallSearchDebounceTimer = window.setTimeout(async () => {
        const querySnap = val.trim();
        const found = await deezer.searchArtists(querySnap, 12);
        cache.flush();
        if (state.wallSearchQuery.trim() !== querySnap) return;
        state.wallSearchLoading = false;
        state.wallSearchResults = found;
        const targetGrid = document.getElementById('artist-wall-grid');
        if (targetGrid) targetGrid.innerHTML = renderWallGridInnerHtml();
      }, 240);
    });
  }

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
      const fieldEl = pickerInput.closest('.search-field');
      const existingPickerClear = document.getElementById('artist-picker-clear');
      if (!val.trim()) {
        state.pickerLoading = false;
        state.pickerResults = [];
        if (existingPickerClear) existingPickerClear.remove();
        if (resultsEl) resultsEl.innerHTML = '';
        return;
      }
      if (!existingPickerClear && fieldEl) {
        const clearBtn = document.createElement('button');
        clearBtn.className = 'search-clear-btn';
        clearBtn.id = 'artist-picker-clear';
        clearBtn.type = 'button';
        clearBtn.dataset.action = 'clear-artist-picker';
        clearBtn.setAttribute('aria-label', 'Limpar busca');
        clearBtn.textContent = '×';
        fieldEl.appendChild(clearBtn);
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

  const albumSearchInput = document.getElementById('album-search-input');
  if (albumSearchInput) {
    albumSearchInput.addEventListener('input', (e) => {
      const val = e.target.value;
      state.searchQuery = val;
      const fieldEl = albumSearchInput.closest('.search-field');
      const existingClear = document.getElementById('album-search-clear');
      if (!val.trim()) {
        if (existingClear) existingClear.remove();
      } else if (!existingClear && fieldEl) {
        const clearBtn = document.createElement('button');
        clearBtn.className = 'search-clear-btn';
        clearBtn.id = 'album-search-clear';
        clearBtn.type = 'button';
        clearBtn.dataset.action = 'clear-album-search';
        clearBtn.setAttribute('aria-label', 'Limpar busca');
        clearBtn.textContent = '×';
        fieldEl.appendChild(clearBtn);
      }
    });
  }

  const daysSelect = document.getElementById('days-select');
  if (daysSelect) {
    daysSelect.addEventListener('change', (e) => {
      state.days = Number(e.target.value) || 180;
      runDiscover({ force: true });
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
    state.musicAppModalAlbum = null;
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (nextTab === 'descobrir' && !state.discoverData && !state.discoverLoading && loadWebProfileArtists().length > 0) {
      runDiscover();
    } else if (nextTab === 'horizontes' && !state.horizonsData && !state.horizonsLoading) {
      runHorizons();
    } else if (nextTab === 'artistas') {
      hydrateArtistsMetadata();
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

  if (action === 'toggle-wall-artist') {
    const artist = {
      id: target.dataset.id ? Number(target.dataset.id) : null,
      name: target.dataset.name || '',
      image: target.dataset.image || '',
      fans: Number(target.dataset.fans || 0),
    };
    if (!artist.name) return;

    const savedBefore = loadWebProfileArtists();
    const existing = savedBefore.find(
      (a) => normalizeText(a.name) === normalizeText(artist.name)
    );
    if (existing) {
      removeWebProfileArtist(artist.name);
      syncWallSelectionDom();
      return;
    }

    if (savedBefore.length >= MAX_PROFILE_ARTISTS) {
      showToast(`Limite de ${MAX_PROFILE_ARTISTS} artistas no perfil atingido.`);
      return;
    }

    addWebProfileArtist(artist);
    syncWallSelectionDom();

    const fromSearch = Boolean(state.wallSearchQuery.trim());
    if (fromSearch) {
      const merged = mergeExpandedArtists(state.wallArtists, [artist], {
        insertPosition: 'prepend',
        maxInsert: 1,
      });
      state.wallArtists = merged.list;
    }
    expandWallForArtist(artist, {
      insertPosition: fromSearch ? 'prepend' : 'after',
      maxInsert: 6,
    });
    return;
  }

  if (action === 'clear-wall-search') {
    state.wallSearchQuery = '';
    state.wallSearchResults = [];
    state.wallSearchLoading = false;
    render();
    const el = document.getElementById('wall-search-input');
    if (el) el.focus();
    return;
  }

  if (action === 'clear-album-search') {
    state.searchQuery = '';
    state.searchResults = [];
    state.searchSearchedOnce = false;
    render();
    const el = document.getElementById('album-search-input');
    if (el) el.focus();
    return;
  }

  if (action === 'clear-history-search') {
    state.historyQuery = '';
    render();
    const el = document.getElementById('history-filter-input');
    if (el) el.focus();
    return;
  }

  if (action === 'clear-artist-picker') {
    state.pickerQuery = '';
    state.pickerResults = [];
    state.pickerLoading = false;
    render();
    const el = document.getElementById('artist-picker-input');
    if (el) el.focus();
    return;
  }

  if (action === 'wall-load-more') {
    const btn = document.getElementById('wall-load-more-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Buscando parecidos...';
    }
    try {
      const seenCandidate = new Set();
      const candidates = [...loadWebProfileArtists(), ...state.wallArtists].filter((a) => {
        const norm = normalizeText(a?.name || '');
        if (!norm || seenCandidate.has(norm)) return false;
        seenCandidate.add(norm);
        if (a.id && state.wallExpandedIds.has(Number(a.id))) return false;
        if (state.wallExpandedNames.has(norm)) return false;
        return true;
      });
      let added = 0;
      for (const anchor of candidates.slice(0, 6)) {
        added += await expandWallForArtist(anchor, { insertPosition: 'append', maxInsert: 8 });
        if (added >= 6) break;
      }
      if (added === 0) {
        showToast('Nenhum artista novo encontrado por aqui — tente outro artista ou busque acima.');
      }
    } finally {
      const liveBtn = document.getElementById('wall-load-more-btn');
      if (liveBtn) {
        liveBtn.disabled = false;
        liveBtn.textContent = 'Mostrar mais artistas';
      }
    }
    return;
  }

  if (action === 'open-visual-wall') {
    const saved = loadWebProfileArtists();
    if (saved.length > 0) {
      const merged = mergeExpandedArtists(state.wallArtists, saved, {
        insertPosition: 'prepend',
        maxInsert: saved.length,
      });
      state.wallArtists = merged.list;
    }
    state.buildingProfile = true;
    state.discoverData = null;
    state.discoverError = '';
    state.manualArtists = '';
    state.wallSearchQuery = '';
    state.wallSearchResults = [];
    state.tab = 'descobrir';
    render();
    hydrateArtistsMetadata();
    return;
  }

  if (action === 'start-profile-discover') {
    const saved = loadWebProfileArtists();
    if (saved.length === 0) {
      showToast('Escolha pelo menos 1 artista para continuar.');
      return;
    }
    state.buildingProfile = false;
    state.configuringProfile = true;
    state.manualArtists = '';
    state.wallSearchQuery = '';
    state.wallSearchResults = [];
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

  if (action === 'listen') {
    const album = findAlbumByKey(target.dataset.key);
    if (album) openAlbumAction(album);
    return;
  }

  if (action === 'close-music-app-modal') {
    state.musicAppModalAlbum = null;
    render();
    return;
  }

  if (action === 'pick-music-app') {
    const appId = target.dataset.app || 'spotify';
    const album = state.musicAppModalAlbum;
    saveWebConfig({ musicApp: appId, preferLocalApp: true });
    state.musicAppModalAlbum = null;
    const chosen = getMusicAppById(appId);
    render();
    if (album && chosen) {
      openAlbumInMusicApp(album, { appId: chosen.id, preferLocalApp: true });
      showToast(`App de música salvo: ${chosen.name}`);
    }
    return;
  }

  if (action === 'set-music-app') {
    const appId = target.dataset.app || 'spotify';
    saveWebConfig({ musicApp: appId, preferLocalApp: true });
    const chosen = getMusicAppById(appId);
    if (chosen) showToast(`App padrão atualizado: ${chosen.name}`);
    render();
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
    if (state.loreModalAlbum || state.settingsOpen || state.musicAppModalAlbum) {
      stopAudioPreview();
      state.loreModalAlbum = null;
      state.musicAppModalAlbum = null;
      state.settingsOpen = false;
      render();
    }
  }
});

async function bootstrap() {
  if (loadWebProfileArtists().length === 0) {
    const history = loadWebHistory();
    const feedback = extractProfileFeedback(history.items);
    if (feedback.boostedSeeds.length > 0) {
      saveWebProfileArtists(
        feedback.boostedSeeds.slice(0, 8).map((s) => ({
          id: null,
          name: s.name,
          image: '',
          fans: 0,
        }))
      );
      state.buildingProfile = false;
    }
  }

  render();
  hydrateArtistsMetadata();

  if (loadWebProfileArtists().length > 0) {
    runDiscover();
  }
}

bootstrap();
