/**
 * Builder eval for the collection-preset registry.
 *
 * Preset types document that golden-output tests rely on deterministic
 * renders, but the registry itself had no spec. This is a smoke eval:
 * unique ids, required descriptor fields, skill filter, getPreset.
 * Also locks deepMergeOverrides semantics used by add_preset_approval.
 * Does not invent product presets.
 */
import { z } from 'zod';
import { deepMergeOverrides, getPreset, listPresets, zodToShape } from './index.js';
import { verifyStandardsCompliance } from '../../api-indexer/verify-standards.js';
import { buildMsg, defaultBalances, frozenPermissions, tokenMetadataEntry } from '../../core/builders/shared.js';

describe('builder preset registry', () => {
  const all = listPresets();

  it('exports at least one preset', () => {
    expect(all.length).toBeGreaterThan(0);
  });

  it('has globally unique presetIds', () => {
    const ids = all.map((p) => p.presetId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('each descriptor has id, skill, name, description, and serialized paramsSchema', () => {
    let presetsWithProperties = 0;

    for (const p of all) {
      expect(p.presetId).toMatch(/^[a-z0-9]+([.-][a-z0-9]+)+$/);
      expect(p.skillId.length).toBeGreaterThan(0);
      expect(p.name.length).toBeGreaterThan(0);
      expect(p.description.length).toBeGreaterThan(0);

      const schema = p.paramsSchema as {
        type?: unknown;
        properties?: Record<string, Record<string, unknown>>;
        required?: unknown;
      };
      expect(schema.type).toBe('object');
      expect(schema.properties).toEqual(expect.any(Object));
      expect(Array.isArray(schema.required)).toBe(true);

      // Cross-check serialized properties against the underlying Zod v4 object shape
      // so a Zod upgrade can never silently strip preset fields back to `{ type: 'object' }`.
      const preset = getPreset(p.presetId);
      expect(preset).toBeDefined();
      const zodShape = (preset!.paramsSchema as z.ZodObject<any>).shape;
      const expectedKeys = Object.keys(zodShape);
      const actualKeys = Object.keys(schema.properties ?? {});
      expect(actualKeys.sort()).toEqual(expectedKeys.sort());

      if (expectedKeys.length > 0) {
        presetsWithProperties += 1;
        for (const key of expectedKeys) {
          const prop = schema.properties![key];
          expect(prop).toEqual(expect.any(Object));
          expect(typeof prop.type === 'string' || Array.isArray(prop.type) || Array.isArray(prop.anyOf)).toBe(true);
          expect(typeof prop.description).toBe('string');
          expect((prop.description as string).length).toBeGreaterThan(0);
        }
      }

      for (const reqKey of schema.required as string[]) {
        expect(schema.properties).toHaveProperty(reqKey);
      }
    }

    // Regression guard: almost all presets declare parameters; none may be stripped.
    expect(presetsWithProperties).toBeGreaterThan(15);
  });

  it('serializes known parameterized presets with full fields, types, descriptions, and required keys', () => {
    const scaled = all.find((p) => p.presetId === 'credit-token.scaled');
    expect(scaled).toBeDefined();
    expect(scaled!.paramsSchema).toMatchObject({
      type: 'object',
      properties: {
        paymentDenom: { type: 'string', description: expect.any(String) },
        paymentRecipient: { type: 'string', description: expect.any(String) },
        tokensPerUnit: { type: 'string', description: expect.any(String) }
      },
      required: expect.arrayContaining(['paymentDenom', 'paymentRecipient', 'tokensPerUnit'])
    });

    const purchase = all.find((p) => p.presetId === 'products.purchase');
    expect(purchase).toBeDefined();
    expect(purchase!.paramsSchema).toMatchObject({
      type: 'object',
      properties: {
        productIndex: { type: 'integer', minimum: 1, description: expect.any(String) },
        burnOnPurchase: { type: 'boolean', description: expect.any(String) }
      },
      required: expect.arrayContaining(['productIndex', 'storeAddress', 'priceAmount', 'denom', 'supplyLimit', 'burnOnPurchase'])
    });

    // Refined fields (e.g. payment-request.deny) must still serialize cleanly.
    const deny = all.find((p) => p.presetId === 'payment-request.deny');
    expect(deny).toBeDefined();
    expect(deny!.paramsSchema).toMatchObject({
      type: 'object',
      properties: {
        approvalId: { type: 'string', description: expect.any(String) },
        payer: { type: 'string', description: expect.any(String) },
        expirationMs: { type: 'string', description: expect.any(String) }
      },
      required: expect.arrayContaining(['approvalId', 'payer', 'expirationMs'])
    });
  });

  it('getPreset returns the matching descriptor fields', () => {
    const sample = all[0];
    const found = getPreset(sample.presetId);
    expect(found).toBeDefined();
    expect(found?.presetId).toBe(sample.presetId);
    expect(found?.skillId).toBe(sample.skillId);
    expect(getPreset('not-a-real-preset')).toBeUndefined();
  });

  it('listPresets({ skill }) only returns that skill', () => {
    const skill = all[0].skillId;
    const scoped = listPresets({ skill });
    expect(scoped.length).toBeGreaterThan(0);
    expect(scoped.every((p) => p.skillId === skill)).toBe(true);
    expect(listPresets({ skill: '__no_such_skill__' })).toEqual([]);
  });
});

describe('zodToShape (Zod v4 JSON Schema serialization)', () => {
  it('preserves properties, required, optionals, defaults, enums, arrays, nested objects, unions, and refinements', () => {
    const complex = z.object({
      reqStr: z.string().describe('Required string'),
      optNum: z.number().optional().describe('Optional number'),
      defBool: z.boolean().default(false).describe('Defaulted bool'),
      mode: z.enum(['fast', 'safe']).describe('Execution mode'),
      tags: z.array(z.string()).describe('Tag list'),
      nested: z
        .object({
          id: z.number().int().min(1),
          label: z.string().default('default-label')
        })
        .describe('Nested config'),
      unionField: z.union([z.string(), z.number()]).describe('String or number'),
      refined: z
        .string()
        .refine((v) => v !== 'All', 'Disallowed')
        .describe('Refined string')
    });

    const shape = zodToShape(complex) as {
      type: string;
      $schema?: string;
      properties: Record<string, any>;
      required: string[];
    };

    expect(shape.$schema).toBeUndefined();
    expect(shape.type).toBe('object');
    expect(shape.required).toEqual(expect.arrayContaining(['reqStr', 'mode', 'tags', 'nested', 'unionField', 'refined']));
    expect(shape.required).not.toContain('optNum');
    expect(shape.required).not.toContain('defBool');

    expect(shape.properties.reqStr).toEqual({ type: 'string', description: 'Required string' });
    expect(shape.properties.optNum).toMatchObject({ type: 'number', description: 'Optional number' });
    expect(shape.properties.defBool).toMatchObject({ type: 'boolean', default: false, description: 'Defaulted bool' });
    expect(shape.properties.mode).toMatchObject({ type: 'string', enum: ['fast', 'safe'], description: 'Execution mode' });
    expect(shape.properties.tags).toMatchObject({ type: 'array', items: { type: 'string' }, description: 'Tag list' });
    expect(shape.properties.nested).toMatchObject({
      type: 'object',
      description: 'Nested config',
      properties: {
        id: { type: 'integer', minimum: 1 },
        label: { type: 'string', default: 'default-label' }
      },
      required: ['id']
    });
    expect(shape.properties.unionField).toMatchObject({ description: 'String or number' });
    expect(shape.properties.refined).toMatchObject({ type: 'string', description: 'Refined string' });
  });

  it('handles empty z.object({}) and falls back cleanly on non-Zod inputs', () => {
    expect(zodToShape(z.object({}))).toEqual({ type: 'object', properties: {}, required: [] });
    expect(zodToShape(null)).toEqual({ type: 'object', properties: {}, required: [] });
    expect(zodToShape({})).toEqual({ type: 'object', properties: {}, required: [] });
  });
});

describe('deepMergeOverrides', () => {
  it('returns the rendered approval when overrides are nullish or non-object', () => {
    const rendered = { a: 1, nested: { b: 2 } };
    expect(deepMergeOverrides(rendered, undefined)).toEqual(rendered);
    expect(deepMergeOverrides(rendered, null)).toEqual(rendered);
  });

  it('merges objects recursively and leaves missing override keys intact', () => {
    const rendered = { a: 1, nested: { b: 2, c: 3 }, keep: true };
    const merged = deepMergeOverrides(rendered, { nested: { b: 9 }, a: 7 });
    expect(merged).toEqual({ a: 7, nested: { b: 9, c: 3 }, keep: true });
    // Inputs must not be mutated.
    expect(rendered).toEqual({ a: 1, nested: { b: 2, c: 3 }, keep: true });
  });

  it('replaces arrays wholesale instead of concatenating', () => {
    const rendered = { coins: [{ denom: 'ubadge', amount: '1' }, { denom: 'ustake', amount: '2' }] };
    const merged = deepMergeOverrides(rendered, { coins: [{ denom: 'ubadge', amount: '99' }] });
    expect(merged).toEqual({ coins: [{ denom: 'ubadge', amount: '99' }] });
  });

  it('ignores undefined override values but respects explicit null', () => {
    const rendered = { a: 1, b: 2, c: { d: 3 } };
    const merged = deepMergeOverrides(rendered, { a: undefined, b: null, c: { d: undefined, e: 4 } });
    expect(merged).toEqual({ a: 1, b: null, c: { d: 3, e: 4 } });
  });
});

describe('preset rendering parity (crowdfund, credit-token, prediction-market)', () => {
  const MAX_UINT64 = '18446744073709551615';
  const MAX_UINT128 = '340282366920938463463374607431768211455';
  const FOREVER = [{ start: '1', end: MAX_UINT64 }];
  const CROWDFUNDER = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
  const USDC_DENOM = 'ibc/F082B65C88E4B6D5EF1DB243CDA1D331D002759E938A0F5CD3FFDC5D53B3E349';

  it('crowdfund presets require holder-initiated refunds, populate mustOwnTokens fields, and use MAX_UINT128 bounds', () => {
    const depositRefund = getPreset('crowdfund.deposit-refund')!.render({
      denom: USDC_DENOM,
      deadlineMs: '2000000000000',
      crowdfunderAddress: CROWDFUNDER
    });
    const depositProgress = getPreset('crowdfund.deposit-progress')!.render({
      denom: USDC_DENOM,
      deadlineMs: '2000000000000',
      crowdfunderAddress: CROWDFUNDER
    });
    const success = getPreset('crowdfund.success-withdraw')!.render({
      denom: USDC_DENOM,
      deadlineMs: '2000000000000',
      crowdfunderAddress: CROWDFUNDER,
      goalAmount: '1000000'
    });
    const refund = getPreset('crowdfund.refund')!.render({
      denom: USDC_DENOM,
      deadlineMs: '2000000000000',
      crowdfunderAddress: CROWDFUNDER,
      goalAmount: '1000000'
    });

    for (const approval of [depositRefund, depositProgress, success, refund]) {
      const ib = (approval.approvalCriteria as any).predeterminedBalances.incrementedBalances;
      expect(ib.allowAmountScaling).toBe(true);
      expect(ib.maxScalingMultiplier).toBe(MAX_UINT128);
    }

    const successMot = (success.approvalCriteria as any).mustOwnTokens[0];
    expect(successMot).toEqual({
      collectionId: '0',
      tokenIds: [{ start: '2', end: '2' }],
      amountRange: { start: '1000000', end: MAX_UINT128 },
      ownershipTimes: FOREVER,
      overrideWithCurrentTime: true,
      mustSatisfyForAllAssets: true,
      ownershipCheckParty: CROWDFUNDER
    });

    expect((refund.approvalCriteria as any).overridesFromOutgoingApprovals).toBe(false);
    expect((refund.approvalCriteria as any).overridesToIncomingApprovals).toBe(false);
    const refundMot = (refund.approvalCriteria as any).mustOwnTokens[0];
    expect(refundMot).toEqual({
      collectionId: '0',
      tokenIds: [{ start: '2', end: '2' }],
      amountRange: { start: '0', end: '999999' },
      ownershipTimes: FOREVER,
      overrideWithCurrentTime: true,
      mustSatisfyForAllAssets: true,
      ownershipCheckParty: CROWDFUNDER
    });
  });

  it('credit-token.scaled preset uses MAX_UINT128 for maxScalingMultiplier', () => {
    const rendered = getPreset('credit-token.scaled')!.render({
      paymentDenom: USDC_DENOM,
      paymentRecipient: CROWDFUNDER,
      tokensPerUnit: '100'
    });
    const ib = (rendered.approvalCriteria as any).predeterminedBalances.incrementedBalances;
    expect(ib.allowAmountScaling).toBe(true);
    expect(ib.maxScalingMultiplier).toBe(MAX_UINT128);
  });

  it('prediction-market scaled presets use MAX_UINT128 for maxScalingMultiplier', () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['prediction-market.paired-mint', { usdcDenom: USDC_DENOM }],
      ['prediction-market.pre-settlement-redeem', { usdcDenom: USDC_DENOM }],
      ['prediction-market.yes-wins', { usdcDenom: USDC_DENOM, verifierAddress: CROWDFUNDER }],
      ['prediction-market.no-wins', { usdcDenom: USDC_DENOM, verifierAddress: CROWDFUNDER }],
      ['prediction-market.push-yes', { usdcDenom: USDC_DENOM, verifierAddress: CROWDFUNDER }],
      ['prediction-market.push-no', { usdcDenom: USDC_DENOM, verifierAddress: CROWDFUNDER }]
    ];
    for (const [presetId, params] of cases) {
      const rendered = getPreset(presetId)!.render(params);
      const ib = (rendered.approvalCriteria as any).predeterminedBalances.incrementedBalances;
      expect(ib.allowAmountScaling).toBe(true);
      expect(ib.maxScalingMultiplier).toBe(MAX_UINT128);
    }
  });

  it('crowdfund presets reject invalid goalAmount and deadlineMs inputs', () => {
    const depositPreset = getPreset('crowdfund.deposit-refund')!;
    const refundPreset = getPreset('crowdfund.refund')!;
    const successPreset = getPreset('crowdfund.success-withdraw')!;

    for (const badDeadline of ['-1', 'abc', '', MAX_UINT64, (BigInt(MAX_UINT64) + 1n).toString()]) {
      expect(() =>
        depositPreset.render({ denom: USDC_DENOM, deadlineMs: badDeadline, crowdfunderAddress: CROWDFUNDER })
      ).toThrow();
      expect(() =>
        refundPreset.render({
          denom: USDC_DENOM,
          deadlineMs: badDeadline,
          crowdfunderAddress: CROWDFUNDER,
          goalAmount: '1000'
        })
      ).toThrow();
    }

    for (const badGoal of ['0', '-5', 'abc', '', (BigInt(MAX_UINT128) + 1n).toString()]) {
      expect(() =>
        successPreset.render({
          denom: USDC_DENOM,
          deadlineMs: '2000000000000',
          crowdfunderAddress: CROWDFUNDER,
          goalAmount: badGoal
        })
      ).toThrow();
      expect(() =>
        refundPreset.render({
          denom: USDC_DENOM,
          deadlineMs: '2000000000000',
          crowdfunderAddress: CROWDFUNDER,
          goalAmount: badGoal
        })
      ).toThrow();
    }
  });

  it('crowdfund presets handle 18-decimal goalAmount above MAX_UINT64 and round-trip cleanly through verifyStandardsCompliance', () => {
    const largeGoal = '100000000000000000000'; // 100 tokens at 18 decimals (> MAX_UINT64)
    const depositParams = {
      denom: USDC_DENOM,
      deadlineMs: '2000000000000',
      crowdfunderAddress: CROWDFUNDER
    };
    const settlementParams = {
      ...depositParams,
      goalAmount: largeGoal
    };

    const depositRefund = getPreset('crowdfund.deposit-refund')!.render(depositParams);
    const depositProgress = getPreset('crowdfund.deposit-progress')!.render(depositParams);
    const success = getPreset('crowdfund.success-withdraw')!.render(settlementParams);
    const refund = getPreset('crowdfund.refund')!.render(settlementParams);

    expect((success.approvalCriteria as any).mustOwnTokens[0].amountRange).toEqual({
      start: largeGoal,
      end: MAX_UINT128
    });
    expect((refund.approvalCriteria as any).mustOwnTokens[0].amountRange).toEqual({
      start: '0',
      end: '99999999999999999999'
    });

    const meta = { uri: 'https://example.com/crowdfund.json' };
    const msg = buildMsg({
      creator: CROWDFUNDER,
      standards: ['Crowdfund'],
      validTokenIds: [{ start: '1', end: '2' }],
      collectionPermissions: frozenPermissions(),
      defaultBalances: defaultBalances(),
      invariants: {
        noCustomOwnershipTimes: true,
        maxSupplyPerId: '0',
        noForcefulPostMintTransfers: true,
        disablePoolCreation: true
      },
      collectionMetadata: meta,
      tokenMetadata: [
        tokenMetadataEntry([{ start: '1', end: '1' }], meta, 'refund'),
        tokenMetadataEntry([{ start: '2', end: '2' }], meta, 'progress')
      ],
      collectionApprovals: [depositRefund, depositProgress, success, refund]
    });

    const verification = verifyStandardsCompliance(msg);
    expect(verification.standardsChecked).toContain('Crowdfund');
    expect(verification.violations).toEqual([]);
    expect(verification.valid).toBe(true);
  });
});
