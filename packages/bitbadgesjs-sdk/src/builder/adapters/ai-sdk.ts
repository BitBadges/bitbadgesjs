/**
 * Vercel AI SDK (`ai` v4 / v5) tool adapter for BitBadges (`BB-365`).
 *
 * Generates Zod-validated `{ [name]: { description, parameters, inputSchema, execute } }`
 * tool records directly from the canonical BitBadges `toolRegistry` — zero duplicated
 * tool handlers and strict single-source-of-truth Remote vs. Local capability filtering
 * via `isToolRemoteSafe(name)`.
 */

import { z } from 'zod';
import {
  callTool,
  getToolToolsets,
  isToolRemoteSafe,
  listTools,
  type ToolSchema
} from '../tools/registry.js';
import { isExperimentalSolanaEnabled } from '../spec/index.js';
import { isExperimentalCodeModeEnabled, runBitBadgesScript } from '../codemode/index.js';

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
 * Compatible with Vercel AI SDK v4 (`Tool` / `ToolSet` via `parameters`) and
 * v5+ (`inputSchema`), with zero runtime dependency on the `ai` package.
 */
export interface BitBadgesAiSdkTool<TInput = any, TOutput = AdapterToolResponse> {
  type?: 'function';
  description: string;
  /** Vercel AI SDK v4 schema property. */
  parameters: z.ZodType<TInput, z.ZodTypeDef, any>;
  /** Vercel AI SDK v5+ schema property. */
  inputSchema: z.ZodType<TInput, z.ZodTypeDef, any>;
  execute: (args: TInput, options?: unknown) => Promise<TOutput>;
}

export interface CreateAiSdkToolsOptions {
  /**
   * Transport capability mode. Defaults to `'remote'` so hosted/serverless Vercel AI SDK apps
   * only expose tools where `isToolRemoteSafe(name) === true` (automatically excluding all
   * `standard_*` CLI-spawning tools, `request_browser_review`, `run_bitbadges_script`,
   * `run_lifecycle`, local signing-request tools, etc.).
   *
   * Pass `'local'` explicitly when running alongside the local `bb` CLI and lifecycle runner.
   */
  mode?: AdapterMode;
  /**
   * Optional toolset filter forwarded to `listTools` (e.g. `'build,validate'`, `['query', 'docs']`, or `'all'`).
   *
   * When omitted in `mode: 'remote'` (and `BITBADGES_MCP_TOOLSETS` is unset), stateful in-memory
   * `session` tools (`set_*`, `add_*`, `remove_*`, `get_transaction`, `reset_session`, `list_presets`)
   * are excluded by default so serverless apps get a lean, stateless remote-safe tool surface.
   * Pass `toolsets: 'all'` or include `'session'` in `toolsets` to opt into stateful session tools.
   */
  toolsets?: string | readonly string[];
  /**
   * Explicitly opt in to experimental Solana ledger compilation/diffing (`compile_spec`, `diff_compile_spec`).
   * Defaults to `isExperimentalSolanaEnabled()` (OFF unless `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes`).
   */
  experimentalSolana?: boolean;
  /**
   * Explicitly opt in to experimental local-only Code Mode execution (`run_bitbadges_script`) in `mode: 'local'`.
   * Ignored in `mode: 'remote'` (where `run_bitbadges_script` is always unavailable).
   * Defaults to `isExperimentalCodeModeEnabled()` (OFF unless `BITBADGES_EXPERIMENTAL_CODEMODE=1|true|yes`).
   */
  experimentalCodeMode?: boolean;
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

function literalValueToZod(value: unknown): z.ZodTypeAny {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return z.literal(value);
  }
  const serialized = JSON.stringify(value);
  return z.unknown().refine((candidate) => JSON.stringify(candidate) === serialized, {
    message: `Expected constant value ${serialized}`
  });
}

function buildUnion(branches: z.ZodTypeAny[]): z.ZodTypeAny {
  if (branches.length === 0) return z.unknown();
  if (branches.length === 1) return branches[0];
  return z.union(branches as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
}

function buildIntersection(branches: z.ZodTypeAny[]): z.ZodTypeAny {
  if (branches.length === 0) return z.unknown();
  return branches.slice(1).reduce((acc, cur) => z.intersection(acc, cur), branches[0]);
}

/**
 * Deterministically convert a JSON Schema fragment from `ToolSchema.inputSchema`
 * into a Zod schema suitable for Vercel AI SDK tool calling.
 *
 * Supports `const`, `enum` (string and non-string), `oneOf`, `anyOf`, `allOf`,
 * multi-type arrays, `nullable`, string constraints (`minLength`, `maxLength`, `pattern`),
 * numeric constraints (`integer`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`),
 * array constraints (`items`, `minItems`, `maxItems`, `uniqueItems`), and object schemas
 * (`properties`, `required`, `additionalProperties`).
 */
export function jsonSchemaPropertyToZod(prop: any): z.ZodTypeAny {
  if (!prop || typeof prop !== 'object') return z.unknown();
  const desc = typeof prop.description === 'string' ? prop.description : undefined;

  let schema: z.ZodTypeAny;

  if (Object.prototype.hasOwnProperty.call(prop, 'const')) {
    schema = literalValueToZod(prop.const);
  } else if (Array.isArray(prop.oneOf) && prop.oneOf.length > 0) {
    schema = buildUnion(prop.oneOf.map((branch: any) => jsonSchemaPropertyToZod(branch)));
  } else if (Array.isArray(prop.anyOf) && prop.anyOf.length > 0) {
    schema = buildUnion(prop.anyOf.map((branch: any) => jsonSchemaPropertyToZod(branch)));
  } else if (Array.isArray(prop.allOf) && prop.allOf.length > 0) {
    schema = buildIntersection(prop.allOf.map((branch: any) => jsonSchemaPropertyToZod(branch)));
  } else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
    if (prop.enum.every((v: unknown) => typeof v === 'string')) {
      schema = z.enum(prop.enum as [string, ...string[]]);
    } else {
      schema = buildUnion(prop.enum.map((v: unknown) => literalValueToZod(v)));
    }
  } else if (Array.isArray(prop.type) && prop.type.length > 0) {
    schema = buildUnion(
      prop.type.map((t: string) => jsonSchemaPropertyToZod({ ...prop, type: t, description: undefined }))
    );
  } else if (prop.type === 'null') {
    schema = z.null();
  } else if (prop.type === 'string') {
    let s = z.string();
    if (typeof prop.minLength === 'number') s = s.min(prop.minLength);
    if (typeof prop.maxLength === 'number') s = s.max(prop.maxLength);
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
    if (typeof prop.exclusiveMinimum === 'number') n = n.gt(prop.exclusiveMinimum);
    if (typeof prop.exclusiveMaximum === 'number') n = n.lt(prop.exclusiveMaximum);
    schema = n;
  } else if (prop.type === 'boolean') {
    schema = z.boolean();
  } else if (prop.type === 'array') {
    let arr = z.array(jsonSchemaPropertyToZod(prop.items));
    if (typeof prop.minItems === 'number') arr = arr.min(prop.minItems);
    if (typeof prop.maxItems === 'number') arr = arr.max(prop.maxItems);
    if (prop.uniqueItems === true) {
      schema = arr.refine(
        (items) =>
          new Set(items.map((item) => (typeof item === 'object' && item !== null ? JSON.stringify(item) : item)))
            .size === items.length,
        { message: 'Array items must be unique' }
      );
    } else {
      schema = arr;
    }
  } else if (prop.type === 'object' || (prop.properties && typeof prop.properties === 'object')) {
    if (prop.properties && typeof prop.properties === 'object') {
      const shape: Record<string, z.ZodTypeAny> = {};
      const req = new Set<string>(Array.isArray(prop.required) ? prop.required : []);
      for (const [key, child] of Object.entries(prop.properties)) {
        const childSchema = jsonSchemaPropertyToZod(child);
        shape[key] = req.has(key) ? childSchema : childSchema.optional();
      }
      if (prop.additionalProperties === false) {
        schema = z.object(shape).strict();
      } else if (prop.additionalProperties && typeof prop.additionalProperties === 'object') {
        schema = z.object(shape).catchall(jsonSchemaPropertyToZod(prop.additionalProperties));
      } else {
        schema = z.object(shape).passthrough();
      }
    } else if (prop.additionalProperties && typeof prop.additionalProperties === 'object') {
      schema = z.record(jsonSchemaPropertyToZod(prop.additionalProperties));
    } else {
      schema = z.record(z.unknown());
    }
  } else {
    schema = z.unknown();
  }

  if (prop.nullable === true) {
    schema = schema.nullable();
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

  const additional = (inputSchema as any)?.additionalProperties;
  if (additional === false) {
    return z.object(shape).strict();
  }
  if (additional && typeof additional === 'object') {
    return z.object(shape).catchall(jsonSchemaPropertyToZod(additional));
  }
  return z.object(shape).passthrough();
}

function formatCallToolError(toolName: string, outcome: { text: string; result: any; error?: any }): AdapterToolResponse {
  const diagnostics = outcome.result?.diagnostics;
  if (Array.isArray(diagnostics) && diagnostics.length > 0) {
    const first = diagnostics[0];
    const code = typeof first?.code === 'string' ? first.code : 'ERR_TOOL_EXECUTION';
    const category: StructuredAdapterError['category'] =
      code === 'ERR_EXPERIMENTAL_SOLANA_DISABLED'
        ? 'capability'
        : code === 'ERR_PERMISSION_FROZEN'
          ? 'policy'
          : 'validation';
    return makeError(
      code,
      category,
      typeof first?.message === 'string' ? first.message : outcome.text || `Tool '${toolName}' failed`,
      typeof first?.fixHint === 'string'
        ? first.fixHint
        : 'Inspect structured diagnostics and adjust arguments before retrying.',
      {
        fieldPath: typeof first?.fieldPath === 'string' ? first.fieldPath : undefined,
        diagnostics
      }
    );
  }

  const embeddedError = outcome.result?.error;
  if (embeddedError && typeof embeddedError === 'object' && typeof embeddedError.code === 'string') {
    const code = embeddedError.code as string;
    const category: StructuredAdapterError['category'] =
      code === 'ERR_EXPERIMENTAL_CODEMODE_DISABLED' || code === 'ERR_EXPERIMENTAL_SOLANA_DISABLED'
        ? 'capability'
        : 'execution';
    return makeError(
      code,
      category,
      typeof embeddedError.message === 'string' ? embeddedError.message : outcome.text || `Tool '${toolName}' failed`,
      'Inspect structured diagnostics and adjust arguments or feature flags before retrying.',
      { diagnostics: outcome.result }
    );
  }

  const code = outcome.error?.code ?? 'ERR_TOOL_EXECUTION';
  const category: StructuredAdapterError['category'] = code === 'invalid_input' ? 'validation' : 'execution';
  return makeError(
    code,
    category,
    outcome.text || `Tool '${toolName}' failed`,
    'Inspect structured diagnostics and adjust arguments before retrying.',
    { diagnostics: outcome.error ?? outcome.result }
  );
}

/**
 * Create a Vercel AI SDK (`ai` v4 / v5) tool map directly from the canonical BitBadges
 * `toolRegistry`, enforcing single-source-of-truth `isToolRemoteSafe` boundaries in `mode: 'remote'`.
 */
export function createBitBadgesAiSdkTools(
  options: CreateAiSdkToolsOptions = {}
): Record<string, BitBadgesAiSdkTool> {
  const mode: AdapterMode = options.mode ?? 'remote';
  const tools: Record<string, BitBadgesAiSdkTool> = {};
  const hasExplicitToolsets =
    options.toolsets !== undefined ||
    (typeof process !== 'undefined' && Boolean(process.env?.BITBADGES_MCP_TOOLSETS?.trim()));

  const registryTools = listTools(options.toolsets).filter((t) => {
    if (mode === 'remote') {
      if (!isToolRemoteSafe(t.name)) return false;
      // Keep the default remote/serverless surface lean & stateless by excluding
      // stateful in-memory `session` tools unless explicitly requested via `toolsets`.
      if (!hasExplicitToolsets && getToolToolsets(t.name).includes('session') && t.name !== 'get_review_url') {
        return false;
      }
    }
    return true;
  });

  for (const schema of registryTools) {
    const zodSchema = toolInputSchemaToZod(schema.inputSchema);
    tools[schema.name] = {
      type: 'function',
      description: schema.description,
      parameters: zodSchema,
      inputSchema: zodSchema,
      execute: async (rawArgs: unknown): Promise<AdapterToolResponse> => {
        // Defense-in-depth remote-mode capability boundary check
        if (mode === 'remote' && !isToolRemoteSafe(schema.name)) {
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
            'Check required fields and types for this tool.',
            { diagnostics: parsed.error.issues }
          );
        }

        const effectiveExperimentalSolana = options.experimentalSolana ?? isExperimentalSolanaEnabled();

        if (schema.name === 'simulate_transaction_diff') {
          if ((parsed.data as any)?.transaction?.ledger === 'solana' && !effectiveExperimentalSolana) {
            return makeError(
              'ERR_EXPERIMENTAL_SOLANA_DISABLED',
              'capability',
              'Experimental Solana ledger support is disabled by default',
              "Use `ledger: 'cosmos'` (default), or opt in via `BITBADGES_EXPERIMENTAL_SOLANA=1` or `{ experimentalSolana: true }`.",
              { fieldPath: 'transaction.ledger' }
            );
          }
        }

        if (schema.name === 'run_bitbadges_script') {
          const effectiveExperimentalCodeMode = options.experimentalCodeMode ?? isExperimentalCodeModeEnabled();
          const scriptRes = runBitBadgesScript(parsed.data.code, {
            timeoutMs: parsed.data.timeoutMs,
            maxOutputBytes: parsed.data.maxOutputBytes,
            experimentalCodeMode: effectiveExperimentalCodeMode
          });
          if (!scriptRes.ok) {
            return makeError(
              scriptRes.error?.code ?? 'ERR_CODEMODE_EXECUTION',
              scriptRes.error?.code === 'ERR_EXPERIMENTAL_CODEMODE_DISABLED' ? 'capability' : 'execution',
              scriptRes.error?.message ?? 'Code Mode execution failed',
              'Opt in via BITBADGES_EXPERIMENTAL_CODEMODE=1 or { mode: "local", experimentalCodeMode: true }.',
              { diagnostics: scriptRes }
            );
          }
          return { ok: true, data: scriptRes };
        }

        const effectiveArgs =
          schema.name === 'compile_spec' || schema.name === 'diff_compile_spec'
            ? { ...parsed.data, experimentalSolana: effectiveExperimentalSolana }
            : parsed.data;

        const outcome = await callTool(schema.name, effectiveArgs);
        if (outcome.isError) {
          return formatCallToolError(schema.name, outcome);
        }
        return { ok: true, data: outcome.result };
      }
    };
  }

  return tools;
}
