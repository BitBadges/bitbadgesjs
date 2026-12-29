import type { NumberType } from '@/common/string-numbers.js';
import type { iUintRange } from '@/interfaces/types/core.js';

/**
 * Shared internal document-view lookup, deduplication, and first-match interval
 * indexing helpers for BitBadgesCollection, BitBadgesUserInfo, and TokenMetadataDetails.
 */

export function resolveViewDocs<D extends { _docId: string }>(ids: string[] | undefined, docs: D[] | undefined): (D | undefined)[] {
  if (!ids || ids.length === 0) return [];
  if (!docs || docs.length === 0) return ids.map(() => undefined);
  if (ids.length <= 4 && docs.length <= 16) {
    // complexity-ok: bounded small-input fast path (<= 4 ids x <= 16 docs)
    return ids.map((id) => docs.find((d) => d._docId === id));
  }
  const byId = new Map<string, D>();
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    if (!byId.has(doc._docId)) byId.set(doc._docId, doc);
  }
  return ids.map((id) => byId.get(id));
}

export function dedupeByDocId<D extends { _docId: string }>(items: D[]): D[] {
  const seen = new Set<string>();
  const result: D[] = [];
  for (const item of items) {
    if (!seen.has(item._docId)) {
      seen.add(item._docId);
      result.push(item);
    }
  }
  return result;
}

export interface BigIntInterval {
  start: bigint;
  end: bigint;
}

export interface FirstMatchSegment<Item, T extends NumberType> {
  start: bigint;
  end: bigint;
  itemIdx: number;
  item: Item;
  origRangeEnd: T;
}

/**
 * Builds a sorted, pairwise-disjoint interval table where every point `x` maps
 * to the FIRST item (lowest `itemIdx`) whose ranges contain `x`, along with that
 * matching range's original `end` value.
 *
 * Fast path (disjoint input intervals): O(R log R) sort + O(R) scan, zero extra copies.
 * Overlap path: O(R log R) sweep-line with lazy-deletion binary min-heap keyed by `itemIdx`.
 */
export function buildFirstMatchIntervalIndex<Item, T extends NumberType>(
  items: readonly Item[],
  getRanges: (item: Item) => readonly iUintRange<T>[] | undefined
): FirstMatchSegment<Item, T>[] {
  const raw: FirstMatchSegment<Item, T>[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    const ranges = getRanges(item);
    if (!ranges || ranges.length === 0) continue;
    for (let j = 0; j < ranges.length; j++) {
      const r = ranges[j];
      if (r === null || r === undefined || typeof r !== 'object') continue;
      const s = BigInt(r.start);
      const e = BigInt(r.end);
      if (s <= e) {
        raw.push({ start: s, end: e, itemIdx: i, item, origRangeEnd: r.end });
      }
    }
  }

  const n = raw.length;
  if (n <= 1) return raw;

  raw.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.itemIdx - b.itemIdx || (a.end < b.end ? -1 : a.end > b.end ? 1 : 0)));

  // Fast path: check if all intervals are already strictly disjoint
  let hasOverlap = false;
  for (let i = 1; i < n; i++) {
    if (raw[i].start <= raw[i - 1].end) {
      hasOverlap = true;
      break;
    }
  }
  if (!hasOverlap) return raw;

  // Overlap path: sweep-line with lazy-deletion min-heap ordered by (itemIdx, rawIdx)
  const events: Array<{ pos: bigint; isAdd: boolean; rawIdx: number }> = [];
  for (let i = 0; i < n; i++) {
    events.push({ pos: raw[i].start, isAdd: true, rawIdx: i }, { pos: raw[i].end + 1n, isAdd: false, rawIdx: i });
  }
  events.sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0));

  const removed = new Uint8Array(n);
  const heap: number[] = [];

  const isHigherPriority = (aIdx: number, bIdx: number): boolean => {
    const ai = raw[aIdx].itemIdx;
    const bi = raw[bIdx].itemIdx;
    return ai < bi || (ai === bi && aIdx < bIdx);
  };

  const heapPush = (rawIdx: number) => {
    heap.push(rawIdx);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >>> 1;
      if (isHigherPriority(heap[idx], heap[parent])) {
        const tmp = heap[idx];
        heap[idx] = heap[parent];
        heap[parent] = tmp;
        idx = parent;
      } else {
        break;
      }
    }
  };

  const heapPop = () => {
    const last = heap.pop()!;
    if (heap.length === 0) return;
    heap[0] = last;
    let idx = 0;
    const len = heap.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let smallest = idx;
      if (left < len && isHigherPriority(heap[left], heap[smallest])) {
        smallest = left;
      }
      if (right < len && isHigherPriority(heap[right], heap[smallest])) {
        smallest = right;
      }
      if (smallest !== idx) {
        const tmp = heap[idx];
        heap[idx] = heap[smallest];
        heap[smallest] = tmp;
        idx = smallest;
      } else {
        break;
      }
    }
  };

  const cleanHeapTop = () => {
    while (heap.length > 0 && removed[heap[0]] === 1) {
      heapPop();
    }
  };

  const segments: FirstMatchSegment<Item, T>[] = [];
  let prevPos = events[0].pos;
  let evIdx = 0;
  const totalEvents = events.length;

  while (evIdx < totalEvents) {
    const pos = events[evIdx].pos;
    cleanHeapTop();
    if (heap.length > 0 && prevPos < pos) {
      const top = raw[heap[0]];
      const segEnd = pos - 1n;
      const prev = segments.length > 0 ? segments[segments.length - 1] : undefined;
      if (prev && prev.end + 1n === prevPos && prev.itemIdx === top.itemIdx && prev.origRangeEnd === top.origRangeEnd) {
        prev.end = segEnd;
      } else {
        segments.push({
          start: prevPos,
          end: segEnd,
          itemIdx: top.itemIdx,
          item: top.item,
          origRangeEnd: top.origRangeEnd
        });
      }
    }

    while (evIdx < totalEvents && events[evIdx].pos === pos) {
      const ev = events[evIdx++];
      if (ev.isAdd) {
        heapPush(ev.rawIdx);
      } else {
        removed[ev.rawIdx] = 1;
      }
    }
    prevPos = pos;
  }

  return segments;
}

/**
 * Binary-searches a sorted disjoint segment array for the segment containing `target`.
 */
export function findFirstMatchSegment<Item, T extends NumberType>(
  segments: readonly FirstMatchSegment<Item, T>[],
  target: bigint
): FirstMatchSegment<Item, T> | undefined {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = segments[mid];
    if (target < seg.start) {
      hi = mid - 1;
    } else if (target > seg.end) {
      lo = mid + 1;
    } else {
      return seg;
    }
  }
  return undefined;
}

/**
 * Binary-searches a sorted disjoint segment array for `target`, returning either
 * the containing segment or the first segment starting strictly after `target`.
 */
export function findFirstMatchSegmentOrNext<Item, T extends NumberType>(
  segments: readonly FirstMatchSegment<Item, T>[],
  target: bigint
): { segment?: FirstMatchSegment<Item, T>; nextSegment?: FirstMatchSegment<Item, T> } {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = segments[mid];
    if (target < seg.start) {
      hi = mid - 1;
    } else if (target > seg.end) {
      lo = mid + 1;
    } else {
      return { segment: seg };
    }
  }
  return { nextSegment: lo < segments.length ? segments[lo] : undefined };
}

/**
 * Subtracts sorted disjoint `toRemove` intervals from sorted disjoint `ranges[head..]`,
 * returning a new sorted disjoint interval array. Uses binary search on `toRemove` per
 * input range so large `toRemove` arrays remain O(R * log |toRemove| + overlaps).
 */
export function subtractSortedBigIntIntervals(
  ranges: readonly BigIntInterval[],
  head: number,
  toRemove: readonly BigIntInterval[]
): BigIntInterval[] {
  const remaining: BigIntInterval[] = [];
  const remLen = toRemove.length;
  if (remLen === 0) {
    for (let i = head; i < ranges.length; i++) {
      remaining.push({ start: ranges[i].start, end: ranges[i].end });
    }
    return remaining;
  }

  const minRem = toRemove[0].start;
  const maxRem = toRemove[remLen - 1].end;

  for (let i = head; i < ranges.length; i++) {
    let curStart = ranges[i].start;
    const rEnd = ranges[i].end;
    if (rEnd < minRem || curStart > maxRem) {
      remaining.push({ start: curStart, end: rEnd });
      continue;
    }

    let lo = 0;
    let hi = remLen;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (toRemove[mid].end < curStart) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    if (lo >= remLen || toRemove[lo].start > rEnd) {
      remaining.push({ start: curStart, end: rEnd });
      continue;
    }

    for (let j = lo; j < remLen; j++) {
      const rem = toRemove[j];
      if (rem.start > rEnd) break;
      if (rem.start > curStart) {
        remaining.push({ start: curStart, end: rem.start - 1n });
      }
      if (rem.end >= rEnd) {
        curStart = rEnd + 1n;
        break;
      }
      curStart = rem.end + 1n;
    }

    if (curStart <= rEnd) {
      remaining.push({ start: curStart, end: rEnd });
    }
  }

  return remaining;
}
