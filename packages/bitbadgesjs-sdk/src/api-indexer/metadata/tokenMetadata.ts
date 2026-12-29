import { BaseNumberTypeClass, convertClassPropertiesAndMaintainNumberTypes, ConvertOptions, deepCopyPrimitives } from '@/common/base.js';
import { bigIntMin, castNumberType, safeAddKeepLeft } from '@/common/math.js';
import { Stringify, type NumberType } from '@/common/string-numbers.js';
import { UintRange, UintRangeArray } from '@/core/uintRanges.js';
import * as prototokenization from '@/proto/tokenization/metadata_pb.js';
import type { iUintRange } from '@/interfaces/types/core.js';
import { buildFirstMatchIntervalIndex, findFirstMatchSegmentOrNext } from '../viewUtils.js';
import type { iMetadata } from './metadata.js';
import { Metadata } from './metadata.js';

//TODO: Make an Array wrapper class for the util functions? Also add to BitBadgesCollection?

/**
 * To keep track of metadata for tokens and load it dynamically, we store it in an array: TokenMetadataDetails<T>[].
 *
 * The values are { metadata, uri, tokenIds, } where this object represents the metadata fetched by a uri
 * which correspond to the tokenIds.
 *
 * Keeping track of metadata in this way allows us to load metadata dynamically and only when needed.
 * However, it does get confusing when we need to update this array. This file contains the logic
 * for updating the metadata in an efficient way.
 *
 * updateTokenMetadata - updates the metadata array to include the given metadata and tokenIds fetched from the given uri. Replaces existing metadata for tokenIds, if any.
 * getMetadataForTokenId - returns just the metadata for a given tokenId
 * getMetadataddDetailsForTokenId - returns the { metadata, uri, tokenIds, metadata } object for a given tokenId
 *
 * setMetadataPropertyForAll - sets a specific (key, value) pair for all metadata entries in the array
 */

/**
 * @category Interfaces
 */
export interface iTokenMetadataDetails<T extends NumberType> {
  /** The token IDs that correspond to the metadata */
  tokenIds: iUintRange<T>[];
  /** The metadata fetched by the URI */
  metadata?: iMetadata<T>;
  /** The URI that the metadata was fetched from. This is the original on-chain URI, so may still have placeholders (i.e. {id} or {address}) */
  uri: string;
  /** The URI that the metadata was fetched from with placeholders replaced. */
  fetchedUri?: string;
  /** Custom data */
  customData: string;
  /** Flag to denote if the metadata is new and should be updated. Used internally. */
  toUploadToIpfs?: boolean;
}

/**
 * @category Interfaces
 */
export interface iCollectionMetadataDetails<T extends NumberType> {
  /** The metadata fetched by the URI */
  metadata?: iMetadata<T>;
  /** The URI that the metadata was fetched from. This is the original on-chain URI, so may still have placeholders (i.e. {id} or {address}) */
  uri: string;
  /** The URI that the metadata was fetched from with placeholders replaced. */
  fetchedUri?: string;
  /** Custom data */
  customData: string;
  /** Flag to denote if the metadata is new and should be updated. Used internally. */
  toUploadToIpfs?: boolean;
}

/**
 * @inheritDoc iCollectionMetadataDetails
 * @category Collections
 */
export class CollectionMetadataDetails<T extends NumberType>
  extends BaseNumberTypeClass<CollectionMetadataDetails<T>>
  implements iCollectionMetadataDetails<T>
{
  metadata?: Metadata<T>;
  uri: string;
  fetchedUri?: string | undefined;
  customData: string;
  toUploadToIpfs?: boolean;

  constructor(data: iCollectionMetadataDetails<T>) {
    super();
    this.metadata = data.metadata ? new Metadata(data.metadata) : undefined;
    this.uri = data.uri;
    this.fetchedUri = data.fetchedUri;
    this.customData = data.customData;
    this.toUploadToIpfs = data.toUploadToIpfs;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): CollectionMetadataDetails<T> {
    if (this.constructor !== CollectionMetadataDetails) return super.clone();
    const out = Object.create(CollectionMetadataDetails.prototype) as CollectionMetadataDetails<T>;
    out.metadata = this.metadata
      ? this.metadata.constructor === Metadata
        ? this.metadata.clone()
        : new Metadata(deepCopyPrimitives(this.metadata))
      : undefined;
    out.uri = this.uri;
    out.fetchedUri = this.fetchedUri;
    out.customData = this.customData;
    out.toUploadToIpfs = this.toUploadToIpfs;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): CollectionMetadataDetails<U> {
    if (this.constructor !== CollectionMetadataDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as CollectionMetadataDetails<U>;
    }
    const out = Object.create(CollectionMetadataDetails.prototype) as CollectionMetadataDetails<U>;
    out.metadata = this.metadata
      ? (this.metadata.constructor === Metadata ? this.metadata : new Metadata(this.metadata)).convert(convertFunction)
      : undefined;
    out.uri = this.uri;
    out.fetchedUri = this.fetchedUri;
    out.customData = this.customData;
    out.toUploadToIpfs = this.toUploadToIpfs;
    return out;
  }

  toProto(): prototokenization.CollectionMetadata {
    return new prototokenization.CollectionMetadata(this.convert(Stringify));
  }
}

function serializeMetadataForDedupKey<T extends NumberType>(metadata: Metadata<T> | undefined): string {
  if (metadata === undefined) return 'undefined';
  return JSON.stringify(metadata, (_k, v) => (typeof v === 'bigint' ? `${v.toString()}n` : v));
}

function tokenMetadataDedupKey<T extends NumberType>(detail: TokenMetadataDetails<T>): string {
  return JSON.stringify([
    detail.uri,
    detail.fetchedUri ?? null,
    detail.customData,
    detail.toUploadToIpfs ?? null,
    serializeMetadataForDedupKey(detail.metadata)
  ]);
}

function tokenMetadataDetailsMatch<T extends NumberType>(a: TokenMetadataDetails<T>, b: TokenMetadataDetails<T>): boolean {
  return (
    a.uri === b.uri &&
    a.customData === b.customData &&
    a.toUploadToIpfs === b.toUploadToIpfs &&
    a.fetchedUri === b.fetchedUri &&
    ((b.metadata === undefined && a.metadata === undefined) || Boolean(a.metadata?.equals(b.metadata)))
  );
}

function subtractSortedIntervals<T extends NumberType>(ranges: UintRangeArray<T>, sortedToRemove: readonly { start: bigint; end: bigint }[]): void {
  if (ranges.length === 0 || sortedToRemove.length === 0) return;
  const minRemove = sortedToRemove[0].start;
  const maxRemove = sortedToRemove[sortedToRemove.length - 1].end;

  // Quick check: if no range in `ranges` can possibly intersect [minRemove, maxRemove], skip allocation entirely
  let anyPossibleOverlap = false;
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (BigInt(r.end) >= minRemove && BigInt(r.start) <= maxRemove) {
      anyPossibleOverlap = true;
      break;
    }
  }
  if (!anyPossibleOverlap) return;

  const sample = ranges[0].start;
  const convert: (v: bigint) => T =
    typeof sample === 'bigint'
      ? (v) => v as unknown as T
      : typeof sample === 'string'
        ? (v) => v.toString() as unknown as T
        : (v) => Number(v) as unknown as T;

  const remaining: UintRange<T>[] = [];
  let changed = false;

  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    let curStart = BigInt(r.start);
    const rEnd = BigInt(r.end);
    if (rEnd < minRemove || curStart > maxRemove) {
      remaining.push(r);
      continue;
    }

    // Binary search for the first interval in sortedToRemove with end >= curStart
    let lo = 0;
    let hi = sortedToRemove.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sortedToRemove[mid].end < curStart) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    if (lo >= sortedToRemove.length || sortedToRemove[lo].start > rEnd) {
      remaining.push(r);
      continue;
    }

    changed = true;
    for (let j = lo; j < sortedToRemove.length; j++) {
      const rem = sortedToRemove[j];
      if (rem.start > rEnd) break;
      if (rem.start > curStart) {
        remaining.push(new UintRange<T>({ start: convert(curStart), end: convert(rem.start - 1n) }));
      }
      if (rem.end >= rEnd) {
        curStart = rEnd + 1n;
        break;
      }
      curStart = rem.end + 1n;
    }
    if (curStart <= rEnd) {
      remaining.push(new UintRange<T>({ start: convert(curStart), end: convert(rEnd) }));
    }
  }

  if (changed) {
    ranges.length = 0;
    for (let i = 0; i < remaining.length; i++) {
      Array.prototype.push.call(ranges, remaining[i]);
    }
  }
}

/**
 * @inheritDoc iTokenMetadataDetails
 * @category Collections
 */
export class TokenMetadataDetails<T extends NumberType> extends BaseNumberTypeClass<TokenMetadataDetails<T>> implements iTokenMetadataDetails<T> {
  tokenIds: UintRangeArray<T>;
  metadata?: Metadata<T>;
  uri: string;
  fetchedUri?: string | undefined;
  customData: string;
  toUploadToIpfs?: boolean;

  constructor(data: iTokenMetadataDetails<T>) {
    super();
    this.tokenIds = UintRangeArray.From(data.tokenIds);
    this.metadata = data.metadata ? new Metadata(data.metadata) : undefined;
    this.uri = data.uri;
    this.fetchedUri = data.fetchedUri;
    this.customData = data.customData;
    this.toUploadToIpfs = data.toUploadToIpfs;
  }

  getNumberFieldNames(): string[] {
    return [];
  }

  clone(): TokenMetadataDetails<T> {
    if (this.constructor !== TokenMetadataDetails) return super.clone();
    const out = Object.create(TokenMetadataDetails.prototype) as TokenMetadataDetails<T>;
    out.tokenIds = this.tokenIds?.constructor === UintRangeArray ? this.tokenIds.clone() : UintRangeArray.From(this.tokenIds);
    out.metadata = this.metadata
      ? this.metadata.constructor === Metadata
        ? this.metadata.clone()
        : new Metadata(deepCopyPrimitives(this.metadata))
      : undefined;
    out.uri = this.uri;
    out.fetchedUri = this.fetchedUri;
    out.customData = this.customData;
    out.toUploadToIpfs = this.toUploadToIpfs;
    return out;
  }

  convert<U extends NumberType>(convertFunction: (item: NumberType) => U, options?: ConvertOptions): TokenMetadataDetails<U> {
    if (this.constructor !== TokenMetadataDetails || options?.keepOriginalObject) {
      return convertClassPropertiesAndMaintainNumberTypes(this, convertFunction, options) as TokenMetadataDetails<U>;
    }
    const out = Object.create(TokenMetadataDetails.prototype) as TokenMetadataDetails<U>;
    out.tokenIds =
      this.tokenIds?.constructor === UintRangeArray
        ? this.tokenIds.convert(convertFunction)
        : UintRangeArray.From(this.tokenIds).convert(convertFunction);
    out.metadata = this.metadata
      ? (this.metadata.constructor === Metadata ? this.metadata : new Metadata(this.metadata)).convert(convertFunction)
      : undefined;
    out.uri = this.uri;
    out.fetchedUri = this.fetchedUri;
    out.customData = this.customData;
    out.toUploadToIpfs = this.toUploadToIpfs;
    return out;
  }

  /**
   * Removes the metadata from the TokenMetadataDetails<bigint>[] for specific token IDs.
   *
   * Note that this function does not mutate the metadataArr, but instead returns a new one.
   */
  static removeTokenMetadata = <T extends NumberType>(currTokenMetadata: TokenMetadataDetails<T>[], tokenIds: UintRange<T>[]) => {
    const dummyMetadata = new Metadata<T>({
      name: 'metadataToRemove',
      description: 'metadataToRemove',
      image: 'metadataToRemove'
    });
    const uniqueTokenMetadataDetails = new TokenMetadataDetails<T>({
      metadata: dummyMetadata,
      tokenIds,
      uri: '',
      customData: ''
    });
    const newTokenMetadata = TokenMetadataDetails.updateTokenMetadata(currTokenMetadata, uniqueTokenMetadataDetails);

    return newTokenMetadata.filter((val) => val && val.metadata?.name !== 'metadataToRemove');
  };

  /**
   * Update the metadataArr with the given metadata and tokenIds fetched from the given uri.
   *
   * Note that this function does not mutate the metadataArr, but instead returns a new one.
   */
  static updateTokenMetadata = <T extends NumberType>(
    currTokenMetadata: TokenMetadataDetails<T>[],
    newTokenMetadataDetails: TokenMetadataDetails<T>
  ) => {
    return TokenMetadataDetails.batchUpdateTokenMetadata(currTokenMetadata, [newTokenMetadataDetails]);
  };

  /**
   * Batch update the metadataArr with the given metadata and tokenIds fetched from the given
   */
  static batchUpdateTokenMetadata = <T extends NumberType>(
    currTokenMetadata: TokenMetadataDetails<T>[],
    newTokenMetadataDetailsArr: TokenMetadataDetails<T>[]
  ) => {
    // complexity-ok: single sortAndMerge outside any loop over flattened update ranges
    const allTokenIdsToBeUpdated = UintRangeArray.From(newTokenMetadataDetailsArr.flatMap((x) => x.tokenIds)).sortAndMerge();
    const sortedToRemove = allTokenIdsToBeUpdated.map((r) => ({ start: BigInt(r.start), end: BigInt(r.end) }));
    for (let i = 0; i < currTokenMetadata.length; i++) {
      const val = currTokenMetadata[i];
      if (!val) continue; //For TS

      subtractSortedIntervals(val.tokenIds, sortedToRemove);
    }

    currTokenMetadata = currTokenMetadata.filter((val) => val && val.tokenIds.length > 0);

    const entriesByKey = new Map<string, TokenMetadataDetails<T>[]>();
    for (let i = 0; i < currTokenMetadata.length; i++) {
      const val = currTokenMetadata[i];
      if (!val) continue;
      const key = tokenMetadataDedupKey(val);
      const bucket = entriesByKey.get(key);
      if (bucket) {
        bucket.push(val);
      } else {
        entriesByKey.set(key, [val]);
      }
    }

    const dirtyEntries = new Set<TokenMetadataDetails<T>>();

    for (const newTokenMetadataDetails of newTokenMetadataDetailsArr) {
      if (!newTokenMetadataDetails || newTokenMetadataDetails.tokenIds.length === 0) continue;

      const key = tokenMetadataDedupKey(newTokenMetadataDetails);
      const bucket = entriesByKey.get(key);
      let existingMatch: TokenMetadataDetails<T> | undefined;
      if (bucket) {
        for (let i = 0; i < bucket.length; i++) {
          if (tokenMetadataDetailsMatch(bucket[i], newTokenMetadataDetails)) {
            existingMatch = bucket[i];
            break;
          }
        }
      }

      if (existingMatch) {
        for (const tokenUintRange of newTokenMetadataDetails.tokenIds) {
          existingMatch.tokenIds.push(new UintRange({ start: tokenUintRange.start, end: tokenUintRange.end }));
        }
        dirtyEntries.add(existingMatch);
      } else {
        const currentMetadata = newTokenMetadataDetails.metadata;
        const created = new TokenMetadataDetails<T>({
          metadata: currentMetadata ? { ...currentMetadata } : undefined,
          tokenIds: newTokenMetadataDetails.tokenIds.map((r) => ({ start: r.start, end: r.end })),
          uri: newTokenMetadataDetails.uri,
          fetchedUri: newTokenMetadataDetails.fetchedUri,
          customData: newTokenMetadataDetails.customData,
          toUploadToIpfs: newTokenMetadataDetails.toUploadToIpfs
        });
        if (created.tokenIds.length > 1) {
          dirtyEntries.add(created);
        }
        currTokenMetadata.push(created);
        if (bucket) {
          bucket.push(created);
        } else {
          entriesByKey.set(key, [created]);
        }
      }
    }

    for (const entry of dirtyEntries) {
      // complexity-ok: single sortAndMerge per dirty metadata entry after accumulating all ranges
      entry.tokenIds.sortAndMerge();
    }

    currTokenMetadata = currTokenMetadata.filter((val) => val && val.tokenIds.length > 0);
    return currTokenMetadata;
  };

  /**
   * Returns the { metadata, uri, tokenIds, customData } metadata object from the TokenMetadataDetails<bigint>[] for a specific tokenId.
   *
   * If the tokenId does not exist in the TokenMetadataDetails<bigint>[], returns undefined.
   */
  static getMetadataDetailsForTokenId<T extends NumberType>(tokenId: T, metadataArr: TokenMetadataDetails<T>[]): TokenMetadataDetails<T> | undefined {
    for (const val of Object.values(metadataArr)) {
      if (!val) continue; //For TS

      if (val.tokenIds.searchIfExists(tokenId)) {
        return val;
      }
    }

    return undefined;
  }

  /**
   * Returns the metadata from the TokenMetadataDetails<bigint>[] for a specific tokenId.
   *
   * If the tokenId does not exist in the TokenMetadataDetails<bigint>[], returns undefined.
   */
  static getMetadataForTokenId<T extends NumberType>(tokenId: T, metadataArr: TokenMetadataDetails<T>[]) {
    return TokenMetadataDetails.getMetadataDetailsForTokenId(tokenId, metadataArr)?.metadata;
  }

  /**
   * For each tokenId in tokenIds, populates the metadata array with the given key, value JSON property pair.
   *
   * If you want to update the entire metadata (not just a specific key value pair), use updateTokenMetadata instead.
   *
   * This is typically used when customizing or creating a token.
   *
   * @example
   * ```ts
   * import { TokenMetadataDetails, UintRangeArray } from 'bitbadges';
   * const updated = TokenMetadataDetails.setMetadataPropertyForSpecificIds<bigint>(
   *   [new TokenMetadataDetails<bigint>({
   *     tokenIds: [{ start: 1n, end: 3n }],
   *     uri: 'https://example.com/token.json',
   *     customData: '',
   *     metadata: { name: 'Original name', description: 'Shared token metadata', image: 'https://example.com/token.png' }
   *   })],
   *   UintRangeArray.From<bigint>([{ start: 1n, end: 3n }]),
   *   'name',
   *   'test'
   * );
   * console.log(updated.map((entry) => entry.metadata?.name)); // ['test'] (one entry covering token IDs 1 to 3)
   * ```
   */
  static setMetadataPropertyForSpecificIds = <T extends NumberType>(
    metadataArr: TokenMetadataDetails<T>[],
    tokenIds: UintRange<T>[],
    key: string,
    value: any
  ) => {
    const toUploadToIpfsDetails: TokenMetadataDetails<T>[] = [];

    // Verify every metadata-bearing entry has canonical (sorted, disjoint, non-adjacent) tokenIds
    // so binary-search lookup matches `val.tokenIds.search(id)` -> `val.tokenIds[Number(idx)]` identically.
    let allCanonical = true;
    for (let i = 0; i < metadataArr.length; i++) {
      const val = metadataArr[i];
      if (!val || !val.metadata) continue;
      const ranges = val.tokenIds;
      const len = ranges.length;
      if (len === 0) continue;
      let prevEnd = BigInt(ranges[0].end);
      if (BigInt(ranges[0].start) > prevEnd) {
        allCanonical = false;
        break;
      }
      for (let j = 1; j < len; j++) {
        const s = BigInt(ranges[j].start);
        const e = BigInt(ranges[j].end);
        if (s <= prevEnd + 1n || s > e) {
          allCanonical = false;
          break;
        }
        prevEnd = e;
      }
      if (!allCanonical) break;
    }

    if (!allCanonical) {
      for (const tokenUintRange of tokenIds) {
        for (let id = tokenUintRange.start; id <= tokenUintRange.end; id = safeAddKeepLeft(id, 1)) {
          let newMetadata = {} as Metadata<T>;
          let uri = '';
          let customData = '';
          const uintRangeToUpdate = new UintRange<T>({ start: id, end: id });

          for (let i = 0; i < metadataArr.length; i++) {
            const val = metadataArr[i];
            if (!val || !val.metadata) continue;

            const [idx, found] = val.tokenIds.search(id);
            if (found) {
              const foundUintRange = val.tokenIds[Number(idx)];
              const endIdToUpdate = bigIntMin(foundUintRange.end, tokenUintRange.end);
              uintRangeToUpdate.end = endIdToUpdate;

              id = endIdToUpdate;

              newMetadata = new Metadata({ ...val.metadata, [key]: value });
              uri = val.uri;
              customData = val.customData;
              break;
            }
          }

          toUploadToIpfsDetails.push(
            new TokenMetadataDetails<T>({
              metadata: newMetadata,
              tokenIds: [uintRangeToUpdate],
              uri,
              customData,
              toUploadToIpfs: true
            })
          );
        }
      }
      return TokenMetadataDetails.batchUpdateTokenMetadata<T>(metadataArr, toUploadToIpfsDetails);
    }

    const segments = buildFirstMatchIntervalIndex(metadataArr, (val) => (val && val.metadata ? val.tokenIds : undefined));

    for (const tokenUintRange of tokenIds) {
      const rangeEndBig = BigInt(tokenUintRange.end);
      for (let id = tokenUintRange.start; id <= tokenUintRange.end; id = safeAddKeepLeft(id, 1)) {
        const idBig = BigInt(id);
        const { segment, nextSegment } = findFirstMatchSegmentOrNext(segments, idBig);

        if (segment) {
          const val = segment.item;
          const endIdToUpdate = bigIntMin(segment.origRangeEnd, tokenUintRange.end);
          const uintRangeToUpdate = new UintRange<T>({ start: id, end: endIdToUpdate });

          id = endIdToUpdate;

          toUploadToIpfsDetails.push(
            new TokenMetadataDetails<T>({
              metadata: new Metadata({ ...val.metadata!, [key]: value }),
              tokenIds: [uintRangeToUpdate],
              uri: val.uri,
              customData: val.customData,
              toUploadToIpfs: true
            })
          );
        } else {
          // For string NumberTypes, preserve exact JS lexicographical `id <= tokenUintRange.end` stepping
          const gapStart: T = id;
          let gapEnd: T = id;
          if (typeof id !== 'string') {
            const gapEndBig = nextSegment && nextSegment.start - 1n < rangeEndBig ? nextSegment.start - 1n : rangeEndBig;
            gapEnd = castNumberType(id, gapEndBig);
            id = gapEnd;
          }

          toUploadToIpfsDetails.push(
            new TokenMetadataDetails<T>({
              metadata: {} as Metadata<T>,
              tokenIds: [new UintRange<T>({ start: gapStart, end: gapEnd })],
              uri: '',
              customData: '',
              toUploadToIpfs: true
            })
          );
        }
      }
    }

    metadataArr = TokenMetadataDetails.batchUpdateTokenMetadata<T>(metadataArr, toUploadToIpfsDetails);

    return metadataArr;
  };

  toProto(): prototokenization.TokenMetadata {
    return new prototokenization.TokenMetadata(this.convert(Stringify));
  }
}
