/** Shared internal helpers for validating frozen collection permissions and payout targets. */

export const BURN_ADDRESS = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';
export const MAX_UINT64_BI = 18446744073709551615n;

export function hasForeverRange(ranges: unknown): boolean {
  if (!Array.isArray(ranges) || ranges.length === 0) return false;
  return ranges.some((r: any) => {
    if (!r || r.start == null || r.end == null) return false;
    try {
      return BigInt(r.start) === 1n && BigInt(r.end) === MAX_UINT64_BI;
    } catch {
      return false;
    }
  });
}

function isActionPermFrozen(entries: unknown): boolean {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  return entries.some(
    (e: any) =>
      hasForeverRange(e?.permanentlyForbiddenTimes) &&
      (!e?.permanentlyPermittedTimes || e.permanentlyPermittedTimes.length === 0)
  );
}

function isTokenIdsPermFrozen(entries: unknown): boolean {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  return entries.some(
    (e: any) =>
      hasForeverRange(e?.tokenIds) &&
      hasForeverRange(e?.permanentlyForbiddenTimes) &&
      (!e?.permanentlyPermittedTimes || e.permanentlyPermittedTimes.length === 0)
  );
}

function isApprovalPermFrozen(entries: unknown): boolean {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  return entries.some(
    (e: any) =>
      e?.fromListId === 'All' &&
      e?.toListId === 'All' &&
      e?.initiatedByListId === 'All' &&
      e?.approvalId === 'All' &&
      hasForeverRange(e?.transferTimes) &&
      hasForeverRange(e?.tokenIds) &&
      hasForeverRange(e?.ownershipTimes) &&
      hasForeverRange(e?.permanentlyForbiddenTimes) &&
      (!e?.permanentlyPermittedTimes || e.permanentlyPermittedTimes.length === 0)
  );
}

export function areCollectionPermissionsFrozen(perms: any): boolean {
  if (!perms || typeof perms !== 'object') return false;
  const actionFields = [
    'canDeleteCollection',
    'canArchiveCollection',
    'canUpdateStandards',
    'canUpdateCustomData',
    'canUpdateManager',
    'canUpdateCollectionMetadata',
    'canAddMoreAliasPaths',
    'canAddMoreCosmosCoinWrapperPaths'
  ];
  for (const field of actionFields) {
    if (!isActionPermFrozen(perms[field])) return false;
  }
  if (!isTokenIdsPermFrozen(perms.canUpdateValidTokenIds)) return false;
  if (!isTokenIdsPermFrozen(perms.canUpdateTokenMetadata)) return false;
  if (!isApprovalPermFrozen(perms.canUpdateCollectionApprovals)) return false;
  return true;
}

export function isValidPayoutTarget(to: unknown, burnAddress = BURN_ADDRESS): to is string {
  if (typeof to !== 'string') return false;
  const trimmed = to.trim();
  if (trimmed.length === 0 || trimmed !== to) return false;
  if (trimmed === burnAddress || trimmed === 'Mint' || trimmed === 'All' || trimmed === 'Total') return false;
  if (trimmed.startsWith('!') || trimmed.includes(':') || trimmed.startsWith('bbvaloper')) return false;
  return true;
}
