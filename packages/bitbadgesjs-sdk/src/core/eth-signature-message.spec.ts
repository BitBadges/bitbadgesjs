import { Wallet } from 'ethers';
import {
  ETHSignatureChallengeMessage,
  ETHSignatureChallengeMessageBound,
  getETHSignatureChallengeMessage,
  getETHSignatureChallengeMessageBound,
  signETHSignatureChallenge,
  verifyETHSignatureChallenge
} from './eth-signature-message.js';
import { computeTransferDigest } from './transfer-digest.js';

const context = {
  chainId: 'bitbadges-1',
  nonce: 'nonce',
  initiatorAddress: 'initiator',
  collectionId: '1',
  approverAddress: '',
  approvalLevel: 'collection',
  approvalId: 'a-b',
  challengeId: 'c'
};

describe('v35 ETH signature challenge message', () => {
  it('matches the chain golden encoding (v2 unbound)', () => {
    expect(getETHSignatureChallengeMessage(context)).toBe(
      'BitBadges ETH Signature Challenge v2\n11:bitbadges-15:nonce9:initiator1:10:10:collection3:a-b1:c'
    );
    expect(
      ETHSignatureChallengeMessage(
        context.chainId,
        context.nonce,
        context.initiatorAddress,
        context.collectionId,
        context.approverAddress,
        context.approvalLevel,
        context.approvalId,
        context.challengeId
      )
    ).toBe(getETHSignatureChallengeMessage(context));
  });

  it('separates ambiguous identifiers and chain IDs', () => {
    const message = getETHSignatureChallengeMessage(context);
    expect(getETHSignatureChallengeMessage({ ...context, approvalId: 'a', challengeId: 'b-c' })).not.toBe(message);
    expect(getETHSignatureChallengeMessage({ ...context, chainId: 'bitbadges-testnet-1' })).not.toBe(message);
  });

  it('rejects invalid nonce encodings', () => {
    for (const nonce of ['', 'a:b', 'a'.repeat(257), 'é']) expect(() => getETHSignatureChallengeMessage({ ...context, nonce })).toThrow();
  });

  it('matches the chain golden encoding for payload-bound v3 (ETHSignatureChallengeMessageBound)', () => {
    const digest = 'ab'.repeat(32);
    const expected =
      'BitBadges ETH Signature Challenge v3\n' +
      '11:bitbadges-17:nonce-17:bb1init1:10:10:collection5:app-14:ch-164:' +
      digest;

    const v2 = ETHSignatureChallengeMessage('bitbadges-1', 'nonce-1', 'bb1init', '1', '', 'collection', 'app-1', 'ch-1');
    const v3 = ETHSignatureChallengeMessageBound('bitbadges-1', 'nonce-1', 'bb1init', '1', '', 'collection', 'app-1', 'ch-1', digest);
    expect(v3).toBe(expected);
    expect(v3).not.toBe(v2);

    expect(
      getETHSignatureChallengeMessage({
        chainId: 'bitbadges-1',
        nonce: 'nonce-1',
        initiatorAddress: 'bb1init',
        collectionId: '1',
        approverAddress: '',
        approvalLevel: 'collection',
        approvalId: 'app-1',
        challengeId: 'ch-1',
        transferDigest: digest
      })
    ).toBe(expected);

    expect(
      getETHSignatureChallengeMessageBound({
        chainId: 'bitbadges-1',
        nonce: 'nonce-1',
        initiatorAddress: 'bb1init',
        collectionId: '1',
        approverAddress: '',
        approvalLevel: 'collection',
        approvalId: 'app-1',
        challengeId: 'ch-1',
        transferDigest: digest
      })
    ).toBe(expected);

    const digest2 = 'cd'.repeat(32);
    expect(ETHSignatureChallengeMessageBound('bitbadges-1', 'nonce-1', 'bb1init', '1', '', 'collection', 'app-1', 'ch-1', digest2)).not.toBe(v3);
  });

  it('rejects invalid transferDigest values in bound message helpers', () => {
    for (const badDigest of ['AB'.repeat(32), 'ab'.repeat(31), 'ab'.repeat(33), '0x' + 'ab'.repeat(32), 'zz'.repeat(32)]) {
      expect(() =>
        ETHSignatureChallengeMessageBound('bitbadges-1', 'nonce-1', 'bb1init', '1', '', 'collection', 'app-1', 'ch-1', badDigest)
      ).toThrow();
      expect(() => getETHSignatureChallengeMessage({ ...context, transferDigest: badDigest })).toThrow();
    }
    expect(() =>
      ETHSignatureChallengeMessageBound('bitbadges-1', 'nonce-1', 'bb1init', '1', '', 'collection', 'app-1', 'ch-1', '')
    ).toThrow();
  });

  it('signs and verifies v2 unbound and v3 payload-bound challenges with strict domain & digest isolation', async () => {
    const signer = Wallet.createRandom();
    const otherSigner = Wallet.createRandom();

    const digestA = computeTransferDigest('Mint', 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu', [
      { amount: '10', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '18446744073709551615' }] }
    ]);
    const digestB = computeTransferDigest('Mint', 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu', [
      { amount: '11', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '18446744073709551615' }] }
    ]);

    // Unbound v2 signature
    const v2Proof = await signETHSignatureChallenge(signer, context);
    expect(v2Proof.nonce).toBe(context.nonce);
    expect(verifyETHSignatureChallenge(signer.address, v2Proof.signature, context)).toBe(true);
    // Rejects wrong signer
    expect(verifyETHSignatureChallenge(otherSigner.address, v2Proof.signature, context)).toBe(false);
    // Rejects v2 signature when verified against a bound v3 context
    expect(verifyETHSignatureChallenge(signer.address, v2Proof.signature, { ...context, transferDigest: digestA })).toBe(false);

    // Payload-bound v3 signature
    const boundContextA = { ...context, transferDigest: digestA };
    const v3Proof = await signETHSignatureChallenge(signer, boundContextA);
    expect(v3Proof.nonce).toBe(context.nonce);
    expect(verifyETHSignatureChallenge(signer.address, v3Proof.signature, boundContextA)).toBe(true);
    // Rejects wrong transferDigest
    expect(verifyETHSignatureChallenge(signer.address, v3Proof.signature, { ...context, transferDigest: digestB })).toBe(false);
    // Rejects v3 signature when verified against unbound v2 context
    expect(verifyETHSignatureChallenge(signer.address, v3Proof.signature, context)).toBe(false);
    // Rejects wrong signer
    expect(verifyETHSignatureChallenge(otherSigner.address, v3Proof.signature, boundContextA)).toBe(false);
  });
});
