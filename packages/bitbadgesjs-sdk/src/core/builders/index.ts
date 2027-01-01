/**
 * CLI template builders — one-command collection + approval creation.
 *
 * Collection builders output MsgUniversalUpdateCollection JSON with collectionId "0".
 * Approval builders output user-level approval objects for MsgUpdateUserApprovals.
 *
 * @module core/builders
 */

// ── Collection builders ──────────────────────────────────────────────────────

export { buildVault, type VaultParams } from './vault.js';
export {
  buildSubscription,
  type SubscriptionParams,
  type SubscriptionPayout,
  type SubscriptionCurrencyOption,
  type SubscriptionTierMetadata,
  type SubscriptionTierConfig,
  type SubscriptionTrialConfig,
  type SubscriptionCouponConfig,
  type SubscriptionAddOnConfig,
  type SubscriptionSeatPoolConfig
} from './subscription.js';
export { buildBounty, type BountyParams } from './bounty.js';
export { buildPaymentRequest, type PaymentRequestParams } from './payment-request.js';
export { buildCrowdfund, type CrowdfundParams } from './crowdfund.js';
export { buildAuction, type AuctionParams } from './auction.js';
export { buildProductCatalog, type ProductCatalogParams, type ProductItem } from './product-catalog.js';
export { buildPredictionMarket, type PredictionMarketParams } from './prediction-market.js';
export {
  buildSmartToken,
  type SmartTokenParams,
  SMART_TOKEN_DEPOSIT_APPROVAL_ID,
  SMART_TOKEN_WITHDRAW_APPROVAL_ID,
  SMART_TOKEN_TRANSFERABLE_APPROVAL_ID
} from './smart-token.js';
export { buildCreditToken, type CreditTokenParams } from './credit-token.js';
export {
  buildCustom2FA,
  type Custom2FAParams,
  mintCustom2FA,
  getCustom2FAOwnershipTimes,
  CUSTOM_2FA_TOKEN_EXPIRATION_MS,
  type MintCustom2FAParams
} from './custom-2fa.js';
export { buildQuests, type QuestsParams } from './quests.js';
export { buildAddressList, type AddressListParams } from './address-list.js';

// ── Approval builders (user-level) ──────────────────────────────────────────

export { buildIntent, type IntentParams } from './intent.js';
export { buildListing, type ListingParams } from './listing.js';
export { buildBid, type BidParams } from './bid.js';
export { buildPmSellIntent, type PmSellIntentParams } from './pm-sell-intent.js';
export { buildPmBuyIntent, type PmBuyIntentParams } from './pm-buy-intent.js';

// ── Shared utilities ─────────────────────────────────────────────────────────

export { resolveCoin, toBaseUnits, parseDuration, type ResolvedCoin } from './shared.js';
export { getBuilderInputSchema, parseBuilderInput, listStandardBuilders } from './input-schemas.js';

export { buildSpendableCredit, type SpendableCreditParams, type SpendableCreditPurchaseOption } from './spendable-credit.js';
