/**
 * @category Number Types
 */
export type NumberType = bigint | number | string;

/**
 * @category Number Types
 */
export type JSPrimitiveNumberType = string | number;

const MAX_SAFE_BIGINT = 9007199254740991n;
const MIN_SAFE_BIGINT = -9007199254740991n;
const MAX_SAFE_STR = '9007199254740991';

/**
 * Returns true iff `s` is a canonical base-10 integer string (`"0"` or
 * `-?[1-9][0-9]*`), so `BigInt(s).toString() === s`. Non-canonical inputs
 * (`""`, `"-0"`, leading zeros, `"+"`, whitespace, hex/binary/octal, floats,
 * invalid strings) return `false` and fall back to `BigInt(s)` for exact parity.
 */
function isCanonicalDecimalInt(s: string): boolean {
  const len = s.length;
  if (len === 0) return false;
  const c0 = s.charCodeAt(0);
  if (len === 1) return c0 >= 48 && c0 <= 57;

  let i: number;
  if (c0 === 45) {
    const c1 = s.charCodeAt(1);
    if (c1 < 49 || c1 > 57) return false;
    i = 2;
  } else {
    if (c0 < 49 || c0 > 57) return false;
    i = 1;
  }

  for (; i < len; i++) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

/**
 * Compares the 16-digit magnitude at `offset` in a validated canonical decimal
 * integer string against `"9007199254740991"` without allocating a substring.
 */
function isWithinMaxSafe16(s: string, offset: number): boolean {
  for (let i = 0; i < 16; i++) {
    const a = s.charCodeAt(offset + i);
    const b = MAX_SAFE_STR.charCodeAt(i);
    if (a !== b) return a < b;
  }
  return true;
}

/**
 * @category Number Types
 */
export const BigIntify = (item: NumberType): bigint => {
  if (typeof item === 'bigint') return item;
  return BigInt(item);
};

/**
 * @category Number Types
 */
export const Stringify = (item: NumberType): string => {
  if (typeof item === 'string') {
    if (isCanonicalDecimalInt(item)) return item;
    return BigInt(item).toString();
  }
  if (typeof item === 'number') {
    if (Number.isSafeInteger(item)) return item === 0 ? '0' : String(item);
    return BigInt(item).toString();
  }
  if (typeof item === 'bigint') {
    return item.toString();
  }
  return BigInt(item).toString();
};

/**
 * Converts to a JS `number`. **Lossy above 2^53** — `Number.MAX_SAFE_INTEGER` —
 * and it does NOT throw: values are silently rounded.
 *
 * Values that legitimately exceed 2^53 on BitBadges include uint64 range
 * sentinels (`18446744073709551615`), post-v34 hash-derived account numbers,
 * and nanosecond unordered-tx sequence nonces (BB-34). Never use `Numberify`
 * on data that must round-trip exactly — especially `accountNumber` and
 * `sequence`, which feed signing. Use `BigIntify`, `Stringify`, or
 * `NumberifyIfPossible` (which falls back to a string) instead.
 *
 * @category Number Types
 */
export const Numberify = (item: NumberType): number => {
  if (typeof item === 'number') {
    if (Number.isSafeInteger(item)) return item === 0 ? 0 : item;
    return Number(BigInt(item));
  }
  if (typeof item === 'bigint') {
    return Number(item);
  }
  if (typeof item === 'string' && isCanonicalDecimalInt(item)) {
    const neg = item.charCodeAt(0) === 45;
    const digits = neg ? item.length - 1 : item.length;
    if (digits <= 15 || (digits === 16 && isWithinMaxSafe16(item, neg ? 1 : 0))) {
      return Number(item);
    }
  }
  return Number(BigInt(item));
};

/**
 * Like {@link Numberify}, but returns the exact decimal string instead of a
 * corrupted number when the value does not fit a safe integer.
 *
 * @category Number Types
 */
export const NumberifyIfPossible = (item: NumberType): number | string => {
  if (typeof item === 'number') {
    if (Number.isSafeInteger(item)) return item === 0 ? 0 : item;
    const b = BigInt(item);
    return b > MAX_SAFE_BIGINT || b < MIN_SAFE_BIGINT ? b.toString() : Number(b);
  }
  if (typeof item === 'bigint') {
    return item > MAX_SAFE_BIGINT || item < MIN_SAFE_BIGINT ? item.toString() : Number(item);
  }
  if (typeof item === 'string' && isCanonicalDecimalInt(item)) {
    const neg = item.charCodeAt(0) === 45;
    const digits = neg ? item.length - 1 : item.length;
    if (digits <= 15) return Number(item);
    if (digits >= 17) return item;
    return isWithinMaxSafe16(item, neg ? 1 : 0) ? Number(item) : item;
  }
  const b = BigInt(item);
  return b > MAX_SAFE_BIGINT || b < MIN_SAFE_BIGINT ? b.toString() : Number(b);
};
