import {
  BaseNumberTypeClass,
  clonePlainForConvert,
  convertClassPropertiesAndMaintainNumberTypes,
  ConvertOptions,
  CustomTypeClass,
  deepCopyPrimitives
} from '@/common/base.js';
import {
  iConversion,
  iConversionSideA,
  iConversionSideAWithDenom,
  iConversionWithoutDenom,
  iCosmosCoinBackedPathAddObject,
  iCosmosCoinWrapperPathAddObject,
  iAliasPathAddObject,
  iDenomUnit,
  iDenomUnitWithDetails,
  iInvariantsAddObject,
  iPathMetadata,
  iPathMetadataWithDetails,
  iEVMQueryChallenge
} from '@/interfaces/types/core.js';
import * as protocollections from '@/proto/tokenization/collections_pb.js';
import * as protometadata from '@/proto/tokenization/metadata_pb.js';
import * as protochallenges from '@/proto/tokenization/challenges_pb.js';
import * as prototx from '@/proto/tokenization/tx_pb.js';
import type { NumberType } from '../common/string-numbers.js';
import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import { Balance } from './balances.js';
import { Metadata } from '@/api-indexer/metadata/metadata.js';

/**
 * @category Interfaces
 */
export class ConversionSideAWithDenom<T extends NumberType>
  extends BaseNumberTypeClass<ConversionSideAWithDenom<T>>
  implements iConversionSideAWithDenom<T>
{
  amount: T;
  denom: string;

  constructor(data: iConversionSideAWithDenom<T>) {
    super();
    this.amount = data.amount;
    this.denom = data.denom;
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  clone(): ConversionSideAWithDenom<T> {
    if (this.constructor !== ConversionSideAWithDenom) return super.clone();
    const out = Object.create(ConversionSideAWithDenom.prototype) as ConversionSideAWithDenom<T>;
    out.amount = this.amount;
    out.denom = this.denom;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ConversionSideAWithDenom<U> {
    if (this.constructor !== ConversionSideAWithDenom || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ConversionSideAWithDenom<U>;
    }
    const out = Object.create(ConversionSideAWithDenom.prototype) as ConversionSideAWithDenom<U>;
    const amt = this.amount;
    const t = typeof amt;
    out.amount = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(amt) : (undefined as unknown as U);
    out.denom = this.denom;
    return out;
  }

  static fromProto<T extends NumberType>(
    data: protocollections.ConversionSideAWithDenom,
    convertFunction: (val: NumberType) => T
  ): ConversionSideAWithDenom<T> {
    return new ConversionSideAWithDenom({
      amount: convertFunction(data.amount),
      denom: data.denom
    });
  }
}

/**
 * @category Interfaces
 */
export class ConversionSideA<T extends NumberType> extends BaseNumberTypeClass<ConversionSideA<T>> implements iConversionSideA<T> {
  amount: T;

  constructor(data: iConversionSideA<T>) {
    super();
    this.amount = data.amount;
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  clone(): ConversionSideA<T> {
    if (this.constructor !== ConversionSideA) return super.clone();
    const out = Object.create(ConversionSideA.prototype) as ConversionSideA<T>;
    out.amount = this.amount;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ConversionSideA<U> {
    if (this.constructor !== ConversionSideA || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ConversionSideA<U>;
    }
    const out = Object.create(ConversionSideA.prototype) as ConversionSideA<U>;
    const amt = this.amount;
    const t = typeof amt;
    out.amount = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(amt) : (undefined as unknown as U);
    return out;
  }

  static fromProto<T extends NumberType>(data: protocollections.ConversionSideA, convertFunction: (val: NumberType) => T): ConversionSideA<T> {
    return new ConversionSideA({
      amount: convertFunction(data.amount)
    });
  }
}

/**
 * @category Interfaces
 */
export class Conversion<T extends NumberType> extends BaseNumberTypeClass<Conversion<T>> implements iConversion<T> {
  sideA: ConversionSideAWithDenom<T>;
  sideB: Balance<T>[];

  constructor(data: iConversion<T>) {
    super();
    this.sideA = new ConversionSideAWithDenom(data.sideA);
    this.sideB = data.sideB.map((balance) => new Balance(balance));
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): Conversion<T> {
    if (this.constructor !== Conversion) return super.clone();
    const out = Object.create(Conversion.prototype) as Conversion<T>;
    out.sideA =
      this.sideA?.constructor === ConversionSideAWithDenom ? this.sideA.clone() : new ConversionSideAWithDenom(deepCopyPrimitives(this.sideA));
    out.sideB = this.sideB.map((b) => (b?.constructor === Balance ? b.clone() : new Balance(deepCopyPrimitives(b))));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): Conversion<U> {
    if (this.constructor !== Conversion || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as Conversion<U>;
    }
    const out = Object.create(Conversion.prototype) as Conversion<U>;
    out.sideA = (
      this.sideA?.constructor === ConversionSideAWithDenom ? this.sideA : new ConversionSideAWithDenom(this.sideA)
    ).convert(convertFunction);
    out.sideB = this.sideB.map((b) => (b?.constructor === Balance ? b : new Balance(b)).convert(convertFunction));
    return out;
  }

  static fromProto<T extends NumberType>(data: protocollections.Conversion, convertFunction: (val: NumberType) => T): Conversion<T> {
    return new Conversion({
      sideA: data.sideA ? ConversionSideAWithDenom.fromProto(data.sideA, convertFunction) : { amount: convertFunction('0'), denom: '' },
      sideB: data.sideB.map((balance) => Balance.fromProto(balance, convertFunction))
    });
  }

  toProto(): protocollections.Conversion {
    return new protocollections.Conversion({
      sideA: this.sideA
        ? new protocollections.ConversionSideAWithDenom({
            amount: this.sideA.amount.toString(),
            denom: this.sideA.denom
          })
        : undefined,
      sideB: this.sideB.map((balance) => balance.toProto())
    });
  }
}

/**
 * @category Interfaces
 */
export class ConversionWithoutDenom<T extends NumberType>
  extends BaseNumberTypeClass<ConversionWithoutDenom<T>>
  implements iConversionWithoutDenom<T>
{
  sideA: ConversionSideA<T>;
  sideB: Balance<T>[];

  constructor(data: iConversionWithoutDenom<T>) {
    super();
    this.sideA = new ConversionSideA(data.sideA);
    this.sideB = data.sideB.map((balance) => new Balance(balance));
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): ConversionWithoutDenom<T> {
    if (this.constructor !== ConversionWithoutDenom) return super.clone();
    const out = Object.create(ConversionWithoutDenom.prototype) as ConversionWithoutDenom<T>;
    out.sideA = this.sideA?.constructor === ConversionSideA ? this.sideA.clone() : new ConversionSideA(deepCopyPrimitives(this.sideA));
    out.sideB = this.sideB.map((b) => (b?.constructor === Balance ? b.clone() : new Balance(deepCopyPrimitives(b))));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): ConversionWithoutDenom<U> {
    if (this.constructor !== ConversionWithoutDenom || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as ConversionWithoutDenom<U>;
    }
    const out = Object.create(ConversionWithoutDenom.prototype) as ConversionWithoutDenom<U>;
    out.sideA = (this.sideA?.constructor === ConversionSideA ? this.sideA : new ConversionSideA(this.sideA)).convert(convertFunction);
    out.sideB = this.sideB.map((b) => (b?.constructor === Balance ? b : new Balance(b)).convert(convertFunction));
    return out;
  }

  static fromProto<T extends NumberType>(
    data: protocollections.ConversionWithoutDenom,
    convertFunction: (val: NumberType) => T
  ): ConversionWithoutDenom<T> {
    return new ConversionWithoutDenom({
      sideA: data.sideA ? ConversionSideA.fromProto(data.sideA, convertFunction) : { amount: convertFunction('0') },
      sideB: data.sideB.map((balance) => Balance.fromProto(balance, convertFunction))
    });
  }

  toProto(): protocollections.ConversionWithoutDenom {
    return new protocollections.ConversionWithoutDenom({
      sideA: this.sideA
        ? new protocollections.ConversionSideA({
            amount: this.sideA.amount.toString()
          })
        : undefined,
      sideB: this.sideB.map((balance) => balance.toProto())
    });
  }
}

/**
 * @category Interfaces
 */
export class DenomUnit<T extends NumberType> extends BaseNumberTypeClass<DenomUnit<T>> implements iDenomUnit<T> {
  decimals: T;
  symbol: string;
  isDefaultDisplay: boolean;
  metadata: PathMetadata;

  constructor(data: iDenomUnit<T>) {
    super();
    this.decimals = data.decimals;
    this.symbol = data.symbol;
    this.isDefaultDisplay = data.isDefaultDisplay;
    this.metadata = new PathMetadata(data.metadata);
  }

  getNumberFieldNames(): string[] {
    return ['decimals'];
  }

  clone(): DenomUnit<T> {
    if (this.constructor !== DenomUnit) return super.clone();
    const out = Object.create(DenomUnit.prototype) as DenomUnit<T>;
    out.decimals = this.decimals;
    out.symbol = this.symbol;
    out.isDefaultDisplay = this.isDefaultDisplay;
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(deepCopyPrimitives(this.metadata));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DenomUnit<U> {
    if (this.constructor !== DenomUnit || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DenomUnit<U>;
    }
    const out = Object.create(DenomUnit.prototype) as DenomUnit<U>;
    const dec = this.decimals;
    const t = typeof dec;
    out.decimals = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(dec) : (undefined as unknown as U);
    out.symbol = this.symbol;
    out.isDefaultDisplay = this.isDefaultDisplay;
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(clonePlainForConvert(this.metadata));
    return out;
  }

  static fromProto<T extends NumberType>(data: protocollections.DenomUnit, convertFunction: (val: NumberType) => T): DenomUnit<T> {
    return new DenomUnit({
      decimals: convertFunction(data.decimals),
      symbol: data.symbol,
      isDefaultDisplay: data.isDefaultDisplay,
      metadata: data.metadata ? PathMetadata.fromProto(data.metadata) : { uri: '', customData: '' }
    });
  }
}

/**
 * PathMetadata represents the metadata for paths (alias paths and cosmos coin wrapper paths).
 *
 * @category Collections
 */
export class PathMetadata extends CustomTypeClass<PathMetadata> implements iPathMetadata {
  uri: string;
  customData: string;

  constructor(pathMetadata: iPathMetadata) {
    super();
    this.uri = pathMetadata.uri;
    this.customData = pathMetadata.customData;
  }

  clone(): PathMetadata {
    if (this.constructor !== PathMetadata) return super.clone();
    const out = Object.create(PathMetadata.prototype) as PathMetadata;
    out.uri = this.uri;
    out.customData = this.customData;
    return out;
  }

  toProto(): protometadata.PathMetadata {
    return new protometadata.PathMetadata({
      uri: this.uri,
      customData: this.customData
    });
  }

  static fromJson(jsonValue: JsonValue, options?: Partial<JsonReadOptions>): PathMetadata {
    return PathMetadata.fromProto(protometadata.PathMetadata.fromJson(jsonValue, options));
  }

  static fromJsonString(jsonString: string, options?: Partial<JsonReadOptions>): PathMetadata {
    return PathMetadata.fromProto(protometadata.PathMetadata.fromJsonString(jsonString, options));
  }

  static fromProto(item: protometadata.PathMetadata): PathMetadata {
    return new PathMetadata({
      uri: item.uri,
      customData: item.customData
    });
  }
}

/**
 * PathMetadataWithDetails represents the metadata for paths with fetched metadata details.
 *
 * @category Collections
 */
export class PathMetadataWithDetails<T extends NumberType> extends PathMetadata implements iPathMetadataWithDetails<T> {
  metadata?: Metadata<T>;

  constructor(pathMetadata: iPathMetadataWithDetails<T>) {
    super(pathMetadata);
    this.metadata = pathMetadata.metadata ? new Metadata(pathMetadata.metadata) : undefined;
  }

  clone(): PathMetadataWithDetails<T> {
    if (this.constructor !== PathMetadataWithDetails) return super.clone() as PathMetadataWithDetails<T>;
    const out = Object.create(PathMetadataWithDetails.prototype) as PathMetadataWithDetails<T>;
    out.uri = this.uri;
    out.customData = this.customData;
    out.metadata = this.metadata
      ? this.metadata.constructor === Metadata
        ? this.metadata.clone()
        : new Metadata(deepCopyPrimitives(this.metadata))
      : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): PathMetadataWithDetails<U> {
    if (this.constructor !== PathMetadataWithDetails || options?.keepOriginalObject) {
      return new PathMetadataWithDetails<U>({
        uri: this.uri,
        customData: this.customData,
        metadata: this.metadata ? this.metadata.convert(convertFunction, options) : undefined
      });
    }
    const out = Object.create(PathMetadataWithDetails.prototype) as PathMetadataWithDetails<U>;
    out.uri = this.uri;
    out.customData = this.customData;
    out.metadata = this.metadata
      ? (this.metadata.constructor === Metadata ? this.metadata : new Metadata(this.metadata)).convert(convertFunction)
      : undefined;
    return out;
  }
}

/**
 * @inheritDoc iDenomUnitWithDetails
 * @category Interfaces
 */
export class DenomUnitWithDetails<T extends NumberType> extends DenomUnit<T> implements iDenomUnitWithDetails<T> {
  override metadata: PathMetadataWithDetails<T>;

  constructor(data: iDenomUnitWithDetails<T>) {
    super(data);
    this.metadata = new PathMetadataWithDetails(data.metadata);
  }

  clone(): DenomUnitWithDetails<T> {
    if (this.constructor !== DenomUnitWithDetails) return super.clone() as DenomUnitWithDetails<T>;
    const out = Object.create(DenomUnitWithDetails.prototype) as DenomUnitWithDetails<T>;
    out.decimals = this.decimals;
    out.symbol = this.symbol;
    out.isDefaultDisplay = this.isDefaultDisplay;
    out.metadata =
      this.metadata?.constructor === PathMetadataWithDetails
        ? this.metadata.clone()
        : new PathMetadataWithDetails(deepCopyPrimitives(this.metadata));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): DenomUnitWithDetails<U> {
    if (this.constructor !== DenomUnitWithDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as DenomUnitWithDetails<U>;
    }
    const out = Object.create(DenomUnitWithDetails.prototype) as DenomUnitWithDetails<U>;
    const dec = this.decimals;
    const t = typeof dec;
    out.decimals = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(dec) : (undefined as unknown as U);
    out.symbol = this.symbol;
    out.isDefaultDisplay = this.isDefaultDisplay;
    out.metadata = (
      this.metadata?.constructor === PathMetadataWithDetails ? this.metadata : new PathMetadataWithDetails(this.metadata)
    ).convert(convertFunction);
    return out;
  }

  static fromProto<T extends NumberType>(data: protocollections.DenomUnit, convertFunction: (val: NumberType) => T): DenomUnitWithDetails<T> {
    return new DenomUnitWithDetails({
      decimals: convertFunction(data.decimals),
      symbol: data.symbol,
      isDefaultDisplay: data.isDefaultDisplay,
      metadata: data.metadata
        ? {
            uri: data.metadata.uri,
            customData: data.metadata.customData,
            metadata: undefined
          }
        : { uri: '', customData: '', metadata: undefined }
    });
  }
}

/**
 * Type for Cosmos SDK Coin information with support for bigint amounts (e.g. { amount: 1000000, denom: 'ubadge' }).
 *
 * @category Balances
 */
export class CosmosCoinWrapperPathAddObject<T extends NumberType>
  extends BaseNumberTypeClass<CosmosCoinWrapperPathAddObject<T>>
  implements iCosmosCoinWrapperPathAddObject<T>
{
  denom: string;
  conversion: ConversionWithoutDenom<T>;
  symbol: string;
  denomUnits: DenomUnit<T>[];
  allowOverrideWithAnyValidToken: boolean;
  metadata: PathMetadata;

  constructor(data: iCosmosCoinWrapperPathAddObject<T>) {
    super();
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

  clone(): CosmosCoinWrapperPathAddObject<T> {
    if (this.constructor !== CosmosCoinWrapperPathAddObject) return super.clone();
    const out = Object.create(CosmosCoinWrapperPathAddObject.prototype) as CosmosCoinWrapperPathAddObject<T>;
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

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CosmosCoinWrapperPathAddObject<U> {
    if (this.constructor !== CosmosCoinWrapperPathAddObject || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CosmosCoinWrapperPathAddObject<U>;
    }
    const out = Object.create(CosmosCoinWrapperPathAddObject.prototype) as CosmosCoinWrapperPathAddObject<U>;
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

  static fromProto<T extends NumberType>(
    data: prototx.CosmosCoinWrapperPathAddObject,
    convertFunction: (val: NumberType) => T
  ): CosmosCoinWrapperPathAddObject<T> {
    return new CosmosCoinWrapperPathAddObject({
      denom: data.denom,
      conversion: data.conversion
        ? ConversionWithoutDenom.fromProto(data.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0') }, sideB: [] },
      symbol: data.symbol,
      denomUnits: data.denomUnits.map((unit) => DenomUnit.fromProto(unit, convertFunction)),
      allowOverrideWithAnyValidToken: data.allowOverrideWithAnyValidToken,
      metadata: data.metadata ? PathMetadata.fromProto(data.metadata) : { uri: '', customData: '' }
    });
  }

  toProto(): prototx.CosmosCoinWrapperPathAddObject {
    return new prototx.CosmosCoinWrapperPathAddObject({
      denom: this.denom,
      conversion: this.conversion.toProto(),
      symbol: this.symbol,
      denomUnits: this.denomUnits.map((unit) => {
        const protoUnit = new protocollections.DenomUnit({
          decimals: unit.decimals.toString(),
          symbol: unit.symbol,
          isDefaultDisplay: unit.isDefaultDisplay
        });
        protoUnit.metadata = unit.metadata.toProto();
        return protoUnit;
      }),
      allowOverrideWithAnyValidToken: this.allowOverrideWithAnyValidToken,
      metadata: this.metadata.toProto()
    });
  }
}

/**
 * Alias (non-wrapping) path add object.
 *
 * @category Balances
 */
export class AliasPathAddObject<T extends NumberType> extends BaseNumberTypeClass<AliasPathAddObject<T>> implements iAliasPathAddObject<T> {
  denom: string;
  conversion: ConversionWithoutDenom<T>;
  symbol: string;
  denomUnits: DenomUnit<T>[];
  metadata: PathMetadata;

  constructor(data: iAliasPathAddObject<T>) {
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

  clone(): AliasPathAddObject<T> {
    if (this.constructor !== AliasPathAddObject) return super.clone();
    const out = Object.create(AliasPathAddObject.prototype) as AliasPathAddObject<T>;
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

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): AliasPathAddObject<U> {
    if (this.constructor !== AliasPathAddObject || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as AliasPathAddObject<U>;
    }
    const out = Object.create(AliasPathAddObject.prototype) as AliasPathAddObject<U>;
    out.denom = this.denom;
    out.conversion = (
      this.conversion?.constructor === ConversionWithoutDenom ? this.conversion : new ConversionWithoutDenom(this.conversion)
    ).convert(convertFunction);
    out.symbol = this.symbol;
    out.denomUnits = this.denomUnits.map((u) => (u?.constructor === DenomUnit ? u : new DenomUnit(u)).convert(convertFunction));
    out.metadata = this.metadata?.constructor === PathMetadata ? this.metadata.clone() : new PathMetadata(clonePlainForConvert(this.metadata));
    return out;
  }

  static fromProto<T extends NumberType>(data: prototx.AliasPathAddObject, convertFunction: (val: NumberType) => T): AliasPathAddObject<T> {
    return new AliasPathAddObject({
      denom: data.denom,
      conversion: data.conversion
        ? ConversionWithoutDenom.fromProto(data.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0') }, sideB: [] },
      symbol: data.symbol,
      denomUnits: data.denomUnits.map((unit) => DenomUnit.fromProto(unit, convertFunction)),
      metadata: data.metadata ? PathMetadata.fromProto(data.metadata) : { uri: '', customData: '' }
    });
  }

  toProto(): prototx.AliasPathAddObject {
    return new prototx.AliasPathAddObject({
      denom: this.denom,
      conversion: this.conversion.toProto(),
      symbol: this.symbol,
      denomUnits: this.denomUnits.map((unit) => {
        const protoUnit = new protocollections.DenomUnit({
          decimals: unit.decimals.toString(),
          symbol: unit.symbol,
          isDefaultDisplay: unit.isDefaultDisplay
        });
        protoUnit.metadata = unit.metadata.toProto();
        return protoUnit;
      }),
      metadata: this.metadata.toProto()
    });
  }
}

/**
 * Type for Cosmos SDK Coin backed path information with support for bigint amounts.
 *
 * @category Balances
 */
export class CosmosCoinBackedPathAddObject<T extends NumberType>
  extends BaseNumberTypeClass<CosmosCoinBackedPathAddObject<T>>
  implements iCosmosCoinBackedPathAddObject<T>
{
  conversion: Conversion<T>;

  constructor(data: iCosmosCoinBackedPathAddObject<T>) {
    super();
    this.conversion = new Conversion(data.conversion);
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): CosmosCoinBackedPathAddObject<T> {
    if (this.constructor !== CosmosCoinBackedPathAddObject) return super.clone();
    const out = Object.create(CosmosCoinBackedPathAddObject.prototype) as CosmosCoinBackedPathAddObject<T>;
    out.conversion = this.conversion?.constructor === Conversion ? this.conversion.clone() : new Conversion(deepCopyPrimitives(this.conversion));
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CosmosCoinBackedPathAddObject<U> {
    if (this.constructor !== CosmosCoinBackedPathAddObject || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CosmosCoinBackedPathAddObject<U>;
    }
    const out = Object.create(CosmosCoinBackedPathAddObject.prototype) as CosmosCoinBackedPathAddObject<U>;
    out.conversion = (this.conversion?.constructor === Conversion ? this.conversion : new Conversion(this.conversion)).convert(convertFunction);
    return out;
  }

  static fromProto<T extends NumberType>(
    data: prototx.CosmosCoinBackedPathAddObject,
    convertFunction: (val: NumberType) => T
  ): CosmosCoinBackedPathAddObject<T> {
    return new CosmosCoinBackedPathAddObject({
      conversion: data.conversion
        ? Conversion.fromProto(data.conversion, convertFunction)
        : { sideA: { amount: convertFunction('0'), denom: '' }, sideB: [] }
    });
  }

  toProto(): prototx.CosmosCoinBackedPathAddObject {
    return new prototx.CosmosCoinBackedPathAddObject({
      conversion: this.conversion
        ? new protocollections.Conversion({
            sideA: this.conversion.sideA
              ? new protocollections.ConversionSideAWithDenom({
                  amount: this.conversion.sideA.amount.toString(),
                  denom: this.conversion.sideA.denom
                })
              : undefined,
            sideB: this.conversion.sideB.map((balance) => balance.toProto())
          })
        : undefined
    });
  }
}

/**
 * InvariantsAddObject is used for adding invariants without specifying addresses.
 * Addresses are generated by the keeper and stored in the collection.
 *
 * @category Balances
 */
export class InvariantsAddObject<T extends NumberType> extends BaseNumberTypeClass<InvariantsAddObject<T>> implements iInvariantsAddObject<T> {
  noCustomOwnershipTimes: boolean;
  maxSupplyPerId: T;
  cosmosCoinBackedPath?: CosmosCoinBackedPathAddObject<T>;
  noForcefulPostMintTransfers: boolean;
  disablePoolCreation: boolean;
  evmQueryChallenges?: iEVMQueryChallenge<T>[];

  constructor(data: iInvariantsAddObject<T>) {
    super();
    this.noCustomOwnershipTimes = data.noCustomOwnershipTimes;
    this.maxSupplyPerId = data.maxSupplyPerId;
    this.cosmosCoinBackedPath = data.cosmosCoinBackedPath ? new CosmosCoinBackedPathAddObject(data.cosmosCoinBackedPath) : undefined;
    this.noForcefulPostMintTransfers = data.noForcefulPostMintTransfers;
    this.disablePoolCreation = data.disablePoolCreation;
    this.evmQueryChallenges = data.evmQueryChallenges;
  }

  getNumberFieldNames(): string[] {
    return ['maxSupplyPerId'];
  }

  clone(): InvariantsAddObject<T> {
    if (this.constructor !== InvariantsAddObject) return super.clone();
    const out = Object.create(InvariantsAddObject.prototype) as InvariantsAddObject<T>;
    out.noCustomOwnershipTimes = this.noCustomOwnershipTimes;
    out.maxSupplyPerId = this.maxSupplyPerId;
    out.cosmosCoinBackedPath = this.cosmosCoinBackedPath
      ? this.cosmosCoinBackedPath.constructor === CosmosCoinBackedPathAddObject
        ? this.cosmosCoinBackedPath.clone()
        : new CosmosCoinBackedPathAddObject(deepCopyPrimitives(this.cosmosCoinBackedPath))
      : undefined;
    out.noForcefulPostMintTransfers = this.noForcefulPostMintTransfers;
    out.disablePoolCreation = this.disablePoolCreation;
    out.evmQueryChallenges = this.evmQueryChallenges !== undefined ? deepCopyPrimitives(this.evmQueryChallenges) : undefined;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): InvariantsAddObject<U> {
    if (this.constructor !== InvariantsAddObject || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as InvariantsAddObject<U>;
    }
    const out = Object.create(InvariantsAddObject.prototype) as InvariantsAddObject<U>;
    out.noCustomOwnershipTimes = this.noCustomOwnershipTimes;
    const ms = this.maxSupplyPerId;
    const t = typeof ms;
    out.maxSupplyPerId = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(ms) : (undefined as unknown as U);
    out.cosmosCoinBackedPath = this.cosmosCoinBackedPath
      ? (this.cosmosCoinBackedPath.constructor === CosmosCoinBackedPathAddObject
          ? this.cosmosCoinBackedPath
          : new CosmosCoinBackedPathAddObject(this.cosmosCoinBackedPath)
        ).convert(convertFunction)
      : undefined;
    out.noForcefulPostMintTransfers = this.noForcefulPostMintTransfers;
    out.disablePoolCreation = this.disablePoolCreation;
    out.evmQueryChallenges =
      this.evmQueryChallenges !== undefined
        ? this.evmQueryChallenges.map((c: any) => {
            if (c && typeof c === 'object') {
              if (typeof c.convert === 'function') {
                return c.convert(convertFunction);
              }
              if (typeof c.getNumberFieldNames === 'function') {
                return convertClassPropertiesAndMaintainNumberTypes(c, convertFunction);
              }
              return clonePlainForConvert(c);
            }
            return c;
          })
        : undefined;
    return out;
  }

  static fromProto<T extends NumberType>(data: prototx.InvariantsAddObject, convertFunction: (val: NumberType) => T): InvariantsAddObject<T> {
    return new InvariantsAddObject({
      noCustomOwnershipTimes: data.noCustomOwnershipTimes,
      maxSupplyPerId: convertFunction(data.maxSupplyPerId),
      cosmosCoinBackedPath: data.cosmosCoinBackedPath
        ? CosmosCoinBackedPathAddObject.fromProto(data.cosmosCoinBackedPath, convertFunction)
        : undefined,
      noForcefulPostMintTransfers: data.noForcefulPostMintTransfers,
      disablePoolCreation: data.disablePoolCreation,
      evmQueryChallenges: data.evmQueryChallenges?.map((c) => ({
        contractAddress: c.contractAddress,
        calldata: c.calldata,
        expectedResult: c.expectedResult || undefined,
        comparisonOperator: c.comparisonOperator || undefined,
        gasLimit: convertFunction(c.gasLimit),
        uri: c.uri || undefined,
        customData: c.customData || undefined
      }))
    });
  }

  toProto(): prototx.InvariantsAddObject {
    return new prototx.InvariantsAddObject({
      noCustomOwnershipTimes: this.noCustomOwnershipTimes,
      maxSupplyPerId: this.maxSupplyPerId.toString(),
      cosmosCoinBackedPath: this.cosmosCoinBackedPath ? this.cosmosCoinBackedPath.toProto() : undefined,
      noForcefulPostMintTransfers: this.noForcefulPostMintTransfers,
      disablePoolCreation: this.disablePoolCreation,
      evmQueryChallenges: this.evmQueryChallenges?.map((c) =>
        new protochallenges.EVMQueryChallenge({
          contractAddress: c.contractAddress,
          calldata: c.calldata,
          expectedResult: c.expectedResult ?? '',
          comparisonOperator: c.comparisonOperator ?? '',
          gasLimit: String((c as iEVMQueryChallenge<NumberType>).gasLimit ?? ''),
          uri: c.uri ?? '',
          customData: c.customData ?? ''
        })
      )
    });
  }
}
