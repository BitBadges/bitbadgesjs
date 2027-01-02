import { iCollectionDoc } from '@/api-indexer/docs-types/interfaces.js';
import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import type {
  iCollectionApproval,
  iPredeterminedBalances,
  iResetTimeIntervals,
  iUserIncomingApproval,
  iUserIncomingApprovalWithDetails
} from '@/interfaces/types/approvals.js';
import type { iUintRange } from '@/interfaces/types/core.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { AddressList } from './addressLists.js';
import type { iCollectionApprovalWithDetails } from './approvals.js';

type SubscriptionAccessBalance = {
  amount: bigint | string | number;
  tokenIds: { start: bigint | string | number; end: bigint | string | number }[];
  ownershipTimes: { start: bigint | string | number; end: bigint | string | number }[];
};

/** Ownership is independent of recurring consent; missing lookup state never means no access. */
export function getSubscriptionAccessStatus(tokenId: bigint, balances: readonly SubscriptionAccessBalance[] | undefined, now = BigInt(Date.now())) {
  if (!balances) {
    return {
      status: 'unavailable' as const, isSubscribed: null, subscribedTimes: null,
      currentAccessEndsAt: null, futureAccessTimes: null, nextAccessStartsAt: null
    };
  }
  const subscribedTimes = UintRangeArray.From(balances
    .filter(balance => BigInt(balance.amount) > 0n && balance.tokenIds.some(range => BigInt(range.start) <= tokenId && tokenId <= BigInt(range.end)))
    .flatMap(balance => balance.ownershipTimes.map(range => ({ start: BigInt(range.start), end: BigInt(range.end) }))))
    .sortAndMerge().map(range => ({ start: range.start, end: range.end }));
  const current = subscribedTimes.find(range => range.start <= now && now <= range.end);
  return {
    status: 'available' as const,
    isSubscribed: !!current,
    subscribedTimes,
    currentAccessEndsAt: current?.end ?? null,
    futureAccessTimes: subscribedTimes.filter(range => range.end > now).map(range => ({ start: range.start > now ? range.start : now + 1n, end: range.end })),
    nextAccessStartsAt: subscribedTimes.find(range => range.start > now)?.start ?? null
  };
}

/** A recorded consent is not evidence of a successful or guaranteed future charge. */
export function getSubscriptionRenewalConsentStatus(
  faucet: Pick<iCollectionApproval<bigint>, 'transferTimes'>,
  approval: Pick<iUserIncomingApproval<bigint>, 'transferTimes'> | undefined,
  now = BigInt(Date.now())
) {
  if (!approval) return 'none' as const;

  const userFuture: Array<{ start: bigint; end: bigint }> = [];
  for (let i = 0; i < approval.transferTimes.length; i++) {
    const w = approval.transferTimes[i];
    if (w.end >= now) {
      userFuture.push({ start: w.start, end: w.end });
    }
  }
  if (userFuture.length === 0) return 'expired' as const;

  const faucetFuture: Array<{ start: bigint; end: bigint }> = [];
  for (let i = 0; i < faucet.transferTimes.length; i++) {
    const w = faucet.transferTimes[i];
    if (w.end >= now) {
      faucetFuture.push({ start: w.start, end: w.end });
    }
  }
  if (faucetFuture.length === 0) return 'expired' as const;

  // Bounded small-input fast path avoids sorting overhead for typical 1-4 window configs
  if (userFuture.length * faucetFuture.length <= 64) {
    for (let i = 0; i < userFuture.length; i++) {
      const u = userFuture[i];
      // complexity-ok: bounded small-input fast path (userFuture.length * faucetFuture.length <= 64)
      for (let j = 0; j < faucetFuture.length; j++) {
        const f = faucetFuture[j];
        if (u.start <= f.end && f.start <= u.end) {
          return 'recorded' as const;
        }
      }
    }
    return 'expired' as const;
  }

  // Monotone O((U + F) log(U + F)) sweep:
  // exists (u, f) with f.start <= u.end && u.start <= f.end  <=>  exists u with max_{f: f.start <= u.end} f.end >= u.start
  // Exact even if any input range is inverted (start > end).
  userFuture.sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  faucetFuture.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));

  let j = 0;
  let maxFaucetEnd: bigint | null = null;
  for (let i = 0; i < userFuture.length; i++) {
    const u = userFuture[i];
    // complexity-ok: monotone two-pointer advance, j increments at most faucetFuture.length times total
    while (j < faucetFuture.length && faucetFuture[j].start <= u.end) {
      const fEnd = faucetFuture[j].end;
      if (maxFaucetEnd === null || fEnd > maxFaucetEnd) {
        maxFaucetEnd = fEnd;
      }
      j++;
    }
    if (maxFaucetEnd !== null && u.start <= maxFaucetEnd) {
      return 'recorded' as const;
    }
  }
  return 'expired' as const;
}

export const getCurrentInterval = (resetTimeIntervals: iResetTimeIntervals<bigint> | undefined) => {
  // If no resets, we just treat it as one big interval
  if (!resetTimeIntervals || resetTimeIntervals.startTime === 0n || resetTimeIntervals.intervalLength === 0n) {
    return { start: 1n, end: GO_MAX_UINT_64 };
  }

  const currTime = BigInt(Date.now());
  const startTime = resetTimeIntervals.startTime;
  const intervalLength = resetTimeIntervals.intervalLength;

  // Little hacky, but we treat anything before the start time as one interval
  // It then resets at the start time and recurs forever
  if (currTime < startTime) {
    return { start: 1n, end: startTime - 1n };
  }

  const currInterval = (currTime - startTime) / intervalLength;
  const currIntervalStart = startTime + currInterval * intervalLength;
  const currIntervalEnd = currIntervalStart + intervalLength - 1n;

  return {
    start: currIntervalStart,
    end: currIntervalEnd
  };
};

export const trackerNeedsReset = (resetTimeIntervals: iResetTimeIntervals<bigint>, lastUpdatedAt: bigint) => {
  const currentInterval = getCurrentInterval(resetTimeIntervals);
  return lastUpdatedAt < currentInterval.start;
};

export const getNextChargeTime = (predeterminedBalances: iPredeterminedBalances<bigint> | undefined) => {
  const currentInterval = getCurrentInterval({
    startTime: predeterminedBalances?.incrementedBalances.recurringOwnershipTimes.startTime ?? 0n,
    intervalLength: predeterminedBalances?.incrementedBalances.recurringOwnershipTimes.intervalLength ?? 0n
  });

  const nextInterval = {
    start: currentInterval.end + 1n,
    end: currentInterval.end + (predeterminedBalances?.incrementedBalances.recurringOwnershipTimes.intervalLength ?? 0n)
  };

  return nextInterval.start - (predeterminedBalances?.incrementedBalances.recurringOwnershipTimes.chargePeriodLength ?? 0n);
};

function hasValidSubscriptionMintSkeleton(approval: iCollectionApproval<bigint>): boolean {
  if (approval.fromListId !== 'Mint') {
    return false;
  }

  const approvalCriteria = approval.approvalCriteria;
  if (!approvalCriteria) {
    return false;
  }

  const incrementedBalances = approvalCriteria.predeterminedBalances?.incrementedBalances;
  if (!incrementedBalances) {
    return false;
  }

  if (incrementedBalances.startBalances.length !== 1) {
    return false;
  }

  const approvalTokenIds = approval.tokenIds;
  if (approvalTokenIds.length !== 1 || UintRangeArray.From(approvalTokenIds).sortAndMerge().convert(BigInt).size() !== 1n) {
    return false;
  }

  const allTokenIds = UintRangeArray.From(incrementedBalances.startBalances[0].tokenIds).sortAndMerge().convert(BigInt);
  if (allTokenIds.length !== 1 || allTokenIds.size() !== 1n) {
    return false;
  }

  const amount = incrementedBalances.startBalances[0].amount;
  if (amount !== 1n) {
    return false;
  }

  if (incrementedBalances.incrementTokenIdsBy !== 0n) {
    return false;
  }

  if (incrementedBalances.incrementOwnershipTimesBy !== 0n) {
    return false;
  }

  if (incrementedBalances.durationFromTimestamp === 0n) {
    return false;
  }

  // Needs this to be true for the subscription faucet to work
  if (!incrementedBalances.allowOverrideTimestamp) {
    return false;
  }

  // Amount scaling is incompatible with subscription standard (fixed per-period amounts)
  if (incrementedBalances.allowAmountScaling) {
    return false;
  }

  if (incrementedBalances.recurringOwnershipTimes.startTime !== 0n) {
    return false;
  }

  if (incrementedBalances.recurringOwnershipTimes.intervalLength !== 0n) {
    return false;
  }

  if (incrementedBalances.recurringOwnershipTimes.chargePeriodLength !== 0n) {
    return false;
  }

  if (approvalCriteria.requireFromEqualsInitiatedBy) {
    return false;
  }

  if (approvalCriteria.requireToEqualsInitiatedBy) {
    return false;
  }

  if (approvalCriteria.overridesToIncomingApprovals) {
    return false;
  }

  return true;
}

function hasValidSingleDenomCoinTransfers(
  approval: iCollectionApproval<bigint>,
  allowEmpty: boolean
): boolean {
  const coinTransfers = approval.approvalCriteria?.coinTransfers;
  if (!coinTransfers || coinTransfers.length === 0) {
    return allowEmpty;
  }

  const allDenoms = new Set<string>();
  for (const coinTransfer of coinTransfers) {
    if (!coinTransfer.coins || coinTransfer.coins.length === 0) {
      return false;
    }
    if (coinTransfer.overrideFromWithApproverAddress || coinTransfer.overrideToWithInitiator) {
      return false;
    }
    for (const coin of coinTransfer.coins) {
      if (!coin.denom) {
        return false;
      }
      allDenoms.add(coin.denom);
    }
  }

  return allDenoms.size === 1;
}

/**
 * Returns true if `approval` is a v2 dedicated Trial approval:
 * Mint approval with valid subscription duration skeleton, `perToAddressMaxNumTransfers === 1n`,
 * and either free (`coinTransfers: []`) or single-denom paid trial, identified either by
 * empty coinTransfers or `approvalId` starting with `subscription-trial`.
 */
export const isSubscriptionTrialApproval = (approval: iCollectionApproval<bigint>): boolean => {
  if (!hasValidSubscriptionMintSkeleton(approval)) {
    return false;
  }
  const ac = approval.approvalCriteria;
  if (!ac) return false;
  if (ac.merkleChallenges?.length || (ac as any).dynamicStoreChallenges?.length) {
    return false;
  }
  if (ac.maxNumTransfers?.perToAddressMaxNumTransfers !== 1n) {
    return false;
  }
  const hasCoins = (ac.coinTransfers?.length ?? 0) > 0;
  const isTrialId = typeof approval.approvalId === 'string' && approval.approvalId.startsWith('subscription-trial');
  if (hasCoins && !isTrialId) {
    return false;
  }
  return hasValidSingleDenomCoinTransfers(approval, true);
};

/**
 * Returns true if `approval` is a v2 promotional Coupon approval:
 * Mint approval with valid subscription duration skeleton, gated by `merkleChallenges` or
 * `dynamicStoreChallenges`, with `perToAddressMaxNumTransfers >= 1n` and empty or single-denom price.
 */
export const isSubscriptionCouponApproval = (approval: iCollectionApproval<bigint>): boolean => {
  if (!hasValidSubscriptionMintSkeleton(approval)) {
    return false;
  }
  const ac = approval.approvalCriteria;
  if (!ac) return false;
  const hasChallenge =
    (ac.merkleChallenges?.length ?? 0) > 0 || ((ac as any).dynamicStoreChallenges?.length ?? 0) > 0;
  if (!hasChallenge) {
    return false;
  }
  if (!ac.maxNumTransfers || ac.maxNumTransfers.perToAddressMaxNumTransfers < 1n) {
    return false;
  }
  return hasValidSingleDenomCoinTransfers(approval, true);
};

/**
 * Returns true if `approval` is a v2 Add-On approval:
 * paid subscription faucet gated by `mustOwnTokens` (`collectionId === '0'`,
 * `overrideWithCurrentTime: true`, `ownershipCheckParty === 'recipient'`) on an active base tier.
 */
export const isSubscriptionAddOnApproval = (approval: iCollectionApproval<bigint>): boolean => {
  if (!isSubscriptionFaucetApproval(approval)) {
    return false;
  }
  const mustOwn = approval.approvalCriteria?.mustOwnTokens ?? [];
  if (mustOwn.length === 0) {
    return false;
  }
  return mustOwn.some(
    (req) =>
      String(req.collectionId) === '0' &&
      req.overrideWithCurrentTime === true &&
      req.ownershipCheckParty === 'recipient'
  );
};

function getSingleDenomFromApproval(approval: iCollectionApproval<bigint>): string | null {
  const coinTransfers = approval.approvalCriteria?.coinTransfers ?? [];
  for (const ct of coinTransfers) {
    for (const c of ct.coins ?? []) {
      if (c.denom) return c.denom;
    }
  }
  return null;
}

export const doesCollectionFollowSubscriptionProtocol = (collection?: Readonly<iCollectionDoc<bigint>>) => {
  if (!collection) {
    return false;
  }

  // Since we removed timelineTimes, we just check if the standard exists
  const found = collection.standards.includes('Subscriptions');

  if (!found) {
    return false;
  }

  // Fail closed: EVERY Mint approval must disable overridesToIncomingApprovals and
  // classify as a valid subscription faucet, trial, or coupon (no rogue Mint approvals).
  const mintApprovals = collection.collectionApprovals.filter((approval) => approval.fromListId === 'Mint');
  if (mintApprovals.length < 1) {
    return false;
  }

  const paidFaucets: iCollectionApproval<bigint>[] = [];
  const trialApprovals: iCollectionApproval<bigint>[] = [];
  const couponApprovals: iCollectionApproval<bigint>[] = [];
  const addOnApprovals: iCollectionApproval<bigint>[] = [];
  const baseTierFaucets: iCollectionApproval<bigint>[] = [];
  const allMintApprovalsByTokenId = new Map<bigint, iCollectionApproval<bigint>[]>();
  const paidNonTrialDenomsByTokenId = new Map<bigint, Set<string>>();

  for (const approval of mintApprovals) {
    if (approval.approvalCriteria?.overridesToIncomingApprovals) {
      return false;
    }

    const isTrial = isSubscriptionTrialApproval(approval);
    const isCoupon = isSubscriptionCouponApproval(approval);
    const isFaucet = isSubscriptionFaucetApproval(approval);

    if (!isTrial && !isCoupon && !isFaucet) {
      return false;
    }

    const tid = BigInt(approval.tokenIds[0].start);
    const mintList = allMintApprovalsByTokenId.get(tid) ?? [];
    mintList.push(approval);
    allMintApprovalsByTokenId.set(tid, mintList);

    if (isTrial) {
      trialApprovals.push(approval);
    } else if (isCoupon) {
      couponApprovals.push(approval);
    } else if (isFaucet) {
      paidFaucets.push(approval);
      if (isSubscriptionAddOnApproval(approval)) {
        addOnApprovals.push(approval);
      } else {
        baseTierFaucets.push(approval);
      }

      const denom = getSingleDenomFromApproval(approval);
      if (!denom) {
        return false;
      }
      const seenDenoms = paidNonTrialDenomsByTokenId.get(tid) ?? new Set<string>();
      if (seenDenoms.has(denom)) {
        return false;
      }
      seenDenoms.add(denom);
      paidNonTrialDenomsByTokenId.set(tid, seenDenoms);
    }
  }

  // Require at least 1 paid base tier (collections with only trials/add-ons/coupons fail closed)
  const paidBaseTokenIds = new Set<bigint>();
  for (const faucet of baseTierFaucets) {
    for (const r of faucet.tokenIds) {
      paidBaseTokenIds.add(BigInt(r.start));
    }
  }
  if (paidBaseTokenIds.size === 0) {
    return false;
  }

  const addOnTokenIds = new Set<bigint>();
  for (const addOn of addOnApprovals) {
    for (const r of addOn.tokenIds) {
      addOnTokenIds.add(BigInt(r.start));
    }
  }

  // Enforce dedicated Trial Token IDs separate from BOTH paid base tier and add-on token IDs
  for (const trial of trialApprovals) {
    for (const r of trial.tokenIds) {
      const tid = BigInt(r.start);
      if (paidBaseTokenIds.has(tid) || addOnTokenIds.has(tid)) {
        return false;
      }
    }
  }

  // Enforce mustPrioritize === true on ALL parallel Mint approvals sharing a tokenId
  for (const parallelGroup of allMintApprovalsByTokenId.values()) {
    if (parallelGroup.length > 1) {
      if (parallelGroup.some((appr) => appr.approvalCriteria?.mustPrioritize !== true)) {
        return false;
      }
    }
  }

  const subscriptionApprovals = [...paidFaucets, ...trialApprovals, ...couponApprovals];

  // Assert valid token IDs match merged union across all subscription approvals (single sortAndMerge)
  const allSubscriptionTokenIdsSorted = new UintRangeArray<bigint>();
  for (let i = 0; i < subscriptionApprovals.length; i++) {
    const tokenIds = subscriptionApprovals[i].tokenIds;
    if (Array.isArray(tokenIds)) {
      for (let j = 0; j < tokenIds.length; j++) {
        const r = tokenIds[j];
        if (r !== null && r !== undefined && typeof r === 'object') {
          Array.prototype.push.call(allSubscriptionTokenIdsSorted, new UintRange<bigint>({ start: BigInt(r.start), end: BigInt(r.end) }));
        }
      }
    } else if (tokenIds !== null && tokenIds !== undefined && typeof tokenIds === 'object') {
      const r = tokenIds as iUintRange<bigint>;
      Array.prototype.push.call(allSubscriptionTokenIdsSorted, new UintRange<bigint>({ start: BigInt(r.start), end: BigInt(r.end) }));
    }
  }
  allSubscriptionTokenIdsSorted.sortAndMerge();

  const hasDedicatedV2TokenIds = trialApprovals.length > 0 || addOnApprovals.length > 0;

  if (!hasDedicatedV2TokenIds) {
    if (allSubscriptionTokenIdsSorted.length !== 1) {
      return false;
    }

    if (collection.validTokenIds.length !== 1) {
      return false;
    }
  } else {
    if (allSubscriptionTokenIdsSorted.length === 0 || collection.validTokenIds.length === 0) {
      return false;
    }
  }

  const validTokenIdsSorted = UintRangeArray.From(
    collection.validTokenIds.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }))
  ).sortAndMerge();

  if (validTokenIdsSorted.length !== allSubscriptionTokenIdsSorted.length) {
    return false;
  }

  for (let i = 0; i < validTokenIdsSorted.length; i++) {
    if (
      validTokenIdsSorted[i].start !== allSubscriptionTokenIdsSorted[i].start ||
      validTokenIdsSorted[i].end !== allSubscriptionTokenIdsSorted[i].end
    ) {
      return false;
    }
  }

  return true;
};

export const isSubscriptionFaucetApproval = (approval: iCollectionApproval<bigint>) => {
  if (!hasValidSubscriptionMintSkeleton(approval)) {
    return false;
  }

  if (!hasValidSingleDenomCoinTransfers(approval, false)) {
    return false;
  }

  if (approval.approvalCriteria?.merkleChallenges?.length) {
    return false;
  }

  if ((approval.approvalCriteria as any)?.dynamicStoreChallenges?.length) {
    return false;
  }

  return true;
};

/** Checks execution compatibility with the current subscription terms. */
export const isUserRecurringApproval = (approval: iUserIncomingApproval<bigint>, subscriptionApproval: iCollectionApproval<bigint>) =>
  matchesRecurringApproval(approval, subscriptionApproval, true);

/** Identifies consent for management/revocation, even after terms change. Never use for charge eligibility. */
export const isUserRecurringApprovalForTier = (approval: iUserIncomingApproval<bigint>, subscriptionApproval: iCollectionApproval<bigint>) =>
  matchesRecurringApproval(approval, subscriptionApproval, false);

const matchesRecurringApproval = (approval: iUserIncomingApproval<bigint>, subscriptionApproval: iCollectionApproval<bigint>, matchTerms: boolean) => {
  if (approval.fromListId !== 'Mint') {
    return false;
  }

  const intervalLength = BigInt(matchTerms
    ? subscriptionApproval.approvalCriteria?.predeterminedBalances?.incrementedBalances.durationFromTimestamp ?? 0
    : approval.approvalCriteria?.predeterminedBalances?.incrementedBalances.recurringOwnershipTimes.intervalLength ?? 0);
  if (intervalLength <= 0n) return false;
  // Bigint-exact cap (matches the producer at userRecurringApproval); the
  // old `Number(intervalLength)` round-trip was lossy for absurd intervals.
  const chargePeriodLength =
    intervalLength < RECURRING_CHARGE_PERIOD_CAP_MS ? intervalLength : RECURRING_CHARGE_PERIOD_CAP_MS;
  const subscriptionAmount = (subscriptionApproval.approvalCriteria?.coinTransfers ?? []).reduce(
    (total, transfer) => total + transfer.coins.reduce((sum, coin) => sum + BigInt(coin.amount), 0n), 0n);
  const approvalAmount = approval.approvalCriteria?.coinTransfers?.[0]?.coins?.[0]?.amount ?? 0n;

  //Ensure token IDs match
  const approvalTokenIds = UintRangeArray.From(approval.tokenIds).sortAndMerge().convert(BigInt);
  const subscriptionTokenIds = UintRangeArray.From(subscriptionApproval.tokenIds).sortAndMerge().convert(BigInt);

  if (approvalTokenIds.length !== subscriptionTokenIds.length) {
    return false;
  }

  for (let i = 0; i < approvalTokenIds.length; i++) {
    if (approvalTokenIds[i].start !== subscriptionTokenIds[i].start || approvalTokenIds[i].end !== subscriptionTokenIds[i].end) {
      return false;
    }
  }

  if (matchTerms && approvalAmount < subscriptionAmount) {
    return false;
  }

  if (approval.tokenIds.length !== 1 || UintRangeArray.From(approval.tokenIds).sortAndMerge().convert(BigInt).size() !== 1n) {
    return false;
  }

  const approvalCriteria = approval.approvalCriteria;
  if (approvalCriteria?.coinTransfers?.length !== 1) {
    return false;
  }

  const coinTransfer = approvalCriteria.coinTransfers[0];
  if (coinTransfer.coins.length !== 1) {
    return false;
  }

  //ensure denom is correct
  if (matchTerms && (subscriptionApproval.approvalCriteria?.coinTransfers ?? []).some(transfer => transfer.coins.some(coin => coin.denom !== coinTransfer.coins[0].denom))) {
    return false;
  }

  if (!coinTransfer.overrideFromWithApproverAddress || !coinTransfer.overrideToWithInitiator) {
    return false;
  }

  const incrementedBalances = approvalCriteria.predeterminedBalances?.incrementedBalances;
  if (!incrementedBalances) {
    return false;
  }

  if (incrementedBalances.startBalances.length !== 1) {
    return false;
  }

  if (incrementedBalances.startBalances[0].amount !== 1n) {
    return false;
  }

  if (
    incrementedBalances.startBalances[0].tokenIds.length !== 1 ||
    UintRangeArray.From(incrementedBalances.startBalances[0].tokenIds).sortAndMerge().convert(BigInt).size() !== 1n
  ) {
    return false;
  }

  if (incrementedBalances.incrementTokenIdsBy !== 0n) {
    return false;
  }

  if (incrementedBalances.incrementOwnershipTimesBy !== 0n) {
    return false;
  }

  if (incrementedBalances.durationFromTimestamp !== 0n) {
    return false;
  }

  if (incrementedBalances.allowOverrideTimestamp) {
    return false;
  }

  // if (incrementedBalances.recurringOwnershipTimes.startTime !== currTime) {
  //   return false;
  // }

  if (incrementedBalances.recurringOwnershipTimes.intervalLength !== intervalLength) {
    return false;
  }

  if (incrementedBalances.recurringOwnershipTimes.chargePeriodLength !== chargePeriodLength) {
    return false;
  }

  // Ensure max 1 transfer and reset time intervals are correct
  const maxNumTransfers = approvalCriteria.maxNumTransfers;
  if (maxNumTransfers?.overallMaxNumTransfers !== 1n) {
    return false;
  }

  // if (maxNumTransfers?.resetTimeIntervals.startTime !== 0n) {
  //   return false;
  // }

  if (maxNumTransfers?.resetTimeIntervals.intervalLength !== intervalLength) {
    return false;
  }

  if (approvalCriteria.requireFromEqualsInitiatedBy) {
    return false;
  }

  if (approvalCriteria.merkleChallenges?.length) {
    return false;
  }

  if (approvalCriteria.mustOwnTokens?.length) {
    return false;
  }

  return true;
};

// ── End-user helper (lifted from frontend UserIncomingApprovalRegistry) ────
//
// Factory for the user's recurring approval — the consent doc a subscriber
// adds to their incoming approvals so the subscription faucet can auto-mint
// each interval. Composed into a MsgUpdateUserApprovals at the caller's
// boundary.
//
// Source of truth was `src/utils/UserIncomingApprovalRegistry.ts` in the
// frontend, which was the only place this shape was constructed before this
// lift. The FE used `i18next.t()` for the `details.name` / `description`
// strings; this version accepts an optional override and falls back to
// the parent subscription approval's `details` (mirroring the FE's
// `{...subscriptionApproval.details, name, description}` spread).

const RECURRING_CHARGE_PERIOD_CAP_MS = 604800000n; // 1 week — caps short-interval grace windows.

export interface UserRecurringApprovalArgs {
  /** The faucet (collection-side) subscription approval this recurring approval consents to. */
  subscriptionApproval: iCollectionApprovalWithDetails<bigint>;
  /** First charge window's start time, in ms since epoch. */
  firstIntervalStartTime: bigint;
  /** Optional tip added on top of the base subscription amount each interval. Pass 0n for no tip. */
  ubadgeTipAmount: bigint;
  /** Outer window during which the recurring approval is active. Typically `UintRangeArray.FullRanges()`. */
  transferTimes: UintRangeArray<bigint>;
  /** Approval id — caller picks; usually a fresh UUID. */
  approvalId: string;
  /** Token ids the subscription mints. Lifted directly from the faucet approval. */
  tokenIds: iUintRange<bigint>[];
  /** Coin denom — must match the faucet's coinTransfer denom. */
  denom: string;
  /** Optional override for `details.name`. Defaults to "Recurring Approval". */
  detailsName?: string;
  /** Optional override for `details.description`. Defaults to a short English string. */
  detailsDescription?: string;
}

/**
 * Build the user-side recurring approval doc for a subscription.
 * Returns the chain-friendly proto shape (`iUserIncomingApproval<bigint>`)
 * — no `fromList` / `initiatedByList` / `details` FE-enrichment fields.
 * The FE wrapper in `UserIncomingApprovalRegistry.userRecurringApproval`
 * re-attaches those for its own display layer.
 */
export function userRecurringApproval(args: UserRecurringApprovalArgs): iUserIncomingApproval<bigint> {
  const {
    subscriptionApproval,
    firstIntervalStartTime,
    ubadgeTipAmount,
    transferTimes,
    approvalId,
    tokenIds,
    denom,
    detailsName,
    detailsDescription
  } = args;

  const intervalLength = BigInt(
    subscriptionApproval.approvalCriteria?.predeterminedBalances?.incrementedBalances.durationFromTimestamp ?? 0
  );
  const chargePeriodLength =
    intervalLength < RECURRING_CHARGE_PERIOD_CAP_MS ? intervalLength : RECURRING_CHARGE_PERIOD_CAP_MS;

  const subscriptionAmount = (subscriptionApproval.approvalCriteria?.coinTransfers ?? []).reduce(
    (total, coinTransfer) =>
      total + (coinTransfer.coins ?? []).reduce((sum, coin) => sum + BigInt(coin.amount), 0n),
    0n
  );

  // Return proto-shape iUserIncomingApproval (no fromList / initiatedByList
  // class-instance fields and no details. The chain binary's strict-JSON
  // parser rejects unknown fields like `fromList` on UserIncomingApproval;
  // the FE wrapper in UserIncomingApprovalRegistry re-adds them for its
  // own display layer.
  return {
    fromListId: 'Mint',
    initiatedByListId: 'All',
    transferTimes,
    tokenIds,
    ownershipTimes: UintRangeArray.FullRanges(),
    approvalId,
    approvalCriteria: {
      coinTransfers: [
        {
          to: '',
          overrideFromWithApproverAddress: true,
          overrideToWithInitiator: true,
          coins: [
            {
              amount: ubadgeTipAmount + subscriptionAmount,
              denom
            }
          ]
        }
      ],
      predeterminedBalances: {
        manualBalances: [],
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false,
          challengeTrackerId: ''
        },
        incrementedBalances: {
          startBalances: [{ amount: 1n, tokenIds, ownershipTimes: UintRangeArray.FullRanges() }],
          incrementTokenIdsBy: 0n,
          incrementOwnershipTimesBy: 0n,
          durationFromTimestamp: 0n,
          allowOverrideTimestamp: false,
          allowOverrideWithAnyValidToken: false,
          allowAmountScaling: false,
          maxScalingMultiplier: 0n,
          recurringOwnershipTimes: {
            startTime: firstIntervalStartTime,
            intervalLength,
            chargePeriodLength
          }
        }
      },
      maxNumTransfers: {
        overallMaxNumTransfers: 1n,
        perToAddressMaxNumTransfers: 0n,
        perFromAddressMaxNumTransfers: 0n,
        perInitiatedByAddressMaxNumTransfers: 0n,
        amountTrackerId: approvalId,
        resetTimeIntervals: {
          startTime: firstIntervalStartTime,
          intervalLength
        }
      },
      approvalAmounts: {
        overallApprovalAmount: 0n,
        perFromAddressApprovalAmount: 0n,
        perToAddressApprovalAmount: 0n,
        perInitiatedByAddressApprovalAmount: 0n,
        amountTrackerId: approvalId,
        resetTimeIntervals: {
          startTime: 0n,
          intervalLength: 0n
        }
      },
      merkleChallenges: [],
      mustOwnTokens: [],
      dynamicStoreChallenges: [],
      ethSignatureChallenges: [],
      votingChallenges: [],
      evmQueryChallenges: [],
      // IncomingApprovalCriteria proto only has requireFromEqualsInitiatedBy
      // (no requireToEquals* — "to" is always the user themselves on an
      // incoming approval). Emitting requireToEqualsInitiatedBy fails the
      // chain binary's strict-JSON parser.
      requireFromEqualsInitiatedBy: false
    },
    version: 0n
    // NOTE: detailsName / detailsDescription on the args object are
    // intentionally IGNORED. They were inherited from the FE
    // signature but `details` is a FE-only enrichment that the chain's
    // strict-JSON parser rejects. Consumers that need display strings
    // should re-attach `details` themselves (the FE wrapper in
    // UserIncomingApprovalRegistry does exactly this).
  } as iUserIncomingApproval<bigint>;
}

// ── Subscriptions v2 Granular Approval Lifecycle & Gifting / B2B Helpers ───

export interface GranularMsgEnvelope<TTypeUrl extends string = string> {
  typeUrl: TTypeUrl;
  value: Record<string, unknown>;
}

function serializeBigIntToStrings<T>(val: T): any {
  if (typeof val === 'bigint') return val.toString();
  if (Array.isArray(val)) return val.map(serializeBigIntToStrings);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined) continue;
      if (k === 'fromList' || k === 'initiatedByList' || k === 'details') continue;
      out[k] = serializeBigIntToStrings(v);
    }
    return out;
  }
  return val;
}

/**
 * 1-tx granular cancel using `MsgDeleteIncomingApproval` (replaces whole-list `MsgUpdateUserApprovals`).
 * Other tiers' recurring approvals and unrelated incoming approvals on the user's account remain untouched.
 */
export function buildCancelSubscriptionMsg(args: {
  creator: string;
  collectionId: string | bigint | number;
  approvalId: string;
}): GranularMsgEnvelope<'/tokenization.MsgDeleteIncomingApproval'> {
  if (!args.approvalId || !args.approvalId.trim()) {
    throw new Error('buildCancelSubscriptionMsg requires a non-empty approvalId.');
  }
  return {
    typeUrl: '/tokenization.MsgDeleteIncomingApproval',
    value: {
      creator: args.creator,
      collectionId: String(args.collectionId),
      approvalId: args.approvalId
    }
  };
}

/**
 * Granular recurring approval creation/update using `MsgSetIncomingApproval`
 * (replaces whole-list `MsgUpdateUserApprovals`).
 */
export function buildEnableRenewalMsg(args: {
  creator: string;
  collectionId: string | bigint | number;
  approval: iUserIncomingApproval<bigint> | Record<string, unknown>;
}): GranularMsgEnvelope<'/tokenization.MsgSetIncomingApproval'> {
  return {
    typeUrl: '/tokenization.MsgSetIncomingApproval',
    value: {
      creator: args.creator,
      collectionId: String(args.collectionId),
      approval: serializeBigIntToStrings(args.approval)
    }
  };
}

/**
 * Atomic scheduled end-of-period upgrade or downgrade:
 * emits `[MsgDeleteIncomingApproval(currentApprovalId), MsgSetIncomingApproval(newTierApproval)]`
 * with `firstIntervalStartTime = effectiveAtMs` so the new tier begins seamlessly at the end of the
 * current paid period without touching any unrelated incoming approvals.
 */
export function buildScheduledPlanChangeMsgs(args: {
  creator: string;
  collectionId: string | bigint | number;
  currentApprovalId: string;
  targetFaucetApproval: iCollectionApprovalWithDetails<bigint>;
  effectiveAtMs: bigint;
  ubadgeTipAmount?: bigint;
  newApprovalId: string;
  denom?: string;
}): [
  GranularMsgEnvelope<'/tokenization.MsgDeleteIncomingApproval'>,
  GranularMsgEnvelope<'/tokenization.MsgSetIncomingApproval'>
] {
  const denom =
    args.denom ??
    args.targetFaucetApproval.approvalCriteria?.coinTransfers?.[0]?.coins?.[0]?.denom ??
    'ubadge';

  const newApproval = userRecurringApproval({
    subscriptionApproval: args.targetFaucetApproval,
    firstIntervalStartTime: args.effectiveAtMs,
    ubadgeTipAmount: args.ubadgeTipAmount ?? 0n,
    transferTimes: UintRangeArray.FullRanges(),
    approvalId: args.newApprovalId,
    tokenIds: args.targetFaucetApproval.tokenIds,
    denom
  });

  return [
    buildCancelSubscriptionMsg({
      creator: args.creator,
      collectionId: args.collectionId,
      approvalId: args.currentApprovalId
    }),
    buildEnableRenewalMsg({
      creator: args.creator,
      collectionId: args.collectionId,
      approval: newApproval
    })
  ];
}

/**
 * Build a `MsgTransferTokens` claim where `creator` pays for the subscription
 * and `recipient` (beneficiary) receives the time-bounded subscription token (gifting / sponsorship).
 */
export function buildSubscriptionGiftClaimMsg(args: {
  creator: string;
  collectionId: string | bigint | number;
  faucetApproval: Pick<iCollectionApproval<bigint>, 'approvalId' | 'version'>;
  recipient: string;
  overrideTimestamp?: bigint;
  memo?: string;
}): GranularMsgEnvelope<'/tokenization.MsgTransferTokens'> {
  const version = String(args.faucetApproval.version ?? '0');
  const precalc: Record<string, unknown> = {
    approvalId: args.faucetApproval.approvalId,
    approvalLevel: 'collection',
    approverAddress: '',
    version
  };
  if (args.overrideTimestamp !== undefined) {
    precalc.precalculationOptions = { overrideTimestamp: args.overrideTimestamp.toString() };
  }
  return {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator: args.creator,
      collectionId: String(args.collectionId),
      transfers: [
        {
          from: 'Mint',
          toAddresses: [args.recipient],
          balances: [],
          precalculateBalancesFromApproval: precalc,
          prioritizedApprovals: [
            {
              approvalId: args.faucetApproval.approvalId,
              approvalLevel: 'collection',
              approverAddress: '',
              version
            }
          ],
          onlyCheckPrioritizedCollectionApprovals: true,
          onlyCheckPrioritizedOutgoingApprovals: false,
          onlyCheckPrioritizedIncomingApprovals: false,
          memo: args.memo ?? ''
        }
      ]
    }
  };
}

/**
 * B2B Team Seats 2-leg `Mint -> Org -> Employee` builder.
 *
 * Leg 1 (`Mint -> orgAddress`): mints one seat token per employee (or explicit `seatCount`) into the
 * organization's seat pool using the tier faucet approval (at `startTimeMs`, yielding ownership window
 * `[startTimeMs, startTimeMs + durationMs - 1]`).
 * Leg 2 (`orgAddress -> employeeAddresses`): assigns 1 seat from the org pool to each employee for that
 * exact ownership window (requires collection transferability or `seatPool` approval).
 */
export function buildTeamSeatMintAndAssignMsgs(args: {
  creator: string;
  collectionId: string | bigint | number;
  faucetApproval: Pick<iCollectionApproval<bigint>, 'approvalId' | 'version' | 'tokenIds' | 'approvalCriteria'>;
  orgAddress: string;
  employeeAddresses: string[];
  /** Optional explicit total seats to mint into the org pool (defaults to `employeeAddresses.length`). */
  seatCount?: number;
  /** Start timestamp in ms for the minted seat window (defaults to `BigInt(Date.now())`). */
  startTimeMs?: bigint;
  /** Optional approvalId for the org -> employee seat transfer (e.g. `'team-seat-assignment'`). */
  seatTransferApprovalId?: string;
  /** Optional version of `seatTransferApprovalId` (defaults to `'0'` for newly created approvals). */
  seatApprovalVersion?: string | bigint | number;
  /**
   * Explicitly opt into returning separate signer legs when `creator !== orgAddress` and
   * `employeeAddresses` is non-empty. Without this flag, mixing two distinct signers is rejected
   * so callers cannot accidentally submit a dual-signer batch to a single-signer broadcast flow.
   */
  allowSeparateSigners?: boolean;
  memo?: string;
}): {
  mintToOrg: GranularMsgEnvelope<'/tokenization.MsgTransferTokens'>;
  orgToEmployees: GranularMsgEnvelope<'/tokenization.MsgTransferTokens'> | null;
  requiresSeparateSigners: boolean;
  signerLegs: Array<{ signer: string; messages: GranularMsgEnvelope<'/tokenization.MsgTransferTokens'>[] }>;
  messages: GranularMsgEnvelope<'/tokenization.MsgTransferTokens'>[];
  ownershipWindow: { start: string; end: string };
} {
  const seatCount = args.seatCount ?? args.employeeAddresses.length;
  if (!Number.isInteger(seatCount) || seatCount < 1) {
    throw new Error('buildTeamSeatMintAndAssignMsgs requires at least 1 seat (employeeAddresses or seatCount >= 1).');
  }
  if (args.employeeAddresses.length > seatCount) {
    throw new Error(
      `Cannot assign ${args.employeeAddresses.length} employees when seatCount is ${seatCount}.`
    );
  }

  const durationMs = BigInt(
    args.faucetApproval.approvalCriteria?.predeterminedBalances?.incrementedBalances.durationFromTimestamp ?? 0
  );
  if (durationMs <= 0n) {
    throw new Error('Faucet approval must have a positive durationFromTimestamp for team seats.');
  }

  const startMs = args.startTimeMs ?? BigInt(Date.now());
  const endMs = startMs + durationMs - 1n;
  const version = String(args.faucetApproval.version ?? '0');
  const seatVersion = String(args.seatApprovalVersion ?? '0');
  const tokenIds = args.faucetApproval.tokenIds.map((r) => ({
    start: BigInt(r.start).toString(),
    end: BigInt(r.end).toString()
  }));

  // Leg 1: Mint -> Org (1 transfer per seat into org pool)
  const mintTransfers = Array.from({ length: seatCount }, () => ({
    from: 'Mint',
    toAddresses: [args.orgAddress],
    balances: [],
    precalculateBalancesFromApproval: {
      approvalId: args.faucetApproval.approvalId,
      approvalLevel: 'collection',
      approverAddress: '',
      version,
      precalculationOptions: {
        overrideTimestamp: startMs.toString()
      }
    },
    prioritizedApprovals: [
      {
        approvalId: args.faucetApproval.approvalId,
        approvalLevel: 'collection',
        approverAddress: '',
        version
      }
    ],
    onlyCheckPrioritizedCollectionApprovals: true,
    onlyCheckPrioritizedOutgoingApprovals: false,
    onlyCheckPrioritizedIncomingApprovals: false,
    memo: args.memo ?? 'Team seat pool mint'
  }));

  const mintToOrg: GranularMsgEnvelope<'/tokenization.MsgTransferTokens'> = {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator: args.creator,
      collectionId: String(args.collectionId),
      transfers: mintTransfers
    }
  };

  // Leg 2: Org -> Employees (assign 1 seat per employee from org pool)
  let orgToEmployees: GranularMsgEnvelope<'/tokenization.MsgTransferTokens'> | null = null;
  if (args.employeeAddresses.length > 0) {
    const seatApprovalRef = args.seatTransferApprovalId
      ? [
          {
            approvalId: args.seatTransferApprovalId,
            approvalLevel: 'collection',
            approverAddress: '',
            version: seatVersion
          }
        ]
      : [];
    orgToEmployees = {
      typeUrl: '/tokenization.MsgTransferTokens',
      value: {
        creator: args.orgAddress,
        collectionId: String(args.collectionId),
        transfers: [
          {
            from: args.orgAddress,
            toAddresses: [...args.employeeAddresses],
            balances: [
              {
                amount: '1',
                tokenIds,
                ownershipTimes: [{ start: startMs.toString(), end: endMs.toString() }]
              }
            ],
            prioritizedApprovals: seatApprovalRef,
            onlyCheckPrioritizedCollectionApprovals: seatApprovalRef.length > 0,
            onlyCheckPrioritizedOutgoingApprovals: false,
            onlyCheckPrioritizedIncomingApprovals: false,
            memo: args.memo ?? 'Team seat assignment'
          }
        ]
      }
    };
  }

  const requiresSeparateSigners = Boolean(orgToEmployees && args.creator !== args.orgAddress);
  if (requiresSeparateSigners && !args.allowSeparateSigners) {
    throw new Error(
      `Cannot combine distinct payer (${args.creator}) and orgAddress (${args.orgAddress}) into a single-signer messages wrapper. Pass allowSeparateSigners: true and broadcast signerLegs separately (Leg 1 signed by ${args.creator}, Leg 2 signed by ${args.orgAddress}).`
    );
  }

  const signerLegs = requiresSeparateSigners
    ? [
        { signer: args.creator, messages: [mintToOrg] },
        { signer: args.orgAddress, messages: [orgToEmployees!] }
      ]
    : [{ signer: args.creator, messages: orgToEmployees ? [mintToOrg, orgToEmployees] : [mintToOrg] }];

  const messages = requiresSeparateSigners
    ? []
    : orgToEmployees
      ? [mintToOrg, orgToEmployees]
      : [mintToOrg];

  return {
    mintToOrg,
    orgToEmployees,
    requiresSeparateSigners,
    signerLegs,
    messages,
    ownershipWindow: { start: startMs.toString(), end: endMs.toString() }
  };
}

/**
 * Reassign an existing team seat from one address (org pool or departing employee) to another.
 * Note: Because subscription collections enforce `noForcefulPostMintTransfers: true`, reassigning a
 * seat held by an employee requires either self-initiation or an outgoing approval from `fromAddress`.
 */
export function buildTeamSeatReassignMsg(args: {
  creator: string;
  collectionId: string | bigint | number;
  fromAddress: string;
  toAddress: string;
  tokenId: string | bigint | number;
  ownershipTimes: Array<{ start: string | bigint | number; end: string | bigint | number }>;
  amount?: string | bigint | number;
  seatTransferApprovalId?: string;
  /** Optional version of `seatTransferApprovalId` (defaults to `'0'` for newly created approvals). */
  seatApprovalVersion?: string | bigint | number;
  memo?: string;
}): GranularMsgEnvelope<'/tokenization.MsgTransferTokens'> {
  const tid = String(args.tokenId);
  const seatVersion = String(args.seatApprovalVersion ?? '0');
  const prioritizedApprovals = args.seatTransferApprovalId
    ? [
        {
          approvalId: args.seatTransferApprovalId,
          approvalLevel: 'collection',
          approverAddress: '',
          version: seatVersion
        }
      ]
    : [];
  return {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator: args.creator,
      collectionId: String(args.collectionId),
      transfers: [
        {
          from: args.fromAddress,
          toAddresses: [args.toAddress],
          balances: [
            {
              amount: String(args.amount ?? '1'),
              tokenIds: [{ start: tid, end: tid }],
              ownershipTimes: args.ownershipTimes.map((r) => ({
                start: BigInt(r.start).toString(),
                end: BigInt(r.end).toString()
              }))
            }
          ],
          prioritizedApprovals,
          onlyCheckPrioritizedCollectionApprovals: prioritizedApprovals.length > 0,
          onlyCheckPrioritizedOutgoingApprovals: false,
          onlyCheckPrioritizedIncomingApprovals: false,
          memo: args.memo ?? 'Team seat reassignment'
        }
      ]
    }
  };
}

// ── Subscription Access Verification Helper ────────────────────────────────

export interface VerifySubscriptionAccessParams {
  collectionId: string | bigint | number;
  address: string;
  /** Optional minimum paid tier token ID (numeric) or approvalId to satisfy. */
  minTier?: string | number | bigint;
  /** Point-in-time check in Unix epoch milliseconds (defaults to `Date.now()`). */
  atTimeMs?: number | bigint;
  /** Optional pre-fetched collection document (skips network fetch when provided). */
  collection?: Readonly<iCollectionDoc<bigint>> | Record<string, any>;
  /** Optional pre-fetched user balance array (skips network fetch when provided). */
  balances?: readonly SubscriptionAccessBalance[];
  /** Optional indexer API base URL (defaults to `BITBADGES_API_URL` env or `https://api.bitbadges.io/api/v0`). */
  apiUrl?: string;
  /** Optional custom fetch implementation for testing or custom HTTP clients. */
  fetchFn?: typeof fetch;
}

export interface SubscriptionAccessVerificationResult {
  active: boolean;
  tierId: string | null;
  seats: number;
  activeAddOns: string[];
  periodEnd: string | null;
  isTrial: boolean;
}

function normalizeCollectionApprovalForCheck(raw: any): iCollectionApproval<bigint> {
  if (!raw || typeof raw !== 'object') return raw;
  const ac = raw.approvalCriteria ?? {};
  const pb = ac.predeterminedBalances;
  const inc = pb?.incrementedBalances;
  const mnt = ac.maxNumTransfers;
  return {
    ...raw,
    tokenIds: (raw.tokenIds ?? []).map((r: any) => ({ start: BigInt(r.start), end: BigInt(r.end) })),
    transferTimes: (raw.transferTimes ?? []).map((r: any) => ({ start: BigInt(r.start), end: BigInt(r.end) })),
    ownershipTimes: (raw.ownershipTimes ?? []).map((r: any) => ({ start: BigInt(r.start), end: BigInt(r.end) })),
    approvalCriteria: {
      ...ac,
      coinTransfers: (ac.coinTransfers ?? []).map((ct: any) => ({
        ...ct,
        coins: (ct.coins ?? []).map((c: any) => ({ ...c, amount: BigInt(c.amount) }))
      })),
      predeterminedBalances: pb
        ? {
            ...pb,
            incrementedBalances: inc
              ? {
                  ...inc,
                  startBalances: (inc.startBalances ?? []).map((sb: any) => ({
                    ...sb,
                    amount: BigInt(sb.amount),
                    tokenIds: (sb.tokenIds ?? []).map((r: any) => ({ start: BigInt(r.start), end: BigInt(r.end) })),
                    ownershipTimes: (sb.ownershipTimes ?? []).map((r: any) => ({
                      start: BigInt(r.start),
                      end: BigInt(r.end)
                    }))
                  })),
                  incrementTokenIdsBy: BigInt(inc.incrementTokenIdsBy ?? 0),
                  incrementOwnershipTimesBy: BigInt(inc.incrementOwnershipTimesBy ?? 0),
                  durationFromTimestamp: BigInt(inc.durationFromTimestamp ?? 0),
                  maxScalingMultiplier: BigInt(inc.maxScalingMultiplier ?? 0),
                  recurringOwnershipTimes: {
                    startTime: BigInt(inc.recurringOwnershipTimes?.startTime ?? 0),
                    intervalLength: BigInt(inc.recurringOwnershipTimes?.intervalLength ?? 0),
                    chargePeriodLength: BigInt(inc.recurringOwnershipTimes?.chargePeriodLength ?? 0)
                  }
                }
              : undefined
          }
        : undefined,
      maxNumTransfers: mnt
        ? {
            ...mnt,
            overallMaxNumTransfers: BigInt(mnt.overallMaxNumTransfers ?? 0),
            perFromAddressMaxNumTransfers: BigInt(mnt.perFromAddressMaxNumTransfers ?? 0),
            perToAddressMaxNumTransfers: BigInt(mnt.perToAddressMaxNumTransfers ?? 0),
            perInitiatedByAddressMaxNumTransfers: BigInt(mnt.perInitiatedByAddressMaxNumTransfers ?? 0)
          }
        : undefined
    }
  } as iCollectionApproval<bigint>;
}

function getActiveSeatsAndPeriodEnd(
  tokenId: bigint,
  balances: readonly SubscriptionAccessBalance[],
  atTime: bigint
): { seats: bigint; periodEnd: bigint | null } {
  let seats = 0n;
  const activeRanges: Array<{ start: bigint; end: bigint }> = [];

  for (const b of balances) {
    const amt = BigInt(b.amount);
    if (amt <= 0n) continue;
    const coversToken = b.tokenIds.some((r) => BigInt(r.start) <= tokenId && tokenId <= BigInt(r.end));
    if (!coversToken) continue;

    let activeHere = false;
    for (const t of b.ownershipTimes) {
      const start = BigInt(t.start);
      const end = BigInt(t.end);
      activeRanges.push({ start, end });
      if (start <= atTime && atTime <= end) {
        activeHere = true;
      }
    }
    if (activeHere) {
      seats += amt;
    }
  }

  if (seats <= 0n) {
    return { seats: 0n, periodEnd: null };
  }

  const merged = UintRangeArray.From(activeRanges).sortAndMerge();
  const covering = merged.find((r) => r.start <= atTime && atTime <= r.end);
  return { seats, periodEnd: covering?.end ?? null };
}

/**
 * Verify whether `address` holds active subscription access on `collectionId` at `atTimeMs`
 * (default: now), distinguishing paid tiers, Trial Token IDs, B2B seat counts, and Add-on Token IDs.
 *
 * Works both with pre-fetched `{ collection, balances }` (zero network I/O) and via live
 * BitBadges Indexer API fetches when omitted.
 */
export async function verifySubscriptionAccess(
  params: VerifySubscriptionAccessParams
): Promise<SubscriptionAccessVerificationResult> {
  const collectionId = String(params.collectionId);
  const atTime = BigInt(params.atTimeMs ?? Date.now());
  const normalizedAddress =
    params.address.startsWith('0x') || params.address.startsWith('0X')
      ? convertToBitBadgesAddress(params.address)
      : params.address;

  const baseUrl = (params.apiUrl ?? (typeof process !== 'undefined' ? process.env?.BITBADGES_API_URL : undefined) ?? 'https://api.bitbadges.io/api/v0').replace(/\/+$/, '');
  const doFetch = params.fetchFn ?? globalThis.fetch;

  let collectionDoc: any = params.collection;
  let userBalances: readonly SubscriptionAccessBalance[] | undefined = params.balances;

  if (!collectionDoc) {
    const res = await doFetch(`${baseUrl}/collection/${encodeURIComponent(collectionId)}`, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Failed to fetch collection ${collectionId} (HTTP ${res.status})`);
    }
    const json = (await res.json()) as any;
    collectionDoc = json?.collection ?? json;
  }

  if (!userBalances) {
    const res = await doFetch(
      `${baseUrl}/collection/${encodeURIComponent(collectionId)}/balance/${encodeURIComponent(normalizedAddress)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to fetch balances for ${normalizedAddress} on collection ${collectionId} (HTTP ${res.status})`);
    }
    const json = (await res.json()) as any;
    const state = json?.balance ?? json;
    userBalances = Array.isArray(state?.balances) ? state.balances : [];
  }

  const normalizedApprovals = (collectionDoc?.collectionApprovals ?? []).map(normalizeCollectionApprovalForCheck);

  const trialTokenIds = new Set<bigint>();
  const addOnTokenIds = new Set<bigint>();
  const paidTierTokenIds = new Set<bigint>();
  const approvalIdToTokenId = new Map<string, bigint>();

  for (const appr of normalizedApprovals) {
    const tid = appr.tokenIds?.[0]?.start;
    if (tid === undefined) continue;
    if (appr.approvalId) {
      approvalIdToTokenId.set(appr.approvalId, tid);
    }
    if (isSubscriptionTrialApproval(appr)) {
      trialTokenIds.add(tid);
    } else if (isSubscriptionAddOnApproval(appr)) {
      addOnTokenIds.add(tid);
    } else if (isSubscriptionFaucetApproval(appr)) {
      paidTierTokenIds.add(tid);
    }
  }

  // Fallback if caller passed a minimal collection without approvals
  if (paidTierTokenIds.size === 0 && trialTokenIds.size === 0 && Array.isArray(collectionDoc?.validTokenIds)) {
    for (const r of collectionDoc.validTokenIds) {
      const start = BigInt(r.start);
      const end = BigInt(r.end);
      for (let t = start; t <= end && t - start < 1000n; t++) {
        paidTierTokenIds.add(t);
      }
    }
  }

  const resolvedBalances: readonly SubscriptionAccessBalance[] = userBalances ?? [];

  // Evaluate active add-ons
  const activeAddOns: string[] = [];
  for (const addOnId of Array.from(addOnTokenIds).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const { seats } = getActiveSeatsAndPeriodEnd(addOnId, resolvedBalances, atTime);
    if (seats > 0n) {
      activeAddOns.push(addOnId.toString());
    }
  }

  // Evaluate active paid tiers (prefer highest active paid tier token ID)
  let bestPaid: { tierId: bigint; seats: bigint; periodEnd: bigint | null } | null = null;
  for (const tierId of Array.from(paidTierTokenIds).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))) {
    const { seats, periodEnd } = getActiveSeatsAndPeriodEnd(tierId, resolvedBalances, atTime);
    if (seats > 0n) {
      bestPaid = { tierId, seats, periodEnd };
      break;
    }
  }

  // Evaluate active trial if no paid tier is active
  let bestTrial: { tierId: bigint; seats: bigint; periodEnd: bigint | null } | null = null;
  if (!bestPaid) {
    for (const trialId of Array.from(trialTokenIds).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const { seats, periodEnd } = getActiveSeatsAndPeriodEnd(trialId, resolvedBalances, atTime);
      if (seats > 0n) {
        bestTrial = { tierId: trialId, seats, periodEnd };
        break;
      }
    }
  }

  const chosen = bestPaid ?? bestTrial;
  if (!chosen) {
    return {
      active: false,
      tierId: null,
      seats: 0,
      activeAddOns,
      periodEnd: null,
      isTrial: false
    };
  }

  const isTrial = !bestPaid && !!bestTrial;
  let meetsMinTier = true;

  if (params.minTier !== undefined) {
    const rawMin = String(params.minTier).trim();
    let minTokenId: bigint | null = null;
    if (/^\d+$/.test(rawMin)) {
      minTokenId = BigInt(rawMin);
    } else if (approvalIdToTokenId.has(rawMin)) {
      minTokenId = approvalIdToTokenId.get(rawMin)!;
    }

    if (minTokenId === null) {
      meetsMinTier = false;
    } else if (isTrial) {
      // Trial access does NOT satisfy a paid tier requirement unless minTier explicitly targets the trial token ID
      meetsMinTier = chosen.tierId === minTokenId;
    } else {
      meetsMinTier = chosen.tierId >= minTokenId;
    }
  }

  const seatsNum = chosen.seats > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(chosen.seats);

  return {
    active: meetsMinTier,
    tierId: chosen.tierId.toString(),
    seats: seatsNum,
    activeAddOns,
    periodEnd: chosen.periodEnd ? chosen.periodEnd.toString() : null,
    isTrial
  };
}
