/**
 * Focused unit tests for the epoch-seconds guard across duration/timestamp
 * helpers (`parseDuration`, `durationToTimestamp`, `resolveExpiration`) and
 * time-bounded collection builders (`buildAuction`, `buildBounty`,
 * `buildCrowdfund`, `buildPaymentRequest`, `buildSpendableCredit`).
 *
 * Prevents SimCity Ticket #2 where a 10-digit Unix timestamp in seconds
 * (`1_000_000_000..=100_000_000_000`) passed where milliseconds or a relative
 * ms offset is expected either produces an already-expired 1970 timestamp or
 * silently turns a 1-day deadline into ~20.8 days (`1_800_000_000 ms`).
 */
import {
  EPOCH_SECONDS_MIN,
  EPOCH_SECONDS_MAX,
  EPOCH_SECONDS_WARNING_CODE,
  EpochSecondsInputError,
  parseDuration,
  durationToTimestamp,
  resolveExpiration
} from './shared.js';
import { buildAuction } from './auction.js';
import { buildBounty } from './bounty.js';
import { buildCrowdfund } from './crowdfund.js';
import { buildPaymentRequest } from './payment-request.js';
import { buildSpendableCredit } from './spendable-credit.js';

const META = { uri: 'https://example.com/meta.json' };
const ADDR_A = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';
const ADDR_B = 'bb1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zql3w7';
const ADDR_C = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';

describe('epoch-seconds guard (WARN_EPOCH_SECONDS_INSTEAD_OF_MS)', () => {
  let nowSpy: jest.SpyInstance;
  const NOW = 1_798_000_000_000;

  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    nowSpy.mockRestore();
  });

  describe('parseDuration', () => {
    it('accepts valid short relative durations including ms and multi-day units', () => {
      expect(parseDuration('500ms')).toBe('500');
      expect(parseDuration('60000ms')).toBe('60000');
      expect(parseDuration('86400000ms')).toBe('86400000'); // 1 day in ms (< 1e9)
      expect(parseDuration('604800000ms')).toBe('604800000'); // 7 days in ms (< 1e9)
      expect(parseDuration('12s')).toBe('12000');
      expect(parseDuration('86400s')).toBe('86400000');
      expect(parseDuration('24h')).toBe('86400000');
      expect(parseDuration('7d')).toBe('604800000');
      expect(parseDuration('30d')).toBe('2592000000'); // unit is 'd', never flagged
      expect(parseDuration('annually')).toBe('31536000000');
    });

    it.each([
      String(EPOCH_SECONDS_MIN),
      '1700000000',
      '1800000000',
      String(EPOCH_SECONDS_MAX),
      `${EPOCH_SECONDS_MIN}ms`,
      '1800000000ms',
      `${EPOCH_SECONDS_MAX}ms`,
      '1800000000s'
    ])('rejects epoch-seconds input %s with WARN_EPOCH_SECONDS_INSTEAD_OF_MS and exact ms fixHint', (raw) => {
      try {
        parseDuration(raw);
        throw new Error('expected throw');
      } catch (err: any) {
        expect(err).toBeInstanceOf(EpochSecondsInputError);
        expect(err.code).toBe('invalid_input');
        expect(err.warningCode).toBe(EPOCH_SECONDS_WARNING_CODE);
        const digits = raw.replace(/(?:ms|s)$/i, '');
        const expectedMs = String(BigInt(digits) * 1000n);
        expect(err.details.suggestedMs).toBe(expectedMs);
        expect(err.fixHint).toContain(expectedMs);
      }
    });

    it('rejects 13-digit Unix ms timestamps (bare or ms-suffixed) where a relative duration is expected', () => {
      expect(() => parseDuration('1800000000000')).toThrow(/relative duration/i);
      expect(() => parseDuration('1800000000000ms')).toThrow(/without "ms"/i);
    });
  });

  describe('durationToTimestamp & resolveExpiration', () => {
    it('accepts valid 13-digit Unix ms timestamps verbatim', () => {
      expect(durationToTimestamp('1800000000000')).toBe('1800000000000');
      expect(resolveExpiration('1800000000000', 1000)).toBe(1_800_000_000_000n);
    });

    it('accepts valid relative durations and offsets from Date.now()', () => {
      expect(durationToTimestamp('24h')).toBe(String(NOW + 86_400_000));
      expect(durationToTimestamp('86400000ms')).toBe(String(NOW + 86_400_000));
      expect(resolveExpiration('7d', 1000)).toBe(BigInt(NOW + 7 * 86_400_000));
    });

    it('rejects 10-digit epoch-seconds (bare or ms-suffixed) with exact ms conversion hint', () => {
      for (const bad of ['1800000000', '1800000000ms', '1000000000', '100000000000']) {
        expect(() => durationToTimestamp(bad)).toThrow(EpochSecondsInputError);
        expect(() => resolveExpiration(bad, 1000)).toThrow(EpochSecondsInputError);
      }
    });
  });

  describe('time-bounded collection builders', () => {
    it('buildAuction accepts valid 13-digit ms bidDeadline and relative durations, and rejects epoch seconds', () => {
      const msgFromMs = buildAuction({ ...META, seller: ADDR_A, bidDeadline: '1800000000000', acceptWindow: '24h' });
      const mintApproval = msgFromMs.value.collectionApprovals.find((a: any) => a.approvalId === 'auction-mint-to-winner');
      expect(mintApproval.transferTimes).toEqual([{ start: '1800000000000', end: String(1_800_000_000_000 + 86_400_000) }]);

      const msgFromDuration = buildAuction({ ...META, seller: ADDR_A, bidDeadline: '1d', acceptWindow: '12h' });
      const mintDur = msgFromDuration.value.collectionApprovals.find((a: any) => a.approvalId === 'auction-mint-to-winner');
      expect(mintDur.transferTimes).toEqual([
        { start: String(NOW + 86_400_000), end: String(NOW + 86_400_000 + 12 * 3_600_000) }
      ]);

      expect(() => buildAuction({ ...META, seller: ADDR_A, bidDeadline: '1800000000' })).toThrow(EpochSecondsInputError);
      expect(() => buildAuction({ ...META, seller: ADDR_A, bidDeadline: '1800000000ms' })).toThrow(EpochSecondsInputError);
      expect(() => buildAuction({ ...META, seller: ADDR_A, bidDeadline: '7d', acceptWindow: '1800000000ms' })).toThrow(
        EpochSecondsInputError
      );
      expect(() => buildAuction({ ...META, seller: ADDR_A, bidDeadline: '7d', acceptWindow: '1800000000' })).toThrow(
        EpochSecondsInputError
      );
    });

    it('buildBounty, buildCrowdfund, buildPaymentRequest, and buildSpendableCredit reject epoch-seconds deadlines', () => {
      expect(() =>
        buildBounty({ ...META, amount: 10, denom: 'BADGE', verifier: ADDR_A, recipient: ADDR_B, submitter: ADDR_C, expiration: '1800000000' })
      ).toThrow(EpochSecondsInputError);
      expect(() =>
        buildBounty({ ...META, amount: 10, denom: 'BADGE', verifier: ADDR_A, recipient: ADDR_B, submitter: ADDR_C, expiration: '1800000000ms' })
      ).toThrow(EpochSecondsInputError);

      expect(() =>
        buildCrowdfund({ ...META, goal: 100, denom: 'USDC', crowdfunder: ADDR_A, deadline: '1800000000' })
      ).toThrow(EpochSecondsInputError);
      expect(() =>
        buildCrowdfund({ ...META, goal: 100, denom: 'USDC', crowdfunder: ADDR_A, deadline: '1800000000ms' })
      ).toThrow(EpochSecondsInputError);

      expect(() =>
        buildPaymentRequest({ ...META, amount: 5, denom: 'USDC', payer: ADDR_A, recipient: ADDR_B, expiration: '1800000000' })
      ).toThrow(EpochSecondsInputError);

      try {
        buildSpendableCredit({
          ...META,
          paymentDenom: 'USDC',
          provider: ADDR_A,
          serviceId: 'svc-1',
          pricePerPack: '1000000',
          creditsPerPack: '10',
          expiresAt: '1800000000'
        });
        throw new Error('expected throw');
      } catch (err: any) {
        expect(err).toBeInstanceOf(EpochSecondsInputError);
        expect(err.details.expectedUnit).toBe('unix_ms');
        expect(err.details.suggestedMs).toBe('1800000000000');
        expect(err.fixHint).toContain('1800000000000');
        expect(err.fixHint).not.toMatch(/7d|24h|duration shorthand/i);
        expect(err.message).not.toMatch(/7d|24h|duration shorthand/i);
      }
    });
  });
});
