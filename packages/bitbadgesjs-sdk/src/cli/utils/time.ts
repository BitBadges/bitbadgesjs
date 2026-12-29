/**
 * Time-flag parser for CLI commands.
 *
 * Every msg-emit command that takes an `--expiry / --valid-until /
 * --deadline / --end-time / --start-time / --time` flag now accepts
 * EITHER raw ms-since-epoch OR a duration shorthand (`24h`, `7d`,
 * `monthly`). The duration form is delta-from-now → ms-since-epoch.
 *
 * Heuristic for raw-vs-duration detection: pure-digit input ≥ 10
 * digits is treated as an absolute timestamp; anything else falls into
 * the duration parser. 10-digit is the seconds-since-epoch threshold
 * (Date.now() returns ms which is always 13 digits as of 2026, but the
 * boundary at 10 avoids ambiguity with short numeric durations like
 * "7d" — a bare `7` would be parsed as 7ms in the past, which is never
 * what the user wanted).
 */

import {
  parseDuration,
  assertNotEpochSeconds,
  EPOCH_SECONDS_MAX,
  EpochSecondsInputError
} from '../../core/builders/shared.js';
import { bbError, BBErrorCode } from './envelope.js';

/**
 * Parse a time flag value into ms-since-epoch as a bigint.
 *
 * Accepts:
 *   - raw integer ms-since-epoch (pure digits `> 100_000_000_000`, e.g. 13-digit `1748140800000`)
 *   - duration shorthand: `30d`, `7d`, `24h`, `1h`, `5m`, `monthly`,
 *     `annually`, `daily`  → Date.now() + parsed-ms
 *
 * Rejects 10-digit Unix epoch-seconds (`1_000_000_000..=100_000_000_000`) with
 * `WARN_EPOCH_SECONDS_INSTEAD_OF_MS` and an exact ms conversion hint.
 *
 * @throws Error with a CLI-friendly message on malformed input.
 */
export function parseTimeFlag(input: string, ctx: string): bigint {
  if (!input || typeof input !== 'string' || input.trim().length === 0) {
    throw bbError(BBErrorCode.INVALID_INPUT, `Missing time value for ${ctx}.`);
  }
  const trimmed = input.trim();

  // Pure-digit input: guard against epoch-seconds (1_000_000_000..=100_000_000_000),
  // accept Unix ms (> 100_000_000_000), and let smaller bare numbers fall through
  // to parseDuration so unitless inputs like "7" throw cleanly.
  if (/^\d+$/.test(trimmed)) {
    assertNotEpochSeconds(trimmed, { mode: 'timestamp', flag: ctx });
    if (BigInt(trimmed) > BigInt(EPOCH_SECONDS_MAX)) {
      return BigInt(trimmed);
    }
  }

  // Otherwise — duration shorthand. parseDuration returns a string of
  // milliseconds; add to now to get the absolute timestamp.
  let deltaMs: bigint;
  try {
    deltaMs = BigInt(parseDuration(trimmed));
  } catch (err: any) {
    if (err instanceof EpochSecondsInputError) {
      throw new EpochSecondsInputError(
        err.message.includes(ctx) ? err.message : `${ctx}: ${err.message}`,
        { ...err.details, flag: ctx }
      );
    }
    throw bbError(
      BBErrorCode.INVALID_INPUT,
      `Invalid time value "${input}" for ${ctx}. Accepts: ms-since-epoch (e.g. 1748140800000) or duration shorthand (e.g. 24h, 7d, 30d, monthly). ${err?.message ?? ''}`
    );
  }
  return BigInt(Date.now()) + deltaMs;
}
