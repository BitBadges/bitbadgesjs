/**
 * Hardened Sandboxed Code Mode Execution Engine (BB-370).
 *
 * Executes agent-supplied JavaScript inside an isolated Node `vm` context with:
 * - `codeGeneration: { strings: false, wasm: false }` (blocks `eval`, `new Function`, Wasm)
 * - Null-prototype global object (`Object.create(null)`) — blocks `this.constructor.constructor`
 * - Pure VM-realm wrapper functions communicating with host exclusively via primitive JSON strings
 *   — completely defeats host-realm `bb.<fn>.constructor.constructor('return process')()` escapes
 * - Frozen VM built-in prototypes and locked `Error.prepareStackTrace`
 * - Strict caps on input script bytes (32 KiB), execution timeout (default 1500 ms),
 *   bridge payload bytes (256 KiB), console logs (8 KiB), and output JSON bytes (64 KiB)
 */

import vm from 'node:vm';
import {
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  verifyStandardsDeterministic,
  analyzeSimulationDiff,
  type BitBadgesSpec
} from '../spec/index.js';
import {
  findSimilarCollections,
  DEFAULT_VERIFIED_CORPUS,
  type CorpusQuery,
  type FindSimilarCollectionsOptions
} from '../corpus/index.js';

export const DEFAULT_MAX_SCRIPT_BYTES = 32 * 1024; // 32 KiB
export const DEFAULT_TIMEOUT_MS = 1500;
export const MAX_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024; // 64 KiB
const MAX_BRIDGE_PAYLOAD_BYTES = 256 * 1024; // 256 KiB
const MAX_LOG_ENTRIES = 50;
const MAX_TOTAL_LOG_BYTES = 8 * 1024; // 8 KiB

export interface RunBitBadgesScriptOptions {
  /** Execution timeout in ms (default 1500, clamped 10..10000). */
  timeoutMs?: number;
  /** Maximum input script size in UTF-8 bytes (default 32 KiB). */
  maxScriptBytes?: number;
  /** Maximum serialized JSON output size in UTF-8 bytes (default 64 KiB). */
  maxOutputBytes?: number;
  /** Optional custom verified corpus used by `bb.findSimilarCollections` when caller omits corpus arg. */
  corpus?: readonly unknown[];
}

export interface CodeModeError {
  code:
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
  | 'verifyStandards'
  | 'analyzeSimulationDiff'
  | 'findSimilarCollections'
  | '__log';

/**
 * Bootstrap script compiled and executed inside the VM realm BEFORE untrusted user code runs.
 *
 * CRITICAL SECURITY INVARIANT:
 * - `rawDispatch` is NEVER stored on `globalThis` or any object reachable by user code.
 * - Every `bb.*` function is created INSIDE the VM realm, so its `.constructor` is the VM-realm
 *   `Function` (which is disabled by `codeGeneration.strings: false`), NEVER the host `Function`.
 * - Only primitive `string` values ever cross the `rawDispatch` boundary (JSON in, JSON out).
 * - Host errors NEVER cross into the VM; VM wrapper always throws fresh VM-realm `Error`.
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
    'verifyStandards',
    'analyzeSimulationDiff',
    'findSimilarCollections'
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
      const resStr = rawDispatch(_String(methodName), _String(argsJson));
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
    rawDispatch('__log', _stringify([level, serialized]));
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

function getErrorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string') {
    return String((err as { message: string }).message);
  }
  return String(err);
}

function getErrorName(err: unknown): string {
  if (typeof err === 'object' && err !== null && typeof (err as { name?: unknown }).name === 'string') {
    return String((err as { name: string }).name);
  }
  return '';
}

function isTimeoutError(err: unknown): boolean {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return true;
  }
  return /timed out|timeout/i.test(getErrorMessage(err));
}

function truncateUtf8(str: string, maxBytes: number): string {
  const buf = Buffer.from(str, 'utf8');
  if (buf.length <= maxBytes) return str;
  // Slice byte buffer and decode cleanly without splitting multi-byte chars into crashes
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

function createHostDispatcher(corpus: readonly unknown[], logs: string[]): (method: string, argsJson: string) => string {
  let totalLogBytes = 0;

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
          const value = compileSpec(args[0] as BitBadgesSpec);
          return JSON.stringify({ ok: true, value });
        }
        case 'decompileCollection': {
          const value = decompileCollection(args[0]);
          return JSON.stringify({ ok: true, value });
        }
        case 'diffCompileSpec': {
          const value = diffCompileSpec(args[0], args[1] as BitBadgesSpec);
          return JSON.stringify({ ok: true, value });
        }
        case 'verifyStandards': {
          const value = verifyStandardsDeterministic(args[0]);
          return JSON.stringify({ ok: true, value });
        }
        case 'analyzeSimulationDiff': {
          const value = analyzeSimulationDiff(args[0], args[1], args[2]);
          return JSON.stringify({ ok: true, value });
        }
        case 'findSimilarCollections': {
          const query = (args[0] ?? '') as CorpusQuery;
          const customCorpus = Array.isArray(args[1]) ? args[1] : corpus;
          const opts = (typeof args[2] === 'object' && args[2] !== null ? args[2] : {}) as FindSimilarCollectionsOptions;
          const value = findSimilarCollections(query, customCorpus, opts);
          return JSON.stringify({ ok: true, value });
        }
        default:
          return JSON.stringify({ ok: false, error: `Unknown bb method: ${method}` });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message });
    }
  };
}

/**
 * Strip comments and string/template literals so static syntax guards do not false-positive
 * on string contents while still catching real dynamic `import(...)` / `import.meta` expressions.
 */
function stripStringsAndComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  let lastSignificant = '';
  let lastWord = '';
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
    // Regex literal (prevents `/'/; import('fs')` from hiding import inside a fake string)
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
    if (ch === '\'' || ch === '"') {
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
    // Template literal (preserve `${...}` expression interiors so `${import('fs')}` is still caught!)
    if (ch === '`') {
      i += 1;
      out += ' ';
      while (i < n) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          out += ' (';
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (source[i] === '{') depth += 1;
            else if (source[i] === '}') depth -= 1;
            if (depth > 0) out += source[i];
            i += 1;
          }
          out += ') ';
          continue;
        }
        if (source[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      lastSignificant = '`';
      lastWord = '';
      continue;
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

/**
 * Compile user script, supporting both expression/statement scripts and top-level `return ...`.
 */
function compileUserScript(code: string): vm.Script {
  const scriptOptions: vm.ScriptOptions = {
    filename: 'bitbadges-codemode.js'
  };

  try {
    return new vm.Script(`'use strict';\n${code}`, scriptOptions);
  } catch (err) {
    const name = getErrorName(err);
    const msg = getErrorMessage(err);
    if ((err instanceof SyntaxError || name === 'SyntaxError') && /Illegal return statement/i.test(msg)) {
      return new vm.Script(`(function() {\n'use strict';\n${code}\n})()`, scriptOptions);
    }
    throw err;
  }
}

/**
 * Execute agent-supplied JavaScript inside a hardened Node `vm` sandbox exposing ONLY
 * the frozen, JSON-isolated `bb` namespace and bounded `console`.
 */
export function runBitBadgesScript(
  code: string,
  options: RunBitBadgesScriptOptions = {}
): RunBitBadgesScriptResult {
  const startedAt = Date.now();
  const maxScriptBytes = Math.max(1, Math.floor(options.maxScriptBytes ?? DEFAULT_MAX_SCRIPT_BYTES));
  const maxOutputBytes = Math.max(64, Math.floor(options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES));
  const rawTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(10, Math.min(MAX_TIMEOUT_MS, Math.floor(Number.isFinite(rawTimeout) ? rawTimeout : DEFAULT_TIMEOUT_MS)));
  const corpus = options.corpus ?? DEFAULT_VERIFIED_CORPUS;
  const logs: string[] = [];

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

  // Step 1: Compile user script before spinning up context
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
        message: getErrorMessage(err)
      }
    };
  }

  // Step 2: Create null-prototype isolated VM context with string/wasm codegen disabled
  const sandbox = Object.create(null) as Record<string, unknown>;
  const context = vm.createContext(sandbox, {
    name: 'bitbadges-codemode',
    codeGeneration: {
      strings: false,
      wasm: false
    },
    microtaskMode: 'afterEvaluate'
  } as vm.CreateContextOptions);

  // Step 3: Bootstrap frozen VM-realm `bb` wrappers and capture VM-realm serializer
  const dispatcher = createHostDispatcher(corpus, logs);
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
        message: `Failed to initialize sandbox: ${err instanceof Error ? err.message : String(err)}`
      }
    };
  }

  // Step 4: Execute user code under strict timeout
  let rawResult: unknown;
  try {
    rawResult = userScript.runInContext(context, {
      timeout: timeoutMs,
      breakOnSigint: true
    });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    if (isTimeoutError(err)) {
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
    const errMsg =
      typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string'
        ? String((err as { message: string }).message)
        : String(err);
    return {
      ok: false,
      maxOutputBytes,
      durationMs,
      logs,
      error: {
        code: 'ERR_SCRIPT_RUNTIME',
        message: errMsg
      }
    };
  }

  // Step 5: Serialize return value inside a timed VM call so malicious toJSON() / getters
  // cannot hang the host process or leak VM prototypes into host memory.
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
    if (isTimeoutError(err)) {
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
        message: err instanceof Error ? err.message : String(err)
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
