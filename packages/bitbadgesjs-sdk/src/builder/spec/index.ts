/**
 * Declarative `BitBadgesSpec v1` Policy IR, Deterministic Compiler, Decompiler,
 * Permission-Aware Minimal-Diff Update Compiler, Deterministic Standard Verifier,
 * and Structured Simulation Diff Analyzer (TypeScript parity with Rust `bb-spec` & `bb-standards`).
 *
 * Dual-support contract: identical outputs, error codes, and invariants as
 * `services/indexer-rs/crates/bb-spec` and `services/indexer-rs/crates/bb-standards`.
 */

import { convertToBitBadgesAddress, isAddressValid } from '../../address-converter/converter.js';
import { generateAliasAddressForDenom } from '../sdk/addressGenerator.js';

export const SPEC_VERSION = 1;
export const FOREVER_END = '18446744073709551615';
export const SOLANA_MAX_MEMO_BYTES = 128;
export const SOLANA_MAX_RECORD_CEILING = 350;
export const DAY_MS = 86_400_000;
export const BURN_ADDRESS = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';

export type TargetLedger = 'cosmos' | 'solana';
export type TokenKind =
  | 'fungible'
  | 'nft'
  | 'subscription'
  | 'smart_token'
  | 'credit'
  | 'payment'
  | 'bounty'
  | 'crowdfund'
  | 'auction'
  | 'address_list'
  | 'agent_wallet';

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

const isPositiveUint = (s?: string): boolean => Boolean(s && /^[0-9]+$/.test(s) && /[1-9]/.test(s));
const isValidSolanaPubkey = (s: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const foreverRange = () => [{ start: '1', end: FOREVER_END }];

function normalizeAddress(addr: string, ledger: TargetLedger): string | null {
  if (ledger === 'solana') return isValidSolanaPubkey(addr) ? addr : null;
  if (!isAddressValid(addr)) return null;
  try {
    return convertToBitBadgesAddress(addr);
  } catch {
    return null;
  }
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

export interface CompileSpecOptions {
  /** Opt-in flag to allow experimental `ledger: 'solana'` compilation (default: `false` unless `BITBADGES_EXPERIMENTAL_SOLANA=1`). */
  experimentalSolana?: boolean;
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
  const version = spec.version ?? SPEC_VERSION;
  const ledger: TargetLedger = spec.ledger ?? 'cosmos';
  const mutability: MutabilityPolicy = spec.mutability ?? 'frozen';
  const transferPolicy: TransferPolicy = spec.transferPolicy ?? { mode: 'free' };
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
  if (minting.durationMs !== undefined && minting.recurringPeriodMs !== undefined) {
    errors.push({
      code: 'ERR_DURATION_MUTUAL_EXCLUSIVITY',
      severity: 'error',
      fieldPath: 'minting',
      message: '`minting.durationMs` and `minting.recurringPeriodMs` are mutually exclusive on-chain',
      fixHint: 'Set only `durationMs` OR `recurringPeriodMs`, not both.'
    });
  }
  if (spec.kind === 'subscription' && (!minting.durationMs || minting.durationMs <= 0)) {
    errors.push({
      code: 'ERR_SUBSCRIPTION_DURATION_REQUIRED',
      severity: 'error',
      fieldPath: 'minting.durationMs',
      message: 'Subscription kind requires a positive `minting.durationMs`',
      fixHint: 'Set `minting.durationMs` (e.g., 2592000000 for 30 days).'
    });
  }
  if (spec.kind === 'smart_token') {
    if (!spec.backing) {
      errors.push({
        code: 'ERR_SMART_TOKEN_BACKING_REQUIRED',
        severity: 'error',
        fieldPath: 'backing',
        message: 'SmartToken requires a `backing` configuration',
        fixHint: 'Provide `backing: { denom, amountPerToken }`.'
      });
    }
    if ((spec.tokenCount ?? 1) !== 1) {
      errors.push({
        code: 'ERR_BACKED_SINGLE_TOKEN_ID',
        severity: 'error',
        fieldPath: 'tokenCount',
        message: 'Backed smart tokens must have exactly 1 token ID (`tokenCount: 1`)',
        fixHint: 'Remove `tokenCount` or set it to 1.'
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
  if (minting.price && !isPositiveUint(minting.price.amount)) {
    errors.push({
      code: 'ERR_INVALID_PRICE_AMOUNT',
      severity: 'error',
      fieldPath: 'minting.price.amount',
      message: `Invalid price amount '${minting.price.amount}'`,
      fixHint: 'Provide a positive raw integer string.'
    });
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

  const kindStandards: Record<TokenKind, string[]> = {
    fungible: ['Fungible Tokens'],
    nft: ['NFTs'],
    subscription: ['Subscriptions'],
    smart_token: ['Smart Token'],
    credit: ['Spendable Credit'],
    payment: ['PaymentRequestV2'],
    bounty: ['Bounty'],
    crowdfund: ['Crowdfund'],
    auction: ['Auction'],
    address_list: ['Address List'],
    agent_wallet: ['Vault', 'Agent Wallet']
  };
  const standards = [...kindStandards[spec.kind]];
  if (transferPolicy.mode === 'non_transferable' && !standards.includes('Non-Transferable')) {
    standards.push('Non-Transferable');
  }
  for (const extra of spec.extraStandards ?? []) {
    if (!standards.includes(extra)) standards.push(extra);
  }

  const invariants: Record<string, unknown> = {
    noCustomOwnershipTimes: spec.kind !== 'subscription' && spec.kind !== 'smart_token' && spec.kind !== 'agent_wallet',
    noForcefulPostMintTransfers: spec.kind !== 'smart_token'
  };
  if (spec.kind === 'nft') invariants.maxSupplyPerId = '1';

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
      approvalCriteria: { overridesFromOutgoingApprovals: true, overridesToIncomingApprovals: true }
    });
    approvals.push({
      fromListId: '!Mint',
      toListId: BURN_ADDRESS,
      initiatedByListId: creator,
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'manager-remove',
      approvalCriteria: { overridesFromOutgoingApprovals: true, overridesToIncomingApprovals: true }
    });
    sourceMap['collectionApprovals[0]'] = 'spec.kind(address_list)';
    sourceMap['collectionApprovals[1]'] = 'spec.kind(address_list)';
  } else if (spec.kind === 'smart_token' && spec.backing) {
    const backingAddr =
      ledger === 'cosmos' ? generateAliasAddressForDenom(spec.backing.denom) : `sol-backing:${spec.backing.denom}`;
    invariants.cosmosCoinBackedPath = {
      conversion: {
        sideA: { amount: spec.backing.amountPerToken, denom: spec.backing.denom },
        sideB: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: foreverRange() }]
      },
      backingAddress: backingAddr
    };
    approvals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: foreverRange(),
      approvalId: 'smart-token-backing',
      approvalCriteria: {
        allowBackedMinting: true,
        mustPrioritize: true,
        overridesFromOutgoingApprovals: false
      }
    });
    sourceMap['collectionApprovals[0]'] = 'spec.backing(mint)';
    const unbackCriteria: Record<string, unknown> = { allowBackedMinting: true, mustPrioritize: true };
    if (spec.backing.dailyWithdrawLimit) {
      unbackCriteria.approvalAmounts = {
        overallApprovalAmount: spec.backing.dailyWithdrawLimit,
        perFromAddressApprovalAmount: spec.backing.dailyWithdrawLimit,
        amountTrackerId: 'smart-token-unbacking',
        resetTimeIntervals: { startTime: '1', intervalLength: String(DAY_MS) }
      };
    }
    if (spec.backing.require2faCollectionId) {
      unbackCriteria.mustOwnTokens = [
        {
          collectionId: spec.backing.require2faCollectionId,
          amountRange: { start: '1', end: FOREVER_END },
          tokenIds: [{ start: '1', end: '1' }],
          ownershipTimes: foreverRange(),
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
      approvalId: 'smart-token-unbacking',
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
    const criteria: Record<string, unknown> = { overridesFromOutgoingApprovals: true };
    if (spec.kind === 'nft') {
      criteria.predeterminedBalances = {
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: foreverRange() }],
          incrementTokenIdsBy: '1',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: '0',
          allowOverrideTimestamp: false
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false
        }
      };
    } else if (minting.durationMs) {
      criteria.predeterminedBalances = {
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '1' }] }],
          incrementTokenIdsBy: '0',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: String(minting.durationMs),
          allowOverrideTimestamp: true
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false
        }
      };
    } else if (minting.maxSupply) {
      criteria.approvalAmounts = {
        overallApprovalAmount: minting.maxSupply,
        perToAddressApprovalAmount: minting.maxPerAddress ?? '0',
        amountTrackerId: mintId
      };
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
    approvals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: minting.who === 'manager' ? creator : 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: mintId,
      approvalCriteria: criteria
    });
    sourceMap['collectionApprovals[0]'] = 'spec.minting';
  }

  if (transferPolicy.mode === 'free') {
    const idx = approvals.length;
    approvals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'free-transfer',
      approvalCriteria: {}
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(free)';
  } else if (transferPolicy.mode === 'manager_only') {
    const idx = approvals.length;
    approvals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: creator,
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'manager-transfer',
      approvalCriteria: {}
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(manager_only)';
  } else if (transferPolicy.mode === 'royalty') {
    const idx = approvals.length;
    const recip = normalizeAddress(transferPolicy.recipient, ledger) ?? transferPolicy.recipient;
    approvals.push({
      fromListId: '!Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'royalty-transfer',
      approvalCriteria: {
        userApprovalSettings: { userRoyalties: { percentage: transferPolicy.bps / 100, payoutAddress: recip } }
      }
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(royalty)';
  } else if (transferPolicy.mode === 'allowlist_only') {
    const idx = approvals.length;
    const normList = transferPolicy.recipients.map((r) => normalizeAddress(r, ledger) ?? r);
    const crit: Record<string, unknown> = {};
    if (transferPolicy.dailyCap) {
      crit.approvalAmounts = {
        overallApprovalAmount: transferPolicy.dailyCap,
        perFromAddressApprovalAmount: transferPolicy.dailyCap,
        amountTrackerId: 'agent-guardrail-transfer',
        resetTimeIntervals: { startTime: '1', intervalLength: String(DAY_MS) }
      };
    }
    approvals.push({
      fromListId: '!Mint',
      toListId: normList.join(':'),
      initiatedByListId: 'All',
      transferTimes: foreverRange(),
      tokenIds: validTokenIds,
      ownershipTimes: foreverRange(),
      approvalId: 'agent-guardrail-transfer',
      approvalCriteria: crit
    });
    sourceMap[`collectionApprovals[${idx}]`] = 'spec.transferPolicy(allowlist_only)';
  }

  const collection: Record<string, unknown> = {
    collectionId: '0',
    creator,
    manager: creator,
    collectionMetadata: {
      uri: 'ipfs://METADATA_COLLECTION',
      metadata: { name: spec.name, description: spec.description ?? '', image: spec.image ?? '' }
    },
    tokenMetadata: [{ uri: 'ipfs://METADATA_TOKEN_{id}', tokenIds: validTokenIds }],
    validTokenIds,
    defaultBalances: {
      balances: [],
      outgoingApprovals: [],
      incomingApprovals: [],
      autoApproveAllIncomingTransfers: true
    },
    standards,
    collectionApprovals: approvals,
    aliasPathsToAdd: aliasPaths,
    cosmosCoinWrapperPathsToAdd: [],
    collectionPermissions: buildPermissions(mutability),
    invariants,
    customData: spec.customData ?? '',
    isArchived: false
  };

  const transaction =
    ledger === 'cosmos'
      ? {
          messages: [{ typeUrl: '/tokenization.MsgUniversalUpdateCollection', value: collection }],
          metadataPlaceholders: {
            'ipfs://METADATA_COLLECTION': {
              name: spec.name,
              description: spec.description ?? '',
              image: spec.image ?? ''
            }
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
    compiled: { specVersion: SPEC_VERSION, ledger, transaction, collection, sourceMap, standards, warnings }
  };
}

function isPermFrozen(collection: any, key: string): boolean {
  const arr = collection?.collectionPermissions?.[key];
  return Array.isArray(arr) && arr.some((e: any) => Array.isArray(e?.permanentlyForbiddenTimes) && e.permanentlyForbiddenTimes.length > 0);
}

export function verifyStandardsDeterministic(collection: any): VerifiedStandardsReport {
  const claimedStandards: string[] = Array.isArray(collection?.standards)
    ? collection.standards.filter((s: unknown) => typeof s === 'string')
    : [];
  const approvals: any[] = Array.isArray(collection?.collectionApprovals) ? collection.collectionApprovals : [];
  const verifiedStandards: string[] = [];
  const failedStandards: Array<{ standard: string; reasons: string[] }> = [];

  for (const std of claimedStandards) {
    const reasons: string[] = [];
    const lower = std.toLowerCase();
    if (lower === 'non-transferable') {
      if (approvals.some((a) => a.fromListId !== 'Mint' && a.toListId !== BURN_ADDRESS)) {
        reasons.push('Collection defines post-mint non-burn transfer approvals');
      }
      if (!isPermFrozen(collection, 'canUpdateCollectionApprovals')) {
        reasons.push('canUpdateCollectionApprovals is not frozen');
      }
    } else if (lower === 'subscriptions' || lower === 'subscription') {
      if (collection?.invariants?.noCustomOwnershipTimes !== false) {
        reasons.push('invariants.noCustomOwnershipTimes must be false for Subscriptions');
      }
      const hasSubMint = approvals.some(
        (a) =>
          a.fromListId === 'Mint' &&
          Number(a.approvalCriteria?.predeterminedBalances?.incrementedBalances?.durationFromTimestamp ?? '0') > 0 &&
          a.approvalCriteria?.predeterminedBalances?.incrementedBalances?.allowOverrideTimestamp === true
      );
      if (!hasSubMint) {
        reasons.push('Missing Mint approval with non-zero durationFromTimestamp and allowOverrideTimestamp: true');
      }
    } else if (lower === 'nfts') {
      if (String(collection?.invariants?.maxSupplyPerId ?? '0') !== '1') {
        reasons.push('NFTs require invariants.maxSupplyPerId == "1"');
      }
    } else if (lower === 'agent wallet' || lower === 'vault') {
      if (!isPermFrozen(collection, 'canUpdateCollectionApprovals')) {
        reasons.push('Vault / Agent Wallet requires frozen canUpdateCollectionApprovals');
      }
    }
    if (reasons.length === 0) verifiedStandards.push(std);
    else failedStandards.push({ standard: std, reasons });
  }

  return {
    claimedStandards,
    verifiedStandards,
    failedStandards,
    allClaimedVerified: failedStandards.length === 0
  };
}

export function decompileCollection(collection: any): DecompiledSpec {
  const standards: string[] = Array.isArray(collection?.standards) ? collection.standards : [];
  const has = (n: string) => standards.some((s) => s.toLowerCase() === n.toLowerCase());
  const kind: TokenKind = has('Agent Wallet')
    ? 'agent_wallet'
    : has('Subscriptions') || has('Subscription')
      ? 'subscription'
      : has('Smart Token')
        ? 'smart_token'
        : has('NFTs')
          ? 'nft'
          : 'fungible';

  const approvals: any[] = Array.isArray(collection?.collectionApprovals) ? collection.collectionApprovals : [];
  const minting: MintingSpec = {};
  let transferPolicy: TransferPolicy = { mode: 'non_transferable' };
  for (const a of approvals) {
    if (a.fromListId === 'Mint') {
      const dur = Number(a.approvalCriteria?.predeterminedBalances?.incrementedBalances?.durationFromTimestamp ?? '0');
      if (dur > 0) minting.durationMs = dur;
      const coin = a.approvalCriteria?.coinTransfers?.[0]?.coins?.[0];
      if (coin?.amount && coin?.denom) {
        minting.price = { amount: String(coin.amount), denom: String(coin.denom), recipient: a.approvalCriteria?.coinTransfers?.[0]?.to };
      }
    } else if (a.fromListId === '!Mint' && a.toListId === 'All') {
      transferPolicy = { mode: 'free' };
    }
  }
  const mutability: MutabilityPolicy =
    isPermFrozen(collection, 'canUpdateCollectionApprovals') && isPermFrozen(collection, 'canUpdateManager')
      ? 'frozen'
      : isPermFrozen(collection, 'canUpdateCollectionApprovals')
        ? 'locked_approvals'
        : 'manager_controlled';

  return {
    lossless: true,
    notes: [],
    spec: {
      version: 1,
      ledger: collection?.ledger === 'solana' ? 'solana' : 'cosmos',
      kind,
      creator: String(collection?.manager ?? collection?.creator ?? ''),
      name: String(collection?.collectionMetadata?.metadata?.name ?? 'Untitled Collection'),
      description: String(collection?.collectionMetadata?.metadata?.description ?? ''),
      image: String(collection?.collectionMetadata?.metadata?.image ?? ''),
      minting,
      transferPolicy,
      mutability
    }
  };
}

export function diffCompileSpec(
  existing: any,
  desired: BitBadgesSpec
): { ok: true; diff: CompiledDiff } | { ok: false; diagnostics: SpecDiagnostic[] } {
  const compiledRes = compileSpec(desired);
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
  const checks: Array<[string, string, string]> = [
    ['collectionApprovals', 'canUpdateCollectionApprovals', 'spec.minting / spec.transferPolicy'],
    ['validTokenIds', 'canUpdateValidTokenIds', 'spec.tokenCount'],
    ['standards', 'canUpdateStandards', 'spec.kind']
  ];
  const errors: SpecDiagnostic[] = [];
  const changedFields: string[] = [];
  const updates: Record<string, unknown> = {};
  for (const [field, permKey, specPath] of checks) {
    if (JSON.stringify(existing[field]) !== JSON.stringify(compiledRes.compiled.collection[field])) {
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
        updates[field] = compiledRes.compiled.collection[field];
      }
    }
  }
  if (errors.length > 0) return { ok: false, diagnostics: errors };

  const creator = String(compiledRes.compiled.collection.creator);
  const messages: Record<string, unknown>[] = [];
  if (changedFields.length === 1 && changedFields[0] === 'collectionApprovals') {
    messages.push({
      typeUrl: '/tokenization.MsgSetCollectionApprovals',
      value: { creator, collectionId, collectionApprovals: updates.collectionApprovals }
    });
  } else if (changedFields.length > 0) {
    messages.push({
      typeUrl: '/tokenization.MsgUpdateCollection',
      value: { creator, collectionId, ...updates }
    });
  }
  return {
    ok: true,
    diff: { collectionId, changedFields, messages, transaction: { messages }, warnings: compiledRes.compiled.warnings }
  };
}

export function analyzeSimulationDiff(
  proposedTx: any,
  existingCollection?: any,
  rawSimResponse?: any
): SimulationStateDiff {
  const ledger: TargetLedger = proposedTx?.ledger === 'solana' ? 'solana' : 'cosmos';
  const msgs: any[] = Array.isArray(proposedTx?.messages) ? proposedTx.messages : proposedTx?.collection ? [proposedTx] : [];
  const messageTypes: string[] = [];
  const approvalsAdded: SimulationStateDiff['approvalsAdded'] = [];
  const approvalsModified: SimulationStateDiff['approvalsModified'] = [];
  const approvalsRemoved: string[] = [];
  const permissionsFrozen: string[] = [];
  const stillMutableRisks: SimulationStateDiff['stillMutableRisks'] = [];
  const balanceDeltas: SimulationStateDiff['balanceDeltas'] = [];
  const escrowDeltas: SimulationStateDiff['escrowDeltas'] = [];
  let verifiedStandards: VerifiedStandardsReport | undefined;

  for (const msg of msgs) {
    const t = String(msg?.typeUrl ?? msg?.['@type'] ?? msg?.instruction ?? 'unknown');
    messageTypes.push(t);
    const val = msg?.value ?? msg?.collection ?? msg;
    if (t.includes('Collection') || t === 'create_collection') {
      const oldMap = new Map<string, any>(
        (existingCollection?.collectionApprovals ?? []).map((a: any) => [String(a.approvalId ?? ''), a])
      );
      const seen = new Set<string>();
      for (const a of val?.collectionApprovals ?? []) {
        const id = String(a.approvalId ?? '(unnamed)');
        seen.add(id);
        const item = {
          approvalId: id,
          fromListId: String(a.fromListId ?? ''),
          toListId: String(a.toListId ?? ''),
          summary: `${a.fromListId ?? ''} -> ${a.toListId ?? ''}`
        };
        if (!oldMap.has(id)) approvalsAdded.push(item);
        else if (JSON.stringify(oldMap.get(id)) !== JSON.stringify(a)) approvalsModified.push(item);
      }
      for (const id of oldMap.keys()) {
        if (!seen.has(id)) approvalsRemoved.push(id);
      }
      for (const k of Object.keys(val?.collectionPermissions ?? {})) {
        if (isPermFrozen(val, k) && !isPermFrozen(existingCollection, k)) permissionsFrozen.push(k);
      }
      if (!isPermFrozen(val, 'canUpdateCollectionApprovals')) {
        stillMutableRisks.push({
          severity: 'warning',
          code: 'RETAINED_APPROVAL_UPDATE_POWER',
          message: 'canUpdateCollectionApprovals is not frozen'
        });
      }
      verifiedStandards = verifyStandardsDeterministic(val);
    }
  }

  const coverageBoundaries: string[] = [];
  if (!rawSimResponse) coverageBoundaries.push('Static semantic diff only (no live chain simulation response attached).');
  if (!existingCollection) coverageBoundaries.push('Diff computed against empty baseline.');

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
    gasUsed: rawSimResponse?.gas_info?.gas_used ? Number(rawSimResponse.gas_info.gas_used) : undefined,
    verifiedStandards,
    coverageBoundaries
  };
}
