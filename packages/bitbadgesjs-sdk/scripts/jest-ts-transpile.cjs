'use strict';

const crypto = require('node:crypto');
const ts = require('typescript');
const hoistJest = require('ts-jest/dist/transformers/hoist-jest');

/**
 * Lightweight single-file TypeScript transformer for Jest.
 *
 * Uses `ts.transpileModule` directly (with `ts-jest`'s `hoist-jest` AST
 * transformer, no full `ts.Program` or `typia` plugin) so Jest workers avoid
 * allocating ~1.5 GB per worker while keeping exact TypeScript CommonJS emit
 * (including `jest.mock()` hoisting and dynamic `import()` -> CJS `require()`).
 *
 * The consolidated validator modules (`apiPayloadValidators.ts` and
 * `modelPayloadValidators.ts`) that call `typia.createValidate`/`typia.assert`
 * are routed to full `ts-jest` in `jest.config.cjs`, and full spec typechecking
 * runs via `bun run typecheck` (`tsc --noEmit`).
 */
const compilerOptions = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.CommonJS,
  esModuleInterop: true,
  resolveJsonModule: true,
  isolatedModules: true,
  inlineSourceMap: true,
  inlineSources: true
};

const noopLogger = {
  child() {
    return noopLogger;
  },
  wrap(_ctx, _msg, fn) {
    return fn;
  },
  debug() {},
  trace() {},
  info() {},
  warn() {},
  error() {}
};

const hoistTransformer = hoistJest.factory({
  configSet: {
    compilerModule: ts,
    logger: noopLogger
  }
});

const CACHE_SALT = JSON.stringify({
  v: 2,
  ts: ts.version,
  hoistVersion: hoistJest.version,
  compilerOptions
});

module.exports = {
  getCacheKey(sourceText, sourcePath, options) {
    return crypto
      .createHash('sha1')
      .update(CACHE_SALT)
      .update('\0')
      .update(sourceText)
      .update('\0')
      .update(sourcePath)
      .update('\0')
      .update(options?.configString ?? '')
      .digest('hex');
  },
  process(sourceText, sourcePath) {
    const result = ts.transpileModule(sourceText, {
      fileName: sourcePath,
      compilerOptions,
      reportDiagnostics: false,
      transformers: {
        before: [hoistTransformer]
      }
    });
    return { code: result.outputText };
  }
};
