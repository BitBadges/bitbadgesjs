/**
 * GOAT SDK Plugin for BitBadges (`BB-371`).
 *
 * Implements the GOAT SDK `PluginBase` / `ToolBase` contract (`name`, `supportsChain`,
 * `getTools`) across:
 *  - Cosmos (`bitbadges-1`, `bitbadges-testnet`, generic Cosmos chains)
 *  - EVM (`ethereum`, `base`, `polygon`, `arbitrum`, `optimism`, etc. via deterministic
 *    `0x <-> bb1` BitBadges address conversion)
 *  - Solana (`mainnet-beta`, `devnet`, etc. targeting `ledger: 'solana'`)
 */

import { z } from 'zod';
import {
  convertToBitBadgesAddress,
  convertToEthAddress,
  isAddressValid
} from '../../address-converter/converter.js';
import {
  analyzeSimulationDiff,
  compileSpec,
  verifyStandardsDeterministic,
  type BitBadgesSpec,
  type TargetLedger
} from '../spec/index.js';
import { experimentalSolanaDisabledError, isExperimentalSolanaEnabled } from './solana-agent-kit.js';

export type GoatChain =
  | { type: 'cosmos'; chainId?: string }
  | { type: 'evm'; id: number }
  | { type: 'solana'; cluster?: string }
  | { type: string; [key: string]: unknown };

export interface GoatWalletClient {
  getAddress: () => string | Promise<string>;
  getChain: () => GoatChain;
  sendTransaction?: (tx: Record<string, unknown>) => Promise<{ hash: string }>;
}

export interface GoatToolBase<TSchema extends z.ZodTypeAny = any> {
  name: string;
  description: string;
  parameters: TSchema;
  execute: (args: any) => Promise<Record<string, unknown>>;
}

export interface GoatPluginBase {
  name: string;
  supportsChain: (chain: GoatChain) => boolean;
  getTools: (walletClient: GoatWalletClient) => GoatToolBase[];
}

export interface BitBadgesGoatPluginOptions {
  /** Explicit opt-in required alongside `signerApproved: true` before calling `walletClient.sendTransaction`. */
  allowBroadcast?: boolean;
  /**
   * Explicitly opt in to experimental Solana chain support.
   * Defaults to `isExperimentalSolanaEnabled()` (OFF unless `BITBADGES_EXPERIMENTAL_SOLANA=1|true|yes`).
   */
  experimentalSolana?: boolean;
}

const SUPPORTED_EVM_CHAIN_IDS = new Set([
  1, // Ethereum Mainnet
  10, // Optimism
  137, // Polygon
  8453, // Base Mainnet
  42161, // Arbitrum One
  84532, // Base Sepolia
  11155111 // Ethereum Sepolia
]);

const POSITIVE_UINT_RE = /^[0-9]+$/;

function isPositiveUint(val: string): boolean {
  return POSITIVE_UINT_RE.test(val) && /[1-9]/.test(val);
}

const compileSpecParams = z.object({
  spec: z.record(z.unknown()).describe('BitBadgesSpec v1 object. Creator and ledger default from walletClient.')
});

const verifyStandardsParams = z.object({
  collection: z.record(z.unknown()).describe('Collection JSON to verify deterministically.')
});

const simulateDiffParams = z.object({
  transaction: z.record(z.unknown()).describe('Unsigned BitBadges transaction JSON.'),
  existingCollection: z.record(z.unknown()).optional()
});

const convertAddressParams = z.object({
  address: z.string().min(1).describe('bb1... or 0x... address to convert.')
});

const prepareTransferParams = z.object({
  collectionId: z.string().regex(/^[1-9][0-9]*$/),
  to: z.string().min(1),
  tokenId: z.string().regex(/^[1-9][0-9]*$/).default('1'),
  amount: z.string().refine(isPositiveUint, 'amount must be a positive integer string'),
  signerApproved: z.boolean().default(false)
});

export class BitBadgesGoatPlugin implements GoatPluginBase {
  public readonly name = 'bitbadges';
  private readonly allowBroadcast: boolean;
  private readonly experimentalSolana?: boolean;

  constructor(options: BitBadgesGoatPluginOptions = {}) {
    this.allowBroadcast = options.allowBroadcast === true;
    this.experimentalSolana = options.experimentalSolana;
  }

  private isSolanaEnabled(): boolean {
    return isExperimentalSolanaEnabled(this.experimentalSolana);
  }

  public supportsChain(chain: GoatChain): boolean {
    if (!chain || typeof chain.type !== 'string') return false;
    if (chain.type === 'cosmos') return true;
    if (chain.type === 'solana') return this.isSolanaEnabled();
    if (chain.type === 'evm') {
      const id = (chain as { id?: number }).id;
      return typeof id === 'number' && Number.isInteger(id) && (SUPPORTED_EVM_CHAIN_IDS.has(id) || id > 0);
    }
    return false;
  }

  public getTools(walletClient: GoatWalletClient): GoatToolBase[] {
    const chain = walletClient.getChain();
    const defaultLedger: TargetLedger = chain.type === 'solana' ? 'solana' : 'cosmos';

    const resolveWalletAddressForLedger = async (ledger: TargetLedger): Promise<string> => {
      const raw = await walletClient.getAddress();
      if (!raw) return '';
      if (ledger === 'solana') return raw;
      return convertToBitBadgesAddress(raw) || raw;
    };

    const compileTool: GoatToolBase<typeof compileSpecParams> = {
      name: 'bitbadges_compile_spec',
      description:
        'Compile a declarative BitBadgesSpec v1 policy for Cosmos (including EVM 0x -> bb1 address mapping) or Solana.',
      parameters: compileSpecParams,
      execute: async (rawArgs) => {
        if (chain.type === 'solana' && !this.isSolanaEnabled()) {
          return experimentalSolanaDisabledError();
        }
        if (!this.supportsChain(chain)) {
          return {
            ok: false,
            error: { code: 'ERR_UNSUPPORTED_CHAIN', message: `Unsupported chain type '${String(chain?.type)}'` }
          };
        }
        const parsedRes = compileSpecParams.safeParse(rawArgs);
        if (!parsedRes.success) {
          return { ok: false, error: { code: 'ERR_INVALID_INPUT', message: parsedRes.error.message } };
        }
        const parsed = parsedRes.data;
        const specInput: Record<string, unknown> = { ...parsed.spec };
        const targetLedger: TargetLedger =
          specInput.ledger === 'solana' || specInput.ledger === 'cosmos'
            ? specInput.ledger
            : defaultLedger;
        if (targetLedger === 'solana' && !this.isSolanaEnabled()) {
          return experimentalSolanaDisabledError();
        }
        specInput.ledger = targetLedger;

        if (!specInput.creator) {
          specInput.creator = await resolveWalletAddressForLedger(targetLedger);
        }

        const res = compileSpec(specInput as unknown as BitBadgesSpec, {
          experimentalSolana: this.isSolanaEnabled()
        });
        if (!res.ok) {
          return {
            ok: false,
            error: {
              code: res.diagnostics[0]?.code ?? 'ERR_SPEC_COMPILE',
              diagnostics: res.diagnostics
            }
          };
        }
        return {
          ok: true,
          chainType: chain.type,
          broadcasted: false,
          status: 'proposed',
          compiled: res.compiled
        };
      }
    };

    const verifyTool: GoatToolBase<typeof verifyStandardsParams> = {
      name: 'bitbadges_verify_standards',
      description: 'Deterministically verify claimed standards on a BitBadges collection.',
      parameters: verifyStandardsParams,
      execute: async (rawArgs) => {
        const parsed = verifyStandardsParams.parse(rawArgs);
        return {
          ok: true,
          report: verifyStandardsDeterministic(parsed.collection)
        };
      }
    };

    const simulateTool: GoatToolBase<typeof simulateDiffParams> = {
      name: 'bitbadges_simulate_diff',
      description: 'Compute structured semantic before/after state diff and retained-power risks.',
      parameters: simulateDiffParams,
      execute: async (rawArgs) => {
        const parsedRes = simulateDiffParams.safeParse(rawArgs);
        if (!parsedRes.success) {
          return { ok: false, error: { code: 'ERR_INVALID_INPUT', message: parsedRes.error.message } };
        }
        const parsed = parsedRes.data;
        if (
          ((parsed.transaction as any)?.ledger === 'solana' || chain.type === 'solana') &&
          !this.isSolanaEnabled()
        ) {
          return experimentalSolanaDisabledError();
        }
        return {
          ok: true,
          stateDiff: analyzeSimulationDiff(parsed.transaction, parsed.existingCollection)
        };
      }
    };

    const convertAddressTool: GoatToolBase<typeof convertAddressParams> = {
      name: 'bitbadges_convert_address',
      description: 'Convert between EVM 0x addresses and BitBadges Cosmos bb1 addresses deterministically.',
      parameters: convertAddressParams,
      execute: async (rawArgs) => {
        const parsed = convertAddressParams.parse(rawArgs);
        if (!isAddressValid(parsed.address)) {
          return {
            ok: false,
            error: {
              code: 'ERR_INVALID_ADDRESS',
              message: `Address '${parsed.address}' is neither a valid bb1... nor 0x... address`
            }
          };
        }
        return {
          ok: true,
          input: parsed.address,
          bitbadgesAddress: convertToBitBadgesAddress(parsed.address),
          ethAddress: convertToEthAddress(parsed.address)
        };
      }
    };

    const prepareTransferTool: GoatToolBase<typeof prepareTransferParams> = {
      name: 'bitbadges_prepare_transfer',
      description:
        'Prepare a BitBadges token transfer proposal for Cosmos/EVM or Solana wallets. Never auto-broadcasts without explicit signerApproved + allowBroadcast.',
      parameters: prepareTransferParams,
      execute: async (rawArgs) => {
        if (chain.type === 'solana' && !this.isSolanaEnabled()) {
          return experimentalSolanaDisabledError();
        }
        if (!this.supportsChain(chain)) {
          return {
            ok: false,
            error: { code: 'ERR_UNSUPPORTED_CHAIN', message: `Unsupported chain type '${String(chain?.type)}'` }
          };
        }
        const parsedRes = prepareTransferParams.safeParse(rawArgs);
        if (!parsedRes.success) {
          return { ok: false, error: { code: 'ERR_INVALID_INPUT', message: parsedRes.error.message } };
        }
        const parsed = parsedRes.data;
        const from = await resolveWalletAddressForLedger(defaultLedger);

        let tx: Record<string, unknown>;
        if (defaultLedger === 'solana') {
          if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(from) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(parsed.to)) {
            return {
              ok: false,
              error: {
                code: 'ERR_INVALID_SOLANA_ADDRESS',
                message: 'Sender and recipient must be valid base58 Solana public keys'
              }
            };
          }
          tx = {
            ledger: 'solana',
            instruction: 'transfer_tokens',
            collectionId: parsed.collectionId,
            from,
            to: parsed.to,
            tokenId: parsed.tokenId,
            amount: parsed.amount
          };
        } else {
          if (!isAddressValid(from) || !isAddressValid(parsed.to)) {
            return {
              ok: false,
              error: {
                code: 'ERR_INVALID_ADDRESS',
                message: 'Sender and recipient must be valid bb1... or 0x... addresses'
              }
            };
          }
          const toBb = convertToBitBadgesAddress(parsed.to);
          tx = {
            messages: [
              {
                typeUrl: '/tokenization.MsgTransferTokens',
                value: {
                  creator: from,
                  collectionId: parsed.collectionId,
                  transfers: [
                    {
                      from,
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
            ]
          };
        }

        if (parsed.signerApproved && this.allowBroadcast && typeof walletClient.sendTransaction === 'function') {
          const sent = await walletClient.sendTransaction(tx);
          return {
            ok: true,
            chainType: chain.type,
            broadcasted: true,
            status: 'submitted',
            hash: sent.hash,
            transaction: tx
          };
        }

        return {
          ok: true,
          chainType: chain.type,
          broadcasted: false,
          status: 'proposed',
          requiresSignerApproval: !parsed.signerApproved || !this.allowBroadcast,
          transaction: tx
        };
      }
    };

    return [compileTool, verifyTool, simulateTool, convertAddressTool, prepareTransferTool];
  }
}

export function bitBadgesGoatPlugin(options: BitBadgesGoatPluginOptions = {}): BitBadgesGoatPlugin {
  return new BitBadgesGoatPlugin(options);
}
