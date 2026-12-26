/**
 * Property-based invariant suite for numeric conversions, safe integer math,
 * and EVM (`0x`) <-> BitBadges (`bb1`) address conversions & validation.
 */

import * as fc from 'fast-check';
import { bech32 } from 'bech32';
import { toChecksumAddress } from 'crypto-addr-codec';
import { BigIntify, NumberifyIfPossible, Stringify } from '@/common/string-numbers.js';
import {
  GO_MAX_UINT_64,
  bigIntMax,
  bigIntMin,
  safeAdd,
  safeAddKeepLeft,
  safeAddKeepRight,
  safeMultiply,
  safeMultiplyKeepLeft,
  safeMultiplyKeepRight,
  safeSubtract,
  safeSubtractKeepLeft,
  safeSubtractKeepRight
} from '@/common/math.js';
import {
  convertToBitBadgesAddress,
  convertToEthAddress,
  getChainForAddress,
  isAddressValid,
  mustConvertToBitBadgesAddress,
  mustConvertToEthAddress
} from '@/address-converter/converter.js';
import { SupportedChain } from '@/common/types.js';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

const arbSignedBigInt = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      0n,
      1n,
      -1n,
      MAX_SAFE - 1n,
      MAX_SAFE,
      MAX_SAFE + 1n,
      MIN_SAFE + 1n,
      MIN_SAFE,
      MIN_SAFE - 1n,
      GO_MAX_UINT_64,
      GO_MAX_UINT_64 + 1n,
      -GO_MAX_UINT_64,
      -(GO_MAX_UINT_64 + 1n),
      1n << 128n,
      -(1n << 128n)
    )
  },
  { weight: 3, arbitrary: fc.bigInt({ min: -(1n << 80n), max: 1n << 80n }) },
  { weight: 3, arbitrary: fc.bigInt({ min: MIN_SAFE - 1000n, max: MAX_SAFE + 1000n }) }
);

const arbUnsignedBigInt = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(0n, 1n, 2n, MAX_SAFE, MAX_SAFE + 1n, GO_MAX_UINT_64, GO_MAX_UINT_64 + 1n, 1n << 100n)
  },
  { weight: 5, arbitrary: fc.bigInt({ min: 0n, max: 1n << 80n }) }
);

const arb20Bytes = fc.uint8Array({ minLength: 20, maxLength: 20 });

describe('Numeric conversion & safe math property-based invariants', () => {
  it('BigIntify, Stringify, and NumberifyIfPossible preserve exact value across signed >2^53 and >2^64 bigints', async () => {
    await fc.assert(
      fc.property(arbSignedBigInt, (x) => {
        expect(BigIntify(x)).toBe(x);
        expect(BigIntify(x.toString())).toBe(x);
        expect(Stringify(x)).toBe(x.toString());
        expect(BigInt(Stringify(x))).toBe(x);

        const maybeNum = NumberifyIfPossible(x);
        const maybeNumFromStr = NumberifyIfPossible(x.toString());
        expect(maybeNum).toBe(maybeNumFromStr);
        expect(BigInt(maybeNum)).toBe(x);

        if (x > MAX_SAFE || x < MIN_SAFE) {
          expect(typeof maybeNum).toBe('string');
          expect(maybeNum).toBe(x.toString());
        } else {
          expect(typeof maybeNum).toBe('number');
          expect(Number.isSafeInteger(maybeNum)).toBe(true);
          expect(maybeNum).toBe(Number(x));
        }
      }),
      { numRuns: 400 }
    );
  });

  it('pins exact negative MIN_SAFE_INTEGER boundary regression in NumberifyIfPossible', () => {
    // Regression guard for negative bigints below Number.MIN_SAFE_INTEGER (-2^53 + 1)
    expect(NumberifyIfPossible(MIN_SAFE)).toBe(Number.MIN_SAFE_INTEGER);
    expect(typeof NumberifyIfPossible(MIN_SAFE)).toBe('number');

    expect(NumberifyIfPossible(MIN_SAFE - 1n)).toBe((MIN_SAFE - 1n).toString());
    expect(typeof NumberifyIfPossible(MIN_SAFE - 1n)).toBe('string');
    expect(BigInt(NumberifyIfPossible(MIN_SAFE - 1n))).toBe(MIN_SAFE - 1n);

    expect(NumberifyIfPossible(-(1n << 64n) - 123n)).toBe((-(1n << 64n) - 123n).toString());
    expect(NumberifyIfPossible(MAX_SAFE)).toBe(Number.MAX_SAFE_INTEGER);
    expect(NumberifyIfPossible(MAX_SAFE + 1n)).toBe((MAX_SAFE + 1n).toString());
  });

  it('safeAdd, safeSubtract, and safeMultiply satisfy algebraic laws for bigint and string', async () => {
    await fc.assert(
      fc.property(arbUnsignedBigInt, arbUnsignedBigInt, arbUnsignedBigInt, (a, b, c) => {
        // Commutativity & associativity of addition
        expect(safeAdd(a, b)).toBe(safeAdd(b, a));
        expect(safeAdd(safeAdd(a, b), c)).toBe(safeAdd(a, safeAdd(b, c)));
        expect(safeAdd(a, 0n)).toBe(a);

        // String parity
        expect(safeAdd(a.toString(), b.toString())).toBe((a + b).toString());
        expect(safeAddKeepLeft(a.toString(), b)).toBe((a + b).toString());
        expect(safeAddKeepRight(a, b.toString())).toBe((a + b).toString());

        // Subtraction is right-inverse of addition and throws on underflow
        const sum = safeAdd(a, b);
        expect(safeSubtract(sum, b)).toBe(a);
        expect(safeSubtract(sum.toString(), b.toString())).toBe(a.toString());
        expect(safeSubtractKeepLeft(sum.toString(), b)).toBe(a.toString());
        expect(safeSubtractKeepRight(sum, b.toString())).toBe(a.toString());

        if (a < b) {
          expect(() => safeSubtract(a, b, false)).toThrow(/Underflow/i);
          expect(safeSubtract(a, b, true)).toBe(a - b);
        }

        // Multiplication commutativity, associativity, distributivity, identity, zero
        expect(safeMultiply(a, b)).toBe(safeMultiply(b, a));
        expect(safeMultiply(a, 1n)).toBe(a);
        expect(safeMultiply(a, 0n)).toBe(0n);
        expect(safeMultiply(a, safeAdd(b, c))).toBe(safeAdd(safeMultiply(a, b), safeMultiply(a, c)));
        expect(safeMultiply(a.toString(), b.toString())).toBe((a * b).toString());
        expect(safeMultiplyKeepLeft(a.toString(), b)).toBe((a * b).toString());
        expect(safeMultiplyKeepRight(a, b.toString())).toBe((a * b).toString());

        // Min/Max lattice laws
        expect(bigIntMin(a, b)).toBe(a <= b ? a : b);
        expect(bigIntMax(a, b)).toBe(a >= b ? a : b);
      }),
      { numRuns: 250 }
    );
  });

  it('rejects negative inputs in safeAdd(allowNegative=false) and mismatched types', () => {
    expect(() => safeAdd(-1n, 5n, false)).toThrow(/Negative inputs/i);
    expect(() => safeAdd(5n, -1n, false)).toThrow(/Negative inputs/i);
    expect(safeAdd(-1n, 5n, true)).toBe(4n);
    expect(() => safeAdd('1' as any, 1n as any)).toThrow(/mismatched types/i);
    expect(() => safeSubtract('1' as any, 1n as any)).toThrow(/mismatched types/i);
    expect(() => safeMultiply('1' as any, 1n as any)).toThrow(/mismatched types/i);
  });
});

describe('Address converter (0x <-> bb1) property-based invariants', () => {
  it('0x <-> bb1 conversion is an exact bijection over random 20-byte payloads', async () => {
    await fc.assert(
      fc.property(arb20Bytes, (rawBytes) => {
        const buf = Buffer.from(rawBytes);
        const ethChecksum = toChecksumAddress(buf.toString('hex'), null);
        const ethLower = ethChecksum.toLowerCase();
        const ethUpper = '0x' + ethChecksum.slice(2).toUpperCase();
        const bbExpected = bech32.encode('bb', bech32.toWords(buf));

        // Forward: 0x -> bb1
        const bbFromChecksum = mustConvertToBitBadgesAddress(ethChecksum);
        const bbFromLower = mustConvertToBitBadgesAddress(ethLower);
        const bbFromUpper = mustConvertToBitBadgesAddress(ethUpper);
        expect(bbFromChecksum).toBe(bbExpected);
        expect(bbFromLower).toBe(bbExpected);
        expect(bbFromUpper).toBe(bbExpected);

        // Inverse: bb1 -> 0x (EIP-55 checksummed)
        expect(mustConvertToEthAddress(bbFromChecksum)).toBe(ethChecksum);
        expect(mustConvertToEthAddress(ethChecksum)).toBe(ethChecksum);

        // Idempotence
        expect(mustConvertToBitBadgesAddress(bbFromChecksum)).toBe(bbFromChecksum);
        expect(mustConvertToEthAddress(mustConvertToBitBadgesAddress(ethChecksum))).toBe(ethChecksum);
        expect(mustConvertToBitBadgesAddress(mustConvertToEthAddress(bbFromChecksum))).toBe(bbFromChecksum);

        // Validation & chain detection consistency
        expect(getChainForAddress(ethChecksum)).toBe(SupportedChain.ETH);
        expect(getChainForAddress(bbFromChecksum)).toBe(SupportedChain.COSMOS);
        expect(isAddressValid(ethChecksum)).toBe(true);
        expect(isAddressValid(ethChecksum, SupportedChain.ETH)).toBe(true);
        expect(isAddressValid(ethLower)).toBe(true);
        expect(isAddressValid(bbFromChecksum)).toBe(true);
        expect(isAddressValid(bbFromChecksum, SupportedChain.COSMOS)).toBe(true);
      }),
      { numRuns: 250 }
    );
  });

  it('rejects EIP-55 mixed-case corrupted checksums on 0x addresses', async () => {
    await fc.assert(
      fc.property(arb20Bytes, (rawBytes) => {
        const ethChecksum = toChecksumAddress(Buffer.from(rawBytes).toString('hex'), null);
        const body = ethChecksum.slice(2);
        // Find all hex letter positions (a-f / A-F)
        const letterIdx: number[] = [];
        for (let i = 0; i < body.length; i++) {
          if (/[a-fA-F]/.test(body[i])) letterIdx.push(i);
        }
        // Need at least 2 letters so flipping one creates a mixed-case (neither all-lower nor all-upper) bad checksum
        fc.pre(letterIdx.length >= 2);

        // Pick a position whose flip yields strictly mixed case
        let corrupted: string | null = null;
        for (const pos of letterIdx) {
          const ch = body[pos];
          const flipped = ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase();
          const candidate = body.slice(0, pos) + flipped + body.slice(pos + 1);
          if (candidate !== candidate.toLowerCase() && candidate !== candidate.toUpperCase()) {
            corrupted = '0x' + candidate;
            break;
          }
        }
        fc.pre(corrupted !== null);

        expect(isAddressValid(corrupted!)).toBe(false);
        expect(convertToBitBadgesAddress(corrupted!)).toBe('');
        expect(convertToEthAddress(corrupted!)).toBe('');
        expect(() => mustConvertToBitBadgesAddress(corrupted!)).toThrow();
        expect(() => mustConvertToEthAddress(corrupted!)).toThrow();
      }),
      { numRuns: 200 }
    );
  });

  it('rejects corrupted bech32 checksums on bb1 addresses', async () => {
    const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

    await fc.assert(
      fc.property(arb20Bytes, fc.integer({ min: 3, max: 39 }), (rawBytes, pos) => {
        const bb = bech32.encode('bb', bech32.toWords(Buffer.from(rawBytes)));
        const idx = pos % (bb.length - 3) + 3; // after "bb1"
        const origChar = bb[idx];
        const altChar = BECH32_CHARSET[(BECH32_CHARSET.indexOf(origChar) + 1) % BECH32_CHARSET.length];
        const corrupted = bb.slice(0, idx) + altChar + bb.slice(idx + 1);

        expect(isAddressValid(corrupted)).toBe(false);
        expect(isAddressValid(corrupted, SupportedChain.COSMOS)).toBe(false);
        expect(convertToBitBadgesAddress(corrupted)).toBe('');
        expect(convertToEthAddress(corrupted)).toBe('');
        expect(() => mustConvertToBitBadgesAddress(corrupted)).toThrow();
        expect(() => mustConvertToEthAddress(corrupted)).toThrow();
      }),
      { numRuns: 200 }
    );
  });

  it('handles special aliases and non-bb prefixes consistently', () => {
    expect(isAddressValid('Mint')).toBe(true);
    expect(getChainForAddress('not-an-address')).toBe(SupportedChain.UNKNOWN);
    expect(isAddressValid('not-an-address')).toBe(false);
    expect(convertToBitBadgesAddress('cosmos1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqnrql8a')).toBe('');
  });
});
