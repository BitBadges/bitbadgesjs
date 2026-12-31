/**
 * Linear-time (ReDoS-safe) URL normalization helpers shared across
 * the browser-safe SDK (`BaseBitBadgesApi`), builder API client, and CLI.
 */

export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47 /* '/' */) {
    end--;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Returns the starting index of a trailing `/api/v<digits>` segment
 * (case-insensitive), or `-1` if absent. Implemented without regexes so
 * untrusted inputs cannot trigger polynomial backtracking.
 */
function findApiVersionSuffixStart(url: string): number {
  let i = url.length;
  while (i > 0) {
    const code = url.charCodeAt(i - 1);
    if (code >= 48 /* '0' */ && code <= 57 /* '9' */) {
      i--;
    } else {
      break;
    }
  }
  if (i === url.length || i < 6) return -1;
  return url.slice(i - 6, i).toLowerCase() === '/api/v' ? i - 6 : -1;
}

/**
 * Normalize an indexer root URL for callers that append `/api/v0/...` paths
 * themselves (e.g. `BaseBitBadgesApi`, `getApiUrl()`, `explain`, `check`,
 * `simulate`, `preview`, `doctor`).
 *
 * Strips surrounding whitespace, trailing slashes, and any trailing `/api/v<N>`
 * suffix so appending `/api/v0/...` never produces double slashes or
 * `/api/v0/api/v0/...`.
 */
export function normalizeApiRootUrl(rawUrl: string): string {
  const trimmed = stripTrailingSlashes(rawUrl.trim());
  if (!trimmed) return trimmed;
  const suffixStart = findApiVersionSuffixStart(trimmed);
  return suffixStart === -1 ? trimmed : trimmed.slice(0, suffixStart);
}

/**
 * Normalize an indexer API base URL so callers that append versionless routes
 * (e.g. `/collection/4`, `/account/:addr/balances`, `/swap/balances`) always
 * hit `<origin-or-prefix>/api/v0/...` without missing or doubling `/api/v0`.
 *
 * Accepts both bare host URLs (`https://api-testnet.bitbadges.io`, with or
 * without trailing slash) and already-suffixed URLs
 * (`https://api-testnet.bitbadges.io/api/v0`, with or without trailing slash).
 */
export function normalizeApiBaseUrl(rawUrl: string): string {
  const trimmed = stripTrailingSlashes(rawUrl.trim());
  if (!trimmed) return trimmed;
  return findApiVersionSuffixStart(trimmed) !== -1 ? trimmed : `${trimmed}/api/v0`;
}

export type ApiNetworkName = 'mainnet' | 'testnet' | 'local';

/**
 * Infer a canonical BitBadges network from a base/root API URL host so explicit
 * `--url`, `BITBADGES_API_URL`, or `config.url` overrides targeting mainnet,
 * testnet, or localhost get the same API-key isolation, session scoping, and
 * error hints as `--mainnet` / `--testnet` / `--local`.
 *
 * Returns `undefined` for custom/proxy hosts or unparseable URLs.
 */
export function inferNetworkFromUrl(url?: string): ApiNetworkName | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'api-testnet.bitbadges.io' || host === 'testnet.bitbadges.io') {
      return 'testnet';
    }
    if (host === 'api.bitbadges.io' || host === 'bitbadges.io') {
      if (/^\/testnet(\/|$)/i.test(parsed.pathname)) {
        return 'testnet';
      }
      return 'mainnet';
    }
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      return 'local';
    }
  } catch {
    return undefined;
  }
  return undefined;
}
