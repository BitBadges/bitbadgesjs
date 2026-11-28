/**
 * Coinbase AgentKit ActionProvider for BitBadges (`BB-371`).
 *
 * Implements the Coinbase AgentKit ActionProvider contract without introducing
 * mandatory third-party dependencies, enforcing strict non-custodial and policy
 * safety guardrails:
 *  - Never auto-broadcasts transactions without explicit `signerApproved: true` AND
 *    provider-level `allowBroadcast: true`.
 *  - Deterministically rejects edits targeting frozen permissions (`ERR_PERMISSION_FROZEN`).
 *  - Deterministically rejects transfers targeting verified Non-Transferable collections.
 */

import { z } from 'zod';
import { convertToBitBadgesAddress, isAddressValid } from '../../address-converter/converter.js';
import {
  analyzeSimulationDiff,
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  verifyStandardsDeterministic,
  type BitBadgesSpec
} from '../spec/index.js';
import { experimentalSolanaDisabledError, isExperimentalSolanaEnabled } from './solana-agent-kit.js';

export interface AgentKitNetwork {
  protocolFamily: string;
  networkId?: string;
  chainId?: string;
}

export interface AgentKitWalletProvider {
  getAddress: () => string | Promise<string>;
  getNetwork: () => AgentKitNetwork;
  /** Optional explicit broadcast hook — only invoked when BOTH `allowBroadcast` and `signerApproved` are true. */
  signAndBroadcast?: (unsignedTx: Record<string, unknown>) => Promise<{ txHash: string }>;
}

export interface AgentKitAction<TSchema extends z.ZodTypeAny = any> {
  name: string;
  description: string;
  schema: TSchema;
  invoke: (args: any) => Promise<string>;
}

export interface BitBadgesActionProviderOptions {
  /**
   * Must be explicitly set to `true` to allow `bitbadges_prepare_transfer` to invoke
   * `walletProvider.signAndBroadcast` when the caller also passes `signerApproved: true`.
   * Defaults to `false` (strictly non-custodial unsigned proposal mode).
   */
  allowBroadcast?: boolean;
  /**
   * Explicitly opt in to experimental Solana network/ledger support.
   * Defaults to `isExperimentalSolanaEnabled()` (OFF unless `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes`).
   */
  experimentalSolana?: boolean;
}

const SUPPORTED_PROTOCOL_FAMILIES = new Set(['cosmos', 'evm', 'svm', 'solana']);
const SUPPORTED_NETWORK_IDS = new Set([
  'bitbadges-1',
  'bitbadges-testnet',
  'base-mainnet',
  'base-sepolia',
  'ethereum-mainnet',
  'ethereum-sepolia',
  'polygon-mainnet',
  'arbitrum-mainnet',
  'optimism-mainnet',
  'solana-mainnet',
  'solana-devnet'
]);

const POSITIVE_UINT_RE = /^[0-9]+$/;

function isPositiveUintString(val: string): boolean {
  return POSITIVE_UINT_RE.test(val) && /[1-9]/.test(val);
}

function isFrozenPermission(collection: any, permKey: string): boolean {
  const entries = collection?.collectionPermissions?.[permKey];
  return (
    Array.isArray(entries) &&
    entries.some((e: any) => Array.isArray(e?.permanentlyForbiddenTimes) && e.permanentlyForbiddenTimes.length > 0)
  );
}

const compileSpecActionSchema = z.object({
  spec: z.record(z.unknown()).describe('BitBadgesSpec v1 policy object.'),
  existingCollection: z
    .record(z.unknown())
    .optional()
    .describe('Optional existing live collection JSON; if provided, compiles a permission-aware minimal diff and rejects frozen-permission edits.')
});

const verifyStandardsActionSchema = z.object({
  collection: z.record(z.unknown()).describe('BitBadges collection JSON to deterministically verify.')
});

const simulateDiffActionSchema = z.object({
  transaction: z.record(z.unknown()).describe('Unsigned BitBadges transaction JSON.'),
  existingCollection: z.record(z.unknown()).optional().describe('Optional baseline collection JSON.'),
  rawSimulation: z.record(z.unknown()).optional().describe('Optional raw simulation output.')
});

const decompileCollectionActionSchema = z.object({
  collection: z.record(z.unknown()).describe('Live BitBadges collection JSON to decompile into BitBadgesSpec v1.')
});

const prepareTransferActionSchema = z.object({
  collectionId: z.string().regex(/^[1-9][0-9]*$/, 'collectionId must be a positive integer string'),
  from: z.string().min(1).optional().describe('Sender bb1... or 0x... address (defaults to walletProvider address).'),
  to: z.string().min(1).describe('Recipient bb1... or 0x... address.'),
  tokenId: z.string().regex(/^[1-9][0-9]*$/, 'tokenId must be a positive integer string').default('1'),
  amount: z.string().refine(isPositiveUintString, 'amount must be a strictly positive integer string'),
  memo: z.string().max(256).optional(),
  existingCollection: z
    .record(z.unknown())
    .optional()
    .describe('Optional collection JSON for policy preflight (blocks transfers on Non-Transferable collections).'),
  signerApproved: z
    .boolean()
    .default(false)
    .describe('Explicit human/policy approval flag. Must be true (alongside provider allowBroadcast: true) to broadcast.')
});

export class BitBadgesActionProvider {
  public readonly name = 'bitbadges';
  private readonly allowBroadcast: boolean;
  private readonly experimentalSolana?: boolean;

  constructor(options: BitBadgesActionProviderOptions = {}) {
    this.allowBroadcast = options.allowBroadcast === true;
    this.experimentalSolana = options.experimentalSolana;
  }

  private isSolanaEnabled(): boolean {
    return isExperimentalSolanaEnabled(this.experimentalSolana);
  }

  public supportsNetwork(network: AgentKitNetwork): boolean {
    if (!network || typeof network.protocolFamily !== 'string') return false;
    const family = network.protocolFamily.trim().toLowerCase();
    if (!SUPPORTED_PROTOCOL_FAMILIES.has(family)) return false;
    if ((family === 'solana' || family === 'svm') && !this.isSolanaEnabled()) {
      return false;
    }
    if (network.networkId) {
      const nid = network.networkId.trim().toLowerCase();
      if (
        !SUPPORTED_NETWORK_IDS.has(nid) &&
        !nid.startsWith('bitbadges-') &&
        !nid.startsWith('cosmos:') &&
        !nid.startsWith('eip155:') &&
        !nid.startsWith('solana:')
      ) {
        return false;
      }
    }
    return true;
  }

  public getActions(walletProvider: AgentKitWalletProvider): AgentKitAction[] {
    const resolveDefaultCreator = async (): Promise<string> => {
      const addr = await walletProvider.getAddress();
      if (!addr) return '';
      const net = walletProvider.getNetwork();
      const family = net?.protocolFamily?.toLowerCase();
      if (family === 'solana' || family === 'svm') return addr;
      const converted = convertToBitBadgesAddress(addr);
      return converted || addr;
    };

    const compileAction: AgentKitAction<typeof compileSpecActionSchema> = {
      name: 'bitbadges_compile_spec',
      description:
        'Compile a declarative BitBadgesSpec v1 into an unsigned Cosmos or Solana transaction, or diff-compile against an existing collection while enforcing frozen-permission safety.',
      schema: compileSpecActionSchema,
      invoke: async (rawArgs) => {
        const parsedRes = compileSpecActionSchema.safeParse(rawArgs);
        if (!parsedRes.success) {
          return JSON.stringify({
            ok: false,
            error: { code: 'ERR_INVALID_INPUT', message: parsedRes.error.message }
          });
        }
        const parsed = parsedRes.data;
        const specInput: Record<string, unknown> = { ...parsed.spec };
        if (specInput.ledger === 'solana' && !this.isSolanaEnabled()) {
          return JSON.stringify(experimentalSolanaDisabledError());
        }
        if (!specInput.creator) {
          const fallbackCreator = await resolveDefaultCreator();
          if (fallbackCreator) specInput.creator = fallbackCreator;
        }

        if (parsed.existingCollection) {
          const existing = parsed.existingCollection as Record<string, any>;
          const existingMeta = existing?.collectionMetadata?.metadata;
          if (
            isFrozenPermission(existing, 'canUpdateCollectionMetadata') &&
            ((typeof specInput.name === 'string' && existingMeta?.name !== undefined && specInput.name !== existingMeta.name) ||
              (typeof specInput.description === 'string' &&
                existingMeta?.description !== undefined &&
                specInput.description !== existingMeta.description))
          ) {
            return JSON.stringify({
              ok: false,
              error: {
                code: 'ERR_PERMISSION_FROZEN',
                message: 'Cannot modify collection metadata: canUpdateCollectionMetadata is permanently frozen'
              }
            });
          }
          if (
            isFrozenPermission(existing, 'canUpdateManager') &&
            typeof specInput.creator === 'string' &&
            existing?.manager &&
            convertToBitBadgesAddress(specInput.creator) &&
            convertToBitBadgesAddress(specInput.creator) !== convertToBitBadgesAddress(String(existing.manager))
          ) {
            return JSON.stringify({
              ok: false,
              error: {
                code: 'ERR_PERMISSION_FROZEN',
                message: 'Cannot modify manager: canUpdateManager is permanently frozen'
              }
            });
          }
          const diffRes = diffCompileSpec(parsed.existingCollection, specInput as unknown as BitBadgesSpec);
          if (!diffRes.ok) {
            return JSON.stringify({
              ok: false,
              error: {
                code: diffRes.diagnostics[0]?.code ?? 'ERR_DIFF_COMPILE',
                diagnostics: diffRes.diagnostics
              }
            });
          }
          return JSON.stringify({
            ok: true,
            mode: 'diff_update',
            broadcasted: false,
            status: 'proposed',
            diff: diffRes.diff
          });
        }

        const compiledRes = compileSpec(specInput as unknown as BitBadgesSpec, {
          experimentalSolana: this.isSolanaEnabled()
        });
        if (!compiledRes.ok) {
          return JSON.stringify({
            ok: false,
            error: {
              code: compiledRes.diagnostics[0]?.code ?? 'ERR_SPEC_COMPILE',
              diagnostics: compiledRes.diagnostics
            }
          });
        }
        return JSON.stringify({
          ok: true,
          mode: 'create',
          broadcasted: false,
          status: 'proposed',
          compiled: compiledRes.compiled
        });
      }
    };

    const verifyAction: AgentKitAction<typeof verifyStandardsActionSchema> = {
      name: 'bitbadges_verify_standards',
      description:
        'Deterministically verify claimed standards on a BitBadges collection, separating verifiedStandards from untrusted creator claims.',
      schema: verifyStandardsActionSchema,
      invoke: async (rawArgs) => {
        const parsed = verifyStandardsActionSchema.parse(rawArgs);
        const report = verifyStandardsDeterministic(parsed.collection);
        return JSON.stringify({ ok: true, report });
      }
    };

    const simulateAction: AgentKitAction<typeof simulateDiffActionSchema> = {
      name: 'bitbadges_simulate_diff',
      description:
        'Compute structured before/after semantic state diff, frozen permissions, verified standards, and retained-power risks without signing or broadcasting.',
      schema: simulateDiffActionSchema,
      invoke: async (rawArgs) => {
        const parsed = simulateDiffActionSchema.parse(rawArgs);
        const stateDiff = analyzeSimulationDiff(
          parsed.transaction,
          parsed.existingCollection,
          parsed.rawSimulation
        );
        return JSON.stringify({ ok: true, stateDiff });
      }
    };

    const decompileAction: AgentKitAction<typeof decompileCollectionActionSchema> = {
      name: 'bitbadges_decompile_collection',
      description: 'Decompile an existing BitBadges collection JSON into a compact BitBadgesSpec v1 policy.',
      schema: decompileCollectionActionSchema,
      invoke: async (rawArgs) => {
        const parsed = decompileCollectionActionSchema.parse(rawArgs);
        const decompiled = decompileCollection(parsed.collection);
        return JSON.stringify({ ok: true, decompiled });
      }
    };

    const prepareTransferAction: AgentKitAction<typeof prepareTransferActionSchema> = {
      name: 'bitbadges_prepare_transfer',
      description:
        'Prepare an unsigned BitBadges MsgTransferTokens transaction with policy preflight checks. Never auto-broadcasts unless both provider allowBroadcast and explicit signerApproved flags are true.',
      schema: prepareTransferActionSchema,
      invoke: async (rawArgs) => {
        const parsedRes = prepareTransferActionSchema.safeParse(rawArgs);
        if (!parsedRes.success) {
          return JSON.stringify({
            ok: false,
            error: { code: 'ERR_INVALID_INPUT', message: parsedRes.error.message }
          });
        }
        const parsed = parsedRes.data;
        if (!this.supportsNetwork(walletProvider.getNetwork())) {
          return JSON.stringify({
            ok: false,
            error: { code: 'ERR_UNSUPPORTED_NETWORK', message: 'Wallet network is not supported by BitBadgesActionProvider' }
          });
        }
        const rawFrom = parsed.from ?? (await walletProvider.getAddress());
        if (!rawFrom || !isAddressValid(rawFrom)) {
          return JSON.stringify({
            ok: false,
            error: {
              code: 'ERR_INVALID_SENDER_ADDRESS',
              message: `Invalid sender address '${rawFrom ?? ''}'`
            }
          });
        }
        if (!isAddressValid(parsed.to)) {
          return JSON.stringify({
            ok: false,
            error: {
              code: 'ERR_INVALID_RECIPIENT_ADDRESS',
              message: `Invalid recipient address '${parsed.to}'`
            }
          });
        }

        const fromBb = convertToBitBadgesAddress(rawFrom);
        const toBb = convertToBitBadgesAddress(parsed.to);
        if (!fromBb || !toBb) {
          return JSON.stringify({
            ok: false,
            error: {
              code: 'ERR_ADDRESS_CONVERSION',
              message: 'Failed to normalize sender or recipient address to bb1...'
            }
          });
        }

        // Policy safety check against existing collection (if provided)
        if (parsed.existingCollection) {
          const suppliedId = String((parsed.existingCollection as any).collectionId ?? '');
          if (suppliedId && suppliedId !== parsed.collectionId) {
            return JSON.stringify({
              ok: false,
              error: {
                code: 'ERR_COLLECTION_ID_MISMATCH',
                message: `existingCollection.collectionId (${suppliedId}) does not match transfer collectionId (${parsed.collectionId})`
              }
            });
          }
          const verified = verifyStandardsDeterministic(parsed.existingCollection);
          const isVerifiedNonTransferable = verified.verifiedStandards.some(
            (s) => s.toLowerCase() === 'non-transferable'
          );
          if (
            isVerifiedNonTransferable ||
            (isFrozenPermission(parsed.existingCollection, 'canUpdateCollectionApprovals') &&
              Array.isArray(parsed.existingCollection.collectionApprovals) &&
              !parsed.existingCollection.collectionApprovals.some(
                (a: any) => a?.fromListId !== 'Mint'
              ))
          ) {
            return JSON.stringify({
              ok: false,
              error: {
                code: 'ERR_POLICY_NON_TRANSFERABLE',
                message: `Collection #${parsed.collectionId} is non-transferable with frozen approvals; transfer rejected.`
              }
            });
          }
        }

        const unsignedTransaction: Record<string, unknown> = {
          messages: [
            {
              typeUrl: '/tokenization.MsgTransferTokens',
              value: {
                creator: fromBb,
                collectionId: parsed.collectionId,
                transfers: [
                  {
                    from: fromBb,
                    toAddresses: [toBb],
                    balances: [
                      {
                        amount: parsed.amount,
                        tokenIds: [{ start: parsed.tokenId, end: parsed.tokenId }],
                        ownershipTimes: [{ start: '1', end: '18446744073709551615' }]
                      }
                    ]
                  }
                ]
              }
            }
          ],
          ...(parsed.memo ? { memo: parsed.memo } : {})
        };

        // Strict non-custodial gate: never auto-broadcast without explicit double opt-in
        if (parsed.signerApproved && this.allowBroadcast && typeof walletProvider.signAndBroadcast === 'function') {
          const submitted = await walletProvider.signAndBroadcast(unsignedTransaction);
          return JSON.stringify({
            ok: true,
            broadcasted: true,
            status: 'submitted',
            txHash: submitted.txHash,
            transaction: unsignedTransaction
          });
        }

        return JSON.stringify({
          ok: true,
          broadcasted: false,
          status: 'proposed',
          requiresSignerApproval: !parsed.signerApproved || !this.allowBroadcast,
          transaction: unsignedTransaction
        });
      }
    };

    return [compileAction, verifyAction, simulateAction, decompileAction, prepareTransferAction];
  }
}

export function bitBadgesActionProvider(
  options: BitBadgesActionProviderOptions = {}
): BitBadgesActionProvider {
  return new BitBadgesActionProvider(options);
}
