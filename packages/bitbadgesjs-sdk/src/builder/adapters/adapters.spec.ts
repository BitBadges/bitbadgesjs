import { tool, zodSchema, type Tool, type ToolSet } from 'ai';
import { isToolRemoteSafe, toolRegistry } from '../tools/registry.js';
import {
  createBitBadgesAiSdkTools,
  jsonSchemaPropertyToZod,
  type BitBadgesAiSdkTool
} from './index.js';

const COSMOS_ADDR = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';
const SOLANA_PUBKEY = '11111111111111111111111111111111';

describe('Vercel AI SDK Adapter (BB-365)', () => {
  const prevSolanaEnv = process.env.BITBADGES_EXPERIMENTAL_SOLANA;
  const prevCodeModeEnv = process.env.BITBADGES_EXPERIMENTAL_CODEMODE;
  const prevToolsetsEnv = process.env.BITBADGES_MCP_TOOLSETS;

  beforeEach(() => {
    delete process.env.BITBADGES_EXPERIMENTAL_SOLANA;
    delete process.env.BITBADGES_EXPERIMENTAL_CODEMODE;
    delete process.env.BITBADGES_MCP_TOOLSETS;
  });

  afterAll(() => {
    if (prevSolanaEnv === undefined) delete process.env.BITBADGES_EXPERIMENTAL_SOLANA;
    else process.env.BITBADGES_EXPERIMENTAL_SOLANA = prevSolanaEnv;
    if (prevCodeModeEnv === undefined) delete process.env.BITBADGES_EXPERIMENTAL_CODEMODE;
    else process.env.BITBADGES_EXPERIMENTAL_CODEMODE = prevCodeModeEnv;
    if (prevToolsetsEnv === undefined) delete process.env.BITBADGES_MCP_TOOLSETS;
    else process.env.BITBADGES_MCP_TOOLSETS = prevToolsetsEnv;
  });

  describe('Remote vs. Local single-source-of-truth capability boundaries', () => {
    it('excludes all non-remoteSafe tools (standard_*, request_browser_review, run_bitbadges_script, run_lifecycle, verify_standards) in remote mode', () => {
      const remoteTools = createBitBadgesAiSdkTools(); // defaults to mode: 'remote'
      const remoteAllToolsets = createBitBadgesAiSdkTools({ mode: 'remote', toolsets: 'all' });
      const localTools = createBitBadgesAiSdkTools({ mode: 'local' });

      const remoteNames = Object.keys(remoteTools);
      const remoteAllNames = Object.keys(remoteAllToolsets);
      const localNames = Object.keys(localTools);

      // Default remote surface stays lean & stateless (< 100 tools; excludes stateful session mutators)
      expect(remoteNames.length).toBeGreaterThan(20);
      expect(remoteNames.length).toBeLessThan(80);
      expect(remoteAllNames.length).toBeGreaterThan(remoteNames.length);
      expect(localNames.length).toBeGreaterThan(remoteAllNames.length);

      // Zero standard_* CLI-spawning tools in remote mode (default AND toolsets: 'all')
      expect(remoteNames.filter((n) => n.startsWith('standard_'))).toEqual([]);
      expect(remoteAllNames.filter((n) => n.startsWith('standard_'))).toEqual([]);

      // Zero local-only tools in remote mode
      for (const forbidden of [
        'request_browser_review',
        'run_bitbadges_script',
        'run_lifecycle',
        'lifecycle_schema',
        'get_lifecycle_capabilities',
        'get_lifecycle_template',
        'verify_lifecycle_intent',
        'list_signing_requests',
        'signing_request_status',
        'environment_diagnostics',
        'verify_standards'
      ]) {
        expect(remoteTools[forbidden]).toBeUndefined();
        expect(remoteAllToolsets[forbidden]).toBeUndefined();
      }

      // Every exposed remote tool MUST satisfy isToolRemoteSafe === true
      for (const name of [...remoteNames, ...remoteAllNames]) {
        expect(isToolRemoteSafe(name)).toBe(true);
      }

      // Dropped duplicate verify_standards is absent in local mode too
      expect(localTools.verify_standards).toBeUndefined();

      // Core canonical registry tools ARE present in default remote mode
      for (const expected of [
        'compile_spec',
        'decompile_collection',
        'diff_compile_spec',
        'simulate_transaction_diff',
        'describe_sdk',
        'search_api',
        'build_payment_request_v2',
        'review_collection',
        'get_review_url'
      ]) {
        expect(remoteTools[expected]).toBeDefined();
      }

      // Stateful session mutators are excluded by default in remote mode, opt-in via toolsets: 'all' or ['session']
      expect(remoteTools.set_standards).toBeUndefined();
      expect(remoteAllToolsets.set_standards).toBeDefined();

      // Local mode exposes local-only tools
      expect(localTools.run_lifecycle).toBeDefined();
      expect(localTools.request_browser_review).toBeDefined();
      expect(localTools.run_bitbadges_script).toBeDefined();
      expect(localNames.filter((n) => n.startsWith('standard_')).length).toBeGreaterThan(50);
      expect(localNames.length).toBe(Object.keys(toolRegistry).length);
    });

    it('honors toolsets filtering cleanly without injecting extra tools', () => {
      const utilities = createBitBadgesAiSdkTools({ mode: 'remote', toolsets: ['utilities'] });
      expect(utilities.convert_address).toBeDefined();
      expect(utilities.decompile_collection).toBeDefined();
      expect(utilities.compile_spec).toBeUndefined();
      expect(utilities.set_standards).toBeUndefined();
      expect(utilities.run_bitbadges_script).toBeUndefined();
    });
  });

  describe('JSON Schema -> Zod conversion fidelity (jsonSchemaPropertyToZod)', () => {
    it('preserves build_payment_request_v2 payer oneOf union and version const: 2 without degrading to z.unknown()', async () => {
      const tools = createBitBadgesAiSdkTools({ mode: 'remote' });
      const paymentTool = tools.build_payment_request_v2;
      expect(paymentTool).toBeDefined();

      const validAnyone = {
        version: 2,
        kind: 'payment-link',
        name: 'API Deposit',
        obligations: [
          {
            id: 'ob1',
            payer: { kind: 'anyone' },
            payouts: [{ recipient: COSMOS_ADDR, denom: 'ubadge', amount: '1000' }],
            startTime: '1700000000000',
            endTime: '1800000000000'
          }
        ]
      };
      expect(paymentTool.parameters.safeParse(validAnyone).success).toBe(true);

      const validAddresses = {
        ...validAnyone,
        obligations: [
          {
            ...validAnyone.obligations[0],
            payer: { kind: 'addresses', addresses: [COSMOS_ADDR] }
          }
        ]
      };
      expect(paymentTool.parameters.safeParse(validAddresses).success).toBe(true);

      // Invalid version !== 2 MUST be rejected by z.literal(2)
      const badVersion = paymentTool.parameters.safeParse({ ...validAnyone, version: 1 });
      expect(badVersion.success).toBe(false);

      // Invalid payer shape MUST be rejected (proves payer is a strict oneOf union, NOT z.unknown())
      const badPayerKind = paymentTool.parameters.safeParse({
        ...validAnyone,
        obligations: [{ ...validAnyone.obligations[0], payer: { kind: 'invalid' } }]
      });
      expect(badPayerKind.success).toBe(false);

      const missingAddresses = paymentTool.parameters.safeParse({
        ...validAnyone,
        obligations: [{ ...validAnyone.obligations[0], payer: { kind: 'addresses' } }]
      });
      expect(missingAddresses.success).toBe(false);

      const emptyAddresses = paymentTool.parameters.safeParse({
        ...validAnyone,
        obligations: [{ ...validAnyone.obligations[0], payer: { kind: 'addresses', addresses: [] } }]
      });
      expect(emptyAddresses.success).toBe(false);

      const duplicateAddresses = paymentTool.parameters.safeParse({
        ...validAnyone,
        obligations: [
          { ...validAnyone.obligations[0], payer: { kind: 'addresses', addresses: [COSMOS_ADDR, COSMOS_ADDR] } }
        ]
      });
      expect(duplicateAddresses.success).toBe(false);

      // Invalid execution returns structured validation error envelope
      const execBadVersion = await paymentTool.execute({ ...validAnyone, version: 3 });
      expect(execBadVersion.ok).toBe(false);
      if (!execBadVersion.ok) {
        expect(execBadVersion.error.code).toBe('ERR_INVALID_INPUT');
        expect(execBadVersion.error.category).toBe('validation');
      }
    });

    it('supports anyOf, allOf, minLength, maxLength, minItems, maxItems, non-string enum, and nullable', () => {
      const anyOfSchema = jsonSchemaPropertyToZod({
        anyOf: [{ type: 'string', minLength: 2, maxLength: 4 }, { type: 'integer', minimum: 10, maximum: 20 }]
      });
      expect(anyOfSchema.safeParse('ab').success).toBe(true);
      expect(anyOfSchema.safeParse('a').success).toBe(false);
      expect(anyOfSchema.safeParse('abcde').success).toBe(false);
      expect(anyOfSchema.safeParse(15).success).toBe(true);
      expect(anyOfSchema.safeParse(9).success).toBe(false);
      expect(anyOfSchema.safeParse(15.5).success).toBe(false);

      const allOfSchema = jsonSchemaPropertyToZod({
        allOf: [
          { type: 'object', required: ['a'], properties: { a: { type: 'string' } } },
          { type: 'object', required: ['b'], properties: { b: { type: 'integer' } } }
        ]
      });
      expect(allOfSchema.safeParse({ a: 'x', b: 1 }).success).toBe(true);
      expect(allOfSchema.safeParse({ a: 'x' }).success).toBe(false);

      const numericEnum = jsonSchemaPropertyToZod({ enum: [1, 2, 3] });
      expect(numericEnum.safeParse(2).success).toBe(true);
      expect(numericEnum.safeParse(4).success).toBe(false);

      const boundedArr = jsonSchemaPropertyToZod({
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: 2
      });
      expect(boundedArr.safeParse([]).success).toBe(false);
      expect(boundedArr.safeParse(['a', 'b']).success).toBe(true);
      expect(boundedArr.safeParse(['a', 'b', 'c']).success).toBe(false);

      const nullableStr = jsonSchemaPropertyToZod({ type: 'string', nullable: true });
      expect(nullableStr.safeParse(null).success).toBe(true);
      expect(nullableStr.safeParse('ok').success).toBe(true);
      expect(nullableStr.safeParse(42).success).toBe(false);
    });
  });

  describe('Feature flags & canonical execution (compile_spec, diff_compile_spec, run_bitbadges_script)', () => {
    it('gates Solana compilation and diff-compilation off by default and enables them with experimentalSolana: true', async () => {
      const defaultTools = createBitBadgesAiSdkTools({ mode: 'remote' });
      const solanaTools = createBitBadgesAiSdkTools({ mode: 'remote', experimentalSolana: true });

      const solSpec = {
        version: 1,
        ledger: 'solana',
        kind: 'fungible',
        creator: SOLANA_PUBKEY,
        name: 'Solana Pass',
        mutability: 'manager_controlled'
      };

      // Default: blocked even if model passes experimentalSolana: true in tool args
      const blockedCompile = await defaultTools.compile_spec.execute({
        spec: solSpec,
        experimentalSolana: true
      });
      expect(blockedCompile.ok).toBe(false);
      if (!blockedCompile.ok) {
        expect(blockedCompile.error.code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');
        expect(blockedCompile.error.category).toBe('capability');
      }

      // Opted-in: compile_spec succeeds
      const compiledSol = await solanaTools.compile_spec.execute({ spec: solSpec });
      expect(compiledSol.ok).toBe(true);
      if (!compiledSol.ok) throw new Error('expected Solana compile_spec to succeed');

      const liveSolCollection = { ...(compiledSol.data as any).collection, collectionId: '42' };
      const updatedSolSpec = { ...solSpec, name: 'Solana Pass v2' };

      // Default: diff_compile_spec blocks Solana
      const blockedDiff = await defaultTools.diff_compile_spec.execute({
        existing: liveSolCollection,
        desired: updatedSolSpec,
        experimentalSolana: true
      });
      expect(blockedDiff.ok).toBe(false);
      if (!blockedDiff.ok) {
        expect(blockedDiff.error.code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');
        expect(blockedDiff.error.category).toBe('capability');
      }

      // Opted-in: diff_compile_spec succeeds
      const diffedSol = await solanaTools.diff_compile_spec.execute({
        existing: liveSolCollection,
        desired: updatedSolSpec
      });
      expect(diffedSol.ok).toBe(true);
      if (diffedSol.ok) {
        expect((diffedSol.data as any).changedFields).toContain('collectionMetadata');
      }
    });

    it('executes Cosmos compile_spec, diff_compile_spec, and simulate_transaction_diff with structured error envelopes', async () => {
      const tools = createBitBadgesAiSdkTools({ mode: 'remote' });

      const compiled = await tools.compile_spec.execute({
        spec: {
          version: 1,
          ledger: 'cosmos',
          kind: 'subscription',
          creator: COSMOS_ADDR,
          name: 'Pro API Pass',
          minting: {
            durationMs: 2_592_000_000,
            price: { amount: '5000000', denom: 'ubadge' }
          },
          transferPolicy: { mode: 'non_transferable' },
          mutability: 'frozen'
        }
      });
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) throw new Error('expected Cosmos compile_spec to succeed');

      const simDiff = await tools.simulate_transaction_diff.execute({
        transaction: (compiled.data as any).transaction
      });
      expect(simDiff.ok).toBe(true);
      if (simDiff.ok) {
        expect((simDiff.data as any).verifiedStandards.failedStandards).toEqual([]);
        expect((simDiff.data as any).verifiedStandards.allClaimedVerified).toBe(true);
        expect((simDiff.data as any).verifiedStandards.verifiedStandards).toContain('Subscriptions');
      }

      // Frozen permission violation returns structured policy error
      const liveFrozen = { ...(compiled.data as any).collection, collectionId: '77' };
      const frozenEdit = await tools.diff_compile_spec.execute({
        existing: liveFrozen,
        desired: {
          version: 1,
          ledger: 'cosmos',
          kind: 'subscription',
          creator: COSMOS_ADDR,
          name: 'Renamed Frozen Pass',
          minting: {
            durationMs: 2_592_000_000,
            price: { amount: '5000000', denom: 'ubadge' }
          },
          transferPolicy: { mode: 'non_transferable' },
          mutability: 'frozen'
        }
      });
      expect(frozenEdit.ok).toBe(false);
      if (!frozenEdit.ok) {
        expect(frozenEdit.error.code).toBe('ERR_PERMISSION_FROZEN');
        expect(frozenEdit.error.category).toBe('policy');
      }

      // Missing subscription duration returns structured validation error
      const invalidSub = await tools.compile_spec.execute({
        spec: { kind: 'subscription', creator: COSMOS_ADDR, name: 'Missing Duration' }
      });
      expect(invalidSub.ok).toBe(false);
      if (!invalidSub.ok) {
        expect(invalidSub.error.code).toBe('ERR_SUBSCRIPTION_DURATION_REQUIRED');
        expect(invalidSub.error.category).toBe('validation');
      }
    });

    it('gates run_bitbadges_script behind experimentalCodeMode in local mode', async () => {
      const defaultLocal = createBitBadgesAiSdkTools({ mode: 'local', toolsets: ['utilities'] });
      expect(defaultLocal.run_bitbadges_script).toBeDefined();

      const blocked = await defaultLocal.run_bitbadges_script.execute({ code: 'return 1 + 1;' });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.error.code).toBe('ERR_EXPERIMENTAL_CODEMODE_DISABLED');
        expect(blocked.error.category).toBe('capability');
      }

      const optedInLocal = createBitBadgesAiSdkTools({
        mode: 'local',
        toolsets: ['utilities'],
        experimentalCodeMode: true
      });
      const ran = await optedInLocal.run_bitbadges_script.execute({ code: 'return { sum: 2 + 2 };' });
      expect(ran.ok).toBe(true);
      if (ran.ok) {
        expect((ran.data as any).result).toEqual({ sum: 4 });
      }
    });
  });

  describe('Real upstream Vercel AI SDK (`ai`) type & runtime compatibility', () => {
    it('assigns directly to upstream ToolSet and Tool without casts and converts schemas via ai asSchema()', async () => {
      const tools: Record<string, BitBadgesAiSdkTool> = createBitBadgesAiSdkTools({ mode: 'remote' });

      // Compile-time exact compatibility with real `ai` ToolSet and Tool (ZERO `as any` casts)
      const toolSet: ToolSet = tools;
      const singleTool: Tool = tools.compile_spec;
      expect(toolSet.compile_spec).toBe(singleTool);
      expect(tools.compile_spec.parameters).toBe(tools.compile_spec.inputSchema);

      // Compatible with upstream `tool()` helper directly
      const wrapped = tool({
        description: tools.convert_address.description,
        parameters: tools.convert_address.parameters,
        execute: tools.convert_address.execute
      });
      const res = await wrapped.execute(
        { address: '0x0000000000000000000000000000000000000001' },
        { toolCallId: 'tc_1', messages: [] }
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect((res.data as any).convertedAddress).toMatch(/^bb1/);
      }

      // Runtime JSON Schema conversion via upstream `ai` zodSchema() works on complex tools (oneOf + const)
      const paymentJsonSchema = zodSchema(tools.build_payment_request_v2.parameters).jsonSchema;
      expect(paymentJsonSchema.type).toBe('object');
      expect((paymentJsonSchema.properties as any)?.version?.const).toBe(2);
      const obligationItems = (paymentJsonSchema.properties as any)?.obligations?.items;
      expect(Array.isArray(obligationItems?.properties?.payer?.anyOf)).toBe(true);
    });
  });
});
