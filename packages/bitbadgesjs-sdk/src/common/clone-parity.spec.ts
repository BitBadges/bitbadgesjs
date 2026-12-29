import type { JsonObject } from '@bufbuild/protobuf';
import { BigIntify, Numberify, NumberifyIfPossible, Stringify, type NumberType } from './string-numbers.js';
import { GO_MAX_UINT_64 } from './math.js';
import { UintRange, UintRangeArray } from '@/core/uintRanges.js';
import { Balance, BalanceArray } from '@/core/balances.js';
import { CosmosCoin } from '@/core/coin.js';
import { AddressList } from '@/core/addressLists.js';
import { Metadata } from '@/api-indexer/metadata/metadata.js';
import { CollectionMetadataDetails, TokenMetadataDetails } from '@/api-indexer/metadata/tokenMetadata.js';
import { ApprovalIdentifierDetails, CoinTransfer, CollectionMetadata, TokenMetadata } from '@/core/misc.js';
import {
  ApprovalAmounts,
  ApprovalCriteriaWithDetails,
  ApprovalInfoDetails,
  CollectionApprovalWithDetails,
  MaxNumTransfers,
  ResetTimeIntervals
} from '@/core/approvals.js';
import { CollectionPermissionsWithDetails, UserPermissionsWithDetails } from '@/core/permissions.js';
import { UserBalanceStoreWithDetails } from '@/core/userBalances.js';
import { AddressListDoc, BalanceDocWithDetails } from '@/api-indexer/docs-types/docs.js';
import { GetBalanceByAddressSuccessResponse } from '@/api-indexer/requests/collections.js';
import { BitBadgesCollection } from '@/api-indexer/BitBadgesCollection.js';

// Exact legacy reference clone: convertClassPropertiesToJsonDeep + new Constructor(deepCopied)
function legacyConvertValueToJsonDeep(value: any): any {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((v) => legacyConvertValueToJsonDeep(v));
  if (value instanceof Date) return new Date(value);
  if (typeof value.toJson === 'function') return legacyConvertClassPropertiesToJsonDeep(value);
  const out: Record<string, any> = {};
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      out[key] = legacyConvertValueToJsonDeep(value[key]);
    }
  }
  return out;
}

function legacyConvertClassPropertiesToJsonDeep(obj: any): JsonObject {
  const json: JsonObject = {};
  for (const prop in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, prop)) {
      const value = obj[prop];
      if (typeof value !== 'undefined' && typeof value !== 'function') {
        json[prop] = legacyConvertValueToJsonDeep(value);
      }
    }
  }
  return json;
}

function legacyClone<T extends object>(obj: T): T {
  const Constructor = obj.constructor as new (data?: any) => T;
  return new Constructor(legacyConvertClassPropertiesToJsonDeep(obj));
}

function legacyConvertNode<U extends NumberType>(obj: any, fn: (v: NumberType) => U): any {
  const numberFields: string[] = typeof obj.getNumberFieldNames === 'function' ? obj.getNumberFieldNames() : [];
  const json: any = {};
  for (const prop in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, prop)) continue;
    const value = obj[prop];
    const t = typeof value;
    if (t === 'undefined' || t === 'function') continue;
    if (numberFields.length > 0 && numberFields.includes(prop)) {
      if (t === 'bigint' || t === 'number' || t === 'string') {
        json[prop] = fn(value);
      } else if (Array.isArray(value)) {
        json[prop] = value.map((v) => fn(v));
      } else if (t === 'object' && value !== null) {
        const target: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
          target[k] = v !== undefined && v !== null ? fn(v as NumberType) : v;
        }
        json[prop] = target;
      }
    } else if (Array.isArray(value)) {
      json[prop] = value.map((item) =>
        typeof item === 'object' && item !== null ? (item instanceof Date ? new Date(item) : legacyConvertNode(item, fn)) : item
      );
    } else if (t === 'object' && value !== null) {
      json[prop] = value instanceof Date ? new Date(value) : legacyConvertNode(value, fn);
    } else {
      json[prop] = value;
    }
  }
  return json;
}

function legacyConvert<T extends object, U extends NumberType>(obj: T, fn: (v: NumberType) => U): any {
  const Constructor = obj.constructor as new (data?: any) => any;
  return new Constructor(legacyConvertNode(obj, fn));
}

function assertCloneParity<T extends { clone(): T; toJson(): JsonObject; equals(other: any, normalize?: boolean): boolean }>(
  instance: T,
  Ctor: Function
) {
  const actual = instance.clone();
  const expected = legacyClone(instance);

  expect(actual).not.toBe(instance);
  expect(actual).toBeInstanceOf(Ctor);
  expect(actual.constructor).toBe(instance.constructor);
  expect(actual.toJson()).toEqual(expected.toJson());
  expect(actual.equals(expected, false)).toBe(true);
  expect(actual.equals(expected, true)).toBe(true);
  expect(actual.equals(instance, false)).toBe(expected.equals(instance, false));
  return actual;
}

function assertConvertParity<T extends { convert<U extends NumberType>(fn: (v: NumberType) => U): any }>(
  instance: T,
  Ctor: Function,
  converters: Array<(v: NumberType) => any> = [BigIntify, Stringify, NumberifyIfPossible]
) {
  for (const fn of converters) {
    const actual = instance.convert(fn);
    const expected = legacyConvert(instance, fn);
    expect(actual).not.toBe(instance);
    expect(actual).toBeInstanceOf(Ctor);
    expect(actual.constructor).toBe(instance.constructor);
    expect(actual.toJson()).toEqual(expected.toJson());
    expect(actual.equals(expected, false)).toBe(true);
    expect(actual.equals(expected, true)).toBe(true);
  }
}

function makeRichCollection<T extends bigint | string>(sample: T): BitBadgesCollection<T> {
  const isBig = typeof sample === 'bigint';
  const num = (v: bigint): T => (isBig ? (v as T) : (v.toString() as T));
  const maxU64 = num(GO_MAX_UINT_64);
  const one = num(1n);
  const zero = num(0n);

  return new BitBadgesCollection<T>({
    _docId: '42',
    _id: 'mongo-42',
    collectionId: '42',
    createdBy: 'bb1creator',
    manager: 'bb1manager',
    createdBlock: num(1000000n),
    createdTimestamp: num(1700000000000n),
    validTokenIds: [{ start: one, end: num(500n) }],
    standards: ['NFTMarketplace', 'CustomStd'],
    verifiedStandards: ['NFTMarketplace'],
    customData: 'custom-data',
    isArchived: false,
    mintEscrowAddress: 'bb1escrow',
    collectionMetadata: {
      uri: 'ipfs://col',
      fetchedUri: 'ipfs://col',
      customData: 'meta-cd',
      toUploadToIpfs: false,
      metadata: {
        name: 'Rich Collection',
        description: 'Parity test fixture',
        image: 'ipfs://colimg',
        tags: ['tagA', 'tagB'],
        socials: { twitter: '@bitbadges' },
        attributes: [{ type: 'string', name: 'Tier', value: 'Gold' }],
        additionalInfo: [{ name: 'Docs', image: 'ipfs://d', description: 'Docs', url: 'https://docs.bitbadges.io' }],
        fetchedAt: num(1700000000000n),
        fetchedAtBlock: num(5000000n),
        _isUpdating: false
      }
    },
    tokenMetadata: [
      {
        uri: 'ipfs://tok1',
        fetchedUri: 'ipfs://tok1',
        customData: '',
        tokenIds: [{ start: one, end: num(100n) }],
        metadata: {
          name: 'Token Batch 1',
          description: 'Desc',
          image: 'ipfs://img1',
          tags: ['rare'],
          socials: { discord: 'bb' },
          fetchedAt: num(1700000000000n),
          fetchedAtBlock: num(5000001n)
        }
      },
      {
        uri: 'ipfs://tok2',
        customData: 'no-meta',
        tokenIds: [{ start: num(101n), end: num(200n) }]
      }
    ],
    collectionApprovals: [
      {
        toListId: 'All',
        fromListId: 'Mint',
        initiatedByListId: 'All',
        toList: { listId: 'All', addresses: [], whitelist: false, uri: '', customData: '' },
        fromList: { listId: 'Mint', addresses: ['Mint'], whitelist: true, uri: '', customData: '' },
        initiatedByList: { listId: 'All', addresses: [], whitelist: false, uri: '', customData: '' },
        transferTimes: [{ start: one, end: maxU64 }],
        tokenIds: [{ start: one, end: num(100n) }],
        ownershipTimes: [{ start: one, end: maxU64 }],
        approvalId: 'mint-approval',
        uri: 'ipfs://app',
        customData: '',
        version: zero,
        details: { name: 'Public Mint', description: 'Mint tokens', image: 'ipfs://appimg' },
        approvalCriteria: {
          requireToEqualsInitiatedBy: true,
          coinTransfers: [
            {
              to: 'bb1creator',
              coins: [{ amount: num(1000000n), denom: 'ubadge' }],
              overrideFromWithApproverAddress: false,
              overrideToWithInitiator: false
            }
          ],
          approvalAmounts: {
            overallApprovalAmount: num(1000n),
            perFromAddressApprovalAmount: zero,
            perToAddressApprovalAmount: num(5n),
            perInitiatedByAddressApprovalAmount: num(5n),
            amountTrackerId: 'amt-1',
            resetTimeIntervals: { startTime: zero, intervalLength: zero }
          },
          maxNumTransfers: {
            overallMaxNumTransfers: num(100n),
            perFromAddressMaxNumTransfers: zero,
            perToAddressMaxNumTransfers: num(2n),
            perInitiatedByAddressMaxNumTransfers: num(2n),
            amountTrackerId: 'cnt-1',
            resetTimeIntervals: { startTime: num(100n), intervalLength: num(3600n) }
          }
        }
      }
    ],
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
      balances: [
        {
          amount: num(1n),
          tokenIds: [{ start: one, end: num(10n) }],
          ownershipTimes: [{ start: one, end: maxU64 }]
        }
      ],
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
      maxSupplyPerId: num(1000n),
      noForcefulPostMintTransfers: true,
      disablePoolCreation: false,
      evmQueryChallenges: []
    },
    activity: [],
    owners: [
      {
        _docId: '42:bb1owner0',
        collectionId: '42',
        bitbadgesAddress: 'bb1owner0',
        updateHistory: [],
        balances: [
          {
            amount: num(5n),
            tokenIds: [
              { start: one, end: num(3n) },
              { start: num(10n), end: num(12n) }
            ],
            ownershipTimes: [{ start: one, end: maxU64 }]
          }
        ],
        incomingApprovals: [],
        outgoingApprovals: [],
        userPermissions: {
          canUpdateOutgoingApprovals: [],
          canUpdateIncomingApprovals: [],
          canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
          canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
          canUpdateAutoApproveAllIncomingTransfers: []
        },
        autoApproveSelfInitiatedIncomingTransfers: true,
        autoApproveSelfInitiatedOutgoingTransfers: true,
        autoApproveAllIncomingTransfers: true,
        tags: ['vip']
      }
    ],
    challengeTrackers: [],
    approvalTrackers: [],
    listings: [],
    claims: [],
    nsfw: { tokenIds: [{ start: num(99n), end: num(99n) }], reason: 'test' },
    reported: { tokenIds: [{ start: num(98n), end: num(98n) }], reason: 'test-report' },
    views: {
      owners: { ids: ['42:bb1owner0'], type: 'owners', pagination: { bookmark: 'b1', hasMore: true } }
    },
    standardsConformance: {
      NFTMarketplace: { conforms: true, warnings: ['note'] }
    },
    standardsInfo: {
      'Spendable Credit': { status: 'active' }
    }
  } as any);
}

describe('fast-path .clone() and .convert() differential parity', () => {
  it('UintRange & UintRangeArray clone/convert parity and mutation isolation', () => {
    const r = new UintRange<bigint>({ start: 1n, end: GO_MAX_UINT_64 });
    const rc = assertCloneParity(r, UintRange);
    rc.start = 99n;
    expect(r.start).toBe(1n);

    const arr = UintRangeArray.From<string>([
      { start: '1', end: '10' },
      { start: '20', end: '18446744073709551615' }
    ]);
    const cloned = arr.clone();
    expect(cloned).toBeInstanceOf(UintRangeArray);
    expect(cloned).toHaveLength(2);
    expect(cloned[0]).toBeInstanceOf(UintRange);
    expect(cloned[0]).not.toBe(arr[0]);
    cloned[0].start = '999';
    expect(arr[0].start).toBe('1');

    const asNumOrStr = arr.convert(NumberifyIfPossible);
    expect(asNumOrStr).toBeInstanceOf(UintRangeArray);
    expect(asNumOrStr[0].start).toBe(1);
    expect(asNumOrStr[0].end).toBe(10);
    expect(asNumOrStr[1].start).toBe(20);
    expect(asNumOrStr[1].end).toBe('18446744073709551615');
  });

  it('Balance & BalanceArray clone/convert parity including mutated plain fields', () => {
    const b = new Balance<bigint>({
      amount: 10n,
      tokenIds: [{ start: 1n, end: 5n }],
      ownershipTimes: [{ start: 1n, end: GO_MAX_UINT_64 }]
    });
    const bc = assertCloneParity(b, Balance);
    expect(bc.tokenIds).toBeInstanceOf(UintRangeArray);
    expect(bc.ownershipTimes).toBeInstanceOf(UintRangeArray);
    bc.tokenIds[0].start = 999n;
    expect(b.tokenIds[0].start).toBe(1n);
    assertConvertParity(b, Balance);

    // Mutated plain array stuffed into Balance.tokenIds
    const mutated = new Balance<bigint>({
      amount: 7n,
      tokenIds: [{ start: 1n, end: 2n }],
      ownershipTimes: [{ start: 1n, end: 10n }]
    });
    (mutated as any).tokenIds = [{ start: 3n, end: 4n }];
    const mutClone = assertCloneParity(mutated, Balance);
    expect(mutClone.tokenIds).toBeInstanceOf(UintRangeArray);
    expect(mutClone.tokenIds[0]).toBeInstanceOf(UintRange);
    expect(mutClone.tokenIds[0].start).toBe(3n);

    // BalanceArray with plain object stuffed in
    const ba = BalanceArray.From<bigint>([b]);
    (ba as any)[1] = { amount: 2n, tokenIds: [{ start: 8n, end: 9n }], ownershipTimes: [{ start: 1n, end: 2n }] };
    const baClone = ba.clone();
    expect(baClone).toBeInstanceOf(BalanceArray);
    expect(baClone[0]).toBeInstanceOf(Balance);
    expect(baClone[1]).toBeInstanceOf(Balance);
    expect(baClone[1].tokenIds).toBeInstanceOf(UintRangeArray);
  });

  it('CosmosCoin clone/convert parity including undefined amount, keepOriginalObject, extra props', () => {
    const coin = new CosmosCoin<bigint>({ amount: 18446744073709551615n, denom: 'ubadge' });
    (coin as any).extraProp = 'ignored-by-ctor';
    const cloned = assertCloneParity(coin, CosmosCoin);
    expect((cloned as any).extraProp).toBeUndefined();
    assertConvertParity(coin, CosmosCoin);

    const inPlace = new CosmosCoin<string>({ amount: '42', denom: 'ubadge' });
    const sameRef = inPlace.convert(Numberify, { keepOriginalObject: true });
    expect(sameRef).toBe(inPlace);
    expect(sameRef.amount).toBe(42);

    const undefAmt = new CosmosCoin<any>({ amount: undefined, denom: 'ubadge' });
    assertConvertParity(undefAmt, CosmosCoin);
  });

  it('AddressList clone parity, mutation isolation, AND AddressListDoc subclass preservation', () => {
    const list = new AddressList({
      listId: 'list-1',
      addresses: ['bb1a', 'bb1b'],
      whitelist: true,
      uri: 'ipfs://l',
      customData: 'cd',
      createdBy: 'bb1creator'
    });
    const cloned = assertCloneParity(list, AddressList);
    cloned.addresses.push('bb1c');
    expect(list.addresses).toEqual(['bb1a', 'bb1b']);

    // Subclass AddressListDoc must preserve AddressListDoc prototype and fields
    const doc = new AddressListDoc<bigint>({
      _docId: 'doc-1',
      listId: 'list-1',
      addresses: ['bb1a'],
      whitelist: true,
      uri: '',
      customData: '',
      createdBy: 'bb1creator',
      managedBy: 'bb1manager',
      updateHistory: [],
      createdBlock: 100n,
      lastUpdated: 200n,
      nsfw: { reason: 'none' }
    });
    const docClone = assertCloneParity(doc, AddressListDoc);
    expect(docClone).toBeInstanceOf(AddressListDoc);
    expect(docClone).toBeInstanceOf(AddressList);
    expect(docClone._docId).toBe('doc-1');
    expect(docClone.createdBlock).toBe(100n);
    docClone.addresses.push('bb1z');
    expect(doc.addresses).toEqual(['bb1a']);
  });

  it('Metadata, TokenMetadata, CollectionMetadata, CoinTransfer, TokenMetadataDetails, CollectionMetadataDetails parity', () => {
    const meta = new Metadata<bigint>({
      name: 'Badge',
      description: 'Desc',
      image: 'ipfs://img',
      tags: ['a', 'b'],
      socials: { twitter: '@bb', empty: undefined as any },
      attributes: [{ type: 'trait', name: 'k', value: 'v' }],
      additionalInfo: [{ name: 'Doc', image: 'i', description: 'd', url: 'u' }],
      fetchedAt: 1700000000000n,
      fetchedAtBlock: 123n,
      _isUpdating: false
    });
    const metaClone = assertCloneParity(meta, Metadata);
    metaClone.tags!.push('c');
    metaClone.socials!.twitter = '@mut';
    metaClone.attributes![0].value = 'mut';
    metaClone.additionalInfo![0].name = 'mut';
    expect(meta.tags).toEqual(['a', 'b']);
    expect(meta.socials!.twitter).toBe('@bb');
    expect(meta.attributes![0].value).toBe('v');
    expect(meta.additionalInfo![0].name).toBe('Doc');
    assertConvertParity(meta, Metadata);

    const tm = new TokenMetadata<bigint>({ uri: 'ipfs://t', tokenIds: [{ start: 1n, end: 5n }], customData: 'c' });
    const tmClone = assertCloneParity(tm, TokenMetadata);
    tmClone.tokenIds[0].end = 99n;
    expect(tm.tokenIds[0].end).toBe(5n);

    const cm = new CollectionMetadata({ uri: 'ipfs://c', customData: 'd' });
    assertCloneParity(cm, CollectionMetadata);

    const ct = new CoinTransfer<bigint>({
      to: 'bb1dest',
      coins: [{ amount: 500n, denom: 'ubadge' }],
      overrideFromWithApproverAddress: true,
      overrideToWithInitiator: false
    });
    const ctClone = assertCloneParity(ct, CoinTransfer);
    expect(ctClone.coins[0]).toBeInstanceOf(CosmosCoin);
    ctClone.coins[0].amount = 1n;
    expect(ct.coins[0].amount).toBe(500n);

    const tmd = new TokenMetadataDetails<bigint>({
      tokenIds: [{ start: 1n, end: 10n }],
      metadata: meta,
      uri: 'ipfs://t',
      fetchedUri: 'ipfs://t',
      customData: ''
    });
    assertCloneParity(tmd, TokenMetadataDetails);
    assertConvertParity(tmd, TokenMetadataDetails);

    const cmd = new CollectionMetadataDetails<bigint>({
      metadata: meta,
      uri: 'ipfs://c',
      customData: ''
    });
    assertCloneParity(cmd, CollectionMetadataDetails);
    assertConvertParity(cmd, CollectionMetadataDetails);
  });

  it('ResetTimeIntervals, MaxNumTransfers, ApprovalAmounts preserve constructor zero-fill normalization on mutated/undefined fields', () => {
    const rti = new ResetTimeIntervals<bigint>({ startTime: 10n, intervalLength: 20n });
    assertCloneParity(rti, ResetTimeIntervals);
    assertConvertParity(rti, ResetTimeIntervals);

    // Mutate intervalLength to undefined — clone must normalize via constructor just like legacyClone
    (rti as any).intervalLength = undefined;
    assertCloneParity(rti, ResetTimeIntervals);

    const mnt = new MaxNumTransfers<bigint>({
      overallMaxNumTransfers: 10n,
      perFromAddressMaxNumTransfers: 0n,
      perToAddressMaxNumTransfers: 1n,
      perInitiatedByAddressMaxNumTransfers: 1n,
      amountTrackerId: 't1',
      resetTimeIntervals: { startTime: 0n, intervalLength: 0n }
    });
    assertCloneParity(mnt, MaxNumTransfers);
    assertConvertParity(mnt, MaxNumTransfers);
    (mnt as any).resetTimeIntervals = undefined;
    const mntClone = assertCloneParity(mnt, MaxNumTransfers);
    expect(mntClone.resetTimeIntervals).toBeInstanceOf(ResetTimeIntervals);
    expect(mntClone.resetTimeIntervals.startTime).toBe(0n);

    const aa = new ApprovalAmounts<bigint>({
      overallApprovalAmount: 100n,
      perFromAddressApprovalAmount: 0n,
      perToAddressApprovalAmount: 10n,
      perInitiatedByAddressApprovalAmount: 10n,
      amountTrackerId: 'a1',
      resetTimeIntervals: { startTime: 0n, intervalLength: 0n }
    });
    assertCloneParity(aa, ApprovalAmounts);
    (aa as any).resetTimeIntervals = undefined;
    assertCloneParity(aa, ApprovalAmounts);
  });

  it('ApprovalInfoDetails, ApprovalCriteriaWithDetails, CollectionApprovalWithDetails, Permissions, BalanceDocWithDetails (+ subclass) parity', () => {
    const col = makeRichCollection<bigint>(1n);

    const details = col.collectionApprovals[0].details!;
    assertCloneParity(details, ApprovalInfoDetails);
    assertConvertParity(details, ApprovalInfoDetails);

    const criteria = col.collectionApprovals[0].approvalCriteria!;
    assertCloneParity(criteria, ApprovalCriteriaWithDetails);
    assertConvertParity(criteria, ApprovalCriteriaWithDetails);

    const approval = col.collectionApprovals[0];
    const approvalClone = assertCloneParity(approval, CollectionApprovalWithDetails);
    expect(approvalClone.toList).toBeInstanceOf(AddressList);
    expect(approvalClone.tokenIds).toBeInstanceOf(UintRangeArray);
    expect(approvalClone.approvalCriteria).toBeInstanceOf(ApprovalCriteriaWithDetails);
    assertConvertParity(approval, CollectionApprovalWithDetails);

    // CollectionPermissionsWithDetails missing-field normalization
    const perms = col.collectionPermissions;
    assertCloneParity(perms, CollectionPermissionsWithDetails);
    assertConvertParity(perms, CollectionPermissionsWithDetails);
    (perms as any).canDeleteCollection = undefined;
    const permsClone = assertCloneParity(perms, CollectionPermissionsWithDetails);
    expect(permsClone.canDeleteCollection).toEqual([]);

    const userPerms = col.owners[0].userPermissions;
    assertCloneParity(userPerms, UserPermissionsWithDetails);
    assertConvertParity(userPerms, UserPermissionsWithDetails);

    const store = col.defaultBalances;
    assertCloneParity(store, UserBalanceStoreWithDetails);
    assertConvertParity(store, UserBalanceStoreWithDetails);

    const ownerDoc = col.owners[0];
    assertCloneParity(ownerDoc, BalanceDocWithDetails);
    assertConvertParity(ownerDoc, BalanceDocWithDetails);

    // Subclass GetBalanceByAddressSuccessResponse must preserve prototype
    const resp = new GetBalanceByAddressSuccessResponse<bigint>(ownerDoc.toJson() as any);
    const respClone = assertCloneParity(resp, GetBalanceByAddressSuccessResponse);
    expect(respClone).toBeInstanceOf(GetBalanceByAddressSuccessResponse);
    expect(respClone).toBeInstanceOf(BalanceDocWithDetails);
  });

  it('BitBadgesCollection clone & convert parity across bigint and string collections + deep mutation isolation', () => {
    const colBig = makeRichCollection<bigint>(1n);
    const colBigClone = assertCloneParity(colBig, BitBadgesCollection);

    // Deep nested instanceof checks
    expect(colBigClone.validTokenIds).toBeInstanceOf(UintRangeArray);
    expect(colBigClone.collectionMetadata).toBeInstanceOf(CollectionMetadataDetails);
    expect(colBigClone.collectionMetadata.metadata).toBeInstanceOf(Metadata);
    expect(colBigClone.tokenMetadata[0]).toBeInstanceOf(TokenMetadataDetails);
    expect(colBigClone.collectionApprovals[0]).toBeInstanceOf(CollectionApprovalWithDetails);
    expect(colBigClone.owners[0]).toBeInstanceOf(BalanceDocWithDetails);
    expect(colBigClone.owners[0].balances).toBeInstanceOf(BalanceArray);
    expect(colBigClone.nsfw!.tokenIds).toBeInstanceOf(UintRangeArray);
    expect(colBigClone.reported!.tokenIds).toBeInstanceOf(UintRangeArray);

    // Deep mutation isolation
    colBigClone.standards.push('MUTATED');
    colBigClone.verifiedStandards.push('MUTATED');
    colBigClone.owners[0].balances[0].amount = 999999n;
    colBigClone.owners[0].tags!.push('mutated-tag');
    colBigClone.collectionApprovals[0].fromList.addresses.push('bb1mut');
    colBigClone.views.owners!.ids.push('mutated-view');
    colBigClone.standardsConformance!.NFTMarketplace.conforms = false;
    colBigClone.nsfw!.tokenIds[0].start = 12345n;

    expect(colBig.standards).toEqual(['NFTMarketplace', 'CustomStd']);
    expect(colBig.verifiedStandards).toEqual(['NFTMarketplace']);
    expect(colBig.owners[0].balances[0].amount).toBe(5n);
    expect(colBig.owners[0].tags).toEqual(['vip']);
    expect(colBig.collectionApprovals[0].fromList.addresses).toEqual(['Mint']);
    expect(colBig.views.owners!.ids).toEqual(['42:bb1owner0']);
    expect(colBig.standardsConformance!.NFTMarketplace.conforms).toBe(true);
    expect(colBig.nsfw!.tokenIds[0].start).toBe(99n);

    // Convert parity from bigint -> bigint, string, NumberifyIfPossible
    assertConvertParity(colBig, BitBadgesCollection, [BigIntify, Stringify, NumberifyIfPossible]);

    // Convert parity from string -> bigint, string, NumberifyIfPossible
    const colStr = makeRichCollection<string>('1');
    assertCloneParity(colStr, BitBadgesCollection);
    assertConvertParity(colStr, BitBadgesCollection, [BigIntify, Stringify, NumberifyIfPossible]);

    // Mutated plain objects inside BitBadgesCollection still match legacyClone identically
    const mutatedCol = makeRichCollection<bigint>(1n);
    (mutatedCol as any).verifiedStandards = undefined;
    (mutatedCol.owners as any)[0] = mutatedCol.owners[0].toJson();
    (mutatedCol.collectionApprovals as any)[0] = mutatedCol.collectionApprovals[0].toJson();
    const mutColClone = assertCloneParity(mutatedCol, BitBadgesCollection);
    expect(mutColClone.verifiedStandards).toEqual([]);
    expect(mutColClone.owners[0]).toBeInstanceOf(BalanceDocWithDetails);
    expect(mutColClone.collectionApprovals[0]).toBeInstanceOf(CollectionApprovalWithDetails);
  });

  it('normalizes AddressListDoc subclass inside CollectionApprovalWithDetails on clone() and convert(Stringify) without leaking bigint fields', () => {
    const col = makeRichCollection<bigint>(1n);
    const approval = col.collectionApprovals[0];
    approval.toList = new AddressListDoc<bigint>({
      _docId: 'doc-to',
      listId: 'All',
      addresses: ['bb1a'],
      whitelist: true,
      uri: '',
      customData: '',
      createdBy: 'bb1creator',
      managedBy: 'bb1manager',
      updateHistory: [],
      createdBlock: 999n,
      lastUpdated: 1700000000000n
    });

    const cloned = assertCloneParity(approval, CollectionApprovalWithDetails);
    expect(cloned.toList.constructor).toBe(AddressList);
    expect((cloned.toList as any).createdBlock).toBeUndefined();

    const converted = approval.convert(Stringify);
    const legacyConverted = legacyConvert(approval, Stringify);
    expect(converted.toList.constructor).toBe(AddressList);
    expect((converted.toList as any).createdBlock).toBeUndefined();
    expect(converted.toJson()).toEqual(legacyConverted.toJson());
    expect(converted.equals(legacyConverted, false)).toBe(true);
    // Must serialize cleanly with native JSON.stringify (no leaked bigint fields!)
    expect(() => JSON.stringify(converted.toJson())).not.toThrow();
  });

  it('normalizes GetBalanceByAddressSuccessResponse subclass inside BitBadgesCollection.owners on clone() and convert(Stringify)', () => {
    const col = makeRichCollection<bigint>(1n);
    const respOwner = new GetBalanceByAddressSuccessResponse<bigint>(col.owners[0].toJson() as any);
    col.owners = [respOwner];

    const cloned = assertCloneParity(col, BitBadgesCollection);
    expect(cloned.owners[0].constructor).toBe(BalanceDocWithDetails);

    const converted = col.convert(Stringify);
    const legacyConverted = legacyConvert(col, Stringify);
    expect(converted.owners[0].constructor).toBe(BalanceDocWithDetails);
    expect(converted.toJson()).toEqual(legacyConverted.toJson());
    expect(converted.equals(legacyConverted, false)).toBe(true);
  });

  it('handles null fields in ResetTimeIntervals/ApprovalAmounts/MaxNumTransfers clone() and preserves parent zero inference in MaxNumTransfers.convert(Numberify)', () => {
    const rtiNull = new ResetTimeIntervals<bigint>({ startTime: 5n, intervalLength: 10n });
    (rtiNull as any).intervalLength = null;
    const rtiClone = assertCloneParity(rtiNull, ResetTimeIntervals);
    expect(rtiClone.intervalLength).toBe(0n);

    const aaNull = new ApprovalAmounts<bigint>({
      overallApprovalAmount: 100n,
      perFromAddressApprovalAmount: 0n,
      perToAddressApprovalAmount: 10n,
      perInitiatedByAddressApprovalAmount: 10n,
      amountTrackerId: 'a1',
      resetTimeIntervals: { startTime: 5n, intervalLength: 10n }
    });
    (aaNull.resetTimeIntervals as any).startTime = null;
    const aaClone = assertCloneParity(aaNull, ApprovalAmounts);
    expect(aaClone.resetTimeIntervals.startTime).toBe(0n);

    const mntNull = new MaxNumTransfers<bigint>({
      overallMaxNumTransfers: 10n,
      perFromAddressMaxNumTransfers: 0n,
      perToAddressMaxNumTransfers: 2n,
      perInitiatedByAddressMaxNumTransfers: 2n,
      amountTrackerId: 't1',
      resetTimeIntervals: { startTime: 5n, intervalLength: 10n }
    });
    (mntNull.resetTimeIntervals as any).intervalLength = null;
    const mntClone = assertCloneParity(mntNull, MaxNumTransfers);
    expect(mntClone.resetTimeIntervals.intervalLength).toBe(0n);

    // Parent zero type inference on convert(Numberify) when resetTimeIntervals fields are undefined
    const mntUndefRti = new MaxNumTransfers<bigint>({
      overallMaxNumTransfers: 10n,
      perFromAddressMaxNumTransfers: 0n,
      perToAddressMaxNumTransfers: 2n,
      perInitiatedByAddressMaxNumTransfers: 2n,
      amountTrackerId: 't2',
      resetTimeIntervals: { startTime: 0n, intervalLength: 0n }
    });
    (mntUndefRti.resetTimeIntervals as any).startTime = undefined;
    (mntUndefRti.resetTimeIntervals as any).intervalLength = undefined;
    const mntNum = mntUndefRti.convert(Numberify);
    const legacyMntNum = legacyConvert(mntUndefRti, Numberify);
    expect(mntNum.resetTimeIntervals.startTime).toBe(0);
    expect(typeof mntNum.resetTimeIntervals.startTime).toBe('number');
    expect(mntNum.resetTimeIntervals.intervalLength).toBe(0);
    expect(typeof mntNum.resetTimeIntervals.intervalLength).toBe('number');
    expect(mntNum.toJson()).toEqual(legacyMntNum.toJson());
    expect(mntNum.equals(legacyMntNum, false)).toBe(true);
  });

  it('hardens ApprovalCriteriaWithDetails.convert(Stringify) with mutated plain CoinTransfer.coins[0] and undefined/plain ApprovalAmounts.resetTimeIntervals', () => {
    const col = makeRichCollection<bigint>(1n);
    const criteria = col.collectionApprovals[0].approvalCriteria!;
    // Mutate CoinTransfer.coins[0] to a plain object
    (criteria.coinTransfers![0].coins as any)[0] = { amount: 777n, denom: 'ubadge' };
    // Mutate ApprovalAmounts.resetTimeIntervals to a plain object with undefined fields
    (criteria.approvalAmounts as any).resetTimeIntervals = { startTime: undefined, intervalLength: undefined };
    (criteria.approvalAmounts as any).perFromAddressApprovalAmount = undefined;

    const converted = criteria.convert(Stringify);
    const legacyConverted = legacyConvert(criteria, Stringify);
    expect(converted.coinTransfers![0].coins[0]).toBeInstanceOf(CosmosCoin);
    expect(converted.coinTransfers![0].coins[0].amount).toBe('777');
    expect(converted.approvalAmounts!.resetTimeIntervals.startTime).toBe('0');
    expect(converted.approvalAmounts!.resetTimeIntervals.intervalLength).toBe('0');
    expect(converted.approvalAmounts!.toJson()).toEqual(legacyConverted.approvalAmounts!.toJson());
    expect(converted.approvalAmounts!.equals(legacyConverted.approvalAmounts!, false)).toBe(true);
    expect(() => JSON.stringify(converted.toJson())).not.toThrow();
  });

  it('preserves null on CosmosCoin.convert({ keepOriginalObject: true }) and preserves custom ApprovalIdentifierDetails subclass on convert(BigIntify)', () => {
    const nullCoin = new CosmosCoin<any>({ amount: null, denom: 'ubadge' });
    const sameRef = nullCoin.convert(Stringify, { keepOriginalObject: true });
    expect(sameRef).toBe(nullCoin);
    expect(sameRef.amount).toBeNull();

    class CustomApprovalIdentifierDetails<T extends NumberType> extends ApprovalIdentifierDetails<T> {
      extraTag: string;
      constructor(data: any) {
        super(data);
        this.extraTag = data.extraTag;
      }
    }
    const custom = new CustomApprovalIdentifierDetails<bigint>({
      approvalId: 'a1',
      approvalLevel: 'collection',
      approverAddress: 'bb1a',
      version: 2n,
      extraTag: 'preserved'
    });
    const converted = custom.convert(BigIntify) as unknown as CustomApprovalIdentifierDetails<bigint>;
    expect(converted).toBeInstanceOf(CustomApprovalIdentifierDetails);
    expect(converted.constructor).toBe(CustomApprovalIdentifierDetails);
    expect(converted.extraTag).toBe('preserved');
    expect(converted.version).toBe(2n);
  });
});
