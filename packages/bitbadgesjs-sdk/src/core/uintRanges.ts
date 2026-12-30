import type { JsonValue, JsonReadOptions } from '@bufbuild/protobuf';
import type { iUintRange } from '@/interfaces/types/core.js';
import { BaseNumberTypeClass, ConvertOptions, getConverterFunction } from '@/common/base.js';
import { safeSubtract, safeAddKeepLeft, GO_MAX_UINT_64, safeSubtractKeepLeft, castNumberType } from '../common/math.js';
import type { NumberType } from '../common/string-numbers.js';
import { Stringify } from '../common/string-numbers.js';
import * as prototokenization from '@/proto/tokenization/balances_pb.js';
import { BaseTypedArray } from '@/common/typed-arrays.js';

/**
 * UintRange represents a range of numbers from some start ID to some end ID, inclusive.
 *
 * See https://docs.bitbadges.io/token-standard/concepts/uint-ranges for more information.
 *
 * @category Uint Ranges
 */
export class UintRange<T extends NumberType> extends BaseNumberTypeClass<UintRange<T>> implements iUintRange<T> {
  start: T;
  end: T;

  constructor(uintRange: iUintRange<T>) {
    super();
    this.start = uintRange.start;
    this.end = uintRange.end;
  }

  getNumberFieldNames(): string[] {
    return ['start', 'end'];
  }

  clone(): UintRange<T> {
    if (this.constructor !== UintRange) return super.clone();
    return new UintRange<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UintRange<U> {
    return new UintRange<U>({
      start: convertFunction(this.start),
      end: convertFunction(this.end)
    });
  }

  toProto(): prototokenization.UintRange {
    return new prototokenization.UintRange(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UintRange<U> {
    return UintRange.fromProto(prototokenization.UintRange.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UintRange<U> {
    return UintRange.fromProto(prototokenization.UintRange.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.UintRange, convertFunction: (item: NumberType) => U): UintRange<U> {
    return new UintRange<U>({
      start: convertFunction(BigInt(item.start)),
      end: convertFunction(BigInt(item.end))
    });
  }

  /**
   * Returns the size of the range (i.e. end - start + 1).
   */
  size(): T {
    const diff = safeSubtract(this.end, this.start, true);
    return safeAddKeepLeft(diff, 1);
  }

  /**
   * Returns true if the range is full (i.e. start = 1 and end = 18446744073709551615).
   *
   * This is considered full in the context of token IDs and times.
   */
  isFull() {
    return BigInt(this.start) == 1n && BigInt(this.end) == GO_MAX_UINT_64;
  }

  /**
   * Returns a new UintRange from 1 to 18446744073709551615 (max uint64).
   */
  static FullRange(): UintRange<bigint> {
    return new UintRange({
      start: 1n,
      end: GO_MAX_UINT_64
    });
  }

  /**
   * Returns a new UintRangeArray from 1 to 18446744073709551615 (max uint64).
   */
  static FullRanges(): UintRangeArray<bigint> {
    return UintRangeArray.From([UintRange.FullRange()]);
  }

  static From<T extends NumberType>(val: T): UintRange<T> {
    return new UintRange({
      start: val,
      end: val
    });
  }

  /**
   * Returns true if the range overlaps with the other range.
   */
  overlaps(other: iUintRange<T>[] | iUintRange<T> | UintRangeArray<T>): boolean {
    const start = BigInt(this.start);
    const end = BigInt(this.end);
    if (Array.isArray(other)) {
      for (let i = 0; i < other.length; i++) {
        const o = other[i];
        if (o !== null && o !== undefined && typeof o === 'object') {
          if (start <= BigInt(o.end) && BigInt(o.start) <= end) {
            return true;
          }
        }
      }
      return false;
    }
    if (other === null || other === undefined || typeof other !== 'object') {
      return false;
    }
    return start <= BigInt(other.end) && BigInt(other.start) <= end;
  }

  /**
   * Returns a new UintRangeArray that is the result of inverting the current range (i.e. getting all values within the bounds that are not in the current range).
   */
  invert(minId: NumberType = 1n, maxId: NumberType = GO_MAX_UINT_64): UintRangeArray<T> {
    const converterFunction = getConverterFunction(this.start);
    const bounds = new UintRange({ start: minId, end: maxId }).convert(converterFunction);

    return UintRangeArray.From([this]).invert(bounds);
  }

  /**
   * Searches for a specific ID within the range.
   */
  search(id: NumberType): boolean {
    return BigInt(this.start) <= BigInt(id) && BigInt(this.end) >= BigInt(id);
  }

  protected static createUintRange<T extends NumberType>(start: T, end: T) {
    return new UintRange({
      start,
      end
    });
  }

  /**
   * Returns the [inCurrentButNotInToCheck, overlaps].
   */
  getOverlapDetails(toCheck: iUintRange<T> | iUintRange<T>[] | UintRangeArray<T>): [UintRangeArray<T>, UintRangeArray<T>] {
    if (Array.isArray(toCheck)) {
      const [remaining, removed] = UintRangeArray.From([this]).getOverlapDetails(toCheck);

      return [remaining, removed];
    }

    const aStart = BigInt(this.start);
    const aEnd = BigInt(this.end);
    const bStart = BigInt(toCheck.start);
    const bEnd = BigInt(toCheck.end);

    const remaining = new UintRangeArray<T>();
    const removed = new UintRangeArray<T>();

    if (bEnd < aStart || bStart > aEnd) {
      // toCheck doesn't overlap with this, so nothing is removed
      Array.prototype.push.call(remaining, new UintRange<T>({ start: this.start, end: this.end }));
      return [remaining, removed];
    }

    if (bStart <= aStart && bEnd >= aEnd) {
      // toCheck fully contains this, so nothing is left
      Array.prototype.push.call(removed, new UintRange<T>({ start: this.start, end: this.end }));
      return [remaining, removed];
    }

    if (bStart > aStart && bEnd < aEnd) {
      // toCheck is strictly inside this: splits into left + right remaining, removed is toCheck
      Array.prototype.push.call(
        remaining,
        new UintRange<T>({ start: this.start, end: safeSubtractKeepLeft(toCheck.start, 1n) }),
        new UintRange<T>({ start: safeAddKeepLeft(toCheck.end, 1n), end: this.end })
      );
      Array.prototype.push.call(removed, new UintRange<T>({ start: toCheck.start, end: toCheck.end }));
      return [remaining, removed];
    }

    if (bStart > aStart) {
      // Right-side overlap: left portion remains, [bStart, aEnd] is removed
      Array.prototype.push.call(remaining, new UintRange<T>({ start: this.start, end: safeSubtractKeepLeft(toCheck.start, 1n) }));
      Array.prototype.push.call(removed, new UintRange<T>({ start: toCheck.start, end: castNumberType(toCheck.end, aEnd) }));
      return [remaining, removed];
    }

    // Left-side overlap (bEnd < aEnd): right portion remains, [aStart, bEnd] is removed
    Array.prototype.push.call(remaining, new UintRange<T>({ start: safeAddKeepLeft(toCheck.end, 1n), end: this.end }));
    Array.prototype.push.call(removed, new UintRange<T>({ start: castNumberType(toCheck.start, aStart), end: toCheck.end }));
    return [remaining, removed];
  }

  /**
   * Returns the overlap between the current range and the provided range.
   */
  getOverlaps(toRemove: iUintRange<T> | iUintRange<T>[] | UintRangeArray<T>): UintRangeArray<T> {
    return this.getOverlapDetails(toRemove)[1];
  }

  toArray(): UintRangeArray<T> {
    const out = new UintRangeArray<T>(1);
    out[0] = this.clone();
    return out;
  }
}

/**
 * @category Uint Ranges
 */
export class UintRangeArray<T extends NumberType> extends BaseTypedArray<UintRangeArray<T>, UintRange<T>> {
  /**
   * Returns a new UintRangeArray from 1 to 18446744073709551615 (max uint64).
   */
  static FullRanges(): UintRangeArray<bigint> {
    return new UintRangeArray(UintRange.FullRange());
  }

  static From<T extends NumberType>(arr: iUintRange<T>[] | iUintRange<T> | UintRangeArray<T> | null | undefined): UintRangeArray<T> {
    // Defend against missing optional fields. Many wrapper-class
    // constructors blindly call `UintRangeArray.From(msg.ownershipTimes)`
    // (or similar) without checking presence first; passing undefined
    // through would crash on `new UintRange(undefined)`. Treating
    // null/undefined as an empty array matches the proto3 semantics
    // (a missing repeated field is an empty list).
    const out = new UintRangeArray<T>();
    if (arr === null || arr === undefined) return out;
    if (!Array.isArray(arr)) {
      if (typeof arr === 'object') {
        Array.prototype.push.call(out, new UintRange(arr));
      }
      return out;
    }
    // Element-level defense: filter out null/undefined and reject
    // non-object elements (numbers, strings, etc.) before constructing
    // UintRange. Single-pass push avoids intermediate arrays and spread limits.
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (item !== null && item !== undefined && typeof item === 'object') {
        Array.prototype.push.call(out, new UintRange(item));
      }
    }
    return out;
  }

  /**
   * @hidden
   */
  push(...items: iUintRange<T>[]): number {
    for (let i = 0; i < items.length; i++) {
      Array.prototype.push.call(this, new UintRange(items[i]));
    }
    return this.length;
  }
  /**
   * @hidden
   */
  fill(value: iUintRange<T>, start?: number | undefined, end?: number | undefined): this {
    return super.fill(new UintRange(value), start, end);
  }
  /**
   * @hidden
   */
  with(index: number, value: iUintRange<T>): UintRangeArray<T> {
    return super.with(index, new UintRange(value));
  }
  /**
   * @hidden
   */
  unshift(...items: iUintRange<T>[]): number {
    return super.unshift(...items.map((i) => new UintRange(i)));
  }

  /**
   * Gets the total number of IDs covered by a list of UintRanges.
   * for example, [{start: 1, end: 3}, {start: 5, end: 7}] would return 6.
   */
  size(): T {
    let sum: T = 0n as T;
    for (const range of this) {
      sum = safeAddKeepLeft(range.size(), sum);
    }

    return sum;
  }

  clone(): UintRangeArray<T> {
    const len = this.length;
    const out = new UintRangeArray<T>(len);
    for (let i = 0; i < len; i++) {
      out[i] = new UintRange<T>(this[i]);
    }
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UintRangeArray<U> {
    const len = this.length;
    const out = new UintRangeArray<U>(len);
    for (let i = 0; i < len; i++) {
      const r = this[i];
      out[i] = new UintRange<U>({ start: convertFunction(r.start), end: convertFunction(r.end) });
    }
    return out;
  }

  /**
   * Checks if the provided id ranges are full (i.e. they cover all possible IDs from 1 to max uint64).
   */
  isFull(): boolean {
    const len = this.length;
    if (len === 0) return false;
    if (len === 1) return this[0].isFull();

    // O(N) zero-allocation boundary check: must start at 1 (no element < 1) and reach GO_MAX_UINT_64
    let minStart = typeof this[0].start === 'bigint' ? (this[0].start as unknown as bigint) : BigInt(this[0].start);
    let maxEnd = typeof this[0].end === 'bigint' ? (this[0].end as unknown as bigint) : BigInt(this[0].end);
    let isCanonical = minStart <= maxEnd;
    let prevEnd = maxEnd;
    for (let i = 1; i < len; i++) {
      const r = this[i];
      const s = typeof r.start === 'bigint' ? (r.start as unknown as bigint) : BigInt(r.start);
      const e = typeof r.end === 'bigint' ? (r.end as unknown as bigint) : BigInt(r.end);
      if (s < minStart) minStart = s;
      if (e > maxEnd) maxEnd = e;
      if (isCanonical) {
        if (e < s || s <= prevEnd + 1n) {
          isCanonical = false;
        } else {
          prevEnd = e;
        }
      }
    }
    if (minStart !== 1n || maxEnd !== GO_MAX_UINT_64) return false;
    // Canonical with len > 1 means at least two disjoint non-adjacent intervals -> cannot be full
    if (isCanonical) return false;

    const merged = UintRangeArray.normalizeToBigIntIntervals(this);
    return merged.length === 1 && merged[0].start === 1n && merged[0].end === GO_MAX_UINT_64;
  }

  /**
   * Checks if any of the array's elements overlap with each other.
   *
   * @remarks
   * Overlap here is considered inclusive, so [1, 10] and [10, 20] would be considered overlapping. [1, 10] and [11, 20] would not be considered overlapping.
   */
  hasOverlaps(): boolean {
    const n = this.length;
    if (n <= 1) return false;

    // Fast O(N) single-pass when ranges are already sorted by start (zero allocations)
    let prevStart = BigInt(this[0].start);
    let maxEnd = BigInt(this[0].end);
    let sorted = true;
    for (let i = 1; i < n; i++) {
      const s = BigInt(this[i].start);
      const e = BigInt(this[i].end);
      if (s < prevStart) {
        sorted = false;
        break;
      }
      if (s <= maxEnd) {
        return true;
      }
      prevStart = s;
      if (e > maxEnd) maxEnd = e;
    }
    if (sorted) return false;

    // Fallback O(N log N) sort-and-sweep without mutating `this`
    const pairs = new Array<{ s: bigint; e: bigint }>(n);
    for (let i = 0; i < n; i++) {
      pairs[i] = { s: BigInt(this[i].start), e: BigInt(this[i].end) };
    }
    pairs.sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.e < b.e ? -1 : a.e > b.e ? 1 : 0));
    maxEnd = pairs[0].e;
    for (let i = 1; i < n; i++) {
      if (pairs[i].s <= maxEnd) {
        return true;
      }
      if (pairs[i].e > maxEnd) {
        maxEnd = pairs[i].e;
      }
    }
    return false;
  }

  /**
   * Sorts and merges a list of UintRanges. If ranges overlap, they are merged.
   *
   * @example
   * ```ts
   * import { UintRangeArray } from 'bitbadges';
   * const ranges = UintRangeArray.From<bigint>([{ start: 1n, end: 3n }, { start: 2n, end: 4n }]);
   * ranges.sortAndMerge();
   * console.log(ranges); // [{ start: 1n, end: 4n }]
   * ```
   *
   * @remarks
   * Does not return a new list. Modifies the list in place. To get a new list, use `clone().sortAndMerge()`.
   */
  sortAndMerge() {
    const len = this.length;
    if (len <= 1) return this;

    // Single O(N) pass: check if already sorted and whether all ranges are already disjoint/non-adjacent
    const r0 = this[0];
    let allBigInt = typeof r0.start === 'bigint' && typeof r0.end === 'bigint';
    let prevStart = allBigInt ? (r0.start as unknown as bigint) : BigInt(r0.start);
    let prevEnd = allBigInt ? (r0.end as unknown as bigint) : BigInt(r0.end);
    let isSorted = true;
    let isCanonical = true;

    for (let i = 1; i < len; i++) {
      const r = this[i];
      const isBI = typeof r.start === 'bigint' && typeof r.end === 'bigint';
      if (!isBI) allBigInt = false;
      const s = isBI ? (r.start as unknown as bigint) : BigInt(r.start);
      const e = isBI ? (r.end as unknown as bigint) : BigInt(r.end);
      if (s < prevStart || (s === prevStart && e < prevEnd)) {
        isSorted = false;
        isCanonical = false;
        // Finish checking allBigInt for remaining elements if needed
        if (allBigInt) {
          for (let j = i + 1; j < len; j++) {
            if (typeof this[j].start !== 'bigint' || typeof this[j].end !== 'bigint') {
              allBigInt = false;
              break;
            }
          }
        }
        break;
      }
      if (s <= prevEnd + 1n) {
        isCanonical = false;
      }
      prevStart = s;
      prevEnd = e;
    }

    if (isCanonical) return this;

    if (allBigInt) {
      if (!isSorted) {
        this.sort((a, b) => {
          const aStart = a.start as unknown as bigint;
          const bStart = b.start as unknown as bigint;
          if (aStart < bStart) return -1;
          if (aStart > bStart) return 1;
          const aEnd = a.end as unknown as bigint;
          const bEnd = b.end as unknown as bigint;
          return aEnd < bEnd ? -1 : aEnd > bEnd ? 1 : 0;
        });
      }

      let writeIdx = 0;
      let currRange = this[0];
      let currEnd = currRange.end as unknown as bigint;
      for (let i = 1; i < len; i++) {
        const range = this[i];
        const rangeStart = range.start as unknown as bigint;
        const rangeEnd = range.end as unknown as bigint;
        if (rangeStart <= currEnd + 1n) {
          if (rangeEnd > currEnd) {
            currRange.end = range.end;
            currEnd = rangeEnd;
          }
        } else {
          this[writeIdx++] = currRange;
          currRange = range;
          currEnd = rangeEnd;
        }
      }
      this[writeIdx++] = currRange;
      this.length = writeIdx;
      return this;
    }

    if (isSorted) {
      let writeIdx = 0;
      let currRange = this[0];
      let currEnd = BigInt(currRange.end);
      for (let i = 1; i < len; i++) {
        const range = this[i];
        const rangeStart = BigInt(range.start);
        const rangeEnd = BigInt(range.end);
        if (rangeStart <= currEnd + 1n) {
          if (rangeEnd > currEnd) {
            currRange.end = range.end;
            currEnd = rangeEnd;
          }
        } else {
          this[writeIdx++] = currRange;
          currRange = range;
          currEnd = rangeEnd;
        }
      }
      this[writeIdx++] = currRange;
      this.length = writeIdx;
      return this;
    }

    // Unsorted non-bigint: parse each endpoint once in O(N) instead of O(N log N) inside comparator
    const items = new Array<{ range: UintRange<T>; s: bigint; e: bigint }>(len);
    for (let i = 0; i < len; i++) {
      const range = this[i];
      items[i] = { range, s: BigInt(range.start), e: BigInt(range.end) };
    }
    items.sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.e < b.e ? -1 : a.e > b.e ? 1 : 0));

    let writeIdx = 0;
    let currRange = items[0].range;
    let currEnd = items[0].e;
    for (let i = 1; i < len; i++) {
      const it = items[i];
      if (it.s <= currEnd + 1n) {
        if (it.e > currEnd) {
          currRange.end = it.range.end;
          currEnd = it.e;
        }
      } else {
        this[writeIdx++] = currRange;
        currRange = it.range;
        currEnd = it.e;
      }
    }
    this[writeIdx++] = currRange;
    this.length = writeIdx;
    return this;
  }

  /**
   * Invert a list of UintRanges (i.e. get all values in some bounds not in current list) in-place.
   */
  invert(bounds: iUintRange<T>) {
    const a = [{ start: typeof bounds.start === 'bigint' ? (bounds.start as unknown as bigint) : BigInt(bounds.start), end: typeof bounds.end === 'bigint' ? (bounds.end as unknown as bigint) : BigInt(bounds.end) }];
    const b = UintRangeArray.normalizeToBigIntIntervals(this);
    const convert = UintRangeArray.makeConverter<T>(bounds.start);
    const [remaining] = UintRangeArray.sweepOverlapDetails<T>(a, b, convert, true, false, false);
    this.length = 0;
    for (let i = 0; i < remaining.length; i++) {
      Array.prototype.push.call(this, remaining[i]);
    }
    return this;
  }

  /**
   * Wrapper for invert that returns a new list instead of modifying the current list.
   */
  toInverted(bounds: iUintRange<T>): UintRangeArray<T> {
    return this.clone().invert(bounds);
  }

  private static makeConverter<U extends NumberType>(sample: NumberType | undefined): (v: bigint) => U {
    return sample === undefined || typeof sample === 'bigint'
      ? (v) => v as unknown as U
      : typeof sample === 'string'
        ? (v) => v.toString() as unknown as U
        : (v) => Number(v) as unknown as U;
  }

  private static resolveSample<U extends NumberType>(
    primary: UintRangeArray<U>,
    secondary: iUintRange<U>[] | iUintRange<U> | UintRangeArray<U> | null | undefined
  ): NumberType | undefined {
    if (primary.length > 0) {
      return primary[0].start;
    }
    if (Array.isArray(secondary)) {
      for (let k = 0; k < secondary.length; k++) {
        const item = secondary[k];
        if (item !== null && item !== undefined && typeof item === 'object') {
          return item.start;
        }
      }
    } else if (secondary !== null && secondary !== undefined && typeof secondary === 'object') {
      return secondary.start;
    }
    return undefined;
  }

  private static normalizeToBigIntIntervals<U extends NumberType>(
    input: iUintRange<U>[] | iUintRange<U> | UintRangeArray<U> | null | undefined
  ): Array<{ start: bigint; end: bigint }> {
    if (input === null || input === undefined) return [];
    if (!Array.isArray(input)) {
      if (typeof input !== 'object') return [];
      const s = typeof input.start === 'bigint' ? (input.start as unknown as bigint) : BigInt(input.start);
      const e = typeof input.end === 'bigint' ? (input.end as unknown as bigint) : BigInt(input.end);
      return [{ start: s, end: e }];
    }
    const len = input.length;
    if (len === 0) return [];
    if (len === 1) {
      const item = input[0];
      if (item === null || item === undefined || typeof item !== 'object') return [];
      const s = typeof item.start === 'bigint' ? (item.start as unknown as bigint) : BigInt(item.start);
      const e = typeof item.end === 'bigint' ? (item.end as unknown as bigint) : BigInt(item.end);
      return [{ start: s, end: e }];
    }

    const raw: Array<{ start: bigint; end: bigint }> = [];
    let sorted = true;
    let prevStart = 0n;
    for (let i = 0; i < len; i++) {
      const item = input[i];
      if (item === null || item === undefined || typeof item !== 'object') continue;
      const start = typeof item.start === 'bigint' ? (item.start as unknown as bigint) : BigInt(item.start);
      const end = typeof item.end === 'bigint' ? (item.end as unknown as bigint) : BigInt(item.end);
      if (raw.length > 0 && start < prevStart) {
        sorted = false;
      }
      prevStart = start;
      raw.push({ start, end });
    }
    if (raw.length <= 1) return raw;

    if (!sorted) {
      raw.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
    }

    let writeIdx = 0;
    let cur = raw[0];
    for (let i = 1; i < raw.length; i++) {
      const r = raw[i];
      if (r.start <= cur.end + 1n) {
        if (r.end > cur.end) cur.end = r.end;
      } else {
        raw[writeIdx++] = cur;
        cur = r;
      }
    }
    raw[writeIdx++] = cur;
    raw.length = writeIdx;
    return raw;
  }

  private static sweepOverlapDetails<U extends NumberType>(
    a: Array<{ start: bigint; end: bigint }>,
    b: Array<{ start: bigint; end: bigint }>,
    convert: (v: bigint) => U,
    wantRemA: boolean,
    wantOverlaps: boolean,
    wantRemB: boolean
  ): [UintRangeArray<U>, UintRangeArray<U>, UintRangeArray<U>] {
    const remainingInThis = new UintRangeArray<U>();
    const overlaps = new UintRangeArray<U>();
    const remainingInOther = new UintRangeArray<U>();

    const n = a.length;
    const m = b.length;
    if (n === 0 && m === 0) {
      return [remainingInThis, overlaps, remainingInOther];
    }

    const pushRange = (target: UintRangeArray<U>, start: bigint, end: bigint) => {
      Array.prototype.push.call(target, new UintRange<U>({ start: convert(start), end: convert(end) }));
    };

    if (n === 0) {
      if (wantRemB) {
        for (let j = 0; j < m; j++) {
          pushRange(remainingInOther, b[j].start, b[j].end);
        }
      }
      return [remainingInThis, overlaps, remainingInOther];
    }
    if (m === 0) {
      if (wantRemA) {
        for (let i = 0; i < n; i++) {
          pushRange(remainingInThis, a[i].start, a[i].end);
        }
      }
      return [remainingInThis, overlaps, remainingInOther];
    }

    // O(N + M) sorted two-pointer sweep over canonical intervals
    let i = 0;
    let j = 0;
    let aStart = a[0].start;
    let aEnd = a[0].end;
    let bStart = b[0].start;
    let bEnd = b[0].end;

    while (i < n && j < m) {
      if (aEnd < bStart) {
        if (wantRemA) pushRange(remainingInThis, aStart, aEnd);
        i++;
        if (i < n) {
          aStart = a[i].start;
          aEnd = a[i].end;
        }
      } else if (bEnd < aStart) {
        if (wantRemB) pushRange(remainingInOther, bStart, bEnd);
        j++;
        if (j < m) {
          bStart = b[j].start;
          bEnd = b[j].end;
        }
      } else {
        if (aStart < bStart) {
          if (wantRemA) pushRange(remainingInThis, aStart, bStart - 1n);
        } else if (bStart < aStart) {
          if (wantRemB) pushRange(remainingInOther, bStart, aStart - 1n);
        }

        const ovStart = aStart > bStart ? aStart : bStart;
        const ovEnd = aEnd < bEnd ? aEnd : bEnd;
        if (wantOverlaps) pushRange(overlaps, ovStart, ovEnd);

        if (aEnd === ovEnd) {
          i++;
          if (i < n) {
            aStart = a[i].start;
            aEnd = a[i].end;
          }
        } else {
          aStart = ovEnd + 1n;
        }

        if (bEnd === ovEnd) {
          j++;
          if (j < m) {
            bStart = b[j].start;
            bEnd = b[j].end;
          }
        } else {
          bStart = ovEnd + 1n;
        }
      }
    }

    if (wantRemA && i < n) {
      pushRange(remainingInThis, aStart, aEnd);
      for (i = i + 1; i < n; i++) {
        pushRange(remainingInThis, a[i].start, a[i].end);
      }
    }
    if (wantRemB && j < m) {
      pushRange(remainingInOther, bStart, bEnd);
      for (j = j + 1; j < m; j++) {
        pushRange(remainingInOther, b[j].start, b[j].end);
      }
    }

    return [remainingInThis, overlaps, remainingInOther];
  }

  /**
   * Gets the overlap details between two lists of UintRanges.
   * Returns a tuple of [remainingInThis, overlaps, remainingInOther].
   */
  getOverlapDetails(idsToRemove: iUintRange<T>[] | iUintRange<T> | UintRangeArray<T>): [UintRangeArray<T>, UintRangeArray<T>, UintRangeArray<T>] {
    const a = UintRangeArray.normalizeToBigIntIntervals(this);
    const b = UintRangeArray.normalizeToBigIntIntervals(idsToRemove);
    const convert = UintRangeArray.makeConverter<T>(UintRangeArray.resolveSample(this, idsToRemove));
    return UintRangeArray.sweepOverlapDetails<T>(a, b, convert, true, true, true);
  }

  /**
   * Gets the overlap between the current range and another
   */
  getOverlaps(idsToRemove: iUintRange<T> | iUintRange<T>[] | UintRangeArray<T>): UintRangeArray<T> {
    if (this.length === 0) return new UintRangeArray<T>();
    const b = UintRangeArray.normalizeToBigIntIntervals(idsToRemove);
    if (b.length === 0) return new UintRangeArray<T>();
    const a = UintRangeArray.normalizeToBigIntIntervals(this);
    const convert = UintRangeArray.makeConverter<T>(UintRangeArray.resolveSample(this, idsToRemove));
    return UintRangeArray.sweepOverlapDetails<T>(a, b, convert, false, true, false)[1];
  }

  /**
   * Remove a range from the current range in-place
   */
  remove(idsToRemove: iUintRange<T>[] | iUintRange<T> | UintRangeArray<T>): this {
    if (this.length === 0) return this;
    const a = UintRangeArray.normalizeToBigIntIntervals(this);
    const b = UintRangeArray.normalizeToBigIntIntervals(idsToRemove);
    const convert = UintRangeArray.makeConverter<T>(UintRangeArray.resolveSample(this, idsToRemove));
    const [remaining] = UintRangeArray.sweepOverlapDetails<T>(a, b, convert, true, false, false);
    this.length = 0;
    for (let i = 0; i < remaining.length; i++) {
      Array.prototype.push.call(this, remaining[i]);
    }
    return this;
  }

  /**
   * Search ID ranges for a specific ID. Return [idx, found], where idx is the index of the range that contains the ID, and found is true if the ID was found.
   *
   * If you just want one or the other, use searchIndex() or searchIfExists().
   */
  search(id: NumberType): [bigint, boolean] {
    const len = this.length;
    if (len === 0) {
      return [BigInt(-1), false];
    }

    // Check in O(N) with zero allocations if `this` is already canonical (sorted, disjoint, non-adjacent)
    let isCanonical = true;
    let prevEnd = BigInt(this[0].end);
    for (let i = 1; i < len; i++) {
      const s = BigInt(this[i].start);
      if (s <= prevEnd + 1n) {
        isCanonical = false;
        break;
      }
      prevEnd = BigInt(this[i].end);
    }

    const ranges = isCanonical ? this : this.clone().sortAndMerge();
    const target = BigInt(id);

    // Binary search because ID ranges are sorted and disjoint
    let low = 0;
    let high = ranges.length - 1;
    while (low <= high) {
      const median = (low + high) >>> 1;
      const currRange = ranges[median];
      const start = BigInt(currRange.start);
      if (target < start) {
        high = median - 1;
      } else if (target > BigInt(currRange.end)) {
        low = median + 1;
      } else {
        return [BigInt(median), true];
      }
    }

    return [BigInt(-1), false];
  }

  /**
   * Search ID ranges for a specific ID. Return true, if found.
   */
  searchIfExists(val: NumberType): boolean {
    const len = this.length;
    if (len === 0) return false;

    const target = BigInt(val);
    if (typeof this[0].start === 'bigint' && typeof this[0].end === 'bigint') {
      for (let i = 0; i < len; i++) {
        const r = this[i];
        if ((r.start as unknown as bigint) <= target && target <= (r.end as unknown as bigint)) {
          return true;
        }
      }
      return false;
    }

    for (let i = 0; i < len; i++) {
      const r = this[i];
      if (BigInt(r.start) <= target && target <= BigInt(r.end)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Search for the first index of an element that includes the provided value.
   */
  searchIndex(val: NumberType): bigint {
    return this.search(val)[0];
  }

  /**
   * Asserts two UintRanges[] do not overlap at all with each other.
   * For example, if we have a list of permitted and forbidden times, we want to make sure that the forbidden times do not overlap with the permitted times.
   */
  assertNoOverlaps(overlappingRange: iUintRange<T>[]) {
    if (this.length === 0 || overlappingRange.length === 0) return;

    const a = UintRangeArray.normalizeToBigIntIntervals(this);
    const b = UintRangeArray.normalizeToBigIntIntervals(overlappingRange);
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i].end < b[j].start) {
        i++;
      } else if (b[j].end < a[i].start) {
        j++;
      } else {
        throw new Error('RangesOverlap');
      }
    }
  }
}
