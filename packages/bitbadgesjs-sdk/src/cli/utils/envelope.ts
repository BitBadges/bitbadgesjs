/**
 * Uniform output envelope for every CLI command.
 *
 * Every command that emits parseable output goes through this module so
 * agents see one shape across the whole surface:
 *
 *   { ok, data, warnings, hint, error }
 *
 * As of #0398's rollout there is no `--format text` switch — every
 * data-emitting command always writes JSON. The dual-mode design from
 * the pilot didn't survive contact with 40 commands: a single shape is
 * far cheaper for agents than a TTY-aware format-resolver and a parallel
 * text renderer per verb. Humans can pipe through `jq -r` when they need
 * a plain value.
 *
 * Universal flags every data-emitting command should accept:
 *   --condensed       single-line JSON (smaller pipe payload)
 *   --output-file     write to file instead of stdout
 *
 * Shell-integration verbs (`completion`, parts of `docs`) and pure
 * interactive flows (`auth login` prompts) are intentional exceptions —
 * their stdout isn't agent-parseable data.
 */
import * as fs from 'node:fs';
import type { Command } from 'commander';

export interface EnvelopeWarning {
  code: string;
  message: string;
  details?: unknown;
}

export interface EnvelopeError {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * Canonical error-code taxonomy for envelope.error.code.
 *
 * Most CLI commands previously emitted bespoke string codes
 * (`cli_error`, `burner_not_found`, `invalid_input`, etc). Enumerating
 * the common cross-cutting ones here keeps agents able to branch on a
 * stable set without reverse-engineering each verb's codes.
 *
 * Conventions:
 *   - Bespoke domain codes (e.g. `burner_not_found`, `sign_rejected`)
 *     can still be passed as plain strings to `emitError({ code })`.
 *   - When a code clearly maps to one of these buckets, prefer the
 *     enum value so agents can dispatch on a finite set.
 *   - The catch-all when no code is passed is {@link BBErrorCode.CLI_ERROR}.
 */
export const BBErrorCode = {
  /** Catch-all. Default when `emitError()` is called without a code. */
  CLI_ERROR: 'cli_error',
  /** User passed a flag value that violates input validation. */
  INVALID_INPUT: 'invalid_input',
  /** Address rejected by `requireBb1Address[Strict]`. */
  INVALID_ADDRESS: 'invalid_address',
  /** Denom rejected by `requireBbDenom` (incl. the u-prefix trap). */
  UNKNOWN_TOKEN: 'unknown_token',
  /** Required API key absent (env / flag / config all empty). */
  MISSING_API_KEY: 'missing_api_key',
  /** API key was sent but the indexer rejected it (wrong, revoked, or other network). */
  INVALID_API_KEY: 'invalid_api_key',
  /** User-scoped auth required but no session is loaded. */
  NOT_AUTHENTICATED: 'not_authenticated',
  /** Indexer answered HTTP 429 (rate limited). Retry after the hinted delay. */
  RATE_LIMITED: 'rate_limited',
  /** Indexer answered HTTP 402 (API credits exhausted or payment required). Retrying won't help. */
  PAYMENT_REQUIRED: 'payment_required',
  /** Network call to indexer / chain RPC failed (transport / 5xx). */
  NETWORK_ERROR: 'network_error',
  /** Tx pre-flight validation failed (audit / simulate / dry-run). */
  TX_VALIDATION_FAILED: 'tx_validation_failed',
  /** Tx broadcast itself failed (chain rejected, gas, sequence). */
  BROADCAST_FAILED: 'broadcast_failed'
} as const;

export type BBErrorCodeValue = (typeof BBErrorCode)[keyof typeof BBErrorCode];

/**
 * Build an `Error` that already carries `.code` so it flows through
 * `emitError(err)` without the caller having to pass `{ code }`
 * explicitly. Use this for validators and other deep helpers that
 * want their thrown errors to surface a specific taxonomy code in
 * the envelope.
 */
export function bbError(code: BBErrorCodeValue | string, message: string, hint?: string): Error {
  const err = new Error(message) as Error & { code: string; hint?: string };
  err.code = code;
  if (hint) err.hint = hint;
  return err;
}

export interface Envelope<T = unknown> {
  ok: boolean;
  data: T | null;
  warnings: EnvelopeWarning[];
  hint?: string;
  /**
   * Structured sidecar metadata. Use when a command has additional
   * payload-adjacent context that doesn't belong inside `data` (so pipe
   * consumers reading `data` see the unpolluted primary payload) and
   * isn't a warning either. Example: `bb build` puts the review /
   * validation / simulate / resolved-metadata reports here, alongside
   * the raw msg that lives in `data`.
   */
  meta?: Record<string, unknown>;
  error: EnvelopeError | null;
}

export interface EmitOptions {
  /** Emit single-line JSON (no whitespace). */
  condensed?: boolean;
  /** Write to file instead of stdout. */
  outputFile?: string;
  /** Optional warnings to surface alongside the data. */
  warnings?: EnvelopeWarning[];
  /** Optional hint string (machine-readable next-step). */
  hint?: string;
  /** Optional structured sidecar metadata — see {@link Envelope.meta}. */
  meta?: Record<string, unknown>;
}

export function successEnvelope<T>(
  data: T,
  opts: { warnings?: EnvelopeWarning[]; hint?: string; meta?: Record<string, unknown> } = {}
): Envelope<T> {
  return {
    ok: true,
    data,
    warnings: opts.warnings ?? [],
    ...(opts.hint ? { hint: opts.hint } : {}),
    ...(opts.meta && Object.keys(opts.meta).length > 0 ? { meta: opts.meta } : {}),
    error: null
  };
}

export function errorEnvelope(code: string, message: string, details?: unknown, hint?: string): Envelope<null> {
  return {
    ok: false,
    data: null,
    warnings: [],
    ...(hint ? { hint } : {}),
    error: { code, message, ...(details !== undefined ? { details } : {}) }
  };
}

/** JSON.stringify replacer that turns BigInt into its string form. SDK
 * payloads converted through BigIntify carry bigints in many fields;
 * without this, JSON.stringify throws "Do not know how to serialize a
 * BigInt". Centralizing here so every emitter benefits. */
function bigIntReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

/**
 * The single entry point for command output. Wraps `data` in a success
 * envelope, JSON-stringifies (with BigInt support), honors --condensed /
 * --output-file, and writes to stdout (or the named file).
 *
 * Use this from every data-emitting command — including indexer wrappers
 * (via `emitIndexerResult`, which now delegates here). The only callers
 * that should NOT use this are shell-integration scripts (`completion`),
 * interactive prompts (`auth login`'s input phase), and the doc-tree
 * renderer (`docs`) — those are UX surfaces, not data.
 */
export function emit(data: unknown, opts: EmitOptions = {}): void {
  const env = successEnvelope(data, { warnings: opts.warnings, hint: opts.hint, meta: opts.meta });
  const text = opts.condensed
    ? JSON.stringify(env, bigIntReplacer)
    : JSON.stringify(env, bigIntReplacer, 2);
  if (opts.outputFile) {
    fs.writeFileSync(opts.outputFile, text + '\n', 'utf-8');
    process.stderr.write(`Written to ${opts.outputFile}\n`);
  } else {
    process.stdout.write(text + '\n');
  }
}

interface ApiErrorShape {
  message?: string;
  response?: unknown;
  details?: unknown;
  hint?: string;
  code?: string;
  issues?: Array<{ path?: Array<string | number>; message?: string; code?: string; expected?: string; received?: string }>;
}

/**
 * Format a ZodError's issues into a concise, human-readable CLI message
 * with `--flag` hints instead of dumping raw `JSON.stringify(zodIssues)`.
 */
export function formatZodErrorMessage(
  issues: Array<{ path?: Array<string | number>; message?: string; code?: string; expected?: string; received?: string }>
): string {
  const parts = issues.map((issue) => {
    const field = Array.isArray(issue.path) && issue.path.length > 0 ? issue.path.join('.') : '';
    const flag = field ? `--${field.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/\./g, '-')}` : '';
    if (issue.code === 'invalid_type' && issue.received === 'undefined' && field) {
      return `missing required ${flag} (${field})`;
    }
    if (issue.code === 'invalid_type' && issue.received === 'nan' && field) {
      return `invalid numeric value for ${flag} (${field}): ${issue.message ?? 'Expected a finite number'}`;
    }
    return field ? `${flag} (${field}): ${issue.message ?? 'Invalid value'}` : (issue.message ?? 'Invalid input');
  });
  return `Invalid input: ${parts.join('; ')}`;
}

/**
 * Emit an error envelope and exit non-zero. Mirrors `emit()`'s output
 * contract — stdout JSON, never plaintext — so agents that pipe `bb foo |
 * jq` see a valid envelope on both success AND failure paths.
 *
 * The error envelope's `code` defaults to the HTTP-style status if the
 * thrown error carries `.response.errorMessage`; otherwise falls back to
 * a generic `cli_error`. Callers passing a domain code should construct
 * the envelope directly via `errorEnvelope()` and write it themselves.
 */
export function emitError(
  err: unknown,
  opts: EmitOptions & { exitCode?: number; code?: string | BBErrorCodeValue } = {}
): never {
  const e = err as ApiErrorShape;
  const isZodError = Array.isArray(e?.issues) && e.issues.length > 0 && typeof e.issues[0]?.message === 'string';
  const message = (() => {
    if (isZodError) {
      return formatZodErrorMessage(e.issues!);
    }
    if (e?.response !== undefined) {
      if (typeof e.response === 'string') return e.response;
      try {
        return JSON.stringify(e.response);
      } catch {
        return String(e.response);
      }
    }
    return e?.message ?? String(err);
  })();
  const code = opts.code ?? e?.code ?? (isZodError ? BBErrorCode.INVALID_INPUT : BBErrorCode.CLI_ERROR);
  const details = opts.meta ?? (isZodError ? { issues: e.issues } : (e?.details ?? e?.response));
  // `opts.hint` is the caller's next-step advice and is what an agent uses to
  // recover. It was being dropped: only the error object's own hint was read,
  // so every `emitError(err, { hint })` call site silently lost it.
  const env = errorEnvelope(code, message, details, opts.hint ?? e?.hint);
  const text = opts.condensed
    ? JSON.stringify(env, bigIntReplacer)
    : JSON.stringify(env, bigIntReplacer, 2);
  process.stdout.write(text + '\n');
  process.exit(opts.exitCode ?? 1);
}

/**
 * Input-validation failure: keep the human-readable `Error: …` line on
 * stderr (existing behaviour, relied on by humans and tests) AND emit the
 * standard `{ok:false,error:{code,message}}` envelope on stdout, so an agent
 * running `bb … | jq` gets parseable JSON on every failure path instead of
 * empty stdout. Exit code is preserved per call site.
 */
export function emitValidationError(
  message: string,
  opts: { exitCode?: number; code?: string | BBErrorCodeValue; hint?: string } = {}
): never {
  process.stderr.write(`Error: ${message}\n`);
  return emitError(new Error(message), {
    code: opts.code ?? BBErrorCode.INVALID_INPUT,
    exitCode: opts.exitCode ?? 2,
    ...(opts.hint ? { hint: opts.hint } : {})
  });
}

/**
 * `--quiet` resolution. Honors the flag, the `BB_QUIET` env var, or a
 * non-TTY stderr (so default piping doesn't get noisy). Use to gate
 * commentary output (auto-review banners, "Written to ..." notices, etc) —
 * NEVER use this to suppress actual errors.
 */
export function isQuiet(opts: { quiet?: boolean } = {}): boolean {
  if (opts.quiet) return true;
  if (process.env.BB_QUIET === '1' || process.env.BB_QUIET === 'true') return true;
  return false;
}

/**
 * Print an informational commentary line to stderr unless quiet mode is
 * active. Use this for auto-review banners, "Written to ..." notices,
 * and other human-targeted commentary that agents want to silence.
 */
export function commentary(message: string, opts: { quiet?: boolean } = {}, stream: NodeJS.WriteStream = process.stderr): void {
  if (isQuiet(opts)) return;
  stream.write(message + (message.endsWith('\n') ? '' : '\n'));
}

/**
 * Write an envelope directly. Used by callers (like `tx`) that build
 * their own envelope to attach domain-specific warnings. Honors
 * --condensed; respects --output-file via the optional path.
 */
export function writeJsonEnvelope(
  env: Envelope<unknown>,
  opts: { condensed?: boolean; outputFile?: string } = {},
  stream: NodeJS.WriteStream = process.stdout
): void {
  const text = opts.condensed
    ? JSON.stringify(env, bigIntReplacer)
    : JSON.stringify(env, bigIntReplacer, 2);
  if (opts.outputFile) {
    fs.writeFileSync(opts.outputFile, text + '\n', 'utf-8');
    process.stderr.write(`Written to ${opts.outputFile}\n`);
    return;
  }
  stream.write(text + '\n');
}

/**
 * Add the two universal output flags every data-emitting command should
 * accept: `--condensed` and `--output-file`. Replaces the previous
 * `addFormatOptions` (which exposed --format / --json) — those flags are
 * gone now that there's only one output mode.
 */
export function addOutputOptions(cmd: Command): Command {
  return cmd
    .option('--condensed', 'Single-line JSON (smaller pipe payload)', false)
    .option('--output-file <path>', 'Write the envelope to file instead of stdout');
}
