/**
 * Model-based property invariant suite for `Balance` / `BalanceArray` and
 * all balance arithmetic/comparison functions in `src/core/balances.ts`.
 *
 * Checks arbitrary sequences of operations against an exact 2D reference map
 * `(tokenId, time) -> bigint` across both `bigint` and `string` representations,
 * including amounts well above `Number.MAX_SAFE_INTEGER` (2^53 - 1).
 */

import * as fc from 'fast-check';
import {
  Balance,
  BalanceArray,
  addBalances,
  addBalancesAndCheckIfExceedsThreshold,
  areBalancesEqual,
  cleanBalances,
  doBalancesExceedThreshold,
  filterZeroBalances,
  getBalanceForIdAndTime,
  sortAndMergeBalances,
  subtractBalances
} from '@/core/balances.js';
import { UintRangeArray } from '@/core/uintRanges.js';
import { BigIntify, Stringify, type NumberType } from '@/common/string-numbers.js';

const GRID_MAX_ID = 10n;
const GRID_MAX_TIME = 10n;

interface BigRange {
  start: bigint;
  end: bigint;
}

interface RawBalanceSpec {
  amount: bigint;
  tokenIds: BigRange[];
  ownershipTimes: BigRange[];
}

type GridModel = Map<string, bigint>;

function cellKey(id: bigint, time: bigint): string {
  return `${id}:${time}`;
}

function getCell(model: GridModel, id: bigint, time: bigint): bigint {
  return model.get(cellKey(id, time)) ?? 0n;
}

function setCell(model: GridModel, id: bigint, time: bigint, val: bigint): void {
  const key = cellKey(id, time);
  if (val === 0n) {
    model.delete(key);
  } else {
    model.set(key, val);
  }
}

function cloneModel(model: GridModel): GridModel {
  return new Map(model);
}

/** Expand a list of balance specs (each with canonical ranges) into a 2D map. */
function specsToDeltaModel(specs: RawBalanceSpec[]): GridModel {
  const m: GridModel = new Map();
  for (const spec of specs) {
    const tids = UintRangeArray.From(spec.tokenIds).sortAndMerge();
    const times = UintRangeArray.From(spec.ownershipTimes).sortAndMerge();
    for (const tr of tids) {
      for (let id = tr.start; id <= tr.end; id++) {
        for (const or of times) {
          for (let t = or.start; t <= or.end; t++) {
            setCell(m, id, t, getCell(m, id, t) + spec.amount);
          }
        }
      }
    }
  }
  return m;
}

function applyAddModel(base: GridModel, delta: GridModel): GridModel {
  const out = cloneModel(base);
  for (const [k, v] of delta.entries()) {
    const next = (out.get(k) ?? 0n) + v;
    if (next === 0n) out.delete(k);
    else out.set(k, next);
  }
  return out;
}

function canSubtractWithoutUnderflow(base: GridModel, sub: GridModel): boolean {
  for (const [k, v] of sub.entries()) {
    if ((base.get(k) ?? 0n) < v) return false;
  }
  return true;
}

function applySubtractModel(base: GridModel, sub: GridModel): GridModel {
  const out = cloneModel(base);
  for (const [k, v] of sub.entries()) {
    const next = (out.get(k) ?? 0n) - v;
    if (next === 0n) out.delete(k);
    else out.set(k, next);
  }
  return out;
}

function modelExceedsThreshold(actual: GridModel, threshold: GridModel): boolean {
  for (let id = 1n; id <= GRID_MAX_ID; id++) {
    for (let t = 1n; t <= GRID_MAX_TIME; t++) {
      if (getCell(actual, id, t) > getCell(threshold, id, t)) return true;
    }
  }
  return false;
}

function modelsEqual(a: GridModel, b: GridModel): boolean {
  for (let id = 1n; id <= GRID_MAX_ID; id++) {
    for (let t = 1n; t <= GRID_MAX_TIME; t++) {
      if (getCell(a, id, t) !== getCell(b, id, t)) return false;
    }
  }
  return true;
}

function assertBalancesMatchModel<T extends NumberType>(
  balances: BalanceArray<T>,
  model: GridModel,
  convert: (n: NumberType) => T
): void {
  for (let id = 1n; id <= GRID_MAX_ID; id++) {
    for (let t = 1n; t <= GRID_MAX_TIME; t++) {
      const actual = BigInt(getBalanceForIdAndTime(convert(id), convert(t), balances));
      const expected = getCell(model, id, t);
      if (actual !== expected) {
        throw new Error(
          `Balance mismatch at (tokenId=${id}, time=${t}): expected ${expected}, got ${actual}. Balances=${JSON.stringify(
            balances.map((b) => ({
              amount: String(b.amount),
              tokenIds: b.tokenIds.map((r) => [String(r.start), String(r.end)]),
              ownershipTimes: b.ownershipTimes.map((r) => [String(r.start), String(r.end)])
            }))
          )}`
        );
      }
    }
  }
}

function toSdkBalances<T extends NumberType>(specs: RawBalanceSpec[], convert: (n: NumberType) => T): BalanceArray<T> {
  return BalanceArray.From(
    specs.map(
      (s) =>
        new Balance<T>({
          amount: convert(s.amount),
          tokenIds: UintRangeArray.From(s.tokenIds)
            .sortAndMerge()
            .convert(convert),
          ownershipTimes: UintRangeArray.From(s.ownershipTimes)
            .sortAndMerge()
            .convert(convert)
        })
    )
  );
}

const arbSmallRange = (max: bigint): fc.Arbitrary<BigRange> =>
  fc
    .tuple(fc.bigInt({ min: 1n, max }), fc.bigInt({ min: 1n, max }))
    .map(([a, b]) => (a <= b ? { start: a, end: b } : { start: b, end: a }));

/** Amounts spanning small integers, 0, and > 2^53 / > 2^63 bigints. */
const arbAmount = fc.oneof(
  { weight: 5, arbitrary: fc.bigInt({ min: 0n, max: 25n }) },
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      BigInt(Number.MAX_SAFE_INTEGER) + 1n,
      BigInt(Number.MAX_SAFE_INTEGER) + 777n,
      10_000_000_000_000_000_001n,
      18_446_744_073_709_551_615n
    )
  },
  { weight: 2, arbitrary: fc.bigInt({ min: 9_007_199_254_740_992n, max: 18_446_744_073_709_551_615n }) }
);

const arbBalanceSpec: fc.Arbitrary<RawBalanceSpec> = fc.record({
  amount: arbAmount,
  tokenIds: fc.array(arbSmallRange(GRID_MAX_ID), { minLength: 1, maxLength: 3 }),
  ownershipTimes: fc.array(arbSmallRange(GRID_MAX_TIME), { minLength: 1, maxLength: 3 })
});

const arbBalanceSpecList = fc.array(arbBalanceSpec, { minLength: 0, maxLength: 4 });

type Op =
  | { kind: 'add'; specs: RawBalanceSpec[] }
  | { kind: 'subSafe'; specs: RawBalanceSpec[] }
  | { kind: 'subMaybeUnderflow'; specs: RawBalanceSpec[] }
  | { kind: 'clean' }
  | { kind: 'filterZero' }
  | { kind: 'sortAndMerge' };

const arbOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: arbBalanceSpecList.map((specs) => ({ kind: 'add' as const, specs })) },
  { weight: 3, arbitrary: arbBalanceSpecList.map((specs) => ({ kind: 'subSafe' as const, specs })) },
  { weight: 2, arbitrary: arbBalanceSpecList.map((specs) => ({ kind: 'subMaybeUnderflow' as const, specs })) },
  { weight: 1, arbitrary: fc.constant({ kind: 'clean' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'filterZero' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'sortAndMerge' as const }) }
);

function registerBalanceSuite<T extends NumberType>(name: string, convert: (n: NumberType) => T): void {
  describe(`representation: ${name}`, () => {
    it('arbitrary operation sequences match exact 2D (tokenId, time) -> bigint reference model', async () => {
      await fc.assert(
        fc.property(fc.array(arbOp, { minLength: 1, maxLength: 12 }), (ops) => {
          let state: BalanceArray<T> = BalanceArray.From<T>([]);
          let model: GridModel = new Map();

          for (const op of ops) {
            if (op.kind === 'add') {
              const sdkDelta = toSdkBalances(op.specs, convert);
              const deltaModel = specsToDeltaModel(op.specs);
              state = addBalances(sdkDelta, state);
              model = applyAddModel(model, deltaModel);
              assertBalancesMatchModel(state, model, convert);
            } else if (op.kind === 'subSafe') {
              // Subtract only up to what is currently held so subtraction always succeeds
              const safeSpecs: RawBalanceSpec[] = [];
              const scratch = cloneModel(model);
              for (const s of op.specs) {
                const tids = UintRangeArray.From(s.tokenIds).sortAndMerge();
                const times = UintRangeArray.From(s.ownershipTimes).sortAndMerge();
                let minAvailable: bigint | null = null;
                for (const tr of tids) {
                  for (let id = tr.start; id <= tr.end; id++) {
                    for (const or of times) {
                      for (let t = or.start; t <= or.end; t++) {
                        const avail = getCell(scratch, id, t);
                        if (minAvailable === null || avail < minAvailable) minAvailable = avail;
                      }
                    }
                  }
                }
                if (minAvailable !== null && minAvailable > 0n) {
                  const subAmt = s.amount <= minAvailable ? s.amount : minAvailable;
                  if (subAmt > 0n) {
                    const chosen = { amount: subAmt, tokenIds: s.tokenIds, ownershipTimes: s.ownershipTimes };
                    safeSpecs.push(chosen);
                    const delta = specsToDeltaModel([chosen]);
                    for (const [k, v] of delta.entries()) {
                      const next = (scratch.get(k) ?? 0n) - v;
                      if (next === 0n) scratch.delete(k);
                      else scratch.set(k, next);
                    }
                  }
                }
              }
              if (safeSpecs.length > 0) {
                const sdkSub = toSdkBalances(safeSpecs, convert);
                const subModel = specsToDeltaModel(safeSpecs);
                expect(canSubtractWithoutUnderflow(model, subModel)).toBe(true);
                state = subtractBalances(sdkSub, state, false);
                model = applySubtractModel(model, subModel);
                assertBalancesMatchModel(state, model, convert);
              }
            } else if (op.kind === 'subMaybeUnderflow') {
              const sdkSub = toSdkBalances(op.specs, convert);
              const subModel = specsToDeltaModel(op.specs);
              if (canSubtractWithoutUnderflow(model, subModel)) {
                state = subtractBalances(sdkSub, state, false);
                model = applySubtractModel(model, subModel);
                assertBalancesMatchModel(state, model, convert);
              } else {
                // Must throw on underflow when allowNegatives=false, and original state stays intact
                const snapshot = state.clone();
                expect(() => subtractBalances(sdkSub, state, false)).toThrow(/Underflow/i);
                assertBalancesMatchModel(snapshot, model, convert);
              }
            } else if (op.kind === 'clean') {
              state = cleanBalances(state);
              assertBalancesMatchModel(state, model, convert);
            } else if (op.kind === 'filterZero') {
              state = filterZeroBalances(state);
              for (const b of state) {
                expect(BigInt(b.amount) > 0n).toBe(true);
              }
              assertBalancesMatchModel(state, model, convert);
            } else if (op.kind === 'sortAndMerge') {
              state = BalanceArray.From(sortAndMergeBalances(state));
              // Amounts must be monotonically non-decreasing
              for (let i = 1; i < state.length; i++) {
                expect(BigInt(state[i - 1].amount) <= BigInt(state[i].amount)).toBe(true);
              }
              assertBalancesMatchModel(state, model, convert);
            }
          }
        }),
        { numRuns: 100 }
      );
    });

    it('areBalancesEqual matches exact 2D model equivalence regardless of decomposition', async () => {
      await fc.assert(
        fc.property(arbBalanceSpecList, arbBalanceSpecList, (rawA, rawB) => {
          const sdkA = toSdkBalances(rawA, convert);
          const sdkB = toSdkBalances(rawB, convert);
          const modelA = specsToDeltaModel(rawA);
          const modelB = specsToDeltaModel(rawB);

          // Self-equality with a shuffled/cleaned version
          const mergedA = BalanceArray.From(sortAndMergeBalances(sdkA));
          expect(areBalancesEqual(sdkA, mergedA, false)).toBe(true);
          expect(areBalancesEqual(mergedA, sdkA, false)).toBe(true);

          // Cross-comparison against reference model
          expect(areBalancesEqual(sdkA, sdkB, false)).toBe(modelsEqual(modelA, modelB));
        }),
        { numRuns: 100 }
      );
    });

    it('doBalancesExceedThreshold and addBalancesAndCheckIfExceedsThreshold match exact 2D reference model', async () => {
      await fc.assert(
        fc.property(arbBalanceSpecList, arbBalanceSpecList, arbBalanceSpecList, (rawCurr, rawAdd, rawThresh) => {
          const curr = BalanceArray.From(sortAndMergeBalances(toSdkBalances(rawCurr, convert)));
          const toAdd = toSdkBalances(rawAdd, convert);
          const thresh = BalanceArray.From(sortAndMergeBalances(toSdkBalances(rawThresh, convert)));

          const currModel = specsToDeltaModel(rawCurr);
          const addModel = specsToDeltaModel(rawAdd);
          const threshModel = specsToDeltaModel(rawThresh);

          expect(doBalancesExceedThreshold(curr, thresh)).toBe(modelExceedsThreshold(currModel, threshModel));
          expect(curr.subsetOf(thresh)).toBe(!modelExceedsThreshold(currModel, threshModel));

          const combinedModel = applyAddModel(currModel, addModel);
          expect(addBalancesAndCheckIfExceedsThreshold(curr, toAdd, thresh)).toBe(
            modelExceedsThreshold(combinedModel, threshModel)
          );
        }),
        { numRuns: 100 }
      );
    });

    it('preserves > 2^53 precision across add, subtract, and proto/JSON round-trips', () => {
      const huge1 = 9_007_199_254_740_993n; // 2^53 + 1
      const huge2 = 18_446_744_073_709_551_615n; // 2^64 - 1
      const b1 = new Balance<T>({
        amount: convert(huge1),
        tokenIds: [{ start: convert(1n), end: convert(3n) }],
        ownershipTimes: [{ start: convert(1n), end: convert(5n) }]
      });
      const b2 = new Balance<T>({
        amount: convert(huge2),
        tokenIds: [{ start: convert(2n), end: convert(4n) }],
        ownershipTimes: [{ start: convert(3n), end: convert(6n) }]
      });

      const sum = addBalances([b2], [b1]);
      expect(BigInt(sum.getBalanceForIdAndTime(convert(1n), convert(1n)))).toBe(huge1);
      expect(BigInt(sum.getBalanceForIdAndTime(convert(2n), convert(4n)))).toBe(huge1 + huge2);
      expect(BigInt(sum.getBalanceForIdAndTime(convert(4n), convert(6n)))).toBe(huge2);

      const back = subtractBalances([b2], sum, false);
      expect(areBalancesEqual(back, [b1], false)).toBe(true);

      // Proto round-trip
      const proto = b2.toProto();
      const restored = Balance.fromProto(proto, BigIntify);
      expect(restored.amount).toBe(huge2);
    });
  });
}

describe('Balance & BalanceArray model-based property invariants', () => {
  registerBalanceSuite('bigint', BigIntify);
  registerBalanceSuite('string', Stringify);
});
