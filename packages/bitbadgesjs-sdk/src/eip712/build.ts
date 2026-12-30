import type { Uint64Like } from '../transactions/messages/common.js';
import { EVMChainIDMainnet, EVMChainIDTestnet, MAINNET_CHAIN_DETAILS, TESTNET_CHAIN_DETAILS } from '../common/constants.js';
import { convertProtoMessagesToAmino, createStdFee } from '../transactions/messages/transaction.js';
import { makeSignDoc } from '../transactions/messages/signDoc.js';
import { createProtoMsg } from '../transactions/messages/utils.js';
import type { MessageGenerated } from '../transactions/messages/utils.js';
import { wrapTxToTypedData } from './wrap.js';
import type { EIP712TypedData } from './types.js';
import {
  applyProtocolCompatibility,
  type ChainProtocolVersion,
  type ProtoAnyResolver,
  type ProtocolCompatMode
} from '../core/protocolVersion.js';
import { PROTO_REGISTRY_ANY_RESOLVER } from '../transactions/amino/objectConverter.js';

/**
 * High-level helper that mirrors the inputs `createTransactionWithMultipleMessages`
 * takes and returns the EIP-712 typed-data ready for an EVM wallet.
 *
 * Same Amino encoding pipeline that powers `legacyAmino.signBytes` — so any
 * Msg type with an Amino converter registered works automatically. Adding
 * a new Msg type to the Amino registry adds it to this builder for free.
 */
export interface BuildEIP712Args {
  /** Proto messages (raw bufbuild Message instances or pre-wrapped MessageGenerated). */
  messages: any[];
  /** Cosmos chain-id string, e.g. "bitbadges-1" or "bitbadges-testnet-1". */
  cosmosChainId: string;
  /** EIP-155 numeric chain id (50024 mainnet, 50025 testnet, 90123 local). */
  eip155ChainId: number;
  fee: { amount: string; denom: string; gas: Uint64Like };
  memo?: string;
  sequence: Uint64Like;
  accountNumber: Uint64Like;
  /** Target chain protocol version (e.g. `36` for mainnet v36, `37` for v37+). */
  protocolVersion?: ChainProtocolVersion;
  /** Protocol compatibility mode (`'strict' | 'strip' | 'off'`). Defaults to `'strict'` when `protocolVersion` is passed. */
  protocolCompatMode?: ProtocolCompatMode;
  /** Optional custom `google.protobuf.Any` resolver (defaults to `PROTO_REGISTRY_ANY_RESOLVER`). */
  anyResolver?: ProtoAnyResolver | null;
}

export function buildEIP712TypedData(args: BuildEIP712Args): EIP712TypedData {
  const protocolCompat =
    args.protocolVersion !== undefined || args.protocolCompatMode !== undefined
      ? {
          protocolVersion: args.protocolVersion,
          protocolCompatMode: args.protocolCompatMode,
          anyResolver: args.anyResolver !== undefined ? args.anyResolver : PROTO_REGISTRY_ANY_RESOLVER
        }
      : undefined;
  const checkedMessages = applyProtocolCompatibility(args.messages, protocolCompat);
  const generated: MessageGenerated[] = checkedMessages.map((m) => {
    // Already a wrapped { message, path } envelope?
    if (m && typeof m === 'object' && 'path' in m && 'message' in m) {
      return m as MessageGenerated;
    }
    // SDK message with toProto()?
    const protoMsg = m && typeof (m as any).toProto === 'function' ? (m as any).toProto() : m;
    return createProtoMsg(protoMsg);
  });
  const aminoMsgs = convertProtoMessagesToAmino(generated);
  const stdFee = createStdFee(args.fee.amount, args.fee.denom, args.fee.gas);
  const signDoc = makeSignDoc(aminoMsgs, stdFee, args.cosmosChainId, args.memo ?? '', args.accountNumber, args.sequence);
  // Defense-in-depth: also enforce/strip on the flattened Amino SignDoc so unpacked Any
  // messages or explicit zero-value higher-version fields never leak into EIP-712 types.
  return wrapTxToTypedData(signDoc as unknown as Record<string, unknown>, args.eip155ChainId, protocolCompat);
}

/**
 * Maps a known Cosmos chain ID string (e.g. `"bitbadges-1"` -> 50024,
 * `"bitbadges-testnet-1"` -> 50025) or legacy numeric chain id (`1` / `2`)
 * to the corresponding EIP-155 numeric chain id used by the EVM module.
 *
 * Throws on unknown chain IDs — callers using a custom `chainIdOverride` or
 * local devnet must pass `eip155ChainId` explicitly.
 */
export function eip155ChainIdFromCosmosChainId(cosmosChainId: string | number): number {
  if (typeof cosmosChainId === 'string') {
    if (cosmosChainId === MAINNET_CHAIN_DETAILS.cosmosChainId) return Number(EVMChainIDMainnet);
    if (cosmosChainId === TESTNET_CHAIN_DETAILS.cosmosChainId) return Number(EVMChainIDTestnet);
    throw new Error(
      `eip712: unknown cosmos chain id "${cosmosChainId}"; pass eip155ChainId explicitly for custom chains (e.g. 90123 for local devnet)`
    );
  }
  if (cosmosChainId === MAINNET_CHAIN_DETAILS.chainId) return Number(EVMChainIDMainnet);
  if (cosmosChainId === TESTNET_CHAIN_DETAILS.chainId) return Number(EVMChainIDTestnet);
  throw new Error(
    `eip712: unknown cosmos chain numeric id ${cosmosChainId}; pass eip155ChainId explicitly for custom chains (e.g. 90123 for local devnet)`
  );
}
