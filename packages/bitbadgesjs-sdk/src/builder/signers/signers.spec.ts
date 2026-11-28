import {
  PolicyEnforcingSigner,
  AgentPolicyViolationError,
  OwsAgentSigner,
  TurnkeyAgentSigner,
  PrivyAgentSigner,
  buildScopedAuthzGrantMsg,
  buildAuthzRevokeMsg,
  ROLLING_24H_MS,
  type AgentSigner,
  type AgentSignRequest
} from './index.js';
import { compileSpec } from '../spec/index.js';
import { convertToBitBadgesAddress } from '../../address-converter/converter.js';

const ALICE_ETH = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const ALICE_BB = convertToBitBadgesAddress(ALICE_ETH);
const BOB_ETH = '0x000000000000000000000000000000000000dEaD';
const BOB_BB = convertToBitBadgesAddress(BOB_ETH);
const ATTACKER_ETH = '0x1111111111111111111111111111111111111111';

function createMockInnerSigner(delayMs = 0, shouldFail = false): AgentSigner & { calls: AgentSignRequest[] } {
  const calls: AgentSignRequest[] = [];
  return {
    provider: 'mock',
    calls,
    async getAddress() {
      return ALICE_BB;
    },
    async signAndBroadcast(req: AgentSignRequest) {
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      if (shouldFail) {
        throw new Error('broadcast failed');
      }
      calls.push(req);
      return {
        signerAddress: ALICE_BB,
        signature: 'sig_mock_ok',
        txHash: '0xtxhash',
        signedMessages: req.messages,
        provider: 'mock',
        signedAtMs: Date.now()
      };
    }
  };
}

describe('Policy-Governed AgentSigner, Adapters & Cosmos x/authz (BB-372)', () => {
  describe('PolicyEnforcingSigner guardrails & adversarial bypass tests', () => {
    it('enforces maxSpendPerTx with exact BigInt precision (above Number.MAX_SAFE_INTEGER)', async () => {
      const inner = createMockInnerSigner();
      const cap = '9007199254740993000000'; // > Number.MAX_SAFE_INTEGER
      const signer = new PolicyEnforcingSigner(inner, { maxSpendPerTx: cap });

      // Exactly at cap -> allowed
      await expect(
        signer.signAndBroadcast({
          messages: [
            {
              typeUrl: '/cosmos.bank.v1beta1.MsgSend',
              value: { toAddress: BOB_BB, amount: [{ denom: 'ubadge', amount: cap }] }
            }
          ]
        })
      ).resolves.toMatchObject({ signature: 'sig_mock_ok' });

      // Cap + 1 -> blocked! (float arithmetic would fail to distinguish cap vs cap + 1)
      const capPlusOne = (BigInt(cap) + 1n).toString();
      await expect(
        signer.signAndBroadcast({
          messages: [
            {
              typeUrl: '/cosmos.bank.v1beta1.MsgSend',
              value: { toAddress: BOB_BB, amount: [{ denom: 'ubadge', amount: capPlusOne }] }
            }
          ]
        })
      ).rejects.toMatchObject({ code: 'ERR_MAX_SPEND_PER_TX_EXCEEDED' });
    });

    it('enforces rolling 24h cumulative spend limit, concurrent race protection, and rollback on failure', async () => {
      let now = 1_750_000_000_000;
      const inner = createMockInnerSigner(20);
      const signer = new PolicyEnforcingSigner(inner, {
        maxSpendPerTx: '600',
        maxSpendPer24h: '1000',
        now: () => now
      });

      const mkTx = (amount: string): AgentSignRequest => ({
        messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { toAddress: BOB_BB, amount: [{ denom: 'uusdc', amount }] } }]
      });

      // Concurrent TOCTOU race: two 600-unit txs simultaneously against a 1000-unit 24h cap -> second MUST fail!
      const [r1, r2] = await Promise.allSettled([signer.signAndBroadcast(mkTx('600')), signer.signAndBroadcast(mkTx('600'))]);
      expect(r1.status).toBe('fulfilled');
      expect(r2.status).toBe('rejected');
      expect((r2 as PromiseRejectedResult).reason.code).toBe('ERR_MAX_SPEND_PER_24H_EXCEEDED');
      expect(signer.getSpentInLast24h(now)).toBe(600n);

      // 400 more fits right at 1000
      await expect(signer.signAndBroadcast(mkTx('400'))).resolves.toBeDefined();
      expect(signer.getSpentInLast24h(now)).toBe(1000n);

      // Even 1 more unit is blocked
      await expect(signer.signAndBroadcast(mkTx('1'))).rejects.toMatchObject({ code: 'ERR_MAX_SPEND_PER_24H_EXCEEDED' });

      // Advance clock past 24h rolling window -> budget resets
      now += ROLLING_24H_MS + 1;
      expect(signer.getSpentInLast24h(now)).toBe(0n);
      await expect(signer.signAndBroadcast(mkTx('500'))).resolves.toBeDefined();

      // Rollback on inner broadcast failure must NOT leak reserved 24h spend
      const failingInner = createMockInnerSigner(0, true);
      const failSigner = new PolicyEnforcingSigner(failingInner, { maxSpendPer24h: '500', now: () => now });
      await expect(failSigner.signAndBroadcast(mkTx('500'))).rejects.toThrow('broadcast failed');
      expect(failSigner.getSpentInLast24h(now)).toBe(0n);
    });

    it('blocks negative spend, float spend, hidden embedded spend, disallowed msgType, disallowed collectionId, and disallowed recipient', async () => {
      const inner = createMockInnerSigner();
      const allowedMsgTypeUrls = ['/tokenization.MsgTransferTokens', '/cosmos.bank.v1beta1.MsgSend'];
      const allowedRecipients = [BOB_ETH]; // configured as 0x, must match canonical bb1 too!
      const allowedCollectionIds = ['42'];

      const signer = new PolicyEnforcingSigner(inner, {
        maxSpendPerTx: '100',
        allowedMsgTypeUrls,
        allowedCollectionIds,
        allowedRecipients
      });

      // Mutating original arrays after construction must NOT bypass policy
      allowedMsgTypeUrls.push('/cosmos.staking.v1beta1.MsgDelegate');
      allowedRecipients.push(ATTACKER_ETH);
      allowedCollectionIds.push('999');

      // Negative spend
      await expect(
        signer.signAndBroadcast({
          messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { toAddress: BOB_BB }, spendAmount: '-10' }]
        })
      ).rejects.toMatchObject({ code: 'ERR_INVALID_SPEND_AMOUNT' });

      // Float spend
      await expect(
        signer.signAndBroadcast({
          messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { toAddress: BOB_BB }, spendAmount: '12.5' }]
        })
      ).rejects.toMatchObject({ code: 'ERR_INVALID_SPEND_AMOUNT' });

      // Hidden higher embedded spend masked by small spendAmount
      await expect(
        signer.signAndBroadcast({
          messages: [
            {
              typeUrl: '/cosmos.bank.v1beta1.MsgSend',
              spendAmount: '1',
              value: { toAddress: BOB_BB, amount: [{ denom: 'uusdc', amount: '500' }] }
            }
          ]
        })
      ).rejects.toMatchObject({ code: 'ERR_MAX_SPEND_PER_TX_EXCEEDED' });

      // Disallowed msgType
      await expect(
        signer.signAndBroadcast({
          messages: [{ typeUrl: '/cosmos.staking.v1beta1.MsgDelegate', value: {} }]
        })
      ).rejects.toMatchObject({ code: 'ERR_DISALLOWED_MSG_TYPE' });

      // Disallowed collectionId
      await expect(
        signer.signAndBroadcast({
          messages: [{ typeUrl: '/tokenization.MsgTransferTokens', value: { collectionId: '999', transfers: [{ toAddresses: [BOB_BB] }] } }]
        })
      ).rejects.toMatchObject({ code: 'ERR_DISALLOWED_COLLECTION_ID' });

      // Disallowed recipient smuggled alongside allowed recipient in BitBadges MsgTransferTokens
      await expect(
        signer.signAndBroadcast({
          messages: [
            {
              typeUrl: '/tokenization.MsgTransferTokens',
              value: {
                collectionId: '42',
                transfers: [{ toAddresses: [BOB_BB, ATTACKER_ETH], balances: [{ amount: '10' }] }]
              }
            }
          ]
        })
      ).rejects.toMatchObject({ code: 'ERR_DISALLOWED_RECIPIENT' });

      // Compliant tx with canonical bb1 equivalent of allowed 0x recipient -> succeeds!
      await expect(
        signer.signAndBroadcast({
          messages: [
            {
              typeUrl: '/tokenization.MsgTransferTokens',
              value: {
                collectionId: '42',
                transfers: [{ toAddresses: [BOB_BB], balances: [{ amount: '10' }] }]
              }
            }
          ]
        })
      ).resolves.toMatchObject({ signature: 'sig_mock_ok' });

      // MsgMultiSend and nested MsgExec smuggling attempts MUST be caught!
      const multiSigner = new PolicyEnforcingSigner(inner, {
        maxSpendPerTx: '100',
        allowedMsgTypeUrls: ['/cosmos.bank.v1beta1.MsgMultiSend', '/cosmos.authz.v1beta1.MsgExec', '/cosmos.bank.v1beta1.MsgSend'],
        allowedRecipients: [BOB_ETH]
      });
      await expect(
        multiSigner.signAndBroadcast({
          messages: [
            {
              typeUrl: '/cosmos.bank.v1beta1.MsgMultiSend',
              value: {
                inputs: [{ address: ALICE_BB, coins: [{ denom: 'uusdc', amount: '200' }] }],
                outputs: [{ address: BOB_BB, coins: [{ denom: 'uusdc', amount: '200' }] }]
              }
            }
          ]
        })
      ).rejects.toMatchObject({ code: 'ERR_MAX_SPEND_PER_TX_EXCEEDED' });

      await expect(
        multiSigner.signAndBroadcast({
          messages: [
            {
              typeUrl: '/cosmos.authz.v1beta1.MsgExec',
              value: {
                msgs: [
                  {
                    typeUrl: '/cosmos.bank.v1beta1.MsgSend',
                    value: { toAddress: ATTACKER_ETH, amount: [{ denom: 'uusdc', amount: '10' }] }
                  }
                ]
              }
            }
          ]
        })
      ).rejects.toMatchObject({ code: 'ERR_DISALLOWED_RECIPIENT' });
    });

    it('enforces requireHumanApprovalAbove with optional custom verifier', async () => {
      const inner = createMockInnerSigner();
      const signer = new PolicyEnforcingSigner(inner, {
        maxSpendPerTx: '1000',
        requireHumanApprovalAbove: '100',
        verifyHumanApproval: (a) => a.approvalId.startsWith('hum-')
      });

      const tx: AgentSignRequest = {
        messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { toAddress: BOB_BB, amount: [{ denom: 'uusdc', amount: '250' }] } }]
      };

      await expect(signer.signAndBroadcast(tx)).rejects.toMatchObject({ code: 'ERR_HUMAN_APPROVAL_REQUIRED' });
      await expect(
        signer.signAndBroadcast({ ...tx, humanApproval: { approvedBy: 'alice', approvalId: 'bad-1', approvedAtMs: Date.now() } })
      ).rejects.toMatchObject({ code: 'ERR_HUMAN_APPROVAL_INVALID' });
      await expect(
        signer.signAndBroadcast({ ...tx, humanApproval: { approvedBy: 'alice', approvalId: 'hum-42', approvedAtMs: Date.now() } })
      ).resolves.toMatchObject({ signature: 'sig_mock_ok' });
    });
  });

  describe('Mock-tested OWS, Turnkey, and Privy adapters', () => {
    it('wraps OwsAgentSigner, TurnkeyAgentSigner, and PrivyAgentSigner cleanly with PolicyEnforcingSigner', async () => {
      const ows = new PolicyEnforcingSigner(
        new OwsAgentSigner({
          address: ALICE_BB,
          walletId: 'ows-wallet-1',
          transport: {
            signAndBroadcast: async () => ({ signature: 'ows-sig', txHash: 'ows-tx' })
          }
        }),
        { maxSpendPerTx: '500' }
      );

      const turnkey = new PolicyEnforcingSigner(
        new TurnkeyAgentSigner({
          address: ALICE_BB,
          organizationId: 'org-1',
          signWith: 'pk-1',
          client: {
            signTransaction: async () => ({ signedTransaction: 'tk-sig', txHash: 'tk-tx' })
          }
        }),
        { maxSpendPerTx: '500' }
      );

      const privy = new PolicyEnforcingSigner(
        new PrivyAgentSigner({
          address: ALICE_BB,
          appId: 'app-1',
          walletId: 'privy-w-1',
          client: {
            signAndSendTransaction: async () => ({ signature: 'privy-sig', hash: 'privy-tx' })
          }
        }),
        { maxSpendPerTx: '500' }
      );

      const req: AgentSignRequest = {
        messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { toAddress: BOB_BB, amount: [{ denom: 'uusdc', amount: '100' }] } }]
      };

      expect(await ows.signAndBroadcast(req)).toMatchObject({ provider: 'ows', signature: 'ows-sig', txHash: 'ows-tx' });
      expect(await turnkey.signAndBroadcast(req)).toMatchObject({ provider: 'turnkey', signature: 'tk-sig', txHash: 'tk-tx' });
      expect(await privy.signAndBroadcast(req)).toMatchObject({ provider: 'privy', signature: 'privy-sig', txHash: 'privy-tx' });
    });
  });

  describe('Scoped Cosmos x/authz Grant & Revoke Builders + Agent Wallet Integration', () => {
    it('builds canonical MsgGrant (GenericAuthorization & SendAuthorization) and MsgRevoke with mandatory finite expiration', () => {
      const nowMs = 1_750_000_000_000;
      const expMs = nowMs + 86_400_000;

      const genericGrant = buildScopedAuthzGrantMsg({
        granter: ALICE_ETH,
        grantee: BOB_ETH,
        msgTypeUrl: '/tokenization.MsgTransferTokens',
        expirationMs: expMs,
        nowMs
      });
      expect(genericGrant.typeUrl).toBe('/cosmos.authz.v1beta1.MsgGrant');
      expect(genericGrant.value.granter).toBe(ALICE_BB);
      expect(genericGrant.value.grantee).toBe(BOB_BB);
      expect(genericGrant.value.grant.authorization.typeUrl).toBe('/cosmos.authz.v1beta1.GenericAuthorization');
      expect(genericGrant.value.grant.expiration).toBe(new Date(expMs).toISOString());

      const sendGrant = buildScopedAuthzGrantMsg({
        granter: ALICE_BB,
        grantee: BOB_BB,
        msgTypeUrl: '/cosmos.bank.v1beta1.MsgSend',
        expirationMs: expMs,
        spendLimit: [{ denom: 'uusdc', amount: 5000000n }],
        allowList: [BOB_ETH],
        nowMs
      });
      expect(sendGrant.value.grant.authorization.typeUrl).toBe('/cosmos.bank.v1beta1.SendAuthorization');
      if (sendGrant.value.grant.authorization.typeUrl === '/cosmos.bank.v1beta1.SendAuthorization') {
        expect(sendGrant.value.grant.authorization.value.spendLimit).toEqual([{ denom: 'uusdc', amount: '5000000' }]);
        expect(sendGrant.value.grant.authorization.value.allowList).toEqual([BOB_BB]);
      }

      const revoke = buildAuthzRevokeMsg({
        granter: ALICE_ETH,
        grantee: BOB_ETH,
        msgTypeUrl: '/tokenization.MsgTransferTokens'
      });
      expect(revoke).toEqual({
        typeUrl: '/cosmos.authz.v1beta1.MsgRevoke',
        value: {
          granter: ALICE_BB,
          grantee: BOB_BB,
          msgTypeUrl: '/tokenization.MsgTransferTokens'
        }
      });

      // Adversarial rejections: expired grant, infinite grant, wildcard msgTypeUrl, self-grant
      expect(() =>
        buildScopedAuthzGrantMsg({ granter: ALICE_BB, grantee: BOB_BB, msgTypeUrl: '/tokenization.MsgTransferTokens', expirationMs: nowMs - 1, nowMs })
      ).toThrow(/future/i);
      expect(() =>
        buildScopedAuthzGrantMsg({ granter: ALICE_BB, grantee: BOB_BB, msgTypeUrl: '/tokenization.MsgTransferTokens', expirationMs: Number.POSITIVE_INFINITY, nowMs })
      ).toThrow(/finite/i);
      expect(() =>
        buildScopedAuthzGrantMsg({ granter: ALICE_BB, grantee: BOB_BB, msgTypeUrl: '/tokenization.*', expirationMs: expMs, nowMs })
      ).toThrow(/wildcard/i);
      expect(() =>
        buildScopedAuthzGrantMsg({ granter: ALICE_BB, grantee: ALICE_ETH, msgTypeUrl: '/tokenization.MsgTransferTokens', expirationMs: expMs, nowMs })
      ).toThrow(/distinct/i);

      // Pair with agent_wallet spec invariant check
      const badWallet = compileSpec({
        kind: 'agent_wallet',
        creator: ALICE_ETH,
        name: 'Unsafe Agent Wallet',
        mutability: 'manager_controlled'
      });
      expect(badWallet.ok).toBe(false);
      if (!badWallet.ok) {
        expect(badWallet.diagnostics.some((d) => d.code === 'ERR_AGENT_WALLET_MUST_FREEZE_APPROVALS')).toBe(true);
      }
      expect(AgentPolicyViolationError).toBeDefined();
    });
  });
});
