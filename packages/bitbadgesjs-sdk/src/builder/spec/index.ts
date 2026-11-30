/**
 * Declarative `BitBadgesSpec v1` Policy IR, Deterministic Compiler, Decompiler,
 * Permission-Aware Minimal-Diff Update Compiler, and Structured Simulation Diff Analyzer.
 *
 * Built directly on canonical `bitbadgesjs` builders (`buildMsg`, `defaultBalances`,
 * `buildAliasPath`, `generateAliasAddressForIBCBackedDenom`), standard compliance
 * verification (`verifyStandardsCompliance`), audit (`auditCollection`), and
 * simulation event parsing (`parseSimulationEvents`, `calculateNetChanges`).
 */

import { convertToBitBadgesAddress, isAddressValid } from '../../address-converter/converter.js';
import { MAINNET_COINS_REGISTRY } from '../../common/constants.js';
import { generateAliasAddressForIBCBackedDenom } from '../../core/aliases.js';
import { auditCollection } from '../../core/audit.js';
import {
  BURN_ADDRESS as CANONICAL_BURN_ADDRESS,
  FOREVER,
  approvalMetadata,
  buildAliasPath,
  buildMsg,
  defaultBalances,
  zeroAmounts,
  zeroMaxTransfers
} from '../../core/builders/shared.js';
import {
  calculateNetChanges,
  parseSimulationEvents,
  type SimulationEvent,
  type TxMessageInfo
} from '../../core/simulation.js';
import { parseInlineCustomData } from '../../api-indexer/metadata/inlineCustomData.js';
import { verifyStandardsCompliance, type StandardViolation } from '../../api-indexer/verify-standards.js';

export const SPEC_VERSION = 1;
export const FOREVER_END = '18446744073709551615';
export const SOLANA_MAX_MEMO_BYTES = 128;
export const SOLANA_MAX_RECORD_CEILING = 350;
export const DAY_MS = 86_400_000;
export const BURN_ADDRESS = CANONICAL_BURN_ADDRESS;

export type TargetLedger = 'cosmos' | 'solana';
export type TokenKind =
  | 'fungible'
  | 'nft'
  | 'subscription'
  | 'smart_token'
  | 'address_list'
  | 'agent_wallet';

const SUPPORTED_TOKEN_KINDS: ReadonlySet<string> = new Set<TokenKind>([
  'fungible',
  'nft',
  'subscription',
  'smart_token',
  'address_list',
  'agent_wallet'
]);

const CANONICAL_BUILDER_HINTS: Record<string, string> = {
  bounty: 'Use canonical `buildBounty` (`build_bounty` tool / `bb build bounty`).',
  crowdfund: 'Use canonical `buildCrowdfund` (`build_crowdfund` tool / `bb build crowdfund`).',
  auction: 'Use canonical `buildAuction` (`build_auction` tool / `bb build auction`).',
  payment: 'Use canonical `buildPaymentRequestV2` (`build_payment_request_v2` tool / `bb build payment-request`).',
  credit: 'Use canonical `buildSpendableCredit` or `buildCreditToken` (`build_spendable_credit` / `build_credit_token`).'
};

export type MutabilityPolicy = 'frozen' | 'manager_controlled' | 'locked_approvals';

export type TransferPolicy =
  | { mode: 'free' }
  | { mode: 'non_transferable' }
  | { mode: 'manager_only' }
  | { mode: 'royalty'; bps: number; recipient: string }
  | { mode: 'allowlist_only'; recipients: string[]; dailyCap?: string; perTxCap?: string };

export interface PriceSpec {
  amount: string;
  denom: string;
  recipient?: string;
}

export interface MintingSpec {
  who?: 'public' | 'manager';
  maxSupply?: string;
  maxPerAddress?: string;
  price?: PriceSpec;
  durationMs?: number;
  recurringPeriodMs?: number;
  merkleRoot?: string;
  dynamicStoreId?: string;
  memo?: string;
}

export interface BackingSpec {
  denom: string;
  amountPerToken: string;
  dailyWithdrawLimit?: string;
  require2faCollectionId?: string;
}

export interface VotingVetoSpec {
  proposalId: string;
  voters: string[];
  quorumThreshold: string;
  delayAfterQuorumMs?: number;
}

export interface BitBadgesSpec {
  version?: 1;
  ledger?: TargetLedger;
  kind: TokenKind;
  creator: string;
  name: string;
  description?: string;
  image?: string;
  /** Optional explicit hosted collection metadata URI (e.g. ipfs://... or https://...). */
  collectionMetadataUri?: string;
  tokenCount?: number;
  minting?: MintingSpec;
  transferPolicy?: TransferPolicy;
  mutability?: MutabilityPolicy;
  backing?: BackingSpec;
  votingVeto?: VotingVetoSpec;
  extraStandards?: string[];
  customData?: string;
  unmapped?: Record<string, unknown>;
}

export interface SpecDiagnostic {
  code: string;
  severity: 'error' | 'warning';
  fieldPath: string;
  message: string;
  fixHint: string;
}

export interface CompiledSpec {
  specVersion: number;
  ledger: TargetLedger;
  transaction: Record<string, unknown>;
  collection: Record<string, unknown>;
  metadataPreview: {
    name: string;
    description: string;
    image: string;
  };
  sourceMap: Record<string, string>;
  standards: string[];
  warnings: SpecDiagnostic[];
}

export interface DecompiledSpec {
  spec: BitBadgesSpec;
  lossless: boolean;
  notes: string[];
}

export interface CompiledDiff {
  collectionId: string;
  changedFields: string[];
  messages: Record<string, unknown>[];
  transaction: { messages: Record<string, unknown>[] };
  warnings: SpecDiagnostic[];
}

export interface VerifiedStandardsReport {
  claimedStandards: string[];
  verifiedStandards: string[];
  failedStandards: Array<{ standard: string; reasons: string[] }>;
  allClaimedVerified: boolean;
}

export interface SimulationStateDiff {
  ledger: TargetLedger;
  messageTypes: string[];
  balanceDeltas: Array<{ address: string; asset: string; delta: string; direction: string }>;
  approvalsAdded: Array<{ approvalId: string; fromListId: string; toListId: string; summary: string }>;
  approvalsModified: Array<{ approvalId: string; fromListId: string; toListId: string; summary: string }>;
  approvalsRemoved: string[];
  permissionsFrozen: string[];
  stillMutableRisks: Array<{ severity: string; code: string; message: string }>;
  escrowDeltas: Array<{ address: string; asset: string; delta: string; direction: string }>;
  gasUsed?: number;
  verifiedStandards?: VerifiedStandardsReport;
  coverageBoundaries: string[];
}

export interface CompileSpecOptions {
  /** Opt-in flag to allow experimental `ledger: 'solana'` compilation (default: `false` unless `BITBADGES_EXPERIMENTAL_SOLANA=1`). */
  experimentalSolana?: boolean;
}

/**
 * Strict JSON Schema for `BitBadgesSpec v1` (matching Rust `bitbadges_spec_json_schema()`).
 */
export const BITBADGES_SPEC_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'BitBadgesSpecV1',
  type: 'object',
  required: ['kind', 'creator', 'name'],
  additionalProperties: false,
  properties: {
    version: { type: 'integer', const: 1, default: 1 },
    ledger: {
      type: 'string',
      enum: ['cosmos', 'solana'],
      default: 'cosmos',
      description:
        "Target ledger ('cosmos' default; 'solana' is experimental and disabled unless BITBADGES_EXPERIMENTAL_SOLANA=1)"
    },
    kind: {
      type: 'string',
      enum: ['fungible', 'nft', 'subscription', 'smart_token', 'address_list', 'agent_wallet']
    },
    creator: { type: 'string', minLength: 1, description: 'bb1..., 0x..., or Solana pubkey' },
    name: { type: 'string', minLength: 1 },
    description: { type: 'string' },
    image: { type: 'string' },
    collectionMetadataUri: { type: 'string' },
    tokenCount: { type: 'integer', minimum: 1 },
    mutability: {
      type: 'string',
      enum: ['frozen', 'manager_controlled', 'locked_approvals'],
      default: 'frozen'
    },
    minting: {
      type: 'object',
      properties: {
        who: { type: 'string', enum: ['public', 'manager'], default: 'public' },
        maxSupply: { type: 'string', pattern: '^[0-9]+$' },
        maxPerAddress: { type: 'string', pattern: '^[0-9]+$' },
        durationMs: { type: 'integer', minimum: 1 },
        recurringPeriodMs: { type: 'integer', minimum: 1 },
        merkleRoot: { type: 'string' },
        dynamicStoreId: { type: 'string', pattern: '^[0-9]+$' },
        memo: { type: 'string' },
        price: {
          type: 'object',
          required: ['amount', 'denom'],
          properties: {
            amount: { type: 'string', pattern: '^[0-9]+$' },
            denom: { type: 'string', minLength: 1 },
            recipient: { type: 'string' }
          }
        }
      }
    },
    transferPolicy: {
      type: 'object',
      required: ['mode'],
      properties: {
        mode: {
          type: 'string',
          enum: ['free', 'non_transferable', 'manager_only', 'royalty', 'allowlist_only']
        },
        bps: { type: 'integer', minimum: 1, maximum: 10000 },
        recipient: { type: 'string' },
        recipients: { type: 'array', items: { type: 'string' } },
        dailyCap: { type: 'string', pattern: '^[0-9]+$' },
        perTxCap: { type: 'string', pattern: '^[0-9]+$' }
      }
    },
    backing: {
      type: 'object',
      required: ['denom', 'amountPerToken'],
      properties: {
        denom: { type: 'string', minLength: 1 },
        amountPerToken: { type: 'string', pattern: '^[0-9]+$' },
        dailyWithdrawLimit: { type: 'string', pattern: '^[0-9]+$' },
        require2faCollectionId: { type: 'string', pattern: '^[0-9]+$' }
      }
    },
    votingVeto: {
      type: 'object',
      required: ['proposalId', 'voters', 'quorumThreshold'],
      properties: {
        proposalId: { type: 'string', minLength: 1 },
        voters: { type: 'array', items: { type: 'string' }, minItems: 1 },
        quorumThreshold: { type: 'string', pattern: '^[0-9]+$' },
        delayAfterQuorumMs: { type: 'integer', minimum: 0 }
      }
    },
    extraStandards: { type: 'array', items: { type: 'string' } },
    customData: { type: 'string' },
    unmapped: {}
  }
});

const isPositiveUint = (s?: string): boolean => Boolean(typeof s === 'string' && /^[0-9]+$/.test(s) && /[1-9]/.test(s));
const isValidSolanaPubkey = (s: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const foreverRange = () => FOREVER.map((r) => ({ ...r }));

function safeBigInt(raw: unknown): bigint | null {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw === 'string' && /^-?[0-9]+$/.test(raw.trim())) {
    try {
      return BigInt(raw.trim());
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeAddress(addr: string, ledger: TargetLedger): string | null {
  if (typeof addr !== 'string' || !addr.trim()) return null;
  if (ledger === 'solana') return isValidSolanaPubkey(addr) ? addr : null;
  if (!isAddressValid(addr)) return null;
  try {
    return convertToBitBadgesAddress(addr);
  } catch {
    return null;
  }
}

/**
 * Derive a chain-valid alias denom + display symbol (matching `^[a-zA-Z_{}-]+$`,
 * non-reserved, and `denom !== symbol`) from a backing denom.
 */
function deriveBackingAliasIdentifiers(backingDenom: string): { denom: string; symbol: string; decimals: number } {
  const registered = MAINNET_COINS_REGISTRY[backingDenom];
  if (registered) {
    const cleanLetters = registered.symbol.replace(/[^a-zA-Z_-]/g, '') || 'TOKEN';
    const symbol = `v${cleanLetters}`;
    const denom = `u${symbol.toLowerCase()}`;
    return { denom, symbol, decimals: Math.max(1, Number(registered.decimals) || 6) };
  }

  const digitToLetter = (s: string) =>
    s.replace(/[0-9]/g, (d) => String.fromCharCode('g'.charCodeAt(0) + Number(d)));

  if (/^ibc\//i.test(backingDenom)) {
    const rawHash = backingDenom.slice(4, 12).toLowerCase();
    const tag = digitToLetter(rawHash).replace(/[^a-zA-Z_-]/g, '') || 'asset';
    return { denom: `uv_ibc_${tag}`, symbol: `vIBC_${tag.toUpperCase()}`, decimals: 6 };
  }

  const sanitized = digitToLetter(backingDenom).replace(/[^a-zA-Z_-]/g, '') || 'vault';
  const symbol = `v${sanitized.toUpperCase()}`;
  const denom = `uv_${sanitized.toLowerCase()}`;
  return { denom, symbol, decimals: 6 };
}

function buildPermissions(policy: MutabilityPolicy): Record<string, unknown> {
  const f = foreverRange();
  const permAction = (frozen: boolean) =>
    frozen ? [{ permanentlyPermittedTimes: [], permanentlyForbiddenTimes: f }] : [];
  const permApproval = (frozen: boolean) =>
    frozen
      ? [
          {
            fromListId: 'All',
            toListId: 'All',
            initiatedByListId: 'All',
            transferTimes: f,
            tokenIds: f,
            ownershipTimes: f,
            approvalId: 'All',
            permanentlyPermittedTimes: [],
            permanentlyForbiddenTimes: f
          }
        ]
      : [];
  const permTokenIds = (frozen: boolean) =>
    frozen ? [{ tokenIds: f, permanentlyPermittedTimes: [], permanentlyForbiddenTimes: f }] : [];

  if (policy === 'frozen') {
    return {
      canDeleteCollection: permAction(true),
      canArchiveCollection: permAction(true),
      canUpdateStandards: permAction(true),
      canUpdateCustomData: permAction(true),
      canUpdateManager: permAction(true),
      canUpdateCollectionMetadata: permAction(true),
      canUpdateValidTokenIds: permTokenIds(true),
      canUpdateTokenMetadata: permTokenIds(true),
      canUpdateCollectionApprovals: permApproval(true),
      canAddMoreAliasPaths: permAction(true),
      canAddMoreCosmosCoinWrapperPaths: permAction(true)
    };
  }
  if (policy === 'locked_approvals') {
    return {
      canDeleteCollection: permAction(true),
      canArchiveCollection: permAction(false),
      canUpdateStandards: permAction(true),
      canUpdateCustomData: permAction(false),
      canUpdateManager: permAction(false),
      canUpdateCollectionMetadata: permAction(false),
      canUpdateValidTokenIds: permTokenIds(true),
      canUpdateTokenMetadata: permTokenIds(false),
      canUpdateCollectionApprovals: permApproval(true),
      canAddMoreAliasPaths: permAction(true),
      canAddMoreCosmosCoinWrapperPaths: permAction(true)
    };
  }
  return {
    canDeleteCollection: permAction(true),
    canArchiveCollection: permAction(false),
    canUpdateStandards: permAction(false),
    canUpdateCustomData: permAction(false),
    canUpdateManager: permAction(false),
    canUpdateCollectionMetadata: permAction(false),
    canUpdateValidTokenIds: permTokenIds(false),
    canUpdateTokenMetadata: permTokenIds(false),
    canUpdateCollectionApprovals: permApproval(false),
    canAddMoreAliasPaths: permAction(false),
    canAddMoreCosmosCoinWrapperPaths: permAction(false)
  };
}

function completeApprovalAmounts(
  trackerId: string,
  overrides: Partial<{
    overallApprovalAmount: string;
    perToAddressApprovalAmount: string;
    perFromAddressApprovalAmount: string;
    perInitiatedByAddressApprovalAmount: string;
    resetTimeIntervals: { startTime: string; intervalLength: string };
  }>
) {
  return {
    ...zeroAmounts(trackerId),
    ...overrides,
    resetTimeIntervals: overrides.resetTimeIntervals ?? { startTime: '0', intervalLength: '0' }
  };
}

function completeMaxNumTransfers(
  trackerId: string,
  overrides: Partial<{
    overallMaxNumTransfers: string;
    perToAddressMaxNumTransfers: string;
    perFromAddressMaxNumTransfers: string;
    perInitiatedByAddressMaxNumTransfers: string;
    resetTimeIntervals: { startTime: string; intervalLength: string };
  }>
) {
  return {
    ...zeroMaxTransfers(trackerId),
    ...overrides,
    resetTimeIntervals: overrides.resetTimeIntervals ?? { startTime: '0', intervalLength: '0' }
  };
}

function completePredeterminedBalances(params: {
  startBalances: Array<{
    amount: string;
    tokenIds: Array<{ start: string; end: string }>;
    ownershipTimes: Array<{ start: string; end: string }>;
  }>;
  incrementTokenIdsBy?: string;
  incrementOwnershipTimesBy?: string;
  durationFromTimestamp?: string;
  allowOverrideTimestamp?: boolean;
  recurringOwnershipTimes?: { startTime: string; intervalLength: string; chargePeriodLength: string };
}) {
  return {
    manualBalances: [],
    incrementedBalances: {
      startBalances: params.startBalances,
      incrementTokenIdsBy: params.incrementTokenIdsBy ?? '0',
      incrementOwnershipTimesBy: params.incrementOwnershipTimesBy ?? '0',
      durationFromTimestamp: params.durationFromTimestamp ?? '0',
      allowOverrideTimestamp: params.allowOverrideTimestamp ?? false,
      recurringOwnershipTimes: params.recurringOwnershipTimes ?? {
        startTime: '0',
        intervalLength: '0',
        chargePeriodLength: '0'
      },
      allowOverrideWithAnyValidToken: false,
      allowAmountScaling: false,
      maxScalingMultiplier: '0'
    },
    orderCalculationMethod: {
      useOverallNumTransfers: true,
      usePerToAddressNumTransfers: false,
      usePerFromAddressNumTransfers: false,
      usePerInitiatedByAddressNumTransfers: false,
      useMerkleChallengeLeafIndex: false,
      challengeTrackerId: ''
    }
  };
}

function canonicalStandardsForKind(kind: TokenKind, hasBacking: boolean): string[] {
  switch (kind) {
    case 'fungible':
      return ['Fungible Tokens'];
    case 'nft':
      return ['NFTs'];
    case 'subscription':
      return ['Subscriptions'];
    case 'smart_token':
      return ['Smart Token'];
    case 'address_list':
      return ['Address List'];
    case 'agent_wallet':
      return hasBacking ? ['Vault', 'Agent Wallet'] : ['Agent Wallet'];
  }
}

/**
 * Returns `true` only when the experimental Solana feature flag is explicitly enabled
 * via `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes`. Disabled by default.
 */
export function isExperimentalSolanaEnabled(): boolean {
  const raw = typeof process !== 'undefined' ? process.env?.BITBADGES_EXPERIMENTAL_SOLANA : undefined;
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return norm === '1' || norm === 'true' || norm === 'yes';
}

export function compileSpec(
  spec: BitBadgesSpec,
  options?: CompileSpecOptions
): { ok: true; compiled: CompiledSpec } | { ok: false; diagnostics: SpecDiagnostic[] } {
  const errors: SpecDiagnostic[] = [];
  const warnings: SpecDiagnostic[] = [];

  if (!spec || typeof spec !== 'object') {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'ERR_INVALID_SPEC',
          severity: 'error',
          fieldPath: '',
          message: 'BitBadgesSpec must be a non-null object',
          fixHint: 'Provide a BitBadgesSpec v1 object with `kind`, `creator`, and `name`.'
        }
      ]
    };
  }

  const version = spec.version ?? SPEC_VERSION;
  const ledger: TargetLedger = spec.ledger ?? 'cosmos';
  const mutability: MutabilityPolicy = spec.mutability ?? 'frozen';
  const transferPolicy: TransferPolicy =
    spec.transferPolicy ?? (spec.kind === 'address_list' ? { mode: 'non_transferable' } : { mode: 'free' });
  const minting: MintingSpec = spec.minting ?? {};
  const allowSolana = options?.experimentalSolana ?? isExperimentalSolanaEnabled();

  if (ledger === 'solana' && !allowSolana) {
    errors.push({
      code: 'ERR_EXPERIMENTAL_SOLANA_DISABLED',
      severity: 'error',
      fieldPath: 'ledger',
      message: 'Experimental Solana ledger support is disabled by default',
      fixHint:
        "Use `ledger: 'cosmos'` (default), or opt in via `BITBADGES_EXPERIMENTAL_SOLANA=1` or `compileSpec(spec, { experimentalSolana: true })`."
    });
    return { ok: false, diagnostics: errors };
  }

  // Reject stub/unsupported kinds that require canonical protocol-specific builders
  const rawKind = String((spec as unknown as { kind?: unknown }).kind ?? '');
  if (!SUPPORTED_TOKEN_KINDS.has(rawKind)) {
    const builderHint =
      CANONICAL_BUILDER_HINTS[rawKind] ??
      'Use one of the supported BitBadgesSpec v1 kinds: fungible, nft, subscription, smart_token, address_list, agent_wallet.';
    errors.push({
      code: 'ERR_SPEC_KIND_REQUIRES_CANONICAL_BUILDER',
      severity: 'error',
      fieldPath: 'kind',
      message: `Spec kind '${rawKind}' requires its dedicated canonical builder and is not lowered by BitBadgesSpec v1`,
      fixHint: builderHint
    });
    return { ok: false, diagnostics: errors };
  }

  if (version !== SPEC_VERSION) {
    errors.push({
      code: 'ERR_UNSUPPORTED_SPEC_VERSION',
      severity: 'error',
      fieldPath: 'version',
      message: `Unsupported BitBadgesSpec version ${version}`,
      fixHint: `Set version to ${SPEC_VERSION}.`
    });
  }
  if (!spec.name || !spec.name.trim()) {
    errors.push({
      code: 'ERR_EMPTY_NAME',
      severity: 'error',
      fieldPath: 'name',
      message: 'Collection name cannot be empty',
      fixHint: 'Provide a non-empty `name` string.'
    });
  }
  const normalizedCreator = normalizeAddress(spec.creator, ledger);
  if (!normalizedCreator) {
    errors.push({
      code: 'ERR_INVALID_CREATOR_ADDRESS',
      severity: 'error',
      fieldPath: 'creator',
      message: `Invalid creator address '${spec.creator}' for ledger ${ledger}`,
      fixHint: ledger === 'cosmos' ? 'Provide a valid bb1... or 0x... address.' : 'Provide a valid base58 Solana public key.'
    });
  }

  // Validate tokenCount
  if (spec.tokenCount !== undefined) {
    if (!Number.isSafeInteger(spec.tokenCount) || spec.tokenCount < 1) {
      errors.push({
        code: 'ERR_INVALID_TOKEN_COUNT',
        severity: 'error',
        fieldPath: 'tokenCount',
        message: `Invalid tokenCount '${spec.tokenCount}' — must be a positive safe integer`,
        fixHint: 'Set `tokenCount` to an integer >= 1.'
      });
    } else if (
      spec.tokenCount > 1 &&
      (spec.kind === 'fungible' || spec.kind === 'address_list' || spec.kind === 'subscription')
    ) {
      errors.push({
        code: 'ERR_SINGLE_TOKEN_ID_REQUIRED',
        severity: 'error',
        fieldPath: 'tokenCount',
        message: `Spec kind '${spec.kind}' requires a single token ID (tokenCount: 1), got ${spec.tokenCount}`,
        fixHint: 'Remove `tokenCount` or set it to 1.'
      });
    } else if (
      spec.tokenCount > 1 &&
      (spec.kind === 'smart_token' || (spec.kind === 'agent_wallet' && Boolean(spec.backing)))
    ) {
      errors.push({
        code: 'ERR_BACKED_SINGLE_TOKEN_ID',
        severity: 'error',
        fieldPath: 'tokenCount',
        message: 'Backed collections must have exactly 1 token ID (`tokenCount: 1`)',
        fixHint: 'Remove `tokenCount` or set it to 1.'
      });
    }
  }

  // Validate durationMs / recurringPeriodMs
  if (minting.durationMs !== undefined && (!Number.isSafeInteger(minting.durationMs) || minting.durationMs <= 0)) {
    errors.push({
      code: 'ERR_INVALID_DURATION_MS',
      severity: 'error',
      fieldPath: 'minting.durationMs',
      message: `Invalid durationMs '${minting.durationMs}' — must be a positive safe integer`,
      fixHint: 'Provide a positive integer duration in milliseconds.'
    });
  }
  if (
    minting.recurringPeriodMs !== undefined &&
    (!Number.isSafeInteger(minting.recurringPeriodMs) || minting.recurringPeriodMs <= 0)
  ) {
    errors.push({
      code: 'ERR_INVALID_RECURRING_PERIOD_MS',
      severity: 'error',
      fieldPath: 'minting.recurringPeriodMs',
      message: `Invalid recurringPeriodMs '${minting.recurringPeriodMs}' — must be a positive safe integer`,
      fixHint: 'Provide a positive integer recurring interval in milliseconds.'
    });
  }
  if (minting.durationMs !== undefined && minting.recurringPeriodMs !== undefined) {
    errors.push({
      code: 'ERR_DURATION_MUTUAL_EXCLUSIVITY',
      severity: 'error',
      fieldPath: 'minting',
      message: '`minting.durationMs` and `minting.recurringPeriodMs` are mutually exclusive on-chain',
      fixHint: 'Set only `durationMs` OR `recurringPeriodMs`, not both.'
    });
  }
  if (spec.kind === 'fungible' && (minting.durationMs !== undefined || minting.recurringPeriodMs !== undefined)) {
    errors.push({
      code: 'ERR_CUSTOM_OWNERSHIP_TIMES_NOT_ALLOWED',
      severity: 'error',
      fieldPath: 'minting',
      message: 'Fungible tokens enforce `noCustomOwnershipTimes: true` and cannot use `durationMs` or `recurringPeriodMs`',
      fixHint: 'Remove `durationMs`/`recurringPeriodMs` or use `kind: "subscription"`.'
    });
  }

  // Subscription protocol rules
  if (spec.kind === 'subscription') {
    if (!minting.durationMs || !Number.isSafeInteger(minting.durationMs) || minting.durationMs <= 0) {
      errors.push({
        code: 'ERR_SUBSCRIPTION_DURATION_REQUIRED',
        severity: 'error',
        fieldPath: 'minting.durationMs',
        message: 'Subscription kind requires a positive `minting.durationMs`',
        fixHint: 'Set `minting.durationMs` (e.g., 2592000000 for 30 days).'
      });
    }
    if (!minting.price) {
      errors.push({
        code: 'ERR_SUBSCRIPTION_PRICE_REQUIRED',
        severity: 'error',
        fieldPath: 'minting.price',
        message: 'Subscription protocol requires a `minting.price` (coinTransfers)',
        fixHint: 'Set `minting.price: { amount, denom }`.'
      });
    }
    if (minting.merkleRoot) {
      errors.push({
        code: 'ERR_SUBSCRIPTION_MERKLE_NOT_SUPPORTED',
        severity: 'error',
        fieldPath: 'minting.merkleRoot',
        message: 'Subscription faucet approvals cannot include `merkleChallenges` (`isSubscriptionFaucetApproval` rejects them)',
        fixHint: 'Remove `minting.merkleRoot` from subscription specs.'
      });
    }
  }

  // SmartToken requires backing
  if (spec.kind === 'smart_token' && !spec.backing) {
    errors.push({
      code: 'ERR_SMART_TOKEN_BACKING_REQUIRED',
      severity: 'error',
      fieldPath: 'backing',
      message: 'SmartToken requires a `backing` configuration',
      fixHint: 'Provide `backing: { denom, amountPerToken }`.'
    });
  }

  // Backing validations
  if (spec.backing) {
    if (!isPositiveUint(spec.backing.amountPerToken)) {
      errors.push({
        code: 'ERR_INVALID_BACKING_AMOUNT',
        severity: 'error',
        fieldPath: 'backing.amountPerToken',
        message: 'Backing amountPerToken must be a positive integer string',
        fixHint: 'Use a positive base-10 integer string (e.g. "1000000").'
      });
    }
    if (!spec.backing.denom || !spec.backing.denom.trim()) {
      errors.push({
        code: 'ERR_INVALID_BACKING_DENOM',
        severity: 'error',
        fieldPath: 'backing.denom',
        message: 'Backing denom cannot be empty',
        fixHint: 'Provide a valid denom (e.g. "abadge" or an IBC denom).'
      });
    }
    if (spec.backing.dailyWithdrawLimit !== undefined && !isPositiveUint(spec.backing.dailyWithdrawLimit)) {
      errors.push({
        code: 'ERR_INVALID_DAILY_WITHDRAW_LIMIT',
        severity: 'error',
        fieldPath: 'backing.dailyWithdrawLimit',
        message: `Invalid dailyWithdrawLimit '${spec.backing.dailyWithdrawLimit}'`,
        fixHint: 'Provide a positive integer string.'
      });
    }
    if (spec.backing.require2faCollectionId !== undefined && !isPositiveUint(spec.backing.require2faCollectionId)) {
      errors.push({
        code: 'ERR_INVALID_2FA_COLLECTION_ID',
        severity: 'error',
        fieldPath: 'backing.require2faCollectionId',
        message: `Invalid require2faCollectionId '${spec.backing.require2faCollectionId}' — must be a positive integer string`,
        fixHint: 'Provide a valid numeric collection ID (e.g. "42").'
      });
    }
  }

  // Minting validations
  if (minting.maxSupply !== undefined && !isPositiveUint(minting.maxSupply)) {
    errors.push({
      code: 'ERR_INVALID_MAX_SUPPLY',
      severity: 'error',
      fieldPath: 'minting.maxSupply',
      message: `Invalid maxSupply '${minting.maxSupply}' — must be a positive integer string`,
      fixHint: 'Provide digits only (e.g. "1000").'
    });
  }
  if (minting.maxPerAddress !== undefined && !isPositiveUint(minting.maxPerAddress)) {
    errors.push({
      code: 'ERR_INVALID_MAX_PER_ADDRESS',
      severity: 'error',
      fieldPath: 'minting.maxPerAddress',
      message: `Invalid maxPerAddress '${minting.maxPerAddress}' — must be a positive integer string`,
      fixHint: 'Provide digits only (e.g. "1").'
    });
  }
  if (minting.dynamicStoreId !== undefined && !isPositiveUint(minting.dynamicStoreId)) {
    errors.push({
      code: 'ERR_INVALID_DYNAMIC_STORE_ID',
      severity: 'error',
      fieldPath: 'minting.dynamicStoreId',
      message: `Invalid dynamicStoreId '${minting.dynamicStoreId}' — must be a positive integer string`,
      fixHint: 'Provide a numeric dynamic store ID (e.g. "7").'
    });
  }
  if (minting.price) {
    if (!isPositiveUint(minting.price.amount)) {
      errors.push({
        code: 'ERR_INVALID_PRICE_AMOUNT',
        severity: 'error',
        fieldPath: 'minting.price.amount',
        message: `Invalid price amount '${minting.price.amount}'`,
        fixHint: 'Provide a positive raw integer string.'
      });
    }
    if (!minting.price.denom || !minting.price.denom.trim()) {
      errors.push({
        code: 'ERR_INVALID_PRICE_DENOM',
        severity: 'error',
        fieldPath: 'minting.price.denom',
        message: 'Price denom cannot be empty',
        fixHint: 'Provide a valid denom such as "abadge" or an IBC denom.'
      });
    }
    if (minting.price.recipient !== undefined && !normalizeAddress(minting.price.recipient, ledger)) {
      errors.push({
        code: 'ERR_INVALID_PRICE_RECIPIENT',
        severity: 'error',
        fieldPath: 'minting.price.recipient',
        message: `Invalid payout recipient '${minting.price.recipient}'`,
        fixHint: 'Use a valid address for the target ledger.'
      });
    }
  }

  // TransferPolicy validations
  if (transferPolicy.mode === 'royalty') {
    if (!Number.isInteger(transferPolicy.bps) || transferPolicy.bps < 1 || transferPolicy.bps > 10_000) {
      errors.push({
        code: 'ERR_ROYALTY_BPS_RANGE',
        severity: 'error',
        fieldPath: 'transferPolicy.bps',
        message: `Royalty bps ${transferPolicy.bps} must be an integer between 1 and 10000`,
        fixHint: 'Set bps between 1 and 10000 (e.g. 500 for 5%).'
      });
    }
    if (!normalizeAddress(transferPolicy.recipient, ledger)) {
      errors.push({
        code: 'ERR_INVALID_ROYALTY_RECIPIENT',
        severity: 'error',
        fieldPath: 'transferPolicy.recipient',
        message: `Invalid royalty recipient '${transferPolicy.recipient}'`,
        fixHint: 'Provide a valid recipient address.'
      });
    }
  } else if (transferPolicy.mode === 'allowlist_only') {
    if (!Array.isArray(transferPolicy.recipients) || transferPolicy.recipients.length === 0) {
      errors.push({
        code: 'ERR_EMPTY_ALLOWLIST',
        severity: 'error',
        fieldPath: 'transferPolicy.recipients',
        message: 'AllowlistOnly policy requires at least one recipient',
        fixHint: 'Add at least one approved destination address.'
      });
    } else {
      transferPolicy.recipients.forEach((r, i) => {
        if (!normalizeAddress(r, ledger)) {
          errors.push({
            code: 'ERR_INVALID_ALLOWLIST_RECIPIENT',
            severity: 'error',
            fieldPath: `transferPolicy.recipients[${i}]`,
            message: `Invalid allowlist recipient '${r}'`,
            fixHint: 'Provide a valid address for the target ledger.'
          });
        }
      });
    }
    if (transferPolicy.dailyCap !== undefined && !isPositiveUint(transferPolicy.dailyCap)) {
      errors.push({
        code: 'ERR_INVALID_DAILY_CAP',
        severity: 'error',
        fieldPath: 'transferPolicy.dailyCap',
        message: `Invalid dailyCap '${transferPolicy.dailyCap}'`,
        fixHint: 'Provide a positive integer string.'
      });
    }
    if (transferPolicy.perTxCap !== undefined && !isPositiveUint(transferPolicy.perTxCap)) {
      errors.push({
        code: 'ERR_INVALID_PER_TX_CAP',
        severity: 'error',
        fieldPath: 'transferPolicy.perTxCap',
        message: `Invalid perTxCap '${transferPolicy.perTxCap}'`,
        fixHint: 'Provide a positive integer string.'
      });
    }
  }

  // VotingVeto validations
  if (spec.votingVeto) {
    if (transferPolicy.mode === 'non_transferable') {
      errors.push({
        code: 'ERR_VOTING_VETO_REQUIRES_TRANSFER_APPROVAL',
        severity: 'error',
        fieldPath: 'votingVeto',
        message: '`votingVeto` cannot be attached when `transferPolicy.mode` is `non_transferable` (no post-mint transfer approval exists)',
        fixHint: 'Use a transferable policy (`free`, `manager_only`, `royalty`, or `allowlist_only`) or remove `votingVeto`.'
      });
    }
    if (!spec.votingVeto.proposalId || !spec.votingVeto.proposalId.trim()) {
      errors.push({
        code: 'ERR_EMPTY_PROPOSAL_ID',
        severity: 'error',
        fieldPath: 'votingVeto.proposalId',
        message: 'votingVeto.proposalId cannot be empty',
        fixHint: 'Provide a non-empty proposalId string.'
      });
    }
    if (!Array.isArray(spec.votingVeto.voters) || spec.votingVeto.voters.length === 0) {
      errors.push({
        code: 'ERR_EMPTY_VOTERS',
        severity: 'error',
        fieldPath: 'votingVeto.voters',
        message: 'votingVeto.voters must contain at least one voter address',
        fixHint: 'Provide at least one valid voter address.'
      });
    } else {
      spec.votingVeto.voters.forEach((v, i) => {
        if (!normalizeAddress(v, ledger)) {
          errors.push({
            code: 'ERR_INVALID_VOTER_ADDRESS',
            severity: 'error',
            fieldPath: `votingVeto.voters[${i}]`,
            message: `Invalid voter address '${v}' for ledger ${ledger}`,
            fixHint: 'Provide a valid voter address for the target ledger.'
          });
        }
      });
    }
    const qRaw = spec.votingVeto.quorumThreshold;
    const qNum = isPositiveUint(qRaw) ? Number(qRaw) : NaN;
    if (!Number.isInteger(qNum) || qNum < 1 || qNum > 100) {
      errors.push({
        code: 'ERR_INVALID_QUORUM_THRESHOLD',
        severity: 'error',
        fieldPath: 'votingVeto.quorumThreshold',
        message: `Invalid quorumThreshold '${qRaw}' — must be an integer string between "1" and "100"`,
        fixHint: 'Provide a percentage integer string from "1" to "100" (e.g. "50").'
      });
    }
    if (
      spec.votingVeto.delayAfterQuorumMs !== undefined &&
      (!Number.isSafeInteger(spec.votingVeto.delayAfterQuorumMs) || spec.votingVeto.delayAfterQuorumMs < 0)
    ) {
      errors.push({
        code: 'ERR_INVALID_DELAY_AFTER_QUORUM',
        severity: 'error',
        fieldPath: 'votingVeto.delayAfterQuorumMs',
        message: `Invalid delayAfterQuorumMs '${spec.votingVeto.delayAfterQuorumMs}' — must be a non-negative safe integer`,
        fixHint: 'Provide a non-negative integer in milliseconds (e.g. 0 or 60000).'
      });
    }
  }

  if (spec.kind === 'agent_wallet' && mutability === 'manager_controlled') {
    errors.push({
      code: 'ERR_AGENT_WALLET_MUST_FREEZE_APPROVALS',
      severity: 'error',
      fieldPath: 'mutability',
      message: 'AgentWallet collections must lock approvals (`frozen` or `locked_approvals`)',
      fixHint: 'Set `mutability` to `frozen` or `locked_approvals`.'
    });
  }

  if (ledger === 'solana') {
    if (minting.memo && Buffer.byteLength(minting.memo, 'utf8') > SOLANA_MAX_MEMO_BYTES) {
      errors.push({
        code: 'ERR_SOLANA_MEMO_TOO_LONG',
        severity: 'error',
        fieldPath: 'minting.memo',
        message: `Solana memo exceeds ${SOLANA_MAX_MEMO_BYTES}-byte guard`,
        fixHint: 'Shorten `minting.memo` to <= 128 UTF-8 bytes.'
      });
    }
    if (transferPolicy.mode === 'allowlist_only' && transferPolicy.recipients.length > SOLANA_MAX_RECORD_CEILING) {
      errors.push({
        code: 'ERR_SOLANA_RECORD_CEILING',
        severity: 'error',
        fieldPath: 'transferPolicy.recipients',
        message: `Allowlist size exceeds Solana usable ceiling of ${SOLANA_MAX_RECORD_CEILING}`,
        fixHint: 'Use a Merkle root / dynamic store or target `ledger: "cosmos"`.'
      });
    }
  }

  if (transferPolicy.mode === 'non_transferable' && mutability === 'manager_controlled') {
    warnings.push({
      code: 'WARN_NON_TRANSFERABLE_UNFROZEN',
      severity: 'warning',
      fieldPath: 'mutability',
      message: 'NonTransferable policy with manager_controlled mutability allows manager to later enable transfers',
      fixHint: 'Use `mutability: "frozen"` or `"locked_approvals"`.'
    });
  }

  if (errors.length > 0) return { ok: false, diagnostics: errors };

  const creator = normalizedCreator!;
  const tokenCount = spec.tokenCount ?? (spec.kind === 'nft' ? 100 : 1);
  const validTokenIds = [{ start: '1', end: String(tokenCount) }];
  const sourceMap: Record<string, string> = {
    validTokenIds: 'spec.tokenCount',
    standards: 'spec.kind',
    invariants: 'spec.kind',
    collectionPermissions: 'spec.mutability'
  };

  const hasBacking = Boolean(spec.backing && (spec.kind === 'smart_token' || spec.kind === 'agent_wallet'));

  const standards = canonicalStandardsForKind(spec.kind, hasBacking);
  if (transferPolicy.mode === 'non_transferable' && !standards.includes('Non-Transferable')) {
    standards.push('Non-Transferable');
  }
  for (const extra of spec.extraStandards ?? []) {
    if (!standards.includes(extra)) standards.push(extra);
  }

  // NOTE: `address_list` MUST allow forceful post-mint burns (`manager-remove` overrides outgoing approvals),
  // matching canonical `src/core/builders/address-list.ts` and Rust `bb-spec`!
  const invariants: Record<string, unknown> = {
    noCustomOwnershipTimes: spec.kind !== 'subscription' && spec.kind !== 'smart_token' && spec.kind !== 'agent_wallet',
    maxSupplyPerId: spec.kind === 'nft' ? '1' : '0',
    noForcefulPostMintTransfers: spec.kind !== 'address_list',
    disablePoolCreation: spec.kind === 'address_list' || spec.kind === 'agent_wallet'
  };

  const approvals: Record<string, unknown>[] = [];
  const aliasPaths: Record<string, unknown>[] = [];

  if (spec.kind === 'address_list') {
    approvals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: creator,
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'manager-add',
      version: '0',
      uri: '',
      ...approvalMetadata('Add to List', 'Allows the manager to add addresses by minting membership tokens.'),
      approvalCriteria: { overridesFromOutgoingApprovals: true, overridesToIncomingApprovals: false }
    });
    approvals.push({
      fromListId: '!Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: creator,
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'manager-remove',
      version: '0',
      uri: '',
      ...approvalMetadata('Remove from List', 'Allows the manager to remove addresses by burning membership tokens.'),
      approvalCriteria: { overridesFromOutgoingApprovals: true, overridesToIncomingApprovals: false }
    });
    sourceMap['collectionApprovals[0]'] = 'spec.kind(address_list)';
    sourceMap['collectionApprovals[1]'] = 'spec.kind(address_list)';
  } else if (hasBacking && spec.backing) {
    // Canonical 0x12 IBC-backed alias address (NEVER 0x0c)
    const backingAddr =
      ledger === 'cosmos'
        ? generateAliasAddressForIBCBackedDenom(spec.backing.denom)
        : `sol-backing:${spec.backing.denom}`;

    // Strictly proto-valid cosmosCoinBackedPath (NO non-proto backingAddress field!)
    invariants.cosmosCoinBackedPath = {
      conversion: {
        sideA: { amount: spec.backing.amountPerToken, denom: spec.backing.denom },
        sideB: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: foreverRange() }]
      }
    };

    const aliasIds = deriveBackingAliasIdentifiers(spec.backing.denom);
    const aliasPath = buildAliasPath({
      denom: aliasIds.denom,
      symbol: aliasIds.symbol,
      decimals: aliasIds.decimals,
      pathMetadata: { uri: `ipfs://METADATA_ALIAS_${aliasIds.denom.toUpperCase()}` },
      unitMetadata: { uri: `ipfs://METADATA_ALIAS_${aliasIds.denom.toUpperCase()}_UNIT` }
    });
    aliasPaths.push(aliasPath);
    sourceMap['aliasPathsToAdd[0]'] = 'spec.backing';

    approvals.push({
      fromListId: backingAddr,
      toListId: `!${backingAddr}`,
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: foreverRange(),
      approvalId: 'smart-token-deposit',
      version: '0',
      uri: '',
      ...approvalMetadata('Deposit', 'Allows deposits by sending backing coins to the backing address.'),
      approvalCriteria: {
        allowBackedMinting: true,
        mustPrioritize: true
      }
    });
    sourceMap['collectionApprovals[0]'] = 'spec.backing(mint)';

    const unbackCriteria: Record<string, unknown> = {
      allowBackedMinting: true,
      mustPrioritize: true
    };
    if (spec.backing.dailyWithdrawLimit) {
      unbackCriteria.approvalAmounts = completeApprovalAmounts('smart-token-withdraw', {
        overallApprovalAmount: spec.backing.dailyWithdrawLimit,
        perFromAddressApprovalAmount: spec.backing.dailyWithdrawLimit,
        resetTimeIntervals: { startTime: '1', intervalLength: String(DAY_MS) }
      });
    }
    if (spec.backing.require2faCollectionId) {
      unbackCriteria.mustOwnTokens = [
        {
          collectionId: spec.backing.require2faCollectionId,
          amountRange: { start: '1', end: FOREVER_END },
          tokenIds: [{ start: '1', end: '1' }],
          ownershipTimes: foreverRange(),
          overrideWithCurrentTime: true,
          mustSatisfyForAllAssets: true
        }
      ];
    }
    approvals.push({
      fromListId: `!Mint:${backingAddr}`,
      toListId: backingAddr,
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: foreverRange(),
      approvalId: 'smart-token-withdraw',
      version: '0',
      uri: '',
      ...approvalMetadata('Withdraw', 'Allows withdrawals by returning tokens to the backing address.'),
      approvalCriteria: unbackCriteria
    });
    sourceMap['collectionApprovals[1]'] = 'spec.backing(redeem)';
  } else {
    const mintId =
      spec.kind === 'subscription'
        ? 'subscription-mint'
        : spec.kind === 'nft'
          ? 'nft-mint'
          : spec.kind === 'agent_wallet'
            ? 'agent-budget-mint'
            : 'mint-approval';

    const criteria: Record<string, unknown> = {
      overridesFromOutgoingApprovals: true,
      ...(spec.kind === 'subscription' ? { overridesToIncomingApprovals: false } : {})
    };

    if (spec.kind === 'nft') {
      criteria.predeterminedBalances = completePredeterminedBalances({
        startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: foreverRange() }],
        incrementTokenIdsBy: '1'
      });
    } else if (minting.durationMs) {
      criteria.predeterminedBalances = completePredeterminedBalances({
        startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: foreverRange() }],
        durationFromTimestamp: String(minting.durationMs),
        allowOverrideTimestamp: true
      });
    } else if (minting.recurringPeriodMs) {
      criteria.predeterminedBalances = completePredeterminedBalances({
        startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: foreverRange() }],
        recurringOwnershipTimes: {
          startTime: '1',
          intervalLength: String(minting.recurringPeriodMs),
          chargePeriodLength: '0'
        }
      });
    } else if (minting.maxSupply || minting.maxPerAddress) {
      criteria.approvalAmounts = completeApprovalAmounts(mintId, {
        overallApprovalAmount: minting.maxSupply ?? '0',
        perToAddressApprovalAmount: minting.maxPerAddress ?? '0'
      });
    }

    if (
      minting.maxPerAddress &&
      (spec.kind === 'nft' || minting.durationMs !== undefined || minting.recurringPeriodMs !== undefined)
    ) {
      criteria.maxNumTransfers = completeMaxNumTransfers(mintId, {
        overallMaxNumTransfers: minting.maxSupply ?? '0',
        perInitiatedByAddressMaxNumTransfers: minting.maxPerAddress
      });
    } else if (spec.kind === 'nft' && minting.maxSupply) {
      criteria.maxNumTransfers = completeMaxNumTransfers(mintId, {
        overallMaxNumTransfers: minting.maxSupply
      });
    }

    if (minting.price) {
      const payout = (minting.price.recipient && normalizeAddress(minting.price.recipient, ledger)) || creator;
      criteria.coinTransfers = [
        {
          to: payout,
          coins: [{ amount: minting.price.amount, denom: minting.price.denom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        }
      ];
    }

    if (minting.merkleRoot) {
      criteria.merkleChallenges = [
        {
          root: minting.merkleRoot,
          expectedProofLength: '0',
          useCreatorAddressAsLeaf: true,
          maxUsesPerLeaf: minting.maxPerAddress ?? '1',
          uri: '',
          customData: '',
          challengeTrackerId: `${mintId}-merkle`,
          leafSigner: ''
        }
      ];
    }

    if (minting.dynamicStoreId) {
      criteria.dynamicStoreChallenges = [{ storeId: minting.dynamicStoreId }];
    }

    approvals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: minting.who === 'manager' ? creator : 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: mintId,
      version: '0',
      uri: '',
      ...approvalMetadata(
        spec.kind === 'subscription' ? 'Subscription Faucet' : 'Mint Approval',
        spec.kind === 'subscription'
          ? 'This is the minting faucet for subscriptions.'
          : 'Minting approval for this collection.'
      ),
      approvalCriteria: criteria
    });
    sourceMap['collectionApprovals[0]'] = 'spec.minting';
  }

  // Optional VotingChallenge helper (attached to any post-mint transfer approval)
  const buildVotingChallenges = () =>
    spec.votingVeto
      ? [
          {
            proposalId: spec.votingVeto.proposalId,
            voters: spec.votingVeto.voters.map((v) => ({
              address: normalizeAddress(v, ledger) ?? v,
              weight: '1'
            })),
            quorumThreshold: spec.votingVeto.quorumThreshold,
            delayAfterQuorum: String(spec.votingVeto.delayAfterQuorumMs ?? 0)
          }
        ]
      : undefined;

  // Post-mint transfer policy approval
  if (transferPolicy.mode === 'free') {
    const idx = approvals.length;
    const vc = buildVotingChallenges();
    approvals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'free-transfer',
      version: '0',
      uri: '',
      ...approvalMetadata('Free Transfer', 'Allows holders to freely transfer tokens between addresses.'),
      approvalCriteria: vc ? { votingChallenges: vc } : {}
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(free)';
  } else if (transferPolicy.mode === 'non_transferable') {
    sourceMap['collectionApprovals(transfer)'] = 'spec.transferPolicy(non_transferable)';
  } else if (transferPolicy.mode === 'manager_only') {
    const idx = approvals.length;
    const vc = buildVotingChallenges();
    approvals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: creator,
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'manager-transfer',
      version: '0',
      uri: '',
      ...approvalMetadata('Manager Transfer', 'Allows only the collection manager to initiate transfers.'),
      approvalCriteria: vc ? { votingChallenges: vc } : {}
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(manager_only)';
  } else if (transferPolicy.mode === 'royalty') {
    const idx = approvals.length;
    const recip = normalizeAddress(transferPolicy.recipient, ledger) ?? transferPolicy.recipient;
    const vc = buildVotingChallenges();
    approvals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'royalty-transfer',
      version: '0',
      uri: '',
      ...approvalMetadata('Royalty Transfer', 'Allows transfers with enforced user royalties.'),
      approvalCriteria: {
        userApprovalSettings: {
          // UserRoyalties.percentage is a Uint decimal string in basis points (1..10000), NEVER a float!
          userRoyalties: { percentage: String(transferPolicy.bps), payoutAddress: recip }
        },
        ...(vc ? { votingChallenges: vc } : {})
      }
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(royalty)';
  } else if (transferPolicy.mode === 'allowlist_only') {
    const idx = approvals.length;
    const normList = transferPolicy.recipients.map((r) => normalizeAddress(r, ledger) ?? r);
    const crit: Record<string, unknown> = {};
    if (transferPolicy.dailyCap) {
      crit.approvalAmounts = completeApprovalAmounts('agent-guardrail-transfer', {
        overallApprovalAmount: transferPolicy.dailyCap,
        perFromAddressApprovalAmount: transferPolicy.dailyCap,
        resetTimeIntervals: { startTime: '1', intervalLength: String(DAY_MS) }
      });
    } else if (transferPolicy.perTxCap) {
      crit.approvalAmounts = completeApprovalAmounts('agent-guardrail-transfer', {
        overallApprovalAmount: transferPolicy.perTxCap
      });
    }
    const vc = buildVotingChallenges();
    if (vc) {
      crit.votingChallenges = vc;
    }
    approvals.push({
      fromListId: '!Mint',
      toListId: normList.join(':'),
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'agent-guardrail-transfer',
      version: '0',
      uri: '',
      ...approvalMetadata('Allowlist Transfer', 'Restricts post-mint transfers to allowlisted recipients.'),
      approvalCriteria: crit
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(allowlist_only)';
  }

  const resolvedCollectionUri =
    typeof spec.collectionMetadataUri === 'string' && spec.collectionMetadataUri.trim().length > 0
      ? spec.collectionMetadataUri.trim()
      : 'ipfs://METADATA_COLLECTION';

  // Build canonical MsgUniversalUpdateCollection using shared buildMsg (sets all update* flags,
  // proto-valid collectionMetadata { uri, customData }, complete defaultBalances, etc.)
  const universalMsg = buildMsg({
    creator,
    manager: creator,
    validTokenIds,
    standards,
    collectionApprovals: approvals,
    collectionPermissions: buildPermissions(mutability),
    collectionMetadata: { uri: resolvedCollectionUri, customData: '' },
    tokenMetadata: [{ uri: 'ipfs://METADATA_TOKEN_{id}', customData: '', tokenIds: validTokenIds }],
    customData: spec.customData ?? '',
    defaultBalances: defaultBalances(),
    invariants,
    aliasPathsToAdd: aliasPaths,
    cosmosCoinWrapperPathsToAdd: [],
    mintEscrowCoinsToTransfer: []
  });

  // Explicitly ensure all 9 update* boolean flags are set to true on MsgUniversalUpdateCollection
  universalMsg.value.updateIsArchived = true;

  const collection = universalMsg.value as Record<string, unknown>;
  const metadataPreview = {
    name: spec.name,
    description: spec.description ?? '',
    image: spec.image ?? ''
  };

  const transaction: Record<string, unknown> =
    ledger === 'cosmos'
      ? {
          messages: [universalMsg],
          metadataPlaceholders: {
            [resolvedCollectionUri]: metadataPreview
          }
        }
      : {
          ledger: 'solana',
          instruction: 'create_collection',
          collection,
          memo: minting.memo,
          preflight: { memoByteLimit: SOLANA_MAX_MEMO_BYTES, recordCeiling: SOLANA_MAX_RECORD_CEILING }
        };

  return {
    ok: true,
    compiled: {
      specVersion: SPEC_VERSION,
      ledger,
      transaction,
      collection,
      metadataPreview,
      sourceMap,
      standards,
      warnings
    }
  };
}

function isPermFrozen(collection: any, key: string): boolean {
  const arr = collection?.collectionPermissions?.[key];
  return (
    Array.isArray(arr) &&
    arr.some((e: any) => Array.isArray(e?.permanentlyForbiddenTimes) && e.permanentlyForbiddenTimes.length > 0)
  );
}

function unwrapCollectionObject(input: any): any {
  if (!input || typeof input !== 'object') return {};
  if (Array.isArray(input.messages) && input.messages[0]) {
    return input.messages[0].value ?? input.messages[0];
  }
  if (input.value && typeof input.value === 'object' && input.typeUrl) {
    return input.value;
  }
  if (input.collection && typeof input.collection === 'object') {
    return input.collection;
  }
  return input;
}

function extractMetadataPreview(collection: any): { name?: string; description?: string; image?: string } {
  const cm = collection?.collectionMetadata;
  if (!cm || typeof cm !== 'object') return {};
  if (cm.metadata && typeof cm.metadata === 'object') {
    return {
      name: typeof cm.metadata.name === 'string' ? cm.metadata.name : undefined,
      description: typeof cm.metadata.description === 'string' ? cm.metadata.description : undefined,
      image: typeof cm.metadata.image === 'string' ? cm.metadata.image : undefined
    };
  }
  if (typeof cm.customData === 'string' && cm.customData.trim()) {
    const inline = parseInlineCustomData(cm.customData);
    if (inline) {
      return {
        name: typeof inline.name === 'string' ? inline.name : undefined,
        description: typeof inline.description === 'string' ? inline.description : undefined,
        image: typeof inline.image === 'string' ? inline.image : undefined
      };
    }
  }
  return {};
}

function isLiveMetadataUri(uri: unknown): uri is string {
  return typeof uri === 'string' && uri.trim().length > 0 && !uri.trim().startsWith('ipfs://METADATA_');
}

function canonicalStringify(value: unknown): string {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalStringify(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

/**
 * Strip hydrated indexer-only fields from collectionApprovals entries before diff comparison
 * so live indexer JSON (`fromList`, `toList`, `initiatedByList`, `details`, `approvalInfo`)
 * does not cause spurious diffs against freshly compiled approvals.
 */
function stripHydratedApprovalFields(approvals: unknown): unknown {
  if (!Array.isArray(approvals)) return approvals;
  const HYDRATED_KEYS = new Set(['fromList', 'toList', 'initiatedByList', 'details', 'approvalInfo']);
  return approvals.map((a) => {
    if (!a || typeof a !== 'object') return a;
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
      if (HYDRATED_KEYS.has(k)) continue;
      cleaned[k] = v;
    }
    return cleaned;
  });
}

function extractVotingVetoFromCriteria(crit: any): VotingVetoSpec | undefined {
  const vc = crit?.votingChallenges?.[0];
  if (!vc || typeof vc !== 'object') return undefined;
  const voters: string[] = Array.isArray(vc.voters)
    ? vc.voters
        .map((v: any) => (typeof v === 'string' ? v : typeof v?.address === 'string' ? v.address : ''))
        .filter(Boolean)
    : [];
  return {
    proposalId: String(vc.proposalId ?? ''),
    voters,
    quorumThreshold: String(vc.quorumThreshold ?? '1'),
    delayAfterQuorumMs: Number(vc.delayAfterQuorum ?? 0)
  };
}

export function decompileCollection(rawCollection: any): DecompiledSpec {
  // Check top-level ledger BEFORE unwrapping `{ ledger: 'solana', collection: {...} }`!
  const detectedLedger: TargetLedger =
    rawCollection?.ledger === 'solana' || rawCollection?.collection?.ledger === 'solana' ? 'solana' : 'cosmos';

  const collection = unwrapCollectionObject(rawCollection);
  const notes: string[] = [];
  const unmapped: Record<string, unknown> = {};

  const standards: string[] = Array.isArray(collection?.standards)
    ? collection.standards.filter((s: unknown): s is string => typeof s === 'string')
    : [];
  const has = (n: string) => standards.some((s) => s.toLowerCase() === n.toLowerCase());

  const hasBackedPath = Boolean(collection?.invariants?.cosmosCoinBackedPath);
  const kind: TokenKind = has('Agent Wallet')
    ? 'agent_wallet'
    : has('Subscriptions') || has('Subscription')
      ? 'subscription'
      : has('Smart Token') || hasBackedPath
        ? 'smart_token'
        : has('NFTs')
          ? 'nft'
          : has('Address List')
            ? 'address_list'
            : 'fungible';

  const creator = String(collection?.manager ?? collection?.creator ?? '');

  // Token count from validTokenIds[0] — flag non-1-based or multi-range as unmapped / lossless: false
  let tokenCount: number | undefined;
  const firstRange = Array.isArray(collection?.validTokenIds) ? collection.validTokenIds[0] : undefined;
  if (firstRange?.end !== undefined) {
    const parsedEnd = Number(firstRange.end);
    if (Number.isSafeInteger(parsedEnd) && parsedEnd >= 1) {
      tokenCount = parsedEnd;
    }
  }
  if (
    Array.isArray(collection?.validTokenIds) &&
    (collection.validTokenIds.length > 1 || (firstRange && String(firstRange.start ?? '1') !== '1'))
  ) {
    unmapped.validTokenIds = collection.validTokenIds;
    notes.push('Non-standard validTokenIds ranges preserved in `spec.unmapped.validTokenIds`.');
  }

  // Backing path + unbacking details
  const sideA = collection?.invariants?.cosmosCoinBackedPath?.conversion?.sideA;
  let backing: BackingSpec | undefined;
  if (sideA && typeof sideA.denom === 'string' && sideA.amount !== undefined) {
    backing = {
      denom: sideA.denom,
      amountPerToken: String(sideA.amount)
    };
  }

  const approvals: any[] = Array.isArray(collection?.collectionApprovals) ? collection.collectionApprovals : [];
  const minting: MintingSpec = {};
  let transferPolicy: TransferPolicy = { mode: 'non_transferable' };
  let votingVeto: VotingVetoSpec | undefined;
  const unmappedApprovals: unknown[] = [];
  const extraMintApprovals: unknown[] = [];
  let seenMintApproval = false;

  for (const a of approvals) {
    if (!a || typeof a !== 'object') continue;
    const from = String(a.fromListId ?? '');
    const to = String(a.toListId ?? '');
    const init = String(a.initiatedByListId ?? '');
    const crit = a.approvalCriteria ?? {};

    // Exotic / unsupported criteria detection
    if (
      (Array.isArray(crit.evmQueryChallenges) && crit.evmQueryChallenges.length > 0) ||
      (Array.isArray(crit.ethSignatureChallenges) && crit.ethSignatureChallenges.length > 0) ||
      crit.altTimeChecks
    ) {
      unmappedApprovals.push(a);
    }

    // Backed minting / unbacking approvals
    if (crit.allowBackedMinting === true) {
      if (backing && from.startsWith('!Mint')) {
        const amt =
          crit.approvalAmounts?.overallApprovalAmount ||
          crit.approvalAmounts?.perFromAddressApprovalAmount ||
          crit.approvalAmounts?.perInitiatedByAddressApprovalAmount;
        if (isPositiveUint(String(amt ?? ''))) {
          backing.dailyWithdrawLimit = String(amt);
        }
        const twoFa = crit.mustOwnTokens?.[0]?.collectionId;
        if (twoFa !== undefined && String(twoFa).length > 0) {
          backing.require2faCollectionId = String(twoFa);
        }
      }
      continue;
    }

    if (from === 'Mint') {
      if (seenMintApproval) {
        extraMintApprovals.push(a);
        continue;
      }
      seenMintApproval = true;

      if (init && init !== 'All') {
        minting.who = 'manager';
      }
      const inc = crit.predeterminedBalances?.incrementedBalances;
      const dur = Number(inc?.durationFromTimestamp ?? '0');
      if (Number.isFinite(dur) && dur > 0) minting.durationMs = dur;
      const rec = Number(inc?.recurringOwnershipTimes?.intervalLength ?? '0');
      if (Number.isFinite(rec) && rec > 0) minting.recurringPeriodMs = rec;

      const overallAmt = String(crit.approvalAmounts?.overallApprovalAmount ?? '');
      const overallTx = String(crit.maxNumTransfers?.overallMaxNumTransfers ?? '');
      if (isPositiveUint(overallAmt)) minting.maxSupply = overallAmt;
      else if (isPositiveUint(overallTx)) minting.maxSupply = overallTx;

      const perAddrAmt = String(crit.approvalAmounts?.perToAddressApprovalAmount ?? '');
      const perAddrTx = String(crit.maxNumTransfers?.perInitiatedByAddressMaxNumTransfers ?? '');
      if (isPositiveUint(perAddrAmt)) minting.maxPerAddress = perAddrAmt;
      else if (isPositiveUint(perAddrTx)) minting.maxPerAddress = perAddrTx;

      const coinTransfer = crit.coinTransfers?.[0];
      const coin = coinTransfer?.coins?.[0];
      if (coin?.amount && coin?.denom) {
        minting.price = {
          amount: String(coin.amount),
          denom: String(coin.denom),
          ...(coinTransfer.to ? { recipient: String(coinTransfer.to) } : {})
        };
      }

      if (crit.merkleChallenges?.[0]?.root) {
        minting.merkleRoot = String(crit.merkleChallenges[0].root);
      }
      if (crit.dynamicStoreChallenges?.[0]?.storeId !== undefined) {
        minting.dynamicStoreId = String(crit.dynamicStoreChallenges[0].storeId);
      }
    } else if (from === '!Mint') {
      if (to === BURN_ADDRESS) {
        // Burn / manager-remove approval — not a post-mint transfer policy
        continue;
      }
      const maybeVeto = extractVotingVetoFromCriteria(crit);
      if (maybeVeto && !votingVeto) votingVeto = maybeVeto;

      const roy = crit.userApprovalSettings?.userRoyalties;
      if (roy && roy.percentage !== undefined) {
        const rawPct = Number(roy.percentage);
        const bps = Number.isInteger(rawPct) ? rawPct : Math.round(rawPct * 100);
        transferPolicy = {
          mode: 'royalty',
          bps,
          recipient: String(roy.payoutAddress ?? '')
        };
      } else if (to && to !== 'All') {
        const recipients = to.split(':').filter(Boolean);
        const cap = String(crit.approvalAmounts?.overallApprovalAmount ?? '');
        const intervalLen = Number(crit.approvalAmounts?.resetTimeIntervals?.intervalLength ?? '0');
        const dailyCap = isPositiveUint(cap) && intervalLen > 0 ? cap : undefined;
        const perTxCap = isPositiveUint(cap) && intervalLen === 0 ? cap : undefined;
        transferPolicy = {
          mode: 'allowlist_only',
          recipients,
          ...(dailyCap ? { dailyCap } : {}),
          ...(perTxCap ? { perTxCap } : {})
        };
      } else if (init === creator && creator !== '') {
        transferPolicy = { mode: 'manager_only' };
      } else if (to === 'All' && init === 'All') {
        transferPolicy = { mode: 'free' };
      } else {
        unmappedApprovals.push(a);
      }
    } else {
      unmappedApprovals.push(a);
    }
  }

  if (extraMintApprovals.length > 0) {
    unmapped.extraMintApprovals = extraMintApprovals;
    notes.push('Multiple Mint approvals preserved in `spec.unmapped.extraMintApprovals`.');
  }
  if (unmappedApprovals.length > 0) {
    unmapped.approvals = unmappedApprovals;
    notes.push('Preserved exotic or custom approval rules in `spec.unmapped.approvals`.');
  }

  const wrapperPaths = collection?.cosmosCoinWrapperPathsToAdd ?? collection?.cosmosCoinWrapperPaths;
  if (Array.isArray(wrapperPaths) && wrapperPaths.length > 0) {
    unmapped.cosmosCoinWrapperPaths = wrapperPaths;
    notes.push('Preserved cosmosCoinWrapperPaths in `spec.unmapped.cosmosCoinWrapperPaths`.');
  }

  // Preserve extraStandards beyond the canonical compiler-inferred standards
  const canonicalStds = new Set(
    [
      ...canonicalStandardsForKind(kind, Boolean(backing && (kind === 'smart_token' || kind === 'agent_wallet'))),
      ...(transferPolicy.mode === 'non_transferable' ? ['Non-Transferable'] : [])
    ].map((s) => s.toLowerCase())
  );
  const extraStandards = standards.filter((s) => !canonicalStds.has(s.toLowerCase()));

  const mutability: MutabilityPolicy =
    isPermFrozen(collection, 'canUpdateCollectionApprovals') &&
    isPermFrozen(collection, 'canUpdateCollectionMetadata') &&
    isPermFrozen(collection, 'canUpdateManager')
      ? 'frozen'
      : isPermFrozen(collection, 'canUpdateCollectionApprovals')
        ? 'locked_approvals'
        : 'manager_controlled';

  const preview = extractMetadataPreview(collection);
  const rawUri = collection?.collectionMetadata?.uri;
  const collectionMetadataUri = isLiveMetadataUri(rawUri) ? rawUri.trim() : undefined;
  const customData =
    typeof collection?.customData === 'string' && collection.customData.length > 0 ? collection.customData : undefined;
  const lossless = Object.keys(unmapped).length === 0;

  return {
    lossless,
    notes,
    spec: {
      version: 1,
      ledger: detectedLedger,
      kind,
      creator,
      name: preview.name ?? 'Untitled Collection',
      description: preview.description ?? '',
      image: preview.image ?? '',
      ...(collectionMetadataUri ? { collectionMetadataUri } : {}),
      ...(tokenCount !== undefined ? { tokenCount } : {}),
      minting,
      transferPolicy,
      mutability,
      ...(backing ? { backing } : {}),
      ...(votingVeto ? { votingVeto } : {}),
      ...(extraStandards.length > 0 ? { extraStandards } : {}),
      ...(customData !== undefined ? { customData } : {}),
      ...(lossless ? {} : { unmapped })
    }
  };
}

export function diffCompileSpec(
  existingRaw: any,
  desired: BitBadgesSpec,
  options?: CompileSpecOptions
): { ok: true; diff: CompiledDiff } | { ok: false; diagnostics: SpecDiagnostic[] } {
  const existing = unwrapCollectionObject(existingRaw);
  const compiledRes = compileSpec(desired, options);
  if (!compiledRes.ok) return compiledRes;

  const collectionId = String(existing?.collectionId ?? '');
  if (!collectionId || collectionId === '0') {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'ERR_MISSING_EXISTING_COLLECTION_ID',
          severity: 'error',
          fieldPath: 'existing.collectionId',
          message: 'Existing collection must have a non-zero collectionId',
          fixHint: 'Provide a live collection JSON with a valid collectionId.'
        }
      ]
    };
  }

  // Preserve existing live collectionMetadata.uri unless explicitly changed!
  const desiredCollection = { ...compiledRes.compiled.collection };
  const existingCm = existing?.collectionMetadata;
  if (existingCm && typeof existingCm === 'object') {
    const existingPreview = extractMetadataPreview(existing);
    const existingUri = typeof existingCm.uri === 'string' ? existingCm.uri.trim() : '';
    const hasLiveUri = isLiveMetadataUri(existingUri);
    const explicitDesiredUri =
      typeof desired.collectionMetadataUri === 'string' && desired.collectionMetadataUri.trim().length > 0
        ? desired.collectionMetadataUri.trim()
        : undefined;

    if (explicitDesiredUri && explicitDesiredUri !== existingUri) {
      desiredCollection.collectionMetadata = { uri: explicitDesiredUri, customData: '' };
    } else if (hasLiveUri && existingPreview.name === undefined) {
      // Live hosted URI (ipfs://... / https://...) with no inline customData preview:
      // NEVER clobber the live URI unless the caller explicitly passed a different collectionMetadataUri!
      desiredCollection.collectionMetadata = existingCm;
    } else {
      const previewUnchanged =
        existingPreview.name !== undefined
          ? desired.name === existingPreview.name &&
            (desired.description ?? '') === (existingPreview.description ?? '') &&
            (desired.image ?? '') === (existingPreview.image ?? '')
          : desired.name === 'Untitled Collection' && !desired.description && !desired.image;

      if (previewUnchanged) {
        desiredCollection.collectionMetadata = existingCm;
      } else {
        const updatedPayload: Record<string, string> = {
          name: desired.name,
          description: desired.description ?? ''
        };
        if (desired.image) updatedPayload.image = desired.image;
        desiredCollection.collectionMetadata = {
          uri: '',
          customData: JSON.stringify(updatedPayload)
        };
      }
    }
  }

  const checks: Array<[string, string, string]> = [
    ['collectionApprovals', 'canUpdateCollectionApprovals', 'spec.minting / spec.transferPolicy'],
    ['validTokenIds', 'canUpdateValidTokenIds', 'spec.tokenCount'],
    ['standards', 'canUpdateStandards', 'spec.kind / spec.extraStandards'],
    ['collectionMetadata', 'canUpdateCollectionMetadata', 'spec.name / spec.description / spec.image'],
    ['customData', 'canUpdateCustomData', 'spec.customData'],
    ['manager', 'canUpdateManager', 'spec.creator']
  ];

  const errors: SpecDiagnostic[] = [];
  const changedFields: string[] = [];
  const updates: Record<string, unknown> = {};

  for (const [field, permKey, specPath] of checks) {
    const oldVal = field === 'collectionApprovals' ? stripHydratedApprovalFields(existing[field]) : existing[field];
    const newVal = desiredCollection[field];
    if (newVal !== undefined && canonicalStringify(oldVal) !== canonicalStringify(newVal)) {
      if (isPermFrozen(existing, permKey)) {
        errors.push({
          code: 'ERR_PERMISSION_FROZEN',
          severity: 'error',
          fieldPath: specPath,
          message: `Cannot modify ${field} on collection #${collectionId}: ${permKey} is permanently frozen`,
          fixHint: `Revert changes to ${specPath} or deploy a new collection.`
        });
      } else {
        changedFields.push(field);
        updates[field] = newVal;
      }
    }
  }

  // Diff collectionPermissions when mutability changes (enforcing already-frozen permissions!)
  const existingPerms = existing?.collectionPermissions;
  const desiredPerms = desiredCollection.collectionPermissions as Record<string, unknown> | undefined;
  if (existingPerms && typeof existingPerms === 'object' && desiredPerms && typeof desiredPerms === 'object') {
    if (canonicalStringify(existingPerms) !== canonicalStringify(desiredPerms)) {
      let blockedPerm = false;
      for (const permKey of Object.keys(existingPerms)) {
        if (
          canonicalStringify(existingPerms[permKey]) !== canonicalStringify(desiredPerms[permKey]) &&
          isPermFrozen(existing, permKey)
        ) {
          blockedPerm = true;
          errors.push({
            code: 'ERR_PERMISSION_FROZEN',
            severity: 'error',
            fieldPath: 'spec.mutability',
            message: `Cannot modify collectionPermissions.${permKey} on collection #${collectionId}: permission is permanently frozen`,
            fixHint: 'Frozen permissions cannot be relaxed on-chain; revert `spec.mutability` or deploy a new collection.'
          });
        }
      }
      if (!blockedPerm) {
        changedFields.push('collectionPermissions');
        updates.collectionPermissions = desiredPerms;
      }
    }
  }

  if (errors.length > 0) return { ok: false, diagnostics: errors };

  // Signer MUST be the CURRENT on-chain manager (or creator), NEVER the *new* manager on a manager transfer!
  const currentSigner = String(existing?.manager || existing?.creator || desiredCollection.creator);
  const messages: Record<string, unknown>[] = [];

  if (changedFields.length === 1 && changedFields[0] === 'collectionApprovals') {
    messages.push({
      typeUrl: '/tokenization.MsgSetCollectionApprovals',
      value: { creator: currentSigner, collectionId, collectionApprovals: updates.collectionApprovals }
    });
  } else if (changedFields.length === 1 && changedFields[0] === 'validTokenIds') {
    messages.push({
      typeUrl: '/tokenization.MsgSetValidTokenIds',
      value: { creator: currentSigner, collectionId, validTokenIds: updates.validTokenIds }
    });
  } else if (changedFields.length > 0) {
    const msgValue: Record<string, unknown> = {
      creator: currentSigner,
      collectionId,
      updateValidTokenIds: false,
      updateCollectionPermissions: false,
      updateManager: false,
      updateCollectionMetadata: false,
      updateTokenMetadata: false,
      updateCustomData: false,
      updateCollectionApprovals: false,
      updateStandards: false,
      updateIsArchived: false
    };
    for (const [k, v] of Object.entries(updates)) {
      const updateFlag = `update${k.charAt(0).toUpperCase()}${k.slice(1)}`;
      msgValue[updateFlag] = true;
      msgValue[k] = v;
    }
    messages.push({
      typeUrl: '/tokenization.MsgUpdateCollection',
      value: msgValue
    });
  }

  return {
    ok: true,
    diff: {
      collectionId,
      changedFields,
      messages,
      transaction: { messages },
      warnings: compiledRes.compiled.warnings
    }
  };
}

function toVerifiedStandardsReport(
  claimedStandards: string[],
  violations: StandardViolation[]
): VerifiedStandardsReport {
  const byStandard = new Map<string, string[]>();
  for (const v of violations) {
    const key = v.standard || 'Common';
    const list = byStandard.get(key) ?? [];
    list.push(v.message);
    byStandard.set(key, list);
  }

  const normalizeKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const matchedViolationKeys = new Set<string>();
  const verifiedStandards: string[] = [];
  const failedStandards: Array<{ standard: string; reasons: string[] }> = [];

  for (const claimed of claimedStandards) {
    const normClaim = normalizeKey(claimed);
    const reasons: string[] = [];
    for (const [vKey, vReasons] of byStandard.entries()) {
      const normV = normalizeKey(vKey);
      if (
        normV === normClaim ||
        (normClaim.startsWith('subscription') && normV.startsWith('subscription')) ||
        (normClaim.startsWith('fungible') && normV.startsWith('fungible')) ||
        (normClaim.startsWith('nft') && normV.startsWith('nft'))
      ) {
        matchedViolationKeys.add(vKey);
        reasons.push(...vReasons);
      }
    }
    if (reasons.length === 0) verifiedStandards.push(claimed);
    else failedStandards.push({ standard: claimed, reasons });
  }

  for (const [vKey, vReasons] of byStandard.entries()) {
    if (!matchedViolationKeys.has(vKey)) {
      failedStandards.push({ standard: vKey, reasons: vReasons });
    }
  }

  return {
    claimedStandards,
    verifiedStandards,
    failedStandards,
    allClaimedVerified: violations.length === 0
  };
}

/**
 * Merge a partial update message (`MsgSetCollectionApprovals`, `MsgSetValidTokenIds`,
 * `MsgUpdateCollection`) onto `existingCollection` so downstream `auditCollection` and
 * `verifyStandardsCompliance` inspect the true effective post-tx collection state.
 */
function buildEffectiveCollectionView(typeUrl: string, val: any, existingCollection?: any): any {
  const base = existingCollection && typeof existingCollection === 'object' ? unwrapCollectionObject(existingCollection) : null;
  if (!base) return val;

  if (typeUrl === '/tokenization.MsgSetCollectionApprovals') {
    return { ...base, collectionApprovals: val.collectionApprovals ?? base.collectionApprovals };
  }
  if (typeUrl === '/tokenization.MsgSetValidTokenIds') {
    return { ...base, validTokenIds: val.validTokenIds ?? base.validTokenIds };
  }
  if (typeUrl === '/tokenization.MsgUpdateCollection') {
    const merged: Record<string, unknown> = { ...base };
    const flagPairs: Array<[string, string]> = [
      ['updateValidTokenIds', 'validTokenIds'],
      ['updateCollectionPermissions', 'collectionPermissions'],
      ['updateManager', 'manager'],
      ['updateCollectionMetadata', 'collectionMetadata'],
      ['updateTokenMetadata', 'tokenMetadata'],
      ['updateCustomData', 'customData'],
      ['updateCollectionApprovals', 'collectionApprovals'],
      ['updateStandards', 'standards'],
      ['updateIsArchived', 'isArchived']
    ];
    for (const [flag, field] of flagPairs) {
      if (val?.[flag] === true && val[field] !== undefined) {
        merged[field] = val[field];
      }
    }
    if (Array.isArray(val?.aliasPathsToAdd) && val.aliasPathsToAdd.length > 0) {
      merged.aliasPathsToAdd = [...(Array.isArray(base.aliasPathsToAdd) ? base.aliasPathsToAdd : []), ...val.aliasPathsToAdd];
    }
    return merged;
  }
  return val;
}

export function analyzeSimulationDiff(
  proposedTx: any,
  existingCollection?: any,
  rawSimResponse?: any
): SimulationStateDiff {
  const ledger: TargetLedger = proposedTx?.ledger === 'solana' ? 'solana' : 'cosmos';
  const msgs: any[] = Array.isArray(proposedTx?.messages)
    ? proposedTx.messages
    : proposedTx?.collection
      ? [proposedTx]
      : [];
  const messageTypes: string[] = [];
  const approvalsAdded: SimulationStateDiff['approvalsAdded'] = [];
  const approvalsModified: SimulationStateDiff['approvalsModified'] = [];
  const approvalsRemoved: string[] = [];
  const permissionsFrozen: string[] = [];
  const stillMutableRisks: SimulationStateDiff['stillMutableRisks'] = [];
  const balanceDeltas: SimulationStateDiff['balanceDeltas'] = [];
  const escrowDeltas: SimulationStateDiff['escrowDeltas'] = [];
  let verifiedStandards: VerifiedStandardsReport | undefined;

  const escrowAddresses = new Set<string>();
  if (typeof existingCollection?.mintEscrowAddress === 'string' && existingCollection.mintEscrowAddress) {
    escrowAddresses.add(existingCollection.mintEscrowAddress);
  }

  // 1. Parse live Cosmos simulation events via canonical core/simulation.ts when rawSimResponse is provided
  const rawEvents: SimulationEvent[] = Array.isArray(rawSimResponse?.result?.events)
    ? rawSimResponse.result.events
    : Array.isArray(rawSimResponse?.tx_response?.events)
      ? rawSimResponse.tx_response.events
      : Array.isArray(rawSimResponse?.events)
        ? rawSimResponse.events
        : [];

  if (rawEvents.length > 0) {
    const txsInfo: TxMessageInfo[] = msgs.map((m) => ({
      type: String(m?.typeUrl ?? m?.['@type'] ?? '').split('.').pop() ?? '',
      msg: (m?.value ?? m ?? {}) as Record<string, unknown>
    }));

    for (const msg of msgs) {
      const val = msg?.value ?? msg?.collection ?? msg;
      const backedDenom = val?.invariants?.cosmosCoinBackedPath?.conversion?.sideA?.denom;
      if (typeof backedDenom === 'string' && backedDenom) {
        escrowAddresses.add(generateAliasAddressForIBCBackedDenom(backedDenom));
      }
    }

    const parsed = parseSimulationEvents(rawEvents, txsInfo);
    const net = calculateNetChanges(parsed);

    for (const [address, denomMap] of Object.entries(net.coinChanges)) {
      for (const [denom, amount] of Object.entries(denomMap)) {
        if (amount === 0n) continue;
        const entry = {
          address,
          asset: denom,
          delta: amount > 0n ? `+${amount.toString()}` : amount.toString(),
          direction: amount > 0n ? 'in' : 'out'
        };
        balanceDeltas.push(entry);
        if (escrowAddresses.has(address)) {
          escrowDeltas.push(entry);
        }
      }
    }

    for (const [address, collMap] of Object.entries(net.badgeChanges)) {
      for (const [collectionId, balArr] of Object.entries(collMap)) {
        const items = Array.isArray(balArr) ? balArr : [];
        for (const bal of items) {
          const amt = safeBigInt((bal as any).amount);
          if (amt === null || amt === 0n) continue;
          balanceDeltas.push({
            address,
            asset: `collection:${collectionId}`,
            delta: amt > 0n ? `+${amt.toString()}` : amt.toString(),
            direction: amt > 0n ? 'in' : 'out'
          });
        }
      }
    }
  }

  // 2. Static semantic diff, auditCollection risks, escrow inspection, and canonical verifyStandardsCompliance
  for (const msg of msgs) {
    const t = String(msg?.typeUrl ?? msg?.['@type'] ?? msg?.instruction ?? 'unknown');
    messageTypes.push(t);
    const val = msg?.value ?? msg?.collection ?? msg;

    const isCollectionMsg =
      t.includes('Collection') || t === 'create_collection' || t === '/tokenization.MsgSetValidTokenIds';

    if (isCollectionMsg) {
      const effectiveVal = buildEffectiveCollectionView(t, val, existingCollection);
      const oldMap = new Map<string, any>(
        (existingCollection?.collectionApprovals ?? []).map((a: any) => [String(a.approvalId ?? ''), a])
      );
      const seen = new Set<string>();
      for (const a of effectiveVal?.collectionApprovals ?? []) {
        const id = String(a.approvalId ?? '(unnamed)');
        seen.add(id);
        const item = {
          approvalId: id,
          fromListId: String(a.fromListId ?? ''),
          toListId: String(a.toListId ?? ''),
          summary: `${a.fromListId ?? ''} -> ${a.toListId ?? ''}`
        };
        if (!oldMap.has(id)) approvalsAdded.push(item);
        else if (canonicalStringify(stripHydratedApprovalFields([oldMap.get(id)])) !== canonicalStringify([a])) {
          approvalsModified.push(item);
        }
      }
      for (const id of oldMap.keys()) {
        if (!seen.has(id)) approvalsRemoved.push(id);
      }

      for (const k of Object.keys(effectiveVal?.collectionPermissions ?? {})) {
        if (isPermFrozen(effectiveVal, k) && !isPermFrozen(existingCollection, k)) permissionsFrozen.push(k);
      }

      if (rawEvents.length === 0 && Array.isArray(val?.mintEscrowCoinsToTransfer)) {
        const escrowTarget = existingCollection?.mintEscrowAddress || 'mint-escrow';
        const creatorAddr = String(val?.creator ?? '');
        for (const coin of val.mintEscrowCoinsToTransfer) {
          if (coin?.amount && coin?.denom) {
            escrowDeltas.push({
              address: escrowTarget,
              asset: String(coin.denom),
              delta: `+${coin.amount}`,
              direction: 'in'
            });
            if (creatorAddr) {
              balanceDeltas.push({
                address: creatorAddr,
                asset: String(coin.denom),
                delta: `-${coin.amount}`,
                direction: 'out'
              });
            }
          }
        }
      }

      const isPartialUpdate =
        t === '/tokenization.MsgSetCollectionApprovals' ||
        t === '/tokenization.MsgSetValidTokenIds' ||
        t === '/tokenization.MsgUpdateCollection';

      const targetForChecks =
        isPartialUpdate && existingCollection
          ? effectiveVal
          : msg?.typeUrl
            ? { messages: [msg] }
            : effectiveVal;

      // Canonical auditCollection for complete security / retained-mutability risk analysis
      const audit = auditCollection({ collection: targetForChecks });
      for (const finding of audit.findings) {
        if (finding.severity === 'critical' || finding.severity === 'warning') {
          stillMutableRisks.push({
            severity: finding.severity,
            code: `AUDIT_${finding.category.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
            message: `${finding.title}: ${finding.detail}`
          });
        }
      }

      // Canonical verifyStandardsCompliance (single source of truth)
      const compliance = verifyStandardsCompliance(targetForChecks, existingCollection);
      const claimedStandards: string[] = Array.isArray(effectiveVal?.standards)
        ? effectiveVal.standards.filter((s: unknown): s is string => typeof s === 'string')
        : [];
      verifiedStandards = toVerifiedStandardsReport(claimedStandards, compliance.violations);
    } else if (rawEvents.length === 0 && t === '/cosmos.bank.v1beta1.MsgSend') {
      const from = String(val?.fromAddress ?? val?.from_address ?? '');
      const to = String(val?.toAddress ?? val?.to_address ?? '');
      for (const coin of val?.amount ?? []) {
        if (coin?.amount && coin?.denom) {
          if (from) balanceDeltas.push({ address: from, asset: String(coin.denom), delta: `-${coin.amount}`, direction: 'out' });
          if (to) balanceDeltas.push({ address: to, asset: String(coin.denom), delta: `+${coin.amount}`, direction: 'in' });
        }
      }
    } else if (rawEvents.length === 0 && t === '/tokenization.MsgTransferTokens') {
      const cid = String(val?.collectionId ?? '0');
      for (const transfer of val?.transfers ?? []) {
        const from = String(transfer?.from ?? '');
        const toAddrs: string[] = Array.isArray(transfer?.toAddresses) ? transfer.toAddresses : [];
        for (const bal of transfer?.balances ?? []) {
          const amt = safeBigInt(bal?.amount);
          if (amt === null || amt === 0n) continue;
          if (from) {
            const totalOut = amt * BigInt(Math.max(1, toAddrs.length));
            balanceDeltas.push({ address: from, asset: `collection:${cid}`, delta: `-${totalOut}`, direction: 'out' });
          }
          for (const to of toAddrs) {
            balanceDeltas.push({ address: String(to), asset: `collection:${cid}`, delta: `+${amt}`, direction: 'in' });
          }
        }
      }
    }
  }

  const coverageBoundaries: string[] = [];
  if (!rawSimResponse) coverageBoundaries.push('Static semantic diff only (no live chain simulation response attached).');
  if (!existingCollection) coverageBoundaries.push('Diff computed against empty baseline.');

  const gasRaw = rawSimResponse?.gas_info?.gas_used ?? rawSimResponse?.gasInfo?.gasUsed;

  return {
    ledger,
    messageTypes,
    balanceDeltas,
    approvalsAdded,
    approvalsModified,
    approvalsRemoved,
    permissionsFrozen: permissionsFrozen.sort(),
    stillMutableRisks,
    escrowDeltas,
    gasUsed: gasRaw !== undefined ? Number(gasRaw) : undefined,
    verifiedStandards,
    coverageBoundaries
  };
}
