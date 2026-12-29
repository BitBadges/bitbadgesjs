import type { JsonObject } from '@bufbuild/protobuf';
import type { NumberType } from './string-numbers.js';
import { BigIntify, Numberify, NumberifyIfPossible, Stringify } from './string-numbers.js';

const hasOwn = Object.prototype.hasOwnProperty;

/**
 * @category API Requests / Responses
 */
export interface ParsedQs {
  [key: string]: undefined | string | string[] | ParsedQs | ParsedQs[];
}

/**
 * @category Utils
 */
export const parseArrayString = (str: undefined | string | string[] | ParsedQs | ParsedQs[]): undefined | string[] => {
  if (str === undefined) {
    return undefined;
  }

  if (typeof str === 'string') {
    try {
      return JSON.parse(str);
    } catch {
      return str.split(',');
    }
  }

  if (Array.isArray(str)) {
    return str.map((item) => item.toString());
  }

  return undefined;
};

/**
 * The CustomType interface is the base interface for all custom types in the SDK. It provides methods for comparing, converting, and cloning objects.
 *
 * @category Utils
 */
export interface CustomType<T extends CustomType<T>> {
  /**
   * Compares this object's fields to another object's fields for equality. Equality is determined by comparing the JSON representations of the objects.
   *
   * If `normalizeNumberTypes` is true, then all number types will be compared as strings (i.e. "1n" === "1" === 1). Else, they will be compared as their native types (i.e. 1n !== 1 !== "1").
   */
  equals<U extends CustomType<U>>(other: CustomType<U> | undefined | null, normalizeNumberTypes?: boolean): boolean;
  /**
   * Converts the object to a JSON object with all primitive types.
   */
  toJson(): JsonObject;
  /**
   * Converts the object to a JSON string.
   */
  toJsonString(): string;
  /**
   * Deep copies the object and returns a new instance.
   */
  clone(): T;
  /**
   * Internal helper method to convert the number fields of the object to a different NumberType equivalent.
   */
  getNumberFieldNames(): string[];
  /**
   * Converts the object to a different NumberType equivalent.
   */
  convert<U extends NumberType>(convertFunction?: (val: NumberType) => U): CustomType<any>;
  /**
   * Checks if the object has number fields.
   */
  hasNumberFields(): boolean;
}

/**
 * @category Utils
 */
export interface ConvertOptions {
  /**
   * Same object as the one passed in the convert function.
   *
   * By default, we create a deep copy of the object, but you can specify this if you are okay updating in-place.
   * This increases performance by a lot at scale since we don't need to deep copy the object.
   */
  keepOriginalObject?: boolean;
}

/**
 * Base class that implements the CustomType interface. It provides default implementations for all methods.
 * This is to be used when the class and all of its fields are of primitive types (i.e. no number types).
 *
 * @category Utils
 */
export class CustomTypeClass<T extends CustomType<T>> implements CustomType<T> {
  toJson(): JsonObject {
    return convertClassPropertiesToJson(this);
  }

  toJsonString(): string {
    return JSON.stringify(this.toJson());
  }

  equals<U extends CustomType<U>>(other: CustomType<U> | null | undefined, normalizeNumberTypes?: boolean | undefined): boolean {
    return compareCustomTypes(this, other, normalizeNumberTypes);
  }

  clone(): T {
    const deepCopied = convertClassPropertiesToJsonDeep(this);
    const Constructor = this.constructor as new (data?: JsonObject) => T;
    return new Constructor(deepCopied);
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  hasNumberFields(): boolean {
    return false;
  }

  /**
   * @deprecated
   * This function is unnecessary as this field has no numeric types.
   * Please use the `.clone()` method instead.
   */
  convert<U extends NumberType>(_convertFunction?: (val: NumberType) => U, options?: ConvertOptions): CustomType<any> {
    return this.clone();
  }
}

/**
 * Base class that implements the CustomType interface. It provides default implementations for all methods.
 *
 * IMPORTANT: You must implement the `getNumberFieldNames` method yourself for this class to work properly.
 * Also, you will need to implement the `convert` method yourself if you want to use it in a typed manner. This
 * can be done by simply calling `convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options)` and casting the result to the correct type.
 *
 * @category Utils
 */
export abstract class BaseNumberTypeClass<T extends CustomType<T>> implements CustomType<T> {
  toJson(): JsonObject {
    return convertClassPropertiesToJson(this);
  }

  toJsonString(): string {
    return JSON.stringify(this.toJson());
  }

  equals<U extends CustomType<U>>(other: CustomType<U> | null | undefined, normalizeNumberTypes?: boolean | undefined): boolean {
    return compareCustomTypes(this, other, normalizeNumberTypes);
  }

  clone(): T {
    const deepCopied = convertClassPropertiesToJsonDeep(this);
    const Constructor = this.constructor as new (data?: JsonObject) => T;
    return new Constructor(deepCopied);
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  hasNumberFields(): boolean {
    return true;
  }

  convert<U extends NumberType>(convertFunction: (val: NumberType) => U, options?: ConvertOptions): CustomType<any> {
    return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options);
  }
}

/**
 * Gets the converter function for a given number type (i.e. the equivalent of BigIntify, Numberify, or Stringify).
 *
 * @param val A value of the expected number type.
 *
 * @category Utils
 */
export function getConverterFunction<T extends NumberType>(val: T): (item: NumberType) => T {
  if (typeof val === 'bigint') {
    return BigIntify as (item: NumberType) => T;
  } else if (typeof val === 'number') {
    return Numberify as (item: NumberType) => T;
  } else {
    return Stringify as (item: NumberType) => T;
  }
}

/**
 * Deep copy a JSON object, preserving bigints. Should not be used to preserve class instances.
 *
 * @category Utils
 */
export function deepCopyPrimitives<T>(obj: T): T {
  return deepCopyWithBigInts(obj);
}

/**
 * Deep-copies a plain value for `.convert()`, matching `convertNode`'s semantics
 * (skips `undefined` and `function` properties on plain objects, copies Arrays and Dates).
 */
export function clonePlainForConvert<T>(value: T): T {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    const len = value.length;
    const copy = new Array(len);
    for (let i = 0; i < len; i++) {
      const v = value[i];
      copy[i] = typeof v === 'object' && v !== null ? clonePlainForConvert(v) : v;
    }
    return copy as unknown as T;
  }
  if (value instanceof Date) {
    return new Date(value) as unknown as T;
  }
  const copiedObj: Record<string, any> = {};
  for (const key in value) {
    if (!hasOwn.call(value, key)) continue;
    const v = (value as any)[key];
    if (v !== undefined && typeof v !== 'function') {
      copiedObj[key] = typeof v === 'object' && v !== null ? clonePlainForConvert(v) : v;
    }
  }
  return copiedObj as unknown as T;
}

function deepCopyWithBigInts<T>(obj: T): T {
  if (typeof obj !== 'object' || obj === null) {
    // Base case: return primitive values (including bigints) as-is
    return obj;
  }

  // Handle Arrays with a single loop
  if (Array.isArray(obj)) {
    const len = obj.length;
    const copy = new Array(len);
    for (let i = 0; i < len; i++) {
      const v = obj[i];
      copy[i] = typeof v === 'object' && v !== null ? deepCopyWithBigInts(v) : v;
    }
    return copy as unknown as T;
  }

  // Handle Date objects
  if (obj instanceof Date) {
    return new Date(obj) as unknown as T;
  }

  const copiedObj: Record<string, any> = {};
  // Deep copy each property of the object
  for (const key in obj) {
    if (hasOwn.call(obj, key)) {
      const v = obj[key];
      copiedObj[key] = typeof v === 'object' && v !== null ? deepCopyWithBigInts(v) : v;
    }
  }

  return copiedObj as unknown as T;
}

function isNumberTypePrimitive(val: unknown): val is NumberType {
  const t = typeof val;
  return t === 'bigint' || t === 'number' || t === 'string';
}

function normalizeNumberFieldValue(val: any): any {
  if (isNumberTypePrimitive(val)) {
    return Stringify(val);
  }
  if (Array.isArray(val)) {
    return val.map((item) => (isNumberTypePrimitive(item) ? Stringify(item) : item));
  }
  return val;
}

function compareNormalizedNumberFieldValues(v1: any, v2: any): boolean {
  if (isNumberTypePrimitive(v1) && isNumberTypePrimitive(v2)) {
    return v1 === v2 ? true : Stringify(v1) === Stringify(v2);
  }
  if (Array.isArray(v1) && Array.isArray(v2)) {
    if (v1.length !== v2.length) return false;
    for (let i = 0; i < v1.length; i++) {
      const a = v1[i];
      const b = v2[i];
      if (isNumberTypePrimitive(a) && isNumberTypePrimitive(b)) {
        if (a !== b && Stringify(a) !== Stringify(b)) return false;
      } else if (!compareValuesDirect(a, b, true)) {
        return false;
      }
    }
    return true;
  }
  if (typeof v1 === 'object' && v1 !== null && typeof v2 === 'object' && v2 !== null && !Array.isArray(v1) && !Array.isArray(v2)) {
    let count1 = 0;
    for (const key in v1) {
      if (!Object.prototype.hasOwnProperty.call(v1, key)) continue;
      const a = v1[key];
      if (a === undefined || typeof a === 'function') continue;
      count1++;
      if (!Object.prototype.hasOwnProperty.call(v2, key)) return false;
      const b = v2[key];
      if (b === undefined || typeof b === 'function') return false;
      if (a === null || b === null) {
        if (a !== b) return false;
      } else if (isNumberTypePrimitive(a) && isNumberTypePrimitive(b)) {
        if (a !== b && Stringify(a) !== Stringify(b)) return false;
      } else if (!compareValuesDirect(a, b, true)) {
        return false;
      }
    }
    let count2 = 0;
    for (const key in v2) {
      if (!Object.prototype.hasOwnProperty.call(v2, key)) continue;
      const b = v2[key];
      if (b === undefined || typeof b === 'function') continue;
      count2++;
    }
    return count1 === count2;
  }
  return compareValuesDirect(v1, v2, true);
}

/**
 * Single-pass zero-allocation structural comparison matching
 * `compareObjects(obj1.toJson(), obj2.toJson())` (when `normalizeNumberTypes` is false)
 * and `compareObjects(obj1.convert(Stringify).toJson(), obj2.convert(Stringify).toJson())`
 * (when `normalizeNumberTypes` is true).
 */
function compareValuesDirect(obj1: any, obj2: any, normalizeNumberTypes: boolean): boolean {
  if (obj1 === obj2) {
    return true;
  }

  if (typeof obj1 !== typeof obj2 || typeof obj1 !== 'object' || obj1 === null || obj2 === null) {
    return false;
  }

  const isArr1 = Array.isArray(obj1);
  if (isArr1 !== Array.isArray(obj2)) {
    return false;
  }

  if (isArr1) {
    const len = obj1.length;
    if (len !== obj2.length) {
      return false;
    }
    for (let i = 0; i < len; i++) {
      if (!compareValuesDirect(obj1[i], obj2[i], normalizeNumberTypes)) {
        return false;
      }
    }
    return true;
  }

  const skipUndef1 = normalizeNumberTypes || typeof obj1.toJson === 'function';
  const skipUndef2 = normalizeNumberTypes || typeof obj2.toJson === 'function';
  const nf1: string[] | undefined = normalizeNumberTypes && typeof obj1.getNumberFieldNames === 'function' ? obj1.getNumberFieldNames() : undefined;
  const nf2: string[] | undefined = normalizeNumberTypes && typeof obj2.getNumberFieldNames === 'function' ? obj2.getNumberFieldNames() : undefined;

  let count1 = 0;
  for (const key in obj1) {
    if (!Object.prototype.hasOwnProperty.call(obj1, key)) continue;
    const v1 = obj1[key];
    if (skipUndef1 && (v1 === undefined || typeof v1 === 'function')) continue;
    count1++;

    if (!Object.prototype.hasOwnProperty.call(obj2, key)) {
      return false;
    }
    const v2 = obj2[key];
    if (skipUndef2 && (v2 === undefined || typeof v2 === 'function')) {
      return false;
    }

    if (normalizeNumberTypes) {
      const isNum1 = nf1 !== undefined && nf1.length > 0 && nf1.includes(key);
      const isNum2 = nf2 !== undefined && nf2.length > 0 && nf2.includes(key);
      if (isNum1 && isNum2) {
        if (!compareNormalizedNumberFieldValues(v1, v2)) return false;
      } else if (isNum1) {
        if (!compareValuesDirect(normalizeNumberFieldValue(v1), v2, true)) return false;
      } else if (isNum2) {
        if (!compareValuesDirect(v1, normalizeNumberFieldValue(v2), true)) return false;
      } else if (!compareValuesDirect(v1, v2, true)) {
        return false;
      }
    } else if (!compareValuesDirect(v1, v2, false)) {
      return false;
    }
  }

  let count2 = 0;
  for (const key in obj2) {
    if (!Object.prototype.hasOwnProperty.call(obj2, key)) continue;
    const v2 = obj2[key];
    if (skipUndef2 && (v2 === undefined || typeof v2 === 'function')) continue;
    count2++;
  }

  return count1 === count2;
}

/**
 * Compares two CustomType objects for equality, accounting for bigints.
 *
 * @category Utils
 */
export function compareCustomTypes<T extends CustomType<T>, U extends CustomType<U>>(
  obj1: CustomType<T> | undefined | null,
  obj2: CustomType<U> | undefined | null,
  normalizeNumberTypes?: boolean
) {
  if (obj1 === obj2) {
    return true;
  }

  if (obj1 === undefined || obj1 === null || obj2 === undefined || obj2 === null) {
    return false;
  }

  return compareValuesDirect(obj1, obj2, Boolean(normalizeNumberTypes));
}

/**
 * @category Utils
 */
export function compareNumberTypeConvertibles<T extends CustomType<T>, U extends CustomType<U>>(
  obj1: CustomType<T> | undefined | null,
  obj2: CustomType<U> | undefined | null,
  normalizeNumberTypes?: boolean
) {
  return compareCustomTypes(obj1, obj2, normalizeNumberTypes);
}

/**
 * Single-pass deep JSON conversion for `clone()`: converts `CustomType` children and
 * deep-copies plain nested objects/arrays/Dates in one traversal without an extra
 * `deepCopyPrimitives` pass.
 */
function convertValueToJsonDeep(value: any): any {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    const len = value.length;
    const copy = new Array(len);
    for (let i = 0; i < len; i++) {
      const v = value[i];
      copy[i] = typeof v === 'object' && v !== null ? convertValueToJsonDeep(v) : v;
    }
    return copy;
  }
  if (value instanceof Date) {
    return new Date(value);
  }
  if (typeof value.toJson === 'function') {
    return convertClassPropertiesToJsonDeep(value);
  }
  const copiedObj: Record<string, any> = {};
  for (const key in value) {
    if (hasOwn.call(value, key)) {
      const v = value[key];
      copiedObj[key] = typeof v === 'object' && v !== null ? convertValueToJsonDeep(v) : v;
    }
  }
  return copiedObj;
}

function convertClassPropertiesToJsonDeep(obj: any): JsonObject {
  const json: JsonObject = {};

  for (const prop in obj) {
    if (hasOwn.call(obj, prop)) {
      const value = obj[prop];
      if (typeof value !== 'undefined' && typeof value !== 'function') {
        json[prop] = typeof value === 'object' && value !== null ? convertValueToJsonDeep(value) : value;
      }
    }
  }

  return json;
}

/**
 * Converts a class instance to a JSON object, accounting for bigints.
 * Does not preserve functions.
 *
 * @category Utils
 */
export function convertClassPropertiesToJson(obj: any): JsonObject {
  const json: JsonObject = {};

  for (const prop in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, prop)) {
      const value = obj[prop];
      if (typeof value !== 'undefined' && typeof value !== 'function') {
        if (Array.isArray(value)) {
          json[prop] = value.map((item: any) =>
            typeof item === 'object' && item !== null && typeof item.toJson === 'function' ? item.toJson() : item
          );
        } else if (typeof value === 'object' && value !== null && typeof value.toJson === 'function') {
          json[prop] = value.toJson();
        } else {
          json[prop] = value;
        }
      }
    }
  }

  return json;
}

/**
 * @category Utils
 */
export function deepCopy<T extends CustomType<any>>(obj: T): T {
  return convertClassPropertiesAndMaintainNumberTypes(obj, (item) => deepCopyPrimitives(item)) as T;
}

//Attempt to get the current number type of the first present number field.
function getCurrentType<T extends CustomType<T>>(obj: T): 'string' | 'number' | 'bigint' | 'unknown' {
  let numberFields: string[] = [];
  //If the object implements the numberFields() method, then we know it's a NumberTypeConvertible object itself.
  //We can apply convertFunction to the number fields.
  if (typeof obj.getNumberFieldNames === 'function') {
    numberFields = obj.getNumberFieldNames();
  } else {
    return 'unknown';
  }

  for (const numberField of numberFields) {
    const value = (obj as any)[numberField];
    const valueType = typeof value;
    if (valueType === 'bigint' || valueType === 'number' || valueType === 'string') {
      return valueType;
    }
  }

  //If we didn't find any number fields, then we recursively check the fields of the object.
  const json: any = obj;
  for (const prop in json) {
    if (Object.prototype.hasOwnProperty.call(json, prop)) {
      const valueType = typeof json[prop] === 'object' && json[prop] !== null ? getCurrentType(json[prop]) : undefined;
      if (valueType && valueType !== 'unknown') {
        return valueType;
      }
    }
  }

  return 'unknown';
}

function convertNode<U extends NumberType>(
  obj: any,
  convertFunction: (item: NumberType) => U,
  keepOriginal: boolean
): any {
  let numberFields: string[] | undefined;
  if (typeof obj.getNumberFieldNames === 'function') {
    numberFields = obj.getNumberFieldNames();
  }
  const nfLen = numberFields ? numberFields.length : 0;
  const nf0 = nfLen > 0 ? numberFields![0] : '';
  const nf1 = nfLen > 1 ? numberFields![1] : '';

  const json: any = keepOriginal ? obj : {};
  for (const prop in obj) {
    if (!hasOwn.call(obj, prop)) continue;
    const value = obj[prop];
    const valueType = typeof value;
    if (valueType === 'undefined' || valueType === 'function') continue;

    const isNumField =
      nfLen > 0 && (nfLen === 1 ? prop === nf0 : nfLen === 2 ? prop === nf0 || prop === nf1 : numberFields!.includes(prop));

    if (isNumField) {
      if (valueType === 'bigint' || valueType === 'number' || valueType === 'string') {
        json[prop] = convertFunction(value);
      } else if (Array.isArray(value)) {
        const len = value.length;
        const target = keepOriginal ? value : new Array(len);
        for (let i = 0; i < len; i++) {
          target[i] = convertFunction(value[i]);
        }
        json[prop] = target;
      } else if (valueType === 'object' && value !== null) {
        const target: Record<string, any> = keepOriginal ? value : {};
        for (const key in value) {
          if (!hasOwn.call(value, key)) continue;
          const val = value[key];
          if (val !== undefined && val !== null) {
            target[key] = convertFunction(val as NumberType);
          } else if (!keepOriginal) {
            target[key] = val;
          }
        }
        json[prop] = target;
      }
    } else if (Array.isArray(value)) {
      const len = value.length;
      const target = keepOriginal ? value : new Array(len);
      for (let i = 0; i < len; i++) {
        const item = value[i];
        target[i] =
          typeof item === 'object' && item !== null
            ? item instanceof Date
              ? keepOriginal
                ? item
                : new Date(item)
              : convertNode(item, convertFunction, keepOriginal)
            : item;
      }
      json[prop] = target;
    } else if (valueType === 'object' && value !== null) {
      json[prop] =
        value instanceof Date
          ? keepOriginal
            ? value
            : new Date(value)
          : convertNode(value, convertFunction, keepOriginal);
    } else {
      json[prop] = value;
    }
  }

  return json;
}

/**
 * Converts the number fields of a class instance to their new type, while maintaining the rest of the class structure.
 *
 * Lastly, it recalls the constructor of the class with the new JSON object.
 *
 * @category Utils
 */
export function convertClassPropertiesAndMaintainNumberTypes<U extends NumberType>(
  obj: CustomType<any>,
  convertFunction: (item: NumberType) => U,
  options?: ConvertOptions,
  depth = 0
): CustomType<any> {
  const keepOriginal = Boolean(options?.keepOriginalObject);

  if (depth === 0) {
    // One huge optimization to avoid redundant conversions is to check if we are doing a bigint -> bigint conversion
    // (Note we can't do this with string / numbers due to our NumberifyIfPossible approach)
    const isBigIntTarget =
      convertFunction === BigIntify
        ? true
        : convertFunction === Stringify || convertFunction === Numberify || convertFunction === NumberifyIfPossible
          ? false
          : typeof convertFunction(0) === 'bigint';
    if (isBigIntTarget && getCurrentType(obj) === 'bigint') {
      if (keepOriginal) return obj;
      if (typeof obj.clone === 'function') return obj.clone();
      const Constructor = obj.constructor as new (data?: any) => any;
      return new Constructor(deepCopyPrimitives(obj));
    }

    const json = convertNode(obj, convertFunction, keepOriginal);
    if (keepOriginal) return json;
    const Constructor = obj.constructor as new (data?: any) => any;
    return new Constructor(json);
  }

  return convertNode(obj, convertFunction, keepOriginal);
}
