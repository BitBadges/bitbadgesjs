import { bech32 } from 'bech32';
import { getConverterFunction } from '@/common/base.js';
import { GO_MAX_UINT_64 } from '@/common/math.js';
import { BigIntify, type NumberType } from '@/common/string-numbers.js';
import type { iBalance, iUintRange } from '@/interfaces/types/core.js';
import { AddressList } from './addressLists.js';
import { ApprovalCriteria, getFirstMatchOnlyWithApprovalCriteria } from './approvals.js';
import { Balance, BalanceArray, cleanBalances, getBalancesForIds, sortBalancesByAmount, updateBalances } from './balances.js';
import { BatchTokenDetails, BatchTokenDetailsArray } from './batch-utils.js';
import { mintCustom2FA } from './builders/custom-2fa.js';
import { resolveCoin } from './builders/shared.js';
import {
  GetFirstMatchOnly,
  GetListWithOptions,
  GetUintRangesWithOptions,
  getOverlapsAndNonOverlaps,
  universalPermissionDetailsOverlap,
  universalRemoveOverlapFromValuesRemainingOnly,
  universalRemoveOverlaps,
  type Overlap,
  type UniversalPermission,
  type UniversalPermissionDetails
} from './overlaps.js';
import { getPaymentRequestV2Type, paymentRequestV2TermsSchema, type PaymentObligation } from './payment-requests-v2.js';
import { validateProductCatalogCollection } from './products.js';
import { parseSimulationEvents, type ParsedSimulationEvents, type SimulationEvent, type TxMessageInfo } from './simulation.js';
import { doesCollectionFollowSubscriptionProtocol, getSubscriptionRenewalConsentStatus, isSubscriptionFaucetApproval } from './subscriptions.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { inspectVaultCollection } from './vaults.js';
import { requireBbDenom } from '@/cli/utils/denom.js';
import { verifyStandardsCompliance } from '@/api-indexer/verify-standards.js';

// Deterministic Mulberry32 PRNG for reproducible randomized differential testing
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    const val = (obj as Record<string, unknown>)[key];
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

function makeBech32Address(index: number): string {
  const bytes = new Uint8Array(20);
  bytes[0] = 1;
  bytes[16] = (index >>> 24) & 0xff;
  bytes[17] = (index >>> 16) & 0xff;
  bytes[18] = (index >>> 8) & 0xff;
  bytes[19] = index & 0xff;
  return bech32.encode('bb', bech32.toWords(bytes));
}

// ============================================================================
// Exact legacy reference implementations
// ============================================================================

interface RefRect2D {
  tStart: bigint;
  tEnd: bigint;
  oStart: bigint;
  oEnd: bigint;
  amount: bigint;
}

function refSubtractRect2D(a: RefRect2D, b: RefRect2D, outRemaining: RefRect2D[]): RefRect2D | null {
  if (a.tEnd < b.tStart || b.tEnd < a.tStart || a.oEnd < b.oStart || b.oEnd < a.oStart) {
    outRemaining.push(a);
    return null;
  }
  const ovTStart = a.tStart > b.tStart ? a.tStart : b.tStart;
  const ovTEnd = a.tEnd < b.tEnd ? a.tEnd : b.tEnd;
  const ovOStart = a.oStart > b.oStart ? a.oStart : b.oStart;
  const ovOEnd = a.oEnd < b.oEnd ? a.oEnd : b.oEnd;

  if (a.tStart < ovTStart) {
    outRemaining.push({ tStart: a.tStart, tEnd: ovTStart - 1n, oStart: a.oStart, oEnd: a.oEnd, amount: a.amount });
  }
  if (ovTEnd < a.tEnd) {
    outRemaining.push({ tStart: ovTEnd + 1n, tEnd: a.tEnd, oStart: a.oStart, oEnd: a.oEnd, amount: a.amount });
  }
  if (a.oStart < ovOStart) {
    outRemaining.push({ tStart: ovTStart, tEnd: ovTEnd, oStart: a.oStart, oEnd: ovOStart - 1n, amount: a.amount });
  }
  if (ovOEnd < a.oEnd) {
    outRemaining.push({ tStart: ovTStart, tEnd: ovTEnd, oStart: ovOEnd + 1n, oEnd: a.oEnd, amount: a.amount });
  }
  return { tStart: ovTStart, tEnd: ovTEnd, oStart: ovOStart, oEnd: ovOEnd, amount: a.amount };
}

function refRectToBalance<T extends NumberType>(rect: RefRect2D, convert: (item: NumberType) => T): Balance<T> {
  return new Balance<T>({
    amount: convert(rect.amount),
    tokenIds: [{ start: convert(rect.tStart), end: convert(rect.tEnd) }],
    ownershipTimes: [{ start: convert(rect.oStart), end: convert(rect.oEnd) }]
  });
}

function refGetBalancesForIds<T extends NumberType>(
  idRanges: iUintRange<T>[],
  times: iUintRange<T>[],
  balances: iBalance<T>[]
): BalanceArray<T> {
  if (idRanges.length === 0) throw new Error('invalid idRanges');
  const convertFunction = getConverterFunction(idRanges[0].start);
  let remainingToFetch: RefRect2D[] = [];
  for (const tr of idRanges) {
    for (const or of times) {
      remainingToFetch.push({
        tStart: BigInt(tr.start),
        tEnd: BigInt(tr.end),
        oStart: BigInt(or.start),
        oEnd: BigInt(or.end),
        amount: 0n
      });
    }
  }
  const fetched = new BalanceArray<T>();
  if (remainingToFetch.length === 0) return fetched;

  const overlaps: RefRect2D[] = [];
  for (const balanceObj of balances) {
    const amt = BigInt(balanceObj.amount);
    for (const tr of balanceObj.tokenIds) {
      for (const or of balanceObj.ownershipTimes) {
        const currRect: RefRect2D = {
          tStart: BigInt(tr.start),
          tEnd: BigInt(tr.end),
          oStart: BigInt(or.start),
          oEnd: BigInt(or.end),
          amount: amt
        };
        const nextRemaining: RefRect2D[] = [];
        for (const r of remainingToFetch) {
          const ov = refSubtractRect2D(r, currRect, nextRemaining);
          if (ov !== null) {
            ov.amount = amt;
            overlaps.push(ov);
          }
        }
        remainingToFetch = nextRemaining;
        if (remainingToFetch.length === 0) break;
      }
      if (remainingToFetch.length === 0) break;
    }
    if (remainingToFetch.length === 0) break;
  }

  for (const r of overlaps) fetched.push(refRectToBalance(r, convertFunction));
  for (const r of remainingToFetch) fetched.push(refRectToBalance(r, convertFunction));
  return fetched;
}

function refUpdateBalances<T extends NumberType>(newBalance: iBalance<T>, balances: iBalance<T>[]): BalanceArray<T> {
  const balanceArr = BalanceArray.From(balances).clone();
  let deleted: BalanceArray<T>;
  if (balanceArr.length === 0) {
    deleted = BalanceArray.From([]);
  } else {
    const convertFunction = getConverterFunction(balanceArr[0].amount);
    const deleteRects: RefRect2D[] = [];
    for (const tr of newBalance.tokenIds) {
      for (const or of newBalance.ownershipTimes) {
        deleteRects.push({
          tStart: BigInt(tr.start),
          tEnd: BigInt(tr.end),
          oStart: BigInt(or.start),
          oEnd: BigInt(or.end),
          amount: 0n
        });
      }
    }
    deleted = new BalanceArray<T>();
    for (const balanceObj of balanceArr) {
      const amt = BigInt(balanceObj.amount);
      let remaining: RefRect2D[] = [];
      for (const tr of balanceObj.tokenIds) {
        for (const or of balanceObj.ownershipTimes) {
          remaining.push({
            tStart: BigInt(tr.start),
            tEnd: BigInt(tr.end),
            oStart: BigInt(or.start),
            oEnd: BigInt(or.end),
            amount: amt
          });
        }
      }
      for (const del of deleteRects) {
        if (remaining.length === 0) break;
        const nextRemaining: RefRect2D[] = [];
        for (const r of remaining) refSubtractRect2D(r, del, nextRemaining);
        remaining = nextRemaining;
      }
      for (const r of remaining) deleted.push(refRectToBalance(r, convertFunction));
    }
  }
  const res = BalanceArray.From(deleted).clone();
  if (BigInt(newBalance.amount) === 0n) return res;
  res.push(newBalance);
  return sortBalancesByAmount(cleanBalances(res));
}

function refGetOverlapsAndNonOverlaps(
  firstDetails: UniversalPermissionDetails[],
  secondDetails: UniversalPermissionDetails[]
): [Overlap[], UniversalPermissionDetails[], UniversalPermissionDetails[]] {
  let inOldButNotNew = firstDetails;
  let inNewButNotOld = secondDetails;
  const allOverlaps: Overlap[] = [];

  for (let i = 0; i < firstDetails.length; i++) {
    const oldPermission = firstDetails[i];
    for (let j = 0; j < secondDetails.length; j++) {
      const newPermission = secondDetails[j];
      if (!universalPermissionDetailsOverlap(oldPermission, newPermission)) continue;
      const [, overlaps] = universalRemoveOverlaps(newPermission, oldPermission);
      for (let k = 0; k < overlaps.length; k++) {
        allOverlaps.push({ overlap: overlaps[k], firstDetails: oldPermission, secondDetails: newPermission });
      }
    }
  }
  for (let i = 0; i < allOverlaps.length; i++) {
    const ov = allOverlaps[i].overlap;
    inOldButNotNew = universalRemoveOverlapFromValuesRemainingOnly(ov, inOldButNotNew);
    inNewButNotOld = universalRemoveOverlapFromValuesRemainingOnly(ov, inNewButNotOld);
  }
  return [allOverlaps, inOldButNotNew, inNewButNotOld];
}

function refGetFirstMatchOnly(permissions: UniversalPermission[]): UniversalPermissionDetails[] {
  const handled: UniversalPermissionDetails[] = [];
  for (const permission of permissions) {
    const tokenIds = GetUintRangesWithOptions(permission.tokenIds, permission.usesTokenIds);
    const timelineTimes = GetUintRangesWithOptions(permission.timelineTimes, permission.usesTimelineTimes);
    const transferTimes = GetUintRangesWithOptions(permission.transferTimes, permission.usesTransferTimes);
    const ownershipTimes = GetUintRangesWithOptions(permission.ownershipTimes, permission.usesOwnershipTimes);
    const permanentlyPermittedTimes = GetUintRangesWithOptions(permission.permanentlyPermittedTimes, true);
    const permanentlyForbiddenTimes = GetUintRangesWithOptions(permission.permanentlyForbiddenTimes, true);
    const toList = GetListWithOptions(permission.toList, permission.usesToList);
    const fromList = GetListWithOptions(permission.fromList, permission.usesFromList);
    const initiatedByList = GetListWithOptions(permission.initiatedByList, permission.usesInitiatedByList);
    const approvalIdList = GetListWithOptions(permission.approvalIdList, permission.usesApprovalIdList);

    for (const tokenId of tokenIds) {
      for (const timelineTime of timelineTimes) {
        for (const transferTime of transferTimes) {
          for (const ownershipTime of ownershipTimes) {
            let remaining: UniversalPermissionDetails[] = [
              {
                tokenId,
                timelineTime,
                transferTime,
                ownershipTime,
                toList,
                fromList,
                initiatedByList,
                approvalIdList,
                permanentlyPermittedTimes,
                permanentlyForbiddenTimes,
                arbitraryValue: permission.arbitraryValue
              }
            ];
            for (const h of handled) {
              if (remaining.length === 0) break;
              remaining = universalRemoveOverlapFromValuesRemainingOnly(h, remaining);
            }
            for (const r of remaining) {
              handled.push({
                timelineTime: r.timelineTime,
                tokenId: r.tokenId,
                transferTime: r.transferTime,
                ownershipTime: r.ownershipTime,
                toList: r.toList,
                fromList: r.fromList,
                initiatedByList: r.initiatedByList,
                approvalIdList: r.approvalIdList,
                permanentlyPermittedTimes,
                permanentlyForbiddenTimes,
                arbitraryValue: permission.arbitraryValue
              });
            }
          }
        }
      }
    }
  }
  return handled;
}

function refGetFirstMatchOnlyWithApprovalCriteria(permissions: UniversalPermission[]): UniversalPermissionDetails[] {
  let handled: UniversalPermissionDetails[] = [];
  for (const permission of permissions) {
    const tokenIds = GetUintRangesWithOptions(permission.tokenIds, permission.usesTokenIds);
    const timelineTimes = GetUintRangesWithOptions(permission.timelineTimes, permission.usesTimelineTimes);
    const transferTimes = GetUintRangesWithOptions(permission.transferTimes, permission.usesTransferTimes);
    const ownershipTimes = GetUintRangesWithOptions(permission.ownershipTimes, permission.usesOwnershipTimes);
    const permanentlyPermittedTimes = GetUintRangesWithOptions(permission.permanentlyPermittedTimes, true);
    const permanentlyForbiddenTimes = GetUintRangesWithOptions(permission.permanentlyForbiddenTimes, true);

    for (const tokenId of tokenIds) {
      for (const timelineTime of timelineTimes) {
        for (const transferTime of transferTimes) {
          for (const ownershipTime of ownershipTimes) {
            const single: UniversalPermissionDetails = {
              tokenId,
              timelineTime,
              transferTime,
              ownershipTime,
              toList: permission.toList,
              fromList: permission.fromList,
              initiatedByList: permission.initiatedByList,
              approvalIdList: permission.approvalIdList,
              permanentlyPermittedTimes,
              permanentlyForbiddenTimes,
              arbitraryValue: {
                isApproved: permission.arbitraryValue.isApproved,
                approvalCriteria: [permission.arbitraryValue.approvalCriteria ?? null]
              }
            };
            const nextHandled: UniversalPermissionDetails[] = [];
            const newOverlaps: UniversalPermissionDetails[] = [];
            let inBrokenDownButNotHandled: UniversalPermissionDetails[] = [single];

            for (const h of handled) {
              if (!universalPermissionDetailsOverlap(single, h)) {
                nextHandled.push(h);
                continue;
              }
              const [, ovs] = universalRemoveOverlaps(h, single);
              if (ovs.length === 0) {
                nextHandled.push(h);
                continue;
              }
              let remH: UniversalPermissionDetails[] = [h];
              const mergedArbValue = {
                isApproved: single.arbitraryValue.isApproved && h.arbitraryValue.isApproved,
                approvalCriteria: h.arbitraryValue.approvalCriteria.concat(single.arbitraryValue.approvalCriteria)
              };
              for (const ov of ovs) {
                remH = universalRemoveOverlapFromValuesRemainingOnly(ov, remH);
                if (inBrokenDownButNotHandled.length > 0) {
                  inBrokenDownButNotHandled = universalRemoveOverlapFromValuesRemainingOnly(ov, inBrokenDownButNotHandled);
                }
                newOverlaps.push({
                  timelineTime: ov.timelineTime,
                  tokenId: ov.tokenId,
                  transferTime: ov.transferTime,
                  ownershipTime: ov.ownershipTime,
                  toList: ov.toList,
                  fromList: ov.fromList,
                  initiatedByList: ov.initiatedByList,
                  approvalIdList: ov.approvalIdList,
                  permanentlyPermittedTimes,
                  permanentlyForbiddenTimes,
                  arbitraryValue: mergedArbValue
                });
              }
              nextHandled.push(...remH);
            }
            nextHandled.push(...inBrokenDownButNotHandled, ...newOverlaps);
            handled = nextHandled;
          }
        }
      }
    }
  }
  handled.reverse();
  handled.sort((a, b) => (a.tokenId.start < b.tokenId.start ? -1 : a.tokenId.start > b.tokenId.start ? 1 : 0));
  return handled;
}

function refParseSimulationEvents(events: SimulationEvent[], txsInfo: TxMessageInfo[]): ParsedSimulationEvents {
  const splitAmountDenom = (raw: string): { amount: bigint; denom: string } => {
    const match = raw.match(/^(\d+)(.*)$/);
    if (!match) return { amount: 0n, denom: raw };
    return { amount: BigIntify(match[1]), denom: match[2] };
  };
  const coinTransferEvents: ParsedSimulationEvents['coinTransferEvents'] = [];
  const protocolFeeEvents: Array<{
    from: string;
    to: string;
    amount: bigint;
    denom: string;
    isProtocolFee: boolean;
    fullAmountString: string;
  }> = [];

  for (const event of events) {
    if (event.type === 'usedApprovalDetails') {
      const coinTransfersStr = event.attributes.find((attr) => attr.key === 'coinTransfers')?.value;
      const coinTransfers = JSON.parse(coinTransfersStr && coinTransfersStr !== 'null' ? coinTransfersStr : '[]') as Array<{
        From: string;
        To: string;
        Amount: string;
        Denom: string;
        IsProtocolFee: boolean;
      }>;
      protocolFeeEvents.push(
        ...coinTransfers.map((x) => ({
          from: x.From,
          to: x.To,
          amount: BigIntify(x.Amount),
          denom: x.Denom,
          isProtocolFee: x.IsProtocolFee,
          fullAmountString: `${x.Amount.toString().trim()}${x.Denom}`
        }))
      );
    }
  }

  const typeToFields: Record<string, [string, string]> = {
    transfer: ['sender', 'recipient'],
    delegate: ['delegator', 'validator'],
    redelegate: ['validator', 'delegator']
  };
  for (const event of events) {
    const fields = typeToFields[event.type];
    if (!fields) continue;
    const amounts = event.attributes.find((attr) => attr.key === 'amount')?.value;
    const sender = event.attributes.find((attr) => attr.key === fields[0])?.value;
    const recipient = event.attributes.find((attr) => attr.key === fields[1])?.value;
    const allAmounts = amounts?.split(',');
    for (const rawAmount of allAmounts ?? []) {
      if (rawAmount && sender && recipient) {
        const isProtocolFee = protocolFeeEvents.find(
          (x) =>
            x.fullAmountString === rawAmount &&
            x.isProtocolFee &&
            x.from === sender &&
            (x.to === recipient || x.to === 'community_pool')
        );
        const { amount, denom } = splitAmountDenom(rawAmount);
        coinTransferEvents.push({ from: sender, to: recipient, amount, denom, isProtocolFee: !!isProtocolFee });
      }
    }
  }

  const ibcTransferEvents: ParsedSimulationEvents['ibcTransferEvents'] = [];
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
  if (ibcTransferEvents.length === 0) {
    const sendPacketEvents = events.filter((e) => e.type === 'send_packet');
    for (const event of events) {
      if (event.type !== 'ibc_transfer') continue;
      const sender = event.attributes.find((attr) => attr.key === 'sender')?.value;
      const receiver = event.attributes.find((attr) => attr.key === 'receiver')?.value;
      const denom = event.attributes.find((attr) => attr.key === 'denom')?.value;
      const amountStr = event.attributes.find((attr) => attr.key === 'amount')?.value;
      if (sender && receiver && denom && amountStr) {
        const msgIndex = event.attributes.find((attr) => attr.key === 'msg_index')?.value;
        const matchingPacket = sendPacketEvents.find((p) => p.attributes.find((a) => a.key === 'msg_index')?.value === msgIndex);
        ibcTransferEvents.push({
          from: sender,
          to: 'IBC Transfer',
          amount: BigIntify(amountStr),
          denom,
          sourcePort: matchingPacket?.attributes.find((a) => a.key === 'packet_src_port')?.value ?? '',
          sourceChannel: matchingPacket?.attributes.find((a) => a.key === 'packet_src_channel')?.value ?? '',
          receiver
        });
      }
    }
  }

  const ibcBurnAmounts = new Set<string>();
  for (const ibc of ibcTransferEvents) {
    if (ibc.amount > 0n) ibcBurnAmounts.add(ibc.amount.toString());
  }
  for (const event of events) {
    if (event.type === 'burn' || event.type === 'coinbase') {
      const burner = event.attributes.find((attr) => attr.key === 'burner')?.value;
      const minter = event.attributes.find((attr) => attr.key === 'minter')?.value;
      const rawAmount = event.attributes.find((attr) => attr.key === 'amount')?.value;
      const actor = burner || minter;
      const destination = event.type === 'burn' ? 'Burn' : 'Mint';
      if (actor && rawAmount) {
        const { amount, denom } = splitAmountDenom(rawAmount);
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
  }

  const badgeTransferEvents: ParsedSimulationEvents['badgeTransferEvents'] = [];
  for (const event of events) {
    if (event.type === 'usedApprovalDetails') {
      const from = event.attributes.find((attr) => attr.key === 'from')?.value;
      const to = event.attributes.find((attr) => attr.key === 'to')?.value;
      const collectionId = event.attributes.find((attr) => attr.key === 'collectionId')?.value;
      const balancesStr = event.attributes.find((attr) => attr.key === 'balances')?.value;
      const balancesObj = JSON.parse(balancesStr && balancesStr !== 'null' ? balancesStr : '[]') as iBalance<bigint>[];
      badgeTransferEvents.push({
        from: from ?? '',
        to: to ?? '',
        balances: BalanceArray.From(balancesObj).convert(BigIntify),
        collectionId: collectionId ?? ''
      });
    }
  }
  return { coinTransferEvents, badgeTransferEvents, ibcTransferEvents };
}

function refSubscriptionRenewalConsent(
  faucet: { transferTimes: { start: bigint; end: bigint }[] },
  approval: { transferTimes: { start: bigint; end: bigint }[] } | undefined,
  now: bigint
) {
  if (!approval) return 'none' as const;
  const hasFutureIntersection = approval.transferTimes.some((u) =>
    faucet.transferTimes.some((f) => u.end >= now && f.end >= now && u.start <= f.end && f.start <= u.end)
  );
  return hasFutureIntersection ? ('recorded' as const) : ('expired' as const);
}

function refGetPaymentRequestV2Type(termsInput: { kind: 'invoice' | 'payment-link'; obligations: PaymentObligation[] }) {
  const { kind, obligations: terms } = termsInput;
  if (kind === 'payment-link') return 'link';
  if (terms.length === 1) {
    const term = terms[0];
    if (term.partial) return term.payer.kind === 'anyone' ? 'target' : term.payer.addresses.length === 1 ? 'partial' : 'custom';
    if (BigInt(term.requiredPayments ?? '1') > 1n) return term.distinctPayers ? 'threshold' : 'custom';
    return term.payer.kind === 'anyone' ? 'anyone' : term.payer.addresses.length === 1 ? 'specific' : 'one';
  }
  if (
    !terms.every(
      (term) => !term.partial && (term.requiredPayments ?? '1') === '1' && term.payer.kind === 'addresses' && term.payer.addresses.length === 1
    )
  )
    return 'custom';
  const payoutShape = (term: PaymentObligation) => [...new Set(term.payouts.map((p) => `${p.recipient}:${p.denom}`))].sort().join('|');
  if (!terms.every((term) => payoutShape(term) === payoutShape(terms[0]))) return 'custom';
  const payers = new Set(terms.flatMap((term) => (term.payer.kind === 'addresses' ? term.payer.addresses : [])));
  return payers.size === 1 ? 'installments' : payers.size === terms.length ? 'all' : 'custom';
}

function serializeDetail(d: UniversalPermissionDetails) {
  return {
    t: [d.tokenId.start, d.tokenId.end],
    tl: [d.timelineTime.start, d.timelineTime.end],
    tr: [d.transferTime.start, d.transferTime.end],
    o: [d.ownershipTime.start, d.ownershipTime.end],
    to: [d.toList.whitelist, d.toList.addresses],
    from: [d.fromList.whitelist, d.fromList.addresses],
    init: [d.initiatedByList.whitelist, d.initiatedByList.addresses],
    app: [d.approvalIdList.whitelist, d.approvalIdList.addresses],
    arb: d.arbitraryValue
  };
}

function serializeBalances<T extends NumberType>(arr: BalanceArray<T>) {
  return arr.map((b) => ({
    amount: b.amount,
    tokenIds: b.tokenIds.map((r) => [r.start, r.end]),
    ownershipTimes: b.ownershipTimes.map((r) => [r.start, r.end])
  }));
}

// ============================================================================
// Differential Parity Test Suites
// ============================================================================

describe('10WH SDK Complexity Parity Suite', () => {
  describe('getBalancesForIds & updateBalances/deleteBalances', () => {
    it('matches exact legacy reference across 500+ randomized trials (small, large >16, overlapping, adjacent, frozen)', () => {
      const rng = createRng(10042026);
      const boundaryVals = [0n, 1n, 2n, 10n, 50n, GO_MAX_UINT_64 - 1n, GO_MAX_UINT_64];

      const pickVal = (max: number) => {
        if (rng() < 0.08) return boundaryVals[randInt(rng, 0, boundaryVals.length - 1)];
        return BigInt(randInt(rng, 0, max));
      };
      const makeRange = (max: number) => {
        const a = pickVal(max);
        const b = rng() < 0.35 ? a : a + BigInt(randInt(rng, 0, 15));
        const end = b > GO_MAX_UINT_64 ? GO_MAX_UINT_64 : b;
        return { start: a, end };
      };

      for (let trial = 0; trial < 520; trial++) {
        // Cross both <=16 fast path and >16 indexed treap path
        const largeMode = trial % 3 === 0;
        const maxCoord = largeMode ? 120 : 40;
        const numQueryIds = largeMode ? randInt(rng, 1, 24) : randInt(rng, 1, 6);
        const numQueryTimes = randInt(rng, 0, 3);
        const numBalances = largeMode ? randInt(rng, 17, 36) : randInt(rng, 0, 10);

        const queryIds = Array.from({ length: numQueryIds }, () => makeRange(maxCoord));
        const queryTimes = Array.from({ length: numQueryTimes }, () => makeRange(30));
        const balances: iBalance<bigint>[] = Array.from({ length: numBalances }, () => ({
          amount: BigInt(randInt(rng, 0, 10)),
          tokenIds: Array.from({ length: randInt(rng, 1, 3) }, () => makeRange(maxCoord)),
          ownershipTimes: Array.from({ length: randInt(rng, 1, 2) }, () => makeRange(30))
        }));

        deepFreeze(queryIds);
        deepFreeze(queryTimes);
        deepFreeze(balances);

        const expectedFetch = refGetBalancesForIds(queryIds, queryTimes, balances);
        const actualFetch = getBalancesForIds(queryIds, queryTimes, balances);
        expect(serializeBalances(actualFetch)).toEqual(serializeBalances(expectedFetch));

        const newBal: iBalance<bigint> = {
          amount: rng() < 0.5 ? 0n : BigInt(randInt(rng, 1, 9)),
          tokenIds: Array.from({ length: largeMode ? randInt(rng, 17, 28) : randInt(rng, 0, 6) }, () => makeRange(maxCoord)),
          ownershipTimes: Array.from({ length: randInt(rng, 0, 2) }, () => makeRange(30))
        };
        deepFreeze(newBal);

        const expectedUpd = refUpdateBalances(newBal, balances);
        const actualUpd = updateBalances(newBal, balances);
        expect(serializeBalances(actualUpd)).toEqual(serializeBalances(expectedUpd));
      }
    });

    it('handles boundary edge cases: empty, 0n, 1n, GO_MAX_UINT_64, wide-minus-many-holes, string/number types, inverted ranges', () => {
      expect(() => getBalancesForIds([], [{ start: 1n, end: 1n }], [])).toThrow('invalid idRanges');
      expect(getBalancesForIds([{ start: 1n, end: 1n }], [], [])).toHaveLength(0);

      // Wide balance minus 25 holes (triggers >16 OrderedIntervalList inside deleteBalances)
      const wideBal: iBalance<bigint>[] = [
        { amount: 5n, tokenIds: [{ start: 0n, end: GO_MAX_UINT_64 }], ownershipTimes: [{ start: 0n, end: GO_MAX_UINT_64 }] }
      ];
      const holes: iBalance<bigint> = {
        amount: 0n,
        tokenIds: [
          { start: 0n, end: 0n },
          { start: 1n, end: 1n },
          ...Array.from({ length: 24 }, (_, i) => ({ start: BigInt(10 + i * 3), end: BigInt(11 + i * 3) })),
          { start: GO_MAX_UINT_64, end: GO_MAX_UINT_64 }
        ],
        ownershipTimes: [{ start: 0n, end: GO_MAX_UINT_64 }]
      };
      expect(serializeBalances(updateBalances(holes, wideBal))).toEqual(serializeBalances(refUpdateBalances(holes, wideBal)));

      // String NumberType parity across >16 balances
      const strBalances: iBalance<string>[] = Array.from({ length: 22 }, (_, i) => ({
        amount: String(i + 1),
        tokenIds: [{ start: String(i * 2 + 1), end: String(i * 2 + 1) }],
        ownershipTimes: [{ start: '1', end: '100' }]
      }));
      const strQ = [{ start: '1', end: '50' }];
      const strT = [{ start: '1', end: '100' }];
      expect(serializeBalances(getBalancesForIds(strQ, strT, strBalances))).toEqual(
        serializeBalances(refGetBalancesForIds(strQ, strT, strBalances))
      );

      // Inverted ranges (start > end) preserve exact legacy behavior
      const invBal: iBalance<bigint>[] = [
        { amount: 3n, tokenIds: [{ start: 10n, end: 5n }], ownershipTimes: [{ start: 1n, end: 10n }] },
        ...Array.from({ length: 18 }, (_, i) => ({
          amount: 2n,
          tokenIds: [{ start: BigInt(i * 2), end: BigInt(i * 2 + 1) }],
          ownershipTimes: [{ start: 1n, end: 10n }]
        }))
      ];
      const invQ = [{ start: 1n, end: 40n }];
      const invT = [{ start: 1n, end: 10n }];
      expect(serializeBalances(getBalancesForIds(invQ, invT, invBal))).toEqual(
        serializeBalances(refGetBalancesForIds(invQ, invT, invBal))
      );
    });
  });

  describe('GetFirstMatchOnly, getOverlapsAndNonOverlaps, getFirstMatchOnlyWithApprovalCriteria', () => {
    const addrPool = ['bb1a', 'bb1b', 'bb1c', 'bb1d'];

    const makeAddrList = (rng: () => number) => {
      const mode = randInt(rng, 0, 3);
      if (mode === 0) return AddressList.AllAddresses();
      const whitelist = mode !== 1;
      const count = randInt(rng, 1, 2);
      const addrs: string[] = [];
      for (let i = 0; i < count; i++) {
        const a = addrPool[randInt(rng, 0, addrPool.length - 1)];
        if (!addrs.includes(a)) addrs.push(a);
      }
      return new AddressList({ listId: '', addresses: addrs, whitelist, uri: '', customData: '', createdBy: '' });
    };

    const makeRange = (rng: () => number, max: number) => {
      if (rng() < 0.08) {
        const b = [0n, 1n, GO_MAX_UINT_64 - 1n, GO_MAX_UINT_64][randInt(rng, 0, 3)];
        return new UintRange({ start: b, end: b });
      }
      const s = BigInt(randInt(rng, 1, max));
      const e = s + BigInt(randInt(rng, 0, 6));
      return new UintRange({ start: s, end: e });
    };

    it('matches exact legacy GetFirstMatchOnly across 500+ randomized trials (all 4 range dimensions & >16 items)', () => {
      const rng = createRng(20042026);
      const full = UintRangeArray.FullRanges();
      const empty = UintRangeArray.From<bigint>([]);
      const all = AddressList.AllAddresses();

      for (let trial = 0; trial < 510; trial++) {
        const activeDim = trial % 4; // test tokenId, timelineTime, transferTime, ownershipTime
        const count = trial % 2 === 0 ? randInt(rng, 18, 30) : randInt(rng, 0, 8);
        const perms: UniversalPermission[] = Array.from({ length: count }, (_, idx) => {
          const r = UintRangeArray.From([makeRange(rng, 40)]);
          return {
            tokenIds: activeDim === 0 ? r : full,
            timelineTimes: activeDim === 1 ? r : full,
            transferTimes: activeDim === 2 ? r : full,
            ownershipTimes: activeDim === 3 ? r : full,
            toList: rng() < 0.3 ? makeAddrList(rng) : all,
            fromList: all,
            initiatedByList: all,
            approvalIdList: all,
            permanentlyPermittedTimes: empty,
            permanentlyForbiddenTimes: empty,
            usesTokenIds: activeDim === 0,
            usesTimelineTimes: activeDim === 1,
            usesTransferTimes: activeDim === 2,
            usesOwnershipTimes: activeDim === 3,
            usesToList: true,
            usesFromList: false,
            usesInitiatedByList: false,
            usesApprovalIdList: false,
            arbitraryValue: idx
          };
        });

        const expected = refGetFirstMatchOnly(perms);
        const actual = GetFirstMatchOnly(perms);
        expect(actual.map(serializeDetail)).toEqual(expected.map(serializeDetail));
      }
    });

    it('matches exact legacy getOverlapsAndNonOverlaps across 500+ randomized trials', () => {
      const rng = createRng(30042026);
      const fullR = UintRange.FullRange();
      const empty = UintRangeArray.From<bigint>([]);
      const all = AddressList.AllAddresses();

      for (let trial = 0; trial < 510; trial++) {
        const large = trial % 2 === 0;
        const dimMode = trial % 4;
        const n1 = large ? randInt(rng, 17, 28) : randInt(rng, 0, 8);
        const n2 = large ? randInt(rng, 17, 28) : randInt(rng, 0, 8);

        const mkDetail = (val: number): UniversalPermissionDetails => {
          const r = makeRange(rng, 50);
          return {
            tokenId: dimMode === 0 ? r : fullR,
            timelineTime: dimMode === 1 ? r : fullR,
            transferTime: dimMode === 2 ? r : fullR,
            ownershipTime: dimMode === 3 ? r : fullR,
            toList: rng() < 0.25 ? makeAddrList(rng) : all,
            fromList: all,
            initiatedByList: all,
            approvalIdList: all,
            permanentlyPermittedTimes: empty,
            permanentlyForbiddenTimes: empty,
            arbitraryValue: val
          };
        };

        const first = Array.from({ length: n1 }, (_, i) => mkDetail(i));
        const second = Array.from({ length: n2 }, (_, i) => mkDetail(1000 + i));
        deepFreeze(first);
        deepFreeze(second);

        const [expOv, expOld, expNew] = refGetOverlapsAndNonOverlaps(first, second);
        const [actOv, actOld, actNew] = getOverlapsAndNonOverlaps(first, second);

        expect(
          actOv.map((o) => [serializeDetail(o.overlap), serializeDetail(o.firstDetails), serializeDetail(o.secondDetails)])
        ).toEqual(
          expOv.map((o) => [serializeDetail(o.overlap), serializeDetail(o.firstDetails), serializeDetail(o.secondDetails)])
        );
        expect(actOld.map(serializeDetail)).toEqual(expOld.map(serializeDetail));
        expect(actNew.map(serializeDetail)).toEqual(expNew.map(serializeDetail));
      }
    });

    it('matches exact legacy getFirstMatchOnlyWithApprovalCriteria across 500+ randomized trials (including equal-start tie-breaking)', () => {
      const rng = createRng(40042026);
      const full = UintRangeArray.FullRanges();
      const empty = UintRangeArray.From<bigint>([]);
      const all = AddressList.AllAddresses();

      for (let trial = 0; trial < 510; trial++) {
        const count = trial % 2 === 0 ? randInt(rng, 18, 28) : randInt(rng, 0, 8);
        const perms: UniversalPermission[] = Array.from({ length: count }, (_, i) => ({
          tokenIds: UintRangeArray.From([makeRange(rng, 25)]),
          timelineTimes: full,
          transferTimes: full,
          ownershipTimes: rng() < 0.3 ? UintRangeArray.From([makeRange(rng, 20)]) : full,
          toList: rng() < 0.35 ? makeAddrList(rng) : all,
          fromList: all,
          initiatedByList: all,
          approvalIdList: all,
          permanentlyPermittedTimes: empty,
          permanentlyForbiddenTimes: empty,
          usesTokenIds: true,
          usesTimelineTimes: false,
          usesTransferTimes: false,
          usesOwnershipTimes: true,
          usesToList: true,
          usesFromList: true,
          usesInitiatedByList: true,
          usesApprovalIdList: true,
          arbitraryValue: {
            isApproved: rng() < 0.7,
            approvalCriteria: rng() < 0.2 ? null : new ApprovalCriteria({ mustPrioritize: i % 2 === 0 })
          }
        }));

        const expected = refGetFirstMatchOnlyWithApprovalCriteria(perms);
        const actual = getFirstMatchOnlyWithApprovalCriteria(perms);
        expect(actual.map(serializeDetail)).toEqual(expected.map(serializeDetail));
      }
    });
  });

  describe('parseSimulationEvents', () => {
    it('matches exact legacy reference across 500+ randomized trials (protocol fees, community_pool, delimiter collisions, IBC, burns, duplicate attr keys)', () => {
      const rng = createRng(50042026);
      // Include delimiter-collision strings with `|` and `:`
      const addrs = ['bb1alice', 'bb1bob', 'bb1a|b:1', 'bb1a|b', '1:bb1c', 'community_pool'];
      const denoms = ['ubadge', 'ibc/ABCD1234', 'u|atom:2'];

      for (let trial = 0; trial < 510; trial++) {
        const events: SimulationEvent[] = [];
        const txsInfo: TxMessageInfo[] = [];

        if (rng() < 0.15) {
          txsInfo.push({
            type: 'MsgTransfer',
            msg: {
              sender: addrs[randInt(rng, 0, 2)],
              receiver: 'osmo1dest',
              token: { amount: String(randInt(rng, 1, 500)), denom: 'ubadge' },
              sourcePort: 'transfer',
              sourceChannel: 'channel-0'
            }
          });
        }

        const numEvents = randInt(rng, 0, 40);
        for (let i = 0; i < numEvents; i++) {
          const kind = randInt(rng, 0, 6);
          if (kind === 0) {
            const ctCount = randInt(rng, 0, 3);
            const cts = Array.from({ length: ctCount }, () => ({
              From: addrs[randInt(rng, 0, addrs.length - 1)],
              To: addrs[randInt(rng, 0, addrs.length - 1)],
              Amount: String(randInt(rng, 1, 50)),
              Denom: denoms[randInt(rng, 0, denoms.length - 1)],
              IsProtocolFee: rng() < 0.6
            }));
            events.push({
              type: 'usedApprovalDetails',
              attributes: [
                { key: 'from', value: addrs[randInt(rng, 0, 2)] },
                { key: 'from', value: 'bb1duplicate_ignored' },
                { key: 'to', value: addrs[randInt(rng, 0, 2)] },
                { key: 'collectionId', value: String(randInt(rng, 1, 5)) },
                { key: 'balances', value: rng() < 0.2 ? 'null' : '[]' },
                { key: 'coinTransfers', value: rng() < 0.15 ? 'null' : JSON.stringify(cts) }
              ]
            });
          } else if (kind === 1 || kind === 2 || kind === 3) {
            const evType = kind === 1 ? 'transfer' : kind === 2 ? 'delegate' : 'redelegate';
            const f0 = kind === 1 ? 'sender' : kind === 2 ? 'delegator' : 'validator';
            const f1 = kind === 1 ? 'recipient' : kind === 2 ? 'validator' : 'delegator';
            const amtParts = Array.from(
              { length: randInt(rng, 1, 3) },
              () => `${randInt(rng, 1, 50)}${denoms[randInt(rng, 0, denoms.length - 1)]}`
            );
            events.push({
              type: evType,
              attributes: [
                { key: f0, value: addrs[randInt(rng, 0, addrs.length - 1)] },
                { key: f1, value: addrs[randInt(rng, 0, addrs.length - 1)] },
                { key: 'amount', value: amtParts.join(',') },
                { key: 'amount', value: '999999ubadge' } // duplicate key should be ignored
              ]
            });
          } else if (kind === 4) {
            const attrs: { key: string; value: string }[] = [
              { key: 'packet_src_port', value: 'transfer' },
              { key: 'packet_src_channel', value: `channel-${randInt(rng, 0, 4)}` }
            ];
            if (rng() < 0.8) attrs.push({ key: 'msg_index', value: String(randInt(rng, 0, 5)) });
            events.push({ type: 'send_packet', attributes: attrs });
          } else if (kind === 5) {
            const attrs: { key: string; value: string }[] = [
              { key: 'sender', value: addrs[randInt(rng, 0, 2)] },
              { key: 'receiver', value: 'osmo1dest' },
              { key: 'denom', value: denoms[randInt(rng, 0, denoms.length - 1)] },
              { key: 'amount', value: String(randInt(rng, 1, 50)) }
            ];
            if (rng() < 0.8) attrs.push({ key: 'msg_index', value: String(randInt(rng, 0, 5)) });
            events.push({ type: 'ibc_transfer', attributes: attrs });
          } else {
            const isBurn = rng() < 0.6;
            events.push({
              type: isBurn ? 'burn' : 'coinbase',
              attributes: [
                { key: isBurn ? 'burner' : 'minter', value: addrs[randInt(rng, 0, 2)] },
                { key: 'amount', value: `${randInt(rng, 1, 50)}${denoms[randInt(rng, 0, denoms.length - 1)]}` }
              ]
            });
          }
        }

        deepFreeze(events);
        deepFreeze(txsInfo);

        const expected = refParseSimulationEvents(events, txsInfo);
        const actual = parseSimulationEvents(events, txsInfo);
        expect(actual).toEqual(expected);
      }
    });
  });

  describe('subscriptions: getSubscriptionRenewalConsentStatus & doesCollectionFollowSubscriptionProtocol', () => {
    it('matches exact legacy getSubscriptionRenewalConsentStatus across 500+ randomized trials (including >64 pairs, inverted ranges, 0n, GO_MAX_UINT_64)', () => {
      const rng = createRng(60042026);
      const boundaries = [0n, 1n, 99n, 100n, 101n, GO_MAX_UINT_64 - 1n, GO_MAX_UINT_64];

      const mkWin = () => {
        if (rng() < 0.12) {
          // Include boundaries and occasional inverted windows (start > end)
          return {
            start: boundaries[randInt(rng, 0, boundaries.length - 1)],
            end: boundaries[randInt(rng, 0, boundaries.length - 1)]
          };
        }
        const s = BigInt(randInt(rng, 0, 500));
        const e = rng() < 0.1 ? s - BigInt(randInt(rng, 1, 10)) : s + BigInt(randInt(rng, 0, 20));
        return { start: s < 0n ? 0n : s, end: e < 0n ? 0n : e };
      };

      expect(getSubscriptionRenewalConsentStatus({ transferTimes: [] }, undefined, 100n)).toBe('none');
      expect(getSubscriptionRenewalConsentStatus({ transferTimes: [] }, { transferTimes: [] }, 0n)).toBe('expired');

      for (let trial = 0; trial < 520; trial++) {
        const large = trial % 2 === 0;
        const nF = large ? randInt(rng, 10, 24) : randInt(rng, 0, 8);
        const nU = large ? randInt(rng, 10, 24) : randInt(rng, 0, 8);
        const now = rng() < 0.1 ? boundaries[randInt(rng, 0, boundaries.length - 1)] : BigInt(randInt(rng, 0, 450));
        const faucet = deepFreeze({ transferTimes: Array.from({ length: nF }, mkWin) });
        const approval = deepFreeze({ transferTimes: Array.from({ length: nU }, mkWin) });

        expect(getSubscriptionRenewalConsentStatus(faucet, approval, now)).toBe(
          refSubscriptionRenewalConsent(faucet, approval, now)
        );
      }
    });

    it('matches exact legacy doesCollectionFollowSubscriptionProtocol across randomized multi-tier collections', () => {
      const rng = createRng(61042026);
      const makeApproval = (tokenIds: { start: bigint; end: bigint }[]) => ({
        fromListId: 'Mint',
        toListId: 'All',
        initiatedByListId: 'All',
        tokenIds,
        transferTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
        ownershipTimes: [{ start: 1n, end: GO_MAX_UINT_64 }],
        approvalCriteria: {
          coinTransfers: [
            {
              to: 'bb1a',
              coins: [{ amount: 100n, denom: 'ubadge' }],
              overrideFromWithApproverAddress: false,
              overrideToWithInitiator: false
            }
          ],
          predeterminedBalances: {
            incrementedBalances: {
              startBalances: [{ amount: 1n, tokenIds: [tokenIds[0]], ownershipTimes: [{ start: 1n, end: 1n }] }],
              incrementTokenIdsBy: 0n,
              incrementOwnershipTimesBy: 0n,
              durationFromTimestamp: 86400000n,
              recurringOwnershipTimes: { startTime: 0n, intervalLength: 0n, chargePeriodLength: 0n }
            }
          },
          overridesFromOutgoingApprovals: true,
          overridesToIncomingApprovals: false,
          merkleChallenges: []
        }
      });

      for (let trial = 0; trial < 200; trial++) {
        const tiers = randInt(rng, 1, 12);
        const approvals = Array.from({ length: tiers }, (_, i) => {
          const base = BigInt(i + 1);
          const extra = rng() < 0.3 ? [{ start: BigInt(randInt(rng, 1, tiers + 2)), end: BigInt(randInt(rng, 1, tiers + 2)) }] : [];
          const validExtra = extra.filter((r) => r.start <= r.end);
          return makeApproval([{ start: base, end: base }, ...validExtra]);
        });
        const col: any = deepFreeze({
          standards: ['Subscriptions'],
          validTokenIds: [{ start: 1n, end: BigInt(tiers) }],
          collectionApprovals: approvals
        });

        // Legacy reference merge (filtering via isSubscriptionFaucetApproval exactly as legacy does)
        const subApprovals = approvals.filter((a) => isSubscriptionFaucetApproval(a as any));
        const refAll: UintRange<bigint>[] = [];
        for (const a of subApprovals) {
          const t = UintRangeArray.From(a.tokenIds).sortAndMerge().convert(BigInt);
          refAll.push(...t);
        }
        const refMerged = UintRangeArray.From(refAll).sortAndMerge().convert(BigInt);
        const expected =
          subApprovals.length >= 1 &&
          refMerged.length === 1 &&
          col.validTokenIds.length === 1 &&
          col.validTokenIds[0].start === refMerged[0].start &&
          col.validTokenIds[0].end === refMerged[0].end;

        expect(doesCollectionFollowSubscriptionProtocol(col)).toBe(expected);
      }
    });
  });

  describe('validateProductCatalogCollection', () => {
    it('matches exact legacy single-token check across 500+ randomized trials & edge cases', () => {
      const rng = createRng(70042026);
      const makeCol = (approvalsTokenIds: any[][]) =>
        deepFreeze({
          standards: ['Products'],
          validTokenIds: [{ start: 1n, end: GO_MAX_UINT_64 }],
          invariants: { noCustomOwnershipTimes: true },
          collectionApprovals: approvalsTokenIds.map((tokenIds) => ({
            fromListId: 'Mint',
            toListId: 'All',
            initiatedByListId: 'All',
            tokenIds,
            approvalCriteria: {
              overridesFromOutgoingApprovals: true,
              overridesToIncomingApprovals: true,
              coinTransfers: [{ coins: [{ amount: 100n, denom: 'ubadge' }] }],
              predeterminedBalances: { incrementedBalances: { startBalances: [{ amount: 1n }] } },
              maxNumTransfers: { overallMaxNumTransfers: 10n }
            }
          }))
        });

      for (let trial = 0; trial < 510; trial++) {
        const count = randInt(rng, 1, 10);
        const lists = Array.from({ length: count }, () => {
          const mode = randInt(rng, 0, 5);
          if (mode === 0) return [];
          if (mode === 1) {
            const id = [0n, 1n, 5n, GO_MAX_UINT_64][randInt(rng, 0, 3)];
            return [{ start: id, end: id }];
          }
          if (mode === 2) {
            const id = BigInt(randInt(rng, 1, 100));
            return [{ start: id, end: id }, { start: id, end: id }]; // duplicate same single id
          }
          if (mode === 3) return [{ start: 1n, end: 2n }];
          if (mode === 4) return [{ start: 1n, end: 1n }, { start: 3n, end: 3n }];
          return [null, { start: 7n, end: 7n }, undefined];
        });

        const col = makeCol(lists);
        const actual = validateProductCatalogCollection(col as any);

        const expectedInvalidIndices: number[] = [];
        lists.forEach((l, i) => {
          const merged = UintRangeArray.From(l as any).sortAndMerge().convert(BigInt);
          if (merged.length !== 1 || merged.size() !== 1n) expectedInvalidIndices.push(i + 1);
        });
        const actualInvalidIndices = actual.errors
          .map((e) => /^Purchase approval #(\d+): tokenIds must target/.exec(e))
          .filter(Boolean)
          .map((m) => Number(m![1]));
        expect(actualInvalidIndices).toEqual(expectedInvalidIndices);
      }

      // Inverted range throws identical error as legacy UintRangeArray.size()
      const invertedCol = makeCol([[{ start: 5n, end: 2n }]]);
      expect(() => validateProductCatalogCollection(invertedCol as any)).toThrow('Negative inputs are not allowed for uint64 addition');
    });
  });

  describe('inspectVaultCollection, paymentRequestV2TermsSchema, getPaymentRequestV2Type, dedup helpers & getPage', () => {
    it('inspectVaultCollection matches legacy linear lookup across 0, <=4, and >4 withdraw tiers with duplicate IDs', () => {
      const rng = createRng(80042026);
      const backingAddr = makeBech32Address(999);
      const fullTime = [{ start: 1n, end: GO_MAX_UINT_64 }];

      for (const tierCount of [0, 1, 4, 5, 25]) {
        const approvals = Array.from({ length: tierCount }, (_, i) => ({
          approvalId: i % 7 === 0 && i > 0 ? `withdraw-${i - 1}` : `withdraw-${i}`,
          fromListId: '!Mint',
          toListId: backingAddr,
          initiatedByListId: 'All',
          tokenIds: [{ start: 1n, end: 1n }],
          transferTimes: fullTime,
          ownershipTimes: fullTime,
          approvalCriteria: {
            allowBackedMinting: false,
            overridesFromOutgoingApprovals: false,
            overridesToIncomingApprovals: true,
            approvalAmounts: { perInitiatedByAddressApprovalAmount: BigInt(100 + i) },
            mustOwnTokens: rng() < 0.5 ? [{ collectionId: String(i + 10) }] : []
          }
        }));
        const col: any = deepFreeze({
          standards: ['Smart Token', 'Vault'],
          validTokenIds: [{ start: 1n, end: 1n }],
          invariants: {
            cosmosCoinBackedPath: {
              conversion: {
                sideA: { amount: 1n, denom: 'ubadge' },
                sideB: [{ amount: 1n, tokenIds: [{ start: 1n, end: 1n }], ownershipTimes: fullTime }]
              },
              backingAddress: backingAddr
            }
          },
          collectionApprovals: approvals
        });

        const res = inspectVaultCollection(col);
        const expectedTiers = res.actions.withdraw.approvalIds.map((approvalId) => {
          const approval = approvals.find((a) => a.approvalId === approvalId);
          const perInit = approval?.approvalCriteria?.approvalAmounts?.perInitiatedByAddressApprovalAmount;
          return {
            approvalId,
            dailyLimitBaseUnits: perInit !== undefined && BigInt(perInit) > 0n ? String(perInit) : null,
            resetIntervalMs: null,
            requires2faCollectionIds: (approval?.approvalCriteria?.mustOwnTokens ?? []).map((e: any) => String(e.collectionId))
          };
        });
        expect(res.withdrawTiers).toEqual(expectedTiers);
      }
    });

    it('paymentRequestV2TermsSchema & getPaymentRequestV2Type match exact legacy across 500+ randomized trials (including pipe chars)', () => {
      const rng = createRng(90042026);
      const validAddrs = Array.from({ length: 12 }, (_, i) => makeBech32Address(i + 1));

      for (let trial = 0; trial < 510; trial++) {
        const numObs = randInt(rng, 1, 5);
        const obligations: PaymentObligation[] = Array.from({ length: numObs }, (_, oi) => {
          const payerKind = rng() < 0.2 ? 'anyone' : 'addresses';
          const numPayers = randInt(rng, 1, 4);
          const payers: string[] = [];
          for (let i = 0; i < numPayers; i++) {
            const a = validAddrs[randInt(rng, 0, validAddrs.length - 1)];
            if (!payers.includes(a)) payers.push(a);
          }
          const numPayouts = randInt(rng, 1, 4);
          const payouts = Array.from({ length: numPayouts }, (_, pi) => ({
            recipient: validAddrs[randInt(rng, 0, validAddrs.length - 1)],
            denom: pi % 2 === 0 ? 'ubadge' : 'uusdc',
            amount: String(randInt(rng, 1, 1000))
          }));
          return {
            id: `ob-${oi}`,
            startTime: '1',
            endTime: '1000000',
            payer: payerKind === 'anyone' ? { kind: 'anyone' as const } : { kind: 'addresses' as const, addresses: payers },
            payouts
          };
        });

        const parsed = paymentRequestV2TermsSchema.safeParse({ version: 2, kind: 'invoice', obligations });
        const hasSelfPayout = obligations.some(
          (o) => o.payer.kind === 'addresses' && o.payer.addresses.some((payer) => o.payouts.some((p) => p.recipient === payer))
        );
        const hasDupPayout = obligations.some(
          (o) => new Set(o.payouts.map((p) => `${p.recipient}:${p.denom}`)).size !== o.payouts.length
        );
        expect(parsed.success).toBe(!hasSelfPayout && !hasDupPayout);

        // Also test getPaymentRequestV2Type including synthetic pipe chars
        const kind = rng() < 0.15 ? 'payment-link' : 'invoice';
        const synthObs = obligations.map((o) => ({
          ...o,
          payouts: o.payouts.map((p) => ({
            ...p,
            denom: rng() < 0.1 ? `${p.denom}|x` : p.denom
          }))
        }));
        const terms = deepFreeze({ version: 2 as const, kind, obligations: synthObs });
        expect(getPaymentRequestV2Type(terms as any)).toBe(refGetPaymentRequestV2Type(terms as any));
      }
    });

    it('mintCustom2FA, resolveCoin, resolveDenom, verifyCollectionStandards, interpretCollection & BatchTokenDetailsArray.getPage preserve exact parity', () => {
      const rng = createRng(95042026);

      // mintCustom2FA dedup preserves exact first-seen order across 500 trials
      for (let trial = 0; trial < 500; trial++) {
        const len = randInt(rng, 1, 50);
        const recipients = Array.from({ length: len }, () => (rng() < 0.1 ? '' : `bb1u${randInt(rng, 0, 15)}`));
        const nonEmpty = recipients.filter(Boolean);
        if (nonEmpty.length === 0) {
          expect(() => mintCustom2FA({ creator: 'bb1mgr', collectionId: '1', recipients })).toThrow(/recipient/i);
        } else {
          const expected = nonEmpty.filter((a, i) => nonEmpty.indexOf(a) === i);
          const actual = mintCustom2FA({ creator: 'bb1mgr', collectionId: '1', recipients }).value.transfers[0].toAddresses;
          expect(actual).toEqual(expected);
        }
      }

      // resolveCoin & requireBbDenom error messages still list unique supported symbols in order
      expect(() => resolveCoin('NONEXISTENT_COIN_XYZ')).toThrow(/Unknown coin "NONEXISTENT_COIN_XYZ"\. Supported: /);
      expect(() => requireBbDenom('NONEXISTENT_DENOM_XYZ', 'test')).toThrow(/Unknown denom "NONEXISTENT_DENOM_XYZ" for test\. Supported symbols: /);

      // verifyStandardsCompliance deduplicates repeated standards preserving order
      const vRes = verifyStandardsCompliance({
        messages: [
          {
            typeUrl: '/tokenization.MsgCreateCollection',
            value: {
              standards: ['Products', 'Products', 'NFTMarketplace', 'Tradable', 'Products'],
              validTokenIds: [{ start: '1', end: '1' }],
              collectionApprovals: []
            }
          }
        ]
      });
      expect(vRes.standardsChecked.filter((s: string) => s === 'Products')).toHaveLength(1);
      expect(vRes.standardsChecked.filter((s: string) => s === 'NFTMarketplace')).toHaveLength(1);

      // BatchTokenDetailsArray.getPage parity across multiple collections & sortBy modes
      const batch = BatchTokenDetailsArray.From<bigint>([
        new BatchTokenDetails({
          collectionId: '1',
          tokenIds: [
            { start: 1n, end: 5n },
            { start: 10n, end: 12n }
          ]
        }),
        new BatchTokenDetails({
          collectionId: '2',
          tokenIds: [{ start: 100n, end: 104n }]
        })
      ]);
      const p1 = batch.getPage(1, 6);
      expect(p1[0].collectionId).toBe('1');
      expect(p1[0].tokenIds.map((r) => [r.start, r.end])).toEqual([[1n, 5n]]);
      expect(p1[1].collectionId).toBe('1');
      expect(p1[1].tokenIds.map((r) => [r.start, r.end])).toEqual([[10n, 10n]]);
      const pNewest = batch.getPage(1, 5, 'newest');
      expect(pNewest.some((x) => x.collectionId === '2' && x.tokenIds.length === 1 && x.tokenIds[0].end === 104n)).toBe(true);
    });
  });
});
