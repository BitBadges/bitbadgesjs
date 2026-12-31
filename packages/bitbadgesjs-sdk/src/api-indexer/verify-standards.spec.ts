import { verifyStandardsCompliance } from './verify-standards.js';
import { generateAliasAddressForIBCBackedDenom } from '../core/aliases.js';
import { buildVault } from '../core/builders/vault.js';
import { buildCrowdfund } from '../core/builders/crowdfund.js';

const MAX_UINT64 = '18446744073709551615';
const FOREVER = [{ start: '1', end: MAX_UINT64 }];
const TOKEN_ONE = [{ start: '1', end: '1' }];
const VALID_CREATOR = 'bb10r39fueph9fq7a6lgswu4zdsg8t3gxlqvvvyvn';
const USDC_IBC = 'ibc/F082B65C88E4B6D5EF1DB243CDA1D331D002759E938A0F5CD3FFDC5D53B3E349';

function completeTracking(id: string, overrides: Record<string, unknown> = {}) {
  return {
    overallApprovalAmount: '0',
    perToAddressApprovalAmount: '0',
    perFromAddressApprovalAmount: '0',
    perInitiatedByAddressApprovalAmount: '0',
    amountTrackerId: id,
    resetTimeIntervals: { startTime: '0', intervalLength: '0' },
    ...overrides
  };
}

function completeMaxNumTransfers(id: string, overrides: Record<string, unknown> = {}) {
  return {
    overallMaxNumTransfers: '0',
    perToAddressMaxNumTransfers: '0',
    perFromAddressMaxNumTransfers: '0',
    perInitiatedByAddressMaxNumTransfers: '0',
    amountTrackerId: id,
    resetTimeIntervals: { startTime: '0', intervalLength: '0' },
    ...overrides
  };
}

function frozenApprovalPermissions() {
  return {
    canUpdateCollectionApprovals: [
      {
        fromListId: 'All',
        toListId: 'All',
        initiatedByListId: 'All',
        transferTimes: FOREVER,
        tokenIds: FOREVER,
        ownershipTimes: FOREVER,
        approvalId: 'All',
        permanentlyPermittedTimes: [],
        permanentlyForbiddenTimes: FOREVER
      }
    ]
  };
}

function baseTx(valueOverrides: Record<string, unknown>) {
  return {
    messages: [
      {
        typeUrl: '/tokenization.MsgUniversalUpdateCollection',
        value: {
          creator: VALID_CREATOR,
          collectionId: '0',
          standards: ['Agent Wallet'],
          validTokenIds: TOKEN_ONE,
          defaultBalances: {
            balances: [],
            outgoingApprovals: [],
            incomingApprovals: [],
            autoApproveAllIncomingTransfers: true,
            autoApproveSelfInitiatedOutgoingTransfers: true,
            autoApproveSelfInitiatedIncomingTransfers: true,
            userPermissions: {
              canUpdateOutgoingApprovals: [],
              canUpdateIncomingApprovals: [],
              canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
              canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
              canUpdateAutoApproveAllIncomingTransfers: []
            }
          },
          collectionMetadata: { uri: 'https://example.com/agent-wallet.json', customData: '' },
          tokenMetadata: [],
          collectionApprovals: [],
          invariants: {
            noForcefulPostMintTransfers: true
          },
          collectionPermissions: {},
          ...valueOverrides
        }
      }
    ]
  };
}

describe('verifyStandardsCompliance — Agent Wallet parity with bitbadgeschain verify_standards.go', () => {
  it('passes valid escrow-funded Agent Wallet with maxNumTransfers cap and noForcefulPostMintTransfers', () => {
    const tx = baseTx({
      collectionApprovals: [
        {
          approvalId: 'agent-escrow-spend',
          fromListId: 'Mint',
          toListId: 'AllWithoutMint',
          initiatedByListId: VALID_CREATOR,
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            overridesFromOutgoingApprovals: true,
            coinTransfers: [
              {
                to: VALID_CREATOR,
                coins: [{ denom: 'ubadge', amount: '500' }],
                overrideFromWithApproverAddress: true,
                overrideToWithInitiator: false
              }
            ],
            maxNumTransfers: completeMaxNumTransfers('agent-escrow-spend', {
              overallMaxNumTransfers: '10'
            })
          }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.standardsChecked).toContain('Agent Wallet');
    expect(result.violations).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('passes valid backed-path Agent Wallet with finite transferTimes and frozen canUpdateCollectionApprovals', () => {
    const backingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    const tx = baseTx({
      invariants: {
        noForcefulPostMintTransfers: false,
        cosmosCoinBackedPath: {
          address: backingAddr,
          conversion: {
            sideA: { denom: USDC_IBC, amount: '1' },
            sideB: [{ amount: '1', tokenIds: TOKEN_ONE, ownershipTimes: FOREVER }]
          }
        }
      },
      collectionPermissions: frozenApprovalPermissions(),
      collectionApprovals: [
        {
          approvalId: 'agent-backed-withdraw',
          fromListId: 'AllWithoutMint',
          toListId: backingAddr,
          initiatedByListId: VALID_CREATOR,
          transferTimes: [{ start: '1000', end: '2000' }],
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            allowBackedMinting: true,
            mustPrioritize: true
          }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.standardsChecked).toContain('Agent Wallet');
    expect(result.violations).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('passes pre-create backed-path Agent Wallet (omitted address derived from sideA.denom) with approvalAmounts cap', () => {
    const backingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    const tx = baseTx({
      standards: ['AgentWallet'],
      invariants: {
        noForcefulPostMintTransfers: true,
        cosmosCoinBackedPath: {
          conversion: {
            sideA: { denom: USDC_IBC, amount: '1' },
            sideB: [{ amount: '1', tokenIds: TOKEN_ONE, ownershipTimes: FOREVER }]
          }
        }
      },
      collectionApprovals: [
        {
          approvalId: 'agent-daily-withdraw',
          fromListId: 'AllWithoutMint',
          toListId: backingAddr,
          initiatedByListId: VALID_CREATOR,
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            allowBackedMinting: true,
            mustPrioritize: true,
            approvalAmounts: completeTracking('agent-daily-withdraw', {
              overallApprovalAmount: '1000000'
            })
          }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.standardsChecked).toContain('Agent Wallet');
    expect(result.violations).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('passes backed-path Agent Wallet bounded via autoDeletionOptions.afterOneUse', () => {
    const backingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    const tx = baseTx({
      invariants: {
        noForcefulPostMintTransfers: true,
        cosmosCoinBackedPath: {
          address: backingAddr,
          conversion: {
            sideA: { denom: USDC_IBC, amount: '1' },
            sideB: [{ amount: '1', tokenIds: TOKEN_ONE, ownershipTimes: FOREVER }]
          }
        }
      },
      collectionApprovals: [
        {
          approvalId: 'agent-one-shot-withdraw',
          fromListId: 'AllWithoutMint',
          toListId: backingAddr,
          initiatedByListId: VALID_CREATOR,
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            allowBackedMinting: true,
            mustPrioritize: true,
            autoDeletionOptions: { afterOneUse: true }
          }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.violations).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('rejects unbounded escrow spending approval (forever + no cap)', () => {
    const tx = baseTx({
      collectionApprovals: [
        {
          approvalId: 'agent-unbounded',
          fromListId: 'Mint',
          toListId: 'AllWithoutMint',
          initiatedByListId: VALID_CREATOR,
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            overridesFromOutgoingApprovals: true,
            coinTransfers: [
              {
                to: VALID_CREATOR,
                coins: [{ denom: 'ubadge', amount: '500' }],
                overrideFromWithApproverAddress: true,
                overrideToWithInitiator: false
              }
            ]
          }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.valid).toBe(false);
    expect(result.violations.some((v) => v.standard === 'Agent Wallet' && /bounded cap/i.test(v.message))).toBe(true);
  });

  it('rejects unbounded Vault-like backed approvals as Agent Wallet', () => {
    const backingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    const tx = baseTx({
      invariants: {
        noForcefulPostMintTransfers: true,
        cosmosCoinBackedPath: {
          address: backingAddr,
          conversion: {
            sideA: { denom: USDC_IBC, amount: '1' },
            sideB: [{ amount: '1', tokenIds: TOKEN_ONE, ownershipTimes: FOREVER }]
          }
        }
      },
      collectionApprovals: [
        {
          approvalId: 'vault-deposit',
          fromListId: backingAddr,
          toListId: `!${backingAddr}`,
          initiatedByListId: 'All',
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: { allowBackedMinting: true, mustPrioritize: true }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.valid).toBe(false);
    expect(result.violations.some((v) => v.standard === 'Agent Wallet' && /bounded cap/i.test(v.message))).toBe(true);
  });

  it('rejects missing funding source, missing spending approval, and unprotected terms', () => {
    const tx = baseTx({
      invariants: {
        noForcefulPostMintTransfers: false
      },
      collectionPermissions: {},
      collectionApprovals: [
        {
          approvalId: 'plain-mint',
          fromListId: 'Mint',
          toListId: 'AllWithoutMint',
          initiatedByListId: 'AllWithoutMint',
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: { overridesFromOutgoingApprovals: true }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.valid).toBe(false);
    const awViolations = result.violations.filter((v) => v.standard === 'Agent Wallet');
    expect(awViolations.some((v) => /cosmosCoinBackedPath|escrow-funded/i.test(v.message))).toBe(true);
    expect(awViolations.some((v) => /at least one active spending or backed approval/i.test(v.message))).toBe(true);
    expect(awViolations.some((v) => /noForcefulPostMintTransfers|permanently freeze/i.test(v.message))).toBe(true);
  });

  it('enforces first-match permission freeze semantics when noForcefulPostMintTransfers is false', () => {
    const backingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    const tx = baseTx({
      invariants: {
        noForcefulPostMintTransfers: false,
        cosmosCoinBackedPath: {
          address: backingAddr,
          conversion: {
            sideA: { denom: USDC_IBC, amount: '1' },
            sideB: [{ amount: '1', tokenIds: TOKEN_ONE, ownershipTimes: FOREVER }]
          }
        }
      },
      collectionPermissions: {
        canUpdateCollectionApprovals: [
          {
            // Earlier permissive rule punches a hole before the blanket forbid
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: 'All',
            transferTimes: FOREVER,
            tokenIds: FOREVER,
            ownershipTimes: FOREVER,
            approvalId: 'All',
            permanentlyPermittedTimes: [{ start: '1', end: '100' }],
            permanentlyForbiddenTimes: []
          },
          ...frozenApprovalPermissions().canUpdateCollectionApprovals
        ]
      },
      collectionApprovals: [
        {
          approvalId: 'agent-backed-withdraw',
          fromListId: 'AllWithoutMint',
          toListId: backingAddr,
          initiatedByListId: VALID_CREATOR,
          transferTimes: [{ start: '1000', end: '2000' }],
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: { allowBackedMinting: true, mustPrioritize: true }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.valid).toBe(false);
    expect(
      result.violations.some(
        (v) => v.standard === 'Agent Wallet' && /noForcefulPostMintTransfers|permanently freeze/i.test(v.message)
      )
    ).toBe(true);
  });

  it('ignores inactive approvals (fromListId: None) when checking spending approvals', () => {
    const tx = baseTx({
      collectionApprovals: [
        {
          approvalId: 'inactive-spend',
          fromListId: 'None',
          toListId: 'AllWithoutMint',
          initiatedByListId: VALID_CREATOR,
          transferTimes: FOREVER,
          tokenIds: TOKEN_ONE,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            coinTransfers: [
              {
                to: VALID_CREATOR,
                coins: [{ denom: 'ubadge', amount: '500' }],
                overrideFromWithApproverAddress: true,
                overrideToWithInitiator: false
              }
            ],
            maxNumTransfers: completeMaxNumTransfers('inactive-spend', {
              overallMaxNumTransfers: '5'
            })
          }
        }
      ]
    });

    const result = verifyStandardsCompliance(tx);
    expect(result.valid).toBe(false);
    const awViolations = result.violations.filter((v) => v.standard === 'Agent Wallet');
    expect(awViolations.some((v) => /cosmosCoinBackedPath|escrow-funded/i.test(v.message))).toBe(true);
    expect(awViolations.some((v) => /at least one active spending or backed approval/i.test(v.message))).toBe(true);
  });

  it('treats 0x... and bbvaloper1... fromListId in earlier permission rules as unresolved custom list IDs (chain ValidateAddress parity)', () => {
    const backingAddr = generateAliasAddressForIBCBackedDenom(USDC_IBC);
    // Mint is frozen first, then an earlier rule with a non-bb1 fromListId (`0x...` or `bbvaloper1...`)
    // permits updates before the post-mint blanket forbid. On chain (`ValidateAddress(part, true)`),
    // non-bb1 IDs are unresolved custom lists that may include Mint/post-mint, so they punch a hole
    // even if Mint was already frozen or post-mint isn't covered yet.
    const nonBb1Ids = [
      '0x1111111111111111111111111111111111111111',
      'bbvaloper1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5z5tpwx'
    ];
    for (const customLikeId of nonBb1Ids) {
      const tx = baseTx({
        invariants: {
          noForcefulPostMintTransfers: false,
          cosmosCoinBackedPath: {
            address: backingAddr,
            conversion: {
              sideA: { denom: USDC_IBC, amount: '1' },
              sideB: [{ amount: '1', tokenIds: TOKEN_ONE, ownershipTimes: FOREVER }]
            }
          }
        },
        collectionPermissions: {
          canUpdateCollectionApprovals: [
            {
              // First freeze post-mint approvals, leaving Mint still uncovered.
              fromListId: '!Mint',
              toListId: 'All',
              initiatedByListId: 'All',
              transferTimes: FOREVER,
              tokenIds: FOREVER,
              ownershipTimes: FOREVER,
              approvalId: 'All',
              permanentlyPermittedTimes: [],
              permanentlyForbiddenTimes: FOREVER
            },
            {
              // If `0x...` or `bbvaloper1...` were wrongly treated as a static post-mint address
              // (excluding Mint), this permissive rule would be skipped because postMintCovered
              // is already true. Matching on-chain ValidateAddress(part, true), it is unresolved
              // (may include Mint) and MUST punch a hole in the freeze!
              fromListId: customLikeId,
              toListId: 'All',
              initiatedByListId: 'All',
              transferTimes: FOREVER,
              tokenIds: FOREVER,
              ownershipTimes: FOREVER,
              approvalId: 'All',
              permanentlyPermittedTimes: [{ start: '1', end: '100' }],
              permanentlyForbiddenTimes: []
            },
            {
              fromListId: 'Mint',
              toListId: 'All',
              initiatedByListId: 'All',
              transferTimes: FOREVER,
              tokenIds: FOREVER,
              ownershipTimes: FOREVER,
              approvalId: 'All',
              permanentlyPermittedTimes: [],
              permanentlyForbiddenTimes: FOREVER
            }
          ]
        },
        collectionApprovals: [
          {
            approvalId: 'agent-backed-withdraw',
            fromListId: 'AllWithoutMint',
            toListId: backingAddr,
            initiatedByListId: VALID_CREATOR,
            transferTimes: [{ start: '1000', end: '2000' }],
            tokenIds: TOKEN_ONE,
            ownershipTimes: FOREVER,
            approvalCriteria: { allowBackedMinting: true, mustPrioritize: true }
          }
        ]
      });

      const result = verifyStandardsCompliance(tx);
      expect(result.valid).toBe(false);
      expect(
        result.violations.some(
          (v) => v.standard === 'Agent Wallet' && /noForcefulPostMintTransfers|permanently freeze/i.test(v.message)
        )
      ).toBe(true);
    }
  });
});

describe('verifyStandardsCompliance — Vault parity', () => {
  const META = { name: 'USDC Vault', description: 'Backed vault', image: 'ipfs://QmVaultImg' };

  it('passes pre-create buildVault output (with omitted cosmosCoinBackedPath.address) with zero violations', () => {
    const msg = buildVault({ backingCoin: 'USDC', ...META });
    expect(msg.value.invariants.cosmosCoinBackedPath.address).toBeUndefined();
    const res = verifyStandardsCompliance(msg);
    expect(res.standardsChecked).toContain('Vault');
    expect(res.violations).toEqual([]);
    expect(res.valid).toBe(true);
  });

  it('rejects archived vault, unfrozen archive/approval permissions, forceful transfers, unbacked mint, and missing deposit/withdrawal approvals', () => {
    const base = buildVault({ backingCoin: 'USDC', ...META });

    const archived = structuredClone(base);
    archived.value.isArchived = true;
    expect(verifyStandardsCompliance(archived).violations.some((v) => v.standard === 'Vault' && v.field === 'isArchived')).toBe(true);

    const unfrozenArchive = structuredClone(base);
    unfrozenArchive.value.collectionPermissions.canArchiveCollection = [];
    expect(
      verifyStandardsCompliance(unfrozenArchive).violations.some(
        (v) => v.standard === 'Vault' && v.field === 'collectionPermissions.canArchiveCollection'
      )
    ).toBe(true);

    const unfrozenApprovals = structuredClone(base);
    unfrozenApprovals.value.collectionPermissions.canUpdateCollectionApprovals = [];
    expect(
      verifyStandardsCompliance(unfrozenApprovals).violations.some(
        (v) => v.standard === 'Vault' && v.field === 'collectionPermissions.canUpdateCollectionApprovals'
      )
    ).toBe(true);

    const forceful = structuredClone(base);
    forceful.value.invariants.noForcefulPostMintTransfers = false;
    expect(
      verifyStandardsCompliance(forceful).violations.some(
        (v) => v.standard === 'Vault' && v.field === 'invariants.noForcefulPostMintTransfers'
      )
    ).toBe(true);

    const unbackedMint = structuredClone(base);
    unbackedMint.value.collectionApprovals.push({
      approvalId: 'unbacked-mint',
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: VALID_CREATOR,
      transferTimes: FOREVER,
      tokenIds: TOKEN_ONE,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: { overridesFromOutgoingApprovals: true }
    });
    expect(
      verifyStandardsCompliance(unbackedMint).violations.some((v) => v.standard === 'Vault' && /unbacked Mint/i.test(v.message))
    ).toBe(true);

    const missingDeposit = structuredClone(base);
    missingDeposit.value.collectionApprovals = missingDeposit.value.collectionApprovals.filter(
      (a: any) => a.approvalId !== 'vault-deposit'
    );
    expect(
      verifyStandardsCompliance(missingDeposit).violations.some((v) => v.standard === 'Vault' && /deposit approval/i.test(v.message))
    ).toBe(true);

    const missingWithdrawal = structuredClone(base);
    missingWithdrawal.value.collectionApprovals = missingWithdrawal.value.collectionApprovals.filter(
      (a: any) => !String(a.approvalId).startsWith('vault-withdraw-')
    );
    expect(
      verifyStandardsCompliance(missingWithdrawal).violations.some(
        (v) => v.standard === 'Vault' && /withdrawal approval/i.test(v.message)
      )
    ).toBe(true);
  });
});

describe('verifyStandardsCompliance — Crowdfund parity', () => {
  const META = { name: 'Demo Crowdfund', description: 'Crowdfund campaign', image: 'ipfs://QmCfImg' };

  it('passes buildCrowdfund output with zero violations', () => {
    const msg = buildCrowdfund({ goal: 100, denom: 'USDC', crowdfunder: VALID_CREATOR, ...META });
    const res = verifyStandardsCompliance(msg);
    expect(res.standardsChecked).toContain('Crowdfund');
    expect(res.violations).toEqual([]);
    expect(res.valid).toBe(true);
  });

  it('rejects archived crowdfund, unfrozen archive/approval permissions, refund outgoing overrides, and protocol mismatches', () => {
    const base = buildCrowdfund({ goal: 100, denom: 'USDC', crowdfunder: VALID_CREATOR, ...META });

    const archived = structuredClone(base);
    archived.value.isArchived = true;
    expect(verifyStandardsCompliance(archived).violations.some((v) => v.standard === 'Crowdfund' && v.field === 'isArchived')).toBe(true);

    const unfrozenArchive = structuredClone(base);
    unfrozenArchive.value.collectionPermissions.canArchiveCollection = [];
    expect(
      verifyStandardsCompliance(unfrozenArchive).violations.some(
        (v) => v.standard === 'Crowdfund' && v.field === 'collectionPermissions.canArchiveCollection'
      )
    ).toBe(true);

    const unfrozenApprovals = structuredClone(base);
    unfrozenApprovals.value.collectionPermissions.canUpdateCollectionApprovals = [];
    expect(
      verifyStandardsCompliance(unfrozenApprovals).violations.some(
        (v) => v.standard === 'Crowdfund' && v.field === 'collectionPermissions.canUpdateCollectionApprovals'
      )
    ).toBe(true);

    const refundWithOverride = structuredClone(base);
    const refund = refundWithOverride.value.collectionApprovals.find((a: any) => a.approvalId === 'refund');
    refund.approvalCriteria.overridesFromOutgoingApprovals = true;
    expect(
      verifyStandardsCompliance(refundWithOverride).violations.some(
        (v) => v.standard === 'Crowdfund' && /overridesFromOutgoingApprovals/i.test(v.field)
      )
    ).toBe(true);

    const mismatchedDenom = structuredClone(base);
    const success = mismatchedDenom.value.collectionApprovals.find((a: any) => a.approvalId === 'success');
    success.approvalCriteria.coinTransfers[0].coins[0].denom = 'ubadge';
    expect(
      verifyStandardsCompliance(mismatchedDenom).violations.some(
        (v) => v.standard === 'Crowdfund' && /Success denom must match deposit denom/i.test(v.message)
      )
    ).toBe(true);
  });

  it('enforces chain v37 escrow & liveness invariants (contribution escrow target, finite deadline, post-deadline burn-only release, active count, post-mint outgoing override)', () => {
    const base = buildCrowdfund({ goal: 100, denom: 'USDC', crowdfunder: VALID_CREATOR, ...META });

    // (a) Contribution approval redirecting coins to non-escrow target (or zero amount / override flags)
    const badTarget = structuredClone(base);
    const drBadTarget = badTarget.value.collectionApprovals.find((a: any) => a.approvalId === 'deposit-refund');
    drBadTarget.approvalCriteria.coinTransfers[0].to = VALID_CREATOR;
    expect(
      verifyStandardsCompliance(badTarget).violations.some(
        (v) => v.standard === 'Crowdfund' && /active contribution approval/i.test(v.message)
      )
    ).toBe(true);

    const zeroAmount = structuredClone(base);
    const drZero = zeroAmount.value.collectionApprovals.find((a: any) => a.approvalId === 'deposit-refund');
    drZero.approvalCriteria.coinTransfers[0].coins[0].amount = '0';
    expect(
      verifyStandardsCompliance(zeroAmount).violations.some(
        (v) => v.standard === 'Crowdfund' && /active contribution approval/i.test(v.message)
      )
    ).toBe(true);

    // (b) Infinite contribution window (transferTimes.end >= MAX_UINT64)
    const infiniteWindow = structuredClone(base);
    const drInf = infiniteWindow.value.collectionApprovals.find((a: any) => a.approvalId === 'deposit-refund');
    drInf.transferTimes = FOREVER;
    expect(
      verifyStandardsCompliance(infiniteWindow).violations.some(
        (v) => v.standard === 'Crowdfund' && /finite deadline/i.test(v.message)
      )
    ).toBe(true);

    // (c1) Escrow-funded approval targeting non-burn address
    const nonBurnEscrow = structuredClone(base);
    nonBurnEscrow.value.collectionApprovals.push({
      approvalId: 'extra-escrow-payout',
      fromListId: '!Mint',
      toListId: VALID_CREATOR,
      initiatedByListId: 'All',
      transferTimes: [{ start: String(BigInt(drInf.transferTimes[0].end) - 10n), end: MAX_UINT64 }],
      tokenIds: TOKEN_ONE,
      ownershipTimes: FOREVER,
      version: '0',
      approvalCriteria: {
        coinTransfers: [
          {
            to: '',
            coins: [{ amount: '1', denom: USDC_IBC }],
            overrideFromWithApproverAddress: true,
            overrideToWithInitiator: true
          }
        ]
      }
    });
    expect(
      verifyStandardsCompliance(nonBurnEscrow).violations.some(
        (v) => v.standard === 'Crowdfund' && /unspendable burn address strictly after the contribution deadline/i.test(v.message)
      )
    ).toBe(true);

    // (c2) Escrow-funded approval overlapping contribution deadline (start <= maxContributionEnd)
    const overlappingDeadline = structuredClone(base);
    const drOrig = overlappingDeadline.value.collectionApprovals.find((a: any) => a.approvalId === 'deposit-refund');
    const refundOverlap = overlappingDeadline.value.collectionApprovals.find((a: any) => a.approvalId === 'refund');
    refundOverlap.transferTimes = [{ start: drOrig.transferTimes[0].end, end: MAX_UINT64 }];
    expect(
      verifyStandardsCompliance(overlappingDeadline).violations.some(
        (v) => v.standard === 'Crowdfund' && /strictly after the contribution deadline/i.test(v.message)
      )
    ).toBe(true);

    // (c3) Escrow-funded Mint approval with non-concrete initiator ("All")
    const wildMintInitiator = structuredClone(base);
    const successWild = wildMintInitiator.value.collectionApprovals.find((a: any) => a.approvalId === 'success');
    successWild.initiatedByListId = 'All';
    expect(
      verifyStandardsCompliance(wildMintInitiator).violations.some(
        (v) => v.standard === 'Crowdfund' && /concrete initiator when minting/i.test(v.message)
      )
    ).toBe(true);

    // (d) Inactive approvals (fromListId: None) reduce activeCount below 4
    const inactiveApprovals = structuredClone(base);
    inactiveApprovals.value.collectionApprovals = inactiveApprovals.value.collectionApprovals.slice(0, 4);
    inactiveApprovals.value.collectionApprovals[3].fromListId = 'None';
    expect(
      verifyStandardsCompliance(inactiveApprovals).violations.some(
        (v) => v.standard === 'Crowdfund' && /at least 4 active approvals/i.test(v.message)
      )
    ).toBe(true);

    // Post-mint burn approval with overridesFromOutgoingApprovals: true (even without mustOwnTokens)
    const postMintBurnOverride = structuredClone(base);
    const burn = postMintBurnOverride.value.collectionApprovals.find((a: any) => a.approvalId === 'burn');
    burn.approvalCriteria = { overridesFromOutgoingApprovals: true };
    expect(
      verifyStandardsCompliance(postMintBurnOverride).violations.some(
        (v) => v.standard === 'Crowdfund' && /overridesFromOutgoingApprovals/i.test(v.field)
      )
    ).toBe(true);

    // Malformed validTokenIds / non-array collectionApprovals do not throw
    const malformed = baseTx({
      standards: ['Crowdfund'],
      validTokenIds: [null],
      collectionApprovals: null
    });
    expect(() => verifyStandardsCompliance(malformed)).not.toThrow();
    expect(verifyStandardsCompliance(malformed).valid).toBe(false);
  });
});
