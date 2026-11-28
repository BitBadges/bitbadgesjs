import { LOCAL_ONLY_MCP_TOOLS } from '../server.js';
import {
  BitBadgesActionProvider,
  BitBadgesGoatPlugin,
  SPL_TOKEN_2022_PROGRAM_ID,
  createBitBadgesAiSdkTools,
  createBitBadgesSolanaPlugin,
  isExperimentalSolanaEnabled,
  type AgentKitWalletProvider,
  type GoatWalletClient,
  type SolanaWalletAdapter
} from './index.js';

const COSMOS_ADDR = 'bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv';
const ETH_ADDR = '0x0000000000000000000000000000000000000001';
const SOLANA_PUBKEY = '11111111111111111111111111111111';

describe('Wave 3 Multi-Framework & Crypto-Agent Adapters (BB-365, BB-371)', () => {
  const prevSolanaEnv = process.env.BITBADGES_EXPERIMENTAL_SOLANA;

  beforeEach(() => {
    delete process.env.BITBADGES_EXPERIMENTAL_SOLANA;
  });

  afterAll(() => {
    if (prevSolanaEnv === undefined) delete process.env.BITBADGES_EXPERIMENTAL_SOLANA;
    else process.env.BITBADGES_EXPERIMENTAL_SOLANA = prevSolanaEnv;
  });

  describe('Vercel AI SDK Adapter (ai-sdk.ts)', () => {
    it('excludes LOCAL_ONLY_MCP_TOOLS in remote mode and exposes them in local mode', () => {
      const remoteTools = createBitBadgesAiSdkTools({ mode: 'remote' });
      const localTools = createBitBadgesAiSdkTools({ mode: 'local' });

      expect(remoteTools.compile_spec).toBeDefined();
      expect(remoteTools.verify_standards).toBeDefined();
      expect(remoteTools.diff_compile_spec).toBeDefined();
      expect(remoteTools.decompile_collection).toBeDefined();
      expect(remoteTools.simulate_transaction_diff).toBeDefined();

      for (const localOnly of LOCAL_ONLY_MCP_TOOLS) {
        expect(remoteTools[localOnly]).toBeUndefined();
      }
      expect(localTools.run_lifecycle).toBeDefined();
      expect(localTools.list_signing_requests).toBeDefined();
      expect(Object.keys(localTools).length).toBeGreaterThan(Object.keys(remoteTools).length);
    });

    it('supports toolsets filtering and executes Zod-validated tools with structured responses', async () => {
      const tools = createBitBadgesAiSdkTools({ mode: 'remote', toolsets: ['utilities'] });
      expect(tools.convert_address).toBeDefined();
      expect(tools.set_standards).toBeUndefined();

      // Both v4 `parameters` and v5 `inputSchema` are populated Zod schemas
      expect(tools.compile_spec.parameters).toBe(tools.compile_spec.inputSchema);

      const compiled = await tools.compile_spec.execute({
        spec: {
          version: 1,
          ledger: 'cosmos',
          kind: 'subscription',
          creator: COSMOS_ADDR,
          name: 'Pro API Pass',
          minting: { durationMs: 2_592_000_000 },
          transferPolicy: { mode: 'non_transferable' },
          mutability: 'frozen'
        }
      });
      expect(compiled.ok).toBe(true);
      if (compiled.ok) {
        const verified = await tools.verify_standards.execute({
          collection: (compiled.data as any).collection
        });
        expect(verified.ok).toBe(true);
        if (verified.ok) {
          expect((verified.data as any).allClaimedVerified).toBe(true);
          expect((verified.data as any).verifiedStandards).toContain('Subscriptions');
        }
      }

      // Structured validation error envelope on invalid spec
      const failed = await tools.compile_spec.execute({
        spec: { kind: 'subscription', creator: COSMOS_ADDR, name: 'Missing Duration' }
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.error.code).toBe('ERR_SUBSCRIPTION_DURATION_REQUIRED');
        expect(failed.error.category).toBe('validation');
      }

      // Experimental Solana ledger is blocked by default in Vercel AI SDK tools
      const blockedSol = await tools.compile_spec.execute({
        spec: { kind: 'fungible', ledger: 'solana', creator: SOLANA_PUBKEY, name: 'Blocked Sol' }
      });
      expect(blockedSol.ok).toBe(false);
      if (!blockedSol.ok) {
        expect(blockedSol.error.code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');
      }
    });
  });

  describe('Coinbase AgentKit Action Provider (coinbase-agentkit.ts)', () => {
    const signAndBroadcastMock = jest.fn(async () => ({ txHash: '0xMOCKTXHASH' }));
    const mockWallet: AgentKitWalletProvider = {
      getAddress: async () => ETH_ADDR,
      getNetwork: () => ({ protocolFamily: 'evm', networkId: 'base-mainnet', chainId: '8453' }),
      signAndBroadcast: signAndBroadcastMock
    };

    beforeEach(() => {
      signAndBroadcastMock.mockClear();
    });

    it('validates supported and unsupported networks accurately (Solana OFF by default, ON with opt-in)', () => {
      const provider = new BitBadgesActionProvider();
      expect(provider.supportsNetwork({ protocolFamily: 'cosmos', networkId: 'bitbadges-1' })).toBe(true);
      expect(provider.supportsNetwork({ protocolFamily: 'evm', networkId: 'base-mainnet' })).toBe(true);
      expect(provider.supportsNetwork({ protocolFamily: 'solana', networkId: 'solana-mainnet' })).toBe(false);
      expect(provider.supportsNetwork({ protocolFamily: 'aptos', networkId: 'aptos-mainnet' })).toBe(false);

      const optedIn = new BitBadgesActionProvider({ experimentalSolana: true });
      expect(optedIn.supportsNetwork({ protocolFamily: 'solana', networkId: 'solana-mainnet' })).toBe(true);
    });

    it('rejects frozen-permission edits and never auto-broadcasts transfers without explicit opt-in', async () => {
      const provider = new BitBadgesActionProvider({ allowBroadcast: false });
      const actions = provider.getActions(mockWallet);
      const byName = Object.fromEntries(actions.map((a) => [a.name, a]));

      expect(Object.keys(byName)).toEqual([
        'bitbadges_compile_spec',
        'bitbadges_verify_standards',
        'bitbadges_simulate_diff',
        'bitbadges_decompile_collection',
        'bitbadges_prepare_transfer'
      ]);

      // Compile an initial frozen collection
      const created = JSON.parse(
        await byName.bitbadges_compile_spec.invoke({
          spec: {
            kind: 'fungible',
            name: 'Frozen Coin',
            transferPolicy: { mode: 'non_transferable' },
            mutability: 'frozen'
          }
        })
      );
      expect(created.ok).toBe(true);
      const liveFrozenCollection = { ...created.compiled.collection, collectionId: '77' };

      // Attempt to mutate approvals on frozen collection -> must fail with ERR_PERMISSION_FROZEN
      const frozenEdit = JSON.parse(
        await byName.bitbadges_compile_spec.invoke({
          existingCollection: liveFrozenCollection,
          spec: {
            kind: 'fungible',
            name: 'Frozen Coin',
            transferPolicy: { mode: 'free' },
            mutability: 'frozen'
          }
        })
      );
      expect(frozenEdit.ok).toBe(false);
      expect(frozenEdit.error.code).toBe('ERR_PERMISSION_FROZEN');

      // Attempt to mutate metadata on frozen collection -> must fail with ERR_PERMISSION_FROZEN
      const frozenMetaEdit = JSON.parse(
        await byName.bitbadges_compile_spec.invoke({
          existingCollection: liveFrozenCollection,
          spec: {
            kind: 'fungible',
            name: 'Renamed Frozen Coin',
            transferPolicy: { mode: 'non_transferable' },
            mutability: 'frozen'
          }
        })
      );
      expect(frozenMetaEdit.ok).toBe(false);
      expect(frozenMetaEdit.error.code).toBe('ERR_PERMISSION_FROZEN');

      // Mismatched existingCollection.collectionId rejected
      const mismatched = JSON.parse(
        await byName.bitbadges_prepare_transfer.invoke({
          collectionId: '999',
          to: COSMOS_ADDR,
          amount: '10',
          existingCollection: liveFrozenCollection
        })
      );
      expect(mismatched.ok).toBe(false);
      expect(mismatched.error.code).toBe('ERR_COLLECTION_ID_MISMATCH');

      // Transfer on verified Non-Transferable collection is rejected
      const blockedTransfer = JSON.parse(
        await byName.bitbadges_prepare_transfer.invoke({
          collectionId: '77',
          to: COSMOS_ADDR,
          amount: '10',
          existingCollection: liveFrozenCollection,
          signerApproved: true
        })
      );
      expect(blockedTransfer.ok).toBe(false);
      expect(blockedTransfer.error.code).toBe('ERR_POLICY_NON_TRANSFERABLE');

      // Standard transfer defaults to unsigned proposal even if signerApproved is true when allowBroadcast is false
      const proposed = JSON.parse(
        await byName.bitbadges_prepare_transfer.invoke({
          collectionId: '88',
          to: COSMOS_ADDR,
          amount: '25',
          signerApproved: true
        })
      );
      expect(proposed.ok).toBe(true);
      expect(proposed.broadcasted).toBe(false);
      expect(proposed.status).toBe('proposed');
      expect(signAndBroadcastMock).not.toHaveBeenCalled();

      // Explicit double opt-in (allowBroadcast: true AND signerApproved: true) permits broadcast
      const liveProvider = new BitBadgesActionProvider({ allowBroadcast: true });
      const livePrepare = liveProvider
        .getActions(mockWallet)
        .find((a) => a.name === 'bitbadges_prepare_transfer')!;
      const submitted = JSON.parse(
        await livePrepare.invoke({
          collectionId: '88',
          to: COSMOS_ADDR,
          amount: '25',
          signerApproved: true
        })
      );
      expect(submitted.ok).toBe(true);
      expect(submitted.broadcasted).toBe(true);
      expect(submitted.txHash).toBe('0xMOCKTXHASH');
      expect(signAndBroadcastMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Solana Agent Kit Plugin (solana-agent-kit.ts)', () => {
    const signAndSendMock = jest.fn(async () => ({ signature: '5mockSolanaSig' }));
    const mockSolWallet: SolanaWalletAdapter = {
      publicKey: { toBase58: () => SOLANA_PUBKEY },
      network: 'devnet',
      simulateTransaction: async () => ({ unitsConsumed: 120_000, logs: ['Program log: ok'] }),
      signAndSendTransaction: signAndSendMock
    };

    beforeEach(() => {
      signAndSendMock.mockClear();
    });

    it('blocks all Solana plugin operations by default until opted in via experimentalSolana or env var', async () => {
      expect(isExperimentalSolanaEnabled()).toBe(false);
      const defaultPlugin = createBitBadgesSolanaPlugin({ wallet: mockSolWallet });

      const blockedCompile = await defaultPlugin.methods.compileSolanaSpec({
        spec: { kind: 'fungible', name: 'Blocked' }
      });
      expect(blockedCompile.ok).toBe(false);
      if (!blockedCompile.ok) {
        expect(blockedCompile.error.code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');
      }

      const blockedSpl = await defaultPlugin.methods.prepareSplCollectionSpec({ name: 'Blocked SPL' });
      expect(blockedSpl.ok).toBe(false);
      expect((blockedSpl.error as any).code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');

      const blockedSim = await defaultPlugin.methods.simulateSolanaDiff({ transaction: { ledger: 'solana' } });
      expect(blockedSim.ok).toBe(false);
      if (!blockedSim.ok) {
        expect(blockedSim.error.code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');
      }

      const verifyAction = defaultPlugin.actions.find((a) => a.name === 'bitbadges_solana_verify_standards')!;
      const blockedVerify = await verifyAction.handler({ collection: { standards: ['NFTs'] } });
      expect(blockedVerify.ok).toBe(false);
      expect((blockedVerify.error as any).code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');

      // Opt-in via BITBADGES_EXPERIMENTAL_SOLANA=1 unlocks plugin execution
      process.env.BITBADGES_EXPERIMENTAL_SOLANA = '1';
      expect(isExperimentalSolanaEnabled()).toBe(true);
      const envEnabled = await defaultPlugin.methods.compileSolanaSpec({
        spec: { kind: 'fungible', name: 'Env Enabled Sol' }
      });
      expect(envEnabled.ok).toBe(true);
    });

    it('compiles SPL/Token-2022 Solana specs, enforces memo & CU guardrails, and simulates safely when opted in', async () => {
      const plugin = createBitBadgesSolanaPlugin({ wallet: mockSolWallet, experimentalSolana: true });
      expect(plugin.ledger).toBe('solana');

      const spl = await plugin.methods.prepareSplCollectionSpec({
        name: 'Solana Agent Credits',
        tokenProgram: 'token-2022',
        decimals: 6,
        memo: 'bb-sol-v1',
        computeUnits: 250_000
      });
      expect(spl.ok).toBe(true);
      expect(spl.programId).toBe(SPL_TOKEN_2022_PROGRAM_ID);

      // Reject >128 UTF-8 byte memo (including multi-byte UTF-8)
      const memoOverflow = await plugin.methods.compileSolanaSpec({
        spec: {
          kind: 'fungible',
          name: 'Overflow',
          minting: { memo: 'é'.repeat(65) } // 130 UTF-8 bytes
        }
      });
      expect(memoOverflow.ok).toBe(false);
      if (!memoOverflow.ok) {
        expect(memoOverflow.error.code).toBe('ERR_SOLANA_MEMO_TOO_LONG');
      }

      // Reject CU limit > 1,400,000
      const cuOverflow = await plugin.methods.compileSolanaSpec({
        spec: { kind: 'fungible', name: 'High CU' },
        computeUnits: 2_000_000
      });
      expect(cuOverflow.ok).toBe(false);
      if (!cuOverflow.ok) {
        expect(cuOverflow.error.code).toBe('ERR_SOLANA_CU_LIMIT_EXCEEDED');
      }

      // Simulate state diff against mock wallet adapter without broadcasting
      const sim = await plugin.methods.simulateSolanaDiff({
        transaction: (spl.compiled as any).transaction
      });
      expect(sim.ok).toBe(true);
      if (sim.ok) {
        expect(sim.broadcasted).toBe(false);
        expect(sim.stateDiff.ledger).toBe('solana');
        expect(sim.solanaPreflight.unitsConsumed).toBe(120_000);
      }

      // Reject simulation when simulated CU exceeds budget
      const cuBudgetExceeded = await plugin.methods.simulateSolanaDiff({
        transaction: (spl.compiled as any).transaction,
        computeUnits: 50_000
      });
      expect(cuBudgetExceeded.ok).toBe(false);
      if (!cuBudgetExceeded.ok) {
        expect(cuBudgetExceeded.error.code).toBe('ERR_SOLANA_CU_BUDGET_EXCEEDED');
      }

      // Reject allowlist > 350 during simulation preflight
      const hugeAllowlistTx = {
        ledger: 'solana',
        collection: {
          collectionApprovals: [{ toListId: Array.from({ length: 351 }, () => SOLANA_PUBKEY).join(':') }]
        }
      };
      const recordExceeded = await plugin.methods.simulateSolanaDiff({ transaction: hugeAllowlistTx });
      expect(recordExceeded.ok).toBe(false);
      if (!recordExceeded.ok) {
        expect(recordExceeded.error.code).toBe('ERR_SOLANA_RECORD_CEILING');
      }
      expect(signAndSendMock).not.toHaveBeenCalled();
    });
  });

  describe('GOAT SDK Multi-Chain Plugin (goat-sdk.ts)', () => {
    it('supports cosmos and evm by default, blocks solana by default, and enables solana on opt-in', async () => {
      const defaultPlugin = new BitBadgesGoatPlugin();
      expect(defaultPlugin.supportsChain({ type: 'cosmos', chainId: 'bitbadges-1' })).toBe(true);
      expect(defaultPlugin.supportsChain({ type: 'evm', id: 8453 })).toBe(true);
      expect(defaultPlugin.supportsChain({ type: 'evm', id: 137 })).toBe(true);
      expect(defaultPlugin.supportsChain({ type: 'solana', cluster: 'mainnet-beta' })).toBe(false);
      expect(defaultPlugin.supportsChain({ type: 'sui' })).toBe(false);

      // Default plugin rejects Solana wallet execution with ERR_EXPERIMENTAL_SOLANA_DISABLED
      const solWallet: GoatWalletClient = {
        getAddress: () => SOLANA_PUBKEY,
        getChain: () => ({ type: 'solana', cluster: 'devnet' })
      };
      const defaultSolTools = Object.fromEntries(defaultPlugin.getTools(solWallet).map((t) => [t.name, t]));
      const blockedCompile = await defaultSolTools.bitbadges_compile_spec.execute({
        spec: { kind: 'fungible', name: 'Blocked GOAT Sol' }
      });
      expect(blockedCompile.ok).toBe(false);
      expect((blockedCompile.error as any).code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');

      const blockedTransfer = await defaultSolTools.bitbadges_prepare_transfer.execute({
        collectionId: '5',
        to: SOLANA_PUBKEY,
        amount: '100',
        tokenId: '1',
        signerApproved: false
      });
      expect(blockedTransfer.ok).toBe(false);
      expect((blockedTransfer.error as any).code).toBe('ERR_EXPERIMENTAL_SOLANA_DISABLED');

      // Opt-in via option or env var enables Solana chain support
      const optedInPlugin = new BitBadgesGoatPlugin({ experimentalSolana: true });
      expect(optedInPlugin.supportsChain({ type: 'solana', cluster: 'mainnet-beta' })).toBe(true);

      process.env.BITBADGES_EXPERIMENTAL_SOLANA = 'true';
      expect(defaultPlugin.supportsChain({ type: 'solana', cluster: 'mainnet-beta' })).toBe(true);
    });

    it('adapts EVM 0x wallets to bb1, Solana wallets to ledger=solana (when opted in), and Cosmos wallets natively', async () => {
      const plugin = new BitBadgesGoatPlugin({ experimentalSolana: true });

      // EVM wallet (Base 8453) -> auto-converts 0x to bb1 for Cosmos BitBadges compilation
      const evmWallet: GoatWalletClient = {
        getAddress: () => ETH_ADDR,
        getChain: () => ({ type: 'evm', id: 8453 })
      };
      const evmTools = Object.fromEntries(plugin.getTools(evmWallet).map((t) => [t.name, t]));
      const evmCompile = await evmTools.bitbadges_compile_spec.execute({
        spec: { kind: 'fungible', name: 'Base Interop Token' }
      });
      expect(evmCompile.ok).toBe(true);
      expect((evmCompile.compiled as any).ledger).toBe('cosmos');
      expect((evmCompile.compiled as any).collection.creator).toMatch(/^bb1/);

      const conv = await evmTools.bitbadges_convert_address.execute({ address: ETH_ADDR });
      expect(conv.ok).toBe(true);
      expect(conv.bitbadgesAddress).toMatch(/^bb1/);

      // Solana wallet -> defaults to ledger='solana'
      const solWallet: GoatWalletClient = {
        getAddress: () => SOLANA_PUBKEY,
        getChain: () => ({ type: 'solana', cluster: 'devnet' })
      };
      const solTools = Object.fromEntries(plugin.getTools(solWallet).map((t) => [t.name, t]));
      const solCompile = await solTools.bitbadges_compile_spec.execute({
        spec: { kind: 'fungible', name: 'Solana GOAT Token' }
      });
      expect(solCompile.ok).toBe(true);
      expect((solCompile.compiled as any).ledger).toBe('solana');

      const solTransfer = await solTools.bitbadges_prepare_transfer.execute({
        collectionId: '5',
        to: SOLANA_PUBKEY,
        amount: '100',
        tokenId: '1',
        signerApproved: false
      });
      expect(solTransfer.ok).toBe(true);
      expect(solTransfer.broadcasted).toBe(false);
      expect((solTransfer.transaction as any).ledger).toBe('solana');

      // Cosmos wallet
      const cosmosWallet: GoatWalletClient = {
        getAddress: () => COSMOS_ADDR,
        getChain: () => ({ type: 'cosmos', chainId: 'bitbadges-1' })
      };
      const cosmosTools = Object.fromEntries(plugin.getTools(cosmosWallet).map((t) => [t.name, t]));
      const cosmosTransfer = await cosmosTools.bitbadges_prepare_transfer.execute({
        collectionId: '9',
        to: ETH_ADDR,
        amount: '50',
        tokenId: '1',
        signerApproved: false
      });
      expect(cosmosTransfer.ok).toBe(true);
      expect(cosmosTransfer.broadcasted).toBe(false);
    });
  });
});
