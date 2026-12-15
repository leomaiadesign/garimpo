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
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M7.5 10.2c3-.9 6.5-.6 9.2.9"/><path d="M8.3 13.1c2.4-.7 5.2-.4 7.4.8"/><path d="M9.1 15.8c1.8-.5 3.9-.3 5.5.6"/></svg>',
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
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17.5a2.5 2.5 0 1 1-2-2.45V7.2l11-2.2v10.55a2.5 2.5 0 1 1-2-2.45V8.6L9 10v7.5z"/></svg>',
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
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5.5"/><path d="M10.5 9.8 14.5 12l-4 2.2V9.8z" fill="currentColor" stroke="none"/></svg>',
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
    iconSvg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="14" width="3.5" height="4" rx="0.8"/><rect x="7.8" y="11" width="3.5" height="7" rx="0.8"/><rect x="12.6" y="8" width="3.5" height="10" rx="0.8"/><rect x="17.4" y="5" width="3.5" height="13" rx="0.8"/></svg>',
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
    iconSvg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 6.5 9.3 9.3 6.5 12.1 3.7 9.3 6.5 6.5Zm5.5 0 2.8 2.8-2.8 2.8-2.8-2.8L12 6.5Zm5.5 0 2.8 2.8-2.8 2.8-2.8-2.8 2.8-2.8ZM12 12l2.8 2.8L12 17.6l-2.8-2.8L12 12Z"/></svg>',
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
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 13V6.5l4-1v4.5"/><circle cx="10.2" cy="13" r="1.8"/><path d="M4.5 17.2c4.4 2.8 10.4 2.8 15 0"/><path d="M17.2 15.8l2.5 1.3-.9 2.6"/></svg>',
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
