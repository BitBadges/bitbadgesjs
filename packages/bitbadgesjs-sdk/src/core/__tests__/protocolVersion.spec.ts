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
  findUnsupportedProtocolFields,
  getDefaultChainProtocolVersion,
  getProtocolFeaturesForVersion,
  parseChainUpgradeVersion,
  resetDefaultChainProtocolVersion,
  sanitizeForProtocolVersion,
  setDefaultChainProtocolVersion,
  supportsProtocolFeature
} from '../protocolVersion.js';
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
      'ETHSignatureChallenge.algorithm (standalone numeric 2)',
      { algorithm: 2 },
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
