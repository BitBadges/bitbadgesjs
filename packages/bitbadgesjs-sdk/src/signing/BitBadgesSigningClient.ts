import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import { attachScopedApiKey } from '@/common/axiosApiKey.js';
import { buildEIP712TypedData, buildEip712TxBroadcastBody, recoverEvmPublicKey } from '@/eip712/index.js';
import { generateEndpointAccount, type AccountResponse } from '@/node-rest-api/account.js';
import { generatePostBodyBroadcast } from '@/node-rest-api/broadcast.js';
import { createTransactionPayload, createTxBroadcastBody, type TxContext } from '@/transactions/messages/base.js';
import { toUint64, type Fee } from '@/transactions/messages/common.js';
import { createTxRaw } from '@/transactions/messages/txRaw.js';
import { createProtoMsg } from '@/transactions/messages/utils.js';
import type { Message } from '@bufbuild/protobuf';
import axios, { type AxiosInstance } from 'axios';
import type { WalletAdapter } from './adapters/WalletAdapter.js';
import {
  NETWORK_CONFIGS,
  assertNetworkAvailable,
  type AccountInfo,
  type BroadcastResult,
  type NetworkConfig,
  type NetworkMode,
  type SignAndBroadcastOptions,
  type SigningClientOptions,
  type SimulateAndReviewResult,
  type SimulateResult,
  type TransactionMessage
} from './types.js';
import { parseSimulationEvents, calculateNetChanges, type SimulationEvent, type TxMessageInfo } from '@/core/simulation.js';
import { ProtocolVersionError, type ChainProtocolVersion, type ProtocolCompatMode } from '@/core/protocolVersion.js';

/** Default gas limit for Cosmos transactions */
const DEFAULT_GAS_LIMIT = 400000;
/** Default gas limit for EVM precompile transactions */
const DEFAULT_EVM_PRECOMPILE_GAS_LIMIT = 2000000;
/** Default gas multiplier for simulated transactions */
const DEFAULT_GAS_MULTIPLIER = 1.3;
/** Default maximum sequence retry attempts */
const DEFAULT_MAX_SEQUENCE_RETRIES = 3;
/** Default fee denomination */
const DEFAULT_FEE_DENOM = 'ubadge';
/** Default gas price in ubadge */
const DEFAULT_GAS_PRICE = 10;
const MAX_GAS_LIMIT = 100_000_000;

function validateGasLimit(gasLimit: number): number {
  if (!Number.isSafeInteger(gasLimit) || gasLimit <= 0 || gasLimit > MAX_GAS_LIMIT) {
    throw new Error(`Gas must be a positive integer no greater than ${MAX_GAS_LIMIT}`);
  }
  return gasLimit;
}

function validateGasMultiplier(multiplier: number): number {
  if (!Number.isFinite(multiplier) || multiplier < 1) {
    throw new Error('Gas multiplier must be finite and at least 1');
  }
  return multiplier;
}

function bufferedGasLimit(gasUsed: number, multiplier: number): number {
  return validateGasLimit(Math.ceil(validateGasLimit(gasUsed) * validateGasMultiplier(multiplier)));
}

/**
 * BitBadgesSigningClient provides a wallet-agnostic interface for signing and broadcasting
 * transactions on the BitBadges blockchain.
 *
 * It supports both Cosmos wallets (Keplr, Leap, etc.) and EVM wallets (MetaMask via ethers.js)
 * through the adapter pattern.
 *
 * @example
 * ```typescript
 * import { BitBadgesSigningClient, GenericCosmosAdapter, GenericEvmAdapter, MsgTransferTokens } from 'bitbadges';
 *
 * const adapter = await GenericCosmosAdapter.fromKeplr('bitbadges-1');
 * // For an EVM wallet, replace the adapter above with:
 * // const adapter = await GenericEvmAdapter.fromBrowserWallet({ expectedChainId: 50024 });
 * const client = new BitBadgesSigningClient({ adapter });
 * const msg = new MsgTransferTokens({
 *   creator: client.address,
 *   collectionId: '1',
 *   transfers: [{
 *     from: client.address,
 *     toAddresses: ['bb1py4mfpg6uf59qkyzg0nmau322c5873eeysp5ue'],
 *     balances: [{ amount: '1', tokenIds: [{ start: '1', end: '1' }], ownershipTimes: [{ start: '1', end: '18446744073709551615' }] }]
 *   }]
 * });
 * const result = await client.signAndBroadcast([msg]);
 * console.log(result.success ? result.txHash : result.error);
 * ```
 *
 * @category Signing
 */
export class BitBadgesSigningClient {
  private readonly adapter: WalletAdapter;
  private readonly networkConfig: NetworkConfig;
  private readonly sequenceRetryEnabled: boolean;
  private readonly maxSequenceRetries: number;
  private readonly gasMultiplier: number;
  private readonly defaultGasLimit: number;
  private readonly evmPrecompileGasLimit: number;
  private readonly apiKey?: string;
  private readonly protocolVersion?: ChainProtocolVersion;
  private readonly protocolCompatMode?: ProtocolCompatMode;
  private readonly axiosInstance: AxiosInstance;

  // Cached account info
  private cachedAccountInfo: AccountInfo | null = null;

  /**
   * Create a new BitBadgesSigningClient.
   *
   * @param options - Configuration options for the client
   * @throws Error if EVM adapter is used and MetaMask is on wrong network
   */
  constructor(options: SigningClientOptions) {
    this.adapter = options.adapter;

    // Resolve network configuration from preset or custom values
    const network: NetworkMode = options.network || 'mainnet';
    // Fail fast if the selected network preset is marked disabled.
    // Override via BITBADGES_TESTNET_OFFLINE=false for local dev.
    assertNetworkAvailable(network);
    const baseConfig = NETWORK_CONFIGS[network];

    this.networkConfig = {
      apiUrl: options.apiUrl || baseConfig.apiUrl,
      nodeUrl: options.nodeUrl || baseConfig.nodeUrl,
      cosmosChainId: options.cosmosChainId || baseConfig.cosmosChainId,
      evmChainId: options.evmChainId ?? baseConfig.evmChainId,
      evmRpcUrl: options.evmRpcUrl || baseConfig.evmRpcUrl
    };

    this.sequenceRetryEnabled = options.sequenceRetryEnabled !== false; // Default: true
    this.maxSequenceRetries = options.maxSequenceRetries || DEFAULT_MAX_SEQUENCE_RETRIES;
    this.gasMultiplier = validateGasMultiplier(options.gasMultiplier ?? DEFAULT_GAS_MULTIPLIER);
    this.defaultGasLimit = validateGasLimit(options.defaultGasLimit ?? DEFAULT_GAS_LIMIT);
    this.evmPrecompileGasLimit = validateGasLimit(options.evmPrecompileGasLimit ?? DEFAULT_EVM_PRECOMPILE_GAS_LIMIT);

    this.apiKey = options.apiKey || (typeof process !== 'undefined' ? process.env?.BITBADGES_API_KEY : undefined);
    this.protocolVersion = options.protocolVersion;
    this.protocolCompatMode = options.protocolCompatMode;

    // The default header still carries the key. A request interceptor keeps it
    // only when the resolved host matches apiUrl, and drops it for LCD, RPC,
    // and custom node hosts. Error responses are redacted before they propagate.
    this.axiosInstance = axios.create({
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey && { 'x-api-key': this.apiKey })
      }
    });
    attachScopedApiKey(this.axiosInstance, { apiKey: this.apiKey, apiBaseUrl: this.networkConfig.apiUrl });
  }

  /**
   * If simulate/broadcast returned HTTP 401 and no API key was configured, throw a
   * clearer error. Other errors are left unchanged so existing shapes stay intact.
   */
  private throwIfUnauthorizedWithoutApiKey(error: any): void {
    if (error?.response?.status === 401 && !this.apiKey) {
      throw new Error(
        'Unauthorized request. Pass `apiKey` to BitBadgesSigningClient or set BITBADGES_API_KEY. POST /api/v0/simulate and /api/v0/broadcast require an API key.'
      );
    }
  }

  /**
   * Get the network configuration.
   */
  get config(): NetworkConfig {
    return this.networkConfig;
  }

  /**
   * Get the BitBadges address (bb-prefixed) for this client.
   */
  get address(): string {
    const addr = this.adapter.address;
    // Convert 0x address to bb address if needed
    if (addr.startsWith('0x')) {
      return convertToBitBadgesAddress(addr);
    }
    return addr;
  }

  /**
   * Get the chain type from the adapter.
   */
  get chainType(): 'cosmos' | 'evm' {
    return this.adapter.chainType;
  }

  /**
   * Get the Cosmos chain ID being used.
   */
  private get chainId(): string {
    return this.networkConfig.cosmosChainId;
  }

  /**
   * Get the EVM chain ID being used.
   */
  get evmChainId(): number {
    return this.networkConfig.evmChainId;
  }

  /**
   * Get the node URL (LCD endpoint).
   */
  private get nodeUrl(): string {
    return this.networkConfig.nodeUrl;
  }

  /**
   * Get the API URL (BitBadges indexer).
   */
  private get apiUrl(): string {
    return this.networkConfig.apiUrl;
  }

  /**
   * Get account information from the blockchain.
   * Results are cached to minimize RPC calls.
   *
   * @param forceRefresh - Force a refresh from the chain instead of using cache
   * @returns Account information including accountNumber, sequence, and publicKey
   */
  async getAccountInfo(forceRefresh = false): Promise<AccountInfo> {
    if (this.cachedAccountInfo && !forceRefresh) {
      return this.cachedAccountInfo;
    }

    const bbAddress = this.address;

    // Fetch from node
    const endpoint = generateEndpointAccount(bbAddress);
    let response;
    try {
      response = await this.axiosInstance.get<AccountResponse>(`${this.nodeUrl}${endpoint}`);
    } catch (error: any) {
      // The Cosmos SDK LCD answers an address that has never received funds with
      // HTTP 404 ({ code: 5, message: "account ... not found" }). Surface that
      // instead of a bare "Request failed with status code 404" (BB-426).
      if (error?.response?.status === 404) {
        const lcdMessage = typeof error.response.data?.message === 'string' ? error.response.data.message : '';
        const notFound = new Error(
          `Account ${bbAddress} does not exist on chain yet (${this.nodeUrl} returned 404${lcdMessage ? `: ${lcdMessage}` : ''}). ` +
            'An address is created on chain when it first receives funds; send it BADGE for fees before simulating or broadcasting.'
        );
        (notFound as any).cause = error;
        (notFound as any).status = 404;
        throw notFound;
      }
      throw error;
    }

    // Handle various account response structures (BaseAccount, EthAccount, VestingAccount, etc.)
    const account = response.data?.account;
    const baseAccount = account?.base_vesting_account?.base_account || account?.base_account || account;

    // Handle case where account doesn't exist yet (new account)
    if (!baseAccount) {
      // For new accounts, we need the public key from the adapter
      let publicKey = '';
      try {
        publicKey = await this.adapter.getPublicKey();
      } catch {
        // Public key not available yet - that's ok for new accounts
      }

      this.cachedAccountInfo = {
        address: bbAddress,
        accountNumber: 0,
        sequence: 0,
        publicKey
      };
      return this.cachedAccountInfo;
    }

    if (
      baseAccount.account_number === undefined ||
      baseAccount.account_number === null ||
      baseAccount.account_number === '' ||
      baseAccount.sequence === undefined ||
      baseAccount.sequence === null ||
      baseAccount.sequence === ''
    ) {
      const accountType = account?.['@type'] ? ` (${account['@type']})` : '';
      throw new Error(`Account response for ${bbAddress}${accountType} is missing account_number or sequence`);
    }

    // Get public key from adapter or chain response
    let publicKey = baseAccount.pub_key?.key || '';
    if (!publicKey) {
      try {
        publicKey = await this.adapter.getPublicKey();
      } catch {
        // Public key not available yet
      }
    }

    // The LCD serves account_number/sequence as JSON strings. Post-v34 both
    // can exceed 2^53 (hash-derived account numbers; nanosecond unordered-tx
    // nonces), so parse them as bigints — parseInt/Number silently corrupts
    // them and every resulting signature would be invalid (BB-34).
    this.cachedAccountInfo = {
      address: bbAddress,
      accountNumber: toUint64(baseAccount.account_number, 'account_number'),
      sequence: toUint64(baseAccount.sequence, 'sequence'),
      publicKey
    };

    return this.cachedAccountInfo;
  }

  /**
   * Clear the cached account info. Call this after transactions to force a refresh.
   */
  clearCache(): void {
    this.cachedAccountInfo = null;
  }

  /**
   * Calculate a fee based on gas limit.
   */
  private calculateFee(gasLimit: number): Fee {
    const amount = BigInt(validateGasLimit(gasLimit)) * BigInt(DEFAULT_GAS_PRICE);
    return {
      amount: amount.toString(),
      denom: DEFAULT_FEE_DENOM,
      gas: gasLimit.toString()
    };
  }

  /**
   * Simulate a transaction to estimate gas usage.
   *
   * @param messages - Messages to include in the transaction
   * @param options - Optional memo
   * @returns Simulation result with gas estimates
   */
  async simulate(
    messages: TransactionMessage[],
    options?: {
      memo?: string;
      gasMultiplier?: number;
      protocolVersion?: ChainProtocolVersion;
      protocolCompatMode?: ProtocolCompatMode;
    }
  ): Promise<SimulateResult> {
    // EVM path: use eth_estimateGas via the adapter's provider
    if (this.adapter.chainType === 'evm') {
      return this.simulateEvm(messages, options);
    }

    // Cosmos path: use the standard simulate endpoint
    return this.simulateCosmos(messages, options);
  }

  /**
   * Simulate via Cosmos SDK endpoint.
   */
  private async simulateCosmos(
    messages: TransactionMessage[],
    options?: {
      memo?: string;
      gasMultiplier?: number;
      protocolVersion?: ChainProtocolVersion;
      protocolCompatMode?: ProtocolCompatMode;
    },
    eip712 = false
  ): Promise<SimulateResult> {
    const accountInfo = await this.getAccountInfo();

    if (!eip712 && !accountInfo.publicKey) {
      throw new Error('Public key is required for simulation. Sign a transaction first to register the public key on chain.');
    }

    // Convert messages to proto format
    const protoMessages = this.normalizeMessages(messages);

    // Create a dummy signature for simulation
    const dummySignature = '0'.repeat(128);
    const protocolVersion = options?.protocolVersion ?? this.protocolVersion;
    const protocolCompatMode = options?.protocolCompatMode ?? this.protocolCompatMode;

    const txContext: TxContext = {
      chainIdOverride: this.chainId,
      sender: {
        address: this.address as any,
        sequence: accountInfo.sequence,
        accountNumber: accountInfo.accountNumber,
        publicKey: accountInfo.publicKey
      },
      // Simulation skips the fee floor; a guessed fee can falsely reject balance sweeps.
      fee: { ...this.calculateFee(this.defaultGasLimit), amount: '0' },
      memo: options?.memo || '',
      protocolVersion,
      protocolCompatMode
    };

    const broadcastBody = eip712
      ? buildEip712TxBroadcastBody({
          messages: protoMessages.map((m) => createProtoMsg(m)),
          compressedPubKey: accountInfo.publicKey
            ? Buffer.from(accountInfo.publicKey, 'base64')
            : Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex'),
          sequence: accountInfo.sequence,
          fee: { ...txContext.fee!, gas: Number(txContext.fee!.gas) },
          memo: options?.memo,
          signatureHex: '0x' + '00'.repeat(65),
          protocolVersion,
          protocolCompatMode
        })
      : createTxBroadcastBody(txContext, protoMessages, dummySignature);

    // Send to simulate endpoint
    let response;
    try {
      response = await this.axiosInstance.post(`${this.apiUrl}/api/v0/simulate`, JSON.parse(broadcastBody));
    } catch (error: any) {
      this.throwIfUnauthorizedWithoutApiKey(error);
      throw error;
    }

    const rawGasUsed = response.data.gas_info?.gas_used;
    if (typeof rawGasUsed !== 'string' || !/^\d+$/.test(rawGasUsed)) {
      throw new Error('Simulation gas must be an unsigned decimal string');
    }
    const gasUsed = Number(rawGasUsed);
    const gasLimit = bufferedGasLimit(gasUsed, options?.gasMultiplier ?? this.gasMultiplier);
    const events: SimulationEvent[] = response.data.result?.events || [];

    return {
      gasUsed,
      gasLimit,
      fee: this.calculateFee(gasLimit),
      events
    };
  }

  /**
   * Simulate via EVM eth_estimateGas.
   */
  private async simulateEvm(
    messages: TransactionMessage[],
    options?: {
      memo?: string;
      gasMultiplier?: number;
      protocolVersion?: ChainProtocolVersion;
      protocolCompatMode?: ProtocolCompatMode;
    }
  ): Promise<SimulateResult> {
    if (!this.adapter.estimateEvmGas) {
      throw new Error('EVM adapter does not support gas estimation. Ensure a provider is connected.');
    }

    const protoMessages = this.normalizeMessages(messages);

    // Build the precompile call data
    const txContext: TxContext = {
      chainIdOverride: this.chainId,
      evmAddress: this.adapter.address,
      fee: this.calculateFee(this.evmPrecompileGasLimit),
      memo: options?.memo || '',
      protocolVersion: options?.protocolVersion ?? this.protocolVersion,
      protocolCompatMode: options?.protocolCompatMode ?? this.protocolCompatMode
    };

    const payload = createTransactionPayload(txContext, protoMessages);

    if (!payload.evmTx) {
      throw new Error('Messages are not supported for EVM precompile simulation');
    }

    const gasUsed = Number(
      await this.adapter.estimateEvmGas({
        to: payload.evmTx.to,
        data: payload.evmTx.data,
        value: payload.evmTx.value
      })
    );

    const gasLimit = bufferedGasLimit(gasUsed, options?.gasMultiplier ?? this.gasMultiplier);

    return {
      gasUsed,
      gasLimit,
      fee: this.calculateFee(gasLimit)
    };
  }

  /**
   * Run a Cosmos-style simulation to obtain events.
   * Used internally by simulateAndReview when the primary path is EVM
   * (since EVM estimateGas does not return events).
   */
  private async simulateCosmosForEvents(
    messages: TransactionMessage[],
    options?: {
      memo?: string;
      protocolVersion?: ChainProtocolVersion;
      protocolCompatMode?: ProtocolCompatMode;
    }
  ): Promise<SimulationEvent[]> {
    try {
      const accountInfo = await this.getAccountInfo();
      const protoMessages = this.normalizeMessages(messages);

      // Use a placeholder public key if none is available (simulation doesn't need the real key)
      let publicKey = accountInfo.publicKey;
      if (!publicKey) {
        try {
          publicKey = await this.adapter.getPublicKey();
        } catch {
          // Use placeholder for simulation — signature is not verified
          publicKey = btoa('placeholder-public-key-for-simulation');
        }
      }

      const dummySignature = '0'.repeat(128);

      const txContext: TxContext = {
        chainIdOverride: this.chainId,
        sender: {
          address: this.address as any,
          sequence: accountInfo.sequence,
          accountNumber: accountInfo.accountNumber,
          publicKey
        },
        fee: this.calculateFee(this.defaultGasLimit),
        memo: options?.memo || '',
        protocolVersion: options?.protocolVersion ?? this.protocolVersion,
        protocolCompatMode: options?.protocolCompatMode ?? this.protocolCompatMode
      };

      const broadcastBody = createTxBroadcastBody(txContext, protoMessages, dummySignature);
      const response = await this.axiosInstance.post(`${this.apiUrl}/api/v0/simulate`, JSON.parse(broadcastBody));
      return response.data.result?.events || [];
    } catch (err) {
      if (err instanceof ProtocolVersionError) {
        throw err;
      }
      // If Cosmos simulation fails for EVM path, return empty events
      return [];
    }
  }

  /**
   * Simulate a transaction and return parsed event data with net balance changes.
   *
   * This combines gas estimation with full event parsing, giving a complete
   * preview of what the transaction will do (coin transfers, badge transfers,
   * IBC transfers, fees) before signing.
   *
   * For Cosmos wallets, events come from the standard simulate endpoint.
   * For EVM wallets, a separate Cosmos-style simulation is run to obtain events
   * (since EVM estimateGas does not return Cosmos events).
   *
   * @param messages - Messages to include in the transaction
   * @param options - Optional memo and txsInfo for IBC transfer detection
   * @returns Full simulation result with parsed events and net changes
   *
   * @example
   * ```typescript
   * import type { BitBadgesSigningClient, MsgTransferTokens } from 'bitbadges';
   * declare const client: BitBadgesSigningClient; // configured with a wallet adapter
   * declare const msg: MsgTransferTokens<bigint>; // transfer to simulate
   * const review = await client.simulateAndReview([msg], {
   *   txsInfo: [{ type: 'MsgTransferTokens', msg: msg.toJson() }]
   * });
   *
   * console.log('Gas:', review.gasUsed);
   * console.log('Coin changes:', review.netChanges.coinChanges);
   * console.log('Badge changes:', review.netChanges.badgeChanges);
   * ```
   */
  async simulateAndReview(
    messages: TransactionMessage[],
    options?: {
      memo?: string;
      txsInfo?: TxMessageInfo[];
      protocolVersion?: ChainProtocolVersion;
      protocolCompatMode?: ProtocolCompatMode;
    }
  ): Promise<SimulateAndReviewResult> {
    const txsInfo = options?.txsInfo || [];
    const simOpts = {
      memo: options?.memo,
      protocolVersion: options?.protocolVersion,
      protocolCompatMode: options?.protocolCompatMode
    };

    // Get gas estimation via the standard path
    const simResult = await this.simulate(messages, simOpts);

    // Get events — for Cosmos path they come from simulate(), for EVM we need a separate Cosmos sim
    let events: SimulationEvent[];
    if (simResult.events && simResult.events.length > 0) {
      events = simResult.events;
    } else {
      // EVM path or Cosmos path that returned no events — run Cosmos simulation for events
      events = await this.simulateCosmosForEvents(messages, simOpts);
    }

    // Parse events into structured transfer data
    const parsed = parseSimulationEvents(events, txsInfo);

    // Calculate net changes per address
    const netChanges = calculateNetChanges(parsed, { amount: simResult.fee.amount, denom: simResult.fee.denom }, this.address);

    return {
      gasUsed: simResult.gasUsed,
      gasLimit: simResult.gasLimit,
      fee: simResult.fee,
      events,
      parsed,
      netChanges
    };
  }

  /**
   * Normalize messages to proto format.
   */
  private normalizeMessages(messages: TransactionMessage[]): Message[] {
    return messages.map((msg) => {
      if (msg && typeof (msg as any).toProto === 'function') {
        return (msg as any).toProto();
      }
      return msg as Message;
    });
  }

  /**
   * Sign and broadcast a transaction.
   *
   * @param messages - Messages to include in the transaction
   * @param options - Signing and broadcast options
   * @returns Broadcast result including transaction hash
   */
  async signAndBroadcast(messages: TransactionMessage[], options?: SignAndBroadcastOptions): Promise<BroadcastResult> {
    // Explicit mode override beats adapter-based dispatch.
    if (options?.mode === 'eip712') {
      return this.signAndBroadcastEip712(messages, options);
    }
    if (options?.mode === 'cosmos') {
      return this.signAndBroadcastCosmos(messages, options);
    }
    if (options?.mode === 'precompile') {
      return this.signAndBroadcastEvm(messages, options);
    }

    // Default dispatch: chainType decides.
    if (this.adapter.chainType === 'evm') {
      return this.signAndBroadcastEvm(messages, options);
    }
    return this.signAndBroadcastCosmos(messages, options);
  }

  /**
   * Sign and broadcast using Cosmos signing.
   */
  private async resolveCosmosFee(messages: TransactionMessage[], options?: SignAndBroadcastOptions, eip712 = false): Promise<Fee> {
    validateGasMultiplier(options?.gasMultiplier ?? this.gasMultiplier);
    if (options?.fee) {
      const fee = options.fee;
      if (
        typeof fee.gas !== 'string' ||
        typeof fee.amount !== 'string' ||
        !/^\d+$/.test(fee.gas) ||
        !/^\d+$/.test(fee.amount) ||
        fee.denom !== DEFAULT_FEE_DENOM
      ) {
        throw new Error('Cosmos fee must use integer gas and amount in ubadge');
      }
      const minimumFee = this.calculateFee(Number(fee.gas));
      if (BigInt(fee.amount) < BigInt(minimumFee.amount)) throw new Error(`Cosmos fee must be at least ${DEFAULT_GAS_PRICE} ubadge per gas`);
      return fee;
    }
    return options?.simulate === false ? this.calculateFee(this.defaultGasLimit) : (await this.simulateCosmos(messages, options, eip712)).fee;
  }

  private async signAndBroadcastCosmos(messages: TransactionMessage[], options?: SignAndBroadcastOptions, retryCount = 0): Promise<BroadcastResult> {
    const accountInfo = await this.getAccountInfo();

    if (!accountInfo.publicKey) {
      // Try to get public key from adapter
      const pubKey = await this.adapter.getPublicKey();
      if (!pubKey) {
        throw new Error('Public key is required for Cosmos transactions');
      }
      accountInfo.publicKey = pubKey;
      this.cachedAccountInfo = accountInfo;
    }

    const protoMessages = this.normalizeMessages(messages);

    const fee = await this.resolveCosmosFee(messages, options);

    // Create transaction context
    const txContext: TxContext = {
      chainIdOverride: this.chainId,
      sender: {
        address: this.address as any,
        sequence: accountInfo.sequence,
        accountNumber: accountInfo.accountNumber,
        publicKey: accountInfo.publicKey
      },
      fee,
      memo: options?.memo || '',
      protocolVersion: options?.protocolVersion ?? this.protocolVersion,
      protocolCompatMode: options?.protocolCompatMode ?? this.protocolCompatMode
    };

    // Create transaction payload
    const payload = createTransactionPayload(txContext, protoMessages);

    // Sign with adapter
    if (!this.adapter.signDirect) {
      throw new Error('Cosmos adapter must implement signDirect');
    }

    const signResult = await this.adapter.signDirect(payload, accountInfo.accountNumber);

    // If the wallet returned signed body/authInfo bytes (e.g. Keplr adjusting fee or memo),
    // broadcast the exact bytes that were signed so the signature matches on chain.
    const broadcastBody =
      signResult.signedBodyBytes && signResult.signedAuthInfoBytes
        ? generatePostBodyBroadcast(
            createTxRaw(signResult.signedBodyBytes, signResult.signedAuthInfoBytes, [
              Uint8Array.from(Buffer.from(signResult.signature, 'hex'))
            ])
          )
        : createTxBroadcastBody(txContext, protoMessages, signResult.signature);

    // Broadcast
    try {
      const response = await this.axiosInstance.post(`${this.apiUrl}/api/v0/broadcast`, JSON.parse(broadcastBody));

      const txResponse = response.data.tx_response;
      const code = txResponse?.code || 0;

      // Check for sequence mismatch error
      if (code !== 0 && this.isSequenceMismatchError(txResponse?.raw_log)) {
        if (this.sequenceRetryEnabled && retryCount < this.maxSequenceRetries) {
          // Clear cache and retry
          this.clearCache();
          return this.signAndBroadcastCosmos(messages, options, retryCount + 1);
        }
      }

      // Increment cached sequence on success (bigint-safe — post-v34
      // sequences can exceed 2^53)
      if (code === 0 && this.cachedAccountInfo) {
        this.cachedAccountInfo.sequence = toUint64(this.cachedAccountInfo.sequence, 'sequence') + 1n;
      }

      return {
        txHash: txResponse?.txhash || '',
        rawResponse: response.data,
        success: code === 0,
        error: code !== 0 ? txResponse?.raw_log : undefined,
        code
      };
    } catch (error: any) {
      // Check for sequence mismatch in error response
      const rawLog = error?.response?.data?.tx_response?.raw_log || error?.message || '';
      if (this.isSequenceMismatchError(rawLog)) {
        if (this.sequenceRetryEnabled && retryCount < this.maxSequenceRetries) {
          this.clearCache();
          return this.signAndBroadcastCosmos(messages, options, retryCount + 1);
        }
      }

      return {
        txHash: '',
        rawResponse: error?.response?.data,
        success: false,
        error: error?.message || 'Unknown error',
        code: error?.response?.data?.tx_response?.code || -1
      };
    }
  }

  /**
   * Check if an error is a sequence mismatch.
   */
  private isSequenceMismatchError(message?: string): boolean {
    if (!message) return false;
    return message.includes('account sequence mismatch') || message.includes('incorrect account sequence');
  }

  /**
   * Sign and broadcast a Cosmos message via EIP-712 typed-data signed
   * by an EVM wallet.
   *
   * The EVM wallet signs the EIP-712 hash of the Amino StdSignDoc; the
   * resulting signature attaches to a regular legacyAmino-mode TxRaw
   * with an `ethsecp256k1.PubKey` SignerInfo. The chain's
   * `cosmos/evm` ante handler dispatches on PubKey type and uses the
   * EIP-712 fallback inside `ethsecp256k1.VerifySignature` to accept
   * the signature without any special tx envelope.
   *
   * @param messages - Cosmos messages to include in the tx.
   * @param options - Standard sign-and-broadcast options. `mode` is
   *   ignored here (this method is the eip712 mode).
   */
  private async signAndBroadcastEip712(messages: TransactionMessage[], options?: SignAndBroadcastOptions, retryCount = 0): Promise<BroadcastResult> {
    if (!this.adapter.signTypedData) {
      throw new Error('Adapter does not support EIP-712 typed-data signing (signTypedData missing)');
    }

    const accountInfo = await this.getAccountInfo();
    const protoMessages = this.normalizeMessages(messages);
    const generated = protoMessages.map((m) => createProtoMsg(m));

    const fee = await this.resolveCosmosFee(messages, options, true);

    // Build the EIP-712 typed-data the wallet will sign.
    const protocolVersion = options?.protocolVersion ?? this.protocolVersion;
    const protocolCompatMode = options?.protocolCompatMode ?? this.protocolCompatMode;
    const typed = buildEIP712TypedData({
      messages: generated,
      cosmosChainId: this.chainId,
      eip155ChainId: this.evmChainId,
      fee: { amount: fee.amount, denom: fee.denom, gas: parseInt(fee.gas, 10) },
      memo: options?.memo,
      sequence: accountInfo.sequence,
      accountNumber: accountInfo.accountNumber,
      protocolVersion,
      protocolCompatMode
    });

    // Sign via the EVM wallet (eth_signTypedData_v4 / Signer.signTypedData).
    const signatureHex = await this.adapter.signTypedData(typed);

    // Recover the compressed pubkey from the signature so we can
    // populate the AuthInfo's SignerInfo with the right key. Most EVM
    // wallets don't expose `eth_getPublicKey`, so this is the canonical
    // way to obtain it.
    const { compressedPubKeyBytes, ethAddress } = recoverEvmPublicKey(typed, signatureHex);
    const recoveredBbAddress = convertToBitBadgesAddress(ethAddress);
    if (!recoveredBbAddress || recoveredBbAddress !== this.address) {
      throw new Error(
        `EIP-712 signature signer mismatch: recovered ${recoveredBbAddress || ethAddress}, expected ${this.address}`
      );
    }

    // Build the broadcast body using the SAME (sequence, fee, memo,
    // messages) the user signed. Drift here = ante handler rejects.
    const broadcastBody = buildEip712TxBroadcastBody({
      messages: generated,
      compressedPubKey: compressedPubKeyBytes,
      sequence: accountInfo.sequence,
      fee: { amount: fee.amount, denom: fee.denom, gas: parseInt(fee.gas, 10) },
      memo: options?.memo,
      signatureHex,
      protocolVersion,
      protocolCompatMode
    });

    try {
      const response = await this.axiosInstance.post(`${this.apiUrl}/api/v0/broadcast`, JSON.parse(broadcastBody));
      const txResponse = response.data.tx_response;
      const code = txResponse?.code || 0;

      if (code !== 0 && this.isSequenceMismatchError(txResponse?.raw_log)) {
        if (this.sequenceRetryEnabled && retryCount < this.maxSequenceRetries) {
          this.clearCache();
          return this.signAndBroadcastEip712(messages, options, retryCount + 1);
        }
      }

      if (code === 0 && this.cachedAccountInfo) {
        this.cachedAccountInfo.sequence = toUint64(this.cachedAccountInfo.sequence, 'sequence') + 1n;
      }

      return {
        txHash: txResponse?.txhash || '',
        rawResponse: response.data,
        success: code === 0,
        error: code !== 0 ? txResponse?.raw_log : undefined,
        code
      };
    } catch (error: any) {
      const rawLog = error?.response?.data?.tx_response?.raw_log || error?.message || '';
      if (this.isSequenceMismatchError(rawLog)) {
        if (this.sequenceRetryEnabled && retryCount < this.maxSequenceRetries) {
          this.clearCache();
          return this.signAndBroadcastEip712(messages, options, retryCount + 1);
        }
      }
      return {
        txHash: '',
        rawResponse: error?.response?.data || null,
        success: false,
        error: rawLog || 'EIP-712 broadcast failed',
        code: -1
      };
    }
  }

  /**
   * Sign and broadcast using EVM precompile path.
   */
  private async signAndBroadcastEvm(messages: TransactionMessage[], options?: SignAndBroadcastOptions): Promise<BroadcastResult> {
    if (!this.adapter.sendEvmTransaction) {
      throw new Error('EVM adapter must implement sendEvmTransaction');
    }

    const protoMessages = this.normalizeMessages(messages);

    // Create transaction payload with EVM address
    const evmAddress = this.adapter.address;

    // Create payload - only evmAddress, no sender (for EVM-only path)
    const txContext: TxContext = {
      chainIdOverride: this.chainId,
      evmAddress,
      fee: this.calculateFee(this.evmPrecompileGasLimit),
      memo: options?.memo || '',
      protocolVersion: options?.protocolVersion ?? this.protocolVersion,
      protocolCompatMode: options?.protocolCompatMode ?? this.protocolCompatMode
    };

    const payload = createTransactionPayload(txContext, protoMessages);

    if (!payload.evmTx) {
      throw new Error('Messages are not supported for EVM precompile conversion');
    }

    // Send via EVM
    try {
      const gasLimit = options?.simulate === false ? this.evmPrecompileGasLimit : (await this.simulateEvm(messages, options)).gasLimit;
      const txHash = await this.adapter.sendEvmTransaction({
        to: payload.evmTx.to,
        data: payload.evmTx.data,
        value: payload.evmTx.value,
        gasLimit
      });

      return {
        txHash,
        rawResponse: { evmTx: payload.evmTx },
        success: true,
        code: 0
      };
    } catch (error: any) {
      return {
        txHash: '',
        rawResponse: null,
        success: false,
        error: error?.message || 'EVM transaction failed',
        code: -1
      };
    }
  }
}
