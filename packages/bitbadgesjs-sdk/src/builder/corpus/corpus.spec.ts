import {
  extractCapabilityFingerprint,
  buildVerifiedCorpus,
  findSimilarCollections,
  DEFAULT_VERIFIED_CORPUS
} from './index.js';
import { compileSpec, DAY_MS } from '../spec/index.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

describe('Audited Live Collection Corpus Helper (BB-373)', () => {
  it('strictly gates extractCapabilityFingerprint on verifyStandardsDeterministic().allClaimedVerified === true', () => {
    const validRes = compileSpec({
      version: 1,
      kind: 'subscription',
      creator: ALICE_ETH,
      name: 'Verified Pro Pass',
      minting: { durationMs: 30 * DAY_MS, price: { amount: '5000000', denom: 'uusdc' } },
      transferPolicy: { mode: 'non_transferable' },
      mutability: 'frozen'
    });
    expect(validRes.ok).toBe(true);
    if (!validRes.ok) return;

    const validFp = extractCapabilityFingerprint({ ...validRes.compiled.collection, collectionId: '101' });
    expect(validFp.eligible).toBe(true);
    expect(validFp.allClaimedVerified).toBe(true);
    expect(validFp.verifiedStandards).toEqual(['Subscriptions', 'Non-Transferable']);
    expect(validFp.capabilities).toEqual(
      expect.arrayContaining(['kind:subscription', 'mutability:frozen', 'transfer:non_transferable', 'feature:duration_mint', 'feature:priced_mint'])
    );
    expect(validFp.decompiled?.spec.kind).toBe('subscription');

    // Spoofed Non-Transferable + Subscriptions collection MUST be rejected
    const spoofedCollection = {
      collectionId: '666',
      standards: ['Non-Transferable', 'Subscriptions'],
      invariants: { noCustomOwnershipTimes: true },
      collectionPermissions: {},
      collectionApprovals: [{ approvalId: 'free', fromListId: '!Mint', toListId: 'All' }]
    };
    const spoofedFp = extractCapabilityFingerprint(spoofedCollection);
    expect(spoofedFp.eligible).toBe(false);
    expect(spoofedFp.allClaimedVerified).toBe(false);
    expect(spoofedFp.rejectionReasons.length).toBeGreaterThanOrEqual(2);
    expect(spoofedFp.decompiled).toBeUndefined();

    // Non-object input rejected
    expect(extractCapabilityFingerprint(null).eligible).toBe(false);
  });

  it('never indexes or returns spoofed/unverified collections in buildVerifiedCorpus or findSimilarCollections', () => {
    const spoofedNft = {
      collectionId: '999',
      collectionMetadata: { metadata: { name: 'Fake 1-of-1 NFT Subscription' } },
      standards: ['NFTs'],
      invariants: { maxSupplyPerId: '500' }, // violates NFTs maxSupplyPerId === "1"
      collectionPermissions: {},
      collectionApprovals: []
    };
    const spoofedVault = {
      collectionId: '998',
      collectionMetadata: { metadata: { name: 'Fake Agent Wallet Vault' } },
      standards: ['Vault', 'Agent Wallet'],
      collectionPermissions: {}, // canUpdateCollectionApprovals NOT frozen
      collectionApprovals: []
    };

    const mixedCorpus = [...DEFAULT_VERIFIED_CORPUS, spoofedNft, spoofedVault];
    const verifiedOnly = buildVerifiedCorpus(mixedCorpus);
    expect(verifiedOnly.length).toBe(DEFAULT_VERIFIED_CORPUS.length);
    expect(verifiedOnly.map((e) => e.fingerprint.collectionId)).not.toContain('999');
    expect(verifiedOnly.map((e) => e.fingerprint.collectionId)).not.toContain('998');

    // Even if someone tries to pass a forged pre-wrapped entry claiming eligible: true, findSimilarCollections re-verifies!
    const forgedEntry = {
      collection: spoofedVault,
      fingerprint: { eligible: true, allClaimedVerified: true }
    };
    const res = findSimilarCollections('agent wallet vault', [...mixedCorpus, forgedEntry], {
      limit: 10,
      maxTokens: 4000
    });
    expect(res.skippedUnverifiedCount).toBe(3);
    expect(res.eligibleCount).toBe(DEFAULT_VERIFIED_CORPUS.length);
    expect(res.matches.map((m) => m.collectionId)).not.toContain('998');
    expect(res.matches.map((m) => m.collectionId)).not.toContain('999');
    expect(res.matches[0].collectionId).toBe('ref-agent-wallet-1');
  });

  it('ranks verified collections accurately and enforces maxTokens budget and limit', () => {
    const subRes = findSimilarCollections(
      { kind: 'subscription', transferMode: 'non_transferable', mutability: 'frozen' },
      DEFAULT_VERIFIED_CORPUS,
      { limit: 2, maxTokens: 1200 }
    );
    expect(subRes.matches.length).toBeGreaterThan(0);
    expect(subRes.matches.length).toBeLessThanOrEqual(2);
    expect(subRes.matches[0].collectionId).toBe('ref-subscription-1');
    expect(subRes.matches[0].spec.kind).toBe('subscription');
    expect(subRes.usedTokens).toBeLessThanOrEqual(1200);

    // Tight token budget forces truncation and never exceeds maxTokens
    const tight = findSimilarCollections('subscription nft vault', DEFAULT_VERIFIED_CORPUS, {
      limit: 10,
      maxTokens: 120
    });
    expect(tight.usedTokens).toBeLessThanOrEqual(120);
    expect(tight.truncatedByTokenBudget).toBe(true);
    expect(tight.matches.length).toBeLessThan(DEFAULT_VERIFIED_CORPUS.length);
  });
});
