/**
 * Code Mode TypeScript `.d.ts` Declaration & API Surface Search (BB-370).
 *
 * Generates a compact, valid standalone `.d.ts` declaration for the sandboxed `bb` namespace
 * and bounded `console` so LLM agents can write deterministic single-turn scripts against
 * canonical BitBadges spec/diff primitives.
 */

export interface CodeModeApiSymbol {
  name: string;
  signature: string;
  summary: string;
  tags: string[];
  example: string;
  /** Top-level type/interface names referenced by this symbol's signature. */
  referencedTypes: string[];
}

export const CODE_MODE_API_SYMBOLS: ReadonlyArray<CodeModeApiSymbol> = Object.freeze([
  {
    name: 'bb.compileSpec',
    signature:
      'compileSpec(spec: BitBadgesSpec, options?: CompileSpecOptions): { ok: true; compiled: CompiledSpec } | { ok: false; diagnostics: SpecDiagnostic[] }',
    summary:
      "Compile a compact BitBadgesSpec v1 policy spec into canonical Cosmos tx JSON with auto-filled invariants and sourceMap (`ledger: 'solana'` is experimental and disabled by default unless opted in).",
    tags: ['spec', 'compile', 'cosmos', 'solana', 'transaction', 'collection', 'subscription', 'nft', 'smart_token', 'agent_wallet'],
    example: `bb.compileSpec({ kind: 'subscription', creator: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', name: 'Pro Pass', minting: { durationMs: 2592000000, price: { amount: '5000000000000000', denom: 'abadge' } }, transferPolicy: { mode: 'non_transferable' }, mutability: 'frozen' })`,
    referencedTypes: ['BitBadgesSpec', 'CompileSpecOptions', 'CompiledSpec', 'SpecDiagnostic']
  },
  {
    name: 'bb.decompileCollection',
    signature: 'decompileCollection(collection: Record<string, unknown>): DecompiledSpec',
    summary: 'Decompile a live Cosmos or Solana collection JSON into compact BitBadgesSpec v1 (preserving exotic fields in `unmapped`).',
    tags: ['spec', 'decompile', 'collection', 'explain', 'reverse'],
    example: `bb.decompileCollection(collectionJson)`,
    referencedTypes: ['DecompiledSpec']
  },
  {
    name: 'bb.diffCompileSpec',
    signature:
      'diffCompileSpec(existing: Record<string, unknown>, desired: BitBadgesSpec, options?: CompileSpecOptions): { ok: true; diff: CompiledDiff } | { ok: false; diagnostics: SpecDiagnostic[] }',
    summary:
      'Compile minimal permission-aware update messages comparing an existing live collection against a desired BitBadgesSpec v1.',
    tags: ['spec', 'diff', 'update', 'permissions', 'frozen'],
    example: `bb.diffCompileSpec(existingCollection, desiredSpec)`,
    referencedTypes: ['BitBadgesSpec', 'CompileSpecOptions', 'CompiledDiff', 'SpecDiagnostic']
  },
  {
    name: 'bb.analyzeSimulationDiff',
    signature:
      'analyzeSimulationDiff(proposedTx: Record<string, unknown>, existingCollection?: Record<string, unknown>, rawSimResponse?: Record<string, unknown>): SimulationStateDiff',
    summary:
      'Compute structured before/after semantic state diff, balance/escrow deltas, audit risks, frozen permissions, and canonical standards compliance for a proposed transaction.',
    tags: ['simulate', 'diff', 'audit', 'security', 'permissions', 'approvals', 'standards'],
    example: `bb.analyzeSimulationDiff(compiled.transaction)`,
    referencedTypes: ['SimulationStateDiff']
  }
]);

interface TypeDecl {
  deps: string[];
  code: string;
}

const TYPE_DECLARATIONS: Record<string, TypeDecl> = {
  TargetLedger: {
    deps: [],
    code: `/** Target ledger ('cosmos' default; 'solana' is experimental and disabled by default unless BITBADGES_EXPERIMENTAL_SOLANA=1 or { experimentalSolana: true }). */
type TargetLedger = 'cosmos' | 'solana';`
  },
  TokenKind: {
    deps: [],
    code: `type TokenKind =
  | 'fungible'
  | 'nft'
  | 'subscription'
  | 'smart_token'
  | 'address_list'
  | 'agent_wallet';`
  },
  MutabilityPolicy: {
    deps: [],
    code: `type MutabilityPolicy = 'frozen' | 'manager_controlled' | 'locked_approvals';`
  },
  TransferPolicy: {
    deps: [],
    code: `type TransferPolicy =
  | { mode: 'free' }
  | { mode: 'non_transferable' }
  | { mode: 'manager_only' }
  | { mode: 'royalty'; bps: number; recipient: string }
  | { mode: 'allowlist_only'; recipients: string[]; dailyCap?: string; perTxCap?: string };`
  },
  CompileSpecOptions: {
    deps: [],
    code: `interface CompileSpecOptions {
  /** Opt-in flag to enable experimental \`ledger: 'solana'\` compilation (disabled by default). */
  experimentalSolana?: boolean;
}`
  },
  BitBadgesSpec: {
    deps: ['TargetLedger', 'TokenKind', 'TransferPolicy', 'MutabilityPolicy'],
    code: `interface BitBadgesSpec {
  version?: 1;
  /** Default 'cosmos'. 'solana' is experimental and disabled by default unless opted in via CompileSpecOptions or BITBADGES_EXPERIMENTAL_SOLANA=1. */
  ledger?: TargetLedger;
  kind: TokenKind;
  creator: string;
  name: string;
  description?: string;
  image?: string;
  /** Optional explicit hosted collection metadata URI (e.g. ipfs://... or https://...). */
  collectionMetadataUri?: string;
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
  /** Exotic or unrecognized fields preserved by decompileCollection(). */
  unmapped?: Record<string, unknown>;
}`
  },
  SpecDiagnostic: {
    deps: [],
    code: `interface SpecDiagnostic {
  code: string;
  severity: 'error' | 'warning';
  fieldPath: string;
  message: string;
  fixHint: string;
}`
  },
  CompiledSpec: {
    deps: ['TargetLedger', 'SpecDiagnostic'],
    code: `interface CompiledSpec {
  specVersion: number;
  ledger: TargetLedger;
  transaction: Record<string, unknown>;
  collection: Record<string, unknown>;
  metadataPreview: {
    name: string;
    description: string;
    image: string;
  };
  sourceMap: Record<string, string>;
  standards: string[];
  warnings: SpecDiagnostic[];
}`
  },
  DecompiledSpec: {
    deps: ['BitBadgesSpec'],
    code: `interface DecompiledSpec {
  spec: BitBadgesSpec;
  lossless: boolean;
  notes: string[];
}`
  },
  CompiledDiff: {
    deps: ['SpecDiagnostic'],
    code: `interface CompiledDiff {
  collectionId: string;
  changedFields: string[];
  messages: Record<string, unknown>[];
  transaction: { messages: Record<string, unknown>[] };
  warnings: SpecDiagnostic[];
}`
  },
  VerifiedStandardsReport: {
    deps: [],
    code: `interface VerifiedStandardsReport {
  claimedStandards: string[];
  verifiedStandards: string[];
  failedStandards: Array<{ standard: string; reasons: string[] }>;
  allClaimedVerified: boolean;
}`
  },
  SimulationStateDiff: {
    deps: ['TargetLedger', 'VerifiedStandardsReport'],
    code: `interface SimulationStateDiff {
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
}`
  }
};

const TYPE_ORDER = [
  'TargetLedger',
  'TokenKind',
  'MutabilityPolicy',
  'TransferPolicy',
  'CompileSpecOptions',
  'BitBadgesSpec',
  'SpecDiagnostic',
  'CompiledSpec',
  'DecompiledSpec',
  'CompiledDiff',
  'VerifiedStandardsReport',
  'SimulationStateDiff'
];

const CONSOLE_DECLARATION = `/** Bounded sandbox console (output captured in result.logs, max 50 lines / 8 KiB). */
declare const console: {
  log(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
};`;

function collectReferencedTypes(roots: readonly string[]): string[] {
  const needed = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const name = stack.pop()!;
    if (needed.has(name)) continue;
    const decl = TYPE_DECLARATIONS[name];
    if (!decl) continue;
    needed.add(name);
    for (const dep of decl.deps) {
      if (!needed.has(dep)) stack.push(dep);
    }
  }
  return TYPE_ORDER.filter((name) => needed.has(name));
}

function renderDts(header: string, symbols: ReadonlyArray<CodeModeApiSymbol>): string {
  const typeNames = collectReferencedTypes(symbols.flatMap((s) => s.referencedTypes));
  const typeBlocks = typeNames.map((name) => TYPE_DECLARATIONS[name].code);
  const fnLines = symbols.map((m) => `  /** ${m.summary} */\n  function ${m.signature};`);
  return [
    header,
    '',
    ...typeBlocks.flatMap((b) => [b, '']),
    CONSOLE_DECLARATION,
    '',
    'declare namespace bb {',
    ...fnLines,
    '}',
    ''
  ].join('\n');
}

/**
 * Generate a compact, valid standalone TypeScript `.d.ts` declaration for the sandboxed `bb` namespace.
 * When `filterSymbol` is provided, all transitively referenced types/interfaces are included so the
 * filtered output remains valid standalone TypeScript.
 */
export function generateCodeModeDts(filterSymbol?: string): string {
  const fullHeader = [
    '// BitBadges Code Mode Runtime Declarations (local-only experimental sandboxed `bb` namespace)',
    "// All `bb.*` methods are pure, synchronous, deterministic, and JSON-serialized across the VM boundary.",
    "// Note: `ledger: 'solana'` is experimental and disabled by default unless BITBADGES_EXPERIMENTAL_SOLANA=1 or { experimentalSolana: true }."
  ].join('\n');

  if (!filterSymbol || !filterSymbol.trim()) {
    return renderDts(fullHeader, CODE_MODE_API_SYMBOLS);
  }
  const needle = filterSymbol.trim().toLowerCase();
  const matched = CODE_MODE_API_SYMBOLS.filter(
    (s) =>
      s.name.toLowerCase().includes(needle) ||
      s.summary.toLowerCase().includes(needle) ||
      s.tags.some((t) => t.includes(needle))
  );
  if (matched.length === 0) {
    return (
      `// No matching bb.* symbols for filter "${filterSymbol.replace(/[\r\n]/g, ' ')}".\n` +
      renderDts(fullHeader, CODE_MODE_API_SYMBOLS)
    );
  }
  return renderDts(
    `// Filtered BitBadges Code Mode Declarations (filter: ${filterSymbol.replace(/[\r\n]/g, ' ')})`,
    matched
  );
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
