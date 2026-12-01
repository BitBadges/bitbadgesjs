import * as http from 'node:http';
import { apiRequest, classifyAuthFailure } from './api-client.js';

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
