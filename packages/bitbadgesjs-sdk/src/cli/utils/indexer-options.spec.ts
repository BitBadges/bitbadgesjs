/**
 * Unit tests for the shared indexer-flag helpers.
 *
 * These guarantee every drifted command that migrates onto the helpers
 * keeps the same flag surface. The flag *names* and *types* (boolean vs
 * value) are the contract — descriptions and default values may vary
 * across commands without breaking scripts.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { Command } from 'commander';
import {
  addIndexerOptions,
  addIndexerNetworkOptions,
  addIndexerOutputOptions,
  callIndexer,
  resolveIndexerNetwork,
} from './indexer-options.js';
import { saveConfig } from './config.js';

function flagSet(cmd: Command): Set<string> {
  return new Set(cmd.options.map((o) => o.long).filter((s): s is string => Boolean(s)));
}

describe('addIndexerNetworkOptions', () => {
  it('adds --testnet, --local, --url, --api-key', () => {
    const cmd = addIndexerNetworkOptions(new Command('x'));
    const flags = flagSet(cmd);
    expect(flags).toContain('--testnet');
    expect(flags).toContain('--local');
    expect(flags).toContain('--url');
    expect(flags).toContain('--api-key');
  });

  it('--testnet and --local are booleans (no value placeholder)', () => {
    const cmd = addIndexerNetworkOptions(new Command('x'));
    const testnet = cmd.options.find((o) => o.long === '--testnet');
    const local = cmd.options.find((o) => o.long === '--local');
    expect(testnet?.required).toBeFalsy();
    expect(testnet?.optional).toBeFalsy();
    expect(local?.required).toBeFalsy();
    expect(local?.optional).toBeFalsy();
  });

  it('--url and --api-key take a value', () => {
    const cmd = addIndexerNetworkOptions(new Command('x'));
    const url = cmd.options.find((o) => o.long === '--url');
    const apiKey = cmd.options.find((o) => o.long === '--api-key');
    expect(url?.required || url?.optional).toBeTruthy();
    expect(apiKey?.required || apiKey?.optional).toBeTruthy();
  });
});

describe('addIndexerOutputOptions', () => {
  it('adds --output-file and --condensed', () => {
    const cmd = addIndexerOutputOptions(new Command('x'));
    const flags = flagSet(cmd);
    expect(flags).toContain('--output-file');
    expect(flags).toContain('--condensed');
  });
});

describe('addIndexerOptions', () => {
  it('bundles network + output (six flags)', () => {
    const cmd = addIndexerOptions(new Command('x'));
    const flags = flagSet(cmd);
    expect(flags).toContain('--testnet');
    expect(flags).toContain('--local');
    expect(flags).toContain('--url');
    expect(flags).toContain('--api-key');
    expect(flags).toContain('--output-file');
    expect(flags).toContain('--condensed');
  });
});

describe('resolveIndexerNetwork', () => {
  const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
  const ORIG_API_URL = process.env.BITBADGES_API_URL;
  const ORIG_API_KEY = process.env.BITBADGES_API_KEY;
  const originalFetch = global.fetch;

  beforeEach(() => {
    const tmp = path.join(os.tmpdir(), `bb-idxopt-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    process.env.BITBADGES_CONFIG_DIR = tmp;
    delete process.env.BITBADGES_API_URL;
    delete process.env.BITBADGES_API_KEY;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  afterAll(() => {
    if (ORIG_CFG_DIR === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = ORIG_CFG_DIR;
    if (ORIG_API_URL === undefined) delete process.env.BITBADGES_API_URL;
    else process.env.BITBADGES_API_URL = ORIG_API_URL;
    if (ORIG_API_KEY === undefined) delete process.env.BITBADGES_API_KEY;
    else process.env.BITBADGES_API_KEY = ORIG_API_KEY;
  });

  it('maps --testnet to testnet', () => {
    expect(resolveIndexerNetwork({ testnet: true })).toBe('testnet');
  });
  it('maps --local to local', () => {
    expect(resolveIndexerNetwork({ local: true })).toBe('local');
  });
  it('defaults to mainnet', () => {
    expect(resolveIndexerNetwork({})).toBe('mainnet');
  });
  it('--testnet wins over --local when both set (legacy precedence)', () => {
    expect(resolveIndexerNetwork({ testnet: true, local: true })).toBe('testnet');
  });
  it('honors config.url for testnet and local even when config.network is unset', () => {
    saveConfig({ url: 'https://api-testnet.bitbadges.io' });
    expect(resolveIndexerNetwork({})).toBe('testnet');
    saveConfig({ url: 'http://localhost:3001' });
    expect(resolveIndexerNetwork({})).toBe('local');
  });
  it('prioritizes explicit --url over conflicting network flags and config.network', () => {
    expect(resolveIndexerNetwork({ url: 'https://api-testnet.bitbadges.io', mainnet: true })).toBe('testnet');
    saveConfig({ network: 'testnet' });
    expect(resolveIndexerNetwork({ url: 'https://api.bitbadges.io' })).toBe('mainnet');
  });
  it('callIndexer does not send mainnet BITBADGES_API_KEY when config.url or --url targets testnet/local', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, headers: init.headers });
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }), headers: new Headers() };
    });
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    saveConfig({ url: 'https://api-testnet.bitbadges.io', apiKey: 'mainnet-cfg' });

    await callIndexer('GET', '/status', {});
    await callIndexer('GET', '/status', { url: 'https://api-testnet.bitbadges.io', mainnet: true });

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://api-testnet.bitbadges.io/api/v0/status');
    expect(calls[0].headers['x-api-key']).toBeUndefined();
    expect(calls[1].url).toBe('https://api-testnet.bitbadges.io/api/v0/status');
    expect(calls[1].headers['x-api-key']).toBeUndefined();
  });
});
