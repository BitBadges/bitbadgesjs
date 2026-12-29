import { safeSubtractKeepLeft, safeAddKeepRight, safeAddKeepLeft } from '@/common/math.js';
import { BigIntify, NumberType } from '@/common/string-numbers.js';
import type { TokenMetadata } from '@/core/misc.js';
import type { UintRange } from '@/core/uintRanges.js';
import { UintRangeArray } from '@/core/uintRanges.js';
import { getConverterFunction } from '@/common/base.js';

/**
 * This function returns the [Metadata ID](https://docs.bitbadges.io/sdk/snippets/token-metadata)
 * for a specific token ID. Returns -1 if not found.
 *
 * @remarks
 * The token metadata array contains URI-to-token mappings, as returned by `collection.getTokenMetadata()`.
 * These helpers use the mappings rather than the fetched metadata JSON.
 *
 * @example
 * ```ts
 * import { getMetadataIdForTokenId, TokenMetadata } from 'bitbadges';
 * const tokenMetadata = [
 *   new TokenMetadata<bigint>({
 *     uri: 'https://example.com/{id}.json',
 *     customData: '',
 *     tokenIds: [{ start: 100n, end: 102n }]
 *   })
 * ];
 * const result = getMetadataIdForTokenId(101n, tokenMetadata);
 * console.log(result); // 2n
 * ```
 *
 * @example
 * Use the token metadata already loaded on a collection.
 * ```ts
 * import { getMetadataIdForTokenId, type BitBadgesCollection } from 'bitbadges';
 * declare const collection: BitBadgesCollection<bigint>; // fetched through BitBadgesAPI
 * const result = getMetadataIdForTokenId(101n, collection.getTokenMetadata());
 * ```
 *
 * @category Metadata IDs
 */
export const getMetadataIdForTokenId = <T extends NumberType>(tokenId: T, tokenMetadata: TokenMetadata<T>[]) => {
  let batchIdx = 1n;

  for (const tokenUri of tokenMetadata) {
    if (tokenUri.uri.includes('{id}')) {
      const [idx, found] = tokenUri.tokenIds.search(tokenId);
      if (found) {
        const tokenUintRange = tokenUri.tokenIds[Number(idx)];
        return safeSubtractKeepLeft(safeAddKeepRight(batchIdx, tokenId), tokenUintRange.start);
      }

      batchIdx = safeAddKeepLeft(batchIdx, tokenUri.tokenIds.size());
    } else {
      const found = tokenUri.tokenIds.searchIfExists(tokenId);
      if (found) {
        return batchIdx;
      }
      batchIdx++;
    }
  }

  return -1;
};

/**
 * This function returns the [Metadata IDs](https://docs.bitbadges.io/sdk/snippets/token-metadata)
 * for a specific token URI. Returns an empty array if not found.
 *
 * @remarks
 * The token metadata array contains URI-to-token mappings, as returned by `collection.getTokenMetadata()`.
 * These helpers use the mappings rather than the fetched metadata JSON.
 *
 * @example
 * ```ts
 * import { getMetadataIdsForUri, TokenMetadata } from 'bitbadges';
 * const tokenMetadata = [
 *   new TokenMetadata<bigint>({
 *     uri: 'https://example.com/{id}.json',
 *     customData: '',
 *     tokenIds: [{ start: 100n, end: 102n }]
 *   })
 * ];
 * const result = getMetadataIdsForUri('https://example.com/101.json', tokenMetadata);
 * console.log(result); // [2n]
 * ```
 *
 * @example
 * Use the token metadata already loaded on a collection.
 * ```ts
 * import { getMetadataIdsForUri, type BitBadgesCollection } from 'bitbadges';
 * declare const collection: BitBadgesCollection<bigint>; // fetched through BitBadgesAPI
 * const result = getMetadataIdsForUri('https://example.com/101.json', collection.getTokenMetadata());
 * ```
 *
 * @category Metadata IDs
 */
export const getMetadataIdsForUri = <T extends NumberType>(uri: string, tokenMetadata: TokenMetadata<T>[]) => {
  if (tokenMetadata.length === 0) {
    return [];
  }

  const converterFunction = getConverterFunction(tokenMetadata[0].tokenIds[0].start);
  const converted = tokenMetadata.map((x) => x.convert(BigIntify));

  let batchIdx = 1n;
  const metadataIds: bigint[] = [];
  for (const tokenUri of converted) {
    if (tokenUri.uri.includes('{id}')) {
      if (tokenUri.uri === uri) {
        metadataIds.push(batchIdx);
        continue;
      }

      //Check if uri has a number value that replaces {id}

      //Check if everythin up to {id} is the same
      const uriPrefix = tokenUri.uri.split('{id}')[0];
      const numSubstringIdxStart = uriPrefix.length;
      if (uri.startsWith(uriPrefix)) {
        //Check if everything after {id} is the same
        const uriSuffix = tokenUri.uri.split('{id}')[1];
        const numSubstringIdxEnd = uri.length - uriSuffix.length;
        if (uri.endsWith(uriSuffix)) {
          //Check if the number value is within the range of tokenIds
          const numSubstring = uri.substring(numSubstringIdxStart, numSubstringIdxEnd);
          const num = BigInt(numSubstring);

          for (const tokenUintRange of tokenUri.tokenIds) {
            if (num >= tokenUintRange.start && num <= tokenUintRange.end) {
              // return batchIdx + num - tokenUintRange.start;
              metadataIds.push(batchIdx + num - tokenUintRange.start);
            }

            batchIdx += tokenUintRange.end - tokenUintRange.start + 1n;
          }
        }
      } else {
        for (const tokenUintRange of tokenUri.tokenIds) {
          batchIdx += tokenUintRange.end - tokenUintRange.start + 1n;
        }
      }
    } else {
      if (tokenUri.uri === uri) {
        // return batchIdx;
        metadataIds.push(batchIdx);
      }
      batchIdx++;
    }
  }

  return metadataIds.map((x) => converterFunction(x));
};

/**
 * This returns the max [Metadata ID](https://docs.bitbadges.io/sdk/snippets/token-metadata)
 * for a collection.
 *
 * @category Metadata IDs
 */
export function getMaxMetadataId<T extends NumberType>(tokenMetadata: TokenMetadata<T>[]) {
  if (tokenMetadata.length === 0) {
    return 0n;
  }

  let metadataId = 0n;
  for (const tokenUri of tokenMetadata) {
    // If the URI contains {id}, each token ID will belong to its own private batch
    if (tokenUri.uri.includes('{id}')) {
      metadataId = safeAddKeepLeft(metadataId, tokenUri.tokenIds.size());
    } else {
      metadataId++;
    }
  }

  return metadataId;
}

/**
 * This returns the URIs for a specific [Metadata ID](https://docs.bitbadges.io/sdk/snippets/token-metadata).
 * Returns an empty array if not found.
 *
 * @remarks
 * The token metadata array contains URI-to-token mappings, as returned by `collection.getTokenMetadata()`.
 * These helpers use the mappings rather than the fetched metadata JSON.
 *
 * @example
 * ```ts
 * import { getUrisForMetadataIds, TokenMetadata } from 'bitbadges';
 * const tokenMetadata = [
 *   new TokenMetadata<bigint>({
 *     uri: 'https://example.com/{id}.json',
 *     customData: '',
 *     tokenIds: [{ start: 100n, end: 102n }]
 *   })
 * ];
 * const result = getUrisForMetadataIds([2n], 'https://example.com/collection.json', tokenMetadata);
 * console.log(result); // ['https://example.com/101.json']
 * ```
 *
 * @example
 * Use the token metadata already loaded on a collection.
 * ```ts
 * import { getUrisForMetadataIds, type BitBadgesCollection } from 'bitbadges';
 * declare const collection: BitBadgesCollection<bigint>; // fetched through BitBadgesAPI
 * const result = getUrisForMetadataIds([2n], collection.getCollectionMetadataDetails().uri, collection.getTokenMetadata());
 * ```
 *
 * @category Metadata IDs
 */
export function getUrisForMetadataIds<T extends NumberType>(metadataIds: T[], _collectionUri: string, _tokenUris: TokenMetadata<T>[]) {
  const uris: string[] = [];
  if (metadataIds.length === 0 || _tokenUris.length === 0) {
    return uris;
  }

  // Preserves exact parity with original `metadataIds.find((id) => id === 0n)` (falsy 0n never pushes collectionUri)
  // and `metadataIds.find((id) => id === batchIdx)` (strict === match against positive bigint batchIdx).
  let strictBigIntIds: Set<bigint> | undefined;
  let sortedTemplateIds: Array<{ id: bigint; origIdx: number }> | undefined;

  const ensureStrictBigIntIds = (): Set<bigint> => {
    if (!strictBigIntIds) {
      strictBigIntIds = new Set<bigint>();
      for (let i = 0; i < metadataIds.length; i++) {
        const id = metadataIds[i];
        if (typeof id === 'bigint') {
          strictBigIntIds.add(id);
        }
      }
    }
    return strictBigIntIds;
  };

  const ensureSortedTemplateIds = (): Array<{ id: bigint; origIdx: number }> => {
    if (!sortedTemplateIds) {
      const len = metadataIds.length;
      const entries: Array<{ id: bigint; origIdx: number }> = [];
      for (let i = 0; i < len; i++) {
        entries.push({ id: BigInt(metadataIds[i]), origIdx: i });
      }
      entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.origIdx - b.origIdx));
      sortedTemplateIds = entries;
    }
    return sortedTemplateIds;
  };

  let batchIdx = 1n;

  for (let u = 0; u < _tokenUris.length; u++) {
    const tokenUri = _tokenUris[u];
    const uri = tokenUri.uri;
    if (uri.includes('{id}')) {
      const tokenIds = tokenUri.tokenIds;
      for (let r = 0; r < tokenIds.length; r++) {
        const tokenUintRange = tokenIds[r];
        const rangeStart = BigInt(tokenUintRange.start);
        const rangeEnd = BigInt(tokenUintRange.end);
        const start = batchIdx;
        const end = batchIdx + rangeEnd - rangeStart;

        const entries = ensureSortedTemplateIds();
        // Lower bound: first index with entries[idx].id >= start
        let lo = 0;
        let hi = entries.length;
        // complexity-ok: O(log M) binary search over sorted template IDs
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (entries[mid].id < start) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        // Upper bound: first index with entries[idx].id > end
        let up = lo;
        hi = entries.length;
        // complexity-ok: O(log M) binary search over sorted template IDs
        while (up < hi) {
          const mid = (up + hi) >>> 1;
          if (entries[mid].id <= end) {
            up = mid + 1;
          } else {
            hi = mid;
          }
        }

        const count = up - lo;
        if (count === 1) {
          uris.push(uri.replace('{id}', (entries[lo].id - start + rangeStart).toString()));
        } else if (count > 1) {
          // Preserve exact original input ordering and duplicates of metadataIds
          let inOrigOrder = true;
          // complexity-ok: scans disjoint matched partition [lo, up); total sum across all ranges <= M
          for (let k = lo + 1; k < up; k++) {
            if (entries[k].origIdx < entries[k - 1].origIdx) {
              inOrigOrder = false;
              break;
            }
          }
          if (inOrigOrder) {
            // complexity-ok: emits disjoint matched partition [lo, up); total sum across all ranges <= M
            for (let k = lo; k < up; k++) {
              uris.push(uri.replace('{id}', (entries[k].id - start + rangeStart).toString()));
            }
          } else {
            const matched = entries.slice(lo, up);
            // complexity-ok: sorts disjoint matched partition [lo, up); sum(k log k) <= M log M total
            matched.sort((a, b) => a.origIdx - b.origIdx);
            // complexity-ok: emits disjoint matched partition [lo, up); total sum across all ranges <= M
            for (let k = 0; k < matched.length; k++) {
              uris.push(uri.replace('{id}', (matched[k].id - start + rangeStart).toString()));
            }
          }
        }

        batchIdx += rangeEnd - rangeStart + 1n;
      }
    } else {
      if (ensureStrictBigIntIds().has(batchIdx)) {
        uris.push(uri);
      }
      batchIdx++;
    }
  }

  return uris;
}

/**
 * This return the token IDs for a specific [Metadata ID](https://docs.bitbadges.io/sdk/snippets/token-metadata).
 * Returns an empty array if not found.
 *
 * @remarks
 * The token metadata array contains URI-to-token mappings, as returned by `collection.getTokenMetadata()`.
 * These helpers use the mappings rather than the fetched metadata JSON.
 *
 * @example
 * ```ts
 * import { getTokenIdsForMetadataId, TokenMetadata } from 'bitbadges';
 * const tokenMetadata = [
 *   new TokenMetadata<bigint>({
 *     uri: 'https://example.com/{id}.json',
 *     customData: '',
 *     tokenIds: [{ start: 100n, end: 102n }]
 *   })
 * ];
 * const result = getTokenIdsForMetadataId(2n, tokenMetadata);
 * console.log(result); // [{ start: 101n, end: 101n }]
 * ```
 *
 * @example
 * Use the token metadata already loaded on a collection.
 * ```ts
 * import { getTokenIdsForMetadataId, type BitBadgesCollection } from 'bitbadges';
 * declare const collection: BitBadgesCollection<bigint>; // fetched through BitBadgesAPI
 * const result = getTokenIdsForMetadataId(2n, collection.getTokenMetadata());
 * ```
 *
 * @category Metadata IDs
 */
export function getTokenIdsForMetadataId<T extends NumberType>(_metadataId: T, _tokenUris: TokenMetadata<T>[]): UintRange<T>[] {
  let batchIdx = 1n;

  const metadataId = BigInt(_metadataId);
  const tokenMetadata = _tokenUris.map((x) => x.convert(BigIntify));
  const converter = getConverterFunction(_tokenUris[0].tokenIds[0].start);

  for (const tokenUri of tokenMetadata) {
    if (tokenUri.uri.includes('{id}')) {
      for (const tokenUintRange of tokenUri.tokenIds) {
        const start = batchIdx;
        const end = batchIdx + tokenUintRange.end - tokenUintRange.start;
        if (metadataId >= start && metadataId <= end) {
          return UintRangeArray.From([{ start: metadataId - start + tokenUintRange.start, end: metadataId - start + tokenUintRange.start }]).convert(
            converter
          );
        }

        batchIdx += tokenUintRange.end - tokenUintRange.start + 1n;
      }
    } else {
      if (metadataId === batchIdx) {
        return tokenUri.tokenIds.convert(converter);
      }
      batchIdx++;
    }
  }

  return [];
}
