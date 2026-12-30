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

/**
 * Registry of version-gated BitBadges chain protocol features anchored on the
 * canonical `bitbadgeschain` protobuf definitions.
 *
 * @category Protocol Version
 */
export const PROTOCOL_FEATURES = {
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
} as const satisfies Record<string, ProtocolFeatureSpec>;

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
}

/**
 * Machine-readable JSON-serializable manifest exported for downstream tools
 * (indexer, frontend, CI compatibility gates) to validate against the exact
 * SDK protocol registry.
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

export const PROTOCOL_VERSION_MANIFEST: ProtocolVersionManifest = Object.freeze({
  schemaVersion: 1,
  defaultVersion: DEFAULT_CHAIN_PROTOCOL_VERSION,
  latestVersion: LATEST_CHAIN_PROTOCOL_VERSION,
  versions: Object.freeze({
    v36: CHAIN_PROTOCOL_V36,
    v37: CHAIN_PROTOCOL_V37
  }),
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

function assertValidProtocolVersion(version: number, label = 'protocolVersion'): ChainProtocolVersion {
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new RangeError(`${label} must be a positive safe integer, received: ${String(version)}`);
  }
  return version;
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
 * Updates the runtime global default chain protocol version (e.g. when a
 * frontend or backend flips from `36` to `37` upon chain upgrade).
 *
 * @category Protocol Version
 */
export function setDefaultChainProtocolVersion(version: ChainProtocolVersion): void {
  runtimeDefaultChainProtocolVersion = assertValidProtocolVersion(version, 'version');
}

/**
 * Resets the runtime default chain protocol version back to
 * `DEFAULT_CHAIN_PROTOCOL_VERSION` (`36`).
 *
 * @category Protocol Version
 */
export function resetDefaultChainProtocolVersion(): void {
  runtimeDefaultChainProtocolVersion = DEFAULT_CHAIN_PROTOCOL_VERSION;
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

function isProtobufMessage(value: unknown): value is ProtobufLikeMessage {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as ProtobufLikeMessage).getType === 'function' &&
    typeof (value as ProtobufLikeMessage).toBinary === 'function' &&
    typeof (value as ProtobufLikeMessage).clone === 'function'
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

const KNOWN_NON_DEFAULT_SIGNATURE_ALGORITHMS = new Set<unknown>([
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

function isEthSignatureChallengeContext(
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
    'signer',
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

function matchUnsupportedField(
  key: string,
  value: unknown,
  obj: Record<string, unknown>,
  typeName: string | undefined,
  parentPath: string,
  targetVersion: ChainProtocolVersion
): MatchedFieldRule | undefined {
  // 1. MerkleChallenge.leafSignerAlgorithm (v37)
  if (key === 'leafSignerAlgorithm' || key === 'leaf_signer_algorithm') {
    const spec = PROTOCOL_FEATURES.postQuantumChallengeSigs;
    if (targetVersion < spec.minVersion && !isDefaultSignatureAlgorithm(value)) {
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
    if (targetVersion >= spec.minVersion || isDefaultSignatureAlgorithm(value)) {
      return undefined;
    }
    if (
      isEthSignatureChallengeContext(obj, typeName, parentPath) ||
      KNOWN_NON_DEFAULT_SIGNATURE_ALGORITHMS.has(value)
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
    if (targetVersion < spec.minVersion && !isDefaultBool(value)) {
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
    if (targetVersion < spec.minVersion && !isDefaultString(value)) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: resolveTransferDigestProtoField(obj, typeName, parentPath)
      };
    }
    return undefined;
  }

  // 5. TokenCollection.createdBlock (v37)
  if (key === 'createdBlock' || key === 'created_block') {
    const spec = PROTOCOL_FEATURES.collectionVerifiedStandards;
    if (targetVersion < spec.minVersion && !isDefaultUint64(value)) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'TokenCollection.createdBlock'
      };
    }
    return undefined;
  }

  // 6. TokenCollection.createdTimestamp (v37)
  if (key === 'createdTimestamp' || key === 'created_timestamp') {
    const spec = PROTOCOL_FEATURES.collectionVerifiedStandards;
    if (targetVersion < spec.minVersion && !isDefaultUint64(value)) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'TokenCollection.createdTimestamp'
      };
    }
    return undefined;
  }

  // 7. TokenCollection.verifiedStandards (v37)
  if (key === 'verifiedStandards' || key === 'verified_standards') {
    const spec = PROTOCOL_FEATURES.collectionVerifiedStandards;
    if (targetVersion < spec.minVersion && !isDefaultStringArray(value)) {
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
    if (targetVersion < spec.minVersion && !isDefaultString(value)) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: 'QueryResolveDenomRequest.denom'
      };
    }
  }
  if (typeName && /(?:^|\.)QueryResolveDenomResponse$/.test(typeName)) {
    const spec = PROTOCOL_FEATURES.resolveDenomQuery;
    if (
      targetVersion < spec.minVersion &&
      (key === 'pathType' || key === 'collectionId' || key === 'baseDenom' || key === 'matchedTokenId') &&
      !isDefaultString(value)
    ) {
      return {
        featureId: spec.id,
        minVersion: spec.minVersion,
        protoField: `QueryResolveDenomResponse.${key}`
      };
    }
  }

  return undefined;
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
 * (with cycle protection and zero mutation) and returns all non-default fields
 * whose minimum required protocol version exceeds `targetVersion`.
 *
 * Default / zero / falsy values (`false`, `""`, `0`, `0n`, `[]`, `undefined`,
 * `"SIGNATURE_ALGORITHM_UNSPECIFIED"`) are always considered backwards-safe.
 *
 * @category Protocol Version
 */
export function findUnsupportedProtocolFields(
  payload: unknown,
  targetVersion: ChainProtocolVersion = getDefaultChainProtocolVersion()
): UnsupportedProtocolFieldViolation[] {
  const version = assertValidProtocolVersion(targetVersion, 'targetVersion');
  const violations: UnsupportedProtocolFieldViolation[] = [];
  const ancestors = new WeakSet<object>();

  const walk = (node: unknown, currentPath: string): void => {
    if (node === null || node === undefined || typeof node !== 'object') {
      return;
    }
    if (isOpaqueObject(node)) {
      return;
    }
    if (ancestors.has(node)) {
      return;
    }
    ancestors.add(node);

    try {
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

      for (const key of Object.keys(obj)) {
        const val = obj[key];
        const fieldPath = joinFieldPath(currentPath, key);
        const matched = matchUnsupportedField(key, val, obj, typeName, currentPath, version);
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
    } finally {
      ancestors.delete(node);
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
  targetVersion: ChainProtocolVersion = getDefaultChainProtocolVersion()
): void {
  const violations = findUnsupportedProtocolFields(payload, targetVersion);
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
  } else {
    delete target[key];
  }
}

function cloneTypedArray(view: ArrayBufferView): ArrayBufferView {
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

/**
 * Returns a non-mutating deep clone of `payload` with all fields requiring a
 * protocol version higher than `targetVersion` stripped (omitted on plain
 * objects / SDK classes, or reset to proto3 zero defaults on `@bufbuild/protobuf`
 * `Message` instances so wire encoding and Amino/EIP-712 output omit them).
 *
 * Caller input `payload` is never mutated. Circular references are preserved
 * safely without infinite recursion.
 *
 * @category Protocol Version
 */
export function sanitizeForProtocolVersion<T>(
  payload: T,
  targetVersion: ChainProtocolVersion = getDefaultChainProtocolVersion()
): T {
  const version = assertValidProtocolVersion(targetVersion, 'targetVersion');
  const seen = new WeakMap<object, unknown>();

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

    if (seen.has(node)) {
      return seen.get(node);
    }

    if (Array.isArray(node)) {
      const out: unknown[] = [];
      const proto = Object.getPrototypeOf(node);
      if (proto !== Array.prototype) {
        Object.setPrototypeOf(out, proto);
      }
      seen.set(node, out);
      for (let i = 0; i < node.length; i++) {
        out.push(cloneAndSanitize(node[i], joinIndexPath(currentPath, i)));
      }
      return out;
    }

    if (node instanceof Map) {
      const out = new Map<unknown, unknown>();
      seen.set(node, out);
      for (const [k, v] of node.entries()) {
        out.set(k, cloneAndSanitize(v, joinFieldPath(currentPath, String(k))));
      }
      return out;
    }

    if (node instanceof Set) {
      const out = new Set<unknown>();
      seen.set(node, out);
      let idx = 0;
      for (const item of node.values()) {
        out.add(cloneAndSanitize(item, joinIndexPath(currentPath, idx++)));
      }
      return out;
    }

    const obj = node as Record<string, unknown>;
    const typeName = getMessageTypeName(obj);

    if (isProtobufMessage(obj)) {
      const cloned = obj.clone() as Record<string, unknown>;
      seen.set(node, cloned);
      for (const key of Object.keys(obj)) {
        const val = obj[key];
        const fieldPath = joinFieldPath(currentPath, key);
        const matched = matchUnsupportedField(key, val, obj, typeName, currentPath, version);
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
    seen.set(node, out);

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      const fieldPath = joinFieldPath(currentPath, key);
      const matched = matchUnsupportedField(key, val, obj, typeName, currentPath, version);
      if (matched) {
        // Strip unsupported field completely from plain objects and SDK classes
        continue;
      }
      out[key] = cloneAndSanitize(val, fieldPath);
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
 *
 * @category Protocol Version
 */
export function applyProtocolCompatibility<T>(payload: T, options?: ProtocolCompatOptions): T {
  if (!options) {
    return payload;
  }
  const hasExplicitVersion = options.protocolVersion !== undefined;
  const mode: ProtocolCompatMode = options.protocolCompatMode ?? (hasExplicitVersion ? 'strict' : 'off');
  if (mode === 'off') {
    return payload;
  }
  const targetVersion = options.protocolVersion ?? getDefaultChainProtocolVersion();
  if (mode === 'strict') {
    assertProtocolCompatible(payload, targetVersion);
    return payload;
  }
  return sanitizeForProtocolVersion(payload, targetVersion);
}
