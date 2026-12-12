/**
 * SupportedChain is an enum of all the supported chains.
 *
 * Has an UNKNOWN value for when we don't know the chain yet.
 *
 * @category Address Utils
 */
export enum SupportedChain {
  COSMOS = 'Cosmos',
  ETH = 'ETH',
  UNKNOWN = 'Unknown' //If unknown address, we don't officially know the chain yet.
}

/**
 * @category Address Utils
 */
export type SupportedChainType = 'Cosmos' | 'ETH' | 'Unknown';

/**
 * Cosmos proto3 JSON string names for `tokenization.SignatureAlgorithm`.
 *
 * @category Approvals / Transferability
 */
export type SignatureAlgorithmName =
  | 'SIGNATURE_ALGORITHM_UNSPECIFIED'
  | 'SIGNATURE_ALGORITHM_ETH_SECP256K1'
  | 'SIGNATURE_ALGORITHM_ML_DSA_65';

/**
 * Numeric protobuf enum values for `tokenization.SignatureAlgorithm`.
 *
 * @category Approvals / Transferability
 */
export type SignatureAlgorithmNumber = 0 | 1 | 2;

/**
 * Runtime constants for `tokenization.SignatureAlgorithm` supporting both
 * proto3 JSON string names and numeric protobuf enum values.
 *
 * @category Approvals / Transferability
 */
export const SignatureAlgorithm = {
  SIGNATURE_ALGORITHM_UNSPECIFIED: 'SIGNATURE_ALGORITHM_UNSPECIFIED',
  SIGNATURE_ALGORITHM_ETH_SECP256K1: 'SIGNATURE_ALGORITHM_ETH_SECP256K1',
  SIGNATURE_ALGORITHM_ML_DSA_65: 'SIGNATURE_ALGORITHM_ML_DSA_65',
  UNSPECIFIED: 0,
  ETH_SECP256K1: 1,
  ML_DSA_65: 2
} as const;

/**
 * Cryptographic signature algorithm used to verify challenge proofs and Merkle leaf signer proofs.
 * Accepts both Cosmos proto3 JSON string names and numeric protobuf enum values (`0 | 1 | 2`).
 *
 * @category Approvals / Transferability
 */
export type SignatureAlgorithm = SignatureAlgorithmName | SignatureAlgorithmNumber;
