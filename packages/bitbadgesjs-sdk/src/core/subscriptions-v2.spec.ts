/**
 * Subscriptions v2 (Zero Chain Changes) comprehensive test suite:
 * - Heterogeneous multi-tier plans + multi-currency parallel Mint approvals (`mustPrioritize: true`)
 * - Dedicated Trial Token IDs (`perToAddressMaxNumTransfers: "1"`)
 * - Coupons (`merkleChallenges` / `dynamicStoreChallenges`)
 * - Add-ons (`MustOwnTokens` gated on active base tier)
 * - Granular approval lifecycle helpers (`MsgDeleteIncomingApproval`, `[MsgDeleteIncomingApproval, MsgSetIncomingApproval]`)
 * - Gifting (`--recipient`) & B2B 2-leg `Mint -> Org -> Employee` team seat pool
 * - `verifySubscriptionAccess({ collectionId, address, minTier?, atTimeMs? })`
 * - `verifyStandards` + `doesCollectionFollowSubscriptionProtocol` v1 + v2 conformance
 * - Subscription builder presets (`subscription.faucet`, `subscription.trial`, `subscription.coupon`, `subscription.addon`)
 */

import { buildSubscription } from './builders/subscription.js';
import {
  buildCancelSubscriptionMsg,
  buildEnableRenewalMsg,
  buildScheduledPlanChangeMsgs,
  buildSubscriptionGiftClaimMsg,
  buildTeamSeatMintAndAssignMsgs,
  buildTeamSeatReassignMsg,
  doesCollectionFollowSubscriptionProtocol,
  isSubscriptionAddOnApproval,
  isSubscriptionCouponApproval,
  isSubscriptionFaucetApproval,
  isSubscriptionTrialApproval,
  userRecurringApproval,
  verifySubscriptionAccess
} from './subscriptions.js';
import { normalizeForReview } from './review-normalize.js';
import { verifyStandardsCompliance } from '../api-indexer/verify-standards.js';
import { SUBSCRIPTION_PRESETS } from '../builder/presets/subscription.js';
import { subscriptionsCommand } from '../cli/commands/subscriptions.js';
import * as indexer from '../cli/utils/indexer-options.js';
import * as deployOptions from '../cli/utils/deploy-options.js';
import { UintRangeArray } from './uintRanges.js';
import { convertToBitBadgesAddress } from '../address-converter/converter.js';

jest.mock('../cli/utils/indexer-options.js', () => ({
  ...jest.requireActual('../cli/utils/indexer-options.js'),
  callIndexer: jest.fn(),
  emitIndexerResult: jest.fn(),
  emitIndexerError: jest.fn()
}));

jest.mock('../cli/utils/deploy-options.js', () => ({
  ...jest.requireActual('../cli/utils/deploy-options.js'),
  runEmitOrDeploy: jest.fn(async (msg: any, opts: any, ctx: any) => {
    const actual = jest.requireActual('../cli/utils/deploy-options.js');
    if (!actual.isDeployRequested(opts)) {
      ctx.emit(msg);
    }
  })
}));

const CREATOR = convertToBitBadgesAddress('0x1111111111111111111111111111111111111111');
const BENEFICIARY = convertToBitBadgesAddress('0x2222222222222222222222222222222222222222');
const EMP_A = convertToBitBadgesAddress('0x3333333333333333333333333333333333333333');
const EMP_B = convertToBitBadgesAddress('0x4444444444444444444444444444444444444444');
const META = { name: 'Pro SaaS', description: 'Multi-tier SaaS pass', image: 'https://example.com/saas.png' };
const MONTH_MS = 2_592_000_000;
const YEAR_MS = 31_536_000_000;
const WEEK_MS = 604_800_000;

describe('Subscriptions v2 — buildSubscription & verifyStandards', () => {
  it('builds heterogeneous multi-tier plans with multi-currency parallel Mint approvals, trial, coupons, add-ons, and seatPool', () => {
    const msg = buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [
        {
          name: 'Starter Monthly',
          price: 10,
          denom: 'USDC',
          intervalMs: MONTH_MS,
          tokenId: 1,
          acceptedCurrencies: [{ price: 25, denom: 'BADGE' }],
          metadata: { name: 'Starter', description: 'Starter plan', image: 'https://example.com/starter.png' }
        },
        {
          name: 'Pro Annual',
          price: 100,
          denom: 'USDC',
          intervalMs: YEAR_MS,
          tokenId: 2,
          acceptedCurrencies: [{ price: 250, denom: 'BADGE' }],
          metadata: { name: 'Pro', description: 'Pro plan', image: 'https://example.com/pro.png' }
        }
      ],
      trial: {
        durationMs: WEEK_MS,
        tokenId: 3,
        metadata: { name: '7-Day Free Trial', description: 'Try before subscribing', image: 'https://example.com/trial.png' }
      },
      coupons: [
        {
          id: 'launch50',
          tierTokenId: 2,
          price: 50,
          denom: 'USDC',
          merkleRoot: '0x' + 'ab'.repeat(32),
          maxRedemptions: 100
        },
        {
          id: 'vip-store',
          tierTokenId: 1,
          price: 0,
          dynamicStoreId: '42'
        }
      ],
      addOns: [
        {
          name: 'Priority Support',
          tokenId: 4,
          price: 5,
          denom: 'USDC',
          intervalMs: MONTH_MS,
          requiredBaseTierTokenIds: [1, 2],
          acceptedCurrencies: [{ price: 12, denom: 'BADGE' }]
        }
      ],
      seatPool: { orgAddress: CREATOR }
    });

    const val = msg.value;
    expect(val.standards).toEqual(['Subscriptions']);
    expect(val.validTokenIds).toEqual([{ start: '1', end: '4' }]);

    // Verify parallel multi-currency approvals have mustPrioritize: true
    const tier1Approvals = val.collectionApprovals.filter(
      (a: any) => a.fromListId === 'Mint' && a.approvalId.startsWith('subscription-tier-1')
    );
    expect(tier1Approvals).toHaveLength(2);
    for (const a of tier1Approvals) {
      expect(a.approvalCriteria.mustPrioritize).toBe(true);
    }

    // Verify dedicated trial approval
    const trialApproval = val.collectionApprovals.find((a: any) => a.approvalId === 'subscription-trial-3');
    expect(trialApproval).toBeDefined();
    expect(trialApproval.approvalCriteria.maxNumTransfers.perToAddressMaxNumTransfers).toBe('1');
    expect(trialApproval.approvalCriteria.coinTransfers).toEqual([]);

    // Verify coupons
    const merkleCoupon = val.collectionApprovals.find((a: any) => a.approvalId === 'subscription-coupon-launch50');
    expect(merkleCoupon.approvalCriteria.merkleChallenges).toHaveLength(1);
    expect(merkleCoupon.approvalCriteria.maxNumTransfers.perToAddressMaxNumTransfers).toBe('1');
    const storeCoupon = val.collectionApprovals.find((a: any) => a.approvalId === 'subscription-coupon-vip-store');
    expect(storeCoupon.approvalCriteria.dynamicStoreChallenges).toEqual([
      { storeId: '42', ownershipCheckParty: 'recipient' }
    ]);

    // Verify MustOwnTokens-gated add-on approvals (multi-currency)
    const addOnApprovals = val.collectionApprovals.filter((a: any) => a.approvalId.startsWith('subscription-addon-4'));
    expect(addOnApprovals).toHaveLength(2);
    for (const a of addOnApprovals) {
      expect(a.approvalCriteria.mustPrioritize).toBe(true);
      expect(a.approvalCriteria.mustOwnTokens[0]).toMatchObject({
        collectionId: '0',
        tokenIds: [{ start: '1', end: '2' }],
        overrideWithCurrentTime: true,
        ownershipCheckParty: 'recipient'
      });
    }

    // Verify B2B team seat pool approval
    const seatApproval = val.collectionApprovals.find((a: any) => a.approvalId === 'team-seat-assignment');
    expect(seatApproval).toBeDefined();
    expect(seatApproval.fromListId).toBe('!Mint');
    expect(seatApproval.initiatedByListId).toBe(CREATOR);

    // Passes SDK protocol predicate + verifyStandards with zero violations!
    const normalized = normalizeForReview(msg);
    expect(doesCollectionFollowSubscriptionProtocol(normalized)).toBe(true);
    const verification = verifyStandardsCompliance(msg);
    expect(verification.valid).toBe(true);
    expect(verification.violations).toEqual([]);

    // Classifiers recognize each approval kind
    const typedApprovals = normalized.collectionApprovals;
    expect(typedApprovals.filter(isSubscriptionTrialApproval)).toHaveLength(1);
    expect(typedApprovals.filter(isSubscriptionCouponApproval)).toHaveLength(2);
    expect(typedApprovals.filter(isSubscriptionAddOnApproval)).toHaveLength(2);
    expect(typedApprovals.filter(isSubscriptionFaucetApproval)).toHaveLength(6); // 4 base tier faucets + 2 add-on faucets
  });

  it('rejects a trial tokenId that collides with a paid tier tokenId', () => {
    expect(() =>
      buildSubscription({
        interval: 'monthly',
        recipient: CREATOR,
        ...META,
        plans: [{ name: 'Pro', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 }],
        trial: { durationMs: WEEK_MS, tokenId: 1 }
      })
    ).toThrow(/dedicated Trial Token ID/i);
  });

  it('rejects a coupon with neither merkleRoot nor dynamicStoreId', () => {
    expect(() =>
      buildSubscription({
        interval: 'monthly',
        recipient: CREATOR,
        ...META,
        plans: [{ name: 'Pro', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 }],
        coupons: [{ id: 'bad', tierTokenId: 1, price: 5, denom: 'USDC' }]
      })
    ).toThrow(/merkleRoot|dynamicStoreId/i);
  });

  it('verifyStandards rejects parallel multi-currency Mint approvals missing mustPrioritize: true', () => {
    const msg = buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [
        {
          name: 'Pro',
          price: 10,
          denom: 'USDC',
          intervalMs: MONTH_MS,
          tokenId: 1,
          acceptedCurrencies: [{ price: 25, denom: 'BADGE' }]
        }
      ]
    });
    // Strip mustPrioritize from one parallel approval
    msg.value.collectionApprovals[0].approvalCriteria.mustPrioritize = false;
    const verification = verifyStandardsCompliance(msg);
    expect(verification.valid).toBe(false);
    expect(verification.violations.some((v) => v.message.includes('mustPrioritize: true'))).toBe(true);
    expect(doesCollectionFollowSubscriptionProtocol(normalizeForReview(msg))).toBe(false);
  });

  it('rejects rogue Mint approvals (unclassifiable or overridesToIncomingApprovals: true) in both verifyStandards and doesCollectionFollowSubscriptionProtocol', () => {
    const baseMsg = buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [{ name: 'Pro', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 }]
    });

    // 1. Rogue Mint approval with arbitrary free mint (no predeterminedBalances)
    const withRogue = JSON.parse(JSON.stringify(baseMsg));
    withRogue.value.collectionApprovals.push({
      fromListId: 'Mint',
      toListId: 'All',
      initiatedByListId: 'All',
      approvalId: 'rogue-free-mint',
      transferTimes: [{ start: '1', end: '18446744073709551615' }],
      tokenIds: [{ start: '1', end: '1' }],
      ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
      version: '0',
      approvalCriteria: {
        overridesFromOutgoingApprovals: true,
        overridesToIncomingApprovals: false
      }
    });
    expect(doesCollectionFollowSubscriptionProtocol(normalizeForReview(withRogue))).toBe(false);
    const vRogue = verifyStandardsCompliance(withRogue);
    expect(vRogue.valid).toBe(false);
    expect(vRogue.violations.some((v) => v.message.includes('rogue-free-mint'))).toBe(true);

    // 2. Mint approval with overridesToIncomingApprovals: true
    const withOverride = JSON.parse(JSON.stringify(baseMsg));
    withOverride.value.collectionApprovals[0].approvalCriteria.overridesToIncomingApprovals = true;
    expect(doesCollectionFollowSubscriptionProtocol(normalizeForReview(withOverride))).toBe(false);
    const vOverride = verifyStandardsCompliance(withOverride);
    expect(vOverride.valid).toBe(false);
    expect(vOverride.violations.some((v) => v.field.includes('overridesToIncomingApprovals'))).toBe(true);
  });

  it('rejects duplicate denoms per tokenId in both verifyStandards and doesCollectionFollowSubscriptionProtocol', () => {
    const msg = buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [
        {
          name: 'Pro',
          price: 10,
          denom: 'USDC',
          intervalMs: MONTH_MS,
          tokenId: 1,
          acceptedCurrencies: [{ price: 25, denom: 'BADGE' }]
        }
      ]
    });
    // Mutate second parallel faucet to duplicate the first faucet's denom
    const primaryDenom = msg.value.collectionApprovals[0].approvalCriteria.coinTransfers[0].coins[0].denom;
    msg.value.collectionApprovals[1].approvalCriteria.coinTransfers[0].coins[0].denom = primaryDenom;
    expect(doesCollectionFollowSubscriptionProtocol(normalizeForReview(msg))).toBe(false);
    const verification = verifyStandardsCompliance(msg);
    expect(verification.valid).toBe(false);
    expect(verification.violations.some((v) => v.message.includes('Duplicate subscription faucet denom'))).toBe(true);
  });

  it('rejects collections with 0 paid base tiers (trial-only or addon-only) and trial/addon tokenId collisions', () => {
    const full = buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [{ name: 'Pro', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 }],
      trial: { durationMs: WEEK_MS, tokenId: 2 },
      addOns: [{ name: 'Support', tokenId: 3, price: 5, denom: 'USDC', intervalMs: MONTH_MS, requiredBaseTierTokenIds: [1] }]
    });

    // 1. Trial-only / addon-only (remove base tier faucet)
    const noBase = JSON.parse(JSON.stringify(full));
    noBase.value.collectionApprovals = noBase.value.collectionApprovals.filter(
      (a: any) => a.approvalId !== 'subscription-tier-1'
    );
    noBase.value.validTokenIds = [{ start: '2', end: '3' }];
    expect(doesCollectionFollowSubscriptionProtocol(normalizeForReview(noBase))).toBe(false);
    expect(verifyStandardsCompliance(noBase).valid).toBe(false);

    // 2. Trial tokenId colliding with add-on tokenId
    const trialHitsAddon = JSON.parse(JSON.stringify(full));
    const trialAppr = trialHitsAddon.value.collectionApprovals.find((a: any) => a.approvalId === 'subscription-trial-2');
    trialAppr.tokenIds = [{ start: '3', end: '3' }];
    trialAppr.approvalCriteria.predeterminedBalances.incrementedBalances.startBalances[0].tokenIds = [
      { start: '3', end: '3' }
    ];
    trialHitsAddon.value.validTokenIds = [
      { start: '1', end: '1' },
      { start: '3', end: '3' }
    ];
    expect(doesCollectionFollowSubscriptionProtocol(normalizeForReview(trialHitsAddon))).toBe(false);
    expect(verifyStandardsCompliance(trialHitsAddon).valid).toBe(false);

    // 3. isSubscriptionAddOnApproval requires collectionId === '0', ownershipCheckParty === 'recipient', overrideWithCurrentTime === true
    const colNorm = normalizeForReview(full);
    const addonNorm = colNorm.collectionApprovals.find((a: any) => a.approvalId === 'subscription-addon-3')!;
    expect(isSubscriptionAddOnApproval(addonNorm)).toBe(true);
    const wrongCol = JSON.parse(JSON.stringify(full));
    wrongCol.value.collectionApprovals.find((a: any) => a.approvalId === 'subscription-addon-3').approvalCriteria.mustOwnTokens[0].collectionId = '99';
    expect(
      isSubscriptionAddOnApproval(
        normalizeForReview(wrongCol).collectionApprovals.find((a: any) => a.approvalId === 'subscription-addon-3')!
      )
    ).toBe(false);
    const wrongParty = JSON.parse(JSON.stringify(full));
    wrongParty.value.collectionApprovals.find((a: any) => a.approvalId === 'subscription-addon-3').approvalCriteria.mustOwnTokens[0].ownershipCheckParty = 'initiator';
    expect(
      isSubscriptionAddOnApproval(
        normalizeForReview(wrongParty).collectionApprovals.find((a: any) => a.approvalId === 'subscription-addon-3')!
      )
    ).toBe(false);
  });

  it('enforces contiguous 1..=N token IDs in buildSubscription', () => {
    expect(() =>
      buildSubscription({
        interval: 'monthly',
        recipient: CREATOR,
        ...META,
        plans: [{ name: 'Pro', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 }],
        trial: { durationMs: WEEK_MS, tokenId: 5 }
      })
    ).toThrow(/contiguous 1\.\.=2/i);
  });

  it('rejects buildTeamSeatMintAndAssignMsgs mixing distinct creator and orgAddress unless allowSeparateSigners is set, and honors seatApprovalVersion', () => {
    const v2Msg = buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [{ name: 'Pro', price: 30, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 }],
      seatPool: { orgAddress: BENEFICIARY }
    });
    const faucet = normalizeForReview(v2Msg).collectionApprovals[0];

    expect(() =>
      buildTeamSeatMintAndAssignMsgs({
        creator: CREATOR,
        collectionId: '42',
        faucetApproval: faucet,
        orgAddress: BENEFICIARY,
        employeeAddresses: [EMP_A],
        seatTransferApprovalId: 'team-seat-assignment'
      })
    ).toThrow(/single-signer/i);

    const separate = buildTeamSeatMintAndAssignMsgs({
      creator: CREATOR,
      collectionId: '42',
      faucetApproval: faucet,
      orgAddress: BENEFICIARY,
      employeeAddresses: [EMP_A],
      seatTransferApprovalId: 'team-seat-assignment',
      seatApprovalVersion: 3,
      allowSeparateSigners: true
    });
    expect(separate.requiresSeparateSigners).toBe(true);
    expect(separate.messages).toEqual([]);
    expect(separate.signerLegs).toHaveLength(2);
    expect(separate.signerLegs[0].signer).toBe(CREATOR);
    expect(separate.signerLegs[1].signer).toBe(BENEFICIARY);
    expect((separate.orgToEmployees!.value.transfers as any[])[0].prioritizedApprovals[0].version).toBe('3');
  });
});

describe('Subscriptions v2 — Granular lifecycle helpers, Gifting & B2B team seats', () => {
  const v2Msg = buildSubscription({
    interval: 'monthly',
    recipient: CREATOR,
    ...META,
    plans: [
      { name: 'Starter', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 },
      { name: 'Pro', price: 30, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 2 }
    ],
    seatPool: { orgAddress: CREATOR }
  });
  const col = normalizeForReview(v2Msg);
  const starterFaucet = col.collectionApprovals[0];
  const proFaucet = col.collectionApprovals[1];

  it('buildCancelSubscriptionMsg emits granular 1-tx MsgDeleteIncomingApproval', () => {
    const msg = buildCancelSubscriptionMsg({
      creator: CREATOR,
      collectionId: '42',
      approvalId: 'renew-starter-1'
    });
    expect(msg).toEqual({
      typeUrl: '/tokenization.MsgDeleteIncomingApproval',
      value: {
        creator: CREATOR,
        collectionId: '42',
        approvalId: 'renew-starter-1'
      }
    });
  });

  it('buildScheduledPlanChangeMsgs emits atomic [MsgDeleteIncomingApproval, MsgSetIncomingApproval]', () => {
    const effectiveAt = 1_800_000_000_000n;
    const [delMsg, setMsg] = buildScheduledPlanChangeMsgs({
      creator: CREATOR,
      collectionId: '42',
      currentApprovalId: 'renew-starter-1',
      targetFaucetApproval: proFaucet,
      effectiveAtMs: effectiveAt,
      newApprovalId: 'renew-pro-2'
    });

    expect(delMsg.typeUrl).toBe('/tokenization.MsgDeleteIncomingApproval');
    expect(delMsg.value.approvalId).toBe('renew-starter-1');

    expect(setMsg.typeUrl).toBe('/tokenization.MsgSetIncomingApproval');
    const approval = setMsg.value.approval as any;
    expect(approval.approvalId).toBe('renew-pro-2');
    expect(approval.tokenIds).toEqual([{ start: '2', end: '2' }]);
    expect(approval.approvalCriteria.predeterminedBalances.incrementedBalances.recurringOwnershipTimes.startTime).toBe(
      effectiveAt.toString()
    );
  });

  it('buildSubscriptionGiftClaimMsg bills creator and mints directly to beneficiary', () => {
    const msg = buildSubscriptionGiftClaimMsg({
      creator: CREATOR,
      collectionId: '42',
      faucetApproval: proFaucet,
      recipient: BENEFICIARY
    });
    expect(msg.typeUrl).toBe('/tokenization.MsgTransferTokens');
    expect(msg.value.creator).toBe(CREATOR);
    const transfer = (msg.value.transfers as any[])[0];
    expect(transfer.from).toBe('Mint');
    expect(transfer.toAddresses).toEqual([BENEFICIARY]);
  });

  it('buildTeamSeatMintAndAssignMsgs builds 2-leg Mint -> Org -> Employee batch', () => {
    const startMs = 1_750_000_000_000n;
    const built = buildTeamSeatMintAndAssignMsgs({
      creator: CREATOR,
      collectionId: '42',
      faucetApproval: proFaucet,
      orgAddress: CREATOR,
      employeeAddresses: [EMP_A, EMP_B],
      seatCount: 3,
      startTimeMs: startMs,
      seatTransferApprovalId: 'team-seat-assignment'
    });

    expect(built.messages).toHaveLength(2);
    expect((built.mintToOrg.value.transfers as any[])).toHaveLength(3);
    expect((built.mintToOrg.value.transfers as any[])[0].toAddresses).toEqual([CREATOR]);
    const assignTransfer = (built.orgToEmployees!.value.transfers as any[])[0];
    expect(assignTransfer.from).toBe(CREATOR);
    expect(assignTransfer.toAddresses).toEqual([EMP_A, EMP_B]);
    expect(assignTransfer.balances[0].ownershipTimes).toEqual([
      { start: startMs.toString(), end: (startMs + BigInt(MONTH_MS) - 1n).toString() }
    ]);

    const reassign = buildTeamSeatReassignMsg({
      creator: CREATOR,
      collectionId: '42',
      fromAddress: EMP_A,
      toAddress: BENEFICIARY,
      tokenId: 2,
      ownershipTimes: [built.ownershipWindow],
      seatTransferApprovalId: 'team-seat-assignment'
    });
    expect(reassign.typeUrl).toBe('/tokenization.MsgTransferTokens');
    expect((reassign.value.transfers as any[])[0].from).toBe(EMP_A);
    expect((reassign.value.transfers as any[])[0].toAddresses).toEqual([BENEFICIARY]);
  });
});

describe('Subscriptions v2 — verifySubscriptionAccess', () => {
  const v2Collection = normalizeForReview(
    buildSubscription({
      interval: 'monthly',
      recipient: CREATOR,
      ...META,
      plans: [
        { name: 'Starter', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 },
        { name: 'Pro', price: 30, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 2 }
      ],
      trial: { durationMs: WEEK_MS, tokenId: 3 },
      addOns: [{ name: 'Analytics', tokenId: 4, price: 5, denom: 'USDC', intervalMs: MONTH_MS }]
    })
  );

  it('returns active paid tier, multi-seat count, activeAddOns, and periodEnd', async () => {
    const res = await verifySubscriptionAccess({
      collectionId: '99',
      address: CREATOR,
      minTier: 2,
      atTimeMs: 5000,
      collection: v2Collection,
      balances: [
        { amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1000', end: '9000' }] },
        { amount: '5', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '1000', end: '8000' }] },
        { amount: '1', tokenIds: [{ start: '4', end: '4' }], ownershipTimes: [{ start: '2000', end: '7000' }] }
      ]
    });
    expect(res).toEqual({
      active: true,
      tierId: '2',
      seats: 5,
      activeAddOns: ['4'],
      periodEnd: '8000',
      isTrial: false
    });
  });

  it('identifies active Trial Token ID and enforces minTier rejection for trials', async () => {
    const trialBalances = [
      { amount: '1', tokenIds: [{ start: '3', end: '3' }], ownershipTimes: [{ start: '1000', end: '6000' }] }
    ];
    const withoutMin = await verifySubscriptionAccess({
      collectionId: '99',
      address: CREATOR,
      atTimeMs: 5000,
      collection: v2Collection,
      balances: trialBalances
    });
    expect(withoutMin).toEqual({
      active: true,
      tierId: '3',
      seats: 1,
      activeAddOns: [],
      periodEnd: '6000',
      isTrial: true
    });

    const withPaidMin = await verifySubscriptionAccess({
      collectionId: '99',
      address: CREATOR,
      minTier: 1,
      atTimeMs: 5000,
      collection: v2Collection,
      balances: trialBalances
    });
    expect(withPaidMin.active).toBe(false);
    expect(withPaidMin.isTrial).toBe(true);
  });

  it('returns inactive when ownership window has expired', async () => {
    const res = await verifySubscriptionAccess({
      collectionId: '99',
      address: CREATOR,
      atTimeMs: 99_999,
      collection: v2Collection,
      balances: [
        { amount: '1', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: '1000', end: '5000' }] }
      ]
    });
    expect(res).toEqual({
      active: false,
      tierId: null,
      seats: 0,
      activeAddOns: [],
      periodEnd: null,
      isTrial: false
    });
  });
});

describe('Subscriptions v2 — CLI verbs & presets', () => {
  afterEach(() => jest.clearAllMocks());

  it('exposes subscription.faucet, subscription.trial, subscription.coupon, and subscription.addon presets', () => {
    const ids = SUBSCRIPTION_PRESETS.map((p) => p.presetId);
    expect(ids).toEqual(['subscription.faucet', 'subscription.trial', 'subscription.coupon', 'subscription.addon']);
    const trial = SUBSCRIPTION_PRESETS.find((p) => p.presetId === 'subscription.trial')!.render({
      tokenId: '3',
      durationMs: String(WEEK_MS)
    });
    expect(trial.approvalCriteria.maxNumTransfers.perToAddressMaxNumTransfers).toBe('1');
    const addon = SUBSCRIPTION_PRESETS.find((p) => p.presetId === 'subscription.addon')!.render({
      tokenId: '4',
      requiredBaseTierTokenIds: ['1', '2'],
      paymentRecipient: CREATOR,
      paymentDenom: 'ubadge',
      paymentAmount: '1000000',
      durationMs: String(MONTH_MS)
    });
    expect(addon.approvalCriteria.mustOwnTokens[0].overrideWithCurrentTime).toBe(true);
  });

  it('bb subscriptions cancel emits 1-tx MsgDeleteIncomingApproval; change-plan emits atomic [Delete, Set]; subscribe --recipient gifts', async () => {
    const col = normalizeForReview(
      buildSubscription({
        interval: 'monthly',
        recipient: CREATOR,
        ...META,
        plans: [
          { name: 'Starter', price: 10, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 1 },
          { name: 'Pro', price: 30, denom: 'USDC', intervalMs: MONTH_MS, tokenId: 2 }
        ],
        seatPool: { orgAddress: CREATOR }
      })
    );
    const starterFaucet = col.collectionApprovals[0];
    const existingConsent = userRecurringApproval({
      subscriptionApproval: starterFaucet,
      firstIntervalStartTime: 1000n,
      ubadgeTipAmount: 0n,
      transferTimes: UintRangeArray.FullRanges(),
      approvalId: 'existing-starter',
      tokenIds: starterFaucet.tokenIds,
      denom: starterFaucet.approvalCriteria.coinTransfers[0].coins[0].denom
    });

    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1000', end: '9000' }] }],
            incomingApprovals: [existingConsent]
          }
        : col
    );

    // 1. cancel -> MsgDeleteIncomingApproval
    await subscriptionsCommand.parseAsync(['cancel', '1', '--creator', CREATOR, '--tier', 'subscription-tier-1'], {
      from: 'user'
    });
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    expect((indexer.emitIndexerResult as jest.Mock).mock.calls[0][0]).toEqual({
      typeUrl: '/tokenization.MsgDeleteIncomingApproval',
      value: { creator: CREATOR, collectionId: '1', approvalId: 'existing-starter' }
    });

    // 2. change-plan -> atomic [MsgDeleteIncomingApproval, MsgSetIncomingApproval]
    jest.clearAllMocks();
    await subscriptionsCommand.parseAsync(
      ['change-plan', '1', '--creator', CREATOR, '--from-tier', 'subscription-tier-1', '--to-tier', 'subscription-tier-2'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const planChange = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(planChange.messages.map((m: any) => m.typeUrl)).toEqual([
      '/tokenization.MsgDeleteIncomingApproval',
      '/tokenization.MsgSetIncomingApproval'
    ]);

    // 3. subscribe --recipient -> gift MsgTransferTokens
    jest.clearAllMocks();
    await subscriptionsCommand.parseAsync(
      ['subscribe', '1', '--creator', CREATOR, '--recipient', BENEFICIARY, '--tier', 'subscription-tier-2'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const gift = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(gift.giftedTo).toBe(BENEFICIARY);
    expect(gift.messages).toHaveLength(1);
    expect(gift.messages[0].value.transfers[0].toAddresses).toEqual([BENEFICIARY]);

    // 4. team-seats -> 2-leg Mint -> Org -> Employee
    jest.clearAllMocks();
    await subscriptionsCommand.parseAsync(
      ['team-seats', '1', '--creator', CREATOR, '--employees', `${EMP_A},${EMP_B}`, '--tier', 'subscription-tier-2'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const teamSeats = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(teamSeats.messages).toHaveLength(2);
    expect(teamSeats.messages[0].value.transfers).toHaveLength(2);
    expect(teamSeats.messages[1].value.transfers[0].toAddresses).toEqual([EMP_A, EMP_B]);

    // 5. multi-msg enable-renewal and cancel route through runEmitOrDeploy / executeDeploy when --browser is set
    jest.clearAllMocks();
    const secondConsent = userRecurringApproval({
      subscriptionApproval: starterFaucet,
      firstIntervalStartTime: 2000n,
      ubadgeTipAmount: 0n,
      transferTimes: UintRangeArray.FullRanges(),
      approvalId: 'existing-starter-2',
      tokenIds: starterFaucet.tokenIds,
      denom: starterFaucet.approvalCriteria.coinTransfers[0].coins[0].denom
    });
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1000', end: '9000' }] }],
            incomingApprovals: [existingConsent, secondConsent]
          }
        : col
    );
    await subscriptionsCommand.parseAsync(
      ['enable-renewal', '1', '--creator', CREATOR, '--tier', 'subscription-tier-1', '--browser'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    expect(deployOptions.runEmitOrDeploy).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({ typeUrl: '/tokenization.MsgDeleteIncomingApproval' }),
          expect.objectContaining({ typeUrl: '/tokenization.MsgSetIncomingApproval' })
        ])
      }),
      expect.objectContaining({ browser: true }),
      expect.objectContaining({ expectedAddress: CREATOR })
    );

    jest.clearAllMocks();
    await subscriptionsCommand.parseAsync(
      ['cancel', '1', '--creator', CREATOR, '--tier', 'subscription-tier-1', '--browser'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    expect(deployOptions.runEmitOrDeploy).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({ typeUrl: '/tokenization.MsgDeleteIncomingApproval' })
        ])
      }),
      expect.objectContaining({ browser: true }),
      expect.objectContaining({ expectedAddress: CREATOR })
    );

    // 6. change-plan fetches user balances only ONCE (no redundant fetchIncomingApprovals call)
    jest.clearAllMocks();
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1000', end: '9000' }] }],
            incomingApprovals: [existingConsent]
          }
        : col
    );
    await subscriptionsCommand.parseAsync(
      ['change-plan', '1', '--creator', CREATOR, '--from-tier', 'subscription-tier-1', '--to-tier', 'subscription-tier-2'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const balanceCalls = (indexer.callIndexer as jest.Mock).mock.calls.filter((c) => String(c[1]).includes('/balance/'));
    expect(balanceCalls).toHaveLength(1);
  });
});
