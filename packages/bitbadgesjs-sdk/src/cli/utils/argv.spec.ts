/**
 * Unit + end-to-end CLI tests for global flag normalization (`inspectLeadingArgv`
 * and `normalizeCliArgv`) ensuring shared network/auth/output flags work in any
 * position: before the top-level command, between subcommands, or after the leaf.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Command } from 'commander';
import { inspectLeadingArgv, normalizeCliArgv } from './argv.js';

function makeTestTree(): Command {
  const root = new Command('bb');
  root.option('-q, --quiet');

  const doctor = root.command('doctor');
  doctor
    .option('--network <name>')
    .option('--mainnet')
    .option('--testnet')
    .option('--local')
    .option('--url <url>')
    .option('--api-key <key>')
    .option('--condensed')
    .option('--output-file <path>');

  const api = root.command('api').option('--search <kw>');
  const tokens = api.command('tokens');
  tokens
    .command('get-collection')
    .argument('[collectionId]')
    .option('--network <name>')
    .option('--mainnet')
    .option('--testnet')
    .option('--local')
    .option('--url <url>')
    .option('--api-key <key>')
    .option('--condensed')
    .option('--output-file <path>')
    .option('--dry-run');

  const settings = root.command('settings');
  settings.command('show').option('--condensed').option('--output-file <path>');
  settings
    .command('set')
    .argument('<key>')
    .argument('<value>')
    .option('--condensed')
    .option('--output-file <path>');

  const auth = root.command('auth');
  auth
    .command('status')
    .option('--network <name>')
    .option('--mainnet')
    .option('--testnet')
    .option('--local')
    .option('--url <url>')
    .option('--api-key <key>');

  const burner = root.command('burner');
  burner.command('list').option('--network <name>');

  return root;
}

describe('inspectLeadingArgv', () => {
  it('skips leading boolean and value-taking global flags to find the true command tokens', () => {
    const r1 = inspectLeadingArgv(['--testnet', 'doctor']);
    expect(r1).toMatchObject({ positionalTokens: ['doctor'], onlyGlobalFlags: false });
    expect(r1.error).toBeUndefined();

    const r2 = inspectLeadingArgv([
      '--network',
      'testnet',
      'api',
      'tokens',
      'get-collection',
      '7',
    ]);
    expect(r2).toMatchObject({ positionalTokens: ['api', 'tokens'], onlyGlobalFlags: false });
    expect(r2.error).toBeUndefined();

    const r3 = inspectLeadingArgv([
      '--url',
      'https://custom.example.com',
      '--api-key=abc=def==',
      '--condensed',
      'api',
      'tokens',
      'get-collection',
      '7',
    ]);
    expect(r3).toMatchObject({
      positionalTokens: ['api', 'tokens'],
      onlyGlobalFlags: false,
      condensed: true,
    });
    expect(r3.error).toBeUndefined();

    const r4 = inspectLeadingArgv(['cli', '--testnet', 'doctor']);
    expect(r4).toMatchObject({ positionalTokens: ['cli', 'doctor'], onlyGlobalFlags: false });
    expect(r4.error).toBeUndefined();
  });

  it('recognizes flag-only invocations without a subcommand', () => {
    for (const args of [
      [],
      ['-q'],
      ['--quiet'],
      ['--testnet'],
      ['--mainnet'],
      ['--local'],
      ['--condensed'],
      ['--network', 'testnet'],
      ['--network=local'],
      ['--url', 'https://api-testnet.bitbadges.io'],
      ['-q', '--testnet', '--condensed'],
    ]) {
      const res = inspectLeadingArgv(args);
      expect(res).toMatchObject({
        positionalTokens: [],
        onlyGlobalFlags: true,
      });
      expect(res.error).toBeUndefined();
    }
  });

  it('detects help and version flags even when preceded by global flags', () => {
    const r1 = inspectLeadingArgv(['--testnet', '--help']);
    expect(r1).toMatchObject({ positionalTokens: [], hasHelp: true, onlyGlobalFlags: false });
    expect(r1.error).toBeUndefined();

    const r2 = inspectLeadingArgv(['--network', 'testnet', '-h']);
    expect(r2).toMatchObject({ positionalTokens: [], hasHelp: true, onlyGlobalFlags: false });
    expect(r2.error).toBeUndefined();

    const r3 = inspectLeadingArgv(['--testnet', '--version']);
    expect(r3).toMatchObject({ positionalTokens: [], hasVersion: true, onlyGlobalFlags: false });
    expect(r3.error).toBeUndefined();
  });

  it('rejects missing values on leading value-taking global flags without eating the next flag or --', () => {
    for (const [args, expectedFlag] of [
      [['--network'], '--network'],
      [['--network='], '--network'],
      [['--network', '--testnet', 'doctor'], '--network'],
      [['--network', '--', 'doctor'], '--network'],
      [['--url'], '--url'],
      [['--url='], '--url'],
      [['--url', '--condensed', 'doctor'], '--url'],
      [['--api-key'], '--api-key'],
      [['--api-key='], '--api-key'],
      [['--output-file'], '--output-file'],
      [['--output-file='], '--output-file'],
    ] as Array<[string[], string]>) {
      const res = inspectLeadingArgv(args);
      expect(res.error).toBeDefined();
      expect(res.error?.flag).toBe(expectedFlag);
      expect(res.error?.message).toContain('argument missing');
    }
  });

  it('rejects invalid standalone --network value (e.g. `bb --network doctor`) instead of treating as onlyGlobalFlags', () => {
    const res = inspectLeadingArgv(['--network', 'doctor']);
    expect(res.onlyGlobalFlags).toBe(false);
    expect(res.error).toBeDefined();
    expect(res.error?.flag).toBe('--network');
    expect(res.error?.message).toContain("invalid value 'doctor'");
  });

  it('stops scanning at -- and never marks unknown leading flags as onlyGlobalFlags', () => {
    const r1 = inspectLeadingArgv(['--not-a-real-flag']);
    expect(r1).toMatchObject({ positionalTokens: [], onlyGlobalFlags: false });
    expect(r1.error).toBeUndefined();

    const r2 = inspectLeadingArgv(['--', '--testnet', '--condensed']);
    expect(r2).toMatchObject({ positionalTokens: [], onlyGlobalFlags: false, condensed: false });
    expect(r2.error).toBeUndefined();
  });
});

describe('normalizeCliArgv', () => {
  const root = makeTestTree();

  it('relocates leading boolean and value-taking flags after the leaf command', () => {
    expect(normalizeCliArgv(root, ['--testnet', 'doctor'])).toEqual({
      args: ['doctor', '--testnet'],
    });
    expect(
      normalizeCliArgv(root, ['--testnet', 'api', 'tokens', 'get-collection', '7'])
    ).toEqual({
      args: ['api', 'tokens', 'get-collection', '--testnet', '7'],
    });
    expect(
      normalizeCliArgv(root, ['--network', 'testnet', 'api', 'tokens', 'get-collection', '7'])
    ).toEqual({
      args: ['api', 'tokens', 'get-collection', '--network', 'testnet', '7'],
    });
    expect(
      normalizeCliArgv(root, ['--network=testnet', 'api', 'tokens', 'get-collection', '7'])
    ).toEqual({
      args: ['api', 'tokens', 'get-collection', '--network=testnet', '7'],
    });
    expect(
      normalizeCliArgv(root, [
        '--url',
        'https://example.com',
        '--api-key=sec=ret==',
        '--condensed',
        '--output-file',
        '/tmp/out.json',
        'doctor',
      ])
    ).toEqual({
      args: [
        'doctor',
        '--url',
        'https://example.com',
        '--api-key=sec=ret==',
        '--condensed',
        '--output-file',
        '/tmp/out.json',
      ],
    });
  });

  it('relocates flags placed between parent and leaf subcommands', () => {
    expect(
      normalizeCliArgv(root, ['api', '--testnet', 'tokens', 'get-collection', '7'])
    ).toEqual({
      args: ['api', 'tokens', 'get-collection', '--testnet', '7'],
    });
    expect(
      normalizeCliArgv(root, [
        '--api-key',
        'k1',
        'api',
        '--network=testnet',
        'tokens',
        '--condensed',
        'get-collection',
        '7',
        '--dry-run',
      ])
    ).toEqual({
      args: [
        'api',
        'tokens',
        'get-collection',
        '--api-key',
        'k1',
        '--network=testnet',
        '--condensed',
        '7',
        '--dry-run',
      ],
    });
  });

  it('leaves after-leaf flags and positional arguments completely untouched', () => {
    expect(normalizeCliArgv(root, ['doctor', '--testnet'])).toEqual({
      args: ['doctor', '--testnet'],
    });
    expect(
      normalizeCliArgv(root, ['api', 'tokens', 'get-collection', '7', '--testnet'])
    ).toEqual({
      args: ['api', 'tokens', 'get-collection', '7', '--testnet'],
    });
    expect(
      normalizeCliArgv(root, ['settings', 'set', 'url', 'https://example.com'])
    ).toEqual({
      args: ['settings', 'set', 'url', 'https://example.com'],
    });
  });

  it('preserves left-to-right precedence so trailing leaf flags override earlier leading flags', () => {
    expect(
      normalizeCliArgv(root, ['--network', 'mainnet', 'doctor', '--network', 'testnet'])
    ).toEqual({
      args: ['doctor', '--network', 'mainnet', '--network', 'testnet'],
    });
  });

  it('never touches tokens at or after POSIX -- terminator', () => {
    expect(normalizeCliArgv(root, ['doctor', '--', '--testnet'])).toEqual({
      args: ['doctor', '--', '--testnet'],
    });
    expect(
      normalizeCliArgv(root, ['--testnet', 'doctor', '--', '--network', 'foo'])
    ).toEqual({
      args: ['doctor', '--testnet', '--', '--network', 'foo'],
    });
    expect(
      normalizeCliArgv(root, ['--', '--testnet', 'api', 'tokens', 'get-collection', '7'])
    ).toEqual({
      args: ['--', '--testnet', 'api', 'tokens', 'get-collection', '7'],
    });
    expect(
      normalizeCliArgv(root, ['--network', 'testnet', 'api', 'tokens', 'get-collection', '--', '7'])
    ).toEqual({
      args: ['api', 'tokens', 'get-collection', '--network', 'testnet', '--', '7'],
    });
  });

  it('keeps unknown flags in place and preserves parent command options with values', () => {
    expect(normalizeCliArgv(root, ['--not-a-real-flag', 'doctor'])).toEqual({
      args: ['--not-a-real-flag', 'doctor'],
    });
    expect(normalizeCliArgv(root, ['api', '--search', 'collection'])).toEqual({
      args: ['api', '--search', 'collection'],
    });
    expect(normalizeCliArgv(root, ['api', '--search', '--testnet'])).toEqual({
      args: ['api', '--search', '--testnet'],
    });
  });

  it('places hoisted flags after an unknown subcommand token so unknown-subcommand detection reports the typo', () => {
    expect(normalizeCliArgv(root, ['--network', 'testnet', 'buidl'])).toEqual({
      args: ['buidl', '--network', 'testnet'],
    });
    expect(normalizeCliArgv(root, ['--network', 'testnet', 'api', 'tokenz'])).toEqual({
      args: ['api', 'tokenz', '--network', 'testnet'],
    });
  });

  it('reports missing value errors for value-taking flags placed between subcommands', () => {
    const res = normalizeCliArgv(root, ['api', '--network', '--testnet', 'tokens', 'get-collection', '7']);
    expect(res.error).toBeDefined();
    expect(res.error?.flag).toBe('--network');
    expect(res.error?.message).toContain('argument missing');
  });
});

describe('CLI global flag positioning end-to-end', () => {
  const cliTs = path.resolve(__dirname, '../index.ts');

  function runCli(args: string[], extraEnv: Record<string, string> = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-argv-e2e-'));
    try {
      return spawnSync('bun', [cliTs, ...args], {
        encoding: 'utf-8',
        timeout: 20_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          BITBADGES_CONFIG_DIR: home,
          BB_QUIET: '1',
          ...extraEnv,
        },
      });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  it('accepts --testnet, --network testnet, --network=testnet, --local, --mainnet, --url, --api-key, --condensed before `api tokens get-collection 7`', () => {
    const cases: Array<{
      args: string[];
      expectedUrl: string;
      expectedKey?: string;
      condensed?: boolean;
    }> = [
      {
        args: ['--testnet', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
      },
      {
        args: ['--network', 'testnet', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
      },
      {
        args: ['--network=testnet', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
      },
      {
        args: ['--local', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'http://localhost:3001/api/v0/collection/7',
      },
      {
        args: ['--mainnet', '--api-key', 'mainkey123', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api.bitbadges.io/api/v0/collection/7',
        expectedKey: 'main****',
      },
      {
        args: ['--url', 'https://custom.indexer.test', '--api-key', 'custkey123', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://custom.indexer.test/api/v0/collection/7',
        expectedKey: 'cust****',
      },
      {
        args: ['--url=https://custom.indexer.test/api/v0', '--api-key=custkey123', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://custom.indexer.test/api/v0/collection/7',
        expectedKey: 'cust****',
      },
      {
        args: ['--api-key', 'secret1234', '--testnet', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
        expectedKey: 'secr****',
      },
      {
        args: ['--api-key=secret=1234', '--condensed', '--testnet', 'api', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
        expectedKey: 'secr****',
        condensed: true,
      },
      // Flags placed between parent & leaf subcommands
      {
        args: ['api', '--testnet', 'tokens', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
      },
      {
        args: ['api', '--network', 'testnet', 'tokens', '--condensed', 'get-collection', '7', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
        condensed: true,
      },
      // Existing after-leaf placement continues working identically
      {
        args: ['api', 'tokens', 'get-collection', '7', '--testnet', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
      },
      // Trailing leaf flag still overrides earlier leading flag
      {
        args: ['--network', 'mainnet', 'api', 'tokens', 'get-collection', '7', '--network', 'testnet', '--dry-run'],
        expectedUrl: 'https://api-testnet.bitbadges.io/api/v0/collection/7',
      },
    ];

    for (const tc of cases) {
      const res = runCli(tc.args);
      expect(res.status).toBe(0);
      if (tc.condensed) {
        expect(res.stdout.trim().split('\n')).toHaveLength(1);
      }
      const env = JSON.parse(res.stdout);
      expect(env.ok).toBe(true);
      expect(env.data.url).toBe(tc.expectedUrl);
      if (tc.expectedKey) {
        expect(env.data.headers['x-api-key']).toBe(tc.expectedKey);
      }
    }
  });

  it('works identically for `bb --testnet doctor` and `bb doctor --testnet`', () => {
    const before = runCli(['--testnet', 'doctor']);
    const after = runCli(['doctor', '--testnet']);
    expect(before.status).toBe(0);
    expect(after.status).toBe(0);

    const envBefore = JSON.parse(before.stdout);
    const envAfter = JSON.parse(after.stdout);
    expect(envBefore.ok).toBe(true);
    expect(envAfter.ok).toBe(true);

    const apiCheckBefore = envBefore.data.find((c: any) => String(c.name).startsWith('API key'));
    const apiCheckAfter = envAfter.data.find((c: any) => String(c.name).startsWith('API key'));
    expect(apiCheckBefore.name).toBe('API key (testnet)');
    expect(apiCheckAfter.name).toBe('API key (testnet)');
  });

  it('supports --output-file before the command', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-argv-out-'));
    try {
      const outPath = path.join(tmpDir, 'out.json');
      const res = runCli(['--output-file', outPath, '--testnet', 'url', 'collection', '7']);
      expect(res.status).toBe(0);
      const written = JSON.parse(fs.readFileSync(outPath, 'utf-8'));
      expect(written.ok).toBe(true);
      expect(written.data.url).toBe('https://testnet.bitbadges.io/collections/7');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps help, version, and bare global-flag invocations working cleanly', () => {
    for (const args of [
      ['--help'],
      ['--testnet', '--help'],
      ['--network', 'testnet', '--help'],
      ['--testnet'],
      ['--network', 'testnet'],
      ['--testnet', 'doctor', '--help'],
      ['--testnet', 'api', 'tokens', 'get-collection', '--help'],
    ]) {
      const res = runCli(args);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Usage:');
    }

    const ver = runCli(['--testnet', '--version']);
    expect(ver.status).toBe(0);
    expect(ver.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('fails cleanly on unknown flags and missing flag values', () => {
    const unknownFlag = runCli(['--not-a-real-flag', 'doctor']);
    expect(unknownFlag.status).toBe(1);
    const unknownEnv = JSON.parse(unknownFlag.stdout);
    expect(unknownEnv.ok).toBe(false);
    expect(unknownEnv.error.code).toBe('invalid_input');
    expect(unknownEnv.error.message).toContain('--not-a-real-flag');

    for (const badArgs of [
      ['--network'],
      ['--network='],
      ['--network', '--testnet', 'doctor'],
      ['--network', 'doctor'],
      ['api', '--network', '--testnet', 'tokens', 'get-collection', '7'],
      ['--url'],
      ['--api-key'],
    ]) {
      const res = runCli(badArgs);
      expect(res.status).toBe(1);
      const env = JSON.parse(res.stdout);
      expect(env.ok).toBe(false);
      expect(env.error.code).toBe('invalid_input');
      expect(env.error.message).toMatch(/argument missing|invalid value/i);
    }
  });

  it('preserves unknown-subcommand detection when preceded by value-taking global flags', () => {
    const res = runCli(['--network', 'testnet', 'api', 'tokenz']);
    expect(res.status).toBe(1);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.details.kind).toBe('unknown_subcommand');
    expect(env.error.details.unknownSubcommand).toBe('tokenz');
    expect(env.error.details.didYouMean).toContain('tokens');
  });

  it('keeps `settings set`, deprecated `config`, and `auth status` unaffected and working with leading/between flags', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-argv-cfg-'));
    try {
      const env = {
        PATH: process.env.PATH,
        HOME: home,
        BITBADGES_CONFIG_DIR: home,
        BB_QUIET: '1',
      };

      // `settings set url <value>` (standard)
      const setRes = spawnSync('bun', [cliTs, 'settings', 'set', 'url', 'https://custom.local'], {
        encoding: 'utf-8',
        env,
      });
      expect(setRes.status).toBe(0);
      expect(JSON.parse(setRes.stdout).data).toMatchObject({
        key: 'url',
        value: 'https://custom.local',
      });

      // Deprecated `bb --condensed config show`
      const cfgRes = spawnSync('bun', [cliTs, '--condensed', 'config', 'show'], {
        encoding: 'utf-8',
        env,
      });
      expect(cfgRes.status).toBe(0);
      expect(cfgRes.stdout.trim().split('\n')).toHaveLength(1);
      expect(JSON.parse(cfgRes.stdout).data.config.url).toBe('https://custom.local');

      // `bb --testnet auth status` and `bb auth --testnet status`
      for (const authArgs of [
        ['--testnet', 'auth', 'status'],
        ['auth', '--testnet', 'status'],
        ['auth', 'status', '--testnet'],
      ]) {
        const authRes = spawnSync('bun', [cliTs, ...authArgs], {
          encoding: 'utf-8',
          env,
        });
        expect(authRes.status).toBe(0);
        expect(JSON.parse(authRes.stdout).data).toEqual({ sessions: [] });
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it('leaves tokens after `--` untouched end-to-end', () => {
    // `--testnet` after `--` must be treated as positional arg (not flag)
    const res = runCli(['url', 'collection', '--', '--testnet']);
    expect(res.status).toBe(0);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(true);
    // Mainnet base URL (NOT testnet!) and `--testnet` used as the collectionId!
    expect(env.data.url).toBe('https://bitbadges.io/collections/--testnet');
    expect(env.data.collectionId).toBe('--testnet');
  });

  it('supports deprecated `cli` alias with leading and intermediate global flags', () => {
    for (const args of [
      ['--testnet', 'cli', 'doctor'],
      ['cli', '--testnet', 'doctor'],
    ]) {
      const res = runCli(args);
      expect(res.status).toBe(0);
      const env = JSON.parse(res.stdout);
      expect(env.ok).toBe(true);
      const apiCheck = env.data.find((c: any) => String(c.name).startsWith('API key'));
      expect(apiCheck.name).toBe('API key (testnet)');
    }

    for (const helpArgs of [
      ['--testnet', 'cli'],
      ['cli', '--testnet'],
      ['cli', '--network', 'testnet', '--help'],
    ]) {
      const res = runCli(helpArgs);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Usage:');
    }
  });

  it('never treats hoisted value-flag arguments as unknown subcommands or echoes secrets', () => {
    // Parent command --help with leading value-taking global flag
    const apiHelp = runCli(['--network', 'testnet', 'api', '--help']);
    expect(apiHelp.status).toBe(0);
    expect(apiHelp.stdout).toContain('Usage:');

    // Leading --api-key before parent --help must succeed and NEVER echo the secret
    const vaultHelp = runCli(['--api-key', 'mysecret', 'vault', '--help']);
    expect(vaultHelp.status).toBe(0);
    expect(vaultHelp.stdout).toContain('Usage:');
    expect(vaultHelp.stdout).not.toContain('mysecret');
    expect(vaultHelp.stderr).not.toContain('mysecret');

    // `bb --network testnet help` must not report `Unknown subcommand 'testnet'`
    const helpRes = runCli(['--network', 'testnet', 'help']);
    expect(helpRes.stdout).not.toContain("Unknown subcommand 'testnet'");

    // `bb --network testnet --unknown-flag` must report `--unknown-flag`, not `Unknown subcommand 'testnet'`
    const unknownFlagRes = runCli(['--network', 'testnet', '--unknown-flag']);
    expect(unknownFlagRes.status).toBe(1);
    const unknownEnv = JSON.parse(unknownFlagRes.stdout);
    expect(unknownEnv.ok).toBe(false);
    expect(unknownEnv.error.code).toBe('invalid_input');
    expect(unknownEnv.error.message).toContain('--unknown-flag');
    expect(unknownEnv.error.message).not.toContain("Unknown subcommand 'testnet'");
  });
});
