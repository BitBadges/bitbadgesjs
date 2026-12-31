import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  apiRequest,
  classifyAuthFailure,
  classifyQuotaFailure,
  inferNetworkFromUrl,
  isInvalidApiKeyError,
  normalizeApiBaseUrl,
  normalizeApiRootUrl,
  resolveApiKey,
  resolveBaseUrl,
  resolveTargetNetwork
} from './api-client.js';
import { saveConfig } from './config.js';

describe('classifyAuthFailure (BB-423)', () => {
  it('maps a rejected key to invalid_api_key with a key-oriented hint, not a login hint', () => {
    const r = classifyAuthFailure('Invalid API key', false);
    expect(r.code).toBe('invalid_api_key');
    expect(r.hint).toMatch(/BITBADGES_API_KEY/);
    expect(r.hint).not.toMatch(/auth login/);
  });

  it('maps the no-key 401 to missing_api_key', () => {
    const r = classifyAuthFailure('Unauthorized request. This route is only accessible with an API key.', false);
    expect(r.code).toBe('missing_api_key');
    expect(r.hint).not.toMatch(/auth login/);
  });

  it('keeps the session hint for user-scoped routes', () => {
    expect(classifyAuthFailure('Not authenticated', false)).toEqual({
      code: 'not_authenticated',
      hint: 'This route requires user-scoped auth — run `bb auth login`, then retry with `--with-session`.'
    });
    expect(classifyAuthFailure('Not authenticated', true).hint).toMatch(/expired/);
  });

  it('maps indexer-rs ERR_INVALID_API_KEY and Invalid `x-api-key` header to invalid_api_key (BB-580)', () => {
    const msg = 'Invalid `x-api-key` header. Verify your API key or create a new one at https://bitbadges.io/developer.';
    expect(isInvalidApiKeyError(msg)).toBe(true);
    expect(isInvalidApiKeyError('Unauthorized', 'ERR_INVALID_API_KEY')).toBe(true);

    const testnet = classifyAuthFailure(msg, false, {
      errorCode: 'ERR_INVALID_API_KEY',
      baseUrl: 'https://api-testnet.bitbadges.io/api/v0'
    });
    expect(testnet.code).toBe('invalid_api_key');
    expect(testnet.hint).toMatch(/testnet\.bitbadges\.io\/developer/);
    expect(testnet.hint).toMatch(/keyless public reads/i);
    expect(testnet.hint).not.toMatch(/auth login/);
    expect(testnet.hint).not.toMatch(/--with-session/);

    const mainnet = classifyAuthFailure(msg, false, {
      errorCode: 'ERR_INVALID_API_KEY',
      baseUrl: 'https://api.bitbadges.io/api/v0'
    });
    expect(mainnet.code).toBe('invalid_api_key');
    expect(mainnet.hint).toMatch(/bitbadges\.io\/developer/);
    expect(mainnet.hint).not.toMatch(/auth login/);
  });
});

describe('apiRequest 401 classification (BB-423)', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      const key = req.headers['x-api-key'];
      const errorMessage = !key
        ? 'Unauthorized request. This route is only accessible with an API key.'
        : req.url === '/user-scoped'
          ? 'Not authenticated'
          : 'Invalid API key';
      res.end(JSON.stringify({ errorMessage }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('attaches invalid_api_key to a rejected key', async () => {
    await expect(apiRequest({ method: 'GET', path: '/collection/1', apiKey: 'bad', baseUrl })).rejects.toMatchObject({
      status: 401,
      code: 'invalid_api_key'
    });
  });

  it('attaches not_authenticated + login hint to a user-scoped route', async () => {
    await expect(apiRequest({ method: 'GET', path: '/user-scoped', apiKey: 'good', baseUrl })).rejects.toMatchObject({
      status: 401,
      code: 'not_authenticated',
      hint: expect.stringMatching(/auth login/)
    });
  });
});

describe('classifyQuotaFailure (BB-425, CLI surface)', () => {
  it('maps 429 to rate_limited and surfaces Retry-After seconds', () => {
    const r = classifyQuotaFailure(429, '7');
    expect(r.code).toBe('rate_limited');
    expect(r.retryAfterSeconds).toBe(7);
    expect(r.hint).toMatch(/Wait 7s/);
  });

  it('maps 429 without a usable Retry-After to rate_limited with a generic back-off hint', () => {
    const r = classifyQuotaFailure(429, 'Wed, 21 Oct 2026 07:28:00 GMT');
    expect(r.code).toBe('rate_limited');
    expect(r.retryAfterSeconds).toBeUndefined();
    expect(r.hint).toMatch(/Back off/);
  });

  it('maps 402 to payment_required with a do-not-retry hint', () => {
    const r = classifyQuotaFailure(402, null);
    expect(r.code).toBe('payment_required');
    expect(r.hint).toMatch(/Retrying will not help/);
  });
});

describe('apiRequest 402 / 429 classification (BB-425, CLI surface)', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/limited') {
        res.statusCode = 429;
        res.setHeader('Retry-After', '7');
        res.end(JSON.stringify({ errorMessage: 'Too many requests, please try again later.' }));
      } else {
        res.statusCode = 402;
        res.end(JSON.stringify({ errorMessage: 'Insufficient API credits.' }));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('attaches rate_limited + retryAfterSeconds to a 429', async () => {
    await expect(apiRequest({ method: 'GET', path: '/limited', apiKey: 'k', baseUrl })).rejects.toMatchObject({
      status: 429,
      code: 'rate_limited',
      retryAfterSeconds: 7
    });
  });

  it('attaches payment_required to a 402', async () => {
    await expect(apiRequest({ method: 'GET', path: '/credits', apiKey: 'k', baseUrl })).rejects.toMatchObject({
      status: 402,
      code: 'payment_required'
    });
  });
});

describe('normalizeApiBaseUrl & normalizeApiRootUrl (BB-526)', () => {
  it.each([
    ['https://api-testnet.bitbadges.io', 'https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io'],
    ['https://api-testnet.bitbadges.io/', 'https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io'],
    ['https://api-testnet.bitbadges.io///', 'https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io'],
    ['https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io'],
    ['https://api-testnet.bitbadges.io/api/v0/', 'https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io'],
    ['https://api.bitbadges.io', 'https://api.bitbadges.io/api/v0', 'https://api.bitbadges.io'],
    ['https://api.bitbadges.io/', 'https://api.bitbadges.io/api/v0', 'https://api.bitbadges.io'],
    ['https://api.bitbadges.io/api/v0', 'https://api.bitbadges.io/api/v0', 'https://api.bitbadges.io'],
    ['https://api.bitbadges.io/api/v0/', 'https://api.bitbadges.io/api/v0', 'https://api.bitbadges.io'],
    ['http://localhost:3001', 'http://localhost:3001/api/v0', 'http://localhost:3001'],
    ['http://localhost:3001/api/v0/', 'http://localhost:3001/api/v0', 'http://localhost:3001'],
    ['https://proxy.example.com/bb', 'https://proxy.example.com/bb/api/v0', 'https://proxy.example.com/bb'],
    ['https://proxy.example.com/bb/api/v0/', 'https://proxy.example.com/bb/api/v0', 'https://proxy.example.com/bb'],
    ['  https://api-testnet.bitbadges.io/  ', 'https://api-testnet.bitbadges.io/api/v0', 'https://api-testnet.bitbadges.io']
  ])('normalizes %s -> base=%s, root=%s', (input, expectedBase, expectedRoot) => {
    expect(normalizeApiBaseUrl(input)).toBe(expectedBase);
    expect(normalizeApiRootUrl(input)).toBe(expectedRoot);
  });

  it('preserves explicit versioned suffixes like /api/v1 without doubling /api/v0', () => {
    expect(normalizeApiBaseUrl('https://api.bitbadges.io/api/v1')).toBe('https://api.bitbadges.io/api/v1');
    expect(normalizeApiBaseUrl('https://api.bitbadges.io/api/v1/')).toBe('https://api.bitbadges.io/api/v1');
    expect(normalizeApiRootUrl('https://api.bitbadges.io/API/V2///')).toBe('https://api.bitbadges.io');
  });

  it('handles pathological repeated-slash inputs in linear time without ReDoS', () => {
    const manyTrailing = `https://api.bitbadges.io${'/'.repeat(50_000)}`;
    const nonTrailing = `https://api.bitbadges.io/${'/'.repeat(50_000)}a`;
    expect(normalizeApiRootUrl(manyTrailing)).toBe('https://api.bitbadges.io');
    expect(normalizeApiBaseUrl(manyTrailing)).toBe('https://api.bitbadges.io/api/v0');
    expect(normalizeApiRootUrl(nonTrailing)).toBe(nonTrailing);
    expect(normalizeApiBaseUrl(nonTrailing)).toBe(`${nonTrailing}/api/v0`);
  });
});

describe('resolveBaseUrl normalization (BB-526)', () => {
  const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
  const ORIG_API_URL = process.env.BITBADGES_API_URL;
  const ORIG_OFFLINE = process.env.BITBADGES_TESTNET_OFFLINE;

  beforeEach(() => {
    const tmp = path.join(os.tmpdir(), `bb-apiclient-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    process.env.BITBADGES_CONFIG_DIR = tmp;
    delete process.env.BITBADGES_API_URL;
  });

  afterAll(() => {
    if (ORIG_CFG_DIR === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = ORIG_CFG_DIR;
    if (ORIG_API_URL === undefined) delete process.env.BITBADGES_API_URL;
    else process.env.BITBADGES_API_URL = ORIG_API_URL;
    if (ORIG_OFFLINE === undefined) delete process.env.BITBADGES_TESTNET_OFFLINE;
    else process.env.BITBADGES_TESTNET_OFFLINE = ORIG_OFFLINE;
  });

  it.each([
    'https://api-testnet.bitbadges.io',
    'https://api-testnet.bitbadges.io/',
    'https://api-testnet.bitbadges.io/api/v0',
    'https://api-testnet.bitbadges.io/api/v0/'
  ])('normalizes explicit --url %s to https://api-testnet.bitbadges.io/api/v0', (baseUrl) => {
    expect(resolveBaseUrl({ baseUrl })).toBe('https://api-testnet.bitbadges.io/api/v0');
  });

  it.each([
    'https://api-testnet.bitbadges.io',
    'https://api-testnet.bitbadges.io/',
    'https://api-testnet.bitbadges.io/api/v0',
    'https://api-testnet.bitbadges.io/api/v0/'
  ])('normalizes BITBADGES_API_URL=%s to https://api-testnet.bitbadges.io/api/v0', (envUrl) => {
    process.env.BITBADGES_API_URL = envUrl;
    expect(resolveBaseUrl({})).toBe('https://api-testnet.bitbadges.io/api/v0');
  });

  it('normalizes bare host and trailing-slash config.url values', () => {
    saveConfig({ url: 'https://api-testnet.bitbadges.io' });
    expect(resolveBaseUrl({})).toBe('https://api-testnet.bitbadges.io/api/v0');

    saveConfig({ url: 'https://api-testnet.bitbadges.io/api/v0/' });
    expect(resolveBaseUrl({})).toBe('https://api-testnet.bitbadges.io/api/v0');
  });

  it('supports long-form --network flag (testnet/local/mainnet)', () => {
    process.env.BITBADGES_TESTNET_OFFLINE = 'false';
    expect(resolveBaseUrl({ network: 'testnet' })).toBe('https://api-testnet.bitbadges.io/api/v0');
    expect(resolveBaseUrl({ network: 'local' })).toBe('http://localhost:3001/api/v0');
    expect(resolveBaseUrl({ network: 'mainnet' })).toBe('https://api.bitbadges.io/api/v0');
  });
});

describe('resolveApiKey per-network isolation & keyless testnet/local path (BB-580)', () => {
  const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
  const ORIG_KEY = process.env.BITBADGES_API_KEY;
  const ORIG_KEY_TESTNET = process.env.BITBADGES_API_KEY_TESTNET;
  const ORIG_KEY_LOCAL = process.env.BITBADGES_API_KEY_LOCAL;
  const ORIG_API_URL = process.env.BITBADGES_API_URL;

  beforeEach(() => {
    const tmp = path.join(os.tmpdir(), `bb-apikey-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmp, { recursive: true });
    process.env.BITBADGES_CONFIG_DIR = tmp;
    delete process.env.BITBADGES_API_KEY;
    delete process.env.BITBADGES_API_KEY_TESTNET;
    delete process.env.BITBADGES_API_KEY_LOCAL;
    delete process.env.BITBADGES_API_URL;
  });

  afterAll(() => {
    if (ORIG_CFG_DIR === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = ORIG_CFG_DIR;
    if (ORIG_KEY === undefined) delete process.env.BITBADGES_API_KEY;
    else process.env.BITBADGES_API_KEY = ORIG_KEY;
    if (ORIG_KEY_TESTNET === undefined) delete process.env.BITBADGES_API_KEY_TESTNET;
    else process.env.BITBADGES_API_KEY_TESTNET = ORIG_KEY_TESTNET;
    if (ORIG_KEY_LOCAL === undefined) delete process.env.BITBADGES_API_KEY_LOCAL;
    else process.env.BITBADGES_API_KEY_LOCAL = ORIG_KEY_LOCAL;
    if (ORIG_API_URL === undefined) delete process.env.BITBADGES_API_URL;
    else process.env.BITBADGES_API_URL = ORIG_API_URL;
  });

  it('requires a key on mainnet and throws missing_api_key when absent', () => {
    expect(() => resolveApiKey(undefined, 'mainnet')).toThrow(/No API key/);
    try {
      resolveApiKey(undefined, 'mainnet');
    } catch (err: any) {
      expect(err.code).toBe('missing_api_key');
    }
    expect(() => resolveApiKey()).toThrow(/No API key/);
  });

  it('resolves mainnet keys via --api-key > BITBADGES_API_KEY > config.apiKey', () => {
    saveConfig({ apiKey: 'cfg-main', apiKeyTestnet: 'cfg-test' });
    expect(resolveApiKey(undefined, 'mainnet')).toBe('cfg-main');
    process.env.BITBADGES_API_KEY = 'env-main';
    expect(resolveApiKey(undefined, 'mainnet')).toBe('env-main');
    expect(resolveApiKey('flag-main', 'mainnet')).toBe('flag-main');
  });

  it('returns undefined on testnet when no testnet key is set, even if mainnet BITBADGES_API_KEY and config.apiKey exist', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    saveConfig({ apiKey: 'mainnet-cfg-secret' });
    expect(resolveApiKey(undefined, 'testnet')).toBeUndefined();
  });

  it('resolves testnet keys via --api-key > BITBADGES_API_KEY_TESTNET > config.apiKeyTestnet only', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    saveConfig({ apiKey: 'mainnet-cfg', apiKeyTestnet: 'cfg-test' });
    expect(resolveApiKey(undefined, 'testnet')).toBe('cfg-test');

    process.env.BITBADGES_API_KEY_TESTNET = 'env-test';
    expect(resolveApiKey(undefined, 'testnet')).toBe('env-test');

    expect(resolveApiKey('flag-test', 'testnet')).toBe('flag-test');
  });

  it('returns undefined on local when no local key is set, ignoring mainnet credentials', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    saveConfig({ apiKey: 'mainnet-cfg' });
    expect(resolveApiKey(undefined, 'local')).toBeUndefined();

    saveConfig({ apiKey: 'mainnet-cfg', apiKeyLocal: 'cfg-local' });
    expect(resolveApiKey(undefined, 'local')).toBe('cfg-local');

    process.env.BITBADGES_API_KEY_LOCAL = 'env-local';
    expect(resolveApiKey(undefined, 'local')).toBe('env-local');
  });

  it('honors persisted config.network=testnet when network argument is omitted', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-secret';
    saveConfig({ apiKey: 'mainnet-cfg', network: 'testnet' });
    expect(resolveApiKey()).toBeUndefined();

    saveConfig({ apiKey: 'mainnet-cfg', apiKeyTestnet: 'cfg-test', network: 'testnet' });
    expect(resolveApiKey()).toBe('cfg-test');
  });

  it('infers mainnet, testnet, and local networks from canonical URLs without matching spoofed hosts', () => {
    expect(inferNetworkFromUrl('https://api-testnet.bitbadges.io/api/v0')).toBe('testnet');
    expect(inferNetworkFromUrl('https://testnet.bitbadges.io')).toBe('testnet');
    expect(inferNetworkFromUrl('https://api.bitbadges.io/testnet')).toBe('testnet');
    expect(inferNetworkFromUrl('http://localhost:3001/api/v0')).toBe('local');
    expect(inferNetworkFromUrl('http://127.0.0.1:3001')).toBe('local');
    expect(inferNetworkFromUrl('https://api.bitbadges.io/api/v0')).toBe('mainnet');
    expect(inferNetworkFromUrl('https://bitbadges.io')).toBe('mainnet');
    expect(inferNetworkFromUrl('https://custom-proxy.example.com/api/v0')).toBeUndefined();
    expect(inferNetworkFromUrl('https://api-testnet.bitbadges.io.evil.example/api/v0')).toBeUndefined();
    expect(inferNetworkFromUrl('https://api.bitbadges.io.evil.example/api/v0')).toBeUndefined();
  });

  it('resolveTargetNetwork keeps network aligned with resolved URLs, config.url, and env overrides', () => {
    saveConfig({ network: 'testnet' });
    expect(resolveTargetNetwork({ url: 'https://api.bitbadges.io' })).toBe('mainnet');
    expect(resolveTargetNetwork({}, 'https://api.bitbadges.io/api/v0')).toBe('mainnet');

    saveConfig({ url: 'https://api-testnet.bitbadges.io' });
    expect(resolveTargetNetwork({})).toBe('testnet');
    expect(resolveApiKey()).toBeUndefined();

    saveConfig({ url: 'http://localhost:3001' });
    expect(resolveTargetNetwork({})).toBe('local');

    saveConfig({});
    expect(resolveTargetNetwork({ url: 'https://api-testnet.bitbadges.io', mainnet: true })).toBe('testnet');

    process.env.BITBADGES_API_URL = 'http://localhost:3001';
    expect(resolveTargetNetwork({ mainnet: true }, undefined, { envUrlWinsOverFlags: true })).toBe('local');
    expect(resolveTargetNetwork({ mainnet: true }, undefined, { envUrlWinsOverFlags: false })).toBe('mainnet');
    expect(resolveTargetNetwork({ url: 'https://custom-proxy.example.com' })).toBe('mainnet');
  });
});

describe('apiRequest keyless requests & ERR_INVALID_API_KEY handling (BB-580)', () => {
  let server: http.Server;
  let baseUrl: string;
  let seenHeaders: http.IncomingHttpHeaders[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seenHeaders.push(req.headers);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/collection/7' && !req.headers['x-api-key']) {
        res.statusCode = 200;
        res.end(JSON.stringify({ collection: { collectionId: '7' } }));
        return;
      }
      if (req.headers['x-api-key'] === 'foreign-mainnet-key') {
        res.statusCode = 401;
        res.end(
          JSON.stringify({
            errorMessage: 'Invalid `x-api-key` header. Verify your API key or create a new one at https://bitbadges.io/developer.',
            errorCode: 'ERR_INVALID_API_KEY'
          })
        );
        return;
      }
      res.statusCode = 401;
      res.end(JSON.stringify({ errorMessage: 'Not authenticated' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    seenHeaders = [];
  });

  it('omits x-api-key header when apiKey is undefined so keyless public reads succeed', async () => {
    const res = await apiRequest({ method: 'GET', path: '/collection/7', apiKey: undefined, baseUrl });
    expect(res).toEqual({ collection: { collectionId: '7' } });
    expect(seenHeaders).toHaveLength(1);
    expect('x-api-key' in seenHeaders[0]).toBe(false);
  });

  it('classifies 401 ERR_INVALID_API_KEY as invalid_api_key without a session login hint', async () => {
    await expect(
      apiRequest({ method: 'GET', path: '/collection/7', apiKey: 'foreign-mainnet-key', baseUrl })
    ).rejects.toMatchObject({
      status: 401,
      code: 'invalid_api_key',
      hint: expect.not.stringMatching(/auth login/)
    });
  });
});
