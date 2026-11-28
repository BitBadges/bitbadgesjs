/**
 * BitBadges Code Mode — Experimental local-only sandboxed execution engine,
 * TypeScript `.d.ts` generator, and SDK API search surface (BB-370).
 */

export {
  generateCodeModeDts,
  searchCodeModeApi,
  CODE_MODE_API_SYMBOLS,
  type CodeModeApiSymbol
} from './dts.js';

export {
  runBitBadgesScript,
  isExperimentalCodeModeEnabled,
  DEFAULT_MAX_SCRIPT_BYTES,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  DEFAULT_MAX_OUTPUT_BYTES,
  type RunBitBadgesScriptOptions,
  type RunBitBadgesScriptResult,
  type CodeModeError
} from './sandbox.js';
