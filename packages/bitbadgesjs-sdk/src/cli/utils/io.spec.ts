/**
 * Tests for io.ts — readJsonInput + network/url resolution.
 *
 * Covers:
 *   - readJsonInput (file / @file / inline JSON / stdin not tested here)
 *   - resolveNetwork (precedence)
 *   - getApiUrl (precedence, including --url override, env var, network shortcuts)
 *   - getApiKeyForNetwork (env > network-scoped config > default config)
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  readJsonInput,
  resolveNetwork,
  resolveEffectiveNetwork,
  requiresApiKeyForNetwork,
  getApiUrl,
  getApiKeyForNetwork
} from './io.js';
import { saveConfig } from './config.js';

// Isolate the config dir so tests don't poison the real config.
const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
const ORIG_API_URL = process.env.BITBADGES_API_URL;
const ORIG_API_KEY = process.env.BITBADGES_API_KEY;
const ORIG_API_KEY_TESTNET = process.env.BITBADGES_API_KEY_TESTNET;
const ORIG_API_KEY_LOCAL = process.env.BITBADGES_API_KEY_LOCAL;

beforeEach(() => {
  const tmp = path.join(os.tmpdir(), `bb-iotest-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(tmp, { recursive: true });
  process.env.BITBADGES_CONFIG_DIR = tmp;
  delete process.env.BITBADGES_API_URL;
  delete process.env.BITBADGES_API_KEY;
  delete process.env.BITBADGES_API_KEY_TESTNET;
  delete process.env.BITBADGES_API_KEY_LOCAL;
});

afterAll(() => {
  if (ORIG_CFG_DIR === undefined) delete process.env.BITBADGES_CONFIG_DIR;
  else process.env.BITBADGES_CONFIG_DIR = ORIG_CFG_DIR;
  if (ORIG_API_URL === undefined) delete process.env.BITBADGES_API_URL;
  else process.env.BITBADGES_API_URL = ORIG_API_URL;
  if (ORIG_API_KEY === undefined) delete process.env.BITBADGES_API_KEY;
  else process.env.BITBADGES_API_KEY = ORIG_API_KEY;
  if (ORIG_API_KEY_TESTNET === undefined) delete process.env.BITBADGES_API_KEY_TESTNET;
  else process.env.BITBADGES_API_KEY_TESTNET = ORIG_API_KEY_TESTNET;
  if (ORIG_API_KEY_LOCAL === undefined) delete process.env.BITBADGES_API_KEY_LOCAL;
  else process.env.BITBADGES_API_KEY_LOCAL = ORIG_API_KEY_LOCAL;
});

describe('readJsonInput', () => {
  it('parses inline JSON object', () => {
    expect(readJsonInput('{"a":1}')).toEqual({ a: 1 });
  });

  it('parses inline JSON array', () => {
    expect(readJsonInput('[1,2,3]')).toEqual([1, 2, 3]);
  });

  it('reads from a file path', () => {
    const tmp = path.join(os.tmpdir(), `io-${crypto.randomBytes(4).toString('hex')}.json`);
    fs.writeFileSync(tmp, JSON.stringify({ from: 'file' }));
    expect(readJsonInput(tmp)).toEqual({ from: 'file' });
    fs.unlinkSync(tmp);
  });

  it('strips leading @ from file path', () => {
    const tmp = path.join(os.tmpdir(), `io-${crypto.randomBytes(4).toString('hex')}.json`);
    fs.writeFileSync(tmp, JSON.stringify({ at: true }));
    expect(readJsonInput('@' + tmp)).toEqual({ at: true });
    fs.unlinkSync(tmp);
  });

  it('throws when file does not exist', () => {
    expect(() => readJsonInput('/nonexistent/path.json')).toThrow(/File not found/);
  });

  it('throws on malformed JSON', () => {
    expect(() => readJsonInput('{not valid')).toThrow(/Failed to parse JSON/);
  });
});

describe('resolveNetwork', () => {
  it('--network wins over everything', () => {
    expect(resolveNetwork({ network: 'testnet', local: true, mainnet: true })).toBe('testnet');
  });

  it('--local picks local', () => {
    expect(resolveNetwork({ local: true })).toBe('local');
  });

  it('--testnet picks testnet', () => {
    expect(resolveNetwork({ testnet: true })).toBe('testnet');
  });

  it('--mainnet picks mainnet', () => {
    expect(resolveNetwork({ mainnet: true })).toBe('mainnet');
  });

  it('--local > --testnet > --mainnet', () => {
    expect(resolveNetwork({ local: true, testnet: true, mainnet: true })).toBe('local');
    expect(resolveNetwork({ testnet: true, mainnet: true })).toBe('testnet');
  });

  it('default is mainnet', () => {
    expect(resolveNetwork({})).toBe('mainnet');
  });

  it('inherits persisted config.network and config.url when no flag is passed', () => {
    saveConfig({ network: 'testnet' });
    expect(resolveNetwork({})).toBe('testnet');
    expect(resolveEffectiveNetwork({})).toBe('testnet');

    saveConfig({ network: 'local' });
    expect(resolveNetwork({})).toBe('local');
    expect(resolveEffectiveNetwork({})).toBe('local');

    saveConfig({ url: 'https://api-testnet.bitbadges.io' });
    expect(resolveNetwork({})).toBe('testnet');

    // Explicit --mainnet / --network mainnet still overrides persisted config
    saveConfig({ network: 'testnet', url: 'https://api-testnet.bitbadges.io' });
    expect(resolveNetwork({ mainnet: true })).toBe('mainnet');
    expect(resolveNetwork({ network: 'mainnet' })).toBe('mainnet');
  });

  it('resolves BITBADGES_API_URL and --url to their canonical network', () => {
    process.env.BITBADGES_API_URL = 'https://api-testnet.bitbadges.io';
    expect(resolveNetwork({})).toBe('testnet');
    expect(resolveEffectiveNetwork({})).toBe('testnet');

    process.env.BITBADGES_API_URL = 'http://localhost:3001';
    expect(resolveNetwork({})).toBe('local');
    expect(resolveEffectiveNetwork({})).toBe('local');
    delete process.env.BITBADGES_API_URL;

    expect(resolveNetwork({ url: 'https://api-testnet.bitbadges.io' })).toBe('testnet');
    expect(resolveNetwork({ url: 'http://localhost:3001' })).toBe('local');
  });
});

describe('getApiUrl', () => {
  it('--url wins over everything', () => {
    expect(getApiUrl({ url: 'http://custom', local: true })).toBe('http://custom');
  });

  it('BITBADGES_API_URL env var wins over network', () => {
    process.env.BITBADGES_API_URL = 'http://from-env';
    expect(getApiUrl({ local: true })).toBe('http://from-env');
  });

  it('--local returns localhost:3001', () => {
    expect(getApiUrl({ local: true })).toBe('http://localhost:3001');
  });

  it('--testnet returns the testnet URL without needing BITBADGES_TESTNET_OFFLINE override', () => {
    const prior = process.env.BITBADGES_TESTNET_OFFLINE;
    delete process.env.BITBADGES_TESTNET_OFFLINE;
    try {
      expect(getApiUrl({ testnet: true })).toBe('https://api-testnet.bitbadges.io');
    } finally {
      if (prior === undefined) delete process.env.BITBADGES_TESTNET_OFFLINE;
      else process.env.BITBADGES_TESTNET_OFFLINE = prior;
    }
  });

  it('default mainnet URL', () => {
    expect(getApiUrl({})).toBe('https://api.bitbadges.io');
  });

  it('config url is used when no flag/env is set', () => {
    saveConfig({ url: 'http://config-url/api/v0' });
    // mainnet branch consults config; the /api/v0 suffix is stripped.
    expect(getApiUrl({})).toBe('http://config-url');
  });

  it.each([
    'https://api-testnet.bitbadges.io',
    'https://api-testnet.bitbadges.io/',
    'https://api-testnet.bitbadges.io/api/v0',
    'https://api-testnet.bitbadges.io/api/v0/'
  ])('normalizes --url %s to bare root without /api/v0 or trailing slash (BB-526)', (url) => {
    expect(getApiUrl({ url })).toBe('https://api-testnet.bitbadges.io');
  });

  it.each([
    'https://api-testnet.bitbadges.io',
    'https://api-testnet.bitbadges.io/',
    'https://api-testnet.bitbadges.io/api/v0',
    'https://api-testnet.bitbadges.io/api/v0/'
  ])('normalizes BITBADGES_API_URL=%s to bare root without /api/v0 or trailing slash (BB-526)', (envUrl) => {
    process.env.BITBADGES_API_URL = envUrl;
    expect(getApiUrl({})).toBe('https://api-testnet.bitbadges.io');
  });

  it('strips trailing slash and /api/v0/ from config.url (BB-526)', () => {
    saveConfig({ url: 'https://api-testnet.bitbadges.io/api/v0/' });
    expect(getApiUrl({})).toBe('https://api-testnet.bitbadges.io');
  });

  it('explicit --mainnet overrides persisted config.network and config.url', () => {
    saveConfig({ network: 'testnet', url: 'https://api-testnet.bitbadges.io' });
    expect(getApiUrl({ mainnet: true })).toBe('https://api.bitbadges.io');
    expect(getApiUrl({ network: 'mainnet' })).toBe('https://api.bitbadges.io');
  });

  it('resolves config.network to its canonical URL and preserves custom config.url alongside config.network', () => {
    saveConfig({ network: 'testnet' });
    expect(getApiUrl({})).toBe('https://api-testnet.bitbadges.io');

    saveConfig({ network: 'local' });
    expect(getApiUrl({})).toBe('http://localhost:3001');

    saveConfig({ network: 'testnet', url: 'http://custom-testnet-proxy/api/v0' });
    expect(getApiUrl({})).toBe('http://custom-testnet-proxy');
    expect(resolveNetwork({})).toBe('testnet');
  });
});

describe('getApiKeyForNetwork', () => {
  it('env var wins over config on mainnet', () => {
    process.env.BITBADGES_API_KEY = 'env-key';
    saveConfig({ apiKey: 'config-key' });
    expect(getApiKeyForNetwork({})).toBe('env-key');
  });

  it('uses network-scoped env var and config key on testnet and local', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-env';
    saveConfig({ apiKey: 'default', apiKeyTestnet: 'tk', apiKeyLocal: 'lk' });
    expect(getApiKeyForNetwork({ local: true })).toBe('lk');
    expect(getApiKeyForNetwork({ testnet: true })).toBe('tk');

    process.env.BITBADGES_API_KEY_TESTNET = 'testnet-env';
    process.env.BITBADGES_API_KEY_LOCAL = 'local-env';
    expect(getApiKeyForNetwork({ testnet: true })).toBe('testnet-env');
    expect(getApiKeyForNetwork({ local: true })).toBe('local-env');
  });

  it('does not leak mainnet BITBADGES_API_KEY or config.apiKey to testnet or local (BB-580)', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-env';
    saveConfig({ apiKey: 'default' });
    expect(getApiKeyForNetwork({})).toBe('mainnet-env');
    expect(getApiKeyForNetwork({ testnet: true })).toBeUndefined();
    expect(getApiKeyForNetwork({ local: true })).toBeUndefined();
    expect(getApiKeyForNetwork({ url: 'https://api-testnet.bitbadges.io' })).toBeUndefined();
    expect(getApiKeyForNetwork({ testnet: true, apiKey: 'explicit-tk' })).toBe('explicit-tk');
  });

  it('returns undefined when nothing is configured', () => {
    expect(getApiKeyForNetwork({})).toBeUndefined();
  });

  it('aligns API-key isolation with getApiUrl for config.url, BITBADGES_API_URL, and conflicting flags', () => {
    process.env.BITBADGES_API_KEY = 'mainnet-env';
    saveConfig({ url: 'https://api-testnet.bitbadges.io', apiKey: 'mainnet-cfg' });
    expect(resolveEffectiveNetwork({})).toBe('testnet');
    expect(getApiKeyForNetwork({})).toBeUndefined();

    saveConfig({ url: 'http://localhost:3001', apiKey: 'mainnet-cfg' });
    expect(resolveEffectiveNetwork({})).toBe('local');
    expect(getApiKeyForNetwork({})).toBeUndefined();

    // --url wins over --mainnet in getApiUrl -> never send mainnet key to testnet URL
    saveConfig({});
    expect(getApiKeyForNetwork({ url: 'https://api-testnet.bitbadges.io', mainnet: true })).toBeUndefined();

    // BITBADGES_API_URL wins over --mainnet in getApiUrl -> never send mainnet key to localhost
    process.env.BITBADGES_API_URL = 'http://localhost:3001';
    expect(getApiUrl({ mainnet: true })).toBe('http://localhost:3001');
    expect(getApiKeyForNetwork({ mainnet: true })).toBeUndefined();
    delete process.env.BITBADGES_API_URL;

    // Canonical mainnet --url overrides persisted config.network=testnet
    saveConfig({ network: 'testnet', apiKeyTestnet: 'tk' });
    expect(resolveEffectiveNetwork({ url: 'https://api.bitbadges.io' })).toBe('mainnet');
    expect(getApiKeyForNetwork({ url: 'https://api.bitbadges.io' })).toBe('mainnet-env');
  });
});

describe('requiresApiKeyForNetwork', () => {
  it('allows keyless requests when testnet or local is configured via config or env var', () => {
    saveConfig({ network: 'testnet' });
    expect(requiresApiKeyForNetwork({})).toBe(false);
    expect(requiresApiKeyForNetwork({ mainnet: true })).toBe(true);
    expect(requiresApiKeyForNetwork({ url: 'https://api.bitbadges.io' })).toBe(true);

    saveConfig({ url: 'https://api-testnet.bitbadges.io' });
    expect(requiresApiKeyForNetwork({})).toBe(false);

    saveConfig({});
    process.env.BITBADGES_API_URL = 'https://api-testnet.bitbadges.io';
    expect(requiresApiKeyForNetwork({})).toBe(false);
    process.env.BITBADGES_API_URL = 'http://localhost:3001';
    expect(requiresApiKeyForNetwork({})).toBe(false);
  });
});
