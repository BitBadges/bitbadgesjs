import * as fc from 'fast-check';
import { bech32 } from 'bech32';
import {
  universalRemoveOverlaps,
  universalPermissionDetailsOverlap,
  GetFirstMatchOnly,
  MergeUniversalPermissionDetails,
  ActionPermissionUsedFlags,
  type UniversalPermission,
  type UniversalPermissionDetails,
  type MergedUniversalPermissionDetails
} from './overlaps.js';
import { CollectionApprovalPermission, CollectionApprovalPermissionWithDetails, TokenIdsActionPermission } from './permissions.js';
import { getFirstMatchOnlyWithApprovalCriteria } from './approvals.js';
import {
  Balance,
  BalanceArray,
  addBalances,
  subtractBalances,
  cleanBalances,
  sortAndMergeBalances,
  areBalancesEqual,
  doBalancesExceedThreshold,
  getMaxWrappableAmount
} from './balances.js';
import {
  getAllTokenIdsToBeTransferred,
  getAllBalancesToBeTransferred,
  getBalancesAfterTransfers,
  TransferWithIncrements,
  type iTransferWithIncrements
} from './transfers.js';
import { computeTransferDigest, transferDigestPreimage } from './transfer-digest.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { TokenMetadata } from './misc.js';
import { AddressList, convertListIdToBech32 } from './addressLists.js';
import { BitBadgesCollection } from '@/api-indexer/BitBadgesCollection.js';
import {
  GO_MAX_UINT_64,
  bigIntMax,
  bigIntMin,
  castNumberType,
  safeAddKeepLeft,
  safeSubtractKeepLeft
} from '../common/math.js';
import { convertToBitBadgesAddress, getConvertFunctionFromPrefix, isAddressValid } from '../address-converter/converter.js';
import { BigIntify, type NumberType } from '../common/string-numbers.js';
import type { iAddressList, iBalance, iUintRange } from '@/interfaces/types/core.js';

// Deterministic address fixtures
function makeDetBech32(seed: number, len: 20 | 32 = 20): string {
  const bytes = new Uint8Array(len);
  bytes[0] = 0x5a;
  bytes[len - 2] = (seed >>> 8) & 0xff;
  bytes[len - 1] = seed & 0xff;
  return bech32.encode('bb', bech32.toWords(bytes));
}

function makeDetEvm(seed: number): string {
  return '0x' + seed.toString(16).padStart(40, '0');
}

const ADDR_POOL = Array.from({ length: 12 }, (_, i) => makeDetBech32(i + 1));

function makeAddrList(addresses: string[], whitelist: boolean, listId = ''): AddressList {
  return new AddressList({ listId, addresses: addresses.slice(), whitelist, uri: '', customData: '', createdBy: '' });
}

// ============================================================================
// Reference implementations (verbatim pre-optimization logic for differential testing)
// ============================================================================

function refUintRangeGetOverlapDetails<T extends NumberType>(
  self: UintRange<T>,
  toCheck: iUintRange<T>
): [UintRangeArray<T>, UintRangeArray<T>] {
  const rangeObject = new UintRange({ start: self.start, end: self.end });
  const idxsToRemove = toCheck;
  if (BigInt(idxsToRemove.end) < BigInt(rangeObject.start) || BigInt(idxsToRemove.start) > BigInt(rangeObject.end)) {
    return [UintRangeArray.From([rangeObject]), UintRangeArray.From([])];
  }
  const newRanges = UintRangeArray.From<T>([]);
  let removedRanges = UintRangeArray.From<T>([]);
  if (BigInt(idxsToRemove.start) <= BigInt(rangeObject.start) && BigInt(idxsToRemove.end) >= BigInt(rangeObject.end)) {
    return [newRanges, UintRangeArray.From([rangeObject])];
  }
  if (BigInt(idxsToRemove.start) > BigInt(rangeObject.start)) {
    newRanges.push(new UintRange({ start: rangeObject.start, end: safeSubtractKeepLeft(idxsToRemove.start, 1n) }));
    const minEnd = bigIntMin(BigInt(idxsToRemove.end), BigInt(rangeObject.end));
    removedRanges.push(new UintRange({ start: idxsToRemove.start, end: castNumberType(idxsToRemove.end, minEnd) }));
  }
  if (BigInt(idxsToRemove.end) < BigInt(rangeObject.end)) {
    newRanges.push(new UintRange({ start: safeAddKeepLeft(idxsToRemove.end, 1n), end: rangeObject.end }));
    const maxStart = bigIntMax(BigInt(idxsToRemove.start), BigInt(rangeObject.start));
    removedRanges.push(new UintRange({ start: castNumberType(idxsToRemove.start, maxStart), end: idxsToRemove.end }));
  }
  if (BigInt(idxsToRemove.end) < BigInt(rangeObject.end) && BigInt(idxsToRemove.start) > BigInt(rangeObject.start)) {
    removedRanges = UintRangeArray.From([idxsToRemove]);
  }
  return [newRanges, removedRanges];
}

function refAddressListGetOverlapDetails(firstList: iAddressList, secondList: iAddressList): [AddressList, AddressList, AddressList] {
  const makeList = (addresses: string[], whitelist: boolean) =>
    new AddressList({ addresses, whitelist, listId: '', uri: '', customData: '', createdBy: '' });
  const firstSet = new Set(firstList.addresses);
  const secondSet = new Set(secondList.addresses);
  const onlyInFirst = firstList.addresses.filter((a) => !secondSet.has(a));
  const commonInFirst = firstList.addresses.filter((a) => secondSet.has(a));
  const onlyInSecond = secondList.addresses.filter((a) => !firstSet.has(a));
  const commonInSecond = secondList.addresses.filter((a) => firstSet.has(a));

  if (firstList.whitelist && secondList.whitelist) {
    return [makeList(onlyInFirst, true), makeList(commonInSecond, true), makeList(onlyInSecond, true)];
  } else if (firstList.whitelist && !secondList.whitelist) {
    return [makeList(commonInSecond, true), makeList(onlyInFirst, true), makeList([...onlyInSecond, ...onlyInFirst, ...commonInFirst], false)];
  } else if (!firstList.whitelist && secondList.whitelist) {
    return [makeList([...onlyInFirst, ...onlyInSecond, ...commonInSecond], false), makeList(onlyInSecond, true), makeList(commonInFirst, true)];
  } else {
    return [makeList(onlyInSecond, true), makeList([...onlyInFirst, ...onlyInSecond, ...commonInSecond], false), makeList(onlyInFirst, true)];
  }
}

function refAddressListComputeUnion(first: iAddressList, second: iAddressList): AddressList {
  const firstAddrs = new Set(first.addresses);
  const secondAddrs = new Set(second.addresses);
  let resultAddresses: string[];
  let resultWhitelist: boolean;
  if (first.whitelist && second.whitelist) {
    resultWhitelist = true;
    resultAddresses = [...new Set([...first.addresses, ...second.addresses])];
  } else if (first.whitelist && !second.whitelist) {
    resultWhitelist = false;
    resultAddresses = second.addresses.filter((a) => !firstAddrs.has(a));
  } else if (!first.whitelist && second.whitelist) {
    resultWhitelist = false;
    resultAddresses = first.addresses.filter((a) => !secondAddrs.has(a));
  } else {
    resultWhitelist = false;
    resultAddresses = first.addresses.filter((a) => secondAddrs.has(a));
  }
  return new AddressList({ listId: '', addresses: resultAddresses, whitelist: resultWhitelist, uri: '', customData: '', createdBy: '' });
}

function refUniversalRemoveOverlaps(
  handled: UniversalPermissionDetails,
  valueToCheck: UniversalPermissionDetails
): [UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  const [timelineTimesAfterRemoval, removedTimelineTimes] = refUintRangeGetOverlapDetails(valueToCheck.timelineTime, handled.timelineTime);
  if (removedTimelineTimes.length === 0) return [[valueToCheck], []];
  const [tokensAfterRemoval, removedTokens] = refUintRangeGetOverlapDetails(valueToCheck.tokenId, handled.tokenId);
  if (removedTokens.length === 0) return [[valueToCheck], []];
  const [transferTimesAfterRemoval, removedTransferTimes] = refUintRangeGetOverlapDetails(valueToCheck.transferTime, handled.transferTime);
  if (removedTransferTimes.length === 0) return [[valueToCheck], []];
  const [ownershipTimesAfterRemoval, removedOwnershipTimes] = refUintRangeGetOverlapDetails(valueToCheck.ownershipTime, handled.ownershipTime);
  if (removedOwnershipTimes.length === 0) return [[valueToCheck], []];
  const [toListAfterRemoval, removedToList] = refAddressListGetOverlapDetails(valueToCheck.toList, handled.toList);
  if (removedToList.isEmpty()) return [[valueToCheck], []];
  const [fromListAfterRemoval, removedFromList] = refAddressListGetOverlapDetails(valueToCheck.fromList, handled.fromList);
  if (removedFromList.isEmpty()) return [[valueToCheck], []];
  const [initiatedByListAfterRemoval, removedInitiatedByList] = refAddressListGetOverlapDetails(
    valueToCheck.initiatedByList,
    handled.initiatedByList
  );
  if (removedInitiatedByList.isEmpty()) return [[valueToCheck], []];
  const [approvalIdListAfterRemoval, removedApprovalIdList] = refAddressListGetOverlapDetails(valueToCheck.approvalIdList, handled.approvalIdList);
  if (removedApprovalIdList.isEmpty()) return [[valueToCheck], []];

  const empty = () => UintRangeArray.From<bigint>([]);
  const remaining: UniversalPermissionDetails[] = [];
  for (const r of timelineTimesAfterRemoval) {
    remaining.push({ ...valueToCheck, timelineTime: r, permanentlyPermittedTimes: empty(), permanentlyForbiddenTimes: empty() });
  }
  for (const r of tokensAfterRemoval) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: r,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  for (const r of transferTimesAfterRemoval) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: r,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  for (const r of ownershipTimesAfterRemoval) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: r,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  if (!toListAfterRemoval.isEmpty()) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: toListAfterRemoval,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  if (!fromListAfterRemoval.isEmpty()) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: fromListAfterRemoval,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  if (!initiatedByListAfterRemoval.isEmpty()) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: initiatedByListAfterRemoval,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  if (!approvalIdListAfterRemoval.isEmpty()) {
    remaining.push({
      ...valueToCheck,
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: removedInitiatedByList,
      approvalIdList: approvalIdListAfterRemoval,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    });
  }
  const removed: UniversalPermissionDetails[] = [
    {
      timelineTime: removedTimelineTimes[0],
      tokenId: removedTokens[0],
      transferTime: removedTransferTimes[0],
      ownershipTime: removedOwnershipTimes[0],
      toList: removedToList,
      fromList: removedFromList,
      initiatedByList: removedInitiatedByList,
      approvalIdList: removedApprovalIdList,
      arbitraryValue: valueToCheck.arbitraryValue,
      permanentlyPermittedTimes: empty(),
      permanentlyForbiddenTimes: empty()
    }
  ];
  return [remaining, removed];
}

function refGetAllTokenIdsToBeTransferred<T extends NumberType>(transfers: iTransferWithIncrements<T>[]): UintRangeArray<T> {
  const allTokenIds = new UintRangeArray<T>();
  const transfersConverted = transfers.map((t) => new TransferWithIncrements(t));
  for (const transfer of transfersConverted) {
    const _numRecipients = transfer.toAddressesLength ? transfer.toAddressesLength : transfer.toAddresses ? transfer.toAddresses.length : 0;
    const numRecipients = BigInt(_numRecipients);
    const incTokenIds = transfer.incrementTokenIdsBy;
    for (const balance of transfer.balances) {
      if (!incTokenIds && !transfer.incrementOwnershipTimesBy) {
        allTokenIds.push(...balance.tokenIds);
      } else if (!incTokenIds) {
        if (numRecipients > 0n) {
          allTokenIds.push(...balance.tokenIds);
          allTokenIds.sortAndMerge();
        }
      } else if (numRecipients > 0n) {
        const tokenIds = balance.tokenIds.clone();
        for (let i = 0n; i < numRecipients; i++) {
          allTokenIds.push(...tokenIds);
          if (i + 1n < numRecipients) {
            for (const tokenId of tokenIds) {
              tokenId.start = safeAddKeepLeft(tokenId.start, incTokenIds);
              tokenId.end = safeAddKeepLeft(tokenId.end, incTokenIds);
            }
          }
        }
        allTokenIds.sortAndMerge();
      }
    }
  }
  return allTokenIds;
}

function refTokenMetadataGetFirstMatches<T extends NumberType>(tokenMetadata: TokenMetadata<T>[]): TokenMetadata<T>[] {
  const metadataArr = tokenMetadata.map((b) => b.clone());
  for (let i = 0; i < metadataArr.length; i++) {
    const metadata = metadataArr[i];
    for (let j = i + 1; j < metadataArr.length; j++) {
      metadataArr[j].tokenIds.remove(metadata.tokenIds);
    }
  }
  return metadataArr;
}

// ============================================================================
// Arbitraries
// ============================================================================

const smallRangeArb = fc
  .tuple(fc.bigInt({ min: 0n, max: 30n }), fc.bigInt({ min: 0n, max: 30n }))
  .map(([a, b]) => new UintRange<bigint>({ start: a <= b ? a : b, end: a <= b ? b : a }));

const boundaryPointArb = fc.oneof(
  fc.constant(0n),
  fc.constant(1n),
  fc.constant(2n),
  fc.constant(10n),
  fc.constant(11n),
  fc.constant(GO_MAX_UINT_64 - 2n),
  fc.constant(GO_MAX_UINT_64 - 1n),
  fc.constant(GO_MAX_UINT_64),
  fc.bigInt({ min: 0n, max: 100n })
);

const boundaryRangeArb = fc
  .tuple(boundaryPointArb, boundaryPointArb)
  .map(([a, b]) => new UintRange<bigint>({ start: a <= b ? a : b, end: a <= b ? b : a }));

const addrListArb = fc
  .tuple(fc.array(fc.constantFrom(...ADDR_POOL), { minLength: 0, maxLength: 6 }), fc.boolean())
  .map(([addrs, wl]) => makeAddrList(addrs, wl));

const detailArb: fc.Arbitrary<UniversalPermissionDetails> = fc
  .record({
    tokenId: smallRangeArb,
    timelineTime: smallRangeArb,
    transferTime: smallRangeArb,
    ownershipTime: smallRangeArb,
    toList: addrListArb,
    fromList: addrListArb,
    initiatedByList: addrListArb,
    approvalIdList: addrListArb,
    tag: fc.integer({ min: 0, max: 3 })
  })
  .map((r) => ({
    ...r,
    permanentlyPermittedTimes: UintRangeArray.From<bigint>([]),
    permanentlyForbiddenTimes: UintRangeArray.From<bigint>([]),
    arbitraryValue: { tag: r.tag }
  }));

// ============================================================================
// AddressList Parity Tests
// ============================================================================

describe('AddressList Parity', () => {
  it('getOverlapDetails, hasOverlap, and computeUnion match reference across 300 randomized pairs (with duplicates, All, None, same-ref, immutability)', () => {
    fc.assert(
      fc.property(addrListArb, addrListArb, (a, b) => {
        const aSnap = a.addresses.slice();
        const bSnap = b.addresses.slice();

        const [rem, ov, rem2] = AddressList.getOverlapDetails(a, b);
        const [refRem, refOv, refRem2] = refAddressListGetOverlapDetails(a, b);

        expect(rem.whitelist).toBe(refRem.whitelist);
        expect(rem.addresses).toEqual(refRem.addresses);
        expect(ov.whitelist).toBe(refOv.whitelist);
        expect(ov.addresses).toEqual(refOv.addresses);
        expect(rem2.whitelist).toBe(refRem2.whitelist);
        expect(rem2.addresses).toEqual(refRem2.addresses);

        expect(AddressList.hasOverlap(a, b)).toBe(!refOv.isEmpty());

        const union = AddressList.computeUnion(a, b);
        const refUnion = refAddressListComputeUnion(a, b);
        expect(union.whitelist).toBe(refUnion.whitelist);
        expect(union.addresses).toEqual(refUnion.addresses);

        // Same-reference parity
        const [sRem, sOv, sRem2] = AddressList.getOverlapDetails(a, a);
        const [refSRem, refSOv, refSRem2] = refAddressListGetOverlapDetails(a, a);
        expect(sRem.addresses).toEqual(refSRem.addresses);
        expect(sRem.whitelist).toBe(refSRem.whitelist);
        expect(sOv.addresses).toEqual(refSOv.addresses);
        expect(sOv.whitelist).toBe(refSOv.whitelist);
        expect(sRem2.addresses).toEqual(refSRem2.addresses);
        expect(sRem2.whitelist).toBe(refSRem2.whitelist);

        // Zero shared mutable aliasing: mutating outputs must not mutate inputs
        rem.addresses.push('MUTATED');
        ov.addresses.push('MUTATED');
        rem2.addresses.push('MUTATED');
        union.addresses.push('MUTATED');
        sOv.addresses.push('MUTATED');
        expect(a.addresses).toEqual(aSnap);
        expect(b.addresses).toEqual(bSnap);
      }),
      { numRuns: 300 }
    );
  });

  it('generateReservedListId matches reference isAddressValid ? convertToBitBadgesAddress : x on all quirks including Mint and 40-char bb-prefix hex', () => {
    const valoper = bech32.encode('bbvaloper', bech32.toWords(new Uint8Array(20).fill(7)));
    const samples = [
      makeDetBech32(1, 20),
      makeDetBech32(2, 32),
      valoper,
      makeDetEvm(1),
      makeDetEvm(2).toUpperCase().replace('0X', '0x'),
      '0X' + '1'.repeat(40),
      'bb' + '0'.repeat(38), // 40-char hex starting with 'bb' (quirk!)
      'aa' + '0'.repeat(38), // 40-char bare hex NOT starting with 'bb'
      'Mint',
      'All',
      'None',
      'Total',
      'custom-alias',
      ''
    ];

    const refGen = (list: iAddressList) => {
      const mapped = list.addresses.map((x) => (isAddressValid(x) ? convertToBitBadgesAddress(x) : x)).join(':');
      if (list.whitelist) return list.addresses.length > 0 ? mapped : 'None';
      return list.addresses.length > 0 ? `!(${mapped})` : 'All';
    };

    for (const whitelist of [true, false]) {
      for (const s of samples) {
        const list = makeAddrList([s], whitelist);
        expect(AddressList.generateReservedListId(list)).toBe(refGen(list));
      }
      const allList = makeAddrList(samples, whitelist);
      expect(AddressList.generateReservedListId(allList)).toBe(refGen(allList));
      expect(AddressList.generateReservedListId(makeAddrList([], whitelist))).toBe(refGen(makeAddrList([], whitelist)));
    }
  });

  it('convertListIdToBech32 matches reference across wrappers, Mint, All, Total, mixed invalid, and unsupported prefixes', () => {
    const refConvertListIdToBech32 = (listId: string, prefix: string) => {
      const originalListId = listId;
      const convertFunction = getConvertFunctionFromPrefix(prefix);
      let startStr = '';
      let endStr = '';
      if (listId.startsWith('!')) {
        startStr += '!';
        listId = listId.slice(1);
      }
      if (listId.startsWith('(') && listId.endsWith(')')) {
        startStr += '(';
        endStr += ')';
        listId = listId.slice(1, -1);
      }
      if (listId.startsWith('AllWithout')) {
        listId = listId.slice(10);
        startStr += 'AllWithout';
      }
      if (listId.startsWith('AllWith')) {
        listId = listId.slice(7);
        startStr += 'AllWith';
      }
      const addresses = listId.split(':');
      const bech32Addresses = addresses.map((a) => convertFunction(a));
      if (!bech32Addresses.every((a) => isAddressValid(a))) return originalListId;
      return `${startStr}${bech32Addresses.join(':')}${endStr}`;
    };

    const evm1 = makeDetEvm(10);
    const evm2 = makeDetEvm(11);
    const bb1 = makeDetBech32(12);
    const cases = [
      'All',
      'None',
      'Mint',
      'Total',
      '!All',
      '!Mint',
      `!(${evm1}:${evm2}:Mint)`,
      `AllWithout${evm1}:${bb1}`,
      `AllWith${evm1}`,
      `!(${evm1}:All)`,
      `!(${evm1}:Total)`,
      `!(${evm1}:invalid:${evm2})`,
      `!AllWithout${evm1}:Mint`,
      'bb' + '0'.repeat(38)
    ];

    for (const c of cases) {
      expect(convertListIdToBech32(c, 'bb')).toBe(refConvertListIdToBech32(c, 'bb'));
    }

    // Unsupported prefix still throws identically
    expect(() => convertListIdToBech32(`All:${evm1}`, 'cosmos')).toThrow('Unsupported prefix: cosmos');
    expect(() => AddressList.getReservedAddressList(`invalid1:${bb1}:invalid2`)).toThrow('Invalid address list ID');
  });
});

// ============================================================================
// UintRange, UintRangeArray, TokenMetadata & Metadata Pruning Parity Tests
// ============================================================================

describe('UintRange, UintRangeArray, TokenMetadata & Metadata Pruning Parity', () => {
  it('UintRange.getOverlapDetails matches reference across 300 randomized + boundary cases for bigint, string, and number', () => {
    fc.assert(
      fc.property(boundaryRangeArb, boundaryRangeArb, (a, b) => {
        const [rem, ov] = a.getOverlapDetails(b);
        const [refRem, refOv] = refUintRangeGetOverlapDetails(a, b);
        expect(rem).toEqual(refRem);
        expect(ov).toEqual(refOv);

        // String NumberType parity
        const aStr = new UintRange<string>({ start: a.start.toString(), end: a.end.toString() });
        const bStr = new UintRange<string>({ start: b.start.toString(), end: b.end.toString() });
        const [remS, ovS] = aStr.getOverlapDetails(bStr);
        const [refRemS, refOvS] = refUintRangeGetOverlapDetails(aStr, bStr);
        expect(remS).toEqual(refRemS);
        expect(ovS).toEqual(refOvS);
        for (const r of remS) {
          expect(typeof r.start).toBe('string');
          expect(typeof r.end).toBe('string');
        }
        for (const r of ovS) {
          expect(typeof r.start).toBe('string');
          expect(typeof r.end).toBe('string');
        }
      }),
      { numRuns: 300 }
    );

    // Number NumberType parity on safe integers
    fc.assert(
      fc.property(smallRangeArb, smallRangeArb, (a, b) => {
        const aNum = new UintRange<number>({ start: Number(a.start), end: Number(a.end) });
        const bNum = new UintRange<number>({ start: Number(b.start), end: Number(b.end) });
        const [remN, ovN] = aNum.getOverlapDetails(bNum);
        const [refRemN, refOvN] = refUintRangeGetOverlapDetails(aNum, bNum);
        expect(remN).toEqual(refRemN);
        expect(ovN).toEqual(refOvN);
        for (const r of remN) expect(typeof r.start).toBe('number');
        for (const r of ovN) expect(typeof r.start).toBe('number');
      }),
      { numRuns: 100 }
    );
  });

  it('UintRangeArray.isFull matches clone().sortAndMerge() across empty, single, contiguous, and gapped ranges', () => {
    expect(UintRangeArray.From<bigint>([]).isFull()).toBe(false);
    expect(UintRangeArray.FullRanges().isFull()).toBe(true);
    expect(UintRangeArray.From([{ start: 0n, end: GO_MAX_UINT_64 }]).isFull()).toBe(false);
    expect(UintRangeArray.From([{ start: 1n, end: GO_MAX_UINT_64 - 1n }]).isFull()).toBe(false);
    expect(
      UintRangeArray.From([
        { start: 101n, end: GO_MAX_UINT_64 },
        { start: 1n, end: 100n }
      ]).isFull()
    ).toBe(true);
    expect(
      UintRangeArray.From([
        { start: 1n, end: 99n },
        { start: 101n, end: GO_MAX_UINT_64 }
      ]).isFull()
    ).toBe(false);
  });

  it('TokenMetadata.getFirstMatches matches O(N^2) reference across 150 randomized sets (bigint & string, unsorted index 0, immutability)', () => {
    const metaListArb = fc
      .array(fc.array(smallRangeArb, { minLength: 0, maxLength: 4 }), { minLength: 0, maxLength: 15 })
      .map((arr) =>
        arr.map(
          (ranges, idx) =>
            new TokenMetadata<bigint>({
              uri: `ipfs://m/${idx}`,
              customData: '',
              tokenIds: UintRangeArray.From(ranges)
            })
        )
      );

    fc.assert(
      fc.property(metaListArb, (list) => {
        const snap = list.map((m) => m.tokenIds.map((r) => ({ start: r.start, end: r.end })));
        const actual = TokenMetadata.getFirstMatches(list);
        const expected = refTokenMetadataGetFirstMatches(list);

        expect(actual.length).toBe(expected.length);
        for (let i = 0; i < actual.length; i++) {
          expect(actual[i].tokenIds).toEqual(expected[i].tokenIds);
          expect(list[i].tokenIds.map((r) => ({ start: r.start, end: r.end }))).toEqual(snap[i]);
        }

        // String NumberType parity
        const strList = list.map((m) => m.convert((v) => v.toString()));
        const actualStr = TokenMetadata.getFirstMatches(strList);
        const expectedStr = refTokenMetadataGetFirstMatches(strList);
        for (let i = 0; i < actualStr.length; i++) {
          expect(actualStr[i].tokenIds).toEqual(expectedStr[i].tokenIds);
          for (const r of actualStr[i].tokenIds) {
            expect(typeof r.start).toBe('string');
            expect(typeof r.end).toBe('string');
          }
        }
      }),
      { numRuns: 150 }
    );
  });

  it('BitBadgesCollection.pruneMetadataToFetch handles {id} placeholders, shared URIs, fetched metadata, and missing IDs', () => {
    const col = new BitBadgesCollection<bigint>({
      _docId: '1',
      collectionId: '1',
      createdBy: ADDR_POOL[0],
      manager: ADDR_POOL[0],
      createdBlock: 1n,
      createdTimestamp: 1n,
      validTokenIds: [{ start: 1n, end: 20n }],
      standards: [],
      customData: '',
      isArchived: false,
      mintEscrowAddress: ADDR_POOL[0],
      collectionMetadata: { uri: 'ipfs://col', customData: '', metadata: { name: 'Col', description: '', image: '' } },
      tokenMetadata: [
        { uri: 'ipfs://shared', customData: '', tokenIds: [{ start: 1n, end: 5n }] },
        {
          uri: 'ipfs://cached',
          fetchedUri: 'ipfs://cached',
          customData: '',
          tokenIds: [{ start: 6n, end: 10n }],
          metadata: { name: 'Cached', description: '', image: '' }
        },
        { uri: 'ipfs://dyn/{id}', customData: '', tokenIds: [{ start: 11n, end: 13n }] }
      ],
      collectionApprovals: [],
      collectionPermissions: {
        canDeleteCollection: [],
        canArchiveCollection: [],
        canUpdateStandards: [],
        canUpdateCustomData: [],
        canUpdateManager: [],
        canUpdateCollectionMetadata: [],
        canUpdateValidTokenIds: [],
        canUpdateTokenMetadata: [],
        canUpdateCollectionApprovals: [],
        canAddMoreAliasPaths: [],
        canAddMoreCosmosCoinWrapperPaths: []
      },
      defaultBalances: {
        balances: [],
        outgoingApprovals: [],
        incomingApprovals: [],
        autoApproveSelfInitiatedOutgoingTransfers: true,
        autoApproveSelfInitiatedIncomingTransfers: true,
        autoApproveAllIncomingTransfers: true,
        userPermissions: {
          canUpdateOutgoingApprovals: [],
          canUpdateIncomingApprovals: [],
          canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
          canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
          canUpdateAutoApproveAllIncomingTransfers: []
        }
      },
      updateHistory: [],
      cosmosCoinWrapperPaths: [],
      aliasPaths: [],
      invariants: {
        noCustomOwnershipTimes: false,
        maxSupplyPerId: 0n,
        noForcefulPostMintTransfers: false,
        disablePoolCreation: false,
        evmQueryChallenges: []
      },
      activity: [],
      owners: [],
      challengeTrackers: [],
      approvalTrackers: [],
      listings: [],
      claims: [],
      views: {}
    } as any);

    const pruned = col.pruneMetadataToFetch({ tokenIds: [{ start: 1n, end: 20n }] });
    expect(pruned.doNotFetchCollectionMetadata).toBe(true);
    expect(pruned.uris).toEqual(['ipfs://shared', 'ipfs://dyn/11', 'ipfs://dyn/12', 'ipfs://dyn/13']);
  });
});

// ============================================================================
// Overlaps, Permissions & Approvals Parity Tests
// ============================================================================

describe('Overlaps, Permissions & Approvals Parity', () => {
  it('universalRemoveOverlaps & universalPermissionDetailsOverlap match reference across 250 randomized 8D pairs', () => {
    fc.assert(
      fc.property(detailArb, detailArb, (handled, valueToCheck) => {
        const [rem, ov] = universalRemoveOverlaps(handled, valueToCheck);
        const [refRem, refOv] = refUniversalRemoveOverlaps(handled, valueToCheck);

        expect(universalPermissionDetailsOverlap(handled, valueToCheck)).toBe(refOv.length > 0);
        expect(rem.length).toBe(refRem.length);
        expect(ov.length).toBe(refOv.length);

        for (let i = 0; i < rem.length; i++) {
          expect(rem[i].timelineTime).toEqual(refRem[i].timelineTime);
          expect(rem[i].tokenId).toEqual(refRem[i].tokenId);
          expect(rem[i].transferTime).toEqual(refRem[i].transferTime);
          expect(rem[i].ownershipTime).toEqual(refRem[i].ownershipTime);
          expect(rem[i].toList.whitelist).toBe(refRem[i].toList.whitelist);
          expect(rem[i].toList.addresses).toEqual(refRem[i].toList.addresses);
          expect(rem[i].fromList.whitelist).toBe(refRem[i].fromList.whitelist);
          expect(rem[i].fromList.addresses).toEqual(refRem[i].fromList.addresses);
          expect(rem[i].initiatedByList.whitelist).toBe(refRem[i].initiatedByList.whitelist);
          expect(rem[i].initiatedByList.addresses).toEqual(refRem[i].initiatedByList.addresses);
          expect(rem[i].approvalIdList.whitelist).toBe(refRem[i].approvalIdList.whitelist);
          expect(rem[i].approvalIdList.addresses).toEqual(refRem[i].approvalIdList.addresses);
        }

        if (ov.length > 0) {
          expect(ov[0].timelineTime).toEqual(refOv[0].timelineTime);
          expect(ov[0].tokenId).toEqual(refOv[0].tokenId);
          expect(ov[0].transferTime).toEqual(refOv[0].transferTime);
          expect(ov[0].ownershipTime).toEqual(refOv[0].ownershipTime);
          expect(ov[0].toList.addresses).toEqual(refOv[0].toList.addresses);
          expect(ov[0].fromList.addresses).toEqual(refOv[0].fromList.addresses);
        }
      }),
      { numRuns: 250 }
    );
  });

  it('GetFirstMatchOnly does not mutate caller permissions array when handleAllPossibleCombinations=true', () => {
    const perms: UniversalPermission[] = [
      {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 5n }]),
        timelineTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: AddressList.AllAddresses(),
        permanentlyPermittedTimes: UintRangeArray.From([{ start: 1n, end: 10n }]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        usesTokenIds: true,
        usesTimelineTimes: false,
        usesTransferTimes: false,
        usesToList: false,
        usesFromList: false,
        usesInitiatedByList: false,
        usesOwnershipTimes: false,
        usesApprovalIdList: false,
        arbitraryValue: { tag: 'first' }
      }
    ];
    const res = GetFirstMatchOnly(perms, true, ActionPermissionUsedFlags);
    expect(perms).toHaveLength(1);
    expect(res.length).toBeGreaterThanOrEqual(1);
  });

  it('MergeUniversalPermissionDetails preserves exact semantics across cascading merges, arbitraryValue quirks, and identical 8-tuples', () => {
    const baseDetail = (overrides: Partial<UniversalPermissionDetails> = {}): UniversalPermissionDetails => ({
      tokenId: new UintRange({ start: 1n, end: 1n }),
      timelineTime: new UintRange({ start: 1n, end: 1n }),
      transferTime: new UintRange({ start: 1n, end: 1n }),
      ownershipTime: new UintRange({ start: 1n, end: 1n }),
      toList: AddressList.AllAddresses(),
      fromList: AddressList.AllAddresses(),
      initiatedByList: AddressList.AllAddresses(),
      approvalIdList: AddressList.AllAddresses(),
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([]),
      arbitraryValue: { a: 1n, b: new Uint8Array([1, 2, 3]) },
      ...overrides
    });

    // Identical 8-tuples must NOT merge (matches original addressSameCount !== 3)
    const dupRes = MergeUniversalPermissionDetails([baseDetail(), baseDetail()]);
    expect(dupRes).toHaveLength(2);

    // Cascading merge: tokenId merge unlocks timelineTime merge which unlocks toList merge
    const cascading = [
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), timelineTime: new UintRange({ start: 1n, end: 1n }), toList: makeAddrList([ADDR_POOL[0]], true) }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), timelineTime: new UintRange({ start: 1n, end: 1n }), toList: makeAddrList([ADDR_POOL[0]], true) }),
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 2n }), timelineTime: new UintRange({ start: 2n, end: 2n }), toList: makeAddrList([ADDR_POOL[0]], true) }),
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 2n }), timelineTime: new UintRange({ start: 1n, end: 2n }), toList: makeAddrList([ADDR_POOL[1]], true) })
    ];
    const cascMerged = MergeUniversalPermissionDetails(cascading);
    expect(cascMerged).toHaveLength(1);
    expect(cascMerged[0].tokenIds).toEqual([{ start: 1n, end: 2n }]);
    expect(cascMerged[0].timelineTimes).toEqual([{ start: 1n, end: 2n }]);
    expect(cascMerged[0].toList.addresses).toEqual([ADDR_POOL[0], ADDR_POOL[1]]);

    // arbitraryValue edge cases: undefined keys omitted, -0 vs +0 distinct, NaN === NaN, Uint8Array byte equality
    const undefKeyMerge = MergeUniversalPermissionDetails([
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), arbitraryValue: { a: 1n, extra: undefined } }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), arbitraryValue: { a: 1n } })
    ]);
    expect(undefKeyMerge).toHaveLength(1);

    const signedZeroNoMerge = MergeUniversalPermissionDetails([
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), arbitraryValue: { z: -0 } }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), arbitraryValue: { z: 0 } })
    ]);
    expect(signedZeroNoMerge).toHaveLength(2);

    const nanMerge = MergeUniversalPermissionDetails([
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), arbitraryValue: { n: Number.NaN } }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), arbitraryValue: { n: Number.NaN } })
    ]);
    expect(nanMerge).toHaveLength(1);

    // undefined vs empty UintRangeArray([]) on permanentlyPermittedTimes / permanentlyForbiddenTimes must NOT collide
    const undefVsEmptyPermitted = MergeUniversalPermissionDetails([
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), permanentlyPermittedTimes: undefined as any }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), permanentlyPermittedTimes: UintRangeArray.From([]) })
    ]);
    expect(undefVsEmptyPermitted).toHaveLength(2);

    const undefVsEmptyForbidden = MergeUniversalPermissionDetails([
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), permanentlyForbiddenTimes: undefined as any }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), permanentlyForbiddenTimes: UintRangeArray.From([]) })
    ]);
    expect(undefVsEmptyForbidden).toHaveLength(2);

    const bothUndefPermitted = MergeUniversalPermissionDetails([
      baseDetail({ tokenId: new UintRange({ start: 1n, end: 1n }), permanentlyPermittedTimes: undefined as any }),
      baseDetail({ tokenId: new UintRange({ start: 2n, end: 2n }), permanentlyPermittedTimes: undefined as any })
    ]);
    expect(bothUndefPermitted).toHaveLength(1);

    // Randomized 2D point coverage preservation test
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.bigInt({ min: 1n, max: 6n }),
            fc.bigInt({ min: 1n, max: 4n }),
            fc.constantFrom(ADDR_POOL[0], ADDR_POOL[1]),
            fc.constantFrom(0, 1)
          ),
          { minLength: 1, maxLength: 20 }
        ),
        (tuples) => {
          // Deduplicate tuples so input represents disjoint cells
          const seen = new Set<string>();
          const details: UniversalPermissionDetails[] = [];
          for (const [tok, tim, addr, tag] of tuples) {
            const k = `${tok}:${tim}:${addr}`;
            if (seen.has(k)) continue;
            seen.add(k);
            details.push(
              baseDetail({
                tokenId: new UintRange({ start: tok, end: tok }),
                timelineTime: new UintRange({ start: tim, end: tim }),
                toList: makeAddrList([addr], true),
                arbitraryValue: { tag }
              })
            );
          }

          const merged: MergedUniversalPermissionDetails[] = MergeUniversalPermissionDetails(details);
          // Every (tok, tim, addr) cell must have the exact same tag coverage before and after merge
          for (let tok = 1n; tok <= 6n; tok++) {
            for (let tim = 1n; tim <= 4n; tim++) {
              for (const addr of [ADDR_POOL[0], ADDR_POOL[1]]) {
                const origMatch = details.find(
                  (d) => d.tokenId.search(tok) && d.timelineTime.search(tim) && d.toList.checkAddress(addr)
                );
                const mergedMatches = merged.filter(
                  (m) => m.tokenIds.searchIfExists(tok) && m.timelineTimes.searchIfExists(tim) && m.toList.checkAddress(addr)
                );
                if (!origMatch) {
                  expect(mergedMatches).toHaveLength(0);
                } else {
                  expect(mergedMatches).toHaveLength(1);
                  expect(mergedMatches[0].arbitraryValue).toEqual(origMatch.arbitraryValue);
                }
              }
            }
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('getFirstMatchOnlyWithApprovalCriteria preserves exact tie-breaking order and merged criteria across randomized inputs', () => {
    const refInsertionSort = (arr: UniversalPermissionDetails[]) => {
      const returnArr: UniversalPermissionDetails[] = [];
      for (const handledItem of arr) {
        let idxToInsert = 0;
        while (idxToInsert < returnArr.length && handledItem.tokenId.start > returnArr[idxToInsert].tokenId.start) {
          idxToInsert++;
        }
        returnArr.push(null as any);
        returnArr.copyWithin(idxToInsert + 1, idxToInsert);
        returnArr[idxToInsert] = handledItem;
      }
      return returnArr;
    };

    // Equal tokenId.start ties with distinct transferTimes must preserve exact reverse-tie order
    const tiedPerms: UniversalPermission[] = [0, 1, 2, 3, 4].map((i) => ({
      tokenIds: UintRangeArray.From([{ start: 5n, end: 10n }]),
      timelineTimes: UintRangeArray.From([{ start: 1n, end: 1n }]),
      transferTimes: UintRangeArray.From([{ start: BigInt(i * 10 + 1), end: BigInt(i * 10 + 5) }]),
      ownershipTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
      toList: AddressList.AllAddresses(),
      fromList: AddressList.AllAddresses(),
      initiatedByList: AddressList.AllAddresses(),
      approvalIdList: AddressList.AllAddresses(),
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([]),
      usesTokenIds: true,
      usesTimelineTimes: false,
      usesTransferTimes: true,
      usesToList: true,
      usesFromList: true,
      usesInitiatedByList: true,
      usesOwnershipTimes: true,
      usesApprovalIdList: true,
      arbitraryValue: { isApproved: i % 2 === 0, approvalCriteria: { id: i } as any }
    }));

    const actual = getFirstMatchOnlyWithApprovalCriteria(tiedPerms);
    const expectedOrder = refInsertionSort(
      tiedPerms.map((p) => ({
        tokenId: p.tokenIds[0],
        timelineTime: new UintRange({ start: 1n, end: 1n }),
        transferTime: p.transferTimes[0],
        ownershipTime: p.ownershipTimes[0],
        toList: p.toList,
        fromList: p.fromList,
        initiatedByList: p.initiatedByList,
        approvalIdList: p.approvalIdList,
        permanentlyPermittedTimes: UintRangeArray.From([]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        arbitraryValue: { isApproved: p.arbitraryValue.isApproved, approvalCriteria: [p.arbitraryValue.approvalCriteria] }
      }))
    );

    expect(actual.map((x) => x.transferTime.start)).toEqual(expectedOrder.map((x) => x.transferTime.start));
    expect(actual.map((x) => x.arbitraryValue)).toEqual(expectedOrder.map((x) => x.arbitraryValue));
  });

  it('checkNotForbiddenForAllOverlaps preserves exact first-match error ordering and error string', () => {
    const perm1 = new CollectionApprovalPermissionWithDetails({
      fromListId: 'All',
      toListId: 'list-1',
      initiatedByListId: 'All',
      fromList: AddressList.AllAddresses(),
      toList: makeAddrList([ADDR_POOL[0]], true, 'list-1'),
      initiatedByList: AddressList.AllAddresses(),
      transferTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
      tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
      ownershipTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
      approvalId: 'All',
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([{ start: 500n, end: 600n }])
    });
    const perm2 = new CollectionApprovalPermissionWithDetails({
      fromListId: 'All',
      toListId: 'list-2',
      initiatedByListId: 'All',
      fromList: AddressList.AllAddresses(),
      toList: makeAddrList([ADDR_POOL[1]], true, 'list-2'),
      initiatedByList: AddressList.AllAddresses(),
      transferTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
      tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
      ownershipTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
      approvalId: 'All',
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([{ start: 500n, end: 600n }])
    });

    const details = [
      {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        toList: makeAddrList([ADDR_POOL[1]], true, 'chk-2'),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: AddressList.AllAddresses()
      },
      {
        tokenIds: UintRangeArray.From([{ start: 1n, end: 10n }]),
        ownershipTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        transferTimes: UintRangeArray.From([{ start: 1n, end: 100n }]),
        toList: makeAddrList([ADDR_POOL[0]], true, 'chk-1'),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: AddressList.AllAddresses()
      }
    ];

    // Outer loop is permissionDetails ([perm1, perm2]), so perm1 ('list-1') must be reported first even though details[0] matches perm2!
    const err = CollectionApprovalPermission.check(details, [perm1, perm2], 550n);
    expect(err).not.toBeNull();
    expect(err!.message).toContain('for the to lists list-1');

    // Outside forbidden time window -> null
    expect(CollectionApprovalPermission.check(details, [perm1, perm2], 499n)).toBeNull();
    expect(CollectionApprovalPermission.check(details, [perm1, perm2], 601n)).toBeNull();

    // TokenIdsActionPermission.check parity
    const tokPerm = new TokenIdsActionPermission({
      tokenIds: UintRangeArray.From([{ start: 1n, end: 5n }]),
      permanentlyPermittedTimes: UintRangeArray.From([]),
      permanentlyForbiddenTimes: UintRangeArray.From([{ start: 100n, end: 200n }])
    });
    const tokErr = TokenIdsActionPermission.check([{ tokenIds: UintRangeArray.From([{ start: 5n, end: 10n }]) }], [tokPerm], 150n);
    expect(tokErr).not.toBeNull();
    expect(tokErr!.message).toContain('for the token ids 1 to 5');
  });
});

// ============================================================================
// BalanceArray 2D Algebra Parity Tests
// ============================================================================

describe('BalanceArray 2D Algebra Parity', () => {
  const GRID_T = 12;
  const GRID_O = 10;

  const gridBalanceArb = fc
    .record({
      amount: fc.bigInt({ min: 0n, max: 15n }),
      t1: fc.bigInt({ min: 0n, max: BigInt(GRID_T - 1) }),
      t2: fc.bigInt({ min: 0n, max: BigInt(GRID_T - 1) }),
      o1: fc.bigInt({ min: 0n, max: BigInt(GRID_O - 1) }),
      o2: fc.bigInt({ min: 0n, max: BigInt(GRID_O - 1) })
    })
    .map(({ amount, t1, t2, o1, o2 }): iBalance<bigint> => ({
      amount,
      tokenIds: [{ start: t1 <= t2 ? t1 : t2, end: t1 <= t2 ? t2 : t1 }],
      ownershipTimes: [{ start: o1 <= o2 ? o1 : o2, end: o1 <= o2 ? o2 : o1 }]
    }));

  function evalGrid(bals: iBalance<bigint>[]): bigint[][] {
    const grid = Array.from({ length: GRID_T }, () => Array.from({ length: GRID_O }, () => 0n));
    for (const b of bals) {
      for (let t = 0; t < GRID_T; t++) {
        const hasT = b.tokenIds.some((r) => BigInt(r.start) <= BigInt(t) && BigInt(t) <= BigInt(r.end));
        if (!hasT) continue;
        for (let o = 0; o < GRID_O; o++) {
          const hasO = b.ownershipTimes.some((r) => BigInt(r.start) <= BigInt(o) && BigInt(o) <= BigInt(r.end));
          if (hasO) grid[t][o] += BigInt(b.amount);
        }
      }
    }
    return grid;
  }

  it('addBalances, subtractBalances (with/without allowUnderflow), sortAndMergeBalances, cleanBalances, areBalancesEqual, doBalancesExceedThreshold match exact 2D grid oracle across 200 randomized cases', () => {
    fc.assert(
      fc.property(
        fc.array(gridBalanceArb, { minLength: 0, maxLength: 10 }),
        fc.array(gridBalanceArb, { minLength: 0, maxLength: 10 }),
        (baseList, deltaList) => {
          const base = addBalances(baseList, []);
          const baseGrid = evalGrid(baseList);
          const deltaGrid = evalGrid(deltaList);

          // 1) addBalances
          const added = addBalances(deltaList, base);
          const addedGrid = evalGrid(added);
          for (let t = 0; t < GRID_T; t++) {
            for (let o = 0; o < GRID_O; o++) {
              expect(addedGrid[t][o]).toBe(baseGrid[t][o] + deltaGrid[t][o]);
            }
          }

          // Verify canonical sorted-by-amount & non-overlapping output
          for (let i = 1; i < added.length; i++) {
            expect(added[i - 1].amount <= added[i].amount).toBe(true);
          }

          // 2) subtractBalances with allowUnderflow=true (supports negative BigInts!)
          const subAllow = subtractBalances(deltaList, base, true);
          const subAllowGrid = evalGrid(subAllow);
          let hasUnderflow = false;
          for (let t = 0; t < GRID_T; t++) {
            for (let o = 0; o < GRID_O; o++) {
              const expected = baseGrid[t][o] - deltaGrid[t][o];
              if (expected < 0n) hasUnderflow = true;
              expect(subAllowGrid[t][o]).toBe(expected);
            }
          }

          // Reconciling negative slots via addBalances restores exact baseGrid
          const reconciled = addBalances(deltaList, subAllow);
          expect(evalGrid(reconciled)).toEqual(baseGrid);

          // 3) subtractBalances with allowUnderflow=false + doBalancesExceedThreshold
          expect(doBalancesExceedThreshold(deltaList, base)).toBe(hasUnderflow);
          if (hasUnderflow) {
            expect(() => subtractBalances(deltaList, base, false)).toThrow('Underflow when subtracting uint64s');
          } else {
            const subStrict = subtractBalances(deltaList, base, false);
            expect(evalGrid(subStrict)).toEqual(subAllowGrid);
            expect(areBalancesEqual(subStrict, subAllow, false)).toBe(true);
          }

          // 4) sortAndMergeBalances & cleanBalances
          const merged = sortAndMergeBalances([...baseList, ...deltaList]);
          expect(evalGrid(merged)).toEqual(addedGrid);
          expect(areBalancesEqual(merged, added, false)).toBe(true);
          expect(areBalancesEqual(cleanBalances(merged), added, false)).toBe(true);

          // 5) Cross-NumberType BalanceArray.equalBalances & subsetOf vs strict areBalancesEqual
          const addedStr = added.convert((v) => v.toString());
          expect(added.equalBalances(addedStr as unknown as BalanceArray<bigint>)).toBe(true);
          expect(added.subsetOf(addedStr as unknown as BalanceArray<bigint>)).toBe(true);
          if (added.length > 0) {
            expect(areBalancesEqual(added as any, addedStr as any, false)).toBe(false);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('handles sparse Y > 128 distinct time windows, GO_MAX_UINT_64 boundaries, explicit zero retention, exact error messages, and getMaxWrappableAmount zero slices', () => {
    // Sparse Y path (U > 128: 160 distinct time windows)
    const sparseDeltas: iBalance<bigint>[] = Array.from({ length: 160 }, (_, i) => ({
      amount: BigInt(1 + (i % 3)),
      tokenIds: [{ start: BigInt((i % 20) + 1), end: BigInt((i % 20) + 3) }],
      ownershipTimes: [{ start: BigInt(i * 10 + 1), end: BigInt(i * 10 + 15) }]
    }));
    const sparseRes = addBalances(sparseDeltas, []);
    // Spot-check points against direct sum
    for (let t = 1n; t <= 22n; t += 3n) {
      for (let o = 1n; o <= 1600n; o += 13n) {
        let direct = 0n;
        for (const d of sparseDeltas) {
          if (d.tokenIds[0].start <= t && t <= d.tokenIds[0].end && d.ownershipTimes[0].start <= o && o <= d.ownershipTimes[0].end) {
            direct += d.amount;
          }
        }
        expect(sparseRes.getBalanceForIdAndTime(t, o)).toBe(direct);
      }
    }

    // GO_MAX_UINT_64 + 0n boundary
    const maxBal = addBalances<bigint>(
      [
        { amount: 5n, tokenIds: [{ start: 0n, end: GO_MAX_UINT_64 }], ownershipTimes: [{ start: 0n, end: GO_MAX_UINT_64 }] },
        { amount: 3n, tokenIds: [{ start: GO_MAX_UINT_64, end: GO_MAX_UINT_64 }], ownershipTimes: [{ start: 0n, end: 0n }] }
      ],
      []
    );
    expect(maxBal.getBalanceForIdAndTime(GO_MAX_UINT_64, 0n)).toBe(8n);
    expect(maxBal.getBalanceForIdAndTime(GO_MAX_UINT_64, 1n)).toBe(5n);
    expect(maxBal.getBalanceForIdAndTime(0n, GO_MAX_UINT_64)).toBe(5n);

    // Explicit 0n in existingBalances: untouched zero slice retained, touched zero slice dropped
    const withZero = addBalances(
      [{ amount: 2n, tokenIds: [{ start: 1n, end: 3n }], ownershipTimes: [{ start: 1n, end: 10n }] }],
      [{ amount: 0n, tokenIds: [{ start: 1n, end: 6n }], ownershipTimes: [{ start: 1n, end: 10n }] }]
    );
    expect(withZero.find((b) => b.amount === 0n)?.tokenIds).toEqual([{ start: 4n, end: 6n }]);
    expect(withZero.find((b) => b.amount === 2n)?.tokenIds).toEqual([{ start: 1n, end: 3n }]);

    // Exact error messages
    expect(() => addBalances([{ amount: 1n, tokenIds: [], ownershipTimes: [{ start: 1n, end: 1n }] }], [])).toThrow('invalid idRanges');
    expect(() =>
      addBalances(
        [{ amount: '1' as any, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 1n }] }],
        [{ amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 1n }] }]
      )
    ).toThrow('mismatched types for uint64 addition');
    expect(() =>
      subtractBalances(
        [{ amount: '1' as any, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 1n }] }],
        [{ amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 1n }] }],
        false
      )
    ).toThrow('mismatched types for uint64 subtraction');
    expect(() =>
      addBalances([{ amount: -1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 1n }] }], [])
    ).toThrow('Negative inputs are not allowed for uint64 addition');

    // getMaxWrappableAmount relies on explicit 0n slices from getBalancesForIds
    expect(
      getMaxWrappableAmount(
        {
          conversion: {
            sideA: { amount: 10n },
            sideB: [{ amount: 2n, tokenIds: [{ start: 1n, end: 3n }], ownershipTimes: [{ start: 1n, end: 10n }] }]
          }
        },
        [{ amount: 10n, tokenIds: [{ start: 1n, end: 2n }], ownershipTimes: [{ start: 1n, end: 10n }] }]
      )
    ).toBe(0n);
  });

  it('normalizes intra-entry overlapping ranges in existingBalances and thresholdBalances without double-counting', () => {
    const existingWithOverlap: iBalance<bigint>[] = [
      {
        amount: 5n,
        tokenIds: [
          { start: 1n, end: 5n },
          { start: 3n, end: 8n }
        ],
        ownershipTimes: [
          { start: 1n, end: 6n },
          { start: 4n, end: 10n }
        ]
      }
    ];
    const spend7: iBalance<bigint>[] = [
      {
        amount: 7n,
        tokenIds: [{ start: 4n, end: 4n }],
        ownershipTimes: [{ start: 5n, end: 5n }]
      }
    ];
    const spend5: iBalance<bigint>[] = [
      {
        amount: 5n,
        tokenIds: [{ start: 4n, end: 4n }],
        ownershipTimes: [{ start: 5n, end: 5n }]
      }
    ];
    const add2: iBalance<bigint>[] = [
      {
        amount: 2n,
        tokenIds: [{ start: 4n, end: 4n }],
        ownershipTimes: [{ start: 5n, end: 5n }]
      }
    ];

    // Adding 2 to existing amount 5 at overlapped (4, 5) must yield 7 (not 12 or 22)
    const afterAdd = addBalances(add2, existingWithOverlap);
    expect(afterAdd.getBalanceForIdAndTime(4n, 5n)).toBe(7n);
    expect(afterAdd.getBalanceForIdAndTime(1n, 1n)).toBe(5n);

    // Spending 7 against existing amount 5 must underflow and exceed threshold
    expect(() => subtractBalances(spend7, existingWithOverlap, false)).toThrow('Underflow when subtracting uint64s');
    expect(doBalancesExceedThreshold(spend7, existingWithOverlap)).toBe(true);

    // Spending 5 against existing amount 5 must succeed and not exceed threshold
    expect(doBalancesExceedThreshold(spend5, existingWithOverlap)).toBe(false);
    const afterSpend5 = subtractBalances(spend5, existingWithOverlap, false);
    expect(afterSpend5.getBalanceForIdAndTime(4n, 5n)).toBe(0n);
    expect(afterSpend5.getBalanceForIdAndTime(3n, 5n)).toBe(5n);
  });

  it('safely handles null/undefined balance arrays and null/undefined range items', () => {
    const sampleBal: iBalance<bigint>[] = [
      { amount: 5n, tokenIds: [{ start: 1n, end: 2n }], ownershipTimes: [{ start: 1n, end: 10n }] }
    ];
    expect(areBalancesEqual(null as any, [] as any, false)).toBe(true);
    expect(areBalancesEqual([] as any, undefined as any, false)).toBe(true);
    expect(areBalancesEqual(null as any, undefined as any, true)).toBe(true);
    expect(areBalancesEqual(sampleBal, null as any, false)).toBe(false);
    expect(areBalancesEqual(undefined as any, sampleBal, false)).toBe(false);

    expect(doBalancesExceedThreshold(null as any, sampleBal)).toBe(false);
    expect(doBalancesExceedThreshold(undefined as any, null as any)).toBe(false);
    expect(doBalancesExceedThreshold(sampleBal, null as any)).toBe(true);
    expect(doBalancesExceedThreshold(sampleBal, undefined as any)).toBe(true);

    // Null/undefined range items inside tokenIds / ownershipTimes should be safely skipped
    const balWithNullRange: iBalance<bigint>[] = [
      {
        amount: 3n,
        tokenIds: [null as any, { start: 1n, end: 2n }, undefined as any],
        ownershipTimes: [undefined as any, { start: 1n, end: 5n }, null as any]
      }
    ];
    const cleanExpected: iBalance<bigint>[] = [
      { amount: 3n, tokenIds: [{ start: 1n, end: 2n }], ownershipTimes: [{ start: 1n, end: 5n }] }
    ];
    expect(areBalancesEqual(balWithNullRange, cleanExpected, false)).toBe(true);
    expect(doBalancesExceedThreshold(cleanExpected, balWithNullRange)).toBe(false);
    const summed = addBalances(balWithNullRange, []);
    expect(summed.getBalanceForIdAndTime(1n, 3n)).toBe(3n);
  });
});

// ============================================================================
// Transfers Parity Tests
// ============================================================================

describe('Transfers Parity', () => {
  it('getAllTokenIdsToBeTransferred matches reference across 150 randomized transfers (0/1/N recipients, contiguous/overlap/gapped, bigint & string)', () => {
    const transferArb = fc.record({
      numRecipients: fc.bigInt({ min: 0n, max: 15n }),
      incToken: fc.oneof(fc.constant(undefined), fc.constant(0n), fc.bigInt({ min: 1n, max: 8n })),
      incOwn: fc.oneof(fc.constant(undefined), fc.constant(0n), fc.constant(1n)),
      ranges: fc.array(smallRangeArb, { minLength: 1, maxLength: 3 })
    });

    fc.assert(
      fc.property(fc.array(transferArb, { minLength: 0, maxLength: 5 }), (specs) => {
        const transfers: iTransferWithIncrements<bigint>[] = specs.map((s) => ({
          from: 'Mint',
          toAddresses: [],
          toAddressesLength: s.numRecipients,
          incrementTokenIdsBy: s.incToken,
          incrementOwnershipTimesBy: s.incOwn,
          balances: [{ amount: 1n, tokenIds: s.ranges, ownershipTimes: [{ start: 1n, end: 10n }] }]
        }));

        const actual = getAllTokenIdsToBeTransferred(transfers);
        const expected = refGetAllTokenIdsToBeTransferred(transfers);
        expect(actual).toEqual(expected);

        // String NumberType parity
        const strTransfers: iTransferWithIncrements<string>[] = specs.map((s) => ({
          from: 'Mint',
          toAddresses: [],
          toAddressesLength: s.numRecipients.toString(),
          incrementTokenIdsBy: s.incToken !== undefined ? s.incToken.toString() : undefined,
          incrementOwnershipTimesBy: s.incOwn !== undefined ? s.incOwn.toString() : undefined,
          balances: [
            {
              amount: '1',
              tokenIds: s.ranges.map((r) => ({ start: r.start.toString(), end: r.end.toString() })),
              ownershipTimes: [{ start: '1', end: '10' }]
            }
          ]
        }));
        const actualStr = getAllTokenIdsToBeTransferred(strTransfers);
        const expectedStr = refGetAllTokenIdsToBeTransferred(strTransfers);
        expect(actualStr).toEqual(expectedStr);
        for (const r of actualStr) {
          expect(typeof r.start).toBe('string');
          expect(typeof r.end).toBe('string');
        }
      }),
      { numRuns: 150 }
    );
  });

  it('getAllBalancesToBeTransferred matches GO_MAX_UINT_64 complement formula and getBalancesAfterTransfers across randomized incremental transfers', () => {
    const refGetAllBalances = <T extends NumberType>(transfers: iTransferWithIncrements<T>[], blockTime: T) => {
      const allBalances = BalanceArray.From([
        { amount: GO_MAX_UINT_64, tokenIds: UintRangeArray.FullRanges(), ownershipTimes: UintRangeArray.FullRanges() }
      ]);
      const allBalancesCopy = allBalances.clone();
      const converted = transfers.map((t) => new TransferWithIncrements(t).convert(BigIntify));
      const rem = getBalancesAfterTransfers(allBalances, converted, BigIntify(blockTime), true);
      allBalancesCopy.subtractBalances(rem, true);
      return allBalancesCopy;
    };

    const transferArb = fc.record({
      numRecipients: fc.bigInt({ min: 1n, max: 12n }),
      incToken: fc.oneof(fc.constant(undefined), fc.constant(0n), fc.bigInt({ min: 1n, max: 5n })),
      incOwn: fc.oneof(fc.constant(undefined), fc.constant(0n), fc.bigInt({ min: 1n, max: 4n })),
      dur: fc.oneof(fc.constant(undefined), fc.constant(0n), fc.bigInt({ min: 1n, max: 5n })),
      amount: fc.bigInt({ min: 0n, max: 10n }),
      tStart: fc.bigInt({ min: 1n, max: 10n }),
      tLen: fc.bigInt({ min: 0n, max: 3n }),
      oStart: fc.bigInt({ min: 1n, max: 10n }),
      oLen: fc.bigInt({ min: 0n, max: 3n })
    });

    fc.assert(
      fc.property(fc.array(transferArb, { minLength: 0, maxLength: 4 }), fc.bigInt({ min: 10n, max: 50n }), (specs, blockTime) => {
        const transfers: iTransferWithIncrements<bigint>[] = specs.map((s) => ({
          from: 'Mint',
          toAddresses: [],
          toAddressesLength: s.numRecipients,
          incrementTokenIdsBy: s.incToken,
          incrementOwnershipTimesBy: s.incOwn,
          durationFromTimestamp: s.dur,
          balances: [
            {
              amount: s.amount,
              tokenIds: [{ start: s.tStart, end: s.tStart + s.tLen }],
              ownershipTimes: [{ start: s.oStart, end: s.oStart + s.oLen }]
            }
          ]
        }));

        const actual = getAllBalancesToBeTransferred(transfers, blockTime);
        const expected = refGetAllBalances(transfers, blockTime);
        expect(areBalancesEqual(actual, expected, false)).toBe(true);

        // Verify getBalancesAfterTransfers from a large supply equals supply - actual
        const supply = BalanceArray.From([
          { amount: 10000n, tokenIds: [{ start: 1n, end: 200n }], ownershipTimes: [{ start: 1n, end: 200n }] }
        ]);
        const after = getBalancesAfterTransfers(supply, transfers, blockTime, false);
        const expectedAfter = subtractBalances(actual, supply, false);
        expect(areBalancesEqual(after, expectedAfter, false)).toBe(true);
      }),
      { numRuns: 120 }
    );
  });

  it('getAllTokenIdsToBeTransferred skips empty tokenIds without throwing on negative incrementTokenIdsBy', () => {
    const result = getAllTokenIdsToBeTransferred<bigint>([
      {
        from: 'Mint',
        toAddresses: [],
        toAddressesLength: 1n,
        balances: [
          {
            amount: 1n,
            tokenIds: [
              { start: 3n, end: 4n },
              { start: 1n, end: 2n }
            ],
            ownershipTimes: [{ start: 1n, end: 10n }]
          }
        ]
      },
      {
        from: 'Mint',
        toAddresses: [],
        toAddressesLength: 5n,
        incrementTokenIdsBy: -1n,
        balances: [
          {
            amount: 1n,
            tokenIds: [],
            ownershipTimes: [{ start: 1n, end: 10n }]
          }
        ]
      }
    ]);
    expect(result).toEqual([{ start: 1n, end: 4n }]);
  });
});

// ============================================================================
// Transfer Digest Canonicalization Parity Tests
// ============================================================================

describe('Transfer Digest Canonicalization Parity', () => {
  type CR = { start: bigint; end: bigint };
  type CB = { amount: bigint; tokenIds: CR[]; ownershipTimes: CR[] };

  function refSortAndMerge(ranges: CR[]): CR[] {
    if (ranges.length === 0) return [];
    const sorted = ranges.map((r) => ({ start: r.start, end: r.end })).sort((a, b) => (a.start !== b.start ? (a.start < b.start ? -1 : 1) : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
    const merged: CR[] = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const last = merged[merged.length - 1];
      if (sorted[i].start <= last.end + 1n) {
        if (sorted[i].end > last.end) last.end = sorted[i].end;
      } else {
        merged.push(sorted[i]);
      }
    }
    return merged;
  }

  function refPreimage(from: string, to: string, balances: iBalance<bigint>[], scalingMultiplier = 1n): string {
    const cleaned = balances
      .filter((b) => b.amount > 0n && b.tokenIds.length > 0 && b.ownershipTimes.length > 0)
      .map(
        (b) =>
          new Balance<bigint>({
            amount: b.amount * scalingMultiplier,
            tokenIds: refSortAndMerge(b.tokenIds.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }))),
            ownershipTimes: refSortAndMerge(b.ownershipTimes.map((t) => ({ start: BigInt(t.start), end: BigInt(t.end) })))
          })
      );
    const reduced = addBalances<bigint>(cleaned, []);
    const byAmt = new Map<bigint, CB[]>();
    for (const b of reduced) {
      const norm: CB = {
        amount: b.amount,
        tokenIds: refSortAndMerge(b.tokenIds.map((r) => ({ start: r.start, end: r.end }))),
        ownershipTimes: refSortAndMerge(b.ownershipTimes.map((t) => ({ start: t.start, end: t.end })))
      };
      const g = byAmt.get(b.amount);
      if (g) g.push(norm);
      else byAmt.set(b.amount, [norm]);
    }
    const canonical: CB[] = [];
    for (const [amount, group] of byAmt.entries()) {
      const bSet = new Set<bigint>();
      for (const e of group) {
        for (const t of e.ownershipTimes) {
          bSet.add(t.start);
          bSet.add(t.end + 1n);
        }
      }
      const bounds = Array.from(bSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const slabsByX = new Map<string, { tokenIds: CR[]; ownershipTimes: CR[] }>();
      for (let i = 0; i + 1 < bounds.length; i++) {
        const yS = bounds[i];
        const yE = bounds[i + 1] - 1n;
        if (yS > yE) continue;
        const covered: CR[] = [];
        for (const e of group) {
          if (e.ownershipTimes.some((t) => t.start <= yS && t.end >= yE)) {
            for (const r of e.tokenIds) covered.push({ start: r.start, end: r.end });
          }
        }
        if (covered.length === 0) continue;
        const mx = refSortAndMerge(covered);
        const xk = mx.map((r) => `${r.start}-${r.end}`).join(',');
        const ex = slabsByX.get(xk);
        if (ex) ex.ownershipTimes.push({ start: yS, end: yE });
        else slabsByX.set(xk, { tokenIds: mx, ownershipTimes: [{ start: yS, end: yE }] });
      }
      for (const s of slabsByX.values()) {
        canonical.push({ amount, tokenIds: s.tokenIds, ownershipTimes: refSortAndMerge(s.ownershipTimes) });
      }
    }
    const cmpRanges = (a: CR[], b: CR[]) => {
      if (a.length !== b.length) return a.length < b.length ? -1 : 1;
      for (let i = 0; i < a.length; i++) {
        if (a[i].start !== b[i].start) return a[i].start < b[i].start ? -1 : 1;
        if (a[i].end !== b[i].end) return a[i].end < b[i].end ? -1 : 1;
      }
      return 0;
    };
    canonical.sort((a, b) =>
      a.amount !== b.amount ? (a.amount < b.amount ? -1 : 1) : cmpRanges(a.tokenIds, b.tokenIds) || cmpRanges(a.ownershipTimes, b.ownershipTimes)
    );

    const enc = new TextEncoder();
    const lp = (v: string) => `${enc.encode(v).length}:${v}`;
    let out = 'BitBadges Transfer Digest v1\n';
    out += lp(from) + lp(to) + lp(String(canonical.length));
    for (const b of canonical) {
      out += lp(b.amount.toString()) + lp(String(b.tokenIds.length));
      for (const r of b.tokenIds) out += lp(r.start.toString()) + lp(r.end.toString());
      out += lp(String(b.ownershipTimes.length));
      for (const t of b.ownershipTimes) out += lp(t.start.toString()) + lp(t.end.toString());
    }
    return out;
  }

  it('transferDigestPreimage and computeTransferDigest match brute-force reference byte-for-byte across 150 randomized multi-window balance sets', () => {
    const balArb = fc
      .record({
        amount: fc.bigInt({ min: 1n, max: 4n }),
        tokenIds: fc.array(smallRangeArb, { minLength: 1, maxLength: 3 }),
        ownershipTimes: fc.array(smallRangeArb, { minLength: 1, maxLength: 3 })
      })
      .map((r): iBalance<bigint> => r);

    fc.assert(
      fc.property(fc.array(balArb, { minLength: 1, maxLength: 12 }), fc.bigInt({ min: 1n, max: 5n }), (bals, mult) => {
        const pre = transferDigestPreimage('Mint', ADDR_POOL[0], bals, { scalingMultiplier: mult });
        const ref = refPreimage('Mint', ADDR_POOL[0], bals, mult);
        expect(pre).toBe(ref);

        // Permuted & split representations must hash to the exact same digest
        const reversed = bals.slice().reverse();
        expect(computeTransferDigest('Mint', ADDR_POOL[0], bals, { scalingMultiplier: mult })).toBe(
          computeTransferDigest('Mint', ADDR_POOL[0], reversed, { scalingMultiplier: mult })
        );
      }),
      { numRuns: 150 }
    );

    // GO_MAX_UINT_64 & 0n boundary digest parity
    const boundaryBals: iBalance<bigint>[] = [
      { amount: 1n, tokenIds: [{ start: 0n, end: 10n }], ownershipTimes: [{ start: 0n, end: GO_MAX_UINT_64 }] },
      { amount: 1n, tokenIds: [{ start: 11n, end: GO_MAX_UINT_64 }], ownershipTimes: [{ start: 0n, end: 5n }, { start: 6n, end: GO_MAX_UINT_64 }] }
    ];
    expect(transferDigestPreimage('Mint', ADDR_POOL[0], boundaryBals)).toBe(refPreimage('Mint', ADDR_POOL[0], boundaryBals));
  });
});
