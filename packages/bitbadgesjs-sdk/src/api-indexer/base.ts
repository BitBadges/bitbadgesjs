import type { CustomType } from '@/common/base.js';
import { CustomTypeClass } from '@/common/base.js';
import { normalizeApiRootUrl } from '@/common/apiUrl.js';
import { attachScopedApiKey, redactErrorHeaders } from '@/common/axiosApiKey.js';
import { BigIntify } from '@/common/string-numbers.js';
import type { NumberType } from '@/common/string-numbers.js';
import type { ChainProtocolVersion, PendingUpgradeInfo, ProtocolVersionStatusInput } from '@/core/protocolVersion.js';
import {
  DEFAULT_CHAIN_PROTOCOL_VERSION,
  extractProtocolVersionFromStatus,
  parsePendingUpgradeInfo
} from '@/core/protocolVersion.js';
import type { CollectionId } from '@/interfaces/types/core.js';

import axios from 'axios';

export { redactErrorHeaders };

/**
 * @category Indexer
 */
export interface Doc {
  /** A unique stringified document ID */
  _docId: string;

  /** A unique document ID (Mongo DB ObjectID) */
  _id?: string;
}

/**
 * If an error occurs, the response will be an ErrorResponse.
 *
 * 400 - Bad Request (e.g. invalid request body)
 * 401 - Unauthorized
 * 402 - Out of API credits
 * 404 - Not found
 * 429 - Rate limited
 * 500 - Internal Server Error
 *
 * The SDK rejects with this object and attaches the HTTP status as non-enumerable
 * `httpStatus` (and `status`, unless the body already has one), plus `retryAfter`
 * (seconds) when the server sends a Retry-After header, so callers can branch with
 * `if (e.httpStatus === 402)` without string-matching `errorMessage`.
 *
 * @category API Requests / Responses
 */
export interface ErrorResponse {
  /**
   * Serialized error object for debugging purposes. Technical users can use this to debug issues.
   */
  error?: string;
  /**
   * UX-friendly error message that can be displayed to the user. Always present if error.
   */
  errorMessage: string;
  /**
   * Authentication error. Present if the user is not authenticated.
   */
  unauthorized?: boolean;
  /**
   * HTTP status code of the failed request (attached by the SDK, non-enumerable).
   */
  httpStatus?: number;
  /**
   * Seconds from the Retry-After response header, when present (attached by the SDK, non-enumerable).
   */
  retryAfter?: number;
}

function defineHidden(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, enumerable: false, configurable: true, writable: true });
}

function parseRetryAfter(headers: any): number | undefined {
  const raw = typeof headers?.get === 'function' ? headers.get('retry-after') : headers?.['retry-after'];
  if (raw == null || raw === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(String(raw));
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/**
 * Default HTTP timeout (in milliseconds) applied to the SDK's axios client
 * so stalled network sockets cannot hang indefinitely. Callers can override
 * this via `iBitBadgesApi.timeout` (or pass `0` to disable).
 *
 * @category API
 */
export const DEFAULT_API_TIMEOUT_MS = 30_000;

/**
 * @category Interfaces
 */
export interface iBitBadgesApi<T extends NumberType = bigint> {
  apiUrl?: string;
  apiKey?: string;
  /**
   * Converter for numeric fields returned by the API (e.g. `BigIntify`, `Stringify`, `Numberify`).
   * Defaults to `BigIntify` when omitted.
   */
  convertFunction?: (num: NumberType) => T;
  appendedHeaders?: Record<string, string>;
  /**
   * Default HTTP request timeout in milliseconds for the underlying axios client.
   * Defaults to {@link DEFAULT_API_TIMEOUT_MS} (30,000 ms). Pass `0` to disable.
   */
  timeout?: number;
  /**
   * Controls whether `BitBadgesAPI.getStatus()` also updates the SDK's
   * module-global default chain protocol version (`getDefaultChainProtocolVersion()`).
   *
   * Every `BitBadgesAPI` instance always tracks `api.detectedProtocolVersion`
   * and `api.pendingUpgrade` locally (isolated per instance, safe for SSR and
   * concurrent mainnet/testnet clients).
   *
   * Global auto-sync is strictly **opt-in**:
   * - `false` or `undefined` (default): never mutates module-global state;
   *   read `api.detectedProtocolVersion` or call
   *   `detectAndSyncChainProtocolVersion(api)` / `syncProtocolVersionFromStatus(res)` explicitly.
   * - `true`: syncs the module-global default on in-sync BitBadges `getStatus()`
   *   responses (while still honoring explicit `setDefaultChainProtocolVersion(...)`
   *   pins, monotonic upgrade protection, and `outOfSync` guards).
   */
  autoSyncProtocolVersion?: boolean;
}

function urlPath(url: unknown, baseURL?: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    return new URL(url, typeof baseURL === 'string' ? baseURL : 'http://localhost').pathname;
  } catch {
    return url.split('?')[0].split('#')[0];
  }
}

/**
 * Returns a minimal, credential-free summary of a failed API call.
 */
export function summarizeApiError(error: any): { status?: number; method?: string; path?: string; message: string } {
  const config = error?.config ?? error?.response?.config;
  const data = error?.response?.data;
  const message =
    (data && typeof data.errorMessage === 'string' && data.errorMessage) || (typeof error?.message === 'string' ? error.message : String(error));
  return {
    status: error?.response?.status,
    method: typeof config?.method === 'string' ? config.method.toUpperCase() : undefined,
    path: urlPath(config?.url, config?.baseURL),
    message
  };
}

/**
 * Base class for the BitBadges API. It provides a base axios instance and methods for handling API errors.
 *
 * @category API
 */
export class BaseBitBadgesApi<T extends NumberType = bigint> {
  axios: ReturnType<typeof axios.create>;
  BACKEND_URL: string;
  ConvertFunction: (num: NumberType) => T;
  apiKey: string | undefined;
  accessToken = '';
  appendedHeaders: Record<string, string> = {};
  autoSyncProtocolVersion: boolean | undefined;
  private _detectedProtocolVersion: ChainProtocolVersion | undefined;
  private _pendingUpgrade: PendingUpgradeInfo | undefined;
  private _statusRequestSeq = 0;
  private _lastAppliedStatusSeq = 0;

  /**
   * Most recent valid BitBadges chain protocol version observed by this API
   * instance via `getStatus()`. Isolated per `BitBadgesAPI` instance (safe
   * across concurrent mainnet/testnet clients and SSR requests).
   */
  public get detectedProtocolVersion(): ChainProtocolVersion | undefined {
    return this._detectedProtocolVersion;
  }

  /**
   * Most recent pending scheduled on-chain upgrade plan observed by this API
   * instance via `getStatus()`, if any. Returned as a fresh shallow copy.
   */
  public get pendingUpgrade(): PendingUpgradeInfo | undefined {
    return this._pendingUpgrade ? { ...this._pendingUpgrade } : undefined;
  }

  protected nextStatusRequestSeq(): number {
    this._statusRequestSeq += 1;
    return this._statusRequestSeq;
  }

  /**
   * Records BitBadges status protocol metadata on this API instance using a
   * monotonic request sequence guard so out-of-order responses never overwrite
   * newer ones. Returns `true` if the response was fresh and in-sync (eligible
   * for optional global auto-sync), or `false` if stale or out-of-sync.
   */
  protected recordBitBadgesStatus(seq: number, status: ProtocolVersionStatusInput): boolean {
    if (seq < this._lastAppliedStatusSeq) {
      return false;
    }
    if (status.outOfSync === true) {
      return false;
    }
    this._lastAppliedStatusSeq = seq;
    const parsed = extractProtocolVersionFromStatus(status);
    if (parsed !== undefined && parsed >= DEFAULT_CHAIN_PROTOCOL_VERSION) {
      const current = this._detectedProtocolVersion;
      if (current === undefined || parsed >= current) {
        this._detectedProtocolVersion = parsed;
      }
    }
    this._pendingUpgrade = parsePendingUpgradeInfo(status.pendingUpgrade);
    return true;
  }

  constructor(apiDetails: iBitBadgesApi<T> = {}) {
    const details = apiDetails ?? ({} as iBitBadgesApi<T>);
    if (details.convertFunction !== undefined && typeof details.convertFunction !== 'function') {
      throw new TypeError(
        'BitBadgesAPI convertFunction must be a function (e.g. BigIntify, Stringify, or Numberify), or omitted to default to BigIntify.'
      );
    }

    // Use optional chaining to avoid ReferenceError in browsers without process shim
    const envApiKey = typeof process !== 'undefined' ? process.env?.BITBADGES_API_KEY : undefined;
    const envApiUrl = typeof process !== 'undefined' ? process.env?.BITBADGES_API_URL : undefined;

    const rawApiUrl = details.apiUrl || envApiUrl || 'https://api.bitbadges.io';
    this.BACKEND_URL = normalizeApiRootUrl(rawApiUrl);
    this.ConvertFunction = (details.convertFunction ?? BigIntify) as (num: NumberType) => T;
    this.apiKey = details.apiKey || envApiKey;
    this.appendedHeaders = details.appendedHeaders || {};
    this.autoSyncProtocolVersion = details.autoSyncProtocolVersion;
    this.axios = axios.create({
      timeout: details.timeout ?? DEFAULT_API_TIMEOUT_MS,
      withCredentials: true,
      headers: {
        'Content-type': 'application/json',
        'x-api-key': this.apiKey,
        ...details.appendedHeaders
      }
    });
    attachScopedApiKey(this.axios, {
      apiKey: this.apiKey,
      apiBaseUrl: this.BACKEND_URL,
      getSecrets: () => [this.apiKey, this.accessToken]
    });
  }

  setAccessToken(token: string) {
    this.accessToken = token;
    this.axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
  }

  unsetAccessToken() {
    this.accessToken = '';
    delete this.axios.defaults.headers.common['Authorization'];
  }

  async handleApiError(error: any): Promise<void> {
    const secrets = [this.apiKey, this.accessToken].filter((s): s is string => Boolean(s));
    redactErrorHeaders(error, secrets.length > 0 ? secrets : undefined);
    console.error(summarizeApiError(error));

    if (error && error.response) {
      const status: number | undefined = typeof error.response.status === 'number' ? error.response.status : undefined;
      const retryAfter = parseRetryAfter(error.response.headers);
      const data = error.response.data;
      const fallbackMessage = `BitBadges API request failed${status ? ` with status ${status}` : ''}`;

      const isPlainErrorObject =
        data !== null &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        !(data instanceof ArrayBuffer) &&
        !ArrayBuffer.isView(data) &&
        Object.keys(data).length > 0;

      // Non-JSON, empty, array, or binary bodies (e.g. proxy 502/503 or empty 429):
      // reject with an Error that carries errorMessage + hidden HTTP metadata.
      const rejected: ErrorResponse = isPlainErrorObject
        ? data
        : Object.assign(new Error(fallbackMessage), {
            errorMessage: fallbackMessage
          });
      if (rejected !== data) defineHidden(rejected, 'body', data);
      if (isPlainErrorObject && typeof rejected.errorMessage !== 'string') {
        const derived =
          typeof (rejected as any).error === 'string' && (rejected as any).error.trim().length > 0
            ? (rejected as any).error
            : typeof (rejected as any).message === 'string' && (rejected as any).message.trim().length > 0
              ? (rejected as any).message
              : fallbackMessage;
        defineHidden(rejected, 'errorMessage', derived);
      }

      // Keep the documented { errorMessage, ... } shape and its JSON output unchanged;
      // the HTTP metadata is attached as non-enumerable fields.
      if (status !== undefined) {
        defineHidden(rejected, 'httpStatus', status);
        if (!('status' in rejected)) defineHidden(rejected, 'status', status);
      }
      if (retryAfter !== undefined) defineHidden(rejected, 'retryAfter', retryAfter);
      return Promise.reject(rejected);
    } else {
      return Promise.reject(error);
    }
  }

  assertPositiveInteger(num: NumberType) {
    try {
      BigInt(num);
    } catch (e) {
      throw new Error(`Number is not a valid integer: ${num}`);
    }

    if (BigInt(num) <= 0) {
      throw new Error(`Number is not a positive integer: ${num}`);
    }
  }

  assertPositiveCollectionId(collectionId: CollectionId) {
    const raw = String(collectionId).split('-')[0].trim();
    if (!/^\d+$/.test(raw)) {
      throw new Error(`Number is not a valid integer: ${collectionId}`);
    }
    this.assertPositiveInteger(raw);
  }
}

/**
 * Empty response class for the BitBadges API.
 *
 * @category API Requests / Responses
 */
export class EmptyResponseClass extends CustomTypeClass<EmptyResponseClass> implements CustomType<EmptyResponseClass> {
  constructor(data?: any) {
    super();
  }
}

/**
 * Type for pagination information.
 *
 * @category Indexer
 */
export interface PaginationInfo {
  /** The bookmark for the next page of results. Obtained from previous response. */
  bookmark: string;
  /** Whether there are more results to fetch. */
  hasMore: boolean;
}
