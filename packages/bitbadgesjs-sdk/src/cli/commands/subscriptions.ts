/**
 * `bitbadges-cli subscriptions` — end-user & operator surface for Subscriptions v1 & v2.
 *
 *   subscriptions list             — list all tiers (+ v2 upgrade paths, trials, add-ons, seat top-ups)
 *   subscriptions status           — per-tier owned access, v2 unified access verification, seats & billingPeriodId
 *   subscriptions claim            — single MsgTransferTokens via the faucet (supports --recipient & --seats)
 *   subscriptions enable-renewal   — v1 MsgUpdateUserApprovals (add recurring consent, preserving unrelated approvals)
 *   subscriptions cancel           — granular 1-tx MsgDeleteIncomingApproval (v1) or MsgRevokeCoinPullAllowance (v2)
 *   subscriptions subscribe        — multi-msg: claim + renewal consent (v1) OR claim + MsgGrantCoinPullAllowance (v2)
 *   subscriptions upgrade          — v2 atomic 1-tx mid-period upgrade (RequiredTokenSurrender + proration + CAS)
 *   subscriptions downgrade        — v2 atomic 1-tx scheduled end-of-period downgrade (Revoke + Grant at T_end + 1)
 *   subscriptions add-seats        — v2 B2B mid-cycle prorated seat addition (LINEAR_CEIL)
 *   subscriptions grant-pull       — v2 MsgGrantCoinPullAllowance (zero-float direct pull + grace window + beneficiary)
 *   subscriptions revoke-pull      — v2 MsgRevokeCoinPullAllowance (1-tx instant kill switch)
 *   subscriptions charge-due       — operator runner for due v1 recurring approvals (or v2 pull allowances)
 *
 * Creator-side construction lives at `bb build subscription`.
 */

import { Command } from 'commander';
import { resolveApprovalId } from '../utils/approval-id-options.js';
import {
  addIndexerNetworkOptions as addNetworkFlags,
  addIndexerOutputOptions as addOutputFlags,
  callIndexer as callApi,
  emitIndexerResult as emit,
  emitIndexerError as emitError,
  type IndexerNetworkFlags as NetworkFlags,
  type IndexerOutputFlags as OutputFlags
} from '../utils/indexer-options.js';
import { requireBb1Address, requireBb1AddressStrict } from '../utils/address.js';
import { addDeployOptions, runEmitOrDeploy } from '../utils/deploy-options.js';
import { normalizeCollection } from '../utils/collection-options.js';
import {
  doesCollectionFollowSubscriptionProtocol,
  isSubscriptionFaucetApproval,
  isUserRecurringApproval,
  isUserRecurringApprovalForTier,
  getNextChargeTime,
  getSubscriptionAccessStatus,
  getSubscriptionRenewalConsentStatus,
  userRecurringApproval
} from '../../core/subscriptions.js';
import {
  buildAddSeatsV2Tx,
  buildMsgDeleteIncomingApproval,
  buildMsgExecuteCoinPullAllowance,
  buildMsgGrantCoinPullAllowance,
  buildMsgRevokeCoinPullAllowance,
  buildScheduleDowngradeV2Tx,
  buildSubscribeV2Tx,
  buildUpgradeV2Tx,
  calculateRecommendedMaxAmountPerPeriod,
  calculateSeatAddProration,
  computeBillingPeriodId,
  computeRemainingWindow,
  computeUpgradeQuote,
  DEFAULT_CHARGE_WINDOW_BEFORE_MS,
  DEFAULT_GRACE_WINDOW_AFTER_MS,
  detectSubscriptionVersion,
  isSubscriptionV2AddOnApproval,
  isSubscriptionV2CouponApproval,
  isSubscriptionV2FaucetApproval,
  isSubscriptionV2SeatTopUpApproval,
  isSubscriptionV2TrialApproval,
  isSubscriptionV2UpgradeApproval,
  verifySubscriptionAccess
} from '../../core/subscriptions-v2.js';
import { getBalanceForIdAndTime } from '../../core/balances.js';
import { UintRangeArray } from '../../core/uintRanges.js';
import { BalanceDoc } from '../../api-indexer/docs-types/docs.js';
import { UserIncomingApproval } from '../../core/approvals.js';
import { BigIntify } from '../../common/string-numbers.js';

/**
 * Parse a non-negative integer CLI flag into a bigint.
 */
function parseNonNegativeIntFlag(value: string | undefined, flagName: string): bigint {
  const raw = (value ?? '0').trim();
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${flagName} must be a non-negative integer, got "${value}".`);
  }
  return BigInt(raw);
}

function parsePositiveIntFlag(value: string | undefined, flagName: string, fallback?: bigint): bigint {
  if (value === undefined && fallback !== undefined) return fallback;
  const parsed = parseNonNegativeIntFlag(value, flagName);
  if (parsed <= 0n) {
    throw new Error(`${flagName} must be a positive integer (>= 1), got "${value}".`);
  }
  return parsed;
}

async function fetchCollection(collectionId: string, opts: NetworkFlags): Promise<any> {
  return normalizeCollection(await callApi('GET', `/collection/${encodeURIComponent(collectionId)}`, opts));
}

async function fetchUserBalances(collectionId: string, address: string, opts: NetworkFlags): Promise<any> {
  const path = `/collection/${encodeURIComponent(collectionId)}/balance/${encodeURIComponent(address)}`;
  return callApi('POST', path, opts, {});
}

async function fetchIncomingApprovals(collectionId: string, address: string, opts: NetworkFlags): Promise<any[]> {
  const balances = await fetchUserBalances(collectionId, address, opts);
  const approvals = balances?.balance?.incomingApprovals ?? balances?.incomingApprovals;
  if (!Array.isArray(approvals))
    throw new Error('Balance response omitted incoming approval state. Retry the lookup before changing recurring consent.');
  const identities = new Set<string>();
  for (const approval of approvals) {
    const rangesValid = ['tokenIds', 'transferTimes', 'ownershipTimes'].every(
      (key) =>
        Array.isArray(approval?.[key]) &&
        approval[key].every(
          (range: any) =>
            /^\d+$/.test(String(range?.start)) &&
            /^\d+$/.test(String(range?.end)) &&
            BigInt(range.start) <= BigInt(range.end)
        )
    );
    if (
      !approval ||
      typeof approval.approvalId !== 'string' ||
      !approval.approvalId ||
      typeof approval.fromListId !== 'string' ||
      !approval.fromListId ||
      typeof approval.initiatedByListId !== 'string' ||
      !approval.initiatedByListId ||
      !rangesValid
    ) {
      throw new Error('Malformed incoming approval state. Re-read valid approval state before changing recurring consent.');
    }
    if (identities.has(approval.approvalId))
      throw new Error('Duplicate incoming approval identities. Resolve the ambiguity before changing recurring consent.');
    identities.add(approval.approvalId);
  }
  return approvals;
}

function validateOrExit(collection: any, ctx: string): void {
  if (!collection) throw new Error(`Collection not found while running ${ctx}. Re-read the collection before retrying.`);
  if (!doesCollectionFollowSubscriptionProtocol(collection)) {
    throw new Error(
      `Collection is not a valid Subscriptions collection (failed in ${ctx}). Inspect the collection and choose a supported standard action.`
    );
  }
}

function listFaucets(collection: any): any[] {
  return (collection.collectionApprovals ?? []).filter(
    (a: any) => isSubscriptionFaucetApproval(a) || isSubscriptionV2FaucetApproval(a)
  );
}

function getFaucetUnitPriceAndDenom(faucet: any): { unitPrice: bigint; denom: string; intervalMs: bigint } {
  const coinTransfers = faucet.approvalCriteria?.coinTransfers ?? [];
  const unitPrice = coinTransfers.reduce(
    (acc: bigint, ct: any) => acc + (ct.coins ?? []).reduce((s: bigint, c: any) => s + BigInt(c.amount), 0n),
    0n
  );
  const denom = coinTransfers[0]?.coins?.[0]?.denom ?? 'ubadge';
  const intervalMs = BigInt(faucet.approvalCriteria?.predeterminedBalances?.incrementedBalances?.durationFromTimestamp ?? 0);
  return { unitPrice, denom, intervalMs };
}

function pickFaucet(faucets: any[], tier: string | undefined, ctx: string): any {
  if (faucets.length === 0) {
    throw new Error(`Collection has no subscription faucet approvals (${ctx}).`);
  }
  if (!tier) {
    if (faucets.length > 1) {
      const available = faucets.map((f: any) => f.approvalId).join(', ');
      throw new Error(`Collection has ${faucets.length} tiers; pass --tier <approvalId> to pick one. Available: ${available}`);
    }
    return faucets[0];
  }
  const match = faucets.find(
    (f: any) => f.approvalId === tier || String(f.tokenIds?.[0]?.start) === String(tier)
  );
  if (!match) {
    const available = faucets.map((f: any) => f.approvalId).join(', ');
    throw new Error(`No faucet approval matching "${tier}". Available: ${available}`);
  }
  return match;
}

interface MsgTransferTokensEnvelope {
  typeUrl: '/tokenization.MsgTransferTokens';
  value: Record<string, unknown>;
}

function buildClaimMsg(
  creator: string,
  collectionId: string,
  faucetApproval: any,
  recipient = creator,
  seats = 1n
): MsgTransferTokensEnvelope {
  const precalculationOptions = seats > 1n ? { scalingMultiplier: seats.toString() } : undefined;
  return {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator,
      collectionId: String(collectionId),
      transfers: [
        {
          from: 'Mint',
          toAddresses: [recipient],
          balances: [],
          precalculateBalancesFromApproval: {
            approvalId: faucetApproval.approvalId,
            approvalLevel: 'collection',
            approverAddress: '',
            version: String(faucetApproval.version ?? '0'),
            ...(precalculationOptions ? { precalculationOptions } : {})
          },
          prioritizedApprovals: [
            {
              approvalId: faucetApproval.approvalId,
              approvalLevel: 'collection',
              approverAddress: '',
              version: String(faucetApproval.version ?? '0')
            }
          ],
          onlyCheckPrioritizedCollectionApprovals: true,
          onlyCheckPrioritizedOutgoingApprovals: false,
          onlyCheckPrioritizedIncomingApprovals: false,
          memo: ''
        }
      ]
    }
  };
}

interface MsgUpdateUserApprovalsEnvelope {
  typeUrl: '/tokenization.MsgUpdateUserApprovals';
  value: Record<string, unknown>;
}

function stripFeEnrichmentFromApproval(approval: any): any {
  if (!approval || typeof approval !== 'object') return approval;
  const { fromList: _f, initiatedByList: _i, details: _d, ...rest } = approval;
  return rest;
}

function buildUpdateApprovalsMsg(
  creator: string,
  collectionId: string,
  incomingApprovals: unknown[]
): MsgUpdateUserApprovalsEnvelope {
  return {
    typeUrl: '/tokenization.MsgUpdateUserApprovals',
    value: {
      creator,
      collectionId: String(collectionId),
      updateIncomingApprovals: true,
      incomingApprovals: incomingApprovals.map(stripFeEnrichmentFromApproval)
    }
  };
}

// ── subscriptions (parent) ────────────────────────────────────────────────

export const subscriptionsCommand = new Command('subscriptions').description(
  'End-user & operator surface for Subscriptions v1 & v2 — list tiers, check status, subscribe, upgrade, downgrade, add seats, manage pull allowances, cancel, and charge-due. Build new via `bb build subscription`.'
);

// ── subscriptions list ───────────────────────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('list')
      .description('List all subscription tiers in a collection (plus v2 upgrade paths, trials, add-ons, and seat top-ups).')
      .argument('<collection-id>', 'Subscription collection ID')
  )
).action(async (collectionId: string, opts: NetworkFlags & OutputFlags) => {
  try {
    const collection = await fetchCollection(collectionId, opts);
    validateOrExit(collection, 'subscriptions list');
    const version = detectSubscriptionVersion(collection) ?? '1';
    const faucets = listFaucets(collection);
    const tiers = faucets.map((f: any) => {
      const coinTransfer = f.approvalCriteria?.coinTransfers?.[0];
      const incremented = f.approvalCriteria?.predeterminedBalances?.incrementedBalances;
      return {
        approvalId: f.approvalId,
        recipient: coinTransfer?.to ?? '',
        coins: (coinTransfer?.coins ?? []).map((c: any) => ({
          denom: c.denom,
          amount: BigInt(c.amount).toString()
        })),
        intervalMs: BigInt(incremented?.durationFromTimestamp ?? 0).toString(),
        tokenIds: (f.tokenIds ?? []).map((r: any) => ({
          start: BigInt(r.start).toString(),
          end: BigInt(r.end).toString()
        })),
        ...(incremented?.allowAmountScaling
          ? {
              seatsEnabled: true,
              maxSeats: BigInt(incremented.maxScalingMultiplier ?? 0).toString()
            }
          : {})
      };
    });

    if (version === '2') {
      const approvals = collection.collectionApprovals ?? [];
      const upgradePaths = approvals.filter((a: any) => isSubscriptionV2UpgradeApproval(a)).map((a: any) => ({
        approvalId: a.approvalId,
        fromTokenId: BigInt(a.approvalCriteria?.requiredTokenSurrenders?.[0]?.tokenIds?.[0]?.start ?? 0).toString(),
        toTokenId: BigInt(a.tokenIds?.[0]?.start ?? 0).toString(),
        prorationMode: a.approvalCriteria?.coinTransfers?.[0]?.prorationMode ?? 'TIME_PRORATION_MODE_UNSPECIFIED'
      }));
      const trials = approvals.filter((a: any) => isSubscriptionV2TrialApproval(a)).map((a: any) => ({
        approvalId: a.approvalId,
        tokenId: BigInt(a.tokenIds?.[0]?.start ?? 0).toString(),
        durationMs: BigInt(a.approvalCriteria?.predeterminedBalances?.incrementedBalances?.durationFromTimestamp ?? 0).toString()
      }));
      const addOns = approvals.filter((a: any) => isSubscriptionV2AddOnApproval(a)).map((a: any) => ({
        approvalId: a.approvalId,
        tokenId: BigInt(a.tokenIds?.[0]?.start ?? 0).toString()
      }));
      const seatTopUps = approvals.filter((a: any) => isSubscriptionV2SeatTopUpApproval(a)).map((a: any) => ({
        approvalId: a.approvalId,
        tokenId: BigInt(a.tokenIds?.[0]?.start ?? 0).toString(),
        maxSeats: BigInt(a.approvalCriteria?.predeterminedBalances?.incrementedBalances?.maxScalingMultiplier ?? 0).toString()
      }));
      const coupons = approvals.filter((a: any) => isSubscriptionV2CouponApproval(a)).map((a: any) => ({
        approvalId: a.approvalId,
        tokenId: BigInt(a.tokenIds?.[0]?.start ?? 0).toString()
      }));
      emit({ collectionId: String(collectionId), version, tiers, upgradePaths, trials, addOns, seatTopUps, coupons }, opts);
      return;
    }

    emit({ collectionId: String(collectionId), tiers }, opts);
  } catch (err) {
    emitError(err);
  }
});

// ── subscriptions status ─────────────────────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('status')
      .description(
        'Per-tier owned access, seat counts, billingPeriodId, and renewal consent (supports v1 & v2). Failed lookups return an error.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--address <a>', 'Address to query (bb1.../0x — auto-normalized)')
  )
).action(async (collectionId: string, opts: NetworkFlags & OutputFlags & { address: string }) => {
  try {
    const address = requireBb1Address(opts.address, '--address');
    const collection = await fetchCollection(collectionId, opts);
    validateOrExit(collection, 'subscriptions status');
    const version = detectSubscriptionVersion(collection) ?? '1';
    const faucets = listFaucets(collection);

    const response = await fetchUserBalances(String(collectionId), address, opts);
    const state = response?.balance ?? response;
    if (!Array.isArray(state?.balances) || !Array.isArray(state?.incomingApprovals)) {
      throw new Error(
        'Subscription status is unavailable: balance response omitted ownership or recurring approval state. Retry the lookup.'
      );
    }
    const userBalances = state.balances;
    const userIncomingApprovals = state.incomingApprovals.map((approval: any) =>
      new UserIncomingApproval(approval).convert(BigIntify)
    );
    const pullAllowances = Array.isArray(state?.pullAllowances) ? state.pullAllowances : [];
    const now = BigInt(Date.now());

    const tiers = faucets.map((faucet: any) => {
      const tokenId = BigInt(faucet.tokenIds?.[0]?.start ?? 1);
      const access = getSubscriptionAccessStatus(tokenId, userBalances, now);

      const matchingApprovals = userIncomingApprovals.filter((a: any) => isUserRecurringApproval(a, faucet));
      const futureApproval =
        matchingApprovals.find((a: any) => getSubscriptionRenewalConsentStatus(faucet, a, now) === 'recorded') ??
        matchingApprovals[0];
      const hasFutureApproval = !!futureApproval;
      const renewalConsentStatus = getSubscriptionRenewalConsentStatus(faucet, futureApproval, now);

      const incremented = futureApproval?.approvalCriteria?.predeterminedBalances?.incrementedBalances;
      const nextCharge =
        incremented && renewalConsentStatus === 'recorded'
          ? getNextChargeTime(futureApproval.approvalCriteria?.predeterminedBalances)
          : null;

      return {
        approvalId: faucet.approvalId,
        status: access.status,
        isSubscribed: access.isSubscribed,
        subscribedTimes: access.subscribedTimes?.map((r) => ({ start: r.start.toString(), end: r.end.toString() })),
        currentAccessEndsAt: access.currentAccessEndsAt?.toString() ?? null,
        futureAccessTimes: access.futureAccessTimes?.map((r) => ({ start: r.start.toString(), end: r.end.toString() })),
        nextAccessStartsAt: access.nextAccessStartsAt?.toString() ?? null,
        hasFutureApproval,
        renewalConsentStatus,
        nextChargeTime: nextCharge ? nextCharge.toString() : null
      };
    });

    const unified = verifySubscriptionAccess({
      collectionId,
      beneficiary: address,
      balances: userBalances,
      collection,
      pullAllowances,
      atTimeMs: now
    });

    emit(
      {
        collectionId: String(collectionId),
        address,
        version,
        access: {
          active: unified.active,
          lifecycleState: unified.lifecycleState,
          tierTokenId: unified.tierTokenId?.toString() ?? null,
          trialTokenId: unified.trialTokenId?.toString() ?? null,
          isTrial: unified.isTrial,
          seats: unified.seats.toString(),
          activeAddOns: unified.activeAddOns.map((id) => id.toString()),
          periodEnd: unified.periodEnd?.toString() ?? null,
          billingPeriodId: unified.billingPeriodId,
          inGraceWindow: unified.inGraceWindow,
          graceWindowEndsAt: unified.graceWindowEndsAt?.toString() ?? null,
          activePullAllowanceIds: unified.activePullAllowanceIds
        },
        tiers
      },
      opts
    );
  } catch (err) {
    emitError(err);
  }
});

// ── subscriptions claim ──────────────────────────────────────────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('claim')
        .description(
          'Emit MsgTransferTokens for a single subscription claim via the faucet (supports --recipient gifting & v2 --seats). Pipe to `bb deploy`.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber/payer address (bb1.../0x — auto-normalized)')
        .option('--tier <approvalId>', 'Which faucet to claim from (required for multi-tier collections)')
        .option('--recipient <address>', 'Optional beneficiary address (defaults to --creator; enables gifting/sponsored seats)')
        .option('--seats <n>', 'Number of seats to mint (requires allowAmountScaling on v2 tier)', '1')
    )
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags & OutputFlags & { creator: string; tier?: string; recipient?: string; seats?: string }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const recipient = opts.recipient ? requireBb1AddressStrict(opts.recipient, '--recipient') : creator;
      const seats = parsePositiveIntFlag(opts.seats, '--seats', 1n);
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions claim');
      const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions claim');
      if (seats > 1n && !faucet.approvalCriteria?.predeterminedBalances?.incrementedBalances?.allowAmountScaling) {
        throw new Error(`Tier "${faucet.approvalId}" does not have per-seat scaling (allowAmountScaling) enabled.`);
      }
      await runEmitOrDeploy(buildClaimMsg(creator, String(collectionId), faucet, recipient, seats), opts, {
        emit: (m) => emit(m, opts),
        expectedAddress: creator
      });
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions claim 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions claim 28 --creator bb1org...xyz --recipient bb1employee...xyz --tier subscription-tier-2 --seats 5 | bb deploy
`
);

// ── subscriptions enable-renewal ─────────────────────────────────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('enable-renewal')
        .description(
          'Emit MsgUpdateUserApprovals adding the v1 user recurring approval so the faucet can auto-mint each interval. Pipe to `bb deploy`. Preserves other recurring approvals on the same user/collection.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
        .option('--tier <approvalId>', 'Which faucet to renew (required for multi-tier collections)')
        .option('--tip <ubadge>', 'Optional tip per interval on top of the base subscription amount (in base denom units)', '0')
        .option('--approval-id <id>', 'Override the auto-generated recurring-approval id (random hex by default)')
    )
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags & OutputFlags & { creator: string; tier?: string; tip?: string; approvalId?: string }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions enable-renewal');
      const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions enable-renewal');

      const tip = parseNonNegativeIntFlag(opts.tip, '--tip');
      const denom = faucet.approvalCriteria?.coinTransfers?.[0]?.coins?.[0]?.denom ?? 'ubadge';
      const newApproval = userRecurringApproval({
        subscriptionApproval: faucet,
        firstIntervalStartTime: BigInt(Date.now()),
        ubadgeTipAmount: tip,
        transferTimes: UintRangeArray.FullRanges(),
        approvalId: resolveApprovalId(opts),
        tokenIds: faucet.tokenIds,
        denom
      });

      const existing = await fetchIncomingApprovals(String(collectionId), creator, opts);
      const otherApprovals = existing.filter((a: any) => !isUserRecurringApprovalForTier(a, faucet));
      if (otherApprovals.some((approval) => approval.approvalId === newApproval.approvalId)) {
        throw new Error('Approval ID already belongs to unrelated consent. Choose a different --approval-id and rebuild.');
      }

      await runEmitOrDeploy(
        buildUpdateApprovalsMsg(creator, String(collectionId), [...otherApprovals, newApproval]),
        opts,
        { emit: (m) => emit(m, opts), expectedAddress: creator }
      );
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions enable-renewal 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions enable-renewal 28 --creator bb1subscriber...xyz --tier pro-tier --tip 1000 | bb deploy
`
);

// ── subscriptions cancel (granular 1-tx v1 MsgDeleteIncomingApproval + v2 MsgRevokeCoinPullAllowance) ──

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('cancel')
        .description(
          'Cancel auto-renewal without revoking already-paid access: emits granular 1-tx MsgDeleteIncomingApproval (v1) or MsgRevokeCoinPullAllowance (v2 with --allowance-id). Pipe to `bb deploy`.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
        .option('--tier <approvalId>', 'Which faucet to cancel (required for multi-tier v1 collections)')
        .option('--allowance-id <id>', 'Subscriptions v2 CoinPullAllowance ID to revoke via MsgRevokeCoinPullAllowance')
    )
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags & OutputFlags & { creator: string; tier?: string; allowanceId?: string }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');

      // v2 1-tx revocation path
      if (opts.allowanceId) {
        const msg = buildMsgRevokeCoinPullAllowance({
          subscriber: creator,
          collectionId,
          allowanceId: opts.allowanceId
        });
        await runEmitOrDeploy(msg, opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
        return;
      }

      // v1 granular 1-tx MsgDeleteIncomingApproval path (fixes BB-143 whole-list overwrite!)
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions cancel');
      const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions cancel');

      const existing = await fetchIncomingApprovals(String(collectionId), creator, opts);
      const matching = existing.filter((a: any) => isUserRecurringApprovalForTier(a, faucet));
      if (matching.length === 0) {
        process.stderr.write(
          'Warning: no matching user recurring approval found for this tier — cancel is a no-op.\n'
        );
        emit({ collectionId: String(collectionId), noop: true, messages: [] }, opts);
        return;
      }

      const deleteMsgs = matching.map((a: any) =>
        buildMsgDeleteIncomingApproval({
          creator,
          collectionId,
          approvalId: a.approvalId
        })
      );

      if (deleteMsgs.length === 1) {
        await runEmitOrDeploy(deleteMsgs[0], opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
      } else {
        emit({ messages: deleteMsgs }, opts);
      }
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions cancel 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions cancel 28 --creator bb1subscriber...xyz --allowance-id pull-pro-1 | bb deploy
`
);

// ── subscriptions subscribe (multi-msg v1 + v2) ──────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('subscribe')
      .description(
        'Multi-msg: claim + renewal consent in one wrapper. Automatically uses v2 [MsgTransferTokens, MsgGrantCoinPullAllowance] on v2 collections (or with --v2), and v1 [MsgTransferTokens, MsgUpdateUserApprovals] on v1 collections.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
      .option('--tier <approvalId>', 'Which faucet to subscribe to (required for multi-tier collections)')
      .option('--tip <ubadge>', 'Optional tip / maxExecutorFee per interval in base denom units', '0')
      .option('--approval-id <id>', 'Override the auto-generated v1 recurring-approval id or v2 allowanceId')
      .option('--v2', 'Force Subscriptions v2 CoinPullAllowance flow even on v1-shaped collections', false)
      .option('--beneficiary <address>', 'v2 optional beneficiary address (defaults to --creator; B2B sponsored seats)')
      .option('--seats <n>', 'v2 number of seats to mint & renew', '1')
      .option('--grace-window-ms <ms>', 'v2 post-expiry dunning grace window in ms', DEFAULT_GRACE_WINDOW_AFTER_MS.toString())
      .option('--valid-until-ms <ms>', 'v2 pull allowance expiration timestamp in Unix ms (0 = no expiry)', '0')
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags &
      OutputFlags & {
        creator: string;
        tier?: string;
        tip?: string;
        approvalId?: string;
        v2?: boolean;
        beneficiary?: string;
        seats?: string;
        graceWindowMs?: string;
        validUntilMs?: string;
      }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions subscribe');
      const version = detectSubscriptionVersion(collection) ?? '1';
      const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions subscribe');

      if (opts.v2 || version === '2') {
        const beneficiary = opts.beneficiary ? requireBb1AddressStrict(opts.beneficiary, '--beneficiary') : creator;
        const seats = parsePositiveIntFlag(opts.seats, '--seats', 1n);
        const maxExecutorFee = parseNonNegativeIntFlag(opts.tip, '--tip');
        const graceWindowAfterMs = parseNonNegativeIntFlag(opts.graceWindowMs, '--grace-window-ms');
        const validUntilMs = parseNonNegativeIntFlag(opts.validUntilMs, '--valid-until-ms');
        const { unitPrice, intervalMs } = getFaucetUnitPriceAndDenom(faucet);
        const now = BigInt(Date.now());
        const chargeWindowBeforeMs =
          intervalMs > 0n && intervalMs < DEFAULT_CHARGE_WINDOW_BEFORE_MS ? intervalMs : DEFAULT_CHARGE_WINDOW_BEFORE_MS;
        const { maxAmountPerPeriod } = calculateRecommendedMaxAmountPerPeriod({
          unitPrice,
          quantity: seats,
          maxExecutorFee
        });
        const allowanceId = resolveApprovalId(opts);

        const tx = buildSubscribeV2Tx({
          subscriber: creator,
          beneficiary,
          collectionId,
          approvalId: faucet.approvalId,
          approvalVersion: faucet.version ?? 0n,
          quantity: seats,
          pullAllowance: {
            allowanceId,
            maxAmountPerPeriod,
            startTimeMs: now + intervalMs,
            chargeWindowBeforeMs,
            graceWindowAfterMs,
            validUntilMs,
            maxExecutorFee
          }
        });
        emit(tx, opts);
        return;
      }

      // v1 backwards-compatible path
      const claim = buildClaimMsg(creator, String(collectionId), faucet);
      const tip = parseNonNegativeIntFlag(opts.tip, '--tip');
      const denom = faucet.approvalCriteria?.coinTransfers?.[0]?.coins?.[0]?.denom ?? 'ubadge';
      const newApproval = userRecurringApproval({
        subscriptionApproval: faucet,
        firstIntervalStartTime: BigInt(Date.now()),
        ubadgeTipAmount: tip,
        transferTimes: UintRangeArray.FullRanges(),
        approvalId: resolveApprovalId(opts),
        tokenIds: faucet.tokenIds,
        denom
      });
      const existing = await fetchIncomingApprovals(String(collectionId), creator, opts);
      const otherApprovals = existing.filter((a: any) => !isUserRecurringApprovalForTier(a, faucet));
      if (otherApprovals.some((approval) => approval.approvalId === newApproval.approvalId)) {
        throw new Error('Approval ID already belongs to unrelated consent. Choose a different --approval-id and rebuild.');
      }
      const enableRenewal = buildUpdateApprovalsMsg(creator, String(collectionId), [...otherApprovals, newApproval]);

      emit({ messages: [claim, enableRenewal] }, opts);
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions subscribe 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions subscribe 28 --creator bb1subscriber...xyz --tier subscription-tier-2 --v2 --seats 5 | bb deploy
`
);

// ── subscriptions upgrade (v2 atomic mid-period upgrade) ─────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('upgrade')
      .description(
        'Subscriptions v2: atomic 1-tx mid-period tier upgrade using RequiredTokenSurrender + TimeProrationMode + expectedMaxEndTime CAS guard (with optional atomic pull allowance swap). Use --dry-run to inspect the exact BigInt proration quote.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
      .requiredOption('--to-tier <approvalId>', 'Target tier approvalId or token ID to upgrade into')
      .option('--from-tier <approvalId>', 'Source tier approvalId or token ID (auto-detected from active balance if omitted)')
      .option('--expected-max-end-time <ms>', 'Override CAS expectedMaxEndTime guard (defaults to live periodEnd)')
      .option('--max-payment <amount>', 'Optional slippage cap in base units for the prorated upgrade charge')
      .option('--seats <n>', 'Override seat count being upgraded (defaults to active balance quantity)')
      .option('--revoke-allowance-id <id>', 'Existing pull allowance ID to revoke atomically in the same tx')
      .option('--new-allowance-id <id>', 'New pull allowance ID to grant for the upgraded tier at periodEnd + 1')
      .option('--grace-window-ms <ms>', 'Post-expiry grace window for new pull allowance', DEFAULT_GRACE_WINDOW_AFTER_MS.toString())
      .option('--max-executor-fee <amount>', 'Optional max executor fee for new pull allowance', '0')
      .option('--dry-run', 'Return exact BigInt proration quote & preserved billingPeriodId alongside the unsigned tx', false)
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags &
      OutputFlags & {
        creator: string;
        toTier: string;
        fromTier?: string;
        expectedMaxEndTime?: string;
        maxPayment?: string;
        seats?: string;
        revokeAllowanceId?: string;
        newAllowanceId?: string;
        graceWindowMs?: string;
        maxExecutorFee?: string;
        dryRun?: boolean;
      }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions upgrade');

      const response = await fetchUserBalances(String(collectionId), creator, opts);
      const state = response?.balance ?? response;
      if (!Array.isArray(state?.balances)) {
        throw new Error('Upgrade quote unavailable: balance response omitted user balances.');
      }
      const now = BigInt(Date.now());
      let fromTierRef: string | bigint | undefined = opts.fromTier;
      if (!fromTierRef) {
        const access = verifySubscriptionAccess({
          collectionId,
          beneficiary: creator,
          balances: state.balances,
          collection,
          atTimeMs: now
        });
        if (access.tierTokenId === null) {
          throw new Error('No active paid subscription tier found to upgrade from. Pass --from-tier explicitly if upgrading future access.');
        }
        fromTierRef = access.tierTokenId;
      }

      const seats = opts.seats ? parsePositiveIntFlag(opts.seats, '--seats') : undefined;
      const quote = computeUpgradeQuote({
        collection: { ...collection, collectionId },
        balances: state.balances,
        fromTier: fromTierRef,
        toTier: opts.toTier,
        beneficiary: creator,
        nowMs: now,
        seats
      });

      const expectedMaxEndTime = opts.expectedMaxEndTime
        ? parsePositiveIntFlag(opts.expectedMaxEndTime, '--expected-max-end-time')
        : quote.periodEnd;

      const maxCoinPayment = opts.maxPayment
        ? [{ denom: quote.denom, amount: parseNonNegativeIntFlag(opts.maxPayment, '--max-payment') }]
        : quote.totalAmount > 0n && quote.denom
          ? [{ denom: quote.denom, amount: quote.totalAmount }]
          : undefined;

      let grantPullAllowance:
        | {
            allowanceId: string;
            beneficiary: string;
            approvalId: string;
            maxAmountPerPeriod: bigint;
            quantity: bigint;
            startTimeMs: bigint;
            chargeWindowBeforeMs: bigint;
            graceWindowAfterMs: bigint;
            maxExecutorFee: bigint;
          }
        | undefined;

      if (opts.newAllowanceId) {
        const targetFaucet = pickFaucet(listFaucets(collection), opts.toTier, 'subscriptions upgrade');
        const { unitPrice, intervalMs } = getFaucetUnitPriceAndDenom(targetFaucet);
        const maxExecutorFee = parseNonNegativeIntFlag(opts.maxExecutorFee, '--max-executor-fee');
        const graceWindowAfterMs = parseNonNegativeIntFlag(opts.graceWindowMs, '--grace-window-ms');
        const chargeWindowBeforeMs =
          intervalMs > 0n && intervalMs < DEFAULT_CHARGE_WINDOW_BEFORE_MS ? intervalMs : DEFAULT_CHARGE_WINDOW_BEFORE_MS;
        const { maxAmountPerPeriod } = calculateRecommendedMaxAmountPerPeriod({
          unitPrice,
          quantity: quote.seats,
          maxExecutorFee
        });
        grantPullAllowance = {
          allowanceId: opts.newAllowanceId,
          beneficiary: creator,
          approvalId: targetFaucet.approvalId,
          maxAmountPerPeriod,
          quantity: quote.seats,
          startTimeMs: quote.periodEnd + 1n,
          chargeWindowBeforeMs,
          graceWindowAfterMs,
          maxExecutorFee
        };
      }

      const tx = buildUpgradeV2Tx({
        subscriber: creator,
        collectionId,
        upgradeApprovalId: quote.upgradeApprovalId,
        upgradeApprovalVersion: quote.upgradeApprovalVersion,
        expectedMaxEndTime,
        maxCoinPayment,
        seats: quote.seats,
        revokeAllowanceId: opts.revokeAllowanceId,
        grantPullAllowance
      });

      if (opts.dryRun) {
        emit(
          {
            dryRun: true,
            collectionId: String(collectionId),
            quote: {
              upgradeApprovalId: quote.upgradeApprovalId,
              fromTokenId: quote.fromTokenId.toString(),
              toTokenId: quote.toTokenId.toString(),
              seats: quote.seats.toString(),
              remainingMs: quote.remainingMs.toString(),
              referenceDurationMs: quote.referenceDurationMs.toString(),
              periodEnd: quote.periodEnd.toString(),
              billingPeriodId: quote.billingPeriodId,
              prorationMode: quote.prorationMode,
              denom: quote.denom,
              totalAmount: quote.totalAmount.toString(),
              payouts: quote.payouts.map((p) => ({
                to: p.to,
                denom: p.denom,
                baseAmount: p.baseAmount.toString(),
                proratedAmount: p.proratedAmount.toString(),
                floorApplied: p.floorApplied
              }))
            },
            ...tx
          },
          opts
        );
        return;
      }

      emit(tx, opts);
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions upgrade 28 --creator bb1sub...xyz --to-tier subscription-tier-2 --dry-run
  $ bb subscriptions upgrade 28 --creator bb1sub...xyz --to-tier subscription-tier-2 --revoke-allowance-id pull-basic --new-allowance-id pull-pro | bb deploy
`
);

// ── subscriptions downgrade (v2 atomic scheduled end-of-period downgrade) ─

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('downgrade')
      .description(
        'Subscriptions v2: schedule an atomic end-of-period downgrade ([MsgRevokeCoinPullAllowance, MsgGrantCoinPullAllowance at periodEnd + 1]). Paid higher-tier access remains untouched until periodEnd.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
      .requiredOption('--to-tier <approvalId>', 'Target lower-tier faucet approvalId or token ID')
      .requiredOption('--revoke-allowance-id <id>', 'Existing higher-tier pull allowance ID to revoke')
      .option('--new-allowance-id <id>', 'New pull allowance ID for the lower tier (auto-generated if omitted)')
      .option('--start-time-ms <ms>', 'Explicit lower-tier renewal start timestamp (defaults to active periodEnd + 1)')
      .option('--beneficiary <address>', 'Optional beneficiary address (defaults to --creator)')
      .option('--seats <n>', 'Number of seats on the downgraded tier', '1')
      .option('--grace-window-ms <ms>', 'Post-expiry grace window in ms', DEFAULT_GRACE_WINDOW_AFTER_MS.toString())
      .option('--valid-until-ms <ms>', 'Hard expiration timestamp in Unix ms (0 = none)', '0')
      .option('--max-executor-fee <amount>', 'Optional max executor fee in base units', '0')
      .option('--dry-run', 'Preview schedule metadata alongside the unsigned atomic tx', false)
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags &
      OutputFlags & {
        creator: string;
        toTier: string;
        revokeAllowanceId: string;
        newAllowanceId?: string;
        startTimeMs?: string;
        beneficiary?: string;
        seats?: string;
        graceWindowMs?: string;
        validUntilMs?: string;
        maxExecutorFee?: string;
        dryRun?: boolean;
      }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const beneficiary = opts.beneficiary ? requireBb1AddressStrict(opts.beneficiary, '--beneficiary') : creator;
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions downgrade');
      const targetFaucet = pickFaucet(listFaucets(collection), opts.toTier, 'subscriptions downgrade');

      let currentPeriodEnd: bigint;
      if (opts.startTimeMs) {
        const startTimeMs = parsePositiveIntFlag(opts.startTimeMs, '--start-time-ms');
        if (startTimeMs <= 1n) throw new Error('--start-time-ms must be > 1');
        currentPeriodEnd = startTimeMs - 1n;
      } else {
        const response = await fetchUserBalances(String(collectionId), beneficiary, opts);
        const state = response?.balance ?? response;
        if (!Array.isArray(state?.balances)) {
          throw new Error('Downgrade requires live balances (or explicit --start-time-ms) to anchor next periodEnd + 1.');
        }
        const access = verifySubscriptionAccess({
          collectionId,
          beneficiary,
          balances: state.balances,
          collection,
          atTimeMs: BigInt(Date.now())
        });
        if (access.periodEnd === null) {
          throw new Error('No active subscription period found. Pass --start-time-ms explicitly to schedule a future renewal.');
        }
        currentPeriodEnd = access.periodEnd;
      }

      const seats = parsePositiveIntFlag(opts.seats, '--seats', 1n);
      const maxExecutorFee = parseNonNegativeIntFlag(opts.maxExecutorFee, '--max-executor-fee');
      const graceWindowAfterMs = parseNonNegativeIntFlag(opts.graceWindowMs, '--grace-window-ms');
      const validUntilMs = parseNonNegativeIntFlag(opts.validUntilMs, '--valid-until-ms');
      const { unitPrice, intervalMs } = getFaucetUnitPriceAndDenom(targetFaucet);
      const chargeWindowBeforeMs =
        intervalMs > 0n && intervalMs < DEFAULT_CHARGE_WINDOW_BEFORE_MS ? intervalMs : DEFAULT_CHARGE_WINDOW_BEFORE_MS;
      const { maxAmountPerPeriod } = calculateRecommendedMaxAmountPerPeriod({
        unitPrice,
        quantity: seats,
        maxExecutorFee
      });

      const newAllowanceId = opts.newAllowanceId || resolveApprovalId({});
      const tx = buildScheduleDowngradeV2Tx({
        subscriber: creator,
        beneficiary,
        collectionId,
        revokeAllowanceId: opts.revokeAllowanceId,
        targetApprovalId: targetFaucet.approvalId,
        newAllowanceId,
        currentPeriodEnd,
        maxAmountPerPeriod,
        quantity: seats,
        chargeWindowBeforeMs,
        graceWindowAfterMs,
        validUntilMs,
        maxExecutorFee
      });

      if (opts.dryRun) {
        emit(
          {
            dryRun: true,
            collectionId: String(collectionId),
            effectiveAtMs: (currentPeriodEnd + 1n).toString(),
            preservedBillingPeriodId: computeBillingPeriodId(collectionId, beneficiary, currentPeriodEnd),
            targetApprovalId: targetFaucet.approvalId,
            newAllowanceId,
            ...tx
          },
          opts
        );
        return;
      }

      emit(tx, opts);
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions downgrade 28 --creator bb1sub...xyz --to-tier subscription-tier-1 --revoke-allowance-id pull-pro --dry-run
`
);

// ── subscriptions add-seats (v2 B2B mid-cycle prorated seat addition) ────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('add-seats')
      .description(
        'Subscriptions v2: add mid-cycle prorated seats (LINEAR_CEIL) co-termed to the active billing periodEnd.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Payer/org address (bb1.../0x — auto-normalized)')
      .requiredOption('--seats <n>', 'Number of additional seats to add (>= 1)')
      .option('--tier <approvalId>', 'Tier faucet approvalId or token ID (auto-detected if single tier or active)')
      .option('--beneficiary <address>', 'Seat holder address (defaults to --creator)')
      .option('--period-end <ms>', 'Explicit active periodEnd in Unix ms (auto-detected from live balances if omitted)')
      .option('--max-payment <amount>', 'Optional slippage cap in base units')
      .option('--revoke-allowance-id <id>', 'Optional existing pull allowance ID to replace with updated total seat count')
      .option('--new-allowance-id <id>', 'Optional new pull allowance ID for the updated total seat count')
      .option('--dry-run', 'Preview exact BigInt seat proration quote alongside unsigned tx', false)
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags &
      OutputFlags & {
        creator: string;
        seats: string;
        tier?: string;
        beneficiary?: string;
        periodEnd?: string;
        maxPayment?: string;
        revokeAllowanceId?: string;
        newAllowanceId?: string;
        dryRun?: boolean;
      }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const beneficiary = opts.beneficiary ? requireBb1AddressStrict(opts.beneficiary, '--beneficiary') : creator;
      const additionalSeats = parsePositiveIntFlag(opts.seats, '--seats');
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions add-seats');
      const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions add-seats');
      const tokenId = BigInt(faucet.tokenIds?.[0]?.start ?? 1);

      const seatTopUp = (collection.collectionApprovals ?? []).find(
        (a: any) => isSubscriptionV2SeatTopUpApproval(a) && BigInt(a.tokenIds?.[0]?.start ?? 0) === tokenId
      );
      if (!seatTopUp) {
        throw new Error(`Tier "${faucet.approvalId}" does not have a Subscriptions v2 seat top-up approval.`);
      }

      const now = BigInt(Date.now());
      let periodEnd: bigint;
      let existingSeats = 0n;

      if (opts.periodEnd) {
        periodEnd = parsePositiveIntFlag(opts.periodEnd, '--period-end');
      } else {
        const response = await fetchUserBalances(String(collectionId), beneficiary, opts);
        const state = response?.balance ?? response;
        if (!Array.isArray(state?.balances)) {
          throw new Error('add-seats requires live balances (or explicit --period-end) to co-term added seats.');
        }
        const matching = state.balances.filter(
          (b: any) => BigInt(b.amount) > 0n && b.tokenIds.some((r: any) => BigInt(r.start) <= tokenId && tokenId <= BigInt(r.end))
        );
        const remaining = computeRemainingWindow(matching.flatMap((b: any) => b.ownershipTimes), now);
        if (remaining.periodEnd === null) {
          throw new Error(`No active seat subscription found for token ID ${tokenId}. Pass --period-end explicitly.`);
        }
        periodEnd = remaining.periodEnd;
        existingSeats = matching
          .filter((b: any) => b.ownershipTimes.some((r: any) => BigInt(r.start) <= now && now <= BigInt(r.end)))
          .reduce((sum: bigint, b: any) => sum + BigInt(b.amount), 0n);
      }

      const remainingMs = periodEnd - now + 1n;
      const { unitPrice, denom, intervalMs } = getFaucetUnitPriceAndDenom(faucet);
      const minCoinAmount = BigInt(seatTopUp.approvalCriteria?.coinTransfers?.[0]?.minCoinAmount ?? 0);
      const proration = calculateSeatAddProration({
        unitPrice,
        additionalSeats,
        remainingMs,
        referenceDurationMs: intervalMs,
        minCoinAmount
      });

      const maxCoinPayment = opts.maxPayment
        ? [{ denom, amount: parseNonNegativeIntFlag(opts.maxPayment, '--max-payment') }]
        : proration.amount > 0n
          ? [{ denom, amount: proration.amount }]
          : undefined;

      let grantUpdatedPullAllowance: any;
      if (opts.newAllowanceId) {
        const totalSeats = (existingSeats > 0n ? existingSeats : 1n) + additionalSeats;
        const chargeWindowBeforeMs =
          intervalMs > 0n && intervalMs < DEFAULT_CHARGE_WINDOW_BEFORE_MS ? intervalMs : DEFAULT_CHARGE_WINDOW_BEFORE_MS;
        const { maxAmountPerPeriod } = calculateRecommendedMaxAmountPerPeriod({
          unitPrice,
          quantity: totalSeats
        });
        grantUpdatedPullAllowance = {
          allowanceId: opts.newAllowanceId,
          beneficiary,
          approvalId: faucet.approvalId,
          maxAmountPerPeriod,
          quantity: totalSeats,
          startTimeMs: periodEnd + 1n,
          chargeWindowBeforeMs,
          graceWindowAfterMs: DEFAULT_GRACE_WINDOW_AFTER_MS
        };
      }

      const tx = buildAddSeatsV2Tx({
        subscriber: creator,
        beneficiary,
        collectionId,
        seatTopUpApprovalId: seatTopUp.approvalId,
        seatTopUpApprovalVersion: seatTopUp.version ?? 0n,
        tokenId,
        additionalSeats,
        startTimeMs: now,
        periodEnd,
        maxCoinPayment,
        revokeAllowanceId: opts.revokeAllowanceId,
        grantUpdatedPullAllowance
      });

      if (opts.dryRun) {
        emit(
          {
            dryRun: true,
            collectionId: String(collectionId),
            quote: {
              seatTopUpApprovalId: seatTopUp.approvalId,
              tokenId: tokenId.toString(),
              additionalSeats: additionalSeats.toString(),
              existingSeats: existingSeats.toString(),
              remainingMs: remainingMs.toString(),
              referenceDurationMs: intervalMs.toString(),
              periodEnd: periodEnd.toString(),
              billingPeriodId: computeBillingPeriodId(collectionId, beneficiary, periodEnd),
              prorationMode: proration.mode,
              denom,
              amount: proration.amount.toString(),
              floorApplied: proration.floorApplied
            },
            ...tx
          },
          opts
        );
        return;
      }

      emit(tx, opts);
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions add-seats 28 --creator bb1org...xyz --seats 3 --tier subscription-tier-2 --dry-run
`
);

// ── subscriptions grant-pull (v2 MsgGrantCoinPullAllowance) ──────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('grant-pull')
        .description(
          'Subscriptions v2: emit MsgGrantCoinPullAllowance authorizing zero-float direct renewals with immutable termsHash & dunning grace window.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber/payer address (bb1.../0x — auto-normalized)')
        .option('--tier <approvalId>', 'Target faucet approvalId (required for multi-tier collections)')
        .option('--allowance-id <id>', 'Pull allowance ID (auto-generated random hex if omitted)')
        .option('--beneficiary <address>', 'Token recipient (defaults to --creator; enables B2B sponsored seats)')
        .option('--seats <n>', 'Number of token units (seats) per renewal', '1')
        .option('--start-time-ms <ms>', 'Unix ms start time of period 0 (defaults to now + interval)')
        .option('--max-amount-per-period <amount>', 'Override max spend cap per period in base units (auto-computed with 0.1% protocol fee if omitted)')
        .option('--charge-window-ms <ms>', 'Pre-expiry charge window in ms (default min(interval, 7d))')
        .option('--grace-window-ms <ms>', 'Post-expiry dunning/grace retry window in ms', DEFAULT_GRACE_WINDOW_AFTER_MS.toString())
        .option('--valid-until-ms <ms>', 'Hard expiration Unix ms (0 = no expiry)', '0')
        .option('--max-executor-fee <amount>', 'Optional cap on keeper/executor fee per pull in base units', '0')
    )
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags &
      OutputFlags & {
        creator: string;
        tier?: string;
        allowanceId?: string;
        beneficiary?: string;
        seats?: string;
        startTimeMs?: string;
        maxAmountPerPeriod?: string;
        chargeWindowMs?: string;
        graceWindowMs?: string;
        validUntilMs?: string;
        maxExecutorFee?: string;
      }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const beneficiary = opts.beneficiary ? requireBb1AddressStrict(opts.beneficiary, '--beneficiary') : creator;
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions grant-pull');
      const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions grant-pull');
      const { unitPrice, intervalMs } = getFaucetUnitPriceAndDenom(faucet);

      const seats = parsePositiveIntFlag(opts.seats, '--seats', 1n);
      const maxExecutorFee = parseNonNegativeIntFlag(opts.maxExecutorFee, '--max-executor-fee');
      const graceWindowAfterMs = parseNonNegativeIntFlag(opts.graceWindowMs, '--grace-window-ms');
      const validUntilMs = parseNonNegativeIntFlag(opts.validUntilMs, '--valid-until-ms');
      const chargeWindowBeforeMs = opts.chargeWindowMs
        ? parseNonNegativeIntFlag(opts.chargeWindowMs, '--charge-window-ms')
        : intervalMs > 0n && intervalMs < DEFAULT_CHARGE_WINDOW_BEFORE_MS
          ? intervalMs
          : DEFAULT_CHARGE_WINDOW_BEFORE_MS;
      const startTimeMs = opts.startTimeMs
        ? parsePositiveIntFlag(opts.startTimeMs, '--start-time-ms')
        : BigInt(Date.now()) + intervalMs;
      const maxAmountPerPeriod = opts.maxAmountPerPeriod
        ? parseNonNegativeIntFlag(opts.maxAmountPerPeriod, '--max-amount-per-period')
        : calculateRecommendedMaxAmountPerPeriod({ unitPrice, quantity: seats, maxExecutorFee }).maxAmountPerPeriod;

      const msg = buildMsgGrantCoinPullAllowance({
        subscriber: creator,
        allowanceId: opts.allowanceId || resolveApprovalId({}),
        beneficiary,
        collectionId,
        approvalId: faucet.approvalId,
        maxAmountPerPeriod,
        quantity: seats,
        startTimeMs,
        chargeWindowBeforeMs,
        graceWindowAfterMs,
        validUntilMs,
        maxExecutorFee
      });
      await runEmitOrDeploy(msg, opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions grant-pull 28 --creator bb1org...xyz --beneficiary bb1emp...xyz --tier subscription-tier-2 --seats 1 | bb deploy
`
);

// ── subscriptions revoke-pull (v2 MsgRevokeCoinPullAllowance) ────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('revoke-pull')
        .description(
          'Subscriptions v2: emit 1-tx MsgRevokeCoinPullAllowance immediately halting future renewals (already-paid access is never revoked).'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
        .requiredOption('--allowance-id <id>', 'Pull allowance ID to revoke')
    )
  )
).action(
  async (collectionId: string, opts: NetworkFlags & OutputFlags & { creator: string; allowanceId: string }) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');
      const msg = buildMsgRevokeCoinPullAllowance({
        subscriber: creator,
        collectionId,
        allowanceId: opts.allowanceId
      });
      await runEmitOrDeploy(msg, opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions revoke-pull 28 --creator bb1subscriber...xyz --allowance-id pull-pro-1 | bb deploy
`
);

// ── subscriptions charge-due ─────────────────────────────────────────────

interface OwnerBalanceDoc {
  bitbadgesAddress: string;
  balances?: any[];
  incomingApprovals?: any[];
  pullAllowances?: any[];
}

async function fetchAllCollectionOwners(collectionId: string, opts: NetworkFlags): Promise<OwnerBalanceDoc[]> {
  const owners: OwnerBalanceDoc[] = [];
  let bookmark: string | undefined;
  for (let safety = 0; safety < 200; safety++) {
    const path = `/collection/${encodeURIComponent(collectionId)}/owners${
      bookmark ? `?bookmark=${encodeURIComponent(bookmark)}` : ''
    }`;
    const res = await callApi('GET', path, opts);
    const batch: any[] = res?.owners ?? [];
    for (const raw of batch) {
      try {
        owners.push(new BalanceDoc(raw).convert(BigIntify) as unknown as OwnerBalanceDoc);
      } catch {
        owners.push(raw as OwnerBalanceDoc);
      }
    }
    bookmark = res?.pagination?.bookmark;
    if (!res?.pagination?.hasMore) return owners;
    if (!bookmark)
      throw new Error('Owner pagination is incomplete: missing next-page cursor. No charge batch was prepared.');
  }
  throw new Error(
    'Owner pagination exceeded the page limit. No partial charge batch was prepared. Use the indexer recurring-charge service for larger collections.'
  );
}

function buildChargeMsg(
  creator: string,
  collectionId: string,
  faucetApproval: any,
  userApproval: any,
  recipientAddress: string,
  overrideTimestamp: bigint
): MsgTransferTokensEnvelope {
  return {
    typeUrl: '/tokenization.MsgTransferTokens',
    value: {
      creator,
      collectionId: String(collectionId),
      transfers: [
        {
          from: 'Mint',
          toAddresses: [recipientAddress],
          balances: [],
          precalculateBalancesFromApproval: {
            approvalId: faucetApproval.approvalId,
            approvalLevel: 'collection',
            approverAddress: '',
            version: String(faucetApproval.version ?? '0'),
            precalculationOptions: {
              overrideTimestamp: overrideTimestamp.toString()
            }
          },
          prioritizedApprovals: [
            {
              approvalId: faucetApproval.approvalId,
              approvalLevel: 'collection',
              approverAddress: '',
              version: String(faucetApproval.version ?? '0')
            },
            {
              approvalId: userApproval.approvalId,
              approvalLevel: 'incoming',
              approverAddress: recipientAddress,
              version: String(userApproval.version ?? '0')
            }
          ],
          onlyCheckPrioritizedCollectionApprovals: true,
          onlyCheckPrioritizedIncomingApprovals: true,
          memo: ''
        }
      ]
    }
  };
}

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('charge-due')
      .description(
        'Operator: emit due renewal transactions (v1 MsgTransferTokens or v2 zero-float MsgExecuteCoinPullAllowance when --allowance-id & --from are supplied).'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Operator/executor address that will sign the resulting tx (bb1.../0x)')
      .option('--tier <approvalId>', 'Limit to a single faucet tier')
      .option('--allowance-id <id>', 'v2: execute a specific CoinPullAllowance directly via MsgExecuteCoinPullAllowance')
      .option('--from <address>', 'v2: subscriber address owning --allowance-id')
      .option('--tip <amount>', 'v2: requestedExecutorFee in base units', '0')
      .option('--dry-run', 'List due subscribers without emitting the msg batch', false)
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags &
      OutputFlags & {
        creator: string;
        tier?: string;
        allowanceId?: string;
        from?: string;
        tip?: string;
        dryRun?: boolean;
      }
  ) => {
    try {
      const creator = requireBb1AddressStrict(opts.creator, '--creator');

      // Direct v2 single-allowance execution helper
      if (opts.allowanceId) {
        if (!opts.from) {
          throw new Error('v2 pull execution requires --from <subscriber-address> alongside --allowance-id.');
        }
        const subscriber = requireBb1AddressStrict(opts.from, '--from');
        const requestedExecutorFee = parseNonNegativeIntFlag(opts.tip, '--tip');
        const msg = buildMsgExecuteCoinPullAllowance({
          executor: creator,
          subscriber,
          collectionId,
          allowanceId: opts.allowanceId,
          requestedExecutorFee
        });
        emit(opts.dryRun ? { dryRun: true, collectionId: String(collectionId), messages: [msg] } : msg, opts);
        return;
      }

      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions charge-due');

      let faucets = listFaucets(collection);
      if (opts.tier) {
        faucets = faucets.filter((f: any) => f.approvalId === opts.tier);
        if (faucets.length === 0) {
          throw new Error(`No faucet approval with id "${opts.tier}".`);
        }
      }

      const owners = await fetchAllCollectionOwners(String(collectionId), opts);
      const now = BigInt(Date.now());
      const due: Array<{
        msg: MsgTransferTokensEnvelope;
        recipientAddress: string;
        approvalId: string;
        chargePeriodStartMs: string;
      }> = [];

      for (const faucet of faucets) {
        for (const ownerDoc of owners) {
          const recipientAddress = ownerDoc.bitbadgesAddress;
          if (!recipientAddress) continue;

          for (const userApproval of ownerDoc.incomingApprovals ?? []) {
            if (!isUserRecurringApproval(userApproval, faucet)) continue;
            if (
              !UintRangeArray.From(userApproval.transferTimes).searchIfExists(now) ||
              !UintRangeArray.From(faucet.transferTimes).searchIfExists(now)
            )
              continue;

            const predetermined = userApproval.approvalCriteria?.predeterminedBalances;
            const nextChargeTime = getNextChargeTime(predetermined);
            if (!nextChargeTime) continue;

            const gracePeriod = BigInt(
              predetermined?.incrementedBalances?.recurringOwnershipTimes?.chargePeriodLength ?? 0
            );
            const withinCurrentInterval = now >= nextChargeTime && now < nextChargeTime + gracePeriod;
            if (!withinCurrentInterval) continue;

            const startOfNextInterval = nextChargeTime + gracePeriod;
            const approvalTokenId = BigInt(userApproval.tokenIds?.[0]?.start ?? 0);
            const existing = getBalanceForIdAndTime(approvalTokenId, startOfNextInterval, (ownerDoc.balances ?? []) as any);
            if (existing > 0n) continue;

            due.push({
              msg: buildChargeMsg(
                creator,
                String(collectionId),
                faucet,
                userApproval,
                recipientAddress,
                startOfNextInterval
              ),
              recipientAddress,
              approvalId: faucet.approvalId,
              chargePeriodStartMs: nextChargeTime.toString()
            });
            break;
          }
        }
      }

      if (opts.dryRun) {
        emit(
          {
            collectionId: String(collectionId),
            due: due.length,
            entries: due.map(({ recipientAddress, approvalId, chargePeriodStartMs }) => ({
              recipientAddress,
              approvalId,
              chargePeriodStartMs
            }))
          },
          opts
        );
        return;
      }

      if (due.length === 0) {
        emit({ collectionId: String(collectionId), due: 0, messages: [] }, opts);
        return;
      }

      emit({ messages: due.map((d) => d.msg) }, opts);
    } catch (err) {
      emitError(err);
    }
  }
).addHelpText(
  'after',
  `
Examples:
  $ bb subscriptions charge-due 28 --creator bb1operator...xyz --dry-run
  $ bb subscriptions charge-due 28 --creator bb1operator...xyz --allowance-id pull-pro-1 --from bb1sub...xyz | bb deploy
`
);
