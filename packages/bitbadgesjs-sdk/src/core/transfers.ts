import type { BitBadgesAddress } from '@/api-indexer/docs-types/interfaces.js';
import { BaseNumberTypeClass, convertClassPropertiesAndMaintainNumberTypes, ConvertOptions, getConverterFunction } from '@/common/base.js';
import type { iBalance, iTransfer } from '@/interfaces/types/core.js';
import * as prototokenization from '@/proto/tokenization/transfers_pb.js';
import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import { convertToBitBadgesAddress, getConvertFunctionFromPrefix } from '../address-converter/converter.js';
import { castNumberType, safeAddKeepLeft, safeMultiplyKeepLeft, safeSubtractKeepLeft } from '../common/math.js';
import type { NumberType } from '../common/string-numbers.js';
import { BigIntify, Stringify } from '../common/string-numbers.js';
import { addBalances, Balance, BalanceArray, cleanBalances } from './balances.js';
import { ApprovalIdentifierDetails, PrecalculateBalancesFromApprovalDetails, PrecalculationOptions, ETHSignatureProof, MerkleProof } from './misc.js';
import { UintRange, UintRangeArray } from './uintRanges.js';

/**
 * Transfer is used to represent a transfer of tokens. This is compatible with the MsgTransferTokens message.
 *
 * @category Approvals / Transferability
 */
export class Transfer<T extends NumberType> extends BaseNumberTypeClass<Transfer<T>> implements iTransfer<T> {
  from: BitBadgesAddress;
  toAddresses: BitBadgesAddress[];
  balances: BalanceArray<T>;
  precalculateBalancesFromApproval?: PrecalculateBalancesFromApprovalDetails<T>;
  merkleProofs?: MerkleProof[];
  ethSignatureProofs?: ETHSignatureProof[];
  memo?: string;
  prioritizedApprovals?: ApprovalIdentifierDetails<T>[];
  onlyCheckPrioritizedCollectionApprovals?: boolean | undefined;
  onlyCheckPrioritizedIncomingApprovals?: boolean | undefined;
  onlyCheckPrioritizedOutgoingApprovals?: boolean | undefined;

  constructor(transfer: iTransfer<T>) {
    super();
    this.from = transfer.from;
    this.toAddresses = transfer.toAddresses;
    this.balances = BalanceArray.From(transfer.balances);
    this.precalculateBalancesFromApproval = transfer.precalculateBalancesFromApproval
      ? new PrecalculateBalancesFromApprovalDetails(transfer.precalculateBalancesFromApproval)
      : undefined;
    this.merkleProofs = transfer.merkleProofs ? transfer.merkleProofs.map((b) => new MerkleProof(b)) : undefined;
    this.ethSignatureProofs = transfer.ethSignatureProofs ? transfer.ethSignatureProofs.map((b) => new ETHSignatureProof(b)) : undefined;
    this.memo = transfer.memo;
    this.prioritizedApprovals = transfer.prioritizedApprovals
      ? transfer.prioritizedApprovals.map((b) => new ApprovalIdentifierDetails(b))
      : undefined;
    this.onlyCheckPrioritizedCollectionApprovals = transfer.onlyCheckPrioritizedCollectionApprovals;

    this.onlyCheckPrioritizedIncomingApprovals = transfer.onlyCheckPrioritizedIncomingApprovals;
    this.onlyCheckPrioritizedOutgoingApprovals = transfer.onlyCheckPrioritizedOutgoingApprovals;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): Transfer<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as Transfer<U>;
  }

  toProto(): prototokenization.Transfer {
    return new prototokenization.Transfer(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): Transfer<U> {
    return Transfer.fromProto(prototokenization.Transfer.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): Transfer<U> {
    return Transfer.fromProto(prototokenization.Transfer.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.Transfer, convertFunction: (item: NumberType) => U): Transfer<U> {
    return new Transfer<U>({
      from: item.from,
      toAddresses: item.toAddresses,
      balances: item.balances.map((b) => Balance.fromProto(b, convertFunction)),
      precalculateBalancesFromApproval: item.precalculateBalancesFromApproval
        ? PrecalculateBalancesFromApprovalDetails.fromProto(item.precalculateBalancesFromApproval, convertFunction)
        : undefined,
      merkleProofs: item.merkleProofs ? item.merkleProofs.map((b) => MerkleProof.fromProto(b)) : undefined,
      ethSignatureProofs: item.ethSignatureProofs ? item.ethSignatureProofs.map((b) => ETHSignatureProof.fromProto(b)) : undefined,
      memo: item.memo ? item.memo : undefined,
      prioritizedApprovals: item.prioritizedApprovals
        ? item.prioritizedApprovals.map((b) => ApprovalIdentifierDetails.fromProto(b, convertFunction))
        : undefined,

      onlyCheckPrioritizedCollectionApprovals: item.onlyCheckPrioritizedCollectionApprovals,
      onlyCheckPrioritizedIncomingApprovals: item.onlyCheckPrioritizedIncomingApprovals,
      onlyCheckPrioritizedOutgoingApprovals: item.onlyCheckPrioritizedOutgoingApprovals
    });
  }

  toBech32Addresses(prefix: string): Transfer<T> {
    return new Transfer({
      ...this,
      from: getConvertFunctionFromPrefix(prefix)(this.from),
      toAddresses: this.toAddresses.map((x) => getConvertFunctionFromPrefix(prefix)(x)),
      precalculateBalancesFromApproval: this.precalculateBalancesFromApproval?.toBech32Addresses(prefix),
      prioritizedApprovals: this.prioritizedApprovals?.map((x) => x.toBech32Addresses(prefix))
    });
  }
}

/**
 * @category Interfaces
 */
export interface iOffChainBalancesMap<T extends NumberType> {
  [bitbadgesAddressOrListId: string]: iBalance<T>[];
}

/**
 * @category Balances
 *
 * @typedef {Object} OffChainBalancesMap
 *
 * OffChainBalancesMap is a map of BitBadges addresses or listIDs to an array of balances. This is the expected format
 * for collections with off-chain balances. Host this on your server in JSON format.
 */
export interface OffChainBalancesMap<T extends NumberType> {
  [bitbadgesAddressOrListId: string]: BalanceArray<T>;
}

/**
 * @category Balances
 */
export function convertOffChainBalancesMap<T extends NumberType, U extends NumberType>(
  item: iOffChainBalancesMap<T>,
  convertFunction: (item: NumberType) => U
): OffChainBalancesMap<U> {
  const newMap: OffChainBalancesMap<U> = {};
  for (const [key, value] of Object.entries(item)) {
    newMap[key] = BalanceArray.From(value).convert(convertFunction);
  }

  return newMap;
}

/**
 * @category Interfaces
 */
export interface iTransferWithIncrements<T extends NumberType> extends iTransfer<T> {
  /** The number of addresses to send the tokens to. This takes priority over toAddresses.length (used when you don't know exact addresses (i.e. you know number of codes)). */
  toAddressesLength?: T;

  /** The number to increment the tokenIDs by for each transfer. */
  incrementTokenIdsBy?: T;

  /** The number to increment the ownershipTimes by for each transfer. */
  incrementOwnershipTimesBy?: T;

  /** The number of unix milliseconds to approve starting from now. */
  durationFromTimestamp?: T;
}

/**
 * TransferWithIncrements is a type that is used to better handle batch transfers, potentially with incremented tokenIDs.
 *
 * @remarks
 * For example, if you have 100 addresses and want to send 1 token to each address,
 * you would set toAddressesLength to 100 and incrementIdsBy to 1. This would send token IDs 1 to the first address,
 * 2 to the second, and so on.
 *
 * @see
 * This type is compatible with the getBalancesAfterTransfers function and the getTransfersFromTransfersWithIncrements function.
 *
 * @category Approvals / Transferability
 */
export class TransferWithIncrements<T extends NumberType>
  extends BaseNumberTypeClass<TransferWithIncrements<T>>
  implements iTransferWithIncrements<T>
{
  toAddressesLength?: T;
  incrementTokenIdsBy?: T;
  incrementOwnershipTimesBy?: T;
  durationFromTimestamp?: T;
  from: BitBadgesAddress;
  toAddresses: BitBadgesAddress[];
  balances: BalanceArray<T>;
  precalculateBalancesFromApproval?: PrecalculateBalancesFromApprovalDetails<T>;
  merkleProofs?: MerkleProof[];
  memo?: string;
  prioritizedApprovals?: ApprovalIdentifierDetails<T>[];
  onlyCheckPrioritizedCollectionApprovals?: boolean | undefined;
  onlyCheckPrioritizedIncomingApprovals?: boolean | undefined;
  onlyCheckPrioritizedOutgoingApprovals?: boolean | undefined;

  constructor(data: iTransferWithIncrements<T>) {
    super();
    this.toAddressesLength = data.toAddressesLength;
    this.incrementTokenIdsBy = data.incrementTokenIdsBy;
    this.incrementOwnershipTimesBy = data.incrementOwnershipTimesBy;
    this.durationFromTimestamp = data.durationFromTimestamp;
    this.from = data.from;
    this.toAddresses = data.toAddresses;
    this.balances = BalanceArray.From(data.balances);
    this.precalculateBalancesFromApproval = data.precalculateBalancesFromApproval
      ? new PrecalculateBalancesFromApprovalDetails(data.precalculateBalancesFromApproval)
      : undefined;
    this.merkleProofs = data.merkleProofs ? data.merkleProofs.map((b) => new MerkleProof(b)) : undefined;
    this.memo = data.memo;
    this.prioritizedApprovals = data.prioritizedApprovals ? data.prioritizedApprovals.map((b) => new ApprovalIdentifierDetails(b)) : undefined;
    this.onlyCheckPrioritizedCollectionApprovals = data.onlyCheckPrioritizedCollectionApprovals;
    this.onlyCheckPrioritizedIncomingApprovals = data.onlyCheckPrioritizedIncomingApprovals;
    this.onlyCheckPrioritizedOutgoingApprovals = data.onlyCheckPrioritizedOutgoingApprovals;
  }

  getNumberFieldNames(): string[] {
    return ['toAddressesLength', 'incrementTokenIdsBy', 'incrementOwnershipTimesBy', 'durationFromTimestamp'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TransferWithIncrements<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TransferWithIncrements<U>;
  }
}

/**
 * Given some transfers (potentially incremented), return the balance map to store as a JSON for a collection with off-chain balances.
 *
 * @category Balances
 */
export const createBalanceMapForOffChainBalances = <T extends NumberType>(transfersWithIncrements: iTransferWithIncrements<T>[]) => {
  const balanceMap: OffChainBalancesMap<T> = {};

  if (transfersWithIncrements.some((x) => x.durationFromTimestamp)) {
    throw new Error('durationFromTimestamp is not supported in createBalanceMapForOffChainBalances');
  }

  // Memoize Bech32 address normalization and accumulate pending balances per address
  // so each unique recipient executes a single O(K log K) addBalances sweep instead of
  // O(K^2 log K) incremental addBalances calls inside the transfer loop.
  const addressCache = new Map<string, string>();
  const resolveAddress = (addr: BitBadgesAddress): string => {
    if (typeof addr !== 'string') {
      return convertToBitBadgesAddress(addr);
    }
    let cached = addressCache.get(addr);
    if (cached === undefined) {
      cached = convertToBitBadgesAddress(addr);
      addressCache.set(addr, cached);
    }
    return cached;
  };

  interface PendingRecipient {
    balances: iBalance<T>[];
    activeType?: string;
  }

  const pendingByAddr = new Map<string, PendingRecipient>();

  const appendBalancesForAddress = (address: BitBadgesAddress, batch: readonly iBalance<T>[]) => {
    const bitbadgesAddress = resolveAddress(address);
    let entry = pendingByAddr.get(bitbadgesAddress);
    if (!entry) {
      entry = { balances: [], activeType: undefined };
      pendingByAddr.set(bitbadgesAddress, entry);
    }
    if (batch.length === 0) return;

    // Validate eagerly in exact applyBalancesDelta2D order so error semantics match
    // sequential currBalances.addBalances(batch) calls identically.
    let sampleType: string | undefined = entry.activeType;
    let addedAnyNonZero = false;
    let nonZeroType: string | undefined = entry.activeType;
    for (let i = 0; i < batch.length; i++) {
      const b = batch[i];
      if (b.tokenIds.length === 0) {
        throw new Error('invalid idRanges');
      }
      const amtType = typeof b.amount;
      if (sampleType !== undefined && amtType !== sampleType) {
        throw new Error('mismatched types for uint64 addition');
      }
      if (sampleType === undefined) {
        sampleType = amtType;
      }
      if (b.ownershipTimes.length === 0) continue;
      const amtBig = BigInt(b.amount);
      if (amtBig < 0n) {
        throw new Error('Negative inputs are not allowed for uint64 addition');
      }
      if (amtBig === 0n) continue;
      entry.balances.push(b);
      addedAnyNonZero = true;
      if (nonZeroType === undefined) {
        nonZeroType = amtType;
      }
    }
    if (addedAnyNonZero && entry.activeType === undefined) {
      entry.activeType = nonZeroType;
    }
  };

  for (let tIdx = 0; tIdx < transfersWithIncrements.length; tIdx++) {
    const transferRaw = transfersWithIncrements[tIdx];
    const { toAddressesLength, incrementTokenIdsBy, incrementOwnershipTimesBy } = transferRaw;
    const toAddresses = transferRaw.toAddresses;
    const baseBalances = BalanceArray.From(transferRaw.balances);

    if (incrementTokenIdsBy || incrementOwnershipTimesBy) {
      const length = toAddressesLength ? Number(toAddressesLength) : toAddresses.length;
      const currBalances = baseBalances;
      const incTok = incrementTokenIdsBy || 0n;
      const incOwn = incrementOwnershipTimesBy || 0n;

      for (let i = 0; i < length; i++) {
        // Snapshot current step's balances without allocating full Transfer wrapper instances
        const stepBatch: iBalance<T>[] = new Array(currBalances.length);
        for (let bIdx = 0; bIdx < currBalances.length; bIdx++) {
          const bal = currBalances[bIdx];
          const tIds = new Array<{ start: T; end: T }>(bal.tokenIds.length);
          for (let r = 0; r < bal.tokenIds.length; r++) {
            const tr = bal.tokenIds[r];
            tIds[r] = { start: tr.start, end: tr.end };
          }
          const oTimes = new Array<{ start: T; end: T }>(bal.ownershipTimes.length);
          for (let r = 0; r < bal.ownershipTimes.length; r++) {
            const or = bal.ownershipTimes[r];
            oTimes[r] = { start: or.start, end: or.end };
          }
          stepBatch[bIdx] = { amount: bal.amount, tokenIds: tIds, ownershipTimes: oTimes };
        }

        appendBalancesForAddress(toAddresses[i], stepBatch);

        for (let bIdx = 0; bIdx < currBalances.length; bIdx++) {
          const bal = currBalances[bIdx];
          for (let r = 0; r < bal.tokenIds.length; r++) {
            const tr = bal.tokenIds[r];
            tr.start = safeAddKeepLeft(tr.start, incTok);
            tr.end = safeAddKeepLeft(tr.end, incTok);
          }
          for (let r = 0; r < bal.ownershipTimes.length; r++) {
            const or = bal.ownershipTimes[r];
            or.start = safeAddKeepLeft(or.start, incOwn);
            or.end = safeAddKeepLeft(or.end, incOwn);
          }
        }
      }
    } else {
      for (let j = 0; j < toAddresses.length; j++) {
        appendBalancesForAddress(toAddresses[j], baseBalances);
      }
    }
  }

  for (const [bitbadgesAddress, entry] of pendingByAddr.entries()) {
    balanceMap[bitbadgesAddress] = entry.balances.length > 0 ? addBalances<T>(entry.balances, []) : new BalanceArray<T>();
  }

  return balanceMap;
};

/**
 * Gets the token IDs to be transferred for a given transfer with increments.
 * @remarks
 * For a transfer with balances: [{ tokenIds: [{ start: 1n, end: 1n }], amount: 1n }], incrementTokenIdsBy: 1n, toAddressesLength: 1000
 * We return the range [{ start: 1n, end: 1000n }] because we increment the tokenIds by 1 each time.
 *
 * @category Balances
 */
export const getAllTokenIdsToBeTransferred = <T extends NumberType>(transfers: iTransferWithIncrements<T>[]) => {
  //NOTE: We do not support durationFromTimestamp in this function since we just return the tokenIds

  const allTokenIds: UintRangeArray<T> = new UintRangeArray<T>();
  let needsSortAndMerge = false;

  for (let tIdx = 0; tIdx < transfers.length; tIdx++) {
    const transfer = transfers[tIdx];
    //toAddressesLength takes priority
    const _numRecipients = transfer.toAddressesLength ? transfer.toAddressesLength : transfer.toAddresses ? transfer.toAddresses.length : 0;
    const numRecipients = BigInt(_numRecipients);
    const incTokenIds = transfer.incrementTokenIdsBy;
    const balances = transfer.balances;

    for (let bIdx = 0; bIdx < balances.length; bIdx++) {
      const tokenIds = balances[bIdx].tokenIds;
      //If incrementIdsBy is not set, then we are not incrementing tokenIds and we can just push them once
      if (!incTokenIds && !transfer.incrementOwnershipTimesBy) {
        if (needsSortAndMerge) {
          // complexity-ok: amortizes sortAndMerge only across transitions from incremented to non-incremented transfers
          allTokenIds.sortAndMerge();
          needsSortAndMerge = false;
        }
        for (let rIdx = 0; rIdx < tokenIds.length; rIdx++) {
          const r = tokenIds[rIdx];
          Array.prototype.push.call(allTokenIds, new UintRange<T>({ start: r.start, end: r.end }));
        }
      } else if (!incTokenIds) {
        if (numRecipients > 0n) {
          for (let rIdx = 0; rIdx < tokenIds.length; rIdx++) {
            const r = tokenIds[rIdx];
            Array.prototype.push.call(allTokenIds, new UintRange<T>({ start: r.start, end: r.end }));
          }
          needsSortAndMerge = true;
        }
      } else if (numRecipients > 0n) {
        needsSortAndMerge = true;
        if (!tokenIds || tokenIds.length === 0) continue;

        const inc = BigInt(incTokenIds);
        if (numRecipients > 1n && inc < 0n) {
          throw new Error('Negative inputs are not allowed for uint64 addition');
        }

        const lastStep = numRecipients - 1n;
        for (let rIdx = 0; rIdx < tokenIds.length; rIdx++) {
          const r = tokenIds[rIdx];
          const rStart = BigInt(r.start);
          const rEnd = BigInt(r.end);
          if (lastStep > 0n && (rStart < 0n || rEnd < 0n)) {
            throw new Error('Negative inputs are not allowed for uint64 addition');
          }

          if (lastStep === 0n || inc === 0n || inc <= rEnd - rStart + 1n) {
            // Closed-form O(1) union: consecutive shifted ranges overlap or are adjacent
            const finalEnd = lastStep === 0n || inc === 0n ? r.end : castNumberType(r.end, rEnd + inc * lastStep);
            Array.prototype.push.call(allTokenIds, new UintRange<T>({ start: r.start, end: finalEnd }));
          } else {
            // Gapped increments: emit shifted ranges directly without per-step cloning
            for (let i = 0n; i < numRecipients; i++) {
              const offset = inc * i;
              Array.prototype.push.call(
                allTokenIds,
                new UintRange<T>({
                  start: castNumberType(r.start, rStart + offset),
                  end: castNumberType(r.end, rEnd + offset)
                })
              );
            }
          }
        }
      }
    }
  }

  if (needsSortAndMerge) {
    allTokenIds.sortAndMerge();
  }

  return allTokenIds;
};

/**
 * Gets the balances to be transferred for a given transfer with increments.
 * @remarks
 * For a transfer with balances: [{ tokenIds: [{ start: 1n, end: 1n }], amount: 1n }], incrementTokenIdsBy: 1n, toAddressesLength: 1000
 * We return [{ tokenIds: [{ start: 1n, end: 1000n }], amount: 1n }] because we transfer x1 token to 1000 addresses
 * and increment the tokenIds by 1 each time.
 *
 * @category Balances
 */
export const getAllBalancesToBeTransferred = <T extends NumberType>(transfers: iTransferWithIncrements<T>[], blockTime: T) => {
  const deltas = collectTransferDeltas<bigint>(transfers, BigIntify(blockTime), BigIntify);
  if (deltas.length === 0) {
    return new BalanceArray<bigint>();
  }
  return addBalances<bigint>(deltas, []);
};

/**
 * Converts a TransferWithIncrements<bigint>[] to a Transfer<bigint>[].
 *
 * Note that if there are N increments, this will create N transfers.
 *
 * @param {TransferWithIncrements<bigint>[]} transfersWithIncrements - The list of transfers with increments.
 *
 * @category Balances
 */
export const getTransfersFromTransfersWithIncrements = <T extends NumberType>(
  transfersWithIncrements: iTransferWithIncrements<T>[],
  blockTime: T
) => {
  const transfers: Transfer<T>[] = [];

  const transfersConverted = transfersWithIncrements.map((transfer) => new TransferWithIncrements(transfer));
  for (const transferExtended of transfersConverted) {
    const { toAddressesLength, incrementTokenIdsBy, incrementOwnershipTimesBy, durationFromTimestamp, ...transfer } = transferExtended;
    const length = toAddressesLength ? Number(toAddressesLength) : transfer.toAddresses.length;

    //If tokens are incremented, we create N unique transfers (one to each address).
    //Else, we can create one transfer with N addresses
    if (incrementTokenIdsBy || incrementOwnershipTimesBy || durationFromTimestamp) {
      const currBalances = transfer.balances.clone();

      // Apply durationFromTimestamp before the loop so the first recipient
      // gets the correct ownership times (not the raw transfer definition times)
      if (durationFromTimestamp) {
        for (const balance of currBalances) {
          let endTime = safeAddKeepLeft(blockTime, durationFromTimestamp || 0n);
          endTime = safeSubtractKeepLeft(endTime, 1n);

          balance.ownershipTimes = UintRangeArray.From([{ start: blockTime, end: endTime }]);
        }
      }

      for (let i = 0; i < length; i++) {
        // new Transfer(...) always clones balances via BalanceArray.From(transfer.balances)
        transfers.push(
          new Transfer({
            ...transfer,
            toAddresses: [transfer.toAddresses[i]],
            balances: currBalances
          })
        );

        for (const balance of currBalances) {
          for (const tokenId of balance.tokenIds) {
            tokenId.start = safeAddKeepLeft(tokenId.start, incrementTokenIdsBy || 0n);
            tokenId.end = safeAddKeepLeft(tokenId.end, incrementTokenIdsBy || 0n);
          }

          if (!durationFromTimestamp) {
            for (const ownershipTime of balance.ownershipTimes) {
              ownershipTime.start = safeAddKeepLeft(ownershipTime.start, incrementOwnershipTimesBy || 0n);
              ownershipTime.end = safeAddKeepLeft(ownershipTime.end, incrementOwnershipTimesBy || 0n);
            }
          }
        }
      }
    } else {
      transfers.push(new Transfer(transfer));
    }
  }

  return transfers;
};

/**
 * Returns the post balance after a transfer of x(amountToTransfer * numRecipients) from startTokenId to endTokenId
 *
 * @param {Balance<bigint>[]} balance - The balance to subtract from.
 * @param {bigint} startTokenId - The start token ID to subtract from.
 * @param {bigint} endTokenId - The end token ID to subtract from.
 * @param {bigint} amountToTransfer - The amount to subtract.
 * @param {bigint} numRecipients - The number of recipients to subtract from.
 *
 * @category Balances
 */
export const getBalanceAfterTransfer = <T extends NumberType>(
  balance: iBalance<T>[],
  startTokenId: T,
  endTokenId: T,
  ownershipTimeStart: T,
  ownershipTimeEnd: T,
  amountToTransfer: T,
  numRecipients: T,
  allowUnderflow?: boolean
) => {
  const convertFunction = getConverterFunction(startTokenId);
  const balanceCopy = BalanceArray.From(balance);
  balanceCopy.subtractBalances(
    [
      {
        amount: convertFunction(BigInt(amountToTransfer) * BigInt(numRecipients)),
        tokenIds: [{ start: startTokenId, end: endTokenId }],
        ownershipTimes: [{ start: ownershipTimeStart, end: ownershipTimeEnd }]
      }
    ],
    !!allowUnderflow
  );

  return cleanBalances(balanceCopy);
};

function collectTransferDeltas<U extends NumberType>(
  transfersArr: iTransferWithIncrements<any>[],
  blockTime: U,
  forcedConvert?: (item: NumberType) => U
): iBalance<U>[] {
  const deltas: iBalance<U>[] = [];

  for (let tIdx = 0; tIdx < transfersArr.length; tIdx++) {
    const transfer = transfersArr[tIdx];
    const _numRecipients = transfer.toAddressesLength ? transfer.toAddressesLength : transfer.toAddresses ? transfer.toAddresses.length : 0;
    const numRecipients = BigInt(_numRecipients);
    const balances = transfer.balances;

    const incTokenIdsRaw = transfer.incrementTokenIdsBy;
    const incOwnRaw = transfer.incrementOwnershipTimesBy;
    const durRaw = transfer.durationFromTimestamp;

    const incTokenIds = incTokenIdsRaw !== undefined ? (forcedConvert ? forcedConvert(incTokenIdsRaw) : incTokenIdsRaw) : undefined;
    const incOwn = incOwnRaw !== undefined ? (forcedConvert ? forcedConvert(incOwnRaw) : incOwnRaw) : undefined;
    const dur = durRaw !== undefined ? (forcedConvert ? forcedConvert(durRaw) : durRaw) : undefined;

    for (let bIdx = 0; bIdx < balances.length; bIdx++) {
      const balance = balances[bIdx];
      const rawTokenIds = balance.tokenIds;
      const rawOwnershipTimes = balance.ownershipTimes;
      if (rawTokenIds.length === 0 || rawOwnershipTimes.length === 0) continue;

      const convertFunction: (item: NumberType) => U = forcedConvert ?? getConverterFunction(rawTokenIds[0].start);

      // If no increment/duration options are set, batch multiply amount by numRecipients
      if (!incTokenIds && !incOwn && !dur) {
        const totalAmount = convertFunction(BigInt(balance.amount) * numRecipients);
        for (let ti = 0; ti < rawTokenIds.length; ti++) {
          const tr = rawTokenIds[ti];
          const tStart = forcedConvert ? forcedConvert(tr.start) : tr.start;
          const tEnd = forcedConvert ? forcedConvert(tr.end) : tr.end;
          for (let oi = 0; oi < rawOwnershipTimes.length; oi++) {
            const or = rawOwnershipTimes[oi];
            deltas.push({
              amount: totalAmount,
              tokenIds: [{ start: tStart, end: tEnd }],
              ownershipTimes: [
                {
                  start: forcedConvert ? forcedConvert(or.start) : or.start,
                  end: forcedConvert ? forcedConvert(or.end) : or.end
                }
              ]
            });
          }
        }
        continue;
      }

      const incTokBig = incTokenIds ? BigInt(incTokenIds) : 0n;
      const incOwnBig = incOwn ? BigInt(incOwn) : 0n;
      const durBig = dur ? BigInt(dur) : 0n;

      let fastIncrementBadges = !incTokenIds;
      if (!fastIncrementBadges) {
        fastIncrementBadges = true;
        for (let ti = 0; ti < rawTokenIds.length; ti++) {
          const sz = BigInt(rawTokenIds[ti].end) - BigInt(rawTokenIds[ti].start) + 1n;
          if (convertFunction(sz) !== incTokenIds) {
            fastIncrementBadges = false;
            break;
          }
        }
      }

      let fastIncrementOwnershipTimes = !incOwn || durBig > 0n;
      if (!fastIncrementOwnershipTimes) {
        fastIncrementOwnershipTimes = true;
        for (let oi = 0; oi < rawOwnershipTimes.length; oi++) {
          const sz = BigInt(rawOwnershipTimes[oi].end) - BigInt(rawOwnershipTimes[oi].start) + 1n;
          if (convertFunction(sz) !== incOwn) {
            fastIncrementOwnershipTimes = false;
            break;
          }
        }
      }

      const singleAmount = convertFunction(BigInt(balance.amount));

      if (fastIncrementBadges && fastIncrementOwnershipTimes) {
        const tokSpan = safeMultiplyKeepLeft(incTokenIds || (0n as U), numRecipients - 1n);
        const outTokenIds = new Array<{ start: U; end: U }>(rawTokenIds.length);
        for (let ti = 0; ti < rawTokenIds.length; ti++) {
          const tr = rawTokenIds[ti];
          const tStart = forcedConvert ? forcedConvert(tr.start) : tr.start;
          const tEnd = forcedConvert ? forcedConvert(tr.end) : tr.end;
          outTokenIds[ti] = { start: tStart, end: safeAddKeepLeft(tEnd, tokSpan) };
        }

        let outOwnTimes: Array<{ start: U; end: U }>;
        if (dur) {
          const endTime = safeSubtractKeepLeft(safeAddKeepLeft(blockTime, dur || 0n), 1n);
          outOwnTimes = [{ start: blockTime, end: endTime }];
        } else {
          const ownSpan = safeMultiplyKeepLeft(incOwn || (0n as U), numRecipients - 1n);
          outOwnTimes = new Array<{ start: U; end: U }>(rawOwnershipTimes.length);
          for (let oi = 0; oi < rawOwnershipTimes.length; oi++) {
            const or = rawOwnershipTimes[oi];
            const oStart = forcedConvert ? forcedConvert(or.start) : or.start;
            const oEnd = forcedConvert ? forcedConvert(or.end) : or.end;
            outOwnTimes[oi] = { start: oStart, end: safeAddKeepLeft(oEnd, ownSpan) };
          }
        }

        for (let ti = 0; ti < outTokenIds.length; ti++) {
          for (let oi = 0; oi < outOwnTimes.length; oi++) {
            deltas.push({
              amount: singleAmount,
              tokenIds: [outTokenIds[ti]],
              ownershipTimes: [outOwnTimes[oi]]
            });
          }
        }
      } else {
        const hasIncOwnership = Boolean(incOwn && incOwnBig !== 0n);
        const hasDuration = Boolean(dur && durBig > 0n);
        const durationOwnershipTimes =
          !hasIncOwnership && hasDuration && numRecipients > 1n
            ? [{ start: blockTime, end: safeSubtractKeepLeft(safeAddKeepLeft(blockTime, dur!), 1n) }]
            : undefined;

        const baseTokens = rawTokenIds.map((tr: { start: NumberType; end: NumberType }) => ({
          start: BigInt(tr.start),
          end: BigInt(tr.end),
          origStart: (forcedConvert ? forcedConvert(tr.start) : tr.start) as U,
          origEnd: (forcedConvert ? forcedConvert(tr.end) : tr.end) as U
        }));
        const baseOwn = rawOwnershipTimes.map((or: { start: NumberType; end: NumberType }) => ({
          start: BigInt(or.start),
          end: BigInt(or.end),
          origStart: (forcedConvert ? forcedConvert(or.start) : or.start) as U,
          origEnd: (forcedConvert ? forcedConvert(or.end) : or.end) as U
        }));

        if (numRecipients > 1n) {
          if (incTokenIds && incTokBig < 0n) {
            throw new Error('Negative inputs are not allowed for uint64 addition');
          }
          if (hasIncOwnership && incOwnBig < 0n) {
            throw new Error('Negative inputs are not allowed for uint64 addition');
          }
        }

        for (let i = 0n; i < numRecipients; i++) {
          const tokOffset = incTokenIds ? incTokBig * i : 0n;
          const ownOffset = hasIncOwnership ? incOwnBig * i : 0n;
          const useDurOwn = i > 0n && durationOwnershipTimes !== undefined;

          for (let ti = 0; ti < baseTokens.length; ti++) {
            const bt = baseTokens[ti];
            const tStart = i === 0n || !incTokenIds ? bt.origStart : convertFunction(bt.start + tokOffset);
            const tEnd = i === 0n || !incTokenIds ? bt.origEnd : convertFunction(bt.end + tokOffset);

            if (useDurOwn) {
              deltas.push({
                amount: singleAmount,
                tokenIds: [{ start: tStart, end: tEnd }],
                ownershipTimes: durationOwnershipTimes
              });
            } else {
              for (let oi = 0; oi < baseOwn.length; oi++) {
                const bo = baseOwn[oi];
                const oStart = i === 0n || !hasIncOwnership ? bo.origStart : convertFunction(bo.start + ownOffset);
                const oEnd = i === 0n || !hasIncOwnership ? bo.origEnd : convertFunction(bo.end + ownOffset);
                deltas.push({
                  amount: singleAmount,
                  tokenIds: [{ start: tStart, end: tEnd }],
                  ownershipTimes: [{ start: oStart, end: oEnd }]
                });
              }
            }
          }
        }
      }
    }
  }

  return deltas;
}

/**
 * Returns the balance after a set of TransferWithIncrements<bigint>[].
 *
 * @param {Balance<bigint>[]} startBalance - The balance to subtract from.
 * @param {TransferWithIncrements<bigint>[]} transfers - The transfers that are being sent.
 *
 * @category Balances
 */
export const getBalancesAfterTransfers = <T extends NumberType>(
  startBalance: iBalance<T>[],
  transfersArr: iTransferWithIncrements<T>[],
  blockTime: T,
  allowUnderflow?: boolean
) => {
  const endBalances = BalanceArray.From(startBalance);
  const deltas = collectTransferDeltas<T>(transfersArr, blockTime);

  if (deltas.length > 0) {
    endBalances.subtractBalances(deltas, !!allowUnderflow);
    return endBalances.filterZeroBalances();
  }

  return cleanBalances(endBalances.filterZeroBalances());
};
