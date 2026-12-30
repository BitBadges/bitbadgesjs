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
  for (let i = 0; i < reduced.length; i++) {
    const b = reduced[i];
    if (!b || b.amount === 0n || b.tokenIds.length === 0 || b.ownershipTimes.length === 0) {
      continue;
    }
    const amount = b.amount;
    // `addBalances` already returns canonical sorted & merged bigint ranges
    const tokenIds: CanonicalRange[] = new Array(b.tokenIds.length);
    for (let j = 0; j < b.tokenIds.length; j++) {
      tokenIds[j] = { start: b.tokenIds[j].start, end: b.tokenIds[j].end };
    }
    const ownershipTimes: CanonicalRange[] = new Array(b.ownershipTimes.length);
    for (let j = 0; j < b.ownershipTimes.length; j++) {
      ownershipTimes[j] = { start: b.ownershipTimes[j].start, end: b.ownershipTimes[j].end };
    }
    const norm: CanonicalBalance = { amount, tokenIds, ownershipTimes };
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
  // representation using a 1D Y-sweep with O(1) active-set maintenance and active.length === 1 fast path.
  const canonical: CanonicalBalance[] = [];
  for (const [amount, group] of entriesByAmount.entries()) {
    if (group.length === 1) {
      canonical.push(group[0]);
      continue;
    }

    const events: Array<{ y: bigint; entryIdx: number; add: boolean }> = [];
    for (let idx = 0; idx < group.length; idx++) {
      const ot = group[idx].ownershipTimes;
      for (let j = 0; j < ot.length; j++) {
        events.push({ y: ot[j].start, entryIdx: idx, add: true });
        events.push({ y: ot[j].end + 1n, entryIdx: idx, add: false });
      }
    }
    events.sort((a, b) => (a.y < b.y ? -1 : a.y > b.y ? 1 : 0));

    const activeEntries: number[] = [];
    const activePos = new Int32Array(group.length).fill(-1);
    const entryXKeys: Array<string | undefined> = new Array(group.length);
    const slabsByX = new Map<string, { tokenIds: CanonicalRange[]; ownershipTimes: CanonicalRange[] }>();

    // For larger groups, maintain active X-interval coverage incrementally via a cover-count
    // segment tree over coordinate-compressed X endpoints so reading merged X runs takes
    // O(M log U_x) (output-sensitive, zero per-slab sorting) instead of O(N log N) per Y-event.
    const useSegTree = group.length > 4;
    let xs: bigint[] = [];
    let segM = 0;
    let groupXSegs: Array<Array<{ l: number; r: number }>> = [];
    let segCover: Int32Array = new Int32Array(0);
    let segAny: Uint8Array = new Uint8Array(0);
    let segAll: Uint8Array = new Uint8Array(0);

    if (useSegTree) {
      const rawXs: bigint[] = [];
      for (let idx = 0; idx < group.length; idx++) {
        const tIds = group[idx].tokenIds;
        // complexity-ok: one-time coordinate collection over group ranges before Y-sweep
        for (let r = 0; r < tIds.length; r++) {
          rawXs.push(tIds[r].start, tIds[r].end + 1n);
        }
      }
      // complexity-ok: one-time X coordinate sort per distinct amount group
      rawXs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      xs = [rawXs[0]];
      for (let i = 1; i < rawXs.length; i++) {
        if (rawXs[i] !== rawXs[i - 1]) xs.push(rawXs[i]);
      }
      const xToIdx = new Map<bigint, number>();
      for (let i = 0; i < xs.length; i++) xToIdx.set(xs[i], i);

      segM = xs.length - 1;
      groupXSegs = new Array(group.length);
      for (let idx = 0; idx < group.length; idx++) {
        const tIds = group[idx].tokenIds;
        const segs = new Array<{ l: number; r: number }>(tIds.length);
        // complexity-ok: one-time X range compression per entry
        for (let r = 0; r < tIds.length; r++) {
          segs[r] = { l: xToIdx.get(tIds[r].start)!, r: xToIdx.get(tIds[r].end + 1n)! - 1 };
        }
        groupXSegs[idx] = segs;
      }

      const treeLen = segM * 4;
      segCover = new Int32Array(treeLen);
      segAny = new Uint8Array(treeLen);
      segAll = new Uint8Array(treeLen);
    }

    const segUpdate = (node: number, nl: number, nr: number, ql: number, qr: number, delta: number) => {
      if (ql <= nl && nr <= qr) {
        segCover[node] += delta;
        if (segCover[node] > 0) {
          segAny[node] = 1;
          segAll[node] = 1;
        } else if (nl === nr) {
          segAny[node] = 0;
          segAll[node] = 0;
        } else {
          const l = node << 1;
          const r = l | 1;
          segAny[node] = segAny[l] | segAny[r];
          segAll[node] = segAll[l] & segAll[r];
        }
        return;
      }
      const mid = (nl + nr) >>> 1;
      const l = node << 1;
      const r = l | 1;
      if (ql <= mid) segUpdate(l, nl, mid, ql, qr, delta);
      if (qr > mid) segUpdate(r, mid + 1, nr, ql, qr, delta);
      if (segCover[node] > 0) {
        segAny[node] = 1;
        segAll[node] = 1;
      } else {
        segAny[node] = segAny[l] | segAny[r];
        segAll[node] = segAll[l] & segAll[r];
      }
    };

    const segCollect = (node: number, nl: number, nr: number, out: CanonicalRange[]) => {
      if (!segAny[node]) return;
      if (segAll[node]) {
        const start = xs[nl];
        const end = xs[nr + 1] - 1n;
        const len = out.length;
        if (len > 0 && out[len - 1].end + 1n === start) {
          out[len - 1].end = end;
        } else {
          out.push({ start, end });
        }
        return;
      }
      const mid = (nl + nr) >>> 1;
      segCollect(node << 1, nl, mid, out);
      segCollect((node << 1) | 1, mid + 1, nr, out);
    };

    const evLen = events.length;
    let ei = 0;
    while (ei < evLen) {
      const yCurr = events[ei].y;
      while (ei < evLen && events[ei].y === yCurr) {
        const ev = events[ei];
        const idx = ev.entryIdx;
        if (ev.add) {
          if (activePos[idx] === -1) {
            activePos[idx] = activeEntries.length;
            activeEntries.push(idx);
            if (useSegTree) {
              const segs = groupXSegs[idx];
              // complexity-ok: O(log U_x) segment-tree insert per entering range
              for (let s = 0; s < segs.length; s++) {
                segUpdate(1, 0, segM - 1, segs[s].l, segs[s].r, 1);
              }
            }
          }
        } else {
          const pos = activePos[idx];
          if (pos !== -1) {
            const lastIdx = activeEntries[activeEntries.length - 1];
            activeEntries[pos] = lastIdx;
            activePos[lastIdx] = pos;
            activeEntries.pop();
            activePos[idx] = -1;
            if (useSegTree) {
              const segs = groupXSegs[idx];
              // complexity-ok: O(log U_x) segment-tree remove per leaving range
              for (let s = 0; s < segs.length; s++) {
                segUpdate(1, 0, segM - 1, segs[s].l, segs[s].r, -1);
              }
            }
          }
        }
        ei++;
      }

      if (ei >= evLen || activeEntries.length === 0) {
        continue;
      }

      const yEnd = events[ei].y - 1n;
      if (yCurr > yEnd) {
        continue;
      }

      let mergedX: CanonicalRange[];
      let xKey: string;
      if (activeEntries.length === 1) {
        const idx = activeEntries[0];
        mergedX = group[idx].tokenIds;
        xKey = entryXKeys[idx] ?? (entryXKeys[idx] = encodeCanonicalRangesKey(mergedX));
      } else if (useSegTree) {
        mergedX = [];
        segCollect(1, 0, segM - 1, mergedX);
        xKey = encodeCanonicalRangesKey(mergedX);
      } else {
        const coveredTokenIds: CanonicalRange[] = [];
        // complexity-ok: bounded tiny-group fast path (group.length <= 4)
        for (let a = 0; a < activeEntries.length; a++) {
          const tIds = group[activeEntries[a]].tokenIds;
          // complexity-ok: bounded tiny-group fast path (group.length <= 4)
          for (let r = 0; r < tIds.length; r++) {
            coveredTokenIds.push({ start: tIds[r].start, end: tIds[r].end });
          }
        }
        mergedX = sortAndMergeRanges(coveredTokenIds);
        xKey = encodeCanonicalRangesKey(mergedX);
      }

      const existing = slabsByX.get(xKey);
      if (existing) {
        const times = existing.ownershipTimes;
        const last = times[times.length - 1];
        if (yCurr <= last.end + 1n) {
          if (yEnd > last.end) last.end = yEnd;
        } else {
          times.push({ start: yCurr, end: yEnd });
        }
      } else {
        slabsByX.set(xKey, {
          tokenIds: mergedX,
          ownershipTimes: [{ start: yCurr, end: yEnd }]
        });
      }
    }

    for (const slab of slabsByX.values()) {
      canonical.push({
        amount,
        tokenIds: slab.tokenIds,
        ownershipTimes: slab.ownershipTimes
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
