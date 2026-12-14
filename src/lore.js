import { normalizeText, stripEditionSuffixes } from './filters.js';
import { formatDuration } from './format.js';
import { recordAiUsage } from './config.js';

const WIKI_USER_AGENT = 'garimpo-cli/0.4.1 (personal music discovery CLI; Node.js)';
const LORE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_LORE_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

const ALBUM_CUES_RX = /\b(?:album|álbum|disco|mixtape|ep|lp|studio\s+album|álbum\s+de\s+estúdio|collaborative|colaborativo|lançado|released)\b/i;
const ARTIST_CUES_RX = /\b(?:singer|rapper|musician|band|duo|group|producer|songwriter|cantor|cantora|músico|musicista|banda|dupla|grupo|produtor|compositor|compositora|mc)\b/i;

// Simple serial queue for polite Wikimedia requests
let wikiQueue = Promise.resolve();
function enqueueWiki(fn) {
  const next = wikiQueue.then(fn, fn);
  wikiQueue = next.then(
    () => new Promise((r) => setTimeout(r, 120)),
    () => new Promise((r) => setTimeout(r, 120))
  );
  return next;
}

export function cleanWikipediaExtract(rawText, maxSentences = 3, maxChars = 420) {
  if (!rawText) return '';
  let text = String(rawText)
    // Strip phonetic pronunciations like (/ˈ.../; ...)
    .replace(/\s*\([^)]*(?:\/[^/]+\/|pronúncia|pronunciation|listen|audio)[^)]*\)/gi, '')
    .replace(/\s*,\s*,+/g, ',')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  // Split into sentences without breaking common abbreviations (St., Mr., feat., Dr., Pt.)
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) || [text];
  const picked = [];
  let total = 0;

  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (picked.length > 0 && total + trimmed.length + 1 > maxChars) break;
    picked.push(trimmed);
    total += trimmed.length + 1;
    if (picked.length >= maxSentences) break;
  }

  let out = picked.join(' ').trim();
  if (out.length > maxChars) {
    out = out.slice(0, maxChars - 1).replace(/\s+\S*$/, '') + '…';
  }
  return out;
}

function artistMentionedIn(artistName, text) {
  const normText = normalizeText(text);
  const normArtist = normalizeText(artistName);
  if (!normArtist || !normText) return false;
  if (normText.includes(normArtist)) return true;
  // Also accept matching significant tokens (>= 4 chars) for multi-word artist names
  const tokens = normArtist.split(' ').filter((t) => t.length >= 4);
  if (tokens.length >= 2) {
    return tokens.every((t) => normText.includes(t));
  }
  return false;
}

export function isMatchingAlbumPage(pageSummary, albumTitle, artistName) {
  if (!pageSummary?.extract || pageSummary.type === 'disambiguation') return false;
  const normPageTitle = normalizeText(
    String(pageSummary.title || '').replace(/\s*\([^)]*\)\s*$/, '')
  );
  const normAlbum = normalizeText(stripEditionSuffixes(albumTitle));
  if (!normAlbum || !normPageTitle) return false;

  const titleMatches =
    normPageTitle === normAlbum ||
    normPageTitle.includes(normAlbum) ||
    (normPageTitle.length >= 4 && normAlbum.includes(normPageTitle));
  if (!titleMatches) return false;

  const combined = `${pageSummary.description || ''} ${pageSummary.extract || ''}`;
  if (!ALBUM_CUES_RX.test(combined)) return false;
  if (!artistMentionedIn(artistName, combined)) return false;
  return true;
}

export function isMatchingArtistPage(pageSummary, artistName) {
  if (!pageSummary?.extract || pageSummary.type === 'disambiguation') return false;
  const normPageTitle = normalizeText(
    String(pageSummary.title || '').replace(/\s*\([^)]*\)\s*$/, '')
  );
  const normArtist = normalizeText(artistName);
  if (!normArtist || !normPageTitle) return false;

  const titleMatches =
    normPageTitle === normArtist ||
    normPageTitle.includes(normArtist) ||
    (normPageTitle.length >= 4 && normArtist.includes(normPageTitle));
  if (!titleMatches) return false;

  const combined = `${pageSummary.description || ''} ${pageSummary.extract || ''}`;
  return ARTIST_CUES_RX.test(combined);
}

async function wikiFetchJson(url) {
  return enqueueWiki(async () => {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': WIKI_USER_AGENT,
          Accept: 'application/json',
        },
      });
      if (!res.ok) return null;
      const text = await res.text();
      if (!text.startsWith('{')) return null;
      return JSON.parse(text);
    } catch {
      return null;
    }
  });
}

async function searchWikiTitles(lang, query, limit = 3) {
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&list=search` +
    `&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&format=json&utf8=1`;
  const data = await wikiFetchJson(url);
  return (data?.query?.search || []).map((item) => item.title).filter(Boolean);
}

async function fetchWikiSummary(lang, title) {
  const slug = encodeURIComponent(String(title).replace(/ /g, '_'));
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`;
  return wikiFetchJson(url);
}

async function lookupWikipediaAlbum(albumTitle, artistName) {
  const baseTitle = stripEditionSuffixes(albumTitle).replace(/[.!?]+$/, '').trim();
  const langs = [
    { lang: 'pt', suffix: 'álbum', label: 'Wikipedia PT' },
    { lang: 'en', suffix: 'album', label: 'Wikipedia EN' },
  ];

  for (const { lang, suffix, label } of langs) {
    // Try direct summary for "(album)" / exact title first, then search
    const directCandidates = [
      `${baseTitle} (${suffix})`,
      baseTitle,
    ];
    for (const candidate of directCandidates) {
      const summary = await fetchWikiSummary(lang, candidate);
      if (isMatchingAlbumPage(summary, baseTitle, artistName)) {
        return {
          text: cleanWikipediaExtract(summary.extract, 3, 440),
          source: label,
          lang,
          wikiUrl: summary.content_urls?.desktop?.page || null,
        };
      }
    }

    const hits = await searchWikiTitles(lang, `"${baseTitle}" "${artistName}" ${suffix}`, 3);
    for (const title of hits) {
      const summary = await fetchWikiSummary(lang, title);
      if (isMatchingAlbumPage(summary, baseTitle, artistName)) {
        return {
          text: cleanWikipediaExtract(summary.extract, 3, 440),
          source: label,
          lang,
          wikiUrl: summary.content_urls?.desktop?.page || null,
        };
      }
    }
  }

  return null;
}

async function lookupWikipediaArtist(artistName) {
  for (const { lang, label } of [
    { lang: 'pt', label: 'Wikipedia PT' },
    { lang: 'en', label: 'Wikipedia EN' },
  ]) {
    const direct = await fetchWikiSummary(lang, artistName);
    if (isMatchingArtistPage(direct, artistName)) {
      return {
        text: cleanWikipediaExtract(direct.extract, 1, 220),
        source: label,
        lang,
      };
    }
    const hits = await searchWikiTitles(lang, `"${artistName}"`, 2);
    for (const title of hits) {
      const summary = await fetchWikiSummary(lang, title);
      if (isMatchingArtistPage(summary, artistName)) {
        return {
          text: cleanWikipediaExtract(summary.extract, 1, 220),
          source: label,
          lang,
        };
      }
    }
  }
  return null;
}

/**
 * Extract plain text from a Gemini Interactions API response (supports `steps` and `outputs`).
 */
export function extractGeminiInteractionText(data) {
  if (!data || typeof data !== 'object') return '';
  const chunks = [];

  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part?.type === 'text' && part.text) chunks.push(part.text);
        }
      }
    }
  }

  if (chunks.length === 0 && Array.isArray(data.outputs)) {
    for (const out of data.outputs) {
      if (out?.type === 'text' && out.text) chunks.push(out.text);
    }
  }

  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

export async function testGeminiApiKey(apiKey) {
  if (!apiKey) return { ok: false, error: 'Chave vazia.' };
  let lastError = 'Falha desconhecida';

  for (const model of GEMINI_LORE_MODELS) {
    try {
      const res = await fetch(GEMINI_INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({ model, input: 'Responda apenas: OK' }),
      });
      if (res.ok) {
        return { ok: true, model };
      }
      const text = await res.text();
      let msg = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text);
        if (parsed?.error?.message) msg = `HTTP ${res.status}: ${parsed.error.message}`;
      } catch {
        // keep HTTP status
      }
      lastError = msg;
      if (res.status === 401 || res.status === 403) {
        return { ok: false, error: msg };
      }
    } catch (err) {
      lastError = err.message || String(err);
    }
  }
  return { ok: false, error: lastError };
}

async function fetchGeminiAlbumLore(album, apiKey, wikiContext = null) {
  if (!apiKey) return { lore: null, error: null };

  const facts = [
    `Álbum: "${album.title}"`,
    `Artista: ${album.artist}`,
    album.year ? `Ano de lançamento: ${album.year}` : null,
    album.genres?.length ? `Gênero: ${album.genres.join(', ')}` : null,
    album.label ? `Selo/Gravadora: ${album.label}` : null,
    album.featuredArtists?.length ? `Participações: ${album.featuredArtists.join(', ')}` : null,
    album.topTracks?.length ? `Faixas destaque: ${album.topTracks.join(', ')}` : null,
    album.mode === 'horizontes' && album.territoryName
      ? `Território musical (fora da bolha habitual do ouvinte): ${album.territoryName} — clima ${album.territoryMood}`
      : album.connectedSeeds?.length
        ? `Artistas favoritos do ouvinte conectados: ${album.connectedSeeds.join(', ')}`
        : album.originSeeds?.length
          ? `Artistas favoritos do ouvinte na origem: ${album.originSeeds.join(', ')}`
          : null,
    wikiContext?.text ? `Resumo factual de referência (Wikipedia): ${wikiContext.text}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const prompt =
    `Você é um curador musical escrevendo em português do Brasil.\n` +
    `Escreva a "lore" do álbum abaixo em um único parágrafo corrido (3 a 4 frases naturais e envolventes, entre 280 e 480 caracteres, SEM markdown, SEM asteriscos, SEM bullet points, SEM saudações ou gírias de abertura como "Cara," — vá direto ao ponto sobre o disco).\n` +
    `Foque no que ajuda a decidir qual disco ouvir primeiro:\n` +
    `1. Qual é o significado, o tema central e a mensagem que esse álbum passa (e o que ele representa na fase/carreira do artista ou na cena).\n` +
    `2. Qual é a atmosfera sonora e a sensação/emoção que ele desperta ao ouvir do começo ao fim.\n` +
    `3. Um motivo convidativo para dar o play.\n` +
    `Não invente fatos, datas ou histórias que não sejam reais; se for um disco muito recente ou pouco documentado, foque na estética, nas participações/faixas e no clima do projeto.\n\n` +
    facts;

  let lastStatus = null;
  for (const model of GEMINI_LORE_MODELS) {
    try {
      const res = await fetch(GEMINI_INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model,
          input: prompt,
        }),
      });

      if (!res.ok) {
        lastStatus = res.status;
        if (res.status === 401 || res.status === 403) {
          return { lore: null, error: `HTTP ${res.status}` };
        }
        continue;
      }

      const data = await res.json();
      const rawText = extractGeminiInteractionText(data)
        .replace(/[*_`#]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!rawText) continue;

      if (data.usage) {
        recordAiUsage(data.usage);
      }

      return {
        lore: {
          text: cleanWikipediaExtract(rawText, 5, 560),
          source: 'Gemini IA',
          model,
          tokens: data.usage?.total_tokens || 0,
          lang: 'pt',
        },
        error: null,
      };
    } catch {
      lastStatus = 'rede';
    }
  }

  return { lore: null, error: lastStatus ? `HTTP ${lastStatus}` : 'indisponível' };
}

/**
 * Synthesize a clean, factual Portuguese project profile from real catalog DNA
 * when no dedicated Wikipedia album page exists.
 */
export function buildCatalogFallbackLore(album, artistBio = null) {
  const parts = [];

  const genre = album.genres?.[0] || 'estúdio';
  const yearPart = album.year ? ` de ${album.year}` : '';
  const labelPart = album.label ? ` pela ${album.label}` : '';
  const dur = formatDuration(album.duration);
  const sizeParts = [
    album.nbTracks > 0 ? `${album.nbTracks} faixas` : null,
    dur,
  ].filter(Boolean);
  const sizeStr = sizeParts.length > 0 ? ` (${sizeParts.join(', ')})` : '';

  if (artistBio?.text) {
    parts.push(artistBio.text);
    parts.push(`"${album.title}" é um projeto de ${genre}${yearPart}${labelPart}${sizeStr}.`);
  } else {
    parts.push(
      `"${album.title}" é um projeto de ${genre} de ${album.artist}, lançado${yearPart ? ` em ${album.year}` : ''}${labelPart}${sizeStr}.`
    );
  }

  if (album.featuredArtists?.length > 0) {
    parts.push(`Traz participações de ${album.featuredArtists.slice(0, 4).join(', ')}.`);
  }

  if (album.mode === 'horizontes' && album.territoryName) {
    parts.push(`Parte do território ${album.territoryName} — clima ${album.territoryMood}.`);
  } else if (album.mode === 'lado-b' && album.bridges?.length > 0) {
    parts.push(`Descoberta fora da bolha conectada via ${album.bridges.slice(0, 2).join(' e ')}.`);
  } else if (album.connectedSeeds?.length > 1) {
    parts.push(`Cruza diretamente o som de ${album.connectedSeeds.slice(0, 3).join(', ')}.`);
  }

  return {
    text: parts.join(' '),
    source: artistBio ? `${artistBio.source} + Catálogo` : 'Perfil do disco',
    lang: 'pt',
  };
}

/**
 * Fetch or retrieve cached lore for an album.
 * Priority: Gemini IA (grounded with real Wikipedia + Deezer facts) -> Wikipedia Album -> Artist Wiki + Catalog DNA.
 * Fallbacks are NEVER cached under the `ai` cache key so transient AI errors recover automatically.
 */
export async function getAlbumLore(album, { cache = null, geminiApiKey = null } = {}) {
  const aiCacheKey = `lore:v2:ai:${album.albumKey}`;
  const freeCacheKey = `lore:v2:free:${album.albumKey}`;

  if (geminiApiKey && cache) {
    const cachedAi = cache.get(aiCacheKey);
    if (cachedAi) return cachedAi;
  }
  if (!geminiApiKey && cache) {
    const cachedFree = cache.get(freeCacheKey);
    if (cachedFree) return cachedFree;
  }

  // Fetch Wikipedia album page as grounding (cached separately)
  const wikiAlbumCacheKey = `lore:v2:wiki-album:${album.albumKey}`;
  let wikiAlbum = cache ? cache.get(wikiAlbumCacheKey) : undefined;
  if (wikiAlbum === undefined) {
    wikiAlbum = await lookupWikipediaAlbum(album.title, album.artist);
    if (cache) cache.set(wikiAlbumCacheKey, wikiAlbum, LORE_CACHE_TTL_MS);
  }

  if (geminiApiKey) {
    const { lore: aiLore, error: aiError } = await fetchGeminiAlbumLore(album, geminiApiKey, wikiAlbum);
    if (aiLore) {
      if (cache) {
        cache.set(aiCacheKey, aiLore, LORE_CACHE_TTL_MS);
        cache.flush();
      }
      return aiLore;
    }

    // AI failed transiently: return free fallback clearly labeled, WITHOUT polluting the AI cache
    const fallback = wikiAlbum || (await resolveFallbackWithArtist(album, cache));
    if (cache) cache.flush();
    return {
      ...fallback,
      source: `${fallback.source} · IA ${aiError || 'indisponível'}`,
    };
  }

  const freeLore = wikiAlbum || (await resolveFallbackWithArtist(album, cache));
  if (cache && freeLore) {
    cache.set(freeCacheKey, freeLore, LORE_CACHE_TTL_MS);
    cache.flush();
  }
  return freeLore;
}

async function resolveFallbackWithArtist(album, cache) {
  const artistCacheKey = `lore:v2:artist:${normalizeText(album.artist)}`;
  let artistBio = cache ? cache.get(artistCacheKey) : undefined;
  if (artistBio === undefined) {
    artistBio = await lookupWikipediaArtist(album.artist);
    if (cache) cache.set(artistCacheKey, artistBio, LORE_CACHE_TTL_MS);
  }
  return buildCatalogFallbackLore(album, artistBio);
}
