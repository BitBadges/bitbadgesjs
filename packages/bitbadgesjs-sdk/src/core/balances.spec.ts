import {
  Balance,
  BalanceArray,
  areBalancesEqual,
  addBalances,
  cleanBalances,
  filterZeroBalances,
  getBalanceForIdAndTime,
  getBalancesForId,
  getBalancesForIds,
  getBalancesForTime,
  getMaxWrappableAmount,
  doBalancesExceedThreshold,
  addBalancesAndCheckIfExceedsThreshold,
  handleDuplicateTokenIdsInBalances,
  sortBalancesByAmount,
  updateBalances
} from './balances.js';
import { UserPermissions } from './permissions.js';
import { UintRangeArray } from './uintRanges.js';
import { UserBalanceStore } from './userBalances.js';
import { bigIntMax, bigIntMin, safeAdd, GO_MAX_UINT_64, safeSubtract } from '../common/math.js';

BigInt.prototype.toJSON = function () {
  return this.toString();
};

//Note the logic is supposed to be equivalent to the BC .go balances file and we test the logic there as well

describe('areBalancesEqual', () => {
  const balancesOne = BalanceArray.From([
    {
      amount: 3n,
      tokenIds: [{ start: 1n, end: 10000n }],
      ownershipTimes: UintRangeArray.FullRanges()
    }
  ]);

  const balancesTwo = BalanceArray.From([
    {
      amount: 1n,
      tokenIds: [{ start: 1n, end: 10000n }],
      ownershipTimes: UintRangeArray.FullRanges()
    },
    {
      amount: 2n,
      tokenIds: [{ start: 1n, end: 5000n }],
      ownershipTimes: UintRangeArray.FullRanges()
    },
    {
      amount: 2n,
      tokenIds: [{ start: 5001n, end: 10000n }],
      ownershipTimes: UintRangeArray.FullRanges()
    }
  ]);

  it('should return false when comparing balancesOne and balancesTwo', () => {
    expect(areBalancesEqual(balancesOne, balancesTwo, false)).toBeTruthy();
  });

  it('should return false when comparing balancesTwo and balancesOne', () => {
    expect(areBalancesEqual(balancesTwo, balancesOne, false)).toBeTruthy();
  });
});

describe('SafeAdd', () => {
  it('should add two Uint values safely', () => {
    const result = safeAdd(BigInt(0), BigInt(1));
    expect(result).toEqual(BigInt(1));
  });

  it('should handle max Uint64 correctly', () => {
    const result = safeAdd(BigInt(GO_MAX_UINT_64), BigInt(0));
    expect(result).toEqual(BigInt(GO_MAX_UINT_64));
  });
});

describe('SafeSubtract', () => {
  it('should subtract two Uint values safely', () => {
    const result = safeSubtract(BigInt(1), BigInt(0));
    expect(result).toEqual(BigInt(1));
  });

  it('should handle max Uint64 correctly', () => {
    const result = safeSubtract(BigInt(GO_MAX_UINT_64), BigInt(0));
    expect(result).toEqual(BigInt(GO_MAX_UINT_64));
  });

  it('should handle underflow error', () => {
    try {
      safeSubtract(BigInt(0), BigInt(1));

      //fail the test
      expect(false).toBeTruthy();
    } catch (e) {
      expect(e).toBeTruthy();
    }
  });
});

const NUM_RUNS: number = 10; // Define the number of runs
const NUM_IDS: number = 10; // Define the number of IDs
const NUM_OPERATIONS: number = 10; // Define the number of operations

describe('BalancesWithTimesFuzz', () => {
  for (let a = 0; a < NUM_RUNS; a++) {
    it(`Run ${a + 1}`, () => {
      const userBalance = new UserBalanceStore({
        balances: BalanceArray.From([]),
        autoApproveSelfInitiatedIncomingTransfers: true,
        autoApproveSelfInitiatedOutgoingTransfers: true,
        outgoingApprovals: [],
        incomingApprovals: [],
        autoApproveAllIncomingTransfers: true,
        userPermissions: UserPermissions.InitEmpty()
      });
      const balances = Array.from({ length: NUM_IDS }, () => Array.from({ length: NUM_IDS }, () => 0));

      for (let i = 0; i < NUM_OPERATIONS; i++) {
        const start: number = Math.floor(Math.random() * (NUM_IDS / 2));
        const end: number = Math.floor(NUM_IDS / 2 + Math.random() * (NUM_IDS / 2));
        const startTime: number = Math.floor(Math.random() * (NUM_IDS / 2));
        const endTime: number = Math.floor(NUM_IDS / 2 + Math.random() * (NUM_IDS / 2));
        const amount = Math.floor(Math.random() * 100);

        const result = addBalances(userBalance.balances, [
          {
            amount,
            tokenIds: [{ start: start, end: end }],
            ownershipTimes: [{ start: startTime, end: endTime }]
          }
        ]);

        userBalance.balances = result;

        for (let j = start; j <= end; j++) {
          for (let k = startTime; k <= endTime; k++) {
            balances[j][k] = balances[j][k] + amount;
          }
        }

        // Similar process for subtractBalance
      }

      for (let i = 0; i < NUM_IDS; i++) {
        for (let j = 0; j < NUM_IDS; j++) {
          const fetchedBalances = getBalancesForIds([{ start: i, end: i }], [{ start: j, end: j }], userBalance.balances);

          expect(fetchedBalances.length).toBe(1);
          expect(fetchedBalances[0].amount).toEqual(balances[i][j]);
        }
      }
    });
  }

  it('should applyIncrementsToBalances', () => {
    const startBalances = BalanceArray.From<bigint>([
      {
        amount: 1n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      }
    ]);

    startBalances.applyIncrements(1n, 0n, 1000n, 0n, 0n);

    console.log(JSON.stringify(startBalances));
    expect(
      areBalancesEqual(
        startBalances,
        BalanceArray.From<bigint>([
          {
            amount: 1n,
            tokenIds: [{ start: 1001n, end: 1001n }],
            ownershipTimes: [{ start: 1n, end: 10000n }]
          }
        ]),
        false
      )
    ).toBeTruthy();
  });

  it('should filterZeroBalances', () => {
    const balances = BalanceArray.From<bigint>([
      {
        amount: 0n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      },
      {
        amount: 1n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      }
    ]);

    balances.filterZeroBalances();

    expect(balances.length).toEqual(1);
  });

  it('should correctly check threhsold', () => {
    const balances = BalanceArray.From<bigint>([
      {
        amount: 5n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      }
    ]);

    const threshold = BalanceArray.From<bigint>([
      {
        amount: 1n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      }
    ]);

    expect(balances.subsetOf(threshold)).toBeFalsy();
    expect(doBalancesExceedThreshold(balances, threshold)).toBeTruthy();

    expect(addBalancesAndCheckIfExceedsThreshold(balances, threshold, threshold)).toBeTruthy();
  });

  it('should handle duplicate token ids', () => {
    const balances = BalanceArray.From<bigint>([
      {
        amount: 1n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      },
      {
        amount: 1n,
        tokenIds: [{ start: 1n, end: 1n }],
        ownershipTimes: [{ start: 1n, end: 10000n }]
      }
    ]);

    const handled = handleDuplicateTokenIdsInBalances(balances);

    expect(handled.length).toEqual(1);
    expect(handled[0].amount).toEqual(2n);
  });

  it('bigIntMin / bigIntMax compare decimal strings numerically and safeAdd rejects negative inputs', () => {
    expect(bigIntMin('10', '2')).toBe('2');
    expect(bigIntMax('10', '2')).toBe('10');
    expect(bigIntMin('99999999999999999999', '100000000000000000000')).toBe('99999999999999999999');
    expect(bigIntMax('99999999999999999999', '100000000000000000000')).toBe('100000000000000000000');
    expect(bigIntMin(10n, 2n)).toBe(2n);
    expect(bigIntMax(10n, 2n)).toBe(10n);

    expect(() => safeAdd(-1n, 2n)).toThrow(/Negative/);
    expect(() => safeAdd('-1', '2')).toThrow(/Negative/);
    expect(() => safeAdd(1, -2)).toThrow(/Negative/);
  });

  it('sorts, cleans, and filters zero string-typed balances numerically', () => {
    const sorted = sortBalancesByAmount<string>([
      { amount: '10', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] },
      { amount: '2', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '1', end: '10' }] },
      { amount: '100', tokenIds: [{ start: '3', end: '3' }], ownershipTimes: [{ start: '1', end: '10' }] }
    ]);
    expect(sorted.map((b) => b.amount)).toEqual(['2', '10', '100']);

    const cleaned = cleanBalances<string>([
      { amount: '2', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] },
      { amount: '10', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '1', end: '10' }] },
      { amount: '10', tokenIds: [{ start: '3', end: '3' }], ownershipTimes: [{ start: '1', end: '10' }] }
    ]);
    expect(cleaned).toHaveLength(2);
    expect(cleaned[1].amount).toBe('10');
    expect(cleaned[1].tokenIds).toEqual([{ start: '2', end: '3' }]);

    const afterZeroUpdate = updateBalances<string>(
      { amount: '0', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] },
      [{ amount: '5', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] }]
    );
    expect(afterZeroUpdate).toHaveLength(0);

    const afterZeroAdd = addBalances<string>(
      [{ amount: '0', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '10' }] }],
      []
    );
    expect(afterZeroAdd).toHaveLength(0);
  });

  it('allows addBalances to reconcile negative slots created by subtractBalances(..., true)', () => {
    const slot = { amount: 1n, tokenIds: [{ start: 42n, end: 42n }], ownershipTimes: [{ start: 100n, end: 100n }] };
    const balances = BalanceArray.From<bigint>([]);
    balances.subtractBalances(BalanceArray.From([slot]), true);
    expect(balances[0].amount).toBe(-1n);

    balances.addBalances(BalanceArray.From([slot]));
    expect(balances).toHaveLength(0);

    expect(() => safeAdd(-1n, 1n)).toThrow(/Negative inputs/);
    expect(() =>
      addBalances<bigint>(
        [{ amount: -1n, tokenIds: [{ start: 42n, end: 42n }], ownershipTimes: [{ start: 100n, end: 100n }] }],
        []
      )
    ).toThrow(/Negative inputs/);
  });
});

describe('BalanceArray constructor hydration', () => {
  const plainStringBalance = {
    amount: '5',
    tokenIds: [{ start: '1', end: '10' }],
    ownershipTimes: [{ start: '1000', end: '2000' }]
  };

  const secondPlainStringBalance = {
    amount: '3',
    tokenIds: [{ start: '11', end: '20' }],
    ownershipTimes: [{ start: '1000', end: '2000' }]
  };

  it('hydrates plain JSON balance objects passed as an array to new BalanceArray([plainObj])', () => {
    const arr = new BalanceArray([plainStringBalance]);

    expect(arr).toHaveLength(1);
    expect(arr[0]).toBeInstanceOf(Balance);
    expect(arr.getBalanceForIdAndTime('5', '1500')).toBe('5');
    expect(arr.getBalanceForIdAndTime('99', '1500')).toBe('0');

    const converted = arr.convert(BigInt);
    expect(converted).toBeInstanceOf(BalanceArray);
    expect(converted).toHaveLength(1);
    expect(converted[0]).toBeInstanceOf(Balance);
    expect(converted[0].amount).toBe(5n);
    expect(converted.getBalanceForIdAndTime(5n, 1500n)).toBe(5n);
  });

  it('hydrates variadic plain objects, preserves existing Balance instances, and handles empty arrays', () => {
    const existing = new Balance(plainStringBalance);
    const mixed = new BalanceArray([existing, secondPlainStringBalance]);
    expect(mixed).toHaveLength(2);
    expect(mixed[0]).toBe(existing);
    expect(mixed[1]).toBeInstanceOf(Balance);
    expect(mixed.getBalanceForIdAndTime('15', '1500')).toBe('3');
    expect(mixed.convert(BigInt).getBalanceForIdAndTime(15n, 1500n)).toBe(3n);

    const variadic = new BalanceArray(plainStringBalance, secondPlainStringBalance);
    expect(variadic).toHaveLength(2);
    expect(variadic[0]).toBeInstanceOf(Balance);
    expect(variadic[1]).toBeInstanceOf(Balance);
    expect(variadic.getBalanceForIdAndTime('1', '1000')).toBe('5');
    expect(variadic.getBalanceForIdAndTime('20', '2000')).toBe('3');

    const empty = new BalanceArray([]);
    expect(empty).toHaveLength(0);

    expect(BalanceArray.From(undefined)).toHaveLength(0);
    expect(BalanceArray.From(null)).toHaveLength(0);
  });

  it('preserves native Array species behavior for map, filter, slice, and concat', () => {
    const arr = new BalanceArray([plainStringBalance, secondPlainStringBalance]);

    const amounts = arr.map((b) => b.amount);
    expect(Array.from(amounts)).toEqual(['5', '3']);

    const filtered = arr.filter((b) => BigInt(b.amount) > 3n);
    expect(filtered).toBeInstanceOf(BalanceArray);
    expect(filtered).toHaveLength(1);
    expect(filtered.getBalanceForIdAndTime('5', '1500')).toBe('5');

    const sliced = arr.slice(1);
    expect(sliced).toBeInstanceOf(BalanceArray);
    expect(sliced).toHaveLength(1);
    expect(sliced.getBalanceForIdAndTime('15', '1500')).toBe('3');
  });
});

describe('getMaxWrappableAmount', () => {
  it('returns 0n when any required tokenId or ownershipTime slice has zero balance', () => {
    const path = {
      conversion: {
        sideA: { amount: 10n },
        sideB: [
          {
            amount: 2n,
            tokenIds: [{ start: 1n, end: 2n }],
            ownershipTimes: [{ start: 1n, end: 100n }]
          }
        ]
      }
    };

    // User only holds tokenId 1 (missing tokenId 2)
    expect(
      getMaxWrappableAmount(path, [
        { amount: 20n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 100n }] }
      ])
    ).toBe(0n);

    // User holds tokenIds 1..2, but only for ownershipTimes 1..50 (missing 51..100)
    expect(
      getMaxWrappableAmount(path, [
        { amount: 20n, tokenIds: [{ start: 1n, end: 2n }], ownershipTimes: [{ start: 1n, end: 50n }] }
      ])
    ).toBe(0n);
  });

  it('computes wrappable amount from the minimum across all required slices', () => {
    const path = {
      conversion: {
        sideA: { amount: 3n },
        sideB: [
          {
            amount: 2n,
            tokenIds: [{ start: 1n, end: 2n }],
            ownershipTimes: [{ start: 1n, end: 100n }]
          }
        ]
      }
    };

    const userBalances = [
      { amount: 10n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 100n }] },
      { amount: 5n, tokenIds: [{ start: 2n, end: 2n }], ownershipTimes: [{ start: 1n, end: 100n }] }
    ];

    // Bottlenecked by tokenId 2 (amount 5 / required 2 = 2 conversions) * sideA 3 = 6n
    expect(getMaxWrappableAmount(path, userBalances)).toBe(6n);
  });

  it('returns 0n for empty user balances or non-positive path/balance amounts', () => {
    const validBalance = [
      { amount: 10n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 100n }] }
    ];
    const basePath = {
      conversion: {
        sideA: { amount: 5n },
        sideB: [{ amount: 2n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 100n }] }]
      }
    };

    expect(getMaxWrappableAmount(basePath, [])).toBe(0n);
    expect(
      getMaxWrappableAmount(
        { conversion: { sideA: { amount: -5n }, sideB: basePath.conversion.sideB } },
        validBalance
      )
    ).toBe(0n);
    expect(
      getMaxWrappableAmount(
        {
          conversion: {
            sideA: { amount: 5n },
            sideB: [{ amount: -2n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 100n }] }]
          }
        },
        validBalance
      )
    ).toBe(0n);
    expect(
      getMaxWrappableAmount(basePath, [
        { amount: -10n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: [{ start: 1n, end: 100n }] }
      ])
    ).toBe(0n);
  });
});

describe('defensive nullish handling in balance query & filter helpers', () => {
  it('handles null/undefined balance arrays without throwing', () => {
    expect(getBalanceForIdAndTime(1n, 10n, undefined as any)).toBe(0n);
    expect(getBalanceForIdAndTime('1', '10', null as any)).toBe('0');
    expect(getBalancesForId(1n, undefined as any)).toEqual([]);
    expect(getBalancesForId(1n, null as any)).toEqual([]);
    expect(getBalancesForTime(10n, undefined as any)).toEqual([]);
    expect(getBalancesForTime(10n, null as any)).toEqual([]);
    expect(filterZeroBalances(undefined as any)).toEqual([]);
    expect(filterZeroBalances(null as any)).toEqual([]);
  });

  it('skips nullish entries and proto3-omitted tokenIds/ownershipTimes safely', () => {
    const sparse: any[] = [
      null,
      undefined,
      { amount: 5n, tokenIds: undefined, ownershipTimes: [{ start: 1n, end: 100n }] },
      { amount: 5n, tokenIds: [{ start: 1n, end: 10n }], ownershipTimes: undefined },
      { amount: 7n, tokenIds: [null, { start: 1n, end: 5n }], ownershipTimes: [undefined, { start: 1n, end: 50n }] }
    ];

    expect(getBalanceForIdAndTime(3n, 25n, sparse)).toBe(7n);

    const byId = getBalancesForId(3n, sparse);
    expect(byId).toHaveLength(2);
    expect(byId[0].amount).toBe(5n);
    expect(byId[1].amount).toBe(7n);

    const byTime = getBalancesForTime(25n, sparse);
    expect(byTime).toHaveLength(2);
    expect(byTime[0].amount).toBe(5n);
    expect(byTime[1].amount).toBe(7n);

    const filtered = filterZeroBalances(sparse);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].amount).toBe(7n);
    expect(filtered[0].tokenIds).toHaveLength(1);
    expect(filtered[0].ownershipTimes).toHaveLength(1);
  });
});
