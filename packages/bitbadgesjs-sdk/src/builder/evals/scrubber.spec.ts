import {
  scrubSensitiveTelemetry,
  scrubSensitiveTelemetryWithReport,
  containsSensitiveTelemetry
} from './scrubber.js';

const IBC_USDC = 'ibc/F082B65C88E4B6D5EF1DB243CDA1D331D002759E938A0F5CD3FFDC5D53B3E349';
const SAMPLE_HASH = 'a3f1e2c4b5d678901234567890abcdef1234567890abcdef1234567890abcdef';
const SAMPLE_MNEMONIC_12 =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SAMPLE_MNEMONIC_24 =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art';

describe('Telemetry Secret Scrubber (BB-364)', () => {
  it('redacts BIP-39 12/24-word mnemonics, 64-hex private keys, PEM blocks, JWTs, Bearer/Basic tokens, API keys, URL credentials, and emails', () => {
    const payload = {
      note12: `wallet phrase: ${SAMPLE_MNEMONIC_12}`,
      note24: SAMPLE_MNEMONIC_24,
      noteHex1: `leaked key 0x${'deadbeef'.repeat(8)}`,
      noteHex2: `key=${'cafebabe'.repeat(8)}`,
      pem: '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEIP...\n-----END EC PRIVATE KEY-----',
      jwtInNote: 'token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      auth: 'Bearer supersecrettoken123456',
      basic: 'Basic dXNlcjpwYXNzMTIzNDU=',
      tokensInNote: 'sk_live_abcdefghij123456 and bb_key_secret9999 and ghp_12345678901234567890abcd',
      url: 'https://alice:hunter2@rpc.example.com/v1',
      contact: 'ops@bitbadges.io',
      apiKey: 'plain-field-secret'
    };

    expect(containsSensitiveTelemetry(payload)).toBe(true);
    const { scrubbed, redactionsApplied, redactedCategories } = scrubSensitiveTelemetryWithReport(payload);
    expect(redactionsApplied).toBeGreaterThanOrEqual(10);
    expect(redactedCategories).toEqual(
      expect.arrayContaining(['mnemonic', 'private_key_hex', 'pem_private_key', 'jwt', 'auth_token', 'api_key', 'url_credentials', 'email'])
    );
    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain('abandon');
    expect(serialized).not.toContain('deadbeef'.repeat(8));
    expect(serialized).not.toContain('cafebabe'.repeat(8));
    expect(serialized).not.toContain('BEGIN EC PRIVATE KEY');
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(serialized).not.toContain('supersecrettoken123456');
    expect(serialized).not.toContain('sk_live_abcdefghij123456');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('ops@bitbadges.io');
    expect(scrubbed.apiKey).toBe('[REDACTED_SECRET]');
  });

  it('NEVER redacts Cosmos IBC denoms (ibc/<64-hex>) or safe hash/denom object fields', () => {
    const cleanTelemetry = {
      denom: IBC_USDC,
      baseDenom: IBC_USDC,
      amountString: `5000000${IBC_USDC}`,
      note: `Swapping 1000000${IBC_USDC} via pool 1`,
      merkleRoot: `0x${SAMPLE_HASH}`,
      txHash: SAMPLE_HASH.toUpperCase(),
      blockHash: SAMPLE_HASH,
      hash: SAMPLE_HASH
    };

    const report = scrubSensitiveTelemetryWithReport(cleanTelemetry);
    expect(report.redactionsApplied).toBe(0);
    expect(report.scrubbed).toEqual(cleanTelemetry);
    expect(containsSensitiveTelemetry(cleanTelemetry)).toBe(false);
    expect(scrubSensitiveTelemetry(cleanTelemetry)).toEqual(cleanTelemetry);
  });

  it('handles pathological PEM inputs in linear time (zero ReDoS) and preserves shared non-circular DAG refs', () => {
    const start = Date.now();
    const pathological = '-----BEGIN PRIVATE KEY-----'.repeat(5000);
    const out = scrubSensitiveTelemetry(pathological);
    expect(Date.now() - start).toBeLessThan(500);
    expect(out).toBe(pathological);

    // Shared non-circular DAG reference (like FOREVER reused across transferTimes & ownershipTimes)
    const FOREVER = [{ start: '1', end: '18446744073709551615' }];
    const dag = { transferTimes: FOREVER, ownershipTimes: FOREVER };
    const scrubbedDag = scrubSensitiveTelemetry(dag);
    expect(scrubbedDag).toEqual({ transferTimes: FOREVER, ownershipTimes: FOREVER });

    // True circular reference still guarded as [CIRCULAR]
    const cyclic: Record<string, unknown> = { ok: true };
    cyclic.self = cyclic;
    expect(scrubSensitiveTelemetry(cyclic)).toEqual({ ok: true, self: '[CIRCULAR]' });
  });

  it('preserves Merkle nodes and golden-eval provenance hashes while catching all secret bypass variants', () => {
    const safeProvenance = {
      root: SAMPLE_HASH,
      leaf: SAMPLE_HASH,
      aunt: SAMPLE_HASH,
      caseSetSha256: SAMPLE_HASH,
      catalogHash: SAMPLE_HASH,
      scenarioHash: SAMPLE_HASH,
      artifactId: SAMPLE_HASH,
      intentId: SAMPLE_HASH,
      transactionHash: SAMPLE_HASH,
      publicKey: '0293a9c4c92c9a8a70d5b029c3db0d9e209d051fe1933adcdb6da1342264b2c4c3',
      apiKeyId: 'key_id_123',
      apiKeyHash: SAMPLE_HASH
    };
    expect(scrubSensitiveTelemetryWithReport(safeProvenance).redactionsApplied).toBe(0);

    const bypassPayload = {
      bbLiveKey: 'bb_0123456789abcdef0123456789abcdef',
      jsonBlob: '{"apiKey":"super_secret_123","password":"my secret phrase with spaces"}',
      BITBADGES_API_KEY: 'live-bb-secret',
      ANTHROPIC_API_KEY: 'live-ant-secret',
      OPENAI_API_KEY: 'live-oai-secret',
      apiKeyTestnet: 'testnet-key',
      passphrase: 'vault passphrase',
      privateParams: { secretCode: 'xyz' },
      redisUrl: 'redis://:myredissecret@cache.internal:6379',
      tokenUrl: 'https://ghp_tokenonly@github.com/org/repo',
      'https://alice:pw@example.com': 'val',
      'ops@bitbadges.io': 'email-key-val'
    };

    const scrubbed = scrubSensitiveTelemetry(bypassPayload) as Record<string, unknown>;
    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain('0123456789abcdef0123456789abcdef');
    expect(serialized).not.toContain('super_secret_123');
    expect(serialized).not.toContain('my secret phrase with spaces');
    expect(serialized).not.toContain('live-bb-secret');
    expect(serialized).not.toContain('live-ant-secret');
    expect(serialized).not.toContain('live-oai-secret');
    expect(serialized).not.toContain('testnet-key');
    expect(serialized).not.toContain('vault passphrase');
    expect(serialized).not.toContain('myredissecret');
    expect(serialized).not.toContain('ghp_tokenonly');
    expect(serialized).not.toContain('alice:pw');
    expect(serialized).not.toContain('ops@bitbadges.io');
    expect(scrubbed.BITBADGES_API_KEY).toBe('[REDACTED_SECRET]');
    expect(scrubbed.privateParams).toBe('[REDACTED_SECRET]');
  });
});
