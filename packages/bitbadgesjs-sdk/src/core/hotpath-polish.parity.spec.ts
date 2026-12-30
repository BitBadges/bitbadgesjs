import type { JsonObject } from '@bufbuild/protobuf';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import { BigIntify, NumberifyIfPossible, Stringify, type NumberType } from '@/common/string-numbers.js';
import { AddressList } from './addressLists.js';
import {
  ApprovalAmounts,
  ApprovalInfoDetails,
  IncomingApprovalCriteriaWithDetails,
  MaxNumTransfers,
  OutgoingApprovalCriteriaWithDetails,
  ResetTimeIntervals,
  UserIncomingApproval,
  UserIncomingApprovalWithDetails,
  UserOutgoingApproval,
  UserOutgoingApprovalWithDetails
} from './approvals.js';
import { Balance, BalanceArray, sortBalancesByAmount, updateBalances } from './balances.js';
import {
  MergeUniversalPermissionDetails,
  universalRemoveOverlapFromValues,
  universalRemoveOverlapFromValuesRemainingOnly,
  universalRemoveOverlaps,
  type UniversalPermissionDetails
} from './overlaps.js';
import {
  CollectionApprovalPermission,
  CollectionApprovalPermissionWithDetails,
  UserIncomingApprovalPermissionWithDetails,
  UserOutgoingApprovalPermissionWithDetails,
  UserPermissions
} from './permissions.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { UserBalanceStore } from './userBalances.js';

// Deterministic PRNG (Mulberry32) for reproducible differential fuzzing
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Legacy reference clone/convert oracles matching BaseNumberTypeClass reflection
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
  const Ctor = obj.constructor as new (data?: any) => T;
  return new Ctor(legacyConvertClassPropertiesToJsonDeep(obj));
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
  const Ctor = obj.constructor as new (data?: any) => any;
  return new Ctor(legacyConvertNode(obj, fn));
}

describe('Hot-path polish functional parity', () => {
  describe('UintRange & UintRangeArray parity', () => {
    it('UintRange.toArray returns an independent cloned UintRangeArray', () => {
      const r = new UintRange<bigint>({ start: 5n, end: 15n });
      const arr = r.toArray();
      expect(arr).toBeInstanceOf(UintRangeArray);
      expect(arr).toHaveLength(1);
      expect(arr[0]).not.toBe(r);
      expect(arr[0]).toEqual(r);
      arr[0].end = 99n;
      expect(r.end).toBe(15n);
    });

    it('UintRangeArray.isFull matches clone().sortAndMerge() across edge cases', () => {
      const cases: Array<[Array<{ start: NumberType; end: NumberType }>, boolean]> = [
        [[], false],
        [[{ start: 1n, end: GO_MAX_UINT_64 }], true],
        [
          [
            { start: 1n, end: 100n },
            { start: 101n, end: GO_MAX_UINT_64 }
          ],
          true
        ],
        [
          [
            { start: 101n, end: GO_MAX_UINT_64 },
            { start: 1n, end: 100n }
          ],
          true
        ],
        [
          [
            { start: '500', end: String(GO_MAX_UINT_64) },
            { start: '1', end: '600' }
          ],
          true
        ],
        [
          [
            { start: 1n, end: 100n },
            { start: 102n, end: GO_MAX_UINT_64 }
          ],
          false
        ],
        [
          [
            { start: 2n, end: 100n },
            { start: 101n, end: GO_MAX_UINT_64 }
          ],
          false
        ],
        [
          [
            { start: 0n, end: 100n },
            { start: 101n, end: GO_MAX_UINT_64 }
          ],
          false
        ],
        [
          [
            { start: 1n, end: 10n },
            { start: 12n, end: 1n },
            { start: 3n, end: GO_MAX_UINT_64 }
          ],
          true
        ]
      ];

      for (const [raw, expected] of cases) {
        const arr = UintRangeArray.From(raw);
        expect(arr.isFull()).toBe(expected);
      }
    });

    it('UintRangeArray.sortAndMerge, getOverlaps, remove, invert match getOverlapDetails on 200 random pairs', () => {
      const rng = makeRng(0x5eed1234);
      const genRanges = (asString: boolean) => {
        const n = Math.floor(rng() * 14);
        const out: Array<{ start: any; end: any }> = [];
        for (let i = 0; i < n; i++) {
          const a = Math.floor(rng() * 60) + 1;
          const b = a + Math.floor(rng() * 12);
          out.push(asString ? { start: String(a), end: String(b) } : { start: BigInt(a), end: BigInt(b) });
        }
        return UintRangeArray.From(out);
      };

      for (let t = 0; t < 200; t++) {
        const asString = t % 2 === 0;
        const a = genRanges(asString);
        const b = genRanges(asString);

        // sortAndMerge parity (idempotent + sorted disjoint)
        const sm = a.clone().sortAndMerge();
        const sm2 = sm.clone().sortAndMerge();
        expect(sm2.map((r) => r.toJson())).toEqual(sm.map((r) => r.toJson()));
        for (let i = 1; i < sm.length; i++) {
          expect(BigInt(sm[i].start) > BigInt(sm[i - 1].end) + 1n).toBe(true);
        }

        // getOverlaps & remove parity vs getOverlapDetails
        const [expRem, expOv] = a.getOverlapDetails(b);
        expect(a.getOverlaps(b).map((r) => r.toJson())).toEqual(expOv.map((r) => r.toJson()));
        expect(a.clone().remove(b).map((r) => r.toJson())).toEqual(expRem.map((r) => r.toJson()));

        // invert parity
        const bounds = asString ? { start: '1', end: '80' } : { start: 1n, end: 80n };
        const [expInv] = UintRangeArray.From([bounds as any]).getOverlapDetails(a);
        expect(a.toInverted(bounds as any).map((r) => r.toJson())).toEqual(expInv.map((r) => r.toJson()));
      }
    });
  });

  describe('AddressList parity', () => {
    it('remove(string), remove(list), getOverlaps, getOverlapPair match getOverlapDetails on 250 randomized cases', () => {
      const rng = makeRng(0xabc9876);
      const pool = Array.from({ length: 16 }, (_, i) => `bb1addr${i}`);
      const genList = () => {
        const len = Math.floor(rng() * 12);
        const addrs: string[] = [];
        for (let i = 0; i < len; i++) {
          addrs.push(pool[Math.floor(rng() * pool.length)]);
        }
        return new AddressList({
          listId: '',
          addresses: addrs,
          whitelist: rng() < 0.5,
          uri: '',
          customData: '',
          createdBy: ''
        });
      };

      for (let t = 0; t < 250; t++) {
        const a = genList();
        const b = t % 17 === 0 ? a : genList();

        const [expRem, expOv] = AddressList.getOverlapDetails(a, b);
        const [pairRem, pairOv] = AddressList.getOverlapPair(a, b);
        const [pairSetRem, pairSetOv] = AddressList.getOverlapPair(a, b, new Set(b.addresses));

        expect(pairRem.toJson()).toEqual(expRem.toJson());
        expect(pairOv.toJson()).toEqual(expOv.toJson());
        expect(pairSetRem.toJson()).toEqual(expRem.toJson());
        expect(pairSetOv.toJson()).toEqual(expOv.toJson());

        expect(a.getOverlaps(b).toJson()).toEqual(expOv.toJson());
        expect(a.toRemoved(b).toJson()).toEqual(expRem.toJson());

        // Single-address string removal parity (including duplicates & order)
        const targetAddr = pool[Math.floor(rng() * pool.length)];
        const singleList = new AddressList({
          listId: '',
          addresses: [targetAddr],
          whitelist: true,
          uri: '',
          customData: '',
          createdBy: ''
        });
        const [expSingleRem] = AddressList.getOverlapDetails(a, singleList);
        expect(a.toRemoved(targetAddr).toJson()).toEqual(expSingleRem.toJson());

        // hasOverlap with prebuilt Set parity
        const expectedHas = !expOv.isEmpty();
        expect(AddressList.hasOverlap(a, b)).toBe(expectedHas);
        expect(AddressList.hasOverlap(a, b, new Set(b.addresses))).toBe(expectedHas);
      }
    });
  });

  describe('Balance & BalanceArray parity', () => {
    it('Balance.toArray returns an independent cloned BalanceArray', () => {
      const bal = new Balance<bigint>({
        amount: 42n,
        tokenIds: [{ start: 1n, end: 5n }],
        ownershipTimes: [{ start: 10n, end: 20n }]
      });
      const arr = bal.toArray();
      expect(arr).toBeInstanceOf(BalanceArray);
      expect(arr).toHaveLength(1);
      expect(arr[0]).not.toBe(bal);
      expect(arr[0].toJson()).toEqual(bal.toJson());
      arr[0].tokenIds[0].end = 99n;
      expect(bal.tokenIds[0].end).toBe(5n);
    });

    it('updateBalances and sortBalancesByAmount preserve exact semantics and do not mutate input balances in updateBalances', () => {
      const orig = BalanceArray.From<string>([
        { amount: '30', tokenIds: [{ start: '1', end: '10' }], ownershipTimes: [{ start: '1', end: '100' }] },
        { amount: '10', tokenIds: [{ start: '11', end: '20' }], ownershipTimes: [{ start: '1', end: '100' }] },
        { amount: '20', tokenIds: [{ start: '21', end: '30' }], ownershipTimes: [{ start: '1', end: '100' }] }
      ]);
      const snapshot = orig.map((b) => b.toJson());

      const updated = updateBalances<string>(
        { amount: '10', tokenIds: [{ start: '5', end: '12' }], ownershipTimes: [{ start: '1', end: '100' }] },
        orig
      );
      expect(orig.map((b) => b.toJson())).toEqual(snapshot);
      expect(updated.getBalanceForIdAndTime('4', '50')).toBe('30');
      expect(updated.getBalanceForIdAndTime('5', '50')).toBe('10');
      expect(updated.getBalanceForIdAndTime('12', '50')).toBe('10');
      expect(updated.getBalanceForIdAndTime('25', '50')).toBe('20');
      // Sorted ascending by amount
      for (let i = 1; i < updated.length; i++) {
        expect(BigInt(updated[i].amount) >= BigInt(updated[i - 1].amount)).toBe(true);
      }

      // Zero amount deletes without mutating input
      const zeroed = updateBalances<string>(
        { amount: '0', tokenIds: [{ start: '1', end: '10' }], ownershipTimes: [{ start: '1', end: '100' }] },
        orig
      );
      expect(orig.map((b) => b.toJson())).toEqual(snapshot);
      expect(zeroed.getBalanceForIdAndTime('5', '50')).toBe('0');
      expect(zeroed.getBalanceForIdAndTime('15', '50')).toBe('10');

      // sortBalancesByAmount parity on string and bigint arrays
      const sortedStr = sortBalancesByAmount(orig.clone());
      expect(sortedStr.map((b) => b.amount)).toEqual(['10', '20', '30']);

      const bigArr = BalanceArray.From([
        { amount: 500n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 1n }] },
        { amount: 5n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: 1n, end: 1n }] },
        { amount: 100n, tokenIds: [{ start: 3n, end: 3n }], ownershipTimes: [{ start: 1n, end: 1n }] }
      ]);
      bigArr.sortBalancesByAmount();
      expect(bigArr.map((b) => b.amount)).toEqual([5n, 100n, 500n]);
    });
  });

  describe('UniversalPermission overlap & merge parity', () => {
    it('universalRemoveOverlapFromValues and universalRemoveOverlapFromValuesRemainingOnly match pairwise universalRemoveOverlaps', () => {
      const rng = makeRng(0xfeedface);
      const pool = Array.from({ length: 10 }, (_, i) => `bb1p${i}`);
      const randList = () => {
        const n = Math.floor(rng() * 6);
        const addrs: string[] = [];
        for (let i = 0; i < n; i++) addrs.push(pool[Math.floor(rng() * pool.length)]);
        return new AddressList({ listId: '', addresses: addrs, whitelist: rng() < 0.5, uri: '', customData: '' });
      };
      const randRange = () => {
        const s = BigInt(Math.floor(rng() * 20) + 1);
        const e = s + BigInt(Math.floor(rng() * 10));
        return new UintRange<bigint>({ start: s, end: e });
      };
      const randDetail = (tag: number): UniversalPermissionDetails => ({
        tokenId: randRange(),
        timelineTime: randRange(),
        transferTime: randRange(),
        ownershipTime: randRange(),
        toList: randList(),
        fromList: randList(),
        initiatedByList: randList(),
        approvalIdList: randList(),
        permanentlyPermittedTimes: new UintRangeArray<bigint>(),
        permanentlyForbiddenTimes: new UintRangeArray<bigint>(),
        arbitraryValue: { tag }
      });

      for (let t = 0; t < 40; t++) {
        const handled = randDetail(0);
        const list = Array.from({ length: 8 }, (_, i) => randDetail(i + 1));

        const [remBulk, ovBulk] = universalRemoveOverlapFromValues(handled, list);
        const remOnly = universalRemoveOverlapFromValuesRemainingOnly(handled, list);

        const expRem: UniversalPermissionDetails[] = [];
        const expOv: UniversalPermissionDetails[] = [];
        for (const item of list) {
          const [r, o] = universalRemoveOverlaps(handled, item);
          expRem.push(...r);
          expOv.push(...o);
        }

        expect(remBulk).toEqual(expRem);
        expect(ovBulk).toEqual(expOv);
        expect(remOnly).toEqual(expRem);
      }
    });

    it('MergeUniversalPermissionDetails merges distinct AddressList instances with identical contents via interning', () => {
      const listA1 = new AddressList({ listId: 'a1', addresses: ['bb1a', 'bb1b'], whitelist: true, uri: '', customData: '' });
      const listA2 = new AddressList({ listId: 'a2', addresses: ['bb1a', 'bb1b'], whitelist: true, uri: '', customData: '' });
      const all = AddressList.AllAddresses();

      const details: UniversalPermissionDetails[] = [
        {
          tokenId: new UintRange({ start: 1n, end: 5n }),
          timelineTime: new UintRange({ start: 1n, end: 100n }),
          transferTime: new UintRange({ start: 1n, end: 100n }),
          ownershipTime: new UintRange({ start: 1n, end: 100n }),
          toList: listA1,
          fromList: all,
          initiatedByList: all,
          approvalIdList: all,
          permanentlyPermittedTimes: new UintRangeArray<bigint>(),
          permanentlyForbiddenTimes: new UintRangeArray<bigint>(),
          arbitraryValue: { k: 1 }
        },
        {
          tokenId: new UintRange({ start: 6n, end: 10n }),
          timelineTime: new UintRange({ start: 1n, end: 100n }),
          transferTime: new UintRange({ start: 1n, end: 100n }),
          ownershipTime: new UintRange({ start: 1n, end: 100n }),
          toList: listA2,
          fromList: all,
          initiatedByList: all,
          approvalIdList: all,
          permanentlyPermittedTimes: new UintRangeArray<bigint>(),
          permanentlyForbiddenTimes: new UintRangeArray<bigint>(),
          arbitraryValue: { k: 1 }
        }
      ];

      const merged = MergeUniversalPermissionDetails(details);
      expect(merged).toHaveLength(1);
      expect(merged[0].tokenIds.map((r) => r.toJson())).toEqual([{ start: 1n, end: 10n }]);
      expect(merged[0].toList.addresses).toEqual(['bb1a', 'bb1b']);
    });
  });

  describe('Direct clone() and convert() parity for permission, approval, and balance store classes', () => {
    function verifyCloneAndConvert(instance: any, Ctor: Function) {
      const serializeOrdered = (obj: any): string =>
        typeof (BigInt.prototype as any).toJSON === 'function'
          ? obj.toJsonString()
          : JSON.stringify(obj.toJson(), (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

      const cloned = instance.clone();
      const expectedClone = legacyClone(instance);
      expect(cloned).not.toBe(instance);
      expect(cloned).toBeInstanceOf(Ctor);
      expect(cloned.constructor).toBe(instance.constructor);
      expect(Object.keys(cloned)).toEqual(Object.keys(expectedClone));
      expect(serializeOrdered(cloned)).toBe(serializeOrdered(expectedClone));
      expect(cloned.toJson()).toEqual(expectedClone.toJson());
      expect(cloned.equals(expectedClone, false)).toBe(true);

      for (const fn of [BigIntify, Stringify, NumberifyIfPossible] as Array<(v: NumberType) => any>) {
        const converted = instance.convert(fn);
        const expectedConvert = legacyConvert(instance, fn);
        expect(converted).not.toBe(instance);
        expect(converted).toBeInstanceOf(Ctor);
        expect(Object.keys(converted)).toEqual(Object.keys(expectedConvert));
        expect(serializeOrdered(converted)).toBe(serializeOrdered(expectedConvert));
        if (fn !== BigIntify) {
          expect(converted.toJsonString()).toBe(expectedConvert.toJsonString());
        }
        expect(converted.toJson()).toEqual(expectedConvert.toJson());
        expect(converted.equals(expectedConvert, false)).toBe(true);
      }
    }

    it('matches legacyClone & legacyConvert across all newly specialized classes', () => {
      const colPerm = new CollectionApprovalPermission<bigint>({
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        transferTimes: [{ start: 1n, end: 100n }],
        tokenIds: [{ start: 1n, end: GO_MAX_UINT_64 }],
        ownershipTimes: [{ start: 1n, end: 200n }],
        approvalId: 'a1',
        permanentlyPermittedTimes: [{ start: 1n, end: 50n }],
        permanentlyForbiddenTimes: [{ start: 51n, end: 100n }]
      });
      verifyCloneAndConvert(colPerm, CollectionApprovalPermission);

      const colPermDetails = new CollectionApprovalPermissionWithDetails<bigint>({
        ...colPerm,
        fromList: AddressList.AllAddresses(),
        toList: new AddressList({ listId: 'x', addresses: ['bb1a'], whitelist: true, uri: '', customData: '' }),
        initiatedByList: AddressList.AllAddresses()
      });
      verifyCloneAndConvert(colPermDetails, CollectionApprovalPermissionWithDetails);

      const inPermDetails = new UserIncomingApprovalPermissionWithDetails<bigint>({
        fromListId: 'All',
        initiatedByListId: 'All',
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: 100n }],
        tokenIds: [{ start: 1n, end: 10n }],
        ownershipTimes: [{ start: 1n, end: 200n }],
        approvalId: 'in-p',
        permanentlyPermittedTimes: [{ start: 1n, end: 50n }],
        permanentlyForbiddenTimes: []
      });
      verifyCloneAndConvert(inPermDetails, UserIncomingApprovalPermissionWithDetails);

      const outPermDetails = new UserOutgoingApprovalPermissionWithDetails<bigint>({
        toListId: 'All',
        initiatedByListId: 'All',
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: 100n }],
        tokenIds: [{ start: 1n, end: 10n }],
        ownershipTimes: [{ start: 1n, end: 200n }],
        approvalId: 'out-p',
        permanentlyPermittedTimes: [{ start: 1n, end: 50n }],
        permanentlyForbiddenTimes: []
      });
      verifyCloneAndConvert(outPermDetails, UserOutgoingApprovalPermissionWithDetails);

      const inCriteria = new IncomingApprovalCriteriaWithDetails<bigint>({
        requireFromEqualsInitiatedBy: true,
        mustPrioritize: false,
        approvalAmounts: new ApprovalAmounts<bigint>({
          overallApprovalAmount: 500n,
          perToAddressApprovalAmount: 10n,
          perFromAddressApprovalAmount: 20n,
          perInitiatedByAddressApprovalAmount: 30n,
          amountTrackerId: 'trk1',
          resetTimeIntervals: new ResetTimeIntervals<bigint>({ startTime: 100n, intervalLength: 50n })
        }),
        maxNumTransfers: new MaxNumTransfers<bigint>({
          overallMaxNumTransfers: 5n,
          perToAddressMaxNumTransfers: 1n,
          perFromAddressMaxNumTransfers: 2n,
          perInitiatedByAddressMaxNumTransfers: 3n,
          amountTrackerId: 'trk2',
          resetTimeIntervals: new ResetTimeIntervals<bigint>({ startTime: 0n, intervalLength: 0n })
        })
      });
      verifyCloneAndConvert(inCriteria, IncomingApprovalCriteriaWithDetails);

      const outCriteria = new OutgoingApprovalCriteriaWithDetails<bigint>({
        requireToEqualsInitiatedBy: true,
        mustPrioritize: true,
        approvalAmounts: inCriteria.approvalAmounts
      });
      verifyCloneAndConvert(outCriteria, OutgoingApprovalCriteriaWithDetails);

      const inApproval = new UserIncomingApprovalWithDetails<bigint>({
        fromListId: 'All',
        initiatedByListId: 'All',
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: 100n }],
        tokenIds: [{ start: 1n, end: 10n }],
        ownershipTimes: [{ start: 1n, end: 200n }],
        approvalId: 'in-1',
        version: 2n,
        approvalCriteria: inCriteria,
        details: new ApprovalInfoDetails({ name: 'In', description: 'desc', image: '' })
      });
      verifyCloneAndConvert(inApproval, UserIncomingApprovalWithDetails);

      const outApproval = new UserOutgoingApprovalWithDetails<bigint>({
        toListId: 'All',
        initiatedByListId: 'All',
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: 100n }],
        tokenIds: [{ start: 1n, end: 10n }],
        ownershipTimes: [{ start: 1n, end: 200n }],
        approvalId: 'out-1',
        version: 3n,
        approvalCriteria: outCriteria,
        details: new ApprovalInfoDetails({ name: 'Out', description: 'desc', image: '' })
      });
      verifyCloneAndConvert(outApproval, UserOutgoingApprovalWithDetails);

      const baseStore = new UserBalanceStore<bigint>({
        balances: [{ amount: 50n, tokenIds: [{ start: 1n, end: 5n }], ownershipTimes: [{ start: 1n, end: 100n }] }],
        incomingApprovals: [
          new UserIncomingApproval<bigint>({
            fromListId: 'All',
            initiatedByListId: 'All',
            transferTimes: [{ start: 1n, end: 10n }],
            tokenIds: [{ start: 1n, end: 5n }],
            ownershipTimes: [{ start: 1n, end: 10n }],
            approvalId: 'b-in',
            version: 1n
          })
        ],
        outgoingApprovals: [
          new UserOutgoingApproval<bigint>({
            toListId: 'All',
            initiatedByListId: 'All',
            transferTimes: [{ start: 1n, end: 10n }],
            tokenIds: [{ start: 1n, end: 5n }],
            ownershipTimes: [{ start: 1n, end: 10n }],
            approvalId: 'b-out',
            version: 1n
          })
        ],
        userPermissions: UserPermissions.InitEmpty(),
        autoApproveSelfInitiatedOutgoingTransfers: true,
        autoApproveSelfInitiatedIncomingTransfers: false,
        autoApproveAllIncomingTransfers: true
      });
      verifyCloneAndConvert(baseStore, UserBalanceStore);
    });

    it('preserves subclass constructor fallback on clone() and keepOriginalObject on convert()', () => {
      class SubPerm extends CollectionApprovalPermissionWithDetails<bigint> {
        extra = 'tag';
      }
      const sub = new SubPerm({
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        fromList: AddressList.AllAddresses(),
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: 10n }],
        tokenIds: [{ start: 1n, end: 5n }],
        ownershipTimes: [{ start: 1n, end: 10n }],
        approvalId: 'sub',
        permanentlyPermittedTimes: [],
        permanentlyForbiddenTimes: []
      });
      const clonedSub = sub.clone();
      expect(clonedSub).toBeInstanceOf(SubPerm);
      expect((clonedSub as SubPerm).extra).toBe('tag');

      const perm = new CollectionApprovalPermissionWithDetails<bigint>({
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        fromList: AddressList.AllAddresses(),
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: 10n }],
        tokenIds: [{ start: 1n, end: 5n }],
        ownershipTimes: [{ start: 1n, end: 10n }],
        approvalId: 'keep',
        permanentlyPermittedTimes: [],
        permanentlyForbiddenTimes: []
      });
      const kept = perm.convert(Stringify, { keepOriginalObject: true });
      expect(kept).toBe(perm as any);
    });
  });
});
