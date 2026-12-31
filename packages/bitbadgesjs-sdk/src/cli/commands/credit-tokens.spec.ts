/**
 * Command-tree shape tests for credit-tokens.ts. Action handlers are
 * integration-heavy — see `core/credit-tokens.spec.ts` for the underlying
 * helper coverage and `cli/integration/credit-tokens.spec.ts` for live-chain
 * flows. This spec guards the CLI's documented surface against silent drift.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { creditTokensCommand } from './credit-tokens.js';
import { saveConfig } from '../utils/config.js';
import * as collectionOptions from '../utils/collection-options.js';

describe('creditTokensCommand shape', () => {
  it('exposes the documented subcommand verbs', () => {
    const names = creditTokensCommand.commands.map((c) => c.name()).sort();
    // Per-standard `build` removed in CLI v2 (#0399); use `bb build credit-token`.
    expect(names).toEqual(['list', 'purchase', 'quote', 'show']);
  });

  it('purchase requires --creator and --units', () => {
    const purchase = creditTokensCommand.commands.find((c) => c.name() === 'purchase');
    expect(purchase).toBeDefined();
    const required = (purchase! as any).options.filter((o: any) => o.required).map((o: any) => o.long);
    expect(required).toContain('--creator');
    expect(required).toContain('--units');
  });

  it('purchase exposes an optional --tier flag', () => {
    const purchase = creditTokensCommand.commands.find((c) => c.name() === 'purchase');
    const flagNames = (purchase! as any).options.map((o: any) => o.long);
    expect(flagNames).toContain('--tier');
  });

  it('list / show / purchase take a collection-id argument', () => {
    for (const verb of ['list', 'show', 'purchase']) {
      const c = creditTokensCommand.commands.find((cmd) => cmd.name() === verb);
      expect((c! as any)._args.map((a: any) => a.name())).toEqual(['collection-id']);
    }
  });

  it('no longer registers a `build` subcommand — use `bb build credit-token` instead', () => {
    const build = creditTokensCommand.commands.find((c) => c.name() === 'build');
    expect(build).toBeUndefined();
  });

  it('every verb supports the network + output flags', () => {
    for (const verb of ['list', 'show', 'purchase']) {
      const c = creditTokensCommand.commands.find((cmd) => cmd.name() === verb);
      const flagNames = (c! as any).options.map((o: any) => o.long);
      expect(flagNames).toEqual(expect.arrayContaining(['--testnet', '--local', '--url', '--api-key', '--output-file', '--condensed']));
    }
  });
});

describe('creditTokensCommand network resolution from persisted config', () => {
  const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
  const ORIG_API_URL = process.env.BITBADGES_API_URL;
  const VALID_CREATOR = 'bb1p0rrel3365scadq5k9pv0x0zp9j22js6dnw70d';
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = path.join(os.tmpdir(), `bb-credit-net-${crypto.randomBytes(4).toString('hex')}`);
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

  it('honors config.network=testnet and config.url=testnet in `purchase --api-credits` without falling back to mainnet', async () => {
    for (const cfg of [{ network: 'testnet' as const }, { url: 'https://api-testnet.bitbadges.io' }]) {
      saveConfig(cfg);
      const stderrChunks: string[] = [];
      const stdoutChunks: string[] = [];
      jest.spyOn(process.stderr, 'write').mockImplementation(((chunk: any) => {
        stderrChunks.push(String(chunk));
        return true;
      }) as any);
      jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: any) => {
        stdoutChunks.push(String(chunk));
        return true;
      }) as any);
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => {
        throw new Error('EXIT_SENTINEL');
      }) as never);
      const fetchSpy = jest.spyOn(collectionOptions, 'fetchCollection');

      await expect(
        creditTokensCommand.parseAsync(['purchase', '--api-credits', '--creator', VALID_CREATOR, '--units', '1'], {
          from: 'user'
        })
      ).rejects.toThrow('EXIT_SENTINEL');

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(exitSpy).toHaveBeenCalled();
      expect(stdoutChunks.join('') + stderrChunks.join('')).toMatch(/not deployed on testnet/i);
      jest.restoreAllMocks();
    }
  });

  it('honors config.network=local and config.url=local in `purchase --api-credits` and resolves local collection ID instead of mainnet', async () => {
    for (const cfg of [{ network: 'local' as const }, { url: 'http://localhost:3001' }]) {
      saveConfig(cfg);
      const fetchSpy = jest
        .spyOn(collectionOptions, 'fetchCollection')
        .mockRejectedValue(new Error('STOP_AFTER_COLLECTION_ID_CHECK'));
      jest.spyOn(process.stdout, 'write').mockImplementation((() => true) as any);
      jest.spyOn(process.stderr, 'write').mockImplementation((() => true) as any);
      jest.spyOn(process, 'exit').mockImplementation((() => {
        throw new Error('EXIT_SENTINEL');
      }) as never);

      await expect(
        creditTokensCommand.parseAsync(['purchase', '--api-credits', '--creator', VALID_CREATOR, '--units', '1'], {
          from: 'user'
        })
      ).rejects.toThrow('EXIT_SENTINEL');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('23');
      jest.restoreAllMocks();
    }
  });
});
