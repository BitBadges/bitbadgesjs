import {
  CHAIN_PROTOCOL_V36,
  CHAIN_PROTOCOL_V37,
  DEFAULT_CHAIN_PROTOCOL_VERSION,
  LATEST_CHAIN_PROTOCOL_VERSION,
  PROTOCOL_FEATURES,
  PROTOCOL_VERSION_MANIFEST,
  ProtocolVersionError,
  applyProtocolCompatibility,
  assertProtocolCompatible,
  detectAndSyncChainProtocolVersion,
  extractProtocolVersionFromStatus,
  findUnsupportedProtocolFields,
  getDefaultChainProtocolVersion,
  getProtocolFeaturesForVersion,
  isDefaultChainProtocolVersionPinned,
  parseChainUpgradeVersion,
  parsePendingUpgradeInfo,
  resetDefaultChainProtocolVersion,
  sanitizeForProtocolVersion,
  setDefaultChainProtocolVersion,
  supportsProtocolFeature,
  syncProtocolVersionFromStatus
} from '../protocolVersion.js';
import { GetStatusSuccessResponse } from '../../api-indexer/requests/requests.js';
import { BigIntify, Numberify, Stringify } from '../../common/string-numbers.js';
import { Any } from '@bufbuild/protobuf';
import { SignatureAlgorithm } from '../../common/types.js';
import { CollectionApproval } from '../approvals.js';
import { ETHSignatureChallenge, MerkleChallenge, VoteProof, VotingChallenge } from '../misc.js';
import { MsgCastVote } from '../../transactions/messages/bitbadges/tokenization/msgCastVote.js';
import { MsgUniversalUpdateCollection } from '../../transactions/messages/bitbadges/tokenization/msgUniversalUpdateCollection.js';
import { createTransactionPayload, type TxContext } from '../../transactions/messages/base.js';
import { createTransaction } from '../../transactions/messages/transaction.js';
import { createProtoMsg } from '../../transactions/messages/utils.js';
import { buildEIP712TypedData } from '../../eip712/build.js';
import { wrapTxToTypedData } from '../../eip712/wrap.js';
import { BitBadgesSigningClient } from '../../signing/BitBadgesSigningClient.js';
import { MsgExec } from '../../proto/cosmos/authz/v1beta1/tx_pb.js';
import { TxBody } from '../../proto/cosmos/tx/v1beta1/tx_pb.js';
import * as protoChallenges from '../../proto/tokenization/challenges_pb.js';
import * as protoCollections from '../../proto/tokenization/collections_pb.js';
import * as protoQuery from '../../proto/tokenization/query_pb.js';
import * as protoTx from '../../proto/tokenization/tx_pb.js';

const SAMPLE_ADDRESS = 'bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue';
const SAMPLE_PUBKEY = Buffer.from(new Uint8Array(33).fill(2)).toString('base64');
const SAMPLE_ETH_SIGNER = '0x1111111111111111111111111111111111111111';
const SAMPLE_DIGEST = 'a'.repeat(64);
const SAMPLE_MERKLE_ROOT = 'b'.repeat(64);

function makeTxContext(overrides: Partial<TxContext> = {}): TxContext {
  return {
    sender: {
      address: SAMPLE_ADDRESS,
      sequence: '1',
      accountNumber: '42',
      publicKey: SAMPLE_PUBKEY
    },
    fee: {
      amount: '1000',
      denom: 'ubadge',
      gas: '200000'
    },
    memo: '',
    ...overrides
  };
}

function makeCastVoteMsg(transferDigest?: string): MsgCastVote<string> {
  return new MsgCastVote({
    creator: SAMPLE_ADDRESS,
    collectionId: '1',
    approvalLevel: 'collection',
    approverAddress: '',
    approvalId: 'vote-approval-1',
    proposalId: 'prop-1',
    yesWeight: '100',
    ...(transferDigest !== undefined ? { transferDigest } : {})
  });
}

function makeUniversalUpdateMsg(includeV37Fields: boolean): MsgUniversalUpdateCollection<string> {
  return new MsgUniversalUpdateCollection({
    creator: SAMPLE_ADDRESS,
    collectionId: '0',
    updateCollectionApprovals: true,
    collectionApprovals: [
      new CollectionApproval({
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        transferTimes: [{ start: '1', end: '18446744073709551615' }],
        tokenIds: [{ start: '1', end: '1' }],
        ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
        approvalId: 'v37-approval',
        uri: '',
        customData: '',
        version: '0',
        approvalCriteria: {
          merkleChallenges: [
            new MerkleChallenge({
              root: SAMPLE_MERKLE_ROOT,
              expectedProofLength: '1',
              useCreatorAddressAsLeaf: false,
              maxUsesPerLeaf: '1',
              uri: '',
              customData: '',
              challengeTrackerId: 'merkle-1',
              leafSigner: SAMPLE_ETH_SIGNER,
              ...(includeV37Fields ? { leafSignerAlgorithm: SignatureAlgorithm.SIGNATURE_ALGORITHM_ML_DSA_65 } : {})
            })
          ],
          ethSignatureChallenges: [
            new ETHSignatureChallenge({
              signer: SAMPLE_ETH_SIGNER,
              challengeTrackerId: 'eth-1',
              uri: '',
              customData: '',
              ...(includeV37Fields
                ? {
                    algorithm: SignatureAlgorithm.SIGNATURE_ALGORITHM_ML_DSA_65,
                    bindTransferPayload: true
                  }
                : {})
            })
          ],
          votingChallenges: [
            new VotingChallenge({
              voters: [{ address: SAMPLE_ADDRESS, weight: '100' }],
              quorumThreshold: '50',
              proposalId: 'prop-1',
              uri: '',
              customData: '',
              delayAfterQuorum: '0',
              ...(includeV37Fields ? { bindTransferPayload: true } : {})
            })
          ]
        }
      })
    ]
  });
}

afterEach(() => {
  resetDefaultChainProtocolVersion();
});

describe('protocolVersion registry and helpers', () => {
  it('exposes mainnet-safe v36 defaults and v37 latest constants', () => {
    expect(CHAIN_PROTOCOL_V36).toBe(36);
    expect(CHAIN_PROTOCOL_V37).toBe(37);
    expect(DEFAULT_CHAIN_PROTOCOL_VERSION).toBe(36);
    expect(LATEST_CHAIN_PROTOCOL_VERSION).toBe(37);
    expect(getDefaultChainProtocolVersion()).toBe(36);
  });

  it('allows flipping and resetting the runtime default chain protocol version', () => {
    setDefaultChainProtocolVersion(CHAIN_PROTOCOL_V37);
    expect(getDefaultChainProtocolVersion()).toBe(37);
    expect(supportsProtocolFeature('postQuantumChallengeSigs')).toBe(true);

    resetDefaultChainProtocolVersion();
    expect(getDefaultChainProtocolVersion()).toBe(36);
    expect(supportsProtocolFeature('postQuantumChallengeSigs')).toBe(false);

    expect(() => setDefaultChainProtocolVersion(0)).toThrow(RangeError);
    expect(() => setDefaultChainProtocolVersion(-5)).toThrow(RangeError);
    expect(() => setDefaultChainProtocolVersion(36.5)).toThrow(RangeError);
    expect(() => setDefaultChainProtocolVersion(Number.NaN)).toThrow(RangeError);
  });

  it('exports a JSON-serializable PROTOCOL_VERSION_MANIFEST anchored on real v36 -> v37 fields', () => {
    const serialized = JSON.stringify(PROTOCOL_VERSION_MANIFEST);
    const parsed = JSON.parse(serialized);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.defaultVersion).toBe(36);
    expect(parsed.latestVersion).toBe(37);
    expect(parsed.versions).toEqual({ v36: 36, v37: 37 });
    expect(parsed.features.postQuantumChallengeSigs.protoFields).toEqual([
      'MerkleChallenge.leafSignerAlgorithm',
      'ETHSignatureChallenge.algorithm'
    ]);
    expect(parsed.features.payloadBoundChallenges.protoFields).toEqual(
      expect.arrayContaining([
        'ETHSignatureChallenge.bindTransferPayload',
        'VotingChallenge.bindTransferPayload',
        'VoteProof.transferDigest',
        'MsgCastVote.transferDigest',
        'QueryGetVoteRequest.transferDigest',
        'QueryGetVotesRequest.transferDigest'
      ])
    );
    expect(parsed.features.collectionVerifiedStandards.protoFields).toEqual([
      'TokenCollection.createdBlock',
      'TokenCollection.createdTimestamp',
      'TokenCollection.verifiedStandards'
    ]);
    expect(parsed.features.resolveDenomQuery.rpcEndpoints).toEqual(['tokenization.Query/ResolveDenom']);
  });

  describe('parseChainUpgradeVersion', () => {
    it.each([
      ['v36', 36],
      ['V36', 36],
      ['v37', 37],
      ['v37.1', 37],
      ['v37.2.0', 37],
      ['v37-rc1', 37],
      ['v37.1-beta.2', 37],
      ['36', 36],
      [' 37 ', 37],
      [36, 36],
      [37, 37],
      [38, 38]
    ])('parses %j -> %j', (input, expected) => {
      expect(parseChainUpgradeVersion(input)).toBe(expected);
    });

    it.each([
      null,
      undefined,
      '',
      '   ',
      'v',
      'v0',
      '0',
      '-36',
      'v-36',
      '37.a',
      'v37.',
      'vv37',
      'bitbadges-1',
      'invalid',
      0,
      -1,
      36.5,
      Number.NaN,
      Number.POSITIVE_INFINITY
    ])('returns undefined without throwing for %j', (input) => {
      expect(parseChainUpgradeVersion(input as any)).toBeUndefined();
    });
  });

  describe('supportsProtocolFeature and getProtocolFeaturesForVersion', () => {
    const allV37Features = Object.keys(PROTOCOL_FEATURES);

    it('reports no v37 features on v35 and v36', () => {
      expect(getProtocolFeaturesForVersion(35)).toEqual([]);
      expect(getProtocolFeaturesForVersion(36)).toEqual([]);
      for (const id of allV37Features) {
        expect(supportsProtocolFeature(id as any, 35)).toBe(false);
        expect(supportsProtocolFeature(id as any, 36)).toBe(false);
      }
    });

    it('reports all v37 features on v37 and v38', () => {
      expect(getProtocolFeaturesForVersion(37)).toEqual(expect.arrayContaining(allV37Features));
      expect(getProtocolFeaturesForVersion(38)).toEqual(expect.arrayContaining(allV37Features));
      for (const id of allV37Features) {
        expect(supportsProtocolFeature(id as any, 37)).toBe(true);
        expect(supportsProtocolFeature(id as any, 38)).toBe(true);
      }
    });
  });
});

describe('protocol compatibility guard and sanitizer', () => {
  it('treats all default/zero/falsy values as v36-safe with zero false positives', () => {
    const safePayload = {
      merkleChallenges: [
        { leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: 0 },
        { leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: '0' },
        { leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: '' },
        { leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: undefined },
        { leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: 'SIGNATURE_ALGORITHM_UNSPECIFIED' }
      ],
      ethSignatureChallenges: [
        { signer: SAMPLE_ETH_SIGNER, algorithm: 0, bindTransferPayload: false },
        { signer: SAMPLE_ETH_SIGNER, algorithm: 'SIGNATURE_ALGORITHM_UNSPECIFIED', bindTransferPayload: undefined }
      ],
      votingChallenges: [{ voters: [], quorumThreshold: '50', bindTransferPayload: false }],
      voteProofs: [{ proposalId: 'prop-1', voter: SAMPLE_ADDRESS, votedAt: '1', transferDigest: '' }],
      castVote: { creator: SAMPLE_ADDRESS, transferDigest: '' },
      collection: {
        createdBlock: 0,
        createdTimestamp: 0n,
        verifiedStandards: []
      },
      // Unrelated object with a generic `algorithm` property must not false-positive
      unrelatedJwtHeader: { algorithm: 'HS256', typ: 'JWT' }
    };

    expect(findUnsupportedProtocolFields(safePayload, CHAIN_PROTOCOL_V36)).toEqual([]);
    expect(() => assertProtocolCompatible(safePayload, CHAIN_PROTOCOL_V36)).not.toThrow();

    // Protobuf default instances are also v36-safe
    const defaultProtos = [
      new protoChallenges.MerkleChallenge(),
      new protoChallenges.ETHSignatureChallenge(),
      new protoChallenges.VotingChallenge(),
      new protoChallenges.VoteProof(),
      new protoTx.MsgCastVote(),
      new protoCollections.TokenCollection(),
      new protoQuery.QueryGetVoteRequest(),
      new protoQuery.QueryGetVotesRequest()
    ];
    expect(findUnsupportedProtocolFields(defaultProtos, CHAIN_PROTOCOL_V36)).toEqual([]);
  });

  it.each([
    [
      'MerkleChallenge.leafSignerAlgorithm (numeric 2)',
      { merkleChallenges: [{ leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: 2 }] },
      'MerkleChallenge.leafSignerAlgorithm',
      'postQuantumChallengeSigs',
      'merkleChallenges[0].leafSignerAlgorithm'
    ],
    [
      'MerkleChallenge.leafSignerAlgorithm (string ETH_SECP256K1)',
      { merkleChallenges: [{ leafSigner: SAMPLE_ETH_SIGNER, leafSignerAlgorithm: 'SIGNATURE_ALGORITHM_ETH_SECP256K1' }] },
      'MerkleChallenge.leafSignerAlgorithm',
      'postQuantumChallengeSigs',
      'merkleChallenges[0].leafSignerAlgorithm'
    ],
    [
      'ETHSignatureChallenge.algorithm (string ML_DSA_65)',
      { ethSignatureChallenges: [{ signer: SAMPLE_ETH_SIGNER, algorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65' }] },
      'ETHSignatureChallenge.algorithm',
      'postQuantumChallengeSigs',
      'ethSignatureChallenges[0].algorithm'
    ],
    [
      'ETHSignatureChallenge.algorithm (signer heuristic numeric 2)',
      { signer: SAMPLE_ETH_SIGNER, algorithm: 2 },
      'ETHSignatureChallenge.algorithm',
      'postQuantumChallengeSigs',
      'algorithm'
    ],
    [
      'ETHSignatureChallenge.algorithm (standalone unambiguous enum name)',
      { algorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65' },
      'ETHSignatureChallenge.algorithm',
      'postQuantumChallengeSigs',
      'algorithm'
    ],
    [
      'ETHSignatureChallenge.bindTransferPayload',
      { ethSignatureChallenges: [{ signer: SAMPLE_ETH_SIGNER, bindTransferPayload: true }] },
      'ETHSignatureChallenge.bindTransferPayload',
      'payloadBoundChallenges',
      'ethSignatureChallenges[0].bindTransferPayload'
    ],
    [
      'VotingChallenge.bindTransferPayload',
      { votingChallenges: [{ voters: [], quorumThreshold: '50', bindTransferPayload: true }] },
      'VotingChallenge.bindTransferPayload',
      'payloadBoundChallenges',
      'votingChallenges[0].bindTransferPayload'
    ],
    [
      'VoteProof.transferDigest',
      new VoteProof({ proposalId: 'prop-1', voter: SAMPLE_ADDRESS, yesWeight: '100', votedAt: '10', transferDigest: SAMPLE_DIGEST }),
      'VoteProof.transferDigest',
      'payloadBoundChallenges',
      'transferDigest'
    ],
    [
      'MsgCastVote.transferDigest',
      makeCastVoteMsg(SAMPLE_DIGEST),
      'MsgCastVote.transferDigest',
      'payloadBoundChallenges',
      'transferDigest'
    ],
    [
      'QueryGetVoteRequest.transferDigest',
      new protoQuery.QueryGetVoteRequest({ transferDigest: SAMPLE_DIGEST }),
      'QueryGetVoteRequest.transferDigest',
      'payloadBoundChallenges',
      'transferDigest'
    ],
    [
      'QueryGetVotesRequest.transferDigest',
      new protoQuery.QueryGetVotesRequest({ transferDigest: SAMPLE_DIGEST }),
      'QueryGetVotesRequest.transferDigest',
      'payloadBoundChallenges',
      'transferDigest'
    ],
    [
      'TokenCollection.createdBlock',
      new protoCollections.TokenCollection({ createdBlock: 12345n }),
      'TokenCollection.createdBlock',
      'collectionVerifiedStandards',
      'createdBlock'
    ],
    [
      'TokenCollection.createdTimestamp',
      new protoCollections.TokenCollection({ createdTimestamp: 1700000000000n }),
      'TokenCollection.createdTimestamp',
      'collectionVerifiedStandards',
      'createdTimestamp'
    ],
    [
      'TokenCollection.verifiedStandards',
      new protoCollections.TokenCollection({ verifiedStandards: ['Fungible Tokens'] }),
      'TokenCollection.verifiedStandards',
      'collectionVerifiedStandards',
      'verifiedStandards'
    ],
    [
      'QueryResolveDenomRequest.denom',
      new protoQuery.QueryResolveDenomRequest({ denom: 'badges:1:1' }),
      'QueryResolveDenomRequest.denom',
      'resolveDenomQuery',
      'denom'
    ]
  ])('detects, throws, strips on v36 and allows on v37: %s', (_label, payload, expectedProtoField, expectedFeatureId, expectedPath) => {
    const violations = findUnsupportedProtocolFields(payload, CHAIN_PROTOCOL_V36);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      protoField: expectedProtoField,
      featureId: expectedFeatureId,
      fieldPath: expectedPath,
      requiredVersion: 37,
      targetVersion: 36
    });

    // Strict assertion throws typed ProtocolVersionError on v36
    let caught: unknown;
    try {
      assertProtocolCompatible(payload, CHAIN_PROTOCOL_V36);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ProtocolVersionError);
    const pvErr = caught as ProtocolVersionError;
    expect(pvErr.name).toBe('ProtocolVersionError');
    expect(pvErr.targetVersion).toBe(36);
    expect(pvErr.requiredVersion).toBe(37);
    expect(pvErr.featureId).toBe(expectedFeatureId);
    expect(pvErr.fieldPath).toBe(expectedPath);
    expect(pvErr.protoField).toBe(expectedProtoField);
    expect(pvErr.violations).toHaveLength(1);

    // Passes untouched on v37
    expect(findUnsupportedProtocolFields(payload, CHAIN_PROTOCOL_V37)).toEqual([]);
    expect(() => assertProtocolCompatible(payload, CHAIN_PROTOCOL_V37)).not.toThrow();

    // Stripping for v36 removes the violation without mutating the original payload
    const sanitized = sanitizeForProtocolVersion(payload, CHAIN_PROTOCOL_V36);
    expect(sanitized).not.toBe(payload);
    expect(findUnsupportedProtocolFields(sanitized, CHAIN_PROTOCOL_V36)).toEqual([]);
    expect(findUnsupportedProtocolFields(payload, CHAIN_PROTOCOL_V36)).toHaveLength(1);
  });

  it('walks nested collectionApprovals without mutating caller inputs and handles circular references safely', () => {
    const nested = makeUniversalUpdateMsg(true);
    const violations = findUnsupportedProtocolFields(nested, CHAIN_PROTOCOL_V36);
    expect(violations.map((v) => v.fieldPath)).toEqual([
      'collectionApprovals[0].approvalCriteria.merkleChallenges[0].leafSignerAlgorithm',
      'collectionApprovals[0].approvalCriteria.ethSignatureChallenges[0].algorithm',
      'collectionApprovals[0].approvalCriteria.ethSignatureChallenges[0].bindTransferPayload',
      'collectionApprovals[0].approvalCriteria.votingChallenges[0].bindTransferPayload'
    ]);

    const stripped = sanitizeForProtocolVersion(nested, CHAIN_PROTOCOL_V36);
    expect(stripped).toBeInstanceOf(MsgUniversalUpdateCollection);
    expect(findUnsupportedProtocolFields(stripped, CHAIN_PROTOCOL_V36)).toEqual([]);
    // Caller object remains completely unmutated
    expect(nested.collectionApprovals![0].approvalCriteria!.merkleChallenges![0].leafSignerAlgorithm).toBe(
      SignatureAlgorithm.SIGNATURE_ALGORITHM_ML_DSA_65
    );
    expect(nested.collectionApprovals![0].approvalCriteria!.ethSignatureChallenges![0].bindTransferPayload).toBe(true);
    expect(nested.collectionApprovals![0].approvalCriteria!.votingChallenges![0].bindTransferPayload).toBe(true);

    // Circular object safety
    const cyclic: Record<string, unknown> = { bindTransferPayload: true, signer: SAMPLE_ETH_SIGNER };
    cyclic.self = cyclic;

    const cyclicViolations = findUnsupportedProtocolFields(cyclic, CHAIN_PROTOCOL_V36);
    expect(cyclicViolations).toHaveLength(1);
    expect(cyclicViolations[0].fieldPath).toBe('bindTransferPayload');

    const sanitizedCyclic = sanitizeForProtocolVersion(cyclic, CHAIN_PROTOCOL_V36);
    expect('bindTransferPayload' in sanitizedCyclic).toBe(false);
    expect(sanitizedCyclic.self).toBe(sanitizedCyclic);
    expect(cyclic.bindTransferPayload).toBe(true);
  });

  it('supports applyProtocolCompatibility option precedence', () => {
    const v37Msg = makeCastVoteMsg(SAMPLE_DIGEST);

    // Neither option set -> off (backwards-compatible)
    expect(applyProtocolCompatibility(v37Msg)).toBe(v37Msg);
    expect(applyProtocolCompatibility(v37Msg, {})).toBe(v37Msg);

    // Explicit off -> bypass even with protocolVersion: 36
    expect(applyProtocolCompatibility(v37Msg, { protocolVersion: 36, protocolCompatMode: 'off' })).toBe(v37Msg);

    // Explicit version defaults to strict
    expect(() => applyProtocolCompatibility(v37Msg, { protocolVersion: 36 })).toThrow(ProtocolVersionError);
    expect(applyProtocolCompatibility(v37Msg, { protocolVersion: 37 })).toBe(v37Msg);

    // Mode without explicit version uses runtime default
    expect(() => applyProtocolCompatibility(v37Msg, { protocolCompatMode: 'strict' })).toThrow(ProtocolVersionError);
    setDefaultChainProtocolVersion(37);
    expect(applyProtocolCompatibility(v37Msg, { protocolCompatMode: 'strict' })).toBe(v37Msg);
  });
});

describe('end-to-end transaction and EIP-712 creation in v36 and v37 modes', () => {
  it('enforces and strips MsgCastVote.transferDigest across signDirect, legacyAmino, and EIP-712', () => {
    const v36Msg = makeCastVoteMsg();
    const v37Msg = makeCastVoteMsg(SAMPLE_DIGEST);

    // v36 strict throws before encoding
    expect(() => createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36 }), v37Msg as any)).toThrow(
      ProtocolVersionError
    );

    // v36 strip produces byte-for-byte identical payloads to a pure v36 message
    const pureV36Payload = createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36 }), v36Msg as any);
    const strippedV36Payload = createTransactionPayload(
      makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36, protocolCompatMode: 'strip' }),
      v37Msg as any
    );

    expect(strippedV36Payload.signDirect.signBytes).toBe(pureV36Payload.signDirect.signBytes);
    expect(strippedV36Payload.legacyAmino.signBytes).toBe(pureV36Payload.legacyAmino.signBytes);
    expect(strippedV36Payload.eip712).toEqual(pureV36Payload.eip712);
    expect((strippedV36Payload.eip712!.message.msg0 as any).value.transferDigest).toBeUndefined();
    // Caller's v37Msg was not mutated
    expect(v37Msg.transferDigest).toBe(SAMPLE_DIGEST);

    // v37 mode preserves transferDigest in Protobuf, Amino, and EIP-712
    const v37Payload = createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V37 }), v37Msg as any);
    expect(v37Payload.signDirect.signBytes).not.toBe(pureV36Payload.signDirect.signBytes);
    expect((v37Payload.eip712!.message.msg0 as any).value.transferDigest).toBe(SAMPLE_DIGEST);
    expect(new TextDecoder().decode(v37Payload.legacyAmino.signDocBytes)).toContain(SAMPLE_DIGEST);

    // Backwards-compatible default (no protocolVersion/protocolCompatMode passed) preserves existing behavior
    const legacyDefaultPayload = createTransactionPayload(makeTxContext(), v37Msg as any);
    expect(legacyDefaultPayload.signDirect.signBytes).toBe(v37Payload.signDirect.signBytes);
  });

  it('enforces and strips nested MsgUniversalUpdateCollection v37 challenge fields in v36 vs v37 mode', () => {
    const v36Update = makeUniversalUpdateMsg(false);
    const v37Update = makeUniversalUpdateMsg(true);

    // v36 strict rejects with all 4 nested violations
    let caught: unknown;
    try {
      createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36 }), v37Update as any);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ProtocolVersionError);
    expect((caught as ProtocolVersionError).violations).toHaveLength(4);

    // v36 strip produces identical Protobuf + Amino + EIP-712 bytes to pure v36 update
    const pureV36 = createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36 }), v36Update as any);
    const strippedV36 = createTransactionPayload(
      makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36, protocolCompatMode: 'strip' }),
      v37Update as any
    );

    expect(strippedV36.signDirect.signBytes).toBe(pureV36.signDirect.signBytes);
    expect(strippedV36.legacyAmino.signBytes).toBe(pureV36.legacyAmino.signBytes);
    expect(strippedV36.eip712).toEqual(pureV36.eip712);

    // v37 mode preserves all nested v37 fields in EIP-712 & Protobuf
    const v37Payload = createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V37 }), v37Update as any);
    const criteria = (v37Payload.eip712!.message.msg0 as any).value.collectionApprovals[0].approvalCriteria;
    expect(criteria.merkleChallenges[0].leafSignerAlgorithm).toBe(2);
    expect(criteria.ethSignatureChallenges[0].algorithm).toBe(2);
    expect(criteria.ethSignatureChallenges[0].bindTransferPayload).toBe(true);
    expect(criteria.votingChallenges[0].bindTransferPayload).toBe(true);
  });

  it('guards buildEIP712TypedData, wrapTxToTypedData, and createTransaction directly', () => {
    const v37Proto = makeCastVoteMsg(SAMPLE_DIGEST).toProto();
    const v36Proto = makeCastVoteMsg().toProto();

    // buildEIP712TypedData
    expect(() =>
      buildEIP712TypedData({
        messages: [v37Proto],
        cosmosChainId: 'bitbadges-1',
        eip155ChainId: 50024,
        fee: { amount: '1000', denom: 'ubadge', gas: '200000' },
        sequence: '1',
        accountNumber: '42',
        protocolVersion: CHAIN_PROTOCOL_V36
      })
    ).toThrow(ProtocolVersionError);

    const strippedEip712 = buildEIP712TypedData({
      messages: [v37Proto],
      cosmosChainId: 'bitbadges-1',
      eip155ChainId: 50024,
      fee: { amount: '1000', denom: 'ubadge', gas: '200000' },
      sequence: '1',
      accountNumber: '42',
      protocolVersion: CHAIN_PROTOCOL_V36,
      protocolCompatMode: 'strip'
    });
    const pureV36Eip712 = buildEIP712TypedData({
      messages: [v36Proto],
      cosmosChainId: 'bitbadges-1',
      eip155ChainId: 50024,
      fee: { amount: '1000', denom: 'ubadge', gas: '200000' },
      sequence: '1',
      accountNumber: '42',
      protocolVersion: CHAIN_PROTOCOL_V36
    });
    expect(strippedEip712).toEqual(pureV36Eip712);
    expect(v37Proto.transferDigest).toBe(SAMPLE_DIGEST);

    const v37Eip712 = buildEIP712TypedData({
      messages: [v37Proto],
      cosmosChainId: 'bitbadges-1',
      eip155ChainId: 50024,
      fee: { amount: '1000', denom: 'ubadge', gas: '200000' },
      sequence: '1',
      accountNumber: '42',
      protocolVersion: CHAIN_PROTOCOL_V37
    });
    expect((v37Eip712.message.msg0 as any).value.transferDigest).toBe(SAMPLE_DIGEST);

    // wrapTxToTypedData with raw Amino StdSignDoc
    const rawSignDoc = {
      account_number: '42',
      chain_id: 'bitbadges-1',
      fee: { amount: [{ amount: '1000', denom: 'ubadge' }], gas: '200000' },
      memo: '',
      msgs: [
        {
          type: 'tokenization/CastVote',
          value: {
            creator: SAMPLE_ADDRESS,
            collectionId: '1',
            approvalLevel: 'collection',
            approvalId: 'vote-1',
            proposalId: 'prop-1',
            yesWeight: '100',
            transferDigest: SAMPLE_DIGEST
          }
        }
      ],
      sequence: '1'
    };
    expect(() => wrapTxToTypedData(rawSignDoc, 50024, { protocolVersion: CHAIN_PROTOCOL_V36 })).toThrow(ProtocolVersionError);
    const wrappedStripped = wrapTxToTypedData(rawSignDoc, 50024, {
      protocolVersion: CHAIN_PROTOCOL_V36,
      protocolCompatMode: 'strip'
    });
    expect((wrappedStripped.message.msg0 as any).value.transferDigest).toBeUndefined();
    expect(rawSignDoc.msgs[0].value.transferDigest).toBe(SAMPLE_DIGEST);

    // createTransaction direct entrypoint
    const wrappedV37 = createProtoMsg(v37Proto);
    expect(() =>
      createTransaction(wrappedV37, '', '1000', 'ubadge', '200000', SAMPLE_PUBKEY, '1', '42', 'bitbadges-1', 'secp256k1', {
        protocolVersion: CHAIN_PROTOCOL_V36
      })
    ).toThrow(ProtocolVersionError);

    const txStripped = createTransaction(
      wrappedV37,
      '',
      '1000',
      'ubadge',
      '200000',
      SAMPLE_PUBKEY,
      '1',
      '42',
      'bitbadges-1',
      'secp256k1',
      { protocolVersion: CHAIN_PROTOCOL_V36, protocolCompatMode: 'strip' }
    );
    const txPureV36 = createTransaction(
      createProtoMsg(v36Proto),
      '',
      '1000',
      'ubadge',
      '200000',
      SAMPLE_PUBKEY,
      '1',
      '42',
      'bitbadges-1',
      'secp256k1',
      { protocolVersion: CHAIN_PROTOCOL_V36 }
    );
    expect(txStripped.signDirect.signBytes).toBe(txPureV36.signDirect.signBytes);
    expect(txStripped.legacyAmino.signBytes).toBe(txPureV36.legacyAmino.signBytes);
  });
});

describe('protocolVersion hardening & regression coverage', () => {
  it('unpacks and re-serializes google.protobuf.Any inside MsgExec & TxBody and enforces EIP-712 defense-in-depth', () => {
    const v37Vote = makeCastVoteMsg(SAMPLE_DIGEST).toProto();
    const v36Vote = makeCastVoteMsg().toProto();

    const v37Exec = new MsgExec({
      grantee: SAMPLE_ADDRESS,
      msgs: [Any.pack(v37Vote)]
    });
    const v36Exec = new MsgExec({
      grantee: SAMPLE_ADDRESS,
      msgs: [Any.pack(v36Vote)]
    });

    // Detects transferDigest inside MsgExec.msgs[0] (google.protobuf.Any)
    const execViolations = findUnsupportedProtocolFields(v37Exec, CHAIN_PROTOCOL_V36);
    expect(execViolations).toHaveLength(1);
    expect(execViolations[0]).toMatchObject({
      protoField: 'MsgCastVote.transferDigest',
      featureId: 'payloadBoundChallenges',
      fieldPath: 'msgs[0].value.transferDigest',
      targetVersion: 36,
      requiredVersion: 37
    });

    // Detects inside TxBody.messages[0] (google.protobuf.Any)
    const txBody = new TxBody({ messages: [Any.pack(v37Vote)] });
    expect(findUnsupportedProtocolFields(txBody, CHAIN_PROTOCOL_V36)).toHaveLength(1);

    // Sanitize re-serializes the packed Any without mutating the original MsgExec
    const sanitizedExec = sanitizeForProtocolVersion(v37Exec, CHAIN_PROTOCOL_V36);
    expect(findUnsupportedProtocolFields(sanitizedExec, CHAIN_PROTOCOL_V36)).toEqual([]);
    const unpackedSanitized = protoTx.MsgCastVote.fromBinary(sanitizedExec.msgs[0].value);
    expect(unpackedSanitized.transferDigest).toBe('');
    const unpackedOriginal = protoTx.MsgCastVote.fromBinary(v37Exec.msgs[0].value);
    expect(unpackedOriginal.transferDigest).toBe(SAMPLE_DIGEST);

    // End-to-end createTransactionPayload + buildEIP712TypedData with Any-wrapped MsgExec
    expect(() => createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36 }), v37Exec)).toThrow(
      ProtocolVersionError
    );

    const pureV36Payload = createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36 }), v36Exec);
    const strippedV36Payload = createTransactionPayload(
      makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V36, protocolCompatMode: 'strip' }),
      v37Exec
    );
    expect(strippedV36Payload.signDirect.signBytes).toBe(pureV36Payload.signDirect.signBytes);
    expect(strippedV36Payload.legacyAmino.signBytes).toBe(pureV36Payload.legacyAmino.signBytes);
    expect(strippedV36Payload.eip712).toEqual(pureV36Payload.eip712);

    const v37Payload = createTransactionPayload(makeTxContext({ protocolVersion: CHAIN_PROTOCOL_V37 }), v37Exec);
    expect((v37Payload.eip712!.message.msg0 as any).value.msgs[0].value.transferDigest).toBe(SAMPLE_DIGEST);

    // Defense-in-depth in buildEIP712TypedData even when Any unpacking is disabled (anyResolver: null)
    expect(() =>
      buildEIP712TypedData({
        messages: [v37Exec],
        cosmosChainId: 'bitbadges-1',
        eip155ChainId: 50024,
        fee: { amount: '1000', denom: 'ubadge', gas: '200000' },
        sequence: '1',
        accountNumber: '42',
        protocolVersion: CHAIN_PROTOCOL_V36,
        anyResolver: null
      })
    ).toThrow(ProtocolVersionError);
  });

  it('propagates per-tx protocolVersion and protocolCompatMode through BitBadgesSigningClient simulation paths', async () => {
    const v37Msg = makeCastVoteMsg(SAMPLE_DIGEST);
    const postSpy = jest.fn().mockResolvedValue({
      data: { gas_info: { gas_used: '100000' }, result: { events: [] } }
    });
    const getSpy = jest.fn().mockResolvedValue({
      data: {
        account: {
          account_number: '42',
          sequence: '1',
          pub_key: { key: SAMPLE_PUBKEY }
        }
      }
    });

    const cosmosAdapter: any = {
      chainType: 'cosmos',
      address: SAMPLE_ADDRESS,
      getPublicKey: jest.fn().mockResolvedValue(SAMPLE_PUBKEY),
      signDirect: jest.fn().mockResolvedValue({ signature: '00'.repeat(64), publicKey: SAMPLE_PUBKEY }),
      supportsSignDirect: () => true,
      supportsSignAmino: () => false,
      supportsEvmTransaction: () => false,
      supportsSignTypedData: () => false
    };

    const client = new BitBadgesSigningClient({
      adapter: cosmosAdapter,
      protocolVersion: CHAIN_PROTOCOL_V37
    });
    (client as any).axiosInstance = { get: getSpy, post: postSpy };

    // Per-tx override protocolVersion: 36 rejects during simulate() even though client defaults to 37
    await expect(client.simulate([v37Msg], { protocolVersion: CHAIN_PROTOCOL_V36 })).rejects.toThrow(ProtocolVersionError);
    expect(postSpy).not.toHaveBeenCalled();

    // Per-tx override protocolVersion: 36 rejects during simulateAndReview()
    await expect(client.simulateAndReview([v37Msg], { protocolVersion: CHAIN_PROTOCOL_V36 })).rejects.toThrow(
      ProtocolVersionError
    );
    expect(postSpy).not.toHaveBeenCalled();

    // Per-tx override protocolVersion: 36 rejects during resolveCosmosFee inside signAndBroadcast()
    await expect(
      client.signAndBroadcast([v37Msg], { simulate: true, protocolVersion: CHAIN_PROTOCOL_V36 })
    ).rejects.toThrow(ProtocolVersionError);
    expect(postSpy).not.toHaveBeenCalled();

    // Per-tx override protocolCompatMode: 'strip' strips transferDigest before posting simulation payload
    await client.simulate([v37Msg], { protocolVersion: CHAIN_PROTOCOL_V36, protocolCompatMode: 'strip' });
    expect(postSpy).toHaveBeenCalledTimes(1);
    const postedBody = postSpy.mock.calls[0][1];
    expect(JSON.stringify(postedBody)).not.toContain(SAMPLE_DIGEST);

    // EVM adapter path: simulateEvm & simulateCosmosForEvents honor per-tx protocolVersion
    const evmAdapter: any = {
      chainType: 'evm',
      address: SAMPLE_ETH_SIGNER,
      getPublicKey: jest.fn().mockResolvedValue(SAMPLE_PUBKEY),
      estimateEvmGas: jest.fn().mockResolvedValue(100000n),
      sendEvmTransaction: jest.fn().mockResolvedValue('0xhash'),
      supportsSignDirect: () => false,
      supportsSignAmino: () => false,
      supportsEvmTransaction: () => true,
      supportsSignTypedData: () => true
    };
    const evmClient = new BitBadgesSigningClient({
      adapter: evmAdapter,
      protocolVersion: CHAIN_PROTOCOL_V37
    });
    (evmClient as any).axiosInstance = { get: getSpy, post: postSpy };
    await expect(evmClient.simulate([v37Msg], { protocolVersion: CHAIN_PROTOCOL_V36 })).rejects.toThrow(ProtocolVersionError);
  });

  it('prevents __proto__ own-property prototype mutation during sanitizeForProtocolVersion', () => {
    const parsed = JSON.parse('{"__proto__": {"polluted": true}, "bindTransferPayload": true, "safe": 1}');
    const sanitized = sanitizeForProtocolVersion(parsed, CHAIN_PROTOCOL_V36) as Record<string, unknown>;

    expect('bindTransferPayload' in sanitized).toBe(false);
    expect(sanitized.safe).toBe(1);
    expect(Object.getPrototypeOf(sanitized)).toBe(Object.prototype);
    expect(({} as any).polluted).toBeUndefined();
    expect((sanitized as any).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(sanitized, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(sanitized, '__proto__')?.value).toEqual({ polluted: true });
  });

  it('avoids false positives on unrelated algorithm, createdBlock, createdTimestamp, and verifiedStandards fields', () => {
    const unrelatedPayloads = [
      // Generic algorithm values outside explicit ETHSignatureChallenge context
      { algorithm: 1 },
      { algorithm: 2 },
      { algorithm: '1' },
      { algorithm: '2' },
      { algorithm: 'HS256' },
      { signer: 'alice', algorithm: 'HS256' },
      // AddressListDoc shape
      { listId: 'list-1', addresses: [SAMPLE_ADDRESS], createdBlock: 500, createdTimestamp: 1700000000000 },
      // CollectionIndexDoc / lightweight reference without TokenCollection structural markers
      { collectionId: '1', createdBlock: 500, createdTimestamp: 1700000000000 },
      // Arbitrary CosmWasm execute message JSON
      { execute: { mint: { createdBlock: 123, createdTimestamp: 456, verifiedStandards: ['custom'] } } }
    ];

    for (const payload of unrelatedPayloads) {
      expect(findUnsupportedProtocolFields(payload, CHAIN_PROTOCOL_V36)).toEqual([]);
      expect(() => assertProtocolCompatible(payload, CHAIN_PROTOCOL_V36)).not.toThrow();
    }

    // Real TokenCollection-shaped plain object IS detected
    const realCollectionObj = {
      collectionId: '1',
      standards: ['Fungible Tokens'],
      createdBlock: 500,
      createdTimestamp: 1700000000000,
      verifiedStandards: ['Fungible Tokens']
    };
    const collectionViolations = findUnsupportedProtocolFields(realCollectionObj, CHAIN_PROTOCOL_V36);
    expect(collectionViolations.map((v) => v.protoField)).toEqual([
      'TokenCollection.createdBlock',
      'TokenCollection.createdTimestamp',
      'TokenCollection.verifiedStandards'
    ]);
  });

  it('covers all QueryResolveDenomResponse fields including wrapperPath, aliasPath, and snake_case aliases', () => {
    const fullResp = new protoQuery.QueryResolveDenomResponse({
      pathType: 'wrapper',
      collectionId: '1',
      baseDenom: 'badges:1:1',
      matchedTokenId: '1',
      wrapperPath: new protoCollections.CosmosCoinWrapperPath({ denom: 'badges:1:1' }),
      aliasPath: new protoCollections.AliasPath({ denom: 'badgeslp:1' })
    });

    const violations = findUnsupportedProtocolFields(fullResp, CHAIN_PROTOCOL_V36);
    expect(violations.map((v) => v.protoField)).toEqual([
      'QueryResolveDenomResponse.pathType',
      'QueryResolveDenomResponse.collectionId',
      'QueryResolveDenomResponse.baseDenom',
      'QueryResolveDenomResponse.matchedTokenId',
      'QueryResolveDenomResponse.wrapperPath',
      'QueryResolveDenomResponse.aliasPath'
    ]);

    const sanitizedResp = sanitizeForProtocolVersion(fullResp, CHAIN_PROTOCOL_V36);
    expect(findUnsupportedProtocolFields(sanitizedResp, CHAIN_PROTOCOL_V36)).toEqual([]);
    expect(sanitizedResp.wrapperPath).toBeUndefined();
    expect(sanitizedResp.aliasPath).toBeUndefined();

    // Snake-case JSON form on a class named QueryResolveDenomResponse
    class QueryResolveDenomResponse {
      path_type = 'alias';
      collection_id = '2';
      base_denom = 'badgeslp:2';
      matched_token_id = '5';
      wrapper_path = { denom: 'badges:2:5' };
      alias_path = { denom: 'badgeslp:2' };
    }
    const snakeViolations = findUnsupportedProtocolFields(new QueryResolveDenomResponse(), CHAIN_PROTOCOL_V36);
    expect(snakeViolations.map((v) => v.protoField)).toEqual([
      'QueryResolveDenomResponse.pathType',
      'QueryResolveDenomResponse.collectionId',
      'QueryResolveDenomResponse.baseDenom',
      'QueryResolveDenomResponse.matchedTokenId',
      'QueryResolveDenomResponse.wrapperPath',
      'QueryResolveDenomResponse.aliasPath'
    ]);

    // Wire-encoded string "0" on QueryResolveDenomResponse string fields is non-empty on v36
    const zeroStrResp = new protoQuery.QueryResolveDenomResponse({
      collectionId: '0',
      matchedTokenId: '0'
    });
    const zeroStrViolations = findUnsupportedProtocolFields(zeroStrResp, CHAIN_PROTOCOL_V36);
    expect(zeroStrViolations.map((v) => v.protoField)).toEqual([
      'QueryResolveDenomResponse.collectionId',
      'QueryResolveDenomResponse.matchedTokenId'
    ]);
  });

  it('sanitizes shared object references independently per parent context bucket without cross-context corruption', () => {
    const shared = { algorithm: 2, note: 'keep' };
    const payload = {
      unrelatedMeta: shared,
      ethSignatureChallenges: [shared]
    };

    const sanitized = sanitizeForProtocolVersion(payload, CHAIN_PROTOCOL_V36);
    // Unrelated context keeps generic `algorithm: 2`
    expect(sanitized.unrelatedMeta.algorithm).toBe(2);
    expect(sanitized.unrelatedMeta.note).toBe('keep');
    // Explicit ETHSignatureChallenge context strips `algorithm`
    expect('algorithm' in sanitized.ethSignatureChallenges[0]).toBe(false);
    expect(sanitized.ethSignatureChallenges[0].note).toBe('keep');
    // Original shared object unmutated
    expect(shared.algorithm).toBe(2);
  });

  it('rejects unrecognized protocolCompatMode values with RangeError', () => {
    const msg = makeCastVoteMsg(SAMPLE_DIGEST);
    expect(() =>
      applyProtocolCompatibility(msg, { protocolVersion: 36, protocolCompatMode: 'strcit' as any })
    ).toThrow(RangeError);
    expect(() =>
      applyProtocolCompatibility(msg, { protocolCompatMode: 'warn' as any })
    ).toThrow(RangeError);
  });

  it('preserves Node Buffer instances in sanitizeForProtocolVersion without mutating original', () => {
    const original = { raw: Buffer.from('hello-bitbadges', 'utf8'), bindTransferPayload: true };
    const sanitized = sanitizeForProtocolVersion(original, CHAIN_PROTOCOL_V36);

    expect(Buffer.isBuffer(sanitized.raw)).toBe(true);
    expect(sanitized.raw).not.toBe(original.raw);
    expect(sanitized.raw.toString('utf8')).toBe('hello-bitbadges');
    sanitized.raw[0] = 0x58;
    expect(original.raw.toString('utf8')).toBe('hello-bitbadges');
  });

  it('strips explicit zero-value v37 keys from plain Amino JSON in strip mode so EIP-712 types match v36', () => {
    const signDocWithExplicitZeroes = {
      account_number: '42',
      chain_id: 'bitbadges-1',
      fee: { amount: [{ amount: '1000', denom: 'ubadge' }], gas: '200000' },
      memo: '',
      msgs: [
        {
          type: 'tokenization/CastVote',
          value: {
            creator: SAMPLE_ADDRESS,
            collectionId: '1',
            approvalLevel: 'collection',
            approvalId: 'vote-1',
            proposalId: 'prop-1',
            yesWeight: '100',
            transferDigest: ''
          }
        }
      ],
      sequence: '1'
    };

    const cleanV36SignDoc = {
      ...signDocWithExplicitZeroes,
      msgs: [
        {
          type: 'tokenization/CastVote',
          value: {
            creator: SAMPLE_ADDRESS,
            collectionId: '1',
            approvalLevel: 'collection',
            approvalId: 'vote-1',
            proposalId: 'prop-1',
            yesWeight: '100'
          }
        }
      ]
    };

    // Strict mode treats explicit zero values as v36-safe
    expect(() => assertProtocolCompatible(signDocWithExplicitZeroes, CHAIN_PROTOCOL_V36)).not.toThrow();

    // Strip mode omits explicit zero-value v37 keys so EIP-712 types and message match pure v36 exactly
    const strippedTypedData = wrapTxToTypedData(signDocWithExplicitZeroes, 50024, {
      protocolVersion: CHAIN_PROTOCOL_V36,
      protocolCompatMode: 'strip'
    });
    const pureV36TypedData = wrapTxToTypedData(cleanV36SignDoc, 50024, {
      protocolVersion: CHAIN_PROTOCOL_V36
    });
    expect(strippedTypedData).toEqual(pureV36TypedData);
    expect(JSON.stringify(strippedTypedData.types)).not.toContain('transferDigest');
    // Original input unmutated
    expect('transferDigest' in signDocWithExplicitZeroes.msgs[0].value).toBe(true);
  });

  it('traverses deep shared-reference diamond DAGs in linear O(V + E) time', () => {
    // 32-level diamond DAG has 2^32 (~4.3 billion) distinct root-to-leaf paths
    let cleanNode: Record<string, unknown> = { leaf: 'ok' };
    for (let i = 0; i < 32; i++) {
      cleanNode = { left: cleanNode, right: cleanNode };
    }
    const t0 = Date.now();
    expect(findUnsupportedProtocolFields(cleanNode, CHAIN_PROTOCOL_V36)).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(200);

    let dirtyNode: Record<string, unknown> = { bindTransferPayload: true };
    for (let i = 0; i < 32; i++) {
      dirtyNode = { left: dirtyNode, right: dirtyNode };
    }
    const t1 = Date.now();
    const dirtyViolations = findUnsupportedProtocolFields(dirtyNode, CHAIN_PROTOCOL_V36);
    expect(dirtyViolations).toHaveLength(1);
    expect(Date.now() - t1).toBeLessThan(200);
  });

  it('deep-freezes PROTOCOL_FEATURES and PROTOCOL_VERSION_MANIFEST against runtime mutation', () => {
    expect(Object.isFrozen(PROTOCOL_FEATURES)).toBe(true);
    expect(Object.isFrozen(PROTOCOL_FEATURES.postQuantumChallengeSigs)).toBe(true);
    expect(Object.isFrozen(PROTOCOL_FEATURES.postQuantumChallengeSigs.protoFields)).toBe(true);
    expect(Object.isFrozen(PROTOCOL_FEATURES.resolveDenomQuery.rpcEndpoints)).toBe(true);
    expect(Object.isFrozen(PROTOCOL_VERSION_MANIFEST)).toBe(true);
    expect(Object.isFrozen(PROTOCOL_VERSION_MANIFEST.versions)).toBe(true);
    expect(Object.isFrozen(PROTOCOL_VERSION_MANIFEST.features)).toBe(true);

    expect(() => {
      (PROTOCOL_FEATURES.postQuantumChallengeSigs as any).minVersion = 1;
    }).toThrow(TypeError);
    expect(() => {
      (PROTOCOL_FEATURES.postQuantumChallengeSigs.protoFields as any).push('Fake.field');
    }).toThrow(TypeError);
    expect(() => {
      (PROTOCOL_VERSION_MANIFEST.versions as any).v36 = 99;
    }).toThrow(TypeError);
  });
});

describe('status-based protocolVersion syncing and GetStatusSuccessResponse preservation', () => {
  const makeRawStatus = (overrides: Record<string, unknown> = {}) => ({
    status: {
      _docId: 'status',
      block: { height: '5000000', timestamp: '1730000000000', txIndex: '0' },
      nextCollectionId: '42',
      gasPrice: 0.025
    },
    outOfSync: false,
    prices: { ubadge: 0.05 },
    ...overrides
  });

  describe('syncProtocolVersionFromStatus', () => {
    it('syncs 36, 37, and string upgrade names ("v37", "v38.1-rc1") monotonically when unpinned', () => {
      expect(getDefaultChainProtocolVersion()).toBe(36);
      expect(isDefaultChainProtocolVersionPinned()).toBe(false);

      expect(syncProtocolVersionFromStatus({ protocolVersion: 36 })).toBe(36);
      expect(getDefaultChainProtocolVersion()).toBe(36);

      expect(syncProtocolVersionFromStatus({ protocolVersion: 37 })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);
      expect(isDefaultChainProtocolVersionPinned()).toBe(false);

      expect(syncProtocolVersionFromStatus({ protocolVersion: 'v38.1-rc1' })).toBe(38);
      expect(getDefaultChainProtocolVersion()).toBe(38);

      // Reset and confirm string "v37" works from baseline
      resetDefaultChainProtocolVersion();
      expect(syncProtocolVersionFromStatus({ protocolVersion: 'v37' })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);
    });

    it('prevents passive downgrades by default (allowDowngrade: false) and allows explicit opt-in downgrade', () => {
      expect(syncProtocolVersionFromStatus({ protocolVersion: 37 })).toBe(37);

      // Passive rolling-upgrade polling never flaps 37 -> 36
      expect(syncProtocolVersionFromStatus({ protocolVersion: 36 })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);

      // Explicit opt-in allows intentional 37 -> 36 downgrade
      expect(syncProtocolVersionFromStatus({ protocolVersion: 36 }, { allowDowngrade: true })).toBe(36);
      expect(getDefaultChainProtocolVersion()).toBe(36);
    });

    it('rejects sub-baseline (< 36) status versions unless force: true', () => {
      expect(syncProtocolVersionFromStatus({ protocolVersion: 1 })).toBe(36);
      expect(syncProtocolVersionFromStatus({ protocolVersion: 35 })).toBe(36);
      expect(syncProtocolVersionFromStatus({ protocolVersion: 1 }, { allowDowngrade: true })).toBe(36);
      expect(getDefaultChainProtocolVersion()).toBe(36);

      expect(syncProtocolVersionFromStatus({ protocolVersion: 35 }, { force: true })).toBe(35);
      expect(getDefaultChainProtocolVersion()).toBe(35);
    });

    it('skips syncing when status.outOfSync is true unless force: true', () => {
      expect(syncProtocolVersionFromStatus({ protocolVersion: 37, outOfSync: true })).toBe(36);
      expect(getDefaultChainProtocolVersion()).toBe(36);

      expect(syncProtocolVersionFromStatus({ protocolVersion: 37, outOfSync: true }, { force: true })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);
    });

    it('prefers protocolVersion over chainProtocolVersion and falls back cleanly', () => {
      expect(syncProtocolVersionFromStatus({ protocolVersion: 36, chainProtocolVersion: 37 })).toBe(36);
      expect(syncProtocolVersionFromStatus({ chainProtocolVersion: 37 })).toBe(37);
      expect(syncProtocolVersionFromStatus({ protocolVersion: 'invalid', chainProtocolVersion: 'v38' })).toBe(38);
      expect(extractProtocolVersionFromStatus({ chainProtocolVersion: 'v37' })).toBe(37);
    });

    it('preserves the current safe default on missing, null, array, or invalid inputs', () => {
      const arrayWithProps = Object.assign([], { protocolVersion: 37 });
      expect(extractProtocolVersionFromStatus(arrayWithProps as any)).toBeUndefined();
      expect(syncProtocolVersionFromStatus(arrayWithProps as any)).toBe(36);
      expect(syncProtocolVersionFromStatus([] as any)).toBe(36);
      expect(syncProtocolVersionFromStatus(undefined)).toBe(36);
      expect(syncProtocolVersionFromStatus(null)).toBe(36);
      expect(syncProtocolVersionFromStatus({})).toBe(36);
      expect(syncProtocolVersionFromStatus({ protocolVersion: 'invalid' })).toBe(36);
      expect(syncProtocolVersionFromStatus({ protocolVersion: 0 })).toBe(36);
      expect(syncProtocolVersionFromStatus({ protocolVersion: -37 })).toBe(36);
      expect(syncProtocolVersionFromStatus({ protocolVersion: Number.NaN })).toBe(36);
      expect(getDefaultChainProtocolVersion()).toBe(36);
    });

    it('honors explicit setDefaultChainProtocolVersion pins unless force: true or reset', () => {
      setDefaultChainProtocolVersion(CHAIN_PROTOCOL_V36);
      expect(isDefaultChainProtocolVersionPinned()).toBe(true);

      // Explicit pin blocks status sync
      expect(syncProtocolVersionFromStatus({ protocolVersion: 37 })).toBe(36);
      expect(getDefaultChainProtocolVersion()).toBe(36);

      // Explicit force option overrides pin
      expect(syncProtocolVersionFromStatus({ protocolVersion: 37 }, { force: true })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);
      expect(isDefaultChainProtocolVersionPinned()).toBe(true);

      // Subsequent non-forced sync remains blocked while pinned
      expect(syncProtocolVersionFromStatus({ protocolVersion: 38 })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);

      // Reset clears the explicit pin so auto-sync works again
      resetDefaultChainProtocolVersion();
      expect(isDefaultChainProtocolVersionPinned()).toBe(false);
      expect(syncProtocolVersionFromStatus({ protocolVersion: 37 })).toBe(37);
      expect(getDefaultChainProtocolVersion()).toBe(37);
    });

    it('guards SSR global mutation when clientOnly: true', () => {
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const prevWindow = (globalThis as any).window;
      try {
        delete (globalThis as any).window;
        expect(syncProtocolVersionFromStatus({ protocolVersion: 37 }, { clientOnly: true })).toBe(36);
        expect(getDefaultChainProtocolVersion()).toBe(36);

        (globalThis as any).window = {};
        expect(syncProtocolVersionFromStatus({ protocolVersion: 37 }, { clientOnly: true })).toBe(37);
        expect(getDefaultChainProtocolVersion()).toBe(37);
      } finally {
        if (hadWindow) {
          (globalThis as any).window = prevWindow;
        } else {
          delete (globalThis as any).window;
        }
      }
    });
  });

  describe('parsePendingUpgradeInfo', () => {
    it('normalizes valid numeric and uint64 string upgrade heights and returns a fresh copy', () => {
      const src = { name: ' v37 ', height: 5_000_000 };
      const parsedNum = parsePendingUpgradeInfo(src);
      expect(parsedNum).toEqual({ name: 'v37', height: 5_000_000 });
      src.name = 'mutated';
      expect(parsedNum?.name).toBe('v37');

      expect(parsePendingUpgradeInfo({ name: 'v37', height: ' 9007199254740993 ' })).toEqual({
        name: 'v37',
        height: '9007199254740993'
      });

      // Exact uint64 max boundary is accepted
      expect(parsePendingUpgradeInfo({ name: 'v37', height: '18446744073709551615' })).toEqual({
        name: 'v37',
        height: '18446744073709551615'
      });
    });

    it.each([
      null,
      undefined,
      {},
      [],
      Object.assign([], { name: 'v37', height: 10 }),
      { name: '', height: 10 },
      { name: '   ', height: 10 },
      { name: 'v37', height: 0 },
      { name: 'v37', height: -1 },
      { name: 'v37', height: 12.5 },
      { name: 'v37', height: Number.MAX_SAFE_INTEGER + 1 },
      { name: 'v37', height: '0' },
      { name: 'v37', height: '0123' },
      { name: 'v37', height: '18446744073709551616' }, // uint64 max + 1
      { name: 'v37', height: '999999999999999999999' }, // 21 digits
      { name: 'v37', height: 'abc' },
      { name: 'v37', height: Number.NaN }
    ])('returns undefined for malformed pendingUpgrade %j', (input) => {
      expect(parsePendingUpgradeInfo(input)).toBeUndefined();
    });
  });

  describe('detectAndSyncChainProtocolVersion', () => {
    it('syncs from a status payload and returns normalized pendingUpgrade metadata', async () => {
      const res = await detectAndSyncChainProtocolVersion({
        protocolVersion: 'v37',
        pendingUpgrade: { name: 'v38', height: '6000000' }
      });
      expect(res).toEqual({
        protocolVersion: 37,
        reportedProtocolVersion: 37,
        pendingUpgrade: { name: 'v38', height: '6000000' },
        synced: true,
        pinned: false
      });
      expect(getDefaultChainProtocolVersion()).toBe(37);

      // Monotonic guard blocks passive downgrade (synced: false) unless allowDowngrade: true
      const blockedDowngrade = await detectAndSyncChainProtocolVersion({ protocolVersion: 36 });
      expect(blockedDowngrade).toEqual({
        protocolVersion: 37,
        reportedProtocolVersion: 36,
        synced: false,
        pinned: false
      });

      const allowedDowngrade = await detectAndSyncChainProtocolVersion(
        { protocolVersion: 36 },
        { allowDowngrade: true }
      );
      expect(allowedDowngrade).toEqual({
        protocolVersion: 36,
        reportedProtocolVersion: 36,
        synced: true,
        pinned: false
      });

      // Sub-baseline (< 36) and outOfSync: true return synced: false
      expect(await detectAndSyncChainProtocolVersion({ protocolVersion: 1 })).toEqual({
        protocolVersion: 36,
        reportedProtocolVersion: 1,
        synced: false,
        pinned: false
      });
      expect(await detectAndSyncChainProtocolVersion({ protocolVersion: 37, outOfSync: true })).toEqual({
        protocolVersion: 36,
        reportedProtocolVersion: 37,
        synced: false,
        pinned: false
      });
      expect(await detectAndSyncChainProtocolVersion([] as any)).toEqual({
        protocolVersion: 36,
        synced: false,
        pinned: false
      });
    });

    it('passes autoSyncProtocolVersion: false to client.getStatus, respects pins, and fails open on error', async () => {
      const mockClient = {
        getStatus: jest.fn().mockResolvedValue({
          protocolVersion: 37,
          chainProtocolVersion: 37,
          pendingUpgrade: { name: 'v38', height: 7_500_000 }
        })
      };

      const syncedRes = await detectAndSyncChainProtocolVersion(mockClient);
      expect(mockClient.getStatus).toHaveBeenCalledTimes(1);
      expect(mockClient.getStatus).toHaveBeenCalledWith(undefined, { autoSyncProtocolVersion: false });
      expect(syncedRes).toEqual({
        protocolVersion: 37,
        reportedProtocolVersion: 37,
        pendingUpgrade: { name: 'v38', height: 7_500_000 },
        synced: true,
        pinned: false
      });

      // Explicit pin prevents overwriting
      setDefaultChainProtocolVersion(36);
      const pinnedRes = await detectAndSyncChainProtocolVersion(mockClient);
      expect(pinnedRes).toEqual({
        protocolVersion: 36,
        reportedProtocolVersion: 37,
        pendingUpgrade: { name: 'v38', height: 7_500_000 },
        synced: false,
        pinned: true
      });
      expect(getDefaultChainProtocolVersion()).toBe(36);

      // Fail-open on client error unless throwOnError is set
      resetDefaultChainProtocolVersion();
      const failingClient = {
        getStatus: jest.fn().mockRejectedValue(new Error('network down'))
      };
      const failOpenRes = await detectAndSyncChainProtocolVersion(failingClient);
      expect(failOpenRes).toEqual({
        protocolVersion: 36,
        synced: false,
        pinned: false
      });
      await expect(detectAndSyncChainProtocolVersion(failingClient, { throwOnError: true })).rejects.toThrow('network down');
    });
  });

  describe('GetStatusSuccessResponse preservation', () => {
    it('preserves protocolVersion, chainProtocolVersion, and pendingUpgrade across construct, convert, clone, and JSON round-trip', () => {
      const inputPending = { name: 'v37', height: 5_250_000 };
      const raw = makeRawStatus({
        protocolVersion: 36,
        chainProtocolVersion: 36,
        pendingUpgrade: inputPending
      });

      const constructed = new GetStatusSuccessResponse<string>(raw);
      expect(constructed.protocolVersion).toBe(36);
      expect(constructed.chainProtocolVersion).toBe(36);
      expect(constructed.pendingUpgrade).toEqual({ name: 'v37', height: 5_250_000 });
      // Defensive copy on construction
      inputPending.name = 'tampered';
      expect(constructed.pendingUpgrade?.name).toBe('v37');

      // convert(BigIntify) converts StatusDoc NumberType fields while preserving protocolVersion & pendingUpgrade
      const asBigInt = constructed.convert(BigIntify);
      expect(asBigInt.status.block.height).toBe(5_000_000n);
      expect(asBigInt.protocolVersion).toBe(36);
      expect(typeof asBigInt.protocolVersion).toBe('number');
      expect(asBigInt.chainProtocolVersion).toBe(36);
      expect(asBigInt.pendingUpgrade).toEqual({ name: 'v37', height: 5_250_000 });

      // convert(Stringify) and convert(Numberify) preserve protocolVersion & pendingUpgrade
      const asString = asBigInt.convert(Stringify);
      expect(asString.status.block.height).toBe('5000000');
      expect(asString.protocolVersion).toBe(36);
      expect(asString.chainProtocolVersion).toBe(36);
      expect(asString.pendingUpgrade).toEqual({ name: 'v37', height: 5_250_000 });

      const asNumber = asBigInt.convert(Numberify);
      expect(asNumber.status.block.height).toBe(5_000_000);
      expect(asNumber.protocolVersion).toBe(36);
      expect(asNumber.pendingUpgrade).toEqual({ name: 'v37', height: 5_250_000 });

      // keepOriginalObject: true preserves fields cleanly
      const inPlace = constructed.clone().convert(BigIntify, { keepOriginalObject: true });
      expect(inPlace.status.block.height).toBe(5_000_000n);
      expect(inPlace.protocolVersion).toBe(36);
      expect(inPlace.chainProtocolVersion).toBe(36);
      expect(inPlace.pendingUpgrade).toEqual({ name: 'v37', height: 5_250_000 });

      // clone() deep-copies pendingUpgrade
      const cloned = asBigInt.clone();
      expect(cloned.equals(asBigInt)).toBe(true);
      expect(cloned.pendingUpgrade).toEqual({ name: 'v37', height: 5_250_000 });
      cloned.pendingUpgrade!.height = 9_999_999;
      expect(asBigInt.pendingUpgrade?.height).toBe(5_250_000);

      // JSON round-trip preserves string pendingUpgrade.height too (no `as any` needed for string protocolVersion)
      const withStrHeight = new GetStatusSuccessResponse<string>(
        makeRawStatus({
          protocolVersion: 'v37',
          chainProtocolVersion: '37',
          pendingUpgrade: { name: 'v38', height: '9007199254740993' }
        })
      ).convert(BigIntify);
      expect(withStrHeight.protocolVersion).toBe(37);
      expect(withStrHeight.chainProtocolVersion).toBe(37);
      expect(withStrHeight.pendingUpgrade).toEqual({ name: 'v38', height: '9007199254740993' });

      const roundTripped = new GetStatusSuccessResponse<string>(JSON.parse(withStrHeight.toJsonString())).convert(BigIntify);
      expect(roundTripped.protocolVersion).toBe(37);
      expect(roundTripped.chainProtocolVersion).toBe(37);
      expect(roundTripped.pendingUpgrade).toEqual({ name: 'v38', height: '9007199254740993' });
      expect(roundTripped.equals(withStrHeight)).toBe(true);
    });

    it('remains backwards-compatible when legacy status responses omit or nullify new fields without casts', () => {
      const legacy = new GetStatusSuccessResponse<string>(makeRawStatus()).convert(BigIntify);
      expect(legacy.protocolVersion).toBeUndefined();
      expect(legacy.chainProtocolVersion).toBeUndefined();
      expect(legacy.pendingUpgrade).toBeUndefined();
      expect(legacy.clone().equals(legacy)).toBe(true);

      // Typed constructor accepts explicit `null` for raw JSON compatibility without `as any`
      const withNulls = new GetStatusSuccessResponse<string>({
        ...makeRawStatus(),
        protocolVersion: null,
        chainProtocolVersion: 'invalid',
        pendingUpgrade: null
      }).convert(BigIntify);
      expect(withNulls.protocolVersion).toBeUndefined();
      expect(withNulls.chainProtocolVersion).toBeUndefined();
      expect(withNulls.pendingUpgrade).toBeUndefined();
    });
  });
});
