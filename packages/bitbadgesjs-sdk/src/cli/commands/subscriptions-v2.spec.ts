/**
 * CLI & MCP contract tests for Subscriptions v2 verbs (`upgrade`, `downgrade`, `add-seats`,
 * `grant-pull`, `revoke-pull`, v2 `status`/`list`/`subscribe`) + granular 1-tx v1 `cancel` fix.
 */

import { subscriptionsCommand } from './subscriptions.js';
import * as indexer from '../utils/indexer-options.js';
import { buildSubscription } from '../../core/builders/subscription.js';
import { normalizeForReview } from '../../core/review-normalize.js';
import { computeBillingPeriodId, TIME_PRORATION_MODE } from '../../core/subscriptions-v2.js';
import { userRecurringApproval } from '../../core/subscriptions.js';
import { UintRangeArray } from '../../core/uintRanges.js';
import { convertToBitBadgesAddress } from '../../address-converter/converter.js';
import { createStandardActionTools } from '../../builder/tools/standardActions.js';

jest.mock('../utils/indexer-options.js', () => ({
  ...jest.requireActual('../utils/indexer-options.js'),
  callIndexer: jest.fn(),
  emitIndexerResult: jest.fn(),
  emitIndexerError: jest.fn()
}));

const MERCHANT = convertToBitBadgesAddress('0x1111111111111111111111111111111111111111');
const SUBSCRIBER = convertToBitBadgesAddress('0x2222222222222222222222222222222222222222');
const EMPLOYEE = convertToBitBadgesAddress('0x3333333333333333333333333333333333333333');
const THIRTY_DAYS_MS = 2_592_000_000n;

function makeV2Collection(upgradePolicy: 'full-period-diff' | 'time-prorated' = 'full-period-diff') {
  return normalizeForReview(
    buildSubscription({
      version: '2',
      interval: 'monthly',
      denom: 'USDC',
      recipient: MERCHANT,
      upgradePolicy,
      tierConfigs: [
        { name: 'Basic', price: 10, seatsEnabled: true, maxSeats: 20 },
        { name: 'Pro', price: 25, seatsEnabled: true, maxSeats: 50 }
      ],
      trials: [{ tierIndex: 2, duration: '7d' }],
      addOns: [{ name: '+100GB Storage', price: 5, coTermed: true }],
      uri: 'https://example.com/sub-v2.json'
    })
  );
}

describe('Subscriptions v2 CLI subcommands & granular v1 cancel', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('upgrade --dry-run computes exact BigInt proration quote, preserved billingPeriodId, CAS expectedMaxEndTime, and atomic pull swap', async () => {
    const now = 1_750_000_000_000;
    const periodEnd = BigInt(now) + THIRTY_DAYS_MS / 2n - 1n; // 15 days left
    jest.spyOn(Date, 'now').mockReturnValue(now);

    const col = makeV2Collection('time-prorated');
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [
              { amount: '2', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: String(now - 10_000), end: periodEnd.toString() }] }
            ],
            incomingApprovals: []
          }
        : col
    );

    await subscriptionsCommand.parseAsync(
      [
        'upgrade',
        '42',
        '--creator',
        SUBSCRIBER,
        '--to-tier',
        'subscription-tier-2',
        '--revoke-allowance-id',
        'pull-basic-1',
        '--new-allowance-id',
        'pull-pro-1',
        '--dry-run'
      ],
      { from: 'user' }
    );

    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const out = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(out.dryRun).toBe(true);
    expect(out.quote.prorationMode).toBe(TIME_PRORATION_MODE.LINEAR_CEIL);
    expect(out.quote.seats).toBe('2');
    // 2 seats * $15 delta * 0.5 period = $15 (15_000_000)
    expect(out.quote.totalAmount).toBe('15000000');
    expect(out.quote.billingPeriodId).toBe(computeBillingPeriodId(42n, SUBSCRIBER, periodEnd));
    expect(out.messages.map((m: any) => m.typeUrl)).toEqual([
      '/tokenization.MsgTransferTokens',
      '/tokenization.MsgRevokeCoinPullAllowance',
      '/tokenization.MsgGrantCoinPullAllowance'
    ]);
    expect(out.messages[0].value.transfers[0].precalculateBalancesFromApproval.precalculationOptions).toEqual({
      expectedMaxEndTime: periodEnd.toString(),
      scalingMultiplier: '2',
      maxCoinPayment: [{ denom: out.quote.denom, amount: '15000000' }]
    });
    expect(out.messages[2].value.startTimeMs).toBe((periodEnd + 1n).toString());
  });

  it('downgrade --dry-run emits atomic [MsgRevokeCoinPullAllowance, MsgGrantCoinPullAllowance] anchored at periodEnd + 1', async () => {
    const now = 1_750_000_000_000;
    const periodEnd = BigInt(now) + 10n * 86_400_000n;
    jest.spyOn(Date, 'now').mockReturnValue(now);

    const col = makeV2Collection();
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [
              { amount: '1', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: String(now - 10_000), end: periodEnd.toString() }] }
            ],
            incomingApprovals: []
          }
        : col
    );

    await subscriptionsCommand.parseAsync(
      [
        'downgrade',
        '42',
        '--creator',
        SUBSCRIBER,
        '--to-tier',
        'subscription-tier-1',
        '--revoke-allowance-id',
        'pull-pro-1',
        '--new-allowance-id',
        'pull-basic-next',
        '--dry-run'
      ],
      { from: 'user' }
    );

    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const out = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(out.effectiveAtMs).toBe((periodEnd + 1n).toString());
    expect(out.messages).toHaveLength(2);
    expect(out.messages[0]).toEqual({
      typeUrl: '/tokenization.MsgRevokeCoinPullAllowance',
      value: { subscriber: SUBSCRIBER, collectionId: '42', allowanceId: 'pull-pro-1' }
    });
    expect(out.messages[1].typeUrl).toBe('/tokenization.MsgGrantCoinPullAllowance');
    expect(out.messages[1].value.approvalId).toBe('subscription-tier-1');
    expect(out.messages[1].value.startTimeMs).toBe((periodEnd + 1n).toString());
  });

  it('add-seats --dry-run computes exact LINEAR_CEIL seat proration and emits MsgTransferTokens + optional pull replacement', async () => {
    const now = 1_750_000_000_000;
    const periodEnd = BigInt(now) + THIRTY_DAYS_MS / 2n - 1n; // 15 days left
    jest.spyOn(Date, 'now').mockReturnValue(now);

    const col = makeV2Collection();
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [
              { amount: '5', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: String(now - 50_000), end: periodEnd.toString() }] }
            ],
            incomingApprovals: []
          }
        : col
    );

    await subscriptionsCommand.parseAsync(
      [
        'add-seats',
        '42',
        '--creator',
        SUBSCRIBER,
        '--tier',
        'subscription-tier-2',
        '--seats',
        '3',
        '--revoke-allowance-id',
        'pull-5-seats',
        '--new-allowance-id',
        'pull-8-seats',
        '--dry-run'
      ],
      { from: 'user' }
    );

    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const out = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(out.quote.additionalSeats).toBe('3');
    expect(out.quote.existingSeats).toBe('5');
    // 3 seats * $25 * 0.5 period = $37.50 (37_500_000)
    expect(out.quote.amount).toBe('37500000');
    expect(out.messages.map((m: any) => m.typeUrl)).toEqual([
      '/tokenization.MsgTransferTokens',
      '/tokenization.MsgRevokeCoinPullAllowance',
      '/tokenization.MsgGrantCoinPullAllowance'
    ]);
    expect(out.messages[2].value.quantity).toBe('8');
  });

  it('grant-pull & revoke-pull emit exact CoinPullAllowance messages (including B2B sponsored beneficiary)', async () => {
    const col = makeV2Collection();
    (indexer.callIndexer as jest.Mock).mockResolvedValue(col);

    await subscriptionsCommand.parseAsync(
      [
        'grant-pull',
        '42',
        '--creator',
        SUBSCRIBER,
        '--beneficiary',
        EMPLOYEE,
        '--tier',
        'subscription-tier-2',
        '--allowance-id',
        'pull-b2b-1',
        '--seats',
        '2',
        '--start-time-ms',
        '1800000000000',
        '--max-executor-fee',
        '10000'
      ],
      { from: 'user' }
    );

    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const grant = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(grant.typeUrl).toBe('/tokenization.MsgGrantCoinPullAllowance');
    expect(grant.value).toMatchObject({
      subscriber: SUBSCRIBER,
      beneficiary: EMPLOYEE,
      collectionId: '42',
      allowanceId: 'pull-b2b-1',
      approvalId: 'subscription-tier-2',
      quantity: '2',
      // 2 * 25_000_000 = 50_000_000 + 0.1% (50_000) + 10_000 executor fee = 50_060_000
      maxAmountPerPeriod: '50060000',
      startTimeMs: '1800000000000',
      maxExecutorFee: '10000'
    });

    jest.clearAllMocks();
    await subscriptionsCommand.parseAsync(
      ['revoke-pull', '42', '--creator', SUBSCRIBER, '--allowance-id', 'pull-b2b-1'],
      { from: 'user' }
    );
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const revoke = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(revoke).toEqual({
      typeUrl: '/tokenization.MsgRevokeCoinPullAllowance',
      value: { subscriber: SUBSCRIBER, collectionId: '42', allowanceId: 'pull-b2b-1' }
    });
  });

  it('v1 cancel emits granular 1-tx MsgDeleteIncomingApproval (never whole-list MsgUpdateUserApprovals!)', async () => {
    const v1Col = normalizeForReview(
      buildSubscription({ interval: 'daily', price: 1, denom: 'BADGE', recipient: MERCHANT, uri: 'https://example.com/v1.json' })
    );
    const faucet = v1Col.collectionApprovals[0];
    const recurring = userRecurringApproval({
      subscriptionApproval: faucet,
      firstIntervalStartTime: 1_750_000_000_000n,
      ubadgeTipAmount: 0n,
      transferTimes: UintRangeArray.FullRanges(),
      approvalId: 'v1-recurring-id',
      tokenIds: faucet.tokenIds,
      denom: 'ubadge'
    });
    const unrelated = {
      approvalId: 'unrelated-nft-bid',
      fromListId: MERCHANT,
      initiatedByListId: 'All',
      tokenIds: [{ start: '1', end: '1' }],
      transferTimes: [{ start: '1', end: '18446744073709551615' }],
      ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
    };

    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/') ? { incomingApprovals: [unrelated, recurring] } : v1Col
    );

    await subscriptionsCommand.parseAsync(['cancel', '9', '--creator', SUBSCRIBER], { from: 'user' });
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const out = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(out).toEqual({
      typeUrl: '/tokenization.MsgDeleteIncomingApproval',
      value: { creator: SUBSCRIBER, collectionId: '9', approvalId: 'v1-recurring-id' }
    });
  });

  it('v2 status & list report version=2, seats, activeAddOns, billingPeriodId, upgradePaths, trials & seatTopUps', async () => {
    const now = 1_750_000_000_000;
    const periodEnd = BigInt(now) + THIRTY_DAYS_MS;
    jest.spyOn(Date, 'now').mockReturnValue(now);

    const col = makeV2Collection();
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/')
        ? {
            balances: [
              { amount: '4', tokenIds: [{ start: '2', end: '2' }], ownershipTimes: [{ start: String(now - 5_000), end: periodEnd.toString() }] },
              { amount: '1', tokenIds: [{ start: '2001', end: '2001' }], ownershipTimes: [{ start: String(now - 5_000), end: periodEnd.toString() }] }
            ],
            incomingApprovals: []
          }
        : col
    );

    await subscriptionsCommand.parseAsync(['status', '42', '--address', SUBSCRIBER], { from: 'user' });
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const statusOut = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(statusOut.version).toBe('2');
    expect(statusOut.access).toMatchObject({
      active: true,
      lifecycleState: 'active',
      tierTokenId: '2',
      seats: '4',
      activeAddOns: ['2001'],
      billingPeriodId: computeBillingPeriodId(42n, SUBSCRIBER, periodEnd)
    });

    jest.clearAllMocks();
    await subscriptionsCommand.parseAsync(['list', '42'], { from: 'user' });
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const listOut = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(listOut.version).toBe('2');
    expect(listOut.upgradePaths).toHaveLength(1);
    expect(listOut.trials).toHaveLength(1);
    expect(listOut.addOns).toHaveLength(1);
    expect(listOut.seatTopUps).toHaveLength(2);
  });

  it('registers all Subscriptions v2 MCP standard action tools with strict schemas and zero unsafe flags', async () => {
    const execute = jest.fn();
    const tools = createStandardActionTools(execute, () => 'catalog');
    for (const toolName of [
      'standard_subscriptions_upgrade',
      'standard_subscriptions_downgrade',
      'standard_subscriptions_add_seats',
      'standard_subscriptions_grant_pull',
      'standard_subscriptions_revoke_pull'
    ]) {
      expect(tools[toolName]).toBeDefined();
      expect(tools[toolName].tool.inputSchema.additionalProperties).toBe(false);
      await expect(tools[toolName].run({ collectionId: '42', creator: SUBSCRIBER, browser: true })).rejects.toThrow();
    }
    expect(tools.standard_subscriptions_upgrade.tool.inputSchema.required).toEqual(
      expect.arrayContaining(['collectionId', 'creator', 'toTier'])
    );
    expect(tools.standard_subscriptions_downgrade.tool.inputSchema.required).toEqual(
      expect.arrayContaining(['collectionId', 'creator', 'toTier', 'revokeAllowanceId'])
    );
    expect(tools.standard_subscriptions_add_seats.tool.inputSchema.required).toEqual(
      expect.arrayContaining(['collectionId', 'creator', 'seats'])
    );
    expect(tools.standard_subscriptions_revoke_pull.tool.inputSchema.required).toEqual(
      expect.arrayContaining(['collectionId', 'creator', 'allowanceId'])
    );
  });
});
