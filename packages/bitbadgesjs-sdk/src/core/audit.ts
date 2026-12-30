/**
 * Collection audit logic.
 *
 * Audits a MsgUniversalUpdateCollection (or raw on-chain collection object) for
 * security risks, design flaws, and common gotchas.  Returns structured findings
 * with severity levels so callers can programmatically inspect results.
 */

import { normalizeForReview } from './review-normalize.js';
import { parseInlineCustomData } from '../api-indexer/metadata/inlineCustomData.js';
import { generateAliasAddressForIBCBackedDenom } from './aliases.js';
import {
  evaluatePermissionState,
  hasCollectionApprovalBlanketLock,
  hasScopedAddressApprovalLock,
  hasScopedMintApprovalLock,
  isExplicitNonMintWhitelist
} from './review-ux/shared.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Severity of an audit finding. */
export type AuditSeverity = 'critical' | 'warning' | 'info';

/** A single audit finding. */
export interface AuditFinding {
  severity: AuditSeverity;
  category: string;
  title: string;
  detail: string;
  recommendation: string;
  /**
   * Hidden from human consumers (frontend sidebar) when true. Used for
   * findings that just restate permission state ("canUpdateX is NEUTRAL")
   * — redundant for humans who can already see the permissions tab, but
   * useful for CLI / indexer / MCP agents who need a flat summary.
   */
  agentOnly?: boolean;
}

/** The complete result returned by {@link auditCollection}. */
export interface AuditResult {
  success: boolean;
  findings: AuditFinding[];
  summary: { critical: number; warning: number; info: number; verdict: string };
  permissionSummary: Record<string, string>;
  approvalSummary: string[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Internal structural types (plain objects, not SDK classes)
// ---------------------------------------------------------------------------

interface UintRange {
  start: bigint;
  end: bigint;
}

interface PermissionEntry {
  permanentlyPermittedTimes?: UintRange[];
  permanentlyForbiddenTimes?: UintRange[];
  tokenIds?: UintRange[];
  fromListId?: string;
  toListId?: string;
  initiatedByListId?: string;
  approvalId?: string;
  transferTimes?: UintRange[];
  ownershipTimes?: UintRange[];
}

interface ApprovalEntry {
  fromListId?: string;
  toListId?: string;
  initiatedByListId?: string;
  transferTimes?: UintRange[];
  tokenIds?: UintRange[];
  ownershipTimes?: UintRange[];
  approvalId?: string;
  approvalCriteria?: Record<string, unknown>;
  version?: string;
  uri?: string;
  customData?: string;
}

interface CollectionValue {
  creator?: string;
  collectionId?: string;
  manager?: string;
  validTokenIds?: UintRange[];
  collectionPermissions?: Record<string, PermissionEntry[]>;
  collectionApprovals?: ApprovalEntry[];
  invariants?: Record<string, unknown>;
  standards?: string[];
  customData?: string;
  collectionMetadata?: { uri?: string; customData?: string };
  tokenMetadata?: { uri?: string; customData?: string; tokenIds?: UintRange[] }[];
  aliasPathsToAdd?: Record<string, unknown>[];
  cosmosCoinWrapperPathsToAdd?: unknown[];
  isArchived?: boolean;
  defaultBalances?: Record<string, unknown>;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Permission helpers (first-match-wins, scope-aware)
// ---------------------------------------------------------------------------

function permissionState(entries: PermissionEntry[] | undefined, permName = ''): string {
  return evaluatePermissionState(permName, entries);
}

function isPermitted(entries: PermissionEntry[] | undefined, permName = ''): boolean {
  return evaluatePermissionState(permName, entries) === 'PERMITTED';
}

function isNeutral(entries: PermissionEntry[] | undefined, permName = ''): boolean {
  return evaluatePermissionState(permName, entries) === 'NEUTRAL';
}

// ---------------------------------------------------------------------------
// Special-address helpers
// ---------------------------------------------------------------------------

/** Classify a list-ID / address string. */
export function isSpecialAddress(addr: string): { special: boolean; type: string } {
  if (addr === 'Mint') return { special: true, type: 'Mint (token creation source)' };
  if (addr === 'All') return { special: true, type: 'All (everyone)' };
  if (addr === '!Mint') return { special: true, type: '!Mint (everyone except Mint)' };
  if (addr === 'Total') return { special: true, type: 'Total (aggregate tracker)' };
  if (addr.startsWith('!')) return { special: true, type: `Negated list (${addr})` };
  if (addr.includes(':')) return { special: true, type: `Compound list (${addr})` };
  return { special: false, type: 'regular address' };
}

// ---------------------------------------------------------------------------
// Collection extraction
// ---------------------------------------------------------------------------

function extractCollection(input: Record<string, unknown>): CollectionValue {
  // Handle MsgUniversalUpdateCollection wrapper
  if (input.typeUrl || input.messages) {
    const messages = input.messages as Record<string, unknown>[] | undefined;
    if (messages && messages.length > 0) {
      const msg = messages[0] as Record<string, unknown>;
      return (msg.value || msg) as CollectionValue;
    }
    return (input.value || input) as CollectionValue;
  }
  // Handle transaction wrapper { transaction: { ... } }
  if (input.transaction) {
    return extractCollection(input.transaction as Record<string, unknown>);
  }
  return input as CollectionValue;
}

// ---------------------------------------------------------------------------
// Module-level constants (hoisted out of hot auditCollection loop)
// ---------------------------------------------------------------------------

const AUDIT_PERM_NAMES = [
  'canDeleteCollection',
  'canArchiveCollection',
  'canUpdateStandards',
  'canUpdateCustomData',
  'canUpdateManager',
  'canUpdateCollectionMetadata',
  'canUpdateValidTokenIds',
  'canUpdateTokenMetadata',
  'canUpdateCollectionApprovals',
  'canAddMoreAliasPaths',
  'canAddMoreCosmosCoinWrapperPaths'
] as const;

const NUMERIC_STRING_KEYS = new Set([
  'start',
  'end',
  'amount',
  'collectionId',
  'totalSupply',
  'decimals',
  'overallApprovalAmount',
  'perInitiatedByAddressApprovalAmount',
  'perToAddressApprovalAmount',
  'perFromAddressApprovalAmount',
  'overallMaxNumTransfers',
  'perInitiatedByAddressMaxNumTransfers',
  'perToAddressMaxNumTransfers',
  'perFromAddressMaxNumTransfers',
  'intervalLength',
  'startTime',
  'maxSupplyPerId',
  'incrementTokenIdsBy',
  'incrementOwnershipTimesBy',
  'durationFromTimestamp',
  'chargePeriodLength'
]);

const AUDIT_SEVERITY_ORDER: Record<AuditSeverity, number> = { critical: 0, warning: 1, info: 2 };

function formatAuditPath(parts: Array<string | number>): string {
  let out = 'collection';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    out += typeof p === 'number' ? `[${p}]` : `.${p}`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main audit function
// ---------------------------------------------------------------------------

/**
 * Audit a collection transaction or on-chain collection object for security
 * risks, design flaws, and common gotchas.
 *
 * @param input.collection - The collection to audit.  Accepts:
 *   - A `MsgUniversalUpdateCollection` message (with `typeUrl` and `value`)
 *   - The `value` field directly
 *   - A raw collection object from `query_collection`
 *   - A transaction wrapper `{ messages: [...] }`
 * @param input.context - Optional free-text context such as "NFT art collection"
 *   or "stablecoin vault".  Helps tailor findings.
 * @returns Structured {@link AuditResult}.
 */
export function auditCollection(input: { collection: Record<string, unknown>; context?: string }): AuditResult {
  try {
    // normalizeForReview unwraps tx/msg wrappers, mirrors aliasPaths
    // field names, and converts all numeric fields to bigints via the
    // Msg class's registered .convert(BigIntify). Idempotent.
    const col = normalizeForReview(input.collection) as CollectionValue;
    return auditNormalizedCollection(col, input.context);
  } catch (error) {
    return {
      success: false,
      findings: [],
      summary: { critical: 0, warning: 0, info: 0, verdict: 'ERROR' },
      permissionSummary: {},
      approvalSummary: [],
      error: `Audit failed: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}

/**
 * Internal fast path for callers (such as `reviewCollection`) that have already
 * normalized the collection via `normalizeForReview`.
 * @internal
 */
export function auditNormalizedCollection(colInput: unknown, contextInput?: string): AuditResult {
  try {
    const col = colInput as CollectionValue;
    const findings: AuditFinding[] = [];
    const context = (contextInput || '').toLowerCase();

    const perms = col.collectionPermissions || {};
    const approvals = col.collectionApprovals || [];
    const invariants = (col.invariants || {}) as Record<string, unknown>;
    const backingPath = invariants.cosmosCoinBackedPath as { address?: string; conversion?: { sideA?: { denom?: string } } } | undefined;
    const backingDenom = backingPath?.conversion?.sideA?.denom;
    const backingAddress = backingDenom ? generateAliasAddressForIBCBackedDenom(backingDenom) : backingPath?.address;

    // Evaluate each permission state once upfront and reuse across all checks and summary.
    const permissionSummary: Record<string, string> = {};
    const neutralPerms: string[] = [];
    for (let i = 0; i < AUDIT_PERM_NAMES.length; i++) {
      const p = AUDIT_PERM_NAMES[i];
      const state = permissionState(perms[p], p);
      permissionSummary[p] = state;
      if (state === 'NEUTRAL') neutralPerms.push(p);
    }

    // ========================================
    // 1. MANAGER & CENTRALIZATION ANALYSIS
    // ========================================

    // 1a. Manager exists. Tagged agentOnly because the frontend permissions
    // tab already shows the manager state — this finding just restates it.
    if (col.manager) {
      const managerState = permissionSummary.canUpdateManager;
      if (managerState === 'NEUTRAL') {
        findings.push({
          severity: 'warning',
          category: 'centralization',
          title: 'Manager change permission is NEUTRAL',
          detail: `Manager is ${col.manager}. The canUpdateManager permission is neutral, meaning the manager could lock or transfer manager control at any time.`,
          recommendation: 'Set canUpdateManager to FORBIDDEN to prevent manager address changes, or to PERMITTED if intentional.',
          agentOnly: true
        });
      } else if (managerState === 'PERMITTED') {
        findings.push({
          severity: 'warning',
          category: 'centralization',
          title: 'Manager can be changed permanently',
          detail: 'canUpdateManager is PERMITTED. The current manager can transfer control to any address at any time.',
          recommendation: 'This is valid for multi-sig rotation or planned ownership transfer. Otherwise, set to FORBIDDEN.',
          agentOnly: true
        });
      }
    }

    // 1b. What can the manager actually do? Audit each permission
    if (neutralPerms.length > 0) {
      findings.push({
        severity: 'info',
        category: 'centralization',
        title: `${neutralPerms.length} permission(s) are NEUTRAL (undecided)`,
        detail: `Neutral permissions: ${neutralPerms.join(', ')}. These can be changed to forbidden or permitted at any time by the manager.`,
        recommendation: 'Consider locking permissions you are confident about. Neutral permissions signal uncertainty to users.',
        // Redundant for humans who see the permissions tab. Agent-only.
        agentOnly: true
      });
    }

    // ========================================
    // 2. SUPPLY CONTROL & INFLATION
    // ========================================

    // 2a. canUpdateValidTokenIds — agentOnly, see permissions tab note above.
    const validTokenIdState = permissionSummary.canUpdateValidTokenIds;
    if (validTokenIdState !== 'FORBIDDEN') {
      findings.push({
        severity: 'warning',
        category: 'supply',
        title: 'Token ID creation is not locked',
        detail: `canUpdateValidTokenIds is ${validTokenIdState}. The manager can add new token IDs, which creates new supply.`,
        recommendation: 'Set canUpdateValidTokenIds to FORBIDDEN if supply should be fixed. Even with locked token-creation approvals, new token IDs create new supply ranges.',
        agentOnly: true
      });
    }

    // 2b. maxSupplyPerId invariant — only meaningful for NFT collections.
    // Fungible / credit / address-list / vault collections legitimately
    // have maxSupplyPerId == 0, so gating on the NFTs standard prevents
    // false positives for every non-NFT collection.
    const colStandards: string[] = (col.standards as string[]) || [];
    const maxSupply = invariants.maxSupplyPerId as bigint | undefined;
    if (colStandards.includes('NFTs') && (maxSupply === undefined || maxSupply === 0n)) {
      findings.push({
        severity: 'info',
        category: 'supply',
        title: 'No per-token-ID supply cap (maxSupplyPerId = 0)',
        detail: 'maxSupplyPerId is 0 or unset, meaning unlimited tokens can exist per token ID. For NFTs, this should be "1".',
        recommendation: 'Set maxSupplyPerId to "1" for NFTs.'
      });
    }

    // ========================================
    // 3. APPROVAL ANALYSIS
    // ========================================

    // 3a. canUpdateCollectionApprovals — analyzed across three flows:
    //     - mint approvals          (fromListId === 'Mint')       → supply risk if mutable
    //     - backing mint approvals  (allowBackedMinting === true) → supply risk if mutable
    //       (smart tokens don't use fromListId 'Mint'; the backing
    //       address acts as the functional mint source, so mutable
    //       backing approvals are the same class of unlimited-supply
    //       risk as a mutable Mint approval)
    //     - post-mint transfer approvals (everything else)        → transferability risk
    //
    // For each flow we ask: is the relevant subset of approvals
    // mutable? An approval is "mutable" when canUpdateCollectionApprovals
    // is PERMITTED, or it's NEUTRAL without a scoped forbidden lock
    // covering that subset.
    const approvalPermState = permissionSummary.canUpdateCollectionApprovals;
    const approvalPerms = perms.canUpdateCollectionApprovals || [];
    const hasScopedMintLock = hasScopedMintApprovalLock(approvalPerms);
    // Blanket lock: every scope field the CollectionApprovalPermission
    // proto defines (fromListId, toListId, initiatedByListId,
    // transferTimes, tokenIds, ownershipTimes, approvalId) is set to its
    // wildcard value AND permanentlyForbiddenTimes covers forever, under
    // first-match-wins ordering.
    const hasBlanketLock = approvalPermState === 'FORBIDDEN' || hasCollectionApprovalBlanketLock(approvalPerms);
    // Backing lock: BOTH fromListId: backingAddress (deposits) and
    // toListId: backingAddress (withdrawals) — or 'All' — must be
    // permanently forbidden across all remaining scope dimensions under
    // first-match-wins. A Mint-scoped lock does not cover backing approvals.
    const hasBackingLock = backingAddress
      ? hasScopedAddressApprovalLock(approvalPerms, 'from', backingAddress) &&
        hasScopedAddressApprovalLock(approvalPerms, 'to', backingAddress)
      : hasBlanketLock;

    // Mutability is decided per flow by the lock that covers it, not by
    // the aggregate permission state: a single Mint-scoped lock makes the
    // Mint flow immutable while backing and transfer approvals stay
    // editable, and a transfer-scoped lock leaves Mint editable.
    const mintMutable = !hasScopedMintLock;
    const backingMutable = !hasBackingLock;
    const transferMutable = !hasBlanketLock;

    let hasMintApproval = false;
    let hasBackingApproval2 = false;
    let hasNonMintApproval = false;
    let hasBackingApproval = false;
    let hasUnbackingApproval = false;
    let hasTransferApprovalNonBacking = false;
    for (let i = 0; i < approvals.length; i++) {
      const a = approvals[i];
      const crit = a.approvalCriteria as Record<string, unknown> | undefined;
      const backed = !!crit?.allowBackedMinting;
      if (a.fromListId === 'Mint') {
        hasMintApproval = true;
      } else if (!backed) {
        hasNonMintApproval = true;
        hasTransferApprovalNonBacking = true;
      }
      if (a.fromListId === '!Mint') {
        hasTransferApprovalNonBacking = true;
      }
      if (backed) {
        hasBackingApproval2 = true;
        if (backingAddress) {
          if (a.fromListId === backingAddress && a.toListId !== backingAddress) hasBackingApproval = true;
          if (a.toListId === backingAddress && a.fromListId !== backingAddress) hasUnbackingApproval = true;
        }
      }
    }

    if (mintMutable && hasMintApproval) {
      findings.push({
        severity: 'critical',
        category: 'supply',
        title: 'Mint approvals can be modified — UNLIMITED SUPPLY RISK',
        detail: `canUpdateCollectionApprovals is ${approvalPermState} and the collection has token-creation (Mint) approvals. The manager can add new creation approvals, change creation limits, or remove restrictions at any time. This effectively means unlimited supply.`,
        recommendation:
          'Lock canUpdateCollectionApprovals for mint-related approvals (fromListId: "Mint"). Use scoped approval permissions to lock mint while allowing transfer approval updates if needed.'
      });
    }

    if (backingMutable && hasBackingApproval2) {
      findings.push({
        severity: 'critical',
        category: 'supply',
        title: 'Backing approvals can be modified — UNLIMITED SUPPLY RISK',
        detail: `canUpdateCollectionApprovals is ${approvalPermState} and the collection uses IBC backing to create tokens (allowBackedMinting = true). The manager can modify the 1:1 backing conversion, add new backing paths, or change limits at any time, which effectively means unlimited supply risk even though this is not a traditional "Mint" approval.`,
        recommendation:
          'Lock canUpdateCollectionApprovals for the backing address scope. Use scoped approval permissions to fix the backing configuration at creation and block future modifications.'
      });
    }

    if (transferMutable && hasNonMintApproval) {
      findings.push({
        severity: 'critical',
        category: 'transferability',
        title: 'Post-mint transfer approvals can be modified',
        detail: `canUpdateCollectionApprovals is ${approvalPermState} and the collection has post-mint transfer approvals. The manager can add, remove, or modify transfer rules at any time. Holders cannot rely on the current transfer rules being stable.`,
        recommendation:
          'Permanently lock canUpdateCollectionApprovals if transfer rules should be fixed. For compliance tokens that need ongoing manager control, this may need to stay neutral or permitted — in that case, document the trust assumption.'
      });
    }

    // 3b. Analyze each approval
    for (const approval of approvals) {
      const fromId = approval.fromListId || '';
      const toId = approval.toListId || '';
      const initiatedBy = approval.initiatedByListId || '';
      const criteria = (approval.approvalCriteria || {}) as Record<string, unknown>;
      const approvalId = approval.approvalId || 'unnamed';

      // --- Mint approval checks ---
      if (fromId === 'Mint') {
        // "Mint approval missing overridesFromOutgoingApprovals" moved to
        // review-ux/approvals.ts (review.ux.mint_approval_missing_override).

        // Check for unlimited mint (no amount limits and no transfer limits)
        const amounts = criteria.approvalAmounts as Record<string, unknown> | undefined;
        const transfers = criteria.maxNumTransfers as Record<string, unknown> | undefined;
        const predetermined = criteria.predeterminedBalances as Record<string, unknown> | undefined;

        const hasAmountLimit =
          amounts &&
          ((amounts.overallApprovalAmount && amounts.overallApprovalAmount !== 0n) ||
            (amounts.perInitiatedByAddressApprovalAmount && amounts.perInitiatedByAddressApprovalAmount !== 0n));
        const hasTransferLimit =
          transfers &&
          ((transfers.overallMaxNumTransfers && transfers.overallMaxNumTransfers !== 0n) ||
            (transfers.perInitiatedByAddressMaxNumTransfers && transfers.perInitiatedByAddressMaxNumTransfers !== 0n));
        const hasPredetermined =
          predetermined &&
          ((predetermined.incrementedBalances && Object.keys(predetermined.incrementedBalances as object).length > 0) ||
            (predetermined.manualBalances && (predetermined.manualBalances as unknown[]).length > 0));

        if (!hasAmountLimit && !hasTransferLimit && !hasPredetermined) {
          // Canonical Address List membership collections intentionally allow
          // the designated manager (explicit non-Mint whitelist initiatedByListId)
          // to add an unbounded number of members (token ID 1) over the life of
          // the list. Downgrade to warning with an explicit trust assumption ONLY
          // when the collection's sole declared standard is "Address List" and
          // the mint approval matches that restricted single-token shape; all
          // other collections stay critical.
          const isSoleAddressListStandard =
            colStandards.length === 1 && colStandards[0] === 'Address List';
          const isSingleTokenOne =
            Array.isArray(approval.tokenIds) &&
            approval.tokenIds.length === 1 &&
            approval.tokenIds[0]?.start === 1n &&
            approval.tokenIds[0]?.end === 1n;
          const isCanonicalAddressListAdd =
            isSoleAddressListStandard &&
            toId === 'All' &&
            isExplicitNonMintWhitelist(initiatedBy) &&
            isSingleTokenOne;

          if (isCanonicalAddressListAdd) {
            findings.push({
              severity: 'warning',
              category: 'supply',
              title: `Mint approval "${approvalId}" has no supply limits`,
              detail: `This Address List membership approval has no supply cap so the designated manager (${initiatedBy}) can add an unbounded number of addresses over time. Trust assumption: list consumers trust ${initiatedBy} to curate membership.`,
              recommendation: `Verify that initiatedByListId ("${initiatedBy}") is the intended Address List manager and document this trust assumption for list consumers.`
            });
          } else {
            findings.push({
              severity: 'critical',
              category: 'supply',
              title: `Mint approval "${approvalId}" has no supply limits`,
              detail: 'This token-creation approval has no overallApprovalAmount, no maxNumTransfers, and no predeterminedBalances. Anyone matching the approval can create unlimited new tokens.',
              recommendation:
                'Add approvalAmounts.overallApprovalAmount to cap total supply, or maxNumTransfers.overallMaxNumTransfers to cap the creation count, or use predeterminedBalances for sequential allocation.'
            });
          }
        }

        // "Public mint" info finding removed — approvals are commonly
        // gated via claim plugins, merkle challenges, dynamic stores, or
        // out-of-band allowlists, and flagging All+All as noteworthy
        // produced noise on every template that uses public mints.
      }

      // --- Backing address checks ---
      if (criteria.allowBackedMinting) {
        if (criteria.overridesFromOutgoingApprovals) {
          findings.push({
            severity: 'warning',
            category: 'approval-bug',
            title: `Backing approval "${approvalId}" has overridesFromOutgoingApprovals`,
            detail: 'Smart token backing/unbacking approvals should NOT set overridesFromOutgoingApprovals: true. The backing address is a special system address.',
            recommendation: 'Remove overridesFromOutgoingApprovals from backing/unbacking approval criteria.'
          });
        }
        if (!criteria.mustPrioritize) {
          findings.push({
            severity: 'critical',
            category: 'approval-bug',
            title: `Backing approval "${approvalId}" missing mustPrioritize`,
            detail: 'Smart token backing/unbacking approvals MUST have mustPrioritize: true. Without this, the approval cannot be matched by transfers.',
            recommendation: 'Add mustPrioritize: true to approvalCriteria.'
          });
        }

        // Exact backing address guardrail
        const backingAddr = backingAddress;

        if (backingAddr) {
          const fromIsExact = fromId === backingAddr;
          const toIsExact = toId === backingAddr;

          if (fromIsExact && toIsExact) {
            findings.push({
              severity: 'critical',
              category: 'approval-bug',
              title: `Backing approval "${approvalId}" has BOTH sides set to the backing address`,
              detail: `Both fromListId ("${fromId}") and toListId ("${toId}") are the backing address. The chain requires exactly one side to be the backing address (isExactlyAddress). Broad lists ("All", multi-address, inverted) do NOT satisfy this rule — and having both sides set is also rejected.`,
              recommendation:
                'For a deposit (backing) approval set fromListId to the backing address and toListId to the recipient list (e.g. "!Mint:backingAddress"). For a withdrawal (unbacking) approval set toListId to the backing address and fromListId to the sender list.'
            });
          } else if (!fromIsExact && !toIsExact) {
            findings.push({
              severity: 'critical',
              category: 'approval-bug',
              title: `Backing approval "${approvalId}" has NEITHER side set to the backing address exactly`,
              detail: `fromListId is "${fromId}" and toListId is "${toId}". Neither is the bare backing address string ("${backingAddr}"). The chain enforces that exactly one of fromListId or toListId must equal the backing address exactly — broad lists such as "All", inverted lists, or compound lists do NOT satisfy this rule and the chain will reject the approval.`,
              recommendation:
                'Set exactly one side to the bare backing address string. For a deposit approval use fromListId: "<backingAddr>". For a withdrawal approval use toListId: "<backingAddr>".'
            });
          }
        }
      }

      // --- Wrapper address checks (allowSpecialWrapping) ---
      if (criteria.allowSpecialWrapping) {
        if (criteria.overridesFromOutgoingApprovals) {
          findings.push({
            severity: 'warning',
            category: 'approval-bug',
            title: `Wrapping approval "${approvalId}" has overridesFromOutgoingApprovals`,
            detail: 'Smart token wrapping/unwrapping approvals should NOT set overridesFromOutgoingApprovals: true. The wrapper address is a special system address.',
            recommendation: 'Remove overridesFromOutgoingApprovals from wrapping/unwrapping approval criteria.'
          });
        }
        if (!criteria.mustPrioritize) {
          findings.push({
            severity: 'critical',
            category: 'approval-bug',
            title: `Wrapping approval "${approvalId}" missing mustPrioritize`,
            detail: 'Smart token wrapping/unwrapping approvals MUST have mustPrioritize: true. Without this, the approval cannot be matched by transfers.',
            recommendation: 'Add mustPrioritize: true to approvalCriteria.'
          });
        }

        // Check that the collection actually has cosmosCoinWrapperPaths
        const wrapperPaths = col.cosmosCoinWrapperPathsToAdd as { address?: string }[] | undefined;
        if (!wrapperPaths || wrapperPaths.length === 0) {
          findings.push({
            severity: 'warning',
            category: 'approval-bug',
            title: `Wrapping approval "${approvalId}" but collection has no cosmosCoinWrapperPaths`,
            detail: 'allowSpecialWrapping: true is set but the collection has no cosmosCoinWrapperPathsToAdd. The wrapping approval has no wrapper path to target.',
            recommendation: 'Add a cosmosCoinWrapperPathsToAdd entry, or remove allowSpecialWrapping if wrapping is not intended.'
          });
        }
      }

      // --- Dangerous sender/recipient combos ---
      if (fromId === 'Mint' && toId === 'Mint') {
        findings.push({
          severity: 'critical',
          category: 'approval-bug',
          title: `Approval "${approvalId}" sends from Mint TO Mint`,
          detail: 'Mint -> Mint is a no-op. Tokens minted to the Mint address are effectively burned immediately.',
          recommendation: 'Change toListId to "All" or a specific recipient address.'
        });
      }

      // Transfers TO Mint (non-backing context)
      if (toId === 'Mint' && !criteria.allowBackedMinting) {
        findings.push({
          severity: 'warning',
          category: 'approval-design',
          title: `Approval "${approvalId}" allows transfers TO Mint address`,
          detail: 'Sending tokens to the Mint address effectively burns them. This may be intentional (burn mechanism) or a mistake.',
          recommendation: 'If this is a burn approval, document it. Otherwise, change toListId.'
        });
      }

      // "Approval allows FORCEFUL transfers" moved to review-ux/approvals.ts
      // (review.ux.forceful_transfers_allowed + review.ux.forceful_override_mismatch).

      // "Directed transfer channel" info finding removed — self-explanatory
      // from the approval definition itself and produced noise on every
      // smart-token backing/unbacking pair.
    }

    // 3c. Check for backing approval completeness (smart tokens need BOTH)
    const standards = col.standards || [];
    const isSmartToken = standards.some((s) => s.toLowerCase().includes('smart token'));

    if (isSmartToken || invariants.cosmosCoinBackedPath) {
      if (!hasBackingApproval) {
        findings.push({
          severity: 'critical',
          category: 'smart-token',
          title: 'Missing backing approval (deposit)',
          detail: 'Smart token has cosmosCoinBackedPath but no backing approval (from backingAddress to users with allowBackedMinting: true).',
          recommendation: 'Add a backing approval with fromListId: backingAddress, toListId: !backingAddress, allowBackedMinting: true, mustPrioritize: true.'
        });
      }
      if (!hasUnbackingApproval) {
        findings.push({
          severity: 'critical',
          category: 'smart-token',
          title: 'Missing unbacking approval (withdrawal)',
          detail: 'Smart token has cosmosCoinBackedPath but no unbacking approval (from users to backingAddress with allowBackedMinting: true).',
          recommendation:
            'Add an unbacking approval with fromListId: !Mint:backingAddress, toListId: backingAddress, allowBackedMinting: true, mustPrioritize: true.'
        });
      }
    }

    // ========================================
    // 4. TRANSFERABILITY ANALYSIS
    // ========================================

    // "Soulbound" = no way for tokens to leave their initial minter. Any of
    // the following counts as a transfer path:
    //   - A classic !Mint post-mint transfer approval
    //   - Any non-mint approval that isn't backed minting (free P2P)
    //   - Backed minting approvals (backing/unbacking) — these let users
    //     deposit/withdraw from the backing address, which is a real
    //     transfer path out of the soulbound interpretation
    const hasTransferApproval = hasTransferApprovalNonBacking || hasBackingApproval || hasUnbackingApproval;

    if (!hasTransferApproval && approvals.length > 0) {
      findings.push({
        severity: 'info',
        category: 'transferability',
        title: 'Tokens are non-transferable / soulbound',
        detail: 'The collection has no approval allowing tokens to move between non-Mint addresses. Tokens cannot leave their initial holder once they are in circulation.',
        recommendation: 'If non-transferable tokens are intentional, this is correct. Otherwise add a free-transfer approval (fromListId: "!Mint") so holders can move tokens to other addresses.'
      });
    }

    // "noForcefulPostMintTransfers not set" and "amount scaling with
    // approver-funded payments" moved to review-ux/approvals.ts
    // (review.ux.forceful_transfers_allowed + review.ux.amount_scaling_with_approver_funds).

    // ========================================
    // 5. INVARIANTS ANALYSIS
    // ========================================

    if (invariants.cosmosCoinBackedPath) {
      // Tolerate both shapes: create Msgs use aliasPathsToAdd, frontend
      // collection store uses aliasPaths. Either one counts.
      const aliasPaths = (col as any).aliasPaths || col.aliasPathsToAdd || [];
      if (aliasPaths.length === 0) {
        findings.push({
          severity: 'info',
          category: 'smart-token',
          title: 'Smart token has no alias paths',
          detail: 'The token has IBC backing but no alias paths for liquidity pool trading.',
          recommendation: 'Add an alias path if you want the token to be swappable on liquidity pools.'
        });
      }
    }

    // ========================================
    // 6. METADATA & STANDARDS CHECKS
    // ========================================

    // Collection metadata URI presence — three valid configurations:
    //   1. `uri` is a real (or `ipfs://METADATA_*` placeholder) URI.
    //   2. The frontend WithDetails shape is present (nested
    //      metadata.metadata with inline name/image/description) and
    //      the auto-apply flow will hoist it to a real URI on submit.
    //   3. `customData` carries inline JSON metadata (the indexer
    //      resolves it stateless via parseInlineCustomData).
    // Only emit the info finding when none of these apply.
    const collectionMeta: any = col.collectionMetadata;
    const collectionUri: string = collectionMeta?.uri || '';
    const collectionCustomData: string = typeof collectionMeta?.customData === 'string' ? collectionMeta.customData : '';
    const collectionInline = collectionMeta?.metadata;
    const hasInlineContent = !!(collectionInline && (collectionInline.name || collectionInline.image || collectionInline.description));
    const isInternalPlaceholder = /^ipfs:\/\/METADATA_[A-Z]/.test(collectionUri);
    const hasInlineCustomData = !!parseInlineCustomData(collectionCustomData);
    if (!hasInlineContent && !isInternalPlaceholder && collectionUri === '' && !hasInlineCustomData) {
      findings.push({
        severity: 'info',
        category: 'metadata',
        title: 'Collection metadata URI is not set',
        detail:
          'collectionMetadata.uri is empty and collectionMetadata.customData does not carry inline JSON metadata. Set the URI to an uploaded IPFS URI, populate inline metadata for the auto-apply flow, or stash inline JSON metadata directly in customData (zero-config alternative to IPFS hosting).',
        recommendation:
          'Pick one: (a) set collectionMetadata.uri to an uploaded IPFS URI, (b) populate collectionMetadata.metadata with name/image/description for the auto-apply flow, or (c) write {"name":"...","image":"...","description":"..."} JSON into collectionMetadata.customData.'
      });
    }

    // Token metadata
    if (col.tokenMetadata) {
      for (const tm of col.tokenMetadata) {
        if (!tm.tokenIds || tm.tokenIds.length === 0) {
          findings.push({
            severity: 'critical',
            category: 'metadata',
            title: 'Token metadata entry missing tokenIds',
            detail: 'Each tokenMetadata entry MUST include a tokenIds array specifying which tokens it applies to.',
            recommendation: 'Add tokenIds: [{ start: "1", end: "N" }] to each tokenMetadata entry.'
          });
        }
      }
    }

    // Approval metadata is typically text-only (name + description).
    // Images on approvals are supported but uncommon — most approval
    // surfaces in the UI render text only. When inline customData
    // carries an image we can detect it; flag as a low-priority
    // suggestion, not a violation.
    for (const appr of approvals) {
      const apprUri: string = appr.uri || '';
      const apprCustomData: string = typeof appr.customData === 'string' ? appr.customData : '';
      if (apprUri === '' && apprCustomData !== '') {
        const inline = parseInlineCustomData(apprCustomData);
        if (inline && inline.image && inline.image !== '') {
          findings.push({
            severity: 'info',
            category: 'metadata',
            title: `Approval "${appr.approvalId}" inline customData carries an image`,
            detail: 'Approval metadata is typically text-only (name + description). Images on approvals are supported but most surfaces render text only.',
            recommendation: 'Consider omitting the image field unless you have a UI surface that renders it.'
          });
        }
      }
    }

    // Standards consistency ("NFT standard but maxSupplyPerId is not 1",
    // "Fungible token with multiple token IDs") moved to review-ux/skills.ts
    // (review.ux.nft_no_supply_cap, review.ux.fungible_multiple_token_ids).

    // ========================================
    // 7. SERIALIZATION CHECKS
    // ========================================

    const pathParts: Array<string | number> = [];
    function checkNumericStrings(obj: unknown): void {
      if (obj === null || obj === undefined) return;
      if (typeof obj === 'number') {
        const path = formatAuditPath(pathParts);
        findings.push({
          severity: 'critical',
          category: 'serialization',
          title: `Numeric value found at ${path}`,
          detail: `Value ${obj} at ${path} is a JavaScript number. BitBadges requires ALL numeric values as strings.`,
          recommendation: `Change to "${obj}" (string) instead of ${obj} (number).`
        });
        return;
      }
      if (typeof obj !== 'object') return;
      if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) {
          const item = obj[i];
          if (item !== null && item !== undefined && (typeof item === 'object' || typeof item === 'number')) {
            pathParts.push(i);
            checkNumericStrings(item);
            pathParts.pop();
          }
        }
        return;
      }
      const rec = obj as Record<string, unknown>;
      for (const key in rec) {
        if (!Object.prototype.hasOwnProperty.call(rec, key)) continue;
        // Skip off-chain plugin config -- numbers are valid there
        if (key === 'claimConfig' || key === 'plugins' || key === 'publicParams' || key === 'privateParams') continue;
        const val = rec[key];
        if (val === null || val === undefined) continue;
        const t = typeof val;
        if (t === 'number') {
          if (NUMERIC_STRING_KEYS.has(key)) {
            const path = formatAuditPath(pathParts);
            findings.push({
              severity: 'critical',
              category: 'serialization',
              title: `Numeric value for "${key}" at ${path}.${key}`,
              detail: `Value ${val} must be a string "${val}". BitBadges uses string-encoded uint64 everywhere.`,
              recommendation: `Change ${key}: ${val} to ${key}: "${val}".`
            });
          }
          pathParts.push(key);
          checkNumericStrings(val);
          pathParts.pop();
        } else if (t === 'object') {
          pathParts.push(key);
          checkNumericStrings(val);
          pathParts.pop();
        }
      }
    }
    checkNumericStrings(col);

    // ========================================
    // 8. CONTEXT-SPECIFIC CHECKS
    // ========================================

    if (context.includes('nft') || context.includes('art') || context.includes('pfp') || standards.includes('NFTs')) {
      if (permissionSummary.canUpdateTokenMetadata === 'PERMITTED') {
        findings.push({
          severity: 'warning',
          category: 'context',
          title: 'NFT token metadata is updatable',
          detail: 'For art/PFP NFTs, token metadata should typically be frozen so artwork cannot be changed after mint.',
          recommendation: 'Set canUpdateTokenMetadata to FORBIDDEN for art/PFP collections.'
        });
      }
    }

    if (context.includes('stablecoin') || context.includes('vault') || context.includes('wrapped') || isSmartToken) {
      if (!invariants.cosmosCoinBackedPath) {
        findings.push({
          severity: 'warning',
          category: 'context',
          title: 'Stablecoin/vault without IBC backing path',
          detail: 'This appears to be a stablecoin or vault but has no cosmosCoinBackedPath invariant.',
          recommendation: 'Set invariants.cosmosCoinBackedPath with the correct IBC denom and conversion.'
        });
      }
    }

    if (context.includes('subscription') || standards.includes('Subscriptions')) {
      if (approvalPermState === 'FORBIDDEN' || hasScopedMintLock) {
        findings.push({
          severity: 'info',
          category: 'context',
          title: 'Subscription with frozen approvals',
          detail: 'Subscription approval terms are permanently frozen. The manager cannot change the price or duration.',
          recommendation: 'Keep these terms frozen to preserve subscriber guarantees. Changed pricing requires a new offering and fresh consent.'
        });
      }
    }

    // ========================================
    // 9. DEFAULT BALANCES CHECKS
    // ========================================
    const defaultBalances = col.defaultBalances as Record<string, unknown> | undefined;
    if (defaultBalances) {
      if (!defaultBalances.autoApproveAllIncomingTransfers) {
        if (hasMintApproval) {
          findings.push({
            severity: 'critical',
            category: 'approval-bug',
            title: 'Recipients cannot receive newly created tokens',
            detail: 'defaultBalances.autoApproveAllIncomingTransfers is not true, but the collection has token creation approvals (fromListId: "Mint"). Recipients will not be able to receive the tokens unless they first configure incoming approvals themselves.',
            recommendation: 'Set defaultBalances.autoApproveAllIncomingTransfers: true.'
          });
        }
      }
    }
    // "autoApproveAllIncomingTransfers missing on mint collections
    // without defaultBalances set" moved to review-ux/approvals.ts
    // (review.ux.auto_approve_disabled_on_mintable).

    // ========================================
    // BUILD SUMMARY
    // ========================================

    let critical = 0;
    let warning = 0;
    let info = 0;
    for (let i = 0; i < findings.length; i++) {
      const sev = findings[i].severity;
      if (sev === 'critical') critical++;
      else if (sev === 'warning') warning++;
      else info++;
    }

    let verdict: string;
    if (critical > 0) {
      verdict = `CRITICAL: ${critical} critical issue(s) found. DO NOT deploy without fixing these.`;
    } else if (warning > 0) {
      verdict = `WARNING: ${warning} warning(s) found. Review before deploying.`;
    } else {
      verdict = 'PASS: No critical or warning issues found.';
    }

    // Approval summary
    const approvalSummary = approvals.map((a) => {
      const crit = (a.approvalCriteria || {}) as Record<string, unknown>;
      const flags: string[] = [];
      if (crit.allowBackedMinting) flags.push('IBC-backed');
      if (crit.mustPrioritize) flags.push('must-prioritize');
      if (crit.overridesFromOutgoingApprovals) flags.push('overrides-outgoing');
      if (crit.coinTransfers) flags.push('payment-required');
      if (crit.mustOwnTokens) flags.push('ownership-gated');
      if (crit.merkleChallenges) flags.push('merkle-gated');
      if (crit.predeterminedBalances) flags.push('predetermined');
      const hasBoundVoting =
        Array.isArray(crit.votingChallenges) &&
        (crit.votingChallenges as Array<Record<string, unknown>>).some((c) => c?.bindTransferPayload === true);
      const hasBoundEthSig =
        Array.isArray(crit.ethSignatureChallenges) &&
        (crit.ethSignatureChallenges as Array<Record<string, unknown>>).some((c) => c?.bindTransferPayload === true);
      if (hasBoundVoting || hasBoundEthSig) flags.push('payload-bound');
      const flagStr = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
      return `${a.approvalId}: ${a.fromListId} -> ${a.toListId} (by ${a.initiatedByListId})${flagStr}`;
    });

    return {
      success: true,
      findings: findings.sort((a, b) => AUDIT_SEVERITY_ORDER[a.severity] - AUDIT_SEVERITY_ORDER[b.severity]),
      summary: { critical, warning, info, verdict },
      permissionSummary,
      approvalSummary
    };
  } catch (error) {
    return {
      success: false,
      findings: [],
      summary: { critical: 0, warning: 0, info: 0, verdict: 'ERROR' },
      permissionSummary: {},
      approvalSummary: [],
      error: `Audit failed: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}
