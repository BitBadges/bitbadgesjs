import http from 'http';
import { bridgeSign, explorerTxUrl, resolveFrontendUrl, validateFrontendUrl, validateLoopbackHost } from './browser-bridge.js';

const signer = 'bb1p0rrel3365scadq5k9pv0x0zp9j22js6dnw70d';
const payload = () => ({ version: 2 as const, requestId: 'a'.repeat(32), expectedAddress: signer, network: 'mainnet' as const, chain: 'cosmos' as const, chainId: 'bitbadges-1', evmChainId: '50024', expiresAt: Date.now() + 60000, signOnly: false, txsInfo: [{ type: 'MsgSend', msg: {} }] });
const get = (url: string) => new Promise<number>((resolve, reject) => {
  http.get(url, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); }).on('error', reject);
});

const getPage = (url: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  http.get(url, res => { let text = ''; res.on('data', d => (text += d)); res.on('end', () => resolve({ status: res.statusCode!, text })); }).on('error', reject);
});

async function launch(mode: 'tx' | 'msg' | 'login' = 'tx', timeoutMs = 3000, override: Record<string, unknown> = {}) {
  let announce!: (url: URL) => void;
  const announced = new Promise<URL>(resolve => { announce = resolve; });
  const spy = jest.spyOn(process.stderr, 'write').mockImplementation(((chunk: string) => {
    const match = String(chunk).match(/https:\/\/example\.invalid\/sign[^\s]+/);
    if (match) announce(new URL(match[0]));
    return true;
  }) as any);
  const result = bridgeSign({ mode, payload: mode === 'tx' ? { ...payload(), ...override } : { message: 'hello' }, baseUrl: 'https://example.invalid', frontendUrl: 'https://example.invalid', noOpen: true, timeoutMs });
  const url = await announced;
  spy.mockRestore();
  const callback = new URL(url.searchParams.get('return')!);
  callback.searchParams.set('state', url.searchParams.get('state')!);
  return { callback, result, request: JSON.parse(Buffer.from(url.searchParams.get('payload_inline')!, 'base64url').toString('utf8')) };
}

describe('browser bridge loopback transport', () => {
  test('rejects oversized UTF-8 payloads before upload or listener creation', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected upload'));
    const serverSpy = jest.spyOn(http, 'createServer');
    try {
      await expect(bridgeSign({ mode: 'tx', payload: { ...payload(), txsInfo: [{ type: 'MsgSend', msg: { memo: '界'.repeat(23000) } }] }, apiKey: 'local-test', frontendUrl: 'https://example.invalid', baseUrl: 'https://example.invalid', noOpen: true })).rejects.toThrow(/64.*KiB|payload.*size/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(serverSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); serverSpy.mockRestore(); }
  });
  test('upload is aborted by the signing deadline without starting a listener', async () => {
    const serverSpy = jest.spyOn(http, 'createServer');
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (!init?.signal) throw new Error('Missing upload deadline');
      return await new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('Signing upload timed out')), { once: true });
      });
    });
    try {
      await expect(bridgeSign({ mode: 'tx', payload: { ...payload(), txsInfo: [{ type: 'MsgSend', msg: { memo: 'x'.repeat(3000) } }] }, apiKey: 'local-test', frontendUrl: 'https://example.invalid', baseUrl: 'https://example.invalid', timeoutMs: 20, noOpen: true })).rejects.toThrow(/timed out/i);
      expect(serverSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); serverSpy.mockRestore(); }
  });
  test('a delayed successful upload cannot launch an expired request', async () => {
    const request = payload();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const serverSpy = jest.spyOn(http, 'createServer');
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      clock.mockReturnValue(now + 60001);
      return { ok: true, text: async () => JSON.stringify({ code: 'local-test' }) } as Response;
    });
    try {
      await expect(bridgeSign({ mode: 'tx', payload: { ...request, txsInfo: [{ type: 'MsgSend', msg: { memo: 'x'.repeat(3000) } }] }, apiKey: 'local-test', frontendUrl: 'https://example.invalid', baseUrl: 'https://example.invalid', noOpen: true })).rejects.toThrow(/expired.*before.*browser/i);
      expect(serverSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); serverSpy.mockRestore(); clock.mockRestore(); }
  });
  test('rejects wrong nonce and malformed outcome without settling, then accepts a bound submission', async () => {
    const { callback, result, request } = await launch();
    const wrong = new URL(callback);
    wrong.searchParams.set('state', 'wrong');
    expect(await get(wrong.toString())).toBe(403);
    expect(await get(callback.toString())).toBe(400);
    for (const [key, value] of Object.entries({ requestId: request.requestId, outcome: 'submitted', address: signer, network: 'mainnet', chain: 'cosmos', chainId: 'bitbadges-1', hash: 'A'.repeat(64) })) callback.searchParams.set(key, value);
    expect(await get(callback.toString())).toBe(200);
    expect(await result).toMatchObject({ outcome: 'submitted', hash: 'A'.repeat(64) });
  });
  test('cancel settles as cancelled rather than success', async () => {
    const { callback, result, request } = await launch();
    callback.searchParams.set('requestId', request.requestId);
    callback.searchParams.set('outcome', 'cancelled');
    expect(await get(callback.toString())).toBe(200);
    expect(await result).toMatchObject({ outcome: 'cancelled', error: 'User cancelled signing' });
  });
  test.each(['msg', 'login'] as const)('legacy %s callback remains compatible', async mode => {
    const { callback, result } = await launch(mode);
    callback.searchParams.set('signature', 'legacy-signature');
    callback.searchParams.set('address', signer);
    expect(await get(callback.toString())).toBe(200);
    expect(await result).toMatchObject({ signature: 'legacy-signature', address: signer });
  });
  test('timeout reports uncertainty and closes listener', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const { result } = await launch('tx', 30);
      await expect(result).resolves.toMatchObject({ outcome: 'unknown', requestId: 'a'.repeat(32), error: expect.stringMatching(/may.*submitted|submission.*unknown/i) });
    } finally { clock.mockRestore(); }
  });
  test('transaction mode refuses old unbound requests before opening a listener', async () => {
    await expect(bridgeSign({ mode: 'tx', payload: { chain: 'cosmos', txsInfo: [] }, frontendUrl: 'https://example.invalid', baseUrl: 'https://example.invalid', noOpen: true })).rejects.toThrow();
  });
  describe('the page the user lands on after returning to the agent', () => {
    const submit = (callback: URL, request: { requestId: string }, outcome: string, extra: Record<string, string> = {}) => {
      callback.searchParams.set('requestId', request.requestId);
      callback.searchParams.set('outcome', outcome);
      for (const [key, value] of Object.entries(extra)) callback.searchParams.set(key, value);
      return getPage(callback.toString());
    };
    const bound = { address: signer, network: 'mainnet', chain: 'cosmos', chainId: 'bitbadges-1' };
    test('says a broadcast transaction was sent and speaks of the agent, not a terminal', async () => {
      const { callback, request } = await launch();
      const page = await submit(callback, request, 'submitted', { ...bound, hash: 'A'.repeat(64) });
      expect(page.text).toContain('Transaction sent');
      expect(page.text).toMatch(/your agent/i);
      expect(page.text).not.toMatch(/terminal/i);
      expect(page.text).not.toContain('>Signed<');
    });
    test('says nothing was sent when the user only signed', async () => {
      const { callback, request } = await launch('tx', 3000, { signOnly: true });
      const page = await submit(callback, request, 'signed', { ...bound, signedTx: Buffer.from('signed').toString('base64') });
      expect(page.text).toContain('Signed');
      expect(page.text).toMatch(/nothing has been sent/i);
    });
    test('is branded and loads nothing from the network, so it works offline and leaks nothing', async () => {
      const { callback, request } = await launch();
      const page = await submit(callback, request, 'submitted', { ...bound, hash: 'A'.repeat(64) });
      expect(page.text).toContain('<svg');
      expect(page.text).toContain('BitBadges');
      expect(page.text).toContain('prefers-color-scheme: dark');
      expect(page.text).not.toMatch(/<script|<link|<img|@import|url\(\s*['"]?https?:/i);
      // the only external address allowed is the explorer link the user may click
      const withoutLink = page.text.replace(/<a [^>]*href="https:\/\/explorer\.bitbadges\.io\/[^"]*"[^>]*>/g, '').replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
      expect(withoutLink).not.toMatch(/https?:\/\//);
    });
    test('a sent transaction links to the block explorer and says nothing more', async () => {
      const { callback, request } = await launch();
      const page = await submit(callback, request, 'submitted', { ...bound, hash: 'ABCDEF0123456789'.repeat(4) });
      expect(page.text).toContain('href="https://explorer.bitbadges.io/BitBadges%20Mainnet/tx/' + 'ABCDEF0123456789'.repeat(4) + '"');
      expect(page.text).toContain('rel="noopener noreferrer"');
      expect(page.text).toContain('target="_blank"');
      expect(page.text).toMatch(/View on explorer/);
    });
    test('a local chain has no explorer, so no link is shown', async () => {
      const { callback, request } = await launch('tx', 3000, { network: 'local', chainId: 'bitbadges-1', evmChainId: '90123' });
      const page = await submit(callback, request, 'submitted', { ...bound, network: 'local', hash: 'A'.repeat(64) });
      expect(page.text).toContain('Transaction sent');
      expect(page.text).not.toMatch(/explorer/i);
    });
    test('sign-only and cancelled results never show an explorer link', async () => {
      const first = await launch('tx', 3000, { signOnly: true });
      const signed = await submit(first.callback, first.request, 'signed', { ...bound, signedTx: Buffer.from('signed').toString('base64') });
      expect(signed.text).not.toMatch(/explorer/i);
      const second = await launch();
      const cancelled = await submit(second.callback, second.request, 'cancelled');
      expect(cancelled.text).not.toMatch(/explorer/i);
    });
    test('shows a plain cancellation instead of a red rejection', async () => {
      const { callback, request } = await launch();
      const page = await submit(callback, request, 'cancelled');
      expect(page.text).toContain('Cancelled');
      expect(page.text).toMatch(/nothing was sent/i);
      expect(page.text).not.toMatch(/rejected/i);
    });
  });
});

describe('explorerTxUrl', () => {
  const hash = 'ab12'.repeat(16);
  test('cosmos transactions use the BitBadges explorer for the right network', () => {
    expect(explorerTxUrl('mainnet', 'cosmos', hash)).toBe(`https://explorer.bitbadges.io/BitBadges%20Mainnet/tx/${hash.toUpperCase()}`);
    expect(explorerTxUrl('testnet', 'cosmos', hash)).toBe(`https://explorer.bitbadges.io/BitBadges%20Testnet/tx/${hash.toUpperCase()}`);
  });
  test('evm transactions use the EVM explorer with a 0x hash', () => {
    expect(explorerTxUrl('mainnet', 'evm', hash)).toBe(`https://evm.explorer.bitbadges.io/tx/0x${hash}`);
    expect(explorerTxUrl('testnet', 'evm', '0x' + hash)).toBe(`https://evm-testnet.explorer.bitbadges.io/tx/0x${hash}`);
  });
  test('local has no explorer and anything that is not a plain hash gets no link', () => {
    expect(explorerTxUrl('local', 'cosmos', hash)).toBeUndefined();
    expect(explorerTxUrl('mainnet', 'cosmos', '../evil"><script>')).toBeUndefined();
    expect(explorerTxUrl('mainnet', 'cosmos', undefined)).toBeUndefined();
  });
});

describe('SDK-H2 — browser bridge URL, loopbackHost, DNS rebinding, and response header hardening', () => {
  const requestWithHost = (targetUrl: URL, hostHeader?: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: Number(targetUrl.port),
          path: targetUrl.pathname + targetUrl.search,
          method: 'GET',
          headers: hostHeader !== undefined ? { Host: hostHeader } : {}
        },
        (res) => {
          let text = '';
          res.on('data', (d) => (text += d));
          res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
        }
      );
      req.on('error', reject);
      req.end();
    });

  test('rejects non-http(s) frontendUrl schemes before starting listener or launching browser', async () => {
    const serverSpy = jest.spyOn(http, 'createServer');
    const badUrls = [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'smb://attacker.invalid/share',
      'myapp://open?cmd=calc',
      'https://user:pass@bitbadges.io',
      'not-a-url',
      ''
    ];
    try {
      for (const bad of badUrls) {
        expect(() => validateFrontendUrl(bad)).toThrow(/Invalid frontendUrl/i);
        if (bad !== '') {
          expect(() => resolveFrontendUrl('mainnet', bad)).toThrow(/Invalid frontendUrl/i);
        }
        await expect(
          bridgeSign({
            mode: 'msg',
            payload: { message: 'hello' },
            baseUrl: 'https://example.invalid',
            frontendUrl: bad,
            noOpen: true
          })
        ).rejects.toThrow(/Invalid frontendUrl/i);
      }
      expect(serverSpy).not.toHaveBeenCalled();
    } finally {
      serverSpy.mockRestore();
    }
  });

  test('validates loopbackHost strictly to 127.0.0.1, localhost, or [::1]', async () => {
    expect(validateLoopbackHost(undefined)).toBe('127.0.0.1');
    expect(validateLoopbackHost('127.0.0.1')).toBe('127.0.0.1');
    expect(validateLoopbackHost('localhost')).toBe('localhost');
    expect(validateLoopbackHost('LOCALHOST')).toBe('localhost');
    expect(validateLoopbackHost('[::1]')).toBe('[::1]');

    const serverSpy = jest.spyOn(http, 'createServer');
    try {
      for (const badHost of ['0.0.0.0', 'attacker.invalid', '127.0.0.1.evil.test', '192.168.1.1', '::1', '127.0.0.1@evil.test']) {
        expect(() => validateLoopbackHost(badHost)).toThrow(/Invalid loopbackHost/i);
        await expect(
          bridgeSign({
            mode: 'msg',
            payload: { message: 'hello' },
            baseUrl: 'https://example.invalid',
            frontendUrl: 'https://example.invalid',
            loopbackHost: badHost,
            noOpen: true
          })
        ).rejects.toThrow(/Invalid loopbackHost/i);
      }
      expect(serverSpy).not.toHaveBeenCalled();
    } finally {
      serverSpy.mockRestore();
    }
  });

  test('rejects DNS rebinding requests with non-loopback Host headers (403) and sets security headers on every response', async () => {
    const { callback, result } = await launch('msg', 5000);
    const port = callback.port;

    // Non-loopback Host headers (DNS rebinding) and wrong port must be rejected with 403
    for (const evilHost of [`attacker.com:${port}`, 'rebind.evil.test', `127.0.0.1.attacker.com:${port}`, '127.0.0.1:9999']) {
      const res = await requestWithHost(callback, evilHost);
      expect(res.status).toBe(403);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['pragma']).toBe('no-cache');
      expect(res.headers['x-frame-options']).toBe('DENY');
    }

    // 404 unknown path also carries security headers
    const notFoundUrl = new URL(`http://127.0.0.1:${port}/unknown`);
    const res404 = await requestWithHost(notFoundUrl, `127.0.0.1:${port}`);
    expect(res404.status).toBe(404);
    expect(res404.headers['cache-control']).toBe('no-store');
    expect(res404.headers['pragma']).toBe('no-cache');
    expect(res404.headers['x-frame-options']).toBe('DENY');

    // 403 wrong state also carries security headers
    const wrongStateUrl = new URL(callback);
    wrongStateUrl.searchParams.set('state', 'wrong-nonce');
    const resWrongState = await requestWithHost(wrongStateUrl, `localhost:${port}`);
    expect(resWrongState.status).toBe(403);
    expect(resWrongState.headers['cache-control']).toBe('no-store');
    expect(resWrongState.headers['pragma']).toBe('no-cache');
    expect(resWrongState.headers['x-frame-options']).toBe('DENY');

    // Legitimate callback with loopback Host succeeds with 200 and security headers
    callback.searchParams.set('signature', 'valid-sig');
    callback.searchParams.set('address', signer);
    const resOk = await requestWithHost(callback, `127.0.0.1:${port}`);
    expect(resOk.status).toBe(200);
    expect(resOk.headers['cache-control']).toBe('no-store');
    expect(resOk.headers['pragma']).toBe('no-cache');
    expect(resOk.headers['x-frame-options']).toBe('DENY');

    await expect(result).resolves.toMatchObject({ signature: 'valid-sig', address: signer });
  });
});
