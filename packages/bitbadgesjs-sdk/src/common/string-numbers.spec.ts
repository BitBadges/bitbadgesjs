import { BigIntify, Numberify, NumberifyIfPossible, Stringify, type NumberType } from './string-numbers.js';

// Exact legacy reference implementation before fast-path optimizations
enum LegacyOptions {
  String = 'String',
  BigInt = 'BigInt',
  Number = 'Number',
  NumberIfPossible = 'NumberIfPossible'
}

function legacyNumberify(_item: NumberType, options?: LegacyOptions): NumberType {
  const item = BigInt(_item);
  if (options === LegacyOptions.String) {
    return item.toString();
  } else if (options === LegacyOptions.Number) {
    return Number(item);
  } else if (options === LegacyOptions.BigInt) {
    return BigInt(item);
  }

  if (item > Number.MAX_SAFE_INTEGER || item < Number.MIN_SAFE_INTEGER) {
    return item.toString();
  } else {
    return Number(item);
  }
}

const legacyBigIntify = (item: NumberType) => legacyNumberify(item, LegacyOptions.BigInt) as bigint;
const legacyStringify = (item: NumberType) => legacyNumberify(item, LegacyOptions.String) as string;
const legacyNumberifyFn = (item: NumberType) => legacyNumberify(item, LegacyOptions.Number) as number;
const legacyNumberifyIfPossible = (item: NumberType) => legacyNumberify(item, LegacyOptions.NumberIfPossible) as number | string;

function assertExactParity(
  name: string,
  actualFn: (x: NumberType) => unknown,
  legacyFn: (x: NumberType) => unknown,
  input: unknown
) {
  let legacyThrew = false;
  let legacyErr: unknown;
  let legacyVal: unknown;
  try {
    legacyVal = legacyFn(input as NumberType);
  } catch (e) {
    legacyThrew = true;
    legacyErr = e;
  }

  let actualThrew = false;
  let actualErr: unknown;
  let actualVal: unknown;
  try {
    actualVal = actualFn(input as NumberType);
  } catch (e) {
    actualThrew = true;
    actualErr = e;
  }

  if (legacyThrew !== actualThrew) {
    throw new Error(
      `${name}(${String(input)} [${typeof input}]): throw mismatch — legacyThrew=${legacyThrew} (${String(legacyErr)}), actualThrew=${actualThrew} (${String(actualErr)})`
    );
  }

  if (legacyThrew) {
    expect((actualErr as Error)?.constructor).toBe((legacyErr as Error)?.constructor);
    return;
  }

  expect(typeof actualVal).toBe(typeof legacyVal);
  // Object.is distinguishes +0 from -0 and NaN equality
  if (!Object.is(actualVal, legacyVal)) {
    throw new Error(
      `${name}(${String(input)} [${typeof input}]): value mismatch — expected ${String(legacyVal)} (${typeof legacyVal}), got ${String(actualVal)} (${typeof actualVal})`
    );
  }
}

// Deterministic Mulberry32 PRNG for reproducible fuzzing
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('common/string-numbers.ts differential parity', () => {
  const edgeCases: unknown[] = [
    // Zeros and small values
    0,
    -0,
    1,
    -1,
    0n,
    1n,
    -1n,
    '0',
    '-0',
    '+0',
    '1',
    '-1',
    // Safe integer boundaries (numbers)
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER - 1,
    Number.MAX_SAFE_INTEGER + 1,
    Number.MAX_SAFE_INTEGER + 2,
    Number.MIN_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER + 1,
    Number.MIN_SAFE_INTEGER - 1,
    Number.MIN_SAFE_INTEGER - 2,
    // Safe integer boundaries (bigints & strings)
    ...Array.from({ length: 10 }, (_, i) => 9007199254740988n + BigInt(i)),
    ...Array.from({ length: 10 }, (_, i) => -(9007199254740988n + BigInt(i))),
    ...Array.from({ length: 10 }, (_, i) => String(9007199254740988n + BigInt(i))),
    ...Array.from({ length: 10 }, (_, i) => String(-(9007199254740988n + BigInt(i)))),
    // Digit-length boundaries (15, 16, 17 digits)
    '999999999999999',
    '-999999999999999',
    '1000000000000000',
    '-1000000000000000',
    '8999999999999999',
    '-8999999999999999',
    '9007199254740991',
    '-9007199254740991',
    '9007199254740992',
    '-9007199254740992',
    '9999999999999999',
    '-9999999999999999',
    '10000000000000000',
    '-10000000000000000',
    // Large uint64 / uint128 / uint256 values
    (1n << 64n) - 1n,
    1n << 64n,
    -((1n << 64n) - 1n),
    (1n << 128n) - 1n,
    -((1n << 128n) - 1n),
    String((1n << 64n) - 1n),
    String(1n << 64n),
    String(-((1n << 64n) - 1n)),
    String((1n << 128n) - 1n),
    String(-((1n << 128n) - 1n)),
    // Non-canonical valid BigInt strings
    '',
    ' ',
    '\t\n ',
    ' 42 ',
    ' 0 ',
    ' -0 ',
    '00',
    '000',
    '007',
    '-00',
    '-007',
    '+0',
    '+5',
    '+9007199254740992',
    '0x10',
    '0Xff',
    '0x1fffffffffffff',
    '0x20000000000000',
    '0b101',
    '0o77',
    '123 ',
    ' 123',
    // Invalid strings that must throw
    'abc',
    '-',
    '+',
    '1e5',
    '1.5',
    '-1.5',
    '123a',
    '12 34',
    'NaN',
    'Infinity',
    '-0x10',
    '++5',
    '--5',
    '10n',
    // Non-safe / invalid numbers
    NaN,
    Infinity,
    -Infinity,
    1.5,
    -1.5,
    0.1,
    -0.1,
    1e21,
    -1e21,
    1e30,
    Number.MAX_VALUE
  ];

  const fns: Array<[string, (x: NumberType) => unknown, (x: NumberType) => unknown]> = [
    ['BigIntify', BigIntify, legacyBigIntify],
    ['Stringify', Stringify, legacyStringify],
    ['Numberify', Numberify, legacyNumberifyFn],
    ['NumberifyIfPossible', NumberifyIfPossible, legacyNumberifyIfPossible]
  ];

  it('matches legacy reference identically on all explicit edge cases (value, typeof, Object.is, throws)', () => {
    for (const input of edgeCases) {
      for (const [name, actualFn, legacyFn] of fns) {
        assertExactParity(name, actualFn, legacyFn, input);
      }
    }
  });

  it('preserves exact +0 (never -0) for -0 and "-0" inputs', () => {
    expect(Object.is(Numberify(-0), 0)).toBe(true);
    expect(Object.is(Numberify('-0'), 0)).toBe(true);
    expect(Object.is(NumberifyIfPossible(-0), 0)).toBe(true);
    expect(Object.is(NumberifyIfPossible('-0'), 0)).toBe(true);
    expect(Stringify(-0)).toBe('0');
    expect(Stringify('-0')).toBe('0');
    expect(BigIntify(-0)).toBe(0n);
    expect(BigIntify('-0')).toBe(0n);
  });

  it('matches legacy reference identically across 2,500 seeded random inputs', () => {
    const rand = createRng(0x10a12026);
    const digits = '0123456789';
    const inputs: unknown[] = [];

    for (let i = 0; i < 2500; i++) {
      const kind = i % 10;
      if (kind === 0) {
        // Random safe integer number
        const sign = rand() < 0.5 ? -1 : 1;
        inputs.push(sign * Math.floor(rand() * Number.MAX_SAFE_INTEGER));
      } else if (kind === 1) {
        // Random small integer number
        inputs.push(Math.floor((rand() - 0.5) * 10000));
      } else if (kind === 2) {
        // Random float or large integer float
        inputs.push(rand() < 0.5 ? (rand() - 0.5) * 1000 : Math.floor(rand() * 1e20) * 1024);
      } else if (kind === 3) {
        // Random safe bigint
        const sign = rand() < 0.5 ? -1n : 1n;
        inputs.push(sign * BigInt(Math.floor(rand() * Number.MAX_SAFE_INTEGER)));
      } else if (kind === 4) {
        // Random huge bigint (up to 128 bits)
        const sign = rand() < 0.5 ? -1n : 1n;
        const hi = BigInt(Math.floor(rand() * 0xffffffff));
        const lo = BigInt(Math.floor(rand() * 0xffffffff));
        const shift = BigInt(Math.floor(rand() * 96));
        inputs.push(sign * ((hi << 32n) | lo) * (1n << shift));
      } else if (kind === 5) {
        // Random canonical decimal string of length 1..25
        const len = 1 + Math.floor(rand() * 25);
        const neg = rand() < 0.5;
        let s = neg ? '-' : '';
        if (len === 1 && !neg) {
          s += digits[Math.floor(rand() * 10)];
        } else {
          s += digits[1 + Math.floor(rand() * 9)];
          for (let j = 1; j < len; j++) s += digits[Math.floor(rand() * 10)];
        }
        inputs.push(s);
      } else if (kind === 6) {
        // 16-digit boundary strings around MAX_SAFE_INTEGER
        const offset = BigInt(Math.floor((rand() - 0.5) * 2000));
        const sign = rand() < 0.5 ? -1n : 1n;
        inputs.push(String(sign * (9007199254740991n + offset)));
      } else if (kind === 7) {
        // Non-canonical valid strings (leading zeros, whitespace, +, hex)
        const n = Math.floor(rand() * 1e9);
        const variant = i % 4;
        if (variant === 0) inputs.push(`00${n}`);
        else if (variant === 1) inputs.push(`  ${rand() < 0.5 ? '-' : ''}${n}  `);
        else if (variant === 2) inputs.push(`+${n}`);
        else inputs.push(`0x${n.toString(16)}`);
      } else if (kind === 8) {
        // Invalid strings
        const n = Math.floor(rand() * 1e6);
        const variant = i % 4;
        if (variant === 0) inputs.push(`${n}.${n}`);
        else if (variant === 1) inputs.push(`${n}e3`);
        else if (variant === 2) inputs.push(`${n}x`);
        else inputs.push(`bad_${n}`);
      } else {
        // Values near 0 and ±2^53 as strings/bigints
        const delta = BigInt(Math.floor((rand() - 0.5) * 20));
        const base = rand() < 0.5 ? 0n : rand() < 0.5 ? 9007199254740991n : -9007199254740991n;
        const val = base + delta;
        inputs.push(rand() < 0.5 ? val : String(val));
      }
    }

    for (const input of inputs) {
      for (const [name, actualFn, legacyFn] of fns) {
        assertExactParity(name, actualFn, legacyFn, input);
      }
    }
  });
});
