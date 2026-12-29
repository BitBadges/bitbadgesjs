import type { JsonValue, JsonReadOptions } from '@bufbuild/protobuf';
import type { iUintRange } from '@/interfaces/types/core.js';
import { BaseNumberTypeClass, ConvertOptions, getConverterFunction } from '@/common/base.js';
import { safeSubtract, safeAddKeepLeft, GO_MAX_UINT_64, safeSubtractKeepLeft, bigIntMin, castNumberType, bigIntMax } from '../common/math.js';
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
    return new UintRange<T>({
      start: this.start,
      end: this.end
    });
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

    const rangeObject = new UintRange({ start: this.start, end: this.end });
    const idxsToRemove = toCheck;
    if (BigInt(idxsToRemove.end) < BigInt(rangeObject.start) || BigInt(idxsToRemove.start) > BigInt(rangeObject.end)) {
      // idxsToRemove doesn't overlap with rangeObject, so nothing is removed
      return [UintRangeArray.From([rangeObject]), UintRangeArray.From([])];
    }

    const newRanges = UintRangeArray.From<T>([]);
    let removedRanges = UintRangeArray.From<T>([]);
    if (BigInt(idxsToRemove.start) <= BigInt(rangeObject.start) && BigInt(idxsToRemove.end) >= BigInt(rangeObject.end)) {
      // idxsToRemove fully contains rangeObject, so nothing is left
      return [newRanges, UintRangeArray.From([rangeObject])];
    }

    if (BigInt(idxsToRemove.start) > BigInt(rangeObject.start)) {
      // There's a range before idxsToRemove
      // Underflow is not possible because idxsToRemove.start > rangeObject.start
      newRanges.push(
        new UintRange({
          start: rangeObject.start,
          end: safeSubtractKeepLeft(idxsToRemove.start, 1n)
        })
      );

      //get min of idxsToRemove.end and rangeObject.end
      const minEnd = bigIntMin(BigInt(idxsToRemove.end), BigInt(rangeObject.end));

      removedRanges.push(
        new UintRange({
          start: idxsToRemove.start,
          end: castNumberType(idxsToRemove.end, minEnd)
        })
      );
    }

    if (BigInt(idxsToRemove.end) < BigInt(rangeObject.end)) {
      // There's a range after idxsToRemove
      // Overflow is not possible because idxsToRemove.end < rangeObject.end
      newRanges.push(
        new UintRange({
          start: safeAddKeepLeft(idxsToRemove.end, 1n),
          end: rangeObject.end
        })
      );

      const maxStart = bigIntMax(BigInt(idxsToRemove.start), BigInt(rangeObject.start));

      removedRanges.push(
        new UintRange({
          start: castNumberType(idxsToRemove.start, maxStart),
          end: idxsToRemove.end
        })
      );
    }

    if (BigInt(idxsToRemove.end) < BigInt(rangeObject.end) && BigInt(idxsToRemove.start) > BigInt(rangeObject.start)) {
      // idxsToRemove is in the middle of rangeObject
      removedRanges = UintRangeArray.From([idxsToRemove]);
    }

    return [newRanges, removedRanges];
  }

  /**
   * Returns the overlap between the current range and the provided range.
   */
  getOverlaps(toRemove: iUintRange<T> | iUintRange<T>[] | UintRangeArray<T>): UintRangeArray<T> {
    return this.getOverlapDetails(toRemove)[1];
  }

  toArray(): UintRangeArray<T> {
    return UintRangeArray.From([this.clone()]);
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
    const out = new UintRangeArray<T>();
    for (let i = 0; i < this.length; i++) {
      const r = this[i];
      Array.prototype.push.call(out, new UintRange<T>({ start: r.start, end: r.end }));
    }
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UintRangeArray<U> {
    const out = new UintRangeArray<U>();
    for (let i = 0; i < this.length; i++) {
      const r = this[i];
      Array.prototype.push.call(out, new UintRange<U>({ start: convertFunction(r.start), end: convertFunction(r.end) }));
    }
    return out;
  }

  /**
   * Checks if the provided id ranges are full (i.e. they cover all possible IDs from 1 to max uint64).
   */
  isFull(): boolean {
    const clone = this.clone().sortAndMerge();
    return clone.length == 1 && clone[0].isFull();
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

    this.sort((a, b) => {
      const aStart = BigInt(a.start);
      const bStart = BigInt(b.start);
      if (aStart < bStart) return -1;
      if (aStart > bStart) return 1;
      const aEnd = BigInt(a.end);
      const bEnd = BigInt(b.end);
      return aEnd < bEnd ? -1 : aEnd > bEnd ? 1 : 0;
    });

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

  /**
   * Invert a list of UintRanges (i.e. get all values in some bounds not in current list) in-place.
   */
  invert(bounds: iUintRange<T>) {
    const [remaining] = UintRangeArray.From([bounds]).getOverlapDetails(this);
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

  private static normalizeToBigIntIntervals<U extends NumberType>(
    input: iUintRange<U>[] | iUintRange<U> | UintRangeArray<U> | null | undefined
  ): Array<{ start: bigint; end: bigint }> {
    if (input === null || input === undefined) return [];
    if (!Array.isArray(input)) {
      if (typeof input !== 'object') return [];
      return [{ start: BigInt(input.start), end: BigInt(input.end) }];
    }
    const len = input.length;
    if (len === 0) return [];

    const raw: Array<{ start: bigint; end: bigint }> = [];
    let sorted = true;
    let prevStart = 0n;
    for (let i = 0; i < len; i++) {
      const item = input[i];
      if (item === null || item === undefined || typeof item !== 'object') continue;
      const start = BigInt(item.start);
      const end = BigInt(item.end);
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

    const merged: Array<{ start: bigint; end: bigint }> = [];
    let curStart = raw[0].start;
    let curEnd = raw[0].end;
    for (let i = 1; i < raw.length; i++) {
      const r = raw[i];
      if (r.start <= curEnd + 1n) {
        if (r.end > curEnd) curEnd = r.end;
      } else {
        merged.push({ start: curStart, end: curEnd });
        curStart = r.start;
        curEnd = r.end;
      }
    }
    merged.push({ start: curStart, end: curEnd });
    return merged;
  }

  /**
   * Gets the overlap details between two lists of UintRanges.
   * Returns a tuple of [remainingInThis, overlaps, remainingInOther].
   */
  getOverlapDetails(idsToRemove: iUintRange<T>[] | iUintRange<T> | UintRangeArray<T>): [UintRangeArray<T>, UintRangeArray<T>, UintRangeArray<T>] {
    const a = UintRangeArray.normalizeToBigIntIntervals(this);
    const b = UintRangeArray.normalizeToBigIntIntervals(idsToRemove);

    const remainingInThis = new UintRangeArray<T>();
    const overlaps = new UintRangeArray<T>();
    const remainingInOther = new UintRangeArray<T>();

    const n = a.length;
    const m = b.length;
    if (n === 0 && m === 0) {
      return [remainingInThis, overlaps, remainingInOther];
    }

    let sample: NumberType | undefined;
    if (this.length > 0) {
      sample = this[0].start;
    } else if (Array.isArray(idsToRemove)) {
      for (let k = 0; k < idsToRemove.length; k++) {
        const item = idsToRemove[k];
        if (item !== null && item !== undefined && typeof item === 'object') {
          sample = item.start;
          break;
        }
      }
    } else if (idsToRemove !== null && idsToRemove !== undefined && typeof idsToRemove === 'object') {
      sample = idsToRemove.start;
    }

    const convert: (v: bigint) => T =
      sample === undefined || typeof sample === 'bigint'
        ? (v) => v as unknown as T
        : typeof sample === 'string'
          ? (v) => v.toString() as unknown as T
          : (v) => Number(v) as unknown as T;

    const pushRange = (target: UintRangeArray<T>, start: bigint, end: bigint) => {
      Array.prototype.push.call(target, new UintRange<T>({ start: convert(start), end: convert(end) }));
    };

    if (n === 0) {
      for (let j = 0; j < m; j++) {
        pushRange(remainingInOther, b[j].start, b[j].end);
      }
      return [remainingInThis, overlaps, remainingInOther];
    }
    if (m === 0) {
      for (let i = 0; i < n; i++) {
        pushRange(remainingInThis, a[i].start, a[i].end);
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
        pushRange(remainingInThis, aStart, aEnd);
        i++;
        if (i < n) {
          aStart = a[i].start;
          aEnd = a[i].end;
        }
      } else if (bEnd < aStart) {
        pushRange(remainingInOther, bStart, bEnd);
        j++;
        if (j < m) {
          bStart = b[j].start;
          bEnd = b[j].end;
        }
      } else {
        if (aStart < bStart) {
          pushRange(remainingInThis, aStart, bStart - 1n);
        } else if (bStart < aStart) {
          pushRange(remainingInOther, bStart, aStart - 1n);
        }

        const ovStart = aStart > bStart ? aStart : bStart;
        const ovEnd = aEnd < bEnd ? aEnd : bEnd;
        pushRange(overlaps, ovStart, ovEnd);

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

    if (i < n) {
      pushRange(remainingInThis, aStart, aEnd);
      for (i = i + 1; i < n; i++) {
        pushRange(remainingInThis, a[i].start, a[i].end);
      }
    }
    if (j < m) {
      pushRange(remainingInOther, bStart, bEnd);
      for (j = j + 1; j < m; j++) {
        pushRange(remainingInOther, b[j].start, b[j].end);
      }
    }

    return [remainingInThis, overlaps, remainingInOther];
  }

  /**
   * Gets the overlap between the current range and another
   */
  getOverlaps(idsToRemove: iUintRange<T> | iUintRange<T>[] | UintRangeArray<T>): UintRangeArray<T> {
    return this.getOverlapDetails(idsToRemove)[1];
  }

  /**
   * Remove a range from the current range in-place
   */
  remove(idsToRemove: iUintRange<T>[] | iUintRange<T> | UintRangeArray<T>): this {
    const [remaining] = this.getOverlapDetails(idsToRemove);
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
