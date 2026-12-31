/**
 * A local indexer serves every read/simulate route without an API key. Demanding
 * one anyway made local development impossible for both the CLI and the MCP
 * query tools, and the error text pointed at a local flag that did not help —
 * a loop an agent cannot break out of.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { getApiKey, getBalance, isLocalApiUrl, search, simulateTx } from './apiClient.js';
import { simulateMessages } from '../tools/queries/simulateTransaction.js';

describe('isLocalApiUrl', () => {
  it('recognises the local indexer', () => {
    expect(isLocalApiUrl('http://localhost:3001')).toBe(true);
    expect(isLocalApiUrl('http://127.0.0.1:3001')).toBe(true);
    expect(isLocalApiUrl('http://[::1]:3001')).toBe(true);
    expect(isLocalApiUrl('http://localhost:3001/api/v0')).toBe(true);
  });

  it('does not treat hosted BitBadges as local', () => {
    expect(isLocalApiUrl('https://api.bitbadges.io')).toBe(false);
    expect(isLocalApiUrl('https://api-testnet.bitbadges.io')).toBe(false);
    expect(isLocalApiUrl('https://api.bitbadges.io/testnet')).toBe(false);
    expect(isLocalApiUrl(undefined)).toBe(false);
    expect(isLocalApiUrl('')).toBe(false);
  });

  it('is not fooled by a hostname that merely contains localhost', () => {
    expect(isLocalApiUrl('https://localhost.evil.com')).toBe(false);
    expect(isLocalApiUrl('https://notlocalhost:3001')).toBe(false);
  });
});

describe('search', () => {
  const originalFetch = global.fetch;
  let calls: Array<{ url: string; init: any }> = [];

  beforeEach(() => {
    calls = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ collections: [] }),
        text: async () => ''
      };
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('POSTs to /api/v0/search/:searchValue, the indexer route', async () => {
    const res = await search({ searchValue: 'BitBadges' }, { apiKey: 'test-key', apiUrl: 'https://api.bitbadges.io' });

    expect(res.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.bitbadges.io/api/v0/search/BitBadges');
    expect(calls[0].init.method).toBe('POST');
  });
});

describe('getBalance', () => {
  const originalFetch = global.fetch;
  let calls: Array<{ url: string; init: any }> = [];
  const doc = { balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [] }], collectionId: '1' };

  beforeEach(() => {
    calls = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => doc, text: async () => JSON.stringify(doc) };
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('GETs /api/v0/collection/:id/balance/:address and wraps the doc as { balance }', async () => {
    const res = await getBalance('1', 'bb1abc', { apiKey: 'test-key', apiUrl: 'https://api.bitbadges.io' });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.bitbadges.io/api/v0/collection/1/balance/bb1abc');
    expect(calls[0].init.method).toBe('GET');
    expect(res.success).toBe(true);
    expect(res.data?.balance.balances[0].amount).toBe('1');
  });
});

describe('getApiKey', () => {
  const origKey = process.env.BITBADGES_API_KEY;
  const origDir = process.env.BITBADGES_CONFIG_DIR;

  afterEach(() => {
    if (origKey === undefined) delete process.env.BITBADGES_API_KEY;
    else process.env.BITBADGES_API_KEY = origKey;
    if (origDir === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = origDir;
  });

  it('prefers BITBADGES_API_KEY over the on-disk config', () => {
    const tmp = path.join(os.tmpdir(), `bb-apikey-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ apiKey: 'disk-key' }) + '\n');
    process.env.BITBADGES_CONFIG_DIR = tmp;
    process.env.BITBADGES_API_KEY = 'env-key';
    expect(getApiKey()).toBe('env-key');
  });

  it('falls back to ~/.bitbadges/config.json apiKey when env is unset', () => {
    const tmp = path.join(os.tmpdir(), `bb-apikey-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ apiKey: 'disk-key' }) + '\n');
    process.env.BITBADGES_CONFIG_DIR = tmp;
    delete process.env.BITBADGES_API_KEY;
    expect(getApiKey()).toBe('disk-key');
  });

  it('isolates testnet and local keys from mainnet BITBADGES_API_KEY and config.apiKey', () => {
    const tmp = path.join(os.tmpdir(), `bb-apikey-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ apiKey: 'mainnet-disk' }) + '\n');
    process.env.BITBADGES_CONFIG_DIR = tmp;
    process.env.BITBADGES_API_KEY = 'mainnet-env';
    const origTestnet = process.env.BITBADGES_API_KEY_TESTNET;
    const origLocal = process.env.BITBADGES_API_KEY_LOCAL;
    delete process.env.BITBADGES_API_KEY_TESTNET;
    delete process.env.BITBADGES_API_KEY_LOCAL;
    try {
      expect(getApiKey('testnet')).toBeUndefined();
      expect(getApiKey('local')).toBeUndefined();
      expect(getApiKey('mainnet')).toBe('mainnet-env');

      process.env.BITBADGES_API_KEY_TESTNET = 'testnet-env';
      expect(getApiKey('testnet')).toBe('testnet-env');
    } finally {
      if (origTestnet === undefined) delete process.env.BITBADGES_API_KEY_TESTNET;
      else process.env.BITBADGES_API_KEY_TESTNET = origTestnet;
      if (origLocal === undefined) delete process.env.BITBADGES_API_KEY_LOCAL;
      else process.env.BITBADGES_API_KEY_LOCAL = origLocal;
    }
  });
});

describe('apiRequest / simulateMessages testnet & local isolation (BB-580)', () => {
  const originalFetch = global.fetch;
  const origKey = process.env.BITBADGES_API_KEY;
  const origKeyTestnet = process.env.BITBADGES_API_KEY_TESTNET;
  const origKeyLocal = process.env.BITBADGES_API_KEY_LOCAL;
  const origDir = process.env.BITBADGES_CONFIG_DIR;
  let calls: Array<{ url: string; init: any }> = [];

  beforeEach(() => {
    calls = [];
    const tmp = path.join(os.tmpdir(), `bb-sim-iso-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    process.env.BITBADGES_CONFIG_DIR = tmp;
    delete process.env.BITBADGES_API_KEY;
    delete process.env.BITBADGES_API_KEY_TESTNET;
    delete process.env.BITBADGES_API_KEY_LOCAL;
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ gas_info: { gas_used: '12345' }, result: { events: [] } }),
        text: async () => JSON.stringify({ gas_info: { gas_used: '12345' }, result: { events: [] } })
      };
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (origKey === undefined) delete process.env.BITBADGES_API_KEY;
    else process.env.BITBADGES_API_KEY = origKey;
    if (origKeyTestnet === undefined) delete process.env.BITBADGES_API_KEY_TESTNET;
    else process.env.BITBADGES_API_KEY_TESTNET = origKeyTestnet;
    if (origKeyLocal === undefined) delete process.env.BITBADGES_API_KEY_LOCAL;
    else process.env.BITBADGES_API_KEY_LOCAL = origKeyLocal;
    if (origDir === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = origDir;
  });

  it('allows keyless simulateMessages against https://api-testnet.bitbadges.io and omits mainnet BITBADGES_API_KEY', async () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    const res = await simulateMessages({
      messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }],
      apiUrl: 'https://api-testnet.bitbadges.io'
    });

    expect(res.success).toBe(true);
    expect(res.valid).toBe(true);
    expect(res.gasUsed).toBe('12345');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api-testnet.bitbadges.io/api/v0/simulate');
    expect(calls[0].init.headers['x-api-key']).toBeUndefined();
  });

  it('omits mainnet BITBADGES_API_KEY on local simulateTx even when BITBADGES_API_KEY is set', async () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    const res = await simulateTx(
      { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] },
      { apiUrl: 'http://localhost:3001' }
    );

    expect(res.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers['x-api-key']).toBeUndefined();
  });

  it('uses BITBADGES_API_KEY_TESTNET when targeting testnet and never falls back to BITBADGES_API_KEY', async () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    process.env.BITBADGES_API_KEY_TESTNET = 'testnet-secret';
    const res = await simulateMessages({
      messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }],
      apiUrl: 'https://api-testnet.bitbadges.io'
    });

    expect(res.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers['x-api-key']).toBe('testnet-secret');
  });

  it('respects explicit network=testnet on custom proxy URLs without leaking mainnet key', async () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    const res = await simulateMessages({
      messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }],
      apiUrl: 'https://custom-proxy.example.com',
      network: 'testnet'
    });

    expect(res.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers['x-api-key']).toBeUndefined();
  });

  it('still requires an API key for mainnet simulateTx', async () => {
    const res = await simulateTx(
      { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] },
      { apiUrl: 'https://api.bitbadges.io' }
    );

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/No BitBadges API key/);
    expect(calls).toHaveLength(0);
  });
});
