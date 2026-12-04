/**
 * Shared utilities for CLI template builders.
 * @module core/builders/shared
 */
import { hexlify, randomBytes, sha256, toUtf8Bytes } from 'ethers';
import { MAINNET_COINS_REGISTRY, SYMBOL_INPUT_ALIASES, type CoinDetails } from '../../common/constants.js';
import { generateAliasAddressForIBCBackedDenom } from '../aliases.js';

// ── Constants ────────────────────────────────────────────────────────────────

export const MAX_UINT64 = '18446744073709551615';
/**
 * 128-bit ceiling for 18-decimal coin-scaled amounts, `mustOwnTokens.amountRange.end`,
 * and `maxScalingMultiplier` (since `MAX_UINT64` is only ~18.44 BADGE at 18 decimals).
 * Fits safely inside Go `sdkmath.Uint` (256-bit), Rust `u128`, and JS `BigInt`.
 */
export const MAX_UINT128 = '340282366920938463463374607431768211455';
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
 * Also accepts raw denoms (ibc/..., abadge, legacy ubadge) for pass-through.
 * Uses mainnet registry. If a coin doesn't exist on your target chain, the tx will fail on-chain.
 */
export function resolveCoin(symbolOrDenom: string): ResolvedCoin {
  const registry = MAINNET_COINS_REGISTRY;

  // Try direct match first (raw denom like abadge, legacy ubadge, or ibc/...)
  const direct = registry[symbolOrDenom];
  if (direct) {
    return { denom: direct.baseDenom, symbol: direct.symbol, decimals: Number(direct.decimals), image: direct.image };
  }

  // Try symbol lookup (case-insensitive), preferring non-deprecated canonical entries
  const upper = symbolOrDenom.toUpperCase();
  let deprecatedMatch: CoinDetails | undefined;
  for (const [, details] of Object.entries(registry)) {
    if (details.symbol.toUpperCase() === upper) {
      if (!details.deprecated) {
        return { denom: details.baseDenom, symbol: details.symbol, decimals: Number(details.decimals), image: details.image };
      }
      if (!deprecatedMatch) deprecatedMatch = details;
    }
  }
  if (deprecatedMatch) {
    return { denom: deprecatedMatch.baseDenom, symbol: deprecatedMatch.symbol, decimals: Number(deprecatedMatch.decimals), image: deprecatedMatch.image };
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
  // (Legacy ubadge is already caught by the direct-match above.)
  if (/^u[a-z0-9]+$/.test(symbolOrDenom)) {
    const aliasSymbol = symbolOrDenom.slice(1).toUpperCase();
    const match = Object.values(registry).find((d) => !d.deprecated && d.symbol.toUpperCase() === aliasSymbol);
    if (match) {
      throw new Error(
        `Unknown coin "${symbolOrDenom}". On BitBadges, ${match.symbol} is the denom ` +
          `"${match.baseDenom}", not the Cosmos micro-denom spelling. ` +
          `Pass "${match.symbol}" or the full denom "${match.baseDenom}".`
      );
    }
  }

  const supported = Object.values(registry)
    .map((c) => c.symbol)
    .filter((s, i, a) => a.indexOf(s) === i)
    .join(', ');
  throw new Error(`Unknown coin "${symbolOrDenom}". Supported: ${supported}`);
}

/**
 * Convert a display-unit amount (e.g. 10 USDC or 1 BADGE) to base units using
 * exact BigInt decimal scaling (no float `10 ** decimals` multiplication).
 */
export function toBaseUnits(displayAmount: number | string, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new Error(`Invalid decimals "${decimals}": must be a non-negative integer.`);
  }
  if (typeof displayAmount === 'number') {
    if (!Number.isFinite(displayAmount) || displayAmount < 0) {
      throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
    }
    if (displayAmount > Number.MAX_SAFE_INTEGER) {
      throw new Error(`Amount "${displayAmount}" is too large to convert to base units without precision loss.`);
    }
  } else if (typeof displayAmount === 'string') {
    const trimmed = displayAmount.trim();
    if (trimmed.length === 0) {
      throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
    }
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
      throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
    }
    if (trimmed.startsWith('-')) {
      throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
    }
  } else {
    throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
  }

  const rawStr = String(displayAmount).trim().replace(/^\+/, '');
  const match = rawStr.match(/^(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
  if (!match || (!match[1] && !match[2])) {
    throw new Error(`Invalid amount "${displayAmount}": must be a finite, non-negative number.`);
  }
  const [, intRaw = '', fracRaw = '', expStr] = match;
  const exp = expStr ? parseInt(expStr, 10) : 0;
  // Combine digits and shift decimal point by (exp + decimals).
  const combined = intRaw + fracRaw;
  const shift = exp + decimals - fracRaw.length;
  if (shift >= 0) {
    const scaled = (combined.replace(/^0+/, '') || '0') + '0'.repeat(shift);
    return BigInt(scaled).toString();
  }
  // Fractional base units remaining: round half-up via BigInt.
  const cut = combined.length + shift;
  let intDigits: string;
  let nextDigit: number;
  if (cut <= 0) {
    intDigits = '0';
    nextDigit = cut === 0 ? parseInt(combined[0] || '0', 10) : 0;
  } else {
    intDigits = combined.slice(0, cut);
    nextDigit = parseInt(combined[cut] || '0', 10);
  }
  let base = BigInt(intDigits || '0');
  if (nextDigit >= 5) {
    base += 1n;
  }
  return base.toString();
}

// ── Duration parsing ─────────────────────────────────────────────────────────

const DURATION_MAP: Record<string, number> = {
  daily: 86400000,
  monthly: 2592000000, // 30 days
  annually: 31536000000 // 365 days
};

/**
 * Parse a duration shorthand (30d, 7d, 1h, monthly, annually, daily) to milliseconds string.
 */
export function parseDuration(input: string): string {
  const lower = input.toLowerCase();

  if (DURATION_MAP[lower]) return String(DURATION_MAP[lower]);

  const match = lower.match(/^(\d+(?:\.\d+)?)\s*(d|h|m|s|ms)$/);
  if (!match) throw new Error(`Invalid duration "${input}". Examples: 30d, 7d, 1h, monthly, annually`);

  const value = parseFloat(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return String(Math.round(value * multipliers[unit]));
}

/**
 * Parse a duration and return the absolute timestamp (now + duration) as a string.
 */
export function durationToTimestamp(input: string): string {
  const ms = Number(parseDuration(input));
  return String(Date.now() + ms);
}

/**
 * Resolve an order-expiry input to an absolute ms-since-epoch timestamp
 * (bigint). Accepts the same forms as the CLI's `parseTimeFlag` so a
 * builder reached via `bb build *` behaves identically to its end-user
 * `bb <noun> <verb>` sibling: a pure-digit string ≥10 chars is raw
 * ms-since-epoch; anything else is duration shorthand (now + duration);
 * an omitted/empty input falls back to `now + defaultMs`. Invalid
 * durations throw (producer-side, consistent with the no-band-aid rule).
 */
export function resolveExpiration(input: string | undefined, defaultMs: number): bigint {
  const trimmed = (input ?? '').trim();
  if (trimmed.length === 0) return BigInt(Date.now() + defaultMs);
  if (/^\d+$/.test(trimmed) && trimmed.length >= 10) return BigInt(trimmed);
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
      maxScalingMultiplier: maxMultiplier || MAX_UINT64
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
