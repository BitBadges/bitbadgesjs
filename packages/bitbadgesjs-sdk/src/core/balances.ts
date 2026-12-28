import type { JsonReadOptions, JsonValue } from '@bufbuild/protobuf';
import type { iBalance, iUintRange } from '@/interfaces/types/core.js';
import { BaseNumberTypeClass, ConvertOptions, deepCopyPrimitives, getConverterFunction } from '@/common/base.js';
import * as prototokenization from '@/proto/tokenization/balances_pb.js';
import { AddressList } from './addressLists.js';
import { castNumberType, safeAdd, safeSubtract } from '../common/math.js';
import type { UniversalPermissionDetails } from './overlaps.js';
import { getOverlapsAndNonOverlaps } from './overlaps.js';
import type { NumberType } from '../common/string-numbers.js';
import { BigIntify, Stringify } from '../common/string-numbers.js';
import { UintRange, UintRangeArray } from './uintRanges.js';
import { BaseTypedArray } from '@/common/typed-arrays.js';

/**
 * Balance is used to represent a balance of a token.
 * A user owns x(amount) of the token IDs (tokenIds) from a specific collection (collectionId) for a range of times (ownershipTimes).
 *
 * @category Balances
 *
 * @see [BitBadges Documentation - Balances](https://docs.bitbadges.io/token-standard/concepts/balances)
 */
export class Balance<T extends NumberType> extends BaseNumberTypeClass<Balance<T>> implements iBalance<T> {
  amount: T;
  tokenIds: UintRangeArray<T>;
  ownershipTimes: UintRangeArray<T>;

  constructor(balance: iBalance<T>) {
    super();
    this.amount = balance.amount;
    this.tokenIds = UintRangeArray.From(balance.tokenIds);
    this.ownershipTimes = UintRangeArray.From(balance.ownershipTimes);
  }

  getNumberFieldNames(): string[] {
    return ['amount'];
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): Balance<U> {
    return new Balance<U>(
      deepCopyPrimitives({
        amount: convertFunction(this.amount),
        tokenIds: this.tokenIds.map((b) => b.convert(convertFunction)),
        ownershipTimes: this.ownershipTimes.map((b) => b.convert(convertFunction))
      })
    );
  }

  toProto(): prototokenization.Balance {
    return new prototokenization.Balance(this.convert(Stringify));
  }

  static fromJson<U extends NumberType>(
    jsonValue: JsonValue,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): Balance<U> {
    return Balance.fromProto(prototokenization.Balance.fromJson(jsonValue, options), convertFunction);
  }

  static fromJsonString<U extends NumberType>(
    jsonString: string,
    convertFunction: (item: NumberType) => U,
    options?: Partial<JsonReadOptions>
  ): Balance<U> {
    return Balance.fromProto(prototokenization.Balance.fromJsonString(jsonString, options), convertFunction);
  }

  static fromProto<U extends NumberType>(item: prototokenization.Balance, convertFunction: (item: NumberType) => U): Balance<U> {
    return new Balance<U>({
      amount: convertFunction(BigInt(item.amount)),
      tokenIds: item.tokenIds.map((b) => UintRange.fromProto(b, convertFunction)),
      ownershipTimes: item.ownershipTimes.map((b) => UintRange.fromProto(b, convertFunction))
    });
  }

  toArray(): BalanceArray<T> {
    return BalanceArray.From([this.clone()]);
  }
}

/**
 * Applys increments to balances. Returns a new BalanceArray with the incremented balances.
 *
 * @remarks
 * Can also be used via the applyIncrements method on {@link BalanceArray}
 *
 * @category Balances
 */
export const applyIncrementsToBalances = <T extends NumberType>(
  startBalances: iBalance<T>[],
  incrementTokenIdsBy: T,
  incrementOwnershipTimesBy: T,
  numIncrements: T,
  durationFromTimestamp: T,
  blockTime: T
) => {
  let balancesToReturn = BalanceArray.From(startBalances).clone();

  balancesToReturn = BalanceArray.From(
    startBalances.map((x) => {
      const tokenIdsIncrement = castNumberType(incrementTokenIdsBy, BigInt(incrementTokenIdsBy) * BigInt(numIncrements));
      const ownershipTimesIncrement = castNumberType(incrementOwnershipTimesBy, BigInt(incrementOwnershipTimesBy) * BigInt(numIncrements));

      return new Balance({
        ...x,
        tokenIds: x.tokenIds.map((y) => {
          return {
            start: safeAdd(y.start, tokenIdsIncrement),
            end: safeAdd(y.end, tokenIdsIncrement)
          };
        }),
        ownershipTimes:
          BigInt(durationFromTimestamp) > 0n
            ? [
                {
                  start: blockTime,
                  end: safeSubtract(safeAdd(blockTime, durationFromTimestamp), castNumberType(blockTime, 1n))
                }
              ]
            : x.ownershipTimes.map((y) => {
                return {
                  start: safeAdd(y.start, ownershipTimesIncrement),
                  end: safeAdd(y.end, ownershipTimesIncrement)
                };
              })
      });
    })
  );

  return balancesToReturn;
};

/**
 * Find the balance amount for a specific token ID at a specific time within a set of balances. Returns x0 if not found.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @param id - The Token ID to search for.
 * @param time - The time to search for.
 * @param balances - The set of balances to search.
 * @category Balances
 */
export const getBalanceForIdAndTime = <T extends NumberType>(id: T, time: T, balances: iBalance<T>[]) => {
  const convertFunction = getConverterFunction(id);
  let amount = 0n;
  for (const balance of BalanceArray.From(balances)) {
    const found = balance.tokenIds.searchIfExists(id);
    const foundTime = balance.ownershipTimes.searchIfExists(time);
    if (found && foundTime) {
      amount += BigInt(balance.amount);
    }
  }
  return convertFunction(amount);
};

/**
 * Returns the balance amount for a specific token ID at the current time (Date.now()).
 * Convenience wrapper around {@link getBalanceForIdAndTime}.
 *
 * @param id - The token ID to search for.
 * @param balances - The set of balances to search.
 * @category Balances
 */
export const getBalanceForIdNow = <T extends NumberType>(id: T, balances: iBalance<T>[]) => {
  const convertFunction = getConverterFunction(id);
  return getBalanceForIdAndTime(id, convertFunction(BigInt(Date.now())) as T, balances);
};

/**
 * Returns all matching balances for a specific token ID. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function getBalancesForId<T extends NumberType>(tokenId: T, balances: iBalance<T>[]): BalanceArray<T> {
  const matchingBalances: BalanceArray<T> = BalanceArray.From([]);

  for (const balance of BalanceArray.From(balances)) {
    if (balance.tokenIds.searchIfExists(tokenId)) {
      matchingBalances.push(
        new Balance({
          ...balance,
          tokenIds: [{ start: tokenId, end: tokenId }]
        })
      );
    }
  }

  return matchingBalances.clone();
}

/**
 * Returns all matching balances for a specific time via a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function getBalancesForTime<T extends NumberType>(time: T, balances: iBalance<T>[]): BalanceArray<T> {
  const matchingBalances: BalanceArray<T> = BalanceArray.From([]);

  for (const balance of BalanceArray.From(balances)) {
    const found = balance.ownershipTimes.searchIfExists(time);
    if (found) {
      matchingBalances.push(balance);
    }
  }

  return matchingBalances.clone();
}

/**
 * Filters out all balances with amount == 0. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function filterZeroBalances<T extends NumberType>(balances: iBalance<T>[]) {
  const newBalances: BalanceArray<T> = BalanceArray.From([]);
  const balanceArr = BalanceArray.From(balances);
  for (let i = 0; i < balanceArr.length; i++) {
    const balance = balanceArr[i];
    if (BigInt(balance.amount) > 0 && balance.tokenIds.length > 0 && balance.ownershipTimes.length > 0) {
      newBalances.push(balance);
    }
  }

  return newBalances;
}

/**
 * Returns true if some balances exceed the specified threshold balances.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function doBalancesExceedThreshold<T extends NumberType>(balances: iBalance<T>[], thresholdBalances: iBalance<T>[]) {
  //Check if we exceed the threshold; will underflow if we do exceed it
  const thresholdCopy = BalanceArray.From(thresholdBalances).clone();

  try {
    subtractBalances(balances, thresholdCopy, false);
  } catch (e) {
    return true;
  }

  return false;
}

/**
 * Attempts to add a balance to the current amounts. Then, it checks if it exceeds some threshold.
 *
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}.
 * Note this function modifies the inputted currTallyBalances
 *
 * @category Balances
 */
export function addBalancesAndCheckIfExceedsThreshold<T extends NumberType>(
  currTally: iBalance<T>[],
  toAdd: iBalance<T>[],
  threshold: iBalance<T>[]
) {
  //If we transferAsMuchAsPossible, we need to increment the currTally by all that we can
  //We then need to return the updated toAdd
  currTally = addBalances(toAdd, currTally);

  //Check if we exceed the threshold; will underflow if we do exceed it
  const doExceed = doBalancesExceedThreshold(currTally, threshold);
  if (doExceed) {
    return true;
  }

  return false;
}

/**
 * Checks if two balances are equal. Flag to check if the balances with zero amounts should be checked as well.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function areBalancesEqual<T extends NumberType>(expected: iBalance<T>[], actual: iBalance<T>[], checkZeroBalances: boolean) {
  expected = BalanceArray.From(expected).clone();
  actual = BalanceArray.From(actual).clone();

  if (!checkZeroBalances) {
    expected = filterZeroBalances(expected);
    actual = filterZeroBalances(actual);
  }

  expected = handleDuplicateTokenIdsInBalances(expected);
  actual = handleDuplicateTokenIdsInBalances(actual);

  try {
    actual = subtractBalances(expected, actual, false);
  } catch (e) {
    return false;
  }

  if (actual.length !== 0) {
    return false;
  }

  return true;
}

/**
 * Updates the balance for what it currently is to newAmount.
 *
 * @remarks
 * Returns a new BalanceArray. Does not modify the original.
 *
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function updateBalances<T extends NumberType>(newBalance: iBalance<T>, balances: iBalance<T>[]): BalanceArray<T> {
  let balanceArr = BalanceArray.From(balances).clone();

  // We do a delete then set. Can maybe optimize in future.
  balanceArr = deleteBalances(newBalance.tokenIds, newBalance.ownershipTimes, balanceArr);
  balanceArr = setBalance(newBalance, balanceArr);

  return balanceArr;
}

function getConverterFunctionForBalances<T extends NumberType>(balance: iBalance<T> | iBalance<T>[]): (item: NumberType) => T {
  if (Array.isArray(balance) && balance.length === 0) {
    throw new Error('invalid balance');
  }

  const balanceToCheck = Array.isArray(balance) ? balance[0] : balance;
  return getConverterFunction(balanceToCheck.amount);
}

/**
 * Adds the balanceToAdd to the existing balances. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function addBalance<T extends NumberType>(existingBalances: iBalance<T>[], balanceToAdd: iBalance<T>): BalanceArray<T> {
  const currBalances = getBalancesForIds(balanceToAdd.tokenIds, balanceToAdd.ownershipTimes, existingBalances);
  let existing = BalanceArray.From(existingBalances).clone();
  existing = deleteBalances(balanceToAdd.tokenIds, balanceToAdd.ownershipTimes, existing);
  for (const balance of currBalances) {
    const allowExistingNegative = BigInt(balance.amount) < 0n && BigInt(balanceToAdd.amount) >= 0n;
    balance.amount = safeAdd(balance.amount, balanceToAdd.amount, allowExistingNegative);
  }

  existing = setBalances(currBalances, existing);

  return existing;
}

/**
 * Adds multiple balances to the existing balances. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function addBalances<T extends NumberType>(balancesToAdd: iBalance<T>[], balances: iBalance<T>[]): BalanceArray<T> {
  let balancesArr = BalanceArray.From(balances).clone();

  for (const balance of balancesToAdd) {
    balancesArr = addBalance(balancesArr, balance);
  }

  return balancesArr;
}

/**
 * Subtracts the balanceToRemove from the existing balances. Returns a new BalanceArray.
 *
 * Throws an error if the balances underflow.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function subtractBalance<T extends NumberType>(
  balances: iBalance<T>[],
  balanceToRemove: iBalance<T>,
  allowUnderflow?: boolean
): BalanceArray<T> {
  const currBalances = getBalancesForIds(balanceToRemove.tokenIds, balanceToRemove.ownershipTimes, balances);
  let balancesArr = BalanceArray.From(balances).clone();

  balancesArr = deleteBalances(balanceToRemove.tokenIds, balanceToRemove.ownershipTimes, balancesArr);

  for (const currBalanceObj of currBalances) {
    currBalanceObj.amount = safeSubtract(currBalanceObj.amount, balanceToRemove.amount, allowUnderflow);
  }

  balancesArr = setBalances(currBalances, balancesArr);

  return balancesArr;
}

/**
 * Subtracts multiple balances from the existing balances. Returns a new BalanceArray.
 *
 * Throws an error if the balances underflow.
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function subtractBalances<T extends NumberType>(
  balancesToSubtract: iBalance<T>[],
  balances: iBalance<T>[],
  allowUnderflow?: boolean
): BalanceArray<T> {
  let newBalances = BalanceArray.From(balances).clone();
  // console.log(JSON.stringify(balancesToSubtract));

  for (const balance of balancesToSubtract) {
    newBalances = subtractBalance(newBalances, balance, allowUnderflow);
  }

  return newBalances;
}

/**
 * Sets a balance to the existing balances.
 *
 * IMPORTANT: This does not check if the balance already exists. It assumes it does not. Use the delete functions first if necesary.
 * Use updateBalances if you want to update an existing balance.
 *
 * @hidden
 *
 * @category Balances
 */
function setBalance<T extends NumberType>(newBalance: iBalance<T>, balances: iBalance<T>[]): BalanceArray<T> {
  let newBalances = BalanceArray.From(balances).clone();

  if (BigInt(newBalance.amount) === 0n) {
    return newBalances;
  }

  newBalances.push(newBalance);
  newBalances = cleanBalances(newBalances);
  newBalances = sortBalancesByAmount(newBalances);

  return newBalances;
}

function setBalances<T extends NumberType>(newBalances: iBalance<T>[], balances: iBalance<T>[]): BalanceArray<T> {
  let newBalancesArr = BalanceArray.From(balances).clone();

  newBalancesArr.push(...newBalances.filter((x) => BigInt(x.amount) !== 0n));
  newBalancesArr = cleanBalances(newBalancesArr);
  newBalancesArr = sortBalancesByAmount(newBalancesArr);

  return newBalancesArr;
}

/**
 * Gets the balances for specified ID ranges.
 *
 * Returns a BalanceArray.From<T> where only the specified ID ranges and their balances are included.
 * Sets balance amount == 0 objects for IDs that are not found.
 *
 * @remarks
 * Returns a new object but also modifies the original.
 *
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function getBalancesForIds<T extends NumberType>(idRanges: iUintRange<T>[], times: iUintRange<T>[], balances: iBalance<T>[]): BalanceArray<T> {
  if (idRanges.length === 0) {
    throw new Error('invalid idRanges');
  }
  const convertFunction = getConverterFunction(idRanges[0].start);

  const fetchedBalances: BalanceArray<bigint> = BalanceArray.From([]);

  const currPermissionDetails: UniversalPermissionDetails[] = [];
  //assumes balances are sorted and non-overlapping
  for (const balanceObj of balances) {
    for (const currRange of balanceObj.tokenIds) {
      for (const currTime of balanceObj.ownershipTimes) {
        currPermissionDetails.push({
          tokenId: new UintRange(currRange).convert(BigIntify),
          ownershipTime: new UintRange(currTime).convert(BigIntify),
          transferTime: UintRange.FullRange(), // dummy range
          timelineTime: UintRange.FullRange(), // dummy range
          toList: AddressList.AllAddresses(),
          fromList: AddressList.AllAddresses(),
          initiatedByList: AddressList.AllAddresses(),
          approvalIdList: AddressList.AllAddresses(),

          arbitraryValue: balanceObj.amount,

          permanentlyPermittedTimes: UintRangeArray.From([]),
          permanentlyForbiddenTimes: UintRangeArray.From([])
        });
      }
    }
  }

  const toFetchPermissionDetails: UniversalPermissionDetails[] = [];
  for (const rangeToFetch of idRanges) {
    for (const timeToFetch of times) {
      toFetchPermissionDetails.push({
        tokenId: new UintRange(rangeToFetch).convert(BigIntify),
        ownershipTime: new UintRange(timeToFetch).convert(BigIntify),
        transferTime: UintRange.FullRange(), //dummy range
        timelineTime: UintRange.FullRange(), // dummy range
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: AddressList.AllAddresses(),

        permanentlyPermittedTimes: UintRangeArray.From([]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        arbitraryValue: 0n
      });
    }
  }

  const [overlaps, , inSecondButNotFirst] = getOverlapsAndNonOverlaps(currPermissionDetails, toFetchPermissionDetails);

  // For all overlaps, we simply return the amount
  for (const overlapObject of overlaps) {
    const overlap = overlapObject.overlap;
    const amount = BigInt(overlapObject.firstDetails.arbitraryValue);

    fetchedBalances.push(
      new Balance({
        amount: amount,
        tokenIds: [overlap.tokenId],
        ownershipTimes: [overlap.ownershipTime]
      })
    );
  }

  // For those that were in toFetch but not currBalances, we return amount == 0
  for (const detail of inSecondButNotFirst) {
    fetchedBalances.push(
      new Balance({
        amount: 0n,
        tokenIds: [detail.tokenId],
        ownershipTimes: [detail.ownershipTime]
      })
    );
  }

  //Handle duplicates
  return fetchedBalances.convert(convertFunction);
}

/**
 * Deletes the balances for specified ID ranges and times.
 *
 * Modifies and returns the original balances object with the deleted balances removed.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
function deleteBalances<T extends NumberType>(
  rangesToDelete: iUintRange<T>[],
  timesToDelete: iUintRange<T>[],
  balances: iBalance<T>[]
): BalanceArray<T> {
  if (balances.length === 0) {
    return BalanceArray.From([]);
  }

  const convertFunction = getConverterFunctionForBalances(balances);
  const newBalances: BalanceArray<bigint> = BalanceArray.From([]);

  const toDeletePermissionDetails: UniversalPermissionDetails[] = [];
  for (const rangeToDelete of rangesToDelete) {
    for (const timeToDelete of timesToDelete) {
      toDeletePermissionDetails.push({
        tokenId: new UintRange(rangeToDelete).convert(BigIntify),
        ownershipTime: new UintRange(timeToDelete).convert(BigIntify),
        transferTime: UintRange.FullRange(), //dummy range
        timelineTime: UintRange.FullRange(), //dummy range
        toList: AddressList.AllAddresses(),
        fromList: AddressList.AllAddresses(),
        initiatedByList: AddressList.AllAddresses(),
        approvalIdList: AddressList.AllAddresses(),

        permanentlyPermittedTimes: UintRangeArray.From([]),
        permanentlyForbiddenTimes: UintRangeArray.From([]),
        arbitraryValue: 0n
      });
    }
  }

  for (const balanceObj of balances) {
    const currPermissionDetails: UniversalPermissionDetails[] = [];
    for (const currRange of balanceObj.tokenIds) {
      for (const currTime of balanceObj.ownershipTimes) {
        currPermissionDetails.push({
          tokenId: new UintRange(currRange).convert(BigIntify),
          ownershipTime: new UintRange(currTime).convert(BigIntify),
          transferTime: UintRange.FullRange(), //dummy range
          timelineTime: UintRange.FullRange(), //dummy range
          toList: AddressList.AllAddresses(),
          fromList: AddressList.AllAddresses(),
          initiatedByList: AddressList.AllAddresses(),
          approvalIdList: AddressList.AllAddresses(),

          permanentlyPermittedTimes: UintRangeArray.From([]),
          permanentlyForbiddenTimes: UintRangeArray.From([]),
          arbitraryValue: balanceObj.amount
        });
      }
    }

    const [, inOldButNotNew] = getOverlapsAndNonOverlaps(currPermissionDetails, toDeletePermissionDetails);
    for (const remainingBalance of inOldButNotNew) {
      newBalances.push(
        new Balance<bigint>({
          amount: BigInt(balanceObj.amount),
          tokenIds: [remainingBalance.tokenId],
          ownershipTimes: [remainingBalance.ownershipTime]
        })
      );
    }
  }

  return BalanceArray.From(newBalances.map((x) => x.convert(convertFunction)));
}

/**
 * Sorts balances by their amount property. Returns a new BalanceArray.
 *
 * @remarks
 * Can also be used via the corresponding method with same name on {@link BalanceArray}
 *
 * @category Balances
 */
export function sortBalancesByAmount<T extends NumberType>(balances: iBalance<T>[]) {
  return BalanceArray.From(
    balances.sort((a, b) => {
      const diff = BigInt(a.amount) - BigInt(b.amount);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    })
  );
}

/**
 * Cleans balances. Merges overlapping tokenIds and ownershipTimes, sorts by amounts, and handles duplicate tokenIds.
 *
 * @category Balances
 */
export function cleanBalances<T extends NumberType>(balancesArr: iBalance<T>[]) {
  let balances = BalanceArray.From(balancesArr);
  for (const balance of balances) {
    balance.tokenIds.sortAndMerge();
    balance.ownershipTimes.sortAndMerge();
  }
  balances = sortBalancesByAmount(balances);

  //we also see if we can merge cross-balances
  const newBalances: BalanceArray<T> = BalanceArray.From([]);
  for (let i = 0; i < balances.length; i++) {
    const currBalance = balances[i];
    const currAmount = BigInt(currBalance.amount);

    let merged = false;
    for (let j = 0; j < newBalances.length; j++) {
      const newBalance = newBalances[j];
      const newAmount = BigInt(newBalance.amount);

      //If the balances are equal, we merge them
      if (currAmount === newAmount) {
        //If the balances are equal, we merge them
        if (uintRangeArrsEqual(currBalance.tokenIds, newBalance.tokenIds)) {
          newBalance.ownershipTimes.push(...currBalance.ownershipTimes);
          newBalance.ownershipTimes.sortAndMerge();
          merged = true;
          break;
        } else if (uintRangeArrsEqual(currBalance.ownershipTimes, newBalance.ownershipTimes)) {
          newBalance.tokenIds.push(...currBalance.tokenIds);
          newBalance.tokenIds.sortAndMerge();
          merged = true;
          break;
        }
      } else if (currAmount < newAmount) {
        break;
      }
    }

    if (!merged) {
      newBalances.push(currBalance);
    }
  }

  return newBalances;
}

/**
 * Calculates the maximum wrappable/fungible amount for an alias or Cosmos coin wrapper path.
 *
 * This function determines how many wrapped tokens can be created based on the user's balances
 * and the conversion path requirements.
 *
 * Logic:
 * 1. Gets the path's conversion.sideB (balances required per conversion)
 * 2. For each sideB balance, finds matching user balances via getBalancesForIds
 * 3. Calculates minimum conversions possible across all sideB requirements
 * 4. Multiplies by conversion.sideA.amount (wrapped tokens created per conversion)
 *
 * @param path - The alias path or cosmos coin wrapper path with conversion details
 * @param userBalances - The user's current balances to check against
 * @returns The maximum amount of wrapped tokens that can be created
 *
 * @category Balances
 */
export const getMaxWrappableAmount = <T extends NumberType>(
  path: {
    conversion: {
      sideA: { amount: T };
      sideB: Array<{ amount: T; tokenIds: iUintRange<T>[]; ownershipTimes: iUintRange<T>[] }>;
    };
  },
  userBalances: iBalance<T>[]
): bigint => {
  // Get balances from conversion.sideB
  const pathBalances = path.conversion.sideB;

  // If path has no balances, return 0
  if (!pathBalances || pathBalances.length === 0) {
    return 0n;
  }

  // Get path.conversion.sideA.amount (the amount of wrapped tokens created per conversion)
  // In Go: path.Conversion.SideA.Amount represents the amount of the wrapped denom created
  const pathAmount = BigInt(path.conversion.sideA.amount);

  // If path amount is non-positive, return 0
  if (pathAmount <= 0n) {
    return 0n;
  }

  // Track the minimum number of conversions possible across all path balances
  // We need all path balances to perform a conversion, so we're limited by the scarcest one
  let minConversions: bigint | null = null;

  // For each balance required by the path, find how many conversions are possible
  for (const pathBalance of pathBalances) {
    const requiredPerConversion = BigInt(pathBalance.amount);
    // If pathBalance.amount is non-positive, we can't perform any conversions
    if (requiredPerConversion <= 0n) {
      return 0n;
    }

    // Get user balances that match this path balance's token IDs and ownership times.
    // Retain synthesized zero-amount slices so missing required (tokenId, ownershipTime)
    // ranges yield 0n rather than being dropped.
    const userBalancesForPath = getBalancesForIds(pathBalance.tokenIds, pathBalance.ownershipTimes, userBalances);

    // If no matching balances, return 0
    if (userBalancesForPath.length === 0) {
      return 0n;
    }

    // If multiple balances are returned, they represent different ID/time combinations.
    // We need to take the minimum amount, as each balance represents a different combination
    // and we can only use the amount available for the specific ID/time combination we need.
    let minUserAmount = BigInt(userBalancesForPath[0].amount);
    for (let i = 1; i < userBalancesForPath.length; i++) {
      const amt = BigInt(userBalancesForPath[i].amount);
      if (amt < minUserAmount) {
        minUserAmount = amt;
      }
    }

    if (minUserAmount <= 0n) {
      return 0n;
    }

    // Calculate how many times this path balance can fit: userBalance.Amount / pathBalance.Amount
    const conversionsForThisBalance = minUserAmount / requiredPerConversion;

    // Update minimum conversions (first iteration or if this is smaller)
    if (minConversions === null || conversionsForThisBalance < minConversions) {
      minConversions = conversionsForThisBalance;
    }
  }

  // If we couldn't perform any conversions, return 0
  if (minConversions === null || minConversions <= 0n) {
    return 0n;
  }

  // Multiply by path.Amount to get the total wrappable amount
  // This represents how many wrapped units (denom with amount path.Amount) can be created
  return minConversions * pathAmount;
};

/**
 * @category Uint Ranges
 */
export function uintRangeArrsEqual<T extends NumberType>(arr1: UintRangeArray<T>, arr2: UintRangeArray<T>) {
  if (arr1.length !== arr2.length) {
    return false;
  }

  for (let i = 0; i < arr1.length; i++) {
    if (BigInt(arr1[i].start) !== BigInt(arr2[i].start) || BigInt(arr1[i].end) !== BigInt(arr2[i].end)) {
      return false;
    }
  }

  return true;
}

/**
 * Sorts and merges balances. Precondition that all tokenIds and ownershipTimes are non-overlapping.
 *
 * @param balances - The balances to sort and merge.
 *
 * @category Balances
 */
export function sortAndMergeBalances<T extends NumberType>(balances: iBalance<T>[]) {
  balances = handleDuplicateTokenIdsInBalances(balances);
  balances = cleanBalances(balances);
  balances = sortBalancesByAmount(balances);

  return balances;
}

/**
 * Handles duplicate tokenIds in balances. Returns a new BalanceArray.
 *
 * For example, if we have x1 of ID 1 and x1 of ID 1, we will return x2 of ID 1.
 *
 * @category Balances
 */
export function handleDuplicateTokenIdsInBalances<T extends NumberType>(balances: iBalance<T>[]) {
  let newBalances: BalanceArray<T> = BalanceArray.From([]);
  newBalances.addBalances(balances);
  return newBalances;
}

interface BalanceFunctions<T extends NumberType> {
  getBalanceForIdAndTime: (tokenId: T, ownedTime: T) => T;
  getBalancesForId: (tokenId: T) => BalanceArray<T>;
  getBalancesForTime: (ownedTime: T) => BalanceArray<T>;
  filterZeroBalances: () => void;
  subsetOf: (threshold: iBalance<T>[]) => boolean;
  equalBalances: (other: iBalance<T>[], checkZeroBalances?: boolean) => boolean;
  updateBalances: (newBalance: iBalance<T>) => void;
  addBalances: (balancesToAdd: iBalance<T>[]) => void;
  addBalance: (balanceToAdd: iBalance<T>) => void;
  subtractBalances: (balancesToSubtract: iBalance<T>[], allowUnderflow: boolean) => void;
  subtractBalance: (balanceToSubtract: iBalance<T>, allowUnderflow: boolean) => void;
  sortBalancesByAmount: () => void;
  applyIncrements: (incrementTokenIdsBy: T, incrementOwnershipTimesBy: T, numIncrements: T, durationFromTimestamp: T, blockTime: T) => void;
}

/**
 * @category Balances
 */
export class BalanceArray<T extends NumberType> extends BaseTypedArray<BalanceArray<T>, Balance<T>> implements BalanceFunctions<T> {
  constructor();
  constructor(arrayLength: number);
  constructor(items: iBalance<T>[] | BalanceArray<T>);
  constructor(...items: iBalance<T>[]);
  constructor(...args: Array<number | iBalance<T> | iBalance<T>[] | BalanceArray<T>>) {
    if (args.length === 1 && typeof args[0] === 'number') {
      super(args[0]);
      return;
    }

    super();
    const rawItems: iBalance<T>[] =
      args.length === 1 && Array.isArray(args[0]) ? (args[0] as iBalance<T>[]) : (args as iBalance<T>[]);

    for (const item of rawItems) {
      if (item !== null && item !== undefined && typeof item === 'object') {
        super.push(item instanceof Balance ? item : new Balance(item));
      }
    }
  }

  static From<T extends NumberType>(arr: iBalance<T>[] | iBalance<T> | BalanceArray<T> | null | undefined): BalanceArray<T> {
    if (arr === null || arr === undefined) return new BalanceArray();
    const wrappedArr = Array.isArray(arr) ? arr : [arr];
    const safeElements = wrappedArr.filter((x): x is iBalance<T> => x !== null && x !== undefined && typeof x === 'object');
    return new BalanceArray(...safeElements.map((x) => new Balance(x)));
  }

  /**
   * @hidden
   */
  push(...items: iBalance<T>[] | BalanceArray<T>): number {
    return super.push(...items.map((i) => new Balance(i)));
  }

  /**
   * @hidden
   */
  fill(value: iBalance<T>, start?: number | undefined, end?: number | undefined): this {
    return super.fill(new Balance(value), start, end);
  }

  /**
   * @hidden
   */
  with(index: number, value: iBalance<T>): BalanceArray<T> {
    return super.with(index, new Balance(value));
  }

  /**
   * @hidden
   */
  unshift(...items: iBalance<T>[] | BalanceArray<T>): number {
    return super.unshift(...items.map((i) => new Balance(i)));
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): BalanceArray<U> {
    return BalanceArray.From(this.map((x) => x.convert(convertFunction)));
  }

  clone(): BalanceArray<T> {
    return BalanceArray.From(this.map((x) => x.clone()));
  }

  /**
   * {@inheritDoc getBalanceForIdAndTime}
   */
  getBalanceForIdAndTime(tokenId: T, ownedTime: T) {
    return getBalanceForIdAndTime(tokenId, ownedTime, this);
  }

  /**
   * {@inheritDoc getBalancesForId}
   */
  getBalancesForId(tokenId: T) {
    return getBalancesForId(tokenId, this);
  }

  /**
   * {@inheritDoc getBalancesForTime}
   */
  getBalancesForTime(ownedTime: T) {
    return getBalancesForTime(ownedTime, this);
  }

  /**
   * {@inheritDoc filterZeroBalances}
   */
  filterZeroBalances(): this {
    const newBalances = this.filter((x) => BigInt(x.amount) !== BigInt(0) && x.tokenIds.length > 0 && x.ownershipTimes.length > 0);
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * Checks if the current balances are a subset of the threshold balances (i.e. doesn't exceed the threshold).
   */
  subsetOf(threshold: iBalance<T>[] | BalanceArray<T>) {
    const res = doBalancesExceedThreshold(
      this.map((x) => x.convert(BigIntify)),
      BalanceArray.From(threshold).map((x) => x.convert(BigIntify))
    );
    return !res;
  }

  /**
   * {@inheritDoc areBalancesEqual}
   */
  equalBalances(other: iBalance<T>[] | BalanceArray<T>, checkZeroBalances = false) {
    return areBalancesEqual(
      this.map((x) => x.convert(BigIntify)),
      BalanceArray.From(other).map((x) => x.convert(BigIntify)),
      checkZeroBalances
    );
  }

  /**
   * {@inheritDoc updateBalances}
   */
  updateBalances(newBalance: iBalance<T>): this {
    const newBalances = updateBalances(newBalance, this);
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * {@inheritDoc addBalances}
   */
  addBalances(balancesToAdd: iBalance<T>[] | BalanceArray<T>): this {
    const newBalances = addBalances(balancesToAdd, this);
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * {@inheritDoc addBalance}
   */
  addBalance(balanceToAdd: iBalance<T>): this {
    const newBalances = addBalance(this, balanceToAdd);
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * {@inheritDoc subtractBalances}
   */
  subtractBalances(balancesToSubtract: iBalance<T>[] | BalanceArray<T>, allowNegatives = false) {
    const newBalances = subtractBalances(balancesToSubtract, this, allowNegatives);
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * {@inheritDoc subtractBalance}
   */
  subtractBalance(balanceToSubtract: iBalance<T>, allowUnderflow: boolean) {
    return this.subtractBalances([balanceToSubtract], allowUnderflow);
  }

  /**
   * {@inheritDoc sortBalancesByAmount}
   */
  sortBalancesByAmount() {
    const newBalances = sortBalancesByAmount(this);
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * {@inheritDoc applyIncrementsToBalances}
   */
  applyIncrements(incrementTokenIdsBy: T, incrementOwnershipTimesBy: T, numIncrements: T, durationFromTimestamp: T, blockTime: T) {
    const newBalances = applyIncrementsToBalances(
      this,
      incrementTokenIdsBy,
      incrementOwnershipTimesBy,
      numIncrements,
      durationFromTimestamp,
      blockTime
    );
    this.length = 0;
    this.push(...newBalances);
    return this;
  }

  /**
   * Gets all token IDs from the balances (sorted and merged).
   */
  getAllTokenIds() {
    const tokenIds = new UintRangeArray<T>();
    for (const balance of this) {
      tokenIds.push(...balance.tokenIds);
    }
    return tokenIds.clone().sortAndMerge();
  }
}
