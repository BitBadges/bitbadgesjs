/**
 * BB-425 leftovers: `bb simulate`, the `bb account all` aggregate and
 * `bb explain <id>` report indexer 429 / 402 (and a rejected key) with the
 * same rate_limited / payment_required / invalid_api_key codes and hints as
 * `bb api …`, and `bb account all` stops after a quota failure instead of
 * firing every remaining section into the limit.
 */
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { classifySimulateFailure } from './simulate.js';

const cliTs = path.resolve(__dirname, '../index.ts');

async function runCli(args: string[]): Promise<{ status: number | null; stdout: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-quota-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('bun', [cliTs, ...args], {
        env: { PATH: process.env.PATH, HOME: home, BITBADGES_CONFIG_DIR: home, BB_QUIET: '1' }
      });
      let stdout = '';
      child.stdout.on('data', (c) => (stdout += String(c)));
      child.on('error', reject);
      child.on('close', (code) => resolve({ status: code, stdout }));
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

async function withServer(
  status: number,
  body: object,
  headers: Record<string, string>,
  fn: (url: string, hits: () => number) => Promise<void>
) {
  let n = 0;
  const server = http.createServer((req, res) => {
    n++;
    req.resume();
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await fn(`http://127.0.0.1:${port}`, () => n);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const ADDR = 'bb1kj9kt5y64n5a8677fhjqnmcc24ht2vy9atmdls';

describe('classifySimulateFailure', () => {
  it('maps API Error 429 / 402 to rate_limited / payment_required', () => {
    expect(classifySimulateFailure('API Error 429: {"errorMessage":"Too many requests"}').code).toBe('rate_limited');
    const p = classifySimulateFailure('API Error 402: {"errorMessage":"Insufficient API credits"}');
    expect(p.code).toBe('payment_required');
    expect(p.hint).toMatch(/Retrying will not help/);
  });
  it('maps a rejected key to invalid_api_key and a missing key to missing_api_key', () => {
    expect(classifySimulateFailure('API Error 401: {"errorMessage":"Invalid API key"}').code).toBe('invalid_api_key');
    expect(
      classifySimulateFailure(
        'API Error 401: {"errorMessage":"Invalid `x-api-key` header.","errorCode":"ERR_INVALID_API_KEY"}'
      ).code
    ).toBe('invalid_api_key');
    expect(classifySimulateFailure('API Error 401: Unauthorized').code).toBe('missing_api_key');
  });
  it('keeps simulation_failed for real tx failures', () => {
    const r = classifySimulateFailure('failed to execute message; insufficient funds');
    expect(r.code).toBe('simulation_failed');
    expect(r.hint).toMatch(/bb check/);
  });
});

describe('bb account all quota handling', () => {
  it('429: one request, then skips the rest, with a top-level hint', async () => {
    await withServer(429, { errorMessage: 'Too many requests' }, { 'Retry-After': '7' }, async (url, hits) => {
      const res = await runCli(['account', 'all', '--address', ADDR, '--url', url, '--api-key', 'k', '--condensed']);
      expect(res.status).toBe(1);
      const env = JSON.parse(res.stdout);
      expect(env.ok).toBe(false);
      expect(env.error.code).toBe('rate_limited');
      expect(env.hint).toMatch(/Wait 7s/);
      expect(hits()).toBe(1);
    });
  }, 30_000);
  it('402: payment_required with hint', async () => {
    await withServer(402, { errorMessage: 'Insufficient API credits' }, {}, async (url, hits) => {
      const res = await runCli(['account', 'all', '--address', ADDR, '--url', url, '--api-key', 'k', '--condensed']);
      const env = JSON.parse(res.stdout);
      expect(env.error.code).toBe('payment_required');
      expect(env.hint).toMatch(/402/);
      expect(hits()).toBe(1);
    });
  }, 30_000);
  it('a non-quota failure still fetches every section', async () => {
    await withServer(500, { errorMessage: 'boom' }, {}, async (url, hits) => {
      await runCli(['account', 'all', '--address', ADDR, '--url', url, '--api-key', 'k', '--condensed']);
      expect(hits()).toBeGreaterThanOrEqual(10); // one request per leaf section, same as before
    });
  }, 30_000);
});

describe('bb explain <id> quota / rejected-key hints', () => {
  it('429 -> rate_limited with Retry-After in the hint', async () => {
    await withServer(429, { errorMessage: 'Too many requests' }, { 'Retry-After': '7' }, async (url) => {
      const res = await runCli(['explain', '1', '--url', url, '--api-key', 'k']);
      expect(res.status).toBe(2);
      const env = JSON.parse(res.stdout);
      expect(env.error.code).toBe('rate_limited');
      expect(env.hint).toMatch(/Wait 7s/);
    });
  }, 30_000);
  it('402 -> payment_required', async () => {
    await withServer(402, { errorMessage: 'Insufficient API credits' }, {}, async (url) => {
      const env = JSON.parse((await runCli(['explain', '1', '--url', url, '--api-key', 'k'])).stdout);
      expect(env.error.code).toBe('payment_required');
    });
  }, 30_000);
  it('401 Invalid API key with a key set -> invalid_api_key, not "Set BITBADGES_API_KEY"', async () => {
    await withServer(401, { errorMessage: 'Invalid API key' }, {}, async (url) => {
      const env = JSON.parse((await runCli(['explain', '1', '--url', url, '--api-key', 'bad'])).stdout);
      expect(env.error.code).toBe('invalid_api_key');
      expect(env.hint).toMatch(/rejected the API key/);
      expect(env.hint).not.toMatch(/^Set BITBADGES_API_KEY/);
    });
  }, 30_000);
});
