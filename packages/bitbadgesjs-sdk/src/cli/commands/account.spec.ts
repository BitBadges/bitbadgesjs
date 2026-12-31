/**
 * Shape tests for `bb account` — the contract is the verb tree
 * (subcommands present, mandatory flags per subcommand). Accidental flag
 * drift here would silently break agent snapshots, so we lock the
 * surface in.
 *
 * Renamed from `portfolio` for CLI v2 (#0399). The old top-level
 * `bb portfolio ...` form is registered as a deprecated alias in
 * `cli/index.ts` and verified in cli-core / cli-discovery specs.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { accountCommand, summarizeSectionErrors } from './account.js';
import { saveConfig } from '../utils/config.js';
import { setSession } from '../utils/auth-store.js';

function getSub(name: string) {
  const sub = accountCommand.commands.find((c) => c.name() === name);
  if (!sub) throw new Error(`account subcommand "${name}" not found`);
  return sub;
}

function mandatoryFlags(sub: ReturnType<typeof getSub>): string[] {
  return (sub as any).options.filter((o: any) => o.mandatory).map((o: any) => o.long);
}

function allFlags(sub: ReturnType<typeof getSub>): string[] {
  return (sub as any).options.map((o: any) => o.long);
}

describe('accountCommand shape', () => {
  it('exposes every documented subcommand (read views + absorbed utilities)', () => {
    const names = accountCommand.commands.map((c) => c.name()).sort();
    // Read-only views: profile (was account) / tokens / balances / assets /
    //   activity / approvals / all / me
    // Absorbed utilities: convert / validate / lookup / alias / gen-list-id
    expect(names).toEqual([
      'activity',
      'alias',
      'all',
      'approvals',
      'assets',
      'balances',
      'convert',
      'gen-list-id',
      'lookup',
      'me',
      'profile',
      'tokens',
      'validate'
    ]);
  });

  it.each(['profile', 'tokens', 'balances', 'assets', 'activity', 'approvals', 'all'])(
    '%s requires --address',
    (name) => {
      expect(mandatoryFlags(getSub(name))).toContain('--address');
    }
  );

  it('tokens exposes --view / --bookmark / --oldest-first', () => {
    const flags = allFlags(getSub('tokens'));
    for (const f of ['--view', '--bookmark', '--oldest-first']) expect(flags).toContain(f);
  });

  it('activity exposes --type / --bookmark / --oldest-first', () => {
    const flags = allFlags(getSub('activity'));
    for (const f of ['--type', '--bookmark', '--oldest-first']) expect(flags).toContain(f);
  });

  it('balances exposes --bookmark / --oldest-first', () => {
    const flags = allFlags(getSub('balances'));
    for (const f of ['--bookmark', '--oldest-first']) expect(flags).toContain(f);
  });

  it('assets exposes --chain / --all-chains', () => {
    const flags = allFlags(getSub('assets'));
    for (const f of ['--chain', '--all-chains']) expect(flags).toContain(f);
  });

  it('approvals exposes the documented filter surface', () => {
    const flags = allFlags(getSub('approvals'));
    for (const f of [
      '--collection',
      '--token-id',
      '--time',
      '--has-coin-transfers',
      '--price-min',
      '--price-max',
      '--denom',
      '--sort'
    ]) {
      expect(flags).toContain(f);
    }
  });

  it('all exposes --include / --exclude / --chain / --all-chains for scoping', () => {
    const flags = allFlags(getSub('all'));
    for (const f of ['--include', '--exclude', '--chain', '--all-chains']) {
      expect(flags).toContain(f);
    }
  });

  it('me mirrors all but does not require --address (auto-resolved from session)', () => {
    const me = getSub('me');
    expect(mandatoryFlags(me)).not.toContain('--address');
    // Same scoping knobs as `all` so users can downscope.
    const flags = allFlags(me);
    for (const f of ['--include', '--exclude', '--chain', '--all-chains']) {
      expect(flags).toContain(f);
    }
  });

  it('convert / validate / lookup / gen-list-id mirror the absorbed top-level surfaces', () => {
    const convert = getSub('convert');
    expect((convert as any)._args.map((a: any) => a.name())).toEqual(['address']);
    expect(allFlags(convert)).toContain('--to');

    const validate = getSub('validate');
    expect((validate as any)._args.map((a: any) => a.name())).toEqual(['address']);

    const lookup = getSub('lookup');
    expect((lookup as any)._args.map((a: any) => a.name())).toEqual(['symbol']);

    const genListId = getSub('gen-list-id');
    const args = (genListId as any)._args;
    expect(args.length).toBe(1);
    expect(args[0].variadic).toBe(true);
  });

  it('alias mirrors the protocol-derived address generator triad', () => {
    const alias = getSub('alias');
    const subNames = alias.commands.map((c: any) => c.name()).sort();
    expect(subNames).toEqual(['for-ibc-backing', 'for-mint-escrow', 'for-wrapper']);
  });

  it('every snapshot subcommand inherits the standard indexer network + output flags', () => {
    for (const name of ['profile', 'tokens', 'balances', 'assets', 'activity', 'approvals', 'all', 'me']) {
      const flags = allFlags(getSub(name));
      for (const f of ['--testnet', '--local', '--url', '--api-key', '--output-file', '--condensed']) {
        expect(flags).toContain(f);
      }
    }
  });
});

describe('summarizeSectionErrors (bb account all)', () => {
  it('counts nested tokens/activity leaves and flags all-failed', () => {
    const err = { error: 'x: No API key', code: 'missing_api_key' };
    const r = summarizeSectionErrors([err, { collected: err, created: err, managing: err }, { transfers: err, claims: err, points: err }]);
    expect(r.total).toBe(7);
    expect(r.failed).toHaveLength(7);
  });
  it('reports partial failures without counting successes', () => {
    const r = summarizeSectionErrors([{ user: {} }, { collected: { tokens: [] }, created: { error: 'created: 500' }, managing: { tokens: [] } }]);
    expect(r.total).toBe(4);
    expect(r.failed.map((f) => f.error)).toEqual(['created: 500']);
  });
});

describe('account me network resolution & flag forwarding', () => {
  const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
  const ORIG_API_URL = process.env.BITBADGES_API_URL;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = path.join(os.tmpdir(), `bb-acct-me-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    process.env.BITBADGES_CONFIG_DIR = tmpDir;
    delete process.env.BITBADGES_API_URL;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (ORIG_CFG_DIR === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = ORIG_CFG_DIR;
    if (ORIG_API_URL === undefined) delete process.env.BITBADGES_API_URL;
    else process.env.BITBADGES_API_URL = ORIG_API_URL;
  });

  it('forwards --mainnet to `account all` and uses the mainnet session even when config.network is testnet', async () => {
    const mainnetAddr = 'bb1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu';
    const testnetAddr = 'bb10r39fueph9fq7a6lgswu4zdsg8t3gxlqvvvyvn';
    saveConfig({ network: 'testnet' });
    setSession('mainnet', {
      address: mainnetAddr,
      nativeAddress: mainnetAddr,
      chain: 'Cosmos',
      cookieName: 'bitbadges',
      cookieValue: 'sid-main',
      scopes: [],
      indexerUrl: 'https://api.bitbadges.io/api/v0',
      expiresAt: Date.now() + 3_600_000,
      createdAt: Date.now()
    });
    setSession('testnet', {
      address: testnetAddr,
      nativeAddress: testnetAddr,
      chain: 'Cosmos',
      cookieName: 'bitbadges',
      cookieValue: 'sid-test',
      scopes: [],
      indexerUrl: 'https://api-testnet.bitbadges.io/api/v0',
      expiresAt: Date.now() + 3_600_000,
      createdAt: Date.now()
    });

    const allCmd = getSub('all');
    const parseSpy = jest.spyOn(allCmd, 'parseAsync').mockResolvedValue(allCmd);

    await accountCommand.parseAsync(['me', '--mainnet'], { from: 'user' });
    expect(parseSpy).toHaveBeenCalledTimes(1);
    const [forwardedArgv] = parseSpy.mock.calls[0];
    expect(forwardedArgv).toContain('--address');
    expect(forwardedArgv).toContain(mainnetAddr);
    expect(forwardedArgv).toContain('--mainnet');

    parseSpy.mockClear();
    await accountCommand.parseAsync(['me'], { from: 'user' });
    expect(parseSpy).toHaveBeenCalledTimes(1);
    const [testnetArgv] = parseSpy.mock.calls[0];
    expect(testnetArgv).toContain(testnetAddr);
    expect(testnetArgv).not.toContain('--mainnet');
  });
});
