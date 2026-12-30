import type { BitBadgesAddress } from '@/api-indexer/docs-types/interfaces.js';
import type { ConvertOptions, CustomType } from '@/common/base.js';
import {
  BaseNumberTypeClass,
  CustomTypeClass,
  clonePlainForConvert,
  convertClassPropertiesAndMaintainNumberTypes,
  deepCopyPrimitives
} from '@/common/base.js';
import type { NumberType } from '@/common/string-numbers.js';
import type { SupportedChain } from '@/common/types.js';
import { AddressList } from '@/core/addressLists.js';
import {
  ApprovalInfoDetails,
  ChallengeDetails,
  ChallengeTrackerIdDetails,
  ClaimCachePolicy,
  CollectionApproval,
  SatisfyMethod,
  UserIncomingApproval,
  UserIncomingApprovalWithDetails,
  UserOutgoingApproval,
  UserOutgoingApprovalWithDetails,
  iApprovalInfoDetails,
  iChallengeDetails
} from '@/core/approvals.js';
import { BalanceArray } from '@/core/balances.js';
import { BatchTokenDetailsArray } from '@/core/batch-utils.js';
import { CosmosCoin } from '@/core/coin.js';
import { AliasPath, CollectionInvariants, CollectionMetadata, CosmosCoinWrapperPath, TokenMetadata, UpdateHistory } from '@/core/misc.js';
import { CollectionPermissions, UserPermissions, UserPermissionsWithDetails } from '@/core/permissions.js';
import { UintRange, UintRangeArray } from '@/core/uintRanges.js';
import { UserBalanceStore } from '@/core/userBalances.js';
import type { CollectionId, iAmountTrackerIdDetails } from '@/interfaces/types/core.js';
import type { iUserBalanceStore } from '@/interfaces/types/userBalances.js';
import type { Doc } from '../base.js';
import type { iMetadata } from '../metadata/metadata.js';
import { Metadata } from '../metadata/metadata.js';
import {
  ClaimReward,
  DynamicDataHandlerData,
  DynamicDataHandlerType,
  iApiKeyDoc,
  iApprovalItemDoc,
  iBaseStats,
  iCollectionIndexDoc,
  iCollectionStatsDoc,
  iCreatorCreditsDoc,
  iDynamicDataDoc,
  iEstimatedCost,
  iFloorPriceHistory,
  iInheritMetadataFrom,
  iLinkedTo,
  iListingViewsDoc,
  iPointsDoc,
  iTierWithOptionalWeight,
  iTokenFloorPriceDoc,
  iUtilityPageContent,
  iUtilityPageDoc,
  iUtilityPageLink,
  type ClaimIntegrationPluginType,
  type IntegrationPluginParams,
  type JsonBodyInputSchema,
  type JsonBodyInputWithValue,
  type NativeAddress,
  type OAuthScopeDetails,
  type PluginPresetType,
  type UNIXMilliTimestamp,
  type iAccessTokenDoc,
  type iAccountDoc,
  type iAddressListDoc,
  type iAirdropDoc,
  type iApprovalTrackerDoc,
  type iBalanceDoc,
  type iBalanceDocWithDetails,
  type iClaimBuilderDoc,
  type iCollectionDoc,
  type iComplianceDoc,
  type iCustomPage,
  type iDepositBalanceDoc,
  type iDeveloperAppDoc,
  type iDynamicStoreDoc,
  type iDynamicStoreDocWithDetails,
  type iDynamicStoreValueDoc,
  type iEmailVerificationStatus,
  type iFetchDoc,
  type iIPFSTotalsDoc,
  type iLatestBlockStatus,
  type iMerkleChallengeTrackerDoc,
  type iNotificationPreferences,
  type iPluginDoc,
  type iPluginVersionConfig,
  type iProfileDoc,
  type iQueueDoc,
  type iRefreshDoc,
  type iSIWBBRequestDoc,
  type iStatusDoc,
  type iTransactionEntry,
  type iUpdateHistory,
  type iUsedLeafStatus
} from './interfaces.js';

/**
 * @inheritDoc iBaseStats
 * @category Collections
 */
export class BaseStatsDoc<T extends NumberType> extends BaseNumberTypeClass<BaseStatsDoc<T>> implements iBaseStats<T> {
  _docId: string;
  _id?: string;
  /** The overall volume of the collection */
  overallVolume: CosmosCoin<T>[];
  /** The daily volume of the collection */
  dailyVolume: CosmosCoin<T>[];
  /** The weekly volume of the collection */
  weeklyVolume: CosmosCoin<T>[];
  /** The monthly volume of the collection */
  monthlyVolume: CosmosCoin<T>[];
  /** The yearly volume of the collection */
  yearlyVolume: CosmosCoin<T>[];
  /** Last set timestamp */
  lastUpdatedAt: UNIXMilliTimestamp<T>;

  constructor(data: iBaseStats<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.overallVolume = data.overallVolume.map((coin) => new CosmosCoin(coin));
    this.dailyVolume = data.dailyVolume.map((coin) => new CosmosCoin(coin));
    this.weeklyVolume = data.weeklyVolume.map((coin) => new CosmosCoin(coin));
    this.monthlyVolume = data.monthlyVolume.map((coin) => new CosmosCoin(coin));
    this.yearlyVolume = data.yearlyVolume.map((coin) => new CosmosCoin(coin));
    this.lastUpdatedAt = data.lastUpdatedAt;
  }

  getNumberFieldNames(): string[] {
    return ['lastUpdatedAt'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): BaseStatsDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as BaseStatsDoc<U>;
  }
}

/**
 * @inheritDoc iCollectionStatsDoc
 * @category Collections
 */
export class CollectionStatsDoc<T extends NumberType> extends BaseStatsDoc<T> implements iCollectionStatsDoc<T> {
  collectionId: CollectionId;
  floorPrices?: CosmosCoin<T>[];
  uniqueOwners: BalanceArray<T>;
  floorPriceHistory?: FloorPriceHistory<T>[];
  payoutRewards?: CosmosCoin<T>[];

  constructor(data: iCollectionStatsDoc<T>) {
    super(data);
    this.collectionId = data.collectionId;
    this.floorPrices = data.floorPrices?.map((floorPrice) => new CosmosCoin(floorPrice)) ?? [];
    this.uniqueOwners = BalanceArray.From(data.uniqueOwners);
    this.floorPriceHistory = data.floorPriceHistory
      ? data.floorPriceHistory.map((floorPriceHistory) => new FloorPriceHistory(floorPriceHistory))
      : undefined;
    this.payoutRewards = data.payoutRewards?.map((payoutReward) => new CosmosCoin(payoutReward)) ?? [];
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): CollectionStatsDoc<T> {
    if (this.constructor !== CollectionStatsDoc) return super.clone() as CollectionStatsDoc<T>;
    const cloneCoins = (arr: CosmosCoin<T>[]) => arr.map((c) => (c?.constructor === CosmosCoin ? c.clone() : new CosmosCoin(deepCopyPrimitives(c))));
    const out = Object.create(CollectionStatsDoc.prototype) as CollectionStatsDoc<T>;
    out._docId = this._docId;
    out._id = this._id;
    out.overallVolume = cloneCoins(this.overallVolume);
    out.dailyVolume = cloneCoins(this.dailyVolume);
    out.weeklyVolume = cloneCoins(this.weeklyVolume);
    out.monthlyVolume = cloneCoins(this.monthlyVolume);
    out.yearlyVolume = cloneCoins(this.yearlyVolume);
    out.lastUpdatedAt = this.lastUpdatedAt;
    out.collectionId = this.collectionId;
    out.floorPrices = this.floorPrices ? cloneCoins(this.floorPrices) : [];
    out.uniqueOwners = this.uniqueOwners?.constructor === BalanceArray ? this.uniqueOwners.clone() : BalanceArray.From(this.uniqueOwners);
    out.floorPriceHistory = this.floorPriceHistory
      ? this.floorPriceHistory.map((x) => (x?.constructor === FloorPriceHistory ? x.clone() : new FloorPriceHistory(deepCopyPrimitives(x))))
      : undefined;
    out.payoutRewards = this.payoutRewards ? cloneCoins(this.payoutRewards) : [];
    return out;
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): CollectionStatsDoc<U> {
    if (this.constructor !== CollectionStatsDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionStatsDoc<U>;
    }
    const convCoins = (arr: CosmosCoin<T>[]) => arr.map((c) => (c?.constructor === CosmosCoin ? c : new CosmosCoin(c)).convert(convertFunction));
    const out = Object.create(CollectionStatsDoc.prototype) as CollectionStatsDoc<U>;
    out._docId = this._docId;
    out._id = this._id;
    out.overallVolume = convCoins(this.overallVolume);
    out.dailyVolume = convCoins(this.dailyVolume);
    out.weeklyVolume = convCoins(this.weeklyVolume);
    out.monthlyVolume = convCoins(this.monthlyVolume);
    out.yearlyVolume = convCoins(this.yearlyVolume);
    out.lastUpdatedAt = this.lastUpdatedAt as unknown as UNIXMilliTimestamp<U>;
    out.collectionId = this.collectionId;
    out.floorPrices = this.floorPrices ? convCoins(this.floorPrices) : [];
    out.uniqueOwners =
      this.uniqueOwners?.constructor === BalanceArray
        ? this.uniqueOwners.convert(convertFunction)
        : BalanceArray.From(this.uniqueOwners).convert(convertFunction);
    out.floorPriceHistory = this.floorPriceHistory
      ? this.floorPriceHistory.map((x) => (x?.constructor === FloorPriceHistory ? x : new FloorPriceHistory(x)).convert(convertFunction))
      : undefined;
    out.payoutRewards = this.payoutRewards ? convCoins(this.payoutRewards) : [];
    return out;
  }
}

/**
 * @inheritDoc iCollectionIndexDoc
 * @category Collections
 */
export class CollectionIndexDoc<T extends NumberType> extends BaseNumberTypeClass<CollectionIndexDoc<T>> implements iCollectionIndexDoc<T> {
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  createdBy: string;
  standard: string;
  standards: string[];
  name: string;
  nameLower: string;
  image: string;
  status?: string;
  amountStr?: string;
  denom?: string;
  endTime?: number;
  payerAddress?: string;
  recipientAddress?: string;
  payerAddresses?: string[];
  recipientAddresses?: string[];
  progress?: string;
  lifecycle?: string;
  extras?: unknown;
  createdBlock: T;
  createdTimestamp: T;
  lastSyncedBlock: T;

  constructor(data: iCollectionIndexDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.createdBy = data.createdBy;
    this.standard = data.standard;
    this.standards = data.standards;
    this.name = data.name;
    this.nameLower = data.nameLower;
    this.image = data.image;
    this.status = data.status;
    this.amountStr = data.amountStr;
    this.denom = data.denom;
    this.endTime = data.endTime;
    this.payerAddress = data.payerAddress;
    this.recipientAddress = data.recipientAddress;
    this.payerAddresses = data.payerAddresses;
    this.recipientAddresses = data.recipientAddresses;
    this.progress = data.progress;
    this.lifecycle = data.lifecycle;
    this.extras = data.extras;
    this.createdBlock = data.createdBlock;
    this.createdTimestamp = data.createdTimestamp;
    this.lastSyncedBlock = data.lastSyncedBlock;
  }

  // endTime stays a plain JS number (Mongo query-time expiry key) — only the
  // chain-block fields ride the NumberType<T> generic.
  getNumberFieldNames(): string[] {
    return ['createdBlock', 'createdTimestamp', 'lastSyncedBlock'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): CollectionIndexDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionIndexDoc<U>;
  }
}

/**
 * @inheritDoc iFloorPriceHistory
 * @category Collections
 */
export class FloorPriceHistory<T extends NumberType> extends BaseNumberTypeClass<FloorPriceHistory<T>> implements iFloorPriceHistory<T> {
  updatedAt: UNIXMilliTimestamp<T>;
  floorPrice?: CosmosCoin<T>;

  constructor(data: iFloorPriceHistory<T>) {
    super();
    this.updatedAt = data.updatedAt;
    this.floorPrice = data.floorPrice ? new CosmosCoin(data.floorPrice) : undefined;
  }

  getNumberFieldNames(): string[] {
    return ['updatedAt'];
  }

  clone(): FloorPriceHistory<T> {
    if (this.constructor !== FloorPriceHistory) return super.clone();
    const out = Object.create(FloorPriceHistory.prototype) as FloorPriceHistory<T>;
    out.updatedAt = this.updatedAt;
    out.floorPrice = this.floorPrice
      ? this.floorPrice.constructor === CosmosCoin
        ? this.floorPrice.clone()
        : new CosmosCoin(deepCopyPrimitives(this.floorPrice))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): FloorPriceHistory<U> {
    if (this.constructor !== FloorPriceHistory || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as FloorPriceHistory<U>;
    }
    const out = Object.create(FloorPriceHistory.prototype) as FloorPriceHistory<U>;
    const u = this.updatedAt;
    const t = typeof u;
    out.updatedAt = (t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(u) : undefined) as UNIXMilliTimestamp<U>;
    out.floorPrice = this.floorPrice
      ? (this.floorPrice.constructor === CosmosCoin ? this.floorPrice : new CosmosCoin(this.floorPrice)).convert(convertFunction)
      : undefined;
    return out;
  }
}

/**
 * @inheritDoc iApprovalItemDoc
 * @category Approvals
 */
export class TokenFloorPriceDoc<T extends NumberType> extends BaseNumberTypeClass<TokenFloorPriceDoc<T>> implements iTokenFloorPriceDoc<T> {
  collectionId: CollectionId;
  tokenId: T;
  _docId: string;
  _id?: string | undefined;
  floorPrices?: CosmosCoin<T>[];
  floorPriceHistory?: iFloorPriceHistory<T>[] | undefined;

  constructor(data: iTokenFloorPriceDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.tokenId = data.tokenId;
    this.floorPrices = data.floorPrices?.map((floorPrice) => new CosmosCoin(floorPrice)) ?? [];
    this.floorPriceHistory = data.floorPriceHistory
      ? data.floorPriceHistory.map((floorPriceHistory) => new FloorPriceHistory(floorPriceHistory))
      : undefined;
  }

  getNumberFieldNames(): string[] {
    return ['tokenId'];
  }

  clone(): TokenFloorPriceDoc<T> {
    if (this.constructor !== TokenFloorPriceDoc) return super.clone();
    const out = Object.create(TokenFloorPriceDoc.prototype) as TokenFloorPriceDoc<T>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.tokenId = this.tokenId;
    out.floorPrices = this.floorPrices
      ? this.floorPrices.map((x) => (x?.constructor === CosmosCoin ? x.clone() : new CosmosCoin(deepCopyPrimitives(x))))
      : [];
    out.floorPriceHistory = this.floorPriceHistory
      ? this.floorPriceHistory.map((x) =>
          x?.constructor === FloorPriceHistory ? (x as FloorPriceHistory<T>).clone() : new FloorPriceHistory(deepCopyPrimitives(x))
        )
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): TokenFloorPriceDoc<U> {
    if (this.constructor !== TokenFloorPriceDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TokenFloorPriceDoc<U>;
    }
    const out = Object.create(TokenFloorPriceDoc.prototype) as TokenFloorPriceDoc<U>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    const tid = this.tokenId;
    const t = typeof tid;
    out.tokenId = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(tid) : (undefined as unknown as U);
    out.floorPrices = this.floorPrices
      ? this.floorPrices.map((x) => (x?.constructor === CosmosCoin ? x : new CosmosCoin(x)).convert(convertFunction))
      : [];
    out.floorPriceHistory = this.floorPriceHistory
      ? this.floorPriceHistory.map((x) =>
          (x?.constructor === FloorPriceHistory ? (x as FloorPriceHistory<T>) : new FloorPriceHistory(x)).convert(convertFunction)
        )
      : undefined;
    return out;
  }
}

/**
 * @inheritDoc iApprovalItemDoc
 * @category Approvals
 */
export class ApprovalItemDoc<T extends NumberType> extends BaseNumberTypeClass<ApprovalItemDoc<T>> implements iApprovalItemDoc<T> {
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  approvalId: string;
  approvalLevel: 'incoming' | 'outgoing';
  approverAddress: BitBadgesAddress;
  approvalType: string;
  price?: T;
  tokenId?: T;
  used?: boolean;
  sufficientBalances?: boolean;
  deletedAt?: UNIXMilliTimestamp<T>;
  approval: CollectionApproval<T>;
  isActive?: boolean | undefined;
  nextCheckTime?: UNIXMilliTimestamp<T>;
  numTransfersLeft?: T;
  denom?: string;
  intentPayDenom?: string;
  intentReceiveDenom?: string;
  intentPayAmount?: T;
  intentReceiveAmount?: T;

  constructor(data: iApprovalItemDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.approvalId = data.approvalId;
    this.approvalLevel = data.approvalLevel;
    this.approverAddress = data.approverAddress;
    this.approvalType = data.approvalType;
    this.price = data.price;
    this.tokenId = data.tokenId;
    this.deletedAt = data.deletedAt;
    this.approval = new CollectionApproval<T>(data.approval);
    this.used = data.used;
    this.isActive = data.isActive;
    this.sufficientBalances = data.sufficientBalances;
    this.nextCheckTime = data.nextCheckTime;
    this.numTransfersLeft = data.numTransfersLeft;
    this.denom = data.denom;
    this.intentPayDenom = data.intentPayDenom;
    this.intentReceiveDenom = data.intentReceiveDenom;
    this.intentPayAmount = data.intentPayAmount;
    this.intentReceiveAmount = data.intentReceiveAmount;
  }

  getNumberFieldNames(): string[] {
    return ['price', 'tokenId', 'deletedAt', 'numTransfersLeft', 'intentPayAmount', 'intentReceiveAmount'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): ApprovalItemDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalItemDoc<U>;
  }
}

/**
 * @inheritDoc iCollectionDoc
 * @category Collections
 */
export class CollectionDoc<T extends NumberType>
  extends BaseNumberTypeClass<CollectionDoc<T>>
  implements iCollectionDoc<T>, CustomType<CollectionDoc<T>>
{
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  collectionMetadata: CollectionMetadata;
  tokenMetadata: TokenMetadata<T>[];
  customData: string;
  manager: BitBadgesAddress;
  collectionPermissions: CollectionPermissions<T>;
  collectionApprovals: CollectionApproval<T>[];
  standards: string[];
  verifiedStandards: string[];
  isArchived: boolean;
  defaultBalances: UserBalanceStore<T>;
  createdBy: BitBadgesAddress;
  createdBlock: T;
  createdTimestamp: UNIXMilliTimestamp<T>;
  updateHistory: UpdateHistory<T>[];
  validTokenIds: UintRangeArray<T>;
  mintEscrowAddress: string;
  cosmosCoinWrapperPaths: CosmosCoinWrapperPath<T>[];
  aliasPaths: AliasPath<T>[];
  invariants: CollectionInvariants<T>;

  constructor(data: iCollectionDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.collectionMetadata = new CollectionMetadata(data.collectionMetadata);
    this.tokenMetadata = data.tokenMetadata.map((tokenMetadata) => new TokenMetadata(tokenMetadata));
    this.customData = data.customData;
    this.manager = data.manager;
    this.collectionPermissions = new CollectionPermissions(data.collectionPermissions);
    this.collectionApprovals = data.collectionApprovals.map((collectionApproval) => new CollectionApproval(collectionApproval));
    this.standards = data.standards;
    this.verifiedStandards = Array.isArray(data.verifiedStandards) ? [...data.verifiedStandards] : [];
    this.isArchived = data.isArchived;
    this.defaultBalances = new UserBalanceStore(data.defaultBalances);
    this.createdBy = data.createdBy;
    this.createdBlock = data.createdBlock;
    this.createdTimestamp = data.createdTimestamp;
    this.updateHistory = data.updateHistory.map((updateHistory) => new UpdateHistory(updateHistory));

    this.mintEscrowAddress = data.mintEscrowAddress;
    this.validTokenIds = UintRangeArray.From(data.validTokenIds);
    this.cosmosCoinWrapperPaths = data.cosmosCoinWrapperPaths.map((cosmosCoinWrapperPaths) => new CosmosCoinWrapperPath(cosmosCoinWrapperPaths));
    this.aliasPaths = data.aliasPaths.map((aliasPath) => new AliasPath(aliasPath));
    this.invariants = new CollectionInvariants(data.invariants);
  }

  /**
   * Creates a blank balance object with the genesis default approvals and balances.
   */
  getDefaultUserBalance() {
    return this.defaultBalances.clone();
  }

  getNumberFieldNames(): string[] {
    return ['createdBlock', 'createdTimestamp'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): CollectionDoc<U> {
    if (this.constructor !== CollectionDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionDoc<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    const out = Object.create(CollectionDoc.prototype) as CollectionDoc<U>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.collectionMetadata =
      this.collectionMetadata?.constructor === CollectionMetadata
        ? this.collectionMetadata.clone()
        : new CollectionMetadata(deepCopyPrimitives(this.collectionMetadata));
    out.tokenMetadata = this.tokenMetadata.map((x) => (x?.constructor === TokenMetadata ? x : new TokenMetadata(x)).convert(convertFunction));
    out.customData = this.customData;
    out.manager = this.manager;
    out.collectionPermissions = (
      this.collectionPermissions?.constructor === CollectionPermissions
        ? this.collectionPermissions
        : new CollectionPermissions(this.collectionPermissions)
    ).convert(convertFunction);
    out.collectionApprovals = this.collectionApprovals.map((x) =>
      (x?.constructor === CollectionApproval ? x : new CollectionApproval(x)).convert(convertFunction)
    );
    out.standards = Array.isArray(this.standards) ? this.standards.slice() : deepCopyPrimitives(this.standards);
    out.verifiedStandards = Array.isArray(this.verifiedStandards) ? this.verifiedStandards.slice() : [];
    out.isArchived = this.isArchived;
    out.defaultBalances = (
      this.defaultBalances?.constructor === UserBalanceStore ? this.defaultBalances : new UserBalanceStore(this.defaultBalances)
    ).convert(convertFunction);
    out.createdBy = this.createdBy;
    out.createdBlock = convNum(this.createdBlock);
    out.createdTimestamp = convNum(this.createdTimestamp) as UNIXMilliTimestamp<U>;
    out.updateHistory = this.updateHistory.map((x) => (x?.constructor === UpdateHistory ? x : new UpdateHistory(x)).convert(convertFunction));
    out.mintEscrowAddress = this.mintEscrowAddress;
    out.validTokenIds =
      this.validTokenIds?.constructor === UintRangeArray
        ? this.validTokenIds.convert(convertFunction)
        : UintRangeArray.From(this.validTokenIds).convert(convertFunction);
    out.cosmosCoinWrapperPaths = this.cosmosCoinWrapperPaths.map((x) =>
      (x?.constructor === CosmosCoinWrapperPath ? x : new CosmosCoinWrapperPath(x)).convert(convertFunction)
    );
    out.aliasPaths = this.aliasPaths.map((x) => (x?.constructor === AliasPath ? x : new AliasPath(x)).convert(convertFunction));
    out.invariants = (
      this.invariants?.constructor === CollectionInvariants ? this.invariants : new CollectionInvariants(this.invariants)
    ).convert(convertFunction);
    return out;
  }

  clone(): CollectionDoc<T> {
    if (this.constructor !== CollectionDoc) {
      return super.clone() as CollectionDoc<T>;
    }
    const out = Object.create(CollectionDoc.prototype) as CollectionDoc<T>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.collectionMetadata =
      this.collectionMetadata?.constructor === CollectionMetadata
        ? this.collectionMetadata.clone()
        : new CollectionMetadata(deepCopyPrimitives(this.collectionMetadata));
    out.tokenMetadata = this.tokenMetadata.map((x) => (x?.constructor === TokenMetadata ? x.clone() : new TokenMetadata(deepCopyPrimitives(x))));
    out.customData = this.customData;
    out.manager = this.manager;
    out.collectionPermissions =
      this.collectionPermissions?.constructor === CollectionPermissions
        ? this.collectionPermissions.clone()
        : new CollectionPermissions(deepCopyPrimitives(this.collectionPermissions));
    out.collectionApprovals = this.collectionApprovals.map((x) =>
      x?.constructor === CollectionApproval ? x.clone() : new CollectionApproval(deepCopyPrimitives(x))
    );
    out.standards = Array.isArray(this.standards) ? this.standards.slice() : deepCopyPrimitives(this.standards);
    out.verifiedStandards = Array.isArray(this.verifiedStandards) ? this.verifiedStandards.slice() : [];
    out.isArchived = this.isArchived;
    out.defaultBalances =
      this.defaultBalances?.constructor === UserBalanceStore
        ? this.defaultBalances.clone()
        : new UserBalanceStore(deepCopyPrimitives(this.defaultBalances));
    out.createdBy = this.createdBy;
    out.createdBlock = this.createdBlock;
    out.createdTimestamp = this.createdTimestamp;
    out.updateHistory = this.updateHistory.map((x) => (x?.constructor === UpdateHistory ? x.clone() : new UpdateHistory(deepCopyPrimitives(x))));
    out.mintEscrowAddress = this.mintEscrowAddress;
    out.validTokenIds = this.validTokenIds?.constructor === UintRangeArray ? this.validTokenIds.clone() : UintRangeArray.From(this.validTokenIds);
    out.cosmosCoinWrapperPaths = this.cosmosCoinWrapperPaths.map((x) =>
      x?.constructor === CosmosCoinWrapperPath ? x.clone() : new CosmosCoinWrapperPath(deepCopyPrimitives(x))
    );
    out.aliasPaths = this.aliasPaths.map((x) => (x?.constructor === AliasPath ? x.clone() : new AliasPath(deepCopyPrimitives(x))));
    out.invariants =
      this.invariants?.constructor === CollectionInvariants
        ? this.invariants.clone()
        : new CollectionInvariants(deepCopyPrimitives(this.invariants));
    return out;
  }
}

/**
 * @inheritDoc iAccountDoc
 * @category Accounts
 */
export class AccountDoc<T extends NumberType> extends BaseNumberTypeClass<AccountDoc<T>> implements iAccountDoc<T> {
  _docId: string;
  _id?: string;
  publicKey: string;
  accountNumber: T;
  pubKeyType: string;
  bitbadgesAddress: BitBadgesAddress;
  ethAddress: string;
  sequence?: T;
  balances?: CosmosCoin<T>[];

  constructor(data: iAccountDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.publicKey = data.publicKey;
    this.accountNumber = data.accountNumber;
    this.pubKeyType = data.pubKeyType;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.ethAddress = data.ethAddress;
    this.sequence = data.sequence;
    this.balances = data.balances?.map((balance) => new CosmosCoin(balance)) ?? [];
  }

  getNumberFieldNames(): string[] {
    return ['accountNumber', 'sequence'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AccountDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AccountDoc<U>;
  }
}

/**
 * @inheritDoc iNotificationPreferences
 * @category Accounts
 */
export class NotificationPreferences<T extends NumberType>
  extends BaseNumberTypeClass<NotificationPreferences<T>>
  implements iNotificationPreferences<T>
{
  email?: string;
  discord?: { id: string; username: string; discriminator: string | undefined; token: string } | undefined;
  emailVerification?: EmailVerificationStatus<T>;
  preferences?: {
    transferActivity?: boolean;
    claimActivity?: boolean;
    ignoreIfInitiator?: boolean;
    signInAlertsEnabled?: boolean;
  };

  constructor(data: iNotificationPreferences<T>) {
    super();
    this.email = data.email;
    this.emailVerification = data.emailVerification ? new EmailVerificationStatus(data.emailVerification) : undefined;
    this.preferences = data.preferences;
    this.discord = data.discord;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): NotificationPreferences<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as NotificationPreferences<U>;
  }
}

/**
 * @inheritDoc iEmailVerificationStatus
 * @category Accounts
 */
export class EmailVerificationStatus<T extends NumberType>
  extends BaseNumberTypeClass<EmailVerificationStatus<T>>
  implements iEmailVerificationStatus<T>
{
  verified?: boolean;
  verifiedAt?: UNIXMilliTimestamp<T> | undefined;
  token?: string;
  expiry?: UNIXMilliTimestamp<T>;
  antiPhishingCode?: string;

  constructor(data: iEmailVerificationStatus<T>) {
    super();
    this.verified = data.verified;
    this.token = data.token;
    this.expiry = data.expiry;
    this.antiPhishingCode = data.antiPhishingCode;
    this.verifiedAt = data.verifiedAt;
  }

  getNumberFieldNames(): string[] {
    return ['expiry', 'verifiedAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): EmailVerificationStatus<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as EmailVerificationStatus<U>;
  }
}

/**
 * @inheritDoc iCustomPage
 * @category Accounts
 */
export class CustomPage<T extends NumberType> extends BaseNumberTypeClass<CustomPage<T>> implements iCustomPage<T> {
  title: string;
  description: string;
  items: BatchTokenDetailsArray<T>;

  constructor(data: iCustomPage<T>) {
    super();
    this.title = data.title;
    this.description = data.description;
    this.items = BatchTokenDetailsArray.From(data.items);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CustomPage<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CustomPage<U>;
  }
}

/**
 * @inheritDoc iProfileDoc
 * @category Accounts
 */
export class ProfileDoc<T extends NumberType> extends BaseNumberTypeClass<ProfileDoc<T>> implements iProfileDoc<T> {
  _docId: string;
  _id?: string;
  fetchedProfile?: 'full' | 'partial';
  seenActivity?: UNIXMilliTimestamp<T>;
  createdAt?: UNIXMilliTimestamp<T>;
  discord?: string;
  twitter?: string;
  github?: string;
  telegram?: string;
  readme?: string;
  hiddenTokens?: BatchTokenDetailsArray<T>;
  profilePicUrl?: string;
  username?: string;
  latestSignedInChain?: SupportedChain;
  notifications?: NotificationPreferences<T>;
  bannerImage?: string;

  constructor(data: iProfileDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.fetchedProfile = data.fetchedProfile;
    this.seenActivity = data.seenActivity;
    this.createdAt = data.createdAt;
    this.discord = data.discord;
    this.twitter = data.twitter;
    this.github = data.github;
    this.telegram = data.telegram;
    this.readme = data.readme;
    this.hiddenTokens = data.hiddenTokens ? BatchTokenDetailsArray.From(data.hiddenTokens) : undefined;
    this.profilePicUrl = data.profilePicUrl;
    this.username = data.username;
    this.latestSignedInChain = data.latestSignedInChain;
    this.notifications = data.notifications ? new NotificationPreferences(data.notifications) : undefined;
    this.bannerImage = data.bannerImage;
  }

  getNumberFieldNames(): string[] {
    return ['seenActivity', 'createdAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ProfileDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ProfileDoc<U>;
  }
}

/**
 * @inheritDoc iQueueDoc
 * @category Indexer
 */
export class QueueDoc<T extends NumberType> extends BaseNumberTypeClass<QueueDoc<T>> implements iQueueDoc<T> {
  queueGeneration?: string;
  queueClaimId?: string;
  queueLeaseUntil?: UNIXMilliTimestamp<T>;
  _docId: string;
  _id?: string;
  uri: string;
  collectionId: CollectionId;
  loadBalanceId: T;
  pending?: boolean;
  refreshRequestTime: UNIXMilliTimestamp<T>;
  numRetries: T;
  lastFetchedAt?: UNIXMilliTimestamp<T>;
  error?: string;
  deletedAt?: UNIXMilliTimestamp<T>;
  nextFetchTime?: UNIXMilliTimestamp<T>;
  emailMessage?: string;
  recipientAddress?: string;
  activityDocId?: string;
  notificationType?: string;
  claimInfo?:
    | {
        session: any;
        body: any;
        claimId: string;
        bitbadgesAddress: string;
        ip: string | undefined;
        [key: string]: any;
      }
    | undefined;
  faucetInfo?: { txHash: string; recipient: string; amount: NumberType; denom: string } | undefined;
  actionConfig?: any;
  initiatedBy?: string | undefined;

  constructor(data: iQueueDoc<T>) {
    super();
    this.queueGeneration = data.queueGeneration;
    this.queueClaimId = data.queueClaimId;
    this.queueLeaseUntil = data.queueLeaseUntil;
    this._docId = data._docId;
    this._id = data._id;
    this.uri = data.uri;
    this.collectionId = data.collectionId;
    this.loadBalanceId = data.loadBalanceId;
    this.pending = data.pending;
    this.refreshRequestTime = data.refreshRequestTime;
    this.numRetries = data.numRetries;
    this.lastFetchedAt = data.lastFetchedAt;
    this.error = data.error;
    this.deletedAt = data.deletedAt;
    this.nextFetchTime = data.nextFetchTime;
    this.emailMessage = data.emailMessage;
    this.recipientAddress = data.recipientAddress;
    this.activityDocId = data.activityDocId;
    this.notificationType = data.notificationType;
    this.claimInfo = data.claimInfo;
    this.faucetInfo = data.faucetInfo;
    this.actionConfig = data.actionConfig;
    this.initiatedBy = data.initiatedBy;
  }

  getNumberFieldNames(): string[] {
    return ['loadBalanceId', 'refreshRequestTime', 'numRetries', 'lastFetchedAt', 'deletedAt', 'nextFetchTime', 'queueLeaseUntil'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): QueueDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as QueueDoc<U>;
  }
}

/**
 * @inheritDoc iLatestBlockStatus
 * @category Indexer
 */
export class LatestBlockStatus<T extends NumberType> extends BaseNumberTypeClass<LatestBlockStatus<T>> implements iLatestBlockStatus<T> {
  height: T;
  txIndex: T;
  timestamp: UNIXMilliTimestamp<T>;

  constructor(data: iLatestBlockStatus<T>) {
    super();
    this.height = data.height;
    this.txIndex = data.txIndex;
    this.timestamp = data.timestamp;
  }

  getNumberFieldNames(): string[] {
    return ['height', 'txIndex', 'timestamp'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): LatestBlockStatus<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as LatestBlockStatus<U>;
  }
}

/**
 * @inheritDoc iStatusDoc
 * @category Indexer
 *
 * @example
 * ```typescript
 * // Create a new StatusDoc with transaction tracking
 * const statusDoc = new StatusDoc({
 *   _docId: 'status',
 *   block: { height: 1000, txIndex: 5, timestamp: Date.now() },
 *   nextCollectionId: 123,
 *   gasPrice: 0.001,
 *   lastXGasAmounts: [0.001, 0.002, 0.0015],
 *   lastXGasLimits: [100000, 150000, 120000],
 *   lastXTxs: []
 * });
 *
 * // Add transactions with timestamps
 * statusDoc.addTransaction(0.001, 100000); // Uses current timestamp
 * statusDoc.addTransaction(0.002, 150000, Date.now() - 60000); // 1 minute ago
 *
 * // Get transactions in the last 5 minutes
 * const recentTxs = statusDoc.getTransactionsInWindow(5 * 60 * 1000);
 *
 * // Calculate average gas price in the last hour
 * const avgGasPrice = statusDoc.getAverageGasPriceInWindow(60 * 60 * 1000);
 *
 * // Get transaction statistics
 * const stats = statusDoc.getTransactionStats(24 * 60 * 60 * 1000); // Last 24 hours
 * console.log(`Total transactions: ${stats.count}`);
 * console.log(`Average amount: ${stats.averageAmount}`);
 *
 * // Clean up old transactions (older than 1 day)
 * const removed = statusDoc.cleanupOldTransactions(24 * 60 * 60 * 1000);
 * console.log(`Removed ${removed} old transactions`);
 * ```
 */
export class StatusDoc<T extends NumberType> extends BaseNumberTypeClass<StatusDoc<T>> implements iStatusDoc<T> {
  _docId: string;
  _id?: string;
  block: LatestBlockStatus<T>;
  nextCollectionId: T;
  gasPrice: number;
  lastXTxs?: TransactionEntry<T>[];

  constructor(data: iStatusDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.block = new LatestBlockStatus(data.block);
    this.nextCollectionId = data.nextCollectionId;
    this.gasPrice = data.gasPrice;
    this.lastXTxs = data.lastXTxs?.map((tx) => new TransactionEntry(tx));
  }

  getNumberFieldNames(): string[] {
    return ['nextCollectionId'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): StatusDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as StatusDoc<U>;
  }

  /**
   * Add a new transaction entry to the lastXTxs array
   * @param amount - The transaction amount
   * @param limit - The gas limit
   * @param timestamp - The timestamp (optional, defaults to current time)
   * @param maxEntries - Maximum number of entries to keep (optional, defaults to 100)
   */
  addTransaction(amount: T, limit: T, timestamp?: number, maxEntries: number = 100): void {
    const now = timestamp ?? Date.now();
    const entry = new TransactionEntry({
      amount,
      limit,
      timestamp: now as UNIXMilliTimestamp<T>
    });

    if (!this.lastXTxs) {
      this.lastXTxs = [];
    }

    this.lastXTxs.push(entry);

    // Keep only the last maxEntries
    if (this.lastXTxs.length > maxEntries) {
      this.lastXTxs = this.lastXTxs.slice(-maxEntries);
    }
  }

  /**
   * Get transactions within a time window
   * @param windowMs - Time window in milliseconds
   * @param currentTime - Current timestamp (optional, defaults to Date.now())
   * @returns Array of transactions within the time window
   */
  getTransactionsInWindow(windowMs: number, currentTime?: number, defaultMinimumTxs?: number): TransactionEntry<T>[] {
    if (!this.lastXTxs) {
      return [];
    }

    const now = currentTime ?? Date.now();
    const cutoffTime = now - windowMs;

    const txsInWindow = this.lastXTxs.filter((tx) => Number(tx.timestamp) >= cutoffTime);

    if (!defaultMinimumTxs) {
      return txsInWindow;
    }

    if (txsInWindow.length >= defaultMinimumTxs) {
      return txsInWindow;
    }

    // Default to latest defaultMinimumTxs
    const txsToReturn = Math.min(defaultMinimumTxs, txsInWindow.length);
    return txsInWindow.slice(-txsToReturn);
  }

  /**
   * Calculate average gas price from transactions in a time window
   * @param windowMs - Time window in milliseconds
   * @param currentTime - Current timestamp (optional, defaults to Date.now())
   * @returns Average gas price or 0 if no transactions
   */
  getAverageGasPriceInWindow(windowMs: number, currentTime?: number): number {
    const transactions = this.getTransactionsInWindow(windowMs, currentTime, 10);

    if (transactions.length === 0) {
      return 0;
    }

    const totalAmount = transactions.reduce((sum, tx) => sum + Number(tx.amount), 0);
    const totalLimit = transactions.reduce((sum, tx) => sum + Number(tx.limit), 0);

    // Gas price = total amount / total gas limit
    return totalLimit > 0 ? totalAmount / totalLimit : 0;
  }

  /**
   * Clean up old transactions beyond a certain age
   * @param maxAgeMs - Maximum age in milliseconds
   * @param currentTime - Current timestamp (optional, defaults to Date.now())
   * @returns Number of transactions removed
   */
  cleanupOldTransactions(maxAgeMs: number, currentTime?: number): number {
    if (!this.lastXTxs) {
      return 0;
    }

    const now = currentTime ?? Date.now();
    const cutoffTime = now - maxAgeMs;
    const initialLength = this.lastXTxs.length;

    this.lastXTxs = this.lastXTxs.filter((tx) => Number(tx.timestamp) >= cutoffTime);

    return initialLength - this.lastXTxs.length;
  }

  /**
   * Get the most recent transaction
   * @returns The most recent transaction entry or null if none exist
   */
  getLatestTransaction(): TransactionEntry<T> | null {
    if (!this.lastXTxs || this.lastXTxs.length === 0) {
      return null;
    }

    return this.lastXTxs[this.lastXTxs.length - 1];
  }

  /**
   * Get transaction statistics in a time window
   * @param windowMs - Time window in milliseconds
   * @param currentTime - Current timestamp (optional, defaults to Date.now())
   * @returns Object with transaction statistics
   */
  getTransactionStats(
    windowMs: number,
    currentTime?: number
  ): {
    count: number;
    totalAmount: number;
    totalLimit: number;
    averageAmount: number;
    averageLimit: number;
    minAmount: number;
    maxAmount: number;
  } {
    const transactions = this.getTransactionsInWindow(windowMs, currentTime);

    if (transactions.length === 0) {
      return {
        count: 0,
        totalAmount: 0,
        totalLimit: 0,
        averageAmount: 0,
        averageLimit: 0,
        minAmount: 0,
        maxAmount: 0
      };
    }

    const amounts = transactions.map((tx) => Number(tx.amount));
    const limits = transactions.map((tx) => Number(tx.limit));

    const totalAmount = amounts.reduce((sum, amount) => sum + amount, 0);
    const totalLimit = limits.reduce((sum, limit) => sum + limit, 0);

    return {
      count: transactions.length,
      totalAmount,
      totalLimit,
      averageAmount: totalAmount / transactions.length,
      averageLimit: totalLimit / transactions.length,
      minAmount: Math.min(...amounts),
      maxAmount: Math.max(...amounts)
    };
  }
}

/**
 * @inheritDoc iAddressListDoc
 * @category Address Lists
 */
export class AddressListDoc<T extends NumberType> extends AddressList implements iAddressListDoc<T>, CustomType<AddressListDoc<T>> {
  _docId: string;
  _id?: string;
  createdBy: BitBadgesAddress;
  managedBy: BitBadgesAddress;
  updateHistory: iUpdateHistory<T>[];
  createdBlock: T;
  lastUpdated: UNIXMilliTimestamp<T>;
  nsfw?: { reason: string };
  reported?: { reason: string };
  listId: string;
  addresses: string[];
  whitelist: boolean;
  uri: string;
  customData: string;

  constructor(data: iAddressListDoc<T>) {
    super(data);
    this._docId = data._docId;
    this._id = data._id;
    this.createdBy = data.createdBy;
    this.managedBy = data.managedBy;
    this.updateHistory = data.updateHistory;
    this.createdBlock = data.createdBlock;
    this.lastUpdated = data.lastUpdated;
    this.nsfw = data.nsfw;
    this.reported = data.reported;
    this.listId = data.listId;
    this.addresses = data.addresses;
    this.whitelist = data.whitelist;
    this.uri = data.uri;
    this.customData = data.customData;
  }

  getNumberFieldNames(): string[] {
    return ['createdBlock', 'lastUpdated'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AddressListDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AddressListDoc<U>;
  }

  clone(): AddressListDoc<T> {
    return super.clone() as AddressListDoc<T>;
  }
}

/**
 * @inheritDoc iBalanceDoc
 * @category Balances
 */
export class BalanceDoc<T extends NumberType> extends BaseNumberTypeClass<BalanceDoc<T>> implements iBalanceDoc<T> {
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  bitbadgesAddress: BitBadgesAddress;
  updateHistory: UpdateHistory<T>[];
  balances: BalanceArray<T>;
  incomingApprovals: UserIncomingApproval<T>[];
  outgoingApprovals: UserOutgoingApproval<T>[];
  userPermissions: UserPermissions<T>;
  autoApproveSelfInitiatedIncomingTransfers: boolean;
  autoApproveSelfInitiatedOutgoingTransfers: boolean;
  autoApproveAllIncomingTransfers: boolean;
  tags?: string[];

  constructor(data: iBalanceDoc<T> & Doc & iUserBalanceStore<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.updateHistory = data.updateHistory.map((updateHistory) => new UpdateHistory(updateHistory));
    this.balances = BalanceArray.From(data.balances);
    this.incomingApprovals = data.incomingApprovals.map((incomingApproval) => new UserIncomingApproval(incomingApproval));
    this.outgoingApprovals = data.outgoingApprovals.map((outgoingApproval) => new UserOutgoingApproval(outgoingApproval));
    this.userPermissions = new UserPermissions(data.userPermissions);
    this.autoApproveSelfInitiatedIncomingTransfers = data.autoApproveSelfInitiatedIncomingTransfers;
    this.autoApproveSelfInitiatedOutgoingTransfers = data.autoApproveSelfInitiatedOutgoingTransfers;
    this.autoApproveAllIncomingTransfers = data.autoApproveAllIncomingTransfers;
    this.tags = data.tags;
  }

  getNumberFieldNames(): string[] {
    return ['fetchedAt', 'fetchedAtBlock'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): BalanceDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as BalanceDoc<U>;
  }
}

/**
 * @inheritDoc iBalanceDocWithDetails
 * @category Balances
 */
export class BalanceDocWithDetails<T extends NumberType> extends BaseNumberTypeClass<BalanceDocWithDetails<T>> implements iBalanceDocWithDetails<T> {
  outgoingApprovals: UserOutgoingApprovalWithDetails<T>[];
  incomingApprovals: UserIncomingApprovalWithDetails<T>[];
  userPermissions: UserPermissionsWithDetails<T>;
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  bitbadgesAddress: BitBadgesAddress;
  updateHistory: UpdateHistory<T>[];
  balances: BalanceArray<T>;
  autoApproveSelfInitiatedIncomingTransfers: boolean;
  autoApproveSelfInitiatedOutgoingTransfers: boolean;
  autoApproveAllIncomingTransfers: boolean;
  tags?: string[];

  constructor(data: iBalanceDocWithDetails<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.outgoingApprovals = data.outgoingApprovals.map((outgoingApproval) => new UserOutgoingApprovalWithDetails(outgoingApproval));
    this.incomingApprovals = data.incomingApprovals.map((incomingApproval) => new UserIncomingApprovalWithDetails(incomingApproval));
    this.userPermissions = new UserPermissionsWithDetails(data.userPermissions);
    this.collectionId = data.collectionId;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.updateHistory = data.updateHistory.map((updateHistory) => new UpdateHistory(updateHistory));
    this.balances = BalanceArray.From(data.balances);
    this.autoApproveSelfInitiatedIncomingTransfers = data.autoApproveSelfInitiatedIncomingTransfers;
    this.autoApproveSelfInitiatedOutgoingTransfers = data.autoApproveSelfInitiatedOutgoingTransfers;
    this.autoApproveAllIncomingTransfers = data.autoApproveAllIncomingTransfers;
    this.tags = data.tags;
  }

  getNumberFieldNames(): string[] {
    return ['fetchedAt', 'fetchedAtBlock'];
  }

  clone(): BalanceDocWithDetails<T> {
    if (this.constructor !== BalanceDocWithDetails) return super.clone();
    const out = Object.create(BalanceDocWithDetails.prototype) as BalanceDocWithDetails<T>;
    out._docId = this._docId;
    out._id = this._id;
    out.outgoingApprovals = this.outgoingApprovals.map((x) =>
      x?.constructor === UserOutgoingApprovalWithDetails ? x.clone() : new UserOutgoingApprovalWithDetails(deepCopyPrimitives(x))
    );
    out.incomingApprovals = this.incomingApprovals.map((x) =>
      x?.constructor === UserIncomingApprovalWithDetails ? x.clone() : new UserIncomingApprovalWithDetails(deepCopyPrimitives(x))
    );
    out.userPermissions =
      this.userPermissions?.constructor === UserPermissionsWithDetails
        ? this.userPermissions.clone()
        : new UserPermissionsWithDetails(deepCopyPrimitives(this.userPermissions));
    out.collectionId = this.collectionId;
    out.bitbadgesAddress = this.bitbadgesAddress;
    out.updateHistory = this.updateHistory.map((x) => (x?.constructor === UpdateHistory ? x.clone() : new UpdateHistory(deepCopyPrimitives(x))));
    out.balances = this.balances?.constructor === BalanceArray ? this.balances.clone() : BalanceArray.From(this.balances);
    out.autoApproveSelfInitiatedIncomingTransfers = this.autoApproveSelfInitiatedIncomingTransfers;
    out.autoApproveSelfInitiatedOutgoingTransfers = this.autoApproveSelfInitiatedOutgoingTransfers;
    out.autoApproveAllIncomingTransfers = this.autoApproveAllIncomingTransfers;
    out.tags = Array.isArray(this.tags) ? this.tags.slice() : deepCopyPrimitives(this.tags);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): BalanceDocWithDetails<U> {
    if (this.constructor !== BalanceDocWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as BalanceDocWithDetails<U>;
    }
    const out = Object.create(BalanceDocWithDetails.prototype) as BalanceDocWithDetails<U>;
    out._docId = this._docId;
    out._id = this._id;
    out.outgoingApprovals = this.outgoingApprovals.map((x) =>
      (x?.constructor === UserOutgoingApprovalWithDetails ? x : new UserOutgoingApprovalWithDetails(x)).convert(convertFunction)
    );
    out.incomingApprovals = this.incomingApprovals.map((x) =>
      (x?.constructor === UserIncomingApprovalWithDetails ? x : new UserIncomingApprovalWithDetails(x)).convert(convertFunction)
    );
    out.userPermissions = (
      this.userPermissions?.constructor === UserPermissionsWithDetails ? this.userPermissions : new UserPermissionsWithDetails(this.userPermissions)
    ).convert(convertFunction);
    out.collectionId = this.collectionId;
    out.bitbadgesAddress = this.bitbadgesAddress;
    out.updateHistory = this.updateHistory.map((x) => (x?.constructor === UpdateHistory ? x : new UpdateHistory(x)).convert(convertFunction));
    out.balances =
      this.balances?.constructor === BalanceArray ? this.balances.convert(convertFunction) : BalanceArray.From(this.balances).convert(convertFunction);
    out.autoApproveSelfInitiatedIncomingTransfers = this.autoApproveSelfInitiatedIncomingTransfers;
    out.autoApproveSelfInitiatedOutgoingTransfers = this.autoApproveSelfInitiatedOutgoingTransfers;
    out.autoApproveAllIncomingTransfers = this.autoApproveAllIncomingTransfers;
    out.tags = Array.isArray(this.tags) ? this.tags.slice() : clonePlainForConvert(this.tags);
    return out;
  }
}

/**
 * @inheritDoc iPointsDoc
 * @category Indexer
 */
export class PointsDoc<T extends NumberType> extends BaseNumberTypeClass<PointsDoc<T>> implements iPointsDoc<T> {
  _docId: string;
  _id?: string;
  address: BitBadgesAddress;
  points: T;
  lastCalculatedAt: UNIXMilliTimestamp<T>;
  applicationId: string;
  pageId: string;
  claimSuccessCounts?: { [claimId: string]: number };

  constructor(data: iPointsDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.address = data.address;
    this.points = data.points;
    this.lastCalculatedAt = data.lastCalculatedAt;
    this.applicationId = data.applicationId;
    this.pageId = data.pageId;
    this.claimSuccessCounts = data.claimSuccessCounts;
  }

  getNumberFieldNames(): string[] {
    return ['points', 'lastCalculatedAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PointsDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PointsDoc<U>;
  }
}

/**
 * @inheritDoc iTierWithOptionalWeight
 * @category Indexer
 */
export class TierWithOptionalWeight<T extends NumberType>
  extends BaseNumberTypeClass<TierWithOptionalWeight<T>>
  implements iTierWithOptionalWeight<T>
{
  claimId: string;
  weight?: T;
  uncheckable?: boolean;
  pointsCalculationMethod?: string | undefined;

  constructor(data: iTierWithOptionalWeight<T>) {
    super();
    this.claimId = data.claimId;
    this.weight = data.weight;
    this.uncheckable = data.uncheckable;
    this.pointsCalculationMethod = data.pointsCalculationMethod;
  }

  getNumberFieldNames(): string[] {
    return ['weight'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TierWithOptionalWeight<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TierWithOptionalWeight<U>;
  }
}

/**
 * @inheritDoc iApiKeyDoc
 * @category Indexer
 */
export class ApiKeyDoc extends CustomTypeClass<ApiKeyDoc> implements iApiKeyDoc {
  _docId: string;
  _id?: string;
  label: string;
  apiKey: string;
  bitbadgesAddress: BitBadgesAddress;
  numRequests: number;
  lastRequest: number;
  createdAt: number;
  intendedUse: string;

  constructor(data: iApiKeyDoc) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.label = data.label;
    this.apiKey = data.apiKey;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.numRequests = data.numRequests;
    this.lastRequest = data.lastRequest;
    this.createdAt = data.createdAt;
    this.intendedUse = data.intendedUse;
  }
}

/**
 * @inheritDoc iUtilityPageContent
 * @category Indexer
 */
export class UtilityPageContent extends CustomTypeClass<UtilityPageContent> implements iUtilityPageContent {
  label: string;
  content: string;
  type: string;

  constructor(data: iUtilityPageContent) {
    super();
    this.label = data.label;
    this.content = data.content;
    this.type = data.type;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): UtilityPageContent {
    return super.clone() as UtilityPageContent;
  }
}

/**
 * @inheritDoc iUtilityPageLink
 * @category Indexer
 */
export class UtilityPageLink<T extends NumberType> extends CustomTypeClass<UtilityPageLink<T>> implements iUtilityPageLink<T> {
  url: string;
  claimId?: string | undefined;
  applicationId?: string | undefined;
  collectionId?: CollectionId | undefined;
  mapId?: string | undefined;
  metadata?: iMetadata<T> | undefined;

  constructor(data: iUtilityPageLink<T>) {
    super();
    this.url = data.url;
    this.claimId = data.claimId;
    this.applicationId = data.applicationId;
    this.collectionId = data.collectionId;
    this.mapId = data.mapId;
    this.metadata = data.metadata;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UtilityPageLink<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UtilityPageLink<U>;
  }
}

/**
 * @inheritDoc iListingViewsDoc
 * @category Indexer
 */
export class ListingViewsDoc<T extends NumberType> extends BaseNumberTypeClass<ListingViewsDoc<T>> implements iListingViewsDoc<T> {
  _docId: string;
  _id?: string;
  listingId: string;
  viewCount: T;
  lastUpdated: UNIXMilliTimestamp<T>;
  viewsByPeriod?: { hourly: number; daily: number; weekly: number; monthly: number } | undefined;

  constructor(data: iListingViewsDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.listingId = data.listingId;
    this.viewCount = data.viewCount;
    this.lastUpdated = data.lastUpdated;
    this.viewsByPeriod = data.viewsByPeriod;
  }

  getNumberFieldNames(): string[] {
    return ['viewCount', 'lastUpdated'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ListingViewsDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ListingViewsDoc<U>;
  }
}

/**
 * @inheritDoc iLinkedTo
 * @category Indexer
 */
export class LinkedTo<T extends NumberType> extends CustomTypeClass<LinkedTo<T>> implements iLinkedTo<T> {
  collectionId?: CollectionId;
  tokenIds?: UintRangeArray<T>;

  constructor(data: iLinkedTo<T>) {
    super();
    this.collectionId = data.collectionId;
    this.tokenIds = data.tokenIds ? UintRangeArray.From(data.tokenIds) : undefined;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): LinkedTo<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as LinkedTo<U>;
  }
}

/**
 * @inheritDoc iInheritMetadataFrom
 * @category Indexer
 */
export class InheritMetadataFrom<T extends NumberType> extends CustomTypeClass<InheritMetadataFrom<T>> implements iInheritMetadataFrom<T> {
  claimId?: string;
  applicationId?: string;
  collectionId?: CollectionId;
  mapId?: string;
  tokenId?: string;

  constructor(data: iInheritMetadataFrom<T>) {
    super();
    this.claimId = data.claimId;
    this.applicationId = data.applicationId;
    this.collectionId = data.collectionId;
    this.mapId = data.mapId;
    this.tokenId = data.tokenId;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): InheritMetadataFrom<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as InheritMetadataFrom<U>;
  }
}

/**
 * @inheritDoc iEstimatedCost
 * @category Indexer
 */
export class EstimatedCost<T extends NumberType> extends CustomTypeClass<EstimatedCost<T>> implements iEstimatedCost<T> {
  amount: T;
  denom: string;

  constructor(data: iEstimatedCost<T>) {
    super();
    this.amount = data.amount;
    this.denom = data.denom;
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): EstimatedCost<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as EstimatedCost<U>;
  }
}

/**
 * @inheritDoc iUtilityPageDoc
 * @category Indexer
 */
export class UtilityPageDoc<T extends NumberType> extends BaseNumberTypeClass<UtilityPageDoc<T>> implements iUtilityPageDoc<T> {
  _docId: string;
  _id?: string;
  listingId: string;
  type: string;
  categories: string[];
  directLink?: string | undefined;
  createdBy: BitBadgesAddress;
  managedBy: BitBadgesAddress;
  createdAt: UNIXMilliTimestamp<T>;
  content: UtilityPageContent[];
  links: UtilityPageLink<T>[];
  metadata: iMetadata<T>;
  visibility: 'public' | 'private' | 'unlisted';
  lastUpdated?: UNIXMilliTimestamp<T>;
  approvalStatus: {
    isApproved: boolean;
    isFeatured?: boolean;
    featuredPriority?: number;
    rejected?: boolean;
    reason?: string;
    updatedBy?: BitBadgesAddress;
  };
  displayTimes?: UintRange<T> | undefined;
  viewCount?: T | undefined;
  viewsByPeriod?: { hourly: number; daily: number; weekly: number; monthly: number } | undefined;
  linkedTo?: LinkedTo<T>;
  inheritMetadataFrom?: InheritMetadataFrom<T>;
  locale?: string;
  estimatedCost?: EstimatedCost<T>;
  estimatedTime?: string;
  homePageView?: {
    type: 'tokens' | 'lists' | 'claims' | 'applications';
    category: string;
  };

  constructor(data: iUtilityPageDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.listingId = data.listingId;
    this.type = data.type;
    this.directLink = data.directLink;
    this.categories = data.categories;
    this.createdBy = data.createdBy;
    this.managedBy = data.managedBy;
    this.createdAt = data.createdAt;
    this.content = data.content.map((content) => new UtilityPageContent(content));
    this.links = data.links.map((link) => new UtilityPageLink(link));
    this.metadata = data.metadata;
    this.visibility = data.visibility;
    this.approvalStatus = data.approvalStatus;
    this.displayTimes = data.displayTimes ? new UintRange(data.displayTimes) : undefined;
    this.viewCount = data.viewCount;
    this.viewsByPeriod = data.viewsByPeriod;
    this.linkedTo = data.linkedTo ? new LinkedTo(data.linkedTo) : undefined;
    this.inheritMetadataFrom = data.inheritMetadataFrom ? new InheritMetadataFrom(data.inheritMetadataFrom) : undefined;
    this.lastUpdated = data.lastUpdated;
    this.locale = data.locale;
    this.estimatedCost = data.estimatedCost ? new EstimatedCost(data.estimatedCost) : undefined;
    this.estimatedTime = data.estimatedTime;
    this.homePageView = data.homePageView;
  }

  getNumberFieldNames(): string[] {
    return ['createdAt', 'viewCount', 'lastUpdated'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UtilityPageDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UtilityPageDoc<U>;
  }
}

/**
 * @inheritDoc iClaimBuilderDoc
 * @category Indexer
 */
export class ClaimBuilderDoc<T extends NumberType> extends BaseNumberTypeClass<ClaimBuilderDoc<T>> implements iClaimBuilderDoc<T> {
  _docId: string;
  _id?: string;
  cid: string;
  createdBy: BitBadgesAddress;
  managedBy: BitBadgesAddress;
  docClaimed: boolean;
  collectionId: CollectionId;
  deletedAt?: T | undefined;
  approach?: string;
  manualDistribution?: boolean;
  plugins: IntegrationPluginParams<ClaimIntegrationPluginType>[];
  pluginIds?: string[];
  state: { [pluginId: string]: any };
  action: {
    seedCode?: string;
    siwbbClaim?: boolean;
  };
  trackerDetails?: ChallengeTrackerIdDetails<T> | undefined;
  metadata?: Metadata<T> | undefined;
  lastUpdated: T;
  createdAt: T;
  assignMethod?: string | undefined;
  version: T;
  testOnly?: boolean;
  rewards?: ClaimReward<T>[] | undefined;
  estimatedCost?: string | undefined;

  showInSearchResults?: boolean;
  categories?: string[];
  estimatedTime?: string | undefined;
  satisfyMethod?: SatisfyMethod;
  cachePolicy?: ClaimCachePolicy<T>;

  constructor(data: iClaimBuilderDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.cid = data.cid;
    this.deletedAt = data.deletedAt;
    this.createdBy = data.createdBy;
    this.docClaimed = data.docClaimed;
    this.collectionId = data.collectionId;
    this.plugins = data.plugins;
    this.pluginIds = data.pluginIds;
    this.state = data.state;
    this.approach = data.approach;
    this.lastUpdated = data.lastUpdated;
    this.manualDistribution = data.manualDistribution;
    this.action = {
      seedCode: data.action.seedCode,
      siwbbClaim: data.action.siwbbClaim
    };
    this.trackerDetails = data.trackerDetails ? new ChallengeTrackerIdDetails(data.trackerDetails) : undefined;
    this.metadata = data.metadata ? new Metadata(data.metadata) : undefined;
    this.createdAt = data.createdAt;
    this.version = data.version;
    this.testOnly = data.testOnly;
    this.rewards = data.rewards?.map((reward) => new ClaimReward(reward));
    this.estimatedCost = data.estimatedCost;
    this.showInSearchResults = data.showInSearchResults;
    this.categories = data.categories;
    this.estimatedTime = data.estimatedTime;
    this.assignMethod = data.assignMethod;
    this.satisfyMethod = data.satisfyMethod ? new SatisfyMethod(data.satisfyMethod) : undefined;
    this.managedBy = data.managedBy;
    this.cachePolicy = data.cachePolicy ? new ClaimCachePolicy(data.cachePolicy) : undefined;
  }

  getNumberFieldNames(): string[] {
    return ['deletedAt', 'lastUpdated', 'createdAt', 'version'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ClaimBuilderDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ClaimBuilderDoc<U>;
  }
}

/**
 * @inheritDoc iApprovalTrackerDoc
 * @category Approvals / Transferability
 */
export class ApprovalTrackerDoc<T extends NumberType> extends BaseNumberTypeClass<ApprovalTrackerDoc<T>> implements iApprovalTrackerDoc<T> {
  _docId: string;
  _id?: string;
  numTransfers: T;
  amounts: BalanceArray<T>;
  collectionId: CollectionId;
  approvalId: string;
  amountTrackerId: string;
  approvalLevel: string;
  approverAddress: BitBadgesAddress;
  trackerType: string;
  approvedAddress: BitBadgesAddress;
  lastUpdatedAt: UNIXMilliTimestamp<T>;

  constructor(data: iApprovalTrackerDoc<T> & Doc & iAmountTrackerIdDetails<T>) {
    super();
    this.numTransfers = data.numTransfers;
    this.amounts = BalanceArray.From(data.amounts);
    this._docId = data._docId;
    this._id = data._id;
    this.approvalId = data.approvalId;
    this.collectionId = data.collectionId;
    this.amountTrackerId = data.amountTrackerId;
    this.approvalLevel = data.approvalLevel;
    this.approverAddress = data.approverAddress;
    this.trackerType = data.trackerType;
    this.approvedAddress = data.approvedAddress;
    this.lastUpdatedAt = data.lastUpdatedAt;
  }

  getNumberFieldNames(): string[] {
    return ['numTransfers', 'lastUpdatedAt'];
  }

  clone(): ApprovalTrackerDoc<T> {
    if (this.constructor !== ApprovalTrackerDoc) return super.clone();
    const out = Object.create(ApprovalTrackerDoc.prototype) as ApprovalTrackerDoc<T>;
    out.numTransfers = this.numTransfers;
    out.amounts = this.amounts?.constructor === BalanceArray ? this.amounts.clone() : BalanceArray.From(this.amounts);
    out._docId = this._docId;
    out._id = this._id;
    out.approvalId = this.approvalId;
    out.collectionId = this.collectionId;
    out.amountTrackerId = this.amountTrackerId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    out.trackerType = this.trackerType;
    out.approvedAddress = this.approvedAddress;
    out.lastUpdatedAt = this.lastUpdatedAt;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ApprovalTrackerDoc<U> {
    if (this.constructor !== ApprovalTrackerDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalTrackerDoc<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    const out = Object.create(ApprovalTrackerDoc.prototype) as ApprovalTrackerDoc<U>;
    out.numTransfers = convNum(this.numTransfers);
    out.amounts =
      this.amounts?.constructor === BalanceArray ? this.amounts.convert(convertFunction) : BalanceArray.From(this.amounts).convert(convertFunction);
    out._docId = this._docId;
    out._id = this._id;
    out.approvalId = this.approvalId;
    out.collectionId = this.collectionId;
    out.amountTrackerId = this.amountTrackerId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    out.trackerType = this.trackerType;
    out.approvedAddress = this.approvedAddress;
    out.lastUpdatedAt = convNum(this.lastUpdatedAt) as UNIXMilliTimestamp<U>;
    return out;
  }
}

/**
 * @inheritDoc iMerkleChallengeTrackerDoc
 * @category Approvals / Transferability
 */
export class UsedLeafStatus<T extends NumberType> extends BaseNumberTypeClass<UsedLeafStatus<T>> implements iUsedLeafStatus<T> {
  leafIndex: T;
  usedBy: BitBadgesAddress;

  constructor(data: iUsedLeafStatus<T>) {
    super();
    this.leafIndex = data.leafIndex;
    this.usedBy = data.usedBy;
  }

  getNumberFieldNames(): string[] {
    return ['leafIndex'];
  }

  clone(): UsedLeafStatus<T> {
    if (this.constructor !== UsedLeafStatus) return super.clone();
    const out = Object.create(UsedLeafStatus.prototype) as UsedLeafStatus<T>;
    out.leafIndex = this.leafIndex;
    out.usedBy = this.usedBy;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UsedLeafStatus<U> {
    if (this.constructor !== UsedLeafStatus || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UsedLeafStatus<U>;
    }
    const out = Object.create(UsedLeafStatus.prototype) as UsedLeafStatus<U>;
    const li = this.leafIndex;
    const t = typeof li;
    out.leafIndex = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(li) : (undefined as unknown as U);
    out.usedBy = this.usedBy;
    return out;
  }
}

/**
 * @inheritDoc iMerkleChallengeTrackerDoc
 * @category Approvals / Transferability
 */
export class MerkleChallengeTrackerDoc<T extends NumberType>
  extends BaseNumberTypeClass<MerkleChallengeTrackerDoc<T>>
  implements iMerkleChallengeTrackerDoc<T>
{
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  challengeTrackerId: string;
  approvalLevel: 'collection' | 'incoming' | 'outgoing' | '';
  approverAddress: BitBadgesAddress;
  usedLeafIndices: UsedLeafStatus<T>[];
  approvalId: string;

  constructor(data: iMerkleChallengeTrackerDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.challengeTrackerId = data.challengeTrackerId;
    this.approvalLevel = data.approvalLevel;
    this.approverAddress = data.approverAddress;
    this.usedLeafIndices = data.usedLeafIndices.map((usedLeafStatus) => new UsedLeafStatus(usedLeafStatus));
    this.approvalId = data.approvalId;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): MerkleChallengeTrackerDoc<T> {
    if (this.constructor !== MerkleChallengeTrackerDoc) return super.clone();
    const out = Object.create(MerkleChallengeTrackerDoc.prototype) as MerkleChallengeTrackerDoc<T>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.challengeTrackerId = this.challengeTrackerId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    out.usedLeafIndices = this.usedLeafIndices.map((x) => (x?.constructor === UsedLeafStatus ? x.clone() : new UsedLeafStatus(deepCopyPrimitives(x))));
    out.approvalId = this.approvalId;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): MerkleChallengeTrackerDoc<U> {
    if (this.constructor !== MerkleChallengeTrackerDoc || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as MerkleChallengeTrackerDoc<U>;
    }
    const out = Object.create(MerkleChallengeTrackerDoc.prototype) as MerkleChallengeTrackerDoc<U>;
    out._docId = this._docId;
    out._id = this._id;
    out.collectionId = this.collectionId;
    out.challengeTrackerId = this.challengeTrackerId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    out.usedLeafIndices = this.usedLeafIndices.map((x) =>
      (x?.constructor === UsedLeafStatus ? x : new UsedLeafStatus(x)).convert(convertFunction)
    );
    out.approvalId = this.approvalId;
    return out;
  }
}

/**
 * @inheritDoc iFetchDoc
 * @category Indexer
 */
export class FetchDoc<T extends NumberType> extends BaseNumberTypeClass<FetchDoc<T>> implements iFetchDoc<T> {
  _docId: string;
  _id?: string;
  content?:
    | Metadata<T>
    | ApprovalInfoDetails<T>
    | {
        [bitbadgesAddressOrListId: string]: BalanceArray<T>;
      }
    | ChallengeDetails<T>;
  fetchedAt: UNIXMilliTimestamp<T>;
  fetchedAtBlock: T;
  db: 'ApprovalInfo' | 'Metadata' | 'Balances' | 'ChallengeInfo';
  isPermanent: boolean;

  constructor(data: iFetchDoc<T>) {
    super();
    this.content =
      data.db === 'Metadata'
        ? new Metadata(data.content as iMetadata<T>)
        : data.db === 'ApprovalInfo'
          ? new ApprovalInfoDetails(data.content as iApprovalInfoDetails)
          : data.db === 'Balances'
            ? Object.keys(data.content ?? {}).reduce(
                (acc, key) => {
                  if (data.content) {
                    acc[key] = BalanceArray.From((data.content as any)[key]);
                    return acc;
                  }

                  throw new Error('Content is undefined');
                },
                {} as { [bitbadgesAddressOrListId: string]: BalanceArray<T> }
              )
            : data.db === 'ChallengeInfo'
              ? new ChallengeDetails(data.content as iChallengeDetails<T>)
              : undefined;
    this.fetchedAt = data.fetchedAt;
    this.fetchedAtBlock = data.fetchedAtBlock;
    this.db = data.db;
    this.isPermanent = data.isPermanent;
    this._docId = data._docId;
    this._id = data._id;
  }

  getNumberFieldNames(): string[] {
    return ['fetchedAt', 'fetchedAtBlock'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): FetchDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as FetchDoc<U>;
  }
}

/**
 * @inheritDoc iRefreshDoc
 * @category Indexer
 */
export class RefreshDoc<T extends NumberType> extends BaseNumberTypeClass<RefreshDoc<T>> implements iRefreshDoc<T> {
  _docId: string;
  _id?: string;
  collectionId: CollectionId;
  refreshRequestTime: UNIXMilliTimestamp<T>;

  constructor(data: iRefreshDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.collectionId = data.collectionId;
    this.refreshRequestTime = data.refreshRequestTime;
  }

  getNumberFieldNames(): string[] {
    return ['refreshRequestTime'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): RefreshDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as RefreshDoc<U>;
  }
}

/**
 * @inheritDoc iAirdropDoc
 * @category Indexer
 */
export class AirdropDoc<T extends NumberType> extends BaseNumberTypeClass<AirdropDoc<T>> implements iAirdropDoc<T> {
  _docId: string;
  _id?: string;
  airdropped: boolean;
  timestamp: UNIXMilliTimestamp<T>;
  hash?: string;
  ip?: string;

  constructor(data: iAirdropDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.airdropped = data.airdropped;
    this.timestamp = data.timestamp;
    this.hash = data.hash;
    this.ip = data.ip;
  }

  getNumberFieldNames(): string[] {
    return ['timestamp'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AirdropDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AirdropDoc<U>;
  }
}

/**
 * @inheritDoc iCreatorCreditsDoc
 * @category Indexer
 */
export class CreatorCreditsDoc<T extends NumberType> extends BaseNumberTypeClass<CreatorCreditsDoc<T>> implements iCreatorCreditsDoc<T> {
  _docId: string;
  _id?: string;
  credits: T;
  creditsLimit?: T;
  apiTokensUsed?: T;

  constructor(data: iCreatorCreditsDoc<T>) {
    super();
    this.credits = data.credits;
    this.creditsLimit = data.creditsLimit;
    this.apiTokensUsed = data.apiTokensUsed;
    this._docId = data._docId;
    this._id = data._id;
  }

  getNumberFieldNames(): string[] {
    return ['credits', 'creditsLimit', 'apiTokensUsed'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CreatorCreditsDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CreatorCreditsDoc<U>;
  }
}

/**
 * @inheritDoc iIPFSTotalsDoc
 * @category Indexer
 */
export class IPFSTotalsDoc<T extends NumberType> extends BaseNumberTypeClass<IPFSTotalsDoc<T>> implements iIPFSTotalsDoc<T> {
  _docId: string;
  _id?: string;
  bytesUploaded: T;

  constructor(data: iIPFSTotalsDoc<T>) {
    super();
    this.bytesUploaded = data.bytesUploaded;
    this._docId = data._docId;
    this._id = data._id;
  }

  getNumberFieldNames(): string[] {
    return ['bytesUploaded'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): IPFSTotalsDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as IPFSTotalsDoc<U>;
  }
}

/**
 * @inheritDoc iComplianceDoc
 * @category Indexer
 */
export class ComplianceDoc<T extends NumberType> extends BaseNumberTypeClass<ComplianceDoc<T>> implements iComplianceDoc<T> {
  _docId: string;
  _id?: string;
  tokens: {
    nsfw: BatchTokenDetailsArray<T>;
    reported: BatchTokenDetailsArray<T>;
  };
  accounts: {
    nsfw: { bitbadgesAddress: BitBadgesAddress; reason: string }[];
    reported: { bitbadgesAddress: BitBadgesAddress; reason: string }[];
  };
  applications: {
    nsfw: { applicationId: string; reason: string }[];
    reported: { applicationId: string; reason: string }[];
  };
  claims?: {
    nsfw: { claimId: string; reason: string }[];
    reported: { claimId: string; reason: string }[];
  };
  maps?: {
    nsfw: { mapId: string; reason: string }[];
    reported: { mapId: string; reason: string }[];
  };

  constructor(data: iComplianceDoc<T>) {
    super();
    this.tokens = {
      nsfw: BatchTokenDetailsArray.From(data.tokens.nsfw),
      reported: BatchTokenDetailsArray.From(data.tokens.reported)
    };
    this.accounts = data.accounts;
    this.applications = data.applications ?? { nsfw: [], reported: [] };
    this._docId = data._docId;
    this._id = data._id;
    this.claims = data.claims ?? { nsfw: [], reported: [] };
    this.maps = data.maps ?? { nsfw: [], reported: [] };
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ComplianceDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ComplianceDoc<U>;
  }
}

/**
 * @inheritDoc iAccessTokenDoc
 * @category OAuth
 */
export class AccessTokenDoc extends CustomTypeClass<AccessTokenDoc> implements iAccessTokenDoc {
  _docId: string;
  _id?: string;
  accessToken: string;
  clientId: string;
  tokenType: string;
  refreshToken: string;
  bitbadgesAddress: string;
  address: string;
  scopes: OAuthScopeDetails[];
  refreshTokenExpiresAt: number;
  accessTokenExpiresAt: number;

  constructor(data: iAccessTokenDoc) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.accessToken = data.accessToken;
    this.tokenType = data.tokenType;
    this.clientId = data.clientId;
    this.refreshToken = data.refreshToken;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.address = data.address;
    this.refreshTokenExpiresAt = data.refreshTokenExpiresAt;
    this.accessTokenExpiresAt = data.accessTokenExpiresAt;
    this.scopes = data.scopes;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AccessTokenDoc {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AccessTokenDoc;
  }

  clone(): AccessTokenDoc {
    return super.clone() as AccessTokenDoc;
  }
}

/**
 * @inheritDoc iDynamicDataDoc
 * @category Hook Bins
 */
export class DynamicDataDoc<Q extends DynamicDataHandlerType, T extends NumberType>
  extends BaseNumberTypeClass<DynamicDataDoc<Q, T>>
  implements iDynamicDataDoc<Q, T>
{
  _docId: string;
  _id?: string;
  handlerId: Q;
  label: string;
  dynamicDataId: string;
  dataSecret: string;
  data: DynamicDataHandlerData<Q>;
  createdBy: BitBadgesAddress;
  managedBy: BitBadgesAddress;
  publicUseInClaims?: boolean;
  createdAt?: UNIXMilliTimestamp<T>;
  lastUpdated?: UNIXMilliTimestamp<T>;

  constructor(data: iDynamicDataDoc<Q, T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.handlerId = data.handlerId;
    this.label = data.label;
    this.dynamicDataId = data.dynamicDataId;
    this.dataSecret = data.dataSecret;
    this.data = data.data;
    this.createdBy = data.createdBy;
    this.managedBy = data.managedBy;
    this.publicUseInClaims = data.publicUseInClaims;
    this.createdAt = data.createdAt;
    this.lastUpdated = data.lastUpdated;
  }

  getNumberFieldNames(): string[] {
    return ['createdAt', 'lastUpdated'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DynamicDataDoc<Q, U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicDataDoc<Q, U>;
  }

  clone(): DynamicDataDoc<Q, T> {
    return super.clone() as DynamicDataDoc<Q, T>;
  }
}

/**
 * @inheritDoc iDeveloperAppDoc
 * @category SIWBB
 */
export class DeveloperAppDoc<T extends NumberType> extends BaseNumberTypeClass<DeveloperAppDoc<T>> implements iDeveloperAppDoc<T> {
  _docId: string;
  _id?: string | undefined;
  name: string;
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
  createdBy: BitBadgesAddress;
  managedBy: BitBadgesAddress;
  description: string;
  image: string;
  lastUpdated?: UNIXMilliTimestamp<T>;
  createdAt?: UNIXMilliTimestamp<T>;

  constructor(data: iDeveloperAppDoc<T>) {
    super();
    this.description = data.description;
    this.image = data.image;
    this.name = data.name;
    this.clientId = data.clientId;
    this.clientSecret = data.clientSecret;
    this.redirectUris = data.redirectUris;
    this._docId = data._docId;
    this.createdBy = data.createdBy;
    this.managedBy = data.managedBy;
    this._id = data._id;
    this.lastUpdated = data.lastUpdated;
    this.createdAt = data.createdAt;
  }

  getNumberFieldNames(): string[] {
    return ['lastUpdated', 'createdAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DeveloperAppDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DeveloperAppDoc<U>;
  }

  clone(): DeveloperAppDoc<T> {
    return super.clone() as DeveloperAppDoc<T>;
  }
}

/**
 * @inheritDoc iDepositBalanceDoc
 * @category Indexer
 */
export class DepositBalanceDoc<T extends NumberType> extends BaseNumberTypeClass<DepositBalanceDoc<T>> implements iDepositBalanceDoc<T> {
  _docId: string;
  _id?: string;
  bitbadgesAddress: BitBadgesAddress;

  constructor(data: iDepositBalanceDoc<T>) {
    super();
    this.bitbadgesAddress = data.bitbadgesAddress;
    this._docId = data._docId;
    this._id = data._id;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DepositBalanceDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DepositBalanceDoc<U>;
  }

  clone(): DepositBalanceDoc<T> {
    return super.clone() as DepositBalanceDoc<T>;
  }
}

/**
 * @inheritDoc iPluginDoc
 * @category Plugins
 */
export class PluginDoc<T extends NumberType> extends BaseNumberTypeClass<PluginDoc<T>> implements iPluginDoc<T> {
  _docId: string;
  _id?: string | undefined;
  pluginId: string;
  pluginSecret?: string;
  toPublish: boolean;
  reviewCompleted: boolean;
  createdBy: BitBadgesAddress;
  managedBy: BitBadgesAddress;
  metadata: {
    createdBy: string;
    name: string;
    description: string;
    image: string;
    parentApp?: string;
    documentation?: string;
    sourceCode?: string;
    supportLink?: string;
  };
  lastUpdated: UNIXMilliTimestamp<T>;
  createdAt: UNIXMilliTimestamp<T>;
  deletedAt?: UNIXMilliTimestamp<T>;
  versions: PluginVersionConfig<T>[];
  locale?: string;

  constructor(data: iPluginDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.pluginId = data.pluginId;
    this.pluginSecret = data.pluginSecret;
    this.toPublish = data.toPublish;
    this.reviewCompleted = data.reviewCompleted;
    this.createdBy = data.createdBy;
    this.managedBy = data.managedBy;
    this.metadata = {
      createdBy: data.metadata.createdBy,
      name: data.metadata.name,
      description: data.metadata.description,
      image: data.metadata.image,
      documentation: data.metadata.documentation,
      sourceCode: data.metadata.sourceCode,
      supportLink: data.metadata.supportLink,
      parentApp: data.metadata.parentApp
    };
    this.lastUpdated = data.lastUpdated;
    this.createdAt = data.createdAt;
    this.deletedAt = data.deletedAt;
    this.versions = data.versions.map((version) => new PluginVersionConfig(version));
    this.locale = data.locale;
  }

  getNumberFieldNames(): string[] {
    return ['lastUpdated', 'createdAt', 'deletedAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PluginDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PluginDoc<U>;
  }

  clone(): PluginDoc<T> {
    return super.clone() as PluginDoc<T>;
  }

  getLatestVersion(): PluginVersionConfig<T> {
    return this.versions[this.versions.length - 1];
  }
}

/**
 * @inheritDoc iPluginVersionConfig
 * @category Plugins
 */
export class PluginVersionConfig<T extends NumberType> extends BaseNumberTypeClass<PluginVersionConfig<T>> implements iPluginVersionConfig<T> {
  version: T;
  finalized: boolean;
  stateFunctionPreset: PluginPresetType;
  duplicatesAllowed: boolean;
  requiresSessions: boolean;
  requiresUserInputs: boolean;
  reuseForNonIndexed: boolean;
  skipProcessingWebhook?: boolean;
  receiveStatusWebhook: boolean;
  ignoreSimulations?: boolean;
  userInputsSchema: Array<JsonBodyInputSchema>;
  publicParamsSchema: Array<JsonBodyInputSchema>;
  privateParamsSchema: Array<JsonBodyInputSchema>;
  customDetailsDisplay?: string;
  verificationCall?: {
    uri: string;
    hardcodedInputs: Array<JsonBodyInputWithValue>;
    passAddress?: boolean;
  };
  createdAt: UNIXMilliTimestamp<T>;
  lastUpdated: UNIXMilliTimestamp<T>;
  requireSignIn?: boolean;

  constructor(data: iPluginVersionConfig<T>) {
    super();
    this.finalized = data.finalized;
    this.version = data.version;
    this.stateFunctionPreset = data.stateFunctionPreset;
    this.duplicatesAllowed = data.duplicatesAllowed;
    this.requiresSessions = data.requiresSessions;
    this.requiresUserInputs = data.requiresUserInputs;
    this.reuseForNonIndexed = data.reuseForNonIndexed;
    this.ignoreSimulations = data.ignoreSimulations;
    this.receiveStatusWebhook = data.receiveStatusWebhook;
    this.skipProcessingWebhook = data.skipProcessingWebhook;
    this.userInputsSchema = data.userInputsSchema;
    this.customDetailsDisplay = data.customDetailsDisplay;
    this.publicParamsSchema = data.publicParamsSchema;
    this.privateParamsSchema = data.privateParamsSchema;
    this.verificationCall = data.verificationCall;
    this.createdAt = data.createdAt;
    this.lastUpdated = data.lastUpdated;
    this.requireSignIn = data.requireSignIn;
  }

  getNumberFieldNames(): string[] {
    return ['version', 'createdAt', 'lastUpdated'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PluginVersionConfig<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PluginVersionConfig<U>;
  }

  clone(): PluginVersionConfig<T> {
    return super.clone() as PluginVersionConfig<T>;
  }
}

/**
 * @inheritDoc iSIWBBRequestDoc
 * @category SIWBB
 */
export class SIWBBRequestDoc<T extends NumberType> extends BaseNumberTypeClass<SIWBBRequestDoc<T>> implements iSIWBBRequestDoc<T> {
  _docId: string;
  _id?: string;
  code: string;
  clientId: string;
  name?: string;
  description?: string;
  image?: string;
  bitbadgesAddress: BitBadgesAddress;
  createdAt: UNIXMilliTimestamp<T>;
  scopes: OAuthScopeDetails[];
  expiresAt: UNIXMilliTimestamp<T>;
  deletedAt?: UNIXMilliTimestamp<T>;
  redirectUri?: string | undefined;
  address: string;
  chain: SupportedChain;
  codeChallenge?: string;
  codeChallengeMethod?: 'S256' | 'plain';

  constructor(data: iSIWBBRequestDoc<T>) {
    super();
    this.address = data.address;
    this.chain = data.chain;
    this.code = data.code;
    this.createdAt = data.createdAt;
    this.deletedAt = data.deletedAt;
    this.name = data.name;
    this.description = data.description;
    this.image = data.image;
    this._docId = data._docId;
    this._id = data._id;
    this.clientId = data.clientId;
    this.scopes = data.scopes;
    this.expiresAt = data.expiresAt;
    this.bitbadgesAddress = data.bitbadgesAddress;
    this.redirectUri = data.redirectUri;
    this.codeChallenge = data.codeChallenge;
    this.codeChallengeMethod = data.codeChallengeMethod;
  }

  getNumberFieldNames(): string[] {
    return ['createdAt', 'deletedAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): SIWBBRequestDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as SIWBBRequestDoc<U>;
  }
}

/**
 * @category Indexer
 */
export interface ErrorDoc {
  _docId: string;
  _id?: string;
  error: string;
  function: string;
}

/**
 * @inheritDoc iTransactionEntry
 * @category Transaction Tracking
 */
export class TransactionEntry<T extends NumberType> extends BaseNumberTypeClass<TransactionEntry<T>> implements iTransactionEntry<T> {
  amount: T;
  limit: T;
  timestamp: UNIXMilliTimestamp<T>;

  constructor(data: iTransactionEntry<T>) {
    super();
    this.amount = data.amount;
    this.limit = data.limit;
    this.timestamp = data.timestamp;
  }

  getNumberFieldNames(): string[] {
    return ['amount', 'limit', 'timestamp'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TransactionEntry<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TransactionEntry<U>;
  }
}

/**
 * @inheritDoc iDynamicStoreDoc
 * @category Collections
 */
export class DynamicStoreDoc<T extends NumberType> extends BaseNumberTypeClass<DynamicStoreDoc<T>> implements iDynamicStoreDoc<T> {
  _id?: string;
  _docId: string;
  storeId: T;
  createdBy: string;
  defaultValue: boolean;
  globalEnabled: boolean;
  uri?: string;
  customData?: string;

  constructor(doc: iDynamicStoreDoc<T>) {
    super();
    this._id = doc._id;
    this._docId = doc._docId;
    this.storeId = doc.storeId;
    this.createdBy = doc.createdBy;
    this.defaultValue = doc.defaultValue;
    this.globalEnabled = doc.globalEnabled;
    this.uri = doc.uri;
    this.customData = doc.customData;
  }

  getNumberFieldNames(): string[] {
    return ['storeId'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): DynamicStoreDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicStoreDoc<U>;
  }
}

/**
 * @inheritDoc iDynamicStoreDocWithDetails
 * @category Collections
 */
export class DynamicStoreDocWithDetails<T extends NumberType>
  extends BaseNumberTypeClass<DynamicStoreDocWithDetails<T>>
  implements iDynamicStoreDocWithDetails<T>
{
  _id?: string;
  _docId: string;
  storeId: T;
  createdBy: string;
  defaultValue: boolean;
  globalEnabled: boolean;
  uri?: string;
  customData?: string;
  metadata?: Metadata<T>;

  constructor(doc: iDynamicStoreDocWithDetails<T>) {
    super();
    this._id = doc._id;
    this._docId = doc._docId;
    this.storeId = doc.storeId;
    this.createdBy = doc.createdBy;
    this.defaultValue = doc.defaultValue;
    this.globalEnabled = doc.globalEnabled;
    this.uri = doc.uri;
    this.customData = doc.customData;
    this.metadata = doc.metadata ? new Metadata(doc.metadata) : undefined;
  }

  getNumberFieldNames(): string[] {
    return ['storeId'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): DynamicStoreDocWithDetails<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicStoreDocWithDetails<U>;
  }
}

/**
 * @inheritDoc iDynamicStoreValueDoc
 * @category Collections
 */
export class DynamicStoreValueDoc<T extends NumberType> extends BaseNumberTypeClass<DynamicStoreValueDoc<T>> implements iDynamicStoreValueDoc<T> {
  _id?: string;
  _docId: string;
  storeId: T;
  address: string;
  value: boolean;

  constructor(doc: iDynamicStoreValueDoc<T>) {
    super();
    this._id = doc._id;
    this._docId = doc._docId;
    this.storeId = doc.storeId;
    this.address = doc.address;
    this.value = doc.value;
  }

  getNumberFieldNames(): string[] {
    return ['storeId'];
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): DynamicStoreValueDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicStoreValueDoc<U>;
  }
}
