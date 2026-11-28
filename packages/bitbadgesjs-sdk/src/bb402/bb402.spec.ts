import {
  InMemoryNonceStore,
  createBb402Challenge,
  createHmacSignature,
  createHmacSignatureVerifier,
  createStaticOwnershipChecker,
  verifyBb402Proof,
  encodeBb402AuthHeader,
  parseX402Header,
  bb402ExpressMiddleware,
  bb402FetchMiddleware,
  withMcp402Gate,
  type Bb402Requirement,
  type ExpressLikeRequest,
  type ExpressLikeResponse
} from './index.js';

const HMAC_SECRET = 'super-secret-bb402-hmac-key-for-tests';
const ALICE = 'bb1alice000000000000000000000000000000000';
const BOB_EXPIRED = 'bb1bobexpired0000000000000000000000000000';
const CHARLIE_LOW = 'bb1charlielow0000000000000000000000000000';

const BASE_TIME = 1_750_000_000_000;

const REQUIREMENT: Bb402Requirement = {
  collectionId: '42',
  tokenIds: [{ start: '1', end: '10' }],
  minBalance: '5',
  resource: '/api/pro-endpoint',
  nonceTtlMs: 60_000
};

function makeFixture(nowRef: { now: number }) {
  const nonceStore = new InMemoryNonceStore({ now: () => nowRef.now });
  const signatureVerifier = createHmacSignatureVerifier(HMAC_SECRET);
  const ownershipChecker = createStaticOwnershipChecker({
    [ALICE]: [
      {
        collectionId: '42',
        tokenId: '3',
        balance: '10',
        ownershipTimes: [{ start: String(BASE_TIME - 10_000), end: String(BASE_TIME + 3_600_000) }]
      }
    ],
    [BOB_EXPIRED]: [
      {
        collectionId: '42',
        tokenId: '3',
        balance: '10',
        ownershipTimes: [{ start: String(BASE_TIME - 100_000), end: String(BASE_TIME - 1_000) }]
      }
    ],
    [CHARLIE_LOW]: [
      {
        collectionId: '42',
        tokenId: '3',
        balance: '4',
        ownershipTimes: [{ start: String(BASE_TIME - 10_000), end: String(BASE_TIME + 3_600_000) }]
      }
    ]
  });

  return {
    requirement: REQUIREMENT,
    nonceStore,
    signatureVerifier,
    ownershipChecker,
    now: () => nowRef.now
  };
}

function makeMockExpressRes() {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let body: unknown;
  const res: ExpressLikeResponse = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    }
  };
  return {
    res,
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => body as Record<string, any>
  };
}

describe('BB-402 / MCP-402 Credential-Gated Middleware (BB-366)', () => {
  it('returns 402 challenge on missing auth, then 200 on valid credential (Express + Fetch)', async () => {
    const clock = { now: BASE_TIME };
    const opts = makeFixture(clock);

    // Express: missing auth -> 402
    const expressMw = bb402ExpressMiddleware(opts);
    const req1: ExpressLikeRequest = { headers: {}, path: '/api/pro-endpoint' };
    const mock1 = makeMockExpressRes();
    const next1 = jest.fn();
    await expressMw(req1, mock1.res, next1);
    expect(next1).not.toHaveBeenCalled();
    expect(mock1.getStatus()).toBe(402);
    expect(mock1.getHeaders()['www-authenticate']).toContain('BB-402');
    const challenge1 = mock1.getBody().challenge;
    expect(challenge1.nonce).toMatch(/^[0-9a-f]{64}$/);

    // Sign challenge & send valid proof -> 200 (next called)
    const sig1 = createHmacSignature(HMAC_SECRET, challenge1.message, ALICE);
    const req2: ExpressLikeRequest = {
      headers: {
        authorization: encodeBb402AuthHeader({ address: ALICE, nonce: challenge1.nonce, signature: sig1 })
      },
      path: '/api/pro-endpoint'
    };
    const mock2 = makeMockExpressRes();
    const next2 = jest.fn();
    await expressMw(req2, mock2.res, next2);
    expect(next2).toHaveBeenCalledTimes(1);
    expect(req2.bb402).toEqual(
      expect.objectContaining({ ok: true, method: 'bb402', address: ALICE, collectionId: '42', matchedBalance: '10' })
    );

    // Fetch middleware (Hono / Next.js / Web Standard Request/Response)
    const handler = bb402FetchMiddleware(opts, (_req, auth) => {
      return new Response(JSON.stringify({ grantedTo: auth.method === 'bb402' ? auth.address : auth.payer }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });

    const unauthResp = await handler(new Request('https://api.example.com/api/pro-endpoint'));
    expect(unauthResp.status).toBe(402);
    expect(unauthResp.headers.get('www-authenticate')).toContain('BB-402');
    const unauthJson = (await unauthResp.json()) as { challenge: { nonce: string; message: string } };

    const sig2 = createHmacSignature(HMAC_SECRET, unauthJson.challenge.message, ALICE);
    const authResp = await handler(
      new Request('https://api.example.com/api/pro-endpoint', {
        headers: {
          authorization: encodeBb402AuthHeader({ address: ALICE, nonce: unauthJson.challenge.nonce, signature: sig2 })
        }
      })
    );
    expect(authResp.status).toBe(200);
    expect(await authResp.json()).toEqual({ grantedTo: ALICE });
  });

  it('rejects replay attacks, expired nonces, invalid signatures without burning valid nonces, expired ownership, and insufficient balance', async () => {
    const clock = { now: BASE_TIME };
    const opts = makeFixture(clock);

    // 1. Issue challenge
    const ch = await createBb402Challenge(opts.requirement, opts.nonceStore, { now: opts.now });

    // Invalid signature must fail with 401 AND NOT burn the victim's nonce
    const badSig = await verifyBb402Proof(
      { address: ALICE, nonce: ch.nonce, signature: '0'.repeat(64) },
      opts
    );
    expect(badSig.ok).toBe(false);
    if (!badSig.ok) expect(badSig.code).toBe('ERR_INVALID_SIGNATURE');

    // Valid signature on the same nonce succeeds once
    const goodSig = createHmacSignature(HMAC_SECRET, ch.message, ALICE);
    const ok1 = await verifyBb402Proof({ address: ALICE, nonce: ch.nonce, signature: goodSig }, opts);
    expect(ok1.ok).toBe(true);

    // Replay of the same nonce MUST be rejected
    const replay = await verifyBb402Proof({ address: ALICE, nonce: ch.nonce, signature: goodSig }, opts);
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.status).toBe(401);
      expect(replay.code).toBe('ERR_NONCE_REPLAYED');
    }

    // 2. Expired nonce
    const chExp = await createBb402Challenge(opts.requirement, opts.nonceStore, { now: opts.now });
    const sigExp = createHmacSignature(HMAC_SECRET, chExp.message, ALICE);
    clock.now += 61_000; // past 60s TTL
    const expiredRes = await verifyBb402Proof({ address: ALICE, nonce: chExp.nonce, signature: sigExp }, opts);
    expect(expiredRes.ok).toBe(false);
    if (!expiredRes.ok) {
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.code).toBe('ERR_NONCE_EXPIRED');
    }

    // Reset clock for ownership checks
    clock.now = BASE_TIME;

    // 3. Expired ownership
    const chBob = await createBb402Challenge(opts.requirement, opts.nonceStore, { now: opts.now });
    const sigBob = createHmacSignature(HMAC_SECRET, chBob.message, BOB_EXPIRED);
    const bobRes = await verifyBb402Proof({ address: BOB_EXPIRED, nonce: chBob.nonce, signature: sigBob }, opts);
    expect(bobRes.ok).toBe(false);
    if (!bobRes.ok) {
      expect(bobRes.status).toBe(402);
      expect(bobRes.code).toBe('ERR_OWNERSHIP_EXPIRED');
    }

    // 4. Insufficient balance (owns 4, requires >= 5)
    const chCharlie = await createBb402Challenge(opts.requirement, opts.nonceStore, { now: opts.now });
    const sigCharlie = createHmacSignature(HMAC_SECRET, chCharlie.message, CHARLIE_LOW);
    const charlieRes = await verifyBb402Proof({ address: CHARLIE_LOW, nonce: chCharlie.nonce, signature: sigCharlie }, opts);
    expect(charlieRes.ok).toBe(false);
    if (!charlieRes.ok) {
      expect(charlieRes.status).toBe(402);
      expect(charlieRes.code).toBe('ERR_INSUFFICIENT_BALANCE');
    }

    // 5. TTL eviction in InMemoryNonceStore
    clock.now = BASE_TIME + 120_000;
    const evicted = opts.nonceStore.evictExpired(clock.now);
    expect(evicted).toBeGreaterThanOrEqual(1);
    expect(opts.nonceStore.size).toBe(0);
  });

  it('supports x402 payment header parsing and fallback x402Verifier interop -> 200', async () => {
    const clock = { now: BASE_TIME };
    const baseOpts = makeFixture(clock);

    const x402Payload = Buffer.from(
      JSON.stringify({ scheme: 'exact', network: 'base', payload: { tx: '0xpaid123', amount: '100000' } }),
      'utf8'
    ).toString('base64url');

    const parsed = parseX402Header(x402Payload, 'x-payment');
    expect(parsed).toEqual(
      expect.objectContaining({
        scheme: 'exact',
        network: 'base',
        payload: { tx: '0xpaid123', amount: '100000' }
      })
    );

    const handler = bb402FetchMiddleware(
      {
        ...baseOpts,
        x402Verifier: (payment) => {
          const p = payment.payload as { tx?: string };
          return p?.tx === '0xpaid123'
            ? { valid: true, payer: '0xpayer', receipt: 'rcpt-1' }
            : { valid: false, reason: 'Invalid x402 receipt' };
        }
      },
      (_req, auth) => new Response(JSON.stringify({ method: auth.method, ok: true }), { status: 200 })
    );

    const okResp = await handler(
      new Request('https://api.example.com/api/pro-endpoint', {
        headers: { 'x-payment': x402Payload }
      })
    );
    expect(okResp.status).toBe(200);
    expect(await okResp.json()).toEqual({ method: 'x402', ok: true });

    const badResp = await handler(
      new Request('https://api.example.com/api/pro-endpoint', {
        headers: { 'x-payment': Buffer.from(JSON.stringify({ payload: { tx: '0xfake' } })).toString('base64') }
      })
    );
    expect(badResp.status).toBe(402);
  });

  it('gates MCP tool handlers via withMcp402Gate, returning structured MCP-402 challenges and stripping auth fields', async () => {
    const clock = { now: BASE_TIME };
    const opts = makeFixture(clock);
    const innerSpy = jest.fn(async (args: Record<string, unknown>, auth: { method: string }) => ({
      content: [{ type: 'text' as const, text: JSON.stringify({ args, method: auth.method }) }],
      structuredContent: { args, method: auth.method }
    }));

    const gatedTool = withMcp402Gate('premium_analytics', opts, innerSpy);

    // Missing credential -> structured MCP-402 challenge
    const denied = await gatedTool({ query: 'top-holders' });
    expect(denied.isError).toBe(true);
    const err = (denied.structuredContent as any).error;
    expect(err.status).toBe(402);
    expect(err.code).toBe('ERR_MCP_402_CREDENTIAL_REQUIRED');
    expect(err.challenge.nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(innerSpy).not.toHaveBeenCalled();

    // Retry with valid BB-402 proof -> allowed and `_bb402` stripped from forwarded args
    const sig = createHmacSignature(HMAC_SECRET, err.challenge.message, ALICE);
    const granted = await gatedTool({
      query: 'top-holders',
      _bb402: { address: ALICE, nonce: err.challenge.nonce, signature: sig }
    });
    expect(granted.isError).toBeFalsy();
    expect(innerSpy).toHaveBeenCalledTimes(1);
    expect((granted.structuredContent as any).args).toEqual({ query: 'top-holders' });
    expect((granted.structuredContent as any).method).toBe('bb402');

    // Replaying same MCP-402 proof -> rejected with 401 replay error
    const replayed = await gatedTool({
      query: 'top-holders',
      _bb402: { address: ALICE, nonce: err.challenge.nonce, signature: sig }
    });
    expect(replayed.isError).toBe(true);
    expect((replayed.structuredContent as any).error.code).toBe('ERR_NONCE_REPLAYED');
  });
});
