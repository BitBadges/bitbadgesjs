import type { ConvertOptions, CustomType } from '@/common/base.js';
import { BaseNumberTypeClass, convertClassPropertiesAndMaintainNumberTypes, deepCopyPrimitives } from '@/common/base.js';
import type {
  iActionPermission,
  iTokenIdsActionPermission,
  iCollectionApprovalPermission,
  iCollectionApprovalPermissionWithDetails,
  iCollectionPermissions,
  iCollectionPermissionsWithDetails,
  iUserIncomingApprovalPermission,
  iUserIncomingApprovalPermissionWithDetails,
  iUserOutgoingApprovalPermission,
  iUserOutgoingApprovalPermissionWithDetails,
  iUserPermissions,
  iUserPermissionsWithDetails
} from '@/interfaces/types/permissions.js';
import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import { GO_MAX_UINT_64 } from '../common/math.js';
import { BigIntify, Stringify, type NumberType } from '../common/string-numbers.js';
import * as prototokenization from '../proto/tokenization/permissions_pb.js';
import { AddressList, convertListIdToBech32 } from './addressLists.js';
import { StaticIntervalTree } from './interval-index.js';
import type { UniversalPermission, UniversalPermissionDetails } from './overlaps.js';
import { GetFirstMatchOnly, getOverlapsAndNonOverlaps, universalPermissionDetailsOverlap } from './overlaps.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { AllDefaultValues } from './validate-utils.js';

/**
 * UserPermissions represents the permissions of a user and what they can update about their approvals.
 *
 * @category Permissions
 */
export class UserPermissions<T extends NumberType> extends BaseNumberTypeClass<UserPermissions<T>> implements iUserPermissions<T> {
  canUpdateOutgoingApprovals: UserOutgoingApprovalPermission<T>[];
  canUpdateIncomingApprovals: UserIncomingApprovalPermission<T>[];
  canUpdateAutoApproveSelfInitiatedOutgoingTransfers: ActionPermission<T>[];
  canUpdateAutoApproveSelfInitiatedIncomingTransfers: ActionPermission<T>[];
  canUpdateAutoApproveAllIncomingTransfers: ActionPermission<T>[];

  constructor(msg: iUserPermissions<T>) {
    super();
    this.canUpdateOutgoingApprovals = msg.canUpdateOutgoingApprovals.map((x) => new UserOutgoingApprovalPermission(x));
    this.canUpdateIncomingApprovals = msg.canUpdateIncomingApprovals.map((x) => new UserIncomingApprovalPermission(x));
    this.canUpdateAutoApproveSelfInitiatedOutgoingTransfers = msg.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map(
      (x) => new ActionPermission(x)
    );
    this.canUpdateAutoApproveSelfInitiatedIncomingTransfers = msg.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map(
      (x) => new ActionPermission(x)
    );
    this.canUpdateAutoApproveAllIncomingTransfers = msg.canUpdateAutoApproveAllIncomingTransfers.map((x) => new ActionPermission(x));
  }

  clone(): UserPermissions<T> {
    if (this.constructor !== UserPermissions) return super.clone();
    const out = Object.create(UserPermissions.prototype) as UserPermissions<T>;
    out.canUpdateOutgoingApprovals = this.canUpdateOutgoingApprovals.map((x) =>
      x?.constructor === UserOutgoingApprovalPermission ? x.clone() : new UserOutgoingApprovalPermission(deepCopyPrimitives(x))
    );
    out.canUpdateIncomingApprovals = this.canUpdateIncomingApprovals.map((x) =>
      x?.constructor === UserIncomingApprovalPermission ? x.clone() : new UserIncomingApprovalPermission(deepCopyPrimitives(x))
    );
    out.canUpdateAutoApproveSelfInitiatedOutgoingTransfers = this.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map((x) =>
      x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x))
    );
    out.canUpdateAutoApproveSelfInitiatedIncomingTransfers = this.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map((x) =>
      x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x))
    );
    out.canUpdateAutoApproveAllIncomingTransfers = this.canUpdateAutoApproveAllIncomingTransfers.map((x) =>
      x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x))
    );
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserPermissions<U> {
    if (this.constructor !== UserPermissions || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserPermissions<U>;
    }
    const out = Object.create(UserPermissions.prototype) as UserPermissions<U>;
    out.canUpdateOutgoingApprovals = this.canUpdateOutgoingApprovals.map((x) =>
      (x?.constructor === UserOutgoingApprovalPermission ? x : new UserOutgoingApprovalPermission(x)).convert(convertFunction)
    );
    out.canUpdateIncomingApprovals = this.canUpdateIncomingApprovals.map((x) =>
      (x?.constructor === UserIncomingApprovalPermission ? x : new UserIncomingApprovalPermission(x)).convert(convertFunction)
    );
    out.canUpdateAutoApproveSelfInitiatedOutgoingTransfers = this.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map((x) =>
      (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)
    );
    out.canUpdateAutoApproveSelfInitiatedIncomingTransfers = this.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map((x) =>
      (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)
    );
    out.canUpdateAutoApproveAllIncomingTransfers = this.canUpdateAutoApproveAllIncomingTransfers.map((x) =>
      (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)
    );
    return out;
  }

  toProto(): prototokenization.UserPermissions {
    return new prototokenization.UserPermissions(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserPermissions<U> {
    return UserPermissions.fromProto(prototokenization.UserPermissions.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserPermissions<U> {
    return UserPermissions.fromProto(prototokenization.UserPermissions.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(protoMsg: prototokenization.UserPermissions, convertFunction: (item: NumberType) => U): UserPermissions<U> {
    return new UserPermissions({
      canUpdateOutgoingApprovals: protoMsg.canUpdateOutgoingApprovals.map((x) => UserOutgoingApprovalPermission.fromProto(x, convertFunction)),
      canUpdateIncomingApprovals: protoMsg.canUpdateIncomingApprovals.map((x) => UserIncomingApprovalPermission.fromProto(x, convertFunction)),
      canUpdateAutoApproveSelfInitiatedOutgoingTransfers: protoMsg.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map((x) =>
        ActionPermission.fromProto(x, convertFunction)
      ),
      canUpdateAutoApproveSelfInitiatedIncomingTransfers: protoMsg.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map((x) =>
        ActionPermission.fromProto(x, convertFunction)
      ),
      canUpdateAutoApproveAllIncomingTransfers: protoMsg.canUpdateAutoApproveAllIncomingTransfers.map((x) =>
        ActionPermission.fromProto(x, convertFunction)
      )
    });
  }

  /**
   * Validates the update of the user permissions from old to new.
   */
  static validateUpdate<U extends NumberType>(
    oldPermissions: UserPermissionsWithDetails<U>,
    newPermissions: UserPermissionsWithDetails<U>
  ): Error | null {
    const responses = [
      UserOutgoingApprovalPermission.validateUpdate(oldPermissions.canUpdateOutgoingApprovals, newPermissions.canUpdateOutgoingApprovals),
      UserIncomingApprovalPermission.validateUpdate(oldPermissions.canUpdateIncomingApprovals, newPermissions.canUpdateIncomingApprovals),
      ActionPermission.validateUpdate(
        oldPermissions.canUpdateAutoApproveSelfInitiatedOutgoingTransfers,
        newPermissions.canUpdateAutoApproveSelfInitiatedOutgoingTransfers
      ),
      ActionPermission.validateUpdate(
        oldPermissions.canUpdateAutoApproveSelfInitiatedIncomingTransfers,
        newPermissions.canUpdateAutoApproveSelfInitiatedIncomingTransfers
      ),
      ActionPermission.validateUpdate(
        oldPermissions.canUpdateAutoApproveAllIncomingTransfers,
        newPermissions.canUpdateAutoApproveAllIncomingTransfers
      )
    ];

    return responses.find((x) => x !== null) ?? null;
  }

  static InitEmpty(): UserPermissions<bigint> {
    return new UserPermissions({
      canUpdateOutgoingApprovals: [],
      canUpdateIncomingApprovals: [],
      canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
      canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
      canUpdateAutoApproveAllIncomingTransfers: []
    });
  }

  toBech32Addresses(prefix: string): UserPermissions<T> {
    return new UserPermissions({
      ...this,
      canUpdateOutgoingApprovals: this.canUpdateOutgoingApprovals.map((x) => x.toBech32Addresses(prefix)),
      canUpdateIncomingApprovals: this.canUpdateIncomingApprovals.map((x) => x.toBech32Addresses(prefix))
    });
  }
}

/**
 * UserOutgoingApprovalPermission represents the permissions of a user and whether they can update their approved outgoing transfers.
 *
 * @category Permissions
 */
export class UserOutgoingApprovalPermission<T extends NumberType>
  extends BaseNumberTypeClass<UserOutgoingApprovalPermission<T>>
  implements iUserOutgoingApprovalPermission<T>
{
  toListId: string;
  initiatedByListId: string;
  transferTimes: UintRangeArray<T>;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;
  approvalId: string;
  permanentlyPermittedTimes: UintRangeArray<T>;
  permanentlyForbiddenTimes: UintRangeArray<T>;

  constructor(msg: iUserOutgoingApprovalPermission<T>) {
    super();
    this.toListId = msg.toListId;
    this.initiatedByListId = msg.initiatedByListId;
    this.transferTimes = UintRangeArray.From(msg.transferTimes);
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.ownershipTimes = UintRangeArray.From(msg.ownershipTimes);
    this.approvalId = msg.approvalId;
    this.permanentlyPermittedTimes = UintRangeArray.From(msg.permanentlyPermittedTimes);
    this.permanentlyForbiddenTimes = UintRangeArray.From(msg.permanentlyForbiddenTimes);
  }

  clone(): UserOutgoingApprovalPermission<T> {
    if (this.constructor !== UserOutgoingApprovalPermission) return super.clone();
    const out = Object.create(UserOutgoingApprovalPermission.prototype) as UserOutgoingApprovalPermission<T>;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserOutgoingApprovalPermission<U> {
    if (this.constructor !== UserOutgoingApprovalPermission || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserOutgoingApprovalPermission<U>;
    }
    const out = Object.create(UserOutgoingApprovalPermission.prototype) as UserOutgoingApprovalPermission<U>;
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
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    return out;
  }

  toProto(): prototokenization.UserOutgoingApprovalPermission {
    return new prototokenization.UserOutgoingApprovalPermission(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserOutgoingApprovalPermission<U> {
    return UserOutgoingApprovalPermission.fromProto(prototokenization.UserOutgoingApprovalPermission.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserOutgoingApprovalPermission<U> {
    return UserOutgoingApprovalPermission.fromProto(prototokenization.UserOutgoingApprovalPermission.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.UserOutgoingApprovalPermission,
    convertFunction: (item: NumberType) => U
  ): UserOutgoingApprovalPermission<U> {
    return new UserOutgoingApprovalPermission({
      toListId: protoMsg.toListId,
      initiatedByListId: protoMsg.initiatedByListId,
      transferTimes: protoMsg.transferTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      tokenIds: protoMsg.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      ownershipTimes: protoMsg.ownershipTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      approvalId: protoMsg.approvalId,
      permanentlyPermittedTimes: protoMsg.permanentlyPermittedTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      permanentlyForbiddenTimes: protoMsg.permanentlyForbiddenTimes.map((x) => UintRange.fromProto(x, convertFunction))
    });
  }

  castToCollectionApprovalPermission(address: string): CollectionApprovalPermission<T> {
    return new CollectionApprovalPermission({
      ...this,
      fromList: getReservedAddressList(address) as AddressList,
      fromListId: address
    });
  }

  /**
   * Validates the update of the user outgoing approval permissions from old to new. No permanently frozen times can be edited.
   */
  static validateUpdate<U extends NumberType>(
    permissions: UserOutgoingApprovalPermissionWithDetails<U>[],
    newPermission: UserOutgoingApprovalPermissionWithDetails<U>[]
  ): Error | null {
    const dummyAddress = 'All';
    const castedPermissions: UniversalPermission[] = permissions.map((x) =>
      x.castToCollectionApprovalPermission(dummyAddress).castToUniversalPermission()
    );
    const castedNewPermissions: UniversalPermission[] = newPermission.map((x) =>
      x.castToCollectionApprovalPermission(dummyAddress).castToUniversalPermission()
    );
    return validateUniversalPermissionUpdate(GetFirstMatchOnly(castedPermissions), GetFirstMatchOnly(castedNewPermissions));
  }

  /**
   * Checks if a certain approvals can be updated based on the permissions.
   */
  static check<U extends NumberType>(
    details: {
      tokenIds: UintRangeArray<U>;
      ownershipTimes: UintRangeArray<U>;
      transferTimes: UintRangeArray<U>;
      toList: AddressList;
      fromList: AddressList;
      initiatedByList: AddressList;
      approvalIdList: AddressList;
      amountTrackerIdList: AddressList;
      challengeTrackerIdList: AddressList;
    }[],
    permissions: UserOutgoingApprovalPermissionWithDetails<U>[],
    time?: U
  ): Error | null {
    const dummyAddress = 'All';
    return CollectionApprovalPermission.check(
      details,
      permissions.map((x) => x.castToCollectionApprovalPermission(dummyAddress)),
      time
    );
  }

  toBech32Addresses(prefix: string): UserOutgoingApprovalPermission<T> {
    return new UserOutgoingApprovalPermission({
      ...this,
      toListId: convertListIdToBech32(this.toListId, prefix),
      initiatedByListId: convertListIdToBech32(this.initiatedByListId, prefix)
    });
  }
}

/**
 * UserIncomingApprovalPermission represents the permissions of a user and whether they can update their approved incoming transfers.
 *
 * @category Permissions
 */
export class UserIncomingApprovalPermission<T extends NumberType>
  extends BaseNumberTypeClass<UserIncomingApprovalPermission<T>>
  implements iUserIncomingApprovalPermission<T>
{
  fromListId: string;
  initiatedByListId: string;
  transferTimes: UintRangeArray<T>;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;
  approvalId: string;
  permanentlyPermittedTimes: UintRangeArray<T>;
  permanentlyForbiddenTimes: UintRangeArray<T>;

  constructor(msg: iUserIncomingApprovalPermission<T>) {
    super();
    this.fromListId = msg.fromListId;
    this.initiatedByListId = msg.initiatedByListId;
    this.approvalId = msg.approvalId;
    this.transferTimes = UintRangeArray.From(msg.transferTimes);
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.ownershipTimes = UintRangeArray.From(msg.ownershipTimes);
    this.approvalId = msg.approvalId;
    this.permanentlyPermittedTimes = UintRangeArray.From(msg.permanentlyPermittedTimes);
    this.permanentlyForbiddenTimes = UintRangeArray.From(msg.permanentlyForbiddenTimes);
  }

  clone(): UserIncomingApprovalPermission<T> {
    if (this.constructor !== UserIncomingApprovalPermission) return super.clone();
    const out = Object.create(UserIncomingApprovalPermission.prototype) as UserIncomingApprovalPermission<T>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.approvalId = this.approvalId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserIncomingApprovalPermission<U> {
    if (this.constructor !== UserIncomingApprovalPermission || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserIncomingApprovalPermission<U>;
    }
    const out = Object.create(UserIncomingApprovalPermission.prototype) as UserIncomingApprovalPermission<U>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.approvalId = this.approvalId;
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
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    return out;
  }

  toProto(): prototokenization.UserIncomingApprovalPermission {
    return new prototokenization.UserIncomingApprovalPermission(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserIncomingApprovalPermission<U> {
    return UserIncomingApprovalPermission.fromProto(prototokenization.UserIncomingApprovalPermission.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): UserIncomingApprovalPermission<U> {
    return UserIncomingApprovalPermission.fromProto(prototokenization.UserIncomingApprovalPermission.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.UserIncomingApprovalPermission,
    convertFunction: (item: NumberType) => U
  ): UserIncomingApprovalPermission<U> {
    return new UserIncomingApprovalPermission({
      fromListId: protoMsg.fromListId,
      initiatedByListId: protoMsg.initiatedByListId,
      transferTimes: protoMsg.transferTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      tokenIds: protoMsg.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      ownershipTimes: protoMsg.ownershipTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      approvalId: protoMsg.approvalId,
      permanentlyPermittedTimes: protoMsg.permanentlyPermittedTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      permanentlyForbiddenTimes: protoMsg.permanentlyForbiddenTimes.map((x) => UintRange.fromProto(x, convertFunction))
    });
  }

  castToCollectionApprovalPermission(address: string): CollectionApprovalPermission<T> {
    return new CollectionApprovalPermission({
      ...this,
      toList: getReservedAddressList(address) as AddressList,
      toListId: address
    });
  }

  static validateUpdate<U extends NumberType>(
    permissions: UserIncomingApprovalPermissionWithDetails<U>[],
    newPermission: UserIncomingApprovalPermissionWithDetails<U>[]
  ): Error | null {
    const dummyAddress = 'All';
    const castedPermissions: UniversalPermission[] = permissions.map((x) =>
      x.castToCollectionApprovalPermission(dummyAddress).castToUniversalPermission()
    );
    const castedNewPermissions: UniversalPermission[] = newPermission.map((x) =>
      x.castToCollectionApprovalPermission(dummyAddress).castToUniversalPermission()
    );
    return validateUniversalPermissionUpdate(GetFirstMatchOnly(castedPermissions), GetFirstMatchOnly(castedNewPermissions));
  }

  static check<U extends NumberType>(
    details: {
      tokenIds: UintRangeArray<U>;
      ownershipTimes: UintRangeArray<U>;
      transferTimes: UintRangeArray<U>;
      toList: AddressList;
      fromList: AddressList;
      initiatedByList: AddressList;
      approvalIdList: AddressList;
      amountTrackerIdList: AddressList;
      challengeTrackerIdList: AddressList;
    }[],
    permissions: UserIncomingApprovalPermissionWithDetails<U>[],
    time?: U
  ): Error | null {
    const dummyAddress = 'All';
    return CollectionApprovalPermission.check(
      details,
      permissions.map((x) => x.castToCollectionApprovalPermission(dummyAddress)),
      time
    );
  }

  toBech32Addresses(prefix: string): UserIncomingApprovalPermission<T> {
    return new UserIncomingApprovalPermission({
      ...this,
      fromListId: convertListIdToBech32(this.fromListId, prefix),
      initiatedByListId: convertListIdToBech32(this.initiatedByListId, prefix)
    });
  }
}

/**
 * CollectionPermissions represents the permissions of a collection.
 *
 * @category Permissions
 */
export class CollectionPermissions<T extends NumberType> extends BaseNumberTypeClass<CollectionPermissions<T>> implements iCollectionPermissions<T> {
  canDeleteCollection: ActionPermission<T>[];
  canArchiveCollection: ActionPermission<T>[];
  canUpdateStandards: ActionPermission<T>[];
  canUpdateCustomData: ActionPermission<T>[];
  canUpdateManager: ActionPermission<T>[];
  canUpdateCollectionMetadata: ActionPermission<T>[];
  canUpdateValidTokenIds: TokenIdsActionPermission<T>[];
  canUpdateTokenMetadata: TokenIdsActionPermission<T>[];
  canUpdateCollectionApprovals: CollectionApprovalPermission<T>[];
  canAddMoreAliasPaths: ActionPermission<T>[];
  canAddMoreCosmosCoinWrapperPaths: ActionPermission<T>[];

  constructor(msg: iCollectionPermissions<T>) {
    super();
    // Default any missing `canX` array to `[]` before mapping. Session
    // state built up incrementally (e.g. from the MCP builder's
    // `set_permissions` tool, which patches only the fields the agent
    // writes) may arrive here with a subset of the 11 arrays populated.
    // Without this normalization a single missing field turns into a
    // raw `TypeError: undefined is not an object (evaluating
    // 'msg.canX.map')`, which the outer dispatcher wraps in a generic
    // "Invalid value for /tokenization.MsgUniversalUpdateCollection"
    // shell — agents see no actionable hint about which field was
    // missing and loop retrying the same setter. Normalizing here is
    // the single choke point for every call path (wrapper-class
    // construction, convert(), fromJson()), so no caller has to
    // remember to fill in the blanks. See backlog #0327.
    const arr = <X>(v: X[] | undefined): X[] => (Array.isArray(v) ? v : []);
    this.canDeleteCollection = arr(msg.canDeleteCollection).map((x) => new ActionPermission(x));
    this.canArchiveCollection = arr(msg.canArchiveCollection).map((x) => new ActionPermission(x));
    this.canUpdateStandards = arr(msg.canUpdateStandards).map((x) => new ActionPermission(x));
    this.canUpdateCustomData = arr(msg.canUpdateCustomData).map((x) => new ActionPermission(x));
    this.canUpdateManager = arr(msg.canUpdateManager).map((x) => new ActionPermission(x));
    this.canUpdateCollectionMetadata = arr(msg.canUpdateCollectionMetadata).map((x) => new ActionPermission(x));
    this.canUpdateValidTokenIds = arr(msg.canUpdateValidTokenIds).map((x) => new TokenIdsActionPermission(x));
    this.canUpdateTokenMetadata = arr(msg.canUpdateTokenMetadata).map((x) => new TokenIdsActionPermission(x));
    this.canUpdateCollectionApprovals = arr(msg.canUpdateCollectionApprovals).map((x) => new CollectionApprovalPermission(x));
    this.canAddMoreAliasPaths = arr(msg.canAddMoreAliasPaths).map((x) => new ActionPermission(x));
    this.canAddMoreCosmosCoinWrapperPaths = arr(msg.canAddMoreCosmosCoinWrapperPaths).map((x) => new ActionPermission(x));
  }

  clone(): CollectionPermissions<T> {
    if (this.constructor !== CollectionPermissions) return super.clone();
    const out = Object.create(CollectionPermissions.prototype) as CollectionPermissions<T>;
    const cloneAction = (a: ActionPermission<T>[] | undefined): ActionPermission<T>[] =>
      Array.isArray(a) ? a.map((x) => (x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x)))) : [];
    const cloneTokAction = (a: TokenIdsActionPermission<T>[] | undefined): TokenIdsActionPermission<T>[] =>
      Array.isArray(a)
        ? a.map((x) => (x?.constructor === TokenIdsActionPermission ? x.clone() : new TokenIdsActionPermission(deepCopyPrimitives(x))))
        : [];
    out.canDeleteCollection = cloneAction(this.canDeleteCollection);
    out.canArchiveCollection = cloneAction(this.canArchiveCollection);
    out.canUpdateStandards = cloneAction(this.canUpdateStandards);
    out.canUpdateCustomData = cloneAction(this.canUpdateCustomData);
    out.canUpdateManager = cloneAction(this.canUpdateManager);
    out.canUpdateCollectionMetadata = cloneAction(this.canUpdateCollectionMetadata);
    out.canUpdateValidTokenIds = cloneTokAction(this.canUpdateValidTokenIds);
    out.canUpdateTokenMetadata = cloneTokAction(this.canUpdateTokenMetadata);
    out.canUpdateCollectionApprovals = Array.isArray(this.canUpdateCollectionApprovals)
      ? this.canUpdateCollectionApprovals.map((x) =>
          x?.constructor === CollectionApprovalPermission ? x.clone() : new CollectionApprovalPermission(deepCopyPrimitives(x))
        )
      : [];
    out.canAddMoreAliasPaths = cloneAction(this.canAddMoreAliasPaths);
    out.canAddMoreCosmosCoinWrapperPaths = cloneAction(this.canAddMoreCosmosCoinWrapperPaths);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionPermissions<U> {
    if (this.constructor !== CollectionPermissions || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionPermissions<U>;
    }
    const out = Object.create(CollectionPermissions.prototype) as CollectionPermissions<U>;
    const convAction = (a: ActionPermission<T>[] | undefined): ActionPermission<U>[] =>
      Array.isArray(a) ? a.map((x) => (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)) : [];
    const convTokAction = (a: TokenIdsActionPermission<T>[] | undefined): TokenIdsActionPermission<U>[] =>
      Array.isArray(a)
        ? a.map((x) => (x?.constructor === TokenIdsActionPermission ? x : new TokenIdsActionPermission(x)).convert(convertFunction))
        : [];
    out.canDeleteCollection = convAction(this.canDeleteCollection);
    out.canArchiveCollection = convAction(this.canArchiveCollection);
    out.canUpdateStandards = convAction(this.canUpdateStandards);
    out.canUpdateCustomData = convAction(this.canUpdateCustomData);
    out.canUpdateManager = convAction(this.canUpdateManager);
    out.canUpdateCollectionMetadata = convAction(this.canUpdateCollectionMetadata);
    out.canUpdateValidTokenIds = convTokAction(this.canUpdateValidTokenIds);
    out.canUpdateTokenMetadata = convTokAction(this.canUpdateTokenMetadata);
    out.canUpdateCollectionApprovals = Array.isArray(this.canUpdateCollectionApprovals)
      ? this.canUpdateCollectionApprovals.map((x) =>
          (x?.constructor === CollectionApprovalPermission ? x : new CollectionApprovalPermission(x)).convert(convertFunction)
        )
      : [];
    out.canAddMoreAliasPaths = convAction(this.canAddMoreAliasPaths);
    out.canAddMoreCosmosCoinWrapperPaths = convAction(this.canAddMoreCosmosCoinWrapperPaths);
    return out;
  }

  toProto(): prototokenization.CollectionPermissions {
    return new prototokenization.CollectionPermissions(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): CollectionPermissions<U> {
    return CollectionPermissions.fromProto(prototokenization.CollectionPermissions.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): CollectionPermissions<U> {
    return CollectionPermissions.fromProto(prototokenization.CollectionPermissions.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.CollectionPermissions,
    convertFunction: (item: NumberType) => U
  ): CollectionPermissions<U> {
    return new CollectionPermissions({
      canDeleteCollection: protoMsg.canDeleteCollection.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canArchiveCollection: protoMsg.canArchiveCollection.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canUpdateStandards: protoMsg.canUpdateStandards.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canUpdateCustomData: protoMsg.canUpdateCustomData.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canUpdateManager: protoMsg.canUpdateManager.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canUpdateCollectionMetadata: protoMsg.canUpdateCollectionMetadata.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canUpdateValidTokenIds: protoMsg.canUpdateValidTokenIds.map((x) => TokenIdsActionPermission.fromProto(x, convertFunction)),
      canUpdateTokenMetadata: protoMsg.canUpdateTokenMetadata.map((x) => TokenIdsActionPermission.fromProto(x, convertFunction)),
      canUpdateCollectionApprovals: protoMsg.canUpdateCollectionApprovals.map((x) => CollectionApprovalPermission.fromProto(x, convertFunction)),
      canAddMoreAliasPaths: protoMsg.canAddMoreAliasPaths.map((x) => ActionPermission.fromProto(x, convertFunction)),
      canAddMoreCosmosCoinWrapperPaths: protoMsg.canAddMoreCosmosCoinWrapperPaths.map((x) => ActionPermission.fromProto(x, convertFunction))
    });
  }

  static validateUpdate<U extends NumberType>(
    oldPermissions: CollectionPermissionsWithDetails<U>,
    newPermissions: CollectionPermissionsWithDetails<U>
  ): Error | null {
    const responses = [
      ActionPermission.validateUpdate(oldPermissions.canDeleteCollection, newPermissions.canDeleteCollection),
      ActionPermission.validateUpdate(oldPermissions.canUpdateManager, newPermissions.canUpdateManager),
      ActionPermission.validateUpdate(oldPermissions.canUpdateCustomData, newPermissions.canUpdateCustomData),
      ActionPermission.validateUpdate(oldPermissions.canUpdateStandards, newPermissions.canUpdateStandards),
      ActionPermission.validateUpdate(oldPermissions.canArchiveCollection, newPermissions.canArchiveCollection),
      ActionPermission.validateUpdate(oldPermissions.canUpdateCollectionMetadata, newPermissions.canUpdateCollectionMetadata),
      TokenIdsActionPermission.validateUpdate(oldPermissions.canUpdateValidTokenIds, newPermissions.canUpdateValidTokenIds),
      TokenIdsActionPermission.validateUpdate(oldPermissions.canUpdateTokenMetadata, newPermissions.canUpdateTokenMetadata),
      CollectionApprovalPermission.validateUpdate(oldPermissions.canUpdateCollectionApprovals, newPermissions.canUpdateCollectionApprovals),
      ActionPermission.validateUpdate(oldPermissions.canAddMoreAliasPaths, newPermissions.canAddMoreAliasPaths),
      ActionPermission.validateUpdate(oldPermissions.canAddMoreCosmosCoinWrapperPaths, newPermissions.canAddMoreCosmosCoinWrapperPaths)
    ];

    return responses.find((x) => x !== null) ?? null;
  }

  static InitEmpty(): CollectionPermissions<bigint> {
    return new CollectionPermissions({
      canDeleteCollection: [],
      canArchiveCollection: [],
      canUpdateStandards: [],
      canUpdateCustomData: [],
      canUpdateManager: [],
      canUpdateCollectionMetadata: [],
      canUpdateValidTokenIds: [],
      canUpdateTokenMetadata: [],
      canUpdateCollectionApprovals: [],
      canAddMoreAliasPaths: [],
      canAddMoreCosmosCoinWrapperPaths: []
    });
  }

  toBech32Addresses(prefix: string): CollectionPermissions<T> {
    return new CollectionPermissions({
      ...this,
      canUpdateCollectionApprovals: this.canUpdateCollectionApprovals.map((x) => x.toBech32Addresses(prefix))
    });
  }
}

/**
 * ActionPermission represents a standard permission with no extra criteria.
 *
 * @category Permissions
 */
export class ActionPermission<T extends NumberType> extends BaseNumberTypeClass<ActionPermission<T>> implements iActionPermission<T> {
  permanentlyPermittedTimes: UintRangeArray<T>;
  permanentlyForbiddenTimes: UintRangeArray<T>;

  constructor(msg: iActionPermission<T>) {
    super();
    this.permanentlyPermittedTimes = UintRangeArray.From(msg.permanentlyPermittedTimes);
    this.permanentlyForbiddenTimes = UintRangeArray.From(msg.permanentlyForbiddenTimes);
  }

  clone(): ActionPermission<T> {
    if (this.constructor !== ActionPermission) return super.clone();
    const out = Object.create(ActionPermission.prototype) as ActionPermission<T>;
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ActionPermission<U> {
    if (this.constructor !== ActionPermission || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ActionPermission<U>;
    }
    const out = Object.create(ActionPermission.prototype) as ActionPermission<U>;
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    return out;
  }

  toProto(): prototokenization.ActionPermission {
    return new prototokenization.ActionPermission(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ActionPermission<U> {
    return ActionPermission.fromProto(prototokenization.ActionPermission.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ActionPermission<U> {
    return ActionPermission.fromProto(prototokenization.ActionPermission.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(protoMsg: prototokenization.ActionPermission, convertFunction: (item: NumberType) => U): ActionPermission<U> {
    return new ActionPermission({
      permanentlyPermittedTimes: protoMsg.permanentlyPermittedTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      permanentlyForbiddenTimes: protoMsg.permanentlyForbiddenTimes.map((x) => UintRange.fromProto(x, convertFunction))
    });
  }

  castToUniversalPermission(): UniversalPermission {
    return {
      ...AllDefaultValues,
      permanentlyPermittedTimes: this.permanentlyPermittedTimes.convert(BigIntify),
      permanentlyForbiddenTimes: this.permanentlyForbiddenTimes.convert(BigIntify)
    };
  }

  static validateUpdate<U extends NumberType>(permissions: ActionPermission<U>[], newPermission: ActionPermission<U>[]): Error | null {
    const castedPermissions: UniversalPermission[] = permissions.map((x) => x.castToUniversalPermission());
    const castedNewPermissions: UniversalPermission[] = newPermission.map((x) => x.castToUniversalPermission());
    return validateUniversalPermissionUpdate(GetFirstMatchOnly(castedPermissions), GetFirstMatchOnly(castedNewPermissions));
  }

  static check<T extends NumberType>(permissions: ActionPermission<T>[], time?: NumberType): Error | null {
    const castedPermissions = permissions.map((x) => x.castToUniversalPermission());
    return checkUniversalPermissionPermits(castedPermissions, time);
  }
}

function checkUniversalPermissionPermits<T extends NumberType>(permissions: UniversalPermission[], time?: T): Error | null {
  const permissionDetails = GetFirstMatchOnly(permissions);
  for (const permissionDetail of permissionDetails) {
    const err = checkNotForbidden(permissionDetail, time ? BigInt(time) : undefined);
    if (err) {
      return err;
    }
  }
  return null;
}


const AllDefaultDetailsValues: UniversalPermissionDetails = {
  timelineTime: new UintRange({ start: -1n, end: -1n }),
  tokenId: new UintRange({ start: -1n, end: -1n }),
  ownershipTime: new UintRange({ start: -1n, end: -1n }),
  transferTime: new UintRange({ start: -1n, end: -1n }),
  toList: new AddressList({ listId: 'All', addresses: [], whitelist: false, uri: '', customData: '', createdBy: '' }),
  fromList: new AddressList({ listId: 'All', addresses: [], whitelist: false, uri: '', customData: '', createdBy: '' }),
  initiatedByList: new AddressList({
    listId: 'All',
    addresses: [],
    whitelist: false,
    uri: '',
    customData: '',
    createdBy: ''
  }),
  approvalIdList: new AddressList({
    listId: 'All',
    addresses: [],
    whitelist: false,
    uri: '',
    customData: '',
    createdBy: ''
  }),
  permanentlyPermittedTimes: UintRangeArray.From([]),
  permanentlyForbiddenTimes: UintRangeArray.From([]),
  arbitraryValue: undefined
};

/**
 * TokenIdsActionPermission represents a permission that allows updating a balances action.
 *
 * @category Permissions
 */
export class TokenIdsActionPermission<T extends NumberType>
  extends BaseNumberTypeClass<TokenIdsActionPermission<T>>
  implements iTokenIdsActionPermission<T>
{
  tokenIds: UintRangeArray<T>;
  permanentlyPermittedTimes: UintRangeArray<T>;
  permanentlyForbiddenTimes: UintRangeArray<T>;

  constructor(msg: iTokenIdsActionPermission<T>) {
    super();
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.permanentlyPermittedTimes = UintRangeArray.From(msg.permanentlyPermittedTimes);
    this.permanentlyForbiddenTimes = UintRangeArray.From(msg.permanentlyForbiddenTimes);
  }

  clone(): TokenIdsActionPermission<T> {
    if (this.constructor !== TokenIdsActionPermission) return super.clone();
    const out = Object.create(TokenIdsActionPermission.prototype) as TokenIdsActionPermission<T>;
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TokenIdsActionPermission<U> {
    if (this.constructor !== TokenIdsActionPermission || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TokenIdsActionPermission<U>;
    }
    const out = Object.create(TokenIdsActionPermission.prototype) as TokenIdsActionPermission<U>;
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    return out;
  }

  toProto(): prototokenization.TokenIdsActionPermission {
    return new prototokenization.TokenIdsActionPermission(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): TokenIdsActionPermission<U> {
    return TokenIdsActionPermission.fromProto(prototokenization.TokenIdsActionPermission.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): TokenIdsActionPermission<U> {
    return TokenIdsActionPermission.fromProto(prototokenization.TokenIdsActionPermission.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.TokenIdsActionPermission,
    convertFunction: (item: NumberType) => U
  ): TokenIdsActionPermission<U> {
    return new TokenIdsActionPermission({
      tokenIds: protoMsg.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      permanentlyPermittedTimes: protoMsg.permanentlyPermittedTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      permanentlyForbiddenTimes: protoMsg.permanentlyForbiddenTimes.map((x) => UintRange.fromProto(x, convertFunction))
    });
  }

  castToUniversalPermission(): UniversalPermission {
    return {
      ...AllDefaultValues,
      tokenIds: this.tokenIds.convert(BigIntify),
      permanentlyPermittedTimes: this.permanentlyPermittedTimes.convert(BigIntify),
      permanentlyForbiddenTimes: this.permanentlyForbiddenTimes.convert(BigIntify),
      usesTokenIds: true
    };
  }
  static validateUpdate<U extends NumberType>(
    permissions: TokenIdsActionPermission<U>[],
    newPermission: TokenIdsActionPermission<U>[]
  ): Error | null {
    const castedPermissions: UniversalPermission[] = permissions.map((x) => x.castToUniversalPermission());
    const castedNewPermissions: UniversalPermission[] = newPermission.map((x) => x.castToUniversalPermission());
    return validateUniversalPermissionUpdate(GetFirstMatchOnly(castedPermissions), GetFirstMatchOnly(castedNewPermissions));
  }

  static check<U extends NumberType>(
    details: {
      tokenIds: UintRangeArray<U>;
    }[],
    permissions: TokenIdsActionPermission<U>[],
    time?: U
  ): Error | null {
    const detailsToCheck: UniversalPermissionDetails[] = [];
    for (const detail of details) {
      for (const tokenId of detail.tokenIds) {
        detailsToCheck.push({
          ...AllDefaultDetailsValues,
          tokenId: tokenId.convert(BigIntify)
        });
      }
    }

    const castedPermissions = permissions.map((x) => x.castToUniversalPermission());
    const permissionDetails = GetFirstMatchOnly(castedPermissions);
    return checkNotForbiddenForAllOverlaps(permissionDetails, detailsToCheck, time ? BigInt(time) : undefined);
  }
}


/**
 * CollectionApprovalPermission represents a permission that allows updating the collection approved transfers.
 *
 * This permission allows you to define when the approved transfers can be updated and which combinations of (from, to, initiatedBy, transferTimes, tokenIds, ownershipTimes, permanentlyPermittedTimes, permanentlyForbiddenTimes) can be updated.
 *
 * @category Permissions
 */
export class CollectionApprovalPermission<T extends NumberType>
  extends BaseNumberTypeClass<CollectionApprovalPermission<T>>
  implements iCollectionApprovalPermission<T>
{
  fromListId: string;
  toListId: string;
  initiatedByListId: string;
  transferTimes: UintRangeArray<T>;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;
  approvalId: string;
  permanentlyPermittedTimes: UintRangeArray<T>;
  permanentlyForbiddenTimes: UintRangeArray<T>;

  constructor(msg: iCollectionApprovalPermission<T>) {
    super();
    this.fromListId = msg.fromListId;
    this.toListId = msg.toListId;
    this.initiatedByListId = msg.initiatedByListId;
    this.transferTimes = UintRangeArray.From(msg.transferTimes);
    this.tokenIds = UintRangeArray.From(msg.tokenIds);
    this.ownershipTimes = UintRangeArray.From(msg.ownershipTimes);
    this.approvalId = msg.approvalId;
    this.permanentlyPermittedTimes = UintRangeArray.From(msg.permanentlyPermittedTimes);
    this.permanentlyForbiddenTimes = UintRangeArray.From(msg.permanentlyForbiddenTimes);
  }

  clone(): CollectionApprovalPermission<T> {
    if (this.constructor !== CollectionApprovalPermission) {
      return super.clone() as CollectionApprovalPermission<T>;
    }
    const out = Object.create(CollectionApprovalPermission.prototype) as CollectionApprovalPermission<T>;
    out.fromListId = this.fromListId;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionApprovalPermission<U> {
    if (this.constructor !== CollectionApprovalPermission || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionApprovalPermission<U>;
    }
    const out = Object.create(CollectionApprovalPermission.prototype) as CollectionApprovalPermission<U>;
    out.fromListId = this.fromListId;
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
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    return out;
  }

  toProto(): prototokenization.CollectionApprovalPermission {
    return new prototokenization.CollectionApprovalPermission(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): CollectionApprovalPermission<U> {
    return CollectionApprovalPermission.fromProto(prototokenization.CollectionApprovalPermission.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): CollectionApprovalPermission<U> {
    return CollectionApprovalPermission.fromProto(prototokenization.CollectionApprovalPermission.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.CollectionApprovalPermission,
    convertFunction: (item: NumberType) => U
  ): CollectionApprovalPermission<U> {
    return new CollectionApprovalPermission({
      fromListId: protoMsg.fromListId,
      toListId: protoMsg.toListId,
      initiatedByListId: protoMsg.initiatedByListId,
      transferTimes: protoMsg.transferTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      tokenIds: protoMsg.tokenIds.map((x) => UintRange.fromProto(x, convertFunction)),
      ownershipTimes: protoMsg.ownershipTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      approvalId: protoMsg.approvalId,
      permanentlyPermittedTimes: protoMsg.permanentlyPermittedTimes.map((x) => UintRange.fromProto(x, convertFunction)),
      permanentlyForbiddenTimes: protoMsg.permanentlyForbiddenTimes.map((x) => UintRange.fromProto(x, convertFunction))
    });
  }

  static validateUpdate<U extends NumberType>(
    permissions: CollectionApprovalPermissionWithDetails<U>[],
    newPermission: CollectionApprovalPermissionWithDetails<U>[]
  ): Error | null {
    const castedPermissions: UniversalPermission[] = permissions.map((x) => x.castToUniversalPermission());
    const castedNewPermissions: UniversalPermission[] = newPermission.map((x) => x.castToUniversalPermission());
    return validateUniversalPermissionUpdate(GetFirstMatchOnly(castedPermissions), GetFirstMatchOnly(castedNewPermissions));
  }

  static check<U extends NumberType>(
    details: {
      tokenIds: UintRangeArray<U>;
      ownershipTimes: UintRangeArray<U>;
      transferTimes: UintRangeArray<U>;
      toList: AddressList;
      fromList: AddressList;
      initiatedByList: AddressList;
      approvalIdList: AddressList;
    }[],
    permissions: CollectionApprovalPermissionWithDetails<U>[],
    time?: U
  ): Error | null {
    const detailsToCheck: UniversalPermissionDetails[] = [];
    for (const detail of details) {
      for (const transferTime of detail.transferTimes) {
        for (const tokenId of detail.tokenIds) {
          for (const ownershipTime of detail.ownershipTimes) {
            detailsToCheck.push({
              ...AllDefaultDetailsValues,
              transferTime: transferTime.convert(BigIntify),
              tokenId: tokenId.convert(BigIntify),
              ownershipTime: ownershipTime.convert(BigIntify),
              toList: detail.toList,
              fromList: detail.fromList,
              initiatedByList: detail.initiatedByList,
              approvalIdList: detail.approvalIdList
            });
          }
        }
      }
    }

    const castedPermissions = permissions.map((x) => x.castToUniversalPermission());
    const permissionDetails = GetFirstMatchOnly(castedPermissions);
    return checkNotForbiddenForAllOverlaps(permissionDetails, detailsToCheck, time ? BigInt(time) : undefined, true);
  }

  toBech32Addresses(prefix: string): CollectionApprovalPermission<T> {
    return new CollectionApprovalPermission({
      ...this,
      fromListId: convertListIdToBech32(this.fromListId, prefix),
      toListId: convertListIdToBech32(this.toListId, prefix),
      initiatedByListId: convertListIdToBech32(this.initiatedByListId, prefix)
    });
  }
}

const { getReservedAddressList, getReservedTrackerList } = AddressList;

/**
 * @category Permissions
 */
export class CollectionApprovalPermissionWithDetails<T extends NumberType>
  extends CollectionApprovalPermission<T>
  implements iCollectionApprovalPermissionWithDetails<T>, CustomType<CollectionApprovalPermissionWithDetails<T>>
{
  toList: AddressList;
  fromList: AddressList;
  initiatedByList: AddressList;

  constructor(data: iCollectionApprovalPermissionWithDetails<T>) {
    super(data);
    this.toList = new AddressList(data.toList);
    this.fromList = new AddressList(data.fromList);
    this.initiatedByList = new AddressList(data.initiatedByList);
  }

  clone(): CollectionApprovalPermissionWithDetails<T> {
    if (this.constructor !== CollectionApprovalPermissionWithDetails) {
      return super.clone() as CollectionApprovalPermissionWithDetails<T>;
    }
    const out = Object.create(CollectionApprovalPermissionWithDetails.prototype) as CollectionApprovalPermissionWithDetails<T>;
    out.fromListId = this.fromListId;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionApprovalPermissionWithDetails<U> {
    if (this.constructor !== CollectionApprovalPermissionWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionApprovalPermissionWithDetails<U>;
    }
    const out = Object.create(CollectionApprovalPermissionWithDetails.prototype) as CollectionApprovalPermissionWithDetails<U>;
    out.fromListId = this.fromListId;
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
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    return out;
  }

  castToUniversalPermission(): UniversalPermission {
    return {
      ...AllDefaultValues,
      toList: this.toList,
      fromList: this.fromList,
      initiatedByList: this.initiatedByList,
      transferTimes: this.transferTimes.convert(BigIntify),
      tokenIds: this.tokenIds.convert(BigIntify),
      ownershipTimes: this.ownershipTimes.convert(BigIntify),
      approvalIdList: getReservedTrackerList(this.approvalId),
      usesApprovalIdList: true,
      usesTokenIds: true,
      usesTransferTimes: true,
      usesOwnershipTimes: true,
      usesToList: true,
      usesFromList: true,
      usesInitiatedByList: true,
      permanentlyPermittedTimes: this.permanentlyPermittedTimes.convert(BigIntify),
      permanentlyForbiddenTimes: this.permanentlyForbiddenTimes.convert(BigIntify)
    };
  }
}

/**
 * @category Permissions
 */
export class UserIncomingApprovalPermissionWithDetails<T extends NumberType>
  extends UserIncomingApprovalPermission<T>
  implements iUserIncomingApprovalPermissionWithDetails<T>, CustomType<UserIncomingApprovalPermissionWithDetails<T>>
{
  fromList: AddressList;
  initiatedByList: AddressList;

  constructor(data: iUserIncomingApprovalPermissionWithDetails<T>) {
    super(data);
    this.fromList = new AddressList(data.fromList);
    this.initiatedByList = new AddressList(data.initiatedByList);
  }

  clone(): UserIncomingApprovalPermissionWithDetails<T> {
    if (this.constructor !== UserIncomingApprovalPermissionWithDetails) {
      return super.clone() as UserIncomingApprovalPermissionWithDetails<T>;
    }
    const out = Object.create(UserIncomingApprovalPermissionWithDetails.prototype) as UserIncomingApprovalPermissionWithDetails<T>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.approvalId = this.approvalId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserIncomingApprovalPermissionWithDetails<U> {
    if (this.constructor !== UserIncomingApprovalPermissionWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserIncomingApprovalPermissionWithDetails<U>;
    }
    const out = Object.create(UserIncomingApprovalPermissionWithDetails.prototype) as UserIncomingApprovalPermissionWithDetails<U>;
    out.fromListId = this.fromListId;
    out.initiatedByListId = this.initiatedByListId;
    out.approvalId = this.approvalId;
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
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    out.fromList = this.fromList?.constructor === AddressList ? this.fromList.clone() : new AddressList(deepCopyPrimitives(this.fromList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    return out;
  }

  castToCollectionApprovalPermission(address: string): CollectionApprovalPermissionWithDetails<T> {
    return new CollectionApprovalPermissionWithDetails({
      ...this,
      toList: getReservedAddressList(address) as AddressList,
      toListId: address
    });
  }
}

/**
 * @category Permissions
 */
export class UserOutgoingApprovalPermissionWithDetails<T extends NumberType>
  extends UserOutgoingApprovalPermission<T>
  implements iUserOutgoingApprovalPermissionWithDetails<T>, CustomType<UserOutgoingApprovalPermissionWithDetails<T>>
{
  toList: AddressList;
  initiatedByList: AddressList;

  constructor(data: iUserOutgoingApprovalPermissionWithDetails<T>) {
    super(data);
    this.toList = new AddressList(data.toList);
    this.initiatedByList = new AddressList(data.initiatedByList);
  }

  clone(): UserOutgoingApprovalPermissionWithDetails<T> {
    if (this.constructor !== UserOutgoingApprovalPermissionWithDetails) {
      return super.clone() as UserOutgoingApprovalPermissionWithDetails<T>;
    }
    const out = Object.create(UserOutgoingApprovalPermissionWithDetails.prototype) as UserOutgoingApprovalPermissionWithDetails<T>;
    out.toListId = this.toListId;
    out.initiatedByListId = this.initiatedByListId;
    out.transferTimes = this.transferTimes?.constructor === UintRangeArray ? this.transferTimes.clone() : UintRangeArray.From(this.transferTimes);
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.approvalId = this.approvalId;
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.clone()
        : UintRangeArray.From(this.permanentlyPermittedTimes);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.clone()
        : UintRangeArray.From(this.permanentlyForbiddenTimes);
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserOutgoingApprovalPermissionWithDetails<U> {
    if (this.constructor !== UserOutgoingApprovalPermissionWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserOutgoingApprovalPermissionWithDetails<U>;
    }
    const out = Object.create(UserOutgoingApprovalPermissionWithDetails.prototype) as UserOutgoingApprovalPermissionWithDetails<U>;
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
    out.permanentlyPermittedTimes =
      this.permanentlyPermittedTimes?.constructor === UintRangeArray
        ? this.permanentlyPermittedTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyPermittedTimes).convert(convertFunction);
    out.permanentlyForbiddenTimes =
      this.permanentlyForbiddenTimes?.constructor === UintRangeArray
        ? this.permanentlyForbiddenTimes.convert(convertFunction)
        : UintRangeArray.From(this.permanentlyForbiddenTimes).convert(convertFunction);
    out.toList = this.toList?.constructor === AddressList ? this.toList.clone() : new AddressList(deepCopyPrimitives(this.toList));
    out.initiatedByList =
      this.initiatedByList?.constructor === AddressList ? this.initiatedByList.clone() : new AddressList(deepCopyPrimitives(this.initiatedByList));
    return out;
  }

  castToCollectionApprovalPermission(address: string): CollectionApprovalPermissionWithDetails<T> {
    return new CollectionApprovalPermissionWithDetails({
      ...this,
      fromList: getReservedAddressList(address) as AddressList,
      fromListId: address
    });
  }
}

/**
 * @category Permissions
 */
export class CollectionPermissionsWithDetails<T extends NumberType>
  extends CollectionPermissions<T>
  implements iCollectionPermissionsWithDetails<T>, CustomType<CollectionPermissionsWithDetails<T>>
{
  canUpdateCollectionApprovals: CollectionApprovalPermissionWithDetails<T>[];

  constructor(data: iCollectionPermissionsWithDetails<T>) {
    super(data);
    // Mirror the base-class guard — partial session state may also
    // omit this field. See backlog #0327.
    this.canUpdateCollectionApprovals = (Array.isArray(data.canUpdateCollectionApprovals) ? data.canUpdateCollectionApprovals : []).map(
      (canUpdateCollectionApproval) => new CollectionApprovalPermissionWithDetails(canUpdateCollectionApproval)
    );
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionPermissionsWithDetails<U> {
    if (this.constructor !== CollectionPermissionsWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionPermissionsWithDetails<U>;
    }
    const out = Object.create(CollectionPermissionsWithDetails.prototype) as CollectionPermissionsWithDetails<U>;
    const convAction = (a: ActionPermission<T>[] | undefined): ActionPermission<U>[] =>
      Array.isArray(a) ? a.map((x) => (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)) : [];
    const convTokAction = (a: TokenIdsActionPermission<T>[] | undefined): TokenIdsActionPermission<U>[] =>
      Array.isArray(a)
        ? a.map((x) => (x?.constructor === TokenIdsActionPermission ? x : new TokenIdsActionPermission(x)).convert(convertFunction))
        : [];
    out.canDeleteCollection = convAction(this.canDeleteCollection);
    out.canArchiveCollection = convAction(this.canArchiveCollection);
    out.canUpdateStandards = convAction(this.canUpdateStandards);
    out.canUpdateCustomData = convAction(this.canUpdateCustomData);
    out.canUpdateManager = convAction(this.canUpdateManager);
    out.canUpdateCollectionMetadata = convAction(this.canUpdateCollectionMetadata);
    out.canUpdateValidTokenIds = convTokAction(this.canUpdateValidTokenIds);
    out.canUpdateTokenMetadata = convTokAction(this.canUpdateTokenMetadata);
    out.canUpdateCollectionApprovals = Array.isArray(this.canUpdateCollectionApprovals)
      ? this.canUpdateCollectionApprovals.map((x) =>
          (x?.constructor === CollectionApprovalPermissionWithDetails ? x : new CollectionApprovalPermissionWithDetails(x)).convert(convertFunction)
        )
      : [];
    out.canAddMoreAliasPaths = convAction(this.canAddMoreAliasPaths);
    out.canAddMoreCosmosCoinWrapperPaths = convAction(this.canAddMoreCosmosCoinWrapperPaths);
    return out;
  }

  clone<U extends NumberType>(): CollectionPermissionsWithDetails<U> {
    if (this.constructor !== CollectionPermissionsWithDetails) {
      return super.clone() as any as CollectionPermissionsWithDetails<U>;
    }
    const out = Object.create(CollectionPermissionsWithDetails.prototype) as CollectionPermissionsWithDetails<T>;
    const cloneAction = (a: ActionPermission<T>[] | undefined): ActionPermission<T>[] =>
      Array.isArray(a) ? a.map((x) => (x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x)))) : [];
    const cloneTokAction = (a: TokenIdsActionPermission<T>[] | undefined): TokenIdsActionPermission<T>[] =>
      Array.isArray(a)
        ? a.map((x) => (x?.constructor === TokenIdsActionPermission ? x.clone() : new TokenIdsActionPermission(deepCopyPrimitives(x))))
        : [];
    out.canDeleteCollection = cloneAction(this.canDeleteCollection);
    out.canArchiveCollection = cloneAction(this.canArchiveCollection);
    out.canUpdateStandards = cloneAction(this.canUpdateStandards);
    out.canUpdateCustomData = cloneAction(this.canUpdateCustomData);
    out.canUpdateManager = cloneAction(this.canUpdateManager);
    out.canUpdateCollectionMetadata = cloneAction(this.canUpdateCollectionMetadata);
    out.canUpdateValidTokenIds = cloneTokAction(this.canUpdateValidTokenIds);
    out.canUpdateTokenMetadata = cloneTokAction(this.canUpdateTokenMetadata);
    out.canUpdateCollectionApprovals = Array.isArray(this.canUpdateCollectionApprovals)
      ? this.canUpdateCollectionApprovals.map((x) =>
          x?.constructor === CollectionApprovalPermissionWithDetails ? x.clone() : new CollectionApprovalPermissionWithDetails(deepCopyPrimitives(x))
        )
      : [];
    out.canAddMoreAliasPaths = cloneAction(this.canAddMoreAliasPaths);
    out.canAddMoreCosmosCoinWrapperPaths = cloneAction(this.canAddMoreCosmosCoinWrapperPaths);
    return out as any as CollectionPermissionsWithDetails<U>;
  }

  static validateUpdate<U extends NumberType>(
    oldPermissions: CollectionPermissionsWithDetails<U>,
    newPermissions: CollectionPermissionsWithDetails<U>
  ): Error | null {
    return CollectionPermissions.validateUpdate(oldPermissions, newPermissions);
  }
}

/**
 * @category Permissions
 */
export class UserPermissionsWithDetails<T extends NumberType> extends UserPermissions<T> implements iUserPermissionsWithDetails<T> {
  canUpdateIncomingApprovals: UserIncomingApprovalPermissionWithDetails<T>[];
  canUpdateOutgoingApprovals: UserOutgoingApprovalPermissionWithDetails<T>[];
  canUpdateAutoApproveSelfInitiatedOutgoingTransfers: ActionPermission<T>[];
  canUpdateAutoApproveSelfInitiatedIncomingTransfers: ActionPermission<T>[];
  canUpdateAutoApproveAllIncomingTransfers: ActionPermission<T>[];

  constructor(data: iUserPermissionsWithDetails<T>) {
    super(data);
    this.canUpdateIncomingApprovals = data.canUpdateIncomingApprovals.map(
      (canUpdateUserIncomingApproval) => new UserIncomingApprovalPermissionWithDetails(canUpdateUserIncomingApproval)
    );
    this.canUpdateOutgoingApprovals = data.canUpdateOutgoingApprovals.map(
      (canUpdateUserOutgoingApproval) => new UserOutgoingApprovalPermissionWithDetails(canUpdateUserOutgoingApproval)
    );
    this.canUpdateAutoApproveSelfInitiatedOutgoingTransfers = data.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map(
      (actionPermission) => new ActionPermission(actionPermission)
    );
    this.canUpdateAutoApproveSelfInitiatedIncomingTransfers = data.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map(
      (actionPermission) => new ActionPermission(actionPermission)
    );
    this.canUpdateAutoApproveAllIncomingTransfers = data.canUpdateAutoApproveAllIncomingTransfers.map(
      (actionPermission) => new ActionPermission(actionPermission)
    );
  }

  clone(): UserPermissionsWithDetails<T> {
    if (this.constructor !== UserPermissionsWithDetails) {
      return super.clone() as UserPermissionsWithDetails<T>;
    }
    const out = Object.create(UserPermissionsWithDetails.prototype) as UserPermissionsWithDetails<T>;
    out.canUpdateOutgoingApprovals = this.canUpdateOutgoingApprovals.map((x) =>
      x?.constructor === UserOutgoingApprovalPermissionWithDetails ? x.clone() : new UserOutgoingApprovalPermissionWithDetails(deepCopyPrimitives(x))
    );
    out.canUpdateIncomingApprovals = this.canUpdateIncomingApprovals.map((x) =>
      x?.constructor === UserIncomingApprovalPermissionWithDetails ? x.clone() : new UserIncomingApprovalPermissionWithDetails(deepCopyPrimitives(x))
    );
    out.canUpdateAutoApproveSelfInitiatedOutgoingTransfers = this.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map((x) =>
      x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x))
    );
    out.canUpdateAutoApproveSelfInitiatedIncomingTransfers = this.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map((x) =>
      x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x))
    );
    out.canUpdateAutoApproveAllIncomingTransfers = this.canUpdateAutoApproveAllIncomingTransfers.map((x) =>
      x?.constructor === ActionPermission ? x.clone() : new ActionPermission(deepCopyPrimitives(x))
    );
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserPermissionsWithDetails<U> {
    if (this.constructor !== UserPermissionsWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserPermissionsWithDetails<U>;
    }
    const out = Object.create(UserPermissionsWithDetails.prototype) as UserPermissionsWithDetails<U>;
    out.canUpdateOutgoingApprovals = this.canUpdateOutgoingApprovals.map((x) =>
      (x?.constructor === UserOutgoingApprovalPermissionWithDetails ? x : new UserOutgoingApprovalPermissionWithDetails(x)).convert(convertFunction)
    );
    out.canUpdateIncomingApprovals = this.canUpdateIncomingApprovals.map((x) =>
      (x?.constructor === UserIncomingApprovalPermissionWithDetails ? x : new UserIncomingApprovalPermissionWithDetails(x)).convert(convertFunction)
    );
    out.canUpdateAutoApproveSelfInitiatedOutgoingTransfers = this.canUpdateAutoApproveSelfInitiatedOutgoingTransfers.map((x) =>
      (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)
    );
    out.canUpdateAutoApproveSelfInitiatedIncomingTransfers = this.canUpdateAutoApproveSelfInitiatedIncomingTransfers.map((x) =>
      (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)
    );
    out.canUpdateAutoApproveAllIncomingTransfers = this.canUpdateAutoApproveAllIncomingTransfers.map((x) =>
      (x?.constructor === ActionPermission ? x : new ActionPermission(x)).convert(convertFunction)
    );
    return out;
  }
}

function checkNotForbidden(permission: UniversalPermissionDetails, time?: bigint): Error | null {
  // Throw if current block time is a forbidden time
  const blockTime = time ?? BigInt(Date.now());
  const [, found] = permission.permanentlyForbiddenTimes.search(blockTime);
  if (found) {
    return new Error(
      `permission is forbidden from being executed at current time ${new Date(Number(blockTime)).toLocaleDateString() + ' ' + new Date(Number(blockTime)).toLocaleTimeString()}`
    );
  }

  return null;
}

function checkNotForbiddenForAllOverlaps(
  permissionDetails: UniversalPermissionDetails[],
  detailsToCheck: UniversalPermissionDetails[],
  time: bigint | undefined = undefined,
  usesLists?: boolean
): Error | null {
  let usesTokenIds = true;
  let usesTimelineTimes = true;
  let usesTransferTimes = true;
  let usesOwnershipTimes = true;
  let usesToLists = true;
  let usesFromLists = true;
  let usesInitiatedByLists = true;
  let usesApprovalIdLists = true;
  let usesAmountTrackerIdList = true;
  let usesChallengeTrackerIdList = true;

  // Apply dummy ranges to all detailsToCheck
  for (const detailToCheck of detailsToCheck) {
    if (detailToCheck.tokenId.start === -1n) {
      usesTokenIds = false;
      detailToCheck.tokenId = new UintRange({ start: BigInt(1n), end: BigInt(1n) }); // Dummy range
    }

    if (detailToCheck.timelineTime.start === -1n) {
      usesTimelineTimes = false;
      detailToCheck.timelineTime = new UintRange({ start: BigInt(1n), end: BigInt(1n) }); // Dummy range
    }

    if (detailToCheck.transferTime.start === -1n) {
      usesTransferTimes = false;
      detailToCheck.transferTime = new UintRange({ start: BigInt(1n), end: BigInt(1n) }); // Dummy range
    }

    if (detailToCheck.ownershipTime.start === -1n) {
      usesOwnershipTimes = false;
      detailToCheck.ownershipTime = new UintRange({ start: BigInt(1n), end: BigInt(1n) }); // Dummy range
    }

    if (!usesLists) {
      usesToLists = false;
      detailToCheck.toList = AddressList.AllAddresses();
    }

    if (!usesLists) {
      usesFromLists = false;
      detailToCheck.fromList = AddressList.AllAddresses();
    }

    if (!usesLists) {
      usesInitiatedByLists = false;
      detailToCheck.initiatedByList = AddressList.AllAddresses();
    }

    if (!usesLists) {
      usesApprovalIdLists = false;
      detailToCheck.approvalIdList = AddressList.AllAddresses();
    }
  }

  if (detailsToCheck.length === 0) {
    return null;
  }

  // Validate that for each updated timeline time, the current time is permitted
  // We iterate through all explicitly defined permissions (permissionDetails)
  // Pre-filter by permanentlyForbiddenTimes and lazily index `detailsToCheck` on its most
  // selective active interval dimension (`O((P + D) log D)` instead of `O(P * D)`) while
  // preserving exact outer (permissionDetails) error ordering.
  type IntervalDim = 'tokenId' | 'timelineTime' | 'transferTime' | 'ownershipTime';
  type DetailIndex = { dim: IntervalDim; tree: StaticIntervalTree<UniversalPermissionDetails> };
  let indexInitialized = false;
  let detailIndex: DetailIndex | null = null;

  const buildDetailIndex = (): DetailIndex | null => {
    if (detailsToCheck.length < 16) return null;

    const candidates: IntervalDim[] = [];
    if (usesTokenIds) candidates.push('tokenId');
    if (usesTimelineTimes) candidates.push('timelineTime');
    if (usesTransferTimes) candidates.push('transferTime');
    if (usesOwnershipTimes) candidates.push('ownershipTime');
    if (candidates.length === 0) return null;

    const sampleLen = detailsToCheck.length < 32 ? detailsToCheck.length : 32;
    let bestDim: IntervalDim | null = null;
    let bestAvgSpan = GO_MAX_UINT_64 + 1n;

    for (let ci = 0; ci < candidates.length; ci++) {
      const dim = candidates[ci];
      const r0 = detailsToCheck[0][dim];
      const firstStart = typeof r0.start === 'bigint' ? r0.start : BigInt(r0.start);
      const firstEnd = typeof r0.end === 'bigint' ? r0.end : BigInt(r0.end);
      let spanSum = firstEnd >= firstStart ? firstEnd - firstStart : 0n;
      let hasVariance = !(firstStart === 1n && firstEnd === GO_MAX_UINT_64);

      for (let si = 1; si < sampleLen; si++) {
        const r = detailsToCheck[si][dim];
        const s = typeof r.start === 'bigint' ? r.start : BigInt(r.start);
        const e = typeof r.end === 'bigint' ? r.end : BigInt(r.end);
        if (s !== firstStart || e !== firstEnd) hasVariance = true;
        if (e >= s) spanSum += e - s;
      }

      if (!hasVariance) continue;
      const avgSpan = spanSum / BigInt(sampleLen);
      if (bestDim === null || avgSpan < bestAvgSpan) {
        bestDim = dim;
        bestAvgSpan = avgSpan;
      }
    }

    if (bestDim === null) return null;
    const entries = new Array<{ start: bigint; end: bigint; origIdx: number; item: UniversalPermissionDetails }>(detailsToCheck.length);
    for (let di = 0; di < detailsToCheck.length; di++) {
      const d = detailsToCheck[di];
      const r = d[bestDim];
      entries[di] = {
        start: typeof r.start === 'bigint' ? r.start : BigInt(r.start),
        end: typeof r.end === 'bigint' ? r.end : BigInt(r.end),
        origIdx: di,
        item: d
      };
    }
    return { dim: bestDim, tree: new StaticIntervalTree(entries) };
  };

  const blockTime = time ?? BigInt(Date.now());
  for (let pi = 0; pi < permissionDetails.length; pi++) {
    const permissionDetail = permissionDetails[pi];
    if (!permissionDetail.permanentlyForbiddenTimes.searchIfExists(blockTime)) {
      continue;
    }

    if (!indexInitialized) {
      indexInitialized = true;
      detailIndex = buildDetailIndex();
    }

    let hasOverlap = false;
    if (detailIndex !== null) {
      const pr = permissionDetail[detailIndex.dim];
      const pStart = typeof pr.start === 'bigint' ? pr.start : BigInt(pr.start);
      const pEnd = typeof pr.end === 'bigint' ? pr.end : BigInt(pr.end);
      hasOverlap = detailIndex.tree.hasOverlapMatching(pStart, pEnd, (detailToCheck) =>
        universalPermissionDetailsOverlap(permissionDetail, detailToCheck)
      );
    } else {
      // complexity-ok: fallback for tiny inputs (D < 16) or when all active interval dims are identical full ranges
      for (let di = 0; di < detailsToCheck.length; di++) {
        if (universalPermissionDetailsOverlap(permissionDetail, detailsToCheck[di])) {
          hasOverlap = true;
          break;
        }
      }
    }

    if (hasOverlap) {
      const err = checkNotForbidden(permissionDetail, blockTime);
      if (err) {
        let errStr = err.message;
        if (usesTimelineTimes) {
          errStr += ` for the timeline times ${new Date(Number(permissionDetail.timelineTime.start)).toLocaleDateString() + ' ' + new Date(Number(permissionDetail.timelineTime.start)).toLocaleTimeString()} to ${new Date(Number(permissionDetail.timelineTime.end)).toLocaleDateString() + ' ' + new Date(Number(permissionDetail.timelineTime.end)).toLocaleTimeString()}`;
        }

        if (usesTransferTimes) {
          errStr += ` for the transfer times ${new Date(Number(permissionDetail.transferTime.start)).toLocaleDateString() + ' ' + new Date(Number(permissionDetail.transferTime.start)).toLocaleTimeString()} to ${new Date(Number(permissionDetail.transferTime.end)).toLocaleDateString() + ' ' + new Date(Number(permissionDetail.transferTime.end)).toLocaleTimeString()}`;
        }

        if (usesTokenIds) {
          errStr += ` for the token ids ${permissionDetail.tokenId.start} to ${permissionDetail.tokenId.end}`;
        }

        if (usesOwnershipTimes) {
          errStr += ` for the ownership times ${new Date(Number(permissionDetail.ownershipTime.start)).toLocaleDateString() + ' ' + new Date(Number(permissionDetail.ownershipTime.start)).toLocaleTimeString()} to ${new Date(Number(permissionDetail.ownershipTime.end)).toLocaleDateString() + ' ' + new Date(Number(permissionDetail.ownershipTime.end)).toLocaleTimeString()}`;
        }

        if (usesToLists) {
          errStr += ` for the to lists ${permissionDetail.toList.listId}`;
        }

        if (usesFromLists) {
          errStr += ` for the from lists ${permissionDetail.fromList.listId}`;
        }

        if (usesInitiatedByLists) {
          errStr += ` for the initiated by lists ${permissionDetail.initiatedByList.listId}`;
        }

        if (usesApprovalIdLists) {
          errStr += ` for the approval id ${permissionDetail.approvalIdList.listId}`;
        }

        return new Error(errStr);
      }
    }
  }

  return null;
}

/**
 * Validate if a universal permission update (old -> new) is valid (i.e. no permanently permitted or forbidden times are changed)
 *
 * @category Permissions
 */
function validateUniversalPermissionUpdate(oldPermissions: UniversalPermissionDetails[], newPermissions: UniversalPermissionDetails[]): Error | null {
  const [allOverlaps, inOldButNotNew] = getOverlapsAndNonOverlaps(oldPermissions, newPermissions);

  if (inOldButNotNew.length > 0) {
    let errMsg = `Permission ${getPermissionString(inOldButNotNew[0])} found in old permissions but not in new permissions`;
    if (inOldButNotNew.length > 1) {
      errMsg += ` (along with ${inOldButNotNew.length - 1} more)`;
    }
    return new Error(errMsg);
  }

  for (const overlapObj of allOverlaps) {
    const oldPermission = overlapObj.firstDetails;
    const newPermission = overlapObj.secondDetails;

    const [leftoverPermittedTimes] = oldPermission.permanentlyPermittedTimes.getOverlapDetails(newPermission.permanentlyPermittedTimes);
    const [leftoverForbiddenTimes] = oldPermission.permanentlyForbiddenTimes.getOverlapDetails(newPermission.permanentlyForbiddenTimes);

    if (leftoverPermittedTimes.length > 0 || leftoverForbiddenTimes.length > 0) {
      let errMsg = `Permission ${getPermissionString(oldPermission)} found in both new and old permissions but `;
      if (leftoverPermittedTimes.length > 0) {
        errMsg += 'previously explicitly allowed the times ( ';
        for (const oldPermittedTime of leftoverPermittedTimes) {
          errMsg += `${oldPermittedTime.start}-${oldPermittedTime.end} `;
        }
        errMsg += ') which are now set to disApproved';
      }
      if (leftoverForbiddenTimes.length > 0 && leftoverPermittedTimes.length > 0) {
        errMsg += ' and';
      }
      if (leftoverForbiddenTimes.length > 0) {
        errMsg += ' previously explicitly disApproved the times ( ';
        for (const oldForbiddenTime of leftoverForbiddenTimes) {
          errMsg += `${oldForbiddenTime.start}-${oldForbiddenTime.end} `;
        }
        errMsg += ') which are now set to allowed.';
      }
      return new Error(errMsg);
    }
  }

  return null;
}

function getPermissionString(permission: UniversalPermissionDetails): string {
  let str = '(';

  const maxUint64 = 18446744073709551615n; // Max Uint64 value in BigInt format

  if (permission.tokenId.start === maxUint64 || permission.tokenId.end === maxUint64) {
    str += `tokenId: ${permission.tokenId.start} `;
  }

  if (permission.timelineTime.start === maxUint64 || permission.timelineTime.end === maxUint64) {
    str += `timelineTime: ${permission.timelineTime.start} `;
  }

  if (permission.transferTime.start === maxUint64 || permission.transferTime.end === maxUint64) {
    str += `transferTime: ${permission.transferTime.start} `;
  }

  if (permission.ownershipTime.start === maxUint64 || permission.ownershipTime.end === maxUint64) {
    str += `ownershipTime: ${permission.ownershipTime.start} `;
  }

  if (permission.toList) {
    str += 'toList: ';
    if (!permission.toList.whitelist) {
      str += `${permission.toList.addresses.length} addresses `;
    } else {
      str += `all except ${permission.toList.addresses.length} addresses `;
    }

    if (permission.toList.addresses.length > 0 && permission.toList.addresses.length <= 5) {
      str += '(';
      for (const address of permission.toList.addresses) {
        str += address + ' ';
      }
      str += ')';
    }
  }

  if (permission.fromList) {
    str += 'fromList: ';
    if (!permission.fromList.whitelist) {
      str += `${permission.fromList.addresses.length} addresses `;
    } else {
      str += `all except ${permission.fromList.addresses.length} addresses `;
    }

    if (permission.fromList.addresses.length > 0 && permission.fromList.addresses.length <= 5) {
      str += '(';
      for (const address of permission.fromList.addresses) {
        str += address + ' ';
      }
      str += ')';
    }
  }

  if (permission.initiatedByList) {
    str += 'initiatedByList: ';
    if (!permission.initiatedByList.whitelist) {
      str += `${permission.initiatedByList.addresses.length} addresses `;
    } else {
      str += `all except ${permission.initiatedByList.addresses.length} addresses `;
    }

    if (permission.initiatedByList.addresses.length > 0 && permission.initiatedByList.addresses.length <= 5) {
      str += '(';
      for (const address of permission.initiatedByList.addresses) {
        str += address + ' ';
      }
      str += ')';
    }
  }

  str += ') ';

  return str;
}
