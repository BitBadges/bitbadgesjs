//TODO: This file should probably be refactored a lot, but it currently works.
//			It is also not user-facing or dev-facing, so I am okay with how it is now
import { BigIntify } from '../common/string-numbers.js';
import { AddressList } from './addressLists.js';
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

export function getOverlapsAndNonOverlaps(
  firstDetails: UniversalPermissionDetails[],
  secondDetails: UniversalPermissionDetails[]
): [Overlap[], UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  // Deep copy
  let inOldButNotNew = firstDetails;
  let inNewButNotOld = secondDetails;

  const allOverlaps: Overlap[] = [];

  for (const oldPermission of firstDetails) {
    for (const newPermission of secondDetails) {
      const [, overlaps] = universalRemoveOverlaps(newPermission, oldPermission);
      for (const overlap of overlaps) {
        allOverlaps.push({
          overlap,
          firstDetails: oldPermission,
          secondDetails: newPermission
        });
      }
    }
  }

  for (const overlap of allOverlaps) {
    [inOldButNotNew] = universalRemoveOverlapFromValues(overlap.overlap, inOldButNotNew);
    [inNewButNotOld] = universalRemoveOverlapFromValues(overlap.overlap, inNewButNotOld);
  }

  return [allOverlaps, inOldButNotNew, inNewButNotOld];
}

export function universalRemoveOverlapFromValues(
  handled: UniversalPermissionDetails,
  valuesToCheck: UniversalPermissionDetails[]
): [UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  const newValuesToCheck = [];
  const removed = [];
  for (const valueToCheck of valuesToCheck) {
    const [remaining, overlaps] = universalRemoveOverlaps(handled, valueToCheck);
    newValuesToCheck.push(...remaining);
    removed.push(...overlaps);
  }

  return [newValuesToCheck, removed];
}

export function universalRemoveOverlaps(
  handled: UniversalPermissionDetails,
  valueToCheck: UniversalPermissionDetails
): [UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  // Short-circuit on the first non-overlapping dimension (cheap UintRange checks first)
  // so disjoint pairs avoid allocating AddressList/UintRange overlap results.
  const [timelineTimesAfterRemoval, removedTimelineTimes] = valueToCheck.timelineTime.getOverlapDetails(handled.timelineTime);
  if (removedTimelineTimes.length === 0) return [[valueToCheck], []];

  const [tokensAfterRemoval, removedTokens] = valueToCheck.tokenId.getOverlapDetails(handled.tokenId);
  if (removedTokens.length === 0) return [[valueToCheck], []];

  const [transferTimesAfterRemoval, removedTransferTimes] = valueToCheck.transferTime.getOverlapDetails(handled.transferTime);
  if (removedTransferTimes.length === 0) return [[valueToCheck], []];

  const [ownershipTimesAfterRemoval, removedOwnershipTimes] = valueToCheck.ownershipTime.getOverlapDetails(handled.ownershipTime);
  if (removedOwnershipTimes.length === 0) return [[valueToCheck], []];

  const [toListAfterRemoval, removedToList] = valueToCheck.toList.getOverlapDetails(handled.toList);
  if (removedToList.isEmpty()) return [[valueToCheck], []];

  const [fromListAfterRemoval, removedFromList] = valueToCheck.fromList.getOverlapDetails(handled.fromList);
  if (removedFromList.isEmpty()) return [[valueToCheck], []];

  const [initiatedByListAfterRemoval, removedInitiatedByList] = valueToCheck.initiatedByList.getOverlapDetails(handled.initiatedByList);
  if (removedInitiatedByList.isEmpty()) return [[valueToCheck], []];

  const [approvalIdListAfterRemoval, removedApprovalIdList] = valueToCheck.approvalIdList.getOverlapDetails(handled.approvalIdList);
  if (removedApprovalIdList.isEmpty()) return [[valueToCheck], []];

  const remaining: UniversalPermissionDetails[] = [];
  for (const timelineTimeAfterRemoval of timelineTimesAfterRemoval) {
    remaining.push({
      timelineTime: timelineTimeAfterRemoval,
      tokenId: valueToCheck.tokenId,
      transferTime: valueToCheck.transferTime,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,

      arbitraryValue: valueToCheck.arbitraryValue,

      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  for (const tokenAfterRemoval of tokensAfterRemoval) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: tokenAfterRemoval,
      transferTime: valueToCheck.transferTime,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,

      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  for (const transferTimeAfterRemoval of transferTimesAfterRemoval) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: transferTimeAfterRemoval,
      ownershipTime: valueToCheck.ownershipTime,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,

      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  for (const ownershipTimeAfterRemoval of ownershipTimesAfterRemoval) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: ownershipTimeAfterRemoval,
      toList: valueToCheck.toList,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      arbitraryValue: valueToCheck.arbitraryValue,
      approvalIdList: valueToCheck.approvalIdList,

      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  if (!toListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: toListAfterRemoval,
      fromList: valueToCheck.fromList,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,

      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }
  if (!fromListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: fromListAfterRemoval,
      initiatedByList: valueToCheck.initiatedByList,
      approvalIdList: valueToCheck.approvalIdList,

      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  if (!initiatedByListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: initiatedByListAfterRemoval,
      approvalIdList: valueToCheck.approvalIdList,

      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  if (!approvalIdListAfterRemoval.isEmpty()) {
    remaining.push({
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: removedInitiatedByList,
      approvalIdList: approvalIdListAfterRemoval,

      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([])
    });
  }

  const removed: UniversalPermissionDetails[] = [];
  for (const removedTimelineTime of removedTimelineTimes) {
    for (const removedToken of removedTokens) {
      for (const removedTransferTime of removedTransferTimes) {
        for (const removedOwnershipTime of removedOwnershipTimes) {
          removed.push({
            timelineTime: removedTimelineTime,
            tokenId: removedToken,
            transferTime: removedTransferTime,
            ownershipTime: removedOwnershipTime,
            toList: removedToList,
            fromList: removedFromList,
            initiatedByList: removedInitiatedByList,
            approvalIdList: removedApprovalIdList,

            arbitraryValue: valueToCheck.arbitraryValue,

            permanentlyForbiddenTimes: UintRangeArray.From([]),
            permanentlyPermittedTimes: UintRangeArray.From([])
          });
        }
      }
    }
  }

  return [remaining, removed];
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

  if (handleAllPossibleCombinations && usesFlags) {
    //Littel hack but we append a permission with empty permitted, forbidden times but ALL criteria to the end of the array.
    //This is to ensure we always handle all values when we call GetFirstMatchOnly.
    permissions.push({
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
    });
  }

  for (const permission of permissions) {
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
      for (const timelineTime of timelineTimes) {
        for (const transferTime of transferTimes) {
          for (const ownershipTime of ownershipTimes) {
            const brokenDown: UniversalPermissionDetails[] = [
              {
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
              }
            ];

            let remainingAfterHandledIsRemoved = brokenDown;
            for (let hi = 0; hi < handled.length; hi++) {
              if (remainingAfterHandledIsRemoved.length === 0) break;
              [remainingAfterHandledIsRemoved] = universalRemoveOverlapFromValues(handled[hi], remainingAfterHandledIsRemoved);
            }
            for (const remaining of remainingAfterHandledIsRemoved) {
              handled.push({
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
              });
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

function areUintRangeArraysEqual(a: UintRangeArray<bigint> | undefined, b: UintRangeArray<bigint> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (BigInt(a[i].start) !== BigInt(b[i].start) || BigInt(a[i].end) !== BigInt(b[i].end)) {
      return false;
    }
  }
  return true;
}

function unionUintRangeArrays(a: UintRangeArray<bigint>, b: UintRangeArray<bigint>): UintRangeArray<bigint> {
  const combined = UintRangeArray.From([...a.clone(), ...b.clone()]);
  combined.sortAndMerge();
  return combined;
}

function areAddressListsEqual(a: AddressList, b: AddressList): boolean {
  if (a.whitelist !== b.whitelist || a.addresses.length !== b.addresses.length) return false;
  for (let i = 0; i < a.addresses.length; i++) {
    if (a.addresses[i] !== b.addresses[i]) return false;
  }
  return true;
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

export function MergeUniversalPermissionDetails(permissions: UniversalPermissionDetails[], doNotMerge?: boolean): MergedUniversalPermissionDetails[] {
  //We can merge two values if N - 1 fields are the same (note currently we only merge uint ranges)
  let merged: MergedUniversalPermissionDetails[] = permissions.map((permission) => {
    return {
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
  });

  if (doNotMerge) {
    return merged;
  }

  let unhandledLeft = true;

  while (unhandledLeft) {
    unhandledLeft = false;

    outer: for (let i = 0; i < merged.length; i++) {
      const first = merged[i];
      for (let j = i + 1; j < merged.length; j++) {
        const second = merged[j];

        const tokenIdsAreSame = areUintRangeArraysEqual(first.tokenIds, second.tokenIds);
        const timelineTimesAreSame = areUintRangeArraysEqual(first.timelineTimes, second.timelineTimes);
        const transferTimesAreSame = areUintRangeArraysEqual(first.transferTimes, second.transferTimes);
        const ownershipTimesAreSame = areUintRangeArraysEqual(first.ownershipTimes, second.ownershipTimes);

        const sameCount =
          (tokenIdsAreSame ? 1 : 0) +
          (timelineTimesAreSame ? 1 : 0) +
          (transferTimesAreSame ? 1 : 0) +
          (ownershipTimesAreSame ? 1 : 0);

        if (sameCount < 3) continue;

        if (sameCount === 3) {
          if (
            !areAddressListsEqual(first.toList, second.toList) ||
            !areAddressListsEqual(first.fromList, second.fromList) ||
            !areAddressListsEqual(first.initiatedByList, second.initiatedByList) ||
            !areAddressListsEqual(first.approvalIdList, second.approvalIdList) ||
            !areUintRangeArraysEqual(first.permanentlyPermittedTimes, second.permanentlyPermittedTimes) ||
            !areUintRangeArraysEqual(first.permanentlyForbiddenTimes, second.permanentlyForbiddenTimes) ||
            !areArbitraryValuesEqual(first.arbitraryValue, second.arbitraryValue)
          ) {
            continue;
          }

          const combined: MergedUniversalPermissionDetails = {
            tokenIds: !tokenIdsAreSame ? unionUintRangeArrays(first.tokenIds, second.tokenIds) : first.tokenIds.clone(),
            timelineTimes: !timelineTimesAreSame ? unionUintRangeArrays(first.timelineTimes, second.timelineTimes) : first.timelineTimes.clone(),
            transferTimes: !transferTimesAreSame ? unionUintRangeArrays(first.transferTimes, second.transferTimes) : first.transferTimes.clone(),
            ownershipTimes: !ownershipTimesAreSame ? unionUintRangeArrays(first.ownershipTimes, second.ownershipTimes) : first.ownershipTimes.clone(),
            toList: first.toList,
            fromList: first.fromList,
            initiatedByList: first.initiatedByList,
            approvalIdList: first.approvalIdList,
            permanentlyPermittedTimes: first.permanentlyPermittedTimes,
            permanentlyForbiddenTimes: first.permanentlyForbiddenTimes,
            arbitraryValue: first.arbitraryValue
          };

          merged.splice(j, 1);
          merged.splice(i, 1);
          merged.push(combined);

          unhandledLeft = true;
          break outer;
        } else {
          // sameCount === 4
          const toListsAreSame = areAddressListsEqual(first.toList, second.toList);
          const fromListsAreSame = areAddressListsEqual(first.fromList, second.fromList);
          if (!toListsAreSame && !fromListsAreSame) continue;
          const initiatedByListsAreSame = areAddressListsEqual(first.initiatedByList, second.initiatedByList);
          const approvalIdListsAreSame = areAddressListsEqual(first.approvalIdList, second.approvalIdList);

          const addressSameCount =
            (toListsAreSame ? 1 : 0) +
            (fromListsAreSame ? 1 : 0) +
            (initiatedByListsAreSame ? 1 : 0) +
            (approvalIdListsAreSame ? 1 : 0);

          if (
            addressSameCount !== 3 ||
            !areUintRangeArraysEqual(first.permanentlyPermittedTimes, second.permanentlyPermittedTimes) ||
            !areUintRangeArraysEqual(first.permanentlyForbiddenTimes, second.permanentlyForbiddenTimes) ||
            !areArbitraryValuesEqual(first.arbitraryValue, second.arbitraryValue)
          ) {
            continue;
          }

          // Merge address lists using union (handles both same and different whitelist flags)
          const combined: MergedUniversalPermissionDetails = {
            tokenIds: first.tokenIds.clone(),
            timelineTimes: first.timelineTimes.clone(),
            transferTimes: first.transferTimes.clone(),
            ownershipTimes: first.ownershipTimes.clone(),
            toList: !toListsAreSame ? AddressList.computeUnion(first.toList, second.toList) : first.toList,
            fromList: !fromListsAreSame ? AddressList.computeUnion(first.fromList, second.fromList) : first.fromList,
            initiatedByList: !initiatedByListsAreSame
              ? AddressList.computeUnion(first.initiatedByList, second.initiatedByList)
              : first.initiatedByList,
            approvalIdList: !approvalIdListsAreSame
              ? AddressList.computeUnion(first.approvalIdList, second.approvalIdList)
              : first.approvalIdList,
            permanentlyPermittedTimes: first.permanentlyPermittedTimes,
            permanentlyForbiddenTimes: first.permanentlyForbiddenTimes,
            arbitraryValue: first.arbitraryValue
          };

          merged.splice(j, 1);
          merged.splice(i, 1);
          merged.push(combined);

          unhandledLeft = true;
          break outer;
        }
      }
    }
  }
  return merged;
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
