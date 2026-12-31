/**
 * Shared utilities for CLI template builders.
 * @module core/builders/shared
 */
import { hexlify, randomBytes, sha256, toUtf8Bytes } from 'ethers';
import { convertToBitBadgesAddress } from '../../address-converter/converter.js';
import { MAINNET_COINS_REGISTRY, SYMBOL_INPUT_ALIASES, type CoinDetails } from '../../common/constants.js';
import { generateAliasAddressForIBCBackedDenom } from '../aliases.js';

// ── Constants ────────────────────────────────────────────────────────────────

export const MAX_UINT64 = '18446744073709551615';
/**
 * 128-bit ceiling for 18-decimal IBC/ERC20 coin-scaled amounts, `mustOwnTokens.amountRange.end`,
 * and `maxScalingMultiplier` (since `MAX_UINT64` is only ~18.44 tokens at 18 decimals).
 * Fits safely inside Go `sdkmath.Uint` (256-bit), Rust `u128`, and JS `BigInt`.
 */
export const MAX_UINT128 = '340282366920938463463374607431768211455';
/** Exclusive upper bound for Cosmos SDK `sdkmath.Int` coin amounts (`2^255`, max valid is `2^255 - 1`). */
export const COIN_AMOUNT_LIMIT = 1n << 255n;
export const FOREVER = [{ start: '1', end: MAX_UINT64 }];
export const BURN_ADDRESS = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';
export const BITBADGES_DEFAULT_IMAGE = 'ipfs://QmNTpizCkY5tcMpPMf1kkn7Y5YxFQo3oT54A9oKP5ijP9E';
export const DEFAULT_METADATA_URI = 'ipfs://QmSviTf2qQLpFU84oF8CrxNrdgXPdWwHEyrkX3k6j7iiqR';

// ── Coin resolution ──────────────────────────────────────────────────────────

export interface ResolvedCoin {
  denom: string;
  symbol: string;
  decimals: number;
  image: string;
}

/**
 * Resolve a coin symbol (USDC, BADGE, ATOM, OSMO) to its on-chain denom + metadata.
 * Also accepts raw denoms (ibc/..., ubadge) for pass-through.
 *
 * Pass `testnet: true` to use the testnet registry (only BADGE available).
 */
/**
 * Resolve a coin symbol (USDC, BADGE, ATOM, OSMO) to its on-chain denom + metadata.
 * Also accepts raw denoms (ibc/..., ubadge) for pass-through.
 * Uses mainnet registry. If a coin doesn't exist on your target chain, the tx will fail on-chain.
 */
export function resolveCoin(symbolOrDenom: string): ResolvedCoin {
  const registry = MAINNET_COINS_REGISTRY;

  // Try direct match first (raw denom like ubadge or ibc/...)
  const direct = registry[symbolOrDenom];
  if (direct) {
    return { denom: direct.baseDenom, symbol: direct.symbol, decimals: Number(direct.decimals), image: direct.image };
  }

  // Try symbol lookup (case-insensitive)
  const upper = symbolOrDenom.toUpperCase();
  for (const [denom, details] of Object.entries(registry)) {
    if (details.symbol.toUpperCase() === upper) {
      return { denom: details.baseDenom, symbol: details.symbol, decimals: Number(details.decimals), image: details.image };
    }
  }

  // Accepted typed-input aliases (e.g. the pre-release "USDC.noble"
  // spelling of USDC.n) resolve for forgiveness; the returned symbol is
  // always the registry's, never the alias.
  const aliased = SYMBOL_INPUT_ALIASES[upper] && registry[SYMBOL_INPUT_ALIASES[upper]];
  if (aliased) {
    return { denom: aliased.baseDenom, symbol: aliased.symbol, decimals: Number(aliased.decimals), image: aliased.image };
  }

  // Cosmos micro-denom convention ("uatom"/"uusdc"/"uosmo"): on BitBadges
  // the on-chain denom is the IBC hash, not the u<symbol> spelling, and
  // "uatom" could mean a different chain's coin entirely. We deliberately
  // do NOT silently coerce it to a registry entry — guessing is a
  // band-aid. Detect the pattern and throw with the canonical denom +
  // symbol so the caller fixes the input at the source.
  // (ubadge is already caught by the direct-match above.)
  if (/^u[a-z0-9]+$/.test(symbolOrDenom)) {
    const aliasSymbol = symbolOrDenom.slice(1).toUpperCase();
    const match = Object.values(registry).find((d) => d.symbol.toUpperCase() === aliasSymbol);
    if (match) {
      throw new Error(
        `Unknown coin "${symbolOrDenom}". On BitBadges, ${match.symbol} is the denom ` +
          `"${match.baseDenom}", not the Cosmos micro-denom spelling. ` +
          `Pass "${match.symbol}" or the full denom "${match.baseDenom}".`
      );
    }
  }

  const supported = Array.from(new Set(Object.values(registry).map((c) => c.symbol))).join(', ');
  throw new Error(`Unknown coin "${symbolOrDenom}". Supported: ${supported}`);
}

/**
 * Convert a display-unit amount (e.g. 10 USDC or 100 of an 18-decimal IBC/ERC20 token)
 * to base units (e.g. "10000000" for 6 decimals, "100000000000000000000" for 18 decimals)
 * using exact decimal-string / BigInt scaling (no IEEE-754 multiplication overflow).
 */
export function toBaseUnits(displayAmount: number | string, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new Error(`Invalid decimals "${decimals}": must be a non-negative integer.`);
  }
  let raw: string;
  if (typeof displayAmount === 'number') {
    if (!Number.isFinite(displayAmount) || displayAmount < 0) {
      throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
    }
    if (displayAmount > Number.MAX_SAFE_INTEGER) {
      throw new Error(`Amount "${displayAmount}" is too large to convert to base units without precision loss.`);
    }
    raw = displayAmount === 0 ? '0' : String(displayAmount);
  } else if (typeof displayAmount === 'string') {
    const trimmed = displayAmount.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
      throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
    }
    if (trimmed.startsWith('-')) {
      const unsigned = trimmed.slice(1).split(/[eE]/)[0].replace('.', '');
      if (/[1-9]/.test(unsigned)) {
        throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
      }
      return '0';
    }
    raw = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
  } else {
    throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
  }

  const [mantissa, expStr] = raw.split(/[eE]/);
  const exp = expStr ? Number(expStr) : 0;
  if (!Number.isSafeInteger(exp)) {
    throw new Error(`Amount "${displayAmount}" is too large to convert to base units without precision loss.`);
  }
  const [intPart = '', fracPart = ''] = mantissa.split('.');
  const digits = (intPart + fracPart).replace(/^0+/, '');
  if (!digits) return '0';

  const shift = exp + decimals - fracPart.length;
  let result: bigint;
  if (shift >= 0) {
    // COIN_AMOUNT_LIMIT (2^255) has 77 decimal digits; guard before BigInt exponentiation.
    if (digits.length + shift > 78) {
      throw new Error(`Amount "${displayAmount}" is too large to convert to base units without precision loss.`);
    }
    result = BigInt(digits) * 10n ** BigInt(shift);
  } else {
    const cut = -shift;
    if (cut > digits.length) {
      result = 0n;
    } else if (cut === digits.length) {
      result = digits[0] >= '5' ? 1n : 0n;
    } else {
      const wholeStr = digits.slice(0, digits.length - cut);
      if (wholeStr.length > 78) {
        throw new Error(`Amount "${displayAmount}" is too large to convert to base units without precision loss.`);
      }
      result = BigInt(wholeStr) + (digits[digits.length - cut] >= '5' ? 1n : 0n);
    }
  }

  if (result >= COIN_AMOUNT_LIMIT) {
    throw new Error(`Amount "${displayAmount}" is too large to convert to base units without precision loss.`);
  }
  return result.toString();
}

// ── Duration & timestamp parsing ─────────────────────────────────────────────

/**
 * Unix epoch-seconds guard range (`1_000_000_000..=100_000_000_000`, spanning
 * 2001-09-09 through 5138-11-16 in seconds). BitBadges timestamps are always
 * Unix milliseconds (13 digits, e.g. `1800000000000`). Passing a 10-digit
 * epoch-seconds value where milliseconds or a relative ms duration is expected
 * either creates an already-expired 1970 timestamp or silently adds ~20.8 days
 * (`1_800_000_000 ms ≈ 20.83 d`) instead of the intended deadline.
 */
export const EPOCH_SECONDS_MIN = 1_000_000_000;
export const EPOCH_SECONDS_MAX = 100_000_000_000;
export const EPOCH_SECONDS_WARNING_CODE = 'WARN_EPOCH_SECONDS_INSTEAD_OF_MS';

export interface EpochSecondsErrorDetails {
  warningCode: typeof EPOCH_SECONDS_WARNING_CODE;
  input: string;
  flag?: string;
  detectedUnit: 'epoch_seconds' | 'epoch_seconds_with_ms_suffix' | 'epoch_seconds_with_s_suffix';
  expectedUnit: 'unix_ms_or_duration' | 'unix_ms' | 'relative_duration';
  suggestedMs: string;
  isoUtc: string;
  impliedRelativeDays?: number;
  fixHint: string;
}

export class EpochSecondsInputError extends Error {
  readonly code = 'invalid_input';
  readonly warningCode = EPOCH_SECONDS_WARNING_CODE;
  readonly fixHint: string;
  readonly hint: string;
  readonly details: EpochSecondsErrorDetails;

  constructor(message: string, details: EpochSecondsErrorDetails) {
    super(message);
    this.name = 'EpochSecondsInputError';
    this.fixHint = details.fixHint;
    this.hint = details.fixHint;
    this.details = details;
  }
}

export function isEpochSecondsValue(value: number | bigint): boolean {
  if (typeof value === 'bigint') {
    return value >= BigInt(EPOCH_SECONDS_MIN) && value <= BigInt(EPOCH_SECONDS_MAX);
  }
  return Number.isFinite(value) && value >= EPOCH_SECONDS_MIN && value <= EPOCH_SECONDS_MAX;
}

/**
 * Guard against 10-digit Unix epoch-seconds timestamps (`1_000_000_000..=100_000_000_000`)
 * being passed where Unix milliseconds or a relative duration is expected.
 * Throws {@link EpochSecondsInputError} with `WARN_EPOCH_SECONDS_INSTEAD_OF_MS`
 * and an actionable `fixHint` showing the exact millisecond conversion.
 */
export function assertNotEpochSeconds(
  input: string,
  opts: { mode?: 'timestamp' | 'unix_ms_only' | 'duration'; allowDuration?: boolean; flag?: string } = {}
): void {
  const trimmed = input.trim();
  const mode = opts.mode ?? 'timestamp';
  const allowDuration = mode === 'unix_ms_only' ? false : (opts.allowDuration ?? mode === 'timestamp');
  const flagPrefix = opts.flag ? ` for ${opts.flag}` : '';

  if (/^\d+$/.test(trimmed)) {
    const n = BigInt(trimmed);
    if (isEpochSecondsValue(n)) {
      const suggestedMs = String(n * 1000n);
      const isoUtc = new Date(Number(n) * 1000).toISOString();
      const isTimestampMode = mode === 'timestamp' || mode === 'unix_ms_only';
      const fixHint = isTimestampMode
        ? allowDuration
          ? `Multiply Unix seconds by 1000 for milliseconds ("${suggestedMs}") or pass a duration shorthand (e.g. "24h", "7d").`
          : `Multiply Unix seconds by 1000 for Unix epoch milliseconds ("${suggestedMs}").`
        : `Pass a relative duration shorthand (e.g. "24h", "7d", "30d"). If you meant an absolute deadline timestamp, pass Unix ms ("${suggestedMs}") on a deadline/expiration flag.`;
      const message = isTimestampMode
        ? `[${EPOCH_SECONDS_WARNING_CODE}] Value "${input}"${flagPrefix} looks like a Unix timestamp in SECONDS (${isoUtc}), not milliseconds. BitBadges timestamps use Unix milliseconds (13 digits). Fix: ${fixHint}`
        : `[${EPOCH_SECONDS_WARNING_CODE}] Value "${input}"${flagPrefix} looks like a Unix timestamp in SECONDS (${isoUtc}), but a relative duration is expected (e.g. "24h", "7d"). Fix: ${fixHint}`;
      throw new EpochSecondsInputError(message, {
        warningCode: EPOCH_SECONDS_WARNING_CODE,
        input,
        ...(opts.flag ? { flag: opts.flag } : {}),
        detectedUnit: 'epoch_seconds',
        expectedUnit: isTimestampMode ? (allowDuration ? 'unix_ms_or_duration' : 'unix_ms') : 'relative_duration',
        suggestedMs,
        isoUtc,
        fixHint
      });
    }
  }
}

const DURATION_MAP: Record<string, number> = {
  daily: 86400000,
  monthly: 2592000000, // 30 days
  annually: 31536000000 // 365 days
};

/**
 * Parse a duration shorthand (30d, 7d, 1h, monthly, annually, daily) to milliseconds string.
 * Rejects ambiguous epoch-seconds values (bare, `ms`-suffixed, or `s`-suffixed in
 * `1_000_000_000..=100_000_000_000`) so a Unix seconds timestamp can never silently
 * become a ~20.8-day relative offset.
 */
export function parseDuration(input: string): string {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();

  if (DURATION_MAP[lower]) return String(DURATION_MAP[lower]);

  // Bare integers in epoch-seconds range get an actionable conversion hint.
  assertNotEpochSeconds(trimmed, { mode: 'duration' });
  if (/^\d+$/.test(trimmed) && BigInt(trimmed) > BigInt(EPOCH_SECONDS_MAX)) {
    const err = new Error(
      `Invalid duration "${input}": looks like an absolute Unix ms timestamp, but a relative duration is expected (e.g. "24h", "7d", "30d").`
    ) as Error & { code: string; hint: string };
    err.code = 'invalid_input';
    err.hint = 'Pass a relative duration shorthand like "24h", "7d", or "30d".';
    throw err;
  }

  const match = lower.match(/^(\d+(?:\.\d+)?)\s*(d|h|m|s|ms)$/);
  if (!match) throw new Error(`Invalid duration "${input}". Examples: 30d, 7d, 1h, monthly, annually`);

  const value = parseFloat(match[1]);
  const unit = match[2];

  // Guard against epoch-seconds values suffixed with "ms" (e.g. `1800000000ms` -> 20.8 days!)
  // or "s" (e.g. `1800000000s` -> 57 years!), as well as 13-digit Unix ms timestamps with "ms".
  if (unit === 'ms') {
    if (isEpochSecondsValue(value)) {
      const secs = Math.round(value);
      const suggestedMs = String(BigInt(secs) * 1000n);
      const isoUtc = new Date(secs * 1000).toISOString();
      const impliedRelativeDays = Number((value / 86_400_000).toFixed(1));
      const fixHint = `Pass "${suggestedMs}" (Unix ms without "ms") for the ${isoUtc} deadline, or use an explicit relative duration like "24h", "7d", or "30d".`;
      throw new EpochSecondsInputError(
        `[${EPOCH_SECONDS_WARNING_CODE}] Ambiguous millisecond offset "${input}" (~${impliedRelativeDays} days) falls in the Unix epoch-seconds range (${EPOCH_SECONDS_MIN}..=${EPOCH_SECONDS_MAX}, ${isoUtc}). Passing a 10-digit Unix timestamp with "ms" silently adds ~${impliedRelativeDays} days instead of setting a deadline. Fix: ${fixHint}`,
        {
          warningCode: EPOCH_SECONDS_WARNING_CODE,
          input,
          detectedUnit: 'epoch_seconds_with_ms_suffix',
          expectedUnit: 'unix_ms_or_duration',
          suggestedMs,
          isoUtc,
          impliedRelativeDays,
          fixHint
        }
      );
    }
    if (value > EPOCH_SECONDS_MAX) {
      const stripped = String(Math.round(value));
      const fixHint = `Pass "${stripped}" (without "ms") for an absolute Unix ms timestamp, or use a relative duration like "24h" or "7d".`;
      const err = new Error(
        `Invalid relative duration "${input}": looks like an absolute Unix ms timestamp with an "ms" suffix. Fix: ${fixHint}`
      ) as Error & { code: string; hint: string };
      err.code = 'invalid_input';
      err.hint = fixHint;
      throw err;
    }
  } else if (unit === 's' && isEpochSecondsValue(value)) {
    const secs = Math.round(value);
    const suggestedMs = String(BigInt(secs) * 1000n);
    const isoUtc = new Date(secs * 1000).toISOString();
    const fixHint = `Pass "${suggestedMs}" (Unix ms) for the ${isoUtc} deadline, or use a relative duration like "24h", "7d", or "30d".`;
    throw new EpochSecondsInputError(
      `[${EPOCH_SECONDS_WARNING_CODE}] Ambiguous seconds duration "${input}" falls in the Unix epoch-seconds range (${EPOCH_SECONDS_MIN}..=${EPOCH_SECONDS_MAX}, ${isoUtc}). Fix: ${fixHint}`,
      {
        warningCode: EPOCH_SECONDS_WARNING_CODE,
        input,
        detectedUnit: 'epoch_seconds_with_s_suffix',
        expectedUnit: 'unix_ms_or_duration',
        suggestedMs,
        isoUtc,
        fixHint
      }
    );
  }

  const multipliers: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return String(Math.round(value * multipliers[unit]));
}

/**
 * Parse a duration shorthand OR an absolute Unix millisecond timestamp (`> 100_000_000_000`)
 * and return the absolute Unix ms timestamp as a string.
 * Rejects Unix epoch-seconds timestamps (`1_000_000_000..=100_000_000_000`) with
 * {@link EpochSecondsInputError} (`WARN_EPOCH_SECONDS_INSTEAD_OF_MS`).
 */
export function durationToTimestamp(input: string): string {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    assertNotEpochSeconds(trimmed, { mode: 'timestamp' });
    if (BigInt(trimmed) > BigInt(EPOCH_SECONDS_MAX)) {
      return trimmed;
    }
  }
  const ms = BigInt(parseDuration(trimmed));
  return String(BigInt(Date.now()) + ms);
}

/**
 * Resolve an order-expiry input to an absolute ms-since-epoch timestamp
 * (bigint). Accepts the same forms as the CLI's `parseTimeFlag` so a
 * builder reached via `bb build *` behaves identically to its end-user
 * `bb <noun> <verb>` sibling: a pure-digit Unix ms timestamp (`> 100_000_000_000`)
 * is used verbatim; a 10-digit epoch-seconds integer (`1_000_000_000..=100_000_000_000`)
 * is rejected with `WARN_EPOCH_SECONDS_INSTEAD_OF_MS`; anything else is duration
 * shorthand (`now + duration`); an omitted/empty input falls back to `now + defaultMs`.
 */
export function resolveExpiration(input: string | undefined, defaultMs: number): bigint {
  const trimmed = (input ?? '').trim();
  if (trimmed.length === 0) return BigInt(Date.now() + defaultMs);
  if (/^\d+$/.test(trimmed)) {
    assertNotEpochSeconds(trimmed, { mode: 'timestamp' });
    if (BigInt(trimmed) > BigInt(EPOCH_SECONDS_MAX)) {
      return BigInt(trimmed);
    }
  }
  return BigInt(Date.now()) + BigInt(parseDuration(trimmed));
}

// ── Unique ID generation ─────────────────────────────────────────────────────

export function uniqueId(prefix?: string): string {
  const rand = hexlify(randomBytes(8)).slice(2);
  return prefix ? `${prefix}-${rand}` : rand;
}

/**
 * Deterministic id derived from a seed: identical seeds always yield the
 * identical id. Use this — never `Math.random()` or `uniqueId()` — for
 * any approval/tracker id, so two builder calls with the same params
 * produce byte-identical, diff-able, replayable on-chain artifacts.
 * Distinct seeds yield distinct ids, so multiple instances targeting the
 * same collection don't collide.
 */
export function stableHashId(prefix: string, seed: string | object): string {
  const data = typeof seed === 'string' ? seed : JSON.stringify(seed);
  const hash = sha256(toUtf8Bytes(data)).slice(2, 18);
  return `${prefix}-${hash}`;
}

// ── Common builder helpers ───────────────────────────────────────────────────

/**
 * Per-preset metadata field shape. Approvals are functional/text-based and
 * MUST NOT carry an image; everything else requires name + image + description.
 */
export type MetadataPreset = 'collection' | 'token' | 'aliasPath' | 'wrapperPath' | 'addressList' | 'dynamicStore' | 'approval';

/**
 * Inline metadata input for the two-mode builder contract. Approvals
 * pass `inlineMetadata: { name, description }` (no image); every other
 * preset requires `name`, `image`, and `description`.
 */
export interface InlineMetadataInput {
  name: string;
  description: string;
  /** Required for every preset except `approval`. */
  image?: string;
  /** Optional pass-through fields, serialized verbatim into customData. */
  bannerImage?: string;
  category?: string;
  externalUrl?: string;
  tags?: string[];
  socials?: Record<string, string>;
  attributes?: { type: string; name: string; value: string | number | boolean }[];
}

/**
 * Two accepted modes per metadata-bearing entity:
 *   1. `{ uri }` — caller has already hosted the JSON; goes straight to
 *      the on-chain `uri` field, customData stays empty.
 *   2. `{ inlineMetadata }` — serialized to JSON and stashed in
 *      customData; on-chain `uri` stays empty.
 */
export type MetadataSource = { uri: string; inlineMetadata?: undefined } | { uri?: undefined; inlineMetadata: InlineMetadataInput };

/** Thrown when neither mode is satisfied for a required metadata entity. */
export class MetadataMissingError extends Error {
  constructor(label: string, requiredFields: string[]) {
    super(`${label}: metadata is required. Pass either { uri: "..." } or { inlineMetadata: { ${requiredFields.join(', ')} } }.`);
    this.name = 'MetadataMissingError';
  }
}

function requiredFieldsFor(preset: MetadataPreset): string[] {
  if (preset === 'approval') return ['name', 'description'];
  return ['name', 'image', 'description'];
}

function validateInlineMetadata(meta: InlineMetadataInput, preset: MetadataPreset, label: string): void {
  if (!meta.name || typeof meta.name !== 'string') {
    throw new MetadataMissingError(label, requiredFieldsFor(preset));
  }
  if (!meta.description || typeof meta.description !== 'string') {
    throw new MetadataMissingError(label, requiredFieldsFor(preset));
  }
  if (preset === 'approval') {
    if (meta.image && meta.image !== '') {
      throw new Error(`${label}: approval metadata must not include image (approvals are text-only).`);
    }
  } else {
    if (!meta.image || typeof meta.image !== 'string') {
      throw new MetadataMissingError(label, requiredFieldsFor(preset));
    }
  }
}

/**
 * Resolve a MetadataSource into the on-chain `(uri, customData)` pair.
 * Throws `MetadataMissingError` when neither mode is provided. Inline
 * mode serializes the validated metadata into customData; URI mode
 * leaves customData empty.
 */
export function resolveMetadataPair(source: MetadataSource | undefined, preset: MetadataPreset, label: string): { uri: string; customData: string } {
  if (!source) throw new MetadataMissingError(label, requiredFieldsFor(preset));
  if (source.uri !== undefined) {
    if (typeof source.uri !== 'string' || source.uri.length === 0) {
      throw new MetadataMissingError(label, requiredFieldsFor(preset));
    }
    return { uri: source.uri, customData: '' };
  }
  validateInlineMetadata(source.inlineMetadata, preset, label);
  // Serialize only the known fields — drop anything caller passes that
  // isn't part of InlineMetadataInput so customData stays predictable.
  const { name, description, image, bannerImage, category, externalUrl, tags, socials, attributes } = source.inlineMetadata;
  const payload: Record<string, unknown> = { name, description };
  if (preset !== 'approval' && image) payload.image = image;
  if (bannerImage) payload.bannerImage = bannerImage;
  if (category) payload.category = category;
  if (externalUrl) payload.externalUrl = externalUrl;
  if (tags) payload.tags = tags;
  if (socials) payload.socials = socials;
  if (attributes) payload.attributes = attributes;
  return { uri: '', customData: JSON.stringify(payload) };
}

/**
 * Build a per-token metadata entry. The caller supplies a token id
 * (or range) and a metadata source; the returned entry is ready to
 * push into `tokenMetadata: [...]`.
 */
export function tokenMetadataEntry(tokenIds: { start: string; end: string }[] | string, source: MetadataSource, label?: string) {
  const ids = typeof tokenIds === 'string' ? [{ start: tokenIds, end: tokenIds }] : tokenIds;
  const display = label || (typeof tokenIds === 'string' ? `token ${tokenIds}` : 'token');
  const { uri, customData } = resolveMetadataPair(source, 'token', display);
  return { uri, customData, tokenIds: ids };
}

/**
 * Normalize an optional creator address passed into a core builder.
 *
 * - Empty / undefined → `""` (preserves unsigned-template default).
 * - `"Mint"` or `bb1...` → trimmed as-is.
 * - Valid 42-char `0x...` EVM address → canonical `bb1...` bech32 address.
 * - Anything else → throws a clear invalid-address error.
 */
export function normalizeCreatorAddress(creator?: string): string {
  if (!creator) return '';
  const trimmed = creator.trim();
  if (!trimmed) return '';
  if (trimmed === 'Mint' || trimmed.startsWith('bb1')) return trimmed;
  if (/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    const converted = convertToBitBadgesAddress(trimmed);
    if (converted) return converted;
  }
  throw new Error(`Invalid creator address "${creator}". Expected a valid bb1... or 0x... address.`);
}

/**
 * Build a complete MsgUniversalUpdateCollection with collectionId "0" (new collection).
 * Output is wrapped in { typeUrl, value } for direct use with signing clients.
 *
 * Collection metadata + at least one tokenMetadata entry are REQUIRED — the
 * builder throws `MetadataMissingError` if neither a uri nor an
 * inlineMetadata source is provided. There is no placeholder fallback.
 */
export function buildMsg(params: {
  collectionApprovals: any[];
  validTokenIds?: any[];
  standards?: string[];
  collectionPermissions?: any;
  creator?: string;
  manager?: string;
  /** Either pre-resolved `{uri, customData}` or a MetadataSource. Required. */
  collectionMetadata: { uri: string; customData: string } | MetadataSource;
  /**
   * Pre-resolved token metadata entries (already shaped via
   * `tokenMetadataEntry`). Required — must have at least one entry.
   */
  tokenMetadata: { uri: string; customData: string; tokenIds: any[] }[];
  customData?: string;
  defaultBalances?: any;
  invariants?: any;
  aliasPathsToAdd?: any[];
  cosmosCoinWrapperPathsToAdd?: any[];
  mintEscrowCoinsToTransfer?: any[];
  /**
   * Per-approval metadata. Map approvalId → MetadataSource. Approvals
   * not listed here keep an empty `(uri, customData)` pair on the
   * emitted msg — that's only valid when the approval will never need
   * a frontend-rendered card.
   */
  approvalMetadata?: Record<string, MetadataSource>;
}) {
  const collectionMetadata = isPair(params.collectionMetadata)
    ? params.collectionMetadata
    : resolveMetadataPair(params.collectionMetadata, 'collection', 'collectionMetadata');

  if (!Array.isArray(params.tokenMetadata) || params.tokenMetadata.length === 0) {
    throw new MetadataMissingError('tokenMetadata', ['name', 'image', 'description']);
  }

  const collectionApprovals = params.collectionApprovals.map((a: any) => {
    const src = params.approvalMetadata?.[a.approvalId];
    if (src) {
      const { uri, customData } = resolveMetadataPair(src, 'approval', `approval "${a.approvalId}"`);
      return { ...a, uri, customData };
    }
    if (a.uri || a.customData) return a;
    return { ...a, uri: '', customData: '' };
  });

  const msg: any = {
    typeUrl: '/tokenization.MsgUniversalUpdateCollection',
    value: {
      creator: params.creator || '',
      collectionId: '0',
      updateValidTokenIds: true,
      validTokenIds: params.validTokenIds || [{ start: '1', end: '1' }],
      updateCollectionPermissions: true,
      collectionPermissions: params.collectionPermissions || baselinePermissions(),
      updateManager: true,
      manager: params.manager || '',
      updateCollectionMetadata: true,
      collectionMetadata,
      updateTokenMetadata: true,
      tokenMetadata: params.tokenMetadata,
      updateCustomData: true,
      customData: params.customData || '',
      updateCollectionApprovals: true,
      collectionApprovals,
      updateStandards: true,
      standards: params.standards || [],
      updateIsArchived: false,
      isArchived: false,
      defaultBalances: params.defaultBalances || defaultBalances(),
      mintEscrowCoinsToTransfer: params.mintEscrowCoinsToTransfer || [],
      invariants: params.invariants || undefined,
      aliasPathsToAdd: params.aliasPathsToAdd || [],
      cosmosCoinWrapperPathsToAdd: params.cosmosCoinWrapperPathsToAdd || []
    }
  };

  return msg;
}

function isPair(v: any): v is { uri: string; customData: string } {
  return v && typeof v === 'object' && typeof v.uri === 'string' && typeof v.customData === 'string';
}

/**
 * Hardcoded inline metadata for a builder-emitted approval.
 *
 * Approvals are text-only (no image). Builders use this to attach a
 * template-specific name + description to each approval so the
 * indexer can surface meaningful details without a remote fetch.
 *
 * Spread directly into an approval object alongside `approvalId`:
 *
 *   {
 *     approvalId: 'bounty-accept',
 *     ...approvalMetadata('Accept bounty', 'Verifier approves...'),
 *     ...rest
 *   }
 *
 * The values are intentionally NOT user-customizable — they describe
 * what the approval IS within the template.
 */
export function approvalMetadata(name: string, description: string): { customData: string } {
  return { customData: JSON.stringify({ name, description }) };
}

/**
 * Helper for builders that accept flat `name`/`description`/`image`/`uri`
 * params (the historical CLI shape). Resolves to a MetadataSource —
 * `{uri}` if a uri is given, `{inlineMetadata}` otherwise. Throws via
 * resolveMetadataPair downstream when neither is satisfied.
 */
export function metadataFromFlat(params: { uri?: string; name?: string; description?: string; image?: string }): MetadataSource | undefined {
  if (params.uri && params.uri.length > 0) return { uri: params.uri };
  if (params.name || params.description || params.image) {
    return {
      inlineMetadata: {
        name: params.name || '',
        description: params.description || '',
        image: params.image
      }
    };
  }
  return undefined;
}

/**
 * Wrap a user-level approval in MsgUpdateUserApprovals { typeUrl, value }.
 * Caller provides the collectionId and either outgoing or incoming approval.
 */
export function buildUserApprovalMsg(params: {
  collectionId: string;
  /**
   * Optional creator override. The CLI's `emit()` backfills this from
   * the `--creator` flag after build, so most templates don't need to
   * pass it through. Provided here for callers that want to set it
   * explicitly (e.g. unit tests, other tooling).
   */
  creator?: string;
  outgoingApprovals?: any[];
  incomingApprovals?: any[];
}) {
  return {
    typeUrl: '/tokenization.MsgUpdateUserApprovals',
    value: {
      creator: params.creator || '',
      collectionId: params.collectionId,
      updateOutgoingApprovals: (params.outgoingApprovals?.length ?? 0) > 0,
      outgoingApprovals: params.outgoingApprovals || [],
      updateIncomingApprovals: (params.incomingApprovals?.length ?? 0) > 0,
      incomingApprovals: params.incomingApprovals || []
    }
  };
}

// ── Permission helpers ───────────────────────────────────────────────────────

/**
 * Bare action permission — used for canDeleteCollection, canArchiveCollection,
 * canUpdateStandards, canUpdateCustomData, canUpdateManager,
 * canUpdateCollectionMetadata, canAddMoreAliasPaths,
 * canAddMoreCosmosCoinWrapperPaths. These permission types take no extra
 * scoping fields.
 */
export function alwaysLockedPermission() {
  return { permanentlyPermittedTimes: [], permanentlyForbiddenTimes: FOREVER };
}

/**
 * Token-scoped action permission — used for canUpdateValidTokenIds and
 * canUpdateTokenMetadata, which require a `tokenIds` field that narrows
 * which token IDs the permission applies to. Defaults to all token IDs.
 */
export function alwaysLockedTokenIdsPermission() {
  return {
    tokenIds: FOREVER,
    permanentlyPermittedTimes: [],
    permanentlyForbiddenTimes: FOREVER
  };
}

/**
 * Approval-scoped action permission — used for canUpdateCollectionApprovals.
 * Requires fromListId / toListId / initiatedByListId plus tokenIds and
 * transferTimes. Defaults to "all approvals, forever" so the resulting
 * permission locks the whole approval set.
 *
 * Fields mirror the chain proto `CollectionApprovalPermission` (9 fields).
 * Earlier revisions of this helper also emitted `amountTrackerId` and
 * `challengeTrackerId`, but those don't exist on the permission proto —
 * the chain binary's strict JSON parser rejects them with
 * `unknown field "amountTrackerId" in types.CollectionApprovalPermission`.
 */
/**
 * Mint-scoped approval lock: the manager can never edit or remove approvals
 * whose `fromListId` is "Mint", but may still add or change transfer-side
 * approvals. This is what the reviewer's `mint_approvals_can_be_modified`
 * rule looks for (`hasScopedMintLock` in core/audit.ts), and it is the
 * safe default for any collection with a public faucet: without it, a
 * manager could re-point the mint to themselves for free after launch.
 */
export function mintLockedCollectionApprovalPermission() {
  return { ...alwaysLockedCollectionApprovalPermission(), fromListId: 'Mint' };
}

export function alwaysLockedCollectionApprovalPermission() {
  return {
    fromListId: 'All',
    toListId: 'All',
    initiatedByListId: 'All',
    transferTimes: FOREVER,
    tokenIds: FOREVER,
    ownershipTimes: FOREVER,
    approvalId: 'All',
    permanentlyPermittedTimes: [],
    permanentlyForbiddenTimes: FOREVER
  };
}

/**
 * Baseline collection-permission set used as the default when a
 * template doesn't override. **NOT actually empty** — six fields
 * are pre-locked via `alwaysLockedPermission()`:
 *
 *   canDeleteCollection           locked (safety: never burn the collection)
 *   canArchiveCollection          locked (safety: never archive)
 *   canUpdateStandards            locked (the standards tag commits the schema)
 *   canUpdateCustomData           locked (no ad-hoc proto-level mutations)
 *   canUpdateValidTokenIds        locked (supply immutability)
 *   canAddMoreAliasPaths          locked (no post-create alias path expansion)
 *   canAddMoreCosmosCoinWrapperPaths locked (same for wrapper paths)
 *
 * The four permissions left OPEN (empty array = neutral):
 *
 *   canUpdateManager              manager can be rotated
 *   canUpdateCollectionMetadata   manager can update the collection metadata URI
 *   canUpdateTokenMetadata        manager can update per-token metadata
 *   canUpdateCollectionApprovals  approval set can still be edited
 *
 * This is the "safe default for most mintable token collections" — the
 * metadata + manager + approvals can still evolve, but the collection
 * itself can't be deleted or have its standards/tokenIds shifted under
 * holders. Templates that need total immutability use
 * `frozenPermissions()` instead. Templates that need fully neutral
 * (everything mutable) should construct their own permission object.
 */
export function baselinePermissions() {
  return {
    canDeleteCollection: [alwaysLockedPermission()],
    canArchiveCollection: [alwaysLockedPermission()],
    canUpdateStandards: [alwaysLockedPermission()],
    canUpdateCustomData: [alwaysLockedPermission()],
    canUpdateManager: [],
    canUpdateCollectionMetadata: [],
    canUpdateValidTokenIds: [alwaysLockedTokenIdsPermission()],
    canUpdateTokenMetadata: [],
    canUpdateCollectionApprovals: [],
    canAddMoreAliasPaths: [alwaysLockedPermission()],
    canAddMoreCosmosCoinWrapperPaths: [alwaysLockedPermission()]
  };
}

/** @deprecated Renamed to `baselinePermissions` — this helper returns
 * the default-locked permission set, not an actually-empty one. Kept as
 * an alias for one release so external consumers (if any) don't break. */
export const emptyPermissions = baselinePermissions;

export function frozenPermissions() {
  return {
    canDeleteCollection: [alwaysLockedPermission()],
    canArchiveCollection: [alwaysLockedPermission()],
    canUpdateStandards: [alwaysLockedPermission()],
    canUpdateCustomData: [alwaysLockedPermission()],
    canUpdateManager: [alwaysLockedPermission()],
    canUpdateCollectionMetadata: [alwaysLockedPermission()],
    canUpdateValidTokenIds: [alwaysLockedTokenIdsPermission()],
    canUpdateTokenMetadata: [alwaysLockedTokenIdsPermission()],
    canUpdateCollectionApprovals: [alwaysLockedCollectionApprovalPermission()],
    canAddMoreAliasPaths: [alwaysLockedPermission()],
    canAddMoreCosmosCoinWrapperPaths: [alwaysLockedPermission()]
  };
}

// ── Default balances ─────────────────────────────────────────────────────────

export function defaultBalances(
  overrides?: Partial<{
    autoApproveAllIncomingTransfers: boolean;
    autoApproveSelfInitiatedOutgoingTransfers: boolean;
    autoApproveSelfInitiatedIncomingTransfers: boolean;
  }>
) {
  return {
    balances: [],
    outgoingApprovals: [],
    incomingApprovals: [],
    autoApproveAllIncomingTransfers: true,
    autoApproveSelfInitiatedOutgoingTransfers: true,
    autoApproveSelfInitiatedIncomingTransfers: true,
    userPermissions: {
      canUpdateIncomingApprovals: [],
      canUpdateOutgoingApprovals: [],
      canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
      canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
      canUpdateAutoApproveAllIncomingTransfers: []
    },
    ...overrides
  };
}

// ── Approval template helpers ────────────────────────────────────────────────

export function zeroAmounts(trackerId?: string) {
  return {
    overallApprovalAmount: '0',
    perToAddressApprovalAmount: '0',
    perFromAddressApprovalAmount: '0',
    perInitiatedByAddressApprovalAmount: '0',
    amountTrackerId: trackerId || '',
    resetTimeIntervals: { startTime: '0', intervalLength: '0' }
  };
}

export function zeroMaxTransfers(trackerId?: string) {
  return {
    overallMaxNumTransfers: '0',
    perToAddressMaxNumTransfers: '0',
    perFromAddressMaxNumTransfers: '0',
    perInitiatedByAddressMaxNumTransfers: '0',
    amountTrackerId: trackerId || '',
    resetTimeIntervals: { startTime: '0', intervalLength: '0' }
  };
}

export function mintToBurnBalances() {
  return {
    manualBalances: [],
    incrementedBalances: {
      startBalances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FOREVER }],
      incrementTokenIdsBy: '0',
      incrementOwnershipTimesBy: '0',
      durationFromTimestamp: '0',
      allowOverrideTimestamp: false,
      recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
      allowOverrideWithAnyValidToken: false,
      allowAmountScaling: false,
      maxScalingMultiplier: '0'
    },
    orderCalculationMethod: {
      useOverallNumTransfers: true,
      usePerToAddressNumTransfers: false,
      usePerFromAddressNumTransfers: false,
      usePerInitiatedByAddressNumTransfers: false,
      useMerkleChallengeLeafIndex: false,
      challengeTrackerId: ''
    }
  };
}

export function scalingBalances(amount: string, maxMultiplier?: string) {
  return {
    manualBalances: [],
    incrementedBalances: {
      startBalances: [{ amount, tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FOREVER }],
      incrementTokenIdsBy: '0',
      incrementOwnershipTimesBy: '0',
      durationFromTimestamp: '0',
      allowOverrideTimestamp: false,
      recurringOwnershipTimes: { startTime: '0', intervalLength: '0', chargePeriodLength: '0' },
      allowOverrideWithAnyValidToken: false,
      allowAmountScaling: true,
      maxScalingMultiplier: maxMultiplier || MAX_UINT128
    },
    orderCalculationMethod: {
      useOverallNumTransfers: true,
      usePerToAddressNumTransfers: false,
      usePerFromAddressNumTransfers: false,
      usePerInitiatedByAddressNumTransfers: false,
      useMerkleChallengeLeafIndex: false,
      challengeTrackerId: ''
    }
  };
}

// ── Alias path builder ───────────────────────────────────────────────────────

/**
 * Build an alias path for a denom. PathMetadata only accepts
 * `{ uri, customData }` — the image belongs inside the off-chain JSON
 * referenced by `metadata.uri`. We emit placeholder URIs by default so
 * users / agents can either (a) leave them and substitute after upload
 * via `builder metadata apply`, or (b) pass a real URI up front.
 *
 * @param image Optional image URI. Kept in the parameter list for callers
 *   that already pass it, but currently unused — the image must live in
 *   the off-chain JSON, not the on-chain PathMetadata. Will be surfaced
 *   through the metadata placeholder system.
 */
/**
 * Validate a candidate cosmos wrapper path denom or symbol against the
 * chain regex `^[a-zA-Z_{}-]+$` (enforced by
 * `ValidateCosmosWrapperPathSymbol`, chain side validate_basic.go:80-94).
 *
 * THROWS if the input contains any disallowed character (e.g. a digit in
 * "vUSDC9"). Previously this silently stripped them, so `--symbol vUSDC1`
 * became `vUSDC` with no warning — a band-aid coercion that produced a
 * wrapper denom the user never asked for. Per the throw-not-bandaid
 * rule, surface a clear error and let the user fix the input.
 */
export function sanitizeCosmosPathName(input: string, label: 'denom' | 'symbol' = 'symbol'): string {
  const cleaned = input.replace(/[^a-zA-Z_{}\-]/g, '');
  if (cleaned.length === 0) {
    throw new Error(
      `${label} "${input}" has no valid characters. Provide a value containing at least one letter (a-zA-Z), underscore, brace, or dash — no digits or other symbols.`
    );
  }
  if (cleaned !== input) {
    throw new Error(
      `${label} "${input}" contains characters the chain rejects (only a-zA-Z, _, {, }, - are allowed — no digits). Did you mean "${cleaned}"? Pass that explicitly if so.`
    );
  }
  return cleaned;
}

/**
 * Build an alias path entry for aliasPathsToAdd. Each path requires
 * BOTH a path-level metadata source AND a denom-unit metadata source —
 * they're two separate on-chain `(uri, customData)` pairs. Pass either
 * `{ uri }` or `{ inlineMetadata: { name, image, description } }` for
 * each (per the per-preset shape).
 */
export function buildAliasPath(params: {
  denom: string;
  symbol: string;
  decimals: number;
  pathMetadata: MetadataSource;
  unitMetadata: MetadataSource;
  // Token-ID range this alias path wraps. Defaults to [{1,1}] for the
  // common single-token case. Multi-token collections (e.g. prediction
  // markets which need a separate uno path for token 2) must pass their
  // target range explicitly — otherwise the path silently wraps the
  // wrong token and round-trip validators fall over.
  tokenIdRange?: { start: string; end: string };
}) {
  const { denom, symbol, decimals } = params;
  const tokenIdRange = params.tokenIdRange ?? { start: '1', end: '1' };
  // Chain rule: denom unit decimals must be > 0. The chain rejects
  // `decimals: '0'` with "denom unit decimals cannot be 0". Fail fast at
  // build time so callers get a clear error instead of a chain rejection
  // ten steps later.
  if (!Number.isInteger(decimals) || decimals < 1) {
    throw new Error(
      `buildAliasPath: decimals must be an integer >= 1 (got ${decimals}). Use 1 for whole-unit-only tokens (e.g. NFTs that still need an alias path) or skip the alias path entirely if no fungible representation is needed.`
    );
  }
  // Both denom and symbol must satisfy the chain's wrapper-path regex
  // (`[a-zA-Z_{}-]+`). Validate up-front so callers get a clear error
  // instead of a chain "invalid characters" rejection at simulate time.
  const re = /^[a-zA-Z_{}\-]+$/;
  if (!re.test(denom)) {
    throw new Error(
      `buildAliasPath: denom "${denom}" contains invalid characters. Allowed: a-zA-Z, _, {, }, -. Use sanitizeCosmosPathName() to clean user input.`
    );
  }
  if (!re.test(symbol)) {
    throw new Error(
      `buildAliasPath: symbol "${symbol}" contains invalid characters. Allowed: a-zA-Z, _, {, }, -. Use sanitizeCosmosPathName() to clean user input.`
    );
  }
  // Chain rule: denom and symbol can't be the same string because the
  // chain validates them against a SHARED `symbolPaths` map per tx
  // (msg_server_universal_update_collection.go validatePathSymbols).
  // We already work around this by leaving the path-level symbol empty
  // below; this guard catches any caller that might pass the same
  // string for both fields explicitly.
  if (denom === symbol) {
    throw new Error(
      `buildAliasPath: denom and symbol cannot be identical ("${denom}"). The chain rejects this with "duplicate denom unit symbol" because both fields are validated against the same per-tx map. Use different strings (e.g. denom="usymbol", symbol="SYMBOL").`
    );
  }
  const pathPair = resolveMetadataPair(params.pathMetadata, 'aliasPath', `aliasPath "${denom}".metadata`);
  const unitPair = resolveMetadataPair(params.unitMetadata, 'aliasPath', `aliasPath "${denom}".denomUnits[0].metadata`);
  return {
    denom,
    conversion: {
      sideA: { amount: '1' },
      sideB: [{ amount: '1', tokenIds: [tokenIdRange], ownershipTimes: FOREVER }]
    },
    // Path-level symbol intentionally LEFT EMPTY. The chain validates
    // path-level symbols and denom-unit-level symbols against the SAME
    // `symbolPaths` map per tx (validatePathSymbols in
    // msg_server_universal_update_collection.go:673). When both are set
    // to the same string, the second insertion fails with "duplicate
    // denom unit symbol", even though there's only one alias path with
    // one denom unit. Skipping the path-level entry (chain check is
    // gated on `if pathSymbol != ""`) avoids the spurious collision
    // while keeping the user-facing symbol on the denom unit, which is
    // what the frontend / wallets actually display.
    symbol: '',
    denomUnits: [
      {
        decimals: String(decimals),
        symbol,
        isDefaultDisplay: true,
        metadata: unitPair
      }
    ],
    metadata: pathPair
  };
}

// ── IBC backed path helpers ──────────────────────────────────────────────────

export function ibcBackedInvariants(ibcDenom: string) {
  return {
    noCustomOwnershipTimes: false,
    maxSupplyPerId: '0',
    noForcefulPostMintTransfers: false,
    disablePoolCreation: false,
    cosmosCoinBackedPath: {
      conversion: {
        sideA: { amount: '1', denom: ibcDenom },
        sideB: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: FOREVER }]
      }
    }
  };
}

export { generateAliasAddressForIBCBackedDenom };
