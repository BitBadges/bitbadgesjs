/**
 * Tests for the unified time-flag parser.
 */
import { parseTimeFlag } from './time.js';

describe('parseTimeFlag', () => {
  let nowSpy: jest.SpyInstance;

  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
  });

  afterEach(() => {
    nowSpy.mockRestore();
  });

  it('accepts raw ms-since-epoch (13-digit)', () => {
    expect(parseTimeFlag('1748140800000', '--expiry')).toBe(1_748_140_800_000n);
  });

  it('rejects 10-digit Unix epoch-seconds with WARN_EPOCH_SECONDS_INSTEAD_OF_MS and ms conversion hint', () => {
    try {
      parseTimeFlag('1700000000', '--expiry');
      throw new Error('expected throw');
    } catch (e: any) {
      expect(e.code).toBe('invalid_input');
      expect(e.warningCode).toBe('WARN_EPOCH_SECONDS_INSTEAD_OF_MS');
      expect(e.message).toContain('WARN_EPOCH_SECONDS_INSTEAD_OF_MS');
      expect(e.message).toContain('1700000000000');
      expect(e.message).toContain('--expiry');
      expect(e.details?.suggestedMs).toBe('1700000000000');
      expect(e.hint).toContain('1700000000000');
    }
  });

  it('rejects epoch-seconds values suffixed with ms (e.g. 1800000000ms) instead of adding ~20.8 days', () => {
    expect(() => parseTimeFlag('1800000000ms', '--expiry')).toThrow(/WARN_EPOCH_SECONDS_INSTEAD_OF_MS/);
    expect(() => parseTimeFlag('1800000000ms', '--expiry')).toThrow(/1800000000000/);
  });

  it('accepts valid short relative millisecond durations (< 1_000_000_000ms)', () => {
    expect(parseTimeFlag('60000ms', '--expiry')).toBe(1_700_000_000_000n + 60_000n);
    expect(parseTimeFlag('86400000ms', '--expiry')).toBe(1_700_000_000_000n + 86_400_000n);
  });

  it('parses 24h duration as delta from now', () => {
    expect(parseTimeFlag('24h', '--expiry')).toBe(1_700_000_000_000n + 86_400_000n);
  });

  it('parses 7d duration', () => {
    expect(parseTimeFlag('7d', '--expiry')).toBe(1_700_000_000_000n + 7n * 86_400_000n);
  });

  it('parses 30d duration', () => {
    expect(parseTimeFlag('30d', '--expiry')).toBe(1_700_000_000_000n + 30n * 86_400_000n);
  });

  it('parses monthly keyword', () => {
    expect(parseTimeFlag('monthly', '--expiry')).toBe(1_700_000_000_000n + 30n * 86_400_000n);
  });

  it('parses annually keyword', () => {
    expect(parseTimeFlag('annually', '--expiry')).toBe(1_700_000_000_000n + 365n * 86_400_000n);
  });

  it('parses daily keyword', () => {
    expect(parseTimeFlag('daily', '--expiry')).toBe(1_700_000_000_000n + 86_400_000n);
  });

  it('rejects short numeric input that could be confused for a bare-ms duration', () => {
    // Pure 7 (< 10 digits) falls through to parseDuration which rejects
    // unitless input. The user almost certainly meant "7d" or a real
    // timestamp.
    expect(() => parseTimeFlag('7', '--expiry')).toThrow();
  });

  it('rejects empty input', () => {
    expect(() => parseTimeFlag('', '--expiry')).toThrow(/Missing time value/);
  });

  it('rejects garbage with a helpful hint', () => {
    expect(() => parseTimeFlag('next week', '--expiry')).toThrow(/Invalid time value.*duration shorthand/s);
  });

  it('includes the context label in error messages', () => {
    try {
      parseTimeFlag('next week', '--valid-until');
    } catch (e: any) {
      expect(e.message).toContain('--valid-until');
    }
  });

  it('tags thrown errors with BBErrorCode.INVALID_INPUT', () => {
    // Both the empty-input and the unparseable-duration paths should
    // carry the canonical envelope code so agents can dispatch on it
    // (instead of falling back to the catch-all cli_error).
    for (const bad of ['', 'next week']) {
      try {
        parseTimeFlag(bad, '--expiry');
        throw new Error('expected throw');
      } catch (e: any) {
        expect(e.code).toBe('invalid_input');
      }
    }
  });
});
