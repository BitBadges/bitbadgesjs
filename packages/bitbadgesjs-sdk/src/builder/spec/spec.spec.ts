import {
  BITBADGES_SPEC_JSON_SCHEMA,
  BURN_ADDRESS,
  DAY_MS,
  SOLANA_MAX_MEMO_BYTES,
  analyzeSimulationDiff,
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  type BitBadgesSpec
} from './index.js';
import * as specModule from './index.js';
import { validateTransaction } from '../../core/validate.js';
import { verifyStandardsCompliance } from '../../api-indexer/verify-standards.js';
import { generateAliasAddressForIBCBackedDenom } from '../../core/aliases.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const BOB_ETH = '0x1111111111111111111111111111111111111111';
const USDC_IBC = 'ibc/F082B65C88E4B6D5EF1DB243CDA1D331D002759E938A0F5CD3FFDC5D53B3E349';

function assertChainValidAndCompliant(
  spec: BitBadgesSpec,
  label: string,
  options: { expectedAgentWalletViolations?: RegExp[] } = {}
) {
  const res = compileSpec(spec);
  if (!res.ok) {
    throw new Error(`${label} failed to compile: ${JSON.stringify(res.diagnostics)}`);
  }

  // 1. Canonical validateTransaction MUST report ZERO errors
  const valRes = validateTransaction(res.compiled.transaction);
  const valErrors = valRes.issues.filter((i) => i.severity === 'error');
  expect({ label, valErrors }).toEqual({ label, valErrors: [] });
  expect(valRes.valid).toBe(true);

  // 2. Canonical verifyStandardsCompliance MUST report ZERO unexpected violations
  const compRes = verifyStandardsCompliance(res.compiled.transaction);
  if (options.expectedAgentWalletViolations) {
    expect(compRes.standardsChecked).toContain('Agent Wallet');
    const nonAgentWallet = compRes.violations.filter((v) => v.standard !== 'Agent Wallet');
    expect({ label, nonAgentWallet }).toEqual({ label, nonAgentWallet: [] });
    const awMessages = compRes.violations.filter((v) => v.standard === 'Agent Wallet').map((v) => v.message);
    expect(awMessages).toHaveLength(options.expectedAgentWalletViolations.length);
    for (const pattern of options.expectedAgentWalletViolations) {
      expect(awMessages.some((m) => pattern.test(m))).toBe(true);
    }
  } else {
    expect({ label, violations: compRes.violations }).toEqual({ label, violations: [] });
    expect(compRes.valid).toBe(true);
  }

  return res.compiled;
}

describe('BitBadgesSpec v1 — Canonical Cosmos Wire Format, Validation & Parity', () => {
  it('removes legacy duplicate verifyStandardsDeterministic export', () => {
    expect('verifyStandardsDeterministic' in specModule).toBe(false);
  });

  it('exports strict BITBADGES_SPEC_JSON_SCHEMA matching Rust bitbadges_spec_json_schema()', () => {
    expect(BITBADGES_SPEC_JSON_SCHEMA.title).toBe('BitBadgesSpecV1');
    expect(BITBADGES_SPEC_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(BITBADGES_SPEC_JSON_SCHEMA.required).toEqual(['kind', 'creator', 'name']);
    expect(BITBADGES_SPEC_JSON_SCHEMA.properties.ledger.enum).toEqual(['cosmos', 'solana']);
    expect(BITBADGES_SPEC_JSON_SCHEMA.properties.transferPolicy.properties.perTxCap).toBeDefined();
    expect(BITBADGES_SPEC_JSON_SCHEMA.properties.votingVeto.required).toEqual([
      'proposalId',
      'voters',
      'quorumThreshold'
    ]);
  });

  it('produces zero validateTransaction errors and zero verifyStandardsCompliance violations across ALL supported archetypes', () => {
    // 1. Fungible
    const fungible = assertChainValidAndCompliant(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'Builder Utility Token',
        description: 'Canonical fungible token',
        minting: { maxSupply: '1000000', maxPerAddress: '1000' },
        transferPolicy: { mode: 'free' },
        mutability: 'frozen'
      },
      'fungible'
    );
    expect(fungible.collection.updateValidTokenIds).toBe(true);
    expect(fungible.collection.updateCollectionPermissions).toBe(true);
    expect(fungible.collection.updateManager).toBe(true);
    expect(fungible.collection.updateCollectionMetadata).toBe(true);
    expect(fungible.collection.updateTokenMetadata).toBe(true);
    expect(fungible.collection.updateCustomData).toBe(true);
    expect(fungible.collection.updateCollectionApprovals).toBe(true);
    expect(fungible.collection.updateStandards).toBe(true);
    expect(fungible.collection.updateIsArchived).toBe(true);
    // Strictly proto-valid collectionMetadata (no non-proto .metadata property)
    expect(fungible.collection.collectionMetadata).toEqual({ uri: 'ipfs://METADATA_COLLECTION', customData: '' });
    expect((fungible.collection.collectionMetadata as any).metadata).toBeUndefined();
    expect(fungible.metadataPreview.name).toBe('Builder Utility Token');
    // Complete defaultBalances with all 5 userPermissions arrays & all 3 autoApprove flags
    const db = fungible.collection.defaultBalances as any;
    expect(db.autoApproveAllIncomingTransfers).toBe(true);
    expect(db.autoApproveSelfInitiatedIncomingTransfers).toBe(true);
    expect(db.autoApproveSelfInitiatedOutgoingTransfers).toBe(true);
    expect(db.userPermissions.canUpdateIncomingApprovals).toEqual([]);
    expect(db.userPermissions.canUpdateOutgoingApprovals).toEqual([]);
    expect(db.userPermissions.canUpdateAutoApproveAllIncomingTransfers).toEqual([]);
    expect(db.userPermissions.canUpdateAutoApproveSelfInitiatedIncomingTransfers).toEqual([]);
    expect(db.userPermissions.canUpdateAutoApproveSelfInitiatedOutgoingTransfers).toEqual([]);

    // 2. NFT
    const nft = assertChainValidAndCompliant(
      {
        kind: 'nft',
        creator: ALICE_ETH,
        name: 'Genesis Collectors Pass',
        tokenCount: 100,
        minting: {
          maxSupply: '100',
          maxPerAddress: '2',
          price: { amount: '1000000', denom: 'ubadge' }
        },
        transferPolicy: { mode: 'royalty', bps: 500, recipient: BOB_ETH },
        mutability: 'frozen'
      },
      'nft'
    );
    const royaltyApproval = (nft.collection.collectionApprovals as any[]).find((a) => a.approvalId === 'royalty-transfer');
    expect(royaltyApproval.version).toBe('0');
    // UserRoyalties.percentage MUST be basis points decimal string ("500"), NEVER float 5
    expect(royaltyApproval.approvalCriteria.userApprovalSettings.userRoyalties.percentage).toBe('500');

    // 3. Subscription
    const sub = assertChainValidAndCompliant(
      {
        kind: 'subscription',
        creator: ALICE_ETH,
        name: 'AI Pro Pass',
        minting: {
          durationMs: 30 * DAY_MS,
          price: { amount: '5000000', denom: USDC_IBC }
        },
        transferPolicy: { mode: 'non_transferable' },
        mutability: 'frozen'
      },
      'subscription'
    );
    expect((sub.collection.invariants as any).noCustomOwnershipTimes).toBe(false);

    // 4. Smart Token (IBC backed, 0x12 alias address, valid aliasPathsToAdd without sideA.denom or backingAddress)
    const smart = assertChainValidAndCompliant(
      {
        kind: 'smart_token',
        creator: ALICE_ETH,
        name: 'Vaulted USDC',
        backing: {
          denom: USDC_IBC,
          amountPerToken: '1',
          dailyWithdrawLimit: '10000000',
          require2faCollectionId: '42'
        },
        transferPolicy: { mode: 'free' },
        mutability: 'frozen'
      },
      'smart_token'
    );
    const expectedBackingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    const backedPath = (smart.collection.invariants as any).cosmosCoinBackedPath;
    expect(backedPath.backingAddress).toBeUndefined();
    const smartApprovals = smart.collection.collectionApprovals as any[];
    expect(smartApprovals[0].fromListId).toBe(expectedBackingAddr);
    expect(smartApprovals[0].toListId).toBe(`!${expectedBackingAddr}`);
    expect(smartApprovals[1].fromListId).toBe(`!Mint:${expectedBackingAddr}`);
    expect(smartApprovals[1].toListId).toBe(expectedBackingAddr);
    const aliasPath = (smart.collection.aliasPathsToAdd as any[])[0];
    expect(aliasPath).toBeDefined();
    expect(aliasPath.denom).toMatch(/^[a-zA-Z_{}-]+$/);
    expect(aliasPath.conversion.sideA.denom).toBeUndefined();

    // 5. Address List (MUST have noForcefulPostMintTransfers: false so manager-remove works)
    const addrList = assertChainValidAndCompliant(
      {
        kind: 'address_list',
        creator: ALICE_ETH,
        name: 'Verified Operators',
        mutability: 'manager_controlled'
      },
      'address_list'
    );
    expect((addrList.collection.invariants as any).noForcefulPostMintTransfers).toBe(false);

    // 6. Agent Wallet (unbacked with allowlist + dailyCap + votingVeto)
    // Chain-valid tx; per on-chain verify_standards.go, unbacked Agent Wallet without
    // cosmosCoinBackedPath or escrow-funded coinTransfer flags funding/spending checks.
    const agentWallet = assertChainValidAndCompliant(
      {
        kind: 'agent_wallet',
        creator: ALICE_ETH,
        name: 'Treasury Agent Guardrail',
        minting: { maxSupply: '100000' },
        transferPolicy: {
          mode: 'allowlist_only',
          recipients: [BOB_ETH],
          dailyCap: '1000'
        },
        votingVeto: {
          proposalId: 'veto-1',
          voters: [ALICE_ETH, BOB_ETH],
          quorumThreshold: '50',
          delayAfterQuorumMs: 60000
        },
        mutability: 'frozen'
      },
      'agent_wallet',
      {
        expectedAgentWalletViolations: [
          /cosmosCoinBackedPath|escrow-funded/i,
          /at least one active spending or backed approval/i
        ]
      }
    );
    const guardrail = (agentWallet.collection.collectionApprovals as any[]).find(
      (a) => a.approvalId === 'agent-guardrail-transfer'
    );
    expect(guardrail.approvalCriteria.votingChallenges[0].voters).toEqual([
      { address: expect.stringMatching(/^bb1/), weight: '1' },
      { address: expect.stringMatching(/^bb1/), weight: '1' }
    ]);

    // 7. Agent Wallet (IBC-backed Vault)
    // Passes Vault + Common checks; smart-token-deposit is an unbounded backed approval,
    // which on-chain verify_standards.go flags under Agent Wallet bounded-cap parity.
    assertChainValidAndCompliant(
      {
        kind: 'agent_wallet',
        creator: ALICE_ETH,
        name: 'Backed Agent Vault',
        backing: { denom: USDC_IBC, amountPerToken: '1', dailyWithdrawLimit: '5000000' },
        transferPolicy: { mode: 'allowlist_only', recipients: [BOB_ETH], perTxCap: '250000' },
        mutability: 'frozen'
      },
      'agent_wallet_backed',
      { expectedAgentWalletViolations: [/bounded cap/i] }
    );
  });

  it('enforces all 11 Rust parity validation checks and emits merkle/dynamicStore/perTxCap/votingChallenges', () => {
    const expectError = (spec: BitBadgesSpec, code: string) => {
      const res = compileSpec(spec);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.diagnostics.map((d) => d.code)).toContain(code);
      }
    };

    expectError(
      { kind: 'smart_token', creator: ALICE_ETH, name: 'S', backing: { denom: 'ubadge', amountPerToken: '0' } },
      'ERR_INVALID_BACKING_AMOUNT'
    );
    expectError(
      { kind: 'smart_token', creator: ALICE_ETH, name: 'S', backing: { denom: '', amountPerToken: '1' } },
      'ERR_INVALID_BACKING_DENOM'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', minting: { maxSupply: '0' } },
      'ERR_INVALID_MAX_SUPPLY'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', minting: { maxPerAddress: '-5' } },
      'ERR_INVALID_MAX_PER_ADDRESS'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', minting: { price: { amount: '10', denom: '' } } },
      'ERR_INVALID_PRICE_DENOM'
    );
    expectError(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'F',
        minting: { price: { amount: '10', denom: 'ubadge', recipient: 'not-an-addr' } }
      },
      'ERR_INVALID_PRICE_RECIPIENT'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', transferPolicy: { mode: 'royalty', bps: 10001, recipient: BOB_ETH } },
      'ERR_ROYALTY_BPS_RANGE'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', transferPolicy: { mode: 'royalty', bps: 500, recipient: 'bad' } },
      'ERR_INVALID_ROYALTY_RECIPIENT'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', transferPolicy: { mode: 'allowlist_only', recipients: [] } },
      'ERR_EMPTY_ALLOWLIST'
    );
    expectError(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', transferPolicy: { mode: 'allowlist_only', recipients: ['bad'] } },
      'ERR_INVALID_ALLOWLIST_RECIPIENT'
    );
    expectError(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'F',
        transferPolicy: { mode: 'allowlist_only', recipients: [BOB_ETH], dailyCap: '0' }
      },
      'ERR_INVALID_DAILY_CAP'
    );
    expectError(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'F',
        transferPolicy: { mode: 'allowlist_only', recipients: [BOB_ETH], perTxCap: 'abc' }
      },
      'ERR_INVALID_PER_TX_CAP'
    );

    // Emit merkleChallenges + dynamicStoreChallenges + perTxCap
    const gated = assertChainValidAndCompliant(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'Gated Token',
        minting: {
          maxSupply: '500',
          merkleRoot: 'ab'.repeat(32),
          dynamicStoreId: '7'
        },
        transferPolicy: { mode: 'allowlist_only', recipients: [BOB_ETH], perTxCap: '25' },
        mutability: 'frozen'
      },
      'gated_fungible'
    );
    const mintAppr = (gated.collection.collectionApprovals as any[])[0];
    expect(mintAppr.approvalCriteria.merkleChallenges[0].root).toBe('ab'.repeat(32));
    expect(mintAppr.approvalCriteria.dynamicStoreChallenges).toEqual([{ storeId: '7' }]);
    const txAppr = (gated.collection.collectionApprovals as any[])[1];
    expect(txAppr.approvalCriteria.approvalAmounts.overallApprovalAmount).toBe('25');
    expect(txAppr.approvalCriteria.approvalAmounts.resetTimeIntervals).toEqual({ startTime: '0', intervalLength: '0' });
  });

  it('accurately decompiles all fields, preserves unmapped with lossless=false, and preserves live IPFS URI in diffCompileSpec', () => {
    const compiled = assertChainValidAndCompliant(
      {
        kind: 'agent_wallet',
        creator: ALICE_ETH,
        name: 'Treasury Guard',
        tokenCount: 1,
        backing: { denom: USDC_IBC, amountPerToken: '1', dailyWithdrawLimit: '5000', require2faCollectionId: '77' },
        transferPolicy: { mode: 'allowlist_only', recipients: [BOB_ETH], dailyCap: '1000' },
        votingVeto: { proposalId: 'p1', voters: [ALICE_ETH], quorumThreshold: '50', delayAfterQuorumMs: 12000 },
        customData: 'treasury-v1',
        mutability: 'frozen'
      },
      'roundtrip_agent_wallet',
      { expectedAgentWalletViolations: [/bounded cap/i] }
    );

    const dec = decompileCollection(compiled.collection);
    expect(dec.lossless).toBe(true);
    expect(dec.spec.kind).toBe('agent_wallet');
    expect(dec.spec.tokenCount).toBe(1);
    expect(dec.spec.backing).toEqual({
      denom: USDC_IBC,
      amountPerToken: '1',
      dailyWithdrawLimit: '5000',
      require2faCollectionId: '77'
    });
    expect(dec.spec.votingVeto?.proposalId).toBe('p1');
    expect(dec.spec.votingVeto?.voters).toHaveLength(1);
    expect(dec.spec.votingVeto?.delayAfterQuorumMs).toBe(12000);
    expect(dec.spec.customData).toBe('treasury-v1');

    // Unknown / exotic criteria must set lossless: false and preserve unmapped
    const exotic = JSON.parse(JSON.stringify(compiled.collection));
    exotic.collectionApprovals[0].approvalCriteria.evmQueryChallenges = [{ chainId: '1' }];
    const exoticDec = decompileCollection(exotic);
    expect(exoticDec.lossless).toBe(false);
    expect(exoticDec.spec.unmapped?.approvals).toBeDefined();

    // Live IPFS URI must be preserved when metadata wasn't explicitly changed, and MsgUpdateCollection sets update* flags
    const mutableBase = assertChainValidAndCompliant(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'Mutable Coin',
        minting: { maxSupply: '100' },
        transferPolicy: { mode: 'manager_only' },
        mutability: 'manager_controlled'
      },
      'mutable_fungible'
    );
    const liveCollection = {
      ...mutableBase.collection,
      collectionId: '42',
      collectionMetadata: { uri: 'ipfs://QmLiveProductionCid123456', customData: '' }
    };
    const decLive = decompileCollection(liveCollection);
    expect(decLive.spec.transferPolicy).toEqual({ mode: 'manager_only' });
    const updatedSpec: BitBadgesSpec = {
      ...decLive.spec,
      customData: 'new-custom-data',
      minting: { maxSupply: '200' }
    };
    const diffRes = diffCompileSpec(liveCollection, updatedSpec);
    expect(diffRes.ok).toBe(true);
    if (!diffRes.ok) return;
    expect(diffRes.diff.changedFields).not.toContain('collectionMetadata');
    expect(diffRes.diff.changedFields).toEqual(expect.arrayContaining(['collectionApprovals', 'customData']));
    const updateMsg = diffRes.diff.messages[0] as any;
    expect(updateMsg.typeUrl).toBe('/tokenization.MsgUpdateCollection');
    expect(updateMsg.value.updateCollectionApprovals).toBe(true);
    expect(updateMsg.value.updateCustomData).toBe(true);
    expect(updateMsg.value.updateCollectionMetadata).toBe(false);

    // Frozen canUpdateCollectionMetadata & canUpdateManager must block edits
    const frozenLive = { ...compiled.collection, collectionId: '43' };
    const frozenEdit = diffCompileSpec(frozenLive, {
      ...dec.spec,
      creator: BOB_ETH,
      name: 'Renamed'
    });
    expect(frozenEdit.ok).toBe(false);
    if (!frozenEdit.ok) {
      expect(frozenEdit.diagnostics.some((d) => d.code === 'ERR_PERMISSION_FROZEN' && d.fieldPath.includes('creator'))).toBe(true);
      expect(frozenEdit.diagnostics.some((d) => d.code === 'ERR_PERMISSION_FROZEN' && d.fieldPath.includes('name'))).toBe(true);
    }
  });

  it('gates experimental Solana off by default in compileSpec and diffCompileSpec', () => {
    const solDisabled = compileSpec({
      ledger: 'solana',
      kind: 'fungible',
      creator: '11111111111111111111111111111111',
      name: 'Credits',
      minting: { memo: 'short memo' }
    });
    expect(solDisabled.ok).toBe(false);
    if (!solDisabled.ok) {
      expect(solDisabled.diagnostics.some((d) => d.code === 'ERR_EXPERIMENTAL_SOLANA_DISABLED')).toBe(true);
    }

    const sol = compileSpec(
      {
        ledger: 'solana',
        kind: 'fungible',
        creator: '11111111111111111111111111111111',
        name: 'Credits',
        minting: { memo: 'x'.repeat(SOLANA_MAX_MEMO_BYTES + 1) }
      },
      { experimentalSolana: true }
    );
    expect(sol.ok).toBe(false);
    if (!sol.ok) expect(sol.diagnostics.some((d) => d.code === 'ERR_SOLANA_MEMO_TOO_LONG')).toBe(true);
  });

  it('rejects unsupported stub kinds and enforces votingVeto, subscription, royalty, tokenCount, and backing validations', () => {
    const expectCode = (spec: unknown, code: string) => {
      const res = compileSpec(spec as BitBadgesSpec);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.diagnostics.map((d) => d.code)).toContain(code);
    };

    for (const stubKind of ['bounty', 'crowdfund', 'auction', 'payment', 'credit']) {
      expectCode({ kind: stubKind, creator: ALICE_ETH, name: 'Stub' }, 'ERR_SPEC_KIND_REQUIRES_CANONICAL_BUILDER');
    }

    expectCode(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', tokenCount: 5 },
      'ERR_SINGLE_TOKEN_ID_REQUIRED'
    );
    expectCode(
      { kind: 'fungible', creator: ALICE_ETH, name: 'F', minting: { durationMs: DAY_MS } },
      'ERR_CUSTOM_OWNERSHIP_TIMES_NOT_ALLOWED'
    );
    expectCode(
      { kind: 'subscription', creator: ALICE_ETH, name: 'Sub', minting: { durationMs: DAY_MS } },
      'ERR_SUBSCRIPTION_PRICE_REQUIRED'
    );
    expectCode(
      {
        kind: 'subscription',
        creator: ALICE_ETH,
        name: 'Sub',
        minting: { durationMs: DAY_MS, price: { amount: '10', denom: 'ubadge' }, merkleRoot: 'ab'.repeat(32) }
      },
      'ERR_SUBSCRIPTION_MERKLE_NOT_SUPPORTED'
    );
    expectCode(
      { kind: 'fungible', creator: ALICE_ETH, name: 'R', transferPolicy: { mode: 'royalty', bps: 0, recipient: BOB_ETH } },
      'ERR_ROYALTY_BPS_RANGE'
    );
    expectCode(
      {
        kind: 'smart_token',
        creator: ALICE_ETH,
        name: 'ST',
        backing: { denom: USDC_IBC, amountPerToken: '1', dailyWithdrawLimit: '0', require2faCollectionId: 'bad' }
      },
      'ERR_INVALID_DAILY_WITHDRAW_LIMIT'
    );
    expectCode(
      {
        kind: 'smart_token',
        creator: ALICE_ETH,
        name: 'ST',
        backing: { denom: USDC_IBC, amountPerToken: '1', require2faCollectionId: '0' }
      },
      'ERR_INVALID_2FA_COLLECTION_ID'
    );
    expectCode(
      { kind: 'fungible', creator: ALICE_ETH, name: 'DS', minting: { dynamicStoreId: 'abc' } },
      'ERR_INVALID_DYNAMIC_STORE_ID'
    );
    expectCode(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'V',
        transferPolicy: { mode: 'non_transferable' },
        votingVeto: { proposalId: 'p', voters: [ALICE_ETH], quorumThreshold: '50' }
      },
      'ERR_VOTING_VETO_REQUIRES_TRANSFER_APPROVAL'
    );
    expectCode(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'V',
        transferPolicy: { mode: 'free' },
        votingVeto: { proposalId: '', voters: [], quorumThreshold: '101' }
      },
      'ERR_EMPTY_PROPOSAL_ID'
    );
    expectCode(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'V',
        transferPolicy: { mode: 'free' },
        votingVeto: { proposalId: 'p1', voters: ['bad'], quorumThreshold: '0' }
      },
      'ERR_INVALID_VOTER_ADDRESS'
    );

    // VotingVeto attaches to non-allowlist transfer approvals too (e.g. free transfer)
    const freeWithVeto = assertChainValidAndCompliant(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'Vetoed Coin',
        transferPolicy: { mode: 'free' },
        votingVeto: { proposalId: 'p-free', voters: [ALICE_ETH], quorumThreshold: '50' },
        mutability: 'frozen'
      },
      'free_with_veto'
    );
    const freeAppr = (freeWithVeto.collection.collectionApprovals as any[]).find((a) => a.approvalId === 'free-transfer');
    expect(freeAppr.approvalCriteria.votingChallenges).toHaveLength(1);
    expect(decompileCollection(freeWithVeto.collection).spec.votingVeto?.proposalId).toBe('p-free');
  });

  it('hardens diffCompileSpec (current manager signer, live URI preservation, mutability diff, hydrated indexer fields) and decompileCollection edge cases', () => {
    const base = assertChainValidAndCompliant(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'Live Token',
        collectionMetadataUri: 'ipfs://QmLiveCid999',
        extraStandards: ['CustomTag'],
        minting: { maxSupply: '100' },
        transferPolicy: { mode: 'free' },
        mutability: 'manager_controlled'
      },
      'live_token'
    );

    // Hydrated indexer shape + live URI
    const aliceBb = String(base.collection.creator);
    const liveWithHydrated = {
      ...base.collection,
      collectionId: '88',
      collectionApprovals: (base.collection.collectionApprovals as any[]).map((a) => ({
        ...a,
        fromList: { listId: a.fromListId },
        toList: { listId: a.toListId },
        details: { hydrated: true }
      }))
    };

    // 1. Decompile preserves extraStandards & collectionMetadataUri
    const dec = decompileCollection(liveWithHydrated);
    expect(dec.spec.extraStandards).toEqual(['CustomTag']);
    expect(dec.spec.collectionMetadataUri).toBe('ipfs://QmLiveCid999');

    // 2. Manager transfer MUST sign as CURRENT manager (Alice), NEVER the new manager (Bob),
    //    AND must NOT clobber live URI when user provides a display name without changing collectionMetadataUri
    const mgrTransfer = diffCompileSpec(liveWithHydrated, {
      ...dec.spec,
      name: 'Display Name Only',
      creator: BOB_ETH,
      mutability: 'frozen'
    });
    expect(mgrTransfer.ok).toBe(true);
    if (!mgrTransfer.ok) return;
    expect(mgrTransfer.diff.changedFields).toEqual(expect.arrayContaining(['manager', 'collectionPermissions']));
    expect(mgrTransfer.diff.changedFields).not.toContain('collectionMetadata');
    expect(mgrTransfer.diff.changedFields).not.toContain('collectionApprovals');
    const updateMsg = mgrTransfer.diff.messages[0] as any;
    expect(updateMsg.value.creator).toBe(aliceBb);
    expect(updateMsg.value.manager).not.toBe(aliceBb);
    expect(updateMsg.value.updateCollectionPermissions).toBe(true);

    // 3. Decompile preserves top-level solana ledger & sets lossless=false on non-1-based ranges / multiple Mint approvals
    const solDec = decompileCollection({ ledger: 'solana', collection: base.collection });
    expect(solDec.spec.ledger).toBe('solana');

    const nonOneBased = decompileCollection({ ...base.collection, validTokenIds: [{ start: '5', end: '10' }] });
    expect(nonOneBased.lossless).toBe(false);

    const multiMint = decompileCollection({
      ...base.collection,
      collectionApprovals: [
        ...(base.collection.collectionApprovals as any[]),
        { ...(base.collection.collectionApprovals as any[])[0], approvalId: 'mint-2' }
      ]
    });
    expect(multiMint.lossless).toBe(false);
  });

  it('merges existingCollection context for partial update msgs and guards malformed amounts in analyzeSimulationDiff', () => {
    const base = assertChainValidAndCompliant(
      {
        kind: 'fungible',
        creator: ALICE_ETH,
        name: 'Partial Update Base',
        minting: { maxSupply: '100' },
        transferPolicy: { mode: 'free' },
        mutability: 'manager_controlled'
      },
      'partial_update_base'
    );
    const live: Record<string, any> = { ...base.collection, collectionId: '55' };

    const partialDiff = analyzeSimulationDiff(
      {
        messages: [
          {
            typeUrl: '/tokenization.MsgSetCollectionApprovals',
            value: {
              creator: live.creator,
              collectionId: '55',
              collectionApprovals: live.collectionApprovals
            }
          }
        ]
      },
      live
    );
    expect(partialDiff.verifiedStandards?.allClaimedVerified).toBe(true);
    expect(partialDiff.verifiedStandards?.verifiedStandards).toEqual(['Fungible Tokens']);

    // Malformed amount string in MsgTransferTokens must NOT throw
    expect(() =>
      analyzeSimulationDiff({
        messages: [
          {
            typeUrl: '/tokenization.MsgTransferTokens',
            value: {
              collectionId: '55',
              transfers: [{ from: live.creator, toAddresses: [live.creator], balances: [{ amount: 'not-a-bigint' }] }]
            }
          }
        ]
      })
    ).not.toThrow();
  });

  it('populates real balanceDeltas, escrowDeltas, auditCollection stillMutableRisks, and canonical verifyStandardsCompliance in analyzeSimulationDiff', () => {
    const mutable = compileSpec({
      kind: 'fungible',
      creator: ALICE_ETH,
      name: 'Mutable Test Coin',
      minting: { maxSupply: '1000' },
      transferPolicy: { mode: 'free' },
      mutability: 'manager_controlled'
    });
    expect(mutable.ok).toBe(true);
    if (!mutable.ok) return;

    const creatorAddr = String(mutable.compiled.collection.creator);
    const escrowAddr = 'bb1escrow000000000000000000000000000000000';
    const rawSimResponse = {
      gas_info: { gas_used: '142000' },
      result: {
        events: [
          {
            type: 'transfer',
            attributes: [
              { key: 'sender', value: creatorAddr },
              { key: 'recipient', value: escrowAddr },
              { key: 'amount', value: '5000ubadge' }
            ]
          }
        ]
      }
    };

    const diff = analyzeSimulationDiff(
      mutable.compiled.transaction,
      { mintEscrowAddress: escrowAddr },
      rawSimResponse
    );
    expect(diff.gasUsed).toBe(142000);
    expect(diff.balanceDeltas).toEqual(
      expect.arrayContaining([
        { address: creatorAddr, asset: 'ubadge', delta: '-5000', direction: 'out' },
        { address: escrowAddr, asset: 'ubadge', delta: '+5000', direction: 'in' }
      ])
    );
    expect(diff.escrowDeltas).toEqual([{ address: escrowAddr, asset: 'ubadge', delta: '+5000', direction: 'in' }]);
    // auditCollection finds real critical/warning risks on manager_controlled collections
    expect(diff.stillMutableRisks.length).toBeGreaterThan(0);
    expect(diff.stillMutableRisks.some((r) => r.severity === 'critical')).toBe(true);
    expect(diff.verifiedStandards?.allClaimedVerified).toBe(true);
    expect(diff.verifiedStandards?.verifiedStandards).toEqual(['Fungible Tokens']);
  });
});
