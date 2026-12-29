/**
 * Subscriptions v2 Unit & Property Tests:
 *   - Exact BigInt proration parity (CEIL_PERIODS, LINEAR_CEIL, minCoinAmount floor, 256-bit amounts, multi-seat, revenue splits)
 *   - computeBillingPeriodId determinism & mid-period upgrade invariance (BB-146 Invariant #3)
 *   - verifySubscriptionAccess (v1 + v2 detection, trials, seats, add-ons, grace windows, canceling, minTier gating)
 *   - buildSubscription v2 builder (heterogeneous tiers, upgrade matrices, isolated trials, B2B seats, add-ons, coupons, v1 coexistence)
 *   - v2 & granular v1 Tx builders (MsgGrant/Revoke/ExecuteCoinPullAllowance, MsgDeleteIncomingApproval, atomic upgrade/downgrade/seats)
 */

import {
  buildAddSeatsV2Tx,
  buildCancelV2Tx,
  buildExecutePullRenewalTx,
  buildMsgDeleteIncomingApproval,
  buildMsgExecuteCoinPullAllowance,
  buildMsgGrantCoinPullAllowance,
  buildMsgRevokeCoinPullAllowance,
  buildScheduleDowngradeV2Tx,
  buildSubscribeV2Tx,
  buildUpgradeV2Tx,
  calculateItemizedUpgradeBreakdown,
  calculateRecommendedMaxAmountPerPeriod,
  calculateSeatAddProration,
  calculateUpgradeProration,
  computeBillingPeriodId,
  computeRemainingWindow,
  computeUpgradeQuote,
  detectSubscriptionVersion,
  isSubscriptionV2AddOnApproval,
  isSubscriptionV2CouponApproval,
  isSubscriptionV2FaucetApproval,
  isSubscriptionV2SeatTopUpApproval,
  isSubscriptionV2TrialApproval,
  isSubscriptionV2UpgradeApproval,
  prorateCoinTransfers,
  SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET,
  SUBSCRIPTION_V2_BURN_ADDRESS,
  SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET,
  SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET,
  TIME_PRORATION_MODE,
  verifySubscriptionAccess
} from './subscriptions-v2.js';
import { doesCollectionFollowSubscriptionProtocol } from './subscriptions.js';
import { buildSubscription } from './builders/subscription.js';
import { normalizeForReview } from './review-normalize.js';
import { convertToBitBadgesAddress } from '../address-converter/converter.js';

const MERCHANT = convertToBitBadgesAddress('0x1111111111111111111111111111111111111111');
const AFFILIATE = convertToBitBadgesAddress('0x2222222222222222222222222222222222222222');
const SUBSCRIBER = convertToBitBadgesAddress('0x3333333333333333333333333333333333333333');
const EMPLOYEE = convertToBitBadgesAddress('0x4444444444444444444444444444444444444444');
const KEEPER = convertToBitBadgesAddress('0x5555555555555555555555555555555555555555');

const THIRTY_DAYS_MS = 2_592_000_000n;
const ONE_DAY_MS = 86_400_000n;

// ===========================================================================
// 1. Exact BigInt Proration Math (Go x/tokenization Parity)
// ===========================================================================

describe('Subscriptions v2 exact BigInt proration math', () => {
  it('CEIL_PERIODS charges full period delta even with 1ms remaining (BB-146 anti-gaming)', () => {
    const res = calculateUpgradeProration({
      fromPrice: 10_000_000n, // $10 USDC (6 decimals)
      toPrice: 25_000_000n, // $25 USDC
      remainingMs: 1n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'CEIL_PERIODS'
    });
    expect(res.mode).toBe(TIME_PRORATION_MODE.CEIL_PERIODS);
    expect(res.deltaPrice).toBe(15_000_000n);
    expect(res.periods).toBe(1n);
    expect(res.amount).toBe(15_000_000n);
  });

  it('CEIL_PERIODS handles exact period boundary and +1ms boundary cleanly', () => {
    const exactOne = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: THIRTY_DAYS_MS,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'CEIL_PERIODS'
    });
    expect(exactOne.periods).toBe(1n);
    expect(exactOne.amount).toBe(15_000_000n);

    const oneMsOver = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: THIRTY_DAYS_MS + 1n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'CEIL_PERIODS'
    });
    expect(oneMsOver.periods).toBe(2n);
    expect(oneMsOver.amount).toBe(30_000_000n);
  });

  it('CEIL_PERIODS handles multi-period prepaid windows (2.5 periods -> 3x delta)', () => {
    const prepaidMs = THIRTY_DAYS_MS * 2n + THIRTY_DAYS_MS / 2n;
    const res = calculateUpgradeProration({
      fromPrice: 10_000_000n,
      toPrice: 25_000_000n,
      remainingMs: prepaidMs,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: TIME_PRORATION_MODE.CEIL_PERIODS,
      seats: 4n
    });
    expect(res.periods).toBe(3n);
    expect(res.amount).toBe(15_000_000n * 4n * 3n); // 180_000_000n
  });

  it('LINEAR_CEIL computes exact ceiling proration across 1ms, half-period, exact period, and multi-period', () => {
    // 1ms remaining -> ceil(15_000_000 * 1 / 2_592_000_000) = 1n
    const oneMs = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: 1n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL'
    });
    expect(oneMs.rawAmount).toBe(1n);
    expect(oneMs.amount).toBe(1n);
    expect(oneMs.floorApplied).toBe(false);

    // Exact half period -> 7_500_000n
    const half = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: THIRTY_DAYS_MS / 2n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL'
    });
    expect(half.amount).toBe(7_500_000n);

    // Non-divisible 1/3 of a period (10 days of 30 days) for delta = 10_000_000 -> ceil(10_000_000 / 3) = 3_333_334n
    const oneThird = calculateUpgradeProration({
      deltaPrice: 10_000_000n,
      remainingMs: THIRTY_DAYS_MS / 3n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL'
    });
    expect(oneThird.amount).toBe(3_333_334n);

    // Exact full period -> exact deltaPrice
    const full = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: THIRTY_DAYS_MS,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL'
    });
    expect(full.amount).toBe(15_000_000n);

    // Multi-period prepay (2.5 periods) -> 37_500_000n
    const multi = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: THIRTY_DAYS_MS * 2n + THIRTY_DAYS_MS / 2n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL'
    });
    expect(multi.amount).toBe(37_500_000n);
  });

  it('LINEAR_CEIL enforces minCoinAmount floor when raw prorated amount is below floor', () => {
    const belowFloor = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: 1n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL',
      minCoinAmount: 1_000_000n // $1 floor
    });
    expect(belowFloor.rawAmount).toBe(1n);
    expect(belowFloor.amount).toBe(1_000_000n);
    expect(belowFloor.floorApplied).toBe(true);

    const aboveFloor = calculateUpgradeProration({
      deltaPrice: 15_000_000n,
      remainingMs: THIRTY_DAYS_MS / 2n,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL',
      minCoinAmount: 1_000_000n
    });
    expect(aboveFloor.rawAmount).toBe(7_500_000n);
    expect(aboveFloor.amount).toBe(7_500_000n);
    expect(aboveFloor.floorApplied).toBe(false);
  });

  it('handles large 256-bit amounts without overflow or IEEE-754 floating-point precision loss', () => {
    const hugeDelta = (1n << 200n) + 12345678901234567890123456789n;
    const res = calculateUpgradeProration({
      deltaPrice: hugeDelta,
      remainingMs: ONE_DAY_MS,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'LINEAR_CEIL',
      seats: 7n
    });
    // Reference exact integer ceil((hugeDelta * 7 * 1) / 30)
    const expected = (hugeDelta * 7n * ONE_DAY_MS + THIRTY_DAYS_MS - 1n) / THIRTY_DAYS_MS;
    expect(res.amount).toBe(expected);
    expect(res.amount > (1n << 190n)).toBe(true);
  });

  it('calculateSeatAddProration defaults to LINEAR_CEIL and supports floor & CEIL_PERIODS', () => {
    // 3 seats at $20/mo with 15 days left -> $30
    const halfCycle = calculateSeatAddProration({
      unitPrice: 20_000_000n,
      additionalSeats: 3n,
      remainingMs: THIRTY_DAYS_MS / 2n,
      referenceDurationMs: THIRTY_DAYS_MS
    });
    expect(halfCycle.mode).toBe(TIME_PRORATION_MODE.LINEAR_CEIL);
    expect(halfCycle.amount).toBe(30_000_000n);

    // 1ms left with $2 floor
    const floored = calculateSeatAddProration({
      unitPrice: 20_000_000n,
      additionalSeats: 1n,
      remainingMs: 1n,
      referenceDurationMs: THIRTY_DAYS_MS,
      minCoinAmount: 2_000_000n
    });
    expect(floored.amount).toBe(2_000_000n);
    expect(floored.floorApplied).toBe(true);

    // Explicit CEIL_PERIODS mode for metered seat packs
    const ceilMode = calculateSeatAddProration({
      unitPrice: 20_000_000n,
      additionalSeats: 2n,
      remainingMs: ONE_DAY_MS,
      referenceDurationMs: THIRTY_DAYS_MS,
      mode: 'CEIL_PERIODS'
    });
    expect(ceilMode.amount).toBe(40_000_000n);
  });

  it('prorateCoinTransfers scales multi-recipient revenue splits independently with exact ceil', () => {
    const { payouts, totalsByDenom } = prorateCoinTransfers(
      [
        {
          to: MERCHANT,
          coins: [{ denom: 'uusdc', amount: '9500000' }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false,
          prorationMode: TIME_PRORATION_MODE.LINEAR_CEIL,
          minCoinAmount: '0'
        },
        {
          to: AFFILIATE,
          coins: [{ denom: 'uusdc', amount: '500000' }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false,
          prorationMode: TIME_PRORATION_MODE.LINEAR_CEIL,
          minCoinAmount: '0'
        }
      ],
      THIRTY_DAYS_MS / 3n,
      THIRTY_DAYS_MS,
      1n
    );
    expect(payouts[0].proratedAmount).toBe(3_166_667n);
    expect(payouts[1].proratedAmount).toBe(166_667n);
    expect(totalsByDenom['uusdc']).toBe(3_333_334n);
  });

  it('rejects negative deltas, non-positive durations, and invalid seat counts', () => {
    expect(() =>
      calculateUpgradeProration({
        fromPrice: 25_000_000n,
        toPrice: 10_000_000n,
        remainingMs: 1000n,
        referenceDurationMs: THIRTY_DAYS_MS,
        mode: 'CEIL_PERIODS'
      })
    ).toThrow(/non-negative/i);
    expect(() =>
      calculateUpgradeProration({
        deltaPrice: 100n,
        remainingMs: 0n,
        referenceDurationMs: THIRTY_DAYS_MS,
        mode: 'CEIL_PERIODS'
      })
    ).toThrow(/remainingMs/);
    expect(() =>
      calculateSeatAddProration({
        unitPrice: 100n,
        additionalSeats: 0n,
        remainingMs: 1000n,
        referenceDurationMs: THIRTY_DAYS_MS
      })
    ).toThrow(/additionalSeats/);
  });

  it('calculateRecommendedMaxAmountPerPeriod includes exact ceil 0.1% protocol fee + maxExecutorFee', () => {
    // 10_000_000 * 5 seats = 50_000_000; 0.1% = 50_000; executorFee = 100_000 -> 50_150_000
    const rec = calculateRecommendedMaxAmountPerPeriod({
      unitPrice: 10_000_000n,
      quantity: 5n,
      maxExecutorFee: 100_000n
    });
    expect(rec.subtotal).toBe(50_000_000n);
    expect(rec.protocolFee).toBe(50_000n);
    expect(rec.maxAmountPerPeriod).toBe(50_150_000n);

    // Non-divisible amount: 1 wei -> ceil(1 * 10 / 10000) = 1 wei protocol fee
    const tiny = calculateRecommendedMaxAmountPerPeriod({ unitPrice: 1n });
    expect(tiny.protocolFee).toBe(1n);
    expect(tiny.maxAmountPerPeriod).toBe(2n);
  });

  it('computeRemainingWindow clips, merges, and computes exact inclusive millisecond total', () => {
    const win = computeRemainingWindow(
      [
        { start: 100n, end: 500n },
        { start: 501n, end: 1000n },
        { start: 2000n, end: 2999n }
      ],
      400n
    );
    expect(win.ranges).toEqual([
      { start: 400n, end: 1000n },
      { start: 2000n, end: 2999n }
    ]);
    // (1000 - 400 + 1) + (2999 - 2000 + 1) = 601 + 1000 = 1601
    expect(win.totalMs).toBe(1601n);
    expect(win.periodEnd).toBe(2999n);
  });
});

// ===========================================================================
// 2. computeBillingPeriodId Invariance Across Mid-Period Tier Upgrades
// ===========================================================================

describe('computeBillingPeriodId (BB-146 Invariant #3)', () => {
  it('returns deterministic 64-char lowercase SHA-256 hex digest', () => {
    const id1 = computeBillingPeriodId(42n, SUBSCRIBER, 1_800_000_000_000n);
    const id2 = computeBillingPeriodId('42', SUBSCRIBER, '1800000000000');
    expect(id1).toMatch(/^[a-f0-9]{64}$/);
    expect(id1).toBe(id2);
  });

  it('remains strictly invariant across mid-period Basic -> Pro -> Enterprise upgrades preserving periodEnd', () => {
    const tStart = 1_750_000_000_000n;
    const periodEnd = tStart + THIRTY_DAYS_MS - 1n;
    const upgradeTime1 = tStart + 5n * ONE_DAY_MS;
    const upgradeTime2 = tStart + 18n * ONE_DAY_MS;

    // Initial Basic tier [tStart, periodEnd]
    const accessBasic = verifySubscriptionAccess({
      collectionId: 99n,
      beneficiary: SUBSCRIBER,
      balances: [{ amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: tStart, end: periodEnd }] }],
      atTimeMs: tStart + 1000n
    });
    // Mid-period upgrade to Pro: Basic burned [upgradeTime1, periodEnd], Pro minted [upgradeTime1, periodEnd]
    const accessPro = verifySubscriptionAccess({
      collectionId: 99n,
      beneficiary: SUBSCRIBER,
      balances: [
        { amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: tStart, end: upgradeTime1 - 1n }] },
        { amount: 1n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: upgradeTime1, end: periodEnd }] }
      ],
      atTimeMs: upgradeTime1 + 1000n
    });
    // Second mid-period upgrade to Enterprise: Pro burned [upgradeTime2, periodEnd], Enterprise minted [upgradeTime2, periodEnd]
    const accessEnterprise = verifySubscriptionAccess({
      collectionId: 99n,
      beneficiary: SUBSCRIBER,
      balances: [
        { amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: tStart, end: upgradeTime1 - 1n }] },
        { amount: 1n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: upgradeTime1, end: upgradeTime2 - 1n }] },
        { amount: 1n, tokenIds: [{ start: 3n, end: 3n }], ownershipTimes: [{ start: upgradeTime2, end: periodEnd }] }
      ],
      atTimeMs: upgradeTime2 + 1000n
    });

    expect(accessBasic.tierTokenId).toBe(1n);
    expect(accessPro.tierTokenId).toBe(2n);
    expect(accessEnterprise.tierTokenId).toBe(3n);

    // ALL THREE share the exact same billingPeriodId!
    expect(accessBasic.billingPeriodId).toBe(accessPro.billingPeriodId);
    expect(accessPro.billingPeriodId).toBe(accessEnterprise.billingPeriodId);
    expect(accessEnterprise.billingPeriodId).toBe(computeBillingPeriodId(99n, SUBSCRIBER, periodEnd));
  });

  it('produces distinct IDs for different collections, beneficiaries, or billing periods', () => {
    const a = computeBillingPeriodId(1n, SUBSCRIBER, 1_800_000_000_000n);
    const b = computeBillingPeriodId(2n, SUBSCRIBER, 1_800_000_000_000n);
    const c = computeBillingPeriodId(1n, EMPLOYEE, 1_800_000_000_000n);
    const d = computeBillingPeriodId(1n, SUBSCRIBER, 1_800_000_000_001n);
    expect(new Set([a, b, c, d]).size).toBe(4);
  });
});

// ===========================================================================
// 3. Subscriptions v2 Builder (Multi-Tier, Trials, Seats, Add-Ons, Coupons, v1 Coexistence)
// ===========================================================================

describe('buildSubscription v2 builder & v1 coexistence', () => {
  const META = { uri: 'https://example.com/saas-v2.json' };
  const MERKLE_ROOT = 'a'.repeat(64);

  it('builds a full-featured Subscriptions v2 collection with heterogeneous tiers, upgrade matrix, isolated trials, seats, add-ons & coupons', () => {
    const msg = buildSubscription({
      version: '2',
      interval: 'monthly',
      denom: 'USDC',
      recipient: MERCHANT,
      upgradePolicy: 'full-period-diff',
      tierConfigs: [
        { name: 'Basic', price: 10, seatsEnabled: true, maxSeats: 25 },
        { name: 'Pro', price: 25, seatsEnabled: true, maxSeats: 50 },
        {
          name: 'Enterprise',
          payouts: [
            { recipient: MERCHANT, amount: 95, denom: 'USDC' },
            { recipient: AFFILIATE, amount: 5, denom: 'USDC' }
          ],
          seatsEnabled: true,
          maxSeats: 200
        }
      ],
      trials: [{ tierIndex: 2, duration: '14d', price: 0, name: 'Pro 14-Day Free Trial' }],
      addOns: [
        { name: '+100GB Storage', price: 5, coTermed: true, minCoinAmount: 0.5 },
        { name: 'Dedicated Support', price: 50, coTermed: false }
      ],
      coupons: [{ tierIndex: 2, discountPrice: 12.5, merkleRoot: MERKLE_ROOT, maxRedemptions: 100 }],
      ...META
    });

    expect(msg.typeUrl).toBe('/tokenization.MsgUniversalUpdateCollection');
    const col = normalizeForReview(msg);

    // Recognized as valid Subscriptions collection AND detected specifically as v2
    expect(doesCollectionFollowSubscriptionProtocol(col)).toBe(true);
    expect(detectSubscriptionVersion(col)).toBe('2');

    const approvals = col.collectionApprovals;

    // 3 base tier faucets (IDs 1, 2, 3) with allowAmountScaling enabled
    const baseFaucets = approvals.filter((a: any) => isSubscriptionV2FaucetApproval(a));
    expect(baseFaucets.map((a: any) => a.approvalId)).toEqual([
      'subscription-tier-1',
      'subscription-tier-2',
      'subscription-tier-3'
    ]);
    expect(baseFaucets[0].approvalCriteria.predeterminedBalances.incrementedBalances.allowAmountScaling).toBe(true);
    expect(baseFaucets[1].approvalCriteria.predeterminedBalances.incrementedBalances.maxScalingMultiplier).toBe(50n);

    // 3 seat top-up approvals
    const seatTopUps = approvals.filter((a: any) => isSubscriptionV2SeatTopUpApproval(a));
    expect(seatTopUps).toHaveLength(3);
    expect(seatTopUps[0].approvalCriteria.coinTransfers[0].prorationMode).toBe(TIME_PRORATION_MODE.LINEAR_CEIL);

    // 3 ascending upgrade paths: 1->2 ($15), 1->3 ($90), 2->3 ($75)
    const upgrades = approvals.filter((a: any) => isSubscriptionV2UpgradeApproval(a));
    expect(upgrades.map((a: any) => a.approvalId).sort()).toEqual([
      'subscription-upgrade-1-to-2',
      'subscription-upgrade-1-to-3',
      'subscription-upgrade-2-to-3'
    ]);

    const up1to2 = upgrades.find((a: any) => a.approvalId === 'subscription-upgrade-1-to-2')!;
    expect(up1to2.approvalCriteria.mustPrioritize).toBe(true);
    expect(up1to2.approvalCriteria.requireToEqualsInitiatedBy).toBe(true);
    expect(up1to2.approvalCriteria.requiredTokenSurrenders[0]).toMatchObject({
      collectionId: 0n,
      tokenIds: [{ start: 1n, end: 1n }],
      amount: 1n,
      fromParty: 'initiator',
      toAddress: SUBSCRIPTION_V2_BURN_ADDRESS,
      matchTransferOwnershipTimes: true,
      mustExhaustFutureOwnership: true
    });
    expect(up1to2.approvalCriteria.predeterminedBalances.incrementedBalances.timeWindowBounds).toMatchObject({
      minDurationMs: 1n,
      referenceDurationMs: THIRTY_DAYS_MS,
      requireStartAtOrAfterNow: true,
      allowPrecalcFromSurrender: true
    });
    expect(up1to2.approvalCriteria.coinTransfers[0].prorationMode).toBe(TIME_PRORATION_MODE.CEIL_PERIODS);
    expect(up1to2.approvalCriteria.coinTransfers[0].coins[0].amount).toBe(15_000_000n);

    // Isolated Trial Token ID = 1002 (NOT paid tier 2!) and NEVER referenced in upgrade surrenders
    const trials = approvals.filter((a: any) => isSubscriptionV2TrialApproval(a));
    expect(trials).toHaveLength(1);
    expect(trials[0].tokenIds[0].start).toBe(SUBSCRIPTION_V2_TRIAL_TOKEN_ID_OFFSET + 2n);
    for (const u of upgrades) {
      expect(u.approvalCriteria.requiredTokenSurrenders[0].tokenIds[0].start).not.toBe(1002n);
    }

    // 2 Add-ons (2001 co-termed LINEAR_CEIL, 2002 full-cycle), both gated by mustOwnTokens(1..3)
    const addOns = approvals.filter((a: any) => isSubscriptionV2AddOnApproval(a));
    expect(addOns).toHaveLength(2);
    expect(addOns[0].tokenIds[0].start).toBe(SUBSCRIPTION_V2_ADDON_TOKEN_ID_OFFSET + 1n);
    expect(addOns[0].approvalCriteria.mustOwnTokens[0].tokenIds).toEqual([{ start: 1n, end: 3n }]);
    expect(addOns[0].approvalCriteria.predeterminedBalances.incrementedBalances.timeWindowBounds.referenceDurationMs).toBe(
      THIRTY_DAYS_MS
    );
    expect(addOns[1].approvalCriteria.predeterminedBalances.incrementedBalances.durationFromTimestamp).toBe(THIRTY_DAYS_MS);

    // 1 isolated Promo Coupon (3001) with merkle challenge
    const coupons = approvals.filter((a: any) => isSubscriptionV2CouponApproval(a));
    expect(coupons).toHaveLength(1);
    expect(coupons[0].tokenIds[0].start).toBe(SUBSCRIPTION_V2_COUPON_TOKEN_ID_OFFSET + 1n);
    expect(coupons[0].approvalCriteria.merkleChallenges[0].root).toBe(MERKLE_ROOT);
  });

  it('supports time-prorated upgradePolicy (LINEAR_CEIL + minUpgradeCoinAmount floor)', () => {
    const msg = buildSubscription({
      version: '2',
      interval: 'monthly',
      denom: 'USDC',
      recipient: MERCHANT,
      upgradePolicy: 'time-prorated',
      minUpgradeCoinAmount: 1,
      tierConfigs: [
        { name: 'Basic', price: 10 },
        { name: 'Pro', price: 25 }
      ],
      ...META
    });
    const col = normalizeForReview(msg);
    const up = col.collectionApprovals.find((a: any) => a.approvalId === 'subscription-upgrade-1-to-2');
    expect(up.approvalCriteria.coinTransfers[0].prorationMode).toBe(TIME_PRORATION_MODE.LINEAR_CEIL);
    expect(up.approvalCriteria.coinTransfers[0].minCoinAmount).toBe(1_000_000n);
  });

  it('preserves 100% v1 coexistence when no v2 options are passed', () => {
    const v1Msg = buildSubscription({
      interval: 'monthly',
      price: 10,
      denom: 'USDC',
      recipient: MERCHANT,
      tiers: 2,
      ...META
    });
    const col = normalizeForReview(v1Msg);
    expect(doesCollectionFollowSubscriptionProtocol(col)).toBe(true);
    expect(detectSubscriptionVersion(col)).toBe('1');
    expect(col.collectionApprovals).toHaveLength(2);
    expect(col.collectionApprovals[0].approvalCriteria.requiredTokenSurrenders).toBeUndefined();
    expect(col.collectionApprovals[0].approvalCriteria.predeterminedBalances.incrementedBalances.allowAmountScaling).toBe(false);
  });

  it('computes exact end-to-end upgrade quotes directly from a built v2 collection', () => {
    const msg = buildSubscription({
      version: '2',
      interval: 'monthly',
      denom: 'USDC',
      recipient: MERCHANT,
      upgradePolicy: 'time-prorated',
      minUpgradeCoinAmount: 0.5,
      tierConfigs: [
        { name: 'Basic', price: 10, seatsEnabled: true, maxSeats: 10 },
        { name: 'Pro', price: 25, seatsEnabled: true, maxSeats: 10 }
      ],
      ...META
    });
    const col = { ...normalizeForReview(msg), collectionId: '77' };
    const now = 1_750_000_000_000n;
    const periodEnd = now + THIRTY_DAYS_MS / 2n - 1n; // exact 15 days remaining

    const quote = computeUpgradeQuote({
      collection: col,
      balances: [
        { amount: 3n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: now - 10_000n, end: periodEnd }] }
      ],
      fromTier: 'subscription-tier-1',
      toTier: 'subscription-tier-2',
      beneficiary: SUBSCRIBER,
      nowMs: now
    });

    expect(quote.upgradeApprovalId).toBe('subscription-upgrade-1-to-2');
    expect(quote.seats).toBe(3n);
    expect(quote.remainingMs).toBe(THIRTY_DAYS_MS / 2n);
    // 3 seats * $15 delta * 0.5 period = $22.50 (22_500_000)
    expect(quote.totalAmount).toBe(22_500_000n);
    expect(quote.billingPeriodId).toBe(computeBillingPeriodId(77n, SUBSCRIBER, periodEnd));
  });
});

// ===========================================================================
// 4. Unified Access Verification (v1 + v2, Trials, Seats, Add-Ons, Grace Windows)
// ===========================================================================

describe('verifySubscriptionAccess', () => {
  const now = 1_750_000_000_000n;

  it('distinguishes unavailable balances from confirmed empty balances', () => {
    const unavailable = verifySubscriptionAccess({ collectionId: 1n, beneficiary: SUBSCRIBER, balances: undefined, atTimeMs: now });
    expect(unavailable.status).toBe('unavailable');
    expect(unavailable.active).toBe(false);

    const none = verifySubscriptionAccess({ collectionId: 1n, beneficiary: SUBSCRIBER, balances: [], atTimeMs: now });
    expect(none.status).toBe('available');
    expect(none.lifecycleState).toBe('none');
  });

  it('extracts active tier, seat count, add-ons, billingPeriodId, and enforces minTierTokenId', () => {
    const periodEnd = now + THIRTY_DAYS_MS;
    const access = verifySubscriptionAccess({
      collectionId: 10n,
      beneficiary: EMPLOYEE,
      balances: [
        { amount: 5n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: now - 1000n, end: periodEnd }] },
        { amount: 1n, tokenIds: [{ start: 2001n, end: 2001n }], ownershipTimes: [{ start: now - 1000n, end: periodEnd }] }
      ],
      minTierTokenId: 2n,
      atTimeMs: now
    });
    expect(access.active).toBe(true);
    expect(access.authorized).toBe(true);
    expect(access.lifecycleState).toBe('active');
    expect(access.tierTokenId).toBe(2n);
    expect(access.seats).toBe(5n);
    expect(access.activeAddOns).toEqual([2001n]);
    expect(access.billingPeriodId).toBe(computeBillingPeriodId(10n, EMPLOYEE, periodEnd));

    // Fails minTierTokenId = 3n (Enterprise required)
    const denied = verifySubscriptionAccess({
      collectionId: 10n,
      beneficiary: EMPLOYEE,
      balances: [{ amount: 5n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: now - 1000n, end: periodEnd }] }],
      minTierTokenId: 3n,
      atTimeMs: now
    });
    expect(denied.active).toBe(true);
    expect(denied.authorized).toBe(false);
  });

  it('detects trialing, past_due_grace, canceling, and expired lifecycle states', () => {
    const periodEnd = now + ONE_DAY_MS;
    // Trialing on isolated token 1002
    const trialing = verifySubscriptionAccess({
      collectionId: 10n,
      beneficiary: SUBSCRIBER,
      balances: [{ amount: 1n, tokenIds: [{ start: 1002n, end: 1002n }], ownershipTimes: [{ start: now - 100n, end: periodEnd }] }],
      atTimeMs: now
    });
    expect(trialing.lifecycleState).toBe('trialing');
    expect(trialing.isTrial).toBe(true);
    expect(trialing.trialTokenId).toBe(1002n);

    // Past-due inside CoinPullAllowance graceWindowAfterMs
    const expiredEnd = now - 3_600_000n; // expired 1 hour ago
    const pullAllowance = {
      allowanceId: 'pull-1',
      subscriber: SUBSCRIBER,
      beneficiary: SUBSCRIBER,
      collectionId: 10n,
      approvalId: 'subscription-tier-2',
      approvalVersion: 0n,
      termsHash: '',
      denom: 'uusdc',
      maxAmountPerPeriod: 25_050_000n,
      quantity: 1n,
      startTimeMs: expiredEnd + 1n,
      periodLengthMs: THIRTY_DAYS_MS,
      chargeWindowBeforeMs: 604_800_000n,
      graceWindowAfterMs: 259_200_000n, // 3 days
      validUntilMs: 0n,
      maxExecutorFee: 0n,
      revoked: false,
      lastPulledPeriodIdx: 0n,
      hasPulledOnce: false,
      spentInLastPeriod: 0n
    };

    const inGrace = verifySubscriptionAccess({
      collectionId: 10n,
      beneficiary: SUBSCRIBER,
      balances: [{ amount: 1n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: expiredEnd - THIRTY_DAYS_MS, end: expiredEnd }] }],
      pullAllowances: [pullAllowance],
      atTimeMs: now
    });
    expect(inGrace.lifecycleState).toBe('past_due_grace');
    expect(inGrace.inGraceWindow).toBe(true);
    expect(inGrace.graceWindowEndsAt).toBe(expiredEnd + 1n + 259_200_000n);

    // After grace window expires -> expired
    const pastGrace = verifySubscriptionAccess({
      collectionId: 10n,
      beneficiary: SUBSCRIBER,
      balances: [{ amount: 1n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: expiredEnd - THIRTY_DAYS_MS, end: expiredEnd }] }],
      pullAllowances: [pullAllowance],
      atTimeMs: expiredEnd + 259_200_002n
    });
    expect(pastGrace.lifecycleState).toBe('expired');
    expect(pastGrace.inGraceWindow).toBe(false);

    // Active token with revoked pull allowance -> canceling (paid access preserved!)
    const canceling = verifySubscriptionAccess({
      collectionId: 10n,
      beneficiary: SUBSCRIBER,
      balances: [{ amount: 1n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: now - 1000n, end: periodEnd }] }],
      pullAllowances: [{ ...pullAllowance, revoked: true }],
      atTimeMs: now
    });
    expect(canceling.active).toBe(true);
    expect(canceling.lifecycleState).toBe('canceling');
  });
});

// ===========================================================================
// 5. v2 & Granular v1 Transaction Message Builders
// ===========================================================================

describe('Subscriptions v2 transaction builders', () => {
  it('builds MsgGrantCoinPullAllowance, MsgRevokeCoinPullAllowance, MsgExecuteCoinPullAllowance & MsgDeleteIncomingApproval with exact proto wire shapes', () => {
    const grant = buildMsgGrantCoinPullAllowance({
      subscriber: MERCHANT,
      beneficiary: EMPLOYEE,
      collectionId: 42n,
      allowanceId: 'pull-emp-1',
      approvalId: 'subscription-tier-2',
      maxAmountPerPeriod: 25_050_000n,
      quantity: 1n,
      startTimeMs: 1_800_000_000_000n,
      chargeWindowBeforeMs: 604_800_000n,
      graceWindowAfterMs: 259_200_000n,
      validUntilMs: 0n,
      maxExecutorFee: 10_000n
    });
    expect(grant).toEqual({
      typeUrl: '/tokenization.MsgGrantCoinPullAllowance',
      value: {
        subscriber: MERCHANT,
        allowanceId: 'pull-emp-1',
        beneficiary: EMPLOYEE,
        collectionId: '42',
        approvalId: 'subscription-tier-2',
        maxAmountPerPeriod: '25050000',
        quantity: '1',
        startTimeMs: '1800000000000',
        chargeWindowBeforeMs: '604800000',
        graceWindowAfterMs: '259200000',
        validUntilMs: '0',
        maxExecutorFee: '10000'
      }
    });

    const revoke = buildMsgRevokeCoinPullAllowance({
      subscriber: MERCHANT,
      collectionId: 42n,
      allowanceId: 'pull-emp-1'
    });
    expect(revoke).toEqual({
      typeUrl: '/tokenization.MsgRevokeCoinPullAllowance',
      value: { subscriber: MERCHANT, collectionId: '42', allowanceId: 'pull-emp-1' }
    });

    const exec = buildMsgExecuteCoinPullAllowance({
      executor: KEEPER,
      subscriber: MERCHANT,
      collectionId: 42n,
      allowanceId: 'pull-emp-1',
      requestedExecutorFee: 5_000n
    });
    expect(exec).toEqual(
      buildExecutePullRenewalTx({
        executor: KEEPER,
        subscriber: MERCHANT,
        collectionId: 42n,
        allowanceId: 'pull-emp-1',
        requestedExecutorFee: 5_000n
      })
    );
    expect(exec.typeUrl).toBe('/tokenization.MsgExecuteCoinPullAllowance');
    expect(exec.value.executorFeeAddress).toBe(KEEPER);

    const del = buildMsgDeleteIncomingApproval({ creator: SUBSCRIBER, collectionId: 42n, approvalId: 'old-v1-approval' });
    expect(del).toEqual({
      typeUrl: '/tokenization.MsgDeleteIncomingApproval',
      value: { creator: SUBSCRIBER, collectionId: '42', approvalId: 'old-v1-approval' }
    });
  });

  it('builds atomic Subscribe, Upgrade (with CAS + slippage), ScheduleDowngrade, Cancel (v1 & v2), and AddSeats txs', () => {
    const sub = buildSubscribeV2Tx({
      subscriber: MERCHANT,
      beneficiary: EMPLOYEE,
      collectionId: 42n,
      approvalId: 'subscription-tier-2',
      quantity: 3n,
      pullAllowance: {
        allowanceId: 'pull-team-1',
        maxAmountPerPeriod: 75_100_000n,
        startTimeMs: 1_800_000_000_000n
      }
    });
    expect(sub.messages).toHaveLength(2);
    expect(sub.messages[0].typeUrl).toBe('/tokenization.MsgTransferTokens');
    expect((sub.messages[0].value as any).transfers[0].toAddresses).toEqual([EMPLOYEE]);
    expect((sub.messages[0].value as any).transfers[0].precalculateBalancesFromApproval.precalculationOptions).toEqual({
      scalingMultiplier: '3'
    });
    expect(sub.messages[1].typeUrl).toBe('/tokenization.MsgGrantCoinPullAllowance');

    const upg = buildUpgradeV2Tx({
      subscriber: SUBSCRIBER,
      collectionId: 42n,
      upgradeApprovalId: 'subscription-upgrade-1-to-2',
      expectedMaxEndTime: 1_800_000_000_000n,
      maxCoinPayment: [{ denom: 'uusdc', amount: 15_000_000n }],
      revokeAllowanceId: 'pull-basic',
      grantPullAllowance: {
        allowanceId: 'pull-pro',
        approvalId: 'subscription-tier-2',
        maxAmountPerPeriod: 25_050_000n,
        startTimeMs: 1_800_000_000_001n
      }
    });
    expect(upg.messages.map((m) => m.typeUrl)).toEqual([
      '/tokenization.MsgTransferTokens',
      '/tokenization.MsgRevokeCoinPullAllowance',
      '/tokenization.MsgGrantCoinPullAllowance'
    ]);
    expect((upg.messages[0].value as any).transfers[0].precalculateBalancesFromApproval.precalculationOptions).toEqual({
      expectedMaxEndTime: '1800000000000',
      maxCoinPayment: [{ denom: 'uusdc', amount: '15000000' }]
    });

    const dg = buildScheduleDowngradeV2Tx({
      subscriber: SUBSCRIBER,
      collectionId: 42n,
      revokeAllowanceId: 'pull-pro',
      targetApprovalId: 'subscription-tier-1',
      newAllowanceId: 'pull-basic-next',
      currentPeriodEnd: 1_800_000_000_000n,
      maxAmountPerPeriod: 10_020_000n
    });
    expect(dg.messages.map((m) => m.typeUrl)).toEqual([
      '/tokenization.MsgRevokeCoinPullAllowance',
      '/tokenization.MsgGrantCoinPullAllowance'
    ]);
    expect(dg.messages[1].value.startTimeMs).toBe('1800000000001');

    expect(
      buildCancelV2Tx({ mode: 'v2', subscriber: SUBSCRIBER, collectionId: 42n, allowanceId: 'pull-pro' }).typeUrl
    ).toBe('/tokenization.MsgRevokeCoinPullAllowance');
    expect(
      buildCancelV2Tx({ mode: 'v1', subscriber: SUBSCRIBER, collectionId: 42n, incomingApprovalId: 'v1-rec' }).typeUrl
    ).toBe('/tokenization.MsgDeleteIncomingApproval');

    const seatsTx = buildAddSeatsV2Tx({
      subscriber: MERCHANT,
      collectionId: 42n,
      seatTopUpApprovalId: 'subscription-seats-topup-2',
      tokenId: 2n,
      additionalSeats: 4n,
      startTimeMs: 1_790_000_000_000n,
      periodEnd: 1_800_000_000_000n,
      maxCoinPayment: [{ denom: 'uusdc', amount: 50_000_000n }]
    });
    expect(seatsTx.messages[0].typeUrl).toBe('/tokenization.MsgTransferTokens');
    expect((seatsTx.messages[0].value as any).transfers[0].balances[0]).toEqual({
      amount: '4',
      tokenIds: [{ start: '2', end: '2' }],
      ownershipTimes: [{ start: '1790000000000', end: '1800000000000' }]
    });
  });

  it('computes exact Day-20 itemized breakdown & proves multi-hop super-additivity (Wave 2)', () => {
    const DAY = 86_400_000n;
    const MONTH = 30n * DAY;
    const breakdown = calculateItemizedUpgradeBreakdown({
      fromPrice: 20_000_000n,
      toPrice: 60_000_000n,
      remainingMs: 10n * DAY,
      referenceDurationMs: MONTH,
      mode: 'LINEAR_CEIL',
      seats: 1n
    });
    expect(breakdown.unusedOldTierCredit).toBe(6_666_666n);
    expect(breakdown.newTierRemainderCost).toBe(20_000_000n);
    expect(breakdown.netDueToday).toBe(13_333_334n);
    expect(breakdown.roundingDustUnits).toBe(0n);
    expect(breakdown.zeroValueLeakVerified).toBe(true);

    // Multi-hop conservation: (10 -> 20) + (20 -> 60) >= (10 -> 60), dust <= 1 base unit
    const hop1 = calculateUpgradeProration({
      fromPrice: 10_000_000n,
      toPrice: 20_000_000n,
      remainingMs: 10n * DAY,
      referenceDurationMs: MONTH,
      mode: 'LINEAR_CEIL'
    }).amount;
    const hop2 = calculateUpgradeProration({
      fromPrice: 20_000_000n,
      toPrice: 60_000_000n,
      remainingMs: 10n * DAY,
      referenceDurationMs: MONTH,
      mode: 'LINEAR_CEIL'
    }).amount;
    const direct = calculateUpgradeProration({
      fromPrice: 10_000_000n,
      toPrice: 60_000_000n,
      remainingMs: 10n * DAY,
      referenceDurationMs: MONTH,
      mode: 'LINEAR_CEIL'
    }).amount;
    expect(hop1 + hop2 - direct).toBe(1n);
  });
});
