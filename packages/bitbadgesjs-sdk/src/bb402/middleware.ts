/**
 * BB-402 Credential-Gated HTTP Middleware & Core Verification Engine (BB-366).
 *
 * Implements challenge-response token-ownership gating with:
 * - Single-use `NonceStore` (`InMemoryNonceStore` with TTL eviction) defeating replay & expiration attacks
 * - Constant-time HMAC verifier (`crypto.timingSafeEqual`) + pluggable cryptographic signature verifiers
 * - Pluggable `OwnershipChecker` verifying collectionId, tokenIds, minBalance (BigInt), and non-expired ownershipTimes
 * - x402 interoperability (`parseX402Header` + fallback `x402Verifier`)
 * - Express (`bb402ExpressMiddleware`) and Web Standard Fetch / Hono / Next.js (`bb402FetchMiddleware`) adapters
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface TokenIdRange {
  start: string;
  end: string;
}

export interface Bb402Requirement {
  collectionId: string;
  tokenIds: TokenIdRange[];
  /** Minimum required token balance (positive decimal integer string). */
  minBalance: string;
  /** Optional explicit timestamp (ms) to evaluate ownership at (defaults to current time). */
  ownershipTimeMs?: number;
  /** Optional resource identifier bound into the challenge message. */
  resource?: string;
  /** Optional HTTP WWW-Authenticate realm (defaults to "bitbadges-bb402"). */
  realm?: string;
  /** Challenge nonce TTL in milliseconds (defaults to 300_000 = 5 minutes). */
  nonceTtlMs?: number;
}

export interface NonceRecord {
  nonce: string;
  issuedAtMs: number;
  expiresAtMs: number;
  collectionId: string;
  resource: string;
  consumed: boolean;
}

export type NonceConsumeResult =
  | { ok: true; record: NonceRecord }
  | { ok: false; reason: 'unknown' | 'expired' | 'replayed' };

export interface NonceStore {
  issue(record: NonceRecord): Promise<void> | void;
  /** Non-destructive lookup so invalid signatures do not burn a valid nonce before verification. */
  peek?(nonce: string, nowMs?: number): Promise<NonceConsumeResult> | NonceConsumeResult;
  /** Atomically validate non-expiration & single-use, marking the nonce consumed. */
  consume(nonce: string, nowMs?: number): Promise<NonceConsumeResult> | NonceConsumeResult;
  evictExpired?(nowMs?: number): Promise<number> | number;
}

export interface Bb402Challenge {
  scheme: 'BB-402';
  nonce: string;
  message: string;
  issuedAtMs: number;
  expiresAtMs: number;
  requirement: {
    collectionId: string;
    tokenIds: TokenIdRange[];
    minBalance: string;
    resource: string;
  };
  wwwAuthenticate: string;
}

export interface Bb402Proof {
  address: string;
  nonce: string;
  signature: string;
}

export type Bb402SignatureVerifier = (params: {
  address: string;
  message: string;
  signature: string;
  nonce: string;
  collectionId: string;
  resource: string;
}) => Promise<boolean> | boolean;

export interface OwnershipCheckParams {
  address: string;
  collectionId: string;
  tokenIds: TokenIdRange[];
  minBalance: string;
  atTimeMs: number;
}

export interface OwnershipCheckResult {
  satisfied: boolean;
  reason?: 'expired' | 'insufficient_balance' | 'not_owned' | string;
  matchedBalance?: string;
}

export type OwnershipChecker = (
  params: OwnershipCheckParams
) => Promise<OwnershipCheckResult> | OwnershipCheckResult;

export interface StaticOwnershipRecord {
  collectionId: string;
  tokenId: string;
  balance: string;
  ownershipTimes: Array<{ start: string; end: string }>;
}

export interface ParsedX402Payment {
  scheme: string;
  network?: string;
  payload: unknown;
  raw: string;
  sourceHeader: string;
}

export interface X402VerificationResult {
  valid: boolean;
  payer?: string;
  receipt?: string;
  reason?: string;
}

export type X402Verifier = (
  payment: ParsedX402Payment,
  context: { requirement: Bb402Requirement; resource: string }
) => Promise<X402VerificationResult> | X402VerificationResult;

export interface Bb402VerifyOptions {
  requirement: Bb402Requirement;
  nonceStore: NonceStore;
  signatureVerifier: Bb402SignatureVerifier;
  ownershipChecker: OwnershipChecker;
  now?: () => number;
}

export type Bb402VerifyResult =
  | {
      ok: true;
      method: 'bb402';
      address: string;
      nonce: string;
      collectionId: string;
      matchedBalance?: string;
    }
  | {
      ok: true;
      method: 'x402';
      payer?: string;
      receipt?: string;
      payment: ParsedX402Payment;
    }
  | {
      ok: false;
      status: 401 | 402;
      code:
        | 'ERR_MISSING_CREDENTIAL'
        | 'ERR_INVALID_PROOF_FORMAT'
        | 'ERR_NONCE_UNKNOWN'
        | 'ERR_NONCE_EXPIRED'
        | 'ERR_NONCE_REPLAYED'
        | 'ERR_CHALLENGE_MISMATCH'
        | 'ERR_INVALID_SIGNATURE'
        | 'ERR_OWNERSHIP_EXPIRED'
        | 'ERR_INSUFFICIENT_BALANCE'
        | 'ERR_OWNERSHIP_NOT_SATISFIED'
        | 'ERR_X402_INVALID';
      message: string;
    };

export interface Bb402MiddlewareOptions extends Bb402VerifyOptions {
  /** Optional x402 fallback verifier allowing standard x402 payment headers alongside BB-402 credentials. */
  x402Verifier?: X402Verifier;
}

const DEFAULT_NONCE_TTL_MS = 300_000; // 5 minutes
const DEFAULT_REALM = 'bitbadges-bb402';
const MAX_AUTH_HEADER_BYTES = 16 * 1024; // 16 KiB header size cap against memory DoS

function parseStrictUint(value: string, label: string): bigint {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    throw new Error(`${label} must be a non-negative integer decimal string`);
  }
  return BigInt(value);
}

/**
 * In-memory single-use nonce store with TTL eviction and bounded capacity.
 */
export class InMemoryNonceStore implements NonceStore {
  private readonly records = new Map<string, NonceRecord>();
  private readonly maxEntries: number;
  private readonly nowFn: () => number;

  constructor(options: { maxEntries?: number; now?: () => number } = {}) {
    this.maxEntries = Math.max(16, Math.floor(options.maxEntries ?? 100_000));
    this.nowFn = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.records.size;
  }

  evictExpired(nowMs: number = this.nowFn()): number {
    let evicted = 0;
    for (const [nonce, rec] of this.records.entries()) {
      if (nowMs >= rec.expiresAtMs) {
        this.records.delete(nonce);
        evicted += 1;
      }
    }
    return evicted;
  }

  issue(record: NonceRecord): void {
    const nowMs = this.nowFn();
    if (this.records.size >= this.maxEntries) {
      this.evictExpired(nowMs);
    }
    if (this.records.size >= this.maxEntries) {
      // Evict oldest entry to prevent unbounded memory growth under flood
      const oldestKey = this.records.keys().next().value;
      if (oldestKey !== undefined) {
        this.records.delete(oldestKey);
      }
    }
    this.records.set(record.nonce, { ...record, consumed: false });
  }

  peek(nonce: string, nowMs: number = this.nowFn()): NonceConsumeResult {
    const rec = this.records.get(nonce);
    if (!rec) {
      return { ok: false, reason: 'unknown' };
    }
    if (rec.consumed) {
      return { ok: false, reason: 'replayed' };
    }
    if (nowMs >= rec.expiresAtMs) {
      this.records.delete(nonce);
      return { ok: false, reason: 'expired' };
    }
    return { ok: true, record: { ...rec } };
  }

  consume(nonce: string, nowMs: number = this.nowFn()): NonceConsumeResult {
    const rec = this.records.get(nonce);
    if (!rec) {
      return { ok: false, reason: 'unknown' };
    }
    if (rec.consumed) {
      return { ok: false, reason: 'replayed' };
    }
    if (nowMs >= rec.expiresAtMs) {
      this.records.delete(nonce);
      return { ok: false, reason: 'expired' };
    }
    rec.consumed = true;
    return { ok: true, record: { ...rec } };
  }
}

/**
 * Construct canonical domain-separated signing message for a BB-402 challenge.
 */
export function buildBb402SigningMessage(params: {
  nonce: string;
  collectionId: string;
  tokenIds: TokenIdRange[];
  minBalance: string;
  resource: string;
  issuedAtMs: number;
  expiresAtMs: number;
}): string {
  const tokenIdsStr = params.tokenIds.map((r) => `${r.start}-${r.end}`).join(',');
  return [
    'BB-402 Credential Verification',
    `resource: ${params.resource}`,
    `collectionId: ${params.collectionId}`,
    `tokenIds: ${tokenIdsStr}`,
    `minBalance: ${params.minBalance}`,
    `nonce: ${params.nonce}`,
    `issuedAtMs: ${params.issuedAtMs}`,
    `expiresAtMs: ${params.expiresAtMs}`
  ].join('\n');
}

function escapeHeaderQuoted(val: string): string {
  return val.replace(/["\\\r\n]/g, '');
}

/**
 * Generate a fresh single-use BB-402 challenge and persist its nonce in `nonceStore`.
 */
export async function createBb402Challenge(
  requirement: Bb402Requirement,
  nonceStore: NonceStore,
  options: { now?: () => number; resourceOverride?: string } = {}
): Promise<Bb402Challenge> {
  if (!requirement.collectionId || !requirement.collectionId.trim()) {
    throw new Error('BB-402 requirement.collectionId is required');
  }
  if (!Array.isArray(requirement.tokenIds) || requirement.tokenIds.length === 0) {
    throw new Error('BB-402 requirement.tokenIds must be a non-empty array');
  }
  const minBal = parseStrictUint(requirement.minBalance, 'requirement.minBalance');
  if (minBal <= 0n) {
    throw new Error('BB-402 requirement.minBalance must be greater than 0');
  }

  const nowMs = (options.now ?? Date.now)();
  const ttlMs = Math.max(1000, Math.floor(requirement.nonceTtlMs ?? DEFAULT_NONCE_TTL_MS));
  const expiresAtMs = nowMs + ttlMs;
  const nonce = randomBytes(32).toString('hex');
  const resource = options.resourceOverride ?? requirement.resource ?? '/';
  const realm = requirement.realm ?? DEFAULT_REALM;

  await nonceStore.issue({
    nonce,
    issuedAtMs: nowMs,
    expiresAtMs,
    collectionId: requirement.collectionId,
    resource,
    consumed: false
  });

  const message = buildBb402SigningMessage({
    nonce,
    collectionId: requirement.collectionId,
    tokenIds: requirement.tokenIds,
    minBalance: requirement.minBalance,
    resource,
    issuedAtMs: nowMs,
    expiresAtMs
  });

  const wwwAuthenticate = [
    `BB-402 realm="${escapeHeaderQuoted(realm)}"`,
    `collectionId="${escapeHeaderQuoted(requirement.collectionId)}"`,
    `nonce="${nonce}"`,
    `expiresAt="${new Date(expiresAtMs).toISOString()}"`
  ].join(', ');

  return {
    scheme: 'BB-402',
    nonce,
    message,
    issuedAtMs: nowMs,
    expiresAtMs,
    requirement: {
      collectionId: requirement.collectionId,
      tokenIds: requirement.tokenIds,
      minBalance: requirement.minBalance,
      resource
    },
    wwwAuthenticate
  };
}

/**
 * Compute a deterministic SHA-256 HMAC proof signature for `(address, message)`.
 */
export function createHmacSignature(secret: string | Uint8Array, message: string, address: string): string {
  if (!secret || secret.length === 0) {
    throw new Error('BB-402 HMAC secret must be non-empty');
  }
  return createHmac('sha256', secret).update(`${address}\n${message}`, 'utf8').digest('hex');
}

/**
 * Constant-time HMAC-SHA256 signature verifier using `crypto.timingSafeEqual`.
 */
export function createHmacSignatureVerifier(secret: string | Uint8Array): Bb402SignatureVerifier {
  if (!secret || secret.length === 0) {
    throw new Error('BB-402 HMAC secret must be non-empty');
  }
  return ({ address, message, signature }): boolean => {
    if (typeof signature !== 'string' || !/^[0-9a-fA-F]{64}$/.test(signature)) {
      return false;
    }
    const expected = createHmac('sha256', secret).update(`${address}\n${message}`, 'utf8').digest();
    const provided = Buffer.from(signature, 'hex');
    if (provided.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(provided, expected);
  };
}

/**
 * Evaluate static/indexed ownership records against a BB-402 requirement using exact BigInt arithmetic.
 */
export function evaluateOwnershipRecords(
  records: readonly StaticOwnershipRecord[],
  params: OwnershipCheckParams
): OwnershipCheckResult {
  const minBalance = parseStrictUint(params.minBalance, 'minBalance');
  const atTime = BigInt(Math.floor(params.atTimeMs));
  const ranges = params.tokenIds.map((r) => ({
    start: parseStrictUint(r.start, 'tokenIds.start'),
    end: parseStrictUint(r.end, 'tokenIds.end')
  }));

  let activeTotal = 0n;
  let sawMatchingCollectionAndToken = false;
  let sawExpiredMatch = false;

  for (const rec of records) {
    if (rec.collectionId !== params.collectionId) continue;
    let tokId: bigint;
    let bal: bigint;
    try {
      tokId = parseStrictUint(rec.tokenId, 'record.tokenId');
      bal = parseStrictUint(rec.balance, 'record.balance');
    } catch {
      continue;
    }
    if (bal <= 0n) continue;
    const inRange = ranges.some((r) => tokId >= r.start && tokId <= r.end);
    if (!inRange) continue;

    sawMatchingCollectionAndToken = true;
    const activeNow = rec.ownershipTimes.some((t) => {
      try {
        const s = parseStrictUint(t.start, 'ownershipTimes.start');
        const e = parseStrictUint(t.end, 'ownershipTimes.end');
        return atTime >= s && atTime <= e;
      } catch {
        return false;
      }
    });
    if (activeNow) {
      activeTotal += bal;
    } else {
      sawExpiredMatch = true;
    }
  }

  if (activeTotal >= minBalance) {
    return { satisfied: true, matchedBalance: activeTotal.toString() };
  }
  if (activeTotal === 0n && sawExpiredMatch) {
    return { satisfied: false, reason: 'expired', matchedBalance: '0' };
  }
  if (sawMatchingCollectionAndToken && activeTotal > 0n) {
    return { satisfied: false, reason: 'insufficient_balance', matchedBalance: activeTotal.toString() };
  }
  return { satisfied: false, reason: 'not_owned', matchedBalance: activeTotal.toString() };
}

/**
 * Convenience `OwnershipChecker` backed by an in-memory map of `address -> StaticOwnershipRecord[]`.
 */
export function createStaticOwnershipChecker(
  recordsByAddress: Readonly<Record<string, readonly StaticOwnershipRecord[]>>
): OwnershipChecker {
  return (params) => {
    const records = recordsByAddress[params.address] ?? [];
    return evaluateOwnershipRecords(records, params);
  };
}

/**
 * Verify a BB-402 credential proof:
 * 1. Validates proof fields and looks up challenge nonce without burning it on invalid signatures
 * 2. Recomputes canonical message from server-stored nonce record + requirement
 * 3. Verifies cryptographic signature
 * 4. Atomically consumes the single-use nonce (rejecting replays and expired nonces)
 * 5. Verifies live non-expired token ownership and minimum balance
 */
export async function verifyBb402Proof(
  proof: Bb402Proof,
  options: Bb402VerifyOptions,
  resourceOverride?: string
): Promise<Bb402VerifyResult> {
  if (
    !proof ||
    typeof proof.address !== 'string' ||
    !proof.address.trim() ||
    typeof proof.nonce !== 'string' ||
    !proof.nonce.trim() ||
    typeof proof.signature !== 'string' ||
    !proof.signature.trim()
  ) {
    return {
      ok: false,
      status: 401,
      code: 'ERR_INVALID_PROOF_FORMAT',
      message: 'BB-402 proof requires non-empty address, nonce, and signature'
    };
  }

  const nowMs = (options.now ?? Date.now)();
  const expectedResource = resourceOverride ?? options.requirement.resource ?? '/';

  // Peek first (if supported) so an attacker with an invalid signature cannot burn a victim's nonce
  let nonceRec: NonceRecord;
  let alreadyConsumedInStep = false;
  if (typeof options.nonceStore.peek === 'function') {
    const peeked = await options.nonceStore.peek(proof.nonce, nowMs);
    if (!peeked.ok) {
      return mapNonceFailure(peeked.reason);
    }
    nonceRec = peeked.record;
  } else {
    const consumed = await options.nonceStore.consume(proof.nonce, nowMs);
    if (!consumed.ok) {
      return mapNonceFailure(consumed.reason);
    }
    nonceRec = consumed.record;
    alreadyConsumedInStep = true;
  }

  if (
    nonceRec.collectionId !== options.requirement.collectionId ||
    nonceRec.resource !== expectedResource
  ) {
    return {
      ok: false,
      status: 401,
      code: 'ERR_CHALLENGE_MISMATCH',
      message: 'BB-402 nonce does not match required collectionId or resource'
    };
  }

  const message = buildBb402SigningMessage({
    nonce: nonceRec.nonce,
    collectionId: options.requirement.collectionId,
    tokenIds: options.requirement.tokenIds,
    minBalance: options.requirement.minBalance,
    resource: nonceRec.resource,
    issuedAtMs: nonceRec.issuedAtMs,
    expiresAtMs: nonceRec.expiresAtMs
  });

  const sigValid = await options.signatureVerifier({
    address: proof.address,
    message,
    signature: proof.signature,
    nonce: nonceRec.nonce,
    collectionId: options.requirement.collectionId,
    resource: nonceRec.resource
  });

  if (!sigValid) {
    return {
      ok: false,
      status: 401,
      code: 'ERR_INVALID_SIGNATURE',
      message: 'BB-402 cryptographic signature verification failed'
    };
  }

  if (!alreadyConsumedInStep) {
    const consumed = await options.nonceStore.consume(proof.nonce, nowMs);
    if (!consumed.ok) {
      return mapNonceFailure(consumed.reason);
    }
  }

  const ownership = await options.ownershipChecker({
    address: proof.address,
    collectionId: options.requirement.collectionId,
    tokenIds: options.requirement.tokenIds,
    minBalance: options.requirement.minBalance,
    atTimeMs: options.requirement.ownershipTimeMs ?? nowMs
  });

  if (!ownership.satisfied) {
    if (ownership.reason === 'expired') {
      return {
        ok: false,
        status: 402,
        code: 'ERR_OWNERSHIP_EXPIRED',
        message: `Token ownership in collection ${options.requirement.collectionId} has expired`
      };
    }
    if (ownership.reason === 'insufficient_balance') {
      return {
        ok: false,
        status: 402,
        code: 'ERR_INSUFFICIENT_BALANCE',
        message: `Insufficient token balance in collection ${options.requirement.collectionId} (required >= ${options.requirement.minBalance})`
      };
    }
    return {
      ok: false,
      status: 402,
      code: 'ERR_OWNERSHIP_NOT_SATISFIED',
      message: `Address ${proof.address} does not satisfy token ownership requirement for collection ${options.requirement.collectionId}`
    };
  }

  return {
    ok: true,
    method: 'bb402',
    address: proof.address,
    nonce: nonceRec.nonce,
    collectionId: options.requirement.collectionId,
    matchedBalance: ownership.matchedBalance
  };
}

function mapNonceFailure(reason: 'unknown' | 'expired' | 'replayed'): Extract<Bb402VerifyResult, { ok: false }> {
  if (reason === 'replayed') {
    return {
      ok: false,
      status: 401,
      code: 'ERR_NONCE_REPLAYED',
      message: 'BB-402 challenge nonce has already been used (replay rejected)'
    };
  }
  if (reason === 'expired') {
    return {
      ok: false,
      status: 401,
      code: 'ERR_NONCE_EXPIRED',
      message: 'BB-402 challenge nonce has expired'
    };
  }
  return {
    ok: false,
    status: 401,
    code: 'ERR_NONCE_UNKNOWN',
    message: 'Unknown BB-402 challenge nonce'
  };
}

/**
 * Parse an x402 payment header (`X-PAYMENT`, `PAYMENT-SIGNATURE`, or `Authorization: X402 ...`).
 */
export function parseX402Header(
  headerValue: string | undefined | null,
  sourceHeader = 'x-payment'
): ParsedX402Payment | null {
  if (!headerValue || typeof headerValue !== 'string') return null;
  if (Buffer.byteLength(headerValue, 'utf8') > MAX_AUTH_HEADER_BYTES) return null;
  let trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^x402\s+/i.test(trimmed)) {
    trimmed = trimmed.replace(/^x402\s+/i, '').trim();
  }
  if (!trimmed) return null;

  // Attempt direct JSON parse
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      return {
        scheme: typeof obj.scheme === 'string' ? obj.scheme : 'x402',
        network: typeof obj.network === 'string' ? obj.network : undefined,
        payload: obj.payload ?? obj,
        raw: headerValue,
        sourceHeader
      };
    } catch {
      return null;
    }
  }

  // Attempt base64 / base64url JSON decode
  try {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalized, 'base64').toString('utf8');
    if (decoded.trim().startsWith('{')) {
      const obj = JSON.parse(decoded) as Record<string, unknown>;
      return {
        scheme: typeof obj.scheme === 'string' ? obj.scheme : 'x402',
        network: typeof obj.network === 'string' ? obj.network : undefined,
        payload: obj.payload ?? obj,
        raw: headerValue,
        sourceHeader
      };
    }
  } catch {
    // Fall through to opaque token parsing
  }

  // Fallback key=value or opaque x402 token
  return {
    scheme: 'x402',
    payload: trimmed,
    raw: headerValue,
    sourceHeader
  };
}

/**
 * Encode a BB-402 proof as an `Authorization: BB-402 <base64url>` header value.
 */
export function encodeBb402AuthHeader(proof: Bb402Proof): string {
  const encoded = Buffer.from(JSON.stringify(proof), 'utf8').toString('base64url');
  return `BB-402 ${encoded}`;
}

/**
 * Parse a BB-402 proof from an `Authorization: BB-402 ...` or `X-BB402-Proof` header.
 */
export function parseBb402ProofHeader(headerValue: string | undefined | null): Bb402Proof | null {
  if (!headerValue || typeof headerValue !== 'string') return null;
  if (Buffer.byteLength(headerValue, 'utf8') > MAX_AUTH_HEADER_BYTES) return null;
  let token = headerValue.trim();
  if (!token) return null;
  if (/^bb-402\s+/i.test(token)) {
    token = token.replace(/^bb-402\s+/i, '').trim();
  }
  if (!token) return null;

  let parsed: unknown;
  if (token.startsWith('{')) {
    try {
      parsed = JSON.parse(token);
    } catch {
      return null;
    }
  } else {
    try {
      const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
      parsed = JSON.parse(Buffer.from(normalized, 'base64').toString('utf8'));
    } catch {
      return null;
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.address !== 'string' || typeof obj.nonce !== 'string' || typeof obj.signature !== 'string') {
    return null;
  }
  return {
    address: obj.address,
    nonce: obj.nonce,
    signature: obj.signature
  };
}

function readHeaderValue(
  getHeader: (name: string) => string | undefined | null,
  ...names: string[]
): { name: string; value: string } | null {
  for (const name of names) {
    const val = getHeader(name);
    if (typeof val === 'string' && val.trim().length > 0) {
      return { name, value: val.trim() };
    }
  }
  return null;
}

async function evaluateHttpAuth(
  getHeader: (name: string) => string | undefined | null,
  resource: string,
  options: Bb402MiddlewareOptions
): Promise<Bb402VerifyResult> {
  const authHeader = readHeaderValue(getHeader, 'authorization');
  const bbProofHeader = readHeaderValue(getHeader, 'x-bb402-proof');

  const isBb402Auth = authHeader && /^bb-402\s+/i.test(authHeader.value);
  if (isBb402Auth || bbProofHeader) {
    const rawVal = isBb402Auth ? authHeader!.value : bbProofHeader!.value;
    const proof = parseBb402ProofHeader(rawVal);
    if (!proof) {
      return {
        ok: false,
        status: 401,
        code: 'ERR_INVALID_PROOF_FORMAT',
        message: 'Malformed BB-402 authorization header'
      };
    }
    return verifyBb402Proof(proof, options, resource);
  }

  // Check x402 interop headers
  const x402Header =
    readHeaderValue(getHeader, 'x-payment', 'payment-signature') ??
    (authHeader && /^x402\s+/i.test(authHeader.value) ? authHeader : null);

  if (x402Header && options.x402Verifier) {
    const parsed = parseX402Header(x402Header.value, x402Header.name);
    if (!parsed) {
      return {
        ok: false,
        status: 401,
        code: 'ERR_X402_INVALID',
        message: 'Malformed x402 payment header'
      };
    }
    const res = await options.x402Verifier(parsed, { requirement: options.requirement, resource });
    if (res.valid) {
      return {
        ok: true,
        method: 'x402',
        payer: res.payer,
        receipt: res.receipt,
        payment: parsed
      };
    }
    return {
      ok: false,
      status: 402,
      code: 'ERR_X402_INVALID',
      message: res.reason ?? 'x402 payment verification failed'
    };
  }

  return {
    ok: false,
    status: 402,
    code: 'ERR_MISSING_CREDENTIAL',
    message: 'BB-402 credential or x402 payment required'
  };
}

export interface ExpressLikeRequest {
  headers: Record<string, string | string[] | undefined>;
  path?: string;
  url?: string;
  bb402?: Extract<Bb402VerifyResult, { ok: true }>;
}

export interface ExpressLikeResponse {
  status(code: number): ExpressLikeResponse;
  setHeader(name: string, value: string): void;
  json(body: unknown): unknown;
}

export type ExpressLikeNext = (err?: unknown) => void;

/**
 * Express-compatible BB-402 / x402 credential-gating middleware.
 */
export function bb402ExpressMiddleware(
  options: Bb402MiddlewareOptions
): (req: ExpressLikeRequest, res: ExpressLikeResponse, next: ExpressLikeNext) => Promise<void> {
  return async (req, res, next) => {
    const getHeader = (name: string): string | undefined => {
      const lower = name.toLowerCase();
      const val = req.headers[lower] ?? req.headers[name];
      if (Array.isArray(val)) return val[0];
      return val;
    };
    const resource = options.requirement.resource ?? req.path ?? req.url ?? '/';
    const result = await evaluateHttpAuth(getHeader, resource, options);
    if (result.ok) {
      req.bb402 = result;
      next();
      return;
    }

    if (result.status === 402) {
      const challenge = await createBb402Challenge(options.requirement, options.nonceStore, {
        now: options.now,
        resourceOverride: resource
      });
      res.setHeader('WWW-Authenticate', challenge.wwwAuthenticate);
      res.setHeader('X-BB402-Challenge', Buffer.from(JSON.stringify(challenge), 'utf8').toString('base64url'));
      res.status(402).json({
        error: result.code,
        message: result.message,
        challenge
      });
      return;
    }

    res.status(401).json({
      error: result.code,
      message: result.message
    });
  };
}

/**
 * Verify a Web Standard `Request` against BB-402 / x402 requirements.
 * Returns either `{ ok: true, auth }` or `{ ok: false, response }` (a ready-to-return 401/402 `Response`).
 */
export async function verifyBb402Request(
  request: Request,
  options: Bb402MiddlewareOptions
): Promise<{ ok: true; auth: Extract<Bb402VerifyResult, { ok: true }> } | { ok: false; response: Response }> {
  let path = '/';
  try {
    path = new URL(request.url).pathname;
  } catch {
    path = request.url || '/';
  }
  const resource = options.requirement.resource ?? path;
  const result = await evaluateHttpAuth((name) => request.headers.get(name), resource, options);

  if (result.ok) {
    return { ok: true, auth: result };
  }

  if (result.status === 402) {
    const challenge = await createBb402Challenge(options.requirement, options.nonceStore, {
      now: options.now,
      resourceOverride: resource
    });
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: result.code,
          message: result.message,
          challenge
        }),
        {
          status: 402,
          headers: {
            'content-type': 'application/json',
            'www-authenticate': challenge.wwwAuthenticate,
            'x-bb402-challenge': Buffer.from(JSON.stringify(challenge), 'utf8').toString('base64url')
          }
        }
      )
    };
  }

  return {
    ok: false,
    response: new Response(
      JSON.stringify({
        error: result.code,
        message: result.message
      }),
      {
        status: 401,
        headers: { 'content-type': 'application/json' }
      }
    )
  };
}

/**
 * Web Standard Fetch middleware wrapper (compatible with Hono, Next.js App Router, Bun, and Cloudflare Workers).
 */
export function bb402FetchMiddleware(
  options: Bb402MiddlewareOptions,
  handler: (
    request: Request,
    auth: Extract<Bb402VerifyResult, { ok: true }>
  ) => Promise<Response> | Response
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const checked = await verifyBb402Request(request, options);
    if (!checked.ok) {
      return checked.response;
    }
    return handler(request, checked.auth);
  };
}
