import { BaseNumberTypeClass, convertClassPropertiesAndMaintainNumberTypes, ConvertOptions } from '@/common/base.js';
import type { NumberType } from '../common/string-numbers.js';

/**
 * @category Interfaces
 */
export interface iCosmosCoin<T extends NumberType> {
  /** The amount of the coin. */
  amount: T;
  /** The denomination of the coin (e.g. "ubadge"). */
  denom: string;
}

/**
 * Type for Cosmos SDK Coin information with support for bigint amounts (e.g. { amount: 1000000, denom: 'ubadge' }).
 *
 * @category Balances
 */
export class CosmosCoin<T extends NumberType> extends BaseNumberTypeClass<CosmosCoin<T>> implements iCosmosCoin<T> {
  amount: T;
  denom: string;

  constructor(data: iCosmosCoin<T>) {
    super();
    this.amount = data.amount;
    this.denom = data.denom;
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  clone(): CosmosCoin<T> {
    if (this.constructor !== CosmosCoin) return super.clone();
    return new CosmosCoin<T>(this);
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CosmosCoin<U> {
    if (this.constructor !== CosmosCoin) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CosmosCoin<U>;
    }
    const amt = this.amount;
    const t = typeof amt;
    const converted = t === 'bigint' || t === 'number' || t === 'string' ? convertFunction(amt) : (undefined as unknown as U);
    if (options?.keepOriginalObject) {
      if (converted !== undefined) {
        (this as unknown as CosmosCoin<U>).amount = converted;
      }
      return this as unknown as CosmosCoin<U>;
    }
    return new CosmosCoin<U>({
      amount: converted,
      denom: this.denom
    });
  }

  static fromProto<T extends NumberType>(data: { amount: string; denom: string }, convertFunction: (val: NumberType) => T): CosmosCoin<T> {
    return new CosmosCoin({
      amount: convertFunction(data.amount as any),
      denom: data.denom
    });
  }
}
