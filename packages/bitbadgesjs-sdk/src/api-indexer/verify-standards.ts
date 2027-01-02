/**
 * Deterministic skill/standard verification.
 *
 * These validators run POST-BUILD with 0 AI tokens. They check only
 * 100% deterministic structural rules that are critical for:
 *   - Correct on-chain functionality
 *   - Frontend display/protocol support
 *   - SDK constructor compatibility
 *
 * The AI handles creative work (metadata, naming, amounts, addresses).
 * These validators ensure the structural skeleton is correct.
 */

import { CollectionDoc } from './docs-types/docs.js';
import { validateBountyCollection } from '../core/bounties.js';
import { validateCrowdfundCollection } from '../core/crowdfunds.js';
import { validatePaymentRequestCollection } from '../core/payment-requests.js';
import {
  doesCollectionFollowSubscriptionProtocol,
  isSubscriptionAddOnApproval,
  isSubscriptionCouponApproval,
  isSubscriptionFaucetApproval,
  isSubscriptionTrialApproval
} from '../core/subscriptions.js';
import { validatePaymentRequestV2Collection } from '../core/payment-requests-v2.js';
import { inspectSpendableCredit } from '../core/spendable-credits.js';
import { normalizeForReview } from '../core/review-normalize.js';
import { generateAliasAddressForIBCBackedDenom } from '../core/aliases.js';
import { isAddressValid } from '../address-converter/converter.js';
import { parseInlineCustomData } from './metadata/inlineCustomData.js';

/**
 * True if a metadata entity carries inline JSON in `customData` that
 * resolves to a valid Metadata via parseInlineCustomData. Used by the
 * placeholder-URI / missing-URI checks below to suppress warnings for
 * the inline-customData configuration (Phase 1 of metadata hosting).
 */
function hasInlineCustomData(m: any): boolean {
  if (!m || typeof m !== 'object') return false;
  return parseInlineCustomData(typeof m.customData === 'string' ? m.customData : '') !== null;
}

const MAX_UINT64 = 18446744073709551615n;
const FOREVER = [{ start: 1n, end: MAX_UINT64 }];
const BURN_ADDRESS = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';
const DEAD_BURN_ADDRESS = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqph4dk6m3uu';

// ============================================================
// Types
// ============================================================

export interface StandardViolation {
  standard: string;
  field: string;
  message: string;
  fix?: string; // Optional auto-fix description
}

export interface VerificationResult {
  valid: boolean;
  violations: StandardViolation[];
  standardsChecked: string[];
}

// ============================================================
// Helpers
// ============================================================

function isForever(times: any[]): boolean {
  if (!Array.isArray(times) || times.length !== 1) return false;
  return times[0]?.start === 1n && times[0]?.end === MAX_UINT64;
}

function isSingleToken(tokenIds: any[]): boolean {
  if (!Array.isArray(tokenIds) || tokenIds.length !== 1) return false;
  return tokenIds[0]?.start === 1n && tokenIds[0]?.end === 1n;
}

function getApprovals(value: any): any[] {
  return Array.isArray(value?.collectionApprovals) ? value.collectionApprovals : [];
}

function getStandards(value: any): string[] {
  return value?.standards || [];
}

function getInvariants(value: any): any {
  return value?.invariants || {};
}

function getMintApprovals(value: any): any[] {
  return getApprovals(value).filter((a: any) => a.fromListId === 'Mint');
}

/**
 * Build a CollectionDoc-like object from raw transaction value for SDK protocol checks.
 * Uses the SDK's own .convert(BigInt) to handle all type conversions safely.
 * Do NOT pre-convert with JSON.parse reviver — that causes "Cannot mix BigInt and other types"
 * when the CollectionDoc constructor does arithmetic before .convert() runs.
 */
function buildCollectionDocLike(value: any): any {
  try {
    // Deep clone without any type conversion — keep all values as strings/numbers/booleans
    const raw = JSON.parse(JSON.stringify(value));

    // The SDK expects iCollectionDoc shape — wrap the MsgUniversalUpdateCollection value
    // Let .convert(BigInt) handle all string→BigInt conversion uniformly
    return new CollectionDoc({
      ...raw,
      collectionId: raw.collectionId ?? '0',
      createdBy: raw.creator ?? '',
      createdBlock: '0',
      createdTimestamp: '0',
      updateHistory: [],
      mintEscrowAddress: '',
      cosmosCoinWrapperPaths: raw.cosmosCoinWrapperPathsToAdd ?? [],
      aliasPaths: raw.aliasPathsToAdd ?? [],
      invariants: raw.invariants ?? {},
      collectionMetadata: raw.collectionMetadata ?? { uri: '', customData: '' },
      tokenMetadata: raw.tokenMetadata ?? [],
      customData: raw.customData ?? '',
      isArchived: raw.isArchived ?? false,
      defaultBalances: raw.defaultBalances ?? {
        balances: [],
        outgoingApprovals: [],
        incomingApprovals: [],
        autoApproveAllIncomingTransfers: false,
        autoApproveSelfInitiatedOutgoingTransfers: false,
        autoApproveSelfInitiatedIncomingTransfers: false,
        userPermissions: {
          canUpdateOutgoingApprovals: [],
          canUpdateIncomingApprovals: [],
          canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
          canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
          canUpdateAutoApproveAllIncomingTransfers: []
        }
      },
      _docId: '',
      _id: ''
    }).convert(BigInt);
  } catch {
    return null;
  }
}

// ============================================================
// Per-Standard Validators
// ============================================================

function verifySmartToken(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Smart Token';
  const approvals = getApprovals(value);
  const invariants = getInvariants(value);

  // Must have cosmosCoinBackedPath or cosmosCoinWrapperPathsToAdd
  const hasCosmosCoinPath =
    invariants.cosmosCoinBackedPath ||
    (value.cosmosCoinWrapperPathsToAdd && value.cosmosCoinWrapperPathsToAdd.length > 0);
  if (!hasCosmosCoinPath) {
    violations.push({
      standard: std,
      field: 'invariants.cosmosCoinBackedPath',
      message: 'Smart tokens MUST have a cosmosCoinBackedPath or cosmosCoinWrapperPathsToAdd defining the IBC backing.',
      fix: 'Add cosmosCoinWrapperPathsToAdd with the IBC denom and conversion ratio.'
    });
  }

  // Must have at least a backing approval (allowBackedMinting: true)
  const backingApprovals = approvals.filter(
    (a: any) => a.approvalCriteria?.allowBackedMinting === true || a.approvalCriteria?.allowBackedMinting === 'true'
  );
  if (backingApprovals.length === 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Smart tokens MUST have at least one approval with allowBackedMinting: true (backing/deposit approval).'
    });
  }

  // Backing approvals must have mustPrioritize: true
  for (const ba of backingApprovals) {
    if (ba.approvalCriteria?.mustPrioritize !== true && ba.approvalCriteria?.mustPrioritize !== 'true') {
      violations.push({
        standard: std,
        field: `collectionApprovals[${ba.approvalId}].approvalCriteria.mustPrioritize`,
        message: `Backing approval "${ba.approvalId}" MUST have mustPrioritize: true. Without it, users can bypass the backing mechanism.`,
        fix: 'Set mustPrioritize: true on this approval.'
      });
    }
  }

  // Should NOT have fromListId: "Mint" approvals (smart tokens mint via IBC backing, not direct mint)
  const mintApprovals = getMintApprovals(value);
  if (mintApprovals.length > 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message:
        'Smart tokens should NOT have fromListId: "Mint" approvals. Tokens are created via IBC backing deposits, not traditional minting.'
    });
  }

  // Must have alias path. Tolerate both field names:
  //   - aliasPathsToAdd (MsgUniversalUpdateCollection create shape)
  //   - aliasPaths (frontend collection store shape)
  const aliasPaths = value.aliasPathsToAdd || value.aliasPaths || [];
  const hasAliasPath = aliasPaths.length > 0 || invariants.aliasPath;
  if (!hasAliasPath) {
    violations.push({
      standard: std,
      field: 'aliasPathsToAdd',
      message: 'Smart tokens MUST have an alias path configured for the IBC denom conversion.',
      fix: 'Add aliasPathsToAdd with the IBC denom and decimal configuration.'
    });
  }

  return violations;
}

function verifySubscription(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Subscription';

  // Must have at least one subscription faucet approval
  const mintApprovals = getMintApprovals(value);
  if (mintApprovals.length === 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Subscription collections MUST have at least one mint approval (fromListId: "Mint") acting as a subscription faucet.'
    });
    return violations; // Can't check further without approvals
  }

  const collectionLike = buildCollectionDocLike(value);
  const typedMintApprovals: any[] = collectionLike
    ? (collectionLike.collectionApprovals ?? []).filter((a: any) => a.fromListId === 'Mint')
    : [];
  const typedById = new Map<string, any>(typedMintApprovals.map((a: any) => [a.approvalId, a]));

  const hasDedicatedV2TokenIds = typedMintApprovals.some(
    (a: any) => isSubscriptionTrialApproval(a) || isSubscriptionAddOnApproval(a)
  );

  // validTokenIds must start at 1 (single range for v1, or sorted ranges starting at 1 when dedicated trial/add-on IDs are used)
  const vt = value.validTokenIds;
  const vtValid =
    Array.isArray(vt) &&
    vt.length >= 1 &&
    vt[0]?.start === 1n &&
    (hasDedicatedV2TokenIds || vt.length === 1);
  if (!vtValid) {
    violations.push({
      standard: std,
      field: 'validTokenIds',
      message: 'Subscription collections MUST have validTokenIds starting at 1 (e.g. [{ start: "1", end: "1" }] for single tier, or [{ start: "1", end: "3" }] for 3 tiers).',
      fix: 'Set validTokenIds to [{ "start": "1", "end": "<numTiers>" }].'
    });
  }

  // Track parallel Mint approvals, paid faucet denoms per tokenId, and trial/add-on/base token IDs
  const allMintApprovalsByTokenId = new Map<string, any[]>();
  const paidNonTrialDenomsByTokenId = new Map<string, Map<string, string>>();
  const trialTokenIds = new Set<string>();
  const paidBaseTokenIds = new Set<string>();
  const addOnTokenIds = new Set<string>();

  for (const approval of mintApprovals) {
    const ac = approval.approvalCriteria || {};
    const prefix = `collectionApprovals[${approval.approvalId}]`;
    const typed = typedById.get(approval.approvalId);
    const isTrial = typed ? isSubscriptionTrialApproval(typed) : false;
    const isCoupon = typed ? isSubscriptionCouponApproval(typed) : false;
    const isAddOn = typed ? isSubscriptionAddOnApproval(typed) : false;
    const isFaucet = typed ? isSubscriptionFaucetApproval(typed) : false;

    // Must NOT override recipient incoming approvals
    if (ac.overridesToIncomingApprovals === true || ac.overridesToIncomingApprovals === 'true') {
      violations.push({
        standard: std,
        field: `${prefix}.approvalCriteria.overridesToIncomingApprovals`,
        message: `Subscription Mint approval "${approval.approvalId}" MUST have overridesToIncomingApprovals: false.`,
        fix: 'Set overridesToIncomingApprovals: false.'
      });
    }

    // Fail closed if ANY Mint approval fails to classify as a valid subscription faucet, trial, or coupon
    if (!typed || (!isTrial && !isCoupon && !isFaucet)) {
      violations.push({
        standard: std,
        field: prefix,
        message: `Mint approval "${approval.approvalId}" is not a valid subscription faucet, trial, or coupon. Every Mint approval in a Subscriptions collection must conform to the subscription protocol.`
      });
    }

    const firstTokenId = approval.tokenIds?.[0]?.start != null ? String(approval.tokenIds[0].start) : null;
    if (firstTokenId !== null) {
      const allList = allMintApprovalsByTokenId.get(firstTokenId) ?? [];
      allList.push(approval);
      allMintApprovalsByTokenId.set(firstTokenId, allList);

      if (isTrial) {
        trialTokenIds.add(firstTokenId);
      } else if (isFaucet && !isCoupon) {
        if (isAddOn) {
          addOnTokenIds.add(firstTokenId);
        } else {
          paidBaseTokenIds.add(firstTokenId);
        }

        const ctList = Array.isArray(ac.coinTransfers) ? ac.coinTransfers : [];
        let denom: string | null = null;
        for (const coin of ctList) {
          for (const c of coin.coins ?? []) {
            if (c?.denom) {
              denom = String(c.denom);
              break;
            }
          }
          if (denom) break;
        }
        if (denom) {
          const denomMap = paidNonTrialDenomsByTokenId.get(firstTokenId) ?? new Map<string, string>();
          if (denomMap.has(denom)) {
            violations.push({
              standard: std,
              field: `${prefix}.approvalCriteria.coinTransfers`,
              message: `Duplicate subscription faucet denom "${denom}" for token ID ${firstTokenId} (conflicts with approval "${denomMap.get(denom)}"). Each parallel Mint faucet per token ID must use a distinct denom.`,
              fix: 'Remove the duplicate currency approval or assign a distinct denom.'
            });
          } else {
            denomMap.set(denom, approval.approvalId);
          }
          paidNonTrialDenomsByTokenId.set(firstTokenId, denomMap);
        }
      }
    }

    // Must have overridesFromOutgoingApprovals: true
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({
        standard: std,
        field: `${prefix}.approvalCriteria.overridesFromOutgoingApprovals`,
        message: `Mint approval "${approval.approvalId}" MUST have overridesFromOutgoingApprovals: true.`,
        fix: 'Set overridesFromOutgoingApprovals: true.'
      });
    }

    // Must have predeterminedBalances with incrementedBalances
    const pb = ac.predeterminedBalances;
    const ib = pb?.incrementedBalances;
    if (!ib) {
      violations.push({
        standard: std,
        field: `${prefix}.approvalCriteria.predeterminedBalances.incrementedBalances`,
        message: `Subscription approval "${approval.approvalId}" MUST use predeterminedBalances with incrementedBalances.`
      });
      continue;
    }

    // startBalances must be length 1 with amount 1
    if (!Array.isArray(ib.startBalances) || ib.startBalances.length !== 1) {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances.startBalances`,
        message: `Subscription approval "${approval.approvalId}" startBalances must have exactly 1 entry.`
      });
    } else if (ib.startBalances[0]?.amount !== 1n) {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances.startBalances[0].amount`,
        message: `Subscription approval "${approval.approvalId}" startBalances amount must be "1".`
      });
    }

    // durationFromTimestamp must be non-zero
    if (!ib.durationFromTimestamp || ib.durationFromTimestamp === 0n) {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances.durationFromTimestamp`,
        message: `Subscription approval "${approval.approvalId}" MUST have a non-zero durationFromTimestamp (subscription duration in ms). Common values: 2592000000 (30 days), 31536000000 (1 year).`,
        fix: 'Set durationFromTimestamp to the subscription period in milliseconds.'
      });
    }

    // allowOverrideTimestamp must be true (for renewal)
    if (ib.allowOverrideTimestamp !== true && ib.allowOverrideTimestamp !== 'true') {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances.allowOverrideTimestamp`,
        message: `Subscription approval "${approval.approvalId}" MUST have allowOverrideTimestamp: true to allow subscription renewal.`,
        fix: 'Set allowOverrideTimestamp: true.'
      });
    }

    // incrementTokenIdsBy and incrementOwnershipTimesBy should be 0
    if (ib.incrementTokenIdsBy && ib.incrementTokenIdsBy !== 0n) {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances.incrementTokenIdsBy`,
        message: `Subscription approval "${approval.approvalId}" incrementTokenIdsBy should be 0 (single token ID for subscriptions).`
      });
    }
    if (ib.incrementOwnershipTimesBy && ib.incrementOwnershipTimesBy !== 0n) {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances.incrementOwnershipTimesBy`,
        message: `Subscription approval "${approval.approvalId}" incrementOwnershipTimesBy should be 0.`
      });
    }

    // Mutual exclusivity: only ONE of durationFromTimestamp, incrementOwnershipTimesBy, recurringOwnershipTimes can be non-zero
    const rot = ib.recurringOwnershipTimes;
    const hasDuration = ib.durationFromTimestamp && ib.durationFromTimestamp !== 0n;
    const hasIncrement = ib.incrementOwnershipTimesBy && ib.incrementOwnershipTimesBy !== 0n;
    const hasRecurring =
      rot &&
      ((rot.startTime && rot.startTime !== 0n) ||
        (rot.intervalLength && rot.intervalLength !== 0n) ||
        (rot.chargePeriodLength && rot.chargePeriodLength !== 0n));
    const activeCount = [hasDuration, hasIncrement, hasRecurring].filter(Boolean).length;
    if (activeCount > 1) {
      violations.push({
        standard: std,
        field: `${prefix}.predeterminedBalances.incrementedBalances`,
        message: `Subscription approval "${approval.approvalId}" has multiple ownership-time methods set (durationFromTimestamp, incrementOwnershipTimesBy, recurringOwnershipTimes). The chain requires EXACTLY ONE. For subscriptions, use durationFromTimestamp and set recurringOwnershipTimes to all-zeros { startTime: "0", intervalLength: "0", chargePeriodLength: "0" }.`,
        fix: 'Keep durationFromTimestamp set to the subscription period. Set recurringOwnershipTimes to { startTime: "0", intervalLength: "0", chargePeriodLength: "0" } and incrementOwnershipTimesBy to "0".'
      });
    }

    // coinTransfers validation (single denom per approval; empty allowed for dedicated Trial or Coupon)
    const ct = ac.coinTransfers;
    if (Array.isArray(ct) && ct.length > 0) {
      const denoms = new Set<string>();
      for (const coin of ct) {
        if (coin.overrideFromWithApproverAddress === true || coin.overrideFromWithApproverAddress === 'true') {
          violations.push({
            standard: std,
            field: `${prefix}.approvalCriteria.coinTransfers.overrideFromWithApproverAddress`,
            message: `Subscription approval "${approval.approvalId}" coinTransfers MUST have overrideFromWithApproverAddress: false.`
          });
        }
        if (coin.overrideToWithInitiator === true || coin.overrideToWithInitiator === 'true') {
          violations.push({
            standard: std,
            field: `${prefix}.approvalCriteria.coinTransfers.overrideToWithInitiator`,
            message: `Subscription approval "${approval.approvalId}" coinTransfers MUST have overrideToWithInitiator: false.`
          });
        }
        for (const c of coin.coins ?? []) {
          if (c?.denom) denoms.add(c.denom);
        }
      }
      if (denoms.size > 1) {
        violations.push({
          standard: std,
          field: `${prefix}.approvalCriteria.coinTransfers`,
          message: `Subscription approval "${approval.approvalId}" mixes multiple denoms (${Array.from(denoms).join(', ')}). Use separate parallel single-denom Mint approvals with mustPrioritize: true for multi-currency support.`,
          fix: 'Split currencies into parallel single-denom Mint approvals with mustPrioritize: true.'
        });
      }
    }
  }

  // Require at least 1 paid base tier
  if (paidBaseTokenIds.size === 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Subscription collections MUST define at least one paid base tier faucet approval (not only trials, coupons, or add-ons).',
      fix: 'Add at least one paid subscription base tier faucet approval.'
    });
  }

  // ALL parallel Mint approvals targeting the same tokenId must set mustPrioritize: true
  for (const [tokenId, parallelApprovals] of allMintApprovalsByTokenId.entries()) {
    if (parallelApprovals.length > 1) {
      for (const appr of parallelApprovals) {
        const ac = appr.approvalCriteria || {};
        if (ac.mustPrioritize !== true && ac.mustPrioritize !== 'true') {
          violations.push({
            standard: std,
            field: `collectionApprovals[${appr.approvalId}].approvalCriteria.mustPrioritize`,
            message: `Parallel subscription Mint approval "${appr.approvalId}" for token ${tokenId} MUST set mustPrioritize: true.`,
            fix: 'Set mustPrioritize: true on all parallel Mint approvals sharing a token ID.'
          });
        }
      }
    }
  }

  // Dedicated Trial Token IDs must never collide with paid base tier OR add-on Token IDs
  for (const tid of trialTokenIds) {
    if (paidBaseTokenIds.has(tid) || addOnTokenIds.has(tid)) {
      violations.push({
        standard: std,
        field: 'collectionApprovals',
        message: `Trial token ID ${tid} collides with a paid subscription tier or add-on token ID. Use a dedicated Trial Token ID separate from paid tier and add-on IDs.`,
        fix: 'Assign the trial approval a distinct tokenId not used by any paid tier or add-on.'
      });
    }
  }

  // Final check: use SDK's canonical doesCollectionFollowSubscriptionProtocol
  // This is the same function the frontend/indexer uses to determine protocol compliance
  try {
    if (collectionLike && !doesCollectionFollowSubscriptionProtocol(collectionLike as any)) {
      violations.push({
        standard: std,
        field: 'collection',
        message:
          'Collection does not pass the SDK doesCollectionFollowSubscriptionProtocol() check. The frontend will not recognize this as a valid subscription collection. Review the subscription faucet approval structure.'
      });
    }
  } catch (e: any) {
    violations.push({
      standard: std,
      field: 'collection',
      message: `SDK subscription protocol check threw an error: ${e.message}. This likely means the approval structure is malformed.`
    });
  }

  return violations;
}

function verifyFungibleToken(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Fungible Token';

  // validTokenIds must be exactly 1 token
  if (!isSingleToken(value.validTokenIds)) {
    violations.push({
      standard: std,
      field: 'validTokenIds',
      message: 'Fungible token collections MUST have validTokenIds = [{ start: "1", end: "1" }]. All units share token ID 1.',
      fix: 'Set validTokenIds to [{ "start": "1", "end": "1" }].'
    });
  }

  // Mint approvals must have overridesFromOutgoingApprovals: true
  for (const approval of getMintApprovals(value)) {
    const ac = approval.approvalCriteria || {};
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({
        standard: std,
        field: `collectionApprovals[${approval.approvalId}].approvalCriteria.overridesFromOutgoingApprovals`,
        message: `Mint approval "${approval.approvalId}" MUST have overridesFromOutgoingApprovals: true.`,
        fix: 'Set overridesFromOutgoingApprovals: true.'
      });
    }
  }

  return violations;
}

function verifyNFTCollection(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'NFT Collection';
  const invariants = getInvariants(value);

  // maxSupplyPerId should be "1" for true NFTs
  if (!invariants.maxSupplyPerId || invariants.maxSupplyPerId !== 1n) {
    violations.push({
      standard: std,
      field: 'invariants.maxSupplyPerId',
      message:
        'NFT collections should have maxSupplyPerId: "1" to ensure each token ID is unique (true NFT). Current value: "' +
        (invariants.maxSupplyPerId || '0') +
        '".',
      fix: 'Set invariants.maxSupplyPerId to "1".'
    });
  }

  // Mint approvals must have overridesFromOutgoingApprovals: true
  for (const approval of getMintApprovals(value)) {
    const ac = approval.approvalCriteria || {};
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({
        standard: std,
        field: `collectionApprovals[${approval.approvalId}].approvalCriteria.overridesFromOutgoingApprovals`,
        message: `Mint approval "${approval.approvalId}" MUST have overridesFromOutgoingApprovals: true.`,
        fix: 'Set overridesFromOutgoingApprovals: true.'
      });
    }
  }

  return violations;
}

function verifyAddressList(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Address List';

  // validTokenIds must be exactly 1 token
  if (!isSingleToken(value.validTokenIds)) {
    violations.push({
      standard: std,
      field: 'validTokenIds',
      message: 'Address list collections MUST have validTokenIds = [{ start: "1", end: "1" }]. Membership = owning x1 of token ID 1.',
      fix: 'Set validTokenIds to [{ "start": "1", "end": "1" }].'
    });
  }

  const approvals = getApprovals(value);

  // Must have a manager-add approval (Mint → All)
  const addApprovals = approvals.filter((a: any) => a.fromListId === 'Mint' && a.toListId === 'All');
  if (addApprovals.length === 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Address list MUST have a manager-add approval (fromListId: "Mint", toListId: "All") for adding members.',
      fix: 'Add a mint approval with fromListId: "Mint", toListId: "All", initiatedByListId: manager address.'
    });
  }

  // Must have a manager-remove approval (All → burn address)
  const removeApprovals = approvals.filter((a: any) => a.toListId === BURN_ADDRESS);
  if (removeApprovals.length === 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: `Address list MUST have a manager-remove approval (toListId: "${BURN_ADDRESS}") for removing members.`,
      fix: `Add a burn approval with fromListId: "All", toListId: "${BURN_ADDRESS}", initiatedByListId: manager address.`
    });
  }

  // Mint approvals must have overridesFromOutgoingApprovals: true
  for (const approval of getMintApprovals(value)) {
    const ac = approval.approvalCriteria || {};
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({
        standard: std,
        field: `collectionApprovals[${approval.approvalId}].approvalCriteria.overridesFromOutgoingApprovals`,
        message: `Mint approval "${approval.approvalId}" MUST have overridesFromOutgoingApprovals: true.`,
        fix: 'Set overridesFromOutgoingApprovals: true.'
      });
    }
  }

  return violations;
}

function verifyCustom2FA(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Custom-2FA';
  const approvals = getApprovals(value);
  const invariants = getInvariants(value);

  // Must have at least one approval with autoDeletionOptions.allowPurgeIfExpired
  const has2FAApproval = approvals.some(
    (a: any) =>
      a.approvalCriteria?.autoDeletionOptions?.allowPurgeIfExpired === true ||
      a.approvalCriteria?.autoDeletionOptions?.allowPurgeIfExpired === 'true'
  );

  if (!has2FAApproval) {
    violations.push({
      standard: std,
      field: 'collectionApprovals.approvalCriteria.autoDeletionOptions',
      message:
        'Custom-2FA collections MUST have at least one approval with autoDeletionOptions.allowPurgeIfExpired: true so expired 2FA tokens can be cleaned up.'
    });
  }

  // Pool creation should be disabled for 2FA tokens
  if (invariants.disablePoolCreation !== true && invariants.disablePoolCreation !== 'true') {
    violations.push({
      standard: std,
      field: 'invariants.disablePoolCreation',
      message: 'Custom-2FA collections should have disablePoolCreation: true. 2FA tokens should not be tradable on DEX.',
      fix: 'Set invariants.disablePoolCreation to true.'
    });
  }

  return violations;
}

function verifyLiquidityPools(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Liquidity Pools';
  const invariants = getInvariants(value);

  // disablePoolCreation must be false or absent
  if (invariants.disablePoolCreation === true || invariants.disablePoolCreation === 'true') {
    violations.push({
      standard: std,
      field: 'invariants.disablePoolCreation',
      message: 'Liquidity pool collections MUST have disablePoolCreation: false (or omitted).',
      fix: 'Set invariants.disablePoolCreation to false or remove it.'
    });
  }

  // Must have alias path
  const hasAliasPath = (value.aliasPathsToAdd && value.aliasPathsToAdd.length > 0) || invariants.aliasPath;
  if (!hasAliasPath) {
    violations.push({
      standard: std,
      field: 'aliasPathsToAdd',
      message: 'Liquidity pool collections MUST have at least one alias path configured for DEX trading.'
    });
  }

  return violations;
}

function verifyCreditToken(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Credit Token';

  // Must be single token ID
  if (!isSingleToken(value.validTokenIds)) {
    violations.push({
      standard: std,
      field: 'validTokenIds',
      message: 'Credit token collections MUST have validTokenIds = [{ start: "1", end: "1" }].',
      fix: 'Set validTokenIds to [{ "start": "1", "end": "1" }].'
    });
  }

  // Should not have non-mint, non-wrapping transfer approvals (non-transferable)
  const approvals = getApprovals(value);
  const peerTransfers = approvals.filter(
    (a: any) =>
      a.fromListId !== 'Mint' && !a.approvalCriteria?.allowSpecialWrapping && !a.approvalCriteria?.allowBackedMinting
  );
  if (peerTransfers.length > 0) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message:
        'Credit tokens are typically non-transferable (increment-only). Found peer-to-peer transfer approvals. Remove them if credits should not be tradable between users.'
    });
  }

  return violations;
}

function verifyQuest(_value: any): StandardViolation[] {
  // Quest-specific checks moved to review-ux/skills.ts so they can ship
  // as soft warnings instead of critical standards violations. The user
  // can fund mint escrow post-creation by sending coins to the escrow
  // address, so "no escrow configured" is informational not blocking.
  return [];
}

function verifyTradableNFT(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Tradable NFT';
  const standards = getStandards(value);

  // Must have NFTs standard
  if (!standards.includes('NFTs')) {
    violations.push({
      standard: std,
      field: 'standards',
      message: 'Tradable NFT collections MUST include the "NFTs" standard alongside "NFTMarketplace".',
      fix: 'Add "NFTs" to the standards array.'
    });
  }

  // Must have NFTPricingDenom:* standard
  const hasPricingDenom = standards.some((s) => s.startsWith('NFTPricingDenom:'));
  if (!hasPricingDenom) {
    violations.push({
      standard: std,
      field: 'standards',
      message:
        'Tradable NFT collections MUST include an "NFTPricingDenom:{denom}" standard to set the pricing currency for the orderbook.',
      fix: 'Add "NFTPricingDenom:ubadge" (or desired denom) to the standards array.'
    });
  }

  return violations;
}

function verifyNonTransferable(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Non-Transferable';
  const approvals = getApprovals(value);

  // Should NOT have peer-to-peer transfer approvals (fromListId: "!Mint", toListId: "All" or similar)
  const peerTransfers = approvals.filter(
    (a: any) => a.fromListId !== 'Mint' && a.toListId !== BURN_ADDRESS && a.fromListId !== BURN_ADDRESS
  );

  // Only flag if the collection explicitly says non-transferable but has transfer approvals
  // This is just an info-level check since the standard name implies non-transferable
  // but the user might want controlled transfers (e.g., manager-only)
  if (peerTransfers.length > 0) {
    // Intentionally empty — kept for future use
  }

  return violations;
}

// ============================================================
// Common Mint Approval Checks (run for ALL standards with mint approvals)
// ============================================================

/**
 * True when the transaction targets an existing collection — i.e. it's
 * an update, not a create. Detected by a non-"0" collectionId (chain
 * convention for new collections). Used to skip structural checks on
 * CREATE-ONLY fields (defaultBalances, invariants) that the chain
 * ignores on MsgUpdateCollection and that the session layer already
 * blocks the AI from modifying on update builds.
 */
function isUpdateTransaction(value: any): boolean {
  const cid = value?.collectionId;
  if (cid == null) return false;
  const s = String(cid);
  return s !== '' && s !== '0';
}

function verifyCommonMintRules(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const mintApprovals = getMintApprovals(value);
  const defaultBalances = value.defaultBalances || {};

  // defaultBalances is a CREATION-ONLY field — the chain ignores it on
  // MsgUpdateCollection and the session layer blocks set_default_balances
  // on updates. For an update tx the on-chain collection already has its
  // defaultBalances set; we can't change it from this message anyway.
  // Checking the tx body here fires on every update that adds or touches
  // a Mint approval (see ses_1ps5eu91pxxa). Skip the auto-approve
  // incoming rule for updates; it remains enforced on create.
  const isUpdate = isUpdateTransaction(value);

  // If there are mint approvals, defaultBalances should have autoApproveAllIncomingTransfers
  if (mintApprovals.length > 0 && !isUpdate) {
    if (
      defaultBalances.autoApproveAllIncomingTransfers !== true &&
      defaultBalances.autoApproveAllIncomingTransfers !== 'true'
    ) {
      violations.push({
        standard: 'Common',
        field: 'defaultBalances.autoApproveAllIncomingTransfers',
        message:
          'Collections with token-creation (Mint) approvals MUST have defaultBalances.autoApproveAllIncomingTransfers: true. Without this, recipients cannot receive newly created tokens.',
        fix: 'Set defaultBalances.autoApproveAllIncomingTransfers: true.'
      });
    }
  }

  // Each mint approval must have overridesFromOutgoingApprovals: true
  for (const approval of mintApprovals) {
    const ac = approval.approvalCriteria || {};
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({
        standard: 'Common',
        field: `collectionApprovals[${approval.approvalId}].approvalCriteria.overridesFromOutgoingApprovals`,
        message: `Mint approval "${approval.approvalId}" MUST have overridesFromOutgoingApprovals: true. This is required for all Mint (fromListId: "Mint") approvals.`,
        fix: 'Set overridesFromOutgoingApprovals: true.'
      });
    }
  }

  // Mint approvals with predeterminedBalances must have exactly one
  // orderCalculationMethod — but ONLY when the predetermined balances
  // are actually being used. Per `approvalCriteriaUsesPredeterminedBalances`,
  // that means either `incrementedBalances.startBalances` OR
  // `manualBalances` is non-empty. The chain's `validate_basic.go` rule
  // is "when using predetermined balances, exactly one order calculation
  // can be set to true". An approval with both arrays empty (e.g.
  // custom-2fa, which enforces expiration via allowPurgeIfExpired) has
  // nothing to order, so the chain accepts all flags false.
  for (const approval of mintApprovals) {
    const ac = approval.approvalCriteria || {};
    const pb = ac.predeterminedBalances;
    const incStart = pb?.incrementedBalances?.startBalances;
    const manual = pb?.manualBalances;
    const usesPredetermined =
      (Array.isArray(incStart) && incStart.length > 0) ||
      (Array.isArray(manual) && manual.length > 0);
    if (pb?.orderCalculationMethod && usesPredetermined) {
      const ocm = pb.orderCalculationMethod;
      let trueCount = 0;
      if (ocm.useOverallNumTransfers === true || ocm.useOverallNumTransfers === 'true') trueCount++;
      if (ocm.usePerToAddressNumTransfers === true || ocm.usePerToAddressNumTransfers === 'true') trueCount++;
      if (ocm.usePerFromAddressNumTransfers === true || ocm.usePerFromAddressNumTransfers === 'true') trueCount++;
      if (ocm.usePerInitiatedByAddressNumTransfers === true || ocm.usePerInitiatedByAddressNumTransfers === 'true') trueCount++;
      if (ocm.useMerkleChallengeLeafIndex === true || ocm.useMerkleChallengeLeafIndex === 'true') trueCount++;

      if (trueCount === 0) {
        violations.push({
          standard: 'Common',
          field: `collectionApprovals[${approval.approvalId}].predeterminedBalances.orderCalculationMethod`,
          message: `Approval "${approval.approvalId}" uses predeterminedBalances (incrementedBalances.startBalances or manualBalances) but no orderCalculationMethod is set to true. Exactly one must be true.`,
          fix: 'Set useOverallNumTransfers: true (most common default).'
        });
      } else if (trueCount > 1) {
        violations.push({
          standard: 'Common',
          field: `collectionApprovals[${approval.approvalId}].predeterminedBalances.orderCalculationMethod`,
          message: `Approval "${approval.approvalId}" has ${trueCount} orderCalculationMethods set to true. Exactly one must be true.`
        });
      }
    }
  }

  return violations;
}

// ============================================================
// PaymentRequest Validator
// ============================================================

function verifyPaymentRequest(value: any): StandardViolation[] {
  return validatePaymentRequestCollection(value).errors.map((message) => ({
    standard: 'PaymentRequest',
    field: 'paymentRequest',
    message
  }));
}

// ============================================================
// Bounty Validator
// ============================================================

function verifyBounty(value: any): StandardViolation[] {
  return validateBountyCollection(value).errors.map((message) => ({
    standard: 'Bounty',
    field: 'bounty',
    message
  }));
}

// ============================================================
// Crowdfund Validator
// ============================================================

function verifyCrowdfund(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Crowdfund';
  const approvals = getApprovals(value);

  const protocolResult = validateCrowdfundCollection({
    ...value,
    collectionPermissions: value?.collectionPermissions ?? {},
    collectionApprovals: approvals
  });
  for (const message of protocolResult.errors) {
    violations.push({ standard: std, field: 'crowdfund', message });
  }

  let activeCount = 0;
  let hasContributionWithCoins = false;
  let hasFiniteContribution = false;
  let hasEscrowReleaseOrRefund = false;
  let hasNonConformingEscrowApproval = false;
  let maxContributionEnd: bigint | null = null;

  for (const a of approvals) {
    if (!isApprovalActive(a)) continue;
    activeCount++;

    if (listIdIsExactMint(a.fromListId)) {
      const ac = a.approvalCriteria || {};
      if (!isTruthyBool(ac.overridesFromOutgoingApprovals)) {
        violations.push({
          standard: std,
          field: `collectionApprovals[${a.approvalId}].overridesFromOutgoingApprovals`,
          message: `Mint approval "${a.approvalId}" MUST have overridesFromOutgoingApprovals: true.`
        });
      }
      if (a.fromListId === 'Mint' && hasInboundEscrowCoinTransfer(a.approvalCriteria, value?.mintEscrowAddress)) {
        hasContributionWithCoins = true;
        if (hasFiniteTransferTimes(a.transferTimes)) {
          hasFiniteContribution = true;
          for (const r of a.transferTimes) {
            if (!rangeIsValid(r)) continue;
            const end = toBigIntOrNull(r.end);
            if (end !== null && (maxContributionEnd === null || end > maxContributionEnd)) {
              maxContributionEnd = end;
            }
          }
        }
      }
    } else if (
      (isUnspendableBurnAddress(a.toListId) || hasEscrowFundedCoinTransfer(a.approvalCriteria)) &&
      isTruthyBool(a.approvalCriteria?.overridesFromOutgoingApprovals)
    ) {
      violations.push({
        standard: std,
        field: `collectionApprovals[${a.approvalId}].overridesFromOutgoingApprovals`,
        message: `Post-mint burn/escrow approval "${a.approvalId}" MUST NOT set overridesFromOutgoingApprovals: true.`
      });
    }

    if (hasEscrowFundedCoinTransfer(a.approvalCriteria)) {
      hasEscrowReleaseOrRefund = true;
    }
  }

  if (hasEscrowReleaseOrRefund) {
    for (const a of approvals) {
      if (!isApprovalActive(a) || !hasEscrowFundedCoinTransfer(a.approvalCriteria)) continue;
      if (!isUnspendableBurnAddress(a.toListId)) {
        hasNonConformingEscrowApproval = true;
        continue;
      }
      if (listIdMayIncludeMint(a.fromListId) && (a.fromListId !== 'Mint' || !isConcreteAddressListId(a.initiatedByListId))) {
        hasNonConformingEscrowApproval = true;
        continue;
      }
      if (hasFiniteContribution && maxContributionEnd !== null && Array.isArray(a.transferTimes)) {
        for (const r of a.transferTimes) {
          if (rangeIsValid(r) && (toBigIntOrNull(r.start) ?? 0n) <= maxContributionEnd) {
            hasNonConformingEscrowApproval = true;
            break;
          }
        }
      }
    }
  }

  if (activeCount < 4) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: `Crowdfund requires at least 4 active approvals (deposit-refund, deposit-progress, success, refund); found ${activeCount}.`
    });
  }

  if (!hasContributionWithCoins) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Crowdfund MUST have an active contribution approval (fromListId == "Mint" with coinTransfers funding escrow).'
    });
  } else if (!hasFiniteContribution) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Crowdfund contribution approval MUST have a finite deadline (all transferTimes.end < MAX_UINT64).'
    });
  }

  if (!hasEscrowReleaseOrRefund) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Crowdfund MUST have an active escrow release or refund approval using coinTransfers with overrideFromWithApproverAddress: true.'
    });
  }

  if (hasNonConformingEscrowApproval) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Every active escrow-funded approval MUST target an unspendable burn address strictly after the contribution deadline (and require a concrete initiator when minting).'
    });
  }

  if (isTruthyBool(value?.isArchived)) {
    violations.push({
      standard: std,
      field: 'isArchived',
      message: 'Crowdfund collections cannot be archived.'
    });
  }

  if (!isArchivePermissionFrozen(value)) {
    violations.push({
      standard: std,
      field: 'collectionPermissions.canArchiveCollection',
      message: 'Crowdfund collections MUST permanently freeze collectionPermissions.canArchiveCollection.'
    });
  }

  if (!isCollectionApprovalsFullyFrozen(value)) {
    violations.push({
      standard: std,
      field: 'collectionPermissions.canUpdateCollectionApprovals',
      message: 'Crowdfund collections MUST permanently freeze collectionPermissions.canUpdateCollectionApprovals.'
    });
  }

  return violations;
}

// ============================================================
// Auction Validator
// ============================================================

function verifyAuction(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Auction';

  if (!isSingleToken(value.validTokenIds)) {
    violations.push({ standard: std, field: 'validTokenIds', message: 'Auction collections MUST have validTokenIds = [{ start: "1", end: "1" }].' });
  }

  const approvals = getApprovals(value);
  const mintApprovals = getMintApprovals(value);

  // Post-settlement state is valid: the mint-to-winner approval uses
  // autoDeletionOptions.afterOneUse, so it's gone once the auction settles.
  if (mintApprovals.length === 0) {
    return violations;
  }

  for (const a of mintApprovals) {
    const ac = a.approvalCriteria || {};
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({ standard: std, field: `collectionApprovals[${a.approvalId}].overridesFromOutgoingApprovals`, message: `Mint approval "${a.approvalId}" MUST have overridesFromOutgoingApprovals: true.` });
    }
    // Must have maxNumTransfers = 1
    const mnt = ac.maxNumTransfers;
    if (!mnt || BigInt(mnt.overallMaxNumTransfers ?? 0) !== 1n) {
      violations.push({ standard: std, field: `collectionApprovals[${a.approvalId}].maxNumTransfers`, message: `Auction mint-to-winner overallMaxNumTransfers must be "1".` });
    }
    // Transfer times should be bounded (not FOREVER)
    if (isForever(a.transferTimes || [])) {
      violations.push({ standard: std, field: `collectionApprovals[${a.approvalId}].transferTimes`, message: 'Auction mint-to-winner transferTimes should be time-bounded (bid deadline → accept window), not FOREVER.' });
    }
  }

  return violations;
}

// ============================================================
// Products Validator
// ============================================================

function verifyProducts(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Products';
  const approvals = getApprovals(value);
  const invariants = getInvariants(value);

  if (invariants.noCustomOwnershipTimes !== true && invariants.noCustomOwnershipTimes !== 'true') {
    violations.push({ standard: std, field: 'invariants.noCustomOwnershipTimes', message: 'Product catalog should have noCustomOwnershipTimes: true.' });
  }

  const purchaseApprovals = getMintApprovals(value);
  for (const a of purchaseApprovals) {
    const ac = a.approvalCriteria || {};
    if (ac.overridesFromOutgoingApprovals !== true && ac.overridesFromOutgoingApprovals !== 'true') {
      violations.push({ standard: std, field: `collectionApprovals[${a.approvalId}].overridesFromOutgoingApprovals`, message: `Purchase approval "${a.approvalId}" MUST have overridesFromOutgoingApprovals: true.` });
    }
    // Each purchase approval should have coin transfers
    if (!ac.coinTransfers || ac.coinTransfers.length === 0) {
      violations.push({ standard: std, field: `collectionApprovals[${a.approvalId}].coinTransfers`, message: `Purchase approval "${a.approvalId}" should have coinTransfers to the store address.` });
    }
  }

  return violations;
}

// ============================================================
// Prediction Market Validator
// ============================================================

function verifyPredictionMarket(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Prediction Market';
  const approvals = getApprovals(value);

  // Must have 2 token IDs (YES/NO)
  const tokenIds = value.validTokenIds;
  if (!Array.isArray(tokenIds) || tokenIds.length !== 1 || tokenIds[0]?.start !== 1n || tokenIds[0]?.end !== 2n) {
    violations.push({ standard: std, field: 'validTokenIds', message: 'Prediction market MUST have validTokenIds = [{ start: "1", end: "2" }] (YES + NO tokens).' });
  }

  // Should have a paired mint approval with scaling
  const pairedMint = approvals.find((a: any) => {
    const ib = a.approvalCriteria?.predeterminedBalances?.incrementedBalances;
    return a.fromListId === 'Mint' && (ib?.allowAmountScaling === true || ib?.allowAmountScaling === 'true');
  });
  if (!pairedMint) {
    violations.push({ standard: std, field: 'collectionApprovals', message: 'Prediction market MUST have a paired mint approval with allowAmountScaling: true for depositing.' });
  }

  // Should have settlement approvals with voting challenges
  const settlements = approvals.filter((a: any) => a.approvalCriteria?.votingChallenges?.length > 0);
  if (settlements.length === 0) {
    violations.push({ standard: std, field: 'collectionApprovals.votingChallenges', message: 'Prediction market MUST have settlement approvals with votingChallenges for the verifier to resolve outcomes.' });
  }

  // Should have 2 alias paths (YES/NO)
  const aliasPaths = value.aliasPathsToAdd || [];
  if (aliasPaths.length < 2) {
    violations.push({ standard: std, field: 'aliasPathsToAdd', message: 'Prediction market should have 2 alias paths (YES + NO tokens).' });
  }

  return violations;
}

// ============================================================
// Vault Validator
// ============================================================

function verifyVault(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Vault';
  const approvals = getApprovals(value);
  const invariants = getInvariants(value);

  // Must have valid cosmosCoinBackedPath (derives canonical backing address for pre-create msgs)
  const backingAddr = resolveValidBackedPathAddress(value);
  if (!backingAddr) {
    violations.push({
      standard: std,
      field: 'invariants.cosmosCoinBackedPath',
      message: 'Vault collections MUST have a valid cosmosCoinBackedPath defining the IBC backing.'
    });
  }

  let hasDeposit = false;
  let hasWithdrawal = false;
  let hasBackedApproval = false;
  let hasUnbackedMint = false;

  for (const a of approvals) {
    if (!isApprovalActive(a)) continue;
    if (listIdMayIncludeMint(a.fromListId)) {
      hasUnbackedMint = true;
    }
    if (isTruthyBool(a.approvalCriteria?.allowBackedMinting)) {
      hasBackedApproval = true;
      if (!isTruthyBool(a.approvalCriteria?.mustPrioritize)) {
        violations.push({
          standard: std,
          field: `collectionApprovals[${a.approvalId}].mustPrioritize`,
          message: `Vault backing approval "${a.approvalId}" MUST have mustPrioritize: true.`
        });
      } else if (backingAddr) {
        if (a.fromListId === backingAddr) hasDeposit = true;
        if (a.toListId === backingAddr) hasWithdrawal = true;
      }
    }
  }

  if (!hasBackedApproval) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Vault MUST have at least one active approval with allowBackedMinting: true.'
    });
  } else if (backingAddr) {
    if (!hasDeposit) {
      violations.push({
        standard: std,
        field: 'collectionApprovals',
        message: 'Vault MUST have an active deposit approval (fromListId == backing address, allowBackedMinting && mustPrioritize).'
      });
    }
    if (!hasWithdrawal) {
      violations.push({
        standard: std,
        field: 'collectionApprovals',
        message: 'Vault MUST have an active withdrawal approval (toListId == backing address, allowBackedMinting && mustPrioritize).'
      });
    }
  }

  if (hasUnbackedMint) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Vault MUST NOT have any active unbacked Mint approval.'
    });
  }

  if (!isTruthyBool(invariants.noForcefulPostMintTransfers)) {
    violations.push({
      standard: std,
      field: 'invariants.noForcefulPostMintTransfers',
      message: 'Vault collections MUST set invariants.noForcefulPostMintTransfers: true.'
    });
  }

  if (isTruthyBool(value?.isArchived)) {
    violations.push({
      standard: std,
      field: 'isArchived',
      message: 'Vault collections cannot be archived.'
    });
  }

  if (!isCollectionApprovalsFullyFrozen(value)) {
    violations.push({
      standard: std,
      field: 'collectionPermissions.canUpdateCollectionApprovals',
      message: 'Vault collections MUST permanently freeze collectionPermissions.canUpdateCollectionApprovals.'
    });
  }

  if (!isArchivePermissionFrozen(value)) {
    violations.push({
      standard: std,
      field: 'collectionPermissions.canArchiveCollection',
      message: 'Vault collections MUST permanently freeze collectionPermissions.canArchiveCollection.'
    });
  }

  return violations;
}

// ============================================================
// Agent Wallet Validator (parity with bitbadgeschain verify_standards.go)
// ============================================================

function isTruthyBool(val: unknown): boolean {
  return val === true || val === 'true';
}

function toBigIntOrNull(val: unknown): bigint | null {
  if (typeof val === 'bigint') return val >= 0n ? val : null;
  if (typeof val === 'number') {
    if (!Number.isInteger(val) || val < 0) return null;
    return BigInt(val);
  }
  if (typeof val === 'string' && /^\d+$/.test(val)) {
    try {
      return BigInt(val);
    } catch {
      return null;
    }
  }
  return null;
}

function rangeIsValid(r: any): boolean {
  if (!r || typeof r !== 'object') return false;
  const start = toBigIntOrNull(r.start);
  const end = toBigIntOrNull(r.end);
  return start !== null && end !== null && end >= start;
}

function hasNonEmptyValidRanges(ranges: any): boolean {
  if (!Array.isArray(ranges)) return false;
  for (const r of ranges) {
    if (!rangeIsValid(r)) continue;
    const end = toBigIntOrNull(r.end);
    if (end !== null && end > 0n) return true;
  }
  return false;
}

function hasFiniteTransferTimes(ranges: any): boolean {
  if (!hasNonEmptyValidRanges(ranges)) return false;
  for (const r of ranges) {
    if (!rangeIsValid(r)) return false;
    const end = toBigIntOrNull(r.end);
    if (end === null || end >= MAX_UINT64) return false;
  }
  return true;
}

function rangesCoverFullTime(ranges: any): boolean {
  if (!Array.isArray(ranges) || ranges.length === 0) return false;

  const valid: Array<{ start: bigint; end: bigint }> = [];
  for (const r of ranges) {
    if (!rangeIsValid(r)) continue;
    const rawStart = toBigIntOrNull(r.start)!;
    const rawEnd = toBigIntOrNull(r.end)!;
    if (rawStart <= 1n && rawEnd >= MAX_UINT64) return true;
    if (rawEnd < 1n) continue;
    valid.push({
      start: rawStart < 1n ? 1n : rawStart,
      end: rawEnd > MAX_UINT64 ? MAX_UINT64 : rawEnd
    });
  }
  if (valid.length === 0) return false;

  valid.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
  if (valid[0].start > 1n) return false;

  let covered = valid[0].end;
  if (covered >= MAX_UINT64) return true;

  for (let i = 1; i < valid.length; i++) {
    if (valid[i].start > covered + 1n) return false;
    if (valid[i].end > covered) {
      covered = valid[i].end;
      if (covered >= MAX_UINT64) return true;
    }
  }
  return covered >= MAX_UINT64;
}

function listIdIsEmptyOrNone(id: unknown): boolean {
  if (typeof id !== 'string') return true;
  return id === '' || id === 'None' || id === '!All' || id === '!(All)' || id === '!AllWithMint' || id === '!(AllWithMint)';
}

function listIdMatchesAll(id: unknown): boolean {
  if (typeof id !== 'string') return false;
  return id === 'All' || id === 'AllWithMint' || id === '!None' || id === '!(None)';
}

function listIdMatchesAllPostMint(id: unknown): boolean {
  if (listIdMatchesAll(id)) return true;
  return id === 'AllWithoutMint' || id === '!Mint' || id === '!(Mint)';
}

function parseListIdInversion(id: string): { inverted: boolean; inner: string } {
  if (id.length > 1 && id.startsWith('!') && !id.endsWith(')')) {
    return { inverted: true, inner: id.slice(1) };
  }
  if (id.startsWith('!(') && id.endsWith(')')) {
    return { inverted: true, inner: id.slice(2, -1) };
  }
  return { inverted: false, inner: id };
}

function isValidReservedOrChainAddress(part: string): boolean {
  // Match on-chain `ValidateAddress(part, true)` in bitbadgeschain/x/tokenization/types:
  // only `"Mint"` and canonical `bb1...` account addresses resolve statically; `0x...`
  // and `bbvaloper1...` are treated as unresolved custom list IDs.
  return part === 'Mint' || (part.startsWith('bb1') && isAddressValid(part));
}

function resolveStaticAddressList(id: string): { whitelist: boolean; addresses: string[]; known: boolean } {
  if (!id) return { whitelist: false, addresses: [], known: false };
  const { inverted, inner } = parseListIdInversion(id);
  if (!inner) return { whitelist: false, addresses: [], known: false };

  let whitelist = false;
  let addresses: string[] = [];

  if (inner === 'Mint') {
    whitelist = true;
    addresses = ['Mint'];
  } else if (inner.startsWith('AllWithout')) {
    const rest = inner.slice('AllWithout'.length);
    if (!rest) return { whitelist: false, addresses: [], known: false };
    const parts = rest.split(':');
    if (parts.some((p) => !isValidReservedOrChainAddress(p))) {
      return { whitelist: false, addresses: [], known: false };
    }
    whitelist = false;
    addresses = parts;
  } else if (inner === 'All' || inner === 'AllWithMint') {
    whitelist = false;
    addresses = [];
  } else if (inner === 'None') {
    whitelist = true;
    addresses = [];
  } else {
    const parts = inner.split(':');
    if (parts.some((p) => !isValidReservedOrChainAddress(p))) {
      return { whitelist: false, addresses: [], known: false };
    }
    whitelist = true;
    addresses = parts;
  }

  if (inverted) whitelist = !whitelist;
  return { whitelist, addresses, known: true };
}

function listIdIsExactMint(id: unknown): boolean {
  if (typeof id !== 'string') return false;
  const resolved = resolveStaticAddressList(id);
  return resolved.known && resolved.whitelist && resolved.addresses.length === 1 && resolved.addresses[0] === 'Mint';
}

function listIdMayIncludeMint(id: unknown): boolean {
  if (typeof id !== 'string' || listIdIsEmptyOrNone(id)) return false;
  const resolved = resolveStaticAddressList(id);
  if (!resolved.known) return true;
  const hasMint = resolved.addresses.includes('Mint');
  return resolved.whitelist ? hasMint : !hasMint;
}

function isApprovalActive(a: any): boolean {
  if (!a || typeof a !== 'object') return false;
  if (listIdIsEmptyOrNone(a.fromListId) || listIdIsEmptyOrNone(a.toListId) || listIdIsEmptyOrNone(a.initiatedByListId)) {
    return false;
  }
  return (
    hasNonEmptyValidRanges(a.transferTimes) &&
    hasNonEmptyValidRanges(a.tokenIds) &&
    hasNonEmptyValidRanges(a.ownershipTimes)
  );
}

function hasPositiveCoins(coins: any): boolean {
  if (!Array.isArray(coins)) return false;
  for (const coin of coins) {
    if (!coin || typeof coin !== 'object') continue;
    const denom = typeof coin.denom === 'string' ? coin.denom : '';
    const amount = toBigIntOrNull(coin.amount);
    if (denom.length > 0 && amount !== null && amount > 0n) return true;
  }
  return false;
}

function isUnspendableBurnAddress(toListId: unknown): boolean {
  return toListId === BURN_ADDRESS || toListId === DEAD_BURN_ADDRESS;
}

function isConcreteAddressListId(id: unknown): boolean {
  if (typeof id !== 'string' || id.length === 0 || id.trim() !== id) return false;
  if (id.startsWith('!') || id.startsWith('AllWithout')) return false;
  if (id.includes('(') || id.includes(')')) return false;
  if (id === 'All' || id === 'AllWithMint' || id === 'None' || id === 'Mint' || id === 'Total') return false;
  for (const part of id.split(':')) {
    if (
      part.length === 0 ||
      part.startsWith('!') ||
      part.startsWith('AllWithout') ||
      part === 'All' ||
      part === 'AllWithMint' ||
      part === 'None' ||
      part === 'Mint' ||
      part === 'Total'
    ) {
      return false;
    }
  }
  return true;
}

function hasInboundEscrowCoinTransfer(criteria: any, mintEscrowAddress: unknown): boolean {
  if (!criteria || !Array.isArray(criteria.coinTransfers)) return false;
  const escrowAddr = typeof mintEscrowAddress === 'string' ? mintEscrowAddress : '';
  for (const ct of criteria.coinTransfers) {
    if (
      !ct ||
      isTruthyBool(ct.overrideFromWithApproverAddress) ||
      isTruthyBool(ct.overrideToWithInitiator) ||
      !hasPositiveCoins(ct.coins)
    ) {
      continue;
    }
    if (ct.to === 'Mint' || (escrowAddr.length > 0 && ct.to === escrowAddr)) {
      return true;
    }
  }
  return false;
}

function hasEscrowFundedCoinTransfer(criteria: any): boolean {
  if (!criteria || !Array.isArray(criteria.coinTransfers)) return false;
  for (const ct of criteria.coinTransfers) {
    if (ct && isTruthyBool(ct.overrideFromWithApproverAddress) && hasPositiveCoins(ct.coins)) {
      return true;
    }
  }
  return false;
}

function hasBoundedMaxNumTransfers(criteria: any): boolean {
  const m = criteria?.maxNumTransfers;
  if (!m || typeof m !== 'object') return false;
  return (
    (toBigIntOrNull(m.overallMaxNumTransfers) ?? 0n) > 0n ||
    (toBigIntOrNull(m.perToAddressMaxNumTransfers) ?? 0n) > 0n ||
    (toBigIntOrNull(m.perFromAddressMaxNumTransfers) ?? 0n) > 0n ||
    (toBigIntOrNull(m.perInitiatedByAddressMaxNumTransfers) ?? 0n) > 0n
  );
}

function hasBoundedApprovalAmounts(criteria: any): boolean {
  const aa = criteria?.approvalAmounts;
  if (!aa || typeof aa !== 'object') return false;
  return (
    (toBigIntOrNull(aa.overallApprovalAmount) ?? 0n) > 0n ||
    (toBigIntOrNull(aa.perToAddressApprovalAmount) ?? 0n) > 0n ||
    (toBigIntOrNull(aa.perFromAddressApprovalAmount) ?? 0n) > 0n ||
    (toBigIntOrNull(aa.perInitiatedByAddressApprovalAmount) ?? 0n) > 0n
  );
}

function isApprovalBounded(a: any): boolean {
  if (!a || typeof a !== 'object') return false;
  if (hasFiniteTransferTimes(a.transferTimes)) return true;
  const criteria = a.approvalCriteria;
  if (!criteria || typeof criteria !== 'object') return false;
  if (isTruthyBool(criteria.autoDeletionOptions?.afterOneUse)) return true;
  return hasBoundedMaxNumTransfers(criteria) || hasBoundedApprovalAmounts(criteria);
}

function resolveValidBackedPathAddress(value: any): string | null {
  const p = getInvariants(value)?.cosmosCoinBackedPath;
  if (!p || typeof p !== 'object' || !p.conversion) return null;
  const sideA = p.conversion.sideA;
  const sideB = p.conversion.sideB;
  if (!sideA || typeof sideA.denom !== 'string' || sideA.denom.length === 0) return null;
  if ((toBigIntOrNull(sideA.amount) ?? 0n) <= 0n) return null;
  if (!Array.isArray(sideB)) return null;

  const hasValidSideB = sideB.some(
    (b: any) =>
      b &&
      (toBigIntOrNull(b.amount) ?? 0n) > 0n &&
      hasNonEmptyValidRanges(b.tokenIds) &&
      hasNonEmptyValidRanges(b.ownershipTimes)
  );
  if (!hasValidSideB) return null;

  if (typeof p.address === 'string' && p.address.length > 0) {
    return p.address;
  }
  // Pre-create messages omit `cosmosCoinBackedPath.address`; the chain derives
  // the canonical backing address deterministically from `sideA.denom`.
  return generateAliasAddressForIBCBackedDenom(sideA.denom);
}

function isPermissionFullBlanketRanges(p: any): boolean {
  if (!p || typeof p !== 'object') return false;
  if (p.approvalId !== 'All') return false;
  if (hasNonEmptyValidRanges(p.permanentlyPermittedTimes)) return false;
  return (
    rangesCoverFullTime(p.transferTimes) &&
    rangesCoverFullTime(p.tokenIds) &&
    rangesCoverFullTime(p.ownershipTimes) &&
    rangesCoverFullTime(p.permanentlyForbiddenTimes)
  );
}

function isActionPermissionFrozen(perms: any): boolean {
  if (!Array.isArray(perms) || perms.length === 0) return false;
  for (const p of perms) {
    if (!p || typeof p !== 'object') continue;
    if (hasNonEmptyValidRanges(p.permanentlyPermittedTimes) || !rangesCoverFullTime(p.permanentlyForbiddenTimes)) {
      return false;
    }
    return true;
  }
  return false;
}

function isArchivePermissionFrozen(value: any): boolean {
  return isActionPermissionFrozen(value?.collectionPermissions?.canArchiveCollection);
}

function isCollectionApprovalsFullyFrozen(value: any): boolean {
  const perms = value?.collectionPermissions?.canUpdateCollectionApprovals;
  if (!Array.isArray(perms) || perms.length === 0) return false;

  let mintCovered = false;
  let postMintCovered = false;

  for (const p of perms) {
    if (!p || typeof p !== 'object') continue;

    // First-match semantics: any rule before full coverage that permits updates
    // or leaves any time gap in permanentlyForbiddenTimes punches a hole.
    if (hasNonEmptyValidRanges(p.permanentlyPermittedTimes) || !rangesCoverFullTime(p.permanentlyForbiddenTimes)) {
      if (listIdIsExactMint(p.fromListId)) {
        if (!mintCovered) return false;
        continue;
      }
      if (!listIdMayIncludeMint(p.fromListId)) {
        if (!postMintCovered) return false;
        continue;
      }
      return false;
    }

    if (!isPermissionFullBlanketRanges(p)) continue;
    if (!listIdMatchesAllPostMint(p.toListId) || !listIdMatchesAllPostMint(p.initiatedByListId)) continue;

    if (listIdMatchesAll(p.fromListId)) {
      mintCovered = true;
      postMintCovered = true;
    } else if (listIdIsExactMint(p.fromListId)) {
      mintCovered = true;
    } else if (listIdMatchesAllPostMint(p.fromListId)) {
      postMintCovered = true;
    }

    if (mintCovered && postMintCovered) return true;
  }
  return mintCovered && postMintCovered;
}

/**
 * Verify the `Agent Wallet` standard matching on-chain `verify_standards.go`:
 *   1. Valid `cosmosCoinBackedPath` OR active escrow-funded `coinTransfer`
 *      (`overrideFromWithApproverAddress: true` with positive coins).
 *   2. At least one active spending or backed approval.
 *   3. Every active spending or backed approval has a bounded cap
 *      (`maxNumTransfers`, `approvalAmounts`, `afterOneUse`, or finite `transferTimes`).
 *   4. Protected terms: `invariants.noForcefulPostMintTransfers: true` OR
 *      permanently frozen `canUpdateCollectionApprovals`.
 */
function verifyAgentWallet(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Agent Wallet';

  const backingAddr = resolveValidBackedPathAddress(value);
  const backedPathValid = backingAddr !== null;

  let hasEscrowFunding = false;
  let hasSpendingOrBackedApproval = false;
  let hasUnboundedSpending = false;

  for (const a of getApprovals(value)) {
    if (!isApprovalActive(a)) continue;

    const isEscrowSpend = hasEscrowFundedCoinTransfer(a.approvalCriteria);
    if (isEscrowSpend) {
      hasEscrowFunding = true;
    }

    const isBackedApproval =
      isTruthyBool(a.approvalCriteria?.allowBackedMinting) ||
      (backingAddr !== null && (a.fromListId === backingAddr || a.toListId === backingAddr));

    if (isEscrowSpend || isBackedApproval) {
      hasSpendingOrBackedApproval = true;
      if (!isApprovalBounded(a)) {
        hasUnboundedSpending = true;
      }
    }
  }

  if (!backedPathValid && !hasEscrowFunding) {
    violations.push({
      standard: std,
      field: 'invariants.cosmosCoinBackedPath',
      message:
        'Agent Wallet MUST define a valid cosmosCoinBackedPath or an escrow-funded coinTransfer (overrideFromWithApproverAddress: true with positive coins).',
      fix: 'Configure invariants.cosmosCoinBackedPath or add an active approval with an escrow-funded coinTransfer (overrideFromWithApproverAddress: true).'
    });
  }

  if (!hasSpendingOrBackedApproval) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message: 'Agent Wallet MUST define at least one active spending or backed approval.'
    });
  } else if (hasUnboundedSpending) {
    violations.push({
      standard: std,
      field: 'collectionApprovals',
      message:
        'Every Agent Wallet spending or backed approval MUST have a bounded cap (maxNumTransfers, approvalAmounts, autoDeletionOptions.afterOneUse, or finite transferTimes).',
      fix: 'Add maxNumTransfers, approvalAmounts, autoDeletionOptions.afterOneUse: true, or finite transferTimes to every spending/backed approval.'
    });
  }

  const noForceful = isTruthyBool(getInvariants(value)?.noForcefulPostMintTransfers);
  if (!noForceful && !isCollectionApprovalsFullyFrozen(value)) {
    violations.push({
      standard: std,
      field: 'invariants.noForcefulPostMintTransfers',
      message:
        'Agent Wallet MUST set invariants.noForcefulPostMintTransfers: true or permanently freeze canUpdateCollectionApprovals.',
      fix: 'Set invariants.noForcefulPostMintTransfers: true or permanently forbid updates in collectionPermissions.canUpdateCollectionApprovals.'
    });
  }

  return violations;
}

// ============================================================
// Standard → Validator Map
// ============================================================

const STANDARD_VALIDATORS: Record<string, (value: any) => StandardViolation[]> = {
  'Smart Token': verifySmartToken,
  'Agent Wallet': verifyAgentWallet,
  Subscriptions: verifySubscription,
  'Fungible Tokens': verifyFungibleToken,
  NFTs: verifyNFTCollection,
  'Address List': verifyAddressList,
  'Custom-2FA': verifyCustom2FA,
  'Liquidity Pools': verifyLiquidityPools,
  'Credit Token': verifyCreditToken,
  'Spendable Credit': (value) => {
    try { inspectSpendableCredit(value); return []; }
    catch (error) { return [{ standard: 'Spendable Credit', field: 'collection', message: error instanceof Error ? error.message : 'Invalid spendable credit profile.' }]; }
  },
  Quests: verifyQuest,
  NFTMarketplace: verifyTradableNFT,
  'Non-Transferable': verifyNonTransferable,
  Bounty: verifyBounty,
  PaymentRequest: verifyPaymentRequest,
  PaymentRequestV2: (value) => validatePaymentRequestV2Collection(value).errors.map((message) => ({ standard: 'PaymentRequestV2', field: 'paymentRequest', message })),
  PaymentLinkV1: (value) => validatePaymentRequestV2Collection(value).errors.map((message) => ({ standard: 'PaymentLinkV1', field: 'paymentRequest', message })),
  Crowdfund: verifyCrowdfund,
  Auction: verifyAuction,
  Products: verifyProducts,
  'Prediction Market': verifyPredictionMarket,
  Vault: verifyVault
};

// Also match common alternative names
const STANDARD_ALIASES: Record<string, string> = {
  'Smart Token': 'Smart Token',
  'IBC Token Factory': 'Smart Token',
  'Agent Wallet': 'Agent Wallet',
  AgentWallet: 'Agent Wallet',
  Subscription: 'Subscriptions',
  Subscriptions: 'Subscriptions',
  'Fungible Token': 'Fungible Tokens',
  'Fungible Tokens': 'Fungible Tokens',
  NFT: 'NFTs',
  NFTs: 'NFTs',
  'NFT Collection': 'NFTs',
  'Address List': 'Address List',
  'Custom-2FA': 'Custom-2FA',
  'Liquidity Pools': 'Liquidity Pools',
  'Credit Token': 'Credit Token',
  'Spendable Credit': 'Spendable Credit',
  Quests: 'Quests',
  Quest: 'Quests',
  NFTMarketplace: 'NFTMarketplace',
  Tradable: 'NFTMarketplace',
  'Non-Transferable': 'Non-Transferable',
  Bounty: 'Bounty',
  PaymentRequest: 'PaymentRequest',
  PaymentRequestV2: 'PaymentRequestV2',
  PaymentLinkV1: 'PaymentLinkV1',
  'Payment Request': 'PaymentRequest',
  Invoice: 'PaymentRequest',
  Crowdfund: 'Crowdfund',
  Auction: 'Auction',
  Products: 'Products',
  'Product Catalog': 'Products',
  'Prediction Market': 'Prediction Market',
  Vault: 'Vault'
};

// ============================================================
// Common: Approval Metadata
// ============================================================

function verifyApprovalMetadata(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const approvals = getApprovals(value);
  if (approvals.length === 0) return violations;
  const collUri = value.collectionMetadata?.uri || '';
  const usesPlaceholders = collUri.startsWith('ipfs://METADATA_');
  if (!usesPlaceholders) return violations;

  for (const a of approvals) {
    const id = a.approvalId || 'unnamed';
    if ((!a.uri || a.uri === '') && !hasInlineCustomData(a)) {
      violations.push({
        standard: 'Common',
        field: `collectionApprovals[${id}].uri`,
        message: `Approval "${id}" has no metadata URI. All approvals should have a placeholder URI (e.g. "ipfs://METADATA_APPROVAL_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}") with corresponding metadata set via set_metadata_placeholders, OR carry inline JSON metadata in customData. The frontend renders approval cards and needs name/description for each.`,
        fix: `Set uri to a placeholder like "ipfs://METADATA_APPROVAL_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}" and call set_metadata_placeholders with a descriptive name and description, or write {"name":"...","description":"..."} JSON into customData.`
      });
    }
  }

  return violations;
}

// ============================================================
// Common: Reserved Symbol Check
// ============================================================

const RESERVED_SYMBOLS = new Set([
  // Major tokens — these already exist on-chain and should not be reused
  'USDC',
  'usdc',
  'uusdc',
  'ATOM',
  'atom',
  'uatom',
  'OSMO',
  'osmo',
  'uosmo',
  'BADGE',
  'badge',
  'ubadge',
  'ETH',
  'eth',
  'wei',
  'BTC',
  'btc',
  'sat',
  'sats',
  'USDT',
  'usdt',
  'DAI',
  'dai',
  'WETH',
  'weth',
  'WBTC',
  'wbtc',
  'SOL',
  'sol',
  'DOT',
  'dot',
  'AVAX',
  'avax',
  'BNB',
  'bnb',
  'MATIC',
  'matic',
  'ARB',
  'arb',
  'OP',
  'op',
  'TIA',
  'tia',
  'utia',
  'STARS',
  'stars',
  'ustars',
  'JUNO',
  'juno',
  'ujuno',
  'EVMOS',
  'evmos',
  'aevmos',
  'INJ',
  'inj'
]);

function verifyReservedSymbols(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Common';

  // Check aliasPathsToAdd
  const aliasPaths = value.aliasPathsToAdd || [];
  for (let i = 0; i < aliasPaths.length; i++) {
    const ap = aliasPaths[i];
    if (ap.denom && ap.denom.includes('/')) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].denom`,
        message: `Alias path denom "${ap.denom}" contains "/" which is not allowed. Do NOT use the raw IBC denom as the alias path denom — create a new unique symbol like "wuusdc" or "uwrapped".`,
        fix: `Change denom to a simple alphanumeric string like "wuusdc" (no "/" characters).`
      });
    }
    if (ap.symbol && ap.symbol.includes('/')) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].symbol`,
        message: `Alias path symbol "${ap.symbol}" contains "/" which is not allowed. Create a new unique symbol.`,
        fix: `Change symbol to a simple alphanumeric string (no "/" characters).`
      });
    }
    if (ap.symbol && RESERVED_SYMBOLS.has(ap.symbol)) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].symbol`,
        message: `Alias path symbol "${ap.symbol}" is a reserved/existing token symbol. New wrapped tokens must use a unique symbol (e.g. "w${ap.symbol}", "v${ap.symbol}", or a custom name) to avoid confusion with the underlying native token.`,
        fix: `Change the symbol to something unique like "w${ap.symbol}" or a custom name for this wrapped token.`
      });
    }
    // Also check denomUnits
    if (Array.isArray(ap.denomUnits)) {
      for (let j = 0; j < ap.denomUnits.length; j++) {
        const du = ap.denomUnits[j];
        if (du.symbol && RESERVED_SYMBOLS.has(du.symbol)) {
          violations.push({
            standard: std,
            field: `aliasPathsToAdd[${i}].denomUnits[${j}].symbol`,
            message: `Denom unit symbol "${du.symbol}" is a reserved/existing token symbol. Use a unique display symbol (e.g. "w${du.symbol}", "v${du.symbol}") for your new wrapped token.`,
            fix: `Change to a unique symbol like "w${du.symbol}" to distinguish from the native ${du.symbol} token.`
          });
        }
      }
    }
    // Check denom field too
    if (ap.denom && RESERVED_SYMBOLS.has(ap.denom)) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].denom`,
        message: `Alias path denom "${ap.denom}" is a reserved token denom. Use a unique denom for the alias path (e.g. "w${ap.denom}").`,
        fix: `Change denom to a unique value like "w${ap.denom}".`
      });
    }
  }

  // Check cosmosCoinWrapperPathsToAdd
  const wrapperPaths = value.cosmosCoinWrapperPathsToAdd || [];
  for (let i = 0; i < wrapperPaths.length; i++) {
    const wp = wrapperPaths[i];
    if (wp.symbol && RESERVED_SYMBOLS.has(wp.symbol)) {
      violations.push({
        standard: std,
        field: `cosmosCoinWrapperPathsToAdd[${i}].symbol`,
        message: `Cosmos coin wrapper symbol "${wp.symbol}" is a reserved token symbol. Use a unique symbol for this wrapped token.`,
        fix: `Change to a unique symbol like "w${wp.symbol}".`
      });
    }
    if (wp.denom && RESERVED_SYMBOLS.has(wp.denom)) {
      violations.push({
        standard: std,
        field: `cosmosCoinWrapperPathsToAdd[${i}].denom`,
        message: `Cosmos coin wrapper denom "${wp.denom}" is a reserved token denom. Use a unique denom.`,
        fix: `Change to a unique denom like "w${wp.denom}".`
      });
    }
  }

  return violations;
}

// ============================================================
// Common: Metadata Quality
// ============================================================

const LAZY_METADATA_PATTERNS = [
  /^(collection|token|badge|nft|approval|metadata)\s*(name|#?\d*)?$/i,
  /^(name|title|description)\s*(here|placeholder|todo|tbd|tba|example)?$/i,
  /^(approval|transfer)\s*\d+$/i,
  /^my (token|collection|nft|badge)$/i,
  /^(test|sample|placeholder|default)\s*(token|collection|nft|badge|metadata)?$/i,
  /^(token|badge|nft)\s*#?\{?id\}?$/i // "Token #1", "NFT {id}", "Badge #id"
];

function isLazyMetadata(text: string): boolean {
  if (!text || text.trim().length === 0) return false;
  const trimmed = text.trim();
  if (trimmed.length < 3) return true;
  return LAZY_METADATA_PATTERNS.some((p) => p.test(trimmed));
}

const FAKE_IMAGE_PATTERNS = [
  /^ipfs:\/\/Qm(NonExistent|Placeholder|Example|Default|Test|TODO|TBD|XXXXX)/i,
  /^ipfs:\/\/baf(NonExistent|Placeholder|Example|Default|Test|TODO)/i,
  /^https?:\/\/(example\.com|placeholder|test)/i
];

function isFakeOrMissingImage(image: string | undefined): boolean {
  if (!image || image.trim() === '') return true;
  return FAKE_IMAGE_PATTERNS.some((p) => p.test(image));
}

/**
 * True if a PathMetadata.uri is missing, blank, or matches one of the
 * known fake/placeholder patterns. Empty `ipfs://METADATA_*` internal
 * placeholders from the template/session flow count as VALID here — they
 * intentionally mark "substitute this at deploy time" and are honoured by
 * the metadata auto-apply layer.
 */
function isFakeOrMissingUri(uri: string | undefined): boolean {
  if (!uri || uri.trim() === '') return true;
  // Internal placeholders emitted by buildAliasPath / session builders
  // are valid — they're substituted during the metadata auto-apply flow.
  if (/^ipfs:\/\/METADATA_[A-Z]/.test(uri)) return false;
  return FAKE_IMAGE_PATTERNS.some((p) => p.test(uri));
}

/**
 * True if a path metadata object is in the frontend "WithDetails" shape
 * — a nested `metadata.metadata` object with inline name / image /
 * description. The frontend stores this pre-upload; the metadata
 * auto-apply flow uploads the inline content to IPFS and populates the
 * `uri` field on submit. When in this state, the `uri` is intentionally
 * blank and "missing URI" violations are false positives.
 */
function isPreApplyMetadata(m: any): boolean {
  if (!m || typeof m !== 'object') return false;
  const inner = m.metadata;
  if (!inner || typeof inner !== 'object') return false;
  return Boolean(inner.name || inner.image || inner.description);
}

function verifyMetadataPlaceholders(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const std = 'Common';

  // Check tokenMetadata for lazy patterns in inline metadata
  if (Array.isArray(value.tokenMetadata)) {
    for (let i = 0; i < value.tokenMetadata.length; i++) {
      const tm = value.tokenMetadata[i];
      if (tm?.name && isLazyMetadata(tm.name)) {
        violations.push({
          standard: std,
          field: `tokenMetadata[${i}].name`,
          message: `Token metadata name "${tm.name}" looks like a placeholder. Every name must be specific and descriptive.`,
          fix: 'Replace with a real, descriptive name that explains what this token represents.'
        });
      }
      if (tm?.description && isLazyMetadata(tm.description)) {
        violations.push({
          standard: std,
          field: `tokenMetadata[${i}].description`,
          message: `Token metadata description "${tm.description}" looks like a placeholder. Every description must be meaningful (1-2 sentences).`,
          fix: 'Replace with a real description explaining what this token does and who can use it.'
        });
      }
    }
  }

  // Check approval names for lazy patterns
  const approvals = getApprovals(value);
  for (const a of approvals) {
    if (a.approvalId && isLazyMetadata(a.approvalId)) {
      violations.push({
        standard: std,
        field: `collectionApprovals[${a.approvalId}].approvalId`,
        message: `Approval ID "${a.approvalId}" looks like a placeholder. Approval IDs should be descriptive (e.g. "public-mint", "manager-transfer").`,
        fix: 'Use a descriptive, kebab-case approval ID that explains what this approval does.'
      });
    }
  }

  // Check alias path metadata — PathMetadata only has {uri, customData}. The
  // image lives inside the off-chain JSON referenced by `uri`. Every alias
  // path and every denomUnit MUST have a metadata.uri set (ideally a
  // placeholder like ipfs://METADATA_ALIAS_<denom> that gets substituted
  // post-build via the metadata auto-apply flow).
  const aliasPaths = value.aliasPathsToAdd || [];
  for (let i = 0; i < aliasPaths.length; i++) {
    const ap = aliasPaths[i];
    if (!ap.metadata) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].metadata`,
        message: `Alias path "${ap.denom || i}" is missing PathMetadata entirely. All alias paths MUST have metadata: { uri, customData }.`,
        fix: `Add metadata: { uri: "ipfs://METADATA_ALIAS_${ap.denom || '<DENOM>'}", customData: "" } and upload the image inside the JSON at that URI via the auto-apply flow.`
      });
    } else if (
      isFakeOrMissingUri(ap.metadata?.uri) &&
      !isPreApplyMetadata(ap.metadata) &&
      !hasInlineCustomData(ap.metadata)
    ) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].metadata.uri`,
        message: `Alias path "${ap.denom || i}" metadata.uri is missing or is a fake placeholder, and metadata.customData does not carry inline JSON metadata. The image must live inside the off-chain JSON at this URI (or inline in customData).`,
        fix: `Set metadata.uri to a placeholder like "ipfs://METADATA_ALIAS_${ap.denom || '<DENOM>'}" (the metadata auto-apply flow replaces this with a real upload), to a real uploaded URI directly, or stash {"name":"...","image":"...","description":"..."} JSON in metadata.customData.`
      });
    }
    if ('image' in (ap.metadata || {})) {
      violations.push({
        standard: std,
        field: `aliasPathsToAdd[${i}].metadata.image`,
        message: `aliasPathsToAdd[${i}].metadata.image is not a valid field. PathMetadata only has { uri, customData }. Put the image inside the off-chain JSON referenced by metadata.uri.`,
        fix: `Remove metadata.image and place the image field inside the JSON blob hosted at metadata.uri.`
      });
    }
    // Check denomUnit metadata — each denomUnit MUST have PathMetadata with uri
    if (Array.isArray(ap.denomUnits)) {
      for (let j = 0; j < ap.denomUnits.length; j++) {
        const du = ap.denomUnits[j];
        if (!du.metadata) {
          violations.push({
            standard: std,
            field: `aliasPathsToAdd[${i}].denomUnits[${j}].metadata`,
            message: `Denom unit "${du.symbol || j}" is missing PathMetadata entirely. All denomUnits MUST have metadata: { uri, customData }.`,
            fix: `Add metadata: { uri: "ipfs://METADATA_ALIAS_${ap.denom || '<DENOM>'}_UNIT", customData: "" }.`
          });
        } else if (
          isFakeOrMissingUri(du.metadata?.uri) &&
          !isPreApplyMetadata(du.metadata) &&
          !hasInlineCustomData(du.metadata)
        ) {
          violations.push({
            standard: std,
            field: `aliasPathsToAdd[${i}].denomUnits[${j}].metadata.uri`,
            message: `Denom unit "${du.symbol || j}" metadata.uri is missing or is a fake placeholder, and metadata.customData does not carry inline JSON metadata.`,
            fix: `Set metadata.uri to a placeholder like "ipfs://METADATA_ALIAS_${ap.denom || '<DENOM>'}_UNIT", to a real uploaded URI directly, or stash inline JSON metadata in metadata.customData.`
          });
        }
        if ('image' in (du.metadata || {})) {
          violations.push({
            standard: std,
            field: `aliasPathsToAdd[${i}].denomUnits[${j}].metadata.image`,
            message: `denomUnits[${j}].metadata.image is not a valid field. PathMetadata only has { uri, customData }. Put the image inside the off-chain JSON referenced by metadata.uri.`,
            fix: `Remove metadata.image and place the image field inside the JSON blob hosted at metadata.uri.`
          });
        }
      }
    }
  }

  // Check cosmos coin wrapper path metadata — same PathMetadata shape
  const wrapperPaths = value.cosmosCoinWrapperPathsToAdd || [];
  for (let i = 0; i < wrapperPaths.length; i++) {
    const wp = wrapperPaths[i];
    if (!wp.metadata) {
      violations.push({
        standard: std,
        field: `cosmosCoinWrapperPathsToAdd[${i}].metadata`,
        message: `Cosmos coin wrapper path is missing PathMetadata entirely. MUST have metadata: { uri, customData }.`,
        fix: `Add metadata: { uri: "ipfs://METADATA_WRAPPER_${wp.denom || '<DENOM>'}", customData: "" }.`
      });
    } else if (isFakeOrMissingUri(wp.metadata?.uri) && !hasInlineCustomData(wp.metadata)) {
      violations.push({
        standard: std,
        field: `cosmosCoinWrapperPathsToAdd[${i}].metadata.uri`,
        message: `Cosmos coin wrapper path metadata.uri is missing or is a fake placeholder, and metadata.customData does not carry inline JSON metadata.`,
        fix: `Set metadata.uri to a placeholder like "ipfs://METADATA_WRAPPER_${wp.denom || '<DENOM>'}", a real uploaded URI, or stash inline JSON metadata in metadata.customData.`
      });
    }
    if ('image' in (wp.metadata || {})) {
      violations.push({
        standard: std,
        field: `cosmosCoinWrapperPathsToAdd[${i}].metadata.image`,
        message: `cosmosCoinWrapperPathsToAdd[${i}].metadata.image is not a valid field. PathMetadata only has { uri, customData }.`,
        fix: `Remove metadata.image and place the image field inside the JSON blob hosted at metadata.uri.`
      });
    }
  }

  return violations;
}

// ============================================================
// Common: Approval Tracking Fields (approvalAmounts / maxNumTransfers)
// ============================================================

const TRACKING_REQUIRED_FIELDS: Record<string, string[]> = {
  approvalAmounts: [
    'overallApprovalAmount',
    'perToAddressApprovalAmount',
    'perFromAddressApprovalAmount',
    'perInitiatedByAddressApprovalAmount',
    'amountTrackerId',
    'resetTimeIntervals'
  ],
  maxNumTransfers: [
    'overallMaxNumTransfers',
    'perToAddressMaxNumTransfers',
    'perFromAddressMaxNumTransfers',
    'perInitiatedByAddressMaxNumTransfers',
    'amountTrackerId',
    'resetTimeIntervals'
  ]
};

const TRACKING_REQUIRED_ENTRIES: ReadonlyArray<readonly [string, readonly string[]]> = Object.entries(TRACKING_REQUIRED_FIELDS);

function verifyApprovalTrackingFields(value: any): StandardViolation[] {
  const violations: StandardViolation[] = [];
  const approvals = value.collectionApprovals || [];

  for (let aIdx = 0; aIdx < approvals.length; aIdx++) {
    const approval = approvals[aIdx];
    const criteria = approval.approvalCriteria;
    if (!criteria) continue;

    for (let eIdx = 0; eIdx < TRACKING_REQUIRED_ENTRIES.length; eIdx++) {
      const [field, requiredKeys] = TRACKING_REQUIRED_ENTRIES[eIdx];
      const obj = criteria[field];
      if (!obj || typeof obj !== 'object') continue;

      let missing: string[] | null = null;
      for (let kIdx = 0; kIdx < requiredKeys.length; kIdx++) {
        const k = requiredKeys[kIdx];
        if (!(k in obj)) {
          if (missing === null) missing = [k];
          else missing.push(k);
        }
      }
      if (missing !== null) {
        violations.push({
          standard: 'Common',
          field: `collectionApprovals[${approval.approvalId}].approvalCriteria.${field}`,
          message: `Incomplete ${field}: missing required fields [${missing.join(', ')}]. All fields must be present — use "0" for unused limits and {startTime: "0", intervalLength: "0"} for resetTimeIntervals.`
        });
      }

      // Check resetTimeIntervals sub-fields
      if (obj.resetTimeIntervals && typeof obj.resetTimeIntervals === 'object') {
        if (!('startTime' in obj.resetTimeIntervals) || !('intervalLength' in obj.resetTimeIntervals)) {
          violations.push({
            standard: 'Common',
            field: `collectionApprovals[${approval.approvalId}].approvalCriteria.${field}.resetTimeIntervals`,
            message: `resetTimeIntervals must have both "startTime" and "intervalLength" — use "0" for no time intervals.`
          });
        }
      }
    }
  }

  return violations;
}

// ============================================================
// Main Entry Point
// ============================================================

/**
 * Verify that a collection transaction satisfies all deterministic
 * requirements for its declared standards.
 *
 * Runs with 0 AI tokens — pure structural validation.
 *
 * @param transaction - The full transaction object (with messages array)
 * @param onChainCollection - Optional prior on-chain state. Required for
 *   accurate verification of update transactions — the chain ignores
 *   `defaultBalances` and `invariants` on MsgUpdateCollection, so those
 *   fields are absent from the tx body even though the checks below
 *   depend on them. When supplied, we splice the on-chain values onto
 *   the verification view so every downstream check runs against the
 *   full effective collection state.
 * @returns VerificationResult with violations and checked standards
 */
export function verifyStandardsCompliance(
  transaction: any,
  onChainCollection?: any
): VerificationResult {
  // normalizeForReview unwraps tx/msg wrappers, mirrors aliasPaths field
  // names, and converts all numeric fields to bigints via the Msg class's
  // registered .convert(BigIntify). Every downstream check here assumes
  // that normalized shape. Idempotent — safe to run on already-normalized
  // input (reviewCollection pipeline) or raw input (direct callers like
  // the builders test suite).
  const normalized = normalizeForReview(transaction);
  return verifyStandardsComplianceNormalized(normalized, onChainCollection);
}

/**
 * Internal fast path for callers (such as `reviewCollection`) that have already
 * normalized the input via `normalizeForReview`.
 * @internal
 */
export function verifyStandardsComplianceNormalized(
  normalized: any,
  onChainCollection?: any
): VerificationResult {
  let value: any = normalized && typeof normalized === 'object' ? normalized : null;
  if (!value) {
    return {
      valid: false,
      violations: [{ standard: 'Common', field: 'messages', message: 'Transaction has no messages.' }],
      standardsChecked: []
    };
  }

  // For update transactions, overlay on-chain create-only fields onto
  // the verification view. If the caller didn't supply on-chain state,
  // the per-field checks already short-circuit via isUpdateTransaction()
  // so they don't fire spurious "missing default" errors — see
  // verifyCommonMintRules() and ses_1ps5eu91pxxa for the motivating case.
  if (isUpdateTransaction(value) && onChainCollection && typeof onChainCollection === 'object') {
    const chainValue =
      (onChainCollection as any)?.messages?.[0]?.value ||
      (onChainCollection as any)?.messages?.[0] ||
      onChainCollection;
    value = {
      ...value,
      defaultBalances: value.defaultBalances ?? chainValue?.defaultBalances,
      invariants: value.invariants ?? chainValue?.invariants
    };
  }

  const standards = getStandards(value);
  const violations: StandardViolation[] = [];
  const standardsChecked: string[] = [];

  // Always run common checks
  violations.push(...verifyCommonMintRules(value));
  violations.push(...verifyApprovalMetadata(value));
  violations.push(...verifyReservedSymbols(value));
  violations.push(...verifyMetadataPlaceholders(value));
  violations.push(...verifyApprovalTrackingFields(value));
  standardsChecked.push(
    'Common (mint rules)',
    'Common (approval metadata)',
    'Common (reserved symbols)',
    'Common (metadata quality)',
    'Common (approval tracking)'
  );

  const standardsCheckedSet = new Set<string>(standardsChecked);

  // Run per-standard validators
  for (const std of standards) {
    const canonical = STANDARD_ALIASES[std];
    if (canonical && STANDARD_VALIDATORS[canonical]) {
      violations.push(...STANDARD_VALIDATORS[canonical](value));
      if (!standardsCheckedSet.has(canonical)) {
        standardsCheckedSet.add(canonical);
        standardsChecked.push(canonical);
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations,
    standardsChecked
  };
}

/**
 * Format verification results as a human-readable string for error display.
 */
export function formatVerificationResult(result: VerificationResult): string {
  if (result.valid) {
    return `Standards verification PASSED. Checked: ${result.standardsChecked.join(', ')}.`;
  }

  const lines: string[] = [];
  lines.push(`Standards verification FAILED — ${result.violations.length} violation(s) found.`);
  lines.push(`Standards checked: ${result.standardsChecked.join(', ')}.`);
  lines.push('');

  for (const v of result.violations) {
    lines.push(`[${v.standard}] ${v.field}: ${v.message}`);
    if (v.fix) {
      lines.push(`  Fix: ${v.fix}`);
    }
  }

  return lines.join('\n');
}
