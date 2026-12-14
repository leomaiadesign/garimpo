import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { APP_NAME, APP_VERSION } from './version.js';
import {
  getConfigDir,
  loadConfig,
  saveConfig,
  loadTokens,
  clearTokens,
  DiskCache,
  clearCache,
  loadHistory,
  loadAiUsage,
  loadDailyImpressions,
  recordDailyImpressions,
  DEFAULT_MAX_DAILY_APPEARANCES,
  markAlbumInHistory,
  removeAlbumFromHistory,
  saveHistory,
  loadLastResults,
  saveLastResults,
} from './config.js';
import { SpotifyClient, loginWithPkce, getRedirectUri, openInSpotify } from './spotify.js';
import { DeezerClient } from './deezer.js';
import {
  buildTasteGraph,
  discoverEssenciais,
  discoverLancamentos,
  discoverLadoB,
} from './discovery.js';
import {
  c,
  Spinner,
  renderHeader,
  renderSection,
  renderFooter,
  formatRangeLabel,
} from './format.js';
import { GarimpoTui } from './tui.js';
import { getAlbumLore, testGeminiApiKey } from './lore.js';
import {
  TERRITORIES,
  getTerritoryById,
  inferUserGenresFromSeeds,
  discoverHorizontes,
} from './horizons.js';
import {
  clampRating,
  getRatingMeta,
  extractProfileFeedback,
  mergeRatedSeeds,
} from './profile.js';
import { normalizeText } from './filters.js';

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      const shortMap = {
        h: 'help',
        v: 'version',
        r: 'range',
        n: 'limit',
        d: 'days',
        a: 'artists',
        j: 'json',
        p: 'plain',
      };
      const key = shortMap[arg.slice(1)] || arg.slice(1);
      const next = argv[i + 1];
      const booleanShorts = new Set(['help', 'version', 'json', 'plain']);
      if (!booleanShorts.has(key) && next !== undefined && !next.startsWith('-')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

function parseIntFlag(val, fallback, min = 1, max = 1000) {
  if (val === undefined || val === true || val === false) return fallback;
  const n = Number.parseInt(String(val), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function shouldUseTui(flags) {
  return Boolean(
    process.stdin.isTTY &&
    process.stdout.isTTY &&
    !flags.json &&
    !flags.plain
  );
}

function printHelp() {
  console.log(`
${c.green('●')} ${c.bold(APP_NAME)} ${c.dim(`v${APP_VERSION}`)} — descubra novos álbuns a partir dos seus artistas do Spotify

${c.bold('Uso simples (interativo estilo mole.fit):')}
  garimpo       Abre a interface interativa (navegue com ↑↓, Enter abre no Spotify, V marca ouvido)

${c.bold('Atalhos diretos:')}
  ${c.green('tudo')}          Digest completo com os 3 modos (essenciais + lançamentos + lado B)
  ${c.green('essenciais')}    Álbuns essenciais de artistas parecidos (cruzando seus favoritos)
  ${c.cyan('lancamentos')}   Lançamentos recentes dos seus artistas e de artistas similares
  ${c.amber('lado-b')}        Descobertas menos óbvias / fora da bolha (2º grau + joias raras)
  ${c.magenta('horizontes')}    Gêneros opostos ao seu gosto — novos mundos e sensações
  ${c.white('avaliar')}       Busca qualquer álbum que você ouviu e abre a avaliação (1–10)

${c.bold('Conta e utilitários:')}
  login         Conecta sua conta do Spotify via OAuth 2.0 + PKCE (guiado)
  gemini        Configura (ou remove) chave opcional do Gemini IA para lore editorial
  logout        Remove os tokens salvos localmente
  status        Mostra conta conectada, cache e histórico de álbuns marcados
  top           Lista seus artistas mais ouvidos no Spotify
  abrir <n>     Abre o álbum #<n> do último resultado no Spotify
  marcar <n>    Marca o álbum #<n> como "ouvido" ou "ignorar" (ex: garimpo marcar 3 ouvido)
  historico     Lista álbuns já marcados (use "garimpo historico limpar" para zerar)
  cache limpar  Limpa o cache local do catálogo musical

${c.bold('Opções:')}
  -r, --range <short|medium|long|all>   Período dos top artistas do Spotify (padrão: medium)
  -n, --limit <N>                       Quantidade de álbuns por modo (padrão: 10; em "tudo": 5)
      --seeds <N>                       Quantos artistas base usar (padrão: 15)
  -d, --days <N>                        Janela em dias para "lancamentos" (padrão: 180)
  -a, --artists "A, B, C"               Usa lista manual de artistas (funciona sem login!)
      --territorio <id>                 Foca "horizontes" num território específico (veja --territorios)
      --territorios                     Lista todos os territórios sonoros disponíveis
  -p, --plain                           Imprime lista simples no terminal (sem tela interativa)
      --lore                            Inclui a lore de cada disco no modo --plain / --json
      --include-live                    Inclui álbuns ao vivo / acústicos
      --include-eps                     Inclui EPs além de álbuns completos
      --no-cache                        Ignora o cache local nesta execução
      --no-spotify-links                Pula busca de link direto no Spotify (mais rápido)
  -j, --json                            Saída estruturada em JSON
  -v, --version                         Mostra a versão
  -h, --help                            Mostra esta ajuda

${c.bold('Exemplos:')}
  garimpo
  garimpo login
  garimpo tudo --range all
  garimpo lancamentos --days 90
  garimpo lado-b --plain
  garimpo tudo --artists "Radiohead, Tim Bernardes, Tame Impala"
`);
}

async function cmdLogin(flags) {
  const config = loadConfig();
  const port = parseIntFlag(flags.port, config.redirectPort || 8888, 1024, 65535);
  const redirectUri = getRedirectUri(port);

  let clientId = typeof flags['client-id'] === 'string' ? flags['client-id'].trim() : '';
  if (!clientId && !flags.reset) {
    clientId = config.clientId || '';
  }

  console.log('');
  console.log(`${c.green('●')} ${c.bold('Conectar ao Spotify (OAuth 2.0 + PKCE)')}`);
  console.log('');

  if (!clientId) {
    console.log('Para usar sua conta do Spotify, você precisa criar um app pessoal gratuito (leva ~1 minuto):');
    console.log(`  1. Abra: ${c.underline('https://developer.spotify.com/dashboard')}`);
    console.log(`  2. Clique em ${c.bold('Create app')} (conta Spotify Premium necessária pelo Modo Dev do Spotify).`);
    console.log(`  3. Em ${c.bold('Redirect URIs')}, adicione exatamente:`);
    console.log(`     ${c.green(redirectUri)}`);
    console.log(`  4. Em ${c.bold('APIs used')}, marque ${c.bold('Web API')} e salve.`);
    console.log(`  5. Copie o ${c.bold('Client ID')} (não precisa do Client Secret!).`);
    console.log('');

    if (!process.stdin.isTTY) {
      throw new Error('Passe --client-id <SEU_CLIENT_ID> ou execute em um terminal interativo.');
    }

    const rl = readline.createInterface({ input, output });
    try {
      clientId = (await rl.question('Cole o seu Spotify Client ID: ')).trim();
    } finally {
      rl.close();
    }
  }

  if (!clientId || clientId.length < 16) {
    throw new Error('Client ID inválido. Verifique o valor copiado no Spotify Developer Dashboard.');
  }

  saveConfig({ clientId, redirectPort: port });

  const spinner = new Spinner(true);
  const tokens = await loginWithPkce({
    clientId,
    port,
    onAuthUrl: (url) => {
      console.log('Abrindo o navegador para autorizar o acesso somente-leitura...');
      console.log(`${c.dim('Se não abrir automaticamente, acesse:')}`);
      console.log(`${c.underline(url)}`);
      console.log('');
      spinner.start(`Aguardando confirmação em ${redirectUri}...`);
    },
  });

  spinner.update('Validando conexão com sua conta...');
  const spotify = new SpotifyClient({ tokens, clientId });
  let me = null;
  let topPreview = [];
  try {
    me = await spotify.getMe();
    topPreview = await spotify.getTopArtists({ range: 'medium', limit: 5 });
  } catch {
    // Tokens are already saved; Spotify occasionally returns transient 503 right after OAuth
  }
  spinner.stop();

  if (me) {
    console.log(`${c.green('✓')} Conectado como ${c.bold(me.display_name || me.id)}!`);
    if (topPreview.length > 0) {
      console.log(`  ${c.dim('Seus top artistas recentes:')} ${topPreview.map((a) => a.name).join(', ')}`);
    }
  } else {
    console.log(`${c.green('✓')} Autenticação concluída e salva!`);
    console.log(`  ${c.dim('O Spotify teve uma instabilidade momentânea ao ler seu perfil, mas sua sessão já foi gravada.')}`);
  }
  console.log('');
  console.log(`Agora é só rodar ${c.bold('garimpo')} para abrir a interface interativa!`);
  console.log('');
}

async function cmdLogout() {
  clearTokens();
  console.log(`${c.green('✓')} Tokens do Spotify removidos.`);
}

async function cmdGeminiSetup(flags = {}) {
  const cfg = loadConfig();
  console.log('');
  console.log(`${c.green('●')} ${c.bold('Lore com Gemini IA (opcional)')}`);
  console.log('');
  console.log('Com uma chave gratuita do Google AI Studio, o garimpo gera uma lore sob medida em');
  console.log('português (usando busca do Google) até para discos underground e recém-lançados.');
  console.log(`  1. Gere uma chave grátis em: ${c.underline('https://aistudio.google.com/apikey')}`);
  console.log('  2. Cole a chave abaixo (ou deixe em branco para desativar e usar Wikipedia + Catálogo).');
  console.log('');

  let key = typeof flags.key === 'string' ? flags.key.trim() : null;
  if (key === null) {
    if (!process.stdin.isTTY) {
      throw new Error('Passe --key <SUA_GEMINI_API_KEY> ou execute em um terminal interativo.');
    }
    const rl = readline.createInterface({ input, output });
    try {
      const hint = cfg.geminiApiKey ? ' (Enter para remover chave atual)' : ' (Enter para cancelar)';
      key = (await rl.question(`Cole sua GEMINI_API_KEY${hint}: `)).trim();
    } finally {
      rl.close();
    }
  }

  if (!key) {
    saveConfig({ geminiApiKey: null });
    console.log(`${c.amber('•')} Chave Gemini removida. O garimpo voltará a usar Wikipedia + Catálogo.`);
    console.log('');
    return;
  }

  saveConfig({ geminiApiKey: key });
  const spinner = new Spinner(true);
  spinner.start('Testando chave do Gemini IA...');
  const check = await testGeminiApiKey(key);
  spinner.stop();

  if (check.ok) {
    console.log(`${c.green('✓')} Chave Gemini validada e ativa (${check.model})! As próximas lores vão trazer significado, mensagem e atmosfera do disco em português.`);
  } else {
    console.log(`${c.amber('!')} Chave salva, mas o teste retornou erro (${check.error}). Verifique a chave/cota no Google AI Studio.`);
  }
  console.log('');
}

async function cmdStatus() {
  const config = loadConfig();
  const tokens = loadTokens();
  const cache = new DiskCache();
  const history = loadHistory();
  const historyCount = Object.keys(history.items).length;

  console.log('');
  console.log(`${c.green('●')} ${c.bold(APP_NAME)} ${c.dim(`v${APP_VERSION}`)}`);
  console.log(`  ${c.dim('Pasta de config:')} ${getConfigDir()}`);
  console.log(`  ${c.dim('Client ID:')}       ${config.clientId ? `${config.clientId.slice(0, 8)}...` : c.amber('não configurado')}`);

  if (tokens?.accessToken) {
    const spotify = new SpotifyClient({ tokens });
    try {
      const me = await spotify.getMe();
      console.log(`  ${c.dim('Spotify:')}         ${c.green('conectado')} como ${c.bold(me.display_name || me.id)}`);
    } catch (err) {
      console.log(`  ${c.dim('Spotify:')}         ${c.red('sessão inválida')} (${err.message})`);
    }
  } else {
    console.log(`  ${c.dim('Spotify:')}         ${c.amber('desconectado')} (rode "garimpo login")`);
  }

  const aiUsage = loadAiUsage();
  const avg = aiUsage.calls > 0 ? Math.round(aiUsage.totalTokens / aiUsage.calls) : 0;
  const feedback = extractProfileFeedback(history.items);
  const daily = loadDailyImpressions();
  const seenTodayCount = Object.keys(daily.albums).length;
  console.log(`  ${c.dim('Cache local:')}     ${cache.size()} entradas ativas`);
  console.log(`  ${c.dim('Lore com IA:')}     ${config.geminiApiKey ? c.green('ativo (Gemini 3.5 Flash-Lite)') : c.dim('Wikipedia + Catálogo (use "garimpo gemini" para ativar IA)')}`);
  if (aiUsage.calls > 0) {
    console.log(`  ${c.dim('Consumo IA:')}      ${aiUsage.calls} discos · ${aiUsage.totalTokens.toLocaleString('pt-BR')} tokens (~${avg}/disco)`);
  }
  console.log(`  ${c.dim('Rotação hoje:')}    ${seenTodayCount} discos vistos (máx. ${DEFAULT_MAX_DAILY_APPEARANCES}x/dia · reseta amanhã)`);
  console.log(`  ${c.dim('Álbuns marcados:')} ${historyCount}`);
  if (feedback.boostedSeeds.length > 0 || feedback.dislikedArtists.length > 0) {
    console.log(
      `  ${c.dim('Perfil garimpo:')}  ${c.green(`${feedback.boostedSeeds.length} no perfil (nota ≥ 7)`)} · ${c.amber(`${feedback.dislikedArtists.length} evitados (nota ≤ 4)`)}`
    );
  }
  console.log('');
}

async function cmdTopPlain(flags) {
  const range = normalizeRange(flags.range);
  const limit = parseIntFlag(flags.limit, 20, 1, 50);
  const spotify = new SpotifyClient();

  const spinner = new Spinner(!flags.json);
  spinner.start(`Buscando seus top artistas (${formatRangeLabel(range)})...`);
  const artists = await spotify.getTopArtists({ range, limit });
  spinner.stop();

  if (flags.json) {
    console.log(JSON.stringify({ range, artists }, null, 2));
    return;
  }

  console.log('');
  console.log(`${c.green('●')} ${c.bold('Seus top artistas no Spotify')} ${c.dim(`· ${formatRangeLabel(range)}`)}`);
  console.log('');
  artists.forEach((a, i) => {
    const num = String(i + 1).padStart(2, '0');
    const genres = a.genres?.length ? `  ${c.dim(a.genres.slice(0, 3).join(', '))}` : '';
    console.log(`  ${c.green(num)}  ${c.bold(a.name)}${genres}`);
  });
  console.log('');
}

function normalizeRange(val) {
  const v = String(val || 'medium').toLowerCase();
  if (['short', 'medium', 'long', 'all'].includes(v)) return v;
  return 'medium';
}

function parseManualArtists(artistsFlag) {
  return String(artistsFlag)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name, idx) => ({
      name,
      rank: idx + 1,
      weight: 1 / Math.sqrt(idx + 1),
    }));
}

/**
 * Shared discovery pipeline used by both the interactive TUI and static/JSON CLI output.
 */
export async function executeDiscovery({
  mode = 'tudo',
  range = 'medium',
  days = 180,
  limit = null,
  seedLimit = 15,
  artists = null,
  territoryId = null,
  includeLive = false,
  includeEps = false,
  noCache = false,
  noSpotifyLinks = false,
  onProgress = () => {},
}) {
  const cache = new DiskCache();
  const deezer = new DeezerClient({ cache, useCache: !noCache });
  const history = loadHistory();
  const excludedAlbumKeys = new Set(Object.keys(history.items));
  const { boostedSeeds, dislikedArtistNames } = extractProfileFeedback(history.items);
  const dailyImpressions = loadDailyImpressions();
  const maxDailyAppearances = DEFAULT_MAX_DAILY_APPEARANCES;

  let spotify = null;
  let seeds = [];
  let allKnownTopNames = [];
  let followedArtists = [];
  let spotifyGenres = [];
  let sourceLabel = '';
  let savedFilteredCount = excludedAlbumKeys.size;
  const isManualMode = typeof artists === 'string' && Boolean(artists.trim());

  if (isManualMode) {
    seeds = parseManualArtists(artists).slice(0, seedLimit);
    allKnownTopNames = seeds.map((s) => s.name);
    sourceLabel = seeds.length === 1 ? `Foco em ${seeds[0].name}` : 'Modo manual (--artists)';
    const maybeSpotify = new SpotifyClient({ cache });
    if (maybeSpotify.isAuthenticated()) spotify = maybeSpotify;
  } else {
    spotify = new SpotifyClient({ cache });
    if (mode !== 'horizontes' && !spotify.isAuthenticated()) {
      throw new Error(
        'Você ainda não conectou sua conta do Spotify.\n' +
        '  • Para conectar sua conta: garimpo login\n' +
        '  • Ou teste agora sem login: garimpo tudo --artists "Radiohead, Tim Bernardes, Tame Impala"'
      );
    }

    if (spotify.isAuthenticated()) {
      onProgress(`Lendo seus artistas mais ouvidos no Spotify (${formatRangeLabel(range)})...`);
      const [me, allTop, followed, savedKeys] = await Promise.all([
        spotify.getMe(),
        spotify.getTopArtists({ range, limit: 50 }),
        spotify.getFollowedArtists({ max: 60 }),
        spotify.getSavedAlbumKeys({ max: 400 }),
      ]);

      if (mode !== 'horizontes' && allTop.length === 0) {
        throw new Error('O Spotify não retornou top artistas nesse período. Tente --range long ou --artists "...".');
      }

      seeds = allTop.slice(0, seedLimit);
      allKnownTopNames = allTop.map((a) => a.name);
      followedArtists = followed;
      spotifyGenres = allTop.flatMap((a) => a.genres || []);
      for (const k of savedKeys) excludedAlbumKeys.add(k);
      savedFilteredCount = excludedAlbumKeys.size;

      // Merge user-rated favorite artists (rating >= 7) into the active musical profile
      const beforeCount = seeds.length;
      seeds = mergeRatedSeeds(seeds, boostedSeeds, 6);
      const extraRated = seeds.length - beforeCount;
      const ratedSuffix = extraRated > 0 ? ` · +${extraRated} do seu perfil` : '';
      sourceLabel = `${me.display_name || me.id} · ${formatRangeLabel(range)}${ratedSuffix}`;
    } else {
      sourceLabel = 'Exploração aberta de territórios';
    }
  }

  // Dedicated flow for "Horizontes" (opposite genres & emotional sonic worlds)
  if (mode === 'horizontes') {
    if (territoryId && !getTerritoryById(territoryId)) {
      const validIds = TERRITORIES.map((t) => t.id).join(', ');
      throw new Error(`Território desconhecido: "${territoryId}". Disponíveis: ${validIds}`);
    }

    const knownArtistNames = new Set(
      [
        ...allKnownTopNames,
        ...followedArtists.map((a) => a.name),
        ...boostedSeeds.map((a) => a.name),
        ...Array.from(dislikedArtistNames),
      ]
        .map(normalizeText)
        .filter(Boolean)
    );

    let userGenres = [...spotifyGenres];
    if (!territoryId && seeds.length > 0 && userGenres.length < 3) {
      onProgress('Analisando seu perfil musical para escolher mundos opostos...');
      const inferred = await inferUserGenresFromSeeds(seeds, deezer, 10);
      userGenres.push(...inferred);
    }

    const effectiveLimit = limit || 10;
    const resolveSpotifyLinks = !noSpotifyLinks;
    let res;
    try {
      res = await discoverHorizontes({
        userGenres,
        knownArtistNames,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances,
        territoryId,
        deezer,
        spotify,
        limit: effectiveLimit,
        includeLive,
        includeEps,
        resolveSpotifyLinks,
        onProgress,
      });
    } finally {
      cache.flush();
    }

    recordDailyImpressions(res.albums);

    const subtitle = res.activeTerritory
      ? `${res.activeTerritory.name} — ${res.activeTerritory.mood}`
      : 'mundos sonoros e sensações opostos ao que você costuma ouvir';

    const sections = [
      {
        key: 'horizontes',
        title: 'HORIZONTES',
        subtitle,
        colorFn: c.magenta,
        albums: res.albums,
      },
    ];

    return {
      sourceLabel,
      seeds: res.exploredTerritories.map((t) => t.shortName),
      savedFilteredCount,
      sections,
      flatAlbums: res.albums,
    };
  }

  onProgress('Construindo mapa musical dos seus gostos...');
  const graph = await buildTasteGraph({
    seeds,
    allKnownTopNames,
    followedArtists,
    dislikedArtistNames: isManualMode ? new Set() : dislikedArtistNames,
    deezer,
    onProgress,
  });

  if (graph.resolvedSeeds.length === 0) {
    throw new Error('Não foi possível encontrar nenhum dos artistas base no catálogo musical.');
  }

  const effectiveLimit = limit || (mode === 'tudo' ? 5 : 10);
  const resolveSpotifyLinks = !noSpotifyLinks;
  const sections = [];

  try {
    let essenciais = [];
    let lancamentos = [];
    let ladoB = [];

    if (mode === 'essenciais' || mode === 'tudo') {
      essenciais = await discoverEssenciais(graph, {
        deezer,
        spotify,
        limit: effectiveLimit,
        includeLive,
        includeEps,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances,
        resolveSpotifyLinks,
        onProgress,
      });
      sections.push({
        key: 'essenciais',
        title: 'ESSENCIAIS',
        subtitle: 'álbuns marcantes de artistas parecidos cruzando seus favoritos',
        colorFn: c.green,
        albums: essenciais,
      });
    }

    if (mode === 'lancamentos' || mode === 'tudo') {
      lancamentos = await discoverLancamentos(graph, {
        deezer,
        spotify,
        limit: effectiveLimit,
        days,
        includeLive,
        includeEps,
        excludedAlbumKeys,
        dailyImpressions,
        maxDailyAppearances,
        resolveSpotifyLinks,
        onProgress,
      });
      sections.push({
        key: 'lancamentos',
        title: 'LANÇAMENTOS RECENTES',
        subtitle: `últimos ${days} dias (seus artistas + similares)`,
        colorFn: c.cyan,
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

      ladoB = await discoverLadoB(graph, {
        deezer,
        spotify,
        limit: effectiveLimit,
        includeLive,
        includeEps,
        excludedAlbumKeys: extraExcludedAlbums,
        excludedArtistIds: extraExcludedArtists,
        dailyImpressions,
        maxDailyAppearances,
        resolveSpotifyLinks,
        onProgress,
      });
      sections.push({
        key: 'lado-b',
        title: 'LADO B · FORA DA BOLHA',
        subtitle: 'descobertas menos óbvias (2º grau + joias raras ligadas ao seu gosto)',
        colorFn: c.amber,
        albums: ladoB,
      });
    }
  } finally {
    cache.flush();
  }

  const flatAlbums = sections.flatMap((s) => s.albums);
  recordDailyImpressions(flatAlbums);

  return {
    sourceLabel,
    seeds: graph.resolvedSeeds.map((s) => s.name),
    savedFilteredCount,
    sections,
    flatAlbums,
  };
}

async function launchTui(initialMode, flags, extra = {}) {
  const sharedCache = new DiskCache();
  const spotify = new SpotifyClient({ cache: sharedCache });
  const deezer = new DeezerClient({ cache: sharedCache, useCache: !flags['no-cache'] });
  const range = normalizeRange(flags.range);
  const days = parseIntFlag(flags.days, 180, 7, 3650);
  const limit = flags.limit !== undefined ? parseIntFlag(flags.limit, 10, 1, 30) : null;
  const seedLimit = parseIntFlag(flags.seeds, 15, 1, 40);

  const tui = new GarimpoTui({
    spotify,
    initialMode,
    initialSearchQuery: extra.searchQuery || '',
    initialRange: range,
    initialDays: days,
    initialArtists: typeof flags.artists === 'string' ? flags.artists : null,
    initialTerritory: typeof (flags.territorio || flags.mundo) === 'string' ? (flags.territorio || flags.mundo) : null,
    initialLimit: limit,
    includeLive: Boolean(flags['include-live']),
    includeEps: Boolean(flags['include-eps']),
    noCache: Boolean(flags['no-cache']),
    noSpotifyLinks: Boolean(flags['no-spotify-links']),
    runDiscovery: (opts) => executeDiscovery({ ...opts, seedLimit }),
    fetchTopArtists: ({ range: r, limit: l }) => spotify.getTopArtists({ range: r, limit: l }),
    searchAlbums: async (query) => {
      const results = await deezer.searchAlbums(query, 20);
      sharedCache.flush();
      return results;
    },
    enrichSearchAlbum: async (al) => {
      const [details, spotifyLink] = await Promise.all([
        deezer.getAlbumDetails(al.deezerAlbumId),
        !flags['no-spotify-links'] && spotify.isAuthenticated()
          ? spotify.findAlbumUrl(al.artist, al.title)
          : Promise.resolve({ url: al.spotifyUrl, exact: Boolean(al.spotifyExactMatch) }),
      ]);
      sharedCache.flush();
      return {
        ...al,
        year: details?.release_date ? details.release_date.slice(0, 4) : al.year,
        duration: details?.duration || al.duration || 0,
        nbTracks: details?.nb_tracks || al.nbTracks || 0,
        genres: details?.genres || al.genres || [],
        label: details?.label || al.label || '',
        topTracks: details?.topTracks || al.topTracks || [],
        featuredArtists: details?.featuredArtists || al.featuredArtists || [],
        spotifyUrl: spotifyLink.url,
        spotifyExactMatch: spotifyLink.exact,
      };
    },
    fetchAlbumLore: (album) => {
      const cfg = loadConfig();
      return getAlbumLore(album, {
        cache: flags['no-cache'] ? null : sharedCache,
        geminiApiKey: cfg.geminiApiKey,
      });
    },
    runLoginFlow: (loginFlags) => cmdLogin(loginFlags),
    runGeminiSetup: () => cmdGeminiSetup({}),
  });

  await tui.start();
}

async function cmdDiscoverPlain(mode, flags) {
  const isJson = Boolean(flags.json);
  const spinner = new Spinner(!isJson);
  const range = normalizeRange(flags.range);
  const days = parseIntFlag(flags.days, 180, 7, 3650);
  const defaultLimit = mode === 'tudo' ? 5 : 10;
  const limit = parseIntFlag(flags.limit, defaultLimit, 1, 30);
  const seedLimit = parseIntFlag(flags.seeds, 15, 1, 40);

  let result;
  try {
    spinner.start('Preparando garimpo...');
    result = await executeDiscovery({
      mode,
      range,
      days,
      limit,
      seedLimit,
      artists: typeof flags.artists === 'string' ? flags.artists : null,
      territoryId: typeof (flags.territorio || flags.mundo) === 'string' ? (flags.territorio || flags.mundo) : null,
      includeLive: Boolean(flags['include-live']),
      includeEps: Boolean(flags['include-eps']),
      noCache: Boolean(flags['no-cache']),
      noSpotifyLinks: Boolean(flags['no-spotify-links']),
      onProgress: (msg) => spinner.update(msg),
    });

    if (flags.lore && result.flatAlbums.length > 0) {
      const cfg = loadConfig();
      const loreCache = flags['no-cache'] ? null : new DiskCache();
      let done = 0;
      spinner.update(`Buscando lore dos discos (0/${result.flatAlbums.length})...`);
      for (const al of result.flatAlbums) {
        al.lore = await getAlbumLore(al, { cache: loreCache, geminiApiKey: cfg.geminiApiKey });
        done++;
        spinner.update(`Buscando lore dos discos (${done}/${result.flatAlbums.length})...`);
      }
    }
  } finally {
    spinner.stop();
  }

  if (result.flatAlbums.length > 0) {
    saveLastResults(
      result.flatAlbums.map((al, idx) => ({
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

  if (isJson) {
    const payload = {
      version: APP_VERSION,
      source: result.sourceLabel,
      seeds: result.seeds,
      sections: Object.fromEntries(result.sections.map((s) => [s.key, s.albums])),
    };
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(
    renderHeader({
      sourceLabel: result.sourceLabel,
      seedNames: result.seeds,
      savedFilteredCount: result.savedFilteredCount,
    })
  );

  let cursor = 1;
  for (const section of result.sections) {
    console.log(
      renderSection({
        title: section.title,
        subtitle: section.subtitle,
        colorFn: section.colorFn,
        albums: section.albums,
        startIndex: cursor,
      })
    );
    cursor += section.albums.length;
  }

  console.log(renderFooter({ totalCount: result.flatAlbums.length }));
}

async function cmdAvaliarPlain(query, flags = {}) {
  const q = String(query || '').trim();
  if (!q) {
    throw new Error('Informe o álbum ou artista para buscar. Ex: garimpo avaliar "Milo J 111" --nota 10');
  }

  const cache = new DiskCache();
  const deezer = new DeezerClient({ cache, useCache: !flags['no-cache'] });
  const spinner = new Spinner(!flags.json);
  spinner.start(`Buscando "${q}"...`);
  const results = await deezer.searchAlbums(q, 10);
  cache.flush();
  spinner.stop();

  const rating = clampRating(flags.nota ?? flags.rating);

  if (rating && results.length > 0) {
    const top = results[0];
    const details = await deezer.getAlbumDetails(top.deezerAlbumId);
    cache.flush();
    const year = details?.release_date ? details.release_date.slice(0, 4) : '';
    markAlbumInHistory(top.albumKey, {
      title: top.title,
      artist: top.artist,
      year,
      status: 'ouvido',
      rating,
    });
    const meta = getRatingMeta(rating);
    if (flags.json) {
      console.log(JSON.stringify({ rated: { ...top, year, rating, impact: meta.impact } }, null, 2));
      return;
    }
    console.log(
      `${c.green('✓')} ${c.bold(top.title)} — ${top.artist}${year ? ` (${year})` : ''} avaliado com ${c.bold(`${rating}/10`)} (${meta.label})`
    );
    console.log(`  ${c.dim(meta.impactText)}`);
    return;
  }

  if (flags.json) {
    console.log(JSON.stringify({ query: q, results }, null, 2));
    return;
  }

  console.log('');
  console.log(`${c.green('●')} ${c.bold(`Resultados para "${q}"`)} ${c.dim(`(${results.length})`)}`);
  if (results.length === 0) {
    console.log(`  ${c.dim('Nenhum álbum encontrado.')}`);
    console.log('');
    return;
  }
  console.log('');
  results.forEach((al, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    console.log(`  ${c.cyan(num)}  ${c.bold(al.title)} — ${al.artist} ${c.dim(`(${al.nbTracks} faixas)`)}`);
  });
  console.log('');
  console.log(c.dim(`Para avaliar direto: garimpo avaliar "${q}" --nota 9  (ou rode sem --plain para usar a tela interativa)`));
  console.log('');
}

async function cmdAbrir(positionals) {
  const num = Number.parseInt(positionals[1], 10);
  const last = loadLastResults();
  if (!num || num < 1 || num > last.length) {
    throw new Error(
      last.length === 0
        ? 'Nenhum resultado recente encontrado. Rode primeiro: garimpo tudo'
        : `Número inválido. Escolha entre 1 e ${last.length}.`
    );
  }
  const item = last[num - 1];
  const opened = openInSpotify(item.spotifyUrl);
  const where = opened.target === 'app' ? 'app do Spotify' : 'navegador';
  console.log(`Abrindo no ${where}: ${c.bold(item.title)} — ${item.artist}`);
  console.log(c.dim(opened.uri || item.spotifyUrl));
}

async function cmdMarcar(positionals, flags = {}) {
  const num = Number.parseInt(positionals[1], 10);
  const statusRaw = (positionals[2] || 'ouvido').toLowerCase();
  const last = loadLastResults();

  if (!num || num < 1 || num > last.length) {
    throw new Error(
      last.length === 0
        ? 'Nenhum resultado recente encontrado. Rode primeiro: garimpo tudo'
        : `Número inválido. Use: garimpo marcar <1..${last.length}> [ouvido|ignorar|remover] [--nota 1..10]`
    );
  }

  const item = last[num - 1];
  if (statusRaw === 'remover' || statusRaw === 'desmarcar') {
    const removed = removeAlbumFromHistory(item.albumKey);
    console.log(
      removed
        ? `${c.green('✓')} Removido do histórico: ${c.bold(item.title)} — ${item.artist}`
        : 'Este álbum não estava marcado no histórico.'
    );
    return;
  }

  const ratingFromPos = /^\d+$/.test(statusRaw) ? clampRating(statusRaw) : null;
  const rating = clampRating(flags.nota ?? flags.rating) ?? ratingFromPos;
  const status = statusRaw === 'ignorar' || statusRaw === 'ignorado' ? 'ignorado' : 'ouvido';

  markAlbumInHistory(item.albumKey, {
    title: item.title,
    artist: item.artist,
    year: item.year,
    status,
    ...(rating ? { rating } : {}),
  });

  if (rating) {
    const meta = getRatingMeta(rating);
    console.log(
      `${c.green('✓')} ${c.bold(item.title)} — ${item.artist} avaliado com ${c.bold(`${rating}/10`)} (${meta.label})`
    );
    console.log(`  ${c.dim(meta.impactText)}`);
  } else {
    console.log(
      `${c.green('✓')} Marcado como ${c.bold(status)}: ${c.bold(item.title)} — ${item.artist} ${c.dim('(não aparecerá nas próximas buscas)')}`
    );
  }
}

async function cmdHistoricoPlain(positionals, flags) {
  if (positionals[1] === 'limpar' || flags.limpar) {
    saveHistory({ items: {} });
    console.log(`${c.green('✓')} Histórico de álbuns marcados limpo.`);
    return;
  }

  const history = loadHistory();
  const entries = Object.values(history.items).sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );

  if (flags.json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }

  console.log('');
  console.log(`${c.green('●')} ${c.bold('Álbuns marcados no histórico')} ${c.dim(`(${entries.length})`)}`);
  if (entries.length === 0) {
    console.log(`  ${c.dim('Nenhum álbum marcado ainda. Use "garimpo marcar <n> ouvido" após uma busca.')}`);
    console.log('');
    return;
  }
  console.log('');
  entries.forEach((item, idx) => {
    const ratingStr = item.rating ? ` ${c.white(`${String(item.rating).padStart(2, ' ')}/10`)}` : '';
    const badge = item.status === 'ignorado' ? c.amber('ignorado') : c.green('ouvido');
    console.log(`  ${c.dim(String(idx + 1).padStart(2, '0'))}  ${c.bold(item.title)} — ${item.artist}  [${badge}${ratingStr}]`);
  });
  console.log('');
}

async function cmdCache(positionals) {
  const action = (positionals[1] || 'status').toLowerCase();
  if (action === 'limpar' || action === 'clear') {
    const removed = clearCache();
    console.log(removed ? `${c.green('✓')} Cache local limpo.` : 'Cache já estava vazio.');
    return;
  }
  const cache = new DiskCache();
  console.log(`Cache local: ${cache.size()} entradas ativas. Para limpar: garimpo cache limpar`);
}

export async function run(argv = process.argv.slice(2)) {
  const { positionals, flags } = parseArgs(argv);

  if (flags.version) {
    console.log(`${APP_NAME} v${APP_VERSION}`);
    return;
  }

  if (flags.help) {
    printHelp();
    return;
  }

  if (flags.territorios) {
    console.log('');
    console.log(`${c.magenta('●')} ${c.bold('Territórios sonoros (Horizontes)')}`);
    console.log('');
    for (const t of TERRITORIES) {
      console.log(`  ${c.magenta(t.id.padEnd(18))} ${c.bold(t.name)}`);
      console.log(`  ${' '.repeat(18)} ${c.dim(t.mood)}`);
    }
    console.log('');
    console.log(c.dim('Use: garimpo horizontes --territorio <id>  (ou aperte T dentro de Horizontes)'));
    console.log('');
    return;
  }

  const cmd = (positionals[0] || '').toLowerCase();

  if (!cmd) {
    if (shouldUseTui(flags)) {
      await launchTui(flags.artists ? 'tudo' : null, flags);
    } else if (flags.artists || new SpotifyClient().isAuthenticated()) {
      await cmdDiscoverPlain('tudo', flags);
    } else {
      printHelp();
    }
    return;
  }

  switch (cmd) {
    case 'login':
    case 'setup':
    case 'auth':
      await cmdLogin(flags);
      break;
    case 'gemini':
    case 'ia':
      await cmdGeminiSetup(flags);
      break;
    case 'logout':
      await cmdLogout();
      break;
    case 'status':
      await cmdStatus();
      break;
    case 'top':
      if (shouldUseTui(flags)) {
        await launchTui('top', flags);
      } else {
        await cmdTopPlain(flags);
      }
      break;
    case 'tudo':
    case 't':
    case 'all':
    case 'discover':
      if (shouldUseTui(flags)) {
        await launchTui('tudo', flags);
      } else {
        await cmdDiscoverPlain('tudo', flags);
      }
      break;
    case 'essenciais':
    case 'e':
    case 'similar':
    case 'similares':
      if (shouldUseTui(flags)) {
        await launchTui('essenciais', flags);
      } else {
        await cmdDiscoverPlain('essenciais', flags);
      }
      break;
    case 'lancamentos':
    case 'lançamentos':
    case 'l':
    case 'novos':
    case 'releases':
      if (shouldUseTui(flags)) {
        await launchTui('lancamentos', flags);
      } else {
        await cmdDiscoverPlain('lancamentos', flags);
      }
      break;
    case 'lado-b':
    case 'ladob':
    case 'b':
    case 'bolha':
    case 'deep':
      if (shouldUseTui(flags)) {
        await launchTui('lado-b', flags);
      } else {
        await cmdDiscoverPlain('lado-b', flags);
      }
      break;
    case 'horizontes':
    case 'horizonte':
    case 'h':
    case 'opostos':
    case 'mundos':
    case 'explorar':
      if (shouldUseTui(flags)) {
        await launchTui('horizontes', flags);
      } else {
        await cmdDiscoverPlain('horizontes', flags);
      }
      break;
    case 'avaliar':
    case 'buscar':
    case 'search':
    case 'rate':
    case 'nota': {
      const searchQuery = positionals.slice(1).join(' ');
      if (shouldUseTui(flags) && !flags.nota && !flags.rating) {
        await launchTui('buscar', flags, { searchQuery });
      } else {
        await cmdAvaliarPlain(searchQuery, flags);
      }
      break;
    }
    case 'abrir':
    case 'open':
      await cmdAbrir(positionals);
      break;
    case 'marcar':
    case 'visto':
      await cmdMarcar(positionals, flags);
      break;
    case 'historico':
    case 'histórico':
    case 'vistos':
      if (positionals[1] === 'limpar' || flags.limpar || !shouldUseTui(flags)) {
        await cmdHistoricoPlain(positionals, flags);
      } else {
        await launchTui('historico', flags);
      }
      break;
    case 'cache':
      await cmdCache(positionals);
      break;
    case 'help':
      printHelp();
      break;
    default:
      throw new Error(`Comando desconhecido: "${cmd}". Use "garimpo --help" para ver os comandos disponíveis.`);
  }
}
