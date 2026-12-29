import { sha256 } from 'ethers';
import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import type { NumberType } from '@/common/string-numbers.js';
import type { iBalance } from '@/interfaces/types/core.js';
import { Balance, addBalances } from './balances.js';

/** Domain separation prefix for canonical transfer digests (v1). Matches Go `types.TransferDigestDomainV1`. */
export const TRANSFER_DIGEST_DOMAIN_V1 = 'BitBadges Transfer Digest v1\n';

/** Exact length of a lowercase hex-encoded SHA-256 transfer digest. */
export const TRANSFER_DIGEST_HEX_LENGTH = 64;

const TRANSFER_DIGEST_HEX_RE = /^[0-9a-f]{64}$/;
const BECH32_LOWER_RE = /^bb1[0-9a-z]+$/;
const BECH32_UPPER_RE = /^BB1[0-9A-Z]+$/;
const UINT_STRING_RE = /^[0-9]+$/;
const utf8Encoder = new TextEncoder();

export interface TransferDigestOptions {
  /**
   * Optional positive integer multiplier applied to every balance amount prior to
   * canonicalization (e.g., when computing the post-scaling digest for an approval
   * with `allowAmountScaling = true`).
   */
  scalingMultiplier?: NumberType;
}

type CanonicalRange = {
  start: bigint;
  end: bigint;
};

type CanonicalBalance = {
  amount: bigint;
  tokenIds: CanonicalRange[];
  ownershipTimes: CanonicalRange[];
};

function lengthPrefix(value: string): string {
  return `${utf8Encoder.encode(value).length}:${value}`;
}

function parseUintBigInt(value: NumberType, label: string): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new Error(`${label} must be a non-negative integer`);
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`${label} must be a non-negative safe integer`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string') {
    if (!UINT_STRING_RE.test(value)) {
      throw new Error(`${label} must be a non-negative base-10 integer string`);
    }
    return BigInt(value);
  }
  throw new Error(`${label} must be a non-negative integer`);
}

function normalizeTransferDigestAddress(address: string, role: 'from' | 'to'): string {
  if (typeof address !== 'string' || address.length === 0) {
    throw new Error(`${role} address cannot be empty for transfer digest`);
  }

  if (address === 'Mint') {
    return 'Mint';
  }

  if (address.startsWith('0x') || address.startsWith('0X')) {
    const normalizedHex = `0x${address.slice(2)}`;
    const converted = convertToBitBadgesAddress(normalizedHex);
    if (!converted || converted.length !== 41) {
      throw new Error(`Invalid EVM ${role} address for transfer digest: ${address}`);
    }
    return converted.toLowerCase();
  }

  if (BECH32_LOWER_RE.test(address)) {
    return address;
  }

  if (BECH32_UPPER_RE.test(address)) {
    return address.toLowerCase();
  }

  throw new Error(
    `Invalid ${role} address for transfer digest: expected "Mint", lowercase bech32 "bb1...", or EVM "0x..." address`
  );
}

function sortAndMergeRanges(ranges: CanonicalRange[]): CanonicalRange[] {
  if (ranges.length === 0) return [];
  const sorted = ranges
    .map((r) => ({ start: r.start, end: r.end }))
    .sort((a, b) => {
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      if (a.end !== b.end) return a.end < b.end ? -1 : 1;
      return 0;
    });

  const merged: CanonicalRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const last = merged[merged.length - 1];
    if (curr.start <= last.end + 1n) {
      if (curr.end > last.end) {
        last.end = curr.end;
      }
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function compareRangesLenFirst(a: CanonicalRange[], b: CanonicalRange[]): number {
  if (a.length !== b.length) {
    return a.length < b.length ? -1 : 1;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].start !== b[i].start) {
      return a[i].start < b[i].start ? -1 : 1;
    }
    if (a[i].end !== b[i].end) {
      return a[i].end < b[i].end ? -1 : 1;
    }
  }
  return 0;
}

function compareCanonicalBalances(a: CanonicalBalance, b: CanonicalBalance): number {
  if (a.amount !== b.amount) {
    return a.amount < b.amount ? -1 : 1;
  }
  const tokenCmp = compareRangesLenFirst(a.tokenIds, b.tokenIds);
  if (tokenCmp !== 0) {
    return tokenCmp;
  }
  return compareRangesLenFirst(a.ownershipTimes, b.ownershipTimes);
}

function encodeCanonicalRangesKey(ranges: CanonicalRange[]): string {
  return ranges.map((r) => `${r.start.toString()}-${r.end.toString()}`).join(',');
}

/**
 * Algebraically canonicalizes transfer balances into a mathematically unique 2D axis-aligned
 * slab partition, matching Go `types.CanonicalizeBalancesForDigest`:
 * - Drops null/zero-amount/empty-range entries
 * - Validates and merges overlapping/adjacent `UintRange`s
 * - Reduces overlaps via BitBadges balance algebra (`addBalances`)
 * - Groups non-zero entries by distinct `amount`, partitions `ownershipTimes` into elementary
 *   disjoint intervals `Y_k`, computes the canonical merged `tokenIds` set `X(Y_k)` for each
 *   slab, and coalesces all slabs sharing the same `X(Y_k)`
 * - Applies a total deterministic tie-breaking sort (`amount` asc, `tokenIds`, `ownershipTimes`)
 *
 * Does not mutate the caller's input. Throws if the canonical balance list is empty.
 */
function canonicalizeBalancesForDigest<T extends NumberType>(
  balances: readonly iBalance<T>[],
  options?: TransferDigestOptions
): CanonicalBalance[] {
  if (!Array.isArray(balances)) {
    throw new Error('balances must be an array for transfer digest');
  }

  let scalingMultiplier = 1n;
  if (options?.scalingMultiplier !== undefined) {
    scalingMultiplier = parseUintBigInt(options.scalingMultiplier, 'scalingMultiplier');
    if (scalingMultiplier < 1n) {
      throw new Error('scalingMultiplier must be a positive integer (>= 1)');
    }
  }

  const cleaned: Balance<bigint>[] = [];
  for (const b of balances) {
    if (!b || b.amount === undefined || b.amount === null) {
      continue;
    }
    const rawAmount = parseUintBigInt(b.amount, 'balance.amount');
    if (rawAmount === 0n) {
      continue;
    }
    if (!b.tokenIds || b.tokenIds.length === 0 || !b.ownershipTimes || b.ownershipTimes.length === 0) {
      continue;
    }

    const tokenIds: CanonicalRange[] = [];
    for (const r of b.tokenIds) {
      if (!r || r.start === undefined || r.start === null || r.end === undefined || r.end === null) {
        throw new Error('invalid tokenIds range in transfer balances');
      }
      const start = parseUintBigInt(r.start, 'tokenIds.start');
      const end = parseUintBigInt(r.end, 'tokenIds.end');
      if (start > end) {
        throw new Error('invalid tokenIds range in transfer balances');
      }
      tokenIds.push({ start, end });
    }

    const ownershipTimes: CanonicalRange[] = [];
    for (const t of b.ownershipTimes) {
      if (!t || t.start === undefined || t.start === null || t.end === undefined || t.end === null) {
        throw new Error('invalid ownershipTimes range in transfer balances');
      }
      const start = parseUintBigInt(t.start, 'ownershipTimes.start');
      const end = parseUintBigInt(t.end, 'ownershipTimes.end');
      if (start > end) {
        throw new Error('invalid ownershipTimes range in transfer balances');
      }
      ownershipTimes.push({ start, end });
    }

    cleaned.push(
      new Balance<bigint>({
        amount: rawAmount * scalingMultiplier,
        tokenIds: sortAndMergeRanges(tokenIds),
        ownershipTimes: sortAndMergeRanges(ownershipTimes)
      })
    );
  }

  if (cleaned.length === 0) {
    throw new Error('cannot compute transfer digest for empty balances');
  }

  const reduced = addBalances<bigint>(cleaned, []);

  const entriesByAmount = new Map<bigint, CanonicalBalance[]>();
  for (const b of reduced) {
    if (!b || b.amount === 0n || b.tokenIds.length === 0 || b.ownershipTimes.length === 0) {
      continue;
    }
    const amount = BigInt(b.amount);
    const norm: CanonicalBalance = {
      amount,
      tokenIds: sortAndMergeRanges(b.tokenIds.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }))),
      ownershipTimes: sortAndMergeRanges(b.ownershipTimes.map((t) => ({ start: BigInt(t.start), end: BigInt(t.end) })))
    };
    const group = entriesByAmount.get(amount);
    if (group) {
      group.push(norm);
    } else {
      entriesByAmount.set(amount, [norm]);
    }
  }

  if (entriesByAmount.size === 0) {
    throw new Error('cannot compute transfer digest for empty balances');
  }

  // Partition each distinct amount group into a mathematically unique 2D axis-aligned slab
  // representation: elementary disjoint time intervals Y_k -> merged TokenIds X(Y_k) -> coalesce by X.
  const canonical: CanonicalBalance[] = [];
  for (const [amount, group] of entriesByAmount.entries()) {
    const boundarySet = new Set<bigint>();
    for (const entry of group) {
      for (const t of entry.ownershipTimes) {
        boundarySet.add(t.start);
        boundarySet.add(t.end + 1n);
      }
    }
    const boundaries = Array.from(boundarySet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const slabsByX = new Map<string, { tokenIds: CanonicalRange[]; ownershipTimes: CanonicalRange[] }>();
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const yStart = boundaries[i];
      const yEnd = boundaries[i + 1] - 1n;
      if (yStart > yEnd) {
        continue;
      }

      const coveredTokenIds: CanonicalRange[] = [];
      for (const entry of group) {
        const covers = entry.ownershipTimes.some((t) => t.start <= yStart && t.end >= yEnd);
        if (covers) {
          for (const r of entry.tokenIds) {
            coveredTokenIds.push({ start: r.start, end: r.end });
          }
        }
      }
      if (coveredTokenIds.length === 0) {
        continue;
      }

      const mergedX = sortAndMergeRanges(coveredTokenIds);
      const xKey = encodeCanonicalRangesKey(mergedX);
      const existing = slabsByX.get(xKey);
      if (existing) {
        existing.ownershipTimes.push({ start: yStart, end: yEnd });
      } else {
        slabsByX.set(xKey, {
          tokenIds: mergedX,
          ownershipTimes: [{ start: yStart, end: yEnd }]
        });
      }
    }

    for (const slab of slabsByX.values()) {
      canonical.push({
        amount,
        tokenIds: slab.tokenIds,
        ownershipTimes: sortAndMergeRanges(slab.ownershipTimes)
      });
    }
  }

  if (canonical.length === 0) {
    throw new Error('cannot compute transfer digest for empty balances');
  }

  canonical.sort(compareCanonicalBalances);
  return canonical;
}

/**
 * Validates that `digest` is strictly 64 lowercase hexadecimal characters (`^[0-9a-f]{64}$`).
 * Matches Go `types.ValidateTransferDigest`.
 *
 * @category Approvals / Transferability
 */
export function isValidTransferDigest(digest: string): boolean {
  return typeof digest === 'string' && TRANSFER_DIGEST_HEX_RE.test(digest);
}

/**
 * Asserts that `digest` is a valid 64-char lowercase hex transfer digest, throwing otherwise.
 *
 * @category Approvals / Transferability
 */
export function assertValidTransferDigest(digest: string): void {
  if (!isValidTransferDigest(digest)) {
    throw new Error(
      `transferDigest must be ${TRANSFER_DIGEST_HEX_LENGTH} lowercase hexadecimal characters (^[0-9a-f]{64}$)`
    );
  }
}

/**
 * Returns the exact UTF-8 length-prefixed preimage hashed by {@link computeTransferDigest}.
 * Byte-for-byte identical to Go `types.TransferDigestPreimage`.
 *
 * @category Approvals / Transferability
 */
export function transferDigestPreimage<T extends NumberType>(
  from: string,
  to: string,
  balances: readonly iBalance<T>[],
  options?: TransferDigestOptions
): string {
  const normalizedFrom = normalizeTransferDigestAddress(from, 'from');
  const normalizedTo = normalizeTransferDigestAddress(to, 'to');
  const canonical = canonicalizeBalancesForDigest(balances, options);

  let out = TRANSFER_DIGEST_DOMAIN_V1;
  out += lengthPrefix(normalizedFrom);
  out += lengthPrefix(normalizedTo);
  out += lengthPrefix(String(canonical.length));

  for (const b of canonical) {
    out += lengthPrefix(b.amount.toString());
    out += lengthPrefix(String(b.tokenIds.length));
    for (const r of b.tokenIds) {
      out += lengthPrefix(r.start.toString());
      out += lengthPrefix(r.end.toString());
    }
    out += lengthPrefix(String(b.ownershipTimes.length));
    for (const t of b.ownershipTimes) {
      out += lengthPrefix(t.start.toString());
      out += lengthPrefix(t.end.toString());
    }
  }

  return out;
}

/**
 * Computes the canonical 64-character lowercase hex SHA-256 digest binding a single
 * transfer leg `(from, to, balances)`.
 * Byte-for-byte identical to Go `types.ComputeTransferDigest`.
 *
 * @category Approvals / Transferability
 */
export function computeTransferDigest<T extends NumberType>(
  from: string,
  to: string,
  balances: readonly iBalance<T>[],
  options?: TransferDigestOptions
): string {
  const preimage = transferDigestPreimage(from, to, balances, options);
  return sha256(utf8Encoder.encode(preimage)).slice(2).toLowerCase();
}
