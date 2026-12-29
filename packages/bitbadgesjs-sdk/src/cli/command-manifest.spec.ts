import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Command, Help } from 'commander';
import { createHelpGroups, UNGROUPED_COMMANDS } from './command-manifest.js';

describe('CLI command manifest parity', () => {
  it('every HELP_GROUPS and UNGROUPED_COMMANDS entry matches its real loaded Command', async () => {
    const root = new Command('bitbadges-cli');
    const groups = createHelpGroups(root);
    const helper = new Help();
    const entries = [...groups.flatMap((g) => g.commands), ...UNGROUPED_COMMANDS];

    expect(entries.length).toBeGreaterThan(35);

    for (const entry of entries) {
      const cmd = await entry.load();
      expect(cmd.name()).toBe(entry.name);
      expect(cmd.aliases()).toEqual(entry.aliases ?? []);
      expect(helper.subcommandTerm(cmd)).toBe(entry.term);
      expect(helper.subcommandDescription(cmd)).toBe(entry.description);
    }
  });
});

describe('CLI --help-json lazy loading regressions', () => {
  const cliTs = path.resolve(__dirname, 'index.ts');

  function runHelpJson(args: string[]) {
    const res = spawnSync('bun', [cliTs, ...args], {
      encoding: 'utf8',
      env: { ...process.env, BB_QUIET: '1' },
      maxBuffer: 8 * 1024 * 1024,
      timeout: 30_000
    });
    expect(res.error).toBeUndefined();
    expect(res.status).toBe(0);
    return JSON.parse(res.stdout) as { path?: string; commands: any[] };
  }

  it('loads the full command tree when leading flags precede the command (`bb -q vault --help-json`)', () => {
    const tree = runHelpJson(['-q', 'vault', '--help-json']);
    expect(tree.path).toBeUndefined();
    const build = tree.commands.find((c) => c.name === 'build');
    const vault = tree.commands.find((c) => c.name === 'vault');
    const api = tree.commands.find((c) => c.name === 'api');
    expect(build?.subcommands?.length).toBeGreaterThan(10);
    expect(vault?.subcommands?.length).toBeGreaterThanOrEqual(4);
    expect(api?.subcommands?.length).toBeGreaterThan(0);
  });

  it('loads the full command tree when `--help-json` precedes the command (`bb --help-json vault`)', () => {
    const tree = runHelpJson(['--help-json', 'vault']);
    expect(tree.path).toBeUndefined();
    const build = tree.commands.find((c) => c.name === 'build');
    const vault = tree.commands.find((c) => c.name === 'vault');
    expect(build?.subcommands?.length).toBeGreaterThan(10);
    expect(vault?.subcommands?.length).toBeGreaterThanOrEqual(4);
  });

  it('loads the full command tree when an unknown token precedes `--help-json`', () => {
    const tree = runHelpJson(['nonexistent-cmd-xyz', '--help-json']);
    expect(tree.path).toBeUndefined();
    const build = tree.commands.find((c) => c.name === 'build');
    expect(build?.subcommands?.length).toBeGreaterThan(10);
  });

  it('keeps scoped `bb vault --help-json` returning only vault with real subcommands', () => {
    const tree = runHelpJson(['vault', '--help-json']);
    expect(tree.path).toBe('vault');
    expect(tree.commands).toHaveLength(1);
    expect(tree.commands[0].name).toBe('vault');
    expect(tree.commands[0].subcommands.length).toBeGreaterThanOrEqual(4);
  });
});
