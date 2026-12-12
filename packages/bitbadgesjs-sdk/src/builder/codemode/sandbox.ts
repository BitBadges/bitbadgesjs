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
  if (typeof Promise === 'function') {
    toFreeze.push(Promise.prototype, Promise);
  }
  for (let i = 0; i < toFreeze.length; i++) {
    try {
      _freeze(toFreeze[i]);
    } catch (_e) {}
  }

  // Replace globalThis.Promise with a frozen synchronous thenable stub so guest code
  // cannot schedule microtasks or trigger host unhandledRejection events, while
  // returning a Promise/thenable still cleanly reports ERR_ASYNC_NOT_SUPPORTED.
  const makeAsyncStub = function() {
    const stub = _create(null);
    const rejectAsync = function() {
      throw new _Error('Async/Promise is not supported in synchronous Code Mode scripts');
    };
    _freeze(rejectAsync);
    _defineProperty(stub, 'then', { value: rejectAsync, writable: false, enumerable: true, configurable: false });
    _defineProperty(stub, 'catch', { value: rejectAsync, writable: false, enumerable: true, configurable: false });
    _defineProperty(stub, 'finally', { value: rejectAsync, writable: false, enumerable: true, configurable: false });
    _freeze(stub);
    return stub;
  };
  const SafePromise = function SafePromise() {
    return makeAsyncStub();
  };
  for (const staticName of ['resolve', 'reject', 'all', 'allSettled', 'any', 'race', 'withResolvers', 'try']) {
    const fn = function() {
      return makeAsyncStub();
    };
    _freeze(fn);
    _defineProperty(SafePromise, staticName, {
      value: fn,
      writable: false,
      enumerable: true,
      configurable: false
    });
  }
  _freeze(SafePromise);
  try {
    _defineProperty(globalThis, 'Promise', {
      value: SafePromise,
      writable: false,
      enumerable: false,
      configurable: false
    });
  } catch (_e) {}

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

type JsTokenKind = 'ident' | 'punct' | 'number' | 'string' | 'template_tail' | 'regex';

interface JsToken {
  kind: JsTokenKind;
  value: string;
  hadLineTerminatorBefore: boolean;
}

const REGEX_PREFIX_KEYWORDS = new Set([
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

const CONTROL_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const EXPR_BRACE_PREFIX_KEYWORDS = new Set([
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
  'await'
]);

const MULTI_CHAR_PUNCTS = [
  '>>>=',
  '===',
  '!==',
  '>>>',
  '**=',
  '<<=',
  '>>=',
  '&&=',
  '||=',
  '??=',
  '...',
  '++',
  '--',
  '=>',
  '**',
  '<<',
  '>>',
  '<=',
  '>=',
  '==',
  '!=',
  '&&',
  '||',
  '??',
  '?.',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^='
];

function isLineTerminator(ch: string | undefined): boolean {
  return ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029';
}

function isIdentStart(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function isIdentPart(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

/**
 * Tokenize a JavaScript script into lexical tokens while accurately distinguishing:
 * - Multi-character punctuators (`++`, `--`, `=>`, `?.`, etc.) so postfix `x++ / 1` and `x-- / 1`
 *   NEVER misclassify `/` as a regex literal
 * - Control-flow parens (`if (...) /re/`) vs expression parens (`(1) / 2`)
 * - Statement block braces (`if (1) {} /re/`) vs object/expression braces (`const o = {} / 1`)
 * - All 4 ECMAScript line terminators (`\n`, `\r`, `\u2028`, `\u2029`) and HTML comments (`<!--`, `-->`)
 * - Nested `${ ... }` template literal expressions
 * - Unterminated `/` (fail-closed: never swallows trailing code on the line as a regex)
 */
function tokenizeCodeModeScript(source: string): JsToken[] {
  const tokens: JsToken[] = [];
  let i = 0;
  const n = source.length;
  let hadLineTerminator = true; // start of input behaves like start of line for `-->`

  // Tracks what kind of construct opened each `(` so `)` and a following `{` know expression vs statement context
  const parenStack: Array<'control' | 'funcExpr' | 'other'> = [];
  // Distinguishes template `${...}` braces, object/expression `{...}` braces, and statement block `{...}` braces
  const braceStack: Array<'template' | 'expr' | 'block'> = [];
  let lastCloseParenKind: 'control' | 'funcExpr' | 'other' = 'other';
  let lastCloseWasBlockBrace = false;

  function emit(kind: JsTokenKind, value: string): void {
    tokens.push({ kind, value, hadLineTerminatorBefore: hadLineTerminator });
    hadLineTerminator = false;
  }

  function prevToken(): JsToken | undefined {
    return tokens.length > 0 ? tokens[tokens.length - 1] : undefined;
  }

  function prevPrevToken(): JsToken | undefined {
    return tokens.length > 1 ? tokens[tokens.length - 2] : undefined;
  }

  function isPrevPropertyAccess(): boolean {
    const pp = prevPrevToken();
    return Boolean(pp && pp.kind === 'punct' && (pp.value === '.' || pp.value === '?.'));
  }

  function isExpressionContextBefore(tokenIdx: number): boolean {
    const tok = tokenIdx >= 0 ? tokens[tokenIdx] : undefined;
    if (!tok) return false;
    if (tok.kind === 'punct') {
      return tok.value !== ';' && tok.value !== '{' && tok.value !== '}' && tok.value !== ')';
    }
    if (tok.kind === 'ident') {
      const before = tokenIdx > 0 ? tokens[tokenIdx - 1] : undefined;
      if (before && before.kind === 'punct' && (before.value === '.' || before.value === '?.')) {
        return false;
      }
      return EXPR_BRACE_PREFIX_KEYWORDS.has(tok.value);
    }
    return false;
  }

  function canStartRegex(): boolean {
    const prev = prevToken();
    if (!prev) return true;
    if (prev.kind === 'punct') {
      if (prev.value === '++' || prev.value === '--') return false;
      if (prev.value === ')') return lastCloseParenKind === 'control';
      if (prev.value === '}') return lastCloseWasBlockBrace;
      if (prev.value === ']' || prev.value === '.' || prev.value === '?.') return false;
      return true;
    }
    if (prev.kind === 'ident') {
      if (isPrevPropertyAccess()) return false;
      return REGEX_PREFIX_KEYWORDS.has(prev.value);
    }
    return false;
  }

  function openBraceKind(): 'expr' | 'block' {
    const prev = prevToken();
    if (!prev) return 'block';
    if (prev.kind === 'punct') {
      if (prev.value === ')' && lastCloseParenKind === 'funcExpr') {
        return 'expr';
      }
      // `{` after `;`, `{`, `}`, `)` (control flow or declaration params) is a block;
      // `{` after expression operators (`=`, `(`, `[`, `,`, `:`, `?`, `+`, etc.) is an object literal expression.
      if (prev.value === ';' || prev.value === '{' || prev.value === '}' || prev.value === ')') {
        return 'block';
      }
      return 'expr';
    }
    if (prev.kind === 'ident' && !isPrevPropertyAccess()) {
      if (EXPR_BRACE_PREFIX_KEYWORDS.has(prev.value)) {
        return 'expr';
      }
      // `const C = class {}` or `const C = class Foo {}` -> expression class
      if (prev.value === 'class' && isExpressionContextBefore(tokens.length - 2)) {
        return 'expr';
      }
      const pp = prevPrevToken();
      if (pp && pp.kind === 'ident' && pp.value === 'class' && isExpressionContextBefore(tokens.length - 3)) {
        return 'expr';
      }
    }
    return 'block';
  }

  /** Scan static characters of a template literal starting at index `i`. */
  function scanTemplateBody(): void {
    while (i < n) {
      const c = source[i];
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (c === '$' && source[i + 1] === '{') {
        i += 2;
        braceStack.push('template');
        emit('punct', '(');
        return;
      }
      if (c === '`') {
        i += 1;
        emit('template_tail', '`');
        return;
      }
      i += 1;
    }
  }

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    // Whitespace & line terminators
    if (isLineTerminator(ch)) {
      hadLineTerminator = true;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Line comment `// ...`
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && !isLineTerminator(source[i])) i += 1;
      continue;
    }

    // HTML-style open comment `<!-- ...` (valid in V8 Script mode)
    if (ch === '<' && source.startsWith('<!--', i)) {
      i += 4;
      while (i < n && !isLineTerminator(source[i])) i += 1;
      continue;
    }

    // HTML-style close comment `--> ...` after a line terminator
    if (hadLineTerminator && ch === '-' && source.startsWith('-->', i)) {
      i += 3;
      while (i < n && !isLineTerminator(source[i])) i += 1;
      continue;
    }

    // Block comment `/* ... */`
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (isLineTerminator(source[i])) hadLineTerminator = true;
        i += 1;
      }
      i += 2;
      continue;
    }

    // Regex literal vs division operator
    if (ch === '/' && canStartRegex()) {
      const start = i;
      i += 1;
      let inClass = false;
      let closed = false;
      while (i < n) {
        const rc = source[i];
        if (rc === '\\') {
          if (i + 1 < n && !isLineTerminator(source[i + 1])) {
            i += 2;
            continue;
          }
          break;
        }
        if (isLineTerminator(rc)) {
          break;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          i += 1;
          while (i < n && /[A-Za-z]/.test(source[i])) i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (closed) {
        emit('regex', '/re/');
        continue;
      }
      // Fail-closed: if no closing `/` on the same line, rewind and emit `/` as a punctuator
      // so nothing on the line can be swallowed.
      i = start + 1;
      emit('punct', '/');
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        const sc = source[i];
        if (sc === '\\') {
          if (source[i + 1] === '\r' && source[i + 2] === '\n') {
            i += 3;
          } else {
            i += 2;
          }
          continue;
        }
        if (sc === quote) {
          i += 1;
          break;
        }
        if (sc === '\n' || sc === '\r') {
          break;
        }
        i += 1;
      }
      emit('string', '""');
      continue;
    }

    // Template literal start
    if (ch === '`') {
      i += 1;
      scanTemplateBody();
      continue;
    }

    // Numeric literal
    if ((ch >= '0' && ch <= '9') || (ch === '.' && next && next >= '0' && next <= '9')) {
      const start = i;
      while (i < n && /[0-9A-Za-z_.]/.test(source[i])) {
        if ((source[i] === 'e' || source[i] === 'E') && (source[i + 1] === '+' || source[i + 1] === '-')) {
          i += 2;
          continue;
        }
        i += 1;
      }
      emit('number', source.slice(start, i));
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(source[i])) i += 1;
      emit('ident', source.slice(start, i));
      continue;
    }

    // Braces & parens with grammar-aware stacks
    if (ch === '(') {
      const prev = prevToken();
      let parenKind: 'control' | 'funcExpr' | 'other' = 'other';
      if (prev && prev.kind === 'ident' && !isPrevPropertyAccess() && CONTROL_PAREN_KEYWORDS.has(prev.value)) {
        parenKind = 'control';
      } else {
        // Detect `function(...)` / `function* (...)` / `function name(...)` in expression context
        let fnIdx = tokens.length - 1;
        if (fnIdx >= 0 && tokens[fnIdx].kind === 'ident' && tokens[fnIdx].value !== 'function') {
          fnIdx -= 1;
        }
        if (fnIdx >= 0 && tokens[fnIdx].kind === 'punct' && tokens[fnIdx].value === '*') {
          fnIdx -= 1;
        }
        if (fnIdx >= 0 && tokens[fnIdx].kind === 'ident' && tokens[fnIdx].value === 'function') {
          if (isExpressionContextBefore(fnIdx - 1)) {
            parenKind = 'funcExpr';
          }
        }
      }
      parenStack.push(parenKind);
      i += 1;
      emit('punct', '(');
      continue;
    }
    if (ch === ')') {
      lastCloseParenKind = parenStack.pop() ?? 'other';
      i += 1;
      emit('punct', ')');
      continue;
    }
    if (ch === '{') {
      braceStack.push(openBraceKind());
      i += 1;
      emit('punct', '{');
      continue;
    }
    if (ch === '}') {
      const top = braceStack.pop();
      i += 1;
      if (top === 'template') {
        lastCloseParenKind = 'other';
        emit('punct', ')');
        scanTemplateBody();
        continue;
      }
      lastCloseWasBlockBrace = top === 'block';
      emit('punct', '}');
      continue;
    }

    // Multi-char punctuators (longest match first — guarantees `++` and `--` are never split into `+`/`-`)
    let matchedPunct: string | undefined;
    for (const p of MULTI_CHAR_PUNCTS) {
      if (source.startsWith(p, i)) {
        matchedPunct = p;
        break;
      }
    }
    if (matchedPunct) {
      i += matchedPunct.length;
      emit('punct', matchedPunct);
      continue;
    }

    // Single-char punctuator
    i += 1;
    emit('punct', ch);
  }

  return tokens;
}

function findMatchingParenIndex(tokens: JsToken[], openParenIdx: number): number {
  let depth = 0;
  for (let i = openParenIdx; i < tokens.length; i++) {
    if (tokens[i].kind === 'punct' && tokens[i].value === '(') depth += 1;
    else if (tokens[i].kind === 'punct' && tokens[i].value === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function detectForbiddenSyntax(code: string): CodeModeError | null {
  const tokens = tokenizeCodeModeScript(code);
  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    if (tok.kind !== 'ident') continue;

    const prev = tokens[idx - 1];
    const next = tokens[idx + 1];

    // Skip property accesses (`obj.import`, `obj?.export`, `obj.async`)
    if (prev && prev.kind === 'punct' && (prev.value === '.' || prev.value === '?.')) {
      continue;
    }
    // Skip plain object literal property keys (`{ import: 1, export: 2, async: 3 }`)
    if (
      next &&
      next.kind === 'punct' &&
      next.value === ':' &&
      prev &&
      prev.kind === 'punct' &&
      (prev.value === '{' || prev.value === ',')
    ) {
      continue;
    }

    if (tok.value === 'import') {
      if (
        next &&
        (next.kind === 'string' ||
          next.kind === 'ident' ||
          (next.kind === 'punct' &&
            (next.value === '(' || next.value === '.' || next.value === '*' || next.value === '{')))
      ) {
        return {
          code: 'ERR_FORBIDDEN_SYNTAX',
          message: 'Dynamic import(), static import, and import.meta are disabled in Code Mode sandbox'
        };
      }
    }

    if (tok.value === 'export') {
      return {
        code: 'ERR_FORBIDDEN_SYNTAX',
        message: 'export syntax is disabled in Code Mode sandbox'
      };
    }

    if (tok.value === 'await') {
      return {
        code: 'ERR_ASYNC_NOT_SUPPORTED',
        message: 'Async/await syntax is not supported in synchronous Code Mode scripts'
      };
    }

    if (tok.value === 'async' && next && !next.hadLineTerminatorBefore) {
      // `async function ...`
      if (next.kind === 'ident' && next.value === 'function') {
        return {
          code: 'ERR_ASYNC_NOT_SUPPORTED',
          message: 'Async functions are not supported in synchronous Code Mode scripts'
        };
      }
      // `async x => ...`
      const afterNext = tokens[idx + 2];
      if (next.kind === 'ident' && afterNext && afterNext.kind === 'punct' && afterNext.value === '=>') {
        return {
          code: 'ERR_ASYNC_NOT_SUPPORTED',
          message: 'Async arrow functions are not supported in synchronous Code Mode scripts'
        };
      }
      // `async (...) => ...` or `async method(...) { ... }`
      if (next.kind === 'punct' && next.value === '(') {
        const closeIdx = findMatchingParenIndex(tokens, idx + 1);
        const afterClose = closeIdx !== -1 ? tokens[closeIdx + 1] : undefined;
        if (afterClose && afterClose.kind === 'punct' && afterClose.value === '=>') {
          return {
            code: 'ERR_ASYNC_NOT_SUPPORTED',
            message: 'Async arrow functions are not supported in synchronous Code Mode scripts'
          };
        }
      }
      // `async methodName(...) {` inside object literal or class body
      if (
        (next.kind === 'ident' || next.kind === 'string' || next.kind === 'number') &&
        afterNext &&
        afterNext.kind === 'punct' &&
        afterNext.value === '(' &&
        prev &&
        prev.kind === 'punct' &&
        (prev.value === '{' || prev.value === ',' || prev.value === ';' || prev.value === '}')
      ) {
        const closeIdx = findMatchingParenIndex(tokens, idx + 2);
        const afterClose = closeIdx !== -1 ? tokens[closeIdx + 1] : undefined;
        if (afterClose && afterClose.kind === 'punct' && afterClose.value === '{') {
          return {
            code: 'ERR_ASYNC_NOT_SUPPORTED',
            message: 'Async methods are not supported in synchronous Code Mode scripts'
          };
        }
      }
    }
  }
  return null;
}

function compileUserScript(code: string, context: vm.Context): vm.Script {
  const scriptOptions = {
    filename: 'bitbadges-codemode.js',
    importModuleDynamically() {
      // Defense-in-depth runtime guard: never load modules and never leak a host-realm Error
      const vmErr = new vm.Script(
        `new Error('Dynamic import() is disabled in Code Mode sandbox')`,
        { filename: 'bitbadges-import-guard.js' }
      ).runInContext(context, { timeout: 25 });
      throw vmErr;
    }
  } as vm.ScriptOptions;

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

  const forbidden = detectForbiddenSyntax(code);
  if (forbidden) {
    return {
      ok: false,
      maxOutputBytes,
      durationMs: Date.now() - startedAt,
      logs,
      error: forbidden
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

  let userScript: vm.Script;
  try {
    userScript = compileUserScript(code, context);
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
