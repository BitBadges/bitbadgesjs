//IMPORTANT: Keep all imports type-safe by using the `type` keyword. If not, this will mess up the circular dependency check.

import type { BitBadgesAddress, iTokenMetadataDetails, iCollectionMetadataDetails } from '@/api-indexer/index.js';
import type { iMetadata } from '@/api-indexer/metadata/metadata.js';
import type { NumberType } from '@/common/string-numbers.js';
import type { SignatureAlgorithm } from '@/common/types.js';
import type { iCosmosCoin } from '@/core/coin.js';

/**
 * @category Interfaces
 */
export interface iUintRange<T extends NumberType> {
  /**
   * The start of the range.
   */
  start: T;

  /**
   * The end of the range, inclusive.
   */
  end: T;
}

/**
 * @category Interfaces
 */
export interface iTokenMetadata<T extends NumberType> {
  /**
   * The URI where to fetch the token metadata from.
   */
  uri: string;

  /**
   * The token IDs corresponding to the URI.
   */
  tokenIds: iUintRange<T>[];

  /**
   * Arbitrary custom data that can be stored on-chain
   */
  customData: string;
}

/**
 * @category Interfaces
 */
export interface iCollectionMetadata {
  /**
   * The URI where to fetch the collection metadata from.
   */
  uri: string;

  /**
   * Arbitrary custom data that can be stored on-chain
   */
  customData: string;
}

/**
 * @category Interfaces
 */
export interface iPathMetadata {
  /**
   * The URI (Uniform Resource Identifier) associated with the path metadata.
   */
  uri: string;

  /**
   * Custom data or additional information related to the path metadata.
   */
  customData: string;
}

/**
 * @category Interfaces
 */
export interface iPathMetadataWithDetails<T extends NumberType> extends iPathMetadata {
  /**
   * The fetched metadata from the URI.
   */
  metadata?: iMetadata<T>;
}

/**
 * @category Interfaces
 */
export interface iMustOwnTokens<T extends NumberType> {
  /**
   * The collection IDs to own.
   */
  collectionId: CollectionId;

  /**
   * The min/max acceptable amount of tokens that must be owned (can be any values, including 0-0).
   */
  amountRange: iUintRange<T>;

  /**
   * The range of the times that the tokens must be owned.
   */
  ownershipTimes: iUintRange<T>[];

  /**
   * The range of the token IDs that must be owned.
   */
  tokenIds: iUintRange<T>[];

  /**
   * Whether or not to override the ownershipTimes with the current time.
   */
  overrideWithCurrentTime: boolean;

  /**
   * Whether or not the user must own all the specified tokens. If false, we will accept if they meet criteria for at least one token.
   */
  mustSatisfyForAllAssets: boolean;

  /**
   * The party to check ownership for. Options are "initiator", "sender", or "recipient". Defaults to "initiator" if empty.
   */
  ownershipCheckParty?: string;
}

/**
 * @category Interfaces
 */
export interface iBalance<T extends NumberType> {
  /**
   * The amount or balance of the owned token.
   */
  amount: T;

  /**
   * The token IDs corresponding to the balance.
   */
  tokenIds: iUintRange<T>[];

  /**
   * The times that the token is owned from.
   */
  ownershipTimes: iUintRange<T>[];
}

/**
 * @category Interfaces
 */
export interface iAddressList {
  /**
   * The ID of the address list.
   */
  listId: string;

  /**
   * The addresses of the address list. If this is a tracker list, the addresses are the tracker IDs.
   */
  addresses: string[];

  /**
   * Whether or not to include ONLY the addresses or include all EXCEPT the addresses.
   */
  whitelist: boolean;

  /**
   * The URI where to fetch the address list metadata from.
   */
  uri: string;

  /**
   * Arbitrary custom data that can be stored. Leave blank for no custom data.
   */
  customData: string;

  /**
   * The address that created the address list. Handled internally.
   */
  createdBy?: BitBadgesAddress;
}

/**
 * @category Interfaces
 */
export interface iConversionSideAWithDenom<T extends NumberType> {
  /** The amount of the cosmos coin (0 decimals). */
  amount: T;
  /** The denomination of the cosmos coin. */
  denom: string;
}

/**
 * @category Interfaces
 */
export interface iConversionSideA<T extends NumberType> {
  /** The amount of the cosmos coin (0 decimals). */
  amount: T;
}

/**
 * @category Interfaces
 */
export interface iConversion<T extends NumberType> {
  /** Side A: The cosmos coin side of the conversion (amount + denom). */
  sideA: iConversionSideAWithDenom<T>;
  /** Side B: The badge balances side of the conversion. */
  sideB: iBalance<T>[];
}

/**
 * @category Interfaces
 */
export interface iConversionWithoutDenom<T extends NumberType> {
  /** Side A: The cosmos coin amount side of the conversion (amount only, denom stored separately). */
  sideA: iConversionSideA<T>;
  /** Side B: The badge balances side of the conversion. */
  sideB: iBalance<T>[];
}

/**
 * @category Interfaces
 */
export interface iDenomUnit<T extends NumberType> {
  /** The number of decimal places for this denomination unit. */
  decimals: T;
  /** The symbol for this denomination unit. */
  symbol: string;
  /** Whether this denomination unit is the default display unit. */
  isDefaultDisplay: boolean;
  /** The metadata for this denomination unit. */
  metadata: iPathMetadata;
}

/**
 * @category Interfaces
 */
export interface iDenomUnitWithDetails<T extends NumberType> extends iDenomUnit<T> {
  /** Metadata object containing uri, customData, and fetched metadata. */
  metadata: iPathMetadataWithDetails<T>;
}

/**
 * @category Interfaces
 */
export interface iCosmosCoinWrapperPathAddObject<T extends NumberType> {
  /** The denom of the IBC wrapper path. */
  denom: string;

  /** The conversion between cosmos coin and badge balances. */
  conversion: iConversionWithoutDenom<T>;

  /** The symbol for this IBC wrapper path. */
  symbol: string;

  /** The denomination units for this IBC wrapper path. */
  denomUnits: iDenomUnit<T>[];

  /** Whether to allow override with any valid token. */
  allowOverrideWithAnyValidToken: boolean;

  /** The metadata for this wrapper path. */
  metadata: iPathMetadata;
}

/**
 * @category Interfaces
 */
export interface iCosmosCoinBackedPathAddObject<T extends NumberType> {
  /** The conversion between IBC cosmos coin and badge balances. */
  conversion: iConversion<T>;
}

/**
 * @category Interfaces
 */
export interface iCosmosCoinBackedPath<T extends NumberType> {
  /** The address for this IBC backed path. */
  address: string;

  /** The conversion between IBC cosmos coin and badge balances. */
  conversion: iConversion<T>;
}

/**
 * InvariantsAddObject is used for adding invariants without specifying addresses.
 * Addresses are generated by the keeper and stored in the collection.
 *
 * @category Interfaces
 */
export interface iInvariantsAddObject<T extends NumberType> {
  /**
   * If true, all ownership times must be full ranges [{ start: 1, end: GoMaxUInt64 }].
   * This prevents time-based restrictions on token ownership.
   */
  noCustomOwnershipTimes: boolean;

  /**
   * Maximum supply per token ID. If set, no balance can exceed this amount.
   * This prevents any single token ID from having more than the specified supply.
   */
  maxSupplyPerId: T;

  /**
   * The IBC backed (sdk.coin) path for the collection. Only one path is allowed.
   * Address will be generated by the keeper.
   */
  cosmosCoinBackedPath?: iCosmosCoinBackedPathAddObject<T>;

  /**
   * If true, disallows any collection approvals that have overridesFromOutgoingApprovals or overridesToIncomingApprovals set to true.
   * This prevents forceful post-mint transfers that bypass user-level approvals.
   */
  noForcefulPostMintTransfers: boolean;

  /**
   * If true, disallows pool creation with this collection's assets.
   * When true, any attempt to create a pool with assets from this collection will fail.
   */
  disablePoolCreation: boolean;

  /**
   * EVM query invariants that must pass after all transfers complete.
   * Read-only contract queries that verify external EVM state.
   */
  evmQueryChallenges?: iEVMQueryChallenge<T>[];
}

/**
 * @category Interfaces
 */
export interface iAliasPathAddObject<T extends NumberType> {
  /** The denomination (denom) to be used for the alias. */
  denom: string;

  /** The conversion between cosmos coin and badge balances. */
  conversion: iConversionWithoutDenom<T>;

  /** The symbol for the alias (e.g., "BADGE", "NFT"). */
  symbol: string;

  /** Denomination units for the alias. Defines how the coin can be displayed with different decimal places and symbols. */
  denomUnits: iDenomUnit<T>[];

  /** The metadata for this alias path. */
  metadata: iPathMetadata;
}

/**
 * @category Interfaces
 */
export interface iTransfer<T extends NumberType> {
  /**
   * The address to transfer from.
   */
  from: BitBadgesAddress;

  /**
   * The addresses to transfer to.
   */
  toAddresses: BitBadgesAddress[];

  /**
   * The balances to transfer.
   */
  balances: iBalance<T>[];

  /**
   * If specified, we will precalculate from this approval and override the balances. This can only be used when the specified approval has predeterminedBalances set.
   */
  precalculateBalancesFromApproval?: iPrecalculateBalancesFromApprovalDetails<T>;

  /**
   * The merkle proofs that satisfy the mkerkle challenges in the approvals. If the transfer deducts from multiple approvals, we check all the merkle proofs and assert at least one is valid for every challenge.
   */
  merkleProofs?: iMerkleProof[];

  /**
   * The ETH signature proofs that satisfy the ETH signature challenges in the approvals. If the transfer deducts from multiple approvals, we check all the ETH signature proofs and assert at least one is valid for every challenge.
   */
  ethSignatureProofs?: iETHSignatureProof[];

  /**
   * Arbitrary memo for the transfer.
   */
  memo?: string;

  /**
   * The prioritized approvals to use for the transfer. If specified, we will check these first.
   */
  prioritizedApprovals?: iApprovalIdentifierDetails<T>[];

  /**
   * Whether or not to only check the prioritized approvals. If false, we will check all approvals with any prioritized first.
   *
   * This only applies to the "collection" level approvals specified.
   */
  onlyCheckPrioritizedCollectionApprovals?: boolean;

  /**
   * Whether or not to only check the prioritized approvals. If false, we will check all approvals with any prioritized first.
   *
   * This only applies to the "incoming" level approvals specified.
   */
  onlyCheckPrioritizedIncomingApprovals?: boolean;

  /**
   * Whether or not to only check the prioritized approvals. If false, we will check all approvals with any prioritized first.
   *
   * This only applies to the "outgoing" level approvals specified.
   */
  onlyCheckPrioritizedOutgoingApprovals?: boolean;
}

/**
 * @category Interfaces
 */
export interface iApprovalIdentifierDetails<T extends NumberType> {
  /**
   * The approval ID of the approval.
   */
  approvalId: string;

  /**
   * The approval level of the approval "collection", "incoming", or "outgoing".
   */
  approvalLevel: string;

  /**
   * The address of the approval to check. If approvalLevel is "collection", this is blank "".
   */
  approverAddress: BitBadgesAddress;

  /**
   * The version of the approval.
   */
  version: T;
}

/**
 * @category Interfaces
 */
export type TimeProrationMode =
  | 'TIME_PRORATION_MODE_UNSPECIFIED'
  | 'TIME_PRORATION_MODE_CEIL_PERIODS'
  | 'TIME_PRORATION_MODE_LINEAR_CEIL';

export type PullOutcome =
  | 'PULL_OUTCOME_UNSPECIFIED'
  | 'PULL_OUTCOME_EXECUTED'
  | 'PULL_OUTCOME_INSUFFICIENT_BALANCE';

/**
 * @category Interfaces
 */
export interface iPrecalculationOptions<T extends NumberType> {
  /** The timestamp to use for the transfer. */
  overrideTimestamp?: T;
  /** The token IDs to use for the transfer. */
  tokenIdsOverride?: iUintRange<T>[];
  /** When > 0 and allowAmountScaling is true on the approval, all precalculated balance amounts are multiplied by this value. Must be <= maxScalingMultiplier. 0 or absent means no scaling (returns 1x base). */
  scalingMultiplier?: T;
  /** Optional CAS / race guard for allowPrecalcFromSurrender: reverts if computed max ownershipTime.End exceeds this timestamp. */
  expectedMaxEndTime?: T;
  /** Optional slippage cap: maximum total coin amount initiator consents to pay (per denom) after proration/scaling. */
  maxCoinPayment?: iCosmosCoin<T>[];
}

/**
 * @category Interfaces
 */
export interface iPrecalculateBalancesFromApprovalDetails<T extends NumberType> {
  /**
   * The approval ID of the approval.
   */
  approvalId: string;

  /**
   * The approval level of the approval "collection", "incoming", or "outgoing".
   */
  approvalLevel: string;

  /**
   * The address of the approval to check. If approvalLevel is "collection", this is blank "".
   */
  approverAddress: BitBadgesAddress;

  /**
   * The version of the approval.
   */
  version: T;

  /**
   * The options for precalculating the balances.
   */
  precalculationOptions?: iPrecalculationOptions<T>;
}

/**
 * @category Interfaces
 */
export interface iCoinTransfer<T extends NumberType> {
  /**
   * The recipient of the coin transfer. This should be a Bech32 BitBadges address.
   */
  to: BitBadgesAddress;
  /**
   * The coins
   */
  coins: iCosmosCoin<T>[];
  /**
   * Whether or not to override the from address with the approver address.
   */
  overrideFromWithApproverAddress: boolean;
  /**
   * Whether or not to override the to address with the initiator of the transaction.
   */
  overrideToWithInitiator: boolean;
  /**
   * Optional time-window proration mode (requires IncrementedBalances.timeWindowBounds with referenceDurationMs > 0).
   */
  prorationMode?: TimeProrationMode | 'CEIL_PERIODS' | 'LINEAR_CEIL' | number;
  /**
   * Optional minimum coin amount floor per coin entry when prorationMode is LINEAR_CEIL ("0" = none).
   */
  minCoinAmount?: T;
}

/** @category Interfaces */
export type CollectionId = string;

/**
 * @category Interfaces
 */
export interface iAmountTrackerIdDetails<T extends NumberType> {
  /**
   * The collection ID for the approval.
   */
  collectionId: CollectionId;

  /**
   * The approval ID
   */
  approvalId: string;

  /**
   * The amount tracker ID of the approval.
   */
  amountTrackerId: string;

  /**
   * The approval level of the approval "collection", "incoming", or "outgoing".
   */
  approvalLevel: string;

  /**
   * The address of the approval to check.
   */
  approverAddress: BitBadgesAddress;

  /**
   * The type of tracker to check "overall", "to", "from", or "initiatedBy".
   */
  trackerType: string;

  /**
   * The address to check for the approval.
   */
  approvedAddress: BitBadgesAddress;
}

/**
 * @category Interfaces
 */
export interface iMustOwnToken<T extends NumberType> {
  /**
   * The ID of the collection.
   */
  collectionId: CollectionId;

  /**
   * The range of amounts the user must own (min to max).
   */
  amountRange: iUintRange<T>;

  /**
   * The time ranges during which the user must own the tokens.
   */
  ownershipTimes: iUintRange<T>[];

  /**
   * The token IDs the user must own.
   */
  tokenIds: iUintRange<T>[];

  /**
   * If true, override ownershipTimes with the current time.
   */
  overrideWithCurrentTime: boolean;

  /**
   * If true, the user must meet ownership requirements for all specified tokens; else, must meet requirements for any single token.
   */
  mustSatisfyForAllAssets: boolean;

  /**
   * The party to check ownership for. Options are "initiator", "sender", or "recipient". Defaults to "initiator" if empty.
   */
  ownershipCheckParty?: string;
}

/**
 * @category Interfaces
 */
export interface iMerkleChallenge<T extends NumberType> {
  /**
   * The root of the merkle tree.
   */
  root: string;

  /**
   * The expected proof length of the merkle proof.
   */
  expectedProofLength: T;

  /**
   * Whether or not to override any leaf value and use the creator address as the leaf. Used for whitelist trees.
   */
  useCreatorAddressAsLeaf: boolean;

  /**
   * Whether or not to enforce max uses per leaf. Used to prevent replay attacks.
   */
  maxUsesPerLeaf: T;

  /**
   * The URI where to fetch the merkle challenge metadata from.
   */
  uri: string;

  /**
   * Arbitrary custom data that can be stored on-chain.
   */
  customData: string;

  /**
   * Tracker ID details for the merkle challenge.
   */
  challengeTrackerId: string;

  /**
   * Signer public key or Ethereum address that must sign the leaf.
   * When `leafSignerAlgorithm` is omitted / `SIGNATURE_ALGORITHM_UNSPECIFIED`: 0x-prefixed 40-hex ETH address signing `leaf + "-" + creatorAddress`.
   * When `leafSignerAlgorithm` is `SIGNATURE_ALGORITHM_ETH_SECP256K1`: 0x-prefixed 40-hex ETH address signing `getMerkleLeafSignatureMessage(...)`.
   * When `leafSignerAlgorithm` is `SIGNATURE_ALGORITHM_ML_DSA_65`: hex-encoded 1952-byte ML-DSA-65 public key (optional 0x prefix) signing `getMerkleLeafSignatureMessage(...)`.
   */
  leafSigner: string;

  /**
   * Cryptographic algorithm used to verify `leafSigner` signatures.
   * Defaults to `SIGNATURE_ALGORITHM_UNSPECIFIED` (0) when omitted.
   */
  leafSignerAlgorithm?: SignatureAlgorithm;
}

/**
 * @category Interfaces
 */
export interface iMerklePathItem {
  /**
   * The aunt of the merkle path item.
   */
  aunt: string;

  /**
   * Indicates whether the aunt node is on the right side of the path.
   */
  onRight: boolean;
}

/**
 * @category Interfaces
 */
export interface iMerkleProof {
  /**
   * The aunts of the merkle proof.
   */
  aunts: iMerklePathItem[];

  /**
   * The leaf of the merkle proof. If useCreatorAddressAsLeaf is true, this will be populated with the creator BitBadges address.
   */
  leaf: string;

  /**
   * The signature for the leaf. With an ETH message signature, sign(leaf + "-" + intendedBitBadgesAddress).
   */
  leafSignature: string;
}

/**
 * @category Interfaces
 */
export interface iETHSignatureChallenge {
  /**
   * The Ethereum address (for ETH secp256k1) or hex-encoded 1952-byte ML-DSA-65 public key
   * (for `SIGNATURE_ALGORITHM_ML_DSA_65`) that must sign the nonce for verification.
   */
  signer: string;

  /**
   * The ID of this ETH signature challenge for tracking the number of uses per signature.
   */
  challengeTrackerId: string;

  /**
   * The URI associated with this ETH signature challenge, optionally providing metadata about the challenge.
   */
  uri: string;

  /**
   * Arbitrary custom data associated with this ETH signature challenge.
   */
  customData: string;

  /**
   * Cryptographic algorithm used to verify signatures for this challenge.
   * Defaults to `SIGNATURE_ALGORITHM_UNSPECIFIED` (0) when omitted.
   */
  algorithm?: SignatureAlgorithm;

  /**
   * If true, signatures must sign `ETHSignatureChallengeMessageBound` (`v3`), binding the
   * signature to the canonical transfer digest of `(from, to, balances)`.
   */
  bindTransferPayload?: boolean;
}

/**
 * @category Interfaces
 */
export interface iETHSignatureProof {
  /**
   * The nonce that was signed. The signature scheme is ETHSign(nonce + "-" + creatorAddress).
   */
  nonce: string;

  /**
   * The Ethereum signature of the nonce.
   */
  signature: string;
}

/**
 * @category Interfaces
 */
export interface iVoter<T extends NumberType> {
  /**
   * The address of the voter.
   */
  address: string;

  /**
   * The weight of this voter's vote.
   */
  weight: T;
}

/**
 * @category Interfaces
 */
export interface iVotingChallenge<T extends NumberType> {
  /**
   * The ID of this voting challenge for tracking votes (scoped like challengeTrackerId).
   * Format: collectionId-approverAddress-approvalLevel-approvalId-challengeId
   */
  proposalId: string;

  /**
   * The quorum threshold as a percentage (0-100) of total possible weight that must vote "yes".
   * Example: 50 means 50% of total voter weight must vote yes for approval.
   */
  quorumThreshold: T;

  /**
   * List of voters with their weights. Each voter can cast a weighted vote.
   */
  voters: iVoter<T>[];

  /**
   * The URI associated with this voting challenge.
   */
  uri?: string;

  /**
   * Arbitrary custom data associated with this voting challenge.
   */
  customData?: string;

  /**
   * If true, all votes for this challenge are cleared after a successful transfer execution.
   */
  resetAfterExecution?: boolean;

  /**
   * Mandatory delay in milliseconds after quorum is reached before the transfer can execute.
   */
  delayAfterQuorum?: T;

  /**
   * If true, votes and quorum tracking are scoped to the canonical transfer digest of
   * `(from, to, balances)`. Voters must specify the exact 64-char hex `transferDigest` in `MsgCastVote`.
   */
  bindTransferPayload?: boolean;
}

/**
 * VotingChallengeTracker tracks the quorum state for a voting challenge.
 *
 * @category Interfaces
 */
export interface iVotingChallengeTracker<T extends NumberType> {
  /** Timestamp (unix ms) when quorum was first reached. Cleared when quorum drops or after reset. */
  quorumReachedTimestamp: T;
}

/**
 * VoteProof represents a vote cast for a voting challenge.
 *
 * @category Interfaces
 */
export interface iVoteProof<T extends NumberType> {
  /**
   * The proposal ID this vote is for.
   */
  proposalId: string;

  /**
   * The address of the voter casting the vote.
   */
  voter: string;

  /**
   * The percentage weight (0-100) allocated to "yes" vote.
   * The remaining percentage (100 - yesWeight) is allocated to "no" vote.
   * Example: yesWeight=70 means 70% yes, 30% no.
   */
  yesWeight: T;

  /** Timestamp (unix ms) when this vote was cast. Set automatically by the chain. */
  votedAt?: T;

  /**
   * Optional 64-char lowercase hex canonical transfer digest this vote is bound to.
   * Empty/omitted for unbound voting challenges (`bindTransferPayload = false`).
   */
  transferDigest?: string;
}

/**
 * EVMQueryChallenge defines a rule for approval via read-only EVM contract query.
 *
 * The challenge executes a staticcall to the specified contract with the given calldata.
 * The result is compared against the expected result (if provided) or checked for non-zero return.
 *
 * IMPORTANT: This is read-only and cannot modify state. The query is executed with a gas limit
 * to prevent DoS attacks. All results are deterministic since EVM state is consistent within a block.
 *
 * @category Interfaces
 */
export interface iEVMQueryChallenge<T extends NumberType> {
  /**
   * The EVM contract address to query (0x format or bb1 format)
   */
  contractAddress: string;

  /**
   * ABI-encoded function selector + arguments (hex string).
   * Example: "70a08231000000000000000000000000{address}" for balanceOf(address)
   * Placeholders: $initiator, $sender, $recipient, $collectionId, $recipients
   */
  calldata: string;

  /**
   * Expected return value (hex string). If empty, any non-error result passes.
   * For boolean checks, use "0000...0001" for true.
   */
  expectedResult?: string;

  /**
   * Comparison operator: "eq" (equals), "ne" (not equals), "gt" (greater than), "gte", "lt", "lte"
   * Only "eq" and "ne" work for non-numeric types. Default is "eq".
   */
  comparisonOperator?: string;

  /**
   * Gas limit for the query (default 100000, max 500000)
   */
  gasLimit: T;

  /**
   * The URI associated with this challenge (metadata)
   */
  uri?: string;

  /**
   * Arbitrary custom data
   */
  customData?: string;
}

/**
 * Optional metadata for an EVM query challenge, resolved from the challenge URI (e.g. by the indexer).
 * Used by EVMQueryChallengeWithDetails for BitBadgesCollection responses.
 *
 * @category Interfaces
 */
export interface iEVMQueryChallengeMetadata {
  /** Human-readable name for the challenge */
  name?: string;
  /** Description of what the challenge checks */
  description?: string;
  /** Image URI for display */
  image?: string;
}

/**
 * EVM query challenge with optional resolved metadata (WithDetails pattern).
 * Used in approval criteria and collection invariants when returned from the API.
 *
 * @category Interfaces
 */
export interface iEVMQueryChallengeWithDetails<T extends NumberType> extends iEVMQueryChallenge<T> {
  /** Resolved metadata from the challenge URI, when populated by the indexer/API */
  metadata?: iEVMQueryChallengeMetadata;
}

/**
 * DynamicStore is a flexible storage object that can store arbitrary data.
 * It is identified by a unique ID assigned by the blockchain, which is a uint64 that increments.
 * Dynamic stores are created by users and can only be updated or deleted by their creator.
 * They provide a way to store custom data on-chain with proper access control.
 *
 * @category Interfaces
 */
export interface iDynamicStore<T extends NumberType> {
  /**
   * The unique identifier for this dynamic store. This is assigned by the blockchain.
   */
  storeId: T;

  /**
   * The address of the creator of this dynamic store.
   */
  createdBy: string;

  /**
   * The default value for uninitialized addresses (true/false).
   */
  defaultValue: boolean;

  /**
   * Global kill switch state (defaults to true on creation, can be toggled via UpdateDynamicStore).
   * When false, all approvals using this store via DynamicStoreChallenge will fail immediately.
   */
  globalEnabled: boolean;

  /**
   * URI for additional metadata or resources associated with this dynamic store.
   */
  uri: string;

  /**
   * Custom data field for storing arbitrary data associated with this dynamic store.
   */
  customData: string;
}

/**
 * DynamicStoreValue stores a boolean value for a specific address in a dynamic store.
 * This allows the creator to set true/false values per address that can be checked during approval.
 *
 * @category Interfaces
 */
export interface iDynamicStoreValue<T extends NumberType> {
  /**
   * The unique identifier for this dynamic store.
   */
  storeId: T;

  /**
   * The address for which this value is stored.
   */
  address: string;

  /**
   * The boolean value (true/false).
   */
  value: boolean;
}

/**
 * @category Interfaces
 */

/**
 * CollectionInvariants defines the invariants that apply to a collection.
 * These are set upon genesis and cannot be modified.
 *
 * @category Interfaces
 */
export interface iCollectionInvariants<T extends NumberType> {
  /**
   * If true, all ownership times must be full ranges [{ start: 1, end: GoMaxUInt64 }].
   * This prevents time-based restrictions on token ownership.
   */
  noCustomOwnershipTimes: boolean;

  /**
   * Maximum supply per token ID. If set, no balance can exceed this amount.
   * This prevents any single token ID from having more than the specified supply.
   */
  maxSupplyPerId: T;

  /**
   * The IBC backed (sdk.coin) path for the collection. Only one path is allowed.
   */
  cosmosCoinBackedPath?: iCosmosCoinBackedPath<T>;

  /**
   * If true, disallows any collection approvals that have overridesFromOutgoingApprovals or overridesToIncomingApprovals set to true.
   * This prevents forceful post-mint transfers that bypass user-level approvals.
   */
  noForcefulPostMintTransfers: boolean;

  /**
   * If true, disallows pool creation with this collection's assets.
   * When true, any attempt to create a pool with assets from this collection will fail.
   */
  disablePoolCreation: boolean;

  /**
   * EVM query invariants that must pass after all transfers complete.
   * These are checked once per message after all balance updates, with access to ALL recipient addresses.
   * Placeholders: $sender, $recipients (comma-separated), $initiator, $collectionId, $recipient
   */
  evmQueryChallenges?: iEVMQueryChallenge<T>[];
}

/**
 * Collection invariants with EVM query challenges as WithDetails (metadata populated).
 * Used on BitBadgesCollection responses.
 *
 * @category Interfaces
 */
export interface iCollectionInvariantsWithDetails<T extends NumberType> extends iCollectionInvariants<T> {
  evmQueryChallenges?: iEVMQueryChallengeWithDetails<T>[];
}

/**
 * CollectionStats tracks aggregated statistics for a collection.
 * These are computed on-chain and can be queried via GRPC or precompile.
 *
 * @category Interfaces
 */
export interface iCollectionStats<T extends NumberType> {
  /**
   * Number of unique holders (addresses with non-zero balance)
   */
  holderCount: T;

  /**
   * Circulating supply as Balance[] for proper range handling
   */
  balances: iBalance<T>[];
}
