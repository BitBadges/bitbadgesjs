/**
 * BitBadges API Client
 * Lightweight wrapper for BitBadges API calls
 */

import { getConfigApiKey } from '../../cli/utils/config.js';
import { inferNetworkFromUrl, normalizeApiRootUrl, type ApiNetworkName } from '../../common/apiUrl.js';

export interface ApiClientConfig {
  apiKey?: string;
  apiUrl?: string;
  testnet?: boolean;
  network?: ApiNetworkName;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Get the API key. Resolution order:
 *   1. `BITBADGES_API_KEY` environment variable (highest priority — overrides
 *      everything so CI / one-off shells can swap keys without touching disk).
 *   2. `~/.bitbadges/config.json` `apiKey` field, populated via
 *      `bitbadges-cli config set apiKey <key>`. Persistent default for
 *      day-to-day use.
 *
 * On-disk lookup uses the CLI config helper (source of truth for the file
 * format). Static import is safe: this module is not on the SDK root graph
 * (`src/index.ts` does not export it), so CLI `fs`/`os` stay out of
 * `import { ... } from 'bitbadges'`. A runtime `require()` here is undefined
 * in the ESM build and silently returned `undefined` for every ESM consumer.
 */
export function getApiKey(network?: ApiNetworkName): string | undefined {
  if (network === 'testnet') {
    if (process.env.BITBADGES_API_KEY_TESTNET) return process.env.BITBADGES_API_KEY_TESTNET;
    try {
      return getConfigApiKey('testnet');
    } catch {
      return undefined;
    }
  }
  if (network === 'local') {
    if (process.env.BITBADGES_API_KEY_LOCAL) return process.env.BITBADGES_API_KEY_LOCAL;
    try {
      return getConfigApiKey('local');
    } catch {
      return undefined;
    }
  }
  const envKey = process.env.BITBADGES_API_KEY;
  if (envKey) return envKey;
  try {
    return getConfigApiKey('mainnet');
  } catch {
    return undefined;
  }
}

/**
 * Get the base API URL
 */
export function getApiUrl(testnet: boolean = false): string {
  const envUrl = process.env.BITBADGES_API_URL;
  if (envUrl) return normalizeApiRootUrl(envUrl);
  const base = 'https://api.bitbadges.io';
  return testnet ? `${base}/testnet` : base;
}

/**
 * Make an API request to BitBadges
 */
/**
 * True when the API base points at a local indexer.
 *
 * A local indexer serves reads and `/simulate` with no API key, so requiring
 * one there blocks local development for the CLI and every MCP query tool.
 * Matched on the parsed hostname so `localhost.evil.com` does not slip through.
 */
export function isLocalApiUrl(apiUrl: string | undefined): boolean {
  if (!apiUrl) return false;
  try {
    const host = new URL(apiUrl).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  endpoint: string,
  method: 'GET' | 'POST' = 'POST',
  body?: unknown,
  config: ApiClientConfig = {}
): Promise<ApiResponse<T>> {
  const apiUrl = normalizeApiRootUrl(config.apiUrl || getApiUrl(config.testnet));
  const targetNetwork: ApiNetworkName =
    inferNetworkFromUrl(apiUrl) ?? config.network ?? (config.testnet ? 'testnet' : 'mainnet');
  const apiKey = config.apiKey || getApiKey(targetNetwork);
  const allowsKeyless = targetNetwork === 'local' || targetNetwork === 'testnet' || isLocalApiUrl(apiUrl);

  if (!apiKey && !allowsKeyless) {
    return {
      success: false,
      error:
        'No BitBadges API key. Get one at https://bitbadges.io/developer, then set BITBADGES_API_KEY or run `bb settings set apiKey <key>`. A local or testnet indexer needs no key for public reads/simulate. You do NOT need a key to build: every set_*/add_* session tool, validate_transaction, review_collection, and get_transaction work without one (get_review_url needs a key to upload).'
    };
  }

  try {
    const url = `${apiUrl}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      // Local indexers accept requests with no key; omit the header entirely
      // rather than sending an empty one.
      ...(apiKey ? { 'x-api-key': apiKey } : {})
    };

    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });

    if (!response.ok) {
      const errorText = await response.text();
      return {
        success: false,
        error: `API Error ${response.status}: ${errorText}`
      };
    }

    const data = (await response.json()) as T;
    return {
      success: true,
      data
    };
  } catch (error) {
    return {
      success: false,
      error: `Request failed: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}

// ============================================
// Collection APIs
// ============================================

export interface GetCollectionsRequest {
  collectionsToFetch: Array<{
    collectionId: string;
    metadataToFetch?: {
      uris?: string[];
    };
    fetchTotalAndMintBalances?: boolean;
  }>;
  bookmark?: string;
}

export interface CollectionResponse {
  collections: Array<{
    collectionId: string;
    collectionMetadataTimeline: Array<{
      collectionMetadata: {
        uri: string;
        metadata?: {
          name?: string;
          description?: string;
          image?: string;
        };
      };
    }>;
    validBadgeIds: Array<{ start: string; end: string }>;
    manager: string;
    standards: string[];
    [key: string]: unknown;
  }>;
  bookmark?: string;
  hasMore?: boolean;
}

export async function getCollections(request: GetCollectionsRequest, config?: ApiClientConfig): Promise<ApiResponse<CollectionResponse>> {
  return apiRequest<CollectionResponse>('/api/v0/collections', 'POST', request, config);
}

// ============================================
// Balance APIs
// ============================================

export interface BalanceResponse {
  balance: {
    balances: Array<{
      amount: string;
      badgeIds: Array<{ start: string; end: string }>;
      ownershipTimes: Array<{ start: string; end: string }>;
    }>;
    [key: string]: unknown;
  };
}

export async function getBalance(collectionId: string, address: string, config?: ApiClientConfig): Promise<ApiResponse<BalanceResponse>> {
  // The indexer serves this as GET /collection/{id}/balance/{address} and
  // returns the balance document itself. The old POST /collections/... path
  // does not exist and 404'd on every call, so wrap the doc in the
  // `{ balance }` shape callers (query_balance) already expect.
  const res = await apiRequest<BalanceResponse['balance']>(
    `/api/v0/collection/${encodeURIComponent(collectionId)}/balance/${encodeURIComponent(address)}`,
    'GET',
    undefined,
    config
  );
  return res.success ? { ...res, data: { balance: res.data as BalanceResponse['balance'] } } : { success: false, error: res.error };
}

export interface TokenBalanceResponse {
  balance: string;
}

export async function getBalanceForToken(
  collectionId: string,
  tokenId: string,
  address: string,
  config?: ApiClientConfig
): Promise<ApiResponse<TokenBalanceResponse>> {
  return apiRequest<TokenBalanceResponse>(`/api/v0/collection/${collectionId}/${tokenId}/balance/${address}`, 'GET', undefined, config);
}

// ============================================
// Simulation APIs
// ============================================

/**
 * Agent-JSON single-tx simulate request. Sent to the indexer's
 * `/api/v0/simulate` Path 2. The indexer proto-encodes server-side
 * via `encodeMsgsFromJson` and forwards to the LCD simulate endpoint.
 *
 * Previously this type wrapped a single tx in a `{txs: [...]}` "batch"
 * envelope. The batch wrapper was never actually used as a batch
 * (always exactly 1 element) and has been removed.
 */
export interface SimulateRequest {
  messages: unknown[];
  memo?: string;
  fee?: {
    amount: Array<{ denom: string; amount: string }>;
    gas: string;
  };
  /** bb1… address of the tx signer. Optional if every message already
   * has the same `value.creator`. */
  creatorAddress?: string;
}

/**
 * Raw LCD simulate response — what the indexer forwards back from
 * `/cosmos/tx/v1beta1/simulate`. Consumers typically read
 * `gas_info.gas_used` + `result.events`.
 */
export interface SimulateResponse {
  gas_info?: { gas_used?: string; gas_wanted?: string };
  result?: { events?: unknown[] };
  error?: string;
}

export async function simulateTx(request: SimulateRequest, config?: ApiClientConfig): Promise<ApiResponse<SimulateResponse>> {
  return apiRequest<SimulateResponse>('/api/v0/simulate', 'POST', request, config);
}

// ============================================
// Ownership Verification APIs
// ============================================

export interface VerifyOwnershipRequest {
  address: string;
  assetOwnershipRequirements: {
    $and?: unknown[];
    $or?: unknown[];
    $not?: unknown;
    assets?: Array<{
      collectionId: string;
      tokenIds: Array<{ start: string; end: string }>;
      ownershipTimes: Array<{ start: string; end: string }>;
      amountRange: { start: string; end: string };
    }>;
  };
}

export interface VerifyOwnershipResponse {
  success: boolean;
  verified: boolean;
  details?: unknown;
}

export async function verifyOwnership(request: VerifyOwnershipRequest, config?: ApiClientConfig): Promise<ApiResponse<VerifyOwnershipResponse>> {
  return apiRequest<VerifyOwnershipResponse>('/api/v0/verifyOwnershipRequirements', 'POST', request, config);
}

// ============================================
// Search APIs
// ============================================

export interface SearchRequest {
  searchValue: string;
  specificCollectionId?: string;
}

export interface SearchResponse {
  collections?: Array<{
    collectionId: string;
    [key: string]: unknown;
  }>;
  accounts?: Array<{
    address: string;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export async function search(request: SearchRequest, config?: ApiClientConfig): Promise<ApiResponse<SearchResponse>> {
  // Indexer route is POST /api/v0/search/:searchValue (BitBadgesApiRoutes.SearchRoute).
  // POST /api/v0/search with searchValue only in the body 404s.
  return apiRequest<SearchResponse>(`/api/v0/search/${request.searchValue}`, 'POST', request, config);
}

// ============================================
// Plugin Search APIs
// ============================================

export interface SearchPluginsRequest {
  searchValue?: string;
  pluginIds?: string[];
  bookmark?: string;
  creatorAddress?: string;
}

export interface PluginDoc {
  pluginId: string;
  metadata: {
    name: string;
    description: string;
    image: string;
  };
  stateFunctionPreset?: string;
  duplicatesAllowed?: boolean;
  requiresUserInputs?: boolean;
  reuseForNonIndexed?: boolean;
  receiveStatusWebhook?: boolean;
  skipProcessingWebhook?: boolean;
  ignoreSimulations?: boolean;
  requireSignIn?: boolean;
  verificationCall?: {
    uri: string;
  };
  userInputsSchema?: Array<Record<string, any>>;
  publicParamsSchema?: Array<Record<string, any>>;
  privateParamsSchema?: Array<Record<string, any>>;
  customDetailsDisplay?: string;
  [key: string]: unknown;
}

export interface SearchPluginsResponse {
  plugins: PluginDoc[];
  bookmark?: string;
}

export async function searchPlugins(request: SearchPluginsRequest, config?: ApiClientConfig): Promise<ApiResponse<SearchPluginsResponse>> {
  if (request.pluginIds && request.pluginIds.length > 0) {
    return apiRequest<SearchPluginsResponse>('/api/v0/plugins', 'POST', { pluginIds: request.pluginIds }, config);
  }
  const params = new URLSearchParams();
  if (request.searchValue) params.set('searchValue', request.searchValue);
  if (request.bookmark) params.set('bookmark', request.bookmark);
  if (request.creatorAddress) params.set('creatorAddress', request.creatorAddress);
  const queryString = params.toString();
  const endpoint = `/api/v0/plugins/search${queryString ? `?${queryString}` : ''}`;
  return apiRequest<SearchPluginsResponse>(endpoint, 'GET', undefined, config);
}
