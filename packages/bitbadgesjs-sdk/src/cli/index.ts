#!/usr/bin/env node
import { Command, Help } from 'commander';
import { HELP_GROUP_ORDER } from './utils/help-groups.js';
import { emitDeprecation } from './utils/deprecation.js';
import { getCliPackageVersion } from './utils/package-version.js';
import { resolveHelpJsonScope } from './utils/help-json-scope.js';
import { emitError, BBErrorCode } from './utils/envelope.js';
import { inspectLeadingArgv, normalizeCliArgv } from './utils/argv.js';
import { detectUnknownSubcommand, formatUnknownSubcommandError } from './utils/unknown-subcommand.js';
import { makeDeprecatedAlias } from './utils/deprecated-alias.js';
import { makeBuildAlias } from './utils/build-alias.js';
import { maybePrintFirstRunBanner } from './utils/first-run.js';
import { enableSuggestionsTreeWide } from './utils/suggestions.js';
import {
  createHelpGroups,
  DEPRECATED_ALIAS_TARGETS,
  STANDARD_BUILD_ALIASES,
  UNGROUPED_COMMANDS,
  type CommandManifestEntry
} from './command-manifest.js';

// Apply a custom Help subclass globally so every command + sub-subcommand
// inherits the "Required: / Options:" split, not just the root. Commander
// doesn't inherit `.configureHelp(...)` down the subcommand tree, so for
// deep commands like `bb intents create --help` we need to override at the
// `Help` class level. Defined here so the override is in scope before any
// subcommand is instantiated.
// ── Layout primitives ────────────────────────────────────────────────────────
const TERM_COL = 30;
const HELP_WIDTH = Math.max(80, process.stdout.columns ?? 100);

function wrapText(text: string, width: number, indent: string): string {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (!para) { out.push(indent); continue; }
    let line = '';
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (line && line.length + 1 + word.length > width) {
        out.push(indent + line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) out.push(indent + line);
  }
  return out.join('\n');
}

function renderRow(term: string, description: string, leftPad: number, termCol: number = TERM_COL): string {
  const left = ' '.repeat(leftPad);
  const descIndentLen = leftPad + termCol + 2;
  const descIndent = ' '.repeat(descIndentLen);
  const descWidth = Math.max(20, HELP_WIDTH - descIndentLen);
  const wrapped = description ? wrapText(description, descWidth, descIndent) : '';
  if (term.length <= termCol) {
    return wrapped ? `${left}${term.padEnd(termCol)}  ${wrapped.trimStart()}` : `${left}${term}`;
  }
  return wrapped ? `${left}${term}\n${wrapped}` : `${left}${term}`;
}

class GroupedHelp extends Help {
  formatHelp(cmd: Command, helper: Help): string {
    const sections: string[] = [];
    sections.push(`Usage: ${helper.commandUsage(cmd)}`);
    const desc = helper.commandDescription(cmd);
    if (desc) {
      sections.push('', wrapText(desc, HELP_WIDTH, ''));
    }

    const argList = helper.visibleArguments(cmd);
    if (argList.length > 0) {
      sections.push('', 'Arguments:');
      for (const arg of argList) {
        sections.push(renderRow(helper.argumentTerm(arg), helper.argumentDescription(arg), 2));
      }
    }

    const optList = helper.visibleOptions(cmd);
    const requiredOpts = optList.filter((o: any) => o.mandatory);
    const optionalOpts = optList.filter((o: any) => !o.mandatory);
    if (requiredOpts.length > 0) {
      sections.push('', 'Required:');
      for (const opt of requiredOpts) {
        sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
      }
    }
    if (optionalOpts.length > 0) {
      sections.push('', 'Options:');
      const ungrouped: any[] = [];
      const byGroup = new Map<string, any[]>();
      for (const opt of optionalOpts) {
        const g = (opt as any).helpGroupHeading;
        if (!g) { ungrouped.push(opt); continue; }
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g)!.push(opt);
      }
      for (const opt of ungrouped) {
        sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
      }
      const orderedGroups = [
        ...HELP_GROUP_ORDER,
        ...Array.from(byGroup.keys()).filter((g) => !(HELP_GROUP_ORDER as readonly string[]).includes(g))
      ];
      for (const group of orderedGroups) {
        const groupOpts = byGroup.get(group);
        if (!groupOpts || groupOpts.length === 0) continue;
        sections.push('', `  ${group}:`);
        for (const opt of groupOpts) {
          sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 4, TERM_COL - 2));
        }
      }
    }

    const subList = helper.visibleCommands(cmd);
    if (subList.length > 0) {
      sections.push('', 'Commands:');
      for (const sub of subList) {
        sections.push(renderRow(helper.subcommandTerm(sub), helper.subcommandDescription(sub), 2));
      }
    }

    return sections.join('\n') + '\n';
  }
}

// Replace Command.prototype.createHelp so every Command — including
// subcommands constructed inside lazy imports below — picks up GroupedHelp.
// Must run BEFORE any `new Command(...)` calls.
(Command.prototype as any).createHelp = function () {
  return Object.assign(new GroupedHelp(), this.configureHelp());
};

// First-run policies + tab-completion banner.
maybePrintFirstRunBanner(process.argv);

const cliVersion = getCliPackageVersion(process.argv[1]);
const program = new Command();

program
  .name('bitbadges-cli')
  .description('BitBadges CLI — flat verb-first surface for building, inspecting, and shipping token transactions. Output is JSON by default (no --json flag needed). On npm-only installs, run `bb ...` examples as `bitbadges-cli ...`.')
  .version(cliVersion);

program.addHelpText(
  'after',
  '\nChaosnet warning: BitBadges is running on Chaosnet, a beta testing\n' +
  'period for the protocol. The software is unaudited, transactions use\n' +
  'real tokens (any losses are permanent), and the network may have\n' +
  'downtime or unexpected behavior. Use at your own risk.\n' +
  '\nTerms, privacy, and acceptable-use policies: https://bitbadges.io/policies\n' +
  'By using `bitbadges-cli` you agree to the policies linked above.\n'
);

program.option('--help-json', 'Output all commands as structured JSON (for LLMs)');
program.option('-q, --quiet', 'Silence stderr commentary (auto-review banners, "Written to" notices, etc). Errors still emit. Equivalent to BB_QUIET=1.');

if (process.argv.includes('--quiet') || process.argv.includes('-q')) {
  process.env.BB_QUIET = '1';
}

// ── Lazy command manifest ────────────────────────────────────────────────────
const HELP_GROUPS = createHelpGroups(program);

const allManifestEntries: CommandManifestEntry[] = [
  ...HELP_GROUPS.flatMap((g) => g.commands),
  ...UNGROUPED_COMMANDS
];

const manifestByToken = new Map<string, CommandManifestEntry>();
for (const entry of allManifestEntries) {
  manifestByToken.set(entry.name, entry);
  for (const alias of entry.aliases ?? []) {
    manifestByToken.set(alias, entry);
  }
}

// Register lightweight stub commands so `bb --help` and unknown-command
// detection work with 0 command modules loaded.
for (const entry of allManifestEntries) {
  const stub = new Command(entry.name).description(entry.description);
  if (entry.aliases) {
    for (const alias of entry.aliases) stub.alias(alias);
  }
  program.addCommand(stub);
}

// ── v2 deprecated aliases ────────────────────────────────────────────────────
const portfolioAlias = makeDeprecatedAlias({
  oldName: 'portfolio',
  newPath: 'bb account',
  description: 'Deprecated — use `bb account` instead.',
  forward: (args) => ['account', ...args],
  target: program
});
const addressAlias = makeDeprecatedAlias({
  oldName: 'address',
  newPath: 'bb account',
  description: 'Deprecated — `convert` / `validate` are now `bb account convert` / `bb account validate`.',
  forward: (args) => ['account', ...args],
  target: program
});
const lookupAlias = makeDeprecatedAlias({
  oldName: 'lookup',
  newPath: 'bb account lookup',
  description: 'Deprecated — use `bb account lookup` instead.',
  forward: (args) => ['account', 'lookup', ...args],
  target: program
});
const aliasAlias = makeDeprecatedAlias({
  oldName: 'alias',
  newPath: 'bb account alias',
  description: 'Deprecated — use `bb account alias` instead.',
  forward: (args) => ['account', 'alias', ...args],
  target: program
});
const genListIdAlias = makeDeprecatedAlias({
  oldName: 'gen-list-id',
  newPath: 'bb account gen-list-id',
  description: 'Deprecated — use `bb account gen-list-id` instead.',
  forward: (args) => ['account', 'gen-list-id', ...args],
  target: program
});

program.addCommand(portfolioAlias);
program.addCommand(addressAlias);
program.addCommand(lookupAlias);
program.addCommand(aliasAlias);
program.addCommand(genListIdAlias);

const toolsAlias = makeDeprecatedAlias({
  oldName: 'tools',
  newPath: 'bb dev tools list',
  description: 'Deprecated — use `bb dev tools list` instead.',
  forward: (args) => ['dev', 'tools', 'list', ...args],
  target: program
});
const toolAlias = makeDeprecatedAlias({
  oldName: 'tool',
  newPath: 'bb dev tools call',
  description: 'Deprecated — use `bb dev tools call <name>` instead.',
  forward: (args) => ['dev', 'tools', 'call', ...args],
  target: program
});
const resourcesAlias = makeDeprecatedAlias({
  oldName: 'resources',
  newPath: 'bb dev resources',
  description: 'Deprecated — use `bb dev resources` instead.',
  forward: (args) => ['dev', 'resources', ...args],
  target: program
});
const docsAlias = makeDeprecatedAlias({
  oldName: 'docs',
  newPath: 'bb dev docs',
  description: 'Deprecated — use `bb dev docs` instead.',
  forward: (args) => ['dev', 'docs', ...args],
  target: program
});
const skillsAlias = makeDeprecatedAlias({
  oldName: 'skills',
  newPath: 'bb dev skills',
  description: 'Deprecated — use `bb dev skills` instead.',
  forward: (args) => ['dev', 'skills', ...args],
  target: program
});
const genPubKeyAlias = makeDeprecatedAlias({
  oldName: 'gen-pub-key',
  newPath: 'bb dev gen-pub-key',
  description: 'Deprecated — use `bb dev gen-pub-key` instead.',
  forward: (args) => ['dev', 'gen-pub-key', ...args],
  target: program
});

program.addCommand(toolsAlias);
program.addCommand(toolAlias);
program.addCommand(resourcesAlias);
program.addCommand(docsAlias);
program.addCommand(skillsAlias);
program.addCommand(genPubKeyAlias);

const configAlias = makeDeprecatedAlias({
  oldName: 'config',
  newPath: 'bb settings',
  description: 'Deprecated — use `bb settings` instead.',
  forward: (args) => ['settings', ...args],
  target: program
});
program.addCommand(configAlias);

const loadedCommands = new Map<string, Command>();

async function ensureCommandLoaded(nameOrAlias: string): Promise<Command | undefined> {
  const entry = manifestByToken.get(nameOrAlias);
  if (!entry) return undefined;
  const existing = loadedCommands.get(entry.name);
  if (existing) return existing;

  const realCmd = await entry.load();
  loadedCommands.set(entry.name, realCmd);

  // Attach lazy `build` (and `build-v2`) aliases on standard commands so
  // `bb vault --help` displays `build` and `bb vault build` loads `build.js`
  // only when invoked.
  const buildSubtype = STANDARD_BUILD_ALIASES[entry.name];
  if (buildSubtype && !realCmd.commands.some((c) => c.name() === 'build')) {
    realCmd.addCommand(
      makeBuildAlias(buildSubtype, async () => {
        const buildCmd = await ensureCommandLoaded('build');
        if (!buildCmd) throw new Error('Internal error: failed to load build command');
        return buildCmd;
      })
    );
  }
  if (entry.name === 'pay-requests' && !realCmd.commands.some((c) => c.name() === 'build-v2')) {
    realCmd.addCommand(
      makeBuildAlias('payment-request-v2', async () => {
        const buildCmd = await ensureCommandLoaded('build');
        if (!buildCmd) throw new Error('Internal error: failed to load build command');
        return buildCmd;
      }).name('build-v2')
    );
  }

  // Replace the lightweight stub in-place on `program` so command order is preserved.
  const cmds = (program as any).commands as Command[];
  const idx = cmds.findIndex((c) => c.name() === entry.name);
  if (idx >= 0) {
    (realCmd as any).parent = program;
    cmds[idx] = realCmd;
  } else {
    program.addCommand(realCmd);
  }

  enableSuggestionsTreeWide(realCmd);
  configureCommandErrors(realCmd);
  return realCmd;
}

async function ensureAllCommandsLoaded(): Promise<void> {
  await Promise.all(allManifestEntries.map((entry) => ensureCommandLoaded(entry.name)));
}

const cliAliasCommand = new Command('cli')
  .description('Deprecated alias: every command is now top-level. `bb cli <cmd>` → `bb <cmd>`.')
  .helpOption(false)
  .allowUnknownOption()
  .allowExcessArguments()
  .argument('[args...]', 'Forwarded to the corresponding top-level command')
  .action(async (args: string[]) => {
    if (!args || args.length === 0) {
      emitDeprecation('bb cli', 'bb <cmd>');
      program.outputHelp();
      return;
    }
    const leadingForwarded = inspectLeadingArgv(args);
    const deprecationTarget = leadingForwarded.positionalTokens[0];
    emitDeprecation(
      deprecationTarget ? `bb cli ${deprecationTarget}` : 'bb cli',
      deprecationTarget ? `bb ${deprecationTarget}` : 'bb <cmd>'
    );
    const condensed =
      leadingForwarded.condensed || inspectLeadingArgv(process.argv.slice(2)).condensed;
    if (leadingForwarded.error) {
      emitError(new Error(leadingForwarded.error.message), {
        code: BBErrorCode.INVALID_INPUT,
        hint: leadingForwarded.error.hint,
        condensed,
        exitCode: 1
      });
    }
    if (leadingForwarded.onlyGlobalFlags) {
      program.outputHelp();
      return;
    }
    if (leadingForwarded.positionalTokens.length === 0) {
      if (leadingForwarded.hasVersion) {
        process.stdout.write(`${cliVersion}\n`);
        return;
      }
      if (leadingForwarded.hasHelp) {
        program.outputHelp();
        return;
      }
    }
    await loadCommandsForArgv(args);
    const normalizedForwarded = normalizeCliArgv(program, args);
    if (normalizedForwarded.error) {
      emitError(new Error(normalizedForwarded.error.message), {
        code: BBErrorCode.INVALID_INPUT,
        hint: normalizedForwarded.error.hint,
        condensed,
        exitCode: 1
      });
    }
    const unknownForwarded = detectUnknownSubcommand(program, normalizedForwarded.args);
    if (unknownForwarded) {
      const formatted = formatUnknownSubcommandError(unknownForwarded);
      emitError(new Error(formatted.message), {
        code: BBErrorCode.INVALID_INPUT,
        meta: formatted.details as unknown as Record<string, unknown>,
        hint: formatted.hint,
        condensed,
        exitCode: 1
      });
    }
    await program.parseAsync(normalizedForwarded.args, { from: 'user' });
  });
program.addCommand(cliAliasCommand);

enableSuggestionsTreeWide(program);

// ── Grouped --help override ──────────────────────────────────────────────────
program.configureHelp({
  formatHelp: (cmd, helper) => {
    const isRoot = cmd === program;
    if (!isRoot) {
      return defaultFormatHelp(cmd, helper);
    }

    const sections: string[] = [];
    sections.push(`Usage: ${helper.commandUsage(cmd)}`);
    const desc = helper.commandDescription(cmd);
    if (desc) sections.push('', wrapText(desc, HELP_WIDTH, ''));

    const optList = helper.visibleOptions(cmd);
    if (optList.length > 0) {
      sections.push('', 'Options:');
      for (const opt of optList) {
        sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
      }
    }

    const visibleByName = new Map<string, Command>();
    for (const c of helper.visibleCommands(cmd)) visibleByName.set(c.name(), c);

    sections.push('', 'Commands:');
    for (const group of HELP_GROUPS) {
      const groupVisible = group.commands.filter((entry) => visibleByName.has(entry.name));
      if (groupVisible.length === 0) continue;
      sections.push('', `  ${group.title}:`);
      for (const entry of groupVisible) {
        sections.push(renderRow(entry.term, entry.description, 4, TERM_COL - 2));
      }
    }

    return sections.join('\n') + '\n';
  }
});

function defaultFormatHelp(cmd: Command, helper: any): string {
  const sections: string[] = [];
  sections.push(`Usage: ${helper.commandUsage(cmd)}`);
  const desc = helper.commandDescription(cmd);
  if (desc) sections.push('', wrapText(desc, HELP_WIDTH, ''));

  const argList = helper.visibleArguments(cmd);
  if (argList.length > 0) {
    sections.push('', 'Arguments:');
    for (const arg of argList) {
      sections.push(renderRow(helper.argumentTerm(arg), helper.argumentDescription(arg), 2));
    }
  }

  const optList = helper.visibleOptions(cmd);
  const requiredOpts = optList.filter((o: any) => o.mandatory);
  const optionalOpts = optList.filter((o: any) => !o.mandatory);

  if (requiredOpts.length > 0) {
    sections.push('', 'Required:');
    for (const opt of requiredOpts) {
      sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
    }
  }
  if (optionalOpts.length > 0) {
    sections.push('', 'Options:');
    for (const opt of optionalOpts) {
      sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
    }
  }

  const subList = helper.visibleCommands(cmd);
  if (subList.length > 0) {
    sections.push('', 'Commands:');
    for (const sub of subList) {
      sections.push(renderRow(helper.subcommandTerm(sub), helper.subcommandDescription(sub), 2));
    }
  }

  return sections.join('\n') + '\n';
}

function extractCommandTree(cmd: Command): any {
  const args = (cmd as any)._args?.map((a: any) => ({
    name: a.name(),
    required: a.required,
    description: a.description
  })) || [];

  const options = cmd.options.map((o: any) => ({
    flags: o.flags,
    description: o.description,
    defaultValue: o.defaultValue
  }));

  const subcommands = cmd.commands.map((sub: Command) => extractCommandTree(sub));

  return {
    name: cmd.name(),
    description: cmd.description(),
    ...(args.length > 0 ? { arguments: args } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(subcommands.length > 0 ? { subcommands } : {})
  };
}

function reportFatal(err: unknown): void {
  if (process.env.BB_DEBUG === '1' && err instanceof Error && err.stack) {
    process.stderr.write(err.stack + '\n');
  }
  emitError(err, { condensed: inspectLeadingArgv(process.argv.slice(2)).condensed });
}
process.on('uncaughtException', reportFatal);
process.on('unhandledRejection', reportFatal);

function configureCommandErrors(command: Command): void {
  command.configureOutput({ writeErr: () => {} });
  command.exitOverride((err) => {
    if (err.exitCode === 0) process.exit(0);
    emitError(err, {
      code: 'invalid_input',
      condensed: inspectLeadingArgv(process.argv.slice(2)).condensed
    });
  });
  for (const child of command.commands) configureCommandErrors(child);
}
configureCommandErrors(program);

function findFirstPositionalTokens(userArgs: string[]): string[] {
  return inspectLeadingArgv(userArgs).positionalTokens;
}

async function loadCommandsForArgv(userArgs: string[]): Promise<void> {
  const [first, second] = findFirstPositionalTokens(userArgs);
  if (!first) return;

  if (first === 'help') {
    if (second) {
      const target = DEPRECATED_ALIAS_TARGETS[second] ?? second;
      await ensureCommandLoaded(target);
    }
    return;
  }

  if (first === 'cli') {
    if (second) {
      const target = DEPRECATED_ALIAS_TARGETS[second] ?? second;
      if (target === 'completion') {
        await ensureAllCommandsLoaded();
      } else {
        await ensureCommandLoaded(target);
      }
    }
    return;
  }

  if (first === 'completion') {
    await ensureAllCommandsLoaded();
    return;
  }

  const aliasedTarget = DEPRECATED_ALIAS_TARGETS[first];
  if (aliasedTarget) {
    await ensureCommandLoaded(aliasedTarget);
    return;
  }

  await ensureCommandLoaded(first);
}

async function main(): Promise<void> {
  const userArgs = process.argv.slice(2);
  const leading = inspectLeadingArgv(userArgs);

  // --help-json: scoped (`bb vault --help-json`) loads ONLY the target command;
  // any fallback to root serialization (bare `--help-json`, leading flags such
  // as `bb -q vault --help-json` / `bb --help-json vault`, or unknown leading
  // tokens such as `bb nonexistent --help-json`) loads every command first so
  // unloaded stubs are never emitted.
  if (userArgs.includes('--help-json')) {
    if (leading.positionalTokens.length > 0) {
      await loadCommandsForArgv(userArgs);
    }
    const scope = resolveHelpJsonScope(program, userArgs);
    const target = scope[scope.length - 1];
    if (!target) {
      await ensureAllCommandsLoaded();
    }
    const tree = target
      ? { path: scope.map((c) => c.name()).join(' '), commands: [extractCommandTree(target)] }
      : { commands: program.commands.map((cmd) => extractCommandTree(cmd)) };
    const pretty = !!process.stdout.isTTY;
    const json = JSON.stringify(tree, null, pretty ? 2 : 0) + '\n';
    if (!process.stdout.write(json)) {
      await new Promise<void>((resolve) => process.stdout.once('drain', () => resolve()));
    }
    process.exit(0);
  }

  // Missing/invalid argument on a leading value-taking global flag (e.g.
  // `bb --network`, `bb --network --testnet doctor`, `bb --network doctor`).
  if (leading.error) {
    emitError(new Error(leading.error.message), {
      code: BBErrorCode.INVALID_INPUT,
      hint: leading.error.hint,
      condensed: leading.condensed,
      exitCode: 1
    });
  }

  // Fast path: no args or only global flags (`-q`, `--testnet`, `--network testnet`, ...)
  // → show grouped help without loading any of the 45+ command modules.
  if (userArgs.length === 0 || leading.onlyGlobalFlags) {
    program.outputHelp();
    process.exit(0);
  }

  // Fast path: root `--help` / `-h` / `--version` / `-V` with no positional command
  // (including when preceded by global flags such as `bb --testnet --help`).
  if (leading.positionalTokens.length === 0) {
    if (leading.hasVersion) {
      process.stdout.write(`${cliVersion}\n`);
      process.exit(0);
    }
    if (leading.hasHelp) {
      program.outputHelp();
      process.exit(0);
    }
  }

  // Normal single-command dispatch: dynamically load ONLY the invoked command.
  await loadCommandsForArgv(userArgs);

  // Relocate any shared global flags placed before or between subcommands so
  // `bb --testnet api tokens get-collection 7` and `bb --network testnet doctor`
  // parse identically to placing those flags after the leaf subcommand.
  const normalized = normalizeCliArgv(program, userArgs);
  if (normalized.error) {
    emitError(new Error(normalized.error.message), {
      code: BBErrorCode.INVALID_INPUT,
      hint: normalized.error.hint,
      condensed: leading.condensed,
      exitCode: 1
    });
  }

  const unknown = detectUnknownSubcommand(program, normalized.args);
  if (unknown) {
    const formatted = formatUnknownSubcommandError(unknown);
    emitError(new Error(formatted.message), {
      code: BBErrorCode.INVALID_INPUT,
      meta: formatted.details as unknown as Record<string, unknown>,
      hint: formatted.hint,
      condensed: leading.condensed,
      exitCode: 1
    });
  }

  await program.parseAsync(normalized.args, { from: 'user' });
}

main().catch(reportFatal);
