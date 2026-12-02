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
});
