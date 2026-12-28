/**
 * Tests for unknown-subcommand detection, Levenshtein did-you-mean suggestions,
 * and CLI behavior across `bb`, `bb build`, and `bb api` (with and without `--help`).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Command } from 'commander';
import {
  damerauLevenshtein,
  detectUnknownSubcommand,
  formatUnknownSubcommandError,
  suggestSubcommands
} from './unknown-subcommand.js';

describe('damerauLevenshtein & suggestSubcommands', () => {
  it('scores adjacent transpositions as distance 1', () => {
    expect(damerauLevenshtein('auctoin', 'auction')).toBe(1);
    expect(damerauLevenshtein('buidl', 'build')).toBe(1);
    expect(damerauLevenshtein('tokenz', 'tokens')).toBe(1);
    expect(damerauLevenshtein('auction', 'auction')).toBe(0);
  });

  it('detects unknown subcommands on parent dispatchers while respecting value-taking options', () => {
    const root = new Command('bb');
    root.option('-q, --quiet');
    const build = root.command('build');
    build.command('auction');
    build.command('bounty');
    const api = root.command('api').option('--search <kw>');
    const tokens = api.command('tokens');
    tokens.command('get-collection').argument('[collectionId]');

    // Valid invocations return null
    expect(detectUnknownSubcommand(root, ['--help'])).toBeNull();
    expect(detectUnknownSubcommand(root, ['build', '--help'])).toBeNull();
    expect(detectUnknownSubcommand(root, ['build', 'auction', '--help'])).toBeNull();
    expect(detectUnknownSubcommand(root, ['api', '--search', 'account'])).toBeNull();
    expect(detectUnknownSubcommand(root, ['api', 'tokens', 'get-collection', '42'])).toBeNull();
    expect(detectUnknownSubcommand(root, ['help', 'build'])).toBeNull();

    // Unknown subcommands with and without --help are detected
    const m1 = detectUnknownSubcommand(root, ['buidl', '--help']);
    expect(m1?.commandPath).toEqual([]);
    expect(m1?.unknownSubcommand).toBe('buidl');

    const m2 = detectUnknownSubcommand(root, ['build', 'auctoin', '--help']);
    expect(m2?.commandPath).toEqual(['build']);
    expect(m2?.unknownSubcommand).toBe('auctoin');

    const m3 = detectUnknownSubcommand(root, ['api', 'tokenz']);
    expect(m3?.commandPath).toEqual(['api']);
    expect(m3?.unknownSubcommand).toBe('tokenz');

    const m4 = detectUnknownSubcommand(root, ['api', 'get-collection']);
    expect(m4?.commandPath).toEqual(['api']);
    expect(m4?.unknownSubcommand).toBe('get-collection');
    expect(suggestSubcommands(api, 'get-collection')).toEqual(['tokens get-collection']);

    const m5 = detectUnknownSubcommand(root, ['help', 'nonexistent']);
    expect(m5?.commandPath).toEqual([]);
    expect(m5?.unknownSubcommand).toBe('nonexistent');

    const formatted = formatUnknownSubcommandError(m2!);
    expect(formatted.details.didYouMean).toContain('auction');
    expect(formatted.details.validSubcommands).toEqual(['auction', 'bounty']);
    expect(formatted.message).toContain("Unknown subcommand 'auctoin' for 'bb build'");
    expect(formatted.message).toContain('Did you mean: auction?');
    expect(formatted.hint).toContain('bb build auction');
  });
});

describe('CLI unknown-subcommand errors (bb, bb build, bb api)', () => {
  const cliTs = path.resolve(__dirname, '../index.ts');

  function runCli(args: string[]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-unknown-sub-'));
    try {
      return spawnSync('bun', [cliTs, ...args], {
        encoding: 'utf-8',
        timeout: 15_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          BITBADGES_CONFIG_DIR: home,
          BB_QUIET: '1'
        }
      });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  it.each([
    {
      label: 'bb buidl',
      args: ['buidl'],
      expectedCommand: 'bb',
      expectedSuggestion: 'build',
      expectedValidSample: 'build'
    },
    {
      label: 'bb buidl --help (must exit non-zero, not 0)',
      args: ['buidl', '--help'],
      expectedCommand: 'bb',
      expectedSuggestion: 'build',
      expectedValidSample: 'api'
    },
    {
      label: 'bb build auctoin',
      args: ['build', 'auctoin'],
      expectedCommand: 'bb build',
      expectedSuggestion: 'auction',
      expectedValidSample: 'bounty'
    },
    {
      label: 'bb build auctoin --help',
      args: ['build', 'auctoin', '--help'],
      expectedCommand: 'bb build',
      expectedSuggestion: 'auction',
      expectedValidSample: 'vault'
    },
    {
      label: 'bb build auctoin --json-only',
      args: ['build', 'auctoin', '--json-only'],
      expectedCommand: 'bb build',
      expectedSuggestion: 'auction',
      expectedValidSample: 'auction'
    },
    {
      label: 'bb api tokenz',
      args: ['api', 'tokenz'],
      expectedCommand: 'bb api',
      expectedSuggestion: 'tokens',
      expectedValidSample: 'accounts'
    },
    {
      label: 'bb api tokenz --help',
      args: ['api', 'tokenz', '--help'],
      expectedCommand: 'bb api',
      expectedSuggestion: 'tokens',
      expectedValidSample: 'all'
    },
    {
      label: 'bb api get-collection (suggests nested route path)',
      args: ['api', 'get-collection'],
      expectedCommand: 'bb api',
      expectedSuggestion: 'tokens get-collection',
      expectedValidSample: 'tokens'
    },
    {
      label: 'bb api tokens get-collectoin --help',
      args: ['api', 'tokens', 'get-collectoin', '--help'],
      expectedCommand: 'bb api tokens',
      expectedSuggestion: 'get-collection',
      expectedValidSample: 'get-collection'
    }
  ])('$label returns non-zero structured JSON error with did-you-mean + valid subcommands', ({
    args,
    expectedCommand,
    expectedSuggestion,
    expectedValidSample
  }) => {
    const res = runCli(args);
    expect(res.status).toBe(1);
    expect(res.stderr).toBe('');
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.code).toBe('invalid_input');
    expect(env.error.details.kind).toBe('unknown_subcommand');
    expect(env.error.details.command).toBe(expectedCommand);
    expect(env.error.details.didYouMean).toContain(expectedSuggestion);
    expect(env.error.details.validSubcommands).toContain(expectedValidSample);
    expect(env.error.message).toContain('Did you mean:');
    expect(env.error.message).toContain('Valid subcommands:');
    expect(env.hint).toContain(expectedSuggestion);
  });

  it('completely unrecognized subcommand omits bogus did-you-mean but still lists valid subcommands', () => {
    const res = runCli(['build', 'xyzzy-totally-unknown', '--help']);
    expect(res.status).toBe(1);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.code).toBe('invalid_input');
    expect(env.error.details.didYouMean).toEqual([]);
    expect(env.error.details.validSubcommands).toEqual(expect.arrayContaining(['auction', 'bounty', 'vault']));
  });

  it('valid --help commands still exit 0 with help text', () => {
    for (const args of [
      ['--help'],
      ['build', '--help'],
      ['build', 'auction', '--help'],
      ['api', '--help'],
      ['api', 'tokens', '--help']
    ]) {
      const res = runCli(args);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Usage:');
    }
  });
});
