/**
 * Unknown-subcommand detection + actionable Levenshtein suggestions for the CLI.
 *
 * Why a pre-parse tree walk instead of relying solely on Commander's built-in
 * error handler?
 *   1. Commander short-circuits `--help` / `-h` on the parent command BEFORE
 *      validating unknown positional tokens — so `bb foo --help`,
 *      `bb build foo --help`, and `bb api foo --help` previously printed parent
 *      help and exited 0!
 *   2. Commands with both subcommands and an `.action()` handler (like `bb api`
 *      for `--search`) treat an unknown subcommand as `commander.excessArguments`
 *      ("too many arguments for 'api'") instead of an unknown subcommand with
 *      did-you-mean + valid subcommands.
 *   3. Commander's default error string omits the list of valid subcommands and
 *      provides no structured `details` for JSON / agent consumers.
 */
import type { Command } from 'commander';
import { RELOCATABLE_VALUE_FLAGS } from './argv.js';

export interface UnknownSubcommandMatch {
  /** Command on which the unknown subcommand token was encountered. */
  command: Command;
  /** Command path from root (e.g. `[]` for root, `['build']`, `['api', 'tokens']`). */
  commandPath: string[];
  /** The unrecognized token provided by the caller. */
  unknownSubcommand: string;
}

export interface UnknownSubcommandDetails {
  kind: 'unknown_subcommand';
  command: string;
  unknownSubcommand: string;
  didYouMean: string[];
  validSubcommands: string[];
}

export interface FormattedUnknownSubcommandError {
  message: string;
  hint: string;
  details: UnknownSubcommandDetails;
}

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) distance.
 * Treats single-character insertions, deletions, substitutions, and adjacent
 * transpositions (e.g. `auctoin` -> `auction`, `buidl` -> `build`) as cost 1.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const d: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let val = Math.min(
        d[i - 1][j] + 1,      // deletion
        d[i][j - 1] + 1,      // insertion
        d[i - 1][j - 1] + cost // substitution
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        val = Math.min(val, d[i - 2][j - 2] + 1); // adjacent transposition
      }
      d[i][j] = val;
    }
  }
  return d[m][n];
}

function isDeprecatedSubcommand(cmd: Command): boolean {
  return /^deprecated\b/i.test((cmd.description() || '').trim());
}

function isHiddenSubcommand(cmd: Command): boolean {
  return Boolean((cmd as any)._hidden);
}

/**
 * Return the canonical (visible, non-deprecated) subcommand names for `cmd`.
 * Falls back to all subcommands if every subcommand happens to be deprecated.
 */
export function listValidSubcommands(cmd: Command): string[] {
  const all = cmd.commands.filter((c) => !isHiddenSubcommand(c));
  const canonical = all.filter((c) => !isDeprecatedSubcommand(c));
  const source = canonical.length > 0 ? canonical : all;
  return source.map((c) => c.name());
}

/**
 * Compute up to `maxSuggestions` did-you-mean suggestions for `unknown` against
 * direct subcommands of `cmd` (and, when `cmd` is a two-level router like
 * `bb api`, grandchild subcommands such as `tokens get-collection`).
 */
export function suggestSubcommands(cmd: Command, unknown: string, maxSuggestions = 3): string[] {
  const needle = unknown.trim().toLowerCase();
  if (!needle) return [];

  const direct = listValidSubcommands(cmd);
  const scored: Array<{ label: string; score: number; priority: number }> = [];

  for (const name of direct) {
    const lower = name.toLowerCase();
    const dist = damerauLevenshtein(needle, lower);
    const maxAllowed = Math.max(2, Math.min(4, Math.floor(Math.max(needle.length, lower.length) * 0.45)));
    const isPrefix = lower.startsWith(needle) || (needle.length >= 3 && needle.startsWith(lower));
    if (dist <= maxAllowed || isPrefix) {
      scored.push({
        label: name,
        score: isPrefix ? Math.min(dist, 1) : dist,
        priority: 0
      });
    }
  }

  // Also check 1-level-deeper subcommands (e.g. `bb api get-collection` -> `tokens get-collection`),
  // preferring specific tag groups over the catch-all `all` group. Skip grandchild names that
  // already exist as direct subcommands (e.g. `pay-requests build` when `build` is direct) and
  // only add fuzzy grandchild matches when no close direct match (distance <= 1) was found.
  const directLowerSet = new Set(direct.map((n) => n.toLowerCase()));
  const hasCloseDirect = scored.some((s) => s.score <= 1);
  const seenGrandchild = new Set<string>();
  const childGroups = cmd.commands.filter((c) => !isHiddenSubcommand(c) && !isDeprecatedSubcommand(c) && c.commands.length > 0);
  const orderedGroups = [
    ...childGroups.filter((c) => c.name() !== 'all'),
    ...childGroups.filter((c) => c.name() === 'all')
  ];
  for (const group of orderedGroups) {
    for (const leaf of group.commands) {
      if (isHiddenSubcommand(leaf) || isDeprecatedSubcommand(leaf)) continue;
      const leafName = leaf.name();
      const lower = leafName.toLowerCase();
      if (directLowerSet.has(lower) || seenGrandchild.has(leafName)) continue;
      const dist = damerauLevenshtein(needle, lower);
      const maxAllowed = Math.min(3, Math.floor(Math.max(needle.length, lower.length) * 0.35));
      if (dist === 0 || (!hasCloseDirect && needle.length >= 4 && dist <= maxAllowed)) {
        seenGrandchild.add(leafName);
        scored.push({
          label: `${group.name()} ${leafName}`,
          score: dist,
          priority: dist === 0 ? 0 : 1
        });
      }
    }
  }

  scored.sort((a, b) => a.score - b.score || a.priority - b.priority || a.label.localeCompare(b.label));
  const unique: string[] = [];
  for (const item of scored) {
    if (!unique.includes(item.label)) unique.push(item.label);
    if (unique.length >= maxSuggestions) break;
  }
  return unique;
}

/**
 * Find an option matching `flagToken` on `cmd` (or on `root` for global flags).
 */
function findMatchingOption(cmd: Command, root: Command, flagToken: string): any | undefined {
  const candidates = cmd === root ? cmd.options : [...cmd.options, ...root.options];
  for (const opt of candidates as any[]) {
    if (opt.long === flagToken || opt.short === flagToken) return opt;
  }
  return undefined;
}

/**
 * Walk `root`'s command tree against `userArgs` (i.e. `process.argv.slice(2)`).
 * Returns an {@link UnknownSubcommandMatch} if a non-flag token is passed to a
 * subcommand-dispatcher command (a command with subcommands and no positional
 * arguments of its own) that does not match any registered subcommand or alias.
 *
 * Returns `null` for valid commands, leaf commands with positional arguments,
 * bare parent commands, or pure flag invocations (`--help`, `--version`,
 * `api --search <kw>`, `build --unknown-flag`, etc.).
 */
export function detectUnknownSubcommand(root: Command, userArgs: string[]): UnknownSubcommandMatch | null {
  let current: Command = root;
  const commandPath: string[] = [];

  for (let i = 0; i < userArgs.length; i++) {
    const token = userArgs[i];
    if (token === '--') break;

    if (token.startsWith('-')) {
      // Inline `--flag=value` consumes only this token.
      if (token.includes('=')) continue;
      // Built-in help/version flags take no value.
      if (token === '-h' || token === '--help' || token === '-V' || token === '--version' || token === '--help-json') {
        continue;
      }
      const opt = findMatchingOption(current, root, token);
      if (opt && (opt.required || opt.optional)) {
        const next = userArgs[i + 1];
        if (next !== undefined && (opt.required || !next.startsWith('-'))) {
          i++; // consume option value (e.g. `bb api --search account`)
        }
      } else if (!opt && RELOCATABLE_VALUE_FLAGS.has(token)) {
        const next = userArgs[i + 1];
        if (next !== undefined && next !== '--' && !next.startsWith('-')) {
          i++; // skip value of hoisted global flag (e.g. `bb --api-key secret vault --help`)
        }
      }
      continue;
    }

    // Non-flag token: stop if `current` is a leaf command (no subcommands).
    if (current.commands.length === 0) {
      return null;
    }

    // Match registered subcommand by name or alias.
    const matched = current.commands.find((c) => c.name() === token || c.aliases().includes(token));
    if (matched) {
      current = matched;
      commandPath.push(matched.name());
      continue;
    }

    // Allow Commander's built-in `help [subcommand]` form (e.g. `bb help build`),
    // while still validating the target subcommand (`bb help nope` -> unknown).
    if (token === 'help' && (current as any)._addImplicitHelpCommand !== false) {
      continue;
    }

    // If the command accepts positional arguments or excess arguments of its
    // own, this token is a positional argument rather than an unknown subcommand.
    const declaredArgs = Array.isArray((current as any)._args) ? (current as any)._args.length : 0;
    const allowsExcess = Boolean((current as any)._allowExcessArguments);
    if (declaredArgs > 0 || allowsExcess) {
      return null;
    }

    return {
      command: current,
      commandPath,
      unknownSubcommand: token
    };
  }

  return null;
}

const MAX_INLINE_SUBCOMMANDS = 25;

/**
 * Format an {@link UnknownSubcommandMatch} into a structured error message,
 * recovery hint, and `error.details` payload.
 */
export function formatUnknownSubcommandError(match: UnknownSubcommandMatch, binName = 'bb'): FormattedUnknownSubcommandError {
  const commandLabel = match.commandPath.length > 0 ? `${binName} ${match.commandPath.join(' ')}` : binName;
  const validSubcommands = listValidSubcommands(match.command);
  const didYouMean = suggestSubcommands(match.command, match.unknownSubcommand);

  const inlineList =
    validSubcommands.length <= MAX_INLINE_SUBCOMMANDS
      ? validSubcommands.join(', ')
      : `${validSubcommands.slice(0, MAX_INLINE_SUBCOMMANDS).join(', ')}, ... (${validSubcommands.length} total; run \`${commandLabel} --help\`)`;

  const suggestionSentence = didYouMean.length > 0 ? ` Did you mean: ${didYouMean.join(', ')}?` : '';
  const validSentence = validSubcommands.length > 0 ? ` Valid subcommands: ${inlineList}.` : '';
  const message = `Unknown subcommand '${match.unknownSubcommand}' for '${commandLabel}'.${suggestionSentence}${validSentence}`;

  const hint =
    didYouMean.length > 0
      ? `Did you mean \`${commandLabel} ${didYouMean[0]}\`? Run \`${commandLabel} --help\` to see all subcommands.`
      : `Run \`${commandLabel} --help\` to see all valid subcommands.`;

  return {
    message,
    hint,
    details: {
      kind: 'unknown_subcommand',
      command: commandLabel,
      unknownSubcommand: match.unknownSubcommand,
      didYouMean,
      validSubcommands
    }
  };
}
