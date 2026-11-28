/**
 * Vercel AI SDK (`ai` v4 / v5) tool adapter for BitBadges (`BB-365`).
 *
 * Generates Zod-validated `{ [name]: { description, parameters, inputSchema, execute } }`
 * tool records directly from the canonical BitBadges tool registry and the Wave 1
 * declarative `BitBadgesSpec v1` / verification / simulation-diff tools.
 *
 * Preserves strict Remote vs. Local MCP capability boundaries (`LOCAL_ONLY_MCP_TOOLS`).
 */

import { z } from 'zod';
import { callTool, listTools, type ToolSchema } from '../tools/registry.js';
import { LOCAL_ONLY_MCP_TOOLS } from '../server.js';
import {
  analyzeSimulationDiff,
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  verifyStandardsDeterministic,
  type BitBadgesSpec
} from '../spec/index.js';
import { isExperimentalSolanaEnabled } from './solana-agent-kit.js';

export type AdapterMode = 'local' | 'remote';

export interface StructuredAdapterError {
  code: string;
  category: 'validation' | 'capability' | 'execution' | 'policy';
  retryable: boolean;
  fieldPath?: string;
  message: string;
  fixHint: string;
  diagnostics?: unknown;
}

export type AdapterToolResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: StructuredAdapterError };

/**
 * Compatible with both Vercel AI SDK v4 (`parameters`) and v5 (`inputSchema`).
 */
export interface BitBadgesAiSdkTool<TInput = any, TOutput = AdapterToolResponse> {
  description: string;
  parameters: z.ZodTypeAny;
  inputSchema: z.ZodTypeAny;
  execute: (args: TInput) => Promise<TOutput>;
}

export interface CreateAiSdkToolsOptions {
  /**
   * Transport capability mode. Defaults to `'remote'` so hosted/serverless Vercel AI SDK apps
   * never accidentally expose local CLI/filesystem/lifecycle tools. Pass `'local'` explicitly
   * when running alongside the local `bb` CLI and lifecycle runner.
   */
  mode?: AdapterMode;
  /** Optional toolset filter forwarded to `listTools` (e.g. `'build,validate'` or `['query', 'docs']`). */
  toolsets?: string | readonly string[];
  /** Include the 5 canonical Wave 1 spec/verify/diff tools (default: `true`). */
  includeSpecTools?: boolean;
  /** Include tools from the canonical builder registry (default: `true`). */
  includeRegistryTools?: boolean;
  /**
   * Explicitly opt in to experimental Solana ledger compilation/simulation.
   * Defaults to `isExperimentalSolanaEnabled()` (OFF unless `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes`).
   */
  experimentalSolana?: boolean;
}

function makeError(
  code: string,
  category: StructuredAdapterError['category'],
  message: string,
  fixHint: string,
  extra: Partial<Pick<StructuredAdapterError, 'retryable' | 'fieldPath' | 'diagnostics'>> = {}
): { ok: false; error: StructuredAdapterError } {
  return {
    ok: false,
    error: {
      code,
      category,
      retryable: extra.retryable ?? false,
      ...(extra.fieldPath ? { fieldPath: extra.fieldPath } : {}),
      message,
      fixHint,
      ...(extra.diagnostics !== undefined ? { diagnostics: extra.diagnostics } : {})
    }
  };
}

/**
 * Deterministically convert a JSON Schema fragment from `ToolSchema.inputSchema`
 * into a Zod schema suitable for Vercel AI SDK tool calling.
 */
export function jsonSchemaPropertyToZod(prop: any): z.ZodTypeAny {
  if (!prop || typeof prop !== 'object') return z.unknown();
  const desc = typeof prop.description === 'string' ? prop.description : undefined;

  let schema: z.ZodTypeAny;
  if (Array.isArray(prop.enum) && prop.enum.length > 0 && prop.enum.every((v: unknown) => typeof v === 'string')) {
    schema = z.enum(prop.enum as [string, ...string[]]);
  } else if (prop.type === 'string') {
    let s = z.string();
    if (typeof prop.pattern === 'string') {
      try {
        s = s.regex(new RegExp(prop.pattern));
      } catch {
        // Ignore non-JS regex patterns.
      }
    }
    schema = s;
  } else if (prop.type === 'number' || prop.type === 'integer') {
    let n = z.number();
    if (prop.type === 'integer') n = n.int();
    if (typeof prop.minimum === 'number') n = n.min(prop.minimum);
    if (typeof prop.maximum === 'number') n = n.max(prop.maximum);
    schema = n;
  } else if (prop.type === 'boolean') {
    schema = z.boolean();
  } else if (prop.type === 'array') {
    let arr = z.array(jsonSchemaPropertyToZod(prop.items));
    if (typeof prop.maxItems === 'number') arr = arr.max(prop.maxItems);
    schema = arr;
  } else if (prop.type === 'object') {
    if (prop.properties && typeof prop.properties === 'object') {
      const shape: Record<string, z.ZodTypeAny> = {};
      const req = new Set<string>(Array.isArray(prop.required) ? prop.required : []);
      for (const [key, child] of Object.entries(prop.properties)) {
        const childSchema = jsonSchemaPropertyToZod(child);
        shape[key] = req.has(key) ? childSchema : childSchema.optional();
      }
      schema = prop.additionalProperties === false ? z.object(shape).strict() : z.object(shape).passthrough();
    } else {
      schema = z.record(z.unknown());
    }
  } else {
    schema = z.unknown();
  }

  return desc ? schema.describe(desc) : schema;
}

export function toolInputSchemaToZod(inputSchema: ToolSchema['inputSchema']): z.ZodObject<any> {
  const properties = inputSchema?.properties ?? {};
  const required = new Set<string>(Array.isArray(inputSchema?.required) ? inputSchema.required : []);
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const [key, prop] of Object.entries(properties)) {
    const child = jsonSchemaPropertyToZod(prop);
    shape[key] = required.has(key) ? child : child.optional();
  }

  const closed = (inputSchema as any)?.additionalProperties === false;
  return closed ? z.object(shape).strict() : z.object(shape).passthrough();
}

const compileSpecParams = z.object({
  spec: z.record(z.unknown()).describe('BitBadgesSpec v1 policy object.')
});

const decompileCollectionParams = z.object({
  collection: z.record(z.unknown()).describe('On-chain Cosmos or Solana BitBadges collection JSON.')
});

const diffCompileSpecParams = z.object({
  existing: z.record(z.unknown()).describe('Live existing collection JSON with non-zero collectionId.'),
  desired: z.record(z.unknown()).describe('Desired BitBadgesSpec v1 policy object.')
});

const verifyStandardsParams = z.object({
  collection: z.record(z.unknown()).describe('Collection JSON whose claimed standards should be deterministically verified.')
});

const simulateDiffParams = z.object({
  transaction: z.record(z.unknown()).describe('Unsigned BitBadges transaction JSON.'),
  existingCollection: z.record(z.unknown()).optional().describe('Optional existing collection baseline for diffing.'),
  rawSimulation: z.record(z.unknown()).optional().describe('Optional raw chain simulation response.')
});

const REMOTE_EXCLUDED_TOOLS = new Set<string>([...LOCAL_ONLY_MCP_TOOLS, 'lifecycle_schema']);

function buildWave1SpecTools(experimentalSolana?: boolean): Record<string, BitBadgesAiSdkTool> {
  const isSolanaEnabled = () => isExperimentalSolanaEnabled(experimentalSolana);
  const solanaDisabled = () =>
    makeError(
      'ERR_EXPERIMENTAL_SOLANA_DISABLED',
      'capability',
      'Experimental Solana support is disabled by default. Set BITBADGES_EXPERIMENTAL_SOLANA=1 or pass experimentalSolana: true to opt in.',
      'Target ledger: "cosmos" or set BITBADGES_EXPERIMENTAL_SOLANA=1 / { experimentalSolana: true }.',
      { fieldPath: 'ledger' }
    );
  const safeWrap = (fn: (args: any) => Promise<AdapterToolResponse>): ((args: any) => Promise<AdapterToolResponse>) => {
    return async (args: any) => {
      try {
        return await fn(args);
      } catch (err) {
        return makeError(
          'ERR_ADAPTER_EXECUTION',
          'execution',
          err instanceof Error ? err.message : String(err),
          'Verify input JSON shape and retry.'
        );
      }
    };
  };

  return {
    compile_spec: {
      description:
        'Compile a compact BitBadgesSpec v1 policy spec into exact unsigned Cosmos or Solana tx JSON with auto-filled invariants and sourceMap.',
      parameters: compileSpecParams,
      inputSchema: compileSpecParams,
      execute: safeWrap(async (args) => {
        const parsed = compileSpecParams.safeParse(args);
        if (!parsed.success) {
          return makeError('ERR_INVALID_INPUT', 'validation', parsed.error.message, 'Pass { spec: BitBadgesSpec }.');
        }
        if ((parsed.data.spec as any)?.ledger === 'solana' && !isSolanaEnabled()) {
          return solanaDisabled();
        }
        const res = compileSpec(parsed.data.spec as unknown as BitBadgesSpec, {
          experimentalSolana: isSolanaEnabled()
        });
        if (!res.ok) {
          return makeError(
            res.diagnostics[0]?.code ?? 'ERR_SPEC_COMPILE',
            'validation',
            res.diagnostics[0]?.message ?? 'Failed to compile BitBadgesSpec v1',
            res.diagnostics[0]?.fixHint ?? 'Fix spec validation errors and retry.',
            { fieldPath: res.diagnostics[0]?.fieldPath, diagnostics: res.diagnostics }
          );
        }
        return { ok: true, data: res.compiled };
      })
    },
    decompile_collection: {
      description: 'Decompile a live Cosmos or Solana BitBadges collection JSON into compact BitBadgesSpec v1.',
      parameters: decompileCollectionParams,
      inputSchema: decompileCollectionParams,
      execute: safeWrap(async (args) => {
        const parsed = decompileCollectionParams.safeParse(args);
        if (!parsed.success) {
          return makeError('ERR_INVALID_INPUT', 'validation', parsed.error.message, 'Pass { collection: {...} }.');
        }
        return { ok: true, data: decompileCollection(parsed.data.collection) };
      })
    },
    diff_compile_spec: {
      description:
        'Compile minimal permission-aware update messages comparing an existing collection against a desired BitBadgesSpec v1. Rejects frozen-permission edits.',
      parameters: diffCompileSpecParams,
      inputSchema: diffCompileSpecParams,
      execute: safeWrap(async (args) => {
        const parsed = diffCompileSpecParams.safeParse(args);
        if (!parsed.success) {
          return makeError(
            'ERR_INVALID_INPUT',
            'validation',
            parsed.error.message,
            'Pass { existing: {...}, desired: BitBadgesSpec }.'
          );
        }
        if ((parsed.data.desired as any)?.ledger === 'solana' && !isSolanaEnabled()) {
          return solanaDisabled();
        }
        const res = diffCompileSpec(parsed.data.existing, parsed.data.desired as unknown as BitBadgesSpec);
        if (!res.ok) {
          return makeError(
            res.diagnostics[0]?.code ?? 'ERR_DIFF_COMPILE',
            res.diagnostics[0]?.code === 'ERR_PERMISSION_FROZEN' ? 'policy' : 'validation',
            res.diagnostics[0]?.message ?? 'Failed to diff-compile BitBadgesSpec v1',
            res.diagnostics[0]?.fixHint ?? 'Revert changes to frozen fields or deploy a new collection.',
            { fieldPath: res.diagnostics[0]?.fieldPath, diagnostics: res.diagnostics }
          );
        }
        return { ok: true, data: res.diff };
      })
    },
    verify_standards: {
      description:
        'Deterministically verify claimed standards tags on a collection, separating verifiedStandards from untrusted creator claims.',
      parameters: verifyStandardsParams,
      inputSchema: verifyStandardsParams,
      execute: safeWrap(async (args) => {
        const parsed = verifyStandardsParams.safeParse(args);
        if (!parsed.success) {
          return makeError('ERR_INVALID_INPUT', 'validation', parsed.error.message, 'Pass { collection: {...} }.');
        }
        return { ok: true, data: verifyStandardsDeterministic(parsed.data.collection) };
      })
    },
    simulate_transaction_diff: {
      description:
        'Compute structured before/after semantic state diff, frozen permissions, verified standards, and retained-power risks for an unsigned transaction.',
      parameters: simulateDiffParams,
      inputSchema: simulateDiffParams,
      execute: safeWrap(async (args) => {
        const parsed = simulateDiffParams.safeParse(args);
        if (!parsed.success) {
          return makeError('ERR_INVALID_INPUT', 'validation', parsed.error.message, 'Pass { transaction: {...} }.');
        }
        if ((parsed.data.transaction as any)?.ledger === 'solana' && !isSolanaEnabled()) {
          return solanaDisabled();
        }
        const diff = analyzeSimulationDiff(
          parsed.data.transaction,
          parsed.data.existingCollection,
          parsed.data.rawSimulation
        );
        return { ok: true, data: diff };
      })
    }
  };
}

/**
 * Create a Vercel AI SDK (`ai` v4 / v5) tool map from the canonical BitBadges tool registry
 * and Wave 1 spec/verify/diff tools.
 */
export function createBitBadgesAiSdkTools(
  options: CreateAiSdkToolsOptions = {}
): Record<string, BitBadgesAiSdkTool> {
  const mode: AdapterMode = options.mode ?? 'remote';
  const includeSpecTools = options.includeSpecTools ?? true;
  const includeRegistryTools = options.includeRegistryTools ?? true;

  const tools: Record<string, BitBadgesAiSdkTool> = {};

  if (includeRegistryTools) {
    const registryTools = listTools(options.toolsets).filter(
      (t) => mode === 'local' || !REMOTE_EXCLUDED_TOOLS.has(t.name)
    );

    for (const schema of registryTools) {
      const zodSchema = toolInputSchemaToZod(schema.inputSchema);
      tools[schema.name] = {
        description: schema.description,
        parameters: zodSchema,
        inputSchema: zodSchema,
        execute: async (rawArgs: unknown): Promise<AdapterToolResponse> => {
          // Defense-in-depth remote-mode check
          if (mode === 'remote' && REMOTE_EXCLUDED_TOOLS.has(schema.name)) {
            return makeError(
              'ERR_LOCAL_ONLY_TOOL',
              'capability',
              `Tool '${schema.name}' is only available in local mode`,
              'Use remote-compatible tools or initialize createBitBadgesAiSdkTools with { mode: "local" }.',
              { fieldPath: 'name' }
            );
          }

          const parsed = zodSchema.safeParse(rawArgs ?? {});
          if (!parsed.success) {
            return makeError(
              'ERR_INVALID_INPUT',
              'validation',
              parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
              'Check required fields and types for this tool.'
            );
          }

          const outcome = await callTool(schema.name, parsed.data);
          if (outcome.isError) {
            return makeError(
              outcome.error?.code ?? 'ERR_TOOL_EXECUTION',
              'execution',
              outcome.text || `Tool '${schema.name}' failed`,
              'Inspect structured diagnostics and adjust arguments before retrying.',
              { diagnostics: outcome.error ?? outcome.result }
            );
          }
          return { ok: true, data: outcome.result };
        }
      };
    }
  }

  if (includeSpecTools) {
    Object.assign(tools, buildWave1SpecTools(options.experimentalSolana));
  }

  return tools;
}
