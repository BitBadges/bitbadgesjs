import { getConvertFunctionFromPrefix } from '@/address-converter/converter.js';
import type {
  BitBadgesAddress,
  iAliasPath,
  iAliasPathWithDetails,
  iAssetInfoDoc,
  iCosmosCoinWrapperPath,
  iCosmosCoinWrapperPathWithDetails,
  iPoolInfo,
  iPoolInfoVolume,
  iUpdateHistory,
  UNIXMilliTimestamp
} from '@/api-indexer/docs-types/interfaces.js';
import {
  BaseNumberTypeClass,
  clonePlainForConvert,
  convertClassPropertiesAndMaintainNumberTypes,
  ConvertOptions,
  CustomTypeClass,
  deepCopyPrimitives
} from '@/common/base.js';
import { Conversion, ConversionWithoutDenom, DenomUnit, DenomUnitWithDetails, PathMetadata, PathMetadataWithDetails } from '@/core/ibc-wrappers.js';
import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import { BigIntify, Stringify, type NumberType } from '../common/string-numbers.js';
import type { SignatureAlgorithm } from '../common/types.js';
import { fromProtoSignatureAlgorithm, toProtoSignatureAlgorithm } from './eth-signature-message.js';
import type {
  CollectionId,
  iAmountTrackerIdDetails,
  iApprovalIdentifierDetails,
  iCoinTransfer,
  iCollectionInvariants,
  iCollectionInvariantsWithDetails,
  iCollectionMetadata,
  iCollectionStats,
  iCosmosCoinBackedPath,
  iDynamicStore,
  iDynamicStoreValue,
  iETHSignatureChallenge,
  iETHSignatureProof,
  iEVMQueryChallenge,
  iEVMQueryChallengeMetadata,
  iEVMQueryChallengeWithDetails,
  iMerkleChallenge,
  iMerklePathItem,
  iMerkleProof,
  iMustOwnToken,
  iMustOwnTokens,
  iPrecalculateBalancesFromApprovalDetails,
  iPrecalculationOptions,
  iTokenMetadata,
  iVoteProof,
  iVoter,
  iVotingChallenge
} from '../interfaces/types/core.js';
import * as prototokenizationDynamicStores from '../proto/tokenization/dynamic_stores_pb.js';
import * as prototokenization from '../proto/tokenization/index.js';
import { Balance } from './balances.js';
import { CosmosCoin, iCosmosCoin } from './coin.js';
import type { UniversalPermission } from './overlaps.js';
import { GetFirstMatchOnly, getOverlapsAndNonOverlaps } from './overlaps.js';
import { ActionPermission, TokenIdsActionPermission } from './permissions.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { AllDefaultValues } from './validate-utils.js';

/**
 * TokenMetadata is used to represent the metadata for a range of token IDs.
 * The metadata can be hosted via a URI (via uri) or stored on-chain (via customData).
 *
 * We take first-match only for the token IDs.
 * If a token ID is in multiple TokenMetadata, we take the first match in a linear search.
 *
 * @category Collections
 */
export class TokenMetadata<T extends NumberType> extends BaseNumberTypeClass<TokenMetadata<T>> implements iTokenMetadata<T> {
  uri: string;
  tokenIds: UintRangeArray<T>;
  customData: string;

  constructor(tokenMetadata: iTokenMetadata<T>) {
    super();
    this.uri = tokenMetadata.uri;
    this.tokenIds = UintRangeArray.From(tokenMetadata.tokenIds);
    this.customData = tokenMetadata.customData;
  }

  clone(): TokenMetadata<T> {
    if (this.constructor !== TokenMetadata) return super.clone();
    const out = Object.create(TokenMetadata.prototype) as TokenMetadata<T>;
    out.uri = this.uri;
    out.tokenIds = this.tokenIds instanceof UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.customData = this.customData;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TokenMetadata<U> {
    if (this.constructor !== TokenMetadata || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TokenMetadata<U>;
    }
    const out = Object.create(TokenMetadata.prototype) as TokenMetadata<U>;
    out.uri = this.uri;
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.customData = this.customData;
    return out;
  }

  toProto(): prototokenization.TokenMetadata {
    return new prototokenization.TokenMetadata({
      uri: this.uri,
      tokenIds: this.tokenIds.map((b) => b.toProto()),
      customData: this.customData
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): TokenMetadata<U> {
    return TokenMetadata.fromProto(prototokenization.TokenMetadata.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): TokenMetadata<U> {
    return TokenMetadata.fromProto(prototokenization.TokenMetadata.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.TokenMetadata, convertFunction: (item: NumberType) => U): TokenMetadata<U> {
    return new TokenMetadata<U>({
      uri: item.uri,
      tokenIds: item.tokenIds.map((b) => UintRange.fromProto(b, convertFunction)),
      customData: item.customData
    });
  }

  /**
   * Get first matches for the token metadata (i.e. if there are duplicated token IDs, we take the first match in a linear search).
   */
  static getFirstMatches<T extends NumberType>(tokenMetadata: TokenMetadata<T>[]): TokenMetadata<T>[] {
    const metadataArr = tokenMetadata.map((b) => b.clone());
    if (metadataArr.length <= 1) return metadataArr;

    const normalize = (ranges: UintRangeArray<T>): Array<{ start: bigint; end: bigint }> => {
      const len = ranges.length;
      if (len === 0) return [];
      const raw: Array<{ start: bigint; end: bigint }> = new Array(len);
      let sorted = true;
      let prevStart = 0n;
      for (let i = 0; i < len; i++) {
        const s = BigInt(ranges[i].start);
        const e = BigInt(ranges[i].end);
        if (i > 0 && s < prevStart) sorted = false;
        prevStart = s;
        raw[i] = { start: s, end: e };
      }
      if (len === 1) return raw;
      if (!sorted) {
        raw.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
      }
      let writeIdx = 0;
      let cur = raw[0];
      for (let i = 1; i < len; i++) {
        const r = raw[i];
        if (r.start <= cur.end + 1n) {
          if (r.end > cur.end) cur.end = r.end;
        } else {
          raw[writeIdx++] = cur;
          cur = r;
        }
      }
      raw[writeIdx++] = cur;
      raw.length = writeIdx;
      return raw;
    };

    // Maintain sorted, disjoint, non-adjacent `seen` intervals.
    const seen: Array<{ start: bigint; end: bigint }> = normalize(metadataArr[0].tokenIds);

    // Binary search for first index in `seen` with seen[idx].end >= target
    const lowerBoundEnd = (target: bigint): number => {
      let lo = 0;
      let hi = seen.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (seen[mid].end < target) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };

    // Insert a range guaranteed disjoint from `seen`, merging with adjacent neighbors
    const insertDisjointIntoSeen = (start: bigint, end: bigint) => {
      let lo = 0;
      let hi = seen.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (seen[mid].start < start) lo = mid + 1;
        else hi = mid;
      }
      const mergeLeft = lo > 0 && seen[lo - 1].end + 1n === start;
      const mergeRight = lo < seen.length && end + 1n === seen[lo].start;
      if (mergeLeft && mergeRight) {
        seen[lo - 1].end = seen[lo].end;
        seen.splice(lo, 1);
      } else if (mergeLeft) {
        seen[lo - 1].end = end;
      } else if (mergeRight) {
        seen[lo].start = start;
      } else {
        seen.splice(lo, 0, { start, end });
      }
    };

    for (let i = 1; i < metadataArr.length; i++) {
      const otherMetadata = metadataArr[i];
      const origRanges = otherMetadata.tokenIds;
      if (origRanges.length === 0) continue;

      const sample = origRanges[0].start;
      const convert: (v: bigint) => T =
        typeof sample === 'bigint'
          ? (v) => v as unknown as T
          : typeof sample === 'string'
            ? (v) => v.toString() as unknown as T
            : (v) => Number(v) as unknown as T;

      const normalized = normalize(origRanges);
      const remaining: Array<{ start: bigint; end: bigint }> = [];

      for (let k = 0; k < normalized.length; k++) {
        let curStart = normalized[k].start;
        const curEnd = normalized[k].end;
        let idx = lowerBoundEnd(curStart);
        while (idx < seen.length && seen[idx].start <= curEnd) {
          const s = seen[idx];
          if (curStart < s.start) {
            remaining.push({ start: curStart, end: s.start - 1n });
          }
          if (s.end >= curEnd) {
            curStart = curEnd + 1n;
            break;
          }
          curStart = s.end + 1n;
          idx++;
        }
        if (curStart <= curEnd) {
          remaining.push({ start: curStart, end: curEnd });
        }
      }

      origRanges.length = 0;
      for (let r = 0; r < remaining.length; r++) {
        const rem = remaining[r];
        Array.prototype.push.call(origRanges, new UintRange<T>({ start: convert(rem.start), end: convert(rem.end) }));
        insertDisjointIntoSeen(rem.start, rem.end);
      }
    }

    return metadataArr;
  }
}

/**
 * CollectionMetadata represents the metadata of the collection
 *
 * @category Collections
 */
export class CollectionMetadata extends CustomTypeClass<CollectionMetadata> implements iCollectionMetadata {
  uri: string;
  customData: string;

  constructor(collectionMetadata: iCollectionMetadata) {
    super();
    this.uri = collectionMetadata.uri;
    this.customData = collectionMetadata.customData;
  }

  clone(): CollectionMetadata {
    if (this.constructor !== CollectionMetadata) return super.clone();
    return new CollectionMetadata(this);
  }

  toProto(): prototokenization.CollectionMetadata {
    return new prototokenization.CollectionMetadata({
      uri: this.uri,
      customData: this.customData
    });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): CollectionMetadata {
    return CollectionMetadata.fromProto(prototokenization.CollectionMetadata.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): CollectionMetadata {
    return CollectionMetadata.fromProto(prototokenization.CollectionMetadata.fromJsonString(jsonString, options));
  }

  static fromProto(item: prototokenization.CollectionMetadata): CollectionMetadata {
    return new CollectionMetadata({
      uri: item.uri,
      customData: item.customData
    });
  }
}

/**
 * @category Approvals / Transferability
 */
export class CoinTransfer<T extends NumberType> extends BaseNumberTypeClass<CoinTransfer<T>> implements iCoinTransfer<T> {
  to: BitBadgesAddress;
  coins: CosmosCoin<T>[];
  overrideFromWithApproverAddress: boolean;
  overrideToWithInitiator: boolean;

  constructor(coinTransfer: iCoinTransfer<T>) {
    super();
    this.to = coinTransfer.to;
    this.coins = coinTransfer.coins.map((b) => new CosmosCoin(b));
    this.overrideFromWithApproverAddress = coinTransfer.overrideFromWithApproverAddress;
    this.overrideToWithInitiator = coinTransfer.overrideToWithInitiator;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): CoinTransfer<T> {
    if (this.constructor !== CoinTransfer) return super.clone();
    const out = Object.create(CoinTransfer.prototype) as CoinTransfer<T>;
    out.to = this.to;
    const len = this.coins.length;
    const coins = new Array<CosmosCoin<T>>(len);
    for (let i = 0; i < len; i++) {
      const c = this.coins[i];
      coins[i] = c?.constructor === CosmosCoin ? c.clone() : new CosmosCoin<T>(c);
    }
    out.coins = coins;
    out.overrideFromWithApproverAddress = this.overrideFromWithApproverAddress;
    out.overrideToWithInitiator = this.overrideToWithInitiator;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CoinTransfer<U> {
    if (this.constructor !== CoinTransfer || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CoinTransfer<U>;
    }
    const out = Object.create(CoinTransfer.prototype) as CoinTransfer<U>;
    out.to = this.to;
    const len = this.coins.length;
    const coins = new Array<CosmosCoin<U>>(len);
    for (let i = 0; i < len; i++) {
      const b = this.coins[i];
      coins[i] = (b?.constructor === CosmosCoin ? b : new CosmosCoin(b)).convert(convertFunction);
    }
    out.coins = coins;
    out.overrideFromWithApproverAddress = this.overrideFromWithApproverAddress;
    out.overrideToWithInitiator = this.overrideToWithInitiator;
    return out;
  }

  toProto(): prototokenization.CoinTransfer {
    return new prototokenization.CoinTransfer(this.convert(Stringify));
  }

  static fromProto<U extends NumberType>(item: prototokenization.CoinTransfer, convertFunction: (item: NumberType) => U): CoinTransfer<U> {
    return new CoinTransfer<U>({
      to: item.to,
      coins: item.coins.map((b) => CosmosCoin.fromProto(b, convertFunction)),
      overrideFromWithApproverAddress: item.overrideFromWithApproverAddress,
      overrideToWithInitiator: item.overrideToWithInitiator
    });
  }

  toBech32Addresses(prefix: string): CoinTransfer<T> {
    return new CoinTransfer({
      ...this,
      to: getConvertFunctionFromPrefix(prefix)(this.to)
    });
  }
}

/**
 * ApprovalIdentifierDetails is used to represent an exact approval.
 *
 * @category Approvals / Transferability
 */
export class ApprovalIdentifierDetails<T extends NumberType>
  extends BaseNumberTypeClass<ApprovalIdentifierDetails<T>>
  implements iApprovalIdentifierDetails<T>
{
  approvalId: string;
  approvalLevel: string;
  approverAddress: BitBadgesAddress;
  version: T;
  constructor(approvalIdDetails: iApprovalIdentifierDetails<T>) {
    super();
    this.approvalId = approvalIdDetails.approvalId;
    this.approvalLevel = approvalIdDetails.approvalLevel;
    this.approverAddress = approvalIdDetails.approverAddress;
    this.version = approvalIdDetails.version;
  }

  getNumberFieldNames(): string[] {
    return ['version'];
  }

  static required(): ApprovalIdentifierDetails<NumberType> {
    return new ApprovalIdentifierDetails({
      approvalId: '',
      approvalLevel: '',
      approverAddress: '',
      version: '0'
    });
  }

  toProto(): prototokenization.ApprovalIdentifierDetails {
    return new prototokenization.ApprovalIdentifierDetails(this.clone().toJson());
  }

  clone(): ApprovalIdentifierDetails<T> {
    if (this.constructor !== ApprovalIdentifierDetails) return super.clone();
    return new ApprovalIdentifierDetails<T>({ ...this });
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ApprovalIdentifierDetails<U> {
    if (this.constructor !== ApprovalIdentifierDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ApprovalIdentifierDetails<U>;
    }
    const out = Object.create(ApprovalIdentifierDetails.prototype) as ApprovalIdentifierDetails<U>;
    out.approvalId = this.approvalId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    const v = this.version;
    const vt = typeof v;
    out.version = vt === 'bigint' || vt === 'number' || vt === 'string' ? convertFunction(v) : (undefined as unknown as U);
    return out;
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ApprovalIdentifierDetails<U> {
    return ApprovalIdentifierDetails.fromProto(prototokenization.ApprovalIdentifierDetails.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): ApprovalIdentifierDetails<U> {
    return ApprovalIdentifierDetails.fromProto(prototokenization.ApprovalIdentifierDetails.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.ApprovalIdentifierDetails,
    convertFunction: (item: NumberType) => U
  ): ApprovalIdentifierDetails<U> {
    return new ApprovalIdentifierDetails<U>({
      approvalId: item.approvalId,
      approvalLevel: item.approvalLevel,
      approverAddress: item.approverAddress,
      version: convertFunction(item.version)
    });
  }

  toBech32Addresses(prefix: string): ApprovalIdentifierDetails<T> {
    return new ApprovalIdentifierDetails<T>({
      ...this,
      approverAddress: getConvertFunctionFromPrefix(prefix)(this.approverAddress)
    });
  }
}

/**
 * PrecalculateBalancesFromApprovalDetails defines the details for precalculating balances from an approval.
 *
 * @category Approvals / Transferability
 */
export class PrecalculateBalancesFromApprovalDetails<T extends NumberType>
  extends BaseNumberTypeClass<PrecalculateBalancesFromApprovalDetails<T>>
  implements iPrecalculateBalancesFromApprovalDetails<T>
{
  approvalId: string;
  approvalLevel: string;
  approverAddress: BitBadgesAddress;
  version: T;
  precalculationOptions?: PrecalculationOptions<T>;

  constructor(data: iPrecalculateBalancesFromApprovalDetails<T>) {
    super();
    this.approvalId = data.approvalId;
    this.approvalLevel = data.approvalLevel;
    this.approverAddress = data.approverAddress;
    this.version = data.version;
    this.precalculationOptions = data.precalculationOptions ? new PrecalculationOptions(data.precalculationOptions) : undefined;
  }

  getNumberFieldNames(): string[] {
    return ['version'];
  }

  clone(): PrecalculateBalancesFromApprovalDetails<T> {
    if (this.constructor !== PrecalculateBalancesFromApprovalDetails) return super.clone();
    const out = Object.create(PrecalculateBalancesFromApprovalDetails.prototype) as PrecalculateBalancesFromApprovalDetails<T>;
    out.approvalId = this.approvalId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    out.version = this.version;
    out.precalculationOptions = this.precalculationOptions
      ? this.precalculationOptions.constructor === PrecalculationOptions
        ? this.precalculationOptions.clone()
        : new PrecalculationOptions(deepCopyPrimitives(this.precalculationOptions))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PrecalculateBalancesFromApprovalDetails<U> {
    if (this.constructor !== PrecalculateBalancesFromApprovalDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PrecalculateBalancesFromApprovalDetails<U>;
    }
    const out = Object.create(PrecalculateBalancesFromApprovalDetails.prototype) as PrecalculateBalancesFromApprovalDetails<U>;
    out.approvalId = this.approvalId;
    out.approvalLevel = this.approvalLevel;
    out.approverAddress = this.approverAddress;
    const v = this.version;
    const vt = typeof v;
    out.version = vt === 'bigint' || vt === 'number' || vt === 'string' ? convertFunction(v) : (undefined as unknown as U);
    out.precalculationOptions = this.precalculationOptions
      ? (this.precalculationOptions.constructor === PrecalculationOptions
          ? this.precalculationOptions
          : new PrecalculationOptions(this.precalculationOptions)
        ).convert(convertFunction)
      : undefined;
    return out;
  }

  toProto(): prototokenization.PrecalculateBalancesFromApprovalDetails {
    return new prototokenization.PrecalculateBalancesFromApprovalDetails(this.convert(Stringify).toJson());
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): PrecalculateBalancesFromApprovalDetails<U> {
    return PrecalculateBalancesFromApprovalDetails.fromProto(
      prototokenization.PrecalculateBalancesFromApprovalDetails.fromJson(jsonValue, options),
      convertFunction
    );
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): PrecalculateBalancesFromApprovalDetails<U> {
    return PrecalculateBalancesFromApprovalDetails.fromProto(
      prototokenization.PrecalculateBalancesFromApprovalDetails.fromJsonString(jsonString, options),
      convertFunction
    );
  }

  static fromProto<U extends NumberType>(
    item: prototokenization.PrecalculateBalancesFromApprovalDetails,
    convertFunction: (item: NumberType) => U
  ): PrecalculateBalancesFromApprovalDetails<U> {
    return new PrecalculateBalancesFromApprovalDetails<U>({
      approvalId: item.approvalId,
      approvalLevel: item.approvalLevel,
      approverAddress: item.approverAddress,
      version: convertFunction(item.version),
      precalculationOptions: item.precalculationOptions ? PrecalculationOptions.fromProto(item.precalculationOptions, convertFunction) : undefined
    });
  }

  toBech32Addresses(prefix: string): PrecalculateBalancesFromApprovalDetails<T> {
    return new PrecalculateBalancesFromApprovalDetails<T>({
      ...this,
      approverAddress: getConvertFunctionFromPrefix(prefix)(this.approverAddress),
      precalculationOptions: this.precalculationOptions ? new PrecalculationOptions(this.precalculationOptions) : undefined
    });
  }
}

/**
 * PrecalculationOptions defines the options for precalculating the balances.
 *
 * @category Approvals / Transferability
 */
export class PrecalculationOptions<T extends NumberType> extends BaseNumberTypeClass<PrecalculationOptions<T>> implements iPrecalculationOptions<T> {
  overrideTimestamp?: T;
  tokenIdsOverride?: UintRangeArray<T>;
  scalingMultiplier?: T;

  constructor(data: iPrecalculationOptions<T>) {
    super();
    this.overrideTimestamp = data.overrideTimestamp;
    this.tokenIdsOverride = data.tokenIdsOverride ? UintRangeArray.From(data.tokenIdsOverride) : undefined;
    this.scalingMultiplier = data.scalingMultiplier;
  }

  getNumberFieldNames(): string[] {
    return ['overrideTimestamp', 'scalingMultiplier'];
  }

  clone(): PrecalculationOptions<T> {
    if (this.constructor !== PrecalculationOptions) return super.clone();
    const out = Object.create(PrecalculationOptions.prototype) as PrecalculationOptions<T>;
    out.overrideTimestamp = this.overrideTimestamp;
    out.tokenIdsOverride = this.tokenIdsOverride
      ? this.tokenIdsOverride.constructor === UintRangeArray
        ? this.tokenIdsOverride.clone()
        : UintRangeArray.From(this.tokenIdsOverride)
      : undefined;
    out.scalingMultiplier = this.scalingMultiplier;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PrecalculationOptions<U> {
    if (this.constructor !== PrecalculationOptions || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PrecalculationOptions<U>;
    }
    const convNum = (v: any): U | undefined =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : undefined;
    const out = Object.create(PrecalculationOptions.prototype) as PrecalculationOptions<U>;
    out.overrideTimestamp = this.overrideTimestamp !== undefined ? convNum(this.overrideTimestamp) : undefined;
    out.tokenIdsOverride = this.tokenIdsOverride
      ? this.tokenIdsOverride.constructor === UintRangeArray
        ? this.tokenIdsOverride.convert(convertFunction)
        : UintRangeArray.From(this.tokenIdsOverride).convert(convertFunction)
      : undefined;
    out.scalingMultiplier = this.scalingMultiplier !== undefined ? convNum(this.scalingMultiplier) : undefined;
    return out;
  }

  static fromProto<U extends NumberType>(
    proto: prototokenization.PrecalculationOptions,
    convertFunction: (item: NumberType) => U
  ): PrecalculationOptions<U> {
    return new PrecalculationOptions({
      overrideTimestamp: convertFunction(proto.overrideTimestamp),
      tokenIdsOverride: proto.tokenIdsOverride ? UintRangeArray.From(proto.tokenIdsOverride).convert(convertFunction) : undefined,
      scalingMultiplier: convertFunction(proto.scalingMultiplier ?? '0')
    });
  }
}

/**
 * AmountTrackerIdDetails is used to represent an exact approval tracker ID.
 *
 * @category Approvals / Transferability
 */
export class AmountTrackerIdDetails<T extends NumberType>
  extends BaseNumberTypeClass<AmountTrackerIdDetails<T>>
  implements iAmountTrackerIdDetails<T>
{
  collectionId: CollectionId;
  amountTrackerId: string;
  approvalId: string;
  approvalLevel: string;
  approverAddress: BitBadgesAddress;
  trackerType: string;
  approvedAddress: BitBadgesAddress;

  constructor(approvalIdDetails: iAmountTrackerIdDetails<T>) {
    super();
    this.collectionId = approvalIdDetails.collectionId;
    this.amountTrackerId = approvalIdDetails.amountTrackerId;
    this.approvalLevel = approvalIdDetails.approvalLevel;
    this.approverAddress = approvalIdDetails.approverAddress;
    this.trackerType = approvalIdDetails.trackerType;
    this.approvedAddress = approvalIdDetails.approvedAddress;
    this.approvalId = approvalIdDetails.approvalId;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AmountTrackerIdDetails<U> {
    return new AmountTrackerIdDetails<U>({
      collectionId: this.collectionId,
      amountTrackerId: this.amountTrackerId,
      approvalLevel: this.approvalLevel,
      approverAddress: this.approverAddress,
      trackerType: this.trackerType,
      approvedAddress: this.approvedAddress,
      approvalId: this.approvalId
    });
  }
}

/**
 * MustOwnToken is used to represent a must own token for an approval.
 *
 * @category Approvals / Transferability
 */
export class MustOwnTokens<T extends NumberType> extends BaseNumberTypeClass<MustOwnTokens<T>> implements iMustOwnTokens<T> {
  amountRange: UintRange<T>;
  tokenIds: UintRangeArray<T>;
  overrideWithCurrentTime: boolean;
  mustSatisfyForAllAssets: boolean;
  ownershipTimes: UintRangeArray<T>;
  ownershipCheckParty?: string;

  collectionId: string;
  constructor(mustOwnToken: iMustOwnToken<T>) {
    super();
    this.amountRange = new UintRange<T>(mustOwnToken.amountRange);
    this.tokenIds = UintRangeArray.From(mustOwnToken.tokenIds);
    this.overrideWithCurrentTime = mustOwnToken.overrideWithCurrentTime;
    this.mustSatisfyForAllAssets = mustOwnToken.mustSatisfyForAllAssets;
    this.ownershipTimes = UintRangeArray.From(mustOwnToken.ownershipTimes);
    this.ownershipCheckParty = mustOwnToken.ownershipCheckParty;
    this.collectionId = mustOwnToken.collectionId;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): MustOwnTokens<T> {
    if (this.constructor !== MustOwnTokens) return super.clone();
    const out = Object.create(MustOwnTokens.prototype) as MustOwnTokens<T>;
    out.amountRange = this.amountRange?.constructor === UintRange ? this.amountRange.clone() : new UintRange(deepCopyPrimitives(this.amountRange));
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.overrideWithCurrentTime = this.overrideWithCurrentTime;
    out.mustSatisfyForAllAssets = this.mustSatisfyForAllAssets;
    out.ownershipTimes = this.ownershipTimes?.constructor === UintRangeArray ? this.ownershipTimes.clone() : UintRangeArray.From(this.ownershipTimes);
    out.ownershipCheckParty = this.ownershipCheckParty;
    out.collectionId = this.collectionId;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): MustOwnTokens<U> {
    if (this.constructor !== MustOwnTokens || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as MustOwnTokens<U>;
    }
    const out = Object.create(MustOwnTokens.prototype) as MustOwnTokens<U>;
    out.amountRange = (this.amountRange?.constructor === UintRange ? this.amountRange : new UintRange(this.amountRange)).convert(convertFunction);
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.overrideWithCurrentTime = this.overrideWithCurrentTime;
    out.mustSatisfyForAllAssets = this.mustSatisfyForAllAssets;
    out.ownershipTimes =
      this.ownershipTimes?.constructor === UintRangeArray
        ? this.ownershipTimes.convert(convertFunction)
        : UintRangeArray.From(this.ownershipTimes).convert(convertFunction);
    out.ownershipCheckParty = this.ownershipCheckParty;
    out.collectionId = this.collectionId;
    return out;
  }

  toProto(): prototokenization.MustOwnTokens {
    return new prototokenization.MustOwnTokens(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): MustOwnTokens<U> {
    return MustOwnTokens.fromProto(prototokenization.MustOwnTokens.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): MustOwnTokens<U> {
    return MustOwnTokens.fromProto(prototokenization.MustOwnTokens.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.MustOwnTokens, convertFunction: (item: NumberType) => U): MustOwnTokens<U> {
    return new MustOwnTokens<U>({
      amountRange: item.amountRange
        ? new UintRange(item.amountRange).convert(convertFunction)
        : new UintRange({ start: 0n, end: 0n }).convert(convertFunction),
      tokenIds: item.tokenIds ? UintRangeArray.From(item.tokenIds).convert(convertFunction) : new UintRangeArray<U>(),
      overrideWithCurrentTime: item.overrideWithCurrentTime,
      mustSatisfyForAllAssets: item.mustSatisfyForAllAssets,
      ownershipTimes: item.ownershipTimes ? UintRangeArray.From(item.ownershipTimes).convert(convertFunction) : new UintRangeArray<U>(),
      ownershipCheckParty: item.ownershipCheckParty,
      collectionId: item.collectionId
    });
  }
}

/**
 * MerkleChallenge is used to represent a merkle challenge for an approval.
 *
 * @category Approvals / Transferability
 */
export class MerkleChallenge<T extends NumberType> extends BaseNumberTypeClass<MerkleChallenge<T>> implements iMerkleChallenge<T> {
  root: string;
  expectedProofLength: T;
  useCreatorAddressAsLeaf: boolean;
  maxUsesPerLeaf: T;
  uri: string;
  customData: string;
  challengeTrackerId: string;
  leafSigner: string;
  leafSignerAlgorithm?: SignatureAlgorithm;

  constructor(merkleChallenge: iMerkleChallenge<T>) {
    super();
    this.root = merkleChallenge.root;
    this.expectedProofLength = merkleChallenge.expectedProofLength;
    this.useCreatorAddressAsLeaf = merkleChallenge.useCreatorAddressAsLeaf;
    this.maxUsesPerLeaf = merkleChallenge.maxUsesPerLeaf;
    this.uri = merkleChallenge.uri;
    this.customData = merkleChallenge.customData;
    this.challengeTrackerId = merkleChallenge.challengeTrackerId;
    this.leafSigner = merkleChallenge.leafSigner;
    if (merkleChallenge.leafSignerAlgorithm !== undefined) {
      this.leafSignerAlgorithm = merkleChallenge.leafSignerAlgorithm;
    }
  }

  static required(): MerkleChallenge<NumberType> {
    return new MerkleChallenge({
      root: '',
      expectedProofLength: 0,
      useCreatorAddressAsLeaf: false,
      maxUsesPerLeaf: 0,
      uri: '',
      customData: '',
      challengeTrackerId: '',
      leafSigner: ''
    });
  }

  getNumberFieldNames(): string[] {
    return ['expectedProofLength', 'maxUsesPerLeaf'];
  }

  clone(): MerkleChallenge<T> {
    if (this.constructor !== MerkleChallenge) return super.clone();
    const out = Object.create(MerkleChallenge.prototype) as MerkleChallenge<T>;
    out.root = this.root;
    out.expectedProofLength = this.expectedProofLength;
    out.useCreatorAddressAsLeaf = this.useCreatorAddressAsLeaf;
    out.maxUsesPerLeaf = this.maxUsesPerLeaf;
    out.uri = this.uri;
    out.customData = this.customData;
    out.challengeTrackerId = this.challengeTrackerId;
    out.leafSigner = this.leafSigner;
    if (this.leafSignerAlgorithm !== undefined) {
      out.leafSignerAlgorithm = this.leafSignerAlgorithm;
    }
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): MerkleChallenge<U> {
    if (this.constructor !== MerkleChallenge || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as MerkleChallenge<U>;
    }
    const out = Object.create(MerkleChallenge.prototype) as MerkleChallenge<U>;
    out.root = this.root;
    out.expectedProofLength = convertFunction(this.expectedProofLength);
    out.useCreatorAddressAsLeaf = this.useCreatorAddressAsLeaf;
    out.maxUsesPerLeaf = convertFunction(this.maxUsesPerLeaf);
    out.uri = this.uri;
    out.customData = this.customData;
    out.challengeTrackerId = this.challengeTrackerId;
    out.leafSigner = this.leafSigner;
    if (this.leafSignerAlgorithm !== undefined) {
      out.leafSignerAlgorithm = this.leafSignerAlgorithm;
    }
    return out;
  }

  toProto(): prototokenization.MerkleChallenge {
    const converted = this.convert(Stringify);
    return new prototokenization.MerkleChallenge({
      root: converted.root,
      expectedProofLength: converted.expectedProofLength,
      useCreatorAddressAsLeaf: converted.useCreatorAddressAsLeaf,
      maxUsesPerLeaf: converted.maxUsesPerLeaf,
      uri: converted.uri,
      customData: converted.customData,
      challengeTrackerId: converted.challengeTrackerId,
      leafSigner: converted.leafSigner,
      ...(converted.leafSignerAlgorithm !== undefined
        ? { leafSignerAlgorithm: toProtoSignatureAlgorithm(converted.leafSignerAlgorithm) }
        : {})
    });
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): MerkleChallenge<U> {
    return MerkleChallenge.fromProto(prototokenization.MerkleChallenge.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): MerkleChallenge<U> {
    return MerkleChallenge.fromProto(prototokenization.MerkleChallenge.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.MerkleChallenge, convertFunction: (item: NumberType) => U): MerkleChallenge<U> {
    const leafSignerAlgorithm = fromProtoSignatureAlgorithm(item.leafSignerAlgorithm);
    return new MerkleChallenge<U>({
      root: item.root,
      expectedProofLength: convertFunction(BigInt(item.expectedProofLength)),
      useCreatorAddressAsLeaf: item.useCreatorAddressAsLeaf,
      maxUsesPerLeaf: convertFunction(BigInt(item.maxUsesPerLeaf)),
      uri: item.uri,
      customData: item.customData,
      challengeTrackerId: item.challengeTrackerId,
      leafSigner: item.leafSigner,
      ...(leafSignerAlgorithm !== undefined ? { leafSignerAlgorithm } : {})
    });
  }
}

/**
 * MerklePathItem is used to represent a merkle path item.
 *
 * @category Approvals / Transferability
 */
export class MerklePathItem extends CustomTypeClass<MerklePathItem> {
  aunt: string;
  onRight: boolean;

  constructor(merklePathItem: iMerklePathItem) {
    super();
    this.aunt = merklePathItem.aunt;
    this.onRight = merklePathItem.onRight;
  }

  static required(): MerklePathItem {
    return new MerklePathItem({
      aunt: '',
      onRight: false
    });
  }

  toProto(): prototokenization.MerklePathItem {
    return new prototokenization.MerklePathItem(this.clone().toJson());
  }

  clone(): MerklePathItem {
    if (this.constructor !== MerklePathItem) return super.clone();
    return new MerklePathItem({ ...this });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): MerklePathItem {
    return MerklePathItem.fromProto(prototokenization.MerklePathItem.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): MerklePathItem {
    return MerklePathItem.fromProto(prototokenization.MerklePathItem.fromJsonString(jsonString, options));
  }

  static fromProto(item: prototokenization.MerklePathItem): MerklePathItem {
    return new MerklePathItem({ ...item });
  }
}

/**
 * MerkleProof is used to represent a merkle proof.
 * The merkle proof is used to prove that a leaf is in a merkle tree.
 *
 * @category Approvals / Transferability
 */
export class MerkleProof extends CustomTypeClass<MerkleProof> implements MerkleProof {
  aunts: MerklePathItem[];
  leaf: string;
  leafSignature: string;

  constructor(merkleProof: iMerkleProof) {
    super();
    this.aunts = merkleProof.aunts.map((b) => new MerklePathItem(b));
    this.leaf = merkleProof.leaf;
    this.leafSignature = merkleProof.leafSignature;
  }

  static required(): MerkleProof {
    return new MerkleProof({
      aunts: [],
      leaf: '',
      leafSignature: ''
    });
  }

  toProto(): prototokenization.MerkleProof {
    return new prototokenization.MerkleProof(this.clone().toJson());
  }

  clone(): MerkleProof {
    if (this.constructor !== MerkleProof) return super.clone();
    return new MerkleProof({ ...this });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): MerkleProof {
    return MerkleProof.fromProto(prototokenization.MerkleProof.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): MerkleProof {
    return MerkleProof.fromProto(prototokenization.MerkleProof.fromJsonString(jsonString, options));
  }

  static fromProto(item: prototokenization.MerkleProof): MerkleProof {
    return new MerkleProof({
      aunts: item.aunts.map((b) => MerklePathItem.fromProto(b)),
      leaf: item.leaf,
      leafSignature: item.leafSignature
    });
  }
}

/**
 * Validates a state transition (old to new) for the timeline, given the current permissions that are set.
 *
 * @remarks
 * Can also be used via the corresponding wrapper function in BitBadgesCollection
 *
 * @category Timelines
 */
export function validateIsArchivedUpdate<T extends NumberType>(
  oldIsArchived: boolean,
  newIsArchived: boolean,
  canArchiveCollection: ActionPermission<T>[]
): Error | null {
  // Check if there are any changes
  if (oldIsArchived === newIsArchived) {
    return null; // No changes
  }

  // Check if permission allows the update
  return ActionPermission.check(canArchiveCollection.map((b) => b.convert(BigIntify)));
}

const castTokenMetadataToUniversalPermission = <T extends NumberType>(tokenMetadata: TokenMetadata<T>[]): UniversalPermission[] => {
  if (tokenMetadata.length === 0) {
    return [];
  }

  const castedPermissions: UniversalPermission[] = [];
  for (const metadata of tokenMetadata) {
    castedPermissions.push({
      ...AllDefaultValues,
      tokenIds: metadata.tokenIds.convert(BigIntify),
      usesTokenIds: true,
      arbitraryValue: metadata.uri + '<><><>' + metadata.customData
    });
  }
  return castedPermissions;
};

/**
 * Validates a state transition (old to new) for token metadata, given the current permissions that are set.
 *
 * @remarks
 * Can also be used via the corresponding wrapper function in BitBadgesCollection
 *
 * @category Timelines
 */
export function validateTokenMetadataUpdate<T extends NumberType>(
  oldTokenMetadata: TokenMetadata<T>[],
  newTokenMetadata: TokenMetadata<T>[],
  canUpdateTokenMetadata: TokenIdsActionPermission<T>[]
): Error | null {
  // Check if there are any changes
  if (JSON.stringify(oldTokenMetadata) === JSON.stringify(newTokenMetadata)) {
    return null; // No changes
  }

  // Extract token IDs from the changes
  const tokenIds: UintRange<bigint>[] = [];
  const oldFirstMatches = GetFirstMatchOnly(castTokenMetadataToUniversalPermission(oldTokenMetadata));
  const newFirstMatches = GetFirstMatchOnly(castTokenMetadataToUniversalPermission(newTokenMetadata));
  const [overlapObjects, inOldButNotNew, inNewButNotOld] = getOverlapsAndNonOverlaps(oldFirstMatches, newFirstMatches);

  for (const overlapObject of overlapObjects) {
    tokenIds.push(overlapObject.overlap.tokenId);
  }
  for (const detail of inOldButNotNew) {
    tokenIds.push(detail.tokenId);
  }
  for (const detail of inNewButNotOld) {
    tokenIds.push(detail.tokenId);
  }

  // Check if permission allows the update for these token IDs
  const details = tokenIds.map((tokenId) => ({
    tokenIds: UintRangeArray.From([tokenId])
  }));

  return TokenIdsActionPermission.check(
    details,
    canUpdateTokenMetadata.map((b) => b.convert(BigIntify))
  );
}

/**
 * Validates a state transition (old to new) for collection metadata, given the current permissions that are set.
 *
 * @remarks
 * Can also be used via the corresponding wrapper function in BitBadgesCollection
 *
 * @category Timelines
 */
export function validateCollectionMetadataUpdate<T extends NumberType>(
  oldCollectionMetadata: iCollectionMetadata,
  newCollectionMetadata: iCollectionMetadata,
  canUpdateCollectionMetadata: ActionPermission<T>[]
): Error | null {
  // Check if there are any changes
  if (JSON.stringify(oldCollectionMetadata) === JSON.stringify(newCollectionMetadata)) {
    return null; // No changes
  }

  // Check if permission allows the update
  return ActionPermission.check(canUpdateCollectionMetadata.map((b) => b.convert(BigIntify)));
}

/**
 * Validates a state transition (old to new) for manager, given the current permissions that are set.
 *
 * @remarks
 * Can also be used via the corresponding wrapper function in BitBadgesCollection
 *
 * @category Timelines
 */
export function validateManagerUpdate<T extends NumberType>(
  oldManager: BitBadgesAddress,
  newManager: BitBadgesAddress,
  canUpdateManager: ActionPermission<T>[]
): Error | null {
  // Check if there are any changes
  if (oldManager === newManager) {
    return null; // No changes
  }

  // Check if permission allows the update
  return ActionPermission.check(canUpdateManager.map((b) => b.convert(BigIntify)));
}

/**
 * Validates a state transition (old to new) for custom data, given the current permissions that are set.
 *
 * @remarks
 * Can also be used via the corresponding wrapper function in BitBadgesCollection
 *
 * @category Timelines
 */
export function validateCustomDataUpdate<T extends NumberType>(
  oldCustomData: string,
  newCustomData: string,
  canUpdateCustomData: ActionPermission<T>[]
): Error | null {
  // Check if there are any changes
  if (oldCustomData === newCustomData) {
    return null; // No changes
  }

  // Check if permission allows the update
  return ActionPermission.check(canUpdateCustomData.map((b) => b.convert(BigIntify)));
}

/**
 * Validates a state transition (old to new) for standards, given the current permissions that are set.
 *
 * @remarks
 * Can also be used via the corresponding wrapper function in BitBadgesCollection
 *
 * @category Timelines
 */
export function validateStandardsUpdate<T extends NumberType>(
  oldStandards: string[],
  newStandards: string[],
  canUpdateStandards: ActionPermission<T>[]
): Error | null {
  // Check if there are any changes
  if (JSON.stringify(oldStandards) === JSON.stringify(newStandards)) {
    return null; // No changes
  }

  // Check if permission allows the update
  return ActionPermission.check(canUpdateStandards.map((b) => b.convert(BigIntify)));
}

/**
 * @inheritDoc iCosmosCoinWrapperPath
 * @category Indexer
 */
export class CosmosCoinWrapperPath<T extends NumberType> extends CustomTypeClass<CosmosCoinWrapperPath<T>> implements iCosmosCoinWrapperPath<T> {
  address: string;
  denom: string;
  conversion: ConversionWithoutDenom<T>;
  symbol: string;
  denomUnits: DenomUnit<T>[];
  allowOverrideWithAnyValidToken: boolean;
  metadata: PathMetadata;

  constructor(data: iCosmosCoinWrapperPath<T>) {
    super();
    this.address = data.address;
    this.denom = data.denom;
    this.conversion = new ConversionWithoutDenom(data.conversion);
    this.symbol = data.symbol;
    this.denomUnits = data.denomUnits.map((unit) => new DenomUnit(unit));
    this.allowOverrideWithAnyValidToken = data.allowOverrideWithAnyValidToken;
    this.metadata = new PathMetadata(data.metadata);
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): CosmosCoinWrapperPath<T> {
    if (this.constructor !== CosmosCoinWrapperPath) return super.clone();
    const out = Object.create(CosmosCoinWrapperPath.prototype) as CosmosCoinWrapperPath<T>;
    out.address = this.address;
    out.denom = this.denom;
    out.conversion =
      this.conversion?.constructor === ConversionWithoutDenom
        ? this.conversion.clone()
        : new ConversionWithoutDenom(deepCopyPrimitives(this.conversion));
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) => (u?.constructor === DenomUnit ? u.clone() : new DenomUnit(deepCopyPrimitives(u))));
    out.allowOverrideWithAnyValidToken = this.allowOverrideWithAnyValidToken;
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(deepCopyPrimitives(this.metadata));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CosmosCoinWrapperPath<U> {
    if (this.constructor !== CosmosCoinWrapperPath || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CosmosCoinWrapperPath<U>;
    }
    const out = Object.create(CosmosCoinWrapperPath.prototype) as CosmosCoinWrapperPath<U>;
    out.address = this.address;
    out.denom = this.denom;
    out.conversion = (
      this.conversion?.constructor === ConversionWithoutDenom ? this.conversion : new ConversionWithoutDenom(this.conversion)
    ).convert(convertFunction);
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) => (u?.constructor === DenomUnit ? u : new DenomUnit(u)).convert(convertFunction));
    out.allowOverrideWithAnyValidToken = this.allowOverrideWithAnyValidToken;
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(clonePlainForConvert(this.metadata));
    return out;
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.CosmosCoinWrapperPath,
    convertFunction: (item: NumberType) => U
  ): CosmosCoinWrapperPath<U> {
    const denomUnits = protoMsg.denomUnits.map((unit) => DenomUnit.fromProto(unit, convertFunction));
    return new CosmosCoinWrapperPath<NumberType>({
      address: protoMsg.address,
      denom: protoMsg.denom,
      conversion: protoMsg.conversion
        ? ConversionWithoutDenom.fromProto(protoMsg.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0') }, sideB: [] },
      symbol: protoMsg.symbol,
      denomUnits: denomUnits,
      allowOverrideWithAnyValidToken: protoMsg.allowOverrideWithAnyValidToken,
      metadata: protoMsg.metadata ? PathMetadata.fromProto(protoMsg.metadata) : { uri: '', customData: '' }
    }).convert(convertFunction);
  }
}

/**
 * @inheritDoc iAliasPath
 * @category Indexer
 */
export class AliasPath<T extends NumberType> extends CustomTypeClass<AliasPath<T>> implements iAliasPath<T> {
  denom: string;
  conversion: ConversionWithoutDenom<T>;
  symbol: string;
  denomUnits: DenomUnit<T>[];
  metadata: PathMetadata;

  constructor(data: iAliasPath<T>) {
    super();
    this.denom = data.denom;
    this.conversion = new ConversionWithoutDenom(data.conversion);
    this.symbol = data.symbol;
    this.denomUnits = data.denomUnits.map((unit) => new DenomUnit(unit));
    this.metadata = new PathMetadata(data.metadata);
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): AliasPath<T> {
    if (this.constructor !== AliasPath) return super.clone();
    const out = Object.create(AliasPath.prototype) as AliasPath<T>;
    out.denom = this.denom;
    out.conversion =
      this.conversion?.constructor === ConversionWithoutDenom
        ? this.conversion.clone()
        : new ConversionWithoutDenom(deepCopyPrimitives(this.conversion));
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) => (u?.constructor === DenomUnit ? u.clone() : new DenomUnit(deepCopyPrimitives(u))));
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(deepCopyPrimitives(this.metadata));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AliasPath<U> {
    if (this.constructor !== AliasPath || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AliasPath<U>;
    }
    const out = Object.create(AliasPath.prototype) as AliasPath<U>;
    out.denom = this.denom;
    out.conversion = (
      this.conversion?.constructor === ConversionWithoutDenom ? this.conversion : new ConversionWithoutDenom(this.conversion)
    ).convert(convertFunction);
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) => (u?.constructor === DenomUnit ? u : new DenomUnit(u)).convert(convertFunction));
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(clonePlainForConvert(this.metadata));
    return out;
  }

  static fromProto<U extends NumberType>(protoMsg: prototokenization.AliasPath, convertFunction: (item: NumberType) => U): AliasPath<U> {
    const denomUnits = protoMsg.denomUnits.map((unit) => DenomUnit.fromProto(unit, convertFunction));
    return new AliasPath<NumberType>({
      denom: protoMsg.denom,
      conversion: protoMsg.conversion
        ? ConversionWithoutDenom.fromProto(protoMsg.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0') }, sideB: [] },
      symbol: protoMsg.symbol,
      denomUnits: denomUnits,
      metadata: protoMsg.metadata ? PathMetadata.fromProto(protoMsg.metadata) : { uri: '', customData: '' }
    }).convert(convertFunction);
  }
}

/**
 * @inheritDoc iAliasPathWithDetails
 * @category Indexer
 */
export class AliasPathWithDetails<T extends NumberType> extends AliasPath<T> implements iAliasPathWithDetails<T> {
  override metadata: PathMetadataWithDetails<T>;
  override denomUnits: DenomUnitWithDetails<T>[];
  poolInfos?: PoolInfo<T>[] | undefined;
  assetPairInfos?: AssetInfoDoc<T>[] | undefined;

  constructor(data: iAliasPathWithDetails<T>) {
    super(data);
    this.metadata = new PathMetadataWithDetails(data.metadata);
    this.denomUnits = data.denomUnits.map((unit) => new DenomUnitWithDetails(unit));
    this.poolInfos = data.poolInfos?.map((poolInfo) => {
      return new PoolInfo(poolInfo);
    });
    this.assetPairInfos = data.assetPairInfos?.map((assetPairInfo) => {
      return new AssetInfoDoc(assetPairInfo);
    });
  }

  clone(): AliasPathWithDetails<T> {
    if (this.constructor !== AliasPathWithDetails) return super.clone() as AliasPathWithDetails<T>;
    const out = Object.create(AliasPathWithDetails.prototype) as AliasPathWithDetails<T>;
    out.denom = this.denom;
    out.conversion =
      this.conversion?.constructor === ConversionWithoutDenom
        ? this.conversion.clone()
        : new ConversionWithoutDenom(deepCopyPrimitives(this.conversion));
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) =>
      u?.constructor === DenomUnitWithDetails ? u.clone() : new DenomUnitWithDetails(deepCopyPrimitives(u))
    );
    out.metadata =
      this.metadata?.constructor === PathMetadataWithDetails
        ? this.metadata.clone()
        : new PathMetadataWithDetails(deepCopyPrimitives(this.metadata));
    out.poolInfos = this.poolInfos ? this.poolInfos.map((x) => (x?.constructor === PoolInfo ? x.clone() : new PoolInfo(deepCopyPrimitives(x)))) : undefined;
    out.assetPairInfos = this.assetPairInfos
      ? this.assetPairInfos.map((x) => (x?.constructor === AssetInfoDoc ? x.clone() : new AssetInfoDoc(deepCopyPrimitives(x))))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AliasPathWithDetails<U> {
    if (this.constructor !== AliasPathWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AliasPathWithDetails<U>;
    }
    const out = Object.create(AliasPathWithDetails.prototype) as AliasPathWithDetails<U>;
    out.denom = this.denom;
    out.conversion = (
      this.conversion?.constructor === ConversionWithoutDenom ? this.conversion : new ConversionWithoutDenom(this.conversion)
    ).convert(convertFunction);
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) =>
      (u?.constructor === DenomUnitWithDetails ? u : new DenomUnitWithDetails(u)).convert(convertFunction)
    );
    out.metadata = (
      this.metadata?.constructor === PathMetadataWithDetails ? this.metadata : new PathMetadataWithDetails(this.metadata)
    ).convert(convertFunction);
    out.poolInfos = this.poolInfos ? this.poolInfos.map((x) => (x?.constructor === PoolInfo ? x : new PoolInfo(x)).convert(convertFunction)) : undefined;
    out.assetPairInfos = this.assetPairInfos
      ? this.assetPairInfos.map((x) => (x?.constructor === AssetInfoDoc ? x : new AssetInfoDoc(x)).convert(convertFunction))
      : undefined;
    return out;
  }
}

/**
 * @inheritDoc iCosmosCoinBackedPath
 * @category Core
 */
export class CosmosCoinBackedPath<T extends NumberType> extends CustomTypeClass<CosmosCoinBackedPath<T>> implements iCosmosCoinBackedPath<T> {
  address: string;
  conversion: Conversion<T>;

  constructor(data: iCosmosCoinBackedPath<T>) {
    super();
    this.address = data.address;
    this.conversion = new Conversion(data.conversion);
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): CosmosCoinBackedPath<T> {
    if (this.constructor !== CosmosCoinBackedPath) return super.clone();
    const out = Object.create(CosmosCoinBackedPath.prototype) as CosmosCoinBackedPath<T>;
    out.address = this.address;
    out.conversion = this.conversion?.constructor === Conversion ? this.conversion.clone() : new Conversion(deepCopyPrimitives(this.conversion));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CosmosCoinBackedPath<U> {
    if (this.constructor !== CosmosCoinBackedPath || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CosmosCoinBackedPath<U>;
    }
    const out = Object.create(CosmosCoinBackedPath.prototype) as CosmosCoinBackedPath<U>;
    out.address = this.address;
    out.conversion = (this.conversion?.constructor === Conversion ? this.conversion : new Conversion(this.conversion)).convert(convertFunction);
    return out;
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.CosmosCoinBackedPath,
    convertFunction: (item: NumberType) => U
  ): CosmosCoinBackedPath<U> {
    return new CosmosCoinBackedPath<NumberType>({
      address: protoMsg.address,
      conversion: protoMsg.conversion
        ? Conversion.fromProto(protoMsg.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0'), denom: '' }, sideB: [] }
    }).convert(convertFunction);
  }
}

/**
 * @inheritDoc iPoolInfoVolume
 * @category Indexer
 */
export class PoolInfoVolume<T extends NumberType> extends CustomTypeClass<PoolInfoVolume<T>> implements iPoolInfoVolume<T> {
  daily: CosmosCoin<T>[];
  weekly: CosmosCoin<T>[];
  monthly: CosmosCoin<T>[];
  allTime: CosmosCoin<T>[];

  constructor(data: iPoolInfoVolume<T>) {
    super();
    this.daily = data.daily.map((coin) => new CosmosCoin(coin));
    this.weekly = data.weekly.map((coin) => new CosmosCoin(coin));
    this.monthly = data.monthly.map((coin) => new CosmosCoin(coin));
    this.allTime = data.allTime.map((coin) => new CosmosCoin(coin));
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PoolInfoVolume<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PoolInfoVolume<U>;
  }
}

/**
 * @inheritDoc iPoolInfo
 * @category Indexer
 */
export class PoolInfo<T extends NumberType> extends CustomTypeClass<PoolInfo<T>> implements iPoolInfo<T> {
  poolId: string;
  address: string;
  allAssetDenoms: string[];
  poolParams?: {
    swapFee: string;
    exitFee: string;
  };
  volume: PoolInfoVolume<T>;
  lastVolumeUpdate: number;
  liquidity: CosmosCoin<T>[];
  lastLiquidityUpdate: number;

  constructor(data: iPoolInfo<T>) {
    super();
    this.poolId = data.poolId;
    this.address = data.address;
    this.allAssetDenoms = data.allAssetDenoms;
    this.poolParams = data.poolParams;
    this.volume = new PoolInfoVolume(data.volume);
    this.lastVolumeUpdate = data.lastVolumeUpdate;
    this.liquidity = data.liquidity.map((coin) => new CosmosCoin(coin));
    this.lastLiquidityUpdate = data.lastLiquidityUpdate;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PoolInfo<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as PoolInfo<U>;
  }
}

/**
 * @inheritDoc iAssetInfoDoc
 * @category Indexer
 */
export class AssetInfoDoc<T extends NumberType> extends CustomTypeClass<AssetInfoDoc<T>> implements iAssetInfoDoc<T> {
  _docId: string;
  _id?: string;
  asset: string;
  symbol: string;
  price: number;
  lastUpdated: T;
  totalLiquidity: iCosmosCoin<T>[];
  volume7d: number;
  percentageChange24h: number;
  percentageChange7d: number;
  volume24h: number;
  recentPriceTrend?: {
    pricePoints: Array<{
      price: number;
      timestamp: T;
    }>;
  };
  verified?: boolean;
  calculationType?: string;

  constructor(data: iAssetInfoDoc<T>) {
    super();
    this._docId = data._docId;
    this._id = data._id;
    this.asset = data.asset;
    this.symbol = data.symbol;
    this.price = data.price;
    this.lastUpdated = data.lastUpdated;
    this.totalLiquidity = data.totalLiquidity.map((coin) => new CosmosCoin(coin));
    this.volume7d = data.volume7d;
    this.volume24h = data.volume24h;
    this.percentageChange24h = data.percentageChange24h;
    this.percentageChange7d = data.percentageChange7d;
    this.recentPriceTrend = data.recentPriceTrend;
    this.verified = data.verified;
    this.calculationType = data.calculationType;
  }

  getNumberFieldNames(): string[] {
    return ['lastUpdated'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AssetInfoDoc<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AssetInfoDoc<U>;
  }
}

/**
 * @inheritDoc iCosmosCoinWrapperPathWithDetails
 * @category Indexer
 */
export class CosmosCoinWrapperPathWithDetails<T extends NumberType> extends CosmosCoinWrapperPath<T> implements iCosmosCoinWrapperPathWithDetails<T> {
  override metadata: PathMetadataWithDetails<T>;
  override denomUnits: DenomUnitWithDetails<T>[];
  poolInfos?: PoolInfo<T>[] | undefined;
  assetPairInfos?: AssetInfoDoc<T>[] | undefined;

  constructor(data: iCosmosCoinWrapperPathWithDetails<T>) {
    super(data);
    this.metadata = new PathMetadataWithDetails(data.metadata);
    this.denomUnits = data.denomUnits.map((unit) => new DenomUnitWithDetails(unit));
    this.poolInfos = data.poolInfos?.map((poolInfo) => {
      return new PoolInfo(poolInfo);
    });
    this.assetPairInfos = data.assetPairInfos?.map((assetPairInfo) => {
      return new AssetInfoDoc(assetPairInfo);
    });
  }

  clone(): CosmosCoinWrapperPathWithDetails<T> {
    if (this.constructor !== CosmosCoinWrapperPathWithDetails) return super.clone() as CosmosCoinWrapperPathWithDetails<T>;
    const out = Object.create(CosmosCoinWrapperPathWithDetails.prototype) as CosmosCoinWrapperPathWithDetails<T>;
    out.address = this.address;
    out.denom = this.denom;
    out.conversion =
      this.conversion?.constructor === ConversionWithoutDenom
        ? this.conversion.clone()
        : new ConversionWithoutDenom(deepCopyPrimitives(this.conversion));
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) =>
      u?.constructor === DenomUnitWithDetails ? u.clone() : new DenomUnitWithDetails(deepCopyPrimitives(u))
    );
    out.allowOverrideWithAnyValidToken = this.allowOverrideWithAnyValidToken;
    out.metadata =
      this.metadata?.constructor === PathMetadataWithDetails
        ? this.metadata.clone()
        : new PathMetadataWithDetails(deepCopyPrimitives(this.metadata));
    out.poolInfos = this.poolInfos ? this.poolInfos.map((x) => (x?.constructor === PoolInfo ? x.clone() : new PoolInfo(deepCopyPrimitives(x)))) : undefined;
    out.assetPairInfos = this.assetPairInfos
      ? this.assetPairInfos.map((x) => (x?.constructor === AssetInfoDoc ? x.clone() : new AssetInfoDoc(deepCopyPrimitives(x))))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CosmosCoinWrapperPathWithDetails<U> {
    if (this.constructor !== CosmosCoinWrapperPathWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CosmosCoinWrapperPathWithDetails<U>;
    }
    const out = Object.create(CosmosCoinWrapperPathWithDetails.prototype) as CosmosCoinWrapperPathWithDetails<U>;
    out.address = this.address;
    out.denom = this.denom;
    out.conversion = (
      this.conversion?.constructor === ConversionWithoutDenom ? this.conversion : new ConversionWithoutDenom(this.conversion)
    ).convert(convertFunction);
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) =>
      (u?.constructor === DenomUnitWithDetails ? u : new DenomUnitWithDetails(u)).convert(convertFunction)
    );
    out.allowOverrideWithAnyValidToken = this.allowOverrideWithAnyValidToken;
    out.metadata = (
      this.metadata?.constructor === PathMetadataWithDetails ? this.metadata : new PathMetadataWithDetails(this.metadata)
    ).convert(convertFunction);
    out.poolInfos = this.poolInfos ? this.poolInfos.map((x) => (x?.constructor === PoolInfo ? x : new PoolInfo(x)).convert(convertFunction)) : undefined;
    out.assetPairInfos = this.assetPairInfos
      ? this.assetPairInfos.map((x) => (x?.constructor === AssetInfoDoc ? x : new AssetInfoDoc(x)).convert(convertFunction))
      : undefined;
    return out;
  }

  static fromProto<U extends NumberType>(
    protoMsg: prototokenization.CosmosCoinWrapperPath,
    convertFunction: (item: NumberType) => U
  ): CosmosCoinWrapperPathWithDetails<U> {
    const denomUnits = protoMsg.denomUnits.map((unit) => DenomUnitWithDetails.fromProto(unit, convertFunction));
    return new CosmosCoinWrapperPathWithDetails<NumberType>({
      address: protoMsg.address,
      denom: protoMsg.denom,
      conversion: protoMsg.conversion
        ? ConversionWithoutDenom.fromProto(protoMsg.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0') }, sideB: [] },
      symbol: protoMsg.symbol,
      denomUnits: denomUnits,
      allowOverrideWithAnyValidToken: protoMsg.allowOverrideWithAnyValidToken,
      metadata: protoMsg.metadata ? PathMetadata.fromProto(protoMsg.metadata) : { uri: '', customData: '' }
    }).convert(convertFunction);
  }
}

/**
 * @inheritDoc iUpdateHistory
 * @category Indexer
 */
export class UpdateHistory<T extends NumberType> extends BaseNumberTypeClass<UpdateHistory<T>> implements iUpdateHistory<T> {
  txHash: string;
  block: T;
  blockTimestamp: UNIXMilliTimestamp<T>;
  timestamp: UNIXMilliTimestamp<T>;

  constructor(data: iUpdateHistory<T>) {
    super();
    this.txHash = data.txHash;
    this.block = data.block;
    this.blockTimestamp = data.blockTimestamp;
    this.timestamp = data.timestamp;
  }

  getNumberFieldNames(): string[] {
    return ['block', 'blockTimestamp', 'timestamp'];
  }

  clone(): UpdateHistory<T> {
    if (this.constructor !== UpdateHistory) return super.clone();
    const out = Object.create(UpdateHistory.prototype) as UpdateHistory<T>;
    out.txHash = this.txHash;
    out.block = this.block;
    out.blockTimestamp = this.blockTimestamp;
    out.timestamp = this.timestamp;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): UpdateHistory<U> {
    if (this.constructor !== UpdateHistory || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as UpdateHistory<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    const out = Object.create(UpdateHistory.prototype) as UpdateHistory<U>;
    out.txHash = this.txHash;
    out.block = convNum(this.block);
    out.blockTimestamp = convNum(this.blockTimestamp) as UNIXMilliTimestamp<U>;
    out.timestamp = convNum(this.timestamp) as UNIXMilliTimestamp<U>;
    return out;
  }
}

/**
 * ETHSignatureChallenge is used to represent an Ethereum signature challenge for an approval.
 *
 * @category Approvals / Transferability
 */
export class ETHSignatureChallenge extends CustomTypeClass<ETHSignatureChallenge> implements iETHSignatureChallenge {
  signer: string;
  challengeTrackerId: string;
  uri: string;
  customData: string;
  algorithm?: SignatureAlgorithm;
  bindTransferPayload?: boolean;

  constructor(ethSignatureChallenge: iETHSignatureChallenge) {
    super();
    this.signer = ethSignatureChallenge.signer;
    this.challengeTrackerId = ethSignatureChallenge.challengeTrackerId;
    this.uri = ethSignatureChallenge.uri;
    this.customData = ethSignatureChallenge.customData;
    if (ethSignatureChallenge.algorithm !== undefined) {
      this.algorithm = ethSignatureChallenge.algorithm;
    }
    if (ethSignatureChallenge.bindTransferPayload !== undefined) {
      this.bindTransferPayload = ethSignatureChallenge.bindTransferPayload;
    }
  }

  static required(): ETHSignatureChallenge {
    return new ETHSignatureChallenge({
      signer: '',
      challengeTrackerId: '',
      uri: '',
      customData: ''
    });
  }

  toProto(): prototokenization.ETHSignatureChallenge {
    return new prototokenization.ETHSignatureChallenge({
      signer: this.signer,
      challengeTrackerId: this.challengeTrackerId,
      uri: this.uri,
      customData: this.customData,
      ...(this.algorithm !== undefined ? { algorithm: toProtoSignatureAlgorithm(this.algorithm) } : {}),
      ...(this.bindTransferPayload !== undefined ? { bindTransferPayload: this.bindTransferPayload } : {})
    });
  }

  clone(): ETHSignatureChallenge {
    if (this.constructor !== ETHSignatureChallenge) return super.clone();
    return new ETHSignatureChallenge({ ...this });
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ETHSignatureChallenge {
    // ETHSignatureChallenge doesn't have number fields, so conversion is a no-op
    return new ETHSignatureChallenge({ ...this });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): ETHSignatureChallenge {
    return ETHSignatureChallenge.fromProto(prototokenization.ETHSignatureChallenge.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): ETHSignatureChallenge {
    return ETHSignatureChallenge.fromProto(prototokenization.ETHSignatureChallenge.fromJsonString(jsonString, options));
  }

  static fromProto(item: prototokenization.ETHSignatureChallenge): ETHSignatureChallenge {
    const algorithm = fromProtoSignatureAlgorithm(item.algorithm);
    return new ETHSignatureChallenge({
      signer: item.signer,
      challengeTrackerId: item.challengeTrackerId,
      uri: item.uri,
      customData: item.customData,
      ...(algorithm !== undefined ? { algorithm } : {}),
      ...(item.bindTransferPayload ? { bindTransferPayload: item.bindTransferPayload } : {})
    });
  }
}

/**
 * ETHSignatureProof is used to represent an Ethereum signature proof.
 * The ETH signature proof is used to prove that a specific nonce was signed by an Ethereum address.
 *
 * @category Approvals / Transferability
 */
export class ETHSignatureProof extends CustomTypeClass<ETHSignatureProof> implements iETHSignatureProof {
  nonce: string;
  signature: string;

  constructor(ethSignatureProof: iETHSignatureProof) {
    super();
    this.nonce = ethSignatureProof.nonce;
    this.signature = ethSignatureProof.signature;
  }

  static required(): ETHSignatureProof {
    return new ETHSignatureProof({
      nonce: '',
      signature: ''
    });
  }

  toProto(): prototokenization.ETHSignatureProof {
    return new prototokenization.ETHSignatureProof(this.clone().toJson());
  }

  clone(): ETHSignatureProof {
    if (this.constructor !== ETHSignatureProof) return super.clone();
    return new ETHSignatureProof({ ...this });
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ETHSignatureProof {
    // ETHSignatureProof doesn't have number fields, so conversion is a no-op
    return new ETHSignatureProof({ ...this });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): ETHSignatureProof {
    return ETHSignatureProof.fromProto(prototokenization.ETHSignatureProof.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): ETHSignatureProof {
    return ETHSignatureProof.fromProto(prototokenization.ETHSignatureProof.fromJsonString(jsonString, options));
  }

  static fromProto(item: prototokenization.ETHSignatureProof): ETHSignatureProof {
    return new ETHSignatureProof({
      nonce: item.nonce,
      signature: item.signature
    });
  }
}

/**
 * Voter defines a voter with their address and weight.
 *
 * @category Approvals / Transferability
 */
export class Voter<T extends NumberType> extends BaseNumberTypeClass<Voter<T>> implements iVoter<T> {
  address: string;
  weight: T;

  constructor(voter: iVoter<T>) {
    super();
    this.address = voter.address;
    this.weight = voter.weight;
  }

  getNumberFieldNames(): string[] {
    return ['weight'];
  }

  clone(): Voter<T> {
    if (this.constructor !== Voter) return super.clone();
    const out = Object.create(Voter.prototype) as Voter<T>;
    out.address = this.address;
    out.weight = this.weight;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): Voter<U> {
    if (this.constructor !== Voter || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as Voter<U>;
    }
    const out = Object.create(Voter.prototype) as Voter<U>;
    out.address = this.address;
    const w = this.weight;
    const wt = typeof w;
    out.weight = wt === 'bigint' || wt === 'number' || wt === 'string' ? convertFunction(w) : (undefined as unknown as U);
    return out;
  }

  static fromProto<U extends NumberType>(item: prototokenization.Voter, convertFunction: (item: NumberType) => U): Voter<U> {
    return new Voter<U>({
      address: item.address,
      weight: convertFunction(item.weight)
    });
  }
}

/**
 * VotingChallenge defines a rule for approval in the form of a voting/multi-sig challenge.
 * Requires a weighted quorum threshold to be met through votes from specified voters.
 * All challenges must be met with valid solutions for the transfer to be approved.
 *
 * IMPORTANT: Votes are stored separately and can be updated. The threshold is calculated as a percentage
 * of total possible weight (all voters), not just voted weight. If you update the proposal ID, then the
 * vote tracker will reset and start a new tally. We recommend using a unique proposal ID for each challenge
 * to prevent overlap and unexpected behavior.
 *
 * @category Approvals / Transferability
 */
export class VotingChallenge<T extends NumberType> extends BaseNumberTypeClass<VotingChallenge<T>> implements iVotingChallenge<T> {
  proposalId: string;
  quorumThreshold: T;
  voters: Voter<T>[];
  uri?: string;
  customData?: string;
  resetAfterExecution?: boolean;
  delayAfterQuorum?: T;
  bindTransferPayload?: boolean;

  constructor(votingChallenge: iVotingChallenge<T>) {
    super();
    this.proposalId = votingChallenge.proposalId;
    this.quorumThreshold = votingChallenge.quorumThreshold;
    this.voters = votingChallenge.voters.map((voter) => new Voter(voter));
    this.uri = votingChallenge.uri;
    this.customData = votingChallenge.customData;
    this.resetAfterExecution = votingChallenge.resetAfterExecution;
    this.delayAfterQuorum = votingChallenge.delayAfterQuorum;
    if (votingChallenge.bindTransferPayload !== undefined) {
      this.bindTransferPayload = votingChallenge.bindTransferPayload;
    }
  }

  getNumberFieldNames(): string[] {
    return ['quorumThreshold', 'delayAfterQuorum'];
  }

  clone(): VotingChallenge<T> {
    if (this.constructor !== VotingChallenge) return super.clone();
    const out = Object.create(VotingChallenge.prototype) as VotingChallenge<T>;
    out.proposalId = this.proposalId;
    out.quorumThreshold = this.quorumThreshold;
    out.voters = this.voters.map((v) => (v?.constructor === Voter ? v.clone() : new Voter(deepCopyPrimitives(v))));
    out.uri = this.uri;
    out.customData = this.customData;
    out.resetAfterExecution = this.resetAfterExecution;
    out.delayAfterQuorum = this.delayAfterQuorum;
    if (this.bindTransferPayload !== undefined) {
      out.bindTransferPayload = this.bindTransferPayload;
    }
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): VotingChallenge<U> {
    if (this.constructor !== VotingChallenge || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as VotingChallenge<U>;
    }
    const convNum = (v: any): U =>
      typeof v === 'bigint' || typeof v === 'number' || typeof v === 'string' ? convertFunction(v) : (undefined as unknown as U);
    const out = Object.create(VotingChallenge.prototype) as VotingChallenge<U>;
    out.proposalId = this.proposalId;
    out.quorumThreshold = convNum(this.quorumThreshold);
    out.voters = this.voters.map((v) => (v?.constructor === Voter ? v : new Voter(v)).convert(convertFunction));
    out.uri = this.uri;
    out.customData = this.customData;
    out.resetAfterExecution = this.resetAfterExecution;
    out.delayAfterQuorum = this.delayAfterQuorum !== undefined ? convNum(this.delayAfterQuorum) : undefined;
    if (this.bindTransferPayload !== undefined) {
      out.bindTransferPayload = this.bindTransferPayload;
    }
    return out;
  }

  toProto(): prototokenization.VotingChallenge {
    return new prototokenization.VotingChallenge({
      proposalId: this.proposalId,
      quorumThreshold: this.quorumThreshold.toString(),
      voters: this.voters.map((voter) => new prototokenization.Voter({ address: voter.address, weight: voter.weight.toString() })),
      uri: this.uri ?? '',
      customData: this.customData ?? '',
      resetAfterExecution: this.resetAfterExecution ?? false,
      delayAfterQuorum: this.delayAfterQuorum !== undefined ? this.delayAfterQuorum.toString() : '',
      ...(this.bindTransferPayload !== undefined ? { bindTransferPayload: this.bindTransferPayload } : {})
    });
  }

  static fromProto<U extends NumberType>(item: prototokenization.VotingChallenge, convertFunction: (item: NumberType) => U): VotingChallenge<U> {
    return new VotingChallenge<U>({
      proposalId: item.proposalId,
      quorumThreshold: convertFunction(item.quorumThreshold),
      voters: item.voters.map((voter) => Voter.fromProto(voter, convertFunction)),
      uri: item.uri || undefined,
      customData: item.customData || undefined,
      resetAfterExecution: item.resetAfterExecution,
      delayAfterQuorum: item.delayAfterQuorum ? convertFunction(BigInt(item.delayAfterQuorum)) : undefined,
      ...(item.bindTransferPayload ? { bindTransferPayload: item.bindTransferPayload } : {})
    });
  }
}

/**
 * VoteProof represents a vote cast for a voting challenge.
 *
 * @category Approvals / Transferability
 */
export class VoteProof<T extends NumberType> extends BaseNumberTypeClass<VoteProof<T>> implements iVoteProof<T> {
  proposalId: string;
  voter: string;
  yesWeight: T;
  votedAt?: T;
  transferDigest?: string;

  constructor(voteProof: iVoteProof<T>) {
    super();
    this.proposalId = voteProof.proposalId;
    this.voter = voteProof.voter;
    this.yesWeight = voteProof.yesWeight;
    this.votedAt = voteProof.votedAt;
    if (voteProof.transferDigest !== undefined) {
      this.transferDigest = voteProof.transferDigest;
    }
  }

  getNumberFieldNames(): string[] {
    return ['yesWeight', 'votedAt'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): VoteProof<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as VoteProof<U>;
  }

  toProto(): prototokenization.VoteProof {
    return new prototokenization.VoteProof({
      proposalId: this.proposalId,
      voter: this.voter,
      yesWeight: this.yesWeight.toString(),
      votedAt: this.votedAt !== undefined ? this.votedAt.toString() : '',
      ...(this.transferDigest !== undefined ? { transferDigest: this.transferDigest } : {})
    });
  }

  static fromProto<U extends NumberType>(item: prototokenization.VoteProof, convertFunction: (item: NumberType) => U): VoteProof<U> {
    return new VoteProof<U>({
      proposalId: item.proposalId,
      voter: item.voter,
      yesWeight: convertFunction(item.yesWeight),
      votedAt: item.votedAt ? convertFunction(BigInt(item.votedAt)) : undefined,
      ...(item.transferDigest ? { transferDigest: item.transferDigest } : {})
    });
  }
}

/**
 * EVMQueryChallenge defines a rule for approval via read-only EVM contract query.
 *
 * The challenge executes a staticcall to the specified contract with the given calldata.
 * The result is compared against the expected result (if provided) or checked for non-zero return.
 *
 * @category Approvals / Transferability
 */
export class EVMQueryChallenge<T extends NumberType> extends BaseNumberTypeClass<EVMQueryChallenge<T>> implements iEVMQueryChallenge<T> {
  contractAddress: string;
  calldata: string;
  expectedResult?: string;
  comparisonOperator?: string;
  gasLimit: T;
  uri?: string;
  customData?: string;

  constructor(evmQueryChallenge: iEVMQueryChallenge<T>) {
    super();
    this.contractAddress = evmQueryChallenge.contractAddress;
    this.calldata = evmQueryChallenge.calldata;
    this.expectedResult = evmQueryChallenge.expectedResult;
    this.comparisonOperator = evmQueryChallenge.comparisonOperator;
    this.gasLimit = evmQueryChallenge.gasLimit;
    this.uri = evmQueryChallenge.uri;
    this.customData = evmQueryChallenge.customData;
  }

  getNumberFieldNames(): string[] {
    return ['gasLimit'];
  }

  clone(): EVMQueryChallenge<T> {
    if (this.constructor !== EVMQueryChallenge) return super.clone();
    const out = Object.create(EVMQueryChallenge.prototype) as EVMQueryChallenge<T>;
    out.contractAddress = this.contractAddress;
    out.calldata = this.calldata;
    out.expectedResult = this.expectedResult;
    out.comparisonOperator = this.comparisonOperator;
    out.gasLimit = this.gasLimit;
    out.uri = this.uri;
    out.customData = this.customData;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): EVMQueryChallenge<U> {
    if (this.constructor !== EVMQueryChallenge || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as EVMQueryChallenge<U>;
    }
    const out = Object.create(EVMQueryChallenge.prototype) as EVMQueryChallenge<U>;
    out.contractAddress = this.contractAddress;
    out.calldata = this.calldata;
    out.expectedResult = this.expectedResult;
    out.comparisonOperator = this.comparisonOperator;
    const gl = this.gasLimit;
    const glt = typeof gl;
    out.gasLimit = glt === 'bigint' || glt === 'number' || glt === 'string' ? convertFunction(gl) : (undefined as unknown as U);
    out.uri = this.uri;
    out.customData = this.customData;
    return out;
  }

  static fromProto<U extends NumberType>(item: prototokenization.EVMQueryChallenge, convertFunction: (item: NumberType) => U): EVMQueryChallenge<U> {
    return new EVMQueryChallenge<U>({
      contractAddress: item.contractAddress,
      calldata: item.calldata,
      expectedResult: item.expectedResult || undefined,
      comparisonOperator: item.comparisonOperator || undefined,
      gasLimit: convertFunction(item.gasLimit),
      uri: item.uri || undefined,
      customData: item.customData || undefined
    });
  }

  toProto(): prototokenization.EVMQueryChallenge {
    return new prototokenization.EVMQueryChallenge({
      contractAddress: this.contractAddress,
      calldata: this.calldata,
      expectedResult: this.expectedResult || '',
      comparisonOperator: this.comparisonOperator || '',
      gasLimit: String(this.gasLimit ?? ''),
      uri: this.uri || '',
      customData: this.customData || ''
    });
  }
}

/**
 * EVM query challenge with optional resolved metadata (WithDetails pattern).
 * Used in approval criteria and collection invariants when returned from the API.
 *
 * @category Approvals / Transferability
 */
export class EVMQueryChallengeWithDetails<T extends NumberType>
  extends EVMQueryChallenge<T>
  implements iEVMQueryChallengeWithDetails<T>
{
  metadata?: iEVMQueryChallengeMetadata;

  constructor(evmQueryChallenge: iEVMQueryChallengeWithDetails<T>) {
    super(evmQueryChallenge);
    this.metadata = evmQueryChallenge.metadata;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): EVMQueryChallengeWithDetails<U> {
    if (this.constructor !== EVMQueryChallengeWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as EVMQueryChallengeWithDetails<U>;
    }
    const out = Object.create(EVMQueryChallengeWithDetails.prototype) as EVMQueryChallengeWithDetails<U>;
    out.contractAddress = this.contractAddress;
    out.calldata = this.calldata;
    out.expectedResult = this.expectedResult;
    out.comparisonOperator = this.comparisonOperator;
    const gl = this.gasLimit;
    const glt = typeof gl;
    out.gasLimit = glt === 'bigint' || glt === 'number' || glt === 'string' ? convertFunction(gl) : (undefined as unknown as U);
    out.uri = this.uri;
    out.customData = this.customData;
    out.metadata = this.metadata !== undefined ? clonePlainForConvert(this.metadata) : undefined;
    return out;
  }

  clone(): EVMQueryChallengeWithDetails<T> {
    if (this.constructor !== EVMQueryChallengeWithDetails) return super.clone() as EVMQueryChallengeWithDetails<T>;
    const out = Object.create(EVMQueryChallengeWithDetails.prototype) as EVMQueryChallengeWithDetails<T>;
    out.contractAddress = this.contractAddress;
    out.calldata = this.calldata;
    out.expectedResult = this.expectedResult;
    out.comparisonOperator = this.comparisonOperator;
    out.gasLimit = this.gasLimit;
    out.uri = this.uri;
    out.customData = this.customData;
    out.metadata = this.metadata !== undefined ? deepCopyPrimitives(this.metadata) : undefined;
    return out;
  }
}

/**
 * DynamicStore is a flexible storage object that can store arbitrary data.
 * It is identified by a unique ID assigned by the blockchain, which is a uint64 that increments.
 * Dynamic stores are created by users and can only be updated or deleted by their creator.
 * They provide a way to store custom data on-chain with proper access control.
 *
 * @category Collections
 */
export class DynamicStore<T extends NumberType> extends BaseNumberTypeClass<DynamicStore<T>> implements iDynamicStore<T> {
  storeId: T;
  createdBy: string;
  defaultValue: boolean;
  globalEnabled: boolean;
  uri: string;
  customData: string;

  constructor(dynamicStore: iDynamicStore<T>) {
    super();
    this.storeId = dynamicStore.storeId;
    this.createdBy = dynamicStore.createdBy;
    this.defaultValue = dynamicStore.defaultValue;
    this.globalEnabled = dynamicStore.globalEnabled;
    this.uri = dynamicStore.uri;
    this.customData = dynamicStore.customData;
  }

  getNumberFieldNames(): string[] {
    return ['storeId'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DynamicStore<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicStore<U>;
  }

  static fromProto<U extends NumberType>(item: prototokenizationDynamicStores.DynamicStore, convertFunction: (item: NumberType) => U): DynamicStore<U> {
    return new DynamicStore<U>({
      storeId: convertFunction(item.storeId),
      createdBy: item.createdBy,
      defaultValue: item.defaultValue,
      globalEnabled: item.globalEnabled,
      uri: item.uri,
      customData: item.customData
    });
  }

  toProto(): prototokenizationDynamicStores.DynamicStore {
    return new prototokenizationDynamicStores.DynamicStore(this.convert(Stringify));
  }
}

/**
 * DynamicStoreValue stores a boolean value for a specific address in a dynamic store.
 * This allows the creator to set true/false values per address that can be checked during approval.
 *
 * @category Collections
 */
export class DynamicStoreValue<T extends NumberType> extends BaseNumberTypeClass<DynamicStoreValue<T>> implements iDynamicStoreValue<T> {
  storeId: T;
  address: string;
  value: boolean;

  constructor(dynamicStoreValue: iDynamicStoreValue<T>) {
    super();
    this.storeId = dynamicStoreValue.storeId;
    this.address = dynamicStoreValue.address;
    this.value = dynamicStoreValue.value;
  }

  getNumberFieldNames(): string[] {
    return ['storeId'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DynamicStoreValue<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DynamicStoreValue<U>;
  }

  static fromProto<U extends NumberType>(
    item: prototokenizationDynamicStores.DynamicStoreValue,
    convertFunction: (item: NumberType) => U
  ): DynamicStoreValue<U> {
    return new DynamicStoreValue<U>({
      storeId: convertFunction(item.storeId),
      address: item.address,
      value: item.value
    });
  }

  toProto(): prototokenizationDynamicStores.DynamicStoreValue {
    return new prototokenizationDynamicStores.DynamicStoreValue(this.convert(Stringify));
  }
}

/**
 * CollectionInvariants defines the invariants that apply to a collection.
 * These are set upon genesis and cannot be modified.
 *
 * @category Interfaces
 */
export class CollectionInvariants<T extends NumberType> extends BaseNumberTypeClass<CollectionInvariants<T>> implements iCollectionInvariants<T> {
  /**
   * If true, all ownership times must be full ranges [{ start: 1, end: GoMaxUInt64 }].
   * This prevents time-based restrictions on token ownership.
   */
  noCustomOwnershipTimes: boolean;

  /**
   * Maximum supply per token ID. If set, no balance can exceed this amount.
   * This prevents any single token ID from having more than the specified supply.
   */
  maxSupplyPerId: T;

  /**
   * The IBC backed (sdk.coin) path for the collection. Only one path is allowed.
   */
  cosmosCoinBackedPath?: CosmosCoinBackedPath<T>;

  /**
   * If true, disallows any collection approvals that have overridesFromOutgoingApprovals or overridesToIncomingApprovals set to true.
   * This prevents forceful post-mint transfers that bypass user-level approvals.
   */
  noForcefulPostMintTransfers: boolean;

  /**
   * If true, disallows pool creation with this collection's assets.
   * When true, any attempt to create a pool with assets from this collection will fail.
   */
  disablePoolCreation: boolean;

  /**
   * EVM query invariants that must pass after all transfers complete.
   * These are checked once per message after all balance updates, with access to ALL recipient addresses.
   */
  evmQueryChallenges?: EVMQueryChallenge<T>[];

  constructor(data: iCollectionInvariants<T>) {
    super();
    this.noCustomOwnershipTimes = data.noCustomOwnershipTimes;
    this.maxSupplyPerId = data.maxSupplyPerId;
    this.cosmosCoinBackedPath = data.cosmosCoinBackedPath ? new CosmosCoinBackedPath(data.cosmosCoinBackedPath) : undefined;
    this.noForcefulPostMintTransfers = data.noForcefulPostMintTransfers;
    this.disablePoolCreation = data.disablePoolCreation;
    this.evmQueryChallenges = data.evmQueryChallenges?.map((c) => new EVMQueryChallenge(c));
  }

  getNumberFieldNames(): string[] {
    return ['maxSupplyPerId']; // Include number fields
  }

  clone(): CollectionInvariants<T> {
    if (this.constructor !== CollectionInvariants) return super.clone();
    const out = Object.create(CollectionInvariants.prototype) as CollectionInvariants<T>;
    out.noCustomOwnershipTimes = this.noCustomOwnershipTimes;
    out.maxSupplyPerId = this.maxSupplyPerId;
    out.cosmosCoinBackedPath = this.cosmosCoinBackedPath
      ? this.cosmosCoinBackedPath.constructor === CosmosCoinBackedPath
        ? this.cosmosCoinBackedPath.clone()
        : new CosmosCoinBackedPath(deepCopyPrimitives(this.cosmosCoinBackedPath))
      : undefined;
    out.noForcefulPostMintTransfers = this.noForcefulPostMintTransfers;
    out.disablePoolCreation = this.disablePoolCreation;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) => (c?.constructor === EVMQueryChallenge ? c.clone() : new EVMQueryChallenge(deepCopyPrimitives(c))))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionInvariants<U> {
    if (this.constructor !== CollectionInvariants || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionInvariants<U>;
    }
    const out = Object.create(CollectionInvariants.prototype) as CollectionInvariants<U>;
    out.noCustomOwnershipTimes = this.noCustomOwnershipTimes;
    const ms = this.maxSupplyPerId;
    const mst = typeof ms;
    out.maxSupplyPerId = mst === 'bigint' || mst === 'number' || mst === 'string' ? convertFunction(ms) : (undefined as unknown as U);
    out.cosmosCoinBackedPath = this.cosmosCoinBackedPath
      ? (this.cosmosCoinBackedPath.constructor === CosmosCoinBackedPath
          ? this.cosmosCoinBackedPath
          : new CosmosCoinBackedPath(this.cosmosCoinBackedPath)
        ).convert(convertFunction)
      : undefined;
    out.noForcefulPostMintTransfers = this.noForcefulPostMintTransfers;
    out.disablePoolCreation = this.disablePoolCreation;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) => (c?.constructor === EVMQueryChallenge ? c : new EVMQueryChallenge(c)).convert(convertFunction))
      : undefined;
    return out;
  }

  toProto(): prototokenization.CollectionInvariants {
    return new prototokenization.CollectionInvariants({
      noCustomOwnershipTimes: this.noCustomOwnershipTimes,
      maxSupplyPerId: this.maxSupplyPerId.toString(),
      cosmosCoinBackedPath: this.cosmosCoinBackedPath
        ? new prototokenization.CosmosCoinBackedPath({
            address: this.cosmosCoinBackedPath.address,
            conversion: this.cosmosCoinBackedPath.conversion ? this.cosmosCoinBackedPath.conversion.toProto() : undefined
          })
        : undefined,
      noForcefulPostMintTransfers: this.noForcefulPostMintTransfers,
      disablePoolCreation: this.disablePoolCreation,
      evmQueryChallenges: this.evmQueryChallenges?.map((c) => c.toProto())
    });
  }

  static fromJson<T extends NumberType>(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): CollectionInvariants<T> {
    return CollectionInvariants.fromProto(prototokenization.CollectionInvariants.fromJson(jsonValue, options), (val: NumberType) => val as T);
  }

  static fromJsonString<T extends NumberType>(jsonString: string, options?: Partial<JsonReadOptions>): CollectionInvariants<T> {
    return CollectionInvariants.fromProto(prototokenization.CollectionInvariants.fromJsonString(jsonString, options), (val: NumberType) => val as T);
  }

  static fromProto<T extends NumberType>(item: prototokenization.CollectionInvariants, convertFunction: (val: NumberType) => T): CollectionInvariants<T> {
    return new CollectionInvariants({
      noCustomOwnershipTimes: item.noCustomOwnershipTimes,
      maxSupplyPerId: convertFunction(item.maxSupplyPerId),
      cosmosCoinBackedPath: item.cosmosCoinBackedPath ? CosmosCoinBackedPath.fromProto(item.cosmosCoinBackedPath, convertFunction) : undefined,
      noForcefulPostMintTransfers: item.noForcefulPostMintTransfers,
      disablePoolCreation: item.disablePoolCreation,
      evmQueryChallenges: item.evmQueryChallenges?.map((c) => EVMQueryChallenge.fromProto(c, convertFunction))
    });
  }
}

/**
 * Collection invariants with EVM query challenges as WithDetails (metadata populated).
 * Used on BitBadgesCollection API responses.
 *
 * @category Collections
 */
export class CollectionInvariantsWithDetails<T extends NumberType>
  extends CollectionInvariants<T>
  implements iCollectionInvariantsWithDetails<T>
{
  override evmQueryChallenges?: EVMQueryChallengeWithDetails<T>[];

  constructor(data: iCollectionInvariantsWithDetails<T>) {
    super(data);
    this.evmQueryChallenges = data.evmQueryChallenges?.map((c) =>
      c instanceof EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c as iEVMQueryChallengeWithDetails<T>)
    );
  }

  override clone(): CollectionInvariantsWithDetails<T> {
    if (this.constructor !== CollectionInvariantsWithDetails) return super.clone() as CollectionInvariantsWithDetails<T>;
    const out = Object.create(CollectionInvariantsWithDetails.prototype) as CollectionInvariantsWithDetails<T>;
    out.noCustomOwnershipTimes = this.noCustomOwnershipTimes;
    out.maxSupplyPerId = this.maxSupplyPerId;
    out.cosmosCoinBackedPath = this.cosmosCoinBackedPath
      ? this.cosmosCoinBackedPath.constructor === CosmosCoinBackedPath
        ? this.cosmosCoinBackedPath.clone()
        : new CosmosCoinBackedPath(deepCopyPrimitives(this.cosmosCoinBackedPath))
      : undefined;
    out.noForcefulPostMintTransfers = this.noForcefulPostMintTransfers;
    out.disablePoolCreation = this.disablePoolCreation;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          c?.constructor === EVMQueryChallengeWithDetails ? c.clone() : new EVMQueryChallengeWithDetails(deepCopyPrimitives(c))
        )
      : undefined;
    return out;
  }

  override convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionInvariantsWithDetails<U> {
    if (this.constructor !== CollectionInvariantsWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionInvariantsWithDetails<U>;
    }
    const out = Object.create(CollectionInvariantsWithDetails.prototype) as CollectionInvariantsWithDetails<U>;
    out.noCustomOwnershipTimes = this.noCustomOwnershipTimes;
    const ms = this.maxSupplyPerId;
    const mst = typeof ms;
    out.maxSupplyPerId = mst === 'bigint' || mst === 'number' || mst === 'string' ? convertFunction(ms) : (undefined as unknown as U);
    out.cosmosCoinBackedPath = this.cosmosCoinBackedPath
      ? (this.cosmosCoinBackedPath.constructor === CosmosCoinBackedPath
          ? this.cosmosCoinBackedPath
          : new CosmosCoinBackedPath(this.cosmosCoinBackedPath)
        ).convert(convertFunction)
      : undefined;
    out.noForcefulPostMintTransfers = this.noForcefulPostMintTransfers;
    out.disablePoolCreation = this.disablePoolCreation;
    out.evmQueryChallenges = this.evmQueryChallenges
      ? this.evmQueryChallenges.map((c) =>
          (c?.constructor === EVMQueryChallengeWithDetails ? c : new EVMQueryChallengeWithDetails(c)).convert(convertFunction)
        )
      : undefined;
    return out;
  }

  override toProto(): prototokenization.CollectionInvariants {
    return new prototokenization.CollectionInvariants({
      noCustomOwnershipTimes: this.noCustomOwnershipTimes,
      maxSupplyPerId: this.maxSupplyPerId.toString(),
      cosmosCoinBackedPath: this.cosmosCoinBackedPath
        ? new prototokenization.CosmosCoinBackedPath({
            address: this.cosmosCoinBackedPath.address,
            conversion: this.cosmosCoinBackedPath.conversion ? this.cosmosCoinBackedPath.conversion.toProto() : undefined
          })
        : undefined,
      noForcefulPostMintTransfers: this.noForcefulPostMintTransfers,
      disablePoolCreation: this.disablePoolCreation,
      evmQueryChallenges: this.evmQueryChallenges?.map((c) => c.toProto())
    });
  }
}

/**
 * CollectionStats tracks aggregated statistics for a collection.
 * These are computed on-chain and can be queried via GRPC or precompile.
 *
 * @category Collections
 */
export class CollectionStats<T extends NumberType> extends BaseNumberTypeClass<CollectionStats<T>> implements iCollectionStats<T> {
  /**
   * Number of unique holders (addresses with non-zero balance)
   */
  holderCount: T;

  /**
   * Circulating supply as Balance[] for proper range handling
   */
  balances: Balance<T>[];

  constructor(data: iCollectionStats<T>) {
    super();
    this.holderCount = data.holderCount;
    this.balances = data.balances.map((b) => new Balance(b));
  }

  getNumberFieldNames(): string[] {
    return ['holderCount'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionStats<U> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionStats<U>;
  }

  static fromProto<T extends NumberType>(item: prototokenization.CollectionStats, convertFunction: (val: NumberType) => T): CollectionStats<T> {
    return new CollectionStats({
      holderCount: convertFunction(item.holderCount),
      balances: item.balances.map((b) => Balance.fromProto(b, convertFunction))
    });
  }
}
