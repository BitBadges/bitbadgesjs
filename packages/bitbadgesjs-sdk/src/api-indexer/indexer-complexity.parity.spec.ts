import * as fc from 'fast-check';
import { BigIntify, Stringify, type NumberType } from '@/common/string-numbers.js';
import { GO_MAX_UINT_64, bigIntMin, safeAddKeepLeft } from '@/common/math.js';
import { TokenMetadata } from '@/core/misc.js';
import { UintRange, UintRangeArray } from '@/core/uintRanges.js';
import { BatchTokenDetails, BatchTokenDetailsArray, type iBatchTokenDetails } from '@/core/batch-utils.js';
import type { iUintRange } from '@/interfaces/types/core.js';
import { BitBadgesCollection } from './BitBadgesCollection.js';
import { getUrisForMetadataIds } from './metadata/metadataIds.js';
import { TokenMetadataDetails } from './metadata/tokenMetadata.js';
import { Metadata } from './metadata/metadata.js';
import {
  buildFirstMatchIntervalIndex,
  findFirstMatchSegment,
  findFirstMatchSegmentOrNext,
  subtractSortedBigIntIntervals
} from './viewUtils.js';

// ============================================================================
// Verbatim pre-optimization reference implementations for differential parity
// ============================================================================

function refGetUrisForMetadataIds<T extends NumberType>(metadataIds: T[], collectionUri: string, _tokenUris: TokenMetadata<T>[]): string[] {
  const uris: string[] = [];
  if (metadataIds.find((id) => id === (0n as unknown as T))) {
    uris.push(collectionUri);
  }

  const tokenMetadata = _tokenUris.map((x) => x.convert(BigIntify));
  let batchIdx = 1n;

  for (const tokenUri of tokenMetadata) {
    if (tokenUri.uri.includes('{id}')) {
      for (const tokenUintRange of tokenUri.tokenIds) {
        const start = batchIdx;
        const end = batchIdx + tokenUintRange.end - tokenUintRange.start;
        for (const metadataId of metadataIds.map((x) => BigInt(x))) {
          if (metadataId >= start && metadataId <= end) {
            uris.push(tokenUri.uri.replace('{id}', (metadataId - start + tokenUintRange.start).toString()));
          }
        }
        batchIdx += tokenUintRange.end - tokenUintRange.start + 1n;
      }
    } else {
      if (metadataIds.find((id) => id === (batchIdx as unknown as T))) {
        uris.push(tokenUri.uri);
      }
      batchIdx++;
    }
  }

  return uris;
}

function refPruneMetadataToFetch<T extends NumberType>(
  cachedCollection: BitBadgesCollection<T>,
  metadataFetchReq?: { doNotFetchCollectionMetadata?: boolean; uris?: string[]; tokenIds?: (NumberType | iUintRange<NumberType>)[] }
): { doNotFetchCollectionMetadata: boolean; uris: string[] } {
  const metadataToFetch = {
    doNotFetchCollectionMetadata: cachedCollection.getCollectionMetadata() !== undefined || metadataFetchReq?.doNotFetchCollectionMetadata || false,
    uris: [] as string[],
    tokenIds: [] as (NumberType | iUintRange<NumberType>)[]
  };

  if (!metadataFetchReq) {
    return { ...metadataToFetch, uris: metadataToFetch.uris ?? [] };
  }

  const tokenMetadata = cachedCollection.getTokenMetadata();

  if (metadataFetchReq.uris && metadataFetchReq.uris.length > 0) {
    for (const uri of metadataFetchReq.uris) {
      if (uri && !tokenMetadata.some((d) => d.fetchedUri === uri && d.metadata !== undefined)) {
        metadataToFetch.uris.push(uri);
      }
    }
  }

  if (metadataFetchReq.tokenIds && metadataFetchReq.tokenIds.length > 0) {
    const allTokenIdsInMetadata = UintRangeArray.From(tokenMetadata.flatMap((x) => x.tokenIds.convert(BigIntify))).sortAndMerge();
    const allTokenIdsNotInMetadata = allTokenIdsInMetadata.toInverted({ start: 1n, end: GO_MAX_UINT_64 });

    for (const tokenId of metadataFetchReq.tokenIds) {
      const tokenIdCastedAsUintRange = new UintRange(tokenId as iUintRange<NumberType>);
      const tokenIdCastedAsNumber = tokenId as NumberType;

      let tokenIdsLeft: UintRangeArray<bigint>;
      if (typeof tokenIdCastedAsNumber === 'object' && tokenIdCastedAsUintRange.start && tokenIdCastedAsUintRange.end) {
        tokenIdsLeft = UintRangeArray.From([tokenIdCastedAsUintRange.convert(BigIntify)]);
      } else {
        tokenIdsLeft = UintRangeArray.From([{ start: BigInt(tokenIdCastedAsNumber), end: BigInt(tokenIdCastedAsNumber) }]);
      }

      tokenIdsLeft.remove(allTokenIdsNotInMetadata);

      let infiniteLoopPreventer = 0;
      while (tokenIdsLeft.length > 0) {
        const currBadgeUintRange = tokenIdsLeft[0];
        if (infiniteLoopPreventer++ > 1000) throw new Error('Infinite loop detected');

        let handled = false;
        for (const metadataDetails of tokenMetadata) {
          if (metadataDetails.tokenIds.searchIfExists(currBadgeUintRange.start)) {
            handled = true;
            if (metadataDetails.metadata == undefined) {
              if (metadataDetails.uri.includes('{id}')) {
                metadataToFetch.uris.push(metadataDetails.uri.replace('{id}', currBadgeUintRange.start.toString()));
                tokenIdsLeft.remove({ start: currBadgeUintRange.start, end: currBadgeUintRange.start });
              } else {
                metadataToFetch.uris.push(metadataDetails.uri);
                tokenIdsLeft.remove(metadataDetails.tokenIds as unknown as iUintRange<bigint>[]);
              }
            } else {
              tokenIdsLeft.remove(metadataDetails.tokenIds as unknown as iUintRange<bigint>[]);
            }
            break;
          }
        }

        if (!handled) {
          throw new Error('Token ID not found in metadata');
        }
      }
    }
  }

  return { ...metadataToFetch, uris: metadataToFetch.uris ?? [] };
}

function refSetMetadataPropertyForSpecificIds<T extends NumberType>(
  metadataArr: TokenMetadataDetails<T>[],
  tokenIds: UintRange<T>[],
  key: string,
  value: unknown
): TokenMetadataDetails<T>[] {
  const toUploadToIpfsDetails: TokenMetadataDetails<T>[] = [];
  for (const tokenUintRange of tokenIds) {
    for (let id = tokenUintRange.start; id <= tokenUintRange.end; id = safeAddKeepLeft(id, 1)) {
      let newMetadata = {} as Metadata<T>;
      let uri = '';
      let customData = '';
      const uintRangeToUpdate = new UintRange<T>({ start: id, end: id });

      for (let i = 0; i < metadataArr.length; i++) {
        const val = metadataArr[i];
        if (!val || !val.metadata) continue;
        const [idx, found] = val.tokenIds.search(id);
        if (found) {
          const foundUintRange = val.tokenIds[Number(idx)];
          const endIdToUpdate = bigIntMin(foundUintRange.end, tokenUintRange.end);
          uintRangeToUpdate.end = endIdToUpdate;
          id = endIdToUpdate;
          newMetadata = new Metadata({ ...val.metadata, [key]: value });
          uri = val.uri;
          customData = val.customData;
          break;
        }
      }

      toUploadToIpfsDetails.push(
        new TokenMetadataDetails<T>({
          metadata: newMetadata,
          tokenIds: [uintRangeToUpdate],
          uri,
          customData,
          toUploadToIpfs: true
        })
      );
    }
  }
  return TokenMetadataDetails.batchUpdateTokenMetadata<T>(metadataArr, toUploadToIpfsDetails);
}

function refBatchAdd<T extends NumberType>(
  base: iBatchTokenDetails<T>[],
  other: iBatchTokenDetails<T>[] | iBatchTokenDetails<T>
): BatchTokenDetailsArray<T> {
  const otherArr = BatchTokenDetailsArray.From(Array.isArray(other) ? other : [other]);
  let arr = BatchTokenDetailsArray.From(base);
  for (const tokenIdObj of otherArr) {
    const tokenIdsToAdd = tokenIdObj.tokenIds;
    const existingIdx = arr.findIndex((x) => x.collectionId == tokenIdObj.collectionId);
    if (existingIdx != -1) {
      arr[existingIdx].tokenIds = UintRangeArray.From([...arr[existingIdx].tokenIds, ...tokenIdsToAdd]).sortAndMerge();
    } else {
      arr.push(
        new BatchTokenDetails({
          collectionId: tokenIdObj.collectionId,
          tokenIds: tokenIdsToAdd
        })
      );
    }
  }
  return BatchTokenDetailsArray.From(arr.filter((x) => x.tokenIds.length > 0));
}

function refBatchRemove<T extends NumberType>(
  base: iBatchTokenDetails<T>[],
  other: iBatchTokenDetails<T>[] | iBatchTokenDetails<T>
): BatchTokenDetailsArray<T> {
  const otherArr = BatchTokenDetailsArray.From(Array.isArray(other) ? other : [other]);
  let arr = BatchTokenDetailsArray.From(base);
  for (const tokenIdObj of otherArr) {
    const existingIdx = arr.findIndex((x) => x.collectionId == tokenIdObj.collectionId);
    if (existingIdx != -1) {
      arr[existingIdx].tokenIds.remove(tokenIdObj.tokenIds);
    }
  }
  return BatchTokenDetailsArray.From(arr.filter((x) => x.tokenIds.length > 0));
}

function refBatchIsSubsetOf<T extends NumberType>(
  base: iBatchTokenDetails<T>[],
  other: iBatchTokenDetails<T>[] | iBatchTokenDetails<T>
): boolean {
  const baseArr = BatchTokenDetailsArray.From(base);
  const otherArr = BatchTokenDetailsArray.From(Array.isArray(other) ? other : [other]);
  return baseArr.every((item) => {
    const match = otherArr.find((x) => x.collectionId === item.collectionId);
    if (!match) return false;
    const [remaining] = item.tokenIds.getOverlapDetails(match.tokenIds);
    return remaining.length == 0;
  });
}

function refBatchNoneIn<T extends NumberType>(
  base: iBatchTokenDetails<T>[],
  other: iBatchTokenDetails<T>[] | iBatchTokenDetails<T>
): boolean {
  const baseArr = BatchTokenDetailsArray.From(base);
  const otherArr = BatchTokenDetailsArray.From(Array.isArray(other) ? other : [other]);
  return baseArr.every((item) => {
    const match = otherArr.find((x) => x.collectionId === item.collectionId);
    if (!match) return true;
    return item.tokenIds.getOverlaps(match.tokenIds).length === 0;
  });
}

// ============================================================================
// Fixture helpers
// ============================================================================

function makeCollection<T extends NumberType>(
  overrides: Record<string, unknown>,
  sampleNum: T
): BitBadgesCollection<T> {
  const zero = typeof sampleNum === 'bigint' ? 0n : typeof sampleNum === 'string' ? '0' : 0;
  const one = typeof sampleNum === 'bigint' ? 1n : typeof sampleNum === 'string' ? '1' : 1;
  return new BitBadgesCollection<T>({
    _docId: '42',
    collectionId: '42',
    createdBy: 'bb1creator',
    manager: 'bb1creator',
    createdBlock: one,
    createdTimestamp: one,
    validTokenIds: [{ start: one, end: typeof sampleNum === 'bigint' ? GO_MAX_UINT_64 : typeof sampleNum === 'string' ? '1000' : 1000 }],
    standards: [],
    customData: '',
    isArchived: false,
    mintEscrowAddress: 'bb1creator',
    collectionMetadata: { uri: 'ipfs://col', customData: '', metadata: { name: 'Col', description: '', image: '' } },
    tokenMetadata: [],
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
      maxSupplyPerId: zero,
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
    views: {},
    ...overrides
  } as any);
}

function serializeTmd<T extends NumberType>(arr: TokenMetadataDetails<T>[]) {
  return arr.map((e) => ({
    uri: e.uri,
    fetchedUri: e.fetchedUri,
    customData: e.customData,
    toUploadToIpfs: e.toUploadToIpfs,
    metadata: e.metadata ? { ...e.metadata } : undefined,
    tokenIds: e.tokenIds.map((r) => [typeof r.start, String(r.start), typeof r.end, String(r.end)])
  }));
}

function serializeBatch<T extends NumberType>(arr: BatchTokenDetailsArray<T>) {
  return arr.map((e) => ({
    collectionId: e.collectionId,
    tokenIds: e.tokenIds.map((r) => [typeof r.start, String(r.start), typeof r.end, String(r.end)])
  }));
}

const smallRangeArb = fc
  .tuple(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 0, max: 12 }))
  .map(([s, d]) => ({ start: BigInt(s), end: BigInt(s + d) }));

// ============================================================================
// 1. getUrisForMetadataIds differential parity
// ============================================================================

describe('getUrisForMetadataIds parity', () => {
  it('matches reference across randomized mixed template/static entries, unsorted duplicates, and empty ranges', () => {
    const tokenUriArb = fc.record({
      isTemplate: fc.boolean(),
      tag: fc.integer({ min: 0, max: 20 }),
      ranges: fc.array(smallRangeArb, { minLength: 0, maxLength: 4 })
    });

    fc.assert(
      fc.property(
        fc.array(fc.bigInt({ min: 0n, max: 60n }), { minLength: 0, maxLength: 25 }),
        fc.array(tokenUriArb, { minLength: 0, maxLength: 10 }),
        (metadataIds, specs) => {
          const tokenUris = specs.map(
            (s, i) =>
              new TokenMetadata<bigint>({
                uri: s.isTemplate ? `ipfs://tpl-${i}-${s.tag}/{id}.json` : `ipfs://static-${i}-${s.tag}.json`,
                customData: '',
                tokenIds: s.ranges
              })
          );
          const beforeIds = metadataIds.slice();
          const actual = getUrisForMetadataIds(metadataIds, 'ipfs://collection', tokenUris);
          const expected = refGetUrisForMetadataIds(metadataIds, 'ipfs://collection', tokenUris);
          expect(actual).toEqual(expected);
          expect(metadataIds).toEqual(beforeIds);
        }
      ),
      { numRuns: 150 }
    );
  });

  it('preserves exact parity for string, number, bigint, 0n, duplicates, and GO_MAX_UINT_64', () => {
    const tokenUrisBig = [
      new TokenMetadata<bigint>({ uri: 'ipfs://static-1', customData: '', tokenIds: [{ start: 1n, end: 3n }] }),
      new TokenMetadata<bigint>({
        uri: 'ipfs://tpl/{id}.json',
        customData: '',
        tokenIds: [
          { start: 100n, end: 103n },
          { start: GO_MAX_UINT_64 - 2n, end: GO_MAX_UINT_64 }
        ]
      }),
      new TokenMetadata<bigint>({ uri: 'ipfs://static-last', customData: '', tokenIds: [{ start: 500n, end: 505n }] })
    ];

    // Unsorted with duplicates and 0n
    const idsBig = [0n, 7n, 2n, 9n, 5n, 2n, 1n, 6n, 999n];
    expect(getUrisForMetadataIds(idsBig, 'ipfs://col', tokenUrisBig)).toEqual(refGetUrisForMetadataIds(idsBig, 'ipfs://col', tokenUrisBig));

    // String & number NumberTypes
    const tokenUrisStr = tokenUrisBig.map((x) => x.convert(Stringify));
    const idsStr = ['0', '1', '5', '2', '9', '2'];
    expect(getUrisForMetadataIds(idsStr, 'ipfs://col', tokenUrisStr)).toEqual(refGetUrisForMetadataIds(idsStr, 'ipfs://col', tokenUrisStr));

    const tokenUrisNum = [
      new TokenMetadata<number>({ uri: 'ipfs://static-1', customData: '', tokenIds: [{ start: 1, end: 3 }] }),
      new TokenMetadata<number>({ uri: 'ipfs://tpl/{id}.json', customData: '', tokenIds: [{ start: 10, end: 15 }] })
    ];
    const idsNum = [0, 1, 5, 2, 7, 2];
    expect(getUrisForMetadataIds(idsNum, 'ipfs://col', tokenUrisNum)).toEqual(refGetUrisForMetadataIds(idsNum, 'ipfs://col', tokenUrisNum));

    // Empty inputs
    expect(getUrisForMetadataIds([], 'ipfs://col', tokenUrisBig)).toEqual([]);
    expect(getUrisForMetadataIds([1n, 2n], 'ipfs://col', [])).toEqual([]);
  });
});

// ============================================================================
// 2. pruneMetadataToFetch & prunePayload differential parity
// ============================================================================

describe('BitBadgesCollection pruneMetadataToFetch & prunePayload parity', () => {
  it('matches reference across randomized overlapping/disjoint tokenMetadata and mixed tokenId/range requests', () => {
    const entryArb = fc.record({
      isTemplate: fc.boolean(),
      hasMetadata: fc.boolean(),
      ranges: fc.array(smallRangeArb, { minLength: 1, maxLength: 3 })
    });
    const reqItemArb = fc.oneof(
      fc.bigInt({ min: 1n, max: 45n }),
      smallRangeArb
    );

    fc.assert(
      fc.property(
        fc.array(entryArb, { minLength: 0, maxLength: 8 }),
        fc.array(reqItemArb, { minLength: 0, maxLength: 12 }),
        fc.array(fc.constantFrom('ipfs://fetched-0', 'ipfs://missing-1', 'ipfs://fetched-2', ''), { minLength: 0, maxLength: 6 }),
        (entries, reqTokenIds, reqUris) => {
          const tokenMetadata = entries.map((e, i) => ({
            uri: e.isTemplate ? `ipfs://m-${i}/{id}.json` : `ipfs://m-${i}.json`,
            fetchedUri: e.hasMetadata ? `ipfs://fetched-${i}` : undefined,
            customData: '',
            tokenIds: e.ranges,
            metadata: e.hasMetadata ? { name: `M${i}`, description: '', image: '' } : undefined
          }));
          const col = makeCollection({ tokenMetadata }, 1n);
          const req = { uris: reqUris, tokenIds: reqTokenIds as any };
          expect(col.pruneMetadataToFetch(req)).toEqual(refPruneMetadataToFetch(col, req));
        }
      ),
      { numRuns: 150 }
    );
  });

  it('handles reverse overlaps, GO_MAX_UINT_64, string/number inputs, and error boundaries identically', () => {
    // Reverse overlap: entry 0 ([4..6], fetched) nested inside entry 1 ([1..10], unfetched static)
    const colOverlap = makeCollection(
      {
        tokenMetadata: [
          {
            uri: 'ipfs://inner.json',
            customData: '',
            tokenIds: [{ start: 4n, end: 6n }],
            metadata: { name: 'Inner', description: '', image: '' }
          },
          {
            uri: 'ipfs://outer.json',
            customData: '',
            tokenIds: [{ start: 1n, end: 10n }]
          },
          {
            uri: 'ipfs://max/{id}.json',
            customData: '',
            tokenIds: [{ start: GO_MAX_UINT_64 - 1n, end: GO_MAX_UINT_64 }]
          }
        ]
      },
      1n
    );

    const req = {
      tokenIds: [{ start: 1n, end: 10n }, { start: 4n, end: 10n }, GO_MAX_UINT_64, { start: GO_MAX_UINT_64 - 1n, end: GO_MAX_UINT_64 }] as any
    };
    expect(colOverlap.pruneMetadataToFetch(req)).toEqual(refPruneMetadataToFetch(colOverlap, req));

    // Number and string NumberType collections
    const colStr = makeCollection(
      {
        tokenMetadata: [
          { uri: 'ipfs://s/{id}', customData: '', tokenIds: [{ start: '1', end: '5' }] },
          { uri: 'ipfs://done', customData: '', tokenIds: [{ start: '6', end: '10' }], metadata: { name: 'Done', description: '', image: '' } }
        ]
      },
      '1'
    );
    const reqStr = { tokenIds: ['2', { start: '4', end: '8' }] as any };
    expect(colStr.pruneMetadataToFetch(reqStr)).toEqual(refPruneMetadataToFetch(colStr, reqStr));

    // Infinite loop preventer parity (>1000 {id} tokens in single range)
    const colHugeTemplate = makeCollection(
      {
        tokenMetadata: [{ uri: 'ipfs://t/{id}', customData: '', tokenIds: [{ start: 1n, end: 2000n }] }]
      },
      1n
    );
    expect(() => colHugeTemplate.pruneMetadataToFetch({ tokenIds: [{ start: 1n, end: 1005n }] })).toThrow('Infinite loop detected');

    // Token ID 0n outside [1n, GO_MAX_UINT_64] not in metadata throws identically
    expect(() => colOverlap.pruneMetadataToFetch({ tokenIds: [0n] })).toThrow('Token ID not found in metadata');
  });

  it('prunes challengeTrackers and approvalTrackers with collision-safe keys and non-aliasing outputs', () => {
    const col = makeCollection(
      {
        challengeTrackers: [
          {
            _docId: 'c1',
            collectionId: '42',
            approverAddress: 'bb1a|b',
            approvalLevel: 'collection',
            approvalId: 'a1',
            challengeTrackerId: 't1',
            usedLeafIndices: []
          },
          {
            _docId: 'c2',
            collectionId: '42',
            approverAddress: 'bb1x',
            approvalLevel: '',
            approvalId: 'a2',
            challengeTrackerId: 't2',
            usedLeafIndices: []
          }
        ],
        approvalTrackers: [
          {
            _docId: 'ap1',
            collectionId: '42',
            approverAddress: 'bb1a',
            approvalLevel: 'collection',
            approvalId: 'a1',
            amountTrackerId: 'at|1',
            approvedAddress: 'bb1u',
            trackerType: 'overall',
            amounts: [],
            numTransfers: 0n,
            lastUpdatedAt: 0n
          }
        ]
      },
      1n
    );

    const reqChallenges: any[] = [
      { collectionId: '42', approverAddress: 'bb1a|b', approvalLevel: 'collection', challengeTrackerId: 't1' }, // cached
      { collectionId: '42', approverAddress: 'b', approvalLevel: 'collection', challengeTrackerId: 't1|bb1a' }, // delimiter collision attempt!
      { collectionId: '42', approverAddress: 'bb1x', approvalLevel: undefined, challengeTrackerId: 't2' }, // undefined vs ''
      { collectionId: '42', approverAddress: 'bb1x', approvalLevel: '', challengeTrackerId: 't2' } // cached
    ];
    const reqApprovals: any[] = [
      { collectionId: '42', approverAddress: 'bb1a', amountTrackerId: 'at|1', approvedAddress: 'bb1u', trackerType: 'overall' }, // cached
      { collectionId: '42', approverAddress: '1|bb1a', amountTrackerId: 'at', approvedAddress: 'bb1u', trackerType: 'overall' } // collision attempt!
    ];

    const pruned = col.prunePayload({
      challengeTrackersToFetch: reqChallenges,
      approvalTrackersToFetch: reqApprovals
    });

    expect(pruned.challengeTrackersToFetch).toEqual([reqChallenges[1], reqChallenges[2]]);
    expect(pruned.approvalTrackersToFetch).toEqual([reqApprovals[1]]);

    // Empty cache returns a cloned (non-aliased) array
    const emptyCol = makeCollection({}, 1n);
    const prunedEmpty = emptyCol.prunePayload({
      challengeTrackersToFetch: reqChallenges,
      approvalTrackersToFetch: reqApprovals
    });
    expect(prunedEmpty.challengeTrackersToFetch).toEqual(reqChallenges);
    expect(prunedEmpty.challengeTrackersToFetch).not.toBe(reqChallenges);
    expect(prunedEmpty.approvalTrackersToFetch).toEqual(reqApprovals);
    expect(prunedEmpty.approvalTrackersToFetch).not.toBe(reqApprovals);

    // Empty request arrays also return fresh non-aliased arrays
    const emptyChallengeReq: any[] = [];
    const emptyApprovalReq: any[] = [];
    const prunedEmptyReqs = col.prunePayload({
      challengeTrackersToFetch: emptyChallengeReq,
      approvalTrackersToFetch: emptyApprovalReq
    });
    expect(prunedEmptyReqs.challengeTrackersToFetch).toEqual([]);
    expect(prunedEmptyReqs.challengeTrackersToFetch).not.toBe(emptyChallengeReq);
    expect(prunedEmptyReqs.approvalTrackersToFetch).toEqual([]);
    expect(prunedEmptyReqs.approvalTrackersToFetch).not.toBe(emptyApprovalReq);
  });
});

// ============================================================================
// 3. TokenMetadataDetails.setMetadataPropertyForSpecificIds differential parity
// ============================================================================

describe('TokenMetadataDetails.setMetadataPropertyForSpecificIds parity', () => {
  it('matches reference across randomized overlapping/disjoint canonical entries, undefined metadata, and gaps', () => {
    const entryArb = fc.record({
      hasMetadata: fc.boolean(),
      ranges: fc.array(smallRangeArb, { minLength: 0, maxLength: 3 })
    });

    fc.assert(
      fc.property(
        fc.array(entryArb, { minLength: 0, maxLength: 6 }),
        fc.array(smallRangeArb, { minLength: 0, maxLength: 4 }),
        (entries, updateRanges) => {
          const makeInput = () =>
            entries.map((e, i) => {
              const sorted = UintRangeArray.From(e.ranges).sortAndMerge();
              return new TokenMetadataDetails<bigint>({
                tokenIds: sorted,
                metadata: e.hasMetadata
                  ? new Metadata<bigint>({ name: `N${i}`, description: `D${i}`, image: `https://ex.com/${i}.png` })
                  : undefined,
                uri: `https://ex.com/${i}.json`,
                customData: `cd-${i}`
              });
            });

          const ranges = updateRanges.map((r) => new UintRange<bigint>(r));
          const actual = TokenMetadataDetails.setMetadataPropertyForSpecificIds(makeInput(), ranges, 'name', 'NewName');
          const expected = refSetMetadataPropertyForSpecificIds(makeInput(), ranges, 'name', 'NewName');
          expect(serializeTmd(actual)).toEqual(serializeTmd(expected));
        }
      ),
      { numRuns: 150 }
    );
  });

  it('handles reverse overlaps, non-canonical tokenIds fallback, string/number types, and GO_MAX_UINT_64 gaps', () => {
    // Reverse overlap: entry 0 ([5..10]) inside entry 1 ([1..15])
    const makeReverseOverlap = () => [
      new TokenMetadataDetails<bigint>({
        tokenIds: [{ start: 5n, end: 10n }],
        metadata: new Metadata<bigint>({ name: 'Inner', description: '', image: '' }),
        uri: 'ipfs://inner',
        customData: ''
      }),
      new TokenMetadataDetails<bigint>({
        tokenIds: [{ start: 1n, end: 15n }],
        metadata: new Metadata<bigint>({ name: 'Outer', description: '', image: '' }),
        uri: 'ipfs://outer',
        customData: ''
      })
    ];
    const rangeOverlap = [new UintRange<bigint>({ start: 1n, end: 15n })];
    expect(
      serializeTmd(TokenMetadataDetails.setMetadataPropertyForSpecificIds(makeReverseOverlap(), rangeOverlap, 'description', 'updated'))
    ).toEqual(
      serializeTmd(refSetMetadataPropertyForSpecificIds(makeReverseOverlap(), rangeOverlap, 'description', 'updated'))
    );

    // Non-canonical (unsorted/adjacent) tokenIds fallback parity
    const makeNonCanonical = () => [
      new TokenMetadataDetails<bigint>({
        tokenIds: [
          { start: 5n, end: 7n },
          { start: 1n, end: 4n }
        ],
        metadata: new Metadata<bigint>({ name: 'Unsorted', description: '', image: '' }),
        uri: 'ipfs://unsorted',
        customData: ''
      })
    ];
    expect(
      serializeTmd(
        TokenMetadataDetails.setMetadataPropertyForSpecificIds(makeNonCanonical(), [new UintRange({ start: 1n, end: 8n })], 'name', 'X')
      )
    ).toEqual(
      serializeTmd(refSetMetadataPropertyForSpecificIds(makeNonCanonical(), [new UintRange({ start: 1n, end: 8n })], 'name', 'X'))
    );

    // String & number NumberTypes
    const makeStr = () => [
      new TokenMetadataDetails<string>({
        tokenIds: [{ start: '2', end: '4' }],
        metadata: new Metadata<string>({ name: 'S', description: '', image: '' }),
        uri: 'ipfs://s',
        customData: ''
      })
    ];
    expect(
      serializeTmd(
        TokenMetadataDetails.setMetadataPropertyForSpecificIds(makeStr(), [new UintRange({ start: '1', end: '5' })], 'name', 'S2')
      )
    ).toEqual(
      serializeTmd(refSetMetadataPropertyForSpecificIds(makeStr(), [new UintRange({ start: '1', end: '5' })], 'name', 'S2'))
    );

    const makeNum = () => [
      new TokenMetadataDetails<number>({
        tokenIds: [{ start: 3, end: 6 }],
        metadata: new Metadata<number>({ name: 'N', description: '', image: '' }),
        uri: 'ipfs://n',
        customData: ''
      })
    ];
    expect(
      serializeTmd(
        TokenMetadataDetails.setMetadataPropertyForSpecificIds(makeNum(), [new UintRange({ start: 1, end: 10 })], 'name', 'N2')
      )
    ).toEqual(
      serializeTmd(refSetMetadataPropertyForSpecificIds(makeNum(), [new UintRange({ start: 1, end: 10 })], 'name', 'N2'))
    );

    // Huge gap up to GO_MAX_UINT_64 finishes instantaneously in O(1)
    const hugeGapRes = TokenMetadataDetails.setMetadataPropertyForSpecificIds<bigint>(
      [],
      [new UintRange({ start: 1n, end: GO_MAX_UINT_64 })],
      'name',
      'X'
    );
    expect(hugeGapRes).toHaveLength(1);
    expect(hugeGapRes[0].tokenIds[0].start).toBe(1n);
    expect(hugeGapRes[0].tokenIds[0].end).toBe(GO_MAX_UINT_64);
  });
});

// ============================================================================
// 4. BatchTokenDetails & BatchTokenDetailsArray differential parity
// ============================================================================

describe('BatchTokenDetails & BatchTokenDetailsArray parity', () => {
  const batchItemArb = fc.record({
    collectionId: fc.constantFrom('1', '2', '3', '4', '5'),
    tokenIds: fc.array(smallRangeArb, { minLength: 0, maxLength: 4 })
  });

  it('add/remove/isSubsetOf/noneIn match reference across randomized inputs with duplicates and empty ranges', () => {
    fc.assert(
      fc.property(
        fc.array(batchItemArb, { minLength: 0, maxLength: 8 }),
        fc.array(batchItemArb, { minLength: 0, maxLength: 8 }),
        (baseItems, otherItems) => {
          const otherSnapshot = JSON.stringify(otherItems, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));

          // add
          const added = BatchTokenDetailsArray.From<bigint>(baseItems);
          added.add(otherItems);
          expect(serializeBatch(added)).toEqual(serializeBatch(refBatchAdd(baseItems, otherItems)));

          // remove
          const removed = BatchTokenDetailsArray.From<bigint>(baseItems);
          removed.remove(otherItems);
          expect(serializeBatch(removed)).toEqual(serializeBatch(refBatchRemove(baseItems, otherItems)));

          // isSubsetOf
          const sub = BatchTokenDetailsArray.From<bigint>(baseItems);
          expect(sub.isSubsetOf(otherItems)).toBe(refBatchIsSubsetOf(baseItems, otherItems));

          // noneIn
          expect(sub.noneIn(otherItems)).toBe(refBatchNoneIn(baseItems, otherItems));

          // Immutability of `other`
          expect(JSON.stringify(otherItems, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v))).toBe(otherSnapshot);
        }
      ),
      { numRuns: 150 }
    );
  });

  it('handles self-add, self-remove, single-item args, immutability, string/number types, and GO_MAX_UINT_64', () => {
    const arr = BatchTokenDetailsArray.From<bigint>([
      { collectionId: '1', tokenIds: [{ start: 1n, end: 10n }] },
      { collectionId: '2', tokenIds: [{ start: GO_MAX_UINT_64 - 5n, end: GO_MAX_UINT_64 }] }
    ]);

    // Self-add & self-remove
    const selfAddCopy = BatchTokenDetailsArray.From<bigint>(arr);
    selfAddCopy.add(selfAddCopy);
    expect(serializeBatch(selfAddCopy)).toEqual(serializeBatch(refBatchAdd(arr, arr)));

    const selfRemoveCopy = BatchTokenDetailsArray.From<bigint>(arr);
    selfRemoveCopy.remove(selfRemoveCopy);
    expect(selfRemoveCopy.length).toBe(0);

    // Single-item (non-array) argument & non-aliasing
    const incoming: iBatchTokenDetails<bigint> = {
      collectionId: '3',
      tokenIds: [{ start: 5n, end: 9n }]
    };
    const arr2 = BatchTokenDetailsArray.From<bigint>(arr);
    arr2.add(incoming);
    incoming.tokenIds[0].start = 999n;
    expect(arr2[2].tokenIds[0].start).toBe(5n);

    // Single-element BatchTokenDetails methods
    const single = new BatchTokenDetails<string>({ collectionId: '7', tokenIds: [{ start: '10', end: '20' }] });
    expect(single.doesNotOverlap({ collectionId: '7', tokenIds: [{ start: '21', end: '30' }] })).toBe(true);
    expect(single.doesNotOverlap({ collectionId: '7', tokenIds: [{ start: '15', end: '30' }] })).toBe(false);
    expect(single.isSubsetOf([{ collectionId: '7', tokenIds: [{ start: '1', end: '50' }] }])).toBe(true);
    expect(single.noneIn([{ collectionId: '8', tokenIds: [{ start: '10', end: '20' }] }])).toBe(true);

    // Matching collectionId with undefined/null tokenIds preserves pre-optimization subset parity for empty tokenIds
    const emptySingle = new BatchTokenDetails<bigint>({ collectionId: '1', tokenIds: [] });
    expect(emptySingle.isSubsetOf({ collectionId: '1', tokenIds: undefined as any })).toBe(true);
    expect(emptySingle.isSubsetOf({ collectionId: '1', tokenIds: null as any })).toBe(true);
    const emptyArr = BatchTokenDetailsArray.From<bigint>([{ collectionId: '1', tokenIds: [] }]);
    expect(emptyArr.isSubsetOf({ collectionId: '1', tokenIds: undefined as any })).toBe(true);
    expect(emptyArr.isSubsetOf({ collectionId: '1', tokenIds: null as any })).toBe(true);
    expect(emptyArr.isSubsetOf({ collectionId: '2', tokenIds: undefined as any })).toBe(false);

    // Number type
    const arrNum = BatchTokenDetailsArray.From<number>([{ collectionId: '1', tokenIds: [{ start: 1, end: 5 }] }]);
    arrNum.add({ collectionId: '1', tokenIds: [{ start: 4, end: 8 }] });
    expect(arrNum[0].tokenIds.map((r) => [r.start, r.end])).toEqual([[1, 8]]);
  });
});

// ============================================================================
// 5. Internal interval-index unit tests (viewUtils)
// ============================================================================

describe('viewUtils first-match interval index', () => {
  it('resolves arbitrary overlapping intervals to exact first-match owner for every point', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(smallRangeArb, { minLength: 0, maxLength: 3 }), { minLength: 0, maxLength: 8 }),
        (itemRanges) => {
          const items = itemRanges.map((ranges, idx) => ({ idx, ranges }));
          const segments = buildFirstMatchIntervalIndex(items, (x) => x.ranges);

          // Segments must be strictly sorted and disjoint
          for (let i = 1; i < segments.length; i++) {
            expect(segments[i].start > segments[i - 1].end).toBe(true);
          }

          for (let p = 0n; p <= 45n; p++) {
            const found = findFirstMatchSegment(segments, p);
            const { segment, nextSegment } = findFirstMatchSegmentOrNext(segments, p);
            expect(segment).toBe(found);

            let expectedIdx = -1;
            for (let i = 0; i < items.length; i++) {
              if (items[i].ranges.some((r) => r.start <= p && p <= r.end)) {
                expectedIdx = i;
                break;
              }
            }

            if (expectedIdx === -1) {
              expect(found).toBeUndefined();
              if (nextSegment) {
                expect(nextSegment.start > p).toBe(true);
              }
            } else {
              expect(found?.itemIdx).toBe(expectedIdx);
            }
          }
        }
      ),
      { numRuns: 150 }
    );
  });

  it('subtractSortedBigIntIntervals handles GO_MAX_UINT_64 and empty inputs accurately', () => {
    const res = subtractSortedBigIntIntervals(
      [{ start: 1n, end: GO_MAX_UINT_64 }],
      0,
      [
        { start: 1n, end: 10n },
        { start: GO_MAX_UINT_64 - 5n, end: GO_MAX_UINT_64 }
      ]
    );
    expect(res).toEqual([{ start: 11n, end: GO_MAX_UINT_64 - 6n }]);
    expect(subtractSortedBigIntIntervals([{ start: 5n, end: 10n }], 0, [])).toEqual([{ start: 5n, end: 10n }]);

    // Defends against null/undefined/non-object range elements inside buildFirstMatchIntervalIndex
    const sparseSegments = buildFirstMatchIntervalIndex(
      [{ ranges: [null as any, undefined as any, 'bad' as any, { start: 3n, end: 7n }] }],
      (x) => x.ranges
    );
    expect(sparseSegments).toHaveLength(1);
    expect(findFirstMatchSegment(sparseSegments, 5n)?.itemIdx).toBe(0);
  });
});
