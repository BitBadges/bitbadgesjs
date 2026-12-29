import type { iApprovalCriteria } from '@/interfaces/types/approvals.js';
import { UintRangeArray } from './uintRanges.js';

/**
 * Validates the fixed single-token `incrementedBalances` shape shared by
 * invoices, scheduled payments, quests, and legacy product approvals:
 * one startBalance for token ID [1, 1] with amount 1n, zero increments,
 * no duration/override/scaling, and zeroed recurringOwnershipTimes.
 */
export function hasFixedSingleTokenIncrementedBalances(approvalCriteria: iApprovalCriteria<bigint>): boolean {
  const incrementedBalances = approvalCriteria.predeterminedBalances?.incrementedBalances;
  if (!incrementedBalances) return false;
  if (incrementedBalances.startBalances.length !== 1) return false;

  const allTokenIds = UintRangeArray.From(incrementedBalances.startBalances[0].tokenIds).sortAndMerge().convert(BigInt);
  if (allTokenIds.length !== 1 || allTokenIds.size() !== 1n) return false;
  if (allTokenIds[0].start !== 1n || allTokenIds[0].end !== 1n) return false;
  if (incrementedBalances.startBalances[0].amount !== 1n) return false;

  if (
    incrementedBalances.incrementTokenIdsBy !== 0n ||
    incrementedBalances.incrementOwnershipTimesBy !== 0n ||
    incrementedBalances.durationFromTimestamp !== 0n ||
    incrementedBalances.allowOverrideTimestamp ||
    incrementedBalances.allowAmountScaling ||
    incrementedBalances.recurringOwnershipTimes.startTime !== 0n ||
    incrementedBalances.recurringOwnershipTimes.intervalLength !== 0n ||
    incrementedBalances.recurringOwnershipTimes.chargePeriodLength !== 0n
  ) {
    return false;
  }

  return true;
}
