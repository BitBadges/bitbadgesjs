import type { Command } from 'commander';

/**
 * Shared leaf boolean flags that users may pass before or between subcommands
 * (e.g. `bb --testnet api tokens get-collection 7`, `bb --condensed doctor`,
 * `bb api --testnet tokens get-collection 7`).
 */
export const RELOCATABLE_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  '--mainnet',
  '--testnet',
  '--local',
  '--condensed',
]);

/**
 * Shared leaf value-taking flags mapped to their canonical `<arg>` placeholder
 * for Commander-compatible missing-argument diagnostics.
 *
 * Accepts both `--flag <value>` and `--flag=<value>` forms.
 */
export const RELOCATABLE_VALUE_FLAGS: ReadonlyMap<string, string> = new Map([
  ['--network', '<name>'],
  ['--url', '<url>'],
  ['--api-key', '<key>'],
  ['--output-file', '<path>'],
]);

/**
 * Root-level boolean flags already registered on `program`.
 * Commander accepts them in any position natively; listing them here lets
 * `inspectLeadingArgv` recognize flag-only invocations (e.g. `bb -q --testnet`)
 * without loading any command modules.
 */
export const ROOT_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  '-q',
  '--quiet',
]);

const VALID_NETWORK_VALUES: ReadonlySet<string> = new Set([
  'mainnet',
  'testnet',
  'local',
]);

export interface ArgvNormalizationError {
  flag: string;
  message: string;
  hint?: string;
}

export interface LeadingArgvInspection {
  /** Up to the first two positional tokens (skipping global flags and their values). */
  positionalTokens: string[];
  /**
   * True when every token is a recognized global/root flag with a valid value
   * and no positional subcommand, `--`, `--help`/`-h`, `--version`/`-V`, or
   * unknown flag was passed.
   */
  onlyGlobalFlags: boolean;
  /** True if `-h` or `--help` appeared before `--` and before any positional token. */
  hasHelp: boolean;
  /** True if `-V` or `--version` appeared before `--` and before any positional token. */
  hasVersion: boolean;
  /** True if `--condensed` appeared before `--`. */
  condensed: boolean;
  /** Set when a leading value-taking global flag is missing (or invalid when standalone). */
  error?: ArgvNormalizationError;
}

export interface NormalizeCliArgvResult {
  args: string[];
  error?: ArgvNormalizationError;
}

interface ValueFlagMatch {
  flag: string;
  placeholder: string;
  /** Defined only for inline `--flag=<value>` tokens (may be `""`). */
  inlineValue?: string;
}

function matchRelocatableValueFlag(token: string): ValueFlagMatch | null {
  const exactPlaceholder = RELOCATABLE_VALUE_FLAGS.get(token);
  if (exactPlaceholder !== undefined) {
    return { flag: token, placeholder: exactPlaceholder };
  }
  if (token.startsWith('--')) {
    const eqIdx = token.indexOf('=');
    if (eqIdx > 2) {
      const flag = token.slice(0, eqIdx);
      const placeholder = RELOCATABLE_VALUE_FLAGS.get(flag);
      if (placeholder !== undefined) {
        return {
          flag,
          placeholder,
          inlineValue: token.slice(eqIdx + 1),
        };
      }
    }
  }
  return null;
}

function missingArgumentError(flag: string, placeholder: string): ArgvNormalizationError {
  return {
    flag,
    message: `error: option '${flag} ${placeholder}' argument missing`,
  };
}

function hasOwnOption(cmd: Command, flagToken: string): boolean {
  for (const opt of cmd.options as any[]) {
    if (opt.long === flagToken || opt.short === flagToken) return true;
  }
  return false;
}

function findMatchingOption(cmd: Command, root: Command, flagToken: string): any | undefined {
  const candidates = cmd === root ? cmd.options : [...cmd.options, ...root.options];
  for (const opt of candidates as any[]) {
    if (opt.long === flagToken || opt.short === flagToken) return opt;
  }
  return undefined;
}

/**
 * Inspect `userArgs` (`process.argv.slice(2)`) BEFORE lazy-loading any command
 * modules.
 *
 * - Skips leading global/root flags (including values of `--network`, `--url`,
 *   `--api-key`, `--output-file`) so `loadCommandsForArgv` finds the true
 *   command token instead of a flag's value (e.g. `testnet` in
 *   `bb --network testnet api tokens get-collection 7`).
 * - Detects missing values for leading value-taking global flags without
 *   swallowing the next flag or `--`.
 * - Stops at `--` (POSIX end-of-options terminator).
 */
export function inspectLeadingArgv(userArgs: readonly string[]): LeadingArgvInspection {
  const positionalTokens: string[] = [];
  const networkValues: string[] = [];
  let hasHelp = false;
  let hasVersion = false;
  let hasHelpJson = false;
  let hasUnknownLeadingFlag = false;
  let sawEndOfOptions = false;
  let condensed = false;

  for (let i = 0; i < userArgs.length; i++) {
    const token = userArgs[i];
    if (token === '--') {
      if (positionalTokens.length === 0) sawEndOfOptions = true;
      break;
    }

    if (token === '--condensed') {
      condensed = true;
    }

    if (positionalTokens.length === 0) {
      if (token === '-h' || token === '--help') {
        hasHelp = true;
        continue;
      }
      if (token === '-V' || token === '--version') {
        hasVersion = true;
        continue;
      }
      if (token === '--help-json') {
        hasHelpJson = true;
        continue;
      }
      if (ROOT_BOOLEAN_FLAGS.has(token) || RELOCATABLE_BOOLEAN_FLAGS.has(token)) {
        continue;
      }
      const valMatch = matchRelocatableValueFlag(token);
      if (valMatch) {
        if (valMatch.inlineValue !== undefined) {
          if (valMatch.inlineValue === '') {
            return {
              positionalTokens,
              onlyGlobalFlags: false,
              hasHelp,
              hasVersion,
              condensed,
              error: missingArgumentError(valMatch.flag, valMatch.placeholder),
            };
          }
          if (valMatch.flag === '--network') {
            networkValues.push(valMatch.inlineValue);
          }
          continue;
        }
        const next = userArgs[i + 1];
        if (next === undefined || next === '--' || next.startsWith('-')) {
          return {
            positionalTokens,
            onlyGlobalFlags: false,
            hasHelp,
            hasVersion,
            condensed,
            error: missingArgumentError(valMatch.flag, valMatch.placeholder),
          };
        }
        if (valMatch.flag === '--network') {
          networkValues.push(next);
        }
        i++;
        continue;
      }
      if (token.startsWith('-')) {
        hasUnknownLeadingFlag = true;
        continue;
      }
      positionalTokens.push(token);
      continue;
    }

    // After the first positional token: keep scanning for a second positional
    // token (needed for `help <cmd>` and `cli <cmd>` lazy-loading) and for
    // `--condensed` before `--`.
    if (positionalTokens.length < 2) {
      if (ROOT_BOOLEAN_FLAGS.has(token) || RELOCATABLE_BOOLEAN_FLAGS.has(token)) {
        continue;
      }
      const valMatch = matchRelocatableValueFlag(token);
      if (valMatch) {
        if (valMatch.inlineValue === undefined) {
          const next = userArgs[i + 1];
          if (next !== undefined && next !== '--' && !next.startsWith('-')) {
            i++;
          }
        }
        continue;
      }
      if (token.startsWith('-')) {
        continue;
      }
      positionalTokens.push(token);
    }
  }

  // Standalone `--network <bad>` with no subcommand (e.g. `bb --network doctor`
  // when the user forgot the network value): fail cleanly instead of printing
  // help and exiting 0.
  if (
    positionalTokens.length === 0 &&
    !hasHelp &&
    !hasVersion &&
    !hasHelpJson &&
    !sawEndOfOptions &&
    !hasUnknownLeadingFlag
  ) {
    const invalidNet = networkValues.find((v) => !VALID_NETWORK_VALUES.has(v));
    if (invalidNet !== undefined) {
      return {
        positionalTokens,
        onlyGlobalFlags: false,
        hasHelp,
        hasVersion,
        condensed,
        error: {
          flag: '--network',
          message: `error: invalid value '${invalidNet}' for option '--network <name>'. Expected one of: mainnet, testnet, local.`,
          hint: 'Pass a network name after --network (e.g. `bb --network testnet doctor`).',
        },
      };
    }
    return {
      positionalTokens,
      onlyGlobalFlags: true,
      hasHelp,
      hasVersion,
      condensed,
    };
  }

  return {
    positionalTokens,
    onlyGlobalFlags: false,
    hasHelp,
    hasVersion,
    condensed,
  };
}

/**
 * Normalize `userArgs` against the loaded Commander tree so shared leaf options
 * (`--testnet`, `--mainnet`, `--local`, `--network <val>`, `--url <val>`,
 * `--api-key <val>`, `--condensed`, `--output-file <val>`) placed before the
 * top-level command or between parent and leaf subcommands are relocated after
 * the resolved leaf command.
 *
 * Guarantees:
 * - Tokens after the leaf command (including trailing flags, positional args,
 *   and `--` plus everything after it) are never reordered or mutated.
 * - Hoisted flags are inserted right after the leaf command name, preserving
 *   left-to-right precedence so any trailing flag on the leaf still overrides
 *   an earlier leading flag (e.g. `bb --network mainnet doctor --network testnet`).
 * - Stops relocating at `--` (POSIX end-of-options terminator).
 * - Preserves unknown flags in place so Commander reports them cleanly.
 * - Preserves parent command options (e.g. `bb api --search <kw>`) and their
 *   values without misinterpreting values as global flags.
 * - Fails cleanly when a value-taking global flag before the leaf is missing
 *   its value (never consumes a following flag or `--`).
 */
export function normalizeCliArgv(
  root: Command,
  userArgs: readonly string[]
): NormalizeCliArgvResult {
  let current: Command = root;
  const prefix: string[] = [];
  const hoisted: string[] = [];
  let restStart = userArgs.length;
  let stoppedAtUnknownPositional = false;

  for (let i = 0; i < userArgs.length; i++) {
    if (current.commands.length === 0) {
      restStart = i;
      break;
    }

    const token = userArgs[i];
    if (token === '--') {
      restStart = i;
      break;
    }

    if (token.startsWith('-')) {
      if (RELOCATABLE_BOOLEAN_FLAGS.has(token) && !hasOwnOption(current, token)) {
        hoisted.push(token);
        continue;
      }

      const valMatch = matchRelocatableValueFlag(token);
      if (valMatch && !hasOwnOption(current, valMatch.flag)) {
        if (valMatch.inlineValue !== undefined) {
          if (valMatch.inlineValue === '') {
            return {
              args: [...userArgs],
              error: missingArgumentError(valMatch.flag, valMatch.placeholder),
            };
          }
          hoisted.push(token);
          continue;
        }
        const next = userArgs[i + 1];
        if (next === undefined || next === '--' || next.startsWith('-')) {
          return {
            args: [...userArgs],
            error: missingArgumentError(valMatch.flag, valMatch.placeholder),
          };
        }
        hoisted.push(token, next);
        i++;
        continue;
      }

      prefix.push(token);
      if (!token.includes('=')) {
        const opt = findMatchingOption(current, root, token);
        if (opt && (opt.required || opt.optional)) {
          const next = userArgs[i + 1];
          if (next !== undefined && next !== '--' && (opt.required || !next.startsWith('-'))) {
            prefix.push(next);
            i++;
          }
        }
      }
      continue;
    }

    const matched = current.commands.find(
      (c) => c.name() === token || c.aliases().includes(token)
    );
    if (matched) {
      prefix.push(token);
      current = matched;
      continue;
    }

    if (token === 'help' && (current as any)._addImplicitHelpCommand !== false) {
      prefix.push(token);
      continue;
    }

    // Unrecognized non-flag token on a parent command (unknown subcommand or
    // parent positional argument). Stop walking here.
    restStart = i;
    stoppedAtUnknownPositional = true;
    break;
  }

  if (hoisted.length === 0) {
    return { args: [...userArgs] };
  }

  const rest = userArgs.slice(restStart);

  // When we stopped at an unrecognized non-flag token on a parent command
  // (e.g. `bb --network testnet api tokenz`), keep the unrecognized token
  // directly after `prefix` and place hoisted flags after it (before `--`) so
  // `detectUnknownSubcommand` reports `tokenz` instead of `testnet`.
  if (stoppedAtUnknownPositional) {
    const dashDashIdx = rest.indexOf('--');
    if (dashDashIdx === -1) {
      return { args: [...prefix, ...rest, ...hoisted] };
    }
    return {
      args: [
        ...prefix,
        ...rest.slice(0, dashDashIdx),
        ...hoisted,
        ...rest.slice(dashDashIdx),
      ],
    };
  }

  return { args: [...prefix, ...hoisted, ...rest] };
}
