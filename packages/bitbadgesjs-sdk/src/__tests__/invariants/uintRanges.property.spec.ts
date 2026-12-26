/**
 * Property-based invariant suite for `UintRange` and `UintRangeArray`.
 *
 * Verifies algebraic, set-theoretic, search, and serialization invariants
 * across `bigint`, `string`, and safe `number` representations, including
 * uint64 boundary values (`0n`, `1n`, `Number.MAX_SAFE_INTEGER`, `GO_MAX_UINT_64`).
 */

import * as fc from 'fast-check';
import { UintRange, UintRangeArray } from '@/core/uintRanges.js';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import { BigIntify, Numberify, Stringify, type NumberType } from '@/common/string-numbers.js';

interface BigRange {
  start: bigint;
  end: bigint;
}

/** Reference canonicalizer over arbitrary inclusive integer intervals. */
function refNormalize(ranges: BigRange[]): BigRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  const merged: BigRange[] = [{ start: sorted[0].start, end: sorted[0].end }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end + 1n) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      merged.push({ start: curr.start, end: curr.end });
    }
  }
  return merged;
}

function refSize(ranges: BigRange[]): bigint {
  return ranges.reduce((acc, r) => acc + (r.end - r.start + 1n), 0n);
}

function refContains(ranges: BigRange[], x: bigint): boolean {
  return ranges.some((r) => x >= r.start && x <= r.end);
}

function toBigRanges<T extends NumberType>(arr: UintRangeArray<T>): BigRange[] {
  return arr.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }));
}

function assertCanonical(ranges: BigRange[]): void {
  for (let i = 0; i < ranges.length; i++) {
    expect(ranges[i].start <= ranges[i].end).toBe(true);
    if (i > 0) {
      // Strictly separated by at least 2 (non-overlapping and non-adjacent)
      expect(ranges[i - 1].end + 1n < ranges[i].start).toBe(true);
    }
  }
}

/** Boundary-weighted uint64 bigint arbitrary covering 0..GO_MAX_UINT_64. */
const arbUint64 = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(0n, 1n, 2n, 10n, 100n, BigInt(Number.MAX_SAFE_INTEGER) - 1n, BigInt(Number.MAX_SAFE_INTEGER), BigInt(Number.MAX_SAFE_INTEGER) + 1n, GO_MAX_UINT_64 - 2n, GO_MAX_UINT_64 - 1n, GO_MAX_UINT_64) },
  { weight: 5, arbitrary: fc.bigInt({ min: 0n, max: 200n }) },
  { weight: 3, arbitrary: fc.bigInt({ min: 0n, max: GO_MAX_UINT_64 }) }
);

const arbBigRange = (minVal: bigint, maxVal: bigint): fc.Arbitrary<BigRange> =>
  fc
    .tuple(fc.bigInt({ min: minVal, max: maxVal }), fc.bigInt({ min: minVal, max: maxVal }))
    .map(([a, b]) => (a <= b ? { start: a, end: b } : { start: b, end: a }));

const arbUint64Range: fc.Arbitrary<BigRange> = fc
  .tuple(arbUint64, arbUint64)
  .map(([a, b]) => (a <= b ? { start: a, end: b } : { start: b, end: a }));

const arbSmallRangeList = fc.array(arbBigRange(0n, 80n), { minLength: 0, maxLength: 12 });
const arbUint64RangeList = fc.array(arbUint64Range, { minLength: 0, maxLength: 10 });

/** Safe-number ranges where `end + 1` and `size()` stay strictly within safe integers. */
const SAFE_NUM_MAX = 1_000_000_000n;
const arbSafeNumberRange: fc.Arbitrary<BigRange> = fc
  .tuple(
    fc.oneof(
      fc.constantFrom(0n, 1n, 2n, 50n, SAFE_NUM_MAX - 1n, SAFE_NUM_MAX),
      fc.bigInt({ min: 0n, max: 1000n }),
      fc.bigInt({ min: 0n, max: SAFE_NUM_MAX })
    ),
    fc.oneof(
      fc.constantFrom(0n, 1n, 2n, 50n, SAFE_NUM_MAX - 1n, SAFE_NUM_MAX),
      fc.bigInt({ min: 0n, max: 1000n }),
      fc.bigInt({ min: 0n, max: SAFE_NUM_MAX })
    )
  )
  .map(([a, b]) => (a <= b ? { start: a, end: b } : { start: b, end: a }));

const arbSafeNumberRangeList = fc.array(arbSafeNumberRange, { minLength: 0, maxLength: 10 });

const REPRESENTATIONS = [
  { name: 'bigint', convert: BigIntify, arbList: arbUint64RangeList, maxBound: GO_MAX_UINT_64 },
  { name: 'string', convert: Stringify, arbList: arbUint64RangeList, maxBound: GO_MAX_UINT_64 },
  { name: 'number', convert: Numberify, arbList: arbSafeNumberRangeList, maxBound: SAFE_NUM_MAX }
] as const;

describe('UintRange & UintRangeArray property-based invariants', () => {
  describe.each(REPRESENTATIONS)('representation: $name', ({ convert, arbList, maxBound }) => {
    const toSdk = (ranges: BigRange[]) =>
      UintRangeArray.From(ranges.map((r) => ({ start: convert(r.start), end: convert(r.end) })));

    it('sortAndMerge is idempotent, sorted, disjoint, non-adjacent, and matches reference model', async () => {
      await fc.assert(
        fc.property(arbList, (raw) => {
          const expected = refNormalize(raw);
          const once = toSdk(raw).sortAndMerge();
          const twice = once.clone().sortAndMerge();

          const onceBig = toBigRanges(once);
          const twiceBig = toBigRanges(twice);

          assertCanonical(onceBig);
          expect(onceBig).toEqual(expected);
          expect(twiceBig).toEqual(onceBig);
          expect(once.hasOverlaps()).toBe(false);
          expect(BigInt(once.size())).toBe(refSize(expected));
        }),
        { numRuns: 150 }
      );
    });

    it('sortAndMerge preserves exact point membership across boundary probes', async () => {
      await fc.assert(
        fc.property(arbSmallRangeList, (raw) => {
          const merged = toSdk(raw).sortAndMerge();
          for (let x = 0n; x <= 82n; x++) {
            const expected = refContains(raw, x);
            expect(merged.searchIfExists(convert(x))).toBe(expected);
          }
        }),
        { numRuns: 100 }
      );
    });

    it('invert satisfies complement involution, disjointness, and exact bounds cover', async () => {
      const arbBoundsAndSet = fc
        .tuple(arbBigRange(0n, maxBound === GO_MAX_UINT_64 ? GO_MAX_UINT_64 : maxBound), arbList)
        .map(([bounds, raw]) => {
          // Clamp raw ranges into bounds so A ⊆ bounds
          const inside = raw
            .map((r) => ({
              start: r.start < bounds.start ? bounds.start : r.start > bounds.end ? bounds.end : r.start,
              end: r.end < bounds.start ? bounds.start : r.end > bounds.end ? bounds.end : r.end
            }))
            .map((r) => (r.start <= r.end ? r : { start: r.end, end: r.start }));
          return { bounds, inside };
        });

      await fc.assert(
        fc.property(arbBoundsAndSet, ({ bounds, inside }) => {
          const sdkBounds = new UintRange({ start: convert(bounds.start), end: convert(bounds.end) });
          const a = toSdk(inside);
          const aNorm = a.clone().sortAndMerge();
          const inv = a.toInverted(sdkBounds);
          const doubleInv = inv.toInverted(sdkBounds);

          // Involution: invert(invert(A, B), B) == sortAndMerge(A)
          expect(toBigRanges(doubleInv)).toEqual(toBigRanges(aNorm));

          // Disjointness: A ∩ invert(A) = ∅
          expect(aNorm.getOverlaps(inv).length).toBe(0);
          expect(() => aNorm.assertNoOverlaps(inv)).not.toThrow();

          // Exact cover: A ∪ invert(A) == [bounds]
          const union = UintRangeArray.From([...aNorm, ...inv]).sortAndMerge();
          expect(toBigRanges(union)).toEqual([bounds]);

          // Size conservation: |A| + |invert(A)| == |bounds|
          expect(BigInt(aNorm.size()) + BigInt(inv.size())).toBe(bounds.end - bounds.start + 1n);
        }),
        { numRuns: 120 }
      );
    });

    it('getOverlapDetails satisfies partition law, intersection symmetry, and equivalence to getOverlaps/remove', async () => {
      await fc.assert(
        fc.property(arbList, arbList, (rawA, rawB) => {
          const a = toSdk(rawA);
          const b = toSdk(rawB);
          const aNorm = a.clone().sortAndMerge();
          const bNorm = b.clone().sortAndMerge();

          const [aMinusB, aInterB, bMinusA] = a.getOverlapDetails(b);
          const [, bInterA] = b.getOverlapDetails(a);

          // Pairwise disjointness among A\B, A∩B, B\A
          expect(aMinusB.getOverlaps(aInterB).length).toBe(0);
          expect(aMinusB.getOverlaps(bMinusA).length).toBe(0);
          expect(aInterB.getOverlaps(bMinusA).length).toBe(0);

          // Reconstruction of A and B
          const reconA = UintRangeArray.From([...aMinusB, ...aInterB]).sortAndMerge();
          const reconB = UintRangeArray.From([...bMinusA, ...aInterB]).sortAndMerge();
          expect(toBigRanges(reconA)).toEqual(toBigRanges(aNorm));
          expect(toBigRanges(reconB)).toEqual(toBigRanges(bNorm));

          // Symmetry of intersection (comparing canonical normalized forms)
          expect(toBigRanges(aInterB.clone().sortAndMerge())).toEqual(toBigRanges(bInterA.clone().sortAndMerge()));

          // Equivalence with getOverlaps() and remove()
          expect(toBigRanges(a.getOverlaps(b).clone().sortAndMerge())).toEqual(toBigRanges(aInterB.clone().sortAndMerge()));
          const removed = a.clone().remove(b);
          expect(toBigRanges(removed.clone().sortAndMerge())).toEqual(toBigRanges(aMinusB.clone().sortAndMerge()));

          // Size conservation
          expect(BigInt(aMinusB.clone().sortAndMerge().size()) + BigInt(aInterB.clone().sortAndMerge().size())).toBe(BigInt(aNorm.size()));
          expect(BigInt(bMinusA.clone().sortAndMerge().size()) + BigInt(aInterB.clone().sortAndMerge().size())).toBe(BigInt(bNorm.size()));
        }),
        { numRuns: 120 }
      );
    });

    it('search / searchIndex / searchIfExists match linear scan on sorted-merged ranges', async () => {
      await fc.assert(
        fc.property(arbList, (raw) => {
          const arr = toSdk(raw);
          const normalized = arr.clone().sortAndMerge();
          const normBig = toBigRanges(normalized);

          // Collect critical probes: every start, end, start-1, end+1, midpoint, and boundary values
          const probes = new Set<bigint>([0n, 1n, maxBound]);
          for (const r of normBig) {
            probes.add(r.start);
            probes.add(r.end);
            if (r.start > 0n) probes.add(r.start - 1n);
            if (r.end < maxBound) probes.add(r.end + 1n);
            probes.add((r.start + r.end) / 2n);
          }

          for (const p of probes) {
            const linearIdx = normBig.findIndex((r) => p >= r.start && p <= r.end);
            const expectedFound = linearIdx !== -1;
            const expectedIdx = BigInt(linearIdx);

            const [idx, found] = arr.search(convert(p));
            expect(found).toBe(expectedFound);
            expect(idx).toBe(expectedIdx);
            expect(arr.searchIfExists(convert(p))).toBe(expectedFound);
            expect(arr.searchIndex(convert(p))).toBe(expectedIdx);
          }
        }),
        { numRuns: 100 }
      );
    });
  });

  describe('lossless proto & JSON round-trips up to GO_MAX_UINT_64', () => {
    it('round-trips arbitrary uint64 ranges losslessly through toProto/fromProto and toJson/fromJson', async () => {
      await fc.assert(
        fc.property(arbUint64Range, (r) => {
          const orig = new UintRange<bigint>({ start: r.start, end: r.end });

          const proto = orig.toProto();
          const fromProtoBig = UintRange.fromProto(proto, BigIntify);
          const fromProtoStr = UintRange.fromProto(proto, Stringify);
          expect(fromProtoBig.start).toBe(r.start);
          expect(fromProtoBig.end).toBe(r.end);
          expect(fromProtoStr.start).toBe(r.start.toString());
          expect(fromProtoStr.end).toBe(r.end.toString());

          const jsonVal = proto.toJson();
          const fromJsonBig = UintRange.fromJson(jsonVal, BigIntify);
          expect(fromJsonBig.start).toBe(r.start);
          expect(fromJsonBig.end).toBe(r.end);

          const jsonStr = proto.toJsonString();
          const fromJsonStrBig = UintRange.fromJsonString(jsonStr, BigIntify);
          expect(fromJsonStrBig.start).toBe(r.start);
          expect(fromJsonStrBig.end).toBe(r.end);
        }),
        { numRuns: 200 }
      );
    });

    it('pins uint64 boundary sentinels (0n, 1n, MAX_SAFE_INTEGER, GO_MAX_UINT_64)', () => {
      const full = UintRange.FullRange();
      expect(full.isFull()).toBe(true);
      expect(full.size()).toBe(GO_MAX_UINT_64);
      expect(UintRange.FullRanges().isFull()).toBe(true);
      expect(full.invert(1n, GO_MAX_UINT_64).length).toBe(0);

      const zeroToMax = new UintRange<bigint>({ start: 0n, end: GO_MAX_UINT_64 });
      expect(zeroToMax.isFull()).toBe(false);
      expect(zeroToMax.size()).toBe(GO_MAX_UINT_64 + 1n);
      expect(zeroToMax.search(0n)).toBe(true);
      expect(zeroToMax.search(BigInt(Number.MAX_SAFE_INTEGER))).toBe(true);
      expect(zeroToMax.search(GO_MAX_UINT_64)).toBe(true);
    });
  });
});
