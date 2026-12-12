/**
 * End-to-end Transaction Pipeline Round-Trip Integration Suite.
 *
 * Exercises EVERY standard builder (all 14 collection builders + 5 approval
 * builders + payment-request-v2) AND core Cosmos / GAMM / SendManager /
 * ManagerSplitter messages through the complete offline transaction stack:
 *
 *   validateTransaction
 *     -> encodeMsgFromJson
 *     -> proto toBinary() -> fromBinary() (deep equality + canonical bytes)
 *     -> convertProtoMessagesToAmino() -> AminoTypes.fromAmino()
 *     -> makeSignDoc() + createTransactionPayload()
 *     -> buildEIP712TypedData() -> hashTypedData()
 *     -> sign -> buildEip712TxRaw() -> verifyEip712Tx()
 *
 * Respects the 18-decimal `abadge` native denom (10^18, `10000000000abadge` gas price)
 * and post-v34 > 2^53 `accountNumber` & nanosecond `sequence` nonces.
 */

import type { Message } from '@bufbuild/protobuf';
import { Wallet, getBytes } from 'ethers';
import * as builders from '@/core/builders/index.js';
import { listStandardBuilders } from '@/core/builders/input-schemas.js';
import { buildPaymentRequestV2 } from '@/core/payment-requests-v2.js';
import { validateTransaction } from '@/core/validate.js';
import { convertToBitBadgesAddress } from '@/address-converter/converter.js';
import { encodeMsgFromJson } from '@/transactions/messages/fromJson.js';
import { createProtoMsg } from '@/transactions/messages/utils.js';
import { convertProtoMessagesToAmino, createStdFee } from '@/transactions/messages/transaction.js';
import { AminoTypes } from '@/transactions/amino/registry.js';
import { makeSignDoc, serializeSignDoc } from '@/transactions/messages/signDoc.js';
import { createTransactionPayload } from '@/transactions/messages/base.js';
import { buildEIP712TypedData } from '@/eip712/build.js';
import { hashTypedData } from '@/eip712/hash.js';
import { buildEip712TxRaw } from '@/eip712/broadcast.js';
import { verifyEip712Tx } from '@/eip712/verify.js';
import { MsgJoinPool, MsgSwapExactAmountIn } from '@/proto/gamm/v1beta1/tx_pb.js';
import { SwapAmountInRoute } from '@/proto/poolmanager/v1beta1/swap_route_pb.js';
import { MsgSendWithAliasRouting } from '@/proto/sendmanager/v1/tx_pb.js';
import { MsgCreateManagerSplitter } from '@/proto/managersplitter/tx_pb.js';
import { Coin } from '@/proto/cosmos/base/v1beta1/coin_pb.js';

const TEST_WALLET = new Wallet('0x' + 'ab'.repeat(32));
const SIGNER_BB = convertToBitBadgesAddress(TEST_WALLET.address);
const PEER_BB = 'bb1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zql3w7';
const VALIDATOR_BB = 'bbvaloper1xvenxvenxvenxvenxvenxvenxvenxven4t467a';
const PUBKEY_BYTES = getBytes(TEST_WALLET.signingKey.compressedPublicKey);
const PUBKEY_BASE64 = Buffer.from(PUBKEY_BYTES).toString('base64');

// 18-decimal abadge (10000000000abadge/gas), mainnet bitbadges-1 / EIP-155 50024, post-v34 > 2^53 account number
const COSMOS_CHAIN_ID = 'bitbadges-1';
const EIP155_CHAIN_ID = 50024;
const ACCOUNT_NUMBER = 11715262360359940575n;
const SEQUENCE = 1756500000000000123n;
const FEE = { amount: '3500000000000000', denom: 'abadge', gas: 350_000 }; // 350k gas @ 10000000000abadge/gas (0.0035 BADGE)
const MEMO = 'tx-round-trip-integration';

const SAFE_META_URI = 'ipfs://QmYwAPJzv5CZsnAzt8auVZRn5W3dS7n3L2r9mT7g8hK4pQ';

/**
 * Runs a proto Message through the full binary -> Amino -> SignDoc ->
 * TransactionPayload -> EIP-712 sign & verify pipeline.
 */
async function runFullProtoPipeline(protoMsg: Message, label: string): Promise<void> {
  // 1. Protobuf binary round-trip (deep equality + canonical wire bytes)
  const binary = protoMsg.toBinary();
  expect(binary.length).toBeGreaterThan(0);
  const decoded = protoMsg.getType().fromBinary(binary);
  expect(decoded.equals(protoMsg)).toBe(true);
  expect(Buffer.from(decoded.toBinary())).toEqual(Buffer.from(binary));

  // 2. Proto -> Amino -> fromAmino round-trip
  const wrapped = createProtoMsg(protoMsg);
  const aminoMsgs = convertProtoMessagesToAmino([wrapped]);
  expect(aminoMsgs).toHaveLength(1);
  expect(typeof aminoMsgs[0].type).toBe('string');
  expect(aminoMsgs[0].type.length).toBeGreaterThan(0);
  expect(aminoMsgs[0].value).toBeDefined();

  const roundTrippedFromAmino = AminoTypes.fromAmino(aminoMsgs[0]);
  expect(roundTrippedFromAmino.typeUrl).toBe(`/${protoMsg.getType().typeName}`);
  expect(roundTrippedFromAmino.value).toBeDefined();

  // 3. StdSignDoc construction & canonical serialization
  const stdFee = createStdFee(FEE.amount, FEE.denom, FEE.gas);
  const signDoc = makeSignDoc(aminoMsgs, stdFee, COSMOS_CHAIN_ID, MEMO, ACCOUNT_NUMBER, SEQUENCE);
  expect(signDoc.chain_id).toBe(COSMOS_CHAIN_ID);
  expect(signDoc.account_number).toBe(ACCOUNT_NUMBER.toString());
  expect(signDoc.sequence).toBe(SEQUENCE.toString());
  const signDocBytes = serializeSignDoc(signDoc);
  expect(signDocBytes.length).toBeGreaterThan(0);

  // 4. createTransactionPayload produces signDirect, legacyAmino, and eip712
  const payload = createTransactionPayload(
    {
      sender: {
        address: SIGNER_BB,
        accountNumber: ACCOUNT_NUMBER,
        sequence: SEQUENCE,
        publicKey: PUBKEY_BASE64,
        pubKeyType: 'ethsecp256k1'
      },
      memo: MEMO,
      fee: { amount: FEE.amount, denom: FEE.denom, gas: String(FEE.gas) }
    },
    [protoMsg]
  );
  expect(payload.signDirect).toBeDefined();
  expect(payload.legacyAmino).toBeDefined();
  expect(payload.legacyAmino?.signBytes).toBeTruthy();
  expect(payload.eip712).toBeDefined();

  // 5. EIP-712 typed-data -> hashTypedData -> sign -> buildEip712TxRaw -> verifyEip712Tx
  const typedData = buildEIP712TypedData({
    messages: [wrapped],
    cosmosChainId: COSMOS_CHAIN_ID,
    eip155ChainId: EIP155_CHAIN_ID,
    accountNumber: ACCOUNT_NUMBER,
    sequence: SEQUENCE,
    memo: MEMO,
    fee: FEE
  });
  expect(BigInt(typedData.domain.chainId)).toBe(BigInt(EIP155_CHAIN_ID));
  expect(typedData.message.account_number).toBe(ACCOUNT_NUMBER.toString());
  expect(typedData.message.sequence).toBe(SEQUENCE.toString());

  const digest = hashTypedData(typedData);
  expect(digest).toBeInstanceOf(Uint8Array);
  expect(digest.length).toBe(32);

  // Verify createTransactionPayload's eip712 hashes identically to buildEIP712TypedData
  expect(Buffer.from(hashTypedData(payload.eip712!))).toEqual(Buffer.from(digest));

  const sig = TEST_WALLET.signingKey.sign(digest).serialized;
  const txRaw = buildEip712TxRaw({
    messages: [wrapped],
    compressedPubKey: PUBKEY_BYTES,
    sequence: SEQUENCE,
    fee: FEE,
    memo: MEMO,
    signatureHex: sig
  });

  const verified = await verifyEip712Tx(txRaw.toBinary(), {
    cosmosChainId: COSMOS_CHAIN_ID,
    eip155ChainId: EIP155_CHAIN_ID,
    getAccountNumber: async (addr) => {
      expect(addr).toBe(SIGNER_BB);
      return ACCOUNT_NUMBER;
    }
  });
  if (verified.signer !== SIGNER_BB || verified.memo !== MEMO) {
    throw new Error(`${label}: verifyEip712Tx mismatch: ${JSON.stringify(verified)}`);
  }
}

describe('End-to-end Transaction Round-Trip Integration Pipeline', () => {
  const catalog = listStandardBuilders();

  describe('all standard builders (14 collection + 5 approval)', () => {
    it('discovers all 19 standard builders dynamically', () => {
      expect(catalog.length).toBe(19);
    });

    for (const entry of catalog) {
      it(`round-trips "${entry.id}" (${entry.builder}) through validate -> proto -> Amino -> SignDoc -> EIP-712 verify`, async () => {
        const fn = builders[entry.builder as keyof typeof builders] as (p: any) => any;
        const rawExample: Record<string, any> = JSON.parse(JSON.stringify(entry.example));
        // Replace placeholder example.com URI with real IPFS URI and set signer as creator where present
        if (typeof rawExample.uri === 'string') rawExample.uri = SAFE_META_URI;
        if (Array.isArray(rawExample.products)) {
          for (const p of rawExample.products) {
            if (typeof p.uri === 'string') p.uri = SAFE_META_URI;
          }
        }
        const rawMsg = fn(rawExample);
        // Serialize bigints -> decimal strings matching the canonical JSON boundary (same as standardBuilderTools)
        const msg = JSON.parse(JSON.stringify(rawMsg, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
        // Ensure creator is set to SIGNER_BB for realistic tx construction
        if (!msg.value.creator) msg.value.creator = SIGNER_BB;

        // 0. Validate transaction JSON
        const validation = validateTransaction({ messages: [msg] });
        if (!validation.valid) {
          throw new Error(`${entry.id}: validateTransaction issues: ${JSON.stringify(validation.issues, null, 2)}`);
        }

        // Encode JSON -> Proto Message
        const protoMsg = encodeMsgFromJson(msg);
        await runFullProtoPipeline(protoMsg, entry.id);
      });
    }
  });

  describe('payment-request-v2 (invoice & payment-link)', () => {
    it.each(['invoice', 'payment-link'] as const)(
      'round-trips payment-request-v2 (%s) through full pipeline',
      async (kind) => {
        const now = BigInt(Date.now());
        const msg = buildPaymentRequestV2({
          version: 2,
          kind,
          uri: SAFE_META_URI,
          obligations: [
            {
              id: 'inv-1',
              payer: kind === 'invoice' ? { kind: 'addresses', addresses: [PEER_BB] } : { kind: 'anyone' },
              payouts: [{ recipient: SIGNER_BB, denom: 'abadge', amount: '1000000000000000000' }], // 1 BADGE (18 decimals)
              startTime: (now + 1000n).toString(),
              endTime: (now + 86_400_000n).toString(),
              ...(kind === 'invoice' ? { requiredPayments: '1' } : {})
            }
          ]
        });
        msg.value.creator = SIGNER_BB;

        const validation = validateTransaction({ messages: [msg] });
        expect(validation.valid).toBe(true);

        const protoMsg = encodeMsgFromJson(msg);
        await runFullProtoPipeline(protoMsg, `payment-request-v2:${kind}`);
      }
    );
  });

  describe('core Cosmos, IBC, GAMM, SendManager, and ManagerSplitter messages', () => {
    const jsonEncodedMessages: Array<{ name: string; json: { typeUrl: string; value: Record<string, any> } }> = [
      {
        name: 'cosmos.bank.v1beta1.MsgSend',
        json: {
          typeUrl: '/cosmos.bank.v1beta1.MsgSend',
          value: {
            fromAddress: SIGNER_BB,
            toAddress: PEER_BB,
            amount: [{ denom: 'abadge', amount: '1500000000000000000' }]
          }
        }
      },
      {
        name: 'cosmos.staking.v1beta1.MsgDelegate',
        json: {
          typeUrl: '/cosmos.staking.v1beta1.MsgDelegate',
          value: {
            delegatorAddress: SIGNER_BB,
            validatorAddress: VALIDATOR_BB,
            amount: { denom: 'abadge', amount: '5000000000000000000' }
          }
        }
      },
      {
        name: 'cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
        json: {
          typeUrl: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
          value: {
            delegatorAddress: SIGNER_BB,
            validatorAddress: VALIDATOR_BB
          }
        }
      },
      {
        name: 'ibc.applications.transfer.v1.MsgTransfer',
        json: {
          typeUrl: '/ibc.applications.transfer.v1.MsgTransfer',
          value: {
            sourcePort: 'transfer',
            sourceChannel: 'channel-0',
            token: { denom: 'abadge', amount: '1000000000000000000' },
            sender: SIGNER_BB,
            receiver: 'osmo1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmcn030',
            timeoutTimestamp: '1900000000000000000',
            memo: 'ibc-roundtrip'
          }
        }
      }
    ];

    for (const tc of jsonEncodedMessages) {
      it(`round-trips ${tc.name} via encodeMsgFromJson -> full pipeline`, async () => {
        const protoMsg = encodeMsgFromJson(tc.json);
        await runFullProtoPipeline(protoMsg, tc.name);
      });
    }

    it('round-trips gamm.v1beta1.MsgSwapExactAmountIn through full pipeline', async () => {
      const msg = new MsgSwapExactAmountIn({
        sender: SIGNER_BB,
        routes: [new SwapAmountInRoute({ poolId: 1n, tokenOutDenom: 'ibc/usdc-denom' })],
        tokenIn: new Coin({ denom: 'abadge', amount: '1000000000000000000' }),
        tokenOutMinAmount: '500000'
      });
      await runFullProtoPipeline(msg, 'gamm.v1beta1.MsgSwapExactAmountIn');
    });

    it('round-trips gamm.v1beta1.MsgJoinPool through full pipeline', async () => {
      const msg = new MsgJoinPool({
        sender: SIGNER_BB,
        poolId: 1n,
        shareOutAmount: '1000000000000000000',
        tokenInMaxs: [
          new Coin({ denom: 'abadge', amount: '2000000000000000000' }),
          new Coin({ denom: 'ibc/usdc-denom', amount: '1000000' })
        ]
      });
      await runFullProtoPipeline(msg, 'gamm.v1beta1.MsgJoinPool');
    });

    it('round-trips sendmanager.v1.MsgSendWithAliasRouting through full pipeline', async () => {
      const msg = new MsgSendWithAliasRouting({
        fromAddress: SIGNER_BB,
        toAddress: PEER_BB,
        amount: [new Coin({ denom: 'abadge', amount: '1000000000000000000' })]
      });
      await runFullProtoPipeline(msg, 'sendmanager.v1.MsgSendWithAliasRouting');
    });

    it('round-trips managersplitter.MsgCreateManagerSplitter through full pipeline', async () => {
      const msg = new MsgCreateManagerSplitter({
        admin: SIGNER_BB
      });
      await runFullProtoPipeline(msg, 'managersplitter.MsgCreateManagerSplitter');
    });
  });
});
