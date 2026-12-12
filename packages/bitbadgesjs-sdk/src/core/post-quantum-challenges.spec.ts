import { BigIntify, Stringify } from '@/common/string-numbers.js';
import { SignatureAlgorithm } from '@/common/types.js';
import {
  getETHSignatureChallengeMessage,
  getMerkleLeafSignatureMessage,
  isMLDSA65SignatureAlgorithm,
  isValidMLDSA65PublicKeyHex,
  isValidMLDSA65SignatureHex,
  ML_DSA_65_PUBKEY_BYTES,
  ML_DSA_65_SIGNATURE_BYTES
} from './eth-signature-message.js';
import { ETHSignatureChallenge, MerkleChallenge } from './misc.js';
import { MerkleChallengeWithDetails } from './approvals.js';
import { validateApprovalCriteria, type ValidationIssue } from './validate.js';
import * as protoTokenization from '@/proto/tokenization/index.js';
import { MsgSetCollectionApprovals } from '@/proto/tokenization/tx_pb.js';
import { MsgUniversalUpdateCollection as SdkMsgUniversalUpdateCollection } from '@/transactions/messages/bitbadges/tokenization/msgUniversalUpdateCollection.js';
import { convertProtoMessagesToAmino } from '@/transactions/messages/transaction.js';
import { createProtoMsg } from '@/transactions/messages/utils.js';
import { buildEIP712TypedData } from '@/eip712/build.js';
import { hashTypedData } from '@/eip712/hash.js';

const VALID_ETH_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';
const VALID_MLDSA_PUBKEY_NO_PREFIX = 'ab'.repeat(ML_DSA_65_PUBKEY_BYTES);
const VALID_MLDSA_PUBKEY_WITH_0X = `0x${VALID_MLDSA_PUBKEY_NO_PREFIX}`;
const VALID_MLDSA_PUBKEY_WITH_UPPER_0X = `0X${'AB'.repeat(ML_DSA_65_PUBKEY_BYTES)}`;
const VALID_MLDSA_SIG_NO_PREFIX = 'cd'.repeat(ML_DSA_65_SIGNATURE_BYTES);
const VALID_MLDSA_SIG_WITH_0X = `0x${VALID_MLDSA_SIG_NO_PREFIX}`;

describe('BB-433 post-quantum ML-DSA-65 challenge support', () => {
  describe('getMerkleLeafSignatureMessage', () => {
    const baseContext = {
      chainId: 'bitbadges-1',
      leaf: 'leaf-a',
      initiatorAddress: 'bb1init',
      collectionId: '1',
      approverAddress: '',
      approvalLevel: 'collection',
      approvalId: 'a-b',
      challengeTrackerId: 'c'
    };

    it('matches Go types.MerkleLeafSignatureMessage ASCII golden vector byte-for-byte', () => {
      expect(getMerkleLeafSignatureMessage(baseContext)).toBe(
        'bitbadges-merkle-leaf-v1\n11:bitbadges-16:leaf-a7:bb1init1:10:10:collection3:a-b1:c'
      );
    });

    it('uses UTF-8 byte lengths (matching Go len(string)) for multi-byte UTF-8 inputs', () => {
      // 'é' = 2 UTF-8 bytes (UTF-16 length 1)
      // '🚀' = 4 UTF-8 bytes (UTF-16 length 2)
      // '日本語' = 9 UTF-8 bytes (UTF-16 length 3)
      const utf8Context = {
        chainId: 'bitbadges-1',
        leaf: 'café-🚀', // 3 + 2 + 1 + 4 = 10 UTF-8 bytes
        initiatorAddress: 'bb1init',
        collectionId: '42',
        approverAddress: 'bb1approver',
        approvalLevel: 'outgoing',
        approvalId: '日本語', // 9 UTF-8 bytes
        challengeTrackerId: 'ch-é' // 3 + 2 = 5 UTF-8 bytes
      };
      expect(getMerkleLeafSignatureMessage(utf8Context)).toBe(
        'bitbadges-merkle-leaf-v1\n11:bitbadges-110:café-🚀7:bb1init2:4211:bb1approver8:outgoing9:日本語5:ch-é'
      );
    });

    it('separates ambiguous concatenation boundaries and every context field', () => {
      const base = getMerkleLeafSignatureMessage(baseContext);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, approvalId: 'a', challengeTrackerId: 'b-c' })).not.toBe(base);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, chainId: 'bitbadges-2' })).not.toBe(base);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, leaf: 'leaf-b' })).not.toBe(base);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, initiatorAddress: 'bb1other' })).not.toBe(base);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, collectionId: '2' })).not.toBe(base);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, approverAddress: 'bb1approver' })).not.toBe(base);
      expect(getMerkleLeafSignatureMessage({ ...baseContext, approvalLevel: 'incoming' })).not.toBe(base);
    });

    it('uses a distinct domain tag from getETHSignatureChallengeMessage for identical fields', () => {
      const merkleMsg = getMerkleLeafSignatureMessage(baseContext);
      const ethMsg = getETHSignatureChallengeMessage({
        chainId: baseContext.chainId,
        nonce: baseContext.leaf,
        initiatorAddress: baseContext.initiatorAddress,
        collectionId: baseContext.collectionId,
        approverAddress: baseContext.approverAddress,
        approvalLevel: baseContext.approvalLevel,
        approvalId: baseContext.approvalId,
        challengeId: baseContext.challengeTrackerId
      });
      expect(merkleMsg).not.toBe(ethMsg);
      expect(merkleMsg.startsWith('bitbadges-merkle-leaf-v1\n')).toBe(true);
      expect(ethMsg.startsWith('BitBadges ETH Signature Challenge v2\n')).toBe(true);
    });
  });

  describe('ML-DSA-65 constants and hex validators', () => {
    it('exports FIPS 204 ML-DSA-65 byte sizes', () => {
      expect(ML_DSA_65_PUBKEY_BYTES).toBe(1952);
      expect(ML_DSA_65_SIGNATURE_BYTES).toBe(3309);
    });

    it('validates ML-DSA-65 public keys across valid and invalid edge cases', () => {
      expect(isValidMLDSA65PublicKeyHex(VALID_MLDSA_PUBKEY_NO_PREFIX)).toBe(true);
      expect(isValidMLDSA65PublicKeyHex(VALID_MLDSA_PUBKEY_WITH_0X)).toBe(true);
      expect(isValidMLDSA65PublicKeyHex(VALID_MLDSA_PUBKEY_WITH_UPPER_0X)).toBe(true);
      expect(isValidMLDSA65PublicKeyHex('00'.repeat(ML_DSA_65_PUBKEY_BYTES - 1) + '01')).toBe(true);
      expect(isValidMLDSA65PublicKeyHex('aB'.repeat(ML_DSA_65_PUBKEY_BYTES))).toBe(true);

      // All-zero keys rejected
      expect(isValidMLDSA65PublicKeyHex('00'.repeat(ML_DSA_65_PUBKEY_BYTES))).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(`0x${'00'.repeat(ML_DSA_65_PUBKEY_BYTES)}`)).toBe(false);

      // Wrong lengths
      expect(isValidMLDSA65PublicKeyHex('')).toBe(false);
      expect(isValidMLDSA65PublicKeyHex('0x')).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(VALID_ETH_ADDRESS)).toBe(false);
      expect(isValidMLDSA65PublicKeyHex('ab'.repeat(ML_DSA_65_PUBKEY_BYTES - 1))).toBe(false);
      expect(isValidMLDSA65PublicKeyHex('ab'.repeat(ML_DSA_65_PUBKEY_BYTES + 1))).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(`${VALID_MLDSA_PUBKEY_NO_PREFIX}a`)).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(VALID_MLDSA_PUBKEY_NO_PREFIX.slice(0, -1))).toBe(false);

      // Invalid hex chars / whitespace / non-strings
      expect(isValidMLDSA65PublicKeyHex('zz'.repeat(ML_DSA_65_PUBKEY_BYTES))).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(`0x${'gg'.repeat(ML_DSA_65_PUBKEY_BYTES)}`)).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(` ${VALID_MLDSA_PUBKEY_WITH_0X}`)).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(`${VALID_MLDSA_PUBKEY_WITH_0X}\n`)).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(null as unknown as string)).toBe(false);
      expect(isValidMLDSA65PublicKeyHex(undefined as unknown as string)).toBe(false);
    });

    it('validates ML-DSA-65 signatures across valid and invalid edge cases', () => {
      expect(isValidMLDSA65SignatureHex(VALID_MLDSA_SIG_NO_PREFIX)).toBe(true);
      expect(isValidMLDSA65SignatureHex(VALID_MLDSA_SIG_WITH_0X)).toBe(true);
      expect(isValidMLDSA65SignatureHex(`0X${'CD'.repeat(ML_DSA_65_SIGNATURE_BYTES)}`)).toBe(true);
      expect(isValidMLDSA65SignatureHex(`0x${'00'.repeat(ML_DSA_65_SIGNATURE_BYTES)}`)).toBe(true);

      // Wrong lengths
      expect(isValidMLDSA65SignatureHex('')).toBe(false);
      expect(isValidMLDSA65SignatureHex('0x')).toBe(false);
      expect(isValidMLDSA65SignatureHex(`0x${'ab'.repeat(65)}`)).toBe(false);
      expect(isValidMLDSA65SignatureHex('cd'.repeat(ML_DSA_65_SIGNATURE_BYTES - 1))).toBe(false);
      expect(isValidMLDSA65SignatureHex('cd'.repeat(ML_DSA_65_SIGNATURE_BYTES + 1))).toBe(false);
      expect(isValidMLDSA65SignatureHex(VALID_MLDSA_SIG_NO_PREFIX.slice(0, -1))).toBe(false);
      expect(isValidMLDSA65SignatureHex(`${VALID_MLDSA_SIG_NO_PREFIX}0`)).toBe(false);

      // Invalid hex chars / whitespace / non-strings
      expect(isValidMLDSA65SignatureHex('zz'.repeat(ML_DSA_65_SIGNATURE_BYTES))).toBe(false);
      expect(isValidMLDSA65SignatureHex(` ${VALID_MLDSA_SIG_WITH_0X}`)).toBe(false);
      expect(isValidMLDSA65SignatureHex(null as unknown as string)).toBe(false);
    });

    it('identifies ML-DSA-65 algorithm helper accurately', () => {
      expect(isMLDSA65SignatureAlgorithm(SignatureAlgorithm.SIGNATURE_ALGORITHM_ML_DSA_65)).toBe(true);
      expect(isMLDSA65SignatureAlgorithm(SignatureAlgorithm.ML_DSA_65)).toBe(true);
      expect(isMLDSA65SignatureAlgorithm(protoTokenization.SignatureAlgorithm.ML_DSA_65)).toBe(true);
      expect(isMLDSA65SignatureAlgorithm(2)).toBe(true);
      expect(isMLDSA65SignatureAlgorithm(1)).toBe(false);
      expect(isMLDSA65SignatureAlgorithm('SIGNATURE_ALGORITHM_ETH_SECP256K1')).toBe(false);
      expect(isMLDSA65SignatureAlgorithm(0)).toBe(false);
      expect(isMLDSA65SignatureAlgorithm(undefined)).toBe(false);
    });
  });

  describe('ETHSignatureChallenge protobuf & JSON round-trips', () => {
    it('preserves exact legacy bytes and JSON when algorithm is omitted', () => {
      const legacy = new ETHSignatureChallenge({
        signer: VALID_ETH_ADDRESS,
        challengeTrackerId: 'tracker-1',
        uri: 'https://example.com/c',
        customData: 'meta'
      });

      expect(legacy.algorithm).toBeUndefined();
      expect('algorithm' in legacy.toJson()).toBe(false);

      const protoMsg = legacy.toProto();
      expect(protoMsg.algorithm).toBe(protoTokenization.SignatureAlgorithm.UNSPECIFIED);
      expect(protoMsg.toJson()).toEqual({
        signer: VALID_ETH_ADDRESS,
        challengeTrackerId: 'tracker-1',
        uri: 'https://example.com/c',
        customData: 'meta'
      });

      const bytes = protoMsg.toBinary();
      const decodedProto = protoTokenization.ETHSignatureChallenge.fromBinary(bytes);
      expect(decodedProto.algorithm).toBe(0);

      // Ensure explicit UNSPECIFIED encodes to identical wire bytes
      const explicitUnspecified = new ETHSignatureChallenge({
        signer: VALID_ETH_ADDRESS,
        challengeTrackerId: 'tracker-1',
        uri: 'https://example.com/c',
        customData: 'meta',
        algorithm: 'SIGNATURE_ALGORITHM_UNSPECIFIED'
      });
      expect(explicitUnspecified.toProto().toBinary()).toEqual(bytes);

      const roundTripped = ETHSignatureChallenge.fromProto(decodedProto);
      expect(roundTripped.algorithm).toBeUndefined();
      expect(roundTripped.equals(legacy)).toBe(true);
    });

    it('round-trips ETH_SECP256K1 via string name and numeric enum', () => {
      for (const alg of ['SIGNATURE_ALGORITHM_ETH_SECP256K1', 1, protoTokenization.SignatureAlgorithm.ETH_SECP256K1] as const) {
        const challenge = new ETHSignatureChallenge({
          signer: VALID_ETH_ADDRESS,
          challengeTrackerId: 'eth-1',
          uri: '',
          customData: '',
          algorithm: alg
        });
        const protoMsg = challenge.toProto();
        expect(protoMsg.algorithm).toBe(protoTokenization.SignatureAlgorithm.ETH_SECP256K1);
        expect(protoMsg.toJson()).toEqual({
          signer: VALID_ETH_ADDRESS,
          challengeTrackerId: 'eth-1',
          algorithm: 'SIGNATURE_ALGORITHM_ETH_SECP256K1'
        });

        const decoded = ETHSignatureChallenge.fromProto(protoTokenization.ETHSignatureChallenge.fromBinary(protoMsg.toBinary()));
        expect(decoded.algorithm).toBe('SIGNATURE_ALGORITHM_ETH_SECP256K1');
        expect(decoded.signer).toBe(VALID_ETH_ADDRESS);
      }

      expect(
        ETHSignatureChallenge.fromJson({
          signer: VALID_ETH_ADDRESS,
          challengeTrackerId: 'eth-1',
          uri: '',
          customData: '',
          algorithm: 1
        }).algorithm
      ).toBe('SIGNATURE_ALGORITHM_ETH_SECP256K1');
    });

    it('round-trips ML_DSA_65 via binary, JSON, clone, and convert', () => {
      const challenge = new ETHSignatureChallenge({
        signer: VALID_MLDSA_PUBKEY_WITH_0X,
        challengeTrackerId: 'pq-1',
        uri: 'ipfs://pq',
        customData: 'fips204',
        algorithm: SignatureAlgorithm.SIGNATURE_ALGORITHM_ML_DSA_65
      });

      const cloned = challenge.clone();
      expect(cloned.equals(challenge)).toBe(true);
      expect(cloned.algorithm).toBe('SIGNATURE_ALGORITHM_ML_DSA_65');
      expect(challenge.convert(Stringify).algorithm).toBe('SIGNATURE_ALGORITHM_ML_DSA_65');

      const protoMsg = challenge.toProto();
      expect(protoMsg.algorithm).toBe(protoTokenization.SignatureAlgorithm.ML_DSA_65);
      expect(protoMsg.toJson()).toEqual({
        signer: VALID_MLDSA_PUBKEY_WITH_0X,
        challengeTrackerId: 'pq-1',
        uri: 'ipfs://pq',
        customData: 'fips204',
        algorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65'
      });

      const decodedProto = protoTokenization.ETHSignatureChallenge.fromBinary(protoMsg.toBinary());
      expect(decodedProto.algorithm).toBe(2);

      const decodedSdk = ETHSignatureChallenge.fromProto(decodedProto);
      expect(decodedSdk.equals(challenge)).toBe(true);

      const fromJsonStr = ETHSignatureChallenge.fromJsonString(protoMsg.toJsonString());
      expect(fromJsonStr.equals(challenge)).toBe(true);
    });

    it('throws on unknown algorithm during toProto()', () => {
      const bad = new ETHSignatureChallenge({
        signer: VALID_ETH_ADDRESS,
        challengeTrackerId: 'bad',
        uri: '',
        customData: '',
        algorithm: 99 as any
      });
      expect(() => bad.toProto()).toThrow(/Unknown SignatureAlgorithm/);
    });
  });

  describe('MerkleChallenge protobuf & JSON round-trips', () => {
    const baseMerkle = {
      root: 'a'.repeat(64),
      expectedProofLength: '2',
      useCreatorAddressAsLeaf: false,
      maxUsesPerLeaf: '1',
      uri: 'https://example.com/m',
      customData: '',
      challengeTrackerId: 'merkle-1',
      leafSigner: VALID_ETH_ADDRESS
    };

    it('preserves exact legacy bytes and JSON when leafSignerAlgorithm is omitted', () => {
      const legacy = new MerkleChallenge(baseMerkle);
      expect(legacy.leafSignerAlgorithm).toBeUndefined();
      expect('leafSignerAlgorithm' in legacy.toJson()).toBe(false);

      const protoMsg = legacy.toProto();
      expect(protoMsg.leafSignerAlgorithm).toBe(protoTokenization.SignatureAlgorithm.UNSPECIFIED);
      expect('leafSignerAlgorithm' in (protoMsg.toJson() as Record<string, unknown>)).toBe(false);

      const bytes = protoMsg.toBinary();
      const explicitUnspecified = new MerkleChallenge({ ...baseMerkle, leafSignerAlgorithm: 0 });
      expect(explicitUnspecified.toProto().toBinary()).toEqual(bytes);

      const decoded = MerkleChallenge.fromProto(protoTokenization.MerkleChallenge.fromBinary(bytes), Stringify);
      expect(decoded.leafSignerAlgorithm).toBeUndefined();
      expect(decoded.equals(legacy)).toBe(true);
    });

    it('round-trips ETH_SECP256K1 and ML_DSA_65 leafSignerAlgorithm through binary, JSON, and number conversion', () => {
      for (const [algInput, expectedProtoNum, expectedName, leafSigner] of [
        [SignatureAlgorithm.SIGNATURE_ALGORITHM_ETH_SECP256K1, 1, 'SIGNATURE_ALGORITHM_ETH_SECP256K1', VALID_ETH_ADDRESS],
        [SignatureAlgorithm.ETH_SECP256K1, 1, 'SIGNATURE_ALGORITHM_ETH_SECP256K1', VALID_ETH_ADDRESS],
        [SignatureAlgorithm.SIGNATURE_ALGORITHM_ML_DSA_65, 2, 'SIGNATURE_ALGORITHM_ML_DSA_65', VALID_MLDSA_PUBKEY_WITH_0X],
        [SignatureAlgorithm.ML_DSA_65, 2, 'SIGNATURE_ALGORITHM_ML_DSA_65', VALID_MLDSA_PUBKEY_NO_PREFIX]
      ] as const) {
        const mc = new MerkleChallenge({
          ...baseMerkle,
          leafSigner,
          leafSignerAlgorithm: algInput
        });

        const asBigInt = mc.convert(BigIntify);
        expect(asBigInt.expectedProofLength).toBe(2n);
        expect(asBigInt.leafSignerAlgorithm).toBe(algInput);

        const protoMsg = asBigInt.toProto();
        expect(protoMsg.leafSignerAlgorithm).toBe(expectedProtoNum);
        expect((protoMsg.toJson() as Record<string, unknown>).leafSignerAlgorithm).toBe(expectedName);

        const decodedProto = protoTokenization.MerkleChallenge.fromBinary(protoMsg.toBinary());
        expect(decodedProto.leafSignerAlgorithm).toBe(expectedProtoNum);

        const decodedSdk = MerkleChallenge.fromProto(decodedProto, Stringify);
        expect(decodedSdk.leafSignerAlgorithm).toBe(expectedName);
        expect(decodedSdk.leafSigner).toBe(leafSigner);

        const fromJsonSdk = MerkleChallenge.fromJson(protoMsg.toJson(), Stringify);
        expect(fromJsonSdk.leafSignerAlgorithm).toBe(expectedName);
      }
    });

    it('preserves leafSignerAlgorithm in MerkleChallengeWithDetails clone and convert', () => {
      const details = new MerkleChallengeWithDetails({
        ...baseMerkle,
        leafSigner: VALID_MLDSA_PUBKEY_WITH_0X,
        leafSignerAlgorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65',
        challengeInfoDetails: {
          challengeDetails: {
            leaves: [],
            isHashed: false
          }
        }
      });

      expect(details.clone().leafSignerAlgorithm).toBe('SIGNATURE_ALGORITHM_ML_DSA_65');
      expect(details.convert(BigIntify).leafSignerAlgorithm).toBe('SIGNATURE_ALGORITHM_ML_DSA_65');
    });

    it('round-trips string SignatureAlgorithm through SDK MsgUniversalUpdateCollection.toProto() -> toBinary() -> fromProto()', () => {
      const sdkMsg = new SdkMsgUniversalUpdateCollection({
        creator: 'bb10e0525sfrf53yh2aljmm3sn9jq5njk7l8ay4uq',
        collectionId: '0',
        updateCollectionApprovals: true,
        collectionApprovals: [
          {
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: 'All',
            transferTimes: [{ start: '1', end: '18446744073709551615' }],
            tokenIds: [{ start: '1', end: '1' }],
            ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
            approvalId: 'pq-mint',
            version: '0',
            approvalCriteria: {
              ethSignatureChallenges: [
                {
                  signer: VALID_MLDSA_PUBKEY_WITH_0X,
                  challengeTrackerId: 'eth-pq',
                  uri: '',
                  customData: '',
                  algorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65'
                }
              ],
              merkleChallenges: [
                {
                  root: 'a'.repeat(64),
                  expectedProofLength: '1',
                  useCreatorAddressAsLeaf: false,
                  maxUsesPerLeaf: '1',
                  uri: '',
                  customData: '',
                  challengeTrackerId: 'merkle-pq',
                  leafSigner: VALID_MLDSA_PUBKEY_NO_PREFIX,
                  leafSignerAlgorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65'
                }
              ]
            }
          }
        ]
      });

      const protoMsg = sdkMsg.toProto();
      const protoCriteria = protoMsg.collectionApprovals[0].approvalCriteria!;
      expect(protoCriteria.ethSignatureChallenges[0].algorithm).toBe(protoTokenization.SignatureAlgorithm.ML_DSA_65);
      expect(protoCriteria.merkleChallenges[0].leafSignerAlgorithm).toBe(protoTokenization.SignatureAlgorithm.ML_DSA_65);

      const wireDecoded = protoTokenization.MsgUniversalUpdateCollection.fromBinary(protoMsg.toBinary());
      const sdkDecoded = SdkMsgUniversalUpdateCollection.fromProto(wireDecoded, Stringify);
      const decodedCriteria = sdkDecoded.collectionApprovals![0].approvalCriteria!;
      expect(decodedCriteria.ethSignatureChallenges![0].algorithm).toBe('SIGNATURE_ALGORITHM_ML_DSA_65');
      expect(decodedCriteria.merkleChallenges![0].leafSignerAlgorithm).toBe('SIGNATURE_ALGORITHM_ML_DSA_65');
    });
  });

  describe('Amino JSON and EIP-712 parity', () => {
    const buildSetApprovalsMsg = (
      ethAlgorithm?: protoTokenization.SignatureAlgorithm,
      merkleAlgorithm?: protoTokenization.SignatureAlgorithm
    ) =>
      new MsgSetCollectionApprovals({
        creator: 'bb10e0525sfrf53yh2aljmm3sn9jq5njk7l8ay4uq',
        collectionId: '1',
        collectionApprovals: [
          new protoTokenization.CollectionApproval({
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: 'All',
            approvalId: 'pq-approval',
            version: '0',
            approvalCriteria: new protoTokenization.ApprovalCriteria({
              ethSignatureChallenges: [
                new protoTokenization.ETHSignatureChallenge({
                  signer: ethAlgorithm === protoTokenization.SignatureAlgorithm.ML_DSA_65 ? VALID_MLDSA_PUBKEY_WITH_0X : VALID_ETH_ADDRESS,
                  challengeTrackerId: 'eth-1',
                  ...(ethAlgorithm !== undefined ? { algorithm: ethAlgorithm } : {})
                })
              ],
              merkleChallenges: [
                new protoTokenization.MerkleChallenge({
                  root: 'a'.repeat(64),
                  expectedProofLength: '1',
                  maxUsesPerLeaf: '1',
                  challengeTrackerId: 'merkle-1',
                  leafSigner: merkleAlgorithm === protoTokenization.SignatureAlgorithm.ML_DSA_65 ? VALID_MLDSA_PUBKEY_WITH_0X : VALID_ETH_ADDRESS,
                  ...(merkleAlgorithm !== undefined ? { leafSignerAlgorithm: merkleAlgorithm } : {})
                })
              ]
            })
          })
        ]
      });

    it('omits algorithm and leafSignerAlgorithm in Amino JSON when UNSPECIFIED/omitted (zero EIP-712 drift)', () => {
      const msgOmitted = buildSetApprovalsMsg();
      const msgUnspecified = buildSetApprovalsMsg(
        protoTokenization.SignatureAlgorithm.UNSPECIFIED,
        protoTokenization.SignatureAlgorithm.UNSPECIFIED
      );

      const aminoOmitted = convertProtoMessagesToAmino([createProtoMsg(msgOmitted)]);
      const aminoUnspecified = convertProtoMessagesToAmino([createProtoMsg(msgUnspecified)]);
      expect(aminoOmitted).toEqual(aminoUnspecified);

      const criteria = (aminoOmitted[0].value as any).collectionApprovals[0].approvalCriteria;
      expect('algorithm' in criteria.ethSignatureChallenges[0]).toBe(false);
      expect('leafSignerAlgorithm' in criteria.merkleChallenges[0]).toBe(false);

      const eipArgs = {
        cosmosChainId: 'bitbadges-1',
        eip155ChainId: 50024,
        fee: { amount: '2000000000000000', denom: 'abadge', gas: '200000' },
        memo: '',
        sequence: 0n,
        accountNumber: 1n
      };
      const hashOmitted = hashTypedData(buildEIP712TypedData({ ...eipArgs, messages: [msgOmitted] }));
      const hashUnspecified = hashTypedData(buildEIP712TypedData({ ...eipArgs, messages: [msgUnspecified] }));
      expect(hashOmitted).toEqual(hashUnspecified);
    });

    it('emits integer enum values in Amino JSON and produces distinct EIP-712 hashes for ETH_SECP256K1 and ML_DSA_65', () => {
      const msgOmitted = buildSetApprovalsMsg();
      const msgExplicitEth = buildSetApprovalsMsg(
        protoTokenization.SignatureAlgorithm.ETH_SECP256K1,
        protoTokenization.SignatureAlgorithm.ETH_SECP256K1
      );
      const msgMLDSA = buildSetApprovalsMsg(
        protoTokenization.SignatureAlgorithm.ML_DSA_65,
        protoTokenization.SignatureAlgorithm.ML_DSA_65
      );

      const aminoEth = convertProtoMessagesToAmino([createProtoMsg(msgExplicitEth)]);
      const aminoMLDSA = convertProtoMessagesToAmino([createProtoMsg(msgMLDSA)]);

      expect((aminoEth[0].value as any).collectionApprovals[0].approvalCriteria.ethSignatureChallenges[0].algorithm).toBe(1);
      expect((aminoEth[0].value as any).collectionApprovals[0].approvalCriteria.merkleChallenges[0].leafSignerAlgorithm).toBe(1);
      expect((aminoMLDSA[0].value as any).collectionApprovals[0].approvalCriteria.ethSignatureChallenges[0].algorithm).toBe(2);
      expect((aminoMLDSA[0].value as any).collectionApprovals[0].approvalCriteria.merkleChallenges[0].leafSignerAlgorithm).toBe(2);

      const eipArgs = {
        cosmosChainId: 'bitbadges-1',
        eip155ChainId: 50024,
        fee: { amount: '2000000000000000', denom: 'abadge', gas: '200000' },
        memo: '',
        sequence: 0n,
        accountNumber: 1n
      };
      const h0 = Buffer.from(hashTypedData(buildEIP712TypedData({ ...eipArgs, messages: [msgOmitted] }))).toString('hex');
      const h1 = Buffer.from(hashTypedData(buildEIP712TypedData({ ...eipArgs, messages: [msgExplicitEth] }))).toString('hex');
      const h2 = Buffer.from(hashTypedData(buildEIP712TypedData({ ...eipArgs, messages: [msgMLDSA] }))).toString('hex');

      expect(h0).not.toBe(h1);
      expect(h1).not.toBe(h2);
      expect(h0).not.toBe(h2);
    });
  });

  describe('validateApprovalCriteria signer/algorithm validation', () => {
    const runValidation = (approvalCriteria: Record<string, unknown>): ValidationIssue[] => {
      const issues: ValidationIssue[] = [];
      validateApprovalCriteria([{ approvalId: 'test-approval', approvalCriteria }], 'collectionApprovals', issues);
      return issues;
    };

    it('accepts valid ML-DSA-65 public keys for ETHSignatureChallenge and MerkleChallenge', () => {
      expect(
        runValidation({
          ethSignatureChallenges: [
            { signer: VALID_MLDSA_PUBKEY_WITH_0X, challengeTrackerId: 'pq-1', algorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65' },
            { signer: VALID_MLDSA_PUBKEY_NO_PREFIX, challengeTrackerId: 'pq-2', algorithm: 2 }
          ],
          merkleChallenges: [
            {
              root: 'a'.repeat(64),
              expectedProofLength: '1',
              maxUsesPerLeaf: '1',
              leafSigner: VALID_MLDSA_PUBKEY_WITH_0X,
              leafSignerAlgorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65'
            }
          ]
        })
      ).toEqual([]);
    });

    it('accepts valid ETH addresses and empty legacy leafSigner', () => {
      expect(
        runValidation({
          ethSignatureChallenges: [
            { signer: VALID_ETH_ADDRESS, challengeTrackerId: 'eth-1' },
            { signer: VALID_ETH_ADDRESS, challengeTrackerId: 'eth-2', algorithm: 'SIGNATURE_ALGORITHM_ETH_SECP256K1' }
          ],
          merkleChallenges: [
            { root: 'a'.repeat(64), expectedProofLength: '1', maxUsesPerLeaf: '1', leafSigner: '' }
          ]
        })
      ).toEqual([]);
    });

    it('rejects mismatched or invalid signers and unknown algorithms', () => {
      // ETH address under ML-DSA-65 algorithm
      const ethUnderPq = runValidation({
        ethSignatureChallenges: [{ signer: VALID_ETH_ADDRESS, algorithm: 'SIGNATURE_ALGORITHM_ML_DSA_65' }]
      });
      expect(ethUnderPq.some((i) => i.severity === 'error' && i.path?.endsWith('.signer'))).toBe(true);

      // ML-DSA-65 key under default ETH algorithm
      const pqUnderEth = runValidation({
        ethSignatureChallenges: [{ signer: VALID_MLDSA_PUBKEY_WITH_0X }]
      });
      expect(pqUnderEth.some((i) => i.severity === 'error' && i.path?.endsWith('.signer'))).toBe(true);

      // Empty leafSigner under explicit ETH_SECP256K1 or ML_DSA_65
      const emptyUnderExplicitEth = runValidation({
        merkleChallenges: [{ root: 'a'.repeat(64), leafSigner: '', leafSignerAlgorithm: 1 }]
      });
      expect(emptyUnderExplicitEth.some((i) => i.severity === 'error' && i.path?.endsWith('.leafSigner'))).toBe(true);

      const emptyUnderMLDSA = runValidation({
        merkleChallenges: [{ root: 'a'.repeat(64), leafSigner: '', leafSignerAlgorithm: 2 }]
      });
      expect(emptyUnderMLDSA.some((i) => i.severity === 'error' && i.path?.endsWith('.leafSigner'))).toBe(true);

      // Unknown algorithm
      const unknownAlg = runValidation({
        ethSignatureChallenges: [{ signer: VALID_ETH_ADDRESS, algorithm: 99 }],
        merkleChallenges: [{ root: 'a'.repeat(64), leafSigner: VALID_ETH_ADDRESS, leafSignerAlgorithm: 'UNKNOWN' }]
      });
      expect(unknownAlg.some((i) => i.severity === 'error' && i.path?.endsWith('.algorithm'))).toBe(true);
      expect(unknownAlg.some((i) => i.severity === 'error' && i.path?.endsWith('.leafSignerAlgorithm'))).toBe(true);
    });
  });
});
