//TODO: This file should probably be refactored a lot, but it currently works.
//			It is also not user-facing or dev-facing, so I am okay with how it is now
import { BigIntify } from '../common/string-numbers.js';
import { AddressList } from './addressLists.js';
import { AppendOnlyIntervalIndex, OrderedIntervalList, StaticIntervalTree } from './interval-index.js';
import { UintRange, UintRangeArray } from './uintRanges.js';

const { getReservedTrackerList } = AddressList;

//For permissions, we have many types of permissions that are all very similar to each other
//Here, we abstract all those permissions to a UniversalPermission struct in order to reuse code.
//When casting to a UniversalPermission, we use fake dummy values for the unused values to avoid messing up the logic
//
//This file implements certain logic using UniversalPermissions such as overlaps and getting first match only
//This is used in many places around the codebase

//TODO: This file was created with AI from the Go equivalent in github.com/bitbadges/bitbadgeschain. It should be cleaned up to be more idiomatic TypeScript.

export interface UniversalPermission {
  tokenIds: UintRangeArray<bigint>;
  timelineTimes: UintRangeArray<bigint>;
  transferTimes: UintRangeArray<bigint>;
  ownershipTimes: UintRangeArray<bigint>;
  toList: AddressList;
  fromList: AddressList;
  initiatedByList: AddressList;

  approvalIdList: AddressList;
  permanentlyPermittedTimes: UintRangeArray<bigint>;
  permanentlyForbiddenTimes: UintRangeArray<bigint>;

  usesTokenIds: boolean;
  usesTimelineTimes: boolean;
  usesTransferTimes: boolean;
  usesToList: boolean;
  usesFromList: boolean;
  usesInitiatedByList: boolean;
  usesOwnershipTimes: boolean;
  usesApprovalIdList: boolean;

  arbitraryValue: any;
}

export interface UniversalPermissionDetails {
  tokenId: UintRange<bigint>;
  timelineTime: UintRange<bigint>;
  transferTime: UintRange<bigint>;
  ownershipTime: UintRange<bigint>;
  toList: AddressList;
  fromList: AddressList;
  initiatedByList: AddressList;

  approvalIdList: AddressList;

  permanentlyPermittedTimes: UintRangeArray<bigint>;
  permanentlyForbiddenTimes: UintRangeArray<bigint>;

  arbitraryValue: any;
}

export interface Overlap {
  overlap: UniversalPermissionDetails;
  firstDetails: UniversalPermissionDetails;
  secondDetails: UniversalPermissionDetails;
}

const toBigIntFast = (v: bigint | number | string): bigint => (typeof v === 'bigint' ? v : BigInt(v));

/**
 * Zero-allocation 8D overlap predicate between two UniversalPermissionDetails.
 * Checks the 4 cheap UintRange dimensions before any AddressList checks.
 */
export function universalPermissionDetailsOverlap(a: UniversalPermissionDetails, b: UniversalPermissionDetails): boolean {
  if (toBigIntFast(b.timelineTime.end) < toBigIntFast(a.timelineTime.start) || toBigIntFast(b.timelineTime.start) > toBigIntFast(a.timelineTime.end)) {
    return false;
  }
  if (toBigIntFast(b.tokenId.end) < toBigIntFast(a.tokenId.start) || toBigIntFast(b.tokenId.start) > toBigIntFast(a.tokenId.end)) {
    return false;
  }
  if (toBigIntFast(b.transferTime.end) < toBigIntFast(a.transferTime.start) || toBigIntFast(b.transferTime.start) > toBigIntFast(a.transferTime.end)) {
    return false;
  }
  if (toBigIntFast(b.ownershipTime.end) < toBigIntFast(a.ownershipTime.start) || toBigIntFast(b.ownershipTime.start) > toBigIntFast(a.ownershipTime.end)) {
    return false;
  }
  if (!AddressList.hasOverlap(a.toList, b.toList)) return false;
  if (!AddressList.hasOverlap(a.fromList, b.fromList)) return false;
  if (!AddressList.hasOverlap(a.initiatedByList, b.initiatedByList)) return false;
  if (!AddressList.hasOverlap(a.approvalIdList, b.approvalIdList)) return false;
  return true;
}

type RangeDim = 'tokenId' | 'timelineTime' | 'transferTime' | 'ownershipTime';

const RANGE_DIMS: readonly RangeDim[] = ['tokenId', 'timelineTime', 'transferTime', 'ownershipTime'];

function getDimStart(d: UniversalPermissionDetails, dim: RangeDim): bigint {
  return toBigIntFast(d[dim].start);
}

function getDimEnd(d: UniversalPermissionDetails, dim: RangeDim): bigint {
  return toBigIntFast(d[dim].end);
}

/**
 * Samples up to 64 evenly-spaced details to pick the range dimension with the
 * highest interval cardinality for spatial indexing.
 */
function pickBestRangeDim(details: readonly UniversalPermissionDetails[]): RangeDim {
  const len = details.length;
  if (len <= 1) return 'tokenId';

  const sampleCount = len < 64 ? len : 64;
  const step = len / sampleCount;
  let bestDim: RangeDim = 'tokenId';
  let bestDistinct = -1;

  for (let dIdx = 0; dIdx < RANGE_DIMS.length; dIdx++) {
    const dim = RANGE_DIMS[dIdx];
    const seen = new Set<string>();
    // complexity-ok: bounded sample of at most 64 items across 4 fixed dimensions
    for (let s = 0; s < sampleCount; s++) {
      const r = details[Math.floor(s * step)][dim];
      seen.add(`${r.start}:${r.end}`);
    }
    if (seen.size > bestDistinct) {
      bestDistinct = seen.size;
      bestDim = dim;
    }
  }
  return bestDim;
}

function removeOverlapsFromDetailsIndexed(
  baseDetails: UniversalPermissionDetails[],
  overlaps: Overlap[]
): UniversalPermissionDetails[] {
  if (baseDetails.length === 0 || overlaps.length === 0) return baseDetails;
  if (baseDetails.length <= 16 && overlaps.length <= 16) {
    let remaining = baseDetails;
    for (let i = 0; i < overlaps.length; i++) {
      remaining = universalRemoveOverlapFromValuesRemainingOnly(overlaps[i].overlap, remaining);
      if (remaining.length === 0) break;
    }
    return remaining;
  }

  const dim = pickBestRangeDim(baseDetails);
  const getStart = (d: UniversalPermissionDetails) => getDimStart(d, dim);
  const getEnd = (d: UniversalPermissionDetails) => getDimEnd(d, dim);

  const list = new OrderedIntervalList<UniversalPermissionDetails>();
  for (let i = 0; i < baseDetails.length; i++) {
    const d = baseDetails[i];
    list.append(getDimStart(d, dim), getDimEnd(d, dim), d);
  }

  for (let i = 0; i < overlaps.length; i++) {
    if (list.size === 0) break;
    const ov = overlaps[i].overlap;
    const matches = list.queryOverlapsInOrder(getDimStart(ov, dim), getDimEnd(ov, dim));
    // complexity-ok: visits only interval-tree-overlapping remaining details
    for (let m = 0; m < matches.length; m++) {
      const node = matches[m];
      if (!universalPermissionDetailsOverlap(node.item, ov)) continue;
      const [remaining] = universalRemoveOverlapsCore(ov, node.item, false, true);
      list.replaceNode(node, remaining, getStart, getEnd);
    }
  }

  return list.toArray();
}

export function getOverlapsAndNonOverlaps(
  firstDetails: UniversalPermissionDetails[],
  secondDetails: UniversalPermissionDetails[]
): [Overlap[], UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  const allOverlaps: Overlap[] = [];

  if (firstDetails.length === 0 || secondDetails.length === 0) {
    return [allOverlaps, firstDetails, secondDetails];
  }

  if (firstDetails.length <= 16 && secondDetails.length <= 16) {
    let inOldButNotNew = firstDetails;
    let inNewButNotOld = secondDetails;

    for (let i = 0; i < firstDetails.length; i++) {
      const oldPermission = firstDetails[i];
      // complexity-ok: bounded small-input fast path (<= 16 x 16)
      for (let j = 0; j < secondDetails.length; j++) {
        const newPermission = secondDetails[j];
        if (!universalPermissionDetailsOverlap(oldPermission, newPermission)) continue;
        const [, overlaps] = universalRemoveOverlapsCore(newPermission, oldPermission, true, true);
        // complexity-ok: bounded small-input fast path (<= 16 x 16)
        for (let k = 0; k < overlaps.length; k++) {
          allOverlaps.push({
            overlap: overlaps[k],
            firstDetails: oldPermission,
            secondDetails: newPermission
          });
        }
      }
    }

    for (let i = 0; i < allOverlaps.length; i++) {
      const ov = allOverlaps[i].overlap;
      inOldButNotNew = universalRemoveOverlapFromValuesRemainingOnly(ov, inOldButNotNew);
      inNewButNotOld = universalRemoveOverlapFromValuesRemainingOnly(ov, inNewButNotOld);
    }

    return [allOverlaps, inOldButNotNew, inNewButNotOld];
  }

  // Index secondDetails on its highest-cardinality range dimension in O(M log M)
  const secondDim = pickBestRangeDim(secondDetails);
  const secondEntries = new Array<{ start: bigint; end: bigint; origIdx: number; item: UniversalPermissionDetails }>(secondDetails.length);
  for (let j = 0; j < secondDetails.length; j++) {
    const d = secondDetails[j];
    secondEntries[j] = { start: getDimStart(d, secondDim), end: getDimEnd(d, secondDim), origIdx: j, item: d };
  }
  const secondTree = new StaticIntervalTree(secondEntries);

  for (let i = 0; i < firstDetails.length; i++) {
    const oldPermission = firstDetails[i];
    const candidates = secondTree.queryOverlapsInOrder(getDimStart(oldPermission, secondDim), getDimEnd(oldPermission, secondDim));
    // complexity-ok: visits only interval-tree-overlapping candidates from secondDetails
    for (let c = 0; c < candidates.length; c++) {
      const newPermission = candidates[c];
      if (!universalPermissionDetailsOverlap(oldPermission, newPermission)) continue;
      const [, overlaps] = universalRemoveOverlapsCore(newPermission, oldPermission, true, true);
      // complexity-ok: emits overlapping segments for matched pair
      for (let k = 0; k < overlaps.length; k++) {
        allOverlaps.push({
          overlap: overlaps[k],
          firstDetails: oldPermission,
          secondDetails: newPermission
        });
      }
    }
  }

  if (allOverlaps.length === 0) {
    return [allOverlaps, firstDetails, secondDetails];
  }

  const inOldButNotNew = removeOverlapsFromDetailsIndexed(firstDetails, allOverlaps);
  const inNewButNotOld = removeOverlapsFromDetailsIndexed(secondDetails, allOverlaps);
  return [allOverlaps, inOldButNotNew, inNewButNotOld];
}

interface HandledListSets {
  toSet?: Set<string>;
  fromSet?: Set<string>;
  initSet?: Set<string>;
  apprSet?: Set<string>;
}

function buildHandledListSets(handled: UniversalPermissionDetails): HandledListSets {
  return {
    toSet: handled.toList.addresses.length > 0 ? new Set(handled.toList.addresses) : undefined,
    fromSet: handled.fromList.addresses.length > 0 ? new Set(handled.fromList.addresses) : undefined,
    initSet: handled.initiatedByList.addresses.length > 0 ? new Set(handled.initiatedByList.addresses) : undefined,
    apprSet: handled.approvalIdList.addresses.length > 0 ? new Set(handled.approvalIdList.addresses) : undefined
  };
}

function universalPermissionDetailsOverlapWithSets(
  a: UniversalPermissionDetails,
  b: UniversalPermissionDetails,
  bSets?: HandledListSets
): boolean {
  if (toBigIntFast(b.timelineTime.end) < toBigIntFast(a.timelineTime.start) || toBigIntFast(b.timelineTime.start) > toBigIntFast(a.timelineTime.end)) {
    return false;
  }
  if (toBigIntFast(b.tokenId.end) < toBigIntFast(a.tokenId.start) || toBigIntFast(b.tokenId.start) > toBigIntFast(a.tokenId.end)) {
    return false;
  }
  if (toBigIntFast(b.transferTime.end) < toBigIntFast(a.transferTime.start) || toBigIntFast(b.transferTime.start) > toBigIntFast(a.transferTime.end)) {
    return false;
  }
  if (toBigIntFast(b.ownershipTime.end) < toBigIntFast(a.ownershipTime.start) || toBigIntFast(b.ownershipTime.start) > toBigIntFast(a.ownershipTime.end)) {
    return false;
  }
  if (!AddressList.hasOverlap(a.toList, b.toList, bSets?.toSet)) return false;
  if (!AddressList.hasOverlap(a.fromList, b.fromList, bSets?.fromSet)) return false;
  if (!AddressList.hasOverlap(a.initiatedByList, b.initiatedByList, bSets?.initSet)) return false;
  if (!AddressList.hasOverlap(a.approvalIdList, b.approvalIdList, bSets?.apprSet)) return false;
  return true;
}

export function universalRemoveOverlapFromValuesRemainingOnly(
  handled: UniversalPermissionDetails,
  valuesToCheck: UniversalPermissionDetails[]
): UniversalPermissionDetails[] {
  const newValuesToCheck: UniversalPermissionDetails[] = [];
  const handledSets = valuesToCheck.length > 1 ? buildHandledListSets(handled) : undefined;
  for (let i = 0; i < valuesToCheck.length; i++) {
    const valueToCheck = valuesToCheck[i];
    if (!universalPermissionDetailsOverlapWithSets(valueToCheck, handled, handledSets)) {
      newValuesToCheck.push(valueToCheck);
      continue;
    }
    const [remaining] = universalRemoveOverlapsCore(handled, valueToCheck, false, true, handledSets);
    for (let j = 0; j < remaining.length; j++) {
      newValuesToCheck.push(remaining[j]);
    }
  }
  return newValuesToCheck;
}

export function universalRemoveOverlapFromValues(
  handled: UniversalPermissionDetails,
  valuesToCheck: UniversalPermissionDetails[]
): [UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  const newValuesToCheck: UniversalPermissionDetails[] = [];
  const removed: UniversalPermissionDetails[] = [];
  const handledSets = valuesToCheck.length > 1 ? buildHandledListSets(handled) : undefined;
  for (let i = 0; i < valuesToCheck.length; i++) {
    const valueToCheck = valuesToCheck[i];
    if (!universalPermissionDetailsOverlapWithSets(valueToCheck, handled, handledSets)) {
      newValuesToCheck.push(valueToCheck);
      continue;
    }
    const [remaining, overlaps] = universalRemoveOverlapsCore(handled, valueToCheck, true, true, handledSets);
    for (let j = 0; j < remaining.length; j++) {
      newValuesToCheck.push(remaining[j]);
    }
    for (let j = 0; j < overlaps.length; j++) {
      removed.push(overlaps[j]);
    }
  }

  return [newValuesToCheck, removed];
}

function universalRemoveOverlapsCore(
  handled: UniversalPermissionDetails,
  valueToCheck: UniversalPermissionDetails,
  needRemoved: boolean,
  skipOverlapCheck = false,
  handledSets?: HandledListSets
): [UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  // Zero-allocation short-circuit across all 4 UintRange dims first, then all 4 AddressList dims.
  const vTimS = toBigIntFast(valueToCheck.timelineTime.start);
  const vTimE = toBigIntFast(valueToCheck.timelineTime.end);
  const hTimS = toBigIntFast(handled.timelineTime.start);
  const hTimE = toBigIntFast(handled.timelineTime.end);
  if (!skipOverlapCheck && (hTimE < vTimS || hTimS > vTimE)) return [[valueToCheck], []];

  const vTokS = toBigIntFast(valueToCheck.tokenId.start);
  const vTokE = toBigIntFast(valueToCheck.tokenId.end);
  const hTokS = toBigIntFast(handled.tokenId.start);
  const hTokE = toBigIntFast(handled.tokenId.end);
  if (!skipOverlapCheck && (hTokE < vTokS || hTokS > vTokE)) return [[valueToCheck], []];

  const vTrfS = toBigIntFast(valueToCheck.transferTime.start);
  const vTrfE = toBigIntFast(valueToCheck.transferTime.end);
  const hTrfS = toBigIntFast(handled.transferTime.start);
  const hTrfE = toBigIntFast(handled.transferTime.end);
  if (!skipOverlapCheck && (hTrfE < vTrfS || hTrfS > vTrfE)) return [[valueToCheck], []];

  const vOwnS = toBigIntFast(valueToCheck.ownershipTime.start);
  const vOwnE = toBigIntFast(valueToCheck.ownershipTime.end);
  const hOwnS = toBigIntFast(handled.ownershipTime.start);
  const hOwnE = toBigIntFast(handled.ownershipTime.end);
  if (!skipOverlapCheck && (hOwnE < vOwnS || hOwnS > vOwnE)) return [[valueToCheck], []];

  if (!skipOverlapCheck) {
    if (!AddressList.hasOverlap(valueToCheck.toList, handled.toList, handledSets?.toSet)) return [[valueToCheck], []];
    if (!AddressList.hasOverlap(valueToCheck.fromList, handled.fromList, handledSets?.fromSet)) return [[valueToCheck], []];
    if (!AddressList.hasOverlap(valueToCheck.initiatedByList, handled.initiatedByList, handledSets?.initSet)) return [[valueToCheck], []];
    if (!AddressList.hasOverlap(valueToCheck.approvalIdList, handled.approvalIdList, handledSets?.apprSet)) return [[valueToCheck], []];
  }

  // All 8 dimensions overlap: compute exact splits without allocating unused third AddressList
  const [toListAfterRemoval, removedToList] = AddressList.getOverlapPair(valueToCheck.toList, handled.toList, handledSets?.toSet);
  if (removedToList.isEmpty()) return [[valueToCheck], []];

  const [fromListAfterRemoval, removedFromList] = AddressList.getOverlapPair(valueToCheck.fromList, handled.fromList, handledSets?.fromSet);
  if (removedFromList.isEmpty()) return [[valueToCheck], []];

  const [initiatedByListAfterRemoval, removedInitiatedByList] = AddressList.getOverlapPair(
    valueToCheck.initiatedByList,
    handled.initiatedByList,
    handledSets?.initSet
  );
  if (removedInitiatedByList.isEmpty()) return [[valueToCheck], []];

  const [approvalIdListAfterRemoval, removedApprovalIdList] = AddressList.getOverlapPair(
    valueToCheck.approvalIdList,
    handled.approvalIdList,
    handledSets?.apprSet
  );
  if (removedApprovalIdList.isEmpty()) return [[valueToCheck], []];

  const ovTimS = vTimS > hTimS ? vTimS : hTimS;
  const ovTimE = vTimE < hTimE ? vTimE : hTimE;
  const removedTimelineTime = new UintRange<bigint>({ start: ovTimS, end: ovTimE });

  const ovTokS = vTokS > hTokS ? vTokS : hTokS;
  const ovTokE = vTokE < hTokE ? vTokE : hTokE;
  const removedToken = new UintRange<bigint>({ start: ovTokS, end: ovTokE });

  const ovTrfS = vTrfS > hTrfS ? vTrfS : hTrfS;
  const ovTrfE = vTrfE < hTrfE ? vTrfE : hTrfE;
  const removedTransferTime = new UintRange<bigint>({ start: ovTrfS, end: ovTrfE });

  const ovOwnS = vOwnS > hOwnS ? vOwnS : hOwnS;
  const ovOwnE = vOwnE < hOwnE ? vOwnE : hOwnE;
  const removedOwnershipTime = new UintRange<bigint>({ start: ovOwnS, end: ovOwnE });

  const remaining: UniversalPermissionDetails[] = [];

  if (hTimS > vTimS) {
    remaining.push({
      timelineTime: new UintRange<bigint>({ start: vTimS, end: hTimS - 1n }),
      tokenId: valueToCheck.tokenId,
      transferTime: valueToCheck.transferTime,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }
  if (hTimE < vTimE) {
    remaining.push({
      timelineTime: new UintRange<bigint>({ start: hTimE + 1n, end: vTimE }),
      tokenId: valueToCheck.tokenId,
      transferTime: valueToCheck.transferTime,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (hTokS > vTokS) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: new UintRange<bigint>({ start: vTokS, end: hTokS - 1n }),
      transferTime: valueToCheck.transferTime,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }
  if (hTokE < vTokE) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: new UintRange<bigint>({ start: hTokE + 1n, end: vTokE }),
      transferTime: valueToCheck.transferTime,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (hTrfS > vTrfS) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: new UintRange<bigint>({ start: vTrfS, end: hTrfS - 1n }),
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }
  if (hTrfE < vTrfE) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: new UintRange<bigint>({ start: hTrfE + 1n, end: vTrfE }),
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (hOwnS > vOwnS) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: removedTransferTime,
      ownershipTime: new UintRange<bigint>({ start: vOwnS, end: hOwnS - 1n }),
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }
  if (hOwnE < vOwnE) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: removedTransferTime,
      ownershipTime: new UintRange<bigint>({ start: hOwnE + 1n, end: vOwnE }),
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (!toListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: removedTransferTime,
      ownershipTime: removedOwnershipTime,
      toList: toListAfterRemoval,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }
  if (!fromListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: removedTransferTime,
      ownershipTime: removedOwnershipTime,
      toList: removedToList,
      fromList: fromListAfterRemoval,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (!initiatedByListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: removedTransferTime,
      ownershipTime: removedOwnershipTime,
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: initiatedByListAfterRemoval,
      approvalIdList: valueToCheck.approvalIdList,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (!approvalIdListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTime,
      tokenId: removedToken,
      transferTime: removedTransferTime,
      ownershipTime: removedOwnershipTime,
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: removedInitiatedByList,
      approvalIdList: approvalIdListAfterRemoval,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: new UintRangeArray<bigint>(),
      permanentlyForbiddenTimes: new UintRangeArray<bigint>()
    });
  }

  if (!needRemoved) {
    return [remaining, []];
  }

  return [
    remaining,
    [
      {
        timelineTime: removedTimelineTime,
        tokenId: removedToken,
        transferTime: removedTransferTime,
        ownershipTime: removedOwnershipTime,
        toList: removedToList,
        fromList: removedFromList,
        initiatedByList: removedInitiatedByList,
        approvalIdList: removedApprovalIdList,
        arbitraryValue: valueToCheck.arbitraryValue,
        permanentlyForbiddenTimes: new UintRangeArray<bigint>(),
        permanentlyPermittedTimes: new UintRangeArray<bigint>()
      }
    ]
  ];
}

export function universalRemoveOverlaps(
  handled: UniversalPermissionDetails,
  valueToCheck: UniversalPermissionDetails
): [UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  return universalRemoveOverlapsCore(handled, valueToCheck, true);
}

export function GetUintRangesWithOptions(_ranges: UintRangeArray<bigint>, uses: boolean): UintRangeArray<bigint> {
  if (!uses) {
    return UintRangeArray.From([new UintRange({ start: 1n, end: 1n })]); // dummy range
  }

  return _ranges.convert(BigIntify);
}

export function GetListIdWithOptions(listId: string, uses?: boolean): string {
  if (!uses) {
    listId = 'All';
  }

  return listId;
}

export function GetListWithOptions(_list: AddressList, uses: boolean): AddressList {
  if (!uses) {
    return new AddressList({ ..._list, addresses: [], whitelist: false });
  }

  return new AddressList(_list);
}

//TODO: This is a mess and is not needed but requires some refactoring.

export interface UsedFlags {
  usesTokenIds: boolean;
  usesTimelineTimes: boolean;
  usesTransferTimes: boolean;
  usesToList: boolean;
  usesFromList: boolean;
  usesInitiatedByList: boolean;
  usesOwnershipTimes: boolean;
  usesApprovalIdList: boolean;
  usesAmountTrackerIdList: boolean;
  usesChallengeTrackerIdList: boolean;
}
export const ActionPermissionUsedFlags: UsedFlags = {
  usesTokenIds: false,
  usesTimelineTimes: false,
  usesTransferTimes: false,
  usesToList: false,
  usesFromList: false,
  usesInitiatedByList: false,
  usesOwnershipTimes: false,
  usesApprovalIdList: false,
  usesAmountTrackerIdList: false,
  usesChallengeTrackerIdList: false
};

export const TimedUpdatePermissionUsedFlags: UsedFlags = {
  usesTokenIds: false,
  usesTimelineTimes: true,
  usesTransferTimes: false,
  usesToList: false,
  usesFromList: false,
  usesInitiatedByList: false,
  usesOwnershipTimes: false,
  usesApprovalIdList: false,
  usesAmountTrackerIdList: false,
  usesChallengeTrackerIdList: false
};

export const TimedUpdateWithTokenIdsPermissionUsedFlags: UsedFlags = {
  usesTokenIds: true,
  usesTimelineTimes: true,
  usesTransferTimes: false,
  usesToList: false,
  usesFromList: false,
  usesInitiatedByList: false,
  usesOwnershipTimes: false,
  usesApprovalIdList: false,
  usesAmountTrackerIdList: false,
  usesChallengeTrackerIdList: false
};

export const TokenIdsActionPermissionUsedFlags: UsedFlags = {
  usesTokenIds: true,
  usesTimelineTimes: false,
  usesTransferTimes: false,
  usesToList: false,
  usesFromList: false,
  usesInitiatedByList: false,
  usesOwnershipTimes: false,
  usesApprovalIdList: false,
  usesAmountTrackerIdList: false,
  usesChallengeTrackerIdList: false
};

export const ApprovalPermissionUsedFlags: UsedFlags = {
  usesTokenIds: true,
  usesTimelineTimes: false,
  usesTransferTimes: true,
  usesToList: true,
  usesFromList: true,
  usesInitiatedByList: true,
  usesOwnershipTimes: true,
  usesApprovalIdList: true,
  usesAmountTrackerIdList: true,
  usesChallengeTrackerIdList: true
};

export function GetFirstMatchOnly(
  permissions: UniversalPermission[],
  handleAllPossibleCombinations?: boolean,
  usesFlags?: UsedFlags //TODO: get a better system for this
): UniversalPermissionDetails[] {
  const handled: UniversalPermissionDetails[] = [];

  if (handleAllPossibleCombinations && !usesFlags) throw new Error('handleAllPossibleCombinations is true but usesFlags is null');

  let permissionsToProcess = permissions;
  if (handleAllPossibleCombinations && usesFlags) {
    // Append a catch-all permission without mutating the caller's array.
    permissionsToProcess = [
      ...permissions,
      {
        timelineTimes: UintRangeArray.FullRanges(),
        fromList: AddressList.AllAddresses(),
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: getReservedTrackerList('All') as AddressList,
        transferTimes: UintRangeArray.FullRanges(),
        tokenIds: UintRangeArray.FullRanges(),
        ownershipTimes: UintRangeArray.FullRanges(),

        permanentlyPermittedTimes: UintRangeArray.From([]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),

        ...usesFlags,

        arbitraryValue: {}
      }
    ];
  }

  // Pick active range dimension for O(log H + k) spatial indexing once handled grows past 16
  let indexDim: RangeDim = 'tokenId';
  let foundActiveDim = false;
  for (let i = 0; i < permissionsToProcess.length; i++) {
    const p = permissionsToProcess[i];
    if (p.usesTokenIds) {
      indexDim = 'tokenId';
      foundActiveDim = true;
      break;
    }
    if (!foundActiveDim && p.usesTimelineTimes) {
      indexDim = 'timelineTime';
      foundActiveDim = true;
    } else if (!foundActiveDim && p.usesTransferTimes) {
      indexDim = 'transferTime';
      foundActiveDim = true;
    } else if (!foundActiveDim && p.usesOwnershipTimes) {
      indexDim = 'ownershipTime';
      foundActiveDim = true;
    }
  }
  let handledIndex: AppendOnlyIntervalIndex<UniversalPermissionDetails> | null = null;

  for (const permission of permissionsToProcess) {
    const tokenIds = GetUintRangesWithOptions(permission.tokenIds, permission.usesTokenIds);
    const timelineTimes = GetUintRangesWithOptions(permission.timelineTimes, permission.usesTimelineTimes);
    const transferTimes = GetUintRangesWithOptions(permission.transferTimes, permission.usesTransferTimes);
    const ownershipTimes = GetUintRangesWithOptions(permission.ownershipTimes, permission.usesOwnershipTimes);
    const permanentlyPermittedTimes = GetUintRangesWithOptions(permission.permanentlyPermittedTimes, true);
    const permanentlyForbiddenTimes = GetUintRangesWithOptions(permission.permanentlyForbiddenTimes, true);
    const arbitraryValue = permission.arbitraryValue;

    const toList = GetListWithOptions(permission.toList, permission.usesToList);
    const fromList = GetListWithOptions(permission.fromList, permission.usesFromList);
    const initiatedByList = GetListWithOptions(permission.initiatedByList, permission.usesInitiatedByList);
    const approvalIdList = GetListWithOptions(permission.approvalIdList, permission.usesApprovalIdList);

    for (const tokenId of tokenIds) {
      // complexity-ok: Cartesian expansion of permission dimensions; inner lookup is interval-indexed
      for (const timelineTime of timelineTimes) {
        // complexity-ok: Cartesian expansion of permission dimensions; inner lookup is interval-indexed
        for (const transferTime of transferTimes) {
          // complexity-ok: Cartesian expansion of permission dimensions; inner lookup is interval-indexed
          for (const ownershipTime of ownershipTimes) {
            const single: UniversalPermissionDetails = {
              tokenId: tokenId,
              timelineTime: timelineTime,
              transferTime: transferTime,
              ownershipTime: ownershipTime,
              toList: toList,
              fromList: fromList,
              initiatedByList: initiatedByList,
              approvalIdList: approvalIdList,

              permanentlyPermittedTimes: permanentlyPermittedTimes,
              permanentlyForbiddenTimes: permanentlyForbiddenTimes,

              arbitraryValue
            };

            let remainingAfterHandledIsRemoved: UniversalPermissionDetails[] = [single];
            if (handledIndex === null && handled.length >= 16) {
              handledIndex = new AppendOnlyIntervalIndex<UniversalPermissionDetails>();
              for (let hi = 0; hi < handled.length; hi++) {
                const h = handled[hi];
                handledIndex.append(getDimStart(h, indexDim), getDimEnd(h, indexDim), h);
              }
            }

            if (handledIndex !== null) {
              // Every remaining piece stays within `single[indexDim]`, so querying once returns
              // the exact superset of overlapping handled entries in insertion order.
              const candidates = handledIndex.queryOverlapsInOrder(getDimStart(single, indexDim), getDimEnd(single, indexDim));
              // complexity-ok: visits only interval-tree-overlapping handled entries
              for (let ci = 0; ci < candidates.length; ci++) {
                if (remainingAfterHandledIsRemoved.length === 0) break;
                remainingAfterHandledIsRemoved = universalRemoveOverlapFromValuesRemainingOnly(candidates[ci], remainingAfterHandledIsRemoved);
              }
            } else {
              // complexity-ok: bounded small-input scan (handled.length < 16)
              for (let hi = 0; hi < handled.length; hi++) {
                if (remainingAfterHandledIsRemoved.length === 0) break;
                remainingAfterHandledIsRemoved = universalRemoveOverlapFromValuesRemainingOnly(handled[hi], remainingAfterHandledIsRemoved);
              }
            }

            // complexity-ok: appends surviving remainder pieces to handled and interval index
            for (let ri = 0; ri < remainingAfterHandledIsRemoved.length; ri++) {
              const remaining = remainingAfterHandledIsRemoved[ri];
              const entry: UniversalPermissionDetails = {
                timelineTime: remaining.timelineTime,
                tokenId: remaining.tokenId,
                transferTime: remaining.transferTime,
                ownershipTime: remaining.ownershipTime,
                toList: remaining.toList,
                fromList: remaining.fromList,
                initiatedByList: remaining.initiatedByList,
                approvalIdList: remaining.approvalIdList,
                permanentlyPermittedTimes: permanentlyPermittedTimes,
                permanentlyForbiddenTimes: permanentlyForbiddenTimes,
                arbitraryValue: arbitraryValue
              };
              handled.push(entry);
              if (handledIndex !== null) {
                handledIndex.append(getDimStart(entry, indexDim), getDimEnd(entry, indexDim), entry);
              }
            }
          }
        }
      }
    }
  }

  return handled;
}

export interface MergedUniversalPermissionDetails {
  tokenIds: UintRangeArray<bigint>;
  timelineTimes: UintRangeArray<bigint>;
  transferTimes: UintRangeArray<bigint>;
  ownershipTimes: UintRangeArray<bigint>;
  toList: AddressList;
  fromList: AddressList;
  initiatedByList: AddressList;

  approvalIdList: AddressList;

  permanentlyPermittedTimes: UintRangeArray<bigint>;
  permanentlyForbiddenTimes: UintRangeArray<bigint>;

  arbitraryValue: any;
}

function unionUintRangeArrays(a: UintRangeArray<bigint>, b: UintRangeArray<bigint>): UintRangeArray<bigint> {
  const aLen = a.length;
  const bLen = b.length;
  const combined = new UintRangeArray<bigint>(aLen + bLen);
  for (let i = 0; i < aLen; i++) {
    const r = a[i];
    combined[i] = new UintRange<bigint>({ start: r.start, end: r.end });
  }
  for (let i = 0; i < bLen; i++) {
    const r = b[i];
    combined[aLen + i] = new UintRange<bigint>({ start: r.start, end: r.end });
  }
  combined.sortAndMerge();
  return combined;
}

function areArbitraryValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areArbitraryValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  const aKeys = Object.keys(aObj).filter((k) => aObj[k] !== undefined);
  const bKeys = Object.keys(bObj).filter((k) => bObj[k] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bObj, key)) return false;
    if (!areArbitraryValuesEqual(aObj[key], bObj[key])) return false;
  }
  return true;
}

function encodeUintRangeArrayKey(arr: UintRangeArray<bigint> | undefined): string {
  if (!arr) return 'U';
  if (arr.length === 0) return '';
  let out = `${toBigIntFast(arr[0].start)}-${toBigIntFast(arr[0].end)}`;
  for (let i = 1; i < arr.length; i++) {
    out += `,${toBigIntFast(arr[i].start)}-${toBigIntFast(arr[i].end)}`;
  }
  return out;
}

function encodeAddressListKey(list: AddressList): string {
  const addrs = list.addresses;
  const prefix = list.whitelist ? 'W' : 'B';
  if (addrs.length === 0) return prefix;
  let out = `${prefix}:${addrs.length}`;
  for (let i = 0; i < addrs.length; i++) {
    const a = addrs[i];
    out += `|${a.length}:${a}`;
  }
  return out;
}

function hashArbitraryValue(val: unknown): string {
  if (val === undefined) return 'u';
  if (val === null) return 'n';
  const t = typeof val;
  if (t === 'boolean') return val ? 't' : 'f';
  if (t === 'number') return Object.is(val, -0) ? 'd:-0' : `d:${val}`;
  if (t === 'bigint') return `b:${val}`;
  if (t === 'string') return `s:${(val as string).length}:${val}`;
  if (t !== 'object') return `o:${t}`;
  if (Array.isArray(val)) {
    let out = `[${val.length}:`;
    for (let i = 0; i < val.length; i++) {
      if (i > 0) out += ',';
      out += hashArbitraryValue(val[i]);
    }
    return out + ']';
  }
  if (val instanceof Uint8Array) {
    let out = `U:${val.length}:`;
    const limit = val.length < 16 ? val.length : 16;
    for (let i = 0; i < limit; i++) {
      out += val[i].toString(16);
    }
    return out;
  }
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj);
  const definedKeys: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    if (obj[keys[i]] !== undefined) definedKeys.push(keys[i]);
  }
  definedKeys.sort();
  let out = `{${definedKeys.length}:`;
  for (let i = 0; i < definedKeys.length; i++) {
    const k = definedKeys[i];
    if (i > 0) out += ',';
    out += `${k.length}:${k}=${hashArbitraryValue(obj[k])}`;
  }
  return out + '}';
}

interface MergeItem {
  detail: MergedUniversalPermissionDetails;
  keys: [string, string, string, string, string, string, string, string];
  staticKey: string;
}

function unionMultipleUintRangeArrays(
  items: MergeItem[],
  field: 'tokenIds' | 'timelineTimes' | 'transferTimes' | 'ownershipTimes'
): UintRangeArray<bigint> {
  const combined = new UintRangeArray<bigint>();
  for (let i = 0; i < items.length; i++) {
    const arr = items[i].detail[field];
    for (let j = 0; j < arr.length; j++) {
      const r = arr[j];
      Array.prototype.push.call(combined, new UintRange<bigint>({ start: r.start, end: r.end }));
    }
  }
  combined.sortAndMerge();
  return combined;
}

const RANGE_DIM_FIELDS: ReadonlyArray<'tokenIds' | 'timelineTimes' | 'transferTimes' | 'ownershipTimes'> = [
  'tokenIds',
  'timelineTimes',
  'transferTimes',
  'ownershipTimes'
];

const LIST_DIM_FIELDS: ReadonlyArray<'toList' | 'fromList' | 'initiatedByList' | 'approvalIdList'> = [
  'toList',
  'fromList',
  'initiatedByList',
  'approvalIdList'
];

function reduceDuplicateMergeBucket(
  bucket: MergeItem[],
  dim: number,
  combine: (a: MergeItem, b: MergeItem) => MergeItem,
  out: MergeItem[]
): void {
  interface BucketNode {
    item: MergeItem;
    prev: BucketNode | null;
    next: BucketNode | null;
  }

  let head: BucketNode | null = null;
  let tail: BucketNode | null = null;
  for (let i = 0; i < bucket.length; i++) {
    const node: BucketNode = { item: bucket[i], prev: tail, next: null };
    if (tail) tail.next = node;
    else head = node;
    tail = node;
  }

  // In the greedy pairwise reduction, the first mergeable pair (a < b, keys[a] !== keys[b])
  // ALWAYS has a = head and b = first node after head with a different key on `dim`.
  // Maintaining `firstDiff` monotonically reduces the O(B^3) nested scan+splice loop to O(B).
  let firstDiff: BucketNode | null = head ? head.next : null;
  while (firstDiff !== null && head !== null && firstDiff.item.keys[dim] === head.item.keys[dim]) {
    firstDiff = firstDiff.next;
  }

  while (head !== null && firstDiff !== null) {
    const aNode = head;
    const bNode = firstDiff;
    const mergedNode: BucketNode = {
      item: combine(aNode.item, bNode.item),
      prev: null,
      next: null
    };

    const sameHeadRun = aNode.next !== bNode;
    const afterB = bNode.next;

    // Remove aNode (always head)
    head = aNode.next;
    if (head) head.prev = null;
    else tail = null;

    // Remove bNode
    if (bNode === head) {
      head = bNode.next;
      if (head) head.prev = null;
      else tail = null;
    } else {
      if (bNode.prev) bNode.prev.next = bNode.next;
      if (bNode.next) bNode.next.prev = bNode.prev;
      else tail = bNode.prev;
    }

    // Append mergedNode at tail
    if (tail === null) {
      head = mergedNode;
      tail = mergedNode;
    } else {
      tail.next = mergedNode;
      mergedNode.prev = tail;
      tail = mergedNode;
    }

    if (head === null) {
      firstDiff = null;
      break;
    }

    const headKey = head.item.keys[dim];
    let cur: BucketNode | null = sameHeadRun ? (afterB !== null ? afterB : mergedNode) : head.next;
    while (cur !== null && cur.item.keys[dim] === headKey) {
      cur = cur.next;
    }
    firstDiff = cur;
  }

  let node = head;
  while (node !== null) {
    out.push(node.item);
    node = node.next;
  }
}

export function MergeUniversalPermissionDetails(permissions: UniversalPermissionDetails[], doNotMerge?: boolean): MergedUniversalPermissionDetails[] {
  const len = permissions.length;
  const merged: MergedUniversalPermissionDetails[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const permission = permissions[i];
    merged[i] = {
      tokenIds: UintRangeArray.From([permission.tokenId]),
      timelineTimes: UintRangeArray.From([permission.timelineTime]),
      transferTimes: UintRangeArray.From([permission.transferTime]),
      ownershipTimes: UintRangeArray.From([permission.ownershipTime]),
      toList: permission.toList,
      fromList: permission.fromList,
      initiatedByList: permission.initiatedByList,
      approvalIdList: permission.approvalIdList,

      permanentlyPermittedTimes: permission.permanentlyPermittedTimes,
      permanentlyForbiddenTimes: permission.permanentlyForbiddenTimes,

      arbitraryValue: permission.arbitraryValue
    };
  }

  if (doNotMerge || len <= 1) {
    return merged;
  }

  // Assign exact equivalence-class IDs for arbitraryValue using structural hash + exact verification
  const arbBuckets = new Map<string, Array<{ val: unknown; id: number }>>();
  let nextArbId = 0;
  const getArbId = (val: unknown): number => {
    const h = hashArbitraryValue(val);
    const list = arbBuckets.get(h);
    if (list) {
      for (let i = 0; i < list.length; i++) {
        if (areArbitraryValuesEqual(list[i].val, val)) {
          return list[i].id;
        }
      }
      const id = nextArbId++;
      list.push({ val, id });
      return id;
    }
    const id = nextArbId++;
    arbBuckets.set(h, [{ val, id }]);
    return id;
  };

  // Intern AddressList keys into compact numeric IDs (memoized by reference & canonical encoding)
  // so bucketKey construction and equality comparisons stay O(1) instead of copying multi-KB address strings.
  const listRefToKey = new Map<AddressList, string>();
  const listEncToId = new Map<string, string>();
  let nextListId = 0;
  const getInternedAddressListKey = (list: AddressList): string => {
    const byRef = listRefToKey.get(list);
    if (byRef !== undefined) return byRef;
    const enc = encodeAddressListKey(list);
    let id = listEncToId.get(enc);
    if (id === undefined) {
      id = String(nextListId++);
      listEncToId.set(enc, id);
    }
    listRefToKey.set(list, id);
    return id;
  };

  let items: MergeItem[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const d = merged[i];
    const staticKey = `${encodeUintRangeArrayKey(d.permanentlyPermittedTimes)}|${encodeUintRangeArrayKey(d.permanentlyForbiddenTimes)}|${getArbId(d.arbitraryValue)}`;
    items[i] = {
      detail: d,
      keys: [
        encodeUintRangeArrayKey(d.tokenIds),
        encodeUintRangeArrayKey(d.timelineTimes),
        encodeUintRangeArrayKey(d.transferTimes),
        encodeUintRangeArrayKey(d.ownershipTimes),
        getInternedAddressListKey(d.toList),
        getInternedAddressListKey(d.fromList),
        getInternedAddressListKey(d.initiatedByList),
        getInternedAddressListKey(d.approvalIdList)
      ],
      staticKey
    };
  }

  let changed = true;
  while (changed) {
    changed = false;

    for (let dim = 0; dim < 8; dim++) {
      if (items.length <= 1) break;

      // O(N) pre-check: if all items share the same key on `dim`, no merge can happen on `dim`
      const firstKeyOnDim = items[0].keys[dim];
      let hasVarianceOnDim = false;
      for (let i = 1; i < items.length; i++) {
        if (items[i].keys[dim] !== firstKeyOnDim) {
          hasVarianceOnDim = true;
          break;
        }
      }
      if (!hasVarianceOnDim) continue;

      const buckets = new Map<string, MergeItem[]>();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const k = it.keys;
        let bucketKey = it.staticKey;
        for (let d = 0; d < 8; d++) {
          if (d !== dim) {
            bucketKey += `\x1f${k[d]}`;
          }
        }
        const b = buckets.get(bucketKey);
        if (b) {
          b.push(it);
        } else {
          buckets.set(bucketKey, [it]);
        }
      }

      if (buckets.size === items.length) continue;

      const nextItems: MergeItem[] = [];
      let dimChanged = false;

      for (const bucket of buckets.values()) {
        if (bucket.length === 1) {
          nextItems.push(bucket[0]);
          continue;
        }

        // Check whether at least two items differ on `dim` (identical 8-tuples must not merge)
        const firstDimKey = bucket[0].keys[dim];
        let hasDiff = false;
        const seenDimKeys = new Set<string>([firstDimKey]);
        let hasDuplicate = false;
        for (let i = 1; i < bucket.length; i++) {
          const dk = bucket[i].keys[dim];
          if (dk !== firstDimKey) hasDiff = true;
          if (seenDimKeys.has(dk)) hasDuplicate = true;
          else seenDimKeys.add(dk);
        }

        if (!hasDiff) {
          for (let i = 0; i < bucket.length; i++) nextItems.push(bucket[i]);
          continue;
        }

        dimChanged = true;
        if (dim < 4) {
          const field = RANGE_DIM_FIELDS[dim];
          if (!hasDuplicate) {
            const base = bucket[0];
            const unionRanges = unionMultipleUintRangeArrays(bucket, field);
            const newDetail: MergedUniversalPermissionDetails = {
              tokenIds: field === 'tokenIds' ? unionRanges : base.detail.tokenIds.clone(),
              timelineTimes: field === 'timelineTimes' ? unionRanges : base.detail.timelineTimes.clone(),
              transferTimes: field === 'transferTimes' ? unionRanges : base.detail.transferTimes.clone(),
              ownershipTimes: field === 'ownershipTimes' ? unionRanges : base.detail.ownershipTimes.clone(),
              toList: base.detail.toList,
              fromList: base.detail.fromList,
              initiatedByList: base.detail.initiatedByList,
              approvalIdList: base.detail.approvalIdList,
              permanentlyPermittedTimes: base.detail.permanentlyPermittedTimes,
              permanentlyForbiddenTimes: base.detail.permanentlyForbiddenTimes,
              arbitraryValue: base.detail.arbitraryValue
            };
            const newKeys: MergeItem['keys'] = [...base.keys];
            newKeys[dim] = encodeUintRangeArrayKey(unionRanges);
            nextItems.push({ detail: newDetail, keys: newKeys, staticKey: base.staticKey });
          } else {
            reduceDuplicateMergeBucket(
              bucket,
              dim,
              (a, b) => {
                const unionRanges = unionUintRangeArrays(a.detail[field], b.detail[field]);
                const newDetail: MergedUniversalPermissionDetails = {
                  tokenIds: field === 'tokenIds' ? unionRanges : a.detail.tokenIds.clone(),
                  timelineTimes: field === 'timelineTimes' ? unionRanges : a.detail.timelineTimes.clone(),
                  transferTimes: field === 'transferTimes' ? unionRanges : a.detail.transferTimes.clone(),
                  ownershipTimes: field === 'ownershipTimes' ? unionRanges : a.detail.ownershipTimes.clone(),
                  toList: a.detail.toList,
                  fromList: a.detail.fromList,
                  initiatedByList: a.detail.initiatedByList,
                  approvalIdList: a.detail.approvalIdList,
                  permanentlyPermittedTimes: a.detail.permanentlyPermittedTimes,
                  permanentlyForbiddenTimes: a.detail.permanentlyForbiddenTimes,
                  arbitraryValue: a.detail.arbitraryValue
                };
                const newKeys: MergeItem['keys'] = [...a.keys];
                newKeys[dim] = encodeUintRangeArrayKey(unionRanges);
                return { detail: newDetail, keys: newKeys, staticKey: a.staticKey };
              },
              nextItems
            );
          }
        } else {
          const field = LIST_DIM_FIELDS[dim - 4];
          if (!hasDuplicate) {
            const base = bucket[0];
            let unionList = base.detail[field];
            for (let i = 1; i < bucket.length; i++) {
              unionList = AddressList.computeUnion(unionList, bucket[i].detail[field]);
            }
            const newDetail: MergedUniversalPermissionDetails = {
              tokenIds: base.detail.tokenIds.clone(),
              timelineTimes: base.detail.timelineTimes.clone(),
              transferTimes: base.detail.transferTimes.clone(),
              ownershipTimes: base.detail.ownershipTimes.clone(),
              toList: field === 'toList' ? unionList : base.detail.toList,
              fromList: field === 'fromList' ? unionList : base.detail.fromList,
              initiatedByList: field === 'initiatedByList' ? unionList : base.detail.initiatedByList,
              approvalIdList: field === 'approvalIdList' ? unionList : base.detail.approvalIdList,
              permanentlyPermittedTimes: base.detail.permanentlyPermittedTimes,
              permanentlyForbiddenTimes: base.detail.permanentlyForbiddenTimes,
              arbitraryValue: base.detail.arbitraryValue
            };
            const newKeys: MergeItem['keys'] = [...base.keys];
            newKeys[dim] = getInternedAddressListKey(unionList);
            nextItems.push({ detail: newDetail, keys: newKeys, staticKey: base.staticKey });
          } else {
            reduceDuplicateMergeBucket(
              bucket,
              dim,
              (a, b) => {
                const unionList = AddressList.computeUnion(a.detail[field], b.detail[field]);
                const newDetail: MergedUniversalPermissionDetails = {
                  tokenIds: a.detail.tokenIds.clone(),
                  timelineTimes: a.detail.timelineTimes.clone(),
                  transferTimes: a.detail.transferTimes.clone(),
                  ownershipTimes: a.detail.ownershipTimes.clone(),
                  toList: field === 'toList' ? unionList : a.detail.toList,
                  fromList: field === 'fromList' ? unionList : a.detail.fromList,
                  initiatedByList: field === 'initiatedByList' ? unionList : a.detail.initiatedByList,
                  approvalIdList: field === 'approvalIdList' ? unionList : a.detail.approvalIdList,
                  permanentlyPermittedTimes: a.detail.permanentlyPermittedTimes,
                  permanentlyForbiddenTimes: a.detail.permanentlyForbiddenTimes,
                  arbitraryValue: a.detail.arbitraryValue
                };
                const newKeys: MergeItem['keys'] = [...a.keys];
                newKeys[dim] = getInternedAddressListKey(unionList);
                return { detail: newDetail, keys: newKeys, staticKey: a.staticKey };
              },
              nextItems
            );
          }
        }
      }

      if (dimChanged) {
        items = nextItems;
        changed = true;
      }
    }
  }

  return items.map((it) => it.detail);
}

function GetPermissionString(permission: UniversalPermissionDetails): string {
  let str = '(';
  if (permission.tokenId.start === BigInt('18446744073709551615') || permission.tokenId.end === BigInt('18446744073709551615')) {
    str += 'tokenId: ' + permission.tokenId.start.toString() + ' ';
  }

  if (permission.timelineTime.start === BigInt('18446744073709551615') || permission.timelineTime.end === BigInt('18446744073709551615')) {
    str += 'timelineTime: ' + permission.timelineTime.start.toString() + ' ';
  }

  if (permission.transferTime.start === BigInt('18446744073709551615') || permission.transferTime.end === BigInt('18446744073709551615')) {
    str += 'transferTime: ' + permission.transferTime.start.toString() + ' ';
  }

  if (permission.ownershipTime.start === BigInt('18446744073709551615') || permission.ownershipTime.end === BigInt('18446744073709551615')) {
    str += 'ownershipTime: ' + permission.ownershipTime.start.toString() + ' ';
  }

  if (permission.toList !== null) {
    str += 'toList: ';
    if (!permission.toList.whitelist) {
      str += permission.toList.addresses.length.toString() + ' addresses ';
    } else {
      str += 'all except ' + permission.toList.addresses.length.toString() + ' addresses ';
    }

    if (permission.toList.addresses.length > 0 && permission.toList.addresses.length <= 5) {
      str += '(';
      for (const address of permission.toList.addresses) {
        str += address + ' ';
      }
      str += ')';
    }
  }

  if (permission.fromList !== null) {
    str += 'fromList: ';
    if (!permission.fromList.whitelist) {
      str += permission.fromList.addresses.length.toString() + ' addresses ';
    } else {
      str += 'all except ' + permission.fromList.addresses.length.toString() + ' addresses ';
    }

    if (permission.fromList.addresses.length > 0 && permission.fromList.addresses.length <= 5) {
      str += '(';
      for (const address of permission.fromList.addresses) {
        str += address + ' ';
      }
      str += ')';
    }
  }

  if (permission.initiatedByList !== null) {
    str += 'initiatedByList: ';
    if (!permission.initiatedByList.whitelist) {
      str += permission.initiatedByList.addresses.length.toString() + ' addresses ';
    } else {
      str += 'all except ' + permission.initiatedByList.addresses.length.toString() + ' addresses ';
    }

    if (permission.initiatedByList.addresses.length > 0 && permission.initiatedByList.addresses.length <= 5) {
      str += '(';
      for (const address of permission.initiatedByList.addresses) {
        str += address + ' ';
      }
      str += ')';
    }
  }

  str += ') ';

  return str;
}

// IMPORTANT PRECONDITION: Must be first match only
export function ValidateUniversalPermissionUpdate(
  oldPermissions: UniversalPermissionDetails[],
  newPermissions: UniversalPermissionDetails[]
): Error | null {
  const [allOverlaps, inOldButNotNew] = getOverlapsAndNonOverlaps(oldPermissions, newPermissions);

  if (inOldButNotNew.length > 0) {
    let errMsg = 'permission ';
    errMsg += GetPermissionString(inOldButNotNew[0]);
    errMsg += 'found in old permissions but not in new permissions';
    if (inOldButNotNew.length > 1) {
      errMsg += ' (along with ' + (inOldButNotNew.length - 1) + ' more)';
    }

    return new Error(errMsg);
  }

  // For everywhere we detected an overlap, we need to check if the new permissions are valid
  // (i.e. they only explicitly define more permitted or forbidden times and do not remove any)
  for (const overlapObj of allOverlaps) {
    const oldPermission = overlapObj.firstDetails;
    const newPermission = overlapObj.secondDetails;

    const [leftoverPermittedTimes] = oldPermission.permanentlyPermittedTimes.getOverlapDetails(newPermission.permanentlyPermittedTimes);
    const [leftoverForbiddenTimes] = oldPermission.permanentlyForbiddenTimes.getOverlapDetails(newPermission.permanentlyForbiddenTimes);

    if (leftoverPermittedTimes.length > 0 || leftoverForbiddenTimes.length > 0) {
      let errMsg = 'permission ';
      errMsg += GetPermissionString(oldPermission);
      errMsg += 'found in both new and old permissions but ';
      if (leftoverPermittedTimes.length > 0) {
        errMsg += 'previously explicitly allowed the times ( ';
        for (const oldPermittedTime of leftoverPermittedTimes) {
          errMsg += oldPermittedTime.start.toString() + '-' + oldPermittedTime.end.toString() + ' ';
        }
        errMsg += ') which are now set to disApproved';
      }
      if (leftoverForbiddenTimes.length > 0 && leftoverPermittedTimes.length > 0) {
        errMsg += ' and';
      }
      if (leftoverForbiddenTimes.length > 0) {
        errMsg += ' previously explicitly disApproved the times ( ';
        for (const oldForbiddenTime of leftoverForbiddenTimes) {
          errMsg += oldForbiddenTime.start.toString() + '-' + oldForbiddenTime.end.toString() + ' ';
        }
        errMsg += ') which are now set to allowed.';
      }

      return new Error(errMsg);
    }
  }

  // Note we do not care about inNewButNotOld because it is fine to add new permissions that were not explicitly allowed/disApproved before

  return null;
}
