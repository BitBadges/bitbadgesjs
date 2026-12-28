import { verifyMessage } from 'ethers';
import type { SignatureAlgorithm, SignatureAlgorithmName } from '@/common/types.js';
import type { iETHSignatureProof } from '@/interfaces/types/core.js';
import { SignatureAlgorithm as ProtoSignatureAlgorithm } from '@/proto/tokenization/challenges_pb.js';
import { assertValidTransferDigest } from './transfer-digest.js';

export const ML_DSA_65_PUBKEY_BYTES = 1952;
export const ML_DSA_65_SIGNATURE_BYTES = 3309;

const ML_DSA_65_PUBKEY_HEX_LEN = ML_DSA_65_PUBKEY_BYTES * 2;
const ML_DSA_65_SIGNATURE_HEX_LEN = ML_DSA_65_SIGNATURE_BYTES * 2;
const HEX_CHARS_RE = /^[0-9a-fA-F]+$/;
const utf8Encoder = new TextEncoder();

function encodeETHSignatureFields(fields: string[]): string {
  return fields.map((field) => `${utf8Encoder.encode(field).length}:${field}`).join('');
}

function stripOptionalHexPrefix(hex: string): string {
  if (hex.startsWith('0x') || hex.startsWith('0X')) {
    return hex.slice(2);
  }
  return hex;
}

/**
 * Validates a hex-encoded FIPS 204 ML-DSA-65 public key (optional `0x`/`0X` prefix).
 * Enforces exact byte length (1952 bytes = 3904 hex chars), valid hex characters, and non-all-zero bytes.
 */
export function isValidMLDSA65PublicKeyHex(hex: string): boolean {
  if (typeof hex !== 'string') return false;
  const trimmed = stripOptionalHexPrefix(hex);
  if (trimmed.length !== ML_DSA_65_PUBKEY_HEX_LEN) return false;
  if (!HEX_CHARS_RE.test(trimmed)) return false;
  return !/^0+$/.test(trimmed);
}

/**
 * Validates a hex-encoded FIPS 204 ML-DSA-65 signature (optional `0x`/`0X` prefix).
 * Enforces exact byte length (3309 bytes = 6618 hex chars) and valid hex characters.
 */
export function isValidMLDSA65SignatureHex(hex: string): boolean {
  if (typeof hex !== 'string') return false;
  const trimmed = stripOptionalHexPrefix(hex);
  if (trimmed.length !== ML_DSA_65_SIGNATURE_HEX_LEN) return false;
  return HEX_CHARS_RE.test(trimmed);
}

/**
 * Type guard checking whether a value is a supported `SignatureAlgorithm` enum/string value.
 */
export function isValidSignatureAlgorithm(value: unknown): value is SignatureAlgorithm {
  return (
    value === 0 ||
    value === 1 ||
    value === 2 ||
    value === 'SIGNATURE_ALGORITHM_UNSPECIFIED' ||
    value === 'SIGNATURE_ALGORITHM_ETH_SECP256K1' ||
    value === 'SIGNATURE_ALGORITHM_ML_DSA_65'
  );
}

/**
 * Converts an SDK `SignatureAlgorithm` (string name or numeric enum) to the protobuf enum value.
 */
export function toProtoSignatureAlgorithm(algorithm?: SignatureAlgorithm | null): ProtoSignatureAlgorithm {
  if (algorithm === undefined || algorithm === null || algorithm === 0 || algorithm === 'SIGNATURE_ALGORITHM_UNSPECIFIED') {
    return ProtoSignatureAlgorithm.UNSPECIFIED;
  }
  if (algorithm === 1 || algorithm === 'SIGNATURE_ALGORITHM_ETH_SECP256K1') {
    return ProtoSignatureAlgorithm.ETH_SECP256K1;
  }
  if (algorithm === 2 || algorithm === 'SIGNATURE_ALGORITHM_ML_DSA_65') {
    return ProtoSignatureAlgorithm.ML_DSA_65;
  }
  throw new Error(`Unknown SignatureAlgorithm: ${String(algorithm)}`);
}

/**
 * Converts a protobuf `SignatureAlgorithm` numeric enum to its canonical Cosmos proto3 JSON name,
 * returning `undefined` for `UNSPECIFIED` (0) so default/omitted fields serialize identically.
 */
export function fromProtoSignatureAlgorithm(algorithm?: ProtoSignatureAlgorithm | number): SignatureAlgorithmName | undefined {
  if (algorithm === undefined || algorithm === ProtoSignatureAlgorithm.UNSPECIFIED) {
    return undefined;
  }
  if (algorithm === ProtoSignatureAlgorithm.ETH_SECP256K1) {
    return 'SIGNATURE_ALGORITHM_ETH_SECP256K1';
  }
  if (algorithm === ProtoSignatureAlgorithm.ML_DSA_65) {
    return 'SIGNATURE_ALGORITHM_ML_DSA_65';
  }
  throw new Error(`Unknown protobuf SignatureAlgorithm value: ${String(algorithm)}`);
}

/**
 * Returns true if the given algorithm selects post-quantum FIPS 204 ML-DSA-65.
 */
export function isMLDSA65SignatureAlgorithm(algorithm?: SignatureAlgorithm | null): boolean {
  return algorithm === ProtoSignatureAlgorithm.ML_DSA_65 || algorithm === 'SIGNATURE_ALGORITHM_ML_DSA_65';
}

export type ETHSignatureChallengeMessageContext = {
  chainId: string;
  nonce: string;
  initiatorAddress: string;
  collectionId: string;
  approverAddress: string;
  approvalLevel: string;
  approvalId: string;
  challengeId: string;
  /**
   * Optional 64-char lowercase hex canonical transfer digest (from `computeTransferDigest`).
   * When set (non-empty), switches to payload-bound `v3` encoding (`ETHSignatureChallengeMessageBound`).
   */
  transferDigest?: string;
};

export type ETHSignatureChallengeMessageBoundContext = Omit<ETHSignatureChallengeMessageContext, 'transferDigest'> & {
  /** 64-char lowercase hex canonical transfer digest (from `computeTransferDigest`). */
  transferDigest: string;
};

function assertValidETHChallengeNonce(nonce: string): void {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(nonce)) {
    throw new Error('Nonce must contain 1–256 ASCII letters, digits, hyphens or underscores.');
  }
}

/**
 * Unbound `v2` ETH signature challenge message. Byte-for-byte identical to Go `types.ETHSignatureChallengeMessage`.
 */
export function ETHSignatureChallengeMessage(
  chainID: string,
  nonce: string,
  initiator: string,
  collectionID: string,
  approver: string,
  level: string,
  approvalID: string,
  challengeID: string
): string {
  assertValidETHChallengeNonce(nonce);
  return (
    'BitBadges ETH Signature Challenge v2\n' +
    encodeETHSignatureFields([chainID, nonce, initiator, collectionID, approver, level, approvalID, challengeID])
  );
}

/**
 * Payload-bound `v3` ETH signature challenge message binding a signature to `transferDigest`.
 * Byte-for-byte identical to Go `types.ETHSignatureChallengeMessageBound`.
 */
export function ETHSignatureChallengeMessageBound(
  chainID: string,
  nonce: string,
  initiator: string,
  collectionID: string,
  approver: string,
  level: string,
  approvalID: string,
  challengeID: string,
  transferDigest: string
): string {
  assertValidETHChallengeNonce(nonce);
  assertValidTransferDigest(transferDigest);
  return (
    'BitBadges ETH Signature Challenge v3\n' +
    encodeETHSignatureFields([chainID, nonce, initiator, collectionID, approver, level, approvalID, challengeID, transferDigest])
  );
}

/**
 * v35+ voucher message to pass to an Ethereum wallet's `signMessage` method or ML-DSA-65 signer.
 * Emits `v2` when `context.transferDigest` is omitted/empty, or payload-bound `v3` when `context.transferDigest` is provided.
 */
export function getETHSignatureChallengeMessage(context: ETHSignatureChallengeMessageContext): string {
  if (context.transferDigest !== undefined && context.transferDigest !== '') {
    return ETHSignatureChallengeMessageBound(
      context.chainId,
      context.nonce,
      context.initiatorAddress,
      context.collectionId,
      context.approverAddress,
      context.approvalLevel,
      context.approvalId,
      context.challengeId,
      context.transferDigest
    );
  }
  return ETHSignatureChallengeMessage(
    context.chainId,
    context.nonce,
    context.initiatorAddress,
    context.collectionId,
    context.approverAddress,
    context.approvalLevel,
    context.approvalId,
    context.challengeId
  );
}

/**
 * Payload-bound `v3` voucher message helper requiring a valid 64-char lowercase hex `transferDigest`.
 */
export function getETHSignatureChallengeMessageBound(context: ETHSignatureChallengeMessageBoundContext): string {
  return ETHSignatureChallengeMessageBound(
    context.chainId,
    context.nonce,
    context.initiatorAddress,
    context.collectionId,
    context.approverAddress,
    context.approvalLevel,
    context.approvalId,
    context.challengeId,
    context.transferDigest
  );
}

export interface ETHMessageSigner {
  signMessage(message: string | Uint8Array): Promise<string>;
}

/**
 * Signs an ETH signature challenge (unbound `v2` or payload-bound `v3` when `context.transferDigest` is provided)
 * and returns an `iETHSignatureProof` (`{ nonce, signature }`).
 */
export async function signETHSignatureChallenge(
  signer: ETHMessageSigner,
  context: ETHSignatureChallengeMessageContext
): Promise<iETHSignatureProof> {
  const message = getETHSignatureChallengeMessage(context);
  const signature = await signer.signMessage(message);
  return {
    nonce: context.nonce,
    signature
  };
}

/**
 * Verifies an ETH secp256k1 challenge signature against `expectedSigner` using the canonical
 * `v2` (unbound) or `v3` (payload-bound when `context.transferDigest` is set) challenge message.
 */
export function verifyETHSignatureChallenge(
  expectedSigner: string,
  signature: string,
  context: ETHSignatureChallengeMessageContext
): boolean {
  if (typeof expectedSigner !== 'string' || !expectedSigner || typeof signature !== 'string' || !signature) {
    return false;
  }
  const message = getETHSignatureChallengeMessage(context);
  try {
    const recovered = verifyMessage(message, signature);
    return recovered.toLowerCase() === expectedSigner.toLowerCase();
  } catch {
    return false;
  }
}

export type MerkleLeafSignatureMessageContext = {
  chainId: string;
  leaf: string;
  initiatorAddress: string;
  collectionId: string;
  approverAddress: string;
  approvalLevel: string;
  approvalId: string;
  challengeTrackerId: string;
};

/**
 * Domain-separated canonical message for `MerkleChallenge.leafSigner` when `leafSignerAlgorithm` is
 * `SIGNATURE_ALGORITHM_ETH_SECP256K1` (1) or `SIGNATURE_ALGORITHM_ML_DSA_65` (2).
 *
 * Byte-for-byte identical to Go `types.MerkleLeafSignatureMessage`.
 */
export function getMerkleLeafSignatureMessage(context: MerkleLeafSignatureMessageContext): string {
  return (
    'bitbadges-merkle-leaf-v1\n' +
    encodeETHSignatureFields([
      context.chainId,
      context.leaf,
      context.initiatorAddress,
      context.collectionId,
      context.approverAddress,
      context.approvalLevel,
      context.approvalId,
      context.challengeTrackerId
    ])
  );
}
