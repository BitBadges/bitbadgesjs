import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../dist/esm/builder/server.js';
import { callTool } from '../dist/esm/builder/tools/registry.js';
import { executeInstalledCli } from '../dist/esm/builder/tools/standardActions.js';
import { listStandardBuilders } from '../dist/esm/core/builders/input-schemas.js';
import { BitBadgesCollection } from '../dist/esm/api-indexer/BitBadgesCollection.js';
import { AddressList } from '../dist/esm/core/addressLists.js';
import { generateAliasAddressForDenom } from '../dist/esm/core/aliases.js';
import { PAYMENT_REQUEST_EXAMPLES, paymentRequestExample } from '../dist/esm/cli/utils/payment-request-examples.js';
import { saveSigningRequest } from '../dist/esm/cli/utils/signing-requests.js';

const CONCURRENCY = Math.max(1, Math.min(4, cpus().length));

async function runPool(tasks: readonly (() => Promise<void>)[], limit = CONCURRENCY): Promise<void> {
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      await tasks[idx]!();
    }
  }
  const workerCount = Math.min(limit, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}

const sandbox = mkdtempSync(path.join(tmpdir(), 'bb-agent-workflows-'));
const entry = path.resolve('dist/cjs/cli/index.js');
const clock = path.join(sandbox, 'clock.cjs');
const launcher = path.join(sandbox, 'bitbadges-cli');
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
writeFileSync(clock, 'Date.now = () => 1893456000000;\n');
writeFileSync(launcher, `#!/bin/sh\nexec ${quote(process.execPath)} --require ${quote(clock)} ${quote(entry)} "$@"\n`);
chmodSync(launcher, 0o755);
const keys = ['BITBADGES_CLI_PATH', 'BITBADGES_CONFIG_DIR', 'BITBADGES_API_URL', 'BITBADGES_API_KEY'] as const;
const prior = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
process.env.BITBADGES_CLI_PATH = launcher;
process.env.BITBADGES_CONFIG_DIR = sandbox;
process.env.BITBADGES_API_KEY = 'local-fixture-key';
const originalNow = Date.now;
Date.now = () => 1893456000000;
const collections = new Map<string, any>();
const unexpected: string[] = [];
let failBalances = false;
let incomingApprovals: any[] = [];
const api = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const match = url.pathname.match(/^\/api\/v0\/collection\/([^/]+)(.*)$/);
  res.setHeader('Content-Type', 'application/json');
  if (match && collections.has(match[1])) {
    if (match[2].startsWith('/balance/')) {
      if (failBalances) {
        res.statusCode = 503;
        res.end(JSON.stringify({ errorMessage: 'Fixture balance lookup unavailable' }));
        return;
      }
      res.end(JSON.stringify({ incomingApprovals, balances: [] }));
      return;
    }
    if (match[2] === '/owners') {
      res.end(JSON.stringify({ owners: [], pagination: { hasMore: false } }));
      return;
    }
    if (!match[2]) {
      res.end(JSON.stringify({ collection: collections.get(match[1]) }));
      return;
    }
  }
  unexpected.push(`${req.method} ${url.pathname}`);
  res.statusCode = 404;
  res.end('{}');
});
await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
process.env.BITBADGES_API_URL = `http://127.0.0.1:${(api.address() as { port: number }).port}/api/v0`;
const server = createServer();
const client = new Client({ name: 'agent-workflow-test', version: '1.0.0' });
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
await server.connect(serverTransport);
await client.connect(clientTransport);
let actions = 0;
const creator = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';
function collectionFixture(value: any, collectionId: string) {
  function details(value: any): any {
    if (Array.isArray(value)) return value.map(details);
    if (!value || typeof value !== 'object') return value;
    const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, details(item)]));
    for (const key of ['fromList', 'toList', 'initiatedByList']) {
      if (typeof value[`${key}Id`] === 'string') result[key] = AddressList.getReservedAddressList(value[`${key}Id`]);
    }
    return result;
  }
  return new BitBadgesCollection(
    details({
      cosmosCoinWrapperPaths: [],
      aliasPaths: [],
      invariants: {},
      ...value,
      collectionId,
      _docId: collectionId,
      createdBy: creator,
      createdBlock: '1',
      createdTimestamp: '1',
      updateHistory: [],
      activity: [],
      owners: [],
      challengeTrackers: [],
      approvalTrackers: [],
      listings: [],
      claims: [],
      views: {}
    })
  ).convert(String);
}
async function action(name: string, input: Record<string, unknown>, nativeArgs: string[]) {
  const [result, native] = await Promise.all([
    client.callTool({ name, arguments: input }),
    executeInstalledCli(nativeArgs)
  ]);
  assert.ok(!result.isError, `${name}: ${JSON.stringify(result)}`);
  assert.equal(native.ok, true, JSON.stringify(native));
  assert.deepEqual(result.structuredContent, native, `${name} CLI/MCP parity`);
  actions++;
  return native.data;
}

try {
  const families = [
    ['payment-request', 'pay-requests', 'pay', {}],
    ['subscription', 'subscriptions', 'claim', {}],
    ['smart-token', 'smart-tokens', 'deposit', { amount: '1', baseUnits: true }],
    ['credit-token', 'credit-tokens', 'purchase', { units: '1' }],
    ['product-catalog', 'products', 'purchase', { tokenId: '1' }],
    ['auction', 'auctions', 'cancel-bid', { approvalId: 'example-bid' }],
    ['crowdfund', 'crowdfunds', 'contribute', { amount: '1', baseUnits: true }],
    ['bounty', 'bounties', 'accept', {}],
    ['prediction-market', 'prediction-markets', 'cancel', { approvalId: 'example-order', side: 'buy' }]
  ] as const;
  const publicDefinition = listStandardBuilders().find((item) => item.id === 'payment-request')!;
  const publicInvoice = await callTool('build_payment_request', { ...publicDefinition.example, payer: 'All' });
  assert.ok(!publicInvoice.isError, publicInvoice.text);
  collections.set('90001', collectionFixture(publicInvoice.result.value, '90001'));
  const publicCollection = collections.get('90001');
  assert.equal(publicCollection.collectionApprovals.length, 1);
  publicCollection.collectionApprovals[0].version = '7';

  // Pre-build all fixture collections with deterministic IDs before running concurrent CLI/MCP actions
  let subscriptionId = '';
  const familySpecs: Array<{
    builder: (typeof families)[number][0];
    family: (typeof families)[number][1];
    verb: (typeof families)[number][2];
    extra: (typeof families)[number][3];
    collectionId: string;
  }> = [];
  for (const [builder, family, verb, extra] of families) {
    const definition = listStandardBuilders().find((item) => item.id === builder)!;
    const proposal = await callTool(`build_${builder.replace(/-/g, '_')}`, definition.example);
    assert.ok(!proposal.isError, proposal.text);
    const collectionId = String(collections.size + 1);
    collections.set(collectionId, collectionFixture(proposal.result.value, collectionId));
    if (builder === 'subscription') subscriptionId = collectionId;
    familySpecs.push({ builder, family, verb, extra, collectionId });
  }

  const paymentExampleTasks: Array<() => Promise<void>> = [];
  for (const example of PAYMENT_REQUEST_EXAMPLES) {
    const params = paymentRequestExample(example.id);
    const built = await callTool('build_payment_request_v2', params);
    assert.ok(!built.isError, built.text);
    const collectionId = String(collections.size + 1);
    collections.set(collectionId, collectionFixture(built.result.value, collectionId));
    for (const obligation of params.obligations) {
      const payer = obligation.payer.kind === 'addresses' ? obligation.payer.addresses[0] : 'bb1p0rrel3365scadq5k9pv0x0zp9j22js6dnw70d';
      paymentExampleTasks.push(async () => {
        await action('standard_pay_requests_pay', { collectionId, creator: payer, obligation: obligation.id }, [
          'pay-requests',
          'pay',
          collectionId,
          '--creator',
          payer,
          '--obligation',
          obligation.id
        ]);
      });
    }
  }

  // BB-303: vault, ibc-token, and issuer-controlled fixtures
  const recovery = 'bb1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zql3w7';
  const vaultBuilt = await callTool('build_vault', {
    backingCoin: 'BADGE',
    symbol: 'vBADGE',
    emergencyRecovery: recovery,
    uri: 'https://example.com/vault.json'
  });
  assert.ok(!vaultBuilt.isError, vaultBuilt.text);
  const vaultId = String(collections.size + 1);
  collections.set(vaultId, collectionFixture(vaultBuilt.result.value, vaultId));

  const baseCollectionFields = {
    collectionMetadata: { uri: 'https://example.com/meta.json', customData: '' },
    tokenMetadata: [{ uri: 'https://example.com/token.json', customData: '', tokenIds: [{ start: '1', end: '1' }] }],
    customData: '',
    isArchived: false,
    collectionPermissions: {
      canDeleteCollection: [],
      canArchiveCollection: [],
      canUpdateStandards: [],
      canUpdateCustomData: [],
      canUpdateManager: [],
      canUpdateCollectionMetadata: [],
      canUpdateValidTokenIds: [],
      canUpdateTokenMetadata: [],
      canUpdateCollectionApprovals: [],
      canAddMoreAliasPaths: [],
      canAddMoreCosmosCoinWrapperPaths: []
    },
    defaultBalances: {
      balances: [],
      outgoingApprovals: [],
      incomingApprovals: [],
      autoApproveAllIncomingTransfers: true,
      autoApproveSelfInitiatedOutgoingTransfers: true,
      autoApproveSelfInitiatedIncomingTransfers: true,
      userPermissions: {
        canUpdateIncomingApprovals: [],
        canUpdateOutgoingApprovals: [],
        canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
        canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
        canUpdateAutoApproveAllIncomingTransfers: []
      }
    }
  };

  const ibcId = String(collections.size + 1);
  const ibcDenom = 'umytoken';
  const ibcAddress = generateAliasAddressForDenom(ibcDenom);
  collections.set(
    ibcId,
    collectionFixture(
      {
        ...baseCollectionFields,
        manager: '',
        standards: ['IBC Token Factory'],
        validTokenIds: [{ start: '1', end: '1' }],
        cosmosCoinWrapperPaths: [
          {
            denom: ibcDenom,
            symbol: 'MYT',
            address: ibcAddress,
            denomUnits: [{ symbol: 'MYT', decimals: '6', isDefaultDisplay: true, metadata: { uri: '', customData: '' } }],
            metadata: { uri: '', customData: '' },
            conversion: {
              sideA: { amount: '1' },
              sideB: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '18446744073709551615' }] }]
            },
            allowOverrideWithAnyValidToken: false
          }
        ],
        collectionApprovals: [
          {
            approvalId: 'ibc-wrap',
            fromListId: 'All',
            toListId: 'All',
            initiatedByListId: 'All',
            tokenIds: [{ start: '1', end: '1' }],
            transferTimes: [{ start: '1', end: '18446744073709551615' }],
            ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
            version: '0',
            approvalCriteria: { allowSpecialWrapping: true }
          }
        ]
      },
      ibcId
    )
  );

  const issuerId = String(collections.size + 1);
  collections.set(
    issuerId,
    collectionFixture(
      {
        ...baseCollectionFields,
        manager: creator,
        standards: ['Issuer-Controlled Tokens'],
        validTokenIds: [{ start: '1', end: '10' }],
        collectionApprovals: [
          {
            approvalId: 'issuer-mint',
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: creator,
            tokenIds: [{ start: '1', end: '10' }],
            transferTimes: [{ start: '1', end: '18446744073709551615' }],
            ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
            version: '0',
            approvalCriteria: { overridesFromOutgoingApprovals: true, overridesToIncomingApprovals: true }
          },
          {
            approvalId: 'issuer-transfer',
            fromListId: '!Mint',
            toListId: 'All',
            initiatedByListId: creator,
            tokenIds: [{ start: '1', end: '10' }],
            transferTimes: [{ start: '1', end: '18446744073709551615' }],
            ownershipTimes: [{ start: '1', end: '18446744073709551615' }],
            version: '0',
            approvalCriteria: { overridesFromOutgoingApprovals: true, overridesToIncomingApprovals: true }
          }
        ]
      },
      issuerId
    )
  );

  const requestId = 'a'.repeat(32);
  saveSigningRequest({
    version: 2,
    requestId,
    expectedAddress: creator,
    network: 'mainnet',
    chain: 'cosmos',
    chainId: 'bitbadges-1',
    evmChainId: '50024',
    expiresAt: Date.now() + 60000,
    signOnly: false,
    txsInfo: [{ type: 'MsgSend', msg: {} }]
  });

  // Phase 1: independent read-only / per-collection workflow tasks run with bounded concurrency
  const phase1Tasks: Array<() => Promise<void>> = [
    async () => {
      const payment = await action('standard_pay_requests_pay', { collectionId: '90001', creator }, ['pay-requests', 'pay', '90001', '--creator', creator]);
      assert.equal(payment.value.transfers[0].prioritizedApprovals[0].version, '7');
    },
    ...(
      [
        ['products', 'standard_products_show'],
        ['credit-tokens', 'standard_credit_tokens_show'],
        ['subscriptions', 'standard_subscriptions_list']
      ] as const
    ).map(([family, tool]) => async () => {
      const [native, mcp] = await Promise.all([
        executeInstalledCli([family, family === 'subscriptions' ? 'list' : 'show', '90001']),
        client.callTool({ name: tool, arguments: { collectionId: '90001' } })
      ]);
      assert.equal(native.ok, false);
      assert.match(native.error.message, /not a valid/i);
      assert.equal(mcp.isError, true);
      assert.deepEqual(mcp.structuredContent, native);
    }),
    ...familySpecs.map(({ builder, family, verb, extra, collectionId }) => async () => {
      const input = { collectionId, creator, ...extra };
      const native = [family, verb, '--creator', creator];
      for (const [key, value] of Object.entries(extra)) {
        if (key === 'approvalId') continue;
        const flag = '--' + key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
        native.push(value === true ? flag : `${flag}=${value}`);
      }
      native.push('--', collectionId);
      if ('approvalId' in extra) native.push(extra.approvalId);
      await action(`standard_${family}_${verb}`.replace(/-/g, '_'), input, native);
      if (builder === 'smart-token') {
        const [inspected, shown] = await Promise.all([
          action('standard_standards_inspect', { collectionId, family: 'smart-token' }, [
            'standards',
            'inspect',
            collectionId,
            '--family',
            'smart-token'
          ]),
          action('standard_smart_tokens_show', { collectionId }, ['smart-tokens', 'show', collectionId])
        ]);
        assert.equal(inspected.configurationSupported, true);
        assert.equal(inspected.eligibility, 'not-checked');
        assert.equal(shown.depositApprovalId, 'smart-token-deposit');
        assert.equal(typeof shown.tradable, 'boolean');
        assert.equal(shown.status, undefined);

        const c = collections.get(collectionId);
        c.collectionApprovals.push({ ...c.collectionApprovals[0], approvalId: 'alternate-deposit', version: '7' });
        const [ambiguous, exact, ...invalids] = await Promise.all([
          executeInstalledCli(['smart-tokens', 'deposit', collectionId, '--creator', creator, '--amount', '1', '--base-units']),
          action(
            'standard_smart_tokens_deposit',
            { collectionId, creator, amount: '9007199.254740993', approvalId: 'alternate-deposit' },
            ['smart-tokens', 'deposit', collectionId, '--creator', creator, '--amount', '9007199.254740993', '--approval-id', 'alternate-deposit']
          ),
          ...['0', '-1', '1e3', '1.0000000001'].map((amount) =>
            executeInstalledCli([
              'smart-tokens',
              'deposit',
              collectionId,
              '--creator',
              creator,
              '--amount',
              amount,
              '--approval-id',
              'alternate-deposit'
            ]).then((invalid) => ({ amount, invalid }))
          )
        ]);
        assert.equal(ambiguous.ok, false);
        assert.match(ambiguous.error.message, /approval-id/);
        assert.equal(exact.value.transfers[0].balances[0].amount, '9007199254740993');
        assert.equal(exact.value.transfers[0].prioritizedApprovals[0].version, '7');
        for (const { amount, invalid } of invalids) {
          assert.equal(invalid.ok, false, amount);
        }
        c.invariants.cosmosCoinBackedPath.conversion.sideA.amount = '2';
        const unsupported = await action('standard_standards_inspect', { collectionId, family: 'smart-token' }, [
          'standards',
          'inspect',
          collectionId,
          '--family',
          'smart-token'
        ]);
        assert.equal(unsupported.recognized, true);
        assert.equal(unsupported.configurationSupported, false);
      }
      if (builder === 'credit-token') {
        const units = '9007199254740993';
        const quote = await action('standard_credit_tokens_quote', { collectionId, units }, ['credit-tokens', 'quote', collectionId, '--units', units]);
        assert.equal(quote.requestedMultiplier, units);
        assert.equal(quote.actualMultiplier, units);
        assert.equal(quote.payment.baseAmount, units);
        assert.equal(quote.remainingCredits, null);
        const approval = collections.get(collectionId).collectionApprovals[0];
        approval.approvalCriteria.predeterminedBalances.incrementedBalances.maxScalingMultiplier = '2';
        const [rejected, cliRejected] = await Promise.all([
          client.callTool({ name: 'standard_credit_tokens_purchase', arguments: { collectionId, creator, units: '3' } }),
          executeInstalledCli(['credit-tokens', 'purchase', collectionId, '--creator', creator, '--units', '3'])
        ]);
        assert.equal(rejected.isError, true, 'over-limit purchase must fail rather than shrink');
        assert.equal(cliRejected.ok, false);
        assert.match(cliRejected.error.message, /maximum 2/);
      }
    }),
    ...(['enable-renewal', 'subscribe'] as const).map((verb) => async () => {
      await action(`standard_subscriptions_${verb.replace(/-/g, '_')}`, { collectionId: subscriptionId, creator, approvalId: 'fixture-renewal' }, [
        'subscriptions',
        verb,
        subscriptionId,
        '--creator',
        creator,
        '--approval-id',
        'fixture-renewal'
      ]);
    }),
    ...paymentExampleTasks,
    async () => {
      const vaultShown = await action('standard_vault_show', { collectionId: vaultId }, ['vault', 'show', vaultId]);
      assert.equal(vaultShown.configurationSupported, true);
      assert.equal(vaultShown.emergencyRecovery.recoveryAddress, recovery);
    },
    async () => {
      await action('standard_vault_status', { collectionId: vaultId }, ['vault', 'status', vaultId]);
    },
    async () => {
      await action('standard_vault_deposit', { collectionId: vaultId, creator, amount: '1', baseUnits: true }, [
        'vault',
        'deposit',
        '--creator',
        creator,
        '--amount=1',
        '--base-units',
        '--',
        vaultId
      ]);
    },
    async () => {
      await action('standard_vault_withdraw', { collectionId: vaultId, creator, amount: '1', baseUnits: true }, [
        'vault',
        'withdraw',
        '--creator',
        creator,
        '--amount=1',
        '--base-units',
        '--',
        vaultId
      ]);
    },
    async () => {
      const migrated = await action(
        'standard_vault_emergency_migrate',
        { collectionId: vaultId, creator: recovery, from: creator, amount: '1', baseUnits: true },
        ['vault', 'emergency-migrate', '--creator', recovery, '--from', creator, '--amount=1', '--base-units', '--', vaultId]
      );
      assert.equal(migrated.value.transfers[0].toAddresses[0], recovery);
    },
    async () => {
      const ibcShown = await action('standard_ibc_token_show', { collectionId: ibcId }, ['ibc-token', 'show', ibcId]);
      assert.equal(ibcShown.configurationSupported, true);
      assert.equal(ibcShown.wrapperPaths[0].fullDenom, `badges:${ibcId}:${ibcDenom}`);
    },
    async () => {
      await action('standard_ibc_token_status', { collectionId: ibcId }, ['ibc-token', 'status', ibcId]);
    },
    async () => {
      const wrapped = await action('standard_ibc_token_wrap', { collectionId: ibcId, creator, amount: '2.5' }, [
        'ibc-token',
        'wrap',
        '--creator',
        creator,
        '--amount=2.5',
        '--',
        ibcId
      ]);
      assert.equal(wrapped.value.transfers[0].balances[0].amount, '2500000');
      assert.equal(wrapped.value.transfers[0].toAddresses[0], ibcAddress);
    },
    async () => {
      const unwrapped = await action('standard_ibc_token_unwrap', { collectionId: ibcId, creator, amount: '500000', baseUnits: true }, [
        'ibc-token',
        'unwrap',
        '--creator',
        creator,
        '--amount=500000',
        '--base-units',
        '--',
        ibcId
      ]);
      assert.equal(unwrapped.value.transfers[0].from, ibcAddress);
    },
    async () => {
      const issuerShown = await action('standard_issuer_controlled_show', { collectionId: issuerId }, ['issuer-controlled', 'show', issuerId]);
      assert.equal(issuerShown.configurationSupported, true);
      assert.equal(issuerShown.manager, creator);
    },
    async () => {
      await action('standard_issuer_controlled_status', { collectionId: issuerId }, ['issuer-controlled', 'status', issuerId]);
    },
    async () => {
      await action('standard_issuer_controlled_mint', { collectionId: issuerId, creator, to: recovery, tokenId: '1', amount: '5' }, [
        'issuer-controlled',
        'mint',
        '--creator',
        creator,
        '--to',
        recovery,
        '--token-id=1',
        '--amount=5',
        '--',
        issuerId
      ]);
    },
    async () => {
      await action(
        'standard_issuer_controlled_transfer',
        { collectionId: issuerId, creator, from: recovery, to: creator, tokenId: '1', amount: '2' },
        ['issuer-controlled', 'transfer', '--creator', creator, '--from', recovery, '--to', creator, '--token-id=1', '--amount=2', '--', issuerId]
      );
    },
    async () => {
      await action('standard_issuer_controlled_revoke', { collectionId: issuerId, creator, from: recovery, tokenId: '1', amount: '1' }, [
        'issuer-controlled',
        'revoke',
        '--creator',
        creator,
        '--from',
        recovery,
        '--token-id=1',
        '--amount=1',
        '--',
        issuerId
      ]);
    },
    async () => {
      const frozen = await action('standard_issuer_controlled_freeze', { collectionId: issuerId, creator }, [
        'issuer-controlled',
        'freeze',
        '--creator',
        creator,
        '--',
        issuerId
      ]);
      assert.equal(frozen.typeUrl, '/tokenization.MsgUniversalUpdateCollection');
      assert.equal(frozen.value.manager, '');
    },
    async () => {
      assert.deepEqual((await executeInstalledCli(['dev', 'requests', 'list'])).data.requestIds, [requestId]);
    },
    ...(['status', 'resume'] as const).map((verb) => async () => {
      const result = await executeInstalledCli(['dev', 'requests', verb, requestId]);
      assert.equal(result.ok, true);
      assert.equal(result.data.outcome, 'unknown');
      assert.equal(result.data.retrySafe, false);
      assert.equal(result.data.canResume, false);
      assert.equal(result.data.signUrl, undefined);
    }),
    async () => {
      const recovered = await client.callTool({ name: 'signing_request_status', arguments: { requestId, resume: true } });
      assert.equal(recovered.isError, undefined);
      assert.equal((recovered.structuredContent as any).outcome, 'unknown');
    }
  ];

  await runPool(phase1Tasks);

  // Phase 2: tests that mutate shared HTTP fixture flags (`incomingApprovals`, `failBalances`)
  const unrelated = {
    approvalId: 'unrelated-consent',
    fromListId: 'All',
    initiatedByListId: creator,
    tokenIds: [{ start: '9', end: '9' }],
    transferTimes: [{ start: '1', end: '18446744073709551615' }],
    ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
  };
  incomingApprovals = [unrelated];
  const renewal = await action('standard_subscriptions_enable_renewal', { collectionId: subscriptionId, creator, approvalId: 'fixture-renewal' }, [
    'subscriptions',
    'enable-renewal',
    subscriptionId,
    '--creator',
    creator,
    '--approval-id',
    'fixture-renewal'
  ]);
  assert.ok(renewal.value.incomingApprovals.some((approval: any) => approval.approvalId === 'unrelated-consent'));

  failBalances = true;
  const [failed, unsafe] = await Promise.all([
    client.callTool({ name: 'standard_subscriptions_enable_renewal', arguments: { collectionId: subscriptionId, creator } }),
    client.callTool({ name: 'standard_pay_requests_pay', arguments: { collectionId: '1', creator, browser: true } })
  ]);
  assert.equal(failed.isError, true);
  assert.equal(unsafe.isError, true);

  assert.deepEqual(unexpected, []);
  console.log(
    `Agent workflows passed: ${actions} CLI/MCP proposal comparisons across nine standard families and all nine payment examples; approval preservation, failure propagation, and lost-listener recovery verified. Local HTTP fixtures only, no signing or broadcast.`
  );
} finally {
  await client.close();
  await server.close();
  await new Promise<void>((resolve) => api.close(() => resolve()));
  Date.now = originalNow;
  for (const key of keys) {
    if (prior[key] === undefined) delete process.env[key];
    else process.env[key] = prior[key];
  }
  rmSync(sandbox, { recursive: true, force: true });
}
