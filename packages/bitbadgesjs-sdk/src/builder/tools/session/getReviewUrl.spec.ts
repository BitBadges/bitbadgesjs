/**
 * `get_review_url` — the last step of an agent build. Uploads the session
 * transaction to the preview endpoint (API key required except locally) and returns a SHORT link the
 * user opens to review + sign on bitbadges.io. Short on purpose: an LLM
 * relaying a multi-KB `#tx=` hash URL would corrupt it.
 */
import { handleGetReviewUrl, resolveFrontendBase } from './getReviewUrl.js';
import { getOrCreateSession, resetAllSessions, setCollectionMetadata } from '../../session/sessionState.js';

describe('handleGetReviewUrl', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };
  let calls: Array<{ url: string; init: any }> = [];

  beforeEach(() => {
    resetAllSessions();
    calls = [];
    delete process.env.BITBADGES_API_URL;
    delete process.env.BITBADGES_FRONTEND_URL;
    process.env.BITBADGES_API_KEY = 'test-key';
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, code: 'prv_a1b2c3d4', expiresAt: 1, expiresIn: '1h' }),
        text: async () => ''
      };
    });
  });
  afterAll(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  it('uploads the session tx and returns review + preview URLs for a create', async () => {
    getOrCreateSession('ses_r1', 'bb1test');
    setCollectionMetadata('ses_r1', 'Test', 'desc', 'https://x/img.png');
    const res = await handleGetReviewUrl({ sessionId: 'ses_r1', creatorAddress: 'bb1test' });
    expect(res.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.bitbadges.io/api/v0/builder/preview');
    const body = JSON.parse(calls[0].init.body);
    expect(Array.isArray(body.transaction.messages)).toBe(true);
    expect(body.transaction.messages[0].typeUrl).toMatch(/MsgCreateCollection$/);
    expect(res.code).toBe('prv_a1b2c3d4');
    expect(res.reviewUrl).toBe('https://bitbadges.io/mint/local-builder?code=prv_a1b2c3d4');
    expect(res.expiresIn).toBe('1h');
  });

  it('accepts an explicit transaction, routes updates to /update/local-builder/:id, and honors env overrides', async () => {
    process.env.BITBADGES_API_URL = 'https://api-testnet.bitbadges.io';
    process.env.BITBADGES_FRONTEND_URL = 'https://testnet.bitbadges.io/';
    const transaction = { messages: [{ typeUrl: '/tokenization.MsgUpdateCollection', value: { collectionId: '42' } }] };
    const res = await handleGetReviewUrl({ transaction });
    expect(calls[0].url).toBe('https://api-testnet.bitbadges.io/api/v0/builder/preview');
    expect(calls[0].init.headers['x-api-key']).toBeUndefined();
    expect(res.reviewUrl).toBe('https://testnet.bitbadges.io/update/local-builder/42?code=prv_a1b2c3d4');
  });

  it('infers the testnet frontend from api-testnet.bitbadges.io when no frontend override is set', async () => {
    process.env.BITBADGES_API_URL = 'https://api-testnet.bitbadges.io';
    const res = await handleGetReviewUrl({ transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] } });
    expect(res.reviewUrl).toBe('https://testnet.bitbadges.io/mint/local-builder?code=prv_a1b2c3d4');
  });

  it('infers the testnet frontend from legacy /testnet API URLs when no frontend override is set', async () => {
    process.env.BITBADGES_API_URL = 'https://api.bitbadges.io/testnet';
    const res = await handleGetReviewUrl({ transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] } });
    expect(res.reviewUrl).toBe('https://testnet.bitbadges.io/mint/local-builder?code=prv_a1b2c3d4');
  });

  it('returns a structured error when the upload fails', async () => {
    (global as any).fetch = jest.fn(async () => ({ ok: false, status: 503, text: async () => 'down', json: async () => ({}) }));
    const res = await handleGetReviewUrl({ transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] } });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/503/);
  });

  it('sends the configured API key, since the indexer gates /builder/preview', async () => {
    const res = await handleGetReviewUrl({ transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] } });
    expect(res.success).toBe(true);
    expect(calls[0].init.headers['x-api-key']).toBe('test-key');
  });

  it('explains the missing key without calling the network when no key is configured', async () => {
    delete process.env.BITBADGES_API_KEY;
    process.env.BITBADGES_CONFIG_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'bb-noconfig-'));
    const res = await handleGetReviewUrl({ transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] } });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/needs a BitBadges API key/);
    expect(calls).toHaveLength(0);
  });

  it('uploads to a local indexer without a key', async () => {
    delete process.env.BITBADGES_API_KEY;
    process.env.BITBADGES_CONFIG_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'bb-noconfig-'));
    process.env.BITBADGES_API_URL = 'http://localhost:3001';
    const res = await handleGetReviewUrl({ transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] } });
    expect(res.success).toBe(true);
    expect(calls[0].init.headers['x-api-key']).toBeUndefined();
  });

  it('rejects an empty transaction without calling the network', async () => {
    const res = await handleGetReviewUrl({ transaction: { messages: [] } });
    expect(res.success).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('allows official BitBadges origins and loopback http frontendUrl overrides', () => {
    expect(resolveFrontendBase('https://bitbadges.io/')).toBe('https://bitbadges.io');
    expect(resolveFrontendBase('https://testnet.bitbadges.io')).toBe('https://testnet.bitbadges.io');
    expect(resolveFrontendBase('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(resolveFrontendBase('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
  });

  it('rejects untrusted or unsafe frontendUrl arguments without calling the network', async () => {
    const badUrls = [
      'https://evil.example.com',
      'https://bitbadges.io.evil.com',
      'http://bitbadges.io',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://user:pass@bitbadges.io',
      'https://bitbadges.io?next=https://evil.example.com',
      'https://bitbadges.io#frag'
    ];
    for (const frontendUrl of badUrls) {
      const res = await handleGetReviewUrl({
        transaction: { messages: [{ typeUrl: '/tokenization.MsgCreateCollection', value: {} }] },
        frontendUrl
      });
      expect(res.success).toBe(false);
      expect(res.error).toBeDefined();
    }
    expect(calls).toHaveLength(0);
  });

  it('permits an explicit https BITBADGES_FRONTEND_URL opt-in while rejecting non-loopback http', () => {
    process.env.BITBADGES_FRONTEND_URL = 'https://preview.example.com/';
    expect(resolveFrontendBase()).toBe('https://preview.example.com');
    expect(resolveFrontendBase('https://preview.example.com')).toBe('https://preview.example.com');

    process.env.BITBADGES_FRONTEND_URL = 'http://preview.example.com';
    expect(() => resolveFrontendBase()).toThrow(/only https:\/\/ or http:\/\/localhost/);
  });
});
