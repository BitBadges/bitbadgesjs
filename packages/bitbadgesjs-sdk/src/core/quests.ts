import { iCollectionDoc } from '@/api-indexer/docs-types/interfaces.js';
import type { iCollectionApproval } from '@/interfaces/types/approvals.js';
import { UintRangeArray } from './uintRanges.js';
import { hasFixedSingleTokenIncrementedBalances } from './incremented-balances-validation.js';

export const doesCollectionFollowProtocol = (collection: Readonly<iCollectionDoc<bigint>>, protocol: string) => {
  if (!collection) {
    return false;
  }

  // Since we removed timelineTimes, we just check if the standard exists
  const found = collection.standards.includes(protocol);

  if (!found) {
    return false;
  }

  return true;
};

export const doesCollectionFollowQuestProtocol = (collection: Readonly<iCollectionDoc<bigint>>) => {
  if (!doesCollectionFollowProtocol(collection, 'Quests')) {
    return false;
  }

  // Assert valid token IDs are only 1n-1n
  const tokenIds = UintRangeArray.From(collection.validTokenIds).sortAndMerge().convert(BigInt);
  if (tokenIds.length !== 1 || tokenIds.size() !== 1n) {
    return false;
  }

  if (tokenIds[0].start !== 1n || tokenIds[0].end !== 1n) {
    return false;
  }

  return true;
};

export const isQuestApproval = (approval: iCollectionApproval<bigint>) => {
  const approvalCriteria = approval.approvalCriteria;
  if (!approvalCriteria) {
    return false;
  }

  if (approval.fromListId !== 'Mint') {
    return false;
  }

  if (!approvalCriteria.merkleChallenges || approvalCriteria.merkleChallenges.length !== 1) {
    return false;
  }

  let merkleChallenge = approvalCriteria.merkleChallenges?.[0];
  if (merkleChallenge.maxUsesPerLeaf !== 1n) {
    return false;
  }

  if (approvalCriteria.mustOwnTokens?.length) {
    return false;
  }

  if (merkleChallenge.useCreatorAddressAsLeaf) {
    return false;
  }

  const maxNumTransfers = approvalCriteria.maxNumTransfers?.overallMaxNumTransfers;
  if (!maxNumTransfers) {
    return false;
  }

  if (maxNumTransfers <= 0n) {
    return false;
  }

  if ((approvalCriteria.coinTransfers ?? []).length > 1) {
    return false;
  }

  for (const coinTransfer of approvalCriteria.coinTransfers ?? []) {
    if (coinTransfer.coins.length !== 1) {
      return false;
    }

    if (!coinTransfer.overrideFromWithApproverAddress || !coinTransfer.overrideToWithInitiator) {
      return false;
    }
  }

  if (!hasFixedSingleTokenIncrementedBalances(approvalCriteria)) {
    return false;
  }

  if (approvalCriteria.requireToEqualsInitiatedBy) {
    return false;
  }

  return true;
};
