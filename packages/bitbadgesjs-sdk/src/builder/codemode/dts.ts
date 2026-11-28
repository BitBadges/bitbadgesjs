/**
 * Code Mode TypeScript `.d.ts` Declaration & API Surface Search (BB-370).
 *
 * Generates a compact, accurate `.d.ts` declaration for the sandboxed `bb` namespace
 * so LLM agents can write deterministic single-turn scripts against BitBadges primitives.
 */

export interface CodeModeApiSymbol {
  name: string;
  signature: string;
  summary: string;
  tags: string[];
  example: string;
}

export const CODE_MODE_API_SYMBOLS: ReadonlyArray<CodeModeApiSymbol> = Object.freeze([
  {
    name: 'bb.compileSpec',
    signature:
      'compileSpec(spec: BitBadgesSpec): { ok: true; compiled: CompiledSpec } | { ok: false; diagnostics: SpecDiagnostic[] }',
    summary: 'Compile a compact BitBadgesSpec v1 policy spec into Cosmos or Solana tx JSON with invariants and sourceMap.',
    tags: ['spec', 'compile', 'cosmos', 'solana', 'transaction', 'collection', 'subscription', 'nft', 'smart_token', 'agent_wallet'],
    example: `bb.compileSpec({ kind: 'subscription', creator: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', name: 'Pro Pass', minting: { durationMs: 2592000000 }, transferPolicy: { mode: 'non_transferable' }, mutability: 'frozen' })`
  },
  {
    name: 'bb.decompileCollection',
    signature: 'decompileCollection(collection: Record<string, unknown>): DecompiledSpec',
    summary: 'Decompile a live Cosmos or Solana collection JSON into compact BitBadgesSpec v1.',
    tags: ['spec', 'decompile', 'collection', 'explain', 'reverse'],
    example: `bb.decompileCollection(collectionJson)`
  },
  {
    name: 'bb.diffCompileSpec',
    signature:
      'diffCompileSpec(existing: Record<string, unknown>, desired: BitBadgesSpec): { ok: true; diff: CompiledDiff } | { ok: false; diagnostics: SpecDiagnostic[] }',
    summary: 'Compile minimal permission-aware update messages comparing an existing live collection against a desired BitBadgesSpec v1.',
    tags: ['spec', 'diff', 'update', 'permissions', 'frozen'],
    example: `bb.diffCompileSpec(existingCollection, desiredSpec)`
  },
  {
    name: 'bb.verifyStandards',
    signature: 'verifyStandards(collection: Record<string, unknown>): VerifiedStandardsReport',
    summary: 'Deterministically verify claimed standards tags on a collection, separating verifiedStandards from spoofed claims.',
    tags: ['standards', 'verify', 'audit', 'security', 'non-transferable', 'subscription', 'nft', 'vault'],
    example: `bb.verifyStandards(collectionJson)`
  },
  {
    name: 'bb.analyzeSimulationDiff',
    signature:
      'analyzeSimulationDiff(proposedTx: Record<string, unknown>, existingCollection?: Record<string, unknown>, rawSimResponse?: Record<string, unknown>): SimulationStateDiff',
    summary: 'Compute structured before/after semantic state diff, frozen permissions, and retained-power risks for a proposed transaction.',
    tags: ['simulate', 'diff', 'audit', 'security', 'permissions', 'approvals'],
    example: `bb.analyzeSimulationDiff(compiled.transaction)`
  },
  {
    name: 'bb.findSimilarCollections',
    signature:
      'findSimilarCollections(query: string | CorpusQueryObject, corpus?: ReadonlyArray<Record<string, unknown>>, options?: { maxTokens?: number; limit?: number; minScore?: number }): FindSimilarCollectionsResult',
    summary: 'Search the audited verified-only collection corpus and return token-budgeted decompiled BitBadgesSpec v1 snippets.',
    tags: ['corpus', 'similar', 'search', 'examples', 'verified', 'spec'],
    example: `bb.findSimilarCollections('subscription non_transferable', undefined, { maxTokens: 800, limit: 3 })`
  }
]);

const CODE_MODE_DTS = `// BitBadges Code Mode Runtime Declarations (sandboxed \`bb\` namespace)
// All \`bb.*\` methods are pure, synchronous, deterministic, and JSON-serialized across the VM boundary.

type TargetLedger = 'cosmos' | 'solana';
type TokenKind =
  | 'fungible'
  | 'nft'
  | 'subscription'
  | 'smart_token'
  | 'credit'
  | 'payment'
  | 'bounty'
  | 'crowdfund'
  | 'auction'
  | 'address_list'
  | 'agent_wallet';
type MutabilityPolicy = 'frozen' | 'manager_controlled' | 'locked_approvals';
type TransferPolicy =
  | { mode: 'free' }
  | { mode: 'non_transferable' }
  | { mode: 'manager_only' }
  | { mode: 'royalty'; bps: number; recipient: string }
  | { mode: 'allowlist_only'; recipients: string[]; dailyCap?: string; perTxCap?: string };

interface BitBadgesSpec {
  version?: 1;
  ledger?: TargetLedger;
  kind: TokenKind;
  creator: string;
  name: string;
  description?: string;
  image?: string;
  tokenCount?: number;
  minting?: {
    who?: 'public' | 'manager';
    maxSupply?: string;
    maxPerAddress?: string;
    price?: { amount: string; denom: string; recipient?: string };
    durationMs?: number;
    recurringPeriodMs?: number;
    merkleRoot?: string;
    dynamicStoreId?: string;
    memo?: string;
  };
  transferPolicy?: TransferPolicy;
  mutability?: MutabilityPolicy;
  backing?: {
    denom: string;
    amountPerToken: string;
    dailyWithdrawLimit?: string;
    require2faCollectionId?: string;
  };
  votingVeto?: {
    proposalId: string;
    voters: string[];
    quorumThreshold: string;
    delayAfterQuorumMs?: number;
  };
  extraStandards?: string[];
  customData?: string;
}

interface SpecDiagnostic {
  code: string;
  severity: 'error' | 'warning';
  fieldPath: string;
  message: string;
  fixHint: string;
}

interface CompiledSpec {
  specVersion: number;
  ledger: TargetLedger;
  transaction: Record<string, unknown>;
  collection: Record<string, unknown>;
  sourceMap: Record<string, string>;
  standards: string[];
  warnings: SpecDiagnostic[];
}

interface DecompiledSpec {
  spec: BitBadgesSpec;
  lossless: boolean;
  notes: string[];
}

interface CompiledDiff {
  collectionId: string;
  changedFields: string[];
  messages: Record<string, unknown>[];
  transaction: { messages: Record<string, unknown>[] };
  warnings: SpecDiagnostic[];
}

interface VerifiedStandardsReport {
  claimedStandards: string[];
  verifiedStandards: string[];
  failedStandards: Array<{ standard: string; reasons: string[] }>;
  allClaimedVerified: boolean;
}

interface SimulationStateDiff {
  ledger: TargetLedger;
  messageTypes: string[];
  balanceDeltas: Array<{ address: string; asset: string; delta: string; direction: string }>;
  approvalsAdded: Array<{ approvalId: string; fromListId: string; toListId: string; summary: string }>;
  approvalsModified: Array<{ approvalId: string; fromListId: string; toListId: string; summary: string }>;
  approvalsRemoved: string[];
  permissionsFrozen: string[];
  stillMutableRisks: Array<{ severity: string; code: string; message: string }>;
  escrowDeltas: Array<{ address: string; asset: string; delta: string; direction: string }>;
  gasUsed?: number;
  verifiedStandards?: VerifiedStandardsReport;
  coverageBoundaries: string[];
}

interface CorpusQueryObject {
  text?: string;
  kind?: TokenKind;
  ledger?: TargetLedger;
  standards?: string[];
  mutability?: MutabilityPolicy;
  transferMode?: TransferPolicy['mode'];
  capabilities?: string[];
}

interface FindSimilarCollectionsResult {
  matches: Array<{
    collectionId: string;
    name: string;
    score: number;
    matchedCapabilities: string[];
    verifiedStandards: string[];
    spec: BitBadgesSpec;
    estimatedTokens: number;
  }>;
  totalCorpusSize: number;
  eligibleCount: number;
  skippedUnverifiedCount: number;
  usedTokens: number;
  maxTokens: number;
  truncatedByTokenBudget: boolean;
}

declare namespace bb {
  function compileSpec(spec: BitBadgesSpec): { ok: true; compiled: CompiledSpec } | { ok: false; diagnostics: SpecDiagnostic[] };
  function decompileCollection(collection: Record<string, unknown>): DecompiledSpec;
  function diffCompileSpec(existing: Record<string, unknown>, desired: BitBadgesSpec): { ok: true; diff: CompiledDiff } | { ok: false; diagnostics: SpecDiagnostic[] };
  function verifyStandards(collection: Record<string, unknown>): VerifiedStandardsReport;
  function analyzeSimulationDiff(proposedTx: Record<string, unknown>, existingCollection?: Record<string, unknown>, rawSimResponse?: Record<string, unknown>): SimulationStateDiff;
  function findSimilarCollections(query: string | CorpusQueryObject, corpus?: ReadonlyArray<Record<string, unknown>>, options?: { maxTokens?: number; limit?: number; minScore?: number }): FindSimilarCollectionsResult;
}
`;

/**
 * Generate a compact, accurate TypeScript `.d.ts` declaration for the sandboxed `bb` namespace.
 */
export function generateCodeModeDts(filterSymbol?: string): string {
  if (!filterSymbol || !filterSymbol.trim()) {
    return CODE_MODE_DTS;
  }
  const needle = filterSymbol.trim().toLowerCase();
  const matched = CODE_MODE_API_SYMBOLS.filter(
    (s) =>
      s.name.toLowerCase().includes(needle) ||
      s.summary.toLowerCase().includes(needle) ||
      s.tags.some((t) => t.includes(needle))
  );
  if (matched.length === 0) {
    return `// No matching bb.* symbols for filter "${filterSymbol.replace(/[\r\n]/g, ' ')}".\n` + CODE_MODE_DTS;
  }
  const lines = [
    `// Filtered BitBadges Code Mode Declarations (filter: ${filterSymbol.replace(/[\r\n]/g, ' ')})`,
    'declare namespace bb {',
    ...matched.map((m) => `  /** ${m.summary} */\n  function ${m.signature};`),
    '}'
  ];
  return lines.join('\n') + '\n';
}

/**
 * Search the Code Mode `bb.*` API surface (and optional extra tool catalog) by query keywords.
 */
export function searchCodeModeApi(
  query: string,
  extraTools: ReadonlyArray<{ name: string; description: string }> = [],
  limit = 10
): {
  query: string;
  codeModeSymbols: CodeModeApiSymbol[];
  mcpTools: Array<{ name: string; description: string }>;
} {
  const maxItems = Math.max(1, Math.min(50, Math.floor(limit)));
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    return {
      query,
      codeModeSymbols: [...CODE_MODE_API_SYMBOLS].slice(0, maxItems),
      mcpTools: extraTools.slice(0, maxItems)
    };
  }

  const scoreItem = (haystack: string): number => {
    const lower = haystack.toLowerCase();
    let s = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) s += 1;
    }
    return s;
  };

  const codeModeSymbols = CODE_MODE_API_SYMBOLS.map((sym) => ({
    sym,
    score: scoreItem(`${sym.name} ${sym.signature} ${sym.summary} ${sym.tags.join(' ')}`)
  }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.sym.name.localeCompare(b.sym.name))
    .slice(0, maxItems)
    .map((x) => x.sym);

  const mcpTools = extraTools
    .map((t) => ({ t, score: scoreItem(`${t.name} ${t.description}`) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name))
    .slice(0, maxItems)
    .map((x) => x.t);

  return { query, codeModeSymbols, mcpTools };
}
