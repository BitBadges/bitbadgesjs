import { bech32 } from 'bech32';
import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import { type NumberType } from '@/common/string-numbers.js';
import type { iBalance } from '@/interfaces/types/core.js';
import { AddressList } from './addressLists.js';
import {
  ApprovalCriteriaWithDetails,
  CollectionApprovalWithDetails,
  validateCollectionApprovalsUpdate
} from './approvals.js';
import { addBalances, areBalancesEqual, Balance, BalanceArray, doBalancesExceedThreshold, subtractBalances } from './balances.js';
import {
  MergeUniversalPermissionDetails,
  universalPermissionDetailsOverlap,
  type UniversalPermissionDetails
} from './overlaps.js';
import {
  CollectionApprovalPermission,
  CollectionApprovalPermissionWithDetails,
  TokenIdsActionPermission
} from './permissions.js';
import { diffChecks, jsonStringifyEqual } from './review-ux/diff.js';
import { computeTransferDigest, transferDigestPreimage } from './transfer-digest.js';
import {
  createBalanceMapForOffChainBalances,
  getTransfersFromTransfersWithIncrements,
  Transfer,
  type iTransferWithIncrements
} from './transfers.js';
import { UintRange, UintRangeArray } from './uintRanges.js';

// Deterministic Mulberry32 PRNG for reproducible randomized differential testing
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    const val = (obj as Record<string, unknown>)[key];
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

function makeBech32Address(index: number): string {
  const bytes = new Uint8Array(20);
  bytes[0] = 2;
  bytes[16] = (index >>> 24) & 0xff;
  bytes[17] = (index >>> 16) & 0xff;
  bytes[18] = (index >>> 8) & 0xff;
  bytes[19] = index & 0xff;
  return bech32.encode('bb', bech32.toWords(bytes));
}

function makeEthAddress(index: number): string {
  const hex = index.toString(16).padStart(40, '0');
  return `0x${hex}`;
}

// ============================================================================
// Reference naive implementations for differential testing
// ============================================================================

interface NaiveRect {
  tStart: bigint;
  tEnd: bigint;
  oStart: bigint;
  oEnd: bigint;
  amount: bigint;
}

function expandToRects<T extends NumberType>(bals: iBalance<T>[], sign: bigint): NaiveRect[] {
  const out: NaiveRect[] = [];
  for (const b of bals) {
    const amt = BigInt(b.amount) * sign;
    if (amt === 0n) continue;
    const tNorm = UintRangeArray.From(b.tokenIds).sortAndMerge();
    const oNorm = UintRangeArray.From(b.ownershipTimes).sortAndMerge();
    for (const tr of tNorm) {
      for (const or of oNorm) {
        out.push({
          tStart: BigInt(tr.start),
          tEnd: BigInt(tr.end),
          oStart: BigInt(or.start),
          oEnd: BigInt(or.end),
          amount: amt
        });
      }
    }
  }
  return out;
}

function evalPointGrid(rects: NaiveRect[], x: bigint, y: bigint): bigint {
  let sum = 0n;
  for (const r of rects) {
    if (r.tStart <= x && x <= r.tEnd && r.oStart <= y && y <= r.oEnd) {
      sum += r.amount;
    }
  }
  return sum;
}

function refCreateBalanceMapForOffChainBalances<T extends NumberType>(transfersWithIncrements: iTransferWithIncrements<T>[]) {
  const balanceMap: Record<string, BalanceArray<T>> = {};
  if (transfersWithIncrements.some((x) => x.durationFromTimestamp)) {
    throw new Error('durationFromTimestamp is not supported in createBalanceMapForOffChainBalances');
  }
  const transfers = getTransfersFromTransfersWithIncrements(transfersWithIncrements, 0n as T);
  for (let idx = 0; idx < transfers.length; idx++) {
    const transfer = transfers[idx];
    for (let j = 0; j < transfer.toAddresses.length; j++) {
      const address = transfer.toAddresses[j];
      const bitbadgesAddress = convertToBitBadgesAddress(address);
      let currBalances = balanceMap[bitbadgesAddress];
      if (!currBalances) {
        currBalances = new BalanceArray<T>();
        balanceMap[bitbadgesAddress] = currBalances;
      }
      currBalances.addBalances(transfer.balances);
    }
  }
  return balanceMap;
}

function refCanonicalizeTransferBalances<T extends NumberType>(balances: iBalance<T>[]) {
  const cleaned = balances.map(
    (b) =>
      new Balance<bigint>({
        amount: BigInt(b.amount),
        tokenIds: b.tokenIds.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) })),
        ownershipTimes: b.ownershipTimes.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }))
      })
  );
  const reduced = addBalances<bigint>(cleaned, []);
  const byAmt = new Map<bigint, Array<{ tokenIds: { start: bigint; end: bigint }[]; ownershipTimes: { start: bigint; end: bigint }[] }>>();
  for (const b of reduced) {
    if (b.amount === 0n || b.tokenIds.length === 0 || b.ownershipTimes.length === 0) continue;
    const entry = {
      tokenIds: b.tokenIds.map((r) => ({ start: r.start, end: r.end })),
      ownershipTimes: b.ownershipTimes.map((r) => ({ start: r.start, end: r.end }))
    };
    const arr = byAmt.get(b.amount) ?? [];
    arr.push(entry);
    byAmt.set(b.amount, arr);
  }

  const out: Array<{ amount: bigint; tokenIds: { start: bigint; end: bigint }[]; ownershipTimes: { start: bigint; end: bigint }[] }> = [];
  for (const [amount, group] of byAmt.entries()) {
    const ySet = new Set<bigint>();
    for (const g of group) {
      for (const t of g.ownershipTimes) {
        ySet.add(t.start);
        ySet.add(t.end + 1n);
      }
    }
    const ys = Array.from(ySet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const slabsByX = new Map<string, { tokenIds: { start: bigint; end: bigint }[]; ownershipTimes: { start: bigint; end: bigint }[] }>();
    for (let i = 0; i < ys.length - 1; i++) {
      const yStart = ys[i];
      const yEnd = ys[i + 1] - 1n;
      const xRanges: { start: bigint; end: bigint }[] = [];
      for (const g of group) {
        if (g.ownershipTimes.some((t) => t.start <= yStart && t.end >= yEnd)) {
          for (const r of g.tokenIds) xRanges.push({ start: r.start, end: r.end });
        }
      }
      if (xRanges.length === 0) continue;
      const mergedX = UintRangeArray.From(xRanges)
        .sortAndMerge()
        .map((r) => ({ start: r.start, end: r.end }));
      const key = mergedX.map((r) => `${r.start}-${r.end}`).join(',');
      const existing = slabsByX.get(key);
      if (existing) {
        const last = existing.ownershipTimes[existing.ownershipTimes.length - 1];
        if (yStart <= last.end + 1n) last.end = yEnd;
        else existing.ownershipTimes.push({ start: yStart, end: yEnd });
      } else {
        slabsByX.set(key, { tokenIds: mergedX, ownershipTimes: [{ start: yStart, end: yEnd }] });
      }
    }
    for (const slab of slabsByX.values()) {
      out.push({ amount, tokenIds: slab.tokenIds, ownershipTimes: slab.ownershipTimes });
    }
  }
  out.sort((a, b) => {
    if (a.amount !== b.amount) return a.amount < b.amount ? -1 : 1;
    const minT = Math.min(a.tokenIds.length, b.tokenIds.length);
    for (let i = 0; i < minT; i++) {
      if (a.tokenIds[i].start !== b.tokenIds[i].start) return a.tokenIds[i].start < b.tokenIds[i].start ? -1 : 1;
      if (a.tokenIds[i].end !== b.tokenIds[i].end) return a.tokenIds[i].end < b.tokenIds[i].end ? -1 : 1;
    }
    if (a.tokenIds.length !== b.tokenIds.length) return a.tokenIds.length - b.tokenIds.length;
    const minO = Math.min(a.ownershipTimes.length, b.ownershipTimes.length);
    for (let i = 0; i < minO; i++) {
      if (a.ownershipTimes[i].start !== b.ownershipTimes[i].start) return a.ownershipTimes[i].start < b.ownershipTimes[i].start ? -1 : 1;
      if (a.ownershipTimes[i].end !== b.ownershipTimes[i].end) return a.ownershipTimes[i].end < b.ownershipTimes[i].end ? -1 : 1;
    }
    return a.ownershipTimes.length - b.ownershipTimes.length;
  });
  return out;
}

function refMergeDuplicateBucket<T>(items: T[], getKey: (x: T) => string, union: (a: T, b: T) => T): T[] {
  const work = items.slice();
  let mergedPair = true;
  while (mergedPair) {
    mergedPair = false;
    outer: for (let a = 0; a < work.length; a++) {
      for (let b = a + 1; b < work.length; b++) {
        if (getKey(work[a]) !== getKey(work[b])) {
          const u = union(work[a], work[b]);
          work.splice(b, 1);
          work.splice(a, 1);
          work.push(u);
          mergedPair = true;
          break outer;
        }
      }
    }
  }
  return work;
}

// ============================================================================
// 1. balances.ts: sparse hierarchical bitset (U > 128) & lazy segtree (U > 32)
// ============================================================================

describe('balances.ts 2D sweep hierarchical bitset & lazy segment-tree parity', () => {
  test('addBalances & subtractBalances exact parity across bitset word boundaries (U = 32, 128, 129, 256, 1100)', () => {
    const rng = createRng(0x51a70001);
    const yCounts = [10, 32, 33, 128, 129, 200, 1100];

    for (const numTimes of yCounts) {
      const existing: iBalance<bigint>[] = [];
      const deltas: iBalance<bigint>[] = [];

      for (let i = 0; i < numTimes; i++) {
        const yStart = BigInt(i * 10 + 1);
        const yEnd = yStart + BigInt(randInt(rng, 2, 15));
        const xStart = BigInt(randInt(rng, 1, 20));
        const xEnd = xStart + BigInt(randInt(rng, 0, 10));
        existing.push({
          amount: BigInt(randInt(rng, 1, 20)),
          tokenIds: [{ start: xStart, end: xEnd }],
          ownershipTimes: [{ start: yStart, end: yEnd }]
        });
        if (i % 2 === 0) {
          deltas.push({
            amount: BigInt(randInt(rng, 1, 10)),
            tokenIds: [{ start: xStart, end: xEnd }],
            ownershipTimes: [{ start: yStart, end: yEnd }]
          });
        }
      }

      const frozenExisting = deepFreeze(existing.map((b) => ({ ...b, tokenIds: b.tokenIds.map((r) => ({ ...r })), ownershipTimes: b.ownershipTimes.map((r) => ({ ...r })) })));
      const frozenDeltas = deepFreeze(deltas.map((b) => ({ ...b, tokenIds: b.tokenIds.map((r) => ({ ...r })), ownershipTimes: b.ownershipTimes.map((r) => ({ ...r })) })));

      const added = addBalances(frozenDeltas, frozenExisting);
      const subtracted = subtractBalances(frozenDeltas, added, false);

      // Exact round-trip: (existing + deltas) - deltas === existing
      expect(areBalancesEqual(subtracted, frozenExisting, false)).toBe(true);
      expect(doBalancesExceedThreshold(frozenExisting, added)).toBe(false);
      expect(doBalancesExceedThreshold(added, frozenExisting)).toBe(true);

      // Verify exact point values on sampled coordinates for smaller U
      if (numTimes <= 200) {
        const expectedRects = [...expandToRects(frozenExisting, 1n), ...expandToRects(frozenDeltas, 1n)];
        const actualRects = expandToRects(added, 1n);
        for (let s = 0; s < 60; s++) {
          const x = BigInt(randInt(rng, 1, 32));
          const y = BigInt(randInt(rng, 1, numTimes * 10 + 20));
          expect(evalPointGrid(actualRects, x, y)).toBe(evalPointGrid(expectedRects, x, y));
        }
      }
    }
  });

  test('checkSweepInvariant2D (equalBalances / doBalancesExceedThreshold) 200 randomized differential trials across U > 32 & U > 128', () => {
    const rng = createRng(0x51a70002);

    for (let trial = 0; trial < 200; trial++) {
      const n = trial < 40 ? randInt(rng, 18, 45) : randInt(rng, 70, 160);
      const baseTime = trial % 3 === 0 ? 9007199254740993n : 1n; // > Number.MAX_SAFE_INTEGER on 1/3 of trials
      const a: iBalance<bigint>[] = [];
      const b: iBalance<bigint>[] = [];

      for (let i = 0; i < n; i++) {
        const tStart = BigInt(randInt(rng, 1, 12));
        const tEnd = tStart + BigInt(randInt(rng, 0, 5));
        const oStart = baseTime + BigInt(i * 5 + randInt(rng, 0, 2));
        const oEnd = oStart + BigInt(randInt(rng, 1, 12));
        const amt = BigInt(randInt(rng, 1, 5));
        a.push({ amount: amt, tokenIds: [{ start: tStart, end: tEnd }], ownershipTimes: [{ start: oStart, end: oEnd }] });
        b.push({ amount: amt, tokenIds: [{ start: tStart, end: tEnd }], ownershipTimes: [{ start: oStart, end: oEnd }] });
      }

      // Optionally perturb one entry in b to exercise both true and false outcomes
      const mode = trial % 4;
      if (mode === 1) {
        const idx = randInt(rng, 0, b.length - 1);
        b[idx] = { ...b[idx], amount: b[idx].amount + 1n };
      } else if (mode === 2) {
        const idx = randInt(rng, 0, b.length - 1);
        b[idx] = { ...b[idx], amount: b[idx].amount > 1n ? b[idx].amount - 1n : 0n };
      } else if (mode === 3) {
        // Split one entry in b into two time halves (still equal!)
        const idx = randInt(rng, 0, b.length - 1);
        const orig = b[idx];
        const o0 = orig.ownershipTimes[0];
        if (o0.end > o0.start) {
          const mid = (o0.start + o0.end) / 2n;
          b.splice(
            idx,
            1,
            { ...orig, ownershipTimes: [{ start: o0.start, end: mid }] },
            { ...orig, ownershipTimes: [{ start: mid + 1n, end: o0.end }] }
          );
        }
      }

      // Reference via addBalances/subtractBalances
      const diffA = addBalances(a, []);
      const diffB = addBalances(b, []);
      const expectedEqual =
        diffA.length === diffB.length &&
        diffA.every((x, i) => {
          const y = diffB[i];
          return (
            x.amount === y.amount &&
            x.tokenIds.length === y.tokenIds.length &&
            x.ownershipTimes.length === y.ownershipTimes.length &&
            x.tokenIds.every((r, j) => r.start === y.tokenIds[j].start && r.end === y.tokenIds[j].end) &&
            x.ownershipTimes.every((r, j) => r.start === y.ownershipTimes[j].start && r.end === y.ownershipTimes[j].end)
          );
        });

      let expectedExceeds = false;
      try {
        subtractBalances(a, b, false);
        expectedExceeds = false;
      } catch {
        expectedExceeds = true;
      }

      expect(areBalancesEqual(a, b, false)).toBe(expectedEqual);
      expect(doBalancesExceedThreshold(a, b)).toBe(expectedExceeds);
    }
  });

  test('subtractBalances underflow detection in sparse bitset path (U > 128) & cancelling deltas back to 0', () => {
    const existing: iBalance<bigint>[] = [];
    const deltas: iBalance<bigint>[] = [];
    for (let i = 0; i < 160; i++) {
      const y = BigInt(i * 10 + 1);
      existing.push({ amount: 5n, tokenIds: [{ start: 1n, end: 10n }], ownershipTimes: [{ start: y, end: y + 4n }] });
      deltas.push({ amount: 5n, tokenIds: [{ start: 1n, end: 10n }], ownershipTimes: [{ start: y, end: y + 4n }] });
    }
    // Exact cancellation clears every bit back to 0
    const zeroed = subtractBalances(deltas, existing, false);
    expect(zeroed.length).toBe(0);

    // One single slice underflows
    const badDeltas = [...deltas, { amount: 1n, tokenIds: [{ start: 5n, end: 5n }], ownershipTimes: [{ start: 801n, end: 802n }] }];
    expect(() => subtractBalances(badDeltas, existing, false)).toThrow('Underflow when subtracting uint64s');

    // With allowUnderflow = true, succeeds with -1n on that slice
    const neg = subtractBalances(badDeltas, existing, true);
    expect(neg.length).toBe(1);
    expect(neg[0].amount).toBe(-1n);
    expect(neg[0].tokenIds[0].start).toBe(5n);
    expect(neg[0].ownershipTimes[0].start).toBe(801n);
  });
});

// ============================================================================
// 2. transfers.ts: createBalanceMapForOffChainBalances & increments
// ============================================================================

describe('transfers.ts createBalanceMapForOffChainBalances differential parity', () => {
  test('500 randomized differential trials across bigint/number/string, repeated & mixed-format addresses, increments, frozen inputs', () => {
    const rng = createRng(0x51a70003);
    const addrPool = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? makeEthAddress(i + 1) : makeBech32Address(i + 1)));

    for (let trial = 0; trial < 500; trial++) {
      const numType = trial % 3; // 0 = bigint, 1 = number, 2 = string
      const cast = (v: bigint): any => (numType === 0 ? v : numType === 1 ? Number(v) : v.toString());
      const numTransfers = trial < 10 ? trial % 3 : randInt(rng, 1, 12);
      const transfers: iTransferWithIncrements<any>[] = [];

      for (let t = 0; t < numTransfers; t++) {
        const numRecip = randInt(rng, 0, 8);
        const toAddresses: string[] = [];
        for (let r = 0; r < numRecip; r++) {
          toAddresses.push(addrPool[randInt(rng, 0, addrPool.length - 1)]);
        }
        const useIncTok = rng() < 0.4 && numRecip > 0;
        const useIncOwn = rng() < 0.3 && numRecip > 0;
        const numBals = randInt(rng, 0, 3);
        const balances: iBalance<any>[] = [];
        for (let b = 0; b < numBals; b++) {
          const tStart = BigInt(randInt(rng, 1, 15));
          const tEnd = tStart + BigInt(randInt(rng, 0, 3));
          const oStart = BigInt(randInt(rng, 1, 20));
          const oEnd = oStart + BigInt(randInt(rng, 0, 5));
          const amt = rng() < 0.1 ? 0n : BigInt(randInt(rng, 1, 5));
          balances.push({
            amount: cast(amt),
            tokenIds: [{ start: cast(tStart), end: cast(tEnd) }],
            ownershipTimes: rng() < 0.05 ? [] : [{ start: cast(oStart), end: cast(oEnd) }]
          });
        }
        const tr: iTransferWithIncrements<any> = {
          from: 'Mint',
          toAddresses,
          balances
        };
        if (useIncTok) tr.incrementTokenIdsBy = cast(BigInt(randInt(rng, 1, 3)));
        if (useIncOwn) tr.incrementOwnershipTimesBy = cast(BigInt(randInt(rng, 1, 4)));
        if (rng() < 0.2 && numRecip > 0) tr.toAddressesLength = cast(BigInt(randInt(rng, 1, numRecip)));
        transfers.push(tr);
      }

      const frozen = deepFreeze(transfers);
      const expected = refCreateBalanceMapForOffChainBalances(frozen);
      const actual = createBalanceMapForOffChainBalances(frozen);

      expect(Object.keys(actual)).toEqual(Object.keys(expected));
      for (const addr of Object.keys(expected)) {
        expect(actual[addr].map((x) => x.toJson())).toEqual(expected[addr].map((x) => x.toJson()));
      }
    }
  });

  test('error parity & getTransfersFromTransfersWithIncrements clone safety on frozen inputs', () => {
    const addr1 = makeBech32Address(100);
    // durationFromTimestamp error
    expect(() =>
      createBalanceMapForOffChainBalances([
        {
          from: 'Mint',
          toAddresses: [addr1],
          balances: [{ amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 10n }] }],
          durationFromTimestamp: 10n
        }
      ])
    ).toThrow('durationFromTimestamp is not supported in createBalanceMapForOffChainBalances');

    // invalid idRanges error
    expect(() =>
      createBalanceMapForOffChainBalances([
        {
          from: 'Mint',
          toAddresses: [addr1],
          balances: [{ amount: 1n, tokenIds: [], ownershipTimes: [{ start: 1n, end: 10n }] }]
        }
      ])
    ).toThrow('invalid idRanges');

    // negative amount error
    expect(() =>
      createBalanceMapForOffChainBalances([
        {
          from: 'Mint',
          toAddresses: [addr1],
          balances: [{ amount: -1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 10n }] }]
        }
      ])
    ).toThrow('Negative inputs are not allowed for uint64 addition');

    // zero-amount then different type matches sequential addBalances behavior
    const mixedAfterZero: iTransferWithIncrements<any>[] = [
      {
        from: 'Mint',
        toAddresses: [addr1],
        balances: [{ amount: 0n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 10n }] }]
      },
      {
        from: 'Mint',
        toAddresses: [addr1],
        balances: [{ amount: '3', tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 10n }] }]
      }
    ];
    expect(createBalanceMapForOffChainBalances(mixedAfterZero)[addr1].map((x) => x.toJson())).toEqual(
      refCreateBalanceMapForOffChainBalances(mixedAfterZero)[addr1].map((x) => x.toJson())
    );

    // getTransfersFromTransfersWithIncrements: mutating returned transfer[0] must NOT mutate transfer[1]
    const expanded = getTransfersFromTransfersWithIncrements(
      deepFreeze([
        {
          from: 'Mint',
          toAddresses: [addr1, makeBech32Address(101)],
          balances: [{ amount: 1n, tokenIds: [{ start: 1n, end: 2n }], ownershipTimes: [{ start: 1n, end: 10n }] }],
          incrementTokenIdsBy: 2n
        }
      ]),
      0n
    );
    expect(expanded.length).toBe(2);
    expect(expanded[0]).toBeInstanceOf(Transfer);
    expect(expanded[0].balances[0].tokenIds[0].start).toBe(1n);
    expect(expanded[1].balances[0].tokenIds[0].start).toBe(3n);
    expanded[0].balances[0].tokenIds[0].start = 999n;
    expect(expanded[1].balances[0].tokenIds[0].start).toBe(3n);
  });
});

// ============================================================================
// 3. overlaps.ts: MergeUniversalPermissionDetails duplicate-bucket reduction
// ============================================================================

describe('overlaps.ts MergeUniversalPermissionDetails duplicate-bucket O(B) parity', () => {
  const makeDetail = (
    tokenIds: [bigint, bigint],
    toAddrs?: string[],
    whitelist = true
  ): UniversalPermissionDetails => ({
    tokenId: new UintRange({ start: tokenIds[0], end: tokenIds[1] }),
    timelineTime: new UintRange({ start: 1n, end: 100n }),
    transferTime: new UintRange({ start: 1n, end: 100n }),
    ownershipTime: new UintRange({ start: 1n, end: 100n }),
    toList: toAddrs
      ? new AddressList({ listId: '', addresses: toAddrs, whitelist, uri: '', customData: '', createdBy: '' })
      : AddressList.AllAddresses(),
    fromList: AddressList.AllAddresses(),
    initiatedByList: AddressList.AllAddresses(),
    approvalIdList: AddressList.AllAddresses(),
    permanentlyPermittedTimes: UintRangeArray.From<bigint>([]),
    permanentlyForbiddenTimes: UintRangeArray.From<bigint>([]),
    arbitraryValue: 'v'
  });

  test('adversarial duplicate patterns including B u C === A multiplicity edge case', () => {
    // [B=[1,2], C=[3,4], A=[1,4], A=[1,4]] -> B u C = [1,4] = A -> leaves 3 identical copies of [1,4]
    const b = makeDetail([1n, 2n]);
    const c = makeDetail([3n, 4n]);
    const a1 = makeDetail([1n, 4n]);
    const a2 = makeDetail([1n, 4n]);
    const res = MergeUniversalPermissionDetails([b, c, a1, a2]);
    const expected = refMergeDuplicateBucket(
      [UintRangeArray.From([b.tokenId]), UintRangeArray.From([c.tokenId]), UintRangeArray.From([a1.tokenId]), UintRangeArray.From([a2.tokenId])],
      (r) => r.map((x) => `${x.start}-${x.end}`).join(','),
      (x, y) => UintRangeArray.From([...x, ...y]).sortAndMerge()
    );
    expect(res.length).toBe(expected.length);
    expect(res.length).toBe(3);
    for (let i = 0; i < res.length; i++) {
      expect(res[i].tokenIds.map((x) => x.toJson())).toEqual(expected[i].map((x) => x.toJson()));
    }
  });

  test('500 randomized differential trials with duplicate range buckets AND duplicate AddressList buckets', () => {
    const rng = createRng(0x51a70004);
    const addrs = Array.from({ length: 8 }, (_, i) => makeBech32Address(200 + i));

    for (let trial = 0; trial < 500; trial++) {
      const len = trial < 10 ? trial % 4 : randInt(rng, 2, 24);
      const isListDim = trial % 2 === 1;

      if (!isListDim) {
        const rangePool: [bigint, bigint][] = [
          [1n, 2n],
          [3n, 4n],
          [1n, 4n],
          [5n, 6n],
          [2n, 5n],
          [10n, 12n]
        ];
        const details: UniversalPermissionDetails[] = [];
        for (let i = 0; i < len; i++) {
          details.push(makeDetail(rangePool[randInt(rng, 0, rangePool.length - 1)]));
        }
        const actual = MergeUniversalPermissionDetails(details);
        const expected = refMergeDuplicateBucket(
          details.map((d) => UintRangeArray.From([d.tokenId])),
          (r) => r.map((x) => `${x.start}-${x.end}`).join(','),
          (x, y) => UintRangeArray.From([...x, ...y]).sortAndMerge()
        );
        expect(actual.length).toBe(expected.length);
        for (let i = 0; i < expected.length; i++) {
          expect(actual[i].tokenIds.map((x) => x.toJson())).toEqual(expected[i].map((x) => x.toJson()));
        }
      } else {
        const listPool = [
          [addrs[0]],
          [addrs[1]],
          [addrs[0], addrs[1]],
          [addrs[2]],
          [addrs[1], addrs[2]],
          [addrs[3], addrs[4]]
        ];
        const details: UniversalPermissionDetails[] = [];
        for (let i = 0; i < len; i++) {
          details.push(makeDetail([1n, 1n], listPool[randInt(rng, 0, listPool.length - 1)], true));
        }
        // Force duplicate keys on 80% of trials so `reduceDuplicateMergeBucket` is heavily exercised
        if (trial % 5 !== 0 && details.length >= 2) {
          details.push(makeDetail([1n, 1n], [...details[0].toList.addresses], true));
        }
        const actual = MergeUniversalPermissionDetails(details);
        const listKey = (l: AddressList) =>
          l.addresses.length === 0
            ? l.whitelist
              ? 'W'
              : 'B'
            : `${l.whitelist ? 'W' : 'B'}:${l.addresses.length}${l.addresses.map((a) => `|${a.length}:${a}`).join('')}`;
        const rawLists = details.map((d) => d.toList);
        const hasDup = new Set(rawLists.map(listKey)).size < rawLists.length;
        const expected = hasDup
          ? refMergeDuplicateBucket(rawLists, listKey, (x, y) => AddressList.computeUnion(x, y))
          : rawLists.length <= 1
            ? rawLists
            : [rawLists.slice(1).reduce((acc, cur) => AddressList.computeUnion(acc, cur), rawLists[0])];
        expect(actual.length).toBe(expected.length);
        for (let i = 0; i < expected.length; i++) {
          expect(listKey(actual[i].toList)).toBe(listKey(expected[i]));
        }
      }
    }
  });
});

// ============================================================================
// 4. permissions.ts: checkNotForbiddenForAllOverlaps interval-tree parity
// ============================================================================

describe('permissions.ts checkNotForbiddenForAllOverlaps StaticIntervalTree parity', () => {
  test('500 randomized differential trials across D < 16, D = 16, D > 16, TokenIdsActionPermission & CollectionApprovalPermission', () => {
    const rng = createRng(0x51a70005);
    const blockTime = 500n;

    for (let trial = 0; trial < 500; trial++) {
      const useApprovalPerm = trial % 2 === 1;
      const numPerms = randInt(rng, 0, 25);
      const numDetails = trial < 30 ? randInt(rng, 0, 20) : randInt(rng, 16, 60);

      if (!useApprovalPerm) {
        const perms: TokenIdsActionPermission<bigint>[] = [];
        for (let p = 0; p < numPerms; p++) {
          const s = BigInt(randInt(rng, 1, 200));
          const e = s + BigInt(randInt(rng, 0, 10));
          const forbidden = rng() < 0.4;
          perms.push(
            new TokenIdsActionPermission({
              tokenIds: [{ start: s, end: e }],
              permanentlyPermittedTimes: [],
              permanentlyForbiddenTimes: forbidden ? [{ start: 1n, end: 1000n }] : []
            })
          );
        }

        const details: { tokenIds: UintRangeArray<bigint> }[] = [];
        for (let d = 0; d < numDetails; d++) {
          const s = BigInt(randInt(rng, 1, 250));
          const e = s + BigInt(randInt(rng, 0, 5));
          details.push({ tokenIds: UintRangeArray.From([{ start: s, end: e }]) });
        }

        const actual = TokenIdsActionPermission.check(details, perms, blockTime);

        // Reference: check first forbidden permission (after GetFirstMatchOnly) that overlaps any detail
        // Since perms may overlap, verify against small-D brute force by calling check individually on each perm
        let expectedNull = true;
        const firstMatches = perms.map((x) => x.castToUniversalPermission());
        const { GetFirstMatchOnly } = require('./overlaps.js');
        const permDetails: UniversalPermissionDetails[] = GetFirstMatchOnly(firstMatches);
        let expectedErrTokenRange: [bigint, bigint] | null = null;
        for (const pd of permDetails) {
          if (!pd.permanentlyForbiddenTimes.searchIfExists(blockTime)) continue;
          const overlapsAny = details.some((det) =>
            det.tokenIds.some((r) => pd.tokenId.start <= r.end && r.start <= pd.tokenId.end)
          );
          if (overlapsAny) {
            expectedNull = false;
            expectedErrTokenRange = [pd.tokenId.start, pd.tokenId.end];
            break;
          }
        }

        if (expectedNull) {
          expect(actual).toBeNull();
        } else {
          expect(actual).not.toBeNull();
          expect(actual!.message).toContain(`for the token ids ${expectedErrTokenRange![0]} to ${expectedErrTokenRange![1]}`);
        }
      } else {
        const allFullTokenIds = trial % 4 === 3;
        const perms: CollectionApprovalPermissionWithDetails<bigint>[] = [];
        for (let p = 0; p < numPerms; p++) {
          const tS = allFullTokenIds ? 1n : BigInt(randInt(rng, 1, 100));
          const tE = allFullTokenIds ? GO_MAX_UINT_64 : tS + BigInt(randInt(rng, 0, 8));
          const oS = BigInt(randInt(rng, 1, 100));
          const oE = oS + BigInt(randInt(rng, 0, 8));
          perms.push(
            new CollectionApprovalPermissionWithDetails({
              fromListId: 'All',
              toListId: 'All',
              initiatedByListId: 'All',
              approvalId: 'All',
              fromList: AddressList.AllAddresses(),
              toList: AddressList.AllAddresses(),
              initiatedByList: AddressList.AllAddresses(),
              tokenIds: [{ start: tS, end: tE }],
              transferTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
              ownershipTimes: [{ start: oS, end: oE }],
              permanentlyPermittedTimes: [],
              permanentlyForbiddenTimes: rng() < 0.4 ? [{ start: 1n, end: 1000n }] : []
            })
          );
        }

        const details = [];
        for (let d = 0; d < numDetails; d++) {
          const tS = allFullTokenIds ? 1n : BigInt(randInt(rng, 1, 120));
          const tE = allFullTokenIds ? GO_MAX_UINT_64 : tS + BigInt(randInt(rng, 0, 5));
          const oS = BigInt(randInt(rng, 1, 120));
          const oE = oS + BigInt(randInt(rng, 0, 5));
          details.push({
            tokenIds: UintRangeArray.From([{ start: tS, end: tE }]),
            ownershipTimes: UintRangeArray.From([{ start: oS, end: oE }]),
            transferTimes: UintRangeArray.From([{ start: 1n, end: GO_MAX_UINT_64 }]),
            toList: AddressList.AllAddresses(),
            fromList: AddressList.AllAddresses(),
            initiatedByList: AddressList.AllAddresses(),
            approvalIdList: AddressList.AllAddresses()
          });
        }

        const actual = CollectionApprovalPermission.check(details, perms, blockTime);

        const { GetFirstMatchOnly } = require('./overlaps.js');
        const permDetails: UniversalPermissionDetails[] = GetFirstMatchOnly(perms.map((x) => x.castToUniversalPermission()));
        const flatDetails: UniversalPermissionDetails[] = [];
        for (const det of details) {
          for (const tt of det.transferTimes) {
            for (const ti of det.tokenIds) {
              for (const ot of det.ownershipTimes) {
                flatDetails.push({
                  tokenId: ti,
                  timelineTime: new UintRange({ start: 1n, end: 1n }),
                  transferTime: tt,
                  ownershipTime: ot,
                  toList: det.toList,
                  fromList: det.fromList,
                  initiatedByList: det.initiatedByList,
                  approvalIdList: det.approvalIdList,
                  permanentlyPermittedTimes: UintRangeArray.From<bigint>([]),
                  permanentlyForbiddenTimes: UintRangeArray.From<bigint>([]),
                  arbitraryValue: undefined
                });
              }
            }
          }
        }

        let expectedFirst: UniversalPermissionDetails | null = null;
        for (const pd of permDetails) {
          if (!pd.permanentlyForbiddenTimes.searchIfExists(blockTime)) continue;
          if (flatDetails.some((fd) => universalPermissionDetailsOverlap(pd, fd))) {
            expectedFirst = pd;
            break;
          }
        }

        if (expectedFirst === null) {
          expect(actual).toBeNull();
        } else {
          expect(actual).not.toBeNull();
          expect(actual!.message).toContain(`for the token ids ${expectedFirst.tokenId.start} to ${expectedFirst.tokenId.end}`);
        }
      }
    }
  });
});

// ============================================================================
// 5. transfer-digest.ts: canonicalizeTransferBalances cover-count segtree
// ============================================================================

describe('transfer-digest.ts canonicalizeTransferBalances cover-count segment tree parity', () => {
  test('500 randomized differential trials across group sizes 1..40, contiguous & gapped ranges, GO_MAX_UINT_64 boundary', () => {
    const rng = createRng(0x51a70006);

    for (let trial = 0; trial < 500; trial++) {
      const n = trial < 15 ? randInt(rng, 1, 6) : randInt(rng, 5, 35);
      const balances: iBalance<bigint>[] = [];
      const highOffset = trial % 5 === 0 ? GO_MAX_UINT_64 - 500n : 1n;

      for (let i = 0; i < n; i++) {
        const amt = BigInt(randInt(rng, 1, trial % 3 === 0 ? 1 : 3));
        const tStart = highOffset + BigInt(trial % 2 === 0 ? i : randInt(rng, 0, 30));
        const tEnd = tStart + BigInt(randInt(rng, 0, 5));
        const clampedTEnd = tEnd > GO_MAX_UINT_64 ? GO_MAX_UINT_64 : tEnd;
        const oStart = BigInt(randInt(rng, 1, 25));
        const oEnd = oStart + BigInt(randInt(rng, 1, 15));
        balances.push({
          amount: amt,
          tokenIds: [{ start: tStart, end: clampedTEnd }],
          ownershipTimes: [{ start: oStart, end: oEnd }]
        });
      }

      const frozen = deepFreeze(balances);
      const expectedCanonical = refCanonicalizeTransferBalances(frozen);
      const addrA = makeBech32Address(301);
      const addrB = makeBech32Address(302);
      const actualPreimage = transferDigestPreimage(addrA, addrB, frozen);
      const expectedPreimage = transferDigestPreimage(
        addrA,
        addrB,
        expectedCanonical.map((c) => ({ amount: c.amount, tokenIds: c.tokenIds, ownershipTimes: c.ownershipTimes }))
      );
      expect(actualPreimage).toBe(expectedPreimage);
      expect(computeTransferDigest(addrA, addrB, frozen)).toBe(
        computeTransferDigest(
          addrA,
          addrB,
          expectedCanonical.map((c) => ({ amount: c.amount, tokenIds: c.tokenIds, ownershipTimes: c.ownershipTimes }))
        )
      );
    }

    // Verify digest stability across equivalent splittings
    const addrA = makeBech32Address(301);
    const addrB = makeBech32Address(302);
    const splitBalances: iBalance<bigint>[] = [];
    for (let i = 1n; i <= 40n; i++) {
      splitBalances.push({
        amount: 7n,
        tokenIds: [{ start: i, end: i }],
        ownershipTimes: [{ start: 1n, end: 100n }]
      });
    }
    const mergedBalance: iBalance<bigint>[] = [
      { amount: 7n, tokenIds: [{ start: 1n, end: 40n }], ownershipTimes: [{ start: 1n, end: 100n }] }
    ];
    expect(computeTransferDigest(addrA, addrB, splitBalances)).toBe(computeTransferDigest(addrA, addrB, mergedBalance));
  });
});

// ============================================================================
// 6. approvals.ts: validateCollectionApprovalsUpdate cached criteria comparison
// ============================================================================

describe('approvals.ts validateCollectionApprovalsUpdate cached JSON comparison parity', () => {
  test('detects criteria changes & identical approvals accurately across multi-range overlap splits', () => {
    const makeApproval = (id: string, tokenStart: bigint, tokenEnd: bigint, maxUses: bigint) =>
      new CollectionApprovalWithDetails<bigint>({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        fromList: AddressList.Reserved('Mint'),
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
        tokenIds: [{ start: tokenStart, end: tokenEnd }],
        ownershipTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
        approvalId: id,
        version: 0n,
        uri: '',
        customData: '',
        approvalCriteria: new ApprovalCriteriaWithDetails<bigint>({
          approvalAmounts: {
            overallApprovalAmount: maxUses,
            perToAddressApprovalAmount: 0n,
            perFromAddressApprovalAmount: 0n,
            perInitiatedByAddressApprovalAmount: 0n,
            amountTrackerId: id,
            resetTimeIntervals: { startTime: 0n, intervalLength: 0n }
          }
        })
      });

    const forbidAll = [
      new CollectionApprovalPermissionWithDetails<bigint>({
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        approvalId: 'All',
        fromList: AddressList.AllAddresses(),
        toList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        transferTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
        tokenIds: [{ start: 1n, end: GO_MAX_UINT_64 }],
        ownershipTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
        permanentlyPermittedTimes: [],
        permanentlyForbiddenTimes: [{ start: 1n, end: GO_MAX_UINT_64 }]
      })
    ];

    const oldApprovals = Array.from({ length: 15 }, (_, i) => makeApproval(`app-${i}`, BigInt(i * 10 + 1), BigInt(i * 10 + 15), 100n));
    const sameApprovals = Array.from({ length: 15 }, (_, i) => makeApproval(`app-${i}`, BigInt(i * 10 + 1), BigInt(i * 10 + 15), 100n));
    const changedApprovals = Array.from({ length: 15 }, (_, i) =>
      makeApproval(`app-${i}`, BigInt(i * 10 + 1), BigInt(i * 10 + 15), i === 7 ? 200n : 100n)
    );

    // Identical criteria -> no updates needed -> allowed even when all updates forbidden
    expect(validateCollectionApprovalsUpdate(oldApprovals, sameApprovals, forbidAll)).toBeNull();
    // Changed criteria on approval 7 -> rejected by forbidAll
    const err = validateCollectionApprovalsUpdate(oldApprovals, changedApprovals, forbidAll);
    expect(err).not.toBeNull();
    expect(err!.message).toContain('permission is forbidden');
  });
});

// ============================================================================
// 7. review-ux/diff.ts: jsonStringifyEqual & diffChecks exact JSON.stringify parity
// ============================================================================

describe('review-ux/diff.ts jsonStringifyEqual exact JSON.stringify parity', () => {
  function genRandomJsonValue(rng: () => number, depth: number): unknown {
    if (depth <= 0) {
      const pick = randInt(rng, 0, 12);
      switch (pick) {
        case 0:
          return null;
        case 1:
          return undefined;
        case 2:
          return true;
        case 3:
          return false;
        case 4:
          return 0;
        case 5:
          return -0;
        case 6:
          return randInt(rng, -5, 5);
        case 7:
          return NaN;
        case 8:
          return Infinity;
        case 9:
          return -Infinity;
        case 10:
          return ['a', 'b', '', 'hello'][randInt(rng, 0, 3)];
        case 11:
          return () => 1;
        default:
          return Symbol('s');
      }
    }
    const kind = randInt(rng, 0, 4);
    if (kind === 0) return genRandomJsonValue(rng, 0);
    if (kind === 1) {
      const len = randInt(rng, 0, 4);
      const arr: unknown[] = [];
      for (let i = 0; i < len; i++) arr.push(genRandomJsonValue(rng, depth - 1));
      return arr;
    }
    if (kind === 2) {
      const obj: Record<string, unknown> = {};
      const keys = ['a', 'b', 'c', 'd'];
      const count = randInt(rng, 0, 4);
      for (let i = 0; i < count; i++) {
        obj[keys[randInt(rng, 0, keys.length - 1)]] = genRandomJsonValue(rng, depth - 1);
      }
      return obj;
    }
    if (kind === 3) {
      return new Date(1700000000000 + randInt(rng, 0, 3) * 1000);
    }
    const v = randInt(rng, 0, 2);
    return {
      toJSON() {
        return { x: v };
      }
    };
  }

  test('1,000 randomized differential trials matching JSON.stringify(a) === JSON.stringify(b)', () => {
    const rng = createRng(0x51a70007);

    // Explicit edge cases first
    const explicitPairs: Array<[unknown, unknown]> = [
      [undefined, undefined],
      [undefined, () => {}],
      [undefined, Symbol('x')],
      [undefined, null],
      [NaN, null],
      [Infinity, null],
      [-Infinity, null],
      [-0, 0],
      [[undefined, () => {}, Symbol('x'), NaN], [null, null, null, null]],
      [{ a: 1, b: undefined, c: () => {}, d: Symbol('x') }, { a: 1 }],
      [{ a: 1, b: 2 }, { b: 2, a: 1 }], // key order MUST matter just like JSON.stringify!
      [{ a: 1, x: undefined, b: 2 }, { a: 1, b: 2, y: () => {} }],
      [new Number(5), 5],
      [new String('hi'), 'hi'],
      [new Boolean(true), true],
      [new Date(1000), new Date(1000).toISOString()],
      [deepFreeze({ a: [1, { b: 'x' }] }), deepFreeze({ a: [1, { b: 'x' }] })],
      [{ a: { toJSON: () => undefined }, b: 1 }, { b: 1 }]
    ];

    for (const [a, b] of explicitPairs) {
      expect(jsonStringifyEqual(a, b)).toBe(JSON.stringify(a) === JSON.stringify(b));
    }

    // Circular structures (distinct refs AND same-ref) must throw TypeError just like JSON.stringify
    const cycA: any = { x: 1 };
    cycA.self = cycA;
    const cycB: any = { x: 1 };
    cycB.self = cycB;
    expect(() => jsonStringifyEqual(cycA, cycB)).toThrow(TypeError);
    expect(() => jsonStringifyEqual(cycA, cycA)).toThrow(TypeError);
    expect(() => jsonStringifyEqual({ a: cycA }, { a: cycA })).toThrow(TypeError);

    // Function with custom .toJSON
    const fnWithToJson = Object.assign(() => {}, { toJSON: () => ({ fn: 1 }) });
    expect(jsonStringifyEqual(fnWithToJson, { fn: 1 })).toBe(true);
    expect(jsonStringifyEqual({ f: fnWithToJson }, { f: { fn: 1 } })).toBe(true);
    expect(jsonStringifyEqual(fnWithToJson, { fn: 2 })).toBe(false);

    // Prototype-only objects without internal [[NumberData]] / [[StringData]] / [[BooleanData]] slots
    const protoNum = Object.create(Number.prototype);
    const protoStr = Object.create(String.prototype);
    const protoBool = Object.create(Boolean.prototype);
    expect(jsonStringifyEqual(protoNum, {})).toBe(JSON.stringify(protoNum) === JSON.stringify({}));
    expect(jsonStringifyEqual(protoStr, {})).toBe(JSON.stringify(protoStr) === JSON.stringify({}));
    expect(jsonStringifyEqual(protoBool, {})).toBe(JSON.stringify(protoBool) === JSON.stringify({}));

    // Boxed Boolean with overridden valueOf must read [[BooleanData]] slot (true), not custom valueOf (false)
    const trickyBool = Object.assign(new Boolean(true), { valueOf: () => false });
    expect(jsonStringifyEqual(trickyBool, true)).toBe(JSON.stringify(trickyBool) === JSON.stringify(true));
    expect(jsonStringifyEqual(trickyBool, false)).toBe(JSON.stringify(trickyBool) === JSON.stringify(false));

    // Same-ref BigInt, boxed Object(1n), and Object.create(BigInt.prototype) when BigInt.prototype.toJSON is absent
    const origBigIntToJSON = (BigInt.prototype as any).toJSON;
    try {
      delete (BigInt.prototype as any).toJSON;
      const biObj = { n: 1n };
      const boxedBi = Object(1n);
      const protoBigInt = Object.create(BigInt.prototype);
      expect(jsonStringifyEqual(protoBigInt, {})).toBe(JSON.stringify(protoBigInt) === JSON.stringify({}));
      expect(() => jsonStringifyEqual(biObj, biObj)).toThrow(TypeError);
      expect(() => jsonStringifyEqual({ a: biObj }, { a: biObj })).toThrow(TypeError);
      expect(() => jsonStringifyEqual(boxedBi, boxedBi)).toThrow(TypeError);
      expect(() => jsonStringifyEqual(boxedBi, '1')).toThrow(TypeError);
    } finally {
      (BigInt.prototype as any).toJSON = origBigIntToJSON;
    }

    for (let i = 0; i < 1000; i++) {
      const a = genRandomJsonValue(rng, 3);
      const b = i % 3 === 0 ? a : genRandomJsonValue(rng, 3);
      expect(jsonStringifyEqual(a, b)).toBe(JSON.stringify(a) === JSON.stringify(b));
    }
  });

  test('diffChecks reports claim plugin param changes identically on frozen on-chain & proposed collections', () => {
    const onChain = deepFreeze({
      collectionApprovals: [
        {
          approvalId: 'claim-1',
          approvalCriteria: {
            merkleChallenges: [
              {
                claimConfig: {
                  label: 'Drop',
                  plugins: [
                    { instanceId: 'p1', pluginId: 'codes', publicParams: { maxUses: 10, nested: [1, 2] }, privateParams: { secret: 'a' } },
                    { instanceId: 'p2', pluginId: 'numUses', publicParams: { maxUses: 5 }, privateParams: {} }
                  ]
                }
              }
            ]
          }
        }
      ]
    });

    const proposed = deepFreeze({
      collectionId: '42',
      updateCollectionApprovals: true,
      collectionApprovals: [
        {
          approvalId: 'claim-1',
          approvalCriteria: {
            merkleChallenges: [
              {
                claimConfig: {
                  label: 'Drop',
                  plugins: [
                    { instanceId: 'p1', pluginId: 'codes', publicParams: { maxUses: 10, nested: [1, 2] }, privateParams: { secret: 'b' } },
                    { instanceId: 'p2', pluginId: 'numUses', publicParams: { maxUses: 5 }, privateParams: {} }
                  ]
                }
              }
            ]
          }
        }
      ]
    });

    const findings = diffChecks.flatMap((fn) => fn(proposed, { onChainCollection: onChain } as any));
    expect(findings.filter((f) => f.code === 'review.ux.diff_claim_plugin_params_changed').length).toBe(1);
    expect(findings[0].title.en).toContain('codes');
  });
});
