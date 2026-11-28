import {
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  verifyStandardsDeterministic,
  analyzeSimulationDiff,
  DAY_MS,
  SOLANA_MAX_MEMO_BYTES
} from './index.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

describe('BitBadgesSpec v1 TS parity with Rust bb-spec & bb-standards', () => {
  it('compiles subscription spec with all required invariants and verifies cleanly', () => {
    const res = compileSpec({
      version: 1,
      kind: 'subscription',
      creator: ALICE_ETH,
      name: 'AI Pro Pass',
      minting: {
        durationMs: 30 * DAY_MS,
        price: { amount: '5000000', denom: 'uusdc' }
      },
      transferPolicy: { mode: 'non_transferable' },
      mutability: 'frozen'
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect((res.compiled.collection.invariants as any).noCustomOwnershipTimes).toBe(false);
    expect((res.compiled.collection.defaultBalances as any).autoApproveAllIncomingTransfers).toBe(true);
    const verified = verifyStandardsDeterministic(res.compiled.collection);
    expect(verified.allClaimedVerified).toBe(true);
    expect(verified.verifiedStandards).toEqual(['Subscriptions', 'Non-Transferable']);

    const diff = analyzeSimulationDiff(res.compiled.transaction);
    expect(diff.approvalsAdded[0].approvalId).toBe('subscription-mint');
    expect(diff.permissionsFrozen).toContain('canUpdateCollectionApprovals');
  });

  it('rejects frozen mutations in diffCompileSpec, gates experimental Solana off by default, and enforces Solana memo overflow when enabled', () => {
    const solDisabled = compileSpec({
      ledger: 'solana',
      kind: 'credit',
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
        kind: 'credit',
        creator: '11111111111111111111111111111111',
        name: 'Credits',
        minting: { memo: 'x'.repeat(SOLANA_MAX_MEMO_BYTES + 1) }
      },
      { experimentalSolana: true }
    );
    expect(sol.ok).toBe(false);
    if (!sol.ok) expect(sol.diagnostics.some((d) => d.code === 'ERR_SOLANA_MEMO_TOO_LONG')).toBe(true);

    const base = compileSpec({
      kind: 'subscription',
      creator: ALICE_ETH,
      name: 'Sub',
      minting: { durationMs: 30 * DAY_MS, price: { amount: '100', denom: 'uusdc' } },
      transferPolicy: { mode: 'non_transferable' },
      mutability: 'frozen'
    });
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const dec = decompileCollection(base.compiled.collection);
    expect(dec.spec.kind).toBe('subscription');
    const live = { ...base.compiled.collection, collectionId: '42' };
    const edited = { ...dec.spec, minting: { ...dec.spec.minting, price: { amount: '999', denom: 'uusdc' } } };
    const diffRes = diffCompileSpec(live, edited);
    expect(diffRes.ok).toBe(false);
    if (!diffRes.ok) expect(diffRes.diagnostics.some((d) => d.code === 'ERR_PERMISSION_FROZEN')).toBe(true);
  });

  it('catches spoofed Non-Transferable / Subscription standards tags', () => {
    const report = verifyStandardsDeterministic({
      standards: ['Non-Transferable', 'Subscriptions'],
      invariants: { noCustomOwnershipTimes: true },
      collectionPermissions: {},
      collectionApprovals: [{ approvalId: 'free', fromListId: '!Mint', toListId: 'All' }]
    });
    expect(report.allClaimedVerified).toBe(false);
    expect(report.failedStandards).toHaveLength(2);
  });
});
