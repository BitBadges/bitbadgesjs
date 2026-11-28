/**
 * Solana Agent Kit plugin for BitBadges (`BB-371`).
 *
 * Targets `ledger: 'solana'` with strict Solana guardrails:
 *  - Base58 Solana public key validation
 *  - Hard 128-byte UTF-8 memo guard (`SOLANA_MAX_MEMO_BYTES`)
 *  - Hard 350-record allowlist ceiling (`SOLANA_MAX_RECORD_CEILING`)
 *  - Explicit Compute Unit (CU) budget guard (`<= 1,400,000` CU)
 *  - SPL Token (`spl-token`) & Token-2022 (`token-2022`) compatible collection specs
 *  - Non-custodial default: never signs/submits without explicit `signerApproved: true`
 */

import { z } from 'zod';
import {
  SOLANA_MAX_MEMO_BYTES,
  SOLANA_MAX_RECORD_CEILING,
  analyzeSimulationDiff,
  compileSpec,
  verifyStandardsDeterministic,
  type BitBadgesSpec,
  type CompiledSpec,
  type SimulationStateDiff,
  type VerifiedStandardsReport
} from '../spec/index.js';

export const SOLANA_DEFAULT_COMPUTE_UNITS = 200_000;
export const SOLANA_MAX_COMPUTE_UNITS = 1_400_000;
export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SPL_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const EXPERIMENTAL_SOLANA_ENV_VAR = 'BITBADGES_EXPERIMENTAL_SOLANA';

const SOLANA_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TRUTHY_ENV_VALUES = new Set(['1', 'true', 'yes']);

/**
 * Returns `true` only when experimental Solana support is explicitly opted in.
 * Disabled by default; opt in via `override === true` or
 * `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes` (case-insensitive).
 */
export function isExperimentalSolanaEnabled(override?: boolean): boolean {
  if (override !== undefined) return override === true;
  const raw = typeof process !== 'undefined' ? process.env?.[EXPERIMENTAL_SOLANA_ENV_VAR] : undefined;
  return typeof raw === 'string' && TRUTHY_ENV_VALUES.has(raw.trim().toLowerCase());
}

export function experimentalSolanaDisabledError(): {
  ok: false;
  error: { code: 'ERR_EXPERIMENTAL_SOLANA_DISABLED'; message: string; fixHint: string };
} {
  return {
    ok: false,
    error: {
      code: 'ERR_EXPERIMENTAL_SOLANA_DISABLED',
      message:
        'Experimental Solana support is disabled by default. Set BITBADGES_EXPERIMENTAL_SOLANA=1 or pass experimentalSolana: true to opt in.',
      fixHint: 'Set BITBADGES_EXPERIMENTAL_SOLANA=1 or pass { experimentalSolana: true }.'
    }
  };
}

export interface SolanaWalletAdapter {
  publicKey: string | { toBase58(): string };
  network?: 'mainnet-beta' | 'devnet' | 'testnet' | 'localnet';
  simulateTransaction?: (tx: Record<string, unknown>) => Promise<{ unitsConsumed?: number; logs?: string[]; err?: unknown }>;
  signAndSendTransaction?: (tx: Record<string, unknown>) => Promise<{ signature: string }>;
}

export interface CreateSolanaPluginOptions {
  wallet?: SolanaWalletAdapter;
  defaultComputeUnits?: number;
  allowBroadcast?: boolean;
  /**
   * Explicitly opt in to experimental Solana support.
   * Defaults to `isExperimentalSolanaEnabled()` (OFF unless `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes`).
   */
  experimentalSolana?: boolean;
}

export interface SolanaPluginAction<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  similes: string[];
  description: string;
  schema: TSchema;
  handler: (args: z.infer<TSchema>) => Promise<Record<string, unknown>>;
}

function extractPubkey(wallet?: SolanaWalletAdapter): string | undefined {
  if (!wallet?.publicKey) return undefined;
  return typeof wallet.publicKey === 'string' ? wallet.publicKey : wallet.publicKey.toBase58();
}

function validateSolanaGuardrails(input: {
  memo?: string;
  computeUnits?: number;
  allowlistLength?: number;
}): { ok: true } | { ok: false; code: string; message: string; fixHint: string } {
  if (input.memo !== undefined) {
    const byteLen = Buffer.byteLength(input.memo, 'utf8');
    if (byteLen > SOLANA_MAX_MEMO_BYTES) {
      return {
        ok: false,
        code: 'ERR_SOLANA_MEMO_TOO_LONG',
        message: `Solana memo (${byteLen} UTF-8 bytes) exceeds ${SOLANA_MAX_MEMO_BYTES}-byte guard`,
        fixHint: `Shorten memo to <= ${SOLANA_MAX_MEMO_BYTES} UTF-8 bytes.`
      };
    }
  }
  if (input.computeUnits !== undefined) {
    if (!Number.isInteger(input.computeUnits) || input.computeUnits <= 0 || input.computeUnits > SOLANA_MAX_COMPUTE_UNITS) {
      return {
        ok: false,
        code: 'ERR_SOLANA_CU_LIMIT_EXCEEDED',
        message: `Requested computeUnits (${input.computeUnits}) must be between 1 and ${SOLANA_MAX_COMPUTE_UNITS}`,
        fixHint: `Set computeUnits <= ${SOLANA_MAX_COMPUTE_UNITS} (recommended default: ${SOLANA_DEFAULT_COMPUTE_UNITS}).`
      };
    }
  }
  if (input.allowlistLength !== undefined && input.allowlistLength > SOLANA_MAX_RECORD_CEILING) {
    return {
      ok: false,
      code: 'ERR_SOLANA_RECORD_CEILING',
      message: `Allowlist size (${input.allowlistLength}) exceeds Solana ceiling (${SOLANA_MAX_RECORD_CEILING})`,
      fixHint: 'Use a Merkle root / dynamic store or target ledger: "cosmos".'
    };
  }
  return { ok: true };
}

const compileSolanaSpecSchema = z.object({
  spec: z.record(z.unknown()).describe('BitBadgesSpec v1 object (ledger is forced to "solana").'),
  computeUnits: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(`Solana compute unit budget (1..${SOLANA_MAX_COMPUTE_UNITS}).`)
});

const verifySolanaStandardsSchema = z.object({
  collection: z.record(z.unknown()).describe('Solana BitBadges collection JSON.')
});

const prepareSplCollectionSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  creator: z.string().optional().describe('Base58 Solana creator pubkey (defaults to connected wallet).'),
  tokenProgram: z.enum(['spl-token', 'token-2022']).default('token-2022'),
  decimals: z.number().int().min(0).max(9).default(6),
  maxSupply: z.string().regex(/^[1-9][0-9]*$/).optional(),
  mutability: z.enum(['frozen', 'locked_approvals', 'manager_controlled']).default('frozen'),
  nonTransferable: z.boolean().default(false),
  memo: z.string().optional(),
  computeUnits: z.number().int().positive().optional()
});

const simulateSolanaDiffSchema = z.object({
  transaction: z.record(z.unknown()).describe('Compiled Solana BitBadges transaction JSON.'),
  existingCollection: z.record(z.unknown()).optional(),
  computeUnits: z.number().int().positive().optional(),
  signerApproved: z.boolean().default(false)
});

export interface BitBadgesSolanaPlugin {
  name: 'bitbadges-solana';
  ledger: 'solana';
  initialize: (wallet: SolanaWalletAdapter) => void;
  methods: {
    compileSolanaSpec: (
      input: z.infer<typeof compileSolanaSpecSchema>
    ) => Promise<{ ok: true; compiled: CompiledSpec; computeUnits: number } | { ok: false; error: Record<string, unknown> }>;
    verifySolanaStandards: (
      collection: Record<string, unknown>
    ) => Promise<VerifiedStandardsReport | { ok: false; error: Record<string, unknown> }>;
    prepareSplCollectionSpec: (
      input: z.input<typeof prepareSplCollectionSchema>
    ) => Promise<Record<string, unknown>>;
    simulateSolanaDiff: (
      input: z.input<typeof simulateSolanaDiffSchema>
    ) => Promise<{ ok: true; stateDiff: SimulationStateDiff; solanaPreflight: Record<string, unknown>; broadcasted: boolean; signature?: string } | { ok: false; error: Record<string, unknown> }>;
  };
  actions: SolanaPluginAction[];
}

export function createBitBadgesSolanaPlugin(
  options: CreateSolanaPluginOptions = {}
): BitBadgesSolanaPlugin {
  let activeWallet: SolanaWalletAdapter | undefined = options.wallet;
  const defaultCu = options.defaultComputeUnits ?? SOLANA_DEFAULT_COMPUTE_UNITS;
  const allowBroadcast = options.allowBroadcast === true;
  const isSolanaEnabled = () => isExperimentalSolanaEnabled(options.experimentalSolana);

  if (!Number.isInteger(defaultCu) || defaultCu <= 0 || defaultCu > SOLANA_MAX_COMPUTE_UNITS) {
    throw new Error(`defaultComputeUnits must be an integer between 1 and ${SOLANA_MAX_COMPUTE_UNITS}`);
  }

  const compileSolanaSpec: BitBadgesSolanaPlugin['methods']['compileSolanaSpec'] = async (rawInput) => {
    if (!isSolanaEnabled()) {
      return experimentalSolanaDisabledError();
    }
    const parsed = compileSolanaSpecSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: { code: 'ERR_INVALID_INPUT', message: parsed.error.message } };
    }

    const computeUnits = parsed.data.computeUnits ?? defaultCu;
    const rawSpec = parsed.data.spec as Record<string, any>;
    if (rawSpec.ledger !== undefined && rawSpec.ledger !== 'solana') {
      return {
        ok: false,
        error: {
          code: 'ERR_SOLANA_LEDGER_REQUIRED',
          message: `Solana plugin requires ledger: "solana", got "${String(rawSpec.ledger)}"`
        }
      };
    }

    const memo = typeof rawSpec.minting?.memo === 'string' ? rawSpec.minting.memo : undefined;
    const allowlistLength =
      rawSpec.transferPolicy?.mode === 'allowlist_only' && Array.isArray(rawSpec.transferPolicy.recipients)
        ? rawSpec.transferPolicy.recipients.length
        : undefined;

    const guard = validateSolanaGuardrails({ memo, computeUnits, allowlistLength });
    if (!guard.ok) {
      return { ok: false, error: guard };
    }

    const creator = String(rawSpec.creator ?? extractPubkey(activeWallet) ?? '');
    if (!SOLANA_PUBKEY_RE.test(creator)) {
      return {
        ok: false,
        error: {
          code: 'ERR_INVALID_CREATOR_ADDRESS',
          message: `Invalid Solana base58 creator public key '${creator}'`
        }
      };
    }

    const spec: BitBadgesSpec = {
      ...(rawSpec as unknown as BitBadgesSpec),
      ledger: 'solana',
      creator
    };
    const res = compileSpec(spec, { experimentalSolana: isSolanaEnabled() });
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: res.diagnostics[0]?.code ?? 'ERR_SPEC_COMPILE',
          diagnostics: res.diagnostics
        }
      };
    }

    const enrichedTx = {
      ...res.compiled.transaction,
      preflight: {
        ...((res.compiled.transaction.preflight as Record<string, unknown>) ?? {}),
        computeUnitLimit: computeUnits,
        network: activeWallet?.network ?? 'mainnet-beta'
      }
    };

    return {
      ok: true,
      computeUnits,
      compiled: {
        ...res.compiled,
        transaction: enrichedTx
      }
    };
  };

  const verifySolanaStandards: BitBadgesSolanaPlugin['methods']['verifySolanaStandards'] = async (collection) => {
    if (!isSolanaEnabled()) {
      return experimentalSolanaDisabledError();
    }
    return verifyStandardsDeterministic(collection);
  };

  const prepareSplCollectionSpec: BitBadgesSolanaPlugin['methods']['prepareSplCollectionSpec'] = async (rawInput) => {
    if (!isSolanaEnabled()) {
      return experimentalSolanaDisabledError();
    }
    const parsed = prepareSplCollectionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: { code: 'ERR_INVALID_INPUT', message: parsed.error.message } };
    }
    const data = parsed.data;
    const programId = data.tokenProgram === 'token-2022' ? SPL_TOKEN_2022_PROGRAM_ID : SPL_TOKEN_PROGRAM_ID;
    const creator = data.creator ?? extractPubkey(activeWallet) ?? '';
    const customData = JSON.stringify({
      tokenProgram: data.tokenProgram,
      programId,
      decimals: data.decimals
    });

    const compiled = await compileSolanaSpec({
      computeUnits: data.computeUnits,
      spec: {
        version: 1,
        ledger: 'solana',
        kind: 'fungible',
        creator,
        name: data.name,
        description: data.description ?? '',
        mutability: data.mutability,
        minting: {
          who: 'public',
          ...(data.maxSupply ? { maxSupply: data.maxSupply } : {}),
          ...(data.memo !== undefined ? { memo: data.memo } : {})
        },
        transferPolicy: data.nonTransferable ? { mode: 'non_transferable' } : { mode: 'free' },
        extraStandards: [data.tokenProgram === 'token-2022' ? 'SPL-Token-2022' : 'SPL-Token'],
        customData
      }
    });

    if (!compiled.ok) return compiled;
    return {
      ok: true,
      tokenProgram: data.tokenProgram,
      programId,
      decimals: data.decimals,
      computeUnits: compiled.computeUnits,
      compiled: compiled.compiled
    };
  };

  const simulateSolanaDiff: BitBadgesSolanaPlugin['methods']['simulateSolanaDiff'] = async (rawInput) => {
    if (!isSolanaEnabled()) {
      return experimentalSolanaDisabledError();
    }
    const parsed = simulateSolanaDiffSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: { code: 'ERR_INVALID_INPUT', message: parsed.error.message } };
    }
    const data = parsed.data;
    const tx = data.transaction as Record<string, any>;
    if (tx.ledger !== undefined && tx.ledger !== 'solana') {
      return {
        ok: false,
        error: {
          code: 'ERR_SOLANA_LEDGER_REQUIRED',
          message: `Solana simulation requires ledger: "solana", got "${String(tx.ledger)}"`
        }
      };
    }
    const memo = typeof tx.memo === 'string' ? tx.memo : undefined;
    const computeUnits = data.computeUnits ?? tx.preflight?.computeUnitLimit ?? defaultCu;
    let maxAllowlistLen: number | undefined;
    const approvals = tx.collection?.collectionApprovals;
    if (Array.isArray(approvals)) {
      for (const approval of approvals) {
        if (typeof approval?.toListId === 'string' && approval.toListId.includes(':')) {
          const count = approval.toListId.split(':').filter(Boolean).length;
          if (maxAllowlistLen === undefined || count > maxAllowlistLen) maxAllowlistLen = count;
        }
      }
    }
    const guard = validateSolanaGuardrails({ memo, computeUnits, allowlistLength: maxAllowlistLen });
    if (!guard.ok) {
      return { ok: false, error: guard };
    }

    let unitsConsumed: number | undefined;
    let simLogs: string[] | undefined;
    if (activeWallet?.simulateTransaction) {
      const simRes = await activeWallet.simulateTransaction(tx);
      if (simRes.err) {
        return {
          ok: false,
          error: {
            code: 'ERR_SOLANA_SIMULATION_FAILED',
            message: 'Solana wallet simulation returned an error',
            details: simRes.err
          }
        };
      }
      unitsConsumed = simRes.unitsConsumed;
      simLogs = simRes.logs;
      if (unitsConsumed !== undefined && unitsConsumed > computeUnits) {
        return {
          ok: false,
          error: {
            code: 'ERR_SOLANA_CU_BUDGET_EXCEEDED',
            message: `Simulated unitsConsumed (${unitsConsumed}) exceeds compute unit budget (${computeUnits})`
          }
        };
      }
    }

    const stateDiff = analyzeSimulationDiff(
      { ...tx, ledger: 'solana' },
      data.existingCollection,
      unitsConsumed !== undefined ? { gas_info: { gas_used: unitsConsumed } } : undefined
    );

    const solanaPreflight = {
      walletPublicKey: extractPubkey(activeWallet) ?? null,
      network: activeWallet?.network ?? 'mainnet-beta',
      computeUnitLimit: computeUnits,
      ...(unitsConsumed !== undefined ? { unitsConsumed } : {}),
      ...(simLogs ? { logs: simLogs } : {}),
      memoBytes: memo ? Buffer.byteLength(memo, 'utf8') : 0,
      memoByteLimit: SOLANA_MAX_MEMO_BYTES
    };

    if (data.signerApproved && allowBroadcast && activeWallet?.signAndSendTransaction) {
      const sent = await activeWallet.signAndSendTransaction(tx);
      return {
        ok: true,
        stateDiff,
        solanaPreflight,
        broadcasted: true,
        signature: sent.signature
      };
    }

    return {
      ok: true,
      stateDiff,
      solanaPreflight,
      broadcasted: false
    };
  };

  const actions: SolanaPluginAction[] = [
    {
      name: 'bitbadges_solana_compile_spec',
      similes: ['compile bitbadges solana spec', 'create solana badge collection'],
      description:
        'Compile a BitBadgesSpec v1 targeting Solana with automatic 128-byte UTF-8 memo, 350-record allowlist, and CU limit guardrails.',
      schema: compileSolanaSpecSchema,
      handler: async (args) => compileSolanaSpec(args)
    },
    {
      name: 'bitbadges_solana_verify_standards',
      similes: ['verify solana standards', 'audit solana collection'],
      description: 'Deterministically verify claimed standards on a Solana BitBadges collection.',
      schema: verifySolanaStandardsSchema,
      handler: async (args) => {
        if (!isSolanaEnabled()) return experimentalSolanaDisabledError();
        return { ok: true, report: await verifySolanaStandards(args.collection) };
      }
    },
    {
      name: 'bitbadges_solana_prepare_spl_collection',
      similes: ['create spl token collection', 'create token-2022 bitbadges spec'],
      description: 'Prepare and compile an SPL Token or Token-2022 compatible BitBadges Solana collection spec.',
      schema: prepareSplCollectionSchema,
      handler: async (args) => prepareSplCollectionSpec(args)
    },
    {
      name: 'bitbadges_solana_simulate_diff',
      similes: ['simulate solana bitbadges tx', 'solana state diff'],
      description:
        'Simulate a Solana BitBadges transaction against the connected wallet adapter and compute semantic state diff + CU/memo preflight checks.',
      schema: simulateSolanaDiffSchema,
      handler: async (args) => simulateSolanaDiff(args)
    }
  ];

  return {
    name: 'bitbadges-solana',
    ledger: 'solana',
    initialize(wallet: SolanaWalletAdapter) {
      activeWallet = wallet;
    },
    methods: {
      compileSolanaSpec,
      verifySolanaStandards,
      prepareSplCollectionSpec,
      simulateSolanaDiff
    },
    actions
  };
}
