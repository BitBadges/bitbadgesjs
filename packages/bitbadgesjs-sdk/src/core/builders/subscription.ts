/**
 * Subscription builder — creates a MsgUniversalUpdateCollection for recurring subscription tokens.
 *
 * Supports both v1 uniform multi-tier plans and v2 heterogeneous plans, multi-currency
 * parallel Mint approvals (`mustPrioritize: true`), dedicated Trial Token IDs, coupons
 * (`merkleChallenges` / `dynamicStoreChallenges`), `MustOwnTokens`-gated add-ons, and
 * B2B org-held transferable seat pools.
 *
 * @module core/builders/subscription
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  FOREVER,
  MAX_UINT128,
  resolveCoin,
  toBaseUnits,
  parseDuration,
  buildMsg,
  baselinePermissions,
  defaultBalances,
  tokenMetadataEntry,
  metadataFromFlat,
  MetadataMissingError,
  approvalMetadata,
  mintLockedCollectionApprovalPermission,
  normalizeCreatorAddress
} from './shared.js';

export interface SubscriptionPayout {
  /** Payout address (bb1...). */
  recipient: string;
  /** Display units per interval. */
  amount: number;
  /** Coin symbol or denom (e.g. USDC, BADGE). */
  denom: string;
}

export interface SubscriptionCurrencyOption {
  /** Price in display units for this accepted currency. */
  price: number;
  /** Coin symbol or canonical denom (e.g. USDC, BADGE, ATOM, ibc/...). */
  denom: string;
  /** Optional payout recipient override (defaults to tier/collection recipient). */
  recipient?: string;
  /** Optional split payouts for this currency (must share one denom). */
  payouts?: SubscriptionPayout[];
}

export interface SubscriptionTierMetadata {
  /** Pre-hosted metadata URI for this token. */
  uri?: string;
  /** Display name for this token. */
  name?: string;
  /** Description for this token. */
  description?: string;
  /** Image URI for this token. */
  image?: string;
}

export interface SubscriptionTierConfig {
  /** Human-readable tier name (e.g. "Starter", "Pro", "Enterprise"). */
  name: string;
  /** Base price in display units (use this OR payouts). */
  price?: number;
  /** Coin symbol or canonical denom (e.g. USDC, BADGE). */
  denom?: string;
  /** Payout address (defaults to collection-level recipient). */
  recipient?: string;
  /** Optional split payouts per interval (must all share one denom). */
  payouts?: SubscriptionPayout[];
  /** Per-tier billing interval in milliseconds. */
  intervalMs?: number;
  /** Per-tier duration shorthand (e.g. "monthly", "annually", "30d"). */
  interval?: string;
  /** Explicit positive token ID for this tier (defaults to sequential 1..N). */
  tokenId?: number;
  /** Optional per-tier token metadata. */
  metadata?: SubscriptionTierMetadata;
  /** Additional accepted payment currencies (emits parallel single-denom Mint approvals with mustPrioritize: true). */
  acceptedCurrencies?: SubscriptionCurrencyOption[];
  /** Optional overall max mint cap for this tier. */
  maxSupply?: number;
  /** Optional per-recipient mint cap for this tier. */
  maxPerAddress?: number;
}

export interface SubscriptionTrialConfig {
  /** Trial duration in milliseconds. */
  durationMs: number;
  /** Optional trial price in display units (defaults to 0 = free trial). */
  price?: number;
  /** Coin symbol or canonical denom (required when price > 0). */
  denom?: string;
  /** Payout recipient (defaults to collection recipient when price > 0). */
  recipient?: string;
  /** Dedicated Trial Token ID (must be distinct from all paid tier and add-on token IDs). */
  tokenId: number;
  /** Optional trial token metadata. */
  metadata?: SubscriptionTierMetadata;
}

export interface SubscriptionCouponConfig {
  /** Unique coupon identifier (used in approvalId and amountTrackerId). */
  id: string;
  /** Target paid tier token ID this coupon mints. */
  tierTokenId: number;
  /** Discounted price in display units (0 for 100% off). */
  price: number;
  /** Coin symbol or canonical denom (required when price > 0). */
  denom?: string;
  /** Payout recipient (defaults to target tier recipient). */
  recipient?: string;
  /** Optional interval override in milliseconds (defaults to target tier interval). */
  intervalMs?: number;
  /** Static allowlist/coupon Merkle root hex string (emits merkleChallenges). */
  merkleRoot?: string;
  /** Dynamic store ID for dynamic coupon redemption (emits dynamicStoreChallenges). */
  dynamicStoreId?: string;
  /** Optional custom challengeTrackerId for Merkle challenges. */
  challengeTrackerId?: string;
  /** Optional overall maximum coupon redemptions (0 = unlimited). */
  maxRedemptions?: number;
  /** Maximum redemptions per recipient address (defaults to 1). */
  maxPerAddress?: number;
  /** Optional expiration Unix timestamp in milliseconds. */
  expiresAtMs?: number;
}

export interface SubscriptionAddOnConfig {
  /** Human-readable add-on name (e.g. "Priority Support", "Extra Seats"). */
  name: string;
  /** Dedicated Token ID for this add-on (must be distinct from paid tier and trial token IDs). */
  tokenId: number;
  /** Price per interval in display units. */
  price: number;
  /** Coin symbol or canonical denom. */
  denom: string;
  /** Optional payout recipient (defaults to collection recipient). */
  recipient?: string;
  /** Interval duration in milliseconds (defaults to top-level or first tier interval). */
  intervalMs?: number;
  /** Base tier token IDs required to mint this add-on via MustOwnTokens (defaults to all paid tiers). */
  requiredBaseTierTokenIds?: number[];
  /** Additional accepted payment currencies for this add-on (parallel Mint approvals with mustPrioritize: true). */
  acceptedCurrencies?: SubscriptionCurrencyOption[];
  /** Optional per-add-on token metadata. */
  metadata?: SubscriptionTierMetadata;
}

export interface SubscriptionSeatPoolConfig {
  /** Optional organization address (bb1...) restricted to reassigning seats; omit to allow any holder to assign seats. */
  orgAddress?: string;
  /** Allow org/holder to transfer seats to employees post-mint (defaults to true). */
  enabled?: boolean;
}

export interface SubscriptionParams {
  /** Default billing interval: "daily", "monthly", "annually", or duration shorthand (e.g. "30d"). Individual plans[] entries may override via intervalMs/interval. */
  interval: string;
  /** Single payout — use this OR payouts[] OR plans[] */
  price?: number;
  denom?: string;
  recipient?: string;
  /** Multiple payouts per interval — use this OR price/denom/recipient */
  payouts?: SubscriptionPayout[];
  /** Number of uniform v1 tiers, default 1 (ignored when plans[] is provided) */
  tiers?: number;
  /** Heterogeneous v2 multi-tier plan definitions with independent pricing, intervals, metadata, and acceptedCurrencies. */
  plans?: SubscriptionTierConfig[];
  /** Additional accepted currencies for v1 single/uniform tier mode (parallel Mint approvals with mustPrioritize: true). */
  acceptedCurrencies?: SubscriptionCurrencyOption[];
  /** First-class dedicated trial plan (separate Trial Token ID + perToAddressMaxNumTransfers: 1). */
  trial?: SubscriptionTrialConfig;
  /** First-class promotional coupons gated by merkleChallenges / dynamicStoreChallenges + perToAddressMaxNumTransfers: 1. */
  coupons?: SubscriptionCouponConfig[];
  /** First-class add-on tokens gated by MustOwnTokens on active base tier. */
  addOns?: SubscriptionAddOnConfig[];
  /** B2B org-held transferable seat pool configuration (emits org-scoped or open seat assignment approval). */
  seatPool?: SubscriptionSeatPoolConfig;
  /** Allow post-mint P2P transfers of subscription tokens */
  transferable?: boolean;
  /**
   * Leave the mint (faucet) approval editable so the manager can change the
   * price later. Default false: the faucet is locked forever, which is what
   * `bb check` requires to pass. Opting in surfaces a critical review
   * finding, on purpose, so the choice is visible to whoever signs.
   */
  updatableMint?: boolean;
  /** Pre-hosted collection metadata URI. If provided, name/image/description are ignored. */
  uri?: string;
  name?: string;
  description?: string;
  image?: string;
  /** Optional creator address (bb1... or 0x...) written to value.creator. */
  creator?: string;
}

interface ResolvedPayout {
  recipient: string;
  amount: string;
  denom: string;
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'item';
}

function assertPositiveInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer (>= 1). Got ${value}.`);
  }
  return value;
}

function resolveSingleDenomPayouts(
  opts: { price?: number; denom?: string; recipient?: string; payouts?: SubscriptionPayout[] },
  fallbackRecipient: string | undefined,
  context: string
): { payouts: ResolvedPayout[]; denom: string; symbol: string } {
  const resolved: ResolvedPayout[] = [];
  let symbol = '';

  if (opts.payouts && opts.payouts.length > 0) {
    for (const p of opts.payouts) {
      const coin = resolveCoin(p.denom);
      if (!symbol) symbol = coin.symbol;
      resolved.push({
        recipient: p.recipient,
        amount: toBaseUnits(p.amount, coin.decimals),
        denom: coin.denom
      });
    }
  } else if (opts.price !== undefined && opts.denom) {
    const recipient = opts.recipient || fallbackRecipient;
    if (!recipient) {
      throw new Error(`${context} requires a payout recipient (pass recipient on the tier/option or top-level recipient).`);
    }
    const coin = resolveCoin(opts.denom);
    symbol = coin.symbol;
    resolved.push({
      recipient,
      amount: toBaseUnits(opts.price, coin.decimals),
      denom: coin.denom
    });
  } else {
    throw new Error(`${context} requires either price/denom/recipient or payouts array.`);
  }

  const uniqueDenoms = Array.from(new Set(resolved.map((p) => p.denom)));
  if (uniqueDenoms.length > 1) {
    throw new Error(
      `Subscription must use a single denom across all payouts. Got ${uniqueDenoms.length}: ${uniqueDenoms.join(', ')}. Use one shared denom (e.g. all in USDC) or configure acceptedCurrencies for parallel multi-currency approvals.`
    );
  }

  return { payouts: resolved, denom: uniqueDenoms[0], symbol };
}

function mergeTokenIdRanges(tokenIds: number[]): { start: string; end: string }[] {
  const sorted = Array.from(new Set(tokenIds)).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const ranges: { start: string; end: string }[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push({ start: String(start), end: String(end) });
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push({ start: String(start), end: String(end) });
  return ranges;
}

function buildMaxNumTransfers(
  trackerId: string,
  overallMax: number = 0,
  perToAddressMax: number = 0
) {
  return {
    overallMaxNumTransfers: String(overallMax),
    perFromAddressMaxNumTransfers: '0',
    perToAddressMaxNumTransfers: String(perToAddressMax),
    perInitiatedByAddressMaxNumTransfers: '0',
    amountTrackerId: trackerId,
    resetTimeIntervals: { startTime: '0', intervalLength: '0' }
  };
}

function buildFaucetApproval(opts: {
  approvalId: string;
  title: string;
  description: string;
  tokenId: number;
  intervalMs: string;
  payouts: ResolvedPayout[];
  transferTimes?: { start: string; end: string }[];
  mustPrioritize?: boolean;
  maxNumTransfers?: ReturnType<typeof buildMaxNumTransfers>;
  merkleChallenges?: any[];
  dynamicStoreChallenges?: any[];
  mustOwnTokens?: any[];
}) {
  const tokenIdStr = String(opts.tokenId);
  const approvalCriteria: Record<string, any> = {
    predeterminedBalances: {
      manualBalances: [],
      incrementedBalances: {
        startBalances: [{ amount: '1', tokenIds: [{ start: tokenIdStr, end: tokenIdStr }], ownershipTimes: FOREVER }],
        incrementTokenIdsBy: '0',
        incrementOwnershipTimesBy: '0',
        durationFromTimestamp: opts.intervalMs,
        allowOverrideTimestamp: true,
        recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
        allowOverrideWithAnyValidToken: false,
        allowAmountScaling: false,
        maxScalingMultiplier: '0'
      },
      orderCalculationMethod: {
        useOverallNumTransfers: true,
        usePerToAddressNumTransfers: false,
        usePerFromAddressNumTransfers: false,
        usePerInitiatedByAddressNumTransfers: false,
        useMerkleChallengeLeafIndex: false,
        challengeTrackerId: ''
      }
    },
    coinTransfers: opts.payouts.map((p) => ({
      to: p.recipient,
      coins: [{ amount: p.amount, denom: p.denom }],
      overrideFromWithApproverAddress: false,
      overrideToWithInitiator: false
    })),
    overridesFromOutgoingApprovals: true,
    // Subscriptions must NOT override the recipient's incoming approvals.
    // The frontend's `doesCollectionFollowSubscriptionProtocol()` rejects
    // subscription faucet approvals that override incoming, because the
    // recipient still needs `autoApproveAllIncomingTransfers: true` to
    // gate whether they actually receive the minted token.
    overridesToIncomingApprovals: false
  };

  if (opts.mustPrioritize) {
    approvalCriteria.mustPrioritize = true;
  }
  if (opts.maxNumTransfers) {
    approvalCriteria.maxNumTransfers = opts.maxNumTransfers;
  }
  if (opts.merkleChallenges && opts.merkleChallenges.length > 0) {
    approvalCriteria.merkleChallenges = opts.merkleChallenges;
  }
  if (opts.dynamicStoreChallenges && opts.dynamicStoreChallenges.length > 0) {
    approvalCriteria.dynamicStoreChallenges = opts.dynamicStoreChallenges;
  }
  if (opts.mustOwnTokens && opts.mustOwnTokens.length > 0) {
    approvalCriteria.mustOwnTokens = opts.mustOwnTokens;
  }

  return {
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: 'All',
    approvalId: opts.approvalId,
    ...approvalMetadata(opts.title, opts.description),
    transferTimes: opts.transferTimes ?? FOREVER,
    tokenIds: [{ start: tokenIdStr, end: tokenIdStr }],
    ownershipTimes: FOREVER,
    version: '0',
    approvalCriteria
  };
}

export function buildSubscription(params: SubscriptionParams): any {
  params = parseBuilderInput('subscription', params);

  const isV2Mode =
    (params.plans && params.plans.length > 0) ||
    (params.acceptedCurrencies && params.acceptedCurrencies.length > 0) ||
    !!params.trial ||
    (params.coupons && params.coupons.length > 0) ||
    (params.addOns && params.addOns.length > 0) ||
    !!params.seatPool;

  const defaultIntervalMs = params.interval ? parseDuration(params.interval) : undefined;

  const resolveCollectionMetadataSource = () => {
    const src = metadataFromFlat({
      uri: params.uri,
      name: params.name,
      description: params.description,
      image: params.image
    });
    if (!src) {
      throw new MetadataMissingError('subscription collectionMetadata', ['name', 'image', 'description']);
    }
    return src;
  };

  // ── Pure v1 fast path (100% byte-identical backwards compatibility) ────────
  if (!isV2Mode) {
    if (!defaultIntervalMs) {
      throw new Error('Subscription requires --interval (e.g. "monthly", "annually", "30d")');
    }
    const tiers = params.tiers || 1;
    const { payouts } = resolveSingleDenomPayouts(
      { price: params.price, denom: params.denom, recipient: params.recipient, payouts: params.payouts },
      undefined,
      'Subscription'
    );
    const collectionSource = resolveCollectionMetadataSource();

    const collectionApprovals = [];
    for (let tier = 1; tier <= tiers; tier++) {
      collectionApprovals.push(
        buildFaucetApproval({
          approvalId: `subscription-tier-${tier}`,
          title: 'Subscription Faucet',
          description: 'This is the minting faucet for subscriptions. This sets the price on the collection-level.',
          tokenId: tier,
          intervalMs: defaultIntervalMs,
          payouts
        })
      );
    }

    if (params.transferable) {
      collectionApprovals.push({
        fromListId: '!Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: 'free-transfer',
        ...approvalMetadata('Transferable', 'Allow holders to transfer subscription tokens between addresses.'),
        transferTimes: FOREVER,
        tokenIds: FOREVER,
        ownershipTimes: FOREVER,
        version: '0',
        approvalCriteria: {}
      });
    }

    return buildMsg({
      creator: normalizeCreatorAddress(params.creator),
      collectionApprovals,
      standards: ['Subscriptions'],
      validTokenIds: [{ start: '1', end: String(tiers) }],
      collectionPermissions: {
        ...baselinePermissions(),
        canUpdateCollectionApprovals: params.updatableMint ? [] : [mintLockedCollectionApprovalPermission()]
      },
      invariants: {
        noCustomOwnershipTimes: false,
        maxSupplyPerId: '0',
        noForcefulPostMintTransfers: true,
        disablePoolCreation: false
      },
      defaultBalances: defaultBalances({ autoApproveAllIncomingTransfers: true }),
      collectionMetadata: collectionSource,
      tokenMetadata: [tokenMetadataEntry([{ start: '1', end: String(tiers) }], collectionSource, 'subscription token')]
    });
  }

  // ── v2 heterogeneous plans + multi-currency + trial + coupons + add-ons ───
  const collectionSource = resolveCollectionMetadataSource();
  const collectionApprovals: any[] = [];
  const tokenMetadataEntries: { uri: string; customData: string; tokenIds: any[] }[] = [];
  const baseTierTokenIds: number[] = [];
  const tierInfoById = new Map<
    number,
    { intervalMs: string; primaryDenom: string; primaryRecipient: string; name: string }
  >();
  const usedTokenIds = new Set<number>();
  const usedApprovalIds = new Set<string>();

  const reserveApprovalId = (id: string) => {
    if (usedApprovalIds.has(id)) {
      throw new Error(`Duplicate subscription approvalId "${id}".`);
    }
    usedApprovalIds.add(id);
    return id;
  };

  // Build normalized tier list (either explicit `plans[]` or uniform v1 `tiers` + top-level pricing)
  const resolvedPlans: SubscriptionTierConfig[] =
    params.plans && params.plans.length > 0
      ? params.plans
      : Array.from({ length: params.tiers || 1 }, (_, idx) => ({
          name: `Tier ${idx + 1}`,
          price: params.price,
          denom: params.denom,
          recipient: params.recipient,
          payouts: params.payouts,
          interval: params.interval,
          tokenId: idx + 1,
          acceptedCurrencies: params.acceptedCurrencies
        }));

  const couponTargetTokenIds = new Set<number>((params.coupons ?? []).map((c) => c.tierTokenId));

  let nextAutoTokenId = 1;
  for (let i = 0; i < resolvedPlans.length; i++) {
    const plan = resolvedPlans[i];
    if (!plan.name || !plan.name.trim()) {
      throw new Error(`Subscription plan[${i}] requires a non-empty name.`);
    }

    const tokenId = plan.tokenId !== undefined ? assertPositiveInt(plan.tokenId, `plans[${i}].tokenId`) : nextAutoTokenId;
    if (usedTokenIds.has(tokenId)) {
      throw new Error(`Duplicate subscription tier tokenId ${tokenId}. Each tier must have a unique token ID.`);
    }
    usedTokenIds.add(tokenId);
    baseTierTokenIds.push(tokenId);
    nextAutoTokenId = Math.max(nextAutoTokenId, tokenId + 1);

    // Resolve interval for this tier
    let tierIntervalMs: string;
    if (plan.intervalMs !== undefined) {
      if (!Number.isInteger(plan.intervalMs) || plan.intervalMs <= 0) {
        throw new Error(`plans[${i}].intervalMs must be a positive integer in milliseconds. Got ${plan.intervalMs}.`);
      }
      tierIntervalMs = String(plan.intervalMs);
    } else if (plan.interval) {
      tierIntervalMs = parseDuration(plan.interval);
    } else if (defaultIntervalMs) {
      tierIntervalMs = defaultIntervalMs;
    } else {
      throw new Error(`Subscription plan "${plan.name}" requires intervalMs, interval, or a top-level interval.`);
    }

    // Resolve primary currency payouts
    const primary = resolveSingleDenomPayouts(
      {
        price: plan.price,
        denom: plan.denom,
        recipient: plan.recipient,
        payouts: plan.payouts
      },
      params.recipient,
      `Subscription plan "${plan.name}"`
    );

    const extraCurrencies = plan.acceptedCurrencies ?? [];
    const isMultiCurrency = extraCurrencies.length > 0;
    const seenDenomsForTier = new Set<string>([primary.denom]);

    const tierMaxNumTransfers =
      plan.maxSupply !== undefined || plan.maxPerAddress !== undefined
        ? buildMaxNumTransfers(
            `subscription-tier-${tokenId}`,
            plan.maxSupply !== undefined ? assertPositiveInt(plan.maxSupply, `plans[${i}].maxSupply`) : 0,
            plan.maxPerAddress !== undefined ? assertPositiveInt(plan.maxPerAddress, `plans[${i}].maxPerAddress`) : 0
          )
        : undefined;

    const primaryApprovalId = reserveApprovalId(`subscription-tier-${tokenId}`);
    collectionApprovals.push(
      buildFaucetApproval({
        approvalId: primaryApprovalId,
        title: `${plan.name} (${primary.symbol})`,
        description: `Subscription faucet for ${plan.name} paid in ${primary.symbol}.`,
        tokenId,
        intervalMs: tierIntervalMs,
        payouts: primary.payouts,
        mustPrioritize: isMultiCurrency || couponTargetTokenIds.has(tokenId),
        maxNumTransfers: tierMaxNumTransfers
      })
    );

    tierInfoById.set(tokenId, {
      intervalMs: tierIntervalMs,
      primaryDenom: primary.denom,
      primaryRecipient: primary.payouts[0].recipient,
      name: plan.name
    });

    // Emit parallel single-denom Mint approvals for each accepted secondary currency (mustPrioritize: true)
    for (let cIdx = 0; cIdx < extraCurrencies.length; cIdx++) {
      const currency = extraCurrencies[cIdx];
      const alt = resolveSingleDenomPayouts(
        {
          price: currency.price,
          denom: currency.denom,
          recipient: currency.recipient ?? plan.recipient ?? primary.payouts[0].recipient,
          payouts: currency.payouts
        },
        params.recipient,
        `Subscription plan "${plan.name}" acceptedCurrencies[${cIdx}]`
      );
      if (seenDenomsForTier.has(alt.denom)) {
        throw new Error(
          `Subscription plan "${plan.name}" defines duplicate accepted currency denom "${alt.denom}". Each parallel Mint approval must use a distinct denom.`
        );
      }
      seenDenomsForTier.add(alt.denom);

      const altSlug = sanitizeSlug(alt.symbol || `c${cIdx + 1}`);
      const altApprovalId = reserveApprovalId(`subscription-tier-${tokenId}-${altSlug}`);
      collectionApprovals.push(
        buildFaucetApproval({
          approvalId: altApprovalId,
          title: `${plan.name} (${alt.symbol})`,
          description: `Parallel subscription faucet for ${plan.name} paid in ${alt.symbol}.`,
          tokenId,
          intervalMs: tierIntervalMs,
          payouts: alt.payouts,
          mustPrioritize: true,
          maxNumTransfers: tierMaxNumTransfers
        })
      );
    }

    // Per-tier token metadata (falls back to collectionSource)
    const tierMetaSource = plan.metadata ? metadataFromFlat(plan.metadata) : undefined;
    tokenMetadataEntries.push(
      tokenMetadataEntry(String(tokenId), tierMetaSource ?? collectionSource, `subscription tier "${plan.name}"`)
    );
  }

  // ── Dedicated Trial Token ID ──────────────────────────────────────────────
  let trialTokenId: number | undefined;
  if (params.trial) {
    const trial = params.trial;
    trialTokenId = assertPositiveInt(trial.tokenId, 'trial.tokenId');
    if (usedTokenIds.has(trialTokenId)) {
      throw new Error(
        `Trial tokenId ${trialTokenId} collides with a paid tier token ID. Subscriptions v2 requires a dedicated Trial Token ID separate from paid tier IDs.`
      );
    }
    if (!Number.isInteger(trial.durationMs) || trial.durationMs <= 0) {
      throw new Error(`trial.durationMs must be a positive integer in milliseconds. Got ${trial.durationMs}.`);
    }
    usedTokenIds.add(trialTokenId);

    let trialPayouts: ResolvedPayout[] = [];
    if (trial.price !== undefined && trial.price > 0) {
      const resolvedTrial = resolveSingleDenomPayouts(
        {
          price: trial.price,
          denom: trial.denom ?? params.denom,
          recipient: trial.recipient ?? params.recipient ?? tierInfoById.get(baseTierTokenIds[0])?.primaryRecipient
        },
        params.recipient,
        'Subscription trial'
      );
      trialPayouts = resolvedTrial.payouts;
    } else if (trial.price !== undefined && trial.price < 0) {
      throw new Error(`trial.price must be >= 0. Got ${trial.price}.`);
    }

    const trialApprovalId = reserveApprovalId(`subscription-trial-${trialTokenId}`);
    collectionApprovals.push(
      buildFaucetApproval({
        approvalId: trialApprovalId,
        title: 'Subscription Trial',
        description: 'Dedicated one-time trial pass (1 per address).',
        tokenId: trialTokenId,
        intervalMs: String(trial.durationMs),
        payouts: trialPayouts,
        mustPrioritize: true,
        maxNumTransfers: buildMaxNumTransfers(trialApprovalId, 0, 1)
      })
    );

    const trialMetaSource = trial.metadata ? metadataFromFlat(trial.metadata) : undefined;
    tokenMetadataEntries.push(
      tokenMetadataEntry(String(trialTokenId), trialMetaSource ?? collectionSource, 'subscription trial token')
    );
  }

  // ── Promotional Coupons (merkleChallenges / dynamicStoreChallenges) ───────
  if (params.coupons && params.coupons.length > 0) {
    for (let cIdx = 0; cIdx < params.coupons.length; cIdx++) {
      const coupon = params.coupons[cIdx];
      if (!coupon.id || !coupon.id.trim()) {
        throw new Error(`coupons[${cIdx}].id must be a non-empty string.`);
      }
      const targetTid = assertPositiveInt(coupon.tierTokenId, `coupons[${cIdx}].tierTokenId`);
      const targetTier = tierInfoById.get(targetTid);
      if (!targetTier) {
        throw new Error(
          `coupons[${cIdx}].tierTokenId (${targetTid}) does not match any configured paid tier token ID (${baseTierTokenIds.join(', ')}).`
        );
      }
      const hasMerkle = !!coupon.merkleRoot && coupon.merkleRoot.trim().length > 0;
      const hasDynamic = !!coupon.dynamicStoreId && coupon.dynamicStoreId.trim().length > 0;
      if (!hasMerkle && !hasDynamic) {
        throw new Error(
          `Coupon "${coupon.id}" must specify either merkleRoot (merkleChallenges) or dynamicStoreId (dynamicStoreChallenges).`
        );
      }
      if (coupon.price < 0) {
        throw new Error(`coupons[${cIdx}].price must be >= 0. Got ${coupon.price}.`);
      }

      const couponIntervalMs =
        coupon.intervalMs !== undefined
          ? (() => {
              if (!Number.isInteger(coupon.intervalMs) || coupon.intervalMs <= 0) {
                throw new Error(`coupons[${cIdx}].intervalMs must be a positive integer.`);
              }
              return String(coupon.intervalMs);
            })()
          : targetTier.intervalMs;

      let couponPayouts: ResolvedPayout[] = [];
      if (coupon.price > 0) {
        const resolvedCoupon = resolveSingleDenomPayouts(
          {
            price: coupon.price,
            denom: coupon.denom ?? targetTier.primaryDenom,
            recipient: coupon.recipient ?? targetTier.primaryRecipient
          },
          params.recipient,
          `Subscription coupon "${coupon.id}"`
        );
        couponPayouts = resolvedCoupon.payouts;
      }

      const couponApprovalId = reserveApprovalId(`subscription-coupon-${sanitizeSlug(coupon.id)}`);
      const perAddressCap =
        coupon.maxPerAddress !== undefined
          ? assertPositiveInt(coupon.maxPerAddress, `coupons[${cIdx}].maxPerAddress`)
          : 1;
      const overallCap =
        coupon.maxRedemptions !== undefined
          ? assertPositiveInt(coupon.maxRedemptions, `coupons[${cIdx}].maxRedemptions`)
          : 0;

      const merkleChallenges = hasMerkle
        ? [
            {
              root: coupon.merkleRoot!.trim(),
              expectedProofLength: '0',
              useCreatorAddressAsLeaf: false,
              maxUsesPerLeaf: '1',
              uri: '',
              customData: '',
              challengeTrackerId: coupon.challengeTrackerId?.trim() || couponApprovalId
            }
          ]
        : undefined;

      const dynamicStoreChallenges = hasDynamic
        ? [
            {
              storeId: coupon.dynamicStoreId!.trim(),
              ownershipCheckParty: 'recipient'
            }
          ]
        : undefined;

      const transferTimes =
        coupon.expiresAtMs !== undefined
          ? [{ start: '1', end: String(assertPositiveInt(coupon.expiresAtMs, `coupons[${cIdx}].expiresAtMs`)) }]
          : FOREVER;

      collectionApprovals.push(
        buildFaucetApproval({
          approvalId: couponApprovalId,
          title: `Coupon: ${coupon.id}`,
          description: `Promotional subscription coupon for ${targetTier.name}.`,
          tokenId: targetTid,
          intervalMs: couponIntervalMs,
          payouts: couponPayouts,
          transferTimes,
          mustPrioritize: true,
          maxNumTransfers: buildMaxNumTransfers(couponApprovalId, overallCap, perAddressCap),
          merkleChallenges,
          dynamicStoreChallenges
        })
      );
    }
  }

  // ── Add-On Token IDs (gated by MustOwnTokens on active base tier) ─────────
  if (params.addOns && params.addOns.length > 0) {
    const firstTierInfo = tierInfoById.get(baseTierTokenIds[0])!;
    for (let aIdx = 0; aIdx < params.addOns.length; aIdx++) {
      const addOn = params.addOns[aIdx];
      if (!addOn.name || !addOn.name.trim()) {
        throw new Error(`addOns[${aIdx}].name must be non-empty.`);
      }
      const addOnTid = assertPositiveInt(addOn.tokenId, `addOns[${aIdx}].tokenId`);
      if (usedTokenIds.has(addOnTid)) {
        throw new Error(
          `Add-on "${addOn.name}" tokenId ${addOnTid} collides with an existing tier, trial, or add-on token ID.`
        );
      }
      usedTokenIds.add(addOnTid);

      const requiredBaseIds =
        addOn.requiredBaseTierTokenIds && addOn.requiredBaseTierTokenIds.length > 0
          ? addOn.requiredBaseTierTokenIds.map((id, idx) => {
              const validId = assertPositiveInt(id, `addOns[${aIdx}].requiredBaseTierTokenIds[${idx}]`);
              if (!tierInfoById.has(validId)) {
                throw new Error(
                  `Add-on "${addOn.name}" requires base tier tokenId ${validId}, which is not a configured paid tier (${baseTierTokenIds.join(', ')}).`
                );
              }
              return validId;
            })
          : baseTierTokenIds;

      const addOnIntervalMs =
        addOn.intervalMs !== undefined
          ? (() => {
              if (!Number.isInteger(addOn.intervalMs) || addOn.intervalMs <= 0) {
                throw new Error(`addOns[${aIdx}].intervalMs must be a positive integer.`);
              }
              return String(addOn.intervalMs);
            })()
          : defaultIntervalMs ?? firstTierInfo.intervalMs;

      const mustOwnTokens = [
        {
          collectionId: '0',
          tokenIds: mergeTokenIdRanges(requiredBaseIds),
          amountRange: { start: '1', end: MAX_UINT128 },
          ownershipTimes: FOREVER,
          overrideWithCurrentTime: true,
          mustSatisfyForAllAssets: false,
          ownershipCheckParty: 'recipient'
        }
      ];

      const primaryAddOn = resolveSingleDenomPayouts(
        {
          price: addOn.price,
          denom: addOn.denom,
          recipient: addOn.recipient ?? firstTierInfo.primaryRecipient
        },
        params.recipient,
        `Subscription add-on "${addOn.name}"`
      );

      const addOnApprovalId = reserveApprovalId(`subscription-addon-${addOnTid}`);
      collectionApprovals.push(
        buildFaucetApproval({
          approvalId: addOnApprovalId,
          title: `Add-on: ${addOn.name} (${primaryAddOn.symbol})`,
          description: `Subscription add-on "${addOn.name}" gated by active base tier ownership.`,
          tokenId: addOnTid,
          intervalMs: addOnIntervalMs,
          payouts: primaryAddOn.payouts,
          mustPrioritize: true,
          mustOwnTokens
        })
      );

      const seenAddOnDenoms = new Set<string>([primaryAddOn.denom]);
      for (let cIdx = 0; cIdx < (addOn.acceptedCurrencies ?? []).length; cIdx++) {
        const currency = addOn.acceptedCurrencies![cIdx];
        const alt = resolveSingleDenomPayouts(
          {
            price: currency.price,
            denom: currency.denom,
            recipient: currency.recipient ?? addOn.recipient ?? primaryAddOn.payouts[0].recipient,
            payouts: currency.payouts
          },
          params.recipient,
          `Subscription add-on "${addOn.name}" acceptedCurrencies[${cIdx}]`
        );
        if (seenAddOnDenoms.has(alt.denom)) {
          throw new Error(`Add-on "${addOn.name}" defines duplicate accepted currency denom "${alt.denom}".`);
        }
        seenAddOnDenoms.add(alt.denom);

        const altSlug = sanitizeSlug(alt.symbol || `c${cIdx + 1}`);
        const altAddOnId = reserveApprovalId(`subscription-addon-${addOnTid}-${altSlug}`);
        collectionApprovals.push(
          buildFaucetApproval({
            approvalId: altAddOnId,
            title: `Add-on: ${addOn.name} (${alt.symbol})`,
            description: `Parallel subscription add-on "${addOn.name}" paid in ${alt.symbol}.`,
            tokenId: addOnTid,
            intervalMs: addOnIntervalMs,
            payouts: alt.payouts,
            mustPrioritize: true,
            mustOwnTokens
          })
        );
      }

      const addOnMetaSource = addOn.metadata ? metadataFromFlat(addOn.metadata) : undefined;
      tokenMetadataEntries.push(
        tokenMetadataEntry(String(addOnTid), addOnMetaSource ?? collectionSource, `subscription add-on "${addOn.name}"`)
      );
    }
  }

  // ── Transferability / B2B Team Seat Pool ──────────────────────────────────
  if (params.transferable) {
    collectionApprovals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: reserveApprovalId('free-transfer'),
      ...approvalMetadata('Transferable', 'Allow holders to transfer subscription tokens between addresses.'),
      transferTimes: FOREVER,
      tokenIds: FOREVER,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {}
    });
  } else if (params.seatPool && params.seatPool.enabled !== false) {
    // Use `fromListId: '!Mint'` so both initial Org -> Employee seat distribution and
    // Org-initiated seat reassignment are authorized by the collection approval.
    // When `orgAddress` is configured, `initiatedByListId` restricts initiation strictly to the org
    // (while `invariants.noForcefulPostMintTransfers: true` still requires the departing holder's
    // outgoing approval before reclaiming a seat).
    const initiatorListId = params.seatPool.orgAddress?.trim() || 'All';
    collectionApprovals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: initiatorListId,
      approvalId: reserveApprovalId('team-seat-assignment'),
      ...approvalMetadata(
        'Team Seat Assignment',
        'Allows organization seat pool holders to assign and reassign subscription seats to team members.'
      ),
      transferTimes: FOREVER,
      tokenIds: mergeTokenIdRanges(baseTierTokenIds),
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {}
    });
  }

  const validTokenIds = mergeTokenIdRanges(Array.from(usedTokenIds));
  if (
    validTokenIds.length !== 1 ||
    validTokenIds[0].start !== '1' ||
    validTokenIds[0].end !== String(usedTokenIds.size)
  ) {
    throw new Error(
      `Subscription token IDs must be contiguous 1..=${usedTokenIds.size} for on-chain VerifiedStandards compatibility (got ranges: ${validTokenIds.map((r) => `${r.start}-${r.end}`).join(', ')}).`
    );
  }

  return buildMsg({
    creator: normalizeCreatorAddress(params.creator),
    collectionApprovals,
    standards: ['Subscriptions'],
    validTokenIds,
    collectionPermissions: {
      ...baselinePermissions(),
      canUpdateCollectionApprovals: params.updatableMint ? [] : [mintLockedCollectionApprovalPermission()]
    },
    invariants: {
      noCustomOwnershipTimes: false,
      maxSupplyPerId: '0',
      noForcefulPostMintTransfers: true,
      disablePoolCreation: false
    },
    defaultBalances: defaultBalances({ autoApproveAllIncomingTransfers: true }),
    collectionMetadata: collectionSource,
    tokenMetadata: tokenMetadataEntries
  });
}
