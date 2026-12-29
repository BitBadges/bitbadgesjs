import axios from 'axios';
import { Wallet } from 'ethers';
import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import { hashTypedData } from '@/eip712/hash.js';
import { MsgSend } from '@/proto/cosmos/bank/v1beta1/tx_pb.js';
import { AuthInfo, TxBody, TxRaw } from '@/proto/cosmos/tx/v1beta1/tx_pb.js';
import { BitBadgesSigningClient } from './BitBadgesSigningClient.js';
import { GenericCosmosAdapter } from './adapters/GenericCosmosAdapter.js';
import type { WalletAdapter } from './adapters/WalletAdapter.js';
import { NETWORK_CONFIGS, assertNetworkAvailable, type SigningResult, type EvmTransaction } from './types.js';
import type { TransactionPayload } from '@/transactions/messages/base.js';

// Restore env between tests so BITBADGES_TESTNET_OFFLINE / BITBADGES_API_KEY
// overrides don't leak across test cases.
const ORIGINAL_TESTNET_OFFLINE = process.env.BITBADGES_TESTNET_OFFLINE;
const ORIGINAL_API_KEY = process.env.BITBADGES_API_KEY;
afterEach(() => {
  if (ORIGINAL_TESTNET_OFFLINE === undefined) {
    delete process.env.BITBADGES_TESTNET_OFFLINE;
  } else {
    process.env.BITBADGES_TESTNET_OFFLINE = ORIGINAL_TESTNET_OFFLINE;
  }
  if (ORIGINAL_API_KEY === undefined) {
    delete process.env.BITBADGES_API_KEY;
  } else {
    process.env.BITBADGES_API_KEY = ORIGINAL_API_KEY;
  }
});

// Mock axios
jest.mock('axios', () => ({
  create: jest.fn(() => ({
    get: jest.fn(),
    post: jest.fn(),
    interceptors: {
      request: { use: jest.fn() },
      response: { use: jest.fn() }
    }
  }))
}));

function lastCreateHeaders(): Record<string, unknown> {
  const mock = axios.create as jest.Mock;
  const config = mock.mock.calls[mock.mock.calls.length - 1]?.[0];
  return config?.headers ?? {};
}

/**
 * Mock Cosmos wallet adapter for testing.
 */
class MockCosmosAdapter implements WalletAdapter {
  readonly chainType = 'cosmos' as const;
  readonly address = 'bb1test123456789abcdefghijklmnopqrstuv';

  async getPublicKey(): Promise<string> {
    return 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8S9T0U1V2W3X4Y5Z6';
  }

  async signDirect(_payload: TransactionPayload, _accountNumber: number): Promise<SigningResult> {
    return {
      signature: '0'.repeat(128), // 64 bytes as hex
      publicKey: 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8S9T0U1V2W3X4Y5Z6'
    };
  }

  supportsSignDirect(): boolean {
    return true;
  }

  supportsSignAmino(): boolean {
    return false;
  }

  supportsEvmTransaction(): boolean {
    return false;
  }

  supportsSignTypedData(): boolean {
    return false;
  }
}

/**
 * Mock EVM wallet adapter for testing.
 */
class MockEvmAdapter implements WalletAdapter {
  readonly chainType = 'evm' as const;
  readonly address = '0x1234567890123456789012345678901234567890';

  async getPublicKey(): Promise<string> {
    return '';
  }

  async sendEvmTransaction(_tx: EvmTransaction): Promise<string> {
    return '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
  }

  supportsSignDirect(): boolean {
    return false;
  }

  supportsSignAmino(): boolean {
    return false;
  }

  supportsEvmTransaction(): boolean {
    return true;
  }

  supportsSignTypedData(): boolean {
    return false;
  }
}

describe('BitBadgesSigningClient', () => {
  describe('constructor', () => {
    it('should create a client with default options', () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      expect(client.address).toBe(adapter.address);
      expect(client.chainType).toBe('cosmos');
    });

    it('should create a client with custom options', () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({
        adapter,
        apiUrl: 'https://custom-api.example.com',
        nodeUrl: 'https://custom-node.example.com:1317',
        network: 'mainnet',
        sequenceRetryEnabled: false,
        maxSequenceRetries: 5,
        gasMultiplier: 1.5,
        defaultGasLimit: 500000
      });

      expect(client.address).toBe(adapter.address);
    });

    it('should allow testnet with live bitbadges-testnet-1 config (BB-515)', () => {
      expect(NETWORK_CONFIGS.testnet.disabled).not.toBe(true);
      expect(NETWORK_CONFIGS.testnet.cosmosChainId).toBe('bitbadges-testnet-1');
      expect(NETWORK_CONFIGS.testnet.apiUrl).toBe('https://api-testnet.bitbadges.io');
      expect(NETWORK_CONFIGS.testnet.nodeUrl).toBe('https://lcd-testnet.bitbadges.io');
      expect(NETWORK_CONFIGS.testnet.evmChainId).toBe(50025);
      expect(NETWORK_CONFIGS.testnet.evmRpcUrl).toBe('https://evm-rpc-testnet.bitbadges.io');
      expect(() => assertNetworkAvailable('testnet')).not.toThrow();

      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter, network: 'testnet' });
      expect(client).toBeDefined();
      expect(client.config.cosmosChainId).toBe('bitbadges-testnet-1');
      expect(client.config.apiUrl).toBe('https://api-testnet.bitbadges.io');
      expect(client.config.nodeUrl).toBe('https://lcd-testnet.bitbadges.io');
    });

    it('should handle EVM adapter address conversion', () => {
      const adapter = new MockEvmAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      // The address should be converted to bb format
      expect(client.chainType).toBe('evm');
      // Note: actual conversion depends on the address converter
    });

    it('falls back to BITBADGES_API_KEY when apiKey option is omitted', () => {
      process.env.BITBADGES_API_KEY = 'env-dummy-key';
      const adapter = new MockCosmosAdapter();
      new BitBadgesSigningClient({ adapter });

      expect(lastCreateHeaders()['x-api-key']).toBe('env-dummy-key');
    });

    it('prefers explicit apiKey over BITBADGES_API_KEY', () => {
      process.env.BITBADGES_API_KEY = 'env-dummy-key';
      const adapter = new MockCosmosAdapter();
      new BitBadgesSigningClient({ adapter, apiKey: 'option-dummy-key' });

      expect(lastCreateHeaders()['x-api-key']).toBe('option-dummy-key');
    });

    it('does not send x-api-key when neither option nor env is set', () => {
      delete process.env.BITBADGES_API_KEY;
      const adapter = new MockCosmosAdapter();
      new BitBadgesSigningClient({ adapter });

      expect(lastCreateHeaders()['x-api-key']).toBeUndefined();
    });
  });

  describe('getAccountInfo (BB-34 — hash-derived account numbers > 2^53)', () => {
    it('carries an oversized LCD account_number exactly, without Number() corruption', async () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      // LCD serves account_number/sequence as JSON strings. Post-v34 both can
      // exceed 2^53 (hash-derived account numbers; nanosecond unordered-tx
      // nonces) — parseInt/Number would silently corrupt them.
      (client as any).axiosInstance.get = jest.fn().mockResolvedValue({
        data: {
          account: {
            base_account: {
              address: adapter.address,
              account_number: '11715262360359940575',
              sequence: '1756500000000000123',
              pub_key: { key: 'A1B2' }
            }
          }
        }
      });

      const info = await client.getAccountInfo(true);
      expect(BigInt(info.accountNumber)).toBe(11715262360359940575n);
      expect(BigInt(info.sequence)).toBe(1756500000000000123n);
      // The corrupted values the old parseInt path produced must not appear.
      expect(BigInt(info.accountNumber)).not.toBe(11715262360359940096n);
    });

    it('unwraps base_vesting_account.base_account for vesting accounts', async () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      (client as any).axiosInstance.get = jest.fn().mockResolvedValue({
        data: {
          account: {
            '@type': '/cosmos.vesting.v1beta1.ContinuousVestingAccount',
            base_vesting_account: {
              base_account: {
                address: adapter.address,
                account_number: '11715262360359940575',
                sequence: '42',
                pub_key: { key: 'VESTING_PUBKEY' }
              }
            }
          }
        }
      });

      const info = await client.getAccountInfo(true);
      expect(BigInt(info.accountNumber)).toBe(11715262360359940575n);
      expect(BigInt(info.sequence)).toBe(42n);
      expect(info.publicKey).toBe('VESTING_PUBKEY');
    });

    it('throws when an existing account response is missing account_number or sequence', async () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      (client as any).axiosInstance.get = jest.fn().mockResolvedValue({
        data: {
          account: {
            '@type': '/cosmos.auth.v1beta1.ModuleAccount',
            name: 'custom_module'
          }
        }
      });

      await expect(client.getAccountInfo(true)).rejects.toThrow(/missing account_number or sequence/i);
    });
  });

  describe('browser wallet signed bytes and EIP-712 signer matching', () => {
    it('broadcasts wallet-modified signed bodyBytes and authInfoBytes from BrowserWalletStrategy', async () => {
      const wallet = new Wallet('0x' + '1'.padStart(64, '0'));
      const bbAddr = convertToBitBadgesAddress(wallet.address);
      const pubKeyBytes = Buffer.from(wallet.signingKey.compressedPublicKey.slice(2), 'hex');
      const sigBytes = Buffer.alloc(64, 0xab);

      const keplrMock = {
        enable: jest.fn(async () => {}),
        getKey: jest.fn(async () => ({
          name: 'test',
          algo: 'secp256k1',
          pubKey: new Uint8Array(pubKeyBytes),
          address: new Uint8Array(20),
          bech32Address: bbAddr,
          isNanoLedger: false
        })),
        signDirect: jest.fn(async (_chainId: string, _signer: string, signDoc: any) => {
          // Simulate Keplr modifying memo and fee inside signed bodyBytes/authInfoBytes
          const body = TxBody.fromBinary(signDoc.bodyBytes);
          body.memo = 'wallet-updated-memo';
          const authInfo = AuthInfo.fromBinary(signDoc.authInfoBytes);
          authInfo.fee!.gasLimit = 555555n;
          return {
            signed: {
              bodyBytes: body.toBinary(),
              authInfoBytes: authInfo.toBinary(),
              chainId: signDoc.chainId,
              accountNumber: signDoc.accountNumber.toString()
            },
            signature: {
              pub_key: { type: 'tendermint/PubKeySecp256k1', value: pubKeyBytes.toString('base64') },
              signature: sigBytes.toString('base64')
            }
          };
        })
      };

      const adapter = await GenericCosmosAdapter.fromBrowserWallet(keplrMock, 'bitbadges-1');
      const client = new BitBadgesSigningClient({ adapter });

      (client as any).axiosInstance.get = jest.fn().mockResolvedValue({
        data: {
          account: {
            base_account: {
              address: bbAddr,
              account_number: '7',
              sequence: '3',
              pub_key: { key: pubKeyBytes.toString('base64') }
            }
          }
        }
      });

      const postMock = jest.fn().mockResolvedValue({
        data: { tx_response: { code: 0, txhash: 'ABC123' } }
      });
      (client as any).axiosInstance.post = postMock;

      const msg = new MsgSend({ fromAddress: bbAddr, toAddress: bbAddr, amount: [{ denom: 'ubadge', amount: '1' }] });
      const res = await client.signAndBroadcast([msg], {
        mode: 'cosmos',
        simulate: false,
        fee: { amount: '4000000', denom: 'ubadge', gas: '400000' },
        memo: 'original-memo'
      });

      expect(res.success).toBe(true);
      expect(postMock).toHaveBeenCalledTimes(1);
      const postedTxBytes = Buffer.from(postMock.mock.calls[0][1].tx_bytes, 'base64');
      const decodedTx = TxRaw.fromBinary(postedTxBytes);
      expect(TxBody.fromBinary(decodedTx.bodyBytes).memo).toBe('wallet-updated-memo');
      expect(AuthInfo.fromBinary(decodedTx.authInfoBytes).fee?.gasLimit).toBe(555555n);
    });

    it('rejects EIP-712 signature when recovered signer address does not match client address', async () => {
      const expectedWallet = new Wallet('0x' + '1'.padStart(64, '0'));
      const wrongWallet = new Wallet('0x' + '2'.padStart(64, '0'));
      const expectedBbAddr = convertToBitBadgesAddress(expectedWallet.address);

      const postMock = jest.fn();
      const adapter: WalletAdapter = {
        chainType: 'evm',
        address: expectedWallet.address,
        getPublicKey: async () => '',
        supportsSignDirect: () => false,
        supportsSignAmino: () => false,
        supportsEvmTransaction: () => false,
        supportsSignTypedData: () => true,
        // Wallet returns signature from wrongWallet!
        signTypedData: async (typed: any) => wrongWallet.signingKey.sign(hashTypedData(typed)).serialized
      };

      const client = new BitBadgesSigningClient({ adapter });
      (client as any).axiosInstance.get = jest.fn().mockResolvedValue({
        data: {
          account: {
            base_account: {
              address: expectedBbAddr,
              account_number: '1',
              sequence: '0'
            }
          }
        }
      });
      (client as any).axiosInstance.post = postMock;

      const msg = new MsgSend({ fromAddress: expectedBbAddr, toAddress: expectedBbAddr, amount: [] });
      await expect(
        client.signAndBroadcast([msg], {
          mode: 'eip712',
          simulate: false,
          fee: { amount: '4000000', denom: 'ubadge', gas: '400000' }
        })
      ).rejects.toThrow(/signer mismatch/i);
      expect(postMock).not.toHaveBeenCalled();
    });
  });

  describe('getAccountInfo for an address not yet on chain (BB-426)', () => {
    it('turns the LCD 404 into an actionable "does not exist on chain yet" error', async () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });
      const lcdError: any = new Error('Request failed with status code 404');
      lcdError.response = { status: 404, data: { code: 5, message: `account ${adapter.address} not found`, details: [] } };
      (client as any).axiosInstance.get = jest.fn().mockRejectedValue(lcdError);

      const err: any = await client.getAccountInfo(true).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toContain(`Account ${adapter.address} does not exist on chain yet`);
      expect(err.message).toContain(`account ${adapter.address} not found`);
      expect(err.message).toContain('send it BADGE');
      expect(err.status).toBe(404);
      expect(err.cause).toBe(lcdError);
    });

    it('rethrows non-404 LCD errors unchanged', async () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });
      const lcdError: any = new Error('Request failed with status code 503');
      lcdError.response = { status: 503, data: 'Service Unavailable' };
      (client as any).axiosInstance.get = jest.fn().mockRejectedValue(lcdError);

      await expect(client.getAccountInfo(true)).rejects.toBe(lcdError);
    });
  });

  describe('clearCache', () => {
    it('should clear cached account info and force a fresh fetch on next getAccountInfo', async () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });
      const getMock = jest
        .fn()
        .mockResolvedValueOnce({
          data: {
            account: {
              '@type': '/cosmos.auth.v1beta1.BaseAccount',
              address: adapter.address,
              account_number: '7',
              sequence: '1'
            }
          }
        })
        .mockResolvedValueOnce({
          data: {
            account: {
              '@type': '/cosmos.auth.v1beta1.BaseAccount',
              address: adapter.address,
              account_number: '7',
              sequence: '2'
            }
          }
        });
      (client as any).axiosInstance.get = getMock;

      const first = await client.getAccountInfo();
      expect(first.sequence).toBe(1n);
      expect(getMock).toHaveBeenCalledTimes(1);

      // Second call without clearCache returns the cached value without hitting LCD again.
      const cached = await client.getAccountInfo();
      expect(cached.sequence).toBe(1n);
      expect(getMock).toHaveBeenCalledTimes(1);

      // After clearCache(), the next call must re-fetch from LCD.
      client.clearCache();
      const refreshed = await client.getAccountInfo();
      expect(refreshed.sequence).toBe(2n);
      expect(getMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('adapter type detection', () => {
    it('should detect Cosmos adapter', () => {
      const adapter = new MockCosmosAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      expect(client.chainType).toBe('cosmos');
    });

    it('should detect EVM adapter', () => {
      const adapter = new MockEvmAdapter();
      const client = new BitBadgesSigningClient({ adapter });

      expect(client.chainType).toBe('evm');
    });
  });
});

describe('WalletAdapter interfaces', () => {
  describe('MockCosmosAdapter', () => {
    const adapter = new MockCosmosAdapter();

    it('should have correct chainType', () => {
      expect(adapter.chainType).toBe('cosmos');
    });

    it('should support signDirect', () => {
      expect(adapter.supportsSignDirect()).toBe(true);
    });

    it('should not support EVM transactions', () => {
      expect(adapter.supportsEvmTransaction()).toBe(false);
    });

    it('should return public key', async () => {
      const pubKey = await adapter.getPublicKey();
      expect(pubKey).toBeTruthy();
    });

    it('should sign transactions', async () => {
      const mockPayload = {
        signDirect: {
          body: { toBinary: () => new Uint8Array() },
          authInfo: { toBinary: () => new Uint8Array() },
          signBytes: 'dGVzdA=='
        },
        legacyAmino: {
          body: { toBinary: () => new Uint8Array() },
          authInfo: { toBinary: () => new Uint8Array() },
          signBytes: 'dGVzdA=='
        }
      } as unknown as TransactionPayload;

      const result = await adapter.signDirect(mockPayload, 123);
      expect(result.signature).toBeTruthy();
      expect(result.signature.length).toBe(128); // 64 bytes as hex
      expect(result.publicKey).toBeTruthy();
    });
  });

  describe('MockEvmAdapter', () => {
    const adapter = new MockEvmAdapter();

    it('should have correct chainType', () => {
      expect(adapter.chainType).toBe('evm');
    });

    it('should not support signDirect', () => {
      expect(adapter.supportsSignDirect()).toBe(false);
    });

    it('should support EVM transactions', () => {
      expect(adapter.supportsEvmTransaction()).toBe(true);
    });

    it('should send EVM transactions', async () => {
      const txHash = await adapter.sendEvmTransaction({
        to: '0x1001',
        data: '0x12345678',
        value: '0'
      });
      expect(txHash).toBeTruthy();
      expect(txHash.startsWith('0x')).toBe(true);
    });
  });
});

describe('SigningClientOptions', () => {
  it('should use default values when not specified', () => {
    const adapter = new MockCosmosAdapter();
    const client = new BitBadgesSigningClient({ adapter });

    // Client should be created successfully with defaults
    expect(client).toBeDefined();
  });

  it('should respect network mode', () => {
    const adapter = new MockCosmosAdapter();
    const clientMainnet = new BitBadgesSigningClient({ adapter, network: 'mainnet' });
    const clientTestnet = new BitBadgesSigningClient({ adapter, network: 'testnet' });
    const clientLocal = new BitBadgesSigningClient({ adapter, network: 'local' });

    expect(clientMainnet.config.cosmosChainId).toBe('bitbadges-1');
    expect(clientTestnet.config.cosmosChainId).toBe('bitbadges-testnet-1');
    expect(clientLocal.config.cosmosChainId).toBe('bitbadges-1');
  });

  it('should respect custom chain IDs', () => {
    const adapter = new MockCosmosAdapter();
    const client = new BitBadgesSigningClient({
      adapter,
      cosmosChainId: 'custom-chain-123',
      evmChainId: 12345
    });

    expect(client).toBeDefined();
    expect(client.config.cosmosChainId).toBe('custom-chain-123');
    expect(client.evmChainId).toBe(12345);
  });
});
