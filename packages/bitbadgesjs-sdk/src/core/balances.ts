import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import type { iBalance, iUintRange } from '@/interfaces/types/core.js';
import { BaseNumberTypeClass, ConvertOptions, getConverterFunction } from '@/common/base.js';
import * as prototokenization from '@/proto/tokenization/balances_pb.js';
import { castNumberType, safeAdd, safeSubtract } from '../common/math.js';
import type { NumberType } from '../common/string-numbers.js';
import { BigIntify, Stringify } from '../common/string-numbers.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { BaseTypedArray } from '@/common/typed-arrays.js';
import { OrderedIntervalList, StaticIntervalTree } from './interval-index.js';

interface Rect2D {
  tStart: bigint;
  tEnd: bigint;
  oStart: bigint;
  oEnd: bigint;
  amount: bigint;
}

/**
 * Direct 2D rectangle subtraction: computes `a \ b` (pushed into `outRemaining`, at most 4 disjoint
 * rectangles) and returns `a ∩ b` (or `null` if disjoint).
 */
function subtractRect2D(a: Rect2D, b: Rect2D, outRemaining: Rect2D[]): Rect2D | null {
  if (a.tEnd < b.tStart || b.tEnd < a.tStart || a.oEnd < b.oStart || b.oEnd < a.oStart) {
    outRemaining.push(a);
    return null;
  }

  const ovTStart = a.tStart > b.tStart ? a.tStart : b.tStart;
  const ovTEnd = a.tEnd < b.tEnd ? a.tEnd : b.tEnd;
  const ovOStart = a.oStart > b.oStart ? a.oStart : b.oStart;
  const ovOEnd = a.oEnd < b.oEnd ? a.oEnd : b.oEnd;

  if (a.tStart < ovTStart) {
    outRemaining.push({ tStart: a.tStart, tEnd: ovTStart - 1n, oStart: a.oStart, oEnd: a.oEnd, amount: a.amount });
  }
  if (ovTEnd < a.tEnd) {
    outRemaining.push({ tStart: ovTEnd + 1n, tEnd: a.tEnd, oStart: a.oStart, oEnd: a.oEnd, amount: a.amount });
  }
  if (a.oStart < ovOStart) {
    outRemaining.push({ tStart: ovTStart, tEnd: ovTEnd, oStart: a.oStart, oEnd: ovOStart - 1n, amount: a.amount });
  }
  if (ovOEnd < a.oEnd) {
    outRemaining.push({ tStart: ovTStart, tEnd: ovTEnd, oStart: ovOEnd + 1n, oEnd: a.oEnd, amount: a.amount });
  }

  return { tStart: ovTStart, tEnd: ovTEnd, oStart: ovOStart, oEnd: ovOEnd, amount: a.amount };
}

function normalizeRanges2D<T extends NumberType>(ranges: iUintRange<T>[] | null | undefined): Array<{ start: bigint; end: bigint }> {
  if (!ranges) return [];
  const len = ranges.length;
  if (len === 0) return [];
  if (len === 1) {
    const r0 = ranges[0];
    if (r0 === null || r0 === undefined || typeof r0 !== 'object') return [];
    const s0 = typeof r0.start === 'bigint' ? (r0.start as unknown as bigint) : BigInt(r0.start);
    const e0 = typeof r0.end === 'bigint' ? (r0.end as unknown as bigint) : BigInt(r0.end);
    return [{ start: s0, end: e0 }];
  }

  const out: Array<{ start: bigint; end: bigint }> = [];
  let sorted = true;
  let prevStart = 0n;
  for (let i = 0; i < len; i++) {
    const item = ranges[i];
    if (item === null || item === undefined || typeof item !== 'object') continue;
    const s = typeof item.start === 'bigint' ? (item.start as unknown as bigint) : BigInt(item.start);
    const e = typeof item.end === 'bigint' ? (item.end as unknown as bigint) : BigInt(item.end);
    if (out.length > 0 && s < prevStart) sorted = false;
    prevStart = s;
    out.push({ start: s, end: e });
  }
  if (out.length <= 1) return out;
  if (!sorted) {
    out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  }

  let writeIdx = 0;
  let cur = out[0];
  for (let i = 1; i < out.length; i++) {
    const r = out[i];
    if (r.start <= cur.end + 1n) {
      if (r.end > cur.end) cur.end = r.end;
    } else {
      out[writeIdx++] = cur;
      cur = r;
    }
  }
  out[writeIdx++] = cur;
  out.length = writeIdx;
  return out;
}

function makeRangeFast<T extends NumberType>(start: T, end: T): UintRange<T> {
  return new UintRange<T>({ start, end });
}

function makeSingleBalanceFast<T extends NumberType>(
  amount: bigint,
  tStart: bigint,
  tEnd: bigint,
  oStart: bigint,
  oEnd: bigint,
  convert: (item: NumberType) => T
): Balance<T> {
  const bal = Object.create(Balance.prototype) as Balance<T>;
  bal.amount = convert(amount);
  const tArr = new UintRangeArray<T>(1);
  tArr[0] = makeRangeFast<T>(convert(tStart), convert(tEnd));
  const oArr = new UintRangeArray<T>(1);
  oArr[0] = makeRangeFast<T>(convert(oStart), convert(oEnd));
  bal.tokenIds = tArr;
  bal.ownershipTimes = oArr;
  return bal;
}

function makeTwoTokenBalanceFast<T extends NumberType>(
  amount: bigint,
  t1Start: bigint,
  t1End: bigint,
  t2Start: bigint,
  t2End: bigint,
  oStart: bigint,
  oEnd: bigint,
  convert: (item: NumberType) => T
): Balance<T> {
  const bal = Object.create(Balance.prototype) as Balance<T>;
  bal.amount = convert(amount);
  const tArr = new UintRangeArray<T>(2);
  tArr[0] = makeRangeFast<T>(convert(t1Start), convert(t1End));
  tArr[1] = makeRangeFast<T>(convert(t2Start), convert(t2End));
  const oArr = new UintRangeArray<T>(1);
  oArr[0] = makeRangeFast<T>(convert(oStart), convert(oEnd));
  bal.tokenIds = tArr;
  bal.ownershipTimes = oArr;
  return bal;
}

function rectToBalance<T extends NumberType>(rect: Rect2D, convert: (item: NumberType) => T): Balance<T> {
  return makeSingleBalanceFast(rect.amount, rect.tStart, rect.tEnd, rect.oStart, rect.oEnd, convert);
}

interface RangeBigInt {
  start: bigint;
  end: bigint;
}

interface RawBalanceGroupEntry {
  tokenIds: RangeBigInt[];
  ownershipTimes: RangeBigInt[];
}

function encodeRangesBigIntKey(ranges: RangeBigInt[]): string {
  const len = ranges.length;
  if (len === 0) return '';
  let out = `${ranges[0].start}-${ranges[0].end}`;
  for (let i = 1; i < len; i++) {
    out += `,${ranges[i].start}-${ranges[i].end}`;
  }
  return out;
}

function encodeUintRangeArrKey<T extends NumberType>(ranges: UintRangeArray<T>): string {
  const len = ranges.length;
  if (len === 0) return '';
  const r0 = ranges[0];
  if (typeof r0.start === 'bigint' && typeof r0.end === 'bigint') {
    let out = `${r0.start}-${r0.end}`;
    for (let i = 1; i < len; i++) {
      const r = ranges[i];
      out += `,${r.start}-${r.end}`;
    }
    return out;
  }
  let out = `${BigInt(r0.start)}-${BigInt(r0.end)}`;
  for (let i = 1; i < len; i++) {
    out += `,${BigInt(ranges[i].start)}-${BigInt(ranges[i].end)}`;
  }
  return out;
}

function mergeRangesBigInt(ranges: RangeBigInt[]): RangeBigInt[] {
  const len = ranges.length;
  if (len <= 1) return ranges;
  ranges.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  let writeIdx = 0;
  let cur = ranges[0];
  for (let i = 1; i < len; i++) {
    const r = ranges[i];
    if (r.start <= cur.end + 1n) {
      if (r.end > cur.end) cur.end = r.end;
    } else {
      ranges[writeIdx++] = cur;
      cur = r;
    }
  }
  ranges[writeIdx++] = cur;
  ranges.length = writeIdx;
  return ranges;
}

/**
 * Map-grouped two-pass canonical merger for same-amount 2D balance entries.
 * Replaces O(G^2 * R + G^2 log G) pairwise scanning with O(G * R log R) bucket grouping
 * with a single sort-and-merge per merged bucket.
 */
function mergeSameAmountRawEntries(entries: RawBalanceGroupEntry[], startByTime = false): RawBalanceGroupEntry[] {
  let current = entries;
  if (current.length <= 1) return current;

  const mergeByToken = () => {
    const byToken = new Map<string, RawBalanceGroupEntry[]>();
    for (let i = 0; i < current.length; i++) {
      const e = current[i];
      const key = encodeRangesBigIntKey(e.tokenIds);
      const bucket = byToken.get(key);
      if (bucket) bucket.push(e);
      else byToken.set(key, [e]);
    }
    if (byToken.size >= current.length) return false;
    const next: RawBalanceGroupEntry[] = [];
    for (const bucket of byToken.values()) {
      if (bucket.length === 1) {
        next.push(bucket[0]);
      } else {
        const allTimes: RangeBigInt[] = [];
        for (let i = 0; i < bucket.length; i++) {
          const ot = bucket[i].ownershipTimes;
          for (let j = 0; j < ot.length; j++) {
            allTimes.push({ start: ot[j].start, end: ot[j].end });
          }
        }
        next.push({ tokenIds: bucket[0].tokenIds, ownershipTimes: mergeRangesBigInt(allTimes) });
      }
    }
    current = next;
    return true;
  };

  const mergeByTime = () => {
    const byTime = new Map<string, RawBalanceGroupEntry[]>();
    for (let i = 0; i < current.length; i++) {
      const e = current[i];
      const key = encodeRangesBigIntKey(e.ownershipTimes);
      const bucket = byTime.get(key);
      if (bucket) bucket.push(e);
      else byTime.set(key, [e]);
    }
    if (byTime.size >= current.length) return false;
    const next: RawBalanceGroupEntry[] = [];
    for (const bucket of byTime.values()) {
      if (bucket.length === 1) {
        next.push(bucket[0]);
      } else {
        const allTokens: RangeBigInt[] = [];
        for (let i = 0; i < bucket.length; i++) {
          const ti = bucket[i].tokenIds;
          for (let j = 0; j < ti.length; j++) {
            allTokens.push({ start: ti[j].start, end: ti[j].end });
          }
        }
        next.push({ tokenIds: mergeRangesBigInt(allTokens), ownershipTimes: bucket[0].ownershipTimes });
      }
    }
    current = next;
    return true;
  };

  let mergedAny = true;
  let firstIter = true;
  while (mergedAny && current.length > 1) {
    mergedAny = false;
    if (firstIter && startByTime) {
      if (mergeByTime()) mergedAny = true;
      if (current.length > 1 && mergeByToken()) mergedAny = true;
      firstIter = false;
    } else {
      if (mergeByToken()) mergedAny = true;
      if (current.length > 1 && mergeByTime()) mergedAny = true;
    }
  }

  return current;
}

function rawEntryToBalance<T extends NumberType>(
  amount: bigint,
  tokenIds: RangeBigInt[],
  ownershipTimes: RangeBigInt[],
  convert: (item: NumberType) => T
): Balance<T> {
  const bal = Object.create(Balance.prototype) as Balance<T>;
  bal.amount = convert(amount);
  const tLen = tokenIds.length;
  const tArr = new UintRangeArray<T>(tLen);
  for (let i = 0; i < tLen; i++) {
    tArr[i] = makeRangeFast<T>(convert(tokenIds[i].start), convert(tokenIds[i].end));
  }
  const oLen = ownershipTimes.length;
  const oArr = new UintRangeArray<T>(oLen);
  for (let i = 0; i < oLen; i++) {
    oArr[i] = makeRangeFast<T>(convert(ownershipTimes[i].start), convert(ownershipTimes[i].end));
  }
  bal.tokenIds = tArr;
  bal.ownershipTimes = oArr;
  return bal;
}

/**
 * Legacy sequential rectangle-splitting fallback used only for rare corner cases:
 * - explicit zero-amount entries in existingBalances (where untouched zeros are retained)
 * - negative existing/delta amounts during strict no-underflow subtraction
 */
function applyBalancesDelta2DLegacy<T extends NumberType>(
  existingBalances: iBalance<T>[],
  deltaBalances: iBalance<T>[],
  mode: 'add' | 'subtract',
  allowUnderflow: boolean,
  convert: (item: NumberType) => T
): BalanceArray<T> {
  let rects: Rect2D[] = [];
  for (let bIdx = 0; bIdx < existingBalances.length; bIdx++) {
    const bal = existingBalances[bIdx];
    if (!bal || typeof bal !== 'object') continue;
    const amt = BigInt(bal.amount);
    const tRanges = normalizeRanges2D(bal.tokenIds);
    const oRanges = normalizeRanges2D(bal.ownershipTimes);
    for (let i = 0; i < tRanges.length; i++) {
      const tr = tRanges[i];
      for (let j = 0; j < oRanges.length; j++) {
        const or = oRanges[j];
        rects.push({ tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: amt });
      }
    }
  }

  for (let dIdx = 0; dIdx < deltaBalances.length; dIdx++) {
    const deltaBal = deltaBalances[dIdx];
    if (deltaBal.ownershipTimes.length === 0) continue;
    const delta = BigInt(deltaBal.amount);
    const tRanges = normalizeRanges2D(deltaBal.tokenIds);
    const oRanges = normalizeRanges2D(deltaBal.ownershipTimes);

    for (let ti = 0; ti < tRanges.length; ti++) {
      const tr = tRanges[ti];
      for (let oi = 0; oi < oRanges.length; oi++) {
        const or = oRanges[oi];
        const inc: Rect2D = { tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: delta };
        let uncovered: Rect2D[] = [inc];
        const nextRects: Rect2D[] = [];

        for (let rIdx = 0; rIdx < rects.length; rIdx++) {
          const r = rects[rIdx];
          if (r.tEnd < inc.tStart || inc.tEnd < r.tStart || r.oEnd < inc.oStart || inc.oEnd < r.oStart) {
            nextRects.push(r);
            continue;
          }
          const ov = subtractRect2D(r, inc, nextRects);
          if (ov !== null) {
            const newAmt = mode === 'add' ? r.amount + delta : r.amount - delta;
            if (mode === 'subtract' && newAmt < 0n && !allowUnderflow) {
              throw new Error('Underflow when subtracting uint64s');
            }
            if (newAmt !== 0n) {
              ov.amount = newAmt;
              nextRects.push(ov);
            }
            if (uncovered.length > 0) {
              const nextUncovered: Rect2D[] = [];
              for (let uIdx = 0; uIdx < uncovered.length; uIdx++) {
                subtractRect2D(uncovered[uIdx], ov, nextUncovered);
              }
              uncovered = nextUncovered;
            }
          }
        }

        if (uncovered.length > 0) {
          const newAmt = mode === 'add' ? delta : -delta;
          if (mode === 'subtract' && newAmt < 0n && !allowUnderflow) {
            throw new Error('Underflow when subtracting uint64s');
          }
          if (newAmt !== 0n) {
            for (let uIdx = 0; uIdx < uncovered.length; uIdx++) {
              const u = uncovered[uIdx];
              u.amount = newAmt;
              nextRects.push(u);
            }
          }
        }

        rects = nextRects;
      }
    }
  }

  const byAmount = new Map<bigint, RawBalanceGroupEntry[]>();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const entry: RawBalanceGroupEntry = {
      tokenIds: [{ start: r.tStart, end: r.tEnd }],
      ownershipTimes: [{ start: r.oStart, end: r.oEnd }]
    };
    const group = byAmount.get(r.amount);
    if (group) group.push(entry);
    else byAmount.set(r.amount, [entry]);
  }

  const amounts = Array.from(byAmount.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const out = new BalanceArray<T>();
  for (let ai = 0; ai < amounts.length; ai++) {
    const amt = amounts[ai];
    const mergedEntries = mergeSameAmountRawEntries(byAmount.get(amt)!);
    for (let j = 0; j < mergedEntries.length; j++) {
      Array.prototype.push.call(out, rawEntryToBalance(amt, mergedEntries[j].tokenIds, mergedEntries[j].ownershipTimes, convert));
    }
  }
  return out;
}

/**
 * Runs a 1D tokenId sweep-line with time diff-array over signed weighted rectangles.
 * Returns null if `earlyStop` predicate triggers; otherwise returns Map<amount, RawBalanceGroupEntry[]>.
 */
function sweepRects2D(
  rects: Rect2D[],
  checkUnderflow: boolean
): Map<bigint, RawBalanceGroupEntry[]> {
  const byAmount = new Map<bigint, RawBalanceGroupEntry[]>();
  const numRects = rects.length;
  if (numRects === 0) return byAmount;

  // Check for the common 1D single-time-window fast path (e.g. FullRanges 1..MAX)
  const firstOStart = rects[0].oStart;
  const firstOEnd = rects[0].oEnd;
  let singleTimeWindow = true;
  for (let i = 1; i < numRects; i++) {
    if (rects[i].oStart !== firstOStart || rects[i].oEnd !== firstOEnd) {
      singleTimeWindow = false;
      break;
    }
  }

  if (singleTimeWindow) {
    const events: Array<{ x: bigint; w: bigint }> = new Array(numRects * 2);
    for (let i = 0; i < numRects; i++) {
      const r = rects[i];
      events[i * 2] = { x: r.tStart, w: r.amount };
      events[i * 2 + 1] = { x: r.tEnd + 1n, w: -r.amount };
    }
    events.sort((a, b) => (a.x < b.x ? -1 : a.x > b.x ? 1 : 0));

    const tokenRangesByAmount = new Map<bigint, RangeBigInt[]>();
    let curAmt = 0n;
    const evLen = events.length;
    let idx = 0;
    while (idx < evLen) {
      const x = events[idx].x;
      while (idx < evLen && events[idx].x === x) {
        curAmt += events[idx].w;
        idx++;
      }
      if (idx >= evLen) break;
      const nextX = events[idx].x;
      if (x >= nextX) continue;
      if (checkUnderflow && curAmt < 0n) {
        throw new Error('Underflow when subtracting uint64s');
      }
      if (curAmt !== 0n) {
        const segEnd = nextX - 1n;
        let list = tokenRangesByAmount.get(curAmt);
        if (list) {
          const last = list[list.length - 1];
          if (x <= last.end + 1n) {
            if (segEnd > last.end) last.end = segEnd;
          } else {
            list.push({ start: x, end: segEnd });
          }
        } else {
          tokenRangesByAmount.set(curAmt, [{ start: x, end: segEnd }]);
        }
      }
    }

    for (const [amt, tokenIds] of tokenRangesByAmount.entries()) {
      byAmount.set(amt, [{ tokenIds, ownershipTimes: [{ start: firstOStart, end: firstOEnd }] }]);
    }
    return byAmount;
  }

  // General 2D case: coordinate-compress Y endpoints, sweep X-events with Y diff-array
  const rawYs: bigint[] = new Array(numRects * 2);
  for (let i = 0; i < numRects; i++) {
    rawYs[i * 2] = rects[i].oStart;
    rawYs[i * 2 + 1] = rects[i].oEnd + 1n;
  }
  rawYs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const ys: bigint[] = [rawYs[0]];
  for (let i = 1; i < rawYs.length; i++) {
    if (rawYs[i] !== rawYs[i - 1]) {
      ys.push(rawYs[i]);
    }
  }
  const U = ys.length;
  const yToIdx = new Map<bigint, number>();
  for (let i = 0; i < U; i++) {
    yToIdx.set(ys[i], i);
  }

  const events: Array<{ x: bigint; y0: number; y1: number; w: bigint }> = new Array(numRects * 2);
  for (let i = 0; i < numRects; i++) {
    const r = rects[i];
    const y0 = yToIdx.get(r.oStart)!;
    const y1 = yToIdx.get(r.oEnd + 1n)!;
    events[i * 2] = { x: r.tStart, y0, y1, w: r.amount };
    events[i * 2 + 1] = { x: r.tEnd + 1n, y0, y1, w: -r.amount };
  }
  events.sort((a, b) => (a.x < b.x ? -1 : a.x > b.x ? 1 : 0));

  const emitSlabEntry = (amt: bigint, xStart: bigint, xEnd: bigint, oStart: bigint, oEnd: bigint, slabEntries: Map<bigint, RangeBigInt[]>) => {
    let times = slabEntries.get(amt);
    if (times) {
      const last = times[times.length - 1];
      if (oStart <= last.end + 1n) {
        if (oEnd > last.end) last.end = oEnd;
      } else {
        times.push({ start: oStart, end: oEnd });
      }
    } else {
      slabEntries.set(amt, [{ start: oStart, end: oEnd }]);
    }
  };

  const evLen = events.length;
  if (U <= 128) {
    // Dense Y diff-array fast path (cache-friendly, coalesce adjacent same-amount Y runs before Map lookup)
    const diff: bigint[] = new Array(U).fill(0n);
    const slabEntries = new Map<bigint, RangeBigInt[]>();
    let idx = 0;
    while (idx < evLen) {
      const x = events[idx].x;
      while (idx < evLen && events[idx].x === x) {
        const ev = events[idx];
        diff[ev.y0] += ev.w;
        diff[ev.y1] -= ev.w;
        idx++;
      }
      if (idx >= evLen) break;
      const nextX = events[idx].x;
      if (x >= nextX) continue;
      const xEnd = nextX - 1n;

      slabEntries.clear();
      let curAmt = 0n;
      let runAmt = 0n;
      let runStart = 0n;
      for (let yi = 0; yi < U - 1; yi++) {
        curAmt += diff[yi];
        if (checkUnderflow && curAmt < 0n) {
          throw new Error('Underflow when subtracting uint64s');
        }
        if (curAmt !== runAmt) {
          if (runAmt !== 0n) {
            emitSlabEntry(runAmt, x, xEnd, runStart, ys[yi] - 1n, slabEntries);
          }
          runAmt = curAmt;
          runStart = ys[yi];
        }
      }
      if (runAmt !== 0n) {
        emitSlabEntry(runAmt, x, xEnd, runStart, ys[U - 1] - 1n, slabEntries);
      }

      for (const [amt, ownershipTimes] of slabEntries.entries()) {
        const entry: RawBalanceGroupEntry = { tokenIds: [{ start: x, end: xEnd }], ownershipTimes };
        const group = byAmount.get(amt);
        if (group) group.push(entry);
        else byAmount.set(amt, [entry]);
      }
    }
  } else {
    // Sparse Y path for large distinct Y counts: O(1) bitset toggle + O(K) ascending iteration
    // via a 2-level Uint32Array hierarchical bitset (eliminates O(K log K) sorting per X-slab).
    const diff: bigint[] = new Array(U).fill(0n);
    const wordCount = (U + 31) >>> 5;
    const superCount = (wordCount + 31) >>> 5;
    const words = new Uint32Array(wordCount);
    const superWords = new Uint32Array(superCount);
    const slabEntries = new Map<bigint, RangeBigInt[]>();
    let activeCount = 0;

    const addDiff = (pos: number, delta: bigint) => {
      const prev = diff[pos];
      const next = prev + delta;
      diff[pos] = next;
      if (prev === 0n && next !== 0n) {
        activeCount++;
        const w = pos >>> 5;
        words[w] |= 1 << (pos & 31);
        superWords[w >>> 5] |= 1 << (w & 31);
      } else if (prev !== 0n && next === 0n) {
        activeCount--;
        const w = pos >>> 5;
        const nw = words[w] & ~(1 << (pos & 31));
        words[w] = nw;
        if (nw === 0) {
          superWords[w >>> 5] &= ~(1 << (w & 31));
        }
      }
    };

    let idx = 0;
    while (idx < evLen) {
      const x = events[idx].x;
      while (idx < evLen && events[idx].x === x) {
        const ev = events[idx];
        addDiff(ev.y0, ev.w);
        addDiff(ev.y1, -ev.w);
        idx++;
      }
      if (idx >= evLen) break;
      const nextX = events[idx].x;
      if (x >= nextX || activeCount === 0) continue;
      const xEnd = nextX - 1n;

      slabEntries.clear();
      let curAmt = 0n;
      let prevYi = -1;
      for (let s = 0; s < superCount; s++) {
        let sw = superWords[s] | 0;
        // complexity-ok: 2-level bitset visits only non-zero Y-diff positions in ascending order (O(K), zero sort)
        while (sw !== 0) {
          const slsb = sw & -sw;
          const sb = 31 - Math.clz32(slsb);
          sw ^= slsb;
          const w = (s << 5) | sb;
          let bw = words[w] | 0;
          // complexity-ok: extracts each set bit in O(1) via clz32
          while (bw !== 0) {
            const blsb = bw & -bw;
            const bb = 31 - Math.clz32(blsb);
            bw ^= blsb;
            const yi = (w << 5) | bb;
            if (prevYi !== -1) {
              curAmt += diff[prevYi];
              if (checkUnderflow && curAmt < 0n) {
                throw new Error('Underflow when subtracting uint64s');
              }
              if (curAmt !== 0n) {
                emitSlabEntry(curAmt, x, xEnd, ys[prevYi], ys[yi] - 1n, slabEntries);
              }
            }
            prevYi = yi;
          }
        }
      }

      for (const [amt, ownershipTimes] of slabEntries.entries()) {
        const entry: RawBalanceGroupEntry = { tokenIds: [{ start: x, end: xEnd }], ownershipTimes };
        const group = byAmount.get(amt);
        if (group) group.push(entry);
        else byAmount.set(amt, [entry]);
      }
    }
  }

  return byAmount;
}

/**
 * Zero-output sweep-line predicate: verifies that every point (tokenId, time) satisfies
 * `predicate(curAmt)` (e.g. `curAmt === 0n` for equality or `curAmt >= 0n` for threshold).
 * Returns false immediately upon the first violating slab without allocating Balance objects.
 */
function checkSweepInvariant2D(rects: Rect2D[], mode: 'allZero' | 'allNonNegative'): boolean {
  const numRects = rects.length;
  if (numRects === 0) return true;

  const firstOStart = rects[0].oStart;
  const firstOEnd = rects[0].oEnd;
  let singleTimeWindow = true;
  for (let i = 1; i < numRects; i++) {
    if (rects[i].oStart !== firstOStart || rects[i].oEnd !== firstOEnd) {
      singleTimeWindow = false;
      break;
    }
  }

  if (singleTimeWindow) {
    const events: Array<{ x: bigint; w: bigint }> = new Array(numRects * 2);
    for (let i = 0; i < numRects; i++) {
      const r = rects[i];
      events[i * 2] = { x: r.tStart, w: r.amount };
      events[i * 2 + 1] = { x: r.tEnd + 1n, w: -r.amount };
    }
    events.sort((a, b) => (a.x < b.x ? -1 : a.x > b.x ? 1 : 0));

    let curAmt = 0n;
    const evLen = events.length;
    let idx = 0;
    while (idx < evLen) {
      const x = events[idx].x;
      while (idx < evLen && events[idx].x === x) {
        curAmt += events[idx].w;
        idx++;
      }
      if (idx >= evLen) break;
      if (x >= events[idx].x) continue;
      if (mode === 'allZero' ? curAmt !== 0n : curAmt < 0n) return false;
    }
    return true;
  }

  const rawYs: bigint[] = new Array(numRects * 2);
  for (let i = 0; i < numRects; i++) {
    rawYs[i * 2] = rects[i].oStart;
    rawYs[i * 2 + 1] = rects[i].oEnd + 1n;
  }
  rawYs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const ys: bigint[] = [rawYs[0]];
  for (let i = 1; i < rawYs.length; i++) {
    if (rawYs[i] !== rawYs[i - 1]) ys.push(rawYs[i]);
  }
  const U = ys.length;
  const yToIdx = new Map<bigint, number>();
  for (let i = 0; i < U; i++) yToIdx.set(ys[i], i);

  const events: Array<{ x: bigint; y0: number; y1: number; w: bigint }> = new Array(numRects * 2);
  for (let i = 0; i < numRects; i++) {
    const r = rects[i];
    events[i * 2] = { x: r.tStart, y0: yToIdx.get(r.oStart)!, y1: yToIdx.get(r.oEnd + 1n)!, w: r.amount };
    events[i * 2 + 1] = { x: r.tEnd + 1n, y0: yToIdx.get(r.oStart)!, y1: yToIdx.get(r.oEnd + 1n)!, w: -r.amount };
  }
  // Tie-break by (y0, y1) so matching opposite-sign rectangles (e.g. equal balances) cancel in O(1)
  events.sort((a, b) => (a.x < b.x ? -1 : a.x > b.x ? 1 : a.y0 - b.y0 || a.y1 - b.y1));

  const evLen = events.length;
  const M = U - 1;
  if (M <= 0) return true;

  if (U <= 32) {
    const diff: bigint[] = new Array(U).fill(0n);
    let idx = 0;
    while (idx < evLen) {
      const x = events[idx].x;
      while (idx < evLen && events[idx].x === x) {
        const ev = events[idx];
        const y0 = ev.y0;
        const y1 = ev.y1;
        let w = ev.w;
        idx++;
        // complexity-ok: single forward scan coalescing identical (x, y0, y1) events
        while (idx < evLen && events[idx].x === x && events[idx].y0 === y0 && events[idx].y1 === y1) {
          w += events[idx].w;
          idx++;
        }
        if (w !== 0n) {
          diff[y0] += w;
          diff[y1] -= w;
        }
      }
      if (idx >= evLen) break;
      if (x >= events[idx].x) continue;

      let curAmt = 0n;
      // complexity-ok: bounded tiny Y-count fast path (U <= 32)
      for (let yi = 0; yi < M; yi++) {
        curAmt += diff[yi];
        if (mode === 'allZero' ? curAmt !== 0n : curAmt < 0n) return false;
      }
    }
    return true;
  }

  // Lazily allocated tag-permanent range-add min/max segment tree over [0, M - 1]:
  // - Matching opposite-sign events coalesce to 0n before touching the tree (zero tree alloc when identical).
  // - Non-zero updates run in O(log U) with O(1) global slab invariant check (total O(N log N)).
  let minTree: bigint[] | null = null;
  let maxTree: bigint[] | null = null;
  let lazy: bigint[] | null = null;

  const rangeAdd = (node: number, nl: number, nr: number, ql: number, qr: number, val: bigint) => {
    const mn = minTree!;
    const mx = maxTree!;
    const lzArr = lazy!;
    if (ql <= nl && nr <= qr) {
      mn[node] += val;
      mx[node] += val;
      lzArr[node] += val;
      return;
    }
    const mid = (nl + nr) >>> 1;
    const left = node << 1;
    const right = left | 1;
    if (ql <= mid) rangeAdd(left, nl, mid, ql, qr, val);
    if (qr > mid) rangeAdd(right, mid + 1, nr, ql, qr, val);
    const lMin = mn[left];
    const rMin = mn[right];
    const lMax = mx[left];
    const rMax = mx[right];
    const lz = lzArr[node];
    mn[node] = (lMin < rMin ? lMin : rMin) + lz;
    mx[node] = (lMax > rMax ? lMax : rMax) + lz;
  };

  let idx = 0;
  while (idx < evLen) {
    const x = events[idx].x;
    while (idx < evLen && events[idx].x === x) {
      const ev = events[idx];
      const y0 = ev.y0;
      const y1 = ev.y1;
      let w = ev.w;
      idx++;
      // complexity-ok: single forward scan coalescing identical (x, y0, y1) events
      while (idx < evLen && events[idx].x === x && events[idx].y0 === y0 && events[idx].y1 === y1) {
        w += events[idx].w;
        idx++;
      }
      if (w !== 0n && y0 < y1) {
        if (minTree === null) {
          const treeLen = M * 4;
          minTree = new Array(treeLen).fill(0n);
          maxTree = new Array(treeLen).fill(0n);
          lazy = new Array(treeLen).fill(0n);
        }
        rangeAdd(1, 0, M - 1, y0, y1 - 1, w);
      }
    }
    if (idx >= evLen) break;
    if (x >= events[idx].x || minTree === null) continue;

    if (mode === 'allZero' ? minTree[1] !== 0n || maxTree![1] !== 0n : minTree[1] < 0n) {
      return false;
    }
  }
  return true;
}

function applyBalancesDelta2D<T extends NumberType>(
  existingBalances: iBalance<T>[],
  deltaBalances: iBalance<T>[],
  mode: 'add' | 'subtract',
  allowUnderflow: boolean
): BalanceArray<T> {
  if (deltaBalances.length === 0) {
    return BalanceArray.From(existingBalances);
  }

  // O(1) fast path for single-entry + single-entry with single tokenId range & identical single ownershipTime range
  if (existingBalances.length === 1 && deltaBalances.length === 1) {
    const b1 = existingBalances[0];
    const b2 = deltaBalances[0];
    if (
      b1 &&
      typeof b1 === 'object' &&
      b2 &&
      typeof b2 === 'object' &&
      b1.tokenIds?.length === 1 &&
      b1.ownershipTimes?.length === 1 &&
      b2.tokenIds?.length === 1 &&
      b2.ownershipTimes?.length === 1 &&
      typeof b1.amount === typeof b2.amount
    ) {
      const amt1 = typeof b1.amount === 'bigint' ? (b1.amount as unknown as bigint) : BigInt(b1.amount);
      const amt2 = typeof b2.amount === 'bigint' ? (b2.amount as unknown as bigint) : BigInt(b2.amount);
      if (amt1 > 0n && amt2 > 0n) {
        const t1 = b1.tokenIds[0];
        const o1 = b1.ownershipTimes[0];
        const t2 = b2.tokenIds[0];
        const o2 = b2.ownershipTimes[0];
        if (t1 && o1 && t2 && o2) {
          const t1s = typeof t1.start === 'bigint' ? (t1.start as unknown as bigint) : BigInt(t1.start);
          const t1e = typeof t1.end === 'bigint' ? (t1.end as unknown as bigint) : BigInt(t1.end);
          const o1s = typeof o1.start === 'bigint' ? (o1.start as unknown as bigint) : BigInt(o1.start);
          const o1e = typeof o1.end === 'bigint' ? (o1.end as unknown as bigint) : BigInt(o1.end);
          const t2s = typeof t2.start === 'bigint' ? (t2.start as unknown as bigint) : BigInt(t2.start);
          const t2e = typeof t2.end === 'bigint' ? (t2.end as unknown as bigint) : BigInt(t2.end);
          const o2s = typeof o2.start === 'bigint' ? (o2.start as unknown as bigint) : BigInt(o2.start);
          const o2e = typeof o2.end === 'bigint' ? (o2.end as unknown as bigint) : BigInt(o2.end);

          if (t1s <= t1e && t2s <= t2e && o1s <= o1e && o1s === o2s && o1e === o2e) {
            const convert = getConverterFunction(b1.amount);
            if (mode === 'add') {
              // Exact same token range
              if (t1s === t2s && t1e === t2e) {
                const out = new BalanceArray<T>(1);
                out[0] = makeSingleBalanceFast(amt1 + amt2, t1s, t1e, o1s, o1e, convert);
                return out;
              }
              // Disjoint (including adjacent)
              if (t1e < t2s || t2e < t1s) {
                if (amt1 === amt2) {
                  const out = new BalanceArray<T>(1);
                  if (t1e + 1n === t2s) {
                    out[0] = makeSingleBalanceFast(amt1, t1s, t2e, o1s, o1e, convert);
                  } else if (t2e + 1n === t1s) {
                    out[0] = makeSingleBalanceFast(amt1, t2s, t1e, o1s, o1e, convert);
                  } else if (t1s < t2s) {
                    out[0] = makeTwoTokenBalanceFast(amt1, t1s, t1e, t2s, t2e, o1s, o1e, convert);
                  } else {
                    out[0] = makeTwoTokenBalanceFast(amt1, t2s, t2e, t1s, t1e, o1s, o1e, convert);
                  }
                  return out;
                }
                const out = new BalanceArray<T>(2);
                const balA = makeSingleBalanceFast(amt1, t1s, t1e, o1s, o1e, convert);
                const balB = makeSingleBalanceFast(amt2, t2s, t2e, o1s, o1e, convert);
                if (amt1 < amt2) {
                  out[0] = balA;
                  out[1] = balB;
                } else {
                  out[0] = balB;
                  out[1] = balA;
                }
                return out;
              }
              // Overlapping: [ovS, ovE] has amt1 + amt2; up to 2 overhangs
              const ovS = t1s > t2s ? t1s : t2s;
              const ovE = t1e < t2e ? t1e : t2e;
              const hasLeft1 = t1s < ovS;
              const hasLeft2 = t2s < ovS;
              const hasRight1 = ovE < t1e;
              const hasRight2 = ovE < t2e;
              const ovBal = makeSingleBalanceFast(amt1 + amt2, ovS, ovE, o1s, o1e, convert);

              if (hasLeft1 && hasRight1) {
                const out = new BalanceArray<T>(2);
                out[0] = makeTwoTokenBalanceFast(amt1, t1s, ovS - 1n, ovE + 1n, t1e, o1s, o1e, convert);
                out[1] = ovBal;
                return out;
              }
              if (hasLeft2 && hasRight2) {
                const out = new BalanceArray<T>(2);
                out[0] = makeTwoTokenBalanceFast(amt2, t2s, ovS - 1n, ovE + 1n, t2e, o1s, o1e, convert);
                out[1] = ovBal;
                return out;
              }
              if ((hasLeft1 || hasRight1) && (hasLeft2 || hasRight2)) {
                const r1s = hasLeft1 ? t1s : ovE + 1n;
                const r1e = hasLeft1 ? ovS - 1n : t1e;
                const r2s = hasLeft2 ? t2s : ovE + 1n;
                const r2e = hasLeft2 ? ovS - 1n : t2e;
                if (amt1 === amt2) {
                  const out = new BalanceArray<T>(2);
                  out[0] =
                    r1s < r2s
                      ? makeTwoTokenBalanceFast(amt1, r1s, r1e, r2s, r2e, o1s, o1e, convert)
                      : makeTwoTokenBalanceFast(amt1, r2s, r2e, r1s, r1e, o1s, o1e, convert);
                  out[1] = ovBal;
                  return out;
                }
                const out = new BalanceArray<T>(3);
                const rem1 = makeSingleBalanceFast(amt1, r1s, r1e, o1s, o1e, convert);
                const rem2 = makeSingleBalanceFast(amt2, r2s, r2e, o1s, o1e, convert);
                if (amt1 < amt2) {
                  out[0] = rem1;
                  out[1] = rem2;
                } else {
                  out[0] = rem2;
                  out[1] = rem1;
                }
                out[2] = ovBal;
                return out;
              }
              // Exactly one overhang
              const out = new BalanceArray<T>(2);
              if (hasLeft1) out[0] = makeSingleBalanceFast(amt1, t1s, ovS - 1n, o1s, o1e, convert);
              else if (hasRight1) out[0] = makeSingleBalanceFast(amt1, ovE + 1n, t1e, o1s, o1e, convert);
              else if (hasLeft2) out[0] = makeSingleBalanceFast(amt2, t2s, ovS - 1n, o1s, o1e, convert);
              else out[0] = makeSingleBalanceFast(amt2, ovE + 1n, t2e, o1s, o1e, convert);
              out[1] = ovBal;
              return out;
            } else if (t1s <= t2s && t2e <= t1e) {
              // Subtract where delta is completely inside existing
              if (amt1 < amt2) {
                if (!allowUnderflow) throw new Error('Underflow when subtracting uint64s');
              } else {
                const remAmt = amt1 - amt2;
                const hasLeft = t1s < t2s;
                const hasRight = t2e < t1e;
                if (remAmt === 0n) {
                  if (!hasLeft && !hasRight) return new BalanceArray<T>();
                  const out = new BalanceArray<T>(1);
                  if (hasLeft && hasRight) {
                    out[0] = makeTwoTokenBalanceFast(amt1, t1s, t2s - 1n, t2e + 1n, t1e, o1s, o1e, convert);
                  } else if (hasLeft) {
                    out[0] = makeSingleBalanceFast(amt1, t1s, t2s - 1n, o1s, o1e, convert);
                  } else {
                    out[0] = makeSingleBalanceFast(amt1, t2e + 1n, t1e, o1s, o1e, convert);
                  }
                  return out;
                }
                if (!hasLeft && !hasRight) {
                  const out = new BalanceArray<T>(1);
                  out[0] = makeSingleBalanceFast(remAmt, t2s, t2e, o1s, o1e, convert);
                  return out;
                }
                const out = new BalanceArray<T>(2);
                out[0] = makeSingleBalanceFast(remAmt, t2s, t2e, o1s, o1e, convert);
                if (hasLeft && hasRight) {
                  out[1] = makeTwoTokenBalanceFast(amt1, t1s, t2s - 1n, t2e + 1n, t1e, o1s, o1e, convert);
                } else if (hasLeft) {
                  out[1] = makeSingleBalanceFast(amt1, t1s, t2s - 1n, o1s, o1e, convert);
                } else {
                  out[1] = makeSingleBalanceFast(amt1, t2e + 1n, t1e, o1s, o1e, convert);
                }
                return out;
              }
            } else if (!allowUnderflow) {
              throw new Error('Underflow when subtracting uint64s');
            }
          }
        }
      }
    }
  }

  let sampleType: string | undefined = existingBalances.length > 0 ? typeof existingBalances[0].amount : undefined;
  const convert = getConverterFunction(existingBalances.length > 0 ? existingBalances[0].amount : deltaBalances[0].amount);

  // Validate all deltas in exact order and detect rare legacy corner cases
  let deltaHasNegative = false;
  for (let dIdx = 0; dIdx < deltaBalances.length; dIdx++) {
    const deltaBal = deltaBalances[dIdx];
    if (deltaBal.tokenIds.length === 0) {
      throw new Error('invalid idRanges');
    }

    if (sampleType !== undefined && typeof deltaBal.amount !== sampleType) {
      throw new Error(mode === 'add' ? 'mismatched types for uint64 addition' : 'mismatched types for uint64 subtraction');
    }
    if (sampleType === undefined) {
      sampleType = typeof deltaBal.amount;
    }

    if (deltaBal.ownershipTimes.length === 0) {
      continue;
    }

    const delta = BigInt(deltaBal.amount);
    if (mode === 'add' && delta < 0n) {
      throw new Error('Negative inputs are not allowed for uint64 addition');
    }
    if (delta < 0n) {
      deltaHasNegative = true;
    }
  }

  let existingHasZero = false;
  let existingHasNeg = false;
  const rects: Rect2D[] = [];

  for (let bIdx = 0; bIdx < existingBalances.length; bIdx++) {
    const bal = existingBalances[bIdx];
    if (!bal || typeof bal !== 'object') continue;
    const amt = BigInt(bal.amount);
    if (amt === 0n) existingHasZero = true;
    else if (amt < 0n) existingHasNeg = true;
    const tRanges = normalizeRanges2D(bal.tokenIds);
    const oRanges = normalizeRanges2D(bal.ownershipTimes);
    for (let i = 0; i < tRanges.length; i++) {
      const tr = tRanges[i];
      for (let j = 0; j < oRanges.length; j++) {
        const or = oRanges[j];
        rects.push({ tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: amt });
      }
    }
  }

  // Rare edge cases (untouched 0n slots in existingBalances, or negative inputs in strict subtract)
  if (existingHasZero || (mode === 'subtract' && !allowUnderflow && (existingHasNeg || deltaHasNegative))) {
    return applyBalancesDelta2DLegacy(existingBalances, deltaBalances, mode, allowUnderflow, convert);
  }

  const sign = mode === 'add' ? 1n : -1n;
  for (let dIdx = 0; dIdx < deltaBalances.length; dIdx++) {
    const deltaBal = deltaBalances[dIdx];
    if (deltaBal.ownershipTimes.length === 0) continue;
    const w = BigInt(deltaBal.amount) * sign;
    if (w === 0n) continue;

    const tRanges = normalizeRanges2D(deltaBal.tokenIds);
    const oRanges = normalizeRanges2D(deltaBal.ownershipTimes);
    for (let ti = 0; ti < tRanges.length; ti++) {
      const tr = tRanges[ti];
      for (let oi = 0; oi < oRanges.length; oi++) {
        const or = oRanges[oi];
        rects.push({ tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: w });
      }
    }
  }

  if (rects.length === 0) {
    return new BalanceArray<T>();
  }

  const byAmount = sweepRects2D(rects, mode === 'subtract' && !allowUnderflow);
  const amounts = Array.from(byAmount.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const newBalances = new BalanceArray<T>();
  for (let ai = 0; ai < amounts.length; ai++) {
    const amt = amounts[ai];
    const mergedEntries = mergeSameAmountRawEntries(byAmount.get(amt)!, true);
    for (let j = 0; j < mergedEntries.length; j++) {
      Array.prototype.push.call(newBalances, rawEntryToBalance(amt, mergedEntries[j].tokenIds, mergedEntries[j].ownershipTimes, convert));
    }
  }

  return newBalances;
}

/**
 * Balance is used to represent a balance of a token.
 * A user owns x(amount) of the token IDs (tokenIds) from a specific collection (collectionId) for a range of times (ownershipTimes).
 *
 * @category Balances
 *
 * @see [BitBadges Documentation - Balances](https://docs.bitbadges.io/token-standard/concepts/balances)
 */
export class Balance<T extends NumberType> extends BaseNumberTypeClass<Balance<T>> implements iBalance<T> {
  amount: T;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;

  constructor(balance: iBalance<T>) {
    super();
    this.amount = balance.amount;
    this.tokenIds = UintRangeArray.From(balance.tokenIds);
    this.ownershipTimes = UintRangeArray.From(balance.ownershipTimes);
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  clone(): Balance<T> {
    if (this.constructor !== Balance) return super.clone();
    const bal = Object.create(Balance.prototype) as Balance<T>;
    bal.amount = this.amount;
    bal.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    bal.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    return bal;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): Balance<U> {
    const bal = Object.create(Balance.prototype) as Balance<U>;
    bal.amount = convertFunction(this.amount);
    bal.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    bal.ownershipTimes =
      this.ownershipTimes?.constructor === UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    return bal;
  }

  toProto(): prototokenization.Balance {
    return new prototokenization.Balance(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): Balance<U> {
    return Balance.fromProto(prototokenization.Balance.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): Balance<U> {
    return Balance.fromProto(prototokenization.Balance.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.Balance, convertFunction: (item: NumberType) => U): Balance<U> {
    return new Balance<U>({
      amount: convertFunction(BigInt(item.amount)),
      tokenIds: item.tokenIds.map((b) => UintRange.fromProto(b, convertFunction)),
      ownershipTimes: item.ownershipTimes.map((b) => UintRange.fromProto(b, convertFunction))
    });
  }

  toArray(): BalanceArray<T> {
    const out = new BalanceArray<T>(1);
    out[0] = this.clone();
    return out;
  }
}

/**
 * Applys increments to balances. Returns a new BalanceArray with the incremented balances.
 *
 * @remarks
 * Can also be used via the applyIncrements method on {@link BalanceArray}
 *
 * @category Balances
 */
export const applyIncrementsToBalances = <T extends NumberType>(
  startBalances: iBalance<T>[],
  incrementTokenIdsBy: T,
  incrementOwnershipTimesBy: T,
  numIncrements: T,
  durationFromTimestamp: T,
  blockTime: T
) => {
  const tokenIdsIncrement = castNumberType(incrementTokenIdsBy, BigInt(incrementTokenIdsBy) * BigInt(numIncrements));
  const ownershipTimesIncrement = castNumberType(incrementOwnershipTimesBy, BigInt(incrementOwnershipTimesBy) * BigInt(numIncrements));
  const useDuration = BigInt(durationFromTimestamp) > 0n;
  const durationEnd = useDuration ? safeSubtract(safeAdd(blockTime, durationFromTimestamp), castNumberType(blockTime, 1n)) : blockTime;

  const balancesToReturn = new BalanceArray<T>();
  for (let i = 0; i < startBalances.length; i++) {
    const x = startBalances[i];
    Array.prototype.push.call(
      balancesToReturn,
      new Balance({
        ...x,
        tokenIds: x.tokenIds.map((y) => ({
          start: safeAdd(y.start, tokenIdsIncrement),
          end: safeAdd(y.end, tokenIdsIncrement)
        })),
        ownershipTimes: useDuration
          ? [{ start: blockTime, end: durationEnd }]
          : x.ownershipTimes.map((y) => ({
              start: safeAdd(y.start, ownershipTimesIncrement),
              end: safeAdd(y.end, ownershipTimesIncrement)
            }))
      })
    );
  }

  return balancesToReturn;
};

function rangesContainBigInt<T extends NumberType>(ranges: iUintRange<T>[] | null | undefined, target: bigint): boolean {
  if (!ranges) return false;
  const len = ranges.length;
  if (len === 0) return false;
  const r0 = ranges[0];
  if (r0 && typeof r0 === 'object' && typeof r0.start === 'bigint' && typeof r0.end === 'bigint') {
    for (let i = 0; i < len; i++) {
      const r = ranges[i];
      if (r && typeof r === 'object' && (r.start as unknown as bigint) <= target && target <= (r.end as unknown as bigint)) {
        return true;
      }
    }
    return false;
  }
  for (let i = 0; i < len; i++) {
    const r = ranges[i];
    if (r && typeof r === 'object' && BigInt(r.start) <= target && target <= BigInt(r.end)) {
      return true;
    }
  }
  return false;
}

/**
 * Find the balance amount for a specific token ID at a specific time within a set of balances. Returns x0 if not found.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @param id - The Token ID to search for.
 * @param time - The time to search for.
 * @param balances - The set of balances to search.
 * @category Balances
 */
export const getBalanceForIdAndTime = <T extends NumberType>(id: T, time: T, balances: iBalance<T>[]) => {
  const convertFunction = getConverterFunction(id);
  if (!balances) return convertFunction(0n);
  const idBig = BigInt(id);
  const timeBig = BigInt(time);
  let amount = 0n;
  for (let i = 0; i < balances.length; i++) {
    const balance = balances[i];
    if (!balance || typeof balance !== 'object') continue;
    if (rangesContainBigInt(balance.tokenIds, idBig) && rangesContainBigInt(balance.ownershipTimes, timeBig)) {
      amount += BigInt(balance.amount);
    }
  }
  return convertFunction(amount);
};

/**
 * Returns the balance amount for a specific token ID at the current time (Date.now()).
 * Convenience wrapper around {@link getBalanceForIdAndTime}.
 *
 * @param id - The token ID to search for.
 * @param balances - The set of balances to search.
 * @category Balances
 */
export const getBalanceForIdNow = <T extends NumberType>(id: T, balances: iBalance<T>[]) => {
  const convertFunction = getConverterFunction(id);
  return getBalanceForIdAndTime(id, convertFunction(BigInt(Date.now())) as T, balances);
};

/**
 * Returns all matching balances for a specific token ID. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function getBalancesForId<T extends NumberType>(tokenId: T, balances: iBalance<T>[]): BalanceArray<T> {
  const matchingBalances = new BalanceArray<T>();
  if (!balances) return matchingBalances;
  const idBig = BigInt(tokenId);

  for (let i = 0; i < balances.length; i++) {
    const balance = balances[i];
    if (!balance || typeof balance !== 'object') continue;
    if (rangesContainBigInt(balance.tokenIds, idBig)) {
      Array.prototype.push.call(
        matchingBalances,
        new Balance({
          ...balance,
          tokenIds: [{ start: tokenId, end: tokenId }]
        })
      );
    }
  }

  return matchingBalances;
}

/**
 * Returns all matching balances for a specific time via a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function getBalancesForTime<T extends NumberType>(time: T, balances: iBalance<T>[]): BalanceArray<T> {
  const matchingBalances = new BalanceArray<T>();
  if (!balances) return matchingBalances;
  const timeBig = BigInt(time);

  for (let i = 0; i < balances.length; i++) {
    const balance = balances[i];
    if (!balance || typeof balance !== 'object') continue;
    if (rangesContainBigInt(balance.ownershipTimes, timeBig)) {
      Array.prototype.push.call(matchingBalances, new Balance(balance));
    }
  }

  return matchingBalances;
}

/**
 * Filters out all balances with amount == 0. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function filterZeroBalances<T extends NumberType>(balances: iBalance<T>[]) {
  const newBalances = new BalanceArray<T>();
  if (!balances) return newBalances;
  for (let i = 0; i < balances.length; i++) {
    const balance = balances[i];
    if (
      balance &&
      typeof balance === 'object' &&
      BigInt(balance.amount) > 0 &&
      (balance.tokenIds?.length ?? 0) > 0 &&
      (balance.ownershipTimes?.length ?? 0) > 0
    ) {
      const built = new Balance(balance);
      if (built.tokenIds.length > 0 && built.ownershipTimes.length > 0) {
        Array.prototype.push.call(newBalances, built);
      }
    }
  }

  return newBalances;
}

/**
 * Returns true if some balances exceed the specified threshold balances.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
function doBalancesExceedThresholdCore<T extends NumberType, U extends NumberType>(
  balances: iBalance<T>[] | null | undefined,
  thresholdBalances: iBalance<U>[] | null | undefined,
  enforceSameNumberType: boolean
): boolean {
  if (!balances || balances.length === 0) {
    return false;
  }

  const safeThreshold = thresholdBalances ?? [];
  let sampleType: string | undefined = undefined;
  let hasSpecial = false;
  const rects: Rect2D[] = [];

  for (let i = 0; i < safeThreshold.length; i++) {
    const bal = safeThreshold[i];
    if (!bal || typeof bal !== 'object') continue;
    if (sampleType === undefined) sampleType = typeof bal.amount;
    const amt = BigInt(bal.amount);
    if (amt <= 0n) hasSpecial = true;
    const tRanges = normalizeRanges2D(bal.tokenIds);
    const oRanges = normalizeRanges2D(bal.ownershipTimes);
    for (let ti = 0; ti < tRanges.length; ti++) {
      const tr = tRanges[ti];
      for (let oi = 0; oi < oRanges.length; oi++) {
        const or = oRanges[oi];
        rects.push({ tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: amt });
      }
    }
  }

  for (let i = 0; i < balances.length; i++) {
    const bal = balances[i];
    if (!bal || typeof bal !== 'object') continue;
    if (!bal.tokenIds || bal.tokenIds.length === 0) {
      return true; // subtractBalances would throw 'invalid idRanges'
    }
    if (enforceSameNumberType) {
      if (sampleType !== undefined && typeof bal.amount !== sampleType) {
        return true; // subtractBalances would throw mismatched types
      }
      if (sampleType === undefined) sampleType = typeof bal.amount;
    }
    if (!bal.ownershipTimes || bal.ownershipTimes.length === 0) continue;
    const amt = BigInt(bal.amount);
    if (amt < 0n) {
      hasSpecial = true;
      break;
    }
    if (amt === 0n) continue;
    const tRanges = normalizeRanges2D(bal.tokenIds);
    const oRanges = normalizeRanges2D(bal.ownershipTimes);
    for (let ti = 0; ti < tRanges.length; ti++) {
      const tr = tRanges[ti];
      for (let oi = 0; oi < oRanges.length; oi++) {
        const or = oRanges[oi];
        rects.push({ tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: -amt });
      }
    }
  }

  if (hasSpecial) {
    try {
      subtractBalances(
        enforceSameNumberType ? balances : (balances.map((b) => new Balance(b).convert(BigIntify)) as unknown as iBalance<T>[]),
        enforceSameNumberType
          ? (safeThreshold as unknown as iBalance<T>[])
          : (safeThreshold.map((b) => new Balance(b).convert(BigIntify)) as unknown as iBalance<T>[]),
        false
      );
      return false;
    } catch {
      return true;
    }
  }

  return !checkSweepInvariant2D(rects, 'allNonNegative');
}

export function doBalancesExceedThreshold<T extends NumberType>(balances: iBalance<T>[], thresholdBalances: iBalance<T>[]) {
  return doBalancesExceedThresholdCore(balances, thresholdBalances, true);
}

/**
 * Attempts to add a balance to the current amounts. Then, it checks if it exceeds some threshold.
 *
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}.
 * Note this function modifies the inputted currTallyBalances
 *
 * @category Balances
 */
export function addBalancesAndCheckIfExceedsThreshold<T extends NumberType>(
  currTally: iBalance<T>[],
  toAdd: iBalance<T>[],
  threshold: iBalance<T>[]
) {
  //If we transferAsMuchAsPossible, we need to increment the currTally by all that we can
  //We then need to return the updated toAdd
  currTally = addBalances(toAdd, currTally);

  //Check if we exceed the threshold; will underflow if we do exceed it
  const doExceed = doBalancesExceedThreshold(currTally, threshold);
  if (doExceed) {
    return true;
  }

  return false;
}

/**
 * Checks if two balances are equal. Flag to check if the balances with zero amounts should be checked as well.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
function areBalancesEqualCore<T extends NumberType, U extends NumberType>(
  expected: iBalance<T>[] | null | undefined,
  actual: iBalance<U>[] | null | undefined,
  checkZeroBalances: boolean,
  enforceSameNumberType: boolean
): boolean {
  const collectSide = (
    input: iBalance<any>[] | null | undefined,
    sign: 1n | -1n,
    outRects: Rect2D[]
  ): { hasNonZero: boolean; sampleType: string | undefined } => {
    let sampleType: string | undefined = undefined;
    let hasNonZero = false;
    if (!input) {
      return { hasNonZero, sampleType };
    }
    for (let i = 0; i < input.length; i++) {
      const bal = input[i];
      if (!bal || typeof bal !== 'object') continue;
      const amt = BigInt(bal.amount);
      const tLen = bal.tokenIds?.length ?? 0;
      const oLen = bal.ownershipTimes?.length ?? 0;

      if (!checkZeroBalances) {
        // Matches filterZeroBalances: drops amount <= 0 or empty tokenIds/ownershipTimes
        if (amt <= 0n || tLen === 0 || oLen === 0) continue;
      }

      if (tLen === 0) {
        throw new Error('invalid idRanges');
      }
      if (enforceSameNumberType) {
        if (sampleType !== undefined && typeof bal.amount !== sampleType) {
          throw new Error('mismatched types for uint64 addition');
        }
        if (sampleType === undefined) sampleType = typeof bal.amount;
      }
      if (oLen === 0) continue;
      if (amt < 0n) {
        throw new Error('Negative inputs are not allowed for uint64 addition');
      }
      if (amt === 0n) continue;

      hasNonZero = true;
      const tRanges = normalizeRanges2D(bal.tokenIds);
      const oRanges = normalizeRanges2D(bal.ownershipTimes);
      const w = amt * sign;
      for (let ti = 0; ti < tRanges.length; ti++) {
        const tr = tRanges[ti];
        for (let oi = 0; oi < oRanges.length; oi++) {
          const or = oRanges[oi];
          outRects.push({ tStart: tr.start, tEnd: tr.end, oStart: or.start, oEnd: or.end, amount: w });
        }
      }
    }
    return { hasNonZero, sampleType };
  };

  const rects: Rect2D[] = [];
  const expInfo = collectSide(expected, -1n, rects);
  const actInfo = collectSide(actual, 1n, rects);

  if (!expInfo.hasNonZero && !actInfo.hasNonZero) return true;
  if (!expInfo.hasNonZero || !actInfo.hasNonZero) return false;
  if (enforceSameNumberType && expInfo.sampleType !== actInfo.sampleType) {
    // Matches `try { subtractBalances(expected, actual, false) } catch { return false }`
    return false;
  }

  return checkSweepInvariant2D(rects, 'allZero');
}

export function areBalancesEqual<T extends NumberType>(expected: iBalance<T>[], actual: iBalance<T>[], checkZeroBalances: boolean) {
  return areBalancesEqualCore(expected, actual, checkZeroBalances, true);
}

/**
 * Updates the balance for what it currently is to newAmount.
 *
 * @remarks
 * Returns a new BalanceArray. Does not modify the original.
 *
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function updateBalances<T extends NumberType>(newBalance: iBalance<T>, balances: iBalance<T>[]): BalanceArray<T> {
  // deleteBalances never mutates `balances` and always returns a fresh BalanceArray of new Balance instances.
  const balanceArr = deleteBalances(newBalance.tokenIds, newBalance.ownershipTimes, balances);
  if (BigInt(newBalance.amount) === 0n) {
    return balanceArr;
  }

  balanceArr.push(newBalance);
  // cleanBalances returns a new BalanceArray already sorted ascending by BigInt(amount).
  return cleanBalances(balanceArr);
}

function getConverterFunctionForBalances<T extends NumberType>(balance: iBalance<T> | iBalance<T>[]): (item: NumberType) => T {
  if (Array.isArray(balance) && balance.length === 0) {
    throw new Error('invalid balance');
  }

  const balanceToCheck = Array.isArray(balance) ? balance[0] : balance;
  return getConverterFunction(balanceToCheck.amount);
}

/**
 * Adds the balanceToAdd to the existing balances. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function addBalance<T extends NumberType>(existingBalances: iBalance<T>[], balanceToAdd: iBalance<T>): BalanceArray<T> {
  return applyBalancesDelta2D(existingBalances, [balanceToAdd], 'add', false);
}

/**
 * Adds multiple balances to the existing balances. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function addBalances<T extends NumberType>(balancesToAdd: iBalance<T>[], balances: iBalance<T>[]): BalanceArray<T> {
  return applyBalancesDelta2D(balances, balancesToAdd, 'add', false);
}

/**
 * Subtracts the balanceToRemove from the existing balances. Returns a new BalanceArray.
 *
 * Throws an error if the balances underflow.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function subtractBalance<T extends NumberType>(
  balances: iBalance<T>[],
  balanceToRemove: iBalance<T>,
  allowUnderflow?: boolean
): BalanceArray<T> {
  return applyBalancesDelta2D(balances, [balanceToRemove], 'subtract', !!allowUnderflow);
}

/**
 * Subtracts multiple balances from the existing balances. Returns a new BalanceArray.
 *
 * Throws an error if the balances underflow.
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function subtractBalances<T extends NumberType>(
  balancesToSubtract: iBalance<T>[],
  balances: iBalance<T>[],
  allowUnderflow?: boolean
): BalanceArray<T> {
  return applyBalancesDelta2D(balances, balancesToSubtract, 'subtract', !!allowUnderflow);
}

const getRectTStart = (r: Rect2D): bigint => r.tStart;
const getRectTEnd = (r: Rect2D): bigint => r.tEnd;

/**
 * Gets the balances for specified ID ranges.
 *
 * Returns a BalanceArray.From<T> where only the specified ID ranges and their balances are included.
 * Sets balance amount == 0 objects for IDs that are not found.
 *
 * @remarks
 * Returns a new object but also modifies the original.
 *
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function getBalancesForIds<T extends NumberType>(idRanges: iUintRange<T>[], times: iUintRange<T>[], balances: iBalance<T>[]): BalanceArray<T> {
  if (idRanges.length === 0) {
    throw new Error('invalid idRanges');
  }
  const convertFunction = getConverterFunction(idRanges[0].start);

  const fetched = new BalanceArray<T>();
  const initialCount = idRanges.length * times.length;
  if (initialCount === 0) {
    return fetched;
  }

  // Adaptive flat-array fast path for small initial queries (<= 16 rects): avoids randomized treap
  // allocation/traversal overhead while the active remaining set stays <= 32, and upgrades seamlessly
  // to OrderedIntervalList if fragmentation exceeds 32 rects so worst-case complexity stays O((Q+B+K) log(Q+B)).
  if (initialCount <= 16) {
    let remainingToFetch: Rect2D[] = [];
    let minQT = typeof idRanges[0].start === 'bigint' ? (idRanges[0].start as unknown as bigint) : BigInt(idRanges[0].start);
    let maxQT = typeof idRanges[0].end === 'bigint' ? (idRanges[0].end as unknown as bigint) : BigInt(idRanges[0].end);
    let minQO = typeof times[0].start === 'bigint' ? (times[0].start as unknown as bigint) : BigInt(times[0].start);
    let maxQO = typeof times[0].end === 'bigint' ? (times[0].end as unknown as bigint) : BigInt(times[0].end);

    for (let i = 0; i < idRanges.length; i++) {
      const tr = idRanges[i];
      const tStart = typeof tr.start === 'bigint' ? (tr.start as unknown as bigint) : BigInt(tr.start);
      const tEnd = typeof tr.end === 'bigint' ? (tr.end as unknown as bigint) : BigInt(tr.end);
      if (tStart < minQT) minQT = tStart;
      if (tEnd > maxQT) maxQT = tEnd;
      // complexity-ok: bounded small-input fast path (idRanges.length * times.length <= 16)
      for (let j = 0; j < times.length; j++) {
        const or = times[j];
        const oStart = typeof or.start === 'bigint' ? (or.start as unknown as bigint) : BigInt(or.start);
        const oEnd = typeof or.end === 'bigint' ? (or.end as unknown as bigint) : BigInt(or.end);
        if (oStart < minQO) minQO = oStart;
        if (oEnd > maxQO) maxQO = oEnd;
        remainingToFetch.push({ tStart, tEnd, oStart, oEnd, amount: 0n });
      }
    }

    const overlaps: Rect2D[] = [];
    let remainingList: OrderedIntervalList<Rect2D> | null = null;

    for (let bIdx = 0; bIdx < balances.length; bIdx++) {
      const balanceObj = balances[bIdx];
      const amt = typeof balanceObj.amount === 'bigint' ? (balanceObj.amount as unknown as bigint) : BigInt(balanceObj.amount);
      const bTokenIds = balanceObj.tokenIds;
      const bTimes = balanceObj.ownershipTimes;
      for (let i = 0; i < bTokenIds.length; i++) {
        const tr = bTokenIds[i];
        const tStart = typeof tr.start === 'bigint' ? (tr.start as unknown as bigint) : BigInt(tr.start);
        const tEnd = typeof tr.end === 'bigint' ? (tr.end as unknown as bigint) : BigInt(tr.end);
        if (tEnd < minQT || tStart > maxQT) continue;
        // complexity-ok: bounded <= 32 flat array or dynamically upgraded to OrderedIntervalList
        for (let j = 0; j < bTimes.length; j++) {
          const or = bTimes[j];
          const oStart = typeof or.start === 'bigint' ? (or.start as unknown as bigint) : BigInt(or.start);
          const oEnd = typeof or.end === 'bigint' ? (or.end as unknown as bigint) : BigInt(or.end);
          if (oEnd < minQO || oStart > maxQO) continue;

          if (remainingList === null) {
            const currRect: Rect2D = { tStart, tEnd, oStart, oEnd, amount: amt };
            const nextRemaining: Rect2D[] = [];
            // complexity-ok: bounded flat array (remainingToFetch.length <= 32)
            for (let k = 0; k < remainingToFetch.length; k++) {
              const ov = subtractRect2D(remainingToFetch[k], currRect, nextRemaining);
              if (ov !== null) {
                ov.amount = amt;
                overlaps.push(ov);
              }
            }
            remainingToFetch = nextRemaining;
            if (remainingToFetch.length === 0) break;
            if (remainingToFetch.length > 32) {
              remainingList = new OrderedIntervalList<Rect2D>();
              for (let k = 0; k < remainingToFetch.length; k++) {
                const rr = remainingToFetch[k];
                remainingList.append(rr.tStart, rr.tEnd, rr);
              }
              remainingToFetch = [];
            }
          } else {
            const matches = remainingList.queryOverlapsInOrder(tStart, tEnd);
            if (matches.length === 0) continue;
            const currRect: Rect2D = { tStart, tEnd, oStart, oEnd, amount: amt };
            // complexity-ok: visits only overlapping remaining rects returned by interval tree
            for (let k = 0; k < matches.length; k++) {
              const node = matches[k];
              const r = node.item;
              if (r.oEnd < oStart || oEnd < r.oStart) continue;
              const splitRemaining: Rect2D[] = [];
              const ov = subtractRect2D(r, currRect, splitRemaining);
              if (ov !== null) {
                ov.amount = amt;
                overlaps.push(ov);
                remainingList.replaceNode(node, splitRemaining, getRectTStart, getRectTEnd);
              }
            }
            if (remainingList.size === 0) break;
          }
        }
        if (remainingList === null ? remainingToFetch.length === 0 : remainingList.size === 0) break;
      }
      if (remainingList === null ? remainingToFetch.length === 0 : remainingList.size === 0) break;
    }

    const leftover = remainingList === null ? remainingToFetch : remainingList.toArray();
    const ovLen = overlaps.length;
    const totalLen = ovLen + leftover.length;
    fetched.length = totalLen;
    for (let i = 0; i < ovLen; i++) {
      fetched[i] = rectToBalance(overlaps[i], convertFunction);
    }
    for (let i = 0; i < leftover.length; i++) {
      fetched[ovLen + i] = rectToBalance(leftover[i], convertFunction);
    }

    return fetched;
  }

  // Indexed O((Q + B + K) log(Q + B)) path preserving exact rectangle splits and output order
  const remainingList = new OrderedIntervalList<Rect2D>();
  for (let i = 0; i < idRanges.length; i++) {
    const tr = idRanges[i];
    const tStart = BigInt(tr.start);
    const tEnd = BigInt(tr.end);
    for (let j = 0; j < times.length; j++) {
      const or = times[j];
      remainingList.append(tStart, tEnd, {
        tStart,
        tEnd,
        oStart: BigInt(or.start),
        oEnd: BigInt(or.end),
        amount: 0n
      });
    }
  }

  const overlaps: Rect2D[] = [];
  for (let bIdx = 0; bIdx < balances.length; bIdx++) {
    const balanceObj = balances[bIdx];
    const amt = BigInt(balanceObj.amount);
    const bTokenIds = balanceObj.tokenIds;
    const bTimes = balanceObj.ownershipTimes;
    for (let i = 0; i < bTokenIds.length; i++) {
      const tr = bTokenIds[i];
      const tStart = BigInt(tr.start);
      const tEnd = BigInt(tr.end);
      // complexity-ok: indexed O(log R + k) interval-tree overlap query per balance rect
      for (let j = 0; j < bTimes.length; j++) {
        const or = bTimes[j];
        const oStart = BigInt(or.start);
        const oEnd = BigInt(or.end);
        const matches = remainingList.queryOverlapsInOrder(tStart, tEnd);
        if (matches.length === 0) continue;

        const currRect: Rect2D = { tStart, tEnd, oStart, oEnd, amount: amt };
        // complexity-ok: visits only overlapping remaining rects returned by interval tree
        for (let k = 0; k < matches.length; k++) {
          const node = matches[k];
          const r = node.item;
          if (r.oEnd < oStart || oEnd < r.oStart) continue;
          const splitRemaining: Rect2D[] = [];
          const ov = subtractRect2D(r, currRect, splitRemaining);
          if (ov !== null) {
            ov.amount = amt;
            overlaps.push(ov);
            remainingList.replaceNode(node, splitRemaining, getRectTStart, getRectTEnd);
          }
        }
        if (remainingList.size === 0) break;
      }
      if (remainingList.size === 0) break;
    }
    if (remainingList.size === 0) break;
  }

  for (let i = 0; i < overlaps.length; i++) {
    Array.prototype.push.call(fetched, rectToBalance(overlaps[i], convertFunction));
  }
  const leftover = remainingList.toArray();
  for (let i = 0; i < leftover.length; i++) {
    Array.prototype.push.call(fetched, rectToBalance(leftover[i], convertFunction));
  }

  return fetched;
}

/**
 * Deletes the balances for specified ID ranges and times.
 *
 * Modifies and returns the original balances object with the deleted balances removed.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
function deleteBalances<T extends NumberType>(
  rangesToDelete: iUintRange<T>[],
  timesToDelete: iUintRange<T>[],
  balances: iBalance<T>[]
): BalanceArray<T> {
  if (balances.length === 0) {
    return BalanceArray.From([]);
  }

  const convertFunction = getConverterFunctionForBalances(balances);
  const deleteRects: Rect2D[] = [];
  for (let i = 0; i < rangesToDelete.length; i++) {
    const tr = rangesToDelete[i];
    const tStart = BigInt(tr.start);
    const tEnd = BigInt(tr.end);
    for (let j = 0; j < timesToDelete.length; j++) {
      const or = timesToDelete[j];
      deleteRects.push({
        tStart,
        tEnd,
        oStart: BigInt(or.start),
        oEnd: BigInt(or.end),
        amount: 0n
      });
    }
  }

  const out = new BalanceArray<T>();
  if (deleteRects.length === 0) {
    for (let bIdx = 0; bIdx < balances.length; bIdx++) {
      const balanceObj = balances[bIdx];
      const amt = BigInt(balanceObj.amount);
      for (let i = 0; i < balanceObj.tokenIds.length; i++) {
        const tr = balanceObj.tokenIds[i];
        const tStart = BigInt(tr.start);
        const tEnd = BigInt(tr.end);
        // complexity-ok: direct emission of existing balance rectangles when delete set is empty
        for (let j = 0; j < balanceObj.ownershipTimes.length; j++) {
          const or = balanceObj.ownershipTimes[j];
          Array.prototype.push.call(
            out,
            rectToBalance({ tStart, tEnd, oStart: BigInt(or.start), oEnd: BigInt(or.end), amount: amt }, convertFunction)
          );
        }
      }
    }
    return out;
  }

  // Bounded small delete-set fast path
  if (deleteRects.length <= 16) {
    for (let bIdx = 0; bIdx < balances.length; bIdx++) {
      const balanceObj = balances[bIdx];
      const amt = BigInt(balanceObj.amount);
      let remaining: Rect2D[] = [];
      for (let i = 0; i < balanceObj.tokenIds.length; i++) {
        const tr = balanceObj.tokenIds[i];
        const tStart = BigInt(tr.start);
        const tEnd = BigInt(tr.end);
        // complexity-ok: bounded small delete-set fast path (deleteRects.length <= 16)
        for (let j = 0; j < balanceObj.ownershipTimes.length; j++) {
          const or = balanceObj.ownershipTimes[j];
          remaining.push({
            tStart,
            tEnd,
            oStart: BigInt(or.start),
            oEnd: BigInt(or.end),
            amount: amt
          });
        }
      }

      // complexity-ok: bounded small delete-set fast path (deleteRects.length <= 16)
      for (let dIdx = 0; dIdx < deleteRects.length && remaining.length > 0; dIdx++) {
        const del = deleteRects[dIdx];
        const nextRemaining: Rect2D[] = [];
        // complexity-ok: bounded small delete-set fast path (deleteRects.length <= 16)
        for (let rIdx = 0; rIdx < remaining.length; rIdx++) {
          subtractRect2D(remaining[rIdx], del, nextRemaining);
        }
        remaining = nextRemaining;
      }

      for (let rIdx = 0; rIdx < remaining.length; rIdx++) {
        Array.prototype.push.call(out, rectToBalance(remaining[rIdx], convertFunction));
      }
    }
    return out;
  }

  // Build static interval tree over deleteRects once in O(D log D)
  const deleteEntries = new Array<{ start: bigint; end: bigint; origIdx: number; item: Rect2D }>(deleteRects.length);
  for (let i = 0; i < deleteRects.length; i++) {
    const del = deleteRects[i];
    deleteEntries[i] = { start: del.tStart, end: del.tEnd, origIdx: i, item: del };
  }
  const deleteTree = new StaticIntervalTree(deleteEntries);

  for (let bIdx = 0; bIdx < balances.length; bIdx++) {
    const balanceObj = balances[bIdx];
    const amt = BigInt(balanceObj.amount);
    for (let i = 0; i < balanceObj.tokenIds.length; i++) {
      const tr = balanceObj.tokenIds[i];
      const tStart = BigInt(tr.start);
      const tEnd = BigInt(tr.end);
      // complexity-ok: each balance rect queries deleteTree in O(log D + k)
      for (let j = 0; j < balanceObj.ownershipTimes.length; j++) {
        const or = balanceObj.ownershipTimes[j];
        const oStart = BigInt(or.start);
        const oEnd = BigInt(or.end);
        const initRect: Rect2D = { tStart, tEnd, oStart, oEnd, amount: amt };

        const xCandidates = deleteTree.queryOverlapsInOrder(tStart, tEnd);
        if (xCandidates.length === 0) {
          Array.prototype.push.call(out, rectToBalance(initRect, convertFunction));
          continue;
        }

        const matchingDels: Rect2D[] = [];
        // complexity-ok: filters only x-overlapping delete candidates from interval tree
        for (let c = 0; c < xCandidates.length; c++) {
          const del = xCandidates[c];
          if (del.oEnd >= oStart && oEnd >= del.oStart) {
            matchingDels.push(del);
          }
        }
        if (matchingDels.length === 0) {
          Array.prototype.push.call(out, rectToBalance(initRect, convertFunction));
          continue;
        }

        if (matchingDels.length <= 16) {
          let remaining: Rect2D[] = [initRect];
          // complexity-ok: bounded <= 16 matching delete rects for this balance rect
          for (let dIdx = 0; dIdx < matchingDels.length && remaining.length > 0; dIdx++) {
            const del = matchingDels[dIdx];
            const nextRemaining: Rect2D[] = [];
            for (let rIdx = 0; rIdx < remaining.length; rIdx++) {
              subtractRect2D(remaining[rIdx], del, nextRemaining);
            }
            remaining = nextRemaining;
          }
          for (let rIdx = 0; rIdx < remaining.length; rIdx++) {
            Array.prototype.push.call(out, rectToBalance(remaining[rIdx], convertFunction));
          }
        } else {
          // Many holes punched in a single balance rect: use dynamic OrderedIntervalList
          const remList = new OrderedIntervalList<Rect2D>();
          remList.append(tStart, tEnd, initRect);
          // complexity-ok: interval-treap O(log R + k) subtraction for many overlapping delete rects
          for (let dIdx = 0; dIdx < matchingDels.length && remList.size > 0; dIdx++) {
            const del = matchingDels[dIdx];
            const remMatches = remList.queryOverlapsInOrder(del.tStart, del.tEnd);
            for (let m = 0; m < remMatches.length; m++) {
              const node = remMatches[m];
              const r = node.item;
              if (r.oEnd < del.oStart || del.oEnd < r.oStart) continue;
              const splitRemaining: Rect2D[] = [];
              const ov = subtractRect2D(r, del, splitRemaining);
              if (ov !== null) {
                remList.replaceNode(node, splitRemaining, getRectTStart, getRectTEnd);
              }
            }
          }
          const surviving = remList.toArray();
          for (let rIdx = 0; rIdx < surviving.length; rIdx++) {
            Array.prototype.push.call(out, rectToBalance(surviving[rIdx], convertFunction));
          }
        }
      }
    }
  }

  return out;
}

function sortBalancesInPlaceByAmount<T extends NumberType>(balances: iBalance<T>[]): void {
  const len = balances.length;
  if (len <= 1) return;

  const first = balances[0];
  let allBigInt = typeof first.amount === 'bigint';
  let prev = allBigInt ? (first.amount as unknown as bigint) : BigInt(first.amount);
  let sorted = true;

  for (let i = 1; i < len; i++) {
    const amtVal = balances[i].amount;
    const isBI = typeof amtVal === 'bigint';
    if (!isBI) allBigInt = false;
    const cur = isBI ? (amtVal as unknown as bigint) : BigInt(amtVal);
    if (cur < prev) {
      sorted = false;
      if (allBigInt) {
        for (let j = i + 1; j < len; j++) {
          if (typeof balances[j].amount !== 'bigint') {
            allBigInt = false;
            break;
          }
        }
      }
      break;
    }
    prev = cur;
  }
  if (sorted) return;

  if (allBigInt) {
    balances.sort((a, b) => {
      const aa = a.amount as unknown as bigint;
      const ba = b.amount as unknown as bigint;
      return aa < ba ? -1 : aa > ba ? 1 : 0;
    });
    return;
  }

  // Pre-parse BigInt once per element in O(N) instead of O(N log N) inside comparator
  const decorated = new Array<{ item: iBalance<T>; amt: bigint }>(len);
  for (let i = 0; i < len; i++) {
    const item = balances[i];
    decorated[i] = { item, amt: BigInt(item.amount) };
  }
  decorated.sort((a, b) => (a.amt < b.amt ? -1 : a.amt > b.amt ? 1 : 0));
  for (let i = 0; i < len; i++) {
    balances[i] = decorated[i].item;
  }
}

/**
 * Sorts balances by their amount property. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function sortBalancesByAmount<T extends NumberType>(balances: iBalance<T>[]) {
  sortBalancesInPlaceByAmount(balances);
  return BalanceArray.From(balances);
}

/**
 * Cleans balances. Merges overlapping tokenIds and ownershipTimes, sorts by amounts, and handles duplicate tokenIds.
 *
 * @category Balances
 */
export function cleanBalances<T extends NumberType>(balancesArr: iBalance<T>[]) {
  const balances = BalanceArray.From(balancesArr);
  const len = balances.length;
  if (len === 0) return balances;
  if (len === 1) {
    const b = balances[0];
    if (b.tokenIds.length > 1) b.tokenIds.sortAndMerge();
    if (b.ownershipTimes.length > 1) b.ownershipTimes.sortAndMerge();
    return balances;
  }

  const byAmount = new Map<bigint, Balance<T>[]>();
  for (let i = 0; i < len; i++) {
    const b = balances[i];
    // complexity-ok: normalizes each balance's disjoint range arrays once before Map-bucketed grouping
    if (b.tokenIds.length > 1) b.tokenIds.sortAndMerge();
    // complexity-ok: normalizes each balance's disjoint range arrays once before Map-bucketed grouping
    if (b.ownershipTimes.length > 1) b.ownershipTimes.sortAndMerge();
    const amt = typeof b.amount === 'bigint' ? (b.amount as unknown as bigint) : BigInt(b.amount);
    const group = byAmount.get(amt);
    if (group) group.push(b);
    else byAmount.set(amt, [b]);
  }

  const sortedAmounts = Array.from(byAmount.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const newBalances = new BalanceArray<T>();
  let outIdx = 0;

  if (byAmount.size === len) {
    newBalances.length = len;
    for (let ai = 0; ai < sortedAmounts.length; ai++) {
      newBalances[ai] = byAmount.get(sortedAmounts[ai])![0];
    }
    return newBalances;
  }

  for (let ai = 0; ai < sortedAmounts.length; ai++) {
    let group = byAmount.get(sortedAmounts[ai])!;
    if (group.length === 1) {
      newBalances[outIdx++] = group[0];
      continue;
    }
    let mergedAny = true;

    while (mergedAny && group.length > 1) {
      mergedAny = false;

      // Pass 1: group by canonical tokenIds key -> single sortAndMerge per bucket
      const byToken = new Map<string, Balance<T>[]>();
      for (let i = 0; i < group.length; i++) {
        const b = group[i];
        const key = encodeUintRangeArrKey(b.tokenIds);
        const bucket = byToken.get(key);
        if (bucket) bucket.push(b);
        else byToken.set(key, [b]);
      }
      if (byToken.size < group.length) {
        mergedAny = true;
        const next: Balance<T>[] = [];
        for (const bucket of byToken.values()) {
          const base = bucket[0];
          if (bucket.length > 1) {
            let baseLen = base.ownershipTimes.length;
            for (let k = 1; k < bucket.length; k++) {
              const ot = bucket[k].ownershipTimes;
              for (let r = 0; r < ot.length; r++) {
                base.ownershipTimes[baseLen++] = ot[r];
              }
            }
            // complexity-ok: single sortAndMerge per merged Map bucket after collecting all bucket ranges
            base.ownershipTimes.sortAndMerge();
          }
          next.push(base);
        }
        group = next;
      }

      if (group.length <= 1) break;

      // Pass 2: group by canonical ownershipTimes key -> single sortAndMerge per bucket
      const byTime = new Map<string, Balance<T>[]>();
      for (let i = 0; i < group.length; i++) {
        const b = group[i];
        const key = encodeUintRangeArrKey(b.ownershipTimes);
        const bucket = byTime.get(key);
        if (bucket) bucket.push(b);
        else byTime.set(key, [b]);
      }
      if (byTime.size < group.length) {
        mergedAny = true;
        const next: Balance<T>[] = [];
        for (const bucket of byTime.values()) {
          const base = bucket[0];
          if (bucket.length > 1) {
            let baseLen = base.tokenIds.length;
            for (let k = 1; k < bucket.length; k++) {
              const ti = bucket[k].tokenIds;
              for (let r = 0; r < ti.length; r++) {
                base.tokenIds[baseLen++] = ti[r];
              }
            }
            // complexity-ok: single sortAndMerge per merged Map bucket after collecting all bucket ranges
            base.tokenIds.sortAndMerge();
          }
          next.push(base);
        }
        group = next;
      }
    }

    for (let i = 0; i < group.length; i++) {
      newBalances[outIdx++] = group[i];
    }
  }

  return newBalances;
}

/**
 * Calculates the maximum wrappable/fungible amount for an alias or Cosmos coin wrapper path.
 *
 * This function determines how many wrapped tokens can be created based on the user's balances
 * and the conversion path requirements.
 *
 * Logic:
 * 1. Gets the path's conversion.sideB (balances required per conversion)
 * 2. For each sideB balance, finds matching user balances via getBalancesForIds
 * 3. Calculates minimum conversions possible across all sideB requirements
 * 4. Multiplies by conversion.sideA.amount (wrapped tokens created per conversion)
 *
 * @param path - The alias path or cosmos coin wrapper path with conversion details
 * @param userBalances - The user's current balances to check against
 * @returns The maximum amount of wrapped tokens that can be created
 *
 * @category Balances
 */
export const getMaxWrappableAmount = <T extends NumberType>(
  path: {
    conversion: {
      sideA: { amount: T };
      sideB: Array<{ amount: T; tokenIds: iUintRange<T>[]; ownershipTimes: iUintRange<T>[] }>;
    };
  },
  userBalances: iBalance<T>[]
): bigint => {
  // Get balances from conversion.sideB
  const pathBalances = path.conversion.sideB;

  // If path has no balances, return 0
  if (!pathBalances || pathBalances.length === 0) {
    return 0n;
  }

  // Get path.conversion.sideA.amount (the amount of wrapped tokens created per conversion)
  // In Go: path.Conversion.SideA.Amount represents the amount of the wrapped denom created
  const pathAmount = BigInt(path.conversion.sideA.amount);

  // If path amount is non-positive, return 0
  if (pathAmount <= 0n) {
    return 0n;
  }

  // Track the minimum number of conversions possible across all path balances
  // We need all path balances to perform a conversion, so we're limited by the scarcest one
  let minConversions: bigint | null = null;

  // For each balance required by the path, find how many conversions are possible
  for (const pathBalance of pathBalances) {
    const requiredPerConversion = BigInt(pathBalance.amount);
    // If pathBalance.amount is non-positive, we can't perform any conversions
    if (requiredPerConversion <= 0n) {
      return 0n;
    }

    // Get user balances that match this path balance's token IDs and ownership times.
    // Retain synthesized zero-amount slices so missing required (tokenId, ownershipTime)
    // ranges yield 0n rather than being dropped.
    const userBalancesForPath = getBalancesForIds(pathBalance.tokenIds, pathBalance.ownershipTimes, userBalances);

    // If no matching balances, return 0
    if (userBalancesForPath.length === 0) {
      return 0n;
    }

    // If multiple balances are returned, they represent different ID/time combinations.
    // We need to take the minimum amount, as each balance represents a different combination
    // and we can only use the amount available for the specific ID/time combination we need.
    let minUserAmount = BigInt(userBalancesForPath[0].amount);
    for (let i = 1; i < userBalancesForPath.length; i++) {
      const amt = BigInt(userBalancesForPath[i].amount);
      if (amt < minUserAmount) {
        minUserAmount = amt;
      }
    }

    if (minUserAmount <= 0n) {
      return 0n;
    }

    // Calculate how many times this path balance can fit: userBalance.Amount / pathBalance.Amount
    const conversionsForThisBalance = minUserAmount / requiredPerConversion;

    // Update minimum conversions (first iteration or if this is smaller)
    if (minConversions === null || conversionsForThisBalance < minConversions) {
      minConversions = conversionsForThisBalance;
    }
  }

  // If we couldn't perform any conversions, return 0
  if (minConversions === null || minConversions <= 0n) {
    return 0n;
  }

  // Multiply by path.Amount to get the total wrappable amount
  // This represents how many wrapped units (denom with amount path.Amount) can be created
  return minConversions * pathAmount;
};

/**
 * @category Uint Ranges
 */
export function uintRangeArrsEqual<T extends NumberType>(arr1: UintRangeArray<T>, arr2: UintRangeArray<T>) {
  if (arr1.length !== arr2.length) {
    return false;
  }

  for (let i = 0; i < arr1.length; i++) {
    if (BigInt(arr1[i].start) !== BigInt(arr2[i].start) || BigInt(arr1[i].end) !== BigInt(arr2[i].end)) {
      return false;
    }
  }

  return true;
}

/**
 * Sorts and merges balances. Precondition that all tokenIds and ownershipTimes are non-overlapping.
 *
 * @param balances - The balances to sort and merge.
 *
 * @category Balances
 */
export function sortAndMergeBalances<T extends NumberType>(balances: iBalance<T>[]) {
  return applyBalancesDelta2D<T>([], balances, 'add', false);
}

/**
 * Handles duplicate tokenIds in balances. Returns a new BalanceArray.
 *
 * For example, if we have x1 of ID 1 and x1 of ID 1, we will return x2 of ID 1.
 *
 * @category Balances
 */
export function handleDuplicateTokenIdsInBalances<T extends NumberType>(balances: iBalance<T>[]) {
  return applyBalancesDelta2D<T>([], balances, 'add', false);
}

interface BalanceFunctions<T extends NumberType> {
  getBalanceForIdAndTime: (tokenId: T, ownedTime: T) => T;
  getBalancesForId: (tokenId: T) => BalanceArray<T>;
  getBalancesForTime: (ownedTime: T) => BalanceArray<T>;
  filterZeroBalances: () => void;
  subsetOf: (threshold: iBalance<T>[]) => boolean;
  equalBalances: (other: iBalance<T>[], checkZeroBalances?: boolean) => boolean;
  updateBalances: (newBalance: iBalance<T>) => void;
  addBalances: (balancesToAdd: iBalance<T>[]) => void;
  addBalance: (balanceToAdd: iBalance<T>) => void;
  subtractBalances: (balancesToSubtract: iBalance<T>[], allowUnderflow: boolean) => void;
  subtractBalance: (balanceToSubtract: iBalance<T>, allowUnderflow: boolean) => void;
  sortBalancesByAmount: () => void;
  applyIncrements: (incrementTokenIdsBy: T, incrementOwnershipTimesBy: T, numIncrements: T, durationFromTimestamp: T, blockTime: T) => void;
}

/**
 * @category Balances
 */
export class BalanceArray<T extends NumberType> extends BaseTypedArray<BalanceArray<T>, Balance<T>> implements BalanceFunctions<T> {
  constructor();
  constructor(arrayLength: number);
  constructor(items: iBalance<T>[] | BalanceArray<T>);
  constructor(...items: iBalance<T>[]);
  constructor(...args: Array<number | iBalance<T> | iBalance<T>[] | BalanceArray<T>>) {
    if (args.length === 1 && typeof args[0] === 'number') {
      super(args[0]);
      return;
    }

    super();
    const rawItems: iBalance<T>[] =
      args.length === 1 && Array.isArray(args[0]) ? (args[0] as iBalance<T>[]) : (args as iBalance<T>[]);

    for (const item of rawItems) {
      if (item !== null && item !== undefined && typeof item === 'object') {
        super.push(item instanceof Balance ? item : new Balance(item));
      }
    }
  }

  static From<T extends NumberType>(arr: iBalance<T>[] | iBalance<T> | BalanceArray<T> | null | undefined): BalanceArray<T> {
    const out = new BalanceArray<T>();
    if (arr === null || arr === undefined) return out;
    if (!Array.isArray(arr)) {
      if (typeof arr === 'object') {
        out[0] = arr instanceof Balance ? arr.clone() : new Balance(arr);
      }
      return out;
    }
    const len = arr.length;
    let writeIdx = 0;
    for (let i = 0; i < len; i++) {
      const item = arr[i];
      if (item !== null && item !== undefined && typeof item === 'object') {
        out[writeIdx++] = item instanceof Balance ? item.clone() : new Balance(item);
      }
    }
    return out;
  }

  /**
   * @hidden
   */
  push(...items: iBalance<T>[] | BalanceArray<T>): number {
    for (let i = 0; i < items.length; i++) {
      Array.prototype.push.call(this, new Balance(items[i]));
    }
    return this.length;
  }

  /**
   * @hidden
   */
  fill(value: iBalance<T>, start?: number | undefined, end?: number | undefined): this {
    return super.fill(new Balance(value), start, end);
  }

  /**
   * @hidden
   */
  with(index: number, value: iBalance<T>): BalanceArray<T> {
    return super.with(index, new Balance(value));
  }

  /**
   * @hidden
   */
  unshift(...items: iBalance<T>[] | BalanceArray<T>): number {
    return super.unshift(...items.map((i) => new Balance(i)));
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): BalanceArray<U> {
    const len = this.length;
    const out = new BalanceArray<U>(len);
    for (let i = 0; i < len; i++) {
      const b = this[i];
      out[i] = (b?.constructor === Balance ? b : new Balance(b)).convert(convertFunction);
    }
    return out;
  }

  clone(): BalanceArray<T> {
    const len = this.length;
    const out = new BalanceArray<T>(len);
    for (let i = 0; i < len; i++) {
      const b = this[i];
      out[i] = b?.constructor === Balance ? b.clone() : new Balance(b);
    }
    return out;
  }

  /**
   * {@inheritDoc getBalanceForIdAndTime}
   */
  getBalanceForIdAndTime(tokenId: T, ownedTime: T) {
    return getBalanceForIdAndTime(tokenId, ownedTime, this);
  }

  /**
   * {@inheritDoc getBalancesForId}
   */
  getBalancesForId(tokenId: T) {
    return getBalancesForId(tokenId, this);
  }

  /**
   * {@inheritDoc getBalancesForTime}
   */
  getBalancesForTime(ownedTime: T) {
    return getBalancesForTime(ownedTime, this);
  }

  /**
   * {@inheritDoc filterZeroBalances}
   */
  filterZeroBalances(): this {
    let writeIdx = 0;
    for (let i = 0; i < this.length; i++) {
      const x = this[i];
      if (BigInt(x.amount) !== 0n && x.tokenIds.length > 0 && x.ownershipTimes.length > 0) {
        this[writeIdx++] = x;
      }
    }
    this.length = writeIdx;
    return this;
  }

  /**
   * Checks if the current balances are a subset of the threshold balances (i.e. doesn't exceed the threshold).
   */
  subsetOf(threshold: iBalance<T>[] | BalanceArray<T>) {
    return !doBalancesExceedThresholdCore(this, threshold, false);
  }

  /**
   * {@inheritDoc areBalancesEqual}
   */
  equalBalances(other: iBalance<T>[] | BalanceArray<T>, checkZeroBalances = false) {
    return areBalancesEqualCore(this, other, checkZeroBalances, false);
  }

  /**
   * {@inheritDoc updateBalances}
   */
  updateBalances(newBalance: iBalance<T>): this {
    const newBalances = updateBalances(newBalance, this);
    const len = newBalances.length;
    this.length = len;
    for (let i = 0; i < len; i++) {
      this[i] = newBalances[i];
    }
    return this;
  }

  /**
   * {@inheritDoc addBalances}
   */
  addBalances(balancesToAdd: iBalance<T>[] | BalanceArray<T>): this {
    const newBalances = addBalances(balancesToAdd, this);
    const len = newBalances.length;
    this.length = len;
    for (let i = 0; i < len; i++) {
      this[i] = newBalances[i];
    }
    return this;
  }

  /**
   * {@inheritDoc addBalance}
   */
  addBalance(balanceToAdd: iBalance<T>): this {
    const newBalances = addBalance(this, balanceToAdd);
    const len = newBalances.length;
    this.length = len;
    for (let i = 0; i < len; i++) {
      this[i] = newBalances[i];
    }
    return this;
  }

  /**
   * {@inheritDoc subtractBalances}
   */
  subtractBalances(balancesToSubtract: iBalance<T>[] | BalanceArray<T>, allowNegatives = false) {
    const newBalances = subtractBalances(balancesToSubtract, this, allowNegatives);
    const len = newBalances.length;
    this.length = len;
    for (let i = 0; i < len; i++) {
      this[i] = newBalances[i];
    }
    return this;
  }

  /**
   * {@inheritDoc subtractBalance}
   */
  subtractBalance(balanceToSubtract: iBalance<T>, allowUnderflow: boolean) {
    return this.subtractBalances([balanceToSubtract], allowUnderflow);
  }

  /**
   * {@inheritDoc sortBalancesByAmount}
   */
  sortBalancesByAmount() {
    sortBalancesInPlaceByAmount(this);
    return this;
  }

  /**
   * {@inheritDoc applyIncrementsToBalances}
   */
  applyIncrements(incrementTokenIdsBy: T, incrementOwnershipTimesBy: T, numIncrements: T, durationFromTimestamp: T, blockTime: T) {
    const newBalances = applyIncrementsToBalances(
      this,
      incrementTokenIdsBy,
      incrementOwnershipTimesBy,
      numIncrements,
      durationFromTimestamp,
      blockTime
    );
    this.length = 0;
    for (let i = 0; i < newBalances.length; i++) {
      Array.prototype.push.call(this, newBalances[i]);
    }
    return this;
  }

  /**
   * Gets all token IDs from the balances (sorted and merged).
   */
  getAllTokenIds() {
    const tokenIds = new UintRangeArray<T>();
    for (let i = 0; i < this.length; i++) {
      const bTokenIds = this[i].tokenIds;
      for (let j = 0; j < bTokenIds.length; j++) {
        const r = bTokenIds[j];
        Array.prototype.push.call(tokenIds, new UintRange<T>({ start: r.start, end: r.end }));
      }
    }
    return tokenIds.sortAndMerge();
  }
}
