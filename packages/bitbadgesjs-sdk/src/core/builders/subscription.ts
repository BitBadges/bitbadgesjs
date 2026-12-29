/**
 * Subscription builder — creates a MsgUniversalUpdateCollection for recurring subscription tokens.
 * Supports both Subscriptions v1 (homogeneous tiers, backwards-compatible) and Subscriptions v2
 * (heterogeneous tiers, atomic P1 upgrade matrices, isolated trials, B2B seat scaling, add-ons, coupons).
 *
 * @module core/builders/subscription
 */
import { parseBuilderInput } from './input-schemas.js';
import {
  BURN_ADDRESS,
  FOREVER,
  MAX_UINT64,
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
import {
  SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET,
  SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET,
  SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET,
  TIME_PRORATION_MODE
} from '../subscriptions-v2.js';

export interface SubscriptionPayout {
  recipient: string; // bb1... payout address
  amount: number; // display units per interval
  denom: string; // USDC, BADGE
}

export interface SubscriptionTierConfig {
  /** Human-readable tier name (e.g. "Basic", "Pro", "Enterprise"). */
  name: string;
  /** Optional tier description. */
  description?: string;
  /** Tier price in display units (use with top-level or tier-level denom & recipient, OR specify payouts[]). */
  price?: number;
  /** Optional tier-specific coin symbol or denom (defaults to top-level denom). */
  denom?: string;
  /** Optional tier-specific payout address (defaults to top-level recipient). */
  recipient?: string;
  /** Optional multi-recipient revenue split payouts for this tier. */
  payouts?: SubscriptionPayout[];
  /** Optional tier-specific billing interval (defaults to top-level interval). */
  interval?: string;
  /** Enable B2B per-seat quantity scaling (allowAmountScaling + mid-cycle seat top-up approval). */
  seatsEnabled?: boolean;
  /** Maximum seats per transfer when seatsEnabled is true (default 100). */
  maxSeats?: number;
  /** Optional minimum coin floor (display units) for mid-cycle LINEAR_CEIL seat top-ups. */
  seatTopUpMinAmount?: number;
  /** Optional per-tier token metadata URI. */
  uri?: string;
}

export interface SubscriptionTrialConfig {
  /** 1-based tier index this trial previews (mints isolated Trial Token ID 1000 + tierIndex). */
  tierIndex: number;
  /** Trial duration shorthand (e.g. "7d", "14d"). */
  duration: string;
  /** Optional intro trial price in display units (default 0 = free trial). */
  price?: number;
  /** Optional coin symbol/denom for paid intro trials (defaults to tier denom). */
  denom?: string;
  /** Optional payout recipient for paid intro trials (defaults to tier recipient). */
  recipient?: string;
  /** Optional trial display name. */
  name?: string;
  /** Optional trial token metadata URI. */
  uri?: string;
}

export interface SubscriptionAddOnConfig {
  /** Human-readable add-on name (e.g. "+100GB Storage", "Dedicated Support"). */
  name: string;
  /** Add-on price per billing cycle in display units. */
  price: number;
  /** Coin symbol or denom (defaults to top-level denom). */
  denom?: string;
  /** Payout recipient address (defaults to top-level recipient). */
  recipient?: string;
  /** Billing interval for the add-on (defaults to top-level interval). */
  interval?: string;
  /** If true, add-on uses TimeWindowBounds + LINEAR_CEIL proration to co-term with active base plan. */
  coTermed?: boolean;
  /** Optional minimum coin floor (display units) when coTermed is true. */
  minCoinAmount?: number;
  /** Optional add-on token metadata URI. */
  uri?: string;
}

export interface SubscriptionCouponConfig {
  /** 1-based tier index this promo coupon applies to (mints isolated Promo Token ID 3000 + idx). */
  tierIndex: number;
  /** Promotional first-cycle price in display units. */
  discountPrice: number;
  /** 64-character SHA-256 hex merkle root of hashed coupon codes / allowlist. */
  merkleRoot: string;
  /** Optional overall redemption cap across all users (0 = unlimited). */
  maxRedemptions?: number;
  /** Optional promo description/name. */
  name?: string;
  /** Optional promo token metadata URI. */
  uri?: string;
}

export interface SubscriptionParams {
  interval: string; // "daily", "monthly", "annually", or duration shorthand
  /** Single payout — use this OR payouts[] */
  price?: number;
  denom?: string;
  recipient?: string;
  /** Multiple payouts per interval — use this OR price/denom/recipient */
  payouts?: SubscriptionPayout[];
  tiers?: number; // number of tiers, default 1 (v1 shorthand)
  /** Protocol version: '1' (default when no v2 features specified) or '2' (atomic upgrades, seats, trials, add-ons). */
  version?: '1' | '2';
  /** Subscriptions v2: heterogeneous tier definitions (one Token ID 1..N per entry). */
  tierConfigs?: SubscriptionTierConfig[];
  /** Subscriptions v2: atomic mid-period upgrade proration policy ('full-period-diff' = BB-146 CEIL_PERIODS default, 'time-prorated' = LINEAR_CEIL, 'none'). */
  upgradePolicy?: 'full-period-diff' | 'time-prorated' | 'none';
  /** Optional minimum coin floor in display units for 'time-prorated' upgrades. */
  minUpgradeCoinAmount?: number;
  /** Subscriptions v2: isolated free or intro-priced trials (Token ID 1000 + tierIndex; never upgradeable into paid credit). */
  trials?: SubscriptionTrialConfig[];
  /** Subscriptions v2: gated add-ons requiring an active base tier (Token ID 2000 + k). */
  addOns?: SubscriptionAddOnConfig[];
  /** Subscriptions v2: merkle-gated promotional discount coupons (isolated Token ID 3000 + k). */
  coupons?: SubscriptionCouponConfig[];
  /** Subscriptions v2: enable B2B per-seat scaling (allowAmountScaling + seat top-up approvals) across tiers. */
  seatsEnabled?: boolean;
  /** Subscriptions v2: default max seats per transfer when seatsEnabled is true (default 100). */
  maxSeats?: number;
  transferable?: boolean; // allow post-mint P2P transfers of subscription tokens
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

interface ResolvedPayoutEntry {
  recipient: string;
  amount: string;
  denom: string;
  decimals: number;
}

interface ResolvedTier {
  tokenId: number;
  name: string;
  description?: string;
  intervalMs: string;
  payouts: ResolvedPayoutEntry[];
  denom: string;
  decimals: number;
  totalBaseAmount: bigint;
  seatsEnabled: boolean;
  maxSeats: number;
  seatTopUpMinAmount?: number;
  uri?: string;
}

const DEFAULT_ORDER_CALCULATION_METHOD = {
  useOverallNumTransfers: true,
  usePerToAddressNumTransfers: false,
  usePerFromAddressNumTransfers: false,
  usePerInitiatedByAddressNumTransfers: false,
  useMerkleChallengeLeafIndex: false,
  challengeTrackerId: ''
};

function resolvePayoutList(
  payoutsInput: SubscriptionPayout[] | undefined,
  price: number | undefined,
  denom: string | undefined,
  recipient: string | undefined,
  context: string
): { payouts: ResolvedPayoutEntry[]; denom: string; decimals: number; totalBaseAmount: bigint } {
  const resolved: ResolvedPayoutEntry[] = [];
  if (payoutsInput && payoutsInput.length > 0) {
    for (const p of payoutsInput) {
      const coin = resolveCoin(p.denom);
      resolved.push({
        recipient: p.recipient,
        amount: toBaseUnits(p.amount, coin.decimals),
        denom: coin.denom,
        decimals: coin.decimals
      });
    }
  } else if (price !== undefined && denom && recipient) {
    const coin = resolveCoin(denom);
    resolved.push({
      recipient,
      amount: toBaseUnits(price, coin.decimals),
      denom: coin.denom,
      decimals: coin.decimals
    });
  } else {
    throw new Error(`${context} requires either --price/--denom/--recipient or --payouts array`);
  }

  const uniqueDenoms = Array.from(new Set(resolved.map((p) => p.denom)));
  if (uniqueDenoms.length > 1) {
    throw new Error(
      `${context} must use a single denom across all payouts. Got ${uniqueDenoms.length}: ${uniqueDenoms.join(', ')}. Use one shared denom (e.g. all in USDC) or split into separate subscription collections.`
    );
  }

  const totalBaseAmount = resolved.reduce((acc, p) => acc + BigInt(p.amount), 0n);
  return {
    payouts: resolved,
    denom: resolved[0].denom,
    decimals: resolved[0].decimals,
    totalBaseAmount
  };
}

function computeDeltaPayouts(fromTier: ResolvedTier, toTier: ResolvedTier): { recipient: string; amount: string; denom: string }[] {
  const totalDelta = toTier.totalBaseAmount - fromTier.totalBaseAmount;
  if (totalDelta <= 0n) return [];

  // Exact per-recipient diff when both tiers share identical ordered recipient sets with non-negative deltas
  if (
    fromTier.payouts.length === toTier.payouts.length &&
    fromTier.payouts.every((fp, i) => fp.recipient === toTier.payouts[i].recipient && BigInt(toTier.payouts[i].amount) >= BigInt(fp.amount))
  ) {
    return toTier.payouts
      .map((tp, i) => ({
        recipient: tp.recipient,
        amount: (BigInt(tp.amount) - BigInt(fromTier.payouts[i].amount)).toString(),
        denom: tp.denom
      }))
      .filter((entry) => BigInt(entry.amount) > 0n);
  }

  // Otherwise distribute totalDelta proportionally across target tier's payout splits (remainder to primary recipient)
  const out: { recipient: string; amount: string; denom: string }[] = [];
  let allocated = 0n;
  for (let i = 0; i < toTier.payouts.length; i++) {
    const tp = toTier.payouts[i];
    if (i === toTier.payouts.length - 1) {
      const rem = totalDelta - allocated;
      if (rem > 0n) out.push({ recipient: tp.recipient, amount: rem.toString(), denom: tp.denom });
    } else {
      const share = (totalDelta * BigInt(tp.amount)) / toTier.totalBaseAmount;
      allocated += share;
      if (share > 0n) out.push({ recipient: tp.recipient, amount: share.toString(), denom: tp.denom });
    }
  }
  return out;
}

function mergeTokenIdRanges(tokenIds: number[]): { start: string; end: string }[] {
  const sorted = Array.from(new Set(tokenIds)).sort((a, b) => a - b);
  const ranges: { start: string; end: string }[] = [];
  for (const id of sorted) {
    const prev = ranges[ranges.length - 1];
    if (prev && Number(prev.end) + 1 === id) {
      prev.end = String(id);
    } else {
      ranges.push({ start: String(id), end: String(id) });
    }
  }
  return ranges;
}

export function buildSubscription(params: SubscriptionParams): any {
  params = parseBuilderInput('subscription', params);
  const defaultIntervalMs = parseDuration(params.interval);

  const isV2 =
    params.version === '2' ||
    (params.tierConfigs !== undefined && params.tierConfigs.length > 0) ||
    params.upgradePolicy !== undefined ||
    (params.trials !== undefined && params.trials.length > 0) ||
    (params.addOns !== undefined && params.addOns.length > 0) ||
    (params.coupons !== undefined && params.coupons.length > 0) ||
    params.seatsEnabled === true;

  // ── v1 Path (100% byte-for-byte backwards compatible) ─────────────────────
  if (!isV2) {
    const tiers = params.tiers || 1;
    const { payouts } = resolvePayoutList(params.payouts, params.price, params.denom, params.recipient, 'Subscription');

    const collectionApprovals = [];

    for (let tier = 1; tier <= tiers; tier++) {
      collectionApprovals.push({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: `subscription-tier-${tier}`,
        ...approvalMetadata('Subscription Faucet', 'This is the minting faucet for subscriptions. This sets the price on the collection-level.'),
        transferTimes: FOREVER,
        tokenIds: [{ start: String(tier), end: String(tier) }],
        ownershipTimes: FOREVER,
        version: '0',
        approvalCriteria: {
          predeterminedBalances: {
            manualBalances: [],
            incrementedBalances: {
              startBalances: [{ amount: '1', tokenIds: [{ start: String(tier), end: String(tier) }], ownershipTimes: FOREVER }],
              incrementTokenIdsBy: '0',
              incrementOwnershipTimesBy: '0',
              durationFromTimestamp: defaultIntervalMs,
              allowOverrideTimestamp: true,
              recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
              allowOverrideWithAnyValidToken: false,
              allowAmountScaling: false,
              maxScalingMultiplier: '0'
            },
            orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
          },
          coinTransfers: payouts.map((p) => ({
            to: p.recipient,
            coins: [{ amount: p.amount, denom: p.denom }],
            overrideFromWithApproverAddress: false,
            overrideToWithInitiator: false
          })),
          overridesFromOutgoingApprovals: true,
          overridesToIncomingApprovals: false
        }
      });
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

    const collectionSource = metadataFromFlat({
      uri: params.uri,
      name: params.name,
      description: params.description,
      image: params.image
    });
    if (!collectionSource) {
      throw new MetadataMissingError('subscription collectionMetadata', ['name', 'image', 'description']);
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

  // ── v2 Path (Heterogeneous tiers, atomic P1 upgrades, trials, seats, add-ons, coupons) ──
  const collectionSource = metadataFromFlat({
    uri: params.uri,
    name: params.name,
    description: params.description,
    image: params.image
  });
  if (!collectionSource) {
    throw new MetadataMissingError('subscription collectionMetadata', ['name', 'image', 'description']);
  }

  const globalSeatsEnabled = params.seatsEnabled === true;
  const globalMaxSeats = params.maxSeats ?? 100;
  if (globalSeatsEnabled && (!Number.isInteger(globalMaxSeats) || globalMaxSeats < 1)) {
    throw new Error(`maxSeats must be a positive integer when seatsEnabled is true (got ${globalMaxSeats})`);
  }

  const resolvedTiers: ResolvedTier[] = [];
  if (params.tierConfigs && params.tierConfigs.length > 0) {
    if (params.tierConfigs.length >= Number(SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET)) {
      throw new Error(`Subscriptions v2 supports up to ${Number(SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET) - 1} paid base tiers.`);
    }
    params.tierConfigs.forEach((tc, index) => {
      const tokenId = index + 1;
      const tierIntervalMs = tc.interval ? parseDuration(tc.interval) : defaultIntervalMs;
      const resolved = resolvePayoutList(
        tc.payouts ?? params.payouts,
        tc.price ?? params.price,
        tc.denom ?? params.denom,
        tc.recipient ?? params.recipient,
        `Subscription tier ${tokenId} ("${tc.name}")`
      );
      const seatsEnabled = tc.seatsEnabled ?? globalSeatsEnabled;
      const maxSeats = tc.maxSeats ?? globalMaxSeats;
      if (seatsEnabled && (!Number.isInteger(maxSeats) || maxSeats < 1)) {
        throw new Error(`Tier ${tokenId} maxSeats must be a positive integer (got ${maxSeats})`);
      }
      resolvedTiers.push({
        tokenId,
        name: tc.name,
        description: tc.description,
        intervalMs: tierIntervalMs,
        payouts: resolved.payouts,
        denom: resolved.denom,
        decimals: resolved.decimals,
        totalBaseAmount: resolved.totalBaseAmount,
        seatsEnabled,
        maxSeats,
        seatTopUpMinAmount: tc.seatTopUpMinAmount,
        uri: tc.uri
      });
    });
  } else {
    const tiers = params.tiers || 1;
    const resolved = resolvePayoutList(params.payouts, params.price, params.denom, params.recipient, 'Subscription');
    for (let tier = 1; tier <= tiers; tier++) {
      resolvedTiers.push({
        tokenId: tier,
        name: tiers === 1 ? 'Subscription' : `Tier ${tier}`,
        intervalMs: defaultIntervalMs,
        payouts: resolved.payouts,
        denom: resolved.denom,
        decimals: resolved.decimals,
        totalBaseAmount: resolved.totalBaseAmount,
        seatsEnabled: globalSeatsEnabled,
        maxSeats: globalMaxSeats
      });
    }
  }

  const collectionApprovals: any[] = [];
  const allValidTokenIds: number[] = [];
  const tokenMetadataEntries: any[] = [];

  // 1. Base Tier Faucets (+ optional mid-cycle B2B Seat Top-Up approvals)
  for (const tier of resolvedTiers) {
    const tid = String(tier.tokenId);
    allValidTokenIds.push(tier.tokenId);

    collectionApprovals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: `subscription-tier-${tier.tokenId}`,
      ...approvalMetadata(
        `${tier.name} Faucet`,
        tier.description ?? `Subscriptions v2 minting faucet for ${tier.name}.`
      ),
      transferTimes: FOREVER,
      tokenIds: [{ start: tid, end: tid }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        predeterminedBalances: {
          manualBalances: [],
          incrementedBalances: {
            startBalances: [{ amount: '1', tokenIds: [{ start: tid, end: tid }], ownershipTimes: FOREVER }],
            incrementTokenIdsBy: '0',
            incrementOwnershipTimesBy: '0',
            durationFromTimestamp: tier.intervalMs,
            allowOverrideTimestamp: true,
            recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
            allowOverrideWithAnyValidToken: false,
            allowAmountScaling: tier.seatsEnabled,
            maxScalingMultiplier: tier.seatsEnabled ? String(tier.maxSeats) : '0'
          },
          orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
        },
        coinTransfers: tier.payouts.map((p) => ({
          to: p.recipient,
          coins: [{ amount: p.amount, denom: p.denom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        })),
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: false
      }
    });

    if (tier.seatsEnabled) {
      const seatMinBase =
        tier.seatTopUpMinAmount !== undefined ? toBaseUnits(tier.seatTopUpMinAmount, tier.decimals) : '0';
      collectionApprovals.push({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: `subscription-seats-topup-${tier.tokenId}`,
        ...approvalMetadata(
          `${tier.name} Mid-Cycle Seat Top-Up`,
          `Add prorated seats to an active ${tier.name} subscription over the remaining billing period.`
        ),
        transferTimes: FOREVER,
        tokenIds: [{ start: tid, end: tid }],
        ownershipTimes: FOREVER,
        version: '0',
        approvalCriteria: {
          mustPrioritize: true,
          mustOwnTokens: [
            {
              collectionId: '0',
              tokenIds: [{ start: tid, end: tid }],
              amountRange: { start: '1', end: MAX_UINT64 },
              ownershipTimes: FOREVER,
              overrideWithCurrentTime: true,
              mustSatisfyForAllAssets: true,
              ownershipCheckParty: 'recipient'
            }
          ],
          predeterminedBalances: {
            manualBalances: [],
            incrementedBalances: {
              startBalances: [{ amount: '1', tokenIds: [{ start: tid, end: tid }], ownershipTimes: FOREVER }],
              incrementTokenIdsBy: '0',
              incrementOwnershipTimesBy: '0',
              durationFromTimestamp: '0',
              allowOverrideTimestamp: false,
              recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
              allowOverrideWithAnyValidToken: false,
              allowAmountScaling: true,
              maxScalingMultiplier: String(tier.maxSeats),
              timeWindowBounds: {
                minDurationMs: '1',
                maxDurationMs: tier.intervalMs,
                referenceDurationMs: tier.intervalMs,
                requireStartAtOrAfterNow: true,
                maxStartDriftMs: '60000',
                allowPrecalcFromSurrender: false
              }
            },
            orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
          },
          coinTransfers: tier.payouts.map((p) => ({
            to: p.recipient,
            coins: [{ amount: p.amount, denom: p.denom }],
            overrideFromWithApproverAddress: false,
            overrideToWithInitiator: false,
            prorationMode: TIME_PRORATION_MODE.LINEAR_CEIL,
            minCoinAmount: seatMinBase
          })),
          overridesFromOutgoingApprovals: true,
          overridesToIncomingApprovals: false
        }
      });
    }

    if (tier.uri) {
      tokenMetadataEntries.push(
        tokenMetadataEntry([{ start: tid, end: tid }], { uri: tier.uri }, `${tier.name} token`)
      );
    }
  }

  // 2. Atomic Mid-Period Upgrade Matrix (Primitive P1)
  const upgradePolicy = params.upgradePolicy ?? (resolvedTiers.length >= 2 ? 'full-period-diff' : 'none');
  if (upgradePolicy !== 'none' && resolvedTiers.length >= 2) {
    const prorationMode =
      upgradePolicy === 'time-prorated' ? TIME_PRORATION_MODE.LINEAR_CEIL : TIME_PRORATION_MODE.CEIL_PERIODS;

    for (let i = 0; i < resolvedTiers.length; i++) {
      for (let j = 0; j < resolvedTiers.length; j++) {
        if (i === j) continue;
        const fromTier = resolvedTiers[i];
        const toTier = resolvedTiers[j];
        if (fromTier.denom !== toTier.denom) continue;
        if (fromTier.intervalMs !== toTier.intervalMs) continue;
        if (toTier.totalBaseAmount <= fromTier.totalBaseAmount) continue;

        const deltaPayouts = computeDeltaPayouts(fromTier, toTier);
        if (deltaPayouts.length === 0) continue;

        const minCoinBase =
          upgradePolicy === 'time-prorated' && params.minUpgradeCoinAmount !== undefined
            ? toBaseUnits(params.minUpgradeCoinAmount, toTier.decimals)
            : '0';

        const bothSeats = fromTier.seatsEnabled && toTier.seatsEnabled;
        const sharedMaxSeats = bothSeats ? Math.min(fromTier.maxSeats, toTier.maxSeats) : 0;

        collectionApprovals.push({
          fromListId: 'Mint',
          toListId: 'All',
          initiatedByListId: 'All',
          approvalId: `subscription-upgrade-${fromTier.tokenId}-to-${toTier.tokenId}`,
          ...approvalMetadata(
            `Upgrade ${fromTier.name} → ${toTier.name}`,
            `Atomically surrender remaining ${fromTier.name} ownership and mint ${toTier.name} for the exact same periodEnd (${upgradePolicy}).`
          ),
          transferTimes: FOREVER,
          tokenIds: [{ start: String(toTier.tokenId), end: String(toTier.tokenId) }],
          ownershipTimes: FOREVER,
          version: '0',
          approvalCriteria: {
            mustPrioritize: true,
            requireToEqualsInitiatedBy: true,
            requiredTokenSurrenders: [
              {
                collectionId: '0',
                tokenIds: [{ start: String(fromTier.tokenId), end: String(fromTier.tokenId) }],
                amount: '1',
                fromParty: 'initiator',
                toAddress: BURN_ADDRESS,
                matchTransferOwnershipTimes: true,
                mustExhaustFutureOwnership: true
              }
            ],
            predeterminedBalances: {
              manualBalances: [],
              incrementedBalances: {
                startBalances: [
                  {
                    amount: '1',
                    tokenIds: [{ start: String(toTier.tokenId), end: String(toTier.tokenId) }],
                    ownershipTimes: FOREVER
                  }
                ],
                incrementTokenIdsBy: '0',
                incrementOwnershipTimesBy: '0',
                durationFromTimestamp: '0',
                allowOverrideTimestamp: false,
                recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
                allowOverrideWithAnyValidToken: false,
                allowAmountScaling: bothSeats,
                maxScalingMultiplier: bothSeats ? String(sharedMaxSeats) : '0',
                timeWindowBounds: {
                  minDurationMs: '1',
                  maxDurationMs: '0',
                  referenceDurationMs: toTier.intervalMs,
                  requireStartAtOrAfterNow: true,
                  maxStartDriftMs: '0',
                  allowPrecalcFromSurrender: true
                }
              },
              orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
            },
            coinTransfers: deltaPayouts.map((p) => ({
              to: p.recipient,
              coins: [{ amount: p.amount, denom: p.denom }],
              overrideFromWithApproverAddress: false,
              overrideToWithInitiator: false,
              prorationMode,
              minCoinAmount: minCoinBase
            })),
            overridesFromOutgoingApprovals: true,
            overridesToIncomingApprovals: false
          }
        });
      }
    }
  }

  // 3. Isolated Trials (Token ID 1000 + tierIndex — BB-146 anti-credit-laundering separation)
  if (params.trials && params.trials.length > 0) {
    const seenTrialTiers = new Set<number>();
    for (const trial of params.trials) {
      if (!Number.isInteger(trial.tierIndex) || trial.tierIndex < 1 || trial.tierIndex > resolvedTiers.length) {
        throw new Error(`Trial tierIndex ${trial.tierIndex} is out of bounds (1..${resolvedTiers.length}).`);
      }
      if (seenTrialTiers.has(trial.tierIndex)) {
        throw new Error(`Duplicate trial configured for tierIndex ${trial.tierIndex}.`);
      }
      seenTrialTiers.add(trial.tierIndex);

      const baseTier = resolvedTiers[trial.tierIndex - 1];
      const trialTokenId = Number(SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET) + trial.tierIndex;
      const tid = String(trialTokenId);
      const trialDurationMs = parseDuration(trial.duration);
      allValidTokenIds.push(trialTokenId);

      const trialCoinTransfers: any[] = [];
      if (trial.price !== undefined && trial.price > 0) {
        const coin = resolveCoin(trial.denom ?? params.denom ?? baseTier.denom);
        const recipient = trial.recipient ?? params.recipient ?? baseTier.payouts[0].recipient;
        trialCoinTransfers.push({
          to: recipient,
          coins: [{ amount: toBaseUnits(trial.price, coin.decimals), denom: coin.denom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        });
      }

      collectionApprovals.push({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: `subscription-trial-${trial.tierIndex}`,
        ...approvalMetadata(
          trial.name ?? `${baseTier.name} Trial`,
          `One-time isolated trial for ${baseTier.name} (Token ID ${tid}; excluded from paid upgrade credit).`
        ),
        transferTimes: FOREVER,
        tokenIds: [{ start: tid, end: tid }],
        ownershipTimes: FOREVER,
        version: '0',
        approvalCriteria: {
          predeterminedBalances: {
            manualBalances: [],
            incrementedBalances: {
              startBalances: [{ amount: '1', tokenIds: [{ start: tid, end: tid }], ownershipTimes: FOREVER }],
              incrementTokenIdsBy: '0',
              incrementOwnershipTimesBy: '0',
              durationFromTimestamp: trialDurationMs,
              allowOverrideTimestamp: true,
              recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
              allowOverrideWithAnyValidToken: false,
              allowAmountScaling: false,
              maxScalingMultiplier: '0'
            },
            orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
          },
          maxNumTransfers: {
            overallMaxNumTransfers: '0',
            perToAddressMaxNumTransfers: '1',
            perFromAddressMaxNumTransfers: '0',
            perInitiatedByAddressMaxNumTransfers: '0',
            amountTrackerId: `subscription-trial-${trial.tierIndex}`,
            resetTimeIntervals: { startTime: '0', intervalLength: '0' }
          },
          coinTransfers: trialCoinTransfers,
          overridesFromOutgoingApprovals: true,
          overridesToIncomingApprovals: false
        }
      });

      if (trial.uri) {
        tokenMetadataEntries.push(
          tokenMetadataEntry([{ start: tid, end: tid }], { uri: trial.uri }, `${baseTier.name} trial token`)
        );
      }
    }
  }

  // 4. Add-ons (Token ID 2000 + k, gated by MustOwnTokens on active base tier)
  if (params.addOns && params.addOns.length > 0) {
    const baseRange = [{ start: '1', end: String(resolvedTiers.length) }];
    params.addOns.forEach((addOn, idx) => {
      const addOnIndex = idx + 1;
      const addOnTokenId = Number(SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET) + addOnIndex;
      const tid = String(addOnTokenId);
      const addOnIntervalMs = addOn.interval ? parseDuration(addOn.interval) : defaultIntervalMs;
      const resolved = resolvePayoutList(
        undefined,
        addOn.price,
        addOn.denom ?? params.denom ?? resolvedTiers[0].denom,
        addOn.recipient ?? params.recipient ?? resolvedTiers[0].payouts[0].recipient,
        `Subscription add-on ${addOnIndex} ("${addOn.name}")`
      );
      allValidTokenIds.push(addOnTokenId);

      const minCoinBase =
        addOn.coTermed && addOn.minCoinAmount !== undefined
          ? toBaseUnits(addOn.minCoinAmount, resolved.decimals)
          : '0';

      collectionApprovals.push({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: `subscription-addon-${addOnIndex}`,
        ...approvalMetadata(addOn.name, `Subscription add-on requiring an active base tier.`),
        transferTimes: FOREVER,
        tokenIds: [{ start: tid, end: tid }],
        ownershipTimes: FOREVER,
        version: '0',
        approvalCriteria: {
          mustOwnTokens: [
            {
              collectionId: '0',
              tokenIds: baseRange,
              amountRange: { start: '1', end: MAX_UINT64 },
              ownershipTimes: FOREVER,
              overrideWithCurrentTime: true,
              mustSatisfyForAllAssets: false,
              ownershipCheckParty: 'recipient'
            }
          ],
          predeterminedBalances: {
            manualBalances: [],
            incrementedBalances: {
              startBalances: [{ amount: '1', tokenIds: [{ start: tid, end: tid }], ownershipTimes: FOREVER }],
              incrementTokenIdsBy: '0',
              incrementOwnershipTimesBy: '0',
              durationFromTimestamp: addOn.coTermed ? '0' : addOnIntervalMs,
              allowOverrideTimestamp: !addOn.coTermed,
              recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
              allowOverrideWithAnyValidToken: false,
              allowAmountScaling: false,
              maxScalingMultiplier: '0',
              ...(addOn.coTermed
                ? {
                    timeWindowBounds: {
                      minDurationMs: '1',
                      maxDurationMs: addOnIntervalMs,
                      referenceDurationMs: addOnIntervalMs,
                      requireStartAtOrAfterNow: true,
                      maxStartDriftMs: '60000',
                      allowPrecalcFromSurrender: false
                    }
                  }
                : {})
            },
            orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
          },
          coinTransfers: resolved.payouts.map((p) => ({
            to: p.recipient,
            coins: [{ amount: p.amount, denom: p.denom }],
            overrideFromWithApproverAddress: false,
            overrideToWithInitiator: false,
            ...(addOn.coTermed
              ? { prorationMode: TIME_PRORATION_MODE.LINEAR_CEIL, minCoinAmount: minCoinBase }
              : {})
          })),
          overridesFromOutgoingApprovals: true,
          overridesToIncomingApprovals: false
        }
      });

      if (addOn.uri) {
        tokenMetadataEntries.push(
          tokenMetadataEntry([{ start: tid, end: tid }], { uri: addOn.uri }, `${addOn.name} add-on token`)
        );
      }
    });
  }

  // 5. Promo Coupons (isolated Token ID 3000 + k, merkle-gated, anti-credit-laundering safe)
  if (params.coupons && params.coupons.length > 0) {
    params.coupons.forEach((coupon, idx) => {
      if (!Number.isInteger(coupon.tierIndex) || coupon.tierIndex < 1 || coupon.tierIndex > resolvedTiers.length) {
        throw new Error(`Coupon tierIndex ${coupon.tierIndex} is out of bounds (1..${resolvedTiers.length}).`);
      }
      if (!/^[a-fA-F0-9]{64}$/.test(coupon.merkleRoot)) {
        throw new Error(`Coupon merkleRoot must be a 64-character SHA-256 hex string (got "${coupon.merkleRoot}").`);
      }
      const baseTier = resolvedTiers[coupon.tierIndex - 1];
      const couponIndex = idx + 1;
      const couponTokenId = Number(SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET) + couponIndex;
      const tid = String(couponTokenId);
      allValidTokenIds.push(couponTokenId);

      const promoCoinTransfers: any[] = [];
      if (coupon.discountPrice > 0) {
        promoCoinTransfers.push({
          to: baseTier.payouts[0].recipient,
          coins: [{ amount: toBaseUnits(coupon.discountPrice, baseTier.decimals), denom: baseTier.denom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        });
      }

      collectionApprovals.push({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: `subscription-coupon-${couponIndex}`,
        ...approvalMetadata(
          coupon.name ?? `${baseTier.name} Promo Coupon`,
          `Merkle-gated promotional first cycle for ${baseTier.name} (isolated Token ID ${tid}).`
        ),
        transferTimes: FOREVER,
        tokenIds: [{ start: tid, end: tid }],
        ownershipTimes: FOREVER,
        version: '0',
        approvalCriteria: {
          merkleChallenges: [
            {
              root: coupon.merkleRoot,
              expectedProofLength: '0',
              useCreatorAddressAsLeaf: false,
              maxUsesPerLeaf: '1',
              uri: '',
              customData: '',
              challengeTrackerId: `subscription-coupon-${couponIndex}`,
              leafSigner: ''
            }
          ],
          predeterminedBalances: {
            manualBalances: [],
            incrementedBalances: {
              startBalances: [{ amount: '1', tokenIds: [{ start: tid, end: tid }], ownershipTimes: FOREVER }],
              incrementTokenIdsBy: '0',
              incrementOwnershipTimesBy: '0',
              durationFromTimestamp: baseTier.intervalMs,
              allowOverrideTimestamp: true,
              recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
              allowOverrideWithAnyValidToken: false,
              allowAmountScaling: false,
              maxScalingMultiplier: '0'
            },
            orderCalculationMethod: DEFAULT_ORDER_CALCULATION_METHOD
          },
          maxNumTransfers: {
            overallMaxNumTransfers: String(coupon.maxRedemptions ?? 0),
            perToAddressMaxNumTransfers: '1',
            perFromAddressMaxNumTransfers: '0',
            perInitiatedByAddressMaxNumTransfers: '0',
            amountTrackerId: `subscription-coupon-${couponIndex}`,
            resetTimeIntervals: { startTime: '0', intervalLength: '0' }
          },
          coinTransfers: promoCoinTransfers,
          overridesFromOutgoingApprovals: true,
          overridesToIncomingApprovals: false
        }
      });

      if (coupon.uri) {
        tokenMetadataEntries.push(
          tokenMetadataEntry([{ start: tid, end: tid }], { uri: coupon.uri }, `${baseTier.name} promo token`)
        );
      }
    });
  }

  // 6. Optional Transferability
  if (params.transferable) {
    collectionApprovals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: 'free-transfer',
      ...approvalMetadata('Transferable', 'Allow holders to transfer subscription tokens between addresses.'),
      transferTimes: FOREVER,
      tokenIds: [{ start: '1', end: String(resolvedTiers.length) }],
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {}
    });
  }

  const validTokenIds = mergeTokenIdRanges(allValidTokenIds);
  const tokenMetadata =
    tokenMetadataEntries.length > 0
      ? [
          tokenMetadataEntry(validTokenIds, collectionSource, 'subscription token'),
          ...tokenMetadataEntries
        ]
      : [tokenMetadataEntry(validTokenIds, collectionSource, 'subscription token')];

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
    tokenMetadata
  });
}
