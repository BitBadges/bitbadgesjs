import { callTool } from '../registry.js';
import { buildSubscription } from '../../../core/builders/subscription.js';
import { normalizeToCreateOrUpdate } from '../../../cli/utils/normalizeMsg.js';
import { listStandardBuilders } from '../../../core/builders/input-schemas.js';
import { validateAddress } from '../../sdk/addressUtils.js';
import { paymentRequestExample } from '../../../cli/utils/payment-request-examples.js';

const TEST_CREATOR = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpdguex7';
const TEST_ETH_CREATOR = '0x1111111111111111111111111111111111111111';
const COLLECTION_BUILDER_IDS = new Set([
  'address-list',
  'auction',
  'bounty',
  'credit-token',
  'crowdfund',
  'custom-2fa',
  'payment-request',
  'prediction-market',
  'product-catalog',
  'quests',
  'smart-token',
  'spendable-credit',
  'subscription',
  'vault'
]);

describe('standard builder adapters', () => {
  it.each(listStandardBuilders())('builds the shipped $id example and rejects unsupported fields', async ({ id, example }) => {
    expect(example).toBeDefined();
    const addresses = JSON.stringify(example).match(/bb1[a-z0-9]+/g) ?? [];
    for (const address of addresses) expect(validateAddress(address).valid).toBe(true);
    const name = `build_${id.replace(/-/g, '_')}`;
    const result = await callTool(name, example);
    expect(result.isError).not.toBe(true);
    expect(result.result?.typeUrl).toMatch(/^\/tokenization\.Msg/);
    const unsupported = await callTool(name, { ...example, unsupportedGuardrail: true });
    expect(unsupported.isError).toBe(true);
    expect(unsupported.text).toContain('unsupportedGuardrail');
  });

  const collectionBuilders = listStandardBuilders().filter(({ id }) => COLLECTION_BUILDER_IDS.has(id));

  it.each(collectionBuilders)(
    'accepts optional creator on build_$id, populates value.creator, and passes validate_transaction',
    async ({ id, example }) => {
      const name = `build_${id.replace(/-/g, '_')}`;
      const built = await callTool(name, { ...example, creator: TEST_CREATOR });
      expect(built.isError).not.toBe(true);
      expect(built.result?.typeUrl).toBe('/tokenization.MsgCreateCollection');
      expect(built.result?.value?.creator).toBe(TEST_CREATOR);

      const validatedObj = await callTool('validate_transaction', { transaction: built.result });
      expect(validatedObj.isError).not.toBe(true);
      expect(validatedObj.result?.valid).toBe(true);

      const validatedJson = await callTool('validate_transaction', {
        transactionJson: JSON.stringify(built.result)
      });
      expect(validatedJson.isError).not.toBe(true);
      expect(validatedJson.result?.valid).toBe(true);
    }
  );

  const optionalCreatorBuilders = collectionBuilders.filter(({ example }) => !('creator' in example));

  it.each(optionalCreatorBuilders)(
    'allows omitting creator on build_$id and passes validate_transaction when creatorAddress is supplied',
    async ({ id, example }) => {
      const name = `build_${id.replace(/-/g, '_')}`;
      const built = await callTool(name, example);
      expect(built.isError).not.toBe(true);
      expect(built.result?.value?.creator).toBe('');

      const withoutCreator = await callTool('validate_transaction', {
        transactionJson: JSON.stringify(built.result)
      });
      expect(withoutCreator.result?.valid).toBe(false);
      expect(
        withoutCreator.result?.issues?.some((i: any) => i.path === 'messages[0].value.creator')
      ).toBe(true);

      const withCreatorAddress = await callTool('validate_transaction', {
        transactionJson: JSON.stringify(built.result),
        creatorAddress: TEST_CREATOR
      });
      expect(withCreatorAddress.isError).not.toBe(true);
      expect(withCreatorAddress.result?.valid).toBe(true);
    }
  );

  it('repro BB-525: build_smart_token accepts creator and passes validate_transaction out of the box', async () => {
    const built = await callTool('build_smart_token', {
      name: 'QA',
      description: 'QA',
      image: 'https://bitbadges.io/favicon.ico',
      backingCoin: 'ubadge',
      creator: TEST_CREATOR
    });
    expect(built.isError).not.toBe(true);
    expect(built.result?.value?.creator).toBe(TEST_CREATOR);

    const validated = await callTool('validate_transaction', {
      transactionJson: JSON.stringify(built.result)
    });
    expect(validated.isError).not.toBe(true);
    expect(validated.result?.valid).toBe(true);
  });

  it('normalizes 0x creator addresses to canonical bb1 and rejects invalid creator strings', async () => {
    const built = await callTool('build_smart_token', {
      name: 'QA',
      description: 'QA',
      image: 'https://bitbadges.io/favicon.ico',
      backingCoin: 'ubadge',
      creator: TEST_ETH_CREATOR
    });
    expect(built.isError).not.toBe(true);
    expect(built.result?.value?.creator).toMatch(/^bb1/);

    const validated = await callTool('validate_transaction', { transaction: built.result });
    expect(validated.isError).not.toBe(true);
    expect(validated.result?.valid).toBe(true);

    const invalid = await callTool('build_smart_token', {
      name: 'QA',
      description: 'QA',
      image: 'https://bitbadges.io/favicon.ico',
      backingCoin: 'ubadge',
      creator: 'notanaddress'
    });
    expect(invalid.isError).toBe(true);
    expect(invalid.text).toMatch(/Invalid creator address/);
  });

  it('accepts optional creator on build_payment_request_v2 and round-trips through validate_transaction', async () => {
    const example = paymentRequestExample('specific');
    const builtWithCreator = await callTool('build_payment_request_v2', {
      ...example,
      creator: TEST_CREATOR
    });
    expect(builtWithCreator.isError).not.toBe(true);
    expect(builtWithCreator.result?.value?.creator).toBe(TEST_CREATOR);

    const validated = await callTool('validate_transaction', {
      transactionJson: JSON.stringify(builtWithCreator.result)
    });
    expect(validated.isError).not.toBe(true);
    expect(validated.result?.valid).toBe(true);

    const builtWithoutCreator = await callTool('build_payment_request_v2', example);
    expect(builtWithoutCreator.isError).not.toBe(true);
    expect(builtWithoutCreator.result?.value?.creator).toBe('');

    const validatedViaBackfill = await callTool('validate_transaction', {
      transactionJson: JSON.stringify(builtWithoutCreator.result),
      creatorAddress: TEST_CREATOR
    });
    expect(validatedViaBackfill.isError).not.toBe(true);
    expect(validatedViaBackfill.result?.valid).toBe(true);
  });

  const params = { interval: 'monthly', price: 5, denom: 'BADGE', recipient: 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm', uri: 'https://example.com/meta.json' };
  it('builds through the same core operation as the CLI', async () => {
    const result = await callTool('build_subscription', params);
    expect(result.isError).not.toBe(true);
    expect(result.result).toEqual(normalizeToCreateOrUpdate(buildSubscription(params)));
  });

  it('rejects unsupported terms rather than quietly creating a different contract', async () => {
    expect((await callTool('build_subscription', { ...params, prorations: true })).isError).toBe(true);
  });
});
