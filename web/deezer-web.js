import { DeezerClient } from '../src/deezer.js';

const DEEZER_API_BASE = 'https://api.deezer.com';
let jsonpSeq = 0;

/**
 * Browser JSONP transport for Deezer public API (which lacks CORS headers).
 */
export function jsonp(url, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const cbName = `__garimpoDzCb_${Date.now()}_${++jsonpSeq}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      try {
        delete window[cbName];
      } catch {
        window[cbName] = undefined;
      }
      if (script.parentNode) script.parentNode.removeChild(script);
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Deezer JSONP timeout'));
    }, timeoutMs);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(data);
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Falha ao carregar dados do Deezer via JSONP'));
    };

    const sep = url.includes('?') ? '&' : '?';
    script.src = `${url}${sep}output=jsonp&callback=${cbName}`;
    script.async = true;
    document.head.appendChild(script);
  });
}

/**
 * Browser-compatible DeezerClient reusing all discovery/matching logic via JSONP.
 */
export class WebDeezerClient extends DeezerClient {
  constructor({ cache = null, useCache = true, concurrency = 3 } = {}) {
    super({ cache, useCache, concurrency });
  }

  async fetchJson(path, cacheKey, ttlMs, attempt = 0) {
    if (this.cache && cacheKey) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) return cached;
    }

    const result = await this.enqueue(async () => {
      const data = await jsonp(`${DEEZER_API_BASE}${path}`);
      if (data?.error?.code === 4 && attempt < 4) {
        const delay = 1000 * Math.pow(1.7, attempt);
        await new Promise((r) => setTimeout(r, delay));
        return null;
      }
      if (data?.error) {
        throw new Error(`Deezer API erro (${data.error.code}): ${data.error.message}`);
      }
      return data;
    });

    if (result === null) {
      return this.fetchJson(path, cacheKey, ttlMs, attempt + 1);
    }

    if (this.cache && cacheKey) {
      this.cache.set(cacheKey, result, ttlMs);
    }
    return result;
  }
}
