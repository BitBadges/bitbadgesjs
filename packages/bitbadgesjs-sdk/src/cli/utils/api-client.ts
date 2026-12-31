/**
 * HTTP client helper for BitBadges API requests.
 * Uses native fetch. Adds x-api-key header. Returns parsed JSON.
 */

import { assertNetworkAvailable } from '../../signing/types.js';
import {
  inferNetworkFromUrl,
  normalizeApiBaseUrl,
  normalizeApiRootUrl,
  stripTrailingSlashes,
} from '../../common/apiUrl.js';
import {
  type Network,
  extractSetCookies,
  pickSessionCookie,
  refreshSessionExpiry,
} from './auth-store.js';
import { getConfigApiKey, getConfigBaseUrl, loadConfig } from './config.js';
import { bbError, BBErrorCode } from './envelope.js';

export interface ApiRequestOptions {
  method: string;
  path: string;
  body?: any;
  apiKey?: string;
  baseUrl?: string;
  /** Optional Cookie header value (e.g. "bitbadges=s%3A..."). Set via `auth login`. */
  cookie?: string;
  /**
   * Pointer back to the stored session so the rolled Set-Cookie expiry
   * (express-session is `rolling: true`) gets persisted to auth.json.
   * Leave undefined for non-session calls or one-shot cookie attaches.
   */
  cookieRef?: { network: Network; address: string };
}

export { inferNetworkFromUrl, normalizeApiBaseUrl, normalizeApiRootUrl };

/**
 * Resolves the base URL for the API from flags/env/config/defaults.
 *
 * Always returns a normalized `/api/v0`-suffixed base URL (no trailing slash)
 * regardless of whether `--url`, `BITBADGES_API_URL`, or `config.url` was
 * given as a bare host or already included `/api/v0`.
 *
 * Priority:
 *  1. Explicit --url flag
 *  2. --network / --local / --testnet / --mainnet flags
 *  3. BITBADGES_API_URL environment variable
 *  4. Config file (network / url)
 *  5. Default production URL
 */
export function resolveBaseUrl(options?: {
  network?: 'mainnet' | 'testnet' | 'local';
  mainnet?: boolean;
  testnet?: boolean;
  local?: boolean;
  baseUrl?: string;
}): string {
  if (options?.baseUrl) return normalizeApiBaseUrl(options.baseUrl);
  if (options?.network === 'local' || (!options?.network && options?.local)) {
    return 'http://localhost:3001/api/v0';
  }
  if (options?.network === 'testnet' || (!options?.network && options?.testnet)) {
    // Fail fast if testnet is currently disabled. Override via env var.
    assertNetworkAvailable('testnet');
    return 'https://api-testnet.bitbadges.io/api/v0';
  }
  if (options?.network === 'mainnet' || options?.mainnet) {
    return 'https://api.bitbadges.io/api/v0';
  }
  if (process.env.BITBADGES_API_URL) return normalizeApiBaseUrl(process.env.BITBADGES_API_URL);
  const configUrl = getConfigBaseUrl();
  if (configUrl) return normalizeApiBaseUrl(configUrl);
  return 'https://api.bitbadges.io/api/v0';
}

export interface ResolveNetworkOptions {
  network?: Network;
  mainnet?: boolean;
  testnet?: boolean;
  local?: boolean;
  url?: string;
  baseUrl?: string;
}

/**
 * Single shared network resolver for CLI API-key isolation, session scoping,
 * keyless gating, and network-specific error hints.
 *
 * When `resolvedUrl` is passed (from `resolveBaseUrl()` or `getApiUrl()`),
 * canonical hosts in `resolvedUrl` win so credentials and hints never drift
 * from the actual destination URL. For custom/proxy URLs or when `resolvedUrl`
 * is omitted, precedence follows:
 *   1. Explicit `--url` / `baseUrl` (if canonical)
 *   2. Explicit network flag (or `BITBADGES_API_URL` first when `envUrlWinsOverFlags` is true)
 *   3. `BITBADGES_API_URL` (when not overridden by `--url`)
 *   4. `config.url` (when neither `--url` nor `BITBADGES_API_URL` is set)
 *   5. `config.network`
 *   6. `'mainnet'`
 */
export function resolveTargetNetwork(
  opts?: ResolveNetworkOptions,
  resolvedUrl?: string,
  behavior?: { envUrlWinsOverFlags?: boolean; localWinsOverTestnet?: boolean }
): Network {
  const fromResolved = inferNetworkFromUrl(resolvedUrl);
  if (fromResolved) return fromResolved;

  const explicitUrl = opts?.url ?? opts?.baseUrl;
  if (explicitUrl) {
    const explicitUrlNet = inferNetworkFromUrl(explicitUrl);
    if (explicitUrlNet) return explicitUrlNet;
  }

  const envUrl = !explicitUrl ? process.env.BITBADGES_API_URL : undefined;
  if (behavior?.envUrlWinsOverFlags && envUrl) {
    const envUrlNet = inferNetworkFromUrl(envUrl);
    if (envUrlNet) return envUrlNet;
  }

  if (opts?.network) return opts.network;
  if (behavior?.localWinsOverTestnet) {
    if (opts?.local) return 'local';
    if (opts?.testnet) return 'testnet';
  } else {
    if (opts?.testnet) return 'testnet';
    if (opts?.local) return 'local';
  }
  if (opts?.mainnet) return 'mainnet';

  if (!behavior?.envUrlWinsOverFlags && envUrl) {
    const envUrlNet = inferNetworkFromUrl(envUrl);
    if (envUrlNet) return envUrlNet;
  }

  const cfg = loadConfig();
  if (!explicitUrl && !envUrl) {
    const cfgUrlNet = inferNetworkFromUrl(cfg.url);
    if (cfgUrlNet) return cfgUrlNet;
  }
  return cfg.network ?? 'mainnet';
}

/**
 * Resolves the API key from flag, environment variable, or config file,
 * strictly isolated per network so mainnet keys are never sent to testnet or
 * local indexers.
 *
 * Priority per network:
 *  - mainnet (default): `--api-key` > `BITBADGES_API_KEY` > config `apiKey` (required)
 *  - testnet: `--api-key` > `BITBADGES_API_KEY_TESTNET` > config `apiKeyTestnet` (optional; keyless public reads allowed)
 *  - local: `--api-key` > `BITBADGES_API_KEY_LOCAL` > config `apiKeyLocal` (optional; keyless local requests allowed)
 */
export function resolveApiKey(
  explicit?: string,
  network?: 'mainnet' | 'testnet' | 'local'
): string | undefined {
  if (explicit) return explicit;

  const effectiveNetwork: 'mainnet' | 'testnet' | 'local' =
    network ?? resolveTargetNetwork();

  // Testnet: never fall back to mainnet BITBADGES_API_KEY or config.apiKey;
  // allow keyless requests when no testnet key is configured.
  if (effectiveNetwork === 'testnet') {
    if (process.env.BITBADGES_API_KEY_TESTNET) {
      return process.env.BITBADGES_API_KEY_TESTNET;
    }
    return getConfigApiKey('testnet');
  }

  // Local: never fall back to mainnet BITBADGES_API_KEY or config.apiKey;
  // allow keyless requests when no local key is configured.
  if (effectiveNetwork === 'local') {
    if (process.env.BITBADGES_API_KEY_LOCAL) {
      return process.env.BITBADGES_API_KEY_LOCAL;
    }
    return getConfigApiKey('local');
  }

  // Mainnet: BITBADGES_API_KEY > config apiKey; required.
  if (process.env.BITBADGES_API_KEY) return process.env.BITBADGES_API_KEY;

  const configKey = getConfigApiKey('mainnet');
  if (configKey) return configKey;

  throw bbError(
    BBErrorCode.MISSING_API_KEY,
    'No API key. Pass --api-key, run `bb settings set apiKey <key>`, or see `bb settings --help` for env-var alternatives.'
  );
}

/**
 * Makes an HTTP request to the BitBadges API and returns parsed JSON.
 */
export async function apiRequest(options: ApiRequestOptions): Promise<any> {
  const { method, path, body, apiKey, baseUrl, cookie, cookieRef } = options;

  const cleanBase = baseUrl ? stripTrailingSlashes(baseUrl) : '';
  const url = `${cleanBase}${path}`;

  const headers: Record<string, string> = {};
  if (apiKey) {
    headers['x-api-key'] = apiKey;
  }

  if (cookie) {
    headers['Cookie'] = cookie;
  }

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const fetchOptions: RequestInit = {
    method,
    headers,
  };

  if (body !== undefined) {
    fetchOptions.body = typeof body === 'string' ? body : JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(url, fetchOptions);
  } catch (err: any) {
    // Network-level failures (DNS, connection refused, TLS) all surface as
    // a single `TypeError: fetch failed` via undici with no context. Re-throw
    // with the resolved URL embedded + a targeted hint so agents can tell
    // apart "wrong URL" / "indexer down" / "firewall" without re-reading the
    // source.
    const msg = err?.cause?.code
      ? `${err.message} (${err.cause.code})`
      : err?.message || String(err);
    const wrapped = new Error(`Network error reaching ${url}: ${msg}`);
    (wrapped as any).hint =
      'Could not reach the indexer. Check: (1) the URL is correct (--url / --local / --testnet), (2) the indexer is running, (3) network/firewall.';
    throw wrapped;
  }

  // Indexer runs express-session with rolling: true — every authenticated
  // response carries a fresh Set-Cookie that resets Max-Age to 7d. Capture
  // it back to auth.json so the local expiresAt tracks reality. The SID
  // itself is stable across rolls; only the expiry advances.
  if (cookieRef) {
    try {
      const rolled = pickSessionCookie(extractSetCookies(response.headers));
      if (rolled) refreshSessionExpiry(cookieRef.network, cookieRef.address, rolled.expiresAt);
    } catch {
      /* best-effort — never let a roll-write failure poison the response */
    }
  }

  const text = await response.text();

  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    // If the response is not JSON, wrap it
    parsed = { raw: text, status: response.status };
  }

  if (!response.ok) {
    const errorMessage =
      parsed?.errorMessage || parsed?.error || `HTTP ${response.status}`;
    const err = new Error(`API error: ${errorMessage}`);
    (err as any).status = response.status;
    (err as any).response = parsed;
    if (response.status === 429 || response.status === 402) {
      const quota = classifyQuotaFailure(response.status, response.headers.get('retry-after'));
      (err as any).code = quota.code;
      (err as any).hint = quota.hint;
      if (quota.retryAfterSeconds !== undefined) (err as any).retryAfterSeconds = quota.retryAfterSeconds;
    }
    if (response.status === 401 || response.status === 403) {
      const auth = classifyAuthFailure(String(errorMessage), Boolean(cookie), {
        errorCode: typeof parsed?.errorCode === 'string' ? parsed.errorCode : undefined,
        baseUrl,
      });
      (err as any).code = auth.code;
      (err as any).hint = auth.hint;
    }
    if (response.status === 404 && /\/collection\//.test(path)) {
      // /collection/:id 404 is the most common indexer-lag symptom: a tx
      // committed on chain but the indexer hasn't surfaced the doc yet.
      // The catch-up window is usually <5s on local, <30s on mainnet/testnet.
      // (We don't know if the caller just deployed the collection vs.
      // looked up a never-existed ID, so we keep the hint conditional in
      // tone — "if you just deployed" rather than asserting lag.)
      (err as any).hint =
        'If this collection was just deployed, the indexer may not have caught up yet — retry in a few seconds. Otherwise the collection ID does not exist.';
    }
    throw err;
  }

  return parsed;
}

/**
 * Map an indexer 429 / 402 to an envelope code + next step so agents can tell
 * "wait and retry" (rate limited) from "retrying won't help" (out of credits)
 * without string-matching the body (BB-425, CLI surface).
 */
export function classifyQuotaFailure(
  status: number,
  retryAfter: string | null | undefined
): { code: string; hint: string; retryAfterSeconds?: number } {
  if (status === 429) {
    const secs = retryAfter !== null && retryAfter !== undefined && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : undefined;
    return {
      code: BBErrorCode.RATE_LIMITED,
      hint:
        secs !== undefined
          ? `Rate limited by the indexer (HTTP 429). Wait ${secs}s (Retry-After) and retry; avoid parallel bursts.`
          : 'Rate limited by the indexer (HTTP 429). Back off and retry; avoid parallel bursts.',
      ...(secs !== undefined ? { retryAfterSeconds: secs } : {})
    };
  }
  return {
    code: BBErrorCode.PAYMENT_REQUIRED,
    hint: 'The indexer answered HTTP 402: API credits are exhausted or the route needs payment. Retrying will not help; check credits at https://bitbadges.io/developer.'
  };
}

/**
 * Returns true when an indexer 401/403 error indicates a rejected API key
 * (covers both legacy `"Invalid API key"` and indexer-rs `"Invalid `x-api-key` header..."` /
 * `ERR_INVALID_API_KEY`).
 */
export function isInvalidApiKeyError(errorMessage: string, errorCode?: string): boolean {
  if (errorCode === 'ERR_INVALID_API_KEY') return true;
  if (/ERR_INVALID_API_KEY/i.test(errorMessage)) return true;
  return /invalid\s+(?:`?x-api-key`?(?:\s+header)?|api\s*key)/i.test(errorMessage);
}

/**
 * Returns true when an indexer 401/403 error indicates a missing API key.
 */
export function isMissingApiKeyError(errorMessage: string, errorCode?: string): boolean {
  if (errorCode === 'ERR_MISSING_API_KEY') return true;
  if (/ERR_MISSING_API_KEY/i.test(errorMessage)) return true;
  return (
    /only accessible with an api key/i.test(errorMessage) ||
    /missing\s+(?:`?x-api-key`?(?:\s+header)?|api\s*key)/i.test(errorMessage)
  );
}

/**
 * Map an indexer 401/403 to an envelope code + next step. The indexer uses
 * distinct messages/codes for "API key rejected", "no API key sent" and
 * "this route needs a signed-in session"; only the last one is fixed by
 * `bb auth login` (BB-423, BB-580). Unknown 401/403s keep the previous
 * session-oriented advice.
 */
export function classifyAuthFailure(
  errorMessage: string,
  hasCookie: boolean,
  opts?: { errorCode?: string; baseUrl?: string; network?: 'mainnet' | 'testnet' | 'local' }
): { code: string; hint: string } {
  const targetNetwork = opts?.network ?? inferNetworkFromUrl(opts?.baseUrl);

  if (isInvalidApiKeyError(errorMessage, opts?.errorCode)) {
    if (targetNetwork === 'testnet') {
      return {
        code: BBErrorCode.INVALID_API_KEY,
        hint:
          'The testnet indexer rejected the API key. Testnet needs a testnet key from https://testnet.bitbadges.io/developer (via --api-key, BITBADGES_API_KEY_TESTNET, or `bb settings set apiKeyTestnet <key>`), or unset it for keyless public reads.'
      };
    }
    if (targetNetwork === 'local') {
      return {
        code: BBErrorCode.INVALID_API_KEY,
        hint:
          'The local indexer rejected the API key. Check --api-key, BITBADGES_API_KEY_LOCAL, or `bb settings show` (keys are per network), or unset it for keyless local requests.'
      };
    }
    return {
      code: BBErrorCode.INVALID_API_KEY,
      hint:
        'The indexer rejected the API key. Check the key in BITBADGES_API_KEY / --api-key / `bb settings show` (keys are per network: mainnet, testnet and local are separate), or create one at https://bitbadges.io/developer.'
    };
  }
  if (isMissingApiKeyError(errorMessage, opts?.errorCode)) {
    if (targetNetwork === 'testnet') {
      return {
        code: BBErrorCode.MISSING_API_KEY,
        hint:
          'This route requires a testnet API key. Pass --api-key, set BITBADGES_API_KEY_TESTNET, or run `bb settings set apiKeyTestnet <key>` (create one at https://testnet.bitbadges.io/developer).'
      };
    }
    return {
      code: BBErrorCode.MISSING_API_KEY,
      hint: 'No API key reached the indexer. Pass --api-key, set BITBADGES_API_KEY, or run `bb settings set apiKey <key>`.'
    };
  }
  return {
    code: BBErrorCode.NOT_AUTHENTICATED,
    hint: hasCookie
      ? 'Session may be expired or scoped wrong — run `bb auth login` again.'
      : 'This route requires user-scoped auth — run `bb auth login`, then retry with `--with-session`.'
  };
}
