/**
 * `bitbadges-cli subscriptions` — end-user surface for the Subscriptions
 * standard (v1 + v2), mirroring the frontend's `SubscriptionLayout`.
 *
 *   subscriptions list             — list all tiers (plus trials, add-ons, coupons)
 *   subscriptions status           — per-tier subscription state for an address
 *   subscriptions verify-access    — gate check returning { active, tierId, seats, activeAddOns, periodEnd, isTrial }
 *   subscriptions claim            — single MsgTransferTokens via faucet (supports --recipient gifting)
 *   subscriptions enable-renewal   — granular MsgSetIncomingApproval (add/replace recurring consent)
 *   subscriptions cancel           — granular MsgDeleteIncomingApproval (1-tx cancel)
 *   subscriptions subscribe        — multi-msg: claim + granular MsgSetIncomingApproval (or --recipient gift)
 *   subscriptions change-plan      — atomic [MsgDeleteIncomingApproval, MsgSetIncomingApproval] scheduled upgrade/downgrade
 *   subscriptions team-seats       — B2B 2-leg Mint -> Org -> Employee seat pool builder
 *   subscriptions charge-due       — operator batch renewal runner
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
import { createCollectionPredicateValidator, fetchCollection } from '../utils/collection-options.js';
import {
  doesCollectionFollowSubscriptionProtocol,
  isSubscriptionFaucetApproval,
  isSubscriptionTrialApproval,
  isSubscriptionAddOnApproval,
  isSubscriptionCouponApproval,
  isUserRecurringApproval,
  isUserRecurringApprovalForTier,
  getNextChargeTime,
  getSubscriptionAccessStatus,
  getSubscriptionRenewalConsentStatus,
  userRecurringApproval,
  buildCancelSubscriptionMsg,
  buildEnableRenewalMsg,
  buildScheduledPlanChangeMsgs,
  buildSubscriptionGiftClaimMsg,
  buildTeamSeatMintAndAssignMsgs,
  verifySubscriptionAccess
} from '../../core/subscriptions.js';
import { getBalanceForIdAndTime } from '../../core/balances.js';
import { UintRangeArray } from '../../core/uintRanges.js';
import { BalanceDoc } from '../../api-indexer/docs-types/docs.js';
import { UserIncomingApproval } from '../../core/approvals.js';
import { BigIntify } from '../../common/string-numbers.js';

function parseNonNegativeIntFlag(value: string | undefined, flagName: string): bigint {
  const raw = (value ?? '0').trim();
  if (!/^\d+$/.test(raw)) {
    process.stderr.write(`Error: ${flagName} must be a non-negative integer, got "${value}".\n`);
    process.exit(2);
  }
  return BigInt(raw);
}

async function fetchUserBalances(collectionId: string, address: string, opts: NetworkFlags): Promise<any> {
  const path = `/collection/${encodeURIComponent(collectionId)}/balance/${encodeURIComponent(address)}`;
  return callApi('POST', path, opts, {});
}

function validateIncomingApprovals(approvals: unknown): any[] {
  if (!Array.isArray(approvals)) {
    throw new Error('Balance response omitted incoming approval state. Retry the lookup before changing recurring consent.');
  }
  const identities = new Set<string>();
  for (const approval of approvals) {
    const rangesValid = ['tokenIds', 'transferTimes', 'ownershipTimes'].every(
      (key) =>
        Array.isArray(approval?.[key]) &&
        approval[key].every(
          (range: any) =>
            /^\d+$/.test(String(range?.start)) && /^\d+$/.test(String(range?.end)) && BigInt(range.start) <= BigInt(range.end)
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
    if (identities.has(approval.approvalId)) {
      throw new Error('Duplicate incoming approval identities. Resolve the ambiguity before changing recurring consent.');
    }
    identities.add(approval.approvalId);
  }
  return approvals;
}

async function fetchIncomingApprovals(collectionId: string, address: string, opts: NetworkFlags): Promise<any[]> {
  const balances = await fetchUserBalances(collectionId, address, opts);
  const approvals = balances?.balance?.incomingApprovals ?? balances?.incomingApprovals;
  return validateIncomingApprovals(approvals);
}

const validateOrExit = createCollectionPredicateValidator(doesCollectionFollowSubscriptionProtocol, 'Subscriptions');

function listFaucets(collection: any): any[] {
  return (collection.collectionApprovals ?? []).filter((a: any) => isSubscriptionFaucetApproval(a));
}

function listAllMintableApprovals(collection: any): any[] {
  return (collection.collectionApprovals ?? []).filter(
    (a: any) => isSubscriptionFaucetApproval(a) || isSubscriptionTrialApproval(a) || isSubscriptionCouponApproval(a)
  );
}

function pickFaucet(faucets: any[], tier: string | undefined, ctx: string): any {
  if (faucets.length === 0) {
    process.stderr.write(`Error: collection has no subscription faucet approvals (${ctx}).\n`);
    process.exit(2);
  }
  if (!tier) {
    if (faucets.length > 1) {
      process.stderr.write(`Error: collection has ${faucets.length} tiers; pass --tier <approvalId> to pick one. Tiers:\n`);
      for (const f of faucets) process.stderr.write(`  - ${f.approvalId}\n`);
      process.exit(2);
    }
    return faucets[0];
  }
  const match = faucets.find((f: any) => f.approvalId === tier);
  if (!match) {
    process.stderr.write(`Error: no faucet approval with id "${tier}". Available:\n`);
    for (const f of faucets) process.stderr.write(`  - ${f.approvalId}\n`);
    process.exit(2);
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
  recipient?: string
): MsgTransferTokensEnvelope {
  return buildSubscriptionGiftClaimMsg({
    creator,
    collectionId,
    faucetApproval,
    recipient: recipient ?? creator
  });
}

// ── subscriptions (parent) ────────────────────────────────────────────────

export const subscriptionsCommand = new Command('subscriptions').description(
  'End-user surface for the Subscriptions standard (v1 + v2) — list tiers, check status, verify access, claim/gift, enable/cancel renewal, schedule plan changes, and assign B2B team seats. Build new via `bb build subscription`.'
);

// ── subscriptions list ───────────────────────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('list')
      .description('List all subscription tiers, trials, add-ons, and coupons in a collection.')
      .argument('<collection-id>', 'Subscription collection ID')
  )
).action(async (collectionId: string, opts: NetworkFlags & OutputFlags) => {
  try {
    const collection = await fetchCollection(collectionId, opts);
    validateOrExit(collection, 'subscriptions list');
    const faucets = listFaucets(collection);
    const trials = (collection.collectionApprovals ?? []).filter((a: any) => isSubscriptionTrialApproval(a));
    const coupons = (collection.collectionApprovals ?? []).filter((a: any) => isSubscriptionCouponApproval(a));

    const formatEntry = (f: any) => {
      const coinTransfer = f.approvalCriteria?.coinTransfers?.[0];
      const incremented = f.approvalCriteria?.predeterminedBalances?.incrementedBalances;
      return {
        approvalId: f.approvalId,
        kind: isSubscriptionTrialApproval(f)
          ? 'trial'
          : isSubscriptionCouponApproval(f)
            ? 'coupon'
            : isSubscriptionAddOnApproval(f)
              ? 'addon'
              : 'tier',
        recipient: coinTransfer?.to ?? '',
        coins: (coinTransfer?.coins ?? []).map((c: any) => ({
          denom: c.denom,
          amount: BigInt(c.amount).toString()
        })),
        intervalMs: BigInt(incremented?.durationFromTimestamp ?? 0).toString(),
        mustPrioritize: !!f.approvalCriteria?.mustPrioritize,
        tokenIds: (f.tokenIds ?? []).map((r: any) => ({
          start: BigInt(r.start).toString(),
          end: BigInt(r.end).toString()
        }))
      };
    };

    const tiers = faucets.map(formatEntry);
    const result: Record<string, unknown> = { collectionId: String(collectionId), tiers };
    if (trials.length > 0) result.trials = trials.map(formatEntry);
    if (coupons.length > 0) result.coupons = coupons.map(formatEntry);
    emit(result, opts);
  } catch (err) {
    emitError(err);
  }
});

// ── subscriptions status ─────────────────────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('status')
      .description('Per-tier owned access and renewal consent. Consent is not proof of payment; failed lookups return an error.')
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--address <a>', 'Address to query (bb1.../0x — auto-normalized)')
  )
).action(async (collectionId: string, opts: NetworkFlags & OutputFlags & { address: string }) => {
  try {
    const address = requireBb1Address(opts.address, '--address');
    const collection = await fetchCollection(collectionId, opts);
    validateOrExit(collection, 'subscriptions status');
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

    emit({ collectionId: String(collectionId), address, tiers }, opts);
  } catch (err) {
    emitError(err);
  }
});

// ── subscriptions verify-access ──────────────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('verify-access')
      .description(
        'Verify whether an address has active subscription access (returns { active, tierId, seats, activeAddOns, periodEnd, isTrial }).'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--address <a>', 'Subscriber address to verify (bb1.../0x — auto-normalized)')
      .option('--min-tier <tier>', 'Optional minimum tier token ID or approvalId required')
      .option('--at-time <ms>', 'Optional Unix epoch timestamp in ms (defaults to now)')
  )
).action(
  async (
    collectionId: string,
    opts: NetworkFlags & OutputFlags & { address: string; minTier?: string; atTime?: string }
  ) => {
    try {
      const address = requireBb1Address(opts.address, '--address');
      const collection = await fetchCollection(collectionId, opts);
      validateOrExit(collection, 'subscriptions verify-access');
      const response = await fetchUserBalances(String(collectionId), address, opts);
      const state = response?.balance ?? response;
      if (!Array.isArray(state?.balances)) {
        throw new Error('Subscription access verification failed: balance response omitted balances.');
      }
      const atTimeMs = opts.atTime ? parseNonNegativeIntFlag(opts.atTime, '--at-time') : BigInt(Date.now());
      const result = await verifySubscriptionAccess({
        collectionId: String(collectionId),
        address,
        minTier: opts.minTier,
        atTimeMs,
        collection,
        balances: state.balances
      });
      emit({ collectionId: String(collectionId), address, ...result }, opts);
    } catch (err) {
      emitError(err);
    }
  }
);

// ── subscriptions claim ──────────────────────────────────────────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('claim')
        .description(
          'Emit MsgTransferTokens for a single subscription claim (or gift via --recipient <beneficiary>). Pipe to `bb deploy`.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Payer address (bb1.../0x — auto-normalized)')
        .option('--recipient <beneficiary>', 'Optional beneficiary address for gifting a subscription (defaults to --creator)')
        .option('--tier <approvalId>', 'Which faucet/trial/coupon approval to claim from (required for multi-tier collections)')
    )
  )
)
  .action(
    async (
      collectionId: string,
      opts: NetworkFlags & OutputFlags & { creator: string; recipient?: string; tier?: string }
    ) => {
      try {
        const creator = requireBb1AddressStrict(opts.creator, '--creator');
        const recipient = opts.recipient ? requireBb1AddressStrict(opts.recipient, '--recipient') : creator;
        const collection = await fetchCollection(collectionId, opts);
        validateOrExit(collection, 'subscriptions claim');
        const candidates = opts.tier ? listAllMintableApprovals(collection) : listFaucets(collection);
        const faucet = pickFaucet(candidates, opts.tier, 'subscriptions claim');
        await runEmitOrDeploy(buildClaimMsg(creator, String(collectionId), faucet, recipient), opts, {
          emit: (m) => emit(m, opts),
          expectedAddress: creator
        });
      } catch (err) {
        emitError(err);
      }
    }
  )
  .addHelpText(
    'after',
    `
Examples:
  $ bb subscriptions claim 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions claim 28 --creator bb1payer...xyz --recipient bb1friend...abc --tier pro-tier | bb deploy
`
  );

// ── subscriptions enable-renewal ─────────────────────────────────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('enable-renewal')
        .description(
          'Emit granular MsgSetIncomingApproval adding recurring renewal consent so the faucet can auto-mint each interval. Pipe to `bb deploy`. Leaves unrelated approvals untouched.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
        .option('--tier <approvalId>', 'Which faucet to renew (required for multi-tier collections)')
        .option('--tip <amount>', 'Optional tip per interval on top of the base subscription amount (in base denom units)', '0')
        .option('--approval-id <id>', 'Override the auto-generated recurring-approval id (random hex by default)')
    )
  )
)
  .action(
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
        const newApprovalId = resolveApprovalId(opts);
        const newApproval = userRecurringApproval({
          subscriptionApproval: faucet,
          firstIntervalStartTime: BigInt(Date.now()),
          ubadgeTipAmount: tip,
          transferTimes: UintRangeArray.FullRanges(),
          approvalId: newApprovalId,
          tokenIds: faucet.tokenIds,
          denom
        });

        // Read existing approvals to guard against colliding with an unrelated approvalId
        // and to cleanly delete any prior recurring consent for the same tier.
        const existing = await fetchIncomingApprovals(String(collectionId), creator, opts);
        const parsedExisting = existing.map((a: any) => new UserIncomingApproval(a).convert(BigIntify));
        const priorForTier: any[] = [];
        const unrelated: any[] = [];
        for (let i = 0; i < existing.length; i++) {
          if (isUserRecurringApprovalForTier(parsedExisting[i], faucet)) {
            priorForTier.push(existing[i]);
          } else {
            unrelated.push(existing[i]);
          }
        }
        if (unrelated.some((approval) => approval.approvalId === newApprovalId)) {
          throw new Error('Approval ID already belongs to unrelated consent. Choose a different --approval-id and rebuild.');
        }

        const deleteMsgs = priorForTier
          .filter((a) => a.approvalId !== newApprovalId)
          .map((a) =>
            buildCancelSubscriptionMsg({
              creator,
              collectionId: String(collectionId),
              approvalId: a.approvalId
            })
          );
        const setMsg = buildEnableRenewalMsg({
          creator,
          collectionId: String(collectionId),
          approval: newApproval
        });

        const payload = deleteMsgs.length > 0 ? { messages: [...deleteMsgs, setMsg] } : setMsg;
        await runEmitOrDeploy(payload, opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
      } catch (err) {
        emitError(err);
      }
    }
  )
  .addHelpText(
    'after',
    `
Examples:
  $ bb subscriptions enable-renewal 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions enable-renewal 28 --creator bb1subscriber...xyz --tier pro-tier --tip 1000 | bb deploy
`
  );

// ── subscriptions cancel ─────────────────────────────────────────────────

addDeployOptions(
  addOutputFlags(
    addNetworkFlags(
      subscriptionsCommand
        .command('cancel')
        .description(
          '1-tx granular cancel via MsgDeleteIncomingApproval removing recurring renewal consent for a tier. Pipe to `bb deploy`. Leaves all other approvals untouched.'
        )
        .argument('<collection-id>', 'Subscription collection ID')
        .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
        .option('--tier <approvalId>', 'Which faucet tier to cancel (required for multi-tier collections)')
        .option('--approval-id <id>', 'Optional exact incoming approvalId to delete directly')
    )
  )
)
  .action(
    async (
      collectionId: string,
      opts: NetworkFlags & OutputFlags & { creator: string; tier?: string; approvalId?: string }
    ) => {
      try {
        const creator = requireBb1AddressStrict(opts.creator, '--creator');
        const collection = await fetchCollection(collectionId, opts);
        validateOrExit(collection, 'subscriptions cancel');

        if (opts.approvalId) {
          const msg = buildCancelSubscriptionMsg({
            creator,
            collectionId: String(collectionId),
            approvalId: opts.approvalId
          });
          await runEmitOrDeploy(msg, opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
          return;
        }

        const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions cancel');
        const existing = await fetchIncomingApprovals(String(collectionId), creator, opts);
        const parsedExisting = existing.map((a: any) => new UserIncomingApproval(a).convert(BigIntify));
        const matching = existing.filter((_a, idx) => isUserRecurringApprovalForTier(parsedExisting[idx], faucet));

        if (matching.length === 0) {
          process.stderr.write('Warning: no matching user recurring approval found for this tier — cancel is a no-op.\n');
          emit({ collectionId: String(collectionId), messages: [] }, opts);
          return;
        }

        const deleteMsgs = matching.map((a) =>
          buildCancelSubscriptionMsg({
            creator,
            collectionId: String(collectionId),
            approvalId: a.approvalId
          })
        );
        const payload = deleteMsgs.length === 1 ? deleteMsgs[0] : { messages: deleteMsgs };
        await runEmitOrDeploy(payload, opts, { emit: (m) => emit(m, opts), expectedAddress: creator });
      } catch (err) {
        emitError(err);
      }
    }
  )
  .addHelpText(
    'after',
    `
Examples:
  $ bb subscriptions cancel 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions cancel 28 --creator bb1subscriber...xyz --tier pro-tier | bb deploy
`
  );

// ── subscriptions change-plan ────────────────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('change-plan')
      .description(
        'Atomic scheduled end-of-period upgrade/downgrade: emits [MsgDeleteIncomingApproval, MsgSetIncomingApproval] switching renewal consent to --to-tier starting at end of current period.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Subscriber address (bb1.../0x — auto-normalized)')
      .requiredOption('--to-tier <approvalId>', 'Target tier faucet approvalId to switch to')
      .option('--from-tier <approvalId>', 'Current tier faucet approvalId to cancel (auto-detected if unambiguous)')
      .option('--effective-at <ms>', 'Override effective start timestamp in ms (defaults to end of current paid period + 1ms)')
      .option('--tip <amount>', 'Optional tip per interval on top of target tier price (in base denom units)', '0')
      .option('--approval-id <id>', 'Override the auto-generated recurring-approval id for the new tier')
  )
)
  .action(
    async (
      collectionId: string,
      opts: NetworkFlags &
        OutputFlags & {
          creator: string;
          toTier: string;
          fromTier?: string;
          effectiveAt?: string;
          tip?: string;
          approvalId?: string;
        }
    ) => {
      try {
        const creator = requireBb1AddressStrict(opts.creator, '--creator');
        const collection = await fetchCollection(collectionId, opts);
        validateOrExit(collection, 'subscriptions change-plan');
        const faucets = listFaucets(collection);
        const targetFaucet = pickFaucet(faucets, opts.toTier, 'subscriptions change-plan --to-tier');

        const response = await fetchUserBalances(String(collectionId), creator, opts);
        const state = response?.balance ?? response;
        const rawApprovals = validateIncomingApprovals(state?.incomingApprovals);
        const parsedApprovals = rawApprovals.map((a: any) => new UserIncomingApproval(a).convert(BigIntify));

        let currentApproval: any | undefined;
        let sourceFaucet: any | undefined;

        if (opts.fromTier) {
          sourceFaucet = pickFaucet(faucets, opts.fromTier, 'subscriptions change-plan --from-tier');
          const idx = parsedApprovals.findIndex((a: any) => isUserRecurringApprovalForTier(a, sourceFaucet));
          if (idx >= 0) currentApproval = rawApprovals[idx];
        } else {
          // Find active recurring approval across all faucets
          const matches: Array<{ raw: any; faucet: any }> = [];
          for (const faucet of faucets) {
            for (let i = 0; i < parsedApprovals.length; i++) {
              if (isUserRecurringApprovalForTier(parsedApprovals[i], faucet)) {
                matches.push({ raw: rawApprovals[i], faucet });
              }
            }
          }
          if (matches.length === 1) {
            currentApproval = matches[0].raw;
            sourceFaucet = matches[0].faucet;
          } else if (matches.length > 1) {
            throw new Error(
              'Multiple active recurring subscription approvals found; pass --from-tier <approvalId> to specify which plan to replace.'
            );
          }
        }

        if (!currentApproval || !sourceFaucet) {
          throw new Error('No existing recurring approval found to replace. Use `bb subscriptions enable-renewal` instead.');
        }

        const newApprovalId = resolveApprovalId(opts);
        const unrelatedIds = new Set(
          rawApprovals.filter((a: any) => a.approvalId !== currentApproval.approvalId).map((a: any) => a.approvalId)
        );
        if (unrelatedIds.has(newApprovalId)) {
          throw new Error('Approval ID already belongs to unrelated consent. Choose a different --approval-id and rebuild.');
        }

        const now = BigInt(Date.now());
        let effectiveAtMs: bigint;
        if (opts.effectiveAt) {
          effectiveAtMs = parseNonNegativeIntFlag(opts.effectiveAt, '--effective-at');
        } else {
          const sourceTokenId = BigInt(sourceFaucet.tokenIds?.[0]?.start ?? 1);
          const access = getSubscriptionAccessStatus(sourceTokenId, state?.balances ?? [], now);
          effectiveAtMs = access.currentAccessEndsAt ? access.currentAccessEndsAt + 1n : now;
        }

        const tip = parseNonNegativeIntFlag(opts.tip, '--tip');
        const messages = buildScheduledPlanChangeMsgs({
          creator,
          collectionId: String(collectionId),
          currentApprovalId: currentApproval.approvalId,
          targetFaucetApproval: targetFaucet,
          effectiveAtMs,
          ubadgeTipAmount: tip,
          newApprovalId
        });

        emit({ messages, effectiveAtMs: effectiveAtMs.toString() }, opts);
      } catch (err) {
        emitError(err);
      }
    }
  )
  .addHelpText(
    'after',
    `
Examples:
  $ bb subscriptions change-plan 28 --creator bb1subscriber...xyz --from-tier subscription-tier-1 --to-tier subscription-tier-2 | bb deploy
`
  );

// ── subscriptions subscribe (multi-msg) ──────────────────────────────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('subscribe')
      .description(
        'Multi-msg: claim (MsgTransferTokens) + granular enable-renewal (MsgSetIncomingApproval) in one wrapper. Pass --recipient <beneficiary> to gift a single period instead.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Subscriber / payer address (bb1.../0x — auto-normalized)')
      .option('--recipient <beneficiary>', 'Optional beneficiary address for gifting a subscription')
      .option('--tier <approvalId>', 'Which faucet to subscribe to (required for multi-tier collections)')
      .option('--tip <amount>', 'Optional tip per interval on top of the base subscription amount', '0')
      .option('--approval-id <id>', 'Override the auto-generated recurring-approval id (random hex by default)')
  )
)
  .action(
    async (
      collectionId: string,
      opts: NetworkFlags &
        OutputFlags & { creator: string; recipient?: string; tier?: string; tip?: string; approvalId?: string }
    ) => {
      try {
        const creator = requireBb1AddressStrict(opts.creator, '--creator');
        const recipient = opts.recipient ? requireBb1AddressStrict(opts.recipient, '--recipient') : creator;
        const collection = await fetchCollection(collectionId, opts);
        validateOrExit(collection, 'subscriptions subscribe');
        const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions subscribe');

        const claim = buildClaimMsg(creator, String(collectionId), faucet, recipient);

        // Gifting to another beneficiary: emit only the payer-funded claim transfer
        if (recipient !== creator) {
          emit({ messages: [claim], giftedTo: recipient }, opts);
          return;
        }

        const tip = parseNonNegativeIntFlag(opts.tip, '--tip');
        const denom = faucet.approvalCriteria?.coinTransfers?.[0]?.coins?.[0]?.denom ?? 'ubadge';
        const newApprovalId = resolveApprovalId(opts);
        const newApproval = userRecurringApproval({
          subscriptionApproval: faucet,
          firstIntervalStartTime: BigInt(Date.now()),
          ubadgeTipAmount: tip,
          transferTimes: UintRangeArray.FullRanges(),
          approvalId: newApprovalId,
          tokenIds: faucet.tokenIds,
          denom
        });

        const existing = await fetchIncomingApprovals(String(collectionId), creator, opts);
        const parsedExisting = existing.map((a: any) => new UserIncomingApproval(a).convert(BigIntify));
        const priorForTier: any[] = [];
        const unrelated: any[] = [];
        for (let i = 0; i < existing.length; i++) {
          if (isUserRecurringApprovalForTier(parsedExisting[i], faucet)) {
            priorForTier.push(existing[i]);
          } else {
            unrelated.push(existing[i]);
          }
        }
        if (unrelated.some((approval) => approval.approvalId === newApprovalId)) {
          throw new Error('Approval ID already belongs to unrelated consent. Choose a different --approval-id and rebuild.');
        }

        const deleteMsgs = priorForTier
          .filter((a) => a.approvalId !== newApprovalId)
          .map((a) =>
            buildCancelSubscriptionMsg({
              creator,
              collectionId: String(collectionId),
              approvalId: a.approvalId
            })
          );
        const enableRenewal = buildEnableRenewalMsg({
          creator,
          collectionId: String(collectionId),
          approval: newApproval
        });

        emit({ messages: [claim, ...deleteMsgs, enableRenewal] }, opts);
      } catch (err) {
        emitError(err);
      }
    }
  )
  .addHelpText(
    'after',
    `
Examples:
  $ bb subscriptions subscribe 28 --creator bb1subscriber...xyz | bb deploy
  $ bb subscriptions subscribe 28 --creator bb1payer...xyz --recipient bb1friend...abc --tier pro-tier | bb deploy
`
  );

// ── subscriptions team-seats (B2B 2-leg Mint -> Org -> Employee) ─────────

addOutputFlags(
  addNetworkFlags(
    subscriptionsCommand
      .command('team-seats')
      .description(
        'B2B Team Seats: emit 2-leg Mint -> Org -> Employee MsgTransferTokens batch to mint an org-held seat pool and assign seats to employees.'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Organization payer address (bb1.../0x — auto-normalized)')
      .option('--org <address>', 'Organization seat pool address (defaults to --creator)')
      .requiredOption('--employees <addresses>', 'Comma-separated employee addresses (bb1.../0x)')
      .option('--seat-count <n>', 'Optional total seats to mint into org pool (defaults to employee count)')
      .option('--tier <approvalId>', 'Which tier faucet to mint seats from (required for multi-tier collections)')
      .option('--seat-approval-id <id>', 'Optional collection approvalId for Org -> Employee seat transfer')
  )
)
  .action(
    async (
      collectionId: string,
      opts: NetworkFlags &
        OutputFlags & {
          creator: string;
          org?: string;
          employees: string;
          seatCount?: string;
          tier?: string;
          seatApprovalId?: string;
        }
    ) => {
      try {
        const creator = requireBb1AddressStrict(opts.creator, '--creator');
        const orgAddress = opts.org ? requireBb1AddressStrict(opts.org, '--org') : creator;
        const employeeAddresses = opts.employees
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((addr, idx) => requireBb1AddressStrict(addr, `--employees[${idx}]`));
        if (employeeAddresses.length === 0) {
          throw new Error('--employees must specify at least one valid address.');
        }

        const seatCount = opts.seatCount ? Number(parseNonNegativeIntFlag(opts.seatCount, '--seat-count')) : employeeAddresses.length;
        const collection = await fetchCollection(collectionId, opts);
        validateOrExit(collection, 'subscriptions team-seats');
        const faucet = pickFaucet(listFaucets(collection), opts.tier, 'subscriptions team-seats');

        const seatApprovalObj = (collection.collectionApprovals ?? []).find(
          (a: any) =>
            opts.seatApprovalId
              ? a.approvalId === opts.seatApprovalId
              : a.approvalId === 'team-seat-assignment' || a.approvalId === 'free-transfer'
        );

        const built = buildTeamSeatMintAndAssignMsgs({
          creator,
          collectionId: String(collectionId),
          faucetApproval: faucet,
          orgAddress,
          employeeAddresses,
          seatCount,
          seatTransferApprovalId: opts.seatApprovalId ?? seatApprovalObj?.approvalId,
          seatApprovalVersion: seatApprovalObj?.version,
          allowSeparateSigners: creator !== orgAddress
        });

        const output: Record<string, unknown> = {
          collectionId: String(collectionId),
          orgAddress,
          seatCount,
          employees: employeeAddresses,
          ownershipWindow: built.ownershipWindow,
          requiresSeparateSigners: built.requiresSeparateSigners,
          signerLegs: built.signerLegs
        };
        if (!built.requiresSeparateSigners) {
          output.messages = built.messages;
        }
        emit(output, opts);
      } catch (err) {
        emitError(err);
      }
    }
  );

// ── subscriptions charge-due ─────────────────────────────────────────────

interface OwnerBalanceDoc {
  bitbadgesAddress: string;
  balances?: any[];
  incomingApprovals?: any[];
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
    if (!bookmark) {
      throw new Error('Owner pagination is incomplete: missing next-page cursor. No charge batch was prepared.');
    }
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
        'Operator: emit MsgTransferTokens for every subscriber whose current interval is due (faucet mint + tip transfer in one). Multi-msg wrapper — pipe to `bb deploy` (typically --with-keyring --from <bot>).'
      )
      .argument('<collection-id>', 'Subscription collection ID')
      .requiredOption('--creator <address>', 'Operator/bot address that will sign the resulting tx (bb1.../0x — auto-normalized)')
      .option('--tier <approvalId>', 'Limit to a single faucet tier')
      .option('--dry-run', 'List due subscribers without emitting the msg batch', false)
  )
)
  .action(
    async (
      collectionId: string,
      opts: NetworkFlags & OutputFlags & { creator: string; tier?: string; dryRun?: boolean }
    ) => {
      try {
        const creator = requireBb1AddressStrict(opts.creator, '--creator');
        const collection = await fetchCollection(collectionId, opts);
        validateOrExit(collection, 'subscriptions charge-due');

        let faucets = listFaucets(collection);
        if (opts.tier) {
          faucets = faucets.filter((f: any) => f.approvalId === opts.tier);
          if (faucets.length === 0) {
            process.stderr.write(`Error: no faucet approval with id "${opts.tier}".\n`);
            process.exit(2);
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
              ) {
                continue;
              }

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
                msg: buildChargeMsg(creator, String(collectionId), faucet, userApproval, recipientAddress, startOfNextInterval),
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
  )
  .addHelpText(
    'after',
    `
Examples:
  $ bb subscriptions charge-due 28 --creator bb1operator...xyz --dry-run
  $ bb subscriptions charge-due 28 --creator bb1operator...xyz | bb deploy --with-keyring --from operator
`
  );
