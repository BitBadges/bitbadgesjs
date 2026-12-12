import http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import util from 'node:util';

import { attachScopedApiKey, REDACTED_API_KEY, redactErrorHeaders } from './axiosApiKey.js';

const KEY = 'bb-test-api-key-9f3c2a7e';

/**
 * Stand-ins shaped like the Node transport objects an axios error references
 * (class names match what Node and follow-redirects use). The key sits in the
 * places a pooled, previously keyed TLS connection retains it.
 */
class Writable {
  _options = { headers: Object.assign(Object.create(null), { Accept: '*/*', 'x-api-key': KEY }) };
}
class TLSSocket {
  constructor() {
    (this as any)[Symbol('connect-options')] = {
      host: 'api.example.test',
      headers: Object.assign(Object.create(null), { Accept: '*/*', 'x-api-key': KEY })
    };
    (this as any)[Symbol('axios.http.currentReq')] = new Writable();
  }
}
class Agent {
  sockets: Record<string, unknown[]> = {};
  freeSockets: Record<string, unknown[]> = { 'api.example.test:443:::::::::::::::::::::': [new TLSSocket()] };
}
class ClientRequest {
  agent = new Agent();
  socket = new TLSSocket();
  _header = `GET /api/v0/status HTTP/1.1\r\nx-api-key: ${KEY}\r\nHost: api.example.test\r\n\r\n`;
  _options = { headers: Object.assign(Object.create(null), { 'x-api-key': KEY }) };
  constructor() {
    (this as any)[Symbol('kOutHeaders')] = Object.assign(Object.create(null), {
      'x-api-key': ['x-api-key', KEY],
      host: ['Host', 'api.example.test']
    });
  }
}

function instanceWith(adapter: (config: InternalAxiosRequestConfig) => Promise<any>) {
  const instance = axios.create({ headers: { 'x-api-key': KEY } });
  instance.defaults.adapter = adapter;
  attachScopedApiKey(instance, { apiKey: KEY, apiBaseUrl: 'https://api.example.test' });
  return instance;
}

function everywhere(value: unknown): string {
  return [
    util.inspect(value, { depth: 10 }),
    util.inspect(value, { depth: null, showHidden: true }),
    JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
  ].join('\n');
}

describe('API key redaction on transport state', () => {
  it('keeps the key out of an error inspected at depth 10', async () => {
    const instance = instanceWith(async (config) => {
      const request = new ClientRequest();
      const error = new AxiosError('Request failed with status code 502', AxiosError.ERR_BAD_RESPONSE, config, request);
      error.response = { status: 502, statusText: 'Bad Gateway', data: { message: 'bad' }, headers: {}, config, request };
      throw error;
    });

    let thrown: any;
    try {
      await instance.get('https://api.example.test/api/v0/status');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeDefined();
    expect(util.inspect(thrown, { depth: 10 })).not.toContain(KEY);
    expect(everywhere(thrown)).not.toContain(KEY);
    expect(everywhere(thrown.response)).not.toContain(KEY);
    expect(thrown.request._header).toContain(`x-api-key: ${REDACTED_API_KEY}`);
    // Non-credential state is untouched.
    expect(thrown.request._header).toContain('Host: api.example.test');
    expect(thrown.response.data).toEqual({ message: 'bad' });
  });

  it('keeps the key out of the pooled connections an error from another request can reach', () => {
    const error = new AxiosError('socket hang up', AxiosError.ERR_NETWORK, undefined, new ClientRequest());
    redactErrorHeaders(error, [KEY]);

    expect(everywhere(error)).not.toContain(KEY);
    const pooled: any = Object.values((error.request as any).agent.freeSockets)[0];
    const [connectOptions] = Object.getOwnPropertySymbols(pooled[0]).map((symbol) => pooled[0][symbol]);
    expect(connectOptions.host).toBe('api.example.test');
    expect(connectOptions.headers.Accept).toBe('*/*');
    expect(connectOptions.headers['x-api-key']).toBe(REDACTED_API_KEY);
  });

  it('keeps the key out of a successful response object, leaving data and config as received', async () => {
    const instance = instanceWith(async (config) => ({
      status: 200,
      statusText: 'OK',
      data: { echoed: 'plain body', n: 1 },
      headers: {},
      config,
      request: new ClientRequest()
    }));

    const response = await instance.get('https://api.example.test/api/v0/status');

    expect(util.inspect(response.request, { depth: 10 })).not.toContain(KEY);
    expect(everywhere(response.request)).not.toContain(KEY);
    expect(response.data).toEqual({ echoed: 'plain body', n: 1 });
    expect(response.status).toBe(200);
    expect((response.config.headers as any).get('x-api-key')).toBe(KEY);
  });

  it('does nothing to a response whose request is not a Node transport object', async () => {
    const request = { responseURL: 'https://api.example.test/api/v0/status', note: KEY };
    const instance = instanceWith(async (config) => ({ status: 200, statusText: 'OK', data: {}, headers: {}, config, request }));

    const response = await instance.get('https://api.example.test/api/v0/status');

    expect(response.request).toBe(request);
    expect(request.note).toBe(KEY);
  });

  it('does not throw on cyclic or unreadable transport state', () => {
    const request: any = new ClientRequest();
    request.self = request;
    Object.defineProperty(request, 'broken', {
      enumerable: true,
      get() {
        throw new Error('nope');
      }
    });
    (request.agent as any).freeSockets = { host: [null, 1, 'x', new TLSSocket()] };
    const error = new AxiosError('boom', AxiosError.ERR_NETWORK, undefined, request);

    expect(() => redactErrorHeaders(error, [KEY])).not.toThrow();
    expect(util.inspect(error, { depth: 10 })).not.toContain(KEY);
  });

  it('redacts accessToken, access-token, authorization, cookie, and x-api-key in headers, properties, and raw text (SDK-H1)', () => {
    const ACCESS_TOKEN = 'bb-secret-access-token-88a1c3f9';
    const COOKIE_VAL = 'session=secret-cookie-12345678';
    const error: any = new AxiosError('Request failed with status code 401', AxiosError.ERR_BAD_REQUEST);
    error.accessToken = ACCESS_TOKEN;
    error.config = {
      url: 'https://api.example.test/api/v0/auth',
      accessToken: ACCESS_TOKEN,
      headers: {
        'x-api-key': KEY,
        Authorization: `Bearer ${ACCESS_TOKEN}`,
        Cookie: COOKIE_VAL,
        'access-token': ACCESS_TOKEN,
        'x-access-token': ACCESS_TOKEN,
        accessToken: ACCESS_TOKEN,
        'x-safe': 'keep-me'
      }
    };
    error.request = {
      _header:
        `GET /api/v0/auth HTTP/1.1\r\n` +
        `x-api-key: ${KEY}\r\n` +
        `Authorization: Bearer ${ACCESS_TOKEN}\r\n` +
        `Cookie: ${COOKIE_VAL}\r\n` +
        `access-token: ${ACCESS_TOKEN}\r\n` +
        `accessToken: ${ACCESS_TOKEN}\r\n`
    };

    redactErrorHeaders(error, [KEY]);

    const dumped = everywhere(error);
    expect(dumped).not.toContain(KEY);
    expect(dumped).not.toContain(ACCESS_TOKEN);
    expect(dumped).not.toContain(COOKIE_VAL);
    expect(error.accessToken).toBe(REDACTED_API_KEY);
    expect(error.config.accessToken).toBe(REDACTED_API_KEY);
    expect(error.config.headers['x-api-key']).toBe(REDACTED_API_KEY);
    expect(error.config.headers.Authorization).toBe(REDACTED_API_KEY);
    expect(error.config.headers.Cookie).toBe(REDACTED_API_KEY);
    expect(error.config.headers['access-token']).toBe(REDACTED_API_KEY);
    expect(error.config.headers['x-access-token']).toBe(REDACTED_API_KEY);
    expect(error.config.headers.accessToken).toBe(REDACTED_API_KEY);
    expect(error.config.headers['x-safe']).toBe('keep-me');
  });
});

describe('SDK-H1 — foreign host & cross-origin redirect credential isolation', () => {
  const BEARER = 'bb-bearer-secret-99887766';
  const COOKIE = 'bb_session=secret-cookie-value';

  it('strips x-api-key, Authorization, Cookie, access-token and forces withCredentials=false on foreign hosts', async () => {
    const instance = axios.create({
      withCredentials: true,
      headers: {
        'x-api-key': KEY,
        Authorization: `Bearer ${BEARER}`,
        Cookie: COOKIE,
        'access-token': BEARER
      }
    });
    const captured: Array<{
      url?: string;
      withCredentials?: boolean;
      apiKey?: unknown;
      authorization?: unknown;
      cookie?: unknown;
      accessToken?: unknown;
    }> = [];
    instance.defaults.adapter = async (config) => {
      const h: any = config.headers;
      const read = (name: string) => (typeof h?.get === 'function' ? h.get(name) : h?.[name]);
      captured.push({
        url: config.url,
        withCredentials: config.withCredentials,
        apiKey: read('x-api-key'),
        authorization: read('authorization'),
        cookie: read('cookie'),
        accessToken: read('access-token')
      });
      return { status: 200, statusText: 'OK', data: {}, headers: {}, config };
    };
    attachScopedApiKey(instance, {
      apiKey: KEY,
      apiBaseUrl: 'https://api.bitbadges.io',
      getSecrets: () => [BEARER]
    });

    await instance.get('https://api.bitbadges.io/api/v0/status');
    await instance.get('https://evil.example.com/steal');
    await instance.get('http://api.bitbadges.io/downgrade');

    // Allowed BitBadges host preserves credentials & withCredentials
    expect(captured[0]).toEqual({
      url: 'https://api.bitbadges.io/api/v0/status',
      withCredentials: true,
      apiKey: KEY,
      authorization: `Bearer ${BEARER}`,
      cookie: COOKIE,
      accessToken: BEARER
    });
    // Foreign host and scheme downgrade strip all credentials and force withCredentials=false
    for (const req of [captured[1], captured[2]]) {
      expect(req.withCredentials).toBe(false);
      expect(req.apiKey).toBeUndefined();
      expect(req.authorization).toBeUndefined();
      expect(req.cookie).toBeUndefined();
      expect(req.accessToken).toBeUndefined();
    }
  });

  it('strips x-api-key, Authorization, Cookie, and access-token on real cross-origin HTTP 302 redirects while preserving same-origin redirects', async () => {
    const foreignReceived: http.IncomingHttpHeaders[] = [];
    const sameOriginReceived: http.IncomingHttpHeaders[] = [];
    let foreignUrl = '';

    const foreignServer = http.createServer((req, res) => {
      foreignReceived.push({ ...req.headers });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const apiServer = http.createServer((req, res) => {
      if (req.url === '/redirect-foreign') {
        res.writeHead(302, { Location: `${foreignUrl}/landed` });
        res.end();
        return;
      }
      if (req.url === '/redirect-same') {
        res.writeHead(302, { Location: '/same-target' });
        res.end();
        return;
      }
      sameOriginReceived.push({ ...req.headers });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    await new Promise<void>((resolve) => foreignServer.listen(0, '127.0.0.1', resolve));
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
    try {
      const foreignPort = (foreignServer.address() as AddressInfo).port;
      const apiPort = (apiServer.address() as AddressInfo).port;
      foreignUrl = `http://127.0.0.1:${foreignPort}`;
      const apiBaseUrl = `http://127.0.0.1:${apiPort}`;

      const instance = axios.create({
        headers: {
          'x-api-key': KEY,
          Authorization: `Bearer ${BEARER}`,
          Cookie: COOKIE,
          'access-token': BEARER
        }
      });
      attachScopedApiKey(instance, { apiKey: KEY, apiBaseUrl });

      await instance.get(`${apiBaseUrl}/redirect-foreign`);
      expect(foreignReceived).toHaveLength(1);
      expect(foreignReceived[0]['x-api-key']).toBeUndefined();
      expect(foreignReceived[0]['authorization']).toBeUndefined();
      expect(foreignReceived[0]['cookie']).toBeUndefined();
      expect(foreignReceived[0]['access-token']).toBeUndefined();

      await instance.get(`${apiBaseUrl}/redirect-same`);
      expect(sameOriginReceived).toHaveLength(1);
      expect(sameOriginReceived[0]['x-api-key']).toBe(KEY);
    } finally {
      await new Promise<void>((resolve) => foreignServer.close(() => resolve()));
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    }
  });
});
