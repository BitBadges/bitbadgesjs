import * as http from 'node:http';
import { apiRequest, classifyAuthFailure, classifyQuotaFailure } from './api-client.js';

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
