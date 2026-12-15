/**
 * Streaming-agnostic player resolution + OS/device detection for the garimpo web app.
 * 100% browser-safe and zero Node-only imports so unit tests can import directly.
 */

export function detectDevicePlatform(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0
) {
  const ua = String(userAgent || '');
  const touches = Number(maxTouchPoints || 0);

  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touches > 1)) {
    return { os: 'ios', isMobile: true, label: 'iPhone / iPad' };
  }
  if (/Android/i.test(ua)) {
    return { os: 'android', isMobile: true, label: 'Android' };
  }
  if (/Mac OS X|Macintosh/i.test(ua)) {
    return { os: 'macos', isMobile: false, label: 'Mac' };
  }
  if (/Windows|Win32|Win64/i.test(ua)) {
    return { os: 'windows', isMobile: false, label: 'Windows' };
  }
  if (/Linux|X11/i.test(ua)) {
    return { os: 'linux', isMobile: false, label: 'Linux' };
  }
  return { os: 'unknown', isMobile: false, label: 'Navegador' };
}

export function toSpotifyAppUri(url) {
  if (!url) return null;
  if (String(url).startsWith('spotify:')) return String(url);

  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith('spotify.com')) return null;

    const parts = parsed.pathname.split('/').filter(Boolean);
    const cleanParts = parts[0]?.startsWith('intl-') ? parts.slice(1) : parts;
    const [kind, value] = cleanParts;

    if (kind === 'album' && value) return `spotify:album:${value}`;
    if (kind === 'artist' && value) return `spotify:artist:${value}`;
    if (kind === 'track' && value) return `spotify:track:${value}`;
    if (kind === 'playlist' && value) return `spotify:playlist:${value}`;
    if (kind === 'search' && value) return `spotify:search:${value}`;
  } catch {
    return null;
  }
  return null;
}

function albumQueryText(album) {
  return `${album?.artist || ''} ${album?.title || ''}`.trim();
}

export const MUSIC_APPS = [
  {
    id: 'spotify',
    name: 'Spotify',
    supportsDesktopProtocol: true,
    note: 'Abre direto no app desktop (spotify:) ou no navegador.',
    buildWebUrl(album) {
      if (album?.spotifyUrl && String(album.spotifyUrl).includes('open.spotify.com')) {
        return album.spotifyUrl;
      }
      const q = encodeURIComponent(albumQueryText(album));
      return `https://open.spotify.com/search/${q}/albums`;
    },
    buildDesktopUri(album) {
      const webUrl = this.buildWebUrl(album);
      const converted = toSpotifyAppUri(webUrl);
      if (converted) return converted;
      return `spotify:search:${encodeURIComponent(albumQueryText(album))}`;
    },
  },
  {
    id: 'apple',
    name: 'Apple Music',
    supportsDesktopProtocol: true,
    note: 'Abre no app Música (Mac/iPhone/Windows) ou na web.',
    buildWebUrl(album) {
      return `https://music.apple.com/search?term=${encodeURIComponent(albumQueryText(album))}`;
    },
    buildDesktopUri(album) {
      return `music://music.apple.com/search?term=${encodeURIComponent(albumQueryText(album))}`;
    },
  },
  {
    id: 'youtube_music',
    name: 'YouTube Music',
    supportsDesktopProtocol: false,
    note: 'Abre a busca do álbum no YouTube Music no navegador.',
    buildWebUrl(album) {
      return `https://music.youtube.com/search?q=${encodeURIComponent(albumQueryText(album))}`;
    },
    buildDesktopUri() {
      return null;
    },
  },
  {
    id: 'deezer',
    name: 'Deezer',
    supportsDesktopProtocol: true,
    note: 'Vai direto para a página exata do disco no catálogo.',
    buildWebUrl(album) {
      if (album?.deezerAlbumId) {
        return `https://www.deezer.com/album/${album.deezerAlbumId}`;
      }
      return `https://www.deezer.com/search/${encodeURIComponent(albumQueryText(album))}`;
    },
    buildDesktopUri(album) {
      if (album?.deezerAlbumId) {
        return `deezer://www.deezer.com/album/${album.deezerAlbumId}`;
      }
      return `deezer://www.deezer.com/search/${encodeURIComponent(albumQueryText(album))}`;
    },
  },
  {
    id: 'tidal',
    name: 'TIDAL',
    supportsDesktopProtocol: true,
    note: 'Abre no app TIDAL instalado (desktop) ou na web.',
    buildWebUrl(album) {
      return `https://listen.tidal.com/search?q=${encodeURIComponent(albumQueryText(album))}`;
    },
    buildDesktopUri(album) {
      return `tidal://search?q=${encodeURIComponent(albumQueryText(album))}`;
    },
  },
  {
    id: 'amazon',
    name: 'Amazon Music',
    supportsDesktopProtocol: false,
    note: 'Abre a busca do álbum no Amazon Music no navegador.',
    buildWebUrl(album) {
      return `https://music.amazon.com/search/${encodeURIComponent(albumQueryText(album))}`;
    },
    buildDesktopUri() {
      return null;
    },
  },
];

export function getMusicAppById(id) {
  return MUSIC_APPS.find((a) => a.id === id) || null;
}

export function resolveAlbumListenTarget(
  album,
  { appId = 'spotify', preferLocalApp = true, device = detectDevicePlatform() } = {}
) {
  const app = getMusicAppById(appId) || MUSIC_APPS[0];
  const webUrl = app.buildWebUrl(album);

  // Mobile OS Universal Links / App Links hand off to installed apps automatically via HTTPS
  if (device?.isMobile) {
    return { url: webUrl, mode: 'web', app };
  }

  if (preferLocalApp && app.supportsDesktopProtocol) {
    const desktopUri = app.buildDesktopUri(album);
    if (desktopUri) {
      return { url: desktopUri, mode: 'app', app };
    }
  }

  return { url: webUrl, mode: 'web', app };
}

export function openAlbumInMusicApp(album, { appId = 'spotify', preferLocalApp = true } = {}) {
  if (!album) return null;
  const target = resolveAlbumListenTarget(album, {
    appId,
    preferLocalApp,
    device: detectDevicePlatform(),
  });
  if (target.mode === 'app') {
    window.location.href = target.url;
  } else {
    window.open(target.url, '_blank', 'noopener,noreferrer');
  }
  return target;
}
