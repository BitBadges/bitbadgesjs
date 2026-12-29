/**
 * Coin registry for BitBadges
 * Contains IBC denoms, symbols, decimals, and generates backing addresses
 */

import { MAINNET_COINS_REGISTRY, SYMBOL_INPUT_ALIASES, type CoinDetails } from '../../common/constants.js';
import { generateAliasAddressForIBCBackedDenom } from './addressGenerator.js';

export { MAINNET_COINS_REGISTRY, type CoinDetails };

/**
 * Token info exposed by `lookup_token_info` and `getAllTokens`.
 *
 * `ibcDenom` is misnamed for historical reasons — it holds the *primary*
 * denom for the token (e.g. `ubadge`, `badges:49:chaosnet`, `ibc/...`),
 * not just IBC denoms. We keep the name to avoid breaking the
 * agent-facing contract; consumers should treat it as "the canonical
 * denom string for this symbol."
 *
 * `backingAddress` is only set when the denom is IBC-backed — that's
 * the Smart Token wrapping path's prerequisite. Native chain coins
 * (BADGE) and chain-internal denoms (CHAOS at badges:49:chaosnet) leave
 * it undefined.
 */
export interface TokenInfo {
  symbol: string;
  ibcDenom: string;
  decimals: string;
  backingAddress?: string;
  displayName: string;
}

/**
 * Symbol to IBC denom mapping with pre-generated backing addresses
 * Built at runtime for quick lookups
 */
let symbolToTokenInfoCache: Map<string, TokenInfo> | null = null;

/**
 * Build symbol to token info mapping with pre-generated backing addresses
 */
export function buildSymbolToTokenInfoMap(): Map<string, TokenInfo> {
  if (symbolToTokenInfoCache) {
    return symbolToTokenInfoCache;
  }

  const symbolMap = new Map<string, TokenInfo>();

  // Every coin in the registry is queryable. We used to filter to IBC
  // denoms only — that was historically scoped to the Smart Token
  // backing path — but agents reasonably ask `lookup_token_info BADGE`
  // for decimals / denom resolution and need a useful answer. Compute
  // `backingAddress` only for IBC entries (since the alias generator
  // expects an `ibc/...` denom); leave it undefined for native (BADGE)
  // and chain-internal (CHAOS at `badges:49:chaosnet`) denoms.
  Object.entries(MAINNET_COINS_REGISTRY).forEach(([baseDenom, coinDetails]) => {
    const symbol = coinDetails.symbol.toUpperCase();
    if (symbolMap.has(symbol)) return;

    let backingAddress: string | undefined;
    if (baseDenom.startsWith('ibc/')) {
      try {
        backingAddress = generateAliasAddressForIBCBackedDenom(baseDenom);
      } catch (error) {
        console.warn(`Failed to generate backing address for ${baseDenom}:`, error);
        // Skip IBC denoms that can't generate an alias — these are
        // unusable for Smart Token backing AND we don't want to surface
        // them without the canonical address.
        return;
      }
    }

    symbolMap.set(symbol, {
      symbol,
      ibcDenom: baseDenom,
      decimals: coinDetails.decimals,
      ...(backingAddress ? { backingAddress } : {}),
      displayName: coinDetails.label
    });
  });

  symbolToTokenInfoCache = symbolMap;
  return symbolMap;
}

/**
 * Look up token info by symbol or IBC denom
 */
export function lookupTokenInfo(query: string): TokenInfo | null {
  const tokenMap = buildSymbolToTokenInfoMap();

  // Try symbol lookup first (case-insensitive)
  const upperQuery = query.toUpperCase();
  if (tokenMap.has(upperQuery)) {
    return tokenMap.get(upperQuery)!;
  }

  // Accepted typed-input aliases (e.g. the pre-release "USDC.noble"
  // spelling) resolve to their denom's entry; output uses the registry
  // symbol, never the alias.
  const aliasedDenom = SYMBOL_INPUT_ALIASES[upperQuery];

  // Try IBC denom lookup
  const lowerQuery = (aliasedDenom ?? query).toLowerCase();
  for (const tokenInfo of tokenMap.values()) {
    if (tokenInfo.ibcDenom.toLowerCase() === lowerQuery) {
      return tokenInfo;
    }
  }

  // Try to generate backing address for unknown IBC denom
  if (query.startsWith('ibc/')) {
    try {
      const backingAddress = generateAliasAddressForIBCBackedDenom(query);
      return {
        symbol: 'UNKNOWN',
        ibcDenom: query,
        decimals: '6', // Default to 6 decimals
        backingAddress,
        displayName: 'Unknown IBC Token'
      };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Get all registered tokens
 */
export function getAllTokens(): TokenInfo[] {
  const tokenMap = buildSymbolToTokenInfoMap();
  return Array.from(tokenMap.values());
}

/**
 * Get coin details by denom (including non-IBC denoms)
 */
export function getCoinDetails(denom: string): CoinDetails | null {
  return MAINNET_COINS_REGISTRY[denom] || null;
}

/**
 * Resolve a symbol or denom to its full IBC denom
 */
export function resolveIbcDenom(input: string): string | null {
  // If already an IBC denom, return as-is
  if (input.startsWith('ibc/')) {
    return input;
  }

  // Try symbol lookup
  const tokenInfo = lookupTokenInfo(input);
  if (tokenInfo) {
    return tokenInfo.ibcDenom;
  }

  return null;
}

/**
 * Get decimals for a denom (IBC or native)
 */
export function getDecimals(denom: string): number {
  const coinDetails = getCoinDetails(denom);
  if (coinDetails) {
    return parseInt(coinDetails.decimals, 10);
  }

  // Check symbol mapping
  const tokenInfo = lookupTokenInfo(denom);
  if (tokenInfo) {
    return parseInt(tokenInfo.decimals, 10);
  }

  // Default to 6 for unknown IBC tokens
  if (denom.startsWith('ibc/')) {
    return 6;
  }

  // Default to 9 for native tokens
  return 9;
}
