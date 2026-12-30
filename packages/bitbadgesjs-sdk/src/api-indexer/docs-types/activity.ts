import { BaseNumberTypeClass, convertClassPropertiesAndMaintainNumberTypes, ConvertOptions, deepCopyPrimitives } from '@/common/base.js';
import type { NumberType } from '@/common/string-numbers.js';
import { BalanceArray } from '@/core/balances.js';
import { ApprovalIdentifierDetails, PrecalculateBalancesFromApprovalDetails, PrecalculationOptions } from '@/core/misc.js';
import { CollectionId } from '@/interfaces/types/core.js';
import type {
  BitBadgesAddress,
  iActivityDoc,
  iClaimActivityDoc,
  iCoinTransferItem,
  iPointsActivityDoc,
  iTransferActivityDoc,
  UNIXMilliTimestamp
} from './interfaces.js';

/**
 * @inheritDoc iActivityDoc
 * @category Indexer
 */
export class ActivityDoc<T extends NumberType> extends BaseNumberTypeClass<ActivityDoc<T>> implements iActivityDoc<T> {
  timestamp: UNIXMilliTimestamp<T>;
  block: T;
  _notificationsHandled?: boolean;
  _docId: string;
  _id?: string;

  constructor(data: iActivityDoc<T>) {
    super();
    this.timestamp = data.timestamp;
    this.block = data.block;
    this._notificationsHandled = data._notificationsHandled;
    this._docId = data._docId;
    this._id = data._id;
  }

  getNumberFieldNames(): string[] {
    return ['timestamp', 'block'];
  }

  clone(): ActivityDoc<T> {
    if (this.constructor !== ActivityDoc) return super.clone();
    const out = Object.create(ActivityDoc.prototype) as ActivityDoc<T>;
    out.timestamp = this.timestamp;
    out.block = this.block;
    out._notificationsHandled = this._notificationsHandled;
    out._docId = this._docId;
    out._id = this._id;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ActivityDoc<U> {
    if (this.constructor !== ActivityDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ActivityDoc<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    const out = Object.create(ActivityDoc.prototype) as ActivityDoc<U>;
    out.timestamp = convNum(this.timestamp) as UNIXMilliTimestamp<U>;
    out.block = convNum(this.block);
    out._notificationsHandled = this._notificationsHandled;
    out._docId = this._docId;
    out._id = this._id;
    return out;
  }
}

/**
 * @category Indexer
 */
export class CoinTransferItem<T extends NumberType> extends BaseNumberTypeClass<CoinTransferItem<T>> implements iCoinTransferItem<T> {
  amount: T;
  denom: string;
  from: BitBadgesAddress;
  to: BitBadgesAddress;
  isProtocolFee: boolean;

  constructor(data: iCoinTransferItem<T>) {
    super();
    this.amount = data.amount;
    this.denom = data.denom;
    this.from = data.from;
    this.to = data.to;
    this.isProtocolFee = data.isProtocolFee;
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  clone(): CoinTransferItem<T> {
    if (this.constructor !== CoinTransferItem) return super.clone();
    const out = Object.create(CoinTransferItem.prototype) as CoinTransferItem<T>;
    out.amount = this.amount;
    out.denom = this.denom;
    out.from = this.from;
    out.to = this.to;
    out.isProtocolFee = this.isProtocolFee;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CoinTransferItem<U> {
    if (this.constructor !== CoinTransferItem || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CoinTransferItem<U>;
    }
    const out = Object.create(CoinTransferItem.prototype) as CoinTransferItem<U>;
    const amt = this.amount;
    const t = typeof amt;
    out.amount = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(amt) : (undefined as unknown as U);
    out.denom = this.denom;
    out.from = this.from;
    out.to = this.to;
    out.isProtocolFee = this.isProtocolFee;
    return out;
  }
}

/**
 * @inheritDoc iTransferActivityDoc
 * @category Indexer
 */
export class TransferActivityDoc<T extends NumberType> extends ActivityDoc<T> implements iTransferActivityDoc<T> {
  to: BitBadgesAddress[];
  from: BitBadgesAddress;
  balances: BalanceArray<T>;
  collectionId: CollectionId;
  initiatedBy: BitBadgesAddress;
  txHash?: string;

  memo?: string;
  precalculateBalancesFromApproval?: PrecalculateBalancesFromApprovalDetails<T>;
  prioritizedApprovals?: ApprovalIdentifierDetails<T>[];

  private?: boolean | undefined;
  precalculationOptions?: PrecalculationOptions<T>;
  coinTransfers?: CoinTransferItem<T>[];
  approvalsUsed?: ApprovalIdentifierDetails<T>[];
  tokenId?: T;
  price?: T;
  volume?: T;
  denom?: string;

  constructor(data: iTransferActivityDoc<T>) {
    super(data);
    this.to = data.to;
    this.from = data.from;
    this.balances = BalanceArray.From(data.balances);
    this.collectionId = data.collectionId;
    this.memo = data.memo;
    this.precalculateBalancesFromApproval = data.precalculateBalancesFromApproval
      ? new PrecalculateBalancesFromApprovalDetails(data.precalculateBalancesFromApproval)
      : undefined;
    this.prioritizedApprovals = data.prioritizedApprovals ? data.prioritizedApprovals.map((x) => new ApprovalIdentifierDetails(x)) : undefined;
    this.initiatedBy = data.initiatedBy;
    this.txHash = data.txHash;
    this.private = data.private;
    this.precalculationOptions = data.precalculationOptions ? new PrecalculationOptions(data.precalculationOptions) : undefined;
    this.coinTransfers = data.coinTransfers ? data.coinTransfers.map((x) => new CoinTransferItem(x)) : undefined;
    this.approvalsUsed = data.approvalsUsed ? data.approvalsUsed.map((x) => new ApprovalIdentifierDetails(x)) : undefined;
    this.tokenId = data.tokenId;
    this.price = data.price;
    this.volume = data.volume;
    this.denom = data.denom;
  }

  getNumberFieldNames(): string[] {
    return [...super.getNumberFieldNames(), 'tokenId', 'price', 'volume'];
  }

  clone(): TransferActivityDoc<T> {
    if (this.constructor !== TransferActivityDoc) return super.clone() as TransferActivityDoc<T>;
    const out = Object.create(TransferActivityDoc.prototype) as TransferActivityDoc<T>;
    out.timestamp = this.timestamp;
    out.block = this.block;
    out._notificationsHandled = this._notificationsHandled;
    out._docId = this._docId;
    out._id = this._id;
    out.to = Array.isArray(this.to) ? this.to.slice() : deepCopyPrimitives(this.to);
    out.from = this.from;
    out.balances = this.balances?.constructor === BalanceArray ? this.balances.clone() : BalanceArray.From(this.balances);
    out.collectionId = this.collectionId;
    out.memo = this.memo;
    out.precalculateBalancesFromApproval = this.precalculateBalancesFromApproval
      ? this.precalculateBalancesFromApproval.constructor === PrecalculateBalancesFromApprovalDetails
        ? this.precalculateBalancesFromApproval.clone()
        : new PrecalculateBalancesFromApprovalDetails(deepCopyPrimitives(this.precalculateBalancesFromApproval))
      : undefined;
    out.prioritizedApprovals = this.prioritizedApprovals
      ? this.prioritizedApprovals.map((x) =>
          x?.constructor === ApprovalIdentifierDetails ? x.clone() : new ApprovalIdentifierDetails(deepCopyPrimitives(x))
        )
      : undefined;
    out.initiatedBy = this.initiatedBy;
    out.txHash = this.txHash;
    out.private = this.private;
    out.precalculationOptions = this.precalculationOptions
      ? this.precalculationOptions.constructor === PrecalculationOptions
        ? this.precalculationOptions.clone()
        : new PrecalculationOptions(deepCopyPrimitives(this.precalculationOptions))
      : undefined;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransferItem ? x.clone() : new CoinTransferItem(deepCopyPrimitives(x))))
      : undefined;
    out.approvalsUsed = this.approvalsUsed
      ? this.approvalsUsed.map((x) =>
          x?.constructor === ApprovalIdentifierDetails ? x.clone() : new ApprovalIdentifierDetails(deepCopyPrimitives(x))
        )
      : undefined;
    out.tokenId = this.tokenId;
    out.price = this.price;
    out.volume = this.volume;
    out.denom = this.denom;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TransferActivityDoc<U> {
    if (this.constructor !== TransferActivityDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TransferActivityDoc<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    const out = Object.create(TransferActivityDoc.prototype) as TransferActivityDoc<U>;
    out.timestamp = convNum(this.timestamp) as UNIXMilliTimestamp<U>;
    out.block = convNum(this.block);
    out._notificationsHandled = this._notificationsHandled;
    out._docId = this._docId;
    out._id = this._id;
    out.to = Array.isArray(this.to) ? this.to.slice() : deepCopyPrimitives(this.to);
    out.from = this.from;
    out.balances =
      this.balances?.constructor === BalanceArray ? this.balances.convert(convertFunction) : BalanceArray.From(this.balances).convert(convertFunction);
    out.collectionId = this.collectionId;
    out.memo = this.memo;
    out.precalculateBalancesFromApproval = this.precalculateBalancesFromApproval
      ? (this.precalculateBalancesFromApproval.constructor === PrecalculateBalancesFromApprovalDetails
          ? this.precalculateBalancesFromApproval
          : new PrecalculateBalancesFromApprovalDetails(this.precalculateBalancesFromApproval)
        ).convert(convertFunction)
      : undefined;
    out.prioritizedApprovals = this.prioritizedApprovals
      ? this.prioritizedApprovals.map((x) =>
          (x?.constructor === ApprovalIdentifierDetails ? x.clone() : new ApprovalIdentifierDetails(deepCopyPrimitives(x))) as unknown as ApprovalIdentifierDetails<U>
        )
      : undefined;
    out.initiatedBy = this.initiatedBy;
    out.txHash = this.txHash;
    out.private = this.private;
    out.precalculationOptions = this.precalculationOptions
      ? (this.precalculationOptions.constructor === PrecalculationOptions
          ? this.precalculationOptions
          : new PrecalculationOptions(this.precalculationOptions)
        ).convert(convertFunction)
      : undefined;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransferItem ? x : new CoinTransferItem(x)).convert(convertFunction))
      : undefined;
    out.approvalsUsed = this.approvalsUsed
      ? this.approvalsUsed.map((x) =>
          (x?.constructor === ApprovalIdentifierDetails ? x.clone() : new ApprovalIdentifierDetails(deepCopyPrimitives(x))) as unknown as ApprovalIdentifierDetails<U>
        )
      : undefined;
    out.tokenId = this.tokenId !== undefined ? convNum(this.tokenId) : undefined;
    out.price = this.price !== undefined ? convNum(this.price) : undefined;
    out.volume = this.volume !== undefined ? convNum(this.volume) : undefined;
    out.denom = this.denom;
    return out;
  }
}

/**
 * @inheritDoc iClaimActivityDoc
 * @category Indexer
 */
export class ClaimActivityDoc<T extends NumberType> extends ActivityDoc<T> implements iClaimActivityDoc<T> {
  success: boolean;
  claimId: string;
  bitbadgesAddress: BitBadgesAddress;
  claimAttemptId: string;
  private?: boolean;
  claimType?: 'standalone' | 'collection' | 'list';

  constructor(data: iClaimActivityDoc<T>) {
    super(data);
    this.success = data.success;
    this.claimId = data.claimId;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.claimAttemptId = data.claimAttemptId;
    this.private = data.private;
    this.claimType = data.claimType;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ClaimActivityDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ClaimActivityDoc<U>;
  }
}

/**
 * @inheritDoc iPointsActivityDoc
 * @category Indexer
 */
export class PointsActivityDoc<T extends NumberType> extends ActivityDoc<T> implements iPointsActivityDoc<T> {
  bitbadgesAddress: BitBadgesAddress;
  oldPoints: T;
  newPoints: T;
  applicationId: string;
  pageId: string;

  constructor(data: iPointsActivityDoc<T>) {
    super(data);
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.oldPoints = data.oldPoints;
    this.newPoints = data.newPoints;
    this.applicationId = data.applicationId;
    this.pageId = data.pageId;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PointsActivityDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PointsActivityDoc<U>;
  }
}
