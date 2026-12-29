/**
 * Canonical sorted list of built-in skill IDs.
 *
 * Kept in a tiny standalone module so `builder/tools/registry.ts` can construct
 * the `get_skill_instructions` tool schema without eagerly loading the 182 KB
 * `skillInstructions.ts` markdown corpus at startup. Verified against
 * `SKILL_INSTRUCTIONS` in `registry.spec.ts`.
 */
export const SKILL_IDS = [
  'address-list',
  'auction',
  'auto-mint',
  'bb-402',
  'bounty',
  'burnable',
  'credit-token',
  'crowdfund',
  'custom-2fa',
  'fungible-token',
  'immutability',
  'liquidity-pools',
  'minting',
  'multi-sig-voting',
  'nft-collection',
  'payment-obligations',
  'payment-protocol',
  'payment-request',
  'prediction-market',
  'product-catalog',
  'quest',
  'smart-token',
  'spendable-credit',
  'subscription',
  'tradable'
] as const;
