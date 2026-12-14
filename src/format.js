import { APP_NAME, APP_VERSION } from './version.js';

const COLOR_ENABLED =
  process.env.NO_COLOR === undefined &&
  (process.env.FORCE_COLOR !== undefined || Boolean(process.stdout.isTTY));

function wrap(code, text) {
  if (!COLOR_ENABLED) return String(text);
  return `\x1b[${code}m${text}\x1b[0m`;
}

export const c = {
  bold: (t) => wrap('1', t),
  dim: (t) => wrap('90', t),
  italic: (t) => wrap('3', t),
  green: (t) => wrap('38;5;42', t),
  cyan: (t) => wrap('38;5;45', t),
  amber: (t) => wrap('38;5;214', t),
  magenta: (t) => wrap('38;5;177', t),
  red: (t) => wrap('38;5;203', t),
  white: (t) => wrap('97', t),
  underline: (t) => wrap('4', t),
};

export class Spinner {
  constructor(enabled = true) {
    this.enabled = enabled && Boolean(process.stderr.isTTY);
    this.frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    this.frameIdx = 0;
    this.text = '';
    this.timer = null;
  }

  start(text) {
    this.text = text;
    if (!this.enabled) return;
    if (this.timer) return;
    this.render();
    this.timer = setInterval(() => {
      this.frameIdx = (this.frameIdx + 1) % this.frames.length;
      this.render();
    }, 80);
  }

  update(text) {
    this.text = text;
    if (this.enabled && this.timer) this.render();
  }

  render() {
    const frame = COLOR_ENABLED ? `\x1b[38;5;42m${this.frames[this.frameIdx]}\x1b[0m` : this.frames[this.frameIdx];
    process.stderr.write(`\r\x1b[2K${frame} ${this.text}`);
  }

  stop(finalLine = null) {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.enabled) {
      process.stderr.write('\r\x1b[2K');
      if (finalLine) process.stderr.write(`${finalLine}\n`);
    }
  }
}

export function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return null;
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

export function formatFans(nbFan) {
  if (!nbFan || nbFan <= 0) return null;
  if (nbFan >= 1_000_000) return `${(nbFan / 1_000_000).toFixed(1).replace('.', ',')}M fãs`;
  if (nbFan >= 1_000) return `${(nbFan / 1_000).toFixed(1).replace('.', ',')}k fãs`;
  return `${nbFan} fãs`;
}

export function formatRelativeDays(daysAgo) {
  if (daysAgo === undefined || daysAgo === null || !Number.isFinite(daysAgo)) return '';
  if (daysAgo === 0) return 'hoje';
  if (daysAgo === 1) return 'ontem';
  if (daysAgo < 30) return `há ${daysAgo} dias`;
  const months = Math.floor(daysAgo / 30);
  return months === 1 ? 'há 1 mês' : `há ${months} meses`;
}

export function formatDateBR(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function formatRangeLabel(range) {
  const labels = {
    short: 'últimas 4 semanas',
    medium: 'últimos 6 meses',
    long: 'histórico geral',
    all: 'combinado (curto + médio + longo)',
  };
  return labels[range] || range;
}

export function renderHeader({ sourceLabel, seedNames = [], savedFilteredCount = 0 }) {
  const lines = [];
  const rule = c.dim('─'.repeat(66));
  lines.push('');
  lines.push(`${c.green('●')} ${c.bold(APP_NAME)} ${c.dim(`v${APP_VERSION}`)}  ${c.dim('·')}  ${c.white(sourceLabel)}`);
  if (seedNames.length > 0) {
    const preview = seedNames.slice(0, 6).join(', ');
    const extra = seedNames.length > 6 ? ` +${seedNames.length - 6}` : '';
    lines.push(`  ${c.dim('Base:')} ${preview}${c.dim(extra)}`);
  }
  if (savedFilteredCount > 0) {
    lines.push(`  ${c.dim(`Filtrando ${savedFilteredCount} álbuns já salvos/marcados`)}`);
  }
  lines.push(rule);
  return lines.join('\n');
}

function renderMetaLine(album) {
  const parts = [];
  if (album.genres?.length > 0) parts.push(album.genres.slice(0, 2).join(' / '));
  if (album.nbTracks > 0) parts.push(`${album.nbTracks} faixas`);
  const dur = formatDuration(album.duration);
  if (dur) parts.push(dur);
  if (album.recordType && album.recordType !== 'album') parts.push(album.recordType.toUpperCase());
  return parts.join(' · ');
}

function renderReasonLine(album) {
  if (album.mode === 'essenciais') {
    const seeds = (album.connectedSeeds || []).slice(0, 4).join(' + ');
    const badge =
      album.overlapCount > 1
        ? c.green(`Conecta ${album.overlapCount} favoritos:`)
        : c.green('Similar a:');
    return `${badge} ${seeds}`;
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
    return `${c.cyan('SIMILAR A')} ${seeds} ${c.dim('·')} ${when}`;
  }

  if (album.mode === 'lado-b') {
    const fanTag = formatFans(album.artistFans);
    const fanSuffix = fanTag ? c.dim(` (${fanTag})`) : '';
    if (album.discoveryType === 'second_hop') {
      const bridges = (album.bridges || []).slice(0, 2).join(', ');
      const origins = (album.originSeeds || []).slice(0, 3).join(', ');
      return `${c.amber('2º GRAU')} via ${bridges} ${c.dim('←')} ${origins}${fanSuffix}`;
    }
    const origins = (album.originSeeds || []).slice(0, 3).join(' + ');
    return `${c.amber('JOIA RARA')} ligado a ${origins}${fanSuffix}`;
  }

  if (album.mode === 'horizontes') {
    const mood = album.territoryMood ? ` ${c.dim('·')} ${album.territoryMood}` : '';
    const via = album.viaAnchor ? c.dim(` (via ${album.viaAnchor})`) : '';
    return `${c.magenta('HORIZONTE')} ${c.white(album.territoryName || '')}${mood}${via}`;
  }

  return '';
}

export function renderSection({ title, subtitle, colorFn, albums, startIndex = 1 }) {
  const lines = [];
  lines.push('');
  lines.push(`${colorFn('◆')} ${c.bold(title)}  ${c.dim(subtitle)}`);

  if (!albums || albums.length === 0) {
    lines.push(`  ${c.dim('Nenhum álbum encontrado com os filtros atuais. Tente aumentar --days ou --seeds.')}`);
    return lines.join('\n');
  }

  albums.forEach((album, i) => {
    const num = String(startIndex + i).padStart(2, '0');
    const yearStr = album.year ? ` ${c.dim(`(${album.year})`)}` : '';
    const meta = renderMetaLine(album);
    const reason = renderReasonLine(album);

    lines.push('');
    lines.push(`  ${colorFn(num)}  ${c.bold(album.title)} ${c.dim('—')} ${c.white(album.artist)}${yearStr}`);
    if (meta) {
      lines.push(`      ${c.dim(meta)}`);
    }
    if (reason) {
      lines.push(`      ${reason}`);
    }
    if (album.lore?.text) {
      const src = album.lore.source ? ` ${c.dim(`[${album.lore.source}]`)}` : '';
      lines.push(`      ${c.italic(album.lore.text)}${src}`);
    }
    if (album.topTracks?.length > 0 || album.featuredArtists?.length > 0) {
      const extras = [];
      if (album.topTracks?.length > 0) extras.push(`Destaques: ${album.topTracks.slice(0, 3).join(' · ')}`);
      if (album.featuredArtists?.length > 0) extras.push(`Feats: ${album.featuredArtists.slice(0, 4).join(', ')}`);
      lines.push(`      ${c.dim(extras.join('  |  '))}`);
    }
    if (album.spotifyUrl) {
      const label = album.spotifyExactMatch ? 'Spotify:' : 'Buscar no Spotify:';
      lines.push(`      ${c.dim(label)} ${c.underline(album.spotifyUrl)}`);
    }
  });

  return lines.join('\n');
}

export function renderFooter({ totalCount }) {
  const lines = [];
  lines.push('');
  lines.push(c.dim('─'.repeat(66)));
  if (totalCount > 0) {
    lines.push(
      `  ${c.dim('Dicas:')} ${c.white('garimpo abrir <n>')} para abrir no Spotify  ${c.dim('·')}  ${c.white('garimpo marcar <n> ouvido')} para não repetir`
    );
  }
  lines.push('');
  return lines.join('\n');
}
