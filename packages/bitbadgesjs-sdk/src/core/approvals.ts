import {
  BitBadgesAddress,
  ClaimIntegrationPluginType,
  ClaimReward,
  CreateClaimRequest,
  IntegrationPluginDetails,
  UNIXMilliTimestamp,
  iChallengeTrackerIdDetails,
  iClaimCachePolicy,
  iClaimDetails,
  iSatisfyMethod
} from '@/api-indexer/docs-types/interfaces.js';
import { Metadata } from '@/api-indexer/metadata/metadata.js';
import {
  BaseNumberTypeClass,
  ConvertOptions,
  CustomTypeClass,
  convertClassPropertiesAndMaintainNumberTypes,
  deepCopyPrimitives,
  getConverterFunction
} from '@/common/base.js';
import type {
  iAddressChecks,
  iAltTimeChecks,
  iApprovalAmounts,
  iApprovalCriteria,
  iAutoDeletionOptions,
  iCollectionApproval,
  iDynamicStoreChallenge,
  iIncomingApprovalCriteria,
  iIncrementedBalances,
  iManualBalances,
  iMaxNumTransfers,
  iOutgoingApprovalCriteria,
  iPredeterminedBalances,
  iPredeterminedOrderCalculationMethod,
  iRecurringOwnershipTimes,
  iResetTimeIntervals,
  iUserIncomingApproval,
  iUserIncomingApprovalWithDetails,
  iUserOutgoingApproval,
  iUserRoyalties,
  iUserApprovalSettings
} from '@/interfaces/types/approvals.js';
import type { CollectionId, iAddressList, iEVMQueryChallenge, iEVMQueryChallengeWithDetails, iMerkleChallenge } from '@/interfaces/types/core.js';
import * as prototokenization from '@/proto/tokenization/index.js';
import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import type MerkleTree from 'merkletreejs';
type MerkleTreeJsOptions = NonNullable<ConstructorParameters<typeof MerkleTree>[2]>;
import { BigIntify, Stringify, type NumberType } from '../common/string-numbers.js';
import { AddressList, convertListIdToBech32 } from './addressLists.js';
import { Balance, BalanceArray } from './balances.js';
import { CoinTransfer, ETHSignatureChallenge, EVMQueryChallenge, EVMQueryChallengeWithDetails, MerkleChallenge, MustOwnTokens, VotingChallenge } from './misc.js';
import type { UniversalPermission, UniversalPermissionDetails } from './overlaps.js';
import {
  GetListIdWithOptions,
  GetListWithOptions,
  GetUintRangesWithOptions,
  getOverlapsAndNonOverlaps,
  universalPermissionDetailsOverlap,
  universalRemoveOverlapFromValuesRemainingOnly,
  universalRemoveOverlaps
} from './overlaps.js';
import type { CollectionApprovalPermissionWithDetails } from './permissions.js';
import { CollectionApprovalPermission } from './permissions.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { OrderedIntervalList } from './interval-index.js';
import { AllDefaultValues, getPotentialUpdatesForTimelineValues, getUpdateCombinationsToCheck } from './validate-utils.js';

const { getReservedAddressList, getReservedTrackerList } = AddressList;

/**
 * @inheritDoc iClaimCachePolicy
 * @category Indexer
 */
export class ClaimCachePolicy<T extends NumberType> extends BaseNumberTypeClass<ClaimCachePolicy<T>> implements iClaimCachePolicy<T> {
  ttl?: T;
  alwaysPermanent?: boolean;
  permanentAfter?: UNIXMilliTimestamp<T>;

  constructor(data: iClaimCachePolicy<T>) {
    super();
    this.ttl = data.ttl;
    this.alwaysPermanent = data.alwaysPermanent;
    this.permanentAfter = data.permanentAfter;
  }

  getNumberFieldNames(): string[] {
    return ['ttl', 'permanentAfter'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ClaimCachePolicy<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ClaimCachePolicy<U>;
  }
}

/**
 * @inheritDoc iChallengeTrackerIdDetails
 * @category Approvals / Transferability
 */
export class ChallengeTrackerIdDetails<T extends NumberType>
  extends BaseNumberTypeClass<ChallengeTrackerIdDetails<T>>
  implements iChallengeTrackerIdDetails<T>
{
  collectionId: CollectionId;
  approvalId: string;
  challengeTrackerId: string;
  approvalLevel: 'collection' | 'incoming' | 'outgoing' | '';
  approverAddress: BitBadgesAddress;

  constructor(data: iChallengeTrackerIdDetails<T>) {
    super();
    this.collectionId = data.collectionId;
    this.challengeTrackerId = data.challengeTrackerId;
    this.approvalId = data.approvalId;
    this.approvalLevel = data.approvalLevel;
    this.approverAddress = data.approverAddress;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ChallengeTrackerIdDetails<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ChallengeTrackerIdDetails<U>;
  }
}

/**
 * @inheritDoc iSatisfyMethod
 * @category Indexer
 */
export class SatisfyMethod implements iSatisfyMethod {
  type: 'AND' | 'OR' | 'NOT';
  conditions: Array<string | SatisfyMethod>;
  options?: {
    minNumSatisfied?: number;
  };

  constructor(data: iSatisfyMethod) {
    this.type = data.type;
    this.options = data.options;
    this.conditions = data.conditions.map((condition) => (condition instanceof SatisfyMethod ? new SatisfyMethod(condition) : condition));
  }
}

/**
 * @inheritDoc iClaimDetails
 * @category API Requests / Responses
 */
export class ClaimDetails<T extends NumberType> extends BaseNumberTypeClass<ClaimDetails<T>> implements iClaimDetails<T> {
  claimId: string;
  plugins: IntegrationPluginDetails<ClaimIntegrationPluginType>[];
  manualDistribution?: boolean;
  approach?: string;
  seedCode?: string | undefined;
  metadata?: Metadata<T> | undefined;
  assignMethod?: string | undefined;
  satisfyMethod?: SatisfyMethod;
  lastUpdated?: T | undefined;
  version: T;
  collectionId?: CollectionId;
  standaloneClaim?: boolean;
  rewards?: ClaimReward<T>[];
  estimatedCost?: string;
  estimatedTime?: string;
  showInSearchResults?: boolean;
  categories?: string[];
  trackerDetails?: ChallengeTrackerIdDetails<T>;
  createdBy?: BitBadgesAddress;
  managedBy?: BitBadgesAddress;
  _includesPrivateParams: boolean;
  _templateInfo?: {
    supportedApproaches?: string[];
    pluginId?: string;
    completedTemplateStep?: boolean;
  };
  cachePolicy?: ClaimCachePolicy<T>;

  constructor(data: iClaimDetails<T>) {
    super();
    this._templateInfo = data._templateInfo;
    this._includesPrivateParams = data._includesPrivateParams;
    this.claimId = data.claimId;
    this.plugins = data.plugins;
    this.manualDistribution = data.manualDistribution;
    this.approach = data.approach;
    this.seedCode = data.seedCode;
    this.metadata = data.metadata ? new Metadata(data.metadata) : undefined;
    this.assignMethod = data.assignMethod;
    this.lastUpdated = data.lastUpdated;
    this.version = data.version;
    this.collectionId = data.collectionId;
    this.standaloneClaim = data.standaloneClaim;
    this.rewards = data.rewards?.map((reward) => new ClaimReward(reward));
    this.estimatedCost = data.estimatedCost;
    this.estimatedTime = data.estimatedTime;
    this.showInSearchResults = data.showInSearchResults;
    this.categories = data.categories;
    this.satisfyMethod = data.satisfyMethod ? new SatisfyMethod(data.satisfyMethod) : undefined;
    this.trackerDetails = data.trackerDetails ? new ChallengeTrackerIdDetails(data.trackerDetails) : undefined;
    this.createdBy = data.createdBy;
    this.managedBy = data.managedBy;
    this.cachePolicy = data.cachePolicy ? new ClaimCachePolicy(data.cachePolicy) : undefined;
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): ClaimDetails<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ClaimDetails<U>;
  }

  getNumberFieldNames(): string[] {
    return ['lastUpdated', 'version'];
  }
}

/**
 * UserOutgoingApproval defines the rules for the approval of an outgoing transfer from a user.
 *
 * @category Approvals / Transferability
 */
export class UserOutgoingApproval<T extends NumberType> extends BaseNumberTypeClass<UserOutgoingApproval<T>> implements iUserOutgoingApproval<T> {
  toListId: string;
  initiatedByListId: string;
  transferTimes: UintRangeArray<T>;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;
  approvalId: string;
  uri?: string;
  customData?: string;
  approvalCriteria?: OutgoingApprovalCriteria<T>;
  version: T;

  constructor(msg: iUserOutgoingApproval<T>) {
    super();
    this.toListId = msg.toListId;
    this.initiatedByListId = msg.initiatedByListId;
    this.transferTimes = UintRangeArray.From(msg.transferTimes);
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.ownershipTimes = UintRangeArray.From(msg.ownershipTimes);
    this.approvalId = msg.approvalId;
    this.uri = msg.uri;
    this.customData = msg.customData;
    this.approvalCriteria = msg.approvalCriteria ? new OutgoingApprovalCriteria(msg.approvalCriteria) : undefined;
    this.version = msg.version;
  }

  getNumberFieldNames(): string[] {
    return ['version'];
  }

  clone(): UserOutgoingApproval<T> {
    if (this.constructor !== UserOutgoingApproval) return super.clone();
    const out = Object.create(UserOutgoingApproval.prototype) as UserOutgoingApproval<T>;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.approvalCriteria = this.approvalCriteria
      ? this.approvalCriteria.constructor === OutgoingApprovalCriteria
        ? this.approvalCriteria.clone()
        : new OutgoingApprovalCriteria(deepCopyPrimitives(this.approvalCriteria))
      : undefined;
    out.version = this.version;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserOutgoingApproval<U> {
    if (this.constructor !== UserOutgoingApproval || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserOutgoingApproval<U>;
    }
    const out = Object.create(UserOutgoingApproval.prototype) as UserOutgoingApproval<U>;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes =
      this.transferTimes?.constructor === UintRangeArray
        ? this.transferTimes.convert(convertFunction)
        : UintRangeArray.From(this.transferTimes).convert(convertFunction);
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.ownershipTimes =
      this.ownershipTimes?.constructor === UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.approvalCriteria = this.approvalCriteria
      ? (this.approvalCriteria.constructor === OutgoingApprovalCriteria
          ? this.approvalCriteria
          : new OutgoingApprovalCriteria(this.approvalCriteria)
        ).convert(convertFunction)
      : undefined;
    const v = this.version;
    const vt = typeof v;
    out.version = vt === 'bigint' || vt === 'number' || vt === 'string' ? convertFunction(v) : (undefined as unknown as U);
    return out;
  }

  toProto(): prototokenization.UserOutgoingApproval {
    return new prototokenization.UserOutgoingApproval({
      ...(this.convert(Stringify) as any),
      approvalCriteria: this.approvalCriteria?.toProto()
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserOutgoingApproval<U> {
    return UserOutgoingApproval.fromProto(prototokenization.UserOutgoingApproval.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserOutgoingApproval<U> {
    return UserOutgoingApproval.fromProto(prototokenization.UserOutgoingApproval.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.UserOutgoingApproval, convertFunction: (item: NumberType) => U): UserOutgoingApproval<U> {
    return new UserOutgoingApproval<U>({
      toListId: item.toListId,
      initiatedByListId: item.initiatedByListId,
      transferTimes: item.transferTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      tokenIds: item.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      ownershipTimes: item.ownershipTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      approvalId: item.approvalId,
      uri: item.uri,
      customData: item.customData,
      approvalCriteria: item.approvalCriteria ? OutgoingApprovalCriteria.fromProto(item.approvalCriteria, convertFunction) : undefined,
      version: convertFunction(item.version)
    });
  }

  toBech32Addresses(prefix: string): UserOutgoingApproval<T> {
    return new UserOutgoingApproval({
      ...this,
      toListId: convertListIdToBech32(this.toListId, prefix),
      initiatedByListId: convertListIdToBech32(this.initiatedByListId, prefix),
      approvalCriteria: this.approvalCriteria?.toBech32Addresses(prefix)
    });
  }

  castToCollectionTransfer(fromListId: string): CollectionApproval<T> {
    return new CollectionApproval({
      ...this,
      fromListId,
      approvalCriteria: this.approvalCriteria?.castToCollectionApprovalCriteria()
    });
  }
}

/**
 * OutgoingApprovalCriteria represents the details of an outgoing approval.
 *
 * @category Approvals / Transferability
 */
export class OutgoingApprovalCriteria<T extends NumberType>
  extends BaseNumberTypeClass<OutgoingApprovalCriteria<T>>
  implements iOutgoingApprovalCriteria<T>
{
  merkleChallenges?: MerkleChallenge<T>[];
  mustOwnTokens?: MustOwnTokens<T>[];
  predeterminedBalances?: PredeterminedBalances<T>;
  approvalAmounts?: ApprovalAmounts<T>;
  maxNumTransfers?: MaxNumTransfers<T>;
  autoDeletionOptions?: AutoDeletionOptions<T>;

  requireToEqualsInitiatedBy?: boolean;
  requireToDoesNotEqualInitiatedBy?: boolean;
  coinTransfers?: CoinTransfer<T>[] | undefined;
  dynamicStoreChallenges?: DynamicStoreChallenge<T>[];
  ethSignatureChallenges?: ETHSignatureChallenge[];
  recipientChecks?: AddressChecks;
  initiatorChecks?: AddressChecks;
  altTimeChecks?: AltTimeChecks<T>;
  mustPrioritize?: boolean;
  votingChallenges?: VotingChallenge<T>[];
  evmQueryChallenges?: EVMQueryChallenge<T>[];

  constructor(msg: iOutgoingApprovalCriteria<T>) {
    super();
    this.merkleChallenges = msg.merkleChallenges?.map((x) => new MerkleChallenge(x));
    this.mustOwnTokens = msg.mustOwnTokens?.map((x) => new MustOwnTokens(x));
    this.predeterminedBalances = msg.predeterminedBalances ? new PredeterminedBalances(msg.predeterminedBalances) : undefined;
    this.approvalAmounts = msg.approvalAmounts ? new ApprovalAmounts(msg.approvalAmounts) : undefined;
    this.maxNumTransfers = msg.maxNumTransfers ? new MaxNumTransfers(msg.maxNumTransfers) : undefined;
    this.requireToEqualsInitiatedBy = msg.requireToEqualsInitiatedBy;
    this.requireToDoesNotEqualInitiatedBy = msg.requireToDoesNotEqualInitiatedBy;
    this.autoDeletionOptions = msg.autoDeletionOptions ? new AutoDeletionOptions(msg.autoDeletionOptions) : undefined;
    this.coinTransfers = msg.coinTransfers ? msg.coinTransfers.map((x) => new CoinTransfer(x)) : undefined;
    this.dynamicStoreChallenges = msg.dynamicStoreChallenges?.map((x) => new DynamicStoreChallenge(x));
    this.ethSignatureChallenges = msg.ethSignatureChallenges?.map((x) => new ETHSignatureChallenge(x));
    this.recipientChecks = msg.recipientChecks ? new AddressChecks(msg.recipientChecks) : undefined;
    this.initiatorChecks = msg.initiatorChecks ? new AddressChecks(msg.initiatorChecks) : undefined;
    this.altTimeChecks = msg.altTimeChecks ? new AltTimeChecks(msg.altTimeChecks) : undefined;
    this.mustPrioritize = msg.mustPrioritize;
    this.votingChallenges = msg.votingChallenges?.map((x) => new VotingChallenge(x));
    this.evmQueryChallenges = msg.evmQueryChallenges?.map((x) => new EVMQueryChallenge(x));
  }

  clone(): OutgoingApprovalCriteria<T> {
    if (this.constructor !== OutgoingApprovalCriteria) return super.clone();
    const out = Object.create(OutgoingApprovalCriteria.prototype) as OutgoingApprovalCriteria<T>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallenge ? x.clone() : new MerkleChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x.clone() : new MustOwnTokens(deepCopyPrimitives(x))))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? this.predeterminedBalances.constructor === PredeterminedBalances
        ? this.predeterminedBalances.clone()
        : new PredeterminedBalances(deepCopyPrimitives(this.predeterminedBalances))
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? this.approvalAmounts.constructor === ApprovalAmounts
        ? this.approvalAmounts.clone()
        : new ApprovalAmounts(deepCopyPrimitives(this.approvalAmounts))
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? this.maxNumTransfers.constructor === MaxNumTransfers
        ? this.maxNumTransfers.clone()
        : new MaxNumTransfers(deepCopyPrimitives(this.maxNumTransfers))
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? this.autoDeletionOptions.constructor === AutoDeletionOptions
        ? this.autoDeletionOptions.clone()
        : new AutoDeletionOptions(deepCopyPrimitives(this.autoDeletionOptions))
      : undefined;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x.clone() : new CoinTransfer(deepCopyPrimitives(x))))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) =>
          x?.constructor === DynamicStoreChallenge ? x.clone() : new DynamicStoreChallenge(deepCopyPrimitives(x))
        )
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) =>
          x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))
        )
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.recipientChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? this.altTimeChecks.constructor === AltTimeChecks
        ? this.altTimeChecks.clone()
        : new AltTimeChecks(deepCopyPrimitives(this.altTimeChecks))
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x.clone() : new VotingChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((x) => (x?.constructor === EVMQueryChallenge ? x.clone() : new EVMQueryChallenge(deepCopyPrimitives(x))))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): OutgoingApprovalCriteria<U> {
    if (this.constructor !== OutgoingApprovalCriteria || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as OutgoingApprovalCriteria<U>;
    }
    const out = Object.create(OutgoingApprovalCriteria.prototype) as OutgoingApprovalCriteria<U>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallenge ? x : new MerkleChallenge(x)).convert(convertFunction))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x : new MustOwnTokens(x)).convert(convertFunction))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? (this.predeterminedBalances.constructor === PredeterminedBalances
          ? this.predeterminedBalances
          : new PredeterminedBalances(this.predeterminedBalances)
        ).convert(convertFunction)
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? (this.approvalAmounts.constructor === ApprovalAmounts ? this.approvalAmounts : new ApprovalAmounts(this.approvalAmounts)).convert(
          convertFunction
        )
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? (this.maxNumTransfers.constructor === MaxNumTransfers ? this.maxNumTransfers : new MaxNumTransfers(this.maxNumTransfers)).convert(
          convertFunction
        )
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? (this.autoDeletionOptions.constructor === AutoDeletionOptions
          ? this.autoDeletionOptions
          : new AutoDeletionOptions(this.autoDeletionOptions)
        ).convert(convertFunction)
      : undefined;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x : new CoinTransfer(x)).convert(convertFunction))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x : new DynamicStoreChallenge(x)).convert(convertFunction))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(x)))
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(this.recipientChecks)
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(this.initiatorChecks)
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? (this.altTimeChecks.constructor === AltTimeChecks ? this.altTimeChecks : new AltTimeChecks(this.altTimeChecks)).convert(convertFunction)
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x : new VotingChallenge(x)).convert(convertFunction))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((x) => (x?.constructor === EVMQueryChallenge ? x : new EVMQueryChallenge(x)).convert(convertFunction))
      : undefined;
    return out;
  }

  toProto(): prototokenization.OutgoingApprovalCriteria {
    const converted = this.convert(Stringify) as any;
    return new prototokenization.OutgoingApprovalCriteria({
      ...converted,
      merkleChallenges: this.merkleChallenges?.map((x) => x.toProto()),
      ethSignatureChallenges: this.ethSignatureChallenges?.map((x) => x.toProto()),
      votingChallenges: this.votingChallenges?.map((x) => x.toProto()),
      evmQueryChallenges: this.evmQueryChallenges?.map((x) => x.toProto())
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): OutgoingApprovalCriteria<U> {
    return OutgoingApprovalCriteria.fromProto(prototokenization.OutgoingApprovalCriteria.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): OutgoingApprovalCriteria<U> {
    return OutgoingApprovalCriteria.fromProto(prototokenization.OutgoingApprovalCriteria.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.OutgoingApprovalCriteria,
    convertFunction: (item: NumberType) => U
  ): OutgoingApprovalCriteria<U> {
    return new OutgoingApprovalCriteria<U>({
      merkleChallenges: item.merkleChallenges.map((x) => MerkleChallenge.fromProto(x, convertFunction)),
      mustOwnTokens: item.mustOwnTokens.map((x) => MustOwnTokens.fromProto(x, convertFunction)),
      predeterminedBalances: item.predeterminedBalances ? PredeterminedBalances.fromProto(item.predeterminedBalances, convertFunction) : undefined,
      approvalAmounts: item.approvalAmounts ? ApprovalAmounts.fromProto(item.approvalAmounts, convertFunction) : undefined,
      maxNumTransfers: item.maxNumTransfers ? MaxNumTransfers.fromProto(item.maxNumTransfers, convertFunction) : undefined,
      autoDeletionOptions: item.autoDeletionOptions ? AutoDeletionOptions.fromProto(item.autoDeletionOptions, convertFunction) : undefined,
      requireToEqualsInitiatedBy: item.requireToEqualsInitiatedBy,
      requireToDoesNotEqualInitiatedBy: item.requireToDoesNotEqualInitiatedBy,
      coinTransfers: item.coinTransfers ? item.coinTransfers.map((x) => CoinTransfer.fromProto(x, convertFunction)) : undefined,
      dynamicStoreChallenges: item.dynamicStoreChallenges
        ? item.dynamicStoreChallenges.map((x) => DynamicStoreChallenge.fromProto(x, convertFunction))
        : undefined,
      ethSignatureChallenges: item.ethSignatureChallenges ? item.ethSignatureChallenges.map((x) => ETHSignatureChallenge.fromProto(x)) : undefined,
      recipientChecks: item.recipientChecks ? AddressChecks.fromProto(item.recipientChecks) : undefined,
      initiatorChecks: item.initiatorChecks ? AddressChecks.fromProto(item.initiatorChecks) : undefined,
      altTimeChecks: item.altTimeChecks ? AltTimeChecks.fromProto(item.altTimeChecks, convertFunction) : undefined,
      mustPrioritize: item.mustPrioritize,
      votingChallenges: item.votingChallenges ? item.votingChallenges.map((x) => VotingChallenge.fromProto(x, convertFunction)) : undefined,
      evmQueryChallenges: item.evmQueryChallenges ? item.evmQueryChallenges.map((x) => EVMQueryChallenge.fromProto(x, convertFunction)) : undefined
    });
  }

  castToCollectionApprovalCriteria(): ApprovalCriteria<T> {
    return new ApprovalCriteria({
      predeterminedBalances: this.predeterminedBalances,
      approvalAmounts: this.approvalAmounts,
      maxNumTransfers: this.maxNumTransfers,
      autoDeletionOptions: this.autoDeletionOptions,
      requireToEqualsInitiatedBy: this.requireToEqualsInitiatedBy,
      requireToDoesNotEqualInitiatedBy: this.requireToDoesNotEqualInitiatedBy,
      merkleChallenges: this.merkleChallenges,
      mustOwnTokens: this.mustOwnTokens,
      coinTransfers: this.coinTransfers,
      dynamicStoreChallenges: this.dynamicStoreChallenges,
      ethSignatureChallenges: this.ethSignatureChallenges,
      recipientChecks: this.recipientChecks,
      initiatorChecks: this.initiatorChecks,
      altTimeChecks: this.altTimeChecks,
      mustPrioritize: this.mustPrioritize,
      votingChallenges: this.votingChallenges,
      evmQueryChallenges: this.evmQueryChallenges,

      requireFromEqualsInitiatedBy: false,
      requireFromDoesNotEqualInitiatedBy: false,
      overridesFromOutgoingApprovals: false,
      overridesToIncomingApprovals: false
    });
  }

  toBech32Addresses(prefix: string): OutgoingApprovalCriteria<T> {
    return new OutgoingApprovalCriteria({
      ...this,
      coinTransfers: this.coinTransfers?.map((x) => x.toBech32Addresses(prefix))
    });
  }
}

/**
 * PredeterminedBalances represents the predetermined balances for an approval.
 * This allows you to define an approval where Transfer A happens first, then Transfer B, then Transfer C, etc.
 * The order of the transfers is defined by the orderCalculationMethod. The order number 0 represents the first transfer, 1 represents the second transfer, etc.
 *
 * IMPORTANT: if the balances of the transfer do not exactly match the predetermined balances, then the transfer will fail.
 *
 * @category Approvals / Transferability
 */
export class PredeterminedBalances<T extends NumberType> extends BaseNumberTypeClass<PredeterminedBalances<T>> implements iPredeterminedBalances<T> {
  manualBalances: ManualBalances<T>[];
  incrementedBalances: IncrementedBalances<T>;
  orderCalculationMethod: PredeterminedOrderCalculationMethod;

  constructor(msg?: Partial<iPredeterminedBalances<T>> | null) {
    super();
    this.manualBalances = (msg?.manualBalances ?? []).map((x) => new ManualBalances(x));
    this.incrementedBalances = new IncrementedBalances(msg?.incrementedBalances);
    this.orderCalculationMethod = new PredeterminedOrderCalculationMethod(msg?.orderCalculationMethod);
  }

  clone(): PredeterminedBalances<T> {
    if (this.constructor !== PredeterminedBalances) return super.clone();
    const out = Object.create(PredeterminedBalances.prototype) as PredeterminedBalances<T>;
    out.manualBalances = Array.isArray(this.manualBalances)
      ? this.manualBalances.map((x) => (x?.constructor === ManualBalances ? x.clone() : new ManualBalances(deepCopyPrimitives(x))))
      : [];
    out.incrementedBalances =
      this.incrementedBalances?.constructor === IncrementedBalances
        ? this.incrementedBalances.clone()
        : new IncrementedBalances(deepCopyPrimitives(this.incrementedBalances));
    out.orderCalculationMethod =
      this.orderCalculationMethod?.constructor === PredeterminedOrderCalculationMethod
        ? this.orderCalculationMethod.clone()
        : new PredeterminedOrderCalculationMethod(deepCopyPrimitives(this.orderCalculationMethod));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PredeterminedBalances<U> {
    if (this.constructor !== PredeterminedBalances || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PredeterminedBalances<U>;
    }
    const out = Object.create(PredeterminedBalances.prototype) as PredeterminedBalances<U>;
    out.manualBalances = Array.isArray(this.manualBalances)
      ? this.manualBalances.map((x) => (x?.constructor === ManualBalances ? x : new ManualBalances(x)).convert(convertFunction))
      : [];
    out.incrementedBalances = this.incrementedBalances
      ? (this.incrementedBalances.constructor === IncrementedBalances
          ? this.incrementedBalances
          : new IncrementedBalances(this.incrementedBalances)
        ).convert(convertFunction)
      : new IncrementedBalances<U>(undefined);
    out.orderCalculationMethod = this.orderCalculationMethod
      ? this.orderCalculationMethod.constructor === PredeterminedOrderCalculationMethod
        ? this.orderCalculationMethod.clone()
        : new PredeterminedOrderCalculationMethod(this.orderCalculationMethod)
      : new PredeterminedOrderCalculationMethod(undefined);
    return out;
  }

  toProto(): prototokenization.PredeterminedBalances {
    return new prototokenization.PredeterminedBalances(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): PredeterminedBalances<U> {
    return PredeterminedBalances.fromProto(prototokenization.PredeterminedBalances.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): PredeterminedBalances<U> {
    return PredeterminedBalances.fromProto(prototokenization.PredeterminedBalances.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.PredeterminedBalances,
    convertFunction: (item: NumberType) => U
  ): PredeterminedBalances<U> {
    return new PredeterminedBalances<U>({
      manualBalances: item.manualBalances.map((x) => ManualBalances.fromProto(x, convertFunction)),
      incrementedBalances: item.incrementedBalances
        ? IncrementedBalances.fromProto(item.incrementedBalances, convertFunction)
        : new IncrementedBalances({
            startBalances: [],
            incrementTokenIdsBy: convertFunction(0),
            incrementOwnershipTimesBy: convertFunction(0),
            durationFromTimestamp: convertFunction(0),
            allowOverrideTimestamp: false,
            recurringOwnershipTimes: new RecurringOwnershipTimes({ startTime: 0n, intervalLength: 0n, chargePeriodLength: 0n }).convert(
              convertFunction
            ),
            allowOverrideWithAnyValidToken: false,
            allowAmountScaling: false,
            maxScalingMultiplier: convertFunction(0)
          }),
      orderCalculationMethod: item.orderCalculationMethod
        ? PredeterminedOrderCalculationMethod.fromProto(item.orderCalculationMethod)
        : new PredeterminedOrderCalculationMethod({
            useOverallNumTransfers: false,
            usePerFromAddressNumTransfers: false,
            usePerToAddressNumTransfers: false,
            usePerInitiatedByAddressNumTransfers: false,
            useMerkleChallengeLeafIndex: false,
            challengeTrackerId: ''
          })
    });
  }
}

/**
 * ManualBalances represents predetermined manually specified balances for transfers of an approval with predetermined balances.
 *
 * @category Approvals / Transferability
 */
export class ManualBalances<T extends NumberType> extends BaseNumberTypeClass<ManualBalances<T>> implements iManualBalances<T> {
  /** The list of balances for each transfer. Order number corresponds to the index of the balance in the array. */
  balances: BalanceArray<T>;

  constructor(msg?: Partial<iManualBalances<T>> | null) {
    super();
    this.balances = BalanceArray.From(msg?.balances ?? []);
  }

  clone(): ManualBalances<T> {
    if (this.constructor !== ManualBalances) return super.clone();
    const out = Object.create(ManualBalances.prototype) as ManualBalances<T>;
    out.balances = this.balances?.constructor === BalanceArray ? this.balances.clone() : BalanceArray.From(this.balances ?? []);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ManualBalances<U> {
    if (this.constructor !== ManualBalances || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ManualBalances<U>;
    }
    const out = Object.create(ManualBalances.prototype) as ManualBalances<U>;
    out.balances =
      this.balances?.constructor === BalanceArray
        ? this.balances.convert(convertFunction)
        : BalanceArray.From(this.balances ?? []).convert(convertFunction);
    return out;
  }

  toProto(): prototokenization.ManualBalances {
    return new prototokenization.ManualBalances(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ManualBalances<U> {
    return ManualBalances.fromProto(prototokenization.ManualBalances.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ManualBalances<U> {
    return ManualBalances.fromProto(prototokenization.ManualBalances.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.ManualBalances, convertFunction: (item: NumberType) => U): ManualBalances<U> {
    return new ManualBalances<U>({
      balances: item.balances.map((x) => Balance.fromProto(x, convertFunction))
    });
  }
}

/**
 * RecurringOwnershipTimes represents the recurring ownership times for an approval.
 *
 * @category Approvals / Transferability
 */
export class RecurringOwnershipTimes<T extends NumberType>
  extends BaseNumberTypeClass<RecurringOwnershipTimes<T>>
  implements iRecurringOwnershipTimes<T>
{
  startTime: T;
  intervalLength: T;
  chargePeriodLength: T;

  constructor(msg?: Partial<iRecurringOwnershipTimes<T>> | null) {
    super();
    const sample = msg?.startTime ?? msg?.intervalLength ?? msg?.chargePeriodLength;
    const zero = (sample !== undefined ? getConverterFunction(sample)(0) : '0') as T;
    this.startTime = msg?.startTime ?? zero;
    this.intervalLength = msg?.intervalLength ?? zero;
    this.chargePeriodLength = msg?.chargePeriodLength ?? zero;
  }

  getNumberFieldNames(): string[] {
    return ['startTime', 'intervalLength', 'chargePeriodLength'];
  }

  clone(): RecurringOwnershipTimes<T> {
    if (this.constructor !== RecurringOwnershipTimes) return super.clone();
    if (this.startTime != null && this.intervalLength != null && this.chargePeriodLength != null) {
      const out = Object.create(RecurringOwnershipTimes.prototype) as RecurringOwnershipTimes<T>;
      out.startTime = this.startTime;
      out.intervalLength = this.intervalLength;
      out.chargePeriodLength = this.chargePeriodLength;
      return out;
    }
    return new RecurringOwnershipTimes<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): RecurringOwnershipTimes<U> {
    if (this.constructor !== RecurringOwnershipTimes || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as RecurringOwnershipTimes<U>;
    }
    const isNum = (v: unknown) => typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string';
    if (isNum(this.startTime) && isNum(this.intervalLength) && isNum(this.chargePeriodLength)) {
      const out = Object.create(RecurringOwnershipTimes.prototype) as RecurringOwnershipTimes<U>;
      out.startTime = convertFunction(this.startTime);
      out.intervalLength = convertFunction(this.intervalLength);
      out.chargePeriodLength = convertFunction(this.chargePeriodLength);
      return out;
    }
    return new RecurringOwnershipTimes<U>({
      startTime: isNum(this.startTime) ? convertFunction(this.startTime) : undefined,
      intervalLength: isNum(this.intervalLength) ? convertFunction(this.intervalLength) : undefined,
      chargePeriodLength: isNum(this.chargePeriodLength) ? convertFunction(this.chargePeriodLength) : undefined
    });
  }

  toProto(): prototokenization.RecurringOwnershipTimes {
    return new prototokenization.RecurringOwnershipTimes(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): RecurringOwnershipTimes<U> {
    return RecurringOwnershipTimes.fromProto(prototokenization.RecurringOwnershipTimes.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): RecurringOwnershipTimes<U> {
    return RecurringOwnershipTimes.fromProto(prototokenization.RecurringOwnershipTimes.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.RecurringOwnershipTimes,
    convertFunction: (item: NumberType) => U
  ): RecurringOwnershipTimes<U> {
    return new RecurringOwnershipTimes<U>({
      startTime: convertFunction(item.startTime),
      intervalLength: convertFunction(item.intervalLength),
      chargePeriodLength: convertFunction(item.chargePeriodLength)
    });
  }
}

/**
 * IncrementedBalances represents predetermined incremented balances for transfers of an approval.
 * You can define a starting balance and increment the token IDs and owned times by a certain amount.
 *
 * @category Approvals / Transferability
 */
export class IncrementedBalances<T extends NumberType> extends BaseNumberTypeClass<IncrementedBalances<T>> implements iIncrementedBalances<T> {
  startBalances: BalanceArray<T>;
  incrementTokenIdsBy: T;
  incrementOwnershipTimesBy: T;
  durationFromTimestamp: T;
  allowOverrideTimestamp: boolean;
  recurringOwnershipTimes: RecurringOwnershipTimes<T>;
  allowOverrideWithAnyValidToken: boolean;
  allowAmountScaling: boolean;
  maxScalingMultiplier: T;

  constructor(
    msg?:
      | (Omit<Partial<iIncrementedBalances<T>>, 'recurringOwnershipTimes'> & {
          recurringOwnershipTimes?: Partial<iRecurringOwnershipTimes<T>> | null;
        })
      | null
  ) {
    super();
    const sample =
      msg?.incrementTokenIdsBy ??
      msg?.incrementOwnershipTimesBy ??
      msg?.durationFromTimestamp ??
      msg?.maxScalingMultiplier ??
      msg?.recurringOwnershipTimes?.startTime ??
      msg?.recurringOwnershipTimes?.intervalLength ??
      msg?.recurringOwnershipTimes?.chargePeriodLength ??
      msg?.startBalances?.[0]?.amount;
    const zero = (sample !== undefined ? getConverterFunction(sample)(0) : '0') as T;
    this.startBalances = BalanceArray.From(msg?.startBalances ?? []);
    this.incrementTokenIdsBy = msg?.incrementTokenIdsBy ?? zero;
    this.incrementOwnershipTimesBy = msg?.incrementOwnershipTimesBy ?? zero;
    this.durationFromTimestamp = msg?.durationFromTimestamp ?? zero;
    this.allowOverrideTimestamp = msg?.allowOverrideTimestamp ?? false;
    this.recurringOwnershipTimes = new RecurringOwnershipTimes({
      startTime: msg?.recurringOwnershipTimes?.startTime ?? zero,
      intervalLength: msg?.recurringOwnershipTimes?.intervalLength ?? zero,
      chargePeriodLength: msg?.recurringOwnershipTimes?.chargePeriodLength ?? zero
    });
    this.allowOverrideWithAnyValidToken = msg?.allowOverrideWithAnyValidToken ?? false;
    this.allowAmountScaling = msg?.allowAmountScaling ?? false;
    this.maxScalingMultiplier = msg?.maxScalingMultiplier ?? zero;
  }

  getNumberFieldNames(): string[] {
    return ['incrementTokenIdsBy', 'incrementOwnershipTimesBy', 'durationFromTimestamp', 'maxScalingMultiplier'];
  }

  clone(): IncrementedBalances<T> {
    if (this.constructor !== IncrementedBalances) return super.clone();
    const rot = this.recurringOwnershipTimes;
    if (
      rot?.constructor === RecurringOwnershipTimes &&
      this.incrementTokenIdsBy != null &&
      this.incrementOwnershipTimesBy != null &&
      this.durationFromTimestamp != null &&
      this.maxScalingMultiplier != null
    ) {
      const out = Object.create(IncrementedBalances.prototype) as IncrementedBalances<T>;
      out.startBalances = this.startBalances?.constructor === BalanceArray ? this.startBalances.clone() : BalanceArray.From(this.startBalances ?? []);
      out.incrementTokenIdsBy = this.incrementTokenIdsBy;
      out.incrementOwnershipTimesBy = this.incrementOwnershipTimesBy;
      out.durationFromTimestamp = this.durationFromTimestamp;
      out.allowOverrideTimestamp = this.allowOverrideTimestamp;
      out.recurringOwnershipTimes = rot.clone();
      out.allowOverrideWithAnyValidToken = this.allowOverrideWithAnyValidToken;
      out.allowAmountScaling = this.allowAmountScaling;
      out.maxScalingMultiplier = this.maxScalingMultiplier;
      return out;
    }
    return new IncrementedBalances<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): IncrementedBalances<U> {
    if (this.constructor !== IncrementedBalances || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as IncrementedBalances<U>;
    }
    const out = Object.create(IncrementedBalances.prototype) as IncrementedBalances<U>;
    out.startBalances =
      this.startBalances?.constructor === BalanceArray
        ? this.startBalances.convert(convertFunction)
        : BalanceArray.From(this.startBalances ?? []).convert(convertFunction);
    out.incrementTokenIdsBy = convertFunction(this.incrementTokenIdsBy);
    out.incrementOwnershipTimesBy = convertFunction(this.incrementOwnershipTimesBy);
    out.durationFromTimestamp = convertFunction(this.durationFromTimestamp);
    out.allowOverrideTimestamp = this.allowOverrideTimestamp;
    out.recurringOwnershipTimes = (
      this.recurringOwnershipTimes?.constructor === RecurringOwnershipTimes
        ? this.recurringOwnershipTimes
        : new RecurringOwnershipTimes(this.recurringOwnershipTimes)
    ).convert(convertFunction);
    out.allowOverrideWithAnyValidToken = this.allowOverrideWithAnyValidToken;
    out.allowAmountScaling = this.allowAmountScaling;
    out.maxScalingMultiplier = convertFunction(this.maxScalingMultiplier ?? ('0' as T));
    return out;
  }

  toProto(): prototokenization.IncrementedBalances {
    return new prototokenization.IncrementedBalances(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): IncrementedBalances<U> {
    return IncrementedBalances.fromProto(prototokenization.IncrementedBalances.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): IncrementedBalances<U> {
    return IncrementedBalances.fromProto(prototokenization.IncrementedBalances.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.IncrementedBalances, convertFunction: (item: NumberType) => U): IncrementedBalances<U> {
    return new IncrementedBalances<U>({
      startBalances: item.startBalances.map((x) => Balance.fromProto(x, convertFunction)),
      incrementTokenIdsBy: convertFunction(item.incrementTokenIdsBy),
      incrementOwnershipTimesBy: convertFunction(item.incrementOwnershipTimesBy),
      durationFromTimestamp: convertFunction(item.durationFromTimestamp),
      allowOverrideTimestamp: item.allowOverrideTimestamp,
      allowOverrideWithAnyValidToken: item.allowOverrideWithAnyValidToken,
      allowAmountScaling: item.allowAmountScaling,
      maxScalingMultiplier: convertFunction(item.maxScalingMultiplier ?? '0'),
      recurringOwnershipTimes: item.recurringOwnershipTimes
        ? new RecurringOwnershipTimes(item.recurringOwnershipTimes).convert(convertFunction)
        : new RecurringOwnershipTimes({ startTime: 0n, intervalLength: 0n, chargePeriodLength: 0n }).convert(convertFunction)
    });
  }
}

/**
 * PredeterminedOrderCalculationMethod represents the order calculation method for the predetermined balances. Only one option can be set to true.
 * For manual balances, the order number corresponds to the index of the balance in the array.
 * For incremented balances, the order number corresponds to the number of times we increment.
 *
 * @category Approvals / Transferability
 */
export class PredeterminedOrderCalculationMethod
  extends CustomTypeClass<PredeterminedOrderCalculationMethod>
  implements iPredeterminedOrderCalculationMethod
{
  useOverallNumTransfers: boolean;
  usePerToAddressNumTransfers: boolean;
  usePerFromAddressNumTransfers: boolean;
  usePerInitiatedByAddressNumTransfers: boolean;
  useMerkleChallengeLeafIndex: boolean;
  challengeTrackerId: string;

  constructor(msg?: Partial<iPredeterminedOrderCalculationMethod> | null) {
    super();
    this.useOverallNumTransfers = msg?.useOverallNumTransfers ?? false;
    this.usePerToAddressNumTransfers = msg?.usePerToAddressNumTransfers ?? false;
    this.usePerFromAddressNumTransfers = msg?.usePerFromAddressNumTransfers ?? false;
    this.usePerInitiatedByAddressNumTransfers = msg?.usePerInitiatedByAddressNumTransfers ?? false;
    this.useMerkleChallengeLeafIndex = msg?.useMerkleChallengeLeafIndex ?? false;
    this.challengeTrackerId = msg?.challengeTrackerId ?? '';
  }

  clone(): PredeterminedOrderCalculationMethod {
    if (this.constructor !== PredeterminedOrderCalculationMethod) return super.clone();
    const out = Object.create(PredeterminedOrderCalculationMethod.prototype) as PredeterminedOrderCalculationMethod;
    out.useOverallNumTransfers = this.useOverallNumTransfers;
    out.usePerToAddressNumTransfers = this.usePerToAddressNumTransfers;
    out.usePerFromAddressNumTransfers = this.usePerFromAddressNumTransfers;
    out.usePerInitiatedByAddressNumTransfers = this.usePerInitiatedByAddressNumTransfers;
    out.useMerkleChallengeLeafIndex = this.useMerkleChallengeLeafIndex;
    out.challengeTrackerId = this.challengeTrackerId;
    return out;
  }

  toProto(): prototokenization.PredeterminedOrderCalculationMethod {
    return new prototokenization.PredeterminedOrderCalculationMethod(this.toJson());
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): PredeterminedOrderCalculationMethod {
    return PredeterminedOrderCalculationMethod.fromJson(jsonValue, options);
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): PredeterminedOrderCalculationMethod {
    return PredeterminedOrderCalculationMethod.fromJsonString(jsonString, options);
  }

  static fromProto(item: prototokenization.PredeterminedOrderCalculationMethod): PredeterminedOrderCalculationMethod {
    return new PredeterminedOrderCalculationMethod({
      useOverallNumTransfers: item.useOverallNumTransfers,
      usePerToAddressNumTransfers: item.usePerToAddressNumTransfers,
      usePerFromAddressNumTransfers: item.usePerFromAddressNumTransfers,
      usePerInitiatedByAddressNumTransfers: item.usePerInitiatedByAddressNumTransfers,
      useMerkleChallengeLeafIndex: item.useMerkleChallengeLeafIndex,
      challengeTrackerId: item.challengeTrackerId
    });
  }
}

/**
 * ApprovalAmounts represents the maximum approved amounts for the token IDs / ownership times of this approval.
 * Can be set to 0 to represent an unlimited amount is approved.
 * If set to non-zero value, we track the running tally of the amount approved for each token ID / ownership time.
 * Once it reaches the max, no more transfers are allowed.
 *
 * Note that we only track the approval amounts if the approval is defined and not unlimited. If it is unlimited, we do not tally.
 *
 * @category Approvals / Transferability
 */
export class ApprovalAmounts<T extends NumberType> extends BaseNumberTypeClass<ApprovalAmounts<T>> implements iApprovalAmounts<T> {
  overallApprovalAmount: T;
  perToAddressApprovalAmount: T;
  perFromAddressApprovalAmount: T;
  perInitiatedByAddressApprovalAmount: T;
  amountTrackerId: string;
  resetTimeIntervals: ResetTimeIntervals<T>;

  constructor(
    msg: Omit<iApprovalAmounts<T>, 'resetTimeIntervals'> & {
      resetTimeIntervals?: Partial<iResetTimeIntervals<T>> | null;
    }
  ) {
    super();
    const sample =
      msg.overallApprovalAmount ??
      msg.perToAddressApprovalAmount ??
      msg.perFromAddressApprovalAmount ??
      msg.perInitiatedByAddressApprovalAmount ??
      msg.resetTimeIntervals?.startTime ??
      msg.resetTimeIntervals?.intervalLength;
    const zero = (sample !== undefined ? getConverterFunction(sample)(0) : '0') as T;
    this.overallApprovalAmount = msg.overallApprovalAmount;
    this.perToAddressApprovalAmount = msg.perToAddressApprovalAmount;
    this.perFromAddressApprovalAmount = msg.perFromAddressApprovalAmount;
    this.perInitiatedByAddressApprovalAmount = msg.perInitiatedByAddressApprovalAmount;
    this.amountTrackerId = msg.amountTrackerId;
    this.resetTimeIntervals = new ResetTimeIntervals({
      startTime: msg.resetTimeIntervals?.startTime ?? zero,
      intervalLength: msg.resetTimeIntervals?.intervalLength ?? zero
    });
  }

  getNumberFieldNames(): string[] {
    return ['overallApprovalAmount', 'perToAddressApprovalAmount', 'perFromAddressApprovalAmount', 'perInitiatedByAddressApprovalAmount'];
  }

  clone(): ApprovalAmounts<T> {
    if (this.constructor !== ApprovalAmounts) return super.clone();
    const rti = this.resetTimeIntervals;
    if (rti?.constructor === ResetTimeIntervals && rti.startTime != null && rti.intervalLength != null) {
      const out = Object.create(ApprovalAmounts.prototype) as ApprovalAmounts<T>;
      out.overallApprovalAmount = this.overallApprovalAmount;
      out.perToAddressApprovalAmount = this.perToAddressApprovalAmount;
      out.perFromAddressApprovalAmount = this.perFromAddressApprovalAmount;
      out.perInitiatedByAddressApprovalAmount = this.perInitiatedByAddressApprovalAmount;
      out.amountTrackerId = this.amountTrackerId;
      out.resetTimeIntervals = rti.clone();
      return out;
    }
    return new ApprovalAmounts<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ApprovalAmounts<U> {
    if (this.constructor !== ApprovalAmounts || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalAmounts<U>;
    }
    const conv = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    return new ApprovalAmounts<U>({
      overallApprovalAmount: conv(this.overallApprovalAmount),
      perToAddressApprovalAmount: conv(this.perToAddressApprovalAmount),
      perFromAddressApprovalAmount: conv(this.perFromAddressApprovalAmount),
      perInitiatedByAddressApprovalAmount: conv(this.perInitiatedByAddressApprovalAmount),
      amountTrackerId: this.amountTrackerId,
      resetTimeIntervals: this.resetTimeIntervals
        ? {
            startTime: conv(this.resetTimeIntervals.startTime),
            intervalLength: conv(this.resetTimeIntervals.intervalLength)
          }
        : undefined
    });
  }

  toProto(): prototokenization.ApprovalAmounts {
    return new prototokenization.ApprovalAmounts(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ApprovalAmounts<U> {
    return ApprovalAmounts.fromProto(prototokenization.ApprovalAmounts.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ApprovalAmounts<U> {
    return ApprovalAmounts.fromProto(prototokenization.ApprovalAmounts.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.ApprovalAmounts, convertFunction: (item: NumberType) => U): ApprovalAmounts<U> {
    return new ApprovalAmounts<U>({
      overallApprovalAmount: convertFunction(item.overallApprovalAmount),
      perToAddressApprovalAmount: convertFunction(item.perToAddressApprovalAmount),
      perFromAddressApprovalAmount: convertFunction(item.perFromAddressApprovalAmount),
      perInitiatedByAddressApprovalAmount: convertFunction(item.perInitiatedByAddressApprovalAmount),
      amountTrackerId: item.amountTrackerId,
      resetTimeIntervals: item.resetTimeIntervals
        ? new ResetTimeIntervals(item.resetTimeIntervals).convert(convertFunction)
        : new ResetTimeIntervals({ startTime: 0n, intervalLength: 0n }).convert(convertFunction)
    });
  }
}

/**
 * ResetTimeIntervals represents the time intervals to reset the tracker at.
 *
 * @category Approvals / Transferability
 */
export class ResetTimeIntervals<T extends NumberType> extends BaseNumberTypeClass<ResetTimeIntervals<T>> implements iResetTimeIntervals<T> {
  startTime: T;
  intervalLength: T;

  constructor(msg?: Partial<iResetTimeIntervals<T>> | null) {
    super();
    const sample = msg?.startTime ?? msg?.intervalLength;
    const zero = (sample !== undefined ? getConverterFunction(sample)(0) : '0') as T;
    this.startTime = msg?.startTime ?? zero;
    this.intervalLength = msg?.intervalLength ?? zero;
  }

  getNumberFieldNames(): string[] {
    return ['startTime', 'intervalLength'];
  }

  clone(): ResetTimeIntervals<T> {
    if (this.constructor !== ResetTimeIntervals) return super.clone();
    if (this.startTime != null && this.intervalLength != null) {
      const out = Object.create(ResetTimeIntervals.prototype) as ResetTimeIntervals<T>;
      out.startTime = this.startTime;
      out.intervalLength = this.intervalLength;
      return out;
    }
    return new ResetTimeIntervals<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ResetTimeIntervals<U> {
    if (this.constructor !== ResetTimeIntervals || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ResetTimeIntervals<U>;
    }
    return new ResetTimeIntervals<U>({
      startTime:
        typeof this.startTime === 'bigint' || typeof this.startTime === 'number' || typeof this.startTime === 'string'
          ? convertFunction(this.startTime)
          : undefined,
      intervalLength:
        typeof this.intervalLength === 'bigint' || typeof this.intervalLength === 'number' || typeof this.intervalLength === 'string'
          ? convertFunction(this.intervalLength)
          : undefined
    });
  }

  toProto(): prototokenization.ResetTimeIntervals {
    return new prototokenization.ResetTimeIntervals(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ResetTimeIntervals<U> {
    return ResetTimeIntervals.fromProto(prototokenization.ResetTimeIntervals.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ResetTimeIntervals<U> {
    return ResetTimeIntervals.fromProto(prototokenization.ResetTimeIntervals.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.ResetTimeIntervals, convertFunction: (item: NumberType) => U): ResetTimeIntervals<U> {
    return new ResetTimeIntervals<U>({
      startTime: convertFunction(item.startTime),
      intervalLength: convertFunction(item.intervalLength)
    });
  }
}

/**
 * MaxNumTransfers represents the maximum number of transfers for the token IDs and ownershipTimes of this approval.
 *
 * Can be set to 0 to represent an unlimited number of transfers.
 * If set to non-zero value, we track the running tally of the number of transfers for each token ID / ownership time. Once it reaches the max, no more transfers are allowed.
 *
 * Note that we only track the max num transfers if a) the max num transfers here is defined and not unlimited OR b) we need it for calculating the predetermined balances order (i.e. useXYZNumTransfers is set in the PredeterminedOrderCalculationMethod).
 * Otherwise, we do not track the respective number of transfers
 *
 * @category Approvals / Transferability
 */
export class MaxNumTransfers<T extends NumberType> extends BaseNumberTypeClass<MaxNumTransfers<T>> implements iMaxNumTransfers<T> {
  overallMaxNumTransfers: T;
  perToAddressMaxNumTransfers: T;
  perFromAddressMaxNumTransfers: T;
  perInitiatedByAddressMaxNumTransfers: T;
  amountTrackerId: string;
  resetTimeIntervals: ResetTimeIntervals<T>;

  constructor(
    msg: Omit<iMaxNumTransfers<T>, 'resetTimeIntervals'> & {
      resetTimeIntervals?: Partial<iResetTimeIntervals<T>> | null;
    }
  ) {
    super();
    const sample =
      msg.overallMaxNumTransfers ??
      msg.perToAddressMaxNumTransfers ??
      msg.perFromAddressMaxNumTransfers ??
      msg.perInitiatedByAddressMaxNumTransfers ??
      msg.resetTimeIntervals?.startTime ??
      msg.resetTimeIntervals?.intervalLength;
    const zero = (sample !== undefined ? getConverterFunction(sample)(0) : '0') as T;
    this.overallMaxNumTransfers = msg.overallMaxNumTransfers;
    this.perToAddressMaxNumTransfers = msg.perToAddressMaxNumTransfers;
    this.perFromAddressMaxNumTransfers = msg.perFromAddressMaxNumTransfers;
    this.perInitiatedByAddressMaxNumTransfers = msg.perInitiatedByAddressMaxNumTransfers;
    this.amountTrackerId = msg.amountTrackerId;
    this.resetTimeIntervals = new ResetTimeIntervals({
      startTime: msg.resetTimeIntervals?.startTime ?? zero,
      intervalLength: msg.resetTimeIntervals?.intervalLength ?? zero
    });
  }

  getNumberFieldNames(): string[] {
    return ['overallMaxNumTransfers', 'perToAddressMaxNumTransfers', 'perFromAddressMaxNumTransfers', 'perInitiatedByAddressMaxNumTransfers'];
  }

  clone(): MaxNumTransfers<T> {
    if (this.constructor !== MaxNumTransfers) return super.clone();
    const rti = this.resetTimeIntervals;
    if (rti?.constructor === ResetTimeIntervals && rti.startTime != null && rti.intervalLength != null) {
      const out = Object.create(MaxNumTransfers.prototype) as MaxNumTransfers<T>;
      out.overallMaxNumTransfers = this.overallMaxNumTransfers;
      out.perToAddressMaxNumTransfers = this.perToAddressMaxNumTransfers;
      out.perFromAddressMaxNumTransfers = this.perFromAddressMaxNumTransfers;
      out.perInitiatedByAddressMaxNumTransfers = this.perInitiatedByAddressMaxNumTransfers;
      out.amountTrackerId = this.amountTrackerId;
      out.resetTimeIntervals = rti.clone();
      return out;
    }
    return new MaxNumTransfers<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): MaxNumTransfers<U> {
    if (this.constructor !== MaxNumTransfers || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as MaxNumTransfers<U>;
    }
    const conv = (v: any): U => (typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U));
    return new MaxNumTransfers<U>({
      overallMaxNumTransfers: conv(this.overallMaxNumTransfers),
      perToAddressMaxNumTransfers: conv(this.perToAddressMaxNumTransfers),
      perFromAddressMaxNumTransfers: conv(this.perFromAddressMaxNumTransfers),
      perInitiatedByAddressMaxNumTransfers: conv(this.perInitiatedByAddressMaxNumTransfers),
      amountTrackerId: this.amountTrackerId,
      resetTimeIntervals: this.resetTimeIntervals
        ? {
            startTime: conv(this.resetTimeIntervals.startTime),
            intervalLength: conv(this.resetTimeIntervals.intervalLength)
          }
        : undefined
    });
  }

  toProto(): prototokenization.MaxNumTransfers {
    return new prototokenization.MaxNumTransfers(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): MaxNumTransfers<U> {
    return MaxNumTransfers.fromProto(prototokenization.MaxNumTransfers.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): MaxNumTransfers<U> {
    return MaxNumTransfers.fromProto(prototokenization.MaxNumTransfers.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.MaxNumTransfers, convertFunction: (item: NumberType) => U): MaxNumTransfers<U> {
    return new MaxNumTransfers<U>({
      overallMaxNumTransfers: convertFunction(item.overallMaxNumTransfers),
      perToAddressMaxNumTransfers: convertFunction(item.perToAddressMaxNumTransfers),
      perFromAddressMaxNumTransfers: convertFunction(item.perFromAddressMaxNumTransfers),
      perInitiatedByAddressMaxNumTransfers: convertFunction(item.perInitiatedByAddressMaxNumTransfers),
      amountTrackerId: item.amountTrackerId,
      resetTimeIntervals: item.resetTimeIntervals
        ? new ResetTimeIntervals(item.resetTimeIntervals).convert(convertFunction)
        : new ResetTimeIntervals({ startTime: 0n, intervalLength: 0n }).convert(convertFunction)
    });
  }
}

/**
 * @category Approvals / Transferability
 */
export class AutoDeletionOptions<T extends NumberType> extends BaseNumberTypeClass<AutoDeletionOptions<T>> implements iAutoDeletionOptions {
  afterOneUse: boolean;
  afterOverallMaxNumTransfers: boolean;
  allowCounterpartyPurge: boolean;
  allowPurgeIfExpired: boolean;

  constructor(msg: iAutoDeletionOptions) {
    super();
    this.afterOneUse = msg.afterOneUse;
    this.afterOverallMaxNumTransfers = msg.afterOverallMaxNumTransfers;
    this.allowCounterpartyPurge = msg.allowCounterpartyPurge;
    this.allowPurgeIfExpired = msg.allowPurgeIfExpired;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): AutoDeletionOptions<T> {
    if (this.constructor !== AutoDeletionOptions) return super.clone();
    const out = Object.create(AutoDeletionOptions.prototype) as AutoDeletionOptions<T>;
    out.afterOneUse = this.afterOneUse;
    out.afterOverallMaxNumTransfers = this.afterOverallMaxNumTransfers;
    out.allowCounterpartyPurge = this.allowCounterpartyPurge;
    out.allowPurgeIfExpired = this.allowPurgeIfExpired;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AutoDeletionOptions<U> {
    if (this.constructor !== AutoDeletionOptions || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AutoDeletionOptions<U>;
    }
    const out = Object.create(AutoDeletionOptions.prototype) as AutoDeletionOptions<U>;
    out.afterOneUse = this.afterOneUse;
    out.afterOverallMaxNumTransfers = this.afterOverallMaxNumTransfers;
    out.allowCounterpartyPurge = this.allowCounterpartyPurge;
    out.allowPurgeIfExpired = this.allowPurgeIfExpired;
    return out;
  }

  toProto(): prototokenization.AutoDeletionOptions {
    return new prototokenization.AutoDeletionOptions(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): AutoDeletionOptions<U> {
    return AutoDeletionOptions.fromProto(prototokenization.AutoDeletionOptions.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): AutoDeletionOptions<U> {
    return AutoDeletionOptions.fromProto(prototokenization.AutoDeletionOptions.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.AutoDeletionOptions, convertFunction: (item: NumberType) => U): AutoDeletionOptions<U> {
    return new AutoDeletionOptions<U>({
      afterOneUse: item.afterOneUse,
      afterOverallMaxNumTransfers: item.afterOverallMaxNumTransfers,
      allowCounterpartyPurge: item.allowCounterpartyPurge,
      allowPurgeIfExpired: item.allowPurgeIfExpired
    });
  }
}

/**
 * UserIncomingApproval represents a user's approved incoming transfer.
 *
 * @category Approvals / Transferability
 */
export class UserIncomingApproval<T extends NumberType> extends BaseNumberTypeClass<UserIncomingApproval<T>> implements iUserIncomingApproval<T> {
  fromListId: string;
  initiatedByListId: string;
  transferTimes: UintRangeArray<T>;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;
  approvalId: string;
  uri?: string;
  customData?: string;
  approvalCriteria?: IncomingApprovalCriteria<T>;
  version: T;

  constructor(msg: iUserIncomingApproval<T>) {
    super();
    this.fromListId = msg.fromListId;
    this.initiatedByListId = msg.initiatedByListId;
    this.transferTimes = UintRangeArray.From(msg.transferTimes);
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.ownershipTimes = UintRangeArray.From(msg.ownershipTimes);
    this.approvalId = msg.approvalId;
    this.uri = msg.uri;
    this.customData = msg.customData;
    this.approvalCriteria = msg.approvalCriteria ? new IncomingApprovalCriteria(msg.approvalCriteria) : undefined;
    this.version = msg.version;
  }

  getNumberFieldNames(): string[] {
    return ['version'];
  }

  clone(): UserIncomingApproval<T> {
    if (this.constructor !== UserIncomingApproval) return super.clone();
    const out = Object.create(UserIncomingApproval.prototype) as UserIncomingApproval<T>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.approvalCriteria = this.approvalCriteria
      ? this.approvalCriteria.constructor === IncomingApprovalCriteria
        ? this.approvalCriteria.clone()
        : new IncomingApprovalCriteria(deepCopyPrimitives(this.approvalCriteria))
      : undefined;
    out.version = this.version;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserIncomingApproval<U> {
    if (this.constructor !== UserIncomingApproval || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserIncomingApproval<U>;
    }
    const out = Object.create(UserIncomingApproval.prototype) as UserIncomingApproval<U>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes =
      this.transferTimes?.constructor === UintRangeArray
        ? this.transferTimes.convert(convertFunction)
        : UintRangeArray.From(this.transferTimes).convert(convertFunction);
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.ownershipTimes =
      this.ownershipTimes?.constructor === UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.approvalCriteria = this.approvalCriteria
      ? (this.approvalCriteria.constructor === IncomingApprovalCriteria
          ? this.approvalCriteria
          : new IncomingApprovalCriteria(this.approvalCriteria)
        ).convert(convertFunction)
      : undefined;
    const v = this.version;
    const vt = typeof v;
    out.version = vt === 'bigint' || vt === 'number' || vt === 'string' ? convertFunction(v) : (undefined as unknown as U);
    return out;
  }

  toProto(): prototokenization.UserIncomingApproval {
    return new prototokenization.UserIncomingApproval({
      ...(this.convert(Stringify) as any),
      approvalCriteria: this.approvalCriteria?.toProto()
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserIncomingApproval<U> {
    return UserIncomingApproval.fromProto(prototokenization.UserIncomingApproval.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserIncomingApproval<U> {
    return UserIncomingApproval.fromProto(prototokenization.UserIncomingApproval.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.UserIncomingApproval, convertFunction: (item: NumberType) => U): UserIncomingApproval<U> {
    return new UserIncomingApproval<U>({
      fromListId: item.fromListId,
      initiatedByListId: item.initiatedByListId,
      transferTimes: item.transferTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      tokenIds: item.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      ownershipTimes: item.ownershipTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      approvalId: item.approvalId,
      uri: item.uri,
      customData: item.customData,
      approvalCriteria: item.approvalCriteria ? IncomingApprovalCriteria.fromProto(item.approvalCriteria, convertFunction) : undefined,
      version: convertFunction(item.version)
    });
  }

  castToCollectionTransfer(toAddress: string): CollectionApproval<T> {
    return new CollectionApproval({
      ...this,
      toListId: toAddress,
      approvalCriteria: this.approvalCriteria?.castToCollectionApprovalCriteria()
    });
  }

  toBech32Addresses(prefix: string): UserIncomingApproval<T> {
    return new UserIncomingApproval({
      ...this,
      fromListId: convertListIdToBech32(this.fromListId, prefix),
      initiatedByListId: convertListIdToBech32(this.initiatedByListId, prefix),
      approvalCriteria: this.approvalCriteria?.toBech32Addresses(prefix)
    });
  }
}

/**
 * IncomingApprovalCriteria represents the details of an incoming approval.
 *
 * @category Approvals / Transferability
 */
export class IncomingApprovalCriteria<T extends NumberType>
  extends BaseNumberTypeClass<IncomingApprovalCriteria<T>>
  implements iIncomingApprovalCriteria<T>
{
  merkleChallenges?: MerkleChallenge<T>[];
  mustOwnTokens?: MustOwnTokens<T>[];
  predeterminedBalances?: PredeterminedBalances<T>;
  approvalAmounts?: ApprovalAmounts<T>;
  maxNumTransfers?: MaxNumTransfers<T>;
  autoDeletionOptions?: AutoDeletionOptions<T>;
  requireFromEqualsInitiatedBy?: boolean;
  requireFromDoesNotEqualInitiatedBy?: boolean;
  coinTransfers?: CoinTransfer<T>[] | undefined;
  dynamicStoreChallenges?: DynamicStoreChallenge<T>[];
  ethSignatureChallenges?: ETHSignatureChallenge[];
  senderChecks?: AddressChecks;
  initiatorChecks?: AddressChecks;
  altTimeChecks?: AltTimeChecks<T>;
  mustPrioritize?: boolean;
  votingChallenges?: VotingChallenge<T>[];
  evmQueryChallenges?: EVMQueryChallenge<T>[];

  constructor(msg: iIncomingApprovalCriteria<T>) {
    super();
    this.merkleChallenges = msg.merkleChallenges?.map((x) => new MerkleChallenge(x));
    this.mustOwnTokens = msg.mustOwnTokens?.map((x) => new MustOwnTokens(x));
    this.predeterminedBalances = msg.predeterminedBalances ? new PredeterminedBalances(msg.predeterminedBalances) : undefined;
    this.approvalAmounts = msg.approvalAmounts ? new ApprovalAmounts(msg.approvalAmounts) : undefined;
    this.maxNumTransfers = msg.maxNumTransfers ? new MaxNumTransfers(msg.maxNumTransfers) : undefined;
    this.autoDeletionOptions = msg.autoDeletionOptions ? new AutoDeletionOptions(msg.autoDeletionOptions) : undefined;
    this.requireFromEqualsInitiatedBy = msg.requireFromEqualsInitiatedBy;
    this.requireFromDoesNotEqualInitiatedBy = msg.requireFromDoesNotEqualInitiatedBy;
    this.coinTransfers = msg.coinTransfers ? msg.coinTransfers.map((x) => new CoinTransfer(x)) : undefined;
    this.dynamicStoreChallenges = msg.dynamicStoreChallenges?.map((x) => new DynamicStoreChallenge(x));
    this.ethSignatureChallenges = msg.ethSignatureChallenges?.map((x) => new ETHSignatureChallenge(x));
    this.senderChecks = msg.senderChecks ? new AddressChecks(msg.senderChecks) : undefined;
    this.initiatorChecks = msg.initiatorChecks ? new AddressChecks(msg.initiatorChecks) : undefined;
    this.altTimeChecks = msg.altTimeChecks ? new AltTimeChecks(msg.altTimeChecks) : undefined;
    this.mustPrioritize = msg.mustPrioritize;
    this.votingChallenges = msg.votingChallenges?.map((x) => new VotingChallenge(x));
    this.evmQueryChallenges = msg.evmQueryChallenges?.map((x) => new EVMQueryChallenge(x));
  }

  clone(): IncomingApprovalCriteria<T> {
    if (this.constructor !== IncomingApprovalCriteria) return super.clone();
    const out = Object.create(IncomingApprovalCriteria.prototype) as IncomingApprovalCriteria<T>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallenge ? x.clone() : new MerkleChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x.clone() : new MustOwnTokens(deepCopyPrimitives(x))))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? this.predeterminedBalances.constructor === PredeterminedBalances
        ? this.predeterminedBalances.clone()
        : new PredeterminedBalances(deepCopyPrimitives(this.predeterminedBalances))
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? this.approvalAmounts.constructor === ApprovalAmounts
        ? this.approvalAmounts.clone()
        : new ApprovalAmounts(deepCopyPrimitives(this.approvalAmounts))
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? this.maxNumTransfers.constructor === MaxNumTransfers
        ? this.maxNumTransfers.clone()
        : new MaxNumTransfers(deepCopyPrimitives(this.maxNumTransfers))
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? this.autoDeletionOptions.constructor === AutoDeletionOptions
        ? this.autoDeletionOptions.clone()
        : new AutoDeletionOptions(deepCopyPrimitives(this.autoDeletionOptions))
      : undefined;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x.clone() : new CoinTransfer(deepCopyPrimitives(x))))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) =>
          x?.constructor === DynamicStoreChallenge ? x.clone() : new DynamicStoreChallenge(deepCopyPrimitives(x))
        )
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) =>
          x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))
        )
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.senderChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? this.altTimeChecks.constructor === AltTimeChecks
        ? this.altTimeChecks.clone()
        : new AltTimeChecks(deepCopyPrimitives(this.altTimeChecks))
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x.clone() : new VotingChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((x) => (x?.constructor === EVMQueryChallenge ? x.clone() : new EVMQueryChallenge(deepCopyPrimitives(x))))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): IncomingApprovalCriteria<U> {
    if (this.constructor !== IncomingApprovalCriteria || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as IncomingApprovalCriteria<U>;
    }
    const out = Object.create(IncomingApprovalCriteria.prototype) as IncomingApprovalCriteria<U>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallenge ? x : new MerkleChallenge(x)).convert(convertFunction))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x : new MustOwnTokens(x)).convert(convertFunction))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? (this.predeterminedBalances.constructor === PredeterminedBalances
          ? this.predeterminedBalances
          : new PredeterminedBalances(this.predeterminedBalances)
        ).convert(convertFunction)
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? (this.approvalAmounts.constructor === ApprovalAmounts ? this.approvalAmounts : new ApprovalAmounts(this.approvalAmounts)).convert(
          convertFunction
        )
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? (this.maxNumTransfers.constructor === MaxNumTransfers ? this.maxNumTransfers : new MaxNumTransfers(this.maxNumTransfers)).convert(
          convertFunction
        )
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? (this.autoDeletionOptions.constructor === AutoDeletionOptions
          ? this.autoDeletionOptions
          : new AutoDeletionOptions(this.autoDeletionOptions)
        ).convert(convertFunction)
      : undefined;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x : new CoinTransfer(x)).convert(convertFunction))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x : new DynamicStoreChallenge(x)).convert(convertFunction))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(x)))
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(this.senderChecks)
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(this.initiatorChecks)
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? (this.altTimeChecks.constructor === AltTimeChecks ? this.altTimeChecks : new AltTimeChecks(this.altTimeChecks)).convert(convertFunction)
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x : new VotingChallenge(x)).convert(convertFunction))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((x) => (x?.constructor === EVMQueryChallenge ? x : new EVMQueryChallenge(x)).convert(convertFunction))
      : undefined;
    return out;
  }

  toProto(): prototokenization.IncomingApprovalCriteria {
    const converted = this.convert(Stringify) as any;
    return new prototokenization.IncomingApprovalCriteria({
      ...converted,
      merkleChallenges: this.merkleChallenges?.map((x) => x.toProto()),
      ethSignatureChallenges: this.ethSignatureChallenges?.map((x) => x.toProto()),
      votingChallenges: this.votingChallenges?.map((x) => x.toProto()),
      evmQueryChallenges: this.evmQueryChallenges?.map((x) => x.toProto())
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): IncomingApprovalCriteria<U> {
    return IncomingApprovalCriteria.fromProto(prototokenization.IncomingApprovalCriteria.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): IncomingApprovalCriteria<U> {
    return IncomingApprovalCriteria.fromProto(prototokenization.IncomingApprovalCriteria.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.IncomingApprovalCriteria,
    convertFunction: (item: NumberType) => U
  ): IncomingApprovalCriteria<U> {
    return new IncomingApprovalCriteria<U>({
      merkleChallenges: item.merkleChallenges.map((x) => MerkleChallenge.fromProto(x, convertFunction)),
      mustOwnTokens: item.mustOwnTokens.map((x) => MustOwnTokens.fromProto(x, convertFunction)),
      predeterminedBalances: item.predeterminedBalances ? PredeterminedBalances.fromProto(item.predeterminedBalances, convertFunction) : undefined,
      approvalAmounts: item.approvalAmounts ? ApprovalAmounts.fromProto(item.approvalAmounts, convertFunction) : undefined,
      maxNumTransfers: item.maxNumTransfers ? MaxNumTransfers.fromProto(item.maxNumTransfers, convertFunction) : undefined,
      autoDeletionOptions: item.autoDeletionOptions ? AutoDeletionOptions.fromProto(item.autoDeletionOptions, convertFunction) : undefined,
      requireFromEqualsInitiatedBy: item.requireFromEqualsInitiatedBy,
      requireFromDoesNotEqualInitiatedBy: item.requireFromDoesNotEqualInitiatedBy,
      coinTransfers: item.coinTransfers ? item.coinTransfers.map((x) => CoinTransfer.fromProto(x, convertFunction)) : undefined,
      dynamicStoreChallenges: item.dynamicStoreChallenges
        ? item.dynamicStoreChallenges.map((x) => DynamicStoreChallenge.fromProto(x, convertFunction))
        : undefined,
      ethSignatureChallenges: item.ethSignatureChallenges ? item.ethSignatureChallenges.map((x) => ETHSignatureChallenge.fromProto(x)) : undefined,
      senderChecks: item.senderChecks ? AddressChecks.fromProto(item.senderChecks) : undefined,
      initiatorChecks: item.initiatorChecks ? AddressChecks.fromProto(item.initiatorChecks) : undefined,
      altTimeChecks: item.altTimeChecks ? AltTimeChecks.fromProto(item.altTimeChecks, convertFunction) : undefined,
      mustPrioritize: item.mustPrioritize,
      votingChallenges: item.votingChallenges ? item.votingChallenges.map((x) => VotingChallenge.fromProto(x, convertFunction)) : undefined,
      evmQueryChallenges: item.evmQueryChallenges ? item.evmQueryChallenges.map((x) => EVMQueryChallenge.fromProto(x, convertFunction)) : undefined
    });
  }

  castToCollectionApprovalCriteria(): ApprovalCriteria<T> {
    return new ApprovalCriteria({
      approvalAmounts: this.approvalAmounts,
      maxNumTransfers: this.maxNumTransfers,
      requireFromEqualsInitiatedBy: this.requireFromEqualsInitiatedBy,
      requireFromDoesNotEqualInitiatedBy: this.requireFromDoesNotEqualInitiatedBy,
      predeterminedBalances: this.predeterminedBalances,
      merkleChallenges: this.merkleChallenges,
      coinTransfers: this.coinTransfers,
      autoDeletionOptions: this.autoDeletionOptions,
      mustOwnTokens: this.mustOwnTokens,
      dynamicStoreChallenges: this.dynamicStoreChallenges,
      ethSignatureChallenges: this.ethSignatureChallenges,
      senderChecks: this.senderChecks,
      initiatorChecks: this.initiatorChecks,
      altTimeChecks: this.altTimeChecks,
      mustPrioritize: this.mustPrioritize,
      votingChallenges: this.votingChallenges,
      evmQueryChallenges: this.evmQueryChallenges,

      requireToEqualsInitiatedBy: false,
      requireToDoesNotEqualInitiatedBy: false,
      overridesFromOutgoingApprovals: false,
      overridesToIncomingApprovals: false
    });
  }

  toBech32Addresses(prefix: string): IncomingApprovalCriteria<T> {
    return new IncomingApprovalCriteria({
      ...this,
      coinTransfers: this.coinTransfers?.map((x) => x.toBech32Addresses(prefix))
    });
  }
}

/**
 * CollectionApproval represents a collection's approved transfer.
 *
 * @category Approvals / Transferability
 */
export class CollectionApproval<T extends NumberType> extends BaseNumberTypeClass<CollectionApproval<T>> implements iCollectionApproval<T> {
  toListId: string;
  fromListId: string;
  initiatedByListId: string;
  transferTimes: UintRangeArray<T>;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;
  approvalId: string;
  uri?: string;
  customData?: string;
  approvalCriteria?: ApprovalCriteria<T>;
  version: T;

  constructor(msg: iCollectionApproval<T>) {
    super();
    this.toListId = msg.toListId;
    this.fromListId = msg.fromListId;
    this.initiatedByListId = msg.initiatedByListId;
    this.transferTimes = UintRangeArray.From(msg.transferTimes);
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.ownershipTimes = UintRangeArray.From(msg.ownershipTimes);
    this.approvalId = msg.approvalId;
    this.uri = msg.uri;
    this.customData = msg.customData;
    this.approvalCriteria = msg.approvalCriteria ? new ApprovalCriteria(msg.approvalCriteria) : undefined;
    this.version = msg.version;
  }

  static validateUpdate<U extends NumberType>(
    oldApprovals: CollectionApprovalWithDetails<U>[],
    newApprovals: CollectionApprovalWithDetails<U>[],
    canUpdateCollectionApprovals: CollectionApprovalPermissionWithDetails<U>[]
  ): Error | null {
    return validateCollectionApprovalsUpdate(
      oldApprovals.map((x) => x.convert(BigIntify)),
      newApprovals.map((x) => x.convert(BigIntify)),
      canUpdateCollectionApprovals.map((x) => x.convert(BigIntify))
    );
  }

  getNumberFieldNames(): string[] {
    return ['version'];
  }

  clone(): CollectionApproval<T> {
    if (this.constructor !== CollectionApproval) return super.clone();
    const out = Object.create(CollectionApproval.prototype) as CollectionApproval<T>;
    out.toListId = this.toListId;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.approvalCriteria = this.approvalCriteria
      ? this.approvalCriteria.constructor === ApprovalCriteria
        ? this.approvalCriteria.clone()
        : new ApprovalCriteria(deepCopyPrimitives(this.approvalCriteria))
      : undefined;
    out.version = this.version;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionApproval<U> {
    if (this.constructor !== CollectionApproval || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionApproval<U>;
    }
    const out = Object.create(CollectionApproval.prototype) as CollectionApproval<U>;
    out.toListId = this.toListId;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes =
      this.transferTimes?.constructor === UintRangeArray
        ? this.transferTimes.convert(convertFunction)
        : UintRangeArray.From(this.transferTimes).convert(convertFunction);
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.ownershipTimes =
      this.ownershipTimes?.constructor === UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.approvalCriteria = this.approvalCriteria
      ? (this.approvalCriteria.constructor === ApprovalCriteria ? this.approvalCriteria : new ApprovalCriteria(this.approvalCriteria)).convert(
          convertFunction
        )
      : undefined;
    const v = this.version;
    const vt = typeof v;
    out.version = vt === 'bigint' || vt === 'number' || vt === 'string' ? convertFunction(v) : (undefined as unknown as U);
    return out;
  }

  toProto(): prototokenization.CollectionApproval {
    return new prototokenization.CollectionApproval({
      ...(this.convert(Stringify) as any),
      approvalCriteria: this.approvalCriteria?.toProto()
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): CollectionApproval<U> {
    return CollectionApproval.fromProto(prototokenization.CollectionApproval.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): CollectionApproval<U> {
    return CollectionApproval.fromProto(prototokenization.CollectionApproval.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.CollectionApproval, convertFunction: (item: NumberType) => U): CollectionApproval<U> {
    return new CollectionApproval<U>({
      toListId: item.toListId,
      fromListId: item.fromListId,
      initiatedByListId: item.initiatedByListId,
      transferTimes: item.transferTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      tokenIds: item.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      ownershipTimes: item.ownershipTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      approvalId: item.approvalId,
      uri: item.uri,
      customData: item.customData,
      approvalCriteria: item.approvalCriteria ? ApprovalCriteria.fromProto(item.approvalCriteria, convertFunction) : undefined,
      version: convertFunction(item.version)
    });
  }

  castToOutgoingApproval(): UserOutgoingApproval<T> {
    return new UserOutgoingApproval({
      ...this,
      toListId: this.toListId,
      initiatedByListId: this.initiatedByListId,
      transferTimes: this.transferTimes,
      tokenIds: this.tokenIds,
      ownershipTimes: this.ownershipTimes,
      approvalCriteria: this.approvalCriteria,
      version: this.version
    });
  }

  castToIncomingApproval(): UserIncomingApproval<T> {
    return new UserIncomingApproval({
      ...this,
      fromListId: this.fromListId,
      initiatedByListId: this.initiatedByListId,
      transferTimes: this.transferTimes,
      tokenIds: this.tokenIds,
      ownershipTimes: this.ownershipTimes,
      approvalCriteria: this.approvalCriteria,
      version: this.version
    });
  }

  toBech32Addresses(prefix: string): CollectionApproval<T> {
    return new CollectionApproval({
      ...this,
      fromListId: convertListIdToBech32(this.fromListId, prefix),
      toListId: convertListIdToBech32(this.toListId, prefix),
      initiatedByListId: convertListIdToBech32(this.initiatedByListId, prefix),
      approvalCriteria: this.approvalCriteria?.toBech32Addresses(prefix),
      version: this.version
    });
  }
}

/**
 * @inheritDoc iDynamicStoreChallenge
 * @category Approvals / Transferability
 */
export class DynamicStoreChallenge<T extends NumberType> extends BaseNumberTypeClass<DynamicStoreChallenge<T>> implements iDynamicStoreChallenge<T> {
  storeId: T;
  ownershipCheckParty?: string;

  constructor(msg: iDynamicStoreChallenge<T>) {
    super();
    this.storeId = msg.storeId;
    this.ownershipCheckParty = msg.ownershipCheckParty;
  }

  getNumberFieldNames(): string[] {
    return ['storeId'];
  }

  clone(): DynamicStoreChallenge<T> {
    if (this.constructor !== DynamicStoreChallenge) return super.clone();
    const out = Object.create(DynamicStoreChallenge.prototype) as DynamicStoreChallenge<T>;
    out.storeId = this.storeId;
    out.ownershipCheckParty = this.ownershipCheckParty;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DynamicStoreChallenge<U> {
    if (this.constructor !== DynamicStoreChallenge || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicStoreChallenge<U>;
    }
    const out = Object.create(DynamicStoreChallenge.prototype) as DynamicStoreChallenge<U>;
    const sid = this.storeId;
    const st = typeof sid;
    out.storeId = st === 'bigint' || st === 'number' || st === 'string' ? convertFunction(sid) : (undefined as unknown as U);
    out.ownershipCheckParty = this.ownershipCheckParty;
    return out;
  }

  toProto(): prototokenization.DynamicStoreChallenge {
    return new prototokenization.DynamicStoreChallenge(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): DynamicStoreChallenge<U> {
    return DynamicStoreChallenge.fromProto(prototokenization.DynamicStoreChallenge.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): DynamicStoreChallenge<U> {
    return DynamicStoreChallenge.fromProto(prototokenization.DynamicStoreChallenge.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.DynamicStoreChallenge,
    convertFunction: (item: NumberType) => U
  ): DynamicStoreChallenge<U> {
    return new DynamicStoreChallenge<U>({
      storeId: convertFunction(item.storeId),
      ownershipCheckParty: item.ownershipCheckParty
    });
  }
}

/**
 * AddressChecks defines checks for address types (EVM contract, liquidity pool, etc.)
 *
 * @category Approvals / Transferability
 */
export class AddressChecks extends CustomTypeClass<AddressChecks> implements iAddressChecks {
  mustBeEvmContract?: boolean;
  mustNotBeEvmContract?: boolean;
  mustBeLiquidityPool?: boolean;
  mustNotBeLiquidityPool?: boolean;

  constructor(msg: iAddressChecks) {
    super();
    this.mustBeEvmContract = msg.mustBeEvmContract;
    this.mustNotBeEvmContract = msg.mustNotBeEvmContract;
    this.mustBeLiquidityPool = msg.mustBeLiquidityPool;
    this.mustNotBeLiquidityPool = msg.mustNotBeLiquidityPool;
  }

  clone(): AddressChecks {
    if (this.constructor !== AddressChecks) return super.clone();
    const out = Object.create(AddressChecks.prototype) as AddressChecks;
    out.mustBeEvmContract = this.mustBeEvmContract;
    out.mustNotBeEvmContract = this.mustNotBeEvmContract;
    out.mustBeLiquidityPool = this.mustBeLiquidityPool;
    out.mustNotBeLiquidityPool = this.mustNotBeLiquidityPool;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AddressChecks {
    return this.clone();
  }

  toProto(): prototokenization.AddressChecks {
    return new prototokenization.AddressChecks({
      mustBeEvmContract: this.mustBeEvmContract ?? false,
      mustNotBeEvmContract: this.mustNotBeEvmContract ?? false,
      mustBeLiquidityPool: this.mustBeLiquidityPool ?? false,
      mustNotBeLiquidityPool: this.mustNotBeLiquidityPool ?? false
    });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): AddressChecks {
    return AddressChecks.fromProto(prototokenization.AddressChecks.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): AddressChecks {
    return AddressChecks.fromProto(prototokenization.AddressChecks.fromJsonString(jsonString, options));
  }

  static fromProto(item: prototokenization.AddressChecks): AddressChecks {
    return new AddressChecks({
      mustBeEvmContract: item.mustBeEvmContract,
      mustNotBeEvmContract: item.mustNotBeEvmContract,
      mustBeLiquidityPool: item.mustBeLiquidityPool,
      mustNotBeLiquidityPool: item.mustNotBeLiquidityPool
    });
  }
}

/**
 * AltTimeChecks defines alternative time-based checks for approval denial.
 * If the transfer time falls within any of the specified offline hours or days, the approval is denied.
 * Uses UTC timezone for neutral timezone approach.
 *
 * @category Approvals / Transferability
 */
export class AltTimeChecks<T extends NumberType> extends BaseNumberTypeClass<AltTimeChecks<T>> implements iAltTimeChecks<T> {
  offlineHours?: UintRangeArray<T>;
  offlineDays?: UintRangeArray<T>;
  offlineMonths?: UintRangeArray<T>;
  offlineDaysOfMonth?: UintRangeArray<T>;
  offlineWeeksOfYear?: UintRangeArray<T>;
  timezoneOffsetMinutes?: T;
  timezoneOffsetNegative?: boolean;

  constructor(msg: iAltTimeChecks<T>) {
    super();
    this.offlineHours = msg.offlineHours ? UintRangeArray.From(msg.offlineHours) : undefined;
    this.offlineDays = msg.offlineDays ? UintRangeArray.From(msg.offlineDays) : undefined;
    this.offlineMonths = msg.offlineMonths ? UintRangeArray.From(msg.offlineMonths) : undefined;
    this.offlineDaysOfMonth = msg.offlineDaysOfMonth ? UintRangeArray.From(msg.offlineDaysOfMonth) : undefined;
    this.offlineWeeksOfYear = msg.offlineWeeksOfYear ? UintRangeArray.From(msg.offlineWeeksOfYear) : undefined;
    this.timezoneOffsetMinutes = msg.timezoneOffsetMinutes;
    this.timezoneOffsetNegative = msg.timezoneOffsetNegative;
  }

  getNumberFieldNames(): string[] {
    return ['timezoneOffsetMinutes'];
  }

  clone(): AltTimeChecks<T> {
    if (this.constructor !== AltTimeChecks) return super.clone();
    const cloneRanges = (r: UintRangeArray<T> | undefined) =>
      r ? (r.constructor === UintRangeArray ? r.clone() : UintRangeArray.From(r)) : undefined;
    const out = Object.create(AltTimeChecks.prototype) as AltTimeChecks<T>;
    out.offlineHours = cloneRanges(this.offlineHours);
    out.offlineDays = cloneRanges(this.offlineDays);
    out.offlineMonths = cloneRanges(this.offlineMonths);
    out.offlineDaysOfMonth = cloneRanges(this.offlineDaysOfMonth);
    out.offlineWeeksOfYear = cloneRanges(this.offlineWeeksOfYear);
    out.timezoneOffsetMinutes = this.timezoneOffsetMinutes;
    out.timezoneOffsetNegative = this.timezoneOffsetNegative;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AltTimeChecks<U> {
    if (this.constructor !== AltTimeChecks || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AltTimeChecks<U>;
    }
    const convRanges = (r: UintRangeArray<T> | undefined) =>
      r ? (r.constructor === UintRangeArray ? r.convert(convertFunction) : UintRangeArray.From(r).convert(convertFunction)) : undefined;
    const tz = this.timezoneOffsetMinutes;
    const tzType = typeof tz;
    const out = Object.create(AltTimeChecks.prototype) as AltTimeChecks<U>;
    out.offlineHours = convRanges(this.offlineHours);
    out.offlineDays = convRanges(this.offlineDays);
    out.offlineMonths = convRanges(this.offlineMonths);
    out.offlineDaysOfMonth = convRanges(this.offlineDaysOfMonth);
    out.offlineWeeksOfYear = convRanges(this.offlineWeeksOfYear);
    out.timezoneOffsetMinutes = tzType === 'bigint' || tzType === 'number' || tzType === 'string' ? convertFunction(tz as NumberType) : undefined;
    out.timezoneOffsetNegative = this.timezoneOffsetNegative;
    return out;
  }

  toProto(): prototokenization.AltTimeChecks {
    return new prototokenization.AltTimeChecks({
      offlineHours: this.offlineHours?.map((x) => x.convert(Stringify).toProto()) ?? [],
      offlineDays: this.offlineDays?.map((x) => x.convert(Stringify).toProto()) ?? [],
      offlineMonths: this.offlineMonths?.map((x) => x.convert(Stringify).toProto()) ?? [],
      offlineDaysOfMonth: this.offlineDaysOfMonth?.map((x) => x.convert(Stringify).toProto()) ?? [],
      offlineWeeksOfYear: this.offlineWeeksOfYear?.map((x) => x.convert(Stringify).toProto()) ?? [],
      timezoneOffsetMinutes: this.timezoneOffsetMinutes != undefined ? Stringify(this.timezoneOffsetMinutes) : '0',
      timezoneOffsetNegative: this.timezoneOffsetNegative ?? false
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): AltTimeChecks<U> {
    return AltTimeChecks.fromProto(prototokenization.AltTimeChecks.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): AltTimeChecks<U> {
    return AltTimeChecks.fromProto(prototokenization.AltTimeChecks.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.AltTimeChecks, convertFunction: (item: NumberType) => U): AltTimeChecks<U> {
    return new AltTimeChecks({
      offlineHours: item.offlineHours.map((x) => UintRange.fromProto(x, convertFunction)),
      offlineDays: item.offlineDays.map((x) => UintRange.fromProto(x, convertFunction)),
      offlineMonths: item.offlineMonths.map((x) => UintRange.fromProto(x, convertFunction)),
      offlineDaysOfMonth: item.offlineDaysOfMonth.map((x) => UintRange.fromProto(x, convertFunction)),
      offlineWeeksOfYear: item.offlineWeeksOfYear.map((x) => UintRange.fromProto(x, convertFunction)),
      timezoneOffsetMinutes: item.timezoneOffsetMinutes ? convertFunction(BigInt(item.timezoneOffsetMinutes)) : undefined,
      timezoneOffsetNegative: item.timezoneOffsetNegative
    });
  }
}

/**
 * @category Approvals / Transferability
 */
export class UserRoyalties<T extends NumberType> extends BaseNumberTypeClass<UserRoyalties<T>> implements iUserRoyalties<T> {
  percentage: T;
  payoutAddress: string;

  constructor(msg: iUserRoyalties<T>) {
    super();
    this.percentage = msg.percentage;
    this.payoutAddress = msg.payoutAddress;
  }

  getNumberFieldNames(): string[] {
    return ['percentage'];
  }

  clone(): UserRoyalties<T> {
    if (this.constructor !== UserRoyalties) return super.clone();
    const out = Object.create(UserRoyalties.prototype) as UserRoyalties<T>;
    out.percentage = this.percentage;
    out.payoutAddress = this.payoutAddress;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserRoyalties<U> {
    if (this.constructor !== UserRoyalties || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserRoyalties<U>;
    }
    const out = Object.create(UserRoyalties.prototype) as UserRoyalties<U>;
    const p = this.percentage;
    const pt = typeof p;
    out.percentage = pt === 'bigint' || pt === 'number' || pt === 'string' ? convertFunction(p) : (undefined as unknown as U);
    out.payoutAddress = this.payoutAddress;
    return out;
  }

  toProto(): prototokenization.UserRoyalties {
    return new prototokenization.UserRoyalties(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserRoyalties<U> {
    return UserRoyalties.fromProto(prototokenization.UserRoyalties.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserRoyalties<U> {
    return UserRoyalties.fromProto(prototokenization.UserRoyalties.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.UserRoyalties, convertFunction: (item: NumberType) => U): UserRoyalties<U> {
    return new UserRoyalties({ percentage: convertFunction(item.percentage), payoutAddress: item.payoutAddress });
  }
}

/**
 * UserApprovalSettings defines issuer-imposed constraints on user-level approvals.
 * Set on collection-level ApprovalCriteria and propagated to user-level approvals.
 *
 * @category Approvals / Transferability
 */
export class UserApprovalSettings<T extends NumberType> extends BaseNumberTypeClass<UserApprovalSettings<T>> implements iUserApprovalSettings<T> {
  allowedDenoms?: string[];
  disableUserCoinTransfers?: boolean;
  userRoyalties?: UserRoyalties<T>;

  constructor(msg: iUserApprovalSettings<T>) {
    super();
    this.allowedDenoms = msg.allowedDenoms;
    this.disableUserCoinTransfers = msg.disableUserCoinTransfers;
    this.userRoyalties = msg.userRoyalties ? new UserRoyalties(msg.userRoyalties) : undefined;
  }

  clone(): UserApprovalSettings<T> {
    if (this.constructor !== UserApprovalSettings) return super.clone();
    const out = Object.create(UserApprovalSettings.prototype) as UserApprovalSettings<T>;
    out.allowedDenoms = Array.isArray(this.allowedDenoms) ? this.allowedDenoms.slice() : deepCopyPrimitives(this.allowedDenoms);
    out.disableUserCoinTransfers = this.disableUserCoinTransfers;
    out.userRoyalties = this.userRoyalties
      ? this.userRoyalties.constructor === UserRoyalties
        ? this.userRoyalties.clone()
        : new UserRoyalties(deepCopyPrimitives(this.userRoyalties))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserApprovalSettings<U> {
    if (this.constructor !== UserApprovalSettings || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserApprovalSettings<U>;
    }
    const out = Object.create(UserApprovalSettings.prototype) as UserApprovalSettings<U>;
    out.allowedDenoms = Array.isArray(this.allowedDenoms) ? this.allowedDenoms.slice() : deepCopyPrimitives(this.allowedDenoms);
    out.disableUserCoinTransfers = this.disableUserCoinTransfers;
    out.userRoyalties = this.userRoyalties
      ? (this.userRoyalties.constructor === UserRoyalties ? this.userRoyalties : new UserRoyalties(this.userRoyalties)).convert(convertFunction)
      : undefined;
    return out;
  }

  toProto(): prototokenization.UserApprovalSettings {
    return new prototokenization.UserApprovalSettings({
      allowedDenoms: this.allowedDenoms ?? [],
      disableUserCoinTransfers: this.disableUserCoinTransfers ?? false,
      userRoyalties: this.userRoyalties ? this.userRoyalties.toProto() : undefined
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserApprovalSettings<U> {
    return UserApprovalSettings.fromProto(prototokenization.UserApprovalSettings.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserApprovalSettings<U> {
    return UserApprovalSettings.fromProto(prototokenization.UserApprovalSettings.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.UserApprovalSettings, convertFunction: (item: NumberType) => U): UserApprovalSettings<U> {
    return new UserApprovalSettings({
      allowedDenoms: item.allowedDenoms,
      disableUserCoinTransfers: item.disableUserCoinTransfers,
      userRoyalties: item.userRoyalties ? UserRoyalties.fromProto(item.userRoyalties, convertFunction) : undefined
    });
  }
}

/**
 *
 * ApprovalCriteria represents the criteria for an approval. The approvee must satisfy all of the criteria to be approved.
 *
 * @category Approvals / Transferability
 */
export class ApprovalCriteria<T extends NumberType> extends BaseNumberTypeClass<ApprovalCriteria<T>> implements iApprovalCriteria<T> {
  merkleChallenges?: MerkleChallenge<T>[];
  mustOwnTokens?: MustOwnTokens<T>[];
  predeterminedBalances?: PredeterminedBalances<T>;
  approvalAmounts?: ApprovalAmounts<T>;
  maxNumTransfers?: MaxNumTransfers<T>;
  autoDeletionOptions?: AutoDeletionOptions<T>;
  requireToEqualsInitiatedBy?: boolean;
  requireFromEqualsInitiatedBy?: boolean;
  requireToDoesNotEqualInitiatedBy?: boolean;
  requireFromDoesNotEqualInitiatedBy?: boolean;
  overridesFromOutgoingApprovals?: boolean;
  overridesToIncomingApprovals?: boolean;
  coinTransfers?: CoinTransfer<T>[] | undefined;
  userApprovalSettings?: UserApprovalSettings<T>;
  dynamicStoreChallenges?: DynamicStoreChallenge<T>[];
  ethSignatureChallenges?: ETHSignatureChallenge[];
  senderChecks?: AddressChecks;
  recipientChecks?: AddressChecks;
  initiatorChecks?: AddressChecks;
  altTimeChecks?: AltTimeChecks<T>;
  mustPrioritize?: boolean;
  votingChallenges?: VotingChallenge<T>[];
  evmQueryChallenges?: EVMQueryChallenge<T>[];
  allowBackedMinting?: boolean;
  allowSpecialWrapping?: boolean;

  constructor(msg: iApprovalCriteria<T>) {
    super();
    this.merkleChallenges = msg.merkleChallenges?.map((x) => new MerkleChallenge(x));
    this.mustOwnTokens = msg.mustOwnTokens?.map((x) => new MustOwnTokens(x));
    this.predeterminedBalances = msg.predeterminedBalances ? new PredeterminedBalances(msg.predeterminedBalances) : undefined;
    this.approvalAmounts = msg.approvalAmounts ? new ApprovalAmounts(msg.approvalAmounts) : undefined;
    this.maxNumTransfers = msg.maxNumTransfers ? new MaxNumTransfers(msg.maxNumTransfers) : undefined;
    this.autoDeletionOptions = msg.autoDeletionOptions ? new AutoDeletionOptions(msg.autoDeletionOptions) : undefined;
    this.requireToEqualsInitiatedBy = msg.requireToEqualsInitiatedBy;
    this.requireFromEqualsInitiatedBy = msg.requireFromEqualsInitiatedBy;
    this.requireToDoesNotEqualInitiatedBy = msg.requireToDoesNotEqualInitiatedBy;
    this.requireFromDoesNotEqualInitiatedBy = msg.requireFromDoesNotEqualInitiatedBy;
    this.overridesFromOutgoingApprovals = msg.overridesFromOutgoingApprovals;
    this.overridesToIncomingApprovals = msg.overridesToIncomingApprovals;
    this.coinTransfers = msg.coinTransfers ? msg.coinTransfers.map((x) => new CoinTransfer(x)) : undefined;
    this.userApprovalSettings = msg.userApprovalSettings ? new UserApprovalSettings(msg.userApprovalSettings) : undefined;
    this.dynamicStoreChallenges = msg.dynamicStoreChallenges?.map((x) => new DynamicStoreChallenge(x));
    this.ethSignatureChallenges = msg.ethSignatureChallenges?.map((x) => new ETHSignatureChallenge(x));
    this.senderChecks = msg.senderChecks ? new AddressChecks(msg.senderChecks) : undefined;
    this.recipientChecks = msg.recipientChecks ? new AddressChecks(msg.recipientChecks) : undefined;
    this.initiatorChecks = msg.initiatorChecks ? new AddressChecks(msg.initiatorChecks) : undefined;
    this.altTimeChecks = msg.altTimeChecks ? new AltTimeChecks<T>(msg.altTimeChecks) : undefined;
    this.mustPrioritize = msg.mustPrioritize;
    this.votingChallenges = msg.votingChallenges?.map((x) => new VotingChallenge(x));
    this.evmQueryChallenges = msg.evmQueryChallenges?.map((x) => new EVMQueryChallenge(x));
    this.allowBackedMinting = msg.allowBackedMinting;
    this.allowSpecialWrapping = msg.allowSpecialWrapping;
  }

  clone(): ApprovalCriteria<T> {
    if (this.constructor !== ApprovalCriteria) return super.clone();
    const out = Object.create(ApprovalCriteria.prototype) as ApprovalCriteria<T>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallenge ? x.clone() : new MerkleChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x.clone() : new MustOwnTokens(deepCopyPrimitives(x))))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? this.predeterminedBalances.constructor === PredeterminedBalances
        ? this.predeterminedBalances.clone()
        : new PredeterminedBalances(deepCopyPrimitives(this.predeterminedBalances))
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? this.approvalAmounts.constructor === ApprovalAmounts
        ? this.approvalAmounts.clone()
        : new ApprovalAmounts(deepCopyPrimitives(this.approvalAmounts))
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? this.maxNumTransfers.constructor === MaxNumTransfers
        ? this.maxNumTransfers.clone()
        : new MaxNumTransfers(deepCopyPrimitives(this.maxNumTransfers))
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? this.autoDeletionOptions.constructor === AutoDeletionOptions
        ? this.autoDeletionOptions.clone()
        : new AutoDeletionOptions(deepCopyPrimitives(this.autoDeletionOptions))
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.overridesFromOutgoingApprovals = this.overridesFromOutgoingApprovals;
    out.overridesToIncomingApprovals = this.overridesToIncomingApprovals;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x.clone() : new CoinTransfer(deepCopyPrimitives(x))))
      : undefined;
    out.userApprovalSettings = this.userApprovalSettings
      ? this.userApprovalSettings.constructor === UserApprovalSettings
        ? this.userApprovalSettings.clone()
        : new UserApprovalSettings(deepCopyPrimitives(this.userApprovalSettings))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) =>
          x?.constructor === DynamicStoreChallenge ? x.clone() : new DynamicStoreChallenge(deepCopyPrimitives(x))
        )
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) =>
          x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))
        )
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.senderChecks))
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.recipientChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? this.altTimeChecks.constructor === AltTimeChecks
        ? this.altTimeChecks.clone()
        : new AltTimeChecks(deepCopyPrimitives(this.altTimeChecks))
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x.clone() : new VotingChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((x) => (x?.constructor === EVMQueryChallenge ? x.clone() : new EVMQueryChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.allowBackedMinting = this.allowBackedMinting;
    out.allowSpecialWrapping = this.allowSpecialWrapping;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ApprovalCriteria<U> {
    if (this.constructor !== ApprovalCriteria || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalCriteria<U>;
    }
    const out = Object.create(ApprovalCriteria.prototype) as ApprovalCriteria<U>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallenge ? x : new MerkleChallenge(x)).convert(convertFunction))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x : new MustOwnTokens(x)).convert(convertFunction))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? (this.predeterminedBalances.constructor === PredeterminedBalances
          ? this.predeterminedBalances
          : new PredeterminedBalances(this.predeterminedBalances)
        ).convert(convertFunction)
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? (this.approvalAmounts.constructor === ApprovalAmounts ? this.approvalAmounts : new ApprovalAmounts(this.approvalAmounts)).convert(
          convertFunction
        )
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? (this.maxNumTransfers.constructor === MaxNumTransfers ? this.maxNumTransfers : new MaxNumTransfers(this.maxNumTransfers)).convert(
          convertFunction
        )
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? (this.autoDeletionOptions.constructor === AutoDeletionOptions
          ? this.autoDeletionOptions
          : new AutoDeletionOptions(this.autoDeletionOptions)
        ).convert(convertFunction)
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.overridesFromOutgoingApprovals = this.overridesFromOutgoingApprovals;
    out.overridesToIncomingApprovals = this.overridesToIncomingApprovals;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x : new CoinTransfer(x)).convert(convertFunction))
      : undefined;
    out.userApprovalSettings = this.userApprovalSettings
      ? (this.userApprovalSettings.constructor === UserApprovalSettings
          ? this.userApprovalSettings
          : new UserApprovalSettings(this.userApprovalSettings)
        ).convert(convertFunction)
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x : new DynamicStoreChallenge(x)).convert(convertFunction))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(x)))
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(this.senderChecks)
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(this.recipientChecks)
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(this.initiatorChecks)
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? (this.altTimeChecks.constructor === AltTimeChecks ? this.altTimeChecks : new AltTimeChecks(this.altTimeChecks)).convert(convertFunction)
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x : new VotingChallenge(x)).convert(convertFunction))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((x) => (x?.constructor === EVMQueryChallenge ? x : new EVMQueryChallenge(x)).convert(convertFunction))
      : undefined;
    out.allowBackedMinting = this.allowBackedMinting;
    out.allowSpecialWrapping = this.allowSpecialWrapping;
    return out;
  }

  toProto(): prototokenization.ApprovalCriteria {
    const converted = this.convert(Stringify) as any;
    return new prototokenization.ApprovalCriteria({
      ...converted,
      merkleChallenges: this.merkleChallenges?.map((x) => x.toProto()),
      ethSignatureChallenges: this.ethSignatureChallenges?.map((x) => x.toProto()),
      votingChallenges: this.votingChallenges?.map((x) => x.toProto()),
      evmQueryChallenges: this.evmQueryChallenges?.map((x) => x.toProto())
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ApprovalCriteria<U> {
    return ApprovalCriteria.fromProto(prototokenization.ApprovalCriteria.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ApprovalCriteria<U> {
    return ApprovalCriteria.fromProto(prototokenization.ApprovalCriteria.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.ApprovalCriteria, convertFunction: (item: NumberType) => U): ApprovalCriteria<U> {
    return new ApprovalCriteria<U>({
      merkleChallenges: item.merkleChallenges.map((x) => MerkleChallenge.fromProto(x, convertFunction)),
      mustOwnTokens: item.mustOwnTokens.map((x) => MustOwnTokens.fromProto(x, convertFunction)),
      predeterminedBalances: item.predeterminedBalances ? PredeterminedBalances.fromProto(item.predeterminedBalances, convertFunction) : undefined,
      approvalAmounts: item.approvalAmounts ? ApprovalAmounts.fromProto(item.approvalAmounts, convertFunction) : undefined,
      maxNumTransfers: item.maxNumTransfers ? MaxNumTransfers.fromProto(item.maxNumTransfers, convertFunction) : undefined,
      autoDeletionOptions: item.autoDeletionOptions ? AutoDeletionOptions.fromProto(item.autoDeletionOptions, convertFunction) : undefined,
      coinTransfers: item.coinTransfers ? item.coinTransfers.map((x) => CoinTransfer.fromProto(x, convertFunction)) : undefined,
      requireToEqualsInitiatedBy: item.requireToEqualsInitiatedBy,
      requireFromEqualsInitiatedBy: item.requireFromEqualsInitiatedBy,
      requireToDoesNotEqualInitiatedBy: item.requireToDoesNotEqualInitiatedBy,
      requireFromDoesNotEqualInitiatedBy: item.requireFromDoesNotEqualInitiatedBy,
      overridesFromOutgoingApprovals: item.overridesFromOutgoingApprovals,
      overridesToIncomingApprovals: item.overridesToIncomingApprovals,
      userApprovalSettings: item.userApprovalSettings ? UserApprovalSettings.fromProto(item.userApprovalSettings, convertFunction) : undefined,
      dynamicStoreChallenges: item.dynamicStoreChallenges
        ? item.dynamicStoreChallenges.map((x) => DynamicStoreChallenge.fromProto(x, convertFunction))
        : undefined,
      ethSignatureChallenges: item.ethSignatureChallenges ? item.ethSignatureChallenges.map((x) => ETHSignatureChallenge.fromProto(x)) : undefined,
      senderChecks: item.senderChecks ? AddressChecks.fromProto(item.senderChecks) : undefined,
      recipientChecks: item.recipientChecks ? AddressChecks.fromProto(item.recipientChecks) : undefined,
      initiatorChecks: item.initiatorChecks ? AddressChecks.fromProto(item.initiatorChecks) : undefined,
      altTimeChecks: item.altTimeChecks ? AltTimeChecks.fromProto(item.altTimeChecks, convertFunction) : undefined,
      mustPrioritize: item.mustPrioritize,
      votingChallenges: item.votingChallenges ? item.votingChallenges.map((x) => VotingChallenge.fromProto(x, convertFunction)) : undefined,
      evmQueryChallenges: item.evmQueryChallenges ? item.evmQueryChallenges.map((x) => EVMQueryChallenge.fromProto(x, convertFunction)) : undefined,
      allowBackedMinting: item.allowBackedMinting,
      allowSpecialWrapping: item.allowSpecialWrapping
    });
  }

  toBech32Addresses(prefix: string): ApprovalCriteria<T> {
    return new ApprovalCriteria({
      ...this,
      coinTransfers: this.coinTransfers?.map((x) => x.toBech32Addresses(prefix))
    });
  }
}

/**
 * @category Approvals / Transferability
 */
export interface iUserOutgoingApprovalWithDetails<T extends NumberType> extends iUserOutgoingApproval<T> {
  /** The populated address list for the toListId */
  toList: iAddressList;
  /** The populated address list for the initiatedByListId */
  initiatedByList: iAddressList;
  approvalCriteria?: iOutgoingApprovalCriteriaWithDetails<T>;
  details?: iApprovalInfoDetails;
}

/**
 * @category Approvals / Transferability
 */
export class UserOutgoingApprovalWithDetails<T extends NumberType> extends UserOutgoingApproval<T> implements iUserOutgoingApprovalWithDetails<T> {
  toList: AddressList;
  initiatedByList: AddressList;
  approvalCriteria?: OutgoingApprovalCriteriaWithDetails<T> | undefined;
  details?: iApprovalInfoDetails | undefined;

  constructor(data: iUserOutgoingApprovalWithDetails<T>) {
    super(data);
    this.toList = new AddressList(data.toList);
    this.initiatedByList = new AddressList(data.initiatedByList);
    this.approvalCriteria = data.approvalCriteria ? new OutgoingApprovalCriteriaWithDetails(data.approvalCriteria) : undefined;
    this.details = data.details ? new ApprovalInfoDetails(data.details) : undefined;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserOutgoingApprovalWithDetails<U> {
    if (this.constructor !== UserOutgoingApprovalWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserOutgoingApprovalWithDetails<U>;
    }
    const out = Object.create(UserOutgoingApprovalWithDetails.prototype) as UserOutgoingApprovalWithDetails<U>;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes =
      this.transferTimes instanceof UintRangeArray
        ? this.transferTimes.convert(convertFunction)
        : UintRangeArray.From(this.transferTimes).convert(convertFunction);
    out.tokenIds =
      this.tokenIds instanceof UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.ownershipTimes =
      this.ownershipTimes instanceof UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.version =
      typeof this.version === 'bigint' || typeof this.version === 'number' || typeof this.version === 'string'
        ? convertFunction(this.version)
        : (undefined as unknown as U);
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    out.approvalCriteria = this.approvalCriteria
      ? (this.approvalCriteria.constructor === OutgoingApprovalCriteriaWithDetails
          ? this.approvalCriteria
          : new OutgoingApprovalCriteriaWithDetails(this.approvalCriteria)
        ).convert(convertFunction)
      : undefined;
    out.details = this.details
      ? this.details.constructor === ApprovalInfoDetails
        ? (this.details as ApprovalInfoDetails<T>).clone()
        : new ApprovalInfoDetails(deepCopyPrimitives(this.details))
      : undefined;
    return out;
  }

  clone(): UserOutgoingApprovalWithDetails<T> {
    if (this.constructor !== UserOutgoingApprovalWithDetails) {
      return super.clone() as UserOutgoingApprovalWithDetails<T>;
    }
    const out = Object.create(UserOutgoingApprovalWithDetails.prototype) as UserOutgoingApprovalWithDetails<T>;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.version = this.version;
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    out.approvalCriteria = this.approvalCriteria
      ? this.approvalCriteria.constructor === OutgoingApprovalCriteriaWithDetails
        ? this.approvalCriteria.clone()
        : new OutgoingApprovalCriteriaWithDetails(deepCopyPrimitives(this.approvalCriteria))
      : undefined;
    out.details = this.details
      ? this.details.constructor === ApprovalInfoDetails
        ? (this.details as ApprovalInfoDetails<T>).clone()
        : new ApprovalInfoDetails(deepCopyPrimitives(this.details))
      : undefined;
    return out;
  }

  castToCollectionTransfer(fromAddress: string): CollectionApprovalWithDetails<T> {
    return new CollectionApprovalWithDetails({
      ...this,
      fromListId: fromAddress,
      fromList: getReservedAddressList(fromAddress) as AddressList,
      approvalCriteria: this.approvalCriteria?.castToCollectionApprovalCriteria()
    });
  }

  castToUniversalPermission(fromAddress: string): UniversalPermission {
    return this.castToCollectionTransfer(fromAddress).castToUniversalPermission();
  }
}

/**
 * @category Approvals / Transferability
 */
export class UserIncomingApprovalWithDetails<T extends NumberType> extends UserIncomingApproval<T> implements iUserIncomingApprovalWithDetails<T> {
  details?: ApprovalInfoDetails<T>;
  fromList: AddressList;
  initiatedByList: AddressList;
  approvalCriteria?: IncomingApprovalCriteriaWithDetails<T> | undefined;

  constructor(data: iUserIncomingApprovalWithDetails<T>) {
    super(data);
    this.details = data.details ? new ApprovalInfoDetails(data.details) : undefined;
    this.fromList = new AddressList(data.fromList);
    this.initiatedByList = new AddressList(data.initiatedByList);
    this.approvalCriteria = data.approvalCriteria ? new IncomingApprovalCriteriaWithDetails(data.approvalCriteria) : undefined;
  }

  clone(): UserIncomingApprovalWithDetails<T> {
    if (this.constructor !== UserIncomingApprovalWithDetails) {
      return super.clone() as UserIncomingApprovalWithDetails<T>;
    }
    const out = Object.create(UserIncomingApprovalWithDetails.prototype) as UserIncomingApprovalWithDetails<T>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.version = this.version;
    out.details = this.details
      ? this.details.constructor === ApprovalInfoDetails
        ? this.details.clone()
        : new ApprovalInfoDetails<T>(deepCopyPrimitives(this.details))
      : undefined;
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    out.approvalCriteria = this.approvalCriteria
      ? this.approvalCriteria.constructor === IncomingApprovalCriteriaWithDetails
        ? this.approvalCriteria.clone()
        : new IncomingApprovalCriteriaWithDetails(deepCopyPrimitives(this.approvalCriteria))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserIncomingApprovalWithDetails<U> {
    if (this.constructor !== UserIncomingApprovalWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserIncomingApprovalWithDetails<U>;
    }
    const out = Object.create(UserIncomingApprovalWithDetails.prototype) as UserIncomingApprovalWithDetails<U>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes =
      this.transferTimes instanceof UintRangeArray
        ? this.transferTimes.convert(convertFunction)
        : UintRangeArray.From(this.transferTimes).convert(convertFunction);
    out.tokenIds =
      this.tokenIds instanceof UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.ownershipTimes =
      this.ownershipTimes instanceof UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.version =
      typeof this.version === 'bigint' || typeof this.version === 'number' || typeof this.version === 'string'
        ? convertFunction(this.version)
        : (undefined as unknown as U);
    out.details = this.details
      ? this.details.constructor === ApprovalInfoDetails
        ? (this.details.clone() as unknown as ApprovalInfoDetails<U>)
        : new ApprovalInfoDetails<U>(deepCopyPrimitives(this.details))
      : undefined;
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    out.approvalCriteria = this.approvalCriteria
      ? (this.approvalCriteria.constructor === IncomingApprovalCriteriaWithDetails
          ? this.approvalCriteria
          : new IncomingApprovalCriteriaWithDetails(this.approvalCriteria)
        ).convert(convertFunction)
      : undefined;
    return out;
  }

  castToCollectionTransfer(toAddress: string): CollectionApprovalWithDetails<T> {
    return new CollectionApprovalWithDetails({
      ...this,
      toList: getReservedAddressList(toAddress) as AddressList,
      toListId: toAddress,
      approvalCriteria: this.approvalCriteria?.castToCollectionApprovalCriteria()
    });
  }

  castToUniversalPermission(toAddress: string): UniversalPermission {
    return this.castToCollectionTransfer(toAddress).castToUniversalPermission();
  }
}

/**
 * @remarks
 * **Codes**
 * 1. Generate N codes privately
 * 2. Hash each code
 * 3. Store the hashed codes publicly on IPFS via this struct
 * 4. When a user enters a code, we hash it and check if it matches any of the hashed codes. This way, the codes are never stored publicly on IPFS and only known by the generator of the codes.
 *
 * **Whitelist**
 * For storing a public whitelist of addresses (with useCreatorAddressAsLeaf = true), hashing complicates everything because the whitelist can be stored publicly.
 * 1. Generate N whitelist addresses
 * 2. Store the addresses publicly on IPFS via this struct
 * 3. When a user enters an address, we check if it matches any of the addresses.
 *
 * @category Interfaces
 */
export interface iChallengeDetails<T extends NumberType> {
  /** The leaves of the Merkle tree. Leaves should be considered public. Use preimages for the private codes + isHashed. For whitelist trees, these can be the plaintext BitBadges addresses. */
  leaves: string[];
  /** True if the leaves are hashed. Hash(preimage[i]) = leaves[i] */
  isHashed: boolean;

  /** The preimages of the leaves (only used if isHashed = true). Oftentimes, this is used for private codes so should not be present when user-facing. */
  preimages?: string[];
  /** Seed code for generating the leaves */
  seedCode?: string;
  /** The Merkle tree */
  tree?: MerkleTree;
  /** The Merkle tree options for how to build it */
  treeOptions?: MerkleTreeJsOptions;
  /** The number of leaves in the Merkle tree. This takes priority over leaves.length if defined (used for buffer time between leaf generation and leaf length select) */
  numLeaves?: T;
  /** The current code being used for the challenge. Used behind the scenes */
  currCode?: T;
}

/**
 * @category Approvals / Transferability
 */
export class ChallengeDetails<T extends NumberType> extends BaseNumberTypeClass<ChallengeDetails<T>> implements iChallengeDetails<T> {
  treeOptions?: MerkleTreeJsOptions;
  numLeaves?: T;
  leaves: string[];
  isHashed: boolean;
  preimages?: string[] | undefined;
  seedCode?: string | undefined;
  tree?: MerkleTree | undefined;

  constructor(data: iChallengeDetails<T>) {
    super();
    this.treeOptions = data.treeOptions;
    this.numLeaves = data.numLeaves;
    this.leaves = data.leaves;
    this.isHashed = data.isHashed;
    this.preimages = data.preimages;
    this.seedCode = data.seedCode;
  }

  getNumberFieldNames(): string[] {
    return ['numLeaves'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ChallengeDetails<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ChallengeDetails<U>;
  }
}

/**
 * @category Interfaces
 */
export interface iChallengeInfoDetails<T extends NumberType> {
  /** The challenge details of the claim / approval */
  challengeDetails: iChallengeDetails<T>;

  claim?: iClaimDetails<T>;
}

/**
 * @category Interfaces
 */
export interface iChallengeInfoDetailsUpdate<T extends NumberType> {
  /** The challenge details of the claim / approval */
  challengeDetails: iChallengeDetails<T>;

  claim?: CreateClaimRequest<T>;
}

/**
 * @category Interfaces
 */
export interface iApprovalInfoDetails {
  name: string;
  description: string;
  image: string;
}

/**
 * @category Approvals / Transferability
 */
export class ChallengeInfoDetails<T extends NumberType> extends BaseNumberTypeClass<ChallengeInfoDetails<T>> implements iChallengeInfoDetails<T> {
  challengeDetails: ChallengeDetails<T>;
  claim?: ClaimDetails<T>;

  constructor(data: iChallengeInfoDetails<T>) {
    super();
    this.challengeDetails = new ChallengeDetails(data.challengeDetails);
    this.claim = data.claim ? new ClaimDetails(data.claim) : undefined;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ChallengeInfoDetails<U> {
    return new ChallengeInfoDetails(
      deepCopyPrimitives({
        ...this,
        challengeDetails: this.challengeDetails.convert(convertFunction),
        claim: this.claim ? this.claim.convert(convertFunction) : undefined
      })
    );
  }
}

/**
 * @category Approvals / Transferability
 */
export class ApprovalInfoDetails<T extends NumberType> extends BaseNumberTypeClass<ApprovalInfoDetails<T>> implements iApprovalInfoDetails {
  name: string;
  description: string;
  image: string;

  constructor(data: iApprovalInfoDetails) {
    super();
    this.name = data.name;
    this.description = data.description;
    this.image = data.image;
  }

  clone(): ApprovalInfoDetails<T> {
    if (this.constructor !== ApprovalInfoDetails) return super.clone();
    return new ApprovalInfoDetails<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ApprovalInfoDetails<U> {
    if (this.constructor !== ApprovalInfoDetails) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalInfoDetails<U>;
    }
    return new ApprovalInfoDetails<U>(this);
  }
}

/**
 * @category Interfaces
 */
export interface iMerkleChallengeWithDetails<T extends NumberType> extends iMerkleChallenge<T> {
  challengeInfoDetails: iChallengeInfoDetails<T>;
}

/**
 * @category Approvals / Transferability
 */
export class MerkleChallengeWithDetails<T extends NumberType> extends MerkleChallenge<T> implements iMerkleChallengeWithDetails<T> {
  challengeInfoDetails: ChallengeInfoDetails<T>;

  constructor(data: iMerkleChallengeWithDetails<T>) {
    super(data);
    this.challengeInfoDetails = new ChallengeInfoDetails(data.challengeInfoDetails);
  }

  getNumberFieldNames(): string[] {
    return super.getNumberFieldNames().concat(this.challengeInfoDetails.challengeDetails.getNumberFieldNames());
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): MerkleChallengeWithDetails<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as MerkleChallengeWithDetails<U>;
  }

  clone(): MerkleChallengeWithDetails<T> {
    return super.clone() as MerkleChallengeWithDetails<T>;
  }
}

/**
 * @category Interfaces
 */
export interface iApprovalCriteriaWithDetails<T extends NumberType> extends iApprovalCriteria<T> {
  merkleChallenges?: iMerkleChallengeWithDetails<T>[];
  evmQueryChallenges?: iEVMQueryChallengeWithDetails<T>[];
}

/**
 * @category Approvals / Transferability
 */
export class ApprovalCriteriaWithDetails<T extends NumberType> extends ApprovalCriteria<T> implements iApprovalCriteriaWithDetails<T> {
  merkleChallenges?: MerkleChallengeWithDetails<T>[];
  evmQueryChallenges?: EVMQueryChallengeWithDetails<T>[];

  constructor(data: iApprovalCriteriaWithDetails<T>) {
    super(data);
    this.merkleChallenges = data.merkleChallenges?.map((x) => new MerkleChallengeWithDetails(x));
    this.evmQueryChallenges = data.evmQueryChallenges?.map((c) =>
      c instanceof EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)
    );
  }

  clone(): ApprovalCriteriaWithDetails<T> {
    if (this.constructor !== ApprovalCriteriaWithDetails) {
      return super.clone() as ApprovalCriteriaWithDetails<T>;
    }
    const out = Object.create(ApprovalCriteriaWithDetails.prototype) as ApprovalCriteriaWithDetails<T>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallengeWithDetails ? x.clone() : new MerkleChallengeWithDetails(deepCopyPrimitives(x))))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x.clone() : new MustOwnTokens(deepCopyPrimitives(x))))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? this.predeterminedBalances.constructor === PredeterminedBalances
        ? this.predeterminedBalances.clone()
        : new PredeterminedBalances(deepCopyPrimitives(this.predeterminedBalances))
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? this.approvalAmounts.constructor === ApprovalAmounts
        ? this.approvalAmounts.clone()
        : new ApprovalAmounts(deepCopyPrimitives(this.approvalAmounts))
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? this.maxNumTransfers.constructor === MaxNumTransfers
        ? this.maxNumTransfers.clone()
        : new MaxNumTransfers(deepCopyPrimitives(this.maxNumTransfers))
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? this.autoDeletionOptions.constructor === AutoDeletionOptions
        ? this.autoDeletionOptions.clone()
        : new AutoDeletionOptions(deepCopyPrimitives(this.autoDeletionOptions))
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.overridesFromOutgoingApprovals = this.overridesFromOutgoingApprovals;
    out.overridesToIncomingApprovals = this.overridesToIncomingApprovals;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x.clone() : new CoinTransfer(deepCopyPrimitives(x))))
      : undefined;
    out.userApprovalSettings = this.userApprovalSettings
      ? this.userApprovalSettings.constructor === UserApprovalSettings
        ? this.userApprovalSettings.clone()
        : new UserApprovalSettings(deepCopyPrimitives(this.userApprovalSettings))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x.clone() : new DynamicStoreChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.senderChecks))
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.recipientChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? this.altTimeChecks.constructor === AltTimeChecks
        ? this.altTimeChecks.clone()
        : new AltTimeChecks<T>(deepCopyPrimitives(this.altTimeChecks))
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x.clone() : new VotingChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          c?.constructor === EVMQueryChallengeWithDetails ? c.clone() : new EVMQueryChallengeWithDetails(deepCopyPrimitives(c))
        )
      : undefined;
    out.allowBackedMinting = this.allowBackedMinting;
    out.allowSpecialWrapping = this.allowSpecialWrapping;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ApprovalCriteriaWithDetails<U> {
    if (this.constructor !== ApprovalCriteriaWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalCriteriaWithDetails<U>;
    }
    const out = Object.create(ApprovalCriteriaWithDetails.prototype) as ApprovalCriteriaWithDetails<U>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) =>
          (x?.constructor === MerkleChallengeWithDetails ? x : new MerkleChallengeWithDetails(x)).convert(convertFunction)
        )
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x : new MustOwnTokens(x)).convert(convertFunction))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? (this.predeterminedBalances.constructor === PredeterminedBalances
          ? this.predeterminedBalances
          : new PredeterminedBalances(this.predeterminedBalances)
        ).convert(convertFunction)
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? (this.approvalAmounts.constructor === ApprovalAmounts ? this.approvalAmounts : new ApprovalAmounts(this.approvalAmounts)).convert(
          convertFunction
        )
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? (this.maxNumTransfers.constructor === MaxNumTransfers ? this.maxNumTransfers : new MaxNumTransfers(this.maxNumTransfers)).convert(
          convertFunction
        )
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? (this.autoDeletionOptions.constructor === AutoDeletionOptions
          ? this.autoDeletionOptions
          : new AutoDeletionOptions(this.autoDeletionOptions)
        ).convert(convertFunction)
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.overridesFromOutgoingApprovals = this.overridesFromOutgoingApprovals;
    out.overridesToIncomingApprovals = this.overridesToIncomingApprovals;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x : new CoinTransfer(x)).convert(convertFunction))
      : undefined;
    out.userApprovalSettings = this.userApprovalSettings
      ? (this.userApprovalSettings.constructor === UserApprovalSettings
          ? this.userApprovalSettings
          : new UserApprovalSettings(this.userApprovalSettings)
        ).convert(convertFunction)
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x : new DynamicStoreChallenge(x)).convert(convertFunction))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.senderChecks))
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.recipientChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? (this.altTimeChecks.constructor === AltTimeChecks ? this.altTimeChecks : new AltTimeChecks<T>(this.altTimeChecks)).convert(convertFunction)
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x : new VotingChallenge(x)).convert(convertFunction))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          (c?.constructor === EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)).convert(convertFunction)
        )
      : undefined;
    out.allowBackedMinting = this.allowBackedMinting;
    out.allowSpecialWrapping = this.allowSpecialWrapping;
    return out;
  }
}

/**
 * @category Interfaces
 */
export interface iIncomingApprovalCriteriaWithDetails<T extends NumberType> extends iIncomingApprovalCriteria<T> {
  merkleChallenges?: iMerkleChallengeWithDetails<T>[];
  evmQueryChallenges?: iEVMQueryChallengeWithDetails<T>[];
}

/**
 * @category Approvals / Transferability
 */
export class IncomingApprovalCriteriaWithDetails<T extends NumberType>
  extends IncomingApprovalCriteria<T>
  implements iIncomingApprovalCriteriaWithDetails<T>
{
  merkleChallenges?: MerkleChallengeWithDetails<T>[];
  evmQueryChallenges?: EVMQueryChallengeWithDetails<T>[];

  constructor(data: iIncomingApprovalCriteriaWithDetails<T>) {
    super(data);
    this.merkleChallenges = data.merkleChallenges?.map((x) => new MerkleChallengeWithDetails(x));
    this.evmQueryChallenges = data.evmQueryChallenges?.map((c) =>
      c instanceof EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)
    );
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): IncomingApprovalCriteriaWithDetails<U> {
    if (this.constructor !== IncomingApprovalCriteriaWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as IncomingApprovalCriteriaWithDetails<U>;
    }
    const out = Object.create(IncomingApprovalCriteriaWithDetails.prototype) as IncomingApprovalCriteriaWithDetails<U>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) =>
          (x?.constructor === MerkleChallengeWithDetails ? x : new MerkleChallengeWithDetails(x)).convert(convertFunction)
        )
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x : new MustOwnTokens(x)).convert(convertFunction))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? (this.predeterminedBalances.constructor === PredeterminedBalances
          ? this.predeterminedBalances
          : new PredeterminedBalances(this.predeterminedBalances)
        ).convert(convertFunction)
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? (this.approvalAmounts.constructor === ApprovalAmounts ? this.approvalAmounts : new ApprovalAmounts(this.approvalAmounts)).convert(
          convertFunction
        )
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? (this.maxNumTransfers.constructor === MaxNumTransfers ? this.maxNumTransfers : new MaxNumTransfers(this.maxNumTransfers)).convert(
          convertFunction
        )
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? (this.autoDeletionOptions.constructor === AutoDeletionOptions
          ? this.autoDeletionOptions
          : new AutoDeletionOptions(this.autoDeletionOptions)
        ).convert(convertFunction)
      : undefined;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x : new CoinTransfer(x)).convert(convertFunction))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x : new DynamicStoreChallenge(x)).convert(convertFunction))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.senderChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? (this.altTimeChecks.constructor === AltTimeChecks ? this.altTimeChecks : new AltTimeChecks<T>(this.altTimeChecks)).convert(convertFunction)
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x : new VotingChallenge(x)).convert(convertFunction))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          (c?.constructor === EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)).convert(convertFunction)
        )
      : undefined;
    return out;
  }

  clone(): IncomingApprovalCriteriaWithDetails<T> {
    if (this.constructor !== IncomingApprovalCriteriaWithDetails) {
      return super.clone() as IncomingApprovalCriteriaWithDetails<T>;
    }
    const out = Object.create(IncomingApprovalCriteriaWithDetails.prototype) as IncomingApprovalCriteriaWithDetails<T>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallengeWithDetails ? x.clone() : new MerkleChallengeWithDetails(deepCopyPrimitives(x))))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x.clone() : new MustOwnTokens(deepCopyPrimitives(x))))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? this.predeterminedBalances.constructor === PredeterminedBalances
        ? this.predeterminedBalances.clone()
        : new PredeterminedBalances(deepCopyPrimitives(this.predeterminedBalances))
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? this.approvalAmounts.constructor === ApprovalAmounts
        ? this.approvalAmounts.clone()
        : new ApprovalAmounts(deepCopyPrimitives(this.approvalAmounts))
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? this.maxNumTransfers.constructor === MaxNumTransfers
        ? this.maxNumTransfers.clone()
        : new MaxNumTransfers(deepCopyPrimitives(this.maxNumTransfers))
      : undefined;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? this.autoDeletionOptions.constructor === AutoDeletionOptions
        ? this.autoDeletionOptions.clone()
        : new AutoDeletionOptions(deepCopyPrimitives(this.autoDeletionOptions))
      : undefined;
    out.requireFromEqualsInitiatedBy = this.requireFromEqualsInitiatedBy;
    out.requireFromDoesNotEqualInitiatedBy = this.requireFromDoesNotEqualInitiatedBy;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x.clone() : new CoinTransfer(deepCopyPrimitives(x))))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x.clone() : new DynamicStoreChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.senderChecks = this.senderChecks
      ? this.senderChecks.constructor === AddressChecks
        ? this.senderChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.senderChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? this.altTimeChecks.constructor === AltTimeChecks
        ? this.altTimeChecks.clone()
        : new AltTimeChecks<T>(deepCopyPrimitives(this.altTimeChecks))
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x.clone() : new VotingChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          c?.constructor === EVMQueryChallengeWithDetails ? c.clone() : new EVMQueryChallengeWithDetails(deepCopyPrimitives(c))
        )
      : undefined;
    return out;
  }

  castToCollectionApprovalCriteria(): ApprovalCriteriaWithDetails<T> {
    return new ApprovalCriteriaWithDetails({
      approvalAmounts: this.approvalAmounts,
      maxNumTransfers: this.maxNumTransfers,
      requireFromEqualsInitiatedBy: this.requireFromEqualsInitiatedBy,
      requireFromDoesNotEqualInitiatedBy: this.requireFromDoesNotEqualInitiatedBy,
      predeterminedBalances: this.predeterminedBalances,
      merkleChallenges: this.merkleChallenges,
      coinTransfers: this.coinTransfers,
      autoDeletionOptions: this.autoDeletionOptions,
      mustOwnTokens: this.mustOwnTokens,
      dynamicStoreChallenges: this.dynamicStoreChallenges,
      ethSignatureChallenges: this.ethSignatureChallenges,
      senderChecks: this.senderChecks,
      initiatorChecks: this.initiatorChecks,
      altTimeChecks: this.altTimeChecks,
      votingChallenges: this.votingChallenges,
      evmQueryChallenges: this.evmQueryChallenges,

      requireToEqualsInitiatedBy: false,
      requireToDoesNotEqualInitiatedBy: false,
      overridesFromOutgoingApprovals: false,
      overridesToIncomingApprovals: false
    });
  }
}

/**
 * @category Interfaces
 */
export interface iOutgoingApprovalCriteriaWithDetails<T extends NumberType> extends iOutgoingApprovalCriteria<T> {
  merkleChallenges?: iMerkleChallengeWithDetails<T>[];
  evmQueryChallenges?: iEVMQueryChallengeWithDetails<T>[];
}

/**
 * @category Approvals / Transferability
 */
export class OutgoingApprovalCriteriaWithDetails<T extends NumberType>
  extends OutgoingApprovalCriteria<T>
  implements iOutgoingApprovalCriteriaWithDetails<T>
{
  merkleChallenges?: MerkleChallengeWithDetails<T>[];
  evmQueryChallenges?: EVMQueryChallengeWithDetails<T>[];

  constructor(data: iOutgoingApprovalCriteriaWithDetails<T>) {
    super(data);
    this.merkleChallenges = data.merkleChallenges?.map((x) => new MerkleChallengeWithDetails(x));
    this.evmQueryChallenges = data.evmQueryChallenges?.map((c) =>
      c instanceof EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)
    );
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): OutgoingApprovalCriteriaWithDetails<U> {
    if (this.constructor !== OutgoingApprovalCriteriaWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as OutgoingApprovalCriteriaWithDetails<U>;
    }
    const out = Object.create(OutgoingApprovalCriteriaWithDetails.prototype) as OutgoingApprovalCriteriaWithDetails<U>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) =>
          (x?.constructor === MerkleChallengeWithDetails ? x : new MerkleChallengeWithDetails(x)).convert(convertFunction)
        )
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x : new MustOwnTokens(x)).convert(convertFunction))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? (this.predeterminedBalances.constructor === PredeterminedBalances
          ? this.predeterminedBalances
          : new PredeterminedBalances(this.predeterminedBalances)
        ).convert(convertFunction)
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? (this.approvalAmounts.constructor === ApprovalAmounts ? this.approvalAmounts : new ApprovalAmounts(this.approvalAmounts)).convert(
          convertFunction
        )
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? (this.maxNumTransfers.constructor === MaxNumTransfers ? this.maxNumTransfers : new MaxNumTransfers(this.maxNumTransfers)).convert(
          convertFunction
        )
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? (this.autoDeletionOptions.constructor === AutoDeletionOptions
          ? this.autoDeletionOptions
          : new AutoDeletionOptions(this.autoDeletionOptions)
        ).convert(convertFunction)
      : undefined;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x : new CoinTransfer(x)).convert(convertFunction))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x : new DynamicStoreChallenge(x)).convert(convertFunction))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.recipientChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? (this.altTimeChecks.constructor === AltTimeChecks ? this.altTimeChecks : new AltTimeChecks<T>(this.altTimeChecks)).convert(convertFunction)
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x : new VotingChallenge(x)).convert(convertFunction))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          (c?.constructor === EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)).convert(convertFunction)
        )
      : undefined;
    return out;
  }

  clone(): OutgoingApprovalCriteriaWithDetails<T> {
    if (this.constructor !== OutgoingApprovalCriteriaWithDetails) {
      return super.clone() as OutgoingApprovalCriteriaWithDetails<T>;
    }
    const out = Object.create(OutgoingApprovalCriteriaWithDetails.prototype) as OutgoingApprovalCriteriaWithDetails<T>;
    out.merkleChallenges = this.merkleChallenges
      ? this.merkleChallenges.map((x) => (x?.constructor === MerkleChallengeWithDetails ? x.clone() : new MerkleChallengeWithDetails(deepCopyPrimitives(x))))
      : undefined;
    out.mustOwnTokens = this.mustOwnTokens
      ? this.mustOwnTokens.map((x) => (x?.constructor === MustOwnTokens ? x.clone() : new MustOwnTokens(deepCopyPrimitives(x))))
      : undefined;
    out.predeterminedBalances = this.predeterminedBalances
      ? this.predeterminedBalances.constructor === PredeterminedBalances
        ? this.predeterminedBalances.clone()
        : new PredeterminedBalances(deepCopyPrimitives(this.predeterminedBalances))
      : undefined;
    out.approvalAmounts = this.approvalAmounts
      ? this.approvalAmounts.constructor === ApprovalAmounts
        ? this.approvalAmounts.clone()
        : new ApprovalAmounts(deepCopyPrimitives(this.approvalAmounts))
      : undefined;
    out.maxNumTransfers = this.maxNumTransfers
      ? this.maxNumTransfers.constructor === MaxNumTransfers
        ? this.maxNumTransfers.clone()
        : new MaxNumTransfers(deepCopyPrimitives(this.maxNumTransfers))
      : undefined;
    out.requireToEqualsInitiatedBy = this.requireToEqualsInitiatedBy;
    out.requireToDoesNotEqualInitiatedBy = this.requireToDoesNotEqualInitiatedBy;
    out.autoDeletionOptions = this.autoDeletionOptions
      ? this.autoDeletionOptions.constructor === AutoDeletionOptions
        ? this.autoDeletionOptions.clone()
        : new AutoDeletionOptions(deepCopyPrimitives(this.autoDeletionOptions))
      : undefined;
    out.coinTransfers = this.coinTransfers
      ? this.coinTransfers.map((x) => (x?.constructor === CoinTransfer ? x.clone() : new CoinTransfer(deepCopyPrimitives(x))))
      : undefined;
    out.dynamicStoreChallenges = this.dynamicStoreChallenges
      ? this.dynamicStoreChallenges.map((x) => (x?.constructor === DynamicStoreChallenge ? x.clone() : new DynamicStoreChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.ethSignatureChallenges = this.ethSignatureChallenges
      ? this.ethSignatureChallenges.map((x) => (x?.constructor === ETHSignatureChallenge ? x.clone() : new ETHSignatureChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.recipientChecks = this.recipientChecks
      ? this.recipientChecks.constructor === AddressChecks
        ? this.recipientChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.recipientChecks))
      : undefined;
    out.initiatorChecks = this.initiatorChecks
      ? this.initiatorChecks.constructor === AddressChecks
        ? this.initiatorChecks.clone()
        : new AddressChecks(deepCopyPrimitives(this.initiatorChecks))
      : undefined;
    out.altTimeChecks = this.altTimeChecks
      ? this.altTimeChecks.constructor === AltTimeChecks
        ? this.altTimeChecks.clone()
        : new AltTimeChecks<T>(deepCopyPrimitives(this.altTimeChecks))
      : undefined;
    out.mustPrioritize = this.mustPrioritize;
    out.votingChallenges = this.votingChallenges
      ? this.votingChallenges.map((x) => (x?.constructor === VotingChallenge ? x.clone() : new VotingChallenge(deepCopyPrimitives(x))))
      : undefined;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          c?.constructor === EVMQueryChallengeWithDetails ? c.clone() : new EVMQueryChallengeWithDetails(deepCopyPrimitives(c))
        )
      : undefined;
    return out;
  }

  castToCollectionApprovalCriteria(): ApprovalCriteriaWithDetails<T> {
    return new ApprovalCriteriaWithDetails({
      predeterminedBalances: this.predeterminedBalances,
      approvalAmounts: this.approvalAmounts,
      maxNumTransfers: this.maxNumTransfers,
      autoDeletionOptions: this.autoDeletionOptions,
      requireToEqualsInitiatedBy: this.requireToEqualsInitiatedBy,
      requireToDoesNotEqualInitiatedBy: this.requireToDoesNotEqualInitiatedBy,
      merkleChallenges: this.merkleChallenges,
      mustOwnTokens: this.mustOwnTokens,
      coinTransfers: this.coinTransfers,
      dynamicStoreChallenges: this.dynamicStoreChallenges,
      ethSignatureChallenges: this.ethSignatureChallenges,
      recipientChecks: this.recipientChecks,
      initiatorChecks: this.initiatorChecks,
      altTimeChecks: this.altTimeChecks,
      votingChallenges: this.votingChallenges,
      evmQueryChallenges: this.evmQueryChallenges,

      requireFromEqualsInitiatedBy: false,
      requireFromDoesNotEqualInitiatedBy: false,
      overridesFromOutgoingApprovals: false,
      overridesToIncomingApprovals: false
    });
  }
}

/**
 * @category Interfaces
 */
export interface iCollectionApprovalWithDetails<T extends NumberType> extends iCollectionApproval<T> {
  /** The approval metadata details */
  details?: iApprovalInfoDetails;
  /** The populated address list for the toListId */
  toList: iAddressList;
  /** The populated address list for the fromListId */
  fromList: iAddressList;
  /** The populated address list for the initiatedByListId */
  initiatedByList: iAddressList;
  approvalCriteria?: iApprovalCriteriaWithDetails<T>;
}

/**
 * @category Approvals / Transferability
 */
export class CollectionApprovalWithDetails<T extends NumberType> extends CollectionApproval<T> implements iCollectionApprovalWithDetails<T> {
  details?: ApprovalInfoDetails<T>;
  toList: AddressList;
  fromList: AddressList;
  initiatedByList: AddressList;
  approvalCriteria?: ApprovalCriteriaWithDetails<T>;

  constructor(data: iCollectionApprovalWithDetails<T>) {
    super(data);
    this.details = data.details ? new ApprovalInfoDetails(data.details) : undefined;
    this.toList = new AddressList(data.toList);
    this.fromList = new AddressList(data.fromList);
    this.initiatedByList = new AddressList(data.initiatedByList);
    this.approvalCriteria = data.approvalCriteria ? new ApprovalCriteriaWithDetails(data.approvalCriteria) : undefined;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionApprovalWithDetails<U> {
    if (this.constructor !== CollectionApprovalWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionApprovalWithDetails<U>;
    }
    const out = Object.create(CollectionApprovalWithDetails.prototype) as CollectionApprovalWithDetails<U>;
    out.toListId = this.toListId;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes =
      this.transferTimes instanceof UintRangeArray
        ? this.transferTimes.convert(convertFunction)
        : UintRangeArray.From(this.transferTimes).convert(convertFunction);
    out.tokenIds =
      this.tokenIds instanceof UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.ownershipTimes =
      this.ownershipTimes instanceof UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.version =
      typeof this.version === 'bigint' || typeof this.version === 'number' || typeof this.version === 'string'
        ? convertFunction(this.version)
        : (undefined as unknown as U);
    out.details = this.details
      ? this.details.constructor === ApprovalInfoDetails
        ? (this.details.clone() as unknown as ApprovalInfoDetails<U>)
        : new ApprovalInfoDetails<U>(this.details)
      : undefined;
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    out.approvalCriteria = this.approvalCriteria
      ? (this.approvalCriteria.constructor === ApprovalCriteriaWithDetails
          ? this.approvalCriteria
          : new ApprovalCriteriaWithDetails(this.approvalCriteria)
        ).convert(convertFunction)
      : undefined;
    return out;
  }

  clone(): CollectionApprovalWithDetails<T> {
    if (this.constructor !== CollectionApprovalWithDetails) {
      return super.clone() as CollectionApprovalWithDetails<T>;
    }
    const out = Object.create(CollectionApprovalWithDetails.prototype) as CollectionApprovalWithDetails<T>;
    out.toListId = this.toListId;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.uri = this.uri;
    out.customData = this.customData;
    out.version = this.version;
    out.details = this.details
      ? this.details.constructor === ApprovalInfoDetails
        ? this.details.clone()
        : new ApprovalInfoDetails<T>(this.details)
      : undefined;
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    out.approvalCriteria = this.approvalCriteria
      ? this.approvalCriteria.constructor === ApprovalCriteriaWithDetails
        ? this.approvalCriteria.clone()
        : new ApprovalCriteriaWithDetails(deepCopyPrimitives(this.approvalCriteria))
      : undefined;
    return out;
  }

  castToUniversalPermission(): UniversalPermission {
    return {
      ...AllDefaultValues,
      tokenIds: this.tokenIds.convert(BigIntify),
      transferTimes: this.transferTimes.convert(BigIntify),
      ownershipTimes: this.ownershipTimes.convert(BigIntify),
      fromList: this.fromList,
      toList: this.toList,
      initiatedByList: this.initiatedByList,
      approvalIdList: getReservedTrackerList(this.approvalId),
      usesApprovalIdList: true,
      usesTokenIds: true,
      usesTransferTimes: true,
      usesToList: true,
      usesFromList: true,
      usesInitiatedByList: true,
      usesOwnershipTimes: true,
      arbitraryValue: {
        approvalId: this.approvalId,
        //Don't want to include the off-chain additional details we have because these are not on-chain and
        //will not be checked on-chain for comparisons
        approvalCriteria: {
          ...this.approvalCriteria,
          merkleChallenges: this.approvalCriteria?.merkleChallenges
            ?.map((x) => x.convert(BigIntify))
            .map((x) => {
              return {
                ...x,
                challengeInfoDetails: undefined
              };
            }),
          evmQueryChallenges: this.approvalCriteria?.evmQueryChallenges?.map((c) =>
            c instanceof EVMQueryChallengeWithDetails
              ? {
                  contractAddress: c.contractAddress,
                  calldata: c.calldata,
                  expectedResult: c.expectedResult,
                  comparisonOperator: c.comparisonOperator,
                  gasLimit: c.gasLimit,
                  uri: c.uri,
                  customData: c.customData
                }
              : c
          )
        },
        approvalCriteriaWithDetails: this.approvalCriteria?.convert(BigIntify)
      }
    };
  }

  castToOutgoingApproval(): UserOutgoingApprovalWithDetails<T> {
    return new UserOutgoingApprovalWithDetails({
      ...this,
      toListId: this.toListId,
      toList: this.toList,
      initiatedByList: this.initiatedByList,
      initiatedByListId: this.initiatedByListId,
      transferTimes: this.transferTimes,
      tokenIds: this.tokenIds,
      ownershipTimes: this.ownershipTimes,
      approvalCriteria: this.approvalCriteria
    });
  }

  castToIncomingApproval(): UserIncomingApprovalWithDetails<T> {
    return new UserIncomingApprovalWithDetails({
      ...this,
      fromList: this.fromList,
      fromListId: this.fromListId,
      initiatedByListId: this.initiatedByListId,
      transferTimes: this.transferTimes,
      tokenIds: this.tokenIds,
      ownershipTimes: this.ownershipTimes,
      approvalCriteria: this.approvalCriteria
    });
  }

  static validateUpdate<U extends NumberType>(
    oldApprovals: CollectionApprovalWithDetails<U>[],
    newApprovals: CollectionApprovalWithDetails<U>[],
    canUpdateCollectionApprovals: CollectionApprovalPermissionWithDetails<U>[]
  ): Error | null {
    return validateCollectionApprovalsUpdate(
      oldApprovals.map((x) => x.convert(BigIntify)),
      newApprovals.map((x) => x.convert(BigIntify)),
      canUpdateCollectionApprovals.map((x) => x.convert(BigIntify))
    );
  }
}

interface ApprovalCriteriaWithIsApproved {
  isApproved: boolean;
  approvalCriteria: (ApprovalCriteria<bigint> | null)[];
}

const getPermissionTokenIdStart = (d: UniversalPermissionDetails): bigint =>
  typeof d.tokenId.start === 'bigint' ? d.tokenId.start : BigInt(d.tokenId.start);
const getPermissionTokenIdEnd = (d: UniversalPermissionDetails): bigint =>
  typeof d.tokenId.end === 'bigint' ? d.tokenId.end : BigInt(d.tokenId.end);

/**
 * @category Approvals / Transferability
 *
 * @hidden
 */
export function getFirstMatchOnlyWithApprovalCriteria(permissions: UniversalPermission[]): UniversalPermissionDetails[] {
  let handled: UniversalPermissionDetails[] = [];
  let handledList: OrderedIntervalList<UniversalPermissionDetails> | null = null;

  for (const permission of permissions) {
    const tokenIds = GetUintRangesWithOptions(permission.tokenIds, permission.usesTokenIds);
    const timelineTimes = GetUintRangesWithOptions(permission.timelineTimes, permission.usesTimelineTimes);
    const transferTimes = GetUintRangesWithOptions(permission.transferTimes, permission.usesTransferTimes);
    const ownershipTimes = GetUintRangesWithOptions(permission.ownershipTimes, permission.usesOwnershipTimes);
    const permanentlyPermittedTimes = GetUintRangesWithOptions(permission.permanentlyPermittedTimes, true);
    const permanentlyForbiddenTimes = GetUintRangesWithOptions(permission.permanentlyForbiddenTimes, true);

    for (const tokenId of tokenIds) {
      // complexity-ok: Cartesian expansion of approval dimensions; inner handled lookup is interval-indexed
      for (const timelineTime of timelineTimes) {
        // complexity-ok: Cartesian expansion of approval dimensions; inner handled lookup is interval-indexed
        for (const transferTime of transferTimes) {
          // complexity-ok: Cartesian expansion of approval dimensions; inner handled lookup is interval-indexed
          for (const ownershipTime of ownershipTimes) {
            const approvalCriteria: ApprovalCriteria<bigint>[] = [permission.arbitraryValue.approvalCriteria ?? null];

            const isApproved: boolean = permission.arbitraryValue.isApproved;
            const arbValue: ApprovalCriteriaWithIsApproved = {
              isApproved: isApproved,
              approvalCriteria: approvalCriteria
            };

            const single: UniversalPermissionDetails = {
              tokenId: tokenId,
              timelineTime: timelineTime,
              transferTime: transferTime,
              ownershipTime: ownershipTime,
              toList: permission.toList,
              fromList: permission.fromList,
              initiatedByList: permission.initiatedByList,
              approvalIdList: permission.approvalIdList,
              permanentlyPermittedTimes: permanentlyPermittedTimes,
              permanentlyForbiddenTimes: permanentlyForbiddenTimes,
              arbitraryValue: arbValue
            };

            if (handledList === null && handled.length >= 16) {
              handledList = new OrderedIntervalList<UniversalPermissionDetails>();
              for (let hi = 0; hi < handled.length; hi++) {
                const h = handled[hi];
                handledList.append(getPermissionTokenIdStart(h), getPermissionTokenIdEnd(h), h);
              }
              handled = [];
            }

            if (handledList !== null) {
              const sStart = getPermissionTokenIdStart(single);
              const sEnd = getPermissionTokenIdEnd(single);
              const matches = handledList.queryOverlapsInOrder(sStart, sEnd);
              if (matches.length === 0) {
                handledList.append(sStart, sEnd, single);
                continue;
              }

              const newOverlaps: UniversalPermissionDetails[] = [];
              let inBrokenDownButNotHandled: UniversalPermissionDetails[] = [single];

              // complexity-ok: visits only tokenId-overlapping handled entries from interval treap
              for (let mi = 0; mi < matches.length; mi++) {
                const node = matches[mi];
                const h = node.item;
                if (!universalPermissionDetailsOverlap(single, h)) {
                  continue;
                }

                const [, ovs] = universalRemoveOverlaps(h, single);
                if (ovs.length === 0) {
                  continue;
                }

                let remH: UniversalPermissionDetails[] = [h];
                const mergedApprovalCriteria: (ApprovalCriteria<bigint> | null)[] = h.arbitraryValue.approvalCriteria.concat(
                  single.arbitraryValue.approvalCriteria
                );
                const mergedArbValue: ApprovalCriteriaWithIsApproved = {
                  isApproved: single.arbitraryValue.isApproved && h.arbitraryValue.isApproved,
                  approvalCriteria: mergedApprovalCriteria
                };

                // complexity-ok: bounded by overlap split count for matched pair
                for (let oi = 0; oi < ovs.length; oi++) {
                  const ov = ovs[oi];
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
                    permanentlyPermittedTimes: permanentlyPermittedTimes,
                    permanentlyForbiddenTimes: permanentlyForbiddenTimes,
                    arbitraryValue: mergedArbValue
                  });
                }

                handledList.replaceNode(node, remH, getPermissionTokenIdStart, getPermissionTokenIdEnd);
              }

              // complexity-ok: appends surviving remainder pieces to ordered interval treap
              for (let bi = 0; bi < inBrokenDownButNotHandled.length; bi++) {
                const b = inBrokenDownButNotHandled[bi];
                handledList.append(getPermissionTokenIdStart(b), getPermissionTokenIdEnd(b), b);
              }
              // complexity-ok: appends newly merged overlap pieces to ordered interval treap
              for (let oi = 0; oi < newOverlaps.length; oi++) {
                const o = newOverlaps[oi];
                handledList.append(getPermissionTokenIdStart(o), getPermissionTokenIdEnd(o), o);
              }
              continue;
            }

            // Bounded small-input fast path (handled.length < 16)
            const nextHandled: UniversalPermissionDetails[] = [];
            const newOverlaps: UniversalPermissionDetails[] = [];
            let inBrokenDownButNotHandled: UniversalPermissionDetails[] = [single];

            // complexity-ok: bounded small-input scan (handled.length < 16)
            for (let hi = 0; hi < handled.length; hi++) {
              const h = handled[hi];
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
              const mergedApprovalCriteria: (ApprovalCriteria<bigint> | null)[] = h.arbitraryValue.approvalCriteria.concat(
                single.arbitraryValue.approvalCriteria
              );
              const mergedArbValue: ApprovalCriteriaWithIsApproved = {
                isApproved: single.arbitraryValue.isApproved && h.arbitraryValue.isApproved,
                approvalCriteria: mergedApprovalCriteria
              };

              // complexity-ok: bounded small-input scan (handled.length < 16)
              for (let oi = 0; oi < ovs.length; oi++) {
                const ov = ovs[oi];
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
                  permanentlyPermittedTimes: permanentlyPermittedTimes,
                  permanentlyForbiddenTimes: permanentlyForbiddenTimes,
                  arbitraryValue: mergedArbValue
                });
              }

              // complexity-ok: bounded small-input scan (handled.length < 16)
              for (let ri = 0; ri < remH.length; ri++) {
                nextHandled.push(remH[ri]);
              }
            }

            // complexity-ok: bounded small-input scan (handled.length < 16)
            for (let bi = 0; bi < inBrokenDownButNotHandled.length; bi++) {
              nextHandled.push(inBrokenDownButNotHandled[bi]);
            }
            // complexity-ok: bounded small-input scan (handled.length < 16)
            for (let oi = 0; oi < newOverlaps.length; oi++) {
              nextHandled.push(newOverlaps[oi]);
            }
            handled = nextHandled;
          }
        }
      }
    }
  }

  if (handledList !== null) {
    handled = handledList.toArray();
  }

  // Reversing before ES2019+ stable ascending sort preserves the exact tie-breaking order
  // of the original `handledItem.tokenId.start > returnArr[idx].tokenId.start` insertion sort
  // (later equal-start items placed before earlier ones) in O(H log H).
  handled.reverse();
  handled.sort((a, b) => (a.tokenId.start < b.tokenId.start ? -1 : a.tokenId.start > b.tokenId.start ? 1 : 0));
  return handled;
}

/**
 * Validates if a state transition (old approvals -> new approvals) is valid, given the current permissions.
 *
 * @category Approvals / Transferability
 */
export function validateCollectionApprovalsUpdate<T extends NumberType>(
  oldApprovals: CollectionApprovalWithDetails<T>[],
  newApprovals: CollectionApprovalWithDetails<T>[],
  canUpdateCollectionApprovals: CollectionApprovalPermissionWithDetails<T>[]
): Error | null {
  const dummyRanges = [UintRangeArray.From([{ start: 1n, end: 1n }])]; //dummy for compatibility with getPotentialUpdatesForTimelineValues
  const oldTimelineFirstMatches = getPotentialUpdatesForTimelineValues(
    dummyRanges.map((x) => x.clone()),
    [oldApprovals.map((x) => x.convert(BigIntify))]
  );
  const newTimelineFirstMatches = getPotentialUpdatesForTimelineValues(
    dummyRanges.map((x) => x.clone()),
    [newApprovals.map((x) => x.convert(BigIntify))]
  );

  const detailsToCheck = getUpdateCombinationsToCheck(oldTimelineFirstMatches, newTimelineFirstMatches, [], function (oldValue: any, newValue: any) {
    const expandedOldApprovals = expandCollectionApprovals(oldValue);
    const expandedNewApprovals = expandCollectionApprovals(newValue);

    const oldApprovals = expandedOldApprovals.map((x) => x.castToUniversalPermission());
    if (!oldApprovals) {
      throw new Error('InvalidOldValue');
    }
    const newApprovals = expandedNewApprovals.map((x) => x.castToUniversalPermission());
    if (!newApprovals) {
      throw new Error('InvalidNewValue');
    }

    const firstMatchesForOld = getFirstMatchOnlyWithApprovalCriteria(oldApprovals);
    const firstMatchesForNew = getFirstMatchOnlyWithApprovalCriteria(newApprovals);

    const detailsToReturn: UniversalPermissionDetails[] = [];
    const [overlapObjects, inOldButNotNew, inNewButNotOld] = getOverlapsAndNonOverlaps(firstMatchesForOld, firstMatchesForNew);
    // Cache serialized ApprovalCriteria per object instance (shared across many overlap splits)
    // to avoid O(overlaps * criteria * size) repeated JSON.stringify work.
    const criteriaJsonCache = new Map<ApprovalCriteria<bigint> | null, string>();
    const getCriteriaJson = (criteria: ApprovalCriteria<bigint> | null): string => {
      let cached = criteriaJsonCache.get(criteria);
      if (cached === undefined) {
        cached = JSON.stringify(criteria);
        criteriaJsonCache.set(criteria, cached);
      }
      return cached;
    };

    for (const overlapObject of overlapObjects) {
      const overlap = overlapObject.overlap;
      const oldDetails = overlapObject.firstDetails;
      const newDetails = overlapObject.secondDetails;
      let different = false;
      if (
        (oldDetails.arbitraryValue === null && newDetails.arbitraryValue !== null) ||
        (oldDetails.arbitraryValue !== null && newDetails.arbitraryValue === null)
      ) {
        different = true;
      } else {
        const oldArbVal: ApprovalCriteriaWithIsApproved = oldDetails.arbitraryValue as ApprovalCriteriaWithIsApproved;
        const newArbVal: ApprovalCriteriaWithIsApproved = newDetails.arbitraryValue as ApprovalCriteriaWithIsApproved;

        const oldVal = oldArbVal.approvalCriteria;
        const newVal = newArbVal.approvalCriteria;

        if (oldArbVal.isApproved !== newArbVal.isApproved || oldVal.length !== newVal.length) {
          different = true;
        } else {
          for (let i = 0; i < oldVal.length; i++) {
            if (oldVal[i] === newVal[i]) continue;
            if (getCriteriaJson(oldVal[i]) !== getCriteriaJson(newVal[i])) {
              different = true;
              break;
            }
          }
        }
      }

      if (different) {
        detailsToReturn.push(overlap);
      }
    }

    detailsToReturn.push(...inOldButNotNew);
    detailsToReturn.push(...inNewButNotOld);

    return detailsToReturn;
  });

  const details = detailsToCheck.map((x) => {
    const result = {
      tokenIds: UintRangeArray.From([x.tokenId]),
      ownershipTimes: UintRangeArray.From([x.ownershipTime]),
      transferTimes: UintRangeArray.From([x.transferTime]),
      toList: x.toList,
      fromList: x.fromList,
      initiatedByList: x.initiatedByList,
      approvalIdList: x.approvalIdList
    };
    return result;
  });

  const err = CollectionApprovalPermission.check(
    details,
    canUpdateCollectionApprovals.map((x) => x.convert(BigIntify))
  );
  if (err) {
    return err;
  }

  return null;
}

/**
 * Expands the collection approvals to include the correct lists and ranges.
 *
 * @category Approvals / Transferability
 * @hidden
 */
export function expandCollectionApprovals(approvals: CollectionApprovalWithDetails<bigint>[]): CollectionApprovalWithDetails<bigint>[] {
  const newCurrApprovals: CollectionApprovalWithDetails<bigint>[] = [];
  for (const approval of approvals) {
    const tokenIds = GetUintRangesWithOptions(approval.tokenIds, true);
    const ownershipTimes = GetUintRangesWithOptions(approval.ownershipTimes, true);
    const times = GetUintRangesWithOptions(approval.transferTimes, true);
    const toListId = GetListIdWithOptions(approval.toListId, true);
    const fromListId = GetListIdWithOptions(approval.fromListId, true);
    const initiatedByListId = GetListIdWithOptions(approval.initiatedByListId, true);

    const toList = GetListWithOptions(approval.toList, true);
    const fromList = GetListWithOptions(approval.fromList, true);
    const initiatedByList = GetListWithOptions(approval.initiatedByList, true);

    newCurrApprovals.push(
      new CollectionApprovalWithDetails({
        ...approval,
        toListId: toListId,
        fromListId: fromListId,
        initiatedByListId: initiatedByListId,
        transferTimes: times,
        tokenIds: tokenIds,
        ownershipTimes: ownershipTimes,
        toList: toList,
        fromList: fromList,
        initiatedByList: initiatedByList,
        approvalCriteria: approval.approvalCriteria,
        approvalId: approval.approvalId
      })
    );
  }

  return newCurrApprovals;
}
