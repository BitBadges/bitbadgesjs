import {
  scrubSensitiveTelemetry,
  scrubSensitiveTelemetryWithReport,
  containsSensitiveTelemetry,
  scaffoldGoldenCaseFromFailure
} from './index.js';
import { DAY_MS } from '../spec/index.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const SAMPLE_MNEMONIC_12 = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const SAMPLE_MNEMONIC_24 =
  'legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title';
const SAMPLE_PRIVKEY_0X = '0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318';
const SAMPLE_PRIVKEY_RAW = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const SAMPLE_JWT = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  'eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFsaWNlIn0',
  'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
].join('.');
const SAMPLE_SK = ['sk', 'live', 'synthetic51H8xYzAbCdEfGhIjKlMnOp'].join('_');
const SAMPLE_BB_KEY = ['bb', 'key', '9a8b7c6d5e4f3a2b1c'].join('_');
const SAMPLE_EMAIL = 'ops-alert@bitbadges.io';
const SAMPLE_URL_CRED = 'https://admin:SuperSecretPass99@rpc.internal.example.com/v1';

describe('Failure-to-Eval Scaffolder & Strict Secret Scrubber (BB-364)', () => {
  describe('scrubSensitiveTelemetry adversarial secret redaction', () => {
    it('redacts 12-word and 24-word BIP-39 mnemonics, 64-hex private keys, JWTs, Bearer tokens, API keys, emails, and URL creds', () => {
      const dirty = {
        message: `Deploy failed for ${SAMPLE_EMAIL} at ${SAMPLE_URL_CRED}`,
        nested: [
          `Mnemonic 12: ${SAMPLE_MNEMONIC_12}`,
          `Mnemonic 24: ${SAMPLE_MNEMONIC_24}`,
          `Key with 0x: ${SAMPLE_PRIVKEY_0X}`,
          `Key bare: ${SAMPLE_PRIVKEY_RAW}`,
          `Authorization: Bearer ${SAMPLE_JWT}`,
          `Stripe: ${SAMPLE_SK} and BitBadges: ${SAMPLE_BB_KEY}`,
          `Inline apiKey=my_super_secret_token_999`
        ],
        secretsObj: {
          privateKey: 'raw-secret-value',
          apiKey: 'another-secret',
          authorization: 'Bearer opaque_header_secret_12345'
        },
        safeCreatorAddress: ALICE_ETH
      };

      const report = scrubSensitiveTelemetryWithReport(dirty);
      const serialized = JSON.stringify(report.scrubbed);

      expect(report.redactionsApplied).toBeGreaterThanOrEqual(10);
      expect(serialized).not.toContain('abandon ability able');
      expect(serialized).not.toContain('legal winner thank');
      expect(serialized).not.toContain(SAMPLE_PRIVKEY_0X);
      expect(serialized).not.toContain(SAMPLE_PRIVKEY_RAW);
      expect(serialized).not.toContain(SAMPLE_JWT);
      expect(serialized).not.toContain(SAMPLE_SK);
      expect(serialized).not.toContain(SAMPLE_BB_KEY);
      expect(serialized).not.toContain(SAMPLE_EMAIL);
      expect(serialized).not.toContain('SuperSecretPass99');
      expect(serialized).not.toContain('my_super_secret_token_999');
      expect(serialized).not.toContain('raw-secret-value');
      expect(serialized).not.toContain('another-secret');
      expect(serialized).not.toContain('opaque_header_secret_12345');

      // Preserves legitimate 40-hex Ethereum public address (must NOT be misclassified as 64-hex key)
      expect(report.scrubbed.safeCreatorAddress).toBe(ALICE_ETH);
      expect(containsSensitiveTelemetry(report.scrubbed)).toBe(false);
    });

    it('handles circular references and Error objects safely without crashing', () => {
      const cyclic: Record<string, unknown> = {
        err: new Error(`Auth failed with ${SAMPLE_BB_KEY}`)
      };
      cyclic.self = cyclic;

      const scrubbed = scrubSensitiveTelemetry(cyclic) as Record<string, any>;
      expect(scrubbed.self).toBe('[CIRCULAR]');
      expect(scrubbed.err.message).not.toContain(SAMPLE_BB_KEY);
      expect(scrubbed.err.message).toContain('[REDACTED_API_KEY]');
    });

    it('redacts mixed-case / newline-split / CSV BIP-39 mnemonics, URL query secrets, and PEM keys', () => {
      const multiline = `Seed:\nABANDON ABILITY ABLE ABOUT\nABOVE ABSENT ABSORB ABSTRACT\nABSURD ABUSE ACCESS ACCIDENT`;
      const csvMnemonic = SAMPLE_MNEMONIC_12.split(' ').join(',');
      const urlQuery = `https://api.bitbadges.io/v0/collections?api_key=secret_token_abc123&limit=10`;
      const pem = `-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEIPfakeKeyData1234567890\n-----END EC PRIVATE KEY-----`;
      const out = scrubSensitiveTelemetry({ multiline, csvMnemonic, urlQuery, pem });
      expect(out.multiline).toContain('[REDACTED_MNEMONIC]');
      expect(out.multiline).not.toContain('ABANDON');
      expect(out.csvMnemonic).toBe('[REDACTED_MNEMONIC]');
      expect(out.urlQuery).not.toContain('secret_token_abc123');
      expect(out.urlQuery).toContain('&limit=10');
      expect(out.pem).toBe('[REDACTED_PRIVATE_KEY]');
      expect(containsSensitiveTelemetry(out)).toBe(false);
    });
  });

  describe('scaffoldGoldenCaseFromFailure', () => {
    it('scrubs secrets and generates a deterministic runnable golden fixture for a failing spec', () => {
      const cluster = {
        title: `Subscription missing duration reported by ${SAMPLE_EMAIL}`,
        description: `User tried ${SAMPLE_MNEMONIC_12} with key ${SAMPLE_PRIVKEY_0X}`,
        failureMessage: `Bearer ${SAMPLE_JWT} rejected`,
        spec: {
          version: 1 as const,
          kind: 'subscription' as const,
          creator: ALICE_ETH,
          name: `Broken Sub ${SAMPLE_BB_KEY}`,
          mutability: 'frozen' as const
        },
        tags: ['Regression', 'Subscription']
      };

      const g1 = scaffoldGoldenCaseFromFailure(cluster);
      const g2 = scaffoldGoldenCaseFromFailure(cluster);

      expect(g1.id).toBe(g2.id);
      expect(g1.expectedDiagnostics).toContain('ERR_SUBSCRIPTION_DURATION_REQUIRED');
      expect(g1.expectedStandards).toEqual([]);
      expect(g1.scrubbedMetadata.redactionsApplied).toBeGreaterThanOrEqual(4);
      expect(containsSensitiveTelemetry(g1)).toBe(false);
      expect(g1.jestTestSource).toContain('ERR_SUBSCRIPTION_DURATION_REQUIRED');
      expect(g1.jestTestSource).toContain('compileSpec');
      expect(g1.jestTestSource).not.toContain(SAMPLE_BB_KEY);
      expect(g1.jestTestSource).not.toContain(SAMPLE_EMAIL);
    });

    it('generates a verified-standards golden fixture for a valid spec', () => {
      const golden = scaffoldGoldenCaseFromFailure({
        title: 'Valid frozen subscription',
        spec: {
          version: 1,
          kind: 'subscription',
          creator: ALICE_ETH,
          name: 'Pro Pass',
          minting: { durationMs: 30 * DAY_MS, price: { amount: '1000', denom: 'uusdc' } },
          transferPolicy: { mode: 'non_transferable' },
          mutability: 'frozen'
        }
      });

      expect(golden.expectedDiagnostics).toEqual([]);
      expect(golden.expectedStandards).toEqual(['Non-Transferable', 'Subscriptions']);
      expect(golden.tags).toContain('expect:valid');
      expect(golden.jestTestSource).toContain('verifyStandardsDeterministic');
      expect(golden.jestTestSource).toContain('allClaimedVerified');
    });
  });
});
