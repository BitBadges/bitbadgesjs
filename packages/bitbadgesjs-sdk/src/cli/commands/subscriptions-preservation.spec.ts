import { subscriptionsCommand } from './subscriptions.js';
import * as indexer from '../utils/indexer-options.js';
import { buildSubscription } from '../../core/builders/subscription.js';
import { normalizeForReview } from '../../core/review-normalize.js';
import { convertToBitBadgesAddress } from '../../address-converter/converter.js';

jest.mock('../utils/indexer-options.js', () => ({
  ...jest.requireActual('../utils/indexer-options.js'),
  callIndexer: jest.fn(),
  emitIndexerResult: jest.fn(),
  emitIndexerError: jest.fn()
}));
const address = convertToBitBadgesAddress('0x1111111111111111111111111111111111111111');
const collection = () =>
  normalizeForReview(buildSubscription({ interval: 'daily', price: 1, denom: 'BADGE', recipient: address, uri: 'https://example.com/sub.json' }));

describe('subscription approval replacement read safety (granular MsgSetIncomingApproval / MsgDeleteIncomingApproval)', () => {
  afterEach(() => jest.clearAllMocks());
  it.each(['enable-renewal', 'subscribe', 'cancel'])('does not prepare %s after a failed state read', async (action) => {
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) => {
      if (path.includes('/balance/')) throw new Error('State service unavailable');
      return collection();
    });
    await subscriptionsCommand.parseAsync([action, '1', '--creator', address], { from: 'user' });
    expect(indexer.emitIndexerResult).not.toHaveBeenCalled();
    expect(indexer.emitIndexerError).toHaveBeenCalledWith(expect.objectContaining({ message: 'State service unavailable' }));
  });
  it('accepts explicit empty approvals when enabling initial renewal consent via granular MsgSetIncomingApproval', async () => {
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/') ? { incomingApprovals: [] } : collection()
    );
    await subscriptionsCommand.parseAsync(['enable-renewal', '1', '--creator', address], { from: 'user' });
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    const emitted = (indexer.emitIndexerResult as jest.Mock).mock.calls[0][0];
    expect(emitted.typeUrl).toBe('/tokenization.MsgSetIncomingApproval');
    expect(emitted.value.approval).toBeDefined();
    expect(emitted.value.approval.fromListId).toBe('Mint');
  });
  it('re-reads state and uses granular MsgSetIncomingApproval without overwriting unrelated approvals', async () => {
    const unrelated = {
      approvalId: 'receive-from-friend',
      fromListId: address,
      initiatedByListId: 'All',
      tokenIds: [{ start: '1', end: '1' }],
      transferTimes: [{ start: '1', end: '18446744073709551615' }],
      ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
      approvalCriteria: {},
      uri: 'https://example.com/friend',
      customData: 'preserve-me'
    };
    let reads = 0;
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/') ? { incomingApprovals: reads++ === 0 ? [] : [unrelated] } : collection()
    );
    await subscriptionsCommand.parseAsync(['enable-renewal', '1', '--creator', address], { from: 'user' });
    await subscriptionsCommand.parseAsync(['enable-renewal', '1', '--creator', address], { from: 'user' });
    expect(indexer.emitIndexerError).not.toHaveBeenCalled();
    expect(reads).toBe(2);
    const messages = (indexer.emitIndexerResult as jest.Mock).mock.calls.map(([message]) => message);
    expect(messages[0].typeUrl).toBe('/tokenization.MsgSetIncomingApproval');
    expect(messages[1].typeUrl).toBe('/tokenization.MsgSetIncomingApproval');
    expect(messages[1].value.approval.approvalId).not.toBe('receive-from-friend');
  });
  it.each(['enable-renewal', 'subscribe', 'cancel'])('rejects malformed and duplicate current approvals for %s', async (action) => {
    for (const incomingApprovals of [[null], [{}], [{ approvalId: 'same' }, { approvalId: 'same' }]]) {
      jest.clearAllMocks();
      (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
        path.includes('/balance/') ? { incomingApprovals } : collection()
      );
      await subscriptionsCommand.parseAsync([action, '1', '--creator', address], { from: 'user' });
      expect(indexer.emitIndexerResult).not.toHaveBeenCalled();
      expect(indexer.emitIndexerError).toHaveBeenCalled();
    }
  });
  it.each(['enable-renewal', 'subscribe'])('rejects a requested approval ID colliding with unrelated consent in %s', async (action) => {
    const unrelated = {
      approvalId: 'friend',
      fromListId: address,
      initiatedByListId: 'All',
      tokenIds: [{ start: '1', end: '1' }],
      transferTimes: [{ start: '1', end: '18446744073709551615' }],
      ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
    };
    (indexer.callIndexer as jest.Mock).mockImplementation(async (_method, path) =>
      path.includes('/balance/') ? { incomingApprovals: [unrelated] } : collection()
    );
    await subscriptionsCommand.parseAsync([action, '1', '--creator', address, '--approval-id', 'friend'], { from: 'user' });
    expect(indexer.emitIndexerResult).not.toHaveBeenCalled();
    expect(indexer.emitIndexerError).toHaveBeenCalled();
  });
});
