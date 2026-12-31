/**
 * Cross-Version Protocol & Proto Compatibility Framework.
 *
 * Allows the SDK, frontend, indexer, and tooling to develop and ship `v37+`
 * chain protobuf features while keeping mainnet targets safely locked to `v36`
 * (and switching to `v37` via a single protocol version toggle when the chain
 * upgrades).
 *
 * Anchored on the real `v36` -> `v37` protobuf additions in `bitbadgeschain`:
 * - `tokenization/challenges.proto`: `SignatureAlgorithm`,
 *   `MerkleChallenge.leafSignerAlgorithm`, `ETHSignatureChallenge.algorithm`,
 *   `ETHSignatureChallenge.bindTransferPayload`,
 *   `VotingChallenge.bindTransferPayload`, `VoteProof.transferDigest`
 * - `tokenization/tx.proto`: `MsgCastVote.transferDigest`
 * - `tokenization/collections.proto`: `TokenCollection.createdBlock`,
 *   `TokenCollection.createdTimestamp`, `TokenCollection.verifiedStandards`
 * - `tokenization/query.proto`: `tokenization.Query/ResolveDenom`,
 *   `QueryGetVoteRequest.transferDigest`, `QueryGetVotesRequest.transferDigest`
 *
 * @category Protocol Version
 */

import { createRegistry } from '@bufbuild/protobuf';
import { MsgExec as AuthzMsgExec } from '../proto/cosmos/authz/v1beta1/tx_pb.js';
import { MsgSubmitProposal as GovMsgSubmitProposal } from '../proto/cosmos/gov/v1/tx_pb.js';
import {
  MsgExec as GroupMsgExec,
  MsgSubmitProposal as GroupMsgSubmitProposal
} from '../proto/cosmos/group/v1/tx_pb.js';
import { TxBody as CosmosTxBody } from '../proto/cosmos/tx/v1beta1/tx_pb.js';
import { MsgExecuteUniversalUpdateCollection } from '../proto/managersplitter/tx_pb.js';
import { TokenCollection as ProtoTokenCollection } from '../proto/tokenization/collections_pb.js';
import {
  QueryGetVoteRequest as ProtoQueryGetVoteRequest,
  QueryGetVotesRequest as ProtoQueryGetVotesRequest,
  QueryResolveDenomRequest as ProtoQueryResolveDenomRequest,
  QueryResolveDenomResponse as ProtoQueryResolveDenomResponse
} from '../proto/tokenization/query_pb.js';
import {
  MsgCastVote as ProtoMsgCastVote,
  MsgCreateCollection as ProtoMsgCreateCollection,
  MsgSetCollectionApprovals as ProtoMsgSetCollectionApprovals,
  MsgSetIncomingApproval as ProtoMsgSetIncomingApproval,
  MsgSetOutgoingApproval as ProtoMsgSetOutgoingApproval,
  MsgUniversalUpdateCollection as ProtoMsgUniversalUpdateCollection,
  MsgUpdateCollection as ProtoMsgUpdateCollection,
  MsgUpdateUserApprovals as ProtoMsgUpdateUserApprovals
} from '../proto/tokenization/tx_pb.js';

export type ChainProtocolVersion = number;

/** Mainnet v36 chain protocol version. */
export const CHAIN_PROTOCOL_V36: ChainProtocolVersion = 36;

/** Upcoming v37 chain protocol version. */
export const CHAIN_PROTOCOL_V37: ChainProtocolVersion = 37;

/** Mainnet-safe default chain protocol version (`36`). */
export const DEFAULT_CHAIN_PROTOCOL_VERSION: ChainProtocolVersion = CHAIN_PROTOCOL_V36;

/** Latest chain protocol version defined by this SDK (`37`). */
export const LATEST_CHAIN_PROTOCOL_VERSION: ChainProtocolVersion = CHAIN_PROTOCOL_V37;

/**
 * Specification for a version-gated chain protocol feature.
 *
 * @category Protocol Version
 */
export interface ProtocolFeatureSpec<TId extends string = string> {
  readonly id: TId;
  readonly minVersion: ChainProtocolVersion;
  /** Canonical `MessageName.fieldName` protobuf fields introduced by this feature. */
  readonly protoFields: readonly string[];
  /** Optional gRPC / query service endpoints introduced by this feature (e.g. `tokenization.Query/ResolveDenom`). */
  readonly rpcEndpoints?: readonly string[];
  /** Optional Cosmos message type URLs introduced by this feature. */
  readonly msgTypeUrls?: readonly string[];
  readonly description: string;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

/**
 * Registry of version-gated BitBadges chain protocol features anchored on the
 * canonical `bitbadgeschain` protobuf definitions. Deeply frozen at runtime.
 *
 * @category Protocol Version
 */
export const PROTOCOL_FEATURES = deepFreeze({
  postQuantumChallengeSigs: {
    id: 'postQuantumChallengeSigs',
    minVersion: CHAIN_PROTOCOL_V37,
    protoFields: ['MerkleChallenge.leafSignerAlgorithm', 'ETHSignatureChallenge.algorithm'] as const,
    description:
      'Configurable challenge signature algorithms (NIST FIPS 204 ML-DSA-65 and explicit domain-separated ETH secp256k1) on MerkleChallenge and ETHSignatureChallenge.'
  },
  payloadBoundChallenges: {
    id: 'payloadBoundChallenges',
    minVersion: CHAIN_PROTOCOL_V37,
    protoFields: [
      'ETHSignatureChallenge.bindTransferPayload',
      'VotingChallenge.bindTransferPayload',
      'VoteProof.transferDigest',
      'MsgCastVote.transferDigest',
      'QueryGetVoteRequest.transferDigest',
      'QueryGetVotesRequest.transferDigest'
    ] as const,
    description:
      'Canonical transfer-payload binding (bindTransferPayload / transferDigest) for ETHSignatureChallenge, VotingChallenge, VoteProof, MsgCastVote, and vote queries.'
  },
  collectionVerifiedStandards: {
    id: 'collectionVerifiedStandards',
    minVersion: CHAIN_PROTOCOL_V37,
    protoFields: [
      'TokenCollection.createdBlock',
      'TokenCollection.createdTimestamp',
      'TokenCollection.verifiedStandards'
    ] as const,
    description:
      'Chain-computed collection creation metadata (createdBlock, createdTimestamp) and deterministically verified canonical standards (verifiedStandards) on TokenCollection.'
  },
  resolveDenomQuery: {
    id: 'resolveDenomQuery',
    minVersion: CHAIN_PROTOCOL_V37,
    protoFields: [
      'QueryResolveDenomRequest.denom',
      'QueryResolveDenomResponse.pathType',
      'QueryResolveDenomResponse.collectionId',
      'QueryResolveDenomResponse.baseDenom',
      'QueryResolveDenomResponse.matchedTokenId',
      'QueryResolveDenomResponse.wrapperPath',
      'QueryResolveDenomResponse.aliasPath'
    ] as const,
    rpcEndpoints: ['tokenization.Query/ResolveDenom'] as const,
    description: 'Query RPC resolving wrapped (badges:) and alias (badgeslp:) denoms to collection IDs and path metadata.'
  }
} as const satisfies Record<string, ProtocolFeatureSpec>);

export type ProtocolFeatureId = keyof typeof PROTOCOL_FEATURES;

/**
 * Compatibility enforcement mode for transaction & EIP-712 builders.
 *
 * - `'strict'`: throw `ProtocolVersionError` if any non-default field requires a higher chain version.
 * - `'strip'`: return a clean clone with unsupported fields omitted/reset before encoding.
 * - `'off'`: bypass protocol version validation and stripping.
 *
 * @category Protocol Version
 */
export type ProtocolCompatMode = 'strict' | 'strip' | 'off';

/**
 * Resolver interface used to unpack and re-serialize `google.protobuf.Any`
 * payloads (e.g. inside `MsgExec`, `MsgSubmitProposal`, or `TxBody`) without
 * creating circular module dependencies between `core/` and `transactions/`.
 *
 * @category Protocol Version
 */
export interface ProtoAnyResolver {
  /** Unpacks a `google.protobuf.Any` `(typeUrl, value)` pair into a protobuf `Message`, or `undefined` if unknown. */
  unpack(typeUrl: string, value: Uint8Array): unknown | undefined;
  /** Re-serializes a sanitized protobuf `Message` back to binary bytes, or `undefined` if unsupported. */
  pack(message: unknown, originalTypeUrl: string): Uint8Array | undefined;
}

/**
 * Creates a side-effect-free `ProtoAnyResolver` backed by a `@bufbuild/protobuf`
 * message registry (`findMessage`).
 *
 * @category Protocol Version
 */
export function createProtoAnyResolver(registry: {
  findMessage(typeName: string): { fromBinary(bytes: Uint8Array): unknown } | undefined;
}): ProtoAnyResolver {
  return {
    unpack(typeUrl: string, value: Uint8Array): unknown | undefined {
      const slashIdx = typeUrl.lastIndexOf('/');
      const typeName = slashIdx >= 0 ? typeUrl.slice(slashIdx + 1) : typeUrl;
      const msgType = registry.findMessage(typeName);
      if (!msgType) return undefined;
      try {
        return msgType.fromBinary(value);
      } catch {
        return undefined;
      }
    },
    pack(message: unknown): Uint8Array | undefined {
      if (message && typeof (message as { toBinary?: () => Uint8Array }).toBinary === 'function') {
        return (message as { toBinary: () => Uint8Array }).toBinary();
      }
      return undefined;
    }
  };
}

const DEFAULT_PROTOCOL_ANY_REGISTRY = createRegistry(
  ProtoMsgCastVote,
  ProtoMsgUniversalUpdateCollection,
  ProtoMsgCreateCollection,
  ProtoMsgUpdateCollection,
  ProtoMsgSetCollectionApprovals,
  ProtoMsgUpdateUserApprovals,
  ProtoMsgSetIncomingApproval,
  ProtoMsgSetOutgoingApproval,
  ProtoTokenCollection,
  ProtoQueryGetVoteRequest,
  ProtoQueryGetVotesRequest,
  ProtoQueryResolveDenomRequest,
  ProtoQueryResolveDenomResponse,
  AuthzMsgExec,
  GovMsgSubmitProposal,
  GroupMsgSubmitProposal,
  GroupMsgExec,
  MsgExecuteUniversalUpdateCollection,
  CosmosTxBody
);

/**
 * Side-effect-free default `google.protobuf.Any` resolver covering all v37-capable
 * tokenization messages and nested `Any`-bearing container messages (`MsgExec`,
 * `MsgSubmitProposal`, `MsgExecuteUniversalUpdateCollection`, `TxBody`).
 *
 * @category Protocol Version
 */
export const DEFAULT_PROTO_ANY_RESOLVER: ProtoAnyResolver = createProtoAnyResolver(DEFAULT_PROTOCOL_ANY_REGISTRY);

/**
 * Optional protocol compatibility configuration accepted by SDK transaction and
 * EIP-712 builders.
 *
 * @category Protocol Version
 */
export interface ProtocolCompatOptions {
  /** Target chain protocol version (e.g. `36` for mainnet v36, `37` for v37+). */
  protocolVersion?: ChainProtocolVersion;
  /** Compatibility handling mode (`'strict' | 'strip' | 'off'`). Defaults to `'strict'` when `protocolVersion` is explicitly provided, or `'off'` when neither is provided. */
  protocolCompatMode?: ProtocolCompatMode;
  /** Optional custom `google.protobuf.Any` resolver (defaults to `DEFAULT_PROTO_ANY_RESOLVER`; pass `null` to disable `Any` unpacking). */
  anyResolver?: ProtoAnyResolver | null;
}

/**
 * Machine-readable JSON-serializable manifest exported for downstream tools
 * (indexer, frontend, CI compatibility gates) to validate against the exact
 * SDK protocol registry. Deeply frozen at runtime.
 *
 * @category Protocol Version
 */
export interface ProtocolVersionManifest {
  readonly schemaVersion: 1;
  readonly defaultVersion: ChainProtocolVersion;
  readonly latestVersion: ChainProtocolVersion;
  readonly versions: {
    readonly v36: ChainProtocolVersion;
    readonly v37: ChainProtocolVersion;
  };
  readonly features: { readonly [K in ProtocolFeatureId]: (typeof PROTOCOL_FEATURES)[K] };
}

export const PROTOCOL_VERSION_MANIFEST: ProtocolVersionManifest = deepFreeze({
  schemaVersion: 1,
  defaultVersion: DEFAULT_CHAIN_PROTOCOL_VERSION,
  latestVersion: LATEST_CHAIN_PROTOCOL_VERSION,
  versions: {
    v36: CHAIN_PROTOCOL_V36,
    v37: CHAIN_PROTOCOL_V37
  },
  features: PROTOCOL_FEATURES
});

/**
 * Details of a single unsupported field detected in a payload for a given
 * target chain protocol version.
 *
 * @category Protocol Version
 */
export interface UnsupportedProtocolFieldViolation {
  /** Dot/bracket path within the inspected payload (e.g. `collectionApprovals[0].approvalCriteria.ethSignatureChallenges[0].bindTransferPayload`). */
  readonly fieldPath: string;
  /** Canonical `MessageName.fieldName` protobuf identifier. */
  readonly protoField: string;
  /** Protocol feature requiring a higher chain version. */
  readonly featureId: ProtocolFeatureId;
  /** Minimum chain protocol version required by this field. */
  readonly requiredVersion: ChainProtocolVersion;
  /** Target chain protocol version checked against. */
  readonly targetVersion: ChainProtocolVersion;
  /** Non-default value observed on the offending field. */
  readonly value: unknown;
}

/**
 * Thrown by `assertProtocolCompatible` (and strict-mode transaction / EIP-712
 * builders) when a payload contains non-default fields that require a newer
 * chain protocol version than the target chain supports.
 *
 * @category Protocol Version
 */
export class ProtocolVersionError extends Error {
  readonly targetVersion: ChainProtocolVersion;
  readonly requiredVersion: ChainProtocolVersion;
  readonly featureId: ProtocolFeatureId;
  readonly fieldPath: string;
  readonly protoField: string;
  readonly violations: readonly UnsupportedProtocolFieldViolation[];

  constructor(violations: readonly UnsupportedProtocolFieldViolation[], message?: string) {
    const first = violations[0];
    const defaultMessage = first
      ? `Chain protocol version v${first.targetVersion} does not support ${first.protoField} at "${first.fieldPath}" (feature "${first.featureId}" requires v${first.requiredVersion}+)${
          violations.length > 1 ? ` (+${violations.length - 1} more violation${violations.length - 1 === 1 ? '' : 's'})` : ''
        }`
      : 'Payload is not compatible with target chain protocol version';
    super(message ?? defaultMessage);
    this.name = 'ProtocolVersionError';
    this.targetVersion = first?.targetVersion ?? getDefaultChainProtocolVersion();
    this.requiredVersion = first?.requiredVersion ?? LATEST_CHAIN_PROTOCOL_VERSION;
    this.featureId = first?.featureId ?? 'payloadBoundChallenges';
    this.fieldPath = first?.fieldPath ?? '';
    this.protoField = first?.protoField ?? '';
    this.violations = Object.freeze([...violations]);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

// ---------------------------------------------------------------------------
// Runtime Global Default Protocol Version
// ---------------------------------------------------------------------------

let runtimeDefaultChainProtocolVersion: ChainProtocolVersion = DEFAULT_CHAIN_PROTOCOL_VERSION;
let runtimeDefaultChainProtocolVersionExplicitlyPinned = false;

function assertValidProtocolVersion(version: number, label = 'protocolVersion'): ChainProtocolVersion {
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new RangeError(`${label} must be a positive safe integer, received: ${String(version)}`);
  }
  return version;
}

function assertValidProtocolCompatMode(mode: unknown): ProtocolCompatMode {
  if (mode !== 'off' && mode !== 'strict' && mode !== 'strip') {
    throw new RangeError(`protocolCompatMode must be 'strict', 'strip', or 'off', received: ${String(mode)}`);
  }
  return mode;
}

/**
 * Returns the active runtime default chain protocol version.
 * Defaults to `DEFAULT_CHAIN_PROTOCOL_VERSION` (`36`).
 *
 * @category Protocol Version
 */
export function getDefaultChainProtocolVersion(): ChainProtocolVersion {
  return runtimeDefaultChainProtocolVersion;
}

/**
 * Returns `true` if the runtime default chain protocol version has been
 * explicitly pinned by a caller via `setDefaultChainProtocolVersion(...)`.
 * Explicit pins take precedence over status-based auto-syncing until
 * `resetDefaultChainProtocolVersion()` is called.
 *
 * @category Protocol Version
 */
export function isDefaultChainProtocolVersionPinned(): boolean {
  return runtimeDefaultChainProtocolVersionExplicitlyPinned;
}

/**
 * Explicitly sets and pins the runtime global default chain protocol version
 * (e.g. when an app or test forces `36` or `37`).
 *
 * Because this establishes an explicit pin, subsequent calls to
 * `syncProtocolVersionFromStatus(...)` (and `BitBadgesAPI.getStatus()` auto-sync)
 * will not overwrite it unless `{ force: true }` is passed or
 * `resetDefaultChainProtocolVersion()` is called.
 *
 * @category Protocol Version
 */
export function setDefaultChainProtocolVersion(version: ChainProtocolVersion): void {
  runtimeDefaultChainProtocolVersion = assertValidProtocolVersion(version, 'version');
  runtimeDefaultChainProtocolVersionExplicitlyPinned = true;
}

/**
 * Resets the runtime default chain protocol version back to
 * `DEFAULT_CHAIN_PROTOCOL_VERSION` (`36`) and clears any explicit pin.
 *
 * @category Protocol Version
 */
export function resetDefaultChainProtocolVersion(): void {
  runtimeDefaultChainProtocolVersion = DEFAULT_CHAIN_PROTOCOL_VERSION;
  runtimeDefaultChainProtocolVersionExplicitlyPinned = false;
}

// ---------------------------------------------------------------------------
// Status-Based Protocol Version Detection & Syncing
// ---------------------------------------------------------------------------

/**
 * Scheduled Cosmos `x/upgrade` plan metadata surfaced on `GET /api/v0/status`.
 *
 * @category Protocol Version
 */
export interface PendingUpgradeInfo {
  /** Cosmos upgrade plan name (e.g. `"v37"`). */
  name: string;
  /** Target chain block height at which the upgrade activates. */
  height: string | number;
}

/**
 * Minimal status response shape accepted by `syncProtocolVersionFromStatus` and
 * `detectAndSyncChainProtocolVersion`. Structurally compatible with
 * `GetStatusSuccessResponse` and raw `GET /api/v0/status` JSON payloads.
 *
 * @category Protocol Version
 */
export interface ProtocolVersionStatusInput {
  protocolVersion?: string | number | null;
  chainProtocolVersion?: string | number | null;
  pendingUpgrade?: PendingUpgradeInfo | null;
  outOfSync?: boolean | null;
}

/**
 * Minimal API client interface accepted by `detectAndSyncChainProtocolVersion`.
 * Structurally compatible with `BitBadgesAPI`.
 *
 * @category Protocol Version
 */
export interface ProtocolVersionStatusClient {
  getStatus(
    payload?: { withOutOfSyncCheck?: boolean; chain?: 'Thorchain' | 'BitBadges' },
    options?: { autoSyncProtocolVersion?: boolean }
  ): Promise<ProtocolVersionStatusInput>;
}

/**
 * Options for `syncProtocolVersionFromStatus` and `detectAndSyncChainProtocolVersion`.
 *
 * @category Protocol Version
 */
export interface SyncProtocolVersionOptions {
  /**
   * When `true`, overrides an explicit pin previously set via
   * `setDefaultChainProtocolVersion(...)`, `outOfSync: true` guards,
   * sub-baseline (`< 36`) floors, and monotonic downgrade guards.
   * Defaults to `false`.
   */
  force?: boolean;
  /**
   * When `true`, skips mutating module-global state in server/SSR environments
   * (`typeof window === 'undefined'`) to prevent cross-request leakage or
   * hydration mismatches. Defaults to `false` for explicit caller invocations.
   */
  clientOnly?: boolean;
  /**
   * When `true`, allows lowering the active runtime default protocol version
   * (e.g. `37 -> 36` when switching networks), while still rejecting
   * sub-baseline (`< 36`) versions unless `force: true` is also set.
   * Defaults to `false` so passive polling is monotonic and never flaps
   * `37 -> 36 -> 37` across nodes during a rolling upgrade.
   */
  allowDowngrade?: boolean;
}

/**
 * Result returned by `detectAndSyncChainProtocolVersion`.
 *
 * @category Protocol Version
 */
export interface DetectedChainProtocolVersionResult {
  /** Effective active SDK runtime default chain protocol version after syncing. */
  protocolVersion: ChainProtocolVersion;
  /** Parsed protocol version reported by `/api/v0/status`, if present and valid. */
  reportedProtocolVersion?: ChainProtocolVersion;
  /** Normalized pending scheduled on-chain upgrade plan reported by `/api/v0/status`, if any. */
  pendingUpgrade?: PendingUpgradeInfo;
  /** Whether a valid status-reported protocol version was applied to the runtime default. */
  synced: boolean;
  /** Whether an explicit pin (`setDefaultChainProtocolVersion`) is currently active. */
  pinned: boolean;
}

const MAX_UINT64 = 18446744073709551615n;
const POSITIVE_UINT64_STRING_RE = /^[1-9]\d{0,19}$/;

/**
 * Validates and clones a `pendingUpgrade` descriptor from `GET /api/v0/status`.
 * Returns `undefined` when absent, `null`, or malformed without throwing.
 *
 * @category Protocol Version
 */
export function parsePendingUpgradeInfo(raw: unknown): PendingUpgradeInfo | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as { name?: unknown; height?: unknown };
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) {
    return undefined;
  }
  const rawHeight = obj.height;
  if (typeof rawHeight === 'number') {
    if (!Number.isSafeInteger(rawHeight) || rawHeight < 1) {
      return undefined;
    }
    return { name, height: rawHeight };
  }
  if (typeof rawHeight === 'string') {
    const trimmed = rawHeight.trim();
    if (!POSITIVE_UINT64_STRING_RE.test(trimmed)) {
      return undefined;
    }
    if (BigInt(trimmed) > MAX_UINT64) {
      return undefined;
    }
    return { name, height: trimmed };
  }
  return undefined;
}

/**
 * Extracts and validates the active chain protocol version from a `/api/v0/status`
 * payload (`protocolVersion` takes precedence over `chainProtocolVersion`).
 * Returns `undefined` when absent or invalid without throwing.
 *
 * @category Protocol Version
 */
export function extractProtocolVersionFromStatus(
  status: ProtocolVersionStatusInput | null | undefined
): ChainProtocolVersion | undefined {
  if (!status || typeof status !== 'object' || Array.isArray(status)) {
    return undefined;
  }
  return (
    parseChainUpgradeVersion(status.protocolVersion) ??
    parseChainUpgradeVersion(status.chainProtocolVersion)
  );
}

/**
 * Syncs the SDK's runtime default chain protocol version from a `/api/v0/status`
 * payload (`status.protocolVersion` or fallback `status.chainProtocolVersion`).
 *
 * Safety guarantees:
 * - **Explicit pin precedence**: if a caller previously called
 *   `setDefaultChainProtocolVersion(v)`, this is a no-op unless `options.force`
 *   is `true`.
 * - **Out-of-sync guard**: skips syncing when `status.outOfSync === true`
 *   unless `options.force` is `true`.
 * - **Sub-baseline & monotonic downgrade protection**: rejects status versions
 *   below `DEFAULT_CHAIN_PROTOCOL_VERSION` (`36`) unless `options.force` is
 *   `true`, and does not downgrade below the current runtime default unless
 *   `options.allowDowngrade` or `options.force` is `true`.
 * - **Safe fallback**: if `status` is `null`/`undefined` or carries no valid
 *   positive integer version (e.g. legacy indexer), the current default (`36`
 *   initially) is preserved unchanged.
 * - **SSR safety**: pass `{ clientOnly: true }` to skip mutating module-global
 *   state when `typeof window === 'undefined'`.
 *
 * Returns the effective active runtime default chain protocol version.
 *
 * @category Protocol Version
 */
export function syncProtocolVersionFromStatus(
  status: ProtocolVersionStatusInput | null | undefined,
  options?: SyncProtocolVersionOptions
): ChainProtocolVersion {
  if (options?.clientOnly && typeof window === 'undefined') {
    return runtimeDefaultChainProtocolVersion;
  }
  if (runtimeDefaultChainProtocolVersionExplicitlyPinned && !options?.force) {
    return runtimeDefaultChainProtocolVersion;
  }
  if (!status || typeof status !== 'object' || Array.isArray(status)) {
    return runtimeDefaultChainProtocolVersion;
  }
  if (status.outOfSync === true && !options?.force) {
    return runtimeDefaultChainProtocolVersion;
  }
  const parsed = extractProtocolVersionFromStatus(status);
  if (parsed === undefined) {
    return runtimeDefaultChainProtocolVersion;
  }
  if (parsed < DEFAULT_CHAIN_PROTOCOL_VERSION && !options?.force) {
    return runtimeDefaultChainProtocolVersion;
  }
  if (parsed < runtimeDefaultChainProtocolVersion && !options?.allowDowngrade && !options?.force) {
    return runtimeDefaultChainProtocolVersion;
  }
  runtimeDefaultChainProtocolVersion = parsed;
  return runtimeDefaultChainProtocolVersion;
}

function isProtocolVersionStatusClient(
  input: ProtocolVersionStatusClient | ProtocolVersionStatusInput
): input is ProtocolVersionStatusClient {
  return typeof (input as ProtocolVersionStatusClient).getStatus === 'function';
}

/**
 * Detects the active chain protocol version from either a `BitBadgesAPI` client
 * (via `client.getStatus(undefined, { autoSyncProtocolVersion: false })`) or an
 * already-fetched status payload, and syncs the SDK's runtime default chain
 * protocol version while honoring explicit pins, `outOfSync` guards,
 * monotonic/sub-baseline guards, and optional SSR guards.
 *
 * Fail-open: if `client.getStatus()` throws or returns no valid protocol
 * version, preserves the current default (`36` initially) without throwing
 * unless `options.throwOnError` is `true`.
 *
 * @category Protocol Version
 */
export async function detectAndSyncChainProtocolVersion(
  apiClientOrStatus: ProtocolVersionStatusClient | ProtocolVersionStatusInput | null | undefined,
  options?: SyncProtocolVersionOptions & { throwOnError?: boolean }
): Promise<DetectedChainProtocolVersionResult> {
  let status: ProtocolVersionStatusInput | null | undefined;

  if (Array.isArray(apiClientOrStatus)) {
    status = undefined;
  } else if (
    apiClientOrStatus &&
    typeof apiClientOrStatus === 'object' &&
    isProtocolVersionStatusClient(apiClientOrStatus)
  ) {
    try {
      status = await apiClientOrStatus.getStatus(undefined, { autoSyncProtocolVersion: false });
    } catch (error) {
      if (options?.throwOnError) {
        throw error;
      }
      return {
        protocolVersion: runtimeDefaultChainProtocolVersion,
        synced: false,
        pinned: runtimeDefaultChainProtocolVersionExplicitlyPinned
      };
    }
  } else {
    status = apiClientOrStatus;
  }

  const reportedProtocolVersion = extractProtocolVersionFromStatus(status);
  const pendingUpgrade =
    status && typeof status === 'object' && !Array.isArray(status)
      ? parsePendingUpgradeInfo(status.pendingUpgrade)
      : undefined;
  const wasBlockedByClientOnly = Boolean(options?.clientOnly && typeof window === 'undefined');
  const wasBlockedByPin = runtimeDefaultChainProtocolVersionExplicitlyPinned && !options?.force;
  const wasBlockedByOutOfSync = Boolean(
    status && typeof status === 'object' && !Array.isArray(status) && status.outOfSync === true && !options?.force
  );
  const wasBlockedBySubBaseline =
    reportedProtocolVersion !== undefined &&
    reportedProtocolVersion < DEFAULT_CHAIN_PROTOCOL_VERSION &&
    !options?.force;
  const wasBlockedByDowngrade =
    reportedProtocolVersion !== undefined &&
    reportedProtocolVersion < runtimeDefaultChainProtocolVersion &&
    !options?.allowDowngrade &&
    !options?.force;
  const effectiveVersion = syncProtocolVersionFromStatus(status, options);
  const synced =
    reportedProtocolVersion !== undefined &&
    !wasBlockedByClientOnly &&
    !wasBlockedByPin &&
    !wasBlockedByOutOfSync &&
    !wasBlockedBySubBaseline &&
    !wasBlockedByDowngrade;

  return {
    protocolVersion: effectiveVersion,
    ...(reportedProtocolVersion !== undefined ? { reportedProtocolVersion } : {}),
    ...(pendingUpgrade !== undefined ? { pendingUpgrade } : {}),
    synced,
    pinned: runtimeDefaultChainProtocolVersionExplicitlyPinned
  };
}

// ---------------------------------------------------------------------------
// Version Parsing & Feature Capability Queries
// ---------------------------------------------------------------------------

const UPGRADE_VERSION_RE = /^[vV]?(\d+)(?:\.\d+)*(?:[-+][A-Za-z0-9.-]+)?$/;

/**
 * Parses a Cosmos chain upgrade name or protocol version number into its
 * numeric major protocol version without throwing.
 *
 * Examples:
 * - `"v36"` -> `36`
 * - `"v37"` -> `37`
 * - `"v37.1"` -> `37`
 * - `"v37.2-rc1"` -> `37`
 * - `"37"` -> `37`
 * - `37` -> `37`
 * - `null`, `undefined`, `""`, `"invalid"`, `0`, `-1`, `NaN` -> `undefined`
 *
 * @category Protocol Version
 */
export function parseChainUpgradeVersion(input: string | number | null | undefined): number | undefined {
  if (input === null || input === undefined) {
    return undefined;
  }
  if (typeof input === 'number') {
    return Number.isSafeInteger(input) && input >= 1 ? input : undefined;
  }
  if (typeof input !== 'string') {
    return undefined;
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return undefined;
  }
  const match = UPGRADE_VERSION_RE.exec(trimmed);
  if (!match) {
    return undefined;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

/**
 * Returns `true` if `feature` is supported on `version` (defaults to
 * `getDefaultChainProtocolVersion()`).
 *
 * @category Protocol Version
 */
export function supportsProtocolFeature(feature: ProtocolFeatureId, version?: ChainProtocolVersion): boolean {
  const effectiveVersion = version !== undefined ? version : getDefaultChainProtocolVersion();
  if (typeof effectiveVersion !== 'number' || !Number.isFinite(effectiveVersion)) {
    return false;
  }
  const spec = PROTOCOL_FEATURES[feature];
  if (!spec) {
    return false;
  }
  return effectiveVersion >= spec.minVersion;
}

/**
 * Returns all `ProtocolFeatureId`s supported on the given `version`.
 *
 * @category Protocol Version
 */
export function getProtocolFeaturesForVersion(version: ChainProtocolVersion): ProtocolFeatureId[] {
  if (typeof version !== 'number' || !Number.isFinite(version)) {
    return [];
  }
  return (Object.keys(PROTOCOL_FEATURES) as ProtocolFeatureId[]).filter(
    (featureId) => version >= PROTOCOL_FEATURES[featureId].minVersion
  );
}

// ---------------------------------------------------------------------------
// Field-Level Protocol Version Guard & Sanitizer
// ---------------------------------------------------------------------------

interface ProtobufLikeMessage {
  getType(): { readonly typeName: string };
  toBinary(): Uint8Array;
  clone(): unknown;
}

interface ProtobufAnyLike {
  typeUrl: string;
  value: Uint8Array;
}

function isProtobufMessage(value: unknown): value is ProtobufLikeMessage {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as ProtobufLikeMessage).getType === 'function' &&
    typeof (value as ProtobufLikeMessage).toBinary === 'function' &&
    typeof (value as ProtobufLikeMessage).clone === 'function'
  );
}

function isProtobufAnyObject(obj: Record<string, unknown>, typeName: string | undefined): obj is Record<string, unknown> & ProtobufAnyLike {
  if (typeName === 'google.protobuf.Any') {
    return typeof obj.typeUrl === 'string' && obj.value instanceof Uint8Array;
  }
  return (
    typeof obj.typeUrl === 'string' &&
    obj.typeUrl.includes('/') &&
    obj.value instanceof Uint8Array
  );
}

function getMessageTypeName(obj: Record<string, unknown>): string | undefined {
  if (isProtobufMessage(obj)) {
    try {
      return obj.getType()?.typeName;
    } catch {
      return undefined;
    }
  }
  const ctorName = obj.constructor?.name;
  if (ctorName && ctorName !== 'Object' && ctorName !== 'Array') {
    return ctorName;
  }
  return undefined;
}

function isDefaultSignatureAlgorithm(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === 0 ||
    value === '0' ||
    value === '' ||
    value === 'SIGNATURE_ALGORITHM_UNSPECIFIED' ||
    value === 'UNSPECIFIED'
  );
}

const UNAMBIGUOUS_NON_DEFAULT_SIGNATURE_ALGORITHM_NAMES = new Set<unknown>([
  'SIGNATURE_ALGORITHM_ETH_SECP256K1',
  'SIGNATURE_ALGORITHM_ML_DSA_65'
]);

const RECOGNIZED_NON_DEFAULT_SIGNATURE_ALGORITHMS = new Set<unknown>([
  1,
  2,
  '1',
  '2',
  'SIGNATURE_ALGORITHM_ETH_SECP256K1',
  'SIGNATURE_ALGORITHM_ML_DSA_65',
  'ETH_SECP256K1',
  'ML_DSA_65'
]);

function isDefaultBool(value: unknown): boolean {
  return value === undefined || value === null || value === false || value === 0 || value === '' || value === 'false';
}

function isDefaultString(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function isDefaultUint64(value: unknown): boolean {
  return value === undefined || value === null || value === 0 || value === 0n || value === '0' || value === '';
}

function isDefaultStringArray(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  // Non-array values (e.g. VerifiedStandardsReport objects in builder diff results)
  // are not TokenCollection.verifiedStandards repeated-string proto fields.
  return true;
}

function hasAnyKey(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      return true;
    }
  }
  return false;
}

function isExplicitEthSignatureChallengeContext(
  obj: Record<string, unknown>,
  typeName: string | undefined,
  parentPath: string
): boolean {
  if (typeName && /(?:^|\.)ETHSignatureChallenge$/.test(typeName)) {
    return true;
  }
  if (/(?:^|\.)(?:ethSignatureChallenges|eth_signature_challenges)(?:\[\d+\])?$/.test(parentPath)) {
    return true;
  }
  return hasAnyKey(obj, [
    'challengeTrackerId',
    'challenge_tracker_id',
    'bindTransferPayload',
    'bind_transfer_payload'
  ]);
}

function isVotingChallengeContext(
  obj: Record<string, unknown>,
  typeName: string | undefined,
  parentPath: string
): boolean {
  if (typeName && /(?:^|\.)VotingChallenge$/.test(typeName)) {
    return true;
  }
  if (/(?:^|\.)(?:votingChallenges|voting_challenges)(?:\[\d+\])?$/.test(parentPath)) {
    return true;
  }
  return hasAnyKey(obj, [
    'voters',
    'quorumThreshold',
    'quorum_threshold',
    'resetAfterExecution',
    'reset_after_execution',
    'delayAfterQuorum',
    'delay_after_quorum',
    'proposalId',
    'proposal_id'
  ]);
}

const TOKEN_COLLECTION_MARKER_KEYS = [
  'collectionApprovals',
  'collection_approvals',
  'validTokenIds',
  'valid_token_ids',
  'defaultBalances',
  'default_balances',
  'standards',
  'manager',
  'balancesType',
  'balances_type',
  'collectionPermissions',
  'collection_permissions',
  'collectionMetadata',
  'collection_metadata',
  'tokenMetadata',
  'token_metadata',
  'cosmosCoinWrapperPaths',
  'cosmos_coin_wrapper_paths',
  'aliasPaths',
  'alias_paths'
] as const;

function isTokenCollectionContext(
  obj: Record<string, unknown>,
  typeName: string | undefined,
  parentPath: string
): boolean {
  if (typeName && /(?:^|\.)(?:TokenCollection|BitBadgesCollection|CollectionDoc)$/.test(typeName)) {
    return true;
  }
  if (/(?:^|\.)(?:collection|collections|tokenCollection|tokenCollections|token_collection|token_collections)(?:\[\d+\])?$/.test(parentPath)) {
    return true;
  }
  return hasAnyKey(obj, ['collectionId', 'collection_id']) && hasAnyKey(obj, TOKEN_COLLECTION_MARKER_KEYS);
}

function resolveTransferDigestProtoField(
  obj: Record<string, unknown>,
  typeName: string | undefined,
  parentPath: string
): string {
  if (typeName) {
    if (/(?:^|\.)VoteProof$/.test(typeName)) return 'VoteProof.transferDigest';
    if (/(?:^|\.)QueryGetVoteRequest$/.test(typeName)) return 'QueryGetVoteRequest.transferDigest';
    if (/(?:^|\.)QueryGetVotesRequest$/.test(typeName)) return 'QueryGetVotesRequest.transferDigest';
    if (/(?:^|\.)MsgCastVote$/.test(typeName)) return 'MsgCastVote.transferDigest';
  }
  if (/(?:^|\.)(?:voteProofs|vote_proofs|votes)(?:\[\d+\])?$/.test(parentPath)) {
    return 'VoteProof.transferDigest';
  }
  if (hasAnyKey(obj, ['votedAt', 'voted_at', 'voter']) && !hasAnyKey(obj, ['creator'])) {
    return 'VoteProof.transferDigest';
  }
  return 'MsgCastVote.transferDigest';
}

interface MatchedFieldRule {
  readonly featureId: ProtocolFeatureId;
  readonly minVersion: ChainProtocolVersion;
  readonly protoField: string;
}

const QUERY_RESOLVE_DENOM_RESPONSE_FIELDS: Record<string, { protoField: string; kind: 'string' | 'message' }> = {
  pathType: { protoField: 'QueryResolveDenomResponse.pathType', kind: 'string' },
  path_type: { protoField: 'QueryResolveDenomResponse.pathType', kind: 'string' },
  collectionId: { protoField: 'QueryResolveDenomResponse.collectionId', kind: 'string' },
  collection_id: { protoField: 'QueryResolveDenomResponse.collectionId', kind: 'string' },
  baseDenom: { protoField: 'QueryResolveDenomResponse.baseDenom', kind: 'string' },
  base_denom: { protoField: 'QueryResolveDenomResponse.baseDenom', kind: 'string' },
  matchedTokenId: { protoField: 'QueryResolveDenomResponse.matchedTokenId', kind: 'string' },
  matched_token_id: { protoField: 'QueryResolveDenomResponse.matchedTokenId', kind: 'string' },
  wrapperPath: { protoField: 'QueryResolveDenomResponse.wrapperPath', kind: 'message' },
  wrapper_path: { protoField: 'QueryResolveDenomResponse.wrapperPath', kind: 'message' },
  aliasPath: { protoField: 'QueryResolveDenomResponse.aliasPath', kind: 'message' },
  alias_path: { protoField: 'QueryResolveDenomResponse.aliasPath', kind: 'message' }
};

function matchFieldRule(
  key: string,
  value: unknown,
  obj: Record<string, unknown>,
  typeName: string | undefined,
  parentPath: string,
  targetVersion: ChainProtocolVersion,
  includeDefaults: boolean
): MatchedFieldRule | undefined {
  // 1. MerkleChallenge.leafSignerAlgorithm (v37)
  if (key === 'leafSignerAlgorithm' || key === 'leaf_signer_algorithm') {
    const spec = PROTOCOL_FEATURES.postQuantumChallengeSigs;
    if (targetVersion < spec.minVersion && (includeDefaults || !isDefaultSignatureAlgorithm(value))) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'MerkleChallenge.leafSignerAlgorithm'
      };
    }
    return undefined;
  }

  // 2. ETHSignatureChallenge.algorithm (v37)
  if (key === 'algorithm') {
    const spec = PROTOCOL_FEATURES.postQuantumChallengeSigs;
    if (targetVersion >= spec.minVersion) {
      return undefined;
    }
    const isExplicitEthChallenge = isExplicitEthSignatureChallengeContext(obj, typeName, parentPath);
    if (isExplicitEthChallenge) {
      if (includeDefaults || !isDefaultSignatureAlgorithm(value)) {
        return {
          featureId: spec.id,
          minVersion: spec.minVersion,
          protoField: 'ETHSignatureChallenge.algorithm'
        };
      }
      return undefined;
    }

    // Heuristic signer-only context: only match recognized SignatureAlgorithm values
    if (hasAnyKey(obj, ['signer'])) {
      if (
        RECOGNIZED_NON_DEFAULT_SIGNATURE_ALGORITHMS.has(value) ||
        (includeDefaults && value === 'SIGNATURE_ALGORITHM_UNSPECIFIED')
      ) {
        return {
          featureId: spec.id,
          minVersion: spec.minVersion,
          protoField: 'ETHSignatureChallenge.algorithm'
        };
      }
      return undefined;
    }

    // Outside any ETHSignatureChallenge context: ONLY trigger on unambiguous enum string names
    if (
      UNAMBIGUOUS_NON_DEFAULT_SIGNATURE_ALGORITHM_NAMES.has(value) ||
      (includeDefaults && value === 'SIGNATURE_ALGORITHM_UNSPECIFIED')
    ) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'ETHSignatureChallenge.algorithm'
      };
    }
    return undefined;
  }

  // 3. ETHSignatureChallenge.bindTransferPayload / VotingChallenge.bindTransferPayload (v37)
  if (key === 'bindTransferPayload' || key === 'bind_transfer_payload') {
    const spec = PROTOCOL_FEATURES.payloadBoundChallenges;
    if (targetVersion < spec.minVersion && (includeDefaults || !isDefaultBool(value))) {
      const protoField = isVotingChallengeContext(obj, typeName, parentPath)
        ? 'VotingChallenge.bindTransferPayload'
        : 'ETHSignatureChallenge.bindTransferPayload';
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField
      };
    }
    return undefined;
  }

  // 4. VoteProof.transferDigest / MsgCastVote.transferDigest / QueryGetVote(s)Request.transferDigest (v37)
  if (key === 'transferDigest' || key === 'transfer_digest') {
    const spec = PROTOCOL_FEATURES.payloadBoundChallenges;
    if (targetVersion < spec.minVersion && (includeDefaults || !isDefaultString(value))) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: resolveTransferDigestProtoField(obj, typeName, parentPath)
      };
    }
    return undefined;
  }

  // 5. TokenCollection.createdBlock (v37) — strictly scoped to TokenCollection context
  if (key === 'createdBlock' || key === 'created_block') {
    const spec = PROTOCOL_FEATURES.collectionVerifiedStandards;
    if (
      targetVersion < spec.minVersion &&
      isTokenCollectionContext(obj, typeName, parentPath) &&
      (includeDefaults || !isDefaultUint64(value))
    ) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'TokenCollection.createdBlock'
      };
    }
    return undefined;
  }

  // 6. TokenCollection.createdTimestamp (v37) — strictly scoped to TokenCollection context
  if (key === 'createdTimestamp' || key === 'created_timestamp') {
    const spec = PROTOCOL_FEATURES.collectionVerifiedStandards;
    if (
      targetVersion < spec.minVersion &&
      isTokenCollectionContext(obj, typeName, parentPath) &&
      (includeDefaults || !isDefaultUint64(value))
    ) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'TokenCollection.createdTimestamp'
      };
    }
    return undefined;
  }

  // 7. TokenCollection.verifiedStandards (v37) — strictly scoped to TokenCollection context
  if (key === 'verifiedStandards' || key === 'verified_standards') {
    const spec = PROTOCOL_FEATURES.collectionVerifiedStandards;
    if (
      targetVersion < spec.minVersion &&
      isTokenCollectionContext(obj, typeName, parentPath) &&
      (includeDefaults ? Array.isArray(value) || value === undefined || value === null : !isDefaultStringArray(value))
    ) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'TokenCollection.verifiedStandards'
      };
    }
    return undefined;
  }

  // 8. QueryResolveDenomRequest / QueryResolveDenomResponse (v37)
  if (typeName && /(?:^|\.)QueryResolveDenomRequest$/.test(typeName) && key === 'denom') {
    const spec = PROTOCOL_FEATURES.resolveDenomQuery;
    if (targetVersion < spec.minVersion && (includeDefaults || !isDefaultString(value))) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'QueryResolveDenomRequest.denom'
      };
    }
  }
  if (typeName && /(?:^|\.)QueryResolveDenomResponse$/.test(typeName)) {
    const spec = PROTOCOL_FEATURES.resolveDenomQuery;
    const fieldSpec = Object.prototype.hasOwnProperty.call(QUERY_RESOLVE_DENOM_RESPONSE_FIELDS, key)
      ? QUERY_RESOLVE_DENOM_RESPONSE_FIELDS[key]
      : undefined;
    if (fieldSpec && targetVersion < spec.minVersion) {
      const isNonDefault =
        fieldSpec.kind === 'message'
          ? value !== null && value !== undefined
          : !isDefaultString(value);
      if (includeDefaults || isNonDefault) {
        return {
          featureId: spec.id,
          minVersion: spec.minVersion,
          protoField: fieldSpec.protoField
        };
      }
    }
  }

  return undefined;
}

function getParentContextBucket(parentPath: string): string {
  if (/(?:^|\.)(?:ethSignatureChallenges|eth_signature_challenges)(?:\[\d+\])?$/.test(parentPath)) return 'eth';
  if (/(?:^|\.)(?:votingChallenges|voting_challenges)(?:\[\d+\])?$/.test(parentPath)) return 'vote';
  if (/(?:^|\.)(?:voteProofs|vote_proofs|votes)(?:\[\d+\])?$/.test(parentPath)) return 'voteProof';
  if (/(?:^|\.)(?:collection|collections|tokenCollection|tokenCollections|token_collection|token_collections)(?:\[\d+\])?$/.test(parentPath)) {
    return 'collection';
  }
  return '';
}

function joinFieldPath(parentPath: string, key: string): string {
  return parentPath ? `${parentPath}.${key}` : key;
}

function joinIndexPath(parentPath: string, index: number): string {
  return `${parentPath}[${index}]`;
}

function isOpaqueObject(value: object): boolean {
  return (
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  );
}

/**
 * Walks an arbitrary transaction, message, challenge, or collection payload
 * (with cycle protection, O(V + E) DAG memoization, `google.protobuf.Any`
 * unpacking, and zero mutation) and returns all non-default fields whose
 * minimum required protocol version exceeds `targetVersion`.
 *
 * Default / zero / falsy values (`false`, `""`, `0`, `0n`, `[]`, `undefined`,
 * `"SIGNATURE_ALGORITHM_UNSPECIFIED"`) are always considered backwards-safe.
 *
 * @category Protocol Version
 */
export function findUnsupportedProtocolFields(
  payload: unknown,
  targetVersion: ChainProtocolVersion = getDefaultChainProtocolVersion(),
  options?: { anyResolver?: ProtoAnyResolver | null }
): UnsupportedProtocolFieldViolation[] {
  const version = assertValidProtocolVersion(targetVersion, 'targetVersion');
  const resolver = options?.anyResolver === undefined ? DEFAULT_PROTO_ANY_RESOLVER : options.anyResolver;
  const violations: UnsupportedProtocolFieldViolation[] = [];
  // Memoizes visited objects per parent-context bucket for O(V + E) traversal
  // across cycles and shared-reference diamond DAGs.
  const visitedByContext = new WeakMap<object, Set<string>>();

  const walk = (node: unknown, currentPath: string): void => {
    if (node === null || node === undefined || typeof node !== 'object') {
      return;
    }
    if (isOpaqueObject(node)) {
      return;
    }

    const ctxBucket = getParentContextBucket(currentPath);
    let seenBuckets = visitedByContext.get(node);
    if (seenBuckets) {
      if (seenBuckets.has(ctxBucket)) {
        return;
      }
      seenBuckets.add(ctxBucket);
    } else {
      seenBuckets = new Set<string>([ctxBucket]);
      visitedByContext.set(node, seenBuckets);
    }

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], joinIndexPath(currentPath, i));
      }
      return;
    }

    if (node instanceof Map) {
      for (const [k, v] of node.entries()) {
        walk(v, joinFieldPath(currentPath, String(k)));
      }
      return;
    }

    if (node instanceof Set) {
      let idx = 0;
      for (const item of node.values()) {
        walk(item, joinIndexPath(currentPath, idx++));
      }
      return;
    }

    const obj = node as Record<string, unknown>;
    const typeName = getMessageTypeName(obj);

    // Unpack google.protobuf.Any (e.g. MsgExec, MsgSubmitProposal, TxBody)
    if (resolver && isProtobufAnyObject(obj, typeName)) {
      const unpacked = resolver.unpack(obj.typeUrl, obj.value);
      if (unpacked !== undefined) {
        walk(unpacked, joinFieldPath(currentPath, 'value'));
      }
      return;
    }

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      const fieldPath = joinFieldPath(currentPath, key);
      const matched = matchFieldRule(key, val, obj, typeName, currentPath, version, false);
      if (matched) {
        violations.push({
          fieldPath,
          protoField: matched.protoField,
          featureId: matched.featureId,
          requiredVersion: matched.minVersion,
          targetVersion: version,
          value: val
        });
        continue;
      }
      if (val !== null && typeof val === 'object') {
        walk(val, fieldPath);
      }
    }
  };

  walk(payload, '');
  return violations;
}

/**
 * Asserts that `payload` contains no non-default fields requiring a chain
 * protocol version higher than `targetVersion`. Throws `ProtocolVersionError`
 * on the first (and all) detected incompatibilities.
 *
 * @category Protocol Version
 */
export function assertProtocolCompatible(
  payload: unknown,
  targetVersion: ChainProtocolVersion = getDefaultChainProtocolVersion(),
  options?: { anyResolver?: ProtoAnyResolver | null }
): void {
  const violations = findUnsupportedProtocolFields(payload, targetVersion, options);
  if (violations.length > 0) {
    throw new ProtocolVersionError(violations);
  }
}

function resetProtoFieldToZero(target: Record<string, unknown>, key: string, currentValue: unknown): void {
  if (typeof currentValue === 'boolean') {
    target[key] = false;
  } else if (typeof currentValue === 'string') {
    target[key] = '';
  } else if (typeof currentValue === 'number') {
    target[key] = 0;
  } else if (typeof currentValue === 'bigint') {
    target[key] = 0n;
  } else if (Array.isArray(currentValue)) {
    target[key] = [];
  } else if (currentValue !== null && typeof currentValue === 'object') {
    // Nested protobuf sub-message (e.g. wrapperPath, aliasPath)
    target[key] = undefined;
  } else {
    delete target[key];
  }
}

function cloneTypedArray(view: ArrayBufferView): ArrayBufferView {
  // Preserve Node Buffer instances without importing 'node:buffer' (browser-safe).
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(view)) {
    return Buffer.from(view);
  }
  const sliced = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
  if (view instanceof DataView) {
    return new DataView(sliced);
  }
  if (view instanceof Uint8Array) {
    return new Uint8Array(sliced);
  }
  const Ctor = view.constructor as new (buf: ArrayBufferLike) => ArrayBufferView;
  return new Ctor(sliced);
}

function defineOwnDataProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  });
}

/**
 * Returns a non-mutating deep clone of `payload` with all fields requiring a
 * protocol version higher than `targetVersion` stripped:
 * - On plain objects / SDK classes (including raw Amino JSON): higher-version
 *   proto keys are omitted even if they hold explicit zero/default values so
 *   EIP-712 type generation never emits extra `v37` fields on `v36`.
 * - On `@bufbuild/protobuf` `Message` instances: unsupported fields are reset
 *   to proto3 zero defaults so wire encoding and Amino/EIP-712 output omit them.
 * - On `google.protobuf.Any` envelopes: inner messages are unpacked, sanitized,
 *   and re-serialized via the registered `ProtoAnyResolver`.
 *
 * Caller input `payload` is never mutated. Circular references and Node
 * `Buffer` instances are preserved safely, and `__proto__` own keys never
 * mutate object prototypes.
 *
 * @category Protocol Version
 */
export function sanitizeForProtocolVersion<T>(
  payload: T,
  targetVersion: ChainProtocolVersion = getDefaultChainProtocolVersion(),
  options?: { anyResolver?: ProtoAnyResolver | null }
): T {
  const version = assertValidProtocolVersion(targetVersion, 'targetVersion');
  const resolver = options?.anyResolver === undefined ? DEFAULT_PROTO_ANY_RESOLVER : options.anyResolver;
  // Keyed by (node, parentContextBucket) so a shared object referenced in both a
  // context-sensitive path (e.g. ethSignatureChallenges) and an unrelated path is
  // sanitized accurately for each context while still preserving cycles.
  const seenByContext = new WeakMap<object, Map<string, unknown>>();

  const cloneAndSanitize = (node: unknown, currentPath: string): unknown => {
    if (node === null || node === undefined || typeof node !== 'object') {
      return node;
    }

    if (node instanceof Date) {
      return new Date(node.getTime());
    }
    if (node instanceof RegExp) {
      return new RegExp(node.source, node.flags);
    }
    if (node instanceof ArrayBuffer) {
      return node.slice(0);
    }
    if (ArrayBuffer.isView(node)) {
      return cloneTypedArray(node);
    }

    const ctxBucket = getParentContextBucket(currentPath);
    let seenForNode = seenByContext.get(node);
    if (seenForNode?.has(ctxBucket)) {
      return seenForNode.get(ctxBucket);
    }
    const remember = (clonedVal: unknown): void => {
      if (!seenForNode) {
        seenForNode = new Map<string, unknown>();
        seenByContext.set(node, seenForNode);
      }
      seenForNode.set(ctxBucket, clonedVal);
    };

    if (Array.isArray(node)) {
      const out: unknown[] = [];
      const proto = Object.getPrototypeOf(node);
      if (proto !== Array.prototype) {
        Object.setPrototypeOf(out, proto);
      }
      remember(out);
      for (let i = 0; i < node.length; i++) {
        out.push(cloneAndSanitize(node[i], joinIndexPath(currentPath, i)));
      }
      return out;
    }

    if (node instanceof Map) {
      const out = new Map<unknown, unknown>();
      remember(out);
      for (const [k, v] of node.entries()) {
        out.set(k, cloneAndSanitize(v, joinFieldPath(currentPath, String(k))));
      }
      return out;
    }

    if (node instanceof Set) {
      const out = new Set<unknown>();
      remember(out);
      let idx = 0;
      for (const item of node.values()) {
        out.add(cloneAndSanitize(item, joinIndexPath(currentPath, idx++)));
      }
      return out;
    }

    const obj = node as Record<string, unknown>;
    const typeName = getMessageTypeName(obj);

    // Handle google.protobuf.Any by unpacking, sanitizing inner message, and re-packing
    if (isProtobufAnyObject(obj, typeName)) {
      const cloned: Record<string, unknown> = isProtobufMessage(obj)
        ? (obj.clone() as Record<string, unknown>)
        : Object.create(Object.getPrototypeOf(obj));
      remember(cloned);
      if (!isProtobufMessage(obj)) {
        for (const key of Object.keys(obj)) {
          defineOwnDataProperty(cloned, key, cloneAndSanitize(obj[key], joinFieldPath(currentPath, key)));
        }
      }
      if (resolver) {
        const unpacked = resolver.unpack(obj.typeUrl, obj.value);
        if (unpacked !== undefined) {
          const sanitizedInner = cloneAndSanitize(unpacked, joinFieldPath(currentPath, 'value'));
          const repacked = resolver.pack(sanitizedInner, obj.typeUrl);
          if (repacked instanceof Uint8Array) {
            cloned.value = repacked;
          }
        }
      }
      return cloned;
    }

    if (isProtobufMessage(obj)) {
      const cloned = obj.clone() as Record<string, unknown>;
      remember(cloned);
      for (const key of Object.keys(obj)) {
        const val = obj[key];
        const fieldPath = joinFieldPath(currentPath, key);
        const matched = matchFieldRule(key, val, obj, typeName, currentPath, version, false);
        if (matched) {
          resetProtoFieldToZero(cloned, key, val);
          continue;
        }
        if (val !== null && typeof val === 'object') {
          cloned[key] = cloneAndSanitize(val, fieldPath);
        }
      }
      return cloned;
    }

    const proto = Object.getPrototypeOf(obj);
    const out: Record<string, unknown> = proto === Object.prototype ? {} : Object.create(proto);
    remember(out);

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      const fieldPath = joinFieldPath(currentPath, key);
      // Strip higher-version keys from plain objects / SDK classes even when they hold
      // explicit zero/default values so EIP-712 type builders never emit v37 fields on v36.
      const matched = matchFieldRule(key, val, obj, typeName, currentPath, version, true);
      if (matched) {
        continue;
      }
      defineOwnDataProperty(out, key, cloneAndSanitize(val, fieldPath));
    }

    return out;
  };

  return cloneAndSanitize(payload, '') as T;
}

/**
 * Applies optional protocol compatibility options to a payload:
 * - If neither `protocolVersion` nor `protocolCompatMode` is set -> no-op.
 * - If `protocolCompatMode === 'off'` -> no-op.
 * - If `protocolCompatMode === 'strict'` (or omitted when `protocolVersion` is set) -> `assertProtocolCompatible`.
 * - If `protocolCompatMode === 'strip'` -> `sanitizeForProtocolVersion`.
 * - Throws `RangeError` if `protocolCompatMode` is an unrecognized value.
 *
 * @category Protocol Version
 */
export function applyProtocolCompatibility<T>(payload: T, options?: ProtocolCompatOptions): T {
  if (!options) {
    return payload;
  }
  const hasExplicitVersion = options.protocolVersion !== undefined;
  const mode: ProtocolCompatMode =
    options.protocolCompatMode !== undefined
      ? assertValidProtocolCompatMode(options.protocolCompatMode)
      : hasExplicitVersion
        ? 'strict'
        : 'off';
  if (mode === 'off') {
    return payload;
  }
  const targetVersion = options.protocolVersion ?? getDefaultChainProtocolVersion();
  const resolverOpts = options.anyResolver !== undefined ? { anyResolver: options.anyResolver } : undefined;
  if (mode === 'strict') {
    assertProtocolCompatible(payload, targetVersion, resolverOpts);
    return payload;
  }
  return sanitizeForProtocolVersion(payload, targetVersion, resolverOpts);
}
