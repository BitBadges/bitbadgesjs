/**
 * simulate.ts coverage (ticket 0430) — previously zero specs anywhere.
 * ensureTxWrapper is the load-bearing input-normalization helper; the
 * command surface guards flag drift. Network paths are integration
 * territory (no runCli in unit specs, per project convention).
 */

import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { simulateCommand, ensureTxWrapper, requiresApiKey, classifySimulateFailure } from './simulate.js';
import { saveConfig } from '../utils/config.js';

describe('simulate ensureTxWrapper', () => {
  it('returns a {messages:[...]} body unchanged', () => {
    const tx = { messages: [{ typeUrl: '/x.Msg', value: { a: 1 } }], memo: 'm' };
    expect(ensureTxWrapper(tx)).toBe(tx);
  });
  it('wraps a bare {typeUrl,value} Msg into a single-message body', () => {
    const msg = { typeUrl: '/x.Msg', value: { a: 1 } };
    expect(ensureTxWrapper(msg)).toEqual({ messages: [msg] });
  });
  it('passes a non-object through untouched', () => {
    expect(ensureTxWrapper(null)).toBeNull();
    expect(ensureTxWrapper('-')).toBe('-');
    expect(ensureTxWrapper(42 as any)).toBe(42);
  });
  it('passes an object that is neither messages-shaped nor a Msg through untouched (→ shape error downstream)', () => {
    const weird = { foo: 'bar' };
    expect(ensureTxWrapper(weird)).toBe(weird);
    // typeUrl present but no value → NOT a valid Msg, passthrough
    const noValue = { typeUrl: '/x.Msg' };
    expect(ensureTxWrapper(noValue)).toBe(noValue);
  });
});

describe('simulateCommand shape', () => {
  it('takes a single <input> argument', () => {
    expect(simulateCommand.name()).toBe('simulate');
    expect((simulateCommand as any)._args.map((a: any) => a.name())).toEqual(['input']);
  });
  it('exposes the documented flags', () => {
    const flags = (simulateCommand as any).options.map((o: any) => o.long);
    for (const f of ['--creator', '--events', '--condensed', '--output-file']) {
      expect(flags).toContain(f);
    }
  });
});

describe('simulate API-key gating', () => {
  const ORIG_CFG_DIR = process.env.BITBADGES_CONFIG_DIR;
  const ORIG_API_URL = process.env.BITBADGES_API_URL;

  beforeEach(() => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-sim-gate-'));
    process.env.BITBADGES_CONFIG_DIR = tmp;
    delete process.env.BITBADGES_API_URL;
  });

  afterAll(() => {
    if (ORIG_CFG_DIR === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = ORIG_CFG_DIR;
    if (ORIG_API_URL === undefined) delete process.env.BITBADGES_API_URL;
    else process.env.BITBADGES_API_URL = ORIG_API_URL;
  });

  // The local indexer serves /api/v0/simulate without an API key, and the
  // command's own error text tells the user to "pass --network local".
  // Gating local on a key made that advice a dead end: following it produced
  // the same error, which an agent cannot recover from.
  it('does not require a key on local', () => {
    expect(requiresApiKey({ network: 'local' })).toBe(false);
    expect(requiresApiKey({ local: true })).toBe(false);
  });

  it('does not require a key when --url points at a local indexer', () => {
    expect(requiresApiKey({ url: 'http://localhost:3001' })).toBe(false);
    expect(requiresApiKey({ url: 'http://127.0.0.1:3001' })).toBe(false);
  });

  it('does not require a key on testnet (BB-580)', () => {
    expect(requiresApiKey({ network: 'testnet' })).toBe(false);
    expect(requiresApiKey({ testnet: true })).toBe(false);
    expect(requiresApiKey({ url: 'https://api-testnet.bitbadges.io' })).toBe(false);
  });

  it('honors config.network, config.url, and BITBADGES_API_URL for keyless gating', () => {
    saveConfig({ network: 'testnet' });
    expect(requiresApiKey({})).toBe(false);
    expect(requiresApiKey({ mainnet: true })).toBe(true);
    expect(requiresApiKey({ url: 'https://api.bitbadges.io' })).toBe(true);

    saveConfig({ url: 'https://api-testnet.bitbadges.io' });
    expect(requiresApiKey({})).toBe(false);

    saveConfig({});
    process.env.BITBADGES_API_URL = 'https://api-testnet.bitbadges.io';
    expect(requiresApiKey({})).toBe(false);
    process.env.BITBADGES_API_URL = 'http://localhost:3001';
    expect(requiresApiKey({})).toBe(false);
  });

  it('still requires a key on mainnet', () => {
    expect(requiresApiKey({})).toBe(true);
    expect(requiresApiKey({ network: 'mainnet' })).toBe(true);
    expect(requiresApiKey({ url: 'https://api.bitbadges.io' })).toBe(true);
  });

  it('emits testnet-specific hint from classifySimulateFailure when baseUrl is testnet', () => {
    const res = classifySimulateFailure(
      'API Error 401: {"errorMessage":"Invalid `x-api-key` header.","errorCode":"ERR_INVALID_API_KEY"}',
      { baseUrl: 'https://api-testnet.bitbadges.io' }
    );
    expect(res.code).toBe('invalid_api_key');
    expect(res.hint).toMatch(/BITBADGES_API_KEY_TESTNET/);
    expect(res.hint).toMatch(/testnet\.bitbadges\.io\/developer/);
    expect(res.hint).toMatch(/keyless public reads/i);
  });
});

describe('bb simulate error envelopes (BB-296)', () => {
  const cliTs = path.resolve(__dirname, '../index.ts');

  function runSimulate(args: string[]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-simulate-test-'));
    try {
      return spawnSync('bun', [cliTs, 'simulate', ...args], {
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

  it('emits missing_api_key JSON envelope on stdout when no API key is configured on mainnet', () => {
    const res = runSimulate(['{"messages":[{"typeUrl":"/tokenization.MsgCreateCollection","value":{}}]}']);
    expect(res.status).toBe(2);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.error.code).toBe('missing_api_key');
  });

  it('emits invalid_input JSON envelope on stdout for unexpected input shape', () => {
    const res = runSimulate(['{"foo":"bar"}', '--local']);
    expect(res.status).toBe(2);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.code).toBe('invalid_input');
    expect(env.error.message).toMatch(/unexpected shape/i);
  });

  it('emits unsupported_message JSON envelope on stdout for user-level approval messages', () => {
    const res = runSimulate([
      '{"typeUrl":"/tokenization.MsgSetOutgoingApproval","value":{"creator":"bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv"}}',
      '--local'
    ]);
    expect(res.status).toBe(2);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.code).toBe('unsupported_message');
  });

  it('does not leak mainnet BITBADGES_API_KEY when simulating keyless against a local/config.url indexer', async () => {
    const seenHeaders: http.IncomingHttpHeaders[] = [];
    const server = http.createServer((req, res) => {
      seenHeaders.push(req.headers);
      req.resume();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ gas_info: { gas_used: '42000' }, result: { events: [] } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-sim-e2e-'));
    try {
      fs.writeFileSync(
        path.join(home, 'config.json'),
        JSON.stringify({ url: `http://127.0.0.1:${port}`, apiKey: 'mainnet-cfg-secret' }) + '\n'
      );
      const res = await new Promise<{ status: number | null; stdout: string }>((resolve, reject) => {
        const child = spawn(
          'bun',
          [cliTs, 'simulate', '{"messages":[{"typeUrl":"/tokenization.MsgCreateCollection","value":{}}]}'],
          {
            env: {
              PATH: process.env.PATH,
              HOME: home,
              BITBADGES_CONFIG_DIR: home,
              BITBADGES_API_KEY: 'mainnet-env-secret',
              BB_QUIET: '1'
            }
          }
        );
        let stdout = '';
        child.stdout.on('data', (c) => (stdout += String(c)));
        child.on('error', reject);
        child.on('close', (code) => resolve({ status: code, stdout }));
      });
      expect(res.status).toBe(0);
      const env = JSON.parse(res.stdout);
      expect(env.ok).toBe(true);
      expect(env.data.gasUsed).toBe('42000');
      expect(seenHeaders).toHaveLength(1);
      expect('x-api-key' in seenHeaders[0]).toBe(false);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30_000);
});
