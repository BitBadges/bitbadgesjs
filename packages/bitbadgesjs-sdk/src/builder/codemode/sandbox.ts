/**
 * Experimental Local-Only Sandboxed Code Mode Execution Engine (BB-370).
 *
 * Feature-flagged OFF by default (`BITBADGES_EXPERIMENTAL_CODEMODE=1|true|yes` or
 * `{ experimentalCodeMode: true }`) and strictly LOCAL-ONLY (excluded from remote MCP).
 *
 * Executes agent-supplied JavaScript inside an isolated Node `vm` context with:
 * - `codeGeneration: { strings: false, wasm: false }` (blocks `eval`, `new Function`, Wasm)
 * - Null-prototype global object (`Object.create(null)`) — blocks `this.constructor.constructor`
 * - Pure VM-realm wrapper functions communicating with host exclusively via primitive JSON strings,
 *   wrapped in `try/catch` so stack exhaustion on host entry NEVER leaks a host-realm `RangeError`
 * - Untrusted VM-thrown values are NEVER inspected directly on the host (defeats getter/Proxy DoS)
 * - Frozen VM built-in prototypes and locked `Error.prepareStackTrace`
 * - Proper lexer state stack for `hasForbiddenImportSyntax` (defeats `${"}"}` template-literal bypasses)
 * - Strict caps on input script bytes (32 KiB), execution timeout (default 1500 ms),
 *   bridge payload bytes (256 KiB), console logs (8 KiB), and output JSON bytes (64 KiB)
 */

import vm from 'node:vm';
import { types as utilTypes } from 'node:util';
import {
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  analyzeSimulationDiff,
  isExperimentalSolanaEnabled,
  type BitBadgesSpec
} from '../spec/index.js';

export const DEFAULT_MAX_SCRIPT_BYTES = 32 * 1024; // 32 KiB
export const DEFAULT_TIMEOUT_MS = 1500;
export const MAX_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024; // 64 KiB
const MAX_BRIDGE_PAYLOAD_BYTES = 256 * 1024; // 256 KiB
const MAX_LOG_ENTRIES = 50;
const MAX_TOTAL_LOG_BYTES = 8 * 1024; // 8 KiB

/**
 * Returns `true` only when the experimental Code Mode feature flag is explicitly enabled
 * via `BITBADGES_EXPERIMENTAL_CODEMODE=1|true|yes`. Disabled by default.
 */
export function isExperimentalCodeModeEnabled(): boolean {
  const raw = typeof process !== 'undefined' ? process.env?.BITBADGES_EXPERIMENTAL_CODEMODE : undefined;
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return norm === '1' || norm === 'true' || norm === 'yes';
}

export interface RunBitBadgesScriptOptions {
  /** Opt-in flag to allow experimental local Code Mode execution (default: `false` unless `BITBADGES_EXPERIMENTAL_CODEMODE=1`). */
  experimentalCodeMode?: boolean;
  /** Host-enforced opt-in flag for experimental `ledger: 'solana'` inside scripts (default: `false` unless `BITBADGES_EXPERIMENTAL_SOLANA=1`). Scripts cannot override this. */
  experimentalSolana?: boolean;
  /** Execution timeout in ms (default 1500, clamped 10..10000). */
  timeoutMs?: number;
  /** Maximum input script size in UTF-8 bytes (default 32 KiB). */
  maxScriptBytes?: number;
  /** Maximum serialized JSON output size in UTF-8 bytes (default 64 KiB). */
  maxOutputBytes?: number;
}

export interface CodeModeError {
  code:
    | 'ERR_EXPERIMENTAL_CODEMODE_DISABLED'
    | 'ERR_INVALID_SCRIPT'
    | 'ERR_SCRIPT_TOO_LARGE'
    | 'ERR_FORBIDDEN_SYNTAX'
    | 'ERR_SCRIPT_SYNTAX'
    | 'ERR_SCRIPT_TIMEOUT'
    | 'ERR_SCRIPT_RUNTIME'
    | 'ERR_ASYNC_NOT_SUPPORTED'
    | 'ERR_OUTPUT_NOT_SERIALIZABLE';
  message: string;
}

export interface RunBitBadgesScriptResult {
  ok: boolean;
  result?: unknown;
  /** Present when output exceeded `maxOutputBytes` and was truncated. */
  truncated?: boolean;
  /** Truncated UTF-8 preview string when `truncated` is true. */
  outputPreview?: string;
  outputBytes?: number;
  maxOutputBytes: number;
  durationMs: number;
  logs: string[];
  error?: CodeModeError;
}

type HostMethodName =
  | 'compileSpec'
  | 'decompileCollection'
  | 'diffCompileSpec'
  | 'analyzeSimulationDiff'
  | '__log';

/**
 * Bootstrap script compiled and executed inside the VM realm BEFORE untrusted user code runs.
 * Every call to `rawDispatch(...)` is wrapped in `try/catch` so stack-overflow `RangeError`s
 * thrown on host-function entry NEVER escape to user code with a host-realm `.constructor`.
 */
const VM_BOOTSTRAP_SOURCE = `
(function __bitbadgesBootstrap(rawDispatch) {
  'use strict';

  const _stringify = JSON.stringify;
  const _parse = JSON.parse;
  const _Error = Error;
  const _String = String;
  const _Object = Object;
  const _defineProperty = Object.defineProperty;
  const _freeze = Object.freeze;
  const _create = Object.create;

  const METHODS = [
    'compileSpec',
    'decompileCollection',
    'diffCompileSpec',
    'analyzeSimulationDiff'
  ];

  function makeSafeMethod(methodName) {
    const fn = function(...args) {
      let argsJson;
      try {
        argsJson = _stringify(args);
      } catch (_e) {
        throw new _Error('Arguments to bb.' + methodName + ' must be JSON-serializable');
      }
      if (typeof argsJson !== 'string') {
        argsJson = '[]';
      }
      let resStr;
      try {
        resStr = rawDispatch(_String(methodName), _String(argsJson));
      } catch (_e) {
        // CRITICAL: Never allow a host-realm RangeError (stack overflow on entry)
        // or any other host error object to escape into the VM realm.
        throw new _Error('Host dispatch failed for bb.' + methodName);
      }
      let parsed;
      try {
        parsed = _parse(_String(resStr));
      } catch (_e) {
        throw new _Error('Failed to decode host response for bb.' + methodName);
      }
      if (!parsed || parsed.ok !== true) {
        throw new _Error(parsed && typeof parsed.error === 'string' ? parsed.error : 'bb.' + methodName + ' failed');
      }
      return parsed.value;
    };
    _freeze(fn);
    return fn;
  }

  const bb = _create(null);
  for (let i = 0; i < METHODS.length; i++) {
    const m = METHODS[i];
    _defineProperty(bb, m, {
      value: makeSafeMethod(m),
      writable: false,
      enumerable: true,
      configurable: false
    });
  }
  _freeze(bb);

  function logWithLevel(level, args) {
    let serialized = '';
    try {
      const parts = [];
      for (let i = 0; i < args.length; i++) {
        const v = args[i];
        if (typeof v === 'string') parts.push(v);
        else {
          try {
            parts.push(_stringify(v));
          } catch (_e) {
            parts.push(_String(v));
          }
        }
      }
      serialized = parts.join(' ');
    } catch (_e) {
      serialized = '[unserializable log]';
    }
    try {
      rawDispatch('__log', _stringify([level, serialized]));
    } catch (_e) {
      // Swallow host dispatch error (e.g. stack overflow) so no host Error escapes to VM
    }
  }

  const safeConsole = _create(null);
  for (const lvl of ['log', 'info', 'warn', 'error']) {
    const logFn = function(...args) {
      logWithLevel(lvl, args);
    };
    _freeze(logFn);
    _defineProperty(safeConsole, lvl, {
      value: logFn,
      writable: false,
      enumerable: true,
      configurable: false
    });
  }
  _freeze(safeConsole);

  _defineProperty(globalThis, 'bb', {
    value: bb,
    writable: false,
    enumerable: true,
    configurable: false
  });
  _defineProperty(globalThis, 'console', {
    value: safeConsole,
    writable: false,
    enumerable: true,
    configurable: false
  });

  // Detach globalThis prototype so globalThis.constructor / this.constructor is undefined
  try {
    _Object.setPrototypeOf(globalThis, null);
  } catch (_e) {}

  // Neutralize V8 stack trace hooks and WebAssembly if exposed by runtime
  try {
    _defineProperty(_Error, 'prepareStackTrace', {
      value: undefined,
      writable: false,
      configurable: false
    });
  } catch (_e) {}
  try {
    if ('WebAssembly' in globalThis) {
      delete globalThis.WebAssembly;
    }
  } catch (_e) {}

  // Freeze core VM-realm prototypes to prevent prototype pollution inside the sandbox
  const toFreeze = [
    _Object.prototype,
    Array.prototype,
    Function.prototype,
    String.prototype,
    Number.prototype,
    Boolean.prototype,
    RegExp.prototype,
    _Error.prototype,
    _Error,
    JSON,
    Math
  ];
  for (let i = 0; i < toFreeze.length; i++) {
    try {
      _freeze(toFreeze[i]);
    } catch (_e) {}
  }

  // Return a VM-realm serializer closure (never attached to globalThis)
  return function serializeVmResult(val) {
    if (val === undefined) {
      return '{"kind":"undefined"}';
    }
    if ((typeof val === 'object' && val !== null) || typeof val === 'function') {
      try {
        if (typeof val.then === 'function') {
          return '{"kind":"async"}';
        }
      } catch (_e) {
        return '{"kind":"unserializable","error":"Failed inspecting return value"}';
      }
    }
    try {
      const json = _stringify(val);
      if (json === undefined) {
        return '{"kind":"undefined"}';
      }
      return _stringify({ kind: 'ok', json });
    } catch (e) {
      const msg = e && typeof e.message === 'string' ? _String(e.message) : 'Return value is not JSON-serializable';
      return _stringify({ kind: 'unserializable', error: msg });
    }
  };
})
`;

/**
 * Safely read an own string data property from an unwrapped native Error instance
 * without EVER invoking getters or Proxy traps (`utilTypes.isNativeError` is a C++
 * internal-slot check that returns false for Proxies and plain objects).
 */
function readOwnNativeErrorStringProp(err: unknown, prop: 'code' | 'name' | 'message'): string | undefined {
  if (!utilTypes.isNativeError(err)) return undefined;
  const desc = Object.getOwnPropertyDescriptor(err, prop);
  if (desc && 'value' in desc && typeof desc.value === 'string') {
    return desc.value;
  }
  return undefined;
}

/**
 * Only genuine unwrapped native V8 Error instances (such as V8's `ERR_SCRIPT_EXECUTION_TIMEOUT` Error,
 * across both Node root realm and Jest VM realm) are checked via own data descriptors.
 * Untrusted VM-thrown objects (`{ get code() { while(true){} } }`) and Proxies return `false` immediately!
 */
function isHostTimeoutError(err: unknown): boolean {
  if (!utilTypes.isNativeError(err)) return false;
  if (readOwnNativeErrorStringProp(err, 'code') === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
    return true;
  }
  const msg = readOwnNativeErrorStringProp(err, 'message');
  return Boolean(msg && /Script execution timed out/i.test(msg));
}

/**
 * Safely extract a human-readable error message from a host OR untrusted VM-thrown value
 * without ever invoking untrusted getters or Proxy traps on the host thread!
 */
function safeExtractErrorMessage(err: unknown): string {
  if (utilTypes.isNativeError(err)) {
    return readOwnNativeErrorStringProp(err, 'message') ?? 'Script error';
  }
  if (err === null || err === undefined || typeof err === 'string' || typeof err === 'number' || typeof err === 'boolean') {
    return String(err);
  }
  // Untrusted VM-thrown non-Error object or Proxy: inspect ONLY inside a tightly-bounded VM script
  // reading own data descriptor for `message` (never invoking getters).
  try {
    const errCtx = vm.createContext(
      Object.assign(Object.create(null), { __err: err }),
      { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' } as vm.CreateContextOptions
    );
    const extracted = new vm.Script(
      `(() => {
        const d = Object.getOwnPropertyDescriptor(__err, 'message');
        if (d && 'value' in d && typeof d.value === 'string') return d.value.slice(0, 512);
        return 'Script threw a non-Error value';
      })()`,
      { filename: 'bitbadges-err-extract.js' }
    ).runInContext(errCtx, { timeout: 25, breakOnSigint: true });
    return typeof extracted === 'string' ? extracted : 'Script threw a non-Error value';
  } catch {
    return 'Script threw an uninspectable error';
  }
}

function truncateUtf8(str: string, maxBytes: number): string {
  const buf = Buffer.from(str, 'utf8');
  if (buf.length <= maxBytes) return str;
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

function createHostDispatcher(logs: string[], allowSolana: boolean): (method: string, argsJson: string) => string {
  let totalLogBytes = 0;
  const hostCompileOptions = { experimentalSolana: allowSolana };

  return (method: string, argsJson: string): string => {
    try {
      if (typeof method !== 'string' || typeof argsJson !== 'string') {
        return JSON.stringify({ ok: false, error: 'Bridge expects primitive string arguments' });
      }
      if (Buffer.byteLength(argsJson, 'utf8') > MAX_BRIDGE_PAYLOAD_BYTES) {
        return JSON.stringify({ ok: false, error: `Bridge payload exceeds ${MAX_BRIDGE_PAYLOAD_BYTES} bytes` });
      }
      const args = JSON.parse(argsJson);
      if (!Array.isArray(args)) {
        return JSON.stringify({ ok: false, error: 'Bridge arguments must be a JSON array' });
      }

      switch (method as HostMethodName) {
        case '__log': {
          if (logs.length < MAX_LOG_ENTRIES) {
            const level = typeof args[0] === 'string' ? args[0] : 'log';
            const msg = typeof args[1] === 'string' ? args[1] : String(args[1] ?? '');
            const line = level === 'log' ? msg : `[${level}] ${msg}`;
            const lineBytes = Buffer.byteLength(line, 'utf8');
            if (totalLogBytes + lineBytes <= MAX_TOTAL_LOG_BYTES) {
              logs.push(line);
              totalLogBytes += lineBytes;
            }
          }
          return JSON.stringify({ ok: true, value: null });
        }
        case 'compileSpec': {
          // Host policy strictly controls experimentalSolana — untrusted script args cannot override it
          const value = compileSpec(args[0] as BitBadgesSpec, hostCompileOptions);
          return JSON.stringify({ ok: true, value });
        }
        case 'decompileCollection': {
          const value = decompileCollection(args[0]);
          return JSON.stringify({ ok: true, value });
        }
        case 'diffCompileSpec': {
          // Host policy strictly controls experimentalSolana — untrusted script args cannot override it
          const value = diffCompileSpec(args[0], args[1] as BitBadgesSpec, hostCompileOptions);
          return JSON.stringify({ ok: true, value });
        }
        case 'analyzeSimulationDiff': {
          if (args[0] && typeof args[0] === 'object' && (args[0] as { ledger?: unknown }).ledger === 'solana' && !allowSolana) {
            return JSON.stringify({
              ok: false,
              error: 'ERR_EXPERIMENTAL_SOLANA_DISABLED: Experimental Solana ledger support is disabled by host policy'
            });
          }
          const value = analyzeSimulationDiff(args[0], args[1], args[2]);
          return JSON.stringify({ ok: true, value });
        }
        default:
          return JSON.stringify({ ok: false, error: `Unknown bb method: ${method}` });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Host dispatch error';
      return JSON.stringify({ ok: false, error: message });
    }
  };
}

/**
 * Strip comments, regex literals, and string/template literal static text while properly lexing
 * nested `${ ... }` template expressions (including strings/comments/braces/nested templates inside
 * `${...}`). Defeats `${"}"}; import('node:fs')` while allowing `${"import('x')"}`.
 */
function stripStringsAndComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  let lastSignificant = '';
  let lastWord = '';
  // Stack of brace depths for active `${ ... }` template expressions
  const templateBraceDepths: number[] = [];

  const regexPrefixWords = new Set([
    'return',
    'throw',
    'case',
    'typeof',
    'void',
    'delete',
    'in',
    'instanceof',
    'new',
    'of',
    'yield',
    'await',
    'do',
    'else'
  ]);
  const regexPrefixChars = new Set(['', '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '<', '>']);

  /** Scan static characters of a template literal starting at index `i`. */
  function scanTemplateBody(): void {
    while (i < n) {
      if (source[i] === '\\') {
        i += 2;
        continue;
      }
      if (source[i] === '$' && source[i + 1] === '{') {
        out += ' (';
        i += 2;
        templateBraceDepths.push(0);
        lastSignificant = '(';
        lastWord = '';
        return;
      }
      if (source[i] === '`') {
        i += 1;
        out += ' "" ';
        lastSignificant = '`';
        lastWord = '';
        return;
      }
      i += 1;
    }
  }

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }

    // Regex literal
    if (ch === '/' && (regexPrefixChars.has(lastSignificant) || regexPrefixWords.has(lastWord))) {
      i += 1;
      let inClass = false;
      while (i < n) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        else if (source[i] === '/' && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(source[i])) i += 1;
          break;
        } else if (source[i] === '\n') {
          break;
        }
        i += 1;
      }
      out += ' /re/ ';
      lastSignificant = ')';
      lastWord = '';
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += ' "" ';
      lastSignificant = '"';
      lastWord = '';
      continue;
    }

    // Template literal start
    if (ch === '`') {
      i += 1;
      out += ' ';
      scanTemplateBody();
      continue;
    }

    // Track braces when inside a `${ ... }` template expression
    if (templateBraceDepths.length > 0) {
      if (ch === '{') {
        templateBraceDepths[templateBraceDepths.length - 1] += 1;
        out += '{';
        lastSignificant = '{';
        lastWord = '';
        i += 1;
        continue;
      }
      if (ch === '}') {
        const top = templateBraceDepths[templateBraceDepths.length - 1];
        if (top > 0) {
          templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
          out += '}';
          lastSignificant = '}';
          lastWord = '';
          i += 1;
          continue;
        }
        // Closing the active `${ ... }` expression -> resume enclosing template body!
        templateBraceDepths.pop();
        out += ') ';
        i += 1;
        scanTemplateBody();
        continue;
      }
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let word = '';
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) {
        word += source[i];
        i += 1;
      }
      out += word;
      lastSignificant = word[word.length - 1];
      lastWord = word;
      continue;
    }

    if (!/\s/.test(ch)) {
      lastSignificant = ch;
      lastWord = '';
    }
    out += ch;
    i += 1;
  }
  return out;
}

function hasForbiddenImportSyntax(code: string): boolean {
  const cleaned = stripStringsAndComments(code);
  return /(?<![.\w$])import\s*(?:\(|\.)/.test(cleaned);
}

function compileUserScript(code: string): vm.Script {
  const scriptOptions: vm.ScriptOptions = {
    filename: 'bitbadges-codemode.js'
  };

  try {
    return new vm.Script(`'use strict';\n${code}`, scriptOptions);
  } catch (err) {
    const msg = readOwnNativeErrorStringProp(err, 'message') ?? '';
    if (utilTypes.isNativeError(err) && /Illegal return statement/i.test(msg)) {
      return new vm.Script(`(function() {\n'use strict';\n${code}\n})()`, scriptOptions);
    }
    throw err;
  }
}

/**
 * Execute agent-supplied JavaScript inside a hardened local-only Node `vm` sandbox exposing ONLY
 * the frozen, JSON-isolated `bb` namespace (`compileSpec`, `decompileCollection`, `diffCompileSpec`,
 * `analyzeSimulationDiff`) and bounded `console`.
 *
 * Disabled by default; requires `BITBADGES_EXPERIMENTAL_CODEMODE=1|true|yes` or
 * `{ experimentalCodeMode: true }`.
 */
export function runBitBadgesScript(
  code: string,
  options: RunBitBadgesScriptOptions = {}
): RunBitBadgesScriptResult {
  const startedAt = Date.now();
  const maxScriptBytes = Math.max(1, Math.floor(options.maxScriptBytes ?? DEFAULT_MAX_SCRIPT_BYTES));
  const maxOutputBytes = Math.max(64, Math.floor(options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES));
  const rawTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(
    10,
    Math.min(MAX_TIMEOUT_MS, Math.floor(Number.isFinite(rawTimeout) ? rawTimeout : DEFAULT_TIMEOUT_MS))
  );
  const logs: string[] = [];

  const allowCodeMode = options.experimentalCodeMode ?? isExperimentalCodeModeEnabled();
  if (!allowCodeMode) {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: {
        code: 'ERR_EXPERIMENTAL_CODEMODE_DISABLED',
        message:
          'Experimental Code Mode is disabled by default. Opt in via BITBADGES_EXPERIMENTAL_CODEMODE=1 or { experimentalCodeMode: true } (local-only).'
      }
    };
  }

  if (typeof code !== 'string') {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: { code: 'ERR_INVALID_SCRIPT', message: 'Script code must be a string' }
    };
  }

  const inputBytes = Buffer.byteLength(code, 'utf8');
  if (inputBytes > maxScriptBytes) {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: {
        code: 'ERR_SCRIPT_TOO_LARGE',
        message: `Script size (${inputBytes} bytes) exceeds maximum allowed ${maxScriptBytes} bytes`
      }
    };
  }

  if (hasForbiddenImportSyntax(code)) {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: {
        code: 'ERR_FORBIDDEN_SYNTAX',
        message: 'Dynamic import() and import.meta are disabled in Code Mode sandbox'
      }
    };
  }

  let userScript: vm.Script;
  try {
    userScript = compileUserScript(code);
  } catch (err) {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: {
        code: 'ERR_SCRIPT_SYNTAX',
        message: safeExtractErrorMessage(err)
      }
    };
  }

  const sandbox = Object.create(null) as Record<string, unknown>;
  const context = vm.createContext(sandbox, {
    name: 'bitbadges-codemode',
    codeGeneration: {
      strings: false,
      wasm: false
    },
    microtaskMode: 'afterEvaluate'
  } as vm.CreateContextOptions);

  const allowSolana = options.experimentalSolana ?? isExperimentalSolanaEnabled();
  const dispatcher = createHostDispatcher(logs, allowSolana);
  let serializeVmResult: (val: unknown) => string;
  try {
    const bootstrapFn = new vm.Script(VM_BOOTSTRAP_SOURCE, { filename: 'bitbadges-bootstrap.js' }).runInContext(
      context,
      { timeout: 500 }
    ) as (dispatch: (m: string, a: string) => string) => (val: unknown) => string;
    serializeVmResult = bootstrapFn(dispatcher);
  } catch (err) {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: {
        code: 'ERR_SCRIPT_RUNTIME',
        message: `Failed to initialize sandbox: ${safeExtractErrorMessage(err)}`
      }
    };
  }

  let rawResult: unknown;
  try {
    rawResult = userScript.runInContext(context, {
      timeout: timeoutMs,
      breakOnSigint: true
    });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    if (isHostTimeoutError(err)) {
      return {
        ok: false,
        maxOutputBytes,
        durationMs,
        logs,
        error: {
          code: 'ERR_SCRIPT_TIMEOUT',
          message: `Script execution timed out after ${timeoutMs}ms`
        }
      };
    }
    return {
      ok: false,
      maxOutputBytes,
      durationMs,
      logs,
      error: {
        code: 'ERR_SCRIPT_RUNTIME',
        message: safeExtractErrorMessage(err)
      }
    };
  }

  const remainingMs = Math.max(50, timeoutMs - (Date.now() - startedAt));
  let envelopeStr: string;
  try {
    const serCtx = vm.createContext(
      Object.assign(Object.create(null), { __ser: serializeVmResult, __val: rawResult }),
      { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' } as vm.CreateContextOptions
    );
    envelopeStr = String(
      new vm.Script('__ser(__val)', { filename: 'bitbadges-serialize.js' }).runInContext(serCtx, {
        timeout: remainingMs,
        breakOnSigint: true
      })
    );
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    if (isHostTimeoutError(err)) {
      return {
        ok: false,
        maxOutputBytes,
        durationMs,
        logs,
        error: {
          code: 'ERR_SCRIPT_TIMEOUT',
          message: `Script output serialization timed out after ${timeoutMs}ms`
        }
      };
    }
    return {
      ok: false,
      maxOutputBytes,
      durationMs,
      logs,
      error: {
        code: 'ERR_OUTPUT_NOT_SERIALIZABLE',
        message: safeExtractErrorMessage(err)
      }
    };
  }

  const durationMs = Date.now() - startedAt;
  const envelope = JSON.parse(envelopeStr) as
    | { kind: 'undefined' }
    | { kind: 'async' }
    | { kind: 'unserializable'; error?: string }
    | { kind: 'ok'; json: string };

  if (envelope.kind === 'async') {
    return {
      ok: false,
      maxOutputBytes,
      durationMs,
      logs,
      error: {
        code: 'ERR_ASYNC_NOT_SUPPORTED',
        message: 'Async/Promise return values are not supported in synchronous Code Mode scripts'
      }
    };
  }

  if (envelope.kind === 'unserializable') {
    return {
      ok: false,
      maxOutputBytes,
      durationMs,
      logs,
      error: {
        code: 'ERR_OUTPUT_NOT_SERIALIZABLE',
        message: envelope.error ?? 'Script return value is not JSON-serializable'
      }
    };
  }

  if (envelope.kind === 'undefined') {
    return {
      ok: true,
      result: null,
      truncated: false,
      outputBytes: 4,
      maxOutputBytes,
      durationMs,
      logs
    };
  }

  const outputBytes = Buffer.byteLength(envelope.json, 'utf8');
  if (outputBytes > maxOutputBytes) {
    const suffix = '...[truncated]';
    const previewBudget = Math.max(0, maxOutputBytes - Buffer.byteLength(suffix, 'utf8'));
    return {
      ok: true,
      result: null,
      truncated: true,
      outputPreview: truncateUtf8(envelope.json, previewBudget) + suffix,
      outputBytes,
      maxOutputBytes,
      durationMs,
      logs
    };
  }

  return {
    ok: true,
    result: JSON.parse(envelope.json),
    truncated: false,
    outputBytes,
    maxOutputBytes,
    durationMs,
    logs
  };
}
