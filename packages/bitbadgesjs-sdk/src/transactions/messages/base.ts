import { convertToBitBadgesAddress, getChainForAddress } from '@/address-converter/converter.js';
import type { NativeAddress } from '@/api-indexer/docs-types/interfaces.js';
import { MAINNET_CHAIN_DETAILS, TESTNET_CHAIN_DETAILS } from '@/common/constants.js';
import { SupportedChain } from '@/common/types.js';
import { generatePostBodyBroadcast } from '@/node-rest-api/broadcast.js';
import { type AuthInfo, type TxBody } from '@/proto/cosmos/tx/v1beta1/tx_pb.js';
import type { AnyMessage, Message } from '@bufbuild/protobuf';
import type { Chain, Fee, Sender, SignHashAlgorithm, Uint64Like } from './common.js';
import { toUint64 } from './common.js';
import { createTransactionWithMultipleMessages, normalizeSignerPubKeyType } from './transaction.js';
import { createTxRaw } from './txRaw.js';
import type { MessageGenerated } from './utils.js';
import { normalizeMessagesIfNecessary, createProtoMsg } from './utils.js';
import { convertMessageToPrecompileCall, convertMessagesToExecuteMultiple, areAllTokenizationMessages, type SupportedSdkMessage, detectMessageType, evmToCosmosAddress } from '../precompile/index.js';
import { buildEIP712TypedData, eip155ChainIdFromCosmosChainId } from '@/eip712/build.js';
import type { EIP712TypedData } from '@/eip712/types.js';
import {
  ProtocolVersionError,
  applyProtocolCompatibility,
  type ChainProtocolVersion,
  type ProtocolCompatMode,
  type ProtocolCompatOptions
} from '@/core/protocolVersion.js';
import { PROTO_REGISTRY_ANY_RESOLVER } from '../amino/objectConverter.js';

interface LegacyTxContext {
  chain: Chain;
  sender: Sender;
  fee: Fee;
  memo: string;
}

/**
 * LegacyTxContext is the transaction context for the transaction payload.
 *
 * @category Transactions
 */
export interface TxContext {
  /** Use the BitBadges testnet? Usee mainnet by default. */
  testnet?: boolean;
  /** Override the chain ID to a custom value. Uses BitBadges mainnet by default. */
  chainIdOverride?: string;

  /**
   * Details about the sender of this transaction. Address must be a BitBadges address (bb-prefixed).
   *
   * Required if you want to generate Cosmos payloads (signDirect, legacyAmino).
   * If only evmAddress is provided, Cosmos payloads will not be generated.
   *
   * Public key is required for Cosmos signatures.
   */
  sender?: {
    address: NativeAddress;
    /**
     * Sequence (nonce). Post-v34 unordered-tx nonces can be nanosecond
     * timestamps above 2^53 — pass the chain's string value (or a bigint)
     * unchanged; never convert it with Number().
     */
    sequence: Uint64Like;
    /**
     * Account number. Post-v34 accounts get hash-derived numbers above 2^53
     * — pass the chain's string value (or a bigint) unchanged; never convert
     * it with Number(). Unsafe `number` inputs are rejected loudly.
     */
    accountNumber: Uint64Like;
    publicKey: string;
    /**
     * Pubkey type declared in AuthInfo, which selects the signBytes digest.
     * `secp256k1` (default) → sha256. `ethsecp256k1` / `eth_secp256k1` → keccak256.
     * Full type URLs (`/cosmos.crypto.secp256k1.PubKey`,
     * `/cosmos.evm.crypto.v1.ethsecp256k1.PubKey`) are accepted too.
     */
    pubKeyType?: string;
  };

  fee: Fee;
  memo?: string;
  /**
   * Optional EVM address for precompile conversion. If provided, payload will include evmTx field.
   *
   * Behavior:
   * - If only evmAddress is provided: Only evmTx will be generated (no Cosmos payloads)
   * - If only sender is provided: Only Cosmos payloads will be generated (no evmTx)
   * - If both are provided: Both Cosmos payloads and evmTx will be generated
   */
  evmAddress?: string;
  /**
   * Override the EIP-155 numeric chain id used when building the EIP-712
   * typed-data payload. Default: derived from `testnet` (50024 mainnet,
   * 50025 testnet). Required for custom chains (e.g. 90123 for local
   * devnet) since they don't match the default mapping.
   */
  eip155ChainIdOverride?: number;
  /**
   * Target chain protocol version (e.g. `36` for mainnet v36, `37` for v37+).
   * When explicitly provided, messages are validated (or stripped if
   * `protocolCompatMode: 'strip'`) BEFORE Protobuf, Amino, EIP-712, and EVM
   * precompile encoding.
   */
  protocolVersion?: ChainProtocolVersion;
  /**
   * Compatibility mode for fields requiring a higher chain protocol version:
   * - `'strict'`: throw `ProtocolVersionError` before encoding (default when `protocolVersion` is set)
   * - `'strip'`: return a clean clone with unsupported fields stripped before encoding
   * - `'off'`: bypass protocol compatibility checks (default when neither option is set)
   */
  protocolCompatMode?: ProtocolCompatMode;
}

/**
 * wrapTypeToArray wraps a generic type or array of said type and returns the object wrapped
 * in an array. This enables our interfaces to indiscriminantly take either pure objects or
 * arrays to easily support wrapping muliple messages.
 */
const wrapTypeToArray = <T>(obj: T | T[]) => {
  return Array.isArray(obj) ? obj : [obj];
};

const createCosmosPayload = (context: LegacyTxContext, cosmosPayload: any | any[]) => {
  const { fee, sender, chain, memo } = context;

  const messages = wrapTypeToArray(cosmosPayload);

  return createTransactionWithMultipleMessages(
    messages,
    memo,
    fee.amount,
    fee.denom,
    toUint64(fee.gas, 'fee.gas'),
    sender.pubkey,
    sender.sequence,
    sender.accountNumber,
    chain.cosmosChainId,
    sender.pubKeyType ?? 'secp256k1'
  );
};

/**
 * A transaction payload is the payload for a given transaction context and messages.
 * For Cosmos, the payload can be signed in Amino or Sign Direct format, so the payload.signDirect and
 * payload.legacyAmino are the payloads to sign.
 *
 * If evmAddress is provided in TxContext, the payload will also include evmTx field with EVM transaction details.
 *
 * @category Transactions
 */
export interface TransactionPayload {
  /** Cosmos Sign Direct payload. Present when sender is provided in TxContext. */
  signDirect: {
    body: TxBody;
    authInfo: AuthInfo;
    /**
     * Base64 digest of the protobuf SignDoc. Already hashed — sign these
     * 32 bytes directly. `hashAlgorithm` names the hash, and it matches the
     * pubkey type in `authInfo` (sha256 for cosmos secp256k1, keccak256 for ethsecp256k1).
     */
    signBytes: string;
    hashAlgorithm: SignHashAlgorithm;
    /** Raw protobuf SignDoc bytes that were hashed into `signBytes`. */
    signDocBytes: Uint8Array;
  };
  /** Cosmos Legacy Amino payload. Present when sender is provided in TxContext. */
  legacyAmino: {
    body: TxBody;
    authInfo: AuthInfo;
    /**
     * Base64 digest of the amino JSON sign doc. Same hash rule as
     * `signDirect.signBytes`.
     */
    signBytes: string;
    hashAlgorithm: SignHashAlgorithm;
    /** Raw amino JSON bytes that were hashed into `signBytes`. */
    signDocBytes: Uint8Array;
  };
  /** Optional EVM transaction details. Present when evmAddress is provided in TxContext and messages are supported. */
  evmTx?: {
    /** Precompile contract address (0x1001 for tokenization, 0x1002 for gamm, 0x1003 for sendmanager) */
    to: string;
    /** Encoded function call data (ready to send in a transaction) */
    data: string;
    /** Transaction value (always "0" for precompiles) */
    value: string;
    /** Function name (for debugging/logging) */
    functionName: string;
  };
  /**
   * EIP-712 typed-data payload (`{ domain, types, primaryType, message }`)
   * for the same Cosmos messages, ready to sign with `eth_signTypedData_v4`
   * (MetaMask / Privy / Coinbase Smart Wallet) or our own `hashTypedData`.
   * Present when sender is provided. Compatible with the Cosmos EVM ante
   * handler's EIP-712 verification path.
   */
  eip712?: EIP712TypedData;
}

const wrapExternalTxContext = (context: TxContext): LegacyTxContext | null => {
  // If no sender is provided, we can't create Cosmos payloads
  if (!context.sender) {
    return null;
  }

  // Determine chain from sender address or evmAddress
  let addressForChainDetection = context.sender.address;
  if (!addressForChainDetection && context.evmAddress) {
    // Convert EVM address to Cosmos address for chain detection
    try {
      addressForChainDetection = evmToCosmosAddress(context.evmAddress, 'bb');
    } catch {
      // If conversion fails, default to COSMOS
      addressForChainDetection = '';
    }
  }

  const chain = addressForChainDetection ? getChainForAddress(addressForChainDetection) : SupportedChain.COSMOS;
  let cosmosChainId = context.testnet ? TESTNET_CHAIN_DETAILS.cosmosChainId : MAINNET_CHAIN_DETAILS.cosmosChainId;
  let chainId = context.testnet ? TESTNET_CHAIN_DETAILS.chainId : MAINNET_CHAIN_DETAILS.chainId;
  if (context.chainIdOverride) {
    cosmosChainId = context.chainIdOverride;
    if (context.chainIdOverride === MAINNET_CHAIN_DETAILS.cosmosChainId) {
      chainId = MAINNET_CHAIN_DETAILS.chainId;
    } else if (context.chainIdOverride === TESTNET_CHAIN_DETAILS.cosmosChainId) {
      chainId = TESTNET_CHAIN_DETAILS.chainId;
    } else {
      chainId = Number.NaN;
    }
  }

  // Normalize once at this boundary. toUint64 rejects unsafe/non-integer
  // inputs loudly (BB-34: post-v34 hash-derived account numbers exceed 2^53,
  // so a Number()-ified value has already lost precision).
  const accountNumber = toUint64(context.sender.accountNumber, 'accountNumber');
  const sequence = toUint64(context.sender.sequence, 'sequence');

  const txContext: LegacyTxContext = {
    chain: { chain, cosmosChainId, chainId },
    sender: {
      accountAddress: convertToBitBadgesAddress(context.sender.address),
      pubkey: context.sender.publicKey || '',
      sequence,
      accountNumber,
      pubKeyType: normalizeSignerPubKeyType(context.sender.pubKeyType)
    },
    fee: context.fee,
    memo: context.memo || ''
  };

  if (txContext.sender.accountAddress === '' || !txContext.sender.accountAddress.startsWith('bb')) {
    throw new Error('Account address must be a validly formatted BitBadges address');
  }

  // Account number 0 is valid: it is the first account on a chain (BB-337).
  // toUint64 already rejects negatives. Do not treat 0 as "unregistered".

  return txContext;
};

/**
 * createTransactionPayload creates a transaction payload for a given transaction context and messages.
 *
 * It returns the payload in the following format: { signDirect?, legacyAmino?, evmTx? }
 *
 * Behavior:
 * - If only sender is provided: Only Cosmos payloads (signDirect, legacyAmino) will be generated
 * - If only evmAddress is provided: Only evmTx will be generated (no Cosmos payloads)
 * - If both are provided: Both Cosmos payloads and evmTx will be generated
 *
 * signDirect and legacyAmino are the payloads for signing with the respective signing methods from the Cosmos SDK.
 * evmTx is included if evmAddress is provided in context and messages are supported for precompile conversion.
 *
 * Messages can be either:
 * - SDK messages (with toProto() method) - will be used for both Cosmos and EVM conversion
 * - Proto messages (with getType() method) - will be used for Cosmos, EVM conversion will be attempted if possible
 *
 * @param context - Transaction context. Must include either sender (for Cosmos) or evmAddress (for EVM), or both
 * @param messages - Messages to include in the transaction. Can be proto messages (with getType()) or SDK messages (with toProto())
 * @throws {Error} If neither sender nor evmAddress is provided
 *
 * @category Transactions
 */
export const createTransactionPayload = (
  context: TxContext,
  messages: Message | Message[]
): TransactionPayload => {
  // Validate that at least one of sender or evmAddress is provided
  if (!context.sender && !context.evmAddress) {
    throw new Error('Either sender or evmAddress must be provided in TxContext');
  }

  const txContext: LegacyTxContext | null = wrapExternalTxContext(context);
  const protocolCompat: ProtocolCompatOptions | undefined =
    context.protocolVersion !== undefined || context.protocolCompatMode !== undefined
      ? {
          protocolVersion: context.protocolVersion,
          protocolCompatMode: context.protocolCompatMode,
          anyResolver: PROTO_REGISTRY_ANY_RESOLVER
        }
      : undefined;

  return createTransactionPayloadFromTxContext(
    txContext,
    messages,
    context.evmAddress,
    context.eip155ChainIdOverride,
    context.testnet,
    protocolCompat
  );
};

const createTransactionPayloadFromTxContext = (
  txContext: LegacyTxContext | null,
  messages: Message | Message[],
  evmAddress?: string,
  eip155ChainIdOverride?: number,
  testnet?: boolean,
  protocolCompat?: ProtocolCompatOptions
): TransactionPayload => {
  messages = applyProtocolCompatibility(wrapTypeToArray(messages), protocolCompat);

  // Generate Cosmos payloads only if sender is provided
  let cosmosPayload: { signDirect?: TransactionPayload['signDirect']; legacyAmino?: TransactionPayload['legacyAmino'] } = {};
  let eip712Payload: EIP712TypedData | undefined;

  if (txContext) {
    // Convert messages to proto format for Cosmos payloads
    // If messages are SDK messages (with toProto()), convert them first
    let protoMessages: Message[] = [];
    for (const msg of messages) {
      // Check if it's an SDK message with toProto() method
      if (msg && typeof (msg as any).toProto === 'function') {
        protoMessages.push((msg as any).toProto());
      } else {
        // Already a proto message
        protoMessages.push(msg);
      }
    }

    let generatedMsgs: MessageGenerated[] = [];
    for (const cosmosMsg of protoMessages) {
      generatedMsgs.push(createProtoMsg(cosmosMsg));
    }
    generatedMsgs = normalizeMessagesIfNecessary(generatedMsgs);

    const payload = createCosmosPayload(txContext, generatedMsgs);
    cosmosPayload = {
      signDirect: payload.signDirect,
      legacyAmino: payload.legacyAmino
    };

    // EIP-712 typed-data — built from the same Amino msg set so any wallet
    // capable of `eth_signTypedData_v4` can sign Cosmos txs without going
    // through the precompile. Failures here are non-fatal: a Msg type
    // missing an Amino converter (e.g. poolmanager today) just leaves
    // `eip712` undefined; signDirect / legacyAmino still work.
    try {
      const eip155 =
        eip155ChainIdOverride ??
        eip155ChainIdFromCosmosChainId(txContext.chain.cosmosChainId);
      eip712Payload = buildEIP712TypedData({
        messages: generatedMsgs,
        cosmosChainId: txContext.chain.cosmosChainId,
        eip155ChainId: eip155,
        fee: { amount: txContext.fee.amount, denom: txContext.fee.denom, gas: toUint64(txContext.fee.gas, 'fee.gas') },
        memo: txContext.memo,
        sequence: txContext.sender.sequence,
        accountNumber: txContext.sender.accountNumber,
        protocolVersion: protocolCompat?.protocolVersion,
        protocolCompatMode: protocolCompat?.protocolCompatMode
      });
    } catch (err) {
      if (err instanceof ProtocolVersionError) {
        throw err;
      }
      // Surface in dev — silent failure here would leak into hard-to-debug
      // signing failures downstream — but don't block payload creation.
      // testnet flag isn't directly available here; reuse the param if set.
      if (testnet) {
        // eslint-disable-next-line no-console
        console.warn('eip712 payload not built:', (err as Error).message);
      }
    }
  }

  // Generate EVM transaction only if evmAddress is provided
  let evmTx: TransactionPayload['evmTx'] | undefined;
  if (evmAddress) {
    try {
      // Use the messages directly for EVM conversion
      // Both SDK and proto messages are now supported
      const messagesArray = wrapTypeToArray(messages);

      // Check if all messages are supported for precompile conversion
      let allSupported = true;
      for (const msg of messagesArray) {
        try {
          // detectMessageType now works with both SDK and proto messages
          detectMessageType(msg);
        } catch {
          // If detection fails, message is not supported for EVM conversion
          allSupported = false;
          break;
        }
      }

      if (allSupported && messagesArray.length > 0) {
        // Handle multiple messages - use executeMultiple if all are tokenization messages
        if (messagesArray.length > 1 && areAllTokenizationMessages(messagesArray)) {
          const result = convertMessagesToExecuteMultiple(messagesArray, evmAddress);
          evmTx = {
            to: result.precompileAddress,
            data: result.data,
            value: '0',
            functionName: result.functionName
          };
        } else if (messagesArray.length === 1) {
          // Single message - use standard conversion
          const result = convertMessageToPrecompileCall(messagesArray[0], evmAddress);
          evmTx = {
            to: result.precompileAddress,
            data: result.data,
            value: '0',
            functionName: result.functionName
          };
        }
      }
    } catch (error) {
      // Log warning but don't fail payload creation (allows Cosmos fallback)
      console.warn('Failed to convert messages to EVM precompile calls:', error);
      // evmTx remains undefined, payload will work for Cosmos-only
    }
  }

  // Return payload with only the fields that were generated
  if (!txContext) {
    // If only EVM, we still need to return the structure but Cosmos fields won't be used
    if (!evmTx) {
      throw new Error('No payload could be generated. Provide either sender (for Cosmos) or evmAddress (for EVM).');
    }
    // Return minimal structure - caller should only use evmTx
    // We need to create dummy Cosmos payloads to satisfy the interface
    // In practice, these won't be used when only evmTx is present
    return {
      signDirect: {
        body: {} as TxBody,
        authInfo: {} as AuthInfo,
        signBytes: '',
        hashAlgorithm: 'sha256',
        signDocBytes: new Uint8Array()
      },
      legacyAmino: {
        body: {} as TxBody,
        authInfo: {} as AuthInfo,
        signBytes: '',
        hashAlgorithm: 'sha256',
        signDocBytes: new Uint8Array()
      },
      evmTx
    };
  }

  return {
    ...cosmosPayload,
    ...(evmTx && { evmTx }),
    ...(eip712Payload && { eip712: eip712Payload })
  } as TransactionPayload;
};


/**
 * Given the transaction context, payload, and signature, create the raw transaction to be sent to the blockchain.
 * Signatures, context, and payload must be provided and well-formed.
 *
 * This can be sent to a `BitBadgesAPI` instance (`api.broadcastTx`, `api.simulateTx`), or a node's REST API endpoint
 * using the  `/cosmos/tx/v1beta1/txs` endpoint.
 *
 * See the BitBadges API documentation for more details:
 * https://docs.bitbadges.io/sdk/transactions
 *
 * @category Transactions
 */
export function createTxBroadcastBody(txContext: TxContext, messages: Message | Message[], signature: string) {
  if (!txContext.sender) {
    throw new Error('sender is required for createTxBroadcastBody (Cosmos transaction broadcasting)');
  }

  const context = wrapExternalTxContext(txContext);
  if (!context) {
    throw new Error('Failed to create transaction context. sender is required for Cosmos transactions.');
  }

  const chain = context.chain.chain;

  const isCosmosSignature = chain === SupportedChain.COSMOS;
  if (isCosmosSignature && !context.sender.pubkey) {
    throw new Error('Public key must be provided for Cosmos signatures');
  }

  return createTxBroadcastBodyCosmos(createTransactionPayload(txContext, messages), [Uint8Array.from(Buffer.from(signature, 'hex'))]);
}

function createTxRawCosmos(payload: TransactionPayload, signatures: Uint8Array[]) {
  const simulatedTx = createTxRaw(payload.signDirect.body.toBinary(), payload.signDirect.authInfo.toBinary(), [...signatures]);

  return simulatedTx;
}

function createTxBroadcastBodyCosmos(payload: TransactionPayload, signatures: Uint8Array[]) {
  return generatePostBodyBroadcast(createTxRawCosmos(payload, signatures));
}
