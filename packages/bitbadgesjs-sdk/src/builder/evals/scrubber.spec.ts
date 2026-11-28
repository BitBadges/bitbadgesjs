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
      mnemonic12: `wallet phrase: ${SAMPLE_MNEMONIC_12}`,
      mnemonic24: SAMPLE_MNEMONIC_24,
      rawPrivKey: `leaked key 0x${'deadbeef'.repeat(8)}`,
      barePrivKey: `key=${'cafebabe'.repeat(8)}`,
      pem: '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEIP...\n-----END EC PRIVATE KEY-----',
      jwtInNote: 'token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      auth: 'Bearer supersecrettoken123456',
      basic: 'Basic dXNlcjpwYXNzMTIzNDU=',
      apiKeys: 'sk_live_abcdefghij123456 and bb_key_secret9999 and ghp_12345678901234567890abcd',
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
});
