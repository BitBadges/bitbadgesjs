/**
 * Shared helpers for review-ux check modules.
 */

import type { Finding, ReviewContext } from '../review-types.js';
import { AddressList } from '../addressLists.js';

export type UxCheck = (value: any, context: ReviewContext) => Finding[];

export const MAX_UINT = 18446744073709551615n;

export const BITBADGES_DEFAULT_LOGO = 'QmNTpizCkY5tcMpPMf1kkn7Y5YxFQo3oT54A9oKP5ijP9E';

export const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^ipfs:\/\/METADATA_/i,
  /^ipfs:\/\/IMAGE_\d+$/i,
  /^placeholder/i,
  /^https?:\/\/example\.com/i,
  /^$/
];

export function isPlaceholderImage(image: string | undefined): boolean {
  if (!image) return true;
  if (image.includes(BITBADGES_DEFAULT_LOGO)) return true;
  return PLACEHOLDER_PATTERNS.some((p) => p.test(image));
}

export function isMissingImage(image: string | undefined): boolean {
  if (!image) return true;
  if (image.includes(BITBADGES_DEFAULT_LOGO)) return false;
  return PLACEHOLDER_PATTERNS.some((p) => p.test(image));
}

export function getApprovals(value: any): any[] {
  return Array.isArray(value?.collectionApprovals) ? value.collectionApprovals : [];
}

export function getAllApprovals(value: any): any[] {
  const approvals = getApprovals(value);
  const inc = Array.isArray(value?.defaultBalances?.incomingApprovals)
    ? value.defaultBalances.incomingApprovals
    : [];
  const out = Array.isArray(value?.defaultBalances?.outgoingApprovals)
    ? value.defaultBalances.outgoingApprovals
    : [];
  return [...approvals, ...inc, ...out];
}

export type PermissionState = 'FORBIDDEN' | 'PERMITTED' | 'NEUTRAL';

type BigUintRange = { start: bigint; end: bigint };

const TOKEN_ID_SCOPED_PERMISSIONS = new Set(['canUpdateValidTokenIds', 'canUpdateTokenMetadata']);
const APPROVAL_SCOPED_PERMISSIONS = new Set(['canUpdateCollectionApprovals']);

/**
 * Parse a non-negative uint value (bigint, integer number, or decimal string) to bigint.
 * Returns null for invalid, negative, fractional, or non-finite values.
 */
export function parseNonNegativeBigInt(value: unknown): bigint | null {
  if (typeof value === 'bigint') {
    return value >= 0n ? value : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) return BigInt(trimmed);
  }
  return null;
}

function toUint64(value: unknown): bigint | null {
  if (typeof value === 'bigint') {
    return value >= 0n && value <= MAX_UINT ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = BigInt(value);
    return parsed >= 0n && parsed <= MAX_UINT ? parsed : null;
  }
  return null;
}

function parseValidUintRanges(ranges: unknown): BigUintRange[] {
  if (!Array.isArray(ranges) || ranges.length === 0) return [];
  const out: BigUintRange[] = [];
  for (const r of ranges as Array<{ start?: unknown; end?: unknown }>) {
    if (!r || typeof r !== 'object') continue;
    const start = toUint64(r.start);
    const end = toUint64(r.end);
    if (start === null || end === null || start === 0n || start > end) continue;
    out.push({ start, end });
  }
  if (out.length <= 1) return out;
  out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  const merged: BigUintRange[] = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = out[i];
    if (cur.start <= prev.end + 1n) {
      if (cur.end > prev.end) prev.end = cur.end;
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function hasAnyValidRange(ranges: unknown): boolean {
  return parseValidUintRanges(ranges).length > 0;
}

function intersectRanges(a: BigUintRange[], b: BigUintRange[]): BigUintRange[] {
  const out: BigUintRange[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = a[i].start > b[j].start ? a[i].start : b[j].start;
    const end = a[i].end < b[j].end ? a[i].end : b[j].end;
    if (start <= end) out.push({ start, end });
    if (a[i].end < b[j].end) i++;
    else j++;
  }
  return out;
}

function subtractRanges(base: BigUintRange[], toRemove: BigUintRange[]): BigUintRange[] {
  if (base.length === 0 || toRemove.length === 0) return base;
  const out: BigUintRange[] = [];
  let j = 0;
  for (const seg of base) {
    let curStart = seg.start;
    const segEnd = seg.end;
    while (j < toRemove.length && toRemove[j].end < curStart) j++;
    let k = j;
    while (k < toRemove.length && toRemove[k].start <= segEnd) {
      const rem = toRemove[k];
      if (rem.start > curStart) {
        out.push({ start: curStart, end: rem.start - 1n });
      }
      if (rem.end >= segEnd) {
        curStart = segEnd + 1n;
        break;
      }
      curStart = rem.end + 1n;
      k++;
    }
    if (curStart <= segEnd) {
      out.push({ start: curStart, end: segEnd });
    }
  }
  return out;
}

/**
 * True if a UintRange array covers the full uint64 range (start=1 → end=MAX).
 * Tolerates both bigint and decimal string shapes and merges contiguous ranges.
 * Treats an empty/undefined array as NOT covering full.
 */
export function isForeverRange(ranges: unknown): boolean {
  const merged = parseValidUintRanges(ranges);
  return merged.length === 1 && merged[0].start === 1n && merged[0].end === MAX_UINT;
}

function isEntryForeverForbidden(entry: any): boolean {
  if (!entry || typeof entry !== 'object') return false;
  return isForeverRange(entry.permanentlyForbiddenTimes) && !hasAnyValidRange(entry.permanentlyPermittedTimes);
}

function isEntryForeverPermitted(entry: any): boolean {
  if (!entry || typeof entry !== 'object') return false;
  return isForeverRange(entry.permanentlyPermittedTimes) && !hasAnyValidRange(entry.permanentlyForbiddenTimes);
}

function listIdDefinitelyIncludesAddress(listId: unknown, targetAddress: string): boolean {
  if (typeof listId !== 'string' || listId.trim() === '') return false;
  try {
    return AddressList.getReservedAddressList(listId).checkAddress(targetAddress);
  } catch {
    return false;
  }
}

function listIdMayIncludeAddress(listId: unknown, targetAddress: string): boolean {
  if (typeof listId !== 'string' || listId.trim() === '') return true;
  try {
    return AddressList.getReservedAddressList(listId).checkAddress(targetAddress);
  } catch {
    // Non-reserved/custom list ID could contain targetAddress on-chain — fail closed.
    return true;
  }
}

/**
 * True if a `canUpdateCollectionApprovals` permission entry represents
 * a BLANKET permanent lock — that is, every scope field defined by the
 * `CollectionApprovalPermission` proto is set to its "match anything"
 * wildcard AND `permanentlyForbiddenTimes` covers forever (with no
 * `permanentlyPermittedTimes`):
 *
 *   fromListId           === 'All'
 *   toListId             === 'All'
 *   initiatedByListId    === 'All'
 *   transferTimes        covers [1 → MAX_UINT]
 *   tokenIds             covers [1 → MAX_UINT]
 *   ownershipTimes       covers [1 → MAX_UINT]
 *   approvalId           === 'All'
 *
 * If every one of those matches AND the forbidden-times range is
 * forever, no approval can ever be added / removed / modified via
 * MsgUniversalUpdateCollection, and transferability is permanently
 * fixed at creation. Partial locks (e.g. "Mint scope forbidden forever")
 * don't qualify — they only freeze a subset of approvals.
 */
export function isCollectionApprovalBlanketLocked(entry: any): boolean {
  if (!entry) return false;
  if (entry.fromListId !== 'All') return false;
  if (entry.toListId !== 'All') return false;
  if (entry.initiatedByListId !== 'All') return false;
  if (!isForeverRange(entry.transferTimes)) return false;
  if (!isForeverRange(entry.tokenIds)) return false;
  if (!isForeverRange(entry.ownershipTimes)) return false;
  if (entry.approvalId !== 'All') return false;
  return isEntryForeverForbidden(entry);
}

/**
 * First-match-wins check for whether `canUpdateCollectionApprovals` entries
 * establish a blanket permanent lock over the entire approval space.
 * Any earlier entry that permits, leaves neutral, or only partially forbids
 * punches a hole that a trailing blanket lock cannot override.
 */
export function hasCollectionApprovalBlanketLock(entries: any[] | undefined): boolean {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    if (!isEntryForeverForbidden(entry)) return false;
    if (isCollectionApprovalBlanketLocked(entry)) return true;
  }
  return false;
}

/**
 * First-match-wins check for whether `canUpdateCollectionApprovals` permanently
 * forbids all approvals touching `targetAddress` in the given direction (`from`
 * or `to`) across all remaining scope dimensions.
 */
export function hasScopedAddressApprovalLock(
  entries: any[] | undefined,
  direction: 'from' | 'to',
  targetAddress: string
): boolean {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const directionalListId = direction === 'from' ? entry.fromListId : entry.toListId;
    const otherListId = direction === 'from' ? entry.toListId : entry.fromListId;

    if (!listIdMayIncludeAddress(directionalListId, targetAddress)) continue;

    // First-match-wins: an earlier overlapping entry that does not forbid
    // forever leaves part of this scope mutable.
    if (!isEntryForeverForbidden(entry)) return false;

    if (
      listIdDefinitelyIncludesAddress(directionalListId, targetAddress) &&
      otherListId === 'All' &&
      entry.initiatedByListId === 'All' &&
      entry.approvalId === 'All' &&
      isForeverRange(entry.transferTimes) &&
      isForeverRange(entry.tokenIds) &&
      isForeverRange(entry.ownershipTimes)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * First-match-wins check for whether `canUpdateCollectionApprovals` permanently
 * forbids all Mint-source (`fromListId: "Mint"`) approvals across all remaining
 * scope dimensions.
 */
export function hasScopedMintApprovalLock(entries: any[] | undefined): boolean {
  return hasScopedAddressApprovalLock(entries, 'from', 'Mint');
}

/**
 * Evaluate the effective state of a collection permission array using
 * BitBadges first-match-wins semantics (`GetFirstMatchOnly`):
 * - Bare action permissions: only the first entry takes effect.
 * - Token-ID-scoped permissions (`canUpdateValidTokenIds`, `canUpdateTokenMetadata`):
 *   tracks interval coverage across `[1, MAX_UINT]` in entry order.
 * - Approval-scoped permissions (`canUpdateCollectionApprovals`): requires a
 *   first-match blanket lock to report `'FORBIDDEN'`.
 */
export function evaluatePermissionState(permName: string, entries: any[] | undefined): PermissionState {
  if (!Array.isArray(entries) || entries.length === 0) return 'NEUTRAL';

  if (TOKEN_ID_SCOPED_PERMISSIONS.has(permName)) {
    let remaining: BigUintRange[] = [{ start: 1n, end: MAX_UINT }];
    let anyPermitted = false;
    let anyHole = false;

    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const scope = parseValidUintRanges(entry.tokenIds);
      if (scope.length === 0) continue;
      const newlyMatched = intersectRanges(remaining, scope);
      if (newlyMatched.length === 0) continue;

      if (isEntryForeverForbidden(entry)) {
        // Permanently forbidden on newlyMatched
      } else if (isEntryForeverPermitted(entry)) {
        anyPermitted = true;
      } else {
        anyHole = true;
      }

      remaining = subtractRanges(remaining, newlyMatched);
      if (remaining.length === 0) break;
    }

    if (!anyPermitted && !anyHole && remaining.length === 0) return 'FORBIDDEN';
    if (anyPermitted) return 'PERMITTED';
    return 'NEUTRAL';
  }

  if (APPROVAL_SCOPED_PERMISSIONS.has(permName)) {
    if (hasCollectionApprovalBlanketLock(entries)) return 'FORBIDDEN';
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      if (isCollectionApprovalBlanketLocked(entry)) break;
      if (isEntryForeverPermitted(entry)) return 'PERMITTED';
    }
    return 'NEUTRAL';
  }

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    if (isEntryForeverForbidden(entry)) return 'FORBIDDEN';
    if (isEntryForeverPermitted(entry)) return 'PERMITTED';
    return 'NEUTRAL';
  }
  return 'NEUTRAL';
}

/**
 * True if the collection's `canUpdateCollectionApprovals` permission
 * establishes a blanket permanent lock under first-match-wins semantics.
 * Convenience wrapper over {@link hasCollectionApprovalBlanketLock}.
 */
export function isTransferabilityPermanentlyLocked(value: any): boolean {
  const entries: any[] = value?.collectionPermissions?.canUpdateCollectionApprovals || [];
  return hasCollectionApprovalBlanketLock(entries);
}

/**
 * True only when `listId` resolves to a reserved non-empty whitelist of
 * explicit non-Mint addresses. Any wildcard, negated/blacklist expression,
 * Mint entry, empty list, or non-reserved/unknown list ID fails closed
 * and returns `false`.
 */
export function isExplicitNonMintWhitelist(listId: string): boolean {
  const trimmed = typeof listId === 'string' ? listId.trim() : '';
  if (trimmed === '') return false;
  try {
    const list = AddressList.getReservedAddressList(trimmed);
    return (
      list.whitelist === true &&
      list.addresses.length > 0 &&
      list.addresses.every((addr) => addr !== '' && addr !== 'Mint')
    );
  } catch {
    return false;
  }
}
