import { CosmosCoinUtils, RoundingMode, cosmosDecToString, cosmosPercentToString, createCosmosCoin } from './coin-utils.js';

const USDC_DETAILS = { symbol: 'USDC', decimals: 6 } as any;
const BADGE_DETAILS = { symbol: 'BADGE', decimals: '18' } as any;
const LEGACY_BADGE_DETAILS = { symbol: 'BADGE', decimals: '9' } as any;

describe('CosmosCoinUtils — display ↔ raw conversion', () => {
  it('integer raw amount converts cleanly to display', () => {
    const c = CosmosCoinUtils.fromRawAmount('1000000', 'ibc/usdc', USDC_DETAILS);
    expect(c.getDisplayAmountString()).toBe('1');
    expect(c.getDisplayAmount()).toBe(1);
    expect(c.toCoin()).toEqual({ denom: 'ibc/usdc', amount: '1000000' });
  });

  it('preserves all decimal digits at full precision', () => {
    const c = CosmosCoinUtils.fromRawAmount('1234567', 'ibc/usdc', USDC_DETAILS);
    expect(c.getDisplayAmountString()).toBe('1.234567');
  });

  it('zero-decimal denoms emit the raw integer string', () => {
    const c = CosmosCoinUtils.fromRawAmount('42', 'ubadge'); // no coinDetails
    expect(c.getDisplayAmountString()).toBe('42');
  });

  it('truncates extra precision with ROUND_DOWN by default', () => {
    const c = CosmosCoinUtils.fromRawAmount('1234567', 'ibc/usdc', USDC_DETAILS);
    expect(c.getDisplayAmountString(2)).toBe('1.23');
  });

  it('rounds up when ROUND_UP requested and the next digit is >= 5', () => {
    const c = CosmosCoinUtils.fromRawAmount('1234567', 'ibc/usdc', USDC_DETAILS);
    expect(c.getDisplayAmountString(3, RoundingMode.ROUND_UP)).toBe('1.235');
  });

  it('fromDisplayAmount round-trips with raw (full precision keeps trailing zeros)', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('1.5', 'ibc/usdc', 6, USDC_DETAILS);
    expect(c.getRawAmountString()).toBe('1500000');
    expect(c.getDisplayAmountString()).toBe('1.500000');
    expect(c.getDisplayAmountString(1)).toBe('1.5');
  });

  it('fromDisplayAmount truncates excess decimals (ROUND_DOWN)', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('1.234567890', 'ibc/usdc', 6, USDC_DETAILS);
    expect(c.getRawAmountString()).toBe('1234567');
  });

  it('fromDisplayAmount rounds up when requested', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('1.2345678', 'ibc/usdc', 6, USDC_DETAILS, RoundingMode.ROUND_UP);
    expect(c.getRawAmountString()).toBe('1234568');
  });
});

describe('CosmosCoinUtils — 18-decimal abadge BigInt boundary & round-trip', () => {
  it('round-trips 1 BADGE = 1000000000000000000 abadge exactly', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('1', 'abadge', 18, BADGE_DETAILS);
    expect(c.amount).toBe(1_000_000_000_000_000_000n);
    expect(c.getRawAmountString()).toBe('1000000000000000000');
    expect(c.getDisplayAmountString()).toBe('1');
    expect(c.getDisplayString(2)).toBe('1 BADGE');
  });

  it('round-trips smallest unit 0.000000000000000001 BADGE = 1 abadge without precision loss', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('0.000000000000000001', 'abadge', 18, BADGE_DETAILS);
    expect(c.amount).toBe(1n);
    expect(c.getRawAmountString()).toBe('1');
    expect(c.getDisplayAmountString()).toBe('0.000000000000000001');

    // Scientific notation number input 1e-18 also converts cleanly
    const sci = CosmosCoinUtils.fromDisplayAmount(1e-18, 'abadge', 18, BADGE_DETAILS);
    expect(sci.amount).toBe(1n);
    expect(sci.getDisplayAmountString()).toBe('0.000000000000000001');
  });

  it('preserves exact digits for supplies far exceeding Number.MAX_SAFE_INTEGER', () => {
    // 1 billion BADGE + 1 abadge = 10^27 + 1 abadge
    const raw = '1000000000000000000000000001';
    const c = CosmosCoinUtils.fromRawAmount(raw, 'abadge', BADGE_DETAILS);
    expect(c.getDisplayAmountString()).toBe('1000000000.000000000000000001');
    const roundTripped = CosmosCoinUtils.fromDisplayAmount(c.getDisplayAmountString(), 'abadge', 18, BADGE_DETAILS);
    expect(roundTripped.getRawAmountString()).toBe(raw);
  });

  it('preserves all 18 fractional digits on 1.123456789012345678 BADGE', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('1.123456789012345678', 'abadge', 18, BADGE_DETAILS);
    expect(c.amount).toBe(1123456789012345678n);
    expect(c.getDisplayAmountString()).toBe('1.123456789012345678');
    expect(c.getDisplayAmountString(17, RoundingMode.ROUND_UP)).toBe('1.12345678901234568');
  });

  it('handles carry on ROUND_UP across all 9s in fractional part', () => {
    const c = CosmosCoinUtils.fromRawAmount('1999999999999999999', 'abadge', BADGE_DETAILS);
    expect(c.getDisplayAmountString(2, RoundingMode.ROUND_UP)).toBe('2.00');
  });

  it('formats legacy 9-decimal ubadge accurately', () => {
    const legacy = CosmosCoinUtils.fromRawAmount('1000000001', 'ubadge', LEGACY_BADGE_DETAILS);
    expect(legacy.getDisplayAmountString()).toBe('1.000000001');
  });

  it('computes slippage and minAmount on 18-decimal BigInt amounts', () => {
    const expected = 1_000_000_000_000_000_000n;
    const actual = 995_000_000_000_000_000n;
    expect(CosmosCoinUtils.calculateSlippage(expected, actual, 6)).toBeCloseTo(0.5, 6);
    expect(CosmosCoinUtils.calculateMinAmount(expected, 0.005)).toBe(995_000_000_000_000_000n);
  });
});

describe('CosmosCoinUtils — arithmetic', () => {
  const a = CosmosCoinUtils.fromRawAmount('1000', 'ibc/usdc', USDC_DETAILS);
  const b = CosmosCoinUtils.fromRawAmount('250', 'ibc/usdc', USDC_DETAILS);

  it('adds same-denom', () => {
    expect(a.add(b).amount).toBe(1250n);
  });

  it('subtracts same-denom', () => {
    expect(a.subtract(b).amount).toBe(750n);
  });

  it('rejects cross-denom add', () => {
    const other = CosmosCoinUtils.fromRawAmount('100', 'ubadge', BADGE_DETAILS);
    expect(() => a.add(other)).toThrow(/different denoms/);
  });

  it('multiplies by a factor with ROUND_DOWN by default', () => {
    expect(a.multiply(1.5).amount).toBe(1500n);
  });

  it('multiplies with ROUND_UP', () => {
    const c = CosmosCoinUtils.fromRawAmount('10', 'ibc/usdc', USDC_DETAILS);
    expect(c.multiply(0.105, RoundingMode.ROUND_UP).amount).toBe(2n); // 10 * 0.105 = 1.05 → round up to 2
  });

  it('divides by an integer', () => {
    expect(a.divide(4).amount).toBe(250n);
  });

  it('divides by a decimal preserving precision', () => {
    expect(a.divide(2.5).amount).toBe(400n); // 1000 / 2.5
  });

  it('compares with isGreaterThan / isLessThan / isZero', () => {
    expect(a.isGreaterThan(b)).toBe(true);
    expect(b.isLessThan(a)).toBe(true);
    expect(a.isZero()).toBe(false);
    expect(CosmosCoinUtils.fromRawAmount('0', 'ibc/usdc').isZero()).toBe(true);
  });
});

describe('CosmosCoinUtils — slippage', () => {
  it('computes positive slippage when actual < expected', () => {
    const slip = CosmosCoinUtils.calculateSlippage(1000n, 990n, 4);
    expect(slip).toBeCloseTo(1, 3); // 1%
  });

  it('returns 0 when expected is zero', () => {
    expect(CosmosCoinUtils.calculateSlippage(0n, 100n)).toBe(0);
  });

  it('computes min-amount-after-slippage', () => {
    expect(CosmosCoinUtils.calculateMinAmount(1000n, 0.005)).toBe(995n);
  });

  it('instance methods proxy to statics', () => {
    const actual = CosmosCoinUtils.fromRawAmount('990', 'ibc/usdc');
    expect(actual.calculateSlippage(1000n, 4)).toBeCloseTo(1, 3);
    expect(actual.calculateMinAmount(0.01).amount).toBe(980n); // 990 * 0.99 = 980.1 → ROUND_DOWN
  });
});

describe('CosmosCoinUtils — USD value', () => {
  it('returns null when no price', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('5', 'ibc/usdc', 6, USDC_DETAILS);
    expect(c.getUsdValue(null)).toBeNull();
    expect(c.getUsdValueString(undefined)).toBeNull();
  });

  it('computes USD value rounded to 2 dp by default', () => {
    const c = CosmosCoinUtils.fromDisplayAmount('5', 'ibc/usdc', 6, USDC_DETAILS);
    expect(c.getUsdValue(1.0)).toBeCloseTo(5, 2);
    expect(c.getUsdValueString(1.234567)).toBe('$6.17');
  });
});

describe('helpers', () => {
  it('createCosmosCoin builds an instance', () => {
    const c = createCosmosCoin('ibc/usdc', 1000n, USDC_DETAILS);
    expect(c.amount).toBe(1000n);
    expect(c.denom).toBe('ibc/usdc');
  });

  it('cosmosDecToString trims trailing zeros', () => {
    expect(cosmosDecToString(0.020, 3)).toBe('0.02');
    expect(cosmosDecToString(0, 3, 2)).toBe('0.00');
    expect(cosmosDecToString(1.5)).toBe('1.5');
  });

  it('cosmosPercentToString formats decimal as %', () => {
    expect(cosmosPercentToString(0.005)).toBe('0.5%');
    expect(cosmosPercentToString(0.123, 1)).toBe('12.3%');
  });
});

describe('CosmosCoinUtils — high-decimal BigInt scaling, signs, carry, rounding, and scientific notation', () => {
  const DEC18 = { symbol: 'ETH', decimals: 18 } as any;

  it('scales 18-decimal amounts using exact BigInt powers of 10 without float precision loss', () => {
    const c = CosmosCoinUtils.fromRawAmount('1000000000000000001', 'aeth', DEC18);
    expect(c.getDisplayAmountString()).toBe('1.000000000000000001');
    expect(CosmosCoinUtils.fromDisplayAmount('1.000000000000000001', 'aeth', 18, DEC18).amount).toBe(1000000000000000001n);
  });

  it('formats negative amounts cleanly without double minus signs', () => {
    expect(CosmosCoinUtils.fromRawAmount('-1500000', 'ibc/usdc', USDC_DETAILS).getDisplayAmountString()).toBe('-1.500000');
    expect(CosmosCoinUtils.fromRawAmount('-500000', 'ibc/usdc', USDC_DETAILS).getDisplayAmountString()).toBe('-0.500000');
    expect(CosmosCoinUtils.fromRawAmount('-1000000', 'ibc/usdc', USDC_DETAILS).getDisplayAmountString()).toBe('-1');
    expect(CosmosCoinUtils.fromRawAmount('-1999000', 'ibc/usdc', USDC_DETAILS).getDisplayAmountString(2, RoundingMode.ROUND_UP)).toBe('-2.00');
  });

  it('propagates carry cleanly when rounding decimal digits overflows into integer part', () => {
    const c = CosmosCoinUtils.fromRawAmount('1999000', 'ibc/usdc', USDC_DETAILS);
    expect(c.getDisplayAmountString(2, RoundingMode.ROUND_UP)).toBe('2.00');
    expect(c.getDisplayAmountString(0, RoundingMode.ROUND_UP)).toBe('2');

    const c2 = CosmosCoinUtils.fromRawAmount('1000001', 'ibc/usdc', USDC_DETAILS);
    expect(c2.getDisplayAmountString(2, RoundingMode.ROUND_UP)).toBe('1.01');
    expect(c2.getDisplayAmountString(2, RoundingMode.ROUND_DOWN)).toBe('1.00');
  });

  it('honors ROUND_HALF_UP, ROUND_HALF_DOWN, and ROUND_HALF_EVEN in display and parse', () => {
    // 1.25 -> 1 dp
    const half = CosmosCoinUtils.fromRawAmount('1250000', 'ibc/usdc', USDC_DETAILS);
    expect(half.getDisplayAmountString(1, RoundingMode.ROUND_HALF_UP)).toBe('1.3');
    expect(half.getDisplayAmountString(1, RoundingMode.ROUND_HALF_DOWN)).toBe('1.2');
    expect(half.getDisplayAmountString(1, RoundingMode.ROUND_HALF_EVEN)).toBe('1.2');

    // 1.35 -> 1 dp (3 is odd -> ROUND_HALF_EVEN rounds to 1.4)
    const halfOdd = CosmosCoinUtils.fromRawAmount('1350000', 'ibc/usdc', USDC_DETAILS);
    expect(halfOdd.getDisplayAmountString(1, RoundingMode.ROUND_HALF_EVEN)).toBe('1.4');

    // fromDisplayAmount with exact half
    expect(CosmosCoinUtils.fromDisplayAmount('1.0000005', 'ibc/usdc', 6, USDC_DETAILS, RoundingMode.ROUND_HALF_UP).amount).toBe(1000001n);
    expect(CosmosCoinUtils.fromDisplayAmount('1.0000005', 'ibc/usdc', 6, USDC_DETAILS, RoundingMode.ROUND_HALF_DOWN).amount).toBe(1000000n);
    expect(CosmosCoinUtils.fromDisplayAmount('1.0000005', 'ibc/usdc', 6, USDC_DETAILS, RoundingMode.ROUND_HALF_EVEN).amount).toBe(1000000n);
    expect(CosmosCoinUtils.fromDisplayAmount('1.0000015', 'ibc/usdc', 6, USDC_DETAILS, RoundingMode.ROUND_HALF_EVEN).amount).toBe(1000002n);
  });

  it('parses scientific notation in fromDisplayAmount, multiply, and divide', () => {
    expect(CosmosCoinUtils.fromDisplayAmount(1e-7, 'aeth', 18, DEC18).amount).toBe(100000000000n);
    expect(CosmosCoinUtils.fromDisplayAmount('1.5e-6', 'ibc/usdc', 6, USDC_DETAILS, RoundingMode.ROUND_UP).amount).toBe(2n);
    expect(CosmosCoinUtils.fromDisplayAmount('1e21', 'ubadge', 0).amount).toBe(10n ** 21n);

    const big = CosmosCoinUtils.fromRawAmount('1000000000', 'ibc/usdc', USDC_DETAILS);
    expect(big.multiply(1e-7).amount).toBe(100n);
    expect(big.divide(1e-7).amount).toBe(10000000000000000n);
  });

  it('rejects malformed decimal strings and division by zero', () => {
    expect(() => CosmosCoinUtils.fromDisplayAmount('1.5.9', 'ibc/usdc', 6)).toThrow(/Invalid decimal/);
    expect(() => CosmosCoinUtils.fromDisplayAmount('', 'ibc/usdc', 6)).toThrow(/Invalid decimal/);
    expect(() => CosmosCoinUtils.fromDisplayAmount(Number.NaN, 'ibc/usdc', 6)).toThrow(/Invalid decimal/);
    expect(() => CosmosCoinUtils.fromRawAmount('100', 'ibc/usdc').divide(0)).toThrow(/Division by zero/);
  });
});
