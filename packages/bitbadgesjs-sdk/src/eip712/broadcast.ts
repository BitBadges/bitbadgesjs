import type { Uint64Like } from '../transactions/messages/common.js';
/**
 * Build a broadcast-ready TxRaw from an EIP-712 signature.
 *
 * Wire format is intentionally identical to a regular legacyAmino-mode
 * Cosmos tx — the chain's `cosmos/evm` ante handler detects the
 * EIP-712 case via the dual-path verifier inside
 * `ethsecp256k1.PubKey.VerifySignature`, so no `ExtensionOptionsWeb3Tx`
 * or other envelope is needed. The only differences from a standard
 * Cosmos broadcast are:
 *
 *   1. `SignerInfo.publicKey` is wrapped as
 *      `cosmos.evm.crypto.v1.ethsecp256k1.PubKey` rather than the
 *      standard `cosmos.crypto.secp256k1.PubKey` — this is what
 *      routes verification through the EIP-712-aware code path.
 *   2. The signature is the 64-byte `r || s` form (EVM wallets emit
 *      65 bytes; the `v` recovery byte is stripped).
 */

import { generatePostBodyBroadcast } from '@/node-rest-api/broadcast.js';
import { TxRaw } from '@/proto/cosmos/tx/v1beta1/tx_pb.js';
import { createAuthInfo, createBodyWithMultipleMessages, createFee, createSignerInfoEthsecp256k1, LEGACY_AMINO } from '@/transactions/messages/transaction.js';
import { stripRecoveryByte } from './recover.js';
import {
  applyProtocolCompatibility,
  type ChainProtocolVersion,
  type ProtoAnyResolver,
  type ProtocolCompatMode
} from '@/core/protocolVersion.js';
import { PROTO_REGISTRY_ANY_RESOLVER } from '@/transactions/amino/objectConverter.js';

export interface BuildEip712TxRawArgs {
  /** Proto messages (already wrapped via `createProtoMsg`) included in the tx. */
  messages: any[];
  /** 33-byte compressed pubkey of the EVM signer (recovered from the signature). */
  compressedPubKey: Uint8Array;
  /** Cosmos sequence at the time of signing. */
  sequence: Uint64Like;
  /** Fee parameters that match what the user signed in the EIP-712 typed-data. */
  fee: { amount: string; denom: string; gas: Uint64Like };
  memo?: string;
  /** 65-byte hex signature returned by `eth_signTypedData_v4` / `Signer.signTypedData`. */
  signatureHex: string;
  /** Target chain protocol version (e.g. `36` for mainnet v36, `37` for v37+). */
  protocolVersion?: ChainProtocolVersion;
  /** Protocol compatibility mode (`'strict' | 'strip' | 'off'`). Defaults to `'strict'` when `protocolVersion` is passed. */
  protocolCompatMode?: ProtocolCompatMode;
  /** Optional custom `google.protobuf.Any` resolver (defaults to `PROTO_REGISTRY_ANY_RESOLVER`). */
  anyResolver?: ProtoAnyResolver | null;
}

export function buildEip712TxRaw(args: BuildEip712TxRawArgs): TxRaw {
  const checkedMessages = applyProtocolCompatibility(
    args.messages,
    args.protocolVersion !== undefined || args.protocolCompatMode !== undefined
      ? {
          protocolVersion: args.protocolVersion,
          protocolCompatMode: args.protocolCompatMode,
          anyResolver: args.anyResolver !== undefined ? args.anyResolver : PROTO_REGISTRY_ANY_RESOLVER
        }
      : undefined
  );
  const body = createBodyWithMultipleMessages(checkedMessages, args.memo ?? '');
  const feeMessage = createFee(args.fee.amount, args.fee.denom, args.fee.gas);
  const signerInfo = createSignerInfoEthsecp256k1(args.compressedPubKey, args.sequence, LEGACY_AMINO);
  const authInfo = createAuthInfo(signerInfo, feeMessage);

  const signature = stripRecoveryByte(args.signatureHex);
  return new TxRaw({
    bodyBytes: body.toBinary() as Uint8Array<ArrayBuffer>,
    authInfoBytes: authInfo.toBinary() as Uint8Array<ArrayBuffer>,
    signatures: [signature as Uint8Array<ArrayBuffer>]
  });
}

/**
 * Convenience wrapper around `buildEip712TxRaw` that returns the
 * `application/json` POST body Cosmos LCD `/cosmos/tx/v1beta1/txs`
 * (and our own `/api/v0/broadcast` proxy) accepts.
 */
export function buildEip712TxBroadcastBody(args: BuildEip712TxRawArgs): string {
  const txRaw = buildEip712TxRaw(args);
  return generatePostBodyBroadcast({ message: txRaw, path: TxRaw.typeName });
}
