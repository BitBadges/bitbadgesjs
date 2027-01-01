/**
 * Subscription presets (v1 + v2):
 * - `subscription.faucet`: canonical single-denom Mint faucet (supports per-tier tokenId & mustPrioritize for multi-currency).
 * - `subscription.trial`: dedicated Trial Token ID with perToAddressMaxNumTransfers: "1" (free or nominal paid trial).
 * - `subscription.coupon`: promotional discount gated by merkleChallenges or dynamicStoreChallenges + perToAddressMaxNumTransfers: "1".
 * - `subscription.addon`: dedicated Add-on Token ID gated by MustOwnTokens on an active base tier.
 */

import { z } from 'zod';
import type { Preset, RenderedApproval } from './types.js';

const MAX_UINT64 = '18446744073709551615';
const MAX_UINT128 = '340282366920938463463374607431768211455';
const FOREVER = [{ start: '1', end: MAX_UINT64 }];

export const SUBSCRIPTION_DURATIONS = {
  daily: '86400000',
  monthly: '2592000000',
  annual: '31536000000'
} as const;

const FaucetParams = z.object({
  paymentRecipient: z.string().describe('bb1... address that receives subscription payments.'),
  paymentDenom: z.string().describe('ICS20 denom users pay in (e.g. ibc/... hash or native denom like "ubadge", "uatom").'),
  paymentAmount: z.string().describe('Payment amount per period in BASE units of the denom (e.g. "5000000000" for 5 ATOM at 6 decimals).'),
  durationMs: z.string().describe('Subscription period in ms. Common: "86400000" (daily), "2592000000" (monthly, 30d), "31536000000" (annual, 365d).'),
  tokenId: z.string().optional().describe('Tier token ID (defaults to "1").'),
  approvalId: z.string().optional().describe('Approval ID (defaults to "subscription-mint").'),
  mustPrioritize: z.boolean().optional().describe('Set true when emitting parallel multi-currency Mint approvals for the same tier.')
});
type FaucetParams = z.infer<typeof FaucetParams>;

function renderFaucet(p: FaucetParams): RenderedApproval {
  const tokenId = p.tokenId ?? '1';
  const tokenRange = [{ start: tokenId, end: tokenId }];
  return {
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: 'All',
    transferTimes: FOREVER,
    tokenIds: tokenRange,
    ownershipTimes: FOREVER,
    approvalId: p.approvalId ?? 'subscription-mint',
    uri: '',
    customData: '',
    version: '0',
    approvalCriteria: {
      overridesFromOutgoingApprovals: true,
      ...(p.mustPrioritize ? { mustPrioritize: true } : {}),
      coinTransfers: [
        {
          to: p.paymentRecipient,
          coins: [{ amount: p.paymentAmount, denom: p.paymentDenom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        }
      ],
      predeterminedBalances: {
        manualBalances: [],
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: tokenRange, ownershipTimes: FOREVER }],
          incrementTokenIdsBy: '0',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: p.durationMs,
          allowOverrideTimestamp: true,
          recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
          allowOverrideWithAnyValidToken: false
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false,
          challengeTrackerId: ''
        }
      },
      merkleChallenges: []
    }
  };
}

const TrialParams = z.object({
  tokenId: z.string().describe('Dedicated Trial Token ID (must be separate from all paid tier token IDs).'),
  durationMs: z.string().describe('Trial duration in ms (e.g. "604800000" for 7 days).'),
  paymentRecipient: z.string().optional().describe('Optional bb1... address if charging a nominal trial fee.'),
  paymentDenom: z.string().optional().describe('Optional coin denom if charging a nominal trial fee.'),
  paymentAmount: z.string().optional().describe('Optional nominal trial fee in base units (omit or "0" for free trial).'),
  approvalId: z.string().optional().describe('Approval ID (defaults to "subscription-trial-<tokenId>").')
});
type TrialParams = z.infer<typeof TrialParams>;

function renderTrial(p: TrialParams): RenderedApproval {
  const tokenRange = [{ start: p.tokenId, end: p.tokenId }];
  const approvalId = p.approvalId ?? `subscription-trial-${p.tokenId}`;
  const hasFee = p.paymentAmount && p.paymentAmount !== '0' && p.paymentDenom && p.paymentRecipient;
  return {
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: 'All',
    transferTimes: FOREVER,
    tokenIds: tokenRange,
    ownershipTimes: FOREVER,
    approvalId,
    uri: '',
    customData: '',
    version: '0',
    approvalCriteria: {
      overridesFromOutgoingApprovals: true,
      overridesToIncomingApprovals: false,
      mustPrioritize: true,
      coinTransfers: hasFee
        ? [
            {
              to: p.paymentRecipient!,
              coins: [{ amount: p.paymentAmount!, denom: p.paymentDenom! }],
              overrideFromWithApproverAddress: false,
              overrideToWithInitiator: false
            }
          ]
        : [],
      predeterminedBalances: {
        manualBalances: [],
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: tokenRange, ownershipTimes: FOREVER }],
          incrementTokenIdsBy: '0',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: p.durationMs,
          allowOverrideTimestamp: true,
          recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
          allowOverrideWithAnyValidToken: false
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false,
          challengeTrackerId: ''
        }
      },
      maxNumTransfers: {
        overallMaxNumTransfers: '0',
        perFromAddressMaxNumTransfers: '0',
        perToAddressMaxNumTransfers: '1',
        perInitiatedByAddressMaxNumTransfers: '0',
        amountTrackerId: approvalId,
        resetTimeIntervals: { startTime: '0', intervalLength: '0' }
      },
      merkleChallenges: []
    }
  };
}

const CouponParams = z.object({
  couponId: z.string().describe('Unique coupon identifier.'),
  tierTokenId: z.string().describe('Target paid tier token ID this coupon mints.'),
  durationMs: z.string().describe('Subscription period in ms.'),
  paymentRecipient: z.string().optional().describe('Optional bb1... payout address (required when paymentAmount > 0).'),
  paymentDenom: z.string().optional().describe('Optional coin denom (required when paymentAmount > 0).'),
  paymentAmount: z.string().optional().describe('Discounted amount in base units (omit or "0" for 100% off).'),
  merkleRoot: z.string().optional().describe('Merkle root hex string for static coupon allowlist (merkleChallenges).'),
  dynamicStoreId: z.string().optional().describe('Dynamic store ID for dynamic coupon eligibility (dynamicStoreChallenges).'),
  maxRedemptions: z.string().optional().describe('Optional total redemption cap across all users ("0" = unlimited).')
});
type CouponParams = z.infer<typeof CouponParams>;

function renderCoupon(p: CouponParams): RenderedApproval {
  const tokenRange = [{ start: p.tierTokenId, end: p.tierTokenId }];
  const approvalId = `subscription-coupon-${p.couponId}`;
  const hasFee = p.paymentAmount && p.paymentAmount !== '0' && p.paymentDenom && p.paymentRecipient;
  return {
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: 'All',
    transferTimes: FOREVER,
    tokenIds: tokenRange,
    ownershipTimes: FOREVER,
    approvalId,
    uri: '',
    customData: '',
    version: '0',
    approvalCriteria: {
      overridesFromOutgoingApprovals: true,
      overridesToIncomingApprovals: false,
      mustPrioritize: true,
      coinTransfers: hasFee
        ? [
            {
              to: p.paymentRecipient!,
              coins: [{ amount: p.paymentAmount!, denom: p.paymentDenom! }],
              overrideFromWithApproverAddress: false,
              overrideToWithInitiator: false
            }
          ]
        : [],
      predeterminedBalances: {
        manualBalances: [],
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: tokenRange, ownershipTimes: FOREVER }],
          incrementTokenIdsBy: '0',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: p.durationMs,
          allowOverrideTimestamp: true,
          recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
          allowOverrideWithAnyValidToken: false
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false,
          challengeTrackerId: ''
        }
      },
      maxNumTransfers: {
        overallMaxNumTransfers: p.maxRedemptions ?? '0',
        perFromAddressMaxNumTransfers: '0',
        perToAddressMaxNumTransfers: '1',
        perInitiatedByAddressMaxNumTransfers: '0',
        amountTrackerId: approvalId,
        resetTimeIntervals: { startTime: '0', intervalLength: '0' }
      },
      merkleChallenges: p.merkleRoot
        ? [
            {
              root: p.merkleRoot,
              expectedProofLength: '0',
              useCreatorAddressAsLeaf: false,
              maxUsesPerLeaf: '1',
              uri: '',
              customData: '',
              challengeTrackerId: approvalId
            }
          ]
        : [],
      ...(p.dynamicStoreId
        ? { dynamicStoreChallenges: [{ storeId: p.dynamicStoreId, ownershipCheckParty: 'recipient' }] }
        : {})
    }
  };
}

const AddOnParams = z.object({
  tokenId: z.string().describe('Dedicated Add-on Token ID (separate from base tiers and trial).'),
  requiredBaseTierTokenIds: z.array(z.string()).min(1).describe('Base tier token IDs gated by MustOwnTokens.'),
  paymentRecipient: z.string().describe('bb1... payout address.'),
  paymentDenom: z.string().describe('Canonical coin denom.'),
  paymentAmount: z.string().describe('Add-on price per period in base units.'),
  durationMs: z.string().describe('Add-on duration in ms.'),
  approvalId: z.string().optional().describe('Approval ID (defaults to "subscription-addon-<tokenId>").')
});
type AddOnParams = z.infer<typeof AddOnParams>;

function renderAddOn(p: AddOnParams): RenderedApproval {
  const tokenRange = [{ start: p.tokenId, end: p.tokenId }];
  const approvalId = p.approvalId ?? `subscription-addon-${p.tokenId}`;
  return {
    fromListId: 'Mint',
    toListId: 'All',
    initiatedByListId: 'All',
    transferTimes: FOREVER,
    tokenIds: tokenRange,
    ownershipTimes: FOREVER,
    approvalId,
    uri: '',
    customData: '',
    version: '0',
    approvalCriteria: {
      overridesFromOutgoingApprovals: true,
      overridesToIncomingApprovals: false,
      mustPrioritize: true,
      coinTransfers: [
        {
          to: p.paymentRecipient,
          coins: [{ amount: p.paymentAmount, denom: p.paymentDenom }],
          overrideFromWithApproverAddress: false,
          overrideToWithInitiator: false
        }
      ],
      mustOwnTokens: [
        {
          collectionId: '0',
          tokenIds: p.requiredBaseTierTokenIds.map((tid) => ({ start: tid, end: tid })),
          amountRange: { start: '1', end: MAX_UINT128 },
          ownershipTimes: FOREVER,
          overrideWithCurrentTime: true,
          mustSatisfyForAllAssets: false,
          ownershipCheckParty: 'recipient'
        }
      ],
      predeterminedBalances: {
        manualBalances: [],
        incrementedBalances: {
          startBalances: [{ amount: '1', tokenIds: tokenRange, ownershipTimes: FOREVER }],
          incrementTokenIdsBy: '0',
          incrementOwnershipTimesBy: '0',
          durationFromTimestamp: p.durationMs,
          allowOverrideTimestamp: true,
          recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
          allowOverrideWithAnyValidToken: false
        },
        orderCalculationMethod: {
          useOverallNumTransfers: true,
          usePerToAddressNumTransfers: false,
          usePerFromAddressNumTransfers: false,
          usePerInitiatedByAddressNumTransfers: false,
          useMerkleChallengeLeafIndex: false,
          challengeTrackerId: ''
        }
      },
      merkleChallenges: []
    }
  };
}

export const SUBSCRIPTION_PRESETS: Preset<any>[] = [
  {
    presetId: 'subscription.faucet',
    skillId: 'subscription',
    name: 'Subscription — periodic faucet',
    description:
      'Canonical subscription faucet: user pays once, gets a token with a time-bounded ownershipTime window. durationFromTimestamp + allowOverrideTimestamp wire the chain to mint a fresh window each time. Supports per-tier tokenId and mustPrioritize: true for parallel multi-currency approvals.',
    paramsSchema: FaucetParams,
    render: renderFaucet
  },
  {
    presetId: 'subscription.trial',
    skillId: 'subscription',
    name: 'Subscription — dedicated trial pass',
    description:
      'Dedicated Trial Token ID (separate from paid tiers) with perToAddressMaxNumTransfers: 1. Supports free (price 0) or nominal paid trials.',
    paramsSchema: TrialParams,
    render: renderTrial
  },
  {
    presetId: 'subscription.coupon',
    skillId: 'subscription',
    name: 'Subscription — promotional coupon',
    description:
      'Discounted or free subscription mint gated by merkleChallenges or dynamicStoreChallenges with perToAddressMaxNumTransfers: 1.',
    paramsSchema: CouponParams,
    render: renderCoupon
  },
  {
    presetId: 'subscription.addon',
    skillId: 'subscription',
    name: 'Subscription — MustOwnTokens add-on',
    description:
      'Dedicated Add-on Token ID gated by MustOwnTokens (overrideWithCurrentTime: true) on an active base subscription tier.',
    paramsSchema: AddOnParams,
    render: renderAddOn
  }
];
