import { APP_NAME, APP_VERSION } from './version.js';
import {
  loadConfig,
  loadTokens,
  loadHistory,
  loadAiUsage,
  loadDailyImpressions,
  DEFAULT_MAX_DAILY_APPEARANCES,
  markAlbumInHistory,
  removeAlbumFromHistory,
  saveHistory,
  saveLastResults,
  clearCache,
  DiskCache,
} from './config.js';
import { openInSpotify } from './spotify.js';
import { TERRITORIES, getTerritoryById } from './horizons.js';
import { getRatingMeta, extractProfileFeedback } from './profile.js';
import {
  c,
  formatDuration,
  formatFans,
  formatRelativeDays,
  formatDateBR,
  formatRangeLabel,
} from './format.js';

const ANSI_REGEX = /\x1b\[[0-9;?]*[a-zA-Z]/g;

export function stripAnsi(str) {
  return String(str || '').replace(ANSI_REGEX, '');
}

export function visibleLength(str) {
  return [...stripAnsi(str)].length;
}

export function truncatePlain(str, maxWidth) {
  const s = String(str || '');
  if (maxWidth <= 1) return s.slice(0, Math.max(0, maxWidth));
  const chars = [...s];
  if (chars.length <= maxWidth) return s;
  return chars.slice(0, maxWidth - 1).join('') + '…';
}

export function padRightPlain(str, width) {
  const chars = [...String(str || '')];
  if (chars.length >= width) return chars.slice(0, width).join('');
  return str + ' '.repeat(width - chars.length);
}

export function centerLine(styledText, width) {
  const len = visibleLength(styledText);
  const pad = Math.max(0, Math.floor((width - len) / 2));
  return ' '.repeat(pad) + styledText;
}

function ratingColorFn(colorName) {
  if (colorName === 'red') return c.red;
  if (colorName === 'amber') return c.amber;
  if (colorName === 'cyan') return c.cyan;
  if (colorName === 'gold') return c.amber;
  return c.green;
}

/**
 * Word-wrap plain text cleanly into at most `maxLines` lines of `maxWidth` characters.
 */
export function wrapText(text, maxWidth, maxLines = 10) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || maxWidth <= 8) return [];
  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!current) {
      current = [...word].length > maxWidth ? truncatePlain(word, maxWidth) : word;
      continue;
    }
    if ([...(current + ' ' + word)].length <= maxWidth) {
      current += ' ' + word;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = truncatePlain(lines[maxLines - 1], maxWidth - 1).replace(/…$/, '') + '…';
        return lines;
      }
      current = [...word].length > maxWidth ? truncatePlain(word, maxWidth) : word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Decode raw terminal bytes into clean semantic key events.
 */
export function parseKeypress(chunk) {
  const s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  if (!s) return { name: 'unknown', raw: s };

  if (s === '\x03') return { name: 'ctrl_c', raw: s };
  if (s === '\r' || s === '\n') return { name: 'enter', raw: s };
  if (s === '\t') return { name: 'tab', raw: s };
  if (s === ' ') return { name: 'space', raw: s };
  if (s === '\x7f' || s === '\b') return { name: 'backspace', raw: s };
  if (s === '\x1b') return { name: 'escape', raw: s };

  // Arrow keys & navigation sequences
  if (s === '\x1b[A' || s === '\x1bOA') return { name: 'up', raw: s };
  if (s === '\x1b[B' || s === '\x1bOB') return { name: 'down', raw: s };
  if (s === '\x1b[C' || s === '\x1bOC') return { name: 'right', raw: s };
  if (s === '\x1b[D' || s === '\x1bOD') return { name: 'left', raw: s };
  if (s === '\x1b[5~') return { name: 'pageup', raw: s };
  if (s === '\x1b[6~') return { name: 'pagedown', raw: s };
  if (s === '\x1b[H' || s === '\x1bOH') return { name: 'home', raw: s };
  if (s === '\x1b[F' || s === '\x1bOF') return { name: 'end', raw: s };

  // Single printable characters
  if (s.length === 1) {
    const lower = s.toLowerCase();
    if (lower === 'k') return { name: 'up', char: lower, raw: s };
    if (lower === 'j') return { name: 'down', char: lower, raw: s };
    return { name: 'char', char: lower, raw: s };
  }

  // Multi-char pasted text (not an escape sequence)
  if (!s.startsWith('\x1b')) {
    return { name: 'text', raw: s };
  }

  return { name: 'unknown', raw: s };
}

/**
 * Pure scrolling window calculator for interactive lists.
 */
export function computeScrollWindow(totalItems, selectedIndex, visibleRows, prevOffset = 0) {
  if (totalItems <= 0 || visibleRows <= 0) {
    return { start: 0, end: 0, offset: 0 };
  }
  const safeSelected = Math.max(0, Math.min(selectedIndex, totalItems - 1));
  let offset = Math.max(0, Math.min(prevOffset, Math.max(0, totalItems - visibleRows)));

  if (safeSelected < offset) {
    offset = safeSelected;
  } else if (safeSelected >= offset + visibleRows) {
    offset = safeSelected - visibleRows + 1;
  }

  return {
    start: offset,
    end: Math.min(totalItems, offset + visibleRows),
    offset,
  };
}

/**
 * Mole-inspired brand banner in green with version, user, and tagline.
 */
export function renderBrandBanner({ userLabel = '', connected = false } = {}) {
  const statusBadge = connected
    ? `${c.green('●')} ${c.white(userLabel || 'Spotify conectado')}`
    : `${c.amber('○')} ${c.amber('Spotify desconectado')}`;

  return [
    `  ${c.green('  ____            _                       ')}`,
    `  ${c.green(' / ___| __ _ _ __(_)_ __ ___  _ __   ___  ')}`,
    `  ${c.green('| |  _ / _` | \'__| | \'_ ` _ \\| \'_ \\ / _ \\ ')}`,
    `  ${c.green('| |_| | (_| | |  | | | | | | | |_) | (_) |')}  ${c.dim(`v${APP_VERSION}`)}  ${statusBadge}`,
    `  ${c.green(' \\____|\\__,_|_|  |_|_| |_| |_| .__/ \\___/ ')}  ${c.green('Descubra novos álbuns pro seu Spotify.')}`,
    `  ${c.green('                             |_|          ')}`,
  ];
}

export function renderControlsBar(items) {
  return '  ' + items.map((part) => {
    if (typeof part === 'string') return c.dim(part);
    return `${c.white(part.key)} ${c.dim(part.label)}`;
  }).join(c.dim('  |  '));
}

const RANGES = ['medium', 'short', 'long', 'all'];
const RANGE_SHORT_LABELS = {
  short: '4 semanas',
  medium: '6 meses',
  long: 'Geral',
  all: 'Combinado',
};
const DAYS_OPTIONS = [90, 180, 365];

const MENU_ITEMS = [
  { id: 'tudo', label: 'Tudo', desc: 'Digest completo (essenciais + lançamentos + lado B)' },
  { id: 'essenciais', label: 'Essenciais', desc: 'Álbuns marcantes cruzando seus favoritos' },
  { id: 'lancamentos', label: 'Lançamentos', desc: 'Novidades recentes dos seus artistas e similares' },
  { id: 'lado-b', label: 'Lado B', desc: 'Descobertas fora da bolha (2º grau + joias raras)' },
  { id: 'horizontes', label: 'Horizontes', desc: 'Gêneros opostos ao seu gosto — novos mundos e sensações' },
  { id: 'buscar', label: 'Buscar/Avaliar', desc: 'Buscar qualquer álbum que você ouviu e dar nota (1–10)' },
  { id: 'top', label: 'Meus artistas', desc: 'Explorar seus artistas mais ouvidos no Spotify' },
  { id: 'historico', label: 'Histórico', desc: 'Álbuns marcados como ouvidos ou ignorados' },
];

const MOLE_SPINNER_FRAMES = ['⠖', '⠲', '⠴', '⠦'];

export class GarimpoTui {
  constructor({
    spotify,
    runDiscovery,
    fetchTopArtists,
    fetchAlbumLore = null,
    searchAlbums = null,
    enrichSearchAlbum = null,
    runLoginFlow,
    runGeminiSetup = null,
    initialMode = null,
    initialSearchQuery = '',
    initialRange = 'medium',
    initialDays = 180,
    initialArtists = null,
    initialTerritory = null,
    initialLimit = null,
    includeLive = false,
    includeEps = false,
    noCache = false,
    noSpotifyLinks = false,
  }) {
    this.spotify = spotify;
    this.runDiscovery = runDiscovery;
    this.fetchTopArtists = fetchTopArtists;
    this.fetchAlbumLore = fetchAlbumLore;
    this.searchAlbums = searchAlbums;
    this.enrichSearchAlbum = enrichSearchAlbum;
    this.runLoginFlow = runLoginFlow;
    this.runGeminiSetup = runGeminiSetup;

    this.initialMode = initialMode;
    this.initialSearchQuery = initialSearchQuery;
    this.range = RANGES.includes(initialRange) ? initialRange : 'medium';
    this.days = DAYS_OPTIONS.includes(initialDays) ? initialDays : initialDays || 180;
    this.manualArtists = initialArtists;
    this.territoryId = initialTerritory;
    this.customLimit = initialLimit;
    this.includeLive = includeLive;
    this.includeEps = includeEps;
    this.noCache = noCache;
    this.noSpotifyLinks = noSpotifyLinks;

    this.screen = 'menu'; // 'menu' | 'loading' | 'results' | 'detail' | 'territories' | 'artists' | 'history' | 'account'
    this.userLabel = '';
    this.connected = false;
    this.toast = null;
    this.toastTimer = null;

    // Lazy album lore cache (albumKey -> { text, source, lang })
    this.loreCache = new Map();
    this.loreLoadingKeys = new Set();
    this.loreTimer = null;

    // Menu state
    this.menuIndex = 0;

    // Loading state
    this.loadingTitle = '';
    this.loadingMessage = '';
    this.spinnerTimer = null;
    this.spinnerFrame = 0;

    // Results state
    this.resultsMode = 'tudo';
    this.resultsOverrideArtists = null;
    this.resultsSourceLabel = '';
    this.resultsSeeds = [];
    this.resultsSavedCount = 0;
    this.allAlbums = [];
    this.activeFilter = 'all'; // 'all' | 'essenciais' | 'lancamentos' | 'lado-b'
    this.resultIndex = 0;
    this.resultOffset = 0;
    this.historyMap = loadHistory().items || {};

    // Top artists state
    this.topArtists = [];
    this.artistIndex = 0;
    this.artistOffset = 0;

    // History view state
    this.historyEntries = [];
    this.historyIndex = 0;
    this.historyOffset = 0;

    // Territories picker state (0 = Opostos mix, 1..N = TERRITORIES)
    this.territoryIndex = 0;
    this.territoryOffset = 0;

    // Fullscreen 1-10 Rating screen state
    this.rateAlbum = null;
    this.rateScore = 7;
    this.rateReturnScreen = 'results';

    // Interactive Search & Rate screen state
    this.searchQuery = '';
    this.searchFocus = 'input'; // 'input' | 'list'
    this.searchResults = [];
    this.searchIndex = 0;
    this.searchOffset = 0;
    this.searchLoading = false;
    this.searchSearchedOnce = false;

    // Lifecycle
    this.active = false;
    this.busy = false;
    this.resolveExit = null;
    this.onDataBound = (chunk) => this.handleKey(parseKeypress(chunk));
    this.onResizeBound = () => this.render();
    this.onSignalBound = () => this.exit();
  }

  get cols() {
    return Math.max(60, process.stdout.columns || 100);
  }

  get rows() {
    return Math.max(18, process.stdout.rows || 30);
  }

  enterAltScreen() {
    process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H');
  }

  leaveAltScreen() {
    process.stdout.write('\x1b[?25h\x1b[?1049l');
  }

  enableRawInput() {
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.on('data', this.onDataBound);
    process.stdout.on('resize', this.onResizeBound);
  }

  disableRawInput() {
    process.stdin.removeListener('data', this.onDataBound);
    process.stdout.removeListener('resize', this.onResizeBound);
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // ignore
      }
    }
    process.stdin.pause();
  }

  showToast(text, kind = 'green', durationMs = 2600) {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast = { text, kind };
    this.render();
    this.toastTimer = setTimeout(() => {
      this.toast = null;
      if (this.active) this.render();
    }, durationMs);
  }

  startLoading(title, message) {
    this.busy = true;
    this.screen = 'loading';
    this.loadingTitle = title;
    this.loadingMessage = message;
    this.spinnerFrame = 0;
    this.render();
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    this.spinnerTimer = setInterval(() => {
      this.spinnerFrame = (this.spinnerFrame + 1) % MOLE_SPINNER_FRAMES.length;
      this.render();
    }, 95);
  }

  updateLoading(message) {
    this.loadingMessage = message;
    if (this.screen === 'loading') this.render();
  }

  stopLoading() {
    if (this.spinnerTimer) {
      clearInterval(this.spinnerTimer);
      this.spinnerTimer = null;
    }
    this.busy = false;
  }

  async refreshAuthIdentity() {
    this.connected = Boolean(this.spotify?.isAuthenticated());
    if (this.manualArtists) {
      this.userLabel = 'Modo manual';
      return;
    }
    if (!this.connected) {
      this.userLabel = '';
      return;
    }
    try {
      const me = await this.spotify.getMe();
      this.userLabel = me.display_name || me.id || 'Spotify conectado';
    } catch {
      this.userLabel = 'Spotify conectado';
    }
  }

  async start() {
    this.active = true;
    this.enterAltScreen();
    this.enableRawInput();
    process.on('SIGINT', this.onSignalBound);
    process.on('SIGTERM', this.onSignalBound);

    const exitPromise = new Promise((resolve) => {
      this.resolveExit = resolve;
    });

    // Quick identity check without blocking first paint
    this.connected = Boolean(this.spotify?.isAuthenticated());
    this.userLabel = this.manualArtists ? 'Modo manual' : (this.connected ? 'Conectado' : '');
    this.render();

    this.refreshAuthIdentity().then(() => {
      if (this.active && this.screen === 'menu') this.render();
    });

    if (this.initialMode) {
      if (this.initialMode === 'top') {
        await this.openTopArtists();
      } else if (this.initialMode === 'historico') {
        this.openHistory();
      } else if (this.initialMode === 'buscar') {
        await this.openSearch(this.initialSearchQuery || '');
      } else {
        await this.openDiscovery(this.initialMode);
      }
    }

    return exitPromise;
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.stopLoading();
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (this.loreTimer) clearTimeout(this.loreTimer);
    process.removeListener('SIGINT', this.onSignalBound);
    process.removeListener('SIGTERM', this.onSignalBound);
    this.disableRawInput();
    this.leaveAltScreen();
    if (this.resolveExit) this.resolveExit();
  }

  scheduleLoreForCurrent(immediate = false) {
    if (!this.fetchAlbumLore) return;
    const items = this.getFilteredAlbums();
    const album = items[this.resultIndex];
    if (!album) return;
    if (this.loreCache.has(album.albumKey) || this.loreLoadingKeys.has(album.albumKey)) return;

    if (this.loreTimer) clearTimeout(this.loreTimer);
    const runFetch = async () => {
      if (!this.active) return;
      if (this.loreCache.has(album.albumKey) || this.loreLoadingKeys.has(album.albumKey)) return;
      this.loreLoadingKeys.add(album.albumKey);
      if (this.screen === 'results' || this.screen === 'detail') this.render();

      try {
        const lore = await this.fetchAlbumLore(album);
        if (lore) {
          this.loreCache.set(album.albumKey, lore);
        }
      } catch {
        // Ignore transient lore fetch errors
      } finally {
        this.loreLoadingKeys.delete(album.albumKey);
        if (this.active && (this.screen === 'results' || this.screen === 'detail')) {
          this.render();
        }
      }
    };

    if (immediate) {
      runFetch();
    } else {
      this.loreTimer = setTimeout(runFetch, 130);
    }
  }

  async suspendForShellTask(taskFn) {
    this.stopLoading();
    this.disableRawInput();
    this.leaveAltScreen();
    let error = null;
    try {
      await taskFn();
    } catch (err) {
      error = err;
    }
    if (!this.active) return;
    this.enterAltScreen();
    this.enableRawInput();
    if (this.spotify) {
      const freshConfig = loadConfig();
      this.spotify.tokens = loadTokens();
      this.spotify.clientId = this.spotify.tokens?.clientId || freshConfig.clientId;
    }
    await this.refreshAuthIdentity();
    this.screen = 'menu';
    this.render();
    if (error) {
      this.showToast(error.message || String(error), 'red', 4000);
    } else if (this.connected) {
      this.showToast(`Conectado como ${this.userLabel}!`, 'green', 3000);
    }
  }

  // --- Navigation Actions ---

  async openDiscovery(mode, overrideArtists = null, overrideTerritory = undefined) {
    const activeTerritoryId = overrideTerritory !== undefined ? overrideTerritory : this.territoryId;
    const territoryObj = activeTerritoryId ? getTerritoryById(activeTerritoryId) : null;
    const modeTitles = {
      tudo: 'Garimpando tudo para você',
      essenciais: 'Garimpando álbuns essenciais',
      lancamentos: `Buscando lançamentos (${this.days} dias)`,
      'lado-b': 'Explorando o Lado B (fora da bolha)',
      horizontes: territoryObj
        ? `Explorando: ${territoryObj.name}`
        : 'Explorando novos horizontes (opostos ao seu gosto)',
    };

    const artistsToUse = overrideArtists ?? this.manualArtists;
    if (mode !== 'horizontes' && !artistsToUse && !this.spotify?.isAuthenticated()) {
      this.showToast('Conecte sua conta do Spotify primeiro (aperte L)', 'amber', 3500);
      return;
    }

    this.resultsMode = mode;
    this.resultsOverrideArtists = overrideArtists;
    if (overrideTerritory !== undefined) {
      this.territoryId = overrideTerritory;
    }
    this.startLoading(modeTitles[mode] || 'Garimpando álbuns', 'Conectando...');

    try {
      const limit = this.customLimit || (mode === 'tudo' ? 5 : 12);
      const data = await this.runDiscovery({
        mode,
        range: this.range,
        days: this.days,
        limit,
        artists: artistsToUse,
        territoryId: mode === 'horizontes' ? this.territoryId : null,
        includeLive: this.includeLive,
        includeEps: this.includeEps,
        noCache: this.noCache,
        noSpotifyLinks: this.noSpotifyLinks,
        onProgress: (msg) => this.updateLoading(msg),
      });

      this.stopLoading();
      this.resultsSourceLabel = data.sourceLabel;
      this.resultsSeeds = data.seeds;
      this.resultsSavedCount = data.savedFilteredCount;
      this.allAlbums = data.flatAlbums;
      this.activeFilter = 'all';
      this.resultIndex = 0;
      this.resultOffset = 0;
      this.historyMap = loadHistory().items || {};

      if (this.allAlbums.length > 0) {
        saveLastResults(
          this.allAlbums.map((al, idx) => ({
            index: idx + 1,
            albumKey: al.albumKey,
            title: al.title,
            artist: al.artist,
            year: al.year,
            spotifyUrl: al.spotifyUrl,
            mode: al.mode,
          }))
        );
      }

      this.screen = 'results';
      this.render();
      this.scheduleLoreForCurrent(true);
    } catch (err) {
      this.stopLoading();
      this.screen = 'menu';
      this.render();
      this.showToast(err.message || String(err), 'red', 4500);
    }
  }

  async openTopArtists() {
    if (!this.spotify?.isAuthenticated()) {
      this.showToast('Conecte sua conta do Spotify primeiro (aperte L)', 'amber', 3500);
      return;
    }

    this.startLoading('Meus artistas no Spotify', `Lendo ${formatRangeLabel(this.range)}...`);
    try {
      const artists = await this.fetchTopArtists({ range: this.range, limit: 30 });
      this.stopLoading();
      this.topArtists = artists;
      this.artistIndex = 0;
      this.artistOffset = 0;
      this.screen = 'artists';
      this.render();
    } catch (err) {
      this.stopLoading();
      this.screen = 'menu';
      this.render();
      this.showToast(err.message || String(err), 'red', 4000);
    }
  }

  openHistory() {
    const history = loadHistory();
    this.historyMap = history.items || {};
    this.historyEntries = Object.entries(this.historyMap)
      .map(([key, item]) => ({ key, ...item }))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    this.historyIndex = Math.min(this.historyIndex, Math.max(0, this.historyEntries.length - 1));
    this.historyOffset = 0;
    this.screen = 'history';
    this.render();
  }

  openAccount() {
    this.screen = 'account';
    this.render();
  }

  openTerritoryPicker() {
    if (!this.territoryId) {
      this.territoryIndex = 0;
    } else {
      const idx = TERRITORIES.findIndex((t) => t.id === this.territoryId);
      this.territoryIndex = idx >= 0 ? idx + 1 : 0;
    }
    this.territoryOffset = 0;
    this.screen = 'territories';
    this.render();
  }

  async handleTerritoriesKey(key) {
    const total = TERRITORIES.length + 1;
    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b' || key.name === 'backspace') {
      this.screen = this.allAlbums.length > 0 ? 'results' : 'menu';
      this.render();
      return;
    }
    if (key.name === 'up') {
      this.territoryIndex = (this.territoryIndex - 1 + total) % total;
      this.render();
      return;
    }
    if (key.name === 'down') {
      this.territoryIndex = (this.territoryIndex + 1) % total;
      this.render();
      return;
    }
    if (key.name === 'enter') {
      const pickedId = this.territoryIndex === 0 ? null : TERRITORIES[this.territoryIndex - 1].id;
      await this.openDiscovery('horizontes', null, pickedId);
    }
  }

  getFilteredAlbums() {
    if (this.activeFilter === 'all') return this.allAlbums;
    return this.allAlbums.filter((a) => a.mode === this.activeFilter);
  }

  // --- Keypress Handling ---

  async handleKey(key) {
    if (!this.active) return;

    if (key.name === 'ctrl_c') {
      this.exit();
      return;
    }

    // While loading, only allow Ctrl+C or Q to quit
    if (this.busy) {
      if (key.char === 'q') this.exit();
      return;
    }

    if (this.screen === 'menu') {
      await this.handleMenuKey(key);
    } else if (this.screen === 'results') {
      await this.handleResultsKey(key);
    } else if (this.screen === 'detail') {
      await this.handleDetailKey(key);
    } else if (this.screen === 'rate') {
      await this.handleRateKey(key);
    } else if (this.screen === 'search') {
      await this.handleSearchKey(key);
    } else if (this.screen === 'territories') {
      await this.handleTerritoriesKey(key);
    } else if (this.screen === 'artists') {
      await this.handleArtistsKey(key);
    } else if (this.screen === 'history') {
      await this.handleHistoryKey(key);
    } else if (this.screen === 'account') {
      await this.handleAccountKey(key);
    }
  }

  async handleMenuKey(key) {
    if (key.char === 'q' || key.name === 'escape') {
      this.exit();
      return;
    }
    if (key.name === 'up') {
      this.menuIndex = (this.menuIndex - 1 + MENU_ITEMS.length) % MENU_ITEMS.length;
      this.render();
      return;
    }
    if (key.name === 'down') {
      this.menuIndex = (this.menuIndex + 1) % MENU_ITEMS.length;
      this.render();
      return;
    }
    if (key.char === 'p') {
      const idx = RANGES.indexOf(this.range);
      this.range = RANGES[(idx + 1) % RANGES.length];
      this.render();
      this.showToast(`Período do Spotify: ${formatRangeLabel(this.range)}`, 'cyan', 1800);
      return;
    }
    if (key.char === 'd') {
      const idx = DAYS_OPTIONS.indexOf(this.days);
      this.days = DAYS_OPTIONS[(idx + 1) % DAYS_OPTIONS.length];
      this.render();
      this.showToast(`Janela de lançamentos: últimos ${this.days} dias`, 'cyan', 1800);
      return;
    }
    if (key.char === 'l') {
      this.openAccount();
      return;
    }
    if (key.char === 'c') {
      clearCache();
      this.showToast('Cache local limpo!', 'green', 2000);
      return;
    }
    if (key.char === '/') {
      await this.openSearch('');
      return;
    }

    // Direct number keys 1-8 (just like Mole!)
    if (key.name === 'char' && key.char >= '1' && key.char <= String(MENU_ITEMS.length)) {
      this.menuIndex = Number(key.char) - 1;
      await this.activateMenuItem(MENU_ITEMS[this.menuIndex]);
      return;
    }

    if (key.name === 'enter') {
      await this.activateMenuItem(MENU_ITEMS[this.menuIndex]);
    }
  }

  async activateMenuItem(item) {
    if (!item) return;
    if (item.id === 'top') {
      await this.openTopArtists();
    } else if (item.id === 'historico') {
      this.openHistory();
    } else if (item.id === 'buscar') {
      await this.openSearch('');
    } else {
      await this.openDiscovery(item.id);
    }
  }

  async openSearch(initialQuery = '') {
    this.historyMap = loadHistory().items || {};
    this.searchQuery = String(initialQuery || '');
    this.searchFocus = 'input';
    this.searchResults = [];
    this.searchIndex = 0;
    this.searchOffset = 0;
    this.searchSearchedOnce = false;
    this.screen = 'search';
    this.render();
    if (this.searchQuery.trim()) {
      await this.executeAlbumSearch();
    }
  }

  async executeAlbumSearch() {
    const q = this.searchQuery.trim();
    if (!q || !this.searchAlbums) return;
    this.searchLoading = true;
    this.render();
    try {
      const results = await this.searchAlbums(q);
      this.searchResults = results;
      this.searchIndex = 0;
      this.searchOffset = 0;
      this.searchSearchedOnce = true;
      this.searchFocus = results.length > 0 ? 'list' : 'input';
    } catch (err) {
      this.showToast(err.message || 'Erro ao buscar álbuns.', 'red', 3000);
    } finally {
      this.searchLoading = false;
      if (this.screen === 'search') this.render();
    }
  }

  async handleSearchKey(key) {
    if (this.searchLoading) return;

    if (this.searchFocus === 'input') {
      if (key.name === 'escape') {
        if (this.searchResults.length > 0) {
          this.searchFocus = 'list';
          this.render();
        } else {
          this.screen = 'menu';
          this.render();
        }
        return;
      }
      if (key.name === 'enter') {
        if (this.searchQuery.trim()) {
          await this.executeAlbumSearch();
        }
        return;
      }
      if (key.name === 'backspace') {
        const chars = [...this.searchQuery];
        if (chars.length > 0) {
          chars.pop();
          this.searchQuery = chars.join('');
          this.render();
        }
        return;
      }
      if (key.name === 'down' && !key.char && this.searchResults.length > 0) {
        this.searchFocus = 'list';
        this.render();
        return;
      }
      if (key.name === 'tab' && this.searchResults.length > 0) {
        this.searchFocus = 'list';
        this.render();
        return;
      }

      // Accept any printable text (including j, k, uppercase, accents, spaces, paste)
      if (key.raw && !key.raw.startsWith('\x1b')) {
        const printable = key.raw.replace(/[\x00-\x1f\x7f]/g, '');
        if (printable) {
          this.searchQuery = truncatePlain(this.searchQuery + printable, 80);
          this.render();
        }
      }
      return;
    }

    // List navigation mode
    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b') {
      this.screen = 'menu';
      this.render();
      return;
    }
    if (key.char === '/' || key.char === 'n' || key.name === 'backspace' || key.name === 'tab') {
      this.searchFocus = 'input';
      this.render();
      return;
    }
    if (this.searchResults.length === 0) {
      this.searchFocus = 'input';
      this.render();
      return;
    }

    if (key.name === 'up') {
      if (this.searchIndex === 0) {
        this.searchFocus = 'input';
      } else {
        this.searchIndex--;
      }
      this.render();
      return;
    }
    if (key.name === 'down') {
      this.searchIndex = (this.searchIndex + 1) % this.searchResults.length;
      this.render();
      return;
    }

    const current = this.searchResults[this.searchIndex];
    if (!current) return;

    if (key.name === 'enter' || key.char === 'v' || key.name === 'space') {
      let enriched = current;
      if (this.enrichSearchAlbum && (!current.year || !current.duration)) {
        this.searchLoading = true;
        this.render();
        try {
          enriched = await this.enrichSearchAlbum(current);
          this.searchResults[this.searchIndex] = enriched;
        } catch {
          // Proceed with basic album info if detail enrichment fails
        } finally {
          this.searchLoading = false;
        }
      }
      this.openRatingScreen(enriched, 'search');
      return;
    }

    if (key.char === 'o') {
      let url = current.spotifyUrl;
      if (this.enrichSearchAlbum && !current.spotifyExactMatch) {
        try {
          const enriched = await this.enrichSearchAlbum(current);
          this.searchResults[this.searchIndex] = enriched;
          url = enriched.spotifyUrl;
        } catch {
          // fallback to search URL
        }
      }
      const opened = openInSpotify(url);
      const where = opened.target === 'app' ? 'app do Spotify' : 'Spotify';
      this.showToast(`Abrindo "${current.title}" no ${where}...`, 'green', 2400);
    }
  }

  async handleResultsKey(key) {
    const items = this.getFilteredAlbums();

    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b' || key.name === 'backspace') {
      this.screen = 'menu';
      this.render();
      return;
    }
    if (key.name === 'up' && items.length > 0) {
      this.resultIndex = (this.resultIndex - 1 + items.length) % items.length;
      this.render();
      this.scheduleLoreForCurrent(false);
      return;
    }
    if (key.name === 'down' && items.length > 0) {
      this.resultIndex = (this.resultIndex + 1) % items.length;
      this.render();
      this.scheduleLoreForCurrent(false);
      return;
    }
    if (key.name === 'tab' && this.resultsMode === 'tudo') {
      const order = ['all', 'essenciais', 'lancamentos', 'lado-b'];
      const nextIdx = (order.indexOf(this.activeFilter) + 1) % order.length;
      this.activeFilter = order[nextIdx];
      this.resultIndex = 0;
      this.resultOffset = 0;
      this.render();
      this.scheduleLoreForCurrent(true);
      return;
    }
    if (key.char === 'r') {
      await this.openDiscovery(this.resultsMode, this.resultsOverrideArtists);
      return;
    }
    if (key.char === 't' && this.resultsMode === 'horizontes') {
      this.openTerritoryPicker();
      return;
    }

    const current = items[this.resultIndex];
    if (!current) return;

    if (key.char === 'i') {
      this.screen = 'detail';
      this.render();
      this.scheduleLoreForCurrent(true);
      return;
    }

    if (key.name === 'enter' || key.char === 'o') {
      const opened = openInSpotify(current.spotifyUrl);
      const where = opened.target === 'app' ? 'app do Spotify' : 'Spotify';
      this.showToast(`Abrindo "${current.title}" no ${where}...`, 'green', 2400);
      return;
    }

    if (key.char === 'v' || key.name === 'space') {
      this.openRatingScreen(current, 'results');
      return;
    }

    if (key.char === 'x') {
      this.toggleAlbumStatus(current, 'ignorado');
    }
  }

  toggleAlbumStatus(album, targetStatus) {
    const existing = this.historyMap[album.albumKey];
    if (existing?.status === targetStatus) {
      removeAlbumFromHistory(album.albumKey);
      delete this.historyMap[album.albumKey];
      const msg = targetStatus === 'ouvido'
        ? `Desmarcado: ${album.title}`
        : `Removido de ignorados: ${album.title}`;
      this.showToast(msg, 'amber', 2000);
    } else {
      markAlbumInHistory(album.albumKey, {
        title: album.title,
        artist: album.artist,
        year: album.year,
        status: targetStatus,
      });
      this.historyMap[album.albumKey] = {
        title: album.title,
        artist: album.artist,
        status: targetStatus,
      };
      const msg = targetStatus === 'ouvido'
        ? `Marcado como ouvido: ${album.title} (não repete mais)`
        : `Ignorado: ${album.title} (oculto nas próximas buscas)`;
      this.showToast(msg, targetStatus === 'ouvido' ? 'green' : 'amber', 2400);
    }
    this.render();
  }

  openRatingScreen(album, returnScreen = 'results') {
    if (!album) return;
    const key = album.albumKey || album.key;
    const existing = this.historyMap[key];
    this.rateAlbum = {
      albumKey: key,
      title: album.title,
      artist: album.artist,
      year: album.year || '',
      genres: album.genres || [],
      nbTracks: album.nbTracks || 0,
      duration: album.duration || 0,
      alreadyMarked: Boolean(existing),
    };
    this.rateScore = existing?.rating || 7;
    this.rateReturnScreen = returnScreen;
    this.screen = 'rate';
    this.render();
  }

  async handleRateKey(key) {
    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.name === 'backspace') {
      this.screen = this.rateReturnScreen;
      this.render();
      return;
    }
    if (key.name === 'left' || key.name === 'down' || key.char === 'h') {
      if (this.rateScore > 1) {
        this.rateScore--;
        this.render();
      }
      return;
    }
    if (key.name === 'right' || key.name === 'up' || key.char === 'l') {
      if (this.rateScore < 10) {
        this.rateScore++;
        this.render();
      }
      return;
    }
    if (key.name === 'char' && key.char >= '1' && key.char <= '9') {
      this.rateScore = Number(key.char);
      this.render();
      return;
    }
    if (key.char === '0') {
      this.rateScore = 10;
      this.render();
      return;
    }

    const album = this.rateAlbum;
    if (!album) return;

    if (key.char === 'u' && album.alreadyMarked) {
      removeAlbumFromHistory(album.albumKey);
      delete this.historyMap[album.albumKey];
      if (this.rateReturnScreen === 'history') {
        this.openHistory();
      } else {
        this.screen = this.rateReturnScreen;
        this.render();
      }
      this.showToast(`Desmarcado: ${album.title}`, 'amber', 2200);
      return;
    }

    if (key.char === 's') {
      markAlbumInHistory(album.albumKey, {
        title: album.title,
        artist: album.artist,
        year: album.year,
        status: 'ouvido',
      });
      this.historyMap[album.albumKey] = {
        title: album.title,
        artist: album.artist,
        year: album.year,
        status: 'ouvido',
      };
      if (this.rateReturnScreen === 'history') {
        this.openHistory();
      } else {
        this.screen = this.rateReturnScreen;
        this.render();
      }
      this.showToast(`Marcado como ouvido (sem nota): ${album.title}`, 'green', 2400);
      return;
    }

    if (key.name === 'enter') {
      const score = this.rateScore;
      const meta = getRatingMeta(score);
      markAlbumInHistory(album.albumKey, {
        title: album.title,
        artist: album.artist,
        year: album.year,
        status: 'ouvido',
        rating: score,
      });
      this.historyMap[album.albumKey] = {
        title: album.title,
        artist: album.artist,
        year: album.year,
        status: 'ouvido',
        rating: score,
      };

      if (this.rateReturnScreen === 'history') {
        this.openHistory();
      } else {
        this.screen = this.rateReturnScreen;
        this.render();
      }

      if (meta.impact === 'positive') {
        this.showToast(`${score}/10 (${meta.label}) — ${album.artist} entrou no seu perfil musical!`, 'green', 3200);
      } else if (meta.impact === 'negative') {
        this.showToast(`${score}/10 (${meta.label}) — Vamos evitar novos discos de ${album.artist}.`, 'amber', 3000);
      } else {
        this.showToast(`${score}/10 (${meta.label}) — Salvo no seu histórico como ouvido.`, 'cyan', 2600);
      }
    }
  }

  async handleDetailKey(key) {
    const items = this.getFilteredAlbums();
    const current = items[this.resultIndex];

    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b' || key.name === 'backspace' || key.char === 'i') {
      this.screen = 'results';
      this.render();
      return;
    }
    if (key.name === 'left' || key.name === 'up') {
      if (items.length > 0) {
        this.resultIndex = (this.resultIndex - 1 + items.length) % items.length;
        this.render();
        this.scheduleLoreForCurrent(true);
      }
      return;
    }
    if (key.name === 'right' || key.name === 'down') {
      if (items.length > 0) {
        this.resultIndex = (this.resultIndex + 1) % items.length;
        this.render();
        this.scheduleLoreForCurrent(true);
      }
      return;
    }
    if (!current) return;

    if (key.name === 'enter' || key.char === 'o') {
      const opened = openInSpotify(current.spotifyUrl);
      const where = opened.target === 'app' ? 'app do Spotify' : 'Spotify';
      this.showToast(`Abrindo "${current.title}" no ${where}...`, 'green', 2400);
      return;
    }
    if (key.char === 'v' || key.name === 'space') {
      this.openRatingScreen(current, 'detail');
      return;
    }
    if (key.char === 'x') {
      this.toggleAlbumStatus(current, 'ignorado');
    }
  }

  async handleArtistsKey(key) {
    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b' || key.name === 'backspace') {
      this.screen = 'menu';
      this.render();
      return;
    }
    if (key.char === 'p') {
      const idx = RANGES.indexOf(this.range);
      this.range = RANGES[(idx + 1) % RANGES.length];
      await this.openTopArtists();
      return;
    }
    if (this.topArtists.length === 0) return;

    if (key.name === 'up') {
      this.artistIndex = (this.artistIndex - 1 + this.topArtists.length) % this.topArtists.length;
      this.render();
      return;
    }
    if (key.name === 'down') {
      this.artistIndex = (this.artistIndex + 1) % this.topArtists.length;
      this.render();
      return;
    }
    const artist = this.topArtists[this.artistIndex];
    if (!artist) return;

    if (key.name === 'enter' || key.char === 'o') {
      const url = artist.spotifyUrl || `https://open.spotify.com/search/${encodeURIComponent(artist.name)}`;
      const opened = openInSpotify(url);
      const where = opened.target === 'app' ? 'app do Spotify' : 'Spotify';
      this.showToast(`Abrindo ${artist.name} no ${where}...`, 'green', 2200);
      return;
    }
    if (key.char === 'g') {
      await this.openDiscovery('tudo', artist.name);
    }
  }

  async handleHistoryKey(key) {
    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b') {
      this.screen = 'menu';
      this.render();
      return;
    }
    if (key.char === 'c' && this.historyEntries.length > 0) {
      saveHistory({ items: {} });
      this.historyMap = {};
      this.historyEntries = [];
      this.historyIndex = 0;
      this.render();
      this.showToast('Histórico limpo!', 'green', 2200);
      return;
    }
    if (this.historyEntries.length === 0) return;

    if (key.name === 'up') {
      this.historyIndex = (this.historyIndex - 1 + this.historyEntries.length) % this.historyEntries.length;
      this.render();
      return;
    }
    if (key.name === 'down') {
      this.historyIndex = (this.historyIndex + 1) % this.historyEntries.length;
      this.render();
      return;
    }
    const item = this.historyEntries[this.historyIndex];
    if (!item) return;

    if (key.name === 'enter' || key.char === 'o') {
      const q = encodeURIComponent(`${item.artist} ${item.title}`);
      const opened = openInSpotify(`https://open.spotify.com/search/${q}/albums`);
      const where = opened.target === 'app' ? 'app do Spotify' : 'Spotify';
      this.showToast(`Abrindo "${item.title}" no ${where}...`, 'green', 2200);
      return;
    }
    if (key.char === 'a' || key.char === 'v') {
      this.openRatingScreen(item, 'history');
      return;
    }
    if (key.char === 'x' || key.name === 'backspace') {
      removeAlbumFromHistory(item.key);
      this.openHistory();
      this.showToast(`Removido do histórico: ${item.title}`, 'amber', 2000);
    }
  }

  async handleAccountKey(key) {
    if (key.char === 'q') {
      this.exit();
      return;
    }
    if (key.name === 'escape' || key.char === 'b' || key.name === 'backspace') {
      this.screen = 'menu';
      this.render();
      return;
    }
    if (key.name === 'enter' || key.char === 'l') {
      await this.suspendForShellTask(() => this.runLoginFlow({}));
      return;
    }
    if (key.char === 'g' && this.runGeminiSetup) {
      await this.suspendForShellTask(() => this.runGeminiSetup());
      this.loreCache.clear();
      return;
    }
    if (key.char === 'c') {
      clearCache();
      this.loreCache.clear();
      this.render();
      this.showToast('Cache local limpo!', 'green', 2000);
    }
  }

  // --- Screen Rendering ---

  render() {
    if (!this.active) return;

    let lines = [];
    if (this.screen === 'menu') {
      lines = this.renderMenuScreen();
    } else if (this.screen === 'loading') {
      lines = this.renderLoadingScreen();
    } else if (this.screen === 'results') {
      lines = this.renderResultsScreen();
    } else if (this.screen === 'detail') {
      lines = this.renderDetailScreen();
    } else if (this.screen === 'rate') {
      lines = this.renderRateScreen();
    } else if (this.screen === 'search') {
      lines = this.renderSearchScreen();
    } else if (this.screen === 'territories') {
      lines = this.renderTerritoriesScreen();
    } else if (this.screen === 'artists') {
      lines = this.renderArtistsScreen();
    } else if (this.screen === 'history') {
      lines = this.renderHistoryScreen();
    } else if (this.screen === 'account') {
      lines = this.renderAccountScreen();
    }

    // Clip to terminal height and paint cleanly from top-left without flicker
    const maxLines = this.rows;
    const clipped = lines.slice(0, maxLines);
    const frame = '\x1b[H' + clipped.map((line) => `\r\x1b[2K${line}`).join('\n') + '\x1b[J';
    process.stdout.write(frame);
  }

  renderToastLine() {
    if (!this.toast) return '';
    const colorFn =
      this.toast.kind === 'red' ? c.red : this.toast.kind === 'amber' ? c.amber : this.toast.kind === 'cyan' ? c.cyan : c.green;
    const icon = this.toast.kind === 'red' ? '!' : '✓';
    return `  ${colorFn(`${icon} ${truncatePlain(this.toast.text, this.cols - 6)}`)}`;
  }

  renderMenuScreen() {
    const lines = ['', ...renderBrandBanner({ userLabel: this.userLabel, connected: this.connected }), ''];

    MENU_ITEMS.forEach((item, idx) => {
      const selected = idx === this.menuIndex;
      const num = `${idx + 1}.`;
      const nameCol = padRightPlain(item.label, 15);
      const descMax = Math.max(20, this.cols - 27);
      const desc = truncatePlain(item.desc, descMax);

      if (selected) {
        lines.push(`  ${c.cyan(`▸ ${num} ${nameCol}`)} ${c.cyan(desc)}`);
      } else {
        lines.push(`    ${c.dim(num)} ${c.white(nameCol)} ${c.dim(desc)}`);
      }
    });

    lines.push('');

    if (this.manualArtists) {
      lines.push(`  ${c.dim('Artistas manuais:')} ${c.white(truncatePlain(this.manualArtists, this.cols - 22))}`);
    } else {
      const histCount = Object.keys(loadHistory().items || {}).length;
      lines.push(
        `  ${c.dim('Período:')} ${c.white(RANGE_SHORT_LABELS[this.range])}   ` +
        `${c.dim('Lançamentos:')} ${c.white(`${this.days}d`)}   ` +
        `${c.dim('Marcados:')} ${c.white(String(histCount))}`
      );
    }

    lines.push('');
    lines.push(
      renderControlsBar([
        { key: '↑↓', label: 'Mover' },
        { key: 'Enter', label: 'Abrir' },
        { key: 'P', label: 'Período' },
        { key: 'D', label: 'Dias' },
        { key: 'L', label: 'Conta' },
        { key: 'Q', label: 'Sair' },
      ])
    );

    const toast = this.renderToastLine();
    if (toast) {
      lines.push('');
      lines.push(toast);
    }

    return lines;
  }

  renderLoadingScreen() {
    const lines = ['', ...renderBrandBanner({ userLabel: this.userLabel, connected: this.connected }), ''];
    const frame = c.green(MOLE_SPINNER_FRAMES[this.spinnerFrame]);
    lines.push(`  ${c.bold(this.loadingTitle)}`);
    lines.push('');
    lines.push(`  ${frame} ${c.white(truncatePlain(this.loadingMessage, this.cols - 6))}`);
    lines.push('');
    lines.push(renderControlsBar([{ key: 'Q', label: 'Cancelar' }]));
    return lines;
  }

  renderResultsScreen() {
    const items = this.getFilteredAlbums();
    const width = this.cols;
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));

    const activeTerr = this.territoryId ? getTerritoryById(this.territoryId) : null;
    const modeMeta = {
      tudo: { title: 'Tudo', accent: c.green },
      essenciais: { title: 'Essenciais', accent: c.green },
      lancamentos: { title: `Lançamentos (${this.days}d)`, accent: c.cyan },
      'lado-b': { title: 'Lado B · Fora da bolha', accent: c.amber },
      horizontes: {
        title: activeTerr ? `Horizontes · ${activeTerr.shortName}` : 'Horizontes · Opostos ao seu gosto',
        accent: c.magenta,
      },
    };
    const meta = modeMeta[this.resultsMode] || modeMeta.tudo;

    const lines = [''];
    lines.push(
      `  ${meta.accent('●')} ${c.bold(meta.title)}  ${c.dim('·')}  ${c.dim(truncatePlain(this.resultsSourceLabel, width - 30))}`
    );

    // Filter tabs when in `tudo` mode
    if (this.resultsMode === 'tudo') {
      const tabs = [
        { id: 'all', label: `Todos (${this.allAlbums.length})` },
        { id: 'essenciais', label: `Essenciais (${this.allAlbums.filter((a) => a.mode === 'essenciais').length})` },
        { id: 'lancamentos', label: `Lançamentos (${this.allAlbums.filter((a) => a.mode === 'lancamentos').length})` },
        { id: 'lado-b', label: `Lado B (${this.allAlbums.filter((a) => a.mode === 'lado-b').length})` },
      ];
      const renderedTabs = tabs
        .map((t) => (t.id === this.activeFilter ? c.cyan(`[${t.label}]`) : c.dim(` ${t.label} `)))
        .join(' ');
      lines.push(`  ${renderedTabs}`);
    } else if (this.resultsSeeds.length > 0) {
      const basePreview = truncatePlain(this.resultsSeeds.slice(0, 5).join(', '), width - 12);
      lines.push(`  ${c.dim('Base:')} ${c.dim(basePreview)}`);
    }

    lines.push(divider);

    if (items.length === 0) {
      lines.push('');
      lines.push(`  ${c.dim('Nenhum álbum encontrado com os filtros atuais.')}`);
      lines.push(`  ${c.dim('Dica: aperte Esc para voltar e testar outro período (P) ou janela de dias (D).')}`);
      lines.push('');
      lines.push(divider);
      lines.push(
        renderControlsBar([
          { key: 'R', label: 'Atualizar' },
          { key: 'Esc', label: 'Menu' },
          { key: 'Q', label: 'Sair' },
        ])
      );
      return lines;
    }

    // Reserve rows for header (4), details+lore card (9), footer/toast (4)
    const listHeight = Math.max(4, this.rows - 18);
    const win = computeScrollWindow(items.length, this.resultIndex, listHeight, this.resultOffset);
    this.resultOffset = win.offset;

    for (let i = win.start; i < win.end; i++) {
      const al = items[i];
      const selected = i === this.resultIndex;
      const status = this.historyMap[al.albumKey]?.status;

      const tagInfo =
        al.mode === 'essenciais'
          ? { text: 'ESS', color: c.green }
          : al.mode === 'lancamentos'
            ? { text: 'NEW', color: c.cyan }
            : al.mode === 'horizontes'
              ? { text: 'HOR', color: c.magenta }
              : { text: 'L-B', color: c.amber };

      const statusGlyph = status === 'ouvido' ? c.green('✓') : status === 'ignorado' ? c.amber('×') : ' ';
      const yearStr = al.year ? `(${al.year})` : '      ';
      const rightPart = `${yearStr}  ${tagInfo.text}`;
      const mainMax = Math.max(20, width - 21);
      const mainText = truncatePlain(`${al.title} — ${al.artist}`, mainMax);
      const paddedMain = padRightPlain(mainText, mainMax);

      if (selected) {
        lines.push(`  ${c.cyan('▸')}${statusGlyph} ${c.cyan(c.bold(paddedMain))}  ${c.dim(yearStr)}  ${tagInfo.color(tagInfo.text)}`);
      } else if (status === 'ignorado') {
        lines.push(`   ${statusGlyph} ${c.dim(paddedMain)}  ${c.dim(rightPart)}`);
      } else {
        lines.push(`   ${statusGlyph} ${c.white(paddedMain)}  ${c.dim(yearStr)}  ${tagInfo.color(tagInfo.text)}`);
      }
    }

    if (items.length > listHeight) {
      lines.push(`  ${c.dim(`Mostrando ${win.start + 1}–${win.end} de ${items.length}`)}`);
    } else {
      lines.push('');
    }

    // Selected album spotlight card
    const current = items[this.resultIndex];
    lines.push(divider);
    lines.push(...this.renderAlbumSpotlight(current, width));
    lines.push(divider);

    const controls = [
      { key: '↑↓', label: 'Navegar' },
      { key: 'Enter', label: 'Spotify' },
      { key: 'I', label: 'Ficha/Lore' },
      { key: 'V', label: 'Ouvido' },
      { key: 'X', label: 'Ignorar' },
    ];
    if (this.resultsMode === 'tudo') {
      controls.push({ key: 'Tab', label: 'Filtrar' });
    }
    if (this.resultsMode === 'horizontes') {
      controls.push({ key: 'T', label: 'Território' });
      controls.push({ key: 'R', label: 'Sortear' });
    } else {
      controls.push({ key: 'R', label: 'Refazer' });
    }
    controls.push({ key: 'Esc', label: 'Menu' });
    lines.push(renderControlsBar(controls));

    const toast = this.renderToastLine();
    if (toast) lines.push(toast);

    return lines;
  }

  formatReasonText(album, maxW) {
    if (album.mode === 'essenciais') {
      const seeds = (album.connectedSeeds || []).slice(0, 4).join(' + ');
      return album.overlapCount > 1
        ? `${c.green(`Conecta ${album.overlapCount} favoritos:`)} ${truncatePlain(seeds, maxW - 24)}`
        : `${c.green('Similar a:')} ${truncatePlain(seeds, maxW - 12)}`;
    }
    if (album.mode === 'lancamentos') {
      const when = `${formatDateBR(album.releaseDate)} (${formatRelativeDays(album.daysAgo)})`;
      if (album.origin === 'your_artist') {
        return `${c.magenta('SEU ARTISTA')} ${c.dim('·')} lançado em ${when}`;
      }
      if (album.origin === 'followed') {
        return `${c.magenta('VOCÊ SEGUE')} ${c.dim('·')} lançado em ${when}`;
      }
      const seeds = (album.connectedSeeds || []).slice(0, 3).join(' + ');
      return `${c.cyan('SIMILAR A')} ${truncatePlain(seeds, maxW - 32)} ${c.dim('·')} ${when}`;
    }
    if (album.mode === 'lado-b') {
      if (album.discoveryType === 'second_hop') {
        const bridges = (album.bridges || []).slice(0, 2).join(', ');
        const origins = (album.originSeeds || []).slice(0, 3).join(', ');
        return `${c.amber('2º GRAU')} ${truncatePlain(`via ${bridges} ← ${origins}`, maxW - 10)}`;
      }
      const origins = (album.originSeeds || []).slice(0, 3).join(' + ');
      return `${c.amber('JOIA RARA')} ${truncatePlain(`ligado a ${origins}`, maxW - 12)}`;
    }
    if (album.mode === 'horizontes') {
      const mood = album.territoryMood ? ` · ${album.territoryMood}` : '';
      return `${c.magenta('HORIZONTE')} ${truncatePlain(`${album.territoryName || ''}${mood}`, maxW - 12)}`;
    }
    return '';
  }

  renderAlbumSpotlight(album, width) {
    const out = [];
    const maxW = Math.max(36, width - 6);
    const yearStr = album.year ? ` (${album.year})` : '';
    const statusEntry = this.historyMap[album.albumKey];
    const status = statusEntry?.status;
    const ratingSuffix = statusEntry?.rating ? ` · ${statusEntry.rating}/10` : '';
    const statusBadge =
      status === 'ouvido'
        ? `  ${c.green(`[OUVIDO${ratingSuffix}]`)}`
        : status === 'ignorado'
          ? `  ${c.amber('[IGNORADO]')}`
          : '';

    out.push(`  ${c.bold(truncatePlain(`${album.title} — ${album.artist}${yearStr}`, maxW - 12))}${statusBadge}`);

    const metaParts = [];
    if (album.genres?.length > 0) metaParts.push(album.genres.slice(0, 2).join(' / '));
    if (album.nbTracks > 0) metaParts.push(`${album.nbTracks} faixas`);
    const dur = formatDuration(album.duration);
    if (dur) metaParts.push(dur);
    if (album.label) metaParts.push(album.label);
    if (album.mode === 'lado-b') {
      const f = formatFans(album.artistFans);
      if (f) metaParts.push(f);
    }
    out.push(`  ${c.dim(truncatePlain(metaParts.join(' · ') || 'Álbum de estúdio', maxW))}`);

    const reason = this.formatReasonText(album, maxW);
    if (reason) out.push(`  ${reason}`);

    // Album Lore preview (2-3 wrapped lines)
    const lore = this.loreCache.get(album.albumKey);
    const isLoadingLore = this.loreLoadingKeys.has(album.albumKey);
    if (lore?.text) {
      const loreLines = wrapText(lore.text, maxW, 3);
      loreLines.forEach((line, idx) => {
        if (idx === loreLines.length - 1 && lore.source) {
          const tag = ` [${lore.source}]`;
          const room = maxW - tag.length;
          const fitted = [...line].length > room ? truncatePlain(line, room) : line;
          out.push(`  ${c.italic(c.white(fitted))}${c.dim(tag)}`);
        } else {
          out.push(`  ${c.italic(c.white(line))}`);
        }
      });
    } else if (isLoadingLore) {
      out.push(`  ${c.dim('⠖ Buscando lore do disco...')}`);
    } else if (this.fetchAlbumLore) {
      out.push(`  ${c.dim('Aperte I para ver a ficha completa do disco.')}`);
    }

    // Highlights / Feats compact line
    const extraParts = [];
    if (album.topTracks?.length > 0) {
      extraParts.push(`Destaques: ${album.topTracks.slice(0, 3).join(' · ')}`);
    }
    if (album.featuredArtists?.length > 0) {
      extraParts.push(`Feats: ${album.featuredArtists.slice(0, 4).join(', ')}`);
    }
    if (extraParts.length > 0) {
      out.push(`  ${c.dim(truncatePlain(extraParts.join('  |  '), maxW))}`);
    }

    if (album.spotifyUrl) {
      out.push(`  ${c.dim(truncatePlain(album.spotifyUrl, maxW))}`);
    }
    return out;
  }

  renderDetailScreen() {
    const items = this.getFilteredAlbums();
    const album = items[this.resultIndex];
    const width = this.cols;
    const maxW = Math.max(36, width - 6);
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));

    if (!album) {
      return ['', `  ${c.dim('Nenhum álbum selecionado.')}`, '', renderControlsBar([{ key: 'Esc', label: 'Voltar' }])];
    }

    const statusEntry = this.historyMap[album.albumKey];
    const status = statusEntry?.status;
    const ratingSuffix = statusEntry?.rating ? ` · ${statusEntry.rating}/10` : '';
    const statusBadge =
      status === 'ouvido'
        ? `  ${c.green(`[OUVIDO${ratingSuffix}]`)}`
        : status === 'ignorado'
          ? `  ${c.amber('[IGNORADO]')}`
          : '';
    const yearStr = album.year ? ` (${album.year})` : '';

    const lines = [
      '',
      `  ${c.green('●')} ${c.bold('Ficha do disco')}  ${c.dim(`(${this.resultIndex + 1}/${items.length})`)}`,
      divider,
      '',
      `  ${c.bold(c.white(truncatePlain(`${album.title} — ${album.artist}${yearStr}`, maxW - 12)))}${statusBadge}`,
    ];

    const metaParts = [];
    if (album.genres?.length > 0) metaParts.push(album.genres.join(' / '));
    if (album.nbTracks > 0) metaParts.push(`${album.nbTracks} faixas`);
    const dur = formatDuration(album.duration);
    if (dur) metaParts.push(dur);
    if (album.label) metaParts.push(`Selo: ${album.label}`);
    lines.push(`  ${c.dim(truncatePlain(metaParts.join(' · ') || 'Álbum de estúdio', maxW))}`);
    lines.push('');

    // Full Lore section
    const lore = this.loreCache.get(album.albumKey);
    const isLoadingLore = this.loreLoadingKeys.has(album.albumKey);
    const sourceBadge = lore?.source ? `  ${c.dim(`[${lore.source}]`)}` : '';
    lines.push(`  ${c.green('◆')} ${c.bold('Sobre o projeto')}${sourceBadge}`);
    if (lore?.text) {
      for (const l of wrapText(lore.text, maxW, 8)) {
        lines.push(`  ${c.white(l)}`);
      }
    } else if (isLoadingLore) {
      lines.push(`  ${c.dim('⠖ Carregando lore do disco...')}`);
    } else {
      lines.push(`  ${c.dim('Sem resumo adicional disponível para este disco.')}`);
    }
    lines.push('');

    // Why recommended
    const reason = this.formatReasonText(album, maxW);
    if (reason) {
      lines.push(`  ${c.dim('Conexão com seu gosto:')} ${reason}`);
    }

    if (album.featuredArtists?.length > 0) {
      lines.push(`  ${c.dim('Participações (feats):')} ${c.white(truncatePlain(album.featuredArtists.join(', '), maxW - 24))}`);
    }

    if (album.topTracks?.length > 0) {
      lines.push(`  ${c.dim('Faixas para começar:')}   ${c.white(truncatePlain(album.topTracks.join(' · '), maxW - 24))}`);
    }

    if (album.spotifyUrl) {
      lines.push(`  ${c.dim('Spotify:')}               ${c.underline(truncatePlain(album.spotifyUrl, maxW - 24))}`);
    }

    lines.push('');
    lines.push(divider);
    lines.push(
      renderControlsBar([
        { key: 'Enter', label: 'Abrir no Spotify' },
        { key: 'V', label: 'Ouvido' },
        { key: 'X', label: 'Ignorar' },
        { key: '←→', label: 'Outro álbum' },
        { key: 'Esc', label: 'Voltar' },
      ])
    );

    const toast = this.renderToastLine();
    if (toast) lines.push(toast);

    return lines;
  }

  renderRateScreen() {
    const album = this.rateAlbum;
    const width = this.cols;
    const maxW = Math.max(40, width - 6);
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));

    if (!album) {
      return ['', `  ${c.dim('Nenhum álbum selecionado.')}`, '', renderControlsBar([{ key: 'Esc', label: 'Voltar' }])];
    }

    const score = this.rateScore;
    const meta = getRatingMeta(score);
    const accent = ratingColorFn(meta.color);

    const yearStr = album.year ? ` (${album.year})` : '';
    const metaParts = [];
    if (album.genres?.length > 0) metaParts.push(album.genres.slice(0, 2).join(' / '));
    if (album.nbTracks > 0) metaParts.push(`${album.nbTracks} faixas`);
    const dur = formatDuration(album.duration);
    if (dur) metaParts.push(dur);

    // Build 1..10 horizontal selector
    const numbersRow = [];
    for (let n = 1; n <= 10; n++) {
      const label = String(n).padStart(2, ' ');
      if (n === score) {
        numbersRow.push(accent(c.bold(`[ ${n} ]`)));
      } else if (n < score) {
        numbersRow.push(c.white(label));
      } else {
        numbersRow.push(c.dim(label));
      }
    }
    const leftArrow = score > 1 ? c.cyan('◂') : c.dim(' ');
    const rightArrow = score < 10 ? c.cyan('▸') : c.dim(' ');
    const scaleLine = `${leftArrow}   ${numbersRow.join('  ')}   ${rightArrow}`;

    // Dynamic 40-cell gauge bar
    const barWidth = Math.min(40, Math.max(20, Math.floor(maxW * 0.5)));
    const filled = Math.round((score / 10) * barWidth);
    const gaugeLine = accent('▓'.repeat(filled)) + c.dim('░'.repeat(barWidth - filled));

    // Impact badge
    const impactIcon =
      meta.impact === 'positive'
        ? c.green('● ENTRA NO SEU PERFIL MUSICAL')
        : meta.impact === 'negative'
          ? c.red('● SINAL NEGATIVO NAS RECOMENDAÇÕES')
          : c.cyan('● NEUTRO (APENAS NO HISTÓRICO)');

    const body = [
      centerLine(c.bold(c.white(truncatePlain(album.title, maxW - 4))), width),
      centerLine(`${c.white(truncatePlain(album.artist, maxW - 12))}${c.dim(yearStr)}`, width),
      metaParts.length > 0 ? centerLine(c.dim(truncatePlain(metaParts.join(' · '), maxW - 4)), width) : '',
      '',
      centerLine(c.dim('Qual nota esse disco merece?'), width),
      '',
      centerLine(scaleLine, width),
      centerLine(gaugeLine, width),
      '',
      centerLine(`${accent(c.bold(`${score} / 10`))}  ${c.dim('·')}  ${c.bold(c.white(meta.label))}`, width),
      centerLine(c.italic(c.dim(`"${truncatePlain(meta.quote, maxW - 6)}"`)), width),
      '',
      centerLine(impactIcon, width),
      centerLine(c.white(truncatePlain(meta.impactText.replace('desse artista', `de ${album.artist}`).replace('o artista', album.artist), maxW - 4)), width),
    ];

    // Center the reflective ritual vertically inside the terminal window
    const topBlankCount = Math.max(1, Math.floor((this.rows - body.length - 7) / 2));
    const lines = [
      '',
      `  ${accent('●')} ${c.bold('Avaliação do disco')}  ${c.dim('· pause e dê sua nota')}`,
      divider,
      ...Array(topBlankCount).fill(''),
      ...body,
    ];

    // Push footer cleanly near the bottom
    const bottomSpacer = Math.max(1, this.rows - lines.length - 3);
    lines.push(...Array(bottomSpacer).fill(''));
    lines.push(divider);

    const controls = [
      { key: '←→', label: 'Nota' },
      { key: '1-9/0', label: 'Atalho' },
      { key: 'Enter', label: 'Confirmar' },
      { key: 'S', label: 'Sem nota' },
    ];
    if (album.alreadyMarked) {
      controls.push({ key: 'U', label: 'Desmarcar' });
    }
    controls.push({ key: 'Esc', label: 'Cancelar' });
    lines.push(renderControlsBar(controls));

    return lines;
  }

  renderSearchScreen() {
    const width = this.cols;
    const maxW = Math.max(36, width - 6);
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));

    const isInput = this.searchFocus === 'input';
    const cursor = isInput ? c.green('█') : '';
    const promptPrefix = isInput ? c.green('▸ Buscar:') : c.dim('  Buscar:');
    const queryDisplay = this.searchQuery
      ? `${c.bold(c.white(truncatePlain(this.searchQuery, maxW - 16)))}${cursor}`
      : `${cursor}${c.dim(' Digite o nome do álbum ou artista (ex: Milo J 111)...')}`;

    const lines = [
      '',
      `  ${c.green('●')} ${c.bold('Buscar & Avaliar álbum')}  ${c.dim('· adicione discos que você ouviu ao seu perfil')}`,
      divider,
      `  ${promptPrefix} ${queryDisplay}`,
      divider,
    ];

    if (this.searchLoading) {
      lines.push('');
      lines.push(`  ${c.green('⠖')} ${c.white('Buscando no catálogo...')}`);
      lines.push('');
    } else if (this.searchResults.length === 0) {
      lines.push('');
      if (this.searchSearchedOnce) {
        lines.push(`  ${c.amber('Nenhum álbum encontrado para essa busca.')}`);
        lines.push(`  ${c.dim('Tente incluir o nome do artista ou um trecho do título.')}`);
      } else {
        lines.push(`  ${c.dim('Digite o nome de um álbum ou artista e aperte Enter para buscar.')}`);
        lines.push(`  ${c.dim('Depois, dê uma nota de 1 a 10: discos nota 7+ passam a influenciar suas recomendações!')}`);
      }
      lines.push('');
    } else {
      const listHeight = Math.max(5, this.rows - 11);
      const win = computeScrollWindow(this.searchResults.length, this.searchIndex, listHeight, this.searchOffset);
      this.searchOffset = win.offset;

      for (let i = win.start; i < win.end; i++) {
        const al = this.searchResults[i];
        const selected = !isInput && i === this.searchIndex;
        const hist = this.historyMap[al.albumKey];
        const meta = hist?.rating ? getRatingMeta(hist.rating) : null;
        const typeStr = al.recordType === 'ep' ? 'EP   ' : 'ÁLBUM';
        const tracksStr = al.nbTracks > 0 ? `${String(al.nbTracks).padStart(2, ' ')} fx` : '     ';
        const statusCol = hist?.rating
          ? ratingColorFn(meta.color)(`${String(hist.rating).padStart(2, ' ')}/10`)
          : hist?.status === 'ouvido'
            ? c.green('ouvido')
            : c.dim('      ');

        const mainMax = Math.max(20, width - 29);
        const mainText = truncatePlain(`${al.title} — ${al.artist}`, mainMax);
        const paddedMain = padRightPlain(mainText, mainMax);

        if (selected) {
          lines.push(`  ${c.cyan('▸')} ${c.cyan(c.bold(paddedMain))}  ${c.dim(tracksStr)}  ${c.dim(typeStr)}  ${statusCol}`);
        } else {
          lines.push(`    ${c.white(paddedMain)}  ${c.dim(tracksStr)}  ${c.dim(typeStr)}  ${statusCol}`);
        }
      }

      if (this.searchResults.length > listHeight) {
        lines.push(`  ${c.dim(`Mostrando ${win.start + 1}–${win.end} de ${this.searchResults.length}`)}`);
      } else {
        lines.push('');
      }
    }

    lines.push(divider);
    if (isInput) {
      lines.push(
        renderControlsBar([
          { key: 'Enter', label: 'Buscar' },
          ...(this.searchResults.length > 0 ? [{ key: '↓', label: 'Resultados' }] : []),
          { key: 'Esc', label: this.searchResults.length > 0 ? 'Resultados' : 'Menu' },
        ])
      );
    } else {
      lines.push(
        renderControlsBar([
          { key: '↑↓', label: 'Navegar' },
          { key: 'Enter', label: 'Avaliar (1–10)' },
          { key: 'O', label: 'Spotify' },
          { key: '/', label: 'Nova busca' },
          { key: 'Esc', label: 'Menu' },
        ])
      );
    }

    const toast = this.renderToastLine();
    if (toast) lines.push(toast);

    return lines;
  }

  renderTerritoriesScreen() {
    const width = this.cols;
    const maxW = Math.max(36, width - 6);
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));

    const entries = [
      {
        id: null,
        name: 'Opostos ao meu gosto (mix automático)',
        mood: 'detecta seus gêneros atuais e escolhe mundos totalmente diferentes',
        description: 'Mistura automática de territórios musicais fora do que você já costuma ouvir.',
      },
      ...TERRITORIES,
    ];

    const lines = [
      '',
      `  ${c.magenta('●')} ${c.bold('Escolher território / sensação')}  ${c.dim('· Horizontes')}`,
      divider,
    ];

    const listHeight = Math.max(6, this.rows - 12);
    const win = computeScrollWindow(entries.length, this.territoryIndex, listHeight, this.territoryOffset);
    this.territoryOffset = win.offset;

    for (let i = win.start; i < win.end; i++) {
      const item = entries[i];
      const selected = i === this.territoryIndex;
      const isActive = (item.id || null) === (this.territoryId || null);
      const activeDot = isActive ? c.magenta('●') : ' ';
      const nameCol = padRightPlain(truncatePlain(item.name, 38), 38);
      const moodCol = truncatePlain(item.mood, Math.max(12, width - 48));

      if (selected) {
        lines.push(`  ${c.cyan('▸')}${activeDot} ${c.cyan(c.bold(nameCol))}  ${c.dim(moodCol)}`);
      } else {
        lines.push(`   ${activeDot} ${c.white(nameCol)}  ${c.dim(moodCol)}`);
      }
    }

    const current = entries[this.territoryIndex];
    lines.push('');
    lines.push(divider);
    if (current) {
      lines.push(`  ${c.bold(truncatePlain(current.name, maxW))}`);
      for (const l of wrapText(current.description, maxW, 2)) {
        lines.push(`  ${c.dim(l)}`);
      }
    }
    lines.push(divider);
    lines.push(
      renderControlsBar([
        { key: '↑↓', label: 'Escolher' },
        { key: 'Enter', label: 'Explorar mundo' },
        { key: 'Esc', label: 'Voltar' },
      ])
    );

    return lines;
  }

  renderArtistsScreen() {
    const width = this.cols;
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));
    const lines = [
      '',
      `  ${c.green('●')} ${c.bold('Meus artistas no Spotify')}  ${c.dim('·')}  ${c.white(formatRangeLabel(this.range))}`,
      divider,
    ];

    const listHeight = Math.max(6, this.rows - 10);
    const win = computeScrollWindow(this.topArtists.length, this.artistIndex, listHeight, this.artistOffset);
    this.artistOffset = win.offset;

    for (let i = win.start; i < win.end; i++) {
      const artist = this.topArtists[i];
      const selected = i === this.artistIndex;
      const num = String(i + 1).padStart(2, '0');
      const namePart = padRightPlain(truncatePlain(artist.name, 30), 30);
      const genres = truncatePlain((artist.genres || []).slice(0, 3).join(', '), Math.max(10, width - 42));

      if (selected) {
        lines.push(`  ${c.cyan(`▸ ${num}  ${namePart}`)}  ${c.dim(genres)}`);
      } else {
        lines.push(`    ${c.dim(num)}  ${c.white(namePart)}  ${c.dim(genres)}`);
      }
    }

    lines.push('');
    lines.push(divider);
    lines.push(
      renderControlsBar([
        { key: '↑↓', label: 'Navegar' },
        { key: 'G', label: 'Garimpar só deste artista' },
        { key: 'Enter', label: 'Spotify' },
        { key: 'P', label: 'Período' },
        { key: 'Esc', label: 'Menu' },
      ])
    );

    const toast = this.renderToastLine();
    if (toast) lines.push(toast);

    return lines;
  }

  renderHistoryScreen() {
    const width = this.cols;
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, width - 4)));
    const lines = [
      '',
      `  ${c.green('●')} ${c.bold('Histórico de álbuns marcados')}  ${c.dim(`(${this.historyEntries.length})`)}`,
      divider,
    ];

    if (this.historyEntries.length === 0) {
      lines.push('');
      lines.push(`  ${c.dim('Nenhum álbum marcado ainda.')}`);
      lines.push(`  ${c.dim('Ao navegar pelos resultados, aperte V (ouvido) ou X (ignorar) para marcar.')}`);
      lines.push('');
    } else {
      const listHeight = Math.max(6, this.rows - 10);
      const win = computeScrollWindow(this.historyEntries.length, this.historyIndex, listHeight, this.historyOffset);
      this.historyOffset = win.offset;

      for (let i = win.start; i < win.end; i++) {
        const item = this.historyEntries[i];
        const selected = i === this.historyIndex;
        const meta = item.rating ? getRatingMeta(item.rating) : null;
        const ratingCol = item.rating
          ? ratingColorFn(meta.color)(`${String(item.rating).padStart(2, ' ')}/10`)
          : c.dim('  -- ');
        const profileTag =
          item.rating >= 7
            ? c.green('perfil  ')
            : item.rating && item.rating <= 4
              ? c.red('evitado ')
              : item.status === 'ignorado'
                ? c.amber('ignorado')
                : c.dim('ouvido  ');
        const labelMax = Math.max(20, width - 29);
        const label = truncatePlain(`${item.title} — ${item.artist}`, labelMax);
        const padded = padRightPlain(label, labelMax);

        if (selected) {
          lines.push(`  ${c.cyan('▸')} ${c.cyan(c.bold(padded))}  ${ratingCol}  ${profileTag}`);
        } else {
          lines.push(`    ${c.white(padded)}  ${ratingCol}  ${profileTag}`);
        }
      }
      lines.push('');
    }

    lines.push(divider);
    lines.push(
      renderControlsBar([
        { key: '↑↓', label: 'Navegar' },
        { key: 'A', label: 'Avaliar (1–10)' },
        { key: 'Enter', label: 'Spotify' },
        { key: 'X', label: 'Remover' },
        { key: 'C', label: 'Limpar tudo' },
        { key: 'Esc', label: 'Menu' },
      ])
    );

    const toast = this.renderToastLine();
    if (toast) lines.push(toast);

    return lines;
  }

  renderAccountScreen() {
    const cfg = loadConfig();
    const cache = new DiskCache();
    const histItems = loadHistory().items || {};
    const histCount = Object.keys(histItems).length;
    const feedback = extractProfileFeedback(histItems);
    const aiUsage = loadAiUsage();
    const avgTokens = aiUsage.calls > 0 ? Math.round(aiUsage.totalTokens / aiUsage.calls) : 0;
    const usageLine =
      aiUsage.calls > 0
        ? `${aiUsage.calls} discos · ${aiUsage.totalTokens.toLocaleString('pt-BR')} tokens (~${avgTokens}/disco)`
        : '0 chamadas registradas ainda';
    const profileLine = `${feedback.boostedSeeds.length} no perfil (nota ≥ 7) · ${feedback.dislikedArtists.length} evitados (nota ≤ 4)`;
    const daily = loadDailyImpressions();
    const seenToday = Object.keys(daily.albums).length;
    const divider = '  ' + c.dim('─'.repeat(Math.max(30, this.cols - 4)));

    const lines = [
      '',
      ...renderBrandBanner({ userLabel: this.userLabel, connected: this.connected }),
      '',
      `  ${c.bold('Conta e configurações')}`,
      divider,
      `  ${c.dim('Spotify:')}        ${this.connected ? c.green(`conectado como ${this.userLabel}`) : c.amber('desconectado')}`,
      `  ${c.dim('Client ID:')}      ${cfg.clientId ? `${cfg.clientId.slice(0, 10)}...` : c.dim('não configurado')}`,
      `  ${c.dim('Lore com IA:')}    ${cfg.geminiApiKey ? c.green('ativo (Gemini 3.5 Flash-Lite)') : c.dim('desativado (usando Wikipedia + Catálogo)')}`,
      `  ${c.dim('Consumo IA:')}     ${c.white(usageLine)}`,
      `  ${c.dim('Perfil garimpo:')} ${c.white(profileLine)}`,
      `  ${c.dim('Rotação hoje:')}   ${c.white(`${seenToday} discos vistos (máx. ${DEFAULT_MAX_DAILY_APPEARANCES}x/dia · reseta amanhã)`)}`,
      `  ${c.dim('Período atual:')}  ${c.white(formatRangeLabel(this.range))}`,
      `  ${c.dim('Lançamentos:')}    ${c.white(`últimos ${this.days} dias`)}`,
      `  ${c.dim('Cache local:')}    ${c.white(`${cache.size()} entradas (lores cacheadas por 30 dias)`)}`,
      `  ${c.dim('Histórico:')}      ${c.white(`${histCount} álbuns marcados`)}`,
      divider,
      renderControlsBar([
        { key: 'Enter', label: this.connected ? 'Reconectar Spotify' : 'Conectar Spotify' },
        { key: 'G', label: cfg.geminiApiKey ? 'Trocar/Remover Gemini IA' : 'Ativar Gemini IA' },
        { key: 'C', label: 'Limpar cache' },
        { key: 'Esc', label: 'Menu' },
      ]),
    ];

    const toast = this.renderToastLine();
    if (toast) {
      lines.push('');
      lines.push(toast);
    }

    return lines;
  }
}
