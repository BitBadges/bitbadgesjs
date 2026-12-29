import { BaseNumberTypeClass, compareCustomTypes, convertClassPropertiesAndMaintainNumberTypes, CustomTypeClass } from './base.js';
import type { ConvertOptions } from './base.js';
import { BigIntify, Numberify, Stringify, type NumberType } from './string-numbers.js';
import { Balance, BalanceArray } from '@/core/balances.js';
import { UintRange, UintRangeArray } from '@/core/uintRanges.js';
import { Metadata } from '@/api-indexer/metadata/metadata.js';

class NumberedSample<T extends NumberType> extends BaseNumberTypeClass<NumberedSample<T>> {
  amount: T;
  counts?: T[];
  mapNumbers?: Record<string, T | null | undefined>;
  label: string;
  optionalNote?: string;
  nonNumberValue?: unknown;

  constructor(data: {
    amount: T;
    counts?: T[];
    mapNumbers?: Record<string, T | null | undefined>;
    label: string;
    optionalNote?: string;
    nonNumberValue?: unknown;
  }) {
    super();
    this.amount = data.amount;
    this.counts = data.counts;
    this.mapNumbers = data.mapNumbers;
    this.label = data.label;
    this.optionalNote = data.optionalNote;
    this.nonNumberValue = data.nonNumberValue;
  }

  getNumberFieldNames(): string[] {
    return ['amount', 'counts', 'mapNumbers'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): NumberedSample<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as NumberedSample<U>;
  }
}

class PlainCustomSample extends CustomTypeClass<PlainCustomSample> {
  title: string;
  nested: { tags: string[]; meta?: Record<string, string> };

  constructor(data: { title: string; nested: { tags: string[]; meta?: Record<string, string> } }) {
    super();
    this.title = data.title;
    this.nested = data.nested;
  }
}

function referenceCompareObjects(obj1: any, obj2: any): boolean {
  if (obj1 === obj2) return true;
  if (typeof obj1 !== typeof obj2 || typeof obj1 !== 'object' || obj1 === null || obj2 === null) return false;
  if (Array.isArray(obj1) !== Array.isArray(obj2)) return false;
  if (Array.isArray(obj1)) {
    if (obj1.length !== obj2.length) return false;
    for (let i = 0; i < obj1.length; i++) {
      if (!referenceCompareObjects(obj1[i], obj2[i])) return false;
    }
    return true;
  }
  const keys1 = Object.keys(obj1);
  const keys2 = Object.keys(obj2);
  if (keys1.length !== keys2.length) return false;
  for (const key of keys1) {
    if (!Object.prototype.hasOwnProperty.call(obj2, key) || !referenceCompareObjects(obj1[key], obj2[key])) return false;
  }
  return true;
}

function referenceEquals(a: any, b: any, normalize: boolean): boolean {
  const lhs = normalize ? a.convert(Stringify).toJson() : a.toJson();
  const rhs = normalize ? b.convert(Stringify).toJson() : b.toJson();
  return referenceCompareObjects(lhs, rhs);
}

describe('common/base.ts single-pass equals, clone, and convert parity (SDK-7)', () => {
  it('equals(other, true) matches reference convert(Stringify).toJson() across bigint, string, and number Balances', () => {
    const balBig = new Balance<bigint>({
      amount: 18446744073709551615n,
      tokenIds: [{ start: 1n, end: 100n }],
      ownershipTimes: [{ start: 1n, end: 18446744073709551615n }]
    });
    const balStr = new Balance<string>({
      amount: '18446744073709551615',
      tokenIds: [{ start: '1', end: '100' }],
      ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
    });
    const balDiff = new Balance<string>({
      amount: '18446744073709551614',
      tokenIds: [{ start: '1', end: '100' }],
      ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
    });

    expect(balBig.equals(balStr, true)).toBe(true);
    expect(balBig.equals(balStr, false)).toBe(false);
    expect(balBig.equals(balDiff, true)).toBe(false);
    expect(balBig.equals(balBig.clone(), false)).toBe(true);
    expect(balBig.equals(balStr, true)).toBe(referenceEquals(balBig, balStr, true));
    expect(balBig.equals(balStr, false)).toBe(referenceEquals(balBig, balStr, false));
    expect(balBig.equals(balDiff, true)).toBe(referenceEquals(balBig, balDiff, true));
  });

  it('normalizes only declared number fields (scalars, arrays, records) and ignores undefined properties identically', () => {
    const a = new NumberedSample<bigint>({
      amount: 42n,
      counts: [1n, 2n, 3n],
      mapNumbers: { x: 10n, y: null },
      label: 'same',
      optionalNote: undefined,
      nonNumberValue: 1
    });
    const b = new NumberedSample<string>({
      amount: '42',
      counts: ['1', '2', '3'],
      mapNumbers: { x: '10', y: null },
      label: 'same',
      nonNumberValue: 1
    });
    const c = new NumberedSample<string>({
      amount: '42',
      counts: ['1', '2', '3'],
      mapNumbers: { x: '10', y: null },
      label: 'same',
      nonNumberValue: '1' // NOT a declared number field -> must NOT compare equal to numeric 1
    });

    expect(a.equals(b, true)).toBe(true);
    expect(a.equals(b, false)).toBe(false);
    expect(a.equals(c, true)).toBe(false);
    expect(a.equals(b, true)).toBe(referenceEquals(a, b, true));
    expect(a.equals(c, true)).toBe(referenceEquals(a, c, true));
  });

  it('handles null, undefined, same-reference, and leading-zero string comparisons in compareCustomTypes', () => {
    const r1 = new UintRange<bigint>({ start: 1n, end: 5n });
    const r2 = new UintRange<string>({ start: '01', end: '5' });
    expect(compareCustomTypes(r1, r1, true)).toBe(true);
    expect(compareCustomTypes(r1, undefined, true)).toBe(false);
    expect(compareCustomTypes(null, r1, true)).toBe(false);
    expect(compareCustomTypes(null, null, false)).toBe(true);
    expect(compareCustomTypes(r1, r2, true)).toBe(true);
    expect(compareCustomTypes(r1, r2, false)).toBe(false);
  });

  it('clone() produces a deep copy without sharing nested plain objects or arrays', () => {
    const original = new Metadata<bigint>({
      name: 'Badge',
      description: 'Desc',
      image: 'ipfs://img',
      tags: ['a', 'b'],
      socials: { twitter: '@bitbadges' },
      fetchedAt: 100n
    });
    const cloned = original.clone();
    expect(cloned.equals(original, false)).toBe(true);
    cloned.tags!.push('c');
    cloned.socials!.twitter = '@changed';
    expect(original.tags).toEqual(['a', 'b']);
    expect(original.socials!.twitter).toBe('@bitbadges');

    const plain = new PlainCustomSample({ title: 'hi', nested: { tags: ['x'], meta: { k: 'v' } } });
    const plainClone = plain.clone();
    plainClone.nested.tags.push('y');
    plainClone.nested.meta!.k = 'changed';
    expect(plain.nested.tags).toEqual(['x']);
    expect(plain.nested.meta!.k).toBe('v');
  });

  it('convert() preserves isolation for scalar, array, and record number fields without mutating original', () => {
    const orig = new NumberedSample<bigint>({
      amount: 7n,
      counts: [1n, 2n],
      mapNumbers: { a: 9n, b: null },
      label: 'orig'
    });
    const asString = orig.convert(Stringify);
    expect(asString.amount).toBe('7');
    expect(asString.counts).toEqual(['1', '2']);
    expect(asString.mapNumbers).toEqual({ a: '9', b: null });
    // Original must NOT be mutated
    expect(orig.amount).toBe(7n);
    expect(orig.mapNumbers!.a).toBe(9n);

    const asNum = asString.convert(Numberify);
    expect(asNum.amount).toBe(7);
    expect(asNum.convert(BigIntify).equals(orig, false)).toBe(true);
  });

  it('convert(Stringify, { keepOriginalObject: true }) preserves Array subclass prototypes and methods', () => {
    class Holder<T extends NumberType> extends BaseNumberTypeClass<Holder<T>> {
      tokenIds: UintRangeArray<T>;
      balances: BalanceArray<T>;

      constructor(data: { tokenIds: UintRangeArray<T>; balances: BalanceArray<T> }) {
        super();
        this.tokenIds = UintRangeArray.From(data.tokenIds);
        this.balances = BalanceArray.From(data.balances);
      }

      getNumberFieldNames(): string[] {
        return [];
      }

      convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): Holder<U> {
        return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as Holder<U>;
      }
    }

    const holder = new Holder<bigint>({
      tokenIds: UintRangeArray.From<bigint>([
        { start: 3n, end: 5n },
        { start: 1n, end: 3n }
      ]),
      balances: BalanceArray.From<bigint>([
        {
          amount: 10n,
          tokenIds: [{ start: 1n, end: 5n }],
          ownershipTimes: [{ start: 1n, end: 100n }]
        }
      ])
    });

    const converted = holder.convert(Stringify, { keepOriginalObject: true });

    expect(converted).toBe(holder);
    expect(converted.tokenIds).toBeInstanceOf(UintRangeArray);
    expect(converted.balances).toBeInstanceOf(BalanceArray);
    expect(converted.balances[0].tokenIds).toBeInstanceOf(UintRangeArray);
    expect(converted.balances[0].amount).toBe('10');

    converted.tokenIds.sortAndMerge();
    expect(converted.tokenIds).toHaveLength(1);
    expect(converted.tokenIds[0].start).toBe('1');
    expect(converted.tokenIds[0].end).toBe('5');
  });
});
