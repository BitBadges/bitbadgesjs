import { iCollectionDoc } from '@/api-indexer/docs-types/interfaces.js';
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

export const doesCollectionFollowSubscriptionProtocol = (collection?: Readonly<iCollectionDoc<bigint>>) => {
  if (!collection) {
    return false;
  }

  const subscriptionApprovals = collection.collectionApprovals.filter((approval) => isSubscriptionFaucetApproval(approval));
  if (subscriptionApprovals.length < 1) {
    return false;
  }

  // Since we removed timelineTimes, we just check if the standard exists
  const found = collection.standards.includes('Subscriptions');

  if (!found) {
    return false;
  }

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

  if (allSubscriptionTokenIdsSorted.length !== 1) {
    return false;
  }

  if (collection.validTokenIds.length !== 1) {
    return false;
  }

  if (collection.validTokenIds.length !== allSubscriptionTokenIdsSorted.length) {
    return false;
  }

  for (let i = 0; i < collection.validTokenIds.length; i++) {
    if (
      collection.validTokenIds[i].start !== allSubscriptionTokenIdsSorted[i].start ||
      collection.validTokenIds[i].end !== allSubscriptionTokenIdsSorted[i].end
    ) {
      return false;
    }
  }

  return true;
};

export const isSubscriptionFaucetApproval = (approval: iCollectionApproval<bigint>) => {
  if (approval.fromListId !== 'Mint') {
    return false;
  }

  const approvalCriteria = approval.approvalCriteria;
  if (!approvalCriteria?.coinTransfers) {
    return false;
  }

  if (approvalCriteria.coinTransfers.length < 1) {
    return false;
  }

  const allDenoms = new Set<string>();
  for (const coinTransfer of approvalCriteria.coinTransfers) {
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

  if (allDenoms.size !== 1) {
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

  //Needs this to be true for the subscription faucet to work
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

  if (approvalCriteria.merkleChallenges?.length) {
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
