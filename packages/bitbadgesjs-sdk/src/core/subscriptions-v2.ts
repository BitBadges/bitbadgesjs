/**
 * Subscriptions v2 SDK — Types, Exact BigInt Proration Math, Deterministic Billing Identity,
 * Unified Access Verification, and Atomic Transaction Builders.
 *
 * Designed for 100% wire & integer-math parity with `x/tokenization` in `bitbadgeschain`
 * (Primitives P1: RequiredTokenSurrender + TimeWindowBounds + TimeProrationMode;
 *  P2: CoinPullAllowance direct-pull renewals with grace-window retries).
 *
 * @module core/subscriptions-v2
 */

import { sha256, toUtf8Bytes } from 'ethers';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import type {
  iCollectionApproval,
  iCoinPullAllowance,
  iRequiredTokenSurrender,
  iTimeWindowBounds
} from '@/interfaces/types/approvals.js';
import type {
  iCoinTransfer,
  iUintRange,
  PullOutcome,
  TimeProrationMode
} from '@/interfaces/types/core.js';
import { UintRangeArray } from './uintRanges.js';

// ── Constants & Protocol Enums ──────────────────────────────────────────────

export const TIME_PRORATION_MODE = {
  UNSPECIFIED: 'TIME_PRORATION_MODE_UNSPECIFIED' as TimeProrationMode,
  CEIL_PERIODS: 'TIME_PRORATION_MODE_CEIL_PERIODS' as TimeProrationMode,
  LINEAR_CEIL: 'TIME_PRORATION_MODE_LINEAR_CEIL' as TimeProrationMode
} as const;

export const PULL_OUTCOME = {
  UNSPECIFIED: 'PULL_OUTCOME_UNSPECIFIED' as PullOutcome,
  EXECUTED: 'PULL_OUTCOME_EXECUTED' as PullOutcome,
  INSUFFICIENT_BALANCE: 'PULL_OUTCOME_INSUFFICIENT_BALANCE' as PullOutcome
} as const;

/** Canonical burn address used for atomic old-tier surrender on upgrades. */
export const SUBSCRIPTION_V2_BURN_ADDRESS = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';

/** Isolated token ID offsets enforcing BB-146 anti-credit-laundering separation. */
export const SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET = 1000n;
export const SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET = 2000n;
export const SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET = 3000n;

/** Default pre-expiry renewal charge window (7 days in ms). */
export const DEFAULT_CHARGE_WINDOW_BEFORE_MS = 604_800_000n;

/** Default post-expiry dunning / grace retry window (3 days in ms). */
export const DEFAULT_GRACE_WINDOW_AFTER_MS = 259_200_000n;

/** Single-leg protocol fee in basis points (0.1% = 10 bps). */
export const SUBSCRIPTION_V2_PROTOCOL_FEE_BPS = 10n;

export type TimeProrationModeInput =
  | TimeProrationMode
  | 'UNSPECIFIED'
  | 'CEIL_PERIODS'
  | 'LINEAR_CEIL'
  | number;

export type SubscriptionVersion = '1' | '2';

export interface SubscriptionBalanceEntry {
  amount: bigint | string | number;
  tokenIds: readonly { start: bigint | string | number; end: bigint | string | number }[];
  ownershipTimes: readonly { start: bigint | string | number; end: bigint | string | number }[];
}

// ── Mode Normalization & Remaining Window Helpers ───────────────────────────

/**
 * Normalize shorthand (`'CEIL_PERIODS'`, `'LINEAR_CEIL'`), numeric proto enum (`0 | 1 | 2`),
 * or full protobuf enum name to canonical `TimeProrationMode`.
 */
export function normalizeTimeProrationMode(mode?: TimeProrationModeInput): TimeProrationMode {
  if (mode === undefined || mode === 0 || mode === 'UNSPECIFIED' || mode === TIME_PRORATION_MODE.UNSPECIFIED) {
    return TIME_PRORATION_MODE.UNSPECIFIED;
  }
  if (mode === 1 || mode === 'CEIL_PERIODS' || mode === TIME_PRORATION_MODE.CEIL_PERIODS) {
    return TIME_PRORATION_MODE.CEIL_PERIODS;
  }
  if (mode === 2 || mode === 'LINEAR_CEIL' || mode === TIME_PRORATION_MODE.LINEAR_CEIL) {
    return TIME_PRORATION_MODE.LINEAR_CEIL;
  }
  throw new Error(`Unsupported TimeProrationMode: ${String(mode)}`);
}

/**
 * Intersect ownership time ranges with `[nowMs, MaxUint64]` (when `nowMs` is provided),
 * sort and merge contiguous/overlapping ranges, and compute total remaining milliseconds
 * (inclusive range length `end - start + 1`, matching Go `x/tokenization`).
 */
export function computeRemainingWindow(
  ranges: readonly { start: bigint | string | number; end: bigint | string | number }[],
  nowMs?: bigint | string | number
): {
  ranges: { start: bigint; end: bigint }[];
  totalMs: bigint;
  periodEnd: bigint | null;
} {
  const cutoff = nowMs !== undefined ? BigInt(nowMs) : undefined;
  const clipped: { start: bigint; end: bigint }[] = [];
  for (const r of ranges) {
    const start = BigInt(r.start);
    const end = BigInt(r.end);
    if (end < start) continue;
    const effStart = cutoff !== undefined && start < cutoff ? cutoff : start;
    if (effStart <= end) {
      clipped.push({ start: effStart, end });
    }
  }
  if (clipped.length === 0) {
    return { ranges: [], totalMs: 0n, periodEnd: null };
  }
  const merged = UintRangeArray.From(clipped)
    .sortAndMerge()
    .map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }));

  let totalMs = 0n;
  for (const r of merged) {
    totalMs += r.end - r.start + 1n;
  }
  return {
    ranges: merged,
    totalMs,
    periodEnd: merged[merged.length - 1].end
  };
}

// ── Exact BigInt Proration Math (100% Go x/tokenization Parity) ─────────────

export interface UpgradeProrationInput {
  /** Explicit per-period price delta (`toPrice - fromPrice`) in base units. Provide this OR `fromPrice` + `toPrice`. */
  deltaPrice?: bigint | string | number;
  /** Source tier full-period price in base units (used with `toPrice` when `deltaPrice` is omitted). */
  fromPrice?: bigint | string | number;
  /** Target tier full-period price in base units (used with `fromPrice` when `deltaPrice` is omitted). */
  toPrice?: bigint | string | number;
  /** Total remaining milliseconds across surrendered ownershipTimes (`sum(end - start + 1)`). */
  remainingMs: bigint | string | number;
  /** Reference billing period length in milliseconds (e.g. `2592000000n` for 30 days). */
  referenceDurationMs: bigint | string | number;
  /** Proration mode: `'CEIL_PERIODS'` (BB-146 metered default) or `'LINEAR_CEIL'`. */
  mode: TimeProrationModeInput;
  /** Number of seats / token quantity being upgraded (default `1n`). */
  seats?: bigint | string | number;
  /** Minimum coin amount floor in base units (applied in `LINEAR_CEIL`, default `0n`). */
  minCoinAmount?: bigint | string | number;
}

export interface UpgradeProrationResult {
  mode: TimeProrationMode;
  deltaPrice: bigint;
  seats: bigint;
  remainingMs: bigint;
  referenceDurationMs: bigint;
  /** `ceil(remainingMs / referenceDurationMs)` — always computed for transparency. */
  periods: bigint;
  /** Exact prorated amount before applying `minCoinAmount` floor. */
  rawAmount: bigint;
  minCoinAmount: bigint;
  /** Final exact integer coin amount charged on chain. */
  amount: bigint;
  floorApplied: boolean;
}

/**
 * Exact arbitrary-precision BigInt upgrade proration matching Go `x/tokenization/keeper/coin_transfers.go`.
 *
 * - `CEIL_PERIODS` (BB-146 anti-gaming default):
 *   `periods = ceil(remainingMs / referenceDurationMs)`
 *   `amount  = deltaPrice * seats * periods`
 * - `LINEAR_CEIL`:
 *   `raw     = ceil(deltaPrice * seats * remainingMs / referenceDurationMs)`
 *   `amount  = max(minCoinAmount, raw)`
 * - `UNSPECIFIED`:
 *   `amount  = deltaPrice * seats`
 */
export function calculateUpgradeProration(input: UpgradeProrationInput): UpgradeProrationResult {
  const mode = normalizeTimeProrationMode(input.mode);
  const remainingMs = BigInt(input.remainingMs);
  const referenceDurationMs = BigInt(input.referenceDurationMs);
  const seats = input.seats !== undefined ? BigInt(input.seats) : 1n;
  const minCoinAmount = input.minCoinAmount !== undefined ? BigInt(input.minCoinAmount) : 0n;

  let deltaPrice: bigint;
  if (input.deltaPrice !== undefined) {
    deltaPrice = BigInt(input.deltaPrice);
  } else if (input.fromPrice !== undefined && input.toPrice !== undefined) {
    deltaPrice = BigInt(input.toPrice) - BigInt(input.fromPrice);
  } else {
    throw new Error('calculateUpgradeProration requires either deltaPrice or both fromPrice and toPrice');
  }

  if (deltaPrice < 0n) {
    throw new Error(`Upgrade deltaPrice must be non-negative (got ${deltaPrice}). Use scheduled downgrade for lower-priced tiers.`);
  }
  if (remainingMs <= 0n) {
    throw new Error(`remainingMs must be > 0 (got ${remainingMs})`);
  }
  if (referenceDurationMs <= 0n) {
    throw new Error(`referenceDurationMs must be > 0 (got ${referenceDurationMs})`);
  }
  if (seats <= 0n) {
    throw new Error(`seats must be >= 1 (got ${seats})`);
  }
  if (minCoinAmount < 0n) {
    throw new Error(`minCoinAmount must be >= 0 (got ${minCoinAmount})`);
  }

  const periods = (remainingMs + referenceDurationMs - 1n) / referenceDurationMs;

  if (mode === TIME_PRORATION_MODE.CEIL_PERIODS) {
    const rawAmount = deltaPrice * seats * periods;
    return {
      mode,
      deltaPrice,
      seats,
      remainingMs,
      referenceDurationMs,
      periods,
      rawAmount,
      minCoinAmount,
      amount: rawAmount,
      floorApplied: false
    };
  }

  if (mode === TIME_PRORATION_MODE.LINEAR_CEIL) {
    const numerator = deltaPrice * seats * remainingMs;
    const rawAmount = numerator === 0n ? 0n : (numerator + referenceDurationMs - 1n) / referenceDurationMs;
    const floorApplied = rawAmount < minCoinAmount;
    const amount = floorApplied ? minCoinAmount : rawAmount;
    return {
      mode,
      deltaPrice,
      seats,
      remainingMs,
      referenceDurationMs,
      periods,
      rawAmount,
      minCoinAmount,
      amount,
      floorApplied
    };
  }

  const rawAmount = deltaPrice * seats;
  return {
    mode,
    deltaPrice,
    seats,
    remainingMs,
    referenceDurationMs,
    periods,
    rawAmount,
    minCoinAmount,
    amount: rawAmount,
    floorApplied: false
  };
}

export interface ItemizedUpgradeBreakdownInput {
  fromPrice: bigint | string | number;
  toPrice: bigint | string | number;
  remainingMs: bigint | string | number;
  referenceDurationMs: bigint | string | number;
  mode: TimeProrationModeInput;
  seats?: bigint | string | number;
  minCoinAmount?: bigint | string | number;
}

export interface ItemizedUpgradeBreakdown {
  mode: TimeProrationMode;
  unusedOldTierCredit: bigint;
  newTierRemainderCost: bigint;
  netDueToday: bigint;
  protocolFee10Bps: bigint;
  maxCoinPaymentSuggested: bigint;
  nextRenewalTotal: bigint;
  roundingDustUnits: bigint;
  zeroValueLeakVerified: boolean;
}

/**
 * Compute an exact arbitrary-precision BigInt itemized proration breakdown matching
 * Go `x/tokenization/keeper/coin_transfers.go` and Rust `bb_standards::compute_itemized_proration_breakdown`:
 * - `unusedOldTierCredit` is floored (subscriber can never extract dust on rapid upgrade/downgrade cycles)
 * - `newTierRemainderCost` uses ceiling
 * - `netDueToday` equals the exact consensus charge (`calculateUpgradeProration`)
 */
export function calculateItemizedUpgradeBreakdown(
  input: ItemizedUpgradeBreakdownInput
): ItemizedUpgradeBreakdown {
  const mode = normalizeTimeProrationMode(input.mode);
  const fromPrice = BigInt(input.fromPrice);
  const toPrice = BigInt(input.toPrice);
  const seats = input.seats !== undefined ? BigInt(input.seats) : 1n;
  const remainingMs = BigInt(input.remainingMs);
  const referenceDurationMs = BigInt(input.referenceDurationMs);
  const minCoinAmount = input.minCoinAmount !== undefined ? BigInt(input.minCoinAmount) : 0n;

  if (toPrice <= fromPrice) {
    throw new Error(`toPrice (${toPrice}) must exceed fromPrice (${fromPrice}) for an upgrade`);
  }
  if (seats <= 0n) throw new Error('seats must be > 0');
  if (referenceDurationMs <= 0n) throw new Error('referenceDurationMs must be > 0');

  const proration = calculateUpgradeProration({
    fromPrice,
    toPrice,
    seats,
    remainingMs,
    referenceDurationMs,
    mode,
    minCoinAmount
  });
  const netDueToday = proration.amount;

  let unusedOldTierCredit: bigint;
  let newTierRemainderCost: bigint;
  if (mode === TIME_PRORATION_MODE.CEIL_PERIODS) {
    unusedOldTierCredit = fromPrice * seats * proration.periods;
    newTierRemainderCost = toPrice * seats * proration.periods;
  } else if (mode === TIME_PRORATION_MODE.LINEAR_CEIL) {
    unusedOldTierCredit = remainingMs > 0n ? (fromPrice * seats * remainingMs) / referenceDurationMs : 0n;
    newTierRemainderCost =
      remainingMs > 0n
        ? (toPrice * seats * remainingMs + referenceDurationMs - 1n) / referenceDurationMs
        : 0n;
  } else {
    unusedOldTierCredit = fromPrice * seats;
    newTierRemainderCost = toPrice * seats;
  }

  const protocolFee10Bps = (netDueToday * SUBSCRIPTION_V2_PROTOCOL_FEE_BPS) / 10_000n;
  const maxCoinPaymentSuggested =
    mode === TIME_PRORATION_MODE.LINEAR_CEIL ? netDueToday + netDueToday / 100n : netDueToday;
  const nextRenewalTotal = toPrice * seats;
  const grossDiff = newTierRemainderCost > unusedOldTierCredit ? newTierRemainderCost - unusedOldTierCredit : 0n;
  const roundingDustUnits = grossDiff >= netDueToday ? grossDiff - netDueToday : netDueToday - grossDiff;

  return {
    mode,
    unusedOldTierCredit,
    newTierRemainderCost,
    netDueToday,
    protocolFee10Bps,
    maxCoinPaymentSuggested,
    nextRenewalTotal,
    roundingDustUnits,
    zeroValueLeakVerified: minCoinAmount > 0n || roundingDustUnits <= 2n
  };
}

export interface SeatAddProrationInput {
  /** Per-seat full-period price in base units. */
  unitPrice: bigint | string | number;
  /** Number of additional seats being added mid-cycle (>= 1). */
  additionalSeats: bigint | string | number;
  /** Remaining milliseconds in the active billing period (`T_end - now + 1`). */
  remainingMs: bigint | string | number;
  /** Reference billing period duration in milliseconds. */
  referenceDurationMs: bigint | string | number;
  /** Proration mode (defaults to `LINEAR_CEIL` for mid-cycle seat additions). */
  mode?: TimeProrationModeInput;
  /** Optional minimum coin floor in base units (default `0n`). */
  minCoinAmount?: bigint | string | number;
}

export interface SeatAddProrationResult {
  mode: TimeProrationMode;
  unitPrice: bigint;
  additionalSeats: bigint;
  remainingMs: bigint;
  referenceDurationMs: bigint;
  periods: bigint;
  rawAmount: bigint;
  minCoinAmount: bigint;
  amount: bigint;
  floorApplied: boolean;
}

/**
 * Exact BigInt proration for B2B mid-cycle seat additions (`allowAmountScaling` + `TimeWindowBounds`).
 */
export function calculateSeatAddProration(input: SeatAddProrationInput): SeatAddProrationResult {
  const unitPrice = BigInt(input.unitPrice);
  const additionalSeats = BigInt(input.additionalSeats);
  if (unitPrice < 0n) {
    throw new Error(`unitPrice must be >= 0 (got ${unitPrice})`);
  }
  if (additionalSeats <= 0n) {
    throw new Error(`additionalSeats must be >= 1 (got ${additionalSeats})`);
  }
  const result = calculateUpgradeProration({
    deltaPrice: unitPrice,
    seats: additionalSeats,
    remainingMs: input.remainingMs,
    referenceDurationMs: input.referenceDurationMs,
    mode: input.mode ?? TIME_PRORATION_MODE.LINEAR_CEIL,
    minCoinAmount: input.minCoinAmount ?? 0n
  });
  return {
    mode: result.mode,
    unitPrice,
    additionalSeats,
    remainingMs: result.remainingMs,
    referenceDurationMs: result.referenceDurationMs,
    periods: result.periods,
    rawAmount: result.rawAmount,
    minCoinAmount: result.minCoinAmount,
    amount: result.amount,
    floorApplied: result.floorApplied
  };
}

export interface ProratedPayout {
  to: string;
  denom: string;
  baseAmount: bigint;
  proratedAmount: bigint;
  mode: TimeProrationMode;
  minCoinAmount: bigint;
  floorApplied: boolean;
}

/**
 * Compute exact prorated amounts across every payout leg in an approval's `coinTransfers`
 * (including multi-recipient revenue splits), matching Go `prorateCoinTransfers` in `coin_transfers.go`.
 */
export function prorateCoinTransfers(
  coinTransfers: readonly iCoinTransfer<any>[],
  remainingMs: bigint | string | number,
  referenceDurationMs: bigint | string | number,
  scalingMultiplier: bigint | string | number = 1n
): { payouts: ProratedPayout[]; totalsByDenom: Record<string, bigint> } {
  const payouts: ProratedPayout[] = [];
  const totalsByDenom: Record<string, bigint> = {};
  const seats = BigInt(scalingMultiplier);

  for (const ct of coinTransfers) {
    const mode = normalizeTimeProrationMode(ct.prorationMode);
    const minCoinAmount = ct.minCoinAmount !== undefined && ct.minCoinAmount !== '' ? BigInt(ct.minCoinAmount) : 0n;
    for (const coin of ct.coins ?? []) {
      const baseAmount = BigInt(coin.amount);
      const calc = calculateUpgradeProration({
        deltaPrice: baseAmount,
        seats,
        remainingMs,
        referenceDurationMs,
        mode,
        minCoinAmount
      });
      payouts.push({
        to: ct.to,
        denom: coin.denom,
        baseAmount,
        proratedAmount: calc.amount,
        mode: calc.mode,
        minCoinAmount: calc.minCoinAmount,
        floorApplied: calc.floorApplied
      });
      totalsByDenom[coin.denom] = (totalsByDenom[coin.denom] ?? 0n) + calc.amount;
    }
  }

  return { payouts, totalsByDenom };
}

/**
 * Compute a safe `maxAmountPerPeriod` for `MsgGrantCoinPullAllowance` covering
 * `subtotal + ceil(subtotal * protocolFeeBps / 10000) + maxExecutorFee`.
 */
export function calculateRecommendedMaxAmountPerPeriod(params: {
  unitPrice: bigint | string | number;
  quantity?: bigint | string | number;
  maxExecutorFee?: bigint | string | number;
  protocolFeeBps?: bigint | string | number;
}): {
  subtotal: bigint;
  protocolFee: bigint;
  maxExecutorFee: bigint;
  maxAmountPerPeriod: bigint;
} {
  const unitPrice = BigInt(params.unitPrice);
  const quantity = params.quantity !== undefined ? BigInt(params.quantity) : 1n;
  const maxExecutorFee = params.maxExecutorFee !== undefined ? BigInt(params.maxExecutorFee) : 0n;
  const protocolFeeBps = params.protocolFeeBps !== undefined ? BigInt(params.protocolFeeBps) : SUBSCRIPTION_V2_PROTOCOL_FEE_BPS;

  if (unitPrice < 0n || quantity <= 0n || maxExecutorFee < 0n || protocolFeeBps < 0n) {
    throw new Error('Invalid inputs for calculateRecommendedMaxAmountPerPeriod');
  }
  const subtotal = unitPrice * quantity;
  const protocolFee = subtotal === 0n || protocolFeeBps === 0n ? 0n : (subtotal * protocolFeeBps + 9999n) / 10000n;
  return {
    subtotal,
    protocolFee,
    maxExecutorFee,
    maxAmountPerPeriod: subtotal + protocolFee + maxExecutorFee
  };
}

// ── Deterministic Billing Period Identity (BB-146 Invariant #3) ─────────────

/**
 * Compute deterministic SHA-256 billing period identity for metered quota preservation.
 *
 * Intentionally depends ONLY on `(collectionId, beneficiary, periodEnd)` — NEVER on
 * `tierId`, `tokenId`, or `periodStart` — so a mid-period tier upgrade that preserves
 * `periodEnd` yields the **exact same `billingPeriodId`**, preventing additive quota resets.
 *
 * Returns a lowercase 64-character hex SHA-256 digest (without `0x` prefix).
 */
export function computeBillingPeriodId(
  collectionId: bigint | string | number,
  beneficiary: string,
  periodEnd: bigint | string | number
): string {
  const normalizedCollectionId = BigInt(collectionId);
  const normalizedPeriodEnd = BigInt(periodEnd);
  const trimmedBeneficiary = String(beneficiary ?? '').trim();

  if (normalizedCollectionId < 0n) {
    throw new Error(`Invalid collectionId "${collectionId}": must be non-negative.`);
  }
  if (!trimmedBeneficiary) {
    throw new Error('Invalid beneficiary: must be a non-empty address.');
  }
  if (normalizedPeriodEnd <= 0n) {
    throw new Error(`Invalid periodEnd "${periodEnd}": must be > 0.`);
  }

  const canonical = `bitbadges:subscription:billing-period:v2:${normalizedCollectionId.toString()}:${trimmedBeneficiary}:${normalizedPeriodEnd.toString()}`;
  return sha256(toUtf8Bytes(canonical)).slice(2);
}

// ── Structural Detection (v1 + v2 Coexistence) ──────────────────────────────

function toBigIntSafe(val: unknown, fallback = 0n): bigint {
  if (val === undefined || val === null || val === '') return fallback;
  try {
    return BigInt(val as any);
  } catch {
    return fallback;
  }
}

function getSingleTokenId(ranges: readonly iUintRange<any>[] | undefined): bigint | null {
  if (!Array.isArray(ranges) || ranges.length === 0) return null;
  const merged = UintRangeArray.From(ranges.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }))).sortAndMerge();
  if (merged.length !== 1 || merged[0].start !== merged[0].end) return null;
  return merged[0].start;
}

/**
 * Checks whether an approval is a valid Subscriptions v2 base-tier faucet
 * (supports both standard v1 faucets and v2 B2B seat-scaling faucets with `allowAmountScaling: true`).
 */
export function isSubscriptionV2FaucetApproval(approval: iCollectionApproval<any>): boolean {
  if (!approval || approval.fromListId !== 'Mint') return false;
  const criteria = approval.approvalCriteria;
  if (!criteria?.coinTransfers || criteria.coinTransfers.length < 1) return false;
  if (criteria.requiredTokenSurrenders && criteria.requiredTokenSurrenders.length > 0) return false;

  const denoms = new Set<string>();
  for (const ct of criteria.coinTransfers) {
    if (!ct.coins || ct.coins.length === 0) return false;
    if (ct.overrideFromWithApproverAddress || ct.overrideToWithInitiator) return false;
    for (const c of ct.coins) {
      if (!c.denom) return false;
      denoms.add(c.denom);
    }
  }
  if (denoms.size !== 1) return false;

  const inc = criteria.predeterminedBalances?.incrementedBalances;
  if (!inc || !inc.startBalances || inc.startBalances.length !== 1) return false;
  if (inc.timeWindowBounds) return false;

  const approvalTid = getSingleTokenId(approval.tokenIds);
  const startTid = getSingleTokenId(inc.startBalances[0].tokenIds);
  if (approvalTid === null || startTid === null || approvalTid !== startTid) return false;
  // Base paid tiers live below trial/addon/coupon offset bands (< 1000)
  if (approvalTid >= SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET) return false;

  if (toBigIntSafe(inc.startBalances[0].amount) !== 1n) return false;
  if (toBigIntSafe(inc.incrementTokenIdsBy) !== 0n) return false;
  if (toBigIntSafe(inc.incrementOwnershipTimesBy) !== 0n) return false;
  if (toBigIntSafe(inc.durationFromTimestamp) <= 0n) return false;
  if (!inc.allowOverrideTimestamp) return false;

  const rec = inc.recurringOwnershipTimes;
  if (rec) {
    if (toBigIntSafe(rec.startTime) !== 0n || toBigIntSafe(rec.intervalLength) !== 0n || toBigIntSafe(rec.chargePeriodLength) !== 0n) {
      return false;
    }
  }

  if (inc.allowAmountScaling && toBigIntSafe(inc.maxScalingMultiplier) <= 0n) return false;
  if (criteria.requireFromEqualsInitiatedBy || criteria.requireToEqualsInitiatedBy) return false;
  if (criteria.overridesToIncomingApprovals) return false;
  if (criteria.merkleChallenges && criteria.merkleChallenges.length > 0) return false;

  return true;
}

/** Checks whether an approval is a Subscriptions v2 atomic mid-period upgrade approval (Primitive P1). */
export function isSubscriptionV2UpgradeApproval(approval: iCollectionApproval<any>): boolean {
  if (!approval || approval.fromListId !== 'Mint') return false;
  const criteria = approval.approvalCriteria;
  if (!criteria) return false;
  const surrenders = criteria.requiredTokenSurrenders;
  if (!Array.isArray(surrenders) || surrenders.length === 0) return false;
  const twb = criteria.predeterminedBalances?.incrementedBalances?.timeWindowBounds;
  if (!twb || toBigIntSafe(twb.referenceDurationMs) <= 0n) return false;
  const targetTid = getSingleTokenId(approval.tokenIds);
  if (targetTid === null) return false;
  const surrender = surrenders[0];
  if (!surrender.matchTransferOwnershipTimes || !surrender.mustExhaustFutureOwnership) return false;
  return true;
}

/** Checks whether an approval is an isolated Subscriptions v2 Trial faucet (token ID >= 1000 and < 2000). */
export function isSubscriptionV2TrialApproval(approval: iCollectionApproval<any>): boolean {
  if (!approval || approval.fromListId !== 'Mint') return false;
  const tid = getSingleTokenId(approval.tokenIds);
  if (tid === null || tid < SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET || tid >= SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET) {
    return false;
  }
  const inc = approval.approvalCriteria?.predeterminedBalances?.incrementedBalances;
  if (!inc || toBigIntSafe(inc.durationFromTimestamp) <= 0n) return false;
  const maxPerTo = toBigIntSafe(approval.approvalCriteria?.maxNumTransfers?.perToAddressMaxNumTransfers);
  return maxPerTo === 1n;
}

/** Checks whether an approval is a Subscriptions v2 Add-on faucet (token ID >= 2000 and < 3000 with `mustOwnTokens`). */
export function isSubscriptionV2AddOnApproval(approval: iCollectionApproval<any>): boolean {
  if (!approval || approval.fromListId !== 'Mint') return false;
  const tid = getSingleTokenId(approval.tokenIds);
  if (tid === null || tid < SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET || tid >= SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET) {
    return false;
  }
  const mustOwn = approval.approvalCriteria?.mustOwnTokens;
  if (!Array.isArray(mustOwn) || mustOwn.length === 0) return false;
  const inc = approval.approvalCriteria?.predeterminedBalances?.incrementedBalances;
  if (!inc) return false;
  return toBigIntSafe(inc.durationFromTimestamp) > 0n || !!inc.timeWindowBounds;
}

/** Checks whether an approval is a Subscriptions v2 isolated promo/coupon faucet (token ID >= 3000). */
export function isSubscriptionV2CouponApproval(approval: iCollectionApproval<any>): boolean {
  if (!approval || approval.fromListId !== 'Mint') return false;
  const tid = getSingleTokenId(approval.tokenIds);
  if (tid === null || tid < SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET) return false;
  const criteria = approval.approvalCriteria;
  if (!criteria?.merkleChallenges || criteria.merkleChallenges.length === 0) return false;
  const inc = criteria.predeterminedBalances?.incrementedBalances;
  return !!inc && toBigIntSafe(inc.durationFromTimestamp) > 0n;
}

/** Checks whether an approval is a Subscriptions v2 mid-cycle seat top-up approval. */
export function isSubscriptionV2SeatTopUpApproval(approval: iCollectionApproval<any>): boolean {
  if (!approval || approval.fromListId !== 'Mint') return false;
  const criteria = approval.approvalCriteria;
  if (!criteria) return false;
  if (criteria.requiredTokenSurrenders && criteria.requiredTokenSurrenders.length > 0) return false;
  const inc = criteria.predeterminedBalances?.incrementedBalances;
  if (!inc || !inc.allowAmountScaling || !inc.timeWindowBounds) return false;
  const tid = getSingleTokenId(approval.tokenIds);
  if (tid === null || tid >= SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET) return false;
  return Array.isArray(criteria.mustOwnTokens) && criteria.mustOwnTokens.length > 0;
}

/**
 * Structurally detects whether a collection follows Subscriptions v1, Subscriptions v2, or neither.
 */
export function detectSubscriptionVersion(collection?: {
  standards?: readonly string[];
  collectionApprovals?: readonly iCollectionApproval<any>[];
  validTokenIds?: readonly iUintRange<any>[];
}): SubscriptionVersion | null {
  if (!collection || !Array.isArray(collection.standards) || !collection.standards.includes('Subscriptions')) {
    return null;
  }
  const approvals = collection.collectionApprovals ?? [];
  const baseFaucets = approvals.filter((a) => isSubscriptionV2FaucetApproval(a));
  if (baseFaucets.length === 0) return null;

  const hasV2Feature = approvals.some(
    (a) =>
      isSubscriptionV2UpgradeApproval(a) ||
      isSubscriptionV2TrialApproval(a) ||
      isSubscriptionV2AddOnApproval(a) ||
      isSubscriptionV2CouponApproval(a) ||
      isSubscriptionV2SeatTopUpApproval(a) ||
      (isSubscriptionV2FaucetApproval(a) && !!a.approvalCriteria?.predeterminedBalances?.incrementedBalances?.allowAmountScaling)
  );

  if (hasV2Feature) return '2';

  // Verify v1 contiguous token ID coverage
  const covered = UintRangeArray.From(
    baseFaucets.flatMap((a) => (a.tokenIds ?? []).map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) })))
  ).sortAndMerge();
  const valid = UintRangeArray.From(
    (collection.validTokenIds ?? []).map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }))
  ).sortAndMerge();

  if (covered.length !== 1 || valid.length !== 1) return null;
  if (covered[0].start !== valid[0].start || covered[0].end !== valid[0].end) return null;
  return '1';
}

// ── Upgrade Quote Computation ───────────────────────────────────────────────

export interface ComputeUpgradeQuoteParams {
  collection: {
    collectionId?: bigint | string | number;
    collectionApprovals?: readonly iCollectionApproval<any>[];
  };
  balances: readonly SubscriptionBalanceEntry[];
  /** Source tier token ID or faucet approvalId. */
  fromTier: bigint | string | number;
  /** Target tier token ID or faucet approvalId. */
  toTier: bigint | string | number;
  /** Beneficiary address (used to compute preserved `billingPeriodId`). */
  beneficiary?: string;
  /** Evaluation timestamp in Unix ms (default: `BigInt(Date.now())`). */
  nowMs?: bigint | string | number;
  /** Optional explicit seat count (defaults to the user's active balance on `fromTier`, or `1n`). */
  seats?: bigint | string | number;
}

export interface UpgradeQuote {
  upgradeApprovalId: string;
  upgradeApprovalVersion: bigint;
  fromTokenId: bigint;
  toTokenId: bigint;
  seats: bigint;
  remainingRanges: { start: bigint; end: bigint }[];
  remainingMs: bigint;
  referenceDurationMs: bigint;
  periodEnd: bigint;
  billingPeriodId: string | null;
  prorationMode: TimeProrationMode;
  denom: string;
  payouts: ProratedPayout[];
  totalAmount: bigint;
}

function resolveTierTokenId(
  approvals: readonly iCollectionApproval<any>[],
  tierRef: bigint | string | number
): bigint {
  if (typeof tierRef === 'bigint' || typeof tierRef === 'number' || /^\d+$/.test(String(tierRef))) {
    return BigInt(tierRef);
  }
  const match = approvals.find((a) => a.approvalId === tierRef);
  const tid = match ? getSingleTokenId(match.tokenIds) : null;
  if (tid === null) {
    throw new Error(`Could not resolve tier "${tierRef}" to a single token ID in collection approvals.`);
  }
  return tid;
}

/**
 * Compute an exact client-side upgrade quote matching chain consensus math for a v2 upgrade approval.
 */
export function computeUpgradeQuote(params: ComputeUpgradeQuoteParams): UpgradeQuote {
  const approvals = params.collection.collectionApprovals ?? [];
  const fromTokenId = resolveTierTokenId(approvals, params.fromTier);
  const toTokenId = resolveTierTokenId(approvals, params.toTier);
  const nowMs = params.nowMs !== undefined ? BigInt(params.nowMs) : BigInt(Date.now());

  const upgradeApproval = approvals.find((a) => {
    if (!isSubscriptionV2UpgradeApproval(a)) return false;
    const targetTid = getSingleTokenId(a.tokenIds);
    const surrender = a.approvalCriteria?.requiredTokenSurrenders?.[0];
    const sourceTid = surrender ? getSingleTokenId(surrender.tokenIds) : null;
    return targetTid === toTokenId && sourceTid === fromTokenId;
  });

  if (!upgradeApproval) {
    throw new Error(`No Subscriptions v2 upgrade approval found from token ID ${fromTokenId} to ${toTokenId}.`);
  }

  const twb = upgradeApproval.approvalCriteria!.predeterminedBalances!.incrementedBalances!.timeWindowBounds!;
  const referenceDurationMs = BigInt(twb.referenceDurationMs);

  // Extract all future ownership intervals for `fromTokenId`
  const matchingBalances = params.balances.filter(
    (b) =>
      BigInt(b.amount) > 0n &&
      b.tokenIds.some((r) => BigInt(r.start) <= fromTokenId && fromTokenId <= BigInt(r.end))
  );
  const allRanges = matchingBalances.flatMap((b) => b.ownershipTimes);
  const remaining = computeRemainingWindow(allRanges, nowMs);
  if (remaining.totalMs <= 0n || remaining.periodEnd === null) {
    throw new Error(`No active or future ownership found for source tier token ID ${fromTokenId} at ${nowMs}.`);
  }

  // Determine seat count from active balance if not explicitly supplied
  let activeSeats = 1n;
  if (params.seats !== undefined) {
    activeSeats = BigInt(params.seats);
  } else {
    const currentAmount = matchingBalances
      .filter((b) => b.ownershipTimes.some((r) => BigInt(r.start) <= nowMs && nowMs <= BigInt(r.end)))
      .reduce((sum, b) => sum + BigInt(b.amount), 0n);
    if (currentAmount > 0n) activeSeats = currentAmount;
  }

  const coinTransfers = upgradeApproval.approvalCriteria?.coinTransfers ?? [];
  const { payouts, totalsByDenom } = prorateCoinTransfers(coinTransfers, remaining.totalMs, referenceDurationMs, activeSeats);
  const denom = payouts[0]?.denom ?? coinTransfers[0]?.coins?.[0]?.denom ?? '';
  const totalAmount = denom ? (totalsByDenom[denom] ?? 0n) : 0n;
  const prorationMode = payouts[0]?.mode ?? normalizeTimeProrationMode(coinTransfers[0]?.prorationMode);

  const billingPeriodId =
    params.beneficiary && params.collection.collectionId !== undefined
      ? computeBillingPeriodId(params.collection.collectionId, params.beneficiary, remaining.periodEnd)
      : null;

  return {
    upgradeApprovalId: upgradeApproval.approvalId,
    upgradeApprovalVersion: toBigIntSafe(upgradeApproval.version, 0n),
    fromTokenId,
    toTokenId,
    seats: activeSeats,
    remainingRanges: remaining.ranges,
    remainingMs: remaining.totalMs,
    referenceDurationMs,
    periodEnd: remaining.periodEnd,
    billingPeriodId,
    prorationMode,
    denom,
    payouts,
    totalAmount
  };
}

// ── Unified Subscription Access Verification (v1 + v2) ──────────────────────

export type SubscriptionLifecycleState =
  | 'active'
  | 'trialing'
  | 'canceling'
  | 'past_due_grace'
  | 'expired'
  | 'none';

export interface VerifySubscriptionAccessParams {
  collectionId: bigint | string | number;
  beneficiary: string;
  balances: readonly SubscriptionBalanceEntry[] | undefined;
  collection?: {
    standards?: readonly string[];
    collectionApprovals?: readonly iCollectionApproval<any>[];
    validTokenIds?: readonly iUintRange<any>[];
  };
  /** Optional v2 CoinPullAllowances associated with this beneficiary/collection for grace-window & canceling detection. */
  pullAllowances?: readonly iCoinPullAllowance<any>[];
  /** Optional minimum paid tier token ID required to satisfy access (e.g. `2n` for Pro+). */
  minTierTokenId?: bigint | string | number;
  /** Optional explicit list of paid tier token IDs (auto-inferred from collection approvals when omitted). */
  paidTierTokenIds?: readonly (bigint | string | number)[];
  /** Evaluation timestamp in Unix ms (default: `BigInt(Date.now())`). */
  atTimeMs?: bigint | string | number;
}

export interface SubscriptionAccessVerification {
  status: 'available' | 'unavailable';
  version: SubscriptionVersion | null;
  active: boolean;
  /** True when active (or trialing if no minTierTokenId excludes trials) and meets `minTierTokenId`. */
  authorized: boolean;
  lifecycleState: SubscriptionLifecycleState;
  /** Highest active paid tier token ID, or null if not on a paid tier. */
  tierTokenId: bigint | null;
  /** Active trial token ID (`1000 + tier`), if currently trialing without a paid tier. */
  trialTokenId: bigint | null;
  isTrial: boolean;
  /** Active seat count on the active paid tier (0n if not active). */
  seats: bigint;
  /** Active add-on token IDs (`2000 + k`) owned at `atTimeMs`. */
  activeAddOns: bigint[];
  /** Current contiguous paid/trial access end timestamp in Unix ms. */
  periodEnd: bigint | null;
  /** Deterministic SHA-256 billing period identity (invariant across mid-period upgrades). */
  billingPeriodId: string | null;
  /** True when expired within an active CoinPullAllowance's `graceWindowAfterMs`. */
  inGraceWindow: boolean;
  graceWindowEndsAt: bigint | null;
  /** Active (non-revoked, unexpired) CoinPullAllowance IDs covering this beneficiary. */
  activePullAllowanceIds: string[];
}

function getTokenBalanceAt(
  balances: readonly SubscriptionBalanceEntry[],
  tokenId: bigint,
  atTimeMs: bigint
): { amount: bigint; currentEnd: bigint | null; lastEnd: bigint | null } {
  const matching = balances.filter(
    (b) => BigInt(b.amount) > 0n && b.tokenIds.some((r) => BigInt(r.start) <= tokenId && tokenId <= BigInt(r.end))
  );
  if (matching.length === 0) return { amount: 0n, currentEnd: null, lastEnd: null };

  let activeAmount = 0n;
  const allRanges: { start: bigint; end: bigint }[] = [];
  for (const b of matching) {
    const amt = BigInt(b.amount);
    let activeInEntry = false;
    for (const r of b.ownershipTimes) {
      const start = BigInt(r.start);
      const end = BigInt(r.end);
      allRanges.push({ start, end });
      if (start <= atTimeMs && atTimeMs <= end) {
        activeInEntry = true;
      }
    }
    if (activeInEntry) activeAmount += amt;
  }

  const merged = UintRangeArray.From(allRanges)
    .sortAndMerge()
    .map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }));
  const current = merged.find((r) => r.start <= atTimeMs && atTimeMs <= r.end);
  const lastEnd = merged.length > 0 ? merged[merged.length - 1].end : null;
  return { amount: activeAmount, currentEnd: current?.end ?? null, lastEnd };
}

/**
 * Unified Subscriptions v1 + v2 access verifier for API middleware, SDK apps, CLI, and agents.
 *
 * - Distinguishes `unavailable` (missing balance state) from confirmed `none` / `expired`
 * - Detects active paid tier + exact seat count + isolated trial token IDs + active add-ons
 * - Detects `past_due_grace` when expired inside a live `CoinPullAllowance.graceWindowAfterMs`
 * - Detects `canceling` when active with only revoked pull allowances
 * - Emits deterministic `billingPeriodId = computeBillingPeriodId(collectionId, beneficiary, periodEnd)`
 */
export function verifySubscriptionAccess(params: VerifySubscriptionAccessParams): SubscriptionAccessVerification {
  const version = params.collection ? detectSubscriptionVersion(params.collection) : null;
  if (!params.balances) {
    return {
      status: 'unavailable',
      version,
      active: false,
      authorized: false,
      lifecycleState: 'none',
      tierTokenId: null,
      trialTokenId: null,
      isTrial: false,
      seats: 0n,
      activeAddOns: [],
      periodEnd: null,
      billingPeriodId: null,
      inGraceWindow: false,
      graceWindowEndsAt: null,
      activePullAllowanceIds: []
    };
  }

  const now = params.atTimeMs !== undefined ? BigInt(params.atTimeMs) : BigInt(Date.now());
  const minTier = params.minTierTokenId !== undefined ? BigInt(params.minTierTokenId) : undefined;

  // Discover candidate token IDs from collection approvals or explicit inputs or balances
  const paidIds = new Set<bigint>();
  const trialIds = new Set<bigint>();
  const addOnIds = new Set<bigint>();

  if (params.paidTierTokenIds && params.paidTierTokenIds.length > 0) {
    for (const id of params.paidTierTokenIds) paidIds.add(BigInt(id));
  } else if (params.collection?.collectionApprovals) {
    for (const a of params.collection.collectionApprovals) {
      const tid = getSingleTokenId(a.tokenIds);
      if (tid === null) continue;
      if (isSubscriptionV2FaucetApproval(a)) paidIds.add(tid);
      else if (isSubscriptionV2TrialApproval(a)) trialIds.add(tid);
      else if (isSubscriptionV2AddOnApproval(a)) addOnIds.add(tid);
    }
  }

  // Also scan balances directly so callers without a full collection doc still get accurate detection
  for (const b of params.balances) {
    if (BigInt(b.amount) <= 0n) continue;
    for (const r of b.tokenIds) {
      const start = BigInt(r.start);
      const end = BigInt(r.end);
      // Only enumerate bounded ranges to stay O(1) on pathological wide ranges
      if (end - start <= 100n) {
        for (let id = start; id <= end; id++) {
          if (id < SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET) paidIds.add(id);
          else if (id < SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET) trialIds.add(id);
          else if (id < SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET) addOnIds.add(id);
        }
      }
    }
  }

  // Highest active paid tier wins
  const sortedPaid = Array.from(paidIds).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  let activeTierId: bigint | null = null;
  let activeSeats = 0n;
  let periodEnd: bigint | null = null;
  let lastExpiredEnd: bigint | null = null;

  for (const tid of sortedPaid) {
    const info = getTokenBalanceAt(params.balances, tid, now);
    if (info.amount > 0n && info.currentEnd !== null) {
      activeTierId = tid;
      activeSeats = info.amount;
      periodEnd = info.currentEnd;
      break;
    }
    if (info.lastEnd !== null && (lastExpiredEnd === null || info.lastEnd > lastExpiredEnd)) {
      lastExpiredEnd = info.lastEnd;
    }
  }

  // Check isolated trial tokens if no active paid tier
  let activeTrialId: bigint | null = null;
  if (activeTierId === null) {
    for (const tid of Array.from(trialIds).sort((a, b) => (a > b ? -1 : 1))) {
      const info = getTokenBalanceAt(params.balances, tid, now);
      if (info.amount > 0n && info.currentEnd !== null) {
        activeTrialId = tid;
        activeSeats = info.amount;
        periodEnd = info.currentEnd;
        break;
      }
    }
  }

  // Active add-ons
  const activeAddOns: bigint[] = [];
  for (const tid of Array.from(addOnIds).sort((a, b) => (a < b ? -1 : 1))) {
    const info = getTokenBalanceAt(params.balances, tid, now);
    if (info.amount > 0n && info.currentEnd !== null) {
      activeAddOns.push(tid);
    }
  }

  // Inspect CoinPullAllowances for grace window / canceling state
  const allowances = (params.pullAllowances ?? []).filter(
    (a) =>
      toBigIntSafe(a.collectionId) === BigInt(params.collectionId) &&
      ((a.beneficiary || a.subscriber) === params.beneficiary)
  );
  const liveAllowances = allowances.filter((a) => {
    if (a.revoked) return false;
    const validUntil = toBigIntSafe(a.validUntilMs);
    return validUntil === 0n || now <= validUntil;
  });
  const activePullAllowanceIds = liveAllowances.map((a) => a.allowanceId);

  let inGraceWindow = false;
  let graceWindowEndsAt: bigint | null = null;
  if (activeTierId === null && activeTrialId === null && lastExpiredEnd !== null && liveAllowances.length > 0) {
    for (const allowance of liveAllowances) {
      const graceMs = toBigIntSafe(allowance.graceWindowAfterMs);
      if (graceMs > 0n) {
        const nextPeriodStart = lastExpiredEnd + 1n;
        const graceEnd = nextPeriodStart + graceMs;
        if (now >= nextPeriodStart && now <= graceEnd) {
          inGraceWindow = true;
          if (graceWindowEndsAt === null || graceEnd > graceWindowEndsAt) {
            graceWindowEndsAt = graceEnd;
          }
        }
      }
    }
  }

  const isTrial = activeTierId === null && activeTrialId !== null;
  const active = activeTierId !== null || activeTrialId !== null;

  let lifecycleState: SubscriptionLifecycleState;
  if (activeTierId !== null) {
    const hadRevokedOnly = allowances.length > 0 && liveAllowances.length === 0;
    lifecycleState = hadRevokedOnly ? 'canceling' : 'active';
  } else if (activeTrialId !== null) {
    lifecycleState = 'trialing';
  } else if (inGraceWindow) {
    lifecycleState = 'past_due_grace';
  } else if (lastExpiredEnd !== null) {
    lifecycleState = 'expired';
  } else {
    lifecycleState = 'none';
  }

  const authorized = active
    ? minTier === undefined
      ? true
      : activeTierId !== null && activeTierId >= minTier
    : false;

  const billingPeriodId =
    periodEnd !== null ? computeBillingPeriodId(params.collectionId, params.beneficiary, periodEnd) : null;

  return {
    status: 'available',
    version,
    active,
    authorized,
    lifecycleState,
    tierTokenId: activeTierId,
    trialTokenId: activeTrialId,
    isTrial,
    seats: active ? activeSeats : 0n,
    activeAddOns,
    periodEnd,
    billingPeriodId,
    inGraceWindow,
    graceWindowEndsAt,
    activePullAllowanceIds
  };
}

// ── Tx Message Envelopes & Builders ─────────────────────────────────────────

export interface CosmosMsgEnvelope<TTypeUrl extends string = string, TValue = Record<string, unknown>> {
  typeUrl: TTypeUrl;
  value: TValue;
}

export interface MsgGrantCoinPullAllowanceValue {
  subscriber: string;
  allowanceId: string;
  beneficiary: string;
  collectionId: string;
  approvalId: string;
  maxAmountPerPeriod: string;
  quantity: string;
  startTimeMs: string;
  chargeWindowBeforeMs: string;
  graceWindowAfterMs: string;
  validUntilMs: string;
  maxExecutorFee: string;
}

export type MsgGrantCoinPullAllowanceEnvelope = CosmosMsgEnvelope<
  '/tokenization.MsgGrantCoinPullAllowance',
  MsgGrantCoinPullAllowanceValue
>;

export interface MsgRevokeCoinPullAllowanceValue {
  subscriber: string;
  collectionId: string;
  allowanceId: string;
}

export type MsgRevokeCoinPullAllowanceEnvelope = CosmosMsgEnvelope<
  '/tokenization.MsgRevokeCoinPullAllowance',
  MsgRevokeCoinPullAllowanceValue
>;

export interface MsgExecuteCoinPullAllowanceValue {
  executor: string;
  subscriber: string;
  collectionId: string;
  allowanceId: string;
  executorFeeAddress: string;
  requestedExecutorFee: string;
}

export type MsgExecuteCoinPullAllowanceEnvelope = CosmosMsgEnvelope<
  '/tokenization.MsgExecuteCoinPullAllowance',
  MsgExecuteCoinPullAllowanceValue
>;

export interface MsgDeleteIncomingApprovalValue {
  creator: string;
  collectionId: string;
  approvalId: string;
}

export type MsgDeleteIncomingApprovalEnvelope = CosmosMsgEnvelope<
  '/tokenization.MsgDeleteIncomingApproval',
  MsgDeleteIncomingApprovalValue
>;

export interface MsgTransferTokensV2Envelope
  extends CosmosMsgEnvelope<'/tokenization.MsgTransferTokens', Record<string, unknown>> {}

export interface BuildGrantCoinPullAllowanceParams {
  subscriber: string;
  allowanceId: string;
  /** Optional token recipient; defaults to `subscriber`. Set for B2B sponsored seats / Agent Vaults. */
  beneficiary?: string;
  collectionId: bigint | string | number;
  approvalId: string;
  maxAmountPerPeriod: bigint | string | number;
  /** Number of token units (seats) per renewal; defaults to `1n`. */
  quantity?: bigint | string | number;
  startTimeMs: bigint | string | number;
  /** Pre-expiry charge window (defaults to `min(periodLengthMs, 7d)` when periodLengthMs provided, else `7d`). */
  chargeWindowBeforeMs?: bigint | string | number;
  /** Post-expiry dunning/grace retry window (defaults to `3d`). */
  graceWindowAfterMs?: bigint | string | number;
  /** Hard expiration Unix ms (`0` = no expiration). */
  validUntilMs?: bigint | string | number;
  /** Optional cap on keeper/executor fee per renewal (`0` = no tip). */
  maxExecutorFee?: bigint | string | number;
}

/** Build `/tokenization.MsgGrantCoinPullAllowance` (exact chain proto wire shape). */
export function buildMsgGrantCoinPullAllowance(
  params: BuildGrantCoinPullAllowanceParams
): MsgGrantCoinPullAllowanceEnvelope {
  if (!params.subscriber?.trim()) throw new Error('MsgGrantCoinPullAllowance requires subscriber address');
  if (!params.allowanceId?.trim()) throw new Error('MsgGrantCoinPullAllowance requires non-empty allowanceId');
  if (!params.approvalId?.trim()) throw new Error('MsgGrantCoinPullAllowance requires non-empty approvalId');

  const quantity = params.quantity !== undefined ? BigInt(params.quantity) : 1n;
  const maxAmountPerPeriod = BigInt(params.maxAmountPerPeriod);
  const startTimeMs = BigInt(params.startTimeMs);
  const chargeWindowBeforeMs =
    params.chargeWindowBeforeMs !== undefined ? BigInt(params.chargeWindowBeforeMs) : DEFAULT_CHARGE_WINDOW_BEFORE_MS;
  const graceWindowAfterMs =
    params.graceWindowAfterMs !== undefined ? BigInt(params.graceWindowAfterMs) : DEFAULT_GRACE_WINDOW_AFTER_MS;
  const validUntilMs = params.validUntilMs !== undefined ? BigInt(params.validUntilMs) : 0n;
  const maxExecutorFee = params.maxExecutorFee !== undefined ? BigInt(params.maxExecutorFee) : 0n;

  if (quantity <= 0n) throw new Error('MsgGrantCoinPullAllowance quantity must be >= 1');
  if (maxAmountPerPeriod < 0n) throw new Error('MsgGrantCoinPullAllowance maxAmountPerPeriod must be >= 0');
  if (startTimeMs <= 0n) throw new Error('MsgGrantCoinPullAllowance startTimeMs must be > 0');
  if (validUntilMs !== 0n && validUntilMs < startTimeMs) {
    throw new Error('MsgGrantCoinPullAllowance validUntilMs must be 0 or >= startTimeMs');
  }

  return {
    typeUrl: '/tokenization.MsgGrantCoinPullAllowance',
    value: {
      subscriber: params.subscriber,
      allowanceId: params.allowanceId,
      beneficiary: params.beneficiary ?? params.subscriber,
      collectionId: BigInt(params.collectionId).toString(),
      approvalId: params.approvalId,
      maxAmountPerPeriod: maxAmountPerPeriod.toString(),
      quantity: quantity.toString(),
      startTimeMs: startTimeMs.toString(),
      chargeWindowBeforeMs: chargeWindowBeforeMs.toString(),
      graceWindowAfterMs: graceWindowAfterMs.toString(),
      validUntilMs: validUntilMs.toString(),
      maxExecutorFee: maxExecutorFee.toString()
    }
  };
}

/** Build `/tokenization.MsgRevokeCoinPullAllowance` (1-tx instant revocation; never touches paid ownership times). */
export function buildMsgRevokeCoinPullAllowance(params: {
  subscriber: string;
  collectionId: bigint | string | number;
  allowanceId: string;
}): MsgRevokeCoinPullAllowanceEnvelope {
  if (!params.subscriber?.trim()) throw new Error('MsgRevokeCoinPullAllowance requires subscriber address');
  if (!params.allowanceId?.trim()) throw new Error('MsgRevokeCoinPullAllowance requires non-empty allowanceId');
  return {
    typeUrl: '/tokenization.MsgRevokeCoinPullAllowance',
    value: {
      subscriber: params.subscriber,
      collectionId: BigInt(params.collectionId).toString(),
      allowanceId: params.allowanceId
    }
  };
}

/** Build `/tokenization.MsgExecuteCoinPullAllowance` (permissionless zero-float renewal execution). */
export function buildMsgExecuteCoinPullAllowance(params: {
  executor: string;
  subscriber: string;
  collectionId: bigint | string | number;
  allowanceId: string;
  executorFeeAddress?: string;
  requestedExecutorFee?: bigint | string | number;
}): MsgExecuteCoinPullAllowanceEnvelope {
  if (!params.executor?.trim()) throw new Error('MsgExecuteCoinPullAllowance requires executor address');
  if (!params.subscriber?.trim()) throw new Error('MsgExecuteCoinPullAllowance requires subscriber address');
  if (!params.allowanceId?.trim()) throw new Error('MsgExecuteCoinPullAllowance requires non-empty allowanceId');

  const requestedExecutorFee = params.requestedExecutorFee !== undefined ? BigInt(params.requestedExecutorFee) : 0n;
  if (requestedExecutorFee < 0n) throw new Error('requestedExecutorFee must be >= 0');

  return {
    typeUrl: '/tokenization.MsgExecuteCoinPullAllowance',
    value: {
      executor: params.executor,
      subscriber: params.subscriber,
      collectionId: BigInt(params.collectionId).toString(),
      allowanceId: params.allowanceId,
      executorFeeAddress: params.executorFeeAddress ?? params.executor,
      requestedExecutorFee: requestedExecutorFee.toString()
    }
  };
}

/** Alias matching DESIGN_AND_GAP_MATRIX.md naming. */
export const buildExecutePullRenewalTx = buildMsgExecuteCoinPullAllowance;

/** Build granular 1-tx `/tokenization.MsgDeleteIncomingApproval` (replaces whole-list overwrite on v1 cancel). */
export function buildMsgDeleteIncomingApproval(params: {
  creator: string;
  collectionId: bigint | string | number;
  approvalId: string;
}): MsgDeleteIncomingApprovalEnvelope {
  if (!params.creator?.trim()) throw new Error('MsgDeleteIncomingApproval requires creator address');
  if (!params.approvalId?.trim()) throw new Error('MsgDeleteIncomingApproval requires non-empty approvalId');
  return {
    typeUrl: '/tokenization.MsgDeleteIncomingApproval',
    value: {
      creator: params.creator,
      collectionId: BigInt(params.collectionId).toString(),
      approvalId: params.approvalId
    }
  };
}

// ── High-Level Subscriptions v2 Multi-Message Tx Builders ───────────────────

export interface BuildSubscribeV2TxParams {
  subscriber: string;
  /** Optional recipient (defaults to `subscriber`; enables gifting & B2B sponsored seats). */
  beneficiary?: string;
  collectionId: bigint | string | number;
  approvalId: string;
  approvalVersion?: bigint | string | number;
  /** Number of seats to mint & auto-renew (defaults to `1n`). */
  quantity?: bigint | string | number;
  /** Optional initial period start override timestamp in ms. */
  overrideTimestamp?: bigint | string | number;
  /** Pull allowance configuration (omit to perform a one-off prepaid claim without auto-renewal). */
  pullAllowance?: {
    allowanceId: string;
    maxAmountPerPeriod: bigint | string | number;
    startTimeMs: bigint | string | number;
    chargeWindowBeforeMs?: bigint | string | number;
    graceWindowAfterMs?: bigint | string | number;
    validUntilMs?: bigint | string | number;
    maxExecutorFee?: bigint | string | number;
  };
}

/**
 * Build a Subscriptions v2 subscribe transaction:
 * 1) `MsgTransferTokens` minting initial period (with optional seat `scalingMultiplier` & `beneficiary`)
 * 2) `MsgGrantCoinPullAllowance` authorizing zero-float direct renewals (optional)
 */
export function buildSubscribeV2Tx(params: BuildSubscribeV2TxParams): {
  messages: (MsgTransferTokensV2Envelope | MsgGrantCoinPullAllowanceEnvelope)[];
} {
  const beneficiary = params.beneficiary ?? params.subscriber;
  const quantity = params.quantity !== undefined ? BigInt(params.quantity) : 1n;
  const version = BigInt(params.approvalVersion ?? 0n).toString();

  const precalculationOptions: Record<string, unknown> = {};
  if (params.overrideTimestamp !== undefined) {
    precalculationOptions.overrideTimestamp = BigInt(params.overrideTimestamp).toString();
  }
  if (quantity > 1n) {
    precalculationOptions.scalingMultiplier = quantity.toString();
  }

  const mintMsg: MsgTransferTokensV2Envelope = {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator: params.subscriber,
      collectionId: BigInt(params.collectionId).toString(),
      transfers: [
        {
          from: 'Mint',
          toAddresses: [beneficiary],
          balances: [],
          precalculateBalancesFromApproval: {
            approvalId: params.approvalId,
            approvalLevel: 'collection',
            approverAddress: '',
            version,
            ...(Object.keys(precalculationOptions).length > 0 ? { precalculationOptions } : {})
          },
          prioritizedApprovals: [
            {
              approvalId: params.approvalId,
              approvalLevel: 'collection',
              approverAddress: '',
              version
            }
          ],
          onlyCheckPrioritizedCollectionApprovals: true,
          onlyCheckPrioritizedOutgoingApprovals: false,
          onlyCheckPrioritizedIncomingApprovals: false,
          memo: ''
        }
      ]
    }
  };

  const messages: (MsgTransferTokensV2Envelope | MsgGrantCoinPullAllowanceEnvelope)[] = [mintMsg];

  if (params.pullAllowance) {
    messages.push(
      buildMsgGrantCoinPullAllowance({
        subscriber: params.subscriber,
        beneficiary,
        collectionId: params.collectionId,
        approvalId: params.approvalId,
        quantity,
        ...params.pullAllowance
      })
    );
  }

  return { messages };
}

export interface BuildUpgradeV2TxParams {
  subscriber: string;
  collectionId: bigint | string | number;
  /** Upgrade approval ID on the collection (e.g. `subscription-upgrade-1-to-2`). */
  upgradeApprovalId: string;
  upgradeApprovalVersion?: bigint | string | number;
  /** CAS race guard: reverts on-chain if a racing renewal extended `periodEnd` past this timestamp. */
  expectedMaxEndTime: bigint | string | number;
  /** Optional slippage cap per denom after on-chain proration. */
  maxCoinPayment?: readonly { denom: string; amount: bigint | string | number }[];
  /** Number of seats being upgraded (only set scalingMultiplier when > 1). */
  seats?: bigint | string | number;
  /** Optional existing pull allowance ID to revoke atomically in the same Cosmos tx. */
  revokeAllowanceId?: string;
  /** Optional new pull allowance for the upgraded tier anchored at `periodEnd + 1`. */
  grantPullAllowance?: Omit<BuildGrantCoinPullAllowanceParams, 'subscriber' | 'collectionId'>;
}

/**
 * Build a race-safe single atomic Cosmos transaction for mid-period Subscriptions v2 upgrades:
 * 1) `MsgTransferTokens` against the collection upgrade approval (`allowPrecalcFromSurrender` + `expectedMaxEndTime` CAS + `maxCoinPayment` slippage cap)
 * 2) Optional `MsgRevokeCoinPullAllowance` (old tier)
 * 3) Optional `MsgGrantCoinPullAllowance` (new tier anchored at `periodEnd + 1`)
 */
export function buildUpgradeV2Tx(params: BuildUpgradeV2TxParams): {
  messages: (MsgTransferTokensV2Envelope | MsgRevokeCoinPullAllowanceEnvelope | MsgGrantCoinPullAllowanceEnvelope)[];
} {
  const version = BigInt(params.upgradeApprovalVersion ?? 0n).toString();
  const expectedMaxEndTime = BigInt(params.expectedMaxEndTime);
  if (expectedMaxEndTime <= 0n) {
    throw new Error('buildUpgradeV2Tx requires expectedMaxEndTime > 0 for on-chain CAS race safety.');
  }

  const seats = params.seats !== undefined ? BigInt(params.seats) : 1n;
  const precalculationOptions: Record<string, unknown> = {
    expectedMaxEndTime: expectedMaxEndTime.toString()
  };
  if (seats > 1n) {
    precalculationOptions.scalingMultiplier = seats.toString();
  }
  if (params.maxCoinPayment && params.maxCoinPayment.length > 0) {
    precalculationOptions.maxCoinPayment = params.maxCoinPayment.map((c) => ({
      denom: c.denom,
      amount: BigInt(c.amount).toString()
    }));
  }

  const upgradeMsg: MsgTransferTokensV2Envelope = {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator: params.subscriber,
      collectionId: BigInt(params.collectionId).toString(),
      transfers: [
        {
          from: 'Mint',
          toAddresses: [params.subscriber],
          balances: [],
          precalculateBalancesFromApproval: {
            approvalId: params.upgradeApprovalId,
            approvalLevel: 'collection',
            approverAddress: '',
            version,
            precalculationOptions
          },
          prioritizedApprovals: [
            {
              approvalId: params.upgradeApprovalId,
              approvalLevel: 'collection',
              approverAddress: '',
              version
            }
          ],
          onlyCheckPrioritizedCollectionApprovals: true,
          onlyCheckPrioritizedOutgoingApprovals: false,
          onlyCheckPrioritizedIncomingApprovals: false,
          memo: ''
        }
      ]
    }
  };

  const messages: (
    | MsgTransferTokensV2Envelope
    | MsgRevokeCoinPullAllowanceEnvelope
    | MsgGrantCoinPullAllowanceEnvelope
  )[] = [upgradeMsg];

  if (params.revokeAllowanceId) {
    messages.push(
      buildMsgRevokeCoinPullAllowance({
        subscriber: params.subscriber,
        collectionId: params.collectionId,
        allowanceId: params.revokeAllowanceId
      })
    );
  }

  if (params.grantPullAllowance) {
    messages.push(
      buildMsgGrantCoinPullAllowance({
        subscriber: params.subscriber,
        collectionId: params.collectionId,
        ...params.grantPullAllowance
      })
    );
  }

  return { messages };
}

export interface BuildScheduleDowngradeV2TxParams {
  subscriber: string;
  beneficiary?: string;
  collectionId: bigint | string | number;
  /** Current higher-tier pull allowance ID to revoke atomically. */
  revokeAllowanceId: string;
  /** Target lower-tier faucet approval ID. */
  targetApprovalId: string;
  /** New allowance ID for the lower tier. */
  newAllowanceId: string;
  /** Current period end timestamp in ms; new allowance starts at `currentPeriodEnd + 1`. */
  currentPeriodEnd: bigint | string | number;
  maxAmountPerPeriod: bigint | string | number;
  quantity?: bigint | string | number;
  chargeWindowBeforeMs?: bigint | string | number;
  graceWindowAfterMs?: bigint | string | number;
  validUntilMs?: bigint | string | number;
  maxExecutorFee?: bigint | string | number;
}

/**
 * Build a single atomic Cosmos tx scheduling an end-of-period downgrade:
 * `[MsgRevokeCoinPullAllowance(oldTier), MsgGrantCoinPullAllowance(newTier, startTimeMs = currentPeriodEnd + 1)]`.
 * Paid higher-tier access remains untouched until `currentPeriodEnd`.
 */
export function buildScheduleDowngradeV2Tx(params: BuildScheduleDowngradeV2TxParams): {
  messages: [MsgRevokeCoinPullAllowanceEnvelope, MsgGrantCoinPullAllowanceEnvelope];
} {
  const periodEnd = BigInt(params.currentPeriodEnd);
  if (periodEnd <= 0n) {
    throw new Error('buildScheduleDowngradeV2Tx requires currentPeriodEnd > 0.');
  }
  const revokeMsg = buildMsgRevokeCoinPullAllowance({
    subscriber: params.subscriber,
    collectionId: params.collectionId,
    allowanceId: params.revokeAllowanceId
  });
  const grantMsg = buildMsgGrantCoinPullAllowance({
    subscriber: params.subscriber,
    beneficiary: params.beneficiary ?? params.subscriber,
    collectionId: params.collectionId,
    allowanceId: params.newAllowanceId,
    approvalId: params.targetApprovalId,
    maxAmountPerPeriod: params.maxAmountPerPeriod,
    quantity: params.quantity ?? 1n,
    startTimeMs: periodEnd + 1n,
    chargeWindowBeforeMs: params.chargeWindowBeforeMs,
    graceWindowAfterMs: params.graceWindowAfterMs,
    validUntilMs: params.validUntilMs,
    maxExecutorFee: params.maxExecutorFee
  });
  return { messages: [revokeMsg, grantMsg] };
}

/**
 * Build a 1-tx instant cancellation message:
 * - For Subscriptions v2 (`allowanceId`): emits `MsgRevokeCoinPullAllowance`
 * - For Subscriptions v1 (`incomingApprovalId`): emits granular 1-tx `MsgDeleteIncomingApproval`
 * Paid ownership times are NEVER revoked.
 */
export function buildCancelV2Tx(
  params:
    | {
        mode: 'v2';
        subscriber: string;
        collectionId: bigint | string | number;
        allowanceId: string;
      }
    | {
        mode: 'v1';
        subscriber: string;
        collectionId: bigint | string | number;
        incomingApprovalId: string;
      }
): MsgRevokeCoinPullAllowanceEnvelope | MsgDeleteIncomingApprovalEnvelope {
  if (params.mode === 'v2') {
    return buildMsgRevokeCoinPullAllowance({
      subscriber: params.subscriber,
      collectionId: params.collectionId,
      allowanceId: params.allowanceId
    });
  }
  return buildMsgDeleteIncomingApproval({
    creator: params.subscriber,
    collectionId: params.collectionId,
    approvalId: params.incomingApprovalId
  });
}

export interface BuildAddSeatsV2TxParams {
  subscriber: string;
  beneficiary?: string;
  collectionId: bigint | string | number;
  /** Seat top-up approval ID (e.g. `subscription-seats-topup-1`). */
  seatTopUpApprovalId: string;
  seatTopUpApprovalVersion?: bigint | string | number;
  /** Tier token ID to add seats to. */
  tokenId: bigint | string | number;
  /** Number of additional seats to mint over `[startTimeMs, periodEnd]`. */
  additionalSeats: bigint | string | number;
  /** Window start timestamp in Unix ms (typically current time / block time). */
  startTimeMs: bigint | string | number;
  /** Active billing period end timestamp in Unix ms (co-terms new seats with existing seats). */
  periodEnd: bigint | string | number;
  /** Optional slippage cap per denom. */
  maxCoinPayment?: readonly { denom: string; amount: bigint | string | number }[];
  /** Optional pull allowance replacement so future renewals bill the updated total seat count. */
  revokeAllowanceId?: string;
  grantUpdatedPullAllowance?: Omit<BuildGrantCoinPullAllowanceParams, 'subscriber' | 'collectionId'>;
}

/**
 * Build an atomic B2B mid-cycle seat-addition transaction:
 * 1) `MsgTransferTokens` minting `additionalSeats` over `[startTimeMs, periodEnd]` via the seat top-up approval (`TimeWindowBounds` + `allowAmountScaling` + `LINEAR_CEIL` proration)
 * 2) Optional `MsgRevokeCoinPullAllowance` + `MsgGrantCoinPullAllowance` updating renewal quantity.
 */
export function buildAddSeatsV2Tx(params: BuildAddSeatsV2TxParams): {
  messages: (MsgTransferTokensV2Envelope | MsgRevokeCoinPullAllowanceEnvelope | MsgGrantCoinPullAllowanceEnvelope)[];
} {
  const beneficiary = params.beneficiary ?? params.subscriber;
  const additionalSeats = BigInt(params.additionalSeats);
  const startTimeMs = BigInt(params.startTimeMs);
  const periodEnd = BigInt(params.periodEnd);
  const tokenId = BigInt(params.tokenId);
  const version = BigInt(params.seatTopUpApprovalVersion ?? 0n).toString();

  if (additionalSeats <= 0n) throw new Error('additionalSeats must be >= 1');
  if (periodEnd < startTimeMs) throw new Error('periodEnd must be >= startTimeMs');

  const mintSeatsMsg: MsgTransferTokensV2Envelope = {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator: params.subscriber,
      collectionId: BigInt(params.collectionId).toString(),
      transfers: [
        {
          from: 'Mint',
          toAddresses: [beneficiary],
          balances: [
            {
              amount: additionalSeats.toString(),
              tokenIds: [{ start: tokenId.toString(), end: tokenId.toString() }],
              ownershipTimes: [{ start: startTimeMs.toString(), end: periodEnd.toString() }]
            }
          ],
          ...(params.maxCoinPayment && params.maxCoinPayment.length > 0
            ? {
                precalculateBalancesFromApproval: {
                  approvalId: params.seatTopUpApprovalId,
                  approvalLevel: 'collection',
                  approverAddress: '',
                  version,
                  precalculationOptions: {
                    scalingMultiplier: additionalSeats.toString(),
                    maxCoinPayment: params.maxCoinPayment.map((c) => ({
                      denom: c.denom,
                      amount: BigInt(c.amount).toString()
                    }))
                  }
                }
              }
            : {}),
          prioritizedApprovals: [
            {
              approvalId: params.seatTopUpApprovalId,
              approvalLevel: 'collection',
              approverAddress: '',
              version
            }
          ],
          onlyCheckPrioritizedCollectionApprovals: true,
          onlyCheckPrioritizedOutgoingApprovals: false,
          onlyCheckPrioritizedIncomingApprovals: false,
          memo: ''
        }
      ]
    }
  };

  const messages: (
    | MsgTransferTokensV2Envelope
    | MsgRevokeCoinPullAllowanceEnvelope
    | MsgGrantCoinPullAllowanceEnvelope
  )[] = [mintSeatsMsg];

  if (params.revokeAllowanceId) {
    messages.push(
      buildMsgRevokeCoinPullAllowance({
        subscriber: params.subscriber,
        collectionId: params.collectionId,
        allowanceId: params.revokeAllowanceId
      })
    );
  }
  if (params.grantUpdatedPullAllowance) {
    messages.push(
      buildMsgGrantCoinPullAllowance({
        subscriber: params.subscriber,
        collectionId: params.collectionId,
        ...params.grantUpdatedPullAllowance
      })
    );
  }

  return { messages };
}

// Re-export key interfaces for convenience
export type {
  iCoinPullAllowance,
  iRequiredTokenSurrender,
  iTimeWindowBounds,
  PullOutcome,
  TimeProrationMode
};
