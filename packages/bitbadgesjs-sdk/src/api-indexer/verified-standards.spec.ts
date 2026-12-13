import { BitBadgesCollection, type iBitBadgesCollection } from './BitBadgesCollection.js';
import { CollectionDoc } from './docs-types/docs.js';
import type { iCollectionDoc } from './docs-types/interfaces.js';
import { BigIntify } from '../common/string-numbers.js';
import { MsgUniversalUpdateCollection as MsgUniversalUpdateCollectionProto } from '../proto/tokenization/tx_pb.js';
import { TokenCollection } from '../proto/tokenization/collections_pb.js';

function baseCollectionDoc(overrides: Partial<iCollectionDoc<string>> = {}): iCollectionDoc<string> {
  return {
    _docId: '42',
    collectionId: '42',
    collectionMetadata: { uri: 'ipfs://QmMeta', customData: '' },
    tokenMetadata: [],
    customData: '',
    manager: 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv',
    collectionPermissions: {
      canDeleteCollection: [],
      canArchiveCollection: [],
      canUpdateStandards: [],
      canUpdateCustomData: [],
      canUpdateManager: [],
      canUpdateCollectionMetadata: [],
      canUpdateValidTokenIds: [],
      canUpdateTokenMetadata: [],
      canUpdateCollectionApprovals: [],
      canAddMoreCosmosCoinWrapperPaths: [],
      canAddMoreAliasPaths: []
    },
    collectionApprovals: [],
    standards: ['UntrustedClaim'],
    isArchived: false,
    defaultBalances: {
      balances: [],
      outgoingApprovals: [],
      incomingApprovals: [],
      autoApproveSelfInitiatedOutgoingTransfers: true,
      autoApproveSelfInitiatedIncomingTransfers: true,
      autoApproveAllIncomingTransfers: true,
      userPermissions: {
        canUpdateOutgoingApprovals: [],
        canUpdateIncomingApprovals: [],
        canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
        canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
        canUpdateAutoApproveAllIncomingTransfers: []
      }
    },
    createdBy: 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv',
    createdBlock: '100',
    createdTimestamp: '1735689600000',
    updateHistory: [],
    validTokenIds: [{ start: '1', end: '10' }],
    mintEscrowAddress: 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv',
    cosmosCoinWrapperPaths: [],
    aliasPaths: [],
    invariants: {
      noCustomOwnershipTimes: false,
      maxSupplyPerId: '0',
      noForcefulPostMintTransfers: false,
      disablePoolCreation: false,
      evmQueryChallenges: []
    },
    ...overrides
  };
}

function baseBitBadgesCollection(overrides: Partial<iBitBadgesCollection<string>> = {}): iBitBadgesCollection<string> {
  return {
    ...baseCollectionDoc(),
    collectionMetadata: { uri: 'ipfs://QmMeta', customData: '' },
    tokenMetadata: [],
    collectionApprovals: [],
    collectionPermissions: {
      canDeleteCollection: [],
      canArchiveCollection: [],
      canUpdateStandards: [],
      canUpdateCustomData: [],
      canUpdateManager: [],
      canUpdateCollectionMetadata: [],
      canUpdateValidTokenIds: [],
      canUpdateTokenMetadata: [],
      canUpdateCollectionApprovals: [],
      canAddMoreCosmosCoinWrapperPaths: [],
      canAddMoreAliasPaths: []
    },
    defaultBalances: {
      balances: [],
      outgoingApprovals: [],
      incomingApprovals: [],
      autoApproveSelfInitiatedOutgoingTransfers: true,
      autoApproveSelfInitiatedIncomingTransfers: true,
      autoApproveAllIncomingTransfers: true,
      userPermissions: {
        canUpdateOutgoingApprovals: [],
        canUpdateIncomingApprovals: [],
        canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
        canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
        canUpdateAutoApproveAllIncomingTransfers: []
      }
    },
    cosmosCoinWrapperPaths: [],
    aliasPaths: [],
    invariants: {
      noCustomOwnershipTimes: false,
      maxSupplyPerId: '0',
      noForcefulPostMintTransfers: false,
      disablePoolCreation: false,
      evmQueryChallenges: []
    },
    activity: [],
    owners: [],
    challengeTrackers: [],
    approvalTrackers: [],
    listings: [],
    claims: [],
    views: {},
    ...overrides
  };
}

describe('verifiedStandards on CollectionDoc, BitBadgesCollection, and TokenCollection (BB-374)', () => {
  it('preserves verifiedStandards independently of untrusted standards on CollectionDoc', () => {
    const inputVerified = ['NFTs', 'Smart Token'];
    const doc = new CollectionDoc(
      baseCollectionDoc({
        standards: ['SpoofedStandard'],
        verifiedStandards: inputVerified
      })
    );

    expect(doc.standards).toEqual(['SpoofedStandard']);
    expect(doc.verifiedStandards).toEqual(['NFTs', 'Smart Token']);

    // Defensive copy: mutating caller array does not mutate doc
    inputVerified.push('Vault');
    expect(doc.verifiedStandards).toEqual(['NFTs', 'Smart Token']);

    const converted = doc.convert(BigIntify);
    expect(converted.createdBlock).toBe(100n);
    expect(converted.verifiedStandards).toEqual(['NFTs', 'Smart Token']);
    expect(converted.standards).toEqual(['SpoofedStandard']);

    const cloned = converted.clone();
    expect(cloned.verifiedStandards).toEqual(['NFTs', 'Smart Token']);
  });

  it('defaults omitted, empty, or null verifiedStandards to [] for pre-v37 backwards compatibility', () => {
    const omitted = new CollectionDoc(baseCollectionDoc());
    expect(omitted.verifiedStandards).toEqual([]);
    expect(omitted.standards).toEqual(['UntrustedClaim']);

    const empty = new CollectionDoc(baseCollectionDoc({ verifiedStandards: [] }));
    expect(empty.verifiedStandards).toEqual([]);

    const nullVal = new CollectionDoc(baseCollectionDoc({ verifiedStandards: null as unknown as string[] }));
    expect(nullVal.verifiedStandards).toEqual([]);

    const bbColOmitted = new BitBadgesCollection(baseBitBadgesCollection());
    expect(bbColOmitted.verifiedStandards).toEqual([]);

    const bbColPopulated = new BitBadgesCollection(
      baseBitBadgesCollection({
        standards: ['Spoof'],
        verifiedStandards: ['PaymentRequestV2']
      })
    ).convert(BigIntify);
    expect(bbColPopulated.standards).toEqual(['Spoof']);
    expect(bbColPopulated.verifiedStandards).toEqual(['PaymentRequestV2']);
  });

  it('exposes verifiedStandards on TokenCollection proto tag 19 and never on MsgUniversalUpdateCollection', () => {
    const tcField = TokenCollection.fields.find(19);
    expect(tcField).toBeDefined();
    expect(tcField!.name).toBe('verifiedStandards');
    expect(tcField!.repeated).toBe(true);

    const msgFieldNames = MsgUniversalUpdateCollectionProto.fields.list().map((f) => f.name);
    expect(msgFieldNames).not.toContain('verifiedStandards');
  });
});
