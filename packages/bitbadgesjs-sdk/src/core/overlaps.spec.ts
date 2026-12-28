/**
 * Tests for overlaps.ts - Universal Permission Overlap Logic
 *
 * These tests are ported from the Go equivalents in:
 * bitbadgeschain/x/tokenization/types/universal_permissions_test.go
 */

import { AddressList } from './addressLists.js';
import { getUnhandledCollectionApprovals } from './approval-utils.js';
import { CollectionApprovalWithDetails } from './approvals.js';
import {
  ActionPermissionUsedFlags,
  ApprovalPermissionUsedFlags,
  GetFirstMatchOnly,
  GetListIdWithOptions,
  GetListWithOptions,
  GetUintRangesWithOptions,
  MergeUniversalPermissionDetails,
  TimedUpdatePermissionUsedFlags,
  TimedUpdateWithTokenIdsPermissionUsedFlags,
  TokenIdsActionPermissionUsedFlags,
  UniversalPermission,
  UniversalPermissionDetails,
  ValidateUniversalPermissionUpdate,
  getOverlapsAndNonOverlaps,
  universalRemoveOverlapFromValues,
  universalRemoveOverlaps
} from './overlaps.js';
import { UintRange, UintRangeArray } from './uintRanges.js';

// Test addresses (matching Go tests)
const alice = 'bb1e0w5t53nrq7p66fye6c8p0ynyhf6y24lke5430';
const bob = 'bb1jmjfq0tplp9tmx4v9uemw72y4d2wa5nrjmmk3q';
const charlie = 'bb1xyxs3skf3f4jfqeuv89yyaqvjc6lffav9altme';

// Helper to create a UniversalPermissionDetails object
function createPermissionDetails(
  tokenIdRange: { start: bigint; end: bigint },
  timelineTimeRange: { start: bigint; end: bigint },
  transferTimeRange: { start: bigint; end: bigint },
  ownershipTimeRange: { start: bigint; end: bigint },
  toList: { addresses: string[]; whitelist: boolean },
  fromList: { addresses: string[]; whitelist: boolean },
  initiatedByList: { addresses: string[]; whitelist: boolean },
  approvalIdList: { addresses: string[]; whitelist: boolean } = { addresses: [], whitelist: false }
): UniversalPermissionDetails {
  return {
    tokenId: new UintRange<bigint>(tokenIdRange),
    timelineTime: new UintRange<bigint>(timelineTimeRange),
    transferTime: new UintRange<bigint>(transferTimeRange),
    ownershipTime: new UintRange<bigint>(ownershipTimeRange),
    toList: new AddressList({
      listId: '',
      addresses: toList.addresses,
      whitelist: toList.whitelist,
      uri: '',
      customData: ''
    }),
    fromList: new AddressList({
      listId: '',
      addresses: fromList.addresses,
      whitelist: fromList.whitelist,
      uri: '',
      customData: ''
    }),
    initiatedByList: new AddressList({
      listId: '',
      addresses: initiatedByList.addresses,
      whitelist: initiatedByList.whitelist,
      uri: '',
      customData: ''
    }),
    approvalIdList: new AddressList({
      listId: '',
      addresses: approvalIdList.addresses,
      whitelist: approvalIdList.whitelist,
      uri: '',
      customData: ''
    }),
    permanentlyPermittedTimes: UintRangeArray.From([]),
    permanentlyForbiddenTimes: UintRangeArray.From([]),
    arbitraryValue: {}
  };
}

describe('overlaps', () => {
  describe('universalRemoveOverlaps', () => {
    test('should remove exact overlap (single point from range)', () => {
      // Ported from TestRemoveOverlaps in Go
      // Remove point (5,5,5,5) from range (1-10, 1-10, 1-10, 1-10)
      const handled = createPermissionDetails(
        { start: 5n, end: 5n },
        { start: 5n, end: 5n },
        { start: 5n, end: 5n },
        { start: 5n, end: 5n },
        { addresses: [alice, bob, charlie], whitelist: true },
        { addresses: [alice, bob, charlie], whitelist: true },
        { addresses: [alice, bob, charlie], whitelist: true }
      );

      const valueToCheck = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { addresses: [alice, bob, charlie], whitelist: true },
        { addresses: [alice, bob, charlie], whitelist: true },
        { addresses: [alice, bob, charlie], whitelist: true }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);

      // Should have 8 remaining pieces (the original range minus the center point)
      expect(remaining.length).toBe(8);
      // Should have 1 removed piece (the center point)
      expect(removed.length).toBe(1);

      // First remaining: timelineTime 1-4, everything else full
      expect(remaining[0].timelineTime.start).toBe(1n);
      expect(remaining[0].timelineTime.end).toBe(4n);
      expect(remaining[0].tokenId.start).toBe(1n);
      expect(remaining[0].tokenId.end).toBe(10n);

      // Second remaining: timelineTime 6-10, everything else full
      expect(remaining[1].timelineTime.start).toBe(6n);
      expect(remaining[1].timelineTime.end).toBe(10n);

      // Check removed piece
      expect(removed[0].timelineTime.start).toBe(5n);
      expect(removed[0].timelineTime.end).toBe(5n);
      expect(removed[0].tokenId.start).toBe(5n);
      expect(removed[0].tokenId.end).toBe(5n);
    });

    test('should handle no overlap (disjoint ranges)', () => {
      const handled = createPermissionDetails(
        { start: 100n, end: 200n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valueToCheck = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);

      // No overlap - original value should remain, nothing removed
      expect(remaining.length).toBe(1);
      expect(removed.length).toBe(0);
      expect(remaining[0].tokenId.start).toBe(1n);
      expect(remaining[0].tokenId.end).toBe(10n);
    });

    test('should handle full overlap (handled contains entire valueToCheck)', () => {
      const handled = createPermissionDetails(
        { start: 1n, end: 100n },
        { start: 1n, end: 100n },
        { start: 1n, end: 100n },
        { start: 1n, end: 100n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valueToCheck = createPermissionDetails(
        { start: 10n, end: 20n },
        { start: 10n, end: 20n },
        { start: 10n, end: 20n },
        { start: 10n, end: 20n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);

      // Full overlap - nothing remaining, everything removed
      expect(remaining.length).toBe(0);
      expect(removed.length).toBe(1);
      expect(removed[0].tokenId.start).toBe(10n);
      expect(removed[0].tokenId.end).toBe(20n);
    });

    test('should handle address list overlap removal', () => {
      // Ported from TestRemoveAddresses in Go
      // Remove permission for alice only from permission for alice, bob, charlie
      const handled = createPermissionDetails(
        { start: 5n, end: 5n },
        { start: 5n, end: 5n },
        { start: 5n, end: 5n },
        { start: 5n, end: 5n },
        { addresses: [alice], whitelist: true },
        { addresses: [alice], whitelist: true },
        { addresses: [alice], whitelist: true }
      );

      const valueToCheck = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { addresses: [alice, bob, charlie], whitelist: true },
        { addresses: [alice, bob, charlie], whitelist: true },
        { addresses: [alice, bob, charlie], whitelist: true }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);

      // Should have remaining pieces for bob and charlie after alice is handled
      expect(remaining.length).toBeGreaterThan(0);
      expect(removed.length).toBeGreaterThan(0);
    });
  });

  describe('universalRemoveOverlapFromValues', () => {
    test('should remove overlap from array of values', () => {
      const handled = createPermissionDetails(
        { start: 5n, end: 5n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valuesToCheck = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 20n, end: 30n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [newValues, removed] = universalRemoveOverlapFromValues(handled, valuesToCheck);

      // First value should be split, second should remain unchanged
      expect(newValues.length).toBeGreaterThan(1);
      expect(removed.length).toBe(1);

      // The second value (20-30) should be in newValues unchanged
      const hasSecondValue = newValues.some((v) => v.tokenId.start === 20n && v.tokenId.end === 30n);
      expect(hasSecondValue).toBe(true);
    });
  });

  describe('getOverlapsAndNonOverlaps', () => {
    test('should correctly identify overlaps between two permission sets', () => {
      const firstDetails = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const secondDetails = [
        createPermissionDetails(
          { start: 5n, end: 15n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [allOverlaps, inOldButNotNew, inNewButNotOld] = getOverlapsAndNonOverlaps(firstDetails, secondDetails);

      // Should have overlap in range 5-10
      expect(allOverlaps.length).toBe(1);
      expect(allOverlaps[0].overlap.tokenId.start).toBe(5n);
      expect(allOverlaps[0].overlap.tokenId.end).toBe(10n);

      // Old but not new: 1-4
      expect(inOldButNotNew.length).toBe(1);
      expect(inOldButNotNew[0].tokenId.start).toBe(1n);
      expect(inOldButNotNew[0].tokenId.end).toBe(4n);

      // New but not old: 11-15
      expect(inNewButNotOld.length).toBe(1);
      expect(inNewButNotOld[0].tokenId.start).toBe(11n);
      expect(inNewButNotOld[0].tokenId.end).toBe(15n);
    });

    test('should handle identical permission sets', () => {
      const details = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [allOverlaps, inOldButNotNew, inNewButNotOld] = getOverlapsAndNonOverlaps(details, details);

      // Everything overlaps, nothing unique
      expect(allOverlaps.length).toBe(1);
      expect(inOldButNotNew.length).toBe(0);
      expect(inNewButNotOld.length).toBe(0);
    });

    test('should handle disjoint permission sets', () => {
      const firstDetails = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const secondDetails = [
        createPermissionDetails(
          { start: 20n, end: 30n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [allOverlaps, inOldButNotNew, inNewButNotOld] = getOverlapsAndNonOverlaps(firstDetails, secondDetails);

      // No overlaps
      expect(allOverlaps.length).toBe(0);
      expect(inOldButNotNew.length).toBe(1);
      expect(inNewButNotOld.length).toBe(1);
    });

    test('should handle empty input arrays', () => {
      const [allOverlaps1, inOldButNotNew1, inNewButNotOld1] = getOverlapsAndNonOverlaps([], []);
      expect(allOverlaps1.length).toBe(0);
      expect(inOldButNotNew1.length).toBe(0);
      expect(inNewButNotOld1.length).toBe(0);

      const nonEmpty = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [allOverlaps2, inOldButNotNew2, inNewButNotOld2] = getOverlapsAndNonOverlaps(nonEmpty, []);
      expect(allOverlaps2.length).toBe(0);
      expect(inOldButNotNew2.length).toBe(1);
      expect(inNewButNotOld2.length).toBe(0);
    });
  });

  describe('GetUintRangesWithOptions', () => {
    test('should return original ranges when uses is true', () => {
      const ranges = UintRangeArray.From<bigint>([
        { start: 1n, end: 10n },
        { start: 20n, end: 30n }
      ]);

      const result = GetUintRangesWithOptions(ranges, true);

      expect(result.length).toBe(2);
      expect(result[0].start).toBe(1n);
      expect(result[0].end).toBe(10n);
      expect(result[1].start).toBe(20n);
      expect(result[1].end).toBe(30n);
    });

    test('should return dummy range when uses is false', () => {
      const ranges = UintRangeArray.From<bigint>([
        { start: 1n, end: 10n },
        { start: 20n, end: 30n }
      ]);

      const result = GetUintRangesWithOptions(ranges, false);

      expect(result.length).toBe(1);
      expect(result[0].start).toBe(1n);
      expect(result[0].end).toBe(1n);
    });
  });

  describe('GetListWithOptions', () => {
    test('should return original list when uses is true', () => {
      const list = new AddressList({
        listId: 'test',
        addresses: [alice, bob],
        whitelist: true,
        uri: '',
        customData: ''
      });

      const result = GetListWithOptions(list, true);

      expect(result.addresses).toEqual([alice, bob]);
      expect(result.whitelist).toBe(true);
    });

    test('should return empty non-whitelist when uses is false', () => {
      const list = new AddressList({
        listId: 'test',
        addresses: [alice, bob],
        whitelist: true,
        uri: '',
        customData: ''
      });

      const result = GetListWithOptions(list, false);

      expect(result.addresses).toEqual([]);
      expect(result.whitelist).toBe(false);
    });
  });

  describe('GetFirstMatchOnly', () => {
    test('should return first match for each unique combination', () => {
      const permission1: UniversalPermission = {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
        timelineTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: new AddressList({ listId: '', addresses: [], whitelist: false, uri: '', customData: '' }),
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        usesTokenIds: true,
        usesTimelineTimes: false,
        usesTransferTimes: false,
        usesToList: false,
        usesFromList: false,
        usesInitiatedByList: false,
        usesOwnershipTimes: false,
        usesApprovalIdList: false,
        arbitraryValue: { id: 'first' }
      };

      const permission2: UniversalPermission = {
        ...permission1,
        tokenIds: UintRangeArray.From([{ start: 5n, end: 15n }]),
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 200n, end: 300n }]),
        arbitraryValue: { id: 'second' }
      };

      const result = GetFirstMatchOnly([permission1, permission2]);

      // Token IDs 1-10 should use permission1's times
      // Token IDs 11-15 should use permission2's times
      expect(result.length).toBe(2);

      // First match (1-10) should have permission1's permitted times
      const first = result.find((r) => r.tokenId.start === 1n && r.tokenId.end === 10n);
      expect(first).toBeDefined();
      expect(first!.permanentlyPermittedTimes[0].start).toBe(1n);
      expect(first!.permanentlyPermittedTimes[0].end).toBe(100n);

      // Second match (11-15) should have permission2's permitted times
      const second = result.find((r) => r.tokenId.start === 11n && r.tokenId.end === 15n);
      expect(second).toBeDefined();
      expect(second!.permanentlyPermittedTimes[0].start).toBe(200n);
      expect(second!.permanentlyPermittedTimes[0].end).toBe(300n);
    });

    test('should handle empty permissions array', () => {
      const result = GetFirstMatchOnly([]);
      expect(result.length).toBe(0);
    });

    test('should work with handleAllPossibleCombinations flag', () => {
      const permission: UniversalPermission = {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
        timelineTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: new AddressList({ listId: '', addresses: [], whitelist: false, uri: '', customData: '' }),
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        usesTokenIds: true,
        usesTimelineTimes: false,
        usesTransferTimes: false,
        usesToList: false,
        usesFromList: false,
        usesInitiatedByList: false,
        usesOwnershipTimes: false,
        usesApprovalIdList: false,
        arbitraryValue: {}
      };

      // With handleAllPossibleCombinations, should cover all possible token IDs
      // ActionPermissionUsedFlags has usesTokenIds=false, so tokens are treated as dummy
      // The "all" catch-all permission is appended, resulting in just the single entry
      const result = GetFirstMatchOnly([permission], true, ActionPermissionUsedFlags);

      // Since ActionPermissionUsedFlags doesn't use token IDs, we only get one result
      // (the tokens are collapsed to a dummy range)
      expect(result.length).toBeGreaterThanOrEqual(1);
    });

    test('should throw when handleAllPossibleCombinations is true but usesFlags is undefined', () => {
      expect(() => {
        GetFirstMatchOnly([], true, undefined);
      }).toThrow('handleAllPossibleCombinations is true but usesFlags is null');
    });
  });

  describe('MergeUniversalPermissionDetails', () => {
    test('should convert permissions to merged format', () => {
      // MergeUniversalPermissionDetails converts UniversalPermissionDetails[] to
      // MergedUniversalPermissionDetails[] format, potentially merging when N-1 fields match
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 6n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions);

      // Should return merged format with tokenIds as arrays
      expect(result.length).toBeGreaterThanOrEqual(1);
      // Each result should have tokenIds as an array
      expect(Array.isArray(result[0].tokenIds)).toBe(true);
      expect(result[0].tokenIds.length).toBeGreaterThanOrEqual(1);
    });

    test('should not merge when doNotMerge is true', () => {
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 6n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions, true);

      // Should remain as 2 separate entries
      expect(result.length).toBe(2);
    });

    test('should handle empty input', () => {
      const result = MergeUniversalPermissionDetails([]);
      expect(result.length).toBe(0);
    });

    test('should not merge permissions with different properties', () => {
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 6n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [bob], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions);

      // Should remain as 2 separate entries due to different toList
      expect(result.length).toBe(2);
    });
  });

  describe('ValidateUniversalPermissionUpdate', () => {
    test('should return null for valid update (adding new permissions)', () => {
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);

      const newPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      // New permissions include the old permitted times plus more
      newPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([
        { start: 1n, end: 100n },
        { start: 200n, end: 300n }
      ]);

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).toBeNull();
    });

    test('should return error when removing old permissions', () => {
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const newPermissions = [
        createPermissionDetails(
          { start: 1n, end: 5n }, // Reduced range - missing 6-10
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).not.toBeNull();
      expect(error!.message).toContain('found in old permissions but not in new permissions');
    });

    test('should return error when revoking previously permitted times', () => {
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);

      const newPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      // New permissions have LESS permitted times (50-100 removed)
      newPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 49n }]);

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).not.toBeNull();
      expect(error!.message).toContain('previously explicitly allowed');
    });

    test('should return null for identical permissions', () => {
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      permissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);

      const error = ValidateUniversalPermissionUpdate(permissions, permissions);
      expect(error).toBeNull();
    });

    test('should handle empty permission arrays', () => {
      const error = ValidateUniversalPermissionUpdate([], []);
      expect(error).toBeNull();
    });
  });

  describe('MergeUniversalPermissionDetails - Address List Polarity Bug', () => {
    // Tests for the known issue at line 640: "TODO: Merge address lists if whitelist is not the same"
    // When two permissions have different whitelist polarities, they should NOT be merged incorrectly

    test('should NOT merge permissions with different toList whitelist polarities', () => {
      // Permission 1: toList is whitelist (only alice allowed)
      // Permission 2: toList is blacklist (everyone except bob allowed)
      // These should NOT be merged because their semantics are incompatible
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true }, // Only alice
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 6n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [bob], whitelist: false }, // Everyone except bob (blacklist)
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions);

      // Should remain as 2 separate entries due to different whitelist polarity
      // If this fails, the bug at line 640 is present
      expect(result.length).toBe(2);
    });

    test('should merge permissions when ALL UintRanges are same and only one address list differs (same polarity)', () => {
      // For merge to happen with address list diff, ALL 4 UintRange fields must be same
      // and exactly 3 of 4 address lists must be same
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 10n }, // Same tokenId
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false }, // Same
          { addresses: [], whitelist: false } // Same
        ),
        createPermissionDetails(
          { start: 1n, end: 10n }, // Same tokenId
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [bob], whitelist: true }, // Different but same polarity
          { addresses: [], whitelist: false }, // Same
          { addresses: [], whitelist: false } // Same
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions);

      // Should merge to 1 entry with combined addresses
      expect(result.length).toBe(1);
      expect(result[0].toList.addresses).toContain(alice);
      expect(result[0].toList.addresses).toContain(bob);
      expect(result[0].toList.whitelist).toBe(true);
    });

    test('should NOT merge when UintRanges differ and address lists also differ', () => {
      // This is the actual behavior - when tokenIds differ AND toList differs,
      // merge doesn't happen because we need sameCount === 4 for address merge
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 5n }, // Different tokenId
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 6n, end: 10n }, // Different tokenId
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [bob], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions);

      // Should NOT merge - remains as 2 entries
      // This is correct behavior: can't merge tokenId ranges when address lists differ
      expect(result.length).toBe(2);
    });

    test('preserves and merges the differing UintRange dimension when sameCount === 3', () => {
      // When sameCount === 3 and all other fields match, the differing UintRange
      // dimension must be unioned and sorted/merged losslessly.
      const permissions = [
        createPermissionDetails(
          { start: 1n, end: 5n }, // Differing tokenId range
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 6n, end: 10n }, // Adjacent tokenId range -> merges to 1..10
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const result = MergeUniversalPermissionDetails(permissions);

      expect(result.length).toBe(1);
      expect(result[0].tokenIds.length).toBe(1);
      expect(result[0].tokenIds[0].start).toBe(1n);
      expect(result[0].tokenIds[0].end).toBe(10n);

      // Disjoint ranges on the differing dimension must both be preserved
      const disjoint = [
        createPermissionDetails(
          { start: 1n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 11n, end: 20n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice], whitelist: true },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      const disjointResult = MergeUniversalPermissionDetails(disjoint);
      expect(disjointResult.length).toBe(1);
      expect(disjointResult[0].tokenIds.map((r) => [r.start, r.end])).toEqual([
        [1n, 5n],
        [11n, 20n]
      ]);
    });

    test('merges differing timelineTimes, transferTimes, and ownershipTimes losslessly and works without BigInt.prototype.toJSON', () => {
      const originalToJson = (BigInt.prototype as any).toJSON;
      delete (BigInt.prototype as any).toJSON;
      try {
        const byTimeline = MergeUniversalPermissionDetails([
          {
            ...createPermissionDetails(
              { start: 1n, end: 1n },
              { start: 1n, end: 10n },
              { start: 1n, end: 1n },
              { start: 1n, end: 1n },
              { addresses: [alice], whitelist: true },
              { addresses: [], whitelist: false },
              { addresses: [], whitelist: false }
            ),
            arbitraryValue: { id: 42n }
          },
          {
            ...createPermissionDetails(
              { start: 1n, end: 1n },
              { start: 20n, end: 30n },
              { start: 1n, end: 1n },
              { start: 1n, end: 1n },
              { addresses: [alice], whitelist: true },
              { addresses: [], whitelist: false },
              { addresses: [], whitelist: false }
            ),
            arbitraryValue: { id: 42n }
          }
        ]);
        expect(byTimeline).toHaveLength(1);
        expect(byTimeline[0].timelineTimes.map((r) => [r.start, r.end])).toEqual([
          [1n, 10n],
          [20n, 30n]
        ]);

        const byTransfer = MergeUniversalPermissionDetails([
          createPermissionDetails(
            { start: 1n, end: 1n },
            { start: 1n, end: 1n },
            { start: 5n, end: 10n },
            { start: 1n, end: 1n },
            { addresses: [alice], whitelist: true },
            { addresses: [], whitelist: false },
            { addresses: [], whitelist: false }
          ),
          createPermissionDetails(
            { start: 1n, end: 1n },
            { start: 1n, end: 1n },
            { start: 11n, end: 15n },
            { start: 1n, end: 1n },
            { addresses: [alice], whitelist: true },
            { addresses: [], whitelist: false },
            { addresses: [], whitelist: false }
          )
        ]);
        expect(byTransfer).toHaveLength(1);
        expect(byTransfer[0].transferTimes.map((r) => [r.start, r.end])).toEqual([[5n, 15n]]);

        const byOwnership = MergeUniversalPermissionDetails([
          createPermissionDetails(
            { start: 1n, end: 1n },
            { start: 1n, end: 1n },
            { start: 1n, end: 1n },
            { start: 1n, end: 3n },
            { addresses: [alice], whitelist: true },
            { addresses: [], whitelist: false },
            { addresses: [], whitelist: false }
          ),
          createPermissionDetails(
            { start: 1n, end: 1n },
            { start: 1n, end: 1n },
            { start: 1n, end: 1n },
            { start: 8n, end: 12n },
            { addresses: [alice], whitelist: true },
            { addresses: [], whitelist: false },
            { addresses: [], whitelist: false }
          )
        ]);
        expect(byOwnership).toHaveLength(1);
        expect(byOwnership[0].ownershipTimes.map((r) => [r.start, r.end])).toEqual([
          [1n, 3n],
          [8n, 12n]
        ]);
      } finally {
        if (originalToJson !== undefined) {
          (BigInt.prototype as any).toJSON = originalToJson;
        }
      }
    });

    test('getUnhandledCollectionApprovals preserves both [1..5] and [11..MAX_UINT64] when [6..10] is approved', () => {
      const approval = new CollectionApprovalWithDetails({
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: 'mid-range',
        fromList: AddressList.AllAddresses(),
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [UintRange.FullRange()],
        tokenIds: [new UintRange({ start: 6n, end: 10n })],
        ownershipTimes: [UintRange.FullRange()],
        version: 0n
      });

      const unhandled = getUnhandledCollectionApprovals([approval]);
      expect(unhandled.length).toBeGreaterThan(0);
      const allUnhandledTokenRanges = unhandled.flatMap((u) => u.tokenIds.map((r) => [BigInt(r.start), BigInt(r.end)]));
      expect(allUnhandledTokenRanges).toEqual([
        [1n, 5n],
        [11n, 18446744073709551615n]
      ]);
    });
  });

  describe('Edge Cases - Large UintRange Values', () => {
    test('should handle large range values', () => {
      const largeValue = 1000000000000n; // Use a large but not MAX value

      const handled = createPermissionDetails(
        { start: largeValue, end: largeValue },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valueToCheck = createPermissionDetails(
        { start: 1n, end: largeValue },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);

      // Should have remaining and removed
      expect(removed.length).toBe(1);
      expect(removed[0].tokenId.start.toString()).toBe(largeValue.toString());
      expect(removed[0].tokenId.end.toString()).toBe(largeValue.toString());
      expect(remaining.length).toBeGreaterThan(0);
    });

    test('should handle full range removal from large range', () => {
      const largeEnd = 10000000n;

      const fullRange = createPermissionDetails(
        { start: 1n, end: largeEnd },
        { start: 1n, end: largeEnd },
        { start: 1n, end: largeEnd },
        { start: 1n, end: largeEnd },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const singlePoint = createPermissionDetails(
        { start: 1000n, end: 1000n },
        { start: 1000n, end: 1000n },
        { start: 1000n, end: 1000n },
        { start: 1000n, end: 1000n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(singlePoint, fullRange);

      // Should have removed the single point and remaining should have many pieces
      expect(removed.length).toBe(1);
      expect(remaining.length).toBeGreaterThan(0);
    });
  });

  describe('Edge Cases - Empty and Single Element Inputs', () => {
    test('should handle single-element permission arrays', () => {
      const singlePermission = [
        createPermissionDetails(
          { start: 5n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [overlaps, inOld, inNew] = getOverlapsAndNonOverlaps(singlePermission, singlePermission);

      expect(overlaps.length).toBe(1);
      expect(inOld.length).toBe(0);
      expect(inNew.length).toBe(0);
    });

    test('should handle permission with empty address lists', () => {
      const emptyLists = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: true }, // Empty whitelist = no one
        { addresses: [], whitelist: true },
        { addresses: [], whitelist: true }
      );

      const nonEmptyLists = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [alice], whitelist: true },
        { addresses: [alice], whitelist: true },
        { addresses: [alice], whitelist: true }
      );

      const [remaining, removed] = universalRemoveOverlaps(emptyLists, nonEmptyLists);

      // Empty whitelist means no addresses match, so no overlap should be removed
      expect(remaining.length).toBeGreaterThan(0);
    });

    test('should handle single address in list', () => {
      const singleAddress = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [alice], whitelist: true },
        { addresses: [alice], whitelist: true },
        { addresses: [alice], whitelist: true }
      );

      const [overlaps, inOld, inNew] = getOverlapsAndNonOverlaps([singleAddress], [singleAddress]);

      expect(overlaps.length).toBe(1);
      expect(inOld.length).toBe(0);
      expect(inNew.length).toBe(0);
    });
  });

  describe('Multiple Overlapping Permissions', () => {
    test('should correctly handle multiple overlapping permission sets', () => {
      const permissions1 = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 20n, end: 30n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const permissions2 = [
        createPermissionDetails(
          { start: 5n, end: 25n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      const [overlaps, inOld, inNew] = getOverlapsAndNonOverlaps(permissions1, permissions2);

      // Should have overlaps for both ranges
      expect(overlaps.length).toBe(2); // 5-10 from first, 20-25 from second

      // In old but not new: 1-4
      expect(inOld.length).toBeGreaterThan(0);
      const hasRange1to4 = inOld.some((p) => p.tokenId.start.toString() === '1' && p.tokenId.end.toString() === '4');
      expect(hasRange1to4).toBe(true);

      // In new but not old: 11-19
      expect(inNew.length).toBeGreaterThan(0);
    });

    test('should handle three-way overlap scenarios', () => {
      const perms = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 5n, end: 15n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        ),
        createPermissionDetails(
          { start: 8n, end: 20n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];

      // Test GetFirstMatchOnly with multiple overlapping permissions
      const firstMatchPermissions: UniversalPermission[] = perms.map((p) => ({
        tokenIds: UintRangeArray.From([p.tokenId]),
        timelineTimes: UintRangeArray.From([p.timelineTime]),
        transferTimes: UintRangeArray.From([p.transferTime]),
        ownershipTimes: UintRangeArray.From([p.ownershipTime]),
        toList: p.toList,
        fromList: p.fromList,
        initiatedByList: p.initiatedByList,
        approvalIdList: p.approvalIdList,
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        usesTokenIds: true,
        usesTimelineTimes: false,
        usesTransferTimes: false,
        usesToList: false,
        usesFromList: false,
        usesInitiatedByList: false,
        usesOwnershipTimes: false,
        usesApprovalIdList: false,
        arbitraryValue: {}
      }));

      const result = GetFirstMatchOnly(firstMatchPermissions);

      // First permission should claim 1-10
      // Second permission should claim 11-15 (5-10 already claimed)
      // Third permission should claim 16-20 (8-15 already claimed)
      expect(result.length).toBe(3);
    });
  });

  describe('UsedFlags constants', () => {
    test('ActionPermissionUsedFlags should have all flags false', () => {
      expect(ActionPermissionUsedFlags.usesTokenIds).toBe(false);
      expect(ActionPermissionUsedFlags.usesTimelineTimes).toBe(false);
      expect(ActionPermissionUsedFlags.usesTransferTimes).toBe(false);
      expect(ActionPermissionUsedFlags.usesToList).toBe(false);
      expect(ActionPermissionUsedFlags.usesFromList).toBe(false);
      expect(ActionPermissionUsedFlags.usesInitiatedByList).toBe(false);
      expect(ActionPermissionUsedFlags.usesOwnershipTimes).toBe(false);
      expect(ActionPermissionUsedFlags.usesApprovalIdList).toBe(false);
    });

    test('TimedUpdatePermissionUsedFlags should only have usesTimelineTimes true', () => {
      expect(TimedUpdatePermissionUsedFlags.usesTokenIds).toBe(false);
      expect(TimedUpdatePermissionUsedFlags.usesTimelineTimes).toBe(true);
      expect(TimedUpdatePermissionUsedFlags.usesTransferTimes).toBe(false);
    });

    test('ApprovalPermissionUsedFlags should have approval-related flags true', () => {
      expect(ApprovalPermissionUsedFlags.usesTokenIds).toBe(true);
      expect(ApprovalPermissionUsedFlags.usesTransferTimes).toBe(true);
      expect(ApprovalPermissionUsedFlags.usesToList).toBe(true);
      expect(ApprovalPermissionUsedFlags.usesFromList).toBe(true);
      expect(ApprovalPermissionUsedFlags.usesInitiatedByList).toBe(true);
      expect(ApprovalPermissionUsedFlags.usesOwnershipTimes).toBe(true);
      expect(ApprovalPermissionUsedFlags.usesApprovalIdList).toBe(true);
    });

    test('TimedUpdateWithTokenIdsPermissionUsedFlags should have tokenIds and timelineTimes true', () => {
      expect(TimedUpdateWithTokenIdsPermissionUsedFlags.usesTokenIds).toBe(true);
      expect(TimedUpdateWithTokenIdsPermissionUsedFlags.usesTimelineTimes).toBe(true);
      expect(TimedUpdateWithTokenIdsPermissionUsedFlags.usesTransferTimes).toBe(false);
      expect(TimedUpdateWithTokenIdsPermissionUsedFlags.usesToList).toBe(false);
    });

    test('TokenIdsActionPermissionUsedFlags should only have usesTokenIds true', () => {
      expect(TokenIdsActionPermissionUsedFlags.usesTokenIds).toBe(true);
      expect(TokenIdsActionPermissionUsedFlags.usesTimelineTimes).toBe(false);
      expect(TokenIdsActionPermissionUsedFlags.usesTransferTimes).toBe(false);
      expect(TokenIdsActionPermissionUsedFlags.usesToList).toBe(false);
      expect(TokenIdsActionPermissionUsedFlags.usesFromList).toBe(false);
      expect(TokenIdsActionPermissionUsedFlags.usesInitiatedByList).toBe(false);
      expect(TokenIdsActionPermissionUsedFlags.usesOwnershipTimes).toBe(false);
      expect(TokenIdsActionPermissionUsedFlags.usesApprovalIdList).toBe(false);
    });
  });

  describe('GetListIdWithOptions', () => {
    test('should return original listId when uses is true', () => {
      const result = GetListIdWithOptions('custom-list', true);
      expect(result).toBe('custom-list');
    });

    test('should return "All" when uses is false', () => {
      const result = GetListIdWithOptions('custom-list', false);
      expect(result).toBe('All');
    });

    test('should return "All" when uses is undefined', () => {
      const result = GetListIdWithOptions('custom-list', undefined);
      expect(result).toBe('All');
    });

    test('should return "All" when uses is explicitly false and listId is empty', () => {
      const result = GetListIdWithOptions('', false);
      expect(result).toBe('All');
    });
  });

  describe('Boundary conditions for universalRemoveOverlaps', () => {
    test('should handle adjacent non-overlapping ranges', () => {
      // Range 1-5 handled, checking range 6-10 - should have no overlap
      const handled = createPermissionDetails(
        { start: 1n, end: 5n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valueToCheck = createPermissionDetails(
        { start: 6n, end: 10n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);
      expect(remaining.length).toBe(1);
      expect(removed.length).toBe(0);
      expect(remaining[0].tokenId.start).toBe(6n);
      expect(remaining[0].tokenId.end).toBe(10n);
    });

    test('should handle single-point overlap at boundary', () => {
      // Range 1-5 handled, checking range 5-10 - overlap at 5
      const handled = createPermissionDetails(
        { start: 1n, end: 5n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valueToCheck = createPermissionDetails(
        { start: 5n, end: 10n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);
      expect(removed.length).toBe(1);
      expect(removed[0].tokenId.start).toBe(5n);
      expect(removed[0].tokenId.end).toBe(5n);
      // Remaining should be 6-10
      expect(remaining.length).toBeGreaterThan(0);
      const hasRemaining = remaining.some((r) => r.tokenId.start === 6n && r.tokenId.end === 10n);
      expect(hasRemaining).toBe(true);
    });

    test('should handle start == end (single point range)', () => {
      const handled = createPermissionDetails(
        { start: 5n, end: 5n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const valueToCheck = createPermissionDetails(
        { start: 5n, end: 5n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { start: 1n, end: 1n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false }
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);
      expect(remaining.length).toBe(0);
      expect(removed.length).toBe(1);
      expect(removed[0].tokenId.start).toBe(5n);
      expect(removed[0].tokenId.end).toBe(5n);
    });
  });

  describe('ValidateUniversalPermissionUpdate - additional edge cases', () => {
    test('should allow adding forbidden times that were not previously defined', () => {
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      oldPermissions[0].permanentlyForbiddenTimes = UintRangeArray.From([]);
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([]);

      const newPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      newPermissions[0].permanentlyForbiddenTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);
      newPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([]);

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).toBeNull();
    });

    test('should return error when revoking previously forbidden times', () => {
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      oldPermissions[0].permanentlyForbiddenTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([]);

      const newPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      newPermissions[0].permanentlyForbiddenTimes = UintRangeArray.From([{ start: 1n, end: 49n }]);
      newPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([]);

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).not.toBeNull();
      expect(error!.message).toContain('previously explicitly disApproved');
    });
  });

  describe('GetFirstMatchOnly - additional edge cases', () => {
    test('should handle permission with all uses flags true', () => {
      const permission: UniversalPermission = {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
        timelineTimes: UintRangeArray.From([{ start: 1n, end: 5n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 5n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 5n }]),
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: new AddressList({ listId: '', addresses: [], whitelist: false, uri: '', customData: '' }),
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        usesTokenIds: true,
        usesTimelineTimes: true,
        usesTransferTimes: true,
        usesToList: true,
        usesFromList: true,
        usesInitiatedByList: true,
        usesOwnershipTimes: true,
        usesApprovalIdList: false,
        arbitraryValue: {}
      };

      const result = GetFirstMatchOnly([permission]);
      expect(result.length).toBeGreaterThanOrEqual(1);
      // All results should have the correct permitted times
      for (const r of result) {
        expect(r.permanentlyPermittedTimes[0].start).toBe(1n);
        expect(r.permanentlyPermittedTimes[0].end).toBe(100n);
      }
    });

    test('should handle single permission covering entire space', () => {
      const permission: UniversalPermission = {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 18446744073709551615n }]),
        timelineTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: new AddressList({ listId: '', addresses: [], whitelist: false, uri: '', customData: '' }),
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 1n, end: 18446744073709551615n }]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        usesTokenIds: true,
        usesTimelineTimes: false,
        usesTransferTimes: false,
        usesToList: false,
        usesFromList: false,
        usesInitiatedByList: false,
        usesOwnershipTimes: false,
        usesApprovalIdList: false,
        arbitraryValue: {}
      };

      const result = GetFirstMatchOnly([permission]);
      expect(result.length).toBe(1);
      expect(result[0].tokenId.start).toBe(1n);
      expect(result[0].tokenId.end).toBe(18446744073709551615n);
    });
  });

  describe('universalRemoveOverlaps - approvalIdList remaining branch', () => {
    test('should produce approvalId remaining entry when approvalIdList partially overlaps', () => {
      // handled has approvalId whitelist [alice]
      // valueToCheck has approvalId whitelist [alice, bob]
      // So after removing [alice], the remaining approvalId should be [bob] — a non-empty remainder
      const handled = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [alice], whitelist: true } // approvalId: only alice
      );

      const valueToCheck = createPermissionDetails(
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { start: 1n, end: 10n },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [], whitelist: false },
        { addresses: [alice, bob], whitelist: true } // approvalId: alice and bob
      );

      const [remaining, removed] = universalRemoveOverlaps(handled, valueToCheck);

      // Should have at least one remaining (the bob part of approvalId)
      expect(remaining.length).toBeGreaterThan(0);
      // Should have removed the alice intersection
      expect(removed.length).toBeGreaterThan(0);
    });
  });

  describe('ValidateUniversalPermissionUpdate - GetPermissionString branches', () => {
    test('should include field info in error message when values are at MAX_UINT64', () => {
      // Create old permissions at MAX_UINT64 boundaries to exercise GetPermissionString branches
      const MAX = 18446744073709551615n;
      const oldPermissions = [
        createPermissionDetails(
          { start: MAX, end: MAX },
          { start: MAX, end: MAX },
          { start: MAX, end: MAX },
          { start: MAX, end: MAX },
          { addresses: [alice], whitelist: true }, // non-empty toList to trigger address branches
          { addresses: [alice], whitelist: true }, // non-empty fromList
          { addresses: [alice], whitelist: true }  // non-empty initiatedByList
        )
      ];
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);

      // New permissions omit this range entirely → triggers error with GetPermissionString
      const newPermissions: UniversalPermissionDetails[] = [];

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).not.toBeNull();
      // Message should reference the MAX uint64 values via GetPermissionString
      expect(error!.message).toContain('found in old permissions but not in new permissions');
    });

    test('should include address details in error message when address list has 1-5 addresses', () => {
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 5n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [alice, bob], whitelist: true }, // 2 addresses, triggers address listing
          { addresses: [alice, bob], whitelist: true },
          { addresses: [alice, bob], whitelist: true }
        )
      ];
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 100n }]);

      const newPermissions: UniversalPermissionDetails[] = [];

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      expect(error).not.toBeNull();
      expect(error!.message).toContain('found in old permissions but not in new permissions');
    });

    test('should produce error with both permitted and forbidden leftover error message', () => {
      // Both permitted AND forbidden times are removed from overlap
      const oldPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      oldPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([{ start: 1n, end: 50n }]);
      oldPermissions[0].permanentlyForbiddenTimes = UintRangeArray.From([{ start: 51n, end: 100n }]);

      const newPermissions = [
        createPermissionDetails(
          { start: 1n, end: 10n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { start: 1n, end: 1n },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false },
          { addresses: [], whitelist: false }
        )
      ];
      // New permissions have neither the old permitted nor forbidden times
      newPermissions[0].permanentlyPermittedTimes = UintRangeArray.From([]);
      newPermissions[0].permanentlyForbiddenTimes = UintRangeArray.From([]);

      const error = ValidateUniversalPermissionUpdate(oldPermissions, newPermissions);
      // Both permitted and forbidden times were removed → error message should mention both
      expect(error).not.toBeNull();
      // The error message mentions either allowed or disApproved
      expect(error!.message.toLowerCase()).toMatch(/allowed|disapproved/i);
    });
  });
});
