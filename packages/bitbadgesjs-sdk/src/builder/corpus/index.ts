/**
 * Audited Live Collection Corpus Helper (BB-373).
 *
 * Indexes ONLY collections whose claimed standards pass deterministic verification
 * (`verifyStandardsDeterministic(collection).allClaimedVerified === true`), extracts
 * normalized capability fingerprints, and retrieves token-budgeted decompiled
 * `BitBadgesSpec v1` reference snippets for agents.
 */

import {
  compileSpec,
  decompileCollection,
  verifyStandardsDeterministic,
  DAY_MS,
  type BitBadgesSpec,
  type DecompiledSpec,
  type MutabilityPolicy,
  type TargetLedger,
  type TokenKind,
  type TransferPolicy,
  type VerifiedStandardsReport
} from '../spec/index.js';

export interface CapabilityFingerprint {
  /** Strictly true ONLY when collection is valid AND `verification.allClaimedVerified === true`. */
  eligible: boolean;
  /** Non-empty when `eligible` is false, explaining why the collection was rejected from the corpus. */
  rejectionReasons: string[];
  collectionId: string;
  name: string;
  ledger: TargetLedger;
  kind: TokenKind;
  mutability: MutabilityPolicy;
  transferMode: TransferPolicy['mode'];
  claimedStandards: string[];
  verifiedStandards: string[];
  allClaimedVerified: boolean;
  capabilities: string[];
  verification: VerifiedStandardsReport;
  decompiled?: DecompiledSpec;
}

export interface CorpusQueryObject {
  text?: string;
  kind?: TokenKind;
  ledger?: TargetLedger;
  standards?: string[];
  mutability?: MutabilityPolicy;
  transferMode?: TransferPolicy['mode'];
  capabilities?: string[];
}

export type CorpusQuery = string | Partial<BitBadgesSpec> | CorpusQueryObject;

export interface FindSimilarCollectionsOptions {
  /** Maximum estimated token budget for returned matches (default 1500, 1 token ~= 4 chars). */
  maxTokens?: number;
  /** Maximum number of matches to return (default 5, clamped 1..50). */
  limit?: number;
  /** Minimum similarity score required to include a match (default 0). */
  minScore?: number;
}

export interface SimilarCollectionMatch {
  collectionId: string;
  name: string;
  score: number;
  matchedCapabilities: string[];
  verifiedStandards: string[];
  spec: BitBadgesSpec;
  estimatedTokens: number;
}

export interface FindSimilarCollectionsResult {
  matches: SimilarCollectionMatch[];
  totalCorpusSize: number;
  eligibleCount: number;
  skippedUnverifiedCount: number;
  usedTokens: number;
  maxTokens: number;
  truncatedByTokenBudget: boolean;
}

export interface VerifiedCorpusEntry {
  collection: Record<string, unknown>;
  fingerprint: CapabilityFingerprint;
}

const DEFAULT_MAX_TOKENS = 1500;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 50;

function estimateTokens(value: unknown): number {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.ceil(Buffer.byteLength(json, 'utf8') / 4);
}

function normalizeToken(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, ' ')
    .trim();
}

function tokenizeText(text: string): string[] {
  return normalizeToken(text)
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Extract a deterministic capability fingerprint from a live or compiled collection.
 *
 * Strictly gates eligibility on `verifyStandardsDeterministic(collection).allClaimedVerified === true`.
 * Spoofed or unverified collections are NEVER eligible for corpus indexing.
 */
export function extractCapabilityFingerprint(collection: unknown): CapabilityFingerprint {
  if (!isPlainRecord(collection)) {
    const emptyVerification: VerifiedStandardsReport = {
      claimedStandards: [],
      verifiedStandards: [],
      failedStandards: [],
      allClaimedVerified: false
    };
    return {
      eligible: false,
      rejectionReasons: ['Collection must be a non-null JSON object'],
      collectionId: '',
      name: '',
      ledger: 'cosmos',
      kind: 'fungible',
      mutability: 'manager_controlled',
      transferMode: 'non_transferable',
      claimedStandards: [],
      verifiedStandards: [],
      allClaimedVerified: false,
      capabilities: [],
      verification: emptyVerification
    };
  }

  const verification = verifyStandardsDeterministic(collection);
  const collectionId = String(collection.collectionId ?? '0');
  const name = String(
    (collection.collectionMetadata as Record<string, Record<string, unknown>> | undefined)?.metadata?.name ??
      'Untitled Collection'
  );

  if (verification.allClaimedVerified !== true) {
    const rejectionReasons = verification.failedStandards.flatMap((failed) =>
      failed.reasons.map((reason) => `${failed.standard}: ${reason}`)
    );
    return {
      eligible: false,
      rejectionReasons: rejectionReasons.length > 0 ? rejectionReasons : ['Collection failed deterministic standards verification'],
      collectionId,
      name,
      ledger: collection.ledger === 'solana' ? 'solana' : 'cosmos',
      kind: 'fungible',
      mutability: 'manager_controlled',
      transferMode: 'non_transferable',
      claimedStandards: verification.claimedStandards,
      verifiedStandards: verification.verifiedStandards,
      allClaimedVerified: false,
      capabilities: [],
      verification
    };
  }

  const decompiled = decompileCollection(collection);
  const spec = decompiled.spec;
  const approvals: Array<Record<string, unknown>> = Array.isArray(collection.collectionApprovals)
    ? (collection.collectionApprovals as Array<Record<string, unknown>>)
    : [];

  const capSet = new Set<string>();
  capSet.add(`ledger:${spec.ledger ?? 'cosmos'}`);
  capSet.add(`kind:${spec.kind}`);
  capSet.add(`mutability:${spec.mutability ?? 'manager_controlled'}`);
  const transferMode = spec.transferPolicy?.mode ?? 'non_transferable';
  capSet.add(`transfer:${transferMode}`);

  for (const std of verification.verifiedStandards) {
    capSet.add(`standard:${std.toLowerCase().replace(/\s+/g, '_')}`);
  }

  if (spec.minting?.durationMs && spec.minting.durationMs > 0) {
    capSet.add('feature:duration_mint');
  }
  if (spec.minting?.price) {
    capSet.add('feature:priced_mint');
    capSet.add(`denom:${spec.minting.price.denom.toLowerCase()}`);
  }
  if ((collection.invariants as Record<string, unknown> | undefined)?.cosmosCoinBackedPath) {
    capSet.add('feature:coin_backed');
  }
  if ((collection.invariants as Record<string, unknown> | undefined)?.maxSupplyPerId === '1') {
    capSet.add('feature:unique_1_of_1');
  }
  for (const approval of approvals) {
    const criteria = approval.approvalCriteria as Record<string, unknown> | undefined;
    if (!criteria) continue;
    const amounts = criteria.approvalAmounts as Record<string, unknown> | undefined;
    if (amounts?.resetTimeIntervals) {
      capSet.add('feature:rolling_cap');
    }
    if (Array.isArray(criteria.mustOwnTokens) && criteria.mustOwnTokens.length > 0) {
      capSet.add('feature:token_gated');
    }
    if (criteria.allowBackedMinting === true) {
      capSet.add('feature:backed_minting');
    }
    const royalties = (criteria.userApprovalSettings as Record<string, unknown> | undefined)?.userRoyalties;
    if (royalties) {
      capSet.add('feature:royalties');
    }
    if (typeof approval.toListId === 'string' && approval.toListId.includes(':') && approval.fromListId === '!Mint') {
      capSet.add('feature:allowlist_transfer');
    }
  }

  return {
    eligible: true,
    rejectionReasons: [],
    collectionId,
    name,
    ledger: spec.ledger ?? 'cosmos',
    kind: spec.kind,
    mutability: spec.mutability ?? 'manager_controlled',
    transferMode,
    claimedStandards: verification.claimedStandards,
    verifiedStandards: verification.verifiedStandards,
    allClaimedVerified: true,
    capabilities: Array.from(capSet).sort(),
    verification,
    decompiled
  };
}

/**
 * Filter a list of raw collections into an audited corpus containing ONLY verified entries.
 */
export function buildVerifiedCorpus(collections: readonly unknown[]): VerifiedCorpusEntry[] {
  const verified: VerifiedCorpusEntry[] = [];
  for (const col of collections) {
    const fp = extractCapabilityFingerprint(col);
    if (fp.eligible && fp.allClaimedVerified && isPlainRecord(col)) {
      verified.push({ collection: col, fingerprint: fp });
    }
  }
  return verified;
}

function compactSpecSnippet(spec: BitBadgesSpec): BitBadgesSpec {
  const out: BitBadgesSpec = {
    version: spec.version ?? 1,
    ledger: spec.ledger ?? 'cosmos',
    kind: spec.kind,
    creator: spec.creator,
    name: spec.name
  };
  if (spec.description) out.description = spec.description;
  if (spec.image) out.image = spec.image;
  if (spec.tokenCount !== undefined) out.tokenCount = spec.tokenCount;
  if (spec.minting && Object.keys(spec.minting).length > 0) out.minting = spec.minting;
  if (spec.transferPolicy) out.transferPolicy = spec.transferPolicy;
  if (spec.mutability) out.mutability = spec.mutability;
  if (spec.backing) out.backing = spec.backing;
  if (spec.votingVeto) out.votingVeto = spec.votingVeto;
  if (spec.extraStandards && spec.extraStandards.length > 0) out.extraStandards = spec.extraStandards;
  return out;
}

function isVerifiedCorpusEntry(item: unknown): item is VerifiedCorpusEntry {
  return isPlainRecord(item) && isPlainRecord(item.collection) && isPlainRecord(item.fingerprint);
}

interface NormalizedQuery {
  tokens: string[];
  kind?: TokenKind;
  ledger?: TargetLedger;
  standards: string[];
  mutability?: MutabilityPolicy;
  transferMode?: TransferPolicy['mode'];
  capabilities: string[];
}

function normalizeQuery(query: CorpusQuery): NormalizedQuery {
  if (typeof query === 'string') {
    return {
      tokens: tokenizeText(query),
      standards: [],
      capabilities: []
    };
  }
  const qObj = query as Partial<BitBadgesSpec> & CorpusQueryObject;
  const textParts: string[] = [];
  if (typeof qObj.text === 'string') textParts.push(qObj.text);
  if (typeof qObj.name === 'string') textParts.push(qObj.name);
  if (typeof qObj.description === 'string') textParts.push(qObj.description);

  const transferMode = qObj.transferMode ?? qObj.transferPolicy?.mode;
  const standards = [
    ...(Array.isArray(qObj.standards) ? qObj.standards : []),
    ...(Array.isArray(qObj.extraStandards) ? qObj.extraStandards : [])
  ].map((s) => s.toLowerCase());

  const capabilities = (Array.isArray(qObj.capabilities) ? qObj.capabilities : []).map((c) => c.toLowerCase());

  return {
    tokens: tokenizeText(textParts.join(' ')),
    kind: qObj.kind,
    ledger: qObj.ledger,
    standards,
    mutability: qObj.mutability,
    transferMode,
    capabilities
  };
}

/**
 * Rank verified collections against a query and return token-budgeted decompiled `BitBadgesSpec v1` snippets.
 *
 * Always re-verifies raw collections via `extractCapabilityFingerprint` so spoofed/unverified
 * collections can never be returned.
 */
export function findSimilarCollections(
  query: CorpusQuery,
  corpus: readonly unknown[],
  options: FindSimilarCollectionsOptions = {}
): FindSimilarCollectionsResult {
  const rawLimit = options.limit ?? DEFAULT_LIMIT;
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT)));
  const rawMaxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const maxTokens = Math.max(1, Math.floor(Number.isFinite(rawMaxTokens) ? rawMaxTokens : DEFAULT_MAX_TOKENS));
  const minScore = options.minScore ?? 0;

  const nq = normalizeQuery(query);
  const scored: Array<{
    fingerprint: CapabilityFingerprint;
    score: number;
    matchedCapabilities: string[];
  }> = [];

  let eligibleCount = 0;
  let skippedUnverifiedCount = 0;

  for (const item of corpus) {
    // Always verify raw collection so pre-labeled unverified entries cannot bypass gating.
    const rawCollection = isVerifiedCorpusEntry(item) ? item.collection : item;
    const fp = extractCapabilityFingerprint(rawCollection);
    if (!fp.eligible || !fp.allClaimedVerified || !fp.decompiled) {
      skippedUnverifiedCount += 1;
      continue;
    }
    eligibleCount += 1;

    let score = 0;
    const matched = new Set<string>();

    if (nq.kind && fp.kind === nq.kind) {
      score += 6;
      matched.add(`kind:${fp.kind}`);
    }
    if (nq.ledger && fp.ledger === nq.ledger) {
      score += 3;
      matched.add(`ledger:${fp.ledger}`);
    }
    if (nq.mutability && fp.mutability === nq.mutability) {
      score += 3;
      matched.add(`mutability:${fp.mutability}`);
    }
    if (nq.transferMode && fp.transferMode === nq.transferMode) {
      score += 4;
      matched.add(`transfer:${fp.transferMode}`);
    }
    for (const qStd of nq.standards) {
      const hit = fp.verifiedStandards.find((s) => s.toLowerCase() === qStd || s.toLowerCase().includes(qStd));
      if (hit) {
        score += 5;
        matched.add(`standard:${hit.toLowerCase().replace(/\s+/g, '_')}`);
      }
    }
    for (const qCap of nq.capabilities) {
      if (fp.capabilities.includes(qCap)) {
        score += 4;
        matched.add(qCap);
      }
    }

    const haystackName = `${fp.name} ${fp.decompiled.spec.description ?? ''}`.toLowerCase();
    for (const tok of nq.tokens) {
      let matchedTok = false;
      if (fp.kind.toLowerCase().includes(tok) || tok.includes(fp.kind.toLowerCase())) {
        score += 4;
        matched.add(`kind:${fp.kind}`);
        matchedTok = true;
      }
      for (const std of fp.verifiedStandards) {
        const stdLower = std.toLowerCase();
        if (stdLower.includes(tok)) {
          score += 4;
          matched.add(`standard:${stdLower.replace(/\s+/g, '_')}`);
          matchedTok = true;
        }
      }
      for (const cap of fp.capabilities) {
        if (cap.includes(tok)) {
          score += 2;
          matched.add(cap);
          matchedTok = true;
        }
      }
      if (!matchedTok && haystackName.includes(tok)) {
        score += 1;
        matched.add(`text:${tok}`);
      }
    }

    if (score >= minScore) {
      scored.push({
        fingerprint: fp,
        score,
        matchedCapabilities: Array.from(matched).sort()
      });
    }
  }

  // Deterministic descending score sort, tie-broken by collectionId then name
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const idCmp = a.fingerprint.collectionId.localeCompare(b.fingerprint.collectionId);
    if (idCmp !== 0) return idCmp;
    return a.fingerprint.name.localeCompare(b.fingerprint.name);
  });

  const matches: SimilarCollectionMatch[] = [];
  let usedTokens = 0;
  let truncatedByTokenBudget = false;

  for (const entry of scored) {
    if (matches.length >= limit) break;
    const spec = compactSpecSnippet(entry.fingerprint.decompiled!.spec);
    const candidate: SimilarCollectionMatch = {
      collectionId: entry.fingerprint.collectionId,
      name: entry.fingerprint.name,
      score: entry.score,
      matchedCapabilities: entry.matchedCapabilities,
      verifiedStandards: entry.fingerprint.verifiedStandards,
      spec,
      estimatedTokens: 0
    };
    const itemTokens = estimateTokens(candidate);
    candidate.estimatedTokens = itemTokens;

    if (usedTokens + itemTokens > maxTokens) {
      truncatedByTokenBudget = true;
      continue;
    }
    usedTokens += itemTokens;
    matches.push(candidate);
  }

  return {
    matches,
    totalCorpusSize: corpus.length,
    eligibleCount,
    skippedUnverifiedCount,
    usedTokens,
    maxTokens,
    truncatedByTokenBudget
  };
}

const REFERENCE_CREATOR = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

function buildReferenceCollection(id: string, spec: BitBadgesSpec): Record<string, unknown> {
  const res = compileSpec(spec);
  if (!res.ok) {
    throw new Error(`Failed to build reference corpus collection ${id}: ${res.diagnostics.map((d) => d.code).join(', ')}`);
  }
  return { ...res.compiled.collection, collectionId: id };
}

/**
 * Built-in audited reference corpus compiled deterministically from canonical BitBadgesSpec v1 examples.
 */
export const DEFAULT_VERIFIED_CORPUS: ReadonlyArray<Record<string, unknown>> = Object.freeze([
  buildReferenceCollection('ref-subscription-1', {
    version: 1,
    kind: 'subscription',
    creator: REFERENCE_CREATOR,
    name: 'Pro API Monthly Subscription',
    description: 'Non-transferable 30-day USDC subscription pass with frozen approvals',
    minting: { durationMs: 30 * DAY_MS, price: { amount: '5000000', denom: 'uusdc' } },
    transferPolicy: { mode: 'non_transferable' },
    mutability: 'frozen'
  }),
  buildReferenceCollection('ref-nft-1', {
    version: 1,
    kind: 'nft',
    creator: REFERENCE_CREATOR,
    name: 'Genesis Founder NFT',
    description: '1-of-1 unique NFT collection with frozen permissions',
    tokenCount: 100,
    transferPolicy: { mode: 'free' },
    mutability: 'frozen'
  }),
  buildReferenceCollection('ref-smart-token-1', {
    version: 1,
    kind: 'smart_token',
    creator: REFERENCE_CREATOR,
    name: 'Wrapped USDC Vault Token',
    description: '1:1 USDC backed smart token with daily withdrawal guardrail',
    backing: { denom: 'uusdc', amountPerToken: '1000000', dailyWithdrawLimit: '1000' },
    transferPolicy: { mode: 'free' },
    mutability: 'frozen'
  }),
  buildReferenceCollection('ref-agent-wallet-1', {
    version: 1,
    kind: 'agent_wallet',
    creator: REFERENCE_CREATOR,
    name: 'Autonomous Agent Allowance Vault',
    description: 'Locked-approval agent spending vault with allowlisted recipients and daily cap',
    transferPolicy: { mode: 'allowlist_only', recipients: [REFERENCE_CREATOR], dailyCap: '500' },
    mutability: 'frozen'
  })
]);
