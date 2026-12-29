import { BigIntify } from '@/common/string-numbers.js';
import { BalanceArray } from './balances.js';
import type { iBalance } from '@/interfaces/types/core.js';
import type { NumberType } from '@/common/string-numbers.js';

/**
 * A single event from Cosmos SDK simulation.
 *
 * @category Simulation
 */
export interface SimulationEvent {
  type: string;
  attributes: { key: string; value: string }[];
}

/**
 * A coin (native token) transfer event parsed from simulation.
 *
 * @category Simulation
 */
export interface CoinTransferEvent {
  from: string;
  to: string;
  amount: bigint;
  denom: string;
  isProtocolFee: boolean;
}

/**
 * A badge transfer event parsed from simulation.
 *
 * @category Simulation
 */
export interface BadgeTransferEvent {
  from: string;
  to: string;
  balances: BalanceArray<bigint>;
  collectionId: string;
}

/**
 * An IBC transfer event parsed from transaction messages.
 *
 * @category Simulation
 */
export interface IbcTransferEvent {
  from: string;
  to: string;
  amount: bigint;
  denom: string;
  sourcePort: string;
  sourceChannel: string;
  receiver: string;
}

/**
 * All parsed events from a simulation.
 *
 * @category Simulation
 */
export interface ParsedSimulationEvents {
  coinTransferEvents: CoinTransferEvent[];
  badgeTransferEvents: BadgeTransferEvent[];
  ibcTransferEvents: IbcTransferEvent[];
}

/**
 * Info about a transaction message, used for IBC transfer detection.
 *
 * @category Simulation
 */
export interface TxMessageInfo {
  type: string;
  msg: Record<string, unknown>;
}

/**
 * Net balance changes per address from a simulation.
 * - coinChanges: address -> denom -> amount (positive = received, negative = sent)
 * - badgeChanges: address -> collectionId -> balances
 *
 * @category Simulation
 */
export interface NetBalanceChanges {
  coinChanges: Record<string, Record<string, bigint>>;
  badgeChanges: Record<string, Record<string, BalanceArray<bigint>>>;
}

/**
 * Splits a Cosmos SDK amount+denom string (e.g. "100ubadge") into numeric amount and denom.
 * Handles the edge case of EVM addresses starting with "0x" embedded in denom strings.
 *
 * @internal
 */
function splitAmountDenom(amountStr: string): { amount: bigint; denom: string } {
  let denomStartIdx = -1;
  for (let i = 0; i < amountStr.length; i++) {
    if (isNaN(Number(amountStr[i]))) {
      denomStartIdx = i;
      break;
    }
  }

  if (denomStartIdx < 0) {
    // Entire string is numeric — no denom
    return { amount: BigIntify(amountStr), denom: '' };
  }

  // Special handling for EVM contract addresses starting with "0x"
  if (denomStartIdx > 0 && amountStr[denomStartIdx]?.toLowerCase() === 'x') {
    const charBeforeX = amountStr[denomStartIdx - 1];
    if (charBeforeX === '0') {
      denomStartIdx = denomStartIdx - 1;
    }
  }

  const denom = amountStr.slice(denomStartIdx);
  const numStr = amountStr.slice(0, denomStartIdx);

  return { amount: BigIntify(numStr), denom };
}

/**
 * Parses raw Cosmos SDK simulation events into structured transfer events.
 *
 * Extracts:
 * - Coin transfers from `transfer`, `delegate`, `redelegate` events
 * - Badge transfers from `usedApprovalDetails` events
 * - Mint/burn synthetic transfers from `burn`/`coinbase` events
 * - Protocol fee detection from `usedApprovalDetails` coinTransfers attribute
 * - IBC transfers from transaction message info (MsgTransfer)
 *
 * @param events - Raw events from Cosmos SDK simulation response
 * @param txsInfo - Transaction message info array (used for IBC transfer detection)
 * @returns Parsed simulation events grouped by type
 *
 * @category Simulation
 */
function encodeProtocolFeeKeyPart(v: string): string {
  return `${v.length}:${v}`;
}

export function parseSimulationEvents(
  events: SimulationEvent[],
  txsInfo: TxMessageInfo[]
): ParsedSimulationEvents {
  const coinTransferEvents: CoinTransferEvent[] = [];

  // Pre-index protocol fee entries from usedApprovalDetails into O(1) lookup sets
  // preserving exact matching semantics:
  //   x.fullAmountString === rawAmount && x.isProtocolFee && x.from === sender && (x.to === recipient || x.to === 'community_pool')
  const exactProtocolFeeKeys = new Set<string>();
  const communityPoolProtocolFeeKeys = new Set<string>();

  for (let ei = 0; ei < events.length; ei++) {
    const event = events[ei];
    if (event.type !== 'usedApprovalDetails') continue;

    let coinTransfersStr: string | undefined;
    const attrs = event.attributes;
    // complexity-ok: single pass over event attributes stopping at first match
    for (let ai = 0; ai < attrs.length; ai++) {
      if (attrs[ai].key === 'coinTransfers') {
        coinTransfersStr = attrs[ai].value;
        break;
      }
    }

    const coinTransfers = JSON.parse(coinTransfersStr && coinTransfersStr !== 'null' ? coinTransfersStr : '[]') as Array<{
      From: string;
      To: string;
      Amount: string;
      Denom: string;
      IsProtocolFee: boolean;
    }>;

    for (let ci = 0; ci < coinTransfers.length; ci++) {
      const x = coinTransfers[ci];
      // Preserve exact BigIntify validation side-effect (even on non-protocol-fee rows)
      BigIntify(x.Amount);
      if (!x.IsProtocolFee) continue;
      const fullAmountString = `${x.Amount.toString().trim()}${x.Denom}`;
      const fromEnc = encodeProtocolFeeKeyPart(x.From);
      const amtEnc = encodeProtocolFeeKeyPart(fullAmountString);
      if (x.To === 'community_pool') {
        communityPoolProtocolFeeKeys.add(`${fromEnc}|${amtEnc}`);
      } else {
        exactProtocolFeeKeys.add(`${fromEnc}|${encodeProtocolFeeKeyPart(x.To)}|${amtEnc}`);
      }
    }
  }

  // Map event types to their sender/recipient attribute keys
  const typeToFields: Record<string, [string, string]> = {
    transfer: ['sender', 'recipient'],
    delegate: ['delegator', 'validator'],
    redelegate: ['validator', 'delegator']
  };

  // Process transfer / delegate / redelegate events
  for (let ei = 0; ei < events.length; ei++) {
    const event = events[ei];
    const fields = typeToFields[event.type];
    if (!fields) continue;

    const senderKey = fields[0];
    const recipientKey = fields[1];
    let amounts: string | undefined;
    let sender: string | undefined;
    let recipient: string | undefined;
    const attrs = event.attributes;
    // complexity-ok: single pass over event attributes preserving first-match semantics
    for (let ai = 0; ai < attrs.length; ai++) {
      const attr = attrs[ai];
      const key = attr.key;
      if (amounts === undefined && key === 'amount') {
        amounts = attr.value;
      } else if (sender === undefined && key === senderKey) {
        sender = attr.value;
      } else if (recipient === undefined && key === recipientKey) {
        recipient = attr.value;
      }
    }

    if (!amounts || !sender || !recipient) continue;
    const hasFeeChecks = exactProtocolFeeKeys.size > 0 || communityPoolProtocolFeeKeys.size > 0;
    const senderEnc = hasFeeChecks ? encodeProtocolFeeKeyPart(sender) : '';
    const recipientEnc = exactProtocolFeeKeys.size > 0 ? encodeProtocolFeeKeyPart(recipient) : '';

    const allAmounts = amounts.split(',');
    for (let ri = 0; ri < allAmounts.length; ri++) {
      const rawAmount = allAmounts[ri];
      if (!rawAmount) continue;

      let isProtocolFee = false;
      if (hasFeeChecks) {
        const amtEnc = encodeProtocolFeeKeyPart(rawAmount);
        if (
          (communityPoolProtocolFeeKeys.size > 0 && communityPoolProtocolFeeKeys.has(`${senderEnc}|${amtEnc}`)) ||
          (exactProtocolFeeKeys.size > 0 && exactProtocolFeeKeys.has(`${senderEnc}|${recipientEnc}|${amtEnc}`))
        ) {
          isProtocolFee = true;
        }
      }

      const { amount, denom } = splitAmountDenom(rawAmount);

      coinTransferEvents.push({
        from: sender,
        to: recipient,
        amount,
        denom,
        isProtocolFee
      });
    }
  }

  // Process IBC transfers from message info (MsgTransfer) and simulation events (ibc_transfer).
  // We detect these first so we can suppress the corresponding IBC voucher burns below.
  const ibcTransferEvents: IbcTransferEvent[] = [];
  for (const tx of txsInfo) {
    if (tx.type === 'MsgTransfer') {
      const msg = tx.msg as Record<string, any>;
      if (msg.token && msg.sender && msg.receiver) {
        ibcTransferEvents.push({
          from: msg.sender as string,
          to: 'IBC Transfer',
          amount: BigIntify(msg.token.amount),
          denom: msg.token.denom as string,
          sourcePort: (msg.sourcePort || msg.source_port || '') as string,
          sourceChannel: (msg.sourceChannel || msg.source_channel || '') as string,
          receiver: msg.receiver as string
        });
      }
    }
  }

  // Also detect IBC transfers from simulation events (covers composite msgs like SwapExactAmountInWithIBCTransfer)
  if (ibcTransferEvents.length === 0) {
    // Pre-index send_packet events by msg_index (first-match wins, including undefined msg_index) in O(S * K)
    const packetByMsgIndex = new Map<string | undefined, { sourcePort: string; sourceChannel: string }>();
    for (let ei = 0; ei < events.length; ei++) {
      const event = events[ei];
      if (event.type !== 'send_packet') continue;
      let msgIndex: string | undefined;
      let sourcePort: string | undefined;
      let sourceChannel: string | undefined;
      const attrs = event.attributes;
      // complexity-ok: single pass over send_packet attributes preserving first-match semantics
      for (let ai = 0; ai < attrs.length; ai++) {
        const attr = attrs[ai];
        const key = attr.key;
        if (msgIndex === undefined && key === 'msg_index') {
          msgIndex = attr.value;
        } else if (sourcePort === undefined && key === 'packet_src_port') {
          sourcePort = attr.value;
        } else if (sourceChannel === undefined && key === 'packet_src_channel') {
          sourceChannel = attr.value;
        }
      }
      if (!packetByMsgIndex.has(msgIndex)) {
        packetByMsgIndex.set(msgIndex, {
          sourcePort: sourcePort ?? '',
          sourceChannel: sourceChannel ?? ''
        });
      }
    }

    for (let ei = 0; ei < events.length; ei++) {
      const event = events[ei];
      if (event.type !== 'ibc_transfer') continue;

      let sender: string | undefined;
      let receiver: string | undefined;
      let denom: string | undefined;
      let amountStr: string | undefined;
      let msgIndex: string | undefined;
      const attrs = event.attributes;
      // complexity-ok: single pass over ibc_transfer attributes preserving first-match semantics
      for (let ai = 0; ai < attrs.length; ai++) {
        const attr = attrs[ai];
        const key = attr.key;
        if (sender === undefined && key === 'sender') {
          sender = attr.value;
        } else if (receiver === undefined && key === 'receiver') {
          receiver = attr.value;
        } else if (denom === undefined && key === 'denom') {
          denom = attr.value;
        } else if (amountStr === undefined && key === 'amount') {
          amountStr = attr.value;
        } else if (msgIndex === undefined && key === 'msg_index') {
          msgIndex = attr.value;
        }
      }

      if (sender && receiver && denom && amountStr) {
        const matchingPacket = packetByMsgIndex.get(msgIndex);

        ibcTransferEvents.push({
          from: sender,
          to: 'IBC Transfer',
          amount: BigIntify(amountStr),
          denom,
          sourcePort: matchingPacket?.sourcePort ?? '',
          sourceChannel: matchingPacket?.sourceChannel ?? '',
          receiver
        });
      }
    }
  }

  // Build a set of IBC burn keys to suppress (IBC voucher burns use ibc/ hash denoms
  // while ibc_transfer events use path form, so we match on amount only + ibc/ prefix)
  const ibcBurnAmounts = new Set<string>();
  for (const ibc of ibcTransferEvents) {
    if (ibc.amount > 0n) {
      ibcBurnAmounts.add(ibc.amount.toString());
    }
  }

  // Process burn / coinbase (mint) events, suppressing IBC voucher burns
  for (let ei = 0; ei < events.length; ei++) {
    const event = events[ei];
    if (event.type !== 'burn' && event.type !== 'coinbase') continue;

    let burner: string | undefined;
    let minter: string | undefined;
    let rawAmount: string | undefined;
    const attrs = event.attributes;
    // complexity-ok: single pass over burn/coinbase attributes preserving first-match semantics
    for (let ai = 0; ai < attrs.length; ai++) {
      const attr = attrs[ai];
      const key = attr.key;
      if (burner === undefined && key === 'burner') {
        burner = attr.value;
      } else if (minter === undefined && key === 'minter') {
        minter = attr.value;
      } else if (rawAmount === undefined && key === 'amount') {
        rawAmount = attr.value;
      }
    }

    const actor = burner || minter;
    const destination = event.type === 'burn' ? 'Burn' : 'Mint';

    if (actor && rawAmount) {
      const { amount, denom } = splitAmountDenom(rawAmount);

      // Skip burns that are IBC voucher burns (already captured as IBC transfers)
      if (event.type === 'burn' && denom.startsWith('ibc/') && ibcBurnAmounts.has(amount.toString())) {
        ibcBurnAmounts.delete(amount.toString());
        continue;
      }

      coinTransferEvents.push({
        from: event.type === 'burn' ? actor : destination,
        to: event.type === 'burn' ? destination : actor,
        amount,
        denom,
        isProtocolFee: false
      });
    }
  }

  // Process badge transfer events from usedApprovalDetails
  const badgeTransferEvents: BadgeTransferEvent[] = [];
  for (let ei = 0; ei < events.length; ei++) {
    const event = events[ei];
    if (event.type !== 'usedApprovalDetails') continue;

    let from: string | undefined;
    let to: string | undefined;
    let collectionId: string | undefined;
    let balancesStr: string | undefined;
    const attrs = event.attributes;
    // complexity-ok: single pass over usedApprovalDetails attributes preserving first-match semantics
    for (let ai = 0; ai < attrs.length; ai++) {
      const attr = attrs[ai];
      const key = attr.key;
      if (from === undefined && key === 'from') {
        from = attr.value;
      } else if (to === undefined && key === 'to') {
        to = attr.value;
      } else if (collectionId === undefined && key === 'collectionId') {
        collectionId = attr.value;
      } else if (balancesStr === undefined && key === 'balances') {
        balancesStr = attr.value;
      }
    }

    const balancesObj = JSON.parse(balancesStr && balancesStr !== 'null' ? balancesStr : '[]') as iBalance<bigint>[];

    badgeTransferEvents.push({
      from: from ?? '',
      to: to ?? '',
      balances: BalanceArray.From(balancesObj).convert(BigIntify),
      collectionId: collectionId ?? ''
    });
  }

  return { coinTransferEvents, badgeTransferEvents, ibcTransferEvents };
}

/**
 * Calculates net balance changes per address from parsed simulation events.
 *
 * Aggregates all coin and badge transfers to produce a net view:
 * - Coins sent appear as negative amounts, coins received as positive
 * - Badge balances are subtracted from senders and added to receivers
 * - Optionally includes the transaction fee as a deduction from the signer
 *
 * Special addresses "Mint", "Burn", "Network Fee", and "Protocol Fee" are preserved as-is.
 *
 * @param parsed - Parsed simulation events from `parseSimulationEvents`
 * @param fee - Optional transaction fee to include as a deduction
 * @param signerAddress - The signer's address (fee is deducted from this address)
 * @returns Net balance changes per address
 *
 * @category Simulation
 */
export function calculateNetChanges(
  parsed: ParsedSimulationEvents,
  fee?: { amount: string; denom: string },
  signerAddress?: string
): NetBalanceChanges {
  const coinChanges: Map<string, Map<string, bigint>> = new Map();
  const badgeChanges: Map<string, Map<string, BalanceArray<bigint>>> = new Map();

  // Helper to ensure nested map entries exist (avoids prototype pollution with dynamic keys)
  const ensureCoinEntry = (addr: string, denom: string) => {
    if (!coinChanges.has(addr)) coinChanges.set(addr, new Map());
    const addrMap = coinChanges.get(addr)!;
    if (!addrMap.has(denom)) addrMap.set(denom, 0n);
  };

  // Add fee deduction if provided
  if (fee && signerAddress) {
    const feeAmount = BigIntify(fee.amount);
    const feeDenom = fee.denom || 'ubadge';

    ensureCoinEntry(signerAddress, feeDenom);
    coinChanges.get(signerAddress)!.set(feeDenom, coinChanges.get(signerAddress)!.get(feeDenom)! - feeAmount);

    ensureCoinEntry('Network Fee', feeDenom);
    coinChanges.get('Network Fee')!.set(feeDenom, coinChanges.get('Network Fee')!.get(feeDenom)! + feeAmount);
  }

  // Known fee collector addresses. We only filter transfers TO these when
  // the caller explicitly passed `fee` + `signerAddress` above — in that
  // case the fee is already represented as "Network Fee" and we'd
  // double-count by also aggregating the raw fee-collector transfer.
  // When no fee arg is provided (the standalone/auto simulate path), the
  // chain event IS the only signal we have, so include it like any other
  // transfer — otherwise `coinChanges` ends up empty and the UI prints
  // "No net balance changes detected." while the Transfers section below
  // shows the fee transfer. That contradiction was bug #2.
  const FEE_COLLECTOR_ADDRESSES = new Set([
    'bb17xpfvakm2amg962yls6f84z3kell8c5lnytnhv',
    'cosmos17xpfvakm2amg962yls6f84z3kell8c5lserqta'
  ]);
  const shouldFilterFeeCollector = Boolean(fee && signerAddress);

  // Aggregate coin transfers (skip fee collector only when fee was
  // explicitly accounted for above).
  for (const event of parsed.coinTransferEvents) {
    if (shouldFilterFeeCollector && FEE_COLLECTOR_ADDRESSES.has(event.to)) continue;

    const amount = event.amount;
    const denom = event.denom;

    const from = event.from;
    const to = event.isProtocolFee ? 'Protocol Fee' : event.to;

    // Deduct from sender
    ensureCoinEntry(from, denom);
    coinChanges.get(from)!.set(denom, coinChanges.get(from)!.get(denom)! - amount);

    // Add to recipient
    ensureCoinEntry(to, denom);
    coinChanges.get(to)!.set(denom, coinChanges.get(to)!.get(denom)! + amount);
  }

  // Aggregate IBC transfers as coin deductions
  for (const event of parsed.ibcTransferEvents) {
    const denom = event.denom;

    ensureCoinEntry(event.from, denom);
    coinChanges.get(event.from)!.set(denom, coinChanges.get(event.from)!.get(denom)! - event.amount);

    ensureCoinEntry('IBC Transfer', denom);
    coinChanges.get('IBC Transfer')!.set(denom, coinChanges.get('IBC Transfer')!.get(denom)! + event.amount);
  }

  // Aggregate badge transfers
  for (const event of parsed.badgeTransferEvents) {
    const from = event.from;
    const to = event.to;
    const collectionId = event.collectionId;
    const balances = BalanceArray.From(event.balances);

    // Deduct from sender
    if (!badgeChanges.has(from)) badgeChanges.set(from, new Map());
    const fromMap = badgeChanges.get(from)!;
    if (!fromMap.has(collectionId)) fromMap.set(collectionId, new BalanceArray<bigint>());
    fromMap.set(collectionId, fromMap.get(collectionId)!.subtractBalances(balances, true));

    // Add to recipient
    if (!badgeChanges.has(to)) badgeChanges.set(to, new Map());
    const toMap = badgeChanges.get(to)!;
    if (!toMap.has(collectionId)) toMap.set(collectionId, new BalanceArray<bigint>());
    toMap.set(collectionId, toMap.get(collectionId)!.addBalances(balances));
  }

  // Convert Maps to plain Records for the return type
  const coinResult: Record<string, Record<string, bigint>> = {};
  for (const [addr, denomMap] of coinChanges) {
    coinResult[addr] = Object.create(null);
    for (const [denom, amount] of denomMap) {
      coinResult[addr][denom] = amount;
    }
  }

  const badgeResult: Record<string, Record<string, BalanceArray<bigint>>> = {};
  for (const [addr, collMap] of badgeChanges) {
    badgeResult[addr] = Object.create(null);
    for (const [collId, bal] of collMap) {
      badgeResult[addr][collId] = bal;
    }
  }

  return { coinChanges: coinResult, badgeChanges: badgeResult };
}
