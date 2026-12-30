import type { iUserBalanceStore, iUserBalanceStoreWithDetails } from '@/interfaces/types/userBalances.js';
import type { ConvertOptions, CustomType } from '@/common/base.js';
import { BaseNumberTypeClass, convertClassPropertiesAndMaintainNumberTypes, deepCopyPrimitives } from '@/common/base.js';
import * as prototokenization from '@/proto/tokenization/transfers_pb.js';
import { UserBalanceStore as ProtoUserBalanceStore } from '@/proto/tokenization/user_balance_store_pb.js';
import { UserIncomingApproval as ProtoUserIncomingApproval, UserOutgoingApproval as ProtoUserOutgoingApproval } from '@/proto/tokenization/approvals_pb.js';
import { UserIncomingApproval, UserIncomingApprovalWithDetails, UserOutgoingApproval, UserOutgoingApprovalWithDetails } from './approvals.js';
import { UserPermissions, UserPermissionsWithDetails } from './permissions.js';
import type { NumberType } from '../common/string-numbers.js';
import { Stringify } from '../common/string-numbers.js';
import { BalanceArray, Balance } from './balances.js';

/**
 * @category Balances
 */
export class UserBalanceStore<T extends NumberType> extends BaseNumberTypeClass<UserBalanceStore<T>> implements iUserBalanceStore<T> {
  balances: BalanceArray<T>;
  incomingApprovals: UserIncomingApproval<T>[];
  outgoingApprovals: UserOutgoingApproval<T>[];
  userPermissions: UserPermissions<T>;
  autoApproveSelfInitiatedOutgoingTransfers: boolean;
  autoApproveSelfInitiatedIncomingTransfers: boolean;
  autoApproveAllIncomingTransfers: boolean;

  constructor(data: iUserBalanceStore<T>) {
    super();
    this.balances = BalanceArray.From(data.balances);
    this.incomingApprovals = data.incomingApprovals.map((x) => new UserIncomingApproval(x));
    this.outgoingApprovals = data.outgoingApprovals.map((x) => new UserOutgoingApproval(x));
    this.userPermissions = new UserPermissions(data.userPermissions);
    this.autoApproveSelfInitiatedOutgoingTransfers = data.autoApproveSelfInitiatedOutgoingTransfers;
    this.autoApproveSelfInitiatedIncomingTransfers = data.autoApproveSelfInitiatedIncomingTransfers;
    this.autoApproveAllIncomingTransfers = data.autoApproveAllIncomingTransfers;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserBalanceStore<U> {
    if (this.constructor !== UserBalanceStore || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserBalanceStore<U>;
    }
    const out = Object.create(UserBalanceStore.prototype) as UserBalanceStore<U>;
    out.balances =
      this.balances?.constructor === BalanceArray ? this.balances.convert(convertFunction) : BalanceArray.From(this.balances).convert(convertFunction);
    out.incomingApprovals = this.incomingApprovals.map((x) =>
      (x?.constructor === UserIncomingApproval ? x : new UserIncomingApproval(x)).convert(convertFunction)
    );
    out.outgoingApprovals = this.outgoingApprovals.map((x) =>
      (x?.constructor === UserOutgoingApproval ? x : new UserOutgoingApproval(x)).convert(convertFunction)
    );
    out.userPermissions = (
      this.userPermissions?.constructor === UserPermissions ? this.userPermissions : new UserPermissions(this.userPermissions)
    ).convert(convertFunction);
    out.autoApproveSelfInitiatedOutgoingTransfers = this.autoApproveSelfInitiatedOutgoingTransfers;
    out.autoApproveSelfInitiatedIncomingTransfers = this.autoApproveSelfInitiatedIncomingTransfers;
    out.autoApproveAllIncomingTransfers = this.autoApproveAllIncomingTransfers;
    return out;
  }

  clone(): UserBalanceStore<T> {
    if (this.constructor !== UserBalanceStore) {
      return super.clone() as UserBalanceStore<T>;
    }
    const out = Object.create(UserBalanceStore.prototype) as UserBalanceStore<T>;
    out.balances = this.balances?.constructor === BalanceArray ? this.balances.clone() : BalanceArray.From(this.balances);
    out.incomingApprovals = this.incomingApprovals.map((x) =>
      x?.constructor === UserIncomingApproval ? x.clone() : new UserIncomingApproval(deepCopyPrimitives(x))
    );
    out.outgoingApprovals = this.outgoingApprovals.map((x) =>
      x?.constructor === UserOutgoingApproval ? x.clone() : new UserOutgoingApproval(deepCopyPrimitives(x))
    );
    out.userPermissions =
      this.userPermissions?.constructor === UserPermissions
        ? this.userPermissions.clone()
        : new UserPermissions(deepCopyPrimitives(this.userPermissions));
    out.autoApproveSelfInitiatedOutgoingTransfers = this.autoApproveSelfInitiatedOutgoingTransfers;
    out.autoApproveSelfInitiatedIncomingTransfers = this.autoApproveSelfInitiatedIncomingTransfers;
    out.autoApproveAllIncomingTransfers = this.autoApproveAllIncomingTransfers;
    return out;
  }

  toProto(): ProtoUserBalanceStore {
    return new ProtoUserBalanceStore({
      ...(this.convert(Stringify) as any),
      incomingApprovals: this.incomingApprovals.map((x) => x.toProto()),
      outgoingApprovals: this.outgoingApprovals.map((x) => x.toProto())
    });
  }

  static fromProto<T extends NumberType>(item: ProtoUserBalanceStore, convertFunction: (item: NumberType) => T): UserBalanceStore<T> {
    return new UserBalanceStore({
      balances: item.balances.map((x) => Balance.fromProto(x, convertFunction)),
      incomingApprovals: item.incomingApprovals.map((x: ProtoUserIncomingApproval) => UserIncomingApproval.fromProto(x, convertFunction)),
      outgoingApprovals: item.outgoingApprovals.map((x: ProtoUserOutgoingApproval) => UserOutgoingApproval.fromProto(x, convertFunction)),
      userPermissions: item.userPermissions
        ? UserPermissions.fromProto(item.userPermissions, convertFunction)
        : new UserPermissions({
            canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
            canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
            canUpdateIncomingApprovals: [],
            canUpdateOutgoingApprovals: [],
            canUpdateAutoApproveAllIncomingTransfers: []
          }),
      autoApproveSelfInitiatedOutgoingTransfers: item.autoApproveSelfInitiatedOutgoingTransfers,
      autoApproveSelfInitiatedIncomingTransfers: item.autoApproveSelfInitiatedIncomingTransfers,
      autoApproveAllIncomingTransfers: item.autoApproveAllIncomingTransfers
    });
  }

  toBech32Addresses(prefix: string): UserBalanceStore<T> {
    return new UserBalanceStore({
      ...this,
      incomingApprovals: this.incomingApprovals.map((x) => x.toBech32Addresses(prefix)),
      outgoingApprovals: this.outgoingApprovals.map((x) => x.toBech32Addresses(prefix)),
      userPermissions: this.userPermissions.toBech32Addresses(prefix)
    });
  }
}

/**
 * @category Balances
 */
export class UserBalanceStoreWithDetails<T extends NumberType>
  extends UserBalanceStore<T>
  implements iUserBalanceStoreWithDetails<T>, CustomType<UserBalanceStoreWithDetails<T>>
{
  outgoingApprovals: UserOutgoingApprovalWithDetails<T>[];
  incomingApprovals: UserIncomingApprovalWithDetails<T>[];
  userPermissions: UserPermissionsWithDetails<T>;

  constructor(data: iUserBalanceStoreWithDetails<T>) {
    super(data);
    this.outgoingApprovals = data.outgoingApprovals.map((x) => new UserOutgoingApprovalWithDetails(x));
    this.incomingApprovals = data.incomingApprovals.map((x) => new UserIncomingApprovalWithDetails(x));
    this.userPermissions = new UserPermissionsWithDetails(data.userPermissions);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UserBalanceStoreWithDetails<U> {
    if (this.constructor !== UserBalanceStoreWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UserBalanceStoreWithDetails<U>;
    }
    const out = Object.create(UserBalanceStoreWithDetails.prototype) as UserBalanceStoreWithDetails<U>;
    out.balances =
      this.balances?.constructor === BalanceArray ? this.balances.convert(convertFunction) : BalanceArray.From(this.balances).convert(convertFunction);
    out.incomingApprovals = this.incomingApprovals.map((x) =>
      (x?.constructor === UserIncomingApprovalWithDetails ? x : new UserIncomingApprovalWithDetails(x)).convert(convertFunction)
    );
    out.outgoingApprovals = this.outgoingApprovals.map((x) =>
      (x?.constructor === UserOutgoingApprovalWithDetails ? x : new UserOutgoingApprovalWithDetails(x)).convert(convertFunction)
    );
    out.userPermissions = (
      this.userPermissions?.constructor === UserPermissionsWithDetails ? this.userPermissions : new UserPermissionsWithDetails(this.userPermissions)
    ).convert(convertFunction);
    out.autoApproveSelfInitiatedOutgoingTransfers = this.autoApproveSelfInitiatedOutgoingTransfers;
    out.autoApproveSelfInitiatedIncomingTransfers = this.autoApproveSelfInitiatedIncomingTransfers;
    out.autoApproveAllIncomingTransfers = this.autoApproveAllIncomingTransfers;
    return out;
  }

  clone(): UserBalanceStoreWithDetails<T> {
    if (this.constructor !== UserBalanceStoreWithDetails) {
      return super.clone() as UserBalanceStoreWithDetails<T>;
    }
    const out = Object.create(UserBalanceStoreWithDetails.prototype) as UserBalanceStoreWithDetails<T>;
    out.balances = this.balances?.constructor === BalanceArray ? this.balances.clone() : BalanceArray.From(this.balances);
    out.incomingApprovals = this.incomingApprovals.map((x) =>
      x?.constructor === UserIncomingApprovalWithDetails ? x.clone() : new UserIncomingApprovalWithDetails(deepCopyPrimitives(x))
    );
    out.outgoingApprovals = this.outgoingApprovals.map((x) =>
      x?.constructor === UserOutgoingApprovalWithDetails ? x.clone() : new UserOutgoingApprovalWithDetails(deepCopyPrimitives(x))
    );
    out.userPermissions =
      this.userPermissions?.constructor === UserPermissionsWithDetails
        ? this.userPermissions.clone()
        : new UserPermissionsWithDetails(deepCopyPrimitives(this.userPermissions));
    out.autoApproveSelfInitiatedOutgoingTransfers = this.autoApproveSelfInitiatedOutgoingTransfers;
    out.autoApproveSelfInitiatedIncomingTransfers = this.autoApproveSelfInitiatedIncomingTransfers;
    out.autoApproveAllIncomingTransfers = this.autoApproveAllIncomingTransfers;
    return out;
  }
}
