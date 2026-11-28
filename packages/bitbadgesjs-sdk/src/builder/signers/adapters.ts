/**
 * Plug-in `AgentSigner` Adapters: OWS (Open Wallet Standard), Turnkey, and Privy (BB-372).
 *
 * Each adapter accepts a typed transport/client interface so it can be unit-tested
 * deterministically offline and wired to production SDK/enclave endpoints without
 * leaking raw private keys into LLM agent context.
 */

import type { AgentSigner, AgentSignRequest, AgentSignResult, AgentTxMessage } from './policy.js';

export interface OwsTransport {
  signAndBroadcast(payload: {
    walletId: string;
    address: string;
    chainId: string;
    messages: readonly AgentTxMessage[];
    memo?: string;
  }): Promise<{ signature: string; txHash?: string }>;
}

export interface OwsAgentSignerConfig {
  address: string;
  walletId: string;
  chainId?: string;
  transport: OwsTransport;
}

/**
 * Open Wallet Standard (OWS) policy-compatible signer adapter.
 */
export class OwsAgentSigner implements AgentSigner {
  readonly provider = 'ows';
  private readonly address: string;
  private readonly walletId: string;
  private readonly defaultChainId: string;
  private readonly transport: OwsTransport;

  constructor(config: OwsAgentSignerConfig) {
    if (!config.address?.trim()) throw new Error('OwsAgentSigner requires non-empty address');
    if (!config.walletId?.trim()) throw new Error('OwsAgentSigner requires non-empty walletId');
    if (!config.transport || typeof config.transport.signAndBroadcast !== 'function') {
      throw new Error('OwsAgentSigner requires a transport with signAndBroadcast()');
    }
    this.address = config.address.trim();
    this.walletId = config.walletId.trim();
    this.defaultChainId = config.chainId ?? 'bitbadges-1';
    this.transport = config.transport;
  }

  async getAddress(): Promise<string> {
    return this.address;
  }

  async signAndBroadcast(request: AgentSignRequest): Promise<AgentSignResult> {
    const res = await this.transport.signAndBroadcast({
      walletId: this.walletId,
      address: this.address,
      chainId: request.chainId ?? this.defaultChainId,
      messages: request.messages,
      memo: request.memo
    });
    return {
      signerAddress: this.address,
      signature: res.signature,
      txHash: res.txHash,
      signedMessages: request.messages,
      provider: this.provider,
      signedAtMs: Date.now()
    };
  }
}

export interface TurnkeyClient {
  signTransaction(params: {
    organizationId: string;
    signWith: string;
    unsignedTransaction: string;
  }): Promise<{ signedTransaction: string; txHash?: string }>;
}

export interface TurnkeyAgentSignerConfig {
  address: string;
  organizationId: string;
  /** Turnkey private key ID or wallet account address passed as `signWith`. */
  signWith: string;
  chainId?: string;
  client: TurnkeyClient;
}

/**
 * Turnkey hardware-enclave signer adapter.
 */
export class TurnkeyAgentSigner implements AgentSigner {
  readonly provider = 'turnkey';
  private readonly address: string;
  private readonly organizationId: string;
  private readonly signWith: string;
  private readonly defaultChainId: string;
  private readonly client: TurnkeyClient;

  constructor(config: TurnkeyAgentSignerConfig) {
    if (!config.address?.trim()) throw new Error('TurnkeyAgentSigner requires non-empty address');
    if (!config.organizationId?.trim()) throw new Error('TurnkeyAgentSigner requires non-empty organizationId');
    if (!config.signWith?.trim()) throw new Error('TurnkeyAgentSigner requires non-empty signWith');
    if (!config.client || typeof config.client.signTransaction !== 'function') {
      throw new Error('TurnkeyAgentSigner requires a client with signTransaction()');
    }
    this.address = config.address.trim();
    this.organizationId = config.organizationId.trim();
    this.signWith = config.signWith.trim();
    this.defaultChainId = config.chainId ?? 'bitbadges-1';
    this.client = config.client;
  }

  async getAddress(): Promise<string> {
    return this.address;
  }

  async signAndBroadcast(request: AgentSignRequest): Promise<AgentSignResult> {
    const unsignedTransaction = JSON.stringify({
      chainId: request.chainId ?? this.defaultChainId,
      signer: this.address,
      memo: request.memo ?? '',
      messages: request.messages
    });
    const res = await this.client.signTransaction({
      organizationId: this.organizationId,
      signWith: this.signWith,
      unsignedTransaction
    });
    return {
      signerAddress: this.address,
      signature: res.signedTransaction,
      txHash: res.txHash,
      signedMessages: request.messages,
      provider: this.provider,
      signedAtMs: Date.now()
    };
  }
}

export interface PrivyWalletClient {
  signAndSendTransaction(params: {
    appId: string;
    walletId: string;
    chainId: string;
    transaction: {
      signer: string;
      messages: readonly AgentTxMessage[];
      memo?: string;
    };
  }): Promise<{ signature: string; hash?: string }>;
}

export interface PrivyAgentSignerConfig {
  address: string;
  appId: string;
  walletId: string;
  chainId?: string;
  client: PrivyWalletClient;
}

/**
 * Privy server-wallet signer adapter.
 */
export class PrivyAgentSigner implements AgentSigner {
  readonly provider = 'privy';
  private readonly address: string;
  private readonly appId: string;
  private readonly walletId: string;
  private readonly defaultChainId: string;
  private readonly client: PrivyWalletClient;

  constructor(config: PrivyAgentSignerConfig) {
    if (!config.address?.trim()) throw new Error('PrivyAgentSigner requires non-empty address');
    if (!config.appId?.trim()) throw new Error('PrivyAgentSigner requires non-empty appId');
    if (!config.walletId?.trim()) throw new Error('PrivyAgentSigner requires non-empty walletId');
    if (!config.client || typeof config.client.signAndSendTransaction !== 'function') {
      throw new Error('PrivyAgentSigner requires a client with signAndSendTransaction()');
    }
    this.address = config.address.trim();
    this.appId = config.appId.trim();
    this.walletId = config.walletId.trim();
    this.defaultChainId = config.chainId ?? 'bitbadges-1';
    this.client = config.client;
  }

  async getAddress(): Promise<string> {
    return this.address;
  }

  async signAndBroadcast(request: AgentSignRequest): Promise<AgentSignResult> {
    const res = await this.client.signAndSendTransaction({
      appId: this.appId,
      walletId: this.walletId,
      chainId: request.chainId ?? this.defaultChainId,
      transaction: {
        signer: this.address,
        messages: request.messages,
        memo: request.memo
      }
    });
    return {
      signerAddress: this.address,
      signature: res.signature,
      txHash: res.hash,
      signedMessages: request.messages,
      provider: this.provider,
      signedAtMs: Date.now()
    };
  }
}
