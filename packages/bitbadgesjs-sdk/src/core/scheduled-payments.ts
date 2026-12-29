import type { iCollectionApproval } from '@/interfaces/types/approvals.js';
import { hasFixedSingleTokenIncrementedBalances } from './incremented-balances-validation.js';

export const isScheduledPaymentApproval = (approval: iCollectionApproval<bigint>) => {
  const approvalCriteria = approval.approvalCriteria;
  if (!approvalCriteria) {
    return false;
  }

  if (approval.fromListId !== 'Mint') {
    return false;
  }

  if (approvalCriteria.merkleChallenges?.length) {
    if (approvalCriteria.merkleChallenges.length !== 1) {
      return false;
    }

    let merkleChallenge = approvalCriteria.merkleChallenges?.[0];
    if (merkleChallenge.maxUsesPerLeaf !== 1n) {
      return false;
    }

    if (merkleChallenge.useCreatorAddressAsLeaf) {
      return false;
    }
  }

  const maxNumTransfers = approvalCriteria.maxNumTransfers?.overallMaxNumTransfers;
  if (!maxNumTransfers) {
    return false;
  }

  // Scheduled payments are one-time use
  if (maxNumTransfers !== 1n) {
    return false;
  }

  // Can have 1 or 2 coin transfers (payment + optional tip)
  const coinTransfers = approvalCriteria.coinTransfers ?? [];
  if (coinTransfers.length === 0) {
    return false;
  }

  if (!hasFixedSingleTokenIncrementedBalances(approvalCriteria)) {
    return false;
  }

  // Scheduled payments should override from outgoing approvals
  if (!approvalCriteria.overridesFromOutgoingApprovals) {
    return false;
  }

  if (approvalCriteria.requireToEqualsInitiatedBy) {
    return false;
  }

  return true;
};
